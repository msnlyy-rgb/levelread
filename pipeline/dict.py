"""文章级词典：点词即查。

数据来源：有道词典公开接口（带美式音标 + 中文释义），结果缓存在
cache/gloss_cache.json，同一个词只查一次，之后完全离线。

用法：
    python3 dict.py "Some English sentence"     # 试查
"""
import json
import os
import re
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE_PATH = os.path.join(BASE, "cache", "gloss_cache.json")
WORD_RE = re.compile(r"[A-Za-z][A-Za-z'’-]*")
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
DICTS = "%7B%22count%22%3A99%2C%22dicts%22%3A%5B%5B%22ec%22%2C%5B%5D%5D%5D%7D"

# 基础功能词不查也不显示，点它们没有学习价值
STOPWORDS = set("""
a an the and or but if then than that this these those there here
i you he she it we they me him her us them my your his its our their
is am are was were be been being do does did doing done have has had having
will would shall should can could may might must
of in on at to from by for with about as into like through after over between
under above below up down out off again further once
not no nor so too very just only also still yet
what which who whom whose when where why how all any both each few more most
other some such own same
""".split())


def _get(url, timeout=12):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", errors="ignore")


def _clean(lines, limit=2, width=44):
    out = []
    for line in lines[:limit]:
        line = line.strip()
        if not line:
            continue
        out.append(line if len(line) <= width else line[:width] + "…")
    return "；".join(out)


def query(word):
    """查一个词，返回 [ipa, zh]；查不到返回 None。"""
    w = word.lower()
    try:
        raw = _get("https://dict.youdao.com/jsonapi?xmlVersion=5.1&client=mobile&q=%s&dicts=%s"
                   % (urllib.parse.quote(w), DICTS))
        data = json.loads(raw)
    except Exception:
        data = {}

    ipa, zh = "", ""
    simple = (data.get("simple") or {}).get("word") or []
    if simple:
        ipa = simple[0].get("usphone") or simple[0].get("ukphone") or ""
    for item in (data.get("ec") or {}).get("word") or []:
        if not ipa:
            ipa = item.get("usphone") or item.get("ukphone") or ""
        trs = item.get("trs") or []
        lines = []
        for t in trs:
            for tr in t.get("tr") or []:
                line = (tr.get("l") or {}).get("i")
                if isinstance(line, list):
                    lines.extend(line)
                elif isinstance(line, str):
                    lines.append(line)
        if lines:
            zh = _clean(lines)
            break

    if not zh:
        try:
            raw = _get("https://dict.youdao.com/suggest?num=1&ver=3.0&doctype=json&cache=false&le=en&q=%s"
                       % urllib.parse.quote(w))
            entries = (json.loads(raw).get("data") or {}).get("entries") or []
            if entries:
                zh = _clean([entries[0].get("explain", "")])
        except Exception:
            pass

    if not zh and not ipa:
        return None

    if not ipa:
        base = re.sub(r"(?:'s|ies|es|s|ed|ing|ly)$", "", w)
        if base != w and len(base) >= 3:
            try:
                raw = _get("https://dict.youdao.com/jsonapi?xmlVersion=5.1&client=mobile&q=%s&dicts=%s"
                           % (urllib.parse.quote(base), DICTS))
                s = (json.loads(raw).get("simple") or {}).get("word") or []
                if s:
                    ipa = s[0].get("usphone") or s[0].get("ukphone") or ""
            except Exception:
                pass

    return ["/%s/" % ipa if ipa else "", zh]


class Dict:
    def __init__(self, workers=8, max_new=800):
        self.cache = {}
        if os.path.exists(CACHE_PATH):
            try:
                self.cache = json.load(open(CACHE_PATH, encoding="utf-8"))
            except Exception:
                self.cache = {}
        self.workers = workers
        self.max_new = max_new
        self.dirty = False

    def save(self):
        if not self.dirty:
            return
        os.makedirs(os.path.dirname(CACHE_PATH), exist_ok=True)
        tmp = CACHE_PATH + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(self.cache, f, ensure_ascii=False)
        os.replace(tmp, CACHE_PATH)
        self.dirty = False

    def for_texts(self, texts):
        """返回 {word: [ipa, zh]}，覆盖这些文本里的全部单词。"""
        words = set()
        for t in texts:
            for m in WORD_RE.findall(t):
                w = m.strip("'’-").lower()
                if len(w) >= 2 and w not in STOPWORDS:
                    words.add(w)
        todo = [w for w in words if w not in self.cache]
        if len(todo) > self.max_new:
            todo = todo[:self.max_new]
        if todo:
            print("查询 %d 个新词..." % len(todo), flush=True)
            failed = []
            with ThreadPoolExecutor(max_workers=self.workers) as ex:
                for w, res in zip(todo, ex.map(self._safe_query, todo)):
                    self.cache[w] = res if res else []
                    self.dirty = True
                    if not res:
                        failed.append(w)
            self.save()
            if failed:
                print("未查到 %d 个词（已记为空，%s ...）" % (len(failed), ", ".join(failed[:8])), flush=True)
        return {w: self.cache[w] for w in words if self.cache.get(w)}

    @staticmethod
    def _safe_query(w):
        for attempt in range(3):
            try:
                r = query(w)
                if r:
                    return r
            except Exception:
                pass
            time.sleep(0.4 * (attempt + 1))
        return None


if __name__ == "__main__":
    import sys
    text = " ".join(sys.argv[1:]) or "The tiger was tranquilized by rescuers with a dart."
    d = Dict()
    res = d.for_texts([text])
    for k, v in sorted(res.items()):
        print("%-14s %-16s %s" % (k, v[0], v[1]))
