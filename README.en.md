# Macro Memory

[English](README.en.md) · [简体中文](README.md)

**Remember well. Explain why.**

Macro Memory is a local-first long-term memory layer for coding agents. It keeps durable preferences, facts, decisions and lessons in local SQLite, recalls only what the next turn needs, and shows what entered context, what stayed out, and why.

**Ten unified tools · a 1,279-character resident guide · 2.9 ms median local retrieval · one database per workspace · one shared engine for DSH, MCP and CLI.**

![version](https://img.shields.io/npm/v/dsh-macro-memory?color=3BAEF0) ![downloads](https://img.shields.io/npm/dm/dsh-macro-memory?color=3BAEF0) ![license](https://img.shields.io/npm/l/dsh-macro-memory?color=2BD9C3) ![node](https://img.shields.io/node/v/dsh-macro-memory?color=2BD9C3)

Current version **0.81.2** · [Changelog](docs/CHANGELOG.md) · [Evaluation claims](docs/EVAL-CLAIMS.md)

| Version | 0.81.1 |
| --- | --- |
| Runtime | Node.js ≥ 24 (DSH plugin or standalone CLI / MCP) |
| Platforms | Windows · macOS · Linux |
| License | MIT |

<p align="center">
  <img src="docs/images/showcase/star-map-overview.webp" alt="Macro Memory star map in dark mode: memories cluster into constellations by project" width="860">
</p>
<p align="center"><sub>Actual star-map view · dark theme · offline demo data</sub></p>

## Stop explaining it again

Your coding agent should not need the same briefing every session: why a project chose its architecture, which failure another engineer already diagnosed, or which conventions your team follows.

Macro Memory keeps those decisions on your machine. When a related question comes up, the agent finds them again and picks up where the last session left off.

| What you need | What Macro Memory gives you |
| --- | --- |
| **Remember across sessions** | Preferences, facts, decisions, lessons and project context live in a seven-layer SQLite store. Only relevant entries enter context. |
| **Keep memory across hosts** | The DSH plugin, MCP hosts and the CLI share one engine and one local store. A different entry point does not mean a different memory. |
| **See the reasoning** | Inspect which entries were injected, how much room they took and why others were filtered out. Entries retain sources, versions and supersession paths. |
| **Share without oversharing** | Workspace facts can be shared while personal records remain private. Versions inherit ownership, and another writer cannot silently widen or narrow it. |

Core recall requires no extra model or vector database. Keywords, importance, time and graph neighbours do the work; embeddings and reranking are optional.

## Memory is about connections

An isolated list does not answer a hard question. The star map connects projects, topics, facts and lessons. See the communities in your knowledge at a glance, then follow connections from one memory to the context around it.

<p align="center">
  <img src="docs/images/showcase/star-map-relations.webp" alt="Close view of the dark star map: project and topic outlines with stars and connections" width="820">
</p>
<p align="center"><sub>Actual star-map view · projects, topics and neighbouring memories</sub></p>

The map is read-only and rebuildable; it never becomes a second copy of your memory. For deliberate restructuring, the blueprint editor lets you draft a tree and writes nodes into the main store only after explicit confirmation. SQLite remains the single source of truth.

## A collaborator that knows more over time

- **Project context:** `memory_project` gathers a project's goals, structure, decisions, open work and completed items, without replaying old chats.
- **Active curation:** `memory_dream` consolidates scattered notes; `memory_link` explains the shortest evidence path between two memories and can mute a wrong edge.
- **Check before changing:** `memory_audit` is read-only inspection for duplicates, stale claims, missing evidence and privacy risks. You decide what changes.
- **Reversible by default:** Updates keep versions, and discarding a memory is not the same as destroying it. You can roll back a revision and inspect what was actually written.

## Quick start

**DSH users:** install `dsh-macro-memory` from the plugin marketplace, or run `npm i dsh-macro-memory` in the project environment, then reopen DSH. It starts remembering, recalling and keeping receipts without extra configuration.

**MCP hosts** such as Codex, Claude Code and Cursor:

```bash
npx -y dsh-macro-memory mcp
```

**CLI and local dashboard:**

```bash
npx -y dsh-macro-memory search "why did we choose this architecture?"
npx -y dsh-macro-memory ui        # local dashboard, bound to 127.0.0.1 only
```

Store one lesson and ask for it again:

```js
memory_remember({
  content: 'Check the proxy settings before a release; otherwise push stalls without output',
  level: 'lesson',
  project: 'my-plugins',
  keywords: ['release', 'proxy', 'push'],
  importance: 3,
})

memory_search({ query: 'What should I check before a release?' })
```

The first time you open an unfamiliar workspace with memory, the plugin pauses at the trust gate. Once you trust the directory, send `/meow-trust` in DSH, or run `npx -y dsh-macro-memory trust "/path/to/project"`. See the [operations guide](docs/OPERATIONS.md).

## Local by default. Clear by design.

- **Your memory stays on your machine:** one SQLite store per workspace. The star map, versions, injection ledger, snapshots and health checks work around it. This is a local single-writer tool, not a cloud sync service.
- **Seven layers with distinct jobs:** `soul`, `user`, `rules`, `fact`, `lesson`, `topic` and `project` cover working agreements, user preferences, rules, facts, lessons, topics and project context.
- **Sensitive data stays out of ordinary memory:** Macro Memory is not a password vault. Do not store passwords, tokens or private keys as knowledge entries.
- **Redaction when you want it:** `redactMode` offers off, mark and mask modes for content-tool replies. It defaults to off and only changes the returned copy; stored text stays intact. Passwords, tokens and private keys still do not belong in ordinary memories.
- **Bounded and recoverable:** revisions are kept; before restoring, stop writes, take a backup and compare read-only. If something looks wrong, start with the [operations guide](docs/OPERATIONS.md), not with deleting the database or restarting the whole DSH process.

## Install and data locations

| Surface | Install | Data location |
| --- | --- | --- |
| **DSH plugin** | Marketplace or `npm i dsh-macro-memory` | Windows `%DSH_HOME%\macro-memory`; macOS / Linux `~/.dsh/macro-memory` |
| **MCP** | `npx -y dsh-macro-memory mcp` | Standalone data directory or an explicitly selected workspace |
| **CLI / single-file binary** | Homebrew, Releases or npm | Windows `%APPDATA%\macro-memory`; macOS `~/Library/Application Support/macro-memory`; Linux `$XDG_DATA_HOME/macro-memory` |

Homebrew: `brew install hanhan9999999999999999999/tap/macro-memory`. Releases include single-file binaries for Windows, macOS and Linux, with checksums.

All three desktop platforms use the same DSH installation convention: the package lives under `profiles/<profile>/node_modules` and is loaded by the host. On macOS, DSH's `app.asar` is integrity-checked and Macro Memory does not modify the host bundle. Other hosts do not receive DSH's session hooks automatically; call `memory_dream` manually or schedule curation. See the [documentation map](docs/README.md) for host-specific details.

## Measured, not guessed

Same machine, same frozen corpus, only the subject under test changes. Definitions, limitations and reproduction steps are in [Evaluation claims](docs/EVAL-CLAIMS.md).

| Metric | Current reading | Notes |
| --- | --- | --- |
| Resident guide | **1,279 characters** | Fixed guide each turn; excludes recalled entries |
| Local retrieval | **p50 2.9 ms** | 1,200-entry store, frozen corpus |
| Self-verification | **239 self-test probes / 10,695 executable assertions** | Run with `node tools/check-all.mjs` |

The source tree currently covers 239 probe scripts and 10,695 executable assertions (including one assertion from the root verifier). Run affected probes during daily work; reserve the full suite for milestones and the [release guide](docs/RELEASE.md) for publishing. Historical scores stay in the [changelog](docs/CHANGELOG.md) and do not replace current readings.

## Learn more

- **Use it in depth** → [Operations](docs/OPERATIONS.md) · [Documentation map](docs/README.md)
- **See how it works** → [Architecture](docs/ARCHITECTURE.md) · [Security boundaries](docs/SECURITY.md) · [Evaluation claims](docs/EVAL-CLAIMS.md)
- **Contribute** → [AGENTS.md](AGENTS.md) · [Contributing](docs/CONTRIBUTING.md) · [Testing](docs/TESTING.md) · [Releases](docs/RELEASE.md)
- **Report a problem** → include the version, host, reproduction steps and redacted receipts. Keep the database; start with [operations](docs/OPERATIONS.md).

```bash
node verify.mjs                    # entry points, tool surface, docs and structural invariants
node tools/check-all.mjs           # milestones only: all probes and baselines
node tools/check-release.mjs       # publishing only: release-surface checks
node tools/skeleton.mjs --check    # generated skeleton matches source
```

## License and acknowledgements

Macro Memory combines the local memory engine from `meow-memory` with the star map and panels from `dsh-memory-nebula` into one experience. Third-party components, versions and licenses are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) and [vendor/VENDOR.json](vendor/VENDOR.json). The project is released under the [MIT License](LICENSE).

If it saves you from explaining something twice, a star is appreciated. If something gets in your way, tell us the scenario.
