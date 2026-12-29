"""为文章生成三级朗读音频（微软 edge-tts 神经语音）+ 句子时间表。

- 音色：en-US-AvaMultilingualNeural（美音女声）
- 压缩：32 kbps 单声道 AAC @ 24 kHz（afconvert），单篇三级约 1.2 MB
- 时间表：取词级时间戳，按前端同样的断句规则对齐到句子，用于精确高亮与点击跳转

产物：
    audio/<id>/L1.m4a  L2.m4a  L3.m4a
    data/articles/<id>.json 里写入 audio 字段：{level: {"file", "cues": [[start,end],...]}}

用法：
    python3 tts.py <article_id>     # 给已存在的文章生成/重生成音频
    python3 tts.py --all             # 给所有还没有音频的文章生成
    python3 tts.py --force <id>     # 强制重做
"""
import asyncio
import glob
import json
import os
import re
import shutil
import subprocess
import sys

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ART_DIR = os.path.join(BASE, "data", "articles")
AUDIO_DIR = os.path.join(BASE, "audio")

VOICE = "en-US-AvaMultilingualNeural"
# 2026-12-16 端端定：16 kbps → 32 kbps，并把采样率钉在 24 kHz。
# 实测（原 16 kbps 那版）：afconvert 在 16 kbps 下会**自动把采样率砍到 12000 Hz** 并加低通，
# 高频（齿音 s/f/t/th）能量只剩源 mp3 的 75%，听起来发闷发混。
# 只把采样率改回 24 kHz 而码率不变毫无改善（74.6%），必须提码率：32 kbps → 90.8%，体积约 1.9 倍。
BITRATE = 32000
SAMPLE_RATE = 24000  # 必须显式指定，否则 afconvert 会按码率自动降采样

# 与前端 app.js 的 splitSentences 保持一致，否则句子序号对不上
ABBR = re.compile(r"\b(Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|No|Inc|Ltd|Co)\.")
SENT_RE = re.compile(r"[^.!?]+[.!?]+[\"'”’)\]]*\s*|[^.!?]+$")


def split_sentences(p):
    safe = ABBR.sub(lambda m: m.group(0).replace(".", "\u0000"), p)
    safe = re.sub(r"\b([A-Z])\.(?=[A-Z]\.)", lambda m: m.group(1) + "\u0000", safe)
    safe = re.sub(r"(?<=\d)\.(?=\d)", "\u0000", safe)
    parts = SENT_RE.findall(safe) or [safe]
    out = []
    for s in parts:
        t = s.replace("\u0000", ".").strip()
        if t:
            out.append(t)
    return out


def body_sentences(body):
    """与前端 renderBody 完全一致的句子顺序。"""
    out = []
    for para in re.split(r"\n+", body):
        if para.strip():
            out.extend(split_sentences(para))
    return out


def norm(s):
    return re.sub(r"[^a-z0-9]", "", s.lower())


def align(sentences, words):
    """把词级时间戳按顺序消费掉，对齐到每个句子，返回 [[start, end], ...]。

    靠累计字母数匹配，容忍双方分词差异；实在对不上的句子返回 None。
    """
    cues = []
    wi = 0
    for s in sentences:
        target = norm(s)
        if not target:
            cues.append(None)
            continue
        start = end = None
        acc = ""
        while wi < len(words) and len(acc) < len(target):
            o, d, t = words[wi]
            if start is None:
                start = o
            acc += norm(t)
            end = o + d
            wi += 1
        if start is None:
            cues.append(None)
        else:
            cues.append([round(start, 2), round(end, 2)])
    return cues


async def synth(text, out_mp3, timeout=180):
    import edge_tts
    c = edge_tts.Communicate(text, VOICE, boundary="WordBoundary")
    words = []
    with open(out_mp3, "wb") as f:
        async for ch in c.stream():
            if ch["type"] == "audio":
                f.write(ch["data"])
            elif ch["type"] == "WordBoundary":
                words.append((ch["offset"] / 1e7, ch["duration"] / 1e7, ch.get("text", "")))
    return words


def compress(src, dst):
    """压成 32 kbps 单声道 AAC @ 24 kHz。没有 afconvert 时直接复制 mp3。

    `-d aac@24000` 里的采样率必须写死：不写的话 afconvert 会按码率自动降采样
    （16 kbps 那版就被砍成了 12000 Hz，齿音全没了）。
    """
    if shutil.which("afconvert"):
        r = subprocess.run(
            ["afconvert", "-f", "mp4f", "-d", "aac@%d" % SAMPLE_RATE,
             "-b", str(BITRATE), "-c", "1", src, dst],
            capture_output=True,
        )
        if r.returncode == 0 and os.path.exists(dst) and os.path.getsize(dst) > 1000:
            return True
    shutil.copyfile(src, dst.replace(".m4a", ".mp3"))
    return False


def build_level(body, out_dir, lv):
    sents = body_sentences(body)
    # 段落结构留给语音引擎，断句只用于对齐高亮与跳转。
    text = body.strip()
    mp3 = os.path.join(out_dir, "L%s.mp3" % lv)
    words = asyncio.run(synth(text, mp3))
    m4a = os.path.join(out_dir, "L%s.m4a" % lv)
    ok = compress(mp3, m4a)
    os.remove(mp3)
    rel = "audio/%s/L%s.%s" % (os.path.basename(out_dir), lv, "m4a" if ok else "mp3")
    return {"file": rel, "cues": align(sents, words), "decimalSafe": True}, sents


def do_article(path, force=False):
    art = json.load(open(path, encoding="utf-8"))
    aid = art["id"]
    audio = art.get("audio") or {}
    todo = [lv for lv in ("1", "2", "3") if force or not (audio.get(lv) or {}).get("file")]
    if not todo:
        print("跳过（音频已存在）：%s" % aid)
        return False

    out_dir = os.path.join(AUDIO_DIR, aid)
    os.makedirs(out_dir, exist_ok=True)
    total = 0
    for lv in todo:
        try:
            info, sents = build_level(art["levels"][lv]["body"], out_dir, lv)
        except Exception as e:
            print("  L%s 失败：%s" % (lv, e))
            continue
        audio[lv] = info
        f = os.path.join(BASE, info["file"])
        kb = os.path.getsize(f) // 1024 if os.path.exists(f) else 0
        total += kb
        got = sum(1 for c in info["cues"] if c)
        print("  L%s  %d 句 → %d KB，时间表 %d/%d 句对齐" % (lv, len(sents), kb, got, len(sents)))

    art["audio"] = audio
    with open(path, "w", encoding="utf-8") as f:
        json.dump(art, f, ensure_ascii=False, separators=(",", ":"))
    print("%s 音频合计 %d KB" % (aid, total))
    return True


def main():
    args = sys.argv[1:]
    force = "--force" in args
    args = [a for a in args if a != "--force"]
    if not args:
        print(__doc__)
        return
    if args[0] == "--all":
        paths = sorted(glob.glob(os.path.join(ART_DIR, "*.json")))
    else:
        p = os.path.join(ART_DIR, args[0] + ".json")
        if not os.path.exists(p):
            print("找不到文章：%s" % p)
            return
        paths = [p]
    for p in paths:
        do_article(p, force=force)


if __name__ == "__main__":
    main()
