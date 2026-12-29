(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var query = new URLSearchParams(location.search);
  var lang = (query.get("lang") || "zh-CN").toLowerCase();
  var zh = lang.indexOf("zh") === 0 || lang.indexOf("cn") === 0;
  // Magpie design tokens passed by the launcher page (?tokens=base64 JSON).
  var hasTokens = false;
  function tokenName(key) {
    var name = String(key || "").replace(/^--/, "").trim();
    return /^[A-Za-z0-9-]+$/.test(name) ? name : "";
  }
  function applyThemeData(data) {
    if (!data || typeof data !== "object") return;
    var root = document.documentElement;
    if (typeof data.dark === "boolean") root.setAttribute("data-theme", data.dark ? "dark" : "light");
    if (typeof data.lang === "string" && data.lang) { lang = data.lang.toLowerCase(); zh = lang.indexOf("zh") === 0 || lang.indexOf("cn") === 0; }
    var tokens = data.tokens;
    if (!tokens || typeof tokens !== "object") return;
    var seen = Object.create(null);
    Object.keys(tokens).forEach(function (key) {
      var value = tokens[key];
      if (typeof value !== "string" || !value.trim()) return;
      var name = tokenName(key);
      if (!name) return;
      seen[name] = true;
      try { root.style.setProperty("--" + name, value.trim()); } catch (e) {}
    });
    try {
      if (!seen["card-2"]) root.style.setProperty("--card-2", "color-mix(in srgb, var(--card) 92%, var(--bg))");
      if (!seen["pill"]) root.style.setProperty("--pill", "color-mix(in srgb, var(--fg) 6%, var(--bg))");
      if (!seen["pill-hover"]) root.style.setProperty("--pill-hover", "color-mix(in srgb, var(--fg) 10%, var(--bg))");
      if (!seen["line-2"]) root.style.setProperty("--line-2", "color-mix(in srgb, var(--line) 60%, var(--bg))");
      if (!seen["ctl-fg"]) root.style.setProperty("--ctl-fg", "var(--fg-2)");
      if (!seen["green-soft"]) root.style.setProperty("--green-soft", "color-mix(in srgb, var(--green) 14%, var(--bg))");
      if (!seen["red-soft"]) root.style.setProperty("--red-soft", "color-mix(in srgb, var(--red) 14%, var(--bg))");
      if (!seen["amber-soft"]) root.style.setProperty("--amber-soft", "color-mix(in srgb, var(--amber) 14%, var(--bg))");
    } catch (e) {}
    if (Object.keys(seen).length) { hasTokens = true; $("themeBtn").hidden = true; }
  }
  (function applyWindowLook() {
    var theme = String(query.get("theme") || "").trim().toLowerCase();
    if (theme === "dark" || theme === "light") document.documentElement.setAttribute("data-theme", theme);
    var raw = String(query.get("tokens") || "");
    if (!raw) return;
    try { applyThemeData({ tokens: JSON.parse(decodeURIComponent(escape(atob(raw)))) }); } catch (e) {}
  })();
  try {
    window.parent.postMessage({ magpie: 1, id: 0, method: "theme" }, "*");
    window.addEventListener("message", function (ev) {
      if (ev.source !== window.parent) return;
      var m = ev.data;
      if (!m || m.magpie !== 1) return;
      if (m.event === "theme") applyThemeData(m.data);
      else if ((m.id === 0 || m.method === "theme") && m.result) applyThemeData(m.result);
    });
  } catch (e) {}
  $("themeBtn").onclick = function () {
    var root = document.documentElement;
    var cur = root.getAttribute("data-theme");
    if (!cur) cur = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    root.setAttribute("data-theme", cur === "dark" ? "light" : "dark");
  };
  var pageToken = "";
  try { var tokMeta = document.querySelector('meta[name="magpie-keyhole-token"]'); if (tokMeta) pageToken = tokMeta.getAttribute("content") || ""; } catch (e) {}
  var switching = false;
  function modelLabel(id) { return id === "official" ? (zh ? "原版" : "Official") : (zh ? "无审查" : "Uncensored"); }
  function modelInfo(id) {
    if (id === "qwen4-35b-abliterated") return { name: zh ? "无审查" : "Uncensored", sub: "Qwen4-35B-A3B" };
    if (id === "qwen4-35b-official") return { name: zh ? "原版" : "Official", sub: "Qwen4-35B-A3B" };
    return { name: id || (zh ? "未知模型" : "Unknown"), sub: "" };
  }
  function finishInfo(f) {
    var m = { stop: [zh ? "完成" : "done", "ok"], eos: [zh ? "完成" : "done", "ok"], end_turn: [zh ? "完成" : "done", "ok"], length: [zh ? "长度上限" : "length cap", "warn"], tool_calls: [zh ? "工具调用" : "tool calls", "tool"], calls: [zh ? "工具调用" : "tool calls", "tool"], error: [zh ? "错误" : "error", "bad"], cancel: [zh ? "已取消" : "cancelled", "warn"] };
    return m[String(f || "").toLowerCase()] || [f || "…", "faint"];
  }
  function showSwitchError(msg) {
    if (lastData) {
      lastData.switch = lastData.switch || {};
      lastData.switch.busy = false; lastData.switch.phase = "error"; lastData.switch.error = msg;
      render(lastData);
    }
  }
  function switchModel(target) {
    if (switching) return;
    var d = lastData || {};
    var cur = d.activeModel || "";
    if (cur === target && !(d.switch && d.switch.busy)) return;
    if (d.api && d.api.state === "busy") {
      if (window.confirm && !window.confirm(zh ? "Keyhole 正在推理，切换模型会中断当前请求，继续吗？" : "Keyhole is busy; switching will interrupt the current request. Continue?")) return;
    }
    switching = true;
    var seg = $("modelSwitch");
    if (seg) Array.prototype.forEach.call(seg.querySelectorAll("button[data-model]"), function (b) {
      b.disabled = true; b.classList.toggle("pending", b.getAttribute("data-model") === target);
    });
    fetch("api/switch", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-magpie-keyhole-token": pageToken },
      body: JSON.stringify({ model: target })
    }).then(function (r) { return r.json().then(function (j) { return { status: r.status, body: j }; }); })
      .then(function (res) {
        if (!res.body || !res.body.ok) {
          switching = false;
          showSwitchError((res.body && res.body.error) || ("HTTP " + res.status));
          if (res.body && res.body.reload) setTimeout(function () { location.reload(); }, 900);
        } else {
          refresh();
        }
      }).catch(function (err) { switching = false; showSwitchError(String((err && err.message) || err)); });
  }
  var modelSwitchEl = document.getElementById("modelSwitch");
  if (modelSwitchEl) modelSwitchEl.addEventListener("click", function (ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest("button[data-model]") : null;
    if (!btn || btn.disabled) return;
    switchModel(btn.getAttribute("data-model"));
  });
  var paused = false;
  var lastData = null;
  var tick = 0;
  $("toggle").onclick = function () {
    paused = !paused;
    $("toggle").textContent = paused ? (zh ? "继续刷新" : "Resume") : (zh ? "暂停刷新" : "Pause");
    if (!paused) refresh();
  };
  function esc(s) {
    return String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c];
    });
  }
  function num(v, d) { return typeof v === "number" && isFinite(v) ? v : (d === undefined ? null : d); }
  function fmt(v, digits) {
    if (!isFinite(v)) return "--";
    if (digits === undefined) digits = v >= 100 ? 0 : (v >= 10 ? 1 : 2);
    return Number(v).toFixed(digits).replace(/\.0+$/, "");
  }
  function gb(bytes) { return isFinite(bytes) ? fmt(bytes / 1073741824, 2) : "--"; }
  function fmtDuration(ms) {
    if (!ms) return "";
    var d = new Date(ms), n = new Date();
    var same = d.toDateString() === n.toDateString();
    return (same ? "" : ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2) + " ") + ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2) + ":" + ("0" + d.getSeconds()).slice(-2);
  }
  function fmtClock(ms) {
    if (!ms) return "--:--:--";
    var d = new Date(ms);
    return ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2) + ":" + ("0" + d.getSeconds()).slice(-2);
  }
  function fmtTok(n) {
    n = Number(n) || 0;
    if (n >= 1000000) return fmt(n / 1000000, 1) + "M";
    if (n >= 100000) return Math.round(n / 1000) + "K";
    if (n >= 1000) return fmt(n / 1000, 1) + "K";
    return String(Math.round(n));
  }
  function routeForRequest(r) {
    if (!r || !traceCache || !Array.isArray(traceCache.routes)) return null;
    var list = traceCache.routes.filter(function (x) {
      return x && x.prompt && (x.provider === "keyhole" || String(x.model || "").indexOf("keyhole") >= 0);
    });
    if (!list.length) return null;
    var duration = (Number(r.prefillSec) || 0) + (Number(r.decodeSec) || 0);
    var rTok = Number(r.promptTokens) || 0;
    var rTime = Number(r.time) || 0;
    var best = null, bestScore = Infinity;
    list.forEach(function (x) {
      var xTok = Number(x.prompt && x.prompt.tokens) || 0;
      var tokDiff = Math.abs(xTok - rTok);
      if (tokDiff > Math.max(2500, rTok * 0.08)) return;
      var score = tokDiff / Math.max(1, rTok) * 100;
      var xt = Date.parse(x.time);
      if (isFinite(xt) && rTime) score += Math.min(60, Math.abs(xt + duration * 1000 - rTime) / 1000);
      if (score < bestScore) { bestScore = score; best = x; }
    });
    if (best) return best;
    var near = null, nearDiff = Infinity;
    list.forEach(function (x) {
      var d = Math.abs((Number(x.prompt && x.prompt.tokens) || 0) - rTok);
      if (d < nearDiff) { nearDiff = d; near = x; }
    });
    return near && nearDiff <= Math.max(4000, rTok * 0.12) ? near : null;
  }
  function sourceForRequest(r) {
    if (!r) return null;
    var rTok = Number(r.promptTokens) || 0;
    var rTime = Number(r.time) || 0;
    if (rTok > 0 && traceCache && Array.isArray(traceCache.history)) {
      var best = null, bestScore = Infinity;
      traceCache.history.forEach(function (x) {
        if (!x || Number(x.in) !== rTok) return;
        var xt = Date.parse(x.t);
        var score = isFinite(xt) && rTime ? Math.abs(xt - rTime) / 1000 : 0;
        if (score < bestScore) { bestScore = score; best = x; }
      });
      if (best) {
        return { agent: best.agent, agentName: best.agentName || best.agent, model: best.model, time: best.t };
      }
    }
    return routeForRequest(r);
  }
  function routeAgentName(route) {
    if (!route) return "";
    var n = route.agentName || route.agent || "";
    if (n === "dsh") return "DeepSeek Harness";
    return n;
  }
  function fmtYuan(v) {
    if (!isFinite(v)) return "--";
    var a = Math.abs(v);
    if (a === 0) return "0.00";
    if (a >= 1) return Number(v).toFixed(2);
    if (a >= 0.01) return Number(v).toFixed(3);
    return Number(v).toFixed(4);
  }
  function pctNum(x) {
    if (!isFinite(x)) return "0%";
    return (x >= 10 ? fmt(x, 1) : fmt(x, 2)) + "%";
  }
  var BOLT_ICON = "<svg viewBox=\"0 0 16 16\"><path d=\"M8.6 1.8 3.6 8.7h3.3l-.5 5.5 5.1-6.9H8.2l.4-5.5Z\"/></svg>";
  var traceCache = null;
  var ctxLook = "map";
  try { if (localStorage.getItem("magpie.ctxLook") === "grid") ctxLook = "grid"; } catch (e) {}
  var LOOK_MAP = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="1.5" y="2" width="5.5" height="12" rx="1.6"/><rect x="8.5" y="2" width="6" height="6.5" rx="1.6"/><rect x="8.5" y="10" width="6" height="4" rx="1.4"/></svg>';
  var LOOK_GRID = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="2" y="2" width="3" height="3" rx=".8"/><rect x="6.5" y="2" width="3" height="3" rx=".8"/><rect x="11" y="2" width="3" height="3" rx=".8"/><rect x="2" y="6.5" width="3" height="3" rx=".8"/><rect x="6.5" y="6.5" width="3" height="3" rx=".8"/><rect x="11" y="6.5" width="3" height="3" rx=".8"/><rect x="2" y="11" width="3" height="3" rx=".8"/><rect x="6.5" y="11" width="3" height="3" rx=".8"/><rect x="11" y="11" width="3" height="3" rx=".8"/></svg>';
  var CTX_CELLS = 400;
  var CTX_PARTS = ["system", "tools", "skills", "memory", "files", "results", "chat", "upstream", "prompt"];
  var CTX_PART_NAMES = {
    system: ["系统提示词", "System prompt"], tools: ["工具", "Tools"], skills: ["技能", "Skills"],
    memory: ["记忆", "Memory"], files: ["文件", "Files"], results: ["工具结果", "Tool results"],
    chat: ["会话内容", "Conversation"], upstream: ["上游新增", "Added upstream"], prompt: ["提示词", "Prompt"]
  };
  var CTX_ITEM_NAMES = {
    prompt: ["Agent 提示词", "Agent prompt"], harness: ["Harness 消息", "Harness messages"],
    billing: ["计费头", "Billing header"], environment: ["环境说明", "Environment notes"],
    context: ["上下文", "Context"], skills: ["技能", "Skills"], reminders: ["系统提醒", "System reminders"],
    compacted: ["压缩摘要", "Compacted summary"], image: ["图片", "Image"], document: ["文档", "Document"]
  };
  function ctxPartName(k) { var p = CTX_PART_NAMES[k]; return p ? (zh ? p[0] : p[1]) : k; }
  function ctxItemName(it) {
    if (it.tag === "turn") return zh ? ("第 " + it.name + " 轮") : ("Turn " + it.name);
    if (it.tag === "turns") return zh ? ("更早的 " + it.n + " 轮") : (it.n + " earlier turns");
    if (it.tag === "more") return zh ? ("另外 " + it.n + " 项") : (it.n + " more");
    var n = CTX_ITEM_NAMES[it.name];
    return n ? (zh ? n[0] : n[1]) : it.name;
  }
  function ctxHealth(fill) {
    return fill < 0.75 ? ["ok", zh ? "健康" : "Healthy"] : (fill < 0.9 ? ["warn", zh ? "偏高" : "Filling up"] : ["bad", zh ? "临界" : "Near full"]);
  }
  function ctxPct(x) { return Math.round((Number(x) || 0) * 100) + "%"; }
  function ctxPartNote(k) {
    var notes = {
      system: ["Agent 自己的指令", "The agent's own instructions"],
      tools: ["它能调用的工具定义", "The definitions of the tools it can call"],
      skills: ["可加载的技能名称与用途", "The skills it can load, by name and what each is for"],
      memory: ["指令文件、记忆和提醒", "Instruction files, memory and reminders"],
      files: ["读取的文件和图片", "Files it read, and images"],
      results: ["其他工具调用返回的内容", "What the other tools it called returned"],
      chat: ["你和模型说过的话，按轮次", "What you and the model said, turn by turn"],
      upstream: ["供应商在 Agent 发送内容之外额外计入的 token", "Counted by the vendor beyond what your agent sent"],
      prompt: ["提示词", "Prompt"]
    };
    return notes[k] ? (zh ? notes[k][0] : notes[k][1]) : "";
  }
  function ctxSquarify(vals, x, y, w, h) {
    var out = [];
    vals = vals.filter(function (a) { return a.v > 0; });
    var total = vals.reduce(function (s, a) { return s + a.v; }, 0);
    if (!total || w <= 0 || h <= 0) return out;
    var k = (w * h) / total;
    var worst = function (row, side) {
      var sum = 0, hi = 0, lo = Infinity;
      for (var i = 0; i < row.length; i++) {
        var s = row[i].v * k; sum += s;
        if (s > hi) hi = s; if (s < lo) lo = s;
      }
      return Math.max((side * side * hi) / (sum * sum), (sum * sum) / (side * side * lo));
    };
    var lay = function (row) {
      var sum = row.reduce(function (s, a) { return s + a.v * k; }, 0);
      if (w >= h) {
        var cw = sum / h, cy = y;
        row.forEach(function (a) { var ch = (a.v * k) / cw; out.push({ a: a, x: x, y: cy, w: cw, h: ch }); cy += ch; });
        x += cw; w -= cw;
      } else {
        var rh = sum / w, cx = x;
        row.forEach(function (a) { var cw2 = (a.v * k) / rh; out.push({ a: a, x: cx, y: y, w: cw2, h: rh }); cx += cw2; });
        y += rh; h -= rh;
      }
    };
    var row = [];
    for (var j = 0; j < vals.length; j++) {
      var a = vals[j], side = Math.min(w, h);
      if (!row.length || worst(row.concat([a]), side) <= worst(row, side)) { row.push(a); continue; }
      lay(row); row = [a];
    }
    if (row.length) lay(row);
    return out;
  }
  function ctxTilesOf(p, win, W, H) {
    var TILE_MIN = 1500, TILE_MAX = 12, TILE_FLOOR = 700, TILE_SIDE = 16;
    var scale = Math.max(win, p.tokens, 1);
    var across = W >= H;
    var long = across ? W : H;
    var usedLen = long;
    if (p.tokens < scale) usedLen = Math.min(long, Math.max(long * Math.pow(p.tokens / scale, 0.35), Math.min(long, 36)));
    var tiles = [];
    var parts = CTX_PARTS.map(function (k) {
      return (p.parts || []).find(function (x) { return x.kind === k; });
    }).filter(function (x) { return x && x.tokens > 0; });
    var ur = across ? [0, 0, usedLen, H] : [0, 0, W, usedLen];
    var floored = function (vals, area) {
      var sum = vals.reduce(function (s, a) { return s + a.v; }, 0);
      var lo = (sum * TILE_FLOOR) / Math.max(1, area);
      return vals.map(function (a) { return { v: Math.max(a.v, lo), x: a.x, it: a.it, rest: a.rest }; });
    };
    var partVals = floored(parts.map(function (x) { return { v: x.tokens, x: x }; }), ur[2] * ur[3]);
    var partRects = ctxSquarify(partVals, ur[0], ur[1], ur[2], ur[3]);
    for (var n = 0; n < 8; n++) {
      var thin = partRects.filter(function (r) { return Math.min(r.w, r.h) < TILE_SIDE; });
      if (!thin.length) break;
      thin.forEach(function (r) { r.a.v *= (TILE_SIDE / Math.max(1, Math.min(r.w, r.h))) * 1.05; });
      partRects = ctxSquarify(partVals, ur[0], ur[1], ur[2], ur[3]);
    }
    for (var i = 0; i < partRects.length; i++) {
      var r = partRects[i], x = r.a.x;
      var items = (x.items || []).filter(function (it) { return it.tokens > 0; }).sort(function (a, b) { return b.tokens - a.tokens; });
      var isum = items.reduce(function (s, it) { return s + it.tokens; }, 0);
      var area = r.w * r.h;
      if (!items.length || area < TILE_MIN * 2) {
        tiles.push({ key: x.kind, kind: x.kind, its: items, tokens: x.tokens, x: r.x, y: r.y, w: r.w, h: r.h });
        continue;
      }
      var kept = [], rest = [];
      for (var j = 0; j < items.length; j++) {
        var it = items[j];
        if (kept.length < TILE_MAX && (it.tokens / isum) * area >= TILE_MIN) kept.push(it);
        else rest.push(it);
      }
      var vals = kept.map(function (it) { return { v: it.tokens, it: it }; });
      if (rest.length === 1 && !kept.length) vals.push({ v: rest[0].tokens, it: rest[0] });
      else if (rest.length) vals.push({ v: rest.reduce(function (s, y) { return s + y.tokens; }, 0), rest: rest });
      var laid = ctxSquarify(floored(vals, area), r.x, r.y, r.w, r.h);
      if (laid.some(function (q) { return Math.min(q.w, q.h) < 14; })) {
        tiles.push({ key: x.kind, kind: x.kind, its: items, tokens: x.tokens, x: r.x, y: r.y, w: r.w, h: r.h });
        continue;
      }
      for (var m = 0; m < laid.length; m++) {
        var q = laid[m], t0 = q.a, item = t0.it;
        tiles.push({
          key: x.kind + "|" + (item ? (item.tag || "") + "|" + item.name : "|rest"),
          kind: x.kind, it: item, its: item ? [item] : t0.rest,
          tokens: ((item ? item.tokens : t0.rest.reduce(function (s, y) { return s + y.tokens; }, 0)) / isum) * x.tokens,
          x: q.x, y: q.y, w: q.w, h: q.h
        });
      }
    }
    if (p.tokens < scale) {
      var fr = across ? [usedLen, 0, W - usedLen, H] : [0, usedLen, W, H - usedLen];
      tiles.push({ key: "|free", kind: "", free: true, tokens: scale - p.tokens, x: fr[0], y: fr[1], w: fr[2], h: fr[3] });
    }
    return tiles;
  }
  function ctxCellsOf(p, win) {
    var scale = Math.max(win, p.tokens, 1);
    var used = Math.min(CTX_CELLS, Math.round((p.tokens / scale) * CTX_CELLS));
    var parts = CTX_PARTS.map(function (k) { return (p.parts || []).find(function (x) { return x.kind === k; }); }).filter(function (x) { return x && x.tokens > 0; });
    var sum = parts.reduce(function (s, x) { return s + x.tokens; }, 0) || 1;
    var want = parts.map(function (x) { return (x.tokens / sum) * used; });
    var got = want.map(function (w) { return Math.max(1, Math.floor(w)); });
    var left = used - got.reduce(function (s, n) { return s + n; }, 0);
    var order = want.map(function (w, i) { return [w - Math.floor(w), i]; }).sort(function (a, b) { return b[0] - a[0]; });
    for (var j = 0; left > 0 && order.length; j = (j + 1) % order.length, left--) got[order[j][1]]++;
    for (var j2 = got.length - 1; left < 0 && j2 >= 0; j2--) while (left < 0 && got[j2] > 1) { got[j2]--; left++; }
    var cells = [];
    parts.forEach(function (x, pi) {
      var items = (x.items || []).slice().sort(function (a, b) { return b.tokens - a.tokens; });
      var isum = items.reduce(function (s, it) { return s + it.tokens; }, 0) || 1;
      var at = 0, acc = 0;
      for (var c = 0; c < got[pi]; c++) {
        var mid = ((c + 0.5) / got[pi]) * isum;
        while (at < items.length - 1 && acc + items[at].tokens < mid) acc += items[at++].tokens;
        cells.push({ kind: x.kind, item: items.length ? at : -1 });
      }
    });
    while (cells.length < CTX_CELLS) cells.push(null);
    return cells.slice(0, CTX_CELLS);
  }
  function pickTraceRoute(trace, modelId) {
    if (!trace || !Array.isArray(trace.routes)) return null;
    var list = trace.routes.filter(function (r) { return r && r.prompt && Array.isArray(r.prompt.parts); });
    if (!list.length) return null;
    var match = list.filter(function (r) {
      var mm = String(r.model || ""), pp = String(r.provider || "");
      var ord = Array.isArray(r.order) && r.order.some(function (o) { return o && (o.provider === "keyhole" || o.id === "keyhole"); });
      return pp === "keyhole" || mm.indexOf("keyhole") >= 0 || ord || (modelId && mm.indexOf(modelId) >= 0);
    });
    if (!match.length) return null;
    match.sort(function (a, b) { return (Number(b.id) || 0) - (Number(a.id) || 0); });
    return match[0];
  }
  function drawContextViews(card, p, win) {
    if (!card) return;
    var mapEl = card.querySelector(".ctx-map");
    var grid = card.querySelector(".ctx-waffle");
    if (!mapEl || !grid) return;
    var tip = card.querySelector(".ctx-tip");
    if (!tip) {
      tip = document.createElement("div");
      tip.className = "ctx-tip";
      tip.hidden = true;
      card.appendChild(tip);
    }
    var placeTip = function (target) {
      var b = target.getBoundingClientRect(), cr = card.getBoundingClientRect();
      var tw = tip.offsetWidth, th = tip.offsetHeight;
      var left = b.left - cr.left + b.width / 2 - tw / 2;
      left = Math.max(8, Math.min(cr.width - tw - 8, left));
      var topY = b.top - cr.top - th - 8;
      if (topY < 4) topY = b.bottom - cr.top + 8;
      tip.style.left = left + "px";
      tip.style.top = topY + "px";
    };
    var freeHead = function () {
      return "<div class=\"ctx-tip-head\"><i class=\"dot free\"></i><b>" + (zh ? "剩余空间" : "Free space") + "</b><span class=\"grow\"></span><span>" + esc(fmtTok(Math.max(0, win - p.tokens))) + "</span></div>";
    };
    var clearFocus = function () {
      delete mapEl.dataset.f;
      delete grid.dataset.f;
      var ons = card.querySelectorAll(".ctx-tile.on, .ctx-waffle > i.on");
      for (var i = 0; i < ons.length; i++) ons[i].classList.remove("on");
    };

    var drawMap = function () {
      var W = mapEl.clientWidth || 900, H = mapEl.clientHeight || 200;
      var tiles;
      if (!(p.tokens > 0)) tiles = [{ key: "|free", kind: "", free: true, tokens: win, x: 0, y: 0, w: W, h: H }];
      else tiles = ctxTilesOf(p, win, W, H);
      mapEl._tiles = tiles;
      var html = [];
      tiles.forEach(function (tl, i) {
        var name, value;
        if (tl.free) {
          name = zh ? "剩余空间" : "Free space";
          value = fmtTok(tl.tokens) + " · " + ctxPct(tl.tokens / Math.max(win, p.tokens, 1));
        } else if (tl.it) {
          name = ctxItemName(tl.it);
          if (tl.kind === "files" || tl.kind === "memory") {
            var slash = name.lastIndexOf("/", name.length - 2);
            if (slash >= 0) name = name.slice(slash + 1) || name;
          }
          if (tl.it.n > 1 && tl.it.tag !== "turns" && tl.it.tag !== "more") name += " ×" + tl.it.n;
          value = fmtTok(tl.tokens) + " · " + ctxPartName(tl.kind);
        } else if (tl.key === tl.kind) {
          name = ctxPartName(tl.kind);
          value = fmtTok(tl.tokens);
        } else {
          var cnt = tl.its ? tl.its.length : 0;
          name = zh ? ("另外 " + cnt + " 项") : (cnt + " more");
          value = fmtTok(tl.tokens) + " · " + ctxPartName(tl.kind);
        }
        var cls = "ctx-tile " + (tl.free ? "free" : "k-" + tl.kind) + (tl.w < 54 || tl.h < 30 ? " bare" : (tl.h < 46 ? " low" : ""));
        var x = tl.x + 1.5, y = tl.y + 1.5, w = Math.max(0, tl.w - 3), h = Math.max(0, tl.h - 3);
        if (w < 1 || h < 1) { x = tl.x; y = tl.y; w = Math.max(1, tl.w); h = Math.max(1, tl.h); }
        html.push("<div class=\"" + cls + "\" data-i=\"" + i + "\" style=\"left:" + x.toFixed(1) + "px;top:" + y.toFixed(1) + "px;width:" + w.toFixed(1) + "px;height:" + h.toFixed(1) + "px\"><b class=\"n\">" + esc(name) + "</b><span class=\"v\">" + esc(value) + "</span></div>");
      });
      mapEl.innerHTML = html.join("");
    };
    drawMap();

    var showMapTip = function (tl) {
      var out = "";
      if (tl.free) {
        out = freeHead();
      } else if (tl.it) {
        out = "<div class=\"ctx-tip-head\"><i class=\"dot k-" + tl.kind + "\"></i><b>" + esc(ctxItemName(tl.it)) + "</b></div>" +
          "<div class=\"ctx-tip-sub\">" + esc(ctxPartName(tl.kind) + " · " + fmtTok(tl.it.tokens) + " " + (zh ? "token" : "tokens") + " · " + ctxPct(tl.it.tokens / Math.max(1, p.tokens))) + "</div>";
      } else {
        out = "<div class=\"ctx-tip-head\"><i class=\"dot k-" + tl.kind + "\"></i><b>" + esc(ctxPartName(tl.kind)) + "</b><span class=\"grow\"></span><span>" + esc(fmtTok(tl.tokens) + " · " + ctxPct(tl.tokens / Math.max(1, p.tokens))) + "</span></div>";
        var its = tl.its || [];
        var shown = its.slice(0, 5);
        shown.forEach(function (it) {
          var nm = ctxItemName(it);
          if (it.n > 1 && it.tag !== "turns" && it.tag !== "more") nm += " ×" + it.n;
          out += "<div class=\"ctx-tip-row\"><span class=\"n\">" + esc(nm) + "</span><span class=\"v\">" + esc(fmtTok(it.tokens)) + "</span></div>";
        });
        if (its.length > shown.length) out += "<div class=\"ctx-tip-more\">" + (zh ? ("另外 " + (its.length - shown.length) + " 项") : ((its.length - shown.length) + " more")) + "</div>";
      }
      tip.innerHTML = out;
      tip.hidden = false;
    };
    mapEl.onpointerover = function (ev) {
      var n = ev.target && ev.target.closest ? ev.target.closest(".ctx-tile") : null;
      if (!n || n.parentElement !== mapEl) return;
      var tl = mapEl._tiles[Number(n.getAttribute("data-i"))];
      if (!tl) return;
      mapEl.dataset.f = "tile";
      var all = mapEl.querySelectorAll(".ctx-tile");
      for (var i = 0; i < all.length; i++) all[i].classList.toggle("on", all[i] === n);
      showMapTip(tl);
      placeTip(n);
    };
    mapEl.onpointerleave = function () {
      tip.hidden = true;
      clearFocus();
    };

    var cells = ctxCellsOf(p, win);
    var whtml = [];
    cells.forEach(function (c, i) {
      whtml.push("<i class=\"" + (c ? "k-" + c.kind : "free") + "\" data-i=\"" + i + "\"></i>");
    });
    grid.innerHTML = whtml.join("");
    grid._cells = cells;
    var showGridTip = function (c) {
      if (!c) {
        tip.innerHTML = freeHead();
        tip.hidden = false;
        return;
      }
      var part = null;
      for (var k = 0; k < p.parts.length; k++) if (p.parts[k] && p.parts[k].kind === c.kind) { part = p.parts[k]; break; }
      if (!part) { tip.hidden = true; return; }
      var out = "<div class=\"ctx-tip-head\"><i class=\"dot k-" + c.kind + "\"></i><b>" + esc(ctxPartName(c.kind)) + "</b><span class=\"grow\"></span><span>" + esc(fmtTok(part.tokens) + " · " + ctxPct(part.tokens / Math.max(1, p.tokens))) + "</span></div>";
      var items = (part.items || []).slice().sort(function (a, b) { return b.tokens - a.tokens; });
      var shown = items.slice(0, 4);
      var here = c.item >= 0 ? items[c.item] : null;
      if (here && shown.indexOf(here) < 0) shown[3] = here;
      shown.forEach(function (it) {
        if (!it) return;
        var nm = ctxItemName(it);
        if (it.n > 1 && it.tag !== "turns" && it.tag !== "more") nm += " ×" + it.n;
        out += "<div class=\"ctx-tip-row" + (it === here ? " on" : "") + "\"><span class=\"n\">" + esc(nm) + "</span><span class=\"v\">" + esc(fmtTok(it.tokens)) + "</span></div>";
      });
      if (items.length > shown.length) out += "<div class=\"ctx-tip-more\">" + (zh ? ("另外 " + (items.length - shown.length) + " 项") : ((items.length - shown.length) + " more")) + "</div>";
      tip.innerHTML = out;
      tip.hidden = false;
    };
    grid.onpointerover = function (ev) {
      var elc = ev.target;
      if (!elc || elc.parentElement !== grid) return;
      var idx = Number(elc.getAttribute("data-i"));
      var c = cells[idx] || null;
      grid.dataset.f = c ? c.kind : "free";
      showGridTip(c);
      placeTip(elc);
    };
    grid.onpointerleave = function () {
      tip.hidden = true;
      delete grid.dataset.f;
    };

    Array.prototype.forEach.call(card.querySelectorAll(".ctx-leg"), function (leg) {
      var k = leg.getAttribute("data-k");
      if (!k) return;
      leg.onpointerenter = function () {
        tip.hidden = true;
        mapEl.dataset.f = k;
        grid.dataset.f = k;
      };
      leg.onpointerleave = clearFocus;
    });
    Array.prototype.forEach.call(card.querySelectorAll(".ctx-look-b"), function (b) {
      b.onclick = function (ev) {
        ev.stopPropagation();
        var k = b.getAttribute("data-k");
        var viz = card.querySelector(".ctx-viz");
        if (!viz || viz.dataset.look === k) return;
        ctxLook = k;
        try { localStorage.setItem("magpie.ctxLook", k); } catch (e) {}
        tip.hidden = true;
        clearFocus();
        viz.dataset.look = k;
        Array.prototype.forEach.call(card.querySelectorAll(".ctx-look-b"), function (x) {
          var on = x.getAttribute("data-k") === k;
          x.classList.toggle("on", on);
          x.setAttribute("aria-pressed", on ? "true" : "false");
        });
        if (k === "map") drawMap();
      };
    });
  }
  function renderContextCard(d, api, log, ctx, active, last, sw) {
    var el = $("ctxCard");
    if (!el) return;
    var live = !!active;
    var cur = active || last || null;
    var modelId = (log.serving && log.serving.model) || api.model || "";
    var mi = modelInfo(modelId);
    var promptTok = null, keptTok = null;
    if (cur) {
      if (cur.promptTokens !== undefined && cur.promptTokens !== null) promptTok = Number(cur.promptTokens);
      if (!live && cur.keptTokens !== undefined && cur.keptTokens !== null) keptTok = Number(cur.keptTokens);
    }
    var maxCtx = Number(ctx) || Number(log.startup && log.startup.kvPositions) || Number(log.serving && log.serving.context) || 262144;
    var trRoute = pickTraceRoute(traceCache, modelId);
    var tr = trRoute ? trRoute.prompt : null;
    el.setAttribute("data-trace", tr ? ("ok:" + (tr.tokens || 0)) : (traceCache ? ("miss:" + (traceCache.routes ? traceCache.routes.length : 0)) : "none"));
    if (trRoute) live = !trRoute.done;
    var p;
    if (tr && tr.parts && tr.parts.length) {
      var tw = Number(tr.window);
      if (isFinite(tw) && tw > 0) maxCtx = tw;
      var tt = Number(tr.tokens);
      if (!isFinite(tt) || tt <= 0) tt = tr.parts.reduce(function (s, x) { return s + (Number(x.tokens) || 0); }, 0);
      p = { tokens: tt, window: maxCtx, parts: tr.parts };
    } else if (cur) {
      p = { tokens: promptTok || 0, window: maxCtx, parts: (promptTok && promptTok > 0) ? [{ kind: "prompt", tokens: promptTok, items: [] }] : [] };
    } else {
      p = { tokens: 0, window: maxCtx, parts: [] };
    }
    var usedTok = p.tokens;
    var remain = Math.max(0, maxCtx - usedTok);
    var usedPct = maxCtx > 0 ? Math.min(100, usedTok / maxCtx * 100) : 0;
    var health = ctxHealth(usedPct / 100);
    var estimated = !!(trRoute && trRoute.done && (trRoute.error || trRoute.canceled));
    var stateHtml = (cur || trRoute)
      ? (live
        ? "<span class=\"ctx-state live\" title=\"" + (zh ? "当前正在处理的请求" : "request in progress") + "\"><i></i><span class=\"ctx-state-w\"><span>" + (zh ? "实时" : "live") + "</span></span></span>"
        : (estimated
          ? "<span class=\"ctx-state warn\" title=\"" + (zh ? "请求未完成，按 Agent 发送内容估算" : "estimated from what the agent sent") + "\"><i></i><span class=\"ctx-state-w\"><span>" + (zh ? "估算" : "estimated") + "</span></span></span>"
          : "<span class=\"ctx-state counted\" title=\"" + (zh ? "最近完成的请求" : "last completed request") + "\"><i></i><span class=\"ctx-state-w\"><span>" + (zh ? "已计数" : "counted") + "</span></span></span>"))
      : "<span class=\"ctx-state\"><i></i><span class=\"ctx-state-w\"><span>" + (zh ? "空闲" : "idle") + "</span></span></span>";
    var head = "<div class=\"ctx-head\"><span class=\"ctx-title\">" + (zh ? "上下文窗口" : "Context window") + "</span>" +
      ((cur || trRoute) ? "<span class=\"ctx-short\"><span>" + fmtTok(usedTok) + "</span> / " + fmtTok(maxCtx) + " · " + ctxPct(maxCtx ? usedTok / maxCtx : 0) + "</span>" : "<span class=\"ctx-short\">" + fmtTok(maxCtx) + " token</span>") +
      "<span class=\"grow\"></span><span class=\"ctx-end\"><span class=\"ctx-route\"><span class=\"ctx-who\"><span class=\"ic\">" + BOLT_ICON + "</span><span class=\"ctx-who-n\">Keyhole API</span></span><span class=\"ctx-sep\">›</span><span class=\"ctx-what\"><span class=\"ic\">" + BOLT_ICON + "</span><code class=\"ctx-model\" title=\"" + esc(modelId) + "\">" + esc(mi.name + (modelId ? " · " + modelId : "")) + "</code></span></span>" + stateHtml + "</span></div>";
    var usedSub = (cur || trRoute) ? ((zh ? "已用 " : "used ") + fmt(usedPct, usedPct >= 10 ? 0 : 1) + "% · " + (zh ? "剩余 " : "free ") + fmtTok(remain)) : (zh ? "等待请求 · 剩余 " + fmtTok(maxCtx) : "idle · " + fmtTok(maxCtx) + " free");
    var cPrompt = promptTok, cKept = keptTok, cWas = false;
    if (cKept === null && last && last.keptTokens !== undefined && last.keptTokens !== null && last.promptTokens > 0) {
      cPrompt = Number(last.promptTokens); cKept = Number(last.keptTokens); cWas = live;
    }
    var cachePct = (cPrompt && cKept !== null && cPrompt > 0) ? cKept / cPrompt * 100 : null;
    var cacheHtml = "<div class=\"ctx-stat ctx-cache" + (cachePct === null ? " none" : (cWas ? " was" : "")) + "\"><div class=\"ctx-k\">" + (zh ? "提示词缓存" : "Prompt cache") + "</div>";
    if (cachePct !== null) {
      cacheHtml += "<div class=\"ctx-big\"><b title=\"" + esc(cKept + " / " + cPrompt + (zh ? " 个提示词 token 来自缓存" : " prompt tokens cached")) + "\">" + pctNum(cachePct) + "</b><span>" + (zh ? "命中" : "hit") + "</span></div>" +
        "<div class=\"ctx-bar\"><i style=\"width:" + Math.min(100, cachePct).toFixed(2) + "%\"></i></div>" +
        "<div class=\"ctx-sub\">" + (cWas ? (zh ? "上一请求 · 本次生成中" : "last request · this one on its way") : esc(fmtTok(cKept) + (zh ? " 来自缓存 · " : " cached · ") + fmtTok(Math.max(0, cPrompt - cKept)) + (zh ? " 新增" : " new"))) + "</div>";
    } else {
      cacheHtml += "<div class=\"ctx-big\"><b>—</b><span>" + (zh ? "命中" : "hit") + "</span></div><div class=\"ctx-bar\"><i style=\"width:0%\"></i></div>" +
        "<div class=\"ctx-sub\">" + (live ? (zh ? "请求结束后计算复用" : "calculated when done") : (zh ? "暂无复用前缀" : "no cached prefix")) + "</div>";
    }
    cacheHtml += "</div>";
    var stats = "<div class=\"ctx-top\"><div class=\"ctx-stat\"><div class=\"ctx-k\"><span>" + (zh ? "已用上下文" : "Context used") + "</span><span class=\"ctx-health " + health[0] + "\">" + esc(health[1]) + "</span></div>" +
      "<div class=\"ctx-big\"><b>" + fmtTok(usedTok) + "</b><span>/ " + fmtTok(maxCtx) + " " + (zh ? "token" : "tokens") + "</span></div>" +
      "<div class=\"ctx-sub\">" + esc(usedSub) + "</div></div>" + cacheHtml + "</div>";
    var legend = [];
    CTX_PARTS.forEach(function (k) {
      var part = null;
      p.parts.forEach(function (x) { if (x && x.kind === k) part = x; });
      if (!part || !(Number(part.tokens) > 0)) return;
      legend.push("<span class=\"ctx-leg\" data-k=\"" + k + "\" title=\"" + esc(ctxPartNote(k)) + "\"><i class=\"dot k-" + k + "\"></i><span class=\"n\">" + esc(ctxPartName(k)) + "</span><span class=\"v\">" + esc(fmtTok(part.tokens)) + "</span></span>");
    });
    if (maxCtx > p.tokens) {
      legend.push("<span class=\"ctx-leg\" data-k=\"free\" title=\"" + esc(zh ? "当前请求没有使用的上下文空间" : "Context space the current request leaves unused") + "\"><i class=\"dot free\"></i><span class=\"n\">" + (zh ? "剩余空间" : "Free space") + "</span><span class=\"v\">" + esc(fmtTok(maxCtx - p.tokens)) + "</span></span>");
    }
    var lookBtns = [["map", zh ? "上下文地图" : "Context map", LOOK_MAP], ["grid", zh ? "方块网格" : "Block grid", LOOK_GRID]].map(function (x) {
      var on = ctxLook === x[0];
      return "<button class=\"ctx-look-b" + (on ? " on" : "") + "\" type=\"button\" data-k=\"" + x[0] + "\" title=\"" + esc(x[1]) + "\" aria-label=\"" + esc(x[1]) + "\" aria-pressed=\"" + (on ? "true" : "false") + "\">" + x[2] + "</button>";
    }).join("");
    legend.push("<span class=\"ctx-look\" role=\"group\">" + lookBtns + "</span>");
    var aria = esc((zh ? "已用 " : "used ") + fmtTok(usedTok) + " / " + fmtTok(maxCtx));
    var viz = "<div class=\"ctx-viz\" data-look=\"" + ctxLook + "\"><div class=\"ctx-map\" role=\"img\" aria-label=\"" + aria + "\"></div><div class=\"ctx-waffle\" role=\"img\" aria-label=\"" + aria + "\"></div><div class=\"ctx-legend\">" + legend.join("") + "</div></div>";
    var oldMap = el.querySelector(".ctx-map");
    var mapDims = oldMap && ctxLook === "map" ? oldMap.clientWidth + "x" + oldMap.clientHeight : "";
    var sig = head + stats + viz + "|" + (trRoute ? trRoute.id : "") + "|" + JSON.stringify(p.parts) + "|" + mapDims;
    if (el._ctxSig === sig) return;
    el._ctxSig = sig;
    el.innerHTML = head + stats + viz + "<div class=\"ctx-tip\" hidden></div>";
    drawContextViews(el, p, maxCtx);
  }
  function kvRow(k, v) { return "<div class=\"k\">" + esc(k) + "</div><div class=\"v\">" + v + "</div>"; }
  var STATE = { ready: ["就绪", "ready"], busy: ["正在推理", "busy"], loading: ["加载中", "loading"], offline: ["未运行", "offline"], foreign: ["端口被其他服务占用", "foreign"], unknown: ["未知", "offline"] };
  function render(d) {
    lastData = d;
    var api = d.api || {}, log = d.log || {}, engine = d.engine || (d.keyhole && d.keyhole.engine) || null;
    var state = api.state || "offline";
    var st = STATE[state] || STATE.unknown;
    var sw = d.switch || {};
    var models = d.models || [];
    var activeId = d.activeModel || null;
    switching = !!sw.busy;
    var pill = $("state");
    if (sw.busy) { pill.textContent = (zh ? "正在切换到 " : "Switching to ") + modelLabel(sw.target) + "…"; pill.className = "pill loading"; }
    else { pill.textContent = st[0]; pill.className = "pill " + st[1]; }
    var seg = $("modelSwitch");
    if (seg) {
      var activeBtn = null;
      Array.prototype.forEach.call(seg.querySelectorAll("button[data-model]"), function (b) {
        var id = b.getAttribute("data-model");
        b.textContent = modelLabel(id);
        var on = !sw.busy && id === activeId;
        b.classList.toggle("on", on);
        b.classList.toggle("pending", !!sw.busy && id === sw.target);
        b.disabled = !!sw.busy;
        b.setAttribute("aria-selected", on ? "true" : "false");
        if (on) activeBtn = b;
      });
      var thumb = seg.querySelector(".thumb");
      if (thumb) {
        if (activeBtn) {
          thumb.style.opacity = "1";
          thumb.style.width = activeBtn.offsetWidth + "px";
          thumb.style.transform = "translateX(" + activeBtn.offsetLeft + "px)";
        } else {
          thumb.style.opacity = "0";
        }
      }
    }
    var modelName = api.model || log.serving && log.serving.model || (engine && engine.model) || "未加载模型";
    var ctx = api.context || (log.serving && log.serving.context) || (engine && engine.context) || null;
    var ver = d.keyhole && d.keyhole.version ? "v" + d.keyhole.version : "";
    var metaParts = [];
    if (modelName) metaParts.push({ c: "var(--c3)", text: modelName });
    if (ctx) metaParts.push({ c: "var(--c1)", text: (zh ? "上下文 " : "context ") + Number(ctx).toLocaleString() });
    if (d.config && d.config.enginePort) metaParts.push({ c: "var(--c5)", text: (zh ? "端口 " : "port ") + d.config.enginePort });
    if (ver) metaParts.push({ c: "var(--c2)", text: ver });
    $("subtitle").innerHTML = metaParts.map(function (x) {
      return "<span class=\"meta-chip\" style=\"--mc:" + x.c + "\"><i></i>" + esc(x.text) + "</span>";
    }).join("");
    $("updated").textContent = "更新于 " + fmtDuration(d.at);
    $("footNote").textContent = "本地服务 127.0.0.1:" + (d.config && d.config.port || 3491);
    var offline = $("offlineBanner");
    if (sw.busy) {
      offline.hidden = false;
      offline.innerHTML = (zh ? "正在切换到 <b>" : "Switching to <b>") + esc(modelLabel(sw.target)) + (zh ? "</b> 模型：" : "</b>: ") + esc(sw.message || sw.phase || "") + (zh ? "（模型加载约 30 秒，请稍候）" : "");
    } else if (sw.phase === "error" && sw.error) {
      offline.hidden = false;
      offline.innerHTML = (zh ? "上一次切换失败：" : "Last switch failed: ") + esc(sw.error);
    } else if (state === "offline") {
      offline.hidden = false;
      var cfg = d.config || {};
      var launchBin = cfg.binaryPath || "keyhole-cli";
      var launchDir = cfg.keyholeDir || "";
      var launchEnv = [];
      if (cfg.env && typeof cfg.env === "object") Object.keys(cfg.env).forEach(function (k) { launchEnv.push(k + "=" + cfg.env[k]); });
      var extraArgs = (cfg.extraArgs || []).map(function (a) { return /\s/.test(a) ? "'" + String(a).replace(/'/g, "'\\''") + "'" : a; }).join(" ");
      var launchCmd = (launchDir ? "cd " + launchDir + " && " : "") + (launchEnv.length ? launchEnv.join(" ") + " " : "") + launchBin + " serve " + modelName + " --ctx " + Number(cfg.ctx || ctx || 262144) + " --ram-gb " + (cfg.ramGb || 16) + (extraArgs ? " " + extraArgs : "");
      offline.innerHTML = (zh ? "Keyhole 当前没有在运行。可以这样启动：" : "Keyhole is not running. Start it with: ") +
        "<br><code>" + esc(launchCmd) + "</code>";
    } else if (state === "foreign") {
      offline.hidden = false;
      offline.innerHTML = zh ? "端口 " + esc(d.config.enginePort) + " 上的服务不是 Keyhole（可能仍是 Strata 或其他程序）。" : "The service on port " + esc(d.config.enginePort) + " is not Keyhole.";
    } else {
      offline.hidden = true;
    }
    var warns = (log.warnings || []).slice(0, 5);
    var wh = $("warnings");
    if (warns.length) {
      wh.innerHTML = warns.map(function (w) { return "<div class=\"warn\">⚠ " + esc(w) + "</div>"; }).join("");
    } else {
      wh.innerHTML = "";
    }
    var last = log.last || null;
    $("lastDecode").textContent = last && num(last.decodeTps) !== null ? fmt(last.decodeTps) : "--";
    $("lastDecodeFoot").textContent = last ? ("写出 " + last.writtenTokens + " token · " + fmt(last.decodeSec, 2) + " s") : "暂无请求";
    $("lastPrefill").textContent = last && num(last.prefillTps) !== null ? fmt(last.prefillTps) : "--";
    $("lastPrefillFoot").textContent = last ? ("提示 " + last.promptTokens + " token（复用 " + last.keptTokens + "）· " + fmt(last.prefillSec, 2) + " s") : "暂无请求";
    var active = log.active || null;
    if (sw.busy) {
      $("busyState").textContent = zh ? "切换模型中" : "Switching";
      $("busyFoot").textContent = sw.message || "";
      $("activeBar").hidden = true;
    } else if (state === "busy" || active) {
      $("busyState").textContent = zh ? "正在推理" : "Busy";
      if (active && active.phase === "reading") {
        $("busyFoot").textContent = "读取提示词 " + (active.promptDone || 0).toLocaleString() + " / " + (active.promptTokens || 0).toLocaleString() + " token · " + fmt(active.seconds || active.readSec, 2) + " s" + (active.rate ? " · 约 " + fmt(active.rate) + " tok/s" : "");
      } else {
        $("busyFoot").textContent = active ? ("正在写出 " + active.written + " token · " + fmt(active.seconds, 2) + " s" + (active.rate ? " · 约 " + fmt(active.rate) + " tok/s" : "")) : "服务端报告 busy";
      }
      $("activeBar").hidden = false;
      if (active && active.phase === "reading" && active.promptTokens > 0) {
        $("activeBar").setAttribute("value", String(Math.min(100, (active.promptDone || 0) / active.promptTokens * 100)));
        $("activeBar").setAttribute("max", "100");
      } else {
        $("activeBar").removeAttribute("value");
      }
    } else {
      $("busyState").textContent = state === "loading" ? (zh ? "加载模型中" : "Loading") : (state === "ready" ? (zh ? "空闲就绪" : "Ready") : st[0]);
      $("busyFoot").textContent = state === "ready" ? ("可接受请求 · " + (api.url || "")) : (engine && engine.since ? "启动于 " + fmtDuration(Date.parse(engine.since)) : "");
      $("activeBar").hidden = true;
    }
    var busyColor = "var(--green)";
    if (sw.busy || state === "loading") busyColor = "var(--amber)";
    else if (state === "busy" || active) busyColor = "var(--c1)";
    else if (state === "offline" || state === "foreign" || state === "unknown") busyColor = "var(--red)";
    $("busyState").style.color = busyColor;
    var gpu = d.host && d.host.gpu || {};
    if (gpu.vramUsedBytes !== null && gpu.vramUsedBytes !== undefined) {
      $("vramUsed").textContent = fmt(gpu.vramUsedBytes / 1073741824, 2);
      $("vramTotal").textContent = fmt(gpu.vramTotalBytes / 1073741824, 1);
    } else {
      $("vramUsed").textContent = "--"; $("vramTotal").textContent = "--";
    }
    $("gpuFoot").textContent = [gpu.name || "", gpu.busyPercent !== null && gpu.busyPercent !== undefined ? "占用 " + gpu.busyPercent + "%" : "", gpu.tempC !== null && gpu.tempC !== undefined ? fmt(gpu.tempC, 0) + "°C" : "", gpu.powerW !== null && gpu.powerW !== undefined ? fmt(gpu.powerW, 0) + " W" : ""].filter(Boolean).join(" · ") || "--";
    var en = d.energy || {};
    var price = Number(en.price) || Number(d.config && d.config.electricityPrice) || 0.88;
    var perHour = num(en.perHourCost);
    $("costPerHour").textContent = perHour === null ? "--" : "¥" + (perHour >= 0.1 ? perHour.toFixed(2) : perHour.toFixed(3));
    var totalCost = num(en.totalCost);
    if (totalCost === null) totalCost = num(en.sessionCost) || 0;
    $("costFoot").textContent = fmt(price, 2) + " 元/度 · 今日 ¥" + fmtYuan(Number(en.todayCost) || 0) + " · 累计 ¥" + fmtYuan(totalCost);
    var costLabelEl = $("costLabel");
    if (costLabelEl) costLabelEl.title = "按 GPU 功耗估算 · " + fmt(price, 2) + " 元/度（累计已持久化，不含 CPU 等整机其他功耗）";
    // request box
    var rb = $("requestBox");
    if (active && !last) {
      rb.innerHTML = "<div class=\"empty\">" + (zh ? "正在处理第一个请求…" : "Working on the first request…") + "</div>";
    } else if (!last) {
      rb.innerHTML = "<div class=\"empty\">" + (zh ? "还没有完成的请求。向 Keyhole 发一条对话或 API 请求后这里会出现数据。" : "No completed requests yet.") + "</div>";
    } else {
      var h = "<div class=\"req-hero\">" +
        "<div class=\"c-decode\"><div class=\"num\">" + fmt(last.decodeTps) + "<small>tok/s</small></div><div class=\"muted\">生成速度 · " + last.writtenTokens + " token / " + fmt(last.decodeSec, 2) + " s</div></div>" +
        "<div class=\"c-prefill\"><div class=\"num\">" + fmt(last.prefillTps) + "<small>tok/s</small></div><div class=\"muted\">预填充 · " + last.promptTokens + " token / " + fmt(last.prefillSec, 2) + " s</div></div>" +
        "<div class=\"c-keep\"><div class=\"num\">" + fmt(last.keptTokens) + "<small>token</small></div><div class=\"muted\">复用前缀</div></div>" +
        "</div>";
      var lastModelId = (log.serving && log.serving.model) || api.model || "";
      var lastInfo = modelInfo(lastModelId);
      var lastFin = finishInfo(last.finish);
      var lastRoute = sourceForRequest(last);
      var lastAgent = routeAgentName(lastRoute);
      var lastSource = lastAgent
        ? esc(lastAgent) + (zh ? " · Magpie 路由" : " · Magpie route")
        : "Keyhole API · " + (zh ? "本地端口 " : "local port ") + esc((d.config && d.config.enginePort) || 8080);
      h += "<div class=\"kv\">" +
        kvRow("模型", "<span class=\"badge good\">" + esc(lastInfo.name) + "</span>" + esc(lastInfo.sub)) +
        kvRow("来源", lastSource) +
        kvRow("时间", esc(fmtClock(last.time))) +
        kvRow("状态", "<span class=\"st " + esc(lastFin[1]) + "\"><i class=\"dot\"></i>" + esc(lastFin[0]) + "</span>") +
        (last.energyCost !== undefined && last.energyCost !== null ? kvRow("电费", "<span class=\"cost-inline\"><b>约 ¥" + fmtYuan(last.energyCost) + "</b><span class=\"muted\"> · " + fmt(last.avgPowerW, 0) + " W · " + fmt((last.prefillSec || 0) + (last.decodeSec || 0), 2) + " s</span></span>") : "") +
        "</div>";
      if (last.kinds) {
        var kk = last.kinds, tot = 0;
        ["thinking", "answers", "calls"].forEach(function (k) { tot += kk[k].tokens; });
        var names = { thinking: zh ? "思考" : "thinking", answers: zh ? "回答" : "answers", calls: zh ? "工具调用" : "calls" };
        h += "<div class=\"kinds\">";
        ["thinking", "answers", "calls"].forEach(function (k) {
          var x = kk[k], pct = tot > 0 ? Math.max(0, Math.min(100, x.tokens / tot * 100)) : 0;
          var tps = x.sec > 0 ? x.tokens / x.sec : 0;
          h += "<div class=\"kind " + k + "\"><span class=\"nm\">" + names[k] + "</span><div class=\"bar\"><i style=\"width:" + pct.toFixed(1) + "%\"></i></div><span class=\"val\">" + x.tokens + " tok · " + fmt(tps, 1) + " tok/s</span></div>";
        });
        h += "</div>";
      }
      rb.innerHTML = h;
    }
    renderContextCard(d, api, log, ctx, active, last, sw);
    // engine box
    var rows = [];
    rows.push(["引擎状态", "<span class=\"badges\"><span class=\"badge " + (state === "ready" ? "good" : state === "busy" ? "busy" : state === "offline" || state === "foreign" ? "bad" : state === "loading" ? "warn" : "") + "\">" + esc(st[0]) + "</span>" + (api.isKeyhole ? "<span class=\"badge good\">Keyhole API</span>" : "") + "</span>"]);
    if (d.keyhole) rows.push(["Keyhole CLI", esc(d.keyhole.version || "--") + (engine ? " · " + esc(engine.by || "") : "")]);
    rows.push(["模型", esc(modelName)]);
    if (ctx) rows.push(["上下文", Number(ctx).toLocaleString() + " tokens" + (api.maxModelLen && api.maxModelLen !== ctx ? "（max_model_len " + Number(api.maxModelLen).toLocaleString() + "）" : "")]);
    if (engine) {
      rows.push(["API", esc(engine.url || ("http://127.0.0.1:" + (d.config && d.config.enginePort || 8080) + "/v1"))]);
      if (engine.pid) rows.push(["进程", "PID " + esc(engine.pid) + (engine.since ? " · 启动于 " + esc(fmtDuration(Date.parse(engine.since))) : "")]);
    }
    var meta = api.meta || {};
    if (Object.keys(meta).length) {
      var badges = [];
      if (meta.pictures) badges.push("<span class=\"badge good\">视觉</span>");
      badges.push(meta.drafting ? "<span class=\"badge good\">MTP/草稿 开</span>" : "<span class=\"badge\">草稿 关</span>");
      if (meta.tune && meta.tune !== "none") badges.push("<span class=\"badge\">tune: " + esc(meta.tune) + "</span>");
      if (meta.file) badges.push("<span class=\"badge file\" title=\"" + esc(meta.file) + "\">" + esc(meta.file) + "</span>");
      rows.push(["能力", "<span class=\"badges\">" + badges.join("") + "</span>"]);
    }
    if (log.mtp) rows.push(["MTP 头", esc(log.mtp)]);
    $("engineBox").innerHTML = rows.map(function (r) { return kvRow(r[0], r[1]); }).join("");
    // recent table
    var recent = (log.recent || []).filter(function (r) { return r.done; });
    var spark = $("speedSpark");
    if (spark) {
      var series = recent.map(function (r) { return num(r.decodeTps); }).filter(function (v) { return v !== null && v > 0; }).slice(0, 20).reverse();
      if (series.length >= 2) {
        var w = 118, h = 26, pad = 3;
        var mx = Math.max.apply(null, series), mn = Math.min.apply(null, series);
        var span = mx - mn || 1;
        var pts = series.map(function (v, i) {
          var x = pad + (w - pad * 2) * i / (series.length - 1);
          var y = h - pad - (h - pad * 2) * (v - mn) / span;
          return [x, y];
        });
        var line = pts.map(function (q) { return q[0].toFixed(1) + "," + q[1].toFixed(1); }).join(" ");
        var area = "M" + pts[0][0].toFixed(1) + "," + (h - 1) + " L" + pts.map(function (q) { return q[0].toFixed(1) + "," + q[1].toFixed(1); }).join(" L") + " L" + pts[pts.length - 1][0].toFixed(1) + "," + (h - 1) + " Z";
        var lastPt = pts[pts.length - 1];
        spark.innerHTML = "<svg viewBox=\"0 0 " + w + " " + h + "\" preserveAspectRatio=\"none\"><path class=\"area\" d=\"" + area + "\"/><polyline class=\"line\" points=\"" + line + "\"/><circle class=\"dot\" cx=\"" + lastPt[0].toFixed(1) + "\" cy=\"" + lastPt[1].toFixed(1) + "\" r=\"1.8\"/></svg>";
      } else if (series.length === 1) {
        spark.innerHTML = "<svg viewBox=\"0 0 118 26\"><circle class=\"dot\" cx=\"112\" cy=\"13\" r=\"2\"/></svg>";
      } else {
        spark.innerHTML = "";
      }
    }
    var tb = $("recentBody");
    var rc = $("recentCount");
    if (rc) rc.textContent = recent.length ? ((zh ? "共 " : "") + recent.length + (zh ? " 条 · 最新在前" : " requests · newest first")) : (zh ? "按完成顺序，最新在前" : "Newest first");
    var curModelId = (log.serving && log.serving.model) || api.model || "";
    var curInfo = modelInfo(curModelId);
    var fin = finishInfo(curInfo ? null : null);
    if (!recent.length) tb.innerHTML = "<tr><td colspan=\"9\" class=\"empty\">暂无记录</td></tr>";
    else tb.innerHTML = recent.map(function (r) {
      var latest = !!(last && r.id === last.id);
      var fi = finishInfo(r.finish);
      var rr = sourceForRequest(r);
      var agentName = routeAgentName(rr);
      var sourceMain = agentName || "Keyhole API";
      var sourceSub = agentName
        ? (zh ? "Magpie 路由 · 端口 " : "Magpie route · port ") + ((d.config && d.config.enginePort) || 8080)
        : (zh ? "本地端口 " : "local port ") + ((d.config && d.config.enginePort) || 8080);
      return "<tr class=\"led-row" + (latest ? " latest" : "") + "\">" +
        "<td class=\"when\" title=\"" + esc(r.id || "") + "\">" + esc(fmtClock(r.time)) + "</td>" +
        "<td title=\"" + esc(curModelId) + "\"><span class=\"who\"><span class=\"ic\"><svg viewBox=\"0 0 16 16\"><path d=\"M8.6 1.8 3.6 8.7h3.3l-.5 5.5 5.1-6.9H8.2l.4-5.5Z\"/></svg></span><span class=\"txt\"><span class=\"nm-main\">" + esc(curInfo.name) + "</span><span class=\"model-sub\">" + esc(curInfo.sub || curModelId) + "</span></span></span></td>" +
        "<td title=\"" + esc(rr ? ((rr.agent || "") + (rr.agentName ? " · " + rr.agentName : "")) : "") + "\"><span class=\"where\"><span class=\"where-name\">" + esc(sourceMain) + "</span><span class=\"model-sub\">" + esc(sourceSub) + "</span></span></td>" +
        "<td class=\"n\">" + (r.promptTokens || 0) + "</td>" +
        "<td class=\"n prefill\">" + fmt(r.prefillTps) + " <span class=\"faint\">tok/s</span></td>" +
        "<td class=\"n\">" + (r.writtenTokens || 0) + "</td>" +
        "<td class=\"n cost\">" + fmt(r.decodeTps) + " <span class=\"faint\">tok/s</span></td>" +
        "<td class=\"n energy\"" + (r.energyCost !== undefined && r.energyCost !== null ? " title=\"" + esc("约 ¥" + fmtYuan(r.energyCost) + " · " + fmt(r.avgPowerW, 0) + " W · " + fmt((r.prefillSec || 0) + (r.decodeSec || 0), 2) + " s") + "\"" : "") + ">" + (r.energyCost !== undefined && r.energyCost !== null ? "¥" + fmtYuan(r.energyCost) : "—") + "</td>" +
        "<td><span class=\"st " + esc(fi[1]) + "\" title=\"finish_reason: " + esc(r.finish || "") + "\"><i class=\"dot\"></i>" + esc(fi[0]) + "</span></td>" +
        "</tr>";
    }).join("");
    // memory
    var mem = d.host && d.host.mem || {}, proc = d.host && d.host.engineProc;
    var mh = [];
    if (mem.totalBytes) {
      var mPct = Math.max(0, Math.min(100, mem.usedBytes / mem.totalBytes * 100));
      var mTone = mPct >= 90 ? "var(--red)" : (mPct >= 75 ? "var(--amber)" : "var(--green)");
      mh.push("<div class=\"mem-card mem-main-card\" style=\"--mc:" + mTone + "\"><div class=\"mem-head\"><span class=\"mem-label\"><i></i>" + (zh ? "系统内存" : "System memory") + "</span><span class=\"mem-pct\">" + Math.round(mPct) + "%</span></div><div class=\"mem-main\"><b>" + gb(mem.usedBytes) + "</b><span>/ " + gb(mem.totalBytes) + " GiB</span></div><div class=\"mem-bar\"><i style=\"width:" + mPct.toFixed(1) + "%\"></i></div><div class=\"mem-sub\"><span>" + (zh ? "可用" : "free") + " <b>" + gb(mem.availableBytes) + " GiB</b></span><span>" + (zh ? "已用" : "used") + " <b>" + gb(mem.usedBytes) + " GiB</b></span></div></div>");
    }
    var mCells = [];
    if (mem.swapTotalBytes) {
      var sPct = Math.max(0, Math.min(100, mem.swapUsedBytes / mem.swapTotalBytes * 100));
      mCells.push("<div class=\"mem-card\" style=\"--mc:var(--c2)\"><div class=\"mem-head\"><span class=\"mem-label\"><i></i>" + (zh ? "交换分区" : "Swap") + "</span><span class=\"mem-pct\">" + Math.round(sPct) + "%</span></div><div class=\"mem-main small\"><b>" + gb(mem.swapUsedBytes) + "</b><span>/ " + gb(mem.swapTotalBytes) + " GiB</span></div><div class=\"mem-bar\"><i style=\"width:" + sPct.toFixed(1) + "%\"></i></div></div>");
    }
    if (proc) {
      mCells.push("<div class=\"mem-card\" style=\"--mc:var(--c5)\"><div class=\"mem-head\"><span class=\"mem-label\"><i></i>Keyhole " + (zh ? "进程" : "process") + "</span><span class=\"mem-pid\">PID " + esc(String(proc.pid)) + "</span></div><div class=\"mem-facts\"><span class=\"mem-fact\"><em>RSS</em><b>" + gb(proc.rssBytes) + " GiB</b></span><span class=\"mem-fact\"><em>Swap</em><b>" + gb(proc.swapBytes || 0) + " GiB</b></span><span class=\"mem-fact\"><em>" + (zh ? "线程" : "threads") + "</em><b>" + esc(String(proc.threads || 0)) + "</b></span></div></div>");
    }
    if (mCells.length) mh.push("<div class=\"mem-grid\">" + mCells.join("") + "</div>");
    var loads = d.host && d.host.loadavg || [];
    if (loads.length) {
      var lnames = ["1m", "5m", "15m"];
      mh.push("<div class=\"mem-card\" style=\"--mc:var(--c3)\"><div class=\"mem-head\"><span class=\"mem-label\"><i></i>" + (zh ? "负载" : "Load") + "</span><span class=\"mem-note\">" + (zh ? "1 / 5 / 15 分钟" : "1 / 5 / 15 min") + "</span></div><div class=\"mem-load\">" + loads.map(function (x, i) { return "<span class=\"mem-load-v\"><em>" + (lnames[i] || (i + 1) + "m") + "</em><b>" + fmt(x, 2) + "</b></span>"; }).join("") + "</div></div>");
    }
    $("memBox").innerHTML = mh.join("");
    // startup box
    var su = log.startup || {};
    var sh = [];
    var sTop = [];
    if (su.loadedSeconds !== undefined) {
      sTop.push("<div class=\"mem-card\" style=\"--mc:var(--c1)\"><div class=\"mem-head\"><span class=\"mem-label\"><i></i>加载耗时</span></div><div class=\"mem-main small\"><b>" + fmt(su.loadedSeconds, 1) + "</b><span>s</span></div></div>");
    }
    if (su.kvPositions !== undefined) {
      sTop.push("<div class=\"mem-card\" style=\"--mc:var(--c5)\"><div class=\"mem-head\"><span class=\"mem-label\"><i></i>KV 缓存</span></div><div class=\"startup-chips\"><span class=\"startup-chip\">" + Number(su.kvPositions).toLocaleString() + " 位置</span><span class=\"startup-chip\">" + esc(String(su.kvBits)) + " bit</span><span class=\"startup-chip\">batch " + esc(String(su.batchMax)) + "</span></div></div>");
    }
    if (sTop.length) sh.push("<div class=\"startup-grid\">" + sTop.join("") + "</div>");
    if (su.expertsVram !== undefined) {
      var lock = su.ramLocked ? "<span class=\"mem-pct\">已锁定</span>" : "<span class=\"mem-pct\" style=\"--mc:var(--red)\">未锁定</span>";
      sh.push("<div class=\"mem-card\" style=\"--mc:" + (su.ramLocked ? "var(--c3)" : "var(--red)") + "\"><div class=\"mem-head\"><span class=\"mem-label\"><i></i>专家分布</span>" + lock + "</div><div class=\"startup-desc\"><b>" + esc(String(su.expertsVram)) + "</b> 个在 VRAM · 内存槽位 <b>" + esc(String(su.expertsRamSlots)) + "</b> 个</div></div>");
    }
    var sMeters = [];
    if (su.vramUsedGb !== undefined) {
      var vUsed = Number(su.vramUsedGb), vTot = Number(su.vramBudgetGb) || 0;
      var vPct = Math.max(0, Math.min(100, vTot > 0 ? vUsed / vTot * 100 : 0));
      var vTone = vPct >= 90 ? "var(--red)" : (vPct >= 75 ? "var(--amber)" : "var(--c2)");
      sMeters.push("<div class=\"mem-card\" style=\"--mc:" + vTone + "\"><div class=\"mem-head\"><span class=\"mem-label\"><i></i>VRAM 预算</span><span class=\"mem-pct\">" + Math.round(vPct) + "%</span></div><div class=\"mem-main small\"><b>" + fmt(vUsed, 2) + "</b><span>/ " + fmt(vTot, 2) + " GiB</span></div><div class=\"mem-bar\"><i style=\"width:" + vPct.toFixed(1) + "%\"></i></div></div>");
    }
    if (su.drive) {
      var dm = String(su.drive).match(/^([\d.]+) GB read from the model's file of ([\d.]+) GB in ([\d.]+) s of reading: ([\d.]+) GB\/s/);
      var dRead = dm ? Number(dm[1]) : null, dTotal = dm ? Number(dm[2]) : null, dSec = dm ? Number(dm[3]) : null, dSpeed = dm ? Number(dm[4]) : null;
      var dPct = dm && dTotal ? Math.max(0, Math.min(100, dRead / dTotal * 100)) : 0;
      var driveHtml = "<div class=\"mem-card\" style=\"--mc:var(--c4)\"><div class=\"mem-head\"><span class=\"mem-label\"><i></i>首次读取</span>" + (dm ? "<span class=\"mem-pct\">" + dSpeed.toFixed(2) + " GB/s</span>" : "") + "</div>";
      if (dm) {
        driveHtml += "<div class=\"mem-main small\"><b>" + fmt(dRead, 2) + "</b><span>/ " + fmt(dTotal, 2) + " GB</span></div><div class=\"mem-bar\"><i style=\"width:" + dPct.toFixed(1) + "%\"></i></div><div class=\"mem-sub\"><span>耗时 <b>" + fmt(dSec, 2) + " s</b></span><span>模型文件 <b>" + fmt(dTotal, 2) + " GB</b></span></div>";
      } else {
        driveHtml += "<div class=\"startup-desc\">" + esc(String(su.drive)) + "</div>";
      }
      driveHtml += "</div>";
      sMeters.push(driveHtml);
    }
    if (sMeters.length) sh.push("<div class=\"startup-grid\">" + sMeters.join("") + "</div>");
    var sLines = [];
    if (log.serving) {
      sLines.push("<div class=\"startup-line\"><span class=\"startup-k\">服务配置</span><span class=\"startup-chips\"><span class=\"startup-chip\">" + esc(log.serving.model) + "</span><span class=\"startup-chip\">ctx " + esc(String(log.serving.context)) + "</span></span></div>");
    }
    var downloads = d.keyhole && d.keyhole.downloads || [];
    if (downloads.length) {
      sLines.push("<div class=\"startup-line\"><span class=\"startup-k\">下载中</span><span class=\"startup-chips\">" + downloads.map(function (x) { return "<span class=\"startup-chip\">" + esc(x.name) + " " + gb(x.bytes_done) + "/" + gb(x.bytes_total) + " GiB</span>"; }).join("") + "</span></div>");
    }
    var logFilePath = (d.config && d.config.logFile) || "";
    sLines.push("<div class=\"startup-line\"><span class=\"startup-k\">日志文件</span><code class=\"startup-path\" title=\"" + esc(logFilePath) + "\">" + esc(logFilePath) + "</code></div>");
    sh.push("<div class=\"startup-lines\">" + sLines.join("") + "</div>");
    $("startupBox").innerHTML = sh.join("");
  }
  var logToggle = $("logToggle");
  if (logToggle) logToggle.onclick = function () {
    var box = $("logBox");
    if (!box) return;
    var open = box.hidden;
    box.hidden = !open;
    logToggle.setAttribute("aria-expanded", open ? "true" : "false");
  };
  function refreshLog() {
    return fetch("api/log?lines=30", { cache: "no-store" }).then(function (r) { return r.ok ? r.text() : ""; }).then(function (t) {
      var box = $("logTail");
      if (!box || !t) return;
      var lines = t.split(/\r?\n/).filter(function (x) { return x.trim().length; }).slice(-30);
      box.innerHTML = lines.length ? lines.map(function (line) {
        var cls = "log-line";
        if (/not parked|differs from the context|went away|not locked|WARNING/i.test(line)) cls += " warn";
        else if (/refused|error|failed/i.test(line)) cls += " err";
        else if (/^\s*(?:now\s+)?chatcmpl-\S+:\s+\d+ prompt tokens,/.test(line)) cls += " sum";
        return "<span class=\"" + cls + "\">" + esc(line) + "</span>";
      }).join("") : "<span class=\"log-line dim\">暂无日志</span>";
    }).catch(function () {});
  }
  function refreshTrace() {
    fetch("api/trace", { cache: "no-store" }).then(function (r) {
      return r.ok ? r.json() : null;
    }).then(function (j) {
      var next = j && Array.isArray(j.routes) ? j : null;
      var a = JSON.stringify(traceCache && traceCache.routes) + "|" + JSON.stringify(traceCache && traceCache.history);
      var b = JSON.stringify(next && next.routes) + "|" + JSON.stringify(next && next.history);
      traceCache = next;
      if (a !== b && lastData && !paused) render(lastData);
    }).catch(function (e) {
      var c = $("ctxCard");
      if (c) c.setAttribute("data-trace-err", String((e && e.message) || e).slice(0, 120));
    });
  }
  function refresh() {
    if (paused) return;
    refreshTrace();
    fetch("api/status", { cache: "no-store" }).then(function (r) { return r.json(); }).then(function (d) {
      render(d);
      tick++;
      if (tick === 1 || tick % 4 === 0) refreshLog();
    }).catch(function (err) {
      $("state").textContent = "插件服务不可达";
      $("state").className = "pill offline";
      $("subtitle").textContent = String(err && err.message || err);
    });
  }
  window.addEventListener("resize", function () {
    if (!lastData) return;
    try { render(lastData); } catch (e) {}
  });
  setInterval(refresh, 1500);
  refresh();
})();
