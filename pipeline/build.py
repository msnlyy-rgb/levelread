"""把改写结果写进站点数据目录：data/articles/<id>.json + data/index.json

用法：
    python3 build.py <results.json>      # results.json 是 rewrite 结果列表
    python3 build.py --reindex           # 只重建 index.json
"""
import glob
import json
import os
import re
import sys
import urllib.parse
import urllib.request
from datetime import date

import dict as dictmod

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(BASE, "data")
ART_DIR = os.path.join(DATA, "articles")


def slugify(title, max_words=7):
    words = re.findall(r"[a-z0-9]+", title.lower())
    return "-".join(words[:max_words]) or "news"


def collect_texts(c):
    """文章里所有会出现英文的地方，点词都要覆盖到。"""
    texts = [c.get("title", ""), c.get("summary", "")]
    for lv in ("1", "2", "3"):
        texts.append((c["levels"].get(lv) or {}).get("body", ""))
    for v in c.get("vocab") or []:
        texts.append(v.get("sentence", ""))
    for q in c.get("quiz") or []:
        texts.append(q.get("q", ""))
        texts.extend(q.get("options") or [])
    return [t for t in texts if t]


def translate_title(title):
    """标题中文翻译。优先 MyMemory（免费、免密钥），失败再试 DeepSeek。"""
    if not title:
        return ""
    try:
        u = ("https://api.mymemory.translated.net/get?q=%s&langpair=en|zh-CN"
             % urllib.parse.quote(title))
        req = urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"})
        d = json.load(urllib.request.urlopen(req, timeout=25))
        zh = (d.get("responseData") or {}).get("translatedText") or ""
        zh = zh.strip().strip("\"'“”")
        if zh and not zh.lower().startswith("mymemory"):
            return zh
    except Exception as e:
        print("  MyMemory 翻译失败（%s）" % e)

    try:
        import rewrite
        resp = rewrite.call_api(rewrite.load_key(), [
            {"role": "system", "content": "You translate English news headlines into concise, natural Chinese. Reply with the translation only, no quotes, no explanation."},
            {"role": "user", "content": title},
        ], temperature=0.2)
        return (resp["choices"][0]["message"]["content"] or "").strip().strip("\"'“”")
    except Exception as e:
        print("  DeepSeek 翻译失败（%s）" % e)
    return ""


def ensure_title_zh(c):
    """标题中文翻译：改写结果里没有就单独翻译一次。"""
    if c.get("title_zh"):
        return c["title_zh"]
    zh = translate_title(c.get("title", ""))
    if zh:
        c["title_zh"] = zh
        print("  标题翻译：%s → %s" % (c.get("title", ""), zh))
    return zh


def write_article(item, d):
    """item: {category, source, link, date?, content:{title,summary,levels,vocab,quiz}}"""
    c = item["content"]
    day = item.get("date") or date.today().isoformat()
    aid = "%s-%s" % (day, slugify(c["title"]))
    art = {
        "id": aid,
        "title": c["title"],
        "title_zh": ensure_title_zh(c),
        "summary": c.get("summary", ""),
        "category": item.get("category", "world"),
        "sub": item.get("sub", ""),
        "source": item.get("source", ""),
        "link": item.get("link", ""),
        "date": day,
        "levels": c["levels"],
        "vocab": c.get("vocab", []),
        "quiz": c.get("quiz", []),
        "dict": d.for_texts(collect_texts(c)),
    }
    os.makedirs(ART_DIR, exist_ok=True)
    path = os.path.join(ART_DIR, aid + ".json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(art, f, ensure_ascii=False, separators=(",", ":"))
    return aid, art


def reindex():
    items = []
    for p in glob.glob(os.path.join(ART_DIR, "*.json")):
        a = json.load(open(p, encoding="utf-8"))
        items.append({
            "id": a["id"],
            "date": a["date"],
            "title": a["title"],
            "title_zh": a.get("title_zh", ""),
            "summary": a.get("summary", ""),
            "category": a.get("category", "world"),
            "sub": a.get("sub", ""),
            "source": a.get("source", ""),
            "words": {lv: len(a["levels"][lv]["body"].split()) for lv in ("1", "2", "3")},
        })
    items.sort(key=lambda x: (x["date"], x["id"]), reverse=True)
    os.makedirs(DATA, exist_ok=True)
    with open(os.path.join(DATA, "index.json"), "w", encoding="utf-8") as f:
        json.dump(items, f, ensure_ascii=False, indent=1)
    return items


def get_dict():
    """词典不可用时退化为空词典，不影响站点生成。"""
    try:
        return dictmod.Dict()
    except Exception as e:
        print("词典不可用（%s），本次不生成点词数据" % e)

        class Empty:
            def for_texts(self, texts):
                return {}
        return Empty()


def main():
    if "--reindex" in sys.argv:
        items = reindex()
        print("重建索引：%d 篇" % len(items))
        return
    src = sys.argv[1]
    results = json.load(open(src, encoding="utf-8"))
    if isinstance(results, dict):
        results = [results]
    d = get_dict()
    written = []
    for it in results:
        if not it.get("content"):
            print("跳过（无内容）：%s" % it.get("title", "?"))
            continue
        aid, art = write_article(it, d)
        written.append(aid)
        print("已写入 %s（词典 %d 词）" % (aid, len(art["dict"])))
    items = reindex()
    print("索引共 %d 篇" % len(items))


if __name__ == "__main__":
    main()
