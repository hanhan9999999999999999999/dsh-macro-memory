# 接手

本文写给刚接手这个项目的人。目标不是“读完所有文档”，而是两天内能安全地改一处、跑一遍、发一次。

先给结论：

- 这是一个融合层，不是从零写的记忆引擎；底层是 meow（记忆库）与 nebula（星图）。
- 你真正要维护的是“边界”：信任、版本、单写者、出口、注入预算。
- 代码量不小，但主路径只有一条：10 个工具 → bridge → engine → 两个引擎。
- 最容易踩的坑不是算法，是路径、编码、三棵树不同步、测试假绿。
- 先学会保命（备份/快照/不删），再学发版。

## 1. 第一天：建立地图

### 上午：读四份

1. [docs/README.md](README.md)：文档地图，知道什么该看、什么只是历史。
2. [ARCHITECTURE.md](ARCHITECTURE.md)：分层与一次调用的完整路径。
3. [DEVELOPMENT.md](DEVELOPMENT.md)：三棵树、编码、提交前检查。
4. [OPERATIONS.md](OPERATIONS.md)：数据在哪、出问题先看什么。

读的时候只记三件事：

- 数据正文在哪；
- 写路径经过谁；
- 出问题先跑哪条命令。

### 下午：跑起来

```bash
node --version
node verify.mjs
node tools/probe-core.mjs
node tools/check-all.mjs --only=probe-recall,probe-rrf,doctor
```

观察：

- 哪些通过、哪些跳过；
- `doctor` 报了几棵树、版本是否一致；
- 全量基线是多少（236 支 / 10,584 条，含根验证自身 1 条）。

然后做一次安全的读写：

```bash
node bin/macro-memory.mjs remember "测试：这是一条临时记忆" --project 全局 --keywords 测试,临时 --importance 1 --cwd <临时目录>
node bin/macro-memory.mjs search "临时" --cwd <临时目录>
```

不要用真实工作区做第一次写测试；用临时目录。

### 晚上：读代码主路径

按顺序读五个文件：

```text
lib/index.js                 装配与配置
lib/macro/tools.js           8 工具如何拼起来
lib/macro/bridge.js          调用如何执行/改口/脱敏
lib/core/engine.js           信任、版本、serve、读写
lib/macro/fusion.js          两路召回如何融合
```

不需要逐行读懂；先画出“谁调用谁”。

## 2. 第二天：做一次小改动

选一个低风险任务，例如：

- 修一条文档里的过期命令；
- 加一条阴性对照断言；
- 改一个错误信息的措辞；
- 给一个已有开关补“关闭时行为不变”的测试。

流程：

1. 读相关代码与测试；
2. 写一个会失败的断言；
3. 改代码让它通过；
4. 跑相关探针；
5. 跑 `check-all --only=...`；
6. 写清楚提交信息；
7. 请人评审。

不要第一天就改召回排序或存储 schema。

## 3. 必须知道的十件事

1. **Node ≥ 24**。低于 24，`node:sqlite` 直接挂。
2. **三棵树**：源树、阅读树、装机树；只改一棵等于没改或没生效。
3. **数据正文只在 `memory.db`**。星图、缓存、索引都可重建。
4. **单写者**。同一数据目录同时只能有一个写连接；serve 负责串行化。
5. **信任先于一切记忆操作**。工作区自带 `.dsh-meow/` 但本机未信任时，DSH 暂停注入、检索、整理、读写和全部 `memory_*` 工具（不是只挡写）；`/meow-trust` 或 CLI `trust` 才放行，立即生效、无需重启，已有数据不删除。看到只有「无需记忆/无需反思」而无解释时，先查信任状态。
6. **版本门只读**。库比代码新时，宁可不写，不可猜字段。
7. **导出必须无损**。条目、层专属字段、`read_count`、连线都要在。
8. **注入不改前缀**。每轮变化的内容不能进 system prompt 前缀，否则缓存每轮失效。
9. **脱敏只改出口**。库里的原文不变；默认关闭。
10. **断言数下降即红**。不要改基线来“修绿”。

## 4. 三条红线

### 4.1 不碰别人的进程与会话

- 不关闭/重启 DSH 主进程。
- 不结束别的会话、不清它的锁、不删它的日志。
- 需要重启才生效的改动，做完告诉用户，让用户自己重启。

### 4.2 不做批量删除

- 不用 `rm -rf`、`del /s`、`Remove-Item -Recurse` 一把梭。
- 需要删时先列路径、条数、体积、来源，再问人。
- 同步器只增改不删除；不要用镜像参数代替。

### 4.3 不把真实数据带进仓库

- 不提交真实 `memory.db`、导出文件、日志、token。
- 测试用临时目录与合成串。
- 文档里的路径用占位符，不写真实用户名/内网地址。

## 5. 常见陷阱

| 陷阱 | 表现 | 正确做法 |
| --- | --- | --- |
| 只改阅读树 | DSH 没变化 | `sync-trees --apply --target=inst`，由用户重启 |
| 用 PowerShell 写中文 | 乱码/BOM | 用编辑器或 node 脚本 |
| 用管道收子进程输出 | Windows EPERM | 临时文件 + fd |
| 测试断言恒真 | 永远绿 | 故意破坏一次，确认能红 |
| 只看 happy path | 线上仍错 | 加阴性对照 |
| 改召回不设开关 | 无法回滚 | 默认关闭，打开才生效 |
| 直接复制 `memory.db` | 丢 WAL 数据 | 用快照/导出，或三件套一起复制 |
| 手抄 sha256 | formula 装不上 | `gen-formula --sums` |
| 市场 commit 写 40 个 0 | 市场装不上 | 用真实 40 位 commit |
| 改历史文档当现状 | 后人误读 | 顶部加状态提示，指向当前文档 |

## 6. 关键文件速查

| 想改什么 | 先看 |
| --- | --- |
| 插件装配/配置 | `lib/index.js` |
| 工具定义 | `lib/macro/defs/*.js`、`lib/macro/tools.js` |
| 工具调用/改口/脱敏 | `lib/macro/bridge.js` |
| 内核/信任/版本/共享 | `lib/core/*.js` |
| 召回融合 | `lib/macro/fusion.js` |
| 每轮注入 | `lib/macro/neighbor.js`、`lib/macro/prompt.js` |
| CLI | `bin/macro-memory.mjs` |
| MCP | `lib/mcp/server.js` |
| 面板 | `lib/ui/server.js`、`lib/ui/page.js` |
| 测试入口 | `tools/check-all.mjs`、`tools/baselines.json` |
| 发版 | `tools/bump-version.mjs`、`tools/gen-formula.mjs`、`.github/workflows/release.yml` |

## 7. 第一次排障

选一个真实但低风险的问题，按这个顺序：

```text
doctor
  → stats
  → search 原问句
  → memory_admin(action="inject")
  → dream-debug.log
```

每一步写下：看到什么、排除什么、下一步看什么。不要在没看日志前猜原因。

## 8. 第一次发版（观察）

第一次不要独立发版，跟着做一遍：

1. 看 [RELEASE.md](RELEASE.md) 的清单；
2. 看 `bump-version --check` 的输出；
3. 看 `check-all` 的汇总；
4. 看 tag 与 workflow；
5. 看 `gen-formula` 的四个平台值；
6. 看 `check-release` 的五项。

重点不是操作，是知道“哪一步会拦住你”。

## 9. 一周目标

- 能独立跑全量并解释红在哪。
- 能改一个工具参数并补测试。
- 能判断一个问题是召回、注入、还是信任/版本。
- 能安全地做一次快照与恢复演练。
- 能说清楚三棵树的区别与同步顺序。

## 10. 判断你是否接住了

不看你能背多少命令，看四个场景：

1. 用户说“它不记得了”，你知道先跑什么、看哪三个地方。
2. 用户说“发个版”，你能列出从 CHANGELOG 到 `check-release` 的顺序。
3. 测试红了，你能判断是代码错、断言错、还是基线该更新。
4. 有人要删数据，你能先停下来列清单，而不是直接执行。

四个都能，基本接住了。

## 11. 出问题时找谁

- 代码/测试：看 `docs/INTERNAL.md` 的历史账本，搜关键词，找当时为什么这么改。
- 决策：看 [DECISIONS.md](DECISIONS.md)。
- 术语：看 [GLOSSARY.md](GLOSSARY.md)。
- 发版：看 [RELEASE.md](RELEASE.md)。
- 数据：先快照/导出，再动手；不要先删。

历史文档只用于理解“当时”，不要拿来当现状。现状以 `docs/ARCHITECTURE.md`、`docs/DEVELOPMENT.md`、`docs/TESTING.md`、`docs/RELEASE.md`、`docs/OPERATIONS.md`、`docs/SECURITY.md` 为准。
