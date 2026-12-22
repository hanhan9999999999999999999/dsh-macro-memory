# 宏记忆 · Macro Memory

[简体中文](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/README.md) · [English](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/README.en.md)

**让 coding agent 记得住，也说得清为什么记。**

宏记忆是给 coding agent 的本地优先长期记忆层：把值得留下的偏好、事实、决定和教训写进本地 SQLite，下一轮按需召回，再把每一次「为什么进来、为什么落选、花了多少字符、被谁改过」写进可查的账。

**10 个统一 `memory_*` 工具 · 1,279 字符常驻手册 · 检索 p50 2.9 ms · 每个工作区一份本地库 · DSH / MCP / CLI 共用一套内核。**

![version](https://img.shields.io/npm/v/dsh-macro-memory?color=3BAEF0) ![downloads](https://img.shields.io/npm/dm/dsh-macro-memory?color=3BAEF0) ![license](https://img.shields.io/npm/l/dsh-macro-memory?color=2BD9C3) ![node](https://img.shields.io/badge/node-%E2%89%A524-0B1B2B) ![mcp](https://img.shields.io/badge/MCP-2025--06--18-3BAEF0) ![platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-2BD9C3) [![awesome-dsh-plugin](https://img.shields.io/badge/awesome--dsh--plugin-listed-2BD9C3)](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)

当前版本 **0.80.0** · [变更记录](docs/CHANGELOG.md) · [评测口径](docs/EVAL-CLAIMS.md) · 一条命令试：`npx -y dsh-macro-memory mcp`

| 版本 | 0.80.0 |
| --- | --- |
| 运行时 | Node.js ≥ 24（DSH 插件或独立 CLI / MCP） |
| 许可 | MIT |

![宏记忆：记得住，也说得清为什么记](docs/images/hero.png)

> **如果它替你省下过一次「再讲一遍」，点个 ⭐ 让下一个人也能找到它。** 哪里不顺手，直接开 issue 说场景；好的记忆系统是在真实使用里长出来的。

## 三分钟看懂

不想先读长文？下面五张图依次回答：**它给我什么入口、一轮里做什么、东西放在哪、秘密怎么守住、凭什么说没白花上下文。**

### 1. 十个工具，一张清晰的工具箱

![十个 memory_* 工具按写入、查读、组织、运维分组](docs/images/tools.png)

模型不需要记十几个插件名，只认识一组 `memory_*`：

- **写入**：`remember` 记住，`update` 修订；写正文、状态、范围、关键词和证据都走这两个入口。
- **查与读**：`search` 先给命中卡片与原文摘录，证据不足才自动补星图；`read` 默认给摘录、指定章节或段落，需要精确原文时用 `mode:"full"` 展开；`graph` 沿星图找邻居与证据链；`project` 一屏读项目决策、待办和进度。
- **组织**：`link` 连边、断错边、解释路径；`dream` 在你掌握的节奏里巩固、去重、封存。
- **运维**：`admin` 查注入账、预算、体检、快照与恢复；`audit` 只读排查过期、可疑连接与隐私风险。

### 2. 一轮对话，记忆只做四件事

![取候选、过闸、注入、落账四步流程](docs/images/memory-flow.png)

1. **取候选**：先按关键词、重要度和时间做本地打分；证据弱、全过期或零命中时再补星图邻居；共现扩词只学你自己的 `keywords`。
2. **过闸**：`literal` 给原文命中加分，`floor` 挡掉分数不够的，同话题和 `margin` 再防噪声。
3. **注入**：一段 1,279 字符常驻手册，加上按字符预算挑出的本轮条目；预算固定，不随库变大。
4. **落账**：哪几条进来、各占多少字、谁被挡下、为什么——用 `memory_admin(action="inject")` 就能回查。

本地检索不调用额外模型；召回快，也不把整座记忆库倒进上下文。

### 3. 一份真库，三个入口

![DSH、MCP、CLI 共用 createMacroEngine 与 SQLite 记忆主库，星图和账本是旁证](docs/images/architecture.png)

主库是工作区里的 SQLite，七层按用途分工；DSH 插件、MCP 宿主和 CLI 复用同一套 `createMacroEngine`、10 个工具与权限契约。**换宿主不换记忆，也不换另一套规则。**

星图是可重建的索引，版本、注入账、快照和体检是解释「发生了什么」的旁证。主库始终是正文与状态的唯一真相；星图空只说明还没连线，不等于记忆丢了。

### 4. 可以共享工作区，不必共享私密

![共享工作区事实可协作读取，个人 private 只给原主人；显式私密写入、版本继承与协作边界](docs/images/privacy.png)

- **写入有边界**：显式 `private` 只并入调用者自己的条目；别人已有同文，也另存自己的私密副本。
- **更新不丢归属**：版本号变化另存新行时，原归属与可见范围随之继承，`last_editor` 记实际写入人。
- **共享不等于交出所有权**：其他执行者可以补充公开事实，但不能借合并收窄或放宽原主人的范围；他人的 `private` 不进你的候选、正文、画像或检索结果。

这些规则落在存储与工具层的判断里，不靠提示词自觉。

### 5. 每次进上下文，都能对账

![注入账示意：最近多少轮注入、挡下多少、每轮多少字与落选原因](docs/images/token-budget.png)

*面板示意，实际数字来自你自己的工作区。*

「它到底记住了吗、为什么没召回、是不是白烧上下文？」不必猜。三本账分别回答：

| 你想知道 | 入口 | 能看到什么 |
| --- | --- | --- |
| **存了什么** | `memory_search(mode="list")` · `memory_admin(action="stats")` | 七层条目、项目分布、状态与体量 |
| **这轮用了什么** | `memory_admin(action="inject")` · `action="why"` | 注入与落选流水、每条进入原因、来源和版本 |
| **成本花在哪** | `memory_admin(action="cost")` · `action="budget"` | 每轮字符额度、截断与收紧情况、历史成本 |

三本账来自实际落库和运行时记录，不是模型事后编的总结。

## 它擅长什么，边界在哪

**值得用**：长期项目里反复交代的约定、跨会话踩过的坑、多人格的 agent 协作、需要解释「这条结论从哪来」的本地知识，以及不愿把记忆交给外部托管服务的场景。

**边界也明确**：

- 只记 **agent 或你写入的记忆条目**，不索引整个代码库；它不是代码 RAG，也不替代仓库文档。
- 是**本地单写者**：同一份库由当前宿主写入，不做多机器实时同步或云端多人协作。「共享」指同机、同库内按所有者隔离的可见范围。
- **不替用户决定什么值得记**：写入由 agent 或你发起；它负责规范化、合并、隔离、召回和解释，不把普通聊天自动录成完整会话备份。
- 语义向量与重排是**可选增强**；装不上会退回词法检索并说明原因，核心记忆不依赖额外模型服务。

## 60 秒上手

**DSH 用户**：在插件市场安装 `dsh-macro-memory`，或执行 `npm i dsh-macro-memory`，重启 DSH。无需配置，插件即开始记录、检索和落账。

**MCP 宿主**：

```bash
npx -y dsh-macro-memory mcp
```

把 Codex、Claude Code、Cursor 等支持 MCP 的宿主指向它即可；没有 MCP 的 agent 也可以通过 CLI 或核心库调用。第一次写入、检索和读取：

```js
memory_remember({
  content: '发版前先清空 http_proxy，否则 git push 会十分钟零输出',
  level: 'lesson',
  corrected: true,
  project: 'my-plugins',
  keywords: ['git push', '代理', '假死', '发版'],
  importance: 4,
})

memory_search({ query: 'push 卡住怎么办', budget: 800 })
memory_search({ mode: 'list', project: 'my-plugins', status: 'active', sort: 'recent', k: 20 })
memory_read({ id: '0mww…', neighbors: 6, budget: 1200 })
```

也可以直接用命令行：

```bash
npx -y dsh-macro-memory search "push 卡住怎么办"
npx -y dsh-macro-memory read <id>
npx -y dsh-macro-memory ui        # 本地管理界面，只监听 127.0.0.1
```

### 新工作区不自动启用？先看信任门

记忆写入工作区里的 `.dsh-meow/`。第一次遇到带记忆的陌生项目时，插件会先暂停该工作区的自动注入和后台巩固；确认这是你信任的目录后，在 DSH 对话框发：

```text
/meow-trust
```

也可以提前信任目录，DSH 与 CLI/MCP 共用这份名单：

```bash
npx -y dsh-macro-memory trust "/你的/项目目录"
```

信任后如果仍没注入，依次核对工作区路径、`/meow-trust` 的状态和 [操作手册](docs/OPERATIONS.md)；不要先删库。其他宿主不会自动收到 DSH 的会话钩子，需要手动调用 `memory_dream` 或用自己的定时任务安排整理。

## 七个记忆层，怎么分工

七层不是七套库。它们只是一张 SQLite 表里的分类与默认范围，合起来一套检索和治理：

| 层 | 记什么 | 默认范围 |
| --- | --- | --- |
| `soul` · `user` | AI 的长期做事方式、关于用户的稳定信息 | `private` |
| `rules` | 明确要求、约束、红线 | `workspace` |
| `project` · `fact` · `topic` | 项目脉络、具体事实、来龙去脉 | `workspace` |
| `lesson` | 踩过的坑、可复用做法与纠正 | `workspace` |

默认范围只是默认值，显式范围与所有者隔离优先。`remember` 会把相似信息合并、关键词和重要度取并集；`update` 有版本留底、可按 `as_of` 回看、可 `restore`。状态分 `active / stale / archived`：作废与取代都不等于删除，旧结论仍是史证。

## 十个工具，各管一段

| 工具 | 你什么时候用 |
| --- | --- |
| `memory_remember` | 新事实、偏好、教训、项目背景；支持纠正标记、文档来源、显式到期、项目与主题归属。 |
| `memory_update` | 修订正文、追加、整段替换、改重要性或关键词、调整范围、设 `stale/archived/active`、回退旧版。 |
| `memory_search` | 日常召回入口；支持列表浏览、时间切片 `as_of`、邻居上下文、预算和解释开关。 |
| `memory_read` | 默认按需给定位摘录或章节，可切 `mode:"full"` 展开全文；同时查相邻记忆、来源、版本沿革、取代链和蓝图位置。 |
| `memory_graph` | 看焦点、树、邻居和证据链；给出可打开的星图深链。 |
| `memory_project` | 一屏看项目画像、结构、决策、待办、进度与操作记录。 |
| `memory_link` | 固化、断开、静音错误边，查两点的最短证据路径。 |
| `memory_dream` | 预览或执行巩固、去重、封存与整理；后台运行可由用户插话暂停并续做。 |
| `memory_admin` | 只读看账 + 显式运维：`stats`、`why`、`inject`、`cost`、`budget`、体检、快照与恢复。 |
| `memory_audit` | 只读诊断：重复、同题旧账、超重、孤立、过期、可疑连线、隐私与项目别名。 |

完整参数以运行时工具 schema 为准；DSH、MCP 和 CLI 走同一套实现。

### 写进去的记忆，改得动也退得回

- **规范化与合并**：正文先规范空白；相似内容可补充关键词和重要度。仅元数据变化，不重算槽位、不刷新内容指纹时间，也不重新生成用户已清除的到期提醒。
- **版本可回退**：`memory_update({ id, restore: 1 })` 回到上一版；重复回退同一有效正文是空操作，不虚报「已更新」。版本号变化另存新行时，归属与可见范围跟着新行走。
- **显式到期**：`expires_hint` 可写日期或「已不适用，请在到期后复核」之类的说明；显式设置优先于从正文推断。到期提醒是帮助你复核，不会偷偷删掉旧记忆。
- **证据可核对**：支持 `verified` / `disputed` 与 `ref`；自动证据随真实正文变化重新评估，显式证据可独立补充。敏感内容入库时记入旁路账，不把密钥抄进回执。
- **出口可脱敏**：`redactMode` 提供 `off`（默认）、`mark`（标记命中）与 `mask`（遮蔽）三档，覆盖全部统一工具的最终文本和返回值；库内原文不改，规则命中仍可能有误报或漏报，密钥不应作为普通记忆主动写入。
- **工具面有预算**：10 个统一工具经宿主投影后的 schema 合计 **21,095 B**，并有探针持续核对文档、市场说明与实测一致。

## 项目脉络、星图与蓝图

### 项目不是文件夹名那么简单

`project` 把跨会话的项目决策、待办、进度与操作记录聚成一个视图；`memory_search` 仍能按项目、层级、状态、天数精确过滤。星图是辅助索引：它让关联可见，但不会替代主库对正文、权限与状态的判断。

### 把结构画出来，再显式发布

星图里的「蓝图」是一棵可编辑的树：先写草稿、排父子、从现有记忆里选挂载节点，再点「发布到星图」。**草稿只在旁路，不参与召回；发布要确认，发布后的节点才是普通记忆。**发布预览会说明将新建、更新、挂载多少条；发布历史支持回滚，更新冲突的条目会跳过，不静默覆盖你在发布后继续改的内容。

星图的展示、交互与蓝图属于 `dsh-memory-nebula`；正文与状态仍由 `meow-memory` 主库管理。两块面板是同源静态页面，不占模型上下文，也不进工具 schema。

## 三种入口，同一套能力

| 入口 | 怎么用 | 得到什么 |
| --- | --- | --- |
| **DSH 插件** | 市场安装或 `npm i dsh-macro-memory` | 10 个 native 工具、常驻注入、后台 dream/reflect、面板、`/dream` 与 `/meow-trust` |
| **MCP** | `npx -y dsh-macro-memory mcp` | 10 个工具与 `instructions` 注入；支持 stdio JSON-RPC 2025-06-18 等版本 |
| **CLI / 单文件二进制** | `macro-memory search/update/read/ui…`；或从 Releases 下载对应平台 | 脚本、CI、本地查询和没有 Node 的机器 |

Homebrew 用户可 `brew install hanhan9999999999999999999/tap/macro-memory`；Release 提供 Windows、macOS、Linux 单文件二进制与校验和。各宿主的接入方式与限制见 [文档地图](docs/README.md) 与 [操作手册](docs/OPERATIONS.md)。

### 人也能直接维护

```bash
macro-memory injection                              # 看模型本轮实际收到的常驻手册
macro-memory ambient --chars 600                    # 预览消息尾部的现状快照
macro-memory update <id> --append "补充一句"       # 追加内容
macro-memory update <id> --restore 1                # 回退上一版
macro-memory forget <id> --stale                    # 标为做完；不是删除
macro-memory stats --json                           # 库与星图分开统计，脚本可读
```

`forget` 默认作废而非物理删除，需要时能 `update --status active` 恢复；恢复旧库前先遵循 [运维手册](docs/OPERATIONS.md) 的停写、备份、只读比对流程。

## 安装与数据放在哪

Node.js ≥ 24（使用内置 `node:sqlite`）；无强制原生插件，无 install 脚本。

| 场景 | 位置 |
| --- | --- |
| DSH 记忆库 | `<DSH_HOME>/storages/meow-memory/.dsh-meow/memory.db`，每个工作区一份 |
| DSH 插件数据 | Windows `%DSH_HOME%\macro-memory`；macOS / Linux `~/.dsh/macro-memory` |
| 独立 CLI / MCP | Windows `%APPDATA%\macro-memory`；macOS `~/Library/Application Support/macro-memory`；Linux `$XDG_DATA_HOME/macro-memory` |
| 覆盖独立使用目录 | 环境变量 `MACRO_MEMORY_HOME` |

Windows、macOS 与 Linux 使用同一套安装法：作为 DSH 插件装入 `profiles/<配置名>/node_modules`，由宿主加载；macOS 上 DSH 的 `app.asar` 带完整性校验，宏记忆不改宿主安装包，走 profile 插件安装面。需要独立使用时再装 npm 包或单文件 CLI，不需要管理员权限，也不依赖某个平台的 shell。数据默认只在本机，删工作区前先确认库在哪里、是否需要导出或备份。

## 性能与评测

同一台机器、同一份冻结语料，只替换被测对象；完整定义、限制和复算办法见 [评测口径](docs/EVAL-CLAIMS.md)。

| 项 | 实测读数 | 条件 |
| --- | --- | --- |
| 常驻注入 | **1,279 字符** | 每轮固定手册，不含按需召回条目 |
| 检索延迟 | **2.9 ms（p50）** | 1,200 条库，Windows 11 本机 |
| 冷启动首问 | **3.2 s** | 真库 2,660 条，含建表约 0.4 s |
| 批量写入 | **29 ms / 2,000 条** | 单事务；不适用于声称真实模型的端到端响应时延 |
| 召回质量 | 见评测口径 | LoCoMo 免费检索 bench；不把检索命中率包装成端到端任务成功率 |

| 自证项 | 当前读数 | 入口 |
| --- | --- | --- |
| 自证规模 | **237 支自检 / 10,653 条可执行断言** | `node tools/check-all.mjs` |

当前源码自检为 **237 支探针脚本、10,653 条可执行断言**（含根验证自身 1 条）。日常只跑受影响探针；全量入口留给里程碑，发版前按 [发布手册](docs/RELEASE.md) 验构建和发布面。

生成客户端 `lib/client.js` 当前为 **266,626 字节**，SHA-256 `cb402309bd7628b69c3a2b0567e2d00ca26f6249ae3e4cfed9130d86d3b6b99d`；由 vendor 源经 `node build.mjs` 生成，发布包包含同一份产物。

## 可靠性从哪来

- **一套真相**：SQLite 主库管正文与状态；星图与蓝图草稿在旁路，可以重建或按预览显式发布。
- **隔离与归属**：按 `private / workspace / global` 管读取与合并；新版本、同文合并和内部升级都保留原所有者的边界，实际编辑者另记。
- **不悄悄丢历史**：版本、取代链、作废与归档保留可追溯路径；体检查重复、旧账、孤岛、超重、过期与可疑连接，建议先审后改。
- **后台任务可恢复**：会话被打断时保留持久任务与原始报文，续做走同一条受控队列；排队后的委派钩子失败不会误释放已入队任务的租约。
- **记忆非安全保险柜**：敏感字段有脱敏与旁路记录，但这是本地 agent 工具，不应把密码、令牌或私钥当作普通知识主动写入。

## 常见问题

**它和代码 RAG 有什么区别？** 代码 RAG 找文件片段；宏记忆记的是跨会话仍有效的事实、偏好、决定、教训，以及它们为什么被召回或修改。

**记忆会越写越乱吗？** 有相似合并、同题冲突提示、版本取代、作废归档、体检建议和可回查看；所有权不同的共享条目不会被随意吞并或改边界。

**换到另一个编辑器还记得吗？** 同一套 core 可经 MCP/CLI 读取你的记忆目录，所以宿主能换；它是本机单写者，不是多机同步服务。

**要额外模型或向量库吗？** 不要。关键词、重要度、时间与星图邻居是核心召回；向量与重排为可选增强，失败会降级说明。

**出了问题先做什么？** 先别删库、别重启整个 DSH。查 [操作手册](docs/OPERATIONS.md) 的日志、状态与恢复清单；库里是历史，先备份与只读检查。

## 参与开发

```bash
node verify.mjs                    # 入口、工具面、文档与结构不变量
node tools/check-all.mjs           # 仅里程碑：全部探针与基线对账
node tools/check-release.mjs       # 仅发版：发布面检查
node tools/skeleton.mjs --check    # 生成骨架是否与源码同步
```

改动前读 [AGENTS.md](AGENTS.md) 与 [加入开发](docs/CONTRIBUTING.md)；了解 [架构](docs/ARCHITECTURE.md)、[安全边界](docs/SECURITY.md)、[测试方法](docs/TESTING.md)、[发布流程](docs/RELEASE.md)。完整文档地图在 [docs/README.md](docs/README.md)。遇到 bug，请附版本、宿主、可复现步骤与脱敏后的回执。

## 许可与致谢

宏记忆把 `meow-memory` 的本地记忆引擎与 `dsh-memory-nebula` 的星图/面板融合成一套体验。第三方组件、版本与许可见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) 和 [vendor/VENDOR.json](vendor/VENDOR.json)；项目许可见 [LICENSE](LICENSE)。
