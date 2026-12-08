# 人造记忆蓝图

> 状态：已实现（草稿 → 发布 → 树边 → 星图可见 → 发布回滚）。本文只写现在是什么，不写以后想怎样；未做的部分单列在 §8。

## 1. 一句话

蓝图是「人自己长一棵记忆树」的地方：在星图侧栏点「蓝图」进编辑页，先画草稿（只存在星图自己的 sidecar 库里），确认无误后点发布，树上的每个节点才变成一条真正的记忆行，同时把父子关系写进 `memory_tree`。

## 2. 为什么草稿不直接进记忆库

- 草稿会被反复改、删、重排，它不是「记忆」，不该被 AI 召回，也不该污染 `memory_count`、项目画像与召回排名。
- 因此草稿放在 `vendor/dsh-memory-nebula/lib/host/store.js` 的 sidecar 库（`blueprints` / `blueprint_nodes` 两张表），和 `links` / `mutes` / `cache` / `events` 同级。
- 只有「发布」这一个动作会写记忆库。这是 `store.js` 里那条「绝不写别的插件的记忆库」的唯一例外，且写的是发布者明确点过确认的内容。

## 3. 数据模型

### 3.1 草稿（sidecar，$DSH_HOME/memory-nebula/nebula.db）

```sql
blueprints(id, title, project, workspace, status, created_at, updated_at)
blueprint_nodes(id, blueprint_id, parent_id, ord, title, content, level, importance,
                keywords, project, subcategory, goal, memory_id, adopt, created_at, updated_at)
```

- `status`：`draft` | `published`。
- `memory_id`：发布后回填的真实记忆行 id；为空表示这个节点还没发布过。
- `adopt=1`：这不是蓝图自己写的节点，而是从工作区记忆库借来的一条已有记忆；正文与层级从原行抄一份做展示，发布时只补树边，不改原文（`upsertNode` 会拒绝改它的正文）。老库没有这一列，`openStore()` 用 `ALTER TABLE ... ADD COLUMN` 补上。
- `level`：七层之一（`soul` / `user` / `project` / `fact` / `lesson` / `topic` / `rules`），与 meow 的层同名。
- `importance`：1–4，由编辑器预填建议、由人确认。
- 父子关系只在草稿里用 `parent_id` 表达；`ord` 决定同层顺序。

### 3.2 发布结果（工作区记忆库，`<workspace>/.dsh-meow/memory.db`）

- 每个节点按所属层写进对应表（`soul` … `rules`），列集合与 meow 自己的 `insert` 一致：`project` 层带 `project` + `subcategory`，`lesson` 层带 `corrected=0`，`topic` 层带 `goal`，其余层带 `project`。
- 新增一张旁表记录树：

```sql
memory_tree(child_id, parent_id, blueprint_id, created_at,
            PRIMARY KEY (child_id, parent_id, blueprint_id))
```

- `child_id` / `parent_id` 是记忆行 id；`parent_id` 为空串表示这棵树的根（不用 NULL：SQLite 的复合主键里 NULL 不参与去重）。
- **一条记忆可以挂多个父**：主键带 `parent_id` 与 `blueprint_id`，所以同一张图里可以把同一条记忆收编到两个位置，两张图也可以各挂各的、重发互不覆盖。发布时先删掉本图上次留下的全部树边，再按当前草稿重建；节点被删、被换父，旧边不会留下孤儿。
- **老库自动迁移**：发布时若发现 `memory_tree` 还是 `child_id` 单列主键（0.54.4 及更早），会在发布事务之前新建表、按 `COALESCE(parent_id,'')` / `COALESCE(blueprint_id,'')` 搬行、换名、补索引；中途失败回滚，老表原样保留。
- 这张表不改变 meow 任何现有行为：七层表没加列，meow 的读路径不看它，删掉它也不影响召回。

## 4. 发布语义

| 情况 | 行为 |
| --- | --- |
| 节点没有 `memory_id` | 按层 `INSERT` 一条新记忆行，回填 `memory_id` |
| 节点有 `memory_id` 且行还在 | `UPDATE` 那一行（正文/标题/重要性/关键词/层专属字段），不新增 |
| 节点有 `memory_id` 但行被删了 | 当新节点重新 `INSERT`，`memory_id` 换成新 id |
| 同一棵蓝图重复发布 | 幂等：不重复插入，只更新变化 |
| 发布中间节点被删 | 子节点在删除时就已上提到祖父级，不会跟着消失 |
| `project` 层节点没填项目名 | 发布被拒，整批不写（`BEGIN IMMEDIATE` + 回滚） |
| 节点标了 `adopt=1` | 只校验原记忆还在，然后补 `memory_tree` 边；不 `UPDATE`、不 `INSERT` 记忆行 |
| 借来的记忆已经被删 | 发布被拒（`409`），整批回滚——不能让一条树边指向不存在的行 |

发布在一个 SQLite 事务里完成；任一节点失败则整批回滚，不会留下半棵树。

回滚到某次发布时，`blueprint_publishes.detail.backup` 里存着那次发布前的整行镜像和发布后的树边：树边按快照整体重建；那次新建的行改成归档（`status='archived'`，不删行）；更新过的行恢复发布前整行；发布之后又被改过的行（`updated_at` 晚于发布时刻）跳过，不吞掉后来的改动。回滚不动 `memory_links`，也不改蓝图草稿；已发布节点仍指向原记忆 id，重新发布就能把归档行激活。`backup.dbPath` 是 sidecar 里的自由 JSON，回滚打开目标库前必须重新过工作区围栏：只接受当前工作区内、文件名为 `memory.db` 的路径，越界直接 409，绝不打开或改写工作区外的库。

## 5. HTTP 接口

前缀 `/api/memory-nebula`，全部走既有围栏：Host/Origin/Peer 校验 + 非 GET 的 `allowWrite`（loopback Origin）+ 演示模式只读。

| 方法与路径 | 作用 |
| --- | --- |
| `GET /blueprints` | 蓝图列表 + 可选工作区（`{path,title,nodes}`） |
| `POST /blueprints` | 新建草稿 `{title, project, workspace}` |
| `GET /blueprint?id=` | 蓝图详情 + 节点数组 |
| `POST /blueprint` | 改标题/项目/工作区 |
| `POST /blueprint?action=delete` | 删除草稿（不动已发布的记忆行） |
| `POST /blueprint/node` | 新增或更新节点（带 `id` 即更新） |
| `POST /blueprint/node?action=delete` | 删除节点，子节点上提 |
| `GET /blueprint/candidates?id=&q=&limit=` | 在工作区记忆库里按标题/正文搜已有记忆，给「收编」用 |
| `POST /blueprint/adopt` | 收编 `{blueprintId, memoryId, parentId?, dirName?}`，返回新节点 |
| `POST /blueprint/duplicate` | 复制整张蓝图 `{id, title?}`：新 id、节点全带上、借来的节点在副本里落成普通草稿 |
| `GET /blueprint/preview?id=` | 发布预演（只读）：会新建/更新/挂位置各几条、树边几条，以及拦住发布的理由 |
| `GET /blueprint/export?id=` | 导出成可带走的 JSON（结构、层级、顺序；不含记忆引用与发布状态） |
| `POST /blueprint/import` | 导入一份导出的 JSON：新建草稿，父子关系按文件里的 id 重映射；工作区留空，导入后自己选 |
| `POST /blueprint/publish` | 发布，随后强制重建一次星图 |
| `POST /blueprint/rollback` | 回滚到某次发布（body: `id`、`publishId`），恢复树边与正文，随后重建星图 |

错误沿用 `http.js` 外层的 `err.status`：400 参数不对、404 找不到。

## 6. 界面

- 入口：星图页面（`vendor/dsh-memory-nebula/lib/web/index.html`）项目栏里的「蓝图」按钮。
- 页面：`blueprint.html` + `blueprint.js`，同源静态文件，无构建步骤。
- 三栏：左蓝图列表 / 中树画布 / 右「蓝图信息 + 节点检查器」。
- 画布：绝对定位节点卡 + SVG 贝塞尔连线，支持拖拽平移、滚轮缩放、适应窗口；把一个节点拖到另一个节点上、松手即换父（粉色虚框标落点，自己的子孙不可作落点），拖到空白处位置不变。左上角有查找框：输入标题或正文片段，命中的节点打黄框，回车逐个跳过去（当前那个是绿框），Esc 清空。
- 检查器：父节点（下拉，不能选自己和自己的子孙）、标题、层级、重要性（1–4，带「采用建议」）、项目、project 子类、topic 目标句、同层顺序（↑ 上移 / ↓ 下移，键盘 Alt+↑/↓）、关键词、正文、保存/加子节点/删除。已发布的节点多一个「再挂一个位置」：选新父点「挂上去」，同一记忆就多一个位置；服务端会拒绝挂到自己的下游（成环）。换父节点只发 `{id, parentId}`，正文原样保留。
- 自动保存：输入停 700ms 就落草稿，检查器底部显示「已自动保存 hh:mm:ss」；切节点、切蓝图、发布前都会先把未到点的那次改动立刻发出去。正文为空时不自动保存（服务端会拒），只提示「正文还空着」。
- 发布前弹确认，发布后刷新列表与详情，提示「已发布 N 条（新 X / 更 Y）」；蓝图信息栏底部列最近 5 次发布（时间 · 写几条 · 新几条 / 更几条），每条带「回滚」按钮，确认后提示恢复的树边/正文/归档/跳过条数。
- 列表：悬停条目右上角出现 ✕，删除前要确认；只删草稿与节点，已经发布出去的记忆一条都不动。删的若是当前这张，会自动打开剩下的第一张。永久删除（只允许回收站里的条目）会按发布历史里的目标库路径，清掉这张图在 `memory_tree` 里的所有父子边，但保留每一条记忆行；目标库不存在或本来就没有这张图的边就跳过；库被锁住/损坏时永久删除会被拒绝，蓝图留在回收站，等库可用后再删一次即可。
- 发布预览：点「发布预览」先看会发生什么——新建几条、更新几条、挂几个位置、写几条树边；缺工作区、缺表、项目层没填项目名、借来的记忆没了都会直接列出来，不会等到按发布才报错。
- 导出 / 导入：信息栏里的「导出 JSON」存成 `*.blueprint.json`；「导入 JSON」读回一份文件，建成新草稿并直接打开。往返不丢标题、层级、关键词、目标句与顺序，id 全部换新。导入文件按不可信 JSON 处理：重复节点 id 与自指/父子环在落库前拒绝（400 `BLUEPRINT_IMPORT_DUPLICATE_ID` / `BLUEPRINT_IMPORT_CYCLE`），不会留下半张图；父 id 不在文件里时仍按根处理。
- 复制：信息栏里的「复制这张蓝图」把整张图连层级带顺序复制成一张新草稿（标题自动加「（副本）」）。借来的节点在副本里落成普通草稿——两张图发布时不会去抢同一条记忆的树边。
- 收编：信息栏里的「从记忆库收编」输入框回车即搜（标题/正文，最多 8 条），点结果就挂到当前选中节点下面（没选就放根层）。借来的节点在检查器里只读正文（只留「加子节点 / 从蓝图里移除」），画布上左上角挂一枚粉色「借用」徽标，和「已发布」区分开。
- 多位置：同一条记忆发布后挂了不止一处时，节点左上角显示「N 处」，画布上用粉色虚线把这几张卡串起来（左下角有图例），检查器里列出每一处（第几处 · 标题 · 根层与否），点一下就把镜头挪过去。检查器里还有「再挂一个位置」：选一个新父（或根层）点「挂上去」，同一记忆就多一个位置，不用再搜一次；候选里已经排除了自己、自己的下游和已经挂着这条记忆的父。画布只画草稿自己的父子边，不会把同一记忆的几条树边叠在一起。

## 7. 已经接上的联动

1. **AI 读得到树**：`lib/macro/tree.js` 的 `treeNote()` 在 `memory_read` 的回执里补一行「蓝图树：第 N 层；父 …（2 个位置）；子 N 条：…」。它直接读工作区库的 `memory_tree`，没有树边就一个字都不加；多父时列出前三个位置、取离根最近的高度。发布后的节点仍是普通记忆，`memory_update` 照常改正文。
2. **星图里画树边**：nebula 建图时读 `publishedTree()`，把父子边以 `type: 'tree'` 合进图；剪枝阶段与手工边同级保留，颜色 `#ff9ed8`，图例叫「蓝图父子」。星图里点 × 不会断树边，只提示去蓝图里改。
3. **发布历史与回滚**：每次发布往 `blueprint_publishes` 记一行（发布时刻、写了几条、新建几条、更新几条、节点到记忆 id 的明细，以及 `backup` 快照）。`GET /api/memory-nebula/blueprint/publishes?id=…&limit=…` 读出，编辑页列最近 5 次，`canRollback` 为真时给出「回滚」按钮。写历史失败不会把已提交的发布回滚——历史是台账，不是事务的一部分。
4. **反向长树（收编）**：已有记忆不用先复制进草稿——搜到就直接挂上树，发布后 `memory_tree` 里有它的位置，`memory_read` 立刻报「第 N 层、父是谁」。原文归记忆库管，蓝图只决定「挂在哪」。
5. **星图里直接挂进蓝图**：详情里点「挂进蓝图」，选一张蓝图就把这条记忆挂到它的根层（快照与示例星系不露这个按钮）；收编后给一条「去蓝图页」的路（带 `?id=…` 直接打开那一张），正文一个字不改。

## 8. 边界与还没做的

发布回滚已在 0.55.3 接上，画布上的双父编辑已在 0.55.2 接上。仍要记住四条边界：

1. **回滚只覆盖发布写入的行与树边**：不恢复 `memory_links`、不恢复被别的工具改过的层级/标签，也不改蓝图草稿。
2. **发布之后又被改过或删掉的行会跳过**：回滚不吞后来的改动；行已经不在了也只在结果里计一条跳过。
3. **旧版本发布没有快照**：0.55.3 之前的发布明细只有写过的 id，没有 `before` 镜像，接口会返回 409，只能改草稿重发。
4. **回滚目标库必须仍在当前工作区**：发布明细里的 `backup.dbPath` 即使被篡改或搬迁，也不会被当作可写路径；越界返回 409，外部库一个字节都不动。

## 9. 相关文件

| 文件 | 作用 |
| --- | --- |
| `vendor/dsh-memory-nebula/lib/host/blueprint.js` | 蓝图数据层与发布逻辑 |
| `vendor/dsh-memory-nebula/lib/host/store.js` | sidecar 建表（含 `blueprints` / `blueprint_nodes`） |
| `vendor/dsh-memory-nebula/lib/host/http.js` | 路由与围栏 |
| `vendor/dsh-memory-nebula/lib/host/graph.js` | 建图时合并 `tree` 边、剪枝保护 |
| `lib/macro/tree.js` | AI 侧读树（`treeNote`），接进 `memory_read` |
| `vendor/dsh-memory-nebula/lib/web/blueprint.html` / `.js` | 编辑页 |
| `vendor/dsh-memory-nebula/lib/web/index.html` | 星图页面上的入口 |
| `tools/probe-blueprint.mjs` | 数据层、发布历史、收编、换父、排序、回滚路径围栏、导入图结构探针（57 条判据） |
| `tools/smoke-blueprint.mjs` | 端到端冒烟（15 条判据） |
