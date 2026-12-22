# 术语表

本文解释文档、代码与回执里反复出现的词。每条给三样：是什么、在哪出现、为什么要在意。

按主题分组，不按字母序；先读“数据与存储”，再读“召回与注入”，最后读“交付与运维”。

## 1. 数据与存储

### 宏记忆（macro-memory）

本项目对外的名字，指“融合层 + 两个引擎 + 10 个工具 + 注入/出口/交付”的整体。代码里常见 `macro`、`macroMemory`。

注意：它不是一个新数据库，底下的库仍是 meow 的 SQLite。

### 七层（seven levels）

记忆的七个层级：`soul`、`user`、`project`、`fact`、`lesson`、`topic`、`rules`。

- `soul`：AI 自身的设定/偏好；
- `user`：用户与设备环境；
- `project`：项目知识，带 `overview/structure/decisions/quotes/ops/todo` 六个子类；
- `fact`：一句话原子事实；
- `lesson`：经验教训，可标“来自纠正”；
- `topic`：一件事的来龙去脉，可带目标句；
- `rules`：准则/红线。

层决定默认归属（private/workspace）、默认可见性与检索权重。

### 条目（entry / memory）

库里的一行记忆。公共字段包括 `id`、`title`、`content`、`importance`、`keywords`、`status`、`created_at`、`updated_at`、`read_count` 等；层专属字段见七层。

### 状态（status）

`active` 在用、`stale` 完结（常见于已完成的 todo）、`archived` 作废。归档不删除，仍可读、可反悔。

注意：`stale` 不是“过期”，只是“这件事结束了”；过期是另一套 `expiry` 机制。

### 归属（owner / scope）

一条记忆属于谁：`private`（当前 agent）、`workspace`（当前工作区）、`global`（所有工作区）。

`workspace` 是默认归属与同工作区优先，不是检索硬边界：星图扩散会跨工作区带出 `workspace` 条目（见 `docs/DECISIONS.md` D-22）；只有 `private` 是硬边界，要保密就写 private。

默认：`soul/user` 为 private，其余为 workspace；project 记录通常 workspace，跨项目准则可 global。

### 旁表（side table）

融合层自己加的表，如 `mem_owner`、`memory_expiry`、`memory_slots`、`memory_anchors`、`memory_revisions`、`memory_evidence`。它们不修改 vendor 的七张主表；`memory_evidence` 保存证据等级、依据与正文指纹，`memory_evidence_log` 留下等级变化。

为什么在意：跨表查询要处理“旁表没有这行”；导出/导入必须显式带旁表字段。

### 版本档（revision）

`memory_update` 改正文前留的底。`restore:N` 的 1 永远是“改之前那一版”；最多保留 3 版。

版本档在 `$DSH_HOME/macro-memory/versions/`，保留 12 份，不参与滚动清理，也不接自动复原。

### 快照（snapshot）

对库与星图的只读副本，用来在升级/迁移前留退路。`memory_admin(action="snapshot")` 生成；恢复是手工替换，不是一键回滚。

### dataDir

插件放“配置、注入块、日志、serve 状态”的目录，不放记忆正文。Windows 常见 `%DSH_HOME%\macro-memory`，mac/Linux `~/.dsh/macro-memory`；`MACRO_MEMORY_HOME` 可覆盖。

不要把它和记忆库目录混为一谈。

### 记忆库（memory.db）

真正存条目的 SQLite 文件：`<workspace>/<projectDir>/memory.db`，默认 `.dsh-meow`。全局库在 `detectHomeDir()` 下。

星图、缓存、索引都可以重建；这个文件不行。

### 工作区（workspace）与全局库（home）

- 工作区库：跟项目走，默认 `<ws>/.dsh-meow/memory.db`；
- 全局库：跨项目，装在 DSH 时是 `<DSH_HOME>/storages/meow-memory`，否则 `~/.dsh-meow`。

“这条记忆在哪”先看归属，再看库。

### 文件围栏（fence）

写进 `AGENTS.md`/`CLAUDE.md`/`.cursorrules` 的受控块：

```text
<!-- macro-memory:begin sep="N" v="1" -->
...
<!-- macro-memory:end -->
```

块外零改动、可重复执行、可按 `sep` 逐字节还原。

## 2. 召回与排序

### 星图（nebula / graph）

条目之间的关联网络：节点是记忆，边是关联，带类型、权重、理由。支持 `path`（两点怎么连）、`bridge`（强相关但没读过的邻居）、`mute`（屏蔽错边）。

星图可重建；它不替代正文。

### 本地榜（local hits）

按关键词×重要度×时间衰减在 SQLite 里直接检出的榜。优点是快、可解释；缺点是对“换了说法”的问句不敏感。

### 星图榜（graph hits）

沿星图扩散得到的榜。优点是跨词面、能带回“相关但没直接命中”的条目；缺点是可能跑偏。

### 融合榜（fused ranking）

把本地榜与星图榜按 RRF 合并后的最终榜。回执里的顺序、分档、解释都来自它。

### RRF（Reciprocal Rank Fusion）

按名次而不是分数融合：`score = Σ 1/(K + rank)`，本项目 `K = 60`。

为什么用：两路分数量纲不同，直接加权要不停校准；RRF 只看名次，稳。

### 分档（band）

融合榜的强度档：强/中/弱。`bandExpose:false` 只让档位字段与头行消失，不改变排序。

回执内部字段 `_band/_bandOut/_di/_raw/_subj/_verdict/trimmed` 永远不外泄。

### 命中摘要（abstracted hit）

长条目在检索回执里不返回全文，而返回最多 100 个 UTF-16 单元、围绕命中词逐字切出的原文摘录，字段仍沿用历史名 `abstracted: true`；不是二次改写。要精确全文用 `memory_read(id, mode:"full")`；默认 `memory_read` 给最多 320 字符的摘录或定位章节。`abstract:false` 回到旧截断行为。

目的：让一次搜索能多放几条结果，而不是被一条长文吃满预算。

### 邻域注入（neighbor injection）

每轮对话前，按上一轮内容在星图里找最多 4 个邻居，追加到最后一条用户消息后。它不查全库、不调模型；没有邻居就一个字不注入。

注意：它和“模型主动调 `memory_search`”是两条独立路径。

### 注入预算（injection budget）

每轮留给注入的字符数。邻域默认 420 字/条、4 条；总预算 `injectTurnMaxChars=0` 表示不限；剩余不足 140 字时整块不带。

### 稳定前缀（stable prefix）

system prompt 里不随每轮变化的部分。prompt 缓存依赖它；所以命中注入、邻域注入都不能写进前缀，只能追加到消息尾部。

### L0 / L1 / L2

- L0：常驻注入的短手册（实测 1,279 字符，上限 1,400），只讲“何时用/不用”；
- L1：每个工具的描述/schema，由宿主投影；
- L2：完整手册，`memory_admin(action="guide")` 按需取。

L0.5 是版本化常驻状态 `〔常驻 v1#<hash>〕`，只带当前规则和未完成、未过期的待办；普通事实和历史经历不常驻，走检索与按需读取。

L0 越长，每轮固定成本越高；L2 不占常驻预算。

### 强/中/弱

见“分档”。强档通常可直接用；中档要读全文确认；弱档只当线索。

### 空结果守卫（empty guard）

当检索没有足够证据时，不硬凑答案，而是明确说“没找到”，并给可执行的下一步。`emptyGuard` 控制。

### 过期（expiry）

带时间条件的记忆在到期后不再参与召回，但条目不删除。`expiry` 默认开；可通过 `memory_admin` 查看/清理。

### 合并（merge）与取代（supersede）

- 合并：两条高度重复的条目并成一条，旧正文留底，`reason=merge-overwrite`；
- 取代：新条目顶掉旧条目，旧条标 `stale` 并在正文留“已被取代”的句子，不删除。

`consolidate`/`autoSupersede` 默认 `write`/`apply`（自动落地）；显式设 `suggest` 才只建议不动手，`off` 全关；旧配置里的 `auto` 仍按自动执行。

### dream

整理动作：把会话里建立/提取的记忆逐轮封存，处理重复、旧账、待补连线等。`memory_dream` 触发；`memory_admin(action="dream")` 看账。

### 时间戳：写入、封存与读取是四件事

- `created_at`：第一次写进库的时刻，之后不再改；
- `updated_at`：最后一次**写库**的时刻（改正文、改状态、改项目都算），不表示「用户又确认过」；
- `dream_at`：**不存在**这个列；整理封存只把 `updated_at` 推到封存时刻（取 `MAX(updated_at, T)`，不回退），所以「封存过」只能从 `updated_at` 与整理账本一起看；
- `last_accessed_at`：最后一次被读/被召回的近似时刻，读不是写，**不等于**内容还正确。

所以「很久没更新」只能说明没人改过它，不能推导出「这条不对」；反过来，`updated_at` 很新也可能只是改了个关键词。
判断内容是否仍然成立，要看正文里的时间、来源和被取代关系，而不是只看时间戳。

## 3. 写入、信任与并发

### 信任门（trust gate）

确认“这个工作区里已有的 `.dsh-meow/` 能不能用”。默认 `auto`：没有库或目录里只有本插件可忽略产物时自动信任；已有别人的库/文件则视为未信任外部记忆库，直到 `trust`/`/meow-trust` 才放行。

未信任不是“只挡写”：DSH 会暂停记忆注入、检索、整理、写入和全部 `memory_*` 工具；CLI / MCP 引擎也直接拒绝读写。确认是自己的项目后执行 `/meow-trust` 或 `node bin/macro-memory.mjs trust --cwd <workspace>`，立即生效、无需重启，已有数据不删除。

### 信任标记（trust marker）

`<activeHomeDir>/trusted-workspaces/<sha256(规范化路径)>.json`。按路径哈希，移动工作区后要重新信任。

### 单写者（single writer）

同一数据目录最多一个进程持有写连接。通常由 `serve` 担任；其他进程通过本机 TCP/UDS 转发。

为什么：SQLite 多写会锁冲突，dream/快照并发会互相踩。

### serve

本机共享层：唯一写连接、唯一跑 dream、唯一打快照。监听 `127.0.0.1:0`；非 Windows 还有 UDS。`serve.json` 存一次性 token。

### pending.jsonl

serve 不在时，客户端把写请求排队到这里；serve 恢复后按 `requestId` 去重补交。不要手工编辑。

### 客户端三档（standalone / shared / readonly）

- standalone：自己开库（没有 serve）；
- shared：转发给 serve；
- readonly：库版本高于代码，或明确只读。

探测 300 ms、调用 30 s、去重窗口 5 s。

### schema gate（版本门）

库的 `PRAGMA user_version` 高于代码支持的版本时，只读并说明；不自动降级、不猜字段。

升级代码前看库版本；回滚代码前先确认库版本。

### 迁移（migrate）

显式 `macro-memory migrate` 才写版本；只升不降。降级从备份恢复。

## 4. 安全与出口

### 出口（exit）

工具回执、注入块、CLI 输出、MCP 响应、UI 展示等“内容离开库”的地方。当前有 9 个内容工具纳入脱敏。

### 脱敏（redact）

按 14 条规则识别密钥/令牌/个人信息，三档：

- `off`：不改（默认）；
- `mark`：保留原文，加标记；
- `mask`：替换敏感段。

只改出口，不改库里的正文。

### 入库扫描（secret scan）

写入时提示“这条可能含密钥”，但不改正文；sidecar 只记 kind/行号，不记原文。`MACRO_SECRET_SCAN=off` 可关。

### 可见性（visibility）

DSH 桌面端按当前 agent 现算哪些条目可见；私密条目默认不出现在别人的会话里。

### 静态加密（at-rest encryption）

本项目**不做**。安全边界是操作系统账户与磁盘权限；不要把库放共享盘/同步盘。

## 5. 交付与运维

### 三棵树（three trees）

- 源树：`D:\dsh-home\vendor\dsh-macro-memory`，提交/探针/check-all 在这里跑；
- 阅读树：当前工作目录 `D:\document\DSH Memory Macro-Regulation System`，方便人读；
- 装机树：`D:\dsh-home\profiles\desktop\node_modules\dsh-macro-memory`，DSH 真正加载的那份。

只改一棵，等于没改或没生效。

### sync-trees

同步器：默认只增改，不删除；跳过 `node_modules`、`.git`、运行时数据、所有数据库文件。`--apply` 才写盘。

不要用镜像参数替代它；历史上镜像同步曾用空 fixture 覆盖活库。

### 双包（dual package）

同一份代码打两个 npm 包：`macro-memory`（独立 CLI/MCP）与 `dsh-macro-memory`（DSH 插件）。`build-dual --pack` 生成；两者版本一致。

### SEA（Single Executable Application）

Node 的单文件可执行产物。Release 提供 linux-x64/linux-arm64/mac-arm64/mac-x64 四平台；本机不构建其他平台。

### MCP

Model Context Protocol。本项目手写 stdio 实现，支持 2025-06-18 / 2025-03-26 / 2024-11-05；stdout 只出协议报文，日志走 stderr。

### CLI

`bin/macro-memory.mjs`，子命令包括 `mcp/init/trust/remember/update/forget/search/read/project/injection/ambient/refresh/uninstall/migrate/serve/attach/detach/share/ui/snapshot/export/import/doctor/stats`。退出码 0 成功、1 用法错、2 运行错（含「这次没改」「找不到这条记忆」这类零写入，`read` 的没读到 / 短 id 撞车，`project` 的查无此名，也含不认识的参数）。`update` 改一条（整段换 / `--patch "旧句=>新句"` / 追加 / 退回上一版 / 状态与归属），`forget` 只作废不删除（`--stale` 是「完结」）；`stats` 分两节给库账（三态条数 / 七层 / 项目 / 库文件大小）与星图，图空不等于库空，且只读不建库；项目名只差大小写时按小写合并计数并给别名账，项目查询仍按原名精确匹配。参数手误不再静默：不存在的长参数（含 `--k=v`）与单横线参数退 2、点名并给最近似的写法，也不会吞掉后面的命令；`--` 之后以 `-` 开头的内容照旧当值。数字参数缺值、非数字、非整数、越界一律退 1 并给范围，不回落默认值；`remember` 的 `--project` 与 `--keywords` 为必填。命令本身拼错退 1，点名并给最近的命令（`serch` → `search`），不再把整页帮助倒出来；`<命令> --help` 只看该命令的用法与相关选项，`--help` 才给完整总帮助。

### 面板（UI）

`lib/ui` 提供的本机页面：总览、条目、注入账、星图。只监听 127.0.0.1，端口 0，一次性 token 进 URL 不落盘；界面不直连库。

### doctor

自检命令：版本、路径、三棵树、配置、库、serve、信任、工具面、注入预算等。`check-all` 最后跑它。

### check-all

总测试入口：固定顺序跑 237 支脚本、10,653 条断言（含根验证自身 1 条）；对 `tools/baselines.json` 对账；只读；Windows 上不用管道收子进程输出。

### 基线（baseline）

每支脚本的断言数与耗时预算。断言数少了失败，多了提示；耗时慢 1.5× 只提示不判红。

### 市场索引（market index）

DSH 插件市场的 `plugin-market/index.json` 与 `index.cn.json`。发版时新增版本条目，钉 40 位 commit；`check-market` 校验。

### formula

Homebrew 配方 `packaging/homebrew/macro-memory.rb`。四个平台的 sha256 必须来自当次 `SHA256SUMS.txt`；用 `gen-formula --sums` 灌，不手抄。

### Release 说明

GitHub Release 的正文。默认只有一行，发版后要用 release **id** PATCH 扩写；用 tag 路径会 404。

## 6. 测试与质量

### 探针（probe）

一支独立可跑的测试脚本，通常放 `tools/probe-*.mjs`。要求：自己建临时目录、自己清理、失败能指出具体断言。

### 阴性对照（negative control）

故意构造“不该命中/不该通过”的输入，证明检查不是恒真。没有阴性对照的断言，可能是假绿。

### 证明能红

新检查必须先让它在错误实现上失败一次；否则不知道它到底检查了什么。

### 断言数下降即红

见“基线”。删断言必须显式更新基线并说明，不能靠改基线“修绿”。

### 覆盖率审计（coverage audit）

检查 10 个工具的 schema/描述/处理器是否齐全、必填参数是否一致、旧名是否按开关注册。

### 参数审计（param audit）

检查工具参数的类型、默认值、边界与文档是否一致；防止“文档写了但代码不认”。

## 7. 文档与历史

### 当前事实（current truth）

以 `docs/ARCHITECTURE.md`、`docs/DEVELOPMENT.md`、`docs/TESTING.md`、`docs/RELEASE.md`、`docs/OPERATIONS.md`、`docs/SECURITY.md` 为准。

### 历史账本（historical ledger）

`DESIGN.md`（0.1.x 设计）、`docs/INTERNAL.md`（逐轮开发记录）、`docs/PLAN-*.md`（当时方案）。有价值，但不能当现状读；读前看顶部状态提示。

### 阅读树（reading tree）

当前工作目录的这份仓库，主要给人读、给文档用；不是 DSH 实际加载的那份。

### 回执（receipt）

工具/CLI 返回给调用方的结果文本。文档里引用回执要先脱敏；不要把真实 token、路径、用户名贴进仓库。
