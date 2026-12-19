# Macro Memory

[简体中文](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/README.md) · English

**Long-term memory for coding agents that remembers — and can explain why.**

Close a session and the context resets: yesterday's release checklist, last week's trap, the preference you said "don't ask me twice", all of it has to be repeated next time. Macro Memory is a local-first memory layer for coding agents. It writes what is worth keeping into a local SQLite database, recalls it on demand, and keeps a ledger of **why each memory was injected, why it was not, how many characters it cost, and who changed it**.

**10 unified `memory_*` tools · 1,280 characters of always-on prompt · 2.9 ms median retrieval · one local database per workspace · works with DSH, Codex, Claude Code, Cursor, and any MCP host.**

![version](https://img.shields.io/npm/v/dsh-macro-memory?color=3BAEF0) ![downloads](https://img.shields.io/npm/dm/dsh-macro-memory?color=3BAEF0) ![license](https://img.shields.io/npm/l/dsh-macro-memory?color=2BD9C3) ![node](https://img.shields.io/badge/node-%E2%89%A524-0B1B2B) ![mcp](https://img.shields.io/badge/MCP-2025--06--18-3BAEF0) ![platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-2BD9C3) [![awesome-dsh-plugin](https://img.shields.io/badge/awesome--dsh--plugin-listed-2BD9C3)](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)

Current version **0.76.0** · [Changelog](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/CHANGELOG.md) · [Evaluation claims](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/EVAL-CLAIMS.md) · Try it with one command: `npx -y dsh-macro-memory mcp`

![Macro Memory](https://raw.githubusercontent.com/hanhan9999999999999999999/dsh-macro-memory/main/docs/images/hero.png)

> If Macro Memory saved you from explaining the same thing twice, a GitHub star helps the next person find it. If something feels off, open an issue with your scenario — most improvements start from real usage.

## Why Macro Memory

Macro Memory goes beyond "can it remember?" to answer **"can you trust what it remembers?"** — a governance layer for an agent's memory:

- **Token-efficient by design** — ten unified tools instead of a pile of per-plugin tools, a 1,280-character resident manual, and local retrieval at a 2.9 ms median. Memories are recalled on demand, not dumped into the prompt.
- **Auditable** — every injection round records which entries were picked, how many characters each took, and which gate rejected the others. For any single memory you can inspect its first write, revision history, supersession chain, conflict candidates, and project provenance.
- **Hard to pollute** — seven-layer SQLite, hard project isolation, exact-duplicate merges, whole-passage supersession, expiry reminders, revision history, and snapshot restore. A hygiene scan reports duplicates, stale same-topic entries, padding, oversized entries, islands, and more.
- **No host lock-in** — the DSH plugin, any MCP host, and the CLI share one core, one schema, and one local database. Change hosts without losing memory.
- **Local-first** — writes go to local SQLite only, with no upload and no required service or native dependency. Semantic embedding and reranking are optional; when unavailable, retrieval falls back to lexical search and says why.

## What Macro Memory focuses on

Macro Memory makes a deliberate trade-off: it focuses on memory as an observable, accountable system. Panels and `memory_admin` show each injection round, every rejection reason, each consolidation, and each budget; snapshots and read-only comparisons cover a damaged library; revisions and supersession chains cover bad writes.

Clear boundaries:

- It stores **memory entries written by the agent**; it does not index your codebase.
- It is **single-machine, single-writer**, not a real-time shared store.
- It **does not decide what is worth remembering** — the agent or you initiate writes, while Macro Memory enforces structure, merges, retrieval, and explanation.

## 60-second quick start

**DSH users:** install `dsh-macro-memory` from the marketplace (or run `npm i dsh-macro-memory`) and restart DSH. No configuration is needed; the plugin starts recording, recalling, and keeping ledgers immediately.

**MCP hosts:**

```bash
npx -y dsh-macro-memory mcp
```

First write, search, and read:

```js
memory_remember({
  content: 'Clear http_proxy before a release; otherwise git push can hang for ten minutes with no output',
  level: 'lesson', corrected: true, project: 'my-plugins',
  keywords: ['git push', 'proxy', 'hang', 'release'],
  importance: 4,
})

memory_search({ query: 'why is push stuck', budget: 800 })
memory_search({ mode: 'list', project: 'my-plugins', status: 'active', sort: 'recent', k: 20 })
memory_read({ id: '0mww…', neighbors: 6, budget: 1200 })
```

No database setup or schema file is needed. The DSH plugin uses the host's library; a standalone CLI / MCP server creates a library in the current workspace on the first `memory_remember`. Search, project profiles, the graph, and snapshots all read from that one library.

## New workspace shows no memories? Send `/meow-trust`

**If memories seem to have vanished, nothing is injected, or reflection/dream never responds, check this first.** When a workspace already contains `.dsh-meow/` (copied from another directory, moved between machines, bundled with an old project, or someone else's memory library) and this machine has not trusted that path, the plugin treats it as an **untrusted external memory library**. Memory injection, retrieval, dreaming/reflection, writes, and all `memory_*` tools are paused. It may look like there is no memory, or the assistant may only say "nothing to remember / no reflection needed". **Existing data is not deleted.** The CLI / MCP engine likewise refuses reads and writes in an untrusted workspace.

If this is your own project, confirm it by sending this in the DSH input box:

```text
/meow-trust
```

It takes effect immediately; no restart and no data re-import are needed. For CLI / MCP, run `node bin/macro-memory.mjs trust --cwd <workspace>` (or `npx -y dsh-macro-memory trust "<workspace>"`); both surfaces share the same trusted-workspace list. Do not trust repositories you do not recognize; remove `.dsh-meow/` or switch to a clean workspace to keep memory disabled there.

The untrusted-workspace notice instructs the assistant to tell you how to recover in its first reply. If you only see "nothing to remember / no reflection needed" with no explanation, check whether the workspace is untrusted, and send `/meow-trust` if it is your project. See the trust gate in [Security](docs/SECURITY.md) and section 3.1 of [Operations](docs/OPERATIONS.md).

## Where to see what it remembers, spends, and skips

Many people install it and only notice the tools, assuming there is no place to inspect history. Three ledgers are always available:

1. **Browse all memories (not just this turn's matches)**

   ```js
   memory_search({ mode: 'list', status: 'all', sort: 'recent', k: 50, offset: 0 })
   ```

   `mode:'list'` browses the library without keyword ranking. `status:'all'` includes stale (superseded) and archived entries; `project` / `level` / `days` are hard filters; `k` is at most 50; the header reports "total N, items x–y" so you can page through the full history with `offset`.

2. **Inspect every injection round and why an entry was rejected**

   ```js
   memory_admin({ action: 'inject', limit: 20 })
   memory_admin({ action: 'why', id: '0mww…' })
   ```

   The injection ledger lists each round's picked entries, their character counts, and rejection reasons (`literal` / `floor` / `margin` / window / suspect edge / budget). `why` shows a memory's first write, recall count, revision history, supersession chain, and conflicts. The DSH sidebar's "Macro Memory" panel includes an injection-ledger page, and "Macro Memory · Graph" visualizes connections and paths.

3. **Inspect budgets, tool cost, and per-entry spending**

   ```js
   memory_admin({ action: 'inject_budget' })
   memory_admin({ action: 'budget' })
   memory_admin({ action: 'cost' })
   ```

   `inject_budget` shows defaults, overrides, and effective values for the five runtime budget segments. `budget` shows per-memory injection spending, reconciling estimated upper bounds against the measured `dream-debug.log`. `cost` shows recent tool-call argument/result characters, latency, and success rate. When `injectLeverage` is enabled, `inject` also appends "worth it / wasted" entries. The injection ledger records **actual characters** (the resident manual is 1,280 characters, about 0.4K tokens; exact token counts depend on the model tokenizer) — estimates are never presented as measurements.

## The ten tools

| Tool | What it does |
| --- | --- |
| `memory_remember` | Write a memory with level, project, keywords, importance, optional `expires_hint`; exact duplicates merge, whole-passage supersession keeps the old body in history |
| `memory_update` | Patch one sentence, append, restore a revision; change tags, project, importance, expiry, or status |
| `memory_search` | Lexical/semantic + graph search; modes `graph`, `bridge`, `similar`, `list`, `docScope`; hard filters for project/level/status/days; `as_of` time travel; `pack` adjacent results |
| `memory_read` | Read the full body plus neighbors under a budget; body text is never truncated; explains supersession and expiry |
| `memory_graph` | Focus one memory in chat: body, provenance notes, parent/child tree, up to 40 graph neighbors (`neighbors=6` by default, `0` for the card and link only), and a clickable `/api/memory-nebula/app?focus=<id>` deep link that opens the existing graph panel on that node. Read-only and visibility-aware; if the graph is unavailable it still returns the card and link and honestly reports that neighbors could not be fetched |
| `memory_project` | Project overview with a generated profile (positioning, recent, shipped, version line, todos, health), six detail groups, or `group:"docs"`; `"*"` lists every project |
| `memory_link` | Create typed links, explain the shortest evidence path, mute wrong automatic links, fix broken links in the pending queue |
| `memory_dream` | Consolidate a session's memories into durable entries; dry-run or apply; ledger included |
| `memory_admin` | Operations panels: `home`, `stats`, `hygiene`, `sources`, `why`, `ingest`, `cost`, `inject`, `inject_budget`, `budget`, `suspect`, `snapshot`, `dream`, `links`, `projects`, `guide` |
| `memory_audit` | Read-only audit with structured findings (`code`, `severity`, `evidence`, `suggestedTool`, `suggestedArgs`, `requiresConfirmation`, `verifyBy`); scopes `all`, `budget`, `links`, `graph`, `snapshot`, `secret` |

In addition to the tools, the plugin injects one compact resident manual and writes a per-round injection ledger. Memory panels are static iframes: they never enter the request prefix, the tool schema, or the resident prompt.

## How it works

1. **Candidates** — local retrieval (no LLM) + graph neighborhood + co-occurrence keyword expansion. A 1,200-entry library has a 2.9 ms median retrieval time.
2. **Gates** — a literal gate (matching only a function word does not count), a score floor, a same-topic gate, and a margin gate (far below the top hit does not enter). Each rejection is recorded with a reason.
3. **Injection** — resident manual + matching entries, packed by character budget; per-entry and per-session limits apply.
4. **Ledger** — real character counts per picked entry, five rejection categories, and per-round totals.

## Install, surfaces, and data

| Surface | How to use | Notes |
| --- | --- | --- |
| DSH plugin | Install `dsh-macro-memory` from the marketplace or npm; restart DSH | Panels, slash commands `/dream` and `/meow-trust` |
| MCP server | `npx -y dsh-macro-memory mcp` | Same tools and schema for any MCP host |
| CLI | `macro-memory` (also `dsh-macro-memory`) | Same core; `macro-memory ui` starts a local UI on `127.0.0.1` with a one-time token |

The plugin, MCP server, and CLI share the same local SQLite core. `MACRO_MEMORY_HOME` can point all of them at the same data directory. By default each workspace keeps its own library; the graph sidecar is rebuildable; automatic snapshots and recovery metadata are kept alongside. Optional `@huggingface/transformers` / `onnxruntime-node` enable semantic retrieval and reranking; without them lexical retrieval works normally and reports why the optional layer is off.

## Performance and evaluation

| Metric | Reading |
| --- | --- |
| Tools exposed | 10 unified `memory_*` tools |
| Resident prompt | 1,280 characters (about 0.4K tokens) |
| Tool schema | 20,896 bytes |
| Retrieval latency | 2.9 ms median on a 1,200-entry library (local, no LLM) |
| Cold start | about 3.2 s |
| Large library | about 29 ms per query on 2,000 entries |
| Self-checks | 209 probe scripts, 8,600+ executable assertions (see [evaluation claims](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/EVAL-CLAIMS.md) for the current baseline) |
| Platforms | Windows, macOS, Linux with Node >= 24 |

Retrieval quality, reranking results, and the full measurement methodology live in [EVAL-CLAIMS.md](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/EVAL-CLAIMS.md) and [TESTING.md](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/TESTING.md). Chinese cross-encoder reranking is positive on the full unpacked evaluation set (hit@1 0.3605 → 0.4886, MRR 0.4879 → 0.5998, before union reranking); when the reranker is present, dense voting is disabled for Chinese by default because dense + CE together degraded results.

## Reliability and honest limits

- **Snapshots and recovery** — automatic snapshots, read-only comparison before restore, and refusal to restore empty shells. Consolidation and pruning can be run in dry-run mode first.
- **Hygiene** — duplicate, stale same-topic, needs-update, padding, oversized, unread, island, self-echo, recall-but-never-read, write-heavy, and generic-keyword classes, plus cross-workspace copies reported separately.
- **Provenance and time travel** — `memory_search({as_of})` reads the version effective at a past moment; `memory_admin({action:"why"})` shows first write, recall count, revision history, supersession chain, and conflicts. Old libraries need no migration.
- **Privacy filtering** — `private` entries from another agent do not enter retrieval candidates, direct reads, project profiles, `why`, injection (first-round snapshot, per-round hits, compression replay), consolidation ledgers, or graph recall/bridge/inspect/link/path/stats/hygiene. `private` is a visibility boundary inside shared workspaces, **not an OS-level security boundary**.
- **Graceful fallback** — a missing model, missing dependency, damaged graph, or damaged library falls back to lexical retrieval with an explanation instead of throwing or leaving half-written state.
- **Limits** — it stores agent-written memory entries, not an arbitrary codebase index; it is single-machine, single-writer; it does not auto-select what is worth remembering; it is still pre-1.0, and the detailed changelog is in Chinese.

## Development

The authoritative full documentation is in Chinese: [docs/SKELETON.md](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/SKELETON.md) (generated project map), [docs/TESTING.md](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/TESTING.md), [docs/CHANGELOG.md](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/CHANGELOG.md), and [reports/](https://github.com/hanhan9999999999999999999/dsh-macro-memory/tree/main/reports).

```bash
node build.mjs                              # rebuild client bundles
node tools/skeleton.mjs                     # regenerate docs/SKELETON.md
node tools/probe-fusion.mjs                 # focused probe for the fusion layer
node tools/check-all.mjs                    # full self-check suite (211 probes)
node tools/sync-trees.mjs --apply           # sync work tree to installed trees
node verify.mjs                             # static + documentation consistency check
```

## Documentation

- [docs/SKELETON.md](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/SKELETON.md) — generated project skeleton and export index
- [docs/TESTING.md](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/TESTING.md) — probes, baselines, and how failures are proven
- [docs/EVAL-CLAIMS.md](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/EVAL-CLAIMS.md) — evaluation claims and measurement details
- [docs/CHANGELOG.md](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/CHANGELOG.md) — every change, reading, and rollback
- [docs/BLUEPRINT.md](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/BLUEPRINT.md) — editable memory blueprints published as memory trees
- [reports/](https://github.com/hanhan9999999999999999999/dsh-macro-memory/tree/main/reports) — audit and fix reports

## License and bundled components

MIT. Macro Memory bundles and extends [meow-memory](https://github.com/Phant0Meow/dsh-meow-memory) and [dsh-memory-nebula](https://github.com/Phant0Meow/dsh-memory-nebula); see [LICENSE](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/LICENSE) and the third-party table in the Chinese README for details.
