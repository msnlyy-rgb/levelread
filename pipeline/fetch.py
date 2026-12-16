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
from datetime import date, datetime, timezone
from email.utils import parsedate_to_datetime

try:
    import trafilatura as _TRAFILATURA
except ImportError:
    _TRAFILATURA = None

UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
TIMEOUT = 25

# category: world(国际) / tech(科技) / psych(心理学) / edu(教育) / life(生活)
# life 类用 sub 细分：health(健康) / sport(运动) / abroad(海外生活)
# 全部为国外站点；min_words 可按源放宽正文下限
SOURCES = [
    {"name": "NPR World", "category": "world", "url": "https://feeds.npr.org/1004/rss.xml"},
    {"name": "NPR News", "category": "world", "url": "https://feeds.npr.org/1006/rss.xml"},
    {"name": "TechCrunch", "category": "tech", "url": "https://techcrunch.com/feed/"},
    {"name": "The Verge", "category": "tech", "url": "https://www.theverge.com/rss/index.xml"},
    {"name": "NPR Health", "category": "life", "sub": "health", "url": "https://feeds.npr.org/1128/rss.xml"},
    {"name": "Runner's World", "category": "life", "sub": "sport", "url": "https://www.runnersworld.com/rss/all.xml/"},
    {"name": "Matador Network", "category": "life", "sub": "abroad", "url": "https://matadornetwork.com/feed/"},
    {"name": "Nomadic Matt", "category": "life", "sub": "abroad", "url": "https://www.nomadicmatt.com/feed/"},
    {"name": "ScienceDaily Mind & Brain", "category": "psych", "url": "https://www.sciencedaily.com/rss/mind_brain.xml"},
    {"name": "ScienceDaily Social Psychology", "category": "psych",
     "url": "https://www.sciencedaily.com/rss/mind_brain/social_psychology.xml"},
    {"name": "Neuroscience News", "category": "psych", "url": "https://neurosciencenews.com/feed/"},
    {"name": "NPR Education", "category": "edu", "url": "https://feeds.npr.org/1013/rss.xml"},
    {"name": "EdSurge", "category": "edu", "url": "https://www.edsurge.com/articles_rss"},
    {"name": "Education Next", "category": "edu", "url": "https://www.educationnext.org/feed/"},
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

# 所有分类都排除：敏感内容、互动小游戏、广告
SKIP_TITLE_ALL = (
    "horoscope", "crossword", "wordle", "quiz", "obituary",
    "election", "shooting", "killed", "dead", "death toll", "war", "attack",
    "rape", "abuse", "suicide", "protest", "sanction",
    "sponsored", "advertisement",
)

# 仅新闻类排除：评论、预测、榜单等非事实文体。
# 生活类不套用——生活类标题几乎都含 tips / recipe / ratings 这些词，套上就抓不到东西了。
SKIP_TITLE_NEWS = (
    "recipe", "opinion", "column", "letter", "verdict", "fan says", "views:", "podcast",
    "preview", "predictions", "prediction", "ratings", "best bets", "tips",
)


# 生活类额外排除：促销/联盟营销文（学不到地道表达，内容也偏广告）
PROMO = re.compile(
    r"(\d+\s*%\s*off|\bdeals?\b|\bdiscount\b|\bcoupon\b|\bblack friday\b|\bcyber monday\b|\bgift guide\b|\$\d)",
    re.I,
)

# 足球类额外排除：转会八卦/传闻。标题党、事实性弱、套路固定，读不到地道表达。
# 保留比赛战报、人物访谈、战术/青训分析这类有内容的稿子。
# （足球题材已下线，源里不再有 football 类目；这段留着以防以后恢复足球源。）
GOSSIP = re.compile(
    r"(transfer|january signing|summer signing|hijack|\boffered\b|buyout|"
    r"responds to|interest amid|amid interest|\bexit\b|top target|relegation prediction|"
    r"reach(?:es)? decision|priorit|linked with|eyeing|set to sign|wantaway|"
    r"\bagent\b|contract talks|swap deal|\bsigning\b|make contact|could earn|from sale)",
    re.I,
)


def skip_title(item):
    t = item["title"].lower()
    if any(k in t for k in SKIP_TITLE_ALL):
        return True
    if item["category"] != "life" and any(k in t for k in SKIP_TITLE_NEWS):
        return True
    if item["category"] == "life" and PROMO.search(item["title"]):
        return True
    if item["category"] == "football" and GOSSIP.search(item["title"]):
        return True
    return False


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
        if any(s in link for s in src.get("skip_url", [])):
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
            "sub": src.get("sub", ""),
            "min_words": src.get("min_words", MIN_BODY_WORDS),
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


def candidates(per_source=6, max_age_hours=48):
    """抓全部源的 RSS（不抓正文），过滤后按发布时间倒序返回。"""
    seen_links, cands = set(), []
    for src in SOURCES:
        print("抓取 %s ..." % src["name"], file=sys.stderr)
        for it in fetch_rss(src)[:per_source]:
            if it["link"] in seen_links:
                continue
            if skip_title(it):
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
    return fresh


def collect(with_body=False, per_source=6, max_age_hours=48):
    """抓取全部源，返回去重后的候选文章。with_body=True 时逐篇抓正文。"""
    fresh = candidates(per_source, max_age_hours)
    if with_body:
        kept = []
        for c in fresh:
            body, n = extract_body(c["link"])
            if n < c.get("min_words", MIN_BODY_WORDS):
                print("    [丢弃] 正文过短(%d词): %s" % (n, c["title"][:50]), file=sys.stderr)
                continue
            c["body"], c["words"] = body, n
            kept.append(c)
        fresh = kept
    return fresh


# ---------- 每日选文：7 天固定轮换表（周一=0），主类没新稿就用国际补位 ----------
# 题材顺序按端端 2026-12-16 定：健康 → 科技 → 运动 → 海外生活 → 国际 → 心理学 → 教育
# （原「两性」因找不到质量合格的源暂不上；足球 / 中国 / 美食 / 生活技巧 已下线）
WEEK_PLAN = {0: "health", 1: "tech", 2: "sport", 3: "abroad", 4: "world", 5: "psych", 6: "edu"}
FALLBACK = ["world"]
# sub 走 life 大类；psych / edu / tech / world 是平级类目（不在 SUB_CN 里，_match 会按 category 比）
SUB_CN = {"tips": "生活技巧", "health": "健康", "food": "美食", "sport": "运动", "abroad": "海外生活"}
CAT_CN = {"world": "国际", "tech": "科技", "psych": "心理学", "edu": "教育"}


def _match(c, key):
    return c.get("sub") == key if key in SUB_CN else c["category"] == key


def pick_for_date(cands, day=None, exclude_links=(), force=None):
    """从候选里选出当天要发的 1 篇，返回 (候选, 实际命中的类目)。

    force 可指定类目（试产用）；exclude_links 用来跳过已经发过的文章。
    """
    day = day or date.today()
    key = force or WEEK_PLAN[day.weekday()]
    order = [key] + [k for k in FALLBACK if k != key]
    for k in order:
        for c in cands:
            if c["link"] not in exclude_links and _match(c, k):
                return c, k
    for c in cands:  # 全部落空：退而取任意一篇还没发过的
        if c["link"] not in exclude_links:
            return c, c.get("sub") or c["category"]
    return None, None


def pick_from(fresh, day=None, force=None, exclude_links=()):
    """从已抓好的候选里按轮换表选 1 篇，正文按需抓——拿到第一篇合格的就停。

    批量出稿（一次跑 7 天）时先调一次 candidates()，再对每一天调本函数，避免反复抓 RSS。
    """
    day = day or date.today()
    key = force or WEEK_PLAN[day.weekday()]
    order = [key] + [k for k in FALLBACK if k != key]
    for k in order:
        for c in fresh:
            if c["link"] in exclude_links or not _match(c, k):
                continue
            body, n = extract_body(c["link"])
            if n < c.get("min_words", MIN_BODY_WORDS):
                print("    [丢弃] 正文过短(%d词): %s" % (n, c["title"][:50]), file=sys.stderr)
                continue
            c["body"], c["words"] = body, n
            return c, k
    return None, None


def pick_with_body(day=None, force=None, exclude_links=(), max_age_hours=48, per_source=6):
    """抓一次 RSS 再选文。max_age_hours 放宽到 168 就是「一次备一周」的批量模式。"""
    return pick_from(candidates(per_source, max_age_hours), day, force, exclude_links)


def published_links():
    """已上线文章的原文链接，避免每天重复选到同一篇。"""
    import glob
    import os
    base = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    links = set()
    for p in glob.glob(os.path.join(base, "data", "articles", "*.json")):
        try:
            links.add(json.load(open(p, encoding="utf-8")).get("link", ""))
        except Exception:
            pass
    return links


if __name__ == "__main__":
    want_body = "--body" in sys.argv

    if "--pick" in sys.argv:
        day = date.fromisoformat(sys.argv[sys.argv.index("--date") + 1]) if "--date" in sys.argv else None
        force = sys.argv[sys.argv.index("--cat") + 1] if "--cat" in sys.argv else None
        c, key = pick_with_body(day, force, published_links())
        if not c:
            print("没有可选的文章", file=sys.stderr)
            sys.exit(1)
        print("选中 [%s] %s（%s，正文 %d 词）" % (key, c["title"], c["source"], c.get("words", 0)), file=sys.stderr)
        print(json.dumps(c, ensure_ascii=False, indent=2))
        sys.exit(0)

    cands = collect(with_body=want_body)
    if "--json" in sys.argv:
        print(json.dumps(cands, ensure_ascii=False, indent=2))
    else:
        print("\n共 %d 篇候选\n" % len(cands))
        for c in cands:
            extra = ""
            if want_body:
                extra = " | 正文 %d 词" % c.get("words", 0)
            label = c.get("sub") or c["category"]
            print("[%s] %s%s\n    %s" % (label, c["title"], extra, c["link"]))
