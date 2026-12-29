/* 分级新闻阅读器 —— 前端逻辑（无框架、无构建） */
(function () {
  "use strict";

  var LS = {
    read: "lr_read",
    streak: "lr_streak",
    level: "lr_level",
    wb: "lr_wb",
    quiz: "lr_quiz",
    zh: "lr_zh",
    theme: "lr_theme",
    rate: "lr_rate"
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

  /* ---------- 主题：auto / light / dark 三态循环，默认深色 ---------- */
  var THEME_LABEL = { auto: "跟随系统", light: "浅色", dark: "深色" };
  var THEME_NEXT = { auto: "light", light: "dark", dark: "auto" };
  var THEME_DEFAULT = "dark";   // 站名霓虹在深色下最好看，默认用深色
  var THEME_VER = "lr_theme_ver";
  var ICON = {
    sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
    moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z"/></svg>',
    auto: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 3v18"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>',
    speaker: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 010 7"/></svg>',
    help: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9.3 9.2a2.8 2.8 0 115 1.8c-.8.9-2.1 1.3-2.1 2.9"/><path d="M12 17.3h.01"/></svg>'
  };

  var Theme = {
    /* 一次性迁移：把「没存过」和「跟随系统」都改成深色（只执行一次，
       之后用户自己点回「跟随系统」不会再被覆盖）。 */
    migrate: function () {
      if (get(THEME_VER, 0) >= 1) return;
      var t = get(LS.theme, null);
      if (!t || t === "auto") set(LS.theme, THEME_DEFAULT);
      set(THEME_VER, 1);
    },
    get: function () {
      var t = get(LS.theme, THEME_DEFAULT);
      return THEME_LABEL[t] ? t : THEME_DEFAULT;
    },
    apply: function (t) {
      var root = document.documentElement;
      if (t === "light" || t === "dark") root.setAttribute("data-theme", t);
      else root.removeAttribute("data-theme");
    },
    /* 落盘 + 上屏合成一步，供视图过渡在回调里调用（回调必须是同步改 DOM） */
    set: function (t) {
      set(LS.theme, t);
      this.apply(t);
      return t;
    },
    cycle: function () {
      return this.set(THEME_NEXT[this.get()]);
    },
    /* 实际生效的外观：auto 跟随系统。用来判断切换前后画面是否真的变了 */
    resolved: function (t) {
      if (t === "light" || t === "dark") return t;
      return window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
    },
    icon: function (t) { return t === "light" ? ICON.sun : t === "dark" ? ICON.moon : ICON.auto; }
  };

  /* 主题切换的圆形揭示（2026-12-16 端端定，照搬 liduanduan 博客的做法）：
     以主题按钮为圆心，新主题向外扩散成一个圆，直到盖住整页。
     不支持 View Transitions、开了「减少动态效果」、或拿不到按钮位置时，直接切，不播动画。 */
  function revealTheme(btn, apply) {
    var doc = document;
    var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!doc.startViewTransition || !btn || reduce) { apply(); return; }

    /* 圆心 = 按钮中心；半径取到屏幕最远角，保证圆能盖满整页 */
    var rect = btn.getBoundingClientRect();
    var cx = rect.left + rect.width / 2;
    var cy = rect.top + rect.height / 2;
    var radius = Math.hypot(
      Math.max(cx, window.innerWidth - cx),
      Math.max(cy, window.innerHeight - cy)
    );

    var tr;
    try { tr = doc.startViewTransition(apply); } catch (e) { apply(); return; }

    tr.ready.then(function () {
      doc.documentElement.animate(
        {
          clipPath: [
            "circle(0px at " + cx + "px " + cy + "px)",
            "circle(" + radius + "px at " + cx + "px " + cy + "px)"
          ]
        },
        {
          duration: 620,
          easing: "cubic-bezier(0.33, 0, 0.2, 1)",
          pseudoElement: "::view-transition-new(root)"
        }
      );
    }).catch(function () { /* 过渡被中断时忽略 */ });
  }
  Theme.migrate();
  Theme.apply(Theme.get());

  /* ---------- 全文朗读（浏览器 Web Speech） ---------- */
  var Speech = (function () {
    var synth = window.speechSynthesis || null;
    var st = { list: [], idx: 0, playing: false, paused: false, rate: 1, token: 0, timer: null, onChange: null, errs: 0, note: "" };
    var paragraphEnds = [];
    var restartOnResume = false;

    function voice() {
      if (!synth) return null;
      var vs = synth.getVoices() || [];
      var en = vs.filter(function (v) { return /^en[-_]/i.test(v.lang); });
      if (!en.length) return null;
      var us = en.filter(function (v) { return /^en[-_]US/i.test(v.lang); });
      var pool = us.length ? us : en;
      var nice = pool.filter(function (v) {
        return /Samantha|Google US English|Alex|Ava|Allison|Natural|Enhanced|Premium/i.test(v.name);
      });
      return nice[0] || pool[0];
    }

    function clearTimer() { if (st.timer) { clearTimeout(st.timer); st.timer = null; } }

    function emit() { if (st.onChange) st.onChange(); }

    function fail(msg) {
      st.playing = false;
      st.paused = false;
      st.idx = 0;
      st.note = msg || "";
      clearTimer();
      try { synth.cancel(); } catch (e) {}
      emit();
    }

    function speakCurrent() {
      if (!st.playing) return;
      if (st.idx >= st.list.length) { finish(); return; }
      var start = st.idx;
      var end = paragraphEnds.find(function (i) { return i > start; }) || st.list.length;
      var offsets = [];
      var text = "";
      for (var i = start; i < end; i++) {
        if (text) text += " ";
        offsets.push(text.length);
        text += st.list[i];
      }
      var myToken = ++st.token;
      var u = new SpeechSynthesisUtterance(text);
      u.lang = "en-US";
      u.rate = st.rate;
      var v = voice();
      if (v) u.voice = v;

      u.onstart = function () { if (myToken === st.token) st.errs = 0; };
      u.onboundary = function (e) {
        if (myToken !== st.token || !st.playing || st.paused) return;
        var index = start;
        for (var i = 1; i < offsets.length && offsets[i] <= e.charIndex; i++) index = start + i;
        if (index !== st.idx) { st.idx = index; emit(); }
      };

      var next = function () {
        if (myToken !== st.token || !st.playing) return;
        clearTimer();
        st.idx = end;
        if (st.idx >= st.list.length) { finish(); return; }
        emit();
        speakCurrent();
      };

      u.onend = next;
      u.onerror = function (e) {
        if (myToken !== st.token) return;
        var code = (e && e.error) || "";
        if (code === "interrupted" || code === "canceled") return;
        clearTimer();
        st.errs += 1;
        if (code === "not-allowed") { fail("浏览器拦截了自动朗读，请再点一次播放"); return; }
        if (st.errs >= 3) { fail("朗读出错，已停止"); return; }
        next();
      };

      clearTimer();
      var words = text.split(/\s+/).length;
      var expect = Math.max(5000, (words / (2.4 * st.rate)) * 1000 + 4000);
      st.timer = setTimeout(function () {
        if (myToken !== st.token || !st.playing) return;
        try { synth.cancel(); } catch (e) {}
        st.idx = end;
        if (st.idx >= st.list.length) { finish(); return; }
        emit();
        speakCurrent();
      }, expect);

      try { synth.speak(u); } catch (e) { fail("朗读启动失败"); return; }
      emit();
    }

    function finish() {
      st.playing = false;
      st.paused = false;
      st.idx = 0;
      st.note = "";
      clearTimer();
      try { synth.cancel(); } catch (e) {}
      emit();
    }

    return {
      supported: !!synth,
      state: st,
      setList: function (arr, ends) { st.list = arr || []; paragraphEnds = ends || []; },
      setRate: function (r) {
        st.rate = r;
        if (st.playing && !st.paused) { try { synth.cancel(); } catch (e) {} speakCurrent(); }
        else { if (st.paused) restartOnResume = true; emit(); }
      },
      play: function () {
        if (!synth || !st.list.length) return;
        if (st.playing && st.paused) {
          st.paused = false; st.note = "";
          if (restartOnResume) {
            restartOnResume = false;
            ++st.token;
            try { synth.cancel(); synth.resume(); } catch (e) {}
            speakCurrent();
          } else {
            try { synth.resume(); } catch (e) {}
            emit();
          }
          return;
        }
        if (st.playing) return;
        st.playing = true; st.paused = false; st.errs = 0; st.note = "";
        if (st.idx >= st.list.length) st.idx = 0;
        speakCurrent();
      },
      pause: function () {
        if (!st.playing || st.paused) return;
        st.paused = true;
        clearTimer();
        try { synth.pause(); } catch (e) {}
        emit();
      },
      toggle: function () { if (st.playing && !st.paused) this.pause(); else this.play(); },
      stop: function () {
        st.playing = false; st.paused = false; st.idx = 0; st.note = ""; st.errs = 0;
        restartOnResume = false;
        clearTimer();
        if (synth) { try { synth.cancel(); } catch (e) {} }
        emit();
      },
      seek: function (i) {
        st.idx = Math.max(0, Math.min(st.list.length - 1, i));
        st.note = "";
        if (st.paused) restartOnResume = true;
        if (st.playing && !st.paused) { try { synth.cancel(); } catch (e) {} speakCurrent(); }
        else emit();
      },
      progress: function () {
        var total = st.list.length || 1;
        var words = function (arr) {
          return arr.reduce(function (n, s) { return n + s.split(/\s+/).length; }, 0);
        };
        var dur = (words(st.list) / 150) * 60 / st.rate;
        var cur = (words(st.list.slice(0, st.idx)) / 150) * 60 / st.rate;
        return { idx: st.idx, total: st.list.length, ratio: st.idx / total, cur: cur, dur: dur };
      }
    };
  })();

  /* ---------- 预生成音频（edge-tts 神经语音 + 句子时间表） ---------- */
  var Clip = (function () {
    var el = null;
    var st = { list: [], cues: [], idx: 0, playing: false, paused: false, rate: 1, onChange: null, note: "", src: "", onFail: null, seekTo: null };

    function emit() { if (st.onChange) st.onChange(); }

    function syncIdx() {
      if (!el || !st.cues.length) return;
      var t = el.currentTime;
      /* 刚跳转、音频还没跟上时，先保持目标句高亮 */
      if (st.seekTo !== null) {
        if (Math.abs(t - st.seekTo) < 0.6) st.seekTo = null;
        else return;
      }
      var i = st.idx;
      for (var k = 0; k < st.cues.length; k++) {
        var c = st.cues[k];
        if (!c) continue;
        if (t >= c[0] && t < c[1]) { i = k; break; }
        if (t >= c[1]) i = k;
      }
      if (i !== st.idx) st.idx = i;
    }

    function load(src, cues, list) {
      st.cues = cues || []; st.list = list || [];
      /* 同一个音频不重建：重绘页面时不能打断正在播放的朗读 */
      if (el && st.src === src) return;
      if (el) { try { el.pause(); } catch (e) {} }
      st.src = src;
      st.idx = 0; st.playing = false; st.paused = false; st.note = ""; st.seekTo = null;
      el = new Audio();
      el.preload = "auto";
      el.playbackRate = st.rate;
      el.addEventListener("loadedmetadata", function () { emit(); });
      el.addEventListener("timeupdate", function () { syncIdx(); emit(); });
      el.addEventListener("ended", function () {
        st.playing = false; st.paused = false; st.idx = 0; st.seekTo = null; emit();
      });
      el.addEventListener("error", function () {
        st.playing = false; st.paused = false;
        if (st.onFail) st.onFail();
      });
      el.src = src;
    }

    return {
      supported: true,
      state: st,
      load: load,
      setList: function (arr) { st.list = arr || []; },
      setRate: function (r) {
        st.rate = r;
        if (el) el.playbackRate = r;
        emit();
      },
      play: function () {
        if (!el) return;
        if (st.playing && st.paused) {
          st.paused = false; st.note = "";
          var p0 = el.play();
          if (p0 && p0.catch) p0.catch(function () {});
          emit();
          return;
        }
        if (st.playing) return;
        st.playing = true; st.paused = false; st.note = "";
        el.playbackRate = st.rate;
        var p = el.play();
        if (p && p.catch) {
          p.catch(function () {
            st.playing = false; st.paused = false;
            st.note = "浏览器拦截了播放，请再点一次";
            emit();
          });
        }
        emit();
      },
      pause: function () {
        if (!el || !st.playing || st.paused) return;
        st.paused = true;
        try { el.pause(); } catch (e) {}
        emit();
      },
      toggle: function () { if (st.playing && !st.paused) this.pause(); else this.play(); },
      stop: function () {
        st.playing = false; st.paused = false; st.idx = 0; st.note = "";
        if (el) { try { el.pause(); el.currentTime = 0; } catch (e) {} }
        emit();
      },
      seek: function (i) {
        i = Math.max(0, Math.min(st.list.length - 1, i));
        st.idx = i; st.note = "";
        var c = st.cues[i];
        if (el && c) {
          st.seekTo = c[0];
          try { el.currentTime = c[0]; } catch (e) {}
        }
        if (el && st.playing && !st.paused) {
          var p = el.play();
          if (p && p.catch) p.catch(function () {});
        }
        emit();
      },
      progress: function () {
        var dur = el && el.duration && isFinite(el.duration) ? el.duration : 0;
        var cur = el ? el.currentTime : 0;
        return { idx: st.idx, total: st.list.length, ratio: dur ? cur / dur : 0, cur: cur, dur: dur };
      }
    };
  })();

  /* ---------- 单词发音（有道音频 + 浏览器朗读兜底） ---------- */
  var WordAudio = (function () {
    var cur = null;
    function stop() {
      if (cur) { try { cur.pause(); } catch (e) {} cur = null; }
    }
    function fallback(word) {
      if (!window.speechSynthesis) return;
      try {
        window.speechSynthesis.cancel();
        var u = new SpeechSynthesisUtterance(word);
        u.lang = "en-US";
        u.rate = 0.9;
        window.speechSynthesis.speak(u);
      } catch (e) {}
    }
    function play(word) {
      stop();
      if (!word) return;
      var a = new Audio("https://dict.youdao.com/dictvoice?audio=" + encodeURIComponent(word) + "&type=2");
      cur = a;
      var fell = false;
      var fb = function () {
        if (fell || cur !== a) return;
        fell = true;
        fallback(word);
      };
      a.addEventListener("error", fb);
      var p = a.play();
      if (p && p.catch) p.catch(fb);
      a.onended = function () { if (cur === a) cur = null; };
    }
    return { play: play, stop: stop };
  })();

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
    streak: function () {
      var s = get(LS.streak, { last: null, count: 0 });
      return s.last && daysBetween(s.last, today()) <= 1 ? (s.count || 0) : 0;
    }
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
  /* 现行类目：health / tech / sport / abroad / world / psych / edu（后四个为平级 category） */
  var CN = { tech: "科技", world: "国际", psych: "心理学", edu: "教育", life: "生活" };
  /* 生活类按子类显示标签；tips / food / football / china 是已下线的老类目，留着让老文章标签不出错 */
  var SUB = { tips: "生活技巧", health: "健康", food: "美食", sport: "运动", abroad: "海外生活" };
  CN.football = "足球";
  CN.china = "中国";
  function catLabel(a) { return (a.sub && SUB[a.sub]) || CN[a.category] || a.category || ""; }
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

  /* opts.guide：首页用「说明」按钮占掉「今天读一篇」那一格；
     有连续阅读记录时，天数仍然显示在按钮左边。 */
  function head(opts) {
    var o = opts || {};
    var s = Read.streak();
    var t = Theme.get();
    var left;
    if (o.guide) {
      left = (s ? '<span class="meta">已连续 ' + s + " 天</span>" : "") +
        '<a class="guide-btn" href="guide.html" title="使用说明">' + ICON.help + "<span>说明</span></a>";
    } else {
      /* 其他页面：只有连续天数，没有就不显示（不再出现「今天读一篇」） */
      left = s ? '<span class="meta">已连续 ' + s + " 天</span>" : "";
    }
    return '<header class="site"><a class="name" href="index.html"><span class="neon">分级新闻</span><span class="en">LevelRead</span></a>' +
      '<span class="right">' + left +
      '<button class="theme-btn" id="themeBtn" title="切换主题">' + Theme.icon(t) +
      "<span>" + THEME_LABEL[t] + "</span></button></span></header>";
  }

  function bindHead() {
    var h = document.querySelector("header.site");
    if (h) {
      var syncHeaderSurface = function () {
        h.classList.toggle("is-scrolled", window.scrollY > 12);
      };
      window.addEventListener("scroll", syncHeaderSurface, { passive: true });
      syncHeaderSurface();
    }
    var b = document.getElementById("themeBtn");
    if (!b) return;
    b.onclick = function () {
      var cur = Theme.get();
      var next = THEME_NEXT[cur];
      /* 图标和文案也要在回调里一起改，新快照里才是新状态的按钮 */
      var apply = function () {
        Theme.set(next);
        b.innerHTML = Theme.icon(next) + "<span>" + THEME_LABEL[next] + "</span>";
      };
      /* 切换前后外观一致时（比如深色 → 跟随系统，而系统本来就是深色）不播动画，
         否则会扫出一个「颜色没变」的圆，看着像卡了一下。 */
      if (Theme.resolved(cur) === Theme.resolved(next)) { apply(); return; }
      revealTheme(b, apply);
    };
  }

  function spkBtn(word) {
    return '<button class="spk" data-say="' + esc(word) + '" aria-label="朗读 ' + esc(word) + '" title="听发音">' +
      ICON.speaker + "</button>";
  }

  /* 句子切分：保护常见缩写，避免在 Mr. / U.S. 处断句 */
  var ABBR = /\b(Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|No|Inc|Ltd|Co)\./g;
  function splitSentences(p, decimalSafe) {
    var safe = p.replace(ABBR, function (m) { return m.replace(/\./g, "\u0000"); });
    safe = safe.replace(/\b([A-Z])\.(?=[A-Z]\.)/g, "$1\u0000");
    if (decimalSafe) safe = safe.replace(/(\d)\.(?=\d)/g, "$1\u0000");
    var parts = safe.match(/[^.!?]+[.!?]+["'”’)\]]*\s*|[^.!?]+$/g) || [safe];
    return parts.map(function (s) {
      return s.replace(/\u0000/g, ".").trim();
    }).filter(Boolean);
  }

  function fmtTime(sec) {
    sec = Math.max(0, Math.round(sec));
    return Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0");
  }

  function foot() {
    return '<footer class="site"><a href="index.html">首页</a><a href="wordbook.html">生词本</a>' +
      '<span>内容由 AI 自动改写，事实以原文为准；配图为 AI 生成</span></footer>';
  }

  /* 本地日期 YYYY-MM-DD。站点一次备好一周的文章，首页只放行 date <= 今天的 */
  function todayStr() {
    var d = new Date();
    var m = d.getMonth() + 1, day = d.getDate();
    return d.getFullYear() + "-" + (m < 10 ? "0" + m : m) + "-" + (day < 10 ? "0" + day : day);
  }

  function readingCard(a, label, done, streak) {
    var level = get(LS.level, "1");
    var words = (a.words && a.words[level]) || 0;
    return '<a class="today-card" href="article.html?id=' + encodeURIComponent(a.id) + '"><div class="today-kicker">' + esc(label) + '</div>' +
      '<h1>' + esc(a.title) + '</h1>' +
      (a.title_zh ? '<div class="today-title-zh">' + esc(a.title_zh) + '</div>' : '') +
      '<div class="today-meta"><span>' + catLabel(a) + '</span><span>Level ' + esc(level) + '</span><span>' + words + ' 词 · 约 ' + minutes(words) + ' 分钟</span></div>' +
      '<div class="today-bottom"><span>' + (done ? '今日阅读已完成' : '连续阅读 ' + streak + ' 天') + '</span>' +
      '<span class="today-cta">' + (done ? '再读一遍' : '开始今日阅读') + ' <span aria-hidden="true">→</span></span></div></a>';
  }

  /* ---------- 首页（不做分类 tab，按日期倒序直接列全部文章） ---------- */
  function initIndex() {
    var app = document.getElementById("app");
    getJSON("data/index.json").then(function (list) {
      var today = todayStr();
      var live = list.filter(function (a) { return !a.date || a.date <= today; });
      if (!live.length) {
        app.innerHTML = head({ guide: true }) + '<div class="empty">还没有内容，先跑一次生成脚本</div>' + foot();
        bindHead();
        return;
      }
      var byDay = {};
      live.forEach(function (a) { (byDay[a.date] = byDay[a.date] || []).push(a); });
      var days = Object.keys(byDay).sort().reverse();
      var html = head({ guide: true });
      var todayArticle = live.filter(function (a) { return a.date === today; })[0];
      var latestUnread = live.filter(function (a) { return !Read.has(a.id); }).sort(function (a, b) { return (b.date || "").localeCompare(a.date || ""); })[0];
      var pick = todayArticle && !Read.has(todayArticle.id) ? todayArticle : (latestUnread || todayArticle || live[0]);
      var todayDone = todayArticle && Read.has(todayArticle.id);
      var readToday = Object.keys(Read.all()).filter(function (id) { return Read.all()[id] === today; }).length;
      if (pick) {
        var label = todayDone ? (latestUnread && latestUnread.id !== todayArticle.id ? '今日已完成 · 接着读一篇' : '今日阅读已完成') :
          (pick.date === today ? '今日阅读' : '今日推荐 · 最新未读');
        html += '<div class="day today-day">' + esc(pick.date || today) + '</div>' +
          readingCard(pick, label, !!todayDone && pick.id === todayArticle.id, Read.streak()) +
          '<div class="today-progress">今天读了 ' + readToday + ' 篇</div>';
      }
      var first = true;
      days.forEach(function (d) {
        var articles = byDay[d].filter(function (a) { return !pick || a.id !== pick.id; });
        if (!articles.length) return;
        html += '<div class="day">' + d + "</div>";
        articles.forEach(function (a) {
          var w = (a.words && a.words[a.level || "2"]) || 0;
          /* 2026-12-17 端端定：首页不配图，纯排版造视觉中心 = 头条放大 + 左侧阅读状态点。
             序号（01、02…）只是装饰，信息量为零，换成状态点：未读空心环、已读实心灯芯，
             左侧视觉锚点保留（标题左边缘仍对齐成一条线），还多了一层「这篇读没读过」的信息。 */
          var lead = first; first = false;
          var done = Read.has(a.id);
          html += '<a class="card' + (lead ? " lead" : "") + '" href="article.html?id=' + encodeURIComponent(a.id) + '">' +
            '<span class="dot' + (done ? " on" : "") + '" role="img" aria-label="' + (done ? "已读" : "未读") + '"></span>' +
            '<div class="cbody">' +
            "<h2>" + esc(a.title) + "</h2>" +
            (a.title_zh ? '<div class="tzh">' + esc(a.title_zh) + "</div>" : "") +
            "<p>" + esc(a.summary || "") + "</p>" +
            '<div class="row"><span class="tag">' + catLabel(a) + "</span>" +
            '<span class="tag">' + esc(a.source || "") + "</span>" +
            "<span>" + w + " 词 · 约 " + minutes(w) + " 分钟</span>" +
            (done ? '<span class="tag read">已读</span>' : "") +
            "</div></div></a>";
        });
      });
      app.innerHTML = html + foot();
      bindHead();
    }).catch(function (e) {
      app.innerHTML = head({ guide: true }) + '<div class="empty">还没有内容，先跑一次生成脚本</div>' + foot();
      bindHead();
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
      var sentences = [];
      var paragraphEnds = [];
      var rate = get(LS.rate, 1);
      var RATES = [0.8, 1, 1.2, 1.5];
      var player = Speech;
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

      /* 所有单词都可点：查不到释义也要能听发音、能进生词本 */
      function linkify(text) {
        return esc(text).replace(/[A-Za-z][A-Za-z'’-]*/g, function (m) {
          var key = m.toLowerCase();
          var saved = WB.has(key) ? " saved" : "";
          return '<span class="w' + saved + '" data-w="' + key + '">' + m + "</span>";
        });
      }

      /* 有预生成音频就用音频，否则退回浏览器朗读 */
      function setupPlayer() {
        var a = (art.audio || {})[level];
        if (a && a.file) {
          player = Clip;
          Clip.state.rate = rate;
          Clip.state.onChange = syncReader;
          Clip.state.onFail = function () {
            player = Speech;
            Speech.state.rate = rate;
            Speech.state.onChange = syncReader;
            Speech.setList(sentences, paragraphEnds);
            Speech.state.note = "音频加载失败，已改用浏览器朗读";
            syncReader();
          };
          Clip.load(a.file, a.cues, sentences);
        } else {
          player = Speech;
          Speech.state.rate = rate;
          Speech.state.onChange = syncReader;
          Speech.setList(sentences, paragraphEnds);
        }
      }

      function renderBody() {
        var lv = art.levels[level];
        var clip = (art.audio || {})[level];
        var paras = lv.body.split(/\n+/).filter(Boolean);
        var zhs = (lv.zh || "").split(/\n+/).filter(Boolean);
        sentences = [];
        paragraphEnds = [];
        var html = '<div class="body">';
        paras.forEach(function (p, i) {
          var ss = splitSentences(p, !clip || !clip.file || clip.decimalSafe);
          html += "<p>";
          ss.forEach(function (s) {
            var n = sentences.length;
            sentences.push(s);
            html += '<span class="s" data-si="' + n + '">' + linkify(s) + "</span> ";
          });
          paragraphEnds.push(sentences.length);
          html += "</p>";
          if (zhs[i]) html += '<div class="zh' + (showZh ? "" : " hidden") + '">' + esc(zhs[i]) + "</div>";
        });
        return html + "</div>";
      }

      function renderReader() {
        if (!player.supported) {
          return '<div class="reader"><span class="off">当前浏览器不支持朗读</span></div>';
        }
        return '<div class="reader">' +
          '<button class="play" id="rdPlay" aria-label="播放全文">' + ICON.play + "</button>" +
          '<div class="bar" id="rdBar" title="点击跳转"><div class="track"><div class="fill" id="rdFill"></div></div></div>' +
          '<span class="pos" id="rdPos">0:00 / 0:00</span>' +
          '<button class="rate" id="rdRate" title="语速">' + rate.toFixed(1) + "×</button>" +
          "</div>" +
          '<div class="rd-note" id="rdNote"></div>';
      }

      /* 朗读状态变化时只更新朗读条和高亮，不整页重绘 */
      function syncReader() {
        var play = document.getElementById("rdPlay");
        if (!play) return;
        var st = player.state;
        var active = st.playing && !st.paused;
        play.innerHTML = active ? ICON.pause : ICON.play;
        play.setAttribute("aria-label", active ? "暂停" : "播放全文");
        var pr = player.progress();
        var fill = document.getElementById("rdFill");
        if (fill) fill.style.width = (Math.max(0, Math.min(1, pr.ratio)) * 100).toFixed(1) + "%";
        var pos = document.getElementById("rdPos");
        if (pos) pos.textContent = fmtTime(pr.cur) + " / " + fmtTime(pr.dur);
        var note = document.getElementById("rdNote");
        if (note) {
          note.textContent = st.note || "";
          note.style.display = st.note ? "block" : "none";
        }
        Array.prototype.forEach.call(app.querySelectorAll(".body .s"), function (el) {
          var on = active && parseInt(el.getAttribute("data-si"), 10) === st.idx;
          if (on !== el.classList.contains("speaking")) el.classList.toggle("speaking", on);
        });
      }

      function renderVocab() {
        if (!art.vocab || !art.vocab.length) return "";
        var html = '<div class="section"><h3>本篇重点词</h3><div class="vocab">';
        art.vocab.forEach(function (v, i) {
          var saved = WB.has(v.word);
          var hasZh = !!v.sentence_zh;
          html += '<div class="v"><div class="top"><span class="word">' + esc(v.word) + "</span>" +
            '<span class="pos">' + esc(v.pos || "") + '</span><span class="ipa">' + esc(v.ipa || "") + "</span>" +
            spkBtn(v.word) + "</div>" +
            '<div class="zh">' + esc(v.zh) + "</div>" +
            '<div class="sent">' + linkify(v.sentence || "") +
            (hasZh ? '<button class="tr" data-tr="vs' + i + '" title="显示 / 隐藏例句翻译">译</button>' : "") +
            "</div>" +
            (hasZh ? '<div class="sent-zh hidden" id="vs' + i + '">' + esc(v.sentence_zh) + "</div>" : "") +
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
          html += '<div class="q"><div class="qt">' + (i + 1) + ". " + linkify(q.q) +
            (q.q_zh ? '<button class="tr" data-tr="qz' + i + '" title="显示 / 隐藏题干翻译">译</button>' : "") +
            "</div>" +
            (q.q_zh ? '<div class="qt-zh hidden" id="qz' + i + '">' + esc(q.q_zh) + "</div>" : "");
          q.options.forEach(function (o, j) {
            var cls = "opt";
            if (pick !== undefined) {
              if (j === q.answer) cls += " right";
              else if (j === pick) cls += " wrong";
            }
            html += '<button class="' + cls + '" data-q="' + i + '" data-o="' + j + '">' + "ABCD"[j] + ". " + linkify(o) + "</button>";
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

      function renderLearningSummary() {
        var quiz = art.quiz || [];
        var saved = (get(LS.quiz, {})[id]) || {};
        var answered = 0, right = 0;
        quiz.forEach(function (q, i) {
          if (saved[i] !== undefined) { answered++; if (saved[i] === q.answer) right++; }
        });
        var words = WB.all().filter(function (w) { return w.aid === id; }).length;
        var complete = answered === quiz.length && Read.has(id);
        var html = '<section class="learning-summary' + (complete ? ' complete' : '') + '"><div class="summary-heading"><div><div class="summary-kicker">本篇学习小结</div><h3>' +
          (complete ? '今天又完成了一篇阅读' : '把这篇文章读完') + '</h3></div>' + (complete ? '<span class="summary-check" aria-label="已完成">✓</span>' : '') + '</div>';
        var quizValue = answered === quiz.length ? right + ' / ' + quiz.length : answered + ' / ' + quiz.length;
        html += '<div class="summary-stats">' + (quiz.length ? '<div><strong>' + quizValue + '</strong><span>' + (answered === quiz.length ? '测验答对' : '题已作答') + '</span></div>' : '') +
          '<div><strong>' + words + '</strong><span>本篇已收词</span></div>' +
          '<div><strong>' + (Read.has(id) ? '已读' : '待完成') + '</strong><span>阅读状态</span></div></div>';
        if (complete) {
          html += '<p class="summary-note">测验完成，文章已标记为已读。生词会进入你的复习列表。</p><a class="summary-cta" href="index.html">继续下一篇 <span aria-hidden="true">→</span></a>';
        } else if (answered < quiz.length && quiz.length) {
          html += '<button class="summary-cta" id="summaryQuiz">继续完成测验 <span aria-hidden="true">→</span></button>';
        } else {
          html += '<button class="summary-cta" id="summaryRead">标记已读，完成本篇 <span aria-hidden="true">→</span></button>';
        }
        return html + '</section>';
      }

      function render() {
        var w = art.levels[level].body.split(/\s+/).length;
        var html = head() +
          (art.image ? '<img class="hero" src="' + esc(art.image) + '" alt="' + esc(art.title_zh || art.title) + '" fetchpriority="high" decoding="async">' : "") +
          '<div class="article-head"><h1>' + linkify(art.title) + "</h1>" +
          (art.title_zh ? '<div class="title-zh">' + esc(art.title_zh) + "</div>" : "") +
          '<div class="sub"><span>' + catLabel(art) + "</span>" +
          "<span>" + w + " 词 · 约 " + minutes(w) + " 分钟</span>" +
          (art.link ? '<a href="' + esc(art.link) + '" target="_blank" rel="noopener">原文 ' + esc(art.source || "") + " ↗</a>" : "") +
          "</div></div>" +
          '<div class="levels">' +
          ["1", "2", "3"].map(function (n) {
            return '<button data-lv="' + n + '" class="' + (level === n ? "on" : "") + '">Level ' + n + "</button>";
          }).join("") + "</div>" +
          '<div class="level-note">' + LEVEL_NOTE[level] + "</div>" +
          renderReader() +
          renderBody() +
          '<div class="tools">' +
          '<button id="zhBtn" class="' + (showZh ? "on" : "") + '">' + (showZh ? "隐藏中文翻译" : "显示中文翻译") + "</button>" +
          '<button id="readBtn">' + (Read.has(id) ? "已读 ✓" : "标记已读") + "</button>" +
          '<a class="btn" href="wordbook.html">生词本</a>' +
          "</div>" +
          renderVocab() + renderQuiz() + renderLearningSummary() + foot();
        app.innerHTML = html;
        bindHead();
        setupPlayer();

        Array.prototype.forEach.call(app.querySelectorAll(".levels button"), function (b) {
          b.onclick = function () {
            var wasPlaying = player.state.playing && !player.state.paused;
            player.stop();
            level = b.getAttribute("data-lv");
            set(LS.level, level);
            render();
            if (wasPlaying) player.play();
          };
        });
        document.getElementById("zhBtn").onclick = function () {
          showZh = !showZh; set(LS.zh, showZh); render();
        };
        document.getElementById("readBtn").onclick = function () {
          Read.mark(id); render();
        };
        var summaryRead = document.getElementById("summaryRead");
        if (summaryRead) summaryRead.onclick = function () { Read.mark(id); render(); };
        var summaryQuiz = document.getElementById("summaryQuiz");
        if (summaryQuiz) summaryQuiz.onclick = function () {
          var quiz = app.querySelector(".quiz");
          if (quiz) quiz.scrollIntoView({ behavior: "smooth", block: "start" });
        };

        var rdPlay = document.getElementById("rdPlay");
        if (rdPlay) rdPlay.onclick = function () { player.toggle(); };
        var rdRate = document.getElementById("rdRate");
        if (rdRate) {
          rdRate.onclick = function () {
            rate = RATES[(RATES.indexOf(rate) + 1) % RATES.length];
            set(LS.rate, rate);
            rdRate.textContent = rate.toFixed(1) + "×";
            player.setRate(rate);
          };
        }
        var rdBar = document.getElementById("rdBar");
        if (rdBar) {
          rdBar.onclick = function (e) {
            var r = rdBar.getBoundingClientRect();
            var ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / (r.width || 1)));
            player.seek(Math.floor(ratio * sentences.length));
          };
        }

        Array.prototype.forEach.call(app.querySelectorAll("[data-say]"), function (b) {
          b.onclick = function (e) {
            e.stopPropagation();
            WordAudio.play(b.getAttribute("data-say"));
          };
        });
        Array.prototype.forEach.call(app.querySelectorAll("[data-add]"), function (b) {
          b.onclick = function () {
            var v = vocabMap[b.getAttribute("data-add").toLowerCase()];
            if (v) WB.add({ word: v.word, ipa: v.ipa, zh: v.zh, sentence: v.sentence, aid: id });
            render();
          };
        });
        /* 「译」按钮：只切换这一处，不整页重绘，避免打断正在播放的音频 */
        Array.prototype.forEach.call(app.querySelectorAll(".tr"), function (b) {
          b.onclick = function (e) {
            e.stopPropagation();
            var el = document.getElementById(b.getAttribute("data-tr"));
            if (!el) return;
            var hidden = el.classList.toggle("hidden");
            b.classList.toggle("on", !hidden);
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
        /* 正文句子：点句子跳到那一句朗读 */
        Array.prototype.forEach.call(app.querySelectorAll(".body .s"), function (s) {
          s.onclick = function () {
            player.seek(parseInt(s.getAttribute("data-si"), 10));
            if (!player.state.playing) player.play();
          };
        });
        /* 所有单词都可点：正文、标题、Quiz、重点词例句 */
        Array.prototype.forEach.call(app.querySelectorAll(".w"), function (s) {
          s.onclick = function (e) {
            e.stopPropagation();
            if (player.state.playing && !player.state.paused) player.pause();
            var info = lookup(s.textContent) || { word: s.textContent, ipa: "", zh: "" };
            popup(info, id, render, s);
          };
        });

        syncReader();
      }
      render();
    }).catch(function (e) {
      app.innerHTML = head() + '<div class="empty">文章加载失败</div>' + foot();
      bindHead();
      console.error(e);
    });
  }

  /* ---------- 单词释义卡片（2026-12-16 端端定：卡片要跟着单词走，不要贴底） ----------
     桌面端（>520px）：卡片贴着被点单词的右侧弹出；单词在行尾、右侧放不下就翻到左侧。
       用 absolute + 文档坐标，滚动页面时卡片跟着单词一起走，不会错位。
     手机端（≤520px）：保留原来的底部横条 —— 屏幕放不下 280px 的卡片，
       而且手指没有「光标移动」这回事，底部在拇指区反而好按。 */
  var POP_MOBILE = 520;
  var popClose = null;

  function closePop() { if (popClose) popClose(); }

  function placePop(el, anchor) {
    if (!anchor || window.innerWidth <= POP_MOBILE) return;  /* 手机端走 CSS 里的底部横条 */
    var r = anchor.getBoundingClientRect();
    var W = el.offsetWidth, H = el.offsetHeight;
    var sx = window.pageXOffset || document.documentElement.scrollLeft || 0;
    var sy = window.pageYOffset || document.documentElement.scrollTop || 0;
    var GAP = 10, EDGE = 8, HEAD = 72;   /* HEAD ≈ 吸顶页头高度，卡片不钻到页头底下 */
    var vw = window.innerWidth, vh = window.innerHeight;

    var left = r.right + GAP;
    if (left + W > sx + vw - EDGE) {
      left = r.left - GAP - W;                          /* 行尾放不下 → 翻到单词左侧 */
      if (left < sx + EDGE) left = sx + vw - W - EDGE;  /* 左侧也放不下（窗口太窄）→ 贴视口右缘 */
      if (left < sx + EDGE) left = sx + EDGE;
    }
    var top = r.top + sy - 6;                           /* 顶部与单词对齐，略高 6px 更贴 */
    if (top < sy + HEAD) top = sy + HEAD;               /* 不钻到吸顶页头下面 */
    if (top + H > sy + vh - EDGE) top = sy + vh - H - EDGE;  /* 不掉出视口底部，否则按钮点不到 */
    if (top < sy + EDGE) top = sy + EDGE;

    el.style.left = Math.round(left) + "px";
    el.style.top = Math.round(top) + "px";
  }

  function popup(info, aid, onChange, anchor) {
    closePop();
    var el = document.createElement("div");
    el.className = "pop";
    el.innerHTML = '<button class="x" aria-label="关闭">×</button>' +
      '<div class="top"><span class="word">' + esc(info.word) + '</span><span class="ipa">' + esc(info.ipa || "") + "</span>" +
      spkBtn(info.word) + "</div>" +
      '<div class="zh">' + esc(info.zh || "（暂无释义）") + "</div>" +
      '<div class="acts"><button class="primary" id="popAdd">' +
      (WB.has(info.word) ? "已在生词本" : "加入生词本") + '</button></div>';
    document.body.appendChild(el);
    if (anchor) anchor.classList.add("on");

    var closed = false;
    function close() {
      if (closed) return;
      closed = true;
      document.removeEventListener("click", outside, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", close);
      if (anchor) anchor.classList.remove("on");
      if (el.parentNode) el.parentNode.removeChild(el);
      if (popClose === close) popClose = null;
    }
    /* 点卡片外的空白处关闭：跟随式卡片会盖住同一行右侧的正文，必须能随手关掉。
       捕获阶段监听，卡片内部的 stopPropagation 挡不住；点在卡片内则不关。
       点另一个单词时，这里先关旧卡片，随后那个单词的 onclick 再开新的。 */
    function outside(e) { if (!el.contains(e.target)) close(); }
    function onKey(e) { if (e.key === "Escape") close(); }
    popClose = close;

    placePop(el, anchor);

    /* 延后一拍再挂监听：否则本次点击会立刻把刚开的卡片关掉 */
    setTimeout(function () {
      if (closed) return;
      document.addEventListener("click", outside, true);
      document.addEventListener("keydown", onKey, true);
      window.addEventListener("resize", close);
    }, 0);

    el.querySelector(".x").onclick = close;
    var say = el.querySelector("[data-say]");
    if (say) say.onclick = function (e) { e.stopPropagation(); WordAudio.play(info.word); };
    el.querySelector("#popAdd").onclick = function () {
      WB.add({ word: info.word, ipa: info.ipa, zh: info.zh, sentence: "", aid: aid });
      close();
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
            '<div style="margin:6px 0 2px">' + spkBtn(c.word) + "</div>" +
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
            '<span class="ipa">' + esc(c.ipa || "") + "</span>" + spkBtn(c.word) + "</div>" +
            '<div class="zh">' + esc(c.zh) + "</div>" +
            (c.sentence ? '<div class="sent">' + esc(c.sentence) + "</div>" : "") +
            '<div class="acts"><button class="btn" data-del="' + esc(c.word) + '">删除</button>' +
            '<span style="font-size:12px;color:var(--text-3);align-self:center">下次复习 ' + esc(c.next || "-") + "</span></div></div>";
        });
        html += '<div class="tools"><button id="expBtn">导出生词本</button><button id="impBtn">导入生词本</button></div>';
      }
      app.innerHTML = html + foot();
      bindHead();

      Array.prototype.forEach.call(app.querySelectorAll("[data-say]"), function (b) {
        b.onclick = function (e) {
          e.stopPropagation();
          WordAudio.play(b.getAttribute("data-say"));
        };
      });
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

  /* ---------- 使用说明页（正文写在 guide.html 里，这里只补页头页脚） ---------- */
  function initGuide() {
    var h = document.getElementById("head");
    var f = document.getElementById("foot");
    if (h) { h.innerHTML = head(); bindHead(); }
    if (f) f.innerHTML = foot();
  }

  window.LR = { initIndex: initIndex, initArticle: initArticle, initWordbook: initWordbook, initGuide: initGuide };

  /* 离开页面时停掉朗读和词音 */
  window.addEventListener("pagehide", function () {
    Speech.stop();
    Clip.stop();
    WordAudio.stop();
  });
})();
