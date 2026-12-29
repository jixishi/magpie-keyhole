// magpie-keyhole server: read-only telemetry for the Keyhole inference engine.
import { createServer } from "node:http";
import { execFile, spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import os from "node:os";
import { existsSync, statSync, readFileSync, readdirSync, openSync, readSync, closeSync, renameSync, writeFileSync, mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PAGE_DIR = path.join(HERE, "..", "page");
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
};

const DEFAULTS = {
  keyholeDir: "~/llm/engines/keyhole/0.1.30",
  binaryPath: "~/llm/engines/keyhole/0.1.30/keyhole-cli",
  modelPath: "~/llm/models/qwen4-35b-a3b/abliterated/Qwen4-35B-A3B-UD-IQ4_XS-00001-of-00002.gguf",
  officialModelPath: "~/llm/models/qwen4-35b-a3b/official/Qwen4-35B-A3B-UD-IQ4_XS-00001-of-00002.gguf",
  logFile: "~/llm/data/keyhole/serve.log",
  ctx: 262144,
  ramGb: "auto",
  parkConversations: 2,
  parkGb: "auto",
  abliteratedModelName: "qwen4-35b-abliterated",
  officialModelName: "qwen4-35b-official",
};

// Cross-platform user path: expands ~, $VAR / ${VAR} / %VAR%, keeps bare command
// names for PATH lookup, and resolves relative paths against base.
function expandUserPath(p, base) {
  let s = String(p == null ? "" : p).trim();
  if (!s) return "";
  if (s === "~") s = os.homedir();
  else if (/^~[\\/]/.test(s)) s = path.join(os.homedir(), s.slice(2));
  s = s.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (m, a, b) => process.env[a || b] || m);
  s = s.replace(/%([A-Za-z_][A-Za-z0-9_]*)%/g, (m, a) => process.env[a] || m);
  if (!path.isAbsolute(s)) {
    if (/[\\/]/.test(s)) s = path.resolve(base || os.homedir(), s);
    else return s;
  }
  return path.normalize(s);
}
function keyholeDataDir() {
  if (process.platform === "win32") {
    const base = process.env.LOCALAPPDATA || path.join(os.homedir(), ".local", "share");
    return path.join(base, "Keyhole");
  }
  const xdg = process.env.XDG_DATA_HOME || "";
  const base = path.isAbsolute(xdg) ? xdg : path.join(os.homedir(), ".local", "share");
  return path.join(base, "Keyhole");
}
const GIB = 1024 ** 3;
const MIN_RAM_GB = 8;

/** The most RAM Keyhole may lock for experts on this PC: all but 4 GB of physical memory (at least 8 GB). */
export function ramMostGb(totalBytes = os.totalmem()) {
  return Math.max(MIN_RAM_GB, Math.floor(totalBytes / GIB) - 4);
}
/** "auto" for ramGb: half of physical memory, clamped to [8 GB, what this PC can lock]. 32 GB -> ~16, 64 GB -> ~31. */
export function autoRamGb(totalBytes = os.totalmem()) {
  const half = Math.round(totalBytes / GIB / 2);
  return Math.max(MIN_RAM_GB, Math.min(ramMostGb(totalBytes), half));
}
/** "auto" for parkGb: about a third of physical memory, clamped to [8, 64] GB. */
export function autoParkGb(totalBytes = os.totalmem()) {
  const third = Math.round(totalBytes / GIB / 3);
  return Math.max(8, Math.min(64, third));
}
/** A context size: an integer number of tokens, or a string such as "262144", "256k" or "64K". */
export function parseCtx(value, fallback = DEFAULTS.ctx) {
  if (value == null || value === "") return fallback;
  const m = String(value).trim().match(/^(\d+(?:\.\d+)?)\s*([kKmM])?$/);
  if (!m) return fallback;
  const n = Math.round(Number(m[1]) * (m[2] ? (m[2].toLowerCase() === "m" ? 1024 * 1024 : 1024) : 1));
  return Number.isFinite(n) && n >= 4096 && n <= 1048576 ? n : fallback;
}
/** Extra CLI arguments: an array, or a shell-like string ("--flag value 'two words'"). */
export function parseExtraArgs(value) {
  if (Array.isArray(value)) return value.map((x) => String(x)).filter(Boolean);
  const s = String(value == null ? "" : value).trim();
  if (!s) return [];
  const out = [];
  let cur = "", quote = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (ch === quote) quote = "";
      else if (ch === "\\" && quote === '"' && i + 1 < s.length) cur += s[++i];
      else cur += ch;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (/\s/.test(ch)) { if (cur) { out.push(cur); cur = ""; } }
    else if (ch === "\\" && i + 1 < s.length) cur += s[++i];
    else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}
/** Environment variables handed to the engine; keys must be valid names, values are stringified. */
export function parseEnv(value) {
  const out = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [k, v] of Object.entries(value)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) || v == null) continue;
    out[k] = String(v);
  }
  return out;
}
/** One environment pair as systemd's Environment= takes it. */
function systemdEnv(name, value) {
  const s = String(value);
  if (/^[A-Za-z0-9_.,:\/@%+=-]*$/.test(s)) return name + "=" + s;
  return name + '="' + s.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

function cfg(options) {
  const o = options || {};
  const home = os.homedir();
  const totalBytes = os.totalmem();
  const keyholeDir = expandUserPath(o.keyholeDir || process.env.KEYHOLE_DIR || DEFAULTS.keyholeDir, home) || home;
  let binaryPath = expandUserPath(o.binaryPath || process.env.KEYHOLE_BIN || DEFAULTS.binaryPath, keyholeDir);
  if (!binaryPath) {
    const names = process.platform === "win32" ? ["keyhole-cli.cmd", "keyhole-cli.exe", "keyhole-cli"] : ["keyhole-cli"];
    const found = names.map((n) => path.join(keyholeDir, n)).find((p) => existsSync(p));
    binaryPath = found || path.join(keyholeDir, names[0]);
  } else if (path.isAbsolute(binaryPath) && !existsSync(binaryPath) && process.platform === "win32") {
    for (const ext of [".cmd", ".exe"]) if (existsSync(binaryPath + ext)) { binaryPath += ext; break; }
  }
  const logFile = expandUserPath(o.logFile || process.env.KEYHOLE_LOG || DEFAULTS.logFile, home);
  const energyFile = expandUserPath(o.energyFile || process.env.KEYHOLE_ENERGY_FILE || path.join(path.dirname(logFile), "electricity.json"), home);
  const settingsFile = expandUserPath(o.settingsFile || process.env.KEYHOLE_SETTINGS || path.join(keyholeDataDir(), "settings.json"), home);
  const modelPath = expandUserPath(o.modelPath || process.env.KEYHOLE_MODEL || DEFAULTS.modelPath, home);
  const officialModelPath = expandUserPath(o.officialModelPath || process.env.KEYHOLE_MODEL_OFFICIAL || DEFAULTS.officialModelPath, home);
  const price = Number(o.electricityPrice || process.env.ELECTRICITY_PRICE);
  const limit = Number(o.recentLimit);

  // Context tokens (--ctx): a number or "256k".
  const ctx = parseCtx(o.ctx ?? process.env.KEYHOLE_CTX);
  // Experts' RAM (--ram-gb): a number, or "auto" (half of this PC's RAM, within what Keyhole can lock).
  const ramSetting = o.ramGb ?? process.env.KEYHOLE_RAM_GB;
  const ramAuto = ramSetting == null || String(ramSetting).trim() === "" || String(ramSetting).trim().toLowerCase() === "auto";
  const ramNum = Number(ramSetting);
  const ramAutoValue = ramAuto || !Number.isFinite(ramNum) || ramNum <= 0;
  const ramGb = ramAutoValue ? autoRamGb(totalBytes) : Math.max(MIN_RAM_GB, Math.min(ramMostGb(totalBytes), Math.round(ramNum)));
  // Parked conversations in RAM (KEYHOLE_PARK / KEYHOLE_PARK_GB).
  const parkNumRaw = Number(o.parkConversations ?? process.env.KEYHOLE_PARK ?? DEFAULTS.parkConversations);
  const parkConversations = Number.isFinite(parkNumRaw) ? Math.max(0, Math.min(16, Math.floor(parkNumRaw))) : DEFAULTS.parkConversations;
  const parkSetting = o.parkGb ?? process.env.KEYHOLE_PARK_GB;
  const parkAuto = parkSetting == null || String(parkSetting).trim() === "" || String(parkSetting).trim().toLowerCase() === "auto";
  const parkNum = Number(parkSetting);
  const parkAutoValue = parkAuto || !Number.isFinite(parkNum) || parkNum <= 0;
  const parkGb = parkAutoValue ? autoParkGb(totalBytes) : Math.max(1, Math.min(256, Math.round(parkNum)));
  const env = Object.assign({ KEYHOLE_PARK: String(parkConversations), KEYHOLE_PARK_GB: String(parkGb) }, parseEnv(o.env));
  const extraArgs = parseExtraArgs(o.extraArgs);
  const modelNames = {
    abliterated: String(o.abliteratedModelName || DEFAULTS.abliteratedModelName).trim() || DEFAULTS.abliteratedModelName,
    official: String(o.officialModelName || DEFAULTS.officialModelName).trim() || DEFAULTS.officialModelName,
  };
  return {
    port: Number(o.port) > 0 ? Number(o.port) : 3491,
    keyholeDir,
    binaryPath,
    modelPath,
    officialModelPath,
    logFile,
    energyFile,
    settingsFile,
    enginePort: Number(o.enginePort) > 0 ? Number(o.enginePort) : 8080,
    ctx,
    ramGb,
    ramGbSetting: ramAutoValue ? "auto" : String(ramGb),
    parkConversations,
    parkGb,
    parkGbSetting: parkAutoValue ? "auto" : String(parkGb),
    env,
    extraArgs,
    modelNames,
    electricityPrice: price > 0 ? price : 0.88,
    recentLimit: limit > 0 ? Math.min(500, Math.floor(limit)) : 50,
    gpuName: String(o.gpuName || ""),
  };
}

const MODELS = {
  abliterated: { id: "abliterated", label: "无审查", labelEn: "Uncensored", modelName: "qwen4-35b-abliterated", ctx: 262144 },
  official: { id: "official", label: "原版", labelEn: "Official", modelName: "qwen4-35b-official", ctx: 262144 },
};
/** The two model profiles with the model names and context this install is configured for. */
function modelProfiles(c) {
  return Object.fromEntries(Object.values(MODELS).map((m) => [m.id, Object.assign({}, m, {
    modelName: (c.modelNames && c.modelNames[m.id]) || m.modelName,
    ctx: c.ctx || m.ctx,
  })]));
}
/** The keyhole-cli arguments and environment for a start of `prof`, shared by both launch paths. */
export function serveSpec(c, prof) {
  return {
    args: ["serve", prof.modelName, "--ctx", String(c.ctx), "--ram-gb", String(c.ramGb), "--port", String(c.enginePort), "--json", ...(c.extraArgs || [])],
    env: Object.assign({}, c.env || {}),
  };
}
const TOKEN = randomBytes(32).toString("hex");
const switchState = { busy: false, target: "", phase: "idle", message: "", error: "", startedAt: 0 };

function execP(cmd, args, opts) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, Object.assign({ timeout: 3000, maxBuffer: 8 * 1024 * 1024 }, opts || {}), (err, stdout) => {
      if (err) reject(err); else resolve(String(stdout || ""));
    });
  });
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function shellQuote(s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; }
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on("data", (c) => { size += c.length; if (size > limit) { reject(new Error("body too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); } catch { resolve({}); } });
    req.on("error", reject);
  });
}
async function portClosed(c) {
  try { await fetch("http://127.0.0.1:" + c.enginePort + "/health", { signal: AbortSignal.timeout(500) }); return false; } catch { return true; }
}
function keyholePidFile(c) { return path.join(path.dirname(c.logFile), "keyhole.pid"); }
async function stopKeyhole(c) {
  if (process.platform === "linux") {
    try { await execP("systemctl", ["stop", "keyhole.service"], { timeout: 30000 }); } catch {}
  }
  if (await portClosed(c)) return;
  try {
    const pf = keyholePidFile(c);
    if (existsSync(pf)) {
      const pid = Number(readFileSync(pf, "utf8").trim());
      if (pid > 0) { try { process.kill(pid, "SIGTERM"); } catch {} }
    }
  } catch {}
  for (let i = 0; i < 30; i++) { if (await portClosed(c)) return; await sleep(500); }
  throw new Error("停止 Keyhole 服务超时");
}
function inferCompanionFiles(modelPath, existing) {
  const dir = path.dirname(modelPath);
  const base = path.basename(modelPath);
  let ple = "";
  const split = base.match(/^(.*)-00001-of-(\d{5})\.gguf$/i);
  if (split) {
    const cand = path.join(dir, split[1] + "-00002-of-" + split[2] + ".gguf");
    if (existsSync(cand)) ple = cand;
  }
  let vision = existing && existing.vision && existsSync(existing.vision) ? existing.vision : "";
  if (!vision || (existing && existing.model && path.dirname(existing.model) !== dir)) {
    try {
      const mf = readdirSync(dir).find((n) => /^mmproj.*\.gguf$/i.test(n));
      if (mf) vision = path.join(dir, mf);
      else if (existing && existing.model && path.dirname(existing.model) !== dir) vision = "";
    } catch {}
  }
  return { ple, vision };
}
function ensureModelEntry(c, prof) {
  const modelPath = prof.id === "official" ? c.officialModelPath : c.modelPath;
  if (!modelPath) return;
  if (!existsSync(modelPath)) throw new Error("模型文件不存在：" + modelPath);
  let settings = { v: 2, own: [] };
  try {
    const parsed = JSON.parse(readFileSync(c.settingsFile, "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) settings = parsed;
  } catch {}
  if (!Array.isArray(settings.own)) settings.own = [];
  let entry = settings.own.find((p) => p && (p.name === prof.modelName || p.id === "magpie-" + prof.id));
  const companions = inferCompanionFiles(modelPath, entry);
  let changed = false;
  if (!entry) {
    let id = "magpie-" + prof.id;
    let n = 1;
    while (settings.own.some((p) => p && p.id === id)) id = "magpie-" + prof.id + "-" + (++n);
    entry = { id, name: prof.modelName, model: modelPath, ple: companions.ple, mtp: "default", vision: companions.vision, family: "" };
    settings.own.push(entry);
    changed = true;
  } else {
    if (entry.name !== prof.modelName) { entry.name = prof.modelName; changed = true; }
    if (entry.model !== modelPath) { entry.model = modelPath; changed = true; }
    if ((entry.ple || "") !== companions.ple) { entry.ple = companions.ple; changed = true; }
    if ((entry.vision || "") !== companions.vision) { entry.vision = companions.vision; changed = true; }
    if (!entry.mtp) { entry.mtp = "default"; changed = true; }
  }
  if (!changed) return;
  if (settings.v == null) settings.v = 2;
  try {
    mkdirSync(path.dirname(c.settingsFile), { recursive: true });
    const tmp = c.settingsFile + ".magpie.tmp";
    writeFileSync(tmp, JSON.stringify(settings, null, 1));
    renameSync(tmp, c.settingsFile);
  } catch (err) {
    throw new Error("写入 Keyhole 模型配置失败：" + ((err && err.message) || err));
  }
}
function startKeyholeDetached(c, prof) {
  const fd = openSync(c.logFile, "a");
  try {
    const spec = serveSpec(c, prof);
    const child = spawn(c.binaryPath, spec.args, {
      cwd: c.keyholeDir || undefined,
      detached: true,
      stdio: ["ignore", fd, fd],
      env: Object.assign({}, process.env, { HOME: os.homedir() }, spec.env),
      shell: process.platform === "win32",
    });
    child.unref();
    try { writeFileSync(keyholePidFile(c), String(child.pid)); } catch {}
  } finally {
    try { closeSync(fd); } catch {}
  }
}
async function startKeyhole(c, prof) {
  ensureModelEntry(c, prof);
  try { mkdirSync(path.dirname(c.logFile), { recursive: true }); } catch {}
  try { if (existsSync(c.logFile)) renameSync(c.logFile, c.logFile + ".prev"); } catch {}
  try { writeFileSync(c.logFile, ""); } catch {}
  const home = os.homedir();
  const xdgData = process.env.XDG_DATA_HOME || path.join(home, ".local", "share");
  const spec = serveSpec(c, prof);
  const cmd = "exec " + shellQuote(c.binaryPath) + " " + spec.args.map(shellQuote).join(" ") + " >> " + shellQuote(c.logFile) + " 2>&1";
  if (process.platform === "linux") {
    let user = "";
    try { user = os.userInfo().username; } catch { user = process.env.USER || ""; }
    let group = user;
    try { group = (await execP("id", ["-gn"], { timeout: 1500 })).trim() || user; } catch {}
    try { await execP("systemctl", ["reset-failed", "keyhole.service"], { timeout: 5000 }); } catch {}
    const envProps = Object.entries(spec.env)
      .filter(([k]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k))
      .flatMap(([k, v]) => ["-p", "Environment=" + systemdEnv(k, v)]);
    const args = [
      "--system", "--collect", "--unit=keyhole",
      "-p", "User=" + user, "-p", "Group=" + group, "-p", "LimitMEMLOCK=infinity",
      "-p", "WorkingDirectory=" + c.keyholeDir,
      "-p", "Environment=HOME=" + home, "-p", "Environment=XDG_DATA_HOME=" + xdgData,
      ...envProps,
      "-p", "Restart=on-failure", "-p", "RestartSec=3",
      "/bin/sh", "-c", cmd,
    ];
    try {
      await execP("systemd-run", args, { timeout: 15000, cwd: c.keyholeDir });
      return;
    } catch (err) {
      if (!err || err.code !== "ENOENT") throw err;
    }
  }
  startKeyholeDetached(c, prof);
}
async function waitKeyholeReady(c, prof, timeoutMs) {
  const base = "http://127.0.0.1:" + c.enginePort;
  const deadline = Date.now() + (timeoutMs || 180000);
  while (Date.now() < deadline) {
    try {
      const h = await fetchJson(base + "/health");
      if (h.ok && h.body && (h.body.status === "ok" || h.body.status === "ready")) {
        const m = await fetchJson(base + "/v1/models");
        const served = m.ok && m.body && Array.isArray(m.body.data) ? m.body.data[0] : null;
        if (served && served.owned_by === "keyhole" && served.id === prof.modelName) return;
      }
    } catch {}
    await sleep(1000);
  }
  throw new Error("等待 " + prof.label + " 模型加载超时");
}
async function runSwitch(c, targetId) {
  const prof = modelProfiles(c)[targetId];
  switchState.busy = true; switchState.target = targetId; switchState.phase = "stopping";
  switchState.message = "正在停止当前模型…"; switchState.error = ""; switchState.startedAt = Date.now();
  try {
    await stopKeyhole(c);
    switchState.phase = "starting"; switchState.message = "正在启动" + prof.label + "模型…";
    await startKeyhole(c, prof);
    switchState.phase = "loading"; switchState.message = prof.label + "模型加载中（约 30 秒）…";
    await waitKeyholeReady(c, prof, 180000);
    switchState.busy = false; switchState.phase = "done"; switchState.message = "已切换到" + prof.label;
    cache.statusAt = 0; cache.apiAt = 0; memo.seen.clear();
  } catch (err) {
    switchState.busy = false; switchState.phase = "error";
    switchState.error = String((err && err.message) || err); switchState.message = "切换失败";
    cache.statusAt = 0; cache.apiAt = 0;
  }
}

function tailText(file, maxBytes) {
  try {
    const st = statSync(file);
    if (!st.isFile()) return "";
    const start = Math.max(0, st.size - maxBytes);
    const len = st.size - start;
    const buf = Buffer.alloc(len);
    const fd = openSync(file, "r");
    try { readSync(fd, buf, 0, len, start); } finally { closeSync(fd); }
    return buf.toString("utf8");
  } catch { return ""; }
}

function readSmall(file, maxBytes) {
  try {
    const len = maxBytes || 4096;
    const buf = Buffer.alloc(len);
    const fd = openSync(file, "r");
    let n = 0;
    try { n = readSync(fd, buf, 0, len, 0); } finally { closeSync(fd); }
    return buf.toString("utf8", 0, n).replace(/\0/g, "").trim();
  } catch { return ""; }
}

function num(v, fallback) { const n = Number(v); return Number.isFinite(n) ? n : (fallback === undefined ? null : fallback); }

// ---------- host metrics ----------
function readMem() {
  try {
    const text = readFileSync("/proc/meminfo", "utf8");
    const map = {};
    for (const line of text.split("\n")) {
      const m = line.match(/^([A-Za-z0-9_()]+):\s+(\d+)/);
      if (m) map[m[1]] = Number(m[2]) * 1024;
    }
    return {
      totalBytes: map.MemTotal || 0,
      availableBytes: map.MemAvailable || 0,
      freeBytes: map.MemFree || 0,
      usedBytes: (map.MemTotal || 0) - (map.MemAvailable || 0),
      swapTotalBytes: map.SwapTotal || 0,
      swapFreeBytes: map.SwapFree || 0,
      swapUsedBytes: (map.SwapTotal || 0) - (map.SwapFree || 0),
      cachedBytes: (map.Cached || 0) + (map.Buffers || 0),
    };
  } catch { return null; }
}

function readGpu() {
  const out = { name: "", busyPercent: null, vramUsedBytes: null, vramTotalBytes: null, tempC: null, powerW: null, fanRpm: null, sclkMHz: null };
  try {
    const cards = readdirSync("/sys/class/drm").filter((n) => /^card\d+$/.test(n));
    for (const card of cards) {
      const dev = "/sys/class/drm/" + card + "/device";
      const total = num(readSmall(dev + "/mem_info_vram_total"));
      if (!total) continue;
      out.vramTotalBytes = total;
      out.vramUsedBytes = num(readSmall(dev + "/mem_info_vram_used"));
      out.busyPercent = num(readSmall(dev + "/gpu_busy_percent"));
      try {
        const hw = readdirSync(dev + "/hwmon").find((n) => n.indexOf("hwmon") === 0);
        if (hw) {
          const hdir = dev + "/hwmon/" + hw;
          const temp = num(readSmall(hdir + "/temp1_input"));
          if (temp) out.tempC = temp / 1000;
          const power = num(readSmall(hdir + "/power1_average")) || num(readSmall(hdir + "/power1_input"));
          if (power) out.powerW = power / 1000000;
          const fan = num(readSmall(hdir + "/fan1_input"));
          if (fan) out.fanRpm = fan;
          const sclk = num(readSmall(hdir + "/freq1_input"));
          if (sclk) out.sclkMHz = sclk / 1000000;
        }
      } catch {}
      break;
    }
  } catch {}
  return out;
}

function readEngineProc() {
  try {
    for (const name of readdirSync("/proc")) {
      if (!/^\d+$/.test(name)) continue;
      let cmd = "";
      try { cmd = readFileSync("/proc/" + name + "/cmdline", "utf8").replace(/\0/g, " "); } catch { continue; }
      if (cmd.indexOf("keyhole-engine") < 0 || cmd.indexOf(" serve") < 0) continue;
      const st = readFileSync("/proc/" + name + "/status", "utf8");
      const grab = (k) => { const m = st.match(new RegExp("^" + k + ":\\s+(\\d+)", "m")); return m ? Number(m[1]) * 1024 : null; };
      return { pid: Number(name), rssBytes: grab("VmRSS"), swapBytes: grab("VmSwap"), threads: Number((st.match(/^Threads:\s+(\d+)/m) || [])[1] || 0), cmd: cmd.trim() };
    }
  } catch {}
  return null;
}

// ---------- electricity estimate (GPU power, kWh, persisted) ----------
const energy = { file: "", startedAt: Date.now(), lastAt: 0, lastW: null, totalKwh: 0, sessionKwh: 0, day: "", dayKwh: 0, samples: [], lastSaveAt: 0 };
function localDay(ms) {
  const d = new Date(ms);
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
function initEnergy(c) {
  energy.file = c.energyFile || "";
  energy.startedAt = Date.now();
  energy.lastAt = 0;
  energy.lastW = null;
  energy.samples = [];
  energy.sessionKwh = 0;
  energy.totalKwh = 0;
  energy.dayKwh = 0;
  energy.day = localDay(Date.now());
  energy.lastSaveAt = 0;
  if (!energy.file) return;
  try {
    const j = JSON.parse(readFileSync(energy.file, "utf8"));
    if (j && typeof j === "object") {
      energy.totalKwh = Math.max(0, Number(j.totalKwh) || 0);
      if (typeof j.day === "string" && j.day) energy.day = j.day;
      energy.dayKwh = Math.max(0, Number(j.dayKwh) || 0);
    }
  } catch {}
  const today = localDay(Date.now());
  if (energy.day !== today) { energy.day = today; energy.dayKwh = 0; }
}
function saveEnergy(force) {
  if (!energy.file) return;
  const now = Date.now();
  if (!force && now - energy.lastSaveAt < 12000) return;
  energy.lastSaveAt = now;
  try {
    mkdirSync(path.dirname(energy.file), { recursive: true });
    const tmp = energy.file + ".tmp";
    writeFileSync(tmp, JSON.stringify({
      v: 1,
      updatedAt: new Date(now).toISOString(),
      totalKwh: energy.totalKwh,
      day: energy.day,
      dayKwh: energy.dayKwh,
    }, null, 2));
    renameSync(tmp, energy.file);
  } catch {}
}
function energyTick(powerW) {
  const now = Date.now();
  const day = localDay(now);
  let dayChanged = false;
  if (energy.day !== day) { energy.day = day; energy.dayKwh = 0; dayChanged = true; }
  const w = num(powerW);
  if (w === null || !(w >= 0)) return;
  if (energy.lastAt && energy.lastW !== null) {
    const dt = Math.min(120000, Math.max(0, now - energy.lastAt));
    if (dt > 0) {
      const kwh = ((energy.lastW + w) / 2) * (dt / 3600000) / 1000;
      energy.totalKwh += kwh;
      energy.sessionKwh += kwh;
      energy.dayKwh += kwh;
    }
  }
  energy.lastW = w;
  energy.lastAt = now;
  energy.samples.push({ t: now, w: w });
  if (energy.samples.length > 900) energy.samples.splice(0, energy.samples.length - 900);
  saveEnergy(dayChanged);
}
function avgPowerBetween(startMs, endMs, fallbackW) {
  const a = Math.max(startMs, energy.startedAt);
  const b = Math.min(endMs, Date.now());
  const ss = energy.samples.filter((s) => s.t >= a && s.t <= b);
  if (ss.length) return ss.reduce((sum, s) => sum + s.w, 0) / ss.length;
  if (b - a <= 5000 && energy.samples.length) {
    const near = energy.samples.filter((s) => s.t >= a - 5000 && s.t <= b + 5000);
    if (near.length) return near.reduce((sum, s) => sum + s.w, 0) / near.length;
  }
  return num(fallbackW);
}
function annotateRequestEnergy(r, price, now) {
  if (!r) return;
  const duration = (num(r.prefillSec) || 0) + (num(r.decodeSec) || 0);
  if (!(duration > 0)) return;
  const end = num(r.time) || now;
  if (end < energy.startedAt - 5000) return;
  const avgW = avgPowerBetween(end - duration * 1000, end, energy.lastW);
  if (avgW === null || avgW === undefined) return;
  const kwh = avgW * duration / 3600 / 1000;
  r.avgPowerW = avgW;
  r.energyKwh = kwh;
  r.energyCost = kwh * price;
}
function energySnapshot(price, currentW) {
  const w = num(currentW);
  return {
    price: price,
    currentW: w,
    perHourCost: w === null ? null : w / 1000 * price,
    totalKwh: energy.totalKwh,
    totalCost: energy.totalKwh * price,
    sessionKwh: energy.sessionKwh,
    sessionCost: energy.sessionKwh * price,
    todayKwh: energy.dayKwh,
    todayCost: energy.dayKwh * price,
    since: energy.startedAt,
    persisted: !!energy.file,
  };
}
let energyTimer = null;

// ---------- Keyhole status / API ----------
const cache = { statusAt: 0, statusVal: null, apiAt: 0, apiVal: null, gpuName: "" };

async function keyholeStatus(c) {
  if (Date.now() - cache.statusAt < 1500) return cache.statusVal;
  cache.statusAt = Date.now();
  try {
    const out = await execP(c.binaryPath, ["status", "--json"], { cwd: c.keyholeDir, timeout: 3000, shell: process.platform === "win32" });
    cache.statusVal = JSON.parse(out);
  } catch { cache.statusVal = null; }
  return cache.statusVal;
}

async function fetchJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(1200) });
  if (!res.ok) return { ok: false, status: res.status, body: await res.json().catch(() => null) };
  return { ok: true, status: res.status, body: await res.json().catch(() => null) };
}

async function keyholeApi(c) {
  if (Date.now() - cache.apiAt < 1000) return cache.apiVal;
  cache.apiAt = Date.now();
  const base = "http://127.0.0.1:" + c.enginePort;
  let health = null, models = null, reachable = false;
  try {
    const h = await fetchJson(base + "/health");
    reachable = true;
    health = h.body || { status: h.ok ? "ok" : "unknown" };
  } catch {}
  if (reachable) {
    try { const m = await fetchJson(base + "/v1/models"); if (m.ok) models = m.body; } catch {}
  }
  const served = models && Array.isArray(models.data) ? models.data[0] : null;
  const isKeyhole = !!(served && served.owned_by === "keyhole");
  const state = !reachable ? "offline" : (health && health.busy ? "busy" : (health && health.status === "loading" ? "loading" : (health && (health.status === "ok" || health.status === "ready") ? (isKeyhole ? "ready" : "foreign") : "unknown")));
  const meta = isKeyhole ? (served.keyhole || {}) : {};
  cache.apiVal = {
    reachable, state, isKeyhole,
    model: isKeyhole ? served.id : null,
    context: isKeyhole ? (served.context_length || meta.context || null) : null,
    maxModelLen: isKeyhole ? (served.max_model_len || null) : null,
    meta,
    ownedBy: served ? served.owned_by : null,
    health: health || null,
    url: base + "/v1",
  };
  return cache.apiVal;
}

function gpuName(c) {
  if (c.gpuName) return c.gpuName;
  if (cache.gpuName) return cache.gpuName;
  return "";
}
async function resolveGpuName(c) {
  if (c.gpuName) return c.gpuName;
  if (cache.gpuName) return cache.gpuName;
  try {
    const out = await execP("lspci", ["-mm", "-nn"], { timeout: 1500 });
    for (const line of out.split("\n")) {
      if (line.indexOf("VGA") >= 0 || line.indexOf("Display") >= 0) {
        const fields = (line.match(/"([^"]*)"/g) || []).map((s) => s.slice(1, -1));
        let name = fields.length >= 3 ? fields[2] : line.trim();
        const m = name.match(/\[([^\]]+)\]\s*(?:\[[^\]]*\])?\s*$/);
        if (m && m[1] && !/^[0-9a-f]{4}$/i.test(m[1])) name = m[1];
        else name = name.replace(/\s*\[[0-9a-f]{4}\]\s*$/i, "").trim();
        cache.gpuName = name || "AMD Radeon GPU";
        break;
      }
    }
  } catch {}
  return cache.gpuName || "AMD Radeon GPU";
}

// ---------- Keyhole log parser ----------
const memo = { seen: new Map(), lastId: "" };
function parseLog(c) {
  const out = { file: c.logFile, exists: existsSync(c.logFile), size: 0, startup: {}, warnings: [], serving: null, mtp: null, tune: null, active: null, last: null, recent: [], totalRequests: 0 };
  try { out.size = statSync(c.logFile).size; } catch {}
  const text = tailText(c.logFile, 1024 * 1024);
  if (!text) return out;
  const reqs = new Map();
  const warnings = [];
  let order = 0, lastProgress = null, lastCompletedOrder = -1;
  const addWarn = (w) => { const s = w.trim(); if (s && warnings.indexOf(s) < 0) warnings.push(s); };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    let m;
    if ((m = line.match(/^loaded in ([\d.]+) s: (\d+) experts in VRAM, room for (\d+) in RAM \((NOT locked|locked)\)/))) {
      out.startup.loadedSeconds = num(m[1]);
      out.startup.expertsVram = Number(m[2]);
      out.startup.expertsRamSlots = Number(m[3]);
      out.startup.ramLocked = m[4] === "locked";
      continue;
    }
    if ((m = line.match(/^VRAM:\s+([\d.]+) GB used of a budget of ([\d.]+) GB, keys and values for (\d+) positions in (\d+) bits, batches of up to (\d+)/))) {
      out.startup.vramUsedGb = num(m[1]);
      out.startup.vramBudgetGb = num(m[2]);
      out.startup.kvPositions = Number(m[3]);
      out.startup.kvBits = Number(m[4]);
      out.startup.batchMax = Number(m[5]);
      continue;
    }
    if ((m = line.match(/^MTP:\s*(.*)$/))) { out.mtp = m[1]; continue; }
    if ((m = line.match(/^serving (\S+) on (\S+), a context of (\d+) tokens/))) {
      out.serving = { model: m[1], url: m[2], context: Number(m[3]) };
      continue;
    }
    if ((m = line.match(/^the drive: (.*)$/))) { out.startup.drive = m[1]; continue; }
    if ((m = line.match(/^(?:now\s+)?(chatcmpl-\S+):\s+(\d+) prompt tokens,\s+(\d+) kept,\s+(\d+) run in ([\d.]+) s = ([\d.]+) tok\/s;\s+(\d+) written in ([\d.]+) s = ([\d.]+) tok\/s; finish_reason (\S+)/))) {
      const id = m[1];
      const r = reqs.get(id) || { id };
      Object.assign(r, {
        promptTokens: Number(m[2]), keptTokens: Number(m[3]), promptRunTokens: Number(m[4]),
        prefillSec: num(m[5]), prefillTps: num(m[6]),
        writtenTokens: Number(m[7]), decodeSec: num(m[8]), decodeTps: num(m[9]),
        finish: m[10], order: ++order, done: true,
      });
      if (!memo.seen.has(id)) memo.seen.set(id, Date.now());
      r.time = memo.seen.get(id);
      reqs.set(id, r);
      lastCompletedOrder = order;
      if (lastProgress && lastProgress.id === id) lastProgress = null;
      continue;
    }
    if ((m = line.match(/^(?:now\s+)?(chatcmpl-\S+):\s+written by kind: thinking (\d+) in ([\d.]+) s, answers (\d+) in ([\d.]+) s, calls (\d+) in ([\d.]+) s/))) {
      const id = m[1];
      const r = reqs.get(id) || { id };
      r.kinds = {
        thinking: { tokens: Number(m[2]), sec: num(m[3]) },
        answers: { tokens: Number(m[4]), sec: num(m[5]) },
        calls: { tokens: Number(m[6]), sec: num(m[7]) },
      };
      reqs.set(id, r);
      continue;
    }
    if ((m = line.match(/^(?:now\s+)?(chatcmpl-\S+):\s+read (\d+) of (\d+) in ([\d.]+) s/))) {
      const id = m[1], done = Number(m[2]), total = Number(m[3]), sec = num(m[4]);
      const r = reqs.get(id) || { id };
      r.promptTokens = total; r.promptRunTokens = done; r.reading = { done: done, total: total, sec: sec };
      reqs.set(id, r);
      const prev = lastProgress && lastProgress.id === id ? lastProgress : null;
      lastProgress = { id, phase: "reading", promptTokens: total, promptDone: done, readSec: sec, written: prev ? prev.written : 0, seconds: sec, rate: sec > 0 ? done / sec : null, order: ++order, time: Date.now() };
      continue;
    }
    if ((m = line.match(/^(?:now\s+)?(chatcmpl-\S+):\s+reading (\d+) of (\d+) prompt tokens/))) {
      const id = m[1], done = Number(m[2]), total = Number(m[3]);
      const prev = lastProgress && lastProgress.id === id ? lastProgress : null;
      lastProgress = { id, phase: "reading", promptTokens: total, promptDone: done, readSec: prev ? prev.readSec : 0, written: prev ? prev.written : 0, seconds: prev ? prev.seconds : 0, rate: null, order: ++order, time: Date.now() };
      continue;
    }
    if ((m = line.match(/^(?:now\s+)?(chatcmpl-\S+):\s+written (\d+) in ([\d.]+) s\s*$/))) {
      const id = m[1];
      const written = Number(m[2]), seconds = num(m[3]);
      const prev = lastProgress && lastProgress.id === id ? lastProgress : null;
      lastProgress = { id, phase: "generating", promptTokens: prev ? prev.promptTokens : null, promptDone: prev ? prev.promptDone : null, keptTokens: null, written, seconds, rate: seconds > 0 ? written / seconds : null, order: ++order, time: Date.now() };
      continue;
    }
    if ((m = line.match(/^tune:\s*(.*)$/i))) {
      out.tune = m[1];
      if (/no tuned kernel shapes|may make it faster/i.test(line)) addWarn(line);
      continue;
    }
    if (/not locked/i.test(line) || /RLIMIT_MEMLOCK/i.test(line)) { addWarn(line); continue; }
    if (/WARNING|warning/i.test(line)) addWarn(line);
  }
  out.warnings = warnings;
  const list = Array.from(reqs.values()).sort((a, b) => (a.order || 0) - (b.order || 0));
  for (const r of list) {
    if (!r.time) r.time = memo.seen.get(r.id) || Date.now();
  }
  const doneList = list.filter((r) => r.done);
  out.totalRequests = doneList.length;
  const recentLimit = Math.max(1, Math.min(500, Number(c.recentLimit) || 50));
  out.recent = doneList.slice(-recentLimit).reverse();
  out.last = doneList.length ? doneList[doneList.length - 1] : null;
  if (lastProgress && lastProgress.order > lastCompletedOrder) out.active = lastProgress;
  return out;
}

const traceAgentCache = { at: 0, list: [] };
const usageHistoryCache = { at: 0, rows: [] };
async function fetchKeyholeUsage(base, port, key) {
  if (usageHistoryCache.at && Date.now() - usageHistoryCache.at < 12000) return usageHistoryCache.rows;
  try {
    const r = await fetch(base + "/api/usage/requests?days=1", {
      headers: { cookie: "magpie_web_" + port + "=" + key },
      signal: AbortSignal.timeout(2500),
    });
    if (r.ok) {
      const j = await r.json();
      const rows = (Array.isArray(j.rows) ? j.rows : []).filter((x) => x && (x.provider === "keyhole" || String(x.model || "").indexOf("qwen4-35b") >= 0)).map((x) => ({
        t: x.t, agent: x.agent, agentName: x.agentName || x.agent, in: x.in, out: x.out, ms: x.ms, model: x.model, provider: x.provider,
      })).slice(-120);
      usageHistoryCache.rows = rows;
      usageHistoryCache.at = Date.now();
    }
  } catch {}
  return usageHistoryCache.rows;
}
async function fetchRemoteAgents(base, port, key) {
  if (traceAgentCache.at && Date.now() - traceAgentCache.at < 15000) return traceAgentCache.list;
  try {
    const r = await fetch(base + "/api/agents/remote", {
      headers: { cookie: "magpie_web_" + port + "=" + key },
      signal: AbortSignal.timeout(1500),
    });
    if (r.ok) {
      const j = await r.json();
      const list = Array.isArray(j && j.agents) ? j.agents : (j && j.agents && typeof j.agents === "object" ? Object.values(j.agents) : []);
      traceAgentCache.list = list;
      traceAgentCache.at = Date.now();
    }
  } catch {}
  return traceAgentCache.list;
}
async function collectTrace() {
  const key = process.env.MAGPIE_WEB_KEY || "";
  if (!key) return { ok: false, routes: [] };
  const base = String(process.env.MAGPIE_WEB_URL || "http://127.0.0.1:3430");
  let port = "3430";
  try { port = new URL(base).port || "3430"; } catch {}
  try {
    const [r, remote, history] = await Promise.all([
      fetch(base + "/api/gateway/trace", {
        headers: { cookie: "magpie_web_" + port + "=" + key },
        signal: AbortSignal.timeout(3000),
      }),
      fetchRemoteAgents(base, port, key),
      fetchKeyholeUsage(base, port, key),
    ]);
    if (!r.ok) return { ok: false, routes: [] };
    const j = await r.json();
    const routes = (Array.isArray(j.routes) ? j.routes : []).filter((x) => x && x.prompt).slice(-25).map((x) => {
      var ag = null;
      if (Array.isArray(remote) && remote.length) {
        ag = remote.find((a) => a && a.agent === x.agent && (a.addr === x.client || a.device === x.client)) || remote.find((a) => a && a.agent === x.agent);
      }
      return Object.assign({}, x, { agentName: (ag && ag.name) || x.agent || x.callerKeyName || "" });
    });
    return { ok: true, seq: j.seq, now: j.now, routes, history };
  } catch {
    return { ok: false, routes: [], history: [] };
  }
}

async function collectStatus(c) {
  const [kh, api, gpuNameResolved] = await Promise.all([keyholeStatus(c), keyholeApi(c), resolveGpuName(c)]);
  const host = { mem: readMem(), gpu: readGpu(), engineProc: readEngineProc(), loadavg: readFileSync("/proc/loadavg", "utf8").trim().split(/\s+/).slice(0, 3).map(Number) };
  host.gpu.name = gpuNameResolved;
  energyTick(host.gpu.powerW);
  const log = parseLog(c);
  const price = Number(c.electricityPrice) > 0 ? Number(c.electricityPrice) : 0.88;
  const now = Date.now();
  annotateRequestEnergy(log.last, price, now);
  if (log.recent && log.recent.length) log.recent.forEach((r) => annotateRequestEnergy(r, price, now));
  if (log.active) {
    const dur = num(log.active.seconds) || num(log.active.readSec) || 0;
    if (dur > 0) {
      const avgW = avgPowerBetween(now - dur * 1000, now, energy.lastW);
      if (avgW !== null && avgW !== undefined) {
        log.active.avgPowerW = avgW;
        log.active.energyKwh = avgW * dur / 3600 / 1000;
        log.active.energyCost = log.active.energyKwh * price;
      }
    }
  }
  const energyInfo = energySnapshot(price, host.gpu.powerW);
  const engine = (kh && kh.engine) || null;
  const models = Object.values(modelProfiles(c)).map((m) => ({ id: m.id, label: m.label, labelEn: m.labelEn, modelName: m.modelName, active: !!(api && api.isKeyhole && api.model === m.modelName) }));
  const activeModel = (models.find((m) => m.active) || {}).id || null;
  return {
    at: Date.now(),
    config: { port: c.port, keyholeDir: c.keyholeDir, binaryPath: c.binaryPath, modelPath: c.modelPath, officialModelPath: c.officialModelPath, settingsFile: c.settingsFile, logFile: c.logFile, energyFile: c.energyFile, enginePort: c.enginePort, ctx: c.ctx, ramGb: c.ramGb, ramGbSetting: c.ramGbSetting, parkConversations: c.parkConversations, parkGb: c.parkGb, parkGbSetting: c.parkGbSetting, env: c.env, extraArgs: c.extraArgs, abliteratedModelName: c.modelNames.abliterated, officialModelName: c.modelNames.official, electricityPrice: price, recentLimit: c.recentLimit, gpuName: c.gpuName },
    energy: energyInfo,
    keyhole: kh || null,
    api,
    engine,
    host,
    log,
    models,
    activeModel,
    switch: { busy: switchState.busy, target: switchState.target, phase: switchState.phase, message: switchState.message, error: switchState.error, startedAt: switchState.startedAt },
  };
}

// ---------- HTTP server ----------
/** The suggestions a plugin ships in package.json (magpie.options), used when Magpie hands none. */
function packageOptions() {
  try {
    const pkg = JSON.parse(readFileSync(path.join(HERE, "..", "package.json"), "utf8"));
    return (pkg && pkg.magpie && pkg.magpie.options) || {};
  } catch { return {}; }
}
export async function startServer(options) {
  const c = cfg(Object.assign({}, packageOptions(), options || {}));
  initEnergy(c);
  if (!energyTimer) {
    energyTimer = setInterval(() => { try { energyTick(readGpu().powerW); } catch {} }, 2000);
    if (energyTimer.unref) energyTimer.unref();
  }
  const htmlPath = path.join(PAGE_DIR, "app.html");
  const staticMap = {
    "/": path.join(PAGE_DIR, "app.html"),
    "/app.html": path.join(PAGE_DIR, "app.html"),
    "/app.css": path.join(PAGE_DIR, "app.css"),
    "/app.js": path.join(PAGE_DIR, "app.js"),
    "/icon.svg": path.join(PAGE_DIR, "icon.svg"),
  };
  const sendJson = (res, status, obj) => {
    const data = JSON.stringify(obj);
    res.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET,POST,OPTIONS",
      "access-control-allow-headers": "content-type, x-magpie-keyhole-token",
      "x-content-type-options": "nosniff",
    });
    res.end(data);
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1:" + c.port);
    const p = url.pathname;
    if (req.method === "OPTIONS") {
      res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-methods": "GET,POST,OPTIONS", "access-control-allow-headers": "content-type, x-magpie-keyhole-token" });
      return res.end();
    }
    if (req.method !== "GET" && req.method !== "HEAD" && !(req.method === "POST" && p === "/api/switch")) return sendJson(res, 405, { error: "method not allowed" });
    try {
      if (p === "/api/ping") return sendJson(res, 200, { ok: true, service: "magpie-keyhole", port: c.port });
      if (p === "/api/switch") {
        if (req.method !== "POST") return sendJson(res, 405, { error: "use POST" });
        const got = Buffer.from(String(req.headers["x-magpie-keyhole-token"] || ""));
        const want = Buffer.from(TOKEN);
        if (got.length !== want.length || !timingSafeEqual(got, want)) return sendJson(res, 403, { ok: false, error: "口令不对：请重新打开页面", reload: true });
        const body = await readBody(req, 4096);
        const target = String((body && body.model) || "");
        const prof = modelProfiles(c)[target];
        if (!prof) return sendJson(res, 400, { ok: false, error: "未知模型：" + target });
        if (switchState.busy) return sendJson(res, 409, { ok: false, error: "正在切换中，请稍候" });
        const cur = await keyholeApi(c);
        if (cur && cur.isKeyhole && cur.model === prof.modelName && cur.state !== "offline") {
          return sendJson(res, 200, { ok: true, changed: false, target, message: "已经是" + prof.label + "模型" });
        }
        void runSwitch(c, target);
        return sendJson(res, 202, { ok: true, switching: true, target, message: "正在切换到" + prof.label + "模型" });
      }
      if (p === "/api/status") return sendJson(res, 200, await collectStatus(c));
      if (p === "/api/trace") return sendJson(res, 200, await collectTrace());
      if (p === "/api/log") {
        const n = Math.max(10, Math.min(1000, Number(url.searchParams.get("lines")) || 120));
        const lines = tailText(c.logFile, 512 * 1024).split(/\r?\n/);
        const body = lines.slice(Math.max(0, lines.length - n)).join("\n");
        res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": "*" });
        return res.end(body);
      }
      const file = staticMap[p];
      if (!file) return sendJson(res, 404, { error: "not found" });
      let data = await readFile(file);
      const ext = path.extname(file).toLowerCase();
      if (file === htmlPath) {
        const html = data.toString("utf8").replace("<head>", "<head>\n<meta name=\"magpie-keyhole-token\" content=\"" + TOKEN + "\">");
        data = Buffer.from(html, "utf8");
      }
      res.writeHead(200, { "content-type": MIME[ext] || "application/octet-stream", "cache-control": "no-store", "access-control-allow-origin": "*", "x-content-type-options": "nosniff" });
      return res.end(req.method === "HEAD" ? undefined : data);
    } catch (err) {
      if (!res.headersSent) sendJson(res, 500, { error: String((err && err.message) || err) });
      else try { res.end(); } catch {}
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(c.port, "127.0.0.1", () => { server.removeListener("error", reject); resolve(); });
  });
  return {
    listening: true,
    port: c.port,
    url: "http://127.0.0.1:" + c.port + "/",
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startServer({ port: process.env.PORT || 3491 }).then((info) => {
    console.log("[magpie-keyhole] standalone: " + info.url);
  }).catch((err) => {
    console.error("[magpie-keyhole] failed:", err && err.message ? err.message : err);
    process.exit(1);
  });
}
