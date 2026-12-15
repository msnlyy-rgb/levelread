"""批量试产：每个分类取 1 篇，跑完整抓取 + 改写 + 校验流程，输出验收报告。

用法：
    ../.venv/bin/python trial.py            # 四类各 1 篇
    ../.venv/bin/python trial.py 2          # 指定每类篇数
"""
import json
import os
import sys
import time

import fetch
import rewrite

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(BASE, "cache", "trial")
os.makedirs(OUT, exist_ok=True)

CATS = ["tech", "football", "china", "world"]
CN = {"tech": "科技", "football": "足球", "china": "中国相关", "world": "国际"}


def pick(cands, per_cat):
    picked = []
    for cat in CATS:
        got = [c for c in cands if c["category"] == cat and 200 <= c.get("words", 0) <= 900]
        picked.extend(got[:per_cat])
    return picked


def stats(body):
    ss = rewrite.sentences(body)
    if not ss:
        return 0, 0, 0
    lens = [len(s.split()) for s in ss]
    return len(body.split()), max(lens), round(sum(lens) / len(lens), 1)


def main():
    per_cat = int(sys.argv[1]) if len(sys.argv) > 1 else 1
    print("=== 抓取候选 ===", file=sys.stderr)
    cands = fetch.collect(with_body=True, per_source=8)
    print("可用候选 %d 篇" % len(cands), file=sys.stderr)
    arts = pick(cands, per_cat)
    if not arts:
        print("没有可用候选", file=sys.stderr)
        return

    key = rewrite.load_key()
    total = {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}
    report = []
    for i, a in enumerate(arts, 1):
        print("\n=== [%d/%d] %s | %s ===" % (i, len(arts), CN[a["category"]], a["title"][:60]), file=sys.stderr)
        t0 = time.time()
        try:
            res = rewrite.rewrite(a, key=key)
        except Exception as e:
            print("  失败: %s" % e, file=sys.stderr)
            report.append({"category": a["category"], "title": a["title"], "error": str(e)})
            continue
        for k in total:
            total[k] += res["usage"].get(k, 0)
        c = res["content"]
        lv = {}
        for n in ("1", "2", "3"):
            lv[n] = stats(c["levels"][n]["body"])
        item = {
            "category": a["category"],
            "source": a["source"],
            "link": a["link"],
            "src_words": a["words"],
            "title": c.get("title"),
            "summary": c.get("summary"),
            "attempts": res["attempts"],
            "errors": res["errors"],
            "targets": res["targets"],
            "level_stats": lv,
            "vocab_n": len(c.get("vocab") or []),
            "quiz_n": len(c.get("quiz") or []),
            "content": c,
            "seconds": round(time.time() - t0, 1),
        }
        report.append(item)
        slug = "%s-%s" % (a["category"], a["link"].rstrip("/").split("/")[-1][:40].replace("?", "_"))
        json.dump(item, open(os.path.join(OUT, slug + ".json"), "w", encoding="utf-8"), ensure_ascii=False, indent=2)

    json.dump(report, open(os.path.join(OUT, "report.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=2)

    print("\n\n================ 验收报告 ================")
    for it in report:
        if it.get("error"):
            print("\n[%s] %s\n  ✗ 失败: %s" % (CN[it["category"]], it["title"][:60], it["error"]))
            continue
        print("\n[%s] %s  （%s，原文 %d 词，%d 次尝试，%.0f 秒）"
              % (CN[it["category"]], it["title"], it["source"], it["src_words"], it["attempts"], it["seconds"]))
        print("  摘要: %s" % it["summary"])
        for n in ("1", "2", "3"):
            w, mx, av = it["level_stats"][n]
            lo, hi = it["targets"][n]
            flag = "✓" if lo <= w <= hi else "✗"
            print("  L%s %s %d 词(目标%d-%d) 最长句%d 平均%.1f" % (n, flag, w, lo, hi, mx, av))
        print("  生词 %d 个 | Quiz %d 题 | 遗留问题: %s"
              % (it["vocab_n"], it["quiz_n"], "无" if not it["errors"] else "；".join(it["errors"])))
        print("  L1 开头: %s" % it["content"]["levels"]["1"]["body"][:150].replace("\n", " "))
    print("\n总消耗: prompt=%d completion=%d total=%d token"
          % (total["prompt_tokens"], total["completion_tokens"], total["total_tokens"]))
    cost = total["prompt_tokens"] / 1e6 * 2 + total["completion_tokens"] / 1e6 * 8
    print("估算成本: ¥%.3f（%d 篇）" % (cost, len(report)))


if __name__ == "__main__":
    main()
