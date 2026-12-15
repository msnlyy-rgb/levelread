/* 分级新闻阅读器 —— 前端逻辑（无框架、无构建） */
(function () {
  "use strict";

  var LS = {
    read: "lr_read",
    streak: "lr_streak",
    level: "lr_level",
    wb: "lr_wb",
    quiz: "lr_quiz",
    zh: "lr_zh"
  };

  function get(key, def) {
    try {
      var v = localStorage.getItem(key);
      return v ? JSON.parse(v) : def;
    } catch (e) {
      return def;
    }
  }
  function set(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
  }
  function today() {
    var d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function daysBetween(a, b) {
    return Math.round((new Date(b) - new Date(a)) / 86400000);
  }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  /* ---------- 学习状态 ---------- */
  var Read = {
    all: function () { return get(LS.read, {}); },
    has: function (id) { return !!this.all()[id]; },
    mark: function (id) {
      var r = this.all();
      if (r[id]) return;
      r[id] = today();
      set(LS.read, r);
      var s = get(LS.streak, { last: null, count: 0 });
      if (s.last === today()) {
        /* 今天已计过 */
      } else if (s.last && daysBetween(s.last, today()) === 1) {
        s.count += 1; s.last = today();
      } else {
        s.count = 1; s.last = today();
      }
      set(LS.streak, s);
    },
    streak: function () { return get(LS.streak, { last: null, count: 0 }).count || 0; }
  };

  var WB = {
    all: function () { return get(LS.wb, []); },
    has: function (w) {
      w = w.toLowerCase();
      return this.all().some(function (x) { return x.word === w; });
    },
    add: function (item) {
      var list = this.all();
      if (list.some(function (x) { return x.word === item.word.toLowerCase(); })) return false;
      list.unshift({
        word: item.word.toLowerCase(),
        ipa: item.ipa || "",
        zh: item.zh || "",
        sentence: item.sentence || "",
        aid: item.aid || "",
        at: today(),
        box: 0,
        next: today()
      });
      set(LS.wb, list);
      return true;
    },
    remove: function (w) {
      set(LS.wb, this.all().filter(function (x) { return x.word !== w; }));
    },
    due: function () {
      var t = today();
      return this.all().filter(function (x) { return !x.next || x.next <= t; });
    },
    grade: function (w, ok) {
      var list = this.all();
      list.forEach(function (x) {
        if (x.word !== w) return;
        x.box = ok ? Math.min(x.box + 1, 4) : 0;
        var gap = [1, 2, 4, 7, 15][x.box];
        var d = new Date();
        d.setDate(d.getDate() + gap);
        x.next = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
      });
      set(LS.wb, list);
    }
  };

  /* ---------- 工具 ---------- */
  var CN = { tech: "科技", football: "足球", china: "中国", world: "国际" };
  var LEVEL_NOTE = {
    "1": "Level 1 · 常用词、短句，适合轻松起步",
    "2": "Level 2 · 表达自然，细节更多",
    "3": "Level 3 · 贴近原文，词汇更丰富"
  };

  function minutes(words) { return Math.max(1, Math.round(words / 150)); }

  function getJSON(url) {
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error("加载失败: " + url);
      return r.json();
    });
  }

  function head(title) {
    var s = Read.streak();
    return '<header class="site"><a class="name" href="index.html">分级新闻</a>' +
      '<span class="meta">' + (s ? "已连续 " + s + " 天" : "今天读一篇") + "</span></header>";
  }

  function foot() {
    return '<footer class="site"><a href="index.html">首页</a><a href="wordbook.html">生词本</a>' +
      '<span>内容由 AI 自动改写，事实以原文为准</span></footer>';
  }

  /* ---------- 首页 ---------- */
  function initIndex() {
    var app = document.getElementById("app");
    var cat = "all";
    getJSON("data/index.json").then(function (list) {
      function render() {
        var items = list.filter(function (a) { return cat === "all" || a.category === cat; });
        if (!items.length) {
          app.innerHTML = head() + '<div class="empty">这个分类还没有文章</div>' + foot();
          return;
        }
        var byDay = {};
        items.forEach(function (a) { (byDay[a.date] = byDay[a.date] || []).push(a); });
        var days = Object.keys(byDay).sort().reverse();
        var html = head() +
          '<nav class="tabs">' +
          [["all", "全部"], ["tech", "科技"], ["football", "足球"], ["china", "中国"], ["world", "国际"]]
            .map(function (t) {
              return '<button data-cat="' + t[0] + '" class="' + (cat === t[0] ? "on" : "") + '">' + t[1] + "</button>";
            }).join("") + "</nav>";
        days.forEach(function (d) {
          html += '<div class="day">' + d + "</div>";
          byDay[d].forEach(function (a) {
            var w = (a.words && a.words[a.level || "2"]) || 0;
            html += '<a class="card" href="article.html?id=' + encodeURIComponent(a.id) + '">' +
              "<h2>" + esc(a.title) + "</h2>" +
              "<p>" + esc(a.summary || "") + "</p>" +
              '<div class="row"><span class="tag">' + (CN[a.category] || a.category) + "</span>" +
              '<span class="tag">' + esc(a.source || "") + "</span>" +
              "<span>" + w + " 词 · 约 " + minutes(w) + " 分钟</span>" +
              (Read.has(a.id) ? '<span class="tag read">已读</span>' : "") +
              "</div></a>";
          });
        });
        app.innerHTML = html + foot();
        Array.prototype.forEach.call(app.querySelectorAll("nav.tabs button"), function (b) {
          b.onclick = function () { cat = b.getAttribute("data-cat"); render(); };
        });
      }
      render();
    }).catch(function (e) {
      app.innerHTML = head() + '<div class="empty">还没有内容，先跑一次生成脚本</div>' + foot();
      console.error(e);
    });
  }

  /* ---------- 阅读页 ---------- */
  function initArticle() {
    var app = document.getElementById("app");
    var id = new URLSearchParams(location.search).get("id");
    if (!id) { location.href = "index.html"; return; }

    getJSON("data/articles/" + id + ".json").then(function (art) {
      var level = get(LS.level, "1");
      var showZh = get(LS.zh, false);
      var dict = art.dict || {};
      var vocabMap = {};
      (art.vocab || []).forEach(function (v) { vocabMap[v.word.toLowerCase()] = v; });

      function lookup(raw) {
        var w = raw.toLowerCase();
        if (dict[w]) return { word: raw, ipa: dict[w][0], zh: dict[w][1] };
        if (vocabMap[w]) return { word: raw, ipa: vocabMap[w].ipa, zh: vocabMap[w].zh };
        var base = w.replace(/(?:'s|s|es|ed|ing|ly)$/, "");
        if (dict[base]) return { word: raw, ipa: dict[base][0], zh: dict[base][1] };
        return null;
      }

      function linkify(text) {
        return esc(text).replace(/[A-Za-z][A-Za-z'’-]*/g, function (m) {
          var key = m.toLowerCase();
          if (!lookup(m)) return m;
          var saved = WB.has(key) ? " saved" : "";
          return '<span class="w' + saved + '" data-w="' + key + '">' + m + "</span>";
        });
      }

      function renderBody() {
        var lv = art.levels[level];
        var paras = lv.body.split(/\n+/).filter(Boolean);
        var zhs = (lv.zh || "").split(/\n+/).filter(Boolean);
        var html = '<div class="body">';
        paras.forEach(function (p, i) {
          html += "<p>" + linkify(p) + "</p>";
          if (zhs[i]) html += '<div class="zh' + (showZh ? "" : " hidden") + '">' + esc(zhs[i]) + "</div>";
        });
        return html + "</div>";
      }

      function renderVocab() {
        if (!art.vocab || !art.vocab.length) return "";
        var html = '<div class="section"><h3>本篇重点词</h3><div class="vocab">';
        art.vocab.forEach(function (v) {
          var saved = WB.has(v.word);
          html += '<div class="v"><div class="top"><span class="word">' + esc(v.word) + "</span>" +
            '<span class="pos">' + esc(v.pos || "") + '</span><span class="ipa">' + esc(v.ipa || "") + "</span></div>" +
            '<div class="zh">' + esc(v.zh) + "</div>" +
            '<div class="sent">' + esc(v.sentence || "") + "</div>" +
            '<button class="btn" data-add="' + esc(v.word) + '">' + (saved ? "已在生词本" : "加入生词本") + "</button></div>";
        });
        return html + "</div></div>";
      }

      function renderQuiz() {
        if (!art.quiz || !art.quiz.length) return "";
        var saved = (get(LS.quiz, {})[id]) || {};
        var html = '<div class="section"><h3>Quiz</h3><div class="quiz">';
        var right = 0, answered = 0;
        art.quiz.forEach(function (q, i) {
          var pick = saved[i];
          html += '<div class="q"><div class="qt">' + (i + 1) + ". " + esc(q.q) + "</div>";
          q.options.forEach(function (o, j) {
            var cls = "opt";
            if (pick !== undefined) {
              if (j === q.answer) cls += " right";
              else if (j === pick) cls += " wrong";
            }
            html += '<button class="' + cls + '" data-q="' + i + '" data-o="' + j + '">' + "ABCD"[j] + ". " + esc(o) + "</button>";
          });
          if (pick !== undefined) {
            answered++;
            if (pick === q.answer) right++;
            html += '<div class="exp">' + esc(q.explain_zh || "") + "</div>";
          }
          html += "</div>";
        });
        if (answered) html += '<div class="score">答对 ' + right + " / " + art.quiz.length + "</div>";
        return html + "</div></div>";
      }

      function render() {
        var w = art.levels[level].body.split(/\s+/).length;
        var html = head() +
          '<div class="article-head"><h1>' + esc(art.title) + "</h1>" +
          '<div class="sub"><span>' + (CN[art.category] || "") + "</span>" +
          "<span>" + esc(art.date || "") + "</span>" +
          "<span>" + w + " 词 · 约 " + minutes(w) + " 分钟</span>" +
          (art.link ? '<a href="' + esc(art.link) + '" target="_blank" rel="noopener">原文 ' + esc(art.source || "") + " ↗</a>" : "") +
          "</div></div>" +
          '<div class="levels">' +
          ["1", "2", "3"].map(function (n) {
            return '<button data-lv="' + n + '" class="' + (level === n ? "on" : "") + '">Level ' + n + "</button>";
          }).join("") + "</div>" +
          '<div class="level-note">' + LEVEL_NOTE[level] + "</div>" +
          renderBody() +
          '<div class="tools">' +
          '<button id="zhBtn" class="' + (showZh ? "on" : "") + '">' + (showZh ? "隐藏中文翻译" : "显示中文翻译") + "</button>" +
          '<button id="readBtn">' + (Read.has(id) ? "已读 ✓" : "标记已读") + "</button>" +
          '<a class="btn" href="wordbook.html">生词本</a>' +
          "</div>" +
          renderVocab() + renderQuiz() + foot();
        app.innerHTML = html;

        Array.prototype.forEach.call(app.querySelectorAll(".levels button"), function (b) {
          b.onclick = function () {
            level = b.getAttribute("data-lv");
            set(LS.level, level);
            render();
          };
        });
        document.getElementById("zhBtn").onclick = function () {
          showZh = !showZh; set(LS.zh, showZh); render();
        };
        document.getElementById("readBtn").onclick = function () {
          Read.mark(id); render();
        };
        Array.prototype.forEach.call(app.querySelectorAll("[data-add]"), function (b) {
          b.onclick = function () {
            var v = vocabMap[b.getAttribute("data-add").toLowerCase()];
            if (v) WB.add({ word: v.word, ipa: v.ipa, zh: v.zh, sentence: v.sentence, aid: id });
            render();
          };
        });
        Array.prototype.forEach.call(app.querySelectorAll(".quiz .opt"), function (b) {
          b.onclick = function () {
            var all = get(LS.quiz, {});
            all[id] = all[id] || {};
            all[id][b.getAttribute("data-q")] = parseInt(b.getAttribute("data-o"), 10);
            set(LS.quiz, all);
            render();
          };
        });
        Array.prototype.forEach.call(app.querySelectorAll(".body .w"), function (s) {
          s.onclick = function (e) {
            e.stopPropagation();
            var info = lookup(s.textContent);
            if (info) popup(info, id, render);
          };
        });
      }
      render();
    }).catch(function (e) {
      app.innerHTML = head() + '<div class="empty">文章加载失败</div>' + foot();
      console.error(e);
    });
  }

  function popup(info, aid, onChange) {
    var old = document.querySelector(".pop");
    if (old) old.remove();
    var el = document.createElement("div");
    el.className = "pop";
    el.innerHTML = '<button class="x" aria-label="关闭">×</button>' +
      '<div class="top"><span class="word">' + esc(info.word) + '</span><span class="ipa">' + esc(info.ipa || "") + "</span></div>" +
      '<div class="zh">' + esc(info.zh || "（暂无释义）") + "</div>" +
      '<div class="acts"><button class="primary" id="popAdd">' +
      (WB.has(info.word) ? "已在生词本" : "加入生词本") + '</button></div>';
    document.body.appendChild(el);
    el.querySelector(".x").onclick = function () { el.remove(); };
    el.querySelector("#popAdd").onclick = function () {
      WB.add({ word: info.word, ipa: info.ipa, zh: info.zh, sentence: "", aid: aid });
      el.remove();
      onChange();
    };
  }

  /* ---------- 生词本 ---------- */
  function initWordbook() {
    var app = document.getElementById("app");
    var mode = "list";

    function render() {
      var list = WB.all();
      var due = WB.due();
      var html = head() + '<nav class="tabs">' +
        '<button data-m="list" class="' + (mode === "list" ? "on" : "") + '">全部（' + list.length + "）</button>" +
        '<button data-m="review" class="' + (mode === "review" ? "on" : "") + '">今日复习（' + due.length + "）</button>" +
        "</nav>";

      if (mode === "review") {
        if (!due.length) {
          html += '<div class="empty">今天没有要复习的词</div>';
        } else {
          var c = due[0];
          html += '<div class="review"><div class="big">' + esc(c.word) + "</div>" +
            '<div class="hide" id="rvHide">点下方按钮看释义</div>' +
            '<div id="rvShow" style="display:none"><div style="font-size:13px;color:var(--text-3)">' + esc(c.ipa || "") + "</div>" +
            '<div style="font-size:16px;margin:8px 0">' + esc(c.zh) + "</div>" +
            '<div style="font-size:13px;color:var(--text-2);font-family:var(--serif)">' + esc(c.sentence || "") + "</div></div>" +
            '<div class="acts"><button class="btn" id="rvShowBtn">看释义</button>' +
            '<button class="btn" id="rvNo" style="display:none">不认识</button>' +
            '<button class="btn" id="rvYes" style="display:none">认识</button></div></div>';
        }
      } else if (!list.length) {
        html += '<div class="empty">生词本还是空的，在文章里点单词就能加进来</div>';
      } else {
        list.forEach(function (c) {
          html += '<div class="wb-item"><div class="top"><span class="word">' + esc(c.word) + "</span>" +
            '<span class="ipa">' + esc(c.ipa || "") + "</span></div>" +
            '<div class="zh">' + esc(c.zh) + "</div>" +
            (c.sentence ? '<div class="sent">' + esc(c.sentence) + "</div>" : "") +
            '<div class="acts"><button class="btn" data-del="' + esc(c.word) + '">删除</button>' +
            '<span style="font-size:12px;color:var(--text-3);align-self:center">下次复习 ' + esc(c.next || "-") + "</span></div></div>";
        });
        html += '<div class="tools"><button id="expBtn">导出生词本</button><button id="impBtn">导入生词本</button></div>';
      }
      app.innerHTML = html + foot();

      Array.prototype.forEach.call(app.querySelectorAll("nav.tabs button"), function (b) {
        b.onclick = function () { mode = b.getAttribute("data-m"); render(); };
      });
      Array.prototype.forEach.call(app.querySelectorAll("[data-del]"), function (b) {
        b.onclick = function () { WB.remove(b.getAttribute("data-del")); render(); };
      });
      var showBtn = document.getElementById("rvShowBtn");
      if (showBtn) {
        showBtn.onclick = function () {
          document.getElementById("rvHide").style.display = "none";
          document.getElementById("rvShow").style.display = "block";
          showBtn.style.display = "none";
          document.getElementById("rvNo").style.display = "";
          document.getElementById("rvYes").style.display = "";
        };
        document.getElementById("rvNo").onclick = function () { WB.grade(due[0].word, false); render(); };
        document.getElementById("rvYes").onclick = function () { WB.grade(due[0].word, true); render(); };
      }
      var exp = document.getElementById("expBtn");
      if (exp) {
        exp.onclick = function () {
          var blob = new Blob([JSON.stringify(WB.all(), null, 2)], { type: "application/json" });
          var a = document.createElement("a");
          a.href = URL.createObjectURL(blob);
          a.download = "wordbook-" + today() + ".json";
          a.click();
        };
        document.getElementById("impBtn").onclick = function () {
          var inp = document.createElement("input");
          inp.type = "file";
          inp.accept = "application/json";
          inp.onchange = function () {
            var f = inp.files[0];
            if (!f) return;
            f.text().then(function (t) {
              var arr = JSON.parse(t);
              var cur = WB.all();
              var seen = {};
              cur.forEach(function (x) { seen[x.word] = 1; });
              arr.forEach(function (x) {
                if (x && x.word && !seen[x.word]) { cur.push(x); seen[x.word] = 1; }
              });
              set(LS.wb, cur);
              render();
            }).catch(function () { alert("文件格式不对"); });
          };
          inp.click();
        };
      }
    }
    render();
  }

  window.LR = { initIndex: initIndex, initArticle: initArticle, initWordbook: initWordbook };
})();
