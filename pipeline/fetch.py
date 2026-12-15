"""抓取新闻源 RSS 并提取文章正文。纯标准库实现，无第三方依赖。

用法：
    python3 fetch.py            # 抓取所有源，打印候选列表
    python3 fetch.py --json     # 输出 JSON（含正文），供后续脚本使用
"""
import html
import json
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime

try:
    import trafilatura as _TRAFILATURA
except ImportError:
    _TRAFILATURA = None

UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
TIMEOUT = 25

# category: world(国际综合) / tech(科技AI) / football(足球) / china(中国相关)
SOURCES = [
    {"name": "NPR World", "category": "world", "url": "https://feeds.npr.org/1004/rss.xml"},
    {"name": "NPR News", "category": "world", "url": "https://feeds.npr.org/1006/rss.xml"},
    {"name": "TechCrunch", "category": "tech", "url": "https://techcrunch.com/feed/"},
    {"name": "The Verge", "category": "tech", "url": "https://www.theverge.com/rss/index.xml"},
    {"name": "Football365", "category": "football", "url": "https://www.football365.com/feed"},
    {"name": "Football Italia", "category": "football", "url": "https://www.football-italia.net/feed"},
    {"name": "Sixth Tone", "category": "china", "url": "https://www.sixthtone.com/rss"},
]

MAX_BODY_WORDS = 700   # 超过就截断，控制改写成本，也降低压缩难度
MIN_BODY_WORDS = 150   # 低于此值视为提取失败

# 正文里常见的噪音段落关键词，命中则丢弃
NOISE = (
    "subscribe", "newsletter", "sign up", "donate", "sponsor", "advertisement",
    "cookie", "privacy policy", "all rights reserved", "follow us", "download the app",
    "click here", "read more", "editor's note", "hide caption", "toggle caption",
    "this article was", "support our journalism", "npr is", "getty images",
    "associated press", "reuters", "copyright",
)

# 标题里出现这些词的文章直接排除（不适合语言学习 / 敏感）
SKIP_TITLE = (
    "horoscope", "crossword", "wordle", "quiz", "recipe", "obituary",
    "election", "shooting", "killed", "dead", "death toll", "war", "attack",
    "rape", "abuse", "suicide", "protest", "sanction",
    "opinion", "column", "letter", "verdict", "fan says", "views:", "podcast",
    "preview", "predictions", "ratings", "best bets", "tips",
)


def http_get(url, timeout=TIMEOUT):
    req = urllib.request.Request(url, headers={
        "User-Agent": UA,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
    })
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", errors="ignore")


def parse_date(s):
    if not s:
        return None
    try:
        dt = parsedate_to_datetime(s)
    except Exception:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def strip_tags(s):
    return html.unescape(re.sub(r"<[^>]+>", "", s or "")).strip()


def local(el):
    return el.tag.split("}")[-1]


def child_text(el, name):
    """按本地名取子元素文本，兼容 RSS 与 Atom 的命名空间差异。"""
    for child in el:
        if local(child) == name:
            return child.text or ""
    return ""


def fetch_rss(src):
    """返回该源的条目列表：title / link / summary / published / source / category"""
    try:
        raw = http_get(src["url"])
    except Exception as e:
        print("  [失败] %s: %s" % (src["name"], e), file=sys.stderr)
        return []
    try:
        root = ET.fromstring(re.sub(r"&(?!amp;|lt;|gt;|quot;|apos;|#\d+;)", "&amp;", raw).encode("utf-8"))
    except ET.ParseError as e:
        print("  [解析失败] %s: %s" % (src["name"], e), file=sys.stderr)
        return []

    items = []
    for it in root.iter():
        if local(it) not in ("item", "entry"):
            continue
        title = strip_tags(child_text(it, "title"))
        link = ""
        for child in it:
            if local(child) == "link":
                link = (child.get("href") or child.text or "").strip()
                if link:
                    break
        if not title or not link:
            continue
        desc = ""
        for child in it:
            if local(child) in ("description", "encoded", "summary", "content"):
                txt = strip_tags(child.text or "")
                if len(txt) > len(desc):
                    desc = txt
        pub = None
        for child in it:
            if local(child) in ("pubDate", "date", "published", "updated"):
                pub = parse_date(child.text)
                if pub:
                    break
        items.append({
            "title": title,
            "link": link,
            "summary": desc[:400],
            "published": pub.isoformat() if pub else None,
            "source": src["name"],
            "category": src["category"],
        })
    return items


def extract_body(url):
    """抓取文章页，返回 (正文, 词数)。优先用 trafilatura，失败则退回 <p> 启发式。"""
    try:
        page = http_get(urllib.parse.quote(url, safe=":/?&=%#"), timeout=30)
    except Exception as e:
        print("    [正文抓取失败] %s" % e, file=sys.stderr)
        return "", 0

    body = ""
    if _TRAFILATURA:
        try:
            body = _TRAFILATURA.extract(
                page, include_comments=False, include_tables=False, favor_precision=True
            ) or ""
        except Exception as e:
            print("    [trafilatura 异常] %s" % e, file=sys.stderr)

    if len(body.split()) < MIN_BODY_WORDS:
        page2 = re.sub(r"(?is)<(script|style|noscript|figure|figcaption|nav|footer|aside)[^>]*>.*?</\1>", " ", page)
        paras = re.findall(r"(?is)<p[^>]*>(.*?)</p>", page2)
        out, seen = [], set()
        for p in paras:
            t = re.sub(r"\s+", " ", strip_tags(p)).strip()
            if len(t) < 60 or len(t.split()) < 12:
                continue
            if any(k in t.lower() for k in NOISE) or t in seen:
                continue
            seen.add(t)
            out.append(t)
        fallback = "\n\n".join(out)
        if len(fallback.split()) > len(body.split()):
            body = fallback

    words = body.split()
    if len(words) > MAX_BODY_WORDS:
        body = " ".join(words[:MAX_BODY_WORDS])
    return body.strip(), len(body.split())


def collect(with_body=False, per_source=6, max_age_hours=48):
    """抓取全部源，返回去重后的候选文章。with_body=True 时逐篇抓正文。"""
    seen_links, cands = set(), []
    for src in SOURCES:
        print("抓取 %s ..." % src["name"], file=sys.stderr)
        items = fetch_rss(src)[:per_source]
        for it in items:
            if it["link"] in seen_links:
                continue
            if any(k in it["title"].lower() for k in SKIP_TITLE):
                continue
            seen_links.add(it["link"])
            cands.append(it)

    now = datetime.now(timezone.utc)
    fresh = []
    for c in cands:
        if not c["published"]:
            fresh.append(c)
            continue
        age = (now - datetime.fromisoformat(c["published"])).total_seconds() / 3600
        if age <= max_age_hours:
            fresh.append(c)
    fresh.sort(key=lambda x: x["published"] or "", reverse=True)

    if with_body:
        kept = []
        for c in fresh:
            body, n = extract_body(c["link"])
            if n < MIN_BODY_WORDS:
                print("    [丢弃] 正文过短(%d词): %s" % (n, c["title"][:50]), file=sys.stderr)
                continue
            c["body"], c["words"] = body, n
            kept.append(c)
        fresh = kept
    return fresh


if __name__ == "__main__":
    want_body = "--body" in sys.argv
    cands = collect(with_body=want_body)
    if "--json" in sys.argv:
        print(json.dumps(cands, ensure_ascii=False, indent=2))
    else:
        print("\n共 %d 篇候选\n" % len(cands))
        for c in cands:
            extra = ""
            if want_body:
                extra = " | 正文 %d 词" % c.get("words", 0)
            print("[%s] %s%s\n    %s" % (c["category"], c["title"], extra, c["link"]))
