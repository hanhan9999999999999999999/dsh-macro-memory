// src/index.ts
import { excerptOriginal } from "./excerpt.js";
import { boundContextSummary, createUserMessage as createUserMessage3 } from "../../../lib/core/compat/dsh-llm.js";
import z from "../../../vendor/schemastery/lib/index.mjs";
import { appendFileSync as appendFileSync2, existsSync as existsSync9, lstatSync as lstatSyncInjectBudget, mkdirSync as mkdirSync6, readFileSync as readFileSync8, renameSync as renameSync6, statSync as statSync3, unlinkSync, writeFileSync as writeFileSync5 } from "node:fs";
import { homedir as homedir4 } from "node:os";
import { dirname as dirname6, join as join9, relative as relativeInjectBudget, sep as sepInjectBudget } from "node:path";
// [2026-12-01 · 0.23.0 冷启动] 索引落盘缓存只认 V8 自己的结构化序列化：Map / Set / TypedArray
// 都原样往返，且反序列化回来仍是同一批对象类型（键序也照旧），不用为每种字段手写编解码。
import { deserialize as deserializeV8, serialize as serializeV8 } from "node:v8";

// src/db.ts
import { randomUUID } from "node:crypto";
import { existsSync as existsSync4, lstatSync as lstatSyncStorage, mkdirSync as mkdirSync3, realpathSync as realpathSyncStorage, renameSync as renameSync3, statSync } from "node:fs";
import { dirname as dirname3, isAbsolute as isAbsoluteStorage, join as join4, relative as relativeStorage, sep as sepStorage } from "node:path";
import { DatabaseSync } from "node:sqlite";

// src/prompt-loader.ts
import { existsSync as existsSync2, readFileSync as readFileSync2 } from "node:fs";
import { join as join2, dirname as dirname2 } from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";

// src/home-dir.ts
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
var DEFAULT_HOME_DIR = join(homedir(), ".dsh-meow");
function envHomeDir() {
  const v = process.env.MEOW_MEMORY_HOME?.trim();
  if (v === void 0 || v === "") return void 0;
  const r = resolve(v);
  if (r === dirname(r) || r === resolve(homedir())) return void 0;
  return r;
}
function homePointerFile() {
  return join(dshHomeDir(), "storages", "meow-memory-home.json");
}
function readHomePointer() {
  try {
    const parsed = JSON.parse(readFileSync(homePointerFile(), "utf8"));
    if (typeof parsed.homeDir !== "string") return void 0;
    const r = resolve(parsed.homeDir.trim());
    if (!isAbsolute(r) || r === dirname(r) || r === resolve(homedir()) || !existsSync(r)) return void 0;
    return r;
  } catch {
    return void 0;
  }
}
function fallbackHomeDir() {
  return envHomeDir() ?? readHomePointer() ?? DEFAULT_HOME_DIR;
}
var active = fallbackHomeDir();
function activeHomeDir() {
  return active;
}
function setActiveHomeDir(dir) {
  active = dir;
}
function dshHomeDir() {
  return process.env.DSH_HOME || join(homedir(), ".dsh");
}
function pluginRootDir() {
  return resolve(dirname(fileURLToPath(import.meta.url)), "..");
}
function homeDirPresets() {
  return {
    default: DEFAULT_HOME_DIR,
    "dsh-storage": join(dshHomeDir(), "storages", "meow-memory"),
    "plugin-root": join(pluginRootDir(), "storage")
  };
}
/** [local-patch 2026-12-11 P1-2] 最近一次 resolveHomeDir 被拒的原因，供诊断与提示使用。 */
var homeDirRejectReason = "";
/**
 * [local-patch 2026-12-11 P1-2] 系统目录拦截。
 * switchHomeDir 会 mkdirSync + rename/cpSync 整个记忆家目录；原先 resolveHomeDir 只拒绝
 * 盘根与 homedir() 本身，其余绝对路径原样接受，一次误调用（memory_admin home target）
 * 就能把家目录搬进 Windows / Program Files / ProgramData。这里把系统敏感前缀挡在门外。
 */
function systemDirBlocked(r) {
  if (process.platform !== "win32") return false;
  const roots = [
    process.env.SystemRoot,
    process.env.ProgramFiles,
    process.env["ProgramFiles(x86)"],
    process.env.ProgramData,
  ]
    .filter((one) => typeof one === "string" && one.trim() !== "")
    .map((one) => resolve(one).replace(/[\\/]+$/, "").toLowerCase());
  const low = r.toLowerCase();
  return roots.some((root) => low === root || low.startsWith(root + "\\"));
}
function resolveHomeDir(value) {
  homeDirRejectReason = "";
  if (typeof value !== "string") return fallbackHomeDir();
  const v = value.trim();
  if (v === "" || v === "default") return fallbackHomeDir();
  if (v === "dsh-storage" || v === "plugin-root") return homeDirPresets()[v];
  if (!isAbsolute(v)) {
    homeDirRejectReason = "不是绝对路径";
    return fallbackHomeDir();
  }
  const r = resolve(v);
  if (r === dirname(r)) {
    homeDirRejectReason = "不能是盘符根目录";
    return fallbackHomeDir();
  }
  if (r === resolve(homedir())) {
    homeDirRejectReason = "不能是用户主目录本身";
    return fallbackHomeDir();
  }
  if (systemDirBlocked(r)) {
    homeDirRejectReason = "不能是 Windows / Program Files / ProgramData 等系统目录";
    try {
      process.emitWarning(`meow-memory: 家目录不能指向系统目录 ${r}，已保持当前目录`);
    } catch {
    }
    return fallbackHomeDir();
  }
  return r;
}
// [local-patch 2026-12-11 P3-13] 递归原来无界：家目录误指到大目录（node_modules、C:\Users）时
// switchHomeDir 会在这里长时间阻塞，而这个数只用于「迁移了多少文件」的展示。
// 加深度上限 8 层、总数上限 20 万；到顶就提前返回，宁可少报也不卡死。
function countFiles(dir, depth = 0, budget = 200000) {
  if (depth > 8 || budget <= 0) return 0;
  let n = 0;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of entries) {
    if (budget <= 0) break;
    if (e.isDirectory()) n += countFiles(join(dir, e.name), depth + 1, budget - n);
    else n++;
  }
  return n;
}
function switchHomeDir(target, now = (/* @__PURE__ */ new Date()).toISOString()) {
  const from = active;
  const to = resolve(target);
  if (to === from) return { changed: false, migrated: false, mode: "same", files: 0, from, to };
  try {
    if (existsSync(to) && readdirSync(to).length > 0) {
      active = to;
      return { changed: true, migrated: false, mode: "reused-nonempty", files: 0, from, to };
    }
    let files = 0;
    try {
      files = countFiles(from);
    } catch {
    }
    if (existsSync(to)) {
      try {
        rmdirSync(to);
      } catch {
      }
    }
    let mode = "copy";
    if (!existsSync(to)) {
      mkdirSync(dirname(to), { recursive: true });
      try {
        renameSync(from, to);
        mode = "rename";
      } catch {
      }
    }
    if (mode === "copy") {
      mkdirSync(to, { recursive: true });
      cpSync(from, to, { recursive: true, force: false, errorOnExist: false });
    }
    active = to;
    try {
      const ptr = homePointerFile();
      if (isAbsolute(ptr)) {
        mkdirSync(dirname(ptr), { recursive: true });
        writeFileSync(
          ptr,
          JSON.stringify({ homeDir: to, migratedFrom: from, migratedAt: now, mode, files }, null, 1),
          "utf8"
        );
      }
    } catch {
    }
    try {
      writeFileSync(
        join(to, "home-dir.json"),
        JSON.stringify({ migratedFrom: from, migratedAt: now, mode, files }, null, 1),
        "utf8"
      );
    } catch {
    }
    return { changed: true, migrated: true, mode, files, from, to };
  } catch (e) {
    return {
      changed: false,
      migrated: false,
      mode: "failed",
      files: 0,
      from,
      to,
      error: e instanceof Error ? e.message : String(e)
    };
  }
}

// [local-patch 2026-12-13 P12] 装配期只「选目录」，不「搬数据」。
// switchHomeDir() 会把整份全局目录 rename/copy 到新位置：同盘 rename 成功时旧目录直接消失，
// 另一个引擎（同进程别的会话、或 CLI 传了 --home-dir 的这次调用）手里的连接就悬空了。
// 选目录这件事不该有这种副作用——搬数据只留给显式动作（memory_home 工具、设置里热切换）。
function useHomeDir(target, now = (/* @__PURE__ */ new Date()).toISOString()) {
  const from = active;
  const to = resolve(target);
  if (to === from) return { changed: false, migrated: false, mode: "same", files: 0, from, to, leftovers: 0 };
  let leftovers = 0;
  try {
    if (existsSync(from)) leftovers = countFiles(from);
  } catch {
  }
  try {
    mkdirSync(to, { recursive: true });
  } catch (e) {
    return { changed: false, migrated: false, mode: "failed", files: 0, from, to, leftovers, error: e instanceof Error ? e.message : String(e) };
  }
  let targetHasData = false;
  try {
    targetHasData = readdirSync(to).length > 0;
  } catch {
  }
  active = to;
  return {
    changed: true,
    migrated: false,
    mode: targetHasData ? "reused-nonempty" : "empty-target",
    files: 0,
    from,
    to,
    leftovers,
    at: now
  };
}

// src/prompt-loader.ts
var PROMPTS_DIR = join2(dirname2(fileURLToPath2(import.meta.url)), "prompts");
function overrideDir() {
  return join2(activeHomeDir(), "prompts");
}
var DEFAULT_LANG = "zh";
var currentLang = DEFAULT_LANG;
function setPromptLang(lang) {
  currentLang = lang;
}
function getPromptLang() {
  return currentLang;
}
var SLOTS = [
  "system-guide",
  "reflect",
  "dream-header",
  "dream-edge-audit",
  "dream-atomic",
  "dream-topic",
  "dream-project-summary",
  "welcome-guide",
  "first-create-notice",
  "external-memory-notice",
  "labels",
  "tools"
];
var SLOT_PARAMS = {
  reflect: ["projectList"],
  "dream-header": ["timestamp", "idx", "total", "roundKind"],
  "dream-topic": ["list"],
  "dream-project-summary": ["projects"],
  "welcome-guide": ["homePath"]
};
function readSlotFile(slot, lang) {
  const read = (p) => readFileSync2(p, "utf8").replace(/\s+$/, "").replace(/\\_/g, "_");
  const override = join2(overrideDir(), lang, `${slot}.md`);
  if (existsSync2(override)) return read(override);
  if (lang !== DEFAULT_LANG) {
    const primary = join2(PROMPTS_DIR, lang, `${slot}.md`);
    if (existsSync2(primary)) return read(primary);
  }
  return read(join2(PROMPTS_DIR, DEFAULT_LANG, `${slot}.md`));
}
function fillTemplate(text, params = {}) {
  let out = text;
  for (const [k, v] of Object.entries(params)) out = out.replaceAll(`{${k}}`, () => v);
  return out;
}
function parseKeyValueText(text) {
  const map = /* @__PURE__ */ new Map();
  let cur = null;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+$/, "");
    if (line.startsWith("- ")) {
      const sep = line.indexOf(": ");
      if (sep > 2) {
        cur = line.slice(2, sep);
        map.set(cur, line.slice(sep + 2));
        continue;
      }
    }
    if (cur !== null && line.startsWith("  ") && line.trim().length > 0) {
      map.set(cur, `${map.get(cur)}
${line.trimStart()}`);
    }
  }
  return map;
}
function resolveSlotText(slot, params = {}, lang = getPromptLang()) {
  const required = SLOT_PARAMS[slot] ?? [];
  for (const p of required) {
    if (!(p in params)) throw new Error(`[meow-memory] \u69FD\u4F4D ${slot} \u7F3A\u5C11\u5FC5\u9700\u5360\u4F4D\u7B26 {${p}}`);
  }
  return fillTemplate(readSlotFile(slot, lang), params);
}
function keyedValue(slot, key, lang = getPromptLang()) {
  const v = resolveKeyedText(slot, lang).get(key);
  if (v === void 0) throw new Error(`[meow-memory] prompt \u6587\u6848\u7F3A\u5931\uFF1A${slot}.md \u7684 "${key}"`);
  return v;
}
function resolveKeyedText(slot, lang = getPromptLang()) {
  return parseKeyValueText(readSlotFile(slot, lang));
}

// src/trust.ts
import { createHash } from "node:crypto";
import { existsSync as existsSync3, mkdirSync as mkdirSync2, readFileSync as readFileSync3, readdirSync as readdirSync2, renameSync as renameSync2, writeFileSync as writeFileSync2 } from "node:fs";
import { join as join3 } from "node:path";
function normalizeWorkspacePath(p) {
  return p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}
var markersDir = null;
function enableWorkspaceTrust(homeDir = activeHomeDir()) {
  const dir = join3(homeDir, "trusted-workspaces");
  try {
    mkdirSync2(dir, { recursive: true });
    markersDir = dir;
  } catch {
    markersDir = null;
  }
}
function disableWorkspaceTrust() {
  markersDir = null;
}
function markerPath(ws) {
  const hash = createHash("sha256").update(normalizeWorkspacePath(ws)).digest("hex");
  return join3(markersDir, `${hash}.json`);
}
function readMarker(ws) {
  try {
    const parsed = JSON.parse(readFileSync3(markerPath(ws), "utf8"));
    if (parsed === null || typeof parsed !== "object" || typeof parsed.path !== "string") return void 0;
    return parsed;
  } catch {
    return void 0;
  }
}
function writeMarker(ws, marker) {
  const target = markerPath(ws);
  // [local-patch 2026-12-17 P483] 每个写者用自己的临时名：并发写同一 marker 时不会互踩 .tmp。
  const tmp = `${target}.${process.pid}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try {
    writeFileSync2(tmp, JSON.stringify(marker, null, 1), "utf8");
    renameSync2(tmp, target);
  } catch (err) {
    try { unlinkSync(tmp); } catch { /* 清不掉就留着，不影响下一次唯一临时名 */ }
    throw err;
  }
}
function isTrustedWorkspace(ws) {
  if (markersDir === null) return true;
  const marker = readMarker(ws);
  return marker !== void 0 && typeof marker.trustedAt === "number";
}
function isUntrustedMemoryWorkspace(ws) {
  return !isTrustedWorkspace(ws);
}
function trustWorkspace(ws, source = "meow-trust") {
  if (markersDir === null) return false;
  try {
    const existing = readMarker(ws);
    if (existing !== void 0 && typeof existing.trustedAt === "number") return true;
    writeMarker(ws, { ...existing, path: ws, trustedAt: Date.now(), trustedSource: source });
    return true;
  } catch {
    return false;
  }
}
var CREATION_DIR_IGNORE = /* @__PURE__ */ new Set(["memory.db", "memory.db-wal", "memory.db-shm", "memory.db.tmp", "dream-debug.log"]);
function registerCreatedWorkspace(workspace, dir) {
  if (markersDir === null) return;
  if (isTrustedWorkspace(workspace)) return;
  try {
    const dirPath = join3(workspace, dir);
    if (existsSync3(dirPath)) {
      for (const entry of readdirSync2(dirPath)) {
        if (!CREATION_DIR_IGNORE.has(entry)) return;
      }
    }
    trustWorkspace(workspace, "created-empty");
  } catch {
  }
}
function hasExternalNoticeShown(ws) {
  if (markersDir === null) return true;
  return typeof readMarker(ws)?.noticedAt === "number";
}
function markExternalNoticeShown(ws) {
  if (markersDir === null) return;
  try {
    const existing = readMarker(ws);
    if (existing === void 0) {
      writeMarker(ws, { path: ws, noticedAt: Date.now() });
    } else if (typeof existing.noticedAt !== "number") {
      writeMarker(ws, { ...existing, noticedAt: Date.now() });
    }
  } catch {
  }
}
function seedTrustedWorkspaces(indexFile = join3(activeHomeDir(), "window-index.json")) {
  if (markersDir === null) return { trusted: 0, listed: 0 };
  let parsed;
  try {
    parsed = JSON.parse(readFileSync3(indexFile, "utf8"));
  } catch {
    return { trusted: 0, listed: 0 };
  }
  if (parsed === null || typeof parsed !== "object") return { trusted: 0, listed: 0 };
  const workspaces = /* @__PURE__ */ new Set();
  for (const ws of Object.values(parsed)) {
    if (typeof ws === "string" && ws.length > 0) workspaces.add(ws);
  }
  let trusted = 0;
  for (const ws of workspaces) {
    if (trustWorkspace(ws, "window-index-seed")) trusted += 1;
  }
  return { trusted, listed: workspaces.size };
}
function trustCommandDefinition() {
  return {
    name: "meow-trust",
    description: "\u4FE1\u4EFB\u5F53\u524D\u5DE5\u4F5C\u533A\u81EA\u5E26\u7684\u8BB0\u5FC6\u5E93\uFF08.dsh-meow \u975E\u672C\u673A\u521B\u5EFA\u65F6,meow-memory \u4F1A\u6682\u505C\u6CE8\u5165/\u68C0\u7D22/\u6574\u7406;\u6267\u884C\u672C\u547D\u4EE4\u6062\u590D,\u5373\u523B\u751F\u6548,\u65E0\u9700\u91CD\u542F\uFF09\u3002",
    handler(invocation) {
      const agent = invocation?.agent;
      const cwd = agent?.session?.header?.cwd;
      if (typeof cwd !== "string" || cwd.length === 0) {
        return { kind: "error", text: "/meow-trust \u65E0\u6CD5\u786E\u5B9A\u5F53\u524D\u7A97\u53E3\u7684\u5DE5\u4F5C\u533A\uFF08\u4F1A\u8BDD\u65E0 cwd\uFF09\u3002" };
      }
      if (markersDir === null) {
        return { kind: "error", text: "/meow-trust \u4E0D\u53EF\u7528\uFF1A\u4FE1\u4EFB\u95E8\u672A\u542F\u7528\uFF08\u672C\u5B9E\u4F8B\u672A\u5B8C\u6210\u88C5\u914D\uFF09\u3002" };
      }
      if (isTrustedWorkspace(cwd)) return { kind: "success", text: "\u6B64\u5DE5\u4F5C\u533A\u7684\u8BB0\u5FC6\u5E93\u5DF2\u5728\u4FE1\u4EFB\u540D\u5355\u4E2D\uFF0C\u65E0\u9700\u91CD\u590D\u4FE1\u4EFB\u3002" };
      const ok = trustWorkspace(cwd, "meow-trust");
      return ok ? { kind: "success", text: "\u5DF2\u4FE1\u4EFB\u6B64\u5DE5\u4F5C\u533A\u7684\u8BB0\u5FC6\u5E93\uFF1A\u6CE8\u5165 / \u68C0\u7D22 / \u6574\u7406 / \u5199\u5165\u5373\u523B\u6062\u590D\uFF0C\u65E0\u9700\u91CD\u542F\u3002" } : { kind: "error", text: "/meow-trust \u5199\u5165\u4FE1\u4EFB\u6CE8\u518C\u8868\u5931\u8D25\uFF08\u5168\u5C40\u76EE\u5F55\u4E0D\u53EF\u5199\uFF1F\uFF09\uFF0C\u8BF7\u68C0\u67E5 meow-memory \u5168\u5C40\u76EE\u5F55\u6743\u9650\u3002" };
    }
  };
}

// src/db.ts
var LEVELS = ["soul", "user", "project", "fact", "lesson", "topic", "rules"];
var PROJECT_SUBCATEGORIES = ["overview", "structure", "decisions", "quotes", "ops", "todo"];
var lbl = (key, params) => fillTemplate(keyedValue("labels", key), params);
function relativeTime(ms) {
  if (!ms) return lbl("time.none");
  const diff = Date.now() - ms;
  if (diff < 6e4) return lbl("time.justNow");
  if (diff < 36e5) return lbl("time.minutes", { n: String(Math.floor(diff / 6e4)) });
  if (diff < 864e5) return lbl("time.hours", { n: String(Math.floor(diff / 36e5)) });
  if (diff < 30 * 864e5) return lbl("time.days", { n: String(Math.floor(diff / 864e5)) });
  return new Date(ms).toISOString().slice(0, 10);
}
var GLOBAL_PROJECT_CANON = "\u5168\u5C40";
var markerCache = null;
function globalProjectMarker() {
  const lang = getPromptLang();
  if (markerCache !== null && markerCache.lang === lang) return markerCache.marker;
  let marker;
  try {
    marker = lbl("project.global");
  } catch {
    marker = GLOBAL_PROJECT_CANON;
  }
  markerCache = { lang, marker };
  return marker;
}
var GLOBAL_PROJECT_CANON_EN = "global";
function isGlobalProject(field) {
  if (field === null) return false;
  const trimmed = field.trim();
  if (trimmed === GLOBAL_PROJECT_CANON) return true;
  if (trimmed.toLowerCase() === GLOBAL_PROJECT_CANON_EN) return true;
  return trimmed.toLowerCase() === globalProjectMarker().toLowerCase();
}
function isGlobalScope(field) {
  if (field === null) return true;
  const trimmed = field.trim();
  return trimmed === "" || isGlobalProject(trimmed);
}
function projectList(field) {
  // [local-patch 2026-12-16 P345] 多项目字段逐项拆，夹带的全局标记不是项目名。
  if (!field || isGlobalProject(field)) return [];
  return field.split(",").map((s) => s.trim()).filter((s) => s.length > 0 && !isGlobalProject(s));
}
function projectCovers(field, name2) {
  if (field === null || isGlobalProject(field)) return true;
  return projectList(field).includes(name2);
}
function projectViewIncludes(field, project) {
  // [local-patch 2026-12-16 P350] 项目视图里「全局」是合法范围：只收空归属或纯全局条目，夹带标记的混合项目不算。
  const target = String(project ?? "").trim();
  if (target === "") return false;
  if (isGlobalProject(target)) {
    if (field === null) return true;
    const raw = String(field ?? "").trim();
    return raw === "" || isGlobalProject(raw);
  }
  return projectList(field).includes(target);
}
// [local-patch 2026-12-15 P303] [local-patch 2026-12-16 P335] 多项目归属（英文逗号分隔）按共享项目名求交集；
// 空项目仍算通配，全局的各种写法（全局 / global / promptLang 自定义）彼此算同一口径，但不和普通项目混在一起。
function projectScopesMeet(a, b) {
  const left = typeof a === "string" ? a.trim() : "";
  const right = typeof b === "string" ? b.trim() : "";
  if (left === "" || right === "") return true;
  if (left === right) return true;
  if (isGlobalProject(left) || isGlobalProject(right)) return isGlobalProject(left) && isGlobalProject(right);
  const rightNames = new Set(projectList(right));
  return projectList(left).some((name) => rightNames.has(name));
}
function projectLabel(field) {
  if (isGlobalProject(field)) return globalProjectMarker();
  if (field === null || field === "") return lbl("project.unlabeled");
  return projectList(field).join("/");
}
function newId(now = Date.now()) {
  const t = now.toString(36).padStart(9, "0");
  return t + "-" + randomUUID().replace(/-/g, "").slice(0, 26);
}
// [macro-fusion 0.2.123] 邻居每条最多印多少字：上下文是「看清这句话在说什么」，不是全文搬运。
var CTX_CHARS = 200;
// [0.2.126] 邻居一次最多铺这么多行。离线台（LoCoMo 1,193 题，真引擎）：±2 合并窗口不限行
//  42.5%（4,727 字符）、限 24 行 41.5%（3,462 字符）、限 16 行 39.1%（2,335 字符）、
//  逐条 ±1 38.9%（3,501 字符）——24 行这一档与逐条 ±1 花一样多的字，多 2.6pt，所以封在 24。
var CTX_LINES = 24;
// [0.2.132] 邻居行预算分档：问句在问时间就还是 24 行，其余铺到 48 行。
//   LoCoMo 1,193 题同题对照（omni40 / omni41 / omni42 三次独立跑，同一套材料构造）：
//     A 24 行/前 8 段 54.4 / 54.9 / 55.4；
//     T 时间题 24 行、其余 48 行 57.6 / 57.5 / 58.2（净 +38 / +31 / +33，p≤0.0001）；
//     中间档 36 行 54.6（净 −4，p=0.85）——不是线性，是阈值：行数不给到 48 等于没加；
//     反过来只加段数不加行数（24 段 × 24 行）55.1（净 −4，p=0.80）——段数不是那个旋钮。
//   时间题必须留着窄：48 行一律铺，cat2（时间）47.7→43.6，日期被多出来的噪声稀释。
//   代价：非时间题的邻居字符 +67%（约 3.4k → 6.7k），所以再压一道字符闸（见 CTX_CHARS_DEEP）。
var CTX_LINES_DEEP = 48;
// 铺宽时最多花这么多字符（只数邻居行正文，不含命中本体）：行数放开、字数不放开。
var CTX_CHARS_DEEP = 7000;

// [0.2.129] 时间轴只在「问句本身在问时间」时才印。1,193 题同题对照（omni13）：
//   不印 43.8% / 一律印 46.2% / 只在问句含时间词时印 46.5%（p<0.0001）——一律印会多花 168 字，
//   而且单跳查事实的题会掉分（cat4 71.5%→70.9%）；按问句闸门反而把 cat4 保住了。
var TIMELINE_CUE =
  /\b(when|what date|what day|which (year|month|day|week)|how long|how many (days|weeks|months|years)|before|after|earlier|later|first|last|ago|yesterday|tomorrow|next (week|month|year)|previous)\b|\u4ec0\u4e48\u65f6\u5019|\u4f55\u65f6|\u54ea\u5929|\u54ea\u4e00\u5929|\u51e0\u53f7|\u54ea\u5e74|\u54ea\u4e2a\u6708|\u661f\u671f\u51e0|\u5468\u51e0|\u591a\u4e45|\u591a\u957f\u65f6\u95f4|\u4e4b\u524d|\u4e4b\u540e|\u4ee5\u524d|\u4ee5\u540e|\u6700\u65e9|\u6700\u665a|\u5148\u540e/i;
var TIMELINE_MAX = 8;
var COMMON_COLS = `
  id TEXT PRIMARY KEY,
  title TEXT,
  content TEXT NOT NULL,
  importance INTEGER NOT NULL DEFAULT 1,
  keywords TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active',
  source_session TEXT,
  doc_id TEXT,
  doc_title TEXT,
  hit_count INTEGER NOT NULL DEFAULT 0,
  read_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_accessed_at INTEGER
`;
var SCHEMAS = {
  soul: `CREATE TABLE IF NOT EXISTS soul (${COMMON_COLS})`,
  user: `CREATE TABLE IF NOT EXISTS user (${COMMON_COLS})`,
  project: `CREATE TABLE IF NOT EXISTS project (${COMMON_COLS},
    project TEXT NOT NULL,
    subcategory TEXT)`,
  fact: `CREATE TABLE IF NOT EXISTS fact (${COMMON_COLS},
    project TEXT)`,
  lesson: `CREATE TABLE IF NOT EXISTS lesson (${COMMON_COLS},
    corrected INTEGER NOT NULL DEFAULT 0,
    project TEXT)`,
  topic: `CREATE TABLE IF NOT EXISTS topic (${COMMON_COLS},
    goal TEXT,
    project TEXT)`,
  rules: `CREATE TABLE IF NOT EXISTS rules (${COMMON_COLS},
    project TEXT)`
  // project 可空：null=全局准则（高 importance 全量注入），非空=项目特定（memory_project 注入）
};
function memoryDbPath(workspace, dir = ".dsh-meow") {
  return join4(workspace, dir, "memory.db");
}
// [local-patch 2026-12-18 P547] 工作区内的存储目录、库文件和 SQLite 旁路文件都不能是链接。
function assertSafeMemoryDbPath(workspace, dir = ".dsh-meow") {
  const path = memoryDbPath(workspace, dir);
  const abs = resolve(path);
  const ws = String(workspace ?? "").trim();
  let current;
  let parts;
  if (ws !== "") {
    const wsAbs = resolve(ws);
    const rel = relativeStorage(wsAbs, abs);
    if (rel !== "" && rel !== ".." && !rel.startsWith(`..${sepStorage}`) && !isAbsoluteStorage(rel)) {
      try {
        current = realpathSyncStorage.native(wsAbs);
      } catch (err) {
        if (err?.code !== "ENOENT") throw err;
        current = wsAbs;
      }
      parts = rel.split(sepStorage);
    }
  }
  if (current === undefined) {
    current = resolve(abs);
    parts = [];
  }
  if (parts.length > 0) {
    const base = current;
    const baseParts = parts.slice(0, -1);
    for (const suffix of ["", "-wal", "-shm", "-journal"]) {
      current = base;
      for (const part of [...baseParts, `${parts.at(-1)}${suffix}`]) {
        current = join4(current, part);
        const st = lstatSyncStorage(current, { throwIfNoEntry: false });
        if (!st) break;
        if (st.isSymbolicLink()) {
          const err = new Error(`记忆库存储路径经过符号链接或目录联接，已拒绝打开：${path}`);
          err.code = "MEOW_STORAGE_LINKED";
          throw err;
        }
      }
    }
  }
  return path;
}
var MemoryDb = class {
  db;
  path;
  /** [0.22.4 · B3] 读缓存见 list()。失效靠两把锁：__mutRev 管本连接的结构性写，
   *  PRAGMA data_version 管别的连接（daemon / 快照 / 第二个 workspace 句柄）。 */
  __listCache = new Map();
  __mutRev = 0;
  /** [0.22.4 · B2b] 事务嵌套深度。批量写走 tx()，2,000 条实测 1,599ms → 22ms（73×）。
   *  单条 remember 不包（NORMAL 档下一条只要 0.8ms，包了反而多一次 BEGIN/COMMIT）。 */
  __txDepth = 0;
  /** #104：node:sqlite 的连接在长会话/WAL 反复增长/外部 checkpoint 后可能进入不可用
   *  状态（此后每条语句抛 "disk I/O error"），而库文件本身完好（integrity_check ok、
   *  外部进程可写）——重启即恢复证明只需重建连接。所有运行时语句经此包装：命中
   *  瞬时失效（disk I/O / locked / not open）时重连一次并重放本条语句。
   *  prepare 放在 try 内：连接已死时 prepare 本身就会抛，同样走重连。 */
  /** 连接级 PRAGMA：首次打开与失效重连两个入口必须逐字一致，所以只写这一处。
   *
   *  [0.22.4 · B2] `synchronous = NORMAL` 是 SQLite 官方给 WAL 的推荐档位，默认的 FULL
   *  是「每个事务都 fsync」——而检索收尾会对 top-k 逐条 `bumpHit`（每问 10 次独立事务），
   *  副本实测：FULL 319.93ms / NORMAL 0.16ms，**2018×**。这是用户能直接感觉到的卡顿，
   *  却跟检索算法一点关系都没有。
   *
   *  代价：断电/崩溃时丢「最后一次 COMMIT」，库本身不会损坏（WAL 有校验、重启自动回放）。
   *  记忆插件的写都是单条、可重放的，这个代价换 2,000 倍明确划算。
   *  想回到 FULL（例如做对外快照前的强一致校验）就 `PRAGMA synchronous = FULL`。 */
  __pragmas() {
    this.db.exec("PRAGMA journal_mode = WAL");
    this.db.exec("PRAGMA synchronous = NORMAL");
    this.db.exec("PRAGMA busy_timeout = 5000");
  }
  /** 别的连接动过库没有。SQLite 保证「本连接自己的修改不改变它」，所以本连接的写要靠
   *  __mutRev 自己记——两把锁缺一不可。任何异常都返回 -1（＝不缓存，宁可慢也别读旧数据）。 */
  __dataVersion() {
    try {
      return Number(this.db.prepare("PRAGMA data_version").get()?.data_version ?? -1);
    } catch {
      return -1;
    }
  }
  /** bumpHit / bumpRead 只动计数、不动可检索字段，所以不整体失效缓存，就地同步进缓存副本。
   *  （否则每问一次写十次计数 → 缓存永远命中不了，等于没做。） */
  __syncCounter(level, id, field) {
    if (this.__listCache.size === 0) return;
    const want = String(id);
    for (const entry of this.__listCache.values()) {
      if (entry.level !== level) continue;
      for (const row of entry.rows) {
        if (String(row.id) !== want) continue;
        row[field] = (Number(row[field]) || 0) + 1;
      }
    }
  }
  p(sql) {
    const exec = (m, args) => {
      try {
        return this.db.prepare(sql)[m](...args);
      } catch (e) {
        const msg = String(e?.message ?? e);
        if (!/disk I\/O|database is locked|not open/i.test(msg)) throw e;
        try {
          this.db.close();
        } catch {
        }
        if (this.workspace) assertSafeMemoryDbPath(this.workspace, this.dir);
        this.db = new DatabaseSync(this.path);
        this.__pragmas();
        // 连接换了：缓存里的行来自旧句柄，且 data_version 会重新起算，一律作废。
        this.__listCache?.clear();
        this.__mutRev = (this.__mutRev ?? 0) + 1;
        // 事务跟着旧句柄一起没了（SQLite 里连接断＝未提交的事务回滚），
        // 不清零的话外层 tx() 会以为还在事务里，COMMIT 静默落空。
        this.__txDepth = 0;
        // [0.62.11 · P1-1] 深度归零只是半件事：外层 tx() 回来还会再减 1，落到 -1，
        // 此后所有 tx() 都走内层分支（不 BEGIN / 不 COMMIT / 出错也不 ROLLBACK），
        // 逐条自动提交却回报整批成功。纪元让 tx() 认得「这一帧已经被换连接回滚了」。
        this.__txEpoch = (this.__txEpoch ?? 0) + 1;
        return this.db.prepare(sql)[m](...args);
      }
    };
    return {
      run: (...args) => exec("run", args),
      get: (...args) => exec("get", args),
      all: (...args) => exec("all", args)
    };
  }
  constructor(path, workspace, dir) {
    this.path = path;
    this.workspace = workspace;
    this.dir = dir;
    if (path !== ":memory:") mkdirSync3(dirname3(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.__pragmas();
    // [0.36.0 · R48/R49] 建表之后补两把索引。此前七张表除主键外没有任何索引，
    // `list()` 发的 `WHERE status=? [AND project=?] ORDER BY created_at DESC` 一路
    // SCAN + USE TEMP B-TREE（10,000 条读数见 docs/CHANGELOG 0.36.0）。
    // DESC 显式写在索引里，规划器才能把「排序」也一起省掉；
    // 每次 open 只多几回 IF NOT EXISTS 的元数据查找，老库自动补齐，不需要迁移脚本。
    const PROJECT_AWARE = new Set(["project", "fact", "lesson", "topic", "rules"]);
    for (const level of LEVELS) {
      this.db.exec(SCHEMAS[level]);
      this.db.exec(`CREATE INDEX IF NOT EXISTS idx_${level}_status_created ON ${level}(status, created_at DESC)`);
      if (PROJECT_AWARE.has(level)) {
        this.db.exec(`CREATE INDEX IF NOT EXISTS idx_${level}_status_project ON ${level}(status, project, created_at DESC)`);
      }
    }
    this.db.exec(`CREATE TABLE IF NOT EXISTS dream_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_at INTEGER NOT NULL,
      summary TEXT,
      changes TEXT,
      note TEXT
    )`);
    // [0.36.0 · R49] dream_log 的两处 `ORDER BY run_at DESC [LIMIT n]` 以前每次全表扫 + 临时 B 树排序。
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_dream_log_run_at ON dream_log(run_at DESC)`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS windows (
      session_id TEXT PRIMARY KEY,
      workspace TEXT,
      last_event_time INTEGER,
      last_dream_time INTEGER,
      dream_owner TEXT,
      dream_started_at INTEGER,
      dream_progress_at INTEGER,
      dream_group_idx INTEGER,
      dream_T INTEGER
    )`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS dream_meta (
      key TEXT PRIMARY KEY,
      value INTEGER
    )`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS dream_skip (
      session_id TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      skip_dream INTEGER NOT NULL DEFAULT 1,
      skip_inject INTEGER NOT NULL DEFAULT 0,
      skip_write INTEGER NOT NULL DEFAULT 0
    )`);
    this.upgrade();
    // [0.51.3 · 长文文档] 整篇文档查询走 `doc_id`：老库在 upgrade() 里补完列后再建索引，
    // 新库直接由 COMMON_COLS 带上。索引只服务「按文档取全部条目」，不影响默认检索。
    for (const level of LEVELS) {
      this.db.exec(`CREATE INDEX IF NOT EXISTS idx_${level}_doc ON ${level}(doc_id, created_at DESC)`);
    }
    // [0.36.0 · R49] revision 表原本懒建（第一次留底才建）。索引也想同一次 open 就位，
    // 否则「老库打开一次就迁完」只对 level 表成立、revisions 要等下一次 update。
    // 幂等且空库上只是两次建表语句，代价可忽略。
    ensureRevisionTable(this);
  }
  /** 幂等升级：缺列补列；旧 UUID id 按 created_at 重排为时间前缀 id；
   *  v0.7.0：dream_at 列并入 updated_at（记忆时间戳=最后更新时间）后删除。 */
  upgrade() {
    // 引用记忆 id 的表（memory_validity / memory_revisions / memory_expiry / memory_slots /
    // memory_tree …）在这里一次探明：改名时同一批搬走，不留下指向旧 id 的孤儿行。
    const refTables = this.p("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all()
      .map((one) => String(one.name))
      .filter((name) => !LEVELS.includes(name))
      .map((name) => ({
        name,
        cols: this.p(`PRAGMA table_info("${name.replace(/"/g, '""')}")`)
          .all()
          .map((c) => String(c.name))
          .filter((c) => c === 'memory_id' || c === 'child_id' || c === 'parent_id'),
      }))
      .filter((one) => one.cols.length > 0);
    for (const level of LEVELS) {
      const cols = new Set(
        this.p(`PRAGMA table_info(${level})`).all().map((c) => c.name)
      );
      if (cols.has("dream_at")) {
        this.db.exec(`UPDATE ${level} SET updated_at = MAX(COALESCE(updated_at, 0), COALESCE(dream_at, 0)) WHERE dream_at IS NOT NULL`);
        this.db.exec(`ALTER TABLE ${level} DROP COLUMN dream_at`);
      }
      if (level === "project" && !cols.has("subcategory")) {
        this.db.exec("ALTER TABLE project ADD COLUMN subcategory TEXT");
      }
      if (level === "topic" && !cols.has("project")) {
        this.db.exec("ALTER TABLE topic ADD COLUMN project TEXT");
      }
      // [macro-fusion 0.4.0] 「召回过」与「真读过」是两件事，体检的 unused 要靠后者。
      // 老库补列（DEFAULT 0 不会把历史读当成没读，只是从这一版起开始记）。
      if (!cols.has("read_count")) {
        this.db.exec(`ALTER TABLE ${level} ADD COLUMN read_count INTEGER NOT NULL DEFAULT 0`);
      }
      // [0.51.3 · 长文文档] 一篇文档的多条记忆共享 doc_id；doc_title 只做展示。
      // 老库补列不重写任何已有行，没有 doc_id 的条目仍按普通条目检索。
      if (!cols.has("doc_id")) {
        this.db.exec(`ALTER TABLE ${level} ADD COLUMN doc_id TEXT`);
      }
      if (!cols.has("doc_title")) {
        this.db.exec(`ALTER TABLE ${level} ADD COLUMN doc_title TEXT`);
      }
      // [local-patch 2026-12-13 P7] 一次 SQL 找出所有 UUID 形状的老 id：原来是「整表 SELECT + 每行
      // 再 SELECT created_at」，每次 open 都要按条数付一遍（2,500 条的库就是 2,500 次查询）。
      // 只认 UUID：旧版本用 randomUUID 生成 id；导入进来的短 id（跨库导出、第三方 fixture）不是
      // UUID，绝不能顺手改名——改名会让 nebula 的 links/mutes 与导出的 id 对不上。
      const legacy = this.p(
        `SELECT id, created_at FROM ${level} WHERE id GLOB '????????-????-????-????-????????????'`
      ).all().filter(({ id }) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id)));
      const renames = legacy.map(({ id, created_at }) => [id, newId(created_at)]);
      if (renames.length === 0) continue;
      // [local-patch 2026-12-11 P2-5] 老 id 改名原来逐行执行、没有事务，而且只改 level 表，
      // memory_validity / memory_revisions 里指向旧 id 的行留在原地 —— 版本账和留底从此对不上。
      // 现在整批包一个事务，并把所有带 memory_id / child_id / parent_id 的表一起搬。
      // [local-patch 2026-12-13 P7] 除这两张表外还漏了 memory_expiry 与 memory_slots（主键就是
      // memory_id）—— 老库一升级，到期提醒和槽位就变成指向不存在条目的孤儿行。改成按列名自动
      // 发现引用表，以后再加引用表也不用回来改这里。
      this.tx(() => {
        for (const [oldId, nextId] of renames) {
          this.p(`UPDATE ${level} SET id = ? WHERE id = ?`).run(nextId, oldId);
          for (const ref of refTables) {
            for (const col of ref.cols) {
              this.p(`UPDATE ${ref.name} SET ${col} = ? WHERE ${col} = ?`).run(nextId, oldId);
            }
          }
        }
      });
    }
    const wCols = new Set(
      this.p("PRAGMA table_info(windows)").all().map((c) => c.name)
    );
    for (const [col, ddl] of [
      ["dream_owner", "TEXT"],
      ["dream_started_at", "INTEGER"],
      ["dream_progress_at", "INTEGER"],
      ["dream_group_idx", "INTEGER"],
      ["dream_T", "INTEGER"]
    ]) {
      if (!wCols.has(col)) this.db.exec(`ALTER TABLE windows ADD COLUMN ${col} ${ddl}`);
    }
    if (wCols.has("dream_pending")) {
      this.db.exec(`UPDATE windows SET dream_owner = 'legacy-pending', dream_started_at = 0, dream_progress_at = 0, dream_group_idx = 0, dream_T = last_event_time WHERE dream_pending = 1 AND dream_owner IS NULL`);
    }
    const sCols = new Set(
      this.p("PRAGMA table_info(dream_skip)").all().map((c) => c.name)
    );
    for (const [col, ddl] of [
      ["skip_dream", "INTEGER NOT NULL DEFAULT 1"],
      ["skip_inject", "INTEGER NOT NULL DEFAULT 0"],
      ["skip_write", "INTEGER NOT NULL DEFAULT 0"]
    ]) {
      if (!sCols.has(col)) this.db.exec(`ALTER TABLE dream_skip ADD COLUMN ${col} ${ddl}`);
    }
  }
  /** 新库（memories 全空）判定：迁移只在库刚创建时执行一次。 */
  isFresh() {
    const row = this.p("SELECT COUNT(*) AS n FROM soul").get();
    return row.n === 0;
  }
  /** VACUUM INTO 一致性快照到目标路径（#37 可选备份；目标已存在会抛，调用方先轮转）。
   *  WAL 下安全：快照含 WAL 内容，读连接一致性由 SQLite 保证。 */
  vacuumInto(target) {
    this.db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  }
  insert(row) {
    const now = Date.now();
    const full = {
      id: row.id ?? newId(now),
      level: row.level,
      title: row.title ?? null,
      content: row.content,
      importance: row.importance ?? 1,
      keywords: row.keywords ?? [],
      status: row.status ?? "active",
      corrected: row.corrected ?? 0,
      project: row.project ?? null,
      subcategory: row.subcategory ?? null,
      goal: row.goal ?? null,
      source_session: row.source_session ?? null,
      doc_id: row.doc_id ?? null,
      doc_title: row.doc_title ?? null,
      hit_count: row.hit_count ?? 0,
      created_at: row.created_at ?? now,
      updated_at: row.updated_at ?? now,
      last_accessed_at: row.last_accessed_at ?? null
    };
    // [0.22.4 · B6] 走 p() 而不是裸 this.db.prepare：这是**唯一**写记忆正文的入口，
    // 连接进入 #104 那种「disk I/O error」假死状态时，裸连接会直接把用户这条记忆丢掉，
    // 而 p() 会重连一次再重放。其余元数据表（windows / dream_meta / dream_log）失败可重试，
    // 暂留裸连接（见 PLAN-AUDIT B6）。
    this.p(
      `INSERT INTO ${full.level} (id, title, content, importance, keywords, status, source_session, doc_id, doc_title, hit_count, created_at, updated_at, last_accessed_at
          ${full.level === "project" ? ", project, subcategory" : ""}
          ${full.level === "fact" || full.level === "lesson" || full.level === "rules" ? ", project" : ""}
          ${full.level === "lesson" ? ", corrected" : ""}
          ${full.level === "topic" ? ", goal, project" : ""}
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
          ${full.level === "project" ? ", ?, ?" : ""}
          ${full.level === "fact" || full.level === "lesson" || full.level === "rules" ? ", ?" : ""}
          ${full.level === "lesson" ? ", ?" : ""}
          ${full.level === "topic" ? ", ?, ?" : ""}
        )`
    ).run(
      full.id,
      full.title,
      full.content,
      full.importance,
      JSON.stringify(full.keywords),
      full.status,
      full.source_session,
      full.doc_id,
      full.doc_title,
      full.hit_count,
      full.created_at,
      full.updated_at,
      full.last_accessed_at,
      ...full.level === "project" ? [full.project ?? "", full.subcategory] : [],
      ...full.level === "fact" || full.level === "lesson" || full.level === "rules" ? [full.project] : [],
      ...full.level === "lesson" ? [full.corrected] : [],
      ...full.level === "topic" ? [full.goal, full.project] : []
    );
    this.__mutRev += 1;
    return full;
  }
  /** [0.22.4 · B2b] 批量写入：整批一个事务。
   *  副本实测 2,000 条 —— 逐条 1,599ms（NORMAL 档，已比 FULL 的 64,391ms 快 40×），
   *  包一个事务 **22ms**（再快 73×）。差的不是 fsync 而是每次 COMMIT 的 WAL 帧开销。
   *  只给「一次性大批量」用：迁移、外部入库、还原。日常 remember 单条不要包。 */
  insertMany(items) {
    const list = Array.from(items ?? []);
    if (list.length === 0) return [];
    if (list.length === 1) return [this.insert(list[0])];
    return this.tx(() => list.map((it) => this.insert(it)));
  }
  /** [0.22.4 · B2b] 把 fn 包进一个事务，支持嵌套（内层既不开也不提交）。
   *  `BEGIN IMMEDIATE` 会立刻拿写锁 —— fn 里不要做慢活（网络、目录遍历），
   *  单批别超过几千条，否则同库的其他连接要一起吃满 busy_timeout(5s)。
   *  fn 抛错时整批回滚，异常原样抛出（调用方拿得到原始原因）。 */
  tx(fn) {
    const epoch = this.__txEpoch ?? 0;
    const depth = (this.__txDepth ?? 0) + 1;
    this.__txDepth = depth;
    // 注意 p() 返回的是 {run,get,all} 包装对象，不是执行结果 —— 必须显式 .run()。
    // 少了这个 .run() 会「prepare 了但没执行」，isTransaction 仍是 false：
    // 既不回滚也不提速，而所有判据看起来都像「事务生效了但没用」，极难查。
    // [local-patch 2026-12-11 P1-1] BEGIN 必须放在 try 内：原先它在 try 之外，BEGIN 抛错时
    // __txDepth 停在 1 且没有分支归零，之后所有 tx() 都走内层分支（不 BEGIN / 不 COMMIT /
    // 出错也不 ROLLBACK），静默退化成逐条自动提交，只有下一次 p() 重连才自愈。
    // [0.62.11 · P1-1] 中途重连同样会让这一批整段作废：p() 已把深度归零并换过连接，
    // 这里再减就成 -1；所以按纪元判断这一帧还在不在，不在就明说没提交，别报成功。
    try {
      if (depth === 1) this.p("BEGIN IMMEDIATE").run();
      const out = fn();
      if ((this.__txEpoch ?? 0) !== epoch) {
        throw new Error("transaction lost: 事务进行中连接被重连，SQLite 已回滚这一批；本次写入没有整批提交，请重试");
      }
      this.__txDepth = depth - 1;
      if (this.__txDepth === 0) this.p("COMMIT").run();
      return out;
    } catch (err) {
      if ((this.__txEpoch ?? 0) === epoch) {
        this.__txDepth = Math.max(0, depth - 1);
        if (this.__txDepth === 0) {
          try {
            this.p("ROLLBACK").run();
          } catch {
          }
        }
      }
      throw err;
    }
  }
  /** 跨表定位（UUID 全局唯一，扫描全部表）。id 支持 8 位前缀匹配
   *  （快照/检索结果给的是截断 id；前缀碰撞时取第一个）。 */
  findById(id) {
    const prefix = id.length < 36;
    for (const level of LEVELS) {
      // [local-patch 2026-12-11 P3-1] 前缀匹配原来用 `id LIKE '<id>%'`：入参里的 `%` / `_` 会被当成通配符，
      // 传一个 `%` 就能命中整层。改按长度截断比较，语义就是纯前缀，也不需要 ESCAPE。
      const r = prefix
        ? this.p(`SELECT * FROM ${level} WHERE substr(id, 1, ?) = ?`).get(id.length, id)
        : this.p(`SELECT * FROM ${level} WHERE id = ?`).get(id);
      if (r) return { row: this.fromRow(level, r), level };
    }
    return void 0;
  }
  /** 短 id 全量解析（#62）：返回全部前缀命中（跨表）。findById 首条语义只配只读展示；
   *  写路径必须走这里做歧义拒绝——findById 首条 + 拿解析出的全 id 去 update，会绕过
   *  update 内部的 LIKE 歧义守卫，静默改错条目。 */
  findByIdAll(id) {
    const prefix = id.length < 36;
    const out = [];
    for (const level of LEVELS) {
      const rows = prefix
        ? this.p(`SELECT * FROM ${level} WHERE substr(id, 1, ?) = ?`).all(id.length, id)
        : this.p(`SELECT * FROM ${level} WHERE id = ?`).all(id);
      for (const r of rows) out.push({ row: this.fromRow(level, r), level });
    }
    return out;
  }
  update(level, id, patch) {
    const sets = [];
    const args = [];
    const push = (col, val) => {
      sets.push(`${col} = ?`);
      args.push(val);
    };
    if (patch.content !== void 0) push("content", patch.content);
    if (patch.title !== void 0) push("title", patch.title);
    // [0.51.3 · 长文文档] 允许把已有条目挂到某篇文档，或改文档标题；空串清除归属。
    if (patch.doc_id !== void 0) push("doc_id", patch.doc_id === "" ? null : patch.doc_id);
    if (patch.doc_title !== void 0) push("doc_title", patch.doc_title === "" ? null : patch.doc_title);
    if (patch.importance !== void 0) push("importance", patch.importance);
    if (patch.keywords !== void 0) push("keywords", JSON.stringify(patch.keywords));
    if (patch.status !== void 0) push("status", patch.status);
    if (patch.corrected !== void 0 && level === "lesson") push("corrected", patch.corrected);
    if (patch.project !== void 0 && (level === "project" || level === "fact" || level === "lesson" || level === "rules")) {
      push("project", patch.project);
    }
    if (patch.subcategory !== void 0 && level === "project") push("subcategory", patch.subcategory);
    if (patch.goal !== void 0 && level === "topic") push("goal", patch.goal);
    if (patch.project !== void 0 && level === "topic") push("project", patch.project);
    if (sets.length === 0) return false;
    push("updated_at", Date.now());
    let targetId = id;
    if (id.length < 36) {
      const matches = this.p(`SELECT id FROM ${level} WHERE substr(id, 1, ?) = ?`).all(id.length, id);
      if (matches.length > 1) {
        console.warn(`[meow-memory] update \u62D2\u7EDD\u6B67\u4E49\u77ED id\uFF1A${level} \u524D\u7F00 "${id}" \u547D\u4E2D ${matches.length} \u884C\uFF0C\u8BF7\u7528\u5B8C\u6574 id`);
        return false;
      }
      if (matches.length === 0) return false;
      targetId = matches[0].id;
    }
    const priorRaw = this.p(`SELECT * FROM ${level} WHERE id = ?`).get(targetId);
    const prior = priorRaw ? this.fromRow(level, priorRaw) : null;
    const res = this.p(`UPDATE ${level} SET ${sets.join(", ")} WHERE id = ?`).run(...args, targetId);
    if (res.changes > 0) {
      this.__mutRev += 1;
      // [0.44.0 · 时间有效版本] 只记语义字段的变化：hit_count / last_accessed_at 每检索一次就动，
      // 把它们算进去会让版本账变成访问日志，as_of 取到的“当时版本”全是噪声。
      try {
        if (prior) {
          const next = { ...prior };
          for (const key of VALIDITY_SEMANTIC) {
            if (patch[key] !== void 0) next[key] = patch[key];
          }
          const changed = VALIDITY_SEMANTIC.some(
            (key) => JSON.stringify(prior[key] ?? null) !== JSON.stringify(next[key] ?? null),
          );
          if (changed) saveValidityChange(this, prior, next);
        }
      } catch {
        // 版本账是保险，不是写入前置条件：记不上也绝不能让这次更新失败。
      }
    }
    return res.changes > 0;
  }
  list(level, opts = {}) {
    const where = [];
    const args = [];
    if (opts.status) {
      where.push("status = ?");
      args.push(opts.status);
    }
    if (opts.project !== void 0 && (level === "project" || level === "fact" || level === "lesson" || level === "rules")) {
      where.push("project = ?");
      args.push(opts.project);
    }
    const sql = `SELECT * FROM ${level}${where.length ? " WHERE " + where.join(" AND ") : ""} ORDER BY created_at DESC`;
    // [0.22.4 · B3] 检索前把七张表整读一遍是唯一的固定大开销（副本实测 12.66ms/问，
    // SQL 63% + fromRow 37%），而库在一轮对话里通常一个字都没变——表没变就把上一次的
    // 行数组还回去。返回 slice()：调用方 push/sort 的是自己的数组，缓存那份不受影响。
    const key = `${level}|${opts.status ?? ""}|${opts.project ?? ""}`;
    const dv = this.__dataVersion();
    if (dv >= 0) {
      const hit = this.__listCache.get(key);
      if (hit !== void 0 && hit.rev === this.__mutRev && hit.dv === dv) return hit.rows.slice();
    }
    const rows = this.p(sql).all(...args).map((r) => this.fromRow(level, r));
    if (dv >= 0) {
      if (this.__listCache.size >= 32) this.__listCache.clear();
      this.__listCache.set(key, { level, rev: this.__mutRev, dv, rows });
    }
    return rows.slice();
  }
  /** 全部 active 条目（dream / 注入用），按 level 分组。 */
  allActive() {
    const out = {};
    for (const level of LEVELS) out[level] = this.list(level, { status: "active" });
    return out;
  }
  /** 可检索条目：active 全部；project.subcategory='todo' 的 stale 视为 done 参与检索。
   *  （用户拍板：todo 过时=finish 可检索，其他类别过时不检索。） */
  listSearchable(level) {
    const active2 = this.list(level, { status: "active" });
    if (level !== "project") return active2;
    const todoDone = this.p(`SELECT * FROM project WHERE status = 'stale' AND subcategory = 'todo'`).all().map((r) => this.fromRow("project", r));
    return [...active2, ...todoDone];
  }
  /** [macro-fusion 0.2.123] 同层相邻行：一条记忆常常只是「对话里的一个回合」，单看它一句
   *  会答错，前一句/后一句才是它的意思。离线台实测（LoCoMo 1,540 题，真引擎）：只排单条
   *  hit@20 0.7526、MRR 0.4792；把命中扩成前后各 1 条的窗口后 hit@20 0.8656、MRR 0.5856，
   *  前后各 2 条到 0.9182——这是「把命中当窗口」而不是「把分数调高」，排序与分数一个字没动。
   *  只读同层、按 rowid 相邻（写入顺序）取 active 行，不跨层：跨层会把 fact 和 lesson
   *  拼成一句话，读起来像同一个人说的。 */
  // [local-patch 2026-12-13 P71] hidden 必须一起进来：邻居是「同层 rowid 相邻」，不是「同一个人写的」。
  // 不传时按「没有隐藏账」处理（老调用点行为不变），传了就在取行处剔掉——渲染层拿到的就是干净的。
  // [local-patch 2026-12-13 P97] as_of 回溯时邻居也要按那一刻取：否则「当时」的回执里
  // 会带上回溯时刻之后才写下的邻居，读者会把它当成当时就存在。
  adjacentWindows(entries, span = 1, hidden = null, asOfMs = null) {
    const out = new Map();
    const n = Math.min(3, Math.max(0, Math.trunc(Number(span)) || 0));
    if (n === 0) return out;
    for (const e of entries) {
      const table = String(e?.level ?? "");
      if (!Object.prototype.hasOwnProperty.call(SCHEMAS, table)) continue;
      const rid = Number(this.p(`SELECT rowid AS rid FROM ${table} WHERE id = ?`).get(e.id)?.rid);
      if (!Number.isFinite(rid)) continue;
      const slim = (rows) =>
        rows
          .filter((r) => !isHidden(hidden, r.id))
          .map((r) => {
            const at = asOfMs === null ? null : validityAt(this, r.id, asOfMs, { ensure: false });
            if (asOfMs !== null && (!at || Number(r.created_at) > asOfMs)) return null;
            return {
              id: String(r.id ?? ""),
              level: table,
              content: String((at ?? r).content ?? ""),
              day: stampDay(Number((at ?? r).updated_at) || Number(r.updated_at)),
            };
          })
          .filter((r) => r !== null)
          .map((r) => {
            // [local-patch 2026-12-13 P71] 与 P26/P69 同口径：按码点切，别把 emoji 劈成半个代理对。
            // [local-patch 2026-12-13 P95] 邻居正文截到 CTX_CHARS 却不带省略号，读者会把半句当整句。
            const full = String(r.content ?? "");
            const chars = Array.from(full);
            return { ...r, content: chars.length > CTX_CHARS ? safeCut(full, CTX_CHARS - 1) + "…" : full };
          });
      // status 收紧到 active：把已作废的邻居拼进上下文，等于让一段被推翻的话重新开口。
      const before = slim(
        this.p(`SELECT id, content, updated_at, created_at FROM ${table} WHERE rowid < ? AND rowid >= ? AND status = 'active' ORDER BY rowid DESC`).all(rid, rid - n),
      );
      const after = slim(
        this.p(`SELECT id, content, updated_at, created_at FROM ${table} WHERE rowid > ? AND rowid <= ? AND status = 'active' ORDER BY rowid`).all(rid, rid + n),
      );
      if (before.length > 0 || after.length > 0) out.set(String(e.id), { before, after });
    }
    return out;
  }
  bumpHit(level, id) {
    this.p(`UPDATE ${level} SET hit_count = hit_count + 1, last_accessed_at = ? WHERE id = ?`).run(
      Date.now(),
      id
    );
    this.__syncCounter(level, id, "hit_count");
  }
  /** [macro-fusion 0.4.0] 真被 read 打开一次。与 bumpHit 分开记：
   *  检索命中不等于读——命中只证明「排进了候选」，读过才证明「这段正文进过上下文」。
   *  体检的 unused 判的是后者（hit_count > 0 且 read_count = 0）。 */
  bumpRead(level, id) {
    this.p(`UPDATE ${level} SET read_count = read_count + 1, last_accessed_at = ? WHERE id = ?`).run(
      Date.now(),
      id
    );
    this.__syncCounter(level, id, "read_count");
  }
  count(level) {
    const row = this.p(`SELECT COUNT(*) AS n FROM ${level}`).get();
    return row.n;
  }
  /** 全部出现过（含已过时）的项目名：project/fact/lesson/topic/rules 五表的 project 列并集
   *  （多值逗号分隔展开；全局标记不是项目，projectList 已排除）。供记忆导引列出"用户的所有 project"。 */
  listProjectNames() {
    const names = /* @__PURE__ */ new Set();
    for (const level of ["project", "fact", "lesson", "topic", "rules"]) {
      const rows = this.p(`SELECT project FROM ${level} WHERE project IS NOT NULL AND project != ''`).all();
      for (const r of rows) for (const n of projectList(r.project)) names.add(n);
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }
  logDream(summary, changes, note = "") {
    this.db.prepare("INSERT INTO dream_log (run_at, summary, changes, note) VALUES (?, ?, ?, ?)").run(Date.now(), summary, JSON.stringify(changes), note);
  }
  recentDream(hours) {
    const row = this.db.prepare("SELECT run_at FROM dream_log ORDER BY run_at DESC LIMIT 1").get();
    if (!row) return false;
    return Date.now() - row.run_at < hours * 36e5;
  }
  /** [macro-fusion 0.2.97] 最近几次 dream 的账本（面板只读这个，不靠猜）：changes 里 0.2.96 起的
   *  plan 就是那一轮的规模。changes 坏行照样出一行（plan=null），别让一行坏账吞掉整本账。 */
  recentDreams(limit = 5) {
    const asked = Math.trunc(Number(limit));
    const n = Math.min(50, Math.max(1, Number.isFinite(asked) && asked > 0 ? asked : 5));
    const rows = this.db.prepare("SELECT run_at, summary, changes, note FROM dream_log ORDER BY run_at DESC LIMIT ?").all(n);
    return rows.map((r) => {
      let changes = null;
      try {
        changes = JSON.parse(String(r.changes ?? ""));
      } catch {
        changes = null;
      }
      return { runAt: Number(r.run_at) || 0, summary: String(r.summary ?? ""), changes, note: String(r.note ?? "") };
    });
  }
  /** [macro-fusion 0.2.100] 账本分页：一页几条、从第几条开始。行里带 rowid（面板只当内部句柄，
   *  对外仍按「第 k 近」说话），并给同 run_at 一个稳定的次序（rowid DESC），否则翻页会漏条/重条。 */
  // [macro-fusion 0.2.105] 再收 since / until（毫秒，闭区间）：问「这几天整理得怎么样」以前只能翻页数条。
  // 时间条件也必须留在 SQL 里，理由与项目筛同款——搬出去算，「第几页」和「一共几条」就各有一套了。
  recentDreamsPage(limit = 5, offset = 0, project = "", since = 0, until = 0, hidden = null) {
    const askedLimit = Math.trunc(Number(limit));
    const n = Math.min(50, Math.max(1, Number.isFinite(askedLimit) && askedLimit > 0 ? askedLimit : 5));
    const askedOffset = Math.trunc(Number(offset));
    const skip = Number.isFinite(askedOffset) && askedOffset > 0 ? askedOffset : 0;
    // [macro-fusion 0.2.101] 按项目段筛：SQL 里筛，不搬到 JS 里再挑——否则「第几页」和
    // 「一共几条」会各算一套，翻页就漏条。
    // [macro-fusion 0.2.102] 再补 je.type='text'：老账本里 projects 是数字，别让数字被当成名字。
    const name = String(project ?? "").trim();
    const from = Number(since);
    const to = Number(until);
    const parts = [];
    const args = [];
    if (name !== "") {
      parts.push(
        "json_valid(changes) AND EXISTS (SELECT 1 FROM json_each(json_extract(dream_log.changes, '$.plan.projects')) WHERE json_each.type = 'text' AND json_each.value = ?)",
      );
      args.push(name);
    }
    // run_at 是毫秒时间戳，闭区间：since 当天 0 点、until 当天 23:59:59.999 都算在内。
    if (Number.isFinite(from) && from > 0) {
      parts.push("run_at >= ?");
      args.push(Math.trunc(from));
    }
    if (Number.isFinite(to) && to > 0) {
      parts.push("run_at <= ?");
      args.push(Math.trunc(to));
    }
    const hiddenFilter = dreamHiddenSql(hidden, "", this);
    if (hiddenFilter.sql !== "") {
      parts.push(hiddenFilter.sql);
      args.push(...hiddenFilter.args);
    }
    const where = parts.length === 0 ? "" : "WHERE " + parts.join(" AND ");
    const sql = "SELECT rowid AS id, run_at, summary, changes, note FROM dream_log " + where + " ORDER BY run_at DESC, rowid DESC LIMIT ? OFFSET ?";
    const rows = this.db.prepare(sql).all(...args, n, skip);
    return rows.map((r) => {
      let changes = null;
      try {
        changes = JSON.parse(String(r.changes ?? ""));
      } catch {
        changes = null;
      }
      return {
        id: Number(r.id) || 0,
        runAt: Number(r.run_at) || 0,
        summary: String(r.summary ?? ""),
        changes,
        note: String(r.note ?? ""),
      };
    });
  }
  dreamCount() {
    const row = this.db.prepare("SELECT COUNT(*) AS n FROM dream_log").get();
    return Number(row?.n) || 0;
  }
  /** [macro-fusion 0.2.105] 账本最早 / 最新一条的时间（毫秒）。筛空了要靠它说清「这段时间里没有」
   *  与「账本里根本没有这段」——不给这两个数，读者只能把空结果读成「整理没发生过」。 */
  dreamsSpan(hidden = null) {
    // [local-patch 2026-12-20 P645] 覆盖范围也是账本统计，不能拿别人的 private 记录来报日期。
    const hf = dreamHiddenSql(hidden, "dream_log.", this);
    const extra = hf.sql === "" ? "" : " WHERE " + hf.sql;
    const row = this.db.prepare("SELECT MIN(run_at) AS a, MAX(run_at) AS b FROM dream_log" + extra).get(...hf.args);
    return { first: Number(row?.a) || 0, last: Number(row?.b) || 0 };
  }
  /** [macro-fusion 0.2.101] 账本按项目段筛：project 为空就是全账本。
   *  项目名在 changes.plan.projects 里（JSON 数组），所以走 json_each；坏行先被 json_valid 挡掉，
   *  不许让一行坏账把整条查询带崩，也不许把它悄悄算成「匹配」。 */
  // [macro-fusion 0.2.105] 带 since / until 时 total 也必须是筛后的数（否则翻到第二页就空）。
  dreamCountOf(project = "", since = 0, until = 0, hidden = null) {
    const name = String(project ?? "").trim();
    const from = Number(since);
    const to = Number(until);
    const parts = [];
    const args = [];
    if (name !== "") {
      parts.push(
        "json_valid(changes) AND EXISTS (SELECT 1 FROM json_each(json_extract(dream_log.changes, '$.plan.projects')) WHERE json_each.type = 'text' AND json_each.value = ?)",
      );
      args.push(name);
    }
    if (Number.isFinite(from) && from > 0) {
      parts.push("run_at >= ?");
      args.push(Math.trunc(from));
    }
    if (Number.isFinite(to) && to > 0) {
      parts.push("run_at <= ?");
      args.push(Math.trunc(to));
    }
    const hiddenFilter = dreamHiddenSql(hidden, "dream_log.", this);
    if (hiddenFilter.sql !== "") {
      parts.push(hiddenFilter.sql);
      args.push(...hiddenFilter.args);
    }
    if (parts.length === 0) return this.dreamCount();
    const row = this.db.prepare("SELECT COUNT(*) AS n FROM dream_log WHERE " + parts.join(" AND ")).get(...args);
    return Number(row?.n) || 0;
  }
  /** [macro-fusion 0.2.101] 项目段的分布：每个项目在多少次账里出现过（次数降序、同数次按名字）。
   *  返回 total 是「一共几个不同的项目段」——只列前几条时，别把「没列出来」读成「没有」。
   *  [macro-fusion 0.2.102] 只认文本：0.2.96～0.2.101 写出来的账里 projects 是个数字，
   *  json_each 会把它摊成一行 value=3——那不是项目名，别让它出现在分布里冒充一个项目。 */
  dreamProjects(limit = 5, hidden = null) {
    const asked = Math.trunc(Number(limit));
    const n = Math.min(20, Math.max(1, Number.isFinite(asked) && asked > 0 ? asked : 5));
    const hf = dreamHiddenSql(hidden, "dream_log.", this);
    const extra = hf.sql === "" ? "" : " AND " + hf.sql;
    const rows = this.db
      .prepare(
        "SELECT je.value AS project, COUNT(*) AS n FROM dream_log, " +
          "json_each(json_extract(dream_log.changes, '$.plan.projects')) AS je " +
          "WHERE json_valid(dream_log.changes) AND je.type = 'text'" + extra + " GROUP BY je.value ORDER BY n DESC, je.value ASC LIMIT ?",
      )
      .all(...hf.args, n);
    const seen = this.db
      .prepare(
        "SELECT COUNT(DISTINCT je.value) AS n FROM dream_log, " +
          "json_each(json_extract(dream_log.changes, '$.plan.projects')) AS je " +
          "WHERE json_valid(dream_log.changes) AND je.type = 'text'" + extra,
      )
      .get(...hf.args);
    return {
      items: rows.map((r) => ({ project: String(r.project ?? ""), n: Number(r.n) || 0 })),
      total: Number(seen?.n) || 0,
    };
  }
  /** [macro-fusion 0.2.104] 账本行的稳定引用：id 是 dream_log.id（INTEGER PRIMARY KEY AUTOINCREMENT），
   *  只增不减、删了也不复用——「第几近」会随新账往下挪，这个号不挪，所以对外要有一个叫得住的名字。
   *  返回 {id, runAt, summary, changes, note}，没有这一行就 null（别拿「读不到」冒充「不存在」）。 */
  dreamById(id) {
    const asked = Math.trunc(Number(id));
    const key = Number.isFinite(asked) && asked > 0 ? asked : 0;
    if (key === 0) return null;
    const row = this.db.prepare("SELECT id, run_at, summary, changes, note FROM dream_log WHERE id = ?").get(key);
    if (!row) return null;
    let changes = null;
    try {
      changes = JSON.parse(String(row.changes ?? ""));
    } catch {
      changes = null;
    }
    return { id: Number(row.id) || 0, runAt: Number(row.run_at) || 0, summary: String(row.summary ?? ""), changes, note: String(row.note ?? "") };
  }
  /** [macro-fusion 0.2.104] 这一行现在排第几近（1 = 最新）。排序与 recentDreamsPage 必须同一把尺子
   *  （run_at DESC, id DESC），否则「引用」和「第几近」会指向不同的行。没有这一行返回 0。 */
  dreamRankOf(id, hidden = null) {
    const asked = Math.trunc(Number(id));
    const key = Number.isFinite(asked) && asked > 0 ? asked : 0;
    if (key === 0) return 0;
    const raw = this.db.prepare("SELECT id, run_at, summary, changes, note FROM dream_log WHERE id = ?").get(key);
    if (!raw) return 0;
    let changes = null;
    try {
      changes = JSON.parse(String(raw.changes ?? ""));
    } catch {
      changes = null;
    }
    if (dreamRowHidden({ summary: String(raw.summary ?? ""), note: String(raw.note ?? ""), changes }, hidden, this)) return 0;
    const at = Number(raw.run_at) || 0;
    const self = Number(raw.id) || 0;
    const hf = dreamHiddenSql(hidden, "dream_log.", this);
    const extra = hf.sql === "" ? "" : " AND " + hf.sql;
    const before = this.db
      .prepare("SELECT COUNT(*) AS n FROM dream_log WHERE (run_at > ? OR (run_at = ? AND id > ?))" + extra)
      .get(at, at, self, ...hf.args);
    return (Number(before?.n) || 0) + 1;
  }
  close() {
    // [0.22.4 · B4] 关库前让 SQLite 自己决定要不要更新统计：库变化大时它才 ANALYZE，
    // 平时几乎不干活。没有统计时规划器只能猜（实测 `SELECT * FROM fact WHERE status=? AND
    // project=?` 一路 SCAN + TEMP B-TREE），有了才可能选对路径。
    try {
      this.db.exec("PRAGMA optimize");
    } catch {
    }
    // [0.22.4 · B5] 把 WAL 并回主库并截断。默认的 autocheckpoint 只**复用** WAL 的页、
    // 不缩文件——真库 WAL 曾涨到 3.97MB（比主库 3.81MB 还大），会被一起备份、一起占盘。
    // TRUNCATE 在还有人读时收不干净，只是这次白跑，不影响关闭。
    try {
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } catch {
    }
    try {
      this.db.close();
    } catch {
    }
  }
  /** 子 agent / dream 用的只读快照：把一组行转成纯数据（无 db 依赖）。 */
  snapshot(level, opts = {}) {
    return this.list(level, opts);
  }
  // ── windows 窗口表（dream 判定：跨重启持久化） ───────────────────────────
  touchWindow(sessionId, workspace, eventTime) {
    this.db.prepare(`INSERT INTO windows (session_id, workspace, last_event_time, last_dream_time) VALUES (?, ?, ?, NULL)
        ON CONFLICT(session_id) DO UPDATE SET workspace = excluded.workspace, last_event_time = MAX(last_event_time, excluded.last_event_time)`).run(sessionId, workspace, eventTime);
  }
  setWindowDream(sessionId, time) {
    this.p(`UPDATE windows SET last_dream_time = ? WHERE session_id = ?`).run(time, sessionId);
  }
  /** 原子抢占 dream 租约（跨进程/实例防重复 start）：返回 true 表示抢占成功（可 start）。
   *  条件：无租约（owner IS NULL）或租约已过期（progress_at 超 leaseMs）。owner 只用于抢占判断 + 诊断；
   *  推进/收尾按「sessionId + 租约未过期」判定，不校验 owner。 */
  claimDream(sessionId, owner, T2, leaseMs) {
    this.db.prepare(`INSERT OR IGNORE INTO windows (session_id, workspace, last_event_time, last_dream_time) VALUES (?, NULL, 0, NULL)`).run(sessionId);
    const now = Date.now();
    return this.db.prepare(
      `UPDATE windows SET dream_owner = ?, dream_started_at = ?, dream_progress_at = ?, dream_group_idx = 0, dream_T = ?
           WHERE session_id = ? AND (dream_owner IS NULL OR dream_progress_at IS NULL OR dream_progress_at <= ?)`
    ).run(owner, now, now, T2, sessionId, now - leaseMs).changes === 1;
  }
  /** dream 收尾：清租约 + 记 last_dream_time（dream 完成时刻）。 */
  finishDream(sessionId, time) {
    this.db.prepare(`UPDATE windows SET dream_owner = NULL, dream_started_at = NULL, dream_progress_at = NULL, dream_group_idx = NULL, dream_T = NULL, last_dream_time = ? WHERE session_id = ?`).run(time, sessionId);
    this.clearDreamFailure(sessionId);
    this.delDreamMeta(`dreamplan:${sessionId}`);
    this.delDreamMeta(`dreamunsent:${sessionId}`); // [local-patch 2026-12-13 P151] 收尾/释放都清掉「没送出去的那一组」，别让它跨窗口重试
    this.delDreamMeta(`dreamresume:${sessionId}`);
  }
  /** dream 失败释放：只清租约，**不动 last_dream_time**——窗口保持「待整理」状态，
   *  下个检查周期 windowNeedsDream 仍成立即自动重试。
   *  与 finishDream 的语义区分：finish=完成/用户中止（封存，last_dream_time=收尾时刻）；
   *  release=执行失败（网络/服务瞬态故障，非用户意愿，2026-09-05 教训：把失败窗口
   *  按 aborted 封存会让一次断网整夜吞掉所有窗口的 dream 且永不重试）。 */
  releaseDream(sessionId) {
    this.db.prepare(`UPDATE windows SET dream_owner = NULL, dream_started_at = NULL, dream_progress_at = NULL, dream_group_idx = NULL, dream_T = NULL WHERE session_id = ?`).run(sessionId);
    this.delDreamMeta(`dreamplan:${sessionId}`);
    this.delDreamMeta(`dreamunsent:${sessionId}`);
    this.delDreamMeta(`dreamresume:${sessionId}`);
  }
  // ── dream 失败计数（issue #36）──────────────────────────────────────────────
  // 存 dream_meta（KV，跨实例/重启共享）：`dreamfail_c:<sid>` = 连续失败次数、
  // `dreamfail_t:<sid>` = 计数对应的整理范围 T。T 变了（窗口有新活动 → 新一轮整理
  // 范围不同）自动从 1 重计；dream 收尾（finishDream）清零。与 releaseDream 的
  // 「失败不封存、可重试」语义配套：失败只释放，连续达上限（DREAM_MAX_ATTEMPTS，
  // dream.ts）才封存止损——既不让一次故障静默吞掉整窗记忆，也不让持续性故障
  // 变成无限重试烧 token。
  /** 记一次 dream 失败，返回当前连续失败次数（同 T 累加，T 变化重计）。 */
  recordDreamFailure(sessionId, T2) {
    const prevT = this.p(`SELECT value FROM dream_meta WHERE key = ?`).get(`dreamfail_t:${sessionId}`);
    const prevC = this.p(`SELECT value FROM dream_meta WHERE key = ?`).get(`dreamfail_c:${sessionId}`);
    const count = prevT !== void 0 && prevT.value === T2 && prevC !== void 0 && typeof prevC.value === "number" && prevC.value >= 1 ? prevC.value + 1 : 1;
    this.db.prepare(`INSERT INTO dream_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(`dreamfail_t:${sessionId}`, T2);
    this.db.prepare(`INSERT INTO dream_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(`dreamfail_c:${sessionId}`, count);
    return count;
  }
  /** 清 dream 失败计数（finishDream 收尾时自动调用；一般无需手动调）。 */
  clearDreamFailure(sessionId) {
    this.p(`DELETE FROM dream_meta WHERE key = ?`).run(`dreamfail_t:${sessionId}`);
    this.p(`DELETE FROM dream_meta WHERE key = ?`).run(`dreamfail_c:${sessionId}`);
  }
  /** dream_meta 通用读写（KV，跨实例/重启共享）。当前用于轮次计划快照
   *  `dreamplan:<sid>`（#69）。 */
  setDreamMeta(key, value) {
    this.p(`INSERT INTO dream_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, value);
  }
  getDreamMeta(key) {
    const r = this.p(`SELECT value FROM dream_meta WHERE key = ?`).get(key);
    return typeof r?.value === "string" ? r.value : void 0;
  }
  delDreamMeta(key) {
    this.p(`DELETE FROM dream_meta WHERE key = ?`).run(key);
  }
  /** 是否有进行中/未收尾的 dream（租约存在，无论是否过期）。 */
  isDreamPending(sessionId) {
    const row = this.p(`SELECT dream_owner FROM windows WHERE session_id = ?`).get(sessionId);
    return row?.dream_owner != null;
  }
  /** 读窗口当前 dream 租约；无租约返回 null。 */
  getDreamLease(sessionId) {
    const row = this.db.prepare(`SELECT dream_owner, dream_started_at, dream_progress_at, dream_group_idx, dream_T FROM windows WHERE session_id = ?`).get(sessionId);
    if (!row || row.dream_owner == null) return null;
    return {
      owner: row.dream_owner,
      started_at: row.dream_started_at ?? 0,
      progress_at: row.dream_progress_at ?? 0,
      group_idx: row.dream_group_idx ?? 0,
      T: row.dream_T ?? 0
    };
  }
  /** CAS 推进租约：group_idx +1 并刷新心跳。多实例同收 turn-stopping 时只有一个成功。 */
  advanceDreamLease(sessionId, fromIdx, leaseMs) {
    const now = Date.now();
    return this.db.prepare(
      `UPDATE windows SET dream_group_idx = dream_group_idx + 1, dream_progress_at = ?
           WHERE session_id = ? AND dream_group_idx = ? AND dream_owner IS NOT NULL AND dream_progress_at > ?`
    ).run(now, sessionId, fromIdx, now - leaseMs).changes === 1;
  }
  /** 轮内租约心跳：只刷新 progress_at，不动 group_idx（推进仍归 advanceDreamLease 的 CAS）。
   *  安全性：只 touch 梦的活跃租约——finalize/release/abort 清租约后 changes=0，
   *  调用方据此自动停表，僵尸 dream 永远不会被心跳续命。 */
  touchDreamLease(sessionId) {
    return this.db.prepare(`UPDATE windows SET dream_progress_at = ? WHERE session_id = ? AND dream_owner IS NOT NULL`).run(Date.now(), sessionId).changes === 1;
  }
  // ── dream_skip 门控表（v0.16.0 跳过 dream → v0.30.0 升级为「记忆参与」三档门控，#38）──
  // 一行 = 一个窗口的门控状态：skip_dream（跳过整理：自动 dream + 自动反思）、
  // skip_inject（停止读入：首轮快照/命中/重注入/search/read 等读入口）、skip_write
  // （停止写入：普通轮的 remember/update；整理轮写入跟随整理档）。三档全 false 删行。
  /** 读某窗口的门控状态（无行 = 三档全开）。 */
  getMemoryScope(sessionId) {
    const row = this.db.prepare(`SELECT skip_dream, skip_inject, skip_write FROM dream_skip WHERE session_id = ?`).get(sessionId);
    if (row === void 0) return { dream: false, inject: false, write: false };
    return { dream: row.skip_dream === 1, inject: row.skip_inject === 1, write: row.skip_write === 1 };
  }
  /** 设置某窗口某档的开关；三档全 false 时删行（表只存有门槛的窗口）。
   *  新行显式插 0（DDL 的 DEFAULT 1 只服务于老行迁移——老行语义就是 dream 跳过）。 */
  setMemoryScopeField(sessionId, field, value) {
    const col = field === "dream" ? "skip_dream" : field === "inject" ? "skip_inject" : "skip_write";
    this.db.prepare(`INSERT INTO dream_skip (session_id, created_at, skip_dream, skip_inject, skip_write) VALUES (?, ?, 0, 0, 0) ON CONFLICT(session_id) DO NOTHING`).run(sessionId, Date.now());
    this.p(`UPDATE dream_skip SET ${col} = ? WHERE session_id = ?`).run(value ? 1 : 0, sessionId);
    const scope = this.getMemoryScope(sessionId);
    if (!scope.dream && !scope.inject && !scope.write) {
      this.p(`DELETE FROM dream_skip WHERE session_id = ?`).run(sessionId);
    }
  }
  /** 全部门控状态（client 全量对账用）。 */
  listMemoryScopes() {
    const rows = this.db.prepare(`SELECT session_id, skip_dream, skip_inject, skip_write FROM dream_skip
        WHERE skip_dream = 1 OR skip_inject = 1 OR skip_write = 1`).all();
    return rows.map((r) => ({ session_id: r.session_id, dream: r.skip_dream === 1, inject: r.skip_inject === 1, write: r.skip_write === 1 }));
  }
  /** 设置/清除某会话的跳过标记（v0.30.0 起委派门控表 dream 档；旧调用点/测试兼容）。 */
  setDreamSkip(sessionId, skip) {
    this.setMemoryScopeField(sessionId, "dream", skip);
  }
  /** 该会话是否被跳过自动 dream（只挡定时器自动触发；手动触发不受限）。 */
  isDreamSkipped(sessionId) {
    return this.getMemoryScope(sessionId).dream;
  }
  /** 全部被跳过的会话 id（client 全量对账用，v0.30.0 起为 dream 档子集）。 */
  listDreamSkips() {
    return this.listMemoryScopes().filter((s) => s.dream).map((s) => s.session_id);
  }
  // ── 全局检查门（dream 定时器防叠加） ─────────────────────────────────────
  // 根因：插件热重载/多实例并存时，dispose 未必清理旧 setInterval → 多个定时器
  // 叠加 → 检查频率远高于 checkMinutes，同一窗口被反复 start。检查动作本身
  // 必须幂等：DB 原子抢占"检查窗口"（minIntervalMs 内只有一个实例通过），
  // 与 startWindowDream 的 claimDream（start 幂等）+ recoverInterruptedDream
  // （中断自愈）组成三层防重复闭环。
  /** 原子抢占一次检查窗口：minIntervalMs 内只有一个调用方返回 true。 */
  claimCheckGate(minIntervalMs) {
    this.p(`INSERT OR IGNORE INTO dream_meta (key, value) VALUES ('last_check', 0)`).run();
    const now = Date.now();
    return this.db.prepare(`UPDATE dream_meta SET value = ? WHERE key = 'last_check' AND value <= ?`).run(now, now - minIntervalMs).changes === 1;
  }
  getWindow(sessionId) {
    return this.p(`SELECT * FROM windows WHERE session_id = ?`).get(sessionId);
  }
  listWindows() {
    return this.p(`SELECT * FROM windows ORDER BY last_event_time DESC`).all();
  }
  /** 本窗口建立的全部条目 id（dream 收尾：updated_at 批量写入用）。 */
  idsBySession(sessionId) {
    const out = [];
    for (const level of LEVELS) {
      const rows = this.p(`SELECT id FROM ${level} WHERE source_session = ?`).all(sessionId);
      for (const r of rows) out.push({ level, id: r.id });
    }
    return out;
  }
  /** 批量写记忆时间戳（dream 收尾：本窗口条目 updated_at = 窗口最后对话时间 T；
   *   MAX 防止覆盖 T 之后的 memory_update 刷新）。 */
  stampDream(sessionId, time) {
    let n = 0;
    for (const { level, id } of this.idsBySession(sessionId)) {
      n += this.p(`UPDATE ${level} SET updated_at = MAX(updated_at, ?) WHERE id = ?`).run(time, id).changes;
    }
    return n;
  }
  fromRow(level, r) {
    let keywords = [];
    try {
      keywords = JSON.parse(String(r.keywords ?? "[]"));
    } catch {
      keywords = [];
    }
    return {
      id: String(r.id),
      level,
      title: r.title == null ? null : String(r.title),
      content: String(r.content),
      importance: Number(r.importance ?? 1),
      keywords,
      status: String(r.status),
      corrected: Number(r.corrected ?? 0),
      project: r.project == null ? null : String(r.project),
      subcategory: r.subcategory == null ? null : String(r.subcategory),
      goal: r.goal == null ? null : String(r.goal),
      source_session: r.source_session == null ? null : String(r.source_session),
      // [0.51.3 · 长文文档] 同一篇文档的多条记忆共享 doc_id；null＝独立条目。
      doc_id: r.doc_id == null ? null : String(r.doc_id),
      doc_title: r.doc_title == null ? null : String(r.doc_title),
      hit_count: Number(r.hit_count ?? 0),
      // [macro-fusion 0.4.0] 真被 memory_read 打开过几次。老库补列前是 undefined → 0，
      // 所以「0 次」在这里永远是「没记过」，不是「记过但没读」——体检的 unused 靠这条区分。
      read_count: Number(r.read_count ?? 0),
      created_at: Number(r.created_at),
      updated_at: Number(r.updated_at),
      last_accessed_at: r.last_accessed_at == null ? null : Number(r.last_accessed_at)
    };
  }
};
var dbCache = /* @__PURE__ */ new Map();
// [local-patch 2026-12-13 P12] closeAllDbs() 关的是**这个进程里所有工作区**的库。一个进程
// 里可能同时活着多个插件实例（DSH 每个会话一个），一个会话收摊时关掉别人的库，会让别人
// 正在写的事务掉在「连接没了」上。用引用计数：最后一个实例退出时才真正收库。
var dbOwners = 0;
function getDb(workspace, dir = ".dsh-meow") {
  const path = assertSafeMemoryDbPath(workspace, dir);
  const key = `${workspace}\0${dir}`;
  let db = dbCache.get(key);
  if (!db) {
    const creating = !existsSync4(path);
    db = new MemoryDb(path, workspace, dir);
    if (creating) registerCreatedWorkspace(workspace, dir);
    dbCache.set(key, db);
  }
  return db;
}
function readDb(workspace, dir = ".dsh-meow") {
  const path = assertSafeMemoryDbPath(workspace, dir);
  return existsSync4(path) ? { db: getDb(workspace, dir), p: true } : { db: new MemoryDb(":memory:", void 0, dir), p: false };
}
function closeAllDbs() {
  for (const db of dbCache.values()) db.close();
  dbCache.clear();
}
function claimDbOwner() {
  dbOwners += 1;
}
function releaseDbOwner() {
  dbOwners = Math.max(0, dbOwners - 1);
  if (dbOwners <= 0) closeAllDbs();
}
function backupMemoryDb(workspace, dir = ".dsh-meow") {
  let tmp = "";
  try {
    const dbPath = assertSafeMemoryDbPath(workspace, dir);
    if (!existsSync4(dbPath)) return false;
    const bakPath = `${dbPath}.bak`;
    let dataMtime = statSync(dbPath).mtimeMs;
    const walPath = `${dbPath}-wal`;
    if (existsSync4(walPath)) dataMtime = Math.max(dataMtime, statSync(walPath).mtimeMs);
    if (existsSync4(bakPath) && statSync(bakPath).mtimeMs >= dataMtime) return false;
    // [local-patch 2026-12-17 P485] 并发备份不能共用一个固定的 .bak.tmp。
    tmp = `${bakPath}.${process.pid}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 10)}.tmp`;
    // [local-patch 2026-12-11 P2-1] VACUUM INTO 要求目标文件不存在；上一次失败留下的
    // .tmp 残留会让之后每次备份都在同一处静默失败，所以先清掉再试。
    try { unlinkSync(tmp); } catch { /* 不存在或删不掉：交给 vacuumInto 报错 */ }
    getDb(workspace, dir).vacuumInto(tmp);
    renameSync3(tmp, bakPath);
    return true;
  } catch (err) {
    if (tmp) { try { unlinkSync(tmp); } catch { /* 可能已被 rename 或本来没写成 */ } }
    // [local-patch 2026-12-11 P2-1] 备份失败原来完全无声，只返回 false，
    // 调用方因此看不出「备份连续几天没成功」。留一条可被日志抓到的警告。
    try { process.emitWarning(`meow-memory: backup failed for ${dir}: ${err && err.message || err}`); } catch { /* 警告发不出去也不影响主流程 */ }
    return false;
  }
}
var dreamWorkspace = null;
function getDreamWorkspace() {
  return dreamWorkspace;
}

// src/delegate.ts
function parseModelSpec(spec) {
  const trimmed = spec?.trim();
  if (!trimmed) return void 0;
  const idx = trimmed.indexOf("/");
  if (idx > 0 && idx < trimmed.length - 1) {
    return { provider: trimmed.slice(0, idx), model: trimmed.slice(idx + 1) };
  }
  return { model: trimmed };
}
var REFLECT_DELEGATE_MARKER = "\u3010\u8BB0\u5FC6\u53CD\u601D\u6807\u8BB0\u3011";
var DREAM_DELEGATE_MARKER = "\u3010\u8BB0\u5FC6\u6574\u7406\u6807\u8BB0\u3011";
var REFLECT_DONE_DELEGATE_MARKER = "\u3010\u8BB0\u5FC6\u53CD\u601D\u5B8C\u6210\u6807\u8BB0\u3011";

// src/defaults.ts
var DEFAULT_RULES_REVIEW_DAYS = 2;
var CONFIG_DEFAULTS = {
  enabled: true,
  projectDir: ".dsh-meow",
  hitTopK: 2,
  titleMax: 40,
  injectMaxChars: 0,
  // [macro-fusion 0.6.74] 压缩后重放的模式。lean（默认）：当前项目完整展开，其余项目只给目录；
  // full：逐位回到旧行为，把 readProjectQueried 里的每个项目都整段重灌。旧配置可显式设 full 回退。
  reinjectMode: "lean",
  // [macro-fusion 0.57.0] 注入编译器：legacy 逐位保留旧快照/全量项目段；compiler 只给宪法、目录和工作集，
  // 正文用 memory_read(id) 取。默认 legacy，避免升级即改变现有行为。
  injectMode: "legacy",
  // [macro-fusion 0.6.40] 命中闸门：低于此分的命中不注入（0 = 关，逐位等同旧行为）。
  // [macro-fusion 0.6.45] 0.45 → 0.35，标定见 INJECT_FLOOR_DEF 那一段（真库读数逐位相同、gold 召回 +2.9 点）。
  // 这里写死字面值而不是引 INJECT_FLOOR_DEF：本对象在模块求值时先于那一行执行。
  injectFloor: 0.35,
  // [macro-fusion 0.6.60] 问句降档系数（0–1，1 = 关）：带疑问词的问句按 injectFloor × 本系数判。
  // 实测真问句（「git push 在 pwsh 里卡住怎么办」）0.26–0.29，被 0.35 挡在门外；祈使句同分照旧挡。
  injectQuestionFloor: 0.6,
  // [macro-fusion 0.6.41] 单条正文上限（0 = 不限，逐位等同 0.6.40 的整条注入）。
  // 同样写死字面值：本对象求值早于 INJECT_BODY_MAX_DEF 那一行。
  injectBodyMax: 240,
  injectIndexLineCap: 200,
  injectIndexByteCap: 25600,
  // [macro-fusion 0.6.44] 会话累计预算（字；0 = 不限）：整个会话里命中注入一共允许多少字。
  // 与 injectMaxChars 是两层账——那个管「这一次注入多大」，这个管「一整个会话一共花多少」。
  injectSessionBudget: 0,
  // [macro-fusion 0.6.44] 同话题延续判定（0–1；1 = 关）：上一轮问句与本轮词面重合到这个程度，
  // 就只注入「明显更相关」的条目（见 injectRepeatBoost）。同 1264 行，写死字面值。
  injectRepeatSim: 0.25,
  // [macro-fusion 0.6.73] 陪跑线（0–1；0 = 关；默认 0.2）：第一名分数远超第二名时，第二名只是
  // 陪跑、不该占额度。标定见 buildHitInjection 闸③的注释。同 1264 行，写死字面值。
  injectMarginRatio: 0.2,
  reflect: true,
  reflectTurns: 7,
  autoMigrate: true,
  /** 全局目录选择：''=默认（平台用户主目录）；预设标记或绝对路径见 home-dir.ts。
   *  恢复默认写入 ''（而非删字段）=回落平台默认目录。 */
  homeDir: "",
  dream: {
    enabled: true,
    idleMinutes: 180,
    suppressWindows: [{ start: "09:00", end: "12:00" }, { start: "14:00", end: "18:00" }],
    suppressLeadMinutes: 15,
    checkMinutes: 15,
    timeZone: "Asia/Shanghai",
    rulesReviewDays: DEFAULT_RULES_REVIEW_DAYS
  },
  delegate: { model: "", effort: "" },
  /** 记忆库自动备份（#37 增量②，默认关）：开启后每次 dream 收尾把 memory.db
   *  快照轮转到 memory.db.bak（VACUUM INTO 一致性备份）。 */
  backup: { enabled: false },
  /** 工作区停用名单（#28）：列出的工作区（cwd 归一匹配）完全停用记忆——读/整理/写
   *  全部拒绝（含手动 /dream）。用于一次性任务的工作区，避免污染记忆库。 */
  disabledWorkspaces: [],
  // [macro-memory 0.17.0 · W3] 档位露出的独立回滚面（默认**开**：档位是 0.9.2 W1 起就在的
  // 既有行为，这里只是给它一条能单独关掉的路，关掉即逐位退回 0.9.1 的回执形状）。
  //
  // 语义边界有一条：**它管「说不说」，不管「怎么排」，也不管「算不算档」**。排序键 `_bandTmp`
  // 照旧当首键，关掉开关也不会改变任何一条命中的先后——`orderOf` 读的是 `_bandTmp`，与这里无关。
  // `_bandOut`（判据载体）照旧无条件写——切它等于把空手判定一起关掉（见 bandize 尾注那段事故）。
  // 关掉之后只有两处变化：`memory_search` 不给 `hits[].band`、头行不再缀「· 强/中/弱」。
  bandExpose: true,
  // [macro-memory 0.19.0 · W5 F5] 命中词：每条回执多一行「命中词：A、B」——问句里真正出现在这条
  // 记忆（标题 / 正文 / 关键词）里的词，按问句顺序、最长匹配优先，最多 6 个。
  //
  // 为什么默认**开**：分档只回答「强/中/弱」，不回答「凭什么」；这一行是唯一让人自己复核的证据。
  // 开销是每条命中一行十几字（W7 会统一算这笔账），关掉即逐位退回 0.18.0 的回执形状。
  // 它只管「说不说」，不影响任何一条命中的先后与分数（matched 是渲染期现算的，不进排序）。
  hitWords: true,
  // [macro-memory 0.19.0 · W5 F4] 否定识别：命中词前面紧挨着 不 / 没 / 别 / 未 / 无 / 勿 / 甭 /
  // not / never / no 的那条，分数乘 0.85 并就地重排——「我不吃辣」不该排在「我爱吃辣」前面。
  //
  // 与 bandExpose / hitWords 不同，这个开关**管排序**：关掉之后顺序与回执逐位退回 0.18.0
  // （阻尼不施加、`negated` 字段不出现）。判据是窄的（只认紧邻），代价也因此有界：
  // 判不出就不打标，宁可漏、不误伤。
  negationBoost: true,
  // [macro-memory 0.19.0 · W5 F5] 会话上下文两段式：`contextExpand:false` 逐位退回 0.19.0 之前的单段路；
  // `contextWindow` 是拼进来的邻轮半径（0 = 关，4 = 出厂：F45 起由 2 调到 4，理由见 `CONTEXT_WIN`）。
  contextExpand: true,
  contextWindow: 4,
  // [0.29.0 · P1] 出口形态：`"turn"`（出厂）= 每条命中只给**自己那一轮**的正文，邻域仅参与打分；
  // `"blob"` = 旧行为（第二段命中的 content 是 ±win 轮拼成的邻域全文）。两条形态的排序逐位相同
  // （重排模型取文本走 `pairText(byId.get(hit.id))`，吃的是原始 docs，从来不吃拼接块；200 题含
  // rerank 实测 ids+scores 200/200 全等），所以这是纯展示修复。回退面 `MEOW_CONTEXT_TEXT=blob`。
  contextText: "turn",
  // [macro-memory 0.17.0 · W3] 空手判定的行为开关（默认**关**，见 docs/PLAN-COMMERCIAL.md §1.4）。
  // 关着时 `verdictOf` 照样算（只读测量，计划 §1.2 B 第 1 步）——它只决定「要不要按绝对分线
  // 把拿不准的结果收掉」，不决定「要不要描述这一问属于哪一路空手」。
  emptyGuard: false
};
function factoryDefaultOf(spec) {
  const scope = spec.sub === void 0 ? CONFIG_DEFAULTS : CONFIG_DEFAULTS[spec.sub];
  if (scope === void 0 || scope === null || typeof scope !== "object") return void 0;
  return scope[spec.key];
}

// src/migrate-v0.ts
import { zstdCompressSync, zstdDecompressSync, constants } from "node:zlib";
import { readdirSync as readdirSync3, readFileSync as readFileSync4, writeFileSync as writeFileSync3, existsSync as existsSync5, mkdirSync as mkdirSync4, copyFileSync, renameSync as renameSync4, statSync as statSync2 } from "node:fs";
import { join as join5, relative, dirname as dirname4 } from "node:path";
import { homedir as homedir2 } from "node:os";
var PLUGIN = "meow-memory";
var META_SECTION_NAME = "__meta__";
var PLUGIN_MARKER = `"plugin":"${PLUGIN}"`;
var MEMORY_KEY = '"memory":';
var SECTIONS_KEY = '"sections":[';
var STATE_FILE = "migrate-v0-state.json";
var ZSTD_MAGIC = 4247762216;
var CHECKSUM_OPTIONS = { params: { [constants.ZSTD_c_checksumFlag]: 1 } };
function statePath() {
  return join5(activeHomeDir(), STATE_FILE);
}
function readMigrateState() {
  try {
    return JSON.parse(readFileSync4(statePath(), "utf8"));
  } catch {
    return {};
  }
}
function writeMigrateState(state) {
  const p = statePath();
  mkdirSync4(dirname4(p), { recursive: true });
  writeFileSync3(p, JSON.stringify(state, null, 1), "utf8");
}
function scanFrames(buf) {
  const frames = [];
  let offset = 0;
  while (offset < buf.length) {
    const start = offset;
    if (buf.length - offset < 4) throw new Error("torn frame header");
    if (buf.readUInt32LE(offset) !== ZSTD_MAGIC) throw new Error(`invalid frame magic at byte ${offset}`);
    offset += 4;
    if (offset === buf.length) throw new Error("torn frame after magic");
    const descriptor = buf.readUInt8(offset);
    offset += 1;
    if ((descriptor & 24) !== 0) throw new Error("reserved frame-header bit");
    const contentSizeFlag = descriptor >>> 6;
    const singleSegment = (descriptor & 32) !== 0;
    const checksum = (descriptor & 4) !== 0;
    const dictionaryFlag = descriptor & 3;
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag;
    const contentSizeBytes = contentSizeFlag === 0 ? singleSegment ? 1 : 0 : 1 << contentSizeFlag;
    const remainingHeaderBytes = (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes;
    if (buf.length - offset < remainingHeaderBytes) throw new Error("torn frame header fields");
    offset += remainingHeaderBytes;
    for (; ; ) {
      if (buf.length - offset < 3) throw new Error("torn block header");
      const blockHeader = buf.readUIntLE(offset, 3);
      offset += 3;
      const lastBlock = (blockHeader & 1) !== 0;
      const blockType = blockHeader >>> 1 & 3;
      const blockSize = blockHeader >>> 3;
      if (blockType === 3) throw new Error("reserved block type");
      const payloadBytes = blockType === 1 ? 1 : blockSize;
      if (buf.length - offset < payloadBytes) throw new Error("torn block payload");
      offset += payloadBytes;
      if (lastBlock) break;
    }
    if (checksum) {
      if (buf.length - offset < 4) throw new Error("torn checksum");
      offset += 4;
    }
    frames.push({ start, end: offset });
  }
  return frames;
}
function decompressAllFrames(buf) {
  const frames = scanFrames(buf);
  const parts = [];
  for (const f of frames) parts.push(zstdDecompressSync(buf.subarray(f.start, f.end)));
  return Buffer.concat(parts);
}
var compressFrame = (input) => zstdCompressSync(input, CHECKSUM_OPTIONS);
function collectPluginMemories(node, hits) {
  if (Array.isArray(node)) {
    for (const v of node) collectPluginMemories(v, hits);
    return;
  }
  if (node && typeof node === "object") {
    const o = node;
    if (o.kind === "plugin" && o.plugin === PLUGIN && Object.prototype.hasOwnProperty.call(o, "memory")) {
      hits.push({ form: o.form, memory: o.memory });
    }
    for (const k of Object.keys(o)) collectPluginMemories(o[k], hits);
  }
}
function balancedObjectAt(line, fromIdx) {
  const objStart = line.lastIndexOf("{", fromIdx);
  if (objStart < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = objStart; i < line.length; i++) {
    const ch = line[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") {
      depth--;
      if (depth === 0) return { objStart, objText: line.slice(objStart, i + 1) };
    }
  }
  return null;
}
function balancedValueEnd(text, valueStart) {
  let depth = 0, inStr = false, esc = false;
  for (let i = valueStart; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") {
      if (depth === 0) return i;
      depth--;
      if (depth === 0) return i + 1;
    } else if (ch === "," && depth === 0) return i;
  }
  return -1;
}
function locateNextMemory(out) {
  let searchFrom = 0;
  for (let guard = 0; guard < 50; guard++) {
    const pluginIdx = out.indexOf(PLUGIN_MARKER, searchFrom);
    if (pluginIdx < 0) return null;
    searchFrom = pluginIdx + 1;
    const obj = balancedObjectAt(out, pluginIdx);
    if (!obj) continue;
    let parsedObj;
    try {
      parsedObj = JSON.parse(obj.objText);
    } catch {
      continue;
    }
    if (!parsedObj || parsedObj.plugin !== PLUGIN || !Object.prototype.hasOwnProperty.call(parsedObj, "memory")) continue;
    const memKeyRel = obj.objText.indexOf(MEMORY_KEY);
    if (memKeyRel < 0) continue;
    const valStartRel = memKeyRel + MEMORY_KEY.length;
    const valEndRel = balancedValueEnd(obj.objText, valStartRel);
    if (valEndRel < 0) continue;
    const valueText = obj.objText.slice(valStartRel, valEndRel);
    const hasSections = Array.isArray(parsedObj.sections);
    let sectionsInsertAt = -1;
    let sectionsEmpty = false;
    if (hasSections) {
      const sKeyRel = obj.objText.indexOf(SECTIONS_KEY, valEndRel);
      if (sKeyRel < 0) return { memoryStart: -1, memoryEnd: -1, valueText: "", hasSections, sectionsInsertAt: -1, sectionsEmpty, refusal: "sections-array-but-no-key-after-memory" };
      sectionsInsertAt = obj.objStart + sKeyRel + SECTIONS_KEY.length;
      sectionsEmpty = out[sectionsInsertAt] === "]";
      if (sectionsInsertAt < obj.objStart + valEndRel) return { memoryStart: -1, memoryEnd: -1, valueText: "", hasSections, sectionsInsertAt: -1, sectionsEmpty, refusal: "sections-before-memory" };
    }
    return { memoryStart: obj.objStart + memKeyRel, memoryEnd: obj.objStart + valEndRel, valueText, hasSections, sectionsInsertAt, sectionsEmpty, form: parsedObj.form };
  }
  return null;
}
function removeMemberAt(line, memStart, memEnd) {
  if (line[memEnd] === ",") return line.slice(0, memStart) + line.slice(memEnd + 1);
  if (line[memStart - 1] === ",") return line.slice(0, memStart - 1) + line.slice(memEnd);
  return line.slice(0, memStart) + line.slice(memEnd);
}
function migrateLine(line) {
  if (!line.includes(PLUGIN_MARKER) || !line.includes(MEMORY_KEY)) return { line, changed: 0 };
  let parsed;
  try {
    parsed = JSON.parse(line);
  } catch {
    return { line, changed: 0, note: "unparsable-line" };
  }
  const pre = [];
  collectPluginMemories(parsed, pre);
  if (pre.length === 0) return { line, changed: 0 };
  const preCanons = new Set(pre.map((p) => JSON.stringify(p.memory)));
  let out = line;
  let changed = 0;
  for (let guard = 0; guard < 10; guard++) {
    const loc = locateNextMemory(out);
    if (!loc) break;
    if (loc.refusal) return { line, changed, note: "refused:" + loc.refusal };
    let memVal;
    try {
      memVal = JSON.parse(loc.valueText);
    } catch {
      return { line, changed, note: "memory-value-unparsable" };
    }
    if (!preCanons.has(JSON.stringify(memVal))) return { line, changed, note: "byte-structure-mismatch" };
    if (loc.hasSections) {
      if (loc.form !== "snapshot") return { line, changed, note: "sections-with-form-" + loc.form };
      const metaSection = `{"name":"${META_SECTION_NAME}","text":${JSON.stringify(loc.valueText)}}`;
      out = out.slice(0, loc.sectionsInsertAt) + metaSection + (loc.sectionsEmpty ? "" : ",") + out.slice(loc.sectionsInsertAt);
      out = removeMemberAt(out, loc.memoryStart, loc.memoryEnd);
    } else if (loc.form === "notice") {
      out = removeMemberAt(out, loc.memoryStart, loc.memoryEnd);
    } else {
      return { line, changed, note: "unsupported-form-" + loc.form };
    }
    changed++;
  }
  if (changed === 0) return { line, changed: 0, note: "located-but-not-migrated" };
  let reparsed;
  try {
    reparsed = JSON.parse(out);
  } catch {
    return { line, changed: 0, note: "post-parse-failed" };
  }
  const leftover = [];
  collectPluginMemories(reparsed, leftover);
  if (leftover.length > 0) return { line, changed: 0, note: "post-memory-remains" };
  return { line: out, changed };
}
function listSessionFiles(home) {
  const files = [];
  for (const rootName of ["sessions", "archived-sessions"]) {
    const root = join5(home, rootName);
    if (!existsSync5(root)) continue;
    for (const proj of readdirSync3(root)) {
      const projDir = join5(root, proj);
      let st;
      try {
        st = statSync2(projDir);
      } catch {
        continue;
      }
      if (!st.isDirectory()) continue;
      for (const sid of readdirSync3(projDir)) {
        const f = join5(projDir, sid, "session.jsonl.zstd");
        if (existsSync5(f)) files.push(f);
      }
    }
  }
  return files;
}
function backupPathFor(home, file) {
  const rel = relative(home, file);
  if (rel.startsWith("..")) return file + ".pre-migrate.bak";
  return join5(home, "pre-migrate-backup", rel);
}
function processFile(home, file, log) {
  const rawBuf = readFileSync4(file);
  const raw = decompressAllFrames(rawBuf).toString("utf8");
  if (!raw.includes(PLUGIN_MARKER) || !raw.includes(MEMORY_KEY)) return { migrated: 0 };
  const lines = raw.split("\n");
  let changed = 0;
  const notes = [];
  const outLines = lines.map((l) => {
    if (!l.includes(PLUGIN_MARKER) || !l.includes(MEMORY_KEY)) return l;
    try {
      const r = migrateLine(l);
      if (r.note) notes.push(r.note);
      if (r.changed > 0) {
        changed += r.changed;
        return r.line;
      }
      return l;
    } catch (e) {
      notes.push("line-error: " + (e instanceof Error ? e.message : String(e)));
      return l;
    }
  });
  if (changed === 0) return { migrated: 0, note: notes.join(";") };
  const backup = backupPathFor(home, file);
  mkdirSync4(dirname4(backup), { recursive: true });
  if (!existsSync5(backup)) copyFileSync(file, backup);
  const headerLine = outLines[0] ?? "";
  const bodyText = outLines.length > 1 ? outLines.slice(1).join("\n") : "";
  const headerFrame = compressFrame(Buffer.from(headerLine + "\n", "utf8"));
  const frames = [headerFrame];
  if (bodyText.length > 0) frames.push(compressFrame(Buffer.from(bodyText, "utf8")));
  const outBuf = Buffer.concat(frames);
  // [local-patch 2026-12-17 P492] 并发迁移同一会话时不能共用固定临时文件。
  const tmpOut = `${file}.${process.pid}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 10)}.migrated.tmp.zst`;
  let moved = false;
  try {
    writeFileSync3(tmpOut, outBuf);
    renameSync4(tmpOut, file);
    moved = true;
  } catch (err) {
    if (!moved) {
      try { unlinkSync(tmpOut); } catch {}
    }
    throw err;
  }
  log(`migrated ${changed} line(s) in ${file}`);
  return { migrated: changed };
}
async function ensureV0SessionsMigrated(projectDir, log) {
  const state = readMigrateState();
  if (state.migrated === true) return { ran: false, reason: "already-migrated" };
  const home = process.env.DSH_HOME || join5(homedir2(), ".dsh");
  if (!existsSync5(home)) {
    log("meow-memory migrate-v0: DSH_HOME not found, skip");
    return { ran: false, reason: "no-home" };
  }
  const report = { ran: true, scanned: 0, filesMigrated: 0, linesMigrated: 0, errors: [] };
  let files;
  try {
    files = listSessionFiles(home);
  } catch (e) {
    return { ran: false, reason: "list-failed: " + (e instanceof Error ? e.message : String(e)) };
  }
  report.scanned = files.length;
  for (const f of files) {
    try {
      const r = processFile(home, f, log);
      if (r.migrated > 0) {
        report.filesMigrated = (report.filesMigrated ?? 0) + 1;
        report.linesMigrated = (report.linesMigrated ?? 0) + r.migrated;
      }
    } catch (e) {
      report.errors.push({ file: f, error: e instanceof Error ? e.message : String(e) });
    }
  }
  if ((report.errors?.length ?? 0) === 0) {
    writeMigrateState({
      migrated: true,
      migratedAt: (/* @__PURE__ */ new Date()).toISOString(),
      files: report.filesMigrated,
      lines: report.linesMigrated
    });
  } else {
    log(`meow-memory migrate-v0: ${report.errors.length} file(s) failed; NOT setting migrated flag (will retry next boot)`);
  }
  log(`meow-memory migrate-v0: done. scanned=${report.scanned} filesMigrated=${report.filesMigrated} linesMigrated=${report.linesMigrated} errors=${report.errors.length}`);
  return report;
}

// src/dream.ts
import { createUserMessage } from "../../../lib/core/compat/dsh-llm.js";
import { appendFileSync, existsSync as existsSync6, readdirSync as readdirSync4, readFileSync as readFileSync6 } from "node:fs";
import { homedir as homedir3 } from "node:os";
import { join as join7 } from "node:path";

// src/inject.ts
import { mkdirSync as mkdirSync5, readFileSync as readFileSync5, writeFileSync as writeFileSync4 } from "node:fs";
import { dirname as dirname5, join as join6 } from "node:path";

// src/bm25.ts
var CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3005\u30fc]/u;
var WORD = /[\p{L}\p{N}]/u;
// [macro-fusion 0.6.21] 词法分类不再逐字符跑两条 Unicode 正则。
// 病根：tokenize 每遇到一个码点就调一次 classify，classify 里先 CJK.test(cp) 再 WORD.test(cp)——
// 两条 Unicode 属性正则的入口开销（每次 ~0.6µs）乘上「一万条正文 × 每条 30 字 × 每问 300 问」，
// 在 --cpu-prof 里 classify 88.7ms / 6.2%（行视图 line 1631 独占 71.4ms）。
// 处方：BMP（0x0000–0xFFFF）造一张 64KB 的字节表，0=skip / 1=cjk / 2=word，首次非 ASCII
// 分类时才建（惰性），此后一次下标取数代替两条正则；星外码点与孤立代理项仍走原正则。
// 表由这两条正则自己扫出来，不是手抄区间 —— 语义等价是构造出来的，不是猜出来的。
var CLS_SKIP = 0;
var CLS_CJK = 1;
var CLS_WORD = 2;
var clsBmp = null;
function buildClsBmp() {
  var t = new Uint8Array(65536);
  var s = "";
  for (var c = 0; c < 65536; c += 1) s += String.fromCharCode(c);
  for (var run of s.matchAll(new RegExp(CJK.source + "+", "gu"))) t.fill(CLS_CJK, run.index, run.index + run[0].length);
  for (var run2 of s.matchAll(new RegExp(WORD.source + "+", "gu"))) {
    var end = run2.index + run2[0].length;
    for (var k = run2.index; k < end; k += 1) if (t[k] === CLS_SKIP) t[k] = CLS_WORD;
  }
  return t;
}
// [macro-fusion 0.6.27] 按下标直接分类，不再为「一个码点」造字符串：
// `s[i]` 每次调用都会造一只单字符字符串对象，星外字符还要 `s.slice(i, i + 2)`；
// 一万条正文 × 每条几十个码点 × 每个码点被看一眼，全落成堆上的临时串。
// 这里只读 `charCodeAt`，BMP 直接查同一张表；只有「高位代理 + 紧跟低位代理」才走
// 原来的码点路径（`clsCode(s.slice(i, i + 2))`），口径与逐字符版逐位相同。
function clsAt(s, i) {
  var c = s.charCodeAt(i);
  if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
    var d = s.charCodeAt(i + 1);
    if (d >= 0xdc00 && d <= 0xdfff) return clsCode(s.slice(i, i + 2));
  }
  var t = clsBmp === null ? (clsBmp = buildClsBmp()) : clsBmp;
  return t[c];
}
function clsCode(cp) {
  if (cp.length === 1) {
    var t = clsBmp === null ? (clsBmp = buildClsBmp()) : clsBmp;
    return t[cp.charCodeAt(0)];
  }
  if (CJK.test(cp)) return CLS_CJK;
  if (WORD.test(cp)) return CLS_WORD;
  return CLS_SKIP;
}
function classify(cp) {
  var k = clsCode(cp);
  return k === CLS_CJK ? "cjk" : k === CLS_WORD ? "word" : "skip";
}
// [macro-fusion 0.19.0 · F37] 中文数字别名：库里写「十二份」、问句写「12 份」时要能对上。
// 只在「数字串 + 量词」这种位置生成别名（`十二份` 要，`千万不` / `万一` 不要），
// 单字只开二~九（`三次` / `两天` 是真数量；`一` / `十` 单用多是词的一部分，见下）。
// 别名与阿拉伯数字同形（`12`），写入与查询两侧都走同一个 tokenize，所以「阿拉伯问、中文写」
// 和反方向都命中。宁可漏（认不出就退回原来的二元组），别把「千万」「万一」「十分」当数目。
// 这几位放在 isLatinToken 之前：verify 的 OR085 会把 isLatinToken→tokenizeSegs 与
// isMostlyLatin→normalizeEn 两段各自切出来拼进同一个 Function，夹在两段之间会被声明两次。
const CN_DIGIT = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const CN_UNIT = { 十: 10, 百: 100, 千: 1000 };
const CN_BIG = { 万: 10000, 亿: 100000000 };
const CN_MEASURE = new Set("份个条次天年月日周週小时分秒钟版本项人张页行字节倍元块轮组支根套台本篇段处点层级位名家辆架艘间门道步招成折".split(""));
// 单字数字只在「二」到「九」上开：`三次` / `两天` 是真数量，而 `一` 太容易是词的一部分
// （一点 / 一时 / 一并 / 一概），`十` 单用则常是词缀（十分 / 十倍）——两者都不开，
// 宁可漏掉 `一份` / `十份`，别给满库加假的 `1` / `10`。`分`、`点` 后面跟单字数字
// 也多是「十分」「三点」这类说法，一并跳过。
const CN_SINGLE = new Set("二两三三四五六七八九".split(""));
const CN_AMBIG = new Set("分点".split(""));
const CN_NUM_TEST = /[零〇一二两三四五六七八九十百千万亿]/;
const CN_NUM_RUN = /[零〇一二两三四五六七八九十百千万亿]+/g;
function cnNumeralValue(run) {
  let total = 0;
  let section = 0;
  let num = 0;
  let seen = false;
  for (const ch of run) {
    const d = CN_DIGIT[ch];
    if (d !== undefined) {
      num = d;
      seen = true;
      continue;
    }
    const u = CN_UNIT[ch];
    if (u !== undefined) {
      if (num === 0) {
        if (!seen && u !== 10) return ""; // 「百」「千」打头不成数；「十」打头才是 10
        num = 1;
      }
      section += num * u;
      num = 0;
      continue;
    }
    const big = CN_BIG[ch];
    if (big !== undefined) {
      section += num;
      if (section === 0) return "";
      total += section * big;
      section = 0;
      num = 0;
      continue;
    }
    return "";
  }
  const v = total + section + num;
  if (!Number.isSafeInteger(v) || v <= 0 || v > 1e12) return "";
  return String(v);
}
function numeralAliases(seg) {
  if (seg.length < 2 || !CN_NUM_TEST.test(seg)) return null;
  let out = null;
  CN_NUM_RUN.lastIndex = 0;
  let m;
  while ((m = CN_NUM_RUN.exec(seg)) !== null) {
    const run = m[0];
    if (run.length < 2 && !CN_SINGLE.has(run)) continue;
    const next = seg[m.index + run.length];
    if (!CN_MEASURE.has(next)) continue;
    if (run.length < 2 && CN_AMBIG.has(next)) continue;
    const v = cnNumeralValue(run);
    if (v === "") continue;
    if (out === null) out = [];
    out.push(v);
  }
  return out;
}
// [macro-fusion 0.2.119] 词法归一的开关以前挂在「会话提示词语言」上：只有 promptLang 是 en 时
// 才走 normalizeEn（英文停用词 + Porter 词干）。而 DEFAULT_LANG 就是 zh —— 于是中文用户存下的
// 英文记忆永远不归一：researching 和 research 在索引里是两个词，camping 和 camp 也是，
// BM25 各算各的 idf，两条本该互相命中的记忆彼此看不见（LoCoMo 实测：问「What did Caroline
// research?」，记忆里写的是 Researching adoption agencies，零词交集，直接不进候选）。
// 语言该由这段文本自己说，不是由谁在问：拉丁字母占多数的文本照样归一，中日韩二元组原样保留。
// [macro-fusion 0.6.25] 「这个词是不是纯小写拉丁字母」不再逐词跑 `/^[a-z]+$/`：一万条正文 ×
// 三个字段 × 三四趟，光是这条正则就在 --cpu-prof 里占 8.8ms。改成按码点判（97–122），
// 判据与那条正则逐例同值（`$` 在 JS 里是严格串尾，换行不算例外——probe-cold C8 钉这一条）。
function isLatinToken(t) {
  const len = t.length;
  if (len === 0) return false;
  for (let i = 0; i < len; i++) {
    const c = t.charCodeAt(i);
    if (c < 97 || c > 122) return false;
  }
  return true;
}
function isMostlyLatin(tokens) {
  const ln = tokens.length;
  if (ln === 0) return false;
  let latin = 0;
  for (let i = 0; i < ln; i++) {
    if (isLatinToken(tokens[i])) latin += 1;
    // 拉丁词只增不减，过半就是定局——纯英文库这一趟只走一半
    if (latin * 2 >= ln) return true;
  }
  return false;
}
// [macro-fusion 0.6.22] 切词拆成两段：「分段」只看本串（纯函数、逐码点），「英文化」那一趟
// （isMostlyLatin → normalizeEn）看的是整张词表的成分比例。分开之后建索引时一个字段只分段一遍，
// 需要成词的地方再各自补一次英文化——原来 content 段两遍、title 段两遍、keywords 段两遍，白付。
function tokenizeSegs(text) {
  // [macro-fusion 0.6.24] 不再 `Array.from(normalize(...))` 把整串拆成一堆单字符：
  // 那一步在 --cpu-prof 里独占 39.8ms/5.4%（一万条正文 × 标题 × 关键词，每条 30 字上下，
  // 每字一个字符串对象，切完还各自 slice / join 回去）。改成在归一后的字符串上按下标走：
  // 码点宽度用 codePointAt 判（>0xFFFF 的星外字符占两位），段边界按「连续同类码点」推进，
  // 切出来照样是字符串。逐位结果与 Array.from 版相同（probe-lex 与 colddiff 都钉这一条）。
  const s = text.normalize("NFKC");
  const out = [];
  const nS = s.length;
  let i = 0;
  while (i < nS) {
    // [macro-fusion 0.6.27] 每个位置只算一次码点宽度、分类只按下标取表（见 clsAt）：
    // 老写法同一个字符要 `codePointAt` 两三遍、分类时还要 `s[i]` / `s.slice(i, i + 2)` 造串。
    const w0 = s.codePointAt(i) > 65535 ? 2 : 1;
    const cls = clsAt(s, i);
    if (cls === CLS_SKIP) {
      i += w0;
      continue;
    }
    let j = i + w0;
    while (j < nS && clsAt(s, j) === cls) {
      j += s.codePointAt(j) > 65535 ? 2 : 1;
    }
    if (cls === CLS_CJK) {
      // [macro-fusion 0.6.25] 汉字段按码点两两成词，直接切「相邻两个码点」这一段连续子串：
      // 老写法先把前一个码点切出来（`s.slice(k, k + w)`）再 `prev + cur` 拼回去，每个二元组
      // 要造三只字符串（两只切片 + 一次拼接），而相邻子串的拼接本身就等于这一段连续切片——
      // 逐位同串（probe-lex L1 / colddiff 钉这一条），少掉两只临时对象。
      let ps = i;
      let k = i + w0;
      while (k < j) {
        const w = s.codePointAt(k) > 65535 ? 2 : 1;
        out.push(s.slice(ps, k + w));
        ps = k;
        k += w;
      }
      const alias = numeralAliases(s.slice(i, j));
      if (alias !== null) for (let a = 0; a < alias.length; a += 1) out.push(alias[a]);
    } else {
      out.push(s.slice(i, j).toLowerCase());
    }
    i = j;
  }
  return out;
}
function finishToks(out) {
  return isMostlyLatin(out) ? normalizeEn(out) : out;
}
function tokenize(text) {
  return finishToks(tokenizeSegs(text));
}
// [macro-memory 0.19.0 · W5 F5] 命中词：问句里**真正出现在这条记忆里**的词，按问句顺序、最长匹配优先。
//
// 为什么不用 tokenize 的结果直接当展示词：汉字是二元组（`部署脚本` → `部署`/`署脚`/`脚本`），
// 直接印会漏出「署脚」这种跨词碎片，看起来像 bug。这里改成在原串上做最长前缀匹配：
// 先试 12 字、逐字回退，命中了就整段推过去——`部署脚本` 就整段留下，不会拆成碎片。
// 西文词仍走 tokenize 的同一套（小写 + 词干），只把判存在换成「词干出现在正文里」。
// 硬上限 6 个：这一行是让人复核用的证据，不是把问句抄一遍。
function hitWordsOf(query, row, max = 6) {
  const q = String(query ?? "").normalize("NFKC");
  if (q.length === 0) return [];
  const hay = `${String(row?.title ?? "")} ${String(row?.content ?? "")} ${Array.isArray(row?.keywords) ? row.keywords.join(" ") : ""}`
    .normalize("NFKC")
    .toLowerCase();
  if (hay.trim().length === 0) return [];
  const out = [];
  const pushWord = (w) => {
    const t = String(w).trim();
    if (t.length < 2) return;
    if (out.includes(t)) return;
    out.push(t);
  };
  // 汉字段：最长前缀优先，命中后整段推过去
  for (const run of q.match(/[\u4e00-\u9fff]{2,}/g) ?? []) {
    let i = 0;
    while (i < run.length - 1 && out.length < max) {
      let hit = "";
      for (let len = Math.min(run.length - i, 12); len >= 2; len -= 1) {
        const cand = run.slice(i, i + len);
        if (hay.includes(cand)) {
          hit = cand;
          break;
        }
      }
      if (hit.length > 0) {
        pushWord(hit);
        i += hit.length;
      } else {
        i += 1;
      }
    }
    if (out.length >= max) break;
  }
  // 西文 / 数字词
  for (const w of q.toLowerCase().match(/[a-z][a-z0-9_-]{1,}/g) ?? []) {
    if (out.length >= max) break;
    if (EN_STOPWORDS.has(w)) continue;
    let stem = w;
    try {
      stem = isLatinToken(w) ? stemEn(w) : w;
    } catch {
      stem = w;
    }
    if (hay.includes(stem) || hay.includes(w)) pushWord(w);
  }
  return out.slice(0, max);
}
// [macro-memory 0.19.0 · W5 F4] 否定识别：同一条记忆里，「命中词」前面紧挨着否定词，就说明这条
// 记的是**否定面**（`我不吃辣`），而不是用户在找的那一面（`我爱吃辣`）。
//
// 为什么只看命中词前一字，不看整句感情：这是一个**排序阻尼**，不是语义理解。宁可少打标
// （判据窄、代价小），也不要大面积误伤——把「不错」「不仅」当成否定的代价远高于漏掉一次。
// 所以判据只有一条：命中词在正文里每次出现，往前跳过空白看那一个字。
//   · 汉字：不 / 没 / 别 / 未 / 无 / 勿 / 甭（`不吃`、`没去`、`别删`、`未提交`、`无权限`）
//   · 西文：同一小句内、命中词前 24 字以内出现 `not` / `never` / `no` / `n't`
//     为什么要窗口而不是紧邻：英文语序是 `do not like spicy`——否定词和命中词之间隔着动词，
//     紧邻判据在英文里基本不触发（实测 `I do not like spicy food` 判 false）。
//     窗口只在本小句内找（遇到 ，。；等就停），所以 `not spicy, but I love spicy` 不会因为
//     后半句的 spicy 被判成否定。
// 只认「紧邻 / 同一小句」是刻意的保守方向：`不是不吃辣`（双重否定）里命中词前一位是「不」，
// 于是打标——这条规则读的是「字面上有没有否定面」，不做语义推理；判据窄，误伤面就窄。
//
// 系数为什么是 0.6 而不是计划里先写的 0.85：
// 实测同一对相反句（`我不吃辣…` / `我爱吃辣…`，同长同关键词结构）BM25 是 0.838 vs 0.542，
// 差 1.55 倍；乘 0.85 之后 0.712 仍高于 0.542，**排序翻不过来**——也就是计划那条「能红」
// 的例子在 0.85 下根本不会红。0.6 乘完 0.503 < 0.542，稳定翻位，同时也不会把这条压到
// 无关条目后面（它只是从「同义相反」退一位）。数字是量出来的，不是拍的。
const NEGATION_DAMPEN = 0.6;
const NEGATION_CJK = "不没别未无勿甭";
const NEGATION_EN = /(?:^|[^a-z])(?:not|never|no)(?![a-z])|n't(?![a-z])/;
const NEGATION_CLAUSE = /[，。；！？,;!?、\n]/;
function negatedOf(query, row) {
  const words = hitWordsOf(query, row, 6);
  if (words.length === 0) return false;
  const hay = `${String(row?.title ?? "")} ${String(row?.content ?? "")} ${Array.isArray(row?.keywords) ? row.keywords.join(" ") : ""}`
    .normalize("NFKC")
    .toLowerCase();
  if (hay.trim().length === 0) return false;
  const negatedAt = (idx) => {
    // 往前跳过空白（`不 吃辣` 这种断行 / 空格写法也算紧邻）
    let j = idx - 1;
    while (j >= 0 && /\s/.test(hay[j])) j -= 1;
    if (j < 0) return false;
    const ch = hay[j];
    if (NEGATION_CJK.includes(ch)) return true;
    // 西文：取本小句内命中词之前的一小段（最多 24 字），看有没有否定词
    let start = Math.max(0, j - 23);
    for (let k = j; k >= start; k -= 1) {
      if (NEGATION_CLAUSE.test(hay[k])) {
        start = k + 1;
        break;
      }
    }
    return NEGATION_EN.test(hay.slice(start, j + 1));
  };
  for (const w of words) {
    const needle = String(w).toLowerCase();
    if (needle.length === 0) continue;
    let from = 0;
    for (;;) {
      const at = hay.indexOf(needle, from);
      if (at < 0) break;
      if (negatedAt(at)) return true;
      from = at + 1;
    }
  }
  return false;
}
// [macro-memory 0.19.0 · W5 F4] 否定降权：**一份逻辑，两个出口**。
//
// 为什么要有这个函数（而不是在 `searchTool` 里就地写一段循环）：`Meow.search` 是纯函数层的
// 出口，bench（`tools/bench-locomo.mjs`）量的就是它；工具层走的是 `rankScoped` 的另一条路。
// 两处各写一遍 = 「量化量到的」和「工具里跑到的」不是同一份逻辑——W3 的空手闸（`emptyGuardFires`）
// 已经踩过这个坑并把判据抽成了共用函数（见 L5685-5689 的注释），这里照同一条规矩办。
//
// 语义只有一条：命中词在这条记忆里是被否定的那一面 → 分数乘 `NEGATION_DAMPEN`、挂 `_negated`
// 供回执渲染。**降权不是过滤**：被降的照样留在榜上，只是往后站。
// `on === false` 时原样返回 0，逐位退回 0.18.0（`negationBoost: false` / `--negation=off`）。
function applyNegationDamp(hits, query, docs, opts = {}) {
  if (opts.on === false || !Array.isArray(hits) || hits.length === 0) return 0;
  const byId = new Map();
  if (Array.isArray(docs)) for (const d of docs) if (d != null) byId.set(String(d.id), d);
  let dampened = 0;
  for (const h of hits) {
    if (h == null) continue;
    const row = h.content !== void 0 || h.title !== void 0 ? h : byId.get(String(h.id));
    if (row === void 0) continue;
    if (negatedOf(query, row) !== true) continue;
    h.score = Number(h.score ?? 0) * NEGATION_DAMPEN;
    h._negated = true;
    dampened += 1;
  }
  return dampened;
}
// 排序口径与工具层逐字一致：分数降序，并列时更新的在前（`searchTool` 的 `reordered` 那行）。
//
// [macro-fusion 0.19.0 · F35] 第三级键补上 id：`updated_at` 在大多数条目上是空的（题库、bench 语料、
// LoCoMo 轮次都没有），少了它并列就由 `Array#sort` 的稳定性兜底——「谁先写进语料谁在前」。于是同一批
// 文档换个插入顺序，hit@1 能从 0.9275 跳到 0.9420（`probe-rigor` R2 量的就是这个）。四个键——分数、
// 更新时间、id——全是数据本身的属性，与语料顺序无关；与分档路（`orderOf`，见 L3428）逐字同口径。
function sortByScoreThenNew(hits) {
  hits.sort((a, b) => (b.score - a.score) ||
    (stampOf(a) < stampOf(b) ? 1 : stampOf(a) > stampOf(b) ? -1 : 0) || cmpText(a.id, b.id));
  return hits;
}
// [macro-fusion 0.19.0 · F36] 尾部先验的排序口径：**特权档（`_band` < 0）永远在前，其余按分数**。
//
// 为什么要单开一个：`_band` = -1 是两把刀刻意给的「免档特权」——指认（问句点名的那条 id）与
// 主语位指认（正文以点名的标识符开头）。它表达的是「问的就是这一条」，与「词面像不像答案」不是
// 一回事，先验再大也不该把它按下去。老写法六道先验全用 `sortByScoreThenNew`（纯分数），
// `probe-recall` R10 就是这样红的：正文以版本号开头的那条拿到免档（-1），却被句中提名那条
// 靠陈述/相邻先验加的 8 分按回第二名。
// 只认 -1，不认 0/1/2 的先后：那三档是「同一批候选里相对强弱」的连续桶，先验换位本就是设计
// （`probe-decl` / 本地题库量到的收益全在这一层）；把它们也钉成硬序会掉分（试过，见 CHANGELOG F36）。
// 判据读 `_bandOut`：bandize 无条件写它，`trimByBand` 删 `_band` 时不动（见 L3509 那段的来龙去脉）；
// 没有档位的命中（keepBand 路、外部拼进来的对象）按普通处理。
function bandRankOf(h) {
  const b = h && typeof h._bandOut === 'number' ? h._bandOut : h && typeof h._band === 'number' ? h._band : 0;
  return Number.isFinite(b) && b < 0 ? 0 : 1;
}
function sortByBandThenNew(hits) {
  hits.sort((a, b) => (bandRankOf(a) - bandRankOf(b)) || (b.score - a.score) ||
    (stampOf(a) < stampOf(b) ? 1 : stampOf(a) > stampOf(b) ? -1 : 0) || cmpText(a.id, b.id));
  return hits;
}
// [rerank 0.21.0 · F56] 可选重排通道：cross-encoder 对「问句 × 候选」逐对打分，引擎不加载模型。
// 约定：`opts.rerankScores` 是 `Map(id → logit)`，或 `(hits, docs) => Map|null`（bench 预计算用）。
// 打分：`h.score += w · top · norm(logit)`，其中 top 是本批最大原始分、norm 是本批 min-max 归一。
// 归一放在批内而不是全局：CE logit 的绝对水平跟问句难易挂钩，跨批不可比；用户只看同一批的先后。
// w 定死 **0.8**（主人 m42262：CE 替掉 bge 语义臂，只留一支模型、一个旋钮）：
// F56 用 6 层模型时 0.08~0.25 是平台、0.4 才崩，所以取 0.15；
// F57 换 12 层（`Xenova/ms-marco-MiniLM-L-12-v2`）后引擎整跑（1,531 题，真模型 + 真 provider）
// 的权重平台整体右移到 0.5~1.2：w=0.3/0.5/0.8/1.2 的 hit@5 是 0.7949/0.8047/**0.8047**/0.8001，
// hit@1 是 0.5082/0.5206/**0.5278**/0.5278，MRR 0.6294/0.6419/**0.6466**/0.6446。
// 取 0.8（平台中段、hit@1 与 MRR 的最右点）；1.2 起 hit@5/hit@10 回落，再往上就是在评测集上调参。
const RERANK_WEIGHT = 0.8;
// 工具层重排池：只给前 RERANK_POOL 条打 CE 分。每次检索多算「1 条问句 × ≤100 条命中」的对，
// 池子再大只是给用户看不到的尾巴算钱（口径与 F54 的 100 相同，便于两条读数对照）。
const RERANK_POOL = 100;
let RERANK_PROVIDER = null;
let RERANK_LAST_ERROR = "";
// 插件层（有模型、能读配置的那一侧）注册进来的打分函数。引擎自己不加载任何模型：
// `provider({ query, docs, hits })` 返回 `{ scores: Map, weight }` 或空。
function setRerankProvider(fn) {
  RERANK_PROVIDER = typeof fn === "function" ? fn : null;
  RERANK_LAST_ERROR = "";
  return RERANK_PROVIDER !== null;
}
function rerankProviderError() {
  return RERANK_LAST_ERROR;
}
// [macro-memory 0.48.0] 常驻注入也要看见 hidden。引擎不知道归属表，也不想把 mem_owner
// 硬编码进来；插件层在 apply 时注册一个「按 agent 现算 hidden」的只读 provider，和 rerank
// 一样是可选增强——没注册时所有注入照旧放行（可见性不能把记忆变成全看不见）。
let INJECTION_HIDDEN_PROVIDER = null;
function setInjectionHiddenProvider(fn) {
  INJECTION_HIDDEN_PROVIDER = typeof fn === "function" ? fn : null;
  return INJECTION_HIDDEN_PROVIDER !== null;
}
function injectionHiddenOf(agent) {
  if (INJECTION_HIDDEN_PROVIDER === null) return null;
  try {
    const got = INJECTION_HIDDEN_PROVIDER(agent);
    return got && typeof got.has === "function" && got.size > 0 ? got : null;
  } catch {
    return null;
  }
}
function crossRerank(hits, docs, query, opts = {}) {
  if (opts.rerank === false) return 0;
  if (!Array.isArray(hits) || hits.length < 2) return 0;
  const w = Number.isFinite(opts.rerankWeight) ? opts.rerankWeight : RERANK_WEIGHT;
  if (!(w > 0)) return 0;
  let scores = opts.rerankScores;
  if (typeof scores === "function") {
    try {
      scores = scores(hits, docs);
    } catch (err) {
      RERANK_LAST_ERROR = String(err && err.message ? err.message : err);
      return 0;
    }
  }
  if (!scores || typeof scores.get !== "function" || scores.size === 0) return 0;
  let top = 0;
  for (const h of hits) {
    const s = Number(h.score);
    if (Number.isFinite(s) && s > top) top = s;
  }
  if (!(top > 0)) return 0;
  let lo = Infinity, hi = -Infinity;
  for (const h of hits) {
    const v = scores.get(h.id);
    if (!Number.isFinite(v)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  // [0.22.7 · P2-1] 批内归一有三种口径，`opts.rerankNorm` 选：
  //   minmax        （默认，0.21.0 起的口径）(v-lo)/(hi-lo)
  //   rank          按 CE 分数排名给分 (n-1-r)/(n-1)
  //   rank-centered 同上再减 0.5 —— 唯一一个**能把词法高分但 CE 认为不对的条目往下压**的口径
  //
  // 为什么要有后两种：min-max 的形状由**一个离群点**决定。批里只要有一条 CE logit 特别高，
  // 其余全被压向 0，CE 信号退化成「只有榜首是 1、别人都接近 0」——等于用 0.8 的权重只奖励一条。
  // 而 CE logit 的绝对水平跟问句难易挂钩（同一段文字在难题里 2.0、在易题里 8.0），
  // 批内 min-max 把这种跨问句不可比的东西放大成批内差距。
  //
  // rank 口径丢掉幅值只留次序：对离群点不敏感（这就是「正则化」那一面），代价是
  // 「第二名比第三名好很多」这类信息也没了。centered 再往前一步：加的量均值为 0，
  // 于是 CE 与词法是**投票**关系而不是「只加分」——词法榜首若被 CE 判到中位以下，
  // 它会被真往下压。dense 那边 RRF 早已是同一思路（`DENSE_RRF_K`），这里是补上 CE 这一半。
  //
  // 三档谁赢由 `tools/bench-locomo.mjs --rerank-norm=` 在 1,531 题上量，不靠手感；
  // 默认值保持在 minmax 直到有数据支持换（默认值一改，所有既有读数就不可比了）。
  const normMode = opts.rerankNorm === "rank" || opts.rerankNorm === "rank-centered" ? "rank" : "minmax";
  if (normMode === "minmax" && !(hi > lo)) return 0;
  const ranked = [];
  if (normMode === "rank") {
    for (const h of hits) if (Number.isFinite(scores.get(h.id))) ranked.push(h);
    ranked.sort((a, b) => (Number(scores.get(b.id)) - Number(scores.get(a.id))) ||
      (stampOf(a) < stampOf(b) ? 1 : stampOf(a) > stampOf(b) ? -1 : 0) || cmpText(a.id, b.id));
  }
  const rankOf = new Map();
  for (let i = 0; i < ranked.length; i++) rankOf.set(ranked[i].id, i);
  const nRank = ranked.length;
  let scored = 0;
  for (const h of hits) {
    const v = scores.get(h.id);
    if (!Number.isFinite(v)) continue;
    let t;
    if (normMode === "rank") {
      t = nRank > 1 ? (nRank - 1 - (rankOf.get(h.id) ?? 0)) / (nRank - 1) : 1;
      if (opts.rerankNorm === "rank-centered") t -= 0.5;
    } else {
      t = (v - lo) / (hi - lo);
    }
    h.score = Number(h.score) + w * top * t;
    if (h.explain) h.explain.rerank = normMode === "minmax" ? "cross-encoder" : `cross-encoder:${opts.rerankNorm}`;
    scored++;
  }
  return scored;
}
// [2026-12-05 · 0.41.0] 重排的候选并集：把「另一路召回、但词法榜上没有」的条目补进待打分列表。
// 只看 opts.rerankExtraHits（id 或 {id}），缺省时**一个字都不动**——没传就是 0.40.x 的行为。
// 两条 CE 入口都要用它：纯函数路的 `rerankScores`（:7642）与 provider 路（:10822）各有一份池子，
// 只在其中一条上加，另一条就成了「开关打开但没接线」的假功能。
function appendRerankExtras(list, docs, opts = {}) {
  const ids = Array.isArray(opts.rerankExtraHits) ? opts.rerankExtraHits : [];
  if (ids.length === 0 || !Array.isArray(list) || list.length === 0) return list;
  const byId = /* @__PURE__ */ new Map();
  for (const d of Array.isArray(docs) ? docs : []) byId.set(String(d.id), d);
  const have = new Set(list.map((h) => String(h.id)));
  let floor = Infinity;
  for (const h of list) {
    const s = Number(h.score);
    if (Number.isFinite(s) && s < floor) floor = s;
  }
  if (!Number.isFinite(floor)) floor = 0;
  floor *= 0.999;
  for (const raw of ids) {
    const id = String(raw != null && typeof raw === "object" ? raw.id : raw);
    if (have.has(id)) continue;
    const d = byId.get(id);
    if (d === void 0) continue;
    list.push({ id, title: d.title, content: d.content, score: floor });
    have.add(id);
  }
  return list;
}
// [2026-12-05 · 0.41.0] 并集深度：默认 20。40 条多救 6 道、少 2 道（LoCoMo 1,531，hit@20 0.9079→0.9105），
// 代价是每题多打 20 对 CE——默认取「大多数收益、代价只多一半」这一档，`MEOW_RERANK_UNION=<N>` 可调，0=关。
// 数字是产品读数的产物，不是手感：`--union-k=` 在 bench 里把 20/40/60 都量过，60 与 20 逐位相同。
const RERANK_UNION_DEFAULT = 20;
function rerankUnionDepth(opts = {}) {
  const n = Number(opts.rerankUnionDepth);
  if (Number.isFinite(n) && n >= 0) return Math.min(200, Math.round(n));
  const raw = String(process.env?.MEOW_RERANK_UNION ?? "").trim();
  if (raw === "") return RERANK_UNION_DEFAULT;
  if (raw.toLowerCase() === "off") return 0;
  const v = Number(raw);
  return Number.isFinite(v) && v >= 0 ? Math.min(200, Math.round(v)) : RERANK_UNION_DEFAULT;
}
var EN_STOPWORDS = /* @__PURE__ */ new Set([
  "a",
  "about",
  "above",
  "after",
  "again",
  "against",
  "all",
  "am",
  "an",
  "and",
  "any",
  "are",
  "as",
  "at",
  "be",
  "because",
  "been",
  "before",
  "being",
  "below",
  "between",
  "both",
  "but",
  "by",
  "can",
  "cannot",
  "could",
  "d",
  "did",
  "do",
  "does",
  "doing",
  "don",
  "down",
  "during",
  "each",
  "few",
  "for",
  "from",
  "further",
  "had",
  "has",
  "have",
  "having",
  "he",
  "her",
  "here",
  "hers",
  "herself",
  "him",
  "himself",
  "his",
  "how",
  "i",
  "if",
  "in",
  "into",
  "is",
  "it",
  "its",
  "itself",
  "just",
  "ll",
  "m",
  "me",
  "more",
  "most",
  "my",
  "myself",
  "no",
  "nor",
  "not",
  "now",
  "of",
  "off",
  "on",
  "once",
  "only",
  "or",
  "other",
  "ought",
  "our",
  "ours",
  "ourselves",
  "out",
  "over",
  "own",
  "re",
  "s",
  "same",
  "she",
  "should",
  "so",
  "some",
  "such",
  "t",
  "than",
  "that",
  "the",
  "their",
  "theirs",
  "them",
  "themselves",
  "then",
  "there",
  "these",
  "they",
  "this",
  "those",
  "through",
  "to",
  "too",
  "under",
  "until",
  "up",
  "ve",
  "very",
  "was",
  "we",
  "were",
  "what",
  "when",
  "where",
  "which",
  "while",
  "who",
  "whom",
  "why",
  "will",
  "with",
  "would",
  "you",
  "your",
  "yours",
  "yourself",
  "yourselves"
]);
function normalizeEn(tokens) {
  const out = [];
  for (const t of tokens) {
    if (EN_STOPWORDS.has(t)) continue;
    out.push(isLatinToken(t) ? stemEn(t) : t);
  }
  return out;
}
var PORTER_STEP2 = {
  ational: "ate",
  tional: "tion",
  enci: "ence",
  anci: "ance",
  izer: "ize",
  bli: "ble",
  alli: "al",
  entli: "ent",
  eli: "e",
  ousli: "ous",
  ization: "ize",
  ation: "ate",
  ator: "ate",
  alism: "al",
  iveness: "ive",
  fulness: "ful",
  ousness: "ous",
  aliti: "al",
  iviti: "ive",
  biliti: "ble",
  logi: "log"
};
var PORTER_STEP3 = {
  icate: "ic",
  ative: "",
  alize: "al",
  iciti: "ic",
  ical: "ic",
  ful: "",
  ness: ""
};
var CONS = "[^aeiou]";
var VOW = "[aeiouy]";
var CONS_SEQ = `${CONS}[^aeiouy]*`;
var VOW_SEQ = `${VOW}[aeiou]*`;
var MGR0 = new RegExp(`^(${CONS_SEQ})?${VOW_SEQ}${CONS_SEQ}`);
var MEQ1 = new RegExp(`^(${CONS_SEQ})?${VOW_SEQ}${CONS_SEQ}(${VOW_SEQ})?$`);
var MGR1 = new RegExp(`^(${CONS_SEQ})?${VOW_SEQ}${CONS_SEQ}${VOW_SEQ}${CONS_SEQ}`);
var HAS_VOWEL = new RegExp(`^(${CONS_SEQ})?${VOW}`);
function stemEn(word) {
  let w = word;
  if (w.length <= 2) return w;
  if (/(ss|i)es$/.test(w)) w = w.replace(/(ss|i)es$/, "$1");
  else if (/([^s])s$/.test(w)) w = w.replace(/([^s])s$/, "$1");
  if (/eed$/.test(w)) {
    const stem = w.slice(0, -3);
    if (MGR0.test(stem)) w = w.slice(0, -1);
  } else if (/(ed|ing)$/.test(w)) {
    const stem = w.replace(/(ed|ing)$/, "");
    if (HAS_VOWEL.test(stem)) {
      w = stem;
      if (/(at|bl|iz)$/.test(w)) w += "e";
      else if (/([^aeiouylsz])\1$/.test(w)) w = w.slice(0, -1);
      else if (new RegExp(`^${CONS_SEQ}${VOW}[^aeiouwxy]$`).test(w)) w += "e";
    }
  }
  if (/y$/.test(w)) {
    const stem = w.slice(0, -1);
    if (HAS_VOWEL.test(stem)) w = `${stem}i`;
  }
  for (const [suffix, repl] of Object.entries(PORTER_STEP2)) {
    if (w.endsWith(suffix)) {
      const stem = w.slice(0, -suffix.length);
      if (MGR0.test(stem)) w = stem + repl;
      break;
    }
  }
  for (const [suffix, repl] of Object.entries(PORTER_STEP3)) {
    if (w.endsWith(suffix)) {
      const stem = w.slice(0, -suffix.length);
      if (MGR0.test(stem)) w = stem + repl;
      break;
    }
  }
  const step4 = /(al|ance|ence|er|ic|able|ible|ant|ement|ment|ent|ou|ism|ate|iti|ous|ive|ize)$/;
  if (step4.test(w)) {
    const stem = w.replace(step4, "");
    if (MGR1.test(stem)) w = stem;
  } else if (/(s|t)(ion)$/.test(w)) {
    const stem = w.replace(/(s|t)(ion)$/, "$1");
    if (MGR1.test(stem)) w = stem;
  }
  if (/e$/.test(w)) {
    const stem = w.slice(0, -1);
    if (MGR1.test(stem) || MEQ1.test(stem) && !new RegExp(`^${CONS_SEQ}${VOW}[^aeiouwxy]$`).test(stem)) w = stem;
  }
  if (/ll$/.test(w) && MGR1.test(w)) w = w.slice(0, -1);
  return w;
}
// [macro-fusion 0.6.6] keywords 的形态不止一种：真数组、逗号/顿号分隔的一整串、甚至 JSON 字符串。
// 引擎里凡是「把 keywords 当词表用」的地方都必须走这一个入口——形态不同不该等于这条记忆不存在。
function kwList(d) {
  const raw = d?.keywords;
  if (Array.isArray(raw)) return raw.filter((w) => typeof w === "string" && w.length > 0);
  if (typeof raw !== "string") return [];
  const s = raw.trim();
  if (s === "") return [];
  if (s.startsWith("[")) {
    try {
      const parsed = JSON.parse(s);
      if (Array.isArray(parsed)) return parsed.filter((w) => typeof w === "string" && w.length > 0);
    } catch {
      // 不是合法 JSON 就按分隔符切，别把整串丢掉
    }
  }
  return s.split(/[,，、;；]/).map((w) => w.trim()).filter((w) => w.length > 0);
}
// [macro-fusion 0.6.7] 库是一条条记录的集合，其中一条是 null/undefined/标量（坏行、半写行、调用方拼错），
// 不该让整次检索抛异常：入口把非对象元素筛掉。原数组本来就干净时**返回同一个引用**，
// 索引缓存（按数组身份判等）不会被这次过滤悄悄打掉。
function liveDocs(docs) {
  if (!Array.isArray(docs)) return [];
  for (let i = 0; i < docs.length; i++) {
    const d = docs[i];
    if (!d || typeof d !== "object") {
      return docs.filter((x) => x && typeof x === "object");
    }
  }
  return docs;
}
function docText(d) {
  // [macro-fusion 0.6.6] 一条脏记忆不许把整次检索打成异常：老库里 keywords 可能是 null / undefined /
  // 逗号串（导入的行、别的插件写的行、调用方自己拼的 docs），而这里原来直接 `...d.keywords`——
  // 一条缺字段的条目就让 verbatimInputs 在遍历时抛 TypeError，整个 search 变异常而不是「少一条」。
  return [d.title ?? "", d.content ?? "", kwList(d).join(" ")].join(" ");
}
// [macro-fusion 0.2.131] 会话主题扩展：一条 20 字的短条目接不住问句的三四个实词——数据侧证据是
// omni33/34/35（LoCoMo 649 题同题配对）：把「这一段对话里 tf-idf 最高的 12 个实词」补给条目，
// 准确率 39.3% → 46.7%（净 +48，p<0.0001）；同样 12 个「全局高频词」只值 +10（p=0.1986）；
// 把这条要求写进写入提示词让模型自己写，只值 +2（p=0.9310，关键词 4.87→5.95 也没用）。
// 也就是说：主题词必须从语料算出来，不能靠纪律。这里在检索时按 source_session 现算，
// 不落盘、不进回执、不改一条记忆的正文。
const SESS_TOPIC_MIN = 3;
const SESS_TOPIC_TERMS = 12;
function sessionTopicTerms(docs, docToks) {
  const bySess = /* @__PURE__ */ new Map();
  for (let i = 0; i < docs.length; i++) {
    const s = docs[i]?.source_session;
    if (!s) continue;
    if (!bySess.has(s)) bySess.set(s, []);
    bySess.get(s).push(i);
  }
  if (bySess.size === 0) return null;
  const total = bySess.size;
  // [macro-fusion 0.6.27] 这一趟每个 token 只查一次表：词 → 整数词号（第一次见才登记），
  // 计数与「跨了几个会话」都落在按词号下标的普通数组上。老写法每个 token 要付
  // `tf.get` + `tf.set` 两次字符串键哈希（真库里几千个词、十万级 token），现在一次。
  // 计数那一趟算不出分数：`sdf` 是「这个词一共跨了几个会话」，得等全部会话都走完才定。
  // 所以够门槛的会话只把「本会话的触碰序 + 计数」拷一份留着（老写法留的是整张 Map，
  // 拷的规模一样、但更省对象），第二轮再按最终 sdf 打分。
  // 排名仍按「本会话第一次触碰」的顺序（等于老写法里 tf 的插入序），并列的先后不变。
  const tid = /* @__PURE__ */ new Map();
  const tById = [];
  const cnt = [];
  const sdf = [];
  const touched = [];
  const sessKeys = [];
  const sessIds = [];
  const sessCnt = [];
  for (const [sess, idxs] of bySess) {
    // [macro-fusion 0.19.0 · F35] 会话内先归一到**规范序**（时间戳 → id），再算「第一次触碰序」。
    // 原来直接吃传入顺序：同一批条目换个插入顺序，触碰序就换一套，`slice(0, SESS_TOPIC_TERMS)`
    // 截到的主题词跟着换，注入 docToks 后 df / avgdl 一起漂（probe-rigor R7 量的就是这条：
    // 「交付」正序 df=40 / 倒序 df=5）。生产里传入顺序本就是写入序，与 (时间, id) 同向，
    // 所以读数不动；变动只发生在「同毫秒并列」的那一档，那里本来就没有正确的先后。
    idxs.sort((a, b) => (stampOf(docs[a]) - stampOf(docs[b])) || cmpText(String(docs[a]?.id ?? ''), String(docs[b]?.id ?? '')));
    // 复位只碰上一圈真的用过的那些词号，不扫全表。
    for (let k = 0; k < touched.length; k++) cnt[touched[k]] = 0;
    touched.length = 0;
    for (const i of idxs) {
      const toks = docToks[i];
      for (let k = 0; k < toks.length; k++) {
        const t = toks[k];
        let id = tid.get(t);
        if (id === void 0) {
          id = tById.length;
          tid.set(t, id);
          tById.push(t);
          cnt.push(0);
          sdf.push(0);
        }
        if (cnt[id] === 0) {
          sdf[id] += 1;
          touched.push(id);
        }
        cnt[id] += 1;
      }
    }
    if (idxs.length < SESS_TOPIC_MIN) continue;
    const ids = touched.slice();
    const cs = new Array(ids.length);
    for (let k = 0; k < ids.length; k++) cs[k] = cnt[ids[k]];
    sessKeys.push(sess);
    sessIds.push(ids);
    sessCnt.push(cs);
  }
  const out = /* @__PURE__ */ new Map();
  for (let si = 0; si < sessKeys.length; si++) {
    const ids = sessIds[si];
    const cs = sessCnt[si];
    const ranked = [];
    for (let k = 0; k < ids.length; k++) {
      const t = tById[ids[k]];
      if (t.length < 2 || EN_STOPWORDS.has(t)) continue;
      ranked.push([t, cs[k] * Math.log(1 + total / sdf[ids[k]])]);
    }
    // 并列仍按「本会话第一次触碰序」（等于老写法里 tf 的插入序）——触碰序本身已经是规范序了，
    // 见上面 `idxs.sort(...)`：这样既保住原语义，又不再由语料插入顺序决定。
    ranked.sort((a, b) => (b[1] - a[1]));
    const words = ranked.slice(0, SESS_TOPIC_TERMS).map(([t]) => t);
    if (words.length > 0) out.set(sessKeys[si], words);
  }
  return out.size > 0 ? out : null;
}
function recencyWeight(ageMs) {
  const days = ageMs / 864e5;
  if (days < 1) return 1;
  if (days < 2) return 0.9;
  if (days < 4) return 0.8;
  if (days < 7) return 0.65;
  if (days < 15) return 0.5;
  if (days < 30) return 0.35;
  if (days < 60) return 0.25;
  if (days < 180) return 0.15;
  return 0.08;
}
// [macro-fusion 0.2.122] 实体先验：问句里的专有名词（"What did Caroline research?" 里的 Caroline）
// 是这条记忆到底在不在讲那件事的最硬信号，而 BM25 把它和别的词一样对待——一个提到 Caroline 五次、
// 却没提到 research 的近邻条目会输给一个只提到 research 的无关段落。离线台实测（LoCoMogit 1,540 题）：
// hit@20 0.7331 → 0.7513、MRR 0.4551 → 0.4784。只做乘性加成、不改候选集，问句里没有专有名词时
// 一个字节都不动（中文问句就是这种情况：CJK 没有大小写，这条先验天然不生效）。
const EN_INITIAL_SKIP = /* @__PURE__ */ new Set(["what", "who", "when", "where", "why", "how", "which", "whose", "did", "does", "do", "is", "are", "was", "were", "can", "could", "would", "should", "will", "shall", "may", "might", "must", "the", "a", "an", "my", "our", "his", "her", "their", "your", "please", "tell", "show", "find", "list", "give", "get", "also", "and", "but", "if", "in", "on", "at", "for", "from", "to", "of", "it", "this", "that", "these", "those", "there", "here", "then", "now", "last", "next", "first", "second"]);
function queryEntities(query) {
  const out = [];
  for (const m of String(query ?? "").matchAll(/\b([A-Z][a-z]{2,})\b/g)) {
    if ((m.index ?? 0) === 0) continue;
    const low = m[1].toLowerCase();
    if (EN_INITIAL_SKIP.has(low) || EN_STOPWORDS.has(low)) continue;
    if (!out.includes(low)) out.push(low);
  }
  return out;
}
// [macro-fusion 0.2.140] 状态不进打分的后果：stale（已完结 / 被取代）和 archived（作废）的条目
// 只靠"status 过滤是检索前二值"这一条挡着——默认 status=null 时它们**全都参与**检索，
// 而且分数只由 bm25 × 重要度 × 新鲜度决定。于是一条刚被你标 stale 的旧结论，只要措辞更贴，
// 会稳稳排在接手它的那条前面，回执上只差一个 `（stale）` 字样。准确性不是"能召回"，是
// "召回的是现在还对的那条"：这里给状态一个统一的权重，两个打分器（BM25 与关键词）同口径。
// 只降权、不隐藏——历史仍可召回（可追溯性），只是不许压过在用的结论。
var STATUS_WEIGHT = { active: 1, stale: 0.6, archived: 0.35 };
function statusWeight(status) {
  const s = String(status ?? "active");
  return STATUS_WEIGHT[s] ?? 1;
}
// [macro-fusion 0.2.146] 噪声地板：中文没有停用词表（英文靠 normalizeEn 的 EN_STOPWORDS），
// 于是「怎么 / 那个 / 现在 / 一下」这类词在 BM25 里照样有分数、照样进覆盖度分母。
// 后果不是「排得差一点」而是**候选集被噪声撑大**：库里三分之一条目都含「怎么」时，
// 问「怎么把延迟调下来」，那些只沾了「怎么」的条目会一起被召回，回执上看起来「都沾点边」。
// 这里改用数据说话——出现在**一半以上**条目里的查询词，就是这一问里的噪声，直接不参与打分。
// 三条护栏：①库小（<8 条）时 df 不可信，一条都不剔；②剔完一个词不剩就整段回退（宁可噪声，不许空）；
// ③`noiseFloor:false` 一键回到旧口径，便于对照。
var NOISE_DF_RATIO = 0.5;
var NOISE_MIN_DOCS = 8;
function noiseTermsOf(qTerms, df, n) {
  if (n < NOISE_MIN_DOCS) return [];
  const gate = Math.ceil(n * NOISE_DF_RATIO);
  const out = [];
  for (const t of qTerms) if ((df.get(t) ?? 0) >= gate) out.push(t);
  return out.length >= qTerms.length ? [] : out;
}
// [macro-fusion 0.2.151] 问句里的虚词不算证据。
// 0.2.146 的噪声地板只认「到处都是」的词（df ≥ 一半），它治不了另一半噪声：**哪都没有、却毫无信息**
// 的虚词碎片。实测问「高铁票怎么改签」，`怎么` 在本库 df=1、idf 高得离谱，于是一条只沾「怎么」的
// 条目就上了桌（4.76 分）；十四条与记忆库毫无关系的问句里，十条都这样硬凑出回执——沉默被当成了失职，
// 回执被当成了业绩。英文早就靠 EN_STOPWORDS 把这类词挡在外面，中文这边一直空着（0.2.146 注释里写着
// 「中文没有停用词表」），这一刀把这张表补上。
// 三条护栏：①只对中文虚词生效，标识符与英文词一个不动；②剔完一个词不剩就整段回退（问句只由虚词组成时，
// 宁可照旧打分，不许凭空空手）；③`funcFloor:false` 一键回到旧口径，便于对照。
var CJK_FUNC_WORDS = new Set([
  // 单字
  "的", "了", "是", "在", "和", "与", "及", "或", "而", "但", "也", "都", "就", "还", "又", "再",
  "才", "只", "把", "被", "给", "让", "对", "从", "向", "到", "为", "以", "之", "其", "此", "这",
  "那", "哪", "谁", "什", "怎", "几", "我", "你", "他", "她", "它", "们", "个", "些", "吗", "呢",
  "吧", "啊", "呀", "哦", "嗯", "么", "嘛", "着", "过", "得", "地", "该", "咋",
  // 双字虚词与问句骨架
  "怎么", "什么", "为什", "么样", "怎样", "如何", "为何", "哪些", "哪个", "哪里", "哪儿", "哪些",
  "多少", "是否", "可否", "可以", "应该", "需要", "已经", "现在", "时候", "一个", "这个", "那个",
  "这样", "那样", "这些", "那些", "我们", "你们", "他们", "它们", "自己", "一下", "一次", "一点",
  "一些", "一段", "还是", "就是", "也是", "都是", "不是", "不要", "没有", "要不", "能不", "会不", "是不", "有没",
  "到底", "究竟", "那么", "这么", "多么", "然后", "接着", "因此", "于是", "不过", "其实", "好像",
  "之前", "之后", "以后", "以前", "因为", "所以", "但是", "而且", "或者", "如果", "虽然", "即使",
  "并且", "以及", "关于", "对于", "由于", "除了", "而是", "不是", "就是", "只是", "还要", "还会",
  // 分词跨界的碎片：这些两字组本身没有意义，却常常在文档里出现
  "用的", "的天", "的时", "的上", "的一", "了一", "了个", "上个", "上一", "下一", "来的", "去的",
  "有的", "没的", "是的", "了的", "么一", "送为", "为什", "么办", "么样", "能怎", "样才", "么才",
]);
function funcTermsOf(qTerms) {
  const out = [];
  for (const t of qTerms) if (CJK_FUNC_WORDS.has(t)) out.push(t);
  return out.length >= qTerms.length ? [] : out;
}
// [macro-fusion 0.2.170] 疑问框架整段剥掉：0.2.151 那张虚词表治的是「双字虚词」，治不了**跨界碎片**。
// 中文按 bigram 切，「什么时候」会变成 `什么 / 么时 / 时候`——表里挡掉了「什么」「时候」，
// 「么时」这种没有意义的碎片漏了网，于是谁的内容里写着「什么时候」，谁就能靠碎片赢下榜首：
// 真库 554 条、换说池 13 题里，#3（什么时候才轮到把代码放到远端仓库）与 #7（它自己什么时候该回头
// 反省一次）的榜首都是同一条『JS 正则里的 \b 对中文不成立……「什么时候」这类中文闸门词必须……』，
// 它靠一个「么时」拿了 9.24 / 9.41 分，而正解只有 5.84 / 3.61。手工表列不完所有碎片，
// 所以在分词**之前**把整段疑问框架剥成空格（空格切断 bigram，不会把前后两个字粘成一个假词）。
// 读数（真库 554 条）：换说池首位 4/13 → 5/13（#3 第 2→第 1、#9 第 1→第 1），命中 11/13 不变，
// 平均回执 4.23 → 4.15 条；自找池（问句=关键词拼接，天然不含疑问词）525/554 · 首位 509 · 2.65 条 一位不动。
// 三条护栏：①剥完不到 4 个字符就整句回退（宁可带噪声，不许凭空空手）；②只作用于问句，不动索引；
// ③`questionStrip:false` 一键回到旧口径。
// [0.36.2] 两处正则必须同一张表：0.2.170 起 `matched`（回执里报「剥掉了什么」）用的是加长版，
// 比真正执行剥离的 `QUESTION_FRAME` 多 9 个模式——问句里出现「要不要 / 可不可以 / 需不需要 /
// 什么时间 / 多长时间 / 哪一 / 什么叫 / 什么是」时，回执报剥掉了，实际一个字都没剥。
// 「哪一」尤其要紧：中文 LoCoMo 的时间题几乎都用「哪一天 / 哪一个」，短版只挡「哪个 / 哪些」，于是
// 「哪一」这个 bigram 照样进打分。合并成一张表，`match` 与 `replace` 共用它（窄版是宽版子集，只多剥不误剥）。
var QUESTION_FRAME = /什么时候|什么时间|多长时间|多久|怎么办|怎么样|怎么|为什么|为啥|要不要|是不是|能不能|会不会|有没有|可不可以|需不需要|该不该|哪些|哪个|哪一|多少|是否|如何|什么叫|什么是|是什么/g;
var QUESTION_FRAME_MIN = 4;
function stripQuestionFrame(text) {
  const raw = String(text ?? "");
  if (raw.length === 0) return { text: raw, stripped: [] };
  const matched = raw.match(QUESTION_FRAME) ?? [];
  if (matched.length === 0) return { text: raw, stripped: [] };
  const out = raw.replace(QUESTION_FRAME, " ").replace(/\s+/g, " ").trim();
  if (out.length < QUESTION_FRAME_MIN) return { text: raw, stripped: [] };
  // 同一段词被剥两次只报一次；顺序按首次出现，读者照着读得出来。
  return { text: out, stripped: [...new Set(matched)] };
}
// [macro-fusion 0.2.147] 标识符原样匹配：问句里真正决定答案的，常常是「原样才算数」的东西——
// 版本号（0.2.146）、路径（D:\dsh-home\vendor\...）、文件名（tools/probe-words.mjs）、
// 短 id（0mwq5zzv）、commit（c12e4f6）。分词会把它们打碎：0.2.146 -> 0 / 2 / 146，
// memory.db -> memori / db，tools/probe-words.mjs -> tools / probe / words / mjs。碎掉之后
// 问「0.2.146 改了什么」，参加打分的只剩「改了 / 什么」——回执上全是噪声，真正讲 0.2.146 的那条
// 根本不在榜上。所以在**原始字符串**这一层再认一次：只做加法补分、不改候选集也不改词口径。
// 四件事说明白：
//   ① 短于 4 个字符的不算标识符（`a/b`、`1.5` 太容易误中）；一条问句最多认 6 个。
//   ② 同一处证据不许记两遍：`tools/probe-words.mjs` 已经包含 `probe-words`，后者不再独立计分。
//   ③ 路径越短越可能是巧合：全串命中算 1，只命中 basename 算 0.7，再退到去掉扩展名的词干算 0.5。
//   ④ 命中的是这条记忆的 **id** 时，那不是「相关」，是**指认**——权重给到一个半最高分。
// 加法还顺带补了 BM25 的一个洞：原样命中但一个词都没接上的条目，先前连候选集都进不去。
var IDENT_MIN = 4;
var IDENT_MAX = 6;
// [macro-fusion 0.2.178] 时间状语里的标识符是「坐标」，不是「主语」。
// 「0.2.148 的时候基线收敛了两轮吗」——这里 0.2.148 只是把时间限定到那一天，答案可以是
// 任何讲基线收敛的条目；但 bandize 有一条特权通道：主语位命中标识符直接进第 -1 档。
// 于是谁正文里提到 0.2.148 谁就进第一档（实测：真正讲「基线至少收敛两轮」的 lesson
// bm25 22.29 排第二，被 bm25 8.54 / cover 0.13 的一行交付记录压住）。
// 但「0.2.147 那一版交付了什么」里的标识符不是坐标，是真在指认那一条——所以这条衰减
// 只对「X 的时候 / 在那天 / 那会儿」这类时间状语结构生效。判据放在结构词上，不放泛词上
//（跟 0.2.176 的局面词同一条道理）。
var ANCHOR_COORD_RE = /的时候|那会儿|那阵|那时候|当时|那天|那天的|那个时间点/;
var IDENT_W = 0.6;
var IDENT_ID_W = 1.5;
var IDENT_BAND_W = 0.8;
// [macro-fusion 0.2.172] 库里所有条目 title 都是空串（宏记忆写入时不落标题），所以「标题指认」这一刀没有着力点；
// 真正有指认力的是「这条记忆的主语就是它」——正文以问句点名的标识符开头。
var IDENT_SUBJ_W = 0;

// [macro-fusion 0.2.173] 问句的语法形态在说「我要哪一类东西」：问「要不要 / 该不该」是在问准则，
// 问「改了什么 / 交付态」是在问事实，问「怎么跑」是在问经验。层级（rules/fact/lesson/topic）本来
// 就是宏记忆自己分的类；问句意图和层级对不上时，让对得上的那条在竞争里往前挪一点。
// 只乘 _raw（分档读的那个数），默认权重 0——先量，量出来有用再给值。
var LEVEL_INTENT_W = 0.3;
var LEVEL_INTENT_RATIO = 0.5;
// [macro-fusion 0.2.174] 求值型问句要一条断言，不要一段背景：「publishTimestamp 该写什么值」
// 的正解是「必须是过去的秒级时间戳」，压在它上面的那条讲的是「有两套时间戳、别只改一处」——
// 词分都够，差的是「答的是不是问的那个」。断言词是「结论」的形状（必须/一律/只认/至少/只有），
// 背景叙述里没有它。只在问句是求值型（该写/该填/几个/几轮/多少）时开，且只抬不在榜首的条目：
// 榜首本来就是它要说的话，再抬一次只会把别处的正解压得更深。
var TIP_ASSERT_W = 1.2;
// [macro-fusion 0.2.176] 状态问句直通「现状仓」：问「现在到哪一版」时，答案不在字面里——
// 问句是「主线/推进/哪一版」，条目写的是「项目现状（0.2.175）…HEAD dcbebbe」，一个词都不重合。
// 实测真库 581 条池里那条 pos=-1（连候选都不是），读者拿到的是「分级放行」这种阶段偏好。
// 做法不是加大同义词表（那是拿一题一题喂出来的），而是承认这类问法问的是「当前局面」，
// 由 project 层里标记为现状/待办的那条按 updated_at 最新者直答。
// 两道自限：问句点了标识符（有 verbHay）就交回词法；问句在问原因/方法（为什么/怎么/要不要）
// 就不是问状态，不干预——否则「现在这个参数为什么是 0.25」会被塞一条项目现状。
var STATUS_RE = /到哪一版|推进到|进展到|主线停在哪|当前待办|现在待办|项目现状|现状如何|现状是什么|现在什么情况|截至|最近一次|最新版本/;
var STATUS_OFF_RE = /为什么|怎么|如何|缘由|踩过|技巧|办法|该不该|要不要|能不能|可不可以|是否/;
var STATUS_TODO_RE = /待办|todo/i;
var STATUS_NOW_RE = /项目现状|到哪一版|进展|推进到|最新版本|截至|最近一次/;
var STATUS_DIGEST_MAX = 3;
function statusDigestOf(docs, query, hasIdent, opts) {
  if (opts.statusDigest === false) return null;
  if (hasIdent) return null;
  const q = String(query ?? "");
  if (!STATUS_RE.test(q) || STATUS_OFF_RE.test(q)) return null;
  // 问哪个仓就只翻哪个仓：问「待办」时拿「项目现状」那条来答，读起来像答非所问。
  const wants = [];
  if (STATUS_TODO_RE.test(q)) wants.push(/待办/);
  if (STATUS_NOW_RE.test(q)) wants.push(/项目现状/);
  if (wants.length === 0) return null;
  const picked = [];
  for (let di = 0; di < docs.length; di++) {
    const d = docs[di];
    if (String(d?.level ?? "") !== "project") continue;
    const kw = Array.isArray(d.keywords) ? d.keywords.join(" ") : "";
    const hay = kw + " " + String(d.content ?? "").slice(0, 40);
    if (!wants.some((re) => re.test(hay))) continue;
    const t = Number(d.updated_at ?? d.created_at ?? 0) || 0;
    picked.push({ di, t });
  }
  if (picked.length === 0) return null;
  // 同一个仓往往有多条（「当前待办」按日期整理过几版），只抬一条会让读者看到旧的；
  // 按 updated_at 降序取前 STATUS_DIGEST_MAX 条一起上浮，都是这一仓的东西，不越权。
  picked.sort((a, b) => b.t - a.t);
  return picked.slice(0, STATUS_DIGEST_MAX).map((x) => x.di);
}
var TIP_RE = /该写|该填|写什么值|要改几个|改几个|要改几条|改几条|几轮|要跑几|几条要改|哪个值/;
var ASSERT_RE = /必须是|一律|只认|只有|至少|一定|不许|绝不|禁止|都要|全都|统一|固定为|只能是|必须|务必/g;
function tipAssertOn(text) {
  return TIP_RE.test(String(text ?? ""));
}
function assertRatioOf(text) {
  // [0.2.174] 只看开头：断言是「结论」的形状，结论在首句；背景叙述的断言词散在后半段，
  // 拿全文计数会把「有两套时间戳、别只改一处」这种铺垫也算成答案。
  const head = String(text ?? "").slice(0, 60);
  const n = (head.match(ASSERT_RE) || []).length;
  return Math.min(1, n / 2);
}
var LEVEL_INTENT_RULES = /要不要|该不该|能不能|可不可以|需不需要|是否要|允不允许|准不准|该由|应该由|由什么触发|规定/;
var LEVEL_INTENT_FACT = /改了什么|改了哪些|做了什么|做了哪些|加了什么|加了哪些|交付态|什么版本|哪个版本|几条|多少条|几点/;
var LEVEL_INTENT_TOPIC = /来龙去脉|为什么|缘由|经过|怎么来的/;
var LEVEL_INTENT_LESSON = /怎么跑|怎么写|怎么做|怎么办|怎么能|如何|技巧|办法|踩过|经验/;
// [macro-fusion 0.2.179] 「还在不在用」不是「该不该」：问句带存在性/残存性状语时，答案是现状仓
// （project）里的那条记录，不是规矩仓里那条「禁止无预算花 key」——问「评测台还能跑吗」，
// 正解是「2026-11-21 已封存，烧了 ¥100」，压住它的却是同库那条 imp=4 的规矩（词面全是 key/评测台/预算）。
// 判据只放「存在性」措辞（还能用/还能跑/还用不用/封存/下线/停用/退役/现状/到哪一版），
// 不放「要不要/该不该」——那类问的是决策，答案本来就该在规矩里。
var LEVEL_INTENT_SITUATION = /还能用|还能跑|还能不能|还用不用|还在不在|有没有在用|还在用|已停|封存|下线|停用|退役|现状|到哪一版|推进到|进展到/;
function intentLevelsOf(text) {
  const q = String(text ?? "");
  const out = new Set();
  // [macro-fusion 0.2.180] 「为什么封存」问的是当初，不是当下：带缘由词的一律归缘由问句。
  // [macro-fusion 0.2.180] 缘由词优先：「评测台为什么封存」里的「封存」是状态词，但问的是当初。
  const situation = LEVEL_INTENT_SITUATION.test(q) && LEVEL_INTENT_TOPIC.test(q) === false;
  if (LEVEL_INTENT_RULES.test(q) && situation === false) out.add("rules");
  if (LEVEL_INTENT_FACT.test(q)) out.add("fact");
  if (LEVEL_INTENT_TOPIC.test(q)) out.add("topic");
  if (LEVEL_INTENT_LESSON.test(q)) out.add("lesson");
  if (situation) out.add("project");
  return out.size === 0 ? null : out;
}
// [macro-fusion 0.2.171] 历史补录上限：点了名的标识符只活在过期条目里时，最多翻几条出来。
var HIST_LIFT_MAX = 3;
var IDENT_BASE_CREDIT = 0.7;
var IDENT_STEM_CREDIT = 0.5;
// [macro-fusion 0.2.150] 证据先分档，档内才谈权重。
// IMP_BAND —— 相邻两条记忆的词分差不到 17%（raw ≥ 0.85 × 上一档锚点）才算「同一档」，
//   权重（importance / 新鲜度 / 状态）只能在这一档里改判顺序，不能把一个证据差两倍的条目
//   抬成榜首（实测「0.2.147 改了什么」：总览 bm25 3.833 靠 impW 1.75 压过 bm25 7.02 的正解）。
// RECENCY_FLOOR —— 时间折扣有下限：旧记忆最多折到 0.6，不该因为旧就从榜上消失
//   （实测「评测台为什么封存」：正解 w=0.08，词分 6.869 却掉到第 5）。
// 这两个数跟 recency 豁免用的是同一个 85% 带——口径本来就该是一件事。
var IMP_BAND = 0.85;
var RECENCY_FLOOR = 0.6;
// [macro-fusion 0.2.165] 回执按置信档裁剪：bandize 早就把候选按「和榜首是一个量级吗」分好了档，
// 可回执一条不看它，照样按死 k 往回捞——真库 150 问上返回均值 9.80 条，而**正解 100% 落在
// band <= 0**（照抄池 95.5%、换说法 84.6%、锚点 90%），band0 平均只有 1.08 条。
// 也就是说默认回 10 条时，八条是同一批「沾边但不该看」的尾货，却要照价付 token。
// 这里只做一件事：回执 = 与榜首同档的那几条，但最少 RESULT_MIN_KEEP 条（免得一句话都没有）。
// 不改分数、不改排序、不改分档门槛；`opts.bandKeep:false` 或 `opts.minKeep:0` 一键回旧口径。
// 实测 minKeep=5：五池 hit@1 与 top5 与 k=10 **完全一致**（42/44、10/13、8/10、148/150、5/11），
// 回执均值 9.80 → 4.97（真库）、6.13 → 4.40（照抄）——省一半，一条不丢。
// minKeep=3 会更省（2.99）但真库换说池掉 2 条（11 → 9），所以 5 是「零损失」的那一格。
var RESULT_MIN_KEEP = 5;

// [macro-fusion 0.2.159] 时间锚：问句自己指了一个具体时刻（版本号 / 日期），它问的就是
// 「那一刻发生了什么」。这类问句上，新鲜度折扣与 stale 惩罚是在帮倒忙——被取代的是「现在的
// 准则」，不是「那一次交付的记录」。实测「0.2.146 加了什么」：正解是那条已 stale 的交付记录
// （bm25 4.864 对 4.849，本来就同档），stale 折扣 0.6 把它从榜首摁到第二。
// 只管这一件事：锚点上不折时间、不折状态。分档门槛、词分、覆盖度一个都不动（都量过，见 INTERNAL 9.166）。
var TIME_ANCHOR_RE = /\d+\.\d+\.\d+|20\d\d[-/.年]\d{1,2}([-/.月]\d{1,2})?/;
function anchorListOf(q) {
  const out = [];
  for (const m of String(q ?? "").matchAll(new RegExp(TIME_ANCHOR_RE.source, "g"))) out.push(m[0]);
  return out;
}
function timeAnchorOf(q, opts) {
  if (opts && opts.timeAnchor === false) return false;
  return TIME_ANCHOR_RE.test(String(q ?? ""));
}

// [macro-fusion 0.49.5] 反向时间意图：问「最早 / 第一次 / 当初 / 去年」时，问的是历史坐标，
// 不是「现在哪条最新」。此时新鲜度折扣会把正确答案往下压；关掉折扣只做到「不罚旧」，
// 两条同样相关的记忆仍会按 updated_at 让新的排前面。所以只在证据同档（raw ≥ 85% 榜首）里
// 给更早创建的条目一点年龄加成：最老的 +25%，最新的 +0。词分、覆盖度、分档门槛一个不动，
// 避免「越旧越对」压过「说的不是这件事」。开关 `earlyAnchor:false` 一键回旧口径。
var EARLY_ANCHOR_RE = /最早|第一次|最初|当初|起初|一开始|之前那个|之前那版|去年|当年|\b(?:earliest|first time|initially|originally|at first|back then|the first)\b/i;
var EARLY_AGE_BOOST = 0.25;
function earlyAnchorOf(q, opts) {
  if (opts && opts.earlyAnchor === false) return false;
  return EARLY_ANCHOR_RE.test(String(q ?? ""));
}
// 年龄按 created_at（没有才退 updated_at / last_accessed_at）在本次候选里归一化：
// 最老 = 1、最新 = 0。只有整池时间跨度大于 0 才算；同一天的一批记忆没有「更早」可言。
function earlyAgeFractions(docs) {
  let oldest = Infinity;
  let newest = -Infinity;
  for (let i = 0; i < docs.length; i++) {
    const t = Number(docs[i].created_at ?? docs[i].updated_at ?? docs[i].last_accessed_at);
    if (!Number.isFinite(t)) continue;
    if (t < oldest) oldest = t;
    if (t > newest) newest = t;
  }
  if (!(newest > oldest)) return null;
  const out = new Float64Array(docs.length);
  for (let i = 0; i < docs.length; i++) {
    const t = Number(docs[i].created_at ?? docs[i].updated_at ?? docs[i].last_accessed_at);
    out[i] = Number.isFinite(t) ? (newest - t) / (newest - oldest) : 0;
  }
  return out;
}

// [macro-fusion 0.2.160] 弱命中：榜首「只是沾到」的时候要说得出来。
// 覆盖度不足 = 这条问句的词只命中一小块；几乎并列 = 两个候选说得一样像。
// 两个判据都只决定「回执里多不多一句话」，不参与打分、不改排序、不动 min_rel：
// 真库 59 问上量过——触发 25 条里 18 条确实没中（覆盖 75%），误报 7 条。
var WEAK_COVER = 0.2;
var WEAK_GAP = 0.95;
// [macro-fusion 0.2.163] 覆盖度是「问句里那些词，这条到底占了几成」，属于内容证据；
// 而它此前只在协调因子里按 0.35 轻轻乘一下（缺一半词只掉 17%），挡不住「长文档靠词频
// 堆积压过精准短文档」。这里把它抬起来，缺口越大掉得越狠；分档门槛、词分一个字不动。
// [macro-fusion 0.2.164] 口径纠正：0.2.163 那组真库读数是错的——读数脚本把 db 行原样喂进
// search，而行里的 keywords 是 JSON 文本，引擎三处都按 Array.isArray 判空（kwToks / kwSets /
// 索引签名），于是关键词通道整条没生效：真库 150 问自找回被读成 0.867，实际是 0.987。
// 语料改回 db.listSearchable（keywords 是数组）之后，幂次带来的收益全部消失：
// 0.5/1.2 在 14 条换说法问句上只进 top5 9 条，比旧的 0.35/1（10 条）还退一条。
// 干净读数上的平台是 0.45 且线性：top5 10 → 12（远端仓库、反省 各进前五），一条 3→4 仍在
// 前五；照抄 42/44、换说法 10/13、锚点 8/10 一位不动。幂次留着当旋钮，默认给 1。
var COORD_W_DEF = 0.45;
// 幂次默认 1（线性）。0.2.163 曾按「缺口越大越该疼」给它 1.2，但那是踩在坏读数上做的决定：
// 干净语料上 1.2 会让真库换说法池少进一条 top5。除非将来有干净读数支撑，别再往上抬。
var COORD_POW_DEF = 1;
// [macro-fusion 0.2.179] 覆盖满的条目不该被长度稀释。BM25 的长度归一化假设是「长文里出现一个词
// 不稀奇」，可当一条记忆把问句的每个实词都盖住了（cover = 1.0），它不是在泛泛地谈这个话题，
// 它就是这个问题的那条记录；此时还能赢的短条目，赢在「短」，不在「答得全」。实测「评测台为什么封存」：
// 正解 611 字、cover 1.00、bm25 10.757；压制它的规则 102 字、cover 0.638、bm25 18.451——
// 词项覆盖满的那条反而被长度罚掉 71%。这里按 cover 线性打折长度惩罚（b 有效值 = b×(1-relief×cover)），
// cover 满 → 惩罚减半，cover 低 → 几乎不动。不改 k1、不改 idf、不改 n 与 df。
var COVER_LEN_RELIEF = 0.5;
// [macro-fusion 0.2.179] 缘由问句的回答仓是叙述层，不是规矩层。
// 问「评测台为什么封存」，答案是「2026-11-21 已封存、一晚烧了 ¥100」这条 project 记录；
// 压住它的是一条 imp=4 的 rules（「评测台禁止无预算花 key」）——它讲的是「该怎么做」，
// 一个字都没答「为什么」。词面高度重合是因为同一个实体，不是同一个问题。
// 两件事一起做：①缘由问句下规矩层折价 CAUSE_RULE_FOLD；②缘由问句不折新鲜度（问的是当初
// 为什么那样，旧是自然的，与 0.2.159 时间锚同源）。`causeAware:false` 一键回旧口径。
var CAUSE_RULE_FOLD = 0.6;
// [macro-fusion 0.2.180] 「这台机器还能不能用」问的是存在性，规矩条答的是「该怎么做」，折得比缘由问句更狠。
var SITUATION_RULE_FOLD = 0.3;
// [macro-fusion 0.2.161] 关键词字段被低估：真库 569 条 title 全空，keywords 是唯一的结构化桥，
// 而它只按 0.25 倍词频、+0.35 加成参与打分。抬到 0.35 / 0.6——读数与 tf 0.5/0.6 完全相同，
// 但 0.5 会把「只在 keywords 里提到的条目」压过「正文命中的条目」，破坏 0.2.152 立下的「标签不是正文」。
// 同读数选不破老规矩的那一个；tf 再往下（0.3/0.6）换说法池就掉回 0.429。
// [macro-fusion 0.2.162] 同义词桥：中文二元组这一层没有词形变化，「反省」与「反思」、「推送」与
// 「远端」在词面上就是零交集——换说法池 hit@1 卡在 0.500 的根本原因，不是排序不聪明，是**根本没有
// 可比的词**。这里补一条问句侧的单向扩词通道：
//   ① 表是手工的，只收「问句里常说、正文里常换个说法」的二字词；每条必须与 tokenize() 的二元组对齐，
//      三字以上的词要被切成二元组，所以表里不出现它们。
//   ② 只扩问句，不动文档；扩出来的词单独计分、权重 SYN_W < 1——换个说法能帮忙，但不能顶替原话。
//   ③ 覆盖度分母一个字节不动：扩词只加分，不进 qIdfSum，否则「问句更难满足」，会把真相关的条目一起裁掉。
//   ④ 倒排候选集必须把同义词的 postings 并进来，否则被剪掉的条目连分数都算不到。
//   ⑤ `synBridge:false` 一键回到旧口径。
// [macro-fusion 0.2.180] 「开个小门」是讲例外，不是讲筛掉。同一个词放进两组会把两道题一起搅坏：
// 它原来在噪声组里，问「要不要给接班的那条开个小门」被拽向「筛掉/噪声」那些条目；
// 挪进例外组（例外/豁免/放行/破例）之后，这一题直接翻成第一。两组不许有交集。
var SYN_GROUPS = [
  ["反省", "反思", "回味"],
  ["自测", "测试", "校验", "断言", "自检", "体检", "验证", "测到"],
  ["推送", "远端", "仓库", "上传", "发布", "提交"],
  ["拆开", "拆分", "重构", "改造"],
  ["接班", "取代", "接任", "移交"],
  ["筛掉", "过滤", "剔除", "噪声", "噪音", "口子", "让步"],
  ["评测", "榜单", "基准", "跑分"],
  ["例外", "豁免", "特例", "放行", "破例", "小门"],
  ["验收", "确认", "核对"],
  ["毛病", "缺陷", "问题", "踩坑"],
  ["省钱", "成本", "预算", "花钱"],
  ["线索", "来源", "出处"],
  ["吵架", "冲突", "矛盾"],
  ["耗时", "卡顿", "拖慢", "变慢"],
  ["学会", "记住", "记下"],
  ["封存", "冻结", "归档", "下线", "停用"],
  ["底线", "下限", "地板", "门槛"],
  ["口径", "说法", "叫法", "定义"],
  // [macro-fusion 0.4.0 · P5] 查询扩展第二段：口语 → 术语、中文 → 英文技术名词、常见错写。
  // 三条纪律不变：只扩问句不扩库、扩出来的词必须 df>0（没人命中就白算）、权重仍走 SYN_W < 1。
  // 与上面 18 组一样，组内互扩、组间不许有重复词（G21 的表形态判据会当场打红）。
  // 英文词按整词 tokenize（不受中文二元组限制），所以这里允许 2 字符以上的小写英文。
  ["卡住", "阻塞", "挂起", "卡死"],
  ["崩了", "崩溃", "报错", "出错", "失败"],
  ["令牌", "token"],
  ["缓存", "cache"],
  ["配置", "config"],
  ["索引", "index"],
  ["接口", "api", "端点"],
  ["字段", "field"],
  ["备份", "快照", "存档"],
  ["回滚", "还原", "恢复"],
  ["接线", "挂载", "接入", "拼装"],
  ["提速", "变快", "加速"],
  ["省下", "节省", "少花"],
  ["修好", "修复", "修掉", "补回"],
  ["日志", "log"],
  ["文档", "readme", "手册"],
  ["词表", "同义", "近义"],
  ["切片", "分片", "chunk"],
  ["向量", "vector"],
  ["超时", "timeout", "逾时"],
];
var SYN_W = 0.6;
// [macro-fusion 0.4.0 · P5] 扩词还有一道高频门：df 占全库三成以上的词，扩了只是把噪声撒到每一条上
// （idf 本来就低，收益≈0，却能把不相关条目抬进榜）。0.35 是「够常见但不至于到处都有」的分界，
// 判据量两件事：①df 超过 35% 的词一个都不许扩；②照抄池/锚点池逐条零漂移（扩表不能改老读数）。
// 第三参 n 缺省时这道门关着——老调用方（探针/外部脚本）行为一字不变。
var SYN_MAX_DF_RATIO = 0.35;
// [macro-fusion 0.28.4 · P1] 比例门的下限（见 `synExpandOf`）：小库里 floor(n*0.35) 恒为 0，
// 只兜到 1 会让「两条以上都有的词」一个都扩不了。只给声明层用，手工表与共现层照旧。
var SYN_MIN_DF_CAP = 2;
// 每个问句词最多扩几个：手工表一组平均 3~4 个，自学习最多 6 个，合流后按 6 截断。
// 截断是为了防「一个高频问句词被扩成一串，把整条 query 稀释掉」——扩词是桥，不是主力。
var SYN_MAX_PER_TERM = 6;
var SYN_MAP = null;
function synMapOf() {
  if (SYN_MAP !== null) return SYN_MAP;
  SYN_MAP = new Map();
  for (const group of SYN_GROUPS) {
    for (const t of group) {
      const cur = SYN_MAP.get(t);
      const add = group.filter((x) => x !== t);
      SYN_MAP.set(t, cur === void 0 ? add.slice() : [.../* @__PURE__ */ new Set([...cur, ...add])]);
    }
  }
  return SYN_MAP;
}
// [macro-fusion 0.4.0 · P5] 两个来源合流：手工表是种子（管「人已经确定的等价说法」），
// 共现表是自学习（管「新领域、新术语、新缩写——从来没人告诉过我它们是一回事」）。
// 第四参 cooc 缺省 null 时，行为与 0.3.0 一字不差：老探针和外部脚本调三个参数照样跑。
function synExpandOf(qTerms, df, n, cooc, forms, extra) {
  const map = synMapOf();
  // [macro-fusion 0.29.0 · P1] 小库下限，但**只兜「用户自己声明的对照」那一层**：
  // `floor(n * 0.35)` 在 n ≤ 5 时是 0，`Math.max(1, …)` 只把它抬到 1，于是两三条文档的新库里任何出现在 2 条以上的
  // 词都不许扩——刚建库的人写一句「口语对照：存档＝备份。」也连不上（实测：4 条文档 + 一条对照，问「存档放在
  // 哪个目录」时扩词表恒空，正解直接掉出候选）。声明是用户亲手写的等价关系，df 门在这里没有判断力，兜到 2 是
  // 把「按比例算出来是 0」这件事补上；统计共现与手工同义表照旧吃 0.35 的原门（它们在小库里最容易把噪声撒开，
  // 实测放宽会多捞一条同域条目）。
  // n ≥ 6 时 floor(n*0.35) 本来就 ≥ 2，两式恒等——大库逐位不变。
  const capRatio = Number.isFinite(n) && n > 0 ? Math.max(1, Math.floor(n * SYN_MAX_DF_RATIO)) : Infinity;
  const cap = capRatio;
  const capDecl = Number.isFinite(n) && n > 0 ? Math.max(SYN_MIN_DF_CAP, capRatio) : Infinity;
  const out = /* @__PURE__ */ new Map();
  const usable = (a, list, c = cap) => !qTerms.includes(a) && !list.includes(a) && (df.get(a) ?? 0) > 0 && (df.get(a) ?? 0) <= c;
  // 名额按**碎片**算（就是打分用的那个坐标系）。试过放宽到两倍、试过按整词算名额，两版在冷域
  // 十题上都更差（hit@3 0.90 → 0.60）：多出来的名额被同项目层的邻居占走（番茄/整枝/蚜虫），
  // 它们能命中别的条目，把答文档从第三挤到第四。扩词是桥，桥要窄。
  // [macro-fusion 0.5.0 · P1] 碎片只在**第二遍（桥那一遍）**投：第一遍必须与 0.4.1 逐位一致，
  // 连分数都不许漂（probe-cost 的 C5 快照守的就是这条），而把整词切碎会多命中一批碎片、
  // 把分数抬高（实测 40.096866 → 42.811168，名次不变但数字变了）。碎片是桥自己的词形，
  // 就该留在桥那一遍；第一遍只按 0.4.1 的老坐标系说话。
  const fragOk = forms instanceof Map;
  const push = (use, a) => {
    if (typeof a !== "string" || a.length === 0) return;
    if (usable(a, use)) use.push(a);
    if (!fragOk) return;
    // 邻居是整词，正文里是碎片：把整词切开的碎片算候选，否则「二甲双胍」永远匹配不上「二甲/甲双/双胍」。
    for (const f of tokenize(a)) {
      if (f.length < 2 || f === a || !usable(f, use)) continue;
      use.push(f);
    }
  };
  for (const t of qTerms) {
    const use = [];
    for (const a of map.get(t) ?? []) push(use, a);
    // [macro-fusion 0.6.37 · P1] 明确声明的对照（`A＝B`）比统计共现更可信：这个词在对照表里有对端时，
    // 共现层让位。两层叠着投会把同域里词汇最全的条目抬到真答案前面——实测纯池换说法 hit@1
    // 60% 而「关共现」70%，差的那 1 题就是被共现顶上来的（天文「照片一放大就发白」tw08 压 tw03）。
    const ownBridge = extra instanceof Map ? extra.get(t) : void 0;
    if (cooc instanceof Map && !(ownBridge !== void 0 && ownBridge.length > 0)) {
      for (const a of cooc.get(t) ?? []) push(use, a);
      // 问句里的碎片先落回整词，再查那个整词的邻居：降糖 → 降糖药 → 二甲双胍。
      if (forms instanceof Map) {
        for (const w of forms.get(t) ?? []) {
          if (w === t) continue;
          for (const a of cooc.get(w) ?? []) push(use, a);
        }
      }
    }
    if (use.length > 0) out.set(t, use.slice(0, SYN_MAX_PER_TERM));
  }
  // [macro-fusion 0.6.37 · P1] 第六参是「术语对照桥」：库里的 `口语＝术语` 对。这一层不管 fragOk——
  // 表里存的是整词（二甲双胍），而打分坐标系是碎片（二甲/甲双/双胍），不切碎就一个也命中不了。
  // 放在最后投，名额（SYN_MAX_PER_TERM）已被手工表与共现表占多少算多少：桥要窄，这层只是补位。
  if (extra instanceof Map) {
    for (const t of qTerms) {
      const use = out.get(t);
      const list = use === void 0 ? [] : use;
      let grew = false;
      for (const a of extra.get(t) ?? []) {
        if (typeof a !== "string" || a.length === 0) continue;
        if (list.length >= SYN_MAX_PER_TERM) break;
        if (usable(a, list, capDecl)) {
          list.push(a);
          grew = true;
        }
        for (const f of tokenize(a)) {
          if (list.length >= SYN_MAX_PER_TERM) break;
          if (f.length < 2 || f === a || !usable(f, list, capDecl)) continue;
          list.push(f);
          grew = true;
        }
      }
      if (grew && use === void 0) out.set(t, list);
    }
  }
  return out.size > 0 ? out : null;
}
// [macro-fusion 0.5.0 · P1] 词形桥的第二遍怎么并回第一遍：
// FORM_MERGE_W 是第二遍的权重（第一遍恒为 1），FORM_RRF_K 是 RRF 的平滑常数（取 60 是 RRF 惯例）。
// 实测：整份替换会把第一遍排第一的挤下去（财务「发票丢了还能报销吗」0 → 1）；权重 0.5 的 RRF
// 只补位不翻盘——第一遍第 1 名仍是第 1 名，第二遍捞回来的条目填进第 2、第 3 位
// （冷域十题 hit@3 0.40 → 0.80；宽池换说法两档 1.000 / 0.956 与第一遍逐位相同）。
var FORM_MERGE_W = 0.5;
var FORM_RRF_K = 60;
var KW_TF_W = 0.35;
var FIELD_KW_W_DEF = 0.6;
// ═══════════ [macro-fusion 0.6.37 · P1] 术语对照桥：把「口语＝术语」型条目从抢位者改回桥 ═══════════
// 记忆库里天然长着这种条目：`口语对照：发白＝过曝；小尾巴＝拖线；跟踪跑偏＝极轴误差`。它有两种身份——
// ①是**桥**：里面有用户嘴里说得出、正文里却写不出的说法，该拿去扩词；②是**答案**：只有在真问
// 「这词啥意思」时才是。0.6.36 之前引擎只认第二种，于是这类条目一边吸收掉问句里的全部口语词、
// 一边因为「短而密」拿到最高分，把真答案挤到 2–3 名：`probe-adapt` 冷域换说法 15 问里 13 问的
// 第一名就是同域的对照条目，hit@1 **0.0%**（hit@3 却有 80%——说明桥通、排序不通）。
// 挖表不靠人手工枚举（`SYN_GROUPS` 那 18 组是 0.4.0 的老账）：直接扫库里的 `A＝B` / `A=B`，
// 两侧都短、都真在库里出现才算一对；一条里对表占了正文三成以上的，判「对照型」并降权。
// 开关：opts.lookupBridge === false 关掉这一层（关掉后与 0.6.36 逐位相同）。
// 降权系数是量出来的，不是拍的（冷域换说法 10 问，`E:\Temp\cmp\sweep37.mjs`）：
// 1.0（不降）0% → 0.55 10% → 0.45 20% → 0.35 30% → 0.25 **50%** → 0.15 50% → 0.05 50%。
// 0.25 之后不再涨，说明剩下的 miss 不是对照条目造成的（是同域词面干扰，留给下一版）；
// 同词池（15 问）与 `probe-gold` 的照抄/锚点池在整个扫档里一处不动。
var LOOKUP_PEN_DEF = 0.25;
var LOOKUP_TYPE_RATIO = 0.35;
// [macro-fusion 0.19.0 · F34] 「一句话就说完了的对照」也是桥。原来这条降权要求 got.length >= 2，
// 于是「口语对照：存档＝备份。」这种单对条目**永远不降权**——实测问「存档放在哪个目录」时，
// 它拿 10.33 分压过真答案 9.78，用户第一眼看到的是词典而不是答案。单对条目正文基本就是
// 这张对照表（body ≤ 40 字），比多对条目更该当桥，所以按 body 长度另开一道口：
// 短单对 → 降权；长正文里顺口提一句的（body 长、对端占比低）照旧不降权。
var LOOKUP_TYPE_BODY = 40;
// ═══════════ [macro-fusion 0.6.39 · P1] 声明对照的对端与直接词同权：同域词面干扰的根在这里 ═══════════
// 0.6.37 把对照条目从「答案」降回「桥」，但桥搭好之后**走到对岸的词只拿 0.6 的扩词权重**，
// 于是「类名命中标题」总能压过「具体术语命中标题」：冷域问 `降糖药第一次吃多少量`，
// `降糖药调整原则`（md02，库里只有这一条沾「降糖药」且它在标题里）bm25 16.50 压住
// `二甲双胍起始`（md01，正解，靠 降糖药＝二甲双胍 这一对声明桥命中，标题里就写着 二甲双胍）
// 的 5.78；问 `星点老是跑偏怎么回事` 同理被 马赛克拼接（正文里出现「星点对齐」）压住。
// 病根不是「扩词太多」，是**声明桥与直接命中的待遇不对称**——用户亲口说「降糖药」，库里写着
// 「降糖药＝二甲双胍」，那 二甲双胍 就是这句话的另一种说法，不是「差不多相关」的邻居。
// 处方两条，都只作用于**声明对照（`A＝B`）**这一层，共现自学习层一个字不动（共现本来就宽，抬权会泛）：
//   ① `SYN_W_LOOKUP`：声明对端的权重从 synW（默认 0.6）提到 1.0，与直接词平权；
//   ② `BRIDGE_FIELD`：对端命中落在**标题/关键词**字段时，吃与直接词一样的字段加成
//      （`fw += FIELD_TITLE_W` / `fw += FIELD_KW_W`）——「这条的中心词就是那个对端」比
//      「正文里顺带提了一句」强得多，字段加成不该只有直接词能拿。
// 关掉：`opts.synWLookup`（设 1 恢复旧权重）、`opts.bridgeField === false`（不吃字段加成）。
var SYN_W_LOOKUP_DEF = 1;
var BRIDGE_FIELD_DEF = true;
// 歧义类名的直接命中折扣（见 P2）。0.7 是量出来的：冷域十题 hit@1 0.70 →（0.7）0.90 →（0.5）0.90
// 且 0.5 会把「同词池」里本来就对的题压低（照抄池 hit@1 1.00 → 0.93），所以取 0.7——够把类名从
// 「压死人」降到「让位」，又不至于把字面命中当噪声。
var DECL_DIRECT_W_DEF = 0.7;
// 单字桥（P4）：只在罕用词上建（df ≤ 8），只给「库里根本没有」的问句词用，权重很低。
var CHAR_BRIDGE_DF_MAX = 8;
var CHAR_BRIDGE_W_DEF = 0.3;
var CHAR_BRIDGE_CAP = 8;
// 单字桥一行里最多按几个词累加（超过就封顶）：命中多个罕用词才说明「讲的是同一件事」，
// 但一条靠字面巧合也能撞上三四个，所以封在 best × 3。
var CHAR_BRIDGE_SUM_CAP = 3;
// 中心语素桥是「补齐」，不是「硬凑」：问句里大半的词本库根本没有时（光合作用 / 七言绝句），
// 这件事就是没有，桥不许把它连出个答案来。只在「至少四分之一的词有落点」时开工。
// 短问句（少到 4 个词以下）不看比例——「缺肥」两个字就是全部，按比例算必然是 0。
var CHAR_BRIDGE_ANCHOR_RATIO = 0.25;
var CHAR_BRIDGE_ANCHOR_MIN_TOK = 4;
// 问句自己在问「这词等于什么」时不降权：这时候对照条目就是标准答案。
// [macro-fusion 0.19.0 · F39] 补上最常写的一种问法「X 是什么」——原来只认「是什么意思」，
// 于是「DSH 是什么」把定义条目按 0.25 压掉，答成隔壁那条。`是什么时候 / 是什么时间 / 是什么原因`
// 问的是时间或缘由，不是定义，用否定前瞻挡掉。
var LOOKUP_ASK_RE = /(对照|术语|别名|又叫|怎么称呼|叫什么|等于什么|是什么意思|指的是什么|啥意思|是什么(?!时候|时间|日期|原因))/;
var LOOKUP_PAIR_RE = /([^\s；;，,、。：:（）()＝=]{2,10})[＝=]([^\s；;，,、。：:（）()＝=]{2,10})/g;
function lookupPairsOf(text) {
  const out = [];
  LOOKUP_PAIR_RE.lastIndex = 0;
  let m;
  while ((m = LOOKUP_PAIR_RE.exec(text)) !== null) {
    if (m[1] !== m[2]) out.push([m[1], m[2]]);
  }
  return out;
}
// [macro-fusion 0.19.0 · F39] `＝` 之外，中文正文里另一种常见对照写法是定义动词：
// `DeepSeek Harness（简称 DSH）`、`GIL 全称全局解释器锁`、`回滚面 又称 回退面`。
// 三条边界，都是量出来的（`E:\Temp\f39-alias.mjs`）：
//   ① 只认 又称 / 又名 / 也叫 / 亦称 / 简称 / 全称(为) / 俗称 这七个动词。**`即` 故意不收**：
//      「重启即恢复」「改完即生效」在记忆正文里太常见，收了会把两个不相干的词连成桥；
//   ② 两侧都得是「词」：含 的/了/是/在/和/这/那/会/要 这类功能字的一律不算（「这个版本也叫 X」跳过）；
//   ③ 单侧最长 24 字（拉丁全称允许空格，`DeepSeek Harness` 要整体进桥，碎片另由 tokenize 拆）。
var ALIAS_VERB = "(?:又称|又名|也叫|亦称|简称|全称(?:为)?|俗称)";
var ALIAS_GAP = "[\\s（(]*";
var ALIAS_TAIL = "[\\s）)]*";
var ALIAS_DEF_RE = new RegExp("([^\\s；;，,、。：:（）()＝=]{2,12})" + ALIAS_GAP + ALIAS_VERB + "\\s*([^\\s；;，,、。：:（）()＝=]{2,12})", "g");
var ALIAS_LATIN_RE = new RegExp("([A-Za-z][A-Za-z0-9._-]*(?: [A-Za-z][A-Za-z0-9._-]*){0,3})" + ALIAS_GAP + ALIAS_VERB + ALIAS_TAIL + "\\s*([A-Za-z][A-Za-z0-9._-]*)", "g");
var ALIAS_STOP_CH = /* @__PURE__ */ new Set("的了是在有和与也就都还很更最不没我你他它这那哪个些么什怎为以对从到被把让使可会能要想说做".split(""));
function aliasTermOk(s) {
  if (s.length < 2 || s.length > 24) return false;
  if (/^[\d._-]+$/.test(s)) return false;
  for (const ch of s) if (ALIAS_STOP_CH.has(ch)) return false;
  return true;
}
function aliasPairsOf(text) {
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  const push = (a, b) => {
    if (a === b || !aliasTermOk(a) || !aliasTermOk(b)) return;
    const key = a < b ? a + "\u0000" + b : b + "\u0000" + a;
    if (seen.has(key)) return;
    seen.add(key);
    out.push([a, b]);
  };
  ALIAS_LATIN_RE.lastIndex = 0;
  let m;
  while ((m = ALIAS_LATIN_RE.exec(text)) !== null) push(m[1].trim(), m[2].trim());
  ALIAS_DEF_RE.lastIndex = 0;
  while ((m = ALIAS_DEF_RE.exec(text)) !== null) push(m[1], m[2]);
  return out;
}
// 一趟过全库：出「词 → 对端词」的双向桥表，以及「这条是不是对照型」的权重表。
// 权重表用 Float64Array（热路一次元素读），1 = 不降权。桥表只在扩词侧用，不进覆盖度、不进候选。
function addBridge(map, key, val, cap) {
  const max = Number.isFinite(cap) && cap > 0 ? cap : 6;
  const cur = map.get(key);
  if (cur === void 0) map.set(key, [val]);
  else if (cur.length < max && !cur.includes(val)) cur.push(val);
}
function buildLookupBridge(docs, n, opts) {
  const penW = Number.isFinite(opts.lookupPen) && opts.lookupPen >= 0 && opts.lookupPen <= 1 ? opts.lookupPen : LOOKUP_PEN_DEF;
  const syn = /* @__PURE__ */ new Map();
  const pen = new Float64Array(n).fill(1);
  let pairs = 0;
  let hitDocs = 0;
  for (let i = 0; i < n; i++) {
    const d = docs[i];
    const text = String(d?.title ?? "") + " " + String(d?.content ?? "");
    const got = lookupPairsOf(text).concat(aliasPairsOf(text));
    if (got.length === 0) continue;
    hitDocs += 1;
    let chars = 0;
    for (let k = 0; k < got.length; k++) {
      const a = got[k][0];
      const b = got[k][1];
      chars += a.length + b.length;
      pairs += 1;
      // 名额按「一条对照表里一个词最多几个对端」算：对端给六个够宽了，再多只是噪声。
      addBridge(syn, a, b);
      addBridge(syn, b, a);
      // 问句进 `synExpandOf` 时是碎片坐标系（降糖/糖药），表里却是整词（降糖药）：碎片也得登记，
      // 否则这张对表永远查不到。碎片只指向对端，不指向自己那一侧。
      for (const f of tokenize(a)) if (f !== a && f.length >= 2) addBridge(syn, f, b);
      for (const f of tokenize(b)) if (f !== b && f.length >= 2) addBridge(syn, f, a);
    }
    const body = text.replace(/\s+/g, "").length;
    // 两道口子都通向「这是术语表不是答案」：多对且对端占比高（chars/body ≥ 0.35），
    // 或者只有一对但整条正文就这么一句话（body ≤ 40）。后者是 F34 补的——原来它永远进不来。
    const shortOne = opts.lookupOnePair !== false && got.length === 1 && body <= LOOKUP_TYPE_BODY;
    if (body > 0 && (shortOne || (got.length >= 2 && chars / body >= LOOKUP_TYPE_RATIO))) pen[i] = penW;
  }
  return { syn: syn.size > 0 ? syn : null, pen, pairs, docs: hitDocs };
}
// [macro-fusion 0.6.39 · P4] 单字桥：库是两字碎片制的，问句里那种库里根本没有的词（缺肥）本来一个候选
// 都点不亮。汉字词的可解释单位是字，所以按**罕用单字**拆开落到库里真有的词上（肥 → 氮肥/施肥）。
// 三条例律：①只收 df ≤ CHAR_BRIDGE_DF_MAX 的词（常用字上的词连成一张网，连了就全是噪声）；
// ②只给 OOV 问句词用（库里有的词自己有倒排，不需要这层）；③权重 CHAR_BRIDGE_W 只有 0.3，
// 它负责「让够不着的东西被看见」，不负责「把它推到第一名」。
function buildCharBridge(docs) {
  // 候选词只从**关键词**里取，不从倒排的 df 里取。这是 0.6.39 量出来的：倒排是两字碎片制，
  // 按 df 建表等于把「径的 / 人要 / 份要」这种碎片也当成词，于是「明天北京…」这类
  // 与库毫无关系的问句也能撞上「径的」拿分，空手闸门整排失效（probe-gold G8 从 10/14 掉到 0/14）。
  // 关键词是主人自己写的真词（施肥 / 氮肥过量 / 堆肥），落点才对得上。
  // 只按**词尾字**建表：汉语复合词是「修饰语 + 中心语」，中心语素在尾巴上——
  // 缺肥↔施肥/氮肥 同类，缺肥↔肥配 不同类。位置不对义就不同，宁可少连。
  const seen = /* @__PURE__ */ new Map();
  for (let i = 0; i < docs.length; i++) {
    const ks = docs[i]?.keywords;
    if (!Array.isArray(ks)) continue;
    for (let j = 0; j < ks.length; j++) {
      const w = String(ks[j]);
      const len = w.length;
      if (len < 2 || len > 4) continue;
      let cjk = true;
      for (let ci = 0; ci < len; ci++) {
        if (w.charCodeAt(ci) < 11904) { cjk = false; break; }
      }
      if (!cjk) continue;
      seen.set(w, (seen.get(w) ?? 0) + 1);
    }
  }
  const acc = /* @__PURE__ */ new Map();
  for (const [w, d] of seen) {
    if (d > CHAR_BRIDGE_DF_MAX) continue;
    // 整词在碎片倒排里查不到（「氮肥过量」只有 氮肥/肥过/过量），所以把它的碎片按各自的
    // 中心语素收下：氮肥挂 肥、过量挂 量。碎片是「真词的碎片」，不是「正文里随便碰上的
    // 两个字」，落点才对；每个碎片仍然只按自己的词尾字当键，位置不对义就不同。
    for (let ci = 0; ci + 2 <= w.length; ci++) {
      const frag = w.slice(ci, ci + 2);
      const fch = frag[1];
      let cur = acc.get(fch);
      if (cur === void 0) { cur = []; acc.set(fch, cur); }
      let dup = false;
      for (let qi = 0; qi < cur.length; qi++) if (cur[qi][0] === frag) { dup = true; break; }
      if (!dup && cur.length < CHAR_BRIDGE_CAP * 3) cur.push([frag, d]);
    }
  }
  const out = /* @__PURE__ */ new Map();
  for (const [ch, list] of acc) {
    // 同一个中心语素上的候选按「几条记忆用它」升序取前 CAP 个：越罕用越像「同义的另一种说法」。
    list.sort((x, y) => x[1] - y[1] || (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
    const keep = [];
    for (let i = 0; i < list.length && keep.length < CHAR_BRIDGE_CAP; i++) keep.push(list[i][0]);
    out.set(ch, keep);
  }
  return out.size > 0 ? out : null;
}
function lookupTypeOf(docs) {
  const got = buildLookupBridge(docs, docs.length, {});
  let demoted = 0;
  for (let i = 0; i < got.pen.length; i++) if (got.pen[i] < 1) demoted += 1;
  return { pairs: got.pairs, docs: got.docs, demoted, penW: LOOKUP_PEN_DEF };
}
function hintWordsOf(hit, query) {
  const raw = hit && hit.keywords;
  let list = [];
  if (Array.isArray(raw)) list = raw;
  else if (typeof raw === "string" && raw.trim().length > 0) {
    const t = raw.trim();
    if (t.startsWith("[")) {
      try {
        const j = JSON.parse(t);
        list = Array.isArray(j) ? j : t.split(/[,，、]/);
      } catch {
        list = t.split(/[,，、]/);
      }
    } else list = t.split(/[,，、]/);
  }
  const q = String(query ?? "");
  const out = [];
  for (const w of list) {
    const one = String(w ?? "").trim();
    if (one.length < 2 || one.length > 12) continue;
    if (/^[0-9.\-/\s]+$/.test(one)) continue;
    if (q.includes(one)) continue;
    if (out.includes(one)) continue;
    out.push(one);
    if (out.length >= 3) break;
  }
  return out;
}
function weakHitOf(hits, opts) {
  const list = Array.isArray(hits) ? hits.filter((h) => h && typeof h === "object") : [];
  const o = opts ?? {};
  const coverMax = Number.isFinite(o.cover) ? o.cover : WEAK_COVER;
  const gapMax = Number.isFinite(o.gap) ? o.gap : WEAK_GAP;
  if (list.length === 0) return { weak: false, why: "", cover: 0, gap: 0, words: [] };
  const top = list[0];
  const second = list[1] ?? null;
  if (top.anchored === true) return { weak: false, why: "anchor", cover: typeof top.cover === "number" ? top.cover : 0, gap: 0, words: [] };
  const cover = typeof top.cover === "number" && Number.isFinite(top.cover) ? top.cover : null;
  const topScore = Number(top.score) || 0;
  const gapRaw = second !== null && topScore > 0 ? (Number(second.score) || 0) / topScore : 0;
  const gap = gapRaw > 1 ? 1 : gapRaw;
  const lowCover = cover !== null && cover < coverMax;
  const nearTie = second !== null && gap >= gapMax;
  const why = lowCover && nearTie ? "cover+near" : lowCover ? "cover" : nearTie ? "near" : "";
  return {
    weak: lowCover || nearTie,
    why,
    cover: cover === null ? 0 : Math.round(cover * 1e3) / 1e3,
    gap: Math.round(gap * 1e3) / 1e3,
    words: lowCover || nearTie ? hintWordsOf(top, o.query) : []
  };
}
function weakNoteOf(hits, opts) {
  const w = weakHitOf(hits, opts);
  if (!w.weak) return "";
  const pct = Math.round(w.cover * 100);
  const gapPct = Math.round((1 - w.gap) * 100);
  const whyText = w.why === "cover+near"
    ? safeKeyed("search.weakBoth", "榜首只覆盖了这条问句的 {pct}%，与第二名只差 {gap}%", { pct: String(pct), gap: String(gapPct) })
    : w.why === "near"
      ? (gapPct <= 1
        ? safeKeyed("search.weakTie", "榜首与第二名几乎同分")
        : safeKeyed("search.weakNear", "榜首与第二名只差 {gap}%", { gap: String(gapPct) }))
      : safeKeyed("search.weakCover", "榜首只覆盖了这条问句的 {pct}%", { pct: String(pct) });
  const words = w.words.length === 0 ? "" : safeKeyed("search.weakWords", "库里是这么说的：{words}。", { words: w.words.join("、") });
  return safeKeyed("search.weak", "这次弱命中：{why}。它可能只沾了一两个词，先看正文确认，别直接当结论。{words}要更准就换个词，或者收窄 level / project / days。", { why: whyText, words });
}

// [macro-memory 0.9.2 · W1] 档号 → 人话。三档语义写进回执图例：强（与榜首同档）/ 中 / 弱。
// 兜住两头：`-1`（指认 / 主体命中，词分为 0 也算最强证据）归「强」；`≥2` 一律归「弱」
// （档号上限无界，库大时能到 3、4）。非有限数 / 缺失一律返回空串 = 这一条不给档，
// 由调用方把整个字段省掉——宁可不给，也不许编一个「强」出来。
function bandLabelOf(band) {
  if (typeof band !== "number" || !Number.isFinite(band)) return "";
  if (band <= 0) return "强";
  if (band === 1) return "中";
  return "弱";
}

// [macro-memory 0.9.2 · W1] 三种「不知道」：空手要说得出**是哪一种空手**。
//
// 现状（0.9.2 之前）零命中只有一句话，外加 0.2.51 的「只在某几层里查」与 0.2.123 的闸门说明；
// 三件完全不同的事被说成同一句「没查到」，读者只能自己猜：
//
//   ① `库空`         —— 这个工作区一条记忆都没有（`docs.length === 0`）。用户该做的是**写一条**，
//                       而不是换词重查。现在回执却在教他换词 / 收窄 level，等于把人往错路上推。
//   ② `库里没有`     —— 库里有东西，但这个问句的实词**一次都没在库里出现过**（所有实词 df=0）。
//                       该做的是换词，并给几个库里真实的词当参照。
//   ③ `有但没排上来` —— 库里有、这个词也出现过，但拿到的那几条全落在弱档（`_band >= 2`），
//                       或干脆被收口折掉了。该做的是「降低门槛看弱候选」，不是换词。
//
// 判据全部来自本次检索已经算过的量（`docs` / 词表 / `_band`），不新增一次全库扫描、不改打分：
// 这个函数只**描述**发生了什么，一个字节都不影响排出来的结果。
//
// `df` 由调用方传进来更好（引擎内部有倒排）；没有就自己数一遍（`tokenize` 归一 + `Set` 去重），
// 结果与倒排口径一致：一个词出现在**多少条文档**里。
function verdictOf(docs, query, hits, opts = {}) {
  const list = Array.isArray(hits) ? hits : [];
  const docCount = Array.isArray(docs) ? docs.length : 0;
  const bands = list.map((h) => (typeof h._bandOut === "number" ? h._bandOut : h._band));
  const bandCounts = { strong: 0, mid: 0, weak: 0, none: 0 };
  for (const b of bands) {
    if (typeof b !== "number" || !Number.isFinite(b)) bandCounts.none++;
    else if (b <= 0) bandCounts.strong++;
    else if (b === 1) bandCounts.mid++;
    else bandCounts.weak++;
  }
  const dropped = Number(opts.dropped) || 0;
  const found = list.length + (dropped > 0 ? dropped : 0);
  // 空手三路里 ② 需要一个「这个词在库里出现过吗」的证据：实词集合与词频。
  const qTerms = [];
  {
    const seen = new Set();
    for (const t of tokenize(String(query ?? ""))) {
      if (t.length < 1 || seen.has(t)) continue;
      if (EN_STOPWORDS.has(t) || CJK_FUNC_WORDS.has(t)) continue;
      seen.add(t);
      qTerms.push(t);
    }
  }
  let dfs = opts.df ?? null;
  if (dfs === null) {
    dfs = new Map();
    if (Array.isArray(docs) && qTerms.length > 0) {
      for (const d of docs) {
        const hay = new Set(tokenize(`${String(d.title ?? "")} ${String(d.content ?? "")} ${Array.isArray(d.keywords) ? d.keywords.join(" ") : ""} ${String(d.project ?? "")}`));
        for (const t of qTerms) if (hay.has(t)) dfs.set(t, (dfs.get(t) ?? 0) + 1);
      }
    }
  }
  const seenTerms = qTerms.filter((t) => (dfs.get(t) ?? 0) > 0);
  const dfSeen = seenTerms.length;
  const dfTotal = qTerms.length;
  // 三条路的分派顺序不能换：先问「库是不是空的」（它对任何问句都成立），
  // 再问「词出现过吗」（有命中时不成立，所以先判 ①，再判「有没有命中」），最后才是「有但全弱」。
  //
  // 第二条要小心「有候选但一条都没进回执」：`found` 算的是 `hits.length + dropped`，
  // 所以 `dropped>0` 而 `hits` 空 = 全被收口折掉，这仍然是「有但没排上来」（词在库里、
  // 也排上过候选，只是没进回执），**不是**「库里没有」。只判 `found===0` 会把这一路判成 `ok`
  // ——那是这版第一次跑探针时 V2b 抓到的真错，记在这里防回归。
  let kind;
  if (docCount === 0) kind = "emptyLib";
  else if (found === 0 && dfSeen === 0) kind = "noSuchWord";
  // 「拿到手的全是无档条目」不是「有但没排上来」：档号缺失说明这次没算档（调用方没走
  // bandize / 走了 keepBand），拿它当证据说「这几条很弱」是编的。宁可不给判定，也不许替它下结论。
  // 所以 notRanked 只认**确实带档且确实弱**（`weak > 0`），`found > 0` 本身不算证据。
  else if (bandCounts.strong + bandCounts.mid > 0) kind = "ok";
  else if (bandCounts.weak > 0) kind = "notRanked";
  // 一条带档的都没有、但回执与候选都空：词在库里出现过（dfSeen>0）就是「没排上来」，
  // 否则是「库里没有」。dropped>0 归前者——它排上过候选，只是被收口折掉了。
  // 剩下的最后一种：回执里有条目但一条都没带档（`none>0`）→ 这次没算档，判不了强弱，
  // 按「有命中」处理（`ok`）——不许因为「没有档」就说人家弱。
  else if (found === 0 && dropped === 0) kind = dfSeen > 0 ? "notRanked" : "noSuchWord";
  else if (bandCounts.none > 0) kind = "ok";
  else kind = "notRanked";
  const out = { kind, docCount, found, dropped, bandCounts, dfSeen, dfTotal, libraryCount: Number(opts.libraryCount) || 0 };
  // 最接近的几个词：只在 ② 里有用，而且必须来自**库里真有**的词——编不出来就留空。
  if (kind === "noSuchWord" && dfTotal > 0) out.terms = qTerms.slice(0, 4);
  if (opts.explain === true) out.seenTerms = seenTerms;
  return out;
}

// 按证据分档：先按词分排，再从头扫，凡是掉到本档锚点 85% 以下就开新档。
// 档号升序即证据强度降序；权重只在同档内比较，跨档永远不许越级。
// [macro-fusion 0.2.165] 回执裁剪的唯一落点：按 band 收口，最少 RESULT_MIN_KEEP 条。
// 单独成函数是为了「词法一路」和「稠密融合一路」用同一个口径——两条路各裁一次会变成两套规矩。
// hits 必须已 bandize（每条带 _band）；返回前把 _raw / _ident / _band 一并摘掉，别漏进回执。
function trimByBand(hits, k, opts = {}) {
  const minKeep = Number.isFinite(opts.minKeep) && opts.minKeep >= 0 ? Math.round(opts.minKeep) : RESULT_MIN_KEEP;
  const want = Number.isFinite(k) && k > 0 ? Math.round(k) : hits.length;
  const sliced = hits.slice(0, want);
  const keepAll = opts.bandKeep === false || minKeep === 0;
  let sameBand = 0;
  for (const h of sliced) if (!(h._band > 0)) sameBand++;
  const keep = keepAll ? sliced.length : Math.min(sliced.length, Math.max(minKeep, sameBand));
  const out = sliced.slice(0, keep);
  for (const h of out) {
    delete h._raw;
    delete h._ident;
    delete h._band;
    delete h._dense;
    // [macro-memory 0.9.2 · W1] `_bandOut` 故意不在这里删（见 bandize 末尾的说明）：
    // 它是档位唯一能活到回执层的出口，删了 W1 就白做。`_` 前缀保证它不会自己漏进
    // 对外回执——回执字段是 `memory_search` 显式列的，多一个键也不会被 toString 带出去。
  }
  // [macro-fusion 0.2.167] 折掉的条数要跟着回执走：0.2.165 那道收口一直在切，
  // 但切完什么都不说——读者只看到「只给了 5 条」，不知道自己还少看了几条，
  // 也判断不出该不该要全量。挂在数组上的非枚举属性：JSON.stringify 看不见它，
  // Object.keys / for...of 也不受影响，旧调用方一个字节都不用改。
  // [macro-fusion 0.2.169] 上游已经折过一批时（语义补位那条路会折掉词法尾部），这里要**累加**：
  // 0.2.167 只报「这一刀折了几条」，上游折的全被这一层的 slice 悄悄抹平——于是救援路径
  // 明明折了 1 条，回执里一个字都不提。
  const upstreamTrim = Number(hits.trimmed) || 0;
  const dropped = sliced.length - out.length + upstreamTrim;
  if (dropped > 0) {
    try {
      Object.defineProperty(out, "trimmed", { value: dropped, enumerable: false, configurable: true });
    } catch {
    }
  }
  const upstreamRescue = Number(hits.rescueAdded) || 0;
  if (upstreamRescue > 0) {
    try {
      Object.defineProperty(out, "rescueAdded", { value: upstreamRescue, enumerable: false, configurable: true });
    } catch {
    }
  }
  const upstreamRescueTrim = Number(hits.rescueTrimmed) || 0;
  if (upstreamRescueTrim > 0) {
    try {
      Object.defineProperty(out, "rescueTrimmed", { value: upstreamRescueTrim, enumerable: false, configurable: true });
    } catch {
    }
  }
  return out;
}

// [macro-fusion 0.6.12] 定序只排前 k。
//
// 症状（`E:\Temp\cmp\prof012b.mjs` + `--cpu-prof`，10,000 条 / 300 问，单次 `search` 27.4ms）：
// 三个调用点（`search`、`literalFallback`、`keywordHitScore`）都是「bandize 全量 → 取前 k」，
// 而 bandize 内部把**全量**排了两遍：先按 `_raw` 排一遍定档（16.5% + 7.7% 采样），
// 再按 (档, 分数, 时间, id) 排一遍定序（16.1%）——加起来占一次热检索的四成，
// 全部花在「注定被 trimByBand 的 slice(0, k) 丢掉的那些条目」上。
//
// 处方两条，都不改口径：
//  ① 档位不再挂 Map<对象, 档>：算出来直接写在条目自己身上（`_bandTmp`），定序比较读属性而不是查表。
//     同一个 Map 在瓶颈里既是 set 热点（bandize 自证 4.9ms）又是 comparator 里的 get 热点。
//  ② 定序改成**有界堆选前 k**：档位仍按全量算（档是「相对榜首 85%」定义的，跳不掉），
//     但排序只对入选的 k 条做一次。传入 `limit`（= 调用点接下来要取的 k）时 hits 会被截到 k 条，
//     与 `trimByBand` 的 `slice(0, want)` / `keepBand` 的 `slice(0, k)` 逐位一致。
//
// 为什么截断是安全的：三个调用点在 bandize 之后**只**碰前 k 条（`trimByBand` 里
// `sliced.length - out.length` 用的也是 min(k, hits.length)），没有任何一处回头读第 k 条以后的东西。
// 判据 `tools/probe-order.mjs` O1–O8：与「全量排序再取前 k」的参考实现在 500 组随机语料上逐位对拍。
// [macro-fusion 0.6.13] 定档不再靠「全量对象排序」。
//
// 症状（0.6.12 之后复测 `E:\Temp\cmp\prof012b.mjs` + `--cpu-prof`，10,000 条 / 300 问）：
// bandize 仍占一次热检索的 21.5%，而其中大头是 `hits.slice().sort((a, b) => b[rawKey] - a[rawKey])`
// 那把**只为定档**的全量排序——为一堆注定进不了前 k 的条目，逐对调比较器、逐对读对象字段。
//
// 处方：档号其实只由「排序后的不同 raw 值」决定，于是
//  ① 把 raw 抄进 `Float64Array`，用 TypedArray 原生 `.sort()`（无比较器、纯数值排序）；
//  ② 按降序走一遍阈值链（`a_0 = max`、`a_{i+1} = 最大的 < 0.85·a_i`），得到锚点表；
//  ③ 每条用自己的 v 在锚点表上二分，档号 = 该锚点之后的锚点数（`m - 1 - lo`）——一次 log m 比较，不再排序。
//
// 退回路：raw 不是有限非负数（NaN / undefined / 负数）时阈值链「锚点严格下降」的前提不成立
// （负数时 `0.85·a_i > a_i`），此时退回 `setBandsBySort` 的老全量排序，口径一字不改。
// 指认（`_ident` / `_subj === 1`）照旧恒 -1 档，且不进阈值链（与老代码 `continue` 同义）。
//
// [macro-fusion 0.6.19] 定档不再靠「全量数值排序」。
//
// 症状（0.6.18 之后复测 `E:\Temp\cmp\prof012b.mjs` + `--cpu-prof`，10,000 条 / 300 问）：
// `setBandsByThreshold` 仍占 235.6ms（14.0%），其中 `vals.sort()` 一行独占 **164.9ms**——
// 锚点链只用到「排序后的不同值」，却先替一万条付一整趟全量排序。
//
// 处方：桶计数排序 + 桶内分段，全程不做全量排序。
//  ① 非负有限 double 的 IEEE 位模式与数值同序，取高 32 位再右移 16 位当桶号：同桶内最坏相差
//     6.25%，小于 `1 - IMP_BAND = 15%`，于是「同一桶里最多一个锚点，且桶内比该桶最大值小的那些
//     一律不够档」（0.941·a > 0.85·a）。
//  ② 计数排序把值按桶号攒进连续区间（桶内不排），再沿桶号从高到低走一趟：每个桶扫自己的分段，
//     取「< 0.85·上一个锚点」的最大值——那就是下一个锚点。整条链只往下走一趟，所有分段合计 n。
//  ③ 桶 0（0 与全部次正规数）相对跨度无上界，单独把该段排一遍再走链。
//
// 与「`vals.sort()` 后走阈值链」逐位一致：`tools/probe-band.mjs` B1–B6 拿随机语料（含 0、重复值、
// 次正规数、跨 1e±300 量级）与参考实现逐位对拍；`tools/probe-order.mjs` O1–O8 继续守「定档 + 定序
// vs 全量参考」。不是小端机器时退回原生排序，口径不变。
const RAWK_SHIFT = 16;
const RAWK_NB = 1 << (32 - RAWK_SHIFT);
// 1.0 的 IEEE 位模式是 0x3FF0000000000000：小端下 byte[7] = 0x3F、byte[6] = 0xF0。
const RAWK_LE = (() => {
  const b = new ArrayBuffer(8);
  const u = new Uint8Array(b);
  u[6] = 0xf0;
  u[7] = 0x3f;
  return new Float64Array(b)[0] === 1;
})();
const rawkHist = new Uint32Array(RAWK_NB);
const rawkBits = new Float64Array(1);
const rawkBitsU = new Uint32Array(rawkBits.buffer);
let rawkOut = new Float64Array(0);
let rawkTail = new Float64Array(0);
let rawkVals = new Float64Array(0);
// [macro-fusion 0.6.31] 上一趟碰过的最大的桶号：`rawkHist` 只清这一段（见 `anchorChainOf`）。
let rawkTopPrev = -1;

/** 值的桶号（高 32 位右移 16 位 → 16 位桶号，桶内最坏相差 6.25%）。 */
function rawkBucketOf(v) {
  rawkBits[0] = v;
  return rawkBitsU[1] >>> RAWK_SHIFT;
}

/** 排序版阈值链（0.6.12–0.6.18 的做法；小端缺席时仍用它）。 */
function anchorChainSorted(vals, n) {
  const anchors = []; // 先降序压进来，再翻成升序给二分用
  let anchor = -1;
  for (let i = n - 1; i >= 0; i--) {
    const v = vals[i];
    if (anchors.length === 0 || v < IMP_BAND * anchor) {
      anchors.push(v);
      anchor = v;
    }
  }
  anchors.reverse();
  return anchors;
}

/** 桶计数排序 + 桶内分段求锚点链（与 `anchorChainSorted` 逐位一致，但不做全量排序）。 */
function anchorChainOf(vals, n) {
  if (!RAWK_LE) {
    vals.subarray(0, n).sort(); // 只排前 n 个：rawkVals 是复用缓冲，尾巴上是上一轮的残值
    return anchorChainSorted(vals, n);
  }
  // [macro-fusion 0.6.31] 桶表只清「上一趟真碰过的那段」：`rawkHist` 是 65,536 格，
  // 老写法每问都整表 `fill(0)`（31.7ms / 3,000 问）再把 65,536 格累加成前缀和（26.4ms）——
  // 而一趟只碰 `0..top` 这么多桶（top 是这一趟最大的桶号），其余格子本来就是 0。
  // 清掉上一趟的 `0..rawkTopPrev` 之后，桶表回到「上一趟之前」的全零状态，前缀和也只需走到 `top`。
  if (rawkTopPrev >= 0) {
    rawkHist.fill(0, 0, rawkTopPrev + 1);
    rawkTopPrev = -1;
  }
  if (rawkOut.length < n) rawkOut = new Float64Array(n);
  const out = rawkOut;
  let top = -1;
  for (let i = 0; i < n; i++) {
    const b = rawkBucketOf(vals[i]);
    rawkHist[b] += 1;
    if (b > top) top = b;
  }
  let sum = 0;
  for (let b = 0; b <= top; b++) {
    const c = rawkHist[b];
    rawkHist[b] = sum;
    sum += c;
  }
  for (let i = 0; i < n; i++) {
    const v = vals[i];
    out[rawkHist[rawkBucketOf(v)]++] = v;
  }
  // 此刻 rawkHist[b] = 桶 b 的结束位置；桶 b 的区间是 [b === 0 ? 0 : rawkHist[b - 1], rawkHist[b])
  const desc = [];
  let anchor = -1;
  for (let b = top; b >= 0; b--) {
    const end = rawkHist[b];
    const begin = b === 0 ? 0 : rawkHist[b - 1];
    if (begin === end) continue;
    if (b === 0) {
      const len = end - begin;
      if (rawkTail.length < len) rawkTail = new Float64Array(len);
      for (let i = 0; i < len; i++) rawkTail[i] = out[begin + i];
      const seg = rawkTail.subarray(0, len);
      seg.sort();
      for (let i = len - 1; i >= 0; i--) {
        const v = seg[i];
        if (anchor < 0 || v < IMP_BAND * anchor) {
          desc.push(v);
          anchor = v;
        }
      }
      continue;
    }
    const t = anchor < 0 ? Infinity : IMP_BAND * anchor;
    let best = -1;
    for (let i = begin; i < end; i++) {
      const v = out[i];
      if (v < t && v > best) best = v;
    }
    if (best < 0) continue; // 这一桶全部 ≥ t，没有值能当锚点
    desc.push(best);
    anchor = best;
  }
  rawkTopPrev = top;
  desc.reverse();
  return desc;
}

function setBandsByThreshold(hits, rawKey) {
  const total = hits.length;
  // [macro-fusion 0.6.31] 校验与抄值合成一趟：老写法先整表校一遍（`_ident` / `_subj` / raw 三读），
  // 再整表抄一遍（又三读）——同一批刚分配好的命中对象要过两次手，第二次全在等内存。
  // 现在边校验边往 `vals` 里抄，校验失败直接 `return false`（这条路上 `vals` 写得半截也无妨：
  // 只有 `return true` 之后才有人读它，而 `anchorChainOf` 只认前 `plain` 格）。
  // 缓冲按 `total` 备而不是按 `plain` 备：`plain === total` 是常态，按 total 备就永远不用二次扩容。
  if (rawkVals.length < total) rawkVals = new Float64Array(total);
  const vals = rawkVals;
  let plain = 0;
  for (let i = 0; i < total; i++) {
    const h = hits[i];
    if (h._ident === true || h._subj === 1) {
      h._bandTmp = -1;
      continue;
    }
    const r = h[rawKey];
    if (typeof r !== "number" || !Number.isFinite(r) || r < 0) return false;
    vals[plain++] = r;
  }
  if (plain === 0) return true;
  const anchors = anchorChainOf(vals, plain); // 逐位同「vals.sort() + 阈值链」，见上方 0.6.19 说明
  const m = anchors.length;
  // [macro-fusion 0.6.28] 同分批量：档号是 raw 的纯函数，连着几条 raw 一模一样时只该二分一次。
  // 老实现每条都从头二分（`mid` / `anchors[mid]` / 比较三件套各一次），而候选里同分的很多
  // （分数只由少数几个量决定，10,000 条同构语料上大量并列）。一行记忆「上一值的档号」，
  // 相同就抄，不同才二分——`lastV` 用 -1 当哨兵（非指认的 raw 都是有限非负数）。
  let lastV = -1;
  let lastBand = 0;
  // [macro-fusion 0.6.30] 定档的定位从「每次纯二分」改成「先按比例猜一个下标，再在猜出来的那一半里二分」。
  // anchors 是升序去重表，raw 与它同源，所以 `(v - anchors[0]) / (anchors[m-1] - anchors[0])` 大体就是
  // v 在表里的相对位置。猜到的那一格先比一次：`anchors[est] >= v` 说明解在 [0, est]，否则解在 [est+1, m-1]
  // ——两个区间都由这次比较保证「里面一定有解」，所以区间内二分出来的下标与全量二分逐位相同（band 因此也逐位相同）。
  // 行级读数（0.6.29 剖面，`setBandsByThreshold` 六行合计 568ms / 9.4%）：`anchors[mid] >= v` 116.1、
  // 二分循环 101.2、`lo < hi` 99.0、`mid + 1` 89.5——都是「一条候选要走十几轮」的固定梯子。
  // 分布越平（raw 由少数几个量决定，本来就偏平），猜中率越高；猜偏了也只是区间变大，退回二分，仍然有界。
  const a0v = anchors[0];
  const aLv = anchors[m - 1];
  const spanV = aLv - a0v;
  const posScale = spanV > 0 ? (m - 1) / spanV : 0;
  for (let i = 0; i < total; i++) {
    const h = hits[i];
    if (h._ident === true || h._subj === 1) continue;
    const v = h[rawKey];
    if (v === lastV) {
      h._bandTmp = lastBand;
      continue;
    }
    let lo;
    if (!(v > a0v)) lo = 0;
    else if (v > aLv) lo = m;
    else {
      let est = ((v - a0v) * posScale) | 0;
      if (est > m - 1) est = m - 1;
      else if (est < 0) est = 0;
      let loI;
      let hiI;
      if (anchors[est] >= v) {
        loI = 0;
        hiI = est;
      } else {
        loI = est + 1;
        hiI = m - 1;
      }
      while (loI < hiI) {
        const mid = (loI + hiI) >> 1;
        if (anchors[mid] >= v) hiI = mid;
        else loI = mid + 1;
      }
      lo = loI;
    }
    lastV = v;
    lastBand = m - 1 - lo;
    h._bandTmp = lastBand;
  }
  return true;
}

/** 退回路：老的全量对象排序定档（0.6.12 及以前的做法，逐位保留）。 */
function setBandsBySort(hits, rawKey) {
  const byRaw = hits.slice().sort((a, b) => b[rawKey] - a[rawKey]);
  let band = -1;
  let anchorRaw = 0;
  for (const h of byRaw) {
    // [macro-fusion 0.2.150] 指认（问的正是这条 id）是最强证据形态，词分为 0 也不许被扫到最后一档。
    if (h._ident === true || h._subj === 1) {
      h._bandTmp = -1;
      continue;
    }
    const r = h[rawKey];
    if (band < 0 || r < IMP_BAND * anchorRaw) {
      band += 1;
      anchorRaw = r;
    }
    h._bandTmp = band;
  }
}

function bandize(hits, rawKey, limit = Infinity, opts = {}) {
  // [macro-memory 0.17.0 · W3] 这个函数**不吃** `expose`：档位照算，`_band` / `_bandOut`
  // 一个不少（见末尾那段注释）。露出面在「读出」的两个点切（hits 序列化 / render 头行）。
  // 签名里保留 `opts.expose` 只是让老调用点不必改参数形状——本函数不读它。
  const total = hits.length;
  if (total < 2) return hits;
  if (!setBandsByThreshold(hits, rawKey)) setBandsBySort(hits, rawKey);
  // [macro-fusion 0.6.3] 并列时不许「谁先进语料谁在前」：同一问句在两种插入顺序下会给出两套前十，
  // 而 docs 的顺序在生产里是存储层给的（更新会改 rowid、VACUUM/分页会改顺序），于是「同一问句同一答案」
  // 这条产品承诺就不成立，所有对外读数也变成「抽到的那一次」。定序改成 分档 → 分数 → 记忆更新得更晚的
  // 在前 → id 字典序，四个键全是数据本身的属性，与语料顺序无关（`probe-determinism` 钉住）。
  const orderOf = (a, b) => (a._bandTmp - b._bandTmp) || (b.score - a.score) ||
    (stampOf(a) < stampOf(b) ? 1 : stampOf(a) > stampOf(b) ? -1 : 0) || cmpText(a.id, b.id);
  // limit<=0 不许走有界路：`trimByBand` 在 k<=0 时 want=hits.length，等于要全序。
  const want = Number.isFinite(limit) && limit > 0 ? Math.round(limit) : total;
  if (want >= total) {
    hits.sort(orderOf);
  } else {
    // 有界堆：根是「当前入选里最差」的那条（orderOf 更大 = 更靠后）。
    const heap = [];
    const swap = (i, j) => { const t = heap[i]; heap[i] = heap[j]; heap[j] = t; };
    const siftUp = (i) => {
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (orderOf(heap[i], heap[p]) <= 0) break;
        swap(i, p);
        i = p;
      }
    };
    const siftDown = (i) => {
      for (;;) {
        const l = i * 2 + 1;
        if (l >= heap.length) break;
        const r = l + 1;
        let m = i;
        if (orderOf(heap[l], heap[m]) > 0) m = l;
        if (r < heap.length && orderOf(heap[r], heap[m]) > 0) m = r;
        if (m === i) break;
        swap(i, m);
        i = m;
      }
    };
    for (const h of hits) {
      if (heap.length < want) {
        heap.push(h);
        siftUp(heap.length - 1);
      } else if (orderOf(h, heap[0]) < 0) {
        heap[0] = h;
        siftDown(0);
      }
    }
    heap.sort(orderOf);
    hits.length = heap.length;
    for (let i = 0; i < heap.length; i++) hits[i] = heap[i];
  }
  const kept = hits.length;
  for (let i = 0; i < kept; i++) {
    const h = hits[i];
    h._band = h._bandTmp;
    if (h.explain !== void 0) h.explain.band = h._band;
    // [macro-memory 0.9.2 · W1] 档位得有一条活到回执层的路。
    // `trimByBand`（下面 :2839 附近）出口会把 `_raw` / `_ident` / `_band` 一并删掉——那是内部字段，
    // 该删。问题是档位本身是用户要看的：实测 `search(keepBand:false)` 与 `searchHybrid(...)` 两条路
    // 回来的 hit 上 `_band` 全是 undefined，唯一活到序列化的是 `explain.band`，而 explain 只在
    // explain=true 时才存在。于是另开一条不参与裁剪的出口 `_bandOut`，只在 bandize 这一处写。
    // 键名带 `_` 前缀是内部约定（不进对外回执的字段表），回执层由 `memory_search` 显式取用。
    //
    // [macro-memory 0.17.0 · W3] 露出面开关：`bandExpose:false` **不在这里切**。
    //
    // 第一次实现时把这一行写成 `if (expose) h._bandOut = h._band;`，探针 S3c/S3e 当场抓住：
    // 关掉之后 `verdictOf` 数出 `{strong:0,mid:0,weak:0,none:3}`——因为 `trimByBand` 在上一站
    // 就把 `_band` 删了（那行注释写得很清楚），`verdictOf` 的 `typeof h._bandOut === "number"
    // ? h._bandOut : h._band` 兜底实际上**只依赖 `_bandOut`**。切在这里等于把「算档」一起关了：
    // 第三种「不知道」（有命中但全在弱档）会退化成 `ok`，空手判定失去地基。
    //
    // 所以 `_bandOut` 是**判据载体**，无条件都写；`expose` 只在两个「读出」的点生效：
    // ① `memory_search` 序列化 hits 时的 `band` 字段；② render 头行里的 `· 强/中/弱`。
    // 这也是本仓一以贯之的那条：回滚开关要切在「读出」一侧，不切「算出」一侧。
    h._bandOut = h._band;
    delete h._bandTmp;
  }
  return hits;
}

// [macro-memory 0.17.0 · W3] 空手判定的绝对分线（硬闸）——**判据只有这一份**。
//
// `memory_search` 工具与纯函数 `search()` 都调它，两处不许各写一套：计划 §1.4 要求
// `--guard=on/off` 两档各跑一次 LoCoMo，而 bench 走的是 `Meow.search`（不进工具层），
// 判据若在工具里，量化就量不到——那正是「只报开着那一档」的另一种写法。
//
// 为什么要有这一刀：`verdictOf` 只认「有档且弱」，可实测里最脏的不是弱档，是**噪音命中**——
// 152 道与库无关的题里有 19 道能撞上候选（133 道本来就零命中，verdictOf 已经处理了），
// 这 19 道的首分从 1.42 排到 4.85，全靠「沾了一两个常见词」挤进回执，档位还可能是「强」。
// 让它们过闸，读者拿到的就是「找到 3 条」，而这三条没有一条答得上问题。
//
// 阈值怎么来的（`docs/INTERNAL.md` §9.302 记着完整读数）：同一份 40 条语料、192 道题上
// 把三套判据 × 十档线全跑了一遍：
//   · 判据 A（只看首分）线 5.0 → 负题 19/19 全拦，但正题误切 4 道
//     （2.81 maskNonCode / 3.28 基线宽裕系数 / 4.30 快照留几份 / 5.73 写盘前做什么，全是真答案）；
//   · 判据 B（首分低且首条非强档）/ C（首条无档且首分低）读数**完全一样**，
//     线 5.5 → 正题误切 1 道、负题拦下 9/19。
// 也就是说「强档」不代表真相关：负题 9 条噪音是强档（相机光圈 1.45 / 汇率 1.45 / 雪花 1.56 /
// 火星 2.08 / 身份证 2.45 / 衣服缩水 2.51 / 海浪 2.60 / 极光 2.77 / 北极熊 3.52 / 彩虹 3.59），
// 正题低端也有强档（2.81/3.28/4.30）。所以取 **判据 C**：优先保正题（宁可少拦，不可错切真答案），
// 线画 **5.5**——被切掉的那 1 道是「多久换一次气」1.48，本来就是弱匹配；漏过的仍走 `notRanked` 文告。
//
// 顺带记一笔反直觉的事实：`bandize` 在 `hits.length < 2` 时直接返回，所以**高分也可能无档**
// （「潮汐表怎么看高低潮」14.58 分、`none:1`），判据 C 的「无档」不必然等于「低分」——
// 两个条件必须同时成立才判空，这是它误伤率低的原因。
const EMPTY_GUARD_FLOOR = 5.5;

/** 一档命中的档号：`_bandOut` 优先（`trimByBand` 会删 `_band`，见 bandize 尾注），退到 `_band`。 */
function bandNoOf(h) {
  if (h === null || h === void 0) return void 0;
  return h._bandOut === void 0 ? h._band : h._bandOut;
}

/**
 * 这一问该不该当空手（纯判据，不碰输入）。
 *
 * @returns {{fires: boolean, top: number, floor: number}} `top` 是首条分数（没有命中时 0）。
 *
 * 三条自我保护：
 *  ① `floor <= 0` 时整刀不生效（等于关）；
 *  ② 首条必须**没有档位**（`bandLabelOf` 空）才算「沾了个词」；有档就说明 `bandize` 认过它，
 *     交给下游 `notRanked` / `weakNote` 去说，不在这里硬切；
 *  ③ 判据只读分数与档位，不改任何一条（清零由调用方做）。
 */
function emptyGuardFires(hits, opts = {}) {
  const floor = Number.isFinite(opts.floor) ? opts.floor : EMPTY_GUARD_FLOOR;
  const top = Array.isArray(hits) && hits.length > 0 ? hits[0] : null;
  const score = top === null ? 0 : Number(top.score);
  if (!(opts.on === true) || !(floor > 0) || top === null) return { fires: false, top: score, floor };
  const band = bandNoOf(top);
  const bare = typeof band !== "number" && bandLabelOf(band) === "";
  return { fires: Number.isFinite(score) && score < floor && bare, top: score, floor };
}

/** 两条记忆谁排前面：更新得更晚的在前，同刻按 id 自然序（下标版，给只拿得到 docs 下标的排序用）。 */
function laterFirst(docs, x, y) {
  const sx = stampOf(docs[x]);
  const sy = stampOf(docs[y]);
  if (sx !== sy) return sx > sy ? -1 : 1;
  return cmpText(docs[x].id, docs[y].id);
}

/** 记忆的「更新时刻」按毫秒数比：数字原样、ISO 字符串解析、其余算 0（缺字段的共同起跑线）。 */
function stampOf(h) {
  const v = h === null || h === void 0 ? void 0 : h.updated_at;
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (typeof v === "string" && v !== "") {
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : 0;
  }
  return 0;
}

// [2026-12-01 · 0.23.0 冷启动] 切段结果按字符串记住。这个比较器在 cooc 桥词表的排序里被调了上亿次
// （真库 2,660 条建一次表 165s：`cmpText` 自占 28.8%，它内部那条 `\d+|\D+` 正则再占 10.4%），
// 每次都重跑同一条正则、切同一批词。切段只由字符串本身决定，记住它不改变任何一次比较的结果
// （同一个 x 必得同一只数组），比较逻辑一行没动。上限 20,000：词表规模就是这个量级，
// 超了整张清掉重建——清空只影响速度，不影响结果。
const CMP_TEXT_SEGS = new Map();
const CMP_TEXT_SEGS_MAX = 20000;
function cmpSegsOf(s) {
  let segs = CMP_TEXT_SEGS.get(s);
  if (segs === void 0) {
    if (CMP_TEXT_SEGS.size >= CMP_TEXT_SEGS_MAX) CMP_TEXT_SEGS.clear();
    segs = s.match(/\d+|\D+/g) ?? [];
    CMP_TEXT_SEGS.set(s, segs);
  }
  return segs;
}

/** 字典序比较：按码元，不按 locale（locale 会随机器变，定序也就跟着变）；数字段按数值比，
 *  这样 `D1:2` 排在 `D1:10` 前面——纯码元序会把 10 排到 2 前面，与「时间先后」正好相反。 */
function cmpText(a, b) {
  const x = a === null || a === void 0 ? "" : String(a);
  const y = b === null || b === void 0 ? "" : String(b);
  if (x === y) return 0;
  const xa = cmpSegsOf(x);
  const ya = cmpSegsOf(y);
  for (let i = 0; i < Math.min(xa.length, ya.length); i++) {
    const p = xa[i];
    const q = ya[i];
    if (p === q) continue;
    const pd = p.charCodeAt(0) >= 48 && p.charCodeAt(0) <= 57;
    const qd = q.charCodeAt(0) >= 48 && q.charCodeAt(0) <= 57;
    if (pd && qd) {
      const pn = Number(p);
      const qn = Number(q);
      if (pn !== qn) return pn < qn ? -1 : 1;
      if (p.length !== q.length) return p.length < q.length ? -1 : 1;
      continue;
    }
    return p < q ? -1 : 1;
  }
  return xa.length === ya.length ? 0 : xa.length < ya.length ? -1 : 1;
}
var IDENT_RES = [
  /[A-Za-z]:\\[^\s，。；、）)\]】]+/g,
  /(?:[\w.@-]+\/){2,}[\w.@-]+/g,
  /[\w.-]+\.(?:js|mjs|cjs|ts|tsx|json|md|db|py|ps1|yml|yaml|toml|txt|zip|exe|dll|log)\b/gi,
  /\b\d+\.\d+\.\d+\b/g,
  /\b\d{4}-\d{2}-\d{2}\b/g,
  /\b0m[a-z0-9]{5,}\b/gi,
  /\b[0-9a-f]{7,40}\b/gi,
  /\b[a-z][a-z0-9]*(?:[-_][a-z0-9]+)+\b/gi,
  /\b[a-z][a-z0-9-]*\/[a-z][a-z0-9.-]+\b/gi
];
function identsOf(query) {
  const src = String(query ?? "");
  const out = [];
  if (src.length === 0) return out;
  for (const re of IDENT_RES) {
    re.lastIndex = 0;
    for (const m of src.matchAll(re)) {
      const t = String(m[0]).toLowerCase();
      if (t.length < IDENT_MIN) continue;
      if (!out.includes(t)) out.push(t);
    }
  }
  const kept = out.filter((t) => !out.some((u) => u !== t && u.length > t.length && u.includes(t)));
  return kept.slice(0, IDENT_MAX);
}
function identCreditOf(ident, hay) {
  if (hay.includes(ident)) return 1;
  const parts = ident.split(/[\\/]+/);
  const base = parts[parts.length - 1] ?? "";
  if (base !== ident && base.length >= IDENT_MIN && hay.includes(base)) return IDENT_BASE_CREDIT;
  const stem = base.replace(/\.[a-z0-9]+$/, "");
  if (stem !== base && stem.length >= IDENT_MIN && hay.includes(stem)) return IDENT_STEM_CREDIT;
  return 0;
}
function verbatimOf(idents, hay) {
  let sum = 0;
  const matched = [];
  for (const t of idents) {
    const c = identCreditOf(t, hay);
    if (c > 0) {
      sum += c;
      matched.push(c >= 1 ? t : t + "(局部)");
    }
  }
  return { ratio: idents.length === 0 ? 0 : Math.min(1, sum / idents.length), matched };
}
// [macro-fusion 0.6.11] 「库里有什么」的那一半，不该每问一次重拼一遍。
// 读数（`E:\Temp\cmp\scale011.mjs` / `scale011b.mjs`，660 / 2,000 / 5,000 / 10,000 条同构语料）：
// 问句里带标识符时（英文问句基本都带），原样匹配通道占一次热检索的 **35.7% / 50.6% / 42.7% / 42.9%**；
// 这一块里「逐条拼 haystack + toLowerCase」占 **5.78ms / 10.49ms ≈ 55%**，真正的逐条比标识符只要 0.51ms。
// 也就是钱全花在「把每条记忆重新拼成一个字符串」——而这件事跟问什么毫无关系，只跟库有什么有关，
// 它本来就该跟切词表、倒排表一起待在索引里。
// 三条命门（和 0.6.10 同一个道理，但落点不同）：
//   ① haystack 只由「这条记忆的字段」决定：id + project + docText（标题/正文/关键词），全小写。
//   ② 它待在索引里，就必须被签名覆盖：project 原先不在签名里——这是 0.6.10 没暴露的洞，
//      因为老实现每问现拼所以看不出来，一旦搬进索引，「改 project 不重建」就成了拿旧串答新库。
//   ③ 懒建 + 记账：没有标识符的问句一条 haystack 都不许建（中文问句占绝大多数），
//      有标识符时只建真正参与比较的条目，且同一张库连问多次只付一次钱。
const verbStats = { calls: 0, built: 0, reused: 0 };
function verbatimHayStats() {
  return { ...verbStats };
}
function resetVerbatimHayStats() {
  verbStats.calls = 0;
  verbStats.built = 0;
  verbStats.reused = 0;
}
function verbatimInputs(query, docs, opts, textOf, hayFor = null, identsIn = null) {
  verbStats.calls++;
  const idents = identsIn ?? (opts.verbatim === false ? [] : identsOf(query));
  return {
    idents,
    // 语义与老实现逐字相同（`docs.map((d) => textOf(d).toLowerCase())` 的下标版）：
    // 给了 `hayFor`（索引里的懒建访问器）就用它，否则退回现拼——keywordHitScore 走的就是后者，
    // 它的 haystack 少 id/project、只含标题/正文/关键词。
    hayOf: idents.length === 0 ? null : (hayFor ?? ((di) => textOf(docs[di]).toLowerCase())),
    // [macro-fusion 0.6.30] 这两张账是「每问一次、按库的大小铺一遍」的：`docs.map(() => null)` 与
    // `docs.map(() => 0)` 各自要走一遍 map 回调（10,000 条 = 20,000 次闭包调用，行级读数 262.3ms / 4.1%），
    // 而它们要的只是一张铺满同值的定长表。`new Array(n).fill(v)` 是同值铺表的原生快路：结果逐位相同
    // （同样的长度、同样的下标、同样的 `null` / `0`），只是不再为每个下标调一次函数。
    rawVerbatim: new Array(docs.length).fill(null),
    subjRatio: new Array(docs.length).fill(0)
  };
}
// [macro-fusion 0.2.153] 检索的固定开销：以前每问一次就把整库重新切一遍词、重建 tf/df——
// 1200 条记忆时单问 108ms，其中切词 30ms、建表 36ms、打分 42ms。可这三样里，
// 前两样跟「问什么」毫无关系：库没变，切出来的词和表也不会变。
// 所以把「跟问句无关的那一半」提出来做成一张索引：同一次会话里连问五个问题，
// 只该付一次切词的钱。索引带签名（条数 + 每条 id/更新时间/正文长度的哈希），
// 签名不对就重建——宁可多花 30ms，也不许拿旧表答新库。
//
// [macro-fusion 0.6.10] 签名自己也要记账：签名是**每问一次**都要算的固定开销，
// 而它算的东西（「库还是不是上一张库」）绝大多数时候答案是「没变」。
// 实测（660 / 2,000 / 5,000 / 10,000 条同构语料，`E:\Temp\cmp\scale010.mjs`）：
// 签名占一次热检索的 **28.8%–30.6%**，且随条数线性涨（0.96 / 2.84 / 7.04 / 14.16ms）。
// 钱花在两处：①每条都要切头 40、切尾 40、把关键词 join 成串——三次分配；
// ②逐字符 Math.imul 的 FNV 混算。既然「同一条记忆、字段没动」就该给出同一个数，
// 那就按**条**记账：WeakMap 以 doc 对象为键，存「上次算出的条级哈希 + 参与计算的字段快照」，
// 下次来先做值比较（字符串 === 在原生侧是 memcmp，比 JS 逐字符混算便宜一个量级），
// 全等就直接复用条级哈希。三条命门：
//   ① 比较的必须是**值**不是对象身份：同一对象就地改 content / 就地改 keywords 数组，
//      对象还是那个对象，值已经变了——签名必须跟着变，否则「拿旧表答新库」。
//   ② 条级哈希必须**与外部状态无关**才能缓存：老实现把每条一路 XOR/imul 进同一个滚动值里，
//      同一条的贡献随「前面有谁」变化，天然不可缓存。改成「每条先算自己的 32 位哈希，
//      再折进总账」，条级值就只由这条自己决定。
//   ③ 不参与缓存的形状（字段是对象、keywords 元素不是标量）走直算路径：缓存只许接
//      「值比较就能判断有没有变」的条目，判不了就别猜。
const SIG_DOC_CACHE = new WeakMap();
const sigStats = { calls: 0, hashed: 0, reused: 0, rebuilt: 0 };
function indexSignatureStats() {
  return { ...sigStats };
}
function resetIndexSignatureStats() {
  sigStats.calls = 0;
  sigStats.hashed = 0;
  sigStats.reused = 0;
  sigStats.rebuilt = 0;
}
function sigPrim(v) {
  const t = typeof v;
  return v === null || v === undefined || t === 'string' || t === 'number' || t === 'boolean';
}
// [macro-fusion 0.6.27] 混算提成模块级纯函数、首尾各 40 字按区间直接混：
// 老写法每条都要现造两只闭包（put / sep），content 的首尾还要各 `slice` 出一只临时串。
// 一万条 = 两万只闭包 + 两万只临时串，全落在 GC 账上。算术一位没动（FNV 同乘同异或）。
function sigMixStr(h, s) {
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}
function sigMixRange(h, s, from, to) {
  for (let i = from; i < to; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}
function sigSep(h) {
  h ^= 0x7c;
  return Math.imul(h, 16777619) >>> 0;
}
// 条级哈希：字段、顺序、分隔符与 0.2.153 那版逐字相同（探针拿参考实现横比），只是不再共享滚动值。
function sigDocHash(d, kw) {
  let h = 2166136261 >>> 0;
  // 只看长度会把「同一秒内等长改写」当成同一张库：字数一样、头尾一动就漏。
  // 取「长度 + 头 40 + 尾 40 + 标题全文 + 关键词全文 + 会话」——比全量哈希便宜一个量级，
  // 又把「等长改写」压到几乎不可能（真要撞上，得同时保住字数、首尾 80 字与标题关键词）。
  h = sigSep(sigMixStr(h, String(d?.id ?? '')));
  h = sigSep(sigMixStr(h, String(d?.updated_at ?? d?.updatedAt ?? '')));
  const content = String(d?.content ?? '');
  h = sigSep(sigMixStr(h, String(content.length)));
  h = sigSep(sigMixRange(h, content, 0, content.length < 40 ? content.length : 40));
  h = sigSep(sigMixRange(h, content, content.length < 40 ? 0 : content.length - 40, content.length));
  h = sigSep(sigMixStr(h, String(d?.title ?? '')));
  // [macro-fusion 0.6.6] 关键词也走 kwList：字符串形态的词表换了内容同样是「另一张库」，
  // 只认数组会让「逗号串被改写」漏过签名、拿旧索引答新库。
  for (let i = 0; i < kw.length; i++) {
    if (i > 0) h = sigMixStr(h, '\u0001');
    h = sigMixStr(h, String(kw[i] ?? ''));
  }
  h = sigSep(h);
  h = sigSep(sigMixStr(h, String(d?.source_session ?? '')));
  // [macro-fusion 0.6.11] project 也进签名：它不进切词表，但进「原样匹配」那份 haystack。
  // 索引里存了 haystack 之后，project 一改而签名不变，就等于拿旧 haystack 答新库
  // （探针 `probe-verbatim` V4 就是拿这一条当红样本：去掉这行立刻红）。
  h = sigSep(sigMixStr(h, String(d?.project ?? '')));
  return h >>> 0;
}
function sigKwSame(raw, store) {
  if (Array.isArray(raw)) {
    if (!Array.isArray(store)) return false;
    if (raw.length !== store.length) return false;
    for (let i = 0; i < raw.length; i++) if (raw[i] !== store[i]) return false;
    return true;
  }
  return raw === store;
}
function sigDocOf(d) {
  sigStats.hashed++;
  const obj = d !== null && typeof d === 'object';
  const cacheable = obj && sigPrim(d.id) && sigPrim(d.updated_at) && sigPrim(d.updatedAt) &&
    sigPrim(d.content) && sigPrim(d.title) && sigPrim(d.source_session) && sigPrim(d.project);
  if (!cacheable) {
    sigStats.rebuilt++;
    return sigDocHash(d, kwList(d));
  }
  // 关键词元素也得是标量才敢缓存：元素是对象时 String() 可能随它自己的状态变，值比较判不出来。
  const rawKw = d.keywords;
  const kwOk = Array.isArray(rawKw) ? rawKw.every(sigPrim) : sigPrim(rawKw);
  const prev = kwOk ? SIG_DOC_CACHE.get(d) : void 0;
  if (prev !== void 0 && prev.id === d.id && prev.u1 === d.updated_at && prev.u2 === d.updatedAt &&
      prev.c === d.content && prev.t === d.title && prev.s === d.source_session && prev.p === d.project &&
      prev.kwOk === kwOk && sigKwSame(rawKw, prev.kw)) {
    sigStats.reused++;
    return prev.h;
  }
  const kw = kwList(d);
  const h = sigDocHash(d, kw);
  sigStats.rebuilt++;
  if (!kwOk) return h;
  SIG_DOC_CACHE.set(d, {
    id: d.id, u1: d.updated_at, u2: d.updatedAt, c: d.content, t: d.title, s: d.source_session, p: d.project,
    kwOk, kw: Array.isArray(rawKw) ? rawKw.slice() : rawKw, h
  });
  return h;
}
// [macro-fusion 0.6.20] 条级哈希的对齐行缓存：同一张库连问 N 个问题，不要再走 N 遍 WeakMap。
// 病根：`sigDocOf` 占热检索采样 17.4%（10,000 条 × 每问一遍），其中大头是「每条一次 WeakMap.get」
// ——键是文档对象，10,000 条就是 10,000 次哈希表查找，而同一个数组第 2 次进来时这些位置一模一样。
// 处方：按「数组下标」对齐的侧表（`new Array(n)`），行里存的就是 `SIG_DOC_CACHE` 里那份条级记录；
// 校验还是逐字段比（id / updated_at / updatedAt / content / title / source_session / project / 关键词），
// 只是把「查表」换成「按下标取」。
// 三条不许省的：
//   ① 只有**同一个数组**第 2 次进来才铺行（`visits >= 2`）。调用方每次新建数组时（真库里很常见），
//      多铺一张 10,000 格的空表纯属反过来变慢，所以首次访问只记一格计数、不分配。
//   ② 行缓存不放过任何一条不该缓存的：非标量字段、关键词元素不是标量的条目，行里留空、照旧现算，
//      计数（hashed / reused / rebuilt）与不带行缓存时逐次相同——`verify.mjs` 钉着 calls 2 / 复用 1 / 重算 1。
//   ③ 合并顺序必须与原来逐条异或的顺序一致（行缓存只换「取值方式」，不换顺序），否则签名会变，
//      `probe-signature` 与索引缓存的键一起崩。
const SIG_ROW_CACHE = new WeakMap();
function sigRowFor(docs, n) {
  let slot = SIG_ROW_CACHE.get(docs);
  if (slot === void 0 || slot.n !== n) {
    slot = { n, visits: 0, row: null };
    SIG_ROW_CACHE.set(docs, slot);
  }
  slot.visits++;
  if (slot.row === null && slot.visits >= 2) slot.row = new Array(n);
  return slot;
}
// 行命中时计数与 `sigDocOf` 完全同口径：hashed++（每条都算一次）+ reused++（复用上次的哈希）。
function sigDocOfRow(row, i, d) {
  const e = row[i];
  // 非对象的 d 一律照旧现算：条级记录只对「字段全是标量的对象」才有意义，
  // 拿 undefined 互相比会把两条形状完全不同的脏值认成同一条。
  if (e !== void 0 && d !== null && typeof d === 'object' &&
      e.id === d.id && e.u1 === d.updated_at && e.u2 === d.updatedAt &&
      e.c === d.content && e.t === d.title && e.s === d.source_session && e.p === d.project &&
      sigKwSame(d.keywords, e.kw)) {
    sigStats.hashed++;
    sigStats.reused++;
    return e.h;
  }
  const h = sigDocOf(d);
  const fresh = d !== null && typeof d === 'object' ? SIG_DOC_CACHE.get(d) : void 0;
  row[i] = fresh === void 0 ? void 0 : fresh;
  return h;
}
function indexSignature(docs) {
  sigStats.calls++;
  const n = docs.length;
  // [macro-fusion 0.6.36] 盖章快路：稳定数组的签名版本这一趟没动过，就说明 10,000 格的内容一格都没变，
  // 上一趟算出来的签名逐字有效，直接还回去——不比字段，也不混一遍哈希（1.0ms/问 → 一次查表）。
  let seal = null;
  if (Array.isArray(docs)) {
    seal = DOCS_SEAL.get(docs);
    if (seal !== void 0 && seal.n === n && seal.sig !== '' && seal.sigVer === seal.ver) {
      sigSealStats.hit += 1;
      return seal.sig;
    }
    sigSealStats.miss += 1;
  }
  let h = 2166136261 >>> 0;
  h ^= n;
  h = Math.imul(h, 16777619) >>> 0;
  if (Array.isArray(docs)) {
    const row = sigRowFor(docs, n).row;
    for (let i = 0; i < n; i++) {
      h ^= row === null ? sigDocOf(docs[i]) : sigDocOfRow(row, i, docs[i]);
      h = Math.imul(h, 16777619) >>> 0;
    }
    const out = `${n}:${h >>> 0}`;
    // 算完把章续上：签名版本记成「算的时候看到的那个版本」，下一趟没内容变化就地命中。
    if (seal !== void 0) { seal.n = n; seal.sig = out; seal.sigVer = seal.ver; }
    return out;
  }
  for (const d of docs) {
    h ^= sigDocOf(d);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return `${n}:${h >>> 0}`;
}

// [macro-fusion 0.4.0 · P5] 自学习扩词：等价说法不再只靠手工表。
// 手工表（SYN_GROUPS）管「我已经知道的说法」，新领域、新术语、新缩写它一概不认识；
// 而库里每一条记忆都带着人写的 keywords——那就是一份随库更新的真词表。
// 于是共现从 keywords 上统计，而不是从 tokenize 出来的 bigram 上统计：
// bigram 里混着「名空/置面/地全/门读」这类跨词边界的碎片（真库里 223 个有扩词的词几乎全是碎片），
// keywords 里则全是真词（实测 2,866 个词、2,845 个有扩词，抽样 `推送→push/发版/github`、
// `基线→阴性对照/量具/doctor`、`预算→key/花钱/评测` 全是真语义关联）。
// 两级证据：同一条记忆里两个关键词同时出现 = 强（+2）；同一个 project 里两条记忆各自的词 = 弱（+1）。
// 剪枝两道（都在判据里量）：
//   ① 次数 ≥ 2，偶发一次不算关联；
//   ② 条件概率 cooc(a,b)/df(a) ≥ 0.25——a 出现十次只有一次带 b，那不算 a 的另一种说法。
// 共享汉字的词对（自测/自检、切片/片段）只记弱证据：它们可能是真同义，也可能是字面撞车，
// 一律排除会丢掉「自测≡自检」这种真桥，一律算强又会把字面族噪声顶上来，所以降到 +1 让它自己争。
var COOC_W_SAME = 2;
// 同 project 那层只算「跨文档」：一条记忆的关键词与同项目里**别的**记忆的关键词相交才算，
// 同一条内部的词对不重复计——否则「同一条 + 同 project」会自动凑到 2 分，
// 共享汉字的降权就等于没降。实现上每条记忆与「本项目所有词的并集减掉自己」交叉，
// 双向各记一次，所以一对词「在两条记忆里各出现一次」净得 2 分，正好够线；
// 「只出现在同一条里」得 0 分（那是同条层的活，权重 2）。
var COOC_W_PROJ = 1;
var COOC_SHARE_HAN_W = 1;
var COOC_MIN_COUNT = 2;
var COOC_MIN_RATIO = 0.25;
var COOC_TOP_PER_TERM = 6;

// keywords 字段有两种形态：真数组，或者一整串（逗号/顿号分隔，个别是 JSON 字符串）。
// 这里要的是原词，不是 tokenize 出来的 bigram——「阴性对照」必须保持四个字。
function coocWordsOf(d) {
  const raw = d && d.keywords;
  let list = [];
  if (Array.isArray(raw)) list = raw;
  else if (typeof raw === "string" && raw.trim().length > 0) {
    const t = raw.trim();
    if (t.startsWith("[")) {
      try {
        const j = JSON.parse(t);
        list = Array.isArray(j) ? j : t.split(/[,，、;；]/);
      } catch {
        list = t.split(/[,，、;；]/);
      }
    } else list = t.split(/[,，、;；]/);
  }
  const out = [];
  for (const w of list) {
    const s = String(w ?? "").trim();
    if (s.length < 2 || s.length > 8) continue;
    if (!/[\u4e00-\u9fff]/.test(s) && !/^[a-zA-Z][a-zA-Z0-9_.-]{2,}$/.test(s)) continue;
    if (/^[0-9.]+$/.test(s)) continue;
    if (!out.includes(s)) out.push(s);
  }
  return out;
}

// [macro-fusion 0.5.0 · P1] 词形桥：keywords 里是多字词（二甲双胍 / 降糖药 / 叶子发黄），
// 而问句与正文都被 tokenize 切成二元组——两套词形不在同一个坐标系里。共现表记得再准，
// 问句那头用「降糖」也永远查不到「降糖药」这条键：跨领域换说法 hit@1 实测 0/10。
// 第一版的做法是把 keywords 先切碎再学（表里全是 降糖/糖药 这种碎片），桥是长出来了，
// 但整词的语义一起丢了：一条记忆的 8–13 个关键词切完变 20 多个 token，同条层每对都同分，
// 「每词最多带 6 个」一砍就把真正要的映射对砍掉了（实测园艺「不开」只连到「叶子/发黄」，
// 「氮肥/过量」被排在第七位直接丢掉）。所以改成：**表里存整词**（降糖药 ↔ 二甲双胍），
// 只在查表那一刻补一层「碎片 → 整词」的桥（见 buildCoocForms）。
// 纪律不变：只投 keywords，绝不 tokenize 正文——碎片是正文切出来的，keywords 是字与词。
function coocFormsOf(words) {
  const out = [];
  for (const w of words) {
    for (const u of tokenize(w)) {
      if (u.length < 2) continue;
      if (!out.includes(u)) out.push(u);
    }
  }
  return out;
}

// [macro-fusion 0.5.0 · P1] 碎片 → 整词的桥：共现表里存的是 keywords 的**原词**（降糖药 / 二甲双胍 / 缺氮），
// 而索引里的文档词、问句词都被 tokenize 切成二元组（降糖/糖药、二甲/甲双/双胍）。两套词形不在一个
// 坐标系，表再准也接不上：查「降糖/糖药」得到 (无)，共现表里有降糖药带的一串邻居也白搭。
// 这张表就是坐标系之间的翻译：碎片 → 它属于哪几个整词（整词必须真的是共现表的键，否则查它也没邻居）。
// 一个碎片最多挂 4 个整词：挂太多说明这碎片本身没信息量（如「我们」「一直」），宁可不桥。
// 只在 searchAdaptive 那一层启用（第二遍），常规打分路径一律不开——宽池实测（106 条真库快照）
// 这一层常开会把两题换说法从第 1 挤到第 2，只有「补位」时才值。
var COOC_FORM_WORDS = 4;
function buildCoocForms(docs, cooc) {
  if (!(cooc instanceof Map)) return null;
  const out = new Map();
  for (const d of docs) {
    for (const w of coocWordsOf(d)) {
      const word = String(w ?? "").trim();
      if (word.length < 3 || !cooc.has(word)) continue;
      for (const f of coocFormsOf([word])) {
        if (f === word) continue;
        const list = out.get(f);
        if (!list) out.set(f, [word]);
        else if (!list.includes(word) && list.length < COOC_FORM_WORDS) list.push(word);
      }
    }
  }
  return out.size > 0 ? out : null;
}

function coocShareHan(a, b) {
  if (!/[\u4e00-\u9fff]/.test(a) || !/[\u4e00-\u9fff]/.test(b)) return false;
  for (const ch of a) if (b.includes(ch)) return true;
  return false;
}

function buildCoocSyn(docs, n, opts) {
  const pairs = new Map();
  // 两级证据分别记账：同条层（强）与项目层（弱）各一张表，最后按「强在前、弱补位」合流。
  // 混在一张表里按比例排序的话，项目层的词会把同条层的桥词挤出前六——实测宽池换说法因此从
  // 14/14 掉回 13/14（救回来的那一题正是被项目层顶掉的）。
  // [macro-fusion 0.6.23] 「共享汉字」按词对只算一次：同一个词对在项目层会被访问上万次
  // （每个同项目文档都要为它重跑两条正则 + 逐字符包含），而它只由 (a, b) 决定、且是对称的。
  // 记忆表只存布尔，「降权值」仍由调用点的基数决定（同条层 2、项目层 1），所以两层的打分不变。
  // [macro-fusion 0.6.26] 这一层内部的键一律换成整数词号：同一个词对要回表上万次，字符串键每次
  // 都得按内容哈希一遍，而词号是整数，Map 直接按数值取。词号按「第一次出现」的顺序发（遍历顺序
  // 与老写法一致），输出那一刻再换回原词，所以键的插入序与老写法逐位相同。
  const wid = new Map();
  const wById = [];
  const idOf = (w) => {
    let id = wid.get(w);
    if (id === void 0) {
      id = wById.length;
      wid.set(w, id);
      wById.push(w);
    }
    return id;
  };
  // 共享汉字记忆表：a 那一行在一整圈内层循环里被查上千次，回表只该回一次（0.6.23 的按词记忆、
  // 0.6.26 的按行提表，防的是同一笔钱的两截）。
  const hanMemo = [];
  const hanRow = (a) => {
    let row = hanMemo[a];
    if (row === void 0) {
      row = /* @__PURE__ */ new Map();
      hanMemo[a] = row;
    }
    return row;
  };
  const hanHas = (row, a, b) => {
    let got = row.get(b);
    if (got === void 0) {
      got = coocShareHan(wById[a], wById[b]);
      row.set(b, got);
    }
    return got;
  };
  const bumpIn = (map, a, b, w) => {
    const cur = map.get(a);
    if (cur === void 0) map.set(a, /* @__PURE__ */ new Map([[b, w]]));
    else cur.set(b, (cur.get(b) ?? 0) + w);
  };
  const pairUp = (list, w) => {
    const ln = list.length;
    for (let i = 0; i < ln; i++) {
      const a = list[i];
      // [macro-fusion 0.6.25] a 这一行在这个内层循环里要被写 ln-1 次，回表取行只该取一次
      // （与 0.6.23 项目层内层提行同一个道理，只是这一层当时漏了）。建行时机不变——
      // 第一次真要写这一行时才建，所以键的插入序与老写法逐位相同。
      let rowA = pairs.get(a);
      const rowH = hanRow(a);
      for (let j = i + 1; j < ln; j++) {
        const b = list[j];
        if (a === b) continue;
        const ww = hanHas(rowH, a, b) ? Math.min(w, COOC_SHARE_HAN_W) : w;
        if (rowA === void 0) {
          rowA = /* @__PURE__ */ new Map([[b, ww]]);
          pairs.set(a, rowA);
        } else rowA.set(b, (rowA.get(b) ?? 0) + ww);
        bumpIn(pairs, b, a, ww);
      }
    }
  };
  const kwDf = new Map();
  // 表里一律存原词（不切碎）：语义与「每词几个邻居」的名额都靠原词撑住，碎片桥在查表时补（buildCoocForms）。
  // [macro-fusion 0.6.23] 每条的词表只解一遍：原来同条层与项目层各调一次 coocWordsOf，
  // 真库里 keywords 是逗号串 / JSON 串时等于把同一份字符串解析两遍。
  const wordsArr = docs.map((d) => coocWordsOf(d).map(idOf));
  for (let i = 0; i < docs.length; i++) {
    const words = wordsArr[i];
    if (words.length === 0) continue;
    for (let k = 0; k < words.length; k++) {
      const id = words[k];
      kwDf.set(id, (kwDf.get(id) ?? 0) + 1);
    }
    pairUp(words, COOC_W_SAME);
  }
  const byProject = new Map();
  for (let i = 0; i < docs.length; i++) {
    const words = wordsArr[i];
    if (words.length === 0) continue;
    // [local-patch 2026-12-16 P330] 项目层照 projectList / projectCovers 口径拆多项目字段：
    // 无真实项目的条目共用一个全局桶；整串当项目名会让共享项目的两条记忆彼此看不见。
    const raw = docs[i].project == null ? "" : String(docs[i].project).trim();
    const names = raw === "" ? [] : projectList(raw).filter((name) => !isGlobalProject(name));
    if (names.length === 0) {
      if (!byProject.has(null)) byProject.set(null, []);
      byProject.get(null).push(words);
      continue;
    }
    for (const p of new Set(names)) {
      if (!byProject.has(p)) byProject.set(p, []);
      byProject.get(p).push(words);
    }
  }
  // ── 项目层（弱证据）：不落表，按闭式算 ─────────────────────────────────────
  // [2026-12-01 · 0.24.0] 这一层原来是「每条 × 每个词 × 每个并集词」往 Map 里各写两格。
  // 真库 1,788 条 / 并集 7,829 词 = **6,100 万格**，冷启动 52s 全花在这张表上，而且表本身占几 GB。
  // 但它的值是闭式的：一条文档里凡「恰好含 a、不含 b」的，都会给 (a→b) 与 (b→a) 各记一分，
  // 于是 c(x,y) = ww(x,y) × (n_x + n_y − 2·m_xy)，n 是含该词的条数、m 是两词同条的条数——
  // 两个数用一趟 O(总词数) 就数完，不需要为任何一对分配格子。
  // 真正要的又只是每行的前六名：不跟 x 同过条的 y 占绝大多数，它们的分数恰是 ww×(n_x + n_y)，
  // 彼此的名次就是「n_y 降序、同数按词面」——直接在预排序里取前六；只有跟 x 同过条的那几个 y
  // （|S| ≤ 6·n_x）才逐个精算。判据 probe-cooc 全表与 0.23.0 的离线对照钉这一条。
  // 上界：Σ|S_x| = Σ 条内词对数 ≈ 5 万，整层从 6,100 万次落表降到十万级算术。
  // 共享汉字只在「它真的会降权」时才问：SHARE ≥ PROJ 时 min(PROJ, SHARE) 恒等于 PROJ，
  // 这个分支下连一次 coocShareHan 都不用跑（当前常量正是这个分支）。
  const PROJ_W_UNIFORM = COOC_SHARE_HAN_W >= COOC_W_PROJ;
  const projWW = PROJ_W_UNIFORM ? null : (xa, ya) => (coocShareHan(wById[xa], wById[ya]) ? COOC_SHARE_HAN_W : COOC_W_PROJ);
  const projLayer = [];
  const projHome = new Map();
  const projWords = [];
  for (const [, list] of byProject) {
    if (list.length < 2) continue;
    const idxOf = new Map();
    const words = [];
    for (let d = 0; d < list.length; d++) {
      const ws = list[d];
      for (let k = 0; k < ws.length; k++) {
        const w = ws[k];
        if (!idxOf.has(w)) {
          idxOf.set(w, words.length);
          words.push(w);
        }
      }
    }
    const U = words.length;
    if (U < 2) continue;
    const nArr = new Int32Array(U);
    const pairCnt = new Map();
    const adj = new Map();
    for (let d = 0; d < list.length; d++) {
      const ws = list[d];
      const loc = new Array(ws.length);
      for (let k = 0; k < ws.length; k++) loc[k] = idxOf.get(ws[k]);
      for (let i = 0; i < loc.length; i++) nArr[loc[i]] += 1;
      for (let i = 0; i < loc.length; i++) {
        const x = loc[i];
        for (let j = i + 1; j < loc.length; j++) {
          const y = loc[j];
          const key = x < y ? x * U + y : y * U + x;
          pairCnt.set(key, (pairCnt.get(key) ?? 0) + 1);
          let rx = adj.get(x);
          if (rx === void 0) { rx = []; adj.set(x, rx); }
          rx.push(y);
          let ry = adj.get(y);
          if (ry === void 0) { ry = []; adj.set(y, ry); }
          ry.push(x);
        }
      }
    }
    // 预排序：n 降序、同数按词面升序——与 cmpEntry 在「ww 相同」时的名次规则逐位一致。
    const rank = new Array(U);
    for (let i = 0; i < U; i++) rank[i] = i;
    rank.sort((x, y) => (nArr[y] - nArr[x]) || cmpText(wById[words[x]], wById[words[y]]));
    const li = projLayer.length;
    projLayer.push({ U, words, n: nArr, pairCnt, adj, rank, mark: new Int32Array(U), stamp: 1 });
    for (let i = 0; i < U; i++) {
      const w = words[i];
      let home = projHome.get(w);
      if (home === void 0) { home = []; projHome.set(w, home); projWords.push(w); }
      home.push([li, i]);
    }
  }
  const pairCntOf = (L, i, j) => L.pairCnt.get(i < j ? i * L.U + j : j * L.U + i) ?? 0;
  // 每行的前六名：单项目走「邻居精算 + 预排序取前六」，跨项目才全量扫（很少发生）。
  const projPick = (x, dfa) => {
    const home = projHome.get(x);
    if (home === void 0 || dfa <= 0) return [];
    const K = COOC_TOP_PER_TERM;
    const top = [];
    const push = (yw, c) => {
      if (c < COOC_MIN_COUNT) return;
      const ratio = c / dfa;
      if (ratio < COOC_MIN_RATIO) return;
      const entry = [yw, ratio, c];
      if (top.length >= K && cmpEntry(entry, top[K - 1]) >= 0) return;
      let i = top.length;
      while (i > 0 && cmpEntry(top[i - 1], entry) > 0) i--;
      top.splice(i, 0, entry);
      if (top.length > K) top.length = K;
    };
    if (home.length === 1) {
      const L = projLayer[home[0][0]];
      const i = home[0][1];
      const nx = L.n[i];
      const stamp = L.stamp++;
      const adj = L.adj.get(i);
      if (adj !== void 0) {
        for (let t = 0; t < adj.length; t++) {
          const j = adj[t];
          if (L.mark[j] === stamp) continue;
          L.mark[j] = stamp;
          const w = projWW === null ? COOC_W_PROJ : projWW(x, L.words[j]);
          push(L.words[j], w * (nx + L.n[j] - 2 * pairCntOf(L, i, j)));
        }
      }
      const rank = L.rank;
      let taken = 0;
      for (let t = 0; t < rank.length && taken < K; t++) {
        const j = rank[t];
        if (j === i || L.mark[j] === stamp) continue;
        const w = projWW === null ? COOC_W_PROJ : projWW(x, L.words[j]);
        push(L.words[j], w * (nx + L.n[j]));
        taken++;
      }
    } else {
      const acc = new Map();
      for (let h = 0; h < home.length; h++) {
        const L = projLayer[home[h][0]];
        const i = home[h][1];
        for (let j = 0; j < L.U; j++) {
          if (j === i) continue;
          const w = projWW === null ? COOC_W_PROJ : projWW(x, L.words[j]);
          acc.set(L.words[j], (acc.get(L.words[j]) ?? 0) + w * (L.n[i] + L.n[j] - 2 * pairCntOf(L, i, j)));
        }
      }
      for (const [yw, c] of acc) push(yw, c);
    }
    return top.map(([yw]) => yw);
  };
  // 一张表的门与排序：次数、条件概率、比例降序。
  // [2026-12-01 · 0.23.0 冷启动] 只挑前 COOC_TOP_PER_TERM 名，不再整表排序。
  // 调用点要的从来只是 `sort(...)` 之后切前六名（`list.slice(0, COOC_TOP_PER_TERM)`），
  // 而并列靠 `sort` 的稳定性「先来先赢」——这里用「严格优于末位才挤进去、并列插在等值之后」
  // 重现同一条规则，所以选出的人与顺序与老写法逐位相同；比较次数从 m·log m 掉到约 m。
  // 真库实测：这一步原来是建表 165s 里的近一半（`pickFrom` 每次都对上万元素的候选表整排一次）。
  const cmpEntry = (x, y) => (y[1] - x[1]) || (y[2] - x[2]) || cmpText(wById[x[0]], wById[y[0]]);
  const pickFrom = (map, a, dfa) => {
    const others = map && map.get(a);
    if (!others || dfa <= 0) return [];
    const top = [];
    const K = COOC_TOP_PER_TERM;
    for (const [b, c] of others) {
      if (c < COOC_MIN_COUNT) continue;
      const ratio = c / dfa;
      if (ratio < COOC_MIN_RATIO) continue;
      const entry = [b, ratio, c];
      if (top.length >= K && cmpEntry(entry, top[K - 1]) >= 0) continue;
      // [macro-fusion 0.19.0 · F35] 同比例先看共现次数、再看词面：`sort` 是稳定的，缺这两级
      // 兜底时并列的先后由「谁先在语料里出现」决定——同一批文档换个插入顺序，桥词表就换人。
      // 用次数当第二级是因为它和比例同源、语义上更硬（比例相同、次数多的更可信）。
      let i = top.length;
      while (i > 0 && cmpEntry(top[i - 1], entry) > 0) i--;
      top.splice(i, 0, entry);
      if (top.length > K) top.length = K;
    }
    return top.map(([b]) => b);
  };
  const out = new Map();
  const terms = /* @__PURE__ */ new Set([...pairs.keys(), ...projWords]);
  for (const a of terms) {
    const dfa = kwDf.get(a) ?? 0;
    if (dfa <= 0) continue;
    const strong = pickFrom(pairs, a, dfa);
    const weak = projPick(a, dfa);
    if (strong.length === 0 && weak.length === 0) continue;
    const seen = new Set();
    const list = [];
    for (const w of strong.concat(weak)) {
      if (seen.has(w)) continue;
      seen.add(w);
      list.push(w);
    }
    // 出门这一刻才换回原词：外面看到的仍是一张「词 → 桥词数组」的表，一模一样。
    // 用 map 而不是 new Array + 逐位赋值——后者出来的是 holey 数组，热路读它要多做一次洞检查。
    const words = list.slice(0, COOC_TOP_PER_TERM).map((id) => wById[id]);
    out.set(wById[a], words);
  }
  return out.size > 0 ? out : null;
}

// [macro-fusion 0.6.11] 原样匹配的 haystack：懒建、随索引缓存（账在 `verbStats` 上方）。
// 只在「问句里有标识符」时才被碰到；没碰过的条目一个字节都不占。
// [2026-12-01 · 0.23.0 冷启动] 抽成独立工厂：索引可以从盘上原样搬回来，唯独这个闭包不行
// （函数不能落盘），所以建索引与读缓存两条路都调同一个工厂来装它，行为一字不差。
function makeHayAt(docs, n) {
  const hayArr = new Array(n);
  return (di) => {
    const got = hayArr[di];
    if (got !== void 0) {
      verbStats.reused++;
      return got;
    }
    const d = docs[di];
    const s = (String(d?.id ?? '') + ' ' + String(d?.project ?? '') + ' ' + docText(d)).toLowerCase();
    hayArr[di] = s;
    verbStats.built++;
    return s;
  };
}

function buildSearchIndex(docs, opts = {}, sig = null) {
  const n = docs.length;
  const useField = opts.fieldBoost !== false;
  const kwTfW = Number.isFinite(opts.kwTfW) && opts.kwTfW >= 0 ? opts.kwTfW : KW_TF_W;
  // [macro-fusion 0.6.22] 每个字段只「分段」一遍：title / content / keywords 各切一次，成词的地方
  // 在各自最终的词表上补一趟英文化。原来 content 切两遍（plainToks 一遍、数 bodyLen 又一遍）、
  // title 切两遍（plainToks + titleSets）、keywords 切两遍（kwToks 与 kwSets 那两处表达式一字不差）。
  // 等价依据：空格是可跳字符、词不错跨（分段与拼接可交换），而英文化只看整表成分比例，
  // 所以「先拼后切」=「先切后拼、末了对整表跑一次英文化」——判据 probe-cold 的 C2/C3 钉这一条。
  const kwSep = opts.kwSeparate !== false;
  // kwToks / kwSets 要的是「逐个关键词各自成词」（老口径就是逐个 tokenize），
  // 而 plainToks 在 kwSeparate:false 时要的是「关键词拼起来再成词」——两者不是一回事，各留一份。
  const kwFlatArr = kwSep || useField
    ? docs.map((d) => kwList(d).flatMap((w) => tokenize(String(w ?? ''))))
    : null;
  // 单趟下来：plainToks / bodyLen / titleSets 一起填满，中间那几份分段不留引用（原地走掉就没 GC 压力）。
  const plainToks = new Array(n);
  const bodyLen = new Array(n);
  const titleSets = useField ? new Array(n) : null;
  for (let i = 0; i < n; i++) {
    const d = docs[i];
    const ts = tokenizeSegs(String(d.title ?? ''));
    const cs = tokenizeSegs(String(d.content ?? ''));
    const body = finishToks(cs);
    bodyLen[i] = body.length > 0 ? body.length : 1;
    // [macro-fusion 0.6.25] 标题那份词表就在这儿原地接上正文（老写法 `ts.concat(cs)` 每条多造
    // 一只数组）。标题集合必须先取——取的是「还没接正文」的那一份，与老口径同序同元素。
    if (titleSets !== null) titleSets[i] = new Set(finishToks(ts));
    if (kwSep) {
      for (let k = 0; k < cs.length; k++) ts.push(cs[k]);
    } else {
      const extra = kwList(d).flatMap((w) => tokenizeSegs(String(w ?? '')));
      for (let k = 0; k < cs.length; k++) ts.push(cs[k]);
      for (let k = 0; k < extra.length; k++) ts.push(extra[k]);
    }
    plainToks[i] = finishToks(ts);
  }
  const sessTopics = opts.sessionTopic === false ? null : sessionTopicTerms(docs, plainToks);
  const docToks = sessTopics ? docs.map((d, i) => {
    const extra = sessTopics.get(d.source_session);
    return extra ? plainToks[i].concat(extra) : plainToks[i];
  }) : plainToks;
  const avgdl = docToks.reduce((s2, t) => s2 + t.length, 0) / n || 1;
  const avgBody = bodyLen.reduce((s2, x) => s2 + x, 0) / n || 1;
  // [macro-fusion 0.6.34] 打了 3,000 问之后，长度归一那一行的 self 时间是 176.4ms——每条候选都要
  // `docToks[di].length`：先取数组对象指针、再读它的 length 槽，一趟变两次访存。词表长度在建索引时
  // 就是死数（`docToks` 建完不再变形），先摊成 Int32Array，热路改成一次元素读：值逐位不变
  // （`Array#length` 与这里的整数同值），`docToks` 本身照旧留着给需要整份词表的地方用。
  const tokLen = new Int32Array(n);
  for (let i = 0; i < n; i++) tokLen[i] = docToks[i].length;

  // [macro-fusion 0.6.16] 字段命中（标题 / 关键词）在建索引时一次算进倒排条目，热路不再
  // 每条每个词查两次 Set。两个集合本来就只由 docs 决定，提前建不影响任何读法。
  // [macro-fusion 0.6.22] 标题集合在上面那趟里就地建好；关键词集合直接由 kwFlatArr 建，不再重切一遍。
  const kwSets = useField ? kwFlatArr.map((t) => new Set(t)) : null;
  const df = new Map();
  const tf = [];
  const kwToks = kwSep ? kwFlatArr : null;
  // 倒排：词 → 出现过它的条目（`d` 下标、`f` 该条的词频、`t` 该条的字段命中位：1=标题 2=关键词）。
  // 打分只碰「问句里那几个词真的出现过」的条目，而不是把整库每条都乘一遍。
  // opts.inverted === false 可关掉，用于阴性对照。
  // [macro-fusion 0.6.16] 以前这里只记下标，热路再回 `tf[di]` 查词频、回 titleSets/kwSets 查字段——
  // 同一趟里每个（条, 词）对要三次哈希查找，其中大多数还是「这个词这条根本没有」的空手。
  // 词频与字段命中位都是建索引时就定死的，记在倒排里，热路就只剩数组读 + 浮点乘加。
  // 字段权重值本身不预乘（opts.fieldKwW 是每问参数），这里只记「命中了哪几个字段」。
  const postings = opts.inverted === false ? null : new Map();
  // [macro-fusion 0.6.22] 不再给每条配一个 seen Set：`m` 里「键还不存在」本身就等价于
  // 「这个词这条第一次出现」（两次写入都是 m.set，从来只增不减），一次 m.get 就判完了。
  // 原来每个（条, 词）对要付 m.get + m.set + seen.has + seen.add 四次哈希查找，现在两次。
  // [macro-fusion 0.6.24] 收尾那趟不再「回头看第二次」：首见时就把倒排条目本身记进 refs
  // （一条一个位置，下标正好等于 m 的插入序），落词频与命中位时按下标直接取，省掉
  // `postings.get(t)` 这第二次哈希查找。refs 是同一只数组、每换一条只把 length 归零——
  // 不为一万条各配一只小数组（那笔 GC 会把省下的钱吃掉）。
  const refs = postings === null ? null : [];
  for (let di = 0; di < docToks.length; di++) {
    const m = new Map();
    const toks = docToks[di];
    let refN = 0;
    for (let ti = 0; ti < toks.length; ti++) {
      const t = toks[ti];
      const cur = m.get(t);
      if (cur === void 0) {
        m.set(t, 1);
        if (refs === null) df.set(t, (df.get(t) ?? 0) + 1);
        else {
          let p = postings.get(t);
          if (p === void 0) {
            p = { d: [di], f: [], t: [] };
            postings.set(t, p);
          } else p.d.push(di);
          refs[refN++] = p;
        }
      } else m.set(t, cur + 1);
    }
    if (kwToks !== null) {
      const kts = kwToks[di];
      for (let ti = 0; ti < kts.length; ti++) {
        const t = kts[ti];
        // 关键词支路只在首见时记 df / 倒排；词频照老口径一行写成「打折后累加」，
        // 与正文支路的 cur + 1 同义（0.6.22 起正文支路才走 `m.get` 首见判据）。
        const cur = m.get(t);
        if (cur === void 0) {
          if (refs === null) df.set(t, (df.get(t) ?? 0) + 1);
          else {
            let p = postings.get(t);
            if (p === void 0) {
              p = { d: [di], f: [], t: [] };
              postings.set(t, p);
            } else p.d.push(di);
            refs[refN++] = p;
          }
          m.set(t, kwTfW);
        } else m.set(t, cur + kwTfW);
      }
    }
    if (postings !== null) {
      // 这一条的最终词频（含 kwTfW 加成）与字段命中位一次落进倒排；`m` 的插入序与 refs、
      // 与 `p.d` 同下标对齐。
      const ts = titleSets === null ? null : titleSets[di];
      const ks = kwSets === null ? null : kwSets[di];
      let k = 0;
      for (const [t, v] of m) {
        const p = refs[k++];
        p.f.push(v);
        p.t.push((ts !== null && ts.has(t) ? 1 : 0) | (ks !== null && ks.has(t) ? 2 : 0));
      }
      refs.length = 0;
    }
    tf.push(m);
  }
  // [macro-fusion 0.6.24] df 就是「这个词出现在几条里」，而倒排的 `d` 正好一条一个下标：
  // 有倒排时按 `d.length` 一次摊出来，首见那一段不再每次 df.get + df.set。
  // 键序仍是各词首次出现的顺序，与老写法逐位相同（判据 probe-cold C3 钉这一条）。
  if (postings !== null) for (const [t, p] of postings) df.set(t, p.d.length);
  // [macro-fusion 0.4.0 · P5] 共现表跟索引一起建（库一变就重算，不需要额外失效逻辑）。
  // coocLearn:false 一键回到「只有手工表」的旧口径，用来做开/关对照。
  const coocSyn = opts.coocLearn === false ? null : buildCoocSyn(docs, n, opts);
  // [macro-fusion 0.5.0 · P1] 碎片 → 整词的桥（opts.coocForms === false 可单独关掉，用来量这一层值多少分）。
  const coocForms = opts.coocForms === false ? null : buildCoocForms(docs, coocSyn);
  // [macro-fusion 0.6.37 · P1] 术语对照桥与索引同寿命：它只由 docs 决定，库一变签名就变、这张表跟着重建。
  // 关掉（opts.lookupBridge === false）时两张都是 null，热路一个字节都不多读。
  const lookup = opts.lookupBridge === false ? null : buildLookupBridge(docs, n, opts);
  // [macro-fusion 0.6.39 · P4] 单字桥与索引同寿命（只由 docs 决定）；关掉用 opts.charBridge === false。
  const charBridge = opts.charBridge === false || opts.inverted === false ? null : buildCharBridge(docs);
  // [macro-fusion 0.6.11] 原样匹配的 haystack：懒建、随索引缓存（账在 `verbStats` 上方）。
  // 只在「问句里有标识符」时才被碰到；没碰过的条目一个字节都不占。
  const hayAt = makeHayAt(docs, n);
  return {
    __n: n,
    __sig: sig ?? indexSignature(docs),
    __opts: `${useField ? 1 : 0}${opts.kwSeparate === false ? 0 : 1}${opts.sessionTopic === false ? 0 : 1}${kwTfW}${opts.coocLearn === false ? 0 : 1}${opts.coocForms === false ? 0 : 1}${opts.lookupBridge === false ? 0 : 1}${opts.lookupOnePair === false ? 0 : 1}`,
    plainToks, docToks, tokLen, avgdl, bodyLen, avgBody, df, tf, kwToks, kwTfW, titleSets, kwSets, postings, useField, coocSyn, coocForms,
    // [macro-fusion 0.6.37 · P1] 对照桥的两张表：`lookupSyn` 只在扩词侧用，`lookupPen` 是「这条是不是
    // 对照型」的权重（1 = 不是，<1 要乘进分数）。关掉时两张都是 null。
    lookupSyn: lookup === null ? null : lookup.syn,
    lookupPen: lookup === null ? null : lookup.pen,
    charBridge,
    hayAt
  };
}

// 索引缓存：同一张库连问五个问题，只付一次切词的钱。
// 键是「签名 + 影响切词的那几个开关」，所以库一改（哪怕只改正文长度、只换 updated_at）
// 就是另一个键，旧表再也取不到——不靠调用方记得清缓存，也不许拿旧表答新库。
// 最多留 4 张（本机同时活跃的工作区通常 1–2 个），超出按最久未用淘汰。
const SEARCH_INDEX_CACHE_MAX = 4;
const searchIndexCache = new Map();

// [macro-fusion 0.6.20] 签名只算一次：`indexPathKey` 与「传进来的表还能不能用」判的是同一个签名，
// 原来一问算两遍（`--cpu-prof` 里 `sigDocOf` 249.9ms/16.4%，其中一半是自己算两遍付的）。
// 签名是 docs 的纯函数（条级哈希走 SIG_DOC_CACHE，同样的 d 必得同样的数），所以算一遍传进来
// 与算两遍逐位相同——判据 `probe-sig` 的 S3 就钉这一条：两处签名必须是同一份。
function indexPathKey(docs, opts, sig) {
  return `${sig === void 0 ? indexSignature(docs) : sig}|${opts.fieldBoost === false ? 0 : 1}${opts.kwSeparate === false ? 0 : 1}${opts.sessionTopic === false ? 0 : 1}${Number.isFinite(opts.kwTfW) && opts.kwTfW >= 0 ? opts.kwTfW : KW_TF_W}${opts.inverted === false ? 0 : 1}${opts.coocLearn === false ? 0 : 1}${opts.coocForms === false ? 0 : 1}${opts.lookupBridge === false ? 0 : 1}${opts.lookupOnePair === false ? 0 : 1}`;
}

// 调用方也可以直接传 opts.index（自己缓存那张表）；签名或口径对不上就自己重建——
// 传错表比慢更要命，所以这里宁可多算一次签名，也不"信任调用方"。
function searchIndexOf(docs, opts) {
  const sig = indexSignature(docs);
  const key = indexPathKey(docs, opts, sig);
  const given = opts.index;
  if (given && given.__n === docs.length && given.__sig === sig &&
      given.__opts === `${opts.fieldBoost === false ? 0 : 1}${opts.kwSeparate === false ? 0 : 1}${opts.sessionTopic === false ? 0 : 1}${Number.isFinite(opts.kwTfW) && opts.kwTfW >= 0 ? opts.kwTfW : KW_TF_W}${opts.coocLearn === false ? 0 : 1}${opts.coocForms === false ? 0 : 1}${opts.lookupBridge === false ? 0 : 1}${opts.lookupOnePair === false ? 0 : 1}`) {
    return given;
  }
  if (opts.cache === false) return buildSearchIndex(docs, opts, key);
  const hit = searchIndexCache.get(key);
  if (hit !== void 0) {
    searchIndexCache.delete(key);
    searchIndexCache.set(key, hit);
    return hit;
  }
  // [2026-12-01 · 0.24.0 共现层闭式重写] 落盘默认关掉了：建库从 55s 掉到 0.4s 之后，
  // 一个 10.7MB 的索引文件换回来的只有百毫秒级，实测反而更慢（读盘 + 反序列化 + 每次
  // 还要多写一遍 11.7MB 的盘）。要它得显式说：`opts.diskCache === true` 或 `MEOW_INDEX_DISK=on`
  // ——大库（万条以上）才有意义；`MEOW_INDEX_DISK=off` 是硬关，连显式 diskCache:true 也不写。
  const diskWanted = process.env.MEOW_INDEX_DISK !== 'off' &&
    (opts.diskCache === true || process.env.MEOW_INDEX_DISK === 'on');
  const diskFile = diskWanted ? indexDiskFile(key) : '';
  const fromDisk = diskFile === '' ? null : loadIndexFromDisk(diskFile, key, docs, docs.length);
  const built = fromDisk === null ? buildSearchIndex(docs, opts, key) : fromDisk;
  if (fromDisk === null && diskFile !== '') saveIndexToDisk(diskFile, key, built);
  searchIndexCache.set(key, built);
  while (searchIndexCache.size > SEARCH_INDEX_CACHE_MAX) {
    const oldest = searchIndexCache.keys().next().value;
    searchIndexCache.delete(oldest);
  }
  return built;
}

// 缓存的自述与清空：探针要能问「现在几张表、键是什么」，也要能在量具里把状态归零。
// 不给外部改表的入口——只读条数与键，动表只允许 clear。
function searchIndexCacheInfo() {
  return { max: SEARCH_INDEX_CACHE_MAX, size: searchIndexCache.size, keys: [...searchIndexCache.keys()] };
}

function clearSearchIndexCache() {
  const n = searchIndexCache.size;
  searchIndexCache.clear();
  return n;
}

// ═══ [2026-12-01 · 0.23.0 冷启动] 索引落盘：进程重开不用再切一遍词 ═══
// 为什么要有这一层：内存缓存只保得住同一个进程里的下一问。CLI 一次 `search`、MCP 每次重启
// 都是新进程，真库 2,660 条实测「import 8ms / create 200ms / **首次检索 163.9s**」——
// 用户看到的是「这个工具卡住了」。索引本身是 docs 的纯函数（签名 + 口径位就是键），
// 所以把它原样写到盘上，下次按键取回即可。
// 落盘用 V8 结构化序列化：Map / Set / TypedArray 原样往返，键序照旧，读回来的表与现建的表
// 逐位相同（判据 probe-cold C10 钉这一条：同一份库「读盘」与「现建」的命中 id 与分数必须一致）。
// 文件名是键的两段 32 位 FNV（只用来起名，不做安全用途）；文件头带魔法串与完整键，
// 对不上就当没命中——签名变了、口径变了、代码改了（MAGIC 里的版本号）都自动重建。
const INDEX_DISK_MAGIC = 'meow-index-v1';
const INDEX_DISK_MAX_FILES = 4;

// 代码指纹：把「决定这张表长什么样」的几个函数的源码串起来哈希一遍。库没变、口径没变，但
// 建表逻辑改了（换切词、改门限、修排序），指纹就变——旧表自动作废，不靠谁记得手改版本号。
// 只算一次，几十 KB 的字符串哈希，微秒级。
let INDEX_DISK_FP = '';
function indexBuildFingerprint() {
  if (INDEX_DISK_FP !== '') return INDEX_DISK_FP;
  const src = [buildSearchIndex, buildCoocSyn, buildCoocForms, buildLookupBridge, buildCharBridge, tokenizeSegs, tokenize, finishToks, coocWordsOf, kwList, docText, indexSignature, cmpText]
    .map((f) => String(f)).join('\u0000');
  let h = 2166136261;
  for (let i = 0; i < src.length; i++) h = Math.imul(h ^ src.charCodeAt(i), 16777619);
  INDEX_DISK_FP = (h >>> 0).toString(16).padStart(8, '0');
  return INDEX_DISK_FP;
}

function indexDiskDir() {
  try {
    const home = activeHomeDir();
    if (typeof home === 'string' && home.length > 0) return join9(home, 'index-cache');
  } catch { /* 没有家目录就只留内存缓存 */ }
  return '';
}

function indexDiskFile(key) {
  const dir = indexDiskDir();
  if (dir === '') return '';
  // 两段不同初值的 FNV-1a 拼成 64 位：起名够用，撞了也只是多一次重建。
  let h1 = 2166136261;
  let h2 = 0x811c9dc5 ^ 0x9e3779b9;
  for (let i = 0; i < key.length; i++) {
    const c = key.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ ((c + 1) & 0xffff), 2246822519);
  }
  const name = (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
  return join9(dir, `idx-${name}.bin`);
}

function loadIndexFromDisk(file, key, docs, n) {
  let raw;
  try {
    raw = readFileSync8(file);
  } catch { return null; }
  try {
    const box = deserializeV8(raw);
    if (!box || box.magic !== INDEX_DISK_MAGIC || box.key !== key) return null;
    if (box.fp !== indexBuildFingerprint()) return null;
    const idx = box.idx;
    if (!idx || idx.__n !== n) return null;
    // 闭包不落盘，回来时现装一只（与建索引那条路调的是同一个工厂）。
    idx.hayAt = makeHayAt(docs, n);
    return idx;
  } catch {
    // 半个文件（上次写到一半断电）、版本对不上——删掉当没命中，绝不让坏表参与排序。
    try { unlinkSync(file); } catch { /* 删不掉就留着，下次还会再试一遍并继续失败 */ }
    return null;
  }
}

function saveIndexToDisk(file, key, idx) {
  try {
    const payload = {};
    for (const k of Object.keys(idx)) if (k !== 'hayAt') payload[k] = idx[k];
    const buf = serializeV8({ magic: INDEX_DISK_MAGIC, key, fp: indexBuildFingerprint(), idx: payload });
    const dir = dirname6(file);
    mkdirSync6(dir, { recursive: true });
    // 先写临时名再原子改名：并发的第二个进程永远看不到半个文件。
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync5(tmp, buf);
    renameSync6(tmp, file);
    pruneIndexDisk(dir, file);
    return true;
  } catch { return false; /* 盘满 / 只读目录：退化成「每次都重建」，不影响正确性 */ }
}

function pruneIndexDisk(dir, keepFile) {
  try {
    const names = readdirSync(dir).filter((x) => x.startsWith('idx-') && x.endsWith('.bin'));
    if (names.length <= INDEX_DISK_MAX_FILES) return;
    const rows = names.map((x) => {
      const p = join9(dir, x);
      let t = 0;
      try { t = statSync3(p).mtimeMs; } catch { /* 刚被别的进程删掉 */ }
      return [p, t];
    }).sort((a, b) => b[1] - a[1]);
    for (const [p] of rows.slice(INDEX_DISK_MAX_FILES)) {
      if (p === keepFile) continue;
      try { unlinkSync(p); } catch { /* 别人在用就算了 */ }
    }
  } catch { /* 清理失败不影响主流程 */ }
}

// 缓存的自述里带上盘上那一层，探针才问得出「这一问是读盘还是现建」。
function searchIndexDiskInfo() {
  const dir = indexDiskDir();
  if (dir === '') return { dir: '', files: 0, bytes: 0 };
  let files = 0;
  let bytes = 0;
  try {
    for (const x of readdirSync(dir)) {
      if (!x.startsWith('idx-') || !x.endsWith('.bin')) continue;
      files++;
      try { bytes += statSync3(join9(dir, x)).size; } catch { /* 刚被删 */ }
    }
  } catch { /* 目录还不存在 */ }
  return { dir, files, bytes };
}

// ═══════════ [macro-fusion 0.6.0 · P1] 规模自适应 idf：库变大时，idf 在自己的簇里再算一遍 ═══════════
// 问题不是「排序算法不准」，而是**同一个词的稀有度会随库变大而失真**：40 条样张里「剂量」只在 1 条出现，
// 它几乎就是答案的指纹；578 条真库里「剂量」出现在 30 条、「医生」80 条——idf 一起掉下去，而十条各命中
// 五个常见词的干扰项分数累加起来就翻过了正解。实测这一层稀释值 −8.8pt（同批问句：冻结样张 hit@1 0.977 →
// 真库全量 0.889），掉的全是「邻居变多」，不是词听不懂。
// 修法不是「先筛掉不相关的东西」（分区会漏：正解落在区外就永远找不到），而是**让大家都参赛、但按谁的主场
// 算分**：第一遍照常用全库 idf 排，排完看前 M 名里哪些词「在候选里扎堆、在全库并不常见」——这些词才是
// 这一问的区分词；用区分词自长出一个簇（不引入 project / 标签 / 手工词表），再在簇里算一遍 idf，按 λ 混回去。
// 三条命门都是实测出来的，别省：
//   ① 簇内 df 必须往全库频率上做 Dirichlet 收缩（α≈20）。5 条小簇里「人人都有」的词 df=5/5 → idf≈0.087，
//      不收缩直接让照抄 hit@1 从 0.895 掉到 0.684（λ=1）、0.868（λ=0.5）——比不修还差。
//   ② 簇下限 8 条（不足按第一遍名次补），否则 df 统计只在 0/1 之间跳。
//   ③ λ 除了看榜首 margin，还必须有规模闸门 N≥300：只看 margin 时宽池 146 条换说法 hit@1 1.000→0.857
//      （2 题改判）——margin 小不等于被稀释，也可能只是两条本来就很像。
// 开关：opts.adaptiveIdf === true 才生效（默认关，关掉与改动前逐位相同）；产品入口 rankForSearch 打开它。
// 参数是量出来的、不是拍出来的（0.6.0 收口，660 条真库 / 照抄 38 + 换说法 12 + 锚 2）：
//   topM=8、cover=0（簇恒为 8 条）、α=100（强收缩）、λ 上限 0.3（只做保守微调）。
//   窗口 64 + cover 0.6 是「按设计意图」的写法，实测净负（照抄 0.868、换说法 0.250、误伤 2）：
//   候选窗口越大，区分词统计越接近全库比例，泛词与指纹词分不开，重扫反而把正解挤下去。
//   窗口 8 + α100 + cap0.3 是唯一同时满足「照抄 0.921 / 换说法 0.417 / hit@3 不动 / 误伤 0」的一档，
//   且 cap 0.25–0.40、α 50–100 连成平台（不是尖峰）——读数见 docs/PLAN-0.6.md §1。
const IDF_CLUSTER_TOP_M_DEF = 8;
const IDF_CLUSTER_MIN_DEF = 8;
const IDF_CLUSTER_COVER_DEF = 0;
const IDF_ALPHA_DEF = 100;
const IDF_SCALE_GATE_DEF = 300;
const IDF_MARGIN_HI_DEF = 0.15;
const IDF_MARGIN_LO_DEF = 0.05;
const IDF_LAM_CAP_DEF = 0.3;
// 榜首领先多少算「已经分得很开」（margin 大 → λ=0，不加局部 idf；margin 小 → λ=1，完全按簇算）
function adaptiveLamOf(top1, top2, opts) {
  const a = Number(top1) || 0;
  const b2 = Number(top2) || 0;
  const m = a > 0 ? (a - b2) / a : 0;
  const hi = Number.isFinite(opts.idfMarginHi) ? opts.idfMarginHi : IDF_MARGIN_HI_DEF;
  const lo = Number.isFinite(opts.idfMarginLo) ? opts.idfMarginLo : IDF_MARGIN_LO_DEF;
  const span = hi - lo;
  const cap = Number.isFinite(opts.idfLamCap) ? Math.min(1, Math.max(0, opts.idfLamCap)) : IDF_LAM_CAP_DEF;
  if (!(span > 0)) return Math.min(cap, m > hi ? 0 : 1);
  return Math.min(cap, Math.min(1, Math.max(0, (hi - m) / span)));
}
// 用「区分词」自长簇：输入第一遍的名次（raw 分降序的 di 列表）、逐条 tf、全库 df、n
function idfClusterOf(qToks, tf, df, n, order, raw, opts) {
  const M = Number.isFinite(opts.idfClusterTopM) && opts.idfClusterTopM > 0 ? Math.round(opts.idfClusterTopM) : IDF_CLUSTER_TOP_M_DEF;
  const minN = Number.isFinite(opts.idfClusterMin) && opts.idfClusterMin > 0 ? Math.round(opts.idfClusterMin) : IDF_CLUSTER_MIN_DEF;
  const cover = Number.isFinite(opts.idfClusterCover) ? Math.min(1, Math.max(0, opts.idfClusterCover)) : IDF_CLUSTER_COVER_DEF;
  const top = order.slice(0, M);
  if (top.length < minN) return null;
  // 区分词：在这批候选里出现的比例，明显高于它在全库的比例。比值≈1 是「到处都是」的泛词，
  // 比值远大于 1 才是「这一问的指纹」。dfG<2 的词没有统计意义，不当区分词。
  const w = new Map();
  for (const t of qToks) {
    const dfG = df.get(t) ?? 0;
    let dfT = 0;
    for (const di of top) if (tf[di].has(t)) dfT++;
    const rTop = dfT / top.length;
    const rG = n > 0 ? dfG / n : 0;
    const ratio = rG > 0 ? rTop / rG : rTop > 0 ? 3 : 0.5;
    w.set(t, ratio >= 1.5 && dfG >= 2 ? (ratio - 1) * Math.log(1 + dfG) : 0);
  }
  let anyDistinct = false;
  for (const v of w.values()) if (v > 0) anyDistinct = true;
  if (!anyDistinct) return null; // 一个区分词都没有：这一问对局部 idf 没有发言权，退全库
  const scored = [];
  for (const di of top) {
    let v = 0;
    for (const [t, ww] of w) if (ww > 0 && tf[di].has(t)) v += ww;
    if (v > 0) scored.push({ di, v });
  }
  if (scored.length === 0) return null;
  scored.sort((a, b) => b.v - a.v);
  const total = scored.reduce((s, x) => s + x.v, 0);
  const pick = [];
  let acc = 0;
  for (const x of scored) {
    pick.push(x.di);
    acc += x.v;
    if (pick.length >= minN && (total <= 0 || acc / total >= cover)) break;
    if (pick.length >= M) break;
  }
  for (const di of top) {
    if (pick.length >= minN) break;
    if (!pick.includes(di)) pick.push(di);
  }
  if (pick.length < minN) return null;
  const dfL = new Map();
  for (const di of pick) for (const t of tf[di].keys()) dfL.set(t, (dfL.get(t) ?? 0) + 1);
  return { df: dfL, n: pick.length, terms: [...w].filter(([, v]) => v > 0).map(([t]) => t) };
}
// ═══════════════ [macro-fusion 0.6.4] 单字问句：切不出词 ≠ 库里没有 ═══════════════
// 症状：`tokenize` 只产出中日韩**二元组**（本文件 `if (run.length >= 2)`），一个汉字的问句切出来是
// 空数组，`search` 第一道门 `if (q.length === 0 && idents.length === 0) return []` 直接空手。
// 于是「读」「钱」「税」「梦」这类最直接的问法，库里明明写着，回执永远是空的——还是 0.6.2 那条
// 「把『有』说成『没有』」，只是那条治「剔词剔空」，这条治「压根切不出词」。两条是同一族病：
// 一个汉字进来，不该因为分词器的粒度而变成「没有」。
// 处方（窄到只治这一件事）：仅当**问句切不出任何词**、且问句就是**单个汉字**时，按原文子串在
// title/content/keywords 里找一次（NFKC + 小写），命中次数当分数，定序仍走 `bandize` 的四把钥匙。
// 为什么只放单字、不放任意短串：
//   · 两个汉字以上的中文问句本来就能切成二元组，走常规词法，不需要兜底；
//   · 英文问句一个字也能切（`run.join("").toLowerCase()`），而 `the`/`a` 这类被停用词表吃掉的
//     英文问句**绝不能**做子串——那才是真噪声，`probe-gold` G8「没有的事就空手」会当场判红。
//   · 所以这里的闸门是「一个汉字 + 标点」，不是「短」。
// [macro-fusion 0.6.5] 0.6.4 只认「正好一个码点」，于是 `读？` / `钱。` / `「花」` 又回到空手——
//   人打单字问题时几乎总带一个标点，闸门必须先把标点与空白剥掉再数汉字。剥法是「汉字之外只许标点
//   或空白」：字母/数字/符号（`读$`、`读1`）一律不放行，英文停用词照旧一个都不救（G8 仍要空手）。
//   同一个汉字重复（`读 读`）按一个算——问的是同一个字，不必造新口径。
function literalFallback(query, docs, opts = {}) {
  const needle = String(query ?? "").normalize("NFKC").trim().toLowerCase();
  const cps = Array.from(needle);
  const isHan = (c) => /[\u3400-\u9fff\uf900-\ufaff]/.test(c);
  const han = cps.filter(isHan);
  const rest = cps.filter((c) => !isHan(c));
  if (new Set(han).size !== 1) return [];
  if (!rest.every((c) => /[\s\p{P}]/u.test(c))) return [];
  const needle1 = han[0];
  const hits = [];
  for (const d of docs) {
    if (d === null || d === void 0 || typeof d !== "object") continue;
    const kw = Array.isArray(d.keywords) ? d.keywords.join(" ") : String(d.keywords ?? "");
    const hay = `${d.title ?? ""} ${d.content ?? ""} ${kw}`.normalize("NFKC").toLowerCase();
    let tf2 = 0;
    let at = hay.indexOf(needle1);
    while (at >= 0) {
      tf2 += 1;
      at = hay.indexOf(needle1, at + needle1.length);
    }
    if (tf2 === 0) continue;
    // [local-patch 2026-12-14 P200] 单字问句走到这里时 cover 以前写死 0：问句里唯一那个字
    // 明明就在这条正文/关键词里，回执却报「榜首只覆盖了这条问句的 0%」，读起来像没命中。
    // 这条路本就是「整句只有一个汉字、且它真的出现过」，覆盖度按 1 算。
    hits.push({ ...d, _raw: tf2, cover: 1, score: tf2, ...opts.explain === true ? { explain: { bm25: 0, literal: tf2, score: tf2 } } : {} });
  }
  if (hits.length === 0) return [];
  const k2 = opts.k ?? 5;
  // [macro-fusion 0.6.12] 只排前 k（下面只取前 k 条，全序没人读）。
  // [macro-memory 0.17.0 · W3] `expose`：调用方没表态时按**露**处理（回滚面默认开）。
  bandize(hits, "_raw", k2, { expose: opts.expose !== false });
  if (opts.keepBand === true) return hits.slice(0, Number.isFinite(k2) && k2 > 0 ? Math.round(k2) : hits.length);
  return trimByBand(hits, k2, opts);
}
// [macro-fusion 0.6.28] 热查的临时缓冲按长度复用。一问答要开出：覆盖度账（Float64Array）、
// raw 与 coverOf（两只 Array）、候选位图（Uint8Array）、两条候选账（Float64Array）——10,000 条
// 约 330KB，2,600 问/秒就是每秒 850MB 的分配与清零。这里复用的只是「谁持有这块内存」：
// 每问进场照样 fill(0)，读写顺序、浮点加法顺序一个不动，算出来的数逐位不变。
// 忙（重入）时一律退回新开——共享缓冲在嵌套调用里会互相踩。
// `kDen` / `cvrOf` 只在候选上「先写后读」（scoreCandSet 首趟写、后两趟读），所以不必清零；
// 这一点写成注释而不是省掉 fill，是为了让下一个改的人知道不是漏了。
const HOT_SCRATCH = { busy: false, n: -1, raw: null, cover: null, candAt: null, cand: null, kDen: null, cvr: null, coverAcc: null };
function hotScratchOf(n) {
  const s = HOT_SCRATCH;
  if (s.busy) return null;
  s.busy = true;
  if (s.n !== n) {
    s.n = n;
    s.raw = new Array(n).fill(0);
    s.cover = new Array(n).fill(0);
    s.candAt = new Uint8Array(n);
    // [macro-fusion 0.6.34] 候选表改成定长 Int32Array：候选每问都要从头铺一遍（10,000 条时
    // 8,700 个），原来往一只 `[]` 里 push，容量增长与元素装箱的钱全付在热路上（行级 146.2ms 那行）。
    // 「谁在用这块内存」变了、铺法与顺序一字不改，下游读到的仍是同一串 di。
    s.cand = new Int32Array(n);
    s.kDen = new Float64Array(n);
    s.cvr = new Float64Array(n);
    s.coverAcc = new Float64Array(n);
  } else {
    s.raw.fill(0);
    s.cover.fill(0);
    s.candAt.fill(0);
  }
  return s;
}
function hotScratchDone() {
  // 只放下「有人在用」这只旗子。异常路径漏放也只是从此退回新开（结果照样对，只是慢）。
  HOT_SCRATCH.busy = false;
}
// [macro-fusion 0.6.32] 扫描期缓冲：只装「定档与定序真正要的那几个数」，不给每条候选建对象。
// 复用的规矩与 HOT_SCRATCH 一致（忙＝重入就返回 null，调用方退回老路）；
// 数组按 `n + 64` 备：多出来的 64 格留给「现状仓」在扫描之后追加的那几条。
const HIT_BUF = { busy: false, n: -1, di: null, raw: null, score: null, subj: null, sr: null, lv: null, tr: null, vbR: null, vbId: null, hasVb: null, ident: null, dig: null, band: null, vals: null };
function hitBufOf(n) {
  const s = HIT_BUF;
  if (s.busy) return null;
  s.busy = true;
  const cap = n + 64;
  if (s.n !== cap) {
    s.n = cap;
    s.di = new Int32Array(cap);
    s.raw = new Float64Array(cap);
    s.score = new Float64Array(cap);
    s.subj = new Uint8Array(cap);
    s.sr = new Float64Array(cap);
    s.lv = new Uint8Array(cap);
    s.tr = new Float64Array(cap);
    s.vbR = new Float64Array(cap);
    s.vbId = new Uint8Array(cap);
    s.hasVb = new Uint8Array(cap);
    s.ident = new Uint8Array(cap);
    s.dig = new Uint8Array(cap);
    s.band = new Int32Array(cap);
    s.vals = new Float64Array(cap);
  }
  return s;
}
function hitBufDone() {
  // 与 `hotScratchDone` 同一条规矩：异常路径漏放也只是从此退回新开，结果照样对、只是慢。
  HIT_BUF.busy = false;
}
// ═══════════════════ [macro-memory 0.19.0 · W5 / F5] 会话上下文两段式 ═══════════════════
// 病：LoCoMo 200 题里 miss 的 52 题，金标那一轮对问句的词面覆盖率均值只有 0.311、78.8% 低于 0.5
// （`What is Caroline's identity?` 的金标是「The transgender stories were so inspiring!」）。
// 光靠这一轮的字，BM25 无论如何都排不到前面——它的词在**隔壁那一轮**（提问轮或下一轮的补充）里。
// 处方：同一 session 内把 ±CONTEXT_WIN 轮拼成一份「宽文本」再排一次，宽榜管召回（把区域捞进来）、
// 原榜管精度（把区域里到底哪一轮挑出来），两边各自除以自己的榜首分再各占一半。
// 为什么不是「直接把文本换成宽文本」：实测换掉之后 hit@1 从 0.4000 掉到 0.1950——邻近几轮宽文本几乎
// 一样，谁排第一全靠噪声。混合后 0.4300 / hit@20 0.8650 / MRR 0.5546 / recall 0.8123。
// 纪律：底榜空就是空（`base.length === 0` 直接返回），不许靠宽榜把「本来没有的事」凑出回执；
// 小库（< CONTEXT_MIN_DOCS）整段跳过，逐位退回单段路。
// [macro-fusion 0.19.0 · F52] 先验权重的有效自由度只有两档，不是六个槽位：
// CONTEXT_W / REL_W / CAUSAL_W / VER_W 全是 0.5，ANSWER_TYPE_W / ENUM_W 全是弱档。
// 六个位置各写一个数字，等于给「只把 causalPrior 从 0.5 调到 0.6」这种定向拟合留了门——
// 上一轮就是这么围绕同一批题一圈一圈扫过来的（见 docs/REJECTED.md R5）。
// 绑成两个常量后读数逐位不变（同一批数），但搜索空间 6 维 → 2 维：
// 要动强度只能两档一起动，动不了单个先验。这是最便宜的正则化：**参数绑定**。
const PRIOR_STRONG_W = 0.5;
// [0.36.3] 弱档 0.25 → 0.125。Round 53 把五个有刻度的先验常数各取五档做折间审计（fold = s % 5）：
// 0.25 在英文（answerTypeW 五档）和中文（answerTypeW+enumW 同降）上都是「各折最优档分散、方向互斥」的噪声级。
// 收缩到 0.125 后两侧都判非劣（英文 hit5 +0.19pp 4/5 折、中文 hit5 +0.13pp 4/5 折；hit1 各 −0.19/−0.14pp，p>0.6 不显著）。
// 收益不是分数，是自由度：弱档从「0.25 这种看着精确、实际不可辨的中间值」变成「0.125 或 0」两格。
const PRIOR_WEAK_W = 0.125;
const CONTEXT_W = PRIOR_STRONG_W;
// [macro-fusion 0.19.0 · F45] 出厂窗宽 2 → 4：LoCoMo 1,531 问三档同量（`--context-window=`）实测
// k=5/10/20 一律 hit@1 0.4762→0.4801、MRR 0.5769/0.5863/0.5893→0.5786/0.5891/0.5925、
// hit@20 0.8537→0.8622；代价是 hit@5 0.7420→0.7368（−0.52pp，宽榜把邻轮推进前五）。
// 主人 2026-11-29 拍板接受这笔 trade（hit@1/MRR/hit@20 都涨，只换前五名次序）。
// 上限仍是 5（schema `.max(5)`），0 = 关；`opts.contextWindow` 逐条覆盖，bench 靠它做两档对照。
const CONTEXT_WIN = 4;
// [macro-fusion 0.19.0 · F26a] 融合池的保底深度。原先是 40（`max(2k, 40)`），但池子深浅直接决定
// 「把金标捞进池子」的广度：k=20 时 deep=40 相当于只捞 40 条候选，第 21–40 名之间的金标进得了宽榜、
// 进不了融合池。读数（`E:\Temp\f26-depth.mjs`，n=1531）：deep 40 → h5 0.7309 / h10 0.8047；
// deep 80 → 0.7355 / 0.8099；deep 120/160/240 反而回落（0.7342 / 0.7329 / 0.7329，池太深会把噪声
// 也捞进来）。取 80 做保底；`opts.contextDeep` 可覆盖，bench 的 `--pool=` 就靠它做两档对照。
const CONTEXT_DEEP = 80;
const CONTEXT_MIN_DOCS = 20;
const contextDocsCache = new WeakMap();
const contextKeyOf = (d) => {
  const key = d?.source_session ?? d?.session;
  return key === null || key === void 0 || key === "" ? "" : String(key);
};
function contextDocsOf(docs, win) {
  if (!(win > 0) || docs.length < CONTEXT_MIN_DOCS) return null;
  let hasSession = false;
  for (const d of docs) {
    if (contextKeyOf(d) !== "") { hasSession = true; break; }
  }
  if (!hasSession) return null;
  const cached = contextDocsCache.get(docs);
  if (cached !== void 0 && cached.win === win && cached.n === docs.length) return cached.docs;
  // 同 session 的条目按**传入顺序**排队（生产里就是写入顺序，LoCoMo 里是对话轮顺序）——
  // 这里不读时间戳：时间戳在同一个 session 里常常同毫秒，排队反而不稳。
  const groups = new Map();
  for (let i = 0; i < docs.length; i += 1) {
    const key = contextKeyOf(docs[i]);
    if (key === "") continue;
    const box = groups.get(key);
    if (box === void 0) groups.set(key, [i]);
    else box.push(i);
  }
  const out = docs.map((d) => ({ ...d }));
  for (const idxs of groups.values()) {
    if (idxs.length <= 1) continue;
    for (let a = 0; a < idxs.length; a += 1) {
      const at = idxs[a];
      const lo = Math.max(0, a - win);
      const hi = Math.min(idxs.length - 1, a + win);
      const parts = [];
      for (let b = lo; b <= hi; b += 1) parts.push(docText(docs[idxs[b]]));
      // title / keywords 保留自己那条：宽文本只补邻居的正文，不许让别人的字段顶掉自己的。
      out[at] = { ...docs[at], content: parts.join(" \n") };
    }
  }
  contextDocsCache.set(docs, { win, n: docs.length, docs: out });
  return out;
}
// [macro-fusion 0.29.0 · K1] 片段打包：一次检索里同一段对话的相邻轮会各占一个名次。
// 现象（英文 LoCoMo 前 200 题，k=20）：返回 19.32 条只覆盖 6.72 段对话，同一段的相邻轮反复占位；
// win@1 的 61 个漏题里 50 个的金标其实就在 top-20 窗口内，其中 27 个排第 2——**占位者与被挤掉的是同一段**。
// 做法：按名次走一遍，同 session 且与已有的块「轮距 ≤ 2×contextWindow」的命中并进该块；
// 块只做展示层的合并，**不改任何分数与次序**：块的名次 = 块内最好那条的名次，
// `id` 仍是那条最好的，`ids` 给出块内全部轮，`content` 是块内各轮正文按对话顺序拼起来。
// 为什么阈值是 2×窗口而不是窗口本身：两条相邻命中各自的 ±win 邻域本来就重叠，用户看到的是同一段落；
// 阈值取窗口宽度时只能并住紧邻的两轮，取 2× 才能把「一问答三连」并成一块（读数见 DESIGN §265）。
// 默认关（`opts.pack`）：它改回执条数与 `content`，读数未落定之前不许换默认值。
const PACK_DIST_MUL = 2;
// 块内最多并几条：不封顶时 0.29.0 那趟 200 题里最大并到 15 轮（中位 3、95 分位 8），
// 一条块塞一整段对话等于把 k 变成「k 段落」，用户读到的是一堵墙。5 是「一问答三连 + 两轮铺垫」，
// 再长就该另起一块（打分没变，只是换了一块放）。
const PACK_MAX_N = 5;
// [0.29.0 · K1c] 锚点相关门：真库里 session 是「一次工作会话」，相邻两条未必是一件事；
// 只按轮距并块会跨话题拼接（F21 的注释记着同 session 混装把 gold-recall 0.929 砸到 0.429）。
// 这里给一个**不用模型**的闸：IDF 加权余弦，词表只在本段会话内统计，代价 O(段内条数)。
// 阈值 0.10 是量出来的（英文 LoCoMo 邻轮 p50 0.079 / 同段随机轮 p50 0.048；0.10 时留住 38% 的邻轮、
// 误收 18% 的远轮）——它只决定「并到哪儿停」，不参与排序，所以宁可略松（宁可多并一轮，别把一问答三连拆散）。
const PACK_SIM_MIN = 0.1;
// 中文另有一条线：CJK 二元组下的余弦整体低一档（中文 LoCoMo 邻轮 p50 0.020 / 远轮 p50 0.000），
// 0.03 是同一条工作点（留住约 40% 邻轮、误收约 17% 远轮）；拿 0.10 去量中文会把九成邻轮拦在门外。
const PACK_SIM_MIN_CJK = 0.03;
const PACK_WORD = /[^a-z0-9\u4e00-\u9fff]+/;
const PACK_CJK = /[\u4e00-\u9fff]/;
// 中文没有空格，按「一整句」切词的话，两句只要不完全相同余弦就是 0——锚点门会把所有邻轮都拦掉。
// 所以含汉字的段再切一层二元组（发布前先跑 → 发布/布前/前先/先跑），英文段照旧整词。
function packTokens(text) {
  const out = [];
  const parts = String(text ?? "").toLowerCase().split(PACK_WORD);
  for (let i = 0; i < parts.length; i += 1) {
    const p = parts[i];
    if (p.length <= 1) continue;
    if (PACK_CJK.test(p)) {
      for (let j = 0; j + 1 < p.length; j += 1) out.push(p.slice(j, j + 2));
    } else out.push(p);
  }
  return out;
}
// 每段会话一套向量：tf(1+log) × idf，L2 归一化。只算一次，缓存进 Map（键是会话键）。
function packVectors(docsOfKey) {
  const toks = [];
  const df = /* @__PURE__ */ new Map();
  for (let i = 0; i < docsOfKey.length; i += 1) {
    const ts = packTokens(docText(docsOfKey[i]));
    toks.push(ts);
    const seen = /* @__PURE__ */ new Set();
    for (let j = 0; j < ts.length; j += 1) if (!seen.has(ts[j])) { seen.add(ts[j]); df.set(ts[j], (df.get(ts[j]) ?? 0) + 1); }
  }
  const N = docsOfKey.length || 1;
  const vecs = [];
  for (let i = 0; i < toks.length; i += 1) {
    const tf = /* @__PURE__ */ new Map();
    for (let j = 0; j < toks[i].length; j += 1) tf.set(toks[i][j], (tf.get(toks[i][j]) ?? 0) + 1);
    const vec = /* @__PURE__ */ new Map();
    let norm = 0;
    for (const [w, c] of tf) {
      const v = (1 + Math.log(c)) * Math.log(1 + N / (1 + (df.get(w) ?? 0)));
      vec.set(w, v);
      norm += v * v;
    }
    norm = Math.sqrt(norm) || 1;
    for (const [w, v] of vec) vec.set(w, v / norm);
    vecs.push(vec);
  }
  return vecs;
}
function packCos(a, b) {
  let sum = 0;
  const [x, y] = a.size <= b.size ? [a, b] : [b, a];
  for (const [w, v] of x) { const u = y.get(w); if (u !== void 0) sum += v * u; }
  return sum;
}
function packHits(hits, docs, opts = {}) {
  if (!Array.isArray(hits) || hits.length < 2) return hits;
  if (!Array.isArray(docs) || docs.length === 0) return hits;
  const win = Number.isFinite(opts.window) ? Math.round(opts.window) : CONTEXT_WIN;
  const limit = Number.isFinite(opts.limit) ? Math.max(0, Math.round(opts.limit)) : Math.max(0, win) * PACK_DIST_MUL;
  const maxN = Number.isFinite(opts.maxN) ? Math.max(1, Math.round(opts.maxN)) : PACK_MAX_N;
  // 打包单元：session = 同段按轮距并（bench 口径，也是默认，回执逐位与 0.29.0 K1 相同）；
  // anchor = 再加一道「与本块锚点相关」的闸，给真库这种混话题 session 用。
  const mode = opts.mode === "anchor" ? "anchor" : "session";
  const simMin = Number.isFinite(opts.simMin) ? opts.simMin : PACK_SIM_MIN;
  const gateOn = mode === "anchor" && simMin > 0;
  // [0.29.0 · K1b] 会话键可以由调用方直接给（`opts.keyOf`）：工具路径里的文档对象是
  // `docFromRow` 造的，**故意不带 source_session**（带了会顺带点亮默认开着的 F21 上下文融合，
  // 而真库的 session 是「一次工作会话」、里面的条目未必相干，F21 自己的注释记着那种混装会把
  // gold-recall 从 0.929 砸到 0.429）。所以打包不从文档上读 session，改由调用方把行上的
  // 键传进来——只影响这一处，别的检索路径一个字不动。
  // 键（会话）从哪来：传了 `opts.keyOf` 就问它，否则按文档自带的 source_session / session。
  const posOfRaw = /* @__PURE__ */ new Map();
  const posOf = /* @__PURE__ */ new Map();
  const seqOf = /* @__PURE__ */ new Map();
  for (let i = 0; i < docs.length; i += 1) {
    const d = docs[i];
    if (d === null || d === void 0 || d.id === void 0) continue;
    posOfRaw.set(String(d.id), d);
    const raw = typeof opts.keyOf === "function" ? opts.keyOf(String(d.id)) : contextKeyOf(d);
    const key = raw === null || raw === void 0 || raw === "" ? "" : String(raw);
    if (key === "") continue;
    const box = seqOf.get(key);
    const pos = box === void 0 ? 0 : box.length;
    if (box === void 0) seqOf.set(key, [d]);
    else box.push(d);
    posOf.set(String(d.id), { key, pos, doc: d });
  }
  if (posOf.size === 0) return hits;
  // 会话 → { docs, vecs, indexOf(id) }；只在 anchor 模式下建，session 模式一分钱不花。
  const vecBox = /* @__PURE__ */ new Map();
  const vecOf = (key, id) => {
    let box = vecBox.get(key);
    if (box === void 0) {
      const list = seqOf.get(key) ?? [];
      const vecs = packVectors(list);
      const idx = /* @__PURE__ */ new Map();
      for (let i = 0; i < list.length; i += 1) if (list[i]?.id !== void 0) idx.set(String(list[i].id), i);
      box = { vecs, idx };
      vecBox.set(key, box);
    }
    const at = box.idx.get(String(id));
    return at === void 0 ? null : box.vecs[at];
  };
  // 门线：显式给了 simMin 就用它；没给时按锚点正文选语言——中文走 0.03，其余走 0.10。
  const simMinOf = (anchorId) => {
    if (Number.isFinite(opts.simMin)) return simMin;
    const doc = posOf.get(String(anchorId))?.doc;
    return PACK_CJK.test(docText(doc)) ? PACK_SIM_MIN_CJK : simMin;
  };
  const related = (anchorId, candId, key) => {
    if (!gateOn) return true;
    if (anchorId === void 0 || candId === void 0) return true;
    const a = vecOf(key, anchorId);
    const b = vecOf(key, candId);
    if (a === null || b === null) return true;
    return packCos(a, b) >= simMinOf(anchorId);
  };
  const blocks = [];
  for (let r = 0; r < hits.length; r += 1) {
    const h = hits[r];
    if (h === null || h === void 0 || h.id === void 0) { blocks.push({ hit: h, key: null, members: null }); continue; }
    const info = posOf.get(String(h.id));
    if (info === void 0) { blocks.push({ hit: h, key: null, members: null }); continue; }
    let target = null;
    for (let b = 0; b < blocks.length; b += 1) {
      const blk = blocks[b];
      if (blk.members === null || blk.key !== info.key || blk.members.length >= maxN) continue;
      if (info.pos < blk.lo - limit || info.pos > blk.hi + limit) continue;
      // 距离够近还不够：锚点模式下还要跟本块的锚点相关（锚点 = 建块时那条，代表换了也不换锚）。
      if (!related(blk.anchorId, h.id, info.key)) continue;
      target = blk;
      break;
    }
    if (target === null) {
      blocks.push({ hit: h, key: info.key, anchorId: h.id, members: [{ rank: r, hit: h, pos: info.pos, doc: info.doc }], lo: info.pos, hi: info.pos });
      continue;
    }
    target.members.push({ rank: r, hit: h, pos: info.pos, doc: info.doc });
    target.lo = Math.min(target.lo, info.pos);
    target.hi = Math.max(target.hi, info.pos);
    // 块的代表 = 块内分数最高的那条；同分取名次靠前的（块是按名次建出来的，先到先得）。
    if (Number(h.score ?? 0) > Number(target.hit.score ?? 0)) target.hit = h;
  }
  const out = [];
  for (let b = 0; b < blocks.length; b += 1) {
    const blk = blocks[b];
    if (blk.members === null || blk.members.length === 1) { out.push(blk.hit); continue }
    // [0.29.0 · K1b] 块内顺序按**写下时间**排，不按 `pos`：`pos` 是文档在这一次传入列表里的
    // 下标，真库的列表顺序是「最近更新在前」，照着它拼出来是一段倒着念的对话。`created_at`
    // 只在插入时写、同段会话里单调递增；bench 造的文档没有这个字段，退回 `pos`（与旧行为一致）。
    const turnOf = (m) => {
      const c = Number(m.doc === null || m.doc === void 0 ? NaN : m.doc.created_at);
      return Number.isFinite(c) ? c : m.pos;
    };
    const members = blk.members.slice().sort((x, y) => (turnOf(x) - turnOf(y)) || (x.pos - y.pos));
    const ids = [];
    const parts = [];
    for (let m = 0; m < members.length; m += 1) {
      ids.push(members[m].hit.id);
      const d = posOf.get(String(members[m].hit.id)).doc;
      // 块内每轮只取自己的正文：title / keywords 是条目的字段，拼进来会在同一块里重复 N 遍。
      parts.push(String(d.content ?? docText(d)));
    }
    out.push({
      ...blk.hit,
      ids,
      content: parts.join("\n"),
      pack: { n: members.length, lo: blk.lo, hi: blk.hi, session: blk.key }
    });
  }
  return out;
}
// [macro-fusion 0.19.0 · F21] 两段式**加分**而不是加权平均：
//   score = base_norm + (1-w) * wide_norm * (1 - base_norm)
// 为什么不是 0.5/0.5 的平均：平均会把「自己字面就对上、只是邻居不像」的条目往下按——
// LoCoMo 上平均版 hit@1 0.4300（加分版 0.4000），但同一套逻辑在 gold-recall 那条
// 「自洽条目」尺子上把宽池换说法档从 0.929 砸到 0.429（40 条互不相干的记忆同属一个
// session，拼上邻居正文后互相稀释）。加分版在两条尺子上都不低于原有判据线：
// LoCoMo hit@5 0.6150→0.7050 / hit@10 0.6750→0.7950 / hit@20 0.7400→0.8600，
// gold-recall 窄池换说法逐位不变、宽池 0.929→0.857（1 题，仍 > 判据线 0.71）。
// 性质上这更保守：已经直接命中的条目只会被加分，不会被邻居拖下去。
function blendContextual(base, wide, k, w) {
  const maxBase = Math.max(...base.map((h) => Number(h.score ?? 0)), 1e-9);
  const maxWide = Math.max(...wide.map((h) => Number(h.score ?? 0)), 1e-9);
  const acc = new Map();
  for (const h of base) {
    acc.set(String(h.id), { hit: h, b: Number(h.score ?? 0) / maxBase, s: 0 });
  }
  for (const h of wide) {
    const key = String(h.id);
    const add = Number(h.score ?? 0) / maxWide;
    const cur = acc.get(key);
    if (cur === void 0) acc.set(key, { hit: h, b: 0, s: (1 - w) * add });
    else cur.s = add;
  }
  for (const v of acc.values()) if (v.b > 0) v.s = v.b + (1 - w) * v.s * (1 - v.b);
  return [...acc.values()]
    .sort((a, b) => (b.s - a.s) || (Number(b.hit?.updated_at ?? 0) - Number(a.hit?.updated_at ?? 0)))
    .slice(0, k)
    .map((x) => ({ ...x.hit, score: x.s }));
}
// [macro-fusion 0.19.0 · F22] 提问轮的下一轮是回答轮：
// LoCoMo 的 miss 里最常见的形态是 top1 恰好是**上一轮那个问句**（`How long have you been married?`），
// 金标是紧跟着的回答（`5 years already!`）。宽文本已经把回答轮的字捞进候选，但两轮共用同一段宽文本，
// 排序仍会偏向自己词面更像问句的那一轮。处方：候选里凡是「正文以 ? 结尾」的轮，把它同会话的下一轮
// 加一份它自己的分（`score += w * 提问轮分数`，只加不减、不加进新条目）。
// 系数实测（LoCoMo 全量 1,531 问，k=20，context=on@2，`E:\Temp\f22-rerank.mjs`）：
//   w=0.3 hit@1 0.3912→0.4344 · hit@5 0.6806→0.7172 · hit@10 0.7694→0.7903 · MRR 0.5181→0.5569
//   w=0.6 hit@1 0.4344→0.4350 · hit@5 0.7315 · hit@10 0.7949 · MRR 0.5601（取这一档）
//   w=1.0 hit@1 掉回 0.3880（加成过大，回答轮把真正的直接命中挤下去）
// 只在上下文扩展打开时生效（它就是「两段式」的第二段收尾），关掉 = 逐位退回旧排序。
// 两道闸（都是内容判据，不是题型白名单）：
//   ① 问句本身是时间类（when / what year / how long ago …）→ 整题不加成：这类题的金标常与事件同轮，
//      句末那个问号只是问候语（`Hey Melanie! How's it going? I went hiking last week …`），
//      抬下一轮会把金标挤下去（cat2 hit@1 0.5156→0.4437，实测）。
//   ② 提问轮自己已经带日期表达 → 不算提问轮：同理，它更可能是叙述。
//   ③ 长句不算提问轮（> ANSWER_TURN_MAX 字符）：段末问号是修辞不是提问。
// 读数（LoCoMo 全量 1,531 问，k=20，context=on@2，`E:\Temp\f22-gate2.mjs`）：
//   base hit@1 0.3912 / hit@5 0.6806 / MRR 0.5202
//   只加成 0.4402 / 0.7289 / 0.5643；加①②③ → 0.4546 / 0.7309 / 0.5728（cat2 0.5031≈base，其余三类都涨）
const ANSWER_BOOST_W = 0.6;
const ANSWER_TURN_MAX = 200;
const ANSWER_TEMPORAL_Q = /^(when|what (year|month|date|day|time)|which (year|month|day)|how long ago|how many years ago|in what year)\b/i;
const ANSWER_DATE_RE = /\b(19\d{2}|20\d{2})\b|\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)\b|\b(yesterday|today|tomorrow|last night|last week|last month|last year|next week|next month|next year|this week|this month|this year|the other day)\b|\b\d{1,2}\/\d{1,2}\b/i;
function answerTurnBoost(hits, docs, w, query) {
  if (!(w > 0) || hits.length === 0 || docs.length < 2) return hits;
  if (ANSWER_TEMPORAL_Q.test(String(query ?? "").trim())) return hits;
  // 「下一轮」按传入顺序认（与 `contextDocsOf` 同一条规矩：不读时间戳，同 session 内常同毫秒）。
  const nextId = new Map();
  let prev = null;
  let prevKey = null;
  for (const d of docs) {
    const key = contextKeyOf(d);
    if (key === "") { prev = null; prevKey = null; continue; }
    if (prev !== null && prevKey === key && d?.id !== void 0) nextId.set(String(prev.id), String(d.id));
    prev = d;
    prevKey = key;
  }
  if (nextId.size === 0) return hits;
  // 正文一律取**原始条目**：宽榜命中带的 content 是拼过邻居的宽文本，用它判断「这轮是不是问句」会看串到邻居身上。
  const bodyOf = new Map();
  for (const d of docs) if (d?.id !== void 0) bodyOf.set(String(d.id), String(d.content ?? ""));
  const bid = new Map();
  for (const h of hits) {
    const nx = nextId.get(String(h.id));
    if (nx === void 0) continue;
    const raw = bodyOf.has(String(h.id)) ? bodyOf.get(String(h.id)) : String(h.content ?? "");
    const body = raw.replace(/^[^:]{1,20}:\s*/, "").trim();
    if (!/\?\s*$/.test(body)) continue;
    if (body.length > ANSWER_TURN_MAX) continue;
    if (ANSWER_DATE_RE.test(body)) continue;
    const s = Number(h.score ?? 0);
    if (s > (bid.get(nx) ?? 0)) bid.set(nx, s);
  }
  if (bid.size === 0) return hits;
  return hits.map((h) => {
    const add = bid.get(String(h.id));
    return add === void 0 ? h : { ...h, score: Number(h.score ?? 0) + w * add };
  });
}
// [0.29.0 · R1] 连段抑制：上下文扩展把 ±win 轮的正文拼进**每一条**，wide 榜因此按「邻域」打分——
// 同一段对话的每一轮拿到的宽文本几乎一样，分数挤在同一个量级，融合后整段一起涌进前 20。
// 中文 LoCoMo 实测（k=20，纯词法，`E:\Temp\an-dup.mjs`）：前 20 个槽位里 **59.2%** 是与更高名次
// 条目同段、相隔 ≤4 轮的重复槽，而这些重复槽里只有 **3.2%** 是金标；折算下来前 20 只覆盖约 8 个
// 不同的邻域（`E:\Temp\an-band2.mjs`：漏@20 的 280 题里，31% 是「金标的邻域已进前 20、它自己排到
// 21–100」）。所以处方不是删条目（那会直接伤 gold2+ 的多条召回），而是**按连段衰减**：同一邻域里
// 第 cap 条之后每多一条再乘一次 decay，让「同一段对话的另一轮」排到别的邻域后面，条目本身还在榜上、
// 需要时取得到。只改分数不改集合，因此必须在所有先验与 CE 排完之后、切 k 之前跑。
// 默认关（`MEOW_SPREAD=1` 或 `opts.spread` 才开）：它改排序结果，`probe-*` 那批「开关两档逐位相同」
// 的判据要能拿它做对照；读数见 `docs/EVAL-CLAIMS.md` 与 CHANGELOG（默认值一改，既有读数不可比）。
const SPREAD_CAP = 2;
const SPREAD_DECAY = 0.6;
function spreadRuns(hits, docs, query, opts = {}) {
  if (hits.length < 3 || docs.length < 2) return 0;
  const cap = Number.isFinite(opts.spreadCap) ? Math.max(0, Math.round(opts.spreadCap)) : SPREAD_CAP;
  const decay = Number.isFinite(opts.spreadDecay) ? Number(opts.spreadDecay) : SPREAD_DECAY;
  const win = Number.isFinite(opts.contextWindow) ? Math.round(opts.contextWindow) : CONTEXT_WIN;
  if (!(win > 0) || !(decay > 0 && decay < 1)) return 0;
  // [R1b] 「自己有没有对上问句」：拿这一条**自己的正文**（不是拼过邻居的宽文本）查问句词，
  // 中文二元组里有一组出现就算对上。只有这个词集为空时才允许降权。
  const ownOn = opts.spreadOwn !== false;
  const qToks = ownOn ? [...new Set(tokenize(String(query ?? "")))].filter((t) => String(t).length >= 2) : [];
  const keyOf = /* @__PURE__ */ new Map();
  const idxOf = /* @__PURE__ */ new Map();
  for (let i = 0; i < docs.length; i += 1) {
    const d = docs[i];
    if (d === null || d === void 0 || d.id === void 0) continue;
    const key = contextKeyOf(d);
    if (key === "") continue;
    const id = String(d.id);
    keyOf.set(id, key);
    idxOf.set(id, i);
  }
  if (keyOf.size === 0) return 0;
  const order = hits.map((h, i) => ({ h, i })).sort((a, b) => (Number(b.h.score ?? 0) - Number(a.h.score ?? 0)) || (a.i - b.i));
  const ownOf = /* @__PURE__ */ new Map();
  const ownHit = (idx) => {
    if (!ownOn || qToks.length === 0) return 1;
    const id = String(idx);
    const cached = ownOf.get(id);
    if (cached !== void 0) return cached;
    const body = docText(docs[idx]).toLowerCase();
    let n = 0;
    for (let t = 0; t < qToks.length; t += 1) if (body.includes(String(qToks[t]).toLowerCase())) { n += 1; if (n > 0) break; }
    ownOf.set(id, n);
    return n;
  };
  const taken = /* @__PURE__ */ new Map();
  let touched = 0;
  for (const one of order) {
    const key = keyOf.get(String(one.h.id));
    if (key === void 0) continue;
    const idx = idxOf.get(String(one.h.id));
    const ownHits = ownHit(idx);
    const box = taken.get(key);
    let near = 0;
    if (box !== void 0) for (let j = 0; j < box.length; j += 1) if (Math.abs(box[j] - idx) <= win) near += 1;
    if (near >= cap) {
      // 近邻已经够数：这一条按「超出几条」指数降权，但不从集合里消失（多金标的题还要靠它）。
      // [R1b] 只降「自己一个字都没对上问句」的那些：正文自己带着问句词的条目，多半就是答案本身
      // （它旁边的推断只是旁证），降它的权会把 hit@3~hit@10 直接打下去——实测过一版不看这一条，
      // hit@3 0.5611→0.5395 / hit@5 0.6506→0.6120 / hit@10 0.7577→0.6969、MRR 0.4876→0.4765。
      if (opts.spreadOwn !== false && ownHits > 0) {
        if (box === void 0) taken.set(key, [idx]);
        else box.push(idx);
        continue;
      }
      const over = near - cap + 1;
      one.h.score = Number(one.h.score ?? 0) * decay ** over;
      if (one.h.explain !== void 0) one.h.explain.spread = over;
      touched += 1;
      continue;
    }
    if (box === void 0) taken.set(key, [idx]);
    else box.push(idx);
  }
  if (touched === 0) return 0;
  hits.sort((a, b) => (Number(b.score ?? 0) - Number(a.score ?? 0)) || cmpText(a.id, b.id));
  return touched;
}
// [macro-fusion 0.19.0 · F23] 答案形态先验：问句表面已经说清了想要什么形状的答案
// （when → 日期、how long → 时长、how many → 数、where → 地点），而候选正文自己写着这个形状。
// 这一条与 F21/F22 都无关：它不需要上下文扩展，只要问句与候选正文，属于纯排序先验。
//
// 为什么不是「题型白名单」：形态是从**问句表面**判的，不是从数据集分类字段抄的；`why` 也试过——
// 金标含原因的 0.143 vs 非金标 0.080，看着有区分度，但 0.25 档上一题也修不好，所以不收。
// yes/no（0.267 vs 0.290）与 who（两边都满）没有区分度，同样不收：收了只会让排序更抖。
//
// 读数（LoCoMo 全量 1,536 问，k=20，context=on@2，`E:\Temp\f2-shape2.mjs`，加性 w×榜首分）：
//   base hit@1 0.4538 / MRR 0.5698
//   w=0.10 → 0.4583（+0.46pt）/ 0.5731
//   w=0.20 → 0.4629（+0.91pt）/ 0.5767
//   w=0.25 → 0.4635（+0.98pt）/ 0.5772（取这一档；再大就回落：0.40 → 0.4603）
// 分项：when 267 题修好 12、how long 28 题修好 2、how many 36 题修好 2、where 43 题修好 2。
// 形态判据只在**这一题命中了一种问句形态**时才打分；普通问句（what did X do）一律不加，
// 所以它对绝大多数题是零影响的空操作 —— `probe-context` 的 C27 钉住这一点。
const ANSWER_TYPE_W = PRIOR_WEAK_W;
const ANSWER_TYPE_WHEN_Q = /^(when|what (year|month|date|day|time)|which (year|month|day)|in what year)\b/i;
const ANSWER_TYPE_DUR_Q = /^how long\b/i;
const ANSWER_TYPE_NUM_Q = /^how (many|much)\b/i;
const ANSWER_TYPE_WHERE_Q = /^where\b/i;
const ANSWER_TYPE_DUR_S = /\b\d+\s*(years?|months?|weeks?|days?|hours?|minutes?)\b|\b(a|one|two|three|four|five|six|seven|eight|nine|ten|several|many)\s+(years?|months?|weeks?|days?)\b|\bfor\s+\w+\s+years?\b/i;
const ANSWER_TYPE_NUM_S = /\b\d+\b|\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|hundred|thousand)\b/i;
const ANSWER_TYPE_PLACE_S = /\b(in|at|near|to)\s+[A-Z][a-z]+|\b(home|school|work|park|beach|gym|church|hospital|restaurant|store|office)\b/i;
function answerShapeOf(query) {
  const s = String(query ?? "").trim();
  if (ANSWER_TYPE_WHEN_Q.test(s)) return ANSWER_DATE_RE;
  if (ANSWER_TYPE_DUR_Q.test(s)) return ANSWER_TYPE_DUR_S;
  if (ANSWER_TYPE_NUM_Q.test(s)) return ANSWER_TYPE_NUM_S;
  if (ANSWER_TYPE_WHERE_Q.test(s)) return ANSWER_TYPE_PLACE_S;
  return null;
}
// 原地加：`score += w * 榜首分`。用榜首分做单位而不是固定值，是因为 `score` 的量纲随库变
// （0.19.0 起是归一后的相对分），绝对加分在小库上会把排序整个翻过去。
function answerTypeBoost(hits, query, w) {
  if (!(w > 0) || hits.length === 0) return 0;
  const shape = answerShapeOf(query);
  if (shape === null) return 0;
  let maxS = 0;
  for (const h of hits) {
    const s = Number(h.score ?? 0);
    if (s > maxS) maxS = s;
  }
  if (!(maxS > 0)) return 0;
  const add = w * maxS;
  let n = 0;
  for (const h of hits) {
    if (shape.test(String(h.content ?? ""))) {
      h.score = Number(h.score ?? 0) + add;
      n += 1;
    }
  }
  return n;
}
// [macro-fusion 0.19.0 · F25] 陈述句先验：问句的答案几乎不可能是另一个问句。
// 起因（LoCoMo 全量诊断）：406 道题的金标落在第 2–5 位，其中很大一批的 top1 是**上一轮提问**
// 而不是回答轮——F22 抬的是「提问轮的下一轮」，这一招管的是全对话里所有问句：问句不降权，
// 陈述句乘 1.1，等价于把问句整体往后挪一档。只乘不造条目、不改候选集，k 条内部换位。
// 闸：问句本身不像提问（`部署脚本` 这种命令）时整段跳过——真库里的记忆绝大多数是陈述句，
// 不设这道闸的话「全员乘同一个数」＝空操作，白算一遍分。
const STATEMENT_W = 1.1;
const STATEMENT_Q = /^(who|what|when|where|why|how|which|whose|whom|is|are|was|were|am|do|does|did|can|could|will|would|shall|should|has|have|had|may|might|must)\b/i;
function looksLikeQuestion(s) {
  const t = String(s ?? "").trim();
  if (t.length === 0) return false;
  return /[?？]\s*$/.test(t) || STATEMENT_Q.test(t);
}
function statementPrior(hits, docs, query, opts = {}) {
  if (opts.statement === false) return 0;
  const w = Number.isFinite(opts.statementW) ? opts.statementW : STATEMENT_W;
  if (!(w > 1) || hits.length === 0) return 0;
  if (!looksLikeQuestion(query)) return 0;
  const byId = new Map();
  for (const d of docs) if (d && d.id !== void 0) byId.set(d.id, d);
  let n = 0;
  for (const h of hits) {
    // 判据一律取原始条目的 content：宽榜命中的 `content` 拼过邻居，拿它判句末问号会看串（同 F22）。
    const src = byId.get(h.id) ?? h;
    const body = String(src.content ?? "").replace(/^[^:]{1,20}:\s*/, "");
    if (body.length === 0 || /[?？]\s*$/.test(body)) continue;
    h.score = Number(h.score ?? 0) * w;
    n += 1;
  }
  return n;
}
// [macro-fusion 0.19.0 · F26] 罕见词与相邻词：榜前 20 条内部重排（只换位、不造条目）。
// 起因：hit@5 是四档读数里最薄的一段（约 12 个点的题金标坐在第 6–20 位），而 F21/F22/F23/F25
// 的收益全在榜首与 20 位边缘。测了两条**只看词面**的证据：
//  ① 罕见词命中——问句里 df≤2 的词（专名、具体物名）出现得越多，越像「说到这件事」的那一条；
//  ② 相邻词组——问句里两个实词在正文里**挨着**出现（`went hiking`），比两词分散在文里的更像答案。
// 网格（`E:\Temp\f26-grid.mjs` 与引擎内三根旋钮的复测，n=1531，`--context=on`）：coverage 单品会掉
// hit@10，换成 rare+adj 两件才三项全涨；再往大调（rare 0.10 / adj 0.6）hit@5 更高但 hit@1 开始掉。
// 收在 rare 0.08（df≤2）+ adj 0.30：h1 +0.26pt / h5 +0.65pt / h10 不动 / h20 +0.13pt / MRR +0.39pt，
// 四项没有一个负号（同表里 rare 0.05+adj 0.30 是 h5 +0.33、h10 −0.07，没有选）。
// 闸：问句里既没有拉丁实词对、也没有 df≤2 的实词时整段跳过——中文问句走二元组切法，
// 「两个词挨着出现」在二元组里不可判，硬算等于给所有候选同一个乘数。
const PROX_DEPTH = 20;
const PROX_RARE_DF = 2;
const PROX_RARE_W = 0.08;
const PROX_ADJ_W = 0.3;
const PROX_WORD = /[a-z0-9']+/g;
function proxPairs(query) {
  const seq = String(query ?? "").toLowerCase().match(PROX_WORD) ?? [];
  const out = [];
  for (let i = 0; i + 1 < seq.length; i += 1) {
    const a = seq[i];
    const b = seq[i + 1];
    if (EN_STOPWORDS.has(a) || EN_STOPWORDS.has(b)) continue;
    out.push(a + " " + b);
  }
  return out;
}
function proximityPrior(hits, docs, query, df, opts = {}) {
  if (opts.prox === false || hits.length === 0) return 0;
  const RARE_W = Number.isFinite(opts.proxRareW) ? opts.proxRareW : PROX_RARE_W;
  const ADJ_W = Number.isFinite(opts.proxAdjW) ? opts.proxAdjW : PROX_ADJ_W;
  const RARE_DF = Number.isFinite(opts.proxDf) ? opts.proxDf : PROX_RARE_DF;
  const DEPTH = Number.isFinite(opts.proxDepth) ? opts.proxDepth : PROX_DEPTH;
  const pairs = proxPairs(query);
  // 罕见的判定跟 `df` 走（`df` 的键是切词后的 token），正文匹配跟**原词**走（正文里写的是原形）。
  // 这两件事混成一件会错：`pottery` 切完是 `potteri`，拿 token 去 `text.includes` 永远不命中。
  const rare = [];
  const seenRare = new Set();
  const addRare = (word, key) => {
    const w = String(word ?? "").toLowerCase();
    if (w.length < 2 || seenRare.has(w)) return;
    if (EN_STOPWORDS.has(w) || CJK_FUNC_WORDS.has(w)) return;
    if ((df.get(key ?? w) ?? 0) > RARE_DF) return;
    seenRare.add(w);
    rare.push(w);
  };
  if (RARE_W > 0) {
    for (const w of String(query ?? "").toLowerCase().match(PROX_WORD) ?? []) addRare(w, tokenize(w)[0]);
    // 中文走 token 本身（二元组），只收非 ASCII 的，免得把上面那批拉丁词再收一遍。
    for (const t of tokenize(query)) if (/[^\x00-\x7f]/.test(t) && !/\s/.test(t)) addRare(t, t);
  }
  if (pairs.length === 0 && rare.length === 0) return 0;
  // 只动前 DEPTH 条：20 位之后的条目再怎么换也换不出判据边界，没必要为它们扫正文。
  const depth = Math.min(hits.length, DEPTH > 0 ? DEPTH : PROX_DEPTH);
  let n = 0;
  for (let i = 0; i < depth; i += 1) {
    const h = hits[i];
    const text = String(h.content ?? "").toLowerCase();
    if (text.length === 0) continue;
    let mult = 1;
    let hitRare = 0;
    for (const t of rare) if (text.includes(t)) hitRare += 1;
    if (hitRare > 0) mult += RARE_W * hitRare;
    if (pairs.length > 0 && ADJ_W > 0) {
      const flat = " " + text.replace(/[^a-z0-9']+/g, " ").trim() + " ";
      let adj = 0;
      for (const p of pairs) if (flat.includes(" " + p + " ")) adj += 1;
      if (adj > 0) mult += (ADJ_W * adj) / pairs.length;
    }
    if (mult !== 1) {
      h.score = Number(h.score ?? 0) * mult;
      n += 1;
    }
  }
  return n;
}
// ── F28 顺序意图：问句在问「先 / 后 / 顺序」，候选正文自己得在陈述顺序 ──
// 病症（本地题库 temporal 组）：「doctor 之前要跑哪几个命令」——金标是「先 verify，再
// make-vendor-manifest，然后 sync-trees」那条，但把同一批命令逐个点名、却不交代先后
// 的条目词面覆盖率更高，BM25 把它顶到第 1（12.56 对 6.35，差两倍）。
// 这不是词频问题，是「问的是顺序、答的是清单」——形态先验同一条路：问句有顺序意图时，
// 正文带顺序连接词（先…再 / 顺序 / 然后 / 第一步…）的加分，加的是榜首分的比例
// （不用乘数：两条候选分差两倍时乘 1.1 什么也换不动，见 F23 的加法理由）。
// 闸：问句没有顺序意图就整段跳过——不然所有提到「然后」的叙述都会白拿分。
var ORDER_W = 0.7;
var ORDER_Q = /顺序|先后|先跑|再跑|先做|再做|先要|之前要|之后要|第一步|第二步|最后一步|先.{0,6}再|\border\b|\bsequence\b|which first|first step/i;
var ORDER_DOC = /先.{0,30}再|顺序|第一步|第二步|然后|最后|接着|别换|first.{0,40}then|after that/i;
function orderPrior(hits, docs, query, opts = {}) {
  if (opts.order === false || hits.length === 0) return 0;
  const w = Number.isFinite(opts.orderW) ? opts.orderW : ORDER_W;
  if (!(w > 0) || !ORDER_Q.test(String(query))) return 0;
  const top = Number(hits[0].score ?? 0);
  if (!(top > 0)) return 0;
  const byId = /* @__PURE__ */ new Map();
  for (const d of docs) if (d && d.id !== void 0) byId.set(d.id, d);
  let n = 0;
  for (const h of hits) {
    // `docs` 里找不到就退回 hit 自己（纯函数调用方常常只给 hits；proximityPrior 也是这么读正文的）。
    const d = byId.get(h.id) || h;
    if (!ORDER_DOC.test(String(d.title ?? "") + " " + String(d.content ?? ""))) continue;
    h.score = Number(h.score ?? 0) + w * top;
    n += 1;
  }
  return n;
}
// [macro-fusion 0.19.0 · F30] 枚举意图：问「哪些 / 分别 / 各」时，答案该是一条**枚举了多条**
// 的条目，而不是恰好也提到其中一个的那条。病灶见 `bench/README.md`：`structure` 组里
// 「读数和断言分别用哪些脚本」，金标 `s-tools` 枚举四类工具，却被只讲 `verify.mjs` 的噪声
// `nz12` 压到 #2（4.93 对 4.88）。与 F28 同形：意图闸 + 加而不乘。
// 强度不用词表判，用正文自己的形状：反引号标识符个数、顿号/逗号分句数，各 >=2 才算，
// 取大者、封顶 4。这样「枚举」是排版事实，不依赖我怎么写词表。
var ENUM_W = PRIOR_WEAK_W;
var ENUM_Q = /哪些|分别|各是|各有|哪几|几类|几种|多少个/;
var ENUM_TICK = /`[^`]{1,40}`/g;
var ENUM_SEP = /[、，,]/g;
function enumStrength(doc) {
  const text = String(doc.title ?? "") + " " + String(doc.content ?? "");
  const ticks = (text.match(ENUM_TICK) ?? []).length;
  const seps = (text.match(ENUM_SEP) ?? []).length;
  const a = ticks >= 2 ? ticks : 0;
  const b = seps >= 2 ? seps : 0;
  const s = Math.max(a, b);
  return s > 4 ? 4 : s;
}
function enumPrior(hits, docs, query, opts = {}) {
  if (opts.enum === false || hits.length === 0) return 0;
  const w = Number.isFinite(opts.enumW) ? opts.enumW : ENUM_W;
  if (!(w > 0) || !ENUM_Q.test(String(query))) return 0;
  const top = Number(hits[0].score ?? 0);
  if (!(top > 0)) return 0;
  const byId = /* @__PURE__ */ new Map();
  for (const d of docs) if (d && d.id !== void 0) byId.set(d.id, d);
  let n = 0;
  for (const h of hits) {
    const d = byId.get(h.id) || h;
    const s = enumStrength(d);
    if (s === 0) continue;
    h.score = Number(h.score ?? 0) + w * top * (s / 4);
    n += 1;
  }
  return n;
}
// [macro-fusion 0.19.0 · F38] 相对时间：问「昨天 / 上周 / 上个月 / 最近一次」时，判据是**记录自己的
// 时间戳**，而老实现只有「问句里写了日期」才认（`TIME_ANCHOR_RE`）。病灶实测：两条正文几乎相同、
// 只有 updated_at 不同的记忆，问「昨天备份的那条」时分数完全并列（0.36 对 0.36）、「上个月」还把
// 新的那条排在前面（0.55 对 0.55，并列时按新→旧）。窗口按本机时区从 `now` 算，只加一个小比例分
//（`w * top`）：够翻近并列，不够压过真正命中——问「昨天备份到哪了」时，真的写了「备份」的那条
// 词分本来就高，窗口分只该在两条都像的时候说话。词表只收中文相对词，英文 LoCoMo 一个字节不动。
// `opts.relTime:false` / `opts.relW:0` 一键回旧口径。
var REL_W = PRIOR_STRONG_W;
var REL_DAY = 864e5;
// [0.42.0] 「现在 / 目前 / 最后」问的是**状态的最新值**，不是「最近发生」：中文题库 cat2 里
// 《现在几点睡？》《截的图现在存在哪？》两条漏题都是同一个形状——库里有同一件事的旧版本（D7）
// 与新版本（D8），问句词面两边一样像，缺的只是「谁更新」。旧词表只收「最近 / 上次」，这两条根本不触发
//（0.22 起逐题行里的 -1 一直挂着）。状态词与「最近」走同一条 `recent` 支路，按 `(该条分/榜首分)²`
// 缩放，只在两条都像时翻盘——所以扩词表不会把「真的命中旧版本」的题压掉。
// 英文语料里没有这几个汉字，这一行对 LoCoMo 英文是零字节影响（逐位可复现）。
var REL_RECENT_RE = /最近|刚刚|刚才|最新|上次|上一次|现在|目前|当前|如今|眼下/;
// 「三天前」这种中文数词：只收个位与十位，够用且不会把「十一点前」这类时刻误当日期
var REL_CN_NUM = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
function relNumOf(raw) {
  const s = String(raw ?? "");
  if (/^\d+$/.test(s)) return Number(s);
  if (s.length === 1) return REL_CN_NUM[s] ?? 0;
  if (s.length === 2 && s[0] === "十") return 10 + (REL_CN_NUM[s[1]] ?? 0);
  if (s.length === 2 && s[1] === "十") return (REL_CN_NUM[s[0]] ?? 0) * 10;
  return 0;
}
function relWindowOf(query, now) {
  const q = String(query ?? "");
  const d = new Date(now);
  const y = d.getFullYear();
  const m = d.getMonth();
  const day = d.getDate();
  const dayStart = new Date(y, m, day).getTime();
  const weekStart = new Date(y, m, day - (d.getDay() + 6) % 7).getTime();
  const monthStart = new Date(y, m, 1).getTime();
  const yearStart = new Date(y, 0, 1).getTime();
  const prevMonthStart = new Date(y, m - 1, 1).getTime();
  const prevYearStart = new Date(y - 1, 0, 1).getTime();
  if (/前天/.test(q)) return { from: dayStart - 2 * REL_DAY, to: dayStart - REL_DAY, why: "前天" };
  if (/昨天|昨日/.test(q)) return { from: dayStart - REL_DAY, to: dayStart, why: "昨天" };
  if (/今天|今日/.test(q)) return { from: dayStart, to: dayStart + REL_DAY, why: "今天" };
  if (/上周|上个星期/.test(q)) return { from: weekStart - 7 * REL_DAY, to: weekStart, why: "上周" };
  if (/本周|这周|这个星期/.test(q)) return { from: weekStart, to: weekStart + 7 * REL_DAY, why: "本周" };
  if (/上个月|上月/.test(q)) return { from: prevMonthStart, to: monthStart, why: "上个月" };
  if (/本月|这个月/.test(q)) return { from: monthStart, to: new Date(y, m + 1, 1).getTime(), why: "本月" };
  if (/去年/.test(q)) return { from: prevYearStart, to: yearStart, why: "去年" };
  if (/今年/.test(q)) return { from: yearStart, to: new Date(y + 1, 0, 1).getTime(), why: "今年" };
  const nd = /(\d{1,3}|[一二两三四五六七八九十]{1,2})\s*天前/.exec(q);
  if (nd !== null) {
    const gap = relNumOf(nd[1]);
    if (gap > 0) return { from: dayStart - gap * REL_DAY, to: dayStart - (gap - 1) * REL_DAY, why: `${gap} 天前` };
  }
  // [0.19.0 · F47] 周 / 月 / 年三档：原先只认「N 天前」，「两周前」「三个月前」「一年前」全落空、
  // 悄悄退回「最近一次」，答案就指向今天那条。周按自然周倒推，月 / 年按自然月 / 自然年倒推
  //（与上面「上周 / 上个月 / 去年」同一把尺，避免 30 天近似在月底附近抖一天）。
  const nw = /(\d{1,2}|[一二两三四五六七八九十]{1,2})\s*(?:个)?\s*(?:周|星期|礼拜)前/.exec(q);
  if (nw !== null) {
    const gap = relNumOf(nw[1]);
    if (gap > 0) return { from: weekStart - gap * 7 * REL_DAY, to: weekStart - (gap - 1) * 7 * REL_DAY, why: `${gap} 周前` };
  }
  const nm = /(\d{1,2}|[一二两三四五六七八九十]{1,2})\s*(?:个)?\s*月前/.exec(q);
  if (nm !== null) {
    const gap = relNumOf(nm[1]);
    if (gap > 0) return { from: new Date(y, m - gap, 1).getTime(), to: new Date(y, m - gap + 1, 1).getTime(), why: `${gap} 个月前` };
  }
  const ny = /(\d{1,2}|[一二两三四五六七八九十]{1,2})\s*(?:个)?\s*年前/.exec(q);
  if (ny !== null) {
    const gap = relNumOf(ny[1]);
    if (gap > 0) return { from: new Date(y - gap, 0, 1).getTime(), to: new Date(y - gap + 1, 0, 1).getTime(), why: `${gap} 年前` };
  }
  return null;
}
function relStampOf(d) {
  const raw = d === null || d === void 0 ? 0 : d.updated_at ?? d.updatedAt ?? d.created_at ?? 0;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  const t = Date.parse(String(raw));
  return Number.isFinite(t) ? t : 0;
}
function relTimePrior(hits, docs, query, opts = {}) {
  if (opts.relTime === false || hits.length === 0) return 0;
  const w = Number.isFinite(opts.relW) ? opts.relW : REL_W;
  if (!(w > 0)) return 0;
  const now = opts.now === void 0 ? Date.now() : opts.now;
  const win = relWindowOf(query, now);
  const recent = win === null && REL_RECENT_RE.test(String(query));
  if (win === null && !recent) return 0;
  const top = Number(hits[0].score ?? 0);
  if (!(top > 0)) return 0;
  const byId = /* @__PURE__ */ new Map();
  for (const d of docs) if (d && d.id !== void 0) byId.set(d.id, d);
  let maxTs = 0;
  if (recent) {
    for (const h of hits) {
      const t = relStampOf(byId.get(h.id) || h);
      if (t > maxTs && t <= now) maxTs = t;
    }
    if (maxTs === 0) return 0;
  }
  let n = 0;
  for (const h of hits) {
    const t = relStampOf(byId.get(h.id) || h);
    if (!(t > 0)) continue;
    if (recent ? t !== maxTs : !(t >= win.from && t < win.to)) continue;
    // [0.24.1] 「最近」只在**本来就够像**的条目之间当分辨器，不再按时间戳一视同仁地抬一整档。
    // 病根（0.24.0 实测）：`最近` 这一支给同一时间戳的每一条都加满 `w × 榜首分`，而 LoCoMo 的
    // 同一 session 整段共用一个时间戳 —— 于是「最新那段里刚好沾到问句」的十条一起浮上来，正解反而被压。
    // 中文 1,531 问逐题配对：关掉这条先验 **0 赢 15 输、p=0.0001、5/5 折同号**（英文 0 差异，
    // 它根本不触发）；而真库 72 题那套里它又是唯一显著的先验（关掉 0 赢 9 输）。两边同时成立只有一个读法：
    // 时间不是证据，只是「同等相关时谁更新」的次序 —— 所以加成按 `(该条分/榜首分)²` 缩放。
    let add = w * top;
    if (recent) {
      const rel = top > 0 ? Math.max(0, Number(h.score ?? 0)) / top : 0;
      add = w * top * rel * rel;
      if (!(add > 0)) continue;
    }
    h.score = Number(h.score ?? 0) + add;
    if (h.explain !== void 0) h.explain.relTime = recent ? "最近" : win.why;
    n += 1;
  }
  return n;
}
// ═══════════════ [macro-fusion 0.20.0 · F55] 绝对日期锚：问句点名了哪一天，就别拿别的日子交差 ═══════════════
// 缺口（`E:\Temp\rows-base.json` 逐题行，1,531 问）：带显式日期的 188 问里，金标所在会话的日期
// 与问句说到的日子吻合 83.7%（日精度 77/92、月/年精度 80/96）；但 top1 已经落在那一天的只有
// 43/92、40/96——也就是说「日子对不上」这一支还压着约 50 题，词法上完全看不出区别
// （`What painting did Melanie show to Caroline on October 13, 2023?` 的 top3 全在别的会话，
// 而金标 D17:12 就在 10 月 13 日那个会话里）。
// 做法只认问句里的**绝对**日期（相对日期归 `relTimePrior`）：日精度 / 月+年精度两档，
// 命中就 `score += w × 榜首分`——与别的先验同一把尺（用榜首分做单位，不写死绝对值）。
// 没时间戳的条目不参与（老库、LoCoMo 那种只有轮次的不受影响）；`opts.dateAnchor:false` 一键回旧口径。
var ABS_MON = {
  january: 0, february: 1, march: 2, april: 3, may: 4, june: 5,
  july: 6, august: 7, september: 8, october: 9, november: 10, december: 11,
  jan: 0, feb: 1, mar: 2, apr: 3, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11,
};
var ABS_W_DAY = 0.6;
var ABS_W_MONTH = 0.3;
var ABS_MONTH_ALT = "january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec";
var ABS_RE_DMY = new RegExp(`\\b(\\d{1,2})\\s+(${ABS_MONTH_ALT})\\.?,?\\s*(\\d{4})\\b`, "i");
var ABS_RE_MDY = new RegExp(`\\b(${ABS_MONTH_ALT})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s*(\\d{4})\\b`, "i");
var ABS_RE_MY = new RegExp(`\\b(${ABS_MONTH_ALT})\\.?,?\\s+(\\d{4})\\b`, "i");
// [0.24.1] 中文绝对日期。病根：上面三档正则只认英文月名，中文问句 `2023年10月13日…` 一次都认不出，
// 于是 `dateAnchorPrior` 对中文库**恒返回 0**——中文 LoCoMo 里带日期的问句有 237 条（`N月N日` 140、
// 只有 `YYYY年N月` 97），`--date-anchor=off` 与开着逐位相同（0.3481/0.8067/0.4742 全等），
// 等于这一层先验对中文用户一直不存在。英文侧当年量到 hit@1 0.4788→0.4866，中文没有理由空着。
// 三档：带年带日 / 只带月日（年份未知，`y:null`，只比月日）/ 带年带月。全角空格与「号」都认。
var ABS_RE_CN_YMD = /(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?/;
var ABS_RE_CN_MD = /(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/;
var ABS_RE_CN_YM = /(\d{4})\s*年\s*(\d{1,2})\s*月/;
function absDateOf(query) {
  const q = String(query ?? "");
  // [0.24.1] 中文日期一直是空白：`ABS_MON` 只认英文月名，于是 `2023年10月13日梅拉妮给卡罗琳看了什么画？`
  // 这条最硬的约束在中文侧一次都不触发（中文 LoCoMo 1,531 问里 237 问带日期：日精度 140、年月 97，
  // 实测 `--date-anchor=off` 与开着**逐位相同**，就是这个空白）。三档按精度从高到低认，
  // 无年份的 `10月13日` 也收（月份+日就够排掉绝大多数日子，年份交给 `y: null` 在匹配时跳过）。
  let m = ABS_RE_CN_YMD.exec(q);
  if (m !== null) {
    const mo = Number(m[2]) - 1;
    const d = Number(m[3]);
    if (mo >= 0 && mo <= 11 && d >= 1 && d <= 31) return { y: Number(m[1]), mo, d, prec: "day", why: m[0] };
  }
  m = ABS_RE_CN_MD.exec(q);
  if (m !== null) {
    const mo = Number(m[1]) - 1;
    const d = Number(m[2]);
    if (mo >= 0 && mo <= 11 && d >= 1 && d <= 31) return { y: null, mo, d, prec: "day", why: m[0] };
  }
  m = ABS_RE_CN_YM.exec(q);
  if (m !== null) {
    const mo = Number(m[2]) - 1;
    if (mo >= 0 && mo <= 11) return { y: Number(m[1]), mo, d: null, prec: "month", why: m[0] };
  }
  m = ABS_RE_DMY.exec(q);
  if (m !== null) {
    const mo = ABS_MON[m[2].toLowerCase()];
    if (mo !== void 0) return { y: Number(m[3]), mo, d: Number(m[1]), prec: "day", why: m[0] };
  }
  m = ABS_RE_MDY.exec(q);
  if (m !== null) {
    const mo = ABS_MON[m[1].toLowerCase()];
    if (mo !== void 0) return { y: Number(m[3]), mo, d: Number(m[2]), prec: "day", why: m[0] };
  }
  m = ABS_RE_MY.exec(q);
  if (m !== null) {
    const mo = ABS_MON[m[1].toLowerCase()];
    if (mo !== void 0) return { y: Number(m[2]), mo, d: null, prec: "month", why: m[0] };
  }
  return null;
}
function dateAnchorPrior(hits, docs, query, opts = {}) {
  if (opts.dateAnchor === false || hits.length === 0) return 0;
  const t = absDateOf(query);
  if (t === null) return 0;
  const w = Number.isFinite(opts.dateAnchorW) && opts.dateAnchorW >= 0
    ? opts.dateAnchorW
    : t.prec === "day" ? ABS_W_DAY : ABS_W_MONTH;
  if (!(w > 0)) return 0;
  const top = Number(hits[0].score ?? 0);
  if (!(top > 0)) return 0;
  const byId = /* @__PURE__ */ new Map();
  for (const d of docs) if (d && d.id !== void 0) byId.set(d.id, d);
  let n = 0;
  for (const h of hits) {
    const ts = relStampOf(byId.get(h.id) || h);
    if (!(ts > 0)) continue;
    const dt = new Date(ts);
    // [0.24.1] 中文的 `10月13日` 不一定带年份（`absDateOf` 给 `y: null`）：年份未知时就不比年份，
    // 只比月日。不写 `t.y === null || …` 是因为 `Number(null) === 0`——真要写成 `dt.getFullYear() === t.y`
    // 会去比 1900 年，静默一条都不命中（这类「看起来对、跑起来空」的坑本仓吃过多次）。
    const yOk = t.y === null || t.y === void 0 ? true : dt.getFullYear() === t.y;
    const hit = t.prec === "day"
      ? yOk && dt.getMonth() === t.mo && dt.getDate() === t.d
      : yOk && dt.getMonth() === t.mo;
    if (!hit) continue;
    h.score = Number(h.score ?? 0) + w * top;
    if (h.explain !== void 0) h.explain.dateAnchor = t.why;
    n += 1;
  }
  return n;
}
// ═══════════════ [macro-fusion 0.19.0 · F40] 因果意图：问「为什么」，答的在讲缘由吗 ═══════════════
// 缺口（`E:\Temp\f40-why.mjs` 实测，4 条文档）：问「为什么备份放 D 盘」，金标那条写着
// 「C 盘只剩旧残留…因此备份统一放 D 盘」，却输给只写「备份目录是 D:\备份\…」的那条
// （4.42 对 2.86）——问句里的「备份 / D 盘」在后者标题、关键词里更密，而「为什么」这三个字
// 在词法上几乎不产生约束。答案形态先验（F23）只认 when / how long / how many / where，
// 缘由这一面一直空着。
//
// 做法只认两侧：问句真的在问缘由，正文真的带着因果连接词。
//   · 问句侧：为什么 / 为何 / 什么原因 / 怎么会 / 怎么就 / why
//   · 正文侧：因为 / 由于 / 所以 / 因此 / 因而 / 之所以 / 原因是 / 导致 / 才把 / 才要
// 命中就 `score += 0.5 × 榜首分`——用榜首分做单位，语料长短不同也不会变成固定加分。
// 不做语义推理：正文没有连接词就一分不加（宁可漏，不乱抬），阴性对照是「怎么连 / 在哪」这类问句。
var CAUSAL_ASK_RE = /为什么|为何|啥原因|什么原因|原因是什么|怎么会|怎么就|\bwhy\b|what caused/i;
var CAUSAL_DOC_RE = /因为|由于|所以|因此|因而|之所以|原因是|导致|才把|才要|缘故/;
var CAUSAL_W = PRIOR_STRONG_W;
function causalPrior(hits, docs, query, opts = {}) {
  if (opts.causal === false || hits.length === 0) return 0;
  const w = Number.isFinite(opts.causalW) ? opts.causalW : CAUSAL_W;
  if (!(w > 0)) return 0;
  if (!CAUSAL_ASK_RE.test(String(query))) return 0;
  const top = Number(hits[0].score ?? 0);
  if (!(top > 0)) return 0;
  const byId = /* @__PURE__ */ new Map();
  for (const d of docs) if (d && d.id !== void 0) byId.set(d.id, d);
  let n = 0;
  for (const h of hits) {
    const d = byId.get(h.id) || h;
    const text = String(d.content ?? "") + " " + String(d.title ?? "");
    if (!CAUSAL_DOC_RE.test(text)) continue;
    h.score = Number(h.score ?? 0) + w * top;
    if (h.explain !== void 0) h.explain.causal = "因果";
    n += 1;
  }
  return n;
}
// ═══════════ [macro-fusion 0.19.0 · F42] 版本指代：问「上一版 / 老版本 / 最新版」时按版本号定向 ═══════════
// 缺口（`E:\Temp\f42-ver2.mjs` 实测，3 条文档）：两条版本记录措辞逐字对称（0.18.0 / 0.19.0，只有份数不同），
// 问「上一版备份保留几份」是 3.12 对 3.12 并列，新版靠 `updated_at` 赢——「上一版」这三个字在词法上零约束。
// F41 只保证两条都留下（不合并），「留下」不等于「找得到」：而历史版本最常见的问法恰恰是这种相对指代。
//
// 两侧都只认硬事实：
//   · 问句侧：上一版向 = 上一版 / 上个版本 / 前一版（**次新**，见 F46）；
//             旧向 = 老版本 / 旧版本 / 早期版本 / 当年那版（最旧）；
//             新向 = 最新版 / 最新一版 / 新版本 / 当前版本 / 现在这版
//   · 文档侧：正文或标题带三段式版本号（与 F41 同一个 `semverTokens` 口径，读数不算）
// 语料里得有两个不同版本号才有「上一版」可言；目标 = 上一版向取次新、旧向取最小、新向取最大，命中就 `+0.5 × 榜首分`。
// [macro-fusion 0.19.0 · F46] 三条以上版本时「上一版」= 次新，不是最旧：8 条版本的链里问「上一版备份保留几份」，
// 原先把最旧那条顶上来（2 条语料下两者同解，所以旧读数一直绿）。「老版本 / 早期版本」才指最旧。
var VER_PREV_RE = /上一版|上个版本|前一版/;
var VER_OLD_RE = /老版本|旧版本|早期版本|当年那版/;
var VER_NEW_RE = /最新版|最新一版|新版本|当前版本|现在这版/;
var VER_W = PRIOR_STRONG_W;
// 版本指代问句取池的下限：八条近重复的版本条目同分，「老版本」那条常在第 6–8 名，k=5 根本看不见
var VER_POOL = 20;
// [macro-fusion 0.19.0 · F46] 先验可能跑两遍（收口前一次、收口后再一次，上下文路还会内外各一次）：
// 用 WeakSet 记住已经加过的那几条，分数不许叠两次（叠两次会把 0.5×榜首变成 1×榜首，等于换了一条规则）。
var VER_REF_DONE = /* @__PURE__ */ new WeakSet();
function parseSemver(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v ?? ""));
  return m === null ? null : [Number(m[1]), Number(m[2]), Number(m[3])];
}
function cmpSemver(a, b) {
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}
// [macro-fusion 0.19.0 · F46] 版本指代是**结构性指针**，得先看见全池再收口：近重复的版本条目分数
// 咬得死紧（0.13.0…0.20.0 八条常同分），「老版本」要的那条排到第 6 名就被 `trimByBand` 先剪掉，
// 收口后的先验连看都看不到（ver-scale 实测 hit@1 4/5）。所以收口前只做一件事：**同档内**把目标版本
// 提到前面（跨档不越级），不加分也不写 explain——加分与解释仍归收口后那一次 `versionRefPrior`。
// 这样 F36 拒绝的「六道先验整体前移」没有被推翻：池子只被这一道精确认版本号的规则碰过。
function versionTargetOf(docs, query) {
  const q = String(query);
  const dir = VER_PREV_RE.test(q) ? "prev" : VER_OLD_RE.test(q) ? "old" : VER_NEW_RE.test(q) ? "new" : "";
  if (dir === "") return null;
  const seen = /* @__PURE__ */ new Map();
  for (const d of docs) for (const v of semverTokens(String(d?.content ?? "") + " " + String(d?.title ?? ""))) {
    const p = parseSemver(v);
    if (p !== null) seen.set(v, p);
  }
  if (seen.size < 2) return null;
  const nums = [...seen.values()].sort(cmpSemver);
  // 上一版 = 次新（`nums.length === 2` 时就是最旧，与 F42 的旧读数同解）；老版本/早期版本 = 最旧；最新版 = 最大。
  const target = dir === "new" ? nums[nums.length - 1] : dir === "prev" ? nums[Math.max(0, nums.length - 2)] : nums[0];
  return { dir, target };
}
// 这一条正文里写着目标版本号吗（三段式；`0.20.0` 与 `0.20` 不算同一个）
function versionHitOf(row, target) {
  const text = String(row?.content ?? "") + " " + String(row?.title ?? "");
  for (const v of semverTokens(text)) {
    const p = parseSemver(v);
    if (p !== null && cmpSemver(p, target) === 0) return true;
  }
  return false;
}
function versionRefPrior(hits, docs, query, opts = {}) {
  if (opts.versionRef === false || hits.length === 0) return 0;
  const w = Number.isFinite(opts.versionRefW) ? opts.versionRefW : VER_W;
  if (!(w > 0)) return 0;
  const want = versionTargetOf(docs, query);
  if (want === null) return 0;
  const { dir, target } = want;
  const byId = /* @__PURE__ */ new Map();
  for (const d of docs) if (d && d.id !== void 0) byId.set(d.id, d);
  const top = Number(hits[0].score ?? 0);
  if (!(top > 0)) return 0;
  let n = 0;
  for (const h of hits) {
    if (VER_REF_DONE.has(h)) continue;
    if (!versionHitOf(byId.get(h.id) || h, target)) continue;
    h.score = Number(h.score ?? 0) + w * top;
    VER_REF_DONE.add(h);
    if (h.explain !== void 0) h.explain.versionRef = dir === "new" ? "最新版" : dir === "prev" ? "上一版" : "旧版本";
    n += 1;
  }
  return n;
}
// ═══════════════ [macro-fusion 0.19.0 · F48] 第二跳发起器（改写器） ═══════════════
// 这一层管的不是「怎么给已经捞到的东西排序」，而是**决定这一跳之后拿什么词再搜一次**。
// 做法与读数（2026-11-29，LoCoMo 全量 1,531 问、k=20、零 key）：
//   ① 首跳照旧；② 从首跳前三条的正文里挑「问句里没有、库里又不常见」的词（`df` 2 ~ 35%），
//   按 1/(1+名次) 累加再乘 idf，取前 6 个拼成第二跳问句；③ 真跑一次第二跳；④ **只给两跳都命中的条目**
//   加 `0.15 × 第二跳分`——第二跳独有的条目不进榜（试过补尾：hit@10 −1.1pp、hit@20 −2.2pp，掉分）。
// 为什么是 0.15 而不是更大：实测 w=0.05/0.15/0.3/0.6 四档，hit@5 分别 73.94 / **74.53** / 74.46 / 73.55，
// 0.15 是拐点；再大就把首跳的语义压过去。
// 为什么钉住榜首：放开榜首时 hit@1 48.01 → 47.88（2 题），钉住后逐位不变——
// 第二跳只该在「第二到第 k 名」里说话，榜首是首跳自己给出的最强证据。
// 成本：多一次全库检索（1,531 问 10.8s → 24.4s）；`hop2:false` / `hop2W:0` 一键退回。
var HOP2_W = 0.15;
var HOP2_POOL = 20;
// 种子条数（3）与取词个数（6）扫过 8+6 档（--hop2-terms / --hop2-seed），**没有显著差异**：
// seed=4 在两半上 hit@5 各 +0.13pp / +0.52pp，同号但只值 1–4 题，落在噪声 ±1.1pp 以内，
// 且 A 半的 hit@10 与 MRR 反而略降；seed=8 在 B 半 hit@10 −0.26pp。按「噪声不采纳」口径保持原值。
// 出处：docs/REJECTED.md R5。
var HOP2_SEED = 3;
var HOP2_TERMS = 6;
var HOP2_MAX_SHARE = 0.35;
// 不用 WeakSet 记「已经加过」：命中的对象可能被引擎复用，跨调用留下的记号会让同一条问句第二次
// 起就不再加分（`probe-hop` H6「连跑两次逐位相同」正是钉这件事）。这道先验每条路只调一次，
// 重入由 `hop2:false` 负责挡（上下文两路、词形桥那一路都显式关掉）。
function hopTermsOf(docs, query, hits, opts = {}) {
  const seed = Math.min(HOP2_SEED, hits.length);
  if (seed === 0) return [];
  const index = searchIndexOf(docs, opts);
  const N = Math.max(1, index.docToks.length);
  const df = index.df;
  const qSet = new Set(tokenize(String(query ?? "")));
  const cand = /* @__PURE__ */ new Map();
  for (let i = 0; i < seed; i += 1) {
    for (const t of new Set(tokenize(String(hits[i].content ?? "")))) {
      if (qSet.has(t)) continue;
      const d = df.get(t) ?? 0;
      if (d < 2 || d > N * HOP2_MAX_SHARE) continue;
      cand.set(t, (cand.get(t) ?? 0) + 1 / (1 + i));
    }
  }
  if (cand.size === 0) return [];
  return [...cand.entries()]
    .map(([t, s]) => [t, s * (1 + Math.log(1 + N / Math.max(1, df.get(t) ?? 1)))])
    .sort((a, b) => (b[1] - a[1]) || cmpText(a[0], b[0]))
    .slice(0, HOP2_TERMS)
    .map(([t]) => t);
}
function hopTwoPrior(hits, docs, query, opts = {}) {
  // hop2:false 是**硬关**，优先级高于 hop2W：递归的子路会带着调用方的 hop2W 一起下来
  // （扫描脚本总传），只判 hop2W>0 会让第二跳在第二跳里再触发一次——无限递归（栈顶 stemEn）。
  if (opts.hop2 === false) return 0;
  if (opts.hop2 !== true && !(Number.isFinite(opts.hop2W) && opts.hop2W > 0)) return 0;
  const w = Number.isFinite(opts.hop2W) ? opts.hop2W : HOP2_W;
  if (!(w > 0) || hits.length < HOP2_SEED) return 0;
  if (String(query ?? "").trim() === "") return 0;
  if (typeof hits[0].content !== "string") return 0;
  // 先把榜按「档位 → 分数」排一遍再取榜首：上下文路里的 `boosted` 顺序不是分数序（混合回来的数组
  // 按融合序摆着），直接拿 index 0 当榜首会把一条分数更低的条目钉上去（实测 hit@1 −7pp）。
  sortByBandThenNew(hits);
  const head = hits[0];
  const terms = hopTermsOf(docs, query, hits, opts);
  if (terms.length === 0) return 0;
  // 词源挂到榜首的 `explain` 上（只在 `explain` 开着时写）：量「拼了哪些词」的探针与排障都靠它，
  // 不给出口的话外面只能靠名次反推，量不出「词是从哪来的」。
  if (opts.explain && head.explain !== void 0) head.explain.hop2Terms = terms.slice();
  const ask = Math.max(1, hits.length);
  const h2 = search(`${query} ${terms.join(" ")}`, docs, { ...opts, hop2: false, k: ask });
  if (h2.length === 0) return 0;
  const second = /* @__PURE__ */ new Map();
  for (const h of h2) second.set(h.id, Number(h.score ?? 0));
  let n = 0;
  for (const h of hits) {
    const s = second.get(h.id);
    if (s === void 0) continue;
    h.score = Number(h.score ?? 0) + w * s;
    if (h.explain !== void 0) h.explain.hop2 = "第二跳共识";
    n += 1;
  }
  if (n === 0) return 0;
  sortByBandThenNew(hits);
  const at = hits.indexOf(head);
  if (at > 0) {
    hits.splice(at, 1);
    hits.unshift(head);
  }
  return n;
}
function search(query, docs, opts = {}) {
  // [macro-fusion 0.6.7] 一条 null 不许把整次检索打成异常（账在 `liveDocs` 上方）
  docs = liveDocs(docs);
  const kAsk = opts.k ?? 5;
  // [macro-fusion 0.19.0 · F46] 版本指代要先看见**全部**版本条目：候选池是跟着 k 长的（扫描期就截到 k），
  // 「老版本」要的那条在近重复的八条里常落到第六名，k=5 时它连分都没算过，收口前那道同档提权也无从下手。
  // 所以只有这类问句内部按 `VER_POOL` 取池，出口再切回调用方要的 k；别的问句 `k` 一字不改。
  const verPool = opts.versionRef === false || versionTargetOf(docs, query) === null ? kAsk : Math.max(kAsk, VER_POOL);
  // [macro-fusion 0.19.0 · F48] 第二跳要「看得见第 6~20 名」才谈得上换位：它只在两跳共识的条目之间
  // 重新排，池子若只有 k 条，命中的集合一模一样、顺序也不会动（k=5 时收益归零）。所以开着 hop2 时
  // 内部按 `HOP2_POOL` 取池，出口再切回调用方要的 k——与 F46 的 `VER_POOL` 共用一条出口规矩。
  // 出厂默认**关**（`hop2:true` 才开）：它改的是排序结果，而 `probe-gold`/`probe-hotpath` 那批
  // 「开关两档逐位相同」「阴性对照必须变差」的判据都拿 `Meow.search` 直接对照，默认开会让两边同时
  // 被第二跳抬起来、对照失效。工具层 `memory_search` 自己显式打开（与 `emptyGuard` 同一套分工）。
  const hopOn = opts.hop2 === true || (opts.hop2 !== false && Number.isFinite(opts.hop2W) && opts.hop2W > 0);
  const k = hopOn ? Math.max(verPool, HOP2_POOL) : verPool;
  // [macro-fusion 0.19.0] 上下文扩展的隔离阀：`MEOW_CONTEXT=0` 时按关处理，给「量别的轴」的探针用
  // （冻结分数快照、顺序无关、haystack 计数这些判据必须与本特性解开）。用户开关仍是配置项
  // `contextExpand`；显式传 `opts.context` 优先于环境变量，bench 靠这条拿到两档对照。
  const ctxOn = opts.context !== void 0 ? opts.context !== false : process.env.MEOW_CONTEXT !== "0";
  // [0.29.0 · R1] 连段抑制的开关与上下文扩展分开：`--spread=on` 或 `MEOW_SPREAD=1` 才开。
  const spreadOn = opts.spread !== void 0 ? opts.spread !== false : process.env.MEOW_SPREAD === "1";
  if (ctxOn) {
    const ctxDocs = contextDocsOf(docs, Number.isFinite(opts.contextWindow) ? opts.contextWindow : CONTEXT_WIN);
    if (ctxDocs !== null) {
      const deep = Math.max(k * 2, Number.isFinite(opts.contextDeep) ? opts.contextDeep : CONTEXT_DEEP);
      // 递归这两路把 F23 关掉：形态先验只在外层加一次，否则 base / wide 各自先加一遍，
      // 融合归一化之后变成「加两次」的隐式加权，读数与 `E:\Temp\f2-shape2.mjs` 对不上。
      // [F48] 第二跳同样只在外层跑一次：这两路各自跑一遍的话，融合前的分数已经被第二跳改过，
      // 外层再改一次就是双重加成，而且「首跳榜首」在两路里各自是不同的一条，钉住的也就不是同一条。
      const base = search(query, docs, { ...opts, context: false, answerTypeW: 0, hop2: false, k: deep, rerank: false });
      if (base.length === 0) return base;
      const wide = search(query, ctxDocs, { ...opts, context: false, answerTypeW: 0, hop2: false, k: deep, rerank: false });
      const w = Number.isFinite(opts.contextW) ? opts.contextW : CONTEXT_W;
      const merged = wide.length > 0 ? blendContextual(base, wide, deep, w) : base;
      // [macro-fusion 0.19.0 · F22] 第二段收尾：把「提问轮」的下一轮抬起来（回答轮），再截到 k。
      const boosted = answerTurnBoost(merged, docs, Number.isFinite(opts.answerW) ? opts.answerW : ANSWER_BOOST_W, query);
      // [macro-fusion 0.19.0 · F23] 形态先验最后一步：问句要日期/时长/数/地点时，正文带那个形状的加分。
      answerTypeBoost(boosted, query, Number.isFinite(opts.answerTypeW) ? opts.answerTypeW : ANSWER_TYPE_W);
      // [macro-fusion 0.19.0 · F25] 问句的答案不该是另一个问句：陈述句乘 1.1（只换位、不造条目）。
      statementPrior(boosted, docs, query, opts);
      // [macro-fusion 0.19.0 · F26] 罕见词 + 相邻词组：在前 20 条内部再换一次位（`df` 走同一份索引）。
      proximityPrior(boosted, docs, query, searchIndexOf(docs, opts).df, opts);
      // [macro-fusion 0.19.0 · F28] 顺序意图：问「先/后」时，正文在陈述顺序的那条加分。
      orderPrior(boosted, docs, query, opts);
      // [macro-fusion 0.19.0 · F30] 枚举意图：问「哪些/分别」时，正文真的枚举了多条的那条加分。
      enumPrior(boosted, docs, query, opts);
      // [macro-fusion 0.19.0 · F38] 相对时间：问「昨天 / 上周 / 上个月 / 最近一次」时按记录时间戳加分。
      relTimePrior(boosted, docs, query, opts);
      // [macro-fusion 0.19.0 · F40] 因果意图：问「为什么」时，正文在讲缘由的那条加分。
      causalPrior(boosted, docs, query, opts);
      // [macro-fusion 0.19.0 · F42] 版本指代：问「上一版 / 最新版」时按三段式版本号定向。
      versionRefPrior(boosted, docs, query, opts);
      // [macro-fusion 0.20.0 · F55] 绝对日期锚：问句点名了哪一天，就按时间戳把候选钉到那一天。
      dateAnchorPrior(boosted, docs, query, opts);
      // [macro-fusion 0.19.0 · F35] 与 sortByScoreThenNew 同口径：并列要有第三级 id 兜底，
      // 否则切 k 的那一刻由语料插入顺序决定谁进榜（probe-rigor R2 量的就是这条）。
      boosted.sort((a, b) => (Number(b.score ?? 0) - Number(a.score ?? 0)) ||
        (stampOf(a) < stampOf(b) ? 1 : stampOf(a) > stampOf(b) ? -1 : 0) || cmpText(a.id, b.id));
      // [macro-fusion 0.19.0 · F48] 第二跳共识：**先按分数切到池宽**再动分数——它只该在「本来就会进榜的
      // 那 20 条」里换位；留着深层池的尾巴被抬进来，top-20 的集合就变了（实测 hit@20 −0.33pp）。
      // 顺序反过来（先切后排）更糟：`boosted` 进来时是融合序不是分数序，前 20 并不是分数前 20。
      // `hopTwoPrior` 内部已排好序并钉住首跳榜首，这之后不许再排序。
      if (hopOn) {
        if (Number.isFinite(k) && k > 0 && boosted.length > k) boosted.length = Math.round(k);
        hopTwoPrior(boosted, docs, query, opts);
      }
      // [rerank 0.21.0 · F56] 上下文路的出口：这一路在下面 5539 就 eturn boosted.slice(0, kAsk)，
      // 根本不会经过函数尾部那条出口（:6842），所以要在这里再接一次。内层递归（5588/5590）已用
      // erank: false 关掉——那两路的分数随后会被 lendContextual 归一化，在内层加成等于白加，
      // 而且同一份额度会被算两遍（与 F23/F48「只在外层加一次」是同一条账）。
      if (crossRerank(boosted, docs, query, opts) > 0) sortByScoreThenNew(boosted);
      // [0.29.0 · R1] 连段抑制：最后一步、只改分数不改集合（上一条注释里的「切 k 之前」）。
      if (spreadOn) spreadRuns(boosted, docs, query, opts);
      const out = boosted.slice(0, kAsk);
      // [0.29.0 · P1] 出口形态：第二段（wide）命中的 `content` 是 ±win 轮拼起来的整段邻域文本，
      // 第一段（base）命中的是本轮正文——同一次检索里片段忽长忽短，重排模型与使用者看到的也不是一回事。
      // 实测同一问前 10 条：5 条 75–358 字、4 条 1,757–1,895 字，其中三条是同段对话的重叠窗口
      // （`E:\Temp\ctx-shape.mjs`）。`contextText: "turn"` 把 content 还原成本轮正文，邻居仍由
      // 调用方按 `context` 参数另取（`memory_search` 的邻居行本来就带箭头打印、且会跳过已印过的条目）。
      // 默认 `"blob"` = 旧行为逐位不变：它直接改重排模型的输入文本，读数未量之前不许换默认值。
      // 默认 `"turn"`：它只改回执，不改任何一次打分（读数见下），所以可以当产品默认值用。
      // 隔离阀 `MEOW_CONTEXT_TEXT=blob` 留给「要拿旧回执逐字对照」的探针。
      const ctxText = opts.contextText === void 0
        ? (process.env.MEOW_CONTEXT_TEXT === "blob" ? "blob" : "turn")
        : opts.contextText;
      if (out.length > 0 && ctxText === "turn") {
        const ownOf = /* @__PURE__ */ new Map();
        for (let i = 0; i < docs.length; i += 1) {
          const d = docs[i];
          if (d !== null && d !== void 0 && d.id !== void 0) ownOf.set(String(d.id), d);
        }
        for (let i = 0; i < out.length; i += 1) {
          const d = ownOf.get(String(out[i].id));
          if (d === void 0 || d.content === void 0) continue;
          out[i] = { ...out[i], content: d.content, contextText: "turn" };
        }
      }
      // [macro-fusion 0.29.0 · K1] 片段打包的接入口：切完 k 才并块（并块会减少条数，绝不回填新东西），
      // 且放在 `contextText` 之后——块里每一轮先各自还原成本轮正文，再按对话顺序拼成一块。
      const packOn = opts.pack === true || (typeof opts.pack === "number" && Number.isFinite(opts.pack) && opts.pack > 0);
      if (packOn) return packHits(out, docs, { window: Number.isFinite(opts.contextWindow) ? opts.contextWindow : CONTEXT_WIN });
      return out;
    }
  }
  const now = opts.now === void 0 ? Date.now() : opts.now;
  // [macro-fusion 0.2.170] 疑问框架先剥再切：`什么时候` 切成 `什么/么时/时候`，其中 `么时` 这类跨界碎片
  // 没有意义却能靠「文档里正好写着这个词」赢分（见 stripQuestionFrame 上方读数）。
  const qStrip = opts.questionStrip === false ? { text: query, stripped: [] } : stripQuestionFrame(query);
  const q = tokenize(qStrip.text);
  if (docs.length === 0) return [];
  // [macro-fusion 0.2.122] 实体先验的输入（问句里没有专有名词时为空数组，后面整段跳过）
  const entToks = opts.entityPrior === false
    ? []
    : queryEntities(query).map((e) => tokenize(e)).filter((t) => t.length === 1).map((t) => t[0]);
  const n = docs.length;
  // [macro-fusion 0.2.147] 标识符原样匹配的输入（问句里没有标识符时 hayOf 为 null，后面整段跳过）
  const idents = opts.verbatim === false ? [] : identsOf(query);
  // [macro-fusion 0.6.4] 切不出词不等于库里没有：单字问句交给原文子串兜底（账在 `literalFallback` 上方）。
  if (q.length === 0 && idents.length === 0) return literalFallback(query, docs, opts);
  // [macro-fusion 0.2.153] 切词与建表挪进索引：这部分跟「问什么」无关，只跟「库里有什么」有关。
  const index = searchIndexOf(docs, opts);
  // [macro-fusion 0.6.11] 原样匹配的 haystack 也走索引（懒建 + 随索引重建），这里只领一个访问器：
  // 老实现是 `docs.map((d) => textOf(d).toLowerCase())`——每问一次拼一遍整库，占热检索的四成。
  const { hayOf, rawVerbatim, subjRatio } = verbatimInputs(query, docs, opts, null, index.hayAt, idents);
  const verbOn = hayOf !== null;
  const { docToks, tokLen, avgdl, bodyLen, avgBody, df, tf, kwToks, kwTfW, titleSets, kwSets, postings, coocSyn, coocForms } = index;
  // [macro-fusion 0.6.37 · P1] 术语对照桥：桥表进扩词，权重表进打分。问句自己在问「这词等于什么」
  // 时整张权重表作废——那种问法下对照条目就是标准答案，压它等于答错。
  const lookupSyn = index.lookupSyn ?? null;
  const charBridge = opts.synBridge === false || (Number.isFinite(opts.synW) && opts.synW <= 0)
    ? null
    : index.charBridge ?? null;
  const lookupPenOn = index.lookupPen != null && !LOOKUP_ASK_RE.test(String(query));
  const lookupPen = lookupPenOn ? index.lookupPen : null;
  const FIELD_TITLE_W = 0.6;
  const FIELD_KW_W = Number.isFinite(opts.fieldKwW) ? opts.fieldKwW : FIELD_KW_W_DEF;
  // [macro-fusion 0.6.29] 打分内层每条 posting 都要按字段标志位把权重加成重算一遍（两次位与 + 两次加法）。
  // 标志位只有四种组合，四个结果先算好，内层改成一次数组读；加法顺序仍是「`1 + T` 再 `+ K`」，
  // 所以 `idf0 * fw * (...)` 的浮点结果逐位不变。
  const FIELD_W_TAB = [1, 1 + FIELD_TITLE_W, 1 + FIELD_KW_W, 1 + FIELD_TITLE_W + FIELD_KW_W];
  const COORD_W = Number.isFinite(opts.coordW) ? opts.coordW : COORD_W_DEF;
  const COORD_POW = Number.isFinite(opts.coordPow) && opts.coordPow > 0 ? opts.coordPow : COORD_POW_DEF;
  // [macro-fusion 0.6.28] 默认幂是 1，而 `Math.pow(x, 1)` 与 `x` 逐位相同（含 NaN / ±0 / ±Infinity），
  // 却要付一次通用幂运算：热查里这一句在候选循环里每条一次，实测 263.3ms / 5.3%。
  // 幂仍是可配的（`opts.coordPow`），只在它正好等于 1 时走恒等快路，其余一律照原样求幂。
  const COORD_POW_ONE = COORD_POW === 1;
  const k1 = 1.5;
  const b = 0.75;
  // 实体先验要逐条查「这条描述里有没有那个专名」——集合建在索引建立时最省，
  // 但 entToks 是问句决定的，只能每条两个词的量，留在 search 里。
  const entSets = entToks.length > 0 ? docToks.map((toks) => new Set(toks)) : null;
  const ENT_W = 0.8;
  // [macro-fusion 0.6.14] 一次 `df.get` 只管一个词（原来同一行里取两遍）。
  const idfGlobal = (t) => {
    const d0 = df.get(t) ?? 0;
    return Math.log(1 + (n - d0 + 0.5) / (d0 + 0.5));
  };
  // [macro-fusion 0.6.0 · P1] 第一遍用全库 idf；自适应开且 λ>0 时会被换成双尺度版，然后整个候选集重扫一遍。
  let idfOf = idfGlobal;
  // [macro-fusion 0.6.14] idf 只跟「这一趟用哪把尺子 + 词」有关，跟是哪条文档无关——可一问记一次。
  //
  // 症状（cpu-prof，10,000 条 / 300 问，MODE=search，总采样 5,671.8ms）：`scanDoc` 自证 17.8%，
  // `search` 自证 45.8%——两块里都有同一件事：每条候选对每个问句词重算一次 `Math.log`。
  // 覆盖度那圈 `for (const term of qKept) if (tf[di].has(term)) cover += idfOf(term);`、
  // 打分那圈 `const idf = idfOf(term);`、同义词那圈 `idfOf(a) * sat(f)`，全是「每条文档 × 每个词」。
  // 一个 5 词问句撞上 2,000 条候选 = 一万次 `Math.log`，而真正不同的词只有 5 个。
  //
  // 处方：加一层按词记忆化。值逐位相同（同一个 `Math.log` 的同一个入参，拿到的就是同一个双精度数），
  // 所以这不是「近似」，是纯省算。唯一要守的纪律：`idfOf` 被换掉时必须清缓存——自适应第二遍
  // （下面 `idfOf = (t) => …双尺度…`）换了尺子，老值一个都不许留。见 `idfCache = new Map();`。
  let idfCache = new Map();
  const idfAt = (t) => {
    const v = idfCache.get(t);
    if (v !== void 0) return v;
    const w = idfOf(t);
    idfCache.set(t, w);
    return w;
  };
  const qTerms = [...new Set(q)];
  // [macro-fusion 0.2.146] 噪声地板：剔掉的词既不进 BM25，也不进覆盖度分母——
  // 只剔分子不剔分母等于「问句更难满足」，会把真正相关的条目一起裁掉。
  const noiseDropped = opts.noiseFloor === false ? [] : noiseTermsOf(qTerms, df, n);
  // [macro-fusion 0.2.151] 虚词与噪声分开记账：噪声是「到处都是」，虚词是「哪都没有也不带信息」。
  const funcDropped = opts.funcFloor === false ? [] : funcTermsOf(qTerms);
  const stopOf = (t) => noiseDropped.includes(t) || funcDropped.includes(t);
  const stopAll = noiseDropped.length === 0 && funcDropped.length === 0;
  let qKept = stopAll ? qTerms : qTerms.filter((t) => !stopOf(t));
  let qLoop = stopAll ? q : q.filter((t) => !stopOf(t));
  if (qKept.length === 0) {
    qKept = qTerms;
    qLoop = q;
  }
  // [macro-fusion 0.6.2] 护栏②（「剔完一个词不剩就整段回退」）漏了同一件事的另一半：
  // **剔完还剩词，但剩的那些词库里一个都没有**（df=0）——那不是「宁可噪声」，是「必然空手」。
  // 读数（LoCoMo 10 段 / 1,531 问，`tools/bench-locomo.mjs`）：8 问回 0 条，全是这一支。
  // 例：`What Console does Nate own?` 切成 `consol`（库外，df=0）+ `nate`（629 条里 454 条有，
  // df 比 72% ≥ 一半）→ 噪声地板按设计剔掉 `nate`，留下 `consol`，于是候选择集里没有一条能命中。
  // 剔除「到处都是」的词本来是对的，错在**留下了一个不可能命中的词顶位**。
  // 处方：留下的词全都命中不了、而噪声地板确实剔过词时，把这些词「救回来」——它们是
  // df ≥ 一半的高频词，在本库里必然命中，救回来只会让回执从空变成「有」，不会开门给噪声。
  // 只救噪声地板剔的词（`noiseDropped`），不救虚词地板剔的（`funcDropped` 是「哪都没有也不带信息」，
  // 救回来就是硬凑；两层都剔掉的词按虚词算——`zzzz 什么` 不许因为语料里满是「什么」就凑出回执）：
  // 这一条是 G8「没有的事就空手」逼出来的——第一版把「问句里所有库里存在的词」
  // 都救回来，14 条无关问句里 `光合作用的暗反应发生在哪里`、`上一届世界杯冠军是谁` 立刻被
  // `合作/作用/反应`、`冠军/世界` 凑出回执（空手 10/14 → 8/14，G8 红）。救噪声词两件都满足：
  // 修掉「有却说没有」，且无关问句照旧空手（读数见 `docs/INTERNAL.md` 9.201，判据 `probe-empty` E1/E7）。
  const rescued = noiseDropped.filter((t) => !funcDropped.includes(t) && (df.get(t) ?? 0) > 0);
  if (rescued.length > 0 && !qKept.some((t) => (df.get(t) ?? 0) > 0)) {
    qKept = rescued;
    qLoop = q.filter((t) => rescued.includes(t));
  }
  let qIdfSum = opts.coord === false ? 0 : qKept.reduce((s2, t) => s2 + idfAt(t), 0) || 1;
  // [macro-fusion 0.6.15] 覆盖度与打分不再「每条 × 每个问句词」去 Map 里问一遍、也不每格再算一次 idf。
  // 两个问句数组一趟开头各记一次 idf（同一趟里 idf 只由词的 df 决定，是常量），覆盖度改成顺着倒排
  // 往回加：工作量从「候选数 × 问句词数」降到「这些词的出现次数之和」，加法的顺序仍是 qKept 原序，
  // 每条的浮点和逐位不变。倒排缺席（opts.inverted===false）时退回原来的逐条查表。
  let qKeptIdf = new Float64Array(qKept.length);
  let qLoopIdf = new Float64Array(qLoop.length);
  const refreshQidf = () => {
    for (let qi = 0; qi < qKept.length; qi++) qKeptIdf[qi] = idfAt(qKept[qi]);
    for (let qi = 0; qi < qLoop.length; qi++) qLoopIdf[qi] = idfAt(qLoop[qi]);
  };
  refreshQidf();
  // [macro-fusion 0.6.28] 这一问要用的临时缓冲（覆盖度账、raw、cover、位图、两条候选账）按长度复用。
  // 10,000 条时每问新开约 330KB（两张 Array + 四张 Float64Array/Uint8Array），2,600 问/秒就是 850MB/秒
  // 的分配与清零；复用的只是「谁持有这块内存」，每问进场照样清零，算出来的数一个不变。
  // 忙（重入）时一律退回新开——共享缓冲在嵌套调用里会互相踩。
  const scratch = hotScratchOf(docs.length);
  const coverAcc = postings === null ? null : scratch === null ? new Float64Array(docs.length) : scratch.coverAcc;
  const buildCoverAcc = () => {
    if (coverAcc === null) return;
    coverAcc.fill(0);
    for (let qi = 0; qi < qKept.length; qi++) {
      const p = postings.get(qKept[qi]);
      if (p === void 0) continue;
      const w = qKeptIdf[qi];
      const pd = p.d;
      for (let pi = 0; pi < pd.length; pi++) coverAcc[pd[pi]] += w;
    }
  };
  buildCoverAcc();
  // 同义扩词只扩问句：表里没有的词、库里 df=0 的词都不进（扩了也没人能命中，白算一遍）。
  // [macro-fusion 0.4.0 · P5] 第四参是索引随库自建出来的共现表——手工表管「人确定过的说法」，
  // 共现表管「库里自己长出来的说法」。opts.coocLearn === false 时 index.coocSyn 为 null，
  // 这里就干净地退回只有手工表的老行为。
  // [macro-fusion 0.5.0 · P1] 第五参是「碎片 → 整词」的桥：问句里的碎片先落回整词，再去查共现表。
  // 少了这一层，表里存的降糖药/二甲双胍与索引里的 降糖/糖药 根本碰不到一起。
  const synOf = opts.synBridge === false ? null : synExpandOf(qKept, df, n, coocSyn, opts.synFormBridge === true ? coocForms : null, lookupSyn);
  const synW = Number.isFinite(opts.synW) && opts.synW >= 0 ? opts.synW : SYN_W;
  // [macro-fusion 0.6.39 · P1] 声明对端的权重与字段标记，按问句算一次（热路只剩数组读）：
  // `br === 1` 表示这个候选词来自库里的 `A＝B` 声明对照（不是共现、不是手工表），它该与直接词平权、
  // 且命中标题/关键词时吃字段加成。关掉任一层：`synWLookup` 传 synW 即恢复旧权重，`bridgeField:false` 不吃加成。
  const synWLookup = Number.isFinite(opts.synWLookup) && opts.synWLookup >= 0 ? opts.synWLookup : SYN_W_LOOKUP_DEF;
  const bridgeField = opts.bridgeField === false ? false : BRIDGE_FIELD_DEF;
  // [macro-fusion 0.6.39 · P1] 分类要按**碎片**算：打分坐标系是两字碎片，`二甲双胍` 这个整词在 df 里
  // 根本不存在（索引只有 二甲/甲双/双胍），所以「对端是不是声明对照来的」只能拿对端词的碎片集去比。
  // 不这样拆，对照表在扩词侧一次也认不出来（第一版就是这样白改的：`differs` 恒 false）。
  const declFragOf = (decl) => {
    if (decl === void 0 || decl === null) return null;
    const out = [];
    for (let i = 0; i < decl.length; i++) {
      const b = decl[i];
      if (typeof b !== "string" || b.length === 0) continue;
      if (!out.includes(b)) out.push(b);
      const frs = tokenize(b);
      for (let k = 0; k < frs.length; k++) {
        const f = frs[k];
        if (f.length < 2 || f === b || out.includes(f)) continue;
        out.push(f);
      }
    }
    return out;
  };
  let synPlan = null;
  if (synOf !== null || charBridge !== null) {
    synPlan = [];
    let differs = false;
    if (synOf !== null) {
      for (const [t, alts] of synOf) {
        const decl = declFragOf(lookupSyn === null || lookupSyn === void 0 ? void 0 : lookupSyn.get(t));
        const row = new Array(alts.length);
        for (let ai = 0; ai < alts.length; ai++) {
          const a = alts[ai];
          const isDecl = decl !== null && decl.includes(a);
          const w = isDecl ? synWLookup : synW;
          const br = isDecl && bridgeField ? 1 : 0;
          if (isDecl) differs = true;
          row[ai] = { a, w, br };
        }
        synPlan.push(row);
      }
    }
    // [macro-fusion 0.6.39 · P4] 单字桥那一行：只给库里查不到的问句词（df 里没有）建，
    // 命中它只让条目「被看见」，所以只对直接分为 0 的条目生效（见下面两条打分路的 row.chr 判据）。
    const charBW = Number.isFinite(opts.charBridgeW) && opts.charBridgeW >= 0 ? opts.charBridgeW : CHAR_BRIDGE_W_DEF;
    let charAnchorOk = false;
    if (charBridge !== null && charBW > 0 && qKept.length > 0) {
      let inv = 0;
      for (let qi = 0; qi < qKept.length; qi++) if (df.get(qKept[qi]) !== undefined) inv += 1;
      charAnchorOk = qKept.length < CHAR_BRIDGE_ANCHOR_MIN_TOK || inv >= qKept.length * CHAR_BRIDGE_ANCHOR_RATIO;
    }
    if (charBridge !== null && charBW > 0 && charAnchorOk) {
      for (let qi = 0; qi < qKept.length; qi++) {
        const t = qKept[qi];
        if (df.get(t) !== void 0) continue;
        const row = [];
        const list2 = charBridge.get(t[t.length - 1]);
        if (list2 !== void 0 && list2 !== null) {
          for (let li = 0; li < list2.length; li++) {
            const a = list2[li];
            let dup = false;
            for (let ri2 = 0; ri2 < row.length; ri2++) if (row[ri2].a === a) { dup = true; break; }
            if (!dup) row.push({ a, w: charBW, br: 0 });
          }
        }
        if (row.length > 0) { row.chr = 1; synPlan.push(row); differs = true; }
      }
    }
    // 一问里没有任何声明对端命中可能时，走老路（逐位与 0.6.38 相同的那个分支）。
    if (!differs) synPlan = null;
  }
  // [macro-fusion 0.6.39 · P2] 有歧义的类名：问句里的词在库里声明着对端（`降糖药＝二甲双胍`）时，
  // 「字面对上这个词」不再等于「这条答得上」——`降糖药调整原则` 就是这样用标题里的类名压住
  // `二甲双胍起始` 的。直接命中按 `DECL_DIRECT_W` 打折，让「对端命中标题/关键词」有机会赢。
  const declDirectW = Number.isFinite(opts.declDirectW) && opts.declDirectW >= 0 && opts.declDirectW <= 1 ? opts.declDirectW : DECL_DIRECT_W_DEF;
  let qLoopDeclW = null;
  if (declDirectW < 1 && lookupSyn !== null) {
    let any = false;
    const tmp = new Float64Array(qLoop.length).fill(1);
    for (let qi = 0; qi < qLoop.length; qi++) {
      const d = lookupSyn.get(qLoop[qi]);
      if (d !== void 0 && d !== null && d.length > 0) { tmp[qi] = declDirectW; any = true; }
    }
    if (any) qLoopDeclW = tmp;
  }
  // [macro-fusion 0.2.153] 打分只碰「问句里那几个词真的出现过」的条目。
  const coverLenRelief = Number.isFinite(opts.coverLenRelief) ? Math.min(1, Math.max(0, opts.coverLenRelief)) : COVER_LEN_RELIEF;
  // 倒排缺席（opts.inverted===false）或问句里有标识符（要逐条比原文）时退回全库扫描。
  const scanDoc = (di) => {
    let s = 0;
    // [macro-fusion 0.6.14] 每条的这几样在下面每一圈里都被重新取一遍：`tf[di]` 是数组索引 +
    // Map 载荷，`titleSets[di]`/`kwSets[di]` 同理。提到函数开头取一次——值逐位不变，只是少几万次属性访问。
    const tfi = tf[di];
    const titleSet = titleSets === null ? null : titleSets[di];
    const kwSet = kwSets === null ? null : kwSets[di];
    const len = opts.lengthOnBody === false ? docToks[di].length : bodyLen[di];
    const dl = opts.lengthOnBody === false ? avgdl : avgBody;
    // [macro-fusion 0.2.179] 覆盖度先算一步：它决定长度惩罚该不该打折（见 COVER_LEN_RELIEF）。
    let cvr = 0;
    if (qIdfSum > 0) {
      // [macro-fusion 0.6.15] 覆盖度走倒排账（coverAcc 已按 qKept 原序加好），没有倒排时退回逐条查表。
      if (coverAcc !== null) {
        coverOf[di] = Math.min(1, coverAcc[di] / qIdfSum);
      } else {
        let cover = 0;
        for (let qi = 0; qi < qKept.length; qi++) if (tfi.has(qKept[qi])) cover += qKeptIdf[qi];
        coverOf[di] = Math.min(1, cover / qIdfSum);
      }
      cvr = COORD_POW_ONE ? coverOf[di] : Math.pow(coverOf[di], COORD_POW);
    }
    const bEff = b * (1 - coverLenRelief * cvr);
    for (let qi = 0; qi < qLoop.length; qi++) {
      const term = qLoop[qi];
      const f = tfi.get(term);
      if (!f) continue;
      const idf = qLoopIdf[qi];
      let fw = 1;
      if (titleSet !== null && titleSet.has(term)) fw += FIELD_TITLE_W;
      if (kwSet !== null && kwSet.has(term)) fw += FIELD_KW_W;
      // [macro-fusion 0.6.39 · P2] 歧义类名打折（`qLoopDeclW` 为 null 时这一项不存在，逐位与旧版相同）。
      if (qLoopDeclW !== null) fw *= qLoopDeclW[qi];
      s += idf * fw * (f * (k1 + 1) / (f + k1 * (1 - bEff + bEff * len / dl)));
    }
    // 同义词只走一条窄通道：每个原始词最多取「最好的那个同义词」的一份分，不叠乘、不进覆盖度。
    const sDirect = s;
    if (synOf !== null || synPlan !== null) {
      const sat = (f) => f * (k1 + 1) / (f + k1 * (1 - bEff + bEff * len / dl));
      if (synPlan === null) {
        for (const alts of synOf.values()) {
          let best = 0;
          for (const a of alts) {
            const f = tfi.get(a);
            if (!f) continue;
            const v = idfAt(a) * sat(f);
            if (v > best) best = v;
          }
          s += synW * best;
        }
      } else {
        // [macro-fusion 0.6.39 · P1] 声明对端按自己的权重与字段加成算（见 SYN_W_LOOKUP_DEF 的账）。
        // 权重相同、`br === 0` 的对端走的是与旧写法同序同值的乘法（`base * synW`），逐位不漂。
        // [macro-fusion 0.6.39 · P3] 字段加成不给对照型条目：它把 `A＝B` 两侧的词都收着，
        // 一加成就是「最像答案」的那条，可它恰恰是「术语表」不是答案（法律域 `房东押金不退怎么办`
        // 被它抢走第一就是这么来的）。权重照给，加成关掉，再由 `lookupPen` 打回原形。
        const declDocOff = lookupPen !== null && lookupPen[di] < 1;
        for (let ri = 0; ri < synPlan.length; ri++) {
          const row = synPlan[ri];
          if (row.chr === 1 && sDirect !== 0) continue;
          let best = 0;
          let total = 0;
          for (let ai = 0; ai < row.length; ai++) {
            const it = row[ai];
            const f = tfi.get(it.a);
            if (!f) continue;
            const base = idfAt(it.a) * sat(f);
            let v = base * it.w;
            // 单字桥只认「落到标题/关键词上的词」：桥是按中心语素猜的，猜对了会落在
            // 这条记忆的字段里（施肥/氮肥）；猜错了只会撞上正文里的两字碎片（关的/也是），
            // 那是字面巧合，不作数。
            if (row.chr === 1 && !((titleSet !== null && titleSet.has(it.a)) || (kwSet !== null && kwSet.has(it.a)))) continue;
            if (it.br !== 0 && !declDocOff) {
              if (titleSet !== null && titleSet.has(it.a)) v *= 1 + FIELD_TITLE_W;
              if (kwSet !== null && kwSet.has(it.a)) v *= 1 + FIELD_KW_W;
            }
            if (v > best) best = v;
            total += v;
          }
          s += row.chr === 1 ? (total < best * CHAR_BRIDGE_SUM_CAP ? total : best * CHAR_BRIDGE_SUM_CAP) : best;
        }
      }
    }
    if (cvr > 0) s *= 1 - COORD_W + COORD_W * cvr;
    // [macro-fusion 0.6.37 · P1] 对照型条目降权：它的分来自「口语词它全都有」，不是「它答得上这一问」。
    if (lookupPen !== null) {
      const lp = lookupPen[di];
      if (lp < 1) s *= lp;
    }
    if (entSets) {
      let hit = 0;
      for (const t of entToks) if (entSets[di].has(t)) hit++;
      if (hit > 0) s *= 1 + ENT_W * (hit / entToks.length);
    }
    if (verbOn) {
      const vb = verbatimOf(idents, hayOf(di));
      if (vb.matched.length > 0) {
        rawVerbatim[di] = vb;
        const lead = String(docs[di].content ?? "").trimStart().toLowerCase();
        let sn = 0;
        for (const t of idents) if (lead.startsWith(t)) sn += 1;
        subjRatio[di] = idents.length === 0 ? 0 : Math.min(1, sn / idents.length);
      }
    }
    return s;
  
  };
  const raw = scratch === null ? new Array(docs.length).fill(0) : scratch.raw;
  const coverOf = scratch === null ? new Array(docs.length).fill(0) : scratch.cover;
  // [macro-fusion 0.6.18] 候选集不再用 Set：这一趟只是「把几个词的倒排下标并起来」，而 `Set.add`
  // 每条都要算一次哈希、找到桶、再在桶链上比一遍；后面还要 `for..of` 过迭代器协议。改成
  // **位图去重 + 按下标攒的候选表**：去重是一次字节读一次字节写，候选表给后面两趟当连续数组遍历。
  // 首见顺序就是 Set 的插入序，所以 `candArr` 的铺法完全不变（同一个 di 只进一次、进的位置一样），
  // 于是扫描顺序、浮点加法顺序、回执顺序全都逐位不变（`probe-cand.mjs` 对拍）。
  // 行级读数（cpu-prof positionTicks，10,000 条 / 300 问，1,808.2ms 总采样）：这个 IIFE 137.4ms/7.6%，
  // 是 0.6.17 之后热路第五名；同期 `scoreCandSet` 里的 `for (const di of candSet)` 也在付迭代器的钱。
  const candAt = postings === null || verbOn ? null : scratch === null ? new Uint8Array(docs.length) : scratch.candAt;
  // [macro-fusion 0.6.34] 候选表从 `[]` + push 换成定长 Int32Array + 计数：铺法与首见顺序一字不改，
  // 省掉的是每问 8,700 次 push 的容量增长与元素装箱（0.6.33 剖面里那行 146.2ms 的账）。
  const candBuf = candAt === null ? null : scratch === null ? new Int32Array(docs.length) : scratch.cand;
  let candN = 0;
  if (candBuf !== null) {
    for (const term of qLoop) {
      const p = postings.get(term);
      if (p === void 0) continue;
      const pd = p.d;
      for (let pi = 0; pi < pd.length; pi++) {
        const di = pd[pi];
        if (candAt[di] === 0) { candAt[di] = 1; candBuf[candN++] = di; }
      }
    }
    if (synPlan !== null) {
      for (let ri2 = 0; ri2 < synPlan.length; ri2++) {
        const row2 = synPlan[ri2];
        for (let ai2 = 0; ai2 < row2.length; ai2++) {
          const p2 = postings.get(row2[ai2].a);
          if (p2 === void 0) continue;
          const pd2 = p2.d;
          for (let pi2 = 0; pi2 < pd2.length; pi2++) {
            const di2 = pd2[pi2];
            if (candAt[di2] === 0) { candAt[di2] = 1; candBuf[candN++] = di2; }
          }
        }
      }
    }
    if (synOf !== null) {
      for (const alts of synOf.values()) for (const a of alts) {
        const p = postings.get(a);
        if (p === void 0) continue;
        const pd = p.d;
        for (let pi = 0; pi < pd.length; pi++) {
          const di = pd[pi];
          if (candAt[di] === 0) { candAt[di] = 1; candBuf[candN++] = di; }
        }
      }
    }
  }
  // [macro-fusion 0.6.16] 打分改成「按词扫倒排」：一次问句的 BM25 只加在「这个词真出现过」的条上，
  // 每条拿到的加数顺序仍是 qLoop 原序，所以浮点和逐位不变。词频与字段权重在建索引时就记在条目里
  // （见 buildSearchIndex），这一趟不再有哈希查找；「这个词这条根本没有」的格子被整个省掉——
  // 0.6.15 之后 scanDoc 的头号热点正是这些空手查找（535.3ms / 300 问）。
  const kDen = candBuf === null ? null : scratch === null ? new Float64Array(docs.length) : scratch.kDen;
  const cvrOf = candBuf === null ? null : scratch === null ? new Float64Array(docs.length) : scratch.cvr;
  const scoreCandSet = () => {
    // 先把每条自己的常数算好（覆盖度、长度惩罚、协调项），再让每个词只碰它真出现过的条。
    // [macro-fusion 0.6.34] 原来这趟一边算常数一边把候选再抄一份进 `candArr`，收尾循环读那份副本；
    // 而副本的内容与顺序恒等于候选表本身（同一趟候选集、同一次扫描顺序），第二趟换尺子时两边一起重铺。
    // 抄这一份 = 每问一次 8,700 元素的数组增长 + 8,700 次 push，收尾循环直接读候选表就够。
    // [macro-fusion 0.6.29] 这三样跟「具体哪一条候选」无关，提在循环外：`opts.lengthOnBody` 一趟里是同一个值，
    // 用来选长度与均值的那两个三元分支、以及 `k1 + 1`，原来在候选循环里每条都要重算一遍（`k1 + 1` 在
    // posting 内层里每条还要再算一次）。值不变，只是不再重复求。
    const onBody = opts.lengthOnBody === false;
    const lenDl = onBody ? avgdl : avgBody;
    const k1p1 = k1 + 1;
    // [macro-fusion 0.6.34] 协调项的 `1 - COORD_W` 一趟里是同一个死数，原来每条候选算一次减法
    // （那一行 self 39.8ms）。提出来照旧写进同一条表达式，加法顺序不变、值逐位不变。
    const coordKeep = 1 - COORD_W;
    for (let ci = 0; ci < candN; ci++) {
      const di = candBuf[ci];
      let cvr = 0;
      if (qIdfSum > 0) {
        coverOf[di] = Math.min(1, coverAcc[di] / qIdfSum);
        cvr = COORD_POW_ONE ? coverOf[di] : Math.pow(coverOf[di], COORD_POW);
      }
      cvrOf[di] = cvr;
      const bEff = b * (1 - coverLenRelief * cvr);
      const len = onBody ? tokLen[di] : bodyLen[di];
      kDen[di] = k1 * (1 - bEff + bEff * len / lenDl);
    }
    for (let qi = 0; qi < qLoop.length; qi++) {
      const e = postings.get(qLoop[qi]);
      if (e === void 0) continue;
      const idf0 = qLoopIdf[qi];
      const pd = e.d;
      const pf = e.f;
      const pt = e.t;
      for (let pi = 0; pi < pd.length; pi++) {
        const di = pd[pi];
        const f = pf[pi];
        const fl = pt[pi];
        const fw = qLoopDeclW === null ? FIELD_W_TAB[fl & 3] : FIELD_W_TAB[fl & 3] * qLoopDeclW[qi];
        raw[di] += idf0 * fw * (f * k1p1 / (f + kDen[di]));
      }
    }
    for (let ci = 0; ci < candN; ci++) {
      const di = candBuf[ci];
      let s = raw[di];
      const cvr = cvrOf[di];
      if (synOf !== null || synPlan !== null) {
        const tfi = tf[di];
        const len = onBody ? tokLen[di] : bodyLen[di];
        const bEff = b * (1 - coverLenRelief * cvr);
        // [macro-fusion 0.6.29] 饱和分母只由这条候选自己决定，原来写成 `sat(f)` 闭包，每个替身词
        // 都要把长度归一那段从头算一遍（还带一次闭包调用）。
        const satDen = k1 * (1 - bEff + bEff * len / lenDl);
        const rawDirect = raw[di];
        if (synPlan === null) {
          for (const alts of synOf.values()) {
            let best = 0;
            for (const a of alts) {
              const f = tfi.get(a);
              if (!f) continue;
              const v = idfAt(a) * (f * k1p1 / (f + satDen));
              if (v > best) best = v;
            }
            s += synW * best;
          }
        } else {
          // [macro-fusion 0.6.39 · P1] 与 `scanDoc` 同一位置、同一算式（两条路对拍必须逐位一致）。
          const titleSet = titleSets === null ? null : titleSets[di];
          const kwSet = kwSets === null ? null : kwSets[di];
          // [macro-fusion 0.6.39 · P3] 对照型条目不吃字段加成（与 `scanDoc` 同一判据）。
          const declDocK = lookupPen !== null && lookupPen[di] < 1 ? 0 : 1;
          for (let ri = 0; ri < synPlan.length; ri++) {
            const row = synPlan[ri];
            if (row.chr === 1 && rawDirect !== 0) continue;
            let best = 0;
            let total = 0;
            for (let ai = 0; ai < row.length; ai++) {
              const it = row[ai];
              const f = tfi.get(it.a);
              if (!f) continue;
              let v = idfAt(it.a) * (f * k1p1 / (f + satDen)) * it.w;
              if (row.chr === 1 && !((titleSet !== null && titleSet.has(it.a)) || (kwSet !== null && kwSet.has(it.a)))) continue;
              if (it.br !== 0 && declDocK === 1) {
                if (titleSet !== null && titleSet.has(it.a)) v *= 1 + FIELD_TITLE_W;
                if (kwSet !== null && kwSet.has(it.a)) v *= 1 + FIELD_KW_W;
              }
              if (v > best) best = v;
              total += v;
            }
            s += row.chr === 1 ? (total < best * CHAR_BRIDGE_SUM_CAP ? total : best * CHAR_BRIDGE_SUM_CAP) : best;
          }
        }
      }
      if (cvr > 0) s *= coordKeep + COORD_W * cvr;
      // [macro-fusion 0.6.37 · P1] 与 `scanDoc` 同一位置、同一算式：两条路对拍必须逐位一致（probe-cand）。
      if (lookupPen !== null) {
        const lp = lookupPen[di];
        if (lp < 1) s *= lp;
      }
      if (entSets) {
        let hit = 0;
        const es = entSets[di];
        for (const t of entToks) if (es.has(t)) hit++;
        if (hit > 0) s *= 1 + ENT_W * (hit / entToks.length);
      }
      raw[di] = s;
    }
  };
  if (candBuf === null) {
    for (let di = 0; di < docs.length; di++) raw[di] = scanDoc(di);
  } else {
    scoreCandSet();
  }
  // [macro-fusion 0.6.0 · P1] 规模自适应 idf 的第二遍：先用全库 idf 排一遍（上面那次），
  // 再按「这一问自己的簇」重算 idf 重扫。小库（N<闸门）和关掉的路径连排序都不做，逐位保持原样。
  let adapt = null;
  if (opts.adaptiveIdf === true) {
    const gate = Number.isFinite(opts.idfScaleGate) && opts.idfScaleGate >= 0 ? opts.idfScaleGate : IDF_SCALE_GATE_DEF;
    if (n >= gate) {
      const order = [];
      for (let di = 0; di < docs.length; di++) if (raw[di] > 0) order.push(di);
      if (order.length >= 2) {
        // [macro-fusion 0.6.3] 原来并列按 `x - y`（语料下标）定序，等于「谁先进库谁说了算」：
        // 存储层换个顺序（更新改 rowid、VACUUM、分页）同一问句的簇就换了人，lam 与 top-M 跟着变。
        // 与 `bandize` 同一把梯子：更新得更晚的在前 → id 自然序。见 `tools/probe-determinism.mjs`。
        order.sort((x, y) => raw[y] - raw[x] || laterFirst(docs, x, y));
        const cl = idfClusterOf(qKept, tf, df, n, order, raw, opts);
        if (cl !== null) {
          const lam = adaptiveLamOf(raw[order[0]], raw[order[1]], opts);
          if (typeof process !== 'undefined' && process.env?.MEOW_IDF_DEBUG === '1') {
            try {
              console.error('[idf-debug] ' + JSON.stringify({ q: String(query), n, topM: Math.min(order.length, Number(opts.idfClusterTopM) || IDF_CLUSTER_TOP_M_DEF), cluster: cl.n, lam: Math.round(lam * 1e3) / 1e3, terms: cl.terms }));
            } catch {
              /* 诊断输出不许影响检索 */
            }
          }
          if (lam > 0) {
            const alpha = Number.isFinite(opts.idfAlpha) && opts.idfAlpha >= 0 ? opts.idfAlpha : IDF_ALPHA_DEF;
            // [macro-fusion 0.6.14] 换尺子先清账：上一趟记的是全库 idf，这一趟是双尺度 idf，值不同。
            idfCache = new Map();
            idfOf = (t) => {
              const g = idfGlobal(t);
              const pG = (df.get(t) ?? 0) / n;
              const p = (cl.df.get(t) ?? 0) + alpha * pG;
              const den = cl.n + alpha;
              const pr = den > 0 ? p / den : pG;
              if (!(pr > 1e-9)) return g;
              return (1 - lam) * g + lam * Math.log(1 + (1 - pr) / pr);
            };
            qIdfSum = opts.coord === false ? 0 : qKept.reduce((s2, t) => s2 + idfAt(t), 0) || 1;
            // [macro-fusion 0.6.15] 换完尺子，问句词的 idf 与覆盖度账都要按新尺子重记一遍。
            refreshQidf();
            buildCoverAcc();
            raw.fill(0);
            coverOf.fill(0);
            if (candBuf === null) {
              for (let di = 0; di < docs.length; di++) raw[di] = scanDoc(di);
            } else {
              scoreCandSet();
            }
            adapt = { lam, cluster: cl.n };
          }
        }
      }
    }
  }
  // [macro-fusion 0.2.148] 标识符补分挪到「加权之后」：补分以前进 raw，会被每条自己的
  // importance / 新鲜度 / 状态权重再乘一遍——于是一条 impW=1.75 的措辞命中能把「问的正是这条 id」
  // 压下去（实测问 0mwq5zzv：措辞那条 17.96，被指认那条只有 16.16）。指认是同义反复的最高形态，
  // 不该被别人的重要性稀释：先算完整分数，再按榜首的一个单位补上去（单位跟着榜走，不跟着词分走）。
  const identBandW = Number.isFinite(opts.identBandW) ? opts.identBandW : IDENT_BAND_W;
  const identSubjW = Number.isFinite(opts.identSubjW) ? opts.identSubjW : IDENT_SUBJ_W;
  const levelIntentW = Number.isFinite(opts.levelIntentW) ? opts.levelIntentW : LEVEL_INTENT_W;
  const lvRatio = Number.isFinite(opts.levelIntentRatio) ? opts.levelIntentRatio : LEVEL_INTENT_RATIO;
  const tipAssertW = Number.isFinite(opts.tipAssertW) ? opts.tipAssertW : TIP_ASSERT_W;
  // [macro-fusion 0.6.14] `explain` 关着的时候这份副本没人读——不问就别抄（10,000 条 × 每问一次）。
  const baseRaw = opts.explain === true ? raw.slice() : null;
  // [macro-fusion 0.6.14] `Math.max(...raw)` 把一万个数摊成实参再收回来，一圈循环就够（值逐位相同）。
  let maxRaw = 0;
  for (let di = 0; di < raw.length; di++) {
    const v = raw[di];
    if (!(v <= maxRaw)) maxRaw = v;
  }
  const hits = [];
  // [macro-fusion 0.6.14] 四个「先用后摘」的临时值以前挂在 hit 对象上，靠 `delete h._lv;` 收场。
  // `delete` 会把对象打进字典模式（V8 从此按哈希表存取），后面 bandize 每次读 `_raw` 都在付这笔账——
  // 行级读数（cpu-prof positionTicks，10,000 条 / 300 问，5,492ms 总采样）：`delete h._lv;` 一行
  // **791.5ms**，`delete h._vb;` + `delete h._sr;` 另 353ms，`delete h._tr;` 一起算进去接近两成。
  // 处方：这四样本来就不该出现在回执里，改成同下标平行数组（push 与 hits 同序，读它们的三个循环
  // 全在 bandize 之前跑，下标一直对得上），hit 对象上只留 `_raw` / `_subj` 这些真要参与定档的。
  const vbTmp = [];
  const srTmp = [];
  const lvTmp = [];
  const trTmp = [];
  // [macro-fusion 0.2.85] importance 以前只用来「豁免时间衰减」，从不进分数：一条 importance=4 的
  // 铁律和一条 importance=1 的随手记，只要 BM25 差一点点，顺序就由措辞决定而不是重要度决定
  // （实测：铁律 bm25=0.957 排在随手记 bm25=1.033 后面）。同一个引擎里 keywordHitScore 早就
  // 有 impW = 1 + (importance-1)*0.25——两个打分器口径不一致。这里对齐同一口径，并且只做加成、
  // 不做碾压：BM25 代表「说的是不是这件事」，重要度只该在同题竞争里把铁律抬上来，不该让一条
  // 沾边的 4 分压过高度相关的 1 分（0.15 级的加成永远翻不过 6 倍以上的 bm25 差）。
  const timeAnchor = timeAnchorOf(query, opts);
  const anchorToks = timeAnchor ? anchorListOf(query) : [];
  const anchorCoord = timeAnchor && ANCHOR_COORD_RE.test(String(query ?? ""));
  // [macro-fusion 0.49.5] 反向时间意图与「自带具体时刻」是两条不同的轴：前者关折扣并在同档里
  // 奖励更早的条目，后者只免折。两者可以同时为真（「去年最早那版」），互不覆盖。
  const earlyQ = earlyAnchorOf(query, opts);
  const earlyAge = earlyQ ? earlyAgeFractions(docs) : null;
  // 时间状语里的标识符是坐标：不进 bandize 的 -1 特权档（_ident / _subj 两条通道都关）。
  const identHardOk = !(anchorCoord && opts.anchorIdentBand !== true);
  const anchorSel = timeAnchor ? (di) => {
    const hay = String(docs[di].title ?? "") + " " + String(docs[di].content ?? "") + " " + String(docs[di].project ?? "");
    return anchorToks.some((t) => hay.includes(t));
  } : null;
  // [macro-fusion 0.6.30] 原来的 `impOf(d)` 闭包（round + 两次 min/max + optional chaining）已摊平进
  // 扫描循环里那三行（`:4400` 起），这里不再留一份没人调的副本——留着的唯一作用就是让下一个人以为
  // 它还是一条「会被调用的口径」。口径只有一处：1 + (importance 夹在 1..4 - 1) * 0.25。
  const lvIntent = intentLevelsOf(query);
  // [macro-fusion 0.2.179] 「X 还能跑吗」和「X 为什么封存」问的是同一件事：X 现在还在不在。
  // 两句的答案都在现状仓，都不该让「该怎么做」那条规矩顶上来。
  // [macro-fusion 0.2.180] 与 intentLevelsOf 同一把尺子：带缘由词的归缘由，不归现状。
  const situationQ = LEVEL_INTENT_SITUATION.test(String(query ?? "")) && LEVEL_INTENT_TOPIC.test(String(query ?? "")) === false;
  const causeQ = (situationQ || (lvIntent !== null && lvIntent.has("topic"))) && opts.causeAware !== false;
  const causeRuleFold = Number.isFinite(opts.causeRuleFold) ? Math.min(1, Math.max(0, opts.causeRuleFold)) : CAUSE_RULE_FOLD;
  const situationRuleFold = Number.isFinite(opts.situationRuleFold) ? Math.min(1, Math.max(0, opts.situationRuleFold)) : SITUATION_RULE_FOLD;
  const ruleFoldOf = (di) => causeQ && String(docs[di].level ?? "") === "rules" ? (situationQ ? situationRuleFold : causeRuleFold) : 1;
  const tipOn = tipAssertOn(query) && opts.tipAssert !== false;
  const statusDig = statusDigestOf(docs, query, verbOn, opts);
  // [macro-fusion 0.6.17] 瘦对象 + 事后水化。扫描期每条候选都建一个十四字段的 hit 对象（还带四个
  // 条件展开 spread），可 bandize / trimByBand 最后只留前 k 条——行级读数（cpu-prof positionTicks，
  // 10,000 条 / 300 问，3,295.9ms 总采样）：这条字面量连同 spread 合计 **约 1.07s**，占 search 自证的
  // 三分之二，而真正进回执的只有 k 条。定档只吃 `_subj` / `_raw` / `cover` / `score` / `id` /
  // `updated_at`（并列时比更新时间和 id 字典序），所以扫描期只铺这六样加一个下标 `_di`，
  // 截断之后再按原来字面量的键序把入选条水化回来（`matHitOf`）。
  // `explain` 与 `keepBand` 两条路照旧走完整字面量：前者要在对象上就地打补丁（identBonus /
  // subjBonus / levelIntent / tipAssert / statusDigest），后者要把 `_band` 留给 searchHybrid 融合，
  // 都不适合水化。三条路的输出逐字节相同（`probe-hydrate.mjs` 对拍）。
  const leanHit = opts.explain !== true && opts.keepBand !== true;
  const matHitOf = (h, di) => {
    const dOf = docs[di];
    const anchored = anchorSel === null ? false : anchorSel(di);
    const srOf = subjRatio === void 0 ? 0 : subjRatio[di];
    return {
      _subj: subjRatio === void 0 || opts.identSubjBand === false || !identHardOk ? 0 : srOf >= 0.5 ? 1 : 0,
      cover: Math.round(coverOf[di] * 1e3) / 1e3,
      ...(anchored ? { anchored: true } : {}),
      id: dOf.id,
      level: dOf.level,
      title: dOf.title,
      content: dOf.content,
      importance: dOf.importance,
      updated_at: dOf.updated_at,
      ...dOf.keywords === void 0 ? {} : { keywords: dOf.keywords },
      ...dOf.project === void 0 ? {} : { project: dOf.project },
      ...dOf.created_at === void 0 ? {} : { created_at: dOf.created_at },
      ...dOf.status === void 0 ? {} : { status: dOf.status },
      ...dOf.source_session === void 0 ? {} : { source_session: dOf.source_session },
      // 分数取瘦对象上那份：它已经被标识符补分、层级意图、断言密度、现状仓改过，重算会把补分丢掉。
      score: h.score,
      // [macro-memory 0.9.2 · W1] 档位跟着水化走。`matHitOf` 是「整条重铺」，不补这一句，
      // 瘦对象上算好的 `_bandOut` 就在这一步被扔掉（实测：keepBand 真、explain 假时，
      // 回执上 `_bandOut` 恰好在 k 条上全缺）。两处 `_bandOut` 的写法必须同步，
      // 由 `tools/probe-band.mjs` 的 B2 钉住。
      ...h._bandOut === void 0 ? {} : { _bandOut: h._bandOut }
    };
  };
  // [macro-fusion 0.6.29] 下面两条 `_subj` / `_raw` 式子里的 `opts.identSubjBand === false` / `opts.identBand === false`
  // / `opts.levelIntent !== false` 一条候选读一遍就够：它们跟候选无关，提到循环外。逻辑等价——
  // `vbOf === void 0` 仍排在 `!bandWOn` 前面短路（否则 `0 * Infinity` 会变 NaN），`_subj` / `_raw` 逐位不变。
  const subjZero = subjRatio === void 0 || opts.identSubjBand === false || !identHardOk;
  const bandWOn = opts.identBand !== false && identHardOk;
  const subjBandOn = opts.identSubjBand !== false && identHardOk;
  const lvOn = opts.levelIntent !== false;
  // [macro-fusion 0.6.31] 「够不够格不折时间」的阈值是 `IMP_BAND * maxRaw`，跟候选无关：
  // 老写法每条候选乘一次（`:4433` 那格），提到循环外只算一次，比较结果逐位相同。
  const impBandMax = IMP_BAND * maxRaw;
  // [macro-fusion 0.6.32] 只物化前 k 条。症状（0.6.31 剖面，10,000 条 / 3,000 问，5,826.4ms）：
  // 扫描期给约 2,850 条候选各建一个对象，之后五道工序全按 hits 条数走——定档 `setBandsByThreshold`
  // 810.2ms（13.9%）、桶表 `anchorChainOf` 207.1ms、定序 `bandize` 159.1ms，再加补分/层级/断言
  // 三趟回扫与截断后的水化；而 `trimByBand` 只取前 k 条，剩下 2,800+ 条从生到死没人读
  //（实测把命中数强制归零：一次问句 1.52ms → 1.00ms，省下的全在这些下游工序上，不在建对象本身）。
  // 处方：扫描期只把「定档与定序真正要的数」写进复用缓冲（下标、`_raw`、`score`、四个补分标记），
  // 补分、定档、选前 k 全在缓冲上做，只有入选的 k 条才铺成对象。口径逐条照抄老路：
  // 补分三趟的先后与单位、档号梯子（猜位 + 半区间二分 + 同分抄档）、定序四键
  //（档升 → 分数降 → 更新时间降 → id 字典序）。三把尺子逐位对拍。
  // 兜底：`explain` / `keepBand` / 重入（拿不到缓冲）/ `_raw` 有脏值，一律退回下面原封不动的老路。
  const hitBuf = leanHit ? hitBufOf(docs.length) : null;
  const fastOk = hitBuf !== null;
  const hdi = fastOk ? hitBuf.di : null;
  const hraw = fastOk ? hitBuf.raw : null;
  const hscore = fastOk ? hitBuf.score : null;
  const hsubj = fastOk ? hitBuf.subj : null;
  const hsr = fastOk ? hitBuf.sr : null;
  const hlv = fastOk ? hitBuf.lv : null;
  const htr = fastOk ? hitBuf.tr : null;
  const hvbr = fastOk ? hitBuf.vbR : null;
  const hvid = fastOk ? hitBuf.vbId : null;
  const hhasvb = fastOk ? hitBuf.hasVb : null;
  const hident = fastOk ? hitBuf.ident : null;
  const hdig = fastOk ? hitBuf.dig : null;
  const hband = fastOk ? hitBuf.band : null;
  let cnt = 0;
  for (let di = 0; di < docs.length; di++) {
    if (raw[di] <= 0 && rawVerbatim[di] === null && !(statusDig !== null && statusDig !== void 0 && statusDig.includes(di))) continue;
    // [macro-fusion 0.6.15] 这一条下面要读十来次同一条记录的字段：`docs[di]` 取一次，别每次重算下标。
    const dOf = docs[di];
    const lvHit = lvIntent !== null && lvIntent.has(String(dOf.level ?? "")) && raw[di] >= (lvRatio ?? 0.5) * maxRaw;
    let w = 1;
    // [macro-fusion 0.2.150] 近分带用同一个 85% 判据；衰减有下限，旧记忆不该被折成看不见。
    // [macro-fusion 0.2.179] 缘由问句不折：问的是当初为什么那样，旧是自然的（与时间锚同源）。
    const anchored = anchorSel === null ? false : anchorSel(di);
    // [macro-fusion 0.6.34] 两个条件换个次序：`raw[di] >= impBandMax` 只用一支数值数组，
    // `dOf.importance` 是散落对象上的一次访存（这条 112.6ms 的行里八成是它）。`&&` 两边都是纯判断，
    // 换序不改真值；越过 impBandMax 的那几条不必再去翻对象。
    if (earlyQ) {
      // 反向时间意图：旧条目不再被折；只有证据已经进同一档（raw ≥ 85% 榜首）时，
      // 年龄才参与排序，且最老也只多 25%。低证据的旧条目不许靠「旧」翻上来。
      w = earlyAge !== null && raw[di] >= impBandMax ? 1 + EARLY_AGE_BOOST * earlyAge[di] : 1;
    } else if (!anchored && !causeQ && now !== null && !(raw[di] >= impBandMax) && dOf.importance < 3) {
      // [macro-fusion 0.6.34] 这里每问要判一万条（3,000 问 = 三千万次），而 `recencyWeight` 只是
      // 一串阈值比较：调一次要付调用 + 栈帧的钱（剖面：调用那行 114.0ms、函数体里 `days` 那行 45.2ms）。
      // 摊平进循环，除式与比较顺序、九个返回常数一字不改，`Math.max` 的下限也照旧包在外面。
      // [macro-fusion 0.6.34] 梯子直接踩在**毫秒差**上：`ageDays < K`（K 为整数天）与 `ageMs < K*864e5`
      // 在整数毫秒时间戳下逐位等价——`K*864e5` 都是精确可表示的整数，`ageMs/864e5 < K` 只在「商被舍入到
      // 恰好 K、而真值略小于 K」这一条窄缝里会分叉，而那条缝宽约 1e-8 毫秒（相对 1e-16 个 ulp），整数
      // 毫秒的差值根本落不进去。省掉的是每问一万次除法（行级 114.8ms 那行里的一半）。
      const ageMs = now - (dOf.last_accessed_at ?? dOf.updated_at);
      w = Math.max(
        RECENCY_FLOOR,
        ageMs < 864e5 ? 1 : ageMs < 1728e5 ? 0.9 : ageMs < 3456e5 ? 0.8 : ageMs < 6048e5 ? 0.65
          : ageMs < 1296e6 ? 0.5 : ageMs < 2592e6 ? 0.35 : ageMs < 5184e6 ? 0.25 : ageMs < 15552e6 ? 0.15 : 0.08,
      );
    }
    // [macro-fusion 0.6.30] `impOf(dOf)` 是每条候选一次的小调用（闭包里做 optional chaining + round +
    // 两次 min/max）。`dOf` 在这里必然非空（上一行已经读过 `dOf.importance`），所以 `d?.importance` 与
    // `d.importance` 同值；把三步摊平进循环、顺序一格不改，`impW` 逐位不变。
    const impRaw = Math.round(Number(dOf.importance));
    const impW = 1 + ((Number.isFinite(impRaw) ? (impRaw < 1 ? 1 : impRaw > 4 ? 4 : impRaw) : 1) - 1) * 0.25;
    // [macro-fusion 0.6.34] 同一个理由：`statusWeight` 只是 `String(x ?? "active")` 加一次表读，
    // 摊平后值逐位不变（`?? 1` 的兜底也照旧）。
    const stW = anchored || earlyQ ? 1 : (STATUS_WEIGHT[String(dOf.status ?? "active")] ?? 1);
    // [macro-fusion 0.6.14] 这三样每条只算一次：`assertRatioOf` 原来在 `_tr` 与 `_raw` 里各算一遍，
    // `ruleFoldOf(di)` 原来在 `_raw`/`score`/`explain` 里各算一遍。算一次再引用，值逐位不变。
    const trOf = tipOn ? assertRatioOf(dOf.content) : 0;
    const foldOf = ruleFoldOf(di);
    const vbOf = rawVerbatim[di] === null ? void 0 : rawVerbatim[di];
    const srOf = subjRatio === void 0 ? 0 : subjRatio[di];
    if (fastOk) {
      // 同一批式子、同一顺序：`_raw` / `score` 与下面两条字面量逐位相同。
      const q = cnt++;
      hdi[q] = di;
      hraw[q] = raw[di] * (1 + (vbOf === void 0 || !bandWOn ? 0 : identBandW * vbOf.ratio) + (vbOf === void 0 || !subjBandOn ? 0 : identSubjW * srOf) + (lvHit && lvOn ? levelIntentW : 0) + (tipOn ? tipAssertW * trOf : 0)) * foldOf;
      hscore[q] = raw[di] * w * impW * stW * foldOf;
      hsubj[q] = subjZero ? 0 : srOf >= 0.5 ? 1 : 0;
      hsr[q] = srOf;
      hlv[q] = lvHit && lvOn ? 1 : 0;
      htr[q] = trOf;
      hident[q] = 0;
      hdig[q] = 0;
      if (vbOf === void 0) {
        hhasvb[q] = 0;
        hvbr[q] = 0;
        hvid[q] = 0;
      } else {
        hhasvb[q] = 1;
        hvbr[q] = vbOf.ratio;
        const idLow = String(dOf.id ?? "").toLowerCase();
        hvid[q] = vbOf.matched.some((t) => idLow.startsWith(t.replace(/\(局部\)$/, ""))) ? 1 : 0;
      }
      continue;
    }
    vbTmp.push(vbOf);
    srTmp.push(srOf);
    // [macro-fusion 0.6.30] 这句里的 `opts.levelIntent !== false` 每候选读一次属性表（行级 166.7ms，
    // 六成花在这次读上）；同一个判据已经在循环外算成 `lvOn`，这里直接引它，布尔值逐位相同。
    lvTmp.push(lvHit && lvOn ? 1 : 0);
    trTmp.push(trOf);
    if (leanHit) {
      hits.push({
        _subj: subjZero ? 0 : srOf >= 0.5 ? 1 : 0,
        _raw: raw[di] * (1 + (vbOf === void 0 || !bandWOn ? 0 : identBandW * vbOf.ratio) + (vbOf === void 0 || !subjBandOn ? 0 : identSubjW * srOf) + (lvHit && lvOn ? levelIntentW : 0) + (tipOn ? tipAssertW * trOf : 0)) * foldOf,
        // [macro-fusion 0.6.29] 瘦对象上不再算 `cover`：这条路上（`explain` / `keepBand` 都为假）截断之后
        // 会把入选的 k 条交给 `matHitOf` 整条重铺，`cover` 在那里按 `coverOf[di]` 现算；而扫描期到定档之间
        // 没有任何一处读它（`bandize` / `trimByBand` / 三处补分只读 `_raw` / `_subj` / `score` / `id`），
        // `keepBand` 那条早退走的是下面的完整字面量、不是这里。原来这一句每条候选都要
        // `Math.round(x * 1e3) / 1e3` 一次，实测 251.7ms / 3.7%。
        id: dOf.id,
        updated_at: dOf.updated_at,
        score: raw[di] * w * impW * stW * foldOf,
        _di: di
      });
    } else hits.push({
      _subj: subjZero ? 0 : srOf >= 0.5 ? 1 : 0,
      _raw: raw[di] * (1 + (vbOf === void 0 || !bandWOn ? 0 : identBandW * vbOf.ratio) + (vbOf === void 0 || !subjBandOn ? 0 : identSubjW * srOf) + (lvHit && lvOn ? levelIntentW : 0) + (tipOn ? tipAssertW * trOf : 0)) * foldOf,
      cover: Math.round(coverOf[di] * 1e3) / 1e3,
      ...(anchored ? { anchored: true } : {}),
      id: dOf.id,
      level: dOf.level,
      title: dOf.title,
      content: dOf.content,
      importance: dOf.importance,
      updated_at: dOf.updated_at,
      // [macro-fusion 0.2.120] 命中对象以前只回 id/level/title/content/importance/updated_at/score，
      // keywords / project / created_at 被静默吞掉。后果不是「少个字段」：调用方拿不到这条记忆
      // 属于哪一天、哪个项目，只能自己按 id 回查一遍（OmniMemEval 的日期丢失就是这样，
      // temporal 类准确率因此卡在 0.2181，回查修好后到 0.7227）。这里原样透传，不改排序、不改分数。
      ...dOf.keywords === void 0 ? {} : { keywords: dOf.keywords },
      ...dOf.project === void 0 ? {} : { project: dOf.project },
      ...dOf.created_at === void 0 ? {} : { created_at: dOf.created_at },
      // [macro-fusion 0.6.0 · P4] status 以前不透传：回执里分不出这条是 active / stale / archived，
      // 调用方得为了一个字符串再 memory_read 一次（多一次往返，也容易干脆不查）。
      // 与上面 0.2.120 那批字段同规矩：原样透传，不参与打分、不改排序。
      ...dOf.status === void 0 ? {} : { status: dOf.status },
      ...dOf.source_session === void 0 ? {} : { source_session: dOf.source_session },
      score: raw[di] * w * impW * stW * foldOf,
      ...opts.explain === true ? { explain: { bm25: Math.round(baseRaw[di] * 1e3) / 1e3, importance: dOf.importance, importanceWeight: Math.round(impW * 1e3) / 1e3, entities: entToks.length, recencyWeight: Math.round(w * 1e3) / 1e3, statusWeight: Math.round(stW * 1e3) / 1e3, cover: Math.round(coverOf[di] * 1e3) / 1e3, ...(adapt === null ? {} : { adaptiveIdf: { lam: Math.round(adapt.lam * 1e3) / 1e3, cluster: adapt.cluster } }), ...(qStrip.stripped.length === 0 ? {} : { stripped: qStrip.stripped.slice() }), ...(noiseDropped.length === 0 ? {} : { noiseDropped: noiseDropped.slice() }), ...(funcDropped.length === 0 ? {} : { funcDropped: funcDropped.slice() }), ...(vbOf === void 0 ? {} : { verbatim: vbOf.matched.slice() }), ...(timeAnchor ? { timeAnchor: true } : {}), ...(earlyQ ? { earlyAnchor: true } : {}), ...(anchored ? { anchorHit: true } : {}), score: Math.round(raw[di] * w * impW * stW * foldOf * 1e3) / 1e3 } } : {}
    });

  }
  // [macro-fusion 0.6.32] 快路：补分、定档、定序全在缓冲上做，只有前 k 条物化。
  // 下面 `if (!fastDone)` 里是原封不动的老路（`explain` / `keepBand` / 重入 / 脏值兜底走它）。
  let fastDone = false;
  if (fastOk) {
    let badRaw = false;
    for (let q = 0; q < cnt; q++) {
      const v = hraw[q];
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0) {
        badRaw = true;
        break;
      }
    }
    if (badRaw) {
      // 脏值兜底：把缓冲铺回对象，分数用 push 期那份，后面四步仍在对象上算——与老路逐位相同。
      for (let q = 0; q < cnt; q++) {
        const di = hdi[q];
        vbTmp.push(rawVerbatim[di] === null ? void 0 : rawVerbatim[di]);
        srTmp.push(hsr[q]);
        lvTmp.push(hlv[q]);
        trTmp.push(htr[q]);
        hits.push({
          _subj: hsubj[q],
          _raw: hraw[q],
          id: docs[di].id,
          updated_at: docs[di].updated_at,
          score: hscore[q],
          _di: di
        });
      }
    } else {
      // ① 指认 / 主语补分：单位是「榜首的实际分数」，不是词分。先取榜首，再逐条加。
      if (verbOn) {
        let topScore = 0;
        for (let q = 0; q < cnt; q++) if (hscore[q] > topScore) topScore = hscore[q];
        const unitScore = topScore > 0 ? topScore : 1;
        for (let q = 0; q < cnt; q++) {
          if (hhasvb[q] === 0) continue;
          const srHit = Number(hsr[q]) || 0;
          const add = unitScore * hvbr[q] * (hvid[q] === 1 ? IDENT_ID_W : IDENT_W) * (identHardOk ? 1 : 0);
          hscore[q] += add;
          if (hvid[q] === 1 && identHardOk) hident[q] = 1;
          if (srHit > 0 && identSubjW > 0 && opts.identSubj !== false) hscore[q] += unitScore * srHit * identSubjW;
        }
      }
      // ② 层级意图 / ③ 断言密度：都只改档内顺序，各一趟乘法（与老路同序）。
      if (levelIntentW > 0 && opts.levelIntent !== false) {
        for (let q = 0; q < cnt; q++) if (hlv[q] === 1) hscore[q] *= 1 + levelIntentW;
      }
      if (tipOn && opts.tipAssert !== false && tipAssertW > 0) {
        for (let q = 0; q < cnt; q++) {
          const tr = Number(htr[q]) || 0;
          if (tr <= 0) continue;
          hscore[q] *= 1 + tipAssertW * tr;
        }
      }
      // ④ 现状仓：分数跟榜首的实际分数走，只高一头 15%（`statusDigestOf` 已挡住点名标识符的问句）。
      if (statusDig !== null && statusDig !== void 0) {
        let topScore = 0;
        let topRaw = 0;
        const digIds = new Set(statusDig.map((di) => String(docs[di].id)));
        for (let q = 0; q < cnt; q++) {
          if (digIds.has(String(docs[hdi[q]].id))) continue;
          if (Number(hscore[q]) > topScore) topScore = Number(hscore[q]);
          if (Number(hraw[q]) > topRaw) topRaw = Number(hraw[q]);
        }
        for (let si = 0; si < statusDig.length; si++) {
          const di = statusDig[si];
          const digId = String(docs[di].id);
          const share = 1.15 - si * 0.03;
          const digScore = topScore > 0 ? topScore * share : share;
          const digRaw = topRaw > 0 ? topRaw * share : share;
          let found = -1;
          for (let q = 0; q < cnt; q++) if (String(docs[hdi[q]].id) === digId) { found = q; break; }
          if (found < 0) {
            const q = cnt++;
            hdi[q] = di;
            hraw[q] = digRaw;
            hscore[q] = digScore;
            hsubj[q] = 0;
            hsr[q] = 0;
            hlv[q] = 0;
            htr[q] = 0;
            hident[q] = 0;
            hhasvb[q] = 0;
            hvbr[q] = 0;
            hvid[q] = 0;
            hdig[q] = 1;
          } else {
            if (digRaw > Number(hraw[found])) hraw[found] = digRaw;
            if (digScore > Number(hscore[found])) hscore[found] = digScore;
          }
        }
      }
      // ⑤ 定档：与 `setBandsByThreshold` 同一把梯子——指认/主语不进阈值链、`bot`（band）从链尾倒着数。
      // 老实现 `total < 2` 直接返回、一条档都不写，这里照抄：`haveBands` 为假时物化对象上不挂 `_band`。
      const haveBands = cnt >= 2;
      if (haveBands) {
        let plain = 0;
        const vals = hitBuf.vals;
        for (let q = 0; q < cnt; q++) {
          if (hident[q] === 1 || hsubj[q] === 1) {
            hband[q] = -1;
            continue;
          }
          vals[plain++] = hraw[q];
        }
        if (plain > 0) {
          const anchors = anchorChainOf(vals, plain);
          const m = anchors.length;
          const a0v = anchors[0];
          const aLv = anchors[m - 1];
          // [macro-fusion 0.6.33] 猜位改看**对数刻度**：锚链是 `v < IMP_BAND * anchor` 压出来的，
          // 相邻锚点比值恒 ≥ 1/0.85 = 1.176（实测 1.25 起），也就是几何级数——按数值线性插值必然把
          // 八成条目猜偏（0.6.32 剖面里 `iterPerDoc 3.633`、猜位直接命中只有 0.5%）。
          // `rawkBucketOf` 是数值的高 16 位（符号 1 + 阶码 11 + 尾数 4），对非负数单调、分辨率 1/16 个
          // 八度（0.0625 < 0.32 个八度一个锚点）——正好当「以 2 为底的对数刻度尺」用，且一个浮点位运算就够。
          const g0 = rawkBucketOf(a0v);
          const gL = rawkBucketOf(aLv);
          const posScale = gL > g0 ? (m - 1) / (gL - g0) : 0;
          let lastV = -1;
          let lastBand = 0;
          for (let q = 0; q < cnt; q++) {
            if (hident[q] === 1 || hsubj[q] === 1) continue;
            const v = hraw[q];
            if (v === lastV) {
              hband[q] = lastBand;
              continue;
            }
            let lo;
            if (!(v > a0v)) lo = 0;
            else if (v > aLv) lo = m;
            else {
              let est = ((rawkBucketOf(v) - g0) * posScale) | 0;
              if (est > m - 1) est = m - 1;
              else if (est < 0) est = 0;
              let loI;
              let hiI;
              if (anchors[est] >= v) {
                loI = 0;
                hiI = est;
                // [macro-fusion 0.6.33] 猜位就是落点时直接收口：前一位严格小 ⇒ est 就是下界，
                // 不必再从 [0, est] 二分。判据与二分同一把梯子（`anchors[lo] >= v && (lo === 0 || anchors[lo-1] < v)`）。
                if (est === 0 || anchors[est - 1] < v) loI = est;
              } else {
                loI = est + 1;
                hiI = m - 1;
                // 同理：右边这一格就是落点时直接收口（`est + 1 <= m - 1` 由上面 `est <= m - 1` 保证）。
                if (anchors[loI] >= v) hiI = loI;
              }
              while (loI < hiI) {
                const mid = (loI + hiI) >> 1;
                if (anchors[mid] >= v) hiI = mid;
                else loI = mid + 1;
              }
              lo = loI;
            }
            lastV = v;
            lastBand = m - 1 - lo;
            hband[q] = lastBand;
          }
        } else {
          for (let q = 0; q < cnt; q++) hband[q] = -1;
        }
      }
      // ⑥ 选前 k：有界堆（与 `bandize` 同一套 siftUp / siftDown，比较器换成下标版）。
      // 比较器逐键照抄 `orderOf`：档升 → 分数降 → 更新时间降 → id 字典序。
      const want = Number.isFinite(k) && k > 0 ? Math.round(k) : cnt;
      const cmpQ = (x, y) => (hband[x] - hband[y]) || (hscore[y] - hscore[x]) ||
        (stampOf(docs[hdi[x]]) < stampOf(docs[hdi[y]]) ? 1 : stampOf(docs[hdi[x]]) > stampOf(docs[hdi[y]]) ? -1 : 0) ||
        cmpText(docs[hdi[x]].id, docs[hdi[y]].id);
      const heap = [];
      const swapQ = (i, j) => { const t = heap[i]; heap[i] = heap[j]; heap[j] = t; };
      const siftUpQ = (i) => {
        while (i > 0) {
          const p = (i - 1) >> 1;
          if (cmpQ(heap[i], heap[p]) <= 0) break;
          swapQ(i, p);
          i = p;
        }
      };
      const siftDownQ = (i) => {
        for (;;) {
          const l = i * 2 + 1;
          if (l >= heap.length) break;
          const r = l + 1;
          let m = i;
          if (cmpQ(heap[l], heap[m]) > 0) m = l;
          if (r < heap.length && cmpQ(heap[r], heap[m]) > 0) m = r;
          if (m === i) break;
          swapQ(i, m);
          i = m;
        }
      };
      for (let q = 0; q < cnt; q++) {
        if (heap.length < want) {
          heap.push(q);
          siftUpQ(heap.length - 1);
        } else if (want > 0 && cmpQ(q, heap[0]) < 0) {
          heap[0] = q;
          siftDownQ(0);
        }
      }
      heap.sort(cmpQ);
      // ⑦ 物化：只有这 k 条铺对象，键序与老路一致（`_band` 直接给，`trimByBand` 只读它）。
      for (let hi = 0; hi < heap.length; hi++) {
        const q = heap[hi];
        const di = hdi[q];
        if (hdig[q] === 1) {
          // 现状仓那几条老路是从 `docs[di]` 整条 spread 出来的（没有 `_di`：水化时跳过）。
          hits.push({ ...docs[di], _raw: hraw[q], cover: 0, score: hscore[q], ...haveBands ? { _band: hband[q], _bandOut: hband[q] } : {} });
        } else {
          hits.push({ _subj: hsubj[q], _raw: hraw[q], id: docs[di].id, updated_at: docs[di].updated_at, score: hscore[q], _di: di, ...haveBands ? { _band: hband[q], _bandOut: hband[q] } : {} });
        }
      }
      // [macro-memory 0.9.2 · W1] 快路要自己补一句 `_bandOut`：这条路并不调 `bandize`，
      // 档号是在上面“定档”一步直接算进 `hband[]` 缓冲的，物化时才挂上对象。不补这一句，
      // 快路上的 `_bandOut` 永远是 undefined——而且不会报错：回执层只是安静地不出档位。
      // 实测：`verify.mjs` 的 OR077 就是这样红的（瘦路回执与 explain 路逐字节不同）。
      fastDone = true;
    }
  }

  // [macro-fusion 0.6.32] 老路整段保留：`fastDone` 为真时上面四步已经在缓冲上做过，这里不再跑。
  if (!fastDone) {
  // [macro-fusion 0.2.148] 补分在这里落地：单位是「榜首的实际分数」，不是词分——所以一条
  // importance 更高的措辞命中不会再把它压下去；摘掉临时挂的原样证据，别让它漏进回执。
  if (verbOn) {
    let topScore = 0;
    for (const h of hits) if (h.score > topScore) topScore = h.score;
    const unitScore = topScore > 0 ? topScore : 1;
    for (let hi = 0; hi < hits.length; hi++) {
      const h = hits[hi];
      const vb = vbTmp[hi];
      const srHit = Number(srTmp[hi]) || 0;
      if (vb === void 0 || vb === null) continue;
      const idHit = vb.matched.some((t) => String(h.id ?? "").toLowerCase().startsWith(t.replace(/\(局部\)$/, "")));
      const add = unitScore * vb.ratio * (idHit ? IDENT_ID_W : IDENT_W) * (identHardOk ? 1 : 0);
      h.score += add;
      if (idHit && identHardOk) h._ident = true;
      if (h.explain !== void 0) h.explain.identBonus = Math.round(add * 1e3) / 1e3;
      // [macro-fusion 0.2.172] 主语位指认：这条记忆的主语就是问句点名的那样东西，
      // 比「正文里顺带提过」更该排前面。
      if (srHit > 0 && identSubjW > 0 && opts.identSubj !== false) {
        const addS = unitScore * srHit * identSubjW;
        h.score += addS;
        if (h.explain !== void 0) h.explain.subjBonus = Math.round(addS * 1e3) / 1e3;
      }
    }
  }
  // [macro-fusion 0.2.150] 分档排序：权重只能改判同档内的顺序，跨档不许越级。
  // [macro-fusion 0.2.173] 层级意图是软偏好，分两处落地：_raw 那一侧（hits.push 时算好）
  // 决定「够不够格进这一档」，score 这一侧决定「进了这一档排多前」。只做前者会像这版
  // 第一次那样——条目进了第一档却还是第二名，因为档内仍按没抬过的 score 排。
  for (let hi = 0; hi < hits.length; hi++) {
    if (lvTmp[hi] !== 1) continue;
    const h = hits[hi];
    if (levelIntentW > 0 && opts.levelIntent !== false) {
      h.score *= 1 + levelIntentW;
      if (h.explain !== void 0) h.explain.levelIntent = true;
    }
  }
  // [macro-fusion 0.2.174] 断言密度也分两处：_raw 那侧决定「够不够进这一档」，
  // score 这侧决定「进了这一档排多前」——只做前者，同档里它一动也动不了。
  for (let hi = 0; hi < hits.length; hi++) {
    const tr = Number(trTmp[hi]) || 0;
    if (tr <= 0 || !tipOn || opts.tipAssert === false) continue;
    if (tipAssertW > 0) {
      const h = hits[hi];
      h.score *= 1 + tipAssertW * tr;
      if (h.explain !== void 0) h.explain.tipAssert = true;
    }
  }
  // [macro-fusion 0.2.176] 现状仓落地：分数跟「榜首的实际分数」走（不跟词分走，它词分可能就是 0），
  // 只高一头 15%——够进第一档排前面，又不至于把「同一次提问里真正命中标识符」的那条埋掉
  //（那种问句在 statusDigestOf 里已经被 hasIdent 挡回去了，这里只是不越权）。
  if (statusDig !== null && statusDig !== void 0) {
    let topScore = 0;
    let topRaw = 0;
    const digIds = new Set(statusDig.map((di) => String(docs[di].id)));
    for (const h of hits) {
      if (digIds.has(String(h.id))) continue;
      if (Number(h.score) > topScore) topScore = Number(h.score);
      if (Number(h._raw) > topRaw) topRaw = Number(h._raw);
    }
    for (let si = 0; si < statusDig.length; si++) {
      const di = statusDig[si];
      const digId = String(docs[di].id);
      const share = 1.15 - si * 0.03;
      const digScore = topScore > 0 ? topScore * share : share;
      const digRaw = topRaw > 0 ? topRaw * share : share;
      const exist = hits.find((h) => String(h.id) === digId);
      if (exist === void 0) {
        const d = docs[di];
        hits.push({
          ...d,
          _raw: digRaw,
          cover: 0,
          score: digScore,
          ...opts.explain === true ? { explain: { bm25: 0, statusDigest: true, score: Math.round(digScore * 1e3) / 1e3 } } : {}
        });
      } else {
        if (digRaw > Number(exist._raw)) exist._raw = digRaw;
        if (digScore > Number(exist.score)) exist.score = digScore;
        if (exist.explain !== void 0) {
          exist.explain.statusDigest = true;
          if (typeof exist.explain.score === "number") exist.explain.score = Math.round(Number(exist.score) * 1e3) / 1e3;
        }
      }
    }
  }
  // [macro-fusion 0.6.12] 只排前 k：keepBand / trimByBand 都只读前 k 条。
  // [macro-memory 0.17.0 · W3] 档位露出面跟着 opts 走；**排序不受影响**（见 bandize 首段）。
  bandize(hits, '_raw', k, { expose: opts.expose !== false });
  }
  // [F36] 尾部先验（否定 / 答案形态 / 陈述句 / 相邻词组 / 顺序 / 枚举）只有「换位」一种权力，
  // 六道都长在下面那条正常出口上——而 keepBand 这条路在 bandize 之后直接 return，六道一条都不跑。
  // 量过，别顺手把它们搬进来：搬进来 LoCoMo 会掉（hit@1 0.4762 → 0.4742、hit@5 0.7420 → 0.7368、
  // MRR 0.5893 → 0.5863）——先验问的是「这条像不像答案」，对融合源这种宽召回池是错的口径，
  // 反而把好候选挤下去。所以这条路停在「先验之前」的词法榜；
  // probe-hydrate 的 H2/H2b 钉住这条分工（融合源 == 主路关先验，不是随机差）。
  // keepBand 只给 searchHybrid 用：融合要按 band 收口，就不能在这里先摘掉。
  if (opts.keepBand === true) {
    hitBufDone();
    hotScratchDone();
    return hits.slice(0, Number.isFinite(kAsk) && kAsk > 0 ? Math.round(kAsk) : hits.length);
  }
  // [F36] 试过把收口挪到先验之后（让先验拿到完整榜、`band_keep` 开关不动名次），读数会掉：
  // 本地题库 hit@1 1.0000 → 0.9697（F26 那道掉到第 2）、LoCoMo hit@5 0.7420 → 0.7387、
  // MRR 0.5893 → 0.5888。原因是先验里那几道看整张榜的量（答案形态的单位分、枚举的计数上限）
  // 是**按当前候选集**归一化的，池子变大反而把本地题库那道压下去。所以收口仍在先验之前：
  // 先按档位切尾巴，再在切后的榜上算先验——`probe-gold` G25 因此只钉「集合是档位序的前缀」，
  // 不承诺与全量榜逐位同序（那条更强的说法要拿分数换，量过了，不换）。
  // [macro-fusion 0.19.0 · F46] 收口前把「被指代的那个版本」在同档内提到前面（理由见 `versionTargetOf`
  // 上方那段）：只换位置、不动分数，加分与说明仍归收口后那一次 `versionRefPrior`。`band_keep:false`
  // 的调用方（`memory_search` 默认）也会因此把目标版本带进回执——它本来就该在。
  const wantVer = opts.versionRef === false ? null : versionTargetOf(docs, query);
  if (wantVer !== null && hits.length > 1) {
    const docOf = /* @__PURE__ */ new Map();
    for (const d of docs) if (d && d.id !== void 0) docOf.set(d.id, d);
    const isWanted = /* @__PURE__ */ new Set();
    for (const h of hits) if (versionHitOf(docOf.get(h.id) || h, wantVer.target)) isWanted.add(h);
    if (isWanted.size > 0 && isWanted.size < hits.length) {
      const bandKey = (h) => h._band === void 0 ? 0 : Number(h._band);
      const order = /* @__PURE__ */ new Map();
      hits.forEach((h, i) => order.set(h, i));
      hits.sort((a, b) => (bandKey(a) - bandKey(b)) ||
        (isWanted.has(b) ? 1 : 0) - (isWanted.has(a) ? 1 : 0) ||
        (Number(b.score ?? 0) - Number(a.score ?? 0)) || (order.get(a) - order.get(b)));
    }
  }
  const outHits = trimByBand(hits, k, opts);
  // [macro-fusion 0.6.17] 截断之后再把入选的 k 条水化：整条命中的键序与原来那条字面量一致，
  // 数组本身不动（`trimmed` / `rescueAdded` 挂在数组上的非枚举属性要留着）。
  if (leanHit) {
    for (let hi = 0; hi < outHits.length; hi++) {
      const h = outHits[hi];
      const di = h._di;
      if (di === void 0) continue;
      outHits[hi] = matHitOf(h, di);
    }
  }
  // 缓冲到此为止不再用（上面两次 `hotScratchDone()` 是本函数仅有的两个出口）。
  hitBufDone();
  hotScratchDone();
  // [macro-memory 0.17.0 · W3] 纯函数这一层也接同一道空手闸：`--guard=on/off` 的 LoCoMo 量化
  // 走的就是这条出口（bench 调 `Meow.search`，不进工具层）。判据共用 `emptyGuardFires`，
  // 所以「量化量到的」与「工具里跑到的」是同一份逻辑，不是两套。
  // 默认关（`opts.emptyGuard !== true` 时这一行恒空），关着时逐位等于老行为。
  if (emptyGuardFires(outHits, { on: opts.emptyGuard === true, floor: opts.emptyGuardFloor }).fires) outHits.length = 0;
  // [macro-memory 0.19.0 · W5 F4] 否定识别也走这条出口，理由与上面那道闸逐字相同：bench 量的是
  // `Meow.search`，不进工具层——判据共用 `applyNegationDamp`，量化到的就是工具里跑的那一份。
  // `--negation=off`（或 `opts.negation === false`）时逐位退回 0.18.0。
  // [F36] 下面六道先验一律走 `sortByBandThenNew`：排序的第一键是「免档特权」（band < 0），
  // 分数只在自己这一档里比。`probe-recall` R10 就是被旧写法按下去的——正文以版本号开头的条目
  // 拿到 -1 档（指认位），却被句中提名那条靠陈述+相邻先验加 8 分反超（12.551 vs 18.110）。
  if (applyNegationDamp(outHits, query, docs, { on: opts.negation !== false }) > 0) sortByBandThenNew(outHits);
  // [macro-fusion 0.19.0 · F23] 答案形态先验：问句要日期/时长/数/地点时，正文带那个形状的加分再排一次。
  // 位置在 `trimByBand` 之后——它只在前 k 条内部换位，不往回收里塞新条目（档位是证据强度，
  // 形态是「这条像不像答案」，两件事不该互相越权）。上下文打开时外层还会走一次深层池，那里是主战场。
  if (answerTypeBoost(outHits, query, Number.isFinite(opts.answerTypeW) ? opts.answerTypeW : ANSWER_TYPE_W) > 0) sortByBandThenNew(outHits);
  // [macro-fusion 0.19.0 · F25] 陈述句先验：同上，只在前 k 条内部换位。
  if (statementPrior(outHits, docs, query, opts) > 0) sortByBandThenNew(outHits);
  // [macro-fusion 0.19.0 · F26] 罕见词 + 相邻词组：同上，只在前 k 条内部换位。
  if (proximityPrior(outHits, docs, query, df, opts) > 0) sortByBandThenNew(outHits);
  // [macro-fusion 0.19.0 · F28] 纯函数路同一条顺序意图（上下文关掉时也测得到）。
  if (orderPrior(outHits, docs, query, opts) > 0) sortByBandThenNew(outHits);
  // [macro-fusion 0.19.0 · F30] 同上，纯函数路也加一层（只换位、不造条目）。
  if (enumPrior(outHits, docs, query, opts) > 0) sortByBandThenNew(outHits);
  // [macro-fusion 0.19.0 · F38] 相对时间窗口（纯函数路同一条）。
  if (relTimePrior(outHits, docs, query, opts) > 0) sortByBandThenNew(outHits);
  // [macro-fusion 0.19.0 · F40] 因果意图（纯函数路同一条）。
  if (causalPrior(outHits, docs, query, opts) > 0) sortByBandThenNew(outHits);
  // [macro-fusion 0.19.0 · F42] 版本指代（纯函数路同一条）。
  if (versionRefPrior(outHits, docs, query, opts) > 0) sortByBandThenNew(outHits);
  // [macro-fusion 0.20.0 · F55] 绝对日期锚（纯函数路同一条）。位置在第二跳钉榜首之前——
  // 它要能改榜首，钉住之后加的分就只影响榜内次序。
  if (dateAnchorPrior(outHits, docs, query, opts) > 0) sortByBandThenNew(outHits);
  // [macro-fusion 0.19.0 · F48] 第二跳共识（纯函数路同一条）：只给两跳都命中的条目加分、钉住榜首，
  // 第二跳独有的条目不进榜。内部已按档位排好序并钉过榜首，这里不再调排序。
  hopTwoPrior(outHits, docs, query, opts);
  // [rerank 0.21.0 · F56] 可选重排通道：分数由调用方注入（opts.rerankScores，或工具层问 provider 要），
  // 没注入时恒空转，逐位等于老行为。位置在最后一跳先验之后——它改的是「词法分 + CE 分」的合成键，
  // 必须让所有只动位置/加分的先验先落完，否则会被这一层按归一化分抹平。
  if (opts.rerankExtraHits !== void 0) appendRerankExtras(outHits, docs, opts);
  if (crossRerank(outHits, docs, query, opts) > 0) outHits.sort((a, b) => (b.score - a.score) || (stampOf(a) < stampOf(b) ? 1 : stampOf(a) > stampOf(b) ? -1 : 0) || cmpText(a.id, b.id));
  // [F46] 版本问句内部按 `VER_POOL` 取过池，出口切回调用方要的 k（别的问句两值相等，这里恒空转）。
  // `k <= 0` 与缺省同义（全量），别拿负数去改 length——那会抛 RangeError。
  if (Number.isFinite(kAsk) && kAsk > 0 && outHits.length > kAsk) outHits.length = Math.round(kAsk);
  return outHits;
}
// ═══════════════ [macro-fusion 0.5.0 · P1] 换场景检索：词形桥的第二遍 ═══════════════
// 问题不是「词库太死」，而是**两套词形不在一个坐标系**：共现表学的是 keywords 的原词
// （降糖药 / 二甲双胍 / 氮肥过量），索引与问句都被 tokenize 切成二元组（降糖/糖药、二甲/甲双/双胍、
// 氮肥/肥过/过量）。于是问「降糖药第一次吃多少量」时，表里明明有降糖药的邻居，查「降糖」却得到 (无)，
// 表再准也接不上——这就是「换个场景、换种叫法就查不到」的真正原因，不是词库小。
// 修法分两层：
//  ① 索引里多一张 碎片 → 整词 的桥（buildCoocForms），把两套词形接起来；
//  ② 但这条桥**不进常规打分**：宽池实测（106 条真库快照）常开会把两题换说法从第 1 挤到第 2
//    （1.000 → 0.857），因为它给两跳来的候选和真词一样的票。
// 所以桥只在这一层开，而且只「补位」不「翻盘」：第一遍照常听（老行为一字不改），听完再按桥听
// 第二遍，两遍用 RRF 并（第一遍权重 1、第二遍 FORM_MERGE_W）。第一遍排第一的仍是第一遍的答案，
// 桥捞回来的条目填进第 2、第 3 位——冷域实测 hit@3 0.40 → 0.80，hit@1 不动（0.10）。
// 桥接不上（问句里没有一个碎片能落回整词）就原样返回，不花第二遍的钱。
function searchAdaptive(query, docs, opts = {}) {
  const first = search(query, docs, opts);
  if (opts.formRescue === false || opts.synBridge === false || opts.coocForms === false) return first;
  if (first.length === 0) return first;
  let idx = null;
  try {
    idx = searchIndexOf(docs, opts);
  } catch {
    idx = null;
  }
  const forms = idx === null ? null : idx.coocForms;
  if (!(forms instanceof Map)) return first;
  // 桥得真接得上才值得再听一遍：问句里至少有一个碎片能落回某个整词（而且那个整词在表里）。
  // 接不上就原样返回——这一步是常数，不会因为多听一遍把内存检索拖慢。
  let bridged = false;
  for (const t of q0ToksOf(query)) {
    if (forms.has(t)) {
      bridged = true;
      break;
    }
  }
  if (!bridged) return first;
  // [macro-fusion 0.6.0 · P1] 第二遍（桥）不吃局部 idf：桥本来就只补第 2、第 3 位，
  // 给它双尺度 idf 会让「补位候选」按另一套稀有度重排，把补位的名额压掉。第一遍按簇算、第二遍按全库算。
  // 第二遍（词形桥）只吃全局 idf：实测双遍并不比单遍更好（换说法 hit@3 的微小差异只有 1 题，
  // 却把改动面翻倍），所以定稿为「只有第一遍按簇重排」。
  // [F48] 桥这一遍不跑第二跳：词形桥只「补位」，第二跳的收益已经在第一遍里拿过，再跑一遍等于
  // 为同一条问句花第三次全库检索，而两遍的榜首各自钉住还可能打架（`hop2:false`）。
  const alt = search(query, docs, { ...opts, synFormBridge: true, adaptiveIdf: false, hop2: false });
  if (alt.length === 0) return first;
  // 融合而不是替换：第一遍的排序是主（权重 1），第二遍按名次补位（权重 FORM_MERGE_W）。
  // 为什么不用「第二遍更确定就整份替换」：实测替换会把第一遍排第一的挤下去（财务「发票丢了
  // 还能报销吗」0 → 1），而两份名单里各占第一的条目会打平。RRF 只做「补位」，不做「翻盘」：
  // 第一遍的第 1 名仍然是第 1 名，除非第二遍把它排到很后面（此时它本来也没听懂）。
  const k = Number.isFinite(opts.k) && opts.k > 0 ? Math.round(opts.k) : first.length;
  const score = /* @__PURE__ */ new Map();
  const keep = /* @__PURE__ */ new Map();
  const w = Number.isFinite(opts.formMergeW) ? opts.formMergeW : FORM_MERGE_W;
  const add = (list, weight) => {
    for (let i = 0; i < list.length; i++) {
      const h = list[i];
      const id = String(h.id);
      const rr = weight / (FORM_RRF_K + i);
      score.set(id, (score.get(id) ?? 0) + rr);
      const prev = keep.get(id);
      if (prev === void 0 || weight >= 1) keep.set(id, h);
    }
  };
  add(first, 1);
  add(alt, w);
  // [macro-fusion 0.6.37 · P1] 降权必须在这层也认：RRF 只吃名次，而第二遍（碎片桥）会把对照型
  // 条目按碎片重新排到第一——只看名次，第一遍把它压下去的劣势就白压了（A4「两遍不许改判第一名」
  // 就是这么红的：园艺「阳台的花一直不开怎么办」一遍 yy07、两遍 yy12）。按同一张权重表再乘一次。
  const penById = LOOKUP_ASK_RE.test(String(query)) ? null : penMapOf(idx, docs);
  if (penById !== null) {
    for (const [id, v] of score) {
      const p = penById.get(id);
      if (p !== void 0) score.set(id, v * p);
    }
  }
  const ordered = [...keep.keys()].sort((a, b) => {
    const d = score.get(b) - score.get(a);
    if (Math.abs(d) > 1e-12) return d;
    const ra = Number(keep.get(a)._raw ?? keep.get(a).score) || 0;
    const rb = Number(keep.get(b)._raw ?? keep.get(b).score) || 0;
    return rb - ra;
  });
  // [macro-fusion 0.5.0 · P1] 「只补位」的硬边界：合并完如果**名次一个字都没变**，就把第一遍原样
  // 返回，连分数都不动。理由有两层：① 用户看得见的是分数，桥没改变结论时不该让数字漂
  // （probe-cost 的快照 C5 就是这么守的：只许变快，不许变答案）；② 顺序没变时合并纯属白算。
  const merged = ordered.slice(0, Number.isFinite(k) && k > 0 ? k : ordered.length).map((id) => keep.get(id));
  const sameOrder = merged.length === first.length && merged.every((h, i) => String(h.id) === String(first[i].id));
  if (sameOrder) return first;
  // [macro-fusion 0.6.37 · P1] 硬保首位：第二遍只许补位、不许翻盘。降权把第一遍的首名在 RRF 里
  // 分薄之后，第二名靠「名次和」翻过去是可能的（园艺「叶子发黄是不是缺肥」一遍 yy12、两遍 yy04）。
  // 「只补位」的字面语义就是「第一遍说了算的头名不许被桥换掉」——要换，得第一遍自己换。
  if (merged.length > 1 && String(merged[0].id) !== String(first[0].id)) {
    const at = merged.findIndex((h) => String(h.id) === String(first[0].id));
    if (at > 0) {
      const head = merged[at];
      for (let i = at; i > 0; i--) merged[i] = merged[i - 1];
      merged[0] = head;
    }
  }
  return merged;
}
// [macro-fusion 0.6.37 · P1] 融合阶段要按 id 查降权：一张「被降权的 id → 系数」的小表，
// 惰性建在索引对象上（索引与库同寿命，建一次就够；10,000 条也只在真有降权条目时才分配）。
function penMapOf(idx, docs) {
  if (idx === null || idx.lookupPen == null) return null;
  if (idx.__penById !== void 0) return idx.__penById;
  let map = null;
  const pen = idx.lookupPen;
  for (let i = 0; i < pen.length; i++) {
    if (pen[i] >= 1) continue;
    if (map === null) map = /* @__PURE__ */ new Map();
    map.set(String(docs[i]?.id), pen[i]);
  }
  idx.__penById = map;
  return map;
}
function q0ToksOf(query) {
  const out = [];
  for (const t of tokenize(String(query ?? ""))) if (t.length >= 2) out.push(t);
  return out;
}
function keywordHitScore(query, docs, opts = {}) {
  // [macro-fusion 0.6.7] 与 search 同口径：坏行先筛掉，别让一条 null 引到 `d.content` 上抛
  docs = liveDocs(docs);
  const k = opts.k ?? 2;
  const now = opts.now === void 0 ? Date.now() : opts.now;
  const keep = (ts) => ts.filter((t) => t.length >= 2);
  const q = keep(tokenize(query));
  if (docs.length === 0) return [];
  const timeAnchor = timeAnchorOf(query, opts);
  const anchorToks = timeAnchor ? anchorListOf(query) : [];
  const anchorCoord = timeAnchor && ANCHOR_COORD_RE.test(String(query ?? ""));
  // [macro-fusion 0.49.5] 与 search() 同一口径：注入路的候选少，但排序也不许两套。
  const earlyQ = earlyAnchorOf(query, opts);
  const earlyAge = earlyQ ? earlyAgeFractions(docs) : null;
  const identHardOk = !(anchorCoord && opts.anchorIdentBand !== true);
  const anchorSel = timeAnchor ? (di) => {
    const hay = String(docs[di].title ?? "") + " " + String(docs[di].content ?? "") + " " + String(docs[di].project ?? "");
    return anchorToks.some((t) => hay.includes(t));
  } : null;
  // [macro-fusion 0.2.151] 与 search() 同口径：虚词不进证据（两个打分器不许两套词表）
  const funcDropped = opts.funcFloor === false ? [] : funcTermsOf([...new Set(q)]);
  const qUse = funcDropped.length === 0 ? q : q.filter((t) => !funcDropped.includes(t));
  const qTf = /* @__PURE__ */ new Map();
  for (const t of qUse) qTf.set(t, (qTf.get(t) ?? 0) + 1);
  const n = docs.length;
  // [macro-fusion 0.2.147] 与 search() 同口径：标识符原样命中也在这里补分（两个打分器不许两套口径）
  const { idents, hayOf, rawVerbatim } = verbatimInputs(query, docs, opts, (d) => String(d.id ?? "") + " " + String(d.title ?? "") + " " + String(d.content ?? "") + " " + (Array.isArray(d.keywords) ? d.keywords.join(" ") : ""));
  // [macro-fusion 0.6.4] 单字问句在这里也照同一口径兜底：词法切不出 ≠ 关键词里没有。
  if (q.length === 0 && idents.length === 0) return literalFallback(query, docs, opts);
  const docToks = docs.map((d) => keep(tokenize([d.content, d.title ?? ""].join(" "))));
  const df = /* @__PURE__ */ new Map();
  const tf = [];
  for (const toks of docToks) {
    const m = /* @__PURE__ */ new Map();
    const seen = /* @__PURE__ */ new Set();
    for (const t of toks) {
      m.set(t, (m.get(t) ?? 0) + 1);
      if (!seen.has(t)) {
        seen.add(t);
        df.set(t, (df.get(t) ?? 0) + 1);
      }
    }
    tf.push(m);
  }
  const idf = (t) => Math.log(1 + (n - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5));
  const raw = docs.map((_, di) => {
    let s = 0;
    for (const [t, f] of qTf) {
      if (tf[di].has(t)) s += idf(t) * f;
    }
    if (hayOf !== null) {
      const vb = verbatimOf(idents, hayOf(di));
      if (vb.matched.length > 0) rawVerbatim[di] = vb;
    }
    return s;
  });
  // [macro-fusion 0.2.148] 补分挪到加权之后（同 search 口径：指认不该被重要性稀释）
  const maxRaw = Math.max(...raw);
  // [macro-fusion 0.6.31] 同 `search`：这条阈值与候选无关，提到循环外。
  const impBandMax = IMP_BAND * maxRaw;
  // [macro-fusion 0.6.60] 只给注入路算证据（`search` 不要这个字段，多塞一个键会改它的返回形状）。
  const evReq = opts.evidence === true;
  const out = [];
  for (let di = 0; di < docs.length; di++) {
    if (raw[di] <= 0 && rawVerbatim[di] === null) continue;
    const len = docToks[di].length;
    let overlap = 0;
    for (const t of qTf.keys()) if (tf[di].has(t)) overlap++;
    // 问句侧证据：命中了几条问句实词（n）、占全部实词的比例（cover）、其中最泛那条的库内占比（share）。
    // 标识符原样命中（`0mwv…`）没有词面可数，按「至少一条」记，免得被字面兜底的闸误伤。
    let evN = overlap;
    if (evN === 0 && rawVerbatim[di] !== null) evN = 1;
    let evShare = 1;
    if (overlap > 0) {
      evShare = 0;
      for (const t of qTf.keys()) {
        if (!tf[di].has(t)) continue;
        const s = (df.get(t) ?? 0) / n;
        if (s > evShare) evShare = s;
      }
    }
    const coverage = len > 0 ? overlap / len : 0;
    let w = 1;
    // [macro-fusion 0.2.150] 近分带用同一个 85% 判据；衰减有下限，旧记忆不该被折成看不见。
    const anchored = anchorSel === null ? false : anchorSel(di);
    if (earlyQ) {
      w = earlyAge !== null && raw[di] >= impBandMax ? 1 + EARLY_AGE_BOOST * earlyAge[di] : 1;
    } else if (!anchored && now !== null && docs[di].importance < 3 && !(raw[di] >= impBandMax)) {
      w = Math.max(RECENCY_FLOOR, recencyWeight(now - (docs[di].last_accessed_at ?? docs[di].updated_at)));
    }
    // [local-patch 2026-12-13 P28] 打分侧也夹 1–4：写入侧的夹只管新条目，历史库或导入文件里的
    // importance=99 仍会让这一条的权重变成 25.5（1 + 98×0.25），把整个榜压住。
    const impW = 1 + (Math.max(IMPORTANCE_MIN, Math.min(IMPORTANCE_MAX, Math.round(Number(docs[di].importance) || IMPORTANCE_MIN))) - 1) * 0.25;
    const stW = anchored || earlyQ ? 1 : statusWeight(docs[di].status);
    const titleHit = tokenize(docs[di].title ?? "").some((t) => qTf.has(t));
    out.push({
      _vb: rawVerbatim[di] === null ? void 0 : rawVerbatim[di],
      _raw: raw[di],
      id: docs[di].id,
      level: docs[di].level,
      title: docs[di].title,
      content: docs[di].content,
      importance: docs[di].importance,
      updated_at: docs[di].updated_at,
      score: raw[di] * coverage * w * impW * stW * (titleHit ? 1.2 : 1),
      // [macro-fusion 0.6.60] 内部字段，只有 opts.evidence 时留着（hitQuery 取走后删掉）。
      _ev: evReq ? { n: evN, cover: qTf.size > 0 ? evN / qTf.size : 0, share: evShare } : void 0
    });
  }
  // [macro-fusion 0.2.148] 与 search 同口径：单位取榜首实际分数，补完再排序。
  if (hayOf !== null) {
    let topScore = 0;
    for (const h of out) if (h.score > topScore) topScore = h.score;
    const unitScore = topScore > 0 ? topScore : 1;
    for (const h of out) {
      const vb = h._vb;
      delete h._vb;
      if (vb === void 0 || vb === null) continue;
      const idHit = vb.matched.some((t) => String(h.id ?? "").toLowerCase().startsWith(t.replace(/\(局部\)$/, "")));
      h.score += unitScore * vb.ratio * (idHit ? IDENT_ID_W : IDENT_W);
      if (idHit && identHardOk) h._ident = true;
    }
  }
  // [macro-fusion 0.2.150] 与 search 同口径：分档排序。
  // [macro-fusion 0.6.12] 只排前 k（下面只 slice(0, k)）。
  // [macro-memory 0.17.0 · W3] 露出面跟着 opts 走（这一路是注入，行文里叫「档位」的地方与检索同源）。
  bandize(out, '_raw', k, { expose: opts.expose !== false });
  for (const h of out) {
    delete h._raw;
    delete h._ident;
    // [macro-memory 0.9.2 · W1] 档号在这一层就已经算好了，但立刻被删——注入路的回执
    // 就没法告诉模型「这条是硬证据还是碰巧含字」。要留就不能只留在这里：调用方
    // （hitQueryOf）会把对象整个重铺成一个 8 字段的瘦对象，所以那边也要带一次。
    // [macro-memory 0.17.0 · W3] **这里不能跟开关走。** 第一版写成
    // `if (opts.expose !== false) h._bandOut = h._band;`，是「回滚开关只切读出侧」那条仓规的第二次翻车，
    // 而且比上次更隐蔽：`bandize` 已经把 `_bandOut` 写好了（那是**判据载体**，无条件写），
    // 这一行紧随其后把同一个值重写一遍——加个 `if` 不删除任何东西，只是**不重写**。
    // 于是风险不在「算不出档」，而在「下一个改这里的人以为它在把关」，顺手删掉就一起没了。
    // 一处判据两个写点、其中一个带开关，是这套代码里最不该有的形状：开关只该出现在
    // 「读出」的地方（回执序列化、render 头行），写点一个都不许有。
    h._bandOut = h._band;
    if (!evReq) delete h._ev;
  }
  return out.slice(0, k);
}
function tfVector(toks) {
  const m = /* @__PURE__ */ new Map();
  for (const t of toks) m.set(t, (m.get(t) ?? 0) + 1);
  return m;
}
function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (const v of a.values()) na += v * v;
  for (const v of b.values()) nb += v * v;
  if (na === 0 || nb === 0) return 0;
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  for (const [k, v] of small) {
    const w = big.get(k);
    if (w) dot += v * w;
  }
  return dot / Math.sqrt(na * nb);
}
// [macro-fusion 0.2.90] 「相似」在这个库里有两把尺子，以前只报了一把：
//   ① cosine（tf 向量余弦）——本函数一直用的排序尺子，对长文宽容（长文里嵌一句同文也能到 0.7），
//      回答的是「话题/用词重叠多少」，适合排序；
//   ② overlapOfSets（词集 Jaccard）——写侧 similarity() 用的去重尺子，逐字级严格，
//      回答的是「是不是同一句话」，memory_remember 的 80% 合并门槛量的就是它。
// 实测同一对内容，两把尺子能差出一个量级：长条目里嵌着一模一样的短句，cosine 0.715 / Jaccard 0.35；
// 近重复（改几个字）则 0.944 / 0.81。只报 cosine，读者会把「同话题」当成「同一句」，
// 也没法跟 memory_remember 回执里的「重复度 N%」对上号。所以两个都算、都报。
// 输入也必须同源：写侧合并判的是 similarity(r.content, content)——**纯正文**，不含标题和 keywords。
// 所以 repeat 也只比正文（cosine 照旧用 docText，关键词参与排序）；否则同一对内容写侧报 81%、读侧报 71%，
// 两个数对不上号，等于又造了一把新尺子。
function overlapOfSets(sa, sb) {
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter++;
  return inter / (sa.size + sb.size - inter);
}
function findSimilar(target, docs, k = 5, targetContent) {
  const targetToks = tokenize(target);
  const targetVec = tfVector(targetToks);
  if (targetVec.size === 0) return [];
  // repeat 的基准侧：优先用调用方给的纯正文（写侧口径），没给就退回 target 本身
  const repeatSet = new Set(tokenize(targetContent === undefined ? target : targetContent));
  const scored = [];
  for (const d of docs) {
    const toks = tokenize(docText(d));
    const s = cosine(targetVec, tfVector(toks));
    if (s <= 0) continue;
    scored.push({
      id: d.id,
      level: d.level,
      title: d.title,
      content: d.content,
      similarity: Math.round(s * 1e3) / 1e3,
      repeat: Math.round(overlapOfSets(repeatSet, new Set(tokenize(d.content ?? ""))) * 1e3) / 1e3
    });
  }
  scored.sort((a, b) => b.similarity - a.similarity);
  return scored.slice(0, k);
}
var DRIFT_THRESHOLD = 0.3;
function topicDrift(turnText, topics) {
  if (topics.length === 0) return { topTopic: null, topScore: 0, suggestsNew: false, coldStart: true };
  const coldStart = topics.length < 3;
  const q = tfVector(tokenize(turnText));
  if (q.size === 0) return { topTopic: null, topScore: 0, suggestsNew: false, coldStart };
  let best = null;
  let bestScore = 0;
  for (const t of topics) {
    const v = tfVector(tokenize(docText(t)));
    const s = cosine(q, v);
    if (s > bestScore) {
      bestScore = s;
      best = t;
    }
  }
  return {
    topTopic: best,
    topScore: bestScore,
    suggestsNew: !coldStart && bestScore < DRIFT_THRESHOLD,
    coldStart
  };
}

// src/inject.ts
// [macro-fusion 0.6.40] 命中闸门的默认分线。0.45 是实测出来的，不是拍的：
// 真库 824 条 active 条目自命中（每条拿自己前 3 个关键词当问句）分数 p1 = 2.046，
// 0.45 这条线保住 823/824 = 99.9%；12 条纯操作问句（跑一下测试 / 继续 / 帮我看看这个文件 …）
// 的最高分是 0.42，全部被挡在门外。设 0 就是关闸，逐位回到 0.6.39 的「有命中就注入」。
// [macro-fusion 0.6.45] 0.45 → 0.35：0.6.40 只量了「挡掉多少噪声」，没量「挡掉多少答案」。
// 补量两处：①真库 824 条 + 16 条记忆问句 / 16 条操作问句，0.35 与 0.40/0.45 的读数**逐位相同**
// （记忆问句 7/16 有注入、1,478 字；操作问句 5/16、965 字 @hitTopK=1）——省的一分不少；
// ②gold 146 条池（40 张样张 + 106 条宽池）69 问，0.45 把 21 条正确答案里 2 条挡在 0.40–0.45 带，
// hit@1 从 58.0% 掉到 55.1%（k=2）；0.35 那带不切任何条目，回到 58.0%。同样的节省、更好的召回。
// 再往下（0.30）真库操作问句从 5/16 涨到 8/16，是明确的拐点，所以停在 0.35。
var INJECT_FLOOR_DEF = 0.35;
// [macro-fusion 0.6.60] 问句把 floor 按这个比例下调（1 = 关，逐位回到 0.6.59）。
// 病根不在分数本身，在**语气**：同一个 0.35 对祈使句正好、对问句偏高。真库实测（888 条 active，
// bench30 从 hit-skip 行读 engine 自己算的读数）——被挡在门外的三条问句与一条祈使句分数几乎一样：
//   问句 git push 在 pwsh 里卡住怎么办     best score 0.273  该给
//   问句 记忆分层 fact lesson topic 怎么选  best score 0.289  该给
//   问句 备份目录放哪里，怎么还原           best score 0.260  该给
//   祈使 提交并推送                         best score 0.285  不该给
// 分数分不开，所以判据用疑问框架（stripQuestionFrame，0.2.170）：问句里沾到一点边往往就是想问的事，
// 祈使句里沾边就是噪声。0.6 让 0.35 的门槛在问句上落到 0.21，三条问句都进得来、祈使句照旧挡。
var INJECT_QUESTION_FLOOR_RATIO = 0.6;
// [macro-fusion 0.6.41] 单条正文上限的默认值：0 = 不限（逐位回到 0.6.40）。
// 它和 injectMaxChars 是两层账：injectMaxChars 管「这一次注入总共多少字」，
// injectBodyMax 管「其中一条记忆自己最多占多少字」——后者才是长条目（topic / project 全景）
// 不再整条灌进来的那道闸。设 0 就整条给，两种上限同时有效时取较小者。
// 240 与 INJECT_BODY_CAP 同值：0.6.38 的预算路早就在用它当「一条像样的正文」的下限，
// 0.6.41 只是把它从「预算耗尽时才生效」提升成独立常开的第三条闸。真库标定读数：
// A 组 9 问 7,337 → 5,485 字（省 25.2%，只摘要最长的 12 条），B 组 13 问 8,272 → 5,926 字。
var INJECT_BODY_MAX_DEF = 240;
// [macro-gain 0.58.0] lesson 三段式重排后的正文上限（字数）。240 与 injectBodyMax 默认同尺：
// 重排只是换「先给哪段」，不额外放大配额；想更省的人调小，想更全的人调大。
var LESSON_SECTION_MAX_DEF = 240;
// [macro-memory 0.9.3 W7 / D10] 注入层的两道「说话上限」：行数与字节。
// 为什么另起两道闸而不是压 injectBodyMax：注入层有两种病，压字数只能治「一条太长」，
// 治不了「条数太多」——60 条各给一句，行数照样能到 240 行。行数闸管条数与骨架，
// 字节闸管体积，两道各管各的病，任一条超了就换索引版（关掉任意一道 = 0 即为回滚面）。
var INJECT_INDEX_LINE_CAP_DEF = 200;
var INJECT_INDEX_BYTE_CAP_DEF = 25600;
// 索引化后一条占多宽：默认一句 60 字，硬信息再给 24 字余量（数字/路径/版本号通常在这些字里）。
var INJECT_INDEX_SENT = 60;
var INJECT_INDEX_HARD = 24;
// [macro-fusion 0.6.49] 会话内「给过的条目」隔多少轮之后可以重新进候选（0 = 永不，逐位回到 0.6.48）。
// 病根：hitQuery 里一行 `!seenState.injected.includes(r.id)` 把本会话注入过的条目**永久**拉黑。
// 短会话看不出问题；长会话里话题绕回来时，最贴问的那条明明还是它，却再也进不了候选，
// 回执只能退而求其次或干脆空着。45 问当一个会话连跑（k=2 / floor=0 / bodyMax=240）：
// 永久拉黑 → 78 条 / 22,247 字、5 轮整轮空、2 轮只给 1 条；窗口 12 轮 → 84 条 / 22,989 字
// （+3.3%）、整轮空 3 轮、只给 1 条 0 轮。12 轮大致是一个话题的来回长度：过了它再被问到，
// 宁可再给一遍，也不要空着——旧条目还在历史里，重复一遍只是多花字，不给是直接丢能力。
var INJECT_REINJECT_TURNS_DEF = 12;
var DEFAULT_OPTS = { hitTopK: 2, titleMax: 40, injectMaxChars: 0, injectFloor: INJECT_FLOOR_DEF, injectBodyMax: INJECT_BODY_MAX_DEF, injectIndexLineCap: INJECT_INDEX_LINE_CAP_DEF, injectIndexByteCap: INJECT_INDEX_BYTE_CAP_DEF, injectSessionBudget: 0, injectRepeatSim: INJECT_REPEAT_SIM_DEF, injectReinjectTurns: INJECT_REINJECT_TURNS_DEF, injectQuestionFloor: INJECT_QUESTION_FLOOR_RATIO, injectMarginRatio: INJECT_MARGIN_RATIO_DEF, injectLengthPenalty: 0, lessonSection: false, lessonSectionMax: LESSON_SECTION_MAX_DEF, reinjectMode: "lean", injectMode: "legacy" };
function sessionsFile(workspace, sessionId, dir = ".dsh-meow") {
  const safe = sessionId.replace(/[^A-Za-z0-9._-]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);
  return join6(workspace, dir, "sessions", `${safe}.json`);
}
var MAX_REINJECT_PROJECTS = 8;
var MAX_REINJECT_WRITTEN = 20;
// [local-patch 2026-12-13 P73] 会话账本里 searched / accessed 只增不减：readSeen() 把
// injected / searched / accessed 并成一个排除集，检索拿它挡候选。0.6.49 只给 injected
// 加了「隔 N 轮放回」的窗口，翻过 / 读过的那两类仍是永久拉黑——长会话里攒够几千条之后，
// 用户再问同一件事，命中被静默挡掉，回执只像是「库里没有」。窗口开在写盘这一层：
// 只留最近 600 条（约几十轮的量），最早的那些重新可被检索；written 与 projectsQueried
// 本来就有 20 / 8 的上限，这里补齐另外两类。
var SEEN_SEARCHED_CAP = 600;
var SEEN_ACCESSED_CAP = 600;
// lean 重放里本会话写入段保留全文的条数；更旧的只留 id + 标题，全文由 memory_read 按需取。
// full 模式不使用这个窗口，逐位回退旧的 20 条整段回放。
var REINJECT_WRITTEN_FULL = 5;
function readSeenFile(workspace, sessionId, dir) {
  try {
    const text = readFileSync5(sessionsFile(workspace, sessionId, dir), "utf8");
    const parsed = JSON.parse(text);
    return {
      injected: Array.isArray(parsed.injected) ? parsed.injected.filter((x) => typeof x === "string") : [],
      searched: Array.isArray(parsed.searched) ? parsed.searched.filter((x) => typeof x === "string") : [],
      accessed: Array.isArray(parsed.accessed) ? parsed.accessed.filter((x) => typeof x === "string") : [],
      written: Array.isArray(parsed.written) ? parsed.written.filter((x) => typeof x === "string") : [],
      projectsQueried: Array.isArray(parsed.projectsQueried) ? parsed.projectsQueried.filter((x) => typeof x === "string") : [],
      reinjectPending: parsed.reinjectPending === true,
      currentProject: typeof parsed.currentProject === "string" && parsed.currentProject.length > 0 ? parsed.currentProject : null,
      // [macro-fusion 0.6.44] 注入节奏账：这三种字段是「会话累计预算」与「同话题延续」的判据。
      // 老会话文件里没有它们 → 分别退化成 0 / 空 / 0，也就是「预算没用过、上一轮没有问句」，
      // 逐位等于 0.6.43 的行为，不需要迁移。
      injectChars: Number.isFinite(parsed.injectChars) ? Math.max(0, Math.floor(parsed.injectChars)) : 0,
      lastQueryTerms: Array.isArray(parsed.lastQueryTerms) ? parsed.lastQueryTerms.filter((x) => typeof x === "string").slice(0, 60) : [],
      lastTopScore: Number.isFinite(parsed.lastTopScore) ? parsed.lastTopScore : 0,
      // [macro-fusion 0.6.49] 轮次章：injectRound 是判定轮次，injectSeenAt 记「哪一轮给过哪条」。
      // 老会话文件没有这两个字段 → 0 / 空，判定时按「这一轮才给的」处理，一个窗口之后放回。
      injectRound: Number.isFinite(parsed.injectRound) ? Math.max(0, Math.floor(parsed.injectRound)) : 0,
      injectSeenAt: parsed.injectSeenAt && typeof parsed.injectSeenAt === "object" && !Array.isArray(parsed.injectSeenAt) ? Object.fromEntries(Object.entries(parsed.injectSeenAt).filter(([, v]) => Number.isFinite(v)).map(([k, v]) => [k, Math.max(0, Math.floor(v))])) : {}
    };
  } catch {
    return { injected: [], searched: [], accessed: [], written: [], projectsQueried: [], reinjectPending: false, currentProject: null, injectChars: 0, lastQueryTerms: [], lastTopScore: 0, injectRound: 0, injectSeenAt: {} };
  }
}
function writeSeenFile(workspace, sessionId, seen, dir) {
  const file = sessionsFile(workspace, sessionId, dir);
  mkdirSync5(dirname5(file), { recursive: true });
  // [local-patch 2026-12-13 P73] 写盘前收口：只留最近的那一段。调用方传进来的 seen
  // 多半来自 readSeenFile()，这里就地截断，免得每个 mark* 各写一遍上限。
  if (Array.isArray(seen.searched) && seen.searched.length > SEEN_SEARCHED_CAP) {
    seen.searched = seen.searched.slice(-SEEN_SEARCHED_CAP);
  }
  if (Array.isArray(seen.accessed) && seen.accessed.length > SEEN_ACCESSED_CAP) {
    seen.accessed = seen.accessed.slice(-SEEN_ACCESSED_CAP);
  }
  const body = JSON.stringify({
    injected: seen.injected,
    searched: seen.searched,
    accessed: seen.accessed,
    written: seen.written,
    projectsQueried: seen.projectsQueried,
    reinjectPending: seen.reinjectPending,
    currentProject: seen.currentProject,
    injectChars: seen.injectChars,
    lastQueryTerms: seen.lastQueryTerms,
    lastTopScore: seen.lastTopScore,
    injectRound: seen.injectRound ?? 0,
    injectSeenAt: seen.injectSeenAt ?? {}
  });
  // [local-patch 2026-12-11 P2-2] 原来直接截断写：进程崩在写到一半，文件里是坏 JSON，
  // readSeenFile 会把整份状态退回默认值（等于忘掉「注入过哪些」）。改成 tmp + rename 原子替换。
  // 极端情况下 rename 失败（目标被别的进程占用），退回原来的直接写，不比如前更差。
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync4(tmp, body, "utf8");
    renameSync3(tmp, file);
  } catch {
    try { unlinkSync(tmp); } catch { /* 清不掉就留着，下次写入会覆盖 */ }
    writeFileSync4(file, body, "utf8");
  }
}
function readInjected(workspace, sessionId, dir = ".dsh-meow") {
  return readSeenFile(workspace, sessionId, dir).injected;
}
function markInjected(workspace, sessionId, ids, dir = ".dsh-meow") {
  if (ids.length === 0) return;
  const seen = readSeenFile(workspace, sessionId, dir);
  const set = new Set(seen.injected);
  for (const id of ids) set.add(id);
  seen.injected = [...set];
  writeSeenFile(workspace, sessionId, seen, dir);
}
function readSeen(workspace, sessionId, dir = ".dsh-meow") {
  const s = readSeenFile(workspace, sessionId, dir);
  return /* @__PURE__ */ new Set([...s.injected, ...s.searched, ...s.accessed]);
}
function markSearched(workspace, sessionId, ids, dir = ".dsh-meow") {
  if (ids.length === 0) return;
  const seen = readSeenFile(workspace, sessionId, dir);
  const set = new Set(seen.searched);
  for (const id of ids) set.add(id);
  seen.searched = [...set];
  writeSeenFile(workspace, sessionId, seen, dir);
}
function markAccessed(workspace, sessionId, ids, dir = ".dsh-meow") {
  if (ids.length === 0) return;
  const seen = readSeenFile(workspace, sessionId, dir);
  const set = new Set(seen.accessed);
  for (const id of ids) set.add(id);
  seen.accessed = [...set];
  writeSeenFile(workspace, sessionId, seen, dir);
}
function markWritten(workspace, sessionId, ids, dir = ".dsh-meow") {
  if (ids.length === 0) return;
  const seen = readSeenFile(workspace, sessionId, dir);
  const ordered = seen.written.filter((id) => !ids.includes(id));
  ordered.push(...ids);
  seen.written = ordered.slice(-MAX_REINJECT_WRITTEN);
  writeSeenFile(workspace, sessionId, seen, dir);
}
function readWritten(workspace, sessionId, dir = ".dsh-meow") {
  return readSeenFile(workspace, sessionId, dir).written;
}
function markProjectQueried(workspace, sessionId, project, dir = ".dsh-meow") {
  const names = project.split(",").map((p) => p.trim()).filter((p) => p.length > 0 && !isGlobalProject(p));
  if (names.length === 0) return;
  const seen = readSeenFile(workspace, sessionId, dir);
  const ordered = seen.projectsQueried.filter((p) => !names.includes(p));
  ordered.push(...names);
  seen.projectsQueried = ordered.slice(-MAX_REINJECT_PROJECTS);
  writeSeenFile(workspace, sessionId, seen, dir);
}
function readProjectQueried(workspace, sessionId, dir = ".dsh-meow") {
  return readSeenFile(workspace, sessionId, dir).projectsQueried;
}
function markReinjectPending(workspace, sessionId, dir = ".dsh-meow") {
  const seen = readSeenFile(workspace, sessionId, dir);
  if (seen.reinjectPending) return;
  seen.reinjectPending = true;
  writeSeenFile(workspace, sessionId, seen, dir);
}
function clearReinjectPending(workspace, sessionId, dir = ".dsh-meow") {
  const seen = readSeenFile(workspace, sessionId, dir);
  if (!seen.reinjectPending) return;
  seen.reinjectPending = false;
  writeSeenFile(workspace, sessionId, seen, dir);
}
function isReinjectPending(workspace, sessionId, dir = ".dsh-meow") {
  return readSeenFile(workspace, sessionId, dir).reinjectPending;
}
function releaseSeen(workspace, sessionId, dir = ".dsh-meow") {
  const seen = readSeenFile(workspace, sessionId, dir);
  seen.injected = [];
  seen.searched = [];
  writeSeenFile(workspace, sessionId, seen, dir);
}
function getCurrentProject(workspace, sessionId, dir = ".dsh-meow") {
  return readSeenFile(workspace, sessionId, dir).currentProject;
}
function setCurrentProject(workspace, sessionId, project, dir = ".dsh-meow") {
  const seen = readSeenFile(workspace, sessionId, dir);
  seen.currentProject = project;
  writeSeenFile(workspace, sessionId, seen, dir);
}
function toDocs(rows) {
  return rows.map((r) => ({
    id: r.id,
    level: r.level,
    title: r.title,
    content: r.content,
    keywords: r.keywords,
    importance: r.importance,
    created_at: r.created_at,
    updated_at: r.updated_at,
    last_accessed_at: r.last_accessed_at
    // #91：衰减按最后使用时间
  }));
}
// ═══════════ [macro-fusion 0.6.35] 每问一次的文档身份：库没变就还回上一只对象与上一只数组 ═══════════
// 病根不在打分，在**进打分之前那几步**：`memory_search` 每次都用 `filtered.map(docFor)` 现造整库文档，
// 而引擎的条级哈希缓存（`SIG_DOC_CACHE`，WeakMap 按对象身份）与行缓存（`SIG_ROW_CACHE`，按数组身份）
// 都只认身份——新对象一到就全落空，于是每问一次把整库的 content/title 重新混一遍。
// 实测（10,000 条 / 600 问，`E:\Temp\cmp\prodpath35.mjs`）：每问新建 = 12.5965ms/问，
// 复用同一批对象 = 1.1072ms/问，只换数组不改对象 = 1.8460ms/问 —— 11.4 倍全花在「重新算一遍签名」。
// 这里不碰任何判分口径：内容一模一样就还回上一只对象，整表逐引用一模一样就还回上一只数组。
// 值真变了怎么办：指纹（十个字段逐个比）不等就造新的，旧的留在缓存里等下一次；正确性仍由引擎的
// 逐条校验兜着——这一层只是「别把没变的又造一遍」，它认不出来最多退回老路，不会把旧值当成新值。
const DOC_OBJ_CACHE = new Map();
const DOC_OBJ_CACHE_MAX = 20000;
const docIdStats = { reuse: 0, fresh: 0, trimmed: 0, arrReuse: 0, arrFresh: 0, arrPatch: 0, patchSlots: 0, sigBump: 0 };
let DOCS_LAST = null;
// ═══════════ [macro-fusion 0.6.36] 签名只认版本章：稳定数组自己记得「我的内容变没变」 ═══════════
// 0.6.35 之后每问还剩 1.0ms 花在 `indexSignature` 上（剖面 `E:\Temp\cmp\p36`，10,000 条 / 3,000 问，
// self 3,020ms）：对象与数组的身份都钉住了、行缓存也在位，但那仍然是「10,000 条逐条比一遍字段
// 再混一遍哈希」，每问白跑一遍。处方：让数组自己带一枚章。
// `stableDocsOf` 每一趟本来就要逐条过 `docStepOf`（十字段指纹），比的时候顺手就知道「签名字段变没变」
// （`DOC_STEP.sig`），于是给数组盖一个版本号；`indexSignature` 见「上次算签名时看到的版本」等于当前版本，
// 就把上次那串签名原样还回去——不比字段，也不混一遍哈希。
// 四条边界（缺一条就会把旧签名当新库答出去）：
//   ① 只有 `stableDocsOf` / `stableDocs` 盖过章的数组才走快路（`DOCS_SEAL.get` 拿不到就整表算）。
//      探针与 verify 传进来的裸数组永远没有章，行为与 0.6.35 一模一样——`probe-sigrow` R1 里
//      「就地改同一只对象必须被看见」那条照样成立（那条路不走章）。
//   ② 章只在「签名字段真变了」时 +1：`last_accessed_at`（每问必变，`db.bumpHit` 抬的）、`importance`、
//      `status`、`level`、`created_at` 都不在 `sigDocOf` 的字段表里，改了不算变。这正是本版要的。
//   ③ 数组长度变了必定盖章（签名第一位就是 n）。
//   ④ 唯一约定：**别就地改由 `stableDocsOf` 产出的文档对象的字段**（那样章不会动、快路会抄旧签名）。
//      引擎自己一处都没改（全文件 `docs[...].x =` / `d.x =` 计数都是 0），`probe-sigseal` S6 每轮复验。
let DOCS_SEAL = new WeakMap();
const sigSealStats = { hit: 0, miss: 0, verBump: 0 };
// `docStepOf` 一趟的副产物：这只文档 + 它相对上一次缓存值的**签名相关**字段是否变了。
const DOC_STEP = { doc: null, sig: false };
function sigSealInfo() {
  return { hit: sigSealStats.hit, miss: sigSealStats.miss, verBump: sigSealStats.verBump };
}
function docObjCacheInfo() {
  return { size: DOC_OBJ_CACHE.size, max: DOC_OBJ_CACHE_MAX, ...docIdStats,
    sigHit: sigSealStats.hit, sigMiss: sigSealStats.miss, sigBump: sigSealStats.verBump };
}
function resetDocObjCache() {
  DOC_OBJ_CACHE.clear();
  DOCS_SEAL = new WeakMap();
  DOCS_LAST = null;
  sigSealStats.hit = 0;
  sigSealStats.miss = 0;
  sigSealStats.verBump = 0;
  docIdStats.reuse = 0;
  docIdStats.fresh = 0;
  docIdStats.trimmed = 0;
  docIdStats.arrReuse = 0;
  docIdStats.arrFresh = 0;
  docIdStats.arrPatch = 0;
  docIdStats.patchSlots = 0;
  docIdStats.sigBump = 0;
}
// keywords 可能是数组、逗号串、null（老库三种都见过）：数组逐元素比，其余按值比。
function docKwSame(a, b) {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
function docFromRow(r) {
  return { id: r.id, level: r.level, title: r.title, content: r.content, keywords: r.keywords,
    importance: r.importance, created_at: r.created_at, updated_at: r.updated_at,
    last_accessed_at: r.last_accessed_at, status: r.status };
}
// [macro-fusion 0.6.36] 这一趟顺带回答一个问题：这只文档的**签名字段**变了吗？
// `sigDocOf` 只看 id / updated_at / updatedAt / content / title / source_session / project / keywords；
// `docFromRow` 出来的文档里 updatedAt / source_session / project 恒为 undefined、id 就是缓存键，
// 所以「变没变」只取决于 updated_at / content / title / keywords 四项——而关键词已经在复用的
// 判定条件里逐元素比过了（`docKwSame(hit.kw, r.keywords)`），能的只有前三项。
// `last_accessed_at`（每问被 `bumpHit` 抬起）、importance、status、level、created_at 都不进签名，
// 改了也不算变——这正是 0.6.36 要的：「每问都变的那个字段」不该让签名重算。
function docStepOf(r) {
  const hit = DOC_OBJ_CACHE.get(r.id);
  if (hit !== void 0) {
    // 签名是否变了：只看 `sigDocOf` 覆盖的那几项。`docFromRow` 出来的文档里 updatedAt /
    // source_session / project 恒为 undefined、id 就是缓存键，所以真正能变的只有
    // updated_at / content / title / keywords —— 而 `last_accessed_at`（每问被 `bumpHit` 抬起）、
    // importance、status、level、created_at 都不进签名，改了也不算「变」。
    const uSame = hit.u === r.updated_at;
    const cSame = hit.c === r.content;
    const tSame = hit.t === r.title;
    const kwSame = docKwSame(hit.kw, r.keywords);
    if (uSame && cSame && tSame && kwSame &&
        hit.la === r.last_accessed_at && hit.lv === r.level && hit.st === r.status &&
        hit.im === r.importance && hit.ca === r.created_at) {
      docIdStats.reuse += 1;
      DOC_STEP.doc = hit.doc;
      DOC_STEP.sig = false;
      return;
    }
    // 只有 la / importance / status / level / created_at 变了：对象得重造（文档就是要带新值），
    // 但签名没变 —— 这一格不必重新混哈希，`SIG_CELL` 的指针账会看出来它换过、只给它算一格。
    DOC_STEP.sig = !(uSame && cSame && tSame && kwSame);
  } else {
    DOC_STEP.sig = true;
  }
  const doc = docFromRow(r);
  DOC_OBJ_CACHE.set(r.id, { u: r.updated_at, la: r.last_accessed_at, c: r.content, t: r.title,
    lv: r.level, st: r.status, im: r.importance, ca: r.created_at,
    kw: Array.isArray(r.keywords) ? r.keywords.slice() : r.keywords, doc });
  docIdStats.fresh += 1;
  while (DOC_OBJ_CACHE.size > DOC_OBJ_CACHE_MAX) {
    DOC_OBJ_CACHE.delete(DOC_OBJ_CACHE.keys().next().value);
    docIdStats.trimmed += 1;
  }
  DOC_STEP.doc = doc;
}
function stableDocFor(r) {
  docStepOf(r);
  return DOC_STEP.doc;
}
// 整表逐引用比一遍（10,000 次指针比较 ≈ 0.1ms，比重新算签名便宜两个量级）：
// 一模一样就把上一只数组还回去，引擎的行缓存才按「同一个数组第 2 次进来」生效。
// 不一样时**就地换格**，不新建数组——这是第二刀（第一版只做「一样就还回去」，被 `bumpHit` 当场打回原形）。
// 每次检索 `memory_search` 都会 `db.bumpHit` 抬 hit 那几条的 `last_accessed_at`（引擎 `:6513`），
// 所以下一问的 `db.list` 里**总有几条不一样**：若此时还回新数组，引擎的行缓存（按数组身份 + 逐格比字段）
// 整表作废，等于每问重算整库签名；就地换格则只让那几格重算。行缓存的判鲜字段里有 `id / updated_at /
// content / title / source_session / project / keywords`，**没有 `last_accessed_at`**——被 bump 的那几条
// 连哈希都不用重算。长度变了也走同一只数组（`length` 一起改），仍不会把行缓存打掉。
function sealOf(arr) {
  let s = DOCS_SEAL.get(arr);
  if (s === void 0) {
    s = { n: arr.length, ver: 0, sigVer: -1, sig: '' };
    DOCS_SEAL.set(arr, s);
  }
  return s;
}
// 内容（签名字段）真变了：版本 +1，下一趟 `indexSignature` 必然重算。
// 没盖过章的裸数组不在此列——它们的正确性由 `indexSignature` 整表逐条比字段兜着。
function sealBump(arr) {
  const s = DOCS_SEAL.get(arr);
  if (s === void 0) return;
  s.ver += 1;
  sigSealStats.verBump += 1;
}
function stableDocs(list) {
  const a = DOCS_LAST;
  if (a === null) {
    DOCS_LAST = list;
    sealOf(list);
    docIdStats.arrFresh += 1;
    return list;
  }
  const n = list.length;
  if (a.length === n) {
    let same = true;
    for (let i = 0; i < n; i++) {
      if (a[i] !== list[i]) { same = false; break; }
    }
    if (same) { docIdStats.arrReuse += 1; sealOf(a); return a; }
  }
  if (a.length !== n) a.length = n;
  let slots = 0;
  for (let i = 0; i < n; i++) {
    if (a[i] !== list[i]) { a[i] = list[i]; slots += 1; }
  }
  docIdStats.arrPatch += 1;
  docIdStats.patchSlots += slots;
  // 保守：这条路上看不出「换掉的对象到底哪个字段变了」（可能是 la，也可能真是 content），
  // 于是只要有格子换过就盖章。多算一次的代价（1.0ms）换来「绝不抄旧签名」，这笔买卖值。
  sealOf(a);
  sealBump(a);
  return a;
}
// [macro-fusion 0.6.36] 生产入口的合并版：一趟同时做完三件事——
// ① 每条过 `docStepOf`（对象该复用复用、该新造新造）；② 把结果就地换进同一只数组（身份永不换）；
// ③ 数一数这一趟有几条**签名字段**真变了（`sigBump`），变了就盖章——判谁该重算的就是这枚章。
// 0.6.35 是 `filtered.map(docFor)` 再 `stableDocs(list)`：两趟 + 一只 10,000 格的中间数组。
// 现在省掉中间数组，也不再从对象反推「字段变没变」——`docStepOf` 比的时候就已经知道了。
function stableDocsOf(rows) {
  const n = rows.length;
  let a = DOCS_LAST;
  let changed = 0;
  let sigChanged = false;
  if (a === null) {
    a = new Array(n);
    DOCS_LAST = a;
    for (let i = 0; i < n; i++) {
      docStepOf(rows[i]);
      a[i] = DOC_STEP.doc;
      if (DOC_STEP.sig) sigChanged = true;
    }
    docIdStats.arrFresh += 1;
    sealOf(a);
  } else {
    for (let i = 0; i < n; i++) {
      docStepOf(rows[i]);
      const d = DOC_STEP.doc;
      if (a[i] !== d) { a[i] = d; changed += 1; }
      if (DOC_STEP.sig) sigChanged = true;
    }
    if (a.length !== n) { a.length = n; sigChanged = true; }
    if (changed === 0) docIdStats.arrReuse += 1;
    else { docIdStats.arrPatch += 1; docIdStats.patchSlots += changed; }
  }
  if (sigChanged) {
    docIdStats.sigBump += 1;
    sealBump(a);
  }
  return a;
}
function visibleProjectNames(db, hidden) {
  const names = /* @__PURE__ */ new Set();
  for (const level of ["project", "fact", "lesson", "topic", "rules"]) {
    for (const r of db.list(level, { status: "active" })) {
      if (isHidden(hidden, r.id)) continue;
      for (const n of projectList(r.project)) names.add(n);
    }
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}
// ── 注入编译器（0.57.0）───────────────────────────────────────────────────────
// 旧快照/项目段/重放段都是「把正文整段搬进上下文」，条目一多就 8–20K。
// compiler 模式把注入拆成三层：常驻宪法（soul/user/rules 摘要）、项目目录（一行一条）、
// 本会话工作集（最近两条给摘要，其余只给 id）。正文一律留在库里，模型用 memory_read(id) 取。
// legacy 仍是默认，逐位保留旧行为；compiler 必须显式打开，回滚只需把 injectMode 改回 legacy。
var COMPILER_INITIAL_CAP = 6000;
var COMPILER_REPLAY_CAP = 4200;
var COMPILER_REPLAY_SNAPSHOT_CAP = 2800;
var COMPILER_PROJECT_CAP = 2200;
var COMPILER_WRITTEN_CAP = 900;
// ── 运行时注入预算（0.57.1）──────────────────────────────────────────────────
// 配置里的 injectMaxChars 只能整只重挂 meow 才生效；而注入水位是随会话变化的，
// 每次改配置都重启插件不现实。这个文件是工作区级的「运行时覆盖」：
//   - 有它：五个上限按它走，下一次构建立即生效；
//   - 没它 / 坏了：逐位退回配置与编译期默认（fail-open，注入不会因为一个坏 JSON 消失）；
//   - reset 只删文件，不碰库、不碰配置。
// 写入的唯一入口是 memory_admin(action="inject_budget")，不让设置页和工具各写一套。
var INJECT_BUDGET_FILE = "inject-budget.json";
var INJECT_BUDGET_DEFAULTS = {
  initial: COMPILER_INITIAL_CAP,
  replay: COMPILER_REPLAY_CAP,
  snapshot: COMPILER_REPLAY_SNAPSHOT_CAP,
  project: COMPILER_PROJECT_CAP,
  written: COMPILER_WRITTEN_CAP
};
var INJECT_BUDGET_LIMITS = {
  initial: [2000, 20000],
  replay: [1200, 12000],
  snapshot: [600, 8000],
  project: [600, 6000],
  written: [300, 3000]
};
function runtimeInjectBudgetPath(workspace, dir) {
  if (typeof workspace !== "string" || workspace.length === 0) return null;
  const path = join9(workspace, dir || ".dsh-meow", INJECT_BUDGET_FILE);
  const root = resolve(workspace);
  const rel = relativeInjectBudget(root, resolve(path));
  if (rel === "" || rel === ".." || rel.startsWith(".." + sepInjectBudget) || isAbsolute(rel)) return null;
  let cursor = root;
  for (const part of rel.split(sepInjectBudget)) {
    if (!part) continue;
    cursor = join9(cursor, part);
    try {
      if (lstatSyncInjectBudget(cursor).isSymbolicLink()) return null;
    } catch (err) {
      if (err && err.code === "ENOENT") break;
      return null;
    }
  }
  return path;
}
function normalizeInjectBudget(source) {
  const values = {};
  const adjustments = [];
  const present = [];
  const src = source && typeof source === "object" ? source : {};
  for (const key of Object.keys(INJECT_BUDGET_DEFAULTS)) {
    const fallback = INJECT_BUDGET_DEFAULTS[key];
    const raw = src[key];
    if (raw === void 0 || raw === null || raw === "") {
      values[key] = fallback;
      continue;
    }
    present.push(key);
    // [local-patch 2026-12-14 P218] Number(true)=1、Number(["3000"])=3000：布尔和数组不能
    // 被当成用户给的数值（前者还会被夹成「从 1 夹到 …」）。先按形状说明，再按默认。
    if (typeof raw !== "number" && typeof raw !== "string") {
      const kind = typeof raw === "boolean"
        ? `布尔值（${raw}）`
        : Array.isArray(raw)
          ? `数组（${raw.length} 项）`
          : typeof raw === "object"
            ? "对象"
            : typeof raw;
      values[key] = fallback;
      adjustments.push(`${key} 给的是 ${kind}，不是数字——按默认 ${fallback} 算`);
      continue;
    }
    const n = Number(raw);
    if (!Number.isFinite(n)) {
      values[key] = fallback;
      adjustments.push(`${key} 不是数字，按默认 ${fallback} 算`);
      continue;
    }
    const [min, max] = INJECT_BUDGET_LIMITS[key];
    const whole = Math.round(n);
    const clamped = Math.min(max, Math.max(min, whole));
    // [local-patch 2026-12-15 P293] 小数以前静默 Math.round，越界时还只报取整后的数；保留原值并说清取整/封顶。
    const rawText = typeof raw === "string" ? `「${raw}」` : ` ${String(raw)}`;
    const fractional = !Number.isInteger(n);
    if (fractional && clamped !== whole) {
      adjustments.push(`${key} 给的是${rawText}，注入预算只认整数——四舍五入后是 ${whole}，又超出 ${min}–${max}，这次按 ${clamped} 算`);
    } else if (fractional) {
      adjustments.push(`${key} 给的是${rawText}，注入预算只认整数——四舍五入后按 ${whole} 算，不是你原样给的那个`);
    } else if (clamped !== whole) {
      adjustments.push(`${key} 从 ${whole} 夹到 ${clamped}（允许 ${min}–${max}）`);
    }
    values[key] = clamped;
  }
  // 只有两段都显式给了，才在写入时比较；只改 project、不改 replay 时，
  // replay 可能还在配置里（比 4200 大），这时不能拿默认值把 project 砍掉。
  if (present.includes("replay")) {
    for (const key of ["snapshot", "project", "written"]) {
      if (present.includes(key) && values[key] > values.replay) {
        adjustments.push(`${key} 不能大于 replay，按 ${values.replay} 算`);
        values[key] = values.replay;
      }
    }
  }
  return { values, adjustments, present };
}
function readRuntimeInjectBudget(workspace, dir) {
  const path = runtimeInjectBudgetPath(workspace, dir);
  if (path === null) return null;
  if (!existsSync4(path)) return null;
  try {
    const raw = JSON.parse(readFileSync8(path, "utf8"));
    const norm = normalizeInjectBudget(raw);
    return {
      ...norm.values,
      present: norm.present,
      path,
      reason: typeof raw.reason === "string" ? raw.reason : "",
      source: typeof raw.source === "string" ? raw.source : "runtime",
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
      adjustments: norm.adjustments
    };
  } catch (err) {
    return {
      invalid: true,
      path,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}
function writeRuntimeInjectBudget(workspace, dir, patch = {}, meta = {}) {
  const path = runtimeInjectBudgetPath(workspace, dir);
  if (path === null) throw new Error("inject_budget: 拿不到工作区，预算文件无处可写");
  const current = readRuntimeInjectBudget(workspace, dir);
  const base = current !== null && current.invalid !== true ? current : {};
  const inherited = current !== null && current.invalid !== true
    ? Object.fromEntries((current.present ?? []).map((key) => [key, current[key]]))
    : {};
  // [local-patch 2026-12-20 P637] 先合并旧覆盖再校验父子关系：只改子段时也要服从已有 replay，只降 replay 时也要收住已有子段。
  const norm = normalizeInjectBudget({ ...inherited, ...patch });
  // 只保存实际覆盖的段：未出现的段继续继承配置/编译默认。
  // [local-patch 2026-12-15 P294] 回执也带合并后的 present，否则刚写的覆盖段会被面板标成「继承」。
  const mergedPresent = norm.present;
  const record = {
    version: 1,
    ...Object.fromEntries(norm.present.map((key) => [key, norm.values[key]])),
    reason: String(meta.reason ?? base.reason ?? "").slice(0, 240),
    source: String(meta.source ?? "runtime"),
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  mkdirSync6(dirname6(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync5(tmp, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  try {
    renameSync6(tmp, path);
  } catch (err) {
    try {
      unlinkSync(tmp);
    } catch {
    }
    throw err;
  }
  return { ...record, present: mergedPresent, path, adjustments: norm.adjustments };
}
function clearRuntimeInjectBudget(workspace, dir) {
  const path = runtimeInjectBudgetPath(workspace, dir);
  if (path === null || !existsSync4(path)) return false;
  unlinkSync(path);
  return true;
}
function resolveRuntimeInjectOpts(workspace, dir, base, kind) {
  const rb = readRuntimeInjectBudget(workspace, dir);
  if (rb === null) return { ...base, injectBudgetSource: "config", injectBudgetPath: null };
  if (rb.invalid === true) {
    return { ...base, injectBudgetSource: "runtime-invalid", injectBudgetPath: rb.path };
  }
  const picked = (key) => rb.present.includes(key) && Number.isFinite(rb[key]) ? rb[key] : null;
  const configTotal = Number.isFinite(base.injectMaxChars) && base.injectMaxChars > 0 ? base.injectMaxChars : null;
  const initial = picked("initial") ?? configTotal ?? COMPILER_INITIAL_CAP;
  const replay = picked("replay") ?? configTotal ?? COMPILER_REPLAY_CAP;
  const pickChild = (budgetKey, optKey, fallback) => Math.min(picked(budgetKey) ?? base[optKey] ?? fallback, replay);
  return {
    ...base,
    injectMaxChars: kind === "replay" ? replay : initial,
    injectSnapshotMaxChars: pickChild("snapshot", "injectSnapshotMaxChars", COMPILER_REPLAY_SNAPSHOT_CAP),
    injectProjectMaxChars: pickChild("project", "injectProjectMaxChars", COMPILER_PROJECT_CAP),
    injectWrittenMaxChars: pickChild("written", "injectWrittenMaxChars", COMPILER_WRITTEN_CAP),
    injectBudgetSource: rb.present.length > 0 ? "runtime" : "config",
    injectBudgetPath: rb.path
  };
}
var COMPILER_STABLE_MAX = 240;
var COMPILER_RULE_MAX = 160;
var COMPILER_PROJECT_HEAD_MAX = 40;
var COMPILER_PROJECT_BODY_MAX = 96;
var COMPILER_WRITTEN_BODY_MAX = 260;
function fitCompilerText(text, cap, label) {
  const s = String(text ?? "");
  if (!(cap > 0) || s.length <= cap) return s;
  // 不用 budgetText：它按空行分块，遇到一个超大块会直接 break，后面的块全丢；
  // 真实库里 soul/user/rules 合起来一大块，正好会触发「只剩导引」的退化。
  // 这里按行前缀保留，尾部（结束语/边界）单独留住，最后再硬切一次保证 ≤ cap。
  const lines = s.split("\n");
  const tail = lines.slice(-2);
  const tailText = tail.join("\n");
  const note = `…（「${label}」已按上限 ${cap} 字截断，其余用 memory_read / memory_project 取。）`;
  const budget = Math.max(1, cap - tailText.length - note.length - 2);
  const kept = [];
  let used = 0;
  for (const line of lines.slice(0, -2)) {
    const cost = line.length + (kept.length > 0 ? 1 : 0);
    if (used + cost > budget) break;
    kept.push(line);
    used += cost;
  }
  let out = [...kept, ...tail].join("\n");
  if (out.length + 1 + note.length <= cap) out = `${out}\n${note}`;
  return out.length <= cap ? out : clipChars(out, cap);
}
function compilerOneLine(value, max) {
  const raw = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!raw) return "";
  const cut = raw.search(/[。！？!?\.](?:\s|$)/);
  const sentence = cut >= 0 ? raw.slice(0, cut + 1) : raw;
  const n = Number.isFinite(max) ? Math.max(8, Math.floor(max)) : 96;
  return sentence.length > n ? `${sentence.slice(0, n - 1)}…` : sentence;
}
function compilerStableEntry(r, max) {
  return `- [${r.id}] ${compilerOneLine(r.content, max)}`;
}
function compilerProjectHead(r) {
  const title = compilerOneLine(r.title, COMPILER_PROJECT_HEAD_MAX);
  const body = compilerOneLine(r.content, COMPILER_PROJECT_BODY_MAX);
  if (!title) return `- [${r.id}] ${body}`;
  return `- [${r.id}] ${title}${body && body !== title ? ` — ${body}` : ""}`;
}
function buildCompilerSnapshot(db, o) {
  const lbl3 = (key, params) => fillTemplate(keyedValue("labels", key), params);
  const visible = (rows) => rows.filter((r) => !isHidden(o.hidden, r.id));
  const soul = visible(db.list("soul", { status: "active" }));
  const user = visible(db.list("user", { status: "active" }));
  const globalRules = visible(db.list("rules", { status: "active" }))
    .filter((r) => isGlobalScope(r.project) && r.importance >= 2)
    .sort((a, b) => (b.importance ?? 0) - (a.importance ?? 0) || (b.updated_at ?? 0) - (a.updated_at ?? 0));
  const cap = Number.isFinite(o.injectMaxChars) && o.injectMaxChars > 0
    ? o.injectMaxChars
    : COMPILER_INITIAL_CAP;
  // rules 是行为宪法，必须优先于 user 事实；否则真实库 42 条 user 会把 31 条 rules 全挤掉。
  // 三段各给独立配额，剩余空间再按 6:4 分给 rules / user；soul 很少，单独留 400。
  const stableBudget = Math.max(1200, cap - 700);
  const soulCap = soul.length > 0 ? Math.min(400, stableBudget) : 0;
  const rest = Math.max(600, stableBudget - soulCap);
  const ruleCap = Math.max(600, Math.round(rest * 0.6));
  const userCap = Math.max(300, rest - ruleCap);
  const lines = [lbl3("inject.title"), ""];
  const injected = [];
  const push = (label, rows, max, charCap) => {
    if (rows.length === 0) return;
    const header = lbl3("inject.sectionFormat", { label });
    let used = header.length + 1;
    const kept = [];
    for (const r of rows) {
      const line = compilerStableEntry(r, max);
      if (kept.length > 0 && used + line.length + 1 > charCap) break;
      kept.push(line);
      used += line.length + 1;
      injected.push(r.id);
    }
    if (kept.length === 0) return;
    lines.push(header, ...kept, "");
  };
  push(lbl3("inject.aboutYou"), soul, COMPILER_STABLE_MAX, soulCap);
  push(lbl3("inject.rules"), globalRules, COMPILER_RULE_MAX, ruleCap);
  push(lbl3("inject.aboutUser"), user, COMPILER_STABLE_MAX, userCap);
  const projectNames = o.hidden && typeof o.hidden.has === "function" && o.hidden.size > 0
    ? visibleProjectNames(db, o.hidden)
    : db.listProjectNames();
  if (projectNames.length > 0) {
    const max = Number.isFinite(o.titleMax) ? o.titleMax : 40;
    const shown = projectNames.map((n) => n.length > max ? n.slice(0, max) + "\u2026" : n);
    lines.push(lbl3("inject.sectionFormat", { label: lbl3("inject.guide") }));
    lines.push(lbl3("inject.guideSearchLine"));
    lines.push(lbl3("inject.guideProjectLine"));
    lines.push(lbl3("inject.guideProjects", { list: shown.join(" / ") }));
    lines.push("");
  }
  if (lines.length <= 2) return null;
  lines.push(lbl3("inject.end"));
  lines.push(lbl3("inject.boundary"));
  return { body: fitCompilerText(lines.join("\n").trimEnd(), cap, "长期记忆"), injectedIds: injected };
}
function buildCompilerProjectSection(db, workspace, project, dir, opts = {}) {
  const rows = db.list("project").filter((r) => projectViewIncludes(r.project, project) && !isHidden(opts.hidden, r.id));
  const ids = [];
  const active2 = rows.filter((r) => r.status === "active");
  const done = sortByUpdatedAt(
    rows.filter((r) => r.subcategory === "todo" && r.status === "stale" && r.updated_at !== null)
      .sort((a, b) => (b.updated_at ?? 0) - (a.updated_at ?? 0)).slice(0, 5)
  );
  const bySub = /* @__PURE__ */ new Map();
  for (const r of active2) {
    const sub = r.subcategory ?? "overview";
    const list = bySub.get(sub) ?? [];
    list.push(r);
    bySub.set(sub, list);
  }
  const sections = [];
  const pushGroup = (heading, list) => {
    if (list.length === 0) return;
    const group = [heading];
    for (const r of list) {
      ids.push(r.id);
      group.push(compilerProjectHead(r));
    }
    sections.push(group.join("\n"));
  };
  const projectRules = sortByUpdatedAt(
    db.list("rules").filter((r) => projectViewIncludes(r.project, project) && r.status === "active" && !isHidden(opts.hidden, r.id))
  );
  pushGroup(lbl2("inject.rules"), projectRules);
  for (const sub of PROJECT_SUBCATEGORIES) {
    if (sub === "todo") {
      const todos = sortByUpdatedAt(bySub.get("todo") ?? []);
      if (todos.length === 0 && done.length === 0) continue;
      const group = [sectionTitle("todo")];
      if (done.length > 0) {
        group.push(lbl2("project.todoDone"));
        for (const r of done) {
          ids.push(r.id);
          group.push(compilerProjectHead(r));
        }
      }
      if (todos.length > 0) {
        group.push(lbl2("project.todoOpen"));
        for (const r of todos) {
          ids.push(r.id);
          group.push(compilerProjectHead(r));
        }
      }
      sections.push(group.join("\n"));
    } else {
      pushGroup(sectionTitle(sub), sortByUpdatedAt(bySub.get(sub) ?? []));
    }
  }
  if (sections.length === 0) return null;
  const dbPath = memoryDbPath(workspace, dir);
  const text = [
    lbl2("project.header", { name: project }),
    "",
    sections.join("\n\n"),
    "",
    "\u2014\u2014",
    `\u4EE5\u4E0A\u4E3A\u9879\u76EE\u7D22\u5F15\uFF1B\u9700\u8981\u6B63\u6587\u7528 memory_read(id) \u53D6\u3002\u5E93\uFF1A${dbPath}`
  ].join("\n");
  const projectCap = Number.isFinite(opts.injectProjectMaxChars) ? opts.injectProjectMaxChars : COMPILER_PROJECT_CAP;
  const cap = Number.isFinite(opts.injectMaxChars) && opts.injectMaxChars > 0
    ? Math.min(opts.injectMaxChars, projectCap)
    : projectCap;
  return { text: fitCompilerText(text, cap, project), ids };
}
function buildCompilerWrittenSection(db, workspace, sessionId, dir, exclude, hidden, opts = {}) {
  const ordered = [...readWritten(workspace, sessionId, dir)];
  for (const { id } of db.idsBySession(sessionId)) {
    if (!ordered.includes(id)) ordered.push(id);
  }
  const rows = [];
  for (const id of ordered) {
    if (exclude.has(id) || isHidden(hidden, id)) continue;
    const found = db.findById(id);
    if (!found || found.row.status !== "active") continue;
    rows.push(found.row);
  }
  const kept = rows.slice(-MAX_REINJECT_WRITTEN);
  if (kept.length === 0) return null;
  const fullCount = Math.min(2, kept.length);
  const recent = kept.slice(kept.length - fullCount);
  const older = kept.slice(0, kept.length - fullCount);
  const lines = [
    lbl2("inject.sectionFormat", { label: lbl2("inject.writtenSection") }),
    lbl2("inject.writtenIntro")
  ];
  if (older.length > 0) {
    const note = lblSoft("inject.writtenOlder");
    if (note) lines.push(note);
    lines.push(...older.map((r) => fmtWrittenPointer(r, opts.titleMax)));
  }
  for (const r of recent) {
    lines.push(`- [${r.level}] [${r.id}] ${compilerOneLine(r.title, COMPILER_PROJECT_HEAD_MAX)}`);
    const body = compilerOneLine(r.content, COMPILER_WRITTEN_BODY_MAX);
    if (body) lines.push(`  ${body}`);
  }
  if (recent.length > 0) lines.push("\u9700\u8981\u5168\u6587\u7528 memory_read(id) \u53D6\u3002");
  const writtenCap = Number.isFinite(opts.injectWrittenMaxChars) ? opts.injectWrittenMaxChars : COMPILER_WRITTEN_CAP;
  const cap = Number.isFinite(opts.injectMaxChars) && opts.injectMaxChars > 0
    ? Math.min(opts.injectMaxChars, writtenCap)
    : writtenCap;
  return { text: fitCompilerText(lines.join("\n"), cap, "本会话写入"), ids: kept.map((r) => r.id) };
}
function buildCompilerReinjection(db, workspace, sessionId, projects, o, dir) {
  const snapshotLimit = Number.isFinite(o.injectSnapshotMaxChars) ? o.injectSnapshotMaxChars : COMPILER_REPLAY_SNAPSHOT_CAP;
  const snapshotCap = Number.isFinite(o.injectMaxChars) && o.injectMaxChars > 0
    ? Math.min(o.injectMaxChars, snapshotLimit)
    : snapshotLimit;
  const snapshot = buildInjectionBody(db, { ...o, injectMaxChars: snapshotCap });
  const queried = Array.isArray(projects) ? projects.filter((p) => typeof p === "string" && p.length > 0) : [];
  const stored = getCurrentProject(workspace, sessionId, dir);
  const current = typeof o.currentProject === "string" && o.currentProject.length > 0 ? o.currentProject : stored;
  const primary = current || queried[queried.length - 1] || null;
  const ordered = [...new Set([primary, ...queried].filter(Boolean))];
  let chosen = null;
  let built = null;
  for (const project of ordered) {
    const candidate = buildCompilerProjectSection(db, workspace, project, dir, o);
    if (candidate !== null) {
      chosen = project;
      built = candidate;
      break;
    }
  }
  const manifest = buildProjectManifest(db, ordered.filter((p) => p !== chosen).reverse(), o);
  const projectIds = new Set(built?.ids ?? []);
  const written = buildCompilerWrittenSection(
    db, workspace, sessionId, dir,
    new Set([...snapshot?.injectedIds ?? [], ...projectIds]),
    o.hidden, o
  );
  if (snapshot === null && built === null && manifest === null && written === null) return null;
  const lines = [];
  if (snapshot !== null) {
    lines.push(snapshot.body);
    lines.push("");
  }
  if (built !== null || manifest !== null || written !== null) {
    lines.push(lbl2("inject.sectionFormat", { label: lbl2("inject.reinjectSection") }));
    lines.push(lbl2("inject.reinjectIntro"));
    lines.push("");
    if (built !== null) {
      lines.push(built.text);
      lines.push("");
    }
    if (manifest !== null) {
      lines.push(manifest.text);
      lines.push("");
    }
  }
  if (written !== null) {
    lines.push(written.text);
    lines.push("");
  }
  lines.push(lbl2("inject.boundary"));
  const cap = Number.isFinite(o.injectMaxChars) && o.injectMaxChars > 0
    ? o.injectMaxChars
    : COMPILER_REPLAY_CAP;
  const text = fitCompilerText(lines.join("\n").trimEnd(), cap, "重放注入");
  const replayedIds = [...new Set([...snapshot?.injectedIds ?? [], ...projectIds, ...written?.ids ?? []])];
  if (replayedIds.length > 0) markInjected(workspace, sessionId, replayedIds, dir);
  try {
    dreamLog(
      workspace,
      dir,
      `inject-snapshot kind=replay chars=${text.length} cap=${cap} source=${o.injectBudgetSource} mode=${o.injectMode} ids=${replayedIds.length}`
    );
  } catch {
  }
  return {
    text,
    injectedIds: replayedIds,
    budget: { cap, source: o.injectBudgetSource, mode: o.injectMode, path: o.injectBudgetPath ?? null }
  };
}
function buildInjectionBody(db, o) {
  if (o.injectMode === "compiler") return buildCompilerSnapshot(db, o);
  const lbl3 = (key, params) => fillTemplate(keyedValue("labels", key), params);
  // [macro-memory 0.48.0] 快照也是「读」：别人的 private 不能从这里整段搬进上下文。
  const visible = (rows) => rows.filter((r) => !isHidden(o.hidden, r.id));
  const soul = visible(db.list("soul", { status: "active" }));
  const user = visible(db.list("user", { status: "active" }));
  const lines = [lbl3("inject.title"), ""];
  const injected = [];
  const pushEntries = (label, rows) => {
    if (rows.length === 0) return;
    lines.push(lbl3("inject.sectionFormat", { label }));
    for (const r of rows) {
      lines.push(`- ${r.content}`);
      injected.push(r.id);
    }
    lines.push("");
  };
  pushEntries(lbl3("inject.aboutYou"), soul);
  pushEntries(lbl3("inject.aboutUser"), user);
  const globalRules = visible(db.list("rules", { status: "active" })).filter((r) => isGlobalScope(r.project) && r.importance >= 2);
  pushEntries(lbl3("inject.rules"), globalRules);
  // 项目名也是从条目 project 列聚合出来的：有 private 条目时不能把它的项目名单独漏出去。
  const projectNames = o.hidden && typeof o.hidden.has === "function" && o.hidden.size > 0
    ? visibleProjectNames(db, o.hidden)
    : db.listProjectNames();
  if (projectNames.length > 0) {
    const max = o.titleMax;
    const shown = projectNames.map((n) => n.length > max ? n.slice(0, max) + "\u2026" : n);
    lines.push(lbl3("inject.sectionFormat", { label: lbl3("inject.guide") }));
    lines.push(lbl3("inject.guideSearchLine"));
    lines.push(lbl3("inject.guideProjectLine"));
    lines.push(lbl3("inject.guideProjects", { list: shown.join(" / ") }));
    lines.push("");
  }
  if (lines.length <= 2) return null;
  lines.push(lbl3("inject.end"));
  lines.push(lbl3("inject.boundary"));
  // 0.6.38：快照注入也吃预算（默认 0 = 不限，逐位等同旧行为）。
  const fitted = budgetText(lines.join("\n").trimEnd(), o.injectMaxChars ?? 0, "长期记忆");
  return { body: fitted.text, injectedIds: injected };
}
function buildInjection(db, workspace, sessionId, _firstUserText = "", opts = {}, dir = ".dsh-meow") {
  const o = resolveRuntimeInjectOpts(workspace, dir, { ...DEFAULT_OPTS, ...opts }, "initial");
  const built = buildInjectionBody(db, o);
  if (built === null) return null;
  const text = built.body;
  if (built.injectedIds.length > 0) markInjected(workspace, sessionId, built.injectedIds, dir);
  try {
    dreamLog(
      workspace,
      dir,
      `inject-snapshot kind=initial chars=${text.length} cap=${o.injectMaxChars} source=${o.injectBudgetSource} mode=${o.injectMode} ids=${built.injectedIds.length}`
    );
  } catch {
  }
  return {
    text,
    injectedIds: built.injectedIds,
    budget: { cap: o.injectMaxChars, source: o.injectBudgetSource, mode: o.injectMode, path: o.injectBudgetPath ?? null }
  };
}
var lbl2 = (key, params) => fillTemplate(keyedValue("labels", key), params);
// [macro-fusion 0.6.59] 可选文案：缺了就用 ''，让调用方退回旧文案。
// keyedValue 缺键是抛错（那是给「必需文案」用的），但 0.6.59 加的短尾巴是**优化项**——
// 用户可能拿旧版 labels.md 覆盖过 $DSH_HOME/prompts/<lang>/，那里没有新键，
// 不能因为一句可选文案把整轮注入弄挂。
var lblSoft = (key, params) => {
  try {
    return lbl2(key, params);
  } catch {
    return "";
  }
};
var sectionTitle = (sub) => lbl2(`project.section.${sub}`);
function sortByUpdatedAt(list) {
  return [...list].sort((a, b) => (a.updated_at ?? 0) - (b.updated_at ?? 0) || a.created_at - b.created_at);
}
// [local-patch 2026-12-13 P82] 到期日过了的条目在项目页上原来和活着的一模一样：
// 检索会压它、memory_read 会说「已过期」，只有这一页装看不见。
function projectExpiryMarks(db, ids) {
  const map = /* @__PURE__ */ new Map()
  const list = [...new Set((ids ?? []).map((one) => String(one ?? "")).filter((one) => one !== ""))]
  if (list.length === 0) return map
  try {
    const marks = list.map(() => "?").join(", ")
    const rows = db.p(`SELECT memory_id, expires_at FROM memory_expiry WHERE memory_id IN (${marks})`).all(...list)
    for (const row of Array.isArray(rows) ? rows : []) {
      const at = Number(row.expires_at ?? 0)
      if (at > 0) map.set(String(row.memory_id ?? ""), at)
    }
  } catch {
    return map
  }
  return map
}
function expiryMarkOf(map, id, now = Date.now()) {
  const at = Number(map.get(String(id ?? "")) ?? 0)
  if (!(at > 0) || at > now) return ""
  const d = new Date(at)
  const when = Number.isFinite(d.getTime()) ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : ""
  return when === "" ? " · 已过期" : ` · 已过期（${when}）`
}
function fmtProjectRow(r, mark = "") {
  const abs = new Date(r.updated_at).toISOString().slice(0, 16).replace("T", " ");
  return `[${projectLabel(r.project)} : ${r.level}] [${r.id}] ${abs} [${relativeTime(r.updated_at)}]${mark}
${r.content}`;
}
function buildProjectSection(db, workspace, project, dir, opts = {}) {
  // [macro-memory 0.45.0] 项目全景也是「读」：别人的 private 不能从这里漏出去。
  const rows = db.list("project").filter((r) => projectViewIncludes(r.project, project) && !isHidden(opts.hidden, r.id));
  const ids = [];
  const render = (list, marks) => {
    for (const r of list) ids.push(r.id);
    return list.map((r) => fmtProjectRow(r, expiryMarkOf(marks, r.id))).join("\n");
  };
  const active2 = rows.filter((r) => r.status === "active");
  const done = sortByUpdatedAt(
    rows.filter((r) => r.subcategory === "todo" && r.status === "stale" && r.updated_at !== null).sort((a, b) => (b.updated_at ?? 0) - (a.updated_at ?? 0)).slice(0, 5)
  );
  const bySub = /* @__PURE__ */ new Map();
  for (const r of active2) {
    const sub = r.subcategory ?? "overview";
    const list = bySub.get(sub) ?? [];
    list.push(r);
    bySub.set(sub, list);
  }
  const sections = [];
  const projectRules = sortByUpdatedAt(
    db.list("rules").filter((r) => projectViewIncludes(r.project, project) && r.status === "active" && !isHidden(opts.hidden, r.id))
  );
  const expiryMarks = projectExpiryMarks(db, [...rows, ...projectRules].map((r) => r.id));
  if (projectRules.length > 0) {
    sections.push(`${lbl2("inject.rules")}
${render(projectRules, expiryMarks)}`);
  }
  for (const sub of PROJECT_SUBCATEGORIES) {
    if (sub === "todo") {
      const todos = sortByUpdatedAt(bySub.get("todo") ?? []);
      if (todos.length === 0 && done.length === 0) continue;
      const lines = [sectionTitle("todo")];
      if (done.length > 0) {
        lines.push(lbl2("project.todoDone"));
        for (const r of done) {
          ids.push(r.id);
          lines.push(fmtProjectRow(r, expiryMarkOf(expiryMarks, r.id)));
        }
      }
      if (todos.length > 0) {
        lines.push(lbl2("project.todoOpen"));
        for (const r of todos) {
          ids.push(r.id);
          lines.push(fmtProjectRow(r, expiryMarkOf(expiryMarks, r.id)));
        }
      }
      sections.push(lines.join("\n"));
    } else {
      const list = sortByUpdatedAt(bySub.get(sub) ?? []);
      if (list.length === 0) continue;
      sections.push(`${sectionTitle(sub)}
${render(list, expiryMarks)}`);
    }
  }
  if (sections.length === 0) return null;
  const dbPath = memoryDbPath(workspace, dir);
  const text = [
    lbl2("project.header", { name: project }),
    "",
    sections.join("\n\n"),
    "",
    "\u2014\u2014",
    "\u8BF4\u660E\uFF1A\u6B64\u5904\u53EA\u63D0\u4F9B active \u7684\u8BB0\u5FC6\u3002",
    `\u5982\u679C\u4F60\u60F3\u770B\u975E active \u6761\u76EE\uFF08archived=\u5220\u9664 / stale=\u5B8C\u7ED3\uFF09\uFF0C\u6216\u67D0\u6761\u8BB0\u5FC6\u7684\u5177\u4F53\u65F6\u95F4\u6233\uFF08\u8BB0\u5FC6\u65F6\u95F4\u6233=\u8BE5\u7A97\u53E3 dream \u5C01\u5B58\u65F6\u523B\uFF09\u3001\u8BB0\u5FC6\u6765\u6E90\uFF08source_session\uFF09\u3001\u91CD\u8981\u6027\u3001\u5173\u952E\u8BCD\u7B49\u5143\u6570\u636E\uFF0C\u53EF\u4EE5\u76F4\u63A5\u53BB\u641C\u8BB0\u5FC6\u5E93 SQLite\uFF1A${dbPath}`,
    "\uFF08\u5E93\u5185\u7ED3\u6784\uFF1A\u4E03\u5C42\u8868 soul/user/project/fact/lesson/topic/rules\uFF0C\u5B57\u6BB5\u542B id/title/content/importance/keywords/status/corrected/project/subcategory/goal/source_session/created_at/updated_at\uFF08\u8BB0\u5FC6\u65F6\u95F4\u6233=\u6700\u540E\u66F4\u65B0\u65F6\u95F4\uFF09/last_accessed_at\uFF1B\u53E6\u6709 dream_log \u6574\u7406\u7559\u75D5\u8868\u3001windows \u7A97\u53E3\u65F6\u95F4\u8868\uFF1B\u4E5F\u53EF\u6309 id \u7528 memory_read \u770B\u5355\u6761\u5B8C\u6574\u5143\u6570\u636E\uFF09",
    `\u5982\u679C\u4F60\u60F3\u4E86\u89E3\u672A\u88AB\u8BB0\u5F55\u7684\u66F4\u591A\u7EC6\u8282\uFF0C\u53EF\u4EE5\u76F4\u63A5\u53BB\u641C\u4F1A\u8BDD\u5386\u53F2\u76EE\u5F55\uFF08dsh \u7684 session \u65E5\u5FD7\uFF0C\u4F4D\u7F6E\u7531 DSH_HOME \u51B3\u5B9A\uFF0C\u9ED8\u8BA4 ~/.dsh/sessions\uFF0C\u55B5\u7248\u4E3A dsh-home/sessions\uFF09\uFF0C\u6309\u4F1A\u8BDD id \u67E5\u539F\u59CB\u8BB0\u5F55\u3002`
  ].join("\n");
  // 0.6.38：项目全景最容易撑爆上下文（六子类全量），也吃预算。
  const cap = Number.isFinite(opts.injectMaxChars) ? opts.injectMaxChars : 0;
  return { text: budgetText(text, cap, project).text, ids };
}
function buildProjectSectionText(db, workspace, project, dir = ".dsh-meow", opts = {}) {
  return buildProjectSection(db, workspace, project, dir, opts)?.text ?? null;
}
function fmtWrittenPointer(r, titleMax) {
  const raw = String(r.title || r.content || "").replace(/\s+/g, " ").trim();
  const max = Number.isFinite(titleMax) ? Math.max(1, Math.floor(titleMax)) : 40;
  const short = raw.length > max ? `${raw.slice(0, max)}…` : raw;
  return `- [${r.level}] [${r.id}] ${short}`;
}
function buildWrittenSection(db, workspace, sessionId, dir, exclude, hidden, opts = {}) {
  const ordered = [...readWritten(workspace, sessionId, dir)];
  for (const { id } of db.idsBySession(sessionId)) {
    if (!ordered.includes(id)) ordered.push(id);
  }
  const rows = [];
  for (const id of ordered) {
    if (exclude.has(id) || isHidden(hidden, id)) continue;
    const found = db.findById(id);
    if (!found || found.row.status !== "active") continue;
    rows.push(found.row);
  }
  const kept = rows.slice(-MAX_REINJECT_WRITTEN);
  if (kept.length === 0) return null;
  const mode = opts.reinjectMode === "full" ? "full" : "lean";
  const fullCount = mode === "full" ? kept.length : Math.min(REINJECT_WRITTEN_FULL, kept.length);
  const recent = kept.slice(kept.length - fullCount);
  const older = kept.slice(0, kept.length - fullCount);
  const lines = [
    lbl2("inject.sectionFormat", { label: lbl2("inject.writtenSection") }),
    lbl2("inject.writtenIntro")
  ];
  if (older.length > 0) {
    const note = lblSoft("inject.writtenOlder");
    if (note) lines.push(note);
    lines.push(...older.map((r) => fmtWrittenPointer(r, opts.titleMax)));
  }
  lines.push(...recent.map(fmtProjectRow));
  return { text: lines.join("\n"), ids: kept.map((r) => r.id) };
}
function buildProjectManifest(db, projects, opts = {}) {
  const rows = db.list("project").filter((r) => r.status === "active" && !isHidden(opts.hidden, r.id));
  const byProject = /* @__PURE__ */ new Map();
  for (const r of rows) {
    for (const name of projectList(r.project)) {
      const list = byProject.get(name) ?? [];
      list.push(r);
      byProject.set(name, list);
    }
  }
  const titleMax = Number.isFinite(opts.titleMax) ? Math.max(1, Math.floor(opts.titleMax)) : 40;
  const lines = [];
  const seen = /* @__PURE__ */ new Set();
  for (const project of projects) {
    if (seen.has(project)) continue;
    seen.add(project);
    const list = byProject.get(project);
    if (list === void 0 || list.length === 0) continue;
    const latest = [...list].sort((a, b) => (b.updated_at ?? 0) - (a.updated_at ?? 0) || (b.created_at ?? 0) - (a.created_at ?? 0))[0];
    const raw = String(latest.title ?? latest.content ?? "").replace(/\s+/g, " ").trim();
    const title = raw.length > titleMax ? raw.slice(0, titleMax) + "\u2026" : raw;
    lines.push(`- ${project} \xB7 ${list.length}${title ? " \xB7 " + title : ""}`);
  }
  if (lines.length === 0) return null;
  const heading = lblSoft("inject.reinjectManifest") || lbl2("inject.guide");
  return { text: [heading, ...lines].join("\n"), projects: lines.length };
}
function buildReinjection(db, workspace, sessionId, projects, opts = {}, dir = ".dsh-meow") {
  const o = resolveRuntimeInjectOpts(workspace, dir, { ...DEFAULT_OPTS, ...opts }, "replay");
  if (o.injectMode === "compiler") return buildCompilerReinjection(db, workspace, sessionId, projects, o, dir);
  const snapshot = buildInjectionBody(db, o);
  const projectTexts = [];
  const projectIds = /* @__PURE__ */ new Set();
  let manifest = null;
  const mode = o.reinjectMode === "full" ? "full" : "lean";
  if (mode === "full") {
    for (const project of projects) {
      const built = buildProjectSection(db, workspace, project, dir, o);
      if (built !== null) {
        projectTexts.push(built.text);
        for (const id of built.ids) projectIds.add(id);
      }
    }
  } else {
    const queried = Array.isArray(projects) ? projects.filter((p) => typeof p === "string" && p.length > 0) : [];
    const stored = getCurrentProject(workspace, sessionId, dir);
    const current = typeof o.currentProject === "string" && o.currentProject.length > 0 ? o.currentProject : stored;
    const primary = current || queried[queried.length - 1] || null;
    const ordered = [...new Set([primary, ...queried].filter(Boolean))];
    let chosen = null;
    let built = null;
    for (const project of ordered) {
      const candidate = buildProjectSection(db, workspace, project, dir, o);
      if (candidate !== null) {
        chosen = project;
        built = candidate;
        break;
      }
    }
    if (built !== null) {
      projectTexts.push(built.text);
      for (const id of built.ids) projectIds.add(id);
    }
    manifest = buildProjectManifest(db, ordered.filter((p) => p !== chosen).reverse(), o);
  }
  const written = buildWrittenSection(db, workspace, sessionId, dir, /* @__PURE__ */ new Set([...snapshot?.injectedIds ?? [], ...projectIds]), o.hidden, o);
  if (snapshot === null && projectTexts.length === 0 && manifest === null && written === null) return null;
  const lines = [];
  if (snapshot !== null) {
    lines.push(snapshot.body);
    lines.push("");
  }
  if (projectTexts.length > 0 || manifest !== null || written !== null) {
    lines.push(lbl2("inject.sectionFormat", { label: lbl2("inject.reinjectSection") }));
    lines.push(lbl2("inject.reinjectIntro"));
    lines.push("");
    if (projectTexts.length > 0) {
      lines.push(projectTexts.join("\n\n"));
      lines.push("");
    }
    if (manifest !== null) {
      lines.push(manifest.text);
      lines.push("");
    }
  }
  if (written !== null) {
    lines.push(written.text);
    lines.push("");
  }
  lines.push(lbl2("inject.boundary"));
  const text = budgetText(lines.join("\n").trimEnd(), o.injectMaxChars ?? 0, "重放注入").text;
  const replayedIds = [...new Set([...snapshot?.injectedIds ?? [], ...projectIds, ...written?.ids ?? []])];
  if (replayedIds.length > 0) markInjected(workspace, sessionId, replayedIds, dir);
  try {
    dreamLog(
      workspace,
      dir,
      `inject-snapshot kind=replay chars=${text.length} cap=${o.injectMaxChars ?? 0} source=${o.injectBudgetSource} mode=${o.injectMode} ids=${replayedIds.length}`
    );
  } catch {
  }
  return {
    text,
    injectedIds: replayedIds,
    budget: { cap: o.injectMaxChars ?? 0, source: o.injectBudgetSource, mode: o.injectMode, path: o.injectBudgetPath ?? null }
  };
}
// ── 注入预算（0.6.38）────────────────────────────────────────────────────────
//
// 主人 2026-11-24 的原话：「这个插件的长期记忆长度应该在设置里面加一个 user 可以自己调配的限制
// （我是说每次长期记忆注入的时候要有的限制 当然默认可以是没有限制）……想办法优化他大文本量的
// 注入情况 不要削弱能力 能节省就节省」。
//
// 三条边界：
//   1. **默认 0 = 不限，逐位等同旧行为**：所有压缩代码都在 `cap > 0` 之后才跑，老路径一个字节不动
//      （探针 B1 对拍逐位相同）。
//   2. **只压正文，不压身份**：条目头（[项目 : level] [id] 时间）一条不丢——模型永远知道
//      「有这么一条」，要全文用 memory_read(id) 取。砍掉身份等于把记忆从「可查」降级成「不存在」，
//      那不是省 token，是丢能力。
//   3. **砍了必须自己说出来**：尾巴自述压了几条、只留头几条、没列出几条。静默变短会让模型
//      以为库里就这么多——比多花几百 token 更贵。
var INJECT_BODY_MIN = 60;
// [macro-fusion 0.6.56] 自述行让位之后，正文最低还能留多少：低于这个数就不是「一句预览」
// 而是半截字，整条不列更诚实（尾巴会报「N 条没列出」）。
var INJECT_BODY_AFTER_NOTE_MIN = 24;
var INJECT_BODY_CAP = 240;
// [macro-fusion 0.6.48] injectBodyMax 现在说得更细：它是「基准上限」，按名次分配——
// 本轮第一名拿两倍基准，其余各拿一半基准（且不低于 INJECT_BODY_MIN，否则会被整条丢掉）。
// 标定（gold 池 45 问、k=2、floor 0、默认基准 240）：均分 240/240 → 556 字 / 65.3% 正解句覆盖；
// 2 倍 / 0.6 倍 → 480/144 → 547 字 / 72.9%：少 1.7% 字、多 7.6 个点，因为多数条目本来就短，尾巴压掉的比头一条放宽花掉的多。
var INJECT_BODY_TOP_RATIO = 2;
var INJECT_BODY_TAIL_RATIO = 0.6;
var INJECT_NOTE_RESERVE = 120;
// [macro-fusion 0.6.41] 「本条还有 N 字 · 全文 memory_read("id")」那一行的预留长度（中英取长）。
var INJECT_BODY_NOTE_MAX = 56;
// ── 0.6.44：注入节奏（会话累计预算 + 同话题延续）─────────────────────────────
// 0.6.40 的 injectFloor 治的是**单轮**的浪费（「跑一下测试」「继续」也注入）。
// 剩下的浪费在**频率**上：一个会话里的追问是连续的，「注入上限怎么设 → 那默认是多少 →
// 面板在哪」这种，每轮都会命中一批**新的**相近条目，而模型上一轮刚看过同一批东西。
// 真库标定（0.6.44，824 条 / 16 条真实问句）：其中 6 问已被 0.45 闸挡掉，剩下 10 轮
// 平均 338 字——单轮体积不大，**轮次**才是账。
//
// 两道闸都只管注入、不管检索：被挡的条目照样 memory_search / memory_read 得到。
//
// 同话题判据：词面 Jaccard 的下限。**0.25 是实测出来的，不是拍的**——
// 中文二元组下，同一件事换个说法地追问，Jaccard 落在 0.09–0.60（10 组真实追问的分布：
// 0.09 / 0.20 / 0.25 / 0.273×3 / 0.286 / 0.30 / 0.455 / 0.588 / 0.60），
// 而完全不同话题的 10 组全是 0.000（交集为 0）。所以 0.25 这条线：
// 同话题召回 7/10，异话题误报 0/10。
// 不能取 0.45/0.6：那只有 1–2 组追问能命中，「注入上限怎么设 → 那默认值多少」这种
// 最典型的追问全被漏掉，闸门等于没开。真正的收口在 boost（1.3）上，不在相似度上。
var INJECT_REPEAT_SIM_DEF = 0.25;
var INJECT_REPEAT_BOOST_DEF = 1.3;
// [macro-fusion 0.6.73] 陪跑线：top2 / top1 低于这个比例就不注入（0 = 关）。标定见闸③。
var INJECT_MARGIN_RATIO_DEF = 0.2;
// 词面少于这么多条时不判同话题：短句（「继续」「好的」）的重合度本来就不可信。
var INJECT_REPEAT_MIN_TERMS = 4;
var INJECT_SENT_SPLIT = /(?<=[。！？；!?;\n])/;
var INJECT_WORD_RE = /[\u4e00-\u9fa5A-Za-z0-9_]{2,}/g;
// [macro-fusion 0.6.41] 纯疑问/虚词二元组不算证据：它们出现在任何一句里都不说明「这就是答案那一句」。
var INJECT_STOP_BI = new Set([
  "怎么", "什么", "为什", "么样", "是不", "不是", "有没", "没有", "可以", "如何",
  "哪里", "哪个", "多少", "是不", "这个", "那个", "一下", "我们", "你们", "他们",
  "现在", "还是", "就是", "因为", "所以", "如果", "但是", "然后", "这样", "那样"
]);
// 硬信息句：带数字 / 版本号 / 路径 / 反引号代码 / 箭头的句子。技术记忆里的阈值、id、命令
// 几乎都在这种句子里，摘要就算跟问句没词面重合也得留一句，否则「压完更省但答不了」。
var INJECT_HARD_RE = /[0-9]|`|\/|→|→|::/;
// [macro-fusion 0.6.41] 首句之外最多再留几句（按分取，超预算从低分的开始丢）。
var INJECT_SENT_KEEP = 2;
// 硬信息句的加权：等于「命中两三个双字词」的量级，够把纯数字句顶进候选，又不至于压过
// 真正词面重合的句子。
var INJECT_HARD_BONUS = 4;
// [macro-fusion 0.6.58] 长句接不上时「拆到分句级」的最低份量：剩下的预算够这么多字
// 才值得把一句截断塞进正文（少于这个数只剩半句话头，读不出意思反而添噪声）。
var INJECT_LONG_MIN = 60;
// ── 0.6.59：紧预算下先薄记账再薄正文 ─────────────────────────────────────────
// 0.6.56 / 0.6.57 / 0.6.58 都在抢「正文怎么省」，但真库量下来（bench18，10 问、
// 真库全量 active 条目）紧预算的账根本不在正文：cap 300 时总 2,688 字里
// 头行 917 字（≈92/问）、自述尾巴 720 字（≈72/问）、header+boundary 181 字，
// **记账占 66%，正文只有 911 字（34%）**；cap 480 记账也占 44%。
// 单条头行实测 90 字：`[dsh-macro-memory : topic] [0mwvg4hyh-…-ca3] 2026-11-25 01:29 [2 小时前]`
// ——project 17 + level + id 33 + 绝对时间 17 + 相对时间 9，比它这一条分到的正文还长。
//
// 处方两刀，都只改**记帐形态**、不动「注入了什么」：
// ① 头行分级：这一条能拿到的预算里，头行不许超过 1/3。超了先去绝对时间戳（相对时间
//    够判断新旧），还不够再去 project 段（level 保留——不同层的可信度不一样）。
// ② 尾巴换短文案：`inject.budgetTailShort` / `inject.budgetTailDropOnlyShort`，
//    只在「头 + 边界 + 尾巴」已经吃掉上限 40% 时启用；两个键缺失（用户覆盖了旧
//    labels.md）就走回长文案，绝不因为少一句标签把注入弄挂。
var INJECT_HEAD_LEAN_RATIO = 3;
var INJECT_HEAD_FULL_MIN = 40;
var INJECT_BOOKKEEP_RATIO = 0.4;
// [macro-fusion 0.6.59] 「预览档」：分不到 INJECT_BODY_MIN(60) 的条目，只要还能挤出
// 36 字就列一句，不留逐条自述（尾巴统一说「全文按 id 调 memory_read」）。
// 依据同一条：整条不列 + 尾巴报「N 条未列出」，模型连「有这么几条」都不知道；
// 36 字足够交代这条讲什么，而 id 还在头行上，要全文随时能取。
var INJECT_BODY_PREVIEW_MIN = 36;
// [macro-fusion 0.6.56] 硬切兜底：切点往回收，最多退这么多字，找一个能读断的地方。
var INJECT_CLIP_BACK = 20;
// 能当作断点的字符：中英文标点、空白。切在「，」之后比切在「{value,」中间强得多，
// 而代价只是少留十来个字——预算上限没变，只是不再把半截 token 当正文。
var INJECT_CLIP_BOUNDARY = /[，、；：。！？,.;:!?\s]/;

/**
 * 从一句话里取打分用的词。
 * [macro-fusion 0.6.41] 中文按 2-gram 展开，不再整串当一个词：汉语没有空格，
 * 「宏记忆的星图是怎么连起来的」整串当词时，条目里没有哪一句会 include 它，
 * 句级选句对中文**永远**是 0 分（旧实现因此在中文上恒退化成「只留首句」——压缩看着在跑，
 * 其实是盲的）。英文 / 数字 / 路径保持原样，另加小写形态供 case-insensitive 匹配。
 */
function injectTermsOf(text) {
  const out = []
  const seen = new Set()
  const push = (w) => {
    const k = w.toLowerCase()
    if (k.length < 2 || seen.has(k)) return
    seen.add(k)
    out.push(k)
  }
  const s = String(text ?? '')
  const m = s.match(INJECT_WORD_RE)
  if (m === null) return out
  for (const w of m) {
    const han = w.replace(/[^\u4e00-\u9fa5]/g, '')
    if (han.length === w.length && han.length >= 2) {
      if (han.length === 2) {
        if (!INJECT_STOP_BI.has(han)) push(han)
        continue
      }
      for (let i = 0; i + 2 <= han.length; i += 1) {
        const bi = han.slice(i, i + 2)
        if (!INJECT_STOP_BI.has(bi)) push(bi)
      }
      continue
    }
    push(w)
  }
  return out
}

/**
 * [macro-fusion 0.6.44] 两组词面的 Jaccard 重合度（0–1）。
 * 用词面而不是向量：这里要判的是「用户还在说同一件事吗」，词面重合足够，
 * 而且完全可复现、不需要模型调用（注入闸门在 pre-step 热路径上，不能等 LLM）。
 * 一边为空按 0 算——「没话说」不等于「话题相同」。
 */
function termOverlapOf(a, b) {
  if (a.length === 0 || b.length === 0) return 0;
  const A = new Set(a);
  const B = new Set(b);
  let both = 0;
  for (const t of A) {
    if (B.has(t)) both += 1;
  }
  const union = A.size + B.size - both;
  return union === 0 ? 0 : both / union;
}

/** 句切分：中文句末标点与换行都算句子边界；空句丢掉。 */function splitSentsOf(body) {
  const s = String(body ?? '')
  if (s.length === 0) return []
  const parts = s.split(INJECT_SENT_SPLIT)
  const out = []
  for (const p of parts) {
    const t = p.trim()
    if (t.length > 0) out.push(t)
  }
  return out
}

/** 句子与这一轮问句的重合分：命中词按长度加权（长词更值钱）。
 *  [macro-fusion 0.6.41] 两边都小写再比：injectTermsOf 现在吐小写词。 */
function sentScoreOf(sent, terms) {
  if (terms.length === 0) return 0
  const low = String(sent ?? '').toLowerCase()
  let score = 0
  for (const w of terms) if (low.includes(w)) score += w.length
  return score
}

/** 句子在本轮的值：词面重合 + 硬信息加权（见 INJECT_HARD_RE）。 */
function sentPickScore(sent, terms) {
  const sc = sentScoreOf(sent, terms)
  return INJECT_HARD_RE.test(sent) ? sc + INJECT_HARD_BONUS : sc
}

/**
 * [local-patch 2026-12-13 P26] 按码点切：硬切在 UTF-16 上做，切点正好落在代理对中间
 * 会留下半个 emoji（渲染成 \uFFFD）。往回让一个字，宁可短一位，也不输出坏字符。
 */
function safeCut(text, cap) {
  const s = String(text ?? '')
  if (cap <= 0) return ''
  if (s.length <= cap) return s
  let cut = s.slice(0, cap)
  const code = cut.charCodeAt(cut.length - 1)
  if (code >= 0xd800 && code <= 0xdbff) cut = cut.slice(0, -1)
  return cut
}

/** 按字切（找不到句边界时的兜底）：切点尽量落在标点后，切完带省略号。 */
function clipChars(text, cap) {
  const s = String(text ?? '')
  if (cap <= 0) return ''
  if (s.length <= cap) return s
  const limit = Math.max(1, cap - 1)
  let cut = safeCut(s, limit)
  // [macro-fusion 0.6.56] 硬切不许落在词中间：往回收，最多 INJECT_CLIP_BACK 字。
  const back = Math.min(cut.length - 1, INJECT_CLIP_BACK)
  for (let k = 0; k < back; k += 1) {
    if (INJECT_CLIP_BOUNDARY.test(cut[cut.length - 1 - k])) {
      cut = cut.slice(0, cut.length - k)
      break
    }
  }
  if (cut.length === 0) cut = safeCut(s, limit)
  return `${cut}…`
}

/**
 * 一条正文的预算内形态。
 * mode: full=原样 / squeeze=首句+相关句 / head=只有首句（找不到更像答案的句子）/ clip=硬切
 * cap <= 0 表示「这条不给预算」（调用方已判定预算耗尽），只返回空正文。
 *
 * [macro-fusion 0.6.41] 两条改动：
 * ① 相关句从「只留 1 句」变成「按分留 INJECT_SENT_KEEP 句」，并给带数字/路径/命令的句子加权
 *    （技术记忆里能执行的部分几乎都在这种句子里）；
 * ② 拼出来仍超上限时，从「分最低、位置最靠后」的补充句开始丢，首句永远保留——
 *    宁可少留一句，也不把首句切成半截。
 */
/** [macro-fusion 0.6.48] 一条条目本轮能占多少正文：按名次给，不平均分。
 *  第一名最可能被用上，给它两倍基准；后面的条目常常只是「旁证」，一半就够。
 *  基准 <= 0（用户显式不限）时原样返回 0，保持旧路径。 */
function rankBodyMax(base, i) {
  const b = Number.isFinite(base) ? Math.floor(base) : 0;
  if (b <= 0) return 0;
  if (i === 0) return b * INJECT_BODY_TOP_RATIO;
  return Math.max(INJECT_BODY_MIN, Math.floor(b * INJECT_BODY_TAIL_RATIO));
}

function squeezeBody(body, cap, qTerms) {
  const text = String(body ?? '')
  if (text.length === 0) return { text: '', mode: 'full' }
  if (!(cap > 0)) return { text: '', mode: 'head' }
  if (text.length <= cap) return { text, mode: 'full' }
  const sents = splitSentsOf(text)
  if (sents.length <= 1) return { text: clipChars(text, cap), mode: 'clip' }
  // [macro-fusion 0.6.56] 按预算贪心，不再「首句钉子 + 最多 INJECT_SENT_KEEP 句」。
  // 真库量出来的两个病：① 分到 88 字时，80–120 字的铺垫首句把预算吃光，正题句一句都进不来；
  // ② 分到 424 字时仍只留 3 句，**预算空着一半，内容却丢了**。
  // 现在的次序：正分句按分从高到低依次塞进预算；首句是上下文锚，装得下就留，
  // 但它会把**唯一**一句正分句挤出去时让位——铺垫句不该挤掉答案。
  const sc = sents.map((s, i) => (i === 0 ? 0 : sentPickScore(s, qTerms)))
  // [macro-fusion 0.6.57] 同一句话只说一遍：模板化长文（代码块、日志块、清单）里
  // 常出现整句重复，旧写法按「分数 × 预算」照样把同一句塞两三遍——字花了，信息没多。
  // 判重只看「去掉空白与标点之后是否逐字相同」，不做模糊合并：改写过的句子是另一句信息。
  const sentKey = (s) => s.replace(/[\s，、；：。！？,.;:!?()（）"'“”‘’《》\[\]【】]/g, '')
  const cand = []
  const taken = new Set()
  for (let i = 1; i < sents.length; i += 1) if (sc[i] > 0) cand.push(i)
  cand.sort((a, b) => sc[b] - sc[a] || a - b)
  const pick = []
  let used = 0
  const firstKey = sentKey(sents[0])
  if (sents[0].length <= cap) {
    const best = cand[0]
    const crowded = best !== undefined && sents[0].length + 1 + sents[best].length > cap
    if (!crowded) {
      pick.push(0)
      used = sents[0].length
      if (firstKey !== '') taken.add(firstKey)
    }
  }
  for (const i of cand) {
    const key = sentKey(sents[i])
    if (key === '' || taken.has(key)) continue
    const add = sents[i].length + (used > 0 ? 1 : 0)
    if (used + add > cap) continue
    pick.push(i)
    used += add
    taken.add(key)
  }
  // [macro-fusion 0.6.58] 剩下的预算别留白：这条条目里最值钱、但「整句装不下」的句子
  // （真库上常见 148–275 字的复句，而名次靠后的条目只分到 144 字预算），按分截断接在末尾。
  // 只花已经划给本条目的预算，不多要一个字；截断仍在标点后收口（clipChars）。
  let cutPiece = null
  if (used < cap) {
    for (const i of cand) {
      if (pick.includes(i)) continue
      const s = sents[i]
      const lead = used > 0 ? 1 : 0
      if (s.length + lead <= cap - used) continue
      const room = cap - used - lead
      if (room < INJECT_LONG_MIN) continue
      const key = sentKey(s)
      if (key !== '' && taken.has(key)) continue
      const piece = clipChars(s, room)
      if (piece === '') continue
      pick.push(i)
      cutPiece = { i, text: piece }
      taken.add(key)
      break
    }
  }
  if (pick.length === 0) return { text: clipChars(sents[0], cap), mode: 'clip' }
  pick.sort((a, b) => a - b)
  let out = pick.map((i) => (cutPiece && cutPiece.i === i ? cutPiece.text : sents[i])).join(' ')
  if (out.length > cap) out = clipChars(out, cap)
  const mode = pick.length > 1 ? 'squeeze' : cutPiece ? 'clip' : 'head'
  return { text: out, mode }
}

/**
 * 通用预算：把一整段文本按 `\n\n` 分段，保住头段与尾段（标题 / 说明 / 边界句），
 * 中间从尾部开始丢。用于 project 全景、重放注入这类「结构块」文本。
 *
 * 为什么保住尾段：尾段是「去哪看全文 / 这些只是参考」的指路句，丢了它，
 * 模型会把截断后的注入当成全部事实。
 */
function budgetText(text, cap, label = '') {
  const s = String(text ?? '')
  if (!(cap > 0) || s.length <= cap) return { text: s, dropped: 0, clipped: false }
  const blocks = s.split(/\n{2,}/)
  if (blocks.length <= 1) {
    const out = clipChars(s, cap)
    return { text: out, dropped: 0, clipped: true }
  }
  const head = blocks[0]
  const tailBlocks = blocks.length >= 3 ? blocks.slice(-2) : blocks.slice(-1)
  const mid = blocks.slice(1, blocks.length - tailBlocks.length)
  const tailCost = tailBlocks.reduce((a, b) => a + b.length + 2, 0)
  let rest = cap - head.length - tailCost - 2
  const kept = []
  for (const b of mid) {
    if (rest - b.length - 2 < 0) break
    kept.push(b)
    rest -= b.length + 2
  }
  const dropped = mid.length - kept.length
  const note = lbl2('inject.budgetNote', { label: label === '' ? '' : `「${label}」`, dropped, cap })
  return {
    text: [head, ...kept, ...tailBlocks, note].join('\n\n'),
    dropped,
    clipped: true
  }
}

/**
 * 命中注入的渲染器（0.6.38）：预算内拼装。`cap <= 0` 且 `injectBodyMax <= 0` 时逐位走旧拼法。
 *
 * [macro-fusion 0.6.41] 新增第二条上限 `injectBodyMax`（单条正文上限）：
 * injectMaxChars 管「整次注入的总字数」，它管「其中任何一条自己最多占多少字」。
 * 两者可以单独生效，也可以同时生效（此时单条上限取较小者）；都关掉就逐位回到 0.6.40。
 * 被摘要的条目会在正文后面紧跟一行「全文在哪」，因为压过之后模型必须知道还能 memory_read。
 *
 * @returns {{text: string, modes: string[], dropped: number, squeezed: number, heads: number, bodyCut: number, bodyMax: number}}
 */
// [macro-gain 0.58.0] lesson 三段式：把 lesson 正文按固定小标题重排成短块。
// 认出 `## 何时用` / `## 步骤` / `## 坑`（整行匹配，不做模糊猜词），拼成一行三段。
// 没这三个标题、或开关关着 → 返回 null，调用方原样走 squeezeBody（逐字等同 0.57.x）。
function lessonSectionOf(content, o) {
  const raw = String(content ?? "")
  if (raw === "") return null
  const secs = { when: [], step: [], pit: [] }
  let cur = null
  for (const line of raw.split(/\r?\n/)) {
    const h = /^\s*##\s*(何时用|步骤|坑)\s*$/.exec(line)
    if (h) {
      cur = h[1] === "何时用" ? "when" : h[1] === "步骤" ? "step" : "pit"
      continue
    }
    // 别的二级标题：这一段到此为止，里面的话不算这三段（别把「## 背景」当坑）。
    if (/^\s*##\s+\S/.test(line)) {
      cur = null
      continue
    }
    if (cur === null) continue
    const t = line.trim()
    if (t !== "") secs[cur].push(t)
  }
  if (secs.when.length === 0 && secs.step.length === 0 && secs.pit.length === 0) return null
  const clean = (s) => s.replace(/^\s*(?:[-*+]|\d+[.、)])\s+/, "").trim()
  // 裁到 n 字**含**省略号：上限差 1 就不是上限（0.6.56 起的老规矩）。
  // 下限由调用方保证（lessonSectionMax ≥ 16），所以段名不会被裁掉。
  const clip = (s, n) => (s.length > n ? s.slice(0, Math.max(0, n - 1)).trimEnd() + "…" : s)
  const parts = []
  if (secs.when.length > 0) parts.push("何时用：" + clip(clean(secs.when.join(" ")), 60))
  const steps = secs.step.map(clean).filter(Boolean).slice(0, 2)
  if (steps.length > 0) parts.push("步骤：" + steps.map((s, i) => (i === 0 ? "①" : "②") + clip(s, 40)).join(""))
  if (secs.pit.length > 0) parts.push("坑：" + secs.pit.map(clean).filter(Boolean).join("；"))
  const maxRaw = Number.isFinite(o.lessonSectionMax) ? Math.floor(o.lessonSectionMax) : LESSON_SECTION_MAX_DEF
  const max = Math.max(16, maxRaw)
  // 超预算按 坑 → 步骤 → 何时用 丢（后两段是「怎么做」，坑是「别怎么做」——先保坑）。
  let out = parts.join("；")
  while (out.length > max && parts.length > 1) {
    parts.pop()
    out = parts.join("；")
  }
  if (out.length > max) out = clip(out, max)
  return out
}
function renderHitEntries(entries, o, query) {
  const cap = Number.isFinite(o.injectMaxChars) ? o.injectMaxChars : 0
  // [macro-fusion 0.6.41] 坏值一律回默认，且这一层兜底必须在渲染器里再做一遍：
  // resolveConfig 只管「设置文件」那条路，直接调 buildHitInjection 的调用方（插件内部
  // 补注入、探针、第三方脚本）不经过它。非数字（NaN / 字符串 / null）→ 240；
  // 负数 → 0（= 显式不限）。原写法把负数原样交给 squeezeBody，会得到「正文空、
  // 只剩一条指路行」的条目——那是比整条灌进来更坏的结果。
  const bodyMaxRaw = Number.isFinite(o.injectBodyMax) ? Math.floor(o.injectBodyMax) : INJECT_BODY_MAX_DEF
  const bodyMax = bodyMaxRaw > 0 ? bodyMaxRaw : 0
  // [macro-memory 0.9.3 W7 / D10] 两道上限同样要在这里兜一遍底（理由同上）：
  // 非数字 → 默认；负数 / 0 → 0（= 显式关，等于回滚到老行为）。
  const lineCapRaw = Number.isFinite(o.injectIndexLineCap) ? Math.floor(o.injectIndexLineCap) : INJECT_INDEX_LINE_CAP_DEF
  const byteCapRaw = Number.isFinite(o.injectIndexByteCap) ? Math.floor(o.injectIndexByteCap) : INJECT_INDEX_BYTE_CAP_DEF
  const lineCap = lineCapRaw > 0 ? lineCapRaw : 0
  const byteCap = byteCapRaw > 0 ? byteCapRaw : 0
  const header = keyedValue('labels', 'inject.hitHeader')
  const boundary = lbl2('inject.boundary')
  const headLines = []
  // [macro-fusion 0.6.59] 头行三档（同一份信息，按预算瘦身）：
  //   headLines   完整：`[project : level] [id] 2026-11-25 01:29 [2 小时前]`
  //   headLean    去绝对时间（相对时间够判断新旧）
  //   headLeanest 只留 `[level] [id] [2 小时前]`（project 名太长时先让它让位）
  const headLean = []
  const headLeanest = []
  for (const e of entries) {
    const proj = projectLabel(e.project)
    const rel = e.updated_at ? ` [${relativeTime(e.updated_at)}]` : ''
    const abs = e.updated_at ? ` ${new Date(e.updated_at).toISOString().slice(0, 16).replace('T', ' ')}` : ''
    // [macro-memory 0.9.2 · W1] 档位进头行。放在 `: level` 之后、`]` 之前——
    // 主人扫一眼就看得出「这条是硬证据还是碰巧含字」，而不用自己比分数。
    // **缺档时一个字都不加**（`?? ''`）：老快照、手搓的 entries、别的调用方传的对象
    // 都可能没有这个字段，头行必须与 0.9.1 逐位相同，否则一整批既有断言会红。
    const bandTag = bandLabelOf(e.band) === '' ? '' : ` · ${bandLabelOf(e.band)}`
    headLines.push(`[${proj} : ${e.level}${bandTag}] [${e.id}]${abs}${rel}`)
    headLean.push(`[${proj} : ${e.level}${bandTag}] [${e.id}]${rel}`)
    // 最瘦一档不放档位：这一档存在的理由是「project 名太长时先让它让位」，档位是
    // 锦上添花的信息，跟 project 抢位置不划算——名字长到要瘦身时，省下的每一字都算数。
    headLeanest.push(`[${e.level}] [${e.id}]${rel}`)
  }
  if (!(cap > 0) && !(bodyMax > 0)) {
    const lines = [header]
    for (let i = 0; i < entries.length; i += 1) {
      lines.push(headLines[i])
      lines.push(String(entries[i].content ?? ''))
      lines.push('')
    }
    lines.push(boundary)
    // [macro-fusion 0.6.71] sizes：这一条正文自己占了多少字。旧写法只回「总共多少字」，
    // 于是一轮进两条时，日志能说「这一轮 240 字」，说不出「哪一条吃掉了大半」——
    // 省额度只能靠估。带上它，hit-chain 行才能按条结账（picks=id:chars:mode）。
    return { text: lines.join('\n').trimEnd(), modes: entries.map(() => 'full'), sizes: entries.map((e) => String(e.content ?? '').length), dropped: 0, squeezed: 0, heads: 0, bodyCut: 0, bodyMax: 0 }
  }
  const qTerms = injectTermsOf(query)
  const budgeted = cap > 0
  let bodyCut = 0
  // [macro-fusion 0.6.57] 拼装时的换行也要算：header\\n … + 每条块内 3 个换行 + 空块 + boundary\\n。
  // 旧值 +4 少算 2 个字，cap 240 上实测吐出 241（上限差 1 就不是上限），改 +6 留 2 字余量。
  const fixed = header.length + boundary.length + 6
  // 上限小到连「头 + 边界句 + 一句自述」都放不下：只给骨架，绝不假装注入完整。
  if (budgeted && cap <= fixed + 40) {
    return { text: clipChars(`${header}\n${boundary}`, cap), modes: [], sizes: [], dropped: entries.length, squeezed: 0, heads: 0, bodyCut: 0, bodyMax, tooSmall: true }
  }
  // 自述尾巴也算在上限里：先扣掉，宁可正文少留一句，也不许「说好 300 实际 420」。
  // [macro-fusion 0.6.56] 自述尾巴的位置也从「死留 120」改成现场量：尾巴要等正文排完
  // 才知道压了几条，所以按「条数都取最大位数」量一遍（squeezed / heads / dropped 都不会
  // 超过条数），两种尾巴取长的那条。覆盖写长了自动多留、写短了就省给正文；只有标签丢了
  // 才回 INJECT_NOTE_RESERVE 兜底——留一段没人用的预算，等于每轮白扔几十字。
  const tailWorstLong = budgeted
    ? Math.max(
        lbl2('inject.budgetTail', {
          cap,
          squeezed: entries.length,
          heads: entries.length,
          dropped: entries.length,
          id: String(entries[0]?.id ?? ''),
        }).length,
        lbl2('inject.budgetTailDropOnly', { cap, dropped: entries.length }).length,
      ) || INJECT_NOTE_RESERVE
    : 0
  // [macro-fusion 0.6.59] 尾巴也分长短：紧预算下这句话（真库实测 88 字）比正文还占地方，
  // 而它要说的就三件事——压了、漏了、全文怎么取。短文案同样三件事，字数少四成。
  // 只在「头 + 边界 + 尾巴」已经吃掉上限 40% 时启用；标签缺失（用户拿旧 labels.md 覆盖）
  // 就退回长文案：少一句文案可以，注入不许因为取不到字串就抛。
  let tailShort = false
  let tailWorst = tailWorstLong
  if (budgeted) {
    const shortWorst = Math.max(
      lblSoft('inject.budgetTailShort', { cap, squeezed: entries.length, heads: entries.length, dropped: entries.length }).length,
      lblSoft('inject.budgetTailDropOnlyShort', { cap, dropped: entries.length }).length,
    )
    if (shortWorst > 0 && shortWorst < tailWorstLong && fixed + tailWorstLong > cap * INJECT_BOOKKEEP_RATIO) {
      tailShort = true
      tailWorst = shortWorst
    }
  }
  let rest = budgeted ? cap - fixed - tailWorst : 0
  const blocks = []
  const modes = []
  // [macro-fusion 0.6.71] 与 modes 逐格对齐：这一条正文实际进了多少字（压过就是压后的长度，
  // 只给头行就是 0）。日志按条结账只用得到这个数，头行/说明行的固定开销不摊到条目头上。
  const sizes = []
  let dropped = 0
  if (budgeted && rest <= 0) {
    // 连「头 + 边界句 + 自述」都排不下：只给骨架，绝不假装注入完整。
    return { text: clipChars(`${header}\n${boundary}`, cap), modes: [], sizes: [], dropped: entries.length, squeezed: 0, heads: 0, bodyCut: 0, bodyMax, tooSmall: true }
  }
  // 单条正文上限：既要防「一条超长条目吃掉全部预算」，又不能在上限本身很宽时
  // 把每条都按 240 字硬压（那样用户调大上限也换不回正文）。所以取「上限的一半」
  // 与 240 的较大者——预算越宽，单条越能整条呈现。
  const bodyCap = budgeted ? Math.max(INJECT_BODY_CAP, Math.floor(cap * 0.5)) : 0
  for (let i = 0; i < entries.length; i += 1) {
    // [macro-fusion 0.6.59] 头行先按预算瘦身（见 INJECT_HEAD_LEAN_RATIO 注释）：
    // 这一条最多能动用的预算是 rest - 1（末尾换行），头行不许超过它的 1/3。
    // 分三档递进，永远保留 id（它是 memory_read 的唯一把手）与 level。
    let head = headLines[i]
    if (budgeted) {
      const avail = Math.max(0, rest - 1)
      const headMax = Math.max(INJECT_HEAD_FULL_MIN, Math.floor(avail / INJECT_HEAD_LEAN_RATIO))
      if (head.length > headMax) {
        if (headLean[i].length <= headMax) head = headLean[i]
        else if (headLeanest[i].length <= headMax) head = headLeanest[i]
        else head = headLean[i]
      }
    }
    const left = entries[i]
    // [macro-gain 0.58.0] 三段式只换「喂给 squeezeBody 的那份正文」：头行、id、预算分配、
    // 自述行（还有 N 字未展开）全部照旧。开关关着、或老 lesson 没有三段标题时，
    // bodySrc 就是原文，逐字等同 0.57.x。
    const lessonBody = o.lessonSection === true && left.level === 'lesson' ? lessonSectionOf(left.content, o) : null
    const bodySrc = lessonBody === null ? String(left.content ?? '') : lessonBody
    const contentLen = bodySrc.length
    let per
    if (budgeted) {
      per = Math.min(bodyCap, rest - head.length - 1)
      if (bodyMax > 0) per = Math.min(per, rankBodyMax(bodyMax, i))
      // 放不下「头 + 一句像样的正文」就整条不列——只留一个 id 的占位条目对模型几乎无用，
      // 不如把预算留给前面几条完整呈现，并把「还有 N 条」说在尾巴上。
      // [macro-fusion 0.6.59] 但 0.6.56 起头行也瘦了：紧预算下 60 字这条线本身把预算
      // 卡死在「一条都排不下」——cap 300 时 3 条候选里能列 0–1 条，剩下的全变「N 条未列出」。
      // 现在补一档「预览」：分到 36 字以上就列，正文压到一句、不留逐条自述（尾巴统一交代），
      // 让模型至少知道「这几条存在、大致讲什么」，要全文按 id 调 memory_read。
      if (per < INJECT_BODY_MIN && !(per >= INJECT_BODY_PREVIEW_MIN)) {
        dropped = entries.length - i
        break
      }
      // [macro-fusion 0.6.57] 每条正文后面那一个空块（join 成 \n\n）也是 1 个字，
      // 旧写法只扣「头 + 换行」，cap 240 上实测吐出 241——上限差 1 就不是上限。
      rest -= head.length + 2
    } else {
      // [macro-fusion 0.6.48] 只开单条上限（不设总上限）时同样按名次分配。
      per = bodyMax > 0 ? rankBodyMax(bodyMax, i) : 0
    }
    // 要摘要的条目先扣掉「全文在哪」那一行的位置，别让它把上限顶爆。
    // [macro-fusion 0.6.56] 自述行的位置以前按常量 INJECT_BODY_NOTE_MAX(56) 预留，两处都不对：
    // ①默认文案带全 id 就有 76 字，说好 300 实际 320——上限不是上限；②文案又能被
    // $DSH_HOME/prompts/<lang>/labels.md 覆盖，写得再长也还是 56 在记账。
    // 现在现场量：rest 的上界就是 contentLen（剪得再狠也剩不下更多），按「本条最坏情况」
    // 量一次；再用「最多吃掉本条一半预算」封顶，覆盖写得离谱也不会把正文挤没。
    const willCut = contentLen > per
    // [macro-fusion 0.6.58] 小上限下逐条自述是净亏：真库上 cap 240 时每条只分到 60 字，
    // 而一句「本条还有 N 字未展开」要 38–56 字——指路话把正文挤成 0，整批只剩骨架。
    // 现在的规矩：自述行要吃掉的预算超过正文的一半，就不留它，改由整批的尾巴统一交代
    // （尾巴本来就说清「压了几条、全文用各条前面的 id 调 memory_read」）。预算宽裕时照旧。
    const noteWant = willCut
      ? Math.min(
          lbl2('inject.bodyNote', { id: String(left.id ?? ''), rest: contentLen }).length,
          Math.max(INJECT_BODY_NOTE_MAX, Math.floor(per / 2))
        )
      : 0
    const keepNote = willCut && per - noteWant >= noteWant + INJECT_BODY_AFTER_NOTE_MIN && per >= INJECT_BODY_MIN
    const noteLen = keepNote ? noteWant : 0
    if (willCut) {
      const room = per - noteLen
      // 一句都装不下 → 整条不列。旧写法在这里 Math.max(INJECT_BODY_MIN, …) 保底，
      // 保底一抬就把本条推到预算之外（说好 240 实际 245）。
      if (room < INJECT_BODY_AFTER_NOTE_MIN) {
        dropped = entries.length - i
        break
      }
      per = room
    }
    const sq = squeezeBody(bodySrc, per, qTerms)
    modes.push(sq.mode)
    sizes.push(sq.text.length)
    blocks.push(head)
    if (sq.text !== '') blocks.push(sq.text)
    if (willCut) {
      bodyCut += 1
      if (keepNote) blocks.push(lbl2('inject.bodyNote', { id: String(left.id ?? ''), rest: Math.max(0, contentLen - sq.text.length) }))
    }
    blocks.push('')
    if (budgeted) {
      rest -= sq.text.length + 1
      if (willCut) rest -= noteLen + 1
      if (rest < 0) rest = 0
    }
  }
  const squeezed = modes.filter((m) => m === 'squeeze' || m === 'clip').length
  const heads = modes.filter((m) => m === 'head').length
  const lines = [header, ...blocks, boundary]
  if (budgeted) {
    const firstId = entries.find((e, i) => modes[i] === 'squeeze' || modes[i] === 'clip' || modes[i] === 'head')?.id
    // [macro-fusion 0.6.59] tailShort 选中时用短文案；万一取不到（标签缺失）就回长的，
    // 这里绝不能让 fillTemplate 收到空串之外的意外——空串会被下面的 || 兜底挡掉。
    const pick = (shortKey, longKey, params) =>
      (tailShort && lblSoft(shortKey, params)) || lbl2(longKey, params)
    if (squeezed + heads > 0) lines.push(pick('inject.budgetTailShort', 'inject.budgetTail', { cap, squeezed, heads, dropped, id: String(firstId ?? '') }))
    else if (dropped > 0) lines.push(pick('inject.budgetTailDropOnlyShort', 'inject.budgetTailDropOnly', { cap, dropped }))
  }
  // [macro-memory 0.9.3 W7 / D10] 最后一道闸：行数与字节。
  // 它必须放在**所有**既有压缩之后（squeeze / head / budget 都已经跑完），因为要量的是
  // 「真正要发出去的那份东西」有多长；也不能只看 kept，那已经是预算砍剩的条数了。
  // 超线时换成索引版：**一条一行**，条数一条不少——这就是「说全」而不是「少说」。
  if (lineCap > 0 || byteCap > 0) {
    const joined = lines.join('\n').trimEnd()
    const nowLines = joined.split('\n').length
    const nowBytes = Buffer.byteLength(joined, 'utf8')
    const overLines = lineCap > 0 && nowLines > lineCap
    const overBytes = byteCap > 0 && nowBytes > byteCap
    if (overLines || overBytes) {
      // ① 逐条压成一句（复现头行三档，索引化不改「这条是谁」）。
      const idx = renderIndexLines(entries, { headLines, headLean, headLeanest }, injectTermsOf(query))
      const indexText = [header, ...idx.blocks, boundary].join('\n').trimEnd()
      // ② 尺寸必须**量**：第一版按「每条 3 行」估，200 条时误判「不更短」而放弃，
      //   结果闸门形同虚设（读数 602 行）。只有真比现在短才接管——不为了改而改。
      const totalLines = indexText.split('\n').length
      const totalBytes = Buffer.byteLength(indexText, 'utf8')
      if (totalLines < nowLines || totalBytes < nowBytes) {
        return { text: indexText, modes: idx.modes, sizes: idx.sizes, dropped: 0, squeezed: 0, heads: 0, bodyCut: entries.length, bodyMax,
          index: true, indexLines: totalLines, indexed: entries.length, indexedLines: idx.sizes.map((n) => n),
          indexFrom: { lines: nowLines, bytes: nowBytes } }
      }
    }
  }
  return { text: lines.join('\n').trimEnd(), modes, sizes, dropped, squeezed, heads, bodyCut, bodyMax }
}

/**
 * [macro-memory 0.9.3 W7 / D10] 索引渲染：一条一行，条数守恒。
 * 为什么一行而不是「头行+正文+空行」：一组三行的话，200 条仍是 600 行，闸门等于没装。
 * 头行沿用 headLeanest（不带档位）——这一档本来就是为了「省成一行」而存在。
 */
function renderIndexLines(entries, heads, qTerms) {
  const blocks = []
  const modes = []
  const sizes = []
  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i]
    const head = heads.headLeanest[i] ?? heads.headLines[i] ?? `[${e.level}] [${e.id}]`
    const line = indexOneLine(String(e.content ?? ''), qTerms)
    blocks.push(line === '' ? head : `${head} ${line}`)
    modes.push('index')
    sizes.push(line.length)
  }
  return { blocks, lines: blocks.length, modes, sizes }
}

/**
 * [macro-memory 0.9.3 W7 / D10] 把一条正文压成「一行里还能答」的摘要。
 * 选句三档：① 首句（结论通常在最前）；② 与问句词面最合的一句；③ 首个带硬信息
 * （数字 / 路径 / 版本号 / 反引号）的句子——压完还答得出，全靠这一句。
 * 宽度预算 INJECT_INDEX_SENT + INJECT_INDEX_HARD，超出一个句子的宽度时剪一段进去
 * 而不是整句跳过：硬信息句往往比首句长，整句跳过就等于把它丢了。
 */
function indexOneLine(raw, terms) {
  const text = raw.replace(/\s+/g, ' ').trim()
  if (text === '') return ''
  const sents = text.split(INJECT_SENT_SPLIT).map((x) => x.trim()).filter((x) => x !== '')
  if (sents.length <= 1) return clipChars(text, INJECT_INDEX_SENT)
  const termSet = terms instanceof Set ? terms : new Set(Array.isArray(terms) ? terms : [])
  const pick = [0]
  let best = -1
  let bestScore = 0
  for (let i = 1; i < sents.length; i += 1) {
    let sc = 0
    for (const t of termSet) if (t !== '' && sents[i].includes(t)) sc += 1
    if (sc > bestScore) { bestScore = sc; best = i }
  }
  if (best >= 0) pick.push(best)
  const hardIdx = sents.findIndex((x) => INJECT_HARD_RE.test(x))
  if (hardIdx >= 0) pick.push(hardIdx)
  const out = []
  let used = 0
  for (const i of [...new Set(pick)]) {
    const one = sents[i]
    const room = INJECT_INDEX_SENT + INJECT_INDEX_HARD - used
    if (room < INJECT_INDEX_HARD) break
    out.push(one.length <= room ? one : clipChars(one, room))
    used += Math.min(one.length, room)
    if (used >= INJECT_INDEX_SENT) break
  }
  return out.join('')
}

function hitQuery(db, workspace, sessionId, userText, o, dir) {
  const seenState = readSeenFile(workspace, sessionId, dir);
  const currentProject = seenState.currentProject;
  const hitRows = [
    ...db.list("fact", { status: "active" }),
    ...db.list("lesson", { status: "active" }),
    ...db.list("rules", { status: "active" }),
    ...db.list("topic", { status: "active" })
  ].filter(
    (r) => !isHidden(o.hidden, r.id) &&
      (isGlobalScope(r.project) || currentProject !== null && projectCovers(r.project, currentProject)) &&
      r.source_session !== sessionId &&
      !seenState.injected.includes(r.id)
    // 已注入先排除再截断（#67）：先 hitTopK 后过滤，
    // [0.48.0] private 也在截断之前排除，否则它会占掉 topK、写进 seen——下一轮
    // 就算问到了可见条目，名额也已经被一条永远不该出现的记忆吃掉了。
  );
  if (hitRows.length === 0) return [];
  const query = userText.slice(0, 500);
  const docs = toDocs(hitRows).map((d) => ({
    ...d,
    // 匹配面 = 条目关键词（LLM 提取或自动 bigram；无关键词的旧条目回退内容前 100 字）。
    // [macro-fusion 0.6.6] 同 docText：keywords 缺失 / 非数组时不许在这里抛（旧条目会整批读不出来）。
    content: Array.isArray(d.keywords) && d.keywords.length > 0 ? d.keywords.join(" ") : String(d.content ?? "").slice(0, 100)
  }));
  const hits = keywordHitScore(query, docs, { k: o.hitTopK, evidence: true });
  const byId = new Map(hitRows.map((r) => [r.id, r]));
  return hits.map((h) => {
    const row = byId.get(h.id);
    // [macro-fusion 0.6.40] 把分数一起带出来：闸门要在这一条上量，渲染器不看它
    // （renderHitEntries 只读 id/level/content/project/updated_at，多带一个字段不改变输出）。
    // [macro-fusion 0.6.60] 证据同样只带出来给闸门用：n = 命中几条问句词，cover = 占问句实词的比例，
    // share = 命中词里最泛那条的库内占比。字面兜底的路没有词面可数，按 n=0 交上去。
    const ev = h._ev ?? { n: 0, cover: 0, share: 1 };
    delete h._ev;
    // [macro-memory 0.9.2 · W1] 注意：这里**故意不带 band**。分档可见的对象是工具回执
    // （memory_search），而注入路径是每一轮都要进上下文的：每条多一个·强就是
    // 常驻开销，而注入路径不做强弱推荐（那是 memory_search 的职责）。
    // 判据：probe-floor 的 F3——关闸后正文必须与旧渲染器逐字相同。
    return { id: h.id, level: h.level, content: row?.content ?? h.content, project: row?.project ?? null, updated_at: row?.updated_at ?? null, score: h.score, evidence: ev };
  });
}
/**
 * [macro-fusion 0.6.45] `dream-debug.log` 的写入口：**写之前先量体积，超了轮转一份 `.old`**。
 * 病根：这个日志每轮至少写一到两行（pre-step / hit-chain / hit-skip），从 0.6.44 起又多了四种
 * `hit-skip` 出口，而它跟 `perf.log` 不一样——`sweepHomeLogs` 只清 home 目录下的日志，
 * 项目目录里的 `dream-debug.log` 从来没人管，用久了能长到几 MB，没人会去翻。
 * 策略与 `perf.log` 一致：超 `DREAM_LOG_ROTATE_BYTES` 就 rename 成 `dream-debug.log.old`
 * （先删上一代再 rename——Windows 上 rename 到已存在的目标会抛；最多留两代），紧接着照写——
 * 轮转失败也照写，不能在写日志这一步抛。
 */
var DREAM_LOG_ROTATE_BYTES = 2 * 1024 * 1024;
function appendDreamLog(workspace, dir, line) {
  const file = join9(workspace, dir, "dream-debug.log");
  try {
    if (statSync3(file).size > DREAM_LOG_ROTATE_BYTES) {
      const oldFile = join9(workspace, dir, "dream-debug.log.old");
      // Windows 上 rename 到已存在的目标会抛，先把上一代删掉——只留两代，别攒成目录。
      try {
        unlinkSync(oldFile);
      } catch {
      }
      renameSync6(file, oldFile);
    }
  } catch {
  }
  appendFileSync2(file, line);
}
/**
 * [macro-fusion 0.6.44] 「这一轮为什么没注入」写进 dream-debug.log。
 * 节奏闸的价值全在「省掉了什么」——不记一行，用户只会看到「有时候没有记忆注入」，
 * 没法判断是闸在工作还是坏了。写盘失败一律不影响这一轮。
 */
function logHitSkip(workspace, dir, reason, extra = "") {
  try {
    appendDreamLog(workspace, dir, `[${(/* @__PURE__ */ new Date()).toISOString()}] hit-skip reason=${reason}${extra}
`);
  } catch {
  }
}

/**
 * [macro-fusion 0.6.72] 落选名单：这一轮被挡在门外的条目，`id8:score:reason`，一次最多 8 条。
 * 与 0.6.71 的 `picks=` 正好对称——那边记「进了谁、各占多少字」，这边记「谁没进、为什么」。
 * 没有这一栏时，用户看到一条记忆从不出现只能猜：分数不够？只对上单字？上一轮刚给过？
 * 被这一轮的字数上限挤掉？四种原因的对策完全不同，猜错就白改。
 * reason 四态：`literal`（只对上单字，字面兜底不算证据）/ `floor`（词面对上了但分数不到门槛）/
 * `repeat`（同话题抑制：上一轮刚给过同一批）/ `cap`（这一轮字数上限把它挤掉了）。
 * 字段缺席 = 0.6.72 以前的老日志；`-` = 这一轮没人落选，或还没走到检索就整轮放弃了。
 */
function dropsTail(drops) {
  const list = Array.isArray(drops) ? drops.filter((d) => d !== null && d !== void 0 && d.id !== null && d.id !== void 0) : [];
  if (list.length === 0) return " drops=-";
  const shown = list.slice(0, 8).map((d) => {
    const score = Number.isFinite(d.score) ? d.score.toFixed(2) : "-";
    return `${String(d.id).slice(0, 8)}:${score}:${String(d.reason || "-")}`;
  });
  return ` drops=${shown.join(",")}`;
}

// [macro-gain 0.58.0] 闸 ④：长度惩罚（P1-1）。只重排、不删人，默认关（0 = 逐位回到 0.57.x）。
// 动机：分数只看「词面对不对」，不看「要花多少字」——两条一样贴题的条目，一条 180 字、
// 一条 2,000 字，现在按分数与 id 定序，长的那条常常把短的那条挤到第二名之外。
// 罚分只有一项：超过 injectBodyMax 的部分，每字 2e-4，单个条目最多罚 0.1——这个量级
// 刻意小于一个「真相关」的分数差（实测 top1/top2 的差距中位 0.3+），所以它只在两条
// 分数几乎一样时才改变名次，不会把明显更贴题的长条目踢下去。
// 排序键：调整后分数 ↓ → 原分数 ↓ → id ↑（稳定：同分同长保持原顺序）。
function applyLengthPenalty(list, penalty, capRef) {
  const p = Number.isFinite(penalty) ? Math.max(0, Math.min(0.1, penalty)) : 0
  if (!(p > 0) || !Array.isArray(list) || list.length < 2) return list
  const ref = Number.isFinite(capRef) && capRef > 0 ? Math.floor(capRef) : INJECT_BODY_MAX_DEF
  const rows = list.map((h, i) => {
    const base = Number.isFinite(h.score) ? h.score : 0
    const over = Math.max(0, String(h.content ?? "").length - ref)
    return { h, i, base, adj: base - Math.min(p, 2e-4 * over) }
  })
  rows.sort((a, b) => {
    if (b.adj !== a.adj) return b.adj - a.adj
    if (b.base !== a.base) return b.base - a.base
    // 兜底用原下标，不按 id 重排：罚分为 0 的条目必须一个位置都不动，
    // 否则「开关打开」会顺手改掉一批本来同分同长的条目次序，那就不是只换长度了。
    return a.i - b.i
  })
  return rows.map((r) => r.h)
}
function buildHitInjectionAttempt(db, workspace, sessionId, userText, opts = {}, dir = ".dsh-meow") {
  const o = { ...DEFAULT_OPTS, ...opts };
  // [macro-fusion 0.6.72] 这一轮落选的条目（{ id, level, score, reason }）。四道闸各往里放一笔，
  // 最后由 dropsTail 写进日志：注入成功的轮写进 hit-chain，整轮被挡的轮写进 hit-skip。
  const drops = [];
  // [macro-fusion 0.6.44] 会话账本：累计注入字数 + 上一轮的词面与最高分。
  // 这里单独读一次（hitQuery 内部也读），因为要在**检索之前**判预算：到顶了就别白检索一遍。
  const seen = readSeenFile(workspace, sessionId, dir);
  const spent = Number.isFinite(seen.injectChars) ? seen.injectChars : 0;
  // 闸 ①：会话累计预算（0 = 不限，默认，逐位等同旧行为）。
  // 到顶之后整轮不注入——账已经花完，再灌就是纯消耗。模型仍然可以自己 memory_search。
  const sessionBudget = Number.isFinite(o.injectSessionBudget) ? Math.max(0, Math.floor(o.injectSessionBudget)) : 0;
  if (sessionBudget > 0 && spent >= sessionBudget) {
    logHitSkip(workspace, dir, "budget", ` spent=${spent} limit=${sessionBudget}${dropsTail(drops)}`);
    return null;
  }
  // [macro-fusion 0.6.49] 老条目放回：hitQuery 的排除名单是「本会话给过的永久拉黑」，
  // 这里先把超出窗口的条目从名单里摘掉并写回盘，它们这一轮起又能进候选。
  // 升级前注入、没盖轮次章的老账按「这一轮才给的」补章（一个窗口之后放回），不是永久拉黑。
  const reinjectTurns = Number.isFinite(o.injectReinjectTurns) ? Math.max(0, Math.floor(o.injectReinjectTurns)) : INJECT_REINJECT_TURNS_DEF;
  let released = 0;
  if (reinjectTurns > 0 && seen.injected.length > 0) {
    const round = Number.isFinite(seen.injectRound) ? seen.injectRound : 0;
    let dirty = false;
    const keep = [];
    for (const id of seen.injected) {
      const key = String(id);
      const at = seen.injectSeenAt[key];
      if (!Number.isFinite(at)) {
        seen.injectSeenAt[key] = round;
        dirty = true;
        keep.push(id);
        continue;
      }
      if (round - at <= reinjectTurns) keep.push(id);
      else released += 1;
    }
    if (released > 0) {
      seen.injected = keep;
      dirty = true;
    }
    if (dirty) {
      try {
        writeSeenFile(workspace, sessionId, seen, dir);
      } catch {
      }
    }
  }
  const fresh = hitQuery(db, workspace, sessionId, userText, o, dir);
  if (fresh.length === 0) {
    logHitSkip(workspace, dir, "empty", ` released=${released} reinject=${reinjectTurns}${dropsTail(drops)}`);
    return null;
  }
  // [macro-fusion 0.6.60] 字面兜底不算证据：单字问句（「好」「嗯」）在 keywordHitScore 里
  // 走 literalFallback，正文里恰好有那个字就能配上——真库实测「好」能配上两条、灌进 236 字
  // （bench28），而这 236 字每轮都在历史里重新计费。这类命中一条 ≥2 字的问句词都没对上
  // （evidence.n === 0），进上下文只会误导。标识符原样命中不算字面，n 按 1 记，照常放行。
  const lexical = fresh.filter((h) => h.evidence && h.evidence.n > 0);
  // [macro-fusion 0.6.72] 落选的第一种：只对上单字（字面兜底）。它们不是「分数不够」，
  // 是根本没进分数比较——对策也不同（补两字以上的词，而不是调门槛或提重要度）。
  for (const h of fresh) {
    if (!(h.evidence && h.evidence.n > 0)) drops.push({ id: h.id, level: h.level, score: h.score, reason: "literal" });
  }
  if (lexical.length === 0) {
    logHitSkip(workspace, dir, "literal", ` hits=${fresh.length}${dropsTail(drops)}`);
    return null;
  }
  // [macro-fusion 0.6.40] 命中闸门：分数不到 injectFloor 的命中不注入。
  // 病根是「有命中就注入」——keywordHitScore 没有任何下限，于是「跑一下测试」「继续」
  // 这类问句也会把 0.30~0.42 分的条目正文搬进上下文，每条被注入的正文还会留在
  // 历史里每轮重新计费。闸门只拦注入，不拦检索：被挡的条目仍是 memory_search 的候选，
  // 模型要它可以自己搜——这就是「省 token 不削能力」。
  // 被挡的条目不当成「已注入」（不写 seen、不加 hit_count）：下一轮问句真问到它时还能进来。
  // 坏值的两种待遇见 resolveConfig 的注释：非数字回默认 0.45，负数夹成 0（显式关闸）。
  const floor = Number.isFinite(o.injectFloor) ? Math.max(0, o.injectFloor) : INJECT_FLOOR_DEF;
  // [macro-fusion 0.6.60] 问句下调：同一个 0.35，对祈使句正好、对问句偏高。
  // 真库读数（bench30，floor 挡下时日志留 best=n/cover/share/score）：
  //   问句 git push 在 pwsh 里卡住怎么办    best score 0.273  ← 该给
  //   问句 记忆分层 fact lesson topic 怎么选 best score 0.289  ← 该给
  //   问句 备份目录放哪里，怎么还原          best score 0.260  ← 该给
  //   祈使 提交并推送                        best score 0.285  ← 不该给
  // 分数分不开两类，**语气**分得开：问句里「沾到一点边」往往就是想问的那件事，祈使句里沾边就是噪声。
  // 判据复用引擎既有的疑问框架抽取（stripQuestionFrame，0.2.170），不新增词表：剥得出框架词才算问句，
  // 剥不出来（含「把这个参数改成 300」这类指令、「重新跑一遍」）照旧走原 floor。
  const qRatio = Number.isFinite(o.injectQuestionFloor) ? Math.max(0, Math.min(1, o.injectQuestionFloor)) : INJECT_QUESTION_FLOOR_RATIO;
  const asked = qRatio < 1 && stripQuestionFrame(String(userText ?? "")).stripped.length > 0;
  const effFloor = asked ? floor * qRatio : floor;
  // [macro-fusion 0.6.72] 落选的第二种：词面对上了（至少两条实词或一个标识符），
  // 但分数不到这一轮的门槛。`asked` 那一档门槛是打过折的，记的是真用的那个数，
  // 否则用户按 0.35 去算对不上账。
  // 门槛比较只在这里做一次：先算出「线下那批」，记账与分流都用这一份——
  // 两处各写一遍比较，就是「账上记 X 条、实际挡 Y 条」的老毛病。
  const below = effFloor > 0 ? lexical.filter((h) => Number.isFinite(h.score) && h.score < effFloor) : [];
  for (const h of below) drops.push({ id: h.id, level: h.level, score: h.score, reason: "floor" });
  const belowSet = new Set(below);
  let kept = below.length === 0 ? lexical : lexical.filter((h) => !belowSet.has(h));
  const gated = lexical.length - kept.length;
  if (kept.length === 0) {
    // 挡下也把「差多远」留下：报被挡条目里分最高的那一条的证据读数（n/cover/share），
    // 排查时不必复跑夹具就知道是词面没命中还是命中太泛。
    let best = null;
    for (const h of lexical) if (best === null || (Number.isFinite(h.score) ? h.score : 0) > (Number.isFinite(best.score) ? best.score : 0)) best = h;
    const ev = best && best.evidence ? best.evidence : null;
    const tail = ev ? ` best=${ev.n}/${ev.cover.toFixed(2)}/share=${ev.share.toFixed(2)} score=${Number.isFinite(best.score) ? best.score.toFixed(3) : "-"}` : "";
    logHitSkip(workspace, dir, "floor", ` gated=${gated} floor=${effFloor.toFixed(2)}${asked ? " asked=1" : ""}${tail}${dropsTail(drops)}`);
    return null;
  }
  // 闸 ②：同话题延续（0.6.44）。上一轮问句与本轮词面 Jaccard ≥ injectRepeatSim 时，
  // 只放「比上一轮最好那条还明显更相关」的条目进来（分数 ≥ 上轮最高分 × boost）。
  // 注意这不是「同话题就不注入」，是「同话题只注入新信息」：模型上一轮已经看过同一批，
  // 这一轮再灌一遍相同强度的近邻就是白花。追问里真出现更贴题的条目仍照常进来。
  const sim = Number.isFinite(o.injectRepeatSim) ? o.injectRepeatSim : INJECT_REPEAT_SIM_DEF;
  const curTerms = injectTermsOf(userText);
  let repeated = 0;
  if (sim > 0 && sim <= 1 && curTerms.length >= INJECT_REPEAT_MIN_TERMS) {
    const prevTerms = seen.lastQueryTerms;
    const prevTop = Number.isFinite(seen.lastTopScore) ? seen.lastTopScore : 0;
    if (prevTerms.length >= INJECT_REPEAT_MIN_TERMS && prevTop > 0 && termOverlapOf(prevTerms, curTerms) >= sim) {
      const boost = Number.isFinite(o.injectRepeatBoost) && o.injectRepeatBoost >= 1 ? o.injectRepeatBoost : INJECT_REPEAT_BOOST_DEF;
      const bar = Math.max(floor, prevTop * boost);
      const before = kept.length;
      // [macro-fusion 0.6.72] 落选的第三种：同话题抑制。这一批上一轮刚给过同一批，
      // 再灌一遍是白花——但它也是最容易被误读成「这条记忆坏了」的那种落选，必须点名。
      kept = kept.filter((h) => {
        const ok = Number.isFinite(h.score) && h.score >= bar;
        if (!ok) drops.push({ id: h.id, level: h.level, score: h.score, reason: "repeat" });
        return ok;
      });
      repeated = before - kept.length;
    }
  }
  if (kept.length === 0) {
    // [macro-fusion 0.6.47] 闸挡下也要让账本往前走：旧写法只在「注入成功」时写
    // lastQueryTerms / lastTopScore，于是同话题一旦被挡，下一轮仍拿「上一次成功注入那一轮」
    // 的词面与最高分来比——门槛永远是那个 prevTop×1.3，话题不断就永远挡，整个会话从此静默
    // 不再注入，日志每轮一行 reason=repeat，看着像闸在正常工作。
    // 这里把「这一轮最好的候选」记成下一轮的基准：门槛跟着候选水平走，真出现更贴题的仍能进来。
    try {
      const after = readSeenFile(workspace, sessionId, dir);
      after.lastQueryTerms = curTerms.slice(0, 60);
      after.lastTopScore = Number.isFinite(fresh[0]?.score) ? fresh[0].score : 0;
      writeSeenFile(workspace, sessionId, after, dir);
    } catch {
    }
    logHitSkip(workspace, dir, "repeat", ` repeated=${repeated} sim=${sim} prevTop=${seen.lastTopScore}${dropsTail(drops)}`);
    return null;
  }
  // [macro-fusion 0.6.73] 闸 ③：陪跑线（相对门槛）。闸②管的是「同一批再灌一遍」，这一道管的是
  // 「名额被陪跑占了」：hitTopK 默认 2，每轮固定要两条；可第一名把手头这句问句解释掉之后，
  // 第二名常常只是沾了同一个泛词——它过了 floor、分数看着也不低，灌进去却是纯噪声，
  // 而那 200–400 字进了历史还要每一轮重新计费。
  // 标定（14 句真实问句 × 12 条带关键词的条目，k=3 看前两名分数）：两候选的轮次只有两种形态——
  // 第二名只沾到一个问句词时 top2/top1 = 0.04 / 0.08；两条都真相关时 0.71。0.04–0.08 与 0.71
  // 之间是空的，所以 0.2 落在这条空带里：噪声一律砍，真相关一条不误伤。
  // 与 floor 的分工：floor 是绝对门槛（够不够格），这一道是相对门槛（比第一名差多远）。
  // 保底：第一名永远留下——闸③只砍第二名及以后，不会把一轮砍成空轮。
  // 被砍的条目不当成「已注入」（不写 seen、不加 hit_count）：下一轮它成了第一名照常进来。
  const marginRatio = Number.isFinite(o.injectMarginRatio) ? Math.max(0, Math.min(1, o.injectMarginRatio)) : INJECT_MARGIN_RATIO_DEF;
  let marginCut = 0;
  if (marginRatio > 0 && kept.length > 1) {
    const top = Number.isFinite(kept[0].score) ? kept[0].score : 0;
    if (top > 0) {
      const bar = top * marginRatio;
      const beforeMargin = kept.length;
      kept = kept.filter((h, i) => {
        if (i === 0) return true;
        const ok = Number.isFinite(h.score) && h.score >= bar;
        if (!ok) drops.push({ id: h.id, level: h.level, score: h.score, reason: "margin" });
        return ok;
      });
      marginCut = beforeMargin - kept.length;
    }
  }
  // [macro-gain 0.58.0] 闸 ④：长度惩罚。位置必须在 margin 之后——margin 的判定看
  // `kept[0]`（第一名永远是锚点），在它之前重排会换掉锚点、连带改变被砍的是谁；
  // 也必须在第一轮渲染之前——渲染顺序就是名次顺序。floor 闸用的是原分，这里不回写
  // h.score（否则下一次读取会看到被罚过的分数，账就不干净了）。
  const lengthPenalty = Number.isFinite(o.injectLengthPenalty) ? Math.max(0, Math.min(0.1, o.injectLengthPenalty)) : 0
  if (lengthPenalty > 0 && kept.length > 1) {
    const capRef = Number.isFinite(o.injectBodyMax) && o.injectBodyMax > 0 ? Math.floor(o.injectBodyMax) : INJECT_BODY_MAX_DEF
    kept = applyLengthPenalty(kept, lengthPenalty, capRef)
  }
  // [macro-fusion 0.6.72] 落选的第四种要在渲染之后才能算：这一轮的字数上限把排在后面
  // 的几条挤掉了（`modes` 一格一条，长度就是真渲染出来的条数）。被挤掉的那几条不是「分数
  // 不够」也不是「看过」——它只是排在这一轮后面，调大一点额度或把条目压短就能进来。
  const pushCapped = (r) => {
    for (const h of kept.slice(r.modes.length)) drops.push({ id: h.id, level: h.level, score: h.score, reason: "cap" });
  };
  let rendered = renderHitEntries(kept, o, userText);
  // [macro-fusion 0.6.47] 骨架路径（单次上限小到连一条「像样的正文」都排不下）不再注入：
  // 只灌一行标题加一句边界句，等于每轮白烧一次上下文；而且那条路上 modes 是空数组，
  // 一条 id 都不会被记成「已注入」，下一轮把同一批再算一遍。跟「额度花光」同一个出口，
  // 日志带 cap / spent / limit，看得清是哪一道上限卡住的。
  if (kept.length > 0 && rendered.modes.length === 0) {
    pushCapped(rendered);
    logHitSkip(workspace, dir, "budget", ` cap=${Number.isFinite(o.injectMaxChars) ? o.injectMaxChars : 0} spent=${spent} limit=${sessionBudget}${dropsTail(drops)}`);
    return null;
  }
  // [macro-fusion 0.6.47] 闸①过去只判「进门」不判「出门」：预算没花完、但只剩一点点的
  // 那个回合仍会把整条注入照灌（injectMaxChars 默认 0 时连边都没有），一轮就能把上限顶穿
  // 好几倍——「已花/上限」于是只是事后读数，用户调的旋钮等于摆设。这里补上出门那道：
  // 本轮剩余额度就是本轮的硬上限，夹过之后连一条「像样的正文」都排不下，就整轮不注入
  // （与「已经到顶」同一个出口，日志同样记 reason=budget，多带一个 remain）。
  if (sessionBudget > 0 && rendered.text.length > sessionBudget - spent) {
    const remain = sessionBudget - spent;
    const clamped = renderHitEntries(kept, { ...o, injectMaxChars: remain }, userText);
    if (clamped.modes.length === 0) {
      pushCapped(clamped);
      logHitSkip(workspace, dir, "budget", ` remain=${remain} spent=${spent} limit=${sessionBudget}${dropsTail(drops)}`);
      return null;
    }
    rendered = clamped;
  }
  // [macro-fusion 0.6.72] 渲染定稿之后才数得清被挤掉的是谁（modes 的长度就是真进去的条数）。
  pushCapped(rendered);
  let text = rendered.text;
  // [macro-fusion 0.6.47] 只标「真渲染出来的那几条」：预算把后面几条挤掉时（dropped>0），
  // 旧写法照样把它们写进 seen、还照样 bumpHit——被挤掉的条目下一轮再也不出现，hit_count
  // 却当它被用过，等于「悄悄消失」。modes 是一条一格的，长度正好等于真渲染出来的条数。
  const shown = kept.slice(0, rendered.modes.length);
  const ids = shown.map((h) => h.id);
  markInjected(workspace, sessionId, ids, dir);
  for (const h of shown) db.bumpHit(h.level, h.id);
  // [local-patch 2026-12-13 P10] 过期提醒要跟着自动注入走：宏层的 memory_expiry 原来只有
  // memory_read / 检索榜会念，注入这条路什么都不说——过了截止日期的条目被当成现状灌进上下文，
  // 模型看不出「这条已经过期」。这里补一行提示（只报 id 前 8 位，不改排名、不删正文、不动 picks），
  // 表不在（没装宏层 / 老库）就静默跳过；多一次查询，与注入本身同库，可忽略。
  try {
    if (shown.length > 0) {
      const marks = shown.map(() => "?").join(",");
      const stale = db.p(`SELECT memory_id FROM memory_expiry WHERE expires_at < ? AND memory_id IN (${marks})`).all(
        Date.now(),
        ...shown.map((h) => String(h.id))
      ) ?? [];
      if (stale.length > 0) {
        // [local-patch 2026-12-16 P379] 提醒里的 id 要给 memory_read 照抄，必须唯短前缀。
        const shortOfShown = new Map(shown.map((h) => [String(h.id), uniqueShortId(db, h.level, h.id)]));
        const list = stale.slice(0, 5).map((r) => shortOfShown.get(String(r.memory_id)) ?? String(r.memory_id).slice(0, 8)).join("、");
        text = `${text}\n\n⏳ 上一段有 ${stale.length} 条已过截止日期：${list}${stale.length > 5 ? ` 等 ${stale.length} 条` : ""}（只提醒、未删除；细节用 memory_read 看）`;
      }
    }
  } catch {
  }
  // 记账：累计字数 + 这一轮的词面与最高分（下一轮判同话题用）。
  // 写盘失败不影响这一轮的注入——账少了只等于「下一轮判不准」，不该挡内容。
  try {
    const after = readSeenFile(workspace, sessionId, dir);
    after.injectChars = spent + text.length;
    after.lastQueryTerms = curTerms.slice(0, 60);
    after.lastTopScore = Number.isFinite(kept[0].score) ? kept[0].score : 0;
    // [macro-fusion 0.6.49] 给这一轮真渲染出来的条目盖轮次章：同一轮算同一轮，
    // 下一轮判「隔了几轮」就看这个差值；超窗口的按 3 倍窗口清掉，账本不无限长。
    if (reinjectTurns > 0) {
      const nextRound = (Number.isFinite(after.injectRound) ? after.injectRound : 0) + 1;
      const at = { ...after.injectSeenAt };
      for (const h of shown) at[String(h.id)] = nextRound;
      const keepTurns = Math.max(24, reinjectTurns * 3);
      for (const id of Object.keys(at)) {
        if (nextRound - at[id] > keepTurns) delete at[id];
      }
      after.injectRound = nextRound;
      after.injectSeenAt = at;
    }
    writeSeenFile(workspace, sessionId, after, dir);
  } catch {
  }
  return { text, injectedIds: ids, gated, picks: shown.map((h, i) => ({ id: h.id, level: h.level, chars: Number.isFinite(rendered.sizes?.[i]) ? rendered.sizes[i] : 0, mode: rendered.modes[i] ?? "full" })), drops, budget: { cap: o.injectMaxChars ?? 0, floor: effFloor, gated, chars: text.length, squeezed: rendered.squeezed, heads: rendered.heads, dropped: rendered.dropped, bodyMax: rendered.bodyMax ?? 0, bodyCut: rendered.bodyCut ?? 0, repeated, released, reinjectTurns, margin: marginCut, spent: spent + text.length, sessionBudget } };
}
// [local-patch 2026-12-20 P656] 没注入的轮次也推进经过的轮数；否则候选见底后 injectRound 停住，旧条目永远到不了放回窗口。
function advanceInjectIdleRound(workspace, sessionId, reinjectTurns, dir) {
  if (!(reinjectTurns > 0)) return;
  try {
    const after = readSeenFile(workspace, sessionId, dir);
    const nextRound = (Number.isFinite(after.injectRound) ? after.injectRound : 0) + 1;
    const keepTurns = Math.max(24, reinjectTurns * 3);
    const at = { ...after.injectSeenAt };
    for (const id of Object.keys(at)) {
      if (nextRound - at[id] > keepTurns) delete at[id];
    }
    after.injectRound = nextRound;
    after.injectSeenAt = at;
    writeSeenFile(workspace, sessionId, after, dir);
  } catch {
  }
}
function buildHitInjection(db, workspace, sessionId, userText, opts = {}, dir = ".dsh-meow") {
  const result = buildHitInjectionAttempt(db, workspace, sessionId, userText, opts, dir);
  if (result === null) {
    const turns = Number.isFinite(opts.injectReinjectTurns) ? Math.max(0, Math.floor(opts.injectReinjectTurns)) : INJECT_REINJECT_TURNS_DEF;
    advanceInjectIdleRound(workspace, sessionId, turns, dir);
  }
  return result;
}

// src/tools.ts
var T = (key) => keyedValue("tools", key);
var L = (key, params) => fillTemplate(keyedValue("labels", key), params);
var toolGate;
function setMemoryToolGate(gate) {
  toolGate = gate;
}
function shapeArgError(tool, field, raw, did = '什么都没做') {
  // [local-patch 2026-12-13 P149] 数组 / 数字 / 对象传进 id、project 时，以前一律说成
  // 「不能为空」——调用方明明给了东西，回执却说没给。形状不对与没给要分开说。
  const shown = Array.isArray(raw)
    ? `\u6570\u7EC4\uFF08${raw.map((one) => JSON.stringify(one)).join('\u3001')}\uFF09`
    : typeof raw
  return new Error(`${tool}\uFF1A${field} \u8981\u7ED9\u6210\u5B57\u7B26\u4E32\uFF0C\u4F60\u7ED9\u7684\u662F ${shown}\u2014\u2014\u8FD9\u8DDF\u300C\u6CA1\u7ED9\u300D\u4E0D\u662F\u4E00\u56DE\u4E8B\uFF0C\u8FD9\u6B21${did}\u3002`)
}

function refuseOrThrow(kind, exec) {
  if (toolGate === void 0) return;
  const workspace = workspaceOf(exec);
  if (workspace === void 0) return;
  const sessionId = sessionIdOf(exec);
  const refusal = kind === "read" ? toolGate.refuseRead?.(workspace, sessionId) : toolGate.refuseWrite?.(workspace, sessionId);
  if (refusal !== null && refusal !== void 0) throw new Error(refusal);
}
function describeArg(value) {
  if (typeof value === "string") return `string("${value.slice(0, 40)}")`;
  if (Array.isArray(value)) return `array(${value.length})`;
  if (value === null) return "null";
  return typeof value;
}
function normalizeKeywords(raw) {
  const out = [];
  const push = (v) => {
    const t = v.trim();
    if (t.length > 0) out.push(t);
  };
  const walk = (v) => {
    if (Array.isArray(v)) {
      for (const item of v) walk(item);
      return;
    }
    if (typeof v !== "string") return;
    const text = v.trim();
    if (text.length === 0) return;
    if (text.startsWith("[")) {
      try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) {
          walk(parsed);
          return;
        }
      } catch {
      }
      walk(text.replace(/^\[+|\]+$/g, ""));
      return;
    }
    if (/[,，、;；\n]/.test(text)) {
      for (const part of text.split(/[,，、;；\n]+/)) push(part);
      return;
    }
    push(text);
  };
  walk(raw);
  return out;
}
function coerceNumber(raw) {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : void 0;
  if (typeof raw === "string") {
    const t = raw.trim();
    if (t.length === 0) return void 0;
    const n = Number(t);
    return Number.isFinite(n) ? n : void 0;
  }
  return void 0;
}
// [local-patch 2026-12-14 P214] 空数组的 String() 是 ''，会被当成「没给」；布尔/对象 String() 非空，
// 回执却把它写成「给了一个坏数字」——形状不同，要说形状。
function argGiven(raw) {
  if (raw === void 0 || raw === null) return false;
  if (typeof raw === "string") return raw.trim().length > 0;
  return true;
}
function argKind(raw) {
  if (typeof raw === "number" && !Number.isFinite(raw)) return String(raw);
  return describeArg(raw);
}
function coerceBoolean(raw) {
  if (raw === true) return true;
  if (typeof raw === "number") return raw === 1;
  if (typeof raw === "string") return ["true", "1", "yes", "y"].includes(raw.trim().toLowerCase());
  return false;
}
// [macro-memory 0.9.0] 可见性过滤：别人的 private 条目不该出现在检索结果里。
// 集合由宿主在每次调用前算好、挂在 exec.visibility.hidden 上——meow 不认识 owner 表，
// 也不该认识：它只负责「问一句这个 id 能不能看」，谁写的、给谁看，归上层的账本管。
// ── [macro-memory 0.9.0 · PLAN §9 / P1-3] 三段召回 + RRF ──────────────────────────
// 分三段：private 是「我这个 agent 的私事」、workspace 是「这个工作区的共同事实」、
// global 是「跨工作区都成立」。三者的可比性不同——词法分的绝对刻度受池子大小与 idf 分布支配，
// 把三种条目塞进一个池子排序，等于拿三把尺子量同一张桌子。RRF 只吃名次（1/(k+rank)），
// 正是为「刻度不同、名次可比」准备的；k 沿用仓库里既有的 RRF 惯例 60。
//
// 三条硬纪律：
//   ① 只有一段非空时一个字都不改（走原 rankForSearch）：单池旧行为逐位一致，
//      既有四千多条断言多数是单 agent 单 scope，它们不该被这一刀吵醒；
//   ② 融合后把分数归一化到「榜首 = 三段里最高的那个原始榜首分」，
//      下游的 min_rel 比例、band 断崖、回执里印的分数就还是同一套量级，
//      不必为了换个排序去动十处阈值；
//   ③ 偏置只作用在本 agent 的 private 段（默认 ×1.3，private_boost: 0 关掉），
//      而且是用权重乘 RRF 贡献、不是给最终分数再乘一遍——后者会随段数变化而变味。
const SEG_RRF_K = 60;
const SEG_PRIVATE_BOOST = 1.3;

function scopeBookOf(exec) {
  const book = exec?.visibility?.scopes;
  if (!book || typeof book.get !== "function" || typeof book.size !== "number" || book.size === 0) return null;
  return book;
}

// 账本里存 8 位短 id，层表行 id 是「短 id + '-' + 32 位」——所以按前缀认（与 isHidden 同一个坑）。
function scopeOfRow(id, book) {
  if (!book) return "workspace";
  const key = String(id);
  const hit = book.get(key);
  if (hit) return hit;
  for (const [short, scope] of book) {
    if (key.startsWith(String(short))) return scope;
  }
  return "workspace";
}

// [local-patch 2026-12-14 P243] private_boost 只认 number / 数字字符串；布尔与数组经 Number() 会变成 1 / 2 生效。
function privateBoostOf(parsed) {
  const raw = parsed?.private_boost;
  if (raw === void 0 || raw === null || raw === "") return SEG_PRIVATE_BOOST;
  const n = coerceNumber(raw);
  if (n === void 0 || n < 0 || n > 10) return SEG_PRIVATE_BOOST;
  return n;
}

async function rankScoped(query, docs, opts) {
  const book = opts.scopes;
  // [macro-memory 0.17.0 · W3] `expose` 必须跟着 `pass` 走：三段召回是「分段各打一次分再融合」，
  // 每一段都是一次独立的 rankForSearch——pass 里漏一个键，关掉开关时分段路和单段路会给出
  // 两种回执形状（那种「只在某条路上生不生效」的开关，本仓 0.2.154 的 MEOW_DENSE 已吃过一次）。
  const pass = { k: opts.k, explain: opts.explain, bandKeep: opts.bandKeep, expose: opts.expose, negation: opts.negation };
  if (opts.on === false || book === null || docs.length <= 1) return rankForSearch(query, docs, pass);
  const bySeg = { personal: [], workspace: [], global: [] };
  for (const d of docs) {
    const scope = scopeOfRow(d?.id, book);
    bySeg[scope === "private" ? "personal" : scope === "global" ? "global" : "workspace"].push(d);
  }
  const live = ["personal", "workspace", "global"].filter((s) => bySeg[s].length > 0);
  if (live.length <= 1) return rankForSearch(query, docs, pass);
  const per = {};
  for (const seg of live) per[seg] = await rankForSearch(query, bySeg[seg], { ...pass, k: bySeg[seg].length });
  const boost = Number.isFinite(opts.boost) && opts.boost >= 0 ? opts.boost : SEG_PRIVATE_BOOST;
  const fused = new Map();
  for (const seg of live) {
    const weight = seg === "personal" ? boost : 1;
    const list = per[seg];
    for (let i = 0; i < list.length; i++) {
      const h = list[i];
      const key = String(h.id);
      const add = weight / (SEG_RRF_K + i + 1);
      const cur = fused.get(key);
      if (cur) { cur.rrf += add; cur.segs.push(seg); continue; }
      fused.set(key, { hit: h, rrf: add, seg, segs: [seg] });
    }
  }
  const list = [...fused.values()].sort((a, b) => (b.rrf - a.rrf) || (Number(b.hit?.score ?? 0) - Number(a.hit?.score ?? 0)));
  const head = list[0];
  const rrf0 = head && head.rrf > 0 ? head.rrf : 0;
  if (rrf0 <= 0) return list.map((x) => ({ ...x.hit }));
  const rawTop = Math.max(0, ...live.map((seg) => Number(per[seg][0]?.score ?? 0)));
  const top = rawTop > 0 ? rawTop : 1;
  return list.map((x) => ({ ...x.hit, score: (top * x.rrf) / rrf0 }));
}

function hiddenOf(exec) {
  const s = exec?.visibility?.hidden;
  return s && typeof s.has === "function" && s.size > 0 ? s : null;
}
// 账本里存的是 8 位短 id（memory_remember 回执里那个），层表里的行 id 是「短 id + '-' + 32 位」。
// 直接 has() 永远不命中，所以按前缀认——集合通常几十条，逐行比几个前缀比查表便宜。
function isHidden(set, id) {
  if (set === null || set === void 0) return false;
  const s = String(id);
  if (set.has(s)) return true;
  for (const h of set) if (s.startsWith(String(h))) return true;
  return false;
}
// [macro-memory 0.48.0] dream_log 没有 id 列，只有 summary/note/changes 三段文本。
// private 条目的短 id 只要在任意一段里出现，这一行就整行不展示——不展示正文，也不展示
// 「有一对 private 条目在冲突」这种存在性。SQL 走 json_tree 扫 changes 里的所有文本值；
// 目标行再扫一遍同样的前缀，给「按引用读」一个明确的 hidden 态。
// [local-patch 2026-12-16 P388] mem_owner 存完整 id，旧账本才存 8 位。直接 slice(0,8) 会把
// 同前缀公开兄弟的梦境账一起藏掉；用全库唯短前缀，旧 8 位引用只在不接 id 字符时认。
function dreamGlobEsc(s) {
  let out = "";
  for (const ch of String(s)) {
    if (ch === "*" || ch === "?" || ch === "[") out += `[${ch}]`;
    else if (ch === "]") out += "[]]";
    else out += ch;
  }
  return out;
}
function dreamHiddenKeys(db, hidden) {
  const set = hidden && typeof hidden.has === "function" && hidden.size > 0 ? hidden : null;
  if (set === null) return [];
  const keys = [];
  for (const id of set) {
    const full = String(id ?? "");
    if (full === "") continue;
    const bare = full.slice(0, 8);
    let key = bare;
    if (db && typeof db.p === "function" && full.length > 8) {
      try { key = uniqueShortId(db, "", full, 8); } catch { key = bare; }
    }
    keys.push({ key, bare, legacy: key.length > 8 });
  }
  return keys;
}
function dreamTextMatch(expr, k, args) {
  let s = `instr(${expr}, ?) > 0`;
  args.push(k.key);
  if (k.legacy) {
    s += ` OR ${expr} GLOB ? OR ${expr} GLOB ?`;
    args.push(`*${dreamGlobEsc(k.bare)}[^0-9a-z-]*`, `*${dreamGlobEsc(k.bare)}`);
  }
  return `(${s})`;
}
function dreamHiddenSql(hidden, prefix = "", db = null) {
  const keys = dreamHiddenKeys(db, hidden);
  if (keys.length === 0) return { sql: "", args: [] };
  const bits = [];
  const args = [];
  for (const k of keys) {
    bits.push(
      `(${dreamTextMatch(`${prefix}summary`, k, args)} OR ${dreamTextMatch(`${prefix}note`, k, args)} OR EXISTS (` +
        `SELECT 1 FROM json_tree(CASE WHEN json_valid(${prefix}changes) THEN ${prefix}changes ELSE '{}' END) AS jt ` +
        `WHERE jt.type = 'text' AND ${dreamTextMatch("jt.value", k, args)}))`,
    );
  }
  return { sql: `NOT (${bits.join(" OR ")})`, args };
}
function dreamTextHasHidden(text, k) {
  if (text.includes(k.key)) return true;
  if (!k.legacy) return false;
  let from = 0;
  while (true) {
    const at = text.indexOf(k.bare, from);
    if (at < 0) return false;
    const next = text.charAt(at + k.bare.length);
    if (next === "" || !/[0-9a-z-]/.test(next)) return true;
    from = at + k.bare.length;
  }
}
function dreamRowHidden(row, hidden, db = null) {
  const keys = dreamHiddenKeys(db, hidden);
  if (keys.length === 0 || !row) return false;
  const text = `${row.summary ?? ""}\n${row.note ?? ""}\n${JSON.stringify(row.changes ?? null)}`;
  for (const k of keys) if (dreamTextHasHidden(text, k)) return true;
  return false;
}
function filterSearchable(rows, opts) {
  return rows.filter((r) => {
    if (opts.project && opts.project.length > 0 && !opts.project.some((p) => projectCovers(r.project, p))) return false;
    const statuses = opts.status?.filter((s) => s !== "all") ?? [];
    if (statuses.length > 0 && !statuses.includes(r.status)) return false;
    // [0.44.0 · as_of] 「最近 N 天」的参照点也要跟着回到当时；否则回溯 query 会被今天的
    // “最近 7 天”整段砍掉，读起来成了「那时候没有这条」。
    const now = Number.isFinite(opts.now) ? opts.now : Date.now();
    if (opts.days && now - r.created_at > opts.days * 864e5) return false;
    // [macro-memory 0.9.0] 别人的 private：一行都不进候选池，也就不会被 top-k 占位。
    if (isHidden(opts.hidden, r.id)) return false;
    return true;
  });
}
function workspaceOf(exec) {
  const cwd = exec.agent?.session?.header?.cwd;
  if (typeof cwd === "string" && cwd.length > 0) return cwd;
  return getDreamWorkspace() ?? void 0;
}
function sessionIdOf(exec) {
  const header = exec.agent?.session?.header ?? {};
  const id = typeof header.id === "string" && header.id.length > 0 ? header.id : null;
  if (header.origin === "subagent" && header.parentSession !== void 0) {
    const p = header.parentSession;
    if (typeof p === "string" && p.length > 0) return p;
    if (p !== null && typeof p === "object" && typeof p.id === "string") {
      return p.id;
    }
  }
  return id;
}
function similarity(a, b) {
  return overlapOfSets(new Set(tokenize(a)), new Set(tokenize(b)));
}
var DEDUP_THRESHOLD = 0.8;
// [local-patch 2026-12-13 P24] 合并只并关键词、没有上限时，同一句话被反复改写会把词表堆到几十上百条
// （实测 40 次合并 → 49 条），之后每条回执、每次注入都跟着变长，检索也更容易被这一条吸走。到上限丢最旧的。
var KEYWORD_CAP = 24;
// [local-patch 2026-12-13 P28] 重要度原来只取整、不夹范围：importance=99 会被原样写进库，之后任何检索
// 都被这一条压住（打分是 bm25 × 重要度），importance=-5 又会把它埋到底。真库里 1–4 才是实际契约。
var IMPORTANCE_MIN = 1;
var IMPORTANCE_MAX = 4;
// [macro-fusion 0.2.88] 「同一句话存两层」：写去重只在同一层里比（db.list(level)），所以同一句
// 既写 fact 又写 lesson 会真的落下两份——实测两条分数一模一样（1.280 / 1.280）、检索时并排端出来，
// 白占一个 k 名额、同一段字要让模型读两遍。层不同不等于内容不同，这里补两处：
//   ① 写的时候扫一遍别的层，撞上了就照样写（层各有分工是合法的），但回执点名「另一层已有」；
//   ② 检索的时候把内容几乎一样的条目折叠掉（只折「逐字级重复」，改写过的不会误折），
//      折了几条写进尾注，并给 dedupe: false 看全量的出路（教训 63：收窄必须自带出口）。
// [macro-fusion 0.2.90] 两个数并排报出来之后，最常见的两种误读要当场拆掉：
// 「相似度高」被当成「同一句话」、以及「逐字重复度高」被当成「话题相同」。
// 判据用两个绝对量（≥0.50 且 repeat <0.50），不用「相差几个点」：实测长条目里嵌一句是
// cosine 0.715 / repeat 0.354（差 36 个点），近重复 0.944 / 0.808（差 14 个点），
// 而轻度重叠可能只差十几个点却同样不是同一句——「逐字连一半都对不上」更贴近要说的事。
function similarCalibNote(hits, freshHits) {
  const calib = [];
  if (freshHits.length > 0)
    calib.push(`命中里有 ${freshHits.length} 条是本会话刚写的（${freshHits.map((h) => h.level).join(" / ")}）——它们是刚才那几条，不是库里积累下来的旧账；别把「我自己刚记的」当成「已有依据」。`);
  const looksLike = hits.filter((h) => h.similarity >= 0.5 && h.repeat < 0.5);
  if (looksLike.length > 0)
    calib.push(`其中 ${looksLike.length} 条看着像、其实不是同一句：相似度 ≥0.50 但逐字重复度不到 50%（写侧要 ${Math.round(DEDUP_THRESHOLD * 100)}% 才算重复）——长条目里嵌了一句，或者只是同话题；别当成「这句话早就记过了」。`);
  const verbatim = hits.filter((h) => h.repeat >= DEDUP_THRESHOLD);
  if (verbatim.length > 0)
    calib.push(`其中 ${verbatim.length} 条逐字重复度 ≥${Math.round(DEDUP_THRESHOLD * 100)}%：写侧会判重复，多半是同一句话分别存进了两层，用 memory_update 把其中一条 status 设 archived。`);
  return calib.join(" ");
}
function crossLevelDupe(db, level, content, hiddenSet = null) {
  let best = null;
  for (const lv of LEVELS) {
    if (lv === level) continue;
    for (const r of db.list(lv, { status: "active" })) {
      // [local-patch 2026-12-13 P33] 跨层提醒只点你能看到的条目：别人的 private 不参与评分、不点名。
      if (isHidden(hiddenSet, r.id)) continue;
      const sim = similarity(r.content, content);
      if (sim >= DEDUP_THRESHOLD && (!best || sim > best.sim)) best = { id: r.id, level: lv, sim };
    }
  }
  return best;
}
// [macro-fusion 0.2.92] 短 id 只有 8 位，而 id 开头就是时间戳的 base36——同一批次里连写两条经常撞在一起
// （实测连写 BASE / NEAR 两条都截成 `0mwo1yus`）。回执 / 清单上端一个**指向两条**的短 id，等于让人拿着它
// 去 memory_update，而 update 遇到歧义前缀会直接拒绝——读起来却像「这条记忆不见了」。
// 所以凡是给人拿去改库的短 id，先用它自己在全表确认唯一：不唯一就往下延，直到能唯一定位。
function uniqueShortId(db, level, id, min = 8) {
  const full = String(id ?? "");
  if (full.length <= min) return full;
  for (let n = min; n < full.length; n++) {
    const p = full.slice(0, n);
    let hits = 0;
    for (const lv of LEVELS) {
      hits += db.p(`SELECT id FROM ${lv} WHERE substr(id, 1, ?) = ?`).all(p.length, p).length;
      if (hits > 1) break;
    }
    if (hits <= 1) return p;
  }
  return full;
}
function crossLevelNote(hit, db) {
  if (!hit) return "";
  const shortId = db === undefined ? hit.id.slice(0, 8) : uniqueShortId(db, hit.level, hit.id);
  return `另一层已有几乎一样的条目（${hit.level} ${shortId}，重复度 ${Math.round(hit.sim * 100)}%）：这条照样写下了，但同一句话存两层，检索时两条会一起冒出来、白占名额。它们若本是一件事，用 memory_update 把其中一条 status 设 archived；若两层各有分工，把措辞写开一点。`;
}
// [macro-fusion 0.2.136] 写入侧的第三件事：既不是「重复」也不是「跨层」，是「同一件事的两个版本」。
// 实测：0.2.132 / 0.2.133 / 0.2.134 / 0.2.135 四条交付态 fact，逐字重复度只有四成多——写侧不合并
// （线是 0.8）、跨层也不管，于是库里并排躺着四条「当前版本是 X」。检索时模型读到哪条算数？没答案。
// 这类不是措辞重复，是**结论互斥**，只能靠硬事实认出来：版本号（1.2.3）与日期（2026-11-21）。
// 判据刻意窄：同层、两边都有 token、且 token 集合不同、且相似度过 0.3 —— 只报「它写 A，你这次写 B」，
// 不说「可能相关」这种没有信息量的话。提醒不改库（写入照旧），出口是 supersedes / memory_update。
var CONFLICT_SIM = 0.3;
var CONFLICT_MAX = 3;
var VERSION_TOKEN = /(?:^|[^\w.])(\d+\.\d+(?:\.\d+){0,2})(?![\w.])/g;
var DATE_TOKEN = /(?:^|\D)(\d{4}-\d{2}-\d{2})(?!\d)/g;
function factTokens(text) {
  const s = String(text ?? "");
  const versions = /* @__PURE__ */ new Set();
  const dates = /* @__PURE__ */ new Set();
  let m;
  VERSION_TOKEN.lastIndex = 0;
  while (m = VERSION_TOKEN.exec(s)) versions.add(m[1]);
  DATE_TOKEN.lastIndex = 0;
  while (m = DATE_TOKEN.exec(s)) dates.add(m[1]);
  return { versions, dates };
}
function tokenDiff(a, b) {
  const only = (x, y) => [...x].filter((v) => !y.has(v));
  const mineV = only(a.versions, b.versions);
  const mineD = only(a.dates, b.dates);
  const theirsV = only(b.versions, a.versions);
  const theirsD = only(b.dates, a.dates);
  if (mineV.length > 0 && theirsV.length > 0) return { kind: "\u7248\u672C", mine: mineV, theirs: theirsV };
  if (mineD.length > 0 && theirsD.length > 0) return { kind: "\u65E5\u671F", mine: mineD, theirs: theirsD };
  return null;
}
// [macro-memory 0.19.0 · F41] 版本并存：0.18.0 与 0.19.0 两段记录逐字只差几个字符，similarity 轻松过 0.8，
// 合并就把旧版本那段「当时怎么想、读数多少」顶掉——留底表只保 3 版，检索也翻不回来。
// 判据只认硬事实：两边都写了版本号、且不是同一组 → 不合并，各存一条（旧条目继续 active）。
// [macro-fusion 0.2.49] 被流水线静默丢掉的字段必须点名。文案放在工具字面量外面：这些字每轮都随
// schema 发给模型，probe-toolsize 量的正是这份字节，不是「代码总行数」。
function updateDropped(parsed, found, importanceRaw, importanceKept, keywordsGave) {
  const has = (k) => parsed[k] !== void 0 && parsed[k] !== null;
  const dropped = [];
  // [local-patch 2026-12-13 P113] content 只给空白（或给了非字符串）时 patch 里根本没这一项，
  // 回执却落到「（只给了 id，别的字段一个都没带。）」——明明给了，只是没内容。
  if (has("content")) {
    if (typeof parsed.content === "string" && parsed.content.trim() === "") {
      dropped.push(`content（给的是「${String(parsed.content)}」——只有空白，当成没给，正文没有动）`);
    } else if (typeof parsed.content !== "string") {
      dropped.push(`content（给的是 ${typeof parsed.content}，不是字符串，正文没有动）`);
    }
  }
  // [local-patch 2026-12-13 P28] 越界的 importance 会被夹到 1–4（P28），夹过就得说，不能当没发生。
  // [local-patch 2026-12-13 P90] 带小数的 importance 会先 Math.round 再夹：2.7 → 3、2.4 → 2，
  // 原先一个字不说（remember 那边早有「不是整数」的说明，update 这条漏了）。
  if (has("importance") && importanceRaw !== void 0 && !Number.isInteger(importanceRaw)) {
    dropped.push(`importance（${String(parsed.importance)} 不是整数，按 ${importanceKept} 写进去了）`);
  } else if (has("importance") && importanceRaw !== void 0 && importanceKept !== void 0 && importanceKept !== Math.round(importanceRaw)) {
    dropped.push(`importance（${Math.round(importanceRaw)} 超出 1–4，按 ${importanceKept} 写进去了）`);
  }
  if (has("keywords") && Array.isArray(keywordsGave) && keywordsGave.length > KEYWORD_CAP) {
    dropped.push(`keywords（给了 ${keywordsGave.length} 个，只留前 ${KEYWORD_CAP} 个）`);
  }
  if (has("content") && !(typeof parsed.content === "string" && parsed.content.trim())) {
    dropped.push("content（给的是空串——整段替换会把它清空，所以这次没动它）");
  }
  // [local-patch 2026-12-14 P185] 数组 status 被 String() 印成「stale 不在 active/stale/archived 里」——念的值其实合法
  if (has("status") && typeof parsed.status !== "string") {
    dropped.push(`status（给的是 ${describeArg(parsed.status)}，不是字符串——要 active / stale / archived 里的一个）`);
  } else if (has("status") && !["active", "archived", "stale"].includes(parsed.status)) {
    dropped.push(`status（${String(parsed.status)} 不在 active/stale/archived 里）`);
  }
  if (has("importance") && importanceRaw === void 0) {
    // [local-patch 2026-12-14 P247] 对象 String() 成 [object Object]、数组 [2] 印成「2 不是数字」；按形状说清楚。
    dropped.push(`importance（给的是 ${argKind(parsed.importance)}，不是数字——要给成 1–4 的整数）`);
  }
  if (has("goal") && found.level !== "topic") {
    dropped.push(`goal（只有 topic 层有目标句，这条是 ${found.level}）`);
  }
  // [local-patch 2026-12-14 P185] 数组 project 落到「fact 层不接受项目归属」——fact 明明收字符串项目名
  if (has("project") && typeof parsed.project !== "string") {
    dropped.push(`project（给的是 ${describeArg(parsed.project)}，不是字符串——要项目名；清空归属传空串）`);
  } else if (has("project") && !(typeof parsed.project === "string" && (found.level === "project" || found.level === "fact" || found.level === "lesson" || found.level === "rules" || found.level === "topic"))) {
    dropped.push(`project（${found.level} 层不接受项目归属）`);
  }
  // [local-patch 2026-12-14 P225] 标量 keywords 以前落到「归一后是空列表 / 空数组」，形状不对被说成没给内容
  if (has("keywords") && typeof parsed.keywords !== "string" && !Array.isArray(parsed.keywords)) {
    dropped.push(`keywords（给的是 ${describeArg(parsed.keywords)}，不是数组或字符串——要给成关键词数组，或逗号分隔的文本）`);
  }
  if (has("keywords") && Array.isArray(parsed.keywords)) {
    const kwBad = parsed.keywords.reduce((n, one) => n + (typeof one === "string" ? 0 : 1), 0);
    if (kwBad > 0) dropped.push(`keywords（有 ${kwBad} 项不是字符串，没算进去；要保留就写成字符串）`);
  }
  if (has("keywords") && (typeof parsed.keywords === "string" || Array.isArray(parsed.keywords)) && normalizeKeywords(parsed.keywords).length === 0) {
    dropped.push("keywords（归一后是空列表——传空数组等于「不改」，要清空请传有意义的新词）");
  }
  return dropped;
}
// [macro-fusion 0.19.0 · F44] 就地改也会撞版本：`memory_update` 是提示词最常引导的写法，把
// `版本 0.18.0：…` 整段换成 0.19.0，旧版那段当场消失——F41 只挡住了 remember 的合并路径。
// 规则同一条硬事实、但判据更窄：只认带「版本/版/v」标记的三段式版本号（`0.2.135 交付态`
// 这种状态快照不算——照它拦会打断取代链/冲突雷达/状态降权三条路）。命中就不覆盖，新版本另建一条。
// 放在工具字面量外面：这段逻辑若写在 execute 里，会把整字面量顶过体积粗胖线。
function versionSplitUpdate(db, found, patch, sessionId) {
  if (typeof patch.content !== "string" || !labelVersionsDiffer(found.row.content, patch.content)) return null;
  const row = db.insert({
    level: found.level,
    content: patch.content,
    project: patch.project !== void 0 ? patch.project : found.row.project,
    subcategory: found.row.subcategory,
    goal: patch.goal !== void 0 ? patch.goal : found.row.goal,
    importance: patch.importance !== void 0 ? patch.importance : found.row.importance,
    // [0.77.0 · P595] 另存的是新版本行，显式状态要落在新行；未指定时保持默认 active，不继承旧条。
    status: patch.status !== void 0 ? patch.status : "active",
    corrected: found.row.corrected,
    keywords: patch.keywords !== void 0 ? patch.keywords : found.row.keywords,
    // [0.77.0 · P596] 版本另存仍是同一条记忆的新版本；长文归属与旧标题属于上下文，不随新正文另起一篇。
    title: found.row.title,
    doc_id: found.row.doc_id,
    doc_title: found.row.doc_title,
    source_session: sessionId
  });
  const old8 = uniqueShortId(db, found.level, found.row.id);
  const new8 = uniqueShortId(db, found.level, row.id);
  const fromV = [...semverTokens(found.row.content)].join("/");
  const toV = [...semverTokens(patch.content)].join("/");
  return {
    id: row.id,
    note: `版本并存：没有覆盖 ${found.level} ${old8}（它写 ${fromV}），新版本 ${toV} 另存为 ${new8}——按「历史版本不覆写」，旧条一字未动、两条都在库里；读 ${old8} 能看到「版本沿革」把 ${new8} 串出来。真要就地改旧条，先把两边的版本号写成同一个。`
  };
}
// [macro-fusion 0.19.0 · F44] 只认「带版本标记」的三段式版本号：`版本 0.18.0` / `0.18.0 版` / `v0.18.0`。
// 为什么不复用 semverTokens：它把 `0.2.135` 这种交付态快照也算版本，于是普通的「把状态改成新数」
// 会被误判成版本迭代——取代链、冲突雷达、状态降权三条路都会被截断（probe-fusion 的 RL/RM/RP 十二红）。
function versionLabelTokens(text) {
  const out = new Set();
  for (const m of String(text).matchAll(/(?:版本|版|ver\.?|v)\s*(\d+\.\d+\.\d+)|(\d+\.\d+\.\d+)\s*版/gi)) {
    out.add(m[1] ?? m[2]);
  }
  return out;
}
function labelVersionsDiffer(a, b) {
  const va = versionLabelTokens(a);
  const vb = versionLabelTokens(b);
  if (va.size === 0 || vb.size === 0) return false;
  for (const v of va) if (!vb.has(v)) return true;
  for (const v of vb) if (!va.has(v)) return true;
  return false;
}
function versionsDiffer(a, b) {  const va = semverTokens(a);
  const vb = semverTokens(b);
  if (va.size === 0 || vb.size === 0) return false;
  for (const v of va) if (!vb.has(v)) return true;
  for (const v of vb) if (!va.has(v)) return true;
  return false;
}
// 只认「三段式」版本号：factTokens 的 VERSION_TOKEN 是 \d+\.\d+，会把 0.4762 这种读数也当版本。
// 读数变了不该挡住去重，版本号变了才该各存一条——差别就在有没有第三段。
function semverTokens(text) {
  const out = /* @__PURE__ */ new Set();
  for (const v of factTokens(text).versions) if (/^\d+\.\d+\.\d+$/.test(v)) out.add(v);
  return out;
}
// [macro-memory 0.19.0 · F43] 版本沿革：F41 让不同版本的记录各存一条，但「读一条时看不见旁边还有几版」——
// 想回溯的人得先搜到另一条才知道它存在。读路径补一行「版本沿革」：同层、同项目、各自正文各带一个三段式
// 版本号的条目，按版本号升序排开（含本条），一条都没有就整行不出现。
// 只在「本条自己带版本号」时才列：读一条普通经验不该被版本列表打扰。
function versionSiblings(db, row, hiddenSet = null) {
  const project = String(row.project ?? "").trim();
  if (!project) return [];
  let rows;
  try {
    rows = db.list(row.level, {});
  } catch {
    return [];
  }
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    if (r.status === "archived") continue;
    // [local-patch 2026-12-13 P33] 版本沿革也是「读」：别人的 private 版本不列 id、不列标题。
    if (isHidden(hiddenSet, r.id)) continue;
    if (!projectScopesMeet(project, r.project)) continue;
    const vs = [...semverTokens(String(r.content ?? "") + " " + String(r.title ?? ""))];
    if (vs.length !== 1) continue;
    const v = parseSemver(vs[0]);
    if (v === null) continue;
    if (seen.has(vs[0])) continue;
    seen.add(vs[0]);
    out.push({ id: r.id, version: vs[0], title: r.title ?? "", self: r.id === row.id, num: v });
  }
  if (out.length < 2) return [];
  if (!out.some((x) => x.self)) return [];
  out.sort((a, b) => cmpSemver(a.num, b.num));
  return out.map((x) => ({ id: x.id, version: x.version, title: x.title, self: x.self }));
}
function conflictCandidates(rows, content, project, limit = CONFLICT_MAX) {
  const mine = factTokens(content);
  const proj = typeof project === "string" ? project.trim() : "";
  const out = [];
  for (const r of rows) {
    const rowProj = typeof r.project === "string" ? r.project.trim() : "";
    if (!projectScopesMeet(proj, rowProj)) continue;
    const sim = similarity(r.content, content);
    if (sim < CONFLICT_SIM) continue;
    const d = tokenDiff(mine, factTokens(r.content));
    if (!d) continue;
    out.push({ id: r.id, level: r.level, sim: Math.round(sim * 1e3) / 1e3, kind: d.kind, mine: d.mine, theirs: d.theirs });
  }
  out.sort((a, b) => b.sim - a.sim);
  return out.slice(0, limit);
}
// [local-patch 2026-12-13 P75] 「读数没有出处」：库里的评测数字会被当成事实引用，
// 可数字离开口径就是错的（英文纯词法 hit@1 0.4840、中文稠密打包 0.5696 是两个尺子）。
// 只认评测读数的形状（hit@N / recall@N / MRR / p50 / p95 且带小数），并要求正文里点了出处；
// 普通数字、日期、版本号不吵。
const BENCH_READ_RE = /(hit@\d+|recall@\d+|\bMRR\b|\bp50\b|\bp95\b)/i;
const BENCH_NUM_RE = /\d\.\d/;
const BENCH_SOURCE_RE = /(README|docs[\\/]|CHANGELOG|INTERNAL|BENCH-|bench-[a-z-]+\.mjs|baselines\.json|:[0-9]{1,5}\b|见\s*\S+)/;
function benchSourceNote(content) {
  const text = String(content ?? "");
  if (!BENCH_READ_RE.test(text)) return "";
  if (!BENCH_NUM_RE.test(text)) return "";
  if (BENCH_SOURCE_RE.test(text)) return "";
  return "这条里有评测读数（hit@… / MRR / recall@…），但没写是哪把尺子量的、在哪能看到。数字换一版就变（英文纯词法 hit@1 0.4840、中文稠密打包 0.5696 是两个口径），下一个人照着引用就会错——建议在正文末尾补「见 README:<行>」或「见 docs/EVAL-CLAIMS.md」，再改一次这条。";
}
function conflictWarn(list, db, mode) {
  if (!Array.isArray(list) || list.length === 0) return "";
  const kindOf = (k) => k === "\u7248\u672c" ? safeKeyed("conflict.kindVersion", "\u7248\u672c") : k === "\u65e5\u671f" ? safeKeyed("conflict.kindDate", "\u65e5\u671f") : String(k ?? "");
  const sep = safeKeyed("conflict.join", "\uff1b");
  const items = list.map((c) => {
    let short = String(c.id ?? "").slice(0, 8);
    try {
      if (db !== void 0) short = uniqueShortId(db, c.level, c.id);
    } catch {
    }
    return safeKeyed("conflict.item", "{level} {id}\uff08{kind}\uff1a\u5b83\u5199 {theirs}\uff0c\u4f60\u8fd9\u6b21\u5199 {mine}\uff09", {
      level: c.level, id: short, kind: kindOf(c.kind), theirs: (c.theirs ?? []).join("/"), mine: (c.mine ?? []).join("/")
    });
  });
  // mode="update" 说「改动落库了」，mode 缺省说「这条写下了」——同一件事在两条路上说法不同。
  if (mode === "update") {
    return safeKeyed("conflict.headUpdate", "⚠️ 改完之后，库里还有同一件事的另一种说法：{items}。这条改动照样落库了——可两个版本并排睡着，下次检索分不清该信哪个：若那些条目已被这次的信息取代，就把它们 status 设 stale（不删、可反悔；要重写时也可以用 supersedes 一次做完），别让两个版本并排睡；若是不同对象，忽略这条。", { items: items.join(sep) });
  }
  return safeKeyed("conflict.head", "\u26a0\ufe0f \u5e93\u91cc\u5df2\u6709\u540c\u4e00\u4ef6\u4e8b\u7684\u53e6\u4e00\u79cd\u8bf4\u6cd5\uff1a{items}\u3002\u8fd9\u6761\u7167\u6837\u5199\u4e0b\u4e86\u2014\u2014\u4f46\u5982\u679c\u5b83\u5df2\u88ab\u8fd9\u6b21\u7684\u4fe1\u606f\u53d6\u4ee3\uff0c\u6b63\u786e\u505a\u6cd5\u662f\u7ed9\u5b83\u4eec\u4f20 supersedes\uff08\u6216 memory_update \u628a status \u8bbe stale\uff0c\u4e0d\u5220\u3001\u53ef\u53cd\u6094\uff09\uff0c\u522b\u8ba9\u4e24\u4e2a\u7248\u672c\u5e76\u6392\u8eba\u5728\u5e93\u91cc\uff1b\u82e5\u8bf4\u7684\u662f\u4e0d\u540c\u5bf9\u8c61\uff0c\u5ffd\u7565\u8fd9\u6761\u63d0\u9192\u3002", { items: items.join(sep) });
}

// [macro-fusion 0.2.141] 折叠以前是「谁分高留谁」：同组里第一条不动，后面一律折掉。可「分高」
// 说的是措辞贴不贴，不是「这条还用不用」——一条已退位的旧说法只要写得更像提问，就能把接手它的
// 新说法折掉，回执只留一句「多半是同一句既存了 fact 又存了 lesson」。这是**把新的折了、把旧的留下**，
// 而且一声不响。现在同组里按「在用优先 → 较新优先 → 分高优先」挑一条留下，被折的逐条点名。
function foldRank(h, byId) {
  const row = byId ? byId.get(h.id) : null;
  return {
    st: statusWeight(row?.status ?? h.status),
    at: Number(row?.updated_at ?? h.updated_at ?? 0) || 0,
    sc: Number(h.score ?? 0) || 0
  };
}
function pickKeeper(members, byId) {
  return members.slice().sort((a, b) => {
    const ra = foldRank(a, byId);
    const rb = foldRank(b, byId);
    if (ra.st !== rb.st) return rb.st - ra.st;
    if (ra.at !== rb.at) return rb.at - ra.at;
    return rb.sc - ra.sc;
  })[0];
}
function foldNearDupes(hits, byId) {
  const groups = [];
  for (const h of hits) {
    const g = groups.find((one) => similarity(one.head.content ?? "", h.content ?? "") >= DEDUP_THRESHOLD);
    if (g) g.members.push(h);
    else groups.push({ head: h, members: [h] });
  }
  const keptIds = /* @__PURE__ */ new Set();
  const dropped = [];
  for (const g of groups) {
    const keep = pickKeeper(g.members, byId);
    keptIds.add(String(keep.id));
    for (const m of g.members) {
      if (String(m.id) === String(keep.id)) continue;
      dropped.push({ id: String(m.id), keep: String(keep.id), newer: foldRank(m, byId).at > foldRank(keep, byId).at });
    }
  }
  const kept = hits.filter((h) => keptIds.has(String(h.id)));
  return { kept, folded: dropped.length, dropped };
}
// [macro-fusion 0.2.87] 「合并」以前是「用这次的参数把旧条目整条覆盖一遍」：关键词被整个换掉
// （旧的一条不剩，检索就漏）、归属被搬到另一个项目（回执不提）、更短的新内容把旧细节吃掉
// （实测 78 字 → 67 字，尾句「也不许只备份配置文件」直接消失）。三处坏起来都一声不响。
// 现在合并只做加法：关键词取并集、归属冲突不动、内容变短且非逐字默认不换（overwrite: true 才换），
// 回执逐项说清「并了什么、换了什么、为什么没换」。
// 这段故意放在工具字面量外面：probe-toolsize 按源码切片量字面量体积，说明书式的长句不该算进膨胀。
// [macro-memory 0.19.0 · PLAN-HISTORY] 合并会**换掉正文**（M4 的 overwrite、M5 的变长），
// 而旧正文是「这个项目当时怎么说的」——版本迭代期最贵的就是它。所以换之前先留底：
// 一是库里的 `memory_revisions` 就是干这个的（`memory_update(restore:N)` 读它），
// 二是留底失败绝不许挡住写入（留底是保险，不是前置条件）。
const REVISION_TABLE = "memory_revisions";
const REVISION_KEEP = 3;
// [local-patch 2026-12-16 P406] 合并覆盖是 memory_revisions 的第三个写者（saveRevisionRow），
// 留底时同样要快照当时的 memory_expiry，否则 restore:N 丢旧版到期。
const REVISION_EXPIRY_TABLE = "memory_revision_expiry";
function ensureRevisionExpiryTable(db) {
  db.p(`CREATE TABLE IF NOT EXISTS ${REVISION_EXPIRY_TABLE} (
  revision_id INTEGER PRIMARY KEY,
  memory_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL DEFAULT 0,
  hint TEXT,
  source TEXT,
  saved_at INTEGER NOT NULL DEFAULT 0
)`).run();
  db.p(`CREATE INDEX IF NOT EXISTS ${REVISION_EXPIRY_TABLE}_memory ON ${REVISION_EXPIRY_TABLE}(memory_id, revision_id DESC)`).run();
}
function snapshotRevisionExpiry(db, revisionId, memoryId) {
  try {
    ensureRevisionExpiryTable(db);
    let exp = null;
    try {
      const there = db.p(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'memory_expiry'`).get()?.name;
      if (there) exp = db.p(`SELECT expires_at, hint, source, saved_at FROM memory_expiry WHERE memory_id = ?`).get(memoryId);
    } catch {}
    db.p(
      `INSERT OR REPLACE INTO ${REVISION_EXPIRY_TABLE} (revision_id, memory_id, expires_at, hint, source, saved_at) VALUES (?,?,?,?,?,?)`,
    ).run(
      revisionId,
      memoryId,
      Number(exp?.expires_at ?? 0),
      String(exp?.hint ?? ""),
      String(exp?.source ?? ""),
      Number(exp?.saved_at ?? 0),
    );
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
  return "";
}
function pruneRevisionExpiry(db, memoryId) {
  try {
    const there = db.p(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`).get(REVISION_EXPIRY_TABLE)?.name;
    if (there) {
      db.p(
        `DELETE FROM ${REVISION_EXPIRY_TABLE} WHERE memory_id = ? AND revision_id NOT IN (SELECT id FROM ${REVISION_TABLE} WHERE memory_id = ?)`,
      ).run(memoryId, memoryId);
    }
  } catch {}
}
function ensureRevisionTable(db) {
  db.p(`CREATE TABLE IF NOT EXISTS ${REVISION_TABLE} (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  memory_id TEXT NOT NULL,
  level TEXT,
  title TEXT,
  content TEXT NOT NULL,
  reason TEXT,
  saved_at INTEGER NOT NULL
)`).run();
  // [0.36.0 · R49] 三处读取都是 `WHERE memory_id=? ORDER BY id DESC [LIMIT n]`。
  // 单列 (memory_id) 索引能定位，但排序还得进临时 B 树；复合 (memory_id, id DESC) 直接顺着索引取。
  // 先建新的再删旧的：任何时刻至少有一把可用，老库开一次就完成迁移。
  db.p(`CREATE INDEX IF NOT EXISTS ${REVISION_TABLE}_memory_id_id ON ${REVISION_TABLE}(memory_id, id DESC)`).run();
  db.p(`DROP INDEX IF EXISTS ${REVISION_TABLE}_memory_id`).run();
}
function saveRevisionRow(db, row) {
  const want = String(row?.id ?? "").trim();
  const body = String(row?.content ?? "");
  if (want === "" || body === "") return { kept: 0, snapshotFailed: "" };
  ensureRevisionTable(db);
  const newest = db.p(`SELECT content FROM ${REVISION_TABLE} WHERE memory_id = ? ORDER BY id DESC LIMIT 1`).get(want);
  if (newest && String(newest.content ?? "") === body) {
    const same = db.p(`SELECT COUNT(*) AS n FROM ${REVISION_TABLE} WHERE memory_id = ?`).get(want);
    return { kept: Number(same?.n ?? 0), snapshotFailed: "" };
  }
  const inserted = db.p(`INSERT INTO ${REVISION_TABLE} (memory_id, level, title, content, reason, saved_at) VALUES (?,?,?,?,?,?)`).run(
    want,
    String(row?.level ?? ""),
    String(row?.title ?? ""),
    body,
    String(row?.reason ?? ""),
    Date.now(),
  );
  const revisionId = Number(inserted?.lastInsertRowid ?? 0);
  const snapshotFailed = revisionId > 0 ? snapshotRevisionExpiry(db, revisionId, want) : "";
  db.p(
    `DELETE FROM ${REVISION_TABLE} WHERE memory_id = ? AND id NOT IN (SELECT id FROM ${REVISION_TABLE} WHERE memory_id = ? ORDER BY id DESC LIMIT ${REVISION_KEEP})`,
  ).run(want, want);
  pruneRevisionExpiry(db, want);
  const kept = db.p(`SELECT COUNT(*) AS n FROM ${REVISION_TABLE} WHERE memory_id = ?`).get(want);
  return { kept: Number(kept?.n ?? 0), snapshotFailed };
}
// [0.44.0 · 时间有效版本] 旁表：只记「这条记忆在某段时间里是什么样」。
// 不挂在七层主表上、不复制所有条目：只有**语义字段真的改过**才落一行 baseline + 一行新版；
// 没改过的条目由 validityHistory() 用当前行合成一条虚拟首版（valid_from=created_at）。
// 这样老库不需要迁移，10,000 条的库也不会因为发一次版就翻倍；代价是「改之前」的版本
// 只有第一次改动时才补出来，而它用的正是改动前那一行，正文不会丢。
const VALIDITY_TABLE = "memory_validity";
const VALIDITY_FIELDS = [
  "id", "level", "title", "content", "keywords", "project", "subcategory", "goal",
  "status", "importance", "corrected", "source_session", "hit_count",
  "created_at", "updated_at", "last_accessed_at",
];
const VALIDITY_SEMANTIC = [
  "content", "title", "status", "importance", "keywords", "project",
  "subcategory", "goal", "corrected",
];
function validityDocOf(row) {
  const doc = {};
  for (const key of VALIDITY_FIELDS) {
    if (row?.[key] !== void 0) doc[key] = row[key];
  }
  return JSON.stringify(doc);
}
function validityTableThere(db) {
  try {
    return Boolean(db.p(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`).get(VALIDITY_TABLE)?.name);
  } catch {
    return false;
  }
}
function ensureValidityTable(db) {
  if (db.__validityReady === true) return;
  db.p(`CREATE TABLE IF NOT EXISTS ${VALIDITY_TABLE} (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  memory_id TEXT NOT NULL,
  level TEXT,
  valid_from INTEGER NOT NULL,
  valid_until INTEGER,
  doc TEXT NOT NULL,
  reason TEXT,
  saved_at INTEGER NOT NULL
)`).run();
  db.p(`CREATE INDEX IF NOT EXISTS ${VALIDITY_TABLE}_memory_from ON ${VALIDITY_TABLE}(memory_id, valid_from DESC, id DESC)`).run();
  try {
    Object.defineProperty(db, "__validityReady", { value: true, enumerable: false, configurable: true, writable: true });
  } catch {
    db.__validityReady = true;
  }
}
function validityMemoryRow(db, id) {
  const want = String(id ?? "").trim();
  if (want === "") return null;
  for (const level of LEVELS) {
    const raw = db.p(`SELECT * FROM ${level} WHERE id = ?`).get(want);
    if (raw) return { row: db.fromRow(level, raw), level };
  }
  return null;
}
function validityRowsOf(db, id, ensure = true) {
  const want = String(id ?? "").trim();
  if (want === "") return [];
  if (!ensure && !validityTableThere(db)) return [];
  if (ensure) ensureValidityTable(db);
  const rows = db.p(`SELECT * FROM ${VALIDITY_TABLE} WHERE memory_id = ? ORDER BY valid_from ASC, id ASC`).all(want);
  return rows.map((one) => {
    let doc = {};
    try {
      doc = JSON.parse(String(one.doc ?? "{}"));
    } catch {
      doc = {};
    }
    return {
      ...doc,
      id: String(doc.id ?? want),
      level: String(doc.level ?? one.level ?? ""),
      valid_from: Number(one.valid_from) || 0,
      valid_until: one.valid_until === null || one.valid_until === void 0 ? null : Number(one.valid_until) || 0,
      virtual: false,
      reason: String(one.reason ?? ""),
    };
  });
}
/** 全部版本区间（旧→新）。没有版本账的条目返回一条虚拟首版，不写库。 */
function validityHistory(db, id, opts = {}) {
  const ensure = opts.ensure !== false;
  const rows = validityRowsOf(db, id, ensure);
  if (rows.length > 0) return rows;
  if (opts.virtual === false) return [];
  const found = validityMemoryRow(db, id);
  if (!found) return [];
  const row = found.row;
  return [{
    ...row,
    level: String(row.level ?? found.level),
    valid_from: Number(row.created_at) || 0,
    valid_until: null,
    virtual: true,
    reason: "created",
  }];
}

// [local-patch 2026-12-13 P76] 历史能写不能看：每次改动都会闭合旧区间、开新行（memory_validity），
// 但在此之前只有 memory_update(restore:N) 这一条盲退路——人看不到 N 是哪一版、哪一句。
// memory_read(history:true) 把区间读成时间线（最多 HISTORY_MAX 段），只对已经读得到的那条生效。
const HISTORY_MAX = 10;
const HISTORY_HEAD = 40;
function historyStamp(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return "?";
  const d = new Date(n);
  const p = (v) => String(v).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function historyHeadOf(text) {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  const chars = Array.from(flat);
  return chars.length > HISTORY_HEAD ? `${chars.slice(0, HISTORY_HEAD).join("")}…` : flat;
}
function historyOf(db, id, at = null) {
  const versions = validityHistory(db, id, { ensure: false });
  const all = versions.map((one) => ({
    from: Number(one.valid_from) || 0,
    until: one.valid_until === null || one.valid_until === void 0 ? null : Number(one.valid_until) || 0,
    reason: String(one.reason ?? ""),
    status: String(one.status ?? ""),
    chars: Array.from(String(one.content ?? "")).length,
    head: historyHeadOf(one.content),
    virtual: one.virtual === true,
  }));
  const dropped = Math.max(0, all.length - HISTORY_MAX);
  const kept = dropped > 0 ? all.slice(-HISTORY_MAX) : all;
  // [local-patch 2026-12-13 P77] 带 as_of 时「当前」指的是那一刻生效的那一版，不是库里最新的那版：
  // 否则回溯读到旧正文，时间线却把最新那段标成当前，两句话自己打架。
  const when = at === null || at === void 0 ? NaN : Number(at);
  const hit = Number.isFinite(when) ? kept.find((one) => one.from <= when && (one.until === null || one.until > when)) : null;
  if (kept.length > 0) {
    if (hit) hit.current = true;
    else if (!Number.isFinite(when)) kept[kept.length - 1].current = true;
  }
  const revisions = [];
  try {
    const there = db.p(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`).get(REVISION_TABLE)?.name;
    if (there) {
      for (const r of db.p(`SELECT saved_at, reason, content FROM ${REVISION_TABLE} WHERE memory_id = ? ORDER BY id DESC LIMIT 3`).all(id) ?? []) {
        revisions.push({ at: Number(r.saved_at) || 0, reason: String(r.reason ?? ""), head: historyHeadOf(r.content) });
      }
    }
  } catch {
    // 留底表读不出来不该让「读一条记忆」失败：时间线本身还在。
  }
  return { versions: kept, dropped, revisions };
}
function historyLinesOf(one, asOfView = false) {
  const span = one.until === null ? `${historyStamp(one.from)} → 现在` : `${historyStamp(one.from)} → ${historyStamp(one.until)}`;
  const why = [one.reason, one.status].filter((s) => s.length > 0).join(" · ");
  const mark = one.current ? (asOfView ? "　←as_of 时生效" : "　←当前") : "";
  return `${span}（${why || "?"}）${one.chars} 字：${one.head}${mark}`;
}
/** 某一时刻生效的那一版；老库按 created_at 回答，有版本账就按区间取。 */
// [local-patch 2026-12-13 P77] as_of 的解析原先只长在 memory_search 里；memory_read 也认这一口，
// 两处必须同一套规则（纯日期按当天 23:59:59.999 收口、不存在的日期直接拒绝），否则同一个时间串
// 在搜索里是 3 月 2 日、在读里是别的意思。
function asOfMsOf(raw, toolName = "memory_search") {
  const text = String(raw ?? "").trim();
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (day) {
    const at = new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]), 23, 59, 59, 999);
    if (at.getFullYear() !== Number(day[1]) || at.getMonth() !== Number(day[2]) - 1 || at.getDate() !== Number(day[3])) {
      throw new Error(`${toolName}: as_of 的日期「${text}」在这本日历上不存在（${Number(day[1])} 年 ${Number(day[2])} 月没有 ${Number(day[3])} 号）——换一个真实日期再问，不替你顺延。`);
    }
    return at.getTime();
  }
  const ms = Date.parse(text);
  if (!Number.isFinite(ms)) {
    throw new Error(`${toolName}: as_of 读不出时间「${text}」——写 YYYY-MM-DD，或带时区的 ISO 时间（例：2026-01-01T09:30:00+08:00）。`);
  }
  return ms;
}
function validityAt(db, id, at, opts = {}) {
  const when = Number(at);
  if (!Number.isFinite(when)) return null;
  const ensure = opts.ensure !== false;
  const rows = validityRowsOf(db, id, ensure);
  if (rows.length > 0) {
    const hit = [...rows].reverse().find((one) => one.valid_from <= when && (one.valid_until === null || one.valid_until > when));
    return hit ?? null;
  }
  if (!ensure && !validityTableThere(db)) {
    const found = validityMemoryRow(db, id);
    if (!found || Number(found.row.created_at) > when) return null;
    return { ...found.row, level: String(found.row.level ?? found.level), valid_from: Number(found.row.created_at) || 0, valid_until: null, virtual: true };
  }
  const found = validityMemoryRow(db, id);
  if (!found || Number(found.row.created_at) > when) return null;
  return { ...found.row, level: String(found.row.level ?? found.level), valid_from: Number(found.row.created_at) || 0, valid_until: null, virtual: true };
}
/** 一次语义改动：第一次改动补 baseline（改动前那一行），闭合旧版，再开新版。 */
function saveValidityChange(db, prior, next, now = Date.now()) {
  if (!prior || !next) return false;
  const want = String(prior.id ?? "").trim();
  if (want === "") return false;
  ensureValidityTable(db);
  // [local-patch 2026-12-11 P1-3] 三条语句必须在同一个事务里：原先 update() 的正文 UPDATE
  // 与这里各自自动提交，中途失败会留下「旧版 valid_until 已闭合、新版行没插进去」的版本区间
  // 断裂，validityAt() 在改动时刻返回 null，as_of 永远读不到那一版且不可自愈。
  db.tx(() => {
    const existing = db.p(`SELECT id FROM ${VALIDITY_TABLE} WHERE memory_id = ? LIMIT 1`).get(want);
    if (!existing) {
      const from = Math.min(Number(prior.created_at) || now, now);
      db.p(
        `INSERT INTO ${VALIDITY_TABLE} (memory_id, level, valid_from, valid_until, doc, reason, saved_at) VALUES (?,?,?,?,?,?,?)`,
      ).run(want, String(prior.level ?? ""), from, now, validityDocOf(prior), "baseline", now);
    } else {
      db.p(`UPDATE ${VALIDITY_TABLE} SET valid_until = ? WHERE memory_id = ? AND valid_until IS NULL`).run(now, want);
    }
    db.p(
      `INSERT INTO ${VALIDITY_TABLE} (memory_id, level, valid_from, valid_until, doc, reason, saved_at) VALUES (?,?,?,?,?,?,?)`,
    ).run(want, String(next.level ?? prior.level ?? ""), now, null, validityDocOf(next), "update", now);
  });
  return true;
}

function applyMerge(db, level, merged, asked) {
  const kwOld = Array.isArray(merged.keywords) ? merged.keywords : [];
  const kwUnion = [];
  for (const k of [...kwOld, ...asked.keywords]) {
    const v = String(k ?? "").trim();
    if (v.length > 0 && !kwUnion.includes(v)) kwUnion.push(v);
  }
  let kwDropped = 0;
  if (kwUnion.length > KEYWORD_CAP) {
    kwDropped = kwUnion.length - KEYWORD_CAP;
    kwUnion.splice(0, kwDropped);
  }
  const kwAdded = kwUnion.filter((k) => !kwOld.includes(k));
  const impOld = Number(merged.importance) || 1;
  // [local-patch 2026-12-13 P28] 合并取两者较大值，但老行可能是 99：顺手夹回 1–4，别把越界值续命。
  const impNext = Math.max(IMPORTANCE_MIN, Math.min(IMPORTANCE_MAX, Math.max(impOld, asked.importance)));
  const oldContent = String(merged.content ?? "");
  const projOld = typeof merged.project === "string" && merged.project.trim() ? merged.project.trim() : "";
  const projKept = projOld.length > 0 && asked.project !== projOld;
  const sim = similarity(oldContent, asked.content);
  const shrink = asked.content.length < oldContent.length && sim < 0.98;
  const holdContent = shrink && !asked.overwrite;
  const patch = { importance: impNext, keywords: kwUnion };
  if (!holdContent) patch.content = asked.content;
  if (!projKept && asked.project) patch.project = asked.project;
  if (asked.subcategory && level === "project") patch.subcategory = asked.subcategory;
  if (asked.goal && level === "topic") patch.goal = asked.goal;
  if (level === "lesson" && asked.corrected && !holdContent) patch.corrected = 1;
  let revKept = 0;
  let revSnapshotFailed = "";
  if (!holdContent && patch.content !== oldContent) {
    try {
      const rev = saveRevisionRow(db, { id: merged.id, level, title: merged.title, content: oldContent, reason: "merge-overwrite" });
      revKept = Number(rev?.kept ?? 0);
      revSnapshotFailed = String(rev?.snapshotFailed ?? "");
    } catch {
      revKept = 0;
    }
  }
  db.update(level, merged.id, patch);
  const parts = [];
  parts.push(kwAdded.length > 0
    ? `关键词并进了 ${kwAdded.length} 条（${kwAdded.join(" / ")}），现在共 ${kwUnion.length} 条${kwDropped > 0 ? `（到 ${KEYWORD_CAP} 条上限，丢了最旧的 ${kwDropped} 条；要保住某个旧词就 memory_update 里把它补回来）` : "，旧的一条没删"}`
    : `关键词还是 ${kwUnion.length} 条（这次给的都在里面了${kwDropped > 0 ? `；到 ${KEYWORD_CAP} 条上限，丢了最旧的 ${kwDropped} 条` : ""}）`);
  parts.push(impNext !== impOld ? `importance 从 ${impOld} 提到 ${impNext}（取较大值）` : `importance 保持 ${impOld}`);
  if (holdContent) {
    parts.push(`内容没换：旧 ${oldContent.length} 字、这次 ${asked.content.length} 字，不是逐字同一句，直接替换会把旧细节吃掉；确实要换成短的，传 overwrite: true`);
  } else if (sim >= 0.98) {
    parts.push(`内容按这次给的存（与旧条目 ${oldContent.length} 字基本逐字相同）`);
  } else {
    parts.push(`内容已替换（${oldContent.length} 字 → ${asked.content.length} 字，重复度 ${Math.round(sim * 100)}%）`);
    if (revKept > 0) {
      parts.push(`旧正文留底了（能退 ${revKept} 版：memory_update(restore:1) 就是它）`);
      if (revSnapshotFailed !== "") {
        parts.push(`⚠️ 但那一版的到期快照没留成（${revSnapshotFailed.slice(0, 180)}）。restore 只退正文，到期提醒会保持恢复前的值；要退回旧到期，需另给 expires_hint`);
      }
    } else {
      parts.push("旧正文这次没留成底（留底表写不进去），要保留旧说法就先把旧正文抄一份");
    }
  }
  if (level === "lesson" && asked.corrected && holdContent) {
    parts.push("纠正没有记到旧条目上：这次的新正文没进库，旧条目的 corrected 标记保持原样；要更正旧条目的措辞，先读回原文，再用 overwrite: true 写入确认后的完整版本")
  }
  if (projKept) {
    parts.push(`归属没改：这条原属「${projOld}」，这次给的是「${asked.project}」——合并不会搬走归属，要换归属请先归档再重写`);
  }
  return {
    note: `这条并进了已有条目 ${merged.id}（内容重复度 ≥${Math.round(DEDUP_THRESHOLD * 100)}%）：${parts.join("；")}。这是「合并」，不是「新写一条」。`,
    contentChanged: !holdContent && patch.content !== oldContent
  };
}
// [macro-fusion 0.9.0] 回执原来只印 `id.slice(0, 8)`。那 8 位是 base36 时间戳前缀，
//   精度 36 ms——两条记忆在同一窗口里写入，前 8 位一模一样（同一个坑在
//   lib/macro/defs/remember.js:47 已经踩过一次，那里只是「取代」功能认错人；
//   这里更贵：融合层靠回执认 id 去记归属账，撞了就是后写的那条把前一条的
//   owner/scope 覆盖掉）。Windows 上每条写入跨毫秒、撞不上；Linux CI 上连写三条
//   落在同一窗口，probe-share 的 S5 就把 soul/rules 读成了最后一次写的 global。
//   印完整 id：多 26 个字符，换来「这个 id 一定指得回那一条」。
//   注：这段注释故意放在 factory 外面——tools/probe-toolsize.mjs 量的「schema」
//   包含 output 对象里的 render 实现，注释写在里面会把体积算进去（多 746 B）。
// [macro-fusion 0.26.7] 同题换代：两段正文去掉空白后互相整段包含，就是同一件事的旧版与新版。
// 为什么需要它：写侧去重用的是 similarity ≥ 0.8 的「逐字重复度」，而真库里最脏的一类恰恰是
//   「同一句开头、越写越长」——178 字 → 491 字 → 1,116 字，重复度只有三四成，判定不成重复，
//   于是同一件事在库里留下三份 active，检索时并排出现、注入时各占一份预算，读的人以为有三条证据。
//   真库实测（主工作区 2,225 条 active）：整段包含的成对条目 195 对、冗余正文 51,683 字。
// 判据尽量窄：同层 + 同项目 + 版本号相同 + 较短的一段 ≥ 60 字（防止「0.2.31」这种短标签包含进一切）。
const CONTAIN_MIN = 60;
const stripWs = (s) => String(s ?? "").replace(/\s+/g, "");
function containmentUpgrade(existing, asked) {
  const next = stripWs(asked.content);
  if (next.length < CONTAIN_MIN) return null;
  const projNext = typeof asked.project === "string" && asked.project.trim() ? asked.project.trim() : null;
  for (const r of existing) {
    const projOld = typeof r.project === "string" && r.project.trim() ? r.project.trim() : null;
    // [local-patch 2026-12-16 P339] 同项目按成员/全局口径判断：Alpha 与 Alpha,Gamma、global 与 全局都算同范围。
    if (!projectScopesMeet(projOld, projNext)) continue;
    if (versionsDiffer(r.content, asked.content)) continue;
    if (stripWs(r.content).length < CONTAIN_MIN) continue;
    const old = stripWs(r.content);
    if (next === old) continue;
    if (next.includes(old)) {
      return {
        row: r,
        grow: true,
        note: `同题换代：这次的内容把已有条目（旧 ${String(r.content ?? "").length} 字）整段包含进去了，就地换成新的 ${asked.content.length} 字，没新开一条。`,
      };
    }
    if (old.includes(next)) {
      return {
        row: r,
        grow: false,
        note: `已有更全的同题条目（${String(r.content ?? "").length} 字），这次给的 ${asked.content.length} 字整段被它包含——按「短版不覆盖长版」保留原文，只并了关键词。要压短就先 memory_read 再 memory_update(overwrite: true)。`,
      };
    }
  }
  return null;
}
function rememberTool(dir) {
  return {
    name: "memory_remember",
    description: T("memory_remember.description"),
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["content", "project", "keywords", "importance"],
      properties: {
        content: { type: "string", description: T("memory_remember.param.content") },
        level: {
          type: "string",
          enum: [...LEVELS],
          default: "fact",
          description: T("memory_remember.param.level")
        },
        project: { type: "string", description: T("memory_remember.param.project") },
        subcategory: { type: "string", enum: [...PROJECT_SUBCATEGORIES], description: T("memory_remember.param.subcategory") },
        goal: { type: "string", description: T("memory_remember.param.goal") },
        docId: {
          type: "string",
          description: "长文文档 id：同一篇的每条记忆都传同一个值，检索时用 docScope 取整篇。不同文档请用不同 id。"
        },
        docTitle: {
          type: "string",
          description: "文档标题（可选，只用于展示；给了 docId 才生效）。"
        },
        importance: { type: "integer", default: 1, description: T("memory_remember.param.importance") },
        corrected: { type: "boolean", default: false, description: T("memory_remember.param.corrected") },
        keywords: { type: "array", items: { type: "string" }, description: T("memory_remember.param.keywords") },
        overwrite: { type: "boolean", default: false, description: T("memory_remember.param.overwrite") }
      }
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["ok"],
        properties: {
          ok: { type: "boolean" },
          id: { type: "string" },
          level: { type: "string" },
          merged: { type: "boolean" },
          keywords: { type: "array", items: { type: "string" }, description: T("memory_remember.out.keywords") },
          project: { type: "string", description: T("memory_remember.out.project") },
          docId: { type: "string", description: "这条记忆所属的长文文档 id（没给就不返回）" },
          docTitle: { type: "string", description: "长文文档标题（没给就不返回）" },
          dropped: { type: "array", items: { type: "string" } },
          note: { type: "string" }
        }
      },
      render: (_args, value) => {
        const v = value;
        const kw = Array.isArray(v.keywords) && v.keywords.length > 0 ? `关键词：${v.keywords.join(" / ")}。` : "";
        const proj = typeof v.project === "string" ? `项目：${v.project}。` : "";
        const doc = typeof v.docId === "string" && v.docId !== ""
          ? `文档：${typeof v.docTitle === "string" && v.docTitle !== "" ? `${v.docTitle}（${v.docId}）` : v.docId}。`
          : "";
        const head = v.merged ? "✅ 已合并到已有条目" : "✅ 记忆已写入";
        // [macro-fusion 0.9.0] 印完整 id（不是 slice(0,8)）：为什么必须完整，见 rememberTool 上方的注释。
        const base = `${head}（${String(v.level ?? "fact")}${typeof v.id === "string" ? `，id=${v.id}` : ""}）。`;
        const note = typeof v.note === "string" && v.note.trim() ? v.note.trim() : "";
        if (note.length === 0 && doc.length > 0) {
          return [{ type: "text", text: `${base}${doc}${proj}${kw}无需重复调用本工具。` }];
        }
        if (note.length === 0) {
          return [{ type: "text", text: `${base}${proj}${kw}无需重复调用本工具。` }];
        }
        return [{ type: "text", text: `${base}\n${note}\n${doc}${proj}${kw}`.trimEnd() }];
      }
    },
    async execute(args, exec) {
      refuseOrThrow("write", exec);
      const parsed = args;
      const content = typeof parsed.content === "string" ? parsed.content.trim() : "";
      if (content.length === 0) throw new Error(L("remember.error.content"));
      // [local-patch 2026-12-14 P184] 数组 / 数字的 project 以前只剩「参数必填」一句——那是「没给」的说法
      const projectRaw = parsed.project;
      const projectGiven = projectRaw !== void 0 && projectRaw !== null && !(typeof projectRaw === "string" && projectRaw.trim() === "");
      if (projectGiven && typeof projectRaw !== "string") {
        throw new Error(`memory_remember: project 要给成字符串（全局信息填"${globalProjectMarker()}"，多个项目用英文逗号分隔），你给的是 ${describeArg(projectRaw)}——这跟「没给」不是一回事，这次一条都没写。`);
      }
      const project = typeof parsed.project === "string" && parsed.project.trim() ? parsed.project.trim() : null;
      if (project === null) throw new Error(L("remember.error.project", { global: globalProjectMarker() }));
      const keywordsGave = normalizeKeywords(parsed.keywords);
      // [local-patch 2026-12-14 P184] normalizeKeywords 对数组里的非字符串直接跳过，回执只念保留下来的词
      const keywordsShapeDropped = Array.isArray(parsed.keywords)
        ? parsed.keywords.reduce((n, one) => n + (typeof one === "string" ? 0 : 1), 0)
        : 0;
      // [local-patch 2026-12-13 P28] 合并侧有 24 条上限（P24），新建侧没有：一次给 200 个词就原样落库，
      // 同一份账两种口径。这里截到同一上限，并在 dropped 里说清楚丢了几条（不静默）。
      const keywords = keywordsGave.length > KEYWORD_CAP ? keywordsGave.slice(0, KEYWORD_CAP) : keywordsGave;
      if (keywords.length === 0) {
        const missing = parsed.keywords === void 0 || parsed.keywords === null || typeof parsed.keywords === "string" && parsed.keywords.trim() === "" || Array.isArray(parsed.keywords) && parsed.keywords.length === 0;
        throw new Error(missing ? L("remember.error.keywords") : L("remember.error.keywordsEmpty", { received: describeArg(parsed.keywords) }));
      }
      const importanceRaw = coerceNumber(parsed.importance);
      if (importanceRaw === void 0) {
        // [local-patch 2026-12-14 P188] 给了 true / 数组时还说「参数必填」——那是「没给」的说法
        if (parsed.importance !== void 0 && parsed.importance !== null) {
          throw new Error(`memory_remember: importance 要给成 1–4 的数字，你给的是 ${describeArg(parsed.importance)}——这跟「没给」不是一回事，这次一条都没写。`);
        }
        throw new Error(L("remember.error.importance"));
      }
      // [macro-fusion 0.2.50] 七个参数原来被过滤得一声不响：层名写错直接落进 fact，
      // subcategory / goal / corrected 给错层就丢，importance 小数被四舍五入。回执只说「✅ 记忆已写入（fact…）」，
      // 读起来像「按你说的写好了」，真实是「按我改过的写法写好了」。
      // [local-patch 2026-12-14 P184] 数组给 level 时 levelAsked 是空串，静默落 fact，连「写成 fact 了」都不说
      const levelRaw = parsed.level;
      if (levelRaw !== void 0 && levelRaw !== null && typeof levelRaw !== "string") {
        throw new Error(`memory_remember: level 要给成字符串（${LEVELS.join(" / ")}），你给的是 ${describeArg(levelRaw)}——这跟「没给」不是一回事，这次一条都没写。`);
      }
      const levelAsked = typeof parsed.level === "string" ? parsed.level.trim() : "";
      const levelBad = levelAsked.length > 0 && !LEVELS.includes(levelAsked);
      const level = LEVELS.includes(levelAsked) ? levelAsked : "fact";
      const importanceAsked = Math.round(importanceRaw);
      // [local-patch 2026-12-13 P28] 夹到 1–4（真库契约），越界在 dropped 里交代，不悄悄改写。
      const importance = Math.max(IMPORTANCE_MIN, Math.min(IMPORTANCE_MAX, importanceAsked));
      const subcategoryAsked = typeof parsed.subcategory === "string" ? parsed.subcategory.trim() : "";
      const subcategory = level === "project" && PROJECT_SUBCATEGORIES.includes(subcategoryAsked) ? subcategoryAsked : null;
      const goal = typeof parsed.goal === "string" && parsed.goal.trim() ? parsed.goal.trim() : null;
      // [0.51.3 · 长文文档] docId 是分组键，不是层属性：七层都可挂同一篇文档。
      // [local-patch 2026-12-13 P91] 过长的 docId / docTitle 原来静默切片（超 200 字直接截断），
      // 回执只印「文档：标题」，用户以为整串都存进去了。留下原长度，稍后在 dropped 里说。
      const docIdTrimmed = typeof parsed.docId === "string" ? parsed.docId.trim() : "";
      const docTitleTrimmed = typeof parsed.docTitle === "string" ? parsed.docTitle.trim() : "";
      const docId = docIdTrimmed ? docIdTrimmed.slice(0, 200) : null;
      const docTitleRaw = docTitleTrimmed ? docTitleTrimmed.slice(0, 200) : null;
      const docTitle = docId === null ? null : docTitleRaw;
      const corrected = coerceBoolean(parsed.corrected) ? 1 : 0;
      const overwrite = coerceBoolean(parsed.overwrite);
      const dropped = [];
      if (levelBad) {
        dropped.push(`level（「${levelAsked}」不在七层里——${LEVELS.join(" / ")}）`);
      }
      if (subcategoryAsked.length > 0 && level !== "project") {
        dropped.push(`subcategory（只有 project 层有子类，这条是 ${level}）`);
      } else if (subcategoryAsked.length > 0 && level === "project" && subcategory === null) {
        dropped.push(`subcategory（「${subcategoryAsked}」不在六类里——${PROJECT_SUBCATEGORIES.join(" / ")}）`);
      }
      if (goal !== null && level !== "topic") {
        dropped.push(`goal（只有 topic 层有目标句，这条是 ${level}）`);
      }
      if (docIdTrimmed.length > 200) {
        dropped.push(`docId（给了 ${docIdTrimmed.length} 字，分组键只留前 200 字）`);
      }
      if (docTitleTrimmed.length > 200) {
        dropped.push(`docTitle（给了 ${docTitleTrimmed.length} 字，只留前 200 字）`);
      }
      if (docTitleRaw !== null && docId === null) {
        dropped.push("docTitle（没有给 docId，单独的标题没有分组键，不生效）");
      }
      if (corrected === 1 && level !== "lesson") {
        dropped.push(`corrected（只有 lesson 层记「被纠正」，这条是 ${level}）`);
      }
      if (!Number.isInteger(importanceRaw)) {
        dropped.push(`importance（${String(parsed.importance)} 不是整数，按 ${importance} 写进去了）`);
      }
      if (importance !== importanceAsked) {
        dropped.push(`importance（${importanceAsked} 超出 ${IMPORTANCE_MIN}–${IMPORTANCE_MAX}，按 ${importance} 写进去了）`);
      }
      if (keywordsGave.length > KEYWORD_CAP) {
        dropped.push(`keywords（给了 ${keywordsGave.length} 个，只留前 ${KEYWORD_CAP} 个）`);
      }
      if (keywordsShapeDropped > 0) {
        dropped.push(`keywords（有 ${keywordsShapeDropped} 项不是字符串，没算进去；要保留就写成字符串）`);
      }
      const levelNote = levelBad
        ? `写成 ${level} 了：你给的层名「${levelAsked}」不在七层里（${LEVELS.join(" / ")}），这条记忆被记进了 ${level}——这不是「按你说的层写好了」。要放进正确的层，得在那一层重新 remember 一次，再把这条归档（memory_update 不改层）。`
        : "";
      const droppedNote = dropped.length === 0
        ? ""
        : `这几个参数没生效：${dropped.join("；")}。`
      const noteOf = (extra) => [levelNote, droppedNote, extra].filter((s) => s.length > 0).join("\n")
      const workspace = workspaceOf(exec);
      if (!workspace) throw new Error("memory_remember: \u65E0\u6CD5\u786E\u5B9A\u5DE5\u4F5C\u533A\uFF08\u4F1A\u8BDD\u65E0 cwd\uFF09\u2014\u2014\u8BB0\u5FC6\u5DE5\u5177\u9700\u5728\u6709\u5DE5\u4F5C\u533A cwd \u7684\u4F1A\u8BDD\u5185\u8C03\u7528\uFF0C\u5916\u90E8/\u65E0\u4F1A\u8BDD\u8C03\u7528\u94FE\u4E0D\u53D7\u652F\u6301\uFF08#94\uFF09");
      const db = getDb(workspace, dir);
      const source_session = sessionIdOf(exec);
      // [0.51.3 · 长文文档] 合并/包含升级走的是 update 而不是 insert，文档归属要单独补。
      const docPatch = {};
      if (docId !== null) docPatch.doc_id = docId;
      if (docTitle !== null) docPatch.doc_title = docTitle;
      const attachDoc = (id) => {
        if (Object.keys(docPatch).length > 0) db.update(level, id, docPatch);
      };
      if (project && !isGlobalProject(project) && !project.includes(",")) setCurrentProject(workspace, source_session ?? "unknown", project, dir);
      // [local-patch 2026-12-13 P33] 去重/合并/冲突提醒都只该在「你能看到的范围」里做：
      // 别人的 private 条目一旦进了 existing，相似度 ≥0.8 就会被合并掉（改的是人家的正文），
      // 不合并时冲突提醒又会把它的 id 与差异词念出来。写路径的隐藏账与读路径同一本。
      const hiddenSet = hiddenOf(exec);
      const existingAll = db.list(level, { status: "active" });
      const existing = hiddenSet === null ? existingAll : existingAll.filter((r) => !isHidden(hiddenSet, r.id));
      // [local-patch 2026-12-19 P608] 宏层可为显式 private 写入提供合并边界；在取候选前过滤，
      // 命中去重和整段包含升级都不能把私密增补写进别人的共享条目。
      const mergeAllowed = typeof parsed.__macroPrivateMergeAllowed === "function" ? parsed.__macroPrivateMergeAllowed : null;
      const mergePool = mergeAllowed ? existing.filter((r) => mergeAllowed(r)) : existing;
      let merged;
      let versionKept = null;
      for (const r of mergePool) {
        if (similarity(r.content, content) >= DEDUP_THRESHOLD) {
          if (versionsDiffer(r.content, content)) {
            versionKept = r;
            continue;
          }
          merged = r;
          break;
        }
      }
      if (merged) {
        const mergeInfo = applyMerge(db, level, merged, { content, project, subcategory, goal, corrected, importance, keywords, overwrite });
        attachDoc(merged.id);
        markWritten(workspace, source_session ?? "unknown", [merged.id], dir);
        const after = db.findById(merged.id)?.row;
        const mergedResult = {
          ok: true,
          id: merged.id,
          level,
          merged: true,
          keywords: after?.keywords ?? merged.keywords,
          ...after?.project ? { project: after.project } : {},
          ...docPatch.doc_id ? { docId: docPatch.doc_id } : {},
          ...docPatch.doc_title ? { docTitle: docPatch.doc_title } : {},
          dropped,
          note: noteOf(mergeInfo.note)
        };
        Object.defineProperty(mergedResult, "__macroContentChanged", { value: mergeInfo.contentChanged, enumerable: false });
        return mergedResult;
      }
      const contained = containmentUpgrade(mergePool, { content, project, subcategory, goal, corrected, importance, keywords, overwrite });
      if (contained) {
        const mergeInfo = applyMerge(db, level, contained.row, {
          content,
          project,
          subcategory,
          goal,
          corrected,
          importance,
          keywords,
          overwrite: contained.grow ? true : overwrite
        });
        attachDoc(contained.row.id);
        markWritten(workspace, source_session ?? "unknown", [contained.row.id], dir);
        const afterC = db.findById(contained.row.id)?.row;
        const containedResult = {
          ok: true,
          id: contained.row.id,
          level,
          merged: true,
          keywords: afterC?.keywords ?? contained.row.keywords,
          ...afterC?.project ? { project: afterC.project } : {},
          ...docPatch.doc_id ? { docId: docPatch.doc_id } : {},
          ...docPatch.doc_title ? { docTitle: docPatch.doc_title } : {},
          dropped,
          note: noteOf([contained.note, mergeInfo.note].filter((s) => s.length > 0).join("\n"))
        };
        Object.defineProperty(containedResult, "__macroContentChanged", { value: mergeInfo.contentChanged, enumerable: false });
        return containedResult;
      }
      const row = db.insert({
        level,
        content,
        project,
        subcategory,
        goal,
        importance,
        corrected,
        keywords,
        source_session,
        doc_id: docId,
        doc_title: docTitle
      });
      markWritten(workspace, source_session ?? "unknown", [row.id], dir);
      const crossNote = crossLevelNote(crossLevelDupe(db, level, content, hiddenSet), db);
      const conflictNote = conflictWarn(conflictCandidates(existing, content, project), db);
      const versionNote = versionKept === null
        ? ""
        : `版本并存：与 ${uniqueShortId(db, level, versionKept.id)} 内容相近，但版本号不同（它写 ${[...semverTokens(versionKept.content)].join("/")}，这条写 ${[...semverTokens(content)].join("/")}）——按「历史版本不覆写」各存一条，两条都还在库里。`;
      return {
        ok: true,
        id: row.id,
        level,
        merged: false,
        keywords: row.keywords,
        ...row.project ? { project: row.project } : {},
        ...docPatch.doc_id ? { docId: docPatch.doc_id } : {},
        ...docPatch.doc_title ? { docTitle: docPatch.doc_title } : {},
        dropped,
        note: noteOf([versionNote, crossNote, conflictNote, benchSourceNote(content)].filter((s) => s.length > 0).join("\n"))
      };
    },
    presentCall(args) {
      const parsed = args;
      const preview = typeof parsed.content === "string" ? parsed.content.slice(0, 40) : "";
      return { card: "generic", title: `memory_remember: ${preview}`, kind: "write" };
    }
  };
}
// [macro-fusion 0.2.85] 本工厂里改了两处，都跟「排得对」有关，注释统一放这里：
//   ① 渲染顺序：原来 `sort((a, b) => (a.updated_at ?? 0) - (b.updated_at ?? 0))` 按创建时间升序，
//      把 search() 顶着算出来的相关度整个丢掉——模型读到的第一条永远是最旧那条。旁边 BASE_NOTE
//      的「如果冲突，以最新的为准」说的是内容取舍，被这一行实现成了排序。现在改成相关度降序为主，
//      updated_at 只做平手时的次级。
//   ② 可解释：explain 里补上 importanceWeight（打分侧在 search() 里加），三个因子 bm25 ×
//      recencyWeight × importanceWeight 缺一个，读者就没法判断「它为什么排前面」。
// 注释刻意放在字面量外面：tools/probe-toolsize.mjs 是按源码切片量工具字面量的，注释不该算进「膨胀」。
// [macro-fusion 0.2.86] 相关度下限 min_rel（0.2.168 起默认 0.30，原来是 0.35）：
// 实测 30 条语料下，查询「数据库连接池 上限」返回 5 条，第 3 条起分数只有榜首的 33%/33%/31%
// （内容是「数据库备份每天凌晨三点」这种只沾到「数据库」一个词的条目）。这类尾巴有三个代价：
// 模型要读、要用 k 个名额、还会把「沾边」误当「相关」。这里按「分数 < 榜首 × min_rel」收掉，
// 至少留 1 条（榜首永远在），并在回执里报出被收掉的条数与最高分——收窄要可追溯，
// 不是悄悄少给几条（0.2.85 刚把「排得对」修好，这里补的是「排得对之后别把尾巴也端出来」）。
// 参数 min_rel=0 可以关掉，用于「我要看全量」的场合。
// [macro-fusion 0.2.121] 检索回执补两样东西，都是「模型能不能自答」的问题：
//   ① 正文：原来 render 只印 `关于：关键词`，正文一个字不给——检索排在前面却读不到内容，
//      每条命中都得再 memory_read 一次，一次检索变成 k+1 次往返，还读不出「这 k 条讲了什么」。
//      content_max（默认 300）本来就在 execute 里截好了，只是没人打印；这里把截好的印出来，
//      原文更长时标一句「已截断」，指向 memory_read 取全文（截断要可追溯，不是悄悄少给）。
//   ② 日期：keywords 里带 `YYYY-MM-DD`（写入端/评测侧都这么塞日期）就在抬头补一天，因为
//      relativeTime 只在 30 天前才落到绝对日期，「5 分钟前」回答不了「那天是几号」。
//   ③ [0.2.128] 命中自己那行精确到分（stampWhen），邻居行仍只到天。依据是 1,193 题同题对照
//      （omni10）：把会话时间归一成 `2023-05-08 13:56` 之后整体 41.2% → 44.3%、时间题
//      18.1% → 27.4%（+3.1pt，p<0.0001）；而把时间铺到每一行反而 40.4%（多花 334 字符）——
//      读者要的是「能不能比大小」，不是「每一行都有时间」。所以只加一次，加在最该看的那行。
// 三样都只在回执层面加，不改排序、不改分数。
var DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
function dayOfKeywords(keywords) {
  if (!Array.isArray(keywords)) return "";
  for (const kw of keywords) {
    if (typeof kw === "string" && DAY_RE.test(kw.trim())) return kw.trim();
  }
  return "";
}
/** 写入时间 → 本机日期 YYYY-MM-DD。关键词里没有日期时兜底：
 *  相对时间（「5 分钟前」「2 年前」）回答不了「那天是几号」。 */
function stampDay(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return "";
  const d = new Date(n);
  if (Number.isNaN(d.getTime())) return "";
  const p = (v) => String(v).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
/** 把回执里的 day（`YYYY-MM-DD` 或 `YYYY-MM-DD HH:MM`）解析成毫秒；认不出回 NaN。
 *  时间轴只按这个数排序，不猜、不补。 */
function stampMs(day) {
  const m = String(day ?? "").trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?$/);
  if (!m) return NaN;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0), 0, 0).getTime();
}
/** 同上，但精确到分：写入时间本身带时刻时给 `YYYY-MM-DD HH:MM`，整点 00:00 只给日期。
 *  为什么只给命中行：0.2.128 的 1,193 题对照里，时间只出现在命中自己那行是 44.3%，
 *  铺到每一行是 40.4%——多出来的字没换来分，反而把正文挤走。 */
function stampWhen(ms) {
  const day = stampDay(ms);
  if (!day) return "";
  const d = new Date(Number(ms));
  const p = (v) => String(v).padStart(2, "0");
  const hh = d.getHours();
  const mm = d.getMinutes();
  if (hh === 0 && mm === 0) return day;
  return `${day} ${p(hh)}:${p(mm)}`;
}
/** [0.2.129] 时间轴：只在问句本身问时间、且至少三条命中带时刻时才给一行。
 *  为什么必须带序号：omni14 拿「正文前十个字」当锚只有 43.9%（对不含时间轴的 43.1%，p=0.23 不显著），
 *  带 `[k]` 那版 46.5%——这条线的价值就在「[3] 比 [1] 早」这一眼可比，所以命中抬头也带 [k]。
 *  闸门（问句含时间词 + 命中 ≥3）来自 omni13：一律印 46.2%、只在问句问时间时印 46.5%，
 *  而且一律印会把单跳查事实的题拖低（cat4 71.5%→70.9%）。 */
function timelineLine(hits, query) {
  const q = typeof query === "string" ? query : "";
  if (!TIMELINE_CUE.test(q) || !Array.isArray(hits) || hits.length < 3) return "";
  const timed = hits
    .map((h, i) => ({ i, day: String(h.day ?? ""), ms: stampMs(h.day) }))
    .filter((x) => x.day.length > 0 && Number.isFinite(x.ms));
  if (timed.length < 3) return "";
  const order = timed.sort((a, b) => a.ms - b.ms || a.i - b.i);
  const shown = order.slice(0, TIMELINE_MAX);
  const more = order.length > shown.length ? ` \u00B7 \u2026\u53E6\u6709 ${String(order.length - shown.length)} \u6761` : "";
  return `\u65F6\u95F4\u8F74\uFF08\u4ECE\u65E9\u5230\u665A\uFF09\uFF1A${shown.map((x) => `[${String(x.i + 1)}] ${x.day}`).join(" \u00B7 ")}${more}`;
}
// [macro-memory 0.17.0 · W3] 第三参 `view` 是「读部署配置」的闭包，默认 undefined。
// `searchTool` 本身不在 `applyInner` 的闭包里，拿不到 `resolvedView`；把它作为参数传进来，
// 工厂就还是零外部依赖的（探针能亲手造一个 `{ bandExpose: false }` 来验开关）。
// 默认 `undefined` 时的行为 = 开关开着（`undefined?.bandExpose !== false` → true），
// 与 0.16.0 之前逐位相同，老调用点不改也不会变瘦。
function searchTool(dir, view) {
  return {
    name: "memory_search",
    description: T("memory_search.description"),
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string", description: T("memory_search.param.query") },
        docScope: {
          type: "string",
          description: "长文文档 id 或标题：给了就取这篇文档的全部条目（不受 k / min_rel / band_keep / dedupe 裁剪），在文档内排序；query 可留空。"
        },
        level: { type: "string", description: T("memory_search.param.level") },
        project: { type: "string", description: T("memory_search.param.project") },
        status: { type: "string", description: T("memory_search.param.status") },
        days: { type: "integer", minimum: 1, maximum: 3650, description: T("memory_search.param.days") },
        as_of: {
          type: "string",
          description: "回溯某一刻：只返回当时生效的版本。写 YYYY-MM-DD（本机时区整天）或 ISO 时间；不传＝现在。",
        },
        k: { type: "integer", minimum: 1, maximum: 50, default: 10, description: T("memory_search.param.k") },
        content_max: { type: "integer", minimum: 0, maximum: 5e3, default: 300, description: T("memory_search.param.content_max") },
        abstract: {
          type: "boolean",
          default: true,
          description: "长条目给摘要（标 abstracted）；false=旧截断。"
        },
        context: { type: "integer", minimum: 0, maximum: 3, default: 0, description: T("memory_search.param.context") },
        min_rel: { type: "number", minimum: 0, maximum: 1, default: 0.3, description: T("memory_search.param.min_rel") },
        dedupe: { type: "boolean", default: true, description: T("memory_search.param.dedupe") },
        pack: {
          type: "boolean",
          default: false,
          description: "\u540C\u4E00\u6BB5\u5BF9\u8BDD\u91CC\u540D\u6B21\u76F8\u90BB\u7684\u51E0\u6761\u5E76\u6210\u4E00\u5757\uFF08\u540C session\u3001\u8F6E\u8DDD\u22642\u00D7\u7A97\u53E3\u3001\u6700\u591A 5 \u6761\uFF09\uFF0C\u5757\u5E26 ids \u4E0E\u8FDE\u7EED\u6B63\u6587\u3002\u9ED8\u8BA4\u5173\u3002"
        },
        explain: { type: "boolean", default: false, description: T("memory_search.param.explain") },
        band_keep: {
          type: "boolean",
          default: true,
          description: "\u9ed8\u8ba4\u53ea\u7ed9\u548c\u699c\u9996\u540c\u4e00\u91cf\u7ea7\u7684\u547d\u4e2d\uff08\u5206\u6570\u4e0d\u5230\u699c\u9996 85% \u7684\u6574\u6279\u6536\u53e3\uff09\uff1b\u4f20 false = \u8fde\u4f4e\u5206\u5019\u9009\u4e00\u5e76\u5c55\u5f00\u3002"
        },
        internal: {
          type: "boolean",
          default: false,
          description: "只给插件内部诊断用（例如写完一条记忆后检查是否该巩固）：这次查询不进本会话的「已端给你看过」账，也不计召回次数。模型不该传它。"
        }
      }
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["note", "hits"],
        properties: {
          note: { type: "string", description: T("memory_search.out.note") },
          timeline: { type: "string", description: T("memory_search.out.timeline") },
          hits: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["id", "level"],
              properties: {
                id: { type: "string", description: T("memory_search.out.hits.id") },
                level: { type: "string" },
                title: { type: "string" },
                content: { type: "string" },
                truncated: { type: "boolean", description: T("memory_search.out.hits.truncated") },
                abstracted: { type: "boolean", description: "原文逐字摘录（非摘要），全文用 memory_read。" },
                day: { type: "string", description: T("memory_search.out.hits.day") },
                context: { type: "object", description: T("memory_search.out.hits.context") },
                keywords: { type: "array", items: { type: "string" }, description: T("memory_search.out.hits.keywords") },
                doc_id: { type: "string", description: "长文文档 id（这条属于某篇文档时才有）" },
                doc_title: { type: "string", description: "长文文档标题（写入时给了才有）" },
                matched: { type: "array", items: { type: "string" } },
                // [0.29.0 · K1] pack=true 时才有：这一块里的成员 id（按对话顺序）与块的几何信息。
                ids: { type: "array", items: { type: "string" } },
                pack: {
                  type: "object",
                  additionalProperties: false,
                  properties: {
                    n: { type: "number" },
                    lo: { type: "number" },
                    hi: { type: "number" },
                    session: { type: "string" }
                  }
                },
                // [macro-memory 0.19.0 · W5 F4] 否定面标记（只在真降权时出现）。
                negated: { type: "boolean" },
                project: { type: "string", description: T("memory_search.out.hits.project") },
                score: { type: "number" },
                band: { type: "string", enum: ["\u5F3A", "\u4E2D", "\u5F31"] },
                updated_at: { type: "number", description: T("memory_search.out.hits.updated_at") },
                explain: {
                  type: "object",
                  additionalProperties: false,
                  required: ["bm25", "importance", "recencyWeight", "status"],
                  properties: {
                    bm25: { type: "number", description: T("memory_search.out.hits.explain") },
                    importance: { type: "number" },
                    recencyWeight: { type: "number" },
                    status: { type: "string" }
                  }
                }
              }
            }
          }
        }
      },
      render: (_args, value) => {
        const v = value;
        const lines = [String(v.note ?? "")];
        const cm = _args?.content_max ?? 300;
        const hits = v.hits ?? [];
        // [0.2.126] 命中挨在一起时，上一条的 ↓ 就是下一条的正文，再印一遍纯属重复花 token。
        //  命中一定会在自己的表头下面印出来，所以邻居里凡是命中体、或本轮已经印过的行，一律不印。
        const printed = new Set(hits.map((h) => `${String(h.level ?? "")}:${String(h.id ?? "")}`));

        const ctxDeep = !TIMELINE_CUE.test(String(_args?.query ?? ""));
        const ctxMax = ctxDeep ? CTX_LINES_DEEP : CTX_LINES;
        let ctxUsed = 0;
        let ctxChars = 0;
        let ctxSkipped = 0;
        const ctxLine = (arrow, it) => {
          const key = `${String(it?.level ?? "")}:${String(it?.id ?? "")}`;
          if (key !== ":" && printed.has(key)) return null;
          const text = `  ${arrow} ${it?.day ? String(it.day) + " " : ""}${String(it?.content ?? "")}`;
          if (ctxUsed >= ctxMax || (ctxDeep && ctxChars + text.length > CTX_CHARS_DEEP)) {
            ctxSkipped++;
            return null;
          }
          printed.add(key);
          ctxUsed++;
          ctxChars += text.length;
          return text;
        };
        // [0.2.129] 时间轴本身在模块级 timelineLine 里（不塞进 render 字面量）
        const tl = timelineLine(hits, _args?.query);
        if (tl) lines.push(tl);
        hits.forEach((h, hi) => {
          const kw = (Array.isArray(h.keywords) ? h.keywords : []).filter((x) => typeof x === "string" && x.length > 0);
          const about = kw.length > 0 ? kw.join(", ") : `${String(h.content ?? "").slice(0, 40)}\u2026`;
          const proj = `${projectLabel(h.project)} : ${String(h.level ?? "")}`;
          const rel = relativeTime(h.updated_at ?? null);
          const day = h.day ? ` \u00B7 ${h.day}` : "";
          // [0.9.2 W1] 缺档不加；入参是档号。
          const bandTag = bandLabelOf(h._band) === "" ? "" : ` \u00B7 ${bandLabelOf(h._band)}`;
          lines.push(`[${String(hi + 1)}] [${proj}${bandTag}] [${String(h.id ?? "")}] [${rel}${day}] \u5173\u4E8E\uFF1A${about}`);
          // [0.19.0 F5] 命中词：引擎现算，一个都没对上就不印（靠关联进来的条目词面本来就不沾）。
          if (Array.isArray(h.matched) && h.matched.length > 0) lines.push(`  \u547D\u4E2D\u8BCD\uFF1A${h.matched.join("\u3001")}`);
          // [0.29.0 · K1] 一条回执里装着好几轮时，正文是连续几轮的拼接——先说清它不是一条。
          if (Array.isArray(h.ids) && h.ids.length > 1) lines.push(`  \u540C\u4E00\u6BB5\u5BF9\u8BDD\u7684 ${String(h.ids.length)} \u8F6E\u5E76\u6210\u4E00\u5757\uFF08\u8F6E\u5E8F ${String(h.pack?.lo ?? 0)}\u2013${String(h.pack?.hi ?? 0)}\uFF0C\u4E0B\u9762\u6309\u5BF9\u8BDD\u987A\u5E8F\u8FDE\u7740\u6392\uFF09`);
          const ctx = h.context ?? null;
          if (ctx !== null) for (const it of ctx.before ?? []) {
            const ln = ctxLine("\u2191", it);
            if (ln !== null) lines.push(ln);
          }
          const body = String(h.content ?? "");
          const suffix = h.abstracted === true ? "\uFF08\u539F\u6587\u6458\u5F55\uFF0C\u5168\u6587\u7528 memory_read\uFF09" : h.truncated === true ? `\uFF08\u5DF2\u622A\u65AD\u5230 ${cm} \u5B57\uFF0C\u5168\u6587\u7528 memory_read\uFF09` : "";
          if (body.length > 0) lines.push(`  ${body}${suffix}`);
          if (ctx !== null) for (const it of ctx.after ?? []) {
            const ln = ctxLine("\u2193", it);
            if (ln !== null) lines.push(ln);
          }
          const ex = h.explain;
          if (ex !== void 0) {
            lines.push(`  bm25=${String(ex.bm25 ?? 0)} importance=${String(ex.importance ?? 0)} recencyWeight=${String(ex.recencyWeight ?? 1)} status=${String(ex.status ?? "active")} score=${String(h.score ?? 0)}`);
          }
        });
        if (ctxSkipped > 0)
          lines.push(`  \u2026\u90BB\u5C45\u8FD8\u6709 ${String(ctxSkipped)} \u884C\u6CA1\u94FA\u5F00\uFF08\u4E00\u6B21\u6700\u591A ${String(ctxMax)} \u884C\uFF1B\u8BA4\u51C6\u54EA\u6761\u5C31\u7528 memory_read \u8BFB\u5168\u6587\uFF09`);
        return lines.map((t) => ({ type: "text", text: t }));
      }
    },
    async execute(args, exec) {
      refuseOrThrow("read", exec);
      const parsed = args;
      const explain = parsed.explain === true;
      const query = typeof parsed.query === "string" ? parsed.query.trim() : "";
      // [0.51.3 · 长文文档] docScope 自己就是查询条件：整篇取回时 query 可以留空。
      const docScopeAsked = typeof parsed.docScope === "string" ? parsed.docScope.trim() : "";
      const docScopeOn = docScopeAsked.length > 0;
      if (!query && !docScopeOn) throw new Error('memory_search: query 必填且不能为空（例：{"query": "关键词"}）；浏览项目全貌请用 memory_project');
      const workspace = workspaceOf(exec);
      if (!workspace) throw new Error("memory_search: \u65E0\u6CD5\u786E\u5B9A\u5DE5\u4F5C\u533A\uFF08\u4F1A\u8BDD\u65E0 cwd\uFF09\u2014\u2014\u8BB0\u5FC6\u5DE5\u5177\u9700\u5728\u6709\u5DE5\u4F5C\u533A cwd \u7684\u4F1A\u8BDD\u5185\u8C03\u7528\uFF0C\u5916\u90E8/\u65E0\u4F1A\u8BDD\u8C03\u7528\u94FE\u4E0D\u53D7\u652F\u6301\uFF08#94\uFF09");
      const{db,p}=readDb(workspace,dir);
      const sessionId = sessionIdOf(exec);
      const seen = readSeen(workspace, sessionId ?? "unknown", dir);
      const projectList3 = typeof parsed.project === "string" && parsed.project.trim() ? parsed.project.split(",").map((s) => s.trim()).filter((s) => s.length > 0) : [];
      const project = projectList3.length > 0 ? projectList3 : null;
      if(p&&projectList3.length === 1 && !isGlobalProject(projectList3[0])) setCurrentProject(workspace, sessionId ?? "unknown", projectList3[0], dir);
      // [macro-fusion 0.2.56] 参数给错了会被静默吞掉：status 拼错 → 一行都查不到，回执却按「默认检索范围」
      // 去解释（读者以为记忆里没有）；days 给 0 / 负数 → 这个过滤直接消失，读者以为限了时段；
      // k / content_max 被夹到边界也一声不吭。这三种都不是「查了没有」，是「你给的条件没生效」。
      const STATUS_VALUES = ["active", "stale", "archived"];
      const statusAsked = typeof parsed.status === "string" && parsed.status.trim() ? parsed.status.split(",").map((s) => s.trim()).filter((s) => s.length > 0) : [];
      const statusBad = statusAsked.filter((s) => s !== "all" && !STATUS_VALUES.includes(s));
      const statusList = statusAsked.filter((s) => s === "all" || STATUS_VALUES.includes(s));
      const statusDead = statusAsked.length > 0 && statusList.length === 0;
      const status = statusList.length > 0 ? statusList : null;
      const daysRaw = coerceNumber(parsed.days);
      const daysGiven = argGiven(parsed.days);
      const days = daysRaw !== void 0 && daysRaw > 0 ? daysRaw : null;
      // [0.44.0 · 时间有效版本] as_of：回到某一刻看「那时生效的是哪一版」。
      // 只接受能解析成时间的字符串；纯日期按本机时区当天 23:59:59.999 收口，
      // 这样「as_of=2026-01-01」包含 1 月 1 日当天写下的条目。
      const asOfGiven = typeof parsed.as_of === "string" && parsed.as_of.trim().length > 0;
      const asOfMs = asOfGiven ? asOfMsOf(parsed.as_of, "memory_search") : null;
      const asOfOn = asOfMs !== null;
      const kRaw = coerceNumber(parsed.k);
      const kGiven = argGiven(parsed.k);
      const k = kRaw !== void 0 ? Math.max(1, Math.min(50, Math.round(kRaw))) : 10;
      // 整篇文档最多按 50 条取（与 k 的上限一致）；文档条目多于 50 时在回执里明说截断。
      const effectiveK = docScopeOn ? Math.max(k, 50) : k;
      const kClamped = kGiven && (kRaw === void 0 || kRaw < 1 || kRaw > 50);
// [local-patch 2026-12-13 P112] k / content_max 给小数时 Math.round 静默抹掉零头，回执一个字不说。
const kFrac = kGiven && kRaw !== void 0 && !Number.isInteger(kRaw);
      const cmRaw = coerceNumber(parsed.content_max);
      const cmGiven = argGiven(parsed.content_max);
      const contentMax = cmRaw !== void 0 ? Math.max(0, Math.min(5e3, Math.round(cmRaw))) : 300;
      const cmClamped = cmGiven && (cmRaw === void 0 || cmRaw < 0 || cmRaw > 5e3);
const cmFrac = cmGiven && cmRaw !== void 0 && !Number.isInteger(cmRaw);
      // [0.50.0 · F13] 长条目读时摘要：默认开；false 逐位回到旧的截断路径。
      // 只在 content_max >= 100 且正文 > 400 字时生效——摘要本身有 60–100 字，
      // 比它更窄的窗口不该被摘要撑破；content_max=0（全文）更不能摘要。
      const abstractOn = parsed.abstract !== false;
      // [macro-fusion 0.2.86] 相关度下限（详见 searchTool 上方说明）：只展开分数不低于榜首这个比例的条目。
      // [macro-fusion 0.2.168] 0.35 → 0.30：0.35 是在 30 条受控语料上定的，到了真库（545 条）它在难句上
      // 会砍掉正解——13 条换说法问句里 0.35 命中 9 条、0.30 命中 10 条，而回执只多 0.31 条（4.23 → 4.54）；
      // 自找池（150 题，问句就是关键词）两档都是 142 题，一题不伤。0.25 与 0.30 同分，取条数更少的 0.30。
      const relRaw = coerceNumber(parsed.min_rel);
      const relGiven = argGiven(parsed.min_rel);
      const minRel = relRaw !== void 0 ? Math.max(0, Math.min(1, relRaw)) : 0.3;
      const relClamped = relGiven && (relRaw === void 0 || relRaw < 0 || relRaw > 1);
      // [macro-fusion 0.2.51] 层名过滤原来是静默的：拼错 / 复数 / 一个都不认识 → 过滤后数组变空
      // → 零命中，回执只说「以最新的为准」，读者会把它读成「记忆里没有」。这里把「哪些层名没对上」留住。
      const levelAsked = typeof parsed.level === "string" && parsed.level.trim() ? parsed.level.split(",").map((s) => s.trim()).filter((s) => s.length > 0) : [];
      const levelBad = levelAsked.filter((s) => !LEVELS.includes(s));
      const levelValid = levelAsked.filter((s) => LEVELS.includes(s));
      // [macro-fusion 0.2.168] 默认层补上 user：默认范围原来只有 fact/lesson/topic/rules，而 user 层
      // 存的正是「主人的偏好与设备环境」——真库 8 条 user 条目，在工具路径上 8 题全漏（API 层每题都是第 1 名，
      // 说明不是排序问题，是根本没进候选池）。补上之后自找池 142/150 → 150/150、首位 141 → 149，
      // 回执反而更短（2.18 → 2.01 条）：正解进榜把弱候选挤出了地板。
      // soul 与 project 仍不默认：soul 是 AI 自身人格（7 层里唯一「不该在被问事实时出现」的），
      // project 层放的是一整个项目的概览，实测掺进来会抢首位（换说池首位 5 → 4、top3 9 → 9）。
      const levels = levelValid.length > 0 ? levelValid : levelAsked.length === 0 ? ["fact", "lesson", "topic", "rules", "user"] : [];
      const levelNote = levelAsked.length > 0 && levelValid.length === 0 ? `这次一条都没查：你给的层名「${levelAsked.join("、")}」不在七层里（${LEVELS.join(" / ")}）。这不是「记忆里没有」，是层名没对上——换成真实层名再查一次。` : levelBad.length > 0 ? `这几个层名没生效：${levelBad.join("、")}（不在七层里）——这次只查了 ${levelValid.join(" / ")} 层。` : "";
      // [macro-fusion 0.2.56] 状态值 / 时段 / 条数 / 截断长度给错了，各说各的——别混进「本次零命中」里。
      const statusNote = statusDead
        ? `这次一条都没查：你给的状态值「${statusAsked.join("、")}」不在 ${STATUS_VALUES.join(" / ")} 里（要查全部状态写 all）。这不是「记忆里没有」，是状态值没对上——换成真实状态再查一次。`
        : statusBad.length > 0
          ? `这几个状态值没生效：${statusBad.join("、")}（不在 ${STATUS_VALUES.join(" / ")} 里）——这次只按 ${statusList.join(" / ")} 过滤。`
          : "";
      const daysNote = daysGiven && days === null
        ? (daysRaw === void 0
          ? (typeof parsed.days === "string"
            ? `days 给的是「${String(parsed.days)}」，不是数字，这个「最近 N 天」的过滤没生效——等于查了全部时段。`
            : `days 给的是 ${argKind(parsed.days)}，不是数字（要给成正数天数）——这个「最近 N 天」的过滤没生效，等于查了全部时段。`)
          : `days 给的是「${String(parsed.days)}」，不是正数，这个「最近 N 天」的过滤没生效——等于查了全部时段。`)
        : "";
      const kNote = kClamped
        ? (kRaw === void 0
          ? (typeof parsed.k === "string"
            ? `k 给的是「${String(parsed.k)}」，不是数字，这次按默认的 ${k} 条处理。`
            : `k 给的是 ${argKind(parsed.k)}，不是数字（要给成条数）——这次按默认的 ${k} 条处理，不是你给的那个值。`)
          : `k 给的是「${String(parsed.k)}」，超出 1–50，这次按 ${k} 条处理。`)
        : kFrac ? `k 给的是「${String(parsed.k)}」，只能是整数条数，这次按 ${k} 条处理（零头不算）。` : "";
      const cmNote = cmClamped
        ? (cmRaw === void 0
          ? (typeof parsed.content_max === "string"
            ? `content_max 给的是「${String(parsed.content_max)}」，不是数字，这次按默认的 ${contentMax} 处理。`
            : `content_max 给的是 ${argKind(parsed.content_max)}，不是数字（要给成字数）——这次按默认的 ${contentMax} 处理，不是你给的那个值。`)
          : `content_max 给的是「${String(parsed.content_max)}」，超出 0–5000，这次按 ${contentMax} 处理。`)
        : cmFrac ? `content_max 给的是「${String(parsed.content_max)}」，只能是整数字数，这次按 ${contentMax} 处理（零头不算）。` : "";
      const relClampNote = relClamped
        ? (relRaw === void 0
          ? (typeof parsed.min_rel === "string"
            ? `min_rel 给的是「${String(parsed.min_rel)}」，不是数字，这次按默认的 ${minRel} 处理。`
            : `min_rel 给的是 ${argKind(parsed.min_rel)}，不是数字（要给成 0–1 的比例）——这次按默认的 ${minRel} 处理，不是你给的那个值。`)
          : `min_rel 给的是「${String(parsed.min_rel)}」，不在 0–1 里，这次按 ${minRel} 处理。`)
        : "";
      // [local-patch 2026-12-14 P243] private_boost 给成布尔 / 数组 / 越界值时也说明按默认算，别静默改排序。
      const boostRaw = coerceNumber(parsed.private_boost);
      const boostGiven = argGiven(parsed.private_boost);
      const boostClamped = boostGiven && (boostRaw === void 0 || boostRaw < 0 || boostRaw > 10);
      const boostClampNote = boostClamped
        ? (boostRaw === void 0
          ? (typeof parsed.private_boost === "string"
            ? `private_boost 给的是「${String(parsed.private_boost)}」，不是数字，这次按默认的 ${SEG_PRIVATE_BOOST} 处理。`
            : `private_boost 给的是 ${argKind(parsed.private_boost)}，不是数字（要给成 0–10 的比例）——这次按默认的 ${SEG_PRIVATE_BOOST} 处理，不是你给的那个值。`)
          : `private_boost 给的是「${String(parsed.private_boost)}」，不在 0–10 里，这次按默认的 ${SEG_PRIVATE_BOOST} 处理。`)
        : "";
      let rows = statusDead ? [] : levels.flatMap((lv) => {
        if (asOfOn) return db.list(lv); // 历史查询不能只看“现在活着”的：当时活着、现在归档的也要能回溯。
        if (statusList.includes("all")) return db.list(lv);
        if (statusList.length === 1 && statusList[0] !== "active") return db.list(lv, { status: statusList[0] });
        if (statusList.length > 1) return db.list(lv);
        return db.listSearchable(lv);
      });
      if (asOfOn) {
        // 先按时间换行，再进打分：排序看到的是“当时那版”的正文与关键词，
        // 而不是拿今天的正文算分、再在出口处换字。
        // 默认口径与现在一致：只看当时 active 的；显式 status=all 才连当时的 archived/stale 一起看。
        const wanted = statusList.includes("all") ? null : (status ?? ["active"]);
        rows = rows.flatMap((r) => {
          let old = null;
          try {
            old = validityAt(db, r.id, asOfMs, { ensure: false });
          } catch {
            old = null;
          }
          if (!old) return [];
          if (wanted !== null && wanted.length > 0 && !wanted.includes(old.status)) return [];
          return [old];
        });
      }
      // [macro-fusion 0.6.35] 文档对象不再是每问现造一只：内容没变就复用上一只（`stableDocFor`），
      // 整表逐引用没变就把上一只数组还回去（`stableDocs`，在下方 `filtered.map` 处包一层）。
      // 字段与顺序与老 `docFor` 一字不差——判分口径一位不动，动的只是「哪一只对象」。
      const docFor = stableDocFor;
      // [macro-fusion 0.2.171] 历史可查：问句里点了名（版本号 / 路径 / 短 id / commit），这个名字
      // 只活在已过期的条目里 —— 那就把它翻出来，并标明已过期。只并「点了名的那几条」，
      // 所以 listSearchable 的口径一个字不动（主人拍板：其他类别过时不默认检索），
      // 放宽只发生在「用户点名要它」这一种问句上。
      // 挑哪几条不能再按库里的顺序取前两条（0.2.147 就是这样把正解挤到第 3）：先在过期子集里
      // 用同一套打分器排一遍，只取排在最前的 HIST_LIFT_MAX 条。
      // as_of 下不要“历史翻捞”：我们已经按时间取到了当时那版，再从今天翻出一堆
      // 现在才过期的条目，会把两个时间点混进同一张榜。
      const askIdents = asOfOn || statusDead || statusList.length > 0 || parsed.include_stale === false ? [] : identsOf(query);
      // [0.51.3 · 长文文档] 整篇取回不按问句做历史补录：文档视图要的是这篇的全部条目。
      if (docScopeOn) askIdents.length = 0;
      let histAdded = 0;
      const histIds = [];
      if (askIdents.length > 0) {
        const have = new Set(rows.map((r) => String(r.id)));
        const pool = [];
        for (const lv of levels) {
          let olds = [];
          try { olds = db.list(lv, { status: "stale" }); } catch { olds = []; }
          for (const r of olds) {
            const key = String(r.id);
            if (have.has(key)) continue;
            const hay = `${key} ${String(r.title ?? "")} ${String(r.content ?? "")} ${Array.isArray(r.keywords) ? r.keywords.join(" ") : ""} ${String(r.project ?? "")}`.toLowerCase();
            if (!askIdents.some((t) => hay.includes(t))) continue;
            pool.push(r);
            have.add(key);
          }
        }
        if (pool.length > 0) {
          const asked = await rankForSearch(query, pool.map(docFor), { k: HIST_LIFT_MAX, explain: false, bandKeep: true });
          for (const h of asked) {
            const r = pool.find((x) => String(x.id) === String(h.id));
            if (!r) continue;
            rows.push(r);
            histAdded += 1;
            // [local-patch 2026-12-16 P378] 尾注里的 id 是给用户照抄的，必须唯短前缀。
            histIds.push(uniqueShortId(db, r.level, r.id));
          }
        }
      }
      const filtered = filterSearchable(rows, {
        project,
        // 历史行的 status 是“当时的状态”，已经在上面的 wanted 里筛过；这里不要再拿它跟
        // 今天请求的 status 比一次。
        status: asOfOn ? null : status,
        days,
        now: asOfOn ? asOfMs : void 0,
        hidden: hiddenOf(exec),
      });
      // [0.51.3 · 长文文档] docScope 在状态 / 项目 / 时间 / hidden 过滤之后取整篇：
      // 先按 doc_id 精确匹配，再退回 doc_title（大小写不敏感）。没有命中的文档不落到普通检索——
      // 那会把「这篇没找到」伪装成「全库零命中」，读者分不清。
      const docKey = docScopeAsked.toLowerCase();
      let scopedRows = filtered;
      let docResolvedId = null;
      let docResolvedTitle = null;
      // [local-patch 2026-12-13 P93] 同一个 docTitle 可能对应多篇 docId：原样只报第一条的 docId，
      // 抬头就成了「同名文档（doc-beta）共 2 条」——读者以为是 doc-beta 那一篇，其实两篇都在。
      let docIdsMatched = [];
      let docTotal = 0;
      if (docScopeOn) {
        const matched = filtered.filter((r) => String(r.doc_id ?? "").toLowerCase() === docKey || String(r.doc_title ?? "").toLowerCase() === docKey);
        docTotal = matched.length;
        docResolvedId = matched.length > 0 ? String(matched[0].doc_id ?? "") || null : null;
        docResolvedTitle = matched.length > 0 ? String(matched[0].doc_title ?? "") || null : null;
        docIdsMatched = [...new Set(matched.map((r) => String(r.doc_id ?? "")).filter((x) => x !== ""))];
        scopedRows = matched;
      }
      const searchQuery = query || docResolvedTitle || docResolvedId || docScopeAsked;
      const byId = new Map(scopedRows.map((r) => [r.id, r]));
      // [local-patch 2026-12-16 P378] search 尾注（折叠/提班/翻历史）统一走唯短前缀。
      const uniqueShortOfRow = (id) => {
        const rr = byId.get(String(id));
        return rr ? uniqueShortId(db, rr.level, rr.id) : String(id ?? "").slice(0, 8);
      };
      // [macro-fusion 0.6.36] 一趟做完「行 → 文档对象 → 就地换格 → 盖签名版本章」（`stableDocsOf`）：
      // 不再有 `filtered.map(docFor)` 那只中间数组，也不再让 `indexSignature` 回头逐条比字段。
      const docs = stableDocsOf(scopedRows);
      // [macro-fusion 0.2.154] 稠密能上就上：模型 / 依赖缺一个立刻退回词法，
      // 答案与 0.2.153 逐位相同（这条由 probe-cost 的 C5 快照守着）。
      // [macro-fusion 0.2.167] band_keep：默认按置信档收口（0.2.165 的刀），
      // 但收了几条必须报得出来（见下面 bandNote），并且要有一个显式出口能关掉它。
      const bandKeep = parsed.band_keep !== false;
      // [macro-memory 0.9.0 · P1-3] 三段召回：有分段账就分三段各自打分再 RRF 融合；
      // 没有（老库 / 单 agent / rrf:false）就走原来那一句——两条路径只差这一次调用。
      // [macro-memory 0.17.0 · W3] `expose`：档位露出的独立回滚面。开关读的是**部署配置**
      // （`view?.()`，由 apply 那边塞进来的闭包），不是调用参数——它属于部署形态，
      // 不该由某一次检索的入参决定。只影响「回执里说不说强/中/弱」，不影响排序（见 bandize 首段）。
      //
      // 这里为什么是 `view?.()` 而不是 `resolvedView`：`searchTool(dir)` 是**独立的工厂函数**，
      // 不在 `applyInner` 的闭包里——直接写 `resolvedView` 会 ReferenceError（探针一起就炸）。
      // 用第三参把「读配置」这件事传进来，工厂本身仍然零外部依赖，探针可以自己造一个假 view。
      const expose = view?.()?.bandExpose !== false;
      // [macro-memory 0.19.0 · W5 F5] 命中词的露出口径与档位一致：只决定「说不说」，不参与打分。
      const showHitWords = view?.()?.hitWords !== false;
      // [macro-memory 0.17.0 · W3] 空手判定的行为开关（默认关）。语义只有一条：
      // **它决定「这一问要不要当场判空」，不决定「怎么描述判空」**——关着时照旧把候选全端出去，
      // 开时多一道绝对分线的闸。阈值不是拍脑袋定的，是实测出来的（见下方 EMPTY_GUARD_FLOOR 的注释）。
      const emptyGuardOn = docScopeOn ? false : view?.()?.emptyGuard === true;
      const pass = { k: docs.length, explain, bandKeep };
      // [0.51.3 · 长文文档] 整篇取回不按置信档收口，否则同一篇的低分条目会被裁掉。
      if (docScopeOn) pass.bandKeep = false;
      const ranked = await rankScoped(searchQuery, docs, {
        ...pass,
        expose,
        scopes: scopeBookOf(exec),
        boost: privateBoostOf(parsed),
        on: parsed.rrf !== false,
        // [0.24.2] 否定的用户开关要翻译到引擎（那里认 `opts.negation`）。
        negation: view?.()?.negationBoost !== false,
        // [macro-memory 0.19.0 · W5 F5] 会话上下文两段式：`search` 里读 `opts.context`。
        // 关掉 `contextExpand` 时逐位退回单段路（那是这条的能力回滚面，不是性能开关）。
        // `MEOW_CONTEXT=0` 是探针隔离阀（见 `search()` 里同一句注释），与用户开关并列。
        context: process.env.MEOW_CONTEXT !== "0" && view?.()?.contextExpand !== false,
        contextWindow: Number.isFinite(view?.()?.contextWindow) ? view().contextWindow : void 0,
        // [macro-fusion 0.19.0 · F48] 第二跳发起器：出厂在这个出口上开着（`Meow.search` 自己的默认是关，
        // 见 `search()` 顶那段——那批「两档逐位相同」的判据要拿裸引擎对照）。`MEOW_HOP2=0` 是回滚面，
        // 与 `MEOW_CONTEXT=0` 同一个用法；`hop2W` 也跟着这里给，探针要量 0.15 以外的档时直接传参。
        hop2: process.env.MEOW_HOP2 !== "0"
      });
      // [0.51.3 · 长文文档] 词法打分为 0 的同篇条目也要在榜上：`rankScoped` 只回正分命中，
      // 英文标题配中文正文时一条都进不了榜，整篇读起来像「这篇不存在」。文档视图先把没进榜的
      // 同篇条目按写入时间补到尾部；没有 query 时整篇都按写入时间排，标题只用来认文档、不参与排序。
      if (docScopeOn) {
        const have = new Set(ranked.map((h) => String(h.id)));
        const rest = scopedRows
          .filter((r) => !have.has(String(r.id)))
          .sort((a, b) => Number(b.created_at ?? 0) - Number(a.created_at ?? 0) || String(a.id).localeCompare(String(b.id)))
          .map((r) => ({ ...r, score: 0 }));
        ranked.push(...rest);
        if (!query) {
          ranked.sort((a, b) => {
            const ra = byId.get(String(a.id));
            const rb = byId.get(String(b.id));
            return Number(rb?.created_at ?? 0) - Number(ra?.created_at ?? 0) || String(a.id).localeCompare(String(b.id));
          });
        }
      }
      // [rerank 0.21.0 · F56] 可选重排通道：先词法把候选收出来，再只对前 `RERANK_POOL` 条打一遍
      // cross-encoder 分（「问句 × 候选」逐对）。放在闸门/否定/地板之前，是因为后面那几步都读分数——
      // 重排必须先把分数定下来，否则「答得上这句问」的那条进不了地板线，标记就成了空话。
      // 没有 provider、provider 说没就绪、或 provider 抛错：一个字都不改（probe-rerank R1 守着这一条）。
      // [0.60.1] 每次检索都清掉上一次的重排错误：它描述的是「最近一次检索」，
      // 只在 setRerankProvider 时清会让一次失败之后每次检索都误报降级。
      RERANK_LAST_ERROR = "";
      if (RERANK_PROVIDER !== null && ranked.length > 1) {
        try {
          // [2026-12-05 · 0.41.0] 打分池并集：CE 的候选池原本只看词法前 `RERANK_POOL` 条，词法排到
          // 40 名开外、但另一路召回（稠密）能带上来的条目，CE 连看都看不到。实测 1,531 题里 CE@20
          // 漏掉的 168 道，有 67 道（40%）落在「稠密前 40、词法 40 名外」——那是纯召回缺口，不是排序问题。
          // `opts.rerankExtraHits` 让调用方把另一路的补充候选递进来：只改「谁来打分」，不改任何分数口径。
          // 缺省不传时逐位退回 0.40.x（池还是 `ranked.slice(0, RERANK_POOL)`）。
          // 补齐的条目可能是 `ranked` 里已有、但排在池外的那一条——那是同一个对象，CE 分写回去就能进榜。
          // [2026-12-05 · 0.41.0] 产品口径：provider 在场时引擎自己补并集（调用方不必知道稠密的存在）。
          // `MEOW_RERANK_UNION=0` 关掉；给数字改深度。稠密没就绪时 `denseRank` 交 null，这一行静默空转。
          // 调用方已经显式给了 `rerankExtraHits` 就按它的来，不叠加——两路各自补一次会让池子翻倍。
          // [0.60.1] 这里原来写的是 `opts`，但本函数的入参叫 `args`（下面 `parsed = args`），
          // 作用域里根本没有 `opts`：一进这段就抛 ReferenceError，被 catch 吞进
          // RERANK_LAST_ERROR，provider 一次都调不到——语义重排整条链路默认静默失效。
          let unionIds = parsed.rerankExtraHits;
          if (!Array.isArray(unionIds) && parsed.rerankUnion !== false) {
            const depth = rerankUnionDepth(parsed);
            if (depth > 0) {
              try {
                const dr = await denseRank(query, docs, { denseTop: depth });
                if (dr && Array.isArray(dr.ranked) && dr.ranked.length > 0) unionIds = dr.ranked.map((x) => String(x.id));
              } catch { unionIds = void 0; }
            }
          }
          const basePool = ranked.slice(0, RERANK_POOL);
          const pool = appendRerankExtras(basePool, docs, unionIds === void 0 ? {} : { rerankExtraHits: unionIds });
          // [2026-12-05 · 0.41.0] 并集条数也报给 provider：插件侧 `capRerankHits` 会按 pool 截断，
          // 补进来的条目排在列表尾部，正好是第一批被裁掉的——不把这 20 条报上去，并集在生产里等于没接。
          // 数实际补进来的条数（并集里本来就排在词法池内的那些不重复加，也就不会多算）。
          const extraCount = Math.max(0, pool.length - basePool.length);
          // [0.26.3] 把「这次要返回几条」一起交给 provider：池比 k 小时，多出来的那几条会带着
          // 没打分的词法分上榜（同一个问句 k=40 与 k=50 的榜内次序因此不同）。插件侧只抬不降。
          const got = await RERANK_PROVIDER({ query, docs, hits: pool, k, extra: extraCount });
          const applied = got && got.scores
            ? crossRerank(pool, docs, query, { rerank: true, rerankWeight: got.weight, rerankScores: got.scores })
            : 0;
          if (applied > 0) sortByBandThenNew(ranked);
        } catch (err) {
          RERANK_LAST_ERROR = String(err && err.message ? err.message : err);
        }
      }
      // [macro-fusion 0.2.155] 闸门在排序之后、裁剪之前：命中长得像，不等于问的是库里的事。
      // 整篇取回不是「这一问跟库沾不沾边」的判断：闸门一开就把整篇清空，读起来像文档不存在。
      const gate = docScopeOn ? { fired: false, why: "", nearest: "", nearestShort: null } : await denseGate(searchQuery, docs, { k: docs.length, explain, db });
      if (gate.fired) ranked.length = 0;
      // [macro-memory 0.19.0 · W5 F4] 否定识别：命中词前面挂着否定词的那条，分数乘 NEGATION_DAMPEN
      // 并就地重排。插在这里（分数地板 / 去重保留 / 最终顺序之前）是刻意的——只改回执字段
      // 等于「标了但没降权」：读者看到的先后不变，标记就成了一句空话。
      // 开关 `negationBoost`（默认开）：关掉即逐位退回 0.18.0 的顺序与回执形状。
      const negationOn = view?.()?.negationBoost !== false;
      // [0.24.2] 主路已降过一次（0.6），别再乘第二次变 0.36。
      const negationDone = Array.isArray(ranked) && ranked.some((h) => h != null && h._negated === true);
      // 判据与纯函数层共用 `applyNegationDamp` / `sortByScoreThenNew`（见 L1929 那段的理由）：
      // 同一份逻辑两个出口，bench 量到的就是这里跑到的。
      if (negationOn && !negationDone && applyNegationDamp(ranked, query, docs, { on: true }) > 0) sortByScoreThenNew(ranked);
      const topScore = ranked.length > 0 ? ranked[0].score : 0;
      // 文档视图要整篇：相关度地板在这里只会把同属一篇的低分条目裁掉。
      const aboveFloor = minRel > 0 && topScore > 0 ? ranked.filter((h, i) => i === 0 || h.score >= topScore * minRel) : ranked;
      // 文档视图要整篇：相关度地板在这里只会把同属一篇的低分条目裁掉。
      // 就地换格而不是另起 floorRows：下游的裁尾 / 提接班者仍按同一只数组走。
      if (docScopeOn && aboveFloor !== ranked) {
        aboveFloor.length = 0;
        aboveFloor.push(...ranked);
      }
      // [macro-fusion 0.2.143] 裁之前先问一句「被裁的是不是榜上某条的接手者」——是就提上来。
      const cutRows = ranked.slice(aboveFloor.length);
      const lifted = minRel > 0 ? liftSuccessors(aboveFloor, cutRows) : [];
      const floorKept = lifted.length === 0 ? aboveFloor : [...aboveFloor, ...lifted];
      const belowFloor = cutRows.length - lifted.length;
      const dedupeOn = docScopeOn ? false : parsed.dedupe !== false;
      const foldedRes = dedupeOn ? foldNearDupes(floorKept, byId) : { kept: floorKept, folded: 0, dropped: [] };
      const unique = foldedRes.kept;
      // [macro-fusion 0.2.141] 折了谁、留下的是谁，都要点名——否则「另一条更该信」这件事永远看不见。
      const foldKept = [...new Set((foldedRes.dropped ?? []).map((d) => uniqueShortOfRow(d.keep)))].join("、");
      const foldDropped = (foldedRes.dropped ?? []).map((d) => uniqueShortOfRow(d.id)).join("、");
      const dedupeNote = foldedRes.folded > 0
        ? safeKeyed("search.dedupeKept", "另有 {n} 条内容几乎一样（重复度 ≥{th}%）没重复列：留下的是 {kept}（按「在用 → 较新 → 分高」挑的），被折掉的是 {dropped}。要看全量传 dedupe: false。", {
          n: String(foldedRes.folded),
          th: String(Math.round(DEDUP_THRESHOLD * 100)),
          kept: foldKept,
          dropped: foldDropped
        })
        : "";
      // [macro-fusion 0.2.143] 提上来的要说出来：读者得知道「上面那条已退位，接它班的是这条」。
      const liftIds = lifted.map((h) => uniqueShortOfRow(h.id)).join("\u3001");
      const liftNote = lifted.length === 0
        ? ""
        : safeKeyed("search.floorLift", "\u53e6\u6709 {n} \u6761\u76f8\u5173\u5ea6\u4f4e\u4e8e\u9996\u699c\u7684 {pct}%\uff0c\u4f46\u5b83\u4eec\u6b63\u662f\u699c\u4e0a\u67d0\u6761\u7684\u63a5\u624b\u6761\u76ee\uff08{ids}\uff09\uff0c\u8fd9\u6b21\u4e00\u5e76\u5c55\u5f00\u2014\u2014\u4e0a\u9762\u5199\u7740\u300c\u5df2\u88ab\u53d6\u4ee3\u300d\u7684\u90a3\u6761\u522b\u518d\u5f53\u7ed3\u8bba\u7528\u3002", {
          n: String(lifted.length),
          pct: String(Math.round(minRel * 100)),
          ids: liftIds
        });
      const relNote = belowFloor > 0
        ? `另有 ${belowFloor} 条相关度不到榜首的 ${Math.round(minRel * 100)}%（最高的 ${Math.round(ranked[aboveFloor.length].score * 100) / 100} 分，榜首 ${Math.round(topScore * 100) / 100} 分）没展开：它们多半只沾到一两个词，展开会挤掉真正相关的条目、也让回执变长。要看全量就传 min_rel=0。`
        : "";
      // [0.51.3 · 长文文档] 普通检索保留「前 5 条盲给 + 其余跳过已读」；文档视图要整篇，
      // 已读没过的不该在第二次读同一篇时消失。
      let hits;
      if (docScopeOn) {
        hits = unique.slice(0, effectiveK);
      } else {
        const blindCount = Math.min(5, k);
        const blind = unique.slice(0, blindCount);
        const fresh = [];
        for (const h of unique.slice(blindCount)) {
          if (fresh.length >= k - blindCount) break;
          if (seen.has(h.id)) continue;
          fresh.push(h);
        }
        hits = [...blind, ...fresh];
      }
      // [macro-fusion 0.4.0] internal=true：插件自己的诊断查询不算「这一轮端给用户看过」。
      // 不关的话，写完一条紧接着问 memory_search({mode:"similar", id})，候选会被这批记成已看过而排空，
      // 回执变成「可比的候选一条都没有」；同时 bumpHit 会抬 hit_count，让「召回过但没人读」这类通胀指标失真。
      // 默认 false = 对外查询照旧记账；只有 flow.tryCall 直连 bridge 才传得进来（macro 侧检索工具的参数是白名单）。
      if (parsed.internal !== true) {
        for (const h of hits) db.bumpHit(h.level, h.id);
        markSearched(workspace, sessionId ?? "unknown", hits.map((h) => h.id), dir);
      }
      // [macro-fusion 0.19.0 · F35] 与 `sortByScoreThenNew` 同口径（分数 → 更新时间 → id）：少了 id 这级，
      // 并列名次就由语料插入顺序决定，工具层与纯函数层会给出两套前十。
      const reordered = sortByScoreThenNew([...hits]);
      // [macro-fusion 0.2.123] context=N：给每条命中带上同层相邻的 N 条（默认 0，一个字节都不多花）
      const ctxSpan = Math.min(3, Math.max(0, Math.trunc(Number(parsed.context ?? 0)) || 0));
      const ctxMap = ctxSpan > 0 ? db.adjacentWindows(reordered.map((h) => ({ level: h.level, id: h.id })), ctxSpan, hiddenOf(exec), asOfOn ? asOfMs : null) : null;
      const BASE_NOTE = "\u5982\u679C\u51B2\u7A81\uFF0C\u4EE5\u6700\u65B0\u7684\u4E3A\u51C6\u3002\u65F6\u95F4\u6233\u8F83\u65E7\u7684\u6761\u76EE\u53EF\u4F5C\u4E3A\u4E8B\u60C5\u53D1\u5C55\u8FC7\u7A0B\u7684\u53C2\u8003\u3002\u5982\u679C\u4F60\u786E\u5B9E\u9700\u8981\u66F4\u591A\u7EC6\u8282\uFF0C\u53EF\u4EE5\u76F4\u63A5\u53BB\u804A\u5929\u8BB0\u5F55\u91CC\u641C\u7D22\u76F8\u5173\u5173\u952E\u8BCD\u3002";
      const explicitLevels = typeof parsed.level === "string" && parsed.level.trim().length > 0;
      // [macro-fusion 0.2.51] 显式给了合法层却零命中，也是「只在某几层里查」——不说明就会被读成「库里没有」。
      const scopeNote = hits.length === 0 && levelValid.length > 0 ? `这次只在 ${levelValid.join(" / ")} 层里查了，零命中：别的层就算有同关键词也看不到——要全层查就去掉 level 参数（默认 fact / lesson / topic / rules）。` : "";
      // [0.51.3 · 长文文档] 文档视图自己报名：取的是整篇、几条、有没有被 50 条上限截断。
      const docLabel = docResolvedTitle !== null
        ? `${docResolvedTitle}（${docResolvedId ?? docScopeAsked}）`
        : docResolvedId !== null ? docResolvedId : docScopeAsked;
      const docLabelP93 = docResolvedTitle !== null && docIdsMatched.length > 1
        ? `${docResolvedTitle}（同名跨 ${docIdsMatched.length} 个 docId：${docIdsMatched.slice(0, 4).join(" / ")}${docIdsMatched.length > 4 ? " …" : ""}）`
        : docLabel;
      const docNote = docScopeOn
        ? docTotal === 0
          ? asOfOn
            ? `文档视图（as_of=${String(parsed.as_of).trim()}）：那一刻没有「${docScopeAsked}」这篇文档——可能它当时还没写，或 docId 拼错了。去掉 as_of 看现在有哪些（memory_project(group:"docs")）；这不是「全库没有相关记忆」。` // [local-patch 2026-12-13 P84] 回溯时不存在不等于拼错
            : `文档视图：没有找到「${docScopeAsked}」这篇文档。确认 docId 拼写，或先用 memory_project(group:"docs") 看有哪些文档；这不是「全库没有相关记忆」。`
          : `文档视图：${docLabelP93} 共 ${docTotal} 条，这次按${query ? "文档内相关度" : "写入时间"}排序列出 ${hits.length} 条${docTotal > effectiveK ? `（超过单次上限 ${effectiveK} 条，余下 ${docTotal - effectiveK} 条请缩小 docScope 或分批读）` : "（整篇，不受 k / min_rel / band_keep / dedupe 裁剪）"}。`
        : "";
      // [macro-memory 0.9.2 · W1] 三种「不知道」：先把空手分成哪一路，再决定 plain 该说什么。
      // 只在「真的空手、也不是层名/状态值/闸门写错」时才判定——那几种错误已经各有一句，
      // 不能再叠一句「库里没有」把它们盖掉（会把「参数写错」卖成「记忆不存在」）。
      // `dropped` 传 `ranked.trimmed`：收口折掉的条数算「找到过」，这样「有但全被折掉」
      // 会落到 `notRanked`（有但没排上来），而不是 `noSuchWord`（库里没有）。
      // 只在「参数没写错、闸门没触发」时判定。**不能**再要求 `hits.length === 0`：
      // 「有命中但全是弱档」和「有候选但被收口折掉」这两种真相本来就有命中（或只有折掉的候选），
      // 那正是第三种空手。最早写成 `hits.length === 0 &&` 时，V3i 立刻抓到
      // 「正常命中时 _verdict 是 null」——判定只在空手时才算，等于第三种永远算不出来。
      const verdictOn = !docScopeOn && !explicitLevels && !statusDead && !gate.fired && levelBad.length === 0;
      // [0.51.8 · 过滤后空手] `docs` 已经过 project / status / days / hidden 过滤；拿它判
      // 「工作区空库」会把「项目名写错、过滤后 0 条」说成「这个工作区还没有记忆」。
      // 只在真的零候选时数一次全库，把「库里有东西」和「这次过滤掉了」分开。
      // [local-patch 2026-12-14 P194] 这个数以前是 db.count() 的总和，把别人 private 的行也算进去：
      // 工作区里只有一条你看不见的 private 时，回执会说「库里有 1 条记忆，但过滤后一条都没剩下」——
      // 既泄露了「有条你看不见的记忆」，又把原因错推给 status/project。只数你看得见的行。
      const libraryCount = docs.length === 0
        ? (() => {
          const hiddenSet = hiddenOf(exec);
          let n = 0;
          for (const lv of LEVELS) {
            try {
              // [local-patch 2026-12-14 P204] list() 的 status 是等值过滤，`status:"all"` 等于查
              // status='all' 的行——一条都没有。P194 这里写 "all" 让任何零命中都回「工作区还没有记忆（0 条）」。
              for (const row of db.list(lv)) if (!isHidden(hiddenSet, row.id)) n += 1;
            } catch { /* 这一层读不出来就不计入，别让零命中说明整段消失 */ }
          }
          return n;
        })()
        : 0;
      // [local-patch 2026-12-13 P118] 词只出现在被过滤掉的条目里时，verdictOf 会判成
      // 「这个词一次都没出现过」——它其实出现过，只是 project / status / days 把它挡在候选之外。
      const filterOn = String(parsed.project ?? "").trim() !== ""
        || String(parsed.status ?? "").trim() !== "all"
        || (coerceNumber(parsed.days) ?? 0) > 0;
      const forcedEmptyLib = docs.length === 0 && libraryCount > 0 && filterOn;
      const verdict = verdictOn
        ? (forcedEmptyLib ? { kind: "emptyLib", libraryCount } : verdictOf(docs, searchQuery, reordered, { dropped: Number(ranked.trimmed) || 0, libraryCount }))
        : null;
      // 三句文案各自对应一种真相，措辞里必须带上「该做什么」，否则读者拿到的还是同一句空手。
      const emptyLibNote = verdict !== null && verdict.kind === "emptyLib"
        ? (asOfOn && verdict.libraryCount > 0
          // [local-patch 2026-12-13 P92] as_of 早于写入时间时也是「空手」，但原因不是过滤条件：
          // 原先一律说成「project / status / days 过滤掉了」，用户根本没给这些参数。
          ? `按 as_of=${String(parsed.as_of).trim()} 回溯：那一刻没有可检索的记忆（现在的库里有 ${verdict.libraryCount} 条）。不是词没对上——要么 as_of 落在这些记忆写进去之前，要么你同时给的 project / status / days 把它们过滤掉了；把 as_of 往后挪、或去掉过滤再看。`
          : verdict.libraryCount > 0
          // [local-patch 2026-12-13 P118] 只提真正给了的过滤条件：以前无论给没给 project，
          // 都先把人推去核对项目名，而真实原因常常是「默认只看 active，命中的那条已归档」。
          ? (() => {
            const on = [];
            const projGiven = String(parsed.project ?? "").trim();
            if (projGiven !== "") on.push(`project=${projGiven}`);
            const stRaw = String(parsed.status ?? "").trim();
            if (stRaw !== "" && stRaw !== "all") on.push(`status=${stRaw}`);
            if (stRaw === "") on.push("status=active（默认）");
            const daysGiven = coerceNumber(parsed.days);
            if (daysGiven !== void 0 && daysGiven > 0) on.push(`days=${daysGiven}`);
            const shown = on.length > 0 ? on.join(" / ") : "没认出具体是哪一项";
            const stHint = stRaw === "all"
              ? ""
              : "另外 status 默认只看 active：被归档（archived）或已完结（stale）的条目不会出现——同一句加 status:\"all\" 就能把它们一起看。";
            const whyHard = projGiven !== ""
              ? "project 是硬过滤，项目名写错或条目属于别的项目都会零命中"
              : "这几项都是硬过滤，值写错、或条目落在别的项目 / 状态里都会零命中";
            return `库里有 ${verdict.libraryCount} 条记忆，但这次带了过滤条件（${shown}），过滤后一条都没剩下。这不是「工作区没有记忆」：${whyHard}；先核对上面这几项，或者去掉过滤再搜同一句。${stHint}`;
          })()
          : "这个工作区还没有记忆（0 条）：不是这个词没找到，是库里一条都没有。写一条再查——用 memory_remember（记得给 project 与 keywords），或者先 memory_stats 看一眼别的层。")
        : "";
      // [local-patch 2026-12-13 P118] 零命中不一定是「没这个词」：status 默认只看 active，
      // 只存在于 archived / stale 条目里的词会被挡掉，回执却断言「一次都没出现过」。
      const statusHintOn = String(parsed.status ?? "").trim() !== "all";
      const statusHint = statusHintOn
        ? `（status 默认只看 active：若这个词只出现在已归档（archived）或已完结（stale）的条目里，它会被挡住——加 status:"all" 再搜一次。）`
        : "";
      const noSuchWordNote = verdict !== null && verdict.kind === "noSuchWord"
        ? `这个词在库里一次都没出现过：这次问句里的实词（${String(query ?? "").trim().slice(0, 40)}）在这 ${verdict.docCount} 条记忆里一条都对不上，所以不是「排得靠后」，是根本没进候选。换词再查——用库里实际用的说法（条目名 / 项目名 / 专有名词），别用同义改写。${statusHint}`
        : "";
      const notRankedNote = verdict !== null && verdict.kind === "notRanked"
        ? `找到 ${verdict.found} 条弱匹配（${verdict.dropped > 0 ? `其中 ${verdict.dropped} 条被收口折掉、` : ""}回执里一条强档都没有），可能不是你要的：这几条只沾了一两个词。想硬看候选就传 band_keep: false（配合 min_rel: 0 才是真全量），或者换个更具体的词。`
        : "";
      const plainNote = hits.length === 0 && !explicitLevels && !statusDead && !gate.fired
        ? `${BASE_NOTE}\u672C\u6B21\u96F6\u547D\u4E2D\uFF1A\u9ED8\u8BA4\u68C0\u7D22\u8303\u56F4\u662F fact/lesson/topic/rules/user\uFF0Csoul \u4E0E project \u5C42\u4E0D\u53C2\u4E0E\u5173\u952E\u8BCD\u68C0\u7D22\uFF08\u8981\u67E5\u5B83\u4EEC\u8BF7\u663E\u5F0F\u4F20 level\uFF0C\u5982 {"level":"project"}\uFF09\uFF1B\u82E5\u8BB0\u5FC6\u5E93\u521A\u542F\u7528\uFF0C\u4E5F\u53EF\u80FD\u786E\u5B9E\u8FD8\u6CA1\u6709\u53EF\u68C0\u7D22\u7684\u8BB0\u5FC6\u3002` : "";
      const plainShown = docScopeOn ? "" : plainNote;
      // [macro-memory 0.9.2 · W1 后半段] 三种「不知道」各自顶替 plain：一次回执只说一句空手话。
      // plain 的条件行逐字保留（0.2.168 起「参数写错时该说什么」的判据锚点，verify 两条断言
      // 要求 `!gate.fired` 之后紧跟 ` ?` 与 `${BASE_NOTE}`，中间不许夹任何条件）。
      // 让位因此不写进条件，而写成一行显式的「谁顶替谁」：三句非空时 plain 让位。
      // 三种真相互斥，按判定顺序取第一个非空的：库空 > 词没出现过 > 有但没排上来。
      const plain = emptyLibNote || noSuchWordNote || notRankedNote || plainShown;
      // [macro-fusion 0.2.140] 降权是藏在分数里的，读者看不见——那就把它说出来：
      // 有几条不是在用的、它们被降到多重、想只看在用的该加什么参数。没有这类命中时一个字符都不多花。
      const offNow = reordered.filter((h) => String(byId.get(h.id)?.status ?? "active") !== "active");
      const statusDownNote = offNow.length === 0
        ? ""
        : safeKeyed("search.statusDown", "这次命中有 {n} 条不是在用的（stale=已完结或被取代，archived=作废）：它们已按 {stale} / {arch} 降权排在后面，别当成现在的结论用；只要在用的就在参数里加 status:\"active\"。", { n: String(offNow.length), stale: String(STATUS_WEIGHT.stale), arch: String(STATUS_WEIGHT.archived) });
      // [macro-fusion 0.2.169] 语义补位要自己报名：那条分数 0.55 的条目长相就是噪声，
      // 不说是补进来的，读者第一反应是删掉它——而它常常是这次唯一答对的那一条。
      // 救援这条路径上「弱命中」「回执没给满」两句话说的都是同一件事，一律让位给它（见下）。
      const rescued = gate.fired ? 0 : Number(ranked.rescueAdded) || 0;
      const weakNote = gate.fired || rescued > 0 ? "" : weakNoteOf(ranked, { query });
      // [0.51.3 · 长文文档] 文档视图不按「弱命中」评价整篇：整篇取回本来就不靠单一问句排序。
      const weakShown = docScopeOn ? "" : weakNote;
      const gateNote = gate.fired
        ? `这次零命中不是「库里没有」，是这条问句跟记忆库不沾边：${gate.why}；最近的那条是 ${String(gate.nearestShort ?? String(gate.nearest ?? '').slice(0, 8))}。真要硬看候选，就把这道闸关掉（环境里设 MEOW_DENSE_ABSTAIN=0），或者把门槛调低（MEOW_DENSE_ABSTAIN=0.3）。`
        : "";
      // [macro-fusion 0.2.167] 收口折掉的条数要报出来。0.2.165 那道刀一直在切，
      // 但切完一声不响：读者看到「只给了 5 条」，既不知道同档之外还有 17 条，
      // 也判断不出该不该要全量——这正是 rules 里「上限不许静默截断」那一条。
      // 闸门挡下来时 ranked 已被清空，那是「不沾边」不是「收口」，不能算在这笔账上。
      // [macro-fusion 0.2.167] 只报「回执短于你要的 k」这一种情况：候选池本身有多大
      // （这次内部排序拿了 {k: docs.length} 条全量）不该印给读者——那只说明库大，不说明少看了什么。
      // 回执已经给满 k 条时，收口对读者没有任何影响，一个字符都不花。
      // 文档视图整篇取回、不按置信档收口，自然也没有「被档位折掉」这笔账。
      const bandTrimmed = gate.fired || docScopeOn ? 0 : Number(ranked.trimmed) || 0;
      const bandShort = bandTrimmed > 0 && hits.length < k;
      // [macro-fusion 0.2.169] 补了几条、词法尾部折了几条，由补位这一条 note 一次说清：
      // 那条分数 0.55 的条目长相就是噪声，不说是补进来的，读者第一反应是删掉它——
      // 而它常常是这次唯一答对的那一条。救援这条路径上「弱命中」「回执没给满」
      // 说的都是同一件事，都已经让位给它了（上面 weakNote、下面 bandNote）。
      const rescueTrimmed = gate.fired ? 0 : Number(ranked.rescueTrimmed) || 0;
      const rescueNote = rescued > 0
        ? safeKeyed("search.rescue", "\u8FD9\u6B21\u8BCD\u6CD5\u6CA1\u628A\u63E1\uFF08\u699C\u9996\u53EA\u8986\u76D6\u4E86\u8FD9\u6761\u95EE\u53E5\u7684 {pct}%\uFF09\uFF1A\u5DF2\u6309\u8BED\u4E49\u8865\u4E86 {n} \u6761\uFF08\u4F59\u5F26 \u2265 {cos}\uFF0C\u5206\u6570\u4E0E\u8BCD\u6CD5\u4E0D\u662F\u540C\u4E00\u5957\u91CF\u7EB2\uFF0C\u522B\u62FF\u5206\u6570\u8DDF\u699C\u9996\u6BD4\uFF09\uFF1B\u8BCD\u6CD5\u91CC\u6CA1\u628A\u63E1\u7684 {m} \u6761\u6CA1\u5C55\u5F00\uFF08\u5B83\u4EEC\u672C\u6765\u5C31\u6Cbe\u4E0D\u4E0A\u95EE\u53E5\uFF0C\u5C55\u5F00\u53EA\u4F1A\u628A\u56DE\u6267\u6491\u957F\uFF09\u3002\u8981\u5168\u91CF\u4F20 band_keep: false\u3002", { pct: String(Math.round((Number(ranked[0]?.cover) || 0) * 100)), n: String(rescued), cos: String(DENSE_RESCUE_COS), m: String(rescueTrimmed) })
        : "";
      const bandNote = bandShort && rescued === 0
        ? safeKeyed("search.bandTrim", "\u8fd9\u6b21\u56de\u4e86 {n} \u6761\uff0c\u6ca1\u5230\u4f60\u8981\u7684 {k} \u6761\uff1a\u548c\u699c\u9996\u4e0d\u662f\u4e00\u4e2a\u91cf\u7ea7\u7684\u5019\u9009\uff08\u5206\u6570\u4e0d\u5230 {pct}%\uff0c\u591a\u534a\u53ea\u6cbe\u4e00\u4e24\u4e2a\u8bcd\uff09\u6ca1\u5c55\u5f00\uff0c\u76f8\u5173\u5ea6\u5730\u677f\u4e0e\u53bb\u91cd\u4e5f\u4f1a\u6298\u6389\u4e00\u4e9b\u3002\u8981\u8fde\u4f4e\u5206\u5019\u9009\u4e00\u8d77\u770b\uff1a\u4f20 band_keep: false\uff08\u914d\u5408 min_rel: 0 \u624d\u662f\u771f\u5168\u91cf\uff09\u3002", { n: String(hits.length), k: String(k), pct: String(Math.round(IMP_BAND * 100)) })
        : "";
      // [macro-fusion 0.2.170] 剥离了哪些疑问框架，只有 explain 模式才说：默认回执一个字节都不花，
      // 但真要问「它凭什么排第一」时，读者得能看到「我改过你的问法」。
      const stripNote = explain && (hits[0]?.explain?.stripped?.length ?? 0) > 0
        ? safeKeyed("search.strip", "疑问框架按虚词处理了：{words}", { words: hits[0].explain.stripped.join("、") })
        : "";
      // [macro-fusion 0.2.171] 翻出来的历史要自己报名：不说是「过期的」，读者会把它当成现在的结论。
      const histNote = histAdded === 0
        ? ""
        : safeKeyed("search.histLift", "\u95EE\u53E5\u91CC\u7684 {what} \u53EA\u51FA\u73B0\u5728\u5DF2\u8FC7\u671F\u7684\u6761\u76EE\u91CC\uFF1A\u8FD9\u6B21\u987A\u5E26\u628A {n} \u6761\u7FFB\u4E86\u51FA\u6765\uFF08{ids}\uFF09\uFF0C\u5B83\u4EEC\u6B63\u662F\u90A3\u4E2A\u65F6\u671F\u7684\u8BB0\u5F55\u3001\u5DF2\u88AB\u540E\u7EED\u7248\u672C\u53D6\u4EE3\uFF0C\u522B\u5F53\u6210\u73B0\u5728\u7684\u7ED3\u8BBA\u7528\u3002\u8981\u901A\u770B\u5386\u53F2\u4F20 status:\"all\"\u3002", {
          what: askIdents.slice(0, 2).join("\u3001"),
          n: String(histAdded),
          ids: histIds.join("\u3001")
        });
      // [macro-memory 0.17.0 · W3] 空手判定的绝对分线（硬闸）。
      //
      // 判据本体在模块级 `emptyGuardFires`（见 bandize 之后那段注释：阈值 5.5 是 40 条语料 192 问
      // 实测选出来的，取「保正题」那一侧的判据 C）；这里只负责「开没开」与「怎么读、怎么清」。
      // 之所以要提到模块级：`--guard=on/off` 两档 LoCoMo 走的是纯函数 `Meow.search`（不进工具层），
      // 判据若只活在工具里，量化就只能量到「开着的那一档」——计划 §1.4 明令不许那样报。
      const guard = emptyGuardFires(reordered, { on: emptyGuardOn, floor: EMPTY_GUARD_FLOOR });
      const guardFires = guard.fires;
      const guardNote = guardFires
        ? `这 ${reordered.length} 条只是沾了一两个常见词（首条 ${guard.top.toFixed(2)} 分，低于空手线 ${guard.floor.toFixed(1)}，而且连档位都没排上），当它不是「找到了」：库里多半没有这一问的答案。换词再查——用条目名 / 项目名 / 专有名词；确实想看这 ${reordered.length} 条候选就关掉 emptyGuard，或者传 band_keep: false 配合 min_rel: 0。`
        : "";
      if (guardFires) reordered.length = 0;
      // [0.29.0 · K1] pack=true：同一段对话里名次相邻的几条并成一块。
      // 为什么在工具层做、而不是让 `search()` 自己决定：工具路径给 `search()` 的 k 是 docs.length
      // （先全排再切），打包必须发生在「已经切到 k 条之后」——否则整段会话会被并成一块。
      // 排序与分数一个字不动：块只是把几条已入选的命中装进同一个回执位。
      const packOn = parsed.pack === true;
      // 会话键从命中行上取（`docs` 里没有）：只喂给打包，别的检索路径不碰。
      const sessOf = /* @__PURE__ */ new Map();
      for (let f = 0; f < filtered.length; f += 1) {
        const r = filtered[f];
        if (r === null || r === void 0 || r.id === void 0) continue;
        sessOf.set(String(r.id), r.source_session ?? null);
      }
      const shownHits = packOn ? packHits(reordered, docs, { window: CONTEXT_WIN, mode: 'anchor', keyOf: (id) => sessOf.get(id) }) : reordered;
      const asOfNote = asOfOn
        ? `as_of=${new Date(asOfMs).toISOString()}：下面是这个时刻生效的版本（不是现在的库）。之后被改过、被取代的内容不会出现在这里；要看完整版本链用 memory_admin(action="why", id="…")。`
        : "";
      const note = [plain, docNote, guardNote, gateNote, weakShown, levelNote, scopeNote, statusNote, daysNote, kNote, cmNote, relNote, rescueNote, bandNote, liftNote, histNote, relClampNote, boostClampNote, dedupeNote, statusDownNote, stripNote, asOfNote].filter((s) => s.length > 0).join("\n");
      const resp = {
        note,
        hits: shownHits.map((h) => {
          const row = byId.get(h.id);
          // [macro-memory 0.9.2 · W1] 档号可能挂在两个地方：词法直出时是 `h._bandOut`；
          // 稠密救援（`rescueByDense`）捞回来的条目是新造的对象，按 `h.band` 带出来的
          // 是主键（`docs[di].band`，这里恒为 undefined）——所以两条都认，先 `_bandOut`
          // 后 `band`，都没有就当没有。只认一条会在「救援路径」上静默整批掉档，而那条路
          // 恰恰是「词法没把握」的难题目，最需要档位说明证据强弱。
          const bandRaw = h._bandOut === void 0 ? h.band : h._bandOut;
          // [macro-memory 0.19.0 · W5 F5] 命中词是渲染期现算的：同一份 write 不落库、不进排序，
          // 换一次查询就重算一次——旧条目也因此立刻能说清「凭什么被取到」，不需要迁移。
          const matchedWords = showHitWords ? hitWordsOf(searchQuery, row) : [];
          // [cost-on-demand] pack=true 返回的是多轮合并后的整块正文，不能把整块再摘一次。
          // 成员仍是原文、写序不变；普通命中继续按需摘录。整块本来就是显式打包要的完整上下文。
          const packedBlock = Array.isArray(h.ids) && h.ids.length > 1;
          const excerpt = !packedBlock && abstractOn && contentMax >= 100 && h.content.length > 100
            ? excerptOriginal(h.content, injectTermsOf(searchQuery), { maxChars: 100 })
            : null;
          const rec = {
            id: h.id,
            level: h.level,
            title: h.title ?? "",
            content: packedBlock ? h.content : excerpt ? excerpt.text : contentMax > 0 ? safeCut(h.content, contentMax) : h.content,
            ...excerpt ? {
              abstracted: true
            } : !packedBlock && contentMax > 0 && h.content.length > contentMax ? { truncated: true } : {},
            day: dayOfKeywords(row?.keywords) || stampWhen(row?.updated_at),
            ...ctxMap !== null && ctxMap.has(String(h.id)) ? { context: ctxMap.get(String(h.id)) } : {},
            keywords: row?.keywords ?? [],
            // [0.51.3 · 长文文档] 文档归属跟着命中走：读者能直接看到这条属于哪一篇，再决定要不要整篇读。
            ...row?.doc_id ? { doc_id: String(row.doc_id) } : {},
            ...row?.doc_title ? { doc_title: String(row.doc_title) } : {},
            // [macro-memory 0.19.0 · W5 F5] 一个词都没对上就整个字段不出现——宁可不给，也不许编。
            ...matchedWords.length > 0 ? { matched: matchedWords } : {},
            // [0.29.0 · K1] pack=true 且这一块真并了 ≥2 条时才出现：成员 id 与块的几何信息。
            // 单条块不带这两个字段——回执形状与不开打包时逐位相同。
            ...Array.isArray(h.ids) && h.ids.length > 1 ? { ids: h.ids, pack: h.pack } : {},
            // [macro-memory 0.19.0 · W5 F4] 这条记忆是「否定面」——命中词在它里面前面挂着
            // 不 / 没 / 别 / 未 / 无 / 勿 / 甭 / not / never / no。默认整个字段不出现
            // （只有真降权了才写），所以关掉 negationBoost 时回执逐位退回 0.18.0。
            ...h._negated === true ? { negated: true } : {},
            project: row?.project ?? "",
            score: Math.round(h.score * 100) / 100,
            // [macro-memory 0.9.2 · W1] 分档还给回执。档号在 bandize 那一刻就算好了
            // （`_bandOut`，见 bandize 末尾与 matHitOf 里的说明），这里只是翻译成人话。
            // 值域实测不是 1|2|3：**从 0 起**（0 = 与榜首同档），`-1` 是「指认 / 主体命中」
            // 这个特例（问的正是这条 id，词分为 0 也算最强证据），上限无界。
            // 所以三档要兜住两头：`-1` 归「强」，`≥2` 归「弱」。
            // 档号缺失时整个字段不出现——宁可不给，也不许编一个「强」出来。
            // [macro-memory 0.17.0 · W3] `bandExpose:false` 时同样整个字段不出现：
            // 这条回滚面收的就是「说不说」，判据（bandize）与排序一个字不动。
            ...expose === false || bandLabelOf(bandRaw) === "" ? {} : { band: bandLabelOf(bandRaw) },
            updated_at: h.updated_at ?? 0,
            // 可解释检索（#51）：explain=true 时附分项得分。状态过滤是检索前的二值
            // 过滤、不进打分——这里补 status 字段让分解完整。
            ...explain ? {
              explain: {
                bm25: h.explain?.bm25 ?? 0,
                importance: row?.importance ?? 0,
                importanceWeight: h.explain?.importanceWeight ?? 1,
                recencyWeight: h.explain?.recencyWeight ?? 1,
                statusWeight: h.explain?.statusWeight ?? statusWeight(row?.status),
                status: row?.status ?? "active"
              }
            } : {}
          };
          // [macro-memory 0.9.2 · W1 修正] 渲染那一步还要再用一次**档号**（`bandLabelOf`
          // 吃档号、不吃人话；`renderHitEntries` 那条注入路径传的也是档号）。可这个键
          // 绝不能出现在对外回执里——`JSON.stringify` 会把它带出去，一整批序列化断言
          // 和用户看到的 JSON 都会被污染（踩过一次：写成可枚举的 `_band` 立刻被 B6f 抓到）。
          // 所以挂成**不可枚举**属性：`JSON.stringify` / `Object.keys` / 展开都看不见它，
          // 只有直接按名读（`h._band`）能拿到，正好只给同模块的 render 用。
          // [macro-memory 0.17.0 · W3] `bandExpose:false` 时连这条非枚举的 `_band` 也不挂：
          // render 头行里的「· 强/中/弱」就是从它读的（见 `render` 里的 bandTag），
          // 不挂它，文本层自然一个字都不多说——不需要在 render 里再判一次开关，
          // 「说不说」只有一个地方决定，两处各判一次迟早会漂。
          if (expose !== false && bandLabelOf(bandRaw) !== "") {
            try {
              Object.defineProperty(rec, "_band", { value: bandRaw, enumerable: false, configurable: true, writable: true });
            } catch {
            }
          }
          return rec;
        })
      };
      // [0.50.0 · F13] 回执里出现摘要时明说一句，别让读者把 60–100 字当成全文。
      const abstractedCount = resp.hits.filter((h) => h.abstracted === true).length;
      if (abstractedCount > 0) {
        resp.note = [resp.note, `其中 ${abstractedCount} 条为原文摘录，全文用 memory_read。`].filter((s) => s.length > 0).join("\n");
      }
      // [macro-memory 0.9.2 · W1] 判定结果只给同模块的人看（探针 / render），不进 JSON 回执：
      // 它是「这一问属于哪一路空手」的记账，不是检索结果的一部分。可枚举会被序列化到
      // 调用方手里，等于给回执加了第四个顶层键——`band` 那次（M18）已经吃过这个教训。
      if (verdict !== null) {
        try {
          Object.defineProperty(resp, "_verdict", { value: verdict, enumerable: false, configurable: true, writable: true });
        } catch {
        }
      }
      return resp;
    },
    presentCall(args) {
      const parsed = args;
      return { card: "generic", title: `memory_search: ${String(parsed.query ?? "").slice(0, 40)}`, kind: "read" };
    }
  };
}
function findSimilarTool(dir) {
  return {
    name: "memory_find_similar",
    description: T("memory_find_similar.description"),
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: {
        id: { type: "string", description: T("memory_find_similar.param.id") },
        k: { type: "integer", minimum: 1, maximum: 20, default: 5, description: T("memory_find_similar.param.k") },
        content_max: { type: "integer", minimum: 0, maximum: 5e3, default: 200, description: T("memory_find_similar.param.content_max") }
      }
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["hits"],
        properties: {
          // [macro-fusion 0.2.46] 空结果的解释（只在 hits 为空时有值）。加这一项是为了让
          // render 有字可说——原来 render 返回空数组，融合层只剩 {"hits": []}。
          note: { type: "string" },
          hits: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["id", "level", "similarity"],
              properties: {
                id: { type: "string" },
                short: { type: "string" },
                level: { type: "string" },
                title: { type: "string" },
                content: { type: "string" },
                similarity: { type: "number", description: T("memory_find_similar.out.hits.similarity") },
                repeat: { type: "number", description: T("memory_find_similar.out.hits.repeat") }
              }
            }
          }
        }
      },
      render: (_args, value) => {
        const v = value;
        const hits = v.hits ?? [];
        // [macro-fusion 0.2.46] 一条都没有的时候也要说话：原来返回空数组，
        // 上层拿不到任何字（融合层会退化成 {"hits": []}），读者分不清「没有相似」和「没比」。
        if (hits.length === 0) {
          return [{
            type: "text",
            text: String(v.note || "相似检索没算成：这次没有可比较的对象。这不是「记忆里没有相似的东西」。")
          }];
        }
        return hits.map((h) => ({
          type: "text",
          text: `[${String(h.level ?? "")} ${String(h.short ?? String(h.id ?? "").slice(0, 12))}] \u76F8\u4F3C\u5EA6 ${Number(h.similarity ?? 0).toFixed(3)}\uFF08\u9010\u5B57 ${Number(h.repeat ?? 0).toFixed(2)}\uFF09 ${String(h.title ?? "")} ${String(h.content ?? "").slice(0, 80)}`
        }));
      }
    },
    async execute(args, exec) {
      refuseOrThrow("read", exec);
      const parsed = args;
      const id = typeof parsed.id === "string" ? parsed.id.trim() : "";
      if (!id) {
        if (parsed.id !== undefined && parsed.id !== null && typeof parsed.id !== "string") throw shapeArgError("memory_find_similar", "id", parsed.id, "\u6CA1\u6709\u627E");
        throw new Error("memory_find_similar: id \u4E0D\u80FD\u4E3A\u7A7A");
      }
      const workspace = workspaceOf(exec);
      if (!workspace) throw new Error("memory_find_similar: \u65E0\u6CD5\u786E\u5B9A\u5DE5\u4F5C\u533A\uFF08\u4F1A\u8BDD\u65E0 cwd\uFF09\u2014\u2014\u8BB0\u5FC6\u5DE5\u5177\u9700\u5728\u6709\u5DE5\u4F5C\u533A cwd \u7684\u4F1A\u8BDD\u5185\u8C03\u7528\uFF0C\u5916\u90E8/\u65E0\u4F1A\u8BDD\u8C03\u7528\u94FE\u4E0D\u53D7\u652F\u6301\uFF08#94\uFF09");
      const {db}=readDb(workspace,dir);
      // [macro-fusion 0.2.53] 这里原来也是 findById：短 id 撞车时静默取第一条，然后**拿别人的正文当基准**
      // 去算相似度——比出来的分数全是错的，而结果看起来完全正常（0.2.52 只修了 memory_read，
      // 这条读路径同样吃短 id，口径必须一起收紧）。
      const matches = typeof db.findByIdAll === "function" ? db.findByIdAll(id) : db.findById(id) ? [db.findById(id)] : [];
      // [local-patch 2026-12-13 P31] 相似检索也是「读」：基准不能拿别人的 private（短 id 撞车的
      // 清单还会念它的标题与正文前 24 字），候选里也不能出现别人的 private。与 memory_read /
      // memory_update（P11）同一本隐藏账，口径一致。
      const hiddenSet = hiddenOf(exec);
      const visibleMatches = matches.filter((m) => !isHidden(hiddenSet, m.row.id));
      if (matches.length > 0 && visibleMatches.length === 0) {
        throw new Error(
          `memory_find_similar: 不给你拿别人的 private 当基准——这条记忆藏在另一个 agent 的 private 范围里，你既看不到它，也不能拿它做比较。换一条你自己能看到的记忆再问。`
        );
      }
      if (visibleMatches.length > 1) {
        const shown = visibleMatches.slice(0, 5).map((m) => `${m.level} ${m.row.id}${m.row.title ? `「${m.row.title}」` : `「${String(m.row.content).slice(0, 24)}…」`}`);
        const more = visibleMatches.length > shown.length ? `…等 ${visibleMatches.length} 条` : "";
        throw new Error(
          `memory_find_similar: 相似检索这次一条都没比：这个短 id 命中了 ${visibleMatches.length} 条（${shown.join("；")}${more}）。不是我替你挑第一条——基准挑错，比出来的相似度全是错的。把 id 给够位数（至少 8 位，最好整条）再试。`,
        );
      }
      const found = visibleMatches[0];
      if (!found) {
        throw new Error(
          `memory_find_similar: 相似检索没起点——这个工作区里一条都没有：id「${id}」在七层表里都查不到（记忆库按工作区分开存，当前工作区 ${workspace}）。可能是拼错了、位数不够（至少 8 位），或这条建在别的 cwd 会话里——先用 memory_search 反查 id。`,
        );
      }
      const sessionId = sessionIdOf(exec);
      const seen = readSeen(workspace, sessionId ?? "unknown", dir);
      const kRaw = coerceNumber(parsed.k);
      const k = kRaw !== void 0 ? Math.max(1, Math.min(20, Math.round(kRaw))) : 5;
      const cmRaw = coerceNumber(parsed.content_max);
      const contentMax = cmRaw !== void 0 ? Math.max(0, Math.min(5e3, Math.round(cmRaw))) : 200;
      const rows = LEVELS.flatMap((lv) => lv === "soul" || lv === "user" ? [] : db.listSearchable(lv));
      // [macro-fusion 0.2.89] 两处口径修正（实测见 tools/probe-similar.mjs）：
      // ① 原来这里还有 `r.source_session !== sessionId` —— 同一次会话里刚写的条目整批不算候选。
      //    可「我刚写了这几条，看看谁跟谁像」正是这个工具最自然的用法：三条相关记忆写下去，
      //    回执是「可比的候选一条都没有……等下一次会话再问」，等于把工具在自己最该用的时刻关掉。
      //    真正要防的是「重复端」（这一轮已经列给读者看过的），那是 seen 的活，不让会话身份兼职。
      // ② 基准原来只拿 found.row.content 去比，候选取的却是 docText（title + 正文 + keywords）。
      //    同一把尺子两边量的字不一样：keywords 写在候选身上算分，写在基准身上被整块丢掉——
      //    实测「只沾基准 keywords」的候选在正文口径下 0.000 分（完全看不见），
      //    基准也走 docText 才 0.241。基准短、信息在 keywords 的条目（本库的常态）就这么漏邻居。
      // [local-patch 2026-12-13 P31] 候选也要过隐藏账：不然别人的 private 会带着正文进 hits。
      const candidates = rows.filter((r) => r.id !== found.row.id && !seen.has(r.id) && !isHidden(hiddenSet, r.id));
      const docs = candidates.map((r) => ({
        id: r.id,
        level: r.level,
        title: r.title,
        content: r.content,
        keywords: r.keywords,
        importance: r.importance,
        created_at: r.created_at,
        updated_at: r.updated_at,
        last_accessed_at: r.last_accessed_at
        // #91：衰减按最后使用时间
      }));
      const hits = findSimilar(docText(found.row), docs, k, found.row.content);
      markSearched(workspace, sessionId ?? "unknown", hits.map((h) => h.id), dir);
      // [macro-fusion 0.2.89] 本会话刚写的条目现在也会成为候选（见上面的口径注释），
      // 那就得说清楚哪几条是「刚才你写的」——否则读者会把它们当成库里积累下来的旧账，
      // 误判「这条结论早就有依据了」。
      const freshHits = hits.filter((h) => rows.some((r) => r.id === h.id && r.source_session === sessionId));
      // [macro-fusion 0.2.46] 空结果原来什么都不说：render 返回空数组，
      // 融合层就只能把 {"hits": []} 原样端出去——既没解释也没凭据。
      // 四种情况共用这个「空」：基准内容没有可比较的词 / 库里只有这一条 /
      // 候选都被过滤（本会话新写 + 这一轮已看过） / 真算过但词汇零重叠。
      let note = "";
      if (hits.length === 0) {
        const noTarget = tfVector(tokenize(docText(found.row))).size === 0;
        note = noTarget
          ? "相似检索没算成：这条记忆没有可用于比较的词（标题 / 正文 / 关键词全是符号、数字或停用词）。这不是「记忆里没有相似的东西」。"
          : rows.length <= 1
            ? "相似检索没算成：库里就只有这一条可比的记忆，没有别的条目可以比较。这不是「记忆里没有相似的东西」。"
            : candidates.length === 0
              ? `相似检索没算成：可比的候选一条都没有（库里 ${rows.length} 条，这一轮已经端给你看过的都排除了）。这不是「记忆里没有相似的东西」——换一条基准，或者把 k 给大一点再问。`
              : `这次真算过了：${candidates.length} 条候选里没有一条和它有共同词汇（相似度全是 0）。这才是「记忆里没有相似的东西」。`;
      }
      if (hits.length > 0) note = similarCalibNote(hits, freshHits);
      return {
        hits: hits.map((h) => ({
          id: h.id,
          short: uniqueShortId(db, h.level, h.id),
          level: h.level,
          title: h.title ?? "",
          content: contentMax > 0 ? safeCut(h.content, contentMax) : h.content,
          similarity: h.similarity,
          repeat: h.repeat
        })),
        note
      };
    },
    presentCall(args) {
      const parsed = args;
      return { card: "generic", title: `memory_find_similar: ${String(parsed.id ?? "").slice(0, 12)}`, kind: "read" };
    }
  };
}
function readTool(dir) {
  return {
    name: "memory_read",
    description: T("memory_read.description"),
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: {
        id: { type: "string", description: T("memory_read.param.id") },
        history: {
          type: "boolean",
          description: "\u628a\u8fd9\u6761\u8bb0\u5fc6\u7684\u7248\u672c\u5386\u53f2\uff08\u6bcf\u6b21\u6539\u52a8\u7684\u65f6\u95f4\u533a\u95f4\u4e0e\u9996\u53e5\uff09\u4e00\u8d77\u5e26\u51fa\u6765\uff0c\u6700\u591a " + HISTORY_MAX + " \u6bb5\u3002"
        },
        as_of: {
          type: "string",
          description: "\u6309\u67d0\u4e00\u523b\u8bfb\u8fd9\u4e00\u6761\uff1a\u5199 YYYY-MM-DD \u6216\u5e26\u65f6\u533a\u7684 ISO \u65f6\u95f4\uff08\u4f8b 2026-01-01T09:30:00+08:00\uff09\uff0c\u547d\u4e2d\u90a3\u4e00\u523b\u751f\u6548\u7684\u7248\u672c\u3002\u4e0d\u7ed9\u5c31\u8bfb\u73b0\u5728\u7684\u6700\u65b0\u7248\u3002"
        }
      }
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["found"],
        properties: {
          found: { type: "boolean" },
          id: { type: "string" },
          level: { type: "string" },
          title: { type: "string" },
          content: { type: "string" },
          importance: { type: "number" },
          status: { type: "string" },
          keywords: { type: "array", items: { type: "string" } },
          project: { type: "string" },
          goal: { type: "string" },
          as_of: { type: "string" },
          corrected: { type: "boolean" },
          created_at: { type: "number" },
          updated_at: { type: "number" },          ambiguous: { type: "boolean" },
          candidates: { type: "array", items: { type: "string" } },
          history: { type: "array", items: { type: "string" } },
          historyRestore: { type: "array", items: { type: "string" } },
          note: { type: "string" }
        }
      },
      render: (_args, value) => {
        const v = value;
        const hint = "\u5982\u679C\u4F60\u786E\u5B9E\u9700\u8981\u66F4\u591A\u7EC6\u8282\uFF0C\u53EF\u4EE5\u76F4\u63A5\u53BB\u804A\u5929\u8BB0\u5F55\u91CC\u641C\u7D22\u76F8\u5173\u5173\u952E\u8BCD\u3002";
        // [macro-fusion 0.2.52] 「没读到」有两种：短 id 撞车（不许替你挑一条）与真没有（工作区/拼错/位数）。
        if (v.ambiguous === true) return [{ type: "text", text: String(v.note ?? "") }];
        if (!v.found) return [{ type: "text", text: `${typeof v.note === "string" && v.note.trim() ? v.note : `\u672A\u627E\u5230\u8BE5\u8BB0\u5FC6\u3002`}${hint}` }];
        const parts = [`[${String(v.level ?? "")}] ${String(v.title ?? "")}\uFF08${String(v.status ?? "")}\uFF09`];
        if (v.project) parts.push(`\u9879\u76EE\uFF1A${String(v.project)}`);
        if (v.goal) parts.push(`\u76EE\u6807\uFF1A${String(v.goal)}`);
        parts.push(String(v.content ?? ""));
        if (v.note) parts.push(String(v.note));
        if (typeof v.asOfNote === "string" && v.asOfNote.length > 0) parts.push(v.asOfNote);
        if (Array.isArray(v.history) && v.history.length > 0) {
          parts.push("\u7248\u672c\u5386\u53f2\uff08\u65e7 \u2192 \u65b0\uff0c" + String(v.history.length) + " \u6bb5\uff09\uff1a\n" + v.history.join("\n"));
        }
        if (Array.isArray(v.historyRestore) && v.historyRestore.length > 0) {
          parts.push("\u53ef restore \u7684\u65e7\u7248\uff08\u6700\u65b0\u5728\u524d\uff0c" + String(v.historyRestore.length) + " \u6761\uff09\uff1a\n" + v.historyRestore.join("\n"));
        }
        parts.push(hint);
        return [{ type: "text", text: parts.join("\n") }];
      }
    },
    async execute(args, exec) {
      refuseOrThrow("read", exec);
      const parsed = args;
      const id = typeof parsed.id === "string" ? parsed.id.trim() : "";
      if (!id) {
        if (parsed.id !== undefined && parsed.id !== null && typeof parsed.id !== "string") throw shapeArgError("memory_read", "id", parsed.id, "\u6CA1\u6709\u8BFB");
        throw new Error("memory_read: id \u4E0D\u80FD\u4E3A\u7A7A");
      }
      const workspace = workspaceOf(exec);
      if (!workspace) throw new Error("memory_read: \u65E0\u6CD5\u786E\u5B9A\u5DE5\u4F5C\u533A\uFF08\u4F1A\u8BDD\u65E0 cwd\uFF09\u2014\u2014\u8BB0\u5FC6\u5DE5\u5177\u9700\u5728\u6709\u5DE5\u4F5C\u533A cwd \u7684\u4F1A\u8BDD\u5185\u8C03\u7528\uFF0C\u5916\u90E8/\u65E0\u4F1A\u8BDD\u8C03\u7528\u94FE\u4E0D\u53D7\u652F\u6301\uFF08#94\uFF09");
      const {db}=readDb(workspace,dir);
      // [macro-fusion 0.2.52] 读原来是 findById：短 id 走 LIKE 前缀，撞上多条时**静默取第一条**
      //（按 LEVELS 顺序跨表），回执却写成「[fact] 标题（active）」，读起来像「你要的就是这条」。
      // 写路径（memory_update）遇到歧义是直接拒绝的，读路径比写路径松，两边口径就不统一了。
      const matches = typeof db.findByIdAll === "function" ? db.findByIdAll(id) : (db.findById(id) ? [db.findById(id)] : []);
      // [local-patch 2026-12-13 P11] 先按 hidden 过滤再判「短 id 撞车」：原来歧义清单在权限检查之前
      // 拼出来，别的 agent 的 private 记忆虽然整条读不到，id 与标题却会出现在 candidates 里——
      // 同一个工具两条路径，一条守权限、一条漏。过滤之后清单里只剩能看的；全被挡住就明说 private。
      const hiddenSet = hiddenOf(exec);
      const visibleMatches = matches.filter((m) => !isHidden(hiddenSet, m.row.id));
      if (matches.length > 0 && visibleMatches.length === 0) {
        return {
          found: false,
          id,
          note: `这条（${uniqueShortId(db, matches[0].level, matches[0].row.id)}）是另一个 agent 的 private 记忆，不给你看。private 只对写它的那个 agent 开放；要看自己写的就 memory_search，想共享就让写它的那个 agent 把 scope 改成 workspace。`
        };
      }
      if (visibleMatches.length > 1) {
        const shown = visibleMatches.slice(0, 5).map((m) => `${m.level} ${m.row.id}${m.row.title ? `「${m.row.title}」` : `「${String(m.row.content).slice(0, 24)}…」`}`);
        const more = visibleMatches.length > shown.length ? `…等 ${visibleMatches.length} 条` : "";
        const list = `${shown.join("；")}${more}`;
        return {
          found: false,
          ambiguous: true,
          id,
          candidates: list,
          note: `这个短 id 不止一条记忆：命中了 ${visibleMatches.length} 条（${list}）。所以这次一条都没读——不是我替你挑第一条。把 id 给够位数（至少 8 位，最好整条）再读一次。`
        };
      }
      const found = visibleMatches[0];
      if (!found) {
        return {
          found: false,
          id,
          note: `这个工作区里一条都没有：id「${id}」在七层表里都查不到。可能是拼错了、位数不够（短 id 至少 8 位），也可能是这条记忆建在别的 cwd 会话里——记忆库按工作区分开存（当前工作区 ${workspace}），换回那个工作区再找；活着的条目可以用 memory_search 反查 id。`
        };
      }
      const { row } = found;
      // [local-patch 2026-12-13 P77] memory_read 原先不认 as_of：传了也被静默丢掉，读出来是今天的正文，
      // 用户却以为看到的是那一刻的版本。现在按版本账取那一版，取不到就直说「那时它还没建」。
      const asOfRaw = typeof parsed.as_of === "string" ? parsed.as_of.trim() : "";
      const asOfMs = asOfRaw.length > 0 ? asOfMsOf(asOfRaw, "memory_read") : null;
      let viewed = row;
      let asOfNote = "";
      if (asOfMs !== null) {
        const ver = validityAt(db, row.id, asOfMs, { ensure: false });
        if (!ver) {
          return {
            found: false,
            id: row.id,
            as_of: new Date(asOfMs).toISOString(),
            note: `as_of=${new Date(asOfMs).toISOString()} 时这条还没建（它的 created_at 是 ${historyStamp(Number(row.created_at))}）——那一刻它不存在，不是后来被删了。要读现在的正文，去掉 as_of 再读。`
          };
        }
        viewed = { ...row, ...ver };
        asOfNote = `as_of=${new Date(asOfMs).toISOString()}：下面是那一刻生效的这一版（${String(ver.reason ?? "") || "版本账"}）；库里现在的最新版是 ${historyStamp(Number(row.updated_at))} 那一份。`;
        // [local-patch 2026-12-13 P116] history:true 时版本链就在下面，别再叫人多加一次。
        if (parsed.history !== true) asOfNote += "要看完整版本链，再加 history:true。";
      }
      // 别人的 private 在上面按 hidden 过滤时就已经挡掉（P11）：这里拿到的 row 一定是能看的。
      // P549：融合层的只读聚焦卡借用同一读取实现，但不更新访问次数或最近访问时间。
      if (parsed.__macroReadOnly !== true) {
        markAccessed(workspace, sessionIdOf(exec) ?? "unknown", [row.id], dir);
        // [macro-fusion 0.4.0] 读到正文才记一次 read：这是 unused 体检（hit_count>0 却从没读过）
        // 唯一的记账点，所以只放在这里——检索、注入、面板都不许冒充「读」。
        db.bumpRead(row.level, row.id);
      }
      const vs = versionSiblings(db, row, hiddenSet);
      const out = {
        found: true,
        id: row.id,
        level: row.level,
        title: viewed.title ?? "",
        content: viewed.content,
        importance: viewed.importance,
        status: viewed.status,
        keywords: viewed.keywords,
        project: viewed.project ?? "",
        goal: viewed.goal ?? "",
        corrected: viewed.corrected === 1,
        created_at: row.created_at,
        updated_at: viewed.updated_at,
        ...(asOfMs !== null ? { as_of: new Date(asOfMs).toISOString() } : {})
      };
      if (asOfNote.length > 0) out.asOfNote = asOfNote;
      if (parsed.history === true) {
        // [local-patch 2026-12-13 P76] 时间线只对「读得到的那一条」算：hidden 在上面已经挡掉了。
        try {
          const h = historyOf(db, row.id, asOfMs);
          const lines = [];
          if (h.dropped > 0) lines.push(`\uff08\u66f4\u65e9\u8fd8\u6709 ${h.dropped} \u6bb5\u6ca1\u5217\u51fa\uff0c\u53ea\u7ed9\u6700\u8fd1 ${HISTORY_MAX} \u6bb5\uff09`);
          for (const one of h.versions) lines.push(historyLinesOf(one, asOfMs !== null));
          const restoreLines = h.revisions.map((r) => `${historyStamp(r.at)}\uff08${r.reason || "?"}\uff09\uff1a${r.head}`);
          if (asOfMs !== null && !h.versions.some((one) => one.current)) lines.push("（这一刻没有落在任何一段版本区间里：这条可能从没被工具改过，只有创建时间可依。）：");
          if (lines.length > 0) out.history = lines;
          if (restoreLines.length > 0) out.historyRestore = restoreLines;
        } catch {
          out.history = ["\u8fd9\u6761\u7684\u7248\u672c\u8d26\u6ca1\u8bfb\u51fa\u6765\uff08\u5e93\u91cc\u53ef\u80fd\u8fd8\u6ca1\u5efa\u7248\u672c\u8868\uff09\u2014\u2014\u4e0d\u662f\u300c\u4ece\u6765\u6ca1\u6539\u8fc7\u300d\u3002"];
        }
      }
      if (vs.length) out.note = "版本沿革：" + vs.map((x) => x.version + "（" + uniqueShortId(db, found.level, x.id) + (x.self ? "，本条" : "") + "）").join(" → ");
      return out;
    },
    presentCall(args) {
      const parsed = args;
      return { card: "generic", title: `memory_read: ${String(parsed.id ?? "").slice(0, 16)}`, kind: "read" };
    }
  };
}
function updateTool(dir) {
  return {
    name: "memory_update",
    description: T("memory_update.description"),
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: {
        id: { type: "string", description: T("memory_update.param.id") },
        content: { type: "string", description: T("memory_update.param.content") },
        status: { type: "string", enum: ["active", "archived", "stale"], description: T("memory_update.param.status") },
        importance: { type: "integer", description: T("memory_update.param.importance") },
        goal: { type: "string", description: T("memory_update.param.goal") },
        project: { type: "string", description: T("memory_update.param.project") },
        keywords: { type: "array", items: { type: "string" }, description: T("memory_update.param.keywords") }
      }
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["ok"],
        properties: {
          ok: { type: "boolean" },
          id: { type: "string" },
          level: { type: "string" },
          // [macro-fusion 0.2.49] 这两张表让「改了什么 / 哪些字段被过滤掉」可判读，
          // note 是给人看的那句话（上层 render 见不到文本就会退回 JSON，等于又闷回去）。
          changed: { type: "array", items: { type: "string" } },
          dropped: { type: "array", items: { type: "string" } },
          note: { type: "string" }
        }
      },
      render: (_args, value) => {
        const v = value;
        const said = typeof v.note === "string" && v.note.trim() ? v.note : v.ok ? `\u2705 \u5DF2\u66F4\u65B0\uFF08${String(v.level ?? "")} ${String(v.id ?? "").slice(0, 8)}\uFF09\u3002` : "\u66F4\u65B0\u5931\u8D25\uFF1A\u672A\u627E\u5230\u8BE5\u8BB0\u5FC6\u3002";
        return [{ type: "text", text: said }];
      }
    },
    async execute(args, exec) {
      refuseOrThrow("write", exec);
      const parsed = args;
      const id = typeof parsed.id === "string" ? parsed.id.trim() : "";
      if (!id) {
        if (parsed.id !== undefined && parsed.id !== null && typeof parsed.id !== "string") throw shapeArgError("memory_update", "id", parsed.id, "\u6CA1\u6709\u6539");
        throw new Error("memory_update: id \u4E0D\u80FD\u4E3A\u7A7A");
      }
      const workspace = workspaceOf(exec);
      if (!workspace) throw new Error("memory_update: \u65E0\u6CD5\u786E\u5B9A\u5DE5\u4F5C\u533A\uFF08\u4F1A\u8BDD\u65E0 cwd\uFF09\u2014\u2014\u8BB0\u5FC6\u5DE5\u5177\u9700\u5728\u6709\u5DE5\u4F5C\u533A cwd \u7684\u4F1A\u8BDD\u5185\u8C03\u7528\uFF0C\u5916\u90E8/\u65E0\u4F1A\u8BDD\u8C03\u7528\u94FE\u4E0D\u53D7\u652F\u6301\uFF08#94\uFF09");
      const db = getDb(workspace, dir);
      const sessionId = sessionIdOf(exec);
      const matches = db.findByIdAll(id);
      // [local-patch 2026-12-13 P11] 写路径同样要过 hidden：原来只读那条守 private，update 可以按 id
      // 改别人 private 记忆的正文/状态（把它标 stale 就等于删了），歧义清单还会把标题漏出去。
      const hiddenSet = hiddenOf(exec);
      const writable = matches.filter((m) => !isHidden(hiddenSet, m.row.id));
      if (matches.length > 0 && writable.length === 0) {
        return { ok: false, id, level: "", changed: [], dropped: [], note: `更新失败：这条（${uniqueShortId(db, matches[0].level, matches[0].row.id)}）是另一个 agent 的 private 记忆，不给你改。private 只对写它的那个 agent 开放；确实要共享，让写它的 agent 把 scope 改成 workspace，或者你自己另写一条。` };
      }
      if (writable.length > 1) {
        const list = writable.map((m) => `${m.level}:${uniqueShortId(db, m.level, m.row.id)} ${m.row.title || m.row.content.slice(0, 40)}`).join("\uFF1B");
        throw new Error(`memory_update: \u77ED id "${id}" \u547D\u4E2D ${writable.length} \u6761\uFF08${list}\uFF09\uFF0C\u8BF7\u6539\u7528\u5B8C\u6574 id`);
      }
      const found = writable[0];
      if (!found) return { ok: false, id, level: "", changed: [], dropped: [], note: "更新失败：没有这个 id（七层表里都找不到）。短 id 给前 8 位就够，但要能唯一命中；请先用 memory_search / memory_read 确认 id。" };
      const patch = {};
      if (typeof parsed.content === "string" && parsed.content.trim()) patch.content = parsed.content.trim();
      if (typeof parsed.status === "string" && ["active", "archived", "stale"].includes(parsed.status)) patch.status = parsed.status;
      const importanceRaw = coerceNumber(parsed.importance);
      const importanceAsked = importanceRaw === void 0 ? void 0 : Math.round(importanceRaw);
      // [local-patch 2026-12-13 P28] 同 remember：夹到 1–4，越界在 dropped 里交代，不悄悄改写。
      const importanceKept = importanceAsked === void 0 ? void 0 : Math.max(IMPORTANCE_MIN, Math.min(IMPORTANCE_MAX, importanceAsked));
      if (importanceKept !== void 0) patch.importance = importanceKept;
      if (typeof parsed.goal === "string" && parsed.goal.trim() && found.level === "topic") patch.goal = parsed.goal.trim();
      if (typeof parsed.project === "string" && (found.level === "project" || found.level === "fact" || found.level === "lesson" || found.level === "rules" || found.level === "topic")) {
        const cleared = parsed.project.trim() === "";
        patch.project = cleared ? null : parsed.project.trim();
        if (!cleared && !isGlobalProject(String(patch.project)) && !String(patch.project).includes(",")) setCurrentProject(workspace, sessionId ?? "unknown", patch.project, dir);
      }
      let keywordsGave = null;
      {
        const kw = normalizeKeywords(parsed.keywords);
        keywordsGave = kw;
        // [local-patch 2026-12-13 P28] 与 remember 同一上限：给了 30 个只留前 24 个，丢的写进 dropped。
        if (kw.length > 0) patch.keywords = kw.length > KEYWORD_CAP ? kw.slice(0, KEYWORD_CAP) : kw;
      }
      // [macro-fusion 0.2.49] 这一段原来只回一个 ok 布尔：字段被这条流水线静默丢掉时，
      // patch 是空的，ok 仍然是 true，于是「一个字段都没写进去」被说成「✅ 已更新」。
      const changed = Object.keys(patch);
      const dropped = updateDropped(parsed, found, importanceRaw, importanceKept, keywordsGave);
      // [macro-fusion 0.19.0 · F44] 版本不同 → 不覆盖，另存一条（判定与文案都在 versionSplitUpdate）
      // [P613] 宏层给原条目追加巩固句/取代句时会引用别的版本号；那是引用，不是把这条记忆改成新版本。
      const split = parsed.__macroAppendOnly === true ? null : versionSplitUpdate(db, found, patch, sessionId);
      if (split) {
        markWritten(workspace, sessionId ?? "unknown", [split.id], dir);
        return { ok: true, id: split.id, level: found.level, changed, dropped, note: split.note };
      }
      let ok = false;
      let note;
      if (changed.length === 0) {
        note =
          "这次什么都没改：一个能写进库的字段都没有。"
          + (dropped.length > 0 ? `没生效的是这些：${dropped.join("；")}。` : "（只给了 id，别的字段一个都没带。）")
          + `要改就带上 ${String(found.level)} 层支持的字段再调一次——这不是「已经更新好了」。`;
      } else {
        ok = db.update(found.level, found.row.id, patch) === true;
        const foundShort = uniqueShortId(db, found.level, found.row.id);
        note = ok
          ? (dropped.length > 0
            ? `✅ 已更新（${found.level} ${foundShort}）：${changed.join(" / ")}。但这几个字段没生效：${dropped.join("；")}——这是「部分生效」，不是全部。`
            : `✅ 已更新（${found.level} ${foundShort}）：${changed.join(" / ")}。`)
          : `找到了这条记忆，但没写进库（${found.level} ${foundShort}）：可能是这行刚被合并/归档，也可能是库被锁住了。稍后再试一次，或先用 memory_read 确认它还在。`;
      }
      if (ok) markWritten(workspace, sessionId ?? "unknown", [found.row.id], dir);
      // [0.2.137] 改内容和写新条目一样会让两个版本并排躺着。原来只有 remember 查冲突，
      // 于是「把旧条目改成新版本号」这条最常走的路反而是唯一不查的路。
      let conflictNote = "";
      if (ok && typeof patch.content === "string") {
        try {
          const projNow = patch.project !== void 0 ? patch.project : found.row.project;
          const siblingsAll = db.list(found.level, { status: "active" }).filter((r) => r.id !== found.row.id);
          const siblings = hiddenSet === null ? siblingsAll : siblingsAll.filter((r) => !isHidden(hiddenSet, r.id));
          conflictNote = conflictWarn(conflictCandidates(siblings, patch.content, projNow), db, "update");
        } catch {
          conflictNote = "";
        }
      }
      const said = [note, conflictNote, typeof patch.content === 'string' ? benchSourceNote(patch.content) : '']
        .filter((s) => s.length > 0)
        .join('\n')
      return { ok, id: found.row.id, level: found.level, changed, dropped, note: said };

    },
    presentCall(args) {
      const parsed = args;
      return { card: "generic", title: `memory_update: ${String(parsed.id ?? "").slice(0, 8)}${parsed.status ? ` \u2192 ${String(parsed.status)}` : ""}`, kind: "write" };
    }
  };
}
function projectWithoutDb(project, hidden) {
  const hiddenCount = hidden === null ? 0 : (typeof hidden.size === "number" ? hidden.size : (Array.isArray(hidden) ? hidden.length : 1));
  const scoped = hiddenCount > 0;
  if (!isGlobalProject(project)) {
    return {
      project,
      text: [
        `【项目：${project}】这个名字在库里一条都对不上` +
          (scoped
            ? `——这句只按你看得见的部分算：你看得见的七层记忆里没有一条的 project 字段写着它；别人的 private 记忆不在这个范围里，所以不是「库里确实没有这个名字」。`
            : `——七层表里没有任何一条记忆的 project 字段写着它。`),
        scoped
          ? '在你可见的范围里还没有任何项目名（你看得见的记忆都没有项目标签）。'
          : '库里现在一个项目名都还没有（所有记忆都没有项目标签）。',
        `这不是「这个项目没有记忆」，是名字没对上——大小写、空格、中英文混写都可能让同一个项目变成两个名字。` +
          `也可以直接 memory_search(query=…) 全库检索。`
      ].join('\n')
    };
  }
  return {
    project,
    text: [
      L("project.empty", { name: project }),
      scoped
        ? '查过你看得见的七层表：project 字段正好写着这个名字的 active 条目是 0 条——别人的 private 记忆不在这个范围里，所以这是「你看不见它的条目」，不是「库里一条都没有」。'
        : '查过七层表：project 字段正好写着这个名字的 active 条目是 0 条，这次是真没有（已归档/已完结的不算）。'
    ].join('\n')
  };
}
function p(workspace, dir, project, exec) {
  if (!existsSync4(assertSafeMemoryDbPath(workspace, dir))) return projectWithoutDb(project, hiddenOf(exec));
  return getDb(workspace, dir);
}
function projectTool(dir) {
  return {
    name: "memory_project",
    description: T("memory_project.description"),
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["project"],
      properties: {
        project: { type: "string", description: T("memory_project.param.project") }
      }
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["project", "text"],
        properties: {
          project: { type: "string" },
          text: { type: "string", description: T("memory_project.out.text") }
        }
      },
      render: (_args, value) => {
        const v = value;
        return [{ type: "text", text: String(v.text ?? "") }];
      }
    },
    async execute(args, exec) {
      refuseOrThrow("read", exec);
      const parsed = args;
      const project = typeof parsed.project === "string" ? parsed.project.trim() : "";
      if (!project) {
        if (parsed.project !== undefined && parsed.project !== null && typeof parsed.project !== "string") throw shapeArgError("memory_project", "project", parsed.project, "\u6CA1\u6709\u67E5");
        throw new Error("memory_project: project \u4E0D\u80FD\u4E3A\u7A7A");
      }
      const workspace = workspaceOf(exec);
      if (!workspace) throw new Error("memory_project: \u65E0\u6CD5\u786E\u5B9A\u5DE5\u4F5C\u533A\uFF08\u4F1A\u8BDD\u65E0 cwd\uFF09\u2014\u2014\u8BB0\u5FC6\u5DE5\u5177\u9700\u5728\u6709\u5DE5\u4F5C\u533A cwd \u7684\u4F1A\u8BDD\u5185\u8C03\u7528\uFF0C\u5916\u90E8/\u65E0\u4F1A\u8BDD\u8C03\u7528\u94FE\u4E0D\u53D7\u652F\u6301\uFF08#94\uFF09");
      const db=p(workspace,dir,project,exec);if(!db.path)return db;
      const sessionId = sessionIdOf(exec);
      if (!isGlobalProject(project) && !project.includes(",")) setCurrentProject(workspace, sessionId ?? "unknown", project, dir);
      markProjectQueried(workspace, sessionId ?? "unknown", project, dir);
      const hidden = hiddenOf(exec);
      const text = buildProjectSectionText(db, workspace, project, dir, { hidden });
      if (text === null) {
        // [macro-fusion 0.2.47] 空全景原来只有一句「该项目暂无记忆条目」。
        // 三种情况共用它：① 名字一条都对不上（拼错 / 大小写 / 中英混写）
        // ② 名字对得上，但 project 层与 rules 层都空着，而 fact/lesson/topic 里还有一堆
        // ③ 真的七层都查过、一条都没有。只有 ③ 才是结论。
        // [0.45.0] 有 hidden 时，连项目名和分层计数也只能按「这个人看得见的」算。
        // 不能简单把 known 清空：那会把「名字拼错了」误报成「这个项目真没有记忆」。
        const allKnown = typeof db.listProjectNames === 'function' ? db.listProjectNames() : [];
        const known = hidden === null
          ? allKnown
          : allKnown.filter((name) => LEVELS.some((level) => (db.list(level, {}) ?? []).some((r) => projectList(r.project).includes(name) && !isHidden(hidden, r.id))));
        const lower = project.toLowerCase();
        const matched = isGlobalProject(project) || known.some((n) => n === project || n.toLowerCase() === lower);
        const counts = [
          ['fact', db.list('fact', { status: 'active' }).filter((r) => projectViewIncludes(r.project, project) && !isHidden(hidden, r.id)).length],
          ['lesson', db.list('lesson', { status: 'active' }).filter((r) => projectViewIncludes(r.project, project) && !isHidden(hidden, r.id)).length],
          ['topic', db.list('topic', { status: 'active' }).filter((r) => projectViewIncludes(r.project, project) && !isHidden(hidden, r.id)).length]
        ];
        const total = counts.reduce((a, [, n]) => a + n, 0);
        if (total > 0) {
          const brief = counts.filter(([, n]) => n > 0).map(([lv, n]) => `${lv} ${n}`).join(' / ');
          return {
            project,
            text: [
              L("project.profileEmpty", { name: project }),
              `但这个项目在别的层还有 ${total} 条记忆（${brief}）。`,
              `这不是「这个项目没有记忆」——用 memory_search(project="${project}", query=…) 能把它们捞出来；` +
                `想让全景段落有内容，可以用 memory_remember 往 project 层的子类里补。`
            ].join('\n')
          };
        }
        // [local-patch 2026-12-13 P145] 这个人眼前有没有别人看不见的条目：有的话，
        // 「库里没有」这种绝对话一句都不能说，只能按「你看得见的范围」说。
        const hiddenCount = hidden === null ? 0 : (typeof hidden.size === 'number' ? hidden.size : (Array.isArray(hidden) ? hidden.length : 1));
        const scoped = hiddenCount > 0;
        if (!matched) {
          const sample = known.slice(0, 12);
          // [local-patch 2026-12-13 P145] hidden 非空时，上面那句「七层表里没有任何一条」是假的：
          // 别人的 private 记忆正好在这七层里，只是不在这个人的可见范围。牌子（一条都对不上）
          // 保留给 CLI / 契约判定，后面紧跟一句限定，别让它读成「库里确实没有这个名字」。
          return {
            project,
            text: [
              `【项目：${project}】这个名字在库里一条都对不上` +
                (scoped
                  ? `——这句只按你看得见的部分算：你看得见的七层记忆里没有一条的 project 字段写着它；别人的 private 记忆不在这个范围里，所以不是「库里确实没有这个名字」。`
                  : `——七层表里没有任何一条记忆的 project 字段写着它。`),
              sample.length > 0
                ? `库里现有的项目名：${sample.join(' / ')}${known.length > sample.length ? ` …（共 ${known.length} 个）` : ''}。`
                : scoped
                  ? '在你可见的范围里还没有任何项目名（你看得见的记忆都没有项目标签）。'
                  : '库里现在一个项目名都还没有（所有记忆都没有项目标签）。',
              `这不是「这个项目没有记忆」，是名字没对上——大小写、空格、中英文混写都可能让同一个项目变成两个名字。` +
                `也可以直接 memory_search(query=…) 全库检索。`
            ].join('\n')
          };
        }
        return {
          project,
          text: [
            L("project.empty", { name: project }),
            scoped
              ? '查过你看得见的七层表：project 字段正好写着这个名字的 active 条目是 0 条——别人的 private 记忆不在这个范围里，所以这是「你看不见它的条目」，不是「库里一条都没有」。'
              : '查过七层表：project 字段正好写着这个名字的 active 条目是 0 条，这次是真没有（已归档/已完结的不算）。'
          ].join('\n')
        };
      }
      return { project, text };
    },
    presentCall(args) {
      const parsed = args;
      return { card: "generic", title: `memory_project: ${String(parsed.project ?? "").slice(0, 24)}`, kind: "read" };
    }
  };
}
function homeTool() {
  return {
    name: "memory_home",
    description: T("memory_home.description"),
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        target: { type: "string", description: T("memory_home.param.target") }
      }
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["note"],
        properties: { note: { type: "string", description: T("memory_home.out.note") } }
      },
      render: (_args, value) => {
        const v = value;
        return [{ type: "text", text: String(v.note ?? "") }];
      }
    },
    async execute(args) {
      const parsed = args;
      const presets = homeDirPresets();
      const raw = typeof parsed.target === "string" ? parsed.target.trim() : "";
      if (raw === "") {
        return { note: [
          `\u5F53\u524D\u5168\u5C40\u6570\u636E\u76EE\u5F55\uFF1A${activeHomeDir()}`,
          `\u9884\u8BBE default\uFF08\u7CFB\u7EDF\u7528\u6237\u4E3B\u76EE\u5F55\uFF09\uFF1A${presets.default}`,
          `\u9884\u8BBE dsh-storage\uFF08DSH \u6839\u76EE\u5F55 Storage\uFF09\uFF1A${presets["dsh-storage"]}`,
          `\u9884\u8BBE plugin-root\uFF08\u63D2\u4EF6\u672C\u4F53\u6839\u76EE\u5F55\uFF09\uFF1A${presets["plugin-root"]}`,
          `\u4E0D\u4FEE\u6539\u5219\u4E0D\u4F20 target\uFF1B\u8981\u5207\u6362\u8BF7\u4F20\u9884\u8BBE\u6807\u8BB0\u6216\u7EDD\u5BF9\u8DEF\u5F84\u3002`
        ].join("\n") };
      }
      const LEGAL = ["default", "dsh-storage", "plugin-root"];
      const target = resolveHomeDir(raw);
      const downgraded = target === resolveHomeDir(void 0) && !LEGAL.includes(raw);
      if (downgraded) {
        return { note: `\u65E0\u6CD5\u8BC6\u522B\u7684 target\uFF1A"${raw}"\uFF08\u53EF\u7528\u9884\u8BBE\u6807\u8BB0\u6216\u7EDD\u5BF9\u8DEF\u5F84\uFF09\u3002\u5F53\u524D\u76EE\u5F55\u672A\u53D8\uFF1A${activeHomeDir()}` };
      }
      const sw = switchHomeDir(target);
      if (sw.mode === "same") return { note: `\u5168\u5C40\u6570\u636E\u76EE\u5F55\u672C\u5C31\u662F ${sw.to}\uFF0C\u672A\u53D8\u66F4\u3002` };
      if (sw.mode === "failed") return { note: `\u5207\u6362\u5931\u8D25\uFF1A${sw.error}\u3002\u4ECD\u4F7F\u7528 ${sw.from}\uFF0C\u6570\u636E\u672A\u53D7\u5F71\u54CD\uFF0C\u53EF\u7A0D\u540E\u91CD\u8BD5\u3002` };
      if (sw.mode === "reused-nonempty") return { note: `\u5DF2\u5207\u6362\u4E3A ${sw.to}\uFF08\u76EE\u6807\u76EE\u5F55\u5DF2\u6709\u5185\u5BB9\uFF0C\u76F4\u63A5\u542F\u7528\u3001\u672A\u8986\u76D6\uFF09\u3002\u65E7\u76EE\u5F55 ${sw.from} \u539F\u6837\u4FDD\u7559\u3002` };
      if (sw.mode === "rename") return { note: `\u5DF2\u5207\u6362\u4E3A ${sw.to}\uFF1A\u81EA ${sw.from} \u79FB\u52A8 ${sw.files} \u9879\u5B8C\u6210\uFF08\u540C\u76D8\u79FB\u52A8\uFF09\u3002\u5982\u672C\u673A\u6709\u591A\u4E2A dsh \u5B9E\u4F8B\u5171\u4EAB\u65E7\u76EE\u5F55\uFF0C\u8BF7\u540C\u6B65\u4FEE\u6539\u5B83\u4EEC\u7684\u8BBE\u7F6E\u3002` };
      return { note: `\u5DF2\u5207\u6362\u4E3A ${sw.to}\uFF1A\u81EA ${sw.from} \u590D\u5236 ${sw.files} \u9879\uFF08\u8DE8\u76D8\u590D\u5236\u4E3A\u5FEB\u7167\uFF09\u3002\u65E7\u76EE\u5F55 ${sw.from} \u4FDD\u7559\u672A\u5220\uFF0C\u786E\u8BA4\u65E0\u8BEF\u540E\u53EF\u624B\u52A8\u5220\u9664\uFF1B\u82E5\u591A\u4E2A dsh \u5B9E\u4F8B\u5171\u4EAB\u65E7\u76EE\u5F55\uFF0C\u8BF7\u540C\u6B65\u4FEE\u6539\u5176\u4ED6\u5B9E\u4F8B\u7684\u8BBE\u7F6E\u3002` };
    }
  };
}
function registerMemoryTools(register, dir = ".dsh-meow", view) {
  register(rememberTool(dir));
  register(searchTool(dir, view));
  register(findSimilarTool(dir));
  register(readTool(dir));
  register(updateTool(dir));
  register(projectTool(dir));
  register(homeTool());
}

// src/source.ts
// [macro-fusion 0.2.80] 注入消息的 kind 是宿主聊天卡上直接显示的字符串（上下文注入 · <kind>），
// 所以这里要写融合后的名字「宏记忆 / macro-memory」，而不是上游的 meow-memory。
// 历史会话里已经落盘的 kind 仍是 plugin:meow-memory，识别时必须一起认，否则老快照会被
// 当成普通用户消息重新算一遍（重复注入 / 反复召回）。
var PLUGIN_NAME = "meow-memory";
var PLUGIN_KIND = "plugin:macro-memory";
var LEGACY_PLUGIN_KINDS = ["plugin:meow-memory", `plugin:${PLUGIN_NAME}`];
var PLUGIN_SOURCE = { kind: PLUGIN_KIND };
function isMeowSource(source) {
  if (source === null || typeof source !== "object") return false;
  const record = source;
  if (record.kind === PLUGIN_KIND) return true;
  if (LEGACY_PLUGIN_KINDS.includes(record.kind)) return true;
  return record.kind === "plugin" && record.plugin === PLUGIN_NAME;
}

// src/dream.ts
var DREAM_MARKER = "[meow-memory-dream]";
function shortSessionId(sid) {
  return (sid.startsWith("session-") ? sid.slice(8) : sid).slice(0, 8);
}
function dreamLog(ws, dir, msg) {
  try {
    appendDreamLog(ws, dir, `[${(/* @__PURE__ */ new Date()).toISOString()}] ${msg}
`);
  } catch {
  }
}
/** [macro-fusion 0.2.97] 读某个工作区的 dream 账本：面板要说的每一句都从这里出，别的地方不许自己猜。
 *  missing 分四种：'' 正常；'no-workspace' 会话没有 cwd；'no-db' 这个工作区还没建记忆库；
 *  'read-failed: …' 库在但读不出来（原因原样带出）——「没账本」和「读不出来」不能合成一句话。 */
function readDreamLedger(workspace, dir = ".dsh-meow", limit = 5, offset = 0, project = "", since = 0, until = 0, hidden = null) {
  const empty = { rows: [], path: "", missing: "no-workspace", total: 0 };
  if (typeof workspace !== "string" || workspace.length === 0) return empty;
  const path = memoryDbPath(workspace, dir);
  if (!existsSync8(path)) return { rows: [], path, missing: "no-db", total: 0 };
  try {
    const db = getDb(workspace, dir);
    // [macro-fusion 0.2.100] 分页要一个总数：翻到第几页、还有几条更早，只能从这里来，
    // 不许拿「这一页返回了几条」凑（最后一页会短，那是页面短，不是账本短）。
    // [macro-fusion 0.2.101] 带 project 时 total 也必须是筛后的数——两个数各算一套就会翻出空页。
    // [macro-fusion 0.2.105] since / until（毫秒，闭区间）同理：行和总数一起过同一把筛子。
    return {
      rows: db.recentDreamsPage(limit, offset, project, since, until, hidden),
      path,
      missing: "",
      total: db.dreamCountOf(project, since, until, hidden),
    };
  } catch (e) {
    return { rows: [], path, missing: `read-failed: ${e instanceof Error ? e.message : String(e)}`, total: 0 };
  }
}

/** [macro-fusion 0.2.105] 账本覆盖的时间范围（最早 / 最新，毫秒）。
 *  筛出一段空结果时，面板要能说「这段时间里没有」而不是「账本里没有」——两者的修法完全不同。 */
function readDreamSpan(workspace, dir = ".dsh-meow", hidden = null) {
  if (typeof workspace !== "string" || workspace.length === 0) return { first: 0, last: 0, path: "", missing: "no-workspace" };
  const path = memoryDbPath(workspace, dir);
  if (!existsSync8(path)) return { first: 0, last: 0, path, missing: "no-db" };
  try {
    const got = getDb(workspace, dir).dreamsSpan(hidden);
    return { first: got.first, last: got.last, path, missing: "" };
  } catch (e) {
    return { first: 0, last: 0, path, missing: `read-failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** [macro-fusion 0.2.101] 账本里出现过哪些项目段、各出现几次。
 *  这是「按项目翻账」的入口：面板先告诉你有哪几个项目，再说每个项目能筛出几条。
 *  missing 三态与 readDreamLedger 一样分开说，理由也一样——没库和读不开是两种修法。 */
function readDreamProjects(workspace, dir = ".dsh-meow", limit = 5, hidden = null) {
  if (typeof workspace !== "string" || workspace.length === 0) return { items: [], total: 0, path: "", missing: "no-workspace" };
  const path = memoryDbPath(workspace, dir);
  if (!existsSync8(path)) return { items: [], total: 0, path, missing: "no-db" };
  try {
    const got = getDb(workspace, dir).dreamProjects(limit, hidden);
    return { items: got.items, total: got.total, path, missing: "" };
  } catch (e) {
    return { items: [], total: 0, path, missing: `read-failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** [macro-fusion 0.2.100] 单条账：面板要摊开一条的原文时走这里。
 *  rank 是「第几近」（1 = 最新，和面板上的 #k 同一个编号），不暴露 rowid——
 *  对外的句柄只有一种口径，内部 id 只用来定位，免得同一个位置有两种叫法。
 *  missing 在 readDreamLedger 四态之外多一个 'no-row'：账本在、就是没有第 rank 条。 */
function readDreamRecord(workspace, dir = ".dsh-meow", rank = 1, hidden = null) {
  if (typeof workspace !== "string" || workspace.length === 0) return { row: null, prev: null, path: "", missing: "no-workspace", total: 0 };
  const path = memoryDbPath(workspace, dir);
  if (!existsSync8(path)) return { row: null, prev: null, path, missing: "no-db", total: 0 };
  const asked = Math.trunc(Number(rank));
  const k = Number.isFinite(asked) && asked > 0 ? asked : 1;
  try {
    const db = getDb(workspace, dir);
    const total = db.dreamCountOf("", 0, 0, hidden);
    if (k > total) return { row: null, prev: null, path, missing: "no-row", total };
    const rows = db.recentDreamsPage(2, k - 1, "", 0, 0, hidden);
    return { row: rows[0] ?? null, prev: rows[1] ?? null, path, missing: "", total };
  } catch (e) {
    return { row: null, prev: null, path, missing: `read-failed: ${e instanceof Error ? e.message : String(e)}`, total: 0 };
  }
}

/** [macro-fusion 0.2.104] 按稳定引用读一条账：ref 是 r<N> 里的 N（dream_log.id）。
 *  与 readDreamRecord（按第几近）分工：那个编号会随新账往下挪，这个不会——同样一条账，
 *  引用是「它自己」，第几近是「它此刻排第几」。missing 在四态之外同样多一个 'no-row'。 */
function readDreamRecordByRef(workspace, dir = ".dsh-meow", ref = 0, hidden = null) {
  if (typeof workspace !== "string" || workspace.length === 0) return { row: null, prev: null, rank: 0, path: "", missing: "no-workspace", total: 0 };
  const path = memoryDbPath(workspace, dir);
  if (!existsSync8(path)) return { row: null, prev: null, rank: 0, path, missing: "no-db", total: 0 };
  const asked = Math.trunc(Number(ref));
  const key = Number.isFinite(asked) && asked > 0 ? asked : 0;
  try {
    const db = getDb(workspace, dir);
    const total = db.dreamCountOf("", 0, 0, hidden);
    const row = db.dreamById(key);
    if (!row) return { row: null, prev: null, rank: 0, path, missing: "no-row", total };
    // 这一行引用了别人的 private：不是「没有这条」，是「有，但不给你看」。
    if (dreamRowHidden(row, hidden, db)) return { row: null, prev: null, rank: 0, path, missing: "hidden", total };
    const rank = db.dreamRankOf(key, hidden);
    const rows = rank > 0 ? db.recentDreamsPage(2, rank - 1, "", 0, 0, hidden) : [];
    return { row: row ?? rows[0] ?? null, prev: rows[1] ?? null, rank, path, missing: "", total };
  } catch (e) {
    return { row: null, prev: null, rank: 0, path, missing: `read-failed: ${e instanceof Error ? e.message : String(e)}`, total: 0 };
  }
}

/** [macro-fusion 0.2.115] 一段连着的账：从第 offset 近开始往下取 limit 条。
 *  为什么不留着「一条一条按第几近取」：跨轮追踪要问的是「这一对在更早的几轮里出现过没有」，
 *  逐条取就是 N 次查库、还得自己拼次序；这里一次取出，次序与 recentDreamsPage 同一把尺子
 *  （run_at DESC, rowid DESC），面板上的「第 k 近」和这里的下标才说得通。
 *  missing 四态照旧，另加 'bad-arg' 只在 offset 写坏时出现（写坏就地打回，不猜）。 */
function readDreamRecords(workspace, dir = ".dsh-meow", limit = 5, offset = 0, hidden = null) {
  if (typeof workspace !== "string" || workspace.length === 0) return { rows: [], missing: "no-workspace", total: 0, path: "" };
  const path = memoryDbPath(workspace, dir);
  if (!existsSync8(path)) return { rows: [], missing: "no-db", total: 0, path };
  const askedLimit = Math.trunc(Number(limit));
  const n = Math.min(50, Math.max(1, Number.isFinite(askedLimit) && askedLimit > 0 ? askedLimit : 5));
  const askedOffset = Math.trunc(Number(offset));
  if (!Number.isFinite(askedOffset) || askedOffset < 0) return { rows: [], missing: "bad-arg", total: 0, path };
  try {
    const db = getDb(workspace, dir);
    const total = db.dreamCountOf("", 0, 0, hidden);
    const rows = db.recentDreamsPage(n, askedOffset, "", 0, 0, hidden);
    return { rows, missing: "", total, path };
  } catch (e) {
    return { rows: [], missing: `read-failed: ${e instanceof Error ? e.message : String(e)}`, total: 0, path };
  }
}

/** [macro-fusion 0.2.116] 按 id 取几条记忆的现状（跨七层）。
 *  为什么读侧需要这个：面板要说清「上一轮报的那一对，这一轮怎么不见了」，只能看这两条**现在**长什么样
 *  （还在不在、status 是什么、updated_at 之后动过没有）；重跑一遍冲突检测不算数——那是用今天的库去猜昨天的判断。
 *  返回 { rows, missing, path }：`rows` 是 fromRow 后的真行（含 level / status / updated_at），
 *  一个 id 在七层里可能命中多条（短 id 前缀），全部带出、由调用方自己判歧义；`missing` 只在参数写坏时非空。 */
function readRowsByIds(workspace, dir = ".dsh-meow", ids = []) {
  if (typeof workspace !== "string" || workspace.length === 0) return { rows: [], missing: "no-workspace", path: "" };
  const asked = Array.isArray(ids) ? ids.map((x) => String(x ?? "").trim()).filter((x) => x !== "") : [];
  if (asked.length === 0) return { rows: [], missing: "bad-arg", path: memoryDbPath(workspace, dir) };
  const path = memoryDbPath(workspace, dir);
  if (!existsSync8(path)) return { rows: [], missing: "no-db", path };
  const cap = asked.slice(0, 20);
  try {
    const db = getDb(workspace, dir);
    const rows = [];
    for (const id of cap) {
      const matches = typeof db.findByIdAll === "function" ? db.findByIdAll(id) : [];
      for (const m of Array.isArray(matches) ? matches : []) rows.push({ ...m.row, sessionLevel: m.level });
    }
    return { rows, missing: "", path };
  } catch (e) {
    return { rows: [], missing: `read-failed: ${e instanceof Error ? e.message : String(e)}`, path };
  }
}

var LEVEL_ORDER = { project: 0, topic: 1, fact: 2, lesson: 3, rules: 4, soul: 5, user: 6 };function formatTime(t) {
  return new Date(t).toISOString().slice(0, 16).replace("T", " ");
}
function groupByProject(rows) {
  const byProject = /* @__PURE__ */ new Map();
  for (const r of rows) {
    const list = projectList(r.project);
    const key = list.length > 0 ? list[0] : "";
    if (!byProject.has(key)) byProject.set(key, []);
    byProject.get(key).push(r);
  }
  for (const list of byProject.values()) {
    list.sort((a, b) => {
      const l = LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level];
      if (l !== 0) return l;
      return a.created_at - b.created_at;
    });
  }
  return [...byProject.entries()].sort((a, b) => a[0] === "" ? 1 : b[0] === "" ? -1 : a[0].localeCompare(b[0])).map(([name2, rows2]) => ({ name: name2, rows: rows2 }));
}
function collectDreamRounds(db, sessionId, workspace, dir = ".dsh-meow", rulesReviewDays = DEFAULT_RULES_REVIEW_DAYS) {
  const seen = /* @__PURE__ */ new Set([...readSeen(workspace, sessionId, dir), ...readWritten(workspace, sessionId, dir)]);
  const atomic = [];
  const topic = [];
  for (const level of ["project", "fact", "lesson", "rules", "soul", "user"]) {
    for (const r of db.list(level)) {
      if (!(r.source_session === sessionId || seen.has(r.id))) continue;
      if (level === "rules" && rulesReviewDays > 0 && Date.now() - r.updated_at > rulesReviewDays * 864e5) continue;
      atomic.push(r);
    }
  }
  for (const r of db.list("topic")) {
    if (r.source_session === sessionId || seen.has(r.id)) topic.push(r);
  }
  const rounds = [];
  if (atomic.length > 0) rounds.push({ kind: "atomic", groups: groupByProject(atomic) });
  // [local-patch 2026-12-13 P30] 空 topic 轮原来无条件进清单，于是 rounds 永远 ≥ 1，
  // startWindowDream 的 `rounds.length === 0`（noRounds）成了死代码：一条记忆都没有的新窗口
  // 也会 claim 租约、把一整轮 dream 指令塞进会话，烧一次模型轮次还说「已触发」。
  // 只在真有 topic 时才加这一轮；真没有就回空清单，让上层走「盘点过为空」。
  if (topic.length > 0) rounds.push({ kind: "topic", groups: groupByProject(topic) });
  const projects = /* @__PURE__ */ new Set();
  for (const r of [...atomic, ...topic]) for (const p of projectList(r.project)) projects.add(p);
  if (projects.size > 0) rounds.push({ kind: "project-summary", groups: [], projects: [...projects].sort() });
  return rounds;
}
function formatRow(r, kwLabel, noneLabel) {
  const head = r.content.replace(/\s+/g, " ").trim();
  const meta = [r.level];
  if (r.level === "project" && r.subcategory) meta.push(r.subcategory);
  if (r.title) meta.push(`\u300A${r.title}\u300B`);
  if (r.status !== "active") meta.push(r.status);
  meta.push(`${r.id} ${formatTime(r.updated_at)}`);
  const kw = (r.keywords ?? []).filter((k) => typeof k === "string" && k.length > 0);
  const kwLine = kw.length > 0 ? kw.join(", ") : noneLabel;
  return `- [${meta.join(" ")}] ${head}
  ${kwLabel} ${kwLine}`;
}
// [macro-fusion 0.2.92] dream 是全库唯一「回头看旧条目」的地方，可它的清单里从来没说清
// 「哪两条其实是同一句话」：0.2.88 的跨层重复只在**写入**时点名，0.2.90 的 repeat 只在**检索**里报。
// 整理时靠模型自己扫字面，清单几十条必然漏——而漏掉的代价是同一句话永久占两份首轮注入预算。
// 这里先用写侧同一把尺子（正文词集 Jaccard，门槛 DEDUP_THRESHOLD）把对子算出来，一行一对端上去。
// 只算本组已有的行（不跨窗口），组内两两比较：行数 ≤ 数十，词集已缓存，代价可忽略。
// [macro-fusion 0.2.92] 同一批写下的两条 id 前 8 位常常一模一样（时间戳前缀），于是重复对会印成
// 「0mwo20eo ⇄ 0mwo20eo」——读的人只能理解为「自己和自己重复」。清单里出现的短 id 必须相互可区分：
// 从 8 位起，只要和清单里任何另一个 id 撞前缀就往下延，直到不同为止。
function uniqueShortIdsAmong(rows, min = 8, db = null) {
  const ids = rows.map((r) => String(r.id ?? ""));
  const out = /* @__PURE__ */ new Map();
  const levelOf = /* @__PURE__ */ new Map();
  if (db) for (const r of rows) if (r && r.id) levelOf.set(String(r.id), String(r.level ?? ""));
  for (const id of ids) {
    if (db) {
      out.set(id, uniqueShortId(db, levelOf.get(id) ?? "", id, min));
      continue;
    }
    let n = min;
    while (n < id.length && ids.some((o) => o !== id && o.slice(0, n) === id.slice(0, n))) n++;
    out.set(id, id.slice(0, n));
  }
  return out;
}
// [macro-fusion 0.2.93] 一对重复该由哪一轮负责说：返回轮次下标（先出现的那一轮），没有则 -1。
// 这样跨 atomic / topic 的对子只印一次，而不是在两轮消息里各印一遍。
function dreamPairOwner(rounds, pair) {
  const ids = /* @__PURE__ */ new Set([String(pair.a.id ?? ""), String(pair.b.id ?? "")]);
  for (let i = 0; i < rounds.length; i++) {
    for (const g of rounds[i].groups ?? []) {
      for (const r of g.rows) if (ids.has(String(r.id ?? ""))) return i;
    }
  }
  return -1;
}
// [macro-fusion 0.2.96] 同一批行的词集要算三遍（逐字重复对、重复详写对、计划摘要），tokenize 是纯函数：
// 按「id + updated_at」记一份，三个消费者共用一张词表。改过内容的条目 updated_at 会变，读不到陈旧词集；
// 超过 4096 条整表清空（dream 一轮只有几十行，这个上限纯属防守）。
var dreamTokenMemo = new Map();
function rowTokenSet(r) {
  const key = `${String(r.id ?? "")}\u0000${String(r.updated_at ?? "")}`;
  const hit = dreamTokenMemo.get(key);
  if (hit !== void 0) return hit;
  const set = new Set(tokenize(String(r.content ?? "")));
  if (dreamTokenMemo.size > 4096) dreamTokenMemo.clear();
  dreamTokenMemo.set(key, set);
  return set;
}
var DREAM_DUP_MAX = 5;
// [macro-fusion 0.2.102] max：清单只印前 5 对（一屏够读），但「这一轮撞上几对」是个事实，
// 不能拿「列表截了几条」冒充。数的时候传 Infinity，印的时候用默认值。
function dreamDupPairs(rows, threshold = DEDUP_THRESHOLD, max = DREAM_DUP_MAX) {
  if (rows.length < 2) return [];
  const sets = rows.map(rowTokenSet);
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    const a = sets[i];
    if (a.size === 0) continue;
    for (let j = i + 1; j < rows.length; j++) {
      const b = sets[j];
      if (b.size === 0) continue;
      const rep = overlapOfSets(a, b);
      if (rep < threshold) continue;
      out.push({ a: rows[i], b: rows[j], repeat: Math.round(rep * 1e3) / 1e3 });
    }
  }
  out.sort((x, y) => y.repeat - x.repeat);
  return out.slice(0, max);
}
// [macro-fusion 0.2.94] 同一件事的另一种形态：一条短摘录 + 一条长详写。这种对子的逐字重复度天然很低
//（实测 15 词 ⇄ 92 词只有 0.16，15 词 ⇄ 32 词也只有 0.47），上面那块（≥80%）与写侧 DEDUP_THRESHOLD
// 都抓不到，但它们确实是同一句话存了两层，只是叠成了「摘要 + 全文」。
// 判据换成覆盖度：短的那条有几个词出现在长的那条里（取小集合做分母），再套两道闸——
// 短的那条至少要有 DREAM_COVER_MIN_WORDS 个不同的词（拦住「一个短语碰巧出现在长文里」被当成重复，
// 这条不能用长度比来挡：实测最常见的形态就是 15 词 ⇄ 92 词，比值只有 0.16）；
// 比值上限 DREAM_COVER_RATIO_MAX 拦住「两条差不多长，本就该各说各的」。
// 与 ≥80% 的逐字重复对互斥（重复度已经够高的不走这一块），同一对不会印两遍。
var DREAM_COVER_MIN = 0.9;
var DREAM_COVER_MIN_WORDS = 8;
var DREAM_COVER_RATIO_MAX = 0.75;
// [macro-fusion 0.2.95] 覆盖度只回答「是不是同一件事」，不回答「合并会不会漏字」。
// 真正的风险在短条那 10% 没落进长条的词：只让模型「合成一条」，它多半把短条整条扔掉，
// 那 10% 就跟着没了。所以把短条里长条没有的词算出来，直接写在处方行上（最多念 DREAM_MERGE_WORDS 个）。
// 一个都没有时也别留白——那正好说明这次合并是无损的，直接保留长条即可。
var DREAM_MERGE_WORDS = 6;
function missingWordsOf(smallSet, bigSet, max = DREAM_MERGE_WORDS) {
  const out = [];
  for (const w of smallSet) if (!bigSet.has(w)) out.push(w);
  out.sort((x, y) => y.length - x.length || (x < y ? -1 : x > y ? 1 : 0));
  return { total: out.length, sample: out.slice(0, max) };
}
function coverOfSets(a, b) {
  const small = a.size <= b.size ? a : b;
  const big = a.size <= b.size ? b : a;
  if (small.size === 0) return 0;
  let inter = 0;
  for (const x of small) if (big.has(x)) inter++;
  return inter / small.size;
}
function dreamCoverPairs(rows, minContain = DREAM_COVER_MIN, max = DREAM_DUP_MAX) {
  if (rows.length < 2) return [];
  const sets = rows.map(rowTokenSet);
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    const a = sets[i];
    if (a.size === 0) continue;
    for (let j = i + 1; j < rows.length; j++) {
      const b = sets[j];
      if (b.size === 0) continue;
      const smallWords = Math.min(a.size, b.size);
      const ratio = smallWords / Math.max(a.size, b.size);
      if (smallWords < DREAM_COVER_MIN_WORDS || ratio > DREAM_COVER_RATIO_MAX) continue;
      const cov = coverOfSets(a, b);
      if (cov < minContain) continue;
      if (overlapOfSets(a, b) >= DEDUP_THRESHOLD) continue;
      const shortRow = a.size <= b.size ? rows[i] : rows[j];
      const longRow = a.size <= b.size ? rows[j] : rows[i];
      const miss = missingWordsOf(a.size <= b.size ? a : b, a.size <= b.size ? b : a);
      out.push({ a: shortRow, b: longRow, contain: Math.round(cov * 1e3) / 1e3, ratio: Math.round(ratio * 1e3) / 1e3, missing: miss.total, words: miss.sample });
    }
  }
  out.sort((x, y) => y.contain - x.contain);
  return out.slice(0, max);
}
// [macro-fusion 0.2.114] 上面两块（逐字重复 / 重复详写）回答的都是「同一句话存了两份」。
// 还有另一种形态它们都抓不到，而那一种才是真会让记忆变错的：**同一件事写成了两种说法**。
// 例：一条说「DSH 在 C 盘」、另一条说「DSH 已经搬到 D 盘」——逐字重复度不到 30%，覆盖度也够不着
// 「摘要 + 全文」，两块都不出声，可它们一起被召回就是自相矛盾。手册里那句「冲突以时间戳最新者为准」
// 此前在代码里没有任何落地：没人检测，也就没人知道什么时候该用这条规则。
// 判据刻意窄，宁可漏也不误报（误报会让整理时的模型去改本来对的条目）：
//  ① 同题：两条关键词交集 ≥ DREAM_CONFLICT_KEYS。关键词是写记忆时亲手挑的主题标签，比正文词集
//     更能说明「说的是同一件事」；正文词集的 Jaccard 只用来排除重复，不用来判定同题。
//  ② 既不是重复（< DEDUP_THRESHOLD），也不是摘要+全文（< DREAM_COVER_MIN）——那两块各有自己的处置，
//     同一对不印两遍。
//  ③ 两条都写了数字/版本，且数字集合**不完全相同**：只有「同一件事 + 数字不一样」才有两种说法的嫌疑。
//     措辞不同而数字一致的不算冲突，那是复述。
// 不做判决：只把两种说法与更新时间摆在一起，谁新由时间戳说，改哪条由整理时的模型决断。
var DREAM_CONFLICT_MAX = 3;
var DREAM_CONFLICT_KEYS = 2;
var DREAM_CONFLICT_NUMS = 3;
var DREAM_CONFLICT_KEYS_SAMPLE = 4;
function rowKeywordSet(r) {
  const out = new Set();
  for (const k of Array.isArray(r.keywords) ? r.keywords : []) {
    const s = String(k ?? "").trim().toLowerCase();
    if (s !== "") out.add(s);
  }
  return out;
}
// 数字/版本号：0.2.113、1795165494、2026-11-20、3,826,540 都算；同一串只算一次。
function rowNumberSet(r) {
  const out = new Set();
  const re = /\d+(?:[.,:\/-]\d+)*/g;
  let m;
  while ((m = re.exec(String(r.content ?? ""))) !== null) out.add(m[0]);
  return out;
}
function sameNumberSet(a, b) {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}
function dreamConflictPairs(rows, max = DREAM_CONFLICT_MAX) {
  // 归档的那条不算：归档本身就是「这条已作废」的处置，再报一次只是催人做已经做过的事。
  const live = rows.filter((r) => String(r.status ?? "active") !== "archived");
  if (live.length < 2) return [];
  const sets = live.map(rowTokenSet);
  const kws = live.map(rowKeywordSet);
  const nums = live.map(rowNumberSet);
  const out = [];
  for (let i = 0; i < live.length; i++) {
    if (nums[i].size === 0) continue;
    for (let j = i + 1; j < live.length; j++) {
      if (nums[j].size === 0) continue;
      const shared = [];
      for (const k of kws[i]) if (kws[j].has(k)) shared.push(k);
      if (shared.length < DREAM_CONFLICT_KEYS) continue;
      if (sets[i].size === 0 || sets[j].size === 0) continue;
      if (overlapOfSets(sets[i], sets[j]) >= DEDUP_THRESHOLD) continue;
      if (coverOfSets(sets[i], sets[j]) >= DREAM_COVER_MIN) continue;
      if (sameNumberSet(nums[i], nums[j])) continue;
      const onlyA = [...nums[i]].filter((x) => !nums[j].has(x));
      const onlyB = [...nums[j]].filter((x) => !nums[i].has(x));
      const ta = Number(live[i].updated_at) || 0;
      const tb = Number(live[j].updated_at) || 0;
      out.push({
        a: live[i],
        b: live[j],
        shared: shared.slice(0, DREAM_CONFLICT_KEYS_SAMPLE),
        sharedTotal: shared.length,
        onlyA: onlyA.slice(0, DREAM_CONFLICT_NUMS),
        onlyB: onlyB.slice(0, DREAM_CONFLICT_NUMS),
        onlyACount: onlyA.length,
        onlyBCount: onlyB.length,
        newer: ta === tb ? "both" : ta > tb ? "a" : "b"
      });
    }
  }
  // 越新越靠前：整理时先看最可能正在出问题的那一对。
  const stamp = (p) => Math.max(Number(p.a.updated_at) || 0, Number(p.b.updated_at) || 0);
  out.sort((x, y) => stamp(y) - stamp(x));
  return out.slice(0, max);
}
// [macro-fusion 0.2.142] 第三种只出声不出人：一条正文写着「（已被取代：xxxx——）」，
// 而那个 xxxx 现在不在库、或者前 8 位撞了一堆认不出是谁。上面三个块都看不见它：
//   · 逐字重复 / 重复详写比的是正文相似度，可接手与被接手本来就不像；
//   · 疑似冲突比「同题不同数」，可这里压根不缺对方那半句，缺的是对方**这条记录**。
// 于是清单一直只列「该整理的地方」，而这是「已经整理坏了的地方」：链断了、或链指向了一个认不出的人。
// 判据只做两件事：① 前缀命中 0 条 → absent（那条被删/搬走了）；② 命中 ≥2 条且开头对不上 → ambiguous。
// 命中恰好 1 条、或撞车但开头能对上 → 链是好的，一个字不印（干净清单不加噪音）。
var DREAM_CHAIN_MAX = 6;
var SUPERSEDE_MARK_D = "（已被取代：";
function chainMarkOf(text) {
  const s = String(text ?? "");
  const at = s.indexOf(SUPERSEDE_MARK_D);
  if (at < 0) return null;
  const rest = s.slice(at + SUPERSEDE_MARK_D.length);
  // [local-patch 2026-12-16 P377] 取代句自 P361/P369 起写唯短前缀（可长于 8 位、含连字符）；
  // 原来只认 [0-9a-z]{4,} 再 slice(0,8)，会把 0mp377aa-1 截成 0mp377aa 并与同前缀兄弟撞车。
  const idm = /^\s*([0-9a-z][0-9a-z-]{2,}[0-9a-z])/.exec(rest);
  if (idm === null) return null;
  const headm = /^[0-9a-z][0-9a-z-]{2,}[0-9a-z]「([^」]*)」/.exec(rest);
  const daym = /[，,]\s*(\d{4}-\d{1,2}-\d{1,2})\s*[）)]/.exec(rest);
  return { id8: idm[1], head: headm?.[1] ?? "", day: daym?.[1] ?? "" };
}
function chainHeadOf(text) {
  const first = String(text ?? "").split("\n").map((line) => line.trim()).find((line) => line.length > 0) ?? "";
  return first.length > 28 ? `${first.slice(0, 28)}…` : first;
}
function chainHeadMatch(a, b) {
  const x = String(a ?? "").replace(/…$/, "").trim();
  const y = String(b ?? "").replace(/…$/, "").trim();
  if (x === "" || y === "") return false;
  return x.startsWith(y) || y.startsWith(x);
}
function dreamChainIssues(allRows, db) {
  const claims = [];
  for (const r of allRows) {
    const mark = chainMarkOf(r.content);
    if (mark !== null) claims.push({ row: r, mark });
  }
  // 全库扫一遍只在真有 claim 时才付——没有断链的清单，一分钱不多花。
  if (claims.length === 0) return { list: [], total: 0 };
  const index = [];
  for (const level of LEVELS) {
    const list = db.list(level, {});
    for (const r of Array.isArray(list) ? list : []) index.push(r);
  }
  const out = [];
  for (const one of claims) {
    // [local-patch 2026-12-16 P377] 按完整前缀过滤，不再固定拿前 8 位建桶。
    const hits = index.filter((r) => String(r.id ?? "").startsWith(one.mark.id8));
    // 撞车是常态（同秒写入前 8 位必然相同），所以先按开头筛：取代句里的开头就是为这一刻留的。
    const sure = hits.length > 1 && one.mark.head !== ""
      ? hits.filter((r) => chainHeadMatch(chainHeadOf(r.content), one.mark.head))
      : hits;
    if (sure.length === 1) continue;
    out.push({
      id: String(one.row.id ?? ""),
      level: String(one.row.level ?? ""),
      status: String(one.row.status ?? ""),
      who: one.mark.id8,
      head: one.mark.head,
      day: one.mark.day,
      hits: hits.length,
      // 三态要按「库里到底有没有这个前缀」分，不能按开头筛完剩几条分：
      // 撞车但开头一个都对不上时，sure 也是 0——那是「认不出是谁」，不是「那条不在了」。
      state: hits.length === 0 ? "absent" : "ambiguous",
      at: Number(one.row.updated_at) || 0
    });
  }
  out.sort((x, y) => y.at - x.at);
  return { list: out.slice(0, DREAM_CHAIN_MAX), total: out.length };
}
// [macro-fusion 0.2.144] dream 的三块检测器（逐字重复 / 重复详写 / 疑似冲突）都只在本轮行里互相比，
// 全库从不参与：新写一条与三个月前那条一字不差，dream 一句话都不说——冗余就这么一层层叠上去。
// 这里补「这轮写的，库里早有了」：候选只从关键字与正文前缀建的索引里取（不做 N×M 全比），
// 重复度按 token 集合覆盖算，与本轮内部那两块互不重叠（同为逐字重复时只由 dupPairs 负责）。
var DREAM_REPEAT_MAX = 4;
var DREAM_REPEAT_MIN = 0.8;
var DREAM_REPEAT_SCAN = 40;
function dreamRepeatIssues(allRows, db) {
  if (allRows.length === 0) return { list: [], total: 0, scanned: 0 };
  if (!db || typeof db.list !== "function") return { list: [], total: 0, scanned: 0 };
  const here = new Set(allRows.map((r) => String(r.id)));
  const byHead = /* @__PURE__ */ new Map();
  const byKw = /* @__PURE__ */ new Map();
  let scanned = 0;
  for (const level of LEVELS) {
    let rows = [];
    try {
      rows = db.list(level, {}) || [];
    } catch {
      rows = [];
    }
    for (const r of rows) {
      if (here.has(String(r.id))) continue;
      scanned++;
      const head = String(r.content ?? "").slice(0, 8);
      if (head.length >= 4) {
        const arr = byHead.get(head);
        if (arr === void 0) byHead.set(head, [r]);
        else arr.push(r);
      }
      for (const kw of Array.isArray(r.keywords) ? r.keywords : []) {
        const k = String(kw).slice(0, 12);
        if (k.length === 0) continue;
        const arr = byKw.get(k);
        if (arr === void 0) byKw.set(k, [r]);
        else arr.push(r);
      }
    }
  }
  const out = [];
  for (const row of allRows) {
    const set = rowTokenSet(row);
    if (set.size === 0) continue;
    const cands = /* @__PURE__ */ new Map();
    for (const r of byHead.get(String(row.content ?? "").slice(0, 8)) ?? []) cands.set(String(r.id), r);
    for (const kw of Array.isArray(row.keywords) ? row.keywords : []) {
      for (const r of byKw.get(String(kw).slice(0, 12)) ?? []) cands.set(String(r.id), r);
    }
    if (cands.size === 0) continue;
    let best = null;
    let n = 0;
    for (const r of cands.values()) {
      if (n++ >= DREAM_REPEAT_SCAN) break;
      const rep = overlapOfSets(set, rowTokenSet(r));
      if (rep < DREAM_REPEAT_MIN) continue;
      if (best === null || rep > best.repeat) best = { other: r, repeat: Math.round(rep * 1e3) / 1e3 };
    }
    if (best === null) continue;
    out.push({
      id: row.id,
      level: row.level,
      otherId: best.other.id,
      otherLevel: best.other.level,
      otherStatus: String(best.other.status ?? "active"),
      otherDay: formatTime(Number(best.other.updated_at) || 0),
      repeat: best.repeat,
      at: Number(row.updated_at ?? 0) || 0
    });
  }
  out.sort((a, b) => b.repeat - a.repeat || b.at - a.at);
  return { list: out.slice(0, DREAM_REPEAT_MAX), total: out.length, scanned };
}
// 渲染这一段：没有「库里已经有了」就返回空串。
function dreamRepeatBlock(result, shortOf, lbl3) {
  const list = Array.isArray(result?.list) ? result.list : [];
  if (list.length === 0) return "";
  const short = (id) => (shortOf instanceof Map ? String(shortOf.get(String(id)) ?? String(id).slice(0, 8)) : String(id).slice(0, 8));
  const lines = list.map((it) => {
    const head = lbl3("dream.repeat.line", {
      id: short(it.id),
      level: String(it.level ?? ""),
      oid: short(it.otherId),
      olevel: String(it.otherLevel ?? ""),
      day: String(it.otherDay ?? ""),
      status: String(it.otherStatus ?? "active"),
      pct: String(Math.round(Number(it.repeat) * 100))
    });
    const verdict = it.otherStatus === "active" ? lbl3("dream.repeat.keep", { oid: short(it.otherId) }) : lbl3("dream.repeat.revive", { oid: short(it.otherId) });
    return `- ${head}\n  ${verdict}`;
  });
  const total = Number(result?.total ?? list.length) || list.length;
  const more = total > list.length ? `\n${lbl3("dream.repeat.more", { n: String(total - list.length) })}` : "";
  return `
${lbl3("dream.repeat.title", { n: String(total) })}
${lines.join("\n")}${more}
${lbl3("dream.repeat.rule", {})}`;
}
// [macro-fusion 0.2.143] 相关度下限按分数裁，可分数排的是「措辞贴不贴这次提问」，不是「谁接了班」：
// 一条退位的旧说法字面很贴、分很高进了榜，接手它的新说法措辞朴素、掉到下限以下被裁掉——
// 于是读者只看到已经作废的那条，越照着它改越错。所以下限裁完之后要回看一眼：被裁的那几条里，
// 有没有哪条正是榜上某条的接手者？有就提上来（最多 LIFT_MAX 条，顺序仍按分数排）。
// 认不出是谁（同前缀多条、开头都对不上）就不动——提错人比不提更坏。
var LIFT_MAX = 3;
function liftSuccessors(shown, cut) {
  if (shown.length === 0 || cut.length === 0) return [];
  const out = [];
  for (const h of shown) {
    const mark = chainMarkOf(h.content);
    if (mark === null) continue;
    // [local-patch 2026-12-16 P377] mark.id8 现在保留完整唯短前缀（可含连字符、长于 8 位）。
    const cand = cut.filter((c) => mark.id8.length >= 4 && String(c.id ?? "").startsWith(mark.id8));
    if (cand.length === 0) continue;
    const sure = cand.length > 1 && mark.head !== ""
      ? cand.filter((c) => chainHeadMatch(chainHeadOf(c.content), mark.head))
      : cand;
    if (sure.length !== 1) continue;
    const one = sure[0];
    if (out.some((x) => String(x.id) === String(one.id))) continue;
    if (out.length >= LIFT_MAX) break;
    out.push(one);
  }
  return out;
}
// 渲染这一段：没有断链就返回空串（干净清单一个字不加）。抽成纯函数是为了探针能直接验文案，
// 不用为了看一句话去造一整个 dream 轮次。
function dreamChainBlock(result, shortOf, lbl3) {
  const here = Array.isArray(result?.list) ? result.list : [];
  const total = Number(result?.total) || 0;
  if (here.length === 0) return "";
  const more = total > here.length ? `\n${lbl3("dream.chain.more", { n: String(total - here.length) })}` : "";
  return `
${lbl3("dream.chain.title", { n: String(total) })}
${here.map((it) => {
    const sid = typeof shortOf?.get === "function" ? shortOf.get(String(it.id)) : String(it.id).slice(0, 8);
    const head = `- ${sid} \xB7 ${it.level} \xB7 ${it.who}${it.head === "" ? "" : `\u300C${it.head}\u300D`}${it.day === "" ? "" : `\uFF08${it.day}\uFF09`}`;
    const said = it.state === "absent"
      ? lbl3("dream.chain.absent", { who: it.who, day: it.day })
      : lbl3("dream.chain.ambiguous", { who: it.who, day: it.day, hits: String(it.hits), head: it.head });
    return `${head}\n  ${said}`;
  }).join("\n")}${more}
${lbl3("dream.chain.rule", {})}`;
}
// [macro-fusion 0.2.96] dream 整理完什么都不留：claimDream 只防重复整理，logDream 只记「done + 轮数」，
// 主人在面板与回执里都看不到「这一轮翻了多少条、撞上几对、有几对合并会丢字」。模型自己也无从预判规模。
// 这段把清单本身算成一串数字——用的是后面真正印块的那两个函数，不另立口径——① 起 dream 时随回执说给模型听，
// ② 收尾时随 dream_log.changes 落库，事后能对账；③ 中断/失败也留着上一条摘要，不必重算。
// [macro-fusion 0.2.102] 两件真问题，都在「落库的那份摘要」上：
//  ① 0.2.101 的面板开始按项目名筛账（json_extract(changes,'$.plan.projects') 配 json_each），
//     可这里存的一直是**个数**。json_each 对数字只产出一行 value=数字（实测 integer 3），
//     于是真账本上按名字筛永远是「没有这个项目段的账」——而探针里手写的 changes 是数组，所以当时全绿。
//  ② 账本只记「撞上几对」，不记「跟谁撞」。0.2.100 的单条展开能把账摊开，摊开也只有数字，
//     想动手合并还得回去翻那次 dream 的消息（早被压缩掉了）。
// 现在：projects 存名字数组（去重保序、空名丢掉），个数另存 projectCount 保住老口径；pairs 存前几对明细
// （短 id 与清单里印的是同一套 uniqueShortIdsAmong，能直接拿去 memory_read）。
// 另外 dup / cover 的数改成不截断的真值：清单只印 5 对是一回事，「这一轮一共撞上几对」是另一回事。
var DREAM_PLAN_PAIR_CAP = 6;
function dreamPlanProjectNames(rounds) {
  const out = [];
  for (const r of rounds) {
    if (!Array.isArray(r.projects)) continue;
    for (const p of r.projects) {
      const name = String(p ?? "").trim();
      if (name !== "" && !out.includes(name)) out.push(name);
    }
  }
  return out;
}
function dreamPlanPairs(allRows, db = null) {
  const shortOf = uniqueShortIdsAmong(allRows, 8, db);
  const named = (row) => String(shortOf.get(String(row.id ?? "")) ?? String(row.id ?? ""));
  const level = (row) => String(row.level ?? "");
  const out = [];
  for (const p of dreamDupPairs(allRows, DEDUP_THRESHOLD, Infinity)) {
    out.push({ kind: "dup", a: named(p.a), b: named(p.b), levelA: level(p.a), levelB: level(p.b), score: p.repeat });
  }
  for (const p of dreamCoverPairs(allRows, DREAM_COVER_MIN, Infinity)) {
    out.push({
      kind: "cover",
      a: named(p.a),
      b: named(p.b),
      levelA: level(p.a),
      levelB: level(p.b),
      score: p.contain,
      missing: Number(p.missing) || 0,
      words: Array.isArray(p.words) ? p.words.slice(0, DREAM_MERGE_WORDS) : []
    });
  }
  return out.slice(0, DREAM_PLAN_PAIR_CAP);
}
// [macro-fusion 0.2.114] 账本明细里记一对疑似冲突，与重复对不是同一种卡片：
// 重复对问「要不要并成一条」，冲突对问「两条说法哪里不一样、谁更新」——所以只记差异与时间，不记判决。
// newerAt 记的是「新那条」的更新时间（时间一样就记两者相等的那一个，读侧据此说「分不出谁新」）。
function dreamPlanConflicts(allRows, db = null) {
  const shortOf = uniqueShortIdsAmong(allRows, 8, db);
  const named = (row) => String(shortOf.get(String(row.id ?? "")) ?? String(row.id ?? ""));
  const out = [];
  for (const p of dreamConflictPairs(allRows, Infinity)) {
    const ta = Number(p.a.updated_at) || 0;
    const tb = Number(p.b.updated_at) || 0;
    const win = p.newer === "a" ? p.a : p.newer === "b" ? p.b : null;
    out.push({
      kind: "conflict",
      a: named(p.a),
      b: named(p.b),
      levelA: String(p.a.level ?? ""),
      levelB: String(p.b.level ?? ""),
      shared: p.shared,
      sharedTotal: p.sharedTotal,
      onlyA: p.onlyA,
      onlyB: p.onlyB,
      onlyACount: p.onlyACount,
      onlyBCount: p.onlyBCount,
      newer: p.newer,
      newerAt: win === null ? Math.max(ta, tb) : Number(win.updated_at) || 0
    });
  }
  return out.slice(0, DREAM_PLAN_PAIR_CAP);
}
function dreamPlanDigest(rounds, db = null) {
  const rowsOf = (r) => (Array.isArray(r.groups) ? r.groups.flatMap((g) => (Array.isArray(g.rows) ? g.rows : [])) : []);
  const allRows = rounds.flatMap(rowsOf);
  const covers = dreamCoverPairs(allRows, DREAM_COVER_MIN, Infinity);
  // 数的时候传 Infinity：清单印几张是排版，撞上几对是事实（0.2.102 的教训）。
  const conflicts = dreamConflictPairs(allRows, Infinity);
  return {
    rounds: rounds.length,
    groups: rounds.reduce((n, r) => n + (Array.isArray(r.groups) ? r.groups.length : 0), 0),
    rows: allRows.length,
    dup: dreamDupPairs(allRows, DEDUP_THRESHOLD, Infinity).length,
    cover: covers.length,
    missing: covers.reduce((n, p) => n + (Number(p.missing) || 0), 0),
    projects: dreamPlanProjectNames(rounds),
    projectCount: rounds.reduce((n, r) => n + (Array.isArray(r.projects) ? r.projects.length : 0), 0),
    // [macro-fusion 0.2.114] 疑似冲突：与 dup/cover 分开两个字段。dup 与 cover 是「同一句话存了两份」，
    // 读侧拿 dup+cover 对账落了几对卡片；冲突是另一种病，混进同一个计数会让「对子没落账」那句误报。
    conflicts: conflicts.length,
    pairs: dreamPlanPairs(allRows, db),
    conflictPairs: dreamPlanConflicts(allRows, db)
  };
}
// [macro-fusion 0.2.103] 账本原来只记「这一轮翻了几条」（清单里的行），不记「库本身有多大」。
// 翻 20 条是翻，可库是 800 条还是 40 条，读账的人分不出来——整理到底让库变轻还是变重，账上没答案。
// 口径三件事：①只数 status='active'，归档/stale 的账在 status 上，不该混进「库有多大」；
// ②取的是**开工那一刻**，不是收尾之后（收尾时模型才动手改库，那之后的结果要等下一轮账才知道）；
// ③只留非零的层，别在 JSON 里塞一排 0 让读的人以为「空层也算数」。
// [macro-fusion 0.2.111] 规模原来只按层（byLevel），答不了「是哪个项目在涨」：Alpha 一直在长、
// Beta 一直在掉，层走向上 fact 只是个净数。按项目数一次，但要说清口径——
// ①七个层里只有五个带 project 列（project / fact / lesson / topic / rules），soul 与 user 没有归属，
//   这两层永远不进这条数；②NULL 与空串不是一个项目（全局条目不占名字）；
// ③同一层同名的合并相加，跨层同名也相加（读者问的是「这个项目一共多少条」）。
var PROJECT_LAYERS = ["project", "fact", "lesson", "topic", "rules"];
function dreamStoreProjects(db) {
  const byProject = {};
  for (const level of PROJECT_LAYERS) {
    let rows = [];
    try {
      rows = db.p(`SELECT project AS name, COUNT(*) AS n FROM ${level} WHERE status = 'active' GROUP BY project`).all();
    } catch {
      rows = [];
    }
    for (const row of rows) {
      const name = String(row?.name ?? "").trim();
      const n = Number(row?.n) || 0;
      // [local-patch 2026-12-16 P328] 全局标记不是项目名：不占 byProject 的键（null / 空串已由 name === "" 排除）。
      if (name === "" || n <= 0 || isGlobalProject(name)) continue;
      // [local-patch 2026-12-16 P329] project 是多值字段：按逗号拆开分别计入真实项目，夹带的全局标记跳过。
      for (const one of name.split(",")) {
        const project = one.trim();
        if (project === "" || isGlobalProject(project)) continue;
        byProject[project] = (byProject[project] || 0) + n;
      }
    }
  }
  return byProject;
}
function dreamStoreScale(db) {
  const byLevel = {};
  let active = 0;
  for (const level of LEVELS) {
    let n = 0;
    try {
      const row = db.p(`SELECT COUNT(*) AS n FROM ${level} WHERE status = 'active'`).get();
      n = Number(row?.n) || 0;
    } catch {
      n = 0;
    }
    if (n > 0) byLevel[level] = n;
    active += n;
  }
  const byProject = dreamStoreProjects(db);
  const out = { active, byLevel };
  // 一个项目都没有就不写这一格：空对象塞进 JSON 只会让人以为「数过、结果是零个项目」。
  if (Object.keys(byProject).length > 0) out.byProject = byProject;
  return out;
}
// [macro-memory 0.9.3 W7 / F17] 库的「字数」这一格：与 dreamStoreScale 同一把尺子（只数 active），
// 但量的是 content 的总字符数。为什么条数不够：dream 天然只增不减，一条 40 字的碎话与一条
// 400 字的来龙去脉都算「1 条」，条数不动时字数可能已经翻倍——Anthropic 那边的 wiki 膨胀反例
// （203 KB 对应原文 115 KB = 1.77 倍）正是「条数没涨、字数炸了」。所以判据要有两个量纲。
function dreamStoreChars(db) {
  let chars = 0
  let rows = 0
  for (const level of LEVELS) {
    try {
      const r = db.p(`SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(content)), 0) AS c FROM ${level} WHERE status = 'active'`).get()
      chars += Number(r?.c) || 0
      rows += Number(r?.n) || 0
    } catch {
      // 表还没建（全新的库）→ 当作 0，不抛
    }
  }
  return { chars, rows }
}
// 回执那句话：四个数字全部来自上面那份摘要，一个也不手写；只有真有字要补时才加第二句。
function dreamReceipt(digest) {
  if (digest === void 0 || digest === null || typeof digest !== "object") return "";
  const lbl4 = (key, params) => fillTemplate(keyedValue("labels", key), params);
  const head = lbl4("dream.plan", {
    rounds: String(digest.rounds),
    rows: String(digest.rows),
    dup: String(digest.dup),
    cover: String(digest.cover)
  });
  const miss = Number(digest.missing) > 0 ? lbl4("dream.plan.missing", { missing: String(digest.missing) }) : "";
  // [macro-fusion 0.2.114] 疑似冲突也进回执：这是「这次整理同时发现了两种说法的记忆」，
  // 与「合并会丢 N 个词」一样属于该立刻被看见、而不是要展开账才看见的东西。
  const conf = Number(digest.conflicts) > 0 ? lbl4("dream.plan.conflicts", { n: String(digest.conflicts) }) : "";
  // [macro-memory 0.9.3 W7 / F17] 收尾回执要说「这一轮让库变重了还是变轻了」。
  // 只在收尾那次有 storeCharsEnd（开工回执只说开工时的形状），没有就一个字不加。
  const grow = digest.storeCharsEnd === void 0 ? "" : lbl4(digest.charsDelta > 0 ? "dream.plan.grew" : "dream.plan.shrunk", {
    chars: String(digest.charsDelta ?? 0),
    rows: String(digest.rowsDelta ?? 0)
  });
  return [head, miss, conf, grow].filter((s) => s !== "").join("\n");
}
function buildDreamMessage(db, sessionId, T2, rounds, idx) {
  const round = rounds[idx];
  const lbl3 = (key, params) => fillTemplate(keyedValue("labels", key), params);
  const groupMarker = `[meow-dream-group ${idx + 1}/${rounds.length} ${lbl3(`dream.round.${round.kind}`)}]`;
  const lines = [
    `${DREAM_MARKER} ${lbl3("dream.title")}`,
    "",
    ...resolveSlotText("dream-header", {
      timestamp: formatTime(T2),
      idx: String(idx + 1),
      total: String(rounds.length),
      roundKind: lbl3(`dream.round.${round.kind}`)
    }).split("\n"),
    ""
  ];
  // 只在本轮 dream 的第一组做一次轻量连接抽检：后续分组不再重复付这份提示词。
  if (idx === 0) {
    lines.push(...resolveSlotText("dream-edge-audit", {}).split("\n"), "");
  }
  if (round.kind === "project-summary") {
    lines.push(...resolveSlotText("dream-project-summary", { projects: (round.projects ?? []).join("\u3001"), groupMarker }).split("\n"));
  } else {
    const kwLabel = lbl3("dream.row.keywordsLabel");
    const noneLabel = lbl3("dream.row.none");
    const groupsText = round.groups.map((g) => {
      const name2 = g.name === "" ? lbl3("dream.groupUnlabeled") : g.name;
      return `${lbl3("dream.groupHeader", { name: name2 })}
${g.rows.map((r) => formatRow(r, kwLabel, noneLabel)).join("\n")}`;
    }).join("\n\n");
    const listBlock = round.groups.length === 0 ? `
${lbl3("dream.topic.empty")}` : `

${groupsText}`;
    // [macro-fusion 0.2.92] 逐字重复对：只在算出来的时候出现，没对子就一个字不加（干净清单不加噪音）。
    // [macro-fusion 0.2.93] 0.2.92 只在**本组**里两两比：atomic 与 topic 是两次独立的消息，同一句话
    // 一条记成 fact、一条记成 topic 时两者永远碰不到一起——写侧 crossLevelDupe 早就能抓（它扫全部层），
    // dream 又漏一次。现在整个 dream 范围的行一起算对子，只由「在轮次里先出现的那一轮」负责展示：
    // 同一对只印一次（两轮都印一遍等于白烧一份 token，还会让模型以为有两对）。
    const roundRows = round.groups.flatMap((g) => g.rows);
    const allRows = rounds.filter((r) => Array.isArray(r.groups)).flatMap((r) => r.groups.flatMap((g) => g.rows));
    const roundIds = new Set(roundRows.map((r) => String(r.id ?? "")));
    const dupPairs = dreamDupPairs(allRows).filter((p) => dreamPairOwner(rounds, p) === idx);
    const shortOf = uniqueShortIdsAmong(allRows, 8, db);
    const dupBlock = dupPairs.length === 0 ? "" : `
${lbl3("dream.dup.title", { n: String(dupPairs.length), threshold: String(Math.round(DEDUP_THRESHOLD * 100)) })}
${dupPairs.map((p) => {
      const pairLine = `- ${shortOf.get(String(p.a.id))} \u21C4 ${shortOf.get(String(p.b.id))}  ${p.repeat.toFixed(2)} \xB7 ${p.a.level} \u21C4 ${p.b.level}`;
      const inThisRound = roundIds.has(String(p.a.id)) && roundIds.has(String(p.b.id));
      return inThisRound ? pairLine : `${pairLine}\uFF08${lbl3("dream.dup.crossRound")}\uFF09`;
    }).join("\n")}
${lbl3("dream.dup.rule", { threshold: String(Math.round(DEDUP_THRESHOLD * 100)) })}`;
    // [macro-fusion 0.2.94] 重复详写对：一短一长、短的那条几乎整句都在长的那条里。
    // 与上面那块互斥（≥80% 的已报过），所以同一对不会印两遍。
    const coverPairs = dreamCoverPairs(allRows).filter((p) => dreamPairOwner(rounds, p) === idx);
    const coverBlock = coverPairs.length === 0 ? "" : `
${lbl3("dream.cover.title", { n: String(coverPairs.length), contain: String(Math.round(DREAM_COVER_MIN * 100)) })}
${coverPairs.map((p) => {
      const line = `- ${shortOf.get(String(p.a.id))} \u2282 ${shortOf.get(String(p.b.id))}  ${p.contain.toFixed(2)} \xB7 ${p.a.level} \u21D2 ${p.b.level}`;
      const inThis = roundIds.has(String(p.a.id)) && roundIds.has(String(p.b.id));
      const head = inThis ? line : `${line}\uFF08${lbl3("dream.dup.crossRound")}\uFF09`;
      // [macro-fusion 0.2.95] 处方行：短条里长条没有的词，就是合并时可能丢掉的那部分。
      const recipe = p.missing === 0
        ? lbl3("dream.cover.keepNone")
        : lbl3("dream.cover.keep", { n: String(p.missing), words: p.words.join("\u3001") });
      return `${head}\n  ${recipe}`;
    }).join("\n")}
${lbl3("dream.cover.rule", { contain: String(Math.round(DREAM_COVER_MIN * 100)) })}`;
    // [macro-fusion 0.2.114] 疑似冲突块：同一主题、数字/版本却不一样的两条，摆在一起而不是判一条死刑。
    // ① 与上面两块不是同一类问题，所以单独成块、单独一句话交接；
    // ② 一样按「先出现的那一轮负责说」去重，跨轮的标一句，不会两轮各印一遍；
    // ③ 谁新由 updated_at 说（时间一样就说「分不出」），改哪条由整理时的模型决断——检测器不替它改库。
    const conflictPairs = dreamConflictPairs(allRows).filter((p) => dreamPairOwner(rounds, p) === idx);
    const moreOf = (shown, total) => (total > shown ? lbl3("dream.conflict.more", { n: String(total - shown) }) : "");
    const conflictBlock = conflictPairs.length === 0 ? "" : `
${lbl3("dream.conflict.title", { n: String(conflictPairs.length), keys: String(DREAM_CONFLICT_KEYS) })}
${conflictPairs.map((p) => {
      const idA = String(shortOf.get(String(p.a.id)));
      const idB = String(shortOf.get(String(p.b.id)));
      const head = `- ${idA} \u21C4 ${idB}  ${p.a.level} \u21C4 ${p.b.level}${roundIds.has(String(p.a.id)) && roundIds.has(String(p.b.id)) ? "" : `\uFF08${lbl3("dream.dup.crossRound")}\uFF09`}`;
      const kwLine = lbl3("dream.conflict.keywords", { words: p.shared.join("\u3001"), more: moreOf(p.shared.length, p.sharedTotal) });
      const sideLines = [];
      if (p.onlyA.length > 0) sideLines.push(lbl3("dream.conflict.only", { id: idA, nums: p.onlyA.join("\u3001"), more: moreOf(p.onlyA.length, p.onlyACount) }));
      if (p.onlyB.length > 0) sideLines.push(lbl3("dream.conflict.only", { id: idB, nums: p.onlyB.join("\u3001"), more: moreOf(p.onlyB.length, p.onlyBCount) }));
      const verdict = p.newer === "both"
        ? lbl3("dream.conflict.same", { time: formatTime(Math.max(Number(p.a.updated_at) || 0, Number(p.b.updated_at) || 0)) })
        : lbl3("dream.conflict.newer", {
            id: String(shortOf.get(String((p.newer === "a" ? p.a : p.b).id))),
            time: formatTime(Number((p.newer === "a" ? p.a : p.b).updated_at) || 0)
          });
      return [head, `  ${kwLine}`, ...sideLines.map((s) => `  ${s}`), `  ${verdict}`].join("\n");
    }).join("\n")}
${lbl3("dream.conflict.rule", {})}`;
    // [macro-fusion 0.2.142] 链体检块：接手者不在了、或前缀撞车认不出是谁——这两件事上面三块都看不见，
    // 而它们不是「该整理」，是「已经断了」。照样按「这条落在哪一轮就由哪一轮说」分摊，不会每组各印一遍。
    const chainAll = dreamChainIssues(allRows, db);
    const chainHere = chainAll.list.filter((it) => roundIds.has(String(it.id)));
    const chainBlock = dreamChainBlock({ list: chainHere, total: chainAll.total }, shortOf, lbl3);
    // [macro-fusion 0.2.144] 「这轮写的，库里早有了」——duplicate 那两块只看本轮，全库从不参与。
    const repeatAll = dreamRepeatIssues(allRows, db);
    const repeatHere = repeatAll.list.filter((it) => roundIds.has(String(it.id)));
    const repeatBlock = dreamRepeatBlock({ list: repeatHere, total: repeatAll.total }, shortOf, lbl3);
    lines.push(...resolveSlotText(round.kind === "topic" ? "dream-topic" : "dream-atomic", { list: listBlock + dupBlock + repeatBlock + coverBlock + conflictBlock + chainBlock, groupMarker }).split("\n"));
  }
  return createUserMessage({ content: [{ type: "text", text: lines.join("\n") }], source: PLUGIN_SOURCE });
}
var DREAM_LEASE_MS = 30 * 6e4;
var DREAM_MAX_ATTEMPTS = 3;
var liveAgents = /* @__PURE__ */ new Map();
function registerLiveAgent(agent) {
  const id = agent.session?.header?.id;
  if (typeof id === "string" && id.length > 0) liveAgents.set(id, agent);
}
function newDreamOwner() {
  return `${process.pid}:${Math.random().toString(36).slice(2, 10)}`;
}
var DREAM_RETRIGGER_COOLDOWN_MS = 6 * 36e5;
function windowNeedsDream(w, now = Date.now()) {
  if (now - w.last_event_time > 24 * 36e5) return false;
  const lastDream = w.last_dream_time ?? 0;
  if (lastDream >= w.last_event_time) return false;
  if (lastDream > 0 && now - lastDream < DREAM_RETRIGGER_COOLDOWN_MS) return false;
  return true;
}
function safeSteer(agent, msg, workspace, dir, tag) {
  const steer = agent?.steer;
  if (typeof steer !== "function") return false;
  try {
    steer.call(agent, msg);
    return true;
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    dreamLog(workspace, dir, `${tag} steer-failed err=${text}`);
    console.warn(`[meow-memory] ${tag}: agent.steer failed, dream skipped (${text})`);
    return false;
  }
}
var memoryTurnEnqueuedHook;
function setMemoryTurnEnqueuedHook(fn) {
  memoryTurnEnqueuedHook = fn;
}
var setMemoryTurnEnqueuedHookForTest = setMemoryTurnEnqueuedHook;
function sendMemoryTurn(agent, msg, workspace, dir, tag) {
  const followup = agent?.followup;
  if (typeof followup !== "function") return safeSteer(agent, msg, workspace, dir, tag);
  try {
    followup.call(agent, msg);
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    dreamLog(workspace, dir, `${tag} followup-failed err=${text}`);
    console.warn(`[meow-memory] ${tag}: agent.followup failed, memory task skipped (${text})`);
    return false;
  }
  // [local-patch 2026-12-19 P603] 消息交给宿主即已入队；入队后的委派模型切换出错只能记降级，不能倒过来让调用方释放仍在队列里的任务。
  try {
    memoryTurnEnqueuedHook?.(agent);
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    dreamLog(workspace, dir, `${tag} enqueued-hook-failed err=${text}`);
    console.warn(`[meow-memory] ${tag}: memory turn was queued, but delegate hook failed (${text})`);
  }
  return true;
}
// [local-patch 2026-12-19 P598] 后台反思/梦境在用户插话时只暂停，不冒充完成；进展留在 SQLite。
var BACKGROUND_RESUME_NOTE = "【续做】上一轮后台记忆任务被用户插话打断；用户的问题已另行处理。现在继续原任务：先复核已经写入的结果与仍未完成的步骤，避免重复写入；沿用原定范围与判据，完成后汇报原任务的结果。";
function backgroundJobKey(prefix, sessionId) {
  return `${prefix}:${sessionId}`;
}
function readBackgroundJob(db, prefix, sessionId) {
  try {
    const raw = db.getDreamMeta(backgroundJobKey(prefix, sessionId));
    if (typeof raw !== "string") return void 0;
    const job = JSON.parse(raw);
    if (!job || typeof job !== "object" || job.session !== sessionId || typeof job.id !== "string" || job.id === "") return void 0;
    return job;
  } catch {
    return void 0;
  }
}
function writeBackgroundJob(db, prefix, job) {
  job.updatedAt = Date.now();
  db.setDreamMeta(backgroundJobKey(prefix, job.session), JSON.stringify(job));
  return job;
}
function clearBackgroundJob(db, prefix, sessionId, id) {
  try {
    const cur = readBackgroundJob(db, prefix, sessionId);
    if (id !== void 0 && cur !== void 0 && cur.id !== id) return false;
    db.delDreamMeta(backgroundJobKey(prefix, sessionId));
    return true;
  } catch {
    return false;
  }
}
function newBackgroundJob(kind, sessionId, extra = {}) {
  return { id: Date.now() + "-" + randomUUID().slice(0, 8), kind, session: sessionId, status: "queued", started: false, interruptedByUser: false, attempts: 0, createdAt: Date.now(), updatedAt: Date.now(), ...extra };
}
function queueReflectBackground(db, sessionId, message) {
  const text = Array.isArray(message?.content) ? message.content.filter((b) => b?.type === "text" && typeof b.text === "string").map((b) => b.text).join("\n") : "";
  if (text.trim() === "") return void 0;
  const job = newBackgroundJob("reflect", sessionId, { message: text });
  return writeBackgroundJob(db, "reflectresume", job);
}
function withBackgroundResumeNote(msg, note = BACKGROUND_RESUME_NOTE) {
  let added = false;
  const content = Array.isArray(msg?.content) ? msg.content.map((block) => {
    if (!added && block?.type === "text" && typeof block.text === "string") {
      added = true;
      return { ...block, text: block.text + "\n\n" + note };
    }
    return block;
  }) : [];
  return { ...msg, content };
}
function markBackgroundJob(agent, dir, kind, patch) {
  const sid = agent?.session?.header?.id;
  const ws = agent?.session?.header?.cwd;
  if (typeof sid !== "string" || typeof ws !== "string" || ws.length === 0) return;
  if (!existsSync9(memoryDbPath(ws, dir))) return;
  const db = getDb(ws, dir);
  const prefix = kind === "dream" ? "dreamresume" : "reflectresume";
  const job = readBackgroundJob(db, prefix, sid);
  if (job === void 0) return;
  if (typeof patch === "function") patch(job);
  else Object.assign(job, patch);
  writeBackgroundJob(db, prefix, job);
}
function noteBackgroundUserEvent(agent, dir, event) {
  const data = event?.data;
  const isUser = event?.type === "user/message" && data?.source?.kind === "user";
  if (!isUser || typeof agent?.session?.header?.id !== "string") return;
  for (const kind of ["dream", "reflect"]) {
    try {
      markBackgroundJob(agent, dir, kind, (job) => {
        if (job.status === "running" || job.status === "queued") {
          job.status = "waiting";
          job.interruptedByUser = true;
        }
      });
    } catch {
    }
  }
}
function noteBackgroundTurnStart(agent, dir, text) {
  if (typeof text !== "string") return;
  for (const [kind, markers] of [["dream", [DREAM_MARKER, DREAM_DELEGATE_MARKER]], ["reflect", [REFLECT_MARKER, REFLECT_DELEGATE_MARKER, REFLECT_DONE_DELEGATE_MARKER]]]) {
    if (!markers.some((marker) => text.includes(marker))) continue;
    try {
      markBackgroundJob(agent, dir, kind, (job) => {
        job.status = "running";
        job.started = true;
        job.interruptedByUser = false;
      });
    } catch {
    }
  }
}
function pauseBackgroundTurn(agent, dir) {
  for (const kind of ["dream", "reflect"]) {
    try {
      markBackgroundJob(agent, dir, kind, (job) => {
        if (job.status === "running" || job.status === "queued") job.status = "waiting";
      });
    } catch {
    }
  }
}
function resumePausedDream(agent, dir = ".dsh-meow", onDreamState, tag = "dream resume") {
  const sid = agent?.session?.header?.id;
  const ws = agent?.session?.header?.cwd;
  if (typeof sid !== "string" || typeof ws !== "string" || ws.length === 0) return false;
  const db = getDb(ws, dir);
  const job = readBackgroundJob(db, "dreamresume", sid);
  if (job === void 0 || job.status !== "waiting") return false;
  const lease = db.getDreamLease(sid);
  if (lease === null) {
    clearBackgroundJob(db, "dreamresume", sid, job.id);
    return false;
  }
  if (Date.now() - lease.progress_at > DREAM_LEASE_MS) {
    // [local-patch 2026-12-19 P600] waiting 是用户主动暂停留下的未完成任务，不是失联的僵尸租约；用户回来时续租而不是封存。
    if (!db.touchDreamLease(sid)) return false;
  }
  let rounds;
  try {
    rounds = JSON.parse(db.getDreamMeta(`dreamplan:${sid}`) ?? "null");
  } catch {
    return false;
  }
  if (!Array.isArray(rounds) || rounds.length === 0) return false;
  const rawUnsent = String(db.getDreamMeta(`dreamunsent:${sid}`) ?? "");
  const unsent = rawUnsent.startsWith("g") ? Number(rawUnsent.slice(1)) : NaN;
  const idx = Number.isInteger(unsent) ? unsent : Number(job.group);
  if (!Number.isInteger(idx) || idx < 0 || idx >= rounds.length) return false;
  const msg = withBackgroundResumeNote(buildDreamMessage(db, sid, lease.T, rounds, idx));
  job.attempts = Number(job.attempts ?? 0) + 1;
  if (!sendMemoryTurn(agent, msg, ws, dir, `${tag} group=${idx + 1}/${rounds.length} sid=${shortSessionId(sid)}`)) {
    job.status = "waiting";
    writeBackgroundJob(db, "dreamresume", job);
    return false;
  }
  job.status = "queued";
  job.started = false;
  job.interruptedByUser = false;
  writeBackgroundJob(db, "dreamresume", job);
  armDreamHeartbeat(sid, ws, dir);
  try {
    appendDreamLog(ws, dir, `[${(/* @__PURE__ */ new Date()).toISOString()}] dream resumed-after-interjection sid=${shortSessionId(sid)} group=${idx + 1}/${rounds.length} attempt=${job.attempts}
`);
  } catch {
  }
  return true;
}
function resumePausedReflect(agent, dir = ".dsh-meow") {
  const sid = agent?.session?.header?.id;
  const ws = agent?.session?.header?.cwd;
  if (typeof sid !== "string" || typeof ws !== "string" || ws.length === 0) return false;
  const db = getDb(ws, dir);
  const job = readBackgroundJob(db, "reflectresume", sid);
  if (job === void 0 || job.status !== "waiting" || typeof job.message !== "string" || job.message.trim() === "") return false;
  const msg = createUserMessage2({ content: [{ type: "text", text: job.message + "\n\n" + BACKGROUND_RESUME_NOTE }], source: PLUGIN_SOURCE });
  job.attempts = Number(job.attempts ?? 0) + 1;
  if (!sendMemoryTurn(agent, msg, ws, dir, `reflect resume sid=${shortSessionId(sid)}`)) {
    job.status = "waiting";
    writeBackgroundJob(db, "reflectresume", job);
    return false;
  }
  job.status = "queued";
  job.started = false;
  job.interruptedByUser = false;
  writeBackgroundJob(db, "reflectresume", job);
  try {
    appendDreamLog(ws, dir, `[${(/* @__PURE__ */ new Date()).toISOString()}] reflect resumed-after-interjection sid=${shortSessionId(sid)} attempt=${job.attempts}
`);
  } catch {
  }
  return true;
}
var DREAM_HEARTBEAT_MS = 6e4;
var HEARTBEAT_MAX_MS = 6 * 36e5;
var dreamHeartbeats = /* @__PURE__ */ new Map();
function armDreamHeartbeat(sessionId, workspace, dir) {
  if (dreamHeartbeats.has(sessionId)) return;
  const startedAt = Date.now();
  const timer = setInterval(() => {
    const hb = dreamHeartbeats.get(sessionId);
    if (hb === void 0) return;
    try {
      if (Date.now() - hb.startedAt > HEARTBEAT_MAX_MS || !getDb(workspace, dir).touchDreamLease(sessionId)) {
        stopDreamHeartbeat(sessionId);
      }
    } catch {
      stopDreamHeartbeat(sessionId);
    }
  }, DREAM_HEARTBEAT_MS);
  if (typeof timer === "object" && timer !== null && typeof timer.unref === "function") timer.unref();
  dreamHeartbeats.set(sessionId, { timer, startedAt });
}
function stopDreamHeartbeat(sessionId) {
  const hb = dreamHeartbeats.get(sessionId);
  if (hb === void 0) return;
  dreamHeartbeats.delete(sessionId);
  clearInterval(hb.timer);
}
function disposeDreamHeartbeats() {
  for (const sid of [...dreamHeartbeats.keys()]) stopDreamHeartbeat(sid);
}
function startWindowDream(ctx, agent, workspace, dir = ".dsh-meow", onDreamState, rulesReviewDays = DEFAULT_RULES_REVIEW_DAYS, trace) {
  // [macro-fusion 0.2.48] 这个函数有四种停下的原因，原来只回一个 false，
  // 工具层只好用「有没有 lease」猜，猜错的那一支把「没送出去」说成「没有需要整理的记忆」。
  // 加一个可选的 trace 收集器（只有 memory_dream 传），老调用方一个都不用改。
  const say = (reason) => {
    if (trace !== void 0 && trace !== null) trace.reason = reason;
    return false;
  };
  const sessionId = agent.session?.header?.id;
  if (!sessionId) return say("noSessionId");
  const db = getDb(workspace, dir);
  const rounds = collectDreamRounds(db, sessionId, workspace, dir, rulesReviewDays);
  if (rounds.length === 0) {
    db.finishDream(sessionId, Date.now());
    dreamLog(workspace, dir, `dream skip-empty sid=${shortSessionId(sessionId)}`);
    onDreamState?.(sessionId, "dreamed");
    return say("noRounds");
  }
  const win = db.getWindow(sessionId);
  const T2 = win && win.last_event_time > 0 ? win.last_event_time : Date.now();
  if (!db.claimDream(sessionId, newDreamOwner(), T2, DREAM_LEASE_MS)) return say("claimed");
  db.setDreamMeta(`dreamplan:${sessionId}`, JSON.stringify(rounds));
  // [macro-fusion 0.2.96] 先把这轮的规模算成一份摘要：回执要念给模型听，落库要留给事后对账。
  // 只在真的 claim 成功之后算——被 claimed 挡回来的那次不该为一个不会跑的整理烧一遍分词。
  const digest = dreamPlanDigest(rounds, db);
  // [macro-fusion 0.2.103] 库规模只在这一刻取一次：再晚模型就已经动手改库了，取到的就不是「整理前」。
  digest.store = dreamStoreScale(db);
  // [macro-memory 0.9.3 W7 / F17] 字数在**同一刻**取：晚一行取就可能撞上别的会话正在写，
  // 那样「开工」与「收尾」两个点量的不是同一件事，差额也就没法解释。
  digest.storeChars = dreamStoreChars(db);
  db.setDreamMeta(`dreamdigest:${sessionId}`, JSON.stringify(digest));
  if (trace !== void 0 && trace !== null) trace.digest = digest;
  // [macro-fusion 0.2.99] 开始整理时把规模一起广播出去：月亮图标在整理过程中就能说
  // 「这一轮看到几条」，而不是等收尾再从 dream_log 里读。第三个参数是加法，
  // 老消费方（只认 state）忽略它照样工作。
  onDreamState?.(sessionId, "dreaming", { plan: digest });
  writeBackgroundJob(db, "dreamresume", newBackgroundJob("dream", sessionId, { group: 0 }));
  const msg = buildDreamMessage(db, sessionId, T2, rounds, 0);
  if (!sendMemoryTurn(agent, msg, workspace, dir, `dream start sid=${shortSessionId(sessionId)}`)) {
    db.releaseDream(sessionId);
    return say("sendFailed");
  }
  if (trace !== void 0 && trace !== null) trace.reason = "started";
  armDreamHeartbeat(sessionId, workspace, dir);
  dreamLog(workspace, dir, `dream start pid=${process.pid} session=${shortSessionId(sessionId)} rounds=${rounds.length} plan rows=${digest.rows} dup=${digest.dup} cover=${digest.cover} missing=${digest.missing} T=${T2}`);
  return true;
}
function advanceDream(agent, dir = ".dsh-meow", onDreamState, rulesReviewDays = DEFAULT_RULES_REVIEW_DAYS) {
  const sessionId = agent?.session?.header?.id;
  const ws = agent?.session?.header?.cwd;
  if (typeof sessionId !== "string" || typeof ws !== "string" || ws.length === 0) return;
  const db = getDb(ws, dir);
  const lease = db.getDreamLease(sessionId);
  if (lease === null) return;
  if (Date.now() - lease.progress_at > DREAM_LEASE_MS) {
    recoverInterruptedDream(db, sessionId, ws, dir);
    dreamLog(ws, dir, `advanceDream expired-recover sid=${shortSessionId(sessionId)}`);
    const wAfter = db.getWindow(sessionId);
    onDreamState?.(sessionId, wAfter !== void 0 && wAfter.last_dream_time !== null ? "dreamed" : "active");
    return;
  }
  const storedPlan = db.getDreamMeta(`dreamplan:${sessionId}`);
  let rounds;
  if (storedPlan !== void 0) {
    try {
      rounds = JSON.parse(storedPlan);
    } catch {
      // [local-patch 2026-12-11 P3-2] 计划快照是 JSON 文本，写坏（手工改库、磁盘截断）时原来会让
      // advanceDream 整轮抛错、心跳就此停摆。解析失败就按现有记忆重算，下一次 setDreamMeta 覆盖坏值。
      rounds = collectDreamRounds(db, sessionId, ws, dir, rulesReviewDays);
    }
  } else {
    rounds = collectDreamRounds(db, sessionId, ws, dir, rulesReviewDays);
  }
  // [local-patch 2026-12-13 P151] 上一轮推进了租约、但那一组没送出去（steer 失败 / 拿不到 steer）：
  // 旧写法把 group_idx 先加一，随后什么都没送，等租约过期 recoverInterruptedDream 就封存并清计划——
  // 那一组的材料永远没进过模型。现在把「没送出去」记成 dreamunsent，下一拍先补送同一组，
  // 送成了才删标记；收尾/释放也会清掉，不会跨窗口重试。
  const rawUnsent = String(db.getDreamMeta(`dreamunsent:${sessionId}`) ?? '');
  const unsent = rawUnsent.startsWith('g') ? Number(rawUnsent.slice(1)) : NaN;
  if (Number.isInteger(unsent) && unsent === lease.group_idx) {
    const msg = buildDreamMessage(db, sessionId, lease.T, rounds, unsent);
    const tag = `dream group ${unsent + 1}/${rounds.length}`;
    if (safeSteer(agent, msg, ws, dir, `${tag} retry`)) {
      db.delDreamMeta(`dreamunsent:${sessionId}`);
      db.touchDreamLease(sessionId);
      const job = readBackgroundJob(db, "dreamresume", sessionId);
      if (job !== void 0) {
        job.status = "queued";
        job.started = false;
        job.interruptedByUser = false;
        job.attempts = Number(job.attempts ?? 0) + 1;
        writeBackgroundJob(db, "dreamresume", job);
      }
      dreamLog(ws, dir, `${tag} retried-after-unsent`);
    } else {
      dreamLog(ws, dir, `${tag} retry-failed`);
    }
    return;
  }
  const nextIdx = lease.group_idx + 1;
  if (nextIdx < rounds.length) {
    if (db.advanceDreamLease(sessionId, lease.group_idx, DREAM_LEASE_MS)) {
      armDreamHeartbeat(sessionId, ws, dir);
      const msg = buildDreamMessage(db, sessionId, lease.T, rounds, nextIdx);
      const tag = `dream group ${nextIdx + 1}/${rounds.length}`;
      // 只有「有 steer 通道但这次抛错」才算没送出去；本来就没有 steer 的宿主（例如只给 followup 的
      // 测试夹具或纯 CLI 场景）沿用旧行为——不记标记，下一拍照常收尾，否则 dream_log 永远写不进去。
      const steerable = typeof agent?.steer === 'function';
      const delivery = safeSteer(agent, msg, ws, dir, tag);
      if (delivery) dreamLog(ws, dir, `${tag} steered`);
      else if (steerable) db.setDreamMeta(`dreamunsent:${sessionId}`, `g${nextIdx}`); // 带 g 前缀：dream_meta 是 NUMERIC 亲和，纯数字会被存成整数、getDreamMeta 只认字符串
      const job = readBackgroundJob(db, "dreamresume", sessionId);
      if (job !== void 0) {
        job.group = nextIdx;
        job.status = delivery ? "queued" : steerable ? "waiting" : "running";
        job.started = false;
        job.interruptedByUser = false;
        if (!delivery) job.attempts = Number(job.attempts ?? 0) + 1;
        writeBackgroundJob(db, "dreamresume", job);
      }
    }
    return;
  }
  finalizeDream(db, sessionId, ws, dir, lease.T, "done", rounds.length, onDreamState);
}
function finalizeDream(db, sessionId, workspace, dir, T2, reason, groupsCount, onDreamState) {
  stopDreamHeartbeat(sessionId);
  try {
    // [macro-fusion 0.2.107] 收尾方式落成结构化字段：以前只有 summary 里那个词（done / aborted）
    // 能分辨这一轮是跑完了还是半路停下，读账的面板只能照抄一个字，连「走了几组、还剩几组」都答不上。
    // 分母必须在这里读——finishDream 会顺手删掉 dreamplan，晚一步就只剩分子了。
    let groupsTotal = 0;
    try {
      const rawRounds = db.getDreamMeta(`dreamplan:${sessionId}`);
      if (rawRounds !== void 0) {
        const parsed = JSON.parse(rawRounds);
        if (Array.isArray(parsed)) groupsTotal = parsed.length;
      }
    } catch {
      groupsTotal = 0;
    }
    const kind = reason === "aborted" ? { kind: "aborted", groupsDone: Math.max(0, groupsCount - 1), groupsTotal } : { kind: "done" };
    const stamped = db.stampDream(sessionId, T2);
    db.finishDream(sessionId, Date.now());
    // [macro-fusion 0.2.96] 把开工时算好的计划摘要一起落库：以后查 dream_log 能看到这一轮翻了几条、
    // 几对逐字重复、几对重复详写、合并会丢几个词，而不是只有「done + groups」。念完就删 meta，免得下一轮
    // 读到上一轮的旧账（中断/abort 的路径也会落到这里，照样留痕）。
    let plan;
    try {
      const rawPlan = db.getDreamMeta(`dreamdigest:${sessionId}`);
      if (rawPlan !== void 0) plan = JSON.parse(rawPlan);
      db.delDreamMeta(`dreamdigest:${sessionId}`);
    } catch {
      plan = void 0;
    }
    // [macro-fusion 0.2.106] 收尾再数一次库规模：开工那一刻的数只说明「整理前有多大」，
    // 答不了「这一轮之后库变成多大」。两个点用同一把尺子（dreamStoreScale，只数 status='active'），
    // 差的符号就是这一轮把库变轻还是变重。它**不等于**「这一轮改了几条」——两个观测点之间可能有
    // 别的会话在写、也可能有归档把 active 挪走，所以面板把这句和 stamped 并排说，让人自己分。
    // 只在有 digest 时才补：没有 plan 的账（中断得很早 / 0.2.96 之前）连开工数都没有，无从对照。
    if (plan !== void 0 && typeof plan === "object") {
      plan.storeEnd = dreamStoreScale(db);
      const before = Number(plan.store?.active);
      if (Number.isFinite(before) && before >= 0) plan.storeDelta = plan.storeEnd.active - before;
      // [macro-memory 0.9.3 W7 / F17] 字数差额与条数差额同列：两个量纲一起看，
      // 「条数没涨但字数涨了」这种膨胀才看得见。
      const charsEnd = dreamStoreChars(db);
      plan.storeCharsEnd = charsEnd;
      const charsBefore = Number(plan.storeChars?.chars);
      if (Number.isFinite(charsBefore) && charsBefore >= 0) {
        plan.charsDelta = charsEnd.chars - charsBefore;
        plan.rowsDelta = charsEnd.rows - (Number(plan.storeChars?.rows) || 0);
      }
    }
    const storeNote = plan === void 0 || plan.storeEnd === void 0 ? "" : ` store=${plan.store?.active ?? "?"}->${plan.storeEnd.active}`;
    // [macro-memory 0.9.3 W7 / F17] 字数同列：dream 日志从此能回答「这一轮把库变轻还是变重」，
    // 而不只是「变多了还是变少了条」。差额为负是好事（压掉了），正数要有人看见。
    const charsNote = plan === void 0 || plan.storeCharsEnd === void 0 ? "" : ` chars=${plan.storeChars?.chars ?? "?"}->${plan.storeCharsEnd.chars}${Number.isFinite(plan.charsDelta) ? `(${plan.charsDelta >= 0 ? "+" : ""}${plan.charsDelta})` : ""}`;
    const planNote = plan === void 0 ? "" : ` plan rows=${plan.rows} dup=${plan.dup} cover=${plan.cover} missing=${plan.missing}${storeNote}${charsNote}`;
    // [macro-fusion 0.2.107] 中断的账把分数也印进 summary：`groups=1/2` 一眼看出走完几组、本来几组，
    // 不必展开 changes 才知道这一轮本来要处理几组。分子是「已走完」，分母是「本来几组」。
    const groupsText = reason === "aborted" && groupsTotal > 0 ? `${Math.max(0, groupsCount - 1)}/${groupsTotal}` : `${groupsCount}`;
    db.logDream(
      `window dream ${reason}: ${shortSessionId(sessionId)} groups=${groupsText} stamped=${stamped}${planNote} T=${new Date(T2).toISOString()}`,
      // #108：changes 落真实计数（此前两处调用硬编码 {before:undefined,after:undefined}
      // → JSON {}，查库的人会误读成"什么都没改"）。stamped=本轮封存/完结条目数。
      // [macro-fusion 0.2.107] kind 说明这一轮是怎么收的场：done=跑完、aborted=半路停下（带组数）。
      plan === void 0 ? { stamped, groups: groupsCount, kind } : { stamped, groups: groupsCount, kind, plan }
    );
    dreamLog(workspace, dir, `dream ${reason} session=${shortSessionId(sessionId)} groups=${groupsCount} stamped=${stamped}${planNote}`);
    onDreamState?.(sessionId, "dreamed");
  } catch (e) {
    dreamLog(workspace, dir, `dream ${reason} finish error: ${String(e)}`);
  }
}
function abortDream(agent, dir = ".dsh-meow", onDreamState) {
  const sessionId = agent?.session?.header?.id;
  const ws = agent?.session?.header?.cwd;
  if (typeof sessionId !== "string" || typeof ws !== "string" || ws.length === 0) return;
  const db = getDb(ws, dir);
  const lease = db.getDreamLease(sessionId);
  if (lease === null) return;
  finalizeDream(db, sessionId, ws, dir, lease.T, "aborted", lease.group_idx + 1, onDreamState);
}
function dreamTool(ctx, dir = ".dsh-meow", onDreamState, rulesReviewDays = DEFAULT_RULES_REVIEW_DAYS, workspaceDisabled, memoryUntrusted) {
  return {
    name: "memory_dream",
    description: keyedValue("tools", "memory_dream.description"),
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {}
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["ok"],
        properties: {
          ok: { type: "boolean" },
          note: { type: "string" }
        }
      },
      render: (_args, value) => {
        const v = value;
        return [{ type: "text", text: v.ok ? `\u{1F9E0} dream \u5DF2\u5B89\u6392\u3002${String(v.note ?? "")}` : `dream \u672A\u542F\u52A8\uFF1A${String(v.note ?? "")}` }];
      }
    },
    async execute(_args, exec) {
      const workspace = workspaceOf(exec);
      if (!workspace) throw new Error("memory_dream: \u65E0\u6CD5\u786E\u5B9A\u5DE5\u4F5C\u533A\uFF08\u4F1A\u8BDD\u65E0 cwd\uFF09\u2014\u2014\u8BB0\u5FC6\u5DE5\u5177\u9700\u5728\u6709\u5DE5\u4F5C\u533A cwd \u7684\u4F1A\u8BDD\u5185\u8C03\u7528\uFF0C\u5916\u90E8/\u65E0\u4F1A\u8BDD\u8C03\u7528\u94FE\u4E0D\u53D7\u652F\u6301\uFF08#94\uFF09");
      if (!exec.agent) throw new Error("memory_dream: \u65E0\u6CD5\u786E\u5B9A\u5F53\u524D agent");
      if (isSubagentAgent(exec.agent)) {
        return { ok: false, note: "\u5F53\u524D\u662F\u5B50\u4EE3\u7406\u4F1A\u8BDD\uFF0C\u6CA1\u6709\u72EC\u7ACB\u7684\u8BB0\u5FC6\u7A97\u53E3\uFF1B\u8BB0\u5FC6\u6574\u7406\u5F52\u7236\u7A97\u53E3\u8D1F\u8D23\uFF0C\u65E0\u9700\uFF08\u4E5F\u4E0D\u80FD\uFF09\u5728\u6B64\u89E6\u53D1 dream\u3002" };
      }
      if (workspaceDisabled?.(workspace) === true) return { ok: false, note: "\u8BE5\u5DE5\u4F5C\u533A\u5DF2\u505C\u7528\u8BB0\u5FC6\uFF08disabledWorkspaces \u540D\u5355\uFF09\uFF1Adream \u4E0D\u53EF\u7528\u3002" };
      if (memoryUntrusted?.(workspace) === true) return { ok: false, note: "\u6B64\u5DE5\u4F5C\u533A\u81EA\u5E26\u672A\u4FE1\u4EFB\u7684\u5916\u90E8\u8BB0\u5FC6\u5E93\uFF08.dsh-meow \u975E\u672C\u673A\u521B\u5EFA\uFF09\uFF1Adream \u4E0D\u53EF\u7528\u3002\u786E\u8BA4\u8FD9\u662F\u81EA\u5DF1\u7684\u9879\u76EE\uFF0C\u8BF7\u8BA9\u7528\u6237\u6267\u884C /meow-trust\u3002" };
      const rrd = typeof rulesReviewDays === "function" ? rulesReviewDays() : rulesReviewDays;
      // [macro-fusion 0.2.48] 原来 ok===false 时只有两句话可挑（有 lease / 没有需要整理的记忆），
      // 而 false 有四种来路。现在按 trace 说清是哪一种——尤其「消息没送出去」不能冒充「没东西可整理」。
      const trace48 = { reason: "" };
      const ok = startWindowDream(ctx, exec.agent, workspace, dir, onDreamState, rrd, trace48);
      // [macro-fusion 0.2.96] 回执里先说这一轮要看到什么（轮数/条数/逐字重复对/重复详写对/要补的词），
      // 再说什么状态。数字来自 dreamPlanDigest——和清单里真正印出来的块同源，不是另估一份。
      const receipt48 = dreamReceipt(trace48.digest);
      if (ok) return { ok, note: [receipt48, "\u6574\u7406\u4EFB\u52A1\u5DF2\u5728\u540E\u53F0\u542F\u52A8\uFF0C\u4F1A\u8BDD\u6D41\u4E2D\u7684\u4EFB\u52A1\u6C14\u6CE1\u4F1A\u663E\u793A\u8FDB\u5EA6\u4E0E\u5B8C\u6210\u72B6\u6001\u3002"].filter((x) => x !== "").join("\n") };
      if (trace48.reason === "noRounds") {
        return { ok, note: "本窗口没有需要整理的记忆（盘点过：没有未封存的记忆轮次）——这一次是真没有，不是 dream 坏了。" };
      }
      if (trace48.reason === "claimed") {
        return { ok, note: "本窗口确实有记忆要整理，但已经有一个 dream 在跑（或上一轮还在待补收尾）——这次没启动，等它收尾后再触发就行。" };
      }
      if (trace48.reason === "sendFailed") {
        return { ok, note: [receipt48, "这次没启动成功：整理任务的消息没送进会话（会话正忙或被中断）。要整理的记忆还在，稍后再触发一次就行——这不是「没有需要整理的记忆」。"].filter((x) => x !== "").join("\n") };
      }
      if (trace48.reason === "noSessionId") {
        return { ok, note: "这次没启动成功：拿不到这个窗口的标识，所以没法开工（这不是「没有需要整理的记忆」）。" };
      }
      return { ok, note: "本窗口没有需要整理的记忆。" };
    },
    presentCall() {
      return { card: "generic", title: "memory_dream: \u6574\u7406\u672C\u7A97\u53E3\u8BB0\u5FC6", kind: "write" };
    }
  };
}
function dreamCommandDefinition(ctx, dir = ".dsh-meow", onDreamState, rulesReviewDays = DEFAULT_RULES_REVIEW_DAYS, workspaceDisabled, memoryUntrusted) {
  return {
    name: "dream",
    description: "\u624B\u52A8\u5524\u8D77\u4E00\u6B21\u8BB0\u5FC6\u6574\u7406\uFF08dream\uFF09\uFF1A\u9010\u8F6E\u56DE\u987E\u672C\u7A97\u53E3\u5EFA\u7ACB/\u63D0\u53D6\u8FC7\u7684\u8DE8\u4F1A\u8BDD\u8BB0\u5FC6\u5E76\u5C01\u5B58\u3002\u4E0E memory_dream \u5DE5\u5177\u76F8\u540C\uFF0C\u624B\u52A8\u89E6\u53D1\u4E0D\u53D7\u5CF0\u65F6\u6291\u5236\u3002",
    handler(invocation) {
      const agent = invocation?.agent;
      if (!agent) return { kind: "error", text: "/dream \u65E0\u6CD5\u786E\u5B9A\u5F53\u524D\u7A97\u53E3\u7684\u4F1A\u8BDD\u3002" };
      const header = agent.session?.header;
      if (header?.origin === "subagent") {
        return { kind: "error", text: "/dream \u53EA\u80FD\u5728\u4E3B\u4F1A\u8BDD\u4F7F\u7528\uFF1A\u5B50\u4EE3\u7406\u6CA1\u6709\u72EC\u7ACB\u7684\u8BB0\u5FC6\u7A97\u53E3\u3002" };
      }
      const workspace = typeof header?.cwd === "string" && header.cwd.length > 0 ? header.cwd : null;
      if (workspace === null) {
        return { kind: "error", text: "/dream \u65E0\u6CD5\u786E\u5B9A\u5F53\u524D\u7A97\u53E3\u7684\u5DE5\u4F5C\u533A\uFF08\u4F1A\u8BDD\u65E0 cwd\uFF09\u3002" };
      }
      if (typeof header?.id !== "string" || header.id.length === 0) {
        return { kind: "error", text: "/dream \u65E0\u6CD5\u786E\u5B9A\u5F53\u524D\u7A97\u53E3\u7684\u4F1A\u8BDD id\u3002" };
      }
      if (workspaceDisabled?.(workspace) === true) {
        return { kind: "error", text: "\u8BE5\u5DE5\u4F5C\u533A\u5DF2\u505C\u7528\u8BB0\u5FC6\uFF08disabledWorkspaces \u540D\u5355\uFF09\uFF1A/dream \u4E0D\u53EF\u7528\u3002" };
      }
      if (memoryUntrusted?.(workspace) === true) {
        return { kind: "error", text: "\u6B64\u5DE5\u4F5C\u533A\u81EA\u5E26\u672A\u4FE1\u4EFB\u7684\u5916\u90E8\u8BB0\u5FC6\u5E93\uFF08.dsh-meow \u975E\u672C\u673A\u521B\u5EFA\uFF09\uFF1A/dream \u4E0D\u53EF\u7528\u3002\u786E\u8BA4\u8FD9\u662F\u81EA\u5DF1\u7684\u9879\u76EE\uFF0C\u8BF7\u5148\u6267\u884C /meow-trust\u3002" };
      }
      const rrd = typeof rulesReviewDays === "function" ? rulesReviewDays() : rulesReviewDays;
      // [macro-fusion 0.2.48] 命令面和工具面同一套原因，别让 /dream 还把「没送出去」说成「没有需要整理的记忆」。
      const traceCmd48 = { reason: "" };
      const ok = startWindowDream(ctx, agent, workspace, dir, onDreamState, rrd, traceCmd48);
      // [macro-fusion 0.2.96] 命令面与工具面同一份摘要：/dream 的屏幕上也要先说这一轮看到什么。
      const receiptCmd96 = dreamReceipt(traceCmd48.digest);
      if (ok) return { kind: "success", text: [receiptCmd96, "\u{1F9E0} dream \u5DF2\u89E6\u53D1\uFF1A\u6574\u7406\u4EFB\u52A1\u5DF2\u5728\u540E\u53F0\u8FD0\u884C\uFF0C\u4F1A\u8BDD\u6D41\u4E2D\u7684\u4EFB\u52A1\u6C14\u6CE1\u4F1A\u663E\u793A\u8FDB\u5EA6\u4E0E\u5B8C\u6210\u72B6\u6001\u3002"].filter((x) => x !== "").join("\n") };
      if (traceCmd48.reason === "claimed") {
        return { kind: "error", text: "本窗口已经有一个 dream 在跑（或待补收尾），未重复启动。" };
      }
      if (traceCmd48.reason === "sendFailed") {
        return { kind: "error", text: [receiptCmd96, "/dream 这次没启动成功：整理任务的消息没送进会话（会话正忙或被中断）。要整理的记忆还在，稍后再试一次。"].filter((x) => x !== "").join("\n") };
      }
      if (traceCmd48.reason === "noSessionId") {
        return { kind: "error", text: "/dream 这次没启动成功：拿不到这个窗口的标识，所以没法开工（这不是「没有需要整理的记忆」）。" };
      }
      return { kind: "error", text: "本窗口没有需要整理的记忆（盘点过：本窗口建立/提取过的记忆为空）。" };
    }
  };
}
function recoverInterruptedDream(db, sessionId, workspace, dir = ".dsh-meow") {
  const lease = db.getDreamLease(sessionId);
  const w = db.getWindow(sessionId);
  const T2 = lease ? lease.T : w && w.last_event_time > 0 ? w.last_event_time : Date.now();
  const progressed = lease !== null && lease.group_idx > 0;
  // [macro-fusion 0.2.107] fails 要活到落账那一行：零进展和被封存这两种收尾都得把失败次数
  // 写进 changes.kind，否则账本里只剩一句中文，事后问不了「到底崩了几次」。
  let fails = 0;
  if (!progressed) {
    fails = db.recordDreamFailure(sessionId, T2);
    if (fails < DREAM_MAX_ATTEMPTS) {
      db.releaseDream(sessionId);
      dreamLog(workspace, dir, `dream recovered zero-progress session=${shortSessionId(sessionId)} fails=${fails}/${DREAM_MAX_ATTEMPTS} -> released (retry next sweep)`);
      return 0;
    }
    dreamLog(workspace, dir, `dream recovered zero-progress session=${shortSessionId(sessionId)} fails=${fails} -> sealed (cap reached)`);
    console.warn(`[meow-memory] dream \u8FDE\u7EED\u5931\u8D25 ${fails} \u6B21\u540E\u4E2D\u65AD\uFF08\u7A97\u53E3 ${shortSessionId(sessionId)}\uFF09\uFF0C\u6309\u5C01\u5B58\u6536\u5C3E\u4E0D\u518D\u81EA\u52A8\u91CD\u8BD5\uFF1B\u8BE5\u7A97\u53E3\u6B63\u5E38\u5BF9\u8BDD\u4EA7\u751F\u65B0\u6D3B\u52A8\u540E\u53EF\u91CD\u65B0\u81EA\u52A8\u6574\u7406\uFF0C\u6216\u624B\u52A8 /dream`);
  }
  const stamped = db.stampDream(sessionId, T2);
  db.finishDream(sessionId, Date.now());
  // [macro-fusion 0.2.107] 两种收尾分开记：走到过几组 = 被打断后补记（recovered），
  // 一组都没走完就连续失败到上限 = 这一轮压根没起步（gaveup，带失败次数）。
  const groupsDone = progressed ? lease.group_idx : 0;
  const kind = progressed ? { kind: "recovered", groupsDone } : { kind: "gaveup", fails };
  db.logDream(
    `window dream recovered (interrupted): ${shortSessionId(sessionId)} stamped=${stamped} groups=${groupsDone}${fails > 0 ? ` fails=${fails}` : ""} T=${new Date(T2).toISOString()}`,
    { stamped, groups: groupsDone, kind }
    // #108：changes 落真实计数，不再硬编码空对象
  );
  dreamLog(workspace, dir, `dream recovered session=${shortSessionId(sessionId)} stamped=${stamped}`);
  return stamped;
}
function handleMemoryTurnFailure(db, sessionId, workspace, dir = ".dsh-meow") {
  stopDreamHeartbeat(sessionId);
  const lease = db.getDreamLease(sessionId);
  if (lease === null) return "none";
  const fails = db.recordDreamFailure(sessionId, lease.T);
  if (fails >= DREAM_MAX_ATTEMPTS) {
    const stamped = db.stampDream(sessionId, lease.T);
    db.finishDream(sessionId, Date.now());
    // [macro-fusion 0.2.107] 这条收尾以前只写调试日志（dream-debug.log），账本里一个字都没有——
    // 于是「连续三次失败被止损封存」在面板上等于没发生过，同一个窗口看起来像从没整理过。
    // 现在照账本记一条：kind=sealed 带失败次数，和 done / aborted 一样能查、能回指。
    db.logDream(
      `window dream sealed (turn-failed): ${shortSessionId(sessionId)} fails=${fails} stamped=${stamped} T=${new Date(lease.T).toISOString()}`,
      { stamped, kind: { kind: "sealed", fails } },
    );
    dreamLog(workspace, dir, `dream turn-failed cap sid=${shortSessionId(sessionId)} fails=${fails} -> sealed (stamped=${stamped})`);
    console.warn(`[meow-memory] dream \u8F6E\u8FDE\u7EED\u5931\u8D25 ${fails} \u6B21\uFF08\u7A97\u53E3 ${shortSessionId(sessionId)}\uFF09\uFF0C\u5DF2\u5C01\u5B58\u4E0D\u518D\u81EA\u52A8\u91CD\u8BD5\uFF1B\u8BE6\u89C1 dream-debug.log`);
    return "sealed";
  }
  db.releaseDream(sessionId);
  dreamLog(workspace, dir, `dream turn-failed sid=${shortSessionId(sessionId)} fails=${fails}/${DREAM_MAX_ATTEMPTS} -> released (retry next sweep)`);
  return "released";
}
function hourInTimeZone(timeZone, date = /* @__PURE__ */ new Date()) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hour12: false }).formatToParts(date);
    const h = parts.find((p) => p.type === "hour")?.value;
    if (h !== void 0) return parseInt(h, 10) % 24;
  } catch {
  }
  return date.getHours();
}
function minutesInTimeZone(timeZone, date = /* @__PURE__ */ new Date()) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "numeric", hour12: false }).formatToParts(date);
    const h = parseInt(parts.find((p) => p.type === "hour")?.value ?? "NaN", 10);
    const m = parseInt(parts.find((p) => p.type === "minute")?.value ?? "NaN", 10);
    if (!Number.isNaN(h) && !Number.isNaN(m)) return h % 24 * 60 + m;
  } catch {
  }
  const d = new Date(date);
  return d.getHours() * 60 + d.getMinutes();
}
function parseMinute(hhmm) {
  const mm = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm).trim());
  if (!mm) return null;
  const h = parseInt(mm[1], 10);
  const m = parseInt(mm[2], 10);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}
function isDreamSuppressed(cfg, date = /* @__PURE__ */ new Date()) {
  const m = minutesInTimeZone(cfg.timeZone, date);
  const lead = Math.max(0, Math.floor(cfg.suppressLeadMinutes));
  for (const w of cfg.suppressWindows) {
    const start = parseMinute(w.start);
    const end = parseMinute(w.end);
    if (start === null || end === null || start === end) continue;
    const from = (start - lead + 1440) % 1440;
    if (from === end) return true;
    if (from < end) {
      if (m >= from && m < end) return true;
    } else if (m >= from || m < end) {
      return true;
    }
  }
  return false;
}
function readLastRouteFromSessionLog(sessionId) {
  if (!/^[A-Za-z0-9_-]+$/.test(sessionId)) return null;
  const home = process.env.DSH_HOME || join7(homedir3(), ".dsh");
  for (const rootName of ["sessions", "archived-sessions"]) {
    const root = join7(home, rootName);
    let projDirs;
    try {
      if (!existsSync6(root)) continue;
      projDirs = readdirSync4(root);
    } catch {
      continue;
    }
    for (const proj of projDirs) {
      for (const file of [join7(root, proj, sessionId, "session.v4.jsonl.zstd"), join7(root, proj, sessionId, "session.jsonl.zstd")]) {
        if (!existsSync6(file)) continue;
        try {
          const lines = decompressAllFrames(readFileSync6(file)).toString("utf8").split("\n");
          for (let i = lines.length - 1; i >= 0; i--) {
            const line = lines[i];
            if (!line.includes('"request/header"')) continue;
            let ev;
            try {
              ev = JSON.parse(line);
            } catch {
              continue;
            }
            const cfg = ev?.data?.header?.config;
            if (cfg !== void 0 && cfg !== null && typeof cfg.provider === "string" && cfg.provider.length > 0 && typeof cfg.model === "string" && cfg.model.length > 0) return { provider: cfg.provider, model: cfg.model };
          }
        } catch {
        }
      }
    }
  }
  return null;
}
function resolveResumeRoute(ctx, sessionId) {
  const fromLog = readLastRouteFromSessionLog(sessionId);
  if (fromLog !== null) return { ...fromLog, source: "session-log" };
  try {
    const svc2 = ctx.get?.("agentDefaultModel");
    const sel = typeof svc2?.currentSelection === "function" ? svc2.currentSelection() : null;
    if (sel !== null && sel !== void 0 && typeof sel.provider === "string" && sel.provider.length > 0 && typeof sel.model === "string" && sel.model.length > 0) return { provider: sel.provider, model: sel.model, source: "default-selection" };
  } catch {
  }
  return null;
}
var resumeInFlight = /* @__PURE__ */ new Set();
var RESUME_BACKOFF_MS = 6 * 36e5;
var resumeFailedAt = /* @__PURE__ */ new Map();
function resumeBackoffActive(sessionId) {
  const at = resumeFailedAt.get(sessionId);
  return at !== void 0 && Date.now() - at < RESUME_BACKOFF_MS;
}
function markResumeFailed(sessionId) {
  resumeFailedAt.set(sessionId, Date.now());
  if (resumeFailedAt.size <= 512) return;
  const now = Date.now();
  for (const [sid, at] of resumeFailedAt) {
    if (now - at >= RESUME_BACKOFF_MS) resumeFailedAt.delete(sid);
  }
}
function isSubagentAgent(agent) {
  const header = agent?.session?.header;
  if (header === void 0 || header === null) return false;
  if (header.origin === "subagent") return true;
  return typeof header.delegationDepth === "number" && header.delegationDepth > 0;
}
// [local-patch 2026-12-26 issue #6] 自动记忆维护不是普通用户输入。宿主的 active+armed 目标还握着下一轮，
// 或 inbox 里已经有待处理的唤醒/用户消息时，followup 会竞争宿主轮次。自动调度只让路，不改目标、不吞输入；
// 人工 memory_dream 不走这些门。goals 查询失败、旧宿主没有 status/inbox 时保持旧行为，避免升级后停摆。
function backgroundMaintenanceYield(ctx, agent, opts = {}) {
  const inbox = agent?.inbox;
  if (Array.isArray(inbox?.nextTurn) && inbox.nextTurn.length > 0 || Array.isArray(inbox?.nextStep) && inbox.nextStep.length > 0) return "inbox";
  let goal;
  try {
    const goals = typeof ctx?.get === "function" ? ctx.get("goals") : void 0;
    goal = typeof goals?.get === "function" ? goals.get(agent) : void 0;
  } catch {
  }
  if (goal?.phase === "active" && goal.activation === "armed") return "goal";
  if (opts.requireIdle === true && agent?.status === "running") return "busy";
  return "";
}
var autoDreamSkipWindows = /* @__PURE__ */ new Set();
var resumeShapeWarned = /* @__PURE__ */ new Set();
async function resumeAndDream(ctx, sessionId, workspace, dir, onDreamState, cfg) {
  const log = (msg) => dreamLog(workspace, dir, msg);
  const sid = shortSessionId(sessionId);
  if (resumeInFlight.has(sessionId)) return;
  if (resumeBackoffActive(sessionId)) return;
  resumeInFlight.add(sessionId);
  try {
    const sessionsSvc = ctx.get?.("sessionController");
    let agent;
    if (sessionsSvc !== void 0 && typeof sessionsSvc.resolveAgent === "function") {
      log(`check resume owner sid=${sid} via sessionController`);
      const resolved = await sessionsSvc.resolveAgent(sessionId);
      const r = resolved;
      if (r === null || typeof r !== "object" || !("agent" in r) && !("error" in r)) {
        if (!resumeShapeWarned.has(sessionId)) {
          resumeShapeWarned.add(sessionId);
          const keys = r !== null && typeof r === "object" ? Object.keys(r).join(",") : String(r);
          log(`check resume owner sid=${sid} \u672A\u8BC6\u522B\u7684 resolveAgent \u8FD4\u56DE\u5F62\u72B6\uFF08keys=${keys}\uFF09-> \u672C\u5468\u671F\u8DF3\u8FC7\uFF0C\u4E0D\u8BB0\u6C38\u4E45\u8DF3\u8FC7`);
        }
        return;
      }
      if ("error" in r) throw new Error(String(r.error?.message ?? "resolveAgent error"));
      agent = r.agent;
    } else {
      const agentsSvc = ctx.get?.("agents");
      if (agentsSvc === void 0 || typeof agentsSvc.resume !== "function") {
        log(`check agent-resume-unavailable sid=${sid} service=${agentsSvc ? "yes" : "no"}`);
        return;
      }
      const route = resolveResumeRoute(ctx, sessionId);
      if (route === null) log(`check resume no-route sid=${sid} -> resume without agentOptions (turn-failed \u515C\u5E95)`);
      else log(`check resume route sid=${sid} provider=${route.provider} model=${route.model} source=${route.source}`);
      const resumed = await agentsSvc.resume({
        resumeSessionId: sessionId,
        ...route === null ? {} : { agentOptions: { provider: route.provider, model: route.model } }
      });
      agent = resumed?.agent ?? resumed;
    }
    const header = agent?.session?.header;
    if (header === void 0 || header === null || typeof header.id !== "string" || header.id.length === 0) {
      autoDreamSkipWindows.add(sessionId);
      log(`check resume unusable-agent sid=${sid} -> skip`);
      return;
    }
    log(`check agent-resumed sid=${sid}`);
    if (isSubagentAgent(agent)) {
      autoDreamSkipWindows.add(sessionId);
      log(`check resume skip-subagent sid=${sid}`);
      return;
    }
    // 恢复会话是异步的；宿主状态以 resolve/resume 完成后的这份 agent 为准，不能沿用巡检开始时的快照。
    const yieldReason = backgroundMaintenanceYield(ctx, agent, { requireIdle: true });
    if (yieldReason) {
      log(`check deferred-${yieldReason} sid=${sid} (resume recheck)`);
      return;
    }
    const db = getDb(workspace, dir);
    const w = db.getWindow(sessionId);
    if (!w || !windowNeedsDream(w)) return;
    if (Date.now() - w.last_event_time < cfg.idleMinutes * 6e4) return;
    if (db.getDreamLease(sessionId) !== null) return;
    startWindowDream(ctx, agent, workspace, dir, onDreamState, cfg.rulesReviewDays);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes("not found")) markResumeFailed(sessionId);
    log(`check agent-resume-failed sid=${sid} err=${msg}`);
  } finally {
    resumeInFlight.delete(sessionId);
  }
}
function dreamSweepOnce(ctx, cfg, dir, windowIndex2, onDreamState, workspaceDisabled) {
  const archived = /* @__PURE__ */ new Set();
  try {
    const reg = ctx.get?.("workspaceRegistry");
    for (const id of reg?.archivedSessionIds ?? []) archived.add(id);
  } catch {
  }
  for (const [sessionId, workspace] of windowIndex2) {
    if (archived.has(sessionId)) continue;
    if (workspaceDisabled?.(workspace) === true) continue;
    if (autoDreamSkipWindows.has(sessionId)) continue;
    const db = getDb(workspace, dir);
    if (db.isDreamSkipped(sessionId)) continue;
    const w = db.getWindow(sessionId);
    if (!w || !windowNeedsDream(w)) continue;
    const lease = db.getDreamLease(sessionId);
    dreamLog(workspace, dir, `check sid=${shortSessionId(sessionId)} active=${lease !== null} idle=${Math.round((Date.now() - w.last_event_time) / 1e3)}s`);
    if (lease !== null) {
      // [local-patch 2026-12-19 P600] 用户插话暂停的任务没有进程在跑，心跳可以停；超时巡检不能把持久化的 waiting 当成完成或失败，等用户回来续租。
      if (readBackgroundJob(db, "dreamresume", sessionId)?.status === "waiting") continue;
      if (Date.now() - lease.progress_at > DREAM_LEASE_MS) {
        recoverInterruptedDream(db, sessionId, workspace, dir);
        const wAfter = db.getWindow(sessionId);
        onDreamState?.(sessionId, wAfter !== void 0 && wAfter.last_dream_time !== null ? "dreamed" : "active");
      }
      continue;
    }
    if (Date.now() - w.last_event_time < cfg.idleMinutes * 6e4) continue;
    const agentsSvc = typeof ctx.get === "function" ? ctx.get("agents") : void 0;
    const agent = liveAgents.get(sessionId) ?? (agentsSvc !== void 0 && typeof agentsSvc.get === "function" ? agentsSvc.get(sessionId) : void 0);
    if (!agent) {
      dreamLog(workspace, dir, `check agent-missing sid=${shortSessionId(sessionId)} -> try resume`);
      void resumeAndDream(ctx, sessionId, workspace, dir, onDreamState, cfg);
      continue;
    }
    if (isSubagentAgent(agent)) {
      autoDreamSkipWindows.add(sessionId);
      dreamLog(workspace, dir, `check skip-subagent sid=${shortSessionId(sessionId)}`);
      continue;
    }
    const yieldReason = backgroundMaintenanceYield(ctx, agent, { requireIdle: true });
    if (yieldReason) {
      dreamLog(workspace, dir, `check deferred-${yieldReason} sid=${shortSessionId(sessionId)}`);
      continue;
    }
    const started = startWindowDream(ctx, agent, workspace, dir, onDreamState, cfg.rulesReviewDays);
    if (started) return;
  }
}
function dreamSweepTick(ctx, cfg, dir, windowIndex2, onDreamState, workspaceDisabled) {
  try {
    const c = typeof cfg === "function" ? cfg() : cfg;
    if (c === void 0 || !c.enabled) return;
    if (isDreamSuppressed(c)) return;
    const gateWorkspaces = [...new Set(windowIndex2.values())].sort();
    if (gateWorkspaces.length === 0 || !getDb(gateWorkspaces[0], dir).claimCheckGate(6e4)) return;
    dreamSweepOnce(ctx, c, dir, windowIndex2, onDreamState, workspaceDisabled);
  } catch (error) {
    console.warn(`[meow-memory] dream sweep failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}
function scheduleDream(ctx, cfg, dir = ".dsh-meow", windowIndex2, onDreamState, workspaceDisabled) {
  const read = typeof cfg === "function" ? cfg : () => cfg;
  const checkMinutesOf = (c) => typeof c?.checkMinutes === "number" && Number.isFinite(c.checkMinutes) && c.checkMinutes >= 1 ? c.checkMinutes : 15;
  let timer;
  let stopped = false;
  let lastEnabled;
  let lastTickAt = Date.now();
  const arm = (minutes) => {
    if (stopped) return;
    timer = setTimeout(tick, minutes * 6e4);
    if (typeof timer === "object" && timer !== null && typeof timer.unref === "function") timer.unref();
  };
  const tick = () => {
    let c;
    let deferred = false;
    const gapMs = Date.now() - lastTickAt;
    lastTickAt = Date.now();
    try {
      c = read();
      if (c !== void 0 && c.enabled !== lastEnabled) {
        lastEnabled = c.enabled;
        ctx.logger.info(`meow-memory: dream \u8C03\u5EA6\u5668${c.enabled ? "\u542F\u7528" : "\u505C\u7528"}\uFF08\u914D\u7F6E\u70ED\u751F\u6548\uFF0Cissue #26\uFF09`);
      }
      if (gapMs > checkMinutesOf(c) * 6e4 * 1.5 + 6e4) {
        deferred = true;
        ctx.logger.info(`meow-memory: dream \u8C03\u5EA6\u5668\u68C0\u6D4B\u5230\u7CFB\u7EDF\u6302\u8D77 ${Math.round(gapMs / 6e4)} \u5206\u949F\uFF0C\u672C\u6B21\u8DF3\u8FC7\u30015 \u5206\u949F\u540E\u518D\u67E5`);
      } else {
        dreamSweepTick(ctx, c, dir, windowIndex2, onDreamState, workspaceDisabled);
      }
    } finally {
      arm(deferred ? 5 : checkMinutesOf(c));
    }
  };
  let initial;
  try {
    initial = read();
  } catch {
  }
  arm(checkMinutesOf(initial));
  return () => {
    stopped = true;
    if (timer !== void 0) clearTimeout(timer);
  };
}
var lastActivityAt = Date.now();
function noteActivity() {
  lastActivityAt = Date.now();
}

// src/migrate.ts
import { existsSync as existsSync7, readFileSync as readFileSync7, renameSync as renameSync5 } from "node:fs";
import { join as join8 } from "node:path";
var CATEGORY_TO_LEVEL = {
  fact: { level: "fact" },
  mistake: { level: "lesson", corrected: 1 },
  preference: { level: "user" },
  user_said: { level: "project" },
  lesson: { level: "lesson" },
  detail: { level: "project" }
};
var PROJECT_HINTS = [
  [/femwa|femo|femgen|fe4m/i, "femo"],
  // 匹配词保留 femwa/femGen（老 PROJECT.md 里的写法），输出名统一 femo
  [/meow-eyes|猫眼/i, "meow-eyes"],
  [/meow-memory|memory-meow/i, "meow-memory"],
  [/dsh-meow|dsh 本体|3080|3081|known-event|agentPreset|apiproxy/i, "dsh"]
];
function guessProject(content) {
  for (const [re, name2] of PROJECT_HINTS) {
    if (re.test(content)) return name2;
  }
  return "dsh";
}
function routeDetail(content) {
  return /路径|仓库|端口|目录|结构|junction|文件|package\.json|\.dsh|node_modules|http|127\.0\.0\.1|api|ctx\.|插件|引擎|路由/i.test(
    content
  ) ? "project" : "fact";
}
function routeUserSaid(content) {
  return /纠正|教训|错了|错了|改口|拍板|确认/i.test(content) ? { level: "lesson", corrected: 1 } : { level: "project" };
}
function routeCategory(cat, content) {
  switch (cat) {
    case "detail":
      return { level: routeDetail(content) };
    case "user_said":
      return routeUserSaid(content);
    default:
      return CATEGORY_TO_LEVEL[cat] ?? { level: "fact" };
  }
}
function parseLegacy(text) {
  const core = [];
  const entries = [];
  let current = null;
  const lines = text.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trimEnd();
    const sec = line.match(/^##\s+.+\(([a-z_]+)\)\s*$/);
    if (sec) {
      current = sec[1];
      continue;
    }
    if (line.startsWith("- ")) {
      const content = line.slice(2).trim();
      if (!content) continue;
      if (current) entries.push({ category: current, content });
      else core.push(content);
      continue;
    }
    if (!current) {
      const t = line.trim();
      if (t && !t.startsWith("#") && !t.startsWith(">") && !t.startsWith("=====")) core.push(t);
    }
  }
  return { core, entries };
}
function splitCoreLine(line) {
  return /ai|模型|我应该|作为|身份|自我|soul/i.test(line) ? "soul" : "user";
}
function migrateLegacy(db, workspace, dir = ".dsh-meow") {
  const projectFile = join8(workspace, dir, "PROJECT.md");
  if (!db.isFresh() || !existsSync7(projectFile)) return null;
  const text = readFileSync7(projectFile, "utf8");
  const { core, entries } = parseLegacy(text);
  const now = Date.now();
  // [0.22.4 · B2b] 一次性迁移（几十到几百条），整批一个事务。
  // 逐条 insert 在 NORMAL 档下每条 0.8ms，几百条要几百毫秒；整批 22ms 级。
  const batch = [];
  for (const line of core) {
    const level = splitCoreLine(line);
    batch.push({ level, content: line, importance: 3, source_session: "migration", created_at: now });
  }
  for (const { category, content } of entries) {
    const routed = routeCategory(category, content);
    const level = routed.level;
    const project = level === "project" || level === "fact" || level === "lesson" ? guessProject(content) : null;
    batch.push({
      level,
      content,
      importance: 1,
      corrected: routed.corrected ?? 0,
      project,
      source_session: "migration",
      created_at: now
    });
  }
  db.insertMany(batch);
  const imported = batch.length;
  try {
    renameSync5(projectFile, projectFile + ".imported");
  } catch {
  }
  return imported;
}

// src/reflect.ts
import { createUserMessage as createUserMessage2 } from "../../../lib/core/compat/dsh-llm.js";
var REFLECT_MARKER = "[meow-memory-reflect]";
// [local-patch 2026-12-19 P616] 只认真正落了 lesson 正文的回执：新建/合并，或 update 实际改了 content；改重要度、归档不算沉淀了流程。
function confirmedLessonWrite(name, body) {
  if (typeof body !== "string" || typeof name !== "string") return null;
  if (name === "memory_remember") {
    const m = /✅ (?:记忆已写入|已合并到已有条目)（lesson[，,]\s*id=([^）\n]+)）/.exec(body);
    return m === null ? null : { id: m[1].trim() };
  }
  if (name === "memory_update") {
    const m = /✅ 已更新（lesson ([^）\n]+)）：([^\n。]*)/.exec(body);
    if (m === null || !m[2].split(" / ").includes("content")) return null;
    return { id: m[1].trim() };
  }
  return null;
}
// [local-patch 2026-12-19 P621] 回执只证明这次写过，验收要看轮末库里仍是 active 的 lesson：
// 同轮写完随即归档、或给已经归档的旧条补正文，都不等于留下了可复用的教训。
function activeLessonWrites(db, refs) {
  let n = 0;
  for (const ref of refs) {
    try {
      const rows = db.p("SELECT id, status FROM lesson WHERE substr(id, 1, ?) = ?").all(ref.id.length, ref.id);
      if (rows.length === 1 && rows[0].status === "active") n++;
    } catch {
    }
  }
  return n;
}
function scanTurn(events, lessonDb) {
  let startIdx = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e?.type === "turn/start") {
      startIdx = i;
      break;
    }
  }
  let sawToolCall = false;
  // [macro-fusion 0.2.133] 反差别的两个信号：这一轮到底有没有干过「不是记忆」的活
  // （决定要不要反思），以及用户自己说了什么（决定要不要立刻反思）。
  let sawNonMemory = false;
  let lastToolName;
  let sawReflect = false;
  // [macro-fusion 0.2.134] 事故信号：失败长在动作上，不在句子里。原来只看「用户骂人」和
  // 「turn 以 error 结束」，于是写坏一次库、同一个工具连挂三次，都留不下任何痕迹。
  let toolErrors = 0;
  let memoryErrors = 0;
  let worstFail = 0;
  let worstTool;
  let memoryWrites = 0;
  let memoryWriteFails = 0;
  let memoryLessonWritesOk = 0;
  const memoryLessonRefs = [];
  // [local-patch 2026-12-13 P162] DSH 不把「命令退出码非 0」标成 isError，只把工具自己崩了标 true。
  // 于是「同一条命令连挂三次」这种最像卡死的情形从来没进过事故账：转录里 1,053 条非零退出、0 条 isError。
  let exitFails = 0;
  let exitOk = 0;
  let memoryNonMemoryOk = 0;
  let worstExitStreak = 0;
  let exitFailTool;
  const runbookSteps = [];
  const exitStreak = /* @__PURE__ */ new Map();
  const callNames = /* @__PURE__ */ new Map();
  const callArgs = /* @__PURE__ */ new Map();
  const failByTool = /* @__PURE__ */ new Map();
  const texts = [];
  const userTexts = [];
  const replyTexts = [];
  for (let i = startIdx; i < events.length; i++) {
    const e = events[i];
    if (e?.type === "user/message") {
      const src = e.data?.source;
      const msgText = (e.data?.content ?? []).filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text ?? "").join(" ");
      if (isMeowSource(src) && msgText.includes(REFLECT_MARKER)) {
        sawReflect = true;
      } else {
        for (const b of e.data?.content ?? []) if (b.type === "text" && b.text) {
          texts.push(b.text);
          userTexts.push(b.text);
        }

      }
    } else if (e?.type === "assistant/message") {
      for (const block of e.data?.message?.content ?? []) {
        if (block.type === "tool-call") {
          sawToolCall = true;
          lastToolName = block.name;
          if (!block.name.startsWith("memory_")) sawNonMemory = true;
          if (block.name === "memory_remember" || block.name === "memory_update") memoryWrites++;
          const callId = block.id ?? block.callId;
          if (typeof callId === "string") {
            callNames.set(callId, block.name);
            if (block.arguments !== void 0) callArgs.set(callId, block.arguments);
          }
        } else if (block.type === "text" && block.text) {
          texts.push(block.text);
          replyTexts.push(block.text);
        }
      }
    } else if (e?.type === "tool/call") {
      const callId2 = e.data?.callId;
      const name3 = e.data?.name;
      if (typeof callId2 === "string" && typeof name3 === "string") {
        callNames.set(callId2, name3);
        if (e.data?.arguments !== void 0) callArgs.set(callId2, e.data.arguments);
      }
    } else if (e?.type === "tool/result" || e?.type === "tool/ptc-dispatch") {
      // [local-patch 2026-12-19 P622] PTC 子调用在这里结算：必须按自身 isError/content 计成败，不能因出现派发就记成功。
      const ptc = e.type === "tool/ptc-dispatch";
      const res = ptc ? e.data : e.data?.message;
      const called = ptc ? res?.name : callNames.get(res?.toolCallId);
      const name4 = typeof called === "string" ? called : typeof e.data?.name === "string" ? e.data.name : void 0;
      const body = (res?.content ?? []).map((b) => typeof b?.text === "string" ? b.text : "").join("").trimEnd();
      if (ptc && typeof name4 === "string") {
        sawToolCall = true;
        lastToolName = name4;
        if (!name4.startsWith("memory_")) sawNonMemory = true;
        if (name4 === "memory_remember" || name4 === "memory_update") memoryWrites++;
      }
      const exit = SHELL_TOOL_NAMES.has(name4) ? /\[exit code: (\d+)\]$/.exec(body) : null;
      if (SHELL_TOOL_NAMES.has(name4)) {
        if (exit !== null && Number(exit[1]) !== 0) {
          exitFails++;
          const streak = (exitStreak.get(name4) ?? 0) + 1;
          exitStreak.set(name4, streak);
          if (streak > worstExitStreak) {
            worstExitStreak = streak;
            exitFailTool = name4;
          }
        } else {
          exitStreak.set(name4, 0);
        }
      }
      if (res?.isError === true) {
        toolErrors++;
        const name5 = typeof name4 === "string" ? name4 : keyedValue("labels", "reflect.unknownTool");
        const seen = (failByTool.get(name5) ?? 0) + 1;
        failByTool.set(name5, seen);
        if (name5.startsWith("memory_")) memoryErrors++;
        if (name5 === "memory_remember" || name5 === "memory_update") memoryWriteFails++;
        if (seen > worstFail) {
          worstFail = seen;
          worstTool = name5;
        }
      } else if (SHELL_TOOL_NAMES.has(name4)) {
        if (exit !== null && Number(exit[1]) === 0) {
          exitOk++;
          memoryNonMemoryOk++;
          const rawArgs = ptc ? res?.arguments : callArgs.get(res?.toolCallId) ?? e.data?.arguments ?? res?.arguments;
          runbookSteps.push(runbookStepOf(name4, rawArgs, body));
        }
      } else if (typeof name4 === "string" && !name4.startsWith("memory_")) {
        memoryNonMemoryOk++;
        const rawArgs = ptc ? res?.arguments : callArgs.get(res?.toolCallId) ?? e.data?.arguments ?? res?.arguments;
        runbookSteps.push(runbookStepOf(name4, rawArgs, body));
      }
      const lessonRef = res?.isError === true ? null : confirmedLessonWrite(name4, body);
      if (lessonRef !== null) {
        memoryLessonWritesOk++;
        memoryLessonRefs.push(lessonRef);
      }
    }
  }
  if (lessonDb) memoryLessonWritesOk = activeLessonWrites(lessonDb, memoryLessonRefs);
  return {
    sawToolCall,
    sawNonMemory,
    lastToolName,
    sawReflect,
    toolErrors,
    memoryErrors,
    worstFail,
    worstTool,
    memoryWrites,
    memoryWriteFails,
    memoryWritesOk: Math.max(0, memoryWrites - memoryWriteFails),
    memoryLessonWritesOk,
    runbookSteps: trimRunbookSteps(runbookSteps),
    exitFails,
    exitOk,
    memoryNonMemoryOk,
    worstExitStreak,
    exitFailTool,
    failedTools: [...failByTool.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4),
    // [local-patch 2026-12-13 P162] 反思要看到整轮怎么干的，不再只留最后 2,000 字。
    turnText: texts.join("\n").slice(-12e3),
    userText: userTexts.join("\n").slice(-2e3),
    replyText: replyTexts.join("\n").slice(-2e3)
  };
}
function consecutiveToolSteps(events) {
  let startIdx = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].type === "turn/start") {
      startIdx = i;
      break;
    }
  }
  let best = 0;
  let cur = 0;
  for (let i = startIdx; i < events.length; i++) {
    const e = events[i];
    if (e?.type === "tool/ptc-dispatch") {
      if (typeof e.data?.name === "string" && e.data.name.startsWith("memory_")) cur = 0;
      continue;
    }
    if (e?.type !== "assistant/message") continue;
    for (const b of e.data?.message?.content ?? []) {
      if (b.type !== "tool-call" || typeof b.name !== "string") continue;
      if (b.name.startsWith("memory_")) cur = 0;
      else {
        cur++;
        if (cur > best) best = cur;
      }
    }
  }
  return best;
}
// [macro-fusion 0.2.133] 事故触发的反思。原来的判定只看「连续干了几个非记忆工具步」，
// 于是「没出错但干了很多活」会反思，「闯了祸但活不多」反而不反思——方向刚好拧着。
// 这里把用户原话里的强信号单独算一遍：出现就立刻反思（阈值降到 1 步），不必攒够轮数。
// 词表只收「明确的纠正/事故/支出」语气，不收泛泛的提问词，免得白天每轮都触发。
var REFLECT_CUE = /(他妈|tmd|谁他妈|谁允许|擅自|不许|不允许|别再|求你了|搞坏|弄坏|删错|误删|亏了|花掉|花了|烧钱|翻车|回滚|怎么又|凭什么|说了多少遍|长点记性)/;
function reflectCueHit(text) {
  return REFLECT_CUE.test(String(text ?? "")) ? 1 : 0;
}
// [macro-fusion 0.2.134] 反思由「发生了什么」触发，不由「攒了几步」触发。两档：
//   hard（NEED=1，当场反思）：这一轮以错误收场 / 同一个工具连挂 ≥2 次 / 一轮挂 ≥3 次 /
//                            记忆工具自己挂了（这条最重：是插件自己的 bug）/ 用户用了纠正语气。
//   soft（NEED 压到 3）：只零星挂了一次——说明某处没按预期走，但不必当场打断任务。
// 判据只认事件：干了很多活但一切正常不该反思，刚开个头就闯了祸必须反思。
var INCIDENT_BURST = 3;
var INCIDENT_RETRY = 2;
var INCIDENT_SOFT_NEED = 3;
// [local-patch 2026-12-13 P162] 命令自己的退出码是第三种失败：不是工具崩了（isError 恒 false），
// 也不该按单次抖动处理。门槛取 5：拿本会话 79 轮实测，连续 3 次的占 35 轮、4 次 23 轮——正常调试
// 也会连挂几次；5 次（14 轮）才像真卡住，再高就只剩极端情况了。
var INCIDENT_CMD_STUCK = 5;
var SHELL_TOOL_NAMES = /* @__PURE__ */ new Set(["pwsh", "bash", "sh", "shell", "exec", "cmd", "powershell"]);
function incidentOf(turn, endReason) {
  const info = turn ?? {};
  const toolErrors = Number(info.toolErrors ?? 0);
  const memoryErrors = Number(info.memoryErrors ?? 0);
  const worstFail = Number(info.worstFail ?? 0);
  const exitFails = Number(info.exitFails ?? 0);
  const worstExitStreak = Number(info.worstExitStreak ?? 0);
  const cue = Number(info.cue ?? 0);
  const kinds = [];
  if (memoryErrors > 0) kinds.push("memory-error");
  if (endReason === "error") kinds.push("turn-error");
  if (worstFail >= INCIDENT_RETRY) kinds.push("retry-storm");
  if (toolErrors >= INCIDENT_BURST) kinds.push("error-burst");
  if (worstExitStreak >= INCIDENT_CMD_STUCK) kinds.push("cmd-stuck");
  if (cue > 0) kinds.push("user-cue");
  const base = {
    toolErrors,
    memoryErrors,
    worstFail,
    worstTool: info.worstTool,
    exitFails,
    worstExitStreak,
    exitFailTool: info.exitFailTool,
    failedTools: Array.isArray(info.failedTools) ? info.failedTools : []
  };
  if (kinds.length > 0) return { ...base, level: 2, kinds };
  if (toolErrors > 0) return { ...base, level: 1, kinds: ["tool-error"] };
  return { ...base, level: 0, kinds: [] };
}
function reflectNeed(incident, turns) {
  // [local-patch 2026-12-13 P162] 设置里的「反思触发轮数」一直是摆设：0.2.134 把无事故轮次挡在
  // reflectAllowed 之外，`reflectTurns` 只能影响软档的 min(3, cadence)。现在恢复成设置承诺的语义：
  // 无事按用户设的轮数走，零星失败压到 3 步，事故/纠正当场 1 步。
  const cadence = Number.isFinite(turns) && turns > 0 ? Math.floor(turns) : 7;
  if ((incident?.level ?? 0) >= 2) return 1;
  if ((incident?.level ?? 0) === 1) return Math.min(INCIDENT_SOFT_NEED, cadence);
  return cadence;
}
// 设置里的「自动反思」开关决定无事轮次反不反思；事故与纠正语气不受开关影响。
function reflectAllowed(incident, cue, resolved) {
  const hard = (incident?.level ?? 0) > 0 || Number(cue) > 0;
  if (resolved !== void 0 && resolved !== null && resolved.reflect === false) return hard;
  // [local-patch 2026-12-13 P162] 打开时每轮都放行到「轮数」判定——原来这里直接返回 false，
  // 于是设置里写 3 轮、界面也显示「已覆盖」，实际一轮都不会反思。
  return true;
}
// 事故文案走 labels，但用户改过 prompts 覆盖目录时缺键不许把整轮反思炸掉。
function safeKeyed(key, fallback, params) {
  let text = fallback;
  try {
    text = keyedValue("labels", key);
  } catch {
  }
  return fillTemplate(text, params ?? {});
}
function incidentLines(incident, repeat) {
  if (!incident || incident.level === 0) return [];
  const lines = [safeKeyed("reflect.incidentHead", "\u26a0\ufe0f 这一轮出了事故，所以是插件自己把你叫来反思（不是攒够轮数）：")];
  if (incident.toolErrors > 0) {
    const detail = (incident.failedTools ?? []).map(([n, c]) => `${n} \u00d7${c}`).join("\u3001");
    lines.push(safeKeyed("reflect.incidentTools", "\u00b7 工具失败 {count} 次{detail}", { count: incident.toolErrors, detail: detail ? safeKeyed("reflect.incidentDetail", "\uff08{detail}\uff09", { detail }) : "" }));
  }
  if (Number(incident.exitFails ?? 0) > 0) {
    lines.push(safeKeyed("reflect.incidentCmd", "\u00b7 \u547d\u4ee4\u975e\u96f6\u9000\u51fa {count} \u6b21\uff08\u6700\u957f\u8fde\u7eed {streak} \u6b21\uff1a{tool}\uff09\u2014\u2014\u5bbf\u4e3b\u4e0d\u628a\u9000\u51fa\u7801\u5f53\u5de5\u5177\u9519\u8bef\uff0c\u8fd9\u6761\u662f\u5355\u72ec\u6570\u51fa\u6765\u7684\u3002", { count: incident.exitFails, streak: incident.worstExitStreak ?? 0, tool: incident.exitFailTool ?? "?" }));
  }
  if (incident.kinds.includes("turn-error")) lines.push(safeKeyed("reflect.incidentTurnError", "\u00b7 这一轮以错误收场（endReason=error）。"));
  if (incident.kinds.includes("user-cue")) lines.push(safeKeyed("reflect.incidentCue", "\u00b7 用户用了纠正或事故语气，可能刚发生了他不想再见到的事。"));
  if (repeat && repeat.count > 0) {
    lines.push(safeKeyed("reflect.incidentRepeat", "\u00b7 这不是第一次：{detail} 已经被同一类故障撞过。孤立抖动解释不了它，写 lesson（现象 → 根因 → 修法 → 下次的正确操作流程 → 下次怎么早发现），不要只补一句结论。", { detail: describeRepeat(repeat) }));
  }
  if (repeat && repeat.unfixedLesson > 0) {
    lines.push(safeKeyed("reflect.incidentLessonGap", "· 上一次反思只落了结果型记忆，没有可复用的 lesson（账本记着 {count} 次）——这次先 search 同题教训，补全适用条件和验证过的步骤，别只留项目流水账。", { count: repeat.unfixedLesson }));
  }
  if (repeat && repeat.unfixed > (repeat.unfixedLesson ?? 0)) {
    lines.push(safeKeyed("reflect.incidentNoFollowup", "\u00b7 \u4e0a\u4e00\u6b21\u4e5f\u53cd\u601d\u8fc7\uff0c\u4f46\u4e8b\u540e\u4ec0\u4e48\u90fd\u6ca1\u5199\u8fdb\u8bb0\u5fc6\uff08\u8d26\u672c\u8bb0\u7740 {count} \u6b21\uff09\u2014\u2014\u90a3\u6b21\u53cd\u601d\u7b49\u4e8e\u767d\u505a\uff0c\u8fd9\u6b21\u522b\u53ea\u5199\u611f\u60f3\u3002", { count: repeat.unfixed - (repeat.unfixedLesson ?? 0) }));
  }
  lines.push(safeKeyed("reflect.incidentAsk", "先判断：这是真事故，还是一次能自己恢复的抖动？真事故写 lesson（现象 → 根因 → 修法 → 下次的正确操作流程 → 下次怎么早发现）；抖动把结论补进已有条目，别为它新建噪声。"));
  return lines;
}
// [local-patch 2026-12-19 P616] 成功流程和事故一样要有可核对的落库产物：至少两次成功命令、三次成功非记忆动作，才按已验证的多步流程验收。
var RUNBOOK_MIN_OK_SHELLS = 2;
var RUNBOOK_MIN_OK_TOOLS = 3;
var RUNBOOK_EVIDENCE_MAX = 16;
var RUNBOOK_EVIDENCE_HEAD = 4;
var RUNBOOK_DETAIL_CAP = 300;
var RUNBOOK_OUTCOME_CAP = 220;
function runbookEvidenceText(value, cap, fromEnd = false) {
  let s = String(value ?? "");
  s = s.replace(/\b([a-z][a-z0-9+.-]*:\/\/)([^\s/@?#:]+:[^\s/@?#]+)@/gi, "$1[redacted]@");
  s = s.replace(/\b(Authorization)\s*:\s*(?:(?:Bearer|Basic|Token)\s+)?[^\s,;&]+/gi, "$1: [redacted]");
  s = s.replace(/\b(Bearer)\s+[A-Za-z0-9._~+\/-]{8,}=*/gi, "$1 [redacted]");
  s = s.replace(/\b([A-Za-z0-9_.-]*(?:api[_-]?key|access[_-]?key|private[_-]?key|credentials?|token|secret|passwd|password|cookie))\b(\s*[:=]\s*)(["']?)([^"'\s,;&]+)/gi, "$1$2$3[redacted]");
  s = s.replace(/(\s--?[A-Za-z0-9_-]*(?:token|secret|password|passwd|api[-_]?key|access[-_]?key|credential|cookie)(?:=|\s+))(["']?)[^\s"']+/gi, "$1$2[redacted]");
  s = s.replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, "[redacted]");
  s = s.replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "[redacted]");
  s = s.replace(/\b(?:sk-|npm_)[A-Za-z0-9_-]{16,}\b/g, "[redacted]");
  s = s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  const chars = Array.from(s);
  if (chars.length <= cap) return s;
  return fromEnd ? "…" + chars.slice(-cap).join("") : chars.slice(0, cap).join("") + "…";
}
function runbookArguments(raw) {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
  if (typeof raw !== "string") return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}
function runbookStepOf(name, rawArgs, body) {
  const tool = runbookEvidenceText(name, 60) || "tool";
  const args = runbookArguments(rawArgs);
  if (SHELL_TOOL_NAMES.has(name)) {
    let command = "";
    for (const key of ["command", "cmd", "code", "script", "input"]) {
      if (typeof args[key] === "string" && args[key].trim()) {
        command = args[key];
        break;
      }
    }
    const rawOutcome = String(body ?? "").replace(/\[exit code:\s*\d+\]\s*$/, "");
    return {
      tool,
      detail: runbookEvidenceText(command, RUNBOOK_DETAIL_CAP) || "(未提供命令参数)",
      outcome: runbookEvidenceText(rawOutcome, RUNBOOK_OUTCOME_CAP, true) || "exit 0"
    };
  }
  const locators = ["file_path", "filePath", "path", "file", "target", "url", "pattern", "query", "project", "id", "title", "name"];
  for (const key of locators) {
    const val = args[key];
    if (typeof val === "string" && val.trim() || typeof val === "number") {
      return { tool, detail: runbookEvidenceText(key + "=" + String(val), 180), outcome: "ok" };
    }
  }
  return { tool, detail: "(未提供可显示定位参数)", outcome: "ok" };
}
function trimRunbookSteps(steps) {
  if (steps.length <= RUNBOOK_EVIDENCE_MAX) return steps;
  const head = steps.slice(0, RUNBOOK_EVIDENCE_HEAD);
  const tail = steps.slice(-(RUNBOOK_EVIDENCE_MAX - RUNBOOK_EVIDENCE_HEAD - 1));
  return [...head, { omitted: steps.length - head.length - tail.length }, ...tail];
}
function successRunbookNeeded(info) {
  return Number(info?.exitOk ?? 0) >= RUNBOOK_MIN_OK_SHELLS && Number(info?.memoryNonMemoryOk ?? 0) >= RUNBOOK_MIN_OK_TOOLS;
}
function successRunbookLines(info) {
  if (!successRunbookNeeded(info)) return [];
  const lines = [safeKeyed("reflect.successHead", "【成功流程必记】本轮有 {shells} 次成功命令、{tools} 次成功的非记忆工具动作。别只写项目流水账或结果；必须把已验证的流程写入或追加到 lesson：适用条件、前置检查、按顺序的步骤与命令、每步成功判据、例外与回退。先搜重，已有同题条目就补全顺序，不另造重复条目。只写 project/fact 不算完成，也不能用「无需记忆」跳过。", { shells: info.exitOk, tools: info.memoryNonMemoryOk })];
  const evidence = Array.isArray(info?.runbookSteps) ? info.runbookSteps : [];
  if (evidence.length > 0) {
    lines.push(safeKeyed("reflect.successEvidenceHead", "【成功流程证据】以下仅列本轮实际成功的工具动作（依先后）；参数与回显已限额并脱敏。请据此提炼可复用的步骤和验收依据，不把被省略或失败的尝试写成已验证。", {}));
    for (const step of evidence) {
      if (Number(step?.omitted) > 0) {
        lines.push(safeKeyed("reflect.successOmitted", "- … 中间省略 {count} 个成功动作（只保留开头与最近验收）", { count: Number(step.omitted) }));
        continue;
      }
      const detail = runbookEvidenceText(step?.detail, RUNBOOK_DETAIL_CAP) || "(无参数)";
      const outcome = runbookEvidenceText(step?.outcome, RUNBOOK_OUTCOME_CAP, true) || "ok";
      lines.push("- [" + runbookEvidenceText(step?.tool, 60) + "] " + detail + " → " + outcome);
    }
  }
  return lines;
}
// [macro-fusion 0.2.135] 一次事故可能是抖动，同一件事第二次就不是了。可「第几次」没法从这一轮的
// 上下文里看出来：反思发生在轮末，前几轮的失败早被窗口截断。所以落一本纯文本账（jsonl，一行一次
// 硬档事故），下一轮硬档先翻 24 小时内的账，翻到了就在反思报文里点名。坏一行只丢一行，不当事故。
var INCIDENT_LEDGER = "incident-ledger.jsonl";
var INCIDENT_LEDGER_MAX = 200;
var INCIDENT_WINDOW_MS = 24 * 60 * 60 * 1e3;
var REFLECT_PENDING = "reflect-pending.json";
var NO_FOLLOWUP = "no-followup";
function incidentLedgerPath(workspace, dir) {
  return join9(workspace, dir || ".dsh-meow", INCIDENT_LEDGER);
}
function readIncidentLedger(workspace, dir, now = Date.now()) {
  const file = incidentLedgerPath(workspace, dir);
  let raw;
  try {
    raw = readFileSync8(file, "utf8");
  } catch {
    return { rows: [], missing: "no-ledger" };
  }
  const rows = [];
  for (const line of String(raw).split("\n")) {
    const t = line.trim();
    if (t === "") continue;
    let row;
    try {
      row = JSON.parse(t);
    } catch {
      continue;
    }
    if (!row || typeof row !== "object") continue;
    const at = Number(row.t);
    if (!Number.isFinite(at) || at <= 0) continue;
    if (now - at > INCIDENT_WINDOW_MS) continue;
    rows.push({
      t: at,
      kinds: Array.isArray(row.kinds) ? row.kinds.filter((k) => typeof k === "string") : [],
      tool: typeof row.tool === "string" ? row.tool : void 0,
      why: typeof row.why === "string" ? row.why : void 0,
      errors: Number(row.errors ?? 0)
    });
  }
  rows.sort((a, b) => a.t - b.t);
  return { rows, missing: void 0 };
}
function incidentRepeatOf(workspace, dir, incident, now = Date.now()) {
  if (!incident || incident.level < 2) return void 0;
  const tool = incident.worstTool;
  const hasTool = typeof tool === "string" && tool !== "";
  const { rows } = readIncidentLedger(workspace, dir, now);
  const same = hasTool ? rows.filter((r) => r.tool === tool) : [];
  const unfixedRows = rows.filter((r) => r.kinds.includes(NO_FOLLOWUP));
  const unfixed = unfixedRows.length;
  const unfixedLesson = unfixedRows.filter((r) => r.why === "lesson-missing").length;
  if (same.length < 1 && unfixed === 0) return void 0;
  const kinds = [];
  for (const r of same) for (const k of r.kinds) if (!kinds.includes(k)) kinds.push(k);
  return {
    count: same.length,
    tool: hasTool ? tool : void 0,
    first: same.length > 0 ? same[0].t : void 0,
    last: same.length > 0 ? same[same.length - 1].t : void 0,
    kinds,
    windowHours: Math.round(INCIDENT_WINDOW_MS / 36e5),
    unfixed,
    unfixedLesson
  };
}
function describeRepeat(repeat) {
  const ago = Math.max(1, Math.round((Date.now() - repeat.last) / 6e4));
  const gap = ago >= 60 ? `${Math.round(ago / 60)} 小时前` : `${ago} 分钟前`;
  return `${repeat.tool}（同一工具 ${repeat.count} 次，最近一次 ${gap}）`;
}
function recordIncident(workspace, dir, incident, sid, now = Date.now()) {
  if (!incident || incident.level < 2) return false;
  const file = incidentLedgerPath(workspace, dir);
  try {
    mkdirSync6(join9(workspace, dir || ".dsh-meow"), { recursive: true });
  } catch {
  }
  try {
    const row = {
      t: now,
      sid: typeof sid === "string" ? sid.slice(0, 12) : void 0,
      kinds: incident.kinds,
      tool: incident.worstTool,
      errors: incident.toolErrors,
      memoryErrors: incident.memoryErrors
    };
    let prev = "";
    try {
      prev = readFileSync8(file, "utf8");
    } catch {
      prev = "";
    }
    const kept = String(prev).split("\n").filter((l) => l.trim() !== "");
    kept.push(JSON.stringify(row));
    writeFileSync5(file, `${kept.slice(-INCIDENT_LEDGER_MAX).join("\n")}\n`);
    return true;
  } catch {
    return false;
  }
}

// [macro-fusion 0.2.135] 反思最怕「反思了，但什么也没改」：报文发出去了、模型点了个头、
// 库里一字未动，下一个会话拿着同一份烂代码再来一遍。所以发反思时留一张待验卡，
// 到下一轮收尾时查这一轮有没有真的写进记忆（memory_remember / memory_update）。
// 没写就记一条 no-followup：下一轮再出事故时，报文里会直接点名「上次反思等于白做」。
// [local-patch 2026-12-19 P625] 待验卡原来全工作区共用一个文件，后结束的乙会覆盖
// 还没结账的甲。按会话分卡；空会话和旧版遗留仍读写原生 reflect-pending.json。
function reflectPendingPath(workspace, dir, session = "") {
  const dirPath = join9(workspace, dir || ".dsh-meow");
  if (typeof session !== "string" || session === "") return join9(dirPath, REFLECT_PENDING);
  const tag = createHash("sha256").update(session).digest("hex").slice(0, 24);
  return join9(dirPath, `reflect-pending-${tag}.json`);
}
function readReflectPendingFile(file) {
  try {
    const row = JSON.parse(readFileSync8(file, "utf8"));
    const at = Number(row?.t);
    if (!Number.isFinite(at) || at <= 0) return void 0;
    return {
      t: at,
      kinds: Array.isArray(row.kinds) ? row.kinds.filter((k) => typeof k === "string") : [],
      requireLesson: row.requireLesson === true,
      tool: typeof row.tool === "string" ? row.tool : void 0,
      session: typeof row.session === "string" ? row.session : "",
      turn: Number.isFinite(Number(row.turn)) ? Number(row.turn) : void 0,
      plan: Array.isArray(row.plan) ? row.plan.filter((one) => typeof one === "string") : []
    };
  } catch {
    return void 0;
  }
}
function readReflectPending(workspace, dir, session) {
  const asked = typeof session === "string" ? session : "";
  if (asked !== "") {
    const own = readReflectPendingFile(reflectPendingPath(workspace, dir, asked));
    if (own !== void 0) return own;
    const legacy = readReflectPendingFile(reflectPendingPath(workspace, dir));
    return legacy !== void 0 && (legacy.session === "" || legacy.session === asked) ? legacy : void 0;
  }
  // 不带会话是旧口径：旧卡若存在就是它自己的；没有旧卡才查看命名卡供 settleReflect 判 foreign。
  const legacy = readReflectPendingFile(reflectPendingPath(workspace, dir));
  if (legacy !== void 0) return legacy;
  let best;
  try {
    const dirPath = join9(workspace, dir || ".dsh-meow");
    for (const name of readdirSync4(dirPath)) {
      if (!/^reflect-pending-[0-9a-f]{24}\.json$/.test(name)) continue;
      const row = readReflectPendingFile(join9(dirPath, name));
      if (row !== void 0 && (best === void 0 || row.t > best.t)) best = row;
    }
  } catch {
  }
  return best;
}
function writeReflectPending(workspace, dir, incident, session = "", turn, now = Date.now()) {
  try {
    const owner = typeof session === "string" ? session : "";
    mkdirSync6(join9(workspace, dir || ".dsh-meow"), { recursive: true });
    writeFileSync5(reflectPendingPath(workspace, dir, owner), JSON.stringify({
      t: now,
      kinds: Array.isArray(incident?.kinds) ? incident.kinds : [],
      requireLesson: incident?.requireLesson === true,
      tool: incident?.worstTool,
      session: owner,
      turn: Number.isFinite(Number(turn)) ? Number(turn) : void 0,
      plan: Array.isArray(incident?.kinds) ? incident.kinds : []
    }));
    return true;
  } catch {
    return false;
  }
}
function clearReflectPending(workspace, dir, session = "") {
  let removed = false;
  const asked = typeof session === "string" ? session : "";
  if (asked !== "") {
    try {
      unlinkSync(reflectPendingPath(workspace, dir, asked));
      removed = true;
    } catch {
    }
  }
  const legacyPath = reflectPendingPath(workspace, dir);
  try {
    const legacy = readReflectPendingFile(legacyPath);
    if (legacy !== void 0 && (asked === "" || legacy.session === asked)) {
      unlinkSync(legacyPath);
      removed = true;
    }
  } catch {
  }
  return removed;
}
function appendLedgerRow(workspace, dir, row) {
  const file = incidentLedgerPath(workspace, dir);
  try {
    mkdirSync6(join9(workspace, dir || ".dsh-meow"), { recursive: true });
  } catch {
  }
  try {
    let prev = "";
    try {
      prev = readFileSync8(file, "utf8");
    } catch {
      prev = "";
    }
    const kept = String(prev).split("\n").filter((l) => l.trim() !== "");
    kept.push(JSON.stringify(row));
    writeFileSync5(file, `${kept.slice(-INCIDENT_LEDGER_MAX).join("\n")}\n`);
    return true;
  } catch {
    return false;
  }
}
function recordUnfixed(workspace, dir, pending, now = Date.now()) {
  return appendLedgerRow(workspace, dir, {
    t: now,
    kinds: [NO_FOLLOWUP],
    tool: "reflect",
    errors: 0,
    memoryErrors: 0,
    after: Array.isArray(pending?.kinds) ? pending.kinds : [],
    ...(typeof pending?.why === "string" && pending.why !== "" ? { why: pending.why } : {})
  });
}
// [local-patch 2026-12-13 P153 - issue #2 B10] 待验卡原来只按工作区存 {t,kinds,tool}，
// 下一轮谁先收尾谁就替它结账，而且只数「发出过几次记忆调用」——调用失败也算写过了。
// 现在卡上带 session/turn/plan：同一窗口的那一轮按「成功 / 写失败 / 一个字没写」分，
// 别的窗口的卡不替它结账（留着给它的主人），过期就说过期，不冒充「无需写」。
function settleReflect(workspace, dir, info = {}, now = Date.now()) {
  const session = typeof info?.session === "string" ? info.session : "";
  let pending = readReflectPending(workspace, dir, session);
  if (pending === void 0 && session !== "") pending = readReflectPending(workspace, dir);
  const noNeed = info?.noNeed === true;
  if (!pending) return void 0;
  const writes = Math.max(0, Number(info?.writes ?? 0) || 0);
  const writesOk = Math.max(0, Number(info?.writesOk ?? writes) || 0);
  const writesFailed = Math.max(0, Number(info?.writesFailed ?? 0) || 0);
  if (now - pending.t > INCIDENT_WINDOW_MS) {
    clearReflectPending(workspace, dir, pending.session);
    return { ok: void 0, expired: true, kinds: pending.kinds, ageMs: now - pending.t };
  }
  if (pending.session !== "" && pending.session !== session) {
    return { ok: void 0, foreign: true, kinds: pending.kinds, session: pending.session };
  }
  const requireLesson = pending.requireLesson === true || info?.requireLesson === true;
  const lessonWritesOk = Math.max(0, Number(info?.lessonWritesOk ?? 0) || 0);
  clearReflectPending(workspace, dir, pending.session);
  if (writesOk === 0 && noNeed && !requireLesson) return { ok: true, na: true, why: "no-need", kinds: pending.kinds, writes, writesOk };
  if (writesOk > 0 && (!requireLesson || lessonWritesOk > 0)) return { ok: true, partial: writesFailed > 0, kinds: pending.kinds, writes, writesOk, writesFailed, lessonWritesOk };
  const why = requireLesson && (writesOk > 0 || noNeed) ? "lesson-missing" : writesFailed > 0 ? "writes-failed" : writes > 0 ? "writes-unknown" : "no-write";
  recordUnfixed(workspace, dir, { ...pending, why }, now);
  return { ok: false, kinds: pending.kinds, tool: pending.tool, writes, writesOk, writesFailed, lessonWritesOk, why, ...(requireLesson ? { requireLesson: true } : {}) };
}
// [local-patch 2026-12-13 P162] 反思预算：原来只摘最后 3,000 字，长轮次（改十几个文件、跑几支探针）
// 只剩结尾几句。主人明确要求「反思上给足预算」，抬到 12,000 字——一次反思的输入仍远小于一次全量回归。
const REFLECT_EXCERPT_CAP = 12000;
// [local-patch 2026-12-13 P156 - issue #2 B10] 反思轮明确回「无需记忆」不是「没跟进」。
function reflectSaysNoNeed(replyText) {
  const raw = String(replyText ?? "").trim();
  if (raw === "") return false;
  return /^(无需记忆|無需記憶|no memory needed|nothing to remember)[。.!！\s]*$/im.test(raw);
}
function reflectLabel(key, fallback) {
  try {
    return keyedValue("labels", key);
  } catch {
    try {
      const text = readFileSync2(join2(PROMPTS_DIR, getPromptLang(), "labels.md"), "utf8");
      const value = parseKeyValueText(text).get(key);
      if (value !== void 0) return value;
    } catch {
      // 覆盖目录里的 labels.md 可能比内置版本旧，读不到就用内置同语言文件。
    }
    return fallback;
  }
}
function composeReflectText(prompt, turnText, extra = []) {
  const body = typeof prompt === "string" && prompt.trim().length > 0 ? prompt.trim() : reflectLabel("reflect.emptyPrompt", "记忆反思任务（提示词文件为空，按下面的最近一轮摘录完成本次反思；没有重要信息直接回复「无需记忆」。）");
  const raw = typeof turnText === "string" ? turnText.trim() : "";
  const excerpt = raw.length > 0 ? `${reflectLabel("reflect.excerptHead", "【最近一轮摘录】")}
${raw.length > REFLECT_EXCERPT_CAP ? `…${raw.slice(-REFLECT_EXCERPT_CAP)}` : raw}` : reflectLabel("reflect.noExcerpt", "（本轮没有可摘录的对话文本；若上下文也看不到，直接回复「无需记忆」，不要声称消息为空。）");
  return [ `${REFLECT_MARKER} ${body}`, excerpt, ...extra.filter((line) => typeof line === "string" && line.trim().length > 0) ].join("\n\n");
}
function buildReflectMessage(workspace, turnText, dir = ".dsh-meow", incident, repeat, runbookInfo) {
  const db = getDb(workspace, dir);
  const prompt = resolveSlotText("reflect", { projectList: projectNamesText(db.listProjectNames()) });
  return createUserMessage2({
    content: [{ type: "text", text: composeReflectText(prompt, turnText, [...incidentLines(incident, repeat), ...successRunbookLines(runbookInfo)]) }],
    source: PLUGIN_SOURCE
  });
}
function projectNamesText(projectNames) {
  return projectNames.length > 0 ? projectNames.join(" / ") : keyedValue("labels", "reflect.noProjects");
}

// src/auth-gate.ts
function connectionAuthOf(ctx) {
  let connection;
  try {
    connection = ctx.connection;
  } catch {
    connection = void 0;
  }
  if ((connection === void 0 || connection.requestRejection === void 0) && typeof ctx.get === "function") {
    try {
      connection = ctx.get("connection");
    } catch {
      connection = void 0;
    }
  }
  return connection;
}
function fenceHeader(headers, name2) {
  if (headers === void 0 || headers === null || typeof headers !== "object") return void 0;
  const h = headers;
  const getter = h.get;
  if (typeof getter === "function") {
    try {
      const v = h.get(name2);
      if (typeof v === "string") return v;
    } catch {
    }
  }
  const value = h[name2];
  if (typeof value === "string") return value;
  const lower = h[name2.toLowerCase()];
  return typeof lower === "string" ? lower : void 0;
}
function parseAuthority(authority) {
  try {
    const url = new URL(`http://${authority}`);
    return { hostname: url.hostname, host: url.host, port: url.port };
  } catch {
    return void 0;
  }
}
function isLoopbackHostname(hostname) {
  if (hostname === "localhost" || hostname === "[::1]") return true;
  const parts = hostname.split(".");
  return parts.length === 4 && parts[0] === "127" && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}
function canonicalAuthority(entry, entryUrl) {
  const port = entryUrl.port !== "" ? entryUrl.port : new URL(`https://${entry}`).port;
  return port === "" ? entryUrl.hostname : `${entryUrl.hostname}:${port}`;
}
function isTrustedAuthority(hostUrl, trustedHosts) {
  return trustedHosts.some((entry) => {
    const entryUrl = parseAuthority(entry);
    if (entryUrl === void 0) return false;
    return canonicalAuthority(entry, entryUrl) === entryUrl.hostname ? entryUrl.hostname === hostUrl.hostname : entryUrl.host === hostUrl.host;
  });
}
function legacyHostFence(req, trustedHosts) {
  const host = fenceHeader(req?.headers, "host");
  if (host === void 0) return false;
  const hostUrl = parseAuthority(host);
  if (hostUrl === void 0) return false;
  if (!isLoopbackHostname(hostUrl.hostname) && !isTrustedAuthority(hostUrl, trustedHosts)) return false;
  if (fenceHeader(req?.headers, "sec-fetch-site") === "cross-site") return false;
  const origin = fenceHeader(req?.headers, "origin");
  if (origin === void 0) return true;
  try {
    return new URL(origin).host === hostUrl.host;
  } catch {
    return false;
  }
}
function authGate(connection, handler) {
  return (req, res) => {
    const reject = connection?.requestRejection;
    if (typeof reject === "function") {
      const rejection = reject.call(connection, req);
      if (rejection !== void 0) {
        res.writeHead(rejection, { "content-type": "text/plain; charset=utf-8" });
        res.end(rejection === 401 ? "unauthorized" : "forbidden");
        return;
      }
      handler(req, res);
      return;
    }
    if (connection !== void 0) {
      if (!legacyHostFence(req, connection.trustedHosts ?? [])) {
        res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
        res.end("forbidden");
        return;
      }
      handler(req, res);
      return;
    }
    res.writeHead(503, { "content-type": "text/plain; charset=utf-8" });
    res.end("meow-memory: authentication service unavailable");
  };
}
function authGateLazy(ctx, handler, opts = {}) {
  let degradedWarned = false;
  return (req, res) => {
    const connection = connectionAuthOf(ctx);
    if (connection === void 0) {
      if (!degradedWarned) {
        degradedWarned = true;
        opts.onDegraded?.();
      }
      if (!legacyHostFence(req, [])) {
        res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
        res.end("forbidden");
        return;
      }
      handler(req, res);
      return;
    }
    authGate(connection, handler)(req, res);
  };
}

// src/dream-signal.ts
import { existsSync as existsSync8 } from "node:fs";
function headerOf(s) {
  const h = s.header;
  if (h !== null && typeof h === "object") {
    return { id: typeof h.id === "string" ? h.id : "", cwd: typeof h.cwd === "string" && h.cwd.length > 0 ? h.cwd : void 0 };
  }
  return { id: typeof s.id === "string" ? s.id : "", cwd: typeof s.cwd === "string" && s.cwd.length > 0 ? s.cwd : void 0 };
}
function collectDreamStates(sessions, dir = ".dsh-meow") {
  const dreamed = [];
  const dreaming = [];
  // [macro-fusion 0.2.99] 正在整理的那一轮把规模也带出来（键=会话 id）。
  // 老调用方只读 dreamed/dreaming 两个数组，多出来的一列不影响它们。
  const plans = {};
  const opened = /* @__PURE__ */ new Set();
  for (const s of sessions) {
    const { cwd } = headerOf(s);
    if (typeof cwd !== "string" || cwd.length === 0 || opened.has(cwd)) continue;
    opened.add(cwd);
    if (!existsSync8(memoryDbPath(cwd, dir))) continue;
    try {
      const db = getDb(cwd, dir);
      for (const w of db.listWindows()) {
        const lease = db.getDreamLease(w.session_id);
        if (lease !== null && Date.now() - lease.progress_at <= DREAM_LEASE_MS) {
          dreaming.push(w.session_id);
          const rawPlan = db.getDreamMeta(`dreamdigest:${w.session_id}`);
          if (typeof rawPlan === "string" && rawPlan !== "") {
            try {
              plans[w.session_id] = JSON.parse(rawPlan);
            } catch {
            }
          }
        } else if (w.last_dream_time !== null && (w.last_event_time ?? 0) <= w.last_dream_time) {
          dreamed.push(w.session_id);
        }
      }
    } catch {
    }
  }
  return { dreamed, dreaming, plans };
}
// [macro-fusion 0.2.99] 面板要念「此刻正在整理的那一轮看到多少条」：账本是事后对账，
// 这里读的是活的 lease + dreamdigest meta。三态与 readDreamLedger 一样分开说——
// 「没工作区」「还没建库」「库读不开」都不是「现在没在整理」。
function readLiveDream(workspace, dir = ".dsh-meow", hidden = null) {
  const ws = String(workspace ?? "");
  if (ws === "") return { sessionIds: [], plans: {}, dbPath: "", missing: "no-workspace" };
  const path = memoryDbPath(ws, dir);
  if (!existsSync8(path)) return { sessionIds: [], plans: {}, dbPath: path, missing: "no-db" };
  // [local-patch 2026-12-20 P645] 租约和摘要不记“这条属于哪个可见范围”；收窄视角下不拿它报规模。
  const scopedHidden = hidden instanceof Set ? hidden.size > 0 : Array.isArray(hidden) && hidden.length > 0;
  if (scopedHidden) return { sessionIds: [], plans: {}, dbPath: path, scopedHidden: true, missing: "" };
  try {
    const db = getDb(ws, dir);
    const sessionIds = [];
    const plans = {};
    for (const w of db.listWindows()) {
      const lease = db.getDreamLease(w.session_id);
      if (lease === null || Date.now() - lease.progress_at > DREAM_LEASE_MS) continue;
      sessionIds.push(w.session_id);
      const rawPlan = db.getDreamMeta(`dreamdigest:${w.session_id}`);
      if (typeof rawPlan === "string" && rawPlan !== "") {
        try {
          plans[w.session_id] = JSON.parse(rawPlan);
        } catch {
        }
      }
    }
    return { sessionIds, plans, dbPath: path, missing: "" };
  } catch (e) {
    return { sessionIds: [], plans: {}, dbPath: path, missing: `read-failed: ${e?.message ?? e}` };
  }
}
var DreamStateBroadcast = class {
  clients = /* @__PURE__ */ new Set();
  /**
   * SSE 连接入口（路由 handler）：应答 200 text/event-stream 并挂起连接。
   * 连接关闭（客户端断开/服务端 res.end）时自动从集合移除。
   */
  handle(_req, res) {
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
      "x-accel-buffering": "no"
    });
    res.write(": connected\n\n");
    this.clients.add(res);
    const drop = () => {
      this.clients.delete(res);
    };
    res.on("close", drop);
  }
  /**
   * 广播一个状态变化事件：'dreamed'=整理完成加月亮、'dreaming'=dream 开始呼吸灯、
   * 'active'=有新活动去月亮、'skip'/'unskip'=用户切换跳过自动 dream 标记
   * （v0.16.0；dream-icon 端按未知状态幂等忽略，dream-skip 端据此同步本地集合）。
   */
  broadcast(sessionId, state, detail) {
    this.write(sessionId, state, detail);
  }
  /**
   * 广播一次门控变化（issue #38：state='scope' + field/value 明细）。
   * dream 档变化时 host 会同时广播旧 'skip'/'unskip'（dream-icon 旧通道兼容），
   * inject/write 档只有 scope 事件——面板与行图标的新变体消费它。
   */
  broadcastScope(sessionId, field, value) {
    this.write(sessionId, "scope", { field, value });
  }
  write(sessionId, state, detail) {
    const data = JSON.stringify(detail === void 0 ? { sessionId, state } : { sessionId, state, ...detail });
    for (const res of this.clients) {
      try {
        res.write(`event: dream
id: ${Date.now()}
data: ${data}

`);
      } catch {
        this.clients.delete(res);
      }
    }
  }
  /** 关闭全部连接（插件卸载时调用）。 */
  dispose() {
    for (const res of this.clients) {
      try {
        res.end();
      } catch {
      }
    }
    this.clients.clear();
  }
};

// src/index.ts
var WELCOME_GUIDE_SEEN_ID = "__welcomeGuide__";
var FIRST_CREATE_NOTICE_SEEN_ID = "__firstCreateNotice__";
var name = "meow-memory";
var inject = ["tools"];
var META_SECTION_NAME2 = "__meta__";
function encodeMetaSection(meta) {
  return { name: META_SECTION_NAME2, text: JSON.stringify(meta) };
}
function createMemorySnapshotMessage(text, meta) {
  return createUserMessage3({
    content: [{ type: "text", text }],
    source: {
      ...PLUGIN_SOURCE,
      form: "snapshot",
      sections: [encodeMetaSection(meta), { name: "\u957F\u671F\u8BB0\u5FC6", text }]
    }
  });
}
function createMemoryNoticeMessage(text) {
  return createUserMessage3({
    content: [{ type: "text", text }],
    source: {
      ...PLUGIN_SOURCE,
      form: "notice",
      summary: boundContextSummary(text.replace(/\s+/g, " ").trim())
    }
  });
}
function getMemoryGuide() {
  return resolveSlotText("system-guide");
}
var applyCount = 0;
var evtCount = 0;
var perfBoot = Date.now();
var lastPerfLog = Date.now();
function perf(msg) {
  try {
    const file = join9(activeHomeDir(), "perf.log");
    mkdirSync6(dirname6(file), { recursive: true });
    appendFileSync2(file, `[${(/* @__PURE__ */ new Date()).toISOString()}] ${msg}
`);
  } catch {
  }
}
function perfEvent() {
  evtCount++;
  const now = Date.now();
  if (now - lastPerfLog >= 5e3) {
    const elapsed = (now - perfBoot) / 1e3;
    perf(`evt total=${evtCount} elapsed=${elapsed.toFixed(1)}s rate=${(evtCount / Math.max(elapsed, 1e-3)).toFixed(1)}/s`);
    lastPerfLog = now;
  }
}
var LOG_RETENTION_MS = 48 * 60 * 60 * 1e3;
var PERF_LOG_ROTATE_BYTES = 5 * 1024 * 1024;
var HOME_LOGS = ["perf.log", "perf.log.old", "settings-register-error.log", "apply-error.log"];
function sweepHomeLogs(dir = activeHomeDir(), now = Date.now()) {
  const swept = [];
  const cutoff = now - LOG_RETENTION_MS;
  for (const name2 of HOME_LOGS) {
    if (!name2.endsWith(".log")) continue;
    try {
      const file = join9(dir, name2);
      if (statSync3(file).mtimeMs < cutoff) {
        unlinkSync(file);
        swept.push(name2);
      }
    } catch {
    }
  }
  let rotated = false;
  try {
    const cur = join9(dir, "perf.log");
    if (statSync3(cur).size > PERF_LOG_ROTATE_BYTES) {
      renameSync6(cur, join9(dir, "perf.log.old"));
      rotated = true;
    }
  } catch {
  }
  return { swept, rotated };
}
function homeDirPresetsDefault() {
  try {
    return homeDirPresets();
  } catch {
    return {};
  }
}
var config = z.object({
  /** 总开关：false 时注入、反思、工具全部停用。 */
  enabled: z.boolean().default(true),
  /** 记忆目录（相对工作区）。 */
  projectDir: z.string().default(".dsh-meow"),
  /** 全局目录（实例级数据家：日志/window-index/prompts 覆盖层/migrate 状态）。
   *  'default'=平台用户主目录 | 'dsh-storage'=<DSH home>/storages/meow-memory |
   *  'plugin-root'=<插件根>/storage | 绝对路径=自定义。''/缺省=默认。
   *  变更即自动迁移旧目录内容（同盘移动/跨盘复制，旧目录绝不自动删）。 */
  homeDir: z.string().required(false),
  /** homeDirPresets（只读 meta，非配置）：三个全局目录预设的实际落点，设置页
   *  radio 旁显示。0.1.7 的 base 视图 = 宿主 resolveConfig(inherited) 后按 schema
   *  键投影——不在 schema 声明的键宿主永远剥掉，cordis.patch.yml 通道也走不通
   * （patch config 会撞设置写入的全等比对死锁，2026-09-25 实证），所以只能住进
   *  schema 默认值，由官方深填机带进 base/value 两视图。默认值在 schema 构建时
   *  取一次：预设落点因机器/安装位置而异、进程内不变（热切换只改 active，不改
   *  预设定义）。不进 CONFIG_DEFAULTS——「恢复默认」绝不能把它当字段写进 user 层；
   *  它也不是设置页 FieldSpec，页面与 resolveConfig 都不读它。 */
  homeDirPresets: z.dict(z.string()).default(homeDirPresetsDefault()),
  /** 关键词命中条数上限（fact/lesson/rules/topic 短条目，每条用户消息命中注入）。 */
  hitTopK: z.number().min(0).max(10).default(2),
  /** 每次长期记忆注入的总字符上限。0（默认）= 不限，逐位等同旧行为。
   *  设了以后只压正文：超长条目按「首句 + 与这一轮最相关的句子」保留，条目头
   *  （[项目 : level] [id] 时间）一条不丢，模型仍可 memory_read(id) 取全文。
   *  压缩会在尾巴上自述压了几条、砍了几条——不许静默变短。 */
  injectMaxChars: z.number().min(0).default(0),
  /** [macro-fusion 0.6.40] 命中闸门：命中分数低于此值就不注入（0 = 关）。
   *  0.45 是实测线：真库 824 条自命中 p1=2.05，0.45 保住 99.9% 的真命中；
   *  纯操作问句（跑一下测试 / 继续 / 帮我看看这个文件）最高 0.42，全被挡掉。
   *  只拦注入不拦检索——被挡的条目照样能 memory_search 到。
   *  想看清省了什么：闸门挡了几条写在 dream-debug.log 的 hit-chain 行的 gated=。 */
  injectFloor: z.number().min(0).default(INJECT_FLOOR_DEF),
  /** [macro-fusion 0.6.60] 问句把 injectFloor 乘以这个比例（0–1，1 = 关，逐位回到 0.6.59）。
   *  病根不在分数，在语气：同一个 0.35 对祈使句正好、对问句偏高。真库实测（888 条 active）——
   *  问句「git push 在 pwsh 里卡住怎么办」0.273、「记忆分层 fact lesson topic 怎么选」0.289、
   *  「备份目录放哪里，怎么还原」0.260，全被 0.35 挡在门外；而同样分数的祈使句「提交并推送」
   *  0.285 挡掉是对的。分数分不开两类，疑问框架分得开，所以按语气分档：
   *  「怎么/为什么/哪里/如何…」剥得出框架词的按 0.35×0.6≈0.21 判，其余照旧 0.35。
   *  读数（bench30/bench28，默认其余配置）：操作型 0/16 注入（0.6.59 有 1/16 灌 236 字），
   *  记忆型 7/10 → 10/10，5,269 字。设 1 = 关掉这条分档。 */
  injectQuestionFloor: z.number().min(0).max(1).default(INJECT_QUESTION_FLOOR_RATIO),
  /** [macro-fusion 0.6.41] 单条正文上限：一次注入里「任何一条记忆自己」最多占多少字（0 = 不限）。
   *  与 injectMaxChars 两层账：那个管整次注入的总字数，这个管单条体积——长条目（topic /
   *  project 全景动辄 600–2,500 字）不再整条灌进来，而是压成「首句 + 相关句 + 硬信息句」，
   *  条目头一条不丢、正文后紧跟一行 memory_read(id) 指路，全文随时可回取。
   *  默认 240：等于 INJECT_BODY_CAP，也就是「一条像样的正文」这个既有尺度；真库正文 p50=248，
   *  所以只动最长的大约一半条目，短条目逐字不动。
   *  设 0 = 整条给（逐位回到 0.6.40）；与 injectMaxChars 同时生效时单条取两者较小者。 */
  injectBodyMax: z.number().min(0).default(INJECT_BODY_MAX_DEF),
  // 注入层的两道上限（0.9.3 · D10）。0 = 关，等于回滚到「只管字数不管行数」的老行为。
  // 默认 200 行 / 25,600 字节：行数照 Claude Code 的 MEMORY.md 200 行口径，字节给到 25 KB。
  injectIndexLineCap: z.number().min(0).default(INJECT_INDEX_LINE_CAP_DEF),
  injectIndexByteCap: z.number().min(0).default(INJECT_INDEX_BYTE_CAP_DEF),
  /** [macro-fusion 0.6.44] 会话累计预算：一整个会话里命中注入一共允许多少字（0 = 不限，默认）。
   *  与 injectMaxChars 是两层账——那个管「一次注入多大」，这个管「一次会话一共花多少」。
   *  到顶之后不再注入（模型仍可 memory_search）。用户拍板的方向：
   *  「每次长期记忆注入要有限制，默认可以是没有限制」——默认 0 就是没限制，
   *  想省的人自己给个值（如 4000 = 大约十几轮的命中注入）。 */
  injectSessionBudget: z.number().min(0).default(0),
  /** [macro-gain 0.58.0] 长度惩罚（0–0.1，默认 0 = 关）。超过 injectBodyMax 的每字罚 2e-4，单条最多罚 0.1。
   *  只重排名次，不删条目、不改 h.score；量级小于真相关的分数差，所以只在两条几乎同分时才换位。
   *  设 0 = 逐位回到 0.57.x。 */
  injectLengthPenalty: z.number().min(0).max(0.1).default(0),
  /** [macro-gain 0.58.0] lesson 三段式（默认关）。lesson 是七层里最长的一层，
   *  而注入给每条的预算只有 injectBodyMax（默认 240）字：squeezeBody 只能从头截，
   *  常常先截掉最该复用的「坑」。开这个开关后，正文里带 `## 何时用` / `## 步骤` / `## 坑`
   *  三个二级标题的 lesson 会被重排成「何时用：…；步骤：①…②…；坑：…」，预算不够时
   *  按 坑 → 步骤 → 何时用 的顺序丢段。没有这三个标题的老 lesson 原样走 squeezeBody，
   *  一条都不迁移、一个字都不改；关掉逐字回到 0.57.x。 */
  lessonSection: z.boolean().default(false),
  /** [macro-gain 0.58.0] 三段式正文上限（字）：只影响重排后的那份正文，不放大整批预算。
   *  与 injectBodyMax 同时生效时取较小者；非数字回默认 240，小于 16 的按 16（再小连段名都放不下）。 */
  lessonSectionMax: z.number().min(16).default(LESSON_SECTION_MAX_DEF),
  /** [macro-fusion 0.6.44] 同话题延续判定（0–1，1 = 关；默认 0.25）。
   *  上一轮的问句与本轮词面 Jaccard 到这个程度，就认为「还在说同一件事」，
   *  只注入分数 ≥ 上一轮最高分 × 1.3 的条目（真新信息），其余不重复灌。
   *  0.25 是实测线：中文二元组下的 10 组真实追问落在 0.09–0.60，0.25 召回 7/10；
   *  不同话题的 10 组全是 0.000，所以这个阈值不误伤。
   *  设 1 = 关（逐位回到 0.6.43）。 */
  injectRepeatSim: z.number().min(0).max(1).default(INJECT_REPEAT_SIM_DEF),
  /** [macro-fusion 0.6.73] 陪跑线（0–1，0 = 关；默认 0.2）。
   *  每轮固定要 hitTopK 条，可第一名把这句问句解释掉之后，第二名常常只沾了一个泛词：
   *  它过了 floor、分数看着也不低，灌进去却是纯噪声，那 200–400 字还每轮重新计费。
   *  实测 14 句问句 × 12 条带关键词的条目（k=3 取前两名）：两候选的轮次要嘛 top2/top1 = 0.04 / 0.08
   *  （第二名仅沾一个问句词），要嘛 0.71（两条都真相关）——0.04–0.08 与 0.71 之间是空的，0.2 落在空带里。
   *  第一名永远保留；被砍的条目不算「已注入」，下一轮它成了第一名照常进来。设 0 = 关（逐位回到 0.6.72）。 */
  injectMarginRatio: z.number().min(0).max(1).default(INJECT_MARGIN_RATIO_DEF),
  /** [macro-fusion 0.6.49] 会话内「给过的条目」隔多少轮可以重新进候选（0 = 永不；默认 12）。
   *  旧行为是本会话注入过的条目**永久**拉黑，长会话里话题绕回来时最贴问的那条也进不来。
   *  标定（45 问连跑、k=2、bodyMax 240）：永久拉黑 78 条 / 22,247 字 / 5 轮空、2 轮只给 1 条；
   *  窗口 12 轮 → 84 条 / 22,989 字（+3.3%）/ 3 轮空、只给 1 条 0 轮。 */
  injectReinjectTurns: z.number().min(0).default(INJECT_REINJECT_TURNS_DEF),
  /** [macro-fusion 0.6.74] 压缩后重放模式。
   *  lean（默认）= 当前项目完整展开，其余查过的项目只给「项目名 · 条数 · 最近标题」目录；
   *  full = 逐位回到旧行为，把 readProjectQueried 里的每个项目都整段重灌。
   *  目录不是丢失：要用别的项目时照旧 memory_project 取全景。 */
  reinjectMode: z.union(["lean", "full"]).default("lean"),
  injectMode: z.union(["legacy", "compiler"]).default("legacy"),
  /** 导引标题截断长度。 */
  titleMax: z.number().min(10).max(200).default(40),
  /** 是否在 ReAct 任务结束后自动注入反思。 */
  reflect: z.boolean().default(true),
  /** 单任务内连续工具 step 达到该值才在结束时触发反思（用户拍板：react ≥7 轮）。 */
  reflectTurns: z.number().min(1).max(50).default(7),
  /** 首次打开库时自动迁移旧 PROJECT.md。 */
  autoMigrate: z.boolean().default(true),
  /** prompt 语言（prompts/<lang>/ 语言包目录名）：决定注入/反思/dream 文案、工具
   *  描述与 BM25 分词的语言。**首次使用建议显式配置**——记忆条目语言必须与 BM25
   *  关键词语言一致，否则检索匹配率崩（详见 README）。zh=内置默认；en 等社区语言包
   *  放 lib/prompts/（随包）或 homedir/.dsh-meow/prompts/（实例覆盖，可只覆盖部分槽位）。
   *  不设置（undefined）：运行时按 zh 跑，且插件生效后的第一条真实用户消息会注入
   *  「首次设置」引导任务（AI 判断用户语言并完成配置，每会话至多提醒一次）。 */
  promptLang: z.string().required(false),
  /** 空闲整理（dream）。 */
  dream: z.object({
    enabled: z.boolean().default(true),
    /** 窗口空闲多少分钟后允许 dream（用户拍板 2026-08-19：3 小时）。 */
    idleMinutes: z.number().min(1).default(180),
    /** 抑制时段（目标时区，"HH:MM" 起止）：这些时段内不触发 dream。 */
    suppressWindows: z.array(z.object({ start: z.string(), end: z.string() })).default([{ start: "09:00", end: "12:00" }, { start: "14:00", end: "18:00" }]),
    /** 每个抑制时段开始前追加的不触发分钟数（峰时前 15 分钟也不触发）。 */
    suppressLeadMinutes: z.number().min(0).max(120).default(15),
    checkMinutes: z.number().min(1).default(15),
    // 用户系统是美区时间（隐私设置），抑制时段按中国时区计算
    timeZone: z.string().default("Asia/Shanghai"),
    /** rules 防 churn（测评 2026-08-25）：updated_at 距今超该天数的稳定准则不进 dream 第 1 轮清单；0=不过滤。 */
    rulesReviewDays: z.number().min(0).default(DEFAULT_RULES_REVIEW_DAYS)
  }).default({}),
  /** 记忆停用工作区名单（#28）：cwd 精确匹配（路径归一：斜杠统一 + 去尾斜杠 + 大小写
   *  不敏感）。命中的工作区完全停用记忆（读/整理/写全拒，含手动 /dream）——一次性
   *  任务的工作区不污染记忆库。 */
  disabledWorkspaces: z.array(z.string()).default([]),
  /** 档位露出的独立回滚面（0.17.0 · W3，默认开）：管「说不说」不管「怎么排」。
   *  关掉后 `hits[].band`、头行的「· 强/中/弱」一并消失，排序逐位不变。 */
  bandExpose: z.boolean().default(true),
  // [macro-memory 0.19.0 · W5 F5] 命中词开关：关掉即退回 0.18.0 的回执形状（不出现 matched、不印那行）。
  hitWords: z.boolean().default(true),
  // [macro-memory 0.19.0 · W5 F4] 否定识别开关（默认开）：关掉即退回 0.18.0 的顺序与回执。
  negationBoost: z.boolean().default(true),
  contextExpand: z.boolean().default(true),
  contextWindow: z.number().min(0).max(5).default(4),
  /** 空手判定的行为开关（0.17.0 · W3，默认关）：开着才按绝对分线把拿不准的结果收掉；
   *  关着时 `verdictOf` 仍照算（只读测量），三句「不知道」照样说得清。 */
  emptyGuard: z.boolean().default(false),
  /** 记忆库自动备份（#37，默认关）：每次 dream 收尾把 memory.db 快照轮转到
   *  memory.db.bak（VACUUM INTO 一致性备份，mtime 判增量）。注册期消费，改动需重载。 */
  backup: z.object({
    enabled: z.boolean().default(false)
  }).default({}),
  /** 整理任务的模型（可选换模型）。反思/梦境永远在主窗口执行（steer）——配置了
   *  model 时仅在这两类轮的请求上经 agent/request waterfall 覆盖 provider/model，
   *  轮次结束自动换回主模型；不再提供"独立执行"开关（v0.24 移除）。 */
  delegate: z.object({
    /** 反思/梦境轮换用模型：留空 = 全程主模型；'provider/model'（dsh route 格式）
     *  指定 provider+model，'model' 只换 model（provider 继承主会话）。 */
    model: z.string().required(false)
  }).default({})
});
Object.assign(config.meta, { volatile: true });
var SETTINGS_NS = "meow-memory";
var TIME_OF_DAY_RE = /^\d{1,2}:\d{2}$/;
function validateConfigUserLayer(value) {
  if (value === void 0 || value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("\u914D\u7F6E\u5FC5\u987B\u662F\u5BF9\u8C61");
  }
  const v = value;
  const reqBool = (k) => {
    if (v[k] !== void 0 && typeof v[k] !== "boolean") throw new Error(`${k} \u5FC5\u987B\u662F\u5E03\u5C14`);
  };
  const reqStr = (k) => {
    if (v[k] !== void 0 && typeof v[k] !== "string") throw new Error(`${k} \u5FC5\u987B\u662F\u5B57\u7B26\u4E32`);
  };
  const reqNum = (k) => {
    if (v[k] === void 0) return;
    if (typeof v[k] !== "number" || !Number.isFinite(v[k])) throw new Error(`${k} \u5FC5\u987B\u662F\u6570\u5B57`);
  };
  reqBool("enabled");
  reqStr("projectDir");
  reqStr("homeDir");
  reqNum("hitTopK");
  reqNum("titleMax");
  reqNum("injectMaxChars");
  reqNum("injectFloor");
  reqNum("injectBodyMax");
  reqNum("injectIndexLineCap");
  reqNum("injectIndexByteCap");
  reqNum("injectSessionBudget");
  reqNum("injectRepeatSim");
  reqNum("injectMarginRatio");
  reqNum("injectReinjectTurns");
  if (v.reinjectMode !== void 0 && v.reinjectMode !== "lean" && v.reinjectMode !== "full") {
    throw new Error("reinjectMode \u5FC5\u987B\u662F lean \u6216 full");
  }
  if (v.injectMode !== void 0 && v.injectMode !== "legacy" && v.injectMode !== "compiler") {
    throw new Error("injectMode \u5FC5\u987B\u662F legacy \u6216 compiler");
  }
  reqNum("injectQuestionFloor");
  reqBool("reflect");
  reqNum("reflectTurns");
  reqBool("autoMigrate");
  reqStr("promptLang");
  const d = v.dream;
  if (d !== void 0) {
    if (d === null || typeof d !== "object" || Array.isArray(d)) throw new Error("dream \u5FC5\u987B\u662F\u5BF9\u8C61");
    const dd = d;
    if (dd.enabled !== void 0 && typeof dd.enabled !== "boolean") throw new Error("dream.enabled \u5FC5\u987B\u662F\u5E03\u5C14");
    reqNum("dream.idleMinutes");
    if (dd.idleMinutes !== void 0 && (typeof dd.idleMinutes !== "number" || !Number.isFinite(dd.idleMinutes))) throw new Error("dream.idleMinutes \u5FC5\u987B\u662F\u6570\u5B57");
    for (const k of ["suppressLeadMinutes", "checkMinutes", "rulesReviewDays"]) {
      if (dd[k] !== void 0 && (typeof dd[k] !== "number" || !Number.isFinite(dd[k]))) throw new Error(`dream.${k} \u5FC5\u987B\u662F\u6570\u5B57`);
    }
    if (dd.timeZone !== void 0 && typeof dd.timeZone !== "string") throw new Error("dream.timeZone \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
    if (dd.suppressWindows !== void 0) {
      if (!Array.isArray(dd.suppressWindows)) throw new Error("dream.suppressWindows \u5FC5\u987B\u662F\u6570\u7EC4");
      for (const w of dd.suppressWindows) {
        const win = w;
        if (typeof win !== "object" || win === null || typeof win.start !== "string" || typeof win.end !== "string" || !TIME_OF_DAY_RE.test(win.start) || !TIME_OF_DAY_RE.test(win.end)) {
          throw new Error('dream.suppressWindows \u6BCF\u9879\u5FC5\u987B\u662F { start: "HH:MM", end: "HH:MM" }');
        }
      }
    }
  }
  const dg = v.delegate;
  if (dg !== void 0) {
    if (dg === null || typeof dg !== "object" || Array.isArray(dg)) throw new Error("delegate \u5FC5\u987B\u662F\u5BF9\u8C61");
    const ddg = dg;
    if (ddg.model !== void 0 && typeof ddg.model !== "string") throw new Error("delegate.model \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
    if (ddg.effort !== void 0 && typeof ddg.effort !== "string") throw new Error("delegate.effort \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
  }
  if (v.projectDir !== void 0) {
    if (v.projectDir === null || typeof v.projectDir !== "string") throw new Error("projectDir \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
    if (/^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(v.projectDir.trim())) {
      throw new Error("projectDir \u5FC5\u987B\u662F\u76F8\u5BF9\u5DE5\u4F5C\u533A\u7684\u8DEF\u5F84\uFF08\u5982 .dsh-meow\uFF09\u2014\u2014\u8BB0\u5FC6\u5E93\u6309\u5DE5\u4F5C\u533A\u9694\u79BB\u662F\u8BBE\u8BA1\u5185\u884C\u4E3A\uFF0C\u8DE8\u5DE5\u4F5C\u533A\u5171\u4EAB\u8BB0\u5FC6\u6682\u65E0\u652F\u6301");
    }
  }
  if (v.disabledWorkspaces !== void 0) {
    if (!Array.isArray(v.disabledWorkspaces)) throw new Error("disabledWorkspaces \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6570\u7EC4");
    for (const p of v.disabledWorkspaces) {
      if (typeof p !== "string" || p.trim().length === 0) throw new Error("disabledWorkspaces \u6BCF\u9879\u5FC5\u987B\u662F\u975E\u7A7A\u5B57\u7B26\u4E32");
    }
  }
  if (v.backup !== void 0) {
    if (v.backup === null || typeof v.backup !== "object" || Array.isArray(v.backup)) throw new Error("backup \u5FC5\u987B\u662F\u5BF9\u8C61");
    const bkv = v.backup;
    if (bkv.enabled !== void 0 && typeof bkv.enabled !== "boolean") throw new Error("backup.enabled \u5FC5\u987B\u662F\u5E03\u5C14\u503C");
  }
}
function readConfigRoot(value) {
  const ref = value;
  return ref !== null && typeof ref === "object" && typeof ref.get === "function" ? ref.get() : value;
}
function mergeConfigLayer(patch, user) {
  patch = readConfigRoot(patch);
  user = readConfigRoot(user);
  if (user === void 0 || user === null || typeof user !== "object") return patch;
  const base = typeof patch === "object" && patch !== null ? { ...patch } : {};
  for (const [key, value] of Object.entries(user)) {
    if (key === "dream" || key === "delegate") {
      const pv = base[key] ?? {};
      const uv = typeof value === "object" && value !== null ? value : {};
      base[key] = { ...pv, ...uv };
    } else {
      base[key] = value;
    }
  }
  return base;
}
function resolveConfig(config2) {
  const c = config2 ?? {};
  const d = c.dream ?? {};
  const dg = c.delegate ?? {};
  const bk = c.backup ?? {};
  return {
    enabled: c.enabled ?? true,
    projectDir: c.projectDir ?? ".dsh-meow",
    homeDir: typeof c.homeDir === "string" ? c.homeDir : void 0,
    hitTopK: c.hitTopK ?? 2,
    titleMax: c.titleMax ?? 40,
    injectMaxChars: Number.isFinite(c.injectMaxChars) ? Math.max(0, Math.floor(c.injectMaxChars)) : 0,
    // [macro-fusion 0.6.40] 闸门是小数线，不能取整。写坏分两种待遇，都在文档里写明：
    // 非数字（字符串 / NaN / null）→ 回默认 0.45（「配置读坏了」不许变成「闸门悄悄关了」）；
    // 数字但为负 → 夹到 0 = 显式关闸（负数在语义上只能是「不要闸门」，没别的意思）。
    injectFloor: Number.isFinite(c.injectFloor) ? Math.max(0, c.injectFloor) : INJECT_FLOOR_DEF,
    // [macro-fusion 0.6.41] 单条正文上限是整数字数，取整后夹到非负：
    // 非数字 → 回默认 240（配置读坏了不许变成「整条灌进来」）；负数 → 夹成 0 = 不限。
    injectBodyMax: Number.isFinite(c.injectBodyMax) ? Math.max(0, Math.floor(c.injectBodyMax)) : INJECT_BODY_MAX_DEF,
    // [macro-gain 0.58.0] 三段式两个键：开关只认真正的 true（配置读坏了不许悄悄打开——
    // 打开会改变注入正文的写法，宁可回退到老行为）；上限非数字回默认 240，取整夹到 ≥1。
    injectLengthPenalty: Number.isFinite(c.injectLengthPenalty) ? Math.min(0.1, Math.max(0, c.injectLengthPenalty)) : 0,
    lessonSection: c.lessonSection === true,
    lessonSectionMax: Number.isFinite(c.lessonSectionMax) ? Math.max(16, Math.floor(c.lessonSectionMax)) : LESSON_SECTION_MAX_DEF,
  injectIndexLineCap: Number.isFinite(c.injectIndexLineCap) ? Math.max(0, Math.floor(c.injectIndexLineCap)) : INJECT_INDEX_LINE_CAP_DEF,
  injectIndexByteCap: Number.isFinite(c.injectIndexByteCap) ? Math.max(0, Math.floor(c.injectIndexByteCap)) : INJECT_INDEX_BYTE_CAP_DEF,
    // [macro-fusion 0.6.44] 两层新账。坏值待遇与 injectBodyMax 一致：非数字回默认，
    // 负数夹成 0（会话预算 0 = 不限）。injectRepeatSim 是 0–1 的比例，夹到 [0,1]，
    // 大于 1 视为关（buildHitInjection 里 `sim <= 1` 才启用）。
    injectSessionBudget: Number.isFinite(c.injectSessionBudget) ? Math.max(0, Math.floor(c.injectSessionBudget)) : 0,
    injectRepeatSim: Number.isFinite(c.injectRepeatSim) ? Math.min(1, Math.max(0, c.injectRepeatSim)) : INJECT_REPEAT_SIM_DEF,
    // [macro-fusion 0.6.73] 陪跑线同样是 0–1 的比例：非数字回默认 0.2（配置读坏了不许变成
    // 「第二名一律不要」，也不许变成「闸门悄悄关了」），数字夹到 [0,1]，0 = 显式关。
    injectMarginRatio: Number.isFinite(c.injectMarginRatio) ? Math.min(1, Math.max(0, c.injectMarginRatio)) : INJECT_MARGIN_RATIO_DEF,
    // [macro-fusion 0.6.49] 重放窗口是整数轮数：非数字回默认 12（配置读坏了不许变成「永久拉黑」），
    // 数字取整夹到非负，0 = 显式回到「永不重放」。
    injectReinjectTurns: Number.isFinite(c.injectReinjectTurns) ? Math.max(0, Math.floor(c.injectReinjectTurns)) : INJECT_REINJECT_TURNS_DEF,
    // [macro-fusion 0.6.74] 重放模式只有两档：读坏了/旧配置缺省一律回 lean（省 token 的默认），
    // 只有显式写 full 才回旧的全量重灌。
    reinjectMode: c.reinjectMode === "full" ? "full" : "lean",
    injectMode: c.injectMode === "compiler" ? "compiler" : "legacy",
    // [macro-fusion 0.6.60] 问句分档是 0–1 的比例：非数字回默认 0.6（配置读坏了不许变成「问句不设防」，
    // 也不许变成「问句全挡」），数字夹到 [0,1]，1 = 关（问句与祈使句同一个 floor）。
    injectQuestionFloor: Number.isFinite(c.injectQuestionFloor) ? Math.min(1, Math.max(0, c.injectQuestionFloor)) : INJECT_QUESTION_FLOOR_RATIO,
    reflect: c.reflect ?? true,
    reflectTurns: c.reflectTurns ?? 7,
    autoMigrate: c.autoMigrate ?? true,
    promptLang: typeof c.promptLang === "string" && c.promptLang.trim() ? c.promptLang.trim() : void 0,
    dream: {
      enabled: d.enabled ?? true,
      idleMinutes: d.idleMinutes ?? 180,
      suppressWindows: d.suppressWindows ?? [{ start: "09:00", end: "12:00" }, { start: "14:00", end: "18:00" }],
      suppressLeadMinutes: d.suppressLeadMinutes ?? 15,
      checkMinutes: d.checkMinutes ?? 15,
      timeZone: d.timeZone ?? "Asia/Shanghai",
      rulesReviewDays: d.rulesReviewDays ?? DEFAULT_RULES_REVIEW_DAYS
    },
    delegate: (() => {
      const effortRaw = typeof dg.effort === "string" ? dg.effort.trim() : "";
      return { modelSpec: parseModelSpec(dg.model), effort: effortRaw === "" ? void 0 : effortRaw };
    })(),
    disabledWorkspaces: Array.isArray(c.disabledWorkspaces) ? c.disabledWorkspaces.map((p) => String(p).trim()).filter((p) => p.length > 0) : [],
    // [macro-memory 0.17.0 · W3] 两个开关原样解析（**不进 `LIVE_CONFIG_KEYS`**：它们是部署形态，
    // 不是每轮都要热读的量；扫描一份长名单的成本也不值得为它多付）。
    //
    // 写坏的待遇分两种，与 `injectFloor` 同一套道理（见上面那段注释）：
    //  - 不是布尔（字符串 "false" / 0 / null）→ 回**默认值**，不许让「配置读坏了」变成「行为悄悄变了」；
    //  - 是布尔 → 照它。
    // 特别注意 `bandExpose` 默认 `true`：`c.bandExpose ?? true` 会把 `false` 正确保留，
    // 但 `c.bandExpose === false ? false : true` 与它等价——这里只挡非布尔的脏值。
    bandExpose: typeof c.bandExpose === "boolean" ? c.bandExpose : true,
    emptyGuard: typeof c.emptyGuard === "boolean" ? c.emptyGuard : false,
    // [macro-memory 0.19.0 · W5 F4] 命中词 / 否定识别两个开关，原样透传布尔（其余脏值回默认 true）。
    //
    // 这里必须**显式列出来**，不是文风问题：`applyLiveConfig` 只给 `LIVE_CONFIG_KEYS` 里的键挂 live
    // getter，其余键读的就是这个函数返回的字面量。漏写一个键，`view?.()?.<key>` 拿到的永远是
    // undefined，而读侧写的是 `!== false`，于是**开关看着在、拧不动**。F5 的 `hitWords` 就是这么漏的
    // （探针只测了「默认开」，没测「关得掉」，所以绿着），F4 的关档探针把它一起照出来了。
    hitWords: typeof c.hitWords === "boolean" ? c.hitWords : true,
    negationBoost: typeof c.negationBoost === "boolean" ? c.negationBoost : true,
  contextExpand: typeof c.contextExpand === "boolean" ? c.contextExpand : true,
  contextWindow: Number.isFinite(c.contextWindow) ? c.contextWindow : 4,
    backup: {
      enabled: bk.enabled ?? false
    }
  };
}
function workspaceOfAgent(agent) {
  const cwd = agent?.session?.header?.cwd;
  return typeof cwd === "string" && cwd.length > 0 ? cwd : null;
}
function sessionIdOfAgent(agent) {
  const id = agent?.session?.header?.id;
  return typeof id === "string" && id.length > 0 ? id : "unknown";
}
function sessionEventsOf(session) {
  if (typeof session?.ownEvents === "function") {
    const evs2 = session.ownEvents();
    return Array.isArray(evs2) ? evs2 : [];
  }
  const evs = session?.events;
  return Array.isArray(evs) ? evs : [];
}
function wasDreamTurn(events) {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e?.type === "turn/start") break;
    if (e?.type === "user/message" && isMeowSource(e.data?.source)) {
      if ((e.data.content ?? []).some((b) => b.type === "text" && b.text?.includes(DREAM_MARKER))) return true;
    }
  }
  return false;
}
function isMemoryTaskTurn(events) {
  let startIdx = -1;
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i]?.type === "turn/start") {
      startIdx = i;
      break;
    }
  }
  if (startIdx < 0) return false;
  for (let i = startIdx; i < events.length; i++) {
    const e = events[i];
    if (e?.type !== "user/message") continue;
    if (e.data?.source?.kind === "user") continue;
    const text = (e.data?.content ?? []).filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text ?? "").join(" ");
    if (text.includes(REFLECT_MARKER) || text.includes(DREAM_MARKER)) return true;
  }
  return false;
}
function mainRouteOf(config2) {
  return { provider: config2.provider, model: config2.model, ...config2.reasoningEffort === void 0 ? {} : { reasoningEffort: String(config2.reasoningEffort) } };
}
function userSelectedAfterOverride(events, route) {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e?.type === "model/selection") return true;
    if (e?.type === "request/header") {
      const c = e.data?.header?.config;
      if (c?.provider !== route.provider || c?.model !== route.model) return false;
    }
  }
  return false;
}
function lastTurnEndReason(events) {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e?.type === "turn/start") break;
    if (e?.type === "turn/end" && typeof e.data?.reason?.kind === "string") return e.data.reason.kind;
  }
  return null;
}
async function apply(ctx, config2) {
  claimDbOwner();
  let dbOwnerReleased = false;
  const releaseDbOwnerOnce = () => {
    if (dbOwnerReleased) return;
    dbOwnerReleased = true;
    releaseDbOwner();
  };
  // 收库归这个监听器管：applyInner 的 dispose 只管工具/定时器，库要等最后一个实例退出才收。
  ctx.on("dispose", releaseDbOwnerOnce);
  try {
    return await applyInner(ctx, config2);
  } catch (e) {
    releaseDbOwnerOnce();
    try {
      const errFile = join9(activeHomeDir(), "apply-error.log");
      mkdirSync6(dirname6(errFile), { recursive: true });
      appendFileSync2(errFile, `[${(/* @__PURE__ */ new Date()).toISOString()}] ${e instanceof Error ? e.stack ?? e.message : String(e)}
`);
    } catch {
    }
    throw e;
  }
}
function installSettingsSectionCompat(settingsCtx, ownerCtx, ns, schema, entry, hooks) {
  const sctx = settingsCtx;
  const settings = sctx.settings;
  if (typeof settings.installSection === "function") {
    settings.installSection(ownerCtx, ns, schema, entry, hooks);
    return;
  }
  const register = settings.register;
  if (typeof register !== "function") {
    const proto = Object.getPrototypeOf(settings);
    if (proto !== null && typeof proto.describe === "function") return;
    ownerCtx.logger.warn("meow-memory: settings \u670D\u52A1\u65E0 installSection/register\uFF08\u975E 0.1.7+ \u5F62\u6001\uFF09\uFF0C\u8DF3\u8FC7\u8BBE\u7F6E\u533A\u6CE8\u518C\uFF08\u914D\u7F6E\u8D70 patch \u5C42\uFF09");
    return;
  }
  const scope = register.call(settings, ns, schema, {
    base: entry,
    ...hooks.validate === void 0 ? {} : { validate: hooks.validate }
  });
  hooks.setSource(() => scope.get());
  sctx.effect(() => () => {
    const state = ownerCtx.fiber?.state;
    if (state === 4 || state === 5) return;
    hooks.setSource(() => entry);
    hooks.onChange();
  });
  hooks.onChange();
  scope.watch(() => {
    const state = ownerCtx.fiber?.state;
    if (state === 4 || state === 5) return;
    hooks.onChange();
  });
}
var SETTINGS_SOURCE_WAIT_MS = 250;
// [macro-fusion 0.2.81] 设置链路诊断默认关。这段诊断（describe 快照 + write/edit 失败包一层）
// 是 0.2.18–0.2.20 排查「设置页写不进去」时加的，每调一次 describe 就往 storages 里追加几十行，
// 一天能长到 100 KB 以上，还挂原型方法。正式行为不该带这个：只有显式给
// DSH_MEMORY_SETTINGS_DIAG=1 时才写；日志有 256 KiB 上限，超了从尾巴重开。
var SETTINGS_DIAG_ON = process.env.DSH_MEMORY_SETTINGS_DIAG === "1";
var SETTINGS_DIAG_MAX_BYTES = 256 * 1024;
function settingsDiagPath() {
  return join9(activeHomeDir(), "settings-diag.log");
}
function settingsDiag(line) {
  if (!SETTINGS_DIAG_ON) return;
  try {
    const f = settingsDiagPath();
    mkdirSync6(dirname6(f), { recursive: true });
    const st = statSync3(f, { throwIfNoEntry: false });
    if (st !== void 0 && st.size > SETTINGS_DIAG_MAX_BYTES) writeFileSync5(f, "");
    appendFileSync2(f, `[${(/* @__PURE__ */ new Date()).toISOString()}] ${String(line)}
`);
  } catch {
  }
}
var LIVE_CONFIG_KEYS = ["hitTopK", "titleMax", "injectMaxChars", "injectFloor", "injectQuestionFloor", "injectBodyMax", "injectIndexLineCap", "injectIndexByteCap", "injectSessionBudget", "injectRepeatSim", "injectMarginRatio", "injectReinjectTurns", "reinjectMode", "injectMode", "reflect", "reflectTurns", "autoMigrate", "promptLang", "disabledWorkspaces"];
var LIVE_DREAM_KEYS = ["enabled", "idleMinutes", "suppressWindows", "suppressLeadMinutes", "checkMinutes", "timeZone", "rulesReviewDays"];
function workspaceDisabledMatch(list, ws) {
  const n = normalizeWorkspacePath(ws);
  return list.some((p) => normalizeWorkspacePath(p) === n);
}
function liveConfigReader(patch, getSource, minIntervalMs) {
  let lastSource;
  let lastPatch;
  let lastAt = Number.NEGATIVE_INFINITY;
  let cached;
  return () => {
    const now = Date.now();
    if (cached !== void 0 && now - lastAt < minIntervalMs) return cached;
    let source;
    try {
      source = readConfigRoot(getSource());
    } catch {
      source = void 0;
    }
    const currentPatch = readConfigRoot(patch);
    if (cached === void 0 || source !== lastSource || currentPatch !== lastPatch) {
      lastSource = source;
      lastPatch = currentPatch;
      cached = resolveConfig(mergeConfigLayer(currentPatch, source));
    }
    lastAt = now;
    return cached;
  };
}
function applyLiveConfig(resolved, readLiveConfig) {
  const defineLive = (obj, key, live) => {
    const fallback = obj[key];
    Object.defineProperty(obj, key, {
      configurable: true,
      enumerable: true,
      get: () => {
        const cur = live();
        return cur === obj ? fallback : cur[key];
      }
    });
  };
  for (const key of LIVE_CONFIG_KEYS) defineLive(resolved, key, readLiveConfig);
  const dreamView = {};
  for (const key of LIVE_DREAM_KEYS) defineLive(dreamView, key, () => readLiveConfig().dream);
  Object.defineProperty(resolved, "dream", { configurable: true, enumerable: true, get: () => dreamView });
  return resolved;
}
function logHomeDirSwitch(ctx, sw) {
  if (sw.mode === "copy") {
    ctx.logger.warn(`meow-memory: \u5168\u5C40\u76EE\u5F55\u5DF2\u5207\u6362\u4E3A ${sw.to}\uFF08\u81EA ${sw.from} \u590D\u5236 ${sw.files} \u9879\uFF09\u3002\u65E7\u76EE\u5F55\u4FDD\u7559\u672A\u5220\uFF0C\u786E\u8BA4\u65E0\u8BEF\u540E\u53EF\u624B\u52A8\u5220\u9664\uFF1B\u82E5\u591A\u4E2A dsh \u5B9E\u4F8B\u5171\u4EAB\u65E7\u76EE\u5F55\uFF0C\u8BF7\u540C\u6B65\u4FEE\u6539\u5176\u4ED6\u5B9E\u4F8B\u7684\u8BBE\u7F6E`);
  } else if (sw.migrated) {
    ctx.logger.info(`meow-memory: \u5168\u5C40\u76EE\u5F55\u5DF2\u5207\u6362\u4E3A ${sw.to}\uFF08\u81EA ${sw.from} \u79FB\u52A8 ${sw.files} \u9879\uFF09`);
  } else if (sw.changed) {
    ctx.logger.info(`meow-memory: \u5168\u5C40\u76EE\u5F55\u5207\u6362\u4E3A ${sw.to}\uFF08\u76EE\u6807\u5DF2\u6709\u5185\u5BB9\uFF0C\u76F4\u63A5\u542F\u7528\u672A\u8986\u76D6\uFF09`);
  } else if (sw.mode === "failed") {
    ctx.logger.warn(`meow-memory: \u5168\u5C40\u76EE\u5F55\u5207\u6362\u5931\u8D25\uFF08${sw.error}\uFF09\uFF0C\u7EE7\u7EED\u4F7F\u7528 ${sw.from}`);
  }
}
// 选目录的回执（与「搬数据」分开说）：装配期与设置变更都走这里，只有显式切换才搬。
function logHomeSelection(ctx, sel) {
  if (sel.mode === "failed") {
    ctx.logger.warn(`meow-memory: 全局目录选不到 ${sel.to}（${sel.error}），继续用 ${sel.from}`);
    return;
  }
  if (!sel.changed) return;
  const tail = sel.leftovers > 0
    ? `；旧目录 ${sel.from} 里还有 ${sel.leftovers} 项没有搬过来，要搬请显式切换（memory_home 的 target），选目录这一步不动数据`
    : "";
  ctx.logger.warn(`meow-memory: 全局目录已选为 ${sel.to}${tail}`);
}
function hotSwitchHomeDir(ctx, config2, get) {
  try {
    const merged = mergeConfigLayer(config2, get?.());
    const resolved = resolveConfig(merged);
    const target = resolveHomeDir(resolved.homeDir);
    if (target === activeHomeDir()) return;
    void Promise.resolve().then(() => {
      try {
        const sw = useHomeDir(target);
        logHomeSelection(ctx, sw);
        if (sw.changed) {
          loadWindowIndex(resolved.projectDir ?? ".dsh-meow");
          enableWorkspaceTrust();
          seedTrustedWorkspaces();
        }
      } catch {
      }
    });
  } catch {
  }
}
async function applyInner(ctx, config2) {
  const settingsBase = { ...mergeConfigLayer(CONFIG_DEFAULTS, config2), homeDirPresets: homeDirPresets() };
  let settingsGet;
  let markSourceReady;
  const sourceReady = new Promise((resolve2) => {
    markSourceReady = resolve2;
  });
  let sourceWaitArmed = false;
  let resolvedView;
  const refreshPromptLang = () => {
    if (resolvedView === void 0) return;
    setPromptLang(resolvedView.promptLang ?? "zh");
  };
  try {
    ctx.inject(["settings"], (settingsCtx) => {
      try {
        const svc2 = settingsCtx.settings;
        const proto = Object.getPrototypeOf(svc2);
        if (proto !== void 0 && typeof proto.write === "function" && proto.__writeProbe !== true) {
          proto.__writeProbe = true;
          const rawWrite = proto.write.bind(svc2);
          proto.write = (...args) => {
            const result = rawWrite(...args);
            if (result instanceof Promise) {
              return result.catch((e) => {
                try {
                  settingsDiag(`[${(/* @__PURE__ */ new Date()).toISOString()}] write(ns=${String(args[0])}) rejected: ${e instanceof Error ? `${e.message}
${e.stack ?? ""}` : String(e)}
`);
                } catch {
                }
                throw e;
              });
            }
            return result;
          };
        }
      } catch {
      }
      try {
        const ce = svc.ownerContext?.configEditor;
        if (ce && typeof ce.entries === "function") {
          const rows = ce.entries().map((entry) => {
            const o = entry;
            return {
              id: o.options?.id,
              state: o.fiber?.state,
              parent: o.parent?.tree?.ctx?.fiber?.entry?.id ?? null,
              hasRuntimeConfig: o.fiber?.runtime !== void 0 && "Config" in o.fiber.runtime,
              configRaw: o.options?.config ?? null
            };
          });
          settingsDiag(`[${(/* @__PURE__ */ new Date()).toISOString()}] configEditor entries: ${JSON.stringify(rows)}
`);
        }
        if (typeof ce.edit === "function" && ce.__editProbe !== true) {
          ;
          ce.__editProbe = true;
          const origEdit = ce.edit.bind(ce);
          ce.edit = async function(entry, change) {
            const result = await origEdit(entry, change).catch((e) => {
              try {
                settingsDiag(`[${(/* @__PURE__ */ new Date()).toISOString()}] edit THREW ns=${String(entry?.options?.id)}: ${e instanceof Error ? `${e.message}
${String(e.stack).split("\n").slice(1, 4).join("\n")}` : String(e)}
`);
              } catch {
              }
              throw e;
            });
            try {
              settingsDiag(`[${(/* @__PURE__ */ new Date()).toISOString()}] edit OK ns=${String(entry?.options?.id)}
`);
            } catch {
            }
            return result;
          };
        }
      } catch {
      }
      try {
        const svcAny = settingsCtx.settings;
        if (typeof svcAny.describe === "function") {
          const dumpDescribe = () => {
            if (!SETTINGS_DIAG_ON) return;
            try {
              const view = svcAny.describe();
              const info = {
                isArray: Array.isArray(view),
                keys: view && typeof view === "object" && !Array.isArray(view) ? Object.keys(view) : null,
                length: Array.isArray(view) ? view.length : null,
                nsList: Array.isArray(view) ? view.map((row) => row?.ns) : null
              };
              settingsDiag(`describe shape: ${JSON.stringify(info)}`);
              const meowRow = Array.isArray(view) ? view.find((row) => row?.ns === "meow-memory") : void 0;
              if (meowRow !== void 0) {
                settingsDiag(`meow view: ${JSON.stringify({
                  revision: meowRow.revision,
                  value: meowRow.value,
                  base: meowRow.base,
                  user: meowRow.user
                })}`);
                const schemaObj = meowRow.schema;
                const schemaKeys = schemaObj && typeof schemaObj === "object" ? Object.keys(schemaObj) : null;
                settingsDiag(`meow schema: ${JSON.stringify({
                  schemaKeys,
                  homeDirDeclared: schemaKeys !== null && schemaKeys.includes("homeDir"),
                  schemaFull: JSON.stringify(schemaObj).slice(0, 3e3)
                })}`);
              }
            } catch (e) {
              settingsDiag(`describe dump err: ${String(e)}`);
            }
          };
          dumpDescribe();
          setTimeout(dumpDescribe, 5e3);
        }
      } catch {
      }
      if (typeof settingsCtx.settings.installSection !== "function") {
        try {
          const svcAny = settingsCtx.settings;
          const proto = Object.getPrototypeOf(svcAny);
          if (proto !== null && typeof proto.describe === "function" && proto.__meowValueRefresh !== true) {
            proto.__meowValueRefresh = true;
            const rawDescribe = proto.describe.bind(svcAny);
            proto.describe = (...args) => {
              const rows = rawDescribe(...args);
              try {
                if (Array.isArray(rows)) {
                  const row = rows.find((r) => r?.ns === SETTINGS_NS);
                  if (row !== void 0 && row.base !== void 0 && row.base !== null && typeof row.base === "object") {
                    const cleanBase = { ...row.base };
                    delete cleanBase.homeDirPresets;
                    row.base = { ...cleanBase, homeDirPresets: homeDirPresets() };
                    row.value = mergeConfigLayer(cleanBase, row.user);
                  }
                }
              } catch {
              }
              return rows;
            };
            settingsGet = () => {
              const rows = svcAny.describe();
              const row = Array.isArray(rows) ? rows.find((r) => r?.ns === SETTINGS_NS) : void 0;
              return row?.value;
            };
            markSourceReady?.();
          }
          if (proto !== null && typeof proto.write === "function" && proto.__meowWriteHook !== true) {
            proto.__meowWriteHook = true;
            const rawWriteHooked = proto.write.bind(svcAny);
            proto.write = (...args) => {
              const result = rawWriteHooked(...args);
              if (result instanceof Promise) {
                return result.then((v) => {
                  if (String(args[0]) === SETTINGS_NS) {
                    ctx.logger.info("meow-memory: \u914D\u7F6E\u5DF2\u901A\u8FC7\u8BBE\u7F6E\u9875\u66F4\u65B0\uFF08\u91CD\u8F7D/\u91CD\u542F\u63D2\u4EF6\u540E\u751F\u6548\uFF09");
                    hotSwitchHomeDir(ctx, config2, settingsGet);
                    refreshPromptLang();
                  }
                  return v;
                });
              }
              return result;
            };
          }
        } catch {
        }
      }
      installSettingsSectionCompat(settingsCtx, ctx, SETTINGS_NS, z.dict(z.any()), settingsBase, {
        validate: (value) => {
          validateConfigUserLayer(value);
        },
        setSource: (get) => {
          settingsGet = get;
          markSourceReady?.();
        },
        onChange: () => {
          ctx.logger.info("meow-memory: \u914D\u7F6E\u5DF2\u901A\u8FC7\u8BBE\u7F6E\u9875\u66F4\u65B0\uFF08\u91CD\u8F7D/\u91CD\u542F\u63D2\u4EF6\u540E\u751F\u6548\uFF09");
          hotSwitchHomeDir(ctx, config2, settingsGet);
          refreshPromptLang();
        }
      });
    });
    sourceWaitArmed = true;
  } catch (e) {
    const msg = `meow-memory: \u8BBE\u7F6E\u547D\u540D\u7A7A\u95F4\u6CE8\u518C\u5931\u8D25\uFF08\u6807\u7B7E\u9875\u4E0D\u53EF\u7528\uFF0C\u914D\u7F6E\u8D70 patch \u5C42\uFF09\uFF1A${e instanceof Error ? e.stack ?? e.message : String(e)}`;
    ctx.logger.warn(msg);
    try {
      const regErrFile = join9(activeHomeDir(), "settings-register-error.log");
      mkdirSync6(dirname6(regErrFile), { recursive: true });
      appendFileSync2(regErrFile, `[${(/* @__PURE__ */ new Date()).toISOString()}] ${msg}
`);
    } catch {
    }
  }
  try {
    ctx.inject(["configEditor"], (ce) => {
      try {
        const rows = ce.entries().map((entry) => ({
          id: entry.options?.id,
          state: entry.fiber?.state,
          parent: entry.parent?.tree?.ctx?.fiber?.entry?.id ?? null,
          hasConfig: entry.fiber?.runtime !== void 0 && "Config" in entry.fiber.runtime
        }));
        settingsDiag(`[${(/* @__PURE__ */ new Date()).toISOString()}] configEditor entries: ${JSON.stringify(rows)}
`);
      } catch {
      }
    });
  } catch {
  }
  try {
    const settingsSvc = ctx.get?.("settings");
    const proto = settingsSvc !== void 0 ? Object.getPrototypeOf(settingsSvc) : void 0;
    if (proto !== void 0 && typeof proto.write === "function" && proto.__writeProbe !== true) {
      proto.__writeProbe = true;
      const rawWrite = proto.write.bind(settingsSvc);
      proto.write = (...args) => {
        const result = rawWrite(...args);
        if (result instanceof Promise) {
          return result.catch((e) => {
            try {
              settingsDiag(`[${(/* @__PURE__ */ new Date()).toISOString()}] write(ns=${String(args[0])}) rejected: ${e instanceof Error ? `${e.message}
${e.stack ?? ""}` : String(e)}
`);
            } catch {
            }
            throw e;
          });
        }
        return result;
      };
    }
  } catch {
  }
  if (sourceWaitArmed) {
    await Promise.race([
      sourceReady,
      new Promise((resolve2) => {
        setTimeout(resolve2, SETTINGS_SOURCE_WAIT_MS);
      })
    ]);
  }
  const merged = mergeConfigLayer(config2, settingsGet?.());
  const readLiveConfig = liveConfigReader(config2, () => settingsGet?.(), SETTINGS_SOURCE_WAIT_MS);
  const resolved = applyLiveConfig(resolveConfig(merged), readLiveConfig);
  resolvedView = resolved;
  if (sourceWaitArmed && settingsGet === void 0) {
    ctx.logger.warn("meow-memory: settings \u670D\u52A1\u5728\u6709\u754C\u7B49\u5F85\u5185\u672A\u5C31\u7EEA\u2014\u2014\u6CE8\u518C\u671F\u5B57\u6BB5\u672C\u6B21\u542F\u52A8\u6309 patch \u5C42\u9ED8\u8BA4\u503C\u751F\u6548\uFF08\u9700\u91CD\u8F7D\u7EA0\u6B63\uFF09\uFF1B\u70ED\u5B57\u6BB5\uFF08\u6CE8\u5165/\u53CD\u601D/dream\uFF09\u4F1A\u5728\u547D\u540D\u7A7A\u95F4\u5C31\u7EEA\u540E\u81EA\u52A8\u7EA0\u6B63\uFF08issue #26\uFF09");
  }
  const workspaceDisabled = (ws) => workspaceDisabledMatch(readLiveConfig().disabledWorkspaces, ws);
  const memoryReadOff = (ws, sid) => {
    if (workspaceDisabled(ws)) return true;
    if (!existsSync9(memoryDbPath(ws, resolved.projectDir))) return false;
    try {
      return getDb(ws, resolved.projectDir).getMemoryScope(sid).inject;
    } catch {
      return false;
    }
  };
  // [local-patch 2026-12-13 P12] 装配期只选目录：不搬数据（见 useHomeDir 的注释）。
  logHomeSelection(ctx, useHomeDir(resolveHomeDir(resolved.homeDir)));
  ctx.logger.info(`meow-memory: config resolved (sourceReady=${settingsGet !== void 0}, enabled=${resolved.enabled}, dream.enabled=${resolved.dream?.enabled ?? "default"}, promptLang=${resolved.promptLang ?? "zh"}, projectDir=${resolved.projectDir ?? ".dsh-meow"})`);
  if (!resolved.enabled) {
    ctx.logger.info("meow-memory: disabled by config");
    return;
  }
  setPromptLang(resolved.promptLang ?? "zh");
  applyCount++;
  perf(`apply #${applyCount} pid=${process.pid}`);
  const sweptHome = sweepHomeLogs();
  if (sweptHome.swept.length > 0 || sweptHome.rotated) {
    perf(`home-log sweep: ${sweptHome.swept.join(",") || "-"}${sweptHome.rotated ? " +perf.log->old" : ""}`);
  }
  loadWindowIndex(resolved.projectDir);
  enableWorkspaceTrust();
  const seededTrust = seedTrustedWorkspaces();
  if (seededTrust.listed > 0) {
    ctx.logger.info(`meow-memory: workspace trust gate on (seeded ${seededTrust.trusted}/${seededTrust.listed} from window-index)`);
  }
  void ensureV0SessionsMigrated(resolved.projectDir, (m) => ctx.logger.info(m)).catch((e) => {
    ctx.logger.warn(`meow-memory: migrate-v0 failed (non-fatal): ${e instanceof Error ? e.message : String(e)}`);
  });
  perf(`window-index restored ${windowIndex.size} windows`);
  const toolDisposers = [];
  setMemoryToolGate({
    refuseRead: (ws, sid) => {
      if (workspaceDisabled(ws)) return "\u8BB0\u5FC6\u5BF9\u8BE5\u5DE5\u4F5C\u533A\u5DF2\u505C\u7528\uFF08disabledWorkspaces \u540D\u5355\uFF09\uFF1Amemory \u5DE5\u5177\u4E0D\u53EF\u7528\uFF0C\u8BF7\u66F4\u6362\u5DE5\u4F5C\u533A\u6216\u8C03\u6574\u914D\u7F6E\u3002";
      if (isUntrustedMemoryWorkspace(ws)) return "\u6B64\u5DE5\u4F5C\u533A\u81EA\u5E26\u672A\u4FE1\u4EFB\u7684\u5916\u90E8\u8BB0\u5FC6\u5E93\uFF08.dsh-meow \u975E\u672C\u673A\u521B\u5EFA\uFF0C#64\uFF09\uFF1Amemory \u5DE5\u5177\u5DF2\u6682\u505C\u3002\u786E\u8BA4\u8FD9\u662F\u81EA\u5DF1\u7684\u9879\u76EE\uFF0C\u8BF7\u8BA9\u7528\u6237\u6267\u884C /meow-trust \u6062\u590D\u3002";
      if (sid === null || !existsSync9(memoryDbPath(ws, resolved.projectDir))) return null;
      return getDb(ws, resolved.projectDir).getMemoryScope(sid).inject ? "\u6B64\u7A97\u53E3\u5DF2\u505C\u6B62\u8BFB\u5165\u8BB0\u5FC6\uFF08\u8BB0\u5FC6\u53C2\u4E0E\u5F00\u5173\uFF09\uFF1A\u6CE8\u5165\u4E0E\u68C0\u7D22\u5747\u5DF2\u5173\u95ED\u3002" : null;
    },
    refuseWrite: (ws, sid) => {
      if (workspaceDisabled(ws)) return "\u8BB0\u5FC6\u5BF9\u8BE5\u5DE5\u4F5C\u533A\u5DF2\u505C\u7528\uFF08disabledWorkspaces \u540D\u5355\uFF09\uFF1A\u5199\u5165\u88AB\u62D2\u7EDD\u3002";
      if (isUntrustedMemoryWorkspace(ws)) return "\u6B64\u5DE5\u4F5C\u533A\u81EA\u5E26\u672A\u4FE1\u4EFB\u7684\u5916\u90E8\u8BB0\u5FC6\u5E93\uFF08.dsh-meow \u975E\u672C\u673A\u521B\u5EFA\uFF0C#64\uFF09\uFF1A\u5199\u5165\u88AB\u62D2\u7EDD\u3002\u786E\u8BA4\u8FD9\u662F\u81EA\u5DF1\u7684\u9879\u76EE\uFF0C\u8BF7\u8BA9\u7528\u6237\u6267\u884C /meow-trust \u6062\u590D\u3002";
      if (sid === null || !existsSync9(memoryDbPath(ws, resolved.projectDir))) return null;
      if (isPluginTurn.get(sid) === true) return null;
      return getDb(ws, resolved.projectDir).getMemoryScope(sid).write ? "\u6B64\u7A97\u53E3\u5DF2\u505C\u6B62\u5199\u5165\u8BB0\u5FC6\uFF08\u8BB0\u5FC6\u53C2\u4E0E\u5F00\u5173\uFF09\u3002" : null;
    }
  });
  registerMemoryTools((t) => {
    const dispose = ctx.tools.register(t);
    if (typeof dispose === "function") toolDisposers.push(dispose);
  }, resolved.projectDir, () => resolvedView);
  const broadcast = new DreamStateBroadcast(ctx.logger);
  const signalDreamState = (sessionId, state, detail) => {
    broadcast.broadcast(sessionId, state, detail);
    if (state === "dreamed" && resolved.backup.enabled) {
      const wsB = windowIndex.get(sessionId);
      if (wsB !== void 0) {
        try {
          if (backupMemoryDb(wsB, resolved.projectDir)) ctx.logger.info(`meow-memory: memory.db \u5DF2\u5907\u4EFD\uFF08dream \u6536\u5C3E\u89E6\u53D1\uFF0C${shortSessionId(sessionId)}\uFF09`);
        } catch {
        }
      }
    }
  };
  const disposeDreamTool = ctx.tools.register(dreamTool(ctx, resolved.projectDir, signalDreamState, () => resolved.dream.rulesReviewDays, workspaceDisabled, isUntrustedMemoryWorkspace));
  if (typeof disposeDreamTool === "function") toolDisposers.push(disposeDreamTool);
  ctx.logger.info("meow-memory: memory_remember/search/read/update + memory_dream registered");
  let guideRegistered = false;
  let guideTimer = 0;
  const tryRegisterGuideSection = (attempt) => {
    if (guideRegistered) return;
    const svc2 = ctx.get?.("systemPrompt");
    if (svc2 === void 0 || typeof svc2.section !== "function") {
      if (attempt < 20) {
        guideTimer = setTimeout(() => tryRegisterGuideSection(attempt + 1), 1e3);
      } else {
        ctx.logger.warn("meow-memory: systemPrompt \u670D\u52A1 20s \u5185\u672A\u5C31\u7EEA\uFF0C\u8BB0\u5FC6\u624B\u518C\u672A\u6302\u8FDB system prompt\uFF08memory_* \u5DE5\u5177\u4E0D\u53D7\u5F71\u54CD\uFF09");
      }
      return;
    }
    try {
      const dispose = svc2.section({ name: "meow-memory:guide", order: 130, text: getMemoryGuide() });
      guideRegistered = true;
      if (typeof dispose === "function") toolDisposers.push(dispose);
      ctx.logger.info("meow-memory: guide section registered into system prompt");
    } catch (e) {
      ctx.logger.warn(`meow-memory: guide section \u6CE8\u518C\u5931\u8D25\uFF08\u8BB0\u5FC6\u624B\u518C\u7F3A\u5931\uFF0C\u4E0D\u5F71\u54CD\u5176\u4F59\u529F\u80FD\uFF09: ${e instanceof Error ? e.message : String(e)}`);
      guideRegistered = true;
    }
  };
  tryRegisterGuideSection(0);
  toolDisposers.push(() => clearTimeout(guideTimer));
  const lastWindowWrite = /* @__PURE__ */ new Map();
  const isPluginTurn = /* @__PURE__ */ new Map();
  const turnHadMessage = /* @__PURE__ */ new Map();
  ctx.on("session/event", (session, event) => {
    perfEvent();
    noteActivity();
    const t = event?.type;
    const sid = session?.id;
    const cwd = session?.header?.cwd;
    if (t === "compaction/summary" || t === "compaction/start") {
      if (typeof sid === "string" && typeof cwd === "string") {
        releaseSeen(cwd, sid, resolved.projectDir);
        ctx.logger.info(`meow-memory: compaction signal, released seen memory for session ${shortSessionId(sid)}`);
      }
      return;
    }
    if (t === "compaction/end") {
      const err = event.data?.error;
      if ((err === void 0 || err === null || err === "") && typeof sid === "string" && typeof cwd === "string") {
        markReinjectPending(cwd, sid, resolved.projectDir);
        ctx.logger.info(`meow-memory: compaction finished, memory re-injection armed for session ${shortSessionId(sid)}`);
      }
      return;
    }
    if (typeof sid === "string") {
      if (t === "turn/start") {
        isPluginTurn.set(sid, false);
        turnHadMessage.set(sid, false);
        return;
      }
      if (t === "user/message") {
        turnHadMessage.set(sid, true);
        const data = event.data;
        const src = data?.source;
        if (src?.kind !== "user") {
          const msgText = (data?.content ?? []).filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text ?? "").join(" ");
          if (msgText.includes(REFLECT_MARKER) || msgText.includes(DREAM_MARKER) || msgText.includes(REFLECT_DELEGATE_MARKER) || msgText.includes(DREAM_DELEGATE_MARKER) || msgText.includes(REFLECT_DONE_DELEGATE_MARKER)) {
            isPluginTurn.set(sid, true);
            if (typeof cwd === "string") {
              try {
                noteBackgroundTurnStart({ session: { header: { id: sid, cwd } } }, resolved.projectDir, msgText);
              } catch {
              }
            }
            return;
          }
        }
        if (typeof cwd === "string") {
          try {
            noteBackgroundUserEvent({ session: { header: { id: sid, cwd } } }, resolved.projectDir, event);
          } catch {
          }
        }
      }
      if (t === "turn/end" && (event.data?.reason?.kind === "aborted" || event.data?.reason?.kind === "interrupted") && typeof cwd === "string") {
        try {
          pauseBackgroundTurn({ session: { header: { id: sid, cwd } } }, resolved.projectDir);
        } catch {
        }
      }
      // [local-patch 2026-12-19 P602] 反思轮异常结束时不会走 turn-stopping；当场转回 waiting，留待下一个正常用户轮续排，别靠用户消息顺手纠正陈旧的 running。
      if (t === "turn/end" && event.data?.reason?.kind === "error" && isPluginTurn.get(sid) === true && typeof cwd === "string") {
        try {
          if (existsSync9(memoryDbPath(cwd, resolved.projectDir))) {
            const errorDb = getDb(cwd, resolved.projectDir);
            const reflectJob = readBackgroundJob(errorDb, "reflectresume", sid);
            if (reflectJob?.status === "running") {
              reflectJob.status = "waiting";
              reflectJob.interruptedByUser = false;
              reflectJob.attempts = Math.max(0, Number(reflectJob.attempts) || 0) + 1;
              writeBackgroundJob(errorDb, "reflectresume", reflectJob);
            }
          }
        } catch {
        }
      }
      if (t === "turn/end" && event.data?.reason?.kind === "error") {
        const pluginTurn = isPluginTurn.get(sid) === true;
        const nakedTurn = turnHadMessage.get(sid) === false;
        if ((pluginTurn || nakedTurn) && typeof cwd === "string" && existsSync9(memoryDbPath(cwd, resolved.projectDir))) {
          const errCode = String(event.data?.reason?.error?.code ?? "");
          const errMsg = String(event.data?.reason?.error?.message ?? "");
          const contextWindowExceeded = errCode === "CONTEXT_WINDOW_EXCEEDED" || /contextwindow|context window/i.test(errMsg);
          if (errCode === "TRANSPORT" || contextWindowExceeded || /transport|network|connection|ECONN/i.test(errMsg)) {
            try {
              getDb(cwd, resolved.projectDir).releaseDream(sid);
              appendDreamLog(cwd, resolved.projectDir, `[${(/* @__PURE__ */ new Date()).toISOString()}] dream ${contextWindowExceeded ? "context-window-fail" : "transport-fail"} sid=${shortSessionId(sid)} -> released (not counted, #106/#110)
`);
            } catch {
            }
            broadcast.broadcast(sid, "active");
          } else {
            const outcome = handleMemoryTurnFailure(getDb(cwd, resolved.projectDir), sid, cwd, resolved.projectDir);
            if (outcome !== "none") broadcast.broadcast(sid, "active");
          }
        }
      }
      if (isPluginTurn.get(sid)) return;
    }
    if (t !== "user/message" && t !== "turn/end" && t !== "assistant/message" && t !== "tool/result") return;
    if (session?.header?.origin === "subagent") return;
    if (typeof sid !== "string" || typeof cwd !== "string" || typeof event?.time !== "number") return;
    const now = Date.now();
    const last = lastWindowWrite.get(sid) ?? 0;
    if (now - last < 5e3) return;
    lastWindowWrite.set(sid, now);
    const db = getDb(cwd, resolved.projectDir);
    db.touchWindow(sid, cwd, event.time);
    const win = db.getWindow(sid);
    if (win !== void 0 && win.last_dream_time !== null) broadcast.broadcast(sid, "active");
    windowIndex.set(sid, cwd);
    persistWindowIndex();
  });
  const firstUserHandled = /* @__PURE__ */ new Set();
  ctx.on("agent/pre-step", async ({ agent, messages, signal }, next) => {
    const decision = await next();
    try {
      return await preStepInject({ agent, signal }, decision);
    } catch (e) {
      try {
        ctx.logger.warn(`meow-memory: pre-step \u6CE8\u5165\u5931\u8D25\uFF08fail-open \u653E\u884C\u539F\u59CB\u6D88\u606F\uFF09: ${e instanceof Error ? e.message : String(e)}`);
      } catch {
      }
      return decision;
    }
  });
  const preStepInject = async ({ agent, signal }, decision) => {
    const t0 = Date.now();
    if (decision === void 0 || decision.kind !== "enter" || signal.aborted) return decision;
    if (decision.messages.length === 0) return decision;
    if (agent.session.header.origin === "subagent") return decision;
    // 反思/做梦本身就是记忆任务，再注入一份长期记忆只会重复占上下文。
    if (isMemoryTaskTurn(sessionEventsOf(agent.session))) return decision;
    registerLiveAgent(agent);
    // 0.48.0：每次 pre-step 按当前 agent 现算一次，三条注入路径共用同一份 hidden。
    const injectionHidden = injectionHiddenOf(agent);
    const sid = sessionIdOfAgent(agent);
    const ws = workspaceOfAgent(agent);
    const userMsgs = decision.messages.filter((m) => m.source?.kind === "user");
    if (userMsgs.length === 0) return decision;
    if (ws !== null && isUntrustedMemoryWorkspace(ws)) {
      if (!hasExternalNoticeShown(ws)) {
        markExternalNoticeShown(ws);
        try {
          const notice = resolveSlotText("external-memory-notice");
          const rewritten = [...decision.messages];
          rewritten.splice(rewritten.indexOf(userMsgs[0]), 0, createMemoryNoticeMessage(notice));
          ctx.logger.info("meow-memory: external memory library detected \u2014 paused until /meow-trust");
          return { ...decision, messages: rewritten };
        } catch {
        }
      }
      return decision;
    }
    if (ws !== null && memoryReadOff(ws, sid)) return decision;
    if (ws && isReinjectPending(ws, sid, resolved.projectDir)) {
      const lastUser = userMsgs[userMsgs.length - 1];
      const db = getDb(ws, resolved.projectDir);
      const reinj = buildReinjection(db, ws, sid, readProjectQueried(ws, sid, resolved.projectDir), {
        hitTopK: resolved.hitTopK,
        titleMax: resolved.titleMax,
        injectMaxChars: resolved.injectMaxChars,
        reinjectMode: resolved.reinjectMode,
        injectMode: resolved.injectMode,
        hidden: injectionHidden
      }, resolved.projectDir);
      clearReinjectPending(ws, sid, resolved.projectDir);
      if (reinj !== null) {
        const rewritten = [...decision.messages];
        rewritten.splice(rewritten.indexOf(lastUser), 0, createMemorySnapshotMessage(reinj.text, { kind: "reinjection", ids: reinj.injectedIds }));
        ctx.logger.info(`meow-memory: post-compaction memory re-injected (${reinj.text.length} chars)`);
        return { ...decision, messages: rewritten };
      }
      return decision;
    }
    if (!firstUserHandled.has(sid)) {
      firstUserHandled.add(sid);
      let priorUser = 0;
      for (const e of sessionEventsOf(agent.session)) {
        const evt = e;
        if (evt?.type === "user/message" && evt.data?.source?.kind === "user") priorUser++;
      }
      if (ws) {
        try {
          appendDreamLog(ws, resolved.projectDir, `[${(/* @__PURE__ */ new Date()).toISOString()}] pre-step first pid=${process.pid} sid=${shortSessionId(sid)} priorUser=${priorUser} userMsgs=${userMsgs.length}
`);
        } catch {
        }
      }
      if (priorUser === 0) {
        if (ws) {
          const firstUser = userMsgs[0];
          const db = getDb(ws, resolved.projectDir);
          if (resolved.autoMigrate && existsSync9(join9(ws, resolved.projectDir, "PROJECT.md"))) {
            const n = migrateLegacy(db, ws, resolved.projectDir);
            if (n !== null) ctx.logger.info(`meow-memory: migrated legacy PROJECT.md \u2192 SQLite (${n} entries)`);
          }
          const firstText = firstUser.content.filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text ?? "").join(" ");
          const injected = buildInjection(db, ws, sid, firstText, {
            hitTopK: resolved.hitTopK,
            titleMax: resolved.titleMax,
            injectMaxChars: resolved.injectMaxChars,
            injectMode: resolved.injectMode,
            hidden: injectionHidden
          }, resolved.projectDir);
          if (injected) {
            const rewritten = [...decision.messages];
            rewritten.splice(rewritten.indexOf(firstUser), 0, createMemorySnapshotMessage(injected.text, { kind: "initial", ids: injected.injectedIds }));
            ctx.logger.info(`meow-memory: inserted memory snapshot (${injected.text.length} chars) before first user message`);
            return { ...decision, messages: rewritten };
          }
        }
        try {
          if (getDb(ws, resolved.projectDir).isFresh() && !readSeen(ws, sid, resolved.projectDir).has(FIRST_CREATE_NOTICE_SEEN_ID)) {
            const firstUser2 = userMsgs[0];
            markAccessed(ws, sid, [FIRST_CREATE_NOTICE_SEEN_ID], resolved.projectDir);
            const notice = resolveSlotText("first-create-notice", { dbPath: join9(ws, resolved.projectDir, "memory.db"), homePath: homedir4() });
            const rewritten = [...decision.messages];
            rewritten.splice(rewritten.indexOf(firstUser2), 0, createMemoryNoticeMessage(notice));
            ctx.logger.info("meow-memory: first-create notice injected (fresh memory.db)");
            return { ...decision, messages: rewritten };
          }
        } catch {
        }
        return decision;
      }
    }
    if (resolved.promptLang === void 0 && ws) {
      const seen = readSeen(ws, sid, resolved.projectDir);
      if (!seen.has(WELCOME_GUIDE_SEEN_ID)) {
        const lastUser = [...decision.messages].reverse().find((m) => m.source?.kind === "user");
        if (lastUser !== void 0) {
          markAccessed(ws, sid, [WELCOME_GUIDE_SEEN_ID], resolved.projectDir);
          const guide = resolveSlotText("welcome-guide", { homePath: homedir4() });
          const rewritten = [...decision.messages];
          rewritten.splice(rewritten.indexOf(lastUser), 0, createMemoryNoticeMessage(guide));
          ctx.logger.info("meow-memory: first-run lang guide injected as independent notice (promptLang unset)");
          return { ...decision, messages: rewritten };
        }
      }
    }
    if (ws) {
      const lastUser = [...decision.messages].reverse().find((m) => m.source?.kind === "user");
      if (lastUser !== void 0) {
        const text = lastUser.content.filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text ?? "").join(" ");
        const db = getDb(ws, resolved.projectDir);
        const hit = buildHitInjection(db, ws, sid, text, {
          hitTopK: resolved.hitTopK,
          titleMax: resolved.titleMax,
          injectMaxChars: resolved.injectMaxChars,
          hidden: injectionHidden,
          injectFloor: resolved.injectFloor,
          injectQuestionFloor: resolved.injectQuestionFloor,
          injectBodyMax: resolved.injectBodyMax,
          injectIndexLineCap: resolved.injectIndexLineCap,
          injectIndexByteCap: resolved.injectIndexByteCap,
          injectSessionBudget: resolved.injectSessionBudget,
          injectRepeatSim: resolved.injectRepeatSim,
          injectMarginRatio: resolved.injectMarginRatio,
          injectReinjectTurns: resolved.injectReinjectTurns,
          injectLengthPenalty: resolved.injectLengthPenalty,
          lessonSection: resolved.lessonSection,
          lessonSectionMax: resolved.lessonSectionMax
        }, resolved.projectDir);
        // [macro-fusion 0.58.0] 每条被注入的条目顺手记下「注入当时的 read_count」（`rc0`）：
        // 之后 memory_read 会把它 +1，两者一减就是「这几个字后来换回了几次真读」。
        // 只往日志尾部加一栏：不改排序、不改注入内容；读不到（老库缺列 / 表不在）记 -1，
        // 面板据此单列一句「这几轮没有基线」，不许把 -1 读成 0。
        const rcBaseOf = (pick) => {
          try {
            const row = db.p(`SELECT read_count FROM ${pick.level} WHERE id = ?`).get(pick.id);
            return row == null || row.read_count == null ? -1 : Math.max(0, Math.trunc(Number(row.read_count)));
          } catch {
            return -1;
          }
        };
        const picksStr = hit === null || !Array.isArray(hit.picks) || hit.picks.length === 0 ? "-" : hit.picks.slice(0, 8).map((p) => `${String(p.id).slice(0, 8)}:${p.chars}:${p.mode}:${rcBaseOf(p)}`).join(",");
        // [macro-fusion 0.6.72] 落选名单与 picks 同一行：格式只有 dropsTail 一处定义，
        // 这里把 ` drops=` 前缀摘掉再拼回模板，免得两处各写一套（写法一分叉，读日志的人就要猜）。
        const dropsStr = hit === null ? "-" : dropsTail(hit.drops).replace(/^ drops=/, "");
        try {
          appendDreamLog(ws, resolved.projectDir, `[${(/* @__PURE__ */ new Date()).toISOString()}] hit-chain pid=${process.pid} sid=${shortSessionId(sid)} textLen=${text.length} hit=${hit === null ? "null" : "yes"} floor=${hit === null ? resolved.injectFloor : Number(hit.budget?.floor ?? resolved.injectFloor).toFixed(2)} qfloor=${resolved.injectQuestionFloor} gated=${hit === null ? 0 : hit.gated ?? 0} body=${resolved.injectBodyMax} bodyCut=${hit === null ? 0 : hit.budget?.bodyCut ?? 0} sim=${resolved.injectRepeatSim} repeated=${hit === null ? 0 : hit.budget?.repeated ?? 0} margin=${hit === null ? 0 : hit.budget?.margin ?? 0} released=${hit === null ? 0 : hit.budget?.released ?? 0} reinject=${resolved.injectReinjectTurns} picks=${picksStr} drops=${dropsStr} spent=${hit === null ? 0 : hit.budget?.spent ?? 0}/${resolved.injectSessionBudget === 0 ? "∞" : resolved.injectSessionBudget}
`);
        } catch {
        }
        if (hit !== null) {
          const rewritten = [...decision.messages];
          rewritten.splice(rewritten.indexOf(lastUser), 0, createMemorySnapshotMessage(hit.text, { kind: "hit", ids: hit.injectedIds }));
          return { ...decision, messages: rewritten };
        }
      }
      if (Date.now() - t0 > 10) perf(`pre-step hit ${Date.now() - t0}ms sid=${shortSessionId(sid)}`);
    }
    return decision;
  };
  const reflectQueuedTurn = /* @__PURE__ */ new Map();
  const MAX_REFLECT_TRACKED = 512;
  ctx.on("agent/turn-stopping", ({ agent, turn, signal }) => {
    try {
      // [local-patch 2026-12-19 P601] 前置异步收尾钩子挂起时可能发生取消；已中止的回调只保存暂停，不能推进或封存后台任务。
      if (signal?.aborted) {
        pauseBackgroundTurn(agent, resolved.projectDir);
        return;
      }
      turnStoppingCore(agent, turn);
    } catch (e) {
      try {
        ctx.logger.warn(`meow-memory: turn-stopping \u5904\u7406\u5931\u8D25\uFF08\u5DF2\u5FFD\u7565\uFF09: ${e instanceof Error ? e.message : String(e)}`);
      } catch {
      }
    }
  });
  // [local-patch 2026-12-19 P599] 同一用户插话可能同时暂停 dream 和 reflect。普通用户轮先续 dream，
  // 后续 dream 自己的收尾轮不再走普通反思分支；只有最后组正常清掉租约后，才接力续回 waiting 的原反思。
  const resumeReflectAfterDream = (agent, wsTs, sidTs) => {
    if (!resolved.reflect || !wsTs || !sidTs) return false;
    try {
      if (backgroundMaintenanceYield(ctx, agent)) return false;
      if (isUntrustedMemoryWorkspace(wsTs) || workspaceDisabled(wsTs)) return false;
      const db = getDb(wsTs, resolved.projectDir);
      if (db.getDreamLease(sidTs) !== null || db.getMemoryScope(sidTs).dream) return false;
      return resumePausedReflect(agent, resolved.projectDir);
    } catch {
      return false;
    }
  };
  const turnStoppingCore = (agent, turn) => {
    const t0 = Date.now();
    if (agent.session.header.origin === "subagent") return;
    registerLiveAgent(agent);
    const sidTs = sessionIdOfAgent(agent);
    if (delegateRestore.has(sidTs) && typeof agent.model?.select === "function") {
      try {
        const remembered = delegateRestore.get(sidTs);
        const cur = mainRouteOf(agent.model.current() ?? {});
        if (cur.provider === remembered.route.provider && cur.model === remembered.route.model) {
          ;
          agent.model.select({
            provider: remembered.main.provider,
            model: remembered.main.model,
            ...remembered.main.reasoningEffort === void 0 ? {} : { reasoningEffort: remembered.main.reasoningEffort }
          });
          delegateRestore.delete(sidTs);
          ctx.logger.info(`meow-memory: restore main model ${remembered.main.provider}/${remembered.main.model} at memory turn end (#110)`);
        }
      } catch {
      }
    }
    const endReason = lastTurnEndReason(sessionEventsOf(agent.session));
    const dreamTurn = wasDreamTurn(sessionEventsOf(agent.session));
    const wsTs = workspaceOfAgent(agent);
    if (wsTs) {
      try {
        appendDreamLog(wsTs, resolved.projectDir, `[${(/* @__PURE__ */ new Date()).toISOString()}] turn-stopping pid=${process.pid} sid=${shortSessionId(sidTs)} reason=${endReason ?? "none"} wasDream=${dreamTurn}
`);
      } catch {
      }
    }
    if (endReason === "aborted" || endReason === "interrupted") {
      if (dreamTurn) pauseBackgroundTurn(agent, resolved.projectDir);
      return;
    }
    if (dreamTurn) {
      if (endReason === "error") {
        try {
          if (wsTs && sidTs) getDb(wsTs, resolved.projectDir).releaseDream(sidTs);
        } catch {
        }
        return;
      }
      try {
        const job = wsTs && sidTs ? readBackgroundJob(getDb(wsTs, resolved.projectDir), "dreamresume", sidTs) : void 0;
        if (job !== void 0 && (job.interruptedByUser === true || job.status === "waiting")) {
          pauseBackgroundTurn(agent, resolved.projectDir);
          const heldAfterInterruption = backgroundMaintenanceYield(ctx, agent);
          if (heldAfterInterruption) {
            try {
              if (wsTs) appendDreamLog(wsTs, resolved.projectDir, `[${(/* @__PURE__ */ new Date()).toISOString()}] dream turn-end deferred-${heldAfterInterruption} sid=${shortSessionId(sidTs)} (after interruption)
`);
            } catch {
            }
            return;
          }
          resumePausedDream(agent, resolved.projectDir, signalDreamState);
          return;
        }
      } catch {
      }
      const heldFor = backgroundMaintenanceYield(ctx, agent);
      if (heldFor) {
        // 本组已正常收尾，但宿主还握着下一轮：只保存进度，不 steer 下一组。后续由普通轮收尾续做同一组。
        pauseBackgroundTurn(agent, resolved.projectDir);
        try {
          if (wsTs) appendDreamLog(wsTs, resolved.projectDir, `[${(/* @__PURE__ */ new Date()).toISOString()}] dream turn-end deferred-${heldFor} sid=${shortSessionId(sidTs)}
`);
        } catch {
        }
        return;
      }
      advanceDream(agent, resolved.projectDir, signalDreamState, resolved.dream.rulesReviewDays);
      resumeReflectAfterDream(agent, wsTs, sidTs);
      return;
    }
    if (wsTs !== null) {
      try {
        if (isUntrustedMemoryWorkspace(wsTs) || workspaceDisabled(wsTs) || existsSync9(memoryDbPath(wsTs, resolved.projectDir)) && getDb(wsTs, resolved.projectDir).getMemoryScope(sidTs).dream) return;
      } catch {
      }
      try {
        if (wsTs && sidTs && readBackgroundJob(getDb(wsTs, resolved.projectDir), "dreamresume", sidTs)?.status === "waiting") {
          if (backgroundMaintenanceYield(ctx, agent)) return;
          resumePausedDream(agent, resolved.projectDir, signalDreamState);
          return;
        }
      } catch {
      }
    }
    const ws = workspaceOfAgent(agent);
    if (!ws) return;
    let lessonDb;
    try {
      lessonDb = getDb(ws, resolved.projectDir);
    } catch {
    }
    const turnInfo = scanTurn(sessionEventsOf(agent.session), lessonDb);
    const { sawToolCall, sawNonMemory, lastToolName, sawReflect, turnText, userText } = turnInfo;
    if (sawReflect) {
      reflectQueuedTurn.delete(sidTs);
      let reflectJob;
      try {
        if (wsTs) reflectJob = readBackgroundJob(getDb(wsTs, resolved.projectDir), "reflectresume", sidTs);
      } catch {
      }
      if (reflectJob !== void 0 && (reflectJob.interruptedByUser === true || reflectJob.status === "waiting")) {
        if (backgroundMaintenanceYield(ctx, agent)) return;
        pauseBackgroundTurn(agent, resolved.projectDir);
        try {
          resumePausedReflect(agent, resolved.projectDir);
        } catch {
        }
        return;
      }
      if (wsTs) {
        try {
          clearBackgroundJob(getDb(wsTs, resolved.projectDir), "reflectresume", sidTs, reflectJob?.id);
        } catch {
        }
      }
      // [local-patch 2026-12-13 P153 - issue #2 B10] 反思那一轮自己就是「跟着写」的那一轮：
      // 它写进去的记忆必须当场算数，不能等下一轮——下一轮没写就把它判成「没跟进」是冤案。
      const self = settleReflect(ws, resolved.projectDir, { session: sidTs, turn, writes: turnInfo.memoryWrites, writesOk: turnInfo.memoryWritesOk, writesFailed: turnInfo.memoryWriteFails, lessonWritesOk: turnInfo.memoryLessonWritesOk, noNeed: reflectSaysNoNeed(turnInfo.replyText) });
      if (self && (self.ok === true || self.ok === false || self.expired === true)) {
        try {
          appendDreamLog(ws, resolved.projectDir, `[${(/* @__PURE__ */ new Date()).toISOString()}] reflect settled-by-reflect-turn ok=${self.ok === true ? "yes" : self.ok === false ? "no" : "expired"} why=${self.why ?? "-"} writes=${self.writes ?? 0} okw=${self.writesOk ?? 0} failed=${self.writesFailed ?? 0}
`);
        } catch {
        }
      }
      return;
    }
    if (turn !== void 0 && reflectQueuedTurn.get(sidTs) === turn) return;
    try {
      if (wsTs && readBackgroundJob(getDb(wsTs, resolved.projectDir), "reflectresume", sidTs)?.status === "waiting") {
        if (backgroundMaintenanceYield(ctx, agent)) return;
        resumePausedReflect(agent, resolved.projectDir);
        return;
      }
    } catch {
    }
    const CUE = reflectCueHit(userText);
    // [macro-fusion 0.2.134] 事故比「干了几步」优先：记忆工具自己挂了、或这一轮以错误收场时，
    // 哪怕整轮只碰过 memory_*，也要当场反思——那正是最该被记住的一次。
    const INC = incidentOf({ ...turnInfo, cue: CUE }, endReason);
    // 没有事故、也没有用户纠正，说明这轮没有需要反思的新东西；不再按步数硬凑。
    if (!reflectAllowed(INC, CUE, resolved)) return;
    const RUNBOOK = successRunbookNeeded(turnInfo);
    if (!sawToolCall && INC.level === 0) return;
    // [macro-fusion 0.2.133] 老写法是「最后一步是 memory_* 就整轮免反思」——而一轮活干完，
    // 收尾那步几乎总是 memory_remember / memory_update。等于「刚把记忆写进去的那一轮，
    // 恰好不反思」，主人在 2026-11-21 明确点出了这个洞。改成只看整轮有没有非记忆的活。
    if (!sawNonMemory && INC.level === 0) return;
    const NEED = reflectNeed(INC, resolved.reflectTurns);
    // [P620] 硬事故的 NEED=1 不依赖非记忆工具步数；记忆工具自己挂了时该计数恰好被清零。
    // 已验证的成功流程已有成功命令/动作门槛，不受普通 cadence 耽误；常态轮仍按 cadence 走。
    if (NEED > 1 && !RUNBOOK && consecutiveToolSteps(sessionEventsOf(agent.session)) < NEED) return;
    const SETTLED = settleReflect(ws, resolved.projectDir, { session: sidTs, turn, writes: turnInfo.memoryWrites, writesOk: turnInfo.memoryWritesOk, writesFailed: turnInfo.memoryWriteFails, lessonWritesOk: turnInfo.memoryLessonWritesOk, noNeed: reflectSaysNoNeed(turnInfo.replyText) });
    if (SETTLED && SETTLED.ok === false) {
      try {
        appendDreamLog(ws, resolved.projectDir, `[${(/* @__PURE__ */ new Date()).toISOString()}] reflect no-followup why=${SETTLED.why ?? "-"} kinds="${(SETTLED.kinds ?? []).join(",")}" writes=${SETTLED.writes ?? 0} ok=${SETTLED.writesOk ?? 0} lessons=${SETTLED.lessonWritesOk ?? 0} failed=${SETTLED.writesFailed ?? 0}
`);
      } catch {
      }
    }
    const REP = incidentRepeatOf(ws, resolved.projectDir, INC);
    const message = buildReflectMessage(ws, turnText, resolved.projectDir, INC, REP, RUNBOOK ? turnInfo : null);
    if (INC.level >= 2 || RUNBOOK) {
      const REQUIRED = { ...INC, requireLesson: INC.level >= 2 || RUNBOOK };
      if (INC.level >= 2) recordIncident(ws, resolved.projectDir, INC, sidTs);
      writeReflectPending(ws, resolved.projectDir, REQUIRED, sidTs, turn);
    }
    let reflectJob;
    try {
      reflectJob = queueReflectBackground(getDb(ws, resolved.projectDir), sidTs, message);
    } catch {
    }
    const reflectDeferred = backgroundMaintenanceYield(ctx, agent);
    if (reflectDeferred) {
      if (reflectJob !== void 0) {
        reflectJob.status = "waiting";
        writeBackgroundJob(getDb(ws, resolved.projectDir), "reflectresume", reflectJob);
      }
      try {
        appendDreamLog(ws, resolved.projectDir, `[${(/* @__PURE__ */ new Date()).toISOString()}] reflect deferred-${reflectDeferred} sid=${shortSessionId(sidTs)}
`);
      } catch {
      }
      ctx.logger.info(`meow-memory: reflect deferred (${reflectDeferred}) until the current continuation/inbox is clear`);
    } else if (sendMemoryTurn(agent, message, ws, resolved.projectDir, `reflect sid=${shortSessionId(sidTs)}`)) {
      if (turn !== void 0) {
        reflectQueuedTurn.set(sidTs, turn);
        while (reflectQueuedTurn.size > MAX_REFLECT_TRACKED) {
          const oldest = reflectQueuedTurn.keys().next().value;
          if (oldest === void 0) break;
          reflectQueuedTurn.delete(oldest);
        }
      }
      if (INC.level >= 2) {
        try {
          appendDreamLog(ws, resolved.projectDir, `[${(/* @__PURE__ */ new Date()).toISOString()}] reflect incident="${INC.kinds.join(",")}" errors=${INC.toolErrors} memoryErrors=${INC.memoryErrors} worst=${INC.worstTool ?? "-"}\u00d7${INC.worstFail} sid=${shortSessionId(sidTs)}
`);
        } catch {
        }
      }
      ctx.logger.info(`meow-memory: reflect sent as standalone turn (cue=${CUE}, need=${NEED}, incident=${INC.kinds.join(",") || "none"}, lastTool=${lastToolName ?? "none"})`);
    } else {
      if (reflectJob !== void 0) {
        reflectJob.status = "waiting";
        reflectJob.attempts = 1;
        writeBackgroundJob(getDb(ws, resolved.projectDir), "reflectresume", reflectJob);
      }
      ctx.logger.warn("meow-memory: reflect \u53D1\u9001\u5931\u8D25\uFF08\u672C\u8F6E\u4E0D\u53CD\u601D\uFF0C\u4E0B\u8F6E\u91CD\u8BD5\uFF09");
    }
    if (Date.now() - t0 > 20) perf(`turn-stopping slow ${Date.now() - t0}ms`);
  };
  const delegateRestore = /* @__PURE__ */ new Map();
  const MAX_DELEGATE_TRACKED = 512;
  const rememberOverride = (sid, main, route) => {
    if (sid === "unknown") {
      ctx.logger.info("meow-memory: delegate override skipped (session id unknown) \u2014 restore pairing not recorded (#114)");
      return;
    }
    const prev = delegateRestore.get(sid);
    if (prev === void 0) {
      delegateRestore.set(sid, { main, route });
    } else {
      const complete = (r) => r.provider !== void 0 && r.model !== void 0;
      delegateRestore.set(sid, { main: complete(prev.main) ? prev.main : complete(main) ? main : prev.main, route: prev.route });
    }
    while (delegateRestore.size > MAX_DELEGATE_TRACKED) {
      const oldest = delegateRestore.keys().next().value;
      if (oldest === void 0) break;
      delegateRestore.delete(oldest);
    }
  };
  if (resolved.delegate.modelSpec !== void 0) {
    const spec = resolved.delegate.modelSpec;
    const delegateEffort = resolved.delegate.effort;
    setMemoryTurnEnqueuedHook((agent) => {
      if (typeof agent.model?.select !== "function") return;
      const sid = sessionIdOfAgent(agent);
      const cur = mainRouteOf(agent.model.current() ?? {});
      const route = { provider: spec.provider ?? cur.provider, model: spec.model ?? cur.model };
      rememberOverride(sid, cur, route);
      agent.model.select(
        delegateEffort === "inherit" && cur.reasoningEffort !== void 0 ? { provider: route.provider, model: route.model, reasoningEffort: String(cur.reasoningEffort) } : delegateEffort !== void 0 && delegateEffort !== "inherit" ? { provider: route.provider, model: route.model, reasoningEffort: delegateEffort } : { provider: route.provider, model: route.model }
      );
      ctx.logger.info(`meow-memory: memory task turn \u2192 model override at turn entry ${route.provider}/${route.model}`);
    });
    ctx.on("agent/pre-step", async (payload, next) => {
      const agent = payload?.agent;
      if (agent === void 0 || typeof agent.model?.select !== "function") return next();
      if (agent.session?.header?.origin === "subagent") return next();
      const sel = payload.modelSelection;
      const sid = sessionIdOfAgent(agent);
      const events = sessionEventsOf(agent.session);
      if (isMemoryTaskTurn(events)) {
        const route = { provider: spec.provider ?? sel?.provider, model: spec.model ?? sel?.model };
        rememberOverride(sid, mainRouteOf(sel ?? {}), route);
        ctx.logger.info(`meow-memory: memory task turn \u2192 model override ${route.provider}/${route.model}${delegateEffort === void 0 ? " (effort stripped)" : ` (effort ${delegateEffort})`}`);
        agent.model.select(
          delegateEffort === "inherit" && sel?.reasoningEffort !== void 0 ? { provider: route.provider, model: route.model, reasoningEffort: String(sel.reasoningEffort) } : delegateEffort !== void 0 && delegateEffort !== "inherit" ? { provider: route.provider, model: route.model, reasoningEffort: delegateEffort } : { provider: route.provider, model: route.model }
        );
        return next();
      }
      const remembered = delegateRestore.get(sid);
      if (remembered === void 0) return next();
      delegateRestore.delete(sid);
      if (userSelectedAfterOverride(events, remembered.route)) return next();
      if (sel?.provider !== remembered.route.provider || sel?.model !== remembered.route.model) return next();
      ctx.logger.info(`meow-memory: restore main model ${remembered.main.provider}/${remembered.main.model} after memory task turn`);
      agent.model.select({
        provider: remembered.main.provider,
        model: remembered.main.model,
        ...remembered.main.reasoningEffort === void 0 ? {} : { reasoningEffort: remembered.main.reasoningEffort }
      });
      return next();
    });
    ctx.on("agent/request", async (payload, next) => {
      const config3 = await next();
      const agent = payload?.agent;
      if (agent === void 0 || typeof agent.model?.select === "function") return config3;
      if (agent.session?.header?.origin === "subagent") return config3;
      const sid = sessionIdOfAgent(agent);
      const events = sessionEventsOf(agent.session);
      if (isMemoryTaskTurn(events)) {
        const route = { provider: spec.provider ?? config3.provider, model: spec.model ?? config3.model };
        rememberOverride(sid, mainRouteOf(config3), route);
        ctx.logger.info(`meow-memory: memory task turn \u2192 model override ${spec.provider ?? "(inherit)"}/${spec.model ?? ""}${resolved.delegate.effort === void 0 ? " (effort stripped)" : ` (effort ${resolved.delegate.effort})`}`);
        const { reasoningEffort: _mainEffort, ...rest2 } = config3;
        return {
          ...rest2,
          ...spec.provider !== void 0 ? { provider: spec.provider } : {},
          ...spec.model !== void 0 ? { model: spec.model } : {},
          ...resolved.delegate.effort !== void 0 && resolved.delegate.effort !== "inherit" ? { reasoningEffort: resolved.delegate.effort } : resolved.delegate.effort === "inherit" && _mainEffort !== void 0 ? { reasoningEffort: String(_mainEffort) } : {}
        };
      }
      const remembered = delegateRestore.get(sid);
      if (remembered === void 0) return config3;
      delegateRestore.delete(sid);
      if (userSelectedAfterOverride(events, remembered.route)) return config3;
      if (config3.provider !== remembered.route.provider || config3.model !== remembered.route.model) return config3;
      ctx.logger.info(`meow-memory: restore main model ${remembered.main.provider}/${remembered.main.model} after memory task turn`);
      const { reasoningEffort: _inherited, ...rest } = config3;
      return { ...rest, provider: remembered.main.provider, model: remembered.main.model, ...remembered.main.reasoningEffort === void 0 ? {} : { reasoningEffort: remembered.main.reasoningEffort } };
    });
    ctx.logger.info(`meow-memory: model override armed for reflect/dream turns (${spec.provider ?? "(inherit)"}/${spec.model ?? ""}, effort ${resolved.delegate.effort ?? "stripped"} \u2014 #98: target model with undeclared reasoning efforts fails UNSUPPORTED_REASONING_EFFORT unless stripped; set delegate.effort to override)`);
  }
  const dreamSweepBlocked = (ws) => workspaceDisabled(ws) || isUntrustedMemoryWorkspace(ws);
  const stopDream = scheduleDream(ctx, resolved.dream, resolved.projectDir, windowIndex, signalDreamState, dreamSweepBlocked);
  ctx.logger.info(
    `meow-memory: dream scheduled (idle ${resolved.dream.idleMinutes}m, suppress ${resolved.dream.suppressWindows.map((w) => `${w.start}-${w.end}`).join(" ")} lead ${resolved.dream.suppressLeadMinutes}m, every ${resolved.dream.checkMinutes}m, tz ${resolved.dream.timeZone}, rules review ${resolved.dream.rulesReviewDays}d)`
  );
  const routeDisposers = [];
  let routeTimer = 0;
  const tryRegisterDreamRoutes = (attempt) => {
    const ws = ctx.get?.("webServer");
    if (ws !== void 0 && typeof ws.register === "function") {
      const gated = (handler) => authGateLazy(ctx, handler, {
        onDegraded: () => {
          ctx.logger.warn("meow-memory: connection \u670D\u52A1\u4E0D\u53EF\u7528\uFF0C/meow-memory/* \u8DEF\u7531\u964D\u7EA7\u4E3A\u73AF\u56DE fence\uFF08#78\uFF1A\u65E0 cookie \u8BA4\u8BC1\uFF0C\u8DE8\u7AD9\u8BFB\u5199\u4ECD\u5168\u6321\uFF09");
        }
      });
      const registerOne = (route) => {
        try {
          routeDisposers.push(ctx.effect(() => ws.register(route)));
        } catch (e) {
          ctx.logger.warn(`meow-memory: route ${route.path} \u6CE8\u518C\u5931\u8D25: ${e instanceof Error ? e.message : String(e)}`);
        }
      };
      registerOne({
        kind: "exact",
        path: "/meow-memory/dreamed-sessions",
        handler: gated((_req, res) => {
          void (async () => {
            try {
              const sessionPersistence = ctx.get?.("sessionPersistence");
              const sessions = typeof sessionPersistence?.list === "function" ? await sessionPersistence.list() : [];
              const states = collectDreamStates(sessions, resolved.projectDir);
              writeJson(res, 200, { sessionIds: states.dreamed, dreamingIds: states.dreaming });
            } catch (e) {
              writeJson(res, 500, { ok: false, error: e instanceof Error ? e.message : String(e) });
            }
          })();
        })
      });
      registerOne({
        kind: "exact",
        path: "/meow-memory/dream-events",
        handler: gated((req, res) => broadcast.handle(req, res))
      });
      registerOne({
        kind: "exact",
        path: "/meow-memory/skip-dreams",
        handler: gated((req, res) => {
          void (async () => {
            try {
              if (req.method === "POST") {
                const body = await readJsonBody(req);
                const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
                if (sessionId.length === 0) return writeJson(res, 400, { ok: false, error: "sessionId required" });
                let field = "dream";
                let value = body.skip === true;
                if (body.field !== void 0) {
                  if (body.field !== "dream" && body.field !== "inject" && body.field !== "write") {
                    return writeJson(res, 400, { ok: false, error: "field must be dream|inject|write" });
                  }
                  field = body.field;
                  value = body.value === true;
                }
                const ws2 = await resolveWorkspaceForSession(ctx, sessionId);
                if (ws2 === null) return writeJson(res, 404, { ok: false, error: "unknown session (no workspace)" });
                getDb(ws2, resolved.projectDir).setMemoryScopeField(sessionId, field, value);
                if (field === "dream") broadcast.broadcast(sessionId, value ? "skip" : "unskip");
                broadcast.broadcastScope(sessionId, field, value);
                ctx.logger.info(`meow-memory: memory scope ${field}=${value ? "on" : "off"} for ${shortSessionId(sessionId)}`);
                return writeJson(res, 200, { ok: true, field, value });
              }
              const workspaces = /* @__PURE__ */ new Set();
              for (const [, w] of windowIndex) {
                if (typeof w === "string" && w.length > 0) workspaces.add(w);
              }
              const ids = /* @__PURE__ */ new Set();
              const scopes = [];
              for (const w of workspaces) {
                if (!existsSync9(memoryDbPath(w, resolved.projectDir))) continue;
                try {
                  for (const sc of getDb(w, resolved.projectDir).listMemoryScopes()) {
                    scopes.push({ sessionId: sc.session_id, dream: sc.dream, inject: sc.inject, write: sc.write });
                    if (sc.dream) ids.add(sc.session_id);
                  }
                } catch {
                }
              }
              writeJson(res, 200, { sessionIds: [...ids], scopes });
            } catch (e) {
              writeJson(res, 500, { ok: false, error: e instanceof Error ? e.message : String(e) });
            }
          })();
        })
      });
      ctx.logger.info("meow-memory: dreamed-sessions snapshot + dream-events SSE + skip-dreams routes registered (behind auth gate)");
      return;
    }
    if (attempt < 20) {
      routeTimer = setTimeout(() => tryRegisterDreamRoutes(attempt + 1), 1e3);
    } else {
      ctx.logger.warn("meow-memory: webServer \u670D\u52A1 20s \u5185\u672A\u5C31\u7EEA\uFF0C\u4F1A\u8BDD\u5217\u8868 dream \u56FE\u6807\u6570\u636E\u8DEF\u7531\u672A\u6CE8\u518C");
    }
  };
  tryRegisterDreamRoutes(0);
  const commandDisposers = [];
  let commandTimer = 0;
  const tryRegisterDreamCommand = (attempt) => {
    const commands = ctx.get?.("commands");
    if (commands !== void 0 && typeof commands.register === "function") {
      try {
        commandDisposers.push(ctx.effect(() => commands.register(dreamCommandDefinition(ctx, resolved.projectDir, signalDreamState, () => resolved.dream.rulesReviewDays, workspaceDisabled, isUntrustedMemoryWorkspace))));
        ctx.logger.info("meow-memory: /dream user command registered");
      } catch (e) {
        ctx.logger.warn(`meow-memory: /dream \u547D\u4EE4\u6CE8\u518C\u5931\u8D25: ${e instanceof Error ? e.message : String(e)}`);
      }
      try {
        commandDisposers.push(ctx.effect(() => commands.register(trustCommandDefinition())));
        ctx.logger.info("meow-memory: /meow-trust user command registered");
      } catch (e) {
        ctx.logger.warn(`meow-memory: /meow-trust \u547D\u4EE4\u6CE8\u518C\u5931\u8D25: ${e instanceof Error ? e.message : String(e)}`);
      }
      return;
    }
    if (attempt < 20) {
      commandTimer = setTimeout(() => tryRegisterDreamCommand(attempt + 1), 1e3);
    } else {
      ctx.logger.warn("meow-memory: commands \u670D\u52A1 20s \u5185\u672A\u5C31\u7EEA\uFF0C/dream \u7528\u6237\u547D\u4EE4\u672A\u6CE8\u518C\uFF08memory_dream \u5DE5\u5177\u4E0D\u53D7\u5F71\u54CD\uFF09");
    }
  };
  tryRegisterDreamCommand(0);
  ctx.on("dispose", () => {
    for (const dispose of toolDisposers) {
      try {
        dispose();
      } catch {
      }
    }
    for (const dispose of routeDisposers) {
      try {
        dispose();
      } catch {
      }
    }
    for (const dispose of commandDisposers) {
      try {
        dispose();
      } catch {
      }
    }
    clearTimeout(routeTimer);
    clearTimeout(commandTimer);
    stopDream();
    disposeDreamHeartbeats();
    broadcast.dispose();
  });
}
function writeJson(res, status, body) {
  try {
    const r = res;
    r.writeHead?.(status, { "content-type": "application/json" });
    r.end?.(JSON.stringify(body));
  } catch {
  }
}
function readJsonBody(req, maxBytes = 65536) {
  return new Promise((resolve2, reject) => {
    const r = req;
    const chunks = [];
    let size = 0;
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    r.on?.("data", (chunk) => {
      if (settled) return;
      const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      size += buf.length;
      if (size > maxBytes) {
        // [local-patch 2026-12-11 P3-14] 超限只 reject 的话，慢速大 body 仍会把字节全灌进来，
        // 一条连接能长时间占住 socket 与内存。这里立刻断链（写侧收到 RST），后续 data 直接丢。
        fail(new Error("request body too large"));
        try {
          r.destroy?.();
        } catch {}
        return;
      }
      chunks.push(buf);
    });
    r.on?.("end", () => {
      if (settled) return;
      settled = true;
      if (chunks.length === 0) {
        resolve2({});
        return;
      }
      try {
        resolve2(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (e) {
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    });
    r.on?.("error", (e) => fail(e instanceof Error ? e : new Error(String(e))));
  });
}
async function resolveWorkspaceForSession(ctx, sessionId) {
  const direct = windowIndex.get(sessionId);
  if (typeof direct === "string" && direct.length > 0) return direct;
  try {
    const sp = ctx.get?.("sessionPersistence");
    const sessions = typeof sp?.list === "function" ? await sp.list() : [];
    const hit = sessions.map(headerOf).find((h) => h.id === sessionId);
    if (hit && typeof hit.cwd === "string" && hit.cwd.length > 0) {
      windowIndex.set(sessionId, hit.cwd);
      persistWindowIndex();
      return hit.cwd;
    }
  } catch {
  }
  return null;
}
var windowIndex = /* @__PURE__ */ new Map();
function loadWindowIndex(dir = ".dsh-meow", indexFile = join9(activeHomeDir(), "window-index.json")) {
  const workspaces = /* @__PURE__ */ new Set();
  try {
    const merged = JSON.parse(readFileSync8(indexFile, "utf8"));
    for (const [sid, ws] of Object.entries(merged)) {
      if (typeof ws === "string" && ws.length > 0) {
        windowIndex.set(sid, ws);
        workspaces.add(ws);
      }
    }
  } catch {
  }
  for (const ws of workspaces) {
    if (!existsSync9(ws) || !existsSync9(memoryDbPath(ws, dir))) continue;
    try {
      for (const w of getDb(ws, dir).listWindows()) {
        if (typeof w.workspace === "string" && w.workspace.length > 0) windowIndex.set(w.session_id, w.workspace);
      }
    } catch {
    }
  }
}
function persistWindowIndex() {
  const indexFile = join9(activeHomeDir(), "window-index.json");
  try {
    mkdirSync6(dirname6(indexFile), { recursive: true });
    let merged = {};
    try {
      merged = JSON.parse(readFileSync8(indexFile, "utf8"));
    } catch {
    }
    for (const [sid, ws] of windowIndex) merged[sid] = ws;
    writeFileSync5(indexFile, JSON.stringify(merged), "utf8");
  } catch {
  }
}
// 给 memory_search 用的入口：一次检索不阻塞在「建向量」上。
// [0.24.6] 原来这里只排一次、整库预热到底：`denseWarmPromise === null` 是**每进程**只排一次的闸门，
// 于是两个坑同时存在——①会话里新写的记忆永远拿不到向量，语义检索对它们彻底失明，直到重启；
// ②整库预热在 2,685 条的库上要跑几分钟，而 `denseSaveCache` 只在末尾落一次盘，中途退出全白干。
// 现在改成「每次检索顺手推一小步」：一小批（默认 64 条）、落了盘才算数、下次检索再来一批。
// 预热失败也不影响本次结果——这条路上任何一环坏掉，退回去的答案都必须是词法原样。
let denseWarmBusy = false;
let denseWarmCheckedAt = 0;
const denseWarmStat = { ticks: 0, embedded: 0, lastAt: 0, skipped: 0 };
// [macro-fusion 0.5.0 · P1] 词法这一路换成 searchAdaptive：听不懂时再按「碎片 → 整词」的桥听一遍。
// 稠密这一路只要接上了就用它的融合结果（FUSION 已经做了词法+稠密的取舍），接不上则整条路走词法。
async function rankForSearch(query, docs, opts = {}) {
  // [macro-fusion 0.6.0 · P1] 产品入口默认开「规模自适应 idf」：库越大越容易把正解淹掉，
  // 这一层专治那个。引擎里自带规模闸门（N<300 时 λ 恒 0，逐位不变），所以小库零风险；
  // 要退回 0.5.0 的老行为，调用时传 `adaptiveIdf:false`，不用改代码也不用改配置。
  const o = opts.adaptiveIdf === false ? opts : { ...opts, adaptiveIdf: true };
  if (denseDisabled()) return searchAdaptive(query, docs, o);
  let fused = null;
  try { fused = await searchHybrid(query, docs, o); } catch { fused = null; }
  if (denseRt.state !== 'off') denseWarmKick(docs, opts);
  return fused ?? searchAdaptive(query, docs, o);
}

// ═══════════════════════ [macro-fusion 0.2.154] 稠密向量：可选的一路 ═══════════════════════
// 为什么是「可选」而不是「多一路信号就更准」：实测（bge-small-zh-v1.5，gold 40 条）
// 纯稠密在照抄池只有 0.689–0.711，输给 bm25 的 0.911——它抓不住精确术语；但换说法池它
// 能从 0.500 抬到 0.643。两个池的结论只有一条能同时成立：融合，而且稠密的权重必须小。
// RRF(k=60, 词法 1 : 稠密 0.25) 是实测的甜点：照抄 0.911→0.933，换说法 0.500→0.571。
// 依赖不许硬要：没有 @huggingface/transformers、没有本地模型目录、模型加载失败——
// 任何一种都静悄悄退回纯词法，一次警告都不打（打警告等于每轮都花 token 说同一件事）。
// 关掉稠密的总开关（MEOW_DENSE=0）：库里那套向量可以留在磁盘上，但这一进程只走词法。
// 三处入口（rankForSearch / denseRank / denseWarm）都必须认这一个开关——
// 只认一处会让「关掉了却还在算」，排查时看到的结果就成了谎话。
function denseDisabled() {
  return typeof process !== 'undefined' && String(process.env?.MEOW_DENSE ?? '') === '0';
}
const DENSE_RRF_K = 60;
// 实测定标（逐条编码，与 denseWarm 同口径）：w=0.10 时照抄 0.911 / 换说法 0.571/0.786/0.685；
// w=0.25 时照抄 0.933 / 换说法 0.571/0.786/0.702，且照抄池里原本正确的第 1 条一条都没掉。
// 两个池同时不劣化才算升级——准确率不能靠「换一批对、换一批错」。
const DENSE_WEIGHT_DEFAULT = 0.25;
// [0.22.8] 并票的候选深度：从 30 提到 100。稠密那边本来就把每条记忆的余弦都算完了
// （`scored` 是整库），这里限的只是「有多少条能拿到并票的那一票」。
// 中文 LoCoMo 1,531 题实测（dense 开、rerank 关、k=20）：
//   深度 30  hit@1 0.3860 / hit@3 0.5879 / hit@5 0.6734 / hit@10 0.7583 / MRR 0.5089
//   深度 100 hit@1 0.3899 / hit@3 0.5957 / hit@5 0.6858 / hit@10 0.7740 / MRR 0.5153
//   深度 300 hit@1 0.3899 / hit@3 0.5950 / hit@5 0.6904 / hit@10 0.7720 / MRR 0.5154
// 100 与 300 打平 → 拐点在 100，再深只是多算。开放域那档从 0.1910 涨到 0.2135（+2.25pp），
// 正是「第二证据排在 30 名之后」的那批题。深度 30 的旧读数仍在 `--dense-top=30` 里可复现。
const DENSE_TOP_DOCS = 100;
// [0.24.3] 配额融合的两个数：前 DENSE_QUOTA_HEAD 名不动（hit@1 的护栏），其后留
// DENSE_QUOTA_SEATS 个座给「稠密很确定、词法没进前排」的候选。理由见 fuseDenseHits 里的注释。
const DENSE_QUOTA_HEAD = 12;
const DENSE_QUOTA_SEATS = 8;
// 旋钮归一到一个纯函数，判据才能在不装模型的情况下钉住默认值（探针 D26/D27）。
function denseFuseDepth(opts = {}) {
  const n = Number(opts.denseTop);
  return Number.isFinite(n) ? n : DENSE_TOP_DOCS;
}
// 一次只编一条：批编码在 transformers.js 里会按批内最长补 padding，实测同一段文字
// 「单独编」与「16 条一批编」的向量最大差 0.015——近分带足够翻名次，而且同一条记忆会因为
// 「库里还有谁」而拿到不同向量。宁可慢三倍，也要让向量只取决于它自己（缓存才有意义）。
const DENSE_BATCH = 1;
const DENSE_MODULE_ENV = 'MEOW_VEC_MODULE';
const DENSE_MODEL_ENV = 'MEOW_VEC_MODEL_DIR';
const DENSE_CACHE_ENV = 'MEOW_VEC_CACHE';
let denseRt = { state: 'unloaded', err: null, extractor: null, model: '', dim: 0, loadedAt: 0 };
const denseVecs = new Map();
const denseCacheMeta = { path: null, model: '', dim: 0, dirty: false, loaded: false, written: 0 };
// [0.24.4 · 缓存上限] 向量缓存按「内容指纹」存，改一条记忆就多一个键，删掉的条目也留在文件里：
// 本机 2,685 条的库养出了 12,095 条向量 / 31.8MB 的 `dense-cache.json`（4.5 倍冗余），
// 而这份文件每次会话都要读进来 JSON.parse 一遍（实测 67ms 读+解析、14ms 解码、23.6MB 常驻）。
// 无上限的缓存不是缓存，是慢性泄漏——半年后它会变成几百 MB，并且用户完全看不见。
// 所以给一条水位线：超过 cap 条就按「最近一次写入/命中」留最新的那批（LRU），其余丢掉落盘。
// MEOW_VEC_CACHE_MAX 可改（0 或 off = 不限）；默认 12,000 条 ≈ 33MB——按 2.75KB/条算，
// 约等于 4,000 条库的两倍余量，够「一个 DSH_HOME 下几个工作区共用一份」用。
const DENSE_CACHE_MAX_ENV = 'MEOW_VEC_CACHE_MAX';
const DENSE_CACHE_MAX_DEFAULT = 12000;
function denseCacheMax() {
  const raw = String(process.env?.[DENSE_CACHE_MAX_ENV] ?? '').trim();
  if (raw === '') return DENSE_CACHE_MAX_DEFAULT;
  if (raw === '0' || raw.toLowerCase() === 'off') return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DENSE_CACHE_MAX_DEFAULT;
}
// key → 最近一次「写进缓存 / 被检索用到」的时刻（ms）。没有时间戳的老键按 1 处理，
// 也就是「最老的先走」——升级那一刻超限的话，丢掉的正是无从判断年龄的那批。
const denseUsed = new Map();
// 纯函数：算「该丢哪些键」。返回空数组＝不用丢。判据直接对着它写，不必真起一次推理。
function densePrunePlan(vecs, used, cap) {
  if (!(cap > 0) || !vecs || typeof vecs.size !== 'number' || vecs.size <= cap) return [];
  const keys = [...vecs.keys()];
  keys.sort((a, b) => {
    const d = (used?.get(b) ?? 0) - (used?.get(a) ?? 0);
    if (d !== 0) return d;
    return a < b ? -1 : a > b ? 1 : 0;
  });
  return keys.slice(cap);
}

function fnv1aOf(str, seed) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i) & 255;
    h = Math.imul(h, 16777619) >>> 0;
    h ^= (str.charCodeAt(i) >>> 8) & 255;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}
// 逐条的向量缓存键：id + 正文/标题/关键词全文。改一个字就换键，旧向量留着自己老死。
function denseHashOf(str) {
  const t = String(str ?? '');
  return fnv1aOf(t, 2166136261).toString(16).padStart(8, '0') + fnv1aOf(t, 16777619).toString(16).padStart(8, '0') + '.' + t.length.toString(16);
}
// 进向量的文本只用「标题 + 正文」：关键词是标签不是正文（0.2.152 刚把它从词法语料里拆出来），
// 稠密这边同理——把标签拼进去会把一条短结论的向量拉向它的标签，实测换说法池从 0.643 掉到 0.571。
function denseTextOf(d) {
  return [String(d?.title ?? ''), String(d?.content ?? '')].filter((x) => x.length > 0).join('\n');
}
function denseKeyOf(d) {
  return denseHashOf(String(d?.id ?? '') + '\u0001' + denseTextOf(d));
}
// 零配置发现顺序：显式 → 环境变量 → 记忆家目录下的几个常规位置。
// 「用户把模型文件夹丢进 memory home 就能用」比「先教他配环境变量」重要得多。
function denseModelDir(opts) {
  const explicit = opts?.modelDir ?? (typeof process !== 'undefined' ? process.env?.[DENSE_MODEL_ENV] : void 0);
  if (typeof explicit === 'string' && explicit.trim().length > 0) return explicit.trim();
  try {
    const home = activeHomeDir();
    if (typeof home !== 'string' || home.length === 0) return '';
    return '';
  } catch { return ''; }
}
function denseModelCandidates(opts) {
  const explicit = opts?.modelDir ?? (typeof process !== 'undefined' ? process.env?.[DENSE_MODEL_ENV] : void 0);
  if (typeof explicit === 'string' && explicit.trim().length > 0) return [explicit.trim()];
  const out = [];
  try {
    const home = activeHomeDir();
    if (typeof home === 'string' && home.length > 0) {
      out.push(home + '/dense-model', home + '/models/bge-small-zh-v1.5', home + '/dense/models/bge-small-zh-v1.5');
    }
  } catch { /* 家目录拿不到就只剩显式路径 */ }
  // [0.22.7] 第三条：DSH 自己的数据目录（`DSH_HOME`，默认 `~/.dsh`）。
  // 为什么是它：装配式插件把「库」与「模型」都归到 `<DSH_HOME>/macro-memory/` 下，
  // 而引擎的 `activeHomeDir()` 是**另一套**家目录（默认 `~/.dsh-meow`）。两者不一致时，
  // 用户明明把 48MB 模型放在插件数据目录里，引擎却在别处找——报错只说「候选目录里没有 config.json」，
  // 用户看到的就是「语义检索配了没用」。这一条把「插件数据目录」补进候选，零配置可用。
  try {
    // [0.24.5] DSH 根不能只认环境变量：profile 里跑时宿主未必传 `DSH_HOME`，而代码自己的
    // 路径已经把答案写着（`<X>/vendor/...` / `<X>/profiles/...`）。零环境实测：这一条缺了，
    // 装机树的模块能借到、模型却一条候选都落不在 DSH_HOME 下，于是 `ready` 又退回 `off`。
    const dsh = dshHomeFromSelf(dirname(fileURLToPath(import.meta.url)))
      ?? (String(process.env?.DSH_HOME ?? '').trim() || join(homedir(), '.dsh'));
    if (dsh.length > 0) {
      out.push(join(dsh, 'macro-memory', 'models', 'bge-small-zh-v1.5'), join(dsh, 'macro-memory', 'models'));
      // 装配式布局的另一种写法：模型躺在 storage 位下（本机 `DSH_HOME/storages/meow-memory/models`）。
      out.push(join(dsh, 'storages', 'meow-memory', 'models', 'bge-small-zh-v1.5'), join(dsh, 'storages', 'meow-memory', 'models'));
      out.push(join(dsh, 'storages', 'macro-memory', 'models', 'bge-small-zh-v1.5'), join(dsh, 'storages', 'macro-memory', 'models'));
    }
  } catch { /* 拿不到 DSH 根就跳过这几条 */ }
  // [0.22.7] 用户级共享模型库：装一次、全机可用。
  // 为什么必须补这一条：`activeHomeDir()` 是引擎的 projectDir，默认 `.dsh-meow` **相对工作区**。
  // 于是 48MB 的 bge-small-zh 落在 `<工作区>/.dsh-meow/models/`——用户换项目就得重新下一遍，
  // 而「装不上」的表现是 `denseStatus().state === 'off'`，静默退回纯词法，用户只会觉得「语义检索没什么用」。
  // 共享位与插件侧重排（`lib/rerank/provider.js` 的 `sharedModelRoot`）**同一位置**：两个模型放一起，
  // 用户想手动搬家只搬一个目录。显式 `MEOW_VEC_MODEL_DIR` 仍然最优先，指哪用哪。
  try {
    const shared = typeof process !== 'undefined' ? String(process.env?.MEOW_MODEL_HOME ?? '').trim() : '';
    const localApp = typeof process !== 'undefined' ? String(process.env?.LOCALAPPDATA ?? '').trim() : '';
    const root = shared.length > 0 ? shared
      : (typeof process !== 'undefined' && process.platform === 'win32' && localApp.length > 0
        ? join(localApp, 'dsh-macro-memory', 'models')
        : join(homedir(), '.cache', 'dsh-macro-memory', 'models'));
    if (root.length > 0) out.push(root + '/bge-small-zh-v1.5', root + '/dense-model');
  } catch { /* 共享位算不出来就算了，显式与家目录两条照旧 */ }
  return out;
}
function denseCachePath(opts) {
  const v = opts?.vecCachePath ?? (typeof process !== 'undefined' ? process.env?.[DENSE_CACHE_ENV] : void 0);
  if (typeof v === 'string' && v.trim().length > 0) return v.trim();
  try {
    const home = activeHomeDir();
    if (typeof home === 'string' && home.length > 0) return home + '/dense-cache.json';
  } catch { /* 没有家目录就不落盘，只留内存 */ }
  return '';
}

// [0.24.5 · 依赖发现] 「可选依赖没装」不等于「语义检索不能用」。
//
// 实测（本机）三棵树：装机树 `vendor/dsh-macro-memory` 里有 `@huggingface/transformers`，
// 而 profile 安装树 `profiles/desktop/node_modules/dsh-macro-memory` 只装了 `@deepseek-ai/*`——
// 因为 transformers/onnxruntime 在 package.json 里是 **optionalDependencies**。于是同一台机器上，
// 一份插件能跑语义、另一份 `denseStatus().err` 只有一句「Cannot find package」，用户看到的是
// 「我明明装了依赖」。所以按已知位置挨个试，试到能 import 为止；报错也要把「试过哪几处」写出来。
const DENSE_HF_SEGMENTS = ['node_modules', '@huggingface', 'transformers', 'dist', 'transformers.node.mjs'];
// Windows 盘符大小写、结尾斜杠都能把人绊倒，这里统一折成小写去尾再比前缀；前缀必须停在目录边界上，
// 免得 `D:/dsh-home2` 被当成 `D:/dsh-home` 的子目录。
function underDir(child, parent) {
  const norm = (p) => String(p ?? '').replace(/[\\/]+/g, '/').replace(/(?<!^[A-Za-z]:)\/+$/, '').toLowerCase();
  const c = norm(child);
  const p = norm(parent);
  if (c.length === 0 || p.length === 0) return false;
  return c === p || c.startsWith(p.endsWith('/') ? p : p + '/');
}
// 从「自己住在哪儿」倒推 DSH 根：`<X>/vendor/dsh-macro-memory/...` 与
// `<X>/profiles/<名字>/node_modules/dsh-macro-memory/...` 都把 `<X>` 写死在路径里了。
// 认不出来就返回 undefined，让调用方退回 `DSH_HOME` 或 `~/.dsh`——不猜。
function dshHomeFromSelf(self) {
  const p = String(self ?? '').replace(/[\\/]+/g, '/');
  if (p.length === 0) return void 0;
  const lower = p.toLowerCase();
  for (const marker of ['/vendor/dsh-macro-memory', '/profiles/']) {
    const at = lower.indexOf(marker);
    if (at <= 0) continue;
    if (marker === '/profiles/' && !/\/node_modules\/dsh-macro-memory(\/|$)/.test(lower.slice(at))) continue;
    return p.slice(0, at);
  }
  return void 0;
}
function denseModuleCandidates(opts) {
  const explicit = opts?.vecModule ?? (typeof process !== 'undefined' ? process.env?.[DENSE_MODULE_ENV] : void 0);
  if (typeof explicit === 'string' && explicit.trim().length > 0) return [explicit.trim()];
  const out = ['@huggingface/transformers'];
  const add = (root) => {
    if (typeof root !== 'string' || root.length === 0) return;
    const spec = root.replace(/[\\/]+$/, '') + '/' + DENSE_HF_SEGMENTS.join('/');
    if (!out.includes(spec)) out.push(spec);
  };
  // ① 引擎自己往上三层：`<插件根>/node_modules/...`（仓库态与装机树同构，装机树里通常就在这）。
  let self = '';
  try {
    self = dirname(fileURLToPath(import.meta.url));
    add(join(self, '..', '..', '..'));
  } catch { /* 拿不到自身路径就跳过这一条 */ }
  // ② 装在 DSH_HOME 下的那份，才允许去借 DSH_HOME 里别的插件树：同一台机器上
  //    `vendor/dsh-macro-memory` 有依赖、`profiles/.../dsh-macro-memory` 没装依赖是常态，
  //    借过来就能跑。反过来，仓库里跑测试时这里必须**一条都不加**——否则读数取决于
  //    「这台机器有没有装插件」，尺子就不纯了（实测仓库树曾因此从 off 变 ready）。
  //
  //    DSH_HOME 不能只认环境变量：宿主进程未必把 `DSH_HOME` 传给插件（profile 里跑时
  //    实测就没有），而路径本身已经把答案写着了——`<X>/vendor/dsh-macro-memory` 与
  //    `<X>/profiles/<名字>/node_modules/dsh-macro-memory` 里的 `<X>` 就是 DSH 根。
  const home = dshHomeFromSelf(self) ?? dshHomeDir();
  if (self.length > 0 && underDir(self, home)) {
    add(join(home, 'vendor', 'dsh-macro-memory'));
    // ③ 插件数据目录：用户按 README 把依赖装到模型旁边的那条路。
    add(join(home, 'macro-memory'));
  }
  return out;
}

// [0.30.0] 下载补完后的「再试一次」：denseLoad 失败会记住 state='off' 且不再重试，而模型是**后台**
// 下的——第一次检索很可能比下载先到，进程就永远停在 off 上（用户看到的还是「中文一般」）。
// 只清 off：unloaded/loading/ready 一律不动（ready 时重置会把已加载的 extractor 丢给 GC）。
function denseReset() {
  if (denseRt.state !== 'off') return false;
  denseRt = { state: 'unloaded', err: null, extractor: null, model: '', dim: 0, loadedAt: 0 };
  return true;
}
function denseStatus() {
  return {
    state: denseRt.state,
    err: denseRt.err,
    model: denseRt.model,
    dim: denseRt.dim,
    vecs: denseVecs.size,
    cache: denseCacheMeta.path,
    cacheMax: denseCacheMax(),
    cacheLoaded: denseCacheMeta.loaded,
    cacheDirty: denseCacheMeta.dirty,
    // [0.24.5] 候选目录别塞进报错正文：真机上那是十来条绝对路径，检索回执会变成一张地图，
    // 而且路径里带着历史插件名，读者先看到的是「meow-memory」而不是「模型没就绪」。要排错来这里取。
    modelDirs: denseModelCandidates(),
    // [0.24.6] 预热进度也要能看见：只报「有没有向量」等于只报终点，报进度才知道它在往前走。
    // batch=0 表示自动预热被 MEOW_DENSE_WARM_BATCH 关了；ticks/embedded 只在进程内有意义。
    warm: {
      batch: denseWarmBatch(),
      busy: denseWarmBusy,
      ticks: denseWarmStat.ticks,
      embedded: denseWarmStat.embedded,
      skipped: denseWarmStat.skipped,
      lastAt: denseWarmStat.lastAt
    }
  };
}

// [0.22.6 · P0-1] 「这一趟稠密到底出没出手」必须留痕。
//
// 为什么需要：searchHybrid 有七条返回路径，其中五条是「稠密没参与」，而它们全都安静返回词法结果。
// denseStatus() 只说「模型装没装」——装在、也在跑，但这一条中文问句因为覆盖度够高被闸门挡在门外，
// 从 status 上完全看不出来。用户看到的是「我配了语义检索」，实际那次是纯词法，回执一个字不提。
// 0.22.2 已经给重排补过同一课（rerankDegradeNote），这里是稠密那一半。
//
// arm 的七个取值都对应上面那七条路径，命名跟着判据走，别改成 a/b/c：
//   off       调用方显式 dense:false（用户自己关的，回执不说）
//   off-env   MEOW_DENSE=0（同上，用户自己的选择）
//   gate-en   问句非中文，语言门整段跳过（index.js:15457）
//   not-ready 稠密没就绪 / 没模型 / 编码抛错，denseRank 交了 null 或空
//   rescue    覆盖度过低，走了兜底补位
//   fuse-off  调用方显式 denseFuse:false（用户自己关的）
//   confident 词法有把握（cover ≥ 门槛），稠密不许插话——设计如此
//   fuse      真并票了
var denseCall = { query: '', arm: '', cover: null };
function denseCallInfo() {
  return { query: denseCall.query, arm: denseCall.arm, cover: denseCall.cover };
}

function clearDenseCache() {
  const n = denseVecs.size;
  denseVecs.clear();
  denseUsed.clear();
  denseCacheMeta.loaded = false;
  denseCacheMeta.dirty = false;
  return n;
}

function denseDecode(b64, dim) {
  try {
    const buf = Buffer.from(String(b64), 'base64');
    if (buf.byteLength !== dim * 4) return null;
    return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  } catch { return null; }
}
function denseEncode(v) {
  return Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64');
}

async function denseLoadCache(opts) {
  const p = denseCachePath(opts);
  if (p === '' || denseCacheMeta.loaded) return;
  denseCacheMeta.loaded = true;
  denseCacheMeta.path = p;
  try {
    const fs = await import('node:fs');
    if (!fs.existsSync(p)) return;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    // 模型换了（名字或维度不同）→ 整份作废：不同模型的向量互相点乘是没有意义的数字。
    if (String(raw?.model ?? '') !== denseRt.model || Number(raw?.dim ?? 0) !== denseRt.dim) return;
    denseCacheMeta.model = denseRt.model;
    denseCacheMeta.dim = denseRt.dim;
    const items = raw?.items ?? {};
    const used = raw?.used ?? null;
    let n = 0;
    for (const [k, b64] of Object.entries(items)) {
      const v = denseDecode(b64, denseRt.dim);
      if (v !== null) {
        denseVecs.set(k, v);
        // 文件里带时刻就是真的（秒级）；老文件没有这一栏 → 按 1ms 记为「最老」。
        const at = Number(used?.[k] ?? 0);
        denseUsed.set(k, Number.isFinite(at) && at > 0 ? at * 1000 : 1);
        n++;
      }
    }
    denseCacheMeta.written = n;
  } catch { /* 缓存坏了等于没有缓存，不该让检索跟着坏 */ }
}

async function denseSaveCache() {
  if (!denseCacheMeta.dirty || denseCacheMeta.path === '') return false;
  let tmp = '';
  let fsMod = null;
  try {
    fsMod = await import('node:fs');
    // 先按水位线清一遍：超限时只留最近的 cap 条（这也是唯一会让缓存变小的时刻）。
    const drop = densePrunePlan(denseVecs, denseUsed, denseCacheMax());
    for (const k of drop) {
      denseVecs.delete(k);
      denseUsed.delete(k);
    }
    const items = {};
    const used = {};
    for (const [k, v] of denseVecs) {
      items[k] = denseEncode(v);
      const at = denseUsed.get(k);
      if (typeof at === 'number' && at > 1) used[k] = Math.round(at / 1000);
    }
    const body = JSON.stringify({ model: denseRt.model, dim: denseRt.dim, used, items });
    // [local-patch 2026-12-17 P486] 两个进程可能同时保存同一份 dense-cache.json：
    // 固定 `.tmp` 会让后写覆盖/移走前者，导致其中一侧 rename ENOENT。临时名必须各自唯一。
    tmp = `${denseCacheMeta.path}.${process.pid}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 10)}.tmp`;
    fsMod.writeFileSync(tmp, body);
    fsMod.renameSync(tmp, denseCacheMeta.path);
    tmp = '';
    denseCacheMeta.dirty = false;
    denseCacheMeta.written = denseVecs.size;
    return true;
  } catch {
    if (tmp !== '' && fsMod !== null) {
      try { fsMod.unlinkSync(tmp); } catch { /* 已被别的写者/系统清掉就算了 */ }
    }
    return false;
  }
}

// 加载顺序就是「容错顺序」：先看模型目录在不在（最常见的失败），再动态 import（第二常见）。
// 任何一步失败都落成 state='off' 并记住原因，之后不再重试——每次检索都重试等于每轮付一次超时的代价。
async function denseLoad(opts = {}) {
  if (denseRt.state !== 'unloaded') return denseRt;
  denseRt.state = 'loading';
  try {
    const candidates = denseModelCandidates(opts);
    if (candidates.length === 0) throw new Error('未配置模型目录（' + DENSE_MODEL_ENV + '）');
    const fs = await import('node:fs');
    const pathMod = await import('node:path');
    const dir = candidates.find((c) => fs.existsSync(pathMod.join(c, 'config.json')));
    if (dir === void 0) throw new Error('模型目录没找到：试过 ' + candidates.length + ' 处，都没有 config.json（指路用 ' + DENSE_MODEL_ENV + '，候选清单见 denseStatus().modelDirs）');
    // [0.24.5] 按候选挨个试；每一条失败都留着，报错时把「试过哪几处」一起交出去。
    const specs = denseModuleCandidates(opts);
    const tried = [];
    let mod = null;
    for (const spec of specs) {
      // [macro-fusion 0.2.169] 「带斜杠就是路径」这个判据把 scoped 包名一起判死了：
      // `@huggingface/transformers` 里有 "/"，于是被拼成 `file:///@huggingface/transformers`，
      // 动态 import 报 `File URL path must be absolute`——这个错被 catch 成 state='off'，
      // 于是稠密通道在本机**从未真正加载过一次**（denseStatus() 一直是 unloaded/off，
      // 0.2.154 的闸门、0.2.166 的兜底全都在空转，而且一声不响）。
      // 只有「真的像路径」的才按路径处理：file: 前缀、./ ../ 开头、盘符、或以 / 开头的绝对路径。
      const asPath = spec.startsWith('file:') || spec.startsWith('.') || spec.startsWith('/') || /^[A-Za-z]:[\\/]/.test(spec);
      try {
        const got = asPath
          ? await import(spec.startsWith('file:') ? spec : 'file:///' + spec.replace(/\\/g, '/'))
          : await import(spec);
        if (typeof (got?.pipeline ?? got?.default?.pipeline) === 'function') { mod = got; break; }
        tried.push(spec + '（模块里没有 pipeline）');
      } catch (e) {
        tried.push(spec + '（' + String(e?.message ?? e).slice(0, 120) + '）');
      }
    }
    if (mod === null) throw new Error('找不到可用的 @huggingface/transformers，试过 ' + tried.length + ' 处：' + tried.join(' | '));
    const pipe = mod?.pipeline ?? mod?.default?.pipeline;
    const env = mod?.env ?? mod?.default?.env;
    if (typeof pipe !== 'function' || env === void 0) throw new Error('模块里没有 pipeline/env');
    env.allowRemoteModels = false;  // 离线优先：宁可退回词法，也不在检索里等一个下载
    env.allowLocalModels = true;
    env.localModelPath = pathMod.dirname(dir) + pathMod.sep;
    const model = pathMod.basename(dir);
    const dtype = typeof opts?.dtype === 'string' ? opts.dtype : 'q8';
    const extractor = await pipe('feature-extraction', model, { dtype });
    const dim = Number(extractor?.model?.config?.hidden_size) || Number(opts?.dim) || 0;
    if (!(dim > 0)) throw new Error('拿不到向量维度');
    denseRt = { state: 'ready', err: null, extractor, model: model + '#' + dtype, dim, loadedAt: Date.now() };
    await denseLoadCache(opts);
  } catch (e) {
    denseRt = { state: 'off', err: String(e?.message ?? e), extractor: null, model: '', dim: 0, loadedAt: Date.now() };
  }
  return denseRt;
}

async function denseEmbed(texts, opts = {}) {
  const rt = await denseLoad(opts);
  if (rt.state !== 'ready' || texts.length === 0) return null;
  const out = await rt.extractor(texts, { pooling: 'mean', normalize: true });
  const dims = Array.isArray(out?.dims) ? out.dims : null;
  const data = out?.data ?? null;
  if (dims === null || data === null) return null;
  const dim = dims[dims.length - 1];
  const rows = dim > 0 ? Math.floor(data.length / dim) : 0;
  if (rows !== texts.length) return null;
  const vecs = [];
  for (let i = 0; i < rows; i++) vecs.push(data.slice(i * dim, (i + 1) * dim));
  return vecs;
}

function denseDot(a, b) {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i] * b[i];
  return s;
}

// [0.24.6] 自动预热的两个数：一小批多少条、两次「有没有新活」之间隔多久。
// 为什么是 64：实测单条编码 12ms（本机 q8/512 维），64 条 ≈ 0.8s 后台活儿——一次检索顺手推完
// 一批，用户感觉不到；而整库（12,000 条向量上限）分 188 次检索铺完，每次落一次盘，中途退出不白干。
// 0 或 off = 关掉「自动预热」，只保留显式 denseWarm（判据与 bench 要能拿它当对照组）。
const DENSE_WARM_BATCH_ENV = 'MEOW_DENSE_WARM_BATCH';
const DENSE_WARM_BATCH_DEFAULT = 64;
const DENSE_WARM_CHECK_MS = 2000;
function denseWarmBatch() {
  const raw = String(process.env?.[DENSE_WARM_BATCH_ENV] ?? '').trim();
  if (raw === '') return DENSE_WARM_BATCH_DEFAULT;
  if (raw === '0' || raw.toLowerCase() === 'off') return 0;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(512, Math.floor(n));
}
// 纯函数：从 docs 里挑「还没有向量」的前 cap 条（按入参顺序，键去重）。
// 抽出来是为了判据能直接量策略——真起一次推理要装模型、预热几十秒，探针付不起。
function denseWarmPlan(docs, vecs, cap) {
  const list = Array.isArray(docs) ? docs : [];
  const limit = Number(cap);
  if (!Number.isFinite(limit) || limit <= 0) return [];
  const seen = new Set();
  const todo = [];
  for (const d of list) {
    if (todo.length >= limit) break;
    const key = denseKeyOf(d);
    if (seen.has(key)) continue;
    seen.add(key);
    if (vecs !== null && typeof vecs?.has === 'function' && vecs.has(key)) continue;
    todo.push({ key, text: denseTextOf(d) });
  }
  return todo;
}
// 后台一小步：编码、落盘、记账。失败静默（下一次检索再来）。
async function denseWarmTick(docs, opts = {}) {
  const cap = denseWarmBatch();
  if (cap <= 0) return { state: 'idle', embedded: 0, pending: 0 };
  const rt = await denseLoad(opts);
  if (rt.state !== 'ready') return { state: rt.state, err: rt.err, embedded: 0, pending: 0 };
  const todo = denseWarmPlan(Array.isArray(docs) ? docs : [], denseVecs, cap);
  let embedded = 0;
  for (let i = 0; i < todo.length; i += DENSE_BATCH) {
    const batch = todo.slice(i, i + DENSE_BATCH);
    let vecs = null;
    try { vecs = await denseEmbed(batch.map((t) => t.text), opts); } catch { vecs = null; }
    if (vecs === null) break;
    for (let j = 0; j < batch.length; j++) {
      denseVecs.set(batch[j].key, vecs[j]);
      denseUsed.set(batch[j].key, Date.now());
      embedded++;
    }
  }
  // 一小批就落一次盘：这是「中途退出不白干」的全部代价（默认 32MB 文件，写一次几十毫秒）。
  // dirty 必须在这里置位——denseSaveCache 的第一道闸门就是它，漏了会「算完却一条没写」。
  if (embedded > 0) { denseCacheMeta.dirty = true; await denseSaveCache(); }
  denseWarmStat.ticks++;
  denseWarmStat.embedded += embedded;
  denseWarmStat.lastAt = Date.now();
  const left = denseWarmPlan(Array.isArray(docs) ? docs : [], denseVecs, 1);
  return { state: 'ready', embedded, pending: left.length };
}
// 调度：一次只跑一小步；「有没有活」两秒看一次（12,000 条的库也只是一个 Map 查询的循环）。
// 有新记忆进来 → 下一问自然补上；没有新活 → 这一步只花一次待办扫描。
function denseWarmKick(docs, opts = {}) {
  const cap = denseWarmBatch();
  if (cap <= 0) return;
  const now = Date.now();
  if (denseWarmBusy) { denseWarmStat.skipped++; return; }
  if (now - denseWarmCheckedAt < DENSE_WARM_CHECK_MS) { denseWarmStat.skipped++; return; }
  denseWarmCheckedAt = now;
  if (denseWarmPlan(Array.isArray(docs) ? docs : [], denseVecs, 1).length === 0) return;
  denseWarmBusy = true;
  denseWarmTick(docs, opts).catch(() => null).finally(() => { denseWarmBusy = false; });
}

// 预热：把库里还没有向量的条目编码掉，落盘。分批是为了「一次别把事件循环按太久」。
async function denseWarm(docs, opts = {}) {
  if (denseDisabled()) return { state: 'off', err: 'disabled by MEOW_DENSE=0', embedded: 0, total: Array.isArray(docs) ? docs.length : 0, cached: 0 };
  const rt = await denseLoad(opts);
  if (rt.state !== 'ready') return { state: rt.state, err: rt.err, embedded: 0, total: Array.isArray(docs) ? docs.length : 0, cached: 0 };
  const list = Array.isArray(docs) ? docs : [];
  const todo = denseWarmPlan(list, denseVecs, list.length);
  let embedded = 0;
  for (let i = 0; i < todo.length; i += DENSE_BATCH) {
    const batch = todo.slice(i, i + DENSE_BATCH);
    let vecs = null;
    try { vecs = await denseEmbed(batch.map((t) => t.text), opts); } catch { vecs = null; }
    if (vecs === null) break;
    for (let j = 0; j < batch.length; j++) {
      denseVecs.set(batch[j].key, vecs[j]);
      denseUsed.set(batch[j].key, Date.now());
      embedded++;
    }
    denseCacheMeta.dirty = true;
    // 整库预热也要边跑边落盘：0.24.5 之前只末尾写一次，几分钟的活一断就全丢。
    if (embedded > 0 && embedded % 256 === 0) await denseSaveCache();
  }
  if (embedded > 0) await denseSaveCache();
  return { state: 'ready', err: null, embedded, total: list.length, cached: denseVecs.size };
}

// [2026-12-01 · 0.22.9] 非对称检索的 query 指令。
// bge 的中文检索模型（`bge-*-zh-v1.5`）是**非对称**训练的：文档侧裸文本编码，query 侧要带一句
// 「为这个句子生成表示以用于检索相关文章：」才对得上——不带的后果不是报错，是余弦整体偏移、
// 该近的不近，表现为「语义检索好像没什么用」。这句指令在模型卡里写着，代码里从来没人接。
// 三条约束：
//   1. 只对**中文 bge 检索模型**生效（`/^bge-.*zh/i`）。英文模型（`bge-small-en-v1.5`）与
//      CE（`ms-marco-*`）一个字符都不加——英文那边 0.25 的权重是先按裸 query 定标的。
//   2. 只管 query，不碰文档侧：文档侧加指令等于把指令本身编进向量，是无意义的偏置。
//   3. 可整条关掉（`MEOW_DENSE_QPREFIX=off`）或整条替换（给任意字符串）：A/B 要能在同一份代码上
//      只改一个开关，否则读数差会被怀疑是别的改动带进来的。
const DENSE_QPREFIX_ENV = 'MEOW_DENSE_QPREFIX';
const BGE_ZH_QUERY_INSTRUCTION = '为这个句子生成表示以用于检索相关文章：';
function denseQueryText(query, opts = {}, rt = denseRt) {
  const raw = typeof opts?.denseQueryPrefix === 'string'
    ? opts.denseQueryPrefix
    : (typeof process !== 'undefined' ? String(process.env?.[DENSE_QPREFIX_ENV] ?? '') : '');
  const flagText = String(raw ?? '').trim();
  if (flagText === 'off') return String(query ?? '');
  if (flagText.length > 0) return flagText + String(query ?? '');
  const model = String(rt?.model ?? '');
  if (/^bge-.*zh/i.test(model)) return BGE_ZH_QUERY_INSTRUCTION + String(query ?? '');
  return String(query ?? '');
}

// 只对「已经有向量」的条目算余弦：没预热过的条目这一轮就不参与稠密排序，
// 这是「先能用、再变准」——而不是「让第一次检索等 24 秒」。
async function denseRank(query, docs, opts = {}) {
  if (denseDisabled()) return null;
  const rt = await denseLoad(opts);
  if (rt.state !== 'ready') return null;
  const qv = await denseEmbed([denseQueryText(query, opts, rt)], opts);
  if (qv === null || qv.length === 0) return null;
  const q0 = qv[0];
  const scored = [];
  let covered = 0;
  for (const d of docs) {
    const v = denseVecs.get(denseKeyOf(d));
    if (v === void 0) continue;
    covered++;
    scored.push({ id: String(d.id), cos: denseDot(q0, v) });
  }
  if (covered === 0) return null;
  scored.sort((a, b) => b.cos - a.cos || cmpText(a.id, b.id));
  const top = Math.max(1, Math.min(scored.length, denseFuseDepth(opts)));
  return { ranked: scored.slice(0, top), covered, total: docs.length };
}

// [macro-fusion 0.2.155] 稠密空手闸门：问句与库里任何一条都不沾边时，宁可不给答案。
//
// 为什么词法做不到：负样本里「火星上一天有多少小时」命中的那个词 df=1（idf 3.31），
// 是全库最稀的词——词法上它跟「真正相关」长得一模一样，只能靠语义分。
// 实测（40 条 gold 语料，全库最大余弦）：正样本最低 0.477，负样本除一条 0.521 外全在 0.412 以下；
// 门槛 0.44 时负样本挡掉 13/14、正样本误杀 0/58。
//
// 三条约束：
//   1. 只在「全库都有向量」时判——只覆盖一部分时最大值会被低估，会把真问题当无关问题掐掉。
//   2. 稠密没就绪（没装依赖 / 没模型 / 被 MEOW_DENSE=0 关掉）一律不判，行为与 0.2.154 逐位相同。
//   3. 门槛可调：MEOW_DENSE_ABSTAIN=<0~1>；给 0 或 off 就是关掉这道闸。
const DENSE_ABSTAIN_COS_DEFAULT = 0.44;
const DENSE_ABSTAIN_ENV = 'MEOW_DENSE_ABSTAIN';
let denseGateLast = null;

function denseAbstainCos() {
  const raw = String(process.env?.[DENSE_ABSTAIN_ENV] ?? '').trim();
  if (raw === '') return DENSE_ABSTAIN_COS_DEFAULT;
  if (raw === '0' || raw.toLowerCase() === 'off') return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 && n <= 1 ? n : DENSE_ABSTAIN_COS_DEFAULT;
}

// 这一问与全库最近的一条有多近（0~1）。全库没向量就返回 null——宁可不说，也不猜。
async function denseNearest(query, docs, opts = {}) {
  if (denseDisabled()) return null;
  const rt = await denseLoad(opts);
  if (rt.state !== 'ready') return null;
  const list = Array.isArray(docs) ? docs : [];
  if (list.length === 0) return null;
  const qv = await denseEmbed([denseQueryText(query, opts, rt)], opts);
  if (qv === null || qv.length === 0) return null;
  const q0 = qv[0];
  let max = -1;
  let id = null;
  let covered = 0;
  for (const d of list) {
    const v = denseVecs.get(denseKeyOf(d));
    if (v === void 0) continue;
    covered++;
    const c = denseDot(q0, v);
    if (c > max) { max = c; id = String(d.id); }
  }
  if (covered !== list.length) return { covered, total: list.length, max: max >= 0 ? max : 0, id };
  return { covered, total: list.length, max: max >= 0 ? max : 0, id };
}

// 闸门判决：{ fired, cos, th, why }。why 是给人看的一句话，回执里会用到。
async function denseGate(query, docs, opts = {}) {
  const th = denseAbstainCos();
  const info = { fired: false, cos: null, th, why: '', nearest: null, nearestShort: null, covered: 0, total: 0 };
  if (th <= 0) { info.why = '闸门关着（MEOW_DENSE_ABSTAIN=0）'; denseGateLast = info; return info; }
  if (denseDisabled()) { info.why = '稠密被 MEOW_DENSE=0 关掉，不判'; denseGateLast = info; return info; }
  // [macro-fusion 0.6.20] 关键词是人工标签，不是正文的近义改写：问句与某条 keywords 精确相同时，
  // 词法已经给出了明确来路，不能让「正文向量不够近」把这条真命中判成空手。反过来，问句只是
  // 长句里包含某个关键词时仍照常走闸门——那才可能是「沾了一个词、问的却是别的事」。
  const exactQ = String(query ?? '').trim().toLowerCase();
  const exactKeyword = exactQ.length > 0 && (Array.isArray(docs) ? docs : []).some((d) =>
    (Array.isArray(d?.keywords) ? d.keywords : []).some((k) => String(k ?? '').trim().toLowerCase() === exactQ),
  );
  if (exactKeyword) {
    info.why = '问句与某条 keywords 精确相同，按词法命中处理，不判空手';
    denseGateLast = info;
    return info;
  }
  const near = await denseNearest(query, docs, opts);
  if (near === null) { info.why = '稠密没就绪，不判'; denseGateLast = info; return info; }
  info.covered = near.covered;
  info.total = near.total;
  info.nearest = near.id;
  if (near.id !== null && near.id !== void 0) {
    const nearDoc = (Array.isArray(docs) ? docs : []).find((d) => String(d?.id) === String(near.id));
    if (opts?.db && nearDoc) {
      try { info.nearestShort = uniqueShortId(opts.db, String(nearDoc.level ?? ""), String(near.id)); } catch { info.nearestShort = null; }
    }
    if (!info.nearestShort) info.nearestShort = String(near.id).slice(0, 8);
  }
  if (near.covered !== near.total) {
    info.why = `向量只覆盖 ${near.covered}/${near.total} 条，最大值会被低估，这一轮不判`;
    denseGateLast = info;
    return info;
  }
  info.cos = near.max;
  info.fired = near.max < th;
  info.why = info.fired
    ? `与全库最近的一条（${info.nearestShort ?? String(near.id).slice(0, 8)}）余弦只有 ${near.max.toFixed(3)}，低于门槛 ${th}`
    : `最近一条余弦 ${near.max.toFixed(3)}，不低于门槛 ${th}`;
  denseGateLast = info;
  return info;
}

// RRF(k=60)：名次换分，不拿余弦跟 BM25 直接相加——两个量的尺度本来就无关，
// 相加等于让「谁的单位大」决定排序（实测直接相加时照抄池掉到 0.867）。
function fuseDenseHits(lexHits, denseRes, docs, opts = {}) {
  const K = Number.isFinite(opts.denseK) ? opts.denseK : DENSE_RRF_K;
  const w = Number.isFinite(opts.denseWeight) ? opts.denseWeight : DENSE_WEIGHT_DEFAULT;
  const lexRank = new Map();
  lexHits.forEach((h, i) => lexRank.set(String(h.id), i + 1));
  const denseCos = new Map();
  denseRes.ranked.forEach((d) => denseCos.set(d.id, d.cos));
  const fuse = new Map();
  for (const [id, r] of lexRank) fuse.set(id, 1 / (K + r));
  denseRes.ranked.forEach((d, i) => fuse.set(d.id, (fuse.get(d.id) ?? 0) + w / (K + i + 1)));
  const docById = new Map(docs.map((d) => [String(d.id), d]));
  const byId = new Map(lexHits.map((h) => [String(h.id), h]));
  let order = [...fuse.entries()].sort((a, b) => b[1] - a[1] || cmpText(a[0], b[0]));
  // [0.24.3] 配额融合：w=0.25 时稠密榜首只值 0.25/61=0.0041，而词法第 20 名是 1/80=0.0125——
  // 数学上稠密**永远**挤不进前 20，无论余弦多高。这不是权重没调好，是 RRF 常数决定的：
  // 「词法没找到、稠密很确定」这件事在分数层无法表达。调 w 只能二选一（w=1 时 hit@20
  // 0.8452 但 hit@1 掉到 0.4037），所以改结构：前 QP 名原封不动（那里词法可靠，也是
  // hit@1 的护栏），其后给稠密留 QN 个座，分数在 head 尾与 rest 首之间线性插值。
  // 只补「词法根本没进前排」的稠密候选（lexRank.has 的跳过），余弦高的先坐。
  // 实测（中文 LoCoMo 1531 问 k=20）：hit@1 0.4233 一条不动，hit@20 0.8210 → 0.8498，
  // recall@20 0.6985 → 0.7166；真库 72 题 0.9722/1.0000/0.9861 逐位不变。参数在
  // QP 8~12 / QN 6~10 之间是平台（0.847~0.850），不是刀尖。英文 LoCoMo 逐位不变
  // （那边词法覆盖度高、融合闸门本来就不开）。MEOW_FUSE_QUOTA="QP,QN" 可改/可关（"0,0"）。
  const qz = String(process.env.MEOW_FUSE_QUOTA || '').split(',');
  const qp = qz.length === 2 ? Number(qz[0]) : DENSE_QUOTA_HEAD;
  const qn = qz.length === 2 ? Number(qz[1]) : DENSE_QUOTA_SEATS;
  if (qp > 0 && qn > 0 && order.length > qp) {
    const head = order.slice(0, qp);
    const rest = order.slice(qp);
    const seen = new Set(head.map((e) => e[0]));
    const extra = [];
    for (const d of denseRes.ranked) {
      if (extra.length >= qn) break;
      if (seen.has(d.id) || lexRank.has(d.id)) continue;
      seen.add(d.id);
      extra.push([d.id, 0]);
    }
    const hi = head[head.length - 1][1];
    const lo = rest[0][1];
    extra.forEach((e, i) => { e[1] = hi - ((hi - lo) * (i + 1)) / (extra.length + 1); });
    order = head.concat(extra, rest.filter((e) => !seen.has(e[0])));
  }
  // [0.24.2] 量过「词法榜首保位」，不采纳：保位能让真库回到 72/72，但中文 LoCoMo 的收益
  // 正好全在「稠密把词法榜首换掉」这一步——保首位后 hit@1 0.4233 → 0.3605（等于词法基线）。
  // 也就是说这两件事在 score 层面不可分：真库那两条被翻的题，词法榜首的领先幅度（1.77 倍 /
  // 1.004 倍）与 LoCoMo 上稠密该接管的题同区间，任何 margin 门都是按题面调参，不是机制。
  // 结论：稠密允许动榜首，真库 dense 口径按实测 70/72 对外报（词法口径仍是 72/72）。
  const maxRrf = order.length > 0 ? order[0][1] : 0;
  // 分数口径：把 RRF 归一化回「词法的榜首分」——下游的 min_rel 是相对榜首的百分比，
  // 换一套尺度会让 0.35 这条线突然变成另一个意思。
  const topLex = lexHits.length > 0 ? lexHits[0].score : 0;
  const scale = topLex > 0 ? topLex : 1;
  const out = [];
  for (const [id, s] of order) {
    const score = maxRrf > 0 ? scale * (s / maxRrf) : 0;
    const base = byId.get(id);
    if (base !== void 0) {
      const h = { ...base, score };
      if (opts.explain === true) {
        h.explain = {
          ...(base.explain ?? {}),
          score: Math.round(score * 1e3) / 1e3,
          rrf: Math.round(s * 1e6) / 1e6,
          ...(denseCos.has(id) ? { dense: Math.round(denseCos.get(id) * 1e3) / 1e3 } : {})
        };
      }
      out.push(h);
      continue;
    }
    const d = docById.get(id);
    if (d === void 0) continue;
    const impW = 1 + (Math.min(4, Math.max(1, Math.round(Number(d?.importance) || 1))) - 1) * 0.25;
    const row = {
      id: d.id,
      level: d.level,
      title: d.title,
      content: d.content,
      importance: d.importance,
      updated_at: d.updated_at,
      ...d.keywords === void 0 ? {} : { keywords: d.keywords },
      ...d.project === void 0 ? {} : { project: d.project },
      ...d.created_at === void 0 ? {} : { created_at: d.created_at },
      ...d.source_session === void 0 ? {} : { source_session: d.source_session },
      score
    };
    if (opts.explain === true) {
      row.explain = {
        bm25: 0,
        importance: d.importance,
        importanceWeight: Math.round(impW * 1e3) / 1e3,
        recencyWeight: 1,
        statusWeight: statusWeight(d?.status),
        score: Math.round(score * 1e3) / 1e3,
        rrf: Math.round(s * 1e6) / 1e6,
        denseOnly: true,
        ...(denseCos.has(id) ? { dense: Math.round(denseCos.get(id) * 1e3) / 1e3 } : {})
      };
    }
    out.push(row);
  }
  const k = Number.isFinite(opts.k) ? opts.k : out.length;
  return out.slice(0, Math.max(0, k));
}

// [macro-fusion 0.2.166] 稠密兜底（rescue）：只在词法「自己知道不行」的时候才给稠密话语权。
//
// 为什么需要：词法强不等于没有盲区。真库换说池 14 题里有 7 题没进 top3，它们的榜首覆盖度
// 全落在 0.072~0.142（命中题的覆盖度中位数是 1.00）——问句与记忆的字面几乎没沾上，靠调
// 打分权重救不回来；而同一批题里稠密能把其中 1 题排到第 1、1 题排到第 2。
// 为什么不能一直混：0.2.154 的并列 RRF 在现在这套词法上是有害的——五池一起量，
// 照抄 hit@1 0.956→0.933、换说法 0.798→0.738、锚点 0.883→0.825、真库自找 0.997→0.954。
// 词法已经很强时，稠密补的那张平票会把强序打散，赚到只有尾部一条。
//
// 做法：覆盖度 < DENSE_RESCUE_COVER 时，词法前 DENSE_RESCUE_HEAD 名原样不动，其后按稠密
// 余弦重排（余弦低于 DENSE_RESCUE_COS 的不进来）。保住「已经答对的那部分」，只重排本来
// 就不可信的尾巴——这是「往下削一律伤」那条经验的加法侧版本。
// 实测（θ0.2 / head4 / cos0.45，五池 233 题）：hit@1 与 hit@3 一条不动，top5 三池各 +1
// （照抄 44→45、换说法 13→14、真库换说 12→13），MRR 0.956 / 0.810 / 0.883 / 0.997 / 0.542。
// 稠密没就绪（没模型、没依赖、MEOW_DENSE=0）时这条路径一次都不触发——行为与 0.2.165 逐位相同。
var DENSE_RESCUE_COVER = 0.2;
var DENSE_RESCUE_HEAD = 4;
var DENSE_RESCUE_COS = 0.45;
// [macro-fusion 0.2.169] 兜底也要限量：0.2.166 只写了「尾按余弦重排」，没写「补几条」，
// 于是一路参考 DENSE_TOP_DOCS=30 地往里塞——真库换说池实测回执从 4.54 条 / 943 字
// 涨到 8.23 条 / 1746 字，等于用一条正解换三四条陪跑。补位是「把话说得下去」，
// 不是「把库倒出来」：只补稠密序列里最靠前的两条（cos 已过门槛），其余原样。
var DENSE_RESCUE_MAX = 2;
// [W3 · 2026-11-30] RRF 融合的门槛。0.2.154 把 fuse 降级成显式开关，理由是「真库自找池
// 149/150 会掉到 138/149」——词法有把握时并票会打散强序。但中文 LoCoMo（1,531 问，长对话
// 轮）实测正好相反：fuse 让 hit@1 0.3468→0.3867（+3.99pp）、hit@3 +4.71pp、MRR +3.84pp。
// 两边的差别不在模型，在「词法这次有没有把握」：真库条目短、词法几乎必胜；长对话轮词法噪声大。
// 所以不搞一刀切，用榜首覆盖度当闸门——只有词法自己都不太确定时才让稠密并票。
// 门槛取 0.6：rescue 的 0.2 是「词法基本没命中」，0.6 是「词法命中了但覆盖不全」，
// 两档合起来覆盖「不该由词法独断」的全部情形。
var DENSE_FUSE_COVER = 0.6;

// 该不该让稠密并票。与 denseRescueWanted 同源判据，但门槛更高、且方向不同：
// rescue 是「补位」只动尾巴，fuse 是「重排」会动第一名，所以只在词法确实没底时才开。
function denseFuseWanted(lexHits, opts = {}) {
  if (opts.denseFuseCover === 0) return false;
  const theta = Number.isFinite(opts.denseFuseCover) ? opts.denseFuseCover : DENSE_FUSE_COVER;
  if (!(theta > 0)) return false;
  if (lexHits.length === 0) return true;
  const cover = Number(lexHits[0].cover);
  if (!Number.isFinite(cover)) return false;
  return cover < theta;
}

function rescueByDense(lexHits, denseRes, docs, opts = {}) {
  const head = Number.isFinite(opts.rescueHead) ? Math.max(0, Math.round(opts.rescueHead)) : DENSE_RESCUE_HEAD;
  const minCos = Number.isFinite(opts.rescueCos) ? opts.rescueCos : DENSE_RESCUE_COS;
  const maxRescue = Number.isFinite(opts.rescueMax) ? Math.max(0, Math.round(opts.rescueMax)) : DENSE_RESCUE_MAX;
  const prefix = lexHits.slice(0, head);
  const seen = new Set(prefix.map((h) => String(h.id)));
  const byId = new Map();
  for (const h of lexHits) byId.set(String(h.id), h);
  const docById = new Map();
  for (const d of docs) docById.set(String(d.id), d);
  const out = prefix.slice();
  let added = 0;
  for (const r of denseRes.ranked) {
    // ranked 已按余弦降序：跌破门槛就可以停，别把「不相关的」当兜底塞回来。
    if (!(r.cos >= minCos)) break;
    if (added >= maxRescue) break;
    const id = String(r.id);
    if (seen.has(id)) continue;
    seen.add(id);
    added += 1;
    const hit = byId.get(id);
    if (hit !== void 0) { out.push(hit); continue; }
    // 词法一个字都没沾上的条目：从语料里把正文捞回来，不能只回一个 id —— 那条对调用方没用。
    const d = docById.get(id);
    if (d === void 0) continue;
    out.push({
      id: d.id,
      level: d.level,
      title: d.title,
      content: d.content,
      importance: d.importance,
      updated_at: d.updated_at,
      ...d.keywords === void 0 ? {} : { keywords: d.keywords },
      ...d.project === void 0 ? {} : { project: d.project },
      ...d.created_at === void 0 ? {} : { created_at: d.created_at },
      ...d.source_session === void 0 ? {} : { source_session: d.source_session },
      cover: 0,
      _dense: Math.round(r.cos * 1e3) / 1e3,
      score: Math.round(r.cos * 1e3) / 1e3,
      ...opts.explain === true ? { explain: { cover: 0, dense: Math.round(r.cos * 1e3) / 1e3, rescue: true, score: Math.round(r.cos * 1e3) / 1e3 } } : {}
    });
  }
  // 词法里排在 head 之后的，默认不再整段接回来：救援这条路径本来就是因为「词法这题没把握」
  // 才走的，把没把握的尾巴原样铺在后面等于既没修好、又更长。折掉的条数照 0.2.167 的规矩
  // 挂在 trimmed 上报出来（要全量仍可 band_keep:false）。
  let tailDropped = 0;
  for (const h of lexHits.slice(head)) {
    const id = String(h.id);
    if (seen.has(id)) continue;
    seen.add(id);
    // [W3 · 2026-11-30] 折尾也改成要显式点名（rescueDropTail === true）。折尾原本是为了
    // 「回执短」，但它折掉的是**词法自己排好的名次**，而 k=20 这类深度取回里金标常在尾段。
    // 默认不折：多带几条的代价只是回执长一点，折错的代价是那道题直接答不出来。
    if (opts.rescueDropTail !== true) {
      out.push(h);
      continue;
    }
    tailDropped += 1;
  }
  if (tailDropped > 0) {
    try {
      Object.defineProperty(out, "trimmed", { value: tailDropped, enumerable: false, configurable: true });
      // 单独记一笔：这刀折的是「词法尾部」，和下面 band 那刀折的「同档之外」不是一回事，
      // 混在一个数里，note 里就会出现「折了 11 条」却只有 1 条真的被折掉这种自相矛盾。
      Object.defineProperty(out, "rescueTrimmed", { value: tailDropped, enumerable: false, configurable: true });
    } catch {
    }
  }
  // 补了几条也要跟着回执走：读者看到一条分数只有 0.55、榜首 14.1 的条目，
  // 不说明来路就会当成噪声删掉——它恰恰是这次唯一答对的那条。
  if (added > 0) {
    try {
      Object.defineProperty(out, "rescueAdded", { value: added, enumerable: false, configurable: true });
    } catch {
    }
  }
  return out;
}

// 该不该走兜底：词法有结果、稠密就绪、榜首覆盖度低于门槛、没被人为关掉。
function denseRescueWanted(lexHits, opts = {}) {
  // [W3 · 2026-11-30] 默认从「开」改成「只有显式点名才走」。
  // 不是 rescue 本身不好，是它被 fuse 完全覆盖、而且覆盖方式更差：rescue 只留词法前 4 名、
  // 把 head 之后的尾巴整段折掉，而长对话轮的金标常常就躺在尾段——中文 LoCoMo（1,531 问、k=20）
  // 实测平均取回 19.77 → 15.21、hit@20 −5.29pp。同一批题改走 fuse（不动词法尾巴、只并票）
  // 后 hit@1 0.3468 → 0.3860、hit@20 也回到 0.8093。
  // 真库那边不会因此变差：self-retrieval 实测 300 条里 89.3% 的榜首 cover ≥ 0.6，
  // 门控（DENSE_FUSE_COVER）根本不放 fuse 进来；剩下 10.7% 恰好是词法自己都找不到自己的那些。
  // 保留这条路径是因为「短回执」场景仍然成立——只要前几名、不想让回执变长，显式 denseRescue:true 即可。
  if (opts.denseRescue !== true) return false;
  // [2026-11-29] 词法**空手**正是最该让稠密说话的时候。原来这里 `return false`，
  // 于是「问句与记忆字面完全不沾」的题（中文换说法最常见：「现在几点睡」vs「十二点半睡」）
  // 连兜底都走不到，dense 明明就绪也一声不出。空手时没有「已经答对的强序」可保护，
  // 让 rescue 从空头开始补，是这条兜底设计最该生效的场合。
  if (lexHits.length === 0) return true;
  const theta = Number.isFinite(opts.rescueCover) ? opts.rescueCover : DENSE_RESCUE_COVER;
  if (!(theta > 0)) return false;
  const cover = Number(lexHits[0].cover);
  if (!Number.isFinite(cover)) return false;
  return cover < theta;
}

// 对外的入口：词法先算（它永远在），稠密能上就上。
// 稠密这一路失败时**返回词法原样**，不返回空、不抛错——「可选」的含意就是失败等于没有。
// [2026-12-05 · 0.40.0] 这里原来有一条语言门：`mostlyCjk(query)` ≥0.3 才算中文、英文一次都不进稠密，
// 连同它依赖的 `DENSE_CJK_RATIO` 与判定函数一并撤掉。判「该不该请稠密出手」的尺子换成
// `denseFuseWanted`（榜首词法覆盖 < 0.6），与问句语种无关——理由见 CHANGELOG 0.40.0：
// 旧读数（hit@5 −0.66pp）是「拿中文小模型编英文」，换成 `bge-small-en-v1.5` 后英文并票
// hit@20 +2.03pp、多跳 hit@1 +4.3pp，中文那道覆盖度闸门照旧拦着，读数一位没掉。

async function searchHybrid(query, docs, opts = {}) {
  const lex = search(query, docs, { ...opts, keepBand: true });
  // [0.24.2 · P0] 不融合的分支必须回「带六道先验的主路」。`search(keepBand:true)` 是**候选池**
  // 口径：bandize 之后直接 return，六道先验一条不跑（F36 有意）。之前这里回 `trimByBand(lex, …)`，
  // 等于线上把先验整条跳过——真库 72 题 hit@1 1.0000 → 0.7639，而 `--dense-w=0` 逐位不变。
  const answer = () => search(query, docs, opts);
  // [0.22.6 · P0-1] 每条返回路径都留痕：arm 见 denseCall 那段注释。cover 记的是词法榜首覆盖度
  // （闸门判据就是这个数），没命中时是 null——排查「为什么这题没用上稠密」时它比 arm 更有用。
  const topCover = Number(lex?.[0]?.cover);
  const mark = (arm) => {
    denseCall = { query: String(query ?? ''), arm, cover: Number.isFinite(topCover) ? topCover : null };
  };
  // [0.2.165] 退路也要走同一个裁剪口径，否则「关掉稠密」和「纯词法」两条路的条数不一样。
  if (opts.dense === false) { mark('off'); return answer(); }
  // [2026-12-05 · 0.40.0] 语言门撤掉：非中文问句以前一次都不进稠密，与「没装模型」逐位相同。
  // 实测（LoCoMo 1,531 题，bge-small-en-v1.5）全量并票 hit@1 +65/−54、多跳 +17/−5（p≈0.01）、
  // 时序 +10/−2、单跳 +35/−42——该拦的是「词法有把握」那一档，不是整个英文语种。
  // 现在中英同一道覆盖度闸门（DENSE_FUSE_COVER）；`denseAll` 依旧是「跳过闸门、全量并票」。
  // [0.22.6 · P0-1] MEOW_DENSE=0 单独认出来：denseRank 内部也会判这一条并交 null，行为逐位相同，
  // 但那样记下来的 arm 会是 not-ready——把「用户主动关掉」说成「装不上」，正是假话的一种。
  if (denseDisabled()) { mark('off-env'); return answer(); }
  // [2026-12-05 · 0.40.1] CE 在场时稠密不并票。0.40.0 把语言门整个撤掉（英文也进稠密），
  // 当时的读数取自 **没有重排通道** 的 bench 默认路径（hit@1 0.4840 → 0.4912）。但产品默认带
  // cross-encoder（`ms-marco-minilm-l12-v2`），同一批 1,531 题的**生产口径**复测：0.5265 →
  // 0.5140（hit@1 −1.24pp，hit@3 −3.07pp，MRR −0.0187），单跳 +19/−52（p<0.0001）——
  // 两路语义信号争同一条榜首，CE 更准，多一路投票只会把它的排序打散。中文同理（0.4886 → 0.4579）。
  // 所以判据改成「谁更强」而不是「什么语种」：有 provider 就让位，没有才并票。
  // `denseAll` 仍是「我就要全量并票」，`denseWithRerank` 是这条新规矩的显式放行口。
  // 判据用「这次调用是不是 CE 流水线的一环」，三种迹象任一成立即让位：产品里 provider 已注册；
  // bench / 工具层的两遍式把 `rerankScores` 带回来；调用方显式声明 `rerank:true`（它知道后面要重排）。
  const ceInPlay = RERANK_PROVIDER !== null || opts.rerankScores !== void 0 || opts.rerank === true;
  if (ceInPlay && opts.denseAll !== true && opts.denseWithRerank !== true) {
    mark('ce');
    return answer();
  }
  let denseRes = null;
  try { denseRes = await denseRank(query, docs, opts); } catch { denseRes = null; }
  if (denseRes === null || denseRes.ranked.length === 0) { mark('not-ready'); return answer(); }
  // [0.2.166] 词法自己说「这题我没把握」时走兜底：head 不动，只重排尾巴。
  if (denseRescueWanted(lex, opts)) {
    mark('rescue');
    return trimByBand(rescueByDense(answer(), denseRes, docs, opts), opts.k, { ...opts, bandKeep: false });
  }
  // 词法有把握的时候，稠密不许插话：并列投票会把已经排好的强序打散——真库自找池
  // 149/150 会掉到 138/149（多出来的 11 道正是「本来答对」的题）。省下来的算力只花在
  // 词法自己承认不行的那道闸门后面。0.2.154 的 RRF 融合保留成显式开关（denseFuse），
  // 想要那股「平票也投一票」的行为随时能开回来，能力不砍。
  // [W3 · 2026-11-30] 但「有把握」和「没把握」之间原来是硬切：要么 rescue（cover<0.2），
  // 要么纯词法。中文 LoCoMo 上落在这两档之间的题占了多数——词法命中了但覆盖不全，
  // 正是最该让稠密并票的场合。现在中间这档走 fuse（cover < DENSE_FUSE_COVER）。
  if (opts.denseFuse === false) { mark('fuse-off'); return answer(); }
  if (opts.denseFuse !== true && !denseFuseWanted(lex, opts)) { mark('confident'); return answer(); }
  mark('fuse');
  // [0.24.2 · P0] 融合的底榜也必须带先验：`lex` 是候选池，拿它当底榜就是把已经排好的
  // 强序换回未排的原始序——真库 72 题上 `--dense --dense-w=0`（稠密等于不投票）都能掉到
  // 0.7778，证明掉的分全在这一句。宽召回靠 `denseRes`（全库余弦，不受 k 限制）补，
  // 不需要牺牲底榜的前后关系。
  return trimByBand(fuseDenseHits(answer(), denseRes, docs, opts), opts.k, opts);
}

// [macro-memory 0.9.2 · W1] 为什么要导出 searchTool：文本层只有它能造出来。execute() 只回 note/hits，
// 没有 text；registerMemoryTools 交出的对象只带 name/description/parameters/output/execute/presentCall，没有 render（render
// 挂在 output.render 上，由宿主自己调）。探针要判「用户看得见档位」就必须亲手调一次 render，
// 否则只能读一个永远 undefined 的字段，判据永远假绿。
// 注意：这段注释故意放在 export 块外面——块内写不得花括号， verify 的 OR095 用 /export\s*\{[^}]*\bxxx\b/
// 核导出表，一个 } 就把正则提前截断ÿ07（上一版踩过：四件导出全报 false）。
export {
  CONFIG_DEFAULTS,
  // [P594] 宏层比较「请求落库后的有效值」时复用同一套规范化，避免两个写入口各算各的。
  coerceNumber,
  normalizeKeywords,
  IMPORTANCE_MIN,
  IMPORTANCE_MAX,
  KEYWORD_CAP,
  // [macro-gain 0.58.0] 长度惩罚是纯函数，探针直接钉「同分只按长度换位」，不用造库。
  applyLengthPenalty,
  clearDenseCache,
  denseGate,
  denseNearest,
  // [0.41.0] 稠密 top-N（不是「最近一条」）：重排的候选并集要靠它把词法排不到、语义沾边的条目捞进打分池。
  denseRank,
  // [0.41.0] 并集深度：`MEOW_RERANK_UNION=off|0|<N>` 的解析是用户唯一的逃生口，探针要能直接钉住。
  rerankUnionDepth,
  denseStatus,
  // [0.30.0] 补完模型后允许「重新试一次」：没有它，用户要重启才吃得到那 7.5pp。
  denseReset,
  denseCallInfo,
  denseFuseDepth,
  // [0.22.9] query 指令是产品承诺（「语义检索到底有没有按模型卡用」），判据要能直接对着它写。
  denseQueryText,
  // [0.22.7] 候选目录清单导出去给探针读：模型找不找得到是**产品承诺**（零配置可用），
  // 不能只是内部实现细节——判据要能对着「候选里有没有那一条」写，而不是靠真下模型才验证。
  denseModelCandidates,
  // [0.24.5] 依赖也能自己找：判据要能量「试过哪几处」，而不是只能看一句 Cannot find package。
  denseModuleCandidates,
  dshHomeFromSelf,
  underDir,
  // [0.24.4] 缓存水位线是产品承诺（「缓存会不会无限长」），判据要能直接对着纯函数写：
  // 不必真起一次推理，就能验证「超限只留最近的 cap 条、不超一条不删」。
  denseCacheMax,
  densePrunePlan,
  denseWarm,
  // [0.24.6] 预热的两个开关要能被判据直接量：不装模型也要能验证「只挑缺向量的、cap 生效、
  // 0/off 关掉自动预热」——策略是产品承诺（新记忆不能永远没有向量），不是实现细节。
  denseWarmBatch,
  denseWarmPlan,
  // [0.24.6] 指纹也要导出去：判据要能造「这条已经有向量、那条没有」的场面，
  // 否则「只挑缺向量的」根本没法量（哈希不公开，探针只能靠猜）。
  denseKeyOf,
  // [0.24.6] 一小步的入口也导出去：集成判据要能量「跑一步落一次盘、两步把库铺满」，
  // 靠真检索去间接量会被语言门/覆盖度闸门挡住（它可能根本不调稠密）。
  denseWarmTick,
  // [W3] 门控判据单独导出，好让 tools/probe-dense.mjs 直接量阈值行为，不必真起一次推理。
  denseFuseWanted,
  config as Config,
  DEFAULT_HOME_DIR,
  DEFAULT_LANG,
  DREAM_DELEGATE_MARKER,
  DREAM_MARKER,
  GLOBAL_PROJECT_CANON,
  GLOBAL_PROJECT_CANON_EN,
  LEVELS,
  MAX_REINJECT_PROJECTS,
  MAX_REINJECT_WRITTEN,
  MemoryDb,
  // [macro-memory 0.19.0 · PLAN-HISTORY] 留底表的建表与写入只有这一个出口：
  // 宏层 revisions.js 与合并路径共用它，免得同一张表在两地各写一份 DDL 越走越远。
  ensureRevisionTable,
  saveRevisionRow,
  REVISION_TABLE,
  REVISION_KEEP,
  // [0.44.0 · 时间有效版本] 旁表读口对宏层 / 探针开放；写入只经 MemoryDb.update 的钩子。
  ensureValidityTable,
  validityHistory,
  validityAt,
  validityDocOf,
  VALIDITY_TABLE,
  PLUGIN_SOURCE,
  PROJECT_SUBCATEGORIES,
  verdictOf,
  REFLECT_DELEGATE_MARKER,
  REFLECT_DONE_DELEGATE_MARKER,
  REFLECT_MARKER,
  SETTINGS_NS,
  SLOTS,
  abortDream,
  activeHomeDir,
  advanceDream,
  apply,
  applyLiveConfig,
  authGate,
  authGateLazy,
  assertSafeMemoryDbPath,
  backupMemoryDb,
  buildDreamMessage,
  buildHitInjection,
  budgetText,
  injectTermsOf,
  negatedOf,
  // [macro-memory 0.19.0 · W5 F4] 降权口径也导出：探针直调它做纯函数面对拍，bench/工具层共用同一份。
  applyNegationDamp,
  // [macro-fusion 0.19.0 · F25] 陈述句先验的两个纯函数 + 系数：探针直调判「只乘陈述句」「不像提问就整段跳过」。
  statementPrior,
  orderPrior,
  ORDER_W,
  ORDER_Q,
  ORDER_DOC,
  enumPrior,
  enumStrength,
  ENUM_W,
  ENUM_Q,
  proximityPrior,
  proxPairs,
  PROX_DEPTH,
  PROX_RARE_DF,
  PROX_RARE_W,
  PROX_ADJ_W,
  looksLikeQuestion,
  STATEMENT_W,
  renderHitEntries,
  searchTool,
  splitSentsOf,
  squeezeBody,
  INJECT_BODY_CAP,
  INJECT_BODY_MIN,
  buildInjection,
  buildProjectSectionText,
  buildReflectMessage,
  composeReflectText,
  buildReinjection,
  INJECT_BUDGET_DEFAULTS,
  INJECT_BUDGET_LIMITS,
  readRuntimeInjectBudget,
  writeRuntimeInjectBudget,
  clearRuntimeInjectBudget,
  resolveRuntimeInjectOpts,
  clearReinjectPending,
  closeAllDbs,
  collectDreamRounds,
  collectDreamStates,
  connectionAuthOf,
  consecutiveToolSteps,
  disableWorkspaceTrust,
  dreamChainBlock,
  liftSuccessors,
  dreamRepeatIssues,
  dreamRepeatBlock,
  dreamChainIssues,
  dreamCommandDefinition,
  dreamPlanDigest,
  dreamReceipt,
  dreamStoreScale,
  dreamStoreProjects,
  readDreamLedger,
  readDreamProjects,
  readDreamRecord,
  readDreamRecordByRef,
  readDreamRecords,
  readRowsByIds,
  readDreamSpan,
  readLiveDream,
  dreamSweepOnce,
  dreamSweepTick,
  dshHomeDir,
  enableWorkspaceTrust,
  conflictCandidates,
  conflictWarn,
  factTokens,
  factoryDefaultOf,
  fillTemplate,
  findSimilar,
  getCurrentProject,
  getDb,
  readDb,
  getMemoryGuide,
  getPromptLang,
  globalProjectMarker,
  handleMemoryTurnFailure,
  hasExternalNoticeShown,
  headerOf,
  homeDirPresets,
  hourInTimeZone,
  incidentLines,
  incidentOf,
  incidentRepeatOf,
  successRunbookNeeded,
  successRunbookLines,
  readIncidentLedger,
  recordIncident,
  recordUnfixed,
  readReflectPending,
  writeReflectPending,
  clearReflectPending,
  settleReflect,
  inject,
  isDreamSuppressed,
  isGlobalProject,
  isGlobalScope,
  isMemoryTaskTurn,
  isReinjectPending,
  isSubagentAgent,
  isTrustedWorkspace,
  isUntrustedMemoryWorkspace,
  keyedValue,
  liveConfigReader,
  loadWindowIndex,
  markAccessed,
  markExternalNoticeShown,
  markInjected,
  markProjectQueried,
  markReinjectPending,
  markSearched,
  markWritten,
  memoryDbPath,
  mergeConfigLayer,
  migrateLegacy,
  minutesInTimeZone,
  name,
  newId,
  normalizeWorkspacePath,
  noteActivity,
  parseModelSpec,
  pluginRootDir,
  projectCovers,
  projectLabel,
  projectList,
  readInjected,
  readProjectQueried,
  readSeen,
  readWritten,
  recencyWeight,
  recoverInterruptedDream,
  reflectNeed,
  reflectAllowed,
  registerCreatedWorkspace,
  registerMemoryTools,
  relativeTime,
  releaseSeen,
  resolveHomeDir,
  resolveSlotText,
  resumeAndDream,
  scanTurn,
  search,
  // [macro-fusion 0.29.0 · K1] 片段打包对探针与 bench 开放：`bench-locomo --pack=on` 要拿同一批 hits
  // 在同一份 docs 上并块，`probe-pack` 要能直接喂小夹具断言块内 ids / 内容顺序。
  packHits,
  searchHybrid,
  searchAdaptive,
  // [rerank 0.21.0 · F56] 重排通道的两个出口：插件层注册 provider，探针读最后一次失败原因。
  setRerankProvider,
  setInjectionHiddenProvider,
  rerankProviderError,
  crossRerank,
  indexSignature,
  indexSignatureStats,
  resetIndexSignatureStats,
  verbatimHayStats,
  resetVerbatimHayStats,
  searchIndexOf,
  searchIndexCacheInfo,
  clearSearchIndexCache,
  searchIndexDiskInfo,
  // [macro-fusion 0.6.35] 文档身份层对探针开放：`probe-docid` 要量「复用了几只对象 / 几只数组」，
  // 也要能在同一进程里把账归零（不然上一支用例的复用数会漏进下一支）。
  stableDocFor,
  stableDocs,
  // [macro-fusion 0.6.36] 合并版与签名版本章也开放：`probe-sigseal` 要量「哪一趟走了快路、哪一趟整表重算」，
  // 还要能在同一进程里把章丢掉（`resetDocObjCache` 会一起清掉 seal）。
  stableDocsOf,
  docStepOf,
  docObjCacheInfo,
  resetDocObjCache,
  keywordHitScore,
  // [macro-fusion 0.6.12] 定序原语对探针开放：`probe-order` 要拿它跟「全量排序再取前 k」逐位对拍。
  bandize,
  statusWeight,
  foldNearDupes,
  pickKeeper,
  seedTrustedWorkspaces,
  sendMemoryTurn,
  readBackgroundJob,
  writeBackgroundJob,
  clearBackgroundJob,
  newBackgroundJob,
  queueReflectBackground,
  noteBackgroundUserEvent,
  noteBackgroundTurnStart,
  pauseBackgroundTurn,
  resumePausedDream,
  resumePausedReflect,
  sessionEventsOf,
  sessionsFile,
  setActiveHomeDir,
  setCurrentProject,
  setMemoryToolGate,
  setMemoryTurnEnqueuedHookForTest,
  setPromptLang,
  startWindowDream,
  stemEn,
  sweepHomeLogs,
  switchHomeDir,
  tokenize,
  stripQuestionFrame,
  QUESTION_FRAME,
  SYN_GROUPS,
  SYN_W,
  SYN_MAX_DF_RATIO,
  SYN_MAX_PER_TERM,
  synExpandOf,
  COOC_W_SAME,
  COOC_W_PROJ,
  COOC_SHARE_HAN_W,
  COOC_MIN_COUNT,
  COOC_MIN_RATIO,
  COOC_TOP_PER_TERM,
  buildCoocSyn,
  // [macro-fusion 0.6.37 · P1] 术语对照桥：`lookupTypeOf(docs)` 是对外读数，`buildLookupBridge` 给探针做对拍。
  buildLookupBridge,
  lookupTypeOf,
  lookupPairsOf,
  identsOf,
  timeAnchorOf,
  TIME_ANCHOR_RE,
  earlyAnchorOf,
  EARLY_ANCHOR_RE,
  EARLY_AGE_BOOST,
  weakHitOf,
  weakNoteOf,
  hintWordsOf,
  WEAK_COVER,
  WEAK_GAP,
  COORD_W_DEF,
  COORD_POW_DEF,
  DENSE_RESCUE_COVER,
  DENSE_RESCUE_HEAD,
  DENSE_RESCUE_COS,
  KW_TF_W,
  FIELD_KW_W_DEF,
  verbatimOf,
  topicDrift,
  trustCommandDefinition,
  trustWorkspace,
  validateConfigUserLayer,
  windowNeedsDream,
  workspaceDisabledMatch
};
//# sourceMappingURL=index.js.map
