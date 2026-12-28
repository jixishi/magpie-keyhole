// Magpie page launcher: navigate the sandboxed page frame to the plugin's local service.
(async () => {
  var staticRefresh = document.getElementById("magpie-static-service-refresh");
  if (staticRefresh) {
    try { window.stop(); } catch (e) {}
    staticRefresh.remove();
  }
  var said = document.getElementById("said");
  var port = 3491;
  var theme = null;
  var tokens = null;
  var service = "";
  try {
    var t = await window.magpie?.ready;
    if (t) {
      if (typeof t.dark === "boolean") theme = t.dark ? "dark" : "light";
      if (t.tokens && typeof t.tokens === "object") tokens = t.tokens;
    }
  } catch (e) {}
  try {
    var s = window.magpie?.service;
    if (typeof s === "string" && /^https?:\/\//.test(s)) service = s;
  } catch (e) {}
  try {
    var o = await window.magpie?.options?.get?.();
    if (o && Number.isFinite(Number(o.port)) && Number(o.port) > 0) port = Number(o.port);
  } catch (e) {}
  var target = service || ("http://127.0.0.1:" + port + "/");
  var url = new URL(target, location.href);
  url.searchParams.set("uiOrigin", url.origin);
  if (theme) url.searchParams.set("theme", theme);
  if (tokens) {
    try {
      var slim = {};
      for (var k in tokens) {
        var v = tokens[k];
        if (v !== null && v !== undefined && String(v).trim()) slim[k] = String(v).trim();
      }
      if (Object.keys(slim).length) url.searchParams.set("tokens", btoa(unescape(encodeURIComponent(JSON.stringify(slim)))));
    } catch (e) {}
  }
  try {
    var lang = await window.magpie?.ready;
    if (lang && lang.lang) url.searchParams.set("lang", lang.lang);
  } catch (e) {}
  if (service) {
    location.replace(url.href);
  } else {
    // Desktop host may still be starting the service: retry navigation briefly.
    var delays = [800, 1600, 3200];
    var connect = function (attempt) {
      location.replace(url.href);
      if (attempt < delays.length) setTimeout(function () { connect(attempt + 1); }, delays[attempt]);
      else setTimeout(function () {
        if (said) said.textContent = "本地 Keyhole 监控服务没有在运行（127.0.0.1:" + port + "）";
        var fb = document.getElementById("fallback");
        if (fb) fb.hidden = false;
        var field = document.getElementById("service-url");
        if (field) field.value = url.href;
        var btn = document.getElementById("copy-service-url");
        if (btn) btn.onclick = function () { try { navigator.clipboard.writeText(url.href); } catch (e) {} };
      }, 3500);
    };
    connect(0);
  }
})().catch(function (err) {
  var said = document.getElementById("said");
  if (said) said.textContent = "连接失败：" + String(err && err.message || err);
});
