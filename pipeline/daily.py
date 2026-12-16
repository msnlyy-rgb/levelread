"""每日出稿：按 7 天轮换表选 1 篇 → DeepSeek 三级改写 → 写站点数据 → 生成朗读音频。

用法：
    ../.venv/bin/python daily.py                  # 按今天的轮换类目出 1 篇
    ../.venv/bin/python daily.py --cat health     # 指定类目（试产用）
    ../.venv/bin/python daily.py --date 2026-12-20
    ../.venv/bin/python daily.py --dry-run        # 只选文并打印，不改写、不落盘

轮换表（周一=0）：健康 / 科技 / 运动 / 海外生活 / 心理学 / 教育，周日按 ISO 周数轮换补位；
主类没有干净稿就按 CYCLE 顺序顺延。政治敏感与战争类内容在选文阶段就已过滤掉。
触发方式（launchd / GitHub Actions）另行决定，本脚本只负责出稿。
"""
import json
import os
import subprocess
import sys
from datetime import date

import build
import fetch
import rewrite

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def arg(name):
    return sys.argv[sys.argv.index(name) + 1] if name in sys.argv else None


def main():
    day = date.fromisoformat(arg("--date")) if arg("--date") else None
    force = arg("--cat")
    dry = "--dry-run" in sys.argv

    c, key = fetch.pick_with_body(day, force, fetch.published_links())
    if not c:
        sys.exit("没有可选的文章")
    label = fetch.SUB_CN.get(key) or fetch.CAT_CN.get(key, key)
    print("选中 [%s] %s" % (label, c["title"]), file=sys.stderr)
    print("  来源 %s | 原文 %d 词 | %s" % (c["source"], c.get("words", 0), c["link"]), file=sys.stderr)

    if dry:
        print(json.dumps(c, ensure_ascii=False, indent=2))
        return

    res = rewrite.rewrite(c, key=rewrite.load_key())
    content = res["content"]
    item = {
        "category": c["category"],
        "sub": c.get("sub", ""),
        "source": c["source"],
        "link": c["link"],
        "content": content,
    }
    aid, art = build.write_article(item, build.get_dict())
    build.reindex()

    print("\n=== 已写入 %s ===" % aid, file=sys.stderr)
    print("  标题：%s" % art["title"], file=sys.stderr)
    print("  中文：%s" % art.get("title_zh", ""), file=sys.stderr)
    for n in ("1", "2", "3"):
        print("  L%s %d 词" % (n, len(art["levels"][n]["body"].split())), file=sys.stderr)
    print("  生词 %d | Quiz %d | 词典 %d 词" % (len(art["vocab"]), len(art["quiz"]), len(art["dict"])), file=sys.stderr)
    print("  尝试 %d 次 | 遗留问题：%s | 警告：%s"
          % (res["attempts"], "；".join(res["errors"]) or "无",
             "；".join(res.get("warnings") or []) or "无"), file=sys.stderr)

    u = res["usage"]
    cost = u.get("prompt_tokens", 0) / 1e6 * 2 + u.get("completion_tokens", 0) / 1e6 * 8
    print("  消耗 %d token，估算 ¥%.3f" % (u.get("total_tokens", 0), cost), file=sys.stderr)

    print("\n=== 生成音频 ===", file=sys.stderr)
    subprocess.run([sys.executable, os.path.join(BASE, "pipeline", "tts.py"), aid], check=True)
    print("\n完成：%s" % aid, file=sys.stderr)


if __name__ == "__main__":
    main()
