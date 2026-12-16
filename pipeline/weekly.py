"""一次备一周：按 7 天轮换表连出 N 篇，日期写到未来，站点前端按日期放行。

用法：
    ../.venv/bin/python weekly.py                      # 从今天起连出 7 篇
    ../.venv/bin/python weekly.py --start 2026-12-21   # 指定起始日期
    ../.venv/bin/python weekly.py --days 3             # 只出 3 篇
    ../.venv/bin/python weekly.py --dry-run            # 只选文，不改写、不落盘

与 daily.py 的区别：
- RSS 只抓一次，新鲜度窗口放宽到 7 天（否则周末批量时某些类目没稿）
- 每篇按「周一…周日」的轮换表落到对应日期，article id 前缀即发布日期
- 某一篇失败不影响其余篇，可单独用 daily.py --date 补跑

发布方式：全部 push 上线，前端只显示 date <= 今天的文章（零自动化）。
"""
import os
import subprocess
import sys
from datetime import date, timedelta

import build
import fetch
import rewrite

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def arg(name):
    return sys.argv[sys.argv.index(name) + 1] if name in sys.argv else None


def main():
    start = date.fromisoformat(arg("--start")) if arg("--start") else date.today()
    days = int(arg("--days") or 7)
    force = arg("--cat")   # 可选：所有日期都强制用这个题材（补跑某一类时用）
    dry = "--dry-run" in sys.argv

    fresh = fetch.candidates(per_source=12, max_age_hours=168)
    print("候选 %d 篇（7 天新鲜度窗口）" % len(fresh), file=sys.stderr)
    if not fresh:
        sys.exit("没有任何候选文章")

    used = fetch.published_links()
    d = build.get_dict()
    cost_total, done = 0.0, 0

    for i in range(days):
        day = start + timedelta(days=i)
        c, key = fetch.pick_from(fresh, day, force, used)
        if not c:
            print("\n!! %s 没有可选文章，跳过" % day, file=sys.stderr)
            continue
        used.add(c["link"])
        label = fetch.SUB_CN.get(key) or fetch.CAT_CN.get(key, key)
        print("\n=== %s（周%d）[%s] %s" % (day, day.weekday() + 1, label, c["title"]), file=sys.stderr)
        print("  来源 %s | 原文 %d 词" % (c["source"], c.get("words", 0)), file=sys.stderr)
        if dry:
            continue

        try:
            res = rewrite.rewrite(c, key=rewrite.load_key())
        except Exception as e:
            print("  !! 改写失败，跳过这篇：%s" % e, file=sys.stderr)
            continue

        item = {
            "category": c["category"],
            "sub": c.get("sub", ""),
            "source": c["source"],
            "link": c["link"],
            "date": day.isoformat(),
            "content": res["content"],
        }
        aid, art = build.write_article(item, d)
        build.reindex()

        u = res["usage"]
        cost = u.get("prompt_tokens", 0) / 1e6 * 2 + u.get("completion_tokens", 0) / 1e6 * 8
        cost_total += cost
        done += 1
        print("  已写入 %s" % aid, file=sys.stderr)
        print("  中文：%s" % art.get("title_zh", ""), file=sys.stderr)
        print("  L1 %d / L2 %d / L3 %d 词 | 生词 %d | Quiz %d | 词典 %d 词"
              % tuple([len(art["levels"][n]["body"].split()) for n in ("1", "2", "3")]
                      + [len(art["vocab"]), len(art["quiz"]), len(art["dict"])]), file=sys.stderr)
        print("  尝试 %d 次 | 遗留问题：%s | 警告：%s | 估算 ¥%.3f"
              % (res["attempts"], "；".join(res["errors"]) or "无",
                 "；".join(res.get("warnings") or []) or "无", cost), file=sys.stderr)

        print("  生成音频 ...", file=sys.stderr)
        try:
            subprocess.run([sys.executable, os.path.join(BASE, "pipeline", "tts.py"), aid], check=True)
        except subprocess.CalledProcessError as e:
            print("  !! 音频生成失败（文章已写入，可单独重跑 tts.py）：%s" % e, file=sys.stderr)

    print("\n完成：%d / %d 篇，合计估算 ¥%.3f" % (done, days, cost_total), file=sys.stderr)


if __name__ == "__main__":
    main()
