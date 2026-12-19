# 宏记忆 · Macro Memory

[简体中文](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/README.md) · [English](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/README.en.md)

**让 coding agent 记得住，也说得清为什么记。**

对话一关，上下文清零：昨天定下的发布流程、上周踩过的坑、你说过「别再问第二遍」的偏好，下一轮全要重讲一遍。宏记忆是给 coding agent 用的本地优先长期记忆层：把值得留下的写进本地 SQLite，下一轮按需召回；同时把每一次「为什么被召回、为什么没被召回、花了多少字符、被谁改过」都写成可查的账。

**10 个统一 `memory_*` 工具 · 常驻注入 1,280 字符 · 检索 p50 2.9 ms · 每个工作区一份本地库 · 可接 DSH / Codex / Claude Code / Cursor / 任意 MCP 宿主。**

![version](https://img.shields.io/npm/v/dsh-macro-memory?color=3BAEF0) ![downloads](https://img.shields.io/npm/dm/dsh-macro-memory?color=3BAEF0) ![license](https://img.shields.io/npm/l/dsh-macro-memory?color=2BD9C3) ![node](https://img.shields.io/badge/node-%E2%89%A524-0B1B2B) ![mcp](https://img.shields.io/badge/MCP-2025--06--18-3BAEF0) ![platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-2BD9C3) [![awesome-dsh-plugin](https://img.shields.io/badge/awesome--dsh--plugin-listed-2BD9C3)](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)

当前版本 **0.76.0** · [CHANGELOG](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/CHANGELOG.md) · [评测口径](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/EVAL-CLAIMS.md) · 一条命令试：`npx -y dsh-macro-memory mcp`

![宏记忆](docs/images/hero.png)

> **如果它替你省下过一次「再讲一遍」，点个 ⭐ 让下一个人也能找到它。** 用着哪里不顺手，直接开 issue 说场景——门面的每一处改进都来自真实使用。

## 为什么选宏记忆

宏记忆不只让 coding agent 记住，还解决 **「敢不敢信它记住的东西」**——给 coding agent 的记忆加一层治理：

- **省上下文**：10 个统一工具替代 17 个零散工具，常驻手册只占 **1,280 字符**；本地检索 p50 **2.9 ms**，按需召回而不是把整库塞给模型。
- **说得清**：每轮注入都留账——哪几条进了、各占多少字、被哪道闸挡下；单条记忆能查首次写入、版本沿革、取代链、同题冲突与项目来源。
- **不容易脏**：七层 SQLite + 项目硬隔离 + 逐字重复合并 + 整段包含换代 + 到期提醒 + 版本留底 + 快照恢复；体检会把重复、同题旧账、凑数、超重、孤岛等问题列成清单。
- **不锁宿主**：DSH 插件、任意 MCP 宿主与 CLI 读同一套 core、同一份 schema、同一个本地库；换宿主不丢记忆。
- **本地优先**：默认只写本机 SQLite，不上传、不需要额外服务、零必需原生依赖；语义向量与重排是可选能力，装不上自动退回词法并说明原因。

## 宏记忆专注什么

**宏记忆的取舍很明确**：专注把记忆本身做成可观测、可追责的系统。你可以在面板与 `memory_admin` 里看到每轮注入、每条落选原因、每次整理和每份额度的账；库坏了有快照和只读比对，写错了有版本和取代链。

也把使用边界说清楚：

- 它只记 **agent 写下的记忆条目**，不索引你的代码库；
- 它是**单机单写者**，不做多人实时共享；
- 它**不替用户决定什么值得记**——写入仍由 agent 或你发起，它负责约束、合并、检索和解释。

## 目录

- [为什么选宏记忆](#为什么选宏记忆)
- [宏记忆专注什么](#宏记忆专注什么)
- [60 秒上手](#60-秒上手)
- [新工作区记忆暂停？发 `/meow-trust` 恢复](#新工作区记忆暂停发-meow-trust-恢复)
- [先看账：它记了什么、花了多少、为什么没记](#先看账它记了什么花了多少为什么没记)
- [它适合谁](#它适合谁)
- [它解决的四件事](#它解决的四件事)
- [工作方式](#工作方式)
- [十个工具](#十个工具)
- [项目与文档记忆](#项目与文档记忆)
- [人造记忆蓝图](#人造记忆蓝图)
- [三张对外面](#三张对外面)
- [接入任意 agent](#接入任意-agent)
- [安装](#安装)
- [性能与评测](#性能与评测)
- [可靠性](#可靠性)
- [边界与口径](#边界与口径)
- [常见问题](#常见问题)
- [技术规格](#技术规格)
- [参与开发](#参与开发)
- [文档](#文档)
- [许可与第三方](#许可与第三方)

---

## 60 秒上手

**DSH 用户**：在市场安装 `dsh-macro-memory`（或执行 `npm i dsh-macro-memory`），重启 DSH。无需配置，插件即开始记录、检索和落账。

**MCP 宿主**：

```bash
npx -y dsh-macro-memory mcp
```

第一次写入、检索和读取：

```js
memory_remember({
  content: '发版前先清空 http_proxy，否则 git push 会十分钟零输出',
  level: 'lesson', corrected: true, project: 'my-plugins',
  keywords: ['git push', '代理', '假死', '发版'],
  importance: 4,
})

memory_search({ query: 'push 卡住怎么办', budget: 800 })
memory_search({ mode: 'list', project: 'my-plugins', status: 'active', sort: 'recent', k: 20 })
memory_read({ id: '0mww…', neighbors: 6, budget: 1200 })
```

不需要先建库，也不需要写 schema。DSH 插件直接用宿主库；独立 CLI / MCP 第一次 `memory_remember` 会在当前工作区建库。之后的检索、项目画像、星图和快照都从这一份库读。

## 新工作区记忆暂停？发 `/meow-trust` 恢复

**DSH 里如果记忆像“消失”了、没有注入，或整理/反思没有任何反应，先看这一条。** 当工作区里已经有 `.dsh-meow/`（例如从别的目录复制、换机器、旧项目自带或已有别人的记忆库），而这台机器还没信任该路径时，插件会把它当作**未信任的外部记忆库**：记忆注入、检索、整理、写入以及全部 `memory_*` 工具都会暂停。界面可能看起来像是“没有记忆”或只回「无需记忆/无需反思」；**已有数据不会因此删除**。CLI / MCP 引擎在未信任工作区同样拒绝读写。

确认这是自己的项目后，在 DSH 输入框直接发送：

```text
/meow-trust
```

立即恢复，无需重启，也不需要重导数据。CLI / MCP 用户执行 `node bin/macro-memory.mjs trust --cwd <workspace>`（或 `npx -y dsh-macro-memory trust "<workspace>"`）；两边共用同一份信任名单。对不认识的仓库不要信任；把 `.dsh-meow/` 移走或换一个干净工作区即可保持停用。

插件会在未信任提示里要求助手先用一条回复告诉用户怎么恢复。如果只看到「无需记忆/无需反思」却没人说明原因，先检查工作区是否处于未信任状态；确认是自己的项目就发 `/meow-trust`。细节见[安全](docs/SECURITY.md)的信任门与[运维](docs/OPERATIONS.md)的 3.1 节。

## 先看账：它记了什么、花了多少、为什么没记

很多人装上后只看到 `memory_*` 工具，以为没有地方看历史。其实三本账都能直接翻：

1. **看全部记忆（不只是这次命中的）**

   ```js
   memory_search({ mode: 'list', status: 'all', sort: 'recent', k: 50, offset: 0 })
   ```

   `mode:'list'` 就是按库浏览、不做关键词检索；`status:'all'` 把 stale（退位）和 archived 也列出来，`project` / `level` / `days` 可硬过滤，`k` 最大 50，回执头部会写「共 N 条，第 x–y 条」，按 `offset` 翻页即可看完整历史。

2. **看每一轮注入账，以及它为什么没进来**

   ```js
   memory_admin({ action: 'inject', limit: 20 })
   memory_admin({ action: 'why', id: '0mww…' })
   ```

   注入账逐轮列出带进去的记忆、各占多少字，以及落选原因（`literal` / `floor` / `margin` / 窗口 / 错边 / 等预算）；`why` 查一条记忆的首次写入、召回次数、版本沿革、取代链与同题冲突。DSH 侧边栏的「宏记忆」面板里也有「注入账」页，「宏记忆 · 星图」里能看记忆之间的连接与路径。

3. **看额度、成本与逐条花费**

   ```js
   memory_admin({ action: 'inject_budget' })
   memory_admin({ action: 'budget' })
   memory_admin({ action: 'cost' })
   ```

   `inject_budget` 看五段运行时额度的默认值、当前覆盖与生效值；`budget` 看逐条记忆的注入额度账（估算与 `dream-debug.log` 实测对账）；`cost` 看最近工具调用的参数 / 结果字数、耗时与成功率。`inject` 在 `injectLeverage` 开启时还会追加「最划算 / 白花」条目。注入账按**真实字符数**记录（常驻手册 1,280 字符，约 0.4K token；具体 token 随模型分词器而异），不会拿估算值冒充实测。

## 它适合谁

**适合**

- 长时间运行的 coding agent：跨会话记住项目约束、踩过的坑、发布流程和用户偏好。
- 多项目工作区：项目过滤是硬过滤；项目之间的记忆不会因为星图扩散混在一起。
- 需要审计的团队：每轮注入、每条落选、每次整理都有账；库坏了有快照和只读比对。
- 本地优先的使用者：数据默认只落在本机 SQLite，不上传；只有显式开启中文重排模型自动下载时才会联网取模型。

**不适合**

- 需要云端同步或多人实时共享的记忆库。它是单机、单写者模型。
- 把整个代码库或文件系统当知识库全文检索。它记的是 agent 写下的记忆条目，不是任意文件索引。
- 希望完全自动地替用户决定“什么值得记”。写入仍由 agent 或用户发起；插件负责约束、合并、检索和解释。

## 它解决的四件事

| 问题 | 做法 | 结果 |
| --- | --- | --- |
| 上下文窗口有限，聊到后面忘了前面 | 七层库 + 本地检索 + 星图邻域；按关键词、重要度、时间打分 | 够格的条目进上下文，久未命中的条目仍可被重新召回 |
| 记忆会过期、会冲突、会越写越脏 | 层级与项目约束；逐字重复合并；整段包含时就地换代；`expires_hint` 到期提醒；体检列同题旧账 | 旧版留底但不删除；过期只降权、不伪装成现状 |
| 记忆是黑盒，不知道它为什么进、为什么没进 | 每轮落账：进了哪几条、各多少字、被哪道闸挡下、最近分数多少 | 用 `memory_admin` 和面板能复盘的判断过程 |
| 多个宿主、多个记忆插件各说各话 | 10 个统一工具、一份常驻手册、MCP / CLI / DSH 同一份 core | 旧工具名不进入宿主；换宿主不换库、不换 schema |

## 工作方式

![一轮四步](https://raw.githubusercontent.com/hanhan9999999999999999999/dsh-macro-memory/main/docs/images/memory-flow.png)

**① 取候选**　本地检索（无 LLM 参与）+ 星图邻域 + 共现扩词。1,200 条库 p50 为 2.9 ms，重复问句不重拼索引。

**② 过闸**　四道闸各管一段，挡下即记原因：

| 闸 | 管什么 | 挡下时的账 |
| --- | --- | --- |
| 字面兜底 | 只对上单个虚词（「的」「了」）不算命中 | 整轮不注入，记 `literal` |
| 分数线 | 换说法的问题自动降档（真问句走 0.21 的线） | `floor` + 最近分数，提示补 keywords |
| 同话题 | 不在本轮话题内不占名额 | 不记落选，不是被分数挡的 |
| 陪跑线 | 不到第一名 ×0.2 的不进入 | `margin`，说明与第一名的差距 |

**③ 注入**　常驻手册 + 命中条目，按字数挤压而非按条数堆叠；单条上限与会话预算双层保险，每轮总额可调。

**④ 落账**　`picks=` 记录每条真实字数，`drops=` 记录五种落选原因，面板据此给出对策。

![注入账](https://raw.githubusercontent.com/hanhan9999999999999999999/dsh-macro-memory/main/docs/images/token-budget.png)

## 十个工具

工具面固定为 10 个 `memory_*`。写入、检索、读取、组织、整理、审计各有入口；参数写错不会静默变成「库里没有」，枚举不识别、数字越界、id 冲突都会当场说明。

### 写入与修改

**`memory_remember`** — 记一条：内容、层级、项目、关键词、重要度。同一篇长文拆成多条时用 `docId` 归组，`docTitle` 只负责显示；只给标题、不给 id 会明说它不生效。逐字重复自动合并；同一件事的旧版被新版整段包含时就地换代（旧正文留底），被包含则保留更全的那条；有截止时间的给 `expires_hint`。要留住原话，可加 `source_quote`（原文逐字摘录，≤200 字）与 `source_ref`（出处位置，如 `会话 id msg-7`）；写入时连同正文指纹（sha256 前 12 位）记进 `memory_anchors` 旁表，`memory_update` 改写正文后刷新指纹、保留原话。可选 `evidence_level`（`reported` agent自报 / `candidate` 待证候选 / `verified` 已核验 / `disputed` 已被反驳或纠正）与 `evidence_ref`（≤240 字依据）；不填时新 fact 等默认自报、新 lesson 默认候选，后两级必须附依据。它记录的是声明的证据等级，并非独立认证；旧条没有证据记录时不冒充已核验。

**`memory_update`** — 改内容、状态、关键词、项目归属或重要度。`patch` 改一句（`{find, replace}`，find 必须唯一命中），`append` 补一段，`restore` 退回上一版；`expires_hint` 改到期日，`none` 清除。改完的旧正文会留底，改短超过三成默认拦下。可单独给 `evidence_level` / `evidence_ref` 升级、标被反驳或补依据，不改正文与 `updated_at`；只改关键词、状态等元数据时证据记录不动；改正文却没声明新等级时，旧核验自动失效并回到默认等级，回执会明确说明。新证据与日志写入 SQLite 旁表并绑定正文指纹，覆盖导入同 id 会清掉旧证据。

### 检索与阅读

**`memory_search`** — 检索：本地打分 + 星图扩散。`mode=graph` 只看关联，`bridge` 找强相关未读，`similar` 找相似条目。`mode=list` 不按关键词排序，而是按条件浏览：`project` / `level` / `status` / `days` 是硬过滤（`status` 默认 active、`level` 默认七层全要），`sort` 可选 `recent` / `created` / `importance`，`offset` + `k` 稳定翻页（默认 20、上限 50）；不收 `query`，也不碰检索、星图和预计算缓存。`docScope`（文档 id 或标题，大小写不敏感）只取这一篇：不带 `query` 按写入时间列整篇，带 `query` 在篇内按相关度排；整篇不受 `k` / `min_rel` / `band_keep` / `dedupe` 裁剪（上限 50 条）。`pack` 把同一段对话里相邻的几条并成一块；`as_of` 回溯某一刻，只返回当时生效的版本；长条目（>400 字）默认给 60–84 字摘要并标 `abstracted`，全文用 `memory_read`。`project`、`level`、`status`、`days` 是硬过滤，星图扩散也只保留同项目、同层级、同状态、同时间窗的节点。配置 `precomputed=on` 后，同一个本地问句 30 天内问满 3 次，下一次直接返回缓存并标 `cached`；任一命中条目更新/归档、或 `dream` 封存一轮就立即失效；默认关。

**`memory_read`** — 读全文并带出邻居（`neighbors=0` 可关）；给预算时只砍邻居，正文不截断；写着到期日会附一句提醒。读到退位条目会给出该去读哪一条；读到历史材料会说清「结论已经收进哪一条」；写入时留了原文锚点就印一行 `📌 原文锚点：位置 … · 原文「…」`，并印 `🔒 正文指纹 …（与宏层写入时一致）`——有人绕过工具直接改了库里的正文，会变成 `⚠ 正文指纹对不上` 并给出两个哈希（该条没记过指纹的旧条不印）。有证据记录时另印证据等级与依据：自报和待证候选会说明尚未核验或先当线索，被反驳的会提醒别再当现行结论；证据只对写入时的正文指纹有效，绕过工具改正文后会明确显示“证据记录已过期”。旧条没有记录就不印等级，回溯历史版本时当前证据不替旧版作证，读侧不建库也不补写旁表。

**`memory_graph`** — 在会话里聚焦一条记忆：输入 `id`（完整 id 或至少 8 位的唯一前缀），返回正文、归属附注、父子树和星图邻居（`neighbors` 默认 6、范围 0–40；`0` 只给卡片与深链），并附可点击的星图深链 `/api/memory-nebula/app?focus=<id>`，点开后在现有「宏记忆 · 星图」面板定位并高亮这条记忆。与 `memory_read` 共用可见性边界，只读，不改库、不改图；星图未就绪时仍给卡片和深链，并如实说明邻居这次没取到。

### 组织与连接

**`memory_link`** — 手工连线、解释两条记忆的连接路径、静音自动连错的边。`action=path` 给出最短证据链；`fixDebt` 扫待补队列里的死链，能改指的改指、该摘的摘。

**`memory_project`** — 项目全景：默认顶部先给「项目画像」（定位 / 最近 / 已实现 / 版本线 / 待办 / 体检），再附 overview / structure / decisions / quotes / ops / todo 明细；`profile=false` 退回纯全景，`group` 只看一组；`group:"docs"` 按文档聚合（标题、id、条数、最近日期、前两条摘要）。传 `"*"` 或空串先列全部项目名与条数（active / stale 分开），名字对不上时给最接近的候选。

### 整理与运维

**`memory_dream`** — 整理本窗口：把这一轮建立与提取的记忆封存为跨会话记忆。配置 `relinkPass=on` 后，若待补连线队列非空，会在整理回执末尾自动跑一次死链修复（能改指的改指、该摘的摘）；默认关，队列为空不跑，修复失败不会覆盖整理结果。项目名归一默认开：整理后先存库快照，再按别名表把可证明同一项目的写法并到一个 `project`；`projectRepair=off` 可只整理记忆、不动项目名。

**`memory_admin`** — 运维面板：`home|stats|hygiene|sources|why|ingest|cost|inject|inject_budget|budget|suspect|snapshot|dream|links|projects|guide`。库位置、星图体检、记忆体检（含「同题旧账」）、来源、成本、注入账、额度、错边、快照与占地、待补连线都在这里；`why` 解释一条记忆从哪来、改过几版、有没有同题冲突；`projects` 给项目名归一的只读计划，`apply:true` 才按计划改库。

**`memory_audit`** — 只读审计：`scope=all|budget|links|graph|snapshot|secret`，一次最多报 `limit` 条。它不修任何东西，只把问题列成结构化 findings（`code / severity / evidence / suggestedTool / suggestedArgs / requiresConfirmation / verifyBy`），末尾固定给一段 `{readonly:true, findings:[…]}` 的 JSON；零条也照给。预算 JSON 坏了、注入连续贴顶、待补连线堆积、错边账压着、星图体检非零、该有快照却没有，都会各自变成一条带建议的 finding。`scope=secret` 是唯一往回看的一域：它按入库检测同一张规则表扫**已经写进库里的**正文，把「哪条记忆里躺着密钥」按 id 列出来（只报行号与类别，一个字都不回显），建议先去 `memory_read` 看一眼再决定要不要打码——写入那一刻的提示挡不住早先写进去的那些。同一域还看**第二个落点**：星图的蓝图草稿存在 `$DSH_HOME/memory-nebula/nebula.db`，发布那一刻才会写进记忆库，所以草稿里的密钥现在也会被点名（`secret_in_draft`，等级 medium；只扫本工作区、已删草稿不扫；未采纳的节点没有 `memory_read` 可读，建议里直接写「去面板改」）。执行仍归 `memory_admin` / `memory_link` / `memory_dream`，改完再审计一次即可对账。

`action="inject_budget"` 是运行时注入预算的调口：不给 `inject` 只读，给 `{"replay":4800,"reason":"…"}` 就写工作区 `.dsh-meow/inject-budget.json`，下一次构建立即生效，不用重挂 meow；`{"reset":true}` 只删这份文件，不碰库和配置。可调 `initial` / `replay` / `snapshot` / `project` / `written` 五段，子段不能大于 `replay`。`memory_dream` 在存在这份文件时会顺手念最近一次注入水位，但不自动改预算。

## 项目与文档记忆

项目名默认按可证明的写法归一：大小写、分隔符、开头的 `dsh-`、结尾的 `插件/plugin`、`macro/memory` 的中英写法在判定层合并，但不做语义猜测。不确定库里有哪些写法时，先用 `memory_project({project:"*"})` 看索引；写入口、查询和画像共用同一张别名表，`memory_admin({action:"projects"})` 给出每条 `before → after` 的只读计划，`apply:true` 才改库，`aliases:[{from:"宏记忆",to:"dsh-macro-memory"}]` 可补只有你知道的近名。别名表按工作区落在 `.dsh-meow/project-aliases.json`；改库前先存快照，只动 `project`，不动正文与更新时间。`memory_dream` 默认按同一张表收尾修复，`projectRepair=off` 可只整理记忆。索引抬头的条数是未归档总数，行内再把 active / stale 分开；项目全景只列 active，两个数字对不上时先看 stale 条数。

长文可以按文档归组，不必再把同一篇拆成互不相干的单条：写入时给同一 `docId`，检索时用 `docScope` 整篇取回。`docScope` 认 id 或标题（大小写不敏感）；没有 `query` 按写入时间列，有 `query` 在篇内按相关度排，篇外的记忆不会被混进来。整篇是「真的整篇」——`k`、`min_rel`、`band_keep`、`dedupe` 都不会把它裁短，只有 50 条硬上限。想看一个项目里有哪些文档，用 `memory_project({project:"my-plugins", group:"docs"})`，每篇带标题、id、条数、最近日期与前两条摘要：

```js
memory_remember({ content: '会议记录第一节……', docId: 'meeting-1206', docTitle: '12 月 6 日评审会' })
memory_search({ docScope: '12 月 6 日评审会' })        // 不带 query：按写入时间列整篇
memory_search({ docScope: 'meeting-1206', query: '风险' }) // 带 query：只在篇内排序
memory_project({ project: 'my-plugins', group: 'docs' }) // 项目里有哪些文档
```

项目画像不是另一份库，也不是模型生成的简介：它是每次调用时从当前 active 条目现算的**只读统筹视图**，不写库、不调模型，每行都带最短 id，可直接交给 `memory_read` 看全文。定位取最新 `overview`；最近优先 `ops`、再 `decisions`；已实现取 `structure` + `decisions` 的最近几条；版本线只认标题、正文开头或「发布 / 版本 / 修复 / release」之后的版本号，不会把 `§4.0.3` 这类章节号或「包版本仍 0.49.5」这种状态句当成迭代记录；待办只列 active，并报已完结条数；体检给 active 总数、分组计数和最近更新日。没有某一类就直说「还没记」，不编一句通顺的项目简介。

```js
memory_project({ project: 'my-plugins' })
// 【项目画像：my-plugins】
// 定位：给 DSH 写的小插件集合。 [0m...]
// 最近：0.4.0 发布前先清代理… [0m...]
// 已实现：
// - 结构 · 三个插件共用一个记忆库… [0m...]
// 版本线：
// - 0.4.0 · 发布：先清代理再跑 CI… [0m...]
// 待办：补 Windows 安装脚本 [0m...]；已完结 2 条
// 体检：active 12 条（决策 6 / 结构 2 / 运维 2 / 待办 2）· 最近 2026-12-05
// ↑ 画像之后接原来的分组明细；不想要画像传 profile:false
```

画像默认最多 1,200 字，超出时先压每行、再压条数，不会把半条 id 或半句正文卖成结论；`budget` 很紧时优先保住画像，明细会明说「被预算收掉」。`profile:false` 逐字回到旧的全景输出；指定 `group` 时只给该组，不显示画像；`budget=0` 仍是无上限的旧全量出口。

## 人造记忆蓝图

有些结构先在脑子里成形，再一条条变成记忆：一个项目分几层、每层挂在谁下面。星图页面的「蓝图」按钮打开一棵可编辑的树——左栏蓝图、中间画布、右栏节点检查器；标题、层级、重要性（只预填建议，人来确认）、项目、关键词、正文都在这里写。**草稿只存在星图的 sidecar 里，不参与任何召回**；点「发布到星图」并通过确认之后，节点才按七层结构写进工作区记忆库，父子边记在 `memory_tree` 旁表里。

发布后的节点就是普通记忆：`memory_search` 检得到，`memory_update` 改得动；`memory_read` 会多一行「蓝图树：第 N 层；父 …；子 N 条：…」，一条记忆被摆到多个位置时写成「父 A、B（2 个位置）」，高度取离根最近的那处；星图里也用粉色实线画出父子边（图例「蓝图父子」，不会被人手剪枝剪掉）。重复发布是更新不是重插，删中间节点时子节点上提一层；草稿输入停 700ms 自动保存，切节点或发布前会先把没到点的那次改动发出去。每次发布都会在蓝图信息栏里留一行台账：什么时候发的、一共写了几条、其中新建几条、更新几条（显示最近 5 次）。发布跨两个库：目标记忆库提交前后会落一份 `memory-nebula/publish-journal.json`，sidecar 提交失败时先当场回滚再补记；进程被杀也能在下次启动时按盘上证据补齐发布记录，只补记录、不重新插入记忆，所以不会重复建行。发布前还会校验 `dirName` 只能是工作区下的单段目录名，`..`、绝对路径、带分隔符的嵌套路径直接 400，不会打开或创建工作区外的库；Windows 保留设备名（`CON`、`NUL`、`COM1` 等，扩展名不救）、结尾点/空格和控制字符也一并拒绝，`conifer`、`console` 这类正常名字照常。万一目标库已提交、蓝图却被永久清掉，或 journal 字段不全，会改名为 `publish-journal.json.orphan-*.json` 留证，不再堵住后续发布；蓝图只是进回收站时仍会补记历史。永久删除只允许回收站里的条目，会按发布历史清掉这张图在各工作区 `memory_tree` 里的树边，但保留所有已发布记忆；目标库不存在或没有这张图的边就跳过；库被锁住/损坏时永久删除会被拒绝，蓝图留在回收站，等库可用后再删一次即可。

已有的记忆不必先复制进草稿：信息栏的「从记忆库收编」按标题或正文搜（搜的是当前工作区的记忆库），点一条就挂到选中节点下面。同一条记忆可以收编到两个不同的父下面，两张蓝图也能各挂各的；发布只替换本图上一次留下的树边，不会抢走别的图给它安排的位置。已经挂上的记忆还能在检查器里点「再挂一个位置」，选一个新父就直接多一处（候选里排除了自己、自己的下游和已经挂着它的父，服务端也会拒绝成环）。借来的节点正文归记忆库管，发布时只补 `memory_tree` 边，一个字都不改；原记忆哪天被删了，整批发布会拒绝并回滚，不会留下指向空处的树边。检查器顶部的「父节点」下拉可以整枝挪位置（不能挂到自己的子孙下面），画布上也可以直接把节点拖到另一个节点上换父，虚线粉框标出落点；节点多了用画布左上角的查找框，输入片段回车就能逐个跳过去；星图里看到一条记忆，详情里点「挂进蓝图」也能直接挂到某张蓝图的根层；同一层的先后用检查器的「↑ 上移 / ↓ 下移」或 Alt+↑/↓ 调，服务端会把整层重排成连续序号、不留空洞。换父与排序都只动挂法，正文一个字不受影响。

一张图画顺了，可以整张复制（副本标题自动加「（副本）」，借来的节点落成普通草稿，不会两张图抢同一条记忆的树边），也可以导出成 JSON 带走、在另一台机器导入（结构、层级、顺序、关键词、目标句都在，id 全换新；工作区留空，导入后自己选）。按发布之前先点「发布预览」：会新建几条、更新几条、挂几个位置、写几条树边，缺工作区或缺表都会先列出来，不用等按下去才报错。列表里悬停条目右上角的 ✕ 可以删掉不要的草稿，只删草稿，已经发布出去的记忆一条都不动。发布之后发现结构不对，信息栏底部的发布历史里每条记录都带「回滚」：树边按那次发布重建，那次新建的记忆归档、更新过的恢复原样，发布之后又被改过的条目跳过，不删任何记忆。

```text
星图面板 → 蓝图 → 新建蓝图（选工作区）→ 加根节点 → 加子节点 → 发布到星图
```

## 三张对外面

| 面 | 名字 | 用途 |
| --- | --- | --- |
| 工具 | `memory_*` 十个 | 模型侧唯一的记忆入口 |
| 命令 | `/dream`、`/meow-trust` | 立刻整理本窗口 / 查看改写信任名单 |
| 面板 | 「宏记忆」、「宏记忆 · 星图」 | 体检、来源、成本、注入账、快照、待补连线；星图可视化与证据链 |

面板是静态 iframe：不进请求前缀、不进工具 schema、不进常驻注入。

## 接入任意 agent

引擎装配从宿主中剥离，同一套工具、同一段注入、同一张星图可给任意 agent 使用，库位置不变。

| 接法 | 命令 | 适合 |
| --- | --- | --- |
| DSH 插件 | 市场安装 `dsh-macro-memory`，重启生效 | DSH 用户，面板与命令齐全 |
| MCP 服务器 | `npx -y dsh-macro-memory mcp` | Codex / Claude Code / Cursor 等支持 MCP 的宿主 |
| CLI | `npx -y dsh-macro-memory search "…"` | 脚本、CI、临时查询 |
| Homebrew | `brew install hanhan9999999999999999999/tap/macro-memory` | macOS / Linux，不希望记忆层依赖 Node |
| 单文件二进制 | 从 [Releases](https://github.com/hanhan9999999999999999999/dsh-macro-memory/releases) 下载 `macro-memory-<平台>` | 无 Node、无网络的机器 |

CLI 的 `search` 与 `memory_search` 同参：支持 `--mode`、`--id`、`--project`、`--level`、`--status`、`--days`、`--as-of`、`--context`、`--pack`、`--limit`、`--hops`、`--expand/--no-expand`、`--min-rel`、`--content-max`、`--band-keep`、`--dedupe`、`--rrf`、`--private-boost`、`--explain`；`--mode list` 不用查询，另认 `--sort` 与 `--offset`。带 `project / level / status / days` 过滤时仍沿星图扩散，但每个星图节点先按 `level + id` 回本地库核对，只保留同一项目（含全局归属）、同一层级 / 状态 / 时间窗的节点；核对不了就退回只查本地库，回执会说明。这样既不会把别的项目混进来，也不会把项目内的跨会话关联一刀砍掉。

`macro-memory injection` 打印常驻那段手册（L0），`macro-memory ambient [--chars N] [--json]` 打印每轮缀在消息尾部的现状快照（L0.5）——**就是真要进请求的原文**，附工作区、库在不在、开关、上限、有没有被截断与分层计数。想确认「模型到底被念了什么」，看这两条命令即可；空工作区跑 `ambient` 会明说「还没有记忆库」，不会替你建库。

写过的东西自己能改，不用回去求助手：`macro-memory update <id> --patch "旧句=>新句"`（可给多次，一次落库；整段换用 `--content`、追一句用 `--append`、退回上一版用 `--restore 1`，也能改 `--status / --importance / --keywords / --project / --goal`），`macro-memory forget <id>` 作废一条（`--stale` 是「这事做完了」）——**作废不是删除**，`read` 仍读得到，`update <id> --status active` 能改回来。退出码是硬的：`这次没改：…`、`找不到这条记忆`、这里没库可改，一律退 `2`，只有真写进库才退 `0`；`read` 找不到、短 id 撞车，或 `project` 的名字一条都对不上，同样退 `2`，`project *` 与正常的空项目结论仍退 `0`。

`macro-memory stats` 分两节：先数**库**（`active / stale / archived` 三态、七层分布、项目分布、库文件大小），再把**星图**单独列出来——图空只说明条目之间还没连过线，**不是记忆丢了**；库里有条目而图是空的时候，它会直接把这句话写在脸上。只读：库文件不存在就报 0 条，不会为了看一眼在工作区里建出 `.dsh-meow/`。项目名只差大小写时，统计会合并成一项并注明来源（JSON 里是 `library.projectAliases`），项目查询仍按原名精确匹配。`--json` 给脚本读，`--no-nebula` 跳过星图那次调用。

要不要记住一句话、一次普通聊天里的偏好或一条经验，默认由 AI 结合上下文判断，再通过 `memory_remember`、`memory_update` 等正常工具写入正式记忆；不把关键词规则当成默认出入口，也不要求你逐条审核。P560 的固定规则收件箱保留为**默认关闭的实验功能**（`experienceInbox: "off"`）：显式设为 `"on"` 后才会把筛选出的真人短摘录放进有界旁路台账，供实验用 `macro-memory inbox list|accept|reject` 查看或整理。它不参与默认记忆流程，不自动入主库，也不是完整会话备份。

参数写错不会被静默吃掉：不存在的长参数（含 `--k=v` 形式）与 `-k` 这类单横线一律退 `2`，并提示最接近的写法（`--stauts` → `--status`）；它也不会吞掉后面的命令。数字参数同样当场校验：缺值、`abc`、小数、越界（`--k 0`、`--context 4`、`--port 70000`）都退 `1` 并说清范围，不会悄悄回落到默认值。`remember` 的 `--project` 与 `--keywords` 是必填，缺了会直说缺哪项。要把以 `-` 开头的内容当值，写在 `--` 后面。命令本身拼错也会猜最近的写法（`serch` → `search`），不再把整页帮助倒出来；想看单个命令怎么用，跑 `macro-memory <命令> --help`（例如 `search --help`），只看这一个命令的用法与相关选项；`macro-memory help search` 是同一个入口。

每条接法的降级路径见下表：

| 宿主 | 10 个工具 | 常驻注入 | 面板 / 命令 | 证据 |
| --- | --- | --- | --- | --- |
| DSH 插件 | 全部 | L0 常驻 | 两块面板 + `/dream`、`/meow-trust` | `probe-share` 23 / `probe-ui` 12 |
| DSH 走 MCP | 全部 | `instructions` | 浏览器 `macro-memory ui` | `probe-mcp` 11 |
| Codex / Claude Code / Cursor | 全部 | 围栏写入 `AGENTS.md` / `CLAUDE.md` / `.cursorrules` | `macro-memory ui` | `probe-fence` 11 + `probe-mcp` |
| 任意 MCP 宿主 | 全部 | `instructions` | `macro-memory ui` | `probe-mcp` 11（真起子进程发 JSON-RPC） |
| CLI / CI | 子命令 | — | — | `probe-core` 33 |

工具面不降级：MCP 与 DSH 走同一份 `lib/core`，schema 与四道闸只有一套实现。非 DSH 宿主的面板降级为本地 `macro-memory ui`（只听 `127.0.0.1`，一次性令牌放在 URL，不写发现文件、不构成第二个写者）。hooks 属于宿主能力：MCP 侧没有会话开始 / 结束回调，整理与快照只能手动触发（`memory_dream`）或依赖定时任务。

信任目录两边共用一份名单，任一侧信任过，另一侧立即认可：

```bash
npx -y dsh-macro-memory trust "/你的/项目目录"
```

## 安装

1. 在 DSH 市场安装 `dsh-macro-memory`（或 `npm i dsh-macro-memory`），重启 DSH 生效。
2. 无需配置：默认即会记录、检索、落账。
3. 如需调整注入量，可分别设置每轮总额、单条上限与会话预算。

| 平台 | 数据目录 |
| --- | --- |
| Windows | `%DSH_HOME%\macro-memory`（常见为 `D:\dsh-home\macro-memory`） |
| macOS | `~/.dsh/macro-memory` |
| Linux | `~/.dsh/macro-memory` |

- 记忆库位于 `<DSH_HOME>/storages/meow-memory/.dsh-meow/memory.db`；单独使用 CLI / MCP 时落在平台数据目录（Windows `%APPDATA%\macro-memory`，macOS `~/Library/Application Support/macro-memory`，Linux `$XDG_DATA_HOME/macro-memory`），可用 `MACRO_MEMORY_HOME` 覆盖。
- 宿主 Node ≥ 24（`node:sqlite` 依赖）。没有原生依赖，也没有 install 脚本。
- macOS 上 DSH 的 `app.asar` 带完整性校验（`ElectronAsarIntegrity`），插件不改宿主，走 `profiles` 安装面。
- 复原库：先 `node tools/restore-live-db.mjs --dry-run` 核对，再去掉 `--dry-run`（先退出 DSH）。
- Release 由四平台矩阵各编一份单文件二进制（linux-x64 / linux-arm64 / mac-arm64 / mac-x64），合并成一份 `SHA256SUMS.txt`；Homebrew formula 的版本与四个 `sha256` 由 `node tools/gen-formula.mjs --apply --sums <产物目录>` 写入，不手工抄写。

## 性能与评测

同一台机器、同一份冻结语料，只替换被测对象。所有数字都可用仓库脚本复算，完整口径见 [EVAL-CLAIMS](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/EVAL-CLAIMS.md)。

| 项 | 数值 | 说明 |
| --- | --- | --- |
| 常驻注入 | **1,280 字符** | 模型每轮看到的全部手册（0.2.x 为 4,085 字符） |
| 工具 schema | **20,896 B** 宿主投影（10 个统一工具）；vendor 的 17 个原工具合计 30,060 B | 宿主投影按 `projectToolSchema` 序列化计字节；vendor 合计是两套原工具的静态 schema 下界（0.2.x 宿主投影为 56,759 B） |
| 每轮固定开销 | **约 0.4K token** | 按字符数折算 |
| 检索延迟 | **2.9 ms**（p50） | 1,200 条库，Windows 11 本机 |
| 冷启动首问 | **3.2 s** | 真库 2,660 条，含建表 0.4 s |
| 批量写入 | **29 ms / 2,000 条** | 事务包裹（逐条写入为 64 s） |
| 自检规模 | **222 支 / 9,798 条断言** | `node tools/check-all.mjs` |

LoCoMo 免费部分，k=20，检索这一路单独计时（不含端到端判分）：

| 语料 | 语言 | 配置 | hit@1 | hit@20 | MRR |
| --- | --- | --- | --- | --- | --- |
| 全量 1,531 题 | 中文 | 纯词法（未打包） | 0.3605 | 0.8204 | 0.4879 |
| 全量 1,531 题 | 中文 | + 中文 cross-encoder（未打包） | 0.4886 | 0.8504 | 0.6000 |
| 全量 1,531 题 | 中文 | + 中文 CE + 稠密并集 20（未打包） | **0.4912** | **0.8805** | **0.6089** |
| 全量 1,531 题 | 中文 | 纯词法 + 对话打包（`pack=anchor`） | 0.5069 | 0.8903 | 0.6276 |
| 全量 1,531 题 | 中文 | + 语义召回（稠密）+ 打包 | **0.5696** | **0.9007** | **0.6772** |
| 抽样 200 题 | 中文 | + 语义召回 + cross-encoder + 打包 | 0.5600 | 0.8550 | 0.6644 |
| 抽样 200 题 | 英文 | + cross-encoder | 0.6500 | — | 0.7393 |

- 中文 cross-encoder 在**未打包**全量 1,531 题上是正收益：纯词法 hit@1 **0.3605 → 0.4886**、MRR **0.4879 → 0.5998**、hit@20 0.8204 → 0.8504；再让 CE 重排稠密并集（`RERANK_UNION=20`）后 hit@20 **0.8805**、MRR **0.6089**、recall@20 **0.7849 → 0.8180**（旧口径 0.7190 → 0.7425）。旧读数里「中文 CE 判负」（200 题打包样本 0.5600 / 0.8550）是**稠密 + CE 同开**的结果：稠密先把候选分改乱，CE 再排；0.28.2 全量同开也只有 0.4579（CE 单独 0.4886），所以产品默认「CE 在场时稠密不并票」，不是「中文 CE 不开」。模型放在 `memoryHome/models/bge-reranker-base` 或设 `DSH_RERANK_CJK_MODEL_DIR` 即启用（`rerank` 默认 true，模型不在才静默退回词法）；**不要设 `DSH_RERANK_CJK=1`**，那会让中文问句强制走英文 CE。0.43.0 起不必自己去 HF 翻目录：设 `DSH_RERANK_CJK_AUTODOWNLOAD=1` 再启动 DSH，第一次中文 `memory_search` 就在后台拉这份 280MB 模型（`Xenova/bge-reranker-base` 的 `onnx/model_quantized.onnx` + `tokenizer.json`），下完下一次问句自动生效，`status()` 里能看 `cjkAutoDownload / cjkDownloaded / cjkDownloadBytes / cjkDownloadReason`；删除变量即不再下载，已下好的继续用。
- 英文侧的语言门已撤（0.40.0），但 0.40.1 起真正的分界是**后面有没有更准的一路**：cross-encoder 在场时稠密不并票（`arm=ce`），因为 CE 是在稠密之后跑的，两路同时投票会把 CE 的排序打散——生产口径（`--rerank-pool=40`）同一批 1,531 题 hit@1 **0.5265（让位）vs 0.5140（并票）**，单跳逐题 +19/−52（p<0.0001）。没有 CE 的环境里英文才与中文走同一道覆盖度闸门（榜首词法覆盖 < 0.6 才并票）。无 CE 路径上英文 LoCoMo 全量 1,531 题、纯词法 → +稠密：hit@1 **0.4840 → 0.4912**、hit@20 **0.8726 → 0.8929**、MRR 0.6022 → 0.6115；multi-hop hit@1 **0.3203 → 0.3630**（逐题配对 +17/−5，p≈0.01），single-hop 0.5446 → 0.5363（+35/−42，词法已准的那档小亏）。英文的 cross-encoder 增益仍是抽样 200 题 0.6500 / MRR 0.7393；CE + 稠密同开是判负项（0.5265 → 0.5140），默认由引擎挡住。
- 抽样两行用的是 `--limit=200` 的前 200 题，与全量行**不可直接横比**；同一批题内部的 A/B 才有效。全量读数可用 `node tools/bench-locomo.mjs --data=_bench/locomo/locomo10_zh.json --k=20 --rank-all=on --rpool=40 --pack=anchor --rerank=off --dense=on` 复算。

- 重排默认开：`k=10` 打 40 条候选分（中文约 440 ms、英文约 220 ms），`k=20` 自动加深到 80 条（中文约 880 ms、英文约 440 ms），`k≥25` 打满 100 条。自己在设置里写过 `rerankPool` / `rerankCjkPool` 就按你的值来，不再自动加深。`rerank: false` 可整体关闭；缺模型或缺依赖时自动退回纯词法，并在回执中说明。
- 候选池 0.41.0 起是**并集**：词法前 40 条 + 稠密 top-20（去掉重复）。理由是漏题画像——CE@20 漏掉的 168 道里 74 道（44%）的词法名次在 40–200 之间，条目就在库里、稠密捞得到，只是「CE 只给前 40 条打分」连看都没看到。英文全量 1,531 题：hit@20 **0.8903 → 0.9079**（逐题配对 +39/−12）、hit@10 0.8550 → 0.8661、MRR 0.6491 → 0.6534，开放域那档 hit@20 **0.5506 → 0.6292**；代价是每题多打 20 对 CE（英文约 +110 ms）。中文未打包全量同口径：纯 CE **0.4886 → union20 0.4912**（hit@1）、hit@20 **0.8504 → 0.8805**、MRR **0.6000 → 0.6089**、recall@20 **0.7849 → 0.8180**（旧口径 0.7190 → 0.7425）；union40 在前 100 题上略差，默认 20。`MEOW_RERANK_UNION=0` 关掉，给数字改深度（40 只再多救 6 道、少 2 道）；稠密没就绪时这一层静默空转，读数逐位退回 0.40.1。
- 语义召回（稠密向量）随模型就位自动生效：中文向量模型默认在 `memoryHome/models/bge-small-zh-v1.5`，**不在时启动后后台自动下**（0.30.0，约 24 MB：先写 `.part` 再原子改名，断网就安静退回词法，下次启动接着补），下完当场生效、不用重启。中文问句会把稠密结果并进候选池：全量 1,531 题、只跑检索的 `pack=anchor` 打包口径下 hit@1 **0.5069 → 0.5696**（+6.3pp）、hit@10 0.8419 → 0.8622、hit@20 0.8903 → 0.9007、MRR **0.6276 → 0.6772**、win@10 0.8942 → 0.9092，代价是平均取回 80.6 → 111.8 条。英文问句 0.40.0 起也进这一路（语言门已撤），但 0.40.1 起**有 cross-encoder 就自动让位**（`arm=ce`，向量连算都不算），只有没装 CE 的环境才并票：无 CE 时全量 1,531 题 hit@1 0.4840 → 0.4912、hit@20 0.8726 → 0.8929。`DSH_MACRO_DENSE_PROVISION=0` 关自动下载，`MEOW_DENSE=0` 关整条路，`MEOW_VEC_MODEL_DIR` 指了自有模型就完全不插手；缺 `@huggingface/transformers` 时静默退回词法，回执会说是哪一环没就绪。
- 查询分解（`multiQuery`）0.26.0 起默认 `conservative`：双焦点问句切开后各查一遍，只在原榜之后追加，20 题样本命中率 0.900 → 1.000，p50 增加 0.78 ms；`multiQuery: "off"` 可回退。
- 对话打包（`pack`，0.29.0，默认关）：同一段对话里相邻的几轮并成一块，代表取分数最高的一条，块内按写下顺序连着排。固定预算英文 k=10 时 hit@1 **0.5400 → 0.6850**（+14.5pp），hit@10 不变；中文 win@10 **0.8200 → 0.8650**。它换的是名次不是条数——同样十条占位，金标更可能落在第一屏。真库里一个 session 往往混着几件事，所以默认关，按库的写作习惯自行开启。
- 历史问句（0.49.5，默认开）：问句出现「最早 / 第一次 / 最初 / 当初 / 起初 / 一开始 / 之前那个 / 之前那版 / 去年 / 当年」或英文 earliest / first time / initially / originally / at first / back then / the first 时，同档候选按记忆年龄反向加权，最老的加 25%，stale 不降权；「最近 / 刚才 / 上次」不触发，仍按新近优先。只抬同档（词分 ≥ 85% 榜首），不会把弱相关的老条目硬翻上来。`earlyAnchor: false` 关闭，`explain.earlyAnchor` 可看是否触发。
- 长条目摘要（0.50.0，默认开）：`memory_search` 对超过 400 字、且 `content_max >= 100` 的命中，在出口压成 60–84 字，保留首句、与问句最相关的句子和带数字/结论的硬信息；标 `abstracted: true`，不再标 `truncated`。全文仍由 `memory_read` 原样给出；`abstract: false` 或配置 `abstract: false` 回到旧的按 `content_max` 截断。摘要有损，逐字引用时先读全文。
- 自建 gold 146 条（含 106 条干扰）：照抄 1.000 / 换说法 1.000 / 时间锚 0.889 / 误伤 0。

历史逐版读数（0.22.4–0.26.0 的完整表格与实验记录）见 [docs/READINGS.md](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/READINGS.md)。

## 可靠性

- **快照**：开工前存一致副本，每小时最多一份，保留 3 份；复原前只读比对，4 KB 空壳快照单独警告。
- **占地**：会话账（`.dsh-meow/sessions/`）能算能收——面板先列清单，显式 `apply=true` 才把超出「14 天或最近 500 个」的旧账**挪进** `sessions-archive/<时间戳>/`，24 小时内一律不动，移动不是删除。
- **体检**：面板检查重复、同题旧账、该更新、凑数、超重、没人读、孤立、自证、召回没读、写多收少、泛词十一类，另把「同一份记忆被复制进另一个工作区」单列一类，不混进重复。
- **时间与来源**：语义字段改动才开新版本，读计数不制造版本；`memory_search({as_of})` 可回溯某一刻的正文，`memory_admin({action:"why"})` 给出首次写入、召回次数、版本沿革、取代链与同题冲突。旧库无需迁移，按 `created_at` 合成虚拟首版。
- **账本口径**：只有真走到「要不要带」那一步的轮次才算一次尝试——没有消息的回合不记行、不进分母、不进明细，面板另起一行单列（0.28.0 起）。
- **降级**：模型缺失、依赖缺失、图损坏、库损坏都退回词法并说明原因，不抛错、不留半截状态。可选能力「等不到」只等一次——没装星图时第一次检索就把这件事记住，之后不再每次重付等待（0.39.0 前这条路每次白等 30 秒，一次检索 30,072ms；现在 7ms）。
- **隐私**：其他 agent 的 `private` 条目不会进入检索候选池，`memory_read` 也读不到，回执会说明这是他人的 private 记忆；`memory_project` 的项目全景、`memory_admin({action:"why"})` 的来源解释、星图的 `nebula_recall` / `nebula_bridge` / `nebula_inspect` / `nebula_path` / `nebula_stats` / `nebula_hygiene` 走同一道滤——正文、id、种子、邻居、路径标题、枢纽和体检名单都不带出别人的私事；`nebula_link` 也不许替别人改私事连线。CLI/MCP 由 core 在每次调用前算好 `exec.visibility`；DSH 桌面端 0.47.0 起由 `lib/macro/visibility.js` 的 `withVisibility` 包住 10 个统一工具与兼容别名，按 `exec.agent.id` 和当前工作区现算 hidden，写入时把 owner/scope 记进 `mem_owner`；`memory_update` 只改 `last_editor`，不碰边界；合并写入未传 scope 时保留原边界，也不接管原 owner。0.48.0 起 `preStepInject` 的三条注入路径（首轮快照 / 每轮命中 / 压缩重放）与 `memory_admin({action:"dream"})` 的整理账也走同一份 hidden：private 正文、项目名、配对短 id 和分页 / 总数 / 项目分布一起按可见行算。`nebula_stats` 的节点/连接/工作区/会话总数仍是整张图的口径（含 private），回执会写明；`nebula_hygiene` 在有 private 时只按可见名单报数。
- **出口脱敏**：记忆回执里「确认形态」的密钥（`sk-…` / `AKIA…` / `AIza…` / `ghp_…` / JWT / `Bearer …` / 连接串口令 / 私钥整块，共 14 类）在三档 `redactMode` 下打码，默认 `off`；`mark` 留前三位与 `[redacted:kind:tail4]` 指纹，`mask` 只留标签。只作用于**回执文本**——写库、导出、CLI 走原样，正文里已经落库的密钥它管不到。
- **入库检测**：`memory_remember` / `memory_update` / `macro-memory import` 三条写路落库时拿同一张 14 类规则表扫一遍，命中就在回执里报「第几行像什么」，**正文一个字不改**（改了就毁了你的原话）；同时在 `.dsh-meow/secret-hits.jsonl` 留一行 `{ts,id,kinds,lines}` 当账，不记正文、不记密钥；没有 `memory.db` 的工作区不新建任何文件。整批导入只给一行汇总（这批几条命中、哪几类），逐条命中仍各记一笔账。`MACRO_SECRET_SCAN=off` 关掉。
- **自证**：222 支探针、9,798 条可执行断言；每条判据都验证过「能被打红」，断言数下降即判红。

## 边界与口径

- **gold 为自建**：146 条宽池由作者维护，证明「同一把尺子上在变好」，不证明优于其他产品；未跑公开榜单。
- **端到端判分为历史读数**：LoCoMo 1,540 题、deepseek-chat 判分的 71.95% 由 0.2.x 代码产生，与当前版本不同口径，不作并排比较。
- **延迟为单机 p50**，非集群基准；1,200 条库不等于十万条库的承诺。
- **换说法有边界**：桥词必须在库中出现过（`df > 0`）；从未被写下过的说法学不到。
- **`private` 不是权限系统**：检索、直读、`memory_project`、`why`、常驻注入（首轮快照 / 每轮命中 / 压缩重放）、`memory_dream` 整理账与星图的 `recall` / `bridge` / `inspect` / `link` / `path` / `stats` / `hygiene` 已过滤；DSH 工具面 0.47.0 起也按 agent 算 hidden，0.48.0 把同一份 hidden 注入引擎的注入与整理读路径，写入时落 owner/scope。合并写入未带 `scope` 时保留原边界，不静默降级，也不把原 owner 换成后来的写入者。认不出 agent 或读库失败时注入按旧行为放行；`stats` 的全图总数仍是整图口径，已在回执里说明。

完整清单见 [EVAL-CLAIMS](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/EVAL-CLAIMS.md)。

## 常见问题

**开销多大？** 每轮固定约 0.4K token，检索 2.9 ms。开启重排（默认）时，每次 `memory_search` 另对候选打分：`k=10` 约 40 条（英文约 220 ms、中文约 440 ms），`k=20` 自动加深到 80 条，`k≥25` 打满 100 条（约 1.1 s）。中文模型一对约 11 ms、英文约 5.5 ms。`rerank: false` 可关闭。`onnxruntime-node` 为可选依赖，装不上则少一层精排，检索与写入照常。

**中文搜得动吗？** 词法层采用二元组分词，能接住同词复现，接不住完全换说法。补足这一层靠**语义召回**（`bge-small-zh-v1.5`，量化模型约 24 MB，放在 `memoryHome/models/bge-small-zh-v1.5` 即自动生效；不在时启动后自动下载）：打包口径下中文 LoCoMo 全量 1,531 题 hit@1 从 0.5069 抬到 0.5696、MRR 从 0.6276 抬到 0.6772。**中文 cross-encoder 也不是负项**：未打包全量上纯词法 hit@1 **0.3605 → 0.4886**、MRR **0.4879 → 0.6000**、hit@20 0.8204 → 0.8504；再叠稠密并集 20，hit@20 **0.8805**、MRR **0.6089**、recall@20 **0.8180**（对照同轮纯 CE 0.7849）。旧说法「中文 CE 判负」来自**稠密 + CE 同开**（0.4579 vs CE 单独 0.4886）——稠密先改候选分，CE 再排会打架；引擎在 CE 在场时自动让稠密让位，正常装模型不会踩。模型不在就少这一层，回执会说明原因；都不在时按纯词法排序，检索与写入照常。

**会不会记脏？** 写入有层级与项目约束；逐字重复合并，同一件事的旧版被新版整段包含时不再另存一条（旧正文进留底表，被取代的标 stale 但不删除）；更早写下的同类旧账由体检的「同题旧账」列出（标明可合并 / 版本不同 / 跨项目三档，不会替你合并）；体检面板覆盖上述十一类问题。

**会不会与其他记忆插件冲突？** 它接管记忆面：旧工具名与旧插件名不进入宿主，10 个工具的单行说明均 ≤200 字。

**稠密检索和重排能一起开吗？** 能。两者各自带一份 ONNX Runtime，此前同时打开会因加载顺序不同而报 `requested API version [31]`；现在插件启动时先点亮自己要用的那份，两个通道可以共存。英文侧 0.40.1 起引擎自己就只开重排：CE 在场时稠密直接让位（同一批 1,531 题生产口径 0.5265 vs 并票 0.5140），要强行并票得显式传 `denseWithRerank:true` 或 `denseAll:true`。中文侧稠密单独就把打包口径的 hit@1 从 0.5069 抬到 0.5696（全量 1,531 题、无重排）；中文 CE 单独在未打包全量上是 0.3605 → 0.4886，CE 在场时稠密同样不并票，但 union20 会把稠密 top-20 只当**候选**送进 CE 池（不改词法分），hit@20 再从 0.8491 抬到 0.8805。中文重排模型在长尾上不是负收益；负的是稠密与 CE 同开打分。

**数据在哪？** 本地 SQLite，不上传、不联网，位置见[安装](#安装)。

**库坏了怎么办？** 面板只报「读不出来」并指向快照；复原前先只读比对，空壳快照会被标记。

**能看到它怎么判断的吗？** 能。注入账记录每轮进入的条目、字数与被挡原因；星图面板可查看一条记忆的连接与路径，点项目名还能直接打开该项目的六段画像（定位 / 最近 / 已实现 / 版本线 / 待办 / 体检），每条记录再点回原来的星；`memory_admin({action:"why", id})` 给出这条记忆的来源、版本沿革与同题冲突。

## 技术规格

| 项 | 当前 |
| --- | --- |
| 版本 | 0.76.0 |
| 自证规模 | **222 支自检 / 9,798 条可执行断言** | `node tools/check-all.mjs` |
| 手册 | 1,280 字符 |
| 工具 schema | 10 个统一工具，宿主投影后 20,896 B；vendor 的 17 个原工具合计 30,060 B |
| 检索 | 2.9 ms（p50，1,200 条库） |
| 排序取页 | 10,000 条 `ORDER BY created_at DESC LIMIT 10`：p95 0.02 ms（建索引前 0.50 ms，`SCAN` + 临时 B 树）；代价是库体积 +44% |
| 冷启动 | 3.2 s（真库 2,660 条）；建表 0.4 s；落盘索引默认关（`MEOW_INDEX_DISK=on` 开启） |
| 每轮固定开销 | 约 0.4K token |
| 对外检索口径 | 中文全量 1,531 题（未打包）hit@1 0.3605（纯词法）/ 0.4886（+中文 CE）/ 0.4912（+CE+union20）；打包口径 0.5069 / 0.5696（含语义召回）；英文 0.6500（200 题抽样，含重排） |
| lib/client.js | 266,522 B，sha256 `7114ECB3…` |
| 存储 | 本地 SQLite（每工作区一份）+ 可重建星图索引 + 自动快照 |
| 许可 | MIT |

## 参与开发

```bash
node tools/check-all.mjs                   # 222 支自检，全绿才算改完（约 1112s）
node tools/check-all.mjs --tag=nebula       # 只跑一块：10 组任选，加地基五支（nebula 16 支 / 126s）
node tools/check-all.mjs --tag=recall --jobs=8   # 全量并发：按上次耗时贪心分桶（46 支 109s→30s）
node tools/doctor.mjs         # 交付物体检：版本、字节数、图、市场索引
node tools/check-market.mjs   # 市场索引能否被宿主接受
```

分类跑只是**本地加速器**，不是验收：它每次都打印跳过了哪几支，并明说「这不是验收」——CI 与里程碑仍跑全量（不带 `--tag`）。`--jobs` 与 `--json`、`--update-baselines` 互斥（stdout 只有一份；并发记账会互相覆盖）。

三条约定：

1. 任何检查项只写一份实现，并且必须被证明「能被打红」。
2. 中文文件只用编辑器或 node 脚本修改，不用 `Get-Content | Set-Content`（会变乱码且难以检出）。
3. 断言数下降是「有人删了东西」的唯一信号，出现即判红。

## 文档

完整文档在仓库的 [`docs/`](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/README.md)。npm 包只带中英文 README、[MAC.md](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/MAC.md)、[CHANGELOG.md](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/CHANGELOG.md) 与 [EVAL-CLAIMS.md](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/EVAL-CLAIMS.md)。

**第一次来**

- [文档地图](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/README.md)：先看哪份、哪些只是历史。
- [接手](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/ONBOARDING.md)：两天路线、十条必知、三条红线。
- [架构](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/ARCHITECTURE.md)：分层、一次调用的完整路径、存储与并发。

**改代码 / 发版**

- [开发](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/DEVELOPMENT.md)：三棵树、编码规则、加工具、提交前检查。
- [测试](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/TESTING.md)：222 支探针、基线账本、怎么证明检查能红。
- [发版](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/RELEASE.md)：版本、tag、四平台产物、formula、市场、npm。
- [运维](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/OPERATIONS.md)：数据在哪、故障怎么查、快照与恢复。
- [安全](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/SECURITY.md)：信任门、归属、可见性、脱敏、网络面。
- [贡献](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/CONTRIBUTING.md)：可贡献范围、评审口径、提交清单。

**查依据**

- [决策记录](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/DECISIONS.md)：为什么是现在这样，放弃了什么。
- [术语表](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/GLOSSARY.md)：L0、RRF、单写者、三棵树等词的确切含义。
- [版本历史](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/CHANGELOG.md)：每一版改了什么、读数多少。
- [评测口径](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/EVAL-CLAIMS.md)：对外可引用的数字及测量方法。
- [读数档案](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/READINGS.md)：0.22.4–0.26.0 的逐版读数原文。
- [跨平台](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/MAC.md)：macOS / Linux 的安装、路径、复原与真机清单。

**历史材料**（描述当时，不是现状）

- [0.1.x 设计账本](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/DESIGN.md)、[逐轮开发日志](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/INTERNAL.md)、[0.9.0 发布介绍](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/docs/INTRO.md)。各阶段的历史方案（`PLAN-*.md`）已归档，需要时在 git 历史或本地归档中查。

## 许可与第三方

本包为 **MIT**（见 [LICENSE](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/LICENSE)）。内置两套 MIT 组件，改动逐条说明见 [THIRD-PARTY-NOTICES.md](https://github.com/hanhan9999999999999999999/dsh-macro-memory/blob/main/THIRD-PARTY-NOTICES.md)：

| 组件 | 来源 | 用途 |
| --- | --- | --- |
| `meow-memory@0.33.0` | [Phant0Meow/dsh-meow-memory](https://github.com/Phant0Meow/dsh-meow-memory) | 检索与记忆内核 |
| `dsh-memory-nebula@1.11.79` | 本仓库作者 | 星图内核 |

Bundled third-party code is MIT: `meow-memory` © 2026 Phant0Meow, `dsh-memory-nebula` © 2026 主人 & 小代码酱.
