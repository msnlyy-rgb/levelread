"""调用 DeepSeek 把一篇新闻改写成 3 个难度，并自动校验，不达标自动重试。

用法：
    python3 rewrite.py <article.json>     # article.json 需含 title / body / link
"""
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

API = "https://api.deepseek.com/chat/completions"
MODEL = "deepseek-chat"
MAX_ATTEMPTS = 4

# 各难度句长约束（词）。提示词按 INSTRUCT 写，校验按 SENT_MAX 判（留一点余量）
SENT_INSTRUCT = {"1": 12, "2": 20, "3": 35}
SENT_MAX = {"1": 14, "2": 26, "3": 40}
SENT_AVG = {"1": 10, "2": 16, "3": 26}


def load_key():
    """按顺序找 key：项目专用文件 → 环境变量 → dsh 旧文件。

    项目专用文件排第一，是因为 ~/.zshrc 里导出的 DEEPSEEK_API_KEY 是已失效的旧 key，
    环境变量优先的话会盖掉新 key 继续 401。
    """
    for path in ("~/.dsh/levelread-key", "~/.dsh/deepseek-api-key"):
        p = os.path.expanduser(path)
        if os.path.exists(p):
            k = open(p).read().strip()
            if k:
                return k
    k = os.environ.get("DEEPSEEK_API_KEY", "").strip()
    if k:
        return k
    raise RuntimeError("找不到 DeepSeek API key（~/.dsh/levelread-key、环境变量或 ~/.dsh/deepseek-api-key）")


def targets(src_words):
    """按原文长度推算三级目标词数区间，避免短原文被强行注水。"""
    l3 = max(200, min(340, src_words))
    l2 = max(150, round(l3 * 0.7))
    l1 = max(90, round(l3 * 0.42))
    return {
        "1": (round(l1 * 0.85), round(l1 * 1.15)),
        "2": (round(l2 * 0.85), round(l2 * 1.15)),
        "3": (round(l3 * 0.85), round(l3 * 1.10)),
    }


SYSTEM = """You are the content engine of a graded English news reader for adult learners.
You rewrite ONE real news article into three difficulty levels of English, plus learning aids.

Hard rules that must never be broken:
1. Never invent facts. Every statement must be supported by the source article. Do not add background knowledge, numbers, names or places that are not in the source.
2. Keep every proper noun exactly as in the source: person names, organisation names, place names, dates and numbers. Never swap one institution for another (for example, never turn a "wildlife rescue center" into a "zoo").
3. Keep the same news event across all three levels. Only the language difficulty changes, not the content.
4. Write in plain, natural English. No clickbait, no rhetorical questions, no emoji.
5. Output valid JSON only, exactly matching the schema."""


def build_prompt(src, tg):
    return f"""SOURCE ARTICLE ({len(src.split())} words):
\"\"\"
{src}
\"\"\"

Produce JSON with this exact schema:

{{
  "title": "English headline, neutral, max 12 words",
  "title_zh": "自然简洁的中文标题翻译，不加引号",
  "summary": "One-sentence English summary, max 22 words, Level 2 difficulty",
  "levels": {{
    "1": {{"body": "...", "zh": "..."}},
    "2": {{"body": "...", "zh": "..."}},
    "3": {{"body": "...", "zh": "..."}}
  }},
  "vocab": [
    {{"word": "", "pos": "", "ipa": "", "zh": "", "sentence": "", "sentence_zh": "", "level": 1}}
  ],
  "quiz": [
    {{"type": "comprehension", "q": "", "q_zh": "", "options": ["", "", "", ""], "answer": 0, "explain_zh": ""}}
  ]
}}

LEVEL REQUIREMENTS

Word count is a hard requirement. Aim for the target number and stay inside the range.
If the source is longer than the target, COMPRESS it: keep the most important facts and drop secondary details, minor quotes and background. Never pad and never exceed the range.

The three levels must be clearly different in length:
- Level 3 is the longest.
- Level 2 must be clearly shorter than Level 3, roughly two thirds of its length.
- Level 1 must be clearly shorter than Level 2, roughly two thirds of its length.
A Level 2 that is almost as long as Level 3 is a failure.

Level 1 (A2, the easiest):
- Target {tg['1'][0]}-{tg['1'][1]} words. 4 to 6 short paragraphs.
- Use ONLY high-frequency everyday words (Oxford 3000 level). Replace any technical or rare word with a simple one.
- Every sentence 12 words or fewer. Average sentence length about 9 words.
- Simple present or simple past. Active voice. No passive voice, no subordinate clauses, no idioms, no phrasal verbs.
- Keep the core facts: who, what, where, when, how it ended.

Level 2 (B1):
- Target {tg['2'][0]}-{tg['2'][1]} words.
- Natural, everyday English with more detail than Level 1.
- Every sentence 20 words or fewer. Average sentence length about 14 words. If a sentence gets long, split it into two short sentences instead of joining clauses with commas or conjunctions.
- A few subordinate clauses are allowed.

Level 3 (B2):
- Target {tg['3'][0]}-{tg['3'][1]} words. This is usually SHORTER than the source: select the most newsworthy facts and compress them.
- Keep the source wording where possible, and keep names, numbers, dates and the most important quotes.
- Richer vocabulary and full sentence structures, but still clear and readable. Every sentence 35 words or fewer.

"zh" for each level = a faithful, natural Chinese translation of that level's body, paragraph by paragraph, keeping the same paragraph breaks.

VOCAB
- 8 to 10 entries. Pick words a B1 learner would not know but that are useful and appear in the Level 2 or Level 3 body.
- "sentence" = a SHORT, SIMPLE example sentence that shows how the word is used, written for a B1 learner.
  10 to 16 words. Everyday vocabulary only. It does NOT have to be a sentence from the article:
  write a fresh, general example instead, so that the learner can read it without knowing the article.
  Never put a specific fact, number, name or claim from the article into it, and never state anything about
  the real world that could be wrong. Use the word in the same part of speech and the same sense as "zh".
- "sentence_zh" = a natural Chinese translation of "sentence".
- "ipa" = standard IPA, e.g. /ˈtaɪɡər/.
- "pos" = part of speech, e.g. n., v., adj., adv.
- "zh" = concise Chinese meaning.
- "level" = the lowest level (1, 2 or 3) whose body contains the word.

QUIZ
- Exactly 4 questions: 3 comprehension (answerable from the article, not from general knowledge) + 1 vocabulary question testing one of the vocab words.
- 4 options each, exactly one correct. "answer" = 0-based index of the correct option.
- "q_zh" = a natural Chinese translation of the question. Translate the question only, never the options.
- "explain_zh" = one short Chinese sentence explaining why the answer is correct.
- At least one question must require reading the whole article, not just the first paragraph. Do not make every question answerable from the opening sentence.
- No trick questions, no trivia."""


def sentences(text):
    parts = re.split(r"(?<=[.!?])\s+", text.strip())
    return [p.strip() for p in parts if p.strip()]


def validate(data, tg):
    """返回问题列表，空列表表示通过。"""
    errs = []
    if not data.get("title"):
        errs.append("缺少 title")
    if not data.get("title_zh"):
        errs.append("缺少 title_zh（标题中文翻译）")
    words = {}
    for lv in ("1", "2", "3"):
        node = (data.get("levels") or {}).get(lv) or {}
        body, zh = node.get("body", ""), node.get("zh", "")
        if not body:
            errs.append("Level %s 缺少 body" % lv)
            continue
        if not zh:
            errs.append("Level %s 缺少中文翻译" % lv)
        w = len(body.split())
        words[lv] = w
        lo, hi = tg[lv]
        if not (lo <= w <= hi):
            errs.append("Level %s 词数 %d 不在 %d-%d 之间" % (lv, w, lo, hi))
        ss = sentences(body)
        if ss:
            longest = max(len(s.split()) for s in ss)
            avg = sum(len(s.split()) for s in ss) / len(ss)
            if longest > SENT_MAX[lv]:
                errs.append("Level %s 最长句 %d 词，超过上限 %d" % (lv, longest, SENT_MAX[lv]))
            if avg > SENT_AVG[lv] + 2:
                errs.append("Level %s 平均句长 %.1f 词，过长" % (lv, avg))

    # 分级梯度：相邻两级必须有明显长度差，否则分级没有意义
    if len(words) == 3:
        if words["2"] > words["3"] * 0.88:
            errs.append("Level 2 (%d 词) 与 Level 3 (%d 词) 太接近，Level 2 必须明显更短"
                        % (words["2"], words["3"]))
        if words["1"] > words["2"] * 0.8:
            errs.append("Level 1 (%d 词) 与 Level 2 (%d 词) 太接近，Level 1 必须明显更短"
                        % (words["1"], words["2"]))

    vocab = data.get("vocab") or []
    if not (8 <= len(vocab) <= 10):
        errs.append("生词表 %d 个，应为 8-10 个" % len(vocab))
    for v in vocab:
        for f in ("word", "pos", "ipa", "zh", "sentence", "sentence_zh"):
            if not v.get(f):
                errs.append("生词 %s 缺少字段 %s" % (v.get("word", "?"), f))
                break
        else:
            n = len(v["sentence"].split())
            if not (8 <= n <= 20):
                errs.append("生词 %s 例句 %d 词，应为 8-20 词的简单句" % (v["word"], n))
    quiz = data.get("quiz") or []
    if len(quiz) != 4:
        errs.append("Quiz %d 题，应为 4 题" % len(quiz))
    for i, q in enumerate(quiz, 1):
        opts = q.get("options") or []
        if len(opts) != 4:
            errs.append("Quiz 第 %d 题选项 %d 个，应为 4 个" % (i, len(opts)))
        a = q.get("answer")
        if not isinstance(a, int) or not (0 <= a < len(opts)):
            errs.append("Quiz 第 %d 题 answer 非法" % i)
        if not q.get("q_zh"):
            errs.append("Quiz 第 %d 题缺少题干翻译 q_zh" % i)
        if not q.get("explain_zh"):
            errs.append("Quiz 第 %d 题缺少解析" % i)
    return errs


def fix_hint(data, tg):
    """把校验问题翻译成「具体要砍/加多少词」的指令。

    只说「Level 2 太长」模型往往改不动；给出当前词数、目标区间和要删的词数，压缩才稳定。
    """
    words = {}
    for lv in ("1", "2", "3"):
        words[lv] = len((((data.get("levels") or {}).get(lv) or {}).get("body") or "").split())

    lines = []
    for lv in ("1", "2", "3"):
        w, (lo, hi) = words[lv], tg[lv]
        if w > hi:
            lines.append(
                "Level %s is %d words. It MUST be %d-%d words. Delete about %d words: "
                "drop whole sentences that carry the least important details. "
                "Do NOT replace a long sentence with a shorter rewording of the same idea, "
                "and do NOT move text from Level 3 into Level 2."
                % (lv, w, lo, hi, w - hi))
        elif w < lo:
            lines.append(
                "Level %s is %d words. It MUST be %d-%d words. Add about %d words of detail "
                "taken from the source article." % (lv, w, lo, hi, lo - w))
    if words["2"] and words["3"] and words["2"] > words["3"] * 0.88:
        lines.append(
            "Level 2 (%d words) is too close to Level 3 (%d words). Level 2 must be at most %d words. "
            "Cut about %d more words from Level 2 only; leave Level 3 as it is."
            % (words["2"], words["3"], int(words["3"] * 0.88), words["2"] - int(words["3"] * 0.88)))
    return lines


def call_api(key, messages, temperature=0.4):
    req = urllib.request.Request(
        API,
        data=json.dumps({
            "model": MODEL,
            "messages": messages,
            "response_format": {"type": "json_object"},
            "temperature": temperature,
            "max_tokens": 6000,
        }).encode("utf-8"),
        headers={"Content-Type": "application/json", "Authorization": "Bearer " + key},
    )
    with urllib.request.urlopen(req, timeout=240) as r:
        return json.load(r)


def rewrite(article, key=None, verbose=True):
    """article 需含 body。返回 dict：content / usage / attempts / errors"""
    key = key or load_key()
    src = article["body"]
    tg = targets(len(src.split()))
    messages = [
        {"role": "system", "content": SYSTEM},
        {"role": "user", "content": build_prompt(src, tg)},
    ]
    usage_total = {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}
    last_errs, data = [], None

    for attempt in range(1, MAX_ATTEMPTS + 1):
        try:
            resp = call_api(key, messages, temperature=0.4 if attempt == 1 else 0.6)
        except urllib.error.HTTPError as e:
            raise RuntimeError("DeepSeek API 错误 %s: %s" % (e.code, e.read().decode()[:200]))
        u = resp.get("usage") or {}
        for k in usage_total:
            usage_total[k] += u.get(k, 0) or 0
        raw = resp["choices"][0]["message"]["content"]
        try:
            data = json.loads(raw)
        except json.JSONDecodeError:
            last_errs = ["返回内容不是合法 JSON"]
            messages.append({"role": "assistant", "content": raw[:2000]})
            messages.append({"role": "user", "content": "Your last reply was not valid JSON. Reply with valid JSON only."})
            if verbose:
                print("  第 %d 次：JSON 解析失败，重试" % attempt, file=sys.stderr)
            continue

        last_errs = validate(data, tg)
        if verbose:
            print("  第 %d 次：%s" % (attempt, "通过" if not last_errs else "；".join(last_errs)), file=sys.stderr)
        if not last_errs:
            break
        messages.append({"role": "assistant", "content": json.dumps(data, ensure_ascii=False)[:4000]})
        hints = fix_hint(data, tg)
        messages.append({"role": "user", "content":
            "The draft has these problems:\n- " + "\n- ".join(last_errs) +
            ("\n\nExactly what to change:\n- " + "\n- ".join(hints) if hints else "") +
            "\n\nFix every one of them and return the complete corrected JSON.\n"
            "Count the words of each level before you answer: a level that is still outside its range is a failure.\n"
            "If a sentence is too long, split it into two shorter sentences. "
            "Do not change any fact, name, number or date."})
        time.sleep(2)

    return {
        "content": data,
        "usage": usage_total,
        "attempts": attempt,
        "errors": last_errs,
        "targets": tg,
    }


if __name__ == "__main__":
    art = json.load(open(sys.argv[1], encoding="utf-8"))
    res = rewrite(art)
    print(json.dumps(res, ensure_ascii=False, indent=2))
