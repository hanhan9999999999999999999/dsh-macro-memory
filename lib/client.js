
// ── 重复执行守卫（由 build.mjs 注入，勿手改）────────────────────────────────
// 详见 build.mjs 里的同名注释：同一 bundle 被执行两次时，第二个 register 会
// 抛 duplicate factory registration，并打断后续 load。这里吞掉这一种错误。
;(function () {
  var loader = typeof window !== 'undefined' ? window.__ModuleLoader__ : void 0
  if (!loader || typeof loader.load !== 'function' || loader.load.__macroGuarded) return
  var original = loader.load
  var guarded = function (registration) {
    try {
      return original.call(loader, registration)
    } catch (err) {
      var message = err && err.message ? String(err.message) : ''
      if (message.indexOf('duplicate factory registration') < 0) throw err
      if (typeof console !== 'undefined' && console.warn) {
        console.warn('[macro-memory] 同一 bundle 被加载了第二次，已忽略重复注册：' + message)
      }
      return void 0
    }
  }
  guarded.__macroGuarded = true
  loader.load = guarded
})()

window.__ModuleLoader__.load({
  id: "dsh-macro-memory-meow",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/client.ts
var client_exports = {};
__export(client_exports, {
  MemoryFoldDock: () => MemoryFoldDock,
  apply: () => apply,
  inject: () => inject,
  mountMemoryFoldView: () => mountMemoryFoldView
});
module.exports = __toCommonJS(client_exports);
var import_react = require("react");

// src/i18n/en.ts
var en = {
  // ── reflection / dream turn bars ──────────────────────────────────────────
  "fold.title.reflect": "Memory reflection",
  "fold.title.dream": "Memory dream task",
  "fold.status.running": "{title} in progress\u2026",
  "fold.hint.running": " (your message joins this turn)",
  "fold.status.interrupted": "{title} interrupted",
  "fold.status.remembered": "{title} \xB7 {n} memories added",
  "fold.status.updated": "{title} \xB7 {n} updated",
  "fold.status.nothing": "{title} \xB7 nothing to save",
  // ── memory injection bars ─────────────────────────────────────────────────
  "inject.bar": "Memory injected",
  "inject.kind.first": " (long-term)",
  "inject.kind.hit": " (keyword hits)",
  "inject.expand": "Click to expand",
  "inject.collapse": "Click to collapse",
  "inject.copy": "Copy",
  "inject.copied": "Copied",
  "inject.result": "[Result]",
  // ── delegate marker bubbles ───────────────────────────────────────────────
  "notice.reflect.running": "\u25B8 Memory reflection task in progress\u2026",
  "notice.reflect.done": "\u25B8 Memory reflection task completed.",
  "notice.dream.running": "\u25B8 Memory dream task in progress\u2026",
  "notice.dream.done": "\u25B8 Memory dream task completed.",
  "notice.dream.interrupted": "\u25B8 Memory dream task interrupted; retrying automatically later.",
  // ── session menu ──────────────────────────────────────────────────────────
  "part.menu": "Memory participation",
  "part.state.active": "All on",
  "part.state.writeonly": "No auto-injection",
  "part.state.readonly": "No auto-consolidation",
  "part.state.exited": "Tools only",
  "part.panel.inject": "Auto injection (first-turn, per-turn, post-compaction)",
  "part.panel.consolidate": "Auto consolidation (reflect + dream)",
  "part.panel.on": "On",
  "part.panel.off": "Off",
  // ── settings tab ──────────────────────────────────────────────────────────
  "settings.title": "Macro Memory",
  "settings.summary": 'Every setting of the cross-session memory plugin. Changes are stored in DSH settings (per field; "Restore default" goes back to the plugin factory default and ignores the patch assembly baseline); they take effect immediately: surface fields rebuild the tool set, engine fields re-mount the memory engine.',
  "settings.loading": "Loading Macro Memory configuration\u2026",
  "settings.unavailable": "This connection has no settings write channel, so this field cannot be saved.",
  "settings.readonly": "This connection is read-only, so settings cannot be saved from here.",
  "settings.saved": "Saved \u2713 takes effect immediately: surface fields rebuild the tool set, engine fields re-mount the memory engine",
  "settings.badge.override": "Overridden",
  "settings.badge.default": "Default",
  "settings.reset": "Restore default",
  "settings.saveFailed": "Save failed: {error}",
  "settings.saveNotApplied": "Save did not take effect: the server rejected the write (it may have failed validation). Showing the current server value again.",
  "settings.resetFailed": "Restore default failed: {error}",
  "settings.resetNotApplied": "Restore default did not take effect; please try again.",
  "settings.suppress.format": 'A window must look like "HH:MM-HH:MM"; got "{value}"',
  "settings.suppress.atLeastOne": "At least one window is required",
  "settings.group.base": "Basics",
  "settings.group.inject": "Injection and hits",
  "settings.group.reflect": "Reflection",
  "settings.group.delegate": "Consolidation task model",
  "settings.group.dream": "Idle consolidation (dream)",
  "settings.group.language": "Language",
  "settings.group.storage": "Directories & migration",
  "settings.field.enabled.label": "Master switch",
  "settings.field.enabled.hint": "When off, injection, reflection and the memory tools are all disabled",
  "settings.field.projectDir.label": "Memory directory",
  "settings.field.projectDir.hint": "Data directory, relative to the workspace",
  "settings.field.homeDir.label": "Global data directory",
  "settings.field.homeDir.hint": "Where instance-level data (logs, window index) lives. On change, contents of the old directory are migrated automatically (same-disk move / cross-disk copy); after a cross-disk copy the old directory is kept \u2014 delete it manually once verified. If multiple dsh instances share one directory, update them together.",
  "settings.field.homeDir.preset.default": "System user home (default)",
  "settings.field.homeDir.preset.dshStorage": "DSH home storage",
  "settings.field.homeDir.preset.pluginRoot": "Plugin folder",
  "settings.field.homeDir.preset.custom": "Custom path",
  "settings.mirrorReadonly": "Non-local connection: dsh serves this settings page as a read-only mirror and no change will be saved. Open dsh via 127.0.0.1 on the host machine to edit settings.",
  "settings.field.autoMigrate.label": "Auto-migrate old database",
  "settings.field.autoMigrate.hint": "Migrate PROJECT.md automatically the first time a v1 database is opened",
  "settings.field.hitTopK.label": "Max hits per message",
  "settings.field.hitTopK.hint": "Upper bound on keyword-hit entries injected per message (fact/lesson/rules/topic)",
  "settings.field.titleMax.label": "Guide title truncation length",
  "settings.field.titleMax.hint": "Truncation length (characters) of the project list in the memory guide",
  "settings.field.injectMaxChars.label": "Injection length limit",
  "settings.field.injectMaxChars.hint": "Character budget for each long-term-memory injection (guide / project section / replay / keyword hits). 0 = no limit. Bodies are reduced by sentence relevance and every reduction is stated in the block.",
  "settings.group.neighbor": "Graph neighbourhood",
  "settings.field.injectFloor.label": "Hit relevance gate",
  "settings.field.injectFloor.hint": "Keyword hits scoring below this are not injected (0–1; 0 = gate off). 0.35 is the measured default: strong hits still come through, fragments that only share one word stay out.",
  "settings.field.injectQuestionFloor.label": "Question-mode gate",
  "settings.field.injectQuestionFloor.hint": "Questions (怎么 / 为什么 / 哪里 / how / why…) are judged by the gate above × this ratio (0–1; 1 = off). Measured default 0.6: a real question such as “git push 在 pwsh 里卡住怎么办” scores 0.26–0.29 and the plain 0.35 gate keeps it out, while an imperative of the same score (提交并推送) still stays out.",
  "settings.field.injectBodyMax.label": "Per-entry body baseline",
  "settings.field.injectBodyMax.hint": "Baseline body characters per entry (0 = the whole entry). Rank decides the actual share each round: the most relevant hit gets twice the baseline, every later hit 60% of it. An over-long entry keeps its first sentence plus the one most relevant to the question and says how much was folded away — memory_read returns the full text.",
  "settings.field.injectSessionBudget.label": "Session injection budget",
  "settings.field.injectSessionBudget.hint": "Total characters of keyword-hit injection allowed across one session (0 = no limit). Once spent, no more hits are injected — the model can still memory_search what it needs.",
  "settings.field.injectRepeatSim.label": "Same-topic suppression",
  "settings.field.injectRepeatSim.hint": "When this turn’s wording overlaps the previous injection’s question this much (0–1; 1 = off, default 0.25), only hits clearly more relevant than last turn’s best are injected — follow-ups stop re-reading the same neighbourhood.",
  "settings.field.injectMarginRatio.label": "Runner-up gate",
  "settings.field.injectMarginRatio.hint": "When the second hit scores below this fraction of the best one (0–1; 0 = off, default 0.2), it is not injected: it only shared one generic word, and its 200–400 characters would then be re-billed every turn. The best hit always stays, and the dropped entry is not marked as given — it comes back the moment it is the best match. Measured on 15 real questions: rounds with two candidates split into 0.04–0.08 (runner-up) and 0.71 (both genuinely relevant), so 0.2 sits in the empty band.",
  "settings.field.injectReinjectTurns.label": "Re-offer after turns",
  "settings.field.injectReinjectTurns.hint": "Entries already given in this session stay out of the candidates for this many turns (0 = never re-offer). Past that, a memory you were shown earlier can come back when it is again the best match — long sessions where the topic returns stop coming up empty. Default 12.",
  "settings.field.injectTurnMaxChars.label": "Per-turn injection cap",
  "settings.field.injectTurnMaxChars.hint": "Total characters of long-term memory injected into one turn (0 = no limit). Keyword hits spend first and the graph neighbourhood uses what is left; if the remainder cannot fit a useful block, no neighbours are injected that turn. This is a third account on top of the per-hit and per-session caps above.",
  "settings.field.neighborInject.label": "Inject graph neighbourhood",
  "settings.field.neighborInject.hint": "Each turn, append what this message is connected to in the graph. Off falls back to “no lookup unless the model asks”.",
  "settings.field.neighborMax.label": "Neighbours per turn",
  "settings.field.neighborMax.hint": "Upper bound on neighbours appended per turn (0 = none).",
  "settings.field.neighborChars.label": "Neighbourhood block characters",
  "settings.field.neighborChars.hint": "Character budget for the neighbourhood block, header and the path/mute guidance included.",
  "settings.field.neighborMinScore.label": "Neighbour strength floor",
  "settings.field.neighborSuspectTurns.label": "Hold mis-edged neighbours",
  "settings.field.neighborSuspectTurns.hint": "An edge flagged as unrelated for this many turns in a row is left out of the neighbourhood block (0 = off, default 3). The graph is not touched and the ledger is kept: mute it with the nebula_link tool and the edge is cleared on the spot; if nothing is done, it comes back after three quiet turns.",
  "settings.field.neighborSoloEdge.label": "Alternate weak lone neighbours",
  "settings.field.neighborSoloEdge.hint": "A block holding a single neighbour below this strength (0–1, default 0.55, 0 = off) is treated as a faint side hint and injected every other turn. Measured on the real library: lone neighbours between 0.35 and 0.55 turn up on most operational turns — about 190 characters for one loosely related link — while a lone neighbour at 0.68+ is a real lead and keeps coming every turn. The same neighbour never repeats anyway (per-session ledger), so what is saved is the fresh weak one.",
  "settings.field.neighborMinScore.hint": "Neighbours weaker than this are dropped (0–1; measured default 0.35). A turn whose neighbours are all weak injects nothing rather than padding with noise.",
  "settings.group.reply": "Tool replies",
  "settings.field.expiry.label": "Freshness expiry",
  "settings.field.expiry.hint": "Accept an expires_hint on write/update and remind readers when an entry is past its date. Expired entries stay in the results and are only pushed down — never deleted or archived. Off restores 0.48 replies byte for byte.",
  "settings.group.ambient": "Live snapshot",
  "settings.group.ambient.blurb": "A short status block appended to every turn: how much is remembered, your standing rules, open todos and active projects.",
  "settings.field.ambient.label": "Live snapshot each turn",
  "settings.field.ambient.hint": "Appended to the runtime context (never the prompt prefix), so it may change every turn without breaking the prefix cache. Turn it off and the assistant only sees what it thinks to look up.",
  "settings.field.ambientMaxChars.label": "Snapshot budget",
  "settings.field.ambientMaxChars.hint": "Characters. Over budget it is cut line by line; from 900 up it also lists more rules and projects. 0 turns it off even when the switch is on.",
  "settings.field.projectMaxChars.label": "Project overview cap",
  "settings.field.projectMaxChars.hint": "How many characters memory_project may return (0 = no cap). Past the cap it answers with an index instead of the full text: group headings, one line per entry with its full id, level and first sentence, then how many entries were left out. Measured on the real library: median 7,554 characters, largest 27,319, and 96% of the spend sat in calls over 3,000 — the index keeps the same entries reachable through memory_read. memory_project budget=<n> overrides it for one call, budget=0 returns everything.",
  "settings.field.compatAliases.label": "Legacy tool aliases",
  "settings.field.compatAliases.hint": "Also exposes the old names (memory_remember, nebula_link…) so other prompts keep working. Off keeps only the unified tools and costs fewer schema tokens.",
  "settings.field.topicPages.label": "Topic page index",
  "settings.field.topicPages.hint": "Builds one index page per project so retrieval hits the page first, then the entries. Off by default.",
  "settings.field.multiQuery.label": "Multi-query expansion",
  "settings.field.multiQuery.hint": "conservative adds one synonym pass; off restores single-query behaviour bit for bit.",
  "settings.field.rerank.label": "Cross-encoder rerank",
  "settings.field.rerank.hint": "Re-scores every candidate before ordering. Off saves one model call, but long-tail recall drops.",
  "settings.field.rerankWeight.label": "Rerank fusion weight",
  "settings.field.rerankWeight.hint": "How much the rerank score counts against the vector score. Higher trusts the reranker more.",
  "settings.field.rerankPool.label": "Rerank candidate pool",
  "settings.field.rerankPool.hint": "How many candidates enter the reranker; 0 follows the built-in default.",
  "settings.field.rerankCjkWeight.label": "CJK fusion weight",
  "settings.field.rerankCjkWeight.hint": "Weight for Chinese queries. Empty follows the general weight above; invalid values fall back too.",
  "settings.field.rerankCjkPool.label": "CJK candidate pool",
  "settings.field.rerankCjkPool.hint": "Candidate pool size used for Chinese queries.",
  "settings.field.rerankCjkModelDir.label": "CJK rerank model dir",
  "settings.field.rerankCjkModelDir.hint": "Empty reads DSH_RERANK_CJK_MODEL_DIR. A value here takes precedence.",
  "settings.field.consolidate.label": "Consolidate mode",
  "settings.field.consolidate.hint": "Merges several entries on one topic. suggest only lists candidates and touches nothing.",
  "settings.field.autoSupersede.label": "Auto-supersede",
  "settings.field.autoSupersede.hint": "When a new entry conflicts with an old one, marks the old one stale. Nothing is deleted.",
  "settings.field.guideMaxChars.label": "Guide text budget",
  "settings.field.redactMode.label": "Read-path redaction",
  "settings.field.redactMode.hint": "Replace recognised API keys and tokens in memory read replies with [redacted:kind]. Writing, export and CLI never pass through here.",
  "settings.opt.mark": "mark (keep prefix)",
  "settings.opt.mask": "mask (hide prefix)",
  "settings.field.guideMaxChars.hint": "Characters for the first-turn guide injection. Over the budget it is cut on paragraph boundaries.",
  "settings.group.rerank": "Reranking",
  "settings.group.runtime": "Runtime",
  "settings.group.base.blurb": "The master switch and the retrieval dialect this project speaks.",
  "settings.group.inject.blurb": "What gets pushed into the prompt, how much of it, and how often.",
  "settings.group.neighbor.blurb": "One hop out along the star map, for context a single hit cannot carry.",
  "settings.group.rerank.blurb": "A second pass that reorders candidates before they reach the prompt.",
  "settings.group.reflect.blurb": "Turning finished turns into durable memories.",
  "settings.group.delegate.blurb": "Which model the background workers run on.",
  "settings.group.dream.blurb": "The nightly sweep that merges, dedupes and retires entries.",
  "settings.group.reply.blurb": "How much text tool replies are allowed to return.",
  "settings.group.language.blurb": "Which language the injected prompts are written in.",
  "settings.group.storage.blurb": "Where the library lives on disk.",
  "settings.group.runtime.blurb": "Read-only facts about this running process.",
  "settings.search.placeholder": "Search settings",
  "settings.notes.title": "Notes",
  "settings.notes.body": "Every change is written the moment you leave a field; nothing is staged.",
  "settings.ledger.title": "Ledgers (read-only)",
  "settings.ledger.blurb": "Injection and token usage read straight from the local logs; this card never writes.",
  "settings.ledger.refresh": "Refresh",
  "settings.ledger.loading": "Reading…",
  "settings.ledger.token": "Token estimate",
  "settings.ledger.estimate": "~{low}–{high} tokens from {chars} characters; an order of magnitude, not a bill.",
  "settings.ledger.inject": "Injection ledger",
  "settings.ledger.cost": "Tool-call cost ledger",
  "settings.ledger.empty": "No entries yet.",
  "settings.ledger.error": "Ledger route failed: {error}",
  "settings.ledger.rounds": "Injection rounds",
  "settings.ledger.hitRate": "Hit rate",
  "settings.ledger.chars": "Injected chars",
  "settings.ledger.calls": "Tool calls",
  "settings.ledger.success": "Success rate",
  "settings.ledger.flow": "Flow chars",
  "settings.ledger.injectMix": "Injection mix",
  "settings.ledger.costMix": "Cost mix",
  "settings.ledger.blocked": "Blocked",
  "settings.ledger.noBlocked": "Nothing blocked.",
  "settings.ledger.noTools": "No tool calls yet.",
  "settings.ledger.raw": "Raw detail (injection · cost)",
  "settings.ledger.roundsHint": "{n} rounds with memory",
  "settings.ledger.hitHint": "{hit} hit / {blocked} blocked",
  "settings.ledger.charsHint": "{n} chars per round",
  "settings.ledger.callsHint": "{n} failed",
  "settings.ledger.okHint": "{n} ms average",
  "settings.ledger.flowHint": "{n} chars per call",
  "settings.ledger.turns": "{n} rounds",
  "settings.ledger.times": "{n} calls",
  "settings.ledger.charsUnit": "{n} chars",
  "settings.ledger.neighbor": "Neighborhood {a}/{b} rounds",
  "settings.ledger.sessions": "{n} sessions",
  "settings.ledger.bodyCut": "{n} truncated",
  "settings.ledger.reason.empty": "No match",
  "settings.ledger.reason.floor": "Below floor",
  "settings.ledger.reason.literal": "Literal only",
  "settings.ledger.reason.budget": "Budget spent",
  "settings.ledger.reason.repeat": "Same topic",
  "settings.ledger.reason.margin": "Too far behind",
  "settings.runtime.ns": "Namespace",
  "settings.runtime.mode": "Scope mode",
  "settings.runtime.writable": "Writable",
  "settings.runtime.status": "Scope status",
  "settings.dirty": "{n} changed",
  "settings.livehint": "Changes apply immediately",
  "settings.noMatch": "No setting matches",
  "settings.opt.off": "Off",
  "settings.opt.on": "On",
  "settings.opt.auto": "Auto",
  "settings.opt.suggest": "Suggest only",
  "settings.opt.conservative": "Conservative",
  "settings.field.reflect.label": "Automatic reflection",
  "settings.field.reflect.hint": "Review memory automatically after a task ends",
  "settings.field.reflectTurns.label": "Reflection trigger turns",
  "settings.field.reflectTurns.hint": "Consecutive tool steps inside one task needed to trigger at the end",
  "settings.field.delegateModel.label": "Reflection/dream model override",
  "settings.field.delegateModel.hint": "Empty = the main model throughout. When set, reflection and dream turns run on that model and switch back to the main model at the end of the turn (the rest of the conversation is unaffected); 'provider/model' selects the route, 'model' only changes the model name",
  "settings.field.delegateModel.placeholder": "e.g. zai-coding-cn/glm-5.3-flash",
  "settings.field.delegateEffort.label": "Reasoning effort for the delegate model",
  "settings.field.delegateEffort.hint": "Empty = strip the main session's reasoning effort (default, recommended: requests fail outright with UNSUPPORTED_REASONING_EFFORT if the target model does not declare efforts). 'inherit' keeps the main effort; or set a value the delegate model supports (e.g. high)",
  "settings.field.delegateEffort.placeholder": "empty = strip; inherit / low / medium / high",
  "fold.body.unloaded": "This turn's content is not loaded yet (not mounted under virtual scrolling) \u2014 scroll to that turn and it fills in automatically",
  "settings.field.dreamEnabled.label": "Idle consolidation switch",
  "settings.field.dream.idleMinutes.label": "Idle minutes",
  "settings.field.dream.idleMinutes.hint": "A window idle for this many minutes allows a dream",
  "settings.field.dream.suppressWindows.label": "Peak-hour suppression windows",
  "settings.field.dream.suppressWindows.hint": 'Comma-separated "HH:MM-HH:MM"; no dream is triggered inside these windows',
  "settings.field.dream.suppressLeadMinutes.label": "Extra suppression before peak (minutes)",
  "settings.field.dream.checkMinutes.label": "Check interval (minutes)",
  "settings.field.dream.timeZone.label": "Timezone for suppression windows",
  "settings.field.dream.timeZone.hint": "Peak windows are computed in this fixed timezone (independent of the system clock)",
  "settings.field.dream.rulesReviewDays.label": "Rules anti-churn days",
  "settings.field.dream.rulesReviewDays.hint": "Stable rules whose updated_at is older than this many days skip dream round 1; 0 = no filter",
  "settings.field.promptLang.label": "Prompt and retrieval language",
  "settings.field.promptLang.hint": "Empty = zh by default (sessions that never configured it get a one-time first-run guide); 'en' = built-in English pack. The UI language is unrelated \u2014 that follows the DSH language setting. The language must match the one you speak, or keyword hit rates drop",
  "settings.field.promptLang.placeholder": "zh / en",
  // ── date and time ─────────────────────────────────────────────────────────
  "datetime.ymd": "{m}/{d}",
  "datetime.ymdFull": "{y}/{m}/{d}"
};

// src/i18n/zh.ts
var zh = {
  // ── 反思 / dream 轮横条 ────────────────────────────────────────────────────
  "fold.title.reflect": "\u8BB0\u5FC6\u53CD\u601D",
  "fold.title.dream": "\u8BB0\u5FC6\u68A6\u5883\u4EFB\u52A1",
  "fold.status.running": "{title}\u8FDB\u884C\u4E2D\u2026",
  "fold.hint.running": "\uFF08\u63D2\u8BDD\u4F1A\u62FC\u8FDB\u672C\u8F6E\uFF09",
  "fold.status.interrupted": "{title}\u5DF2\u4E2D\u65AD",
  "fold.status.remembered": "{title} \xB7 \u65B0\u589E\u8BB0\u5FC6 {n} \u6761",
  "fold.status.updated": "{title} \xB7 \u5DF2\u66F4\u65B0 {n} \u6761",
  "fold.status.nothing": "{title} \xB7 \u65E0\u9700\u8BB0\u5FC6",
  // ── 记忆注入横条 ──────────────────────────────────────────────────────────
  "inject.bar": "\u5DF2\u6CE8\u5165\u8BB0\u5FC6",
  "inject.kind.first": "\uFF08\u957F\u671F\u8BB0\u5FC6\uFF09",
  "inject.kind.hit": "\uFF08\u5173\u952E\u8BCD\u547D\u4E2D\uFF09",
  "inject.expand": "\u70B9\u51FB\u5C55\u5F00",
  "inject.collapse": "\u70B9\u51FB\u6536\u8D77",
  "inject.copy": "\u590D\u5236",
  "inject.copied": "\u5DF2\u590D\u5236",
  "inject.result": "\u3010\u7ED3\u679C\u3011",
  // ── delegate 打点气泡 ─────────────────────────────────────────────────────
  "notice.reflect.running": "\u25B8 \u8BB0\u5FC6\u53CD\u601D\u4EFB\u52A1\u8FDB\u884C\u4E2D\u2026\u2026",
  "notice.reflect.done": "\u25B8 \u8BB0\u5FC6\u53CD\u601D\u4EFB\u52A1\u5DF2\u5B8C\u6210\u3002",
  "notice.dream.running": "\u25B8 \u68A6\u5883\u8BB0\u5FC6\u6574\u7406\u4EFB\u52A1\u8FDB\u884C\u4E2D\u2026\u2026",
  "notice.dream.done": "\u25B8 \u68A6\u5883\u8BB0\u5FC6\u6574\u7406\u4EFB\u52A1\u5DF2\u5B8C\u6210\u3002",
  "notice.dream.interrupted": "\u25B8 \u68A6\u5883\u8BB0\u5FC6\u6574\u7406\u5DF2\u4E2D\u65AD\uFF0C\u7A0D\u540E\u81EA\u52A8\u91CD\u8BD5\u3002",
  // ── 会话菜单 ──────────────────────────────────────────────────────────────
  "part.menu": "\u8BB0\u5FC6\u53C2\u4E0E",
  "part.state.active": "\u529F\u80FD\u5168\u5F00",
  "part.state.writeonly": "\u4E0D\u81EA\u52A8\u6CE8\u5165",
  "part.state.readonly": "\u4E0D\u81EA\u52A8\u6574\u7406",
  "part.state.exited": "\u53EA\u7528\u5DE5\u5177",
  "part.panel.inject": "\u81EA\u52A8\u6CE8\u5165\uFF08\u9996\u8F6E\u3001\u6BCF\u8F6E\u3001\u538B\u7F29\u540E\u91CD\u6CE8\u5165\uFF09",
  "part.panel.consolidate": "\u81EA\u52A8\u6574\u7406\uFF08\u53CD\u601D\u3001\u68A6\u5883\uFF09",
  "part.panel.on": "\u6253\u5F00",
  "part.panel.off": "\u5173\u95ED",
  // ── 设置页 ────────────────────────────────────────────────────────────────
  "settings.title": "\u5B8F\u8BB0\u5FC6",
  "settings.summary": "\u8DE8\u4F1A\u8BDD\u8BB0\u5FC6\u63D2\u4EF6\u7684\u5168\u90E8\u8BBE\u7F6E\u3002\u6539\u52A8\u4FDD\u5B58\u5728 DSH \u8BBE\u7F6E\u91CC\uFF08\u5B57\u6BB5\u7EA7\uFF0C\u300C\u6062\u590D\u9ED8\u8BA4\u300D= \u56DE\u5230\u63D2\u4EF6\u51FA\u5382\u9ED8\u8BA4\uFF0C\u4E0D\u53D7 patch \u88C5\u914D\u57FA\u7EBF\u5F71\u54CD\uFF09\uFF1B\u751F\u6548\u662F\u5373\u65F6\u7684\uFF1A\u878D\u5408\u5C42\u5B57\u6BB5\u91CD\u5EFA\u5DE5\u5177\u9762\uFF0C\u8BB0\u5FC6\u5F15\u64CE\u5B57\u6BB5\u4F1A\u91CD\u65B0\u88C5\u914D\uFF08\u626B\u63CF\u4F1A\u91CD\u542F\uFF09\u3002",
  "settings.loading": "\u5B8F\u8BB0\u5FC6\u914D\u7F6E\u52A0\u8F7D\u4E2D\u2026",
  "settings.unavailable": "\u5F53\u524D\u8FDE\u63A5\u6CA1\u6709\u8BBE\u7F6E\u5199\u5165\u901A\u9053\uFF0C\u8FD9\u4E00\u9879\u5B58\u4E0D\u4E0B\u53BB\uFF08\u5176\u4F59\u529F\u80FD\u4E0D\u53D7\u5F71\u54CD\uFF09\u3002",
  "settings.readonly": "\u5F53\u524D\u8FDE\u63A5\u662F\u53EA\u8BFB\u7684\uFF0C\u8BBE\u7F6E\u6539\u4E0D\u4E86\u3002",
  "settings.saved": "\u5DF2\u4FDD\u5B58 \u2713 \u5DF2\u751F\u6548",
  "settings.badge.override": "\u5DF2\u8986\u76D6",
  "settings.badge.default": "\u9ED8\u8BA4",
  "settings.reset": "\u6062\u590D\u9ED8\u8BA4",
  "settings.saveFailed": "\u4FDD\u5B58\u5931\u8D25\uFF1A{error}",
  "settings.saveNotApplied": "\u4FDD\u5B58\u672A\u751F\u6548\uFF1A\u5199\u5165\u88AB\u670D\u52A1\u5668\u62D2\u7EDD\uFF08\u53EF\u80FD\u672A\u901A\u8FC7\u6821\u9A8C\uFF09\uFF0C\u5DF2\u6062\u590D\u663E\u793A\u670D\u52A1\u5668\u5F53\u524D\u503C\u3002",
  "settings.resetFailed": "\u6062\u590D\u9ED8\u8BA4\u5931\u8D25\uFF1A{error}",
  "settings.resetNotApplied": "\u6062\u590D\u9ED8\u8BA4\u672A\u751F\u6548\uFF0C\u8BF7\u91CD\u8BD5\u3002",
  "settings.suppress.format": '\u65F6\u6BB5\u683C\u5F0F\u5E94\u4E3A "HH:MM-HH:MM"\uFF0C\u6536\u5230 "{value}"',
  "settings.suppress.atLeastOne": "\u81F3\u5C11\u4E00\u4E2A\u65F6\u6BB5",
  "settings.group.base": "\u57FA\u7840",
  "settings.group.inject": "\u6CE8\u5165\u4E0E\u547D\u4E2D",
  "settings.group.reflect": "\u53CD\u601D",
  "settings.group.delegate": "\u6574\u7406\u4EFB\u52A1\u6A21\u578B",
  "settings.group.dream": "\u7A7A\u95F2\u6574\u7406\uFF08dream\uFF09",
  "settings.group.language": "\u8BED\u8A00",
  "settings.group.storage": "\u76EE\u5F55\u4E0E\u8FC1\u79FB",
  "settings.field.enabled.label": "\u603B\u5F00\u5173",
  "settings.field.enabled.hint": "\u5173\u95ED\u540E\u6CE8\u5165\u3001\u53CD\u601D\u3001\u8BB0\u5FC6\u5DE5\u5177\u5168\u90E8\u505C\u7528",
  "settings.field.projectDir.label": "\u8BB0\u5FC6\u76EE\u5F55",
  "settings.field.projectDir.hint": "\u76F8\u5BF9\u5DE5\u4F5C\u533A\u7684\u6570\u636E\u76EE\u5F55",
  "settings.field.homeDir.label": "\u5168\u5C40\u6570\u636E\u76EE\u5F55",
  "settings.field.homeDir.hint": "\u65E5\u5FD7\u7B49\u5B9E\u4F8B\u7EA7\u6570\u636E\u7684\u5B58\u653E\u4F4D\u7F6E\u3002\u5207\u6362\u540E\u81EA\u52A8\u628A\u65E7\u76EE\u5F55\u5185\u5BB9\u8FC1\u8FC7\u53BB\uFF08\u540C\u76D8\u79FB\u52A8/\u8DE8\u76D8\u590D\u5236\uFF09\uFF1B\u8DE8\u76D8\u590D\u5236\u65F6\u65E7\u76EE\u5F55\u4FDD\u7559\uFF0C\u786E\u8BA4\u65E0\u8BEF\u540E\u8BF7\u624B\u52A8\u5220\u9664\u3002\u82E5\u591A\u4E2A dsh \u5B9E\u4F8B\u5171\u4EAB\u540C\u4E00\u76EE\u5F55\uFF0C\u8BF7\u540C\u6B65\u4FEE\u6539\u5176\u4ED6\u5B9E\u4F8B\u7684\u8BBE\u7F6E\u3002",
  "settings.field.homeDir.preset.default": "\u7CFB\u7EDF\u7528\u6237\u4E3B\u76EE\u5F55\uFF08\u9ED8\u8BA4\uFF09",
  "settings.field.homeDir.preset.dshStorage": "DSH \u6839\u76EE\u5F55 Storage",
  "settings.field.homeDir.preset.pluginRoot": "\u63D2\u4EF6\u672C\u4F53\u6839\u76EE\u5F55",
  "settings.field.homeDir.preset.custom": "\u81EA\u5B9A\u4E49\u8DEF\u5F84",
  "settings.mirrorReadonly": "\u5F53\u524D\u4E3A\u975E\u672C\u673A\u8FDE\u63A5\uFF1Adsh \u5C06\u8BBE\u7F6E\u9875\u964D\u4E3A\u53EA\u8BFB\u955C\u50CF\uFF0C\u4EFB\u4F55\u4FEE\u6539\u90FD\u4E0D\u4F1A\u88AB\u4FDD\u5B58\u3002\u8BF7\u5728\u5BBF\u4E3B\u672C\u673A\u901A\u8FC7 127.0.0.1 \u8BBF\u95EE dsh \u540E\u518D\u4FEE\u6539\u914D\u7F6E\u3002",
  "settings.field.autoMigrate.label": "\u81EA\u52A8\u8FC1\u79FB\u65E7\u5E93",
  "settings.field.autoMigrate.hint": "\u9996\u6B21\u6253\u5F00 v1 \u5E93\u65F6\u81EA\u52A8\u8FC1\u79FB PROJECT.md",
  "settings.field.hitTopK.label": "\u6BCF\u6761\u6D88\u606F\u547D\u4E2D\u6761\u6570\u4E0A\u9650",
  "settings.field.hitTopK.hint": "\u5173\u952E\u8BCD\u547D\u4E2D\u6CE8\u5165\u7684\u6761\u76EE\u4E0A\u9650\uFF08fact/lesson/rules/topic\uFF09",
  "settings.field.titleMax.label": "\u5BFC\u5F15\u6807\u9898\u622A\u65AD\u957F\u5EA6",
  "settings.field.titleMax.hint": "\u8BB0\u5FC6\u5BFC\u5F15\u91CC\u9879\u76EE\u5217\u8868\u7684\u622A\u65AD\u957F\u5EA6\uFF08\u5B57\u7B26\uFF09",
  "settings.field.injectMaxChars.label": "\u6CE8\u5165\u957F\u5EA6\u4E0A\u9650",
  "settings.field.injectMaxChars.hint": "\u6BCF\u6B21\u957F\u671F\u8BB0\u5FC6\u6CE8\u5165\u7684\u5B57\u7B26\u9884\u7B97\uFF08\u957F\u671F\u8BB0\u5FC6 / \u9879\u76EE\u6BB5 / \u91CD\u653E / \u547D\u4E2D\u6761\u76EE\uFF09\u30020\uFF1D\u4E0D\u9650\uFF1B\u538B\u7F29\u6309\u53E5\u5B50\u76F8\u5173\u5EA6\u4FDD\u7559\uFF0C\u538B\u7F29\u4E86\u4E00\u5B9A\u4F1A\u81EA\u8FF0\u3002",
  "settings.group.neighbor": "\u661F\u56FE\u90BB\u57DF",
  "settings.field.injectFloor.label": "\u547D\u4E2D\u76F8\u5173\u5EA6\u95F8",
  "settings.field.injectFloor.hint": "\u5173\u952E\u8BCD\u547D\u4E2D\u5206\u6570\u4F4E\u4E8E\u5B83\u7684\u4E0D\u6CE8\u5165\uFF080\u20131\uFF0C0\uFF1D\u5173\u95F8\uFF09\u30020.35 \u662F\u5B9E\u6D4B\u9ED8\u8BA4\u503C\uFF1A\u5F3A\u547D\u4E2D\u7167\u65E7\u8FDB\u6765\uFF0C\u53EA\u6CBE\u4E00\u4E2A\u8BCD\u7684\u788E\u7247\u88AB\u6321\u5728\u5916\u9762\u3002",
  "settings.field.injectQuestionFloor.label": "\u95EE\u53E5\u964D\u6863\u7CFB\u6570",
  "settings.field.injectQuestionFloor.hint": "\u5E26\u300C\u600E\u4E48\uFF0F\u4E3A\u4EC0\u4E48\uFF0F\u54EA\u91CC\uFF0F\u5982\u4F55\u300D\u8FD9\u7C7B\u7591\u95EE\u8BCD\u7684\u95EE\u53E5\uFF0C\u6309\u4E0A\u4E00\u9879\u95F8\u95E8 \u00D7 \u672C\u7CFB\u6570 \u5224\uFF080\u20131\uFF0C1\uFF1D\u5173\uFF09\u3002\u9ED8\u8BA4 0.6\uFF1A\u5B9E\u6D4B\u300Cgit push \u5728 pwsh \u91CC\u5361\u4F4F\u600E\u4E48\u529E\u300D\u8FD9\u7C7B\u771F\u95EE\u53E5\u5206\u6570 0.26\u20130.29\uFF0C\u88AB 0.35 \u6321\u5728\u95E8\u5916\uFF1B\u540C\u6837\u5206\u6570\u7684\u7948\u4F7F\u53E5\uFF08\u63D0\u4EA4\u5E76\u63A8\u9001\uFF09\u7167\u65E7\u6321\u4F4F\u3002",
  "settings.field.injectBodyMax.label": "\u5355\u6761\u6B63\u6587\u57FA\u51C6\u4E0A\u9650",
  "settings.field.injectBodyMax.hint": "\u5355\u6761\u8BB0\u5FC6\u6700\u591A\u6CE8\u5165\u591A\u5C11\u5B57\u7684\u6B63\u6587\uFF080\uFF1D\u6574\u6761\uFF09\u3002\u6BCF\u8F6E\u6309\u540D\u6B21\u5206\u914D\uFF1A\u6700\u8D34\u95EE\u7684\u90A3\u6761\u7ED9\u4E24\u500D\u57FA\u51C6\uFF0C\u5176\u4F59\u5404\u7ED9\u516D\u6210\u3002\u8D85\u957F\u6761\u76EE\u4FDD\u7559\u9996\u53E5\u4E0E\u6700\u8D34\u95EE\u7684\u90A3\u4E00\u53E5\uFF0C\u5E76\u81EA\u8FF0\u6298\u53E0\u4E86\u591A\u5C11\u5B57\uFF1B\u8981\u5168\u6587\u7528 memory_read\u3002",
  "settings.field.injectSessionBudget.label": "\u4F1A\u8BDD\u6CE8\u5165\u9884\u7B97",
  "settings.field.injectSessionBudget.hint": "\u4E00\u6B21\u4F1A\u8BDD\u91CC\u5173\u952E\u8BCD\u547D\u4E2D\u6CE8\u5165\u4E00\u5171\u5141\u8BB8\u591A\u5C11\u5B57\uFF080\uFF1D\u4E0D\u9650\uFF09\u3002\u82B1\u5B8C\u5C31\u4E0D\u518D\u6CE8\u5165\uFF0C\u6A21\u578B\u8981\u4EC0\u4E48\u53EF\u4EE5\u81EA\u5DF1 memory_search\u3002",
  "settings.field.injectRepeatSim.label": "\u540C\u8BDD\u9898\u6291\u5236",
  "settings.field.injectRepeatSim.hint": "\u8FD9\u4E00\u8F6E\u7684\u95EE\u53E5\u4E0E\u4E0A\u4E00\u6B21\u6CE8\u5165\u65F6\u7684\u95EE\u53E5\u91CD\u5408\u5230\u8FD9\u4E2A\u7A0B\u5EA6\uFF080\u20131\uFF0C1\uFF1D\u5173\uFF0C\u9ED8\u8BA4 0.25\uFF09\uFF0C\u5C31\u53EA\u6CE8\u5165\u6BD4\u4E0A\u4E00\u8F6E\u6700\u597D\u90A3\u6761\u660E\u663E\u66F4\u76F8\u5173\u7684\u6761\u76EE\u2014\u2014\u8FFD\u95EE\u4E0D\u518D\u91CD\u590D\u770B\u540C\u4E00\u6279\u90BB\u5C45\u3002",
  "settings.field.injectMarginRatio.label": "\u966A\u8DD1\u7EBF",
  "settings.field.injectMarginRatio.hint": "\u7B2C\u4E8C\u540D\u5206\u6570\u4E0D\u5230\u7B2C\u4E00\u540D\u8FD9\u4E2A\u6BD4\u4F8B\uFF080\u20131\uFF0C0\uFF1D\u5173\uFF0C\u9ED8\u8BA4 0.2\uFF09\u5C31\u4E0D\u6CE8\u5165\uFF1A\u5B83\u591A\u534A\u53EA\u662F\u6CBE\u4E86\u540C\u4E00\u4E2A\u6CDB\u8BCD\uFF0C\u800C\u90A3 200\u2013400 \u5B57\u8FDB\u4E86\u4E0A\u4E0B\u6587\u8FD8\u8981\u6BCF\u8F6E\u91CD\u65B0\u8BA1\u8D39\u3002\u7B2C\u4E00\u540D\u6C38\u8FDC\u4FDD\u7559\uFF1B\u88AB\u780D\u7684\u6761\u76EE\u4E0D\u7B97\u300C\u5DF2\u7ED9\u8FC7\u300D\uFF0C\u4E0B\u4E00\u8F6E\u5B83\u6210\u4E86\u7B2C\u4E00\u540D\u7167\u5E38\u8FDB\u6765\u3002\u5B9E\u6D4B 15 \u53E5\u771F\u5B9E\u95EE\u53E5\uFF1A\u4E24\u5019\u9009\u7684\u8F6E\u6B21\u843D\u5728 0.04\u20130.08\uFF08\u966A\u8DD1\uFF09\u4E0E 0.71\uFF08\u4E24\u6761\u90FD\u771F\u76F8\u5173\uFF09\u4E24\u5904\uFF0C0.2 \u6B63\u597D\u5728\u7A7A\u5E26\u91CC\u3002",
  "settings.field.injectReinjectTurns.label": "\u4F1A\u8BDD\u5185\u91CD\u65B0\u8FDB\u5019\u9009",
  "settings.field.injectReinjectTurns.hint": "\u672C\u4F1A\u8BDD\u5DF2\u7ECF\u7ED9\u8FC7\u7684\u6761\u76EE\uFF0C\u9694\u591A\u5C11\u8F6E\u4E4B\u540E\u53EF\u4EE5\u91CD\u65B0\u8FDB\u5019\u9009\uFF080\uFF1D\u6C38\u4E0D\u653E\u56DE\uFF0C\u9ED8\u8BA4 12\uFF09\u3002\u8D85\u8FC7\u8FD9\u4E2A\u8F6E\u6570\uFF0C\u4EE5\u524D\u7ED9\u8FC7\u7684\u6761\u76EE\u5982\u679C\u53C8\u662F\u6700\u8D34\u95EE\u7684\uFF0C\u4F1A\u518D\u7ED9\u4E00\u904D\u2014\u2014\u957F\u4F1A\u8BDD\u91CC\u8BDD\u9898\u7ED5\u56DE\u6765\u65F6\u4E0D\u81F3\u4E8E\u7A7A\u7740\uFF1B\u65E7\u6761\u76EE\u672C\u6765\u5C31\u5728\u4E0A\u4E0B\u6587\u91CC\uFF0C\u591A\u7ED9\u4E00\u904D\u53EA\u662F\u591A\u82B1\u5B57\uFF0C\u4E0D\u7ED9\u662F\u76F4\u63A5\u4E22\u80FD\u529B\u3002",
  "settings.field.injectTurnMaxChars.label": "\u6BCF\u8F6E\u6CE8\u5165\u603B\u4E0A\u9650",
  "settings.field.injectTurnMaxChars.hint": "\u4E00\u8F6E\u91CC\u957F\u671F\u8BB0\u5FC6\u4E00\u5171\u5141\u8BB8\u591A\u5C11\u5B57\uFF080\uFF1D\u4E0D\u9650\uFF09\u3002\u547D\u4E2D\u6CE8\u5165\u5148\u82B1\uFF0C\u661F\u56FE\u90BB\u57DF\u53EA\u80FD\u82B1\u5269\u4E0B\u7684\uFF1B\u5269\u4E0B\u7684\u4E0D\u591F\u5F00\u4E00\u5757\uFF0C\u8FD9\u8F6E\u5C31\u4E00\u6761\u90BB\u5C45\u90FD\u4E0D\u5E26\u3002\u8FD9\u662F\u538B\u5728\u300C\u5355\u6B21\u547D\u4E2D\u4E0A\u9650\u300D\u300C\u4F1A\u8BDD\u9884\u7B97\u300D\u4E4B\u4E0A\u7684\u7B2C\u4E09\u5C42\u603B\u8D26\u3002",
  "settings.field.neighborInject.label": "\u6BCF\u8F6E\u5E26\u661F\u56FE\u90BB\u57DF",
  "settings.field.neighborInject.hint": "\u6BCF\u8F6E\u628A\u300C\u8FD9\u53E5\u8BDD\u5728\u661F\u56FE\u91CC\u8FDE\u7740\u8C01\u300D\u8FFD\u52A0\u8FDB\u4E0A\u4E0B\u6587\u3002\u5173\u6389\u5C31\u9000\u56DE\u300C\u6A21\u578B\u4E0D\u67E5\u5C31\u6CA1\u6709\u300D\u3002",
  "settings.field.neighborMax.label": "\u6BCF\u8F6E\u90BB\u5C45\u6761\u6570",
  "settings.field.neighborMax.hint": "\u6BCF\u8F6E\u6700\u591A\u5E26\u51E0\u6761\u90BB\u5C45\uFF080\uFF1D\u4E00\u6761\u90FD\u4E0D\u5E26\uFF09\u3002",
  "settings.field.neighborChars.label": "\u90BB\u57DF\u5757\u5B57\u7B26\u4E0A\u9650",
  "settings.field.neighborChars.hint": "\u90BB\u57DF\u90A3\u4E00\u5757\uFF08\u542B\u6807\u9898\u4E0E\u300C\u770B\u8DEF\u5F84 / \u65AD\u8FB9\u300D\u6307\u5F15\uFF09\u6700\u591A\u591A\u5C11\u5B57\u7B26\u3002",
  "settings.field.neighborMinScore.label": "\u90BB\u5C45\u5F3A\u5EA6\u4E0B\u9650",
  "settings.field.neighborSuspectTurns.label": "\u9519\u8FB9\u5148\u4E0D\u5E26",
  "settings.field.neighborSuspectTurns.hint": "\u4E00\u8DF3\u8FDE\u7740\u8FD9\u4E48\u591A\u8F6E\u88AB\u6807\u300C\u672A\u6CBE\u8BCD\u300D\u5C31\u5148\u4E0D\u5E26\uFF080\uFF1D\u5173\uFF0C\u9ED8\u8BA4 3\uFF09\u3002\u56FE\u4E0D\u52A8\u3001\u8D26\u7559\u7740\uFF1A\u786E\u8BA4\u65E0\u5173\u5C31\u7528 nebula_link \u7684 mute \u65AD\u6389\uFF08a\u3001b \u5199\u4E24\u7AEF id\uFF09\uFF0C\u5F53\u573A\u9500\u8D26\uFF1B\u4E0D\u7406\u5B83\u5219\u4E09\u8F6E\u540E\u81EA\u52A8\u653E\u56DE\u3002",
  "settings.field.neighborSoloEdge.label": "\u8FB9\u7F18\u5355\u6761\u9694\u8F6E\u5E26",
  "settings.field.neighborSoloEdge.hint": "\u4E00\u5757\u91CC\u53EA\u5269\u4E00\u6761\u90BB\u5C45\u3001\u5F3A\u5EA6\u53C8\u4F4E\u4E8E\u8FD9\u4E2A\u503C\uFF080\u20131\uFF0C\u9ED8\u8BA4 0.55\uFF0C0\uFF1D\u5173\uFF09\uFF0C\u5C31\u6309\u8FB9\u7F18\u7EBF\u7D22\u5904\u7406\uFF1A\u5E26\u4E00\u8F6E\u3001\u4F11\u4E00\u8F6E\u3002\u5B9E\u6D4B\u771F\u5E93\u4E0A 0.35\u20130.55 \u7684\u5355\u6761\u5360\u64CD\u4F5C\u578B\u8F6E\u6B21\u7684\u4E00\u5927\u534A\uFF0C\u6BCF\u5757\u7EA6 190 \u5B57\u53EA\u6362\u6765\u4E00\u53E5\u300C\u6CBE\u4E00\u4E2A\u8BCD\u300D\u7684\u6A2A\u5411\u7EBF\u7D22\uFF1B0.68 \u4EE5\u4E0A\u90A3\u79CD\u5355\u6761\u662F\u771F\u7EBF\u7D22\uFF0C\u7167\u65E7\u6BCF\u8F6E\u5E26\u3002\u540C\u4E00\u6761\u90BB\u5C45\u672C\u6765\u5C31\u4E0D\u4F1A\u91CD\u590D\u5E26\uFF08\u4F1A\u8BDD\u8D26\uFF09\uFF0C\u8FD9\u91CC\u7701\u7684\u53EA\u662F\u65B0\u6765\u7684\u5F31\u90BB\u5C45\u3002",
  "settings.field.neighborMinScore.hint": "\u5F3A\u5EA6\u4F4E\u4E8E\u5B83\u7684\u90BB\u5C45\u4E0D\u6CE8\u5165\uFF080\u20131\uFF0C\u5B9E\u6D4B\u9ED8\u8BA4 0.35\uFF09\uFF1B\u6574\u6279\u90FD\u5F31\u5C31\u4E00\u6761\u90FD\u4E0D\u5E26\uFF0C\u4E0D\u62FF\u566A\u58F0\u51D1\u6570\u3002",
  "settings.group.reply": "\u5DE5\u5177\u56DE\u6267",
  "settings.field.expiry.label": "\u65B0\u9C9C\u5EA6\u8FC7\u671F",
  "settings.field.expiry.hint": "\u5199\u5165/\u66F4\u65B0\u65F6\u63A5\u53D7 expires_hint\uFF0C\u8BFB\u53D6\u65F6\u63D0\u9192\u300C\u8FD9\u6761\u5199\u7740\u4F55\u65F6\u5230\u671F / \u5DF2\u8FC7\u671F\u51E0\u5929\u300D\uFF1B\u8FC7\u671F\u6761\u53EA\u5728\u6392\u5E8F\u91CC\u5F80\u540E\u538B\uFF0C\u4E0D\u5220\u9664\u3001\u4E0D\u5F52\u6863\u3002\u5173\u6389\u540E\u56DE\u6267\u9010\u5B57\u9000\u56DE 0.48\u3002",
  "settings.group.ambient": "\u73B0\u72B6\u5FEB\u7167",
  "settings.group.ambient.blurb": "\u6BCF\u8F6E\u9644\u5728\u6D88\u606F\u5C3E\u90E8\u7684\u4E00\u5C0F\u6BB5\u73B0\u72B6\uFF1A\u8BB0\u4E86\u591A\u5C11\u3001\u4F60\u7684\u89C4\u77E9\u3001\u6CA1\u6765\u5F97\u53CA\u6536\u5C3E\u7684\u4E8B\u3001\u5728\u8DD1\u7684\u9879\u76EE\u3002",
  "settings.field.ambient.label": "\u6BCF\u8F6E\u9644\u4E00\u6BB5\u73B0\u72B6",
  "settings.field.ambient.hint": "\u8FFD\u52A0\u5728\u8FD0\u884C\u65F6\u4E0A\u4E0B\u6587\u5C3E\u90E8\uFF0C\u4E0D\u8FDB\u63D0\u793A\u8BCD\u524D\u7F00\u2014\u2014\u6240\u4EE5\u6BCF\u8F6E\u53D8\u4E5F\u4E0D\u4F1A\u6253\u7A7F\u7F13\u5B58\u3002\u5173\u6389\u5B83\uFF0C\u52A9\u624B\u5C31\u53EA\u80FD\u9760\u4F60\u5F00\u53E3\u53EB\u5B83\u53BB\u67E5\u3002",
  "settings.field.ambientMaxChars.label": "\u5FEB\u7167\u5B57\u6570\u4E0A\u9650",
  "settings.field.ambientMaxChars.hint": "\u8D85\u8FC7\u4E0A\u9650\u6309\u884C\u622A\u65AD\uFF1B\u8C03\u5230 900 \u4EE5\u4E0A\u4F1A\u591A\u5217\u51E0\u6761\u89C4\u77E9\u548C\u9879\u76EE\u3002\u8BBE 0 \u7B49\u4E8E\u5173\u6389\uFF0C\u5F00\u5173\u8FD8\u4EAE\u7740\u4E5F\u4E0D\u51FA\u3002",
  "settings.field.projectMaxChars.label": "\u9879\u76EE\u5168\u666F\u4E0A\u9650",
  "settings.field.projectMaxChars.hint": "memory_project \u4E00\u6B21\u6700\u591A\u56DE\u591A\u5C11\u5B57\uFF080\uFF1D\u4E0D\u9650\uFF09\u3002\u8D85\u4E86\u5C31\u6539\u7ED9\u76EE\u5F55\uFF1A\u6309\u7EC4\u5217\u6807\u9898\u3001\u6BCF\u6761\u4E00\u884C\uFF08\u5B8C\u6574 id\u3001\u5C42\u7EA7\u3001\u9996\u53E5\uFF09\uFF0C\u672B\u5C3E\u81EA\u62A5\u8FD8\u6709\u51E0\u6761\u6CA1\u5217\uFF1B\u539F\u6587\u4E00\u6761\u4E0D\u4E22\uFF0C\u8981\u7528\u5168\u6587\u6309 id \u8C03 memory_read\u3002\u5B9E\u6D4B\u771F\u5E93\u4E2D\u4F4D\u6570 7,554 \u5B57\u3001\u6700\u5927 27,319 \u5B57\uFF0C96% \u7684\u82B1\u8D39\u96C6\u4E2D\u5728\u8D85\u8FC7 3,000 \u5B57\u7684\u90A3\u51E0\u6B21\u8C03\u7528\u4E0A\u3002\u5355\u6B21\u53EF\u7528 memory_project budget=<n> \u8986\u76D6\uFF0Cbudget=0 \u7ED9\u5168\u91CF\u3002",
  "settings.field.compatAliases.label": "\u517C\u5BB9\u65E7\u5DE5\u5177\u540D",
  "settings.field.compatAliases.hint": "\u989D\u5916\u66B4\u9732 memory_remember\u3001nebula_link \u7B49\u65E7\u540D\u7ED9\u522B\u7684\u63D0\u793A\u8BCD\u7528\uFF1B\u5173\u95ED\u65F6\u53EA\u7559\u7EDF\u4E00\u5DE5\u5177\uFF0Cschema \u66F4\u7701 token\u3002",
  "settings.field.topicPages.label": "\u4E3B\u9898\u9875\u9762\u7D22\u5F15",
  "settings.field.topicPages.hint": "\u4E3A\u6BCF\u4E2A\u9879\u76EE\u751F\u6210\u4E00\u9875\u4E3B\u9898\u7D22\u5F15\uFF0C\u68C0\u7D22\u5148\u547D\u4E2D\u9875\u9762\u518D\u53D6\u6761\u76EE\u3002\u9ED8\u8BA4\u5173\u95ED\u3002",
  "settings.field.multiQuery.label": "\u591A\u67E5\u8BE2\u6269\u5C55",
  "settings.field.multiQuery.hint": "conservative \u53EA\u8865\u4E00\u8DEF\u540C\u4E49\u68C0\u7D22\uFF1Boff \u9010\u4F4D\u56DE\u5230\u5355\u67E5\u8BE2\u65E7\u884C\u4E3A\u3002",
  "settings.field.rerank.label": "\u542F\u7528\u4EA4\u53C9\u7CBE\u6392",
  "settings.field.rerank.hint": "\u5BF9\u5019\u9009\u6C60\u9010\u6761\u6253\u5206\u518D\u6392\u5E8F\u3002\u5173\u95ED\u7701\u4E00\u6B21\u6A21\u578B\u8C03\u7528\uFF0C\u4F46\u957F\u5C3E\u53EC\u56DE\u4F1A\u6389\u3002",
  "settings.field.rerankWeight.label": "\u7CBE\u6392\u878D\u5408\u6743\u91CD",
  "settings.field.rerankWeight.hint": "\u7CBE\u6392\u5206\u6570\u4E0E\u5411\u91CF\u5206\u6570\u7684\u878D\u5408\u6743\u91CD\uFF0C\u8D8A\u9AD8\u8D8A\u4FE1\u7CBE\u6392\u3002",
  "settings.field.rerankPool.label": "\u7CBE\u6392\u5019\u9009\u6C60",
  "settings.field.rerankPool.hint": "\u9001\u8FDB\u7CBE\u6392\u7684\u5019\u9009\u6761\u6570\uFF1B0 = \u8DDF\u968F\u5185\u7F6E\u9ED8\u8BA4\u3002",
  "settings.field.rerankCjkWeight.label": "\u4E2D\u6587\u878D\u5408\u6743\u91CD",
  "settings.field.rerankCjkWeight.hint": "\u4E2D\u6587\u95EE\u53E5\u4E13\u7528\u6743\u91CD\uFF1B\u7559\u7A7A = \u8DDF\u968F\u4E0A\u9762\u7684\u901A\u7528\u6743\u91CD\uFF08\u975E\u6CD5\u503C\u4E5F\u6309\u8DDF\u968F\u5904\u7406\uFF09\u3002",
  "settings.field.rerankCjkPool.label": "\u4E2D\u6587\u5019\u9009\u6C60",
  "settings.field.rerankCjkPool.hint": "\u4E2D\u6587\u95EE\u53E5\u7684\u5019\u9009\u6C60\u5927\u5C0F\u3002",
  "settings.field.rerankCjkModelDir.label": "\u4E2D\u6587\u7CBE\u6392\u6A21\u578B\u76EE\u5F55",
  "settings.field.rerankCjkModelDir.hint": "\u7559\u7A7A\u5219\u8BFB\u73AF\u5883\u53D8\u91CF DSH_RERANK_CJK_MODEL_DIR\uFF1B\u586B\u4E86\u5C31\u4EE5\u8FD9\u91CC\u4E3A\u51C6\u3002",
  "settings.field.consolidate.label": "\u5408\u5E76\u4EFB\u52A1\u6A21\u578B",
  "settings.field.consolidate.hint": "\u628A\u540C\u4E00\u4E3B\u9898\u7684\u591A\u6761\u8BB0\u5FC6\u5E76\u6210\u4E00\u6761\uFF1Bsuggest \u53EA\u5217\u5019\u9009\u4E0D\u52A8\u624B\u3002",
  "settings.field.autoSupersede.label": "\u51B2\u7A81\u81EA\u52A8\u53D6\u4EE3",
  "settings.field.autoSupersede.hint": "\u65B0\u6761\u76EE\u4E0E\u65E7\u6761\u76EE\u51B2\u7A81\u65F6\u662F\u5426\u81EA\u52A8\u628A\u65E7\u7684\u6807\u6210 stale\uFF1B\u65E7\u6761\u76EE\u4E0D\u4F1A\u88AB\u5220\u9664\u3002",
  "settings.field.guideMaxChars.label": "\u6307\u5357\u6587\u672C\u9884\u7B97",
  "settings.field.redactMode.label": "\u8BFB\u53D6\u51FA\u53E3\u8131\u654F",
  "settings.field.redactMode.hint": "\u628A\u8BFB\u53D6\u56DE\u6267\u91CC\u8BA4\u5F97\u51FA\u7684\u5BC6\u94A5\u6362\u6210 [redacted:\u7C7B\u578B]\u3002\u5199\u5E93\u3001\u5BFC\u51FA\u3001CLI \u90FD\u4E0D\u7ECF\u8FD9\u91CC\uFF0C\u4E5F\u6321\u4E0D\u4F4F\u88AB\u622A\u65AD\u7684 key\u3002",
  "settings.opt.mark": "\u6253\u7801\u00B7\u7559\u524D\u7F00",
  "settings.opt.mask": "\u6253\u7801\u00B7\u5168\u906E",
  "settings.field.guideMaxChars.hint": "\u9996\u8F6E\u6CE8\u5165\u7684\u6307\u5357\u6587\u672C\u9884\u7B97\uFF0C\u8D85\u8FC7\u6309\u6BB5\u843D\u622A\u65AD\u3002",
  "settings.group.rerank": "\u7CBE\u6392",
  "settings.group.runtime": "\u8FD0\u884C\u65F6",
  "settings.group.base.blurb": "\u603B\u5F00\u5173\uFF0C\u4EE5\u53CA\u8FD9\u4E2A\u9879\u76EE\u8BF4\u7684\u90A3\u5957\u68C0\u7D22\u53E3\u5F84\u3002",
  "settings.group.inject.blurb": "\u5F80\u63D0\u793A\u8BCD\u91CC\u63A8\u4EC0\u4E48\u3001\u63A8\u591A\u5C11\u3001\u591A\u4E45\u63A8\u4E00\u6B21\u3002",
  "settings.group.neighbor.blurb": "\u6CBF\u661F\u56FE\u5F80\u5916\u8D70\u4E00\u8DF3\uFF0C\u8865\u4E0A\u5355\u6761\u547D\u4E2D\u5E26\u4E0D\u52A8\u7684\u4E0A\u4E0B\u6587\u3002",
  "settings.group.rerank.blurb": "\u8FDB\u63D0\u793A\u8BCD\u4E4B\u524D\u518D\u8FC7\u4E00\u904D\uFF0C\u628A\u5019\u9009\u91CD\u65B0\u6392\u961F\u3002",
  "settings.group.reflect.blurb": "\u628A\u8DD1\u5B8C\u7684\u56DE\u5408\u6C89\u6DC0\u6210\u80FD\u957F\u671F\u7528\u7684\u8BB0\u5FC6\u3002",
  "settings.group.delegate.blurb": "\u540E\u53F0\u90A3\u4E9B\u6D3B\u513F\u4EA4\u7ED9\u54EA\u4E2A\u6A21\u578B\u8DD1\u3002",
  "settings.group.dream.blurb": "\u591C\u91CC\u7684\u6574\u7406\uFF1A\u5408\u5E76\u3001\u53BB\u91CD\u3001\u9000\u4F11\u65E7\u8D26\u3002",
  "settings.group.reply.blurb": "\u5DE5\u5177\u56DE\u6267\u4E00\u6B21\u80FD\u5410\u591A\u5C11\u5B57\u3002",
  "settings.group.language.blurb": "\u6CE8\u5165\u7684\u63D0\u793A\u8BCD\u7528\u54EA\u79CD\u8BED\u8A00\u5199\u3002",
  "settings.group.storage.blurb": "\u8BB0\u5FC6\u5E93\u5728\u786C\u76D8\u4E0A\u7684\u4F4D\u7F6E\u3002",
  "settings.group.runtime.blurb": "\u8FD9\u4E2A\u8FDB\u7A0B\u7684\u53EA\u8BFB\u4E8B\u5B9E\u3002",
  "settings.search.placeholder": "\u641C\u7D22\u8BBE\u7F6E\u9879",
  "settings.notes.title": "\u8BF4\u660E",
  "settings.notes.body": "\u79BB\u5F00\u8F93\u5165\u6846\u5373\u5199\u76D8\uFF0C\u6CA1\u6709\u6682\u5B58\u8FD9\u4E00\u6B65\u3002",
  "settings.ledger.title": "\u8D26\u672C\uFF08\u53EA\u8BFB\uFF09",
  "settings.ledger.blurb": "\u6CE8\u5165\u8D26\u4E0E Token \u7528\u91CF\uFF0C\u76F4\u63A5\u4ECE\u672C\u673A\u65E5\u5FD7\u8BFB\uFF1B\u8FD9\u5F20\u5361\u7247\u4E0D\u5199\u5165\u4EFB\u4F55\u4E1C\u897F\u3002",
  "settings.ledger.refresh": "\u5237\u65B0",
  "settings.ledger.loading": "\u8BFB\u53D6\u4E2D\u2026",
  "settings.ledger.token": "Token \u7C97\u4F30",
  "settings.ledger.estimate": "\u7EA6 {low}\u2013{high} tokens\uFF08{chars} \u5B57\u7B26\uFF09\uFF1B\u662F\u91CF\u7EA7\uFF0C\u4E0D\u662F\u8D26\u5355\u3002",
  "settings.ledger.inject": "\u6CE8\u5165\u8D26",
  "settings.ledger.cost": "\u5DE5\u5177\u8C03\u7528\u8D26",
  "settings.ledger.empty": "\u8FD8\u6CA1\u6709\u8BB0\u5F55\u3002",
  "settings.ledger.error": "\u8D26\u672C\u8DEF\u7531\u8BFB\u53D6\u5931\u8D25\uFF1A{error}",
  "settings.ledger.rounds": "\u6CE8\u5165\u8F6E\u6B21",
  "settings.ledger.hitRate": "\u547D\u4E2D\u7387",
  "settings.ledger.chars": "\u6CE8\u5165\u5B57\u6570",
  "settings.ledger.calls": "\u5DE5\u5177\u8C03\u7528",
  "settings.ledger.success": "\u6210\u529F\u7387",
  "settings.ledger.flow": "\u6D41\u6C34\u5B57\u7B26",
  "settings.ledger.injectMix": "\u6CE8\u5165\u6784\u6210",
  "settings.ledger.costMix": "\u6210\u672C\u6784\u6210",
  "settings.ledger.blocked": "\u6321\u4E0B",
  "settings.ledger.noBlocked": "\u6CA1\u6709\u6321\u4E0B\u8BB0\u5F55\u3002",
  "settings.ledger.noTools": "\u8FD8\u6CA1\u6709\u5DE5\u5177\u8C03\u7528\u8BB0\u5F55\u3002",
  "settings.ledger.raw": "\u539F\u59CB\u660E\u7EC6\uFF08\u6CE8\u5165\u8D26 \u00B7 \u6210\u672C\u8D26\uFF09",
  "settings.ledger.roundsHint": "{n} \u8F6E\u5E26\u8BB0\u5FC6",
  "settings.ledger.hitHint": "{hit} \u547D\u4E2D / {blocked} \u6321\u4E0B",
  "settings.ledger.charsHint": "\u5355\u8F6E\u5747\u503C {n} \u5B57",
  "settings.ledger.callsHint": "\u5931\u8D25 {n} \u6B21",
  "settings.ledger.okHint": "\u5747\u8017\u65F6 {n} ms",
  "settings.ledger.flowHint": "\u6BCF\u6B21\u5747\u503C {n} \u5B57\u7B26",
  "settings.ledger.turns": "{n} \u8F6E",
  "settings.ledger.times": "{n} \u6B21",
  "settings.ledger.charsUnit": "{n} \u5B57",
  "settings.ledger.neighbor": "\u90BB\u57DF {a}/{b} \u8F6E",
  "settings.ledger.sessions": "{n} \u4E2A\u573A\u6B21",
  "settings.ledger.bodyCut": "\u622A\u65AD {n}",
  "settings.ledger.reason.empty": "\u672A\u547D\u4E2D",
  "settings.ledger.reason.floor": "\u547D\u4E2D\u95F8\u95E8",
  "settings.ledger.reason.literal": "\u4EC5\u5355\u5B57",
  "settings.ledger.reason.budget": "\u9884\u7B97\u7528\u5C3D",
  "settings.ledger.reason.repeat": "\u540C\u8BDD\u9898\u6291\u5236",
  "settings.ledger.reason.margin": "\u966A\u8DD1",
  "settings.runtime.ns": "\u547D\u540D\u7A7A\u95F4",
  "settings.runtime.mode": "\u4F5C\u7528\u57DF\u6A21\u5F0F",
  "settings.runtime.writable": "\u53EF\u5199",
  "settings.runtime.status": "\u4F5C\u7528\u57DF\u72B6\u6001",
  "settings.dirty": "\u5DF2\u6539 {n} \u9879",
  "settings.livehint": "\u6539\u52A8\u5373\u65F6\u751F\u6548",
  "settings.noMatch": "\u6CA1\u6709\u5339\u914D\u7684\u8BBE\u7F6E\u9879",
  "settings.opt.off": "\u5173\u95ED",
  "settings.opt.on": "\u5F00\u542F",
  "settings.opt.auto": "\u81EA\u52A8",
  "settings.opt.suggest": "\u53EA\u7ED9\u5EFA\u8BAE",
  "settings.opt.conservative": "\u4FDD\u5B88",
  "settings.field.reflect.label": "\u81EA\u52A8\u53CD\u601D",
  "settings.field.reflect.hint": "\u4EFB\u52A1\u7ED3\u675F\u540E\u81EA\u52A8\u56DE\u987E\u8BB0\u5FC6",
  "settings.field.reflectTurns.label": "\u53CD\u601D\u89E6\u53D1\u8F6E\u6570",
  "settings.field.reflectTurns.hint": "\u5355\u4EFB\u52A1\u5185\u8FDE\u7EED\u5DE5\u5177\u6B65\u8FBE\u5230\u8BE5\u503C\u624D\u5728\u7ED3\u675F\u65F6\u89E6\u53D1",
  "settings.field.delegateModel.label": "\u53CD\u601D/\u68A6\u5883\u6362\u6A21\u578B",
  "settings.field.delegateModel.hint": "\u7559\u7A7A=\u5168\u7A0B\u4E3B\u6A21\u578B\u3002\u586B\u5199\u540E\u53CD\u601D\u8F6E\u4E0E\u68A6\u5883\u8F6E\u81EA\u52A8\u6362\u7528\u8BE5\u6A21\u578B\u6267\u884C\uFF0C\u8F6E\u6B21\u7ED3\u675F\u81EA\u52A8\u6362\u56DE\u4E3B\u6A21\u578B\uFF08\u5176\u4F59\u5BF9\u8BDD\u4E0D\u53D7\u5F71\u54CD\uFF09\uFF1B'provider/model' \u6307\u5B9A\u8DEF\u7531\uFF0C'model' \u53EA\u6362\u6A21\u578B\u540D",
  "settings.field.delegateModel.placeholder": "\u5982 zai-coding-cn/glm-5.3-flash",
  "settings.field.delegateEffort.label": "\u6362\u7528\u6A21\u578B\u7684\u601D\u8003\u6863\u4F4D",
  "settings.field.delegateEffort.hint": "\u7559\u7A7A=\u5265\u79BB\u4E3B\u4F1A\u8BDD\u7684\u601D\u8003\u6863\u4F4D\uFF08\u9ED8\u8BA4\uFF0C\u63A8\u8350\uFF1A\u76EE\u6807\u6A21\u578B\u4E0D\u58F0\u660E\u601D\u8003\u6863\u4F4D\u65F6\u5E26\u7740\u4F1A\u76F4\u63A5\u88AB\u62D2\uFF09\u3002\u586B 'inherit' \u6CBF\u7528\u4E3B\u4F1A\u8BDD\u6863\u4F4D\uFF1B\u6216\u663E\u5F0F\u586B delegate \u6A21\u578B\u652F\u6301\u7684\u6863\u4F4D\uFF08\u5982 high\uFF09",
  "settings.field.delegateEffort.placeholder": "\u7559\u7A7A=\u5265\u79BB\uFF1Binherit / low / medium / high",
  "fold.body.unloaded": "\u8BE5\u8F6E\u6B63\u6587\u6682\u672A\u52A0\u8F7D\uFF08\u865A\u62DF\u6EDA\u52A8\u4E0B\u5C1A\u672A\u6302\u8F7D\uFF09\u2014\u2014\u6EDA\u52A8\u5230\u8BE5\u8F6E\u4F4D\u7F6E\u540E\u4F1A\u81EA\u52A8\u586B\u5145",
  "settings.field.dreamEnabled.label": "\u7A7A\u95F2\u6574\u7406\u5F00\u5173",
  "settings.field.dream.idleMinutes.label": "\u7A7A\u95F2\u5206\u949F\u6570",
  "settings.field.dream.idleMinutes.hint": "\u7A97\u53E3\u7A7A\u95F2\u6EE1\u8BE5\u5206\u949F\u6570\u5373\u5141\u8BB8 dream",
  "settings.field.dream.suppressWindows.label": "\u5CF0\u65F6\u6291\u5236\u65F6\u6BB5",
  "settings.field.dream.suppressWindows.hint": '"HH:MM-HH:MM" \u9017\u53F7\u5206\u9694\uFF1B\u8FD9\u4E9B\u65F6\u6BB5\u5185\u4E0D\u89E6\u53D1 dream',
  "settings.field.dream.suppressLeadMinutes.label": "\u5CF0\u65F6\u524D\u8FFD\u52A0\u6291\u5236\uFF08\u5206\u949F\uFF09",
  "settings.field.dream.checkMinutes.label": "\u68C0\u67E5\u5468\u671F\uFF08\u5206\u949F\uFF09",
  "settings.field.dream.timeZone.label": "\u6291\u5236\u65F6\u6BB5\u65F6\u533A",
  "settings.field.dream.timeZone.hint": "\u5CF0\u65F6\u7A97\u53E3\u6309\u6B64\u56FA\u5B9A\u65F6\u533A\u8BA1\u7B97\uFF08\u4E0E\u7CFB\u7EDF\u65F6\u949F\u65E0\u5173\uFF09",
  "settings.field.dream.rulesReviewDays.label": "\u51C6\u5219\u9632 churn \u5929\u6570",
  "settings.field.dream.rulesReviewDays.hint": "updated_at \u8DDD\u4ECA\u8D85\u8BE5\u5929\u6570\u7684\u7A33\u5B9A\u51C6\u5219\u4E0D\u8FDB dream \u7B2C 1 \u8F6E\uFF1B0=\u4E0D\u8FC7\u6EE4",
  "settings.field.promptLang.label": "prompt \u4E0E\u68C0\u7D22\u8BED\u8A00",
  "settings.field.promptLang.hint": "\u7559\u7A7A=\u9ED8\u8BA4 zh\uFF08\u672A\u914D\u7F6E\u8FC7\u7684\u4F1A\u8BDD\u4F1A\u6536\u5230\u4E00\u6B21\u9996\u7528\u5F15\u5BFC\uFF09\uFF1B'en'=\u5185\u7F6E\u82F1\u6587\u8BED\u8A00\u5305\u3002\u754C\u9762\u8BED\u8A00\u4E0E\u5B83\u65E0\u5173\u2014\u2014\u90A3\u7531 DSH \u7684\u8BED\u8A00\u8BBE\u7F6E\u51B3\u5B9A\u3002\u8BED\u8A00\u5FC5\u987B\u4E0E\u4F60\u8BF4\u7684\u8BDD\u4E00\u81F4\uFF0C\u5426\u5219\u5173\u952E\u8BCD\u547D\u4E2D\u7387\u4E0B\u964D",
  "settings.field.promptLang.placeholder": "zh / en",
  // ── 日期时间 ──────────────────────────────────────────────────────────────
  "datetime.ymd": "{m}\u6708{d}\u65E5",
  "datetime.ymdFull": "{y}\u5E74{m}\u6708{d}\u65E5"
};

// src/i18n/pt-br.ts
var ptBr = {
  // ── barras das rodadas de reflection / dream ──────────────────────────────
  "fold.title.reflect": "Reflex\xE3o de mem\xF3ria",
  "fold.title.dream": "Consolida\xE7\xE3o ociosa de mem\xF3ria (dream)",
  "fold.status.running": "{title} em andamento\u2026",
  "fold.hint.running": " (mensagem entra nesta rodada)",
  "fold.status.interrupted": "{title} interrompida",
  "fold.status.remembered": "{title} \xB7 {n} mem\xF3rias adicionadas",
  "fold.status.updated": "{title} \xB7 {n} atualizadas",
  "fold.status.nothing": "{title} \xB7 nada a guardar",
  // ── barras de injeção de memória ──────────────────────────────────────────
  "inject.bar": "Mem\xF3ria injetada",
  "inject.kind.first": " (longo prazo)",
  "inject.kind.hit": " (acertos por palavra-chave)",
  "inject.expand": "Clique para expandir",
  "inject.collapse": "Clique para recolher",
  "inject.copy": "Copiar",
  "inject.copied": "Copiado",
  "inject.result": "[Resultado]",
  // ── bolhas de marcação do delegate ────────────────────────────────────────
  "notice.reflect.running": "\u25B8 Tarefa de reflex\xE3o de mem\xF3ria em andamento\u2026",
  "notice.reflect.done": "\u25B8 Tarefa de reflex\xE3o de mem\xF3ria conclu\xEDda.",
  "notice.dream.running": "\u25B8 Tarefa de consolida\xE7\xE3o ociosa de mem\xF3ria em andamento\u2026",
  "notice.dream.done": "\u25B8 Tarefa de consolida\xE7\xE3o ociosa de mem\xF3ria conclu\xEDda.",
  "notice.dream.interrupted": "\u25B8 Tarefa de consolida\xE7\xE3o ociosa de mem\xF3ria interrompida; nova tentativa autom\xE1tica em breve.",
  // ── menu da sessão ────────────────────────────────────────────────────────
  "part.menu": "Participa\xE7\xE3o de mem\xF3ria",
  "part.state.active": "Tudo ativo",
  "part.state.writeonly": "Sem inje\xE7\xE3o autom\xE1tica",
  "part.state.readonly": "Sem consolida\xE7\xE3o autom\xE1tica",
  "part.state.exited": "S\xF3 ferramentas",
  "part.panel.inject": "Inje\xE7\xE3o autom\xE1tica (primeiro turno, por turno, p\xF3s-compacta\xE7\xE3o)",
  "part.panel.consolidate": "Consolida\xE7\xE3o autom\xE1tica (reflect + dream)",
  "part.panel.on": "Ativa",
  "part.panel.off": "Inativa",
  // ── aba de configurações ──────────────────────────────────────────────────
  "settings.title": "Macro Memory",
  "settings.summary": 'Todas as configura\xE7\xF5es do plugin de mem\xF3ria entre sess\xF5es. As mudan\xE7as ficam nas configura\xE7\xF5es do DSH (campo a campo; "Restaurar padr\xE3o" volta ao padr\xE3o de f\xE1brica do plugin e ignora a base do patch); para valer, \xE9 preciso salvar (campos do motor reiniciam o motor de mem\u00F3ria).',
  "settings.loading": "Carregando a configura\xE7\xE3o do Macro Memory\u2026",
  "settings.unavailable": "Esta conex\xE3o n\xE3o permite gravar configura\xE7\xF5es (s\xF3 conex\xF5es locais de loopback podem editar).",
  "settings.readonly": "Esta conex\xE3o \xE9 somente leitura (gravar configura\xE7\xF5es \xE9 limitado a conex\xF5es locais de loopback).",
  "settings.saved": "Salvo \u2713 passa a valer ap\xF3s valer na hora (motor de mem\u00F3ria reconfigurado)",
  "settings.badge.override": "Alterado",
  "settings.badge.default": "Padr\xE3o",
  "settings.reset": "Restaurar padr\xE3o",
  "settings.saveFailed": "Falha ao salvar: {error}",
  "settings.saveNotApplied": "A grava\xE7\xE3o n\xE3o teve efeito: o servidor recusou a escrita (talvez n\xE3o tenha passado na valida\xE7\xE3o). Exibindo de novo o valor atual do servidor.",
  "settings.resetFailed": "Falha ao restaurar o padr\xE3o: {error}",
  "settings.resetNotApplied": "Restaurar o padr\xE3o n\xE3o teve efeito; tente de novo.",
  "settings.suppress.format": 'O intervalo deve ter o formato "HH:MM-HH:MM"; recebido "{value}"',
  "settings.suppress.atLeastOne": "\xC9 necess\xE1rio pelo menos um intervalo",
  "settings.group.base": "B\xE1sico",
  "settings.group.inject": "Inje\xE7\xE3o e acertos",
  "settings.group.reflect": "Reflex\xE3o",
  "settings.group.delegate": "Modelo das tarefas de consolida\xE7\xE3o",
  "settings.group.dream": "Consolida\xE7\xE3o ociosa (dream)",
  "settings.group.language": "Idioma",
  "settings.group.storage": "Diret\xF3rios e migra\xE7\xE3o",
  "settings.field.enabled.label": "Chave geral",
  "settings.field.enabled.hint": "Desligado, a inje\xE7\xE3o, a reflex\xE3o e as ferramentas de mem\xF3ria ficam todas inativas",
  "settings.field.projectDir.label": "Diret\xF3rio de mem\xF3ria",
  "settings.field.projectDir.hint": "Diret\xF3rio de dados, relativo ao workspace",
  "settings.field.homeDir.label": "Diret\xF3rio global de dados",
  "settings.field.homeDir.hint": "Onde residem os dados de n\xEDvel de inst\xE2ncia (logs, \xEDndice de janelas). Ao alterar, o conte\xFAdo do diret\xF3rio antigo \xE9 migrado automaticamente (movimenta\xE7\xE3o no mesmo disco / c\xF3pia entre discos); na c\xF3pia entre discos o diret\xF3rio antigo \xE9 mantido \u2014 exclua-o manualmente ap\xF3s verificar. Se v\xE1rias inst\xE2ncias do dsh compartilham o mesmo diret\xF3rio, atualize-as juntas.",
  "settings.field.homeDir.preset.default": "Pasta pessoal do usu\xE1rio (padr\xE3o)",
  "settings.field.homeDir.preset.dshStorage": "Armazenamento da raiz do DSH",
  "settings.field.homeDir.preset.pluginRoot": "Pasta do plugin",
  "settings.field.homeDir.preset.custom": "Caminho personalizado",
  "settings.mirrorReadonly": "Conex\xE3o n\xE3o local: o dsh serve esta p\xE1gina como espelho somente leitura e nenhuma altera\xE7\xE3o ser\xE1 salva. Abra o dsh via 127.0.0.1 na m\xE1quina host para editar as configura\xE7\xF5es.",
  "settings.field.autoMigrate.label": "Migrar banco antigo automaticamente",
  "settings.field.autoMigrate.hint": "Migra o PROJECT.md automaticamente na primeira vez que um banco v1 \xE9 aberto",
  "settings.field.hitTopK.label": "M\xE1ximo de acertos por mensagem",
  "settings.field.hitTopK.hint": "Limite de entradas por acerto de palavra-chave injetadas a cada mensagem (fact/lesson/rules/topic)",
  "settings.field.titleMax.label": "Comprimento de corte do t\xEDtulo",
  "settings.field.titleMax.hint": "Comprimento (em caracteres) do corte da lista de projetos no guia de mem\xF3ria",
  "settings.field.injectMaxChars.label": "Limite de comprimento da inje\xE7\xE3o",
  "settings.field.injectMaxChars.hint": "Or\xE7amento em caracteres por inje\xE7\xE3o de mem\xF3ria de longo prazo (guia / se\xE7\xE3o de projeto / replay / acertos). 0 = sem limite. Os corpos s\xE3o reduzidos por relev\xE2ncia de frase e toda redu\xE7\xE3o \xE9 declarada no bloco.",
  "settings.group.neighbor": "Vizinhança do grafo",
  "settings.field.injectFloor.label": "Limiar de relevância dos acertos",
  "settings.field.injectFloor.hint": "Acertos por palavra-chave abaixo deste valor não são injetados (0–1; 0 = desligado). 0,35 é o padrão medido: acertos fortes continuam passando, fragmentos que só compartilham uma palavra ficam de fora.",
  "settings.field.injectQuestionFloor.label": "Fator do limiar para perguntas",
  "settings.field.injectQuestionFloor.hint": "Perguntas (怎么 / 为什么 / 哪里 / how / why…) são julgadas por limiar × este fator (0–1; 1 = desligado). Padrão medido 0,6: uma pergunta real como “git push 在 pwsh 里卡住怎么办” fica em 0,26–0,29 e o limiar 0,35 a barra, enquanto um imperativo de mesma pontuação (提交并推送) continua barrado.",
  "settings.field.injectBodyMax.label": "Base de corpo por entrada",
  "settings.field.injectBodyMax.hint": "Base de caracteres de corpo por entrada (0 = a entrada inteira). A divisão por posição define a cota de cada rodada: a entrada mais relevante recebe o dobro da base, as demais 60% dela. Uma entrada longa mantém a primeira frase e a mais relevante para a pergunta, e informa quanto foi omitido — memory_read traz o texto completo.",
  "settings.field.injectSessionBudget.label": "Orçamento de injeção por sessão",
  "settings.field.injectSessionBudget.hint": "Total de caracteres de injeção por acerto de palavra-chave permitido em uma sessão (0 = sem limite). Esgotado, nada mais é injetado — o modelo ainda pode usar memory_search.",
  "settings.field.injectRepeatSim.label": "Supressão de mesmo assunto",
  "settings.field.injectRepeatSim.hint": "Quando a frase deste turno se sobrepõe à pergunta da injeção anterior neste grau (0–1; 1 = desligado, padrão 0,25), só entram acertos claramente mais relevantes que o melhor do turno anterior.",
  "settings.field.injectMarginRatio.label": "Fator de acompanhante",
  "settings.field.injectMarginRatio.hint": "Quando o segundo acerto fica abaixo desta fração do melhor (0–1; 0 = desligado, padrão 0,2), ele não é injetado: só compartilhou uma palavra genérica e seus 200–400 caracteres seriam cobrados a cada turno. O melhor acerto fica sempre, e a entrada descartada não é marcada como dada — volta assim que for a melhor. Medido em 15 perguntas reais: rodadas com dois candidatos ficam em 0,04–0,08 e 0,71.",
  "settings.field.injectReinjectTurns.label": "Reoferecer após turnos",
  "settings.field.injectReinjectTurns.hint": "Entradas já dadas nesta sessão ficam fora dos candidatos por este número de turnos (0 = nunca reoferecer, padrão 12). Passado isso, uma memória mostrada antes volta quando é de novo a mais relevante — sessões longas em que o assunto retorna deixam de ficar vazias.",
  "settings.field.injectTurnMaxChars.label": "Teto de injeção por turno",
  "settings.field.injectTurnMaxChars.hint": "Total de caracteres de memória de longo prazo injetados em um turno (0 = sem limite). Os acertos por palavra-chave gastam primeiro e a vizinhança do grafo usa o que sobra; se o resto não couber um bloco útil, nenhum vizinho entra neste turno. É a terceira conta, acima dos tetos por acerto e por sessão.",
  "settings.field.neighborInject.label": "Injetar vizinhança do grafo",
  "settings.field.neighborInject.hint": "A cada turno, anexa o que esta mensagem conecta no grafo. Desligado volta a “sem consulta, a menos que o modelo peça”.",
  "settings.field.neighborMax.label": "Vizinhos por turno",
  "settings.field.neighborMax.hint": "Máximo de vizinhos anexados por turno (0 = nenhum).",
  "settings.field.neighborChars.label": "Caracteres do bloco de vizinhança",
  "settings.field.neighborChars.hint": "Orçamento de caracteres do bloco de vizinhança, incluindo cabeçalho e a orientação de path/mute.",
  "settings.field.neighborMinScore.label": "Piso de força do vizinho",
  "settings.field.neighborSuspectTurns.label": "Reter arestas suspeitas",
  "settings.field.neighborSuspectTurns.hint": "Uma aresta marcada como sem termo em comum por este número de turnos seguidos fica fora do bloco de vizinhança (0 = desligado, padrão 3). O grafo não muda e o registro fica: use o mute do nebula_link e a aresta é removida na hora; sem ação, ela volta depois de três turnos calmos.",
  "settings.field.neighborSoloEdge.label": "Alternar vizinho fraco isolado",
  "settings.field.neighborSoloEdge.hint": "Um bloco com um único vizinho abaixo desta força (0–1, padrão 0,55, 0 = desligado) conta como pista lateral fraca e entra a cada dois turnos. Medido na biblioteca real: vizinhos isolados entre 0,35 e 0,55 aparecem na maioria dos turnos operacionais — cerca de 190 caracteres por um elo frouxo — enquanto um vizinho isolado de 0,68+ é pista de verdade e continua entrando sempre. O mesmo vizinho nunca se repete (registro da sessão), então o que se economiza é o vizinho fraco novo.",
  "settings.field.neighborMinScore.hint": "Vizinhos mais fracos que isto são descartados (0–1; padrão medido 0,35). Turnos só com vizinhos fracos não injetam nada em vez de encher com ruído.",
  "settings.group.reply": "Respostas de ferramentas",
  "settings.field.expiry.label": "Validade da informação",
  "settings.field.expiry.hint": "Aceita expires_hint ao escrever/atualizar e avisa quando a entrada passou da data. Entradas vencidas continuam nos resultados e só descem de posição — nunca são apagadas nem arquivadas. Desligado, as respostas voltam a ser idênticas às de 0.48.",
  "settings.group.ambient": "Retrato ao vivo",
  "settings.group.ambient.blurb": "Um bloco curto anexado a cada turno: quanto já está guardado, suas regras, pendências e projetos ativos.",
  "settings.field.ambient.label": "Retrato ao vivo a cada turno",
  "settings.field.ambient.hint": "Anexado ao contexto de execução, nunca ao prefixo do prompt — pode mudar a cada turno sem quebrar o cache. Desligado, o assistente só vê o que ele mesmo lembrar de consultar.",
  "settings.field.ambientMaxChars.label": "Orçamento do retrato",
  "settings.field.ambientMaxChars.hint": "Caracteres. Acima do orçamento corta linha a linha; a partir de 900 lista mais regras e projetos. 0 desliga mesmo com o interruptor ligado.",
  "settings.field.projectMaxChars.label": "Teto do panorama do projeto",
  "settings.field.projectMaxChars.hint": "Quantos caracteres o memory_project pode devolver (0 = sem teto). Acima do teto ele responde com um índice em vez do texto inteiro: títulos de grupo, uma linha por entrada com id completo, nível e primeira frase, e quantas ficaram de fora. Medido na biblioteca real: mediana 7.554 caracteres, máximo 27.319, e 96% do gasto estava em chamadas acima de 3.000 — o índice mantém as mesmas entradas alcançáveis por memory_read. memory_project budget=<n> substitui o teto numa chamada; budget=0 devolve tudo.",
  "settings.field.compatAliases.label": "Aliases antigos",
  "settings.field.compatAliases.hint": "Também expõe os nomes antigos (memory_remember, nebula_link…) para outros prompts continuarem funcionando. Desligado, só ficam as ferramentas unificadas e o schema gasta menos token.",
  "settings.field.topicPages.label": "Índice de páginas",
  "settings.field.topicPages.hint": "Gera uma página de índice por projeto: a busca acerta a página primeiro e depois as entradas. Desligado por padrão.",
  "settings.field.multiQuery.label": "Expansão multi-consulta",
  "settings.field.multiQuery.hint": "conservative acrescenta uma passada por sinônimos; off volta bit a bit ao comportamento de consulta única.",
  "settings.field.rerank.label": "Reordenação cruzada",
  "settings.field.rerank.hint": "Reavalia cada candidato antes de ordenar. Desligado economiza uma chamada de modelo, mas a cauda longa piora.",
  "settings.field.rerankWeight.label": "Peso da reordenação",
  "settings.field.rerankWeight.hint": "Quanto a nota da reordenação pesa contra a do vetor. Mais alto confia mais no reranker.",
  "settings.field.rerankPool.label": "Pool da reordenação",
  "settings.field.rerankPool.hint": "Quantos candidatos entram no reranker; 0 segue o padrão interno.",
  "settings.field.rerankCjkWeight.label": "Peso para chinês",
  "settings.field.rerankCjkWeight.hint": "Peso para perguntas em chinês. Vazio segue o peso geral acima; valor inválido também volta ao geral.",
  "settings.field.rerankCjkPool.label": "Pool para chinês",
  "settings.field.rerankCjkPool.hint": "Tamanho do pool usado em perguntas chinesas.",
  "settings.field.rerankCjkModelDir.label": "Pasta do modelo CJK",
  "settings.field.rerankCjkModelDir.hint": "Vazio lê DSH_RERANK_CJK_MODEL_DIR. Um valor aqui tem precedência.",
  "settings.field.consolidate.label": "Modo de consolidação",
  "settings.field.consolidate.hint": "Junta várias entradas de um mesmo tema. suggest só lista candidatos e não toca em nada.",
  "settings.field.autoSupersede.label": "Substituição automática",
  "settings.field.autoSupersede.hint": "Quando uma entrada nova conflita com uma antiga, marca a antiga como stale. Nada é apagado.",
  "settings.field.guideMaxChars.label": "Orçamento do guia",
  "settings.field.redactMode.label": "Mascaramento na leitura",
  "settings.field.redactMode.hint": "Troca chaves e tokens reconhecidos nas respostas de leitura por [redacted:tipo]. Gravação, exportação e CLI não passam por aqui.",
  "settings.opt.mark": "mascarar (mantém prefixo)",
  "settings.opt.mask": "mascarar (tudo)",
  "settings.field.guideMaxChars.hint": "Caracteres da injeção do guia no primeiro turno. Acima do orçamento, corta por parágrafo.",
  "settings.group.rerank": "Reordenação",
  "settings.group.runtime": "Execução",
  "settings.group.base.blurb": "O interruptor geral e o dialeto de busca deste projeto.",
  "settings.group.inject.blurb": "O que entra no prompt, quanto entra e com que frequência.",
  "settings.group.neighbor.blurb": "Um salto pelo mapa estelar, para o contexto que um acerto sozinho não carrega.",
  "settings.group.rerank.blurb": "Uma segunda passada que reordena os candidatos antes do prompt.",
  "settings.group.reflect.blurb": "Transformar turnos concluídos em memória durável.",
  "settings.group.delegate.blurb": "Em qual modelo os trabalhos de fundo rodam.",
  "settings.group.dream.blurb": "A varredura noturna que junta, deduplica e aposenta entradas.",
  "settings.group.reply.blurb": "Quanto texto as respostas de ferramenta podem devolver.",
  "settings.group.language.blurb": "Em que idioma os prompts injetados são escritos.",
  "settings.group.storage.blurb": "Onde a biblioteca vive no disco.",
  "settings.group.runtime.blurb": "Fatos somente leitura deste processo.",
  "settings.search.placeholder": "Buscar ajustes",
  "settings.notes.title": "Notas",
  "settings.notes.body": "Cada mudança é gravada ao sair do campo; nada fica em espera.",
  "settings.ledger.title": "Livros (somente leitura)",
  "settings.ledger.blurb": "Injeção e uso de tokens lidos dos logs locais; este cartão não grava nada.",
  "settings.ledger.refresh": "Atualizar",
  "settings.ledger.loading": "Lendo…",
  "settings.ledger.token": "Estimativa de tokens",
  "settings.ledger.estimate": "~{low}–{high} tokens a partir de {chars} caracteres; ordem de grandeza, não fatura.",
  "settings.ledger.inject": "Livro de injeção",
  "settings.ledger.cost": "Livro de custo das ferramentas",
  "settings.ledger.empty": "Ainda não há registros.",
  "settings.ledger.error": "Falha na rota do livro: {error}",
  "settings.ledger.rounds": "Rodadas de injeção",
  "settings.ledger.hitRate": "Taxa de acerto",
  "settings.ledger.chars": "Caracteres injetados",
  "settings.ledger.calls": "Chamadas de ferramenta",
  "settings.ledger.success": "Taxa de sucesso",
  "settings.ledger.flow": "Caracteres de fluxo",
  "settings.ledger.injectMix": "Composição da injeção",
  "settings.ledger.costMix": "Composição do custo",
  "settings.ledger.blocked": "Bloqueadas",
  "settings.ledger.noBlocked": "Nada bloqueado.",
  "settings.ledger.noTools": "Ainda sem chamadas de ferramenta.",
  "settings.ledger.raw": "Detalhe bruto (injeção · custo)",
  "settings.ledger.roundsHint": "{n} rodadas com memória",
  "settings.ledger.hitHint": "{hit} acertos / {blocked} bloqueadas",
  "settings.ledger.charsHint": "{n} caracteres por rodada",
  "settings.ledger.callsHint": "{n} falhas",
  "settings.ledger.okHint": "{n} ms em média",
  "settings.ledger.flowHint": "{n} caracteres por chamada",
  "settings.ledger.turns": "{n} rodadas",
  "settings.ledger.times": "{n} chamadas",
  "settings.ledger.charsUnit": "{n} caracteres",
  "settings.ledger.neighbor": "Vizinhança {a}/{b} rodadas",
  "settings.ledger.sessions": "{n} sessões",
  "settings.ledger.bodyCut": "{n} truncados",
  "settings.ledger.reason.empty": "Sem acerto",
  "settings.ledger.reason.floor": "Abaixo do piso",
  "settings.ledger.reason.literal": "Só literal",
  "settings.ledger.reason.budget": "Orçamento esgotado",
  "settings.ledger.reason.repeat": "Mesmo tema",
  "settings.ledger.reason.margin": "Muito atrás",
  "settings.runtime.ns": "Namespace",
  "settings.runtime.mode": "Modo do escopo",
  "settings.runtime.writable": "Gravável",
  "settings.runtime.status": "Estado do escopo",
  "settings.dirty": "{n} alterados",
  "settings.livehint": "As mudanças valem na hora",
  "settings.noMatch": "Nenhum ajuste corresponde",
  "settings.opt.off": "Desligado",
  "settings.opt.on": "Ligado",
  "settings.opt.auto": "Automático",
  "settings.opt.suggest": "Só sugerir",
  "settings.opt.conservative": "Conservador",
  "settings.field.reflect.label": "Reflex\xE3o autom\xE1tica",
  "settings.field.reflect.hint": "Revisa a mem\xF3ria automaticamente quando a tarefa termina",
  "settings.field.reflectTurns.label": "Rodadas para disparar a reflex\xE3o",
  "settings.field.reflectTurns.hint": "Passos de ferramenta seguidos dentro de uma tarefa para disparar no fim",
  "settings.field.delegateModel.label": "Trocar o modelo de reflex\xE3o/consolida\xE7\xE3o ociosa",
  "settings.field.delegateModel.hint": "Vazio = modelo principal do come\xE7o ao fim. Preenchido, as rodadas de reflex\xE3o e de consolida\xE7\xE3o ociosa passam a usar esse modelo e voltam ao principal no fim da rodada (o resto da conversa n\xE3o muda); 'provider/model' escolhe a rota, 'model' troca s\xF3 o nome do modelo",
  "settings.field.delegateModel.placeholder": "ex.: zai-coding-cn/glm-5.3-flash",
  "settings.field.delegateEffort.label": "Esfor\xE7o de racioc\xEDnio do modelo substituto",
  "settings.field.delegateEffort.hint": "Vazio = descarta o esfor\xE7o de racioc\xEDnio da sess\xE3o principal (padr\xE3o, recomendado: a requisi\xE7\xE3o falha com UNSUPPORTED_REASONING_EFFORT se o modelo alvo n\xE3o declara esfor\xE7os). 'inherit' mant\xE9m o esfor\xE7o principal; ou defina um valor aceito pelo modelo (ex.: high)",
  "settings.field.delegateEffort.placeholder": "vazio = descartar; inherit / low / medium / high",
  "fold.body.unloaded": "O conte\xFAdo desta rodada ainda n\xE3o foi carregado (n\xE3o montado na rolagem virtual) \u2014 role at\xE9 ela para preencher automaticamente",
  "settings.field.dreamEnabled.label": "Ligar a consolida\xE7\xE3o ociosa",
  "settings.field.dream.idleMinutes.label": "Minutos de ociosidade",
  "settings.field.dream.idleMinutes.hint": "Uma janela ociosa por esses minutos j\xE1 permite um dream",
  "settings.field.dream.suppressWindows.label": "Janelas de supress\xE3o em hor\xE1rio de pico",
  "settings.field.dream.suppressWindows.hint": '"HH:MM-HH:MM" separados por v\xEDrgula; dentro dessas janelas nenhum dream \xE9 disparado',
  "settings.field.dream.suppressLeadMinutes.label": "Supress\xE3o extra antes do pico (minutos)",
  "settings.field.dream.checkMinutes.label": "Intervalo de verifica\xE7\xE3o (minutos)",
  "settings.field.dream.timeZone.label": "Fuso das janelas de supress\xE3o",
  "settings.field.dream.timeZone.hint": "As janelas de pico s\xE3o calculadas neste fuso fixo (independente do rel\xF3gio do sistema)",
  "settings.field.dream.rulesReviewDays.label": "Dias anti-churn das regras",
  "settings.field.dream.rulesReviewDays.hint": "Regras est\xE1veis com updated_at mais antigo que esses dias ficam fora da 1\xAA rodada do dream; 0 = sem filtro",
  "settings.field.promptLang.label": "Idioma dos prompts e da busca",
  "settings.field.promptLang.hint": "Vazio = zh por padr\xE3o (sess\xF5es que nunca configuraram recebem um guia de primeira vez); 'en' = pacote ingl\xEAs embutido. O idioma da interface n\xE3o tem rela\xE7\xE3o \u2014 ele segue a configura\xE7\xE3o de idioma do DSH. O idioma precisa ser o mesmo em que voc\xEA fala, sen\xE3o a taxa de acerto das palavras-chave cai",
  "settings.field.promptLang.placeholder": "zh / en",
  // ── data e hora ───────────────────────────────────────────────────────────
  "datetime.ymd": "{d}/{m}",
  "datetime.ymdFull": "{d}/{m}/{y}"
};

// src/i18n/core.ts
var NS = "meow-memory";
var SUPPORTED_UI_LOCALES = [
  { id: "zh", label: "\u4E2D\u6587" },
  { id: "en", label: "English" },
  { id: "pt-br", label: "Portugu\xEAs (Brasil)" }
];
var DICTS = {
  en,
  zh,
  "pt-br": ptBr
};
var FALLBACK_CHAIN = {
  zh: ["zh", "en"],
  en: ["en"],
  "pt-br": ["pt-br", "en"]
};
var DEFAULT_LOCALE = "zh";
var service = null;
var active = DEFAULT_LOCALE;
var registeredLocales = /* @__PURE__ */ new Set();
var registeredDicts = /* @__PURE__ */ new Set();
var listeners = /* @__PURE__ */ new Set();
var localeRetryMs = 1e3;
var localeRetryMax = 30;
var localeRetryTimer;
var localeRetryAttempts = 0;
function probeLocaleService(ctx) {
  const svc = typeof ctx?.get === "function" ? ctx.get("locale") : null;
  if (svc === null || svc === void 0 || typeof svc.getLocale !== "function" || typeof svc.register !== "function") return null;
  return svc;
}
function stopLocaleRetry() {
  if (localeRetryTimer !== void 0) clearTimeout(localeRetryTimer);
  localeRetryTimer = void 0;
  localeRetryAttempts = 0;
}
function armLocaleRetry(ctx, warn) {
  if (localeRetryTimer !== void 0) return;
  localeRetryAttempts = 0;
  const tick = () => {
    localeRetryTimer = void 0;
    localeRetryAttempts++;
    let svc = null;
    try {
      svc = probeLocaleService(ctx);
    } catch {
      svc = null;
    }
    if (svc !== null) {
      installI18n(ctx, warn);
      return;
    }
    if (localeRetryAttempts >= localeRetryMax) return;
    localeRetryTimer = setTimeout(tick, localeRetryMs);
  };
  localeRetryTimer = setTimeout(tick, localeRetryMs);
}
function normalize(tag) {
  return tag.trim().toLowerCase().replace(/_/g, "-");
}
function primary(tag) {
  return normalize(tag).split("-")[0];
}
function match(tag) {
  const wanted = normalize(tag);
  const exact = SUPPORTED_UI_LOCALES.find((l) => normalize(l.id) === wanted);
  if (exact !== void 0) return exact.id;
  const byPrimary = SUPPORTED_UI_LOCALES.find((l) => primary(l.id) === primary(wanted));
  return byPrimary !== void 0 ? byPrimary.id : null;
}
function browserLocale() {
  if (typeof navigator === "undefined") return null;
  const listed = [];
  if (Array.isArray(navigator.languages)) {
    for (const tag of navigator.languages) if (typeof tag === "string") listed.push(tag);
  }
  if (typeof navigator.language === "string") listed.push(navigator.language);
  for (const tag of listed) {
    const hit = match(tag);
    if (hit !== null) return hit;
  }
  return null;
}
function staticTranslate(locale, key, params) {
  const chain = FALLBACK_CHAIN[locale] ?? [locale, "en"];
  let template;
  for (const lang of chain) {
    const hit = DICTS[lang]?.[key];
    if (hit !== void 0) {
      template = hit;
      break;
    }
  }
  if (template === void 0) template = DICTS.en[key] ?? key;
  return fill(template, params);
}
function fill(template, params) {
  if (params === void 0) return template;
  let out = template;
  for (const [name, value] of Object.entries(params)) {
    out = out.replaceAll(`{${name}}`, () => String(value));
  }
  return out;
}
function installI18n(ctx, warn = (m) => console.warn(m)) {
  const svc = typeof ctx?.get === "function" ? ctx.get("locale") : null;
  if (svc === null || svc === void 0 || typeof svc.getLocale !== "function" || typeof svc.register !== "function") {
    service = null;
    active = browserLocale() ?? DEFAULT_LOCALE;
    notify();
    if (typeof ctx?.get === "function") armLocaleRetry(ctx, warn);
    else stopLocaleRetry();
    return [];
  }
  stopLocaleRetry();
  service = svc;
  const done = [];
  for (const locale of SUPPORTED_UI_LOCALES) {
    if (registeredLocales.has(locale.id)) {
      done.push(locale.id);
      continue;
    }
    try {
      if (locale.id === "zh" || locale.id === "en") {
        registeredLocales.add(locale.id);
        done.push(locale.id);
        continue;
      }
      if (typeof svc.addLanguage !== "function") continue;
      svc.addLanguage({ id: locale.id, label: locale.label, fallback: "en" });
      registeredLocales.add(locale.id);
      done.push(locale.id);
    } catch (error) {
      if (String(error).includes("already")) {
        registeredLocales.add(locale.id);
        done.push(locale.id);
        continue;
      }
      warn(`[meow-memory] \u8BED\u8A00 "${locale.id}" \u6CE8\u518C\u5931\u8D25\uFF08UI \u9000\u56DE\u82F1\u6587/\u4E2D\u6587\uFF09\uFF1A${String(error)}`);
    }
  }
  for (const locale of SUPPORTED_UI_LOCALES) {
    const dict = DICTS[locale.id];
    if (dict === void 0 || registeredDicts.has(locale.id)) continue;
    try {
      svc.register(NS, locale.id, { ...dict });
      registeredDicts.add(locale.id);
    } catch (error) {
      if (String(error).includes("already")) {
        registeredDicts.add(locale.id);
        continue;
      }
      warn(`[meow-memory] \u754C\u9762\u5B57\u5178 "${locale.id}" \u6CE8\u518C\u5931\u8D25\uFF08\u8BE5\u8BED\u8A00\u9000\u56DE\u82F1\u6587\uFF09\uFF1A${String(error)}`);
    }
  }
  active = readServiceLocale();
  try {
    svc.subscribe(() => {
      const next = readServiceLocale();
      if (next === active) return;
      active = next;
      notify();
    });
  } catch (error) {
    warn(`[meow-memory] \u8BED\u8A00\u53D8\u5316\u8BA2\u9605\u5931\u8D25\uFF08\u6587\u6848\u5728\u5207\u6362\u8BED\u8A00\u524D\u4FDD\u6301\u5F53\u524D\u8BED\u8A00\uFF09\uFF1A${String(error)}`);
  }
  notify();
  return done;
}
function readServiceLocale() {
  try {
    const snapshot = service?.getLocale();
    const id = snapshot?.active;
    if (typeof id !== "string" || id === "") return DEFAULT_LOCALE;
    return match(id) ?? primary(id);
  } catch {
    return DEFAULT_LOCALE;
  }
}
function notify() {
  for (const fn of [...listeners]) {
    try {
      fn(active);
    } catch (error) {
      console.error("[meow-memory] UI \u8BED\u8A00\u8BA2\u9605\u8005\u5F02\u5E38\uFF1A", error);
    }
  }
}
function getUiLocale() {
  return active;
}
function onUiLocaleChange(fn) {
  listeners.add(fn);
  try {
    fn(active);
  } catch (error) {
    console.error("[meow-memory] UI \u8BED\u8A00\u8BA2\u9605\u8005\u5F02\u5E38\uFF1A", error);
  }
  return () => {
    listeners.delete(fn);
  };
}
var t = (key, params) => {
  if (service !== null) {
    try {
      const translate = service.bind(NS);
      const out = translate(key, params);
      if (out !== key) return out;
    } catch {
    }
  }
  return staticTranslate(active, key, params);
};

// src/i18n/keys.ts
var UI_KEYS = [
  // reflection / dream turn bars
  "fold.title.reflect",
  "fold.title.dream",
  "fold.status.running",
  "fold.hint.running",
  "fold.status.interrupted",
  "fold.status.remembered",
  "fold.status.updated",
  "fold.status.nothing",
  // memory injection bars
  "inject.bar",
  "inject.kind.first",
  "inject.kind.hit",
  "inject.expand",
  "inject.collapse",
  "inject.copy",
  "inject.copied",
  "inject.result",
  // delegate marker bubbles
  "notice.reflect.running",
  "notice.reflect.done",
  "notice.dream.running",
  "notice.dream.done",
  "notice.dream.interrupted",
  // session menu
  // memory participation gate (issue #38/#28): per-window two-gate panel
  "part.menu",
  "part.state.active",
  "part.state.writeonly",
  "part.state.readonly",
  "part.state.exited",
  "part.panel.inject",
  "part.panel.consolidate",
  "part.panel.on",
  "part.panel.off",
  // settings tab
  "settings.title",
  "settings.summary",
  "settings.loading",
  "settings.unavailable",
  "settings.readonly",
  "settings.saved",
  "settings.badge.override",
  "settings.badge.default",
  "settings.reset",
  "settings.saveFailed",
  "settings.saveNotApplied",
  "settings.resetFailed",
  "settings.resetNotApplied",
  "settings.suppress.format",
  "settings.suppress.atLeastOne",
  "settings.group.base",
  "settings.group.inject",
  "settings.group.reflect",
  "settings.group.delegate",
  "settings.group.dream",
  "settings.group.language",
  "settings.group.storage",
  "settings.field.enabled.label",
  "settings.field.enabled.hint",
  "settings.field.projectDir.label",
  "settings.field.projectDir.hint",
  "settings.field.homeDir.label",
  "settings.field.homeDir.hint",
  "settings.field.homeDir.preset.default",
  "settings.field.homeDir.preset.dshStorage",
  "settings.field.homeDir.preset.pluginRoot",
  "settings.field.homeDir.preset.custom",
  "settings.mirrorReadonly",
  "settings.field.autoMigrate.label",
  "settings.field.autoMigrate.hint",
  "settings.field.hitTopK.label",
  "settings.field.hitTopK.hint",
  "settings.field.titleMax.label",
  "settings.field.titleMax.hint",
  "settings.field.injectMaxChars.label",
  "settings.field.injectMaxChars.hint",
  "settings.group.neighbor",
  "settings.group.reply",
  "settings.group.rerank",
  "settings.group.runtime",
  "settings.search.placeholder",
  "settings.notes.title",
  "settings.notes.body",
  "settings.ledger.title",
  "settings.ledger.blurb",
  "settings.ledger.refresh",
  "settings.ledger.loading",
  "settings.ledger.token",
  "settings.ledger.estimate",
  "settings.ledger.inject",
  "settings.ledger.cost",
  "settings.ledger.empty",
  "settings.ledger.error",
  "settings.runtime.ns",
  "settings.runtime.mode",
  "settings.runtime.writable",
  "settings.runtime.status",
  "settings.dirty",
  "settings.livehint",
  "settings.noMatch",
  "settings.opt.off",
  "settings.opt.on",
  "settings.opt.auto",
  "settings.opt.suggest",
  "settings.opt.conservative",
  "settings.opt.mark",
  "settings.opt.mask",
  "settings.group.base.blurb",
  "settings.group.inject.blurb",
  "settings.group.neighbor.blurb",
  "settings.group.rerank.blurb",
  "settings.group.reflect.blurb",
  "settings.group.delegate.blurb",
  "settings.group.dream.blurb",
  "settings.group.reply.blurb",
  "settings.group.ambient.blurb",
  "settings.group.language.blurb",
  "settings.group.storage.blurb",
  "settings.group.runtime.blurb",
  "settings.field.injectFloor.label",
  "settings.field.injectFloor.hint",
  "settings.field.injectQuestionFloor.label",
  "settings.field.injectQuestionFloor.hint",
  "settings.field.injectBodyMax.label",
  "settings.field.injectBodyMax.hint",
  "settings.field.injectSessionBudget.label",
  "settings.field.injectSessionBudget.hint",
  "settings.field.injectRepeatSim.label",
  "settings.field.injectRepeatSim.hint",
  "settings.field.injectMarginRatio.label",
  "settings.field.injectMarginRatio.hint",
  "settings.field.injectReinjectTurns.label",
  "settings.field.injectReinjectTurns.hint",
  "settings.field.injectTurnMaxChars.label",
  "settings.field.injectTurnMaxChars.hint",
  "settings.field.neighborInject.label",
  "settings.field.neighborInject.hint",
  "settings.field.neighborMax.label",
  "settings.field.neighborMax.hint",
  "settings.field.neighborChars.label",
  "settings.field.neighborChars.hint",
  "settings.field.neighborMinScore.label",
  "settings.field.neighborMinScore.hint",
  "settings.field.neighborSuspectTurns.label",
  "settings.field.neighborSuspectTurns.hint",
  "settings.field.neighborSoloEdge.label",
  "settings.field.neighborSoloEdge.hint",
  "settings.field.projectMaxChars.label",
  "settings.field.projectMaxChars.hint",
  "settings.field.compatAliases.label",
  "settings.field.compatAliases.hint",
  "settings.field.topicPages.label",
  "settings.field.topicPages.hint",
  "settings.field.expiry.label",
  "settings.field.expiry.hint",
  "settings.field.multiQuery.label",
  "settings.field.multiQuery.hint",
  "settings.field.rerank.label",
  "settings.field.rerank.hint",
  "settings.field.rerankWeight.label",
  "settings.field.rerankWeight.hint",
  "settings.field.rerankPool.label",
  "settings.field.rerankPool.hint",
  "settings.field.rerankCjkWeight.label",
  "settings.field.rerankCjkWeight.hint",
  "settings.field.rerankCjkPool.label",
  "settings.field.rerankCjkPool.hint",
  "settings.field.rerankCjkModelDir.label",
  "settings.field.rerankCjkModelDir.hint",
  "settings.field.consolidate.label",
  "settings.field.consolidate.hint",
  "settings.field.autoSupersede.label",
  "settings.field.autoSupersede.hint",
  "settings.field.guideMaxChars.label",
  "settings.field.guideMaxChars.hint",
  "settings.field.redactMode.label",
  "settings.field.redactMode.hint",
  "settings.field.ambient.label",
  "settings.field.ambient.hint",
  "settings.field.ambientMaxChars.label",
  "settings.field.ambientMaxChars.hint",
  "settings.field.reflect.label",
  "settings.field.reflect.hint",
  "settings.field.reflectTurns.label",
  "settings.field.reflectTurns.hint",
  "settings.field.delegateModel.label",
  "settings.field.delegateModel.hint",
  "settings.field.delegateModel.placeholder",
  "settings.field.delegateEffort.label",
  "settings.field.delegateEffort.hint",
  "settings.field.delegateEffort.placeholder",
  "fold.body.unloaded",
  "settings.field.dreamEnabled.label",
  "settings.field.dream.idleMinutes.label",
  "settings.field.dream.idleMinutes.hint",
  "settings.field.dream.suppressWindows.label",
  "settings.field.dream.suppressWindows.hint",
  "settings.field.dream.suppressLeadMinutes.label",
  "settings.field.dream.checkMinutes.label",
  "settings.field.dream.timeZone.label",
  "settings.field.dream.timeZone.hint",
  "settings.field.dream.rulesReviewDays.label",
  "settings.field.dream.rulesReviewDays.hint",
  "settings.field.promptLang.label",
  "settings.field.promptLang.hint",
  "settings.field.promptLang.placeholder",
  // date and time
  "datetime.ymd",
  "datetime.ymdFull"
];

// src/source.ts
// [macro-fusion 0.2.80] 与 host 侧同一口径：新快照写 plugin:macro-memory，
// 老快照的 plugin:meow-memory 也要认（见 host 侧注释）。
var PLUGIN_NAME = "meow-memory";
var PLUGIN_KIND = "plugin:macro-memory";
var LEGACY_PLUGIN_KINDS = ["plugin:meow-memory", `plugin:${PLUGIN_NAME}`];
function isMeowSource(source) {
  if (source === null || typeof source !== "object") return false;
  const record = source;
  if (record.kind === PLUGIN_KIND) return true;
  if (LEGACY_PLUGIN_KINDS.includes(record.kind)) return true;
  return record.kind === "plugin" && record.plugin === PLUGIN_NAME;
}

// src/client-fold.ts
var REFLECT_MARKER = "[meow-memory-reflect]";
var DREAM_MARKER = "[meow-memory-dream]";
var META_SECTION_NAME = "__meta__";
function extractMetaFromSections(sections) {
  if (!Array.isArray(sections)) return void 0;
  const raw = sections.find((s) => s?.name === META_SECTION_NAME)?.text;
  if (raw === void 0) return void 0;
  try {
    return JSON.parse(raw);
  } catch {
    return void 0;
  }
}
function turnOf(node) {
  const location = node.location;
  if (location?.kind === "turn") return location.turn?.turn;
  if (location?.kind === "step") return location.turn?.turn;
  return void 0;
}
function contextText(node) {
  return blocksToText(node.data.content ?? []);
}
function isMemoryPrompt(node) {
  if (node.kind !== "context" && node.kind !== "turn-trigger") return false;
  const source = node.data.source;
  if (!isMeowSource(source)) return false;
  return promptVariantHead(contextText(node)) !== void 0;
}
function promptVariantHead(text) {
  const head = text.trimStart().slice(0, 40);
  if (head.includes(REFLECT_MARKER)) return "reflect";
  if (head.includes(DREAM_MARKER)) return "dream";
  return void 0;
}
function toolNameOfBlock(block) {
  if (block === null || typeof block !== "object") return void 0;
  const b = block;
  if (typeof b.name === "string") return b.name;
  if (typeof b.call?.name === "string") return b.call.name;
  return void 0;
}
function countMemoryCalls(node, seen, counts) {
  if (node.kind !== "tool-call") return;
  visitCallBlock(node.data.root, seen, counts);
}
function visitCallBlock(block, seen, counts) {
  if (block === null || typeof block !== "object") return;
  const b = block;
  if (typeof b.callId === "string") {
    if (seen.has(b.callId)) return;
    seen.add(b.callId);
  }
  const name = toolNameOfBlock(block);
  if (name === "memory_remember") counts.remember++;
  else if (name === "memory_update") counts.update++;
  if (Array.isArray(b.subCalls)) {
    for (const sub of b.subCalls) visitCallBlock(sub, seen, counts);
  }
}
function chatKeyOrder(snapshot) {
  const chat = snapshot.chat;
  const keys = [];
  const seen = /* @__PURE__ */ new Set();
  for (const key of chat.order) {
    if (seen.has(key)) continue;
    seen.add(key);
    keys.push(key);
  }
  const store = chat.nodes;
  if (typeof store.values !== "function") return keys;
  const extra = [];
  for (const node of store.values()) {
    const key = node.key;
    if (key === void 0 || seen.has(key)) continue;
    seen.add(key);
    const seq = node.anchorSeq ?? node.data.seq ?? 0;
    extra.push({ key, seq });
  }
  extra.sort((a, b) => a.seq - b.seq);
  for (const item of extra) keys.push(item.key);
  return keys;
}
function computeFoldGroups(snapshot) {
  if (snapshot?.chat === void 0) return [];
  const order = chatKeyOrder(snapshot);
  const nodes = snapshot.chat.nodes;
  const anchors = /* @__PURE__ */ new Map();
  for (const key of order) {
    const node = nodes.get(key);
    if (node === void 0 || !isMemoryPrompt(node)) continue;
    const turn = turnOf(node);
    if (turn === void 0) continue;
    const variant = promptVariantHead(contextText(node)) ?? "reflect";
    const mapKey = `${turn}:${variant}`;
    if (anchors.has(mapKey)) continue;
    anchors.set(mapKey, { key, turn, variant });
  }
  const groups = [];
  for (const anchor of anchors.values()) {
    const scanned = order.filter((key) => {
      const node = nodes.get(key);
      return node !== void 0 && turnOf(node) === anchor.turn;
    });
    const turnKeys = scanned.length > 0 ? scanned : snapshot.chat.locations.getTurn(anchor.turn);
    const startIdx = turnKeys.indexOf(anchor.key);
    const ownsTurn = startIdx === 0;
    const keys = turnKeys.slice(startIdx === -1 ? 0 : startIdx).filter((k) => {
      const n = nodes.get(k);
      return n !== void 0 && n.kind !== "user" && n.kind !== "steering" && (n.kind !== "turn-tail" || ownsTurn);
    });
    const counts = { remember: 0, update: 0 };
    const seenCalls = /* @__PURE__ */ new Set();
    let status = "done";
    for (const k of keys) {
      const n = nodes.get(k);
      if (n === void 0) continue;
      countMemoryCalls(n, seenCalls, counts);
      if (n.kind === "assistant") {
        const data = n.data;
        if (data.status === "running") status = "running";
        else if (data.status === "interrupted" && status !== "running") status = "interrupted";
      }
    }
    groups.push({ id: anchor.key, variant: anchor.variant, keys, rememberCount: counts.remember, updateCount: counts.update, status, turn: anchor.turn });
  }
  return groups;
}
function memoryTurnNumbers(snapshot) {
  const out = /* @__PURE__ */ new Set();
  if (snapshot?.chat === void 0) return out;
  for (const key of chatKeyOrder(snapshot)) {
    const node = snapshot.chat.nodes.get(key);
    if (node === void 0 || !isMemoryPrompt(node)) continue;
    const turn = turnOf(node);
    if (turn !== void 0) out.add(turn);
  }
  return out;
}
function foldLabel(group, expanded) {
  const arrow = expanded ? "\u25BE" : "\u25B8";
  const title = t(group.variant === "dream" ? "fold.title.dream" : "fold.title.reflect");
  if (group.status === "running") {
    const hint = group.variant === "dream" ? t("fold.hint.running") : "";
    return `${arrow} ${t("fold.status.running", { title })}${hint}`;
  }
  if (group.status === "interrupted") return `${arrow} ${t("fold.status.interrupted", { title })}`;
  if (group.rememberCount > 0) return `${arrow} ${t("fold.status.remembered", { title, n: group.rememberCount })}`;
  if (group.updateCount > 0) return `${arrow} ${t("fold.status.updated", { title, n: group.updateCount })}`;
  return `${arrow} ${t("fold.status.nothing", { title })}`;
}
function argsFieldOf(record) {
  if (record === null || typeof record !== "object") return void 0;
  const s = record;
  return s.argsRaw ?? s.arguments ?? s.args ?? s.input;
}
function toolArgsOf(record) {
  const r = record;
  for (const c of [record, r?.root, r?.call, r?.root?.call]) {
    const v = argsFieldOf(c);
    if (v !== void 0) return v;
  }
  return "";
}
function toolCallDetail(block) {
  const raw = toolArgsOf(block);
  let args;
  if (typeof raw === "string") {
    args = raw;
    try {
      args = JSON.stringify(JSON.parse(raw), null, 2);
    } catch {
    }
  } else {
    try {
      args = raw === null || raw === void 0 ? "" : JSON.stringify(raw, null, 2) ?? "";
    } catch {
      args = String(raw);
    }
  }
  const name = typeof block?.name === "string" ? block.name : "";
  return args.length > 0 ? `${name}
${args}` : name;
}
function blocksToText(blocks) {
  return blocks.map((block) => block.text ?? "").join("\n").trim();
}
var FIRST_INJECTION_MARKER = "===== \u957F\u671F\u8BB0\u5FC6 =====";
var HIT_INJECTION_MARKER = "\u53EF\u80FD\u76F8\u5173\u7684\u8BB0\u5FC6\uFF0C\u4EC5\u4F9B\u53C2\u8003\uFF1A";
var PROMPT_SEPARATOR = "\u672C\u8F6E\u7528\u6237prompt\uFF1A";
var EN_PROMPT_SEPARATOR = "This turn's user prompt:";
function computeInjectionGroups(snapshot) {
  if (snapshot?.chat === void 0) return [];
  const groups = [];
  for (const key of chatKeyOrder(snapshot)) {
    const node = snapshot.chat.nodes.get(key);
    if (node === void 0) continue;
    if (node.kind === "context") {
      const ctx = node.data;
      const source = ctx.source;
      if (!isMeowSource(source)) continue;
      const meta = extractMetaFromSections(source.sections) ?? source.memory;
      const memKind = meta?.kind;
      if (memKind === "initial" || memKind === "reinjection") {
        groups.push({ id: key, kind: "first", injectedText: contextText(node), turn: turnOf(node) });
        continue;
      }
      if (memKind === "hit") {
        groups.push({ id: key, kind: "hit", injectedText: contextText(node), turn: turnOf(node) });
        continue;
      }
      if (meta !== void 0) continue;
      if (source.form === "snapshot") {
        const injectedText = contextText(node);
        const isFirst = injectedText.startsWith(FIRST_INJECTION_MARKER) || injectedText.includes("LONG-TERM MEMORY");
        groups.push({ id: key, kind: isFirst ? "first" : "hit", injectedText, turn: turnOf(node) });
      }
      continue;
    }
    if (node.kind !== "user") continue;
    const content = node.data.content ?? [];
    if (content.length === 0 || content.some((b) => b.type !== "text")) continue;
    const text = blocksToText(content);
    if (text.length === 0) continue;
    let kind = null;
    if (text.startsWith(FIRST_INJECTION_MARKER) || text.includes("LONG-TERM MEMORY") || text.includes("===== \u957F\u671F\u8BB0\u5FC6 =====")) kind = "first";
    else if (text.startsWith(HIT_INJECTION_MARKER) || text.includes("Possibly relevant memories") || text.includes("\u53EF\u80FD\u76F8\u5173\u7684\u8BB0\u5FC6")) kind = "hit";
    if (kind === null) continue;
    const sep = text.includes(PROMPT_SEPARATOR) ? PROMPT_SEPARATOR : text.includes(EN_PROMPT_SEPARATOR) ? EN_PROMPT_SEPARATOR : null;
    if (sep === null) continue;
    const sepIdx = text.lastIndexOf(sep);
    const userText = text.slice(sepIdx + sep.length).replace(/^\n+/, "");
    const time = typeof node.data.time === "number" ? node.data.time : void 0;
    groups.push({ id: key, kind, injectedText: text.slice(0, sepIdx + sep.length), userText, time });
  }
  return groups;
}
function formatInjectionClock(time, now = Date.now()) {
  const d = new Date(time);
  const n = new Date(now);
  const pad = (value) => String(value).padStart(2, "0");
  const clock = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const sameDay = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  if (sameDay) return clock;
  const md = d.getFullYear() === n.getFullYear() ? t("datetime.ymd", { m: d.getMonth() + 1, d: d.getDate() }) : t("datetime.ymdFull", { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() });
  return `${md} ${clock}`;
}

// src/client-delegate-vanish.ts
var DELEGATE_LABEL_PREFIX = "meow-memory ";
function isMeowDelegateLabel(label) {
  return typeof label === "string" && label.startsWith(DELEGATE_LABEL_PREFIX);
}
function indexSubagentDescendantCount(byId, rootId) {
  if (byId === void 0 || rootId === void 0) return 0;
  let total = 0;
  for (const descendant of Object.values(byId)) {
    if (descendant?.origin !== "subagent") continue;
    const seen = /* @__PURE__ */ new Set();
    let node = descendant;
    while (node?.origin === "subagent" && typeof node.parentId === "string" && !seen.has(node.id ?? "")) {
      seen.add(node.id ?? "");
      if (node.parentId === rootId) {
        total += 1;
        break;
      }
      node = byId[node.parentId];
    }
  }
  return total;
}
function computeVanishDecision(state) {
  const current = state?.current;
  const catalog = current === void 0 ? void 0 : state?.subagentsByParent?.[current];
  const entries = catalog?.state === "ready" ? (catalog.entries ?? []).filter((e) => e?.kind === "child") : [];
  if (catalog?.state !== "ready") {
    return { known: false, hideTrigger: false, mineCount: 0, othersCount: 0 };
  }
  const mine = entries.filter((e) => isMeowDelegateLabel(e.label));
  const others = entries.length - mine.length;
  const lineageTotal = indexSubagentDescendantCount(state?.byId, current);
  const hideTrigger = others === 0 && mine.length > 0 && lineageTotal <= mine.length;
  return { known: true, hideTrigger, mineCount: mine.length, othersCount: others };
}
var SENTINEL_ATTR = "data-meow-vanish";
var ROW_ATTR = "data-meow-vanish-row";
function locateLineageRoot(sentinel) {
  let scope = sentinel?.parentElement ?? null;
  for (let hop = 0; scope !== null && hop < 5; hop += 1, scope = scope.parentElement) {
    const candidates = scope.querySelectorAll(':scope [class*="_root"]');
    for (const candidate of Array.from(candidates)) {
      if (candidate.contains(sentinel ?? null)) continue;
      if (candidate.querySelector(':scope [class*="_trigger"]') !== null) return candidate;
    }
  }
  return null;
}
function vanishRows(root = document) {
  const rows = root.querySelectorAll('[role="treeitem"]');
  for (const row of Array.from(rows)) {
    const match2 = isMeowDelegateLabel(row.getAttribute("aria-label"));
    const marked = row.getAttribute(ROW_ATTR) === "1";
    if (match2 && !marked) {
      row.setAttribute(ROW_ATTR, "1");
      row.style.display = "none";
    } else if (!match2 && marked) {
      row.removeAttribute(ROW_ATTR);
      row.style.display = "";
    }
  }
}
function applyTriggerVisibility(root, hide) {
  if (root === null || root === void 0) return;
  const trigger = root.querySelector(':scope [class*="_trigger"]');
  if (trigger === null) return;
  const next = hide ? "none" : "";
  if (trigger.style.display !== next) trigger.style.display = next;
}
function applyVanishDom(decision, sentinel) {
  try {
    vanishRows();
    if (decision.known) applyTriggerVisibility(locateLineageRoot(sentinel), decision.hideTrigger);
  } catch (e) {
    console.warn("[meow-memory] vanish DOM \u5E94\u7528\u5931\u8D25\uFF08fail-open\uFF0C\u4FDD\u6301\u5B98\u65B9\u663E\u793A\uFF09\uFF1A", e);
  }
}
function startVanishObserver(getApply) {
  let timer = 0;
  const observer = new MutationObserver(() => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      const { decision, sentinel } = getApply();
      applyVanishDom(decision, sentinel);
    }, 80);
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return () => {
    window.clearTimeout(timer);
    observer.disconnect();
  };
}

// src/client-dream-events.ts
var listeners2 = /* @__PURE__ */ new Set();
var pollTimer = 0;
var lastStates = /* @__PURE__ */ new Map();
var lastSkipped = /* @__PURE__ */ new Set();
var lastScopes = /* @__PURE__ */ new Map();
var hasBaseline = false;
function emit(sessionId, state, detail) {
  for (const listener of [...listeners2]) {
    try {
      listener(detail === void 0 ? { sessionId, state } : { sessionId, state, ...detail });
    } catch {
    }
  }
}
async function pollDreamEventsOnce() {
  let states;
  let skipped;
  let scopes2;
  try {
    const [statesRes, skipRes] = await Promise.all([
      fetch("/meow-memory/dreamed-sessions", { cache: "no-store" }),
      fetch("/meow-memory/skip-dreams", { cache: "no-store" })
    ]);
    if (!statesRes.ok || !skipRes.ok) return;
    const statesData = await statesRes.json();
    const skipData = await skipRes.json();
    states = /* @__PURE__ */ new Map();
    if (Array.isArray(statesData.sessionIds)) {
      for (const id of statesData.sessionIds) if (typeof id === "string") states.set(id, "dreamed");
    }
    if (Array.isArray(statesData.dreamingIds)) {
      for (const id of statesData.dreamingIds) if (typeof id === "string") states.set(id, "dreaming");
    }
    skipped = /* @__PURE__ */ new Set();
    scopes2 = /* @__PURE__ */ new Map();
    if (Array.isArray(skipData.scopes)) {
      for (const sc of skipData.scopes) {
        if (typeof sc.sessionId !== "string") continue;
        scopes2.set(sc.sessionId, { dream: sc.dream === true, inject: sc.inject === true, write: sc.write === true });
      }
    } else if (Array.isArray(skipData.sessionIds)) {
      for (const id of skipData.sessionIds) if (typeof id === "string") skipped.add(id);
    }
    for (const id of skipped) if (!scopes2.has(id)) scopes2.set(id, { dream: true, inject: false, write: false });
  } catch {
    return;
  }
  if (!hasBaseline) {
    lastStates = states;
    lastSkipped = skipped;
    lastScopes = scopes2;
    hasBaseline = true;
    return;
  }
  for (const [sessionId, state] of states) {
    if (lastStates.get(sessionId) !== state) emit(sessionId, state);
  }
  for (const [sessionId, state] of lastStates) {
    if (!states.has(sessionId)) emit(sessionId, "active");
  }
  for (const sessionId of skipped) {
    if (!lastSkipped.has(sessionId)) emit(sessionId, "skip");
  }
  for (const sessionId of lastSkipped) {
    if (!skipped.has(sessionId)) emit(sessionId, "unskip");
  }
  for (const [sessionId, scope] of scopes2) {
    const prev = lastScopes.get(sessionId) ?? { dream: false, inject: false, write: false };
    for (const field of ["dream", "inject", "write"]) {
      if (scope[field] !== prev[field]) emit(sessionId, "scope", { field, value: scope[field] });
    }
  }
  for (const sessionId of lastScopes.keys()) {
    if (!scopes2.has(sessionId)) {
      const prev = lastScopes.get(sessionId);
      for (const field of ["dream", "inject", "write"]) {
        if (prev[field]) emit(sessionId, "scope", { field, value: false });
      }
    }
  }
  lastStates = states;
  lastSkipped = skipped;
  lastScopes = scopes2;
}
function subscribeDreamEvents(listener) {
  listeners2.add(listener);
  if (listeners2.size === 1 && pollTimer === 0) {
    pollTimer = window.setInterval(() => {
      void pollDreamEventsOnce();
    }, 6e4);
    void pollDreamEventsOnce();
  }
  return () => {
    listeners2.delete(listener);
    if (listeners2.size === 0 && pollTimer !== 0) {
      window.clearInterval(pollTimer);
      pollTimer = 0;
    }
  };
}

// src/client-conversation-dom.ts
function chatFlows(root) {
  return Array.from(root.querySelectorAll("[data-chat-flow]")).filter((flow) => flow.closest("[data-conversation-scroll]") === root).filter((flow) => flow.parentElement?.closest("[data-chat-flow]")?.closest("[data-conversation-scroll]") !== root);
}
function flowElements(flow, selector) {
  return Array.from(flow.querySelectorAll(selector)).filter((element) => element.closest("[data-chat-flow]") === flow);
}

// src/client-delegate-notice.ts
var REFLECT_DELEGATE_MARKER = "\u3010\u8BB0\u5FC6\u53CD\u601D\u6807\u8BB0\u3011";
var REFLECT_DONE_DELEGATE_MARKER = "\u3010\u8BB0\u5FC6\u53CD\u601D\u5B8C\u6210\u6807\u8BB0\u3011";
var DREAM_DELEGATE_MARKER = "\u3010\u8BB0\u5FC6\u6574\u7406\u6807\u8BB0\u3011";
var HIDDEN_ATTR = "data-meow-delegate-hidden";
var ANCHOR_ATTR = "data-meow-delegate-anchor";
var CSS_ID = "meow-meow-delegate-notice-css";
var NOTICE_CSS = `[${HIDDEN_ATTR}="true"]{display:none!important}`;
var REFLECT_FRESH_MS = 30 * 6e4;
var DREAM_RUNNING_STALE_MS = 30 * 6e4;
var META_SECTION_NAME2 = "__meta__";
function extractMetaFromSections2(sections) {
  if (!Array.isArray(sections)) return void 0;
  const raw = sections.find((s) => s?.name === META_SECTION_NAME2)?.text;
  if (raw === void 0) return void 0;
  try {
    return JSON.parse(raw);
  } catch {
    return void 0;
  }
}
function noticeText(node) {
  const blocks = node.data?.content ?? [];
  return blocks.map((block) => block.text ?? "").join("\n").trim();
}
function delegateVariantOf(node) {
  if (node.kind !== "context") return void 0;
  const source = node.data?.source;
  if (source === void 0 || source === null || typeof source !== "object") return void 0;
  if (!isMeowSource(source)) return void 0;
  const meta = extractMetaFromSections2(source.sections) ?? source.memory;
  const memKind = meta?.kind;
  if (memKind === "reflect-marker") return "reflect";
  if (memKind === "reflect-done-marker") return "reflect-done";
  if (memKind === "dream-marker") return "dream";
  const text = noticeText(node);
  if (text.includes(REFLECT_DONE_DELEGATE_MARKER)) return "reflect-done";
  if (text.includes(REFLECT_DELEGATE_MARKER)) return "reflect";
  if (text.includes(DREAM_DELEGATE_MARKER)) return "dream";
  return void 0;
}
function delegateSessionIdOf(node) {
  const meta = extractMetaFromSections2(node.data?.source?.sections) ?? node.data?.source?.memory;
  const sid = meta?.sessionId;
  return typeof sid === "string" && sid !== "" ? sid : void 0;
}
function delegateTimeOf(node) {
  const time = node.data?.time;
  return typeof time === "number" ? time : void 0;
}
var dreamStateBySession = /* @__PURE__ */ new Map();
var stateListeners = /* @__PURE__ */ new Set();
function onDelegateStateChange(listener) {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}
function delegateNoticeLabelFor(variant, running, interrupted = false) {
  if (variant === "dream") {
    if (interrupted) return t("notice.dream.interrupted");
    return running ? t("notice.dream.running") : t("notice.dream.done");
  }
  if (variant === "reflect-done") return t("notice.reflect.done");
  return running ? t("notice.reflect.running") : t("notice.reflect.done");
}
function delegateNoticeLabel(notice) {
  return delegateNoticeLabelFor(notice.variant, notice.running, notice.interrupted === true);
}
function computeDelegateNotices(snapshot, now = Date.now()) {
  if (snapshot?.chat === void 0) return [];
  const found = [];
  for (const key of snapshot.chat.order) {
    const node = snapshot.chat.nodes.get(key);
    if (node === void 0) continue;
    const variant = delegateVariantOf(node);
    if (variant === void 0) continue;
    found.push({ key, variant, sessionId: delegateSessionIdOf(node), time: delegateTimeOf(node) });
  }
  let lastReflectIdx = -1;
  for (let i = 0; i < found.length; i++) {
    if (found[i].variant === "reflect" || found[i].variant === "reflect-done") lastReflectIdx = i;
  }
  const out = found.map((f, i) => {
    if (f.variant !== "dream") {
      return {
        id: f.key,
        variant: f.variant,
        sessionId: f.sessionId,
        running: f.variant === "reflect" && i === lastReflectIdx && f.time !== void 0 && now - f.time < REFLECT_FRESH_MS
      };
    }
    const state = f.sessionId !== void 0 ? dreamStateBySession.get(f.sessionId) : void 0;
    if (state === "dreaming") return { id: f.key, variant: f.variant, sessionId: f.sessionId, running: true };
    if (state === "dreamed") return { id: f.key, variant: f.variant, sessionId: f.sessionId, running: false };
    const stale = f.time !== void 0 && now - f.time >= DREAM_RUNNING_STALE_MS;
    return { id: f.key, variant: f.variant, sessionId: f.sessionId, running: !stale, interrupted: stale };
  });
  return out;
}
function ensureCss() {
  if (typeof document === "undefined") return;
  const existing = document.querySelector(`style[data-plugin-css="${CSS_ID}"]`);
  if (existing !== null && existing.textContent === NOTICE_CSS) return;
  for (const stale of Array.from(document.querySelectorAll(`style[data-plugin-css="${CSS_ID}"]`))) {
    stale.remove();
  }
  const tag = document.createElement("style");
  tag.dataset.plugin = "meow-memory-delegate-notice";
  tag.dataset.pluginCss = CSS_ID;
  tag.textContent = NOTICE_CSS;
  document.head.appendChild(tag);
}
function applyDelegateNotices(containers, groups) {
  if (typeof document === "undefined") return;
  ensureCss();
  if (containers.length === 0) return;
  const liveIds = new Set(groups.map((group) => group.id));
  for (const container of containers) {
    for (const stale of flowElements(container, `[${ANCHOR_ATTR}]`)) {
      if (!liveIds.has(stale.getAttribute(ANCHOR_ATTR) ?? "")) stale.remove();
    }
    for (const row of flowElements(container, `[${HIDDEN_ATTR}]`)) {
      if (!liveIds.has(row.getAttribute("data-chat-flow-key") ?? "")) row.removeAttribute(HIDDEN_ATTR);
    }
    for (const group of groups) {
      const row = flowElements(container, `[data-chat-flow-key="${CSS.escape(group.id)}"]`)[0] ?? null;
      if (row === null || row.parentElement === null) continue;
      row.setAttribute(HIDDEN_ATTR, "true");
      if (group.variant === "reflect-done") continue;
      let anchor = flowElements(container, `[${ANCHOR_ATTR}="${CSS.escape(group.id)}"]`)[0] ?? null;
      if (anchor === null) {
        anchor = document.createElement("div");
        anchor.setAttribute(ANCHOR_ATTR, group.id);
        row.parentElement.insertBefore(anchor, row);
      }
      let bubble = anchor.querySelector(":scope > [data-meow-delegate-bubble]");
      if (bubble === null) {
        bubble = document.createElement("div");
        bubble.setAttribute("data-meow-delegate-bubble", "true");
        bubble.style.cssText = [
          "display:block;margin:4px 0;padding:5px 12px;",
          "font-size:12px;line-height:1.6;text-align:left;",
          "color:var(--dsw-alias-label-secondary, rgba(127,127,127,.9));",
          "background:rgba(127,127,127,.07);border:1px solid rgba(127,127,127,.14);",
          "border-radius:999px;"
        ].join("");
        anchor.appendChild(bubble);
      }
      const label = delegateNoticeLabel(group);
      if (bubble.textContent !== label) bubble.textContent = label;
    }
  }
}
function startDelegateStateSync() {
  if (typeof window === "undefined") return () => {
  };
  let disposed = false;
  const notify2 = () => {
    for (const listener of stateListeners) listener();
  };
  const refresh = async () => {
    try {
      const response = await fetch("/meow-memory/dreamed-sessions", { cache: "no-store" });
      if (!response.ok) return;
      const data = await response.json();
      if (disposed) return;
      dreamStateBySession.clear();
      if (Array.isArray(data.sessionIds)) {
        for (const id of data.sessionIds) if (typeof id === "string") dreamStateBySession.set(id, "dreamed");
      }
      if (Array.isArray(data.dreamingIds)) {
        for (const id of data.dreamingIds) if (typeof id === "string") dreamStateBySession.set(id, "dreaming");
      }
      notify2();
    } catch {
    }
  };
  const unsubscribeDreamEvents = subscribeDreamEvents((event) => {
    const { sessionId, state } = event;
    if (state === "dreaming" || state === "dreamed") dreamStateBySession.set(sessionId, state);
    else dreamStateBySession.delete(sessionId);
    notify2();
  });
  void refresh();
  return () => {
    disposed = true;
    unsubscribeDreamEvents();
    dreamStateBySession.clear();
  };
}

// src/client-dream-icon.ts
var DREAM_ICON_ATTR = "data-meow-dreamed";
var DREAMING_ATTR = "data-meow-dreaming";
var SKIPPED_ATTR = "data-meow-skip-dream";
var MOON_SVG = '<svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>';
var SKIP_MOON_PATH = "M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z";
var SKIP_SLASH_PATH = "M2.5 2.5l19 19";
function makeSkipMoonSvg() {
  const id = `meow-skip-${Math.random().toString(36).slice(2, 10)}`;
  return `<svg width="10" height="10" viewBox="0 0 24 24" aria-hidden="true"><defs><mask id="${id}"><rect width="24" height="24" fill="#fff"/><path d="${SKIP_SLASH_PATH}" fill="none" stroke="#000" stroke-width="4.4" stroke-linecap="round"/></mask></defs><g mask="url(#${id})"><path fill="currentColor" d="${SKIP_MOON_PATH}"/></g><path d="${SKIP_SLASH_PATH}" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>`;
}
var ICON_CSS = `[${DREAM_ICON_ATTR}],
[${DREAMING_ATTR}],
[${SKIPPED_ATTR}] {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 10px;
  height: 10px;
  margin-right: 4px; /* \u69FD\u4F4D\u5185\u5C45\u72B6\u6001\u70B9\u5DE6\u4FA7 / flat \u884C\u9996\u5185\u8054\uFF1A\u4E0E\u53F3\u4FA7\u5185\u5BB9\u4FDD\u6301\u95F4\u8DDD */
}
[${DREAM_ICON_ATTR}] { color: #e9c46a; opacity: 0.9; } /* \u6DE1\u9EC4\u505C\u9A7B */
[${DREAMING_ATTR}] {
  color: #f2c14e;
  animation: meow-dream-breathe 2.4s ease-in-out infinite;
}
@keyframes meow-dream-breathe {
  0%, 100% { color: #fff8e6; opacity: 0.55; }
  50% { color: #f2c14e; opacity: 1; }
}
[${SKIPPED_ATTR}] { color: #94a3b8; opacity: 0.85; } /* \u9759\u97F3\u7070\uFF1A\u8FD9\u6247\u7A97\u4E0D\u505A\u68A6 */
`;
var FIBER_KEY_RE = /^__reactFiber\$/;
function readSessionId(row) {
  let fiber = null;
  for (const key of Object.keys(row)) {
    if (FIBER_KEY_RE.test(key)) {
      fiber = row[key];
      break;
    }
  }
  let cur = fiber;
  for (let depth = 0; depth < 8 && cur !== null && cur !== void 0; depth++) {
    const f = cur;
    if (typeof f.key === "string" && f.key.length > 0) return f.key;
    cur = f.return;
  }
  return null;
}
function makeIcon(state) {
  const icon = document.createElement("span");
  icon.setAttribute(attrForState(state) ?? DREAM_ICON_ATTR, "true");
  icon.setAttribute("aria-hidden", "true");
  icon.innerHTML = state === "skipped" ? makeSkipMoonSvg() : MOON_SVG;
  return icon;
}
function attrForState(state) {
  if (state === "dreaming") return DREAMING_ATTR;
  if (state === "dreamed") return DREAM_ICON_ATTR;
  if (state === "skipped") return SKIPPED_ATTR;
  return null;
}
var ANY_ICON_SEL = `[${DREAM_ICON_ATTR}], [${DREAMING_ATTR}], [${SKIPPED_ATTR}]`;
var SESSION_ROWS_SEL = 'div[role="treeitem"][class*="_sessionRow"]';
function mergeIconStates(dreamStates, skippedIds) {
  const merged = /* @__PURE__ */ new Map();
  for (const [id, state] of dreamStates) merged.set(id, state);
  for (const id of skippedIds) {
    if (merged.get(id) !== "dreaming") merged.set(id, "skipped");
  }
  return merged;
}
function applyDreamIcons(states, rows) {
  const all = rows ?? document.querySelectorAll(SESSION_ROWS_SEL);
  for (const row of all) {
    const id = readSessionId(row);
    const state = id !== null ? states.get(id) : void 0;
    const wantAttr = attrForState(state);
    const slot = row.querySelector('[class$="_slot"]');
    if (slot !== null) {
      const cur = slot.querySelector(ANY_ICON_SEL);
      const consistent = cur !== null && wantAttr !== null && cur.getAttribute(wantAttr) === "true";
      if (state !== void 0 && !consistent) {
        cur?.remove();
        slot.insertBefore(makeIcon(state), slot.firstChild);
      } else if (state === void 0 && cur !== null) {
        cur.remove();
      }
    } else if (state !== void 0) {
      const cur = row.querySelector(ANY_ICON_SEL);
      const consistent = cur !== null && cur.getAttribute(wantAttr ?? "") === "true";
      if (!consistent) {
        cur?.remove();
        const icon = makeIcon(state);
        icon.setAttribute("data-meow-inline-icon", "true");
        row.insertBefore(icon, row.firstChild);
      }
    } else {
      row.querySelector(ANY_ICON_SEL)?.remove();
    }
  }
}
function startDreamIconManager() {
  const dreamStates = /* @__PURE__ */ new Map();
  const skippedIds = /* @__PURE__ */ new Set();
  let timer = 0;
  const replay = () => applyDreamIcons(mergeIconStates(dreamStates, skippedIds));
  const refreshSkips = async () => {
    try {
      const response = await fetch("/meow-memory/skip-dreams", { cache: "no-store" });
      if (!response.ok) return;
      const data = await response.json();
      skippedIds.clear();
      if (Array.isArray(data.scopes)) {
        for (const sc of data.scopes) {
          if (typeof sc.sessionId !== "string") continue;
          if (sc.dream === true) skippedIds.add(sc.sessionId);
        }
      } else if (Array.isArray(data.sessionIds)) {
        for (const id of data.sessionIds) {
          if (typeof id === "string") skippedIds.add(id);
        }
      }
    } catch {
    }
  };
  const refresh = async () => {
    try {
      const response = await fetch("/meow-memory/dreamed-sessions", { cache: "no-store" });
      if (!response.ok) return;
      const data = await response.json();
      dreamStates.clear();
      if (Array.isArray(data.sessionIds)) {
        for (const id of data.sessionIds) {
          if (typeof id === "string") dreamStates.set(id, "dreamed");
        }
      }
      if (Array.isArray(data.dreamingIds)) {
        for (const id of data.dreamingIds) {
          if (typeof id === "string") dreamStates.set(id, "dreaming");
        }
      }
    } catch {
    }
    await refreshSkips();
    replay();
  };
  const unsubscribeDreamEvents = subscribeDreamEvents((event) => {
    const { sessionId, state } = event;
    if (state === "scope") return;
    if (state === "dreamed" || state === "dreaming") dreamStates.set(sessionId, state);
    else if (state === "skip") skippedIds.add(sessionId);
    else if (state === "unskip") skippedIds.delete(sessionId);
    else dreamStates.delete(sessionId);
    replay();
  });
  for (const stale of Array.from(document.querySelectorAll("style[data-meow-dream-icon-css]"))) {
    stale.remove();
  }
  const style = document.createElement("style");
  style.dataset.meowDreamIconCss = "true";
  style.dataset.plugin = "meow-memory";
  style.textContent = ICON_CSS;
  document.head.appendChild(style);
  const observer = new MutationObserver(() => {
    window.clearTimeout(timer);
    timer = window.setTimeout(replay, 120);
  });
  observer.observe(document.body, { childList: true, subtree: true });
  void refresh();
  return () => {
    observer.disconnect();
    window.clearTimeout(timer);
    unsubscribeDreamEvents();
    style.remove();
    for (const el2 of Array.from(document.querySelectorAll(`[${DREAM_ICON_ATTR}], [${DREAMING_ATTR}], [${SKIPPED_ATTR}]`))) el2.remove();
  };
}

// src/client-i18n-replay.ts
var replayers = /* @__PURE__ */ new Set();
function registerUiReplayer(fn) {
  replayers.add(fn);
  return () => {
    replayers.delete(fn);
  };
}
function replayUiForLocale() {
  for (const fn of [...replayers]) {
    try {
      fn();
    } catch (error) {
      console.error("[meow-memory] UI \u8BED\u8A00\u91CD\u653E\u5931\u8D25\uFF1A", error);
    }
  }
}
onUiLocaleChange(() => {
  replayUiForLocale();
});

// src/client-dream-skip.ts
var SKIP_ITEM_ATTR = "data-meow-skip-item";
var ROW_ACTIONS_SEL = '[class*="_rowActions"]';
var SESSION_ROW_SEL = '[role="treeitem"][class*="_sessionRow"]';
var MENU_OPEN_ROW_SEL = '[role="treeitem"][class*="_sessionRow"][class*="_menuOpen"]';
var MENU_WINDOW_MS = 1500;
var PART_STATE_KEYS = {
  active: "part.state.active",
  writeonly: "part.state.writeonly",
  readonly: "part.state.readonly",
  exited: "part.state.exited"
};
function participationState(scope) {
  const { dream, inject: inject2 } = scope;
  if (!inject2 && !dream) return "active";
  if (inject2 && !dream) return "writeonly";
  if (!inject2 && dream) return "readonly";
  return "exited";
}
function participationLabel(scope) {
  return `${t("part.menu")} \xB7 ${t(PART_STATE_KEYS[participationState(scope)])}`;
}
function captureSessionIdFromTarget(target) {
  const el2 = target;
  if (el2 === null || el2 === void 0 || typeof el2.closest !== "function") return null;
  if (el2.closest(ROW_ACTIONS_SEL) === null) return null;
  const row = el2.closest(SESSION_ROW_SEL);
  if (row === null) return null;
  return readSessionId(row);
}
function retitleLeaf(root, text) {
  let leaf = null;
  const walk = (el2) => {
    let hasElementChild = false;
    for (const c of el2.children) {
      hasElementChild = true;
      walk(c);
    }
    if (!hasElementChild && (el2.textContent ?? "").trim().length > 0) leaf = el2;
  };
  walk(root);
  if (leaf === null) return false;
  leaf.textContent = text;
  return true;
}
function resolveMenuSessionId(doc, fallback) {
  const openRow = doc.querySelector(MENU_OPEN_ROW_SEL);
  if (openRow === null) return null;
  const sid = readSessionId(openRow);
  return sid !== null ? sid : fallback;
}
var scopes = /* @__PURE__ */ new Map();
function readScope(sid) {
  return scopes.get(sid) ?? { dream: false, inject: false, write: false };
}
function writeScopeField(sid, field, val) {
  const cur = readScope(sid);
  cur[field] = val;
  scopes.set(sid, cur);
}
function injectSkipItem(menu, sessionId, host) {
  for (const old of Array.from(menu.querySelectorAll(`[${SKIP_ITEM_ATTR}]`))) {
    if (old.getAttribute("data-meow-session-id") === sessionId) return null;
    old.remove();
  }
  const template = menu.querySelector('[role="menuitem"]');
  if (template === null) return null;
  const item = template.cloneNode(true);
  item.removeAttribute("id");
  for (const el2 of Array.from(item.querySelectorAll("[id]"))) el2.removeAttribute("id");
  item.setAttribute("role", "menuitem");
  if (!retitleLeaf(item, participationLabel(readScope(sessionId)))) return null;
  item.setAttribute(SKIP_ITEM_ATTR, "true");
  item.setAttribute("data-meow-session-id", sessionId);
  const icon = item.querySelector("svg");
  if (icon !== null) icon.outerHTML = MOON_SVG;
  const onClick = (e) => {
    e.stopPropagation();
    e.preventDefault();
    host.onOpen(sessionId, item);
  };
  item.addEventListener("click", onClick, true);
  item.addEventListener("pointerdown", (e) => e.stopPropagation());
  menu.appendChild(item);
  return item;
}
var openPanel = null;
var openPanelMenu = null;
var outsideCloseHandler = null;
var escapeCloseHandler = null;
var panelRerender = null;
function closeScopePanel() {
  if (openPanel === null) return;
  openPanel.remove();
  openPanel = null;
  if (openPanelMenu !== null) {
    try {
      openPanelMenu.style.visibility = "";
    } catch {
    }
  }
  openPanelMenu = null;
  if (outsideCloseHandler !== null) document.removeEventListener("pointerdown", outsideCloseHandler, true);
  if (escapeCloseHandler !== null) document.removeEventListener("keydown", escapeCloseHandler, true);
  outsideCloseHandler = null;
  escapeCloseHandler = null;
  panelRerender = null;
}
function buildScopePanel(sid, post) {
  const panel = document.createElement("div");
  panel.setAttribute("data-meow-scope-panel", "true");
  panel.style.cssText = "position:fixed;z-index:2147483647;background:#0f172a;color:#e2e8f0;border:1px solid #334155;border-radius:8px;padding:8px 8px 6px;font-size:12px;line-height:1.6;min-width:276px;box-shadow:0 8px 24px rgba(0,0,0,0.45);font-family:inherit;";
  const rerender = () => renderRows(sid);
  panelRerender = rerender;
  const title = document.createElement("div");
  title.style.cssText = "font-weight:600;margin-bottom:4px;display:flex;justify-content:space-between;align-items:center;gap:12px;";
  const titleText = document.createElement("span");
  titleText.textContent = t("part.menu");
  const close = document.createElement("span");
  close.textContent = "\u2715";
  close.style.cssText = "cursor:pointer;opacity:0.7;padding:0 3px;";
  close.addEventListener("click", () => closeScopePanel());
  title.append(titleText, close);
  panel.appendChild(title);
  const rows = [
    { field: "inject", key: "part.panel.inject" },
    { field: "dream", key: "part.panel.consolidate" }
  ];
  const rowEls = [];
  for (const { field, key } of rows) {
    const row = document.createElement("div");
    row.style.cssText = "display:flex;justify-content:space-between;align-items:center;gap:16px;padding:5px 6px;border-radius:4px;cursor:pointer;white-space:nowrap;";
    row.addEventListener("pointerenter", () => {
      row.style.background = "rgba(128,128,128,0.18)";
    });
    row.addEventListener("pointerleave", () => {
      row.style.background = "transparent";
    });
    row.addEventListener("click", () => {
      const next = !readScope(sid)[field];
      writeScopeField(sid, field, next);
      post(field, next);
      rerender();
      syncOpenMenuLabels();
    });
    const label = document.createElement("span");
    label.textContent = t(key);
    const state = document.createElement("span");
    state.style.cssText = "white-space:nowrap;";
    row.append(label, state);
    panel.appendChild(row);
    rowEls.push({ el: row, field, state });
  }
  function renderRows(sid2) {
    const cur = readScope(sid2);
    for (const { field, state } of rowEls) {
      const on = cur[field];
      state.textContent = on ? t("part.panel.off") : t("part.panel.on");
      state.style.cssText = on ? "opacity:0.55;" : "color:#93c5fd;";
    }
  }
  renderRows(sid);
  return panel;
}
function openScopePanel(sid, anchor, post) {
  closeScopePanel();
  const menu = anchor.closest('[role="menu"]');
  const panel = buildScopePanel(sid, post);
  document.body.appendChild(panel);
  const rect = anchor.getBoundingClientRect();
  const pw = panel.offsetWidth;
  const ph = panel.offsetHeight;
  let left = rect.right + 6;
  if (left + pw > window.innerWidth - 8) left = Math.max(8, rect.left - pw - 6);
  let top = rect.top;
  if (top + ph > window.innerHeight - 8) top = Math.max(8, window.innerHeight - ph - 8);
  panel.style.left = `${Math.max(8, left)}px`;
  panel.style.top = `${Math.max(8, top)}px`;
  openPanel = panel;
  openPanelMenu = menu;
  if (menu !== null) menu.style.visibility = "hidden";
  outsideCloseHandler = (e) => {
    if (openPanel !== null && !openPanel.contains(e.target)) closeScopePanel();
  };
  escapeCloseHandler = (e) => {
    if (e.key === "Escape") closeScopePanel();
  };
  document.addEventListener("pointerdown", outsideCloseHandler, true);
  document.addEventListener("keydown", escapeCloseHandler, true);
}
function syncOpenMenuLabels() {
  for (const item of Array.from(document.querySelectorAll(`[${SKIP_ITEM_ATTR}]`))) {
    const sid = item.getAttribute("data-meow-session-id");
    if (sid !== null) retitleLeaf(item, participationLabel(readScope(sid)));
  }
}
function startDreamSkipManager() {
  let pendingSid = null;
  let pendingAt = 0;
  let observerTimer = 0;
  const syncOpenMenus = () => {
    const withinWindow = pendingSid !== null && Date.now() - pendingAt <= MENU_WINDOW_MS;
    const sid = resolveMenuSessionId(document, withinWindow ? pendingSid : null);
    if (sid === null) return;
    for (const menu of Array.from(document.querySelectorAll('[role="menu"]'))) {
      injectSkipItem(menu, sid, { onOpen: handleOpen });
    }
  };
  const observer = new MutationObserver((muts) => {
    if (pendingSid !== null && Date.now() - pendingAt <= MENU_WINDOW_MS) {
      const sid = resolveMenuSessionId(document, pendingSid);
      if (sid !== null) {
        for (const m of muts) {
          for (const node of Array.from(m.addedNodes)) {
            if (!(node instanceof HTMLElement)) continue;
            const menus = node.matches('[role="menu"]') ? [node] : Array.from(node.querySelectorAll('[role="menu"]'));
            for (const menu of menus) injectSkipItem(menu, sid, { onOpen: handleOpen });
          }
        }
        for (const menu of Array.from(document.querySelectorAll('[role="menu"]'))) {
          injectSkipItem(menu, sid, { onOpen: handleOpen });
        }
      }
    }
    window.clearTimeout(observerTimer);
    observerTimer = window.setTimeout(syncOpenMenus, 120);
  });
  const handlePost = (sessionId, field, value) => {
    void (async () => {
      try {
        const resp = await fetch("/meow-memory/skip-dreams", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ sessionId, field, value })
        });
        if (!resp.ok) throw new Error(String(resp.status));
      } catch {
        writeScopeField(sessionId, field, !value);
        panelRerender?.();
        syncOpenMenuLabels();
      }
    })();
  };
  const handleOpen = (sessionId, item) => {
    openScopePanel(sessionId, item, (field, value) => {
      handlePost(sessionId, field, value);
    });
  };
  const onPointerDown = (e) => {
    const sid = captureSessionIdFromTarget(e.target);
    if (sid === null) return;
    pendingSid = sid;
    pendingAt = Date.now();
  };
  const refresh = async () => {
    try {
      const response = await fetch("/meow-memory/skip-dreams", { cache: "no-store" });
      if (!response.ok) return;
      const data = await response.json();
      scopes.clear();
      if (Array.isArray(data.scopes)) {
        for (const sc of data.scopes) {
          if (typeof sc.sessionId !== "string") continue;
          scopes.set(sc.sessionId, { dream: sc.dream === true, inject: sc.inject === true, write: sc.write === true });
        }
      } else if (Array.isArray(data.sessionIds)) {
        for (const id of data.sessionIds) {
          if (typeof id === "string") scopes.set(id, { dream: true, inject: false, write: false });
        }
      }
      syncOpenMenuLabels();
    } catch {
    }
  };
  const unsubscribeDreamEvents = subscribeDreamEvents((event) => {
    const { sessionId, state } = event;
    if (state === "scope" && (event.field === "dream" || event.field === "inject" || event.field === "write")) {
      writeScopeField(sessionId, event.field, event.value === true);
    } else if (state === "skip") {
      writeScopeField(sessionId, "dream", true);
    } else if (state === "unskip") {
      writeScopeField(sessionId, "dream", false);
    } else {
      return;
    }
    syncOpenMenuLabels();
    panelRerender?.();
  });
  document.addEventListener("pointerdown", onPointerDown, true);
  observer.observe(document.body, { childList: true, subtree: true });
  void refresh();
  const unregisterReplay = registerUiReplayer(() => {
    syncOpenMenuLabels();
  });
  return () => {
    unregisterReplay();
    closeScopePanel();
    document.removeEventListener("pointerdown", onPointerDown, true);
    observer.disconnect();
    window.clearTimeout(observerTimer);
    unsubscribeDreamEvents();
    for (const item of Array.from(document.querySelectorAll(`[${SKIP_ITEM_ATTR}]`))) item.remove();
    for (const el2 of Array.from(document.querySelectorAll("[data-meow-scope-panel]"))) el2.remove();
  };
}

// src/client-menu-dream.ts
var MENU_SELECTOR = "[data-trigger-menu]";
var ROW_ID_PREFIX = "dsh-slash-option-command-";
var DREAM_SHORT = "\u624B\u52A8\u5524\u8D77\u4E00\u6B21\u8BB0\u5FC6\u6574\u7406";
var DREAM_LABEL = "\u8BB0\u5FC6\u6574\u7406";
var DREAM_LONG_PREFIX = "\u624B\u52A8\u5524\u8D77\u4E00\u6B21\u8BB0\u5FC6\u6574\u7406\uFF08dream\uFF09";
var OFFICIAL_ALIASES = ["compact", "model", "export", "permission", "goal", "plan", "feedback"];
var MOON_SVG2 = '<svg viewBox="0 0 512 512" aria-hidden="true" focusable="false"><path fill="currentColor" d="M279.135 512c78.756 0 150.982-35.804 198.844-94.775 28.27-34.831-2.558-85.722-46.249-77.401-82.348 15.683-158.272-47.268-158.272-130.792 0-48.424 26.06-92.292 67.434-115.836 38.745-22.05 28.999-80.788-15.022-88.919A257.936 257.936 0 0 0 279.135 0c-141.36 0-256 114.575-256 256 0 141.36 114.576 256 256 256zm0-464c12.985 0 25.689 1.201 38.016 3.478-54.76 31.163-91.693 90.042-91.693 157.554 0 113.848 103.641 199.2 215.252 177.944C402.574 433.964 344.366 464 279.135 464c-114.875 0-208-93.125-208-208s93.125-208 208-208z"/></svg>';
function findDreamRow(menu) {
  const rows = menu.querySelectorAll(`button[id^="${ROW_ID_PREFIX}"]`);
  for (const row of rows) {
    for (const span of row.querySelectorAll(":scope > span")) {
      if (span.textContent === "dream") return row;
    }
  }
  return null;
}
function officialIconClass(menu) {
  const svg = menu.querySelector(`button[id^="${ROW_ID_PREFIX}"] > span > svg`);
  const span = svg?.parentElement;
  if (span === null || span === void 0 || span.className.length === 0) return null;
  return span.className;
}
function officialAliasClass(menu) {
  const spans = menu.querySelectorAll(`button[id^="${ROW_ID_PREFIX}"] > span`);
  for (const name of OFFICIAL_ALIASES) {
    for (const span of spans) {
      if (span.textContent === name && span.className.length > 0) return span.className;
    }
  }
  return null;
}
function decorateRow(row, iconClass, aliasClass) {
  const spans = row.querySelectorAll(":scope > span");
  let nameSpan = null;
  let descriptionSpan = null;
  const aliasSpan = row.querySelector(":scope > span[data-meow-dream-alias]");
  for (const span of spans) {
    if (span === aliasSpan) {
      nameSpan = aliasSpan.previousElementSibling;
      continue;
    }
    if (span.textContent === "dream" && nameSpan === null) nameSpan = span;
    else if ((span.textContent?.length ?? 0) > 4 && span !== nameSpan) descriptionSpan = span;
  }
  if (nameSpan === null) return;
  if (nameSpan.textContent === "dream") nameSpan.textContent = DREAM_LABEL;
  if (aliasSpan === null) {
    const alias = document.createElement("span");
    alias.setAttribute("data-meow-dream-alias", "1");
    if (aliasClass !== null) alias.className = aliasClass;
    else alias.style.cssText = "opacity:.55;font-size:.9em;";
    alias.textContent = "dream";
    nameSpan.parentElement?.insertBefore(alias, nameSpan.nextSibling);
  }
  const prev = nameSpan.previousElementSibling;
  if (prev === null || !prev.hasAttribute("data-meow-dream-face")) {
    const icon = document.createElement("span");
    icon.setAttribute("data-meow-dream-face", "1");
    if (iconClass !== null) icon.className = iconClass;
    else icon.style.cssText = "display:inline-flex;flex:none;width:14px;height:14px;align-items:center;justify-content:center;";
    icon.innerHTML = MOON_SVG2;
    nameSpan.parentElement?.insertBefore(icon, nameSpan);
  }
  if (descriptionSpan !== null && descriptionSpan !== nameSpan && descriptionSpan.textContent?.startsWith(DREAM_LONG_PREFIX) === true) {
    descriptionSpan.textContent = DREAM_SHORT;
  }
}
function startMenuDreamFace() {
  if (typeof document === "undefined") return () => {
  };
  let scheduled = false;
  const decorate = () => {
    scheduled = false;
    try {
      const menu = document.querySelector(MENU_SELECTOR);
      if (menu === null) return;
      const row = findDreamRow(menu);
      if (row === null) return;
      decorateRow(row, officialIconClass(menu), officialAliasClass(menu));
    } catch {
    }
  };
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(decorate);
  };
  const observer = new MutationObserver(schedule);
  observer.observe(document.body, { childList: true, subtree: true });
  schedule();
  return () => {
    observer.disconnect();
  };
}

// src/settings-page.ts
var React = __toESM(require("react"), 1);

// src/defaults.ts
var DEFAULT_RULES_REVIEW_DAYS = 2;
var CONFIG_DEFAULTS = {
  enabled: true,
  projectDir: ".dsh-meow",
  hitTopK: 2,
  titleMax: 40,
  injectMaxChars: 0,
  /** 0.6.42：两个注入闸门的出厂值＝引擎默认（0.35 / 240 字），「恢复默认」写回它们（0.6.45 把闸门从 0.45 降到 0.35）。 */
  injectFloor: 0.35,
  /** 0.6.60：问句降档系数＝引擎默认 INJECT_QUESTION_FLOOR_RATIO（真问句 0.26–0.29 才进得来）。 */
  injectQuestionFloor: 0.6,
  injectBodyMax: 240,
  /** 0.6.44：注入节奏两个旋钮的出厂值＝引擎默认（0＝会话累计不限；0.25＝同话题抑制生效）。 */
  injectSessionBudget: 0,
  injectRepeatSim: 0.25,
  /** 0.6.73：陪跑线的出厂值＝引擎默认 INJECT_MARGIN_RATIO_DEF（第二名不到第一名的 20% 不注入）。 */
  injectMarginRatio: 0.2,
  /** 0.6.49：本会话给过的条目隔 12 轮又能重新进候选（＝引擎默认 INJECT_REINJECT_TURNS_DEF）。 */
  injectReinjectTurns: 12,
  /** 0.6.55：一轮总上限的出厂值＝融合层默认 NEIGHBOR_TURN_MAX_CHARS（0＝不限）。 */
  injectTurnMaxChars: 0,
  /** 0.6.42：星图邻域四个旋钮的出厂值＝融合层默认（lib/macro/neighbor.js）。 */
  neighborInject: true,
  neighborMax: 4,
  neighborChars: 420,
  neighborMinScore: 0.35,
  /** 0.6.54：错边连标 3 轮先不带（＝融合层默认 NEIGHBOR_SUSPECT_TURNS）。 */
  neighborSuspectTurns: 3,
  /** 0.6.62：边缘单条隔轮带（＝融合层默认 NEIGHBOR_SOLO_EDGE_SCORE；0＝关）。 */
  neighborSoloEdge: 0.55,
  /** 0.6.63：项目全景目录上限（＝defs/project.js 的 PROJECT_MAX_CHARS，0＝不限）。 */
  projectMaxChars: 3000,
  /** 0.6.74：检索/精排/整理的新旋钮，默认值逐个照 lib/index.js 的 MACRO_DEFAULTS。 */
  compatAliases: false,
  topicPages: 'off',
  /** 0.48.x：新鲜度过期开关＝lib/index.js 的 MACRO_DEFAULTS.expiry（true）。 */
  expiry: true,
  multiQuery: 'conservative',
  rerank: true,
  rerankWeight: 0.8,
  rerankPool: 40,
  rerankCjkWeight: '1.3',
  rerankCjkPool: 40,
  rerankCjkModelDir: '',
  consolidate: 'suggest',
  autoSupersede: 'suggest',
  /** guideMaxChars 的默认值＝lib/macro/prompt.js 的 GUIDE_MAX_CHARS。 */
  guideMaxChars: 1400,
  /** 0.37.0：「读取出口脱敏」出厂关——它会改用户原文在回执里的样子，不替所有人决定。 */
  redactMode: 'off',
  /** 0.53.0（L0.5）：现状快照默认开——它就是「助手知不知道自己记得什么」的那句话；
   *  上限＝lib/macro/ambient.js 的 AMBIENT_MAX_CHARS（420），0 等于关。 */
  ambient: true,
  ambientMaxChars: 420,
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
  disabledWorkspaces: []
};
function factoryDefaultOf(spec) {
  const scope = spec.sub === void 0 ? CONFIG_DEFAULTS : CONFIG_DEFAULTS[spec.sub];
  if (scope === void 0 || scope === null || typeof scope !== "object") return void 0;
  return scope[spec.key];
}

// src/settings-page.ts
var SETTINGS_NS = "meow-memory";
// 2026-11-18 22:30 修复（tools/patch-meow-settings-ns.mjs）：宿主按 entry id 注册 config
// 命名空间，本包以 macro-memory 身份挂载时配置挂在 "macro-memory" 下；写死读 "meow-memory"
// 会读不到（设置面板空白）。按候选顺序探测，独立运行时仍回落到 meow-memory。
var SETTINGS_NS_CANDIDATES = ["macro-memory", "dsh-macro-memory", "meow-memory"];
function resolveSettingsNs(probe) {
  for (let i = 0; i < SETTINGS_NS_CANDIDATES.length; i += 1) {
    const ns = SETTINGS_NS_CANDIDATES[i];
    try {
      if (probe(ns)) return ns;
    } catch {
    }
  }
  return SETTINGS_NS_CANDIDATES[0];
}
function bindSettingsScope(scope, order) {
  const list = Array.isArray(order) && order.length > 0 ? order : SETTINGS_NS_CANDIDATES;
  for (let i = 0; i < list.length; i += 1) {
    try {
      return scope.bind({ namespace: list[i] });
    } catch {
    }
  }
  return null;
}
var CSS_ID2 = "meow-memory-settings-css";
var CSS_ID3 = "meow-memory-settings-css-macos";
var CSS3 = `

.meowmm_set_page{
  --mm-s1:4px;--mm-s2:8px;--mm-s3:12px;--mm-s4:16px;--mm-s5:20px;--mm-s6:24px;--mm-s7:32px;--mm-s8:40px;
  --mm-r-sm:8px;--mm-r-md:12px;--mm-r-lg:12px;--mm-r-xl:16px;--mm-r-pill:999px;
  --mm-fs-11:11px;--mm-fs-12:12px;--mm-fs-13:13px;--mm-fs-15:15px;--mm-fs-20:20px;--mm-lh:1.55;
  --mm-dur-1:120ms;--mm-dur-2:180ms;--mm-dur-3:220ms;--mm-dur-4:260ms;
  --mm-ease-out:cubic-bezier(.22,.61,.36,1);--mm-ease-io:cubic-bezier(.4,0,.2,1);--mm-spring:cubic-bezier(.34,1.56,.64,1);
  --mm-side-w:236px;--mm-max-w:820px;--mm-bar-h:38px;
  --mm-font:-apple-system,BlinkMacSystemFont,"SF Pro Text","San Francisco","Helvetica Neue","Segoe UI","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",sans-serif;
  --mm-mono:ui-monospace,SFMono-Regular,"SF Mono","Cascadia Mono",Consolas,"Liberation Mono",monospace;
  --mm-bg:#ffffff;--mm-bg-2:#f2f2f7;--mm-side-bg:rgba(242,242,247,.78);--mm-head-bg:rgba(255,255,255,.78);--mm-titlebar:rgba(246,246,248,.9);
  --mm-panel:#ffffff;--mm-panel-2:#f7f7fa;--mm-panel-3:#e5e5ea;--mm-control-bg:#ffffff;
  --mm-line:rgba(60,60,67,.1);--mm-line-2:rgba(60,60,67,.18);
  --mm-tx:#1c1c1e;--mm-tx-2:#3a3a3c;--mm-tx-3:#8e8e93;
  --mm-accent:#007aff;--mm-accent-2:#0063ce;--mm-accent-weak:rgba(0,122,255,.1);--mm-accent-line:rgba(0,122,255,.35);--mm-on-accent:#ffffff;
  --mm-warn:#b45309;--mm-warn-weak:rgba(255,149,0,.12);--mm-warn-line:rgba(255,149,0,.32);
  --mm-danger:#d70015;--mm-danger-weak:rgba(255,59,48,.08);--mm-danger-line:rgba(255,59,48,.26);
  --mm-ok:#248a3d;--mm-ok-weak:rgba(52,199,89,.12);--mm-ring:rgba(0,122,255,.28);
  --mm-shadow-1:0 1px 2px rgba(0,0,0,.05);--mm-shadow-2:0 18px 40px -18px rgba(0,0,0,.28);
  --mm-knob:#ffffff;--mm-seg-bg:rgba(120,120,128,.12);--mm-seg-thumb:#ffffff;--mm-row-hover:rgba(0,0,0,.025);
  --mm-window-line:rgba(0,0,0,.1);--mm-tl-close:#ff5f57;--mm-tl-min:#febc2e;--mm-tl-max:#28c840;--mm-tl-line:rgba(0,0,0,.12);
  background:var(--mm-bg);border:1px solid var(--mm-window-line);border-radius:var(--mm-r-xl);
  color:var(--mm-tx);color-scheme:light;display:flex;flex-direction:column;
  font-family:var(--mm-font);font-size:var(--mm-fs-13);line-height:var(--mm-lh);
  /* DSH 设置弹窗里宿主只给 ~285px，媒体查询量的是视口（屏幕 1568px）永远不触发，
     所以整页自成一个容器，窄宽折叠走 @container（见文件末尾）。 */
  container-name:mm;container-type:inline-size;
  max-width:100%;overflow:hidden;position:relative;-webkit-font-smoothing:antialiased;
}
html[data-theme="dark"] .meowmm_set_page{
  color-scheme:dark;
  --mm-bg:#1c1c1e;--mm-bg-2:#2c2c2e;--mm-side-bg:rgba(44,44,46,.72);--mm-head-bg:rgba(28,28,30,.72);--mm-titlebar:rgba(44,44,46,.86);
  --mm-panel:#2c2c2e;--mm-panel-2:#3a3a3c;--mm-panel-3:#48484a;--mm-control-bg:rgba(255,255,255,.06);
  --mm-line:rgba(255,255,255,.09);--mm-line-2:rgba(255,255,255,.18);
  --mm-tx:#f2f2f7;--mm-tx-2:#c7c7cc;--mm-tx-3:#8e8e93;
  --mm-accent:#0a84ff;--mm-accent-2:#409cff;--mm-accent-weak:rgba(10,132,255,.16);--mm-accent-line:rgba(10,132,255,.45);
  --mm-warn:#ff9f0a;--mm-warn-weak:rgba(255,159,10,.15);--mm-warn-line:rgba(255,159,10,.34);
  --mm-danger:#ff453a;--mm-danger-weak:rgba(255,69,58,.14);--mm-danger-line:rgba(255,69,58,.34);
  --mm-ok:#30d158;--mm-ok-weak:rgba(48,209,88,.15);--mm-ring:rgba(10,132,255,.35);
  --mm-shadow-1:0 1px 2px rgba(0,0,0,.35);--mm-shadow-2:0 18px 44px -16px rgba(0,0,0,.72);
  --mm-knob:#ffffff;--mm-seg-bg:rgba(255,255,255,.08);--mm-seg-thumb:#636366;--mm-row-hover:rgba(255,255,255,.035);
  --mm-window-line:rgba(255,255,255,.1);
}
@media (prefers-color-scheme:dark){
  html:not([data-theme="light"]) .meowmm_set_page{
    color-scheme:dark;
    --mm-bg:#1c1c1e;--mm-bg-2:#2c2c2e;--mm-side-bg:rgba(44,44,46,.72);--mm-head-bg:rgba(28,28,30,.72);--mm-titlebar:rgba(44,44,46,.86);
    --mm-panel:#2c2c2e;--mm-panel-2:#3a3a3c;--mm-panel-3:#48484a;--mm-control-bg:rgba(255,255,255,.06);
    --mm-line:rgba(255,255,255,.09);--mm-line-2:rgba(255,255,255,.18);
    --mm-tx:#f2f2f7;--mm-tx-2:#c7c7cc;--mm-tx-3:#8e8e93;
    --mm-accent:#0a84ff;--mm-accent-2:#409cff;--mm-accent-weak:rgba(10,132,255,.16);--mm-accent-line:rgba(10,132,255,.45);
    --mm-warn:#ff9f0a;--mm-warn-weak:rgba(255,159,10,.15);--mm-warn-line:rgba(255,159,10,.34);
    --mm-danger:#ff453a;--mm-danger-weak:rgba(255,69,58,.14);--mm-danger-line:rgba(255,69,58,.34);
    --mm-ok:#30d158;--mm-ok-weak:rgba(48,209,88,.15);--mm-ring:rgba(10,132,255,.35);
    --mm-shadow-1:0 1px 2px rgba(0,0,0,.35);--mm-shadow-2:0 18px 44px -16px rgba(0,0,0,.72);
    --mm-knob:#ffffff;--mm-seg-bg:rgba(255,255,255,.08);--mm-seg-thumb:#636366;--mm-row-hover:rgba(255,255,255,.035);
    --mm-window-line:rgba(255,255,255,.1);--mm-tl-line:rgba(255,255,255,.06);
  }
}
.mm_titlebar{align-items:center;background:var(--mm-titlebar);border-bottom:1px solid var(--mm-line);display:flex;flex:none;gap:8px;height:var(--mm-bar-h);padding:0 14px;position:relative;user-select:none;-webkit-backdrop-filter:saturate(180%) blur(20px);backdrop-filter:saturate(180%) blur(20px)}
.mm_lights{display:flex;flex:none;gap:6px;opacity:.62;transition:opacity var(--mm-dur-2) var(--mm-ease-out)}
.mm_titlebar:hover .mm_lights,.mm_titlebar:focus-within .mm_lights{opacity:1}
.mm_tl{border-radius:50%;box-shadow:inset 0 0 0 .5px var(--mm-tl-line);display:block;flex:none;height:10px;width:10px;transition:opacity var(--mm-dur-2) var(--mm-ease-out)}
.mm_tl_c{background:var(--mm-tl-close)}
.mm_tl_m{background:var(--mm-tl-min)}
.mm_tl_x{background:var(--mm-tl-max)}
.mm_tb_title{color:var(--mm-tx-2);font-size:var(--mm-fs-12);font-weight:600;left:50%;letter-spacing:-.01em;position:absolute;transform:translateX(-50%)}
.mm_tb_meta{color:var(--mm-tx-3);font-family:var(--mm-mono);font-size:var(--mm-fs-11);margin-left:auto}
.mm_body{display:grid;grid-template-columns:var(--mm-side-w) minmax(0,1fr);height:min(72vh,700px);min-height:420px}
.mm_side{background:var(--mm-side-bg);border-right:1px solid var(--mm-line);display:flex;flex-direction:column;gap:var(--mm-s3);min-height:0;padding:var(--mm-s4) var(--mm-s3) var(--mm-s3);position:relative;-webkit-backdrop-filter:saturate(180%) blur(20px);backdrop-filter:saturate(180%) blur(20px)}
.mm_side_head{display:flex;align-items:center;padding:0 var(--mm-s2) var(--mm-s2)}
.mm_search{display:flex;padding:0 var(--mm-s2);position:relative;width:100%}
.mm_search_in{background:var(--mm-control-bg);border:1px solid var(--mm-line);border-radius:7px;color:var(--mm-tx);font-family:inherit;font-size:var(--mm-fs-12);height:26px;padding:0 8px;transition:border-color var(--mm-dur-1) var(--mm-ease-out),box-shadow var(--mm-dur-1) var(--mm-ease-out),background var(--mm-dur-1) var(--mm-ease-out);width:100%}
.mm_search_in::placeholder{color:var(--mm-tx-3)}
.mm_search_in:hover{border-color:var(--mm-line-2)}
.mm_search_in:focus{background:var(--mm-bg);border-color:var(--mm-accent-line);box-shadow:0 0 0 3px var(--mm-ring);outline:none}
.mm_nav{display:flex;flex:1;flex-direction:column;gap:1px;min-height:0;overflow:auto;padding:0 var(--mm-s2) var(--mm-s2)}
.mm_nav::-webkit-scrollbar,.mm_main::-webkit-scrollbar{height:11px;width:11px}
.mm_nav::-webkit-scrollbar-thumb,.mm_main::-webkit-scrollbar-thumb{background:var(--mm-line-2);background-clip:content-box;border:3px solid transparent;border-radius:6px}
.mm_nav::-webkit-scrollbar-track,.mm_main::-webkit-scrollbar-track{background:transparent}
.mm_nav_b{align-items:center;background:none;border:0;border-radius:7px;color:var(--mm-tx-2);cursor:pointer;display:flex;flex:none;font-family:inherit;font-size:var(--mm-fs-12);gap:8px;height:28px;padding:0 8px;text-align:left;transition:background var(--mm-dur-1) var(--mm-ease-out),color var(--mm-dur-1) var(--mm-ease-out);width:100%}
.mm_nav_b:hover{background:var(--mm-panel-2);color:var(--mm-tx)}
.mm_nav_b[aria-current="true"]{background:var(--mm-accent);color:var(--mm-on-accent);font-weight:500}
.mm_nav_b[aria-current="true"] .mm_nav_ico{opacity:1}
.mm_nav_b[aria-current="true"] .mm_nav_n{background:rgba(255,255,255,.22);color:#fff}
.mm_nav_ico{flex:none;height:14px;opacity:.7;transition:transform var(--mm-dur-2) var(--mm-ease-out);width:14px}
.mm_nav_b:hover .mm_nav_ico{transform:translateY(-1px)}
.mm_nav_t{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mm_nav_n{background:var(--mm-warn-weak);border-radius:var(--mm-r-pill);color:var(--mm-warn);flex:none;font-family:var(--mm-mono);font-size:10px;line-height:14px;margin-left:auto;padding:1px 6px}
.mm_side_foot{border-top:1px solid var(--mm-line);color:var(--mm-tx-3);font-size:10px;padding:var(--mm-s2)}
.mm_main{height:100%;min-width:0;overflow:auto;padding:0 var(--mm-s6) var(--mm-s7);position:relative;scroll-behavior:smooth;-webkit-mask-image:linear-gradient(to bottom,transparent 0,#000 14px,#000 calc(100% - 16px),transparent 100%);mask-image:linear-gradient(to bottom,transparent 0,#000 14px,#000 calc(100% - 16px),transparent 100%)}
.mm_main > *{margin-inline:auto;max-width:var(--mm-max-w)}
.mm_head{background:var(--mm-head-bg);display:flex;gap:var(--mm-s5);justify-content:space-between;margin:0 calc(var(--mm-s6) * -1);padding:var(--mm-s5) var(--mm-s6) var(--mm-s3);position:sticky;top:0;z-index:30;-webkit-backdrop-filter:saturate(180%) blur(20px);backdrop-filter:saturate(180%) blur(20px)}
.mm_head::after{background:var(--mm-line);bottom:0;content:"";height:1px;left:0;position:absolute;right:0}
.mm_head_l{max-width:600px}
.mm_h{font-size:var(--mm-fs-20);font-weight:600;letter-spacing:-.02em;margin:0}
.mm_sub{color:var(--mm-tx-2);font-size:var(--mm-fs-12);margin-top:4px}
.mm_head_r{align-items:center;display:flex;flex:none;gap:var(--mm-s3);padding-top:2px}
.mm_dirty{border:1px solid var(--mm-warn-line);border-radius:var(--mm-r-pill);color:var(--mm-warn);font-size:var(--mm-fs-11);padding:4px 9px;white-space:nowrap}
.mm_mirror{background:var(--mm-warn-weak);border:1px solid var(--mm-warn-line);border-radius:var(--mm-r-sm);color:var(--mm-tx-2);font-size:var(--mm-fs-12);line-height:1.6;margin:var(--mm-s3) 0;padding:8px 12px}
.mm_muted{color:var(--mm-tx-3);font-size:var(--mm-fs-12);display:block;margin-top:var(--mm-s2)}
.mm_err{color:var(--mm-danger);font-size:var(--mm-fs-12);line-height:1.5;margin:var(--mm-s2) 0 0}
.mm_group{background:var(--mm-panel);border:1px solid var(--mm-line);border-radius:var(--mm-r-md);margin-top:var(--mm-s4);overflow:hidden;scroll-margin-top:96px}
.mm_group_flash{animation:mm_group_in var(--mm-dur-2) var(--mm-ease-out) both}
.mm_group_head{display:flex;gap:10px;padding:var(--mm-s3) var(--mm-s4) var(--mm-s2)}
.mm_gico{background:var(--mm-panel-2);border-radius:6px;color:var(--mm-tx-2);display:grid;flex:none;height:24px;place-items:center;width:24px}
.mm_gico svg{height:14px;width:14px}
.mm_gt{flex:1;min-width:0}
.mm_gtitle{align-items:center;display:flex;font-size:var(--mm-fs-13);font-weight:600;gap:7px;letter-spacing:-.01em}
.mm_gblurb{color:var(--mm-tx-3);font-size:var(--mm-fs-12);margin-top:1px}
.mm_gcount{background:var(--mm-warn-weak);border-radius:var(--mm-r-pill);color:var(--mm-warn);flex:none;font-family:var(--mm-mono);font-size:10px;padding:1px 6px}
.mm_rows{display:flex;flex-direction:column}
.mm_row{display:grid;gap:var(--mm-s4);grid-template-columns:minmax(0,1fr) auto;padding:10px var(--mm-s4);position:relative;transition:background var(--mm-dur-1) linear}
.mm_row + .mm_row::before{background:var(--mm-line);content:"";height:1px;left:var(--mm-s4);position:absolute;right:var(--mm-s4);top:0;transition:opacity var(--mm-dur-2) var(--mm-ease-out)}
.mm_row:hover{background:var(--mm-row-hover)}
.mm_row:hover + .mm_row::before,.mm_row:hover::before{opacity:.5}
.mm_row_wide{display:flex;flex-direction:column;gap:var(--mm-s3)}
.mm_rowtext{display:flex;flex-direction:column;gap:2px;min-width:0}
.mm_lbl{align-items:center;display:flex;font-size:var(--mm-fs-13);font-weight:500;gap:8px}
.mm_hint{color:var(--mm-tx-3);font-size:var(--mm-fs-12);line-height:1.5}
.mm_ledger_pre{background:var(--mm-panel-2);border:1px solid var(--mm-line);border-radius:7px;color:var(--mm-tx-2);font-family:ui-monospace,monospace;font-size:11px;line-height:1.55;margin:0;max-height:220px;overflow:auto;padding:8px 10px;white-space:pre-wrap;word-break:break-word}
.mm_ledger_btn{margin-left:auto}
.mm_ledger_dash{display:flex;flex-direction:column;gap:var(--mm-s3);padding:0 var(--mm-s4) var(--mm-s4)}
.mm_ledger_meta{align-items:baseline;color:var(--mm-tx-3);display:flex;flex-wrap:wrap;font-size:var(--mm-fs-11);gap:4px 12px;justify-content:space-between}
.mm_ledger_stamp{font-variant-numeric:tabular-nums;white-space:nowrap}
.mm_ledger_kpis{display:grid;gap:var(--mm-s2);grid-template-columns:repeat(3,minmax(0,1fr))}
.mm_ledger_kpi{background:var(--mm-panel-2);border:1px solid var(--mm-line);border-radius:var(--mm-r-sm);display:flex;flex-direction:column;gap:2px;min-width:0;padding:9px 10px}
.mm_ledger_kpi_label{color:var(--mm-tx-3);font-size:var(--mm-fs-11);line-height:1.4}
.mm_ledger_kpi_value{font-size:20px;font-variant-numeric:tabular-nums;font-weight:600;letter-spacing:-.01em;line-height:1.2}
.mm_ledger_kpi_hint{color:var(--mm-tx-3);font-size:10px;line-height:1.4;overflow-wrap:anywhere}
.mm_ledger_split{display:grid;gap:var(--mm-s2);grid-template-columns:repeat(2,minmax(0,1fr))}
.mm_ledger_panel{border:1px solid var(--mm-line);border-radius:var(--mm-r-sm);display:flex;flex-direction:column;gap:var(--mm-s2);min-width:0;padding:10px}
.mm_ledger_panel_head{align-items:baseline;display:flex;gap:8px;justify-content:space-between}
.mm_ledger_panel_title{font-size:var(--mm-fs-12);font-weight:600}
.mm_ledger_panel_meta{color:var(--mm-tx-3);font-size:var(--mm-fs-11);font-variant-numeric:tabular-nums;white-space:nowrap}
.mm_ledger_stack{background:var(--mm-seg-bg);border-radius:var(--mm-r-pill);display:flex;height:8px;overflow:hidden}
.mm_ledger_stack_in{background:var(--mm-accent)}
.mm_ledger_stack_block{background:var(--mm-warn)}
.mm_ledger_stack_ok{background:var(--mm-ok)}
.mm_ledger_stack_err{background:var(--mm-danger)}
.mm_ledger_legend{color:var(--mm-tx-3);display:flex;flex-wrap:wrap;font-size:var(--mm-fs-11);gap:4px 12px}
.mm_ledger_dot{border-radius:50%;display:inline-block;height:6px;margin-right:4px;vertical-align:1px;width:6px}
.mm_ledger_rows{display:flex;flex-direction:column;gap:6px}
.mm_ledger_row{align-items:center;display:grid;gap:2px 8px;grid-template-columns:minmax(0,1fr) auto}
.mm_ledger_row_label{color:var(--mm-tx-2);font-size:var(--mm-fs-11);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mm_ledger_row_num{color:var(--mm-tx-3);font-size:var(--mm-fs-11);font-variant-numeric:tabular-nums;white-space:nowrap}
.mm_ledger_track{background:var(--mm-seg-bg);border-radius:var(--mm-r-pill);grid-column:1/-1;height:5px;overflow:hidden}
.mm_ledger_fill{background:var(--mm-accent);border-radius:var(--mm-r-pill);height:100%;transition:width var(--mm-dur-2) var(--mm-ease-out)}
.mm_ledger_fill_warn{background:var(--mm-warn)}
.mm_ledger_chips{display:flex;flex-wrap:wrap;gap:6px}
.mm_ledger_chip{border:1px solid var(--mm-line);border-radius:var(--mm-r-pill);color:var(--mm-tx-3);font-size:10px;line-height:18px;padding:0 7px;white-space:nowrap}
.mm_ledger_details{border-top:1px solid var(--mm-line);padding-top:var(--mm-s2)}
.mm_ledger_details summary{color:var(--mm-tx-2);cursor:pointer;font-size:var(--mm-fs-12);line-height:1.6}
.mm_ledger_details summary:focus-visible{outline:2px solid var(--mm-accent);outline-offset:2px}
.mm_ledger_details[open] summary{margin-bottom:var(--mm-s2)}
@media (max-width:720px){.mm_ledger_kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.mm_ledger_split{grid-template-columns:1fr}}
@media (prefers-reduced-motion:reduce){.mm_ledger_fill{transition:none}}
.mm_ctrl{align-items:center;display:flex;flex:none;gap:8px;padding-top:1px}
.mm_inp{background:var(--mm-control-bg);border:1px solid var(--mm-line-2);border-radius:7px;color:var(--mm-tx);font-family:inherit;font-size:var(--mm-fs-12);height:26px;padding:0 8px;transition:border-color var(--mm-dur-1) var(--mm-ease-out),box-shadow var(--mm-dur-1) var(--mm-ease-out),background var(--mm-dur-1) var(--mm-ease-out)}
.mm_inp:hover:not([disabled]){border-color:var(--mm-tx-3)}
.mm_inp:focus{background:var(--mm-bg);border-color:var(--mm-accent);box-shadow:0 0 0 3px var(--mm-ring);outline:none}
.mm_inp[disabled]{background:transparent;cursor:not-allowed;opacity:.55}
.mm_inp_num{font-family:var(--mm-mono);font-variant-numeric:tabular-nums;text-align:right;width:86px}
.mm_inp_txt{width:220px}
.mm_inp_time{font-family:var(--mm-mono);width:230px}
.mm_inp_err{border-color:var(--mm-danger);background:var(--mm-danger-weak)}
.mm_inp_err:focus{box-shadow:0 0 0 3px var(--mm-danger-weak)}
.mm_sel{appearance:none;background:var(--mm-control-bg);border:1px solid var(--mm-line-2);border-radius:7px;color:var(--mm-tx);font-family:inherit;font-size:var(--mm-fs-12);height:26px;min-width:132px;padding:0 24px 0 8px;transition:border-color var(--mm-dur-1) var(--mm-ease-out),box-shadow var(--mm-dur-1) var(--mm-ease-out)}
.mm_sel:hover:not([disabled]){border-color:var(--mm-tx-3)}
.mm_sel:focus{border-color:var(--mm-accent);box-shadow:0 0 0 3px var(--mm-ring);outline:none}
.mm_sel[disabled]{cursor:not-allowed;opacity:.55}
.mm_selwrap{display:inline-flex;position:relative}
.mm_selwrap::after{border-bottom:1.5px solid var(--mm-tx-3);border-right:1.5px solid var(--mm-tx-3);content:"";height:5px;pointer-events:none;position:absolute;right:9px;top:9px;transform:rotate(45deg);width:5px}
.mm_switch{cursor:pointer;display:inline-flex;position:relative}
.mm_switch_in{height:1px;margin:0;opacity:0;pointer-events:none;position:absolute;width:1px}
.mm_sw_track{background:var(--mm-panel-3);border:1px solid var(--mm-line-2);border-radius:var(--mm-r-pill);display:block;height:21px;position:relative;transition:background var(--mm-dur-3) var(--mm-ease-io),border-color var(--mm-dur-3) var(--mm-ease-io);width:34px}
.mm_sw_knob{background:var(--mm-knob);border-radius:50%;box-shadow:var(--mm-shadow-1);height:17px;left:2px;position:absolute;top:1px;transition:transform var(--mm-dur-3) var(--mm-spring);width:17px}
.mm_switch_in:checked + .mm_sw_track{background:var(--mm-accent);border-color:var(--mm-accent)}
.mm_switch_in:checked + .mm_sw_track .mm_sw_knob{transform:translateX(13px)}
.mm_switch_in:focus-visible + .mm_sw_track{box-shadow:0 0 0 3px var(--mm-ring)}
.mm_switch_in:disabled + .mm_sw_track{cursor:not-allowed;opacity:.5}
.mm_badge{border-radius:var(--mm-r-pill);flex:none;font-size:10px;font-weight:500;line-height:15px;padding:0 6px;white-space:nowrap}
.mm_badge_chg{background:var(--mm-warn-weak);color:var(--mm-warn)}
.mm_badge_ro{background:var(--mm-panel-2);color:var(--mm-tx-3)}
.mm_reset{background:transparent;border:1px solid var(--mm-line-2);border-radius:var(--mm-r-sm);color:var(--mm-tx-2);cursor:pointer;font-family:inherit;font-size:var(--mm-fs-11);height:22px;padding:0 8px;transition:background var(--mm-dur-1) var(--mm-ease-out),color var(--mm-dur-1) var(--mm-ease-out),transform var(--mm-dur-3) var(--mm-spring)}
.mm_reset:hover{background:var(--mm-panel-2);color:var(--mm-tx)}
.mm_reset:active{transform:scale(.97)}
.mm_hd{display:flex;flex-direction:column;gap:var(--mm-s2);min-width:0}
.mm_hd_opt{cursor:pointer;display:flex;flex-direction:column;gap:3px;padding-left:2px}
.mm_hd_row{align-items:center;display:flex;gap:8px}
.mm_hd_name{color:var(--mm-tx-2);font-size:var(--mm-fs-13)}
.mm_hd_on .mm_hd_name{color:var(--mm-tx);font-weight:500}
.mm_hd_path{color:var(--mm-tx-3);font-family:var(--mm-mono);font-size:var(--mm-fs-11);padding-left:27px;word-break:break-all}
.mm_hd_inp{margin-left:27px;width:320px}
.mm_notes{margin-top:var(--mm-s4)}
.mm_notes_sum{align-items:center;border:1px solid var(--mm-line);border-radius:var(--mm-r-md);color:var(--mm-tx-2);cursor:pointer;display:flex;font-size:var(--mm-fs-12);gap:8px;list-style:none;padding:9px var(--mm-s4);transition:background var(--mm-dur-1) linear}
.mm_notes_sum::-webkit-details-marker{display:none}
.mm_notes_sum:hover{background:var(--mm-row-hover)}
.mm_notes_sum::before{border-bottom:1.5px solid var(--mm-tx-3);border-right:1.5px solid var(--mm-tx-3);content:"";flex:none;height:5px;transform:rotate(-45deg);transition:transform var(--mm-dur-3) var(--mm-spring);width:5px}
.mm_notes[open] .mm_notes_sum::before{transform:rotate(45deg)}
.mm_notes[open] .mm_notes_sum{border-bottom-left-radius:0;border-bottom-right-radius:0}
.mm_notes_body{background:var(--mm-panel-2);border:1px solid var(--mm-line);border-top:0;border-radius:0 0 var(--mm-r-md) var(--mm-r-md);color:var(--mm-tx-2);font-size:var(--mm-fs-12);line-height:1.7;padding:var(--mm-s3) var(--mm-s4)}
.mm_notes_body p{margin:0 0 6px}
.mm_notes_body p:last-child{margin-bottom:0}
.mm_savebar{align-items:center;background:var(--mm-panel);border:1px solid var(--mm-window-line);border-radius:var(--mm-r-pill);bottom:18px;box-shadow:var(--mm-shadow-2);color:var(--mm-tx);display:flex;font-size:var(--mm-fs-12);gap:7px;left:50%;max-width:calc(100% - 40px);opacity:0;padding:7px 13px;pointer-events:none;position:absolute;transform:translate(-50%,10px) scale(.98);transition:opacity var(--mm-dur-2) var(--mm-ease-out),transform var(--mm-dur-3) var(--mm-spring);z-index:120}
.mm_savebar_on{opacity:1;transform:translate(-50%,0) scale(1)}
.mm_dot{background:var(--mm-ok);border-radius:50%;box-shadow:0 0 0 3px var(--mm-ok-weak);flex:none;height:6px;width:6px}
.mm_savebar_warn .mm_dot{background:var(--mm-warn);box-shadow:0 0 0 3px var(--mm-warn-weak)}
.mm_savebar_err .mm_dot{background:var(--mm-danger);box-shadow:0 0 0 3px var(--mm-danger-weak)}
.mm_empty{color:var(--mm-tx-3);font-size:var(--mm-fs-12);padding:var(--mm-s6) var(--mm-s4);text-align:center}
@keyframes mm_group_in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@media (max-width:760px){
  .mm_body{grid-template-columns:1fr;height:auto;min-height:0}
  .mm_side{border-bottom:1px solid var(--mm-line);border-right:0;flex-direction:row;gap:var(--mm-s2);overflow-x:auto;padding:6px var(--mm-s2)}
  .mm_side_head,.mm_side_foot{display:none}
  .mm_nav{flex-direction:row;overflow-x:auto;padding:0;gap:1px}
  .mm_nav_b{flex:none;width:auto}
  .mm_main{height:auto;max-height:none;overflow:visible;padding-bottom:var(--mm-s6);-webkit-mask-image:none;mask-image:none}
  .mm_head{margin-inline:0;padding-inline:0;position:static}
  .mm_hd_inp{width:100%}
}
/* 0.6.75：容器查询（上面那条 @media 只在整窗 <760px 时才生效，DSH 弹窗里视口是 1568px，
   永远轮不到它）。这里按「设置页自己有多宽」折叠——DSH 默认弹窗内容区实测 ~285px。 */
@container mm (max-width:720px){
  .mm_body{grid-template-columns:minmax(0,1fr);height:auto;min-height:0}
  .mm_side{border-bottom:1px solid var(--mm-line);border-right:0;flex-direction:row;gap:var(--mm-s1);overflow-x:auto;padding:6px var(--mm-s2)}
  .mm_side_head,.mm_side_foot,.mm_search{display:none}
  .mm_nav{flex-direction:row;gap:1px;overflow-x:auto;padding:0}
  .mm_nav_b{flex:none;padding:0 7px;width:auto}
  .mm_nav_n{display:none}
  .mm_main{height:auto;max-height:none;overflow:visible;padding:0 var(--mm-s4) var(--mm-s6);-webkit-mask-image:none;mask-image:none}
  .mm_head{margin:0 calc(var(--mm-s4) * -1);padding:var(--mm-s4) var(--mm-s4) var(--mm-s2)}
  .mm_group{scroll-margin-top:64px}
  .mm_main > *{max-width:none}
}
@container mm (max-width:560px){
  .mm_titlebar{gap:6px;padding:0 10px}
  .mm_nav_b{justify-content:center;min-width:28px;padding:0 6px}
  .mm_nav_t{display:none}
  .mm_h{font-size:var(--mm-fs-15)}
  .mm_head{gap:var(--mm-s3);padding:var(--mm-s4) var(--mm-s3) var(--mm-s2);margin:0 calc(var(--mm-s3) * -1)}
  .mm_head_l{max-width:none}
  .mm_group_head{gap:8px;padding:var(--mm-s3) var(--mm-s3) var(--mm-s2)}
  /* 字段行改成两行：标签在上（一行放得下中文），控件在下且铺满。 */
  .mm_row{gap:6px;grid-template-columns:minmax(0,1fr);padding:9px var(--mm-s3)}
  .mm_row + .mm_row::before{left:var(--mm-s3);right:var(--mm-s3)}
  .mm_row_wide{gap:6px}
  .mm_ctrl{gap:6px;justify-content:flex-end;padding-top:0;width:100%}
  .mm_inp_num,.mm_inp_txt,.mm_inp_time{max-width:none;text-align:left;width:100%}
  .mm_selwrap{display:flex;width:100%}
  .mm_sel{min-width:0;width:100%}
  .mm_savebar{max-width:calc(100% - 24px)}
  .mm_notes_body{padding:var(--mm-s3)}
}
@media (prefers-reduced-motion:reduce){
  .meowmm_set_page *,.meowmm_set_page *::before,.meowmm_set_page *::after{animation:none!important;transition:none!important}
  .mm_sw_knob{transition:background var(--mm-dur-3) linear!important}
  .mm_main{-webkit-mask-image:none;mask-image:none}
}

`;var el = React.createElement;
var FIELDS = [
  {
    title: "settings.group.base",
    fields: [
      { key: "enabled", label: "settings.field.enabled.label", type: "bool", hint: "settings.field.enabled.hint" },
      { key: "compatAliases", label: "settings.field.compatAliases.label", type: "bool", hint: "settings.field.compatAliases.hint" },
      { key: "topicPages", label: "settings.field.topicPages.label", type: "select", hint: "settings.field.topicPages.hint", options: [["off", "settings.opt.off"], ["on", "settings.opt.on"]] },
      { key: "expiry", label: "settings.field.expiry.label", type: "bool", hint: "settings.field.expiry.hint" },
      { key: "redactMode", label: "settings.field.redactMode.label", type: "select", hint: "settings.field.redactMode.hint", options: [["off", "settings.opt.off"], ["mark", "settings.opt.mark"], ["mask", "settings.opt.mask"]] }
    ]
  },
  {
    title: "settings.group.inject",
    fields: [
      { key: "hitTopK", label: "settings.field.hitTopK.label", type: "num", hint: "settings.field.hitTopK.hint" },
      { key: "titleMax", label: "settings.field.titleMax.label", type: "num", hint: "settings.field.titleMax.hint" },
      { key: "injectMaxChars", label: "settings.field.injectMaxChars.label", type: "num", hint: "settings.field.injectMaxChars.hint" },
      { key: "injectFloor", label: "settings.field.injectFloor.label", type: "num", hint: "settings.field.injectFloor.hint" },
      { key: "injectQuestionFloor", label: "settings.field.injectQuestionFloor.label", type: "num", hint: "settings.field.injectQuestionFloor.hint" },
      { key: "injectBodyMax", label: "settings.field.injectBodyMax.label", type: "num", hint: "settings.field.injectBodyMax.hint" },
      { key: "injectSessionBudget", label: "settings.field.injectSessionBudget.label", type: "num", hint: "settings.field.injectSessionBudget.hint" },
      { key: "injectRepeatSim", label: "settings.field.injectRepeatSim.label", type: "num", hint: "settings.field.injectRepeatSim.hint" },
      { key: "injectMarginRatio", label: "settings.field.injectMarginRatio.label", type: "num", hint: "settings.field.injectMarginRatio.hint" },
      { key: "injectReinjectTurns", label: "settings.field.injectReinjectTurns.label", type: "num", hint: "settings.field.injectReinjectTurns.hint" },
      { key: "injectTurnMaxChars", label: "settings.field.injectTurnMaxChars.label", type: "num", hint: "settings.field.injectTurnMaxChars.hint" },
      { key: "multiQuery", label: "settings.field.multiQuery.label", type: "select", hint: "settings.field.multiQuery.hint", options: [["conservative", "settings.opt.conservative"], ["off", "settings.opt.off"]] }
    ]
  },
  {
    title: "settings.group.neighbor",
    fields: [
      { key: "neighborInject", label: "settings.field.neighborInject.label", type: "bool", hint: "settings.field.neighborInject.hint" },
      { key: "neighborMax", label: "settings.field.neighborMax.label", type: "num", hint: "settings.field.neighborMax.hint" },
      { key: "neighborChars", label: "settings.field.neighborChars.label", type: "num", hint: "settings.field.neighborChars.hint" },
      { key: "neighborMinScore", label: "settings.field.neighborMinScore.label", type: "num", hint: "settings.field.neighborMinScore.hint" },
      { key: "neighborSuspectTurns", label: "settings.field.neighborSuspectTurns.label", type: "num", hint: "settings.field.neighborSuspectTurns.hint" },
      { key: "neighborSoloEdge", label: "settings.field.neighborSoloEdge.label", type: "num", hint: "settings.field.neighborSoloEdge.hint" }
    ]
  },
  {
    title: "settings.group.rerank",
    fields: [
      { key: "rerank", label: "settings.field.rerank.label", type: "bool", hint: "settings.field.rerank.hint" },
      { key: "rerankWeight", label: "settings.field.rerankWeight.label", type: "num", hint: "settings.field.rerankWeight.hint", min: 0, max: 4, step: 0.05 },
      { key: "rerankPool", label: "settings.field.rerankPool.label", type: "num", hint: "settings.field.rerankPool.hint", min: 0, max: 100, step: 1 },
      { key: "rerankCjkWeight", label: "settings.field.rerankCjkWeight.label", type: "str", hint: "settings.field.rerankCjkWeight.hint" },
      { key: "rerankCjkPool", label: "settings.field.rerankCjkPool.label", type: "num", hint: "settings.field.rerankCjkPool.hint", min: 0, max: 100, step: 1 },
      { key: "rerankCjkModelDir", label: "settings.field.rerankCjkModelDir.label", type: "str", hint: "settings.field.rerankCjkModelDir.hint" }
    ]
  },
  {
    title: "settings.group.reflect",
    fields: [
      { key: "reflect", label: "settings.field.reflect.label", type: "bool", hint: "settings.field.reflect.hint" },
      { key: "reflectTurns", label: "settings.field.reflectTurns.label", type: "num", hint: "settings.field.reflectTurns.hint" },
      { key: "consolidate", label: "settings.field.consolidate.label", type: "select", hint: "settings.field.consolidate.hint", options: [["suggest", "settings.opt.suggest"], ["auto", "settings.opt.auto"], ["off", "settings.opt.off"]] },
      { key: "autoSupersede", label: "settings.field.autoSupersede.label", type: "select", hint: "settings.field.autoSupersede.hint", options: [["suggest", "settings.opt.suggest"], ["auto", "settings.opt.auto"], ["off", "settings.opt.off"]] }
    ]
  },
  {
    title: "settings.group.delegate",
    fields: [
      { key: "model", sub: "delegate", label: "settings.field.delegateModel.label", type: "str", hint: "settings.field.delegateModel.hint", placeholder: "settings.field.delegateModel.placeholder" },
      { key: "effort", sub: "delegate", label: "settings.field.delegateEffort.label", type: "str", hint: "settings.field.delegateEffort.hint", placeholder: "settings.field.delegateEffort.placeholder" }
    ]
  },
  {
    title: "settings.group.dream",
    fields: [
      { key: "enabled", sub: "dream", label: "settings.field.dreamEnabled.label", type: "bool" },
      { key: "idleMinutes", sub: "dream", label: "settings.field.dream.idleMinutes.label", type: "num", hint: "settings.field.dream.idleMinutes.hint" },
      { key: "suppressWindows", sub: "dream", label: "settings.field.dream.suppressWindows.label", type: "str", hint: "settings.field.dream.suppressWindows.hint", placeholder: "09:00-12:00, 14:00-18:00" },
      { key: "suppressLeadMinutes", sub: "dream", label: "settings.field.dream.suppressLeadMinutes.label", type: "num" },
      { key: "checkMinutes", sub: "dream", label: "settings.field.dream.checkMinutes.label", type: "num" },
      { key: "timeZone", sub: "dream", label: "settings.field.dream.timeZone.label", type: "str", hint: "settings.field.dream.timeZone.hint" },
      { key: "rulesReviewDays", sub: "dream", label: "settings.field.dream.rulesReviewDays.label", type: "num", hint: "settings.field.dream.rulesReviewDays.hint" }
    ]
  },
  {
    title: "settings.group.reply",
    fields: [
      { key: "projectMaxChars", label: "settings.field.projectMaxChars.label", type: "num", hint: "settings.field.projectMaxChars.hint" },
      { key: "guideMaxChars", label: "settings.field.guideMaxChars.label", type: "num", hint: "settings.field.guideMaxChars.hint", min: 0, step: 100 }
    ]
  },
  {
    title: "settings.group.ambient",
    fields: [
      { key: "ambient", label: "settings.field.ambient.label", type: "bool", hint: "settings.field.ambient.hint" },
      { key: "ambientMaxChars", label: "settings.field.ambientMaxChars.label", type: "num", hint: "settings.field.ambientMaxChars.hint", min: 0, max: 4000, step: 20 }
    ]
  },
  {
    title: "settings.group.language",
    fields: [
      { key: "promptLang", label: "settings.field.promptLang.label", type: "str", hint: "settings.field.promptLang.hint", placeholder: "settings.field.promptLang.placeholder" }
    ]
  },
  {
    title: "settings.group.storage",
    fields: [
      { key: "projectDir", label: "settings.field.projectDir.label", type: "str", hint: "settings.field.projectDir.hint", placeholder: ".dsh-meow" },
      { key: "homeDir", label: "settings.field.homeDir.label", type: "homeDir", hint: "settings.field.homeDir.hint", placeholder: "~/.dsh/macro-memory" },
      { key: "autoMigrate", label: "settings.field.autoMigrate.label", type: "bool", hint: "settings.field.autoMigrate.hint" }
    ]
  }
];
function placeholderOf(spec) {
  if (spec.placeholder === void 0) return void 0;
  return UI_KEYS.includes(spec.placeholder) ? t(spec.placeholder) : spec.placeholder;
}
function parseSuppressWindows(text) {
  const trimmed = text.trim();
  if (trimmed === "") return { value: [] };
  const out = [];
  for (const part of trimmed.split(/[,，]/)) {
    const seg = part.trim();
    if (!seg) continue;
    const m = /^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/.exec(seg);
    if (!m) return { error: t("settings.suppress.format", { value: seg }) };
    out.push({ start: m[1], end: m[2] });
  }
  if (out.length === 0) return { error: t("settings.suppress.atLeastOne") };
  return { value: out };
}
function serializeSuppressWindows(w) {
  return (w ?? []).map((x) => `${x.start}-${x.end}`).join(", ");
}
function fieldValue(value, spec) {
  if (spec.sub === void 0) return value?.[spec.key];
  const parent = value?.[spec.sub];
  return parent?.[spec.key];
}
function inUserLayer(user, spec) {
  if (user === void 0) return false;
  if (spec.sub === void 0) return spec.key in user;
  const parent = user[spec.sub];
  return parent !== void 0 && spec.key in parent;
}
function draftKey(spec) {
  return spec.sub === void 0 ? spec.key : `${spec.sub}.${spec.key}`;
}
function jsonEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((entry, i) => jsonEqual(entry, b[i]));
  }
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => k in b && jsonEqual(a[k], b[k]));
}
function useUiLocale() {
  const subscribe = React.useCallback((cb) => onUiLocaleChange(() => cb()), []);
  return React.useSyncExternalStore(subscribe, getUiLocale, getUiLocale);
}
var MM_ICONS = {
  "settings.group.base": '<path d="M2.5 8 8 2.5 13.5 8 8 13.5Z"/><circle cx="8" cy="8" r="1.6" fill="currentColor" stroke="none"/>',
  "settings.group.inject": '<path d="M8 1.8 9.5 6.1 13.8 7.6 9.5 9.1 8 13.4 6.5 9.1 2.2 7.6 6.5 6.1Z"/>',
  "settings.group.neighbor": '<circle cx="8" cy="8" r="2"/><circle cx="3.2" cy="3.8" r="1.2"/><circle cx="12.8" cy="3.8" r="1.2"/><circle cx="8" cy="13.2" r="1.2"/><path d="M4.2 4.6 6.2 6.4M11.8 4.6 9.8 6.4M8 10v1.9"/>',
  "settings.group.rerank": '<path d="M3 4.4h6.4M3 8h9.4M3 11.6h5.2"/><path d="M11 2.6l2.2 1.8L11 6.2"/>',
  "settings.group.reflect": '<path d="M8 2.2a5.8 5.8 0 1 1-5.6 7.3"/><path d="M2.2 3.2v3.4h3.4"/>',
  "settings.group.delegate": '<circle cx="8" cy="3.6" r="1.8"/><circle cx="3.4" cy="12" r="1.8"/><circle cx="12.6" cy="12" r="1.8"/><path d="M8 5.4v2.2M8 7.6 4.5 10.4M8 7.6l3.5 2.8"/>',
  "settings.group.dream": '<path d="M12.6 9.4a5.2 5.2 0 0 1-6-6 5.6 5.6 0 1 0 6 6Z"/>',
  "settings.group.reply": '<path d="M13 7.8c0 2.6-2.2 4.6-5 4.6-.7 0-1.4-.1-2-.4L3 13.4l1-2.6A4.4 4.4 0 0 1 3 7.8C3 5.2 5.2 3.2 8 3.2s5 2 5 4.6Z"/>',
  "settings.group.ambient": '<path d="M2.4 8h2.2l1.5-4.2L8.6 12l1.4-4h3.6"/>',
  "settings.group.language": '<circle cx="8" cy="8" r="6"/><path d="M2.4 8h11.2M8 2.1c1.8 1.7 2.7 3.7 2.7 5.9S9.8 12.2 8 13.9M8 2.1C6.2 3.8 5.3 5.8 5.3 8s.9 4.2 2.7 5.9"/>',
  "settings.group.storage": '<path d="M2.6 5.2c0-1 2.4-1.8 5.4-1.8s5.4.8 5.4 1.8v5.6c0 1-2.4 1.8-5.4 1.8s-5.4-.8-5.4-1.8Z"/><path d="M2.6 5.2c0 1 2.4 1.8 5.4 1.8s5.4-.8 5.4-1.8"/>',
  "settings.group.runtime": '<path d="M3 12.6V8.4M6.4 12.6V4.2M9.8 12.6V6.8M13.2 12.6V2.8"/>',
};
function mmIco(title) {
  const path = MM_ICONS[title] ?? MM_ICONS["settings.group.base"];
  return el(
    "svg",
    {
      viewBox: "0 0 16 16",
      width: "14",
      height: "14",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: "1.3",
      strokeLinecap: "round",
      strokeLinejoin: "round",
      "aria-hidden": "true",
      dangerouslySetInnerHTML: { __html: path },
    },
  );
}
function MemorySettingsSection(props) {
  const scope = props.scope;
  useUiLocale();
  const subscribe = React.useCallback((cb) => scope.subscribe(cb), [scope]);
  const getSnapshot = React.useCallback(() => scope.getSnapshot(), [scope]);
  const snap = React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const [savedAt, setSavedAt] = React.useState(0);
  const [query, setQuery] = React.useState("");
  const [activeNav, setActiveNav] = React.useState("");
  const [flashNav, setFlashNav] = React.useState("");
  const mainRef = React.useRef(null);
  const [error, setError] = React.useState(null);
  const [suppressText, setSuppressText] = React.useState(null);
  const [drafts, setDrafts] = React.useState({});
  const [ledger, setLedger] = React.useState({ status: "loading", data: null, error: null });
  const loadLedger = React.useCallback(async () => {
    setLedger((prev) => ({ ...prev, status: "loading", error: null }));
    try {
      const resp = await fetch("/meow-memory/ledger?limit=6", { credentials: "same-origin" });
      const data = await resp.json().catch(() => null);
      if (!resp.ok || data?.ok !== true) {
        throw new Error(data?.error ?? `HTTP ${resp.status}`);
      }
      setLedger({ status: "ready", data, error: null });
    } catch (e) {
      setLedger({
        status: "error",
        data: null,
        error: e instanceof Error ? e.message : String(e)
      });
    }
  }, []);
  React.useEffect(() => {
    void loadLedger();
  }, [loadLedger]);
  const flashSaved = () => {
    setSavedAt(Date.now());
    window.setTimeout(() => setSavedAt((t2) => t2 === 0 ? 0 : t2), 4e3);
  };
  const clearDraft = (spec) => {
    const key = draftKey(spec);
    setDrafts((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };
  const apply2 = async (spec, newValue) => {
    setError(null);
    if (snap.mode === "memory") {
      setError(t("settings.mirrorReadonly"));
      return false;
    }
    let setOk;
    try {
      if (spec.sub === void 0) {
        setOk = await scope.set(spec.key, newValue);
      } else {
        const user = scope.getSnapshot().user;
        const parent = { ...user?.[spec.sub] ?? {} };
        parent[spec.key] = newValue;
        setOk = await scope.set(spec.sub, parent);
      }
    } catch (e) {
      setError(t("settings.saveFailed", { error: e instanceof Error ? e.message : String(e) }));
      return false;
    }
    console.info("[meow-memory] settings write", spec.key, {
      mode: snap.mode,
      setReturned: setOk,
      userNow: scope.getSnapshot().user?.[spec.sub === void 0 ? spec.key : `${String(spec.sub)}.${String(spec.key)}`]
    });
    const landed = () => {
      const v = scope.getSnapshot().user;
      const cur = spec.sub === void 0 ? v?.[spec.key] : v?.[spec.sub]?.[spec.key];
      return jsonEqual(cur, newValue);
    };
    if (landed()) {
      flashSaved();
      return true;
    }
    await new Promise((resolve) => window.setTimeout(resolve, 300));
    if (landed()) {
      flashSaved();
      return true;
    }
    clearDraft(spec);
    setError(t("settings.saveNotApplied"));
    if (spec.sub === void 0) void probeMutationRejection(spec.key, newValue);
    return false;
  };
  const reset = async (spec) => {
    setError(null);
    const def = factoryDefaultOf(spec);
    try {
      if (def === void 0) {
        if (spec.sub === void 0) {
          await scope.unset(spec.key);
        } else {
          const user = scope.getSnapshot().user;
          const parent = { ...user?.[spec.sub] ?? {} };
          delete parent[spec.key];
          if (Object.keys(parent).length === 0) await scope.unset(spec.sub);
          else await scope.set(spec.sub, parent);
        }
      } else {
        const value = JSON.parse(JSON.stringify(def));
        if (spec.sub === void 0) {
          await scope.set(spec.key, value);
        } else {
          const user = scope.getSnapshot().user;
          const parent = { ...user?.[spec.sub] ?? {} };
          parent[spec.key] = value;
          await scope.set(spec.sub, parent);
        }
      }
      const landed = () => {
        const user = scope.getSnapshot().user;
        if (def === void 0) {
          const cur = spec.sub === void 0 ? user?.[spec.key] : user?.[spec.sub]?.[spec.key];
          return cur === void 0;
        }
        return jsonEqual(fieldValue(user, spec), def);
      };
      if (!landed()) await new Promise((resolve) => window.setTimeout(resolve, 300));
      if (landed()) {
        flashSaved();
      } else {
        setError(t("settings.resetNotApplied"));
      }
    } catch (e) {
      setError(t("settings.resetFailed", { error: e instanceof Error ? e.message : String(e) }));
    }
  };
  if (snap.status === "loading") {
    return el("div", { className: "meowmm_set_page" }, el("span", { className: "mm_muted" }, t("settings.loading")));
  }
  if (snap.status === "unavailable") {
    return el("div", { className: "meowmm_set_page" }, el("span", { className: "mm_muted" }, t("settings.unavailable")));
  }
  const isChanged = (spec) => {
    if (snap.value === void 0) return false;
    const raw0 = fieldValue(snap.value, spec);
    const def0 = factoryDefaultOf(spec);
    return def0 === void 0 ? inUserLayer(snap.user, spec) : !jsonEqual(raw0, def0);
  };
  const renderField = (spec) => {
    const raw = fieldValue(snap.value, spec);
    const def = factoryDefaultOf(spec);
    const overridden = isChanged(spec);
    const isSuppress = spec.sub === "dream" && spec.key === "suppressWindows";
    const editingSuppress = isSuppress && suppressText !== null;
    const mirrorText = typeof raw === "string" ? raw : spec.type === "num" && typeof raw === "number" ? String(raw) : "";
    const draft = drafts[draftKey(spec)];
    let control = null;
    if (spec.type === "homeDir") {
      const presets = snap.base?.homeDirPresets;
      const saved = typeof raw === "string" && raw !== "" ? raw : "default";
      const isCustomSaved = saved !== "default" && saved !== "dsh-storage" && saved !== "plugin-root";
      const draftText = typeof draft === "string" ? draft : void 0;
      const radio = (value, labelKey, realPath) => el(
        "label",
        { key: value, className: "mm_hd_opt" + (!isCustomSaved && saved === value ? " mm_hd_on" : "") },
        el(
          "span",
          { className: "mm_hd_row" },
          el("input", {
            type: "radio",
            name: draftKey(spec),
            checked: !isCustomSaved && saved === value,
            disabled: !snap.writable,
            onChange: () => {
              void apply2(spec, value);
            }
          }),
          el("span", { className: "mm_hd_name" }, t(labelKey))
        ),
        realPath !== void 0 ? el("span", { className: "mm_hd_path" }, realPath) : null
      );
      control = el(
        "div",
        { className: "mm_hd" },
        radio("default", "settings.field.homeDir.preset.default", presets?.default),
        radio("dsh-storage", "settings.field.homeDir.preset.dshStorage", presets?.["dsh-storage"]),
        radio("plugin-root", "settings.field.homeDir.preset.pluginRoot", presets?.["plugin-root"]),
        el(
          "div",
          { key: "custom", className: "mm_hd_opt" + (isCustomSaved ? " mm_hd_on" : "") },
          el(
            "span",
            { className: "mm_hd_row" },
            el("input", {
              type: "radio",
              name: draftKey(spec),
              checked: isCustomSaved,
              disabled: !snap.writable,
              onChange: () => {
              }
            }),
            el("span", { className: "mm_hd_name" }, t("settings.field.homeDir.preset.custom"))
          ),
          el("input", {
            key: "custom-path",
            className: "mm_inp mm_hd_inp",
            type: "text",
            value: draftText !== void 0 ? draftText : isCustomSaved ? saved : "",
            placeholder: placeholderOf(spec),
            disabled: !snap.writable,
            onClick: (e) => e.stopPropagation(),
            onChange: (e) => setDrafts((prev) => ({ ...prev, [draftKey(spec)]: e.target.value })),
            onBlur: (e) => {
              const next = e.target.value.trim();
              if (next === saved || next === "") {
                clearDraft(spec);
                return;
              }
              void apply2(spec, next);
            }
          })
        )
      );
    } else if (spec.type === "bool") {
      const checked = typeof draft === "boolean" ? draft : raw === true;
      control = el(
        "label",
        { className: "mm_switch" },
        el("input", {
          className: "mm_switch_in",
          type: "checkbox",
          role: "switch",
          checked,
          disabled: !snap.writable,
          onChange: (e) => {
            const next = e.target.checked;
            void apply2(spec, next);
          }
        }),
        el("span", { className: "mm_sw_track" }, el("span", { className: "mm_sw_knob" }))
      );
    } else if (spec.type === "select") {
      const current = typeof raw === "string" ? raw : "";
      control = el(
        "span",
        { className: "mm_selwrap" },
        el(
          "select",
          {
            className: "mm_sel",
            value: current,
            disabled: !snap.writable,
            onChange: (e) => {
              void apply2(spec, e.target.value);
            }
          },
          (spec.options ?? []).map((opt) => el("option", { key: opt[0], value: opt[0] }, t(opt[1])))
        )
      );
    } else if (spec.type === "num") {
      const text = typeof draft === "string" ? draft : mirrorText;
      control = el("input", {
        className: "mm_inp mm_inp_num",
        type: "number",
        value: text,
        min: spec.min,
        max: spec.max,
        step: spec.step,
        disabled: !snap.writable,
        onChange: (e) => setDrafts((prev) => ({ ...prev, [draftKey(spec)]: e.target.value })),
        onBlur: (e) => {
          const v = e.target.value;
          const num = Number(v);
          if (v.trim() === "" || !Number.isFinite(num) || num === raw) {
            clearDraft(spec);
            return;
          }
          void apply2(spec, num);
        }
      });
    } else if (isSuppress) {
      const text = editingSuppress ? suppressText : serializeSuppressWindows(raw);
      const parsed = parseSuppressWindows(text);
      control = el("input", {
        className: "mm_inp mm_inp_time" + (editingSuppress && parsed.error ? " mm_inp_err" : ""),
        value: text,
        disabled: !snap.writable,
        placeholder: "09:00-12:00, 14:00-18:00",
        onChange: (e) => setSuppressText(e.target.value),
        onBlur: () => {
          if (!editingSuppress) return;
          const res = parseSuppressWindows(suppressText);
          setSuppressText(null);
          if (res.error !== void 0 || res.value === void 0) return;
          void apply2(spec, res.value);
        }
      });
    } else {
      const text = typeof draft === "string" ? draft : mirrorText;
      control = el("input", {
        className: "mm_inp mm_inp_txt",
        type: "text",
        value: text,
        placeholder: placeholderOf(spec),
        disabled: !snap.writable,
        onChange: (e) => setDrafts((prev) => ({ ...prev, [draftKey(spec)]: e.target.value })),
        onBlur: (e) => {
          const next = e.target.value;
          if (next === mirrorText) {
            clearDraft(spec);
            return;
          }
          void apply2(spec, next);
        }
      });
    }
    const badge = el("span", { className: "mm_badge " + (overridden ? "mm_badge_chg" : "mm_badge_ro") }, t(overridden ? "settings.badge.override" : "settings.badge.default"));
    const resetBtn = overridden && snap.writable ? el("button", {
      className: "mm_reset",
      type: "button",
      onClick: () => {
        clearDraft(spec);
        setSuppressText(null);
        void reset(spec);
      }
    }, t("settings.reset")) : null;
    const hint = spec.hint !== void 0 ? el("span", { className: "mm_hint" }, t(spec.hint)) : null;
    if (spec.type === "homeDir") {
      return el(
        "div",
        { key: draftKey(spec), className: "mm_row mm_row_wide" },
        el(
          "div",
          { className: "mm_rowtext" },
          el("span", { className: "mm_lbl" }, t(spec.label), badge, resetBtn),
          hint
        ),
        control
      );
    }
    return el(
      "div",
      { key: draftKey(spec), className: "mm_row" },
      el(
        "div",
        { className: "mm_rowtext" },
        el("span", { className: "mm_lbl" }, t(spec.label)),
        hint,
        editingSuppress && parseSuppressWindows(suppressText).error !== void 0 ? el("span", { className: "mm_err" }, parseSuppressWindows(suppressText).error) : null
      ),
      el("div", { className: "mm_ctrl" }, control, badge, resetBtn)
    );
  };
  const q = query.trim().toLowerCase();
  const has = (s) => q === "" || String(s).toLowerCase().includes(q);
  const blurbOf = (title) => {
    const key = title + ".blurb";
    const text = t(key);
    return text === key ? null : text;
  };
  const groups = FIELDS.map((group) => {
    const title = t(group.title);
    const titleHit = has(title);
    const shown = group.fields.filter((spec) => titleHit || has(t(spec.label)) || has(spec.hint === void 0 ? "" : t(spec.hint)));
    return { group, title, shown, changed: group.fields.filter(isChanged).length };
  });
  const visible = groups.filter((row) => row.shown.length > 0);
  const totalChanged = groups.reduce((n, row) => n + row.changed, 0);
  const runtimeRows = [
    { key: "settings.runtime.ns", value: SETTINGS_NS },
    { key: "settings.runtime.mode", value: snap.mode === void 0 ? "\u2014" : String(snap.mode) },
    { key: "settings.runtime.writable", value: String(snap.writable) },
    { key: "settings.runtime.status", value: snap.status === void 0 ? "\u2014" : String(snap.status) }
  ];
  const runtimeHit = has(t("settings.group.runtime"));
  const navItems = visible.map((row) => ({ id: row.group.title, title: row.title, changed: row.changed }));
  const activeId = activeNav !== "" && navItems.some((it) => it.id === activeNav) ? activeNav : (navItems[0]?.id ?? "");
  const goto = (id) => {
    setActiveNav(id);
    setFlashNav(id);
    const box = mainRef.current;
    if (box !== null) {
      const node = box.querySelector('[data-mm="' + id + '"]');
      if (node !== null) node.scrollIntoView({ block: "start" });
    }
    window.setTimeout(() => setFlashNav((cur) => cur === id ? "" : cur), 260);
  };
  const saveState = error !== null ? "mm_savebar_on mm_savebar_err" : savedAt > 0 ? "mm_savebar_on" : totalChanged > 0 ? "mm_savebar_on mm_savebar_warn" : "";
  const saveText = error !== null ? error : savedAt > 0 ? t("settings.saved") : totalChanged > 0 ? t("settings.dirty", { n: totalChanged }) : t("settings.livehint");
  const ledgerActive = ledger.status === "ready" ? ledger.data?.inject?.active ?? null : null;
  const ledgerCost = ledger.status === "ready" ? ledger.data?.cost ?? null : null;
  const ledgerToken = ledger.status === "ready" ? ledger.data?.token ?? null : null;
  const ledgerGenerated = ledger.status === "ready" ? ledger.data?.generatedAt ?? null : null;
  const ledgerInject = ledgerActive?.stats ?? null;
  const ledgerCostStats = ledgerCost?.stats ?? null;
  const ledgerRounds = Number(ledgerInject?.rounds ?? ledgerActive?.rounds ?? 0);
  const ledgerInjected = Number(ledgerInject?.injected ?? NaN);
  const ledgerBlocked = Number(ledgerInject?.blocked ?? NaN);
  const ledgerCalls = Number(ledgerCostStats?.calls ?? ledgerCost?.totals?.calls ?? 0);
  const ledgerFailed = Number(ledgerCostStats?.failed ?? ledgerCost?.totals?.failed ?? NaN);
  const ledgerNum = (value) => typeof value === "number" && Number.isFinite(value) ? value.toLocaleString() : "\u2014";
  const ledgerPct = (value) => typeof value === "number" && Number.isFinite(value) ? ledgerNum(value) + "%" : "\u2014";
  const ledgerWhen = typeof ledgerGenerated === "number" && ledgerGenerated > 0
    ? new Date(ledgerGenerated).toLocaleString(undefined, { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })
    : "";
  const ledgerReason = (reason) => {
    const key = "settings.ledger.reason." + String(reason ?? "");
    const text = t(key);
    return text === key ? String(reason ?? "") : text;
  };
  const ledgerReasons = Array.isArray(ledgerInject?.byReason)
    ? ledgerInject.byReason.filter((row) => Number(row?.count) > 0).slice(0, 6)
    : [];
  const ledgerReasonMax = Math.max(1, ...ledgerReasons.map((row) => Number(row.count) || 0));
  const ledgerTools = Array.isArray(ledgerCostStats?.byTool)
    ? [...ledgerCostStats.byTool].filter((row) => Number(row?.chars) > 0).sort((a, b) => Number(b.chars) - Number(a.chars)).slice(0, 6)
    : [];
  const ledgerToolMax = Math.max(1, ...ledgerTools.map((row) => Number(row.chars) || 0));
  const ledgerInjectTotal = Number.isFinite(ledgerInjected) && Number.isFinite(ledgerBlocked) ? ledgerInjected + ledgerBlocked : 0;
  const ledgerInjectShare = ledgerInjectTotal > 0 ? Math.round((ledgerInjected / ledgerInjectTotal) * 100) : 0;
  const ledgerOk = Number.isFinite(ledgerFailed) ? ledgerCalls - ledgerFailed : NaN;
  const ledgerCostShare = ledgerCalls > 0 && Number.isFinite(ledgerFailed) ? Math.round((ledgerOk / ledgerCalls) * 100) : 0;
  const ledgerChips = [];
  if (ledgerInject?.neighbor && Number(ledgerInject.neighbor.rounds) > 0) {
    ledgerChips.push(t("settings.ledger.neighbor", { a: ledgerNum(ledgerInject.neighbor.injectedRounds), b: ledgerNum(ledgerInject.neighbor.rounds) }));
    ledgerChips.push(t("settings.ledger.charsUnit", { n: ledgerNum(ledgerInject.neighbor.chars) }));
    if (Number(ledgerInject.neighbor.withheld) > 0) ledgerChips.push(t("settings.ledger.blocked") + " " + ledgerNum(ledgerInject.neighbor.withheld));
  }
  if (Number(ledgerInject?.sessions) > 1) ledgerChips.push(t("settings.ledger.sessions", { n: ledgerNum(ledgerInject.sessions) }));
  if (Number(ledgerInject?.bodyCut) > 0) ledgerChips.push(t("settings.ledger.bodyCut", { n: ledgerNum(ledgerInject.bodyCut) }));
  const ledgerKpi = (key, label, value, hint) => el(
    "div",
    { key, className: "mm_ledger_kpi" },
    el("span", { className: "mm_ledger_kpi_label" }, label),
    el("span", { className: "mm_ledger_kpi_value" }, value),
    el("span", { className: "mm_ledger_kpi_hint" }, hint)
  );
  const ledgerCard = el(
    "section",
    { className: "mm_group", "aria-label": t("settings.ledger.title") },
    el(
      "div",
      { className: "mm_group_head" },
      el("span", { className: "mm_gico" }, mmIco("settings.group.runtime")),
      el(
        "div",
        { className: "mm_gt" },
        el("div", { className: "mm_gtitle" }, t("settings.ledger.title")),
        el("div", { className: "mm_gblurb" }, t("settings.ledger.blurb"))
      ),
      el(
        "button",
        {
          className: "mm_reset mm_ledger_btn",
          type: "button",
          disabled: ledger.status === "loading",
          onClick: () => {
            void loadLedger();
          }
        },
        ledger.status === "loading" ? t("settings.ledger.loading") : t("settings.ledger.refresh")
      )
    ),
    el(
      "div",
      { className: "mm_rows" },
      ledger.status === "loading"
        ? el("div", { className: "mm_row" }, el("span", { className: "mm_hint" }, t("settings.ledger.loading")))
        : null,
      ledger.status === "error"
        ? el(
            "div",
            { className: "mm_row mm_row_wide" },
            el("div", { className: "mm_rowtext" }, el("span", { className: "mm_err" }, t("settings.ledger.error", { error: ledger.error ?? "" })))
          )
        : null,
      ledger.status === "ready"
        ? el(
            "div",
            { className: "mm_ledger_dash" },
            el(
              "div",
              { className: "mm_ledger_meta" },
              el("span", null, ledgerActive?.workspace ? t("settings.ledger.inject") + " · " + ledgerActive.workspace : t("settings.ledger.empty")),
              ledgerWhen !== "" ? el("span", { className: "mm_ledger_stamp" }, ledgerWhen) : null
            ),
            Number(ledgerToken?.chars) > 0
              ? el(
                  "span",
                  { className: "mm_hint" },
                  t("settings.ledger.estimate", {
                    low: Number(ledgerToken?.low ?? 0).toLocaleString(),
                    high: Number(ledgerToken?.high ?? 0).toLocaleString(),
                    chars: Number(ledgerToken?.chars ?? 0).toLocaleString()
                  })
                )
              : null,
            el(
              "div",
              { className: "mm_ledger_kpis" },
              ledgerKpi("rounds", t("settings.ledger.rounds"), ledgerNum(ledgerRounds), t("settings.ledger.roundsHint", { n: ledgerNum(ledgerInjected) })),
              ledgerKpi("hit", t("settings.ledger.hitRate"), ledgerPct(ledgerInject?.hitRate), t("settings.ledger.hitHint", { hit: ledgerNum(ledgerInjected), blocked: ledgerNum(ledgerBlocked) })),
              ledgerKpi("chars", t("settings.ledger.chars"), ledgerNum(ledgerInject?.chars), t("settings.ledger.charsHint", { n: ledgerNum(ledgerInject?.avgChars) })),
              ledgerKpi("calls", t("settings.ledger.calls"), ledgerNum(ledgerCalls), t("settings.ledger.callsHint", { n: ledgerNum(ledgerFailed) })),
              ledgerKpi("ok", t("settings.ledger.success"), ledgerPct(ledgerCostStats?.successRate), t("settings.ledger.okHint", { n: ledgerNum(ledgerCostStats?.avgMs) })),
              ledgerKpi("flow", t("settings.ledger.flow"), ledgerNum(ledgerCostStats?.chars), t("settings.ledger.flowHint", { n: ledgerNum(ledgerCostStats?.avgChars) }))
            ),
            el(
              "div",
              { className: "mm_ledger_split" },
              el(
                "div",
                { className: "mm_ledger_panel" },
                el(
                  "div",
                  { className: "mm_ledger_panel_head" },
                  el("span", { className: "mm_ledger_panel_title" }, t("settings.ledger.injectMix")),
                  el("span", { className: "mm_ledger_panel_meta" }, t("settings.ledger.turns", { n: ledgerNum(ledgerRounds) }))
                ),
                ledgerInjectTotal > 0 ? el(
                  "div",
                  { className: "mm_ledger_stack", role: "img", "aria-label": t("settings.ledger.hitHint", { hit: ledgerNum(ledgerInjected), blocked: ledgerNum(ledgerBlocked) }) },
                  ledgerInjected > 0 ? el("span", { className: "mm_ledger_stack_in", style: { width: ledgerInjectShare + "%" } }) : null,
                  ledgerBlocked > 0 ? el("span", { className: "mm_ledger_stack_block", style: { width: (100 - ledgerInjectShare) + "%" } }) : null
                ) : null,
                el(
                  "div",
                  { className: "mm_ledger_legend" },
                  el("span", null, el("span", { className: "mm_ledger_dot", style: { background: "var(--mm-accent)" } }), t("settings.ledger.inject") + " " + ledgerNum(ledgerInjected)),
                  el("span", null, el("span", { className: "mm_ledger_dot", style: { background: "var(--mm-warn)" } }), t("settings.ledger.blocked") + " " + ledgerNum(ledgerBlocked))
                ),
                ledgerReasons.length > 0
                  ? el(
                      "div",
                      { className: "mm_ledger_rows" },
                      ...ledgerReasons.map((row) => el(
                        "div",
                        { key: row.reason, className: "mm_ledger_row" },
                        el("span", { className: "mm_ledger_row_label", title: ledgerReason(row.reason) }, ledgerReason(row.reason)),
                        el("span", { className: "mm_ledger_row_num" }, t("settings.ledger.turns", { n: ledgerNum(row.count) })),
                        el(
                          "span",
                          { className: "mm_ledger_track" },
                          el("span", { className: "mm_ledger_fill mm_ledger_fill_warn", style: { width: Math.max(4, Math.round((Number(row.count) / ledgerReasonMax) * 100)) + "%" } })
                        )
                      ))
                    )
                  : el("span", { className: "mm_hint" }, t("settings.ledger.noBlocked")),
                ledgerChips.length > 0
                  ? el("div", { className: "mm_ledger_chips" }, ...ledgerChips.slice(0, 5).map((chip) => el("span", { key: chip, className: "mm_ledger_chip" }, chip)))
                  : null
              ),
              el(
                "div",
                { className: "mm_ledger_panel" },
                el(
                  "div",
                  { className: "mm_ledger_panel_head" },
                  el("span", { className: "mm_ledger_panel_title" }, t("settings.ledger.costMix")),
                  el("span", { className: "mm_ledger_panel_meta" }, t("settings.ledger.times", { n: ledgerNum(ledgerCalls) }))
                ),
                ledgerCalls > 0 ? el(
                  "div",
                  { className: "mm_ledger_stack", role: "img", "aria-label": t("settings.ledger.okHint", { n: ledgerNum(ledgerOk) }) + " / " + t("settings.ledger.callsHint", { n: ledgerNum(ledgerFailed) }) },
                  ledgerOk > 0 ? el("span", { className: "mm_ledger_stack_ok", style: { width: ledgerCostShare + "%" } }) : null,
                  ledgerFailed > 0 ? el("span", { className: "mm_ledger_stack_err", style: { width: (100 - ledgerCostShare) + "%" } }) : null
                ) : null,
                el(
                  "div",
                  { className: "mm_ledger_legend" },
                  el("span", null, el("span", { className: "mm_ledger_dot", style: { background: "var(--mm-ok)" } }), t("settings.ledger.success") + " " + ledgerNum(ledgerOk)),
                  el("span", null, el("span", { className: "mm_ledger_dot", style: { background: "var(--mm-danger)" } }), t("settings.ledger.callsHint", { n: ledgerNum(ledgerFailed) }))
                ),
                ledgerTools.length > 0
                  ? el(
                      "div",
                      { className: "mm_ledger_rows" },
                      ...ledgerTools.map((row) => el(
                        "div",
                        { key: row.name, className: "mm_ledger_row" },
                        el("span", { className: "mm_ledger_row_label", title: row.name }, row.name),
                        el("span", { className: "mm_ledger_row_num" }, t("settings.ledger.charsUnit", { n: ledgerNum(row.chars) })),
                        el(
                          "span",
                          { className: "mm_ledger_track" },
                          el("span", { className: "mm_ledger_fill", style: { width: Math.max(4, Math.round((Number(row.chars) / ledgerToolMax) * 100)) + "%" } })
                        )
                      ))
                    )
                  : el("span", { className: "mm_hint" }, t("settings.ledger.noTools"))
              )
            ),
            ledgerActive?.body || ledgerCost?.body
              ? el(
                  "details",
                  { className: "mm_ledger_details" },
                  el("summary", null, t("settings.ledger.raw")),
                  ledgerActive?.body ? el("pre", { className: "mm_ledger_pre" }, ledgerActive.body) : null,
                  ledgerCost?.body ? el("pre", { className: "mm_ledger_pre" }, ledgerCost.body) : null
                )
              : null
          )
        : null
    )
  );
  return el(
    "div",
    { className: "meowmm_set_page" },
    el(
      "div",
      { className: "mm_titlebar" },
      el(
        "span",
        { className: "mm_lights", "aria-hidden": "true" },
        el("span", { className: "mm_tl mm_tl_c" }),
        el("span", { className: "mm_tl mm_tl_m" }),
        el("span", { className: "mm_tl mm_tl_x" })
      ),
      el("span", { className: "mm_tb_title" }, t("settings.title")),
      el("span", { className: "mm_tb_meta" }, totalChanged > 0 ? t("settings.dirty", { n: totalChanged }) : "")
    ),
    el(
      "div",
      { className: "mm_body" },
      el(
        "aside",
        { className: "mm_side" },
        el(
          "div",
          { className: "mm_side_head" },
          el(
            "span",
            { className: "mm_search" },
            el("input", {
              className: "mm_search_in",
              type: "search",
              value: query,
              placeholder: t("settings.search.placeholder"),
              onChange: (e) => setQuery(e.target.value)
            })
          )
        ),
        el(
          "nav",
          { className: "mm_nav", "aria-label": t("settings.title") },
          navItems.map((it) => el(
            "button",
            {
              key: it.id,
              type: "button",
              className: "mm_nav_b",
              "aria-current": it.id === activeId ? "true" : "false",
              title: it.title,
              "aria-label": it.title,
              onClick: () => goto(it.id)
            },
            el("span", { className: "mm_nav_ico" }, mmIco(it.id)),
            el("span", { className: "mm_nav_t" }, it.title),
            it.changed > 0 ? el("span", { className: "mm_nav_n" }, String(it.changed)) : null
          )),
          runtimeHit ? el(
            "button",
            {
              key: "settings.group.runtime",
              type: "button",
              className: "mm_nav_b",
              "aria-current": activeNav === "settings.group.runtime" ? "true" : "false",
              title: t("settings.group.runtime"),
              "aria-label": t("settings.group.runtime"),
              onClick: () => goto("settings.group.runtime")
            },
            el("span", { className: "mm_nav_ico" }, mmIco("settings.group.runtime")),
            el("span", { className: "mm_nav_t" }, t("settings.group.runtime"))
          ) : null
        ),
        el("div", { className: "mm_side_foot" }, SETTINGS_NS)
      ),
      el(
        "main",
        { className: "mm_main", ref: mainRef },
        el(
          "div",
          { className: "mm_head" },
          el(
            "div",
            { className: "mm_head_l" },
            el("h2", { className: "mm_h" }, t("settings.title")),
            el("p", { className: "mm_sub" }, t("settings.summary"))
          ),
          el(
            "div",
            { className: "mm_head_r" },
            totalChanged > 0 ? el("span", { className: "mm_dirty" }, t("settings.dirty", { n: totalChanged })) : null,
            !snap.writable ? el("span", { className: "mm_muted" }, t("settings.readonly")) : null
          )
        ),
        snap.mode === "memory" ? el("div", { className: "mm_mirror" }, t("settings.mirrorReadonly")) : null,
        error !== null ? el("div", { className: "mm_err" }, error) : null,
        ledgerCard,
        visible.length === 0 && !runtimeHit ? el("div", { className: "mm_empty" }, t("settings.noMatch")) : null,
        visible.map((row) => el(
          "section",
          {
            key: row.group.title,
            className: "mm_group" + (flashNav === row.group.title ? " mm_group_flash" : ""),
            "data-mm": row.group.title,
            "aria-label": row.title
          },
          el(
            "div",
            { className: "mm_group_head" },
            el("span", { className: "mm_gico" }, mmIco(row.group.title)),
            el(
              "div",
              { className: "mm_gt" },
              el(
                "div",
                { className: "mm_gtitle" },
                row.title,
                row.changed > 0 ? el("span", { className: "mm_gcount" }, String(row.changed)) : null
              ),
              blurbOf(row.group.title) === null ? null : el("div", { className: "mm_gblurb" }, blurbOf(row.group.title))
            )
          ),
          el("div", { className: "mm_rows" }, row.shown.map(renderField))
        )),
        runtimeHit ? el(
          "section",
          { className: "mm_group" + (flashNav === "settings.group.runtime" ? " mm_group_flash" : ""), "data-mm": "settings.group.runtime", "aria-label": t("settings.group.runtime") },
          el(
            "div",
            { className: "mm_group_head" },
            el("span", { className: "mm_gico" }, mmIco("settings.group.runtime")),
            el("div", { className: "mm_gt" }, el("div", { className: "mm_gtitle" }, t("settings.group.runtime")))
          ),
          el("div", { className: "mm_rows" }, runtimeRows.map((item) => el(
            "div",
            { key: item.key, className: "mm_row" },
            el("div", { className: "mm_rowtext" }, el("span", { className: "mm_lbl" }, t(item.key))),
            el("div", { className: "mm_ctrl" }, el("span", { className: "mm_badge mm_badge_ro" }, item.value))
          )))
        ) : null,
        el(
          "details",
          { className: "mm_notes" },
          el("summary", { className: "mm_notes_sum" }, t("settings.notes.title")),
          el(
            "div",
            { className: "mm_notes_body" },
            el("p", null, t("settings.notes.body")),
            el("p", null, t("settings.summary"))
          )
        )
      )
    ),
    el(
      "div",
      { className: "mm_savebar " + saveState, role: "status", "aria-live": "polite" },
      el("span", { className: "mm_dot" }),
      el("span", null, saveText)
    )
  );
}
function softService(ctx, name) {
  if (typeof ctx?.get === "function") return ctx.get(name);
  try {
    return ctx?.[name];
  } catch {
    return void 0;
  }
}
var probeCtx = null;
async function probeMutationRejection(field, value) {
  try {
    const remote = softService(probeCtx, "remote")?.settings;
    if (typeof remote?.describe !== "function" || typeof remote?.mutate !== "function") {
      console.info("[meow-memory] probe: remote.settings unavailable", {
        hasCtx: probeCtx !== null,
        hasGet: typeof probeCtx?.get === "function"
      });
      return;
    }
    const describe = await remote.describe();
    const view = describe?.ok === true ? describe.value : describe;
    const ns = view?.namespaces?.find((row) => row?.ns === "meow-memory");
    console.info("[meow-memory] probe describe:", JSON.stringify({
      ok: describe?.ok,
      nsListed: ns !== void 0,
      all: view?.namespaces?.map((row) => row?.ns),
      revision: ns?.revision,
      writable: view?.writable
    }));
    if (ns === void 0) return;
    const response = await remote.mutate("meow-memory", [{ op: "set", path: [field], value }], ns.revision);
    console.info("[meow-memory] probe mutate envelope:", JSON.stringify(response));
    const err = response?.error;
    if (err) {
      console.info("[meow-memory] probe mutate error fields:", JSON.stringify({
        code: err.code,
        message: err.message ?? null,
        details: err.details ?? null,
        causeMessage: err.cause instanceof Error ? err.cause.message : err.cause?.message ?? err.cause ?? null
      }));
    }
    if (response?.ok !== true) {
      const upd = await remote.update("meow-memory", { [field]: value }, ns.revision);
      console.info("[meow-memory] probe update envelope:", JSON.stringify(upd));
      const uerr = upd?.error;
      if (uerr) {
        console.info("[meow-memory] probe update error fields:", JSON.stringify({
          code: uerr.code,
          message: uerr.message ?? null,
          causeMessage: uerr.cause instanceof Error ? uerr.cause.message : uerr.cause?.message ?? null
        }));
      }
    }
  } catch (e) {
    console.info("[meow-memory] probe threw:", e instanceof Error ? e.message : String(e));
  }
}
function injectSettingsCss() {
  if (typeof document === "undefined") return;
  const stale = document.querySelectorAll(`style[data-plugin-css="${CSS_ID2}"]`);
  for (let i = 0; i < stale.length; i += 1) stale[i].remove();
  let tag = document.querySelector(`style[data-plugin-css="${CSS_ID3}"]`);
  if (tag === null) {
    tag = document.createElement("style");
    tag.dataset.plugin = "meow-memory-settings";
    tag.dataset.pluginCss = CSS_ID3;
    tag.dataset.mmTheme = "macos";
    document.head.appendChild(tag);
  }
  tag.textContent = CSS3;
}
function applySettingsPage(ctx, opts) {
  probeCtx = ctx;
  const pollMs = opts?.pollMs ?? 400;
  const maxPollAttempts = opts?.maxPollAttempts ?? 75;
  const mountWithScope = (scope) => {
    injectSettingsCss();
    let disposeEntry = null;
    let slotReady = false;
    const registerSection = () => {
      try {
        disposeEntry?.();
      } catch {
      }
      disposeEntry = null;
      try {
        disposeEntry = ctx.slots.register(
          {
            name: "settings.section",
            id: SETTINGS_NS,
            order: 35,
            label: () => t("settings.title"),
            inject: () => ({ scope })
          },
          MemorySettingsSection
        );
      } catch (error) {
        console.info(
          "[meow-memory] settings.section \u5C1A\u672A\u58F0\u660E\uFF0C\u8DF3\u8FC7\u672C\u6B21\u6CE8\u518C\uFF08\u63D2\u69FD\u5C31\u7EEA\u540E\u7531 inject \u56DE\u8C03\u8865\u6302\uFF09\uFF1A",
          error instanceof Error ? error.message : String(error)
        );
      }
    };
    const disposeInjection = ctx.slots.inject("settings.section", () => {
      slotReady = true;
      registerSection();
    });
    const unsubscribeLocale = onUiLocaleChange(() => {
      if (!slotReady) return;
      registerSection();
    });
    return () => {
      unsubscribeLocale();
      try {
        disposeInjection();
      } catch {
      }
      try {
        disposeEntry?.();
      } catch {
      }
    };
  };
  const settingsScope = softService(ctx, "settingsScope");
  const resolveNsFromForms = () => {
    const forms = softService(ctx, "configForms");
    if (forms === void 0 || typeof forms.get !== "function") return SETTINGS_NS_CANDIDATES[0];
    return resolveSettingsNs((key) => {
      try {
        return forms.get(key) !== void 0;
      } catch {
        return false;
      }
    });
  };
  if (settingsScope !== void 0) {
      const boundScope = bindSettingsScope(settingsScope, [resolveNsFromForms(), ...SETTINGS_NS_CANDIDATES]);
      if (boundScope !== null) return mountWithScope(boundScope);
    }
  let mountDisposer = null;
  let pollTimer2;
  let attempts = 0;
  const stopPoll = () => {
    if (pollTimer2 !== void 0) {
      clearInterval(pollTimer2);
      pollTimer2 = void 0;
    }
  };
  const attach = () => {
    if (mountDisposer !== null) return;
    const configForms = softService(ctx, "configForms");
    if (configForms === void 0 || typeof configForms.get !== "function") return;
    const settingsForm = configForms.get(resolveSettingsNs((key) => {
      try {
        return configForms.get(key) !== void 0;
      } catch {
        return false;
      }
    }));
    if (settingsForm === void 0 || settingsForm === null) return;
    mountDisposer = mountWithScope(settingsForm);
    stopPoll();
  };
  attach();
  if (mountDisposer === null) {
    pollTimer2 = setInterval(() => {
      attach();
      attempts += 1;
      if (mountDisposer === null && attempts >= maxPollAttempts) {
        stopPoll();
        console.info("[meow-memory] configForms \u670D\u52A1\u672A\u5C31\u7EEA\uFF080.1.7 \u8BBE\u7F6E\u9875\u672A\u6CE8\u518C\uFF1B\u63D2\u4EF6\u5176\u4F59\u529F\u80FD\u4E0D\u53D7\u5F71\u54CD\uFF09");
      }
    }, pollMs);
  }
  return () => {
    stopPoll();
    if (mountDisposer !== null) {
      try {
        mountDisposer();
      } catch {
      }
      mountDisposer = null;
    }
  };
}

// src/client.ts
var FOLDED_ATTR = "data-meow-memory-folded";
var ANCHOR_ATTR2 = "data-meow-memory-anchor";
var BODY_ATTR = "data-meow-memory-body";
var INJ_ANCHOR_ATTR = "data-meow-injection-anchor";
var INJ_BODY_ATTR = "data-meow-injection-body";
var INJ_PROMPT_ATTR = "data-meow-injection-prompt";
var FOLD_CSS = `[${FOLDED_ATTR}="true"] { display: none !important; }
[data-meow-detail-body] {
  display: none;
  margin: 2px 0 8px 22px;
  padding: 8px 10px;
  font-size: 13px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--dsw-alias-label-secondary, rgba(190,190,190,.9));
  background: rgba(127,127,127,.06);
  border: 1px solid rgba(127,127,127,.12);
  border-radius: 8px;
  font-family: ui-monospace, 'Cascadia Code', Consolas, 'Courier New', monospace;
}
[data-meow-detail-body="think"] {
  font-family: inherit;
  font-style: italic;
  opacity: .9;
}
[${INJ_BODY_ATTR}] {
  display: none;
  margin: 2px 0 8px;
  padding: 8px 10px;
  font-size: 12px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--dsw-alias-label-secondary, rgba(190,190,190,.9));
  background: rgba(127,127,127,.05);
  border: 1px solid rgba(127,127,127,.12);
  border-radius: 8px;
  font-family: ui-monospace, 'Cascadia Code', Consolas, 'Courier New', monospace;
}
[${INJ_PROMPT_ATTR}] {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
}
/* \u7528\u6237 prompt \u6C14\u6CE1\uFF1A\u6837\u5F0F\u5BF9\u9F50 dsh \u672C\u4F53 UserStyleBubble\uFF08MessageItem.module.css
 * .userStack/.bubble\uFF09\u2014\u2014\u540C token \u540C\u5C3A\u5BF8\uFF0C\u4E3B\u9898\u5207\u6362\u81EA\u52A8\u8DDF\u968F\u3002 */
[${INJ_PROMPT_ATTR}] > [data-meow-inj-bubble] {
  max-width: min(525px, 82%);
  padding: 10px 16px;
  border-radius: 22px;
  background: var(--dsw-specific-bubble);
  color: var(--dsw-alias-label-primary);
  font-size: 16px;
  line-height: 24px;
  white-space: pre-wrap;
  word-break: break-word;
}
[data-meow-inj-actions] {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 28px;
  background: transparent;
}
[data-meow-inj-time] {
  padding-right: 12px;
  font-size: 14px;
  line-height: 24px;
  color: var(--dsw-alias-label-tertiary);
  white-space: nowrap;
  background: transparent;
}
@media (hover: hover) {
  [data-meow-inj-time] {
    opacity: 0;
    transition: opacity 80ms ease;
  }
  [${INJ_PROMPT_ATTR}]:hover [data-meow-inj-time],
  [${INJ_PROMPT_ATTR}]:focus-within [data-meow-inj-time] {
    opacity: 1;
  }
}
[data-meow-inj-copy] {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 6px;
  border: none;
  border-radius: 28px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
}
[data-meow-inj-copy]:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-secondary);
}`;
var bodySigs = /* @__PURE__ */ new WeakMap();
function sigOf(container, keys) {
  return keys.map((key) => flowRow(container, key)?.textContent ?? "").join("");
}
function flowRow(container, key) {
  return flowElements(container, `[data-chat-flow-key="${CSS.escape(key)}"]`).find((row) => row.closest(`[${BODY_ATTR}]`) === null) ?? null;
}
function anchorOf(container, id) {
  return flowElements(container, `[${ANCHOR_ATTR2}="${CSS.escape(id)}"]`)[0] ?? null;
}
function foldAnchorRow(container, group) {
  const exact = flowRow(container, group.id);
  if (exact !== null) return exact;
  for (const key of group.keys) {
    const row = flowRow(container, key);
    if (row !== null) return row;
  }
  if (typeof group.turn === "number") {
    const turnRow = flowElements(container, `[data-chat-turn="${group.turn}"]`).find((row) => row.closest(`[${BODY_ATTR}]`) === null) ?? null;
    if (turnRow !== null) return turnRow;
  }
  return null;
}
function ensureAnchor(container, group, expanded, onToggle) {
  let anchor = anchorOf(container, group.id);
  if (anchor === null) {
    const startRow = foldAnchorRow(container, group);
    if (startRow === null || startRow.parentElement === null) return;
    anchor = document.createElement("div");
    anchor.setAttribute(ANCHOR_ATTR2, group.id);
    startRow.parentElement.insertBefore(anchor, startRow);
  }
  let bar = anchor.querySelector(":scope > button");
  if (bar === null) {
    bar = document.createElement("button");
    bar.type = "button";
    bar.style.cssText = [
      "display:block;width:100%;margin:4px 0;padding:5px 12px;",
      "font-size:12px;line-height:1.6;text-align:left;cursor:pointer;",
      "color:var(--dsw-alias-label-secondary, rgba(127,127,127,.9));",
      "background:rgba(127,127,127,.07);border:1px solid rgba(127,127,127,.14);",
      "border-radius:999px;"
    ].join("");
    bar.addEventListener("click", () => onToggle(group.id));
    anchor.appendChild(bar);
  }
  const label = foldLabel(group, expanded);
  if (bar.textContent !== label) bar.textContent = label;
  const hint = t(expanded ? "inject.collapse" : "inject.expand");
  if (bar.title !== hint) bar.title = hint;
  let body = anchor.querySelector(`:scope > [${BODY_ATTR}]`);
  if (body === null) {
    body = document.createElement("div");
    body.setAttribute(BODY_ATTR, "true");
    body.style.display = "none";
    body.style.cssText = [
      "display:none;",
      "background:rgba(127,127,127,.05);",
      "border:1px solid rgba(127,127,127,.12);",
      "border-radius:12px;",
      "margin:2px 0 6px;",
      "padding:6px 10px;",
      "max-height:70vh;",
      "overflow-y:auto;"
    ].join("");
    anchor.appendChild(body);
  }
}
function attachDisclosure(rowEl, label, text) {
  const root = rowEl.parentElement;
  if (root === null) return;
  if (root.querySelector(":scope > [data-meow-detail-body]") !== null) return;
  const body = document.createElement("div");
  body.setAttribute("data-meow-detail-body", label);
  body.textContent = text;
  body.style.display = "none";
  root.appendChild(body);
  rowEl.addEventListener("click", () => {
    const open = root.getAttribute("data-open") === "true";
    root.setAttribute("data-open", open ? "" : "true");
    body.style.display = open ? "none" : "block";
  });
}
function enhanceClone(clone, node) {
  if (node === void 0) return;
  if (node.kind === "assistant-step") {
    const blocks = node.data.blocks ?? [];
    const reasoning = blocks.filter((b) => b.kind === "reasoning");
    const toolCalls = blocks.filter((b) => b.kind === "tool-call");
    const thinkRows = Array.from(clone.querySelectorAll('[data-variant="think"]'));
    thinkRows.forEach((root, i) => {
      const text = reasoning[i]?.text;
      const rowEl = root.querySelector("[data-disclosure-row]");
      if (text !== void 0 && rowEl !== null) attachDisclosure(rowEl, "think", text);
    });
    const toolRows = Array.from(clone.querySelectorAll("[data-disclosure-row]")).filter((el2) => el2.closest('[data-variant="think"]') === null);
    toolRows.forEach((rowEl, i) => {
      const block = toolCalls[i];
      if (block !== void 0) attachDisclosure(rowEl, "tool", toolCallDetail(block));
    });
  } else if (node.kind === "tool-call") {
    const root = node.data.root;
    if (root === void 0) return;
    const rowEl = clone.querySelector("[data-disclosure-row]");
    if (rowEl === null) return;
    const name = "name" in root ? root.name : root.call?.name ?? root.callId;
    const detail = toolCallDetail({ name, root });
    const resultText = "content" in root ? blocksToText(root.content) : "";
    attachDisclosure(rowEl, "tool", resultText.length > 0 ? `${detail}

${t("inject.result")}
${resultText}` : detail);
  } else if (node.kind === "context") {
    const content = node.data.content;
    const text = blocksToText(content ?? []);
    const rowEl = clone.querySelector("[data-disclosure-row]");
    if (rowEl !== null && text.length > 0) attachDisclosure(rowEl, "context", text);
  }
}
function fillBody(container, id, visible, keys, session) {
  const anchor = anchorOf(container, id);
  if (anchor === null) return;
  const body = anchor.querySelector(`:scope > [${BODY_ATTR}]`);
  if (body === null) return;
  body.replaceChildren();
  if (!visible) {
    body.style.display = "none";
    bodySigs.delete(body);
    return;
  }
  body.style.display = "block";
  for (const key of keys) {
    const row = flowRow(container, key);
    if (row === null) continue;
    const clone = row.cloneNode(true);
    clone.removeAttribute(FOLDED_ATTR);
    clone.removeAttribute("data-chat-flow-key");
    clone.removeAttribute("data-chat-anchor-key");
    clone.removeAttribute("data-chat-flow-kind");
    for (const el2 of Array.from(clone.querySelectorAll("[data-chat-call-id]"))) {
      const host = el2.parentElement;
      if (host !== null && host !== clone) host.remove();
      else el2.remove();
    }
    for (const child of Array.from(clone.children)) {
      if (child.textContent?.trim() === "" && child.querySelector("[data-disclosure-row], [data-chat-call-id]") === null) {
        child.remove();
      }
    }
    body.appendChild(clone);
    try {
      enhanceClone(clone, session.chat?.nodes.get(key));
    } catch {
    }
  }
  if (body.childElementCount === 0) {
    const hint = document.createElement("div");
    hint.setAttribute("data-meow-memory-unloaded", "true");
    hint.textContent = t("fold.body.unloaded");
    hint.style.color = "var(--dsw-alias-label-secondary, inherit)";
    hint.style.fontSize = "12px";
    body.appendChild(hint);
  }
  segmentDreamGroups(body);
  bodySigs.set(body, sigOf(container, keys));
}
var GROUP_MARKER_RE = /\[meow-dream-group\s+(\d+)\/(\d+)[\s·]*([^\]]*)\]/;
function stripGroupMarker(el2) {
  const walker = document.createTreeWalker(el2, window.NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const data = node.nodeValue ?? "";
    if (GROUP_MARKER_RE.test(data)) {
      node.nodeValue = data.replace(GROUP_MARKER_RE, "").replace(/^\s+/, "");
      return;
    }
  }
}
function segmentDreamGroups(body) {
  const children = Array.from(body.children);
  const first = children.findIndex((c) => GROUP_MARKER_RE.test(c.textContent ?? ""));
  if (first === -1) return;
  const heading = (n, total, label) => {
    const h = document.createElement("div");
    h.setAttribute("data-meow-dream-section", `${n}/${total}`);
    h.textContent = `${n}/${total} \xB7 ${label}`;
    h.style.color = "var(--dsw-alias-label-secondary, inherit)";
    h.style.fontSize = "12px";
    h.style.fontWeight = "600";
    h.style.margin = "10px 0 4px";
    h.style.paddingTop = "8px";
    h.style.borderTop = "1px solid var(--dsw-alias-border-secondary, rgba(127,127,127,.25))";
    return h;
  };
  const rebuild = document.createDocumentFragment();
  for (const child of children.slice(0, first)) rebuild.appendChild(child);
  let current = null;
  for (const child of children.slice(first)) {
    const m = (child.textContent ?? "").match(GROUP_MARKER_RE);
    if (m !== null) {
      current = heading(m[1], m[2], m[3]);
      rebuild.appendChild(current);
      stripGroupMarker(child);
    }
    rebuild.appendChild(child);
  }
  body.replaceChildren(rebuild);
}
var COPY_ICON_SVG = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M6.14929 4.02032C7.11197 4.02032 7.87983 4.02016 8.49597 4.07598C9.12128 4.13269 9.65792 4.25188 10.1415 4.53106C10.7202 4.8653 11.2008 5.3459 11.535 5.92462C11.8142 6.40818 11.9334 6.94481 11.9901 7.57012C12.0459 8.18625 12.0458 8.95419 12.0458 9.9168C12.0458 10.8795 12.0459 11.6473 11.9901 12.2635C11.9334 12.8888 11.8142 13.4254 11.535 13.909C11.2008 14.4877 10.7202 14.9683 10.1415 15.3025C9.65792 15.5817 9.12128 15.7009 8.49597 15.7576C7.87984 15.8134 7.11196 15.8133 6.14929 15.8133C5.18667 15.8133 4.41874 15.8134 3.80261 15.7576C3.1773 15.7009 2.64067 15.5817 2.1571 15.3025C1.5784 14.9683 1.09778 14.4877 0.76355 13.909C0.484366 13.4254 0.365184 12.8888 0.308472 12.2635C0.252649 11.6473 0.252808 10.8795 0.252808 9.9168C0.252808 8.95418 0.252664 8.18625 0.308472 7.57012C0.365184 6.94481 0.484366 6.40818 0.76355 5.92462C1.09777 5.34589 1.57839 4.86529 2.1571 4.53106C2.64067 4.25188 3.1773 4.13269 3.80261 4.07598C4.41874 4.02017 5.18666 4.02032 6.14929 4.02032ZM6.14929 5.37774C5.16181 5.37774 4.46634 5.37761 3.92566 5.42657C3.39434 5.47472 3.07859 5.56574 2.83582 5.70587C2.4632 5.92106 2.15354 6.2307 1.93835 6.60333C1.79823 6.8461 1.70721 7.16185 1.65906 7.69317C1.6101 8.23385 1.61023 8.92933 1.61023 9.9168C1.61023 10.9043 1.61009 11.5998 1.65906 12.1404C1.70721 12.6717 1.79823 12.9875 1.93835 13.2303C2.15356 13.6029 2.46321 13.9126 2.83582 14.1277C3.07859 14.2679 3.39434 14.3589 3.92566 14.407C4.46634 14.456 5.16182 14.4559 6.14929 14.4559C7.13682 14.4559 7.83224 14.456 8.37292 14.407C8.90425 14.3589 9.21999 14.2679 9.46277 14.1277C9.83535 13.9126 10.145 13.6029 10.3602 13.2303C10.5004 12.9875 10.5914 12.6717 10.6395 12.1404C10.6885 11.5998 10.6884 10.9043 10.6884 9.9168C10.6884 8.92934 10.6885 8.23384 10.6395 7.69317C10.5914 7.16185 10.5004 6.8461 10.3602 6.60333C10.1451 6.23071 9.83536 5.92107 9.46277 5.70587C9.21999 5.56574 8.90424 5.47472 8.37292 5.42657C7.83224 5.3776 7.13682 5.37774 6.14929 5.37774ZM9.80164 0.367975C10.7638 0.367975 11.5314 0.36788 12.1473 0.423639C12.7726 0.480307 13.3093 0.598759 13.7928 0.877741C14.3717 1.21192 14.8521 1.69355 15.1864 2.27227C15.4655 2.75574 15.5857 3.29164 15.6425 3.9168C15.6983 4.53301 15.6971 5.3016 15.6971 6.26446V7.82989C15.6971 8.29264 15.6989 8.58993 15.6649 8.84844C15.4668 10.3525 14.401 11.5738 12.9833 11.9988V10.5467C13.6973 10.1903 14.2105 9.49662 14.3192 8.67169C14.3387 8.52347 14.3407 8.3358 14.3407 7.82989V6.26446C14.3407 5.27706 14.3398 4.58149 14.2909 4.04083C14.2428 3.50968 14.1526 3.19372 14.0126 2.95098C13.7974 2.57849 13.4876 2.26869 13.1151 2.05352C12.8724 1.91347 12.5564 1.82237 12.0253 1.77423C11.4847 1.72528 10.7888 1.7254 9.80164 1.7254H7.71472C6.7562 1.72558 5.92665 2.27697 5.52332 3.07891H4.07019C4.54221 1.51132 5.9932 0.368186 7.71472 0.367975H9.80164Z" fill="currentColor"/></svg>';
var CHECK_ICON_SVG = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M15.0498 3.92579L8.49512 12.3818C8.25774 12.6881 8.04517 12.9645 7.84668 13.1689C7.63957 13.3823 7.38732 13.5841 7.04492 13.6719C6.86373 13.7183 6.6757 13.7346 6.48926 13.7197C6.13666 13.6915 5.8528 13.5355 5.6123 13.3604C5.38201 13.1926 5.12573 12.9567 4.83984 12.6953L1.03125 9.21289L1.96875 8.1875L5.77734 11.6699C6.08684 11.9529 6.27773 12.1249 6.43066 12.2363C6.50183 12.2882 6.54699 12.3135 6.57324 12.3252C6.58525 12.3305 6.59269 12.3322 6.5957 12.333C6.59802 12.3336 6.59961 12.334 6.59961 12.334C6.63317 12.3367 6.66758 12.3335 6.7002 12.3252C6.7002 12.3252 6.70211 12.3251 6.7041 12.3242C6.70698 12.3229 6.71348 12.319 6.72461 12.3115C6.74849 12.2956 6.78843 12.2642 6.84961 12.2012C6.98138 12.0654 7.13957 11.8628 7.39648 11.5313L13.9502 3.07422L15.0498 3.92579Z" fill="currentColor"/></svg>';
async function copyInjectionText(button, text) {
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    textarea.remove();
  }
  if (!ok || button.dataset.meowInjState === "copied") return;
  button.dataset.meowInjState = "copied";
  button.title = t("inject.copied");
  button.innerHTML = CHECK_ICON_SVG;
  window.setTimeout(() => {
    button.dataset.meowInjState = "copy";
    button.title = t("inject.copy");
    button.innerHTML = COPY_ICON_SVG;
  }, 1e3);
}
function injectionRow(container, group) {
  const exact = flowRow(container, group.id);
  if (exact !== null) return { row: exact, exact: true };
  if (typeof group.turn === "number") {
    const turnRow = flowElements(container, `[data-chat-turn="${group.turn}"]`).find((row) => row.closest(`[${BODY_ATTR}]`) === null) ?? null;
    if (turnRow !== null) return { row: turnRow, exact: false };
  }
  return null;
}
function applyInjectionFold(containers, groups, expanded, onToggle) {
  if (containers.length === 0) return;
  const liveIds = new Set(groups.map((g) => g.id));
  for (const container of containers) {
    for (const stale of flowElements(container, `[${INJ_ANCHOR_ATTR}]`)) {
      if (!liveIds.has(stale.getAttribute(INJ_ANCHOR_ATTR) ?? "")) stale.remove();
    }
    for (const group of groups) {
      const start = injectionRow(container, group);
      if (start === null || start.row.parentElement === null) continue;
      if (start.exact) start.row.setAttribute(FOLDED_ATTR, "true");
      const anchorSlot = start.row;
      let anchor = flowElements(container, `[${INJ_ANCHOR_ATTR}="${CSS.escape(group.id)}"]`)[0] ?? null;
      if (anchor === null) {
        anchor = document.createElement("div");
        anchor.setAttribute(INJ_ANCHOR_ATTR, group.id);
        anchorSlot.parentElement.insertBefore(anchor, anchorSlot);
      }
      let bar = anchor.querySelector(":scope > button");
      if (bar === null) {
        bar = document.createElement("button");
        bar.type = "button";
        bar.style.cssText = [
          "display:block;margin:4px 0 4px auto;max-width:82%;padding:5px 12px;",
          "font-size:12px;line-height:1.6;text-align:left;cursor:pointer;",
          "color:var(--dsw-alias-label-secondary, rgba(127,127,127,.9));",
          "background:rgba(127,127,127,.07);border:1px solid rgba(127,127,127,.14);",
          "border-radius:999px;"
        ].join("");
        bar.addEventListener("click", () => onToggle(group.id));
        anchor.appendChild(bar);
      }
      const kindLabel = t(group.kind === "first" ? "inject.kind.first" : "inject.kind.hit");
      const label = `${expanded.has(group.id) ? "\u25BE" : "\u25B8"} ${t("inject.bar")}${kindLabel}`;
      if (bar.textContent !== label) bar.textContent = label;
      let body = anchor.querySelector(`:scope > [${INJ_BODY_ATTR}]`);
      if (body === null) {
        body = document.createElement("div");
        body.setAttribute(INJ_BODY_ATTR, "true");
        anchor.appendChild(body);
      }
      if (expanded.has(group.id)) {
        if (body.textContent !== group.injectedText) body.textContent = group.injectedText;
        body.style.display = "block";
      } else {
        body.style.display = "none";
      }
      let prompt = anchor.querySelector(`:scope > [${INJ_PROMPT_ATTR}]`);
      if (group.userText === void 0) {
        prompt?.remove();
        continue;
      }
      if (prompt === null) {
        prompt = document.createElement("div");
        prompt.setAttribute(INJ_PROMPT_ATTR, "true");
        const bubble2 = document.createElement("div");
        bubble2.dataset.meowInjBubble = "true";
        prompt.appendChild(bubble2);
        const actions = document.createElement("div");
        actions.dataset.meowInjActions = "true";
        const timeLabel2 = document.createElement("span");
        timeLabel2.dataset.meowInjTime = "true";
        actions.appendChild(timeLabel2);
        const copyButton = document.createElement("button");
        copyButton.type = "button";
        copyButton.dataset.meowInjCopy = "true";
        copyButton.title = t("inject.copy");
        copyButton.setAttribute("aria-label", t("inject.copy"));
        copyButton.innerHTML = COPY_ICON_SVG;
        copyButton.addEventListener("click", () => {
          if (group.userText !== void 0) {
            void copyInjectionText(copyButton, group.userText);
          }
        });
        actions.appendChild(copyButton);
        prompt.appendChild(actions);
        anchor.appendChild(prompt);
      }
      const bubble = prompt.querySelector(":scope > [data-meow-inj-bubble]");
      if (bubble !== null && bubble.textContent !== group.userText) bubble.textContent = group.userText;
      const timeLabel = prompt.querySelector(":scope > [data-meow-inj-actions] > [data-meow-inj-time]");
      if (timeLabel !== null) {
        const label2 = group.time === void 0 ? "" : formatInjectionClock(group.time);
        if (timeLabel.textContent !== label2) timeLabel.textContent = label2;
        if (label2 === "") timeLabel.style.display = "none";
        else if (timeLabel.style.display !== "") timeLabel.style.display = "";
      }
    }
  }
}
function applyFoldState(containers, groups, expanded, onToggle, session) {
  if (containers.length === 0) return;
  const liveIds = new Set(groups.map((group) => group.id));
  for (const container of containers) {
    for (const stale of flowElements(container, `[${ANCHOR_ATTR2}]`)) {
      if (!liveIds.has(stale.getAttribute(ANCHOR_ATTR2) ?? "")) stale.remove();
    }
    for (const group of groups) {
      for (const key of group.keys) {
        const row = flowRow(container, key);
        if (row === null) continue;
        row.setAttribute(FOLDED_ATTR, "true");
      }
      ensureAnchor(container, group, expanded.has(group.id), onToggle);
      if (expanded.has(group.id)) {
        const sig = sigOf(container, group.keys);
        const body = anchorOf(container, group.id)?.querySelector(`:scope > [${BODY_ATTR}]`);
        if (body && bodySigs.get(body) !== sig) fillBody(container, group.id, true, group.keys, session);
      } else {
        const body = anchorOf(container, group.id)?.querySelector(`:scope > [${BODY_ATTR}]`);
        if (body && body.style.display !== "none") fillBody(container, group.id, false, [], session);
      }
    }
  }
}
var TURN_NAV_FRAME_VAR = "--turn-rail-inset";
function applyTurnNavHiding(root, memoryTurns) {
  for (const nav of root.querySelectorAll("nav[style]")) {
    if (nav.closest("[data-conversation-scroll]") !== root) continue;
    if (nav.style.getPropertyValue(TURN_NAV_FRAME_VAR) === "") continue;
    for (const btn of nav.querySelectorAll("button[aria-label]")) {
      const nums = (btn.getAttribute("aria-label") ?? "").match(/\d+/g);
      if (nums === null) continue;
      const turn = Number(nums[nums.length - 1]);
      const slot = btn.parentElement;
      if (slot === null) continue;
      if (Number.isInteger(turn) && memoryTurns.has(turn)) {
        if (!slot.hasAttribute("data-meow-memory-nav-display")) {
          slot.setAttribute("data-meow-memory-nav-display", slot.style.display);
        }
        slot.style.display = "none";
      } else if (slot.hasAttribute("data-meow-memory-nav-display")) {
        slot.style.display = slot.getAttribute("data-meow-memory-nav-display") ?? "";
        slot.removeAttribute("data-meow-memory-nav-display");
      }
    }
  }
}
function mountMemoryFoldView(root, read) {
  const toggle = (id) => read().toggle(id);
  const toggleInj = (id) => read().toggleInj(id);
  let disposed = false;
  const apply2 = () => {
    if (disposed) return;
    const state = read();
    const before = root.scrollHeight;
    const nearBottom = before - root.clientHeight - root.scrollTop <= 160;
    const containers = chatFlows(root);
    const hiddenKeys = /* @__PURE__ */ new Set([...state.groups.flatMap((g) => g.keys), ...state.injGroups.map((g) => g.id)]);
    for (const container of containers) {
      for (const row of flowElements(container, `[${FOLDED_ATTR}]`)) {
        if (!hiddenKeys.has(row.getAttribute("data-chat-flow-key") ?? "")) row.removeAttribute(FOLDED_ATTR);
      }
    }
    applyFoldState(containers, state.groups, state.expanded, toggle, state.snapshot);
    applyInjectionFold(containers, state.injGroups, state.injExpanded, toggleInj);
    applyDelegateNotices(containers, computeDelegateNotices(state.snapshot));
    applyTurnNavHiding(root, state.memTurns);
    const after = root.scrollHeight;
    if (after < before && nearBottom) root.scrollTop = root.scrollHeight;
  };
  let timer = 0;
  const observer = new MutationObserver(() => {
    window.clearTimeout(timer);
    timer = window.setTimeout(apply2, 80);
  });
  observer.observe(root, { childList: true, subtree: true, characterData: true });
  const offLocale = onUiLocaleChange(apply2);
  const offState = onDelegateStateChange(apply2);
  apply2();
  return {
    apply: apply2,
    dispose: () => {
      disposed = true;
      window.clearTimeout(timer);
      observer.disconnect();
      offLocale();
      offState();
      for (const container of chatFlows(root)) {
        for (const anchor of flowElements(container, `[${ANCHOR_ATTR2}], [${INJ_ANCHOR_ATTR}]`)) anchor.remove();
        for (const row of flowElements(container, `[${FOLDED_ATTR}]`)) row.removeAttribute(FOLDED_ATTR);
      }
      applyDelegateNotices(chatFlows(root), []);
      applyTurnNavHiding(root, /* @__PURE__ */ new Set());
    }
  };
}
var chatIdentity = (chat) => chat;
function MemoryFoldDock(props) {
  const sentinelRef = (0, import_react.useRef)(null);
  const viewRef = (0, import_react.useRef)(null);
  const useChat = props?.useChat;
  const chatViaHook = typeof useChat === "function" ? useChat(chatIdentity) : void 0;
  const legacySession = props?.session;
  const snapshot = chatViaHook !== void 0 ? { chat: chatViaHook } : legacySession !== null && typeof legacySession === "object" && legacySession.chat !== void 0 ? legacySession : void 0;
  const [expanded, setExpanded] = (0, import_react.useState)(() => /* @__PURE__ */ new Set());
  const [injExpanded, setInjExpanded] = (0, import_react.useState)(() => /* @__PURE__ */ new Set());
  const groups = (0, import_react.useMemo)(() => computeFoldGroups(snapshot), [snapshot]);
  const injGroups = (0, import_react.useMemo)(() => computeInjectionGroups(snapshot), [snapshot]);
  const memTurns = (0, import_react.useMemo)(() => memoryTurnNumbers(snapshot), [snapshot]);
  const toggle = (0, import_react.useCallback)((id) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      const willExpand = !next.has(id);
      if (willExpand) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const toggleInj = (0, import_react.useCallback)((id) => {
    setInjExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const state = { groups, expanded, toggle, snapshot, injGroups, injExpanded, toggleInj, memTurns };
  const latest = (0, import_react.useRef)(state);
  latest.current = state;
  (0, import_react.useLayoutEffect)(() => {
    const root = sentinelRef.current?.closest("[data-conversation-scroll]");
    if (!root) return;
    const view = mountMemoryFoldView(root, () => latest.current);
    viewRef.current = view;
    return () => {
      viewRef.current = null;
      view.dispose();
    };
  }, []);
  (0, import_react.useLayoutEffect)(() => {
    viewRef.current?.apply();
  });
  return (0, import_react.createElement)("span", { ref: sentinelRef, "data-meow-memory-dock": "", style: { display: "none" } });
}
function makeDelegateVanishDock(refreshSubagents) {
  return function DelegateVanishDock({ useSessions }) {
    const current = useSessions?.((state) => state?.current);
    const byId = useSessions?.((state) => state?.byId);
    const catalogs = useSessions?.((state) => state?.subagentsByParent);
    const sentinelRef = (0, import_react.useRef)(null);
    const decision = (0, import_react.useMemo)(
      () => computeVanishDecision({ current, byId, subagentsByParent: catalogs }),
      [current, byId, catalogs]
    );
    const latest = (0, import_react.useRef)({ decision });
    latest.current = { decision };
    (0, import_react.useLayoutEffect)(() => {
      applyVanishDom(decision, sentinelRef.current);
    }, [decision]);
    (0, import_react.useEffect)(() => {
      if (current !== void 0 && typeof refreshSubagents === "function") {
        try {
          refreshSubagents(current);
        } catch {
        }
      }
      return startVanishObserver(() => ({ decision: latest.current.decision, sentinel: sentinelRef.current }));
    }, [current]);
    return (0, import_react.createElement)("span", {
      [SENTINEL_ATTR]: "1",
      style: { display: "none" },
      ref: sentinelRef
    });
  };
}
var inject = ["slots", "sessions", "remote.settings"];
function apply(ctx) {
  const disposers = [];
  try {
    installI18n(ctx);
  } catch (e) {
    console.warn("[meow-memory] \u6587\u6848\u5C42\u521D\u59CB\u5316\u5931\u8D25\uFF08UI \u9000\u56DE\u9ED8\u8BA4\u8BED\u8A00\uFF09\uFF1A", e);
  }
  const safePush = (name, start) => {
    try {
      disposers.push(start());
    } catch (e) {
      console.warn(`[meow-memory] ${name} \u521D\u59CB\u5316\u5931\u8D25\uFF08\u8BE5\u529F\u80FD\u964D\u7EA7\uFF0C\u5176\u4F59\u4E0D\u53D7\u5F71\u54CD\uFF09\uFF1A`, e);
    }
  };
  safePush("dream \u56FE\u6807", startDreamIconManager);
  safePush("delegate \u6C14\u6CE1\u540C\u6B65", startDelegateStateSync);
  safePush("dream \u8DF3\u8FC7\u83DC\u5355", startDreamSkipManager);
  safePush("\u83DC\u5355 dream \u8138", startMenuDreamFace);
  try {
    disposers.push(applySettingsPage(ctx));
  } catch (e) {
    console.warn("[meow-memory] \u8BBE\u7F6E\u9875\u6CE8\u518C\u5931\u8D25\uFF08\u4E0D\u5F71\u54CD\u6298\u53E0\u4E0E\u56FE\u6807\uFF09\uFF1A", e);
  }
  for (const stale of Array.from(document.querySelectorAll("style[data-meow-memory-css]"))) {
    stale.remove();
  }
  const style = document.createElement("style");
  style.dataset.meowMemoryCss = "true";
  style.dataset.plugin = "meow-memory";
  style.textContent = FOLD_CSS;
  document.head.appendChild(style);
  const slots = ctx?.slots;
  if (slots === void 0 || typeof slots.inject !== "function") {
    console.warn("[meow-memory] slots service unavailable; reflection folding disabled");
  } else {
    disposers.push(slots.inject("conversation.composer.dock", () => slots.register(
      {
        name: "conversation.composer.dock",
        id: "meow-memory",
        order: 90
      },
      MemoryFoldDock
    )));
    const sessions = ctx?.sessions;
    const refreshSubagents = typeof sessions?.refreshSubagents === "function" ? (id) => sessions.refreshSubagents(id) : void 0;
    disposers.push(slots.inject("conversation.session.header.actions", () => slots.register(
      {
        name: "conversation.session.header.actions",
        id: "meow-memory",
        order: 200
      },
      makeDelegateVanishDock(refreshSubagents)
    )));
  }
  return () => {
    for (const dispose of disposers) {
      try {
        dispose();
      } catch {
      }
    }
  };
}
    return module.exports;
  }
});
//# sourceMappingURL=../vendor/meow-memory/lib/client.js.map

/**
 * dsh-memory-nebula —— 浏览器半侧（手写 __ModuleLoader__ bundle，无需构建）。
 *
 * 做两件事：
 *   1. 左侧栏加一个图标（sidebar.panellist，id = memory-nebula）；
 *   2. 点进去是主面板（main → key = memory-nebula），里面是一个占满高度的 iframe，
 *      指向 /api/memory-nebula/app —— 星云本体自己带 CSS/JS，走同源，零构建。
 *
 * 为什么用 iframe：canvas 星图需要自己的全屏布局、自己的滚轮/拖拽事件、
 * 自己的 <style>，塞进 React 树里会被宿主的滚动容器和主题样式反复干扰。
 * 同源 iframe 既隔离又共享 cookie，还顺便让人能单独打开 /api/memory-nebula/app 调试。
 */

window.__ModuleLoader__.load({
  id: "dsh-macro-memory-nebula",
  factory: function (require) {
    var module = { exports: {} }
    var React = require('react')
    var h = React.createElement

    var PANEL_ID = 'memory-nebula'
    var APP_URL = '/api/memory-nebula/app'
    var LABEL = '宏记忆 · 星图'

    // ---- 图标：一条星线（三个节点被两条弧连起来） -------------------------

    function NebulaIcon(props) {
      var size = (props && props.size) || 18
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('circle', { cx: 5.5, cy: 17.5, r: 2.2 }),
        h('circle', { cx: 18.5, cy: 14.5, r: 1.7 }),
        h('circle', { cx: 12, cy: 4.8, r: 2.4 }),
        h('path', { d: 'M7.4 16.2 10.4 6.9' }),
        h('path', { d: 'M13.6 6.3 17.2 12.9' }),
        h('path', { d: 'M7.7 17.6c3.2 1.4 6.6 0 9.2-2.1' }),
      )
    }

    // ---- 主面板：一个铺满的 iframe ---------------------------------------

    function NebulaPage() {
      return h('iframe', {
        src: APP_URL,
        title: LABEL,
        style: {
          display: 'block',
          width: '100%',
          height: '100%',
          border: '0',
          background: '#04060c',
          colorScheme: 'dark',
        },
        allow: 'clipboard-write',
      })
    }

    // ---- 注册 -------------------------------------------------------------

    function apply(ctx) {
      ctx.slots.inject('main', function () {
        return ctx.slots.register(
          {
            name: 'main',
            key: PANEL_ID,
            order: 30,
          },
          NebulaPage,
        )
      })

      ctx.slots.inject('sidebar.panellist', function () {
        return ctx.slots.register(
          {
            name: 'sidebar.panellist',
            id: PANEL_ID,
            order: 24,
            label: function () {
              return LABEL
            },
          },
          NebulaIcon,
        )
      })
    }

    module.exports = {
      name: 'memory-nebula',
      inject: ['slots'],
      apply: apply,
    }
    return module.exports
  },
})

// ═══════════════════════════════════════════════════════════════════════════
// 组合层：把上面两份 UI 插件并排挂到同一个客户端 ctx 上。
// 逻辑只有「各调一次 apply」，不改写任何一方的行为。
// ═══════════════════════════════════════════════════════════════════════════
window.__ModuleLoader__.load({
  id: 'dsh-macro-memory',
  factory: function (require) {
    var module = { exports: {} }

    var meow = require('dsh-macro-memory-meow')
    var nebula = require('dsh-macro-memory-nebula')

    function union(a, b) {
      var out = []
      var i
      for (i = 0; i < (a || []).length; i++) if (out.indexOf(a[i]) < 0) out.push(a[i])
      for (i = 0; i < (b || []).length; i++) if (out.indexOf(b[i]) < 0) out.push(b[i])
      return out
    }

    // 子插件拿到的 ctx 在这里换掉 slots（宿主给 ctx.plugin 的 ctx 是它自己造的，
    // 所以归口必须发生在「子插件 apply 的入口」，不能在组合层 apply 外面套）。
    function asPlugin(mod, label) {
      return {
        name: label,
        inject: mod.inject || [],
        apply: function (ctx) {
          return mod.apply(brandCtx(ctx))
        },
      }
    }

    var children = [
      asPlugin(meow, 'meow-memory-ui'),
      asPlugin(nebula, 'memory-nebula-ui'),
    ]

    // ── 面板口径统一 ─────────────────────────────────────────────────────
    // 两个子 UI 各自注册自己的面板：meow 的设置节叫「喵记忆」，nebula 的侧栏图标叫
    // 「记忆星图」。一个插件对外应该只有一个名字，所以这里只改 slot 登记里的显示文案，
    // id / key / order / comp 全部原样透传——宿主、旧书签、按 id 过滤的 owner 都不受影响。
    // label 可能是 thunk（跟随语言切换），所以包一层函数而不是求值一次。
    var LABEL_BY_ID = { 'meow-memory': '宏记忆', 'memory-nebula': '宏记忆 · 星图' }
    var LABEL_RULES = [
      [/^喵记忆$/, '宏记忆'],
      [/^记忆星图$/, '宏记忆 · 星图'],
      [/^Meow Memory$/i, 'Macro Memory'],
      [/^Memory Nebula$/i, 'Macro Memory · Graph'],
    ]
    function brandText(value, fixed) {
      if (typeof value !== 'string') return value
      var out = fixed || value
      for (var i = 0; i < LABEL_RULES.length; i++) out = out.replace(LABEL_RULES[i][0], LABEL_RULES[i][1])
      return out
    }
    function brandLabel(value, meta) {
      var id = meta && (meta.id || meta.key)
      var fixed = id ? LABEL_BY_ID[id] : undefined
      if (typeof value === 'function') {
        return function () {
          var text = value()
          return brandText(text, fixed)
        }
      }
      return brandText(value, fixed)
    }
    function brandMeta(meta) {
      if (!meta || typeof meta !== 'object') return meta
      var out = {}
      for (var k in meta) out[k] = meta[k]
      if ('label' in out) out.label = brandLabel(out.label, meta)
      if ('title' in out) out.title = brandLabel(out.title, meta)
      return out
    }
    function slotsFacade(slots) {
      if (!slots || typeof slots.register !== 'function') return slots
      var facade = Object.create(slots)
      facade.register = function (meta, comp) {
        return slots.register.call(slots, brandMeta(meta), comp)
      }
      if (typeof slots.inject === 'function') {
        facade.inject = function (name, cb) {
          if (typeof cb !== 'function') return slots.inject.apply(slots, arguments)
          return slots.inject.call(slots, name, function (scoped) {
            // 嵌套注册也走同一套归口：inject 回调解到的 scoped ctx 同样换 slots
            return cb(scoped === undefined || scoped === null ? scoped : brandCtx(scoped))
          })
        }
      }
      return facade
    }
    function brandCtx(ctx) {
      if (!ctx || typeof ctx !== 'object') return ctx
      var slots = ctx.slots
      if (!slots || typeof slots.register !== 'function') return ctx
      var facade = slotsFacade(slots)
      try {
        return new Proxy(ctx, {
          get: function (target, prop) {
            if (prop === 'slots') return facade
            if (prop === 'scope') {
              return function () {
                var scoped = target.scope.apply(target, arguments)
                return brandCtx(scoped)
              }
            }
            if (prop === 'get') {
              return function (name) {
                var out = target.get.apply(target, arguments)
                return name === 'slots' ? facade : out
              }
            }
            var value = target[prop]
            return typeof value === 'function' ? value.bind(target) : value
          },
          has: function (target, prop) {
            return prop in target
          },
        })
      } catch (err) {
        // 老浏览器/受限环境拿不到 Proxy：宁可放弃归口也不能挡住面板注册
        return ctx
      }
    }

    module.exports = {
      name: 'macro-memory',
      inject: union(meow.inject, nebula.inject),
      apply: function (ctx) {
        for (var i = 0; i < children.length; i++) {
          var child = children[i]
          try {
            if (typeof ctx.plugin === 'function') {
              ctx.plugin(child, {})
            } else {
              child.apply(ctx)
            }
          } catch (err) {
            var tag = '[macro-memory] client plugin failed: ' + child.name
            if (typeof console !== 'undefined' && console.error) console.error(tag, err)
          }
        }
      },
    }

    return module.exports
  },
})
