# Macro Memory

[English](README.en.md) · [简体中文](README.md)

**Remember well. Explain why.**

Macro Memory is a local-first long-term memory layer for coding agents. It keeps durable preferences, facts, decisions and lessons in a local SQLite database, recalls only what this turn needs, and records why each entry was injected or skipped, how many characters it cost, and who changed it.

**Ten unified `memory_*` tools · a 1,279-character resident guide · 2.9 ms median local retrieval · one database per workspace · one shared engine for DSH, MCP and CLI.**

![version](https://img.shields.io/npm/v/dsh-macro-memory?color=3BAEF0) ![downloads](https://img.shields.io/npm/dm/dsh-macro-memory?color=3BAEF0) ![license](https://img.shields.io/npm/l/dsh-macro-memory?color=2BD9C3) ![node](https://img.shields.io/badge/node-%E2%89%A524-0B1B2B) ![mcp](https://img.shields.io/badge/MCP-2025--06--18-3BAEF0) ![platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-2BD9C3)

Current version **0.80.0** · [Changelog](docs/CHANGELOG.md) · [Evaluation claims](docs/EVAL-CLAIMS.md) · Try the MCP server: `npx -y dsh-macro-memory mcp`

![Macro Memory: remember well and explain why](docs/images/hero-en.png)

## The short tour

Five pictures explain the product: what you can call, what happens each turn, where memory lives, how privacy is preserved, and where your context budget went.

### 1. Ten tools, one clear toolbox

![Ten memory functions grouped into write, recall, curate and operate](docs/images/tools-en.png)

- **Write:** `remember` stores facts, preferences, decisions and lessons; `update` revises content, status, scope, keywords and evidence.
- **Recall:** `search` gives hit cards with original excerpts, expanding to the graph only when local evidence is weak; `read` returns an excerpt, a selected section or paragraph by default, and `mode:"full"` opens the whole entry for exact wording; `graph` follows neighbors and evidence paths; `project` shows decisions, todo and progress in one view.
- **Curate:** `link` connects, mutes a wrong edge or explains a path; `dream` consolidates, deduplicates and archives on your schedule.
- **Operate:** `admin` exposes injection ledgers, budgets, health checks, snapshots and restore; `audit` is read-only diagnosis for stale facts, suspicious links and privacy risks.

### 2. Four jobs for memory in every turn

![Retrieve, filter, inject and record: four stages with inspectable numbers](docs/images/memory-flow-en.png)

1. **Retrieve** candidates locally by keywords, salience and recency; add graph neighbors within a strength floor only when local evidence is weak, expired or missing.
2. **Filter** with four gates: literal hits get a boost, the floor drops weak entries, and same-topic plus margin checks cut noise.
3. **Inject** one compact 1,279-character field guide and the entries that fit this turn's fixed character budget.
4. **Record** what entered, its character cost, what was blocked and which gate stopped it.

Core retrieval stays local and calls no extra language model. The library can grow without growing the fixed guide.

### 3. One source of truth. Three ways in.

![DSH, MCP and CLI share createMacroEngine and a SQLite primary store, with rebuildable graph and audit evidence](docs/images/architecture-en.png)

The workspace SQLite database is the authority for memory content and state. DSH, MCP hosts and CLI reuse the same `createMacroEngine`, ten tools and ownership rules. **Change hosts without changing your memory or its rules.**

The graph is a rebuildable index. Revisions, injection ledgers, snapshots and health checks are evidence about what happened. An empty graph does not mean your memories disappeared; it means links have not been built yet.

### 4. Share the workspace. Not the secrets.

![Workspace facts are readable by collaborators, while private entries remain with their owner; explicit write, inheritance and sharing boundaries](docs/images/privacy-en.png)

- **Scoped writes:** an explicit `private` remember only merges into the caller's own entry. Identical content owned by someone else becomes a private copy for the caller.
- **Boundaries survive revisions:** a version split that allocates a new id inherits the original owner and visibility; `last_editor` records who actually wrote it.
- **Collaboration is not ownership:** another agent may contribute public facts, but cannot narrow or widen the owner's scope. Someone else's private content stays out of your candidates, text, profile and recall.

These are enforced in storage and tool logic, not left to prompt discipline.

### 5. Every turn can be reconciled

![Illustrative injection ledger with recent turned, injected, blocked and character counts](docs/images/token-budget.png)

*Illustrative panel with sample numbers; your workspace supplies the real ledger.*

| Question | Where to look | What you get |
| --- | --- | --- |
| **What is stored?** | `memory_search(mode="list")`, `memory_admin(action="stats")` | Seven layers, projects, status and size |
| **What was used this turn?** | `memory_admin(action="inject")`, `action="why"` | Injection and drop records, reasons, provenance and revisions |
| **Where did the budget go?** | `memory_admin(action="cost")`, `action="budget"` | Character budgets, truncation, tightening and historical cost |

This is an inspectable memory layer, not a model-generated diary.

## Scope and tradeoffs

Macro Memory is for durable conventions across sessions, mistakes worth not repeating, scoped collaboration between agents, and local knowledge that should explain where a conclusion came from. It does **not** index your entire codebase, replace repository docs or upload memories to a hosted service.

It is a **local single-writer** system, not real-time multi-machine replication. Sharing here means owner-scoped visibility inside the same local library. It records entries written by an agent or by you; it does not decide on its own that every chat message should become memory. Semantic vectors and reranking are optional: without them, lexical recall remains available and the fallback reason is reported.

## Quick start

**DSH:** install `dsh-macro-memory` from the plugin market or run `npm i dsh-macro-memory`, then restart DSH. No configuration is required for records, recall and ledgers to start working.

**MCP hosts** such as Codex, Claude Code and Cursor:

```bash
npx -y dsh-macro-memory mcp
```

Use the same names from an MCP client:

```js
memory_remember({
  content: 'Clear http_proxy before releasing, otherwise git push may look stuck for ten minutes.',
  level: 'lesson', corrected: true, project: 'my-plugins',
  keywords: ['git push', 'proxy', 'hang', 'release'], importance: 4,
})
memory_search({ query: 'push seems stuck', budget: 800 })
memory_read({ id: '0mww…', neighbors: 6, budget: 1200 })
```

Or use the CLI directly:

```bash
npx -y dsh-macro-memory search "push seems stuck"
npx -y dsh-macro-memory read <id>
npx -y dsh-macro-memory ui       # local management UI bound to 127.0.0.1
```

### A new workspace looks paused?

Memory lives under the workspace's `.dsh-meow/`. On an unfamiliar project with a memory database, automatic injection and background consolidation wait for trust. After checking the directory, send `/meow-trust` in DSH, or pre-approve it from a shell:

```bash
npx -y dsh-macro-memory trust "/path/to/project"
```

DSH and CLI/MCP share the trust list. If recall still seems absent, check the workspace path, trust status and [operations manual](docs/OPERATIONS.md) before touching the database. Non-DSH hosts do not receive DSH session hooks; schedule consolidation yourself or call `memory_dream` explicitly.

## Seven layers, one database

| Layer | What belongs there | Default scope |
| --- | --- | --- |
| `soul`, `user` | Lasting agent conduct; stable user context | `private` |
| `rules` | Explicit constraints and red lines | `workspace` |
| `project`, `fact`, `topic` | Project context, facts, decisions and background | `workspace` |
| `lesson` | Mistakes, reusable procedures and corrections | `workspace` |

Defaults yield to explicit scope and ownership checks. Similar remembers can merge keywords and importance; metadata-only merges do not recompute content-derived sidecars or resurrect a cleared expiry. `update` keeps revisions, supports `as_of` reads and `restore`. `stale` and `archived` are lifecycle states, not deletion: superseded knowledge may still be evidence.

## Ten tools

| Tool | What it is for |
| --- | --- |
| `memory_remember` | Store facts, preferences, lessons and project context with optional provenance, expiry and correction flags. |
| `memory_update` | Edit or append text, change salience/keywords/scope, set status, or restore a prior revision. |
| `memory_search` | Daily recall, list browsing, `as_of` history, neighbor context, budgets and scoring explanations. |
| `memory_read` | Read an excerpt or selected section by default; use `mode:"full"` for the whole entry, with neighbors, provenance, revision history, supersession chain and blueprint placement. |
| `memory_graph` | Inspect a focus, tree, neighbors and evidence chain; get a deep link into the visual graph. |
| `memory_project` | View a project's profile, structure, decisions, todo, progress and operations. |
| `memory_link` | Create or remove edges, mute a wrong inferred edge, find the shortest evidence path. |
| `memory_dream` | Preview or run consolidation, deduplication and archiving; background work can pause for a user interruption and resume. |
| `memory_admin` | Read-only ledgers plus explicit operations: stats, why, inject, cost, budget, health, snapshots and restore. |
| `memory_audit` | Read-only diagnosis of duplicates, conflicts, oversized entries, orphans, expiry and suspicious links. |

The runtime schema is authoritative. DSH, MCP and CLI use the same tool implementations.

### Controlled writes and recovery

- Explicit expiry hints can be dates or review instructions and take precedence over inferred reminders; expiry prompts review rather than silently deleting memory.
- `verified` / `disputed` evidence supports references. Automatic evidence follows actual content changes; explicit evidence may be added independently.
- Sensitive content is redacted when recorded in bypass accounting, without copying secrets into receipts.
- Version splits preserve ownership and visibility; merging into someone else's shared entry records the actual editor without letting that editor change the original owner's boundary.

## Projects, graph and blueprints

`memory_project` groups project decisions, todo and progress across sessions, while `memory_search` can still filter by project, layer, status and age. The graph is a supporting index, never a replacement for the primary store's content, state or access checks.

The **blueprint** editor in the graph panel lets you arrange a tree before committing it. Drafts stay in the graph sidecar and never enter recall. Publishing requires explicit confirmation and a preview of creates, updates and attachments; published nodes are ordinary memories. Publish history supports rollback, skips entries changed after publication, and does not silently overwrite newer edits. Graph display and blueprints belong to `dsh-memory-nebula`; content and state remain owned by the `meow-memory` store.

## One engine, several surfaces

| Surface | How to use it | What you get |
| --- | --- | --- |
| DSH plugin | Plugin market or `npm i dsh-macro-memory` | Native tools, resident guide, background dream/reflect, panels, `/dream` and `/meow-trust` |
| MCP | `npx -y dsh-macro-memory mcp` | Ten tools and instructions over stdio JSON-RPC; protocol revisions include 2025-06-18 |
| CLI / standalone binary | `macro-memory search/update/read/ui…` or a Release asset | Scripting, CI, local inspection and hosts without Node |

Homebrew: `brew install hanhan9999999999999999999/tap/macro-memory`. Releases include standalone Windows, macOS and Linux binaries with checksums. See the [operations manual](docs/OPERATIONS.md) for platform details and recovery procedures.

Useful human-facing commands:

```bash
macro-memory injection                 # the actual resident guide sent to the model
macro-memory ambient --chars 600       # preview the per-turn status snapshot
macro-memory update <id> --append "Add a detail"
macro-memory update <id> --restore 1    # restore the previous revision
macro-memory forget <id> --stale       # mark completed; not a physical delete
macro-memory stats --json              # separate store and graph counts
```

## Install and data locations

Requires Node.js 24 or newer for the built-in `node:sqlite`. No mandatory native addon and no install script.

| Use | Location |
| --- | --- |
| DSH library | `<DSH_HOME>/storages/meow-memory/.dsh-meow/memory.db`, one per workspace |
| DSH plugin data | Windows `%DSH_HOME%\macro-memory`; macOS/Linux `~/.dsh/macro-memory` |
| Standalone CLI/MCP | Windows `%APPDATA%\macro-memory`; macOS `~/Library/Application Support/macro-memory`; Linux `$XDG_DATA_HOME/macro-memory` |
| Override standalone data root | `MACRO_MEMORY_HOME` |

On macOS, DSH's `app.asar` is integrity-checked. Macro Memory leaves the host bundle untouched and installs through its plugin profile. Confirm where a library lives and whether it needs a backup before deleting a workspace.

## Performance and evaluation

All figures come from a frozen workload on one machine, with only the system under test changed. Definitions and reproduction details are in [evaluation claims](docs/EVAL-CLAIMS.md).

| Metric | Measurement | Conditions |
| --- | --- | --- |
| Resident guide | **1,279 characters** | Fixed guide each turn, excluding selected entries |
| Retrieval latency | **2.9 ms median** | 1,200-entry library on Windows 11 |
| First cold query | **3.2 s** | 2,660-entry library, including about 0.4 s schema setup |
| Batched insert | **29 ms for 2,000 rows** | One transaction; not an end-to-end generation benchmark |

Current source checks contain **237 probe scripts and 10,653 executable assertions**. Run affected probes while developing; reserve the full suite for milestones and release validation. Recall benchmarks are retrieval measurements, not a claim about end-to-end task success.

## Reliability by design

- **One authority:** SQLite owns content and status. Graph data and blueprint drafts are sidecars with explicit publication.
- **Ownership-aware:** `private`, `workspace` and `global` scopes are enforced across writes, merges and version splits. Editing another owner's shared memory does not silently transfer ownership.
- **History stays inspectable:** revisions, supersession, stale/archive states, snapshots and read-only health checks keep a path back without silently erasing earlier conclusions.
- **Resumable background work:** interrupted consolidation and reflection keep durable jobs and pending messages; a failed post-enqueue callback cannot release a lease for work already queued.
- **Not a secrets vault:** sensitive writes are redacted in bypass ledgers, but this is an agent memory tool. Do not intentionally store passwords, tokens or private keys as ordinary memories.

## Project and license

Macro Memory combines the local memory engine from `meow-memory` with the graph and panels from `dsh-memory-nebula`. See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md), [vendor/VENDOR.json](vendor/VENDOR.json) and [LICENSE](LICENSE). Development checks: `node verify.mjs` for structural invariants; `node tools/check-all.mjs` only at milestones; `node tools/check-release.mjs` for release gates. Documentation map: [docs/README.md](docs/README.md).
