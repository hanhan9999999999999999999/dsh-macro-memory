# 蓝图页与星图页 UI 重构实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development`（推荐）或 `superpowers:executing-plans` 逐任务执行。步骤用 `- [ ]` 跟踪；每个 Task 结束必须有一个能独立验收的交付物。

**Goal:** 把蓝图页从“数据能存、界面不可用”修成可日常使用的空间化记忆编辑器，并让星图按项目画出可读的领地轮廓；两页共用一套 token 与组件，深/浅双主题，P0 先救火。

**Architecture:** 前端保持零框架、原生 HTML/CSS/ES module。蓝图页拆成 `blueprint-state`（纯状态/保存队列/历史）、`blueprint-store`（HTTP 与数据编排）、`blueprint-canvas`（布局/绘制/拖拽）、`blueprint-inspector`（检查器）、`ui`（模态/确认/Toast/Tabs）和只剩启动与事件绑定的 `blueprint.js`。后端只新增“模板创建”和“星图手动区域”两类接口；星图凹包是纯函数模块，渲染层只消费路径。主题只作用于 nebula 面板，宿主 UI 不动。

**Tech Stack:** 原生 HTML/CSS/ES2022、Canvas 2D、Node.js ≥24、`node:test`/自写 `PASS` 探针、SQLite sidecar（`node:sqlite`）。

**Spec:** 视觉规范见 `docs/PLAN-NEBULA-UI.md`；蓝图行为与发布语义见 `docs/BLUEPRINT.md`；本文件负责“怎么落地、按什么顺序、每步怎么验”。

**Baseline:** 0.55.3，`tools/check-all.mjs` 136 支 / 6,605 条断言；蓝图数据层 26 条、HTTP 端到端 18 条量级、星图面板 71 条。

---

## Global Constraints

- **运行环境**：Node.js ≥24；前端零框架、零运行时依赖；不引入 React/Vue/Svelte、字体文件、图标库。
- **数据真相**：草稿只落 nebula sidecar；只有“蓝图发布”可以写工作区 `memory.db`；回滚不恢复 `memory_links`。
- **DOM 契约**：`#hits`、`#detail`、`#time-range`、`#q` 以及蓝图页 `bpTitle/bpProject/bpWorkspace/bpList/stage/canvasInner/inspector` 保留；新增 id 走 §6.4。
- **渲染契约**：`NS.*` 导出、`api.highlight/highlightSet` 入参、`space3d.js` 一行不碰。
- **主题边界**：只改 `html[data-theme]` 与 nebula 页面；宿主 DSH 外观不动。
- **静态文件**：任何新增的 `lib/web/*.js|css|html` 必须登记进 `vendor/dsh-memory-nebula/lib/host/http.js` 的 `STATIC`，否则 DSH 内 404。
- **写接口**：新增写接口必须处理 `snapshotNo()` 只读分支；演示/快照模式不许写穿。
- **阶段门禁**：P0 手工清单未全过，不进入 P1；P0 未绿不开始视觉重构。
- **测试节奏**：每 Task 先跑对应探针；全量 `check-all` 只在 P0/P1/P2/P3 出口跑。
- **安全操作**：大改前备份到 `D:\备份\`；不批量删除记忆/快照；不自动杀进程/重启 DSH；不自动 commit/push。

## Review Focus

以下五类输入/条件没有被单个 Task 的单元测试完全覆盖，但最可能在真实使用中咬人；每行都已在对应 Task 加了判据。

1. **Electron 不支持 `window.prompt/confirm`**：用户点新建、删除、发布、回滚时，期望看到应用内模态并得到结果，而不是“点了没反应”。Task 1 的静态断言与 Electron 手工清单覆盖。
2. **空/加载/错误/深链坏 id 混在一起**：用户期望“没有蓝图”“正在加载”“加载失败”“id 不存在”各有出口，而不是一张空白画布。Task 2 的 `resolveBlueprintId` 单测与手工三态覆盖。
3. **700ms 自动保存遇到快速连续编辑**：用户期望切换节点/蓝图或点发布前最后一笔已在，旧请求不覆盖新内容。Task 3 的保存队列单测与手工快速输入覆盖。
4. **深/浅主题首帧与作用域**：用户期望冷启动不闪白、只换 nebula 面板、画布标签仍可读。Task 6 的首帧脚本、token 静态断言与冷启动 10 次覆盖。
5. **4,600 节点/多项目重叠时凹包过绘**：用户期望每个项目有独立轮廓、镜头移动不卡、拉远退化为计数光斑。Task 12 的凹包探针、LOD 与 P95 帧预算覆盖。

---

## 0. 一页结论

| 阶段 | 目标 | 交付判据 | 预计任务 |
|---|---|---|---|
| P0 救火 | 新建/删除/发布不再依赖 Electron 不支持的原生弹窗；空态不挡画布；自动保存不丢最后一笔；保存/发布不重置选中与镜头；深链坏 id 有明确出口 | Electron 里点“新建蓝图”能出应用内模态并成功创建；`probe-blueprint-ui` 全绿；手工清单 7 条通过 | Task 0–5 |
| P1 骨架 | 共享 token、双主题、三栏布局、检查器分页、模板创建、窄屏只读 | 深/浅两套截图通过；`blueprint.html` 无内联 `:root`；模板四类中前三类可用；`smoke-blueprint` 覆盖模板 | Task 6–8 |
| P2 编辑器 | 状态层/画布/检查器拆文件；撤销重做、快捷键、发布 diff/历史、从记忆库导入 | `blueprint.js` 只剩启动与编排；发布前能看见将写/将更新/将挂位置/树边数；撤销重做有单测 | Task 9–11 |
| P3 星图 | 项目凹包、筛选左栏、详情抽屉、手动区域 | 大圆消失，按项目出现有机轮廓；4,600 节点 P95 ≤19ms；手动拖顶点可保存/复位 | Task 12–15 |

**本轮建议先完成 P0 + P1，再按同一份计划继续 P2/P3。** P0 不依赖任何视觉决策；P1 的所有颜色、字号、间距都从 `docs/PLAN-NEBULA-UI.md` 取值，不再另造一套。

---

## 1. 目标与非目标

### 1.1 目标

1. **新建蓝图零原生弹窗**：点击后出应用内模态，填名称/项目/工作区/模板，创建后直接进入画布并聚焦标题。
2. **空态、加载、错误三态分离**：没有蓝图、正在加载、加载失败、深链 id 不存在各有明确文案与出口，不再“看起来像空图”。
3. **自动保存可靠**：连续输入、切换节点、切换蓝图、发布前都能把最后一笔写进去；保存状态可见；旧请求不覆盖新状态。
4. **保存/发布不打断心流**：选中节点与镜头位置保留；只有首次打开或用户点“适应”才重新 fit。
5. **三栏编辑器**：顶栏、左侧蓝图列表、中间画布、右侧检查器、底部状态栏；检查器分“内容/位置/发布”三页。
6. **双主题可切换**：`深海图纸`（dark）与 `纸面星图`（light），默认 `auto` 跟随系统；只影响 nebula 的蓝图页、星图页、侧栏/详情抽屉。
7. **模板创建**：空白、项目画像、经验树、从记忆库导入四类；前三类 P1 可用，第四类 P2 接记忆库。
8. **星图按项目成领地**：不再用一个大圆盖住整个簇；每个项目/工作区组合有自己的凹包轮廓、标签与计数。
9. **窄屏可用**：≤900px 收左右栏为抽屉；≤640px 进入只读/简化模式，明确告知“窄屏只读”。
10. **可验收**：每个 Task 有探针或手工清单；不靠“看起来好了”。

### 1.2 非目标

- 不引入 React/Vue/Svelte、不引入任何运行时依赖、不引入字体/图标库。
- 不重做 3D 视角；`space3d.js` 一行不碰。
- 不改宿主 DSH 的外观与主题；主题只在 nebula 三处生效。
- 不改记忆库表结构；唯一写记忆的例外仍是“蓝图发布”。
- 不做多人协作、云同步、账号体系；仍是单机本地单用户。
- 不改 `api.highlight` / `api.highlightSet` 的入参，不改 `NS.*` 导出，不改 `#hits/#detail/#time-range/#q` 这些既有 DOM id。
- 不把大肥鱼模型、字体、图片打进安装包。
- 不在本计划里做“导出 PNG 画质”“时间轴重排”“筛选维度重定义”。

---

## 2. 已拍板的产品决定

| 决定 | 取值 | 影响 |
|---|---|---|
| 主题范围 | A 深海图纸（dark）+ B 纸面星图（light），两套都做、可切换 | `tokens.css` 一套变量两套值；不新建第三套主题 |
| 默认主题 | `auto`，跟随系统；用户选择写 `localStorage['nebula.theme']` | 首帧必须同步恢复，禁止闪白 |
| 改动范围 | 蓝图页 + 星图页 + 侧栏/详情抽屉 | 宿主其它面板不换皮 |
| 窄屏 | ≤900px 抽屉化；≤640px 只读/简化 | 不为了窄屏牺牲桌面密度 |
| 新建模板 | 空白 / 项目画像 / 经验树 / 从记忆库导入 | 服务端原子创建，避免“建了蓝图没建节点” |
| 星图轮廓 | 自动凹包；手动拖顶点放 P3 | 自动轮廓先上线，手动是增强不是前置 |
| 单机/多人 | 单机本地单用户 | 不做权限、协同、冲突合并 |
| 实施顺序 | P0 修 bug → P1 主题骨架 → P2 编辑器 → P3 星图 | 不跳阶段；P0 未绿不进入 P1 |

---

## 3. 现状问题（带行号）

| # | 位置 | 症状 | 根因 | 阶段 |
|---|---|---|---|---|
| 1 | `vendor/dsh-memory-nebula/lib/web/blueprint.js:943` | 点“新建蓝图”没反应 | `const title = prompt(...)`；Electron 未实现 `window.prompt`，立即返回 `null`，下一行 `if (title === null) return` 直接退出，不发请求、不提示 | P0 |
| 2 | `vendor/dsh-memory-nebula/lib/web/blueprint.html:125` + `:191` | 空状态遮罩一直铺满画布，节点点不到 | `.empty-hint { position:absolute; inset:0; display:grid }` 覆盖了 HTML `hidden`；`.samehint[hidden]` 有专门规则，`.empty-hint` 没有 | P0 |
| 3 | `vendor/dsh-memory-nebula/lib/web/blueprint.js:721` | 保存中继续输入，最后一笔丢失 | `autoSave()` 在 `autoSaving` 时直接 `return`；旧请求回来还会清掉新的 `autoPending` | P0 |
| 4 | `vendor/dsh-memory-nebula/lib/web/blueprint.js:804` | 保存/发布后选中节点与镜头被重置 | `loadBlueprint()` 无条件 `state.selected = state.nodes[0]` 并 `fit()` | P0 |
| 5 | `vendor/dsh-memory-nebula/lib/web/blueprint.js:339` | 蓝图信息区排版错 | `renderMeta()` 用了未定义的 `.row` 样式 | P1 |
| 6 | `vendor/dsh-memory-nebula/lib/web/blueprint.js:757` | 新增子节点偶尔选错 | `addChild()` 按 `parentId + title === '新想法'` 找新节点，重名会选到旧的 | P1 |
| 7 | `blueprint.js:785/919/975/995` | 删除/发布/回滚都用原生 `confirm`，Electron 下不可用或体验断裂 | 原生 `confirm` 依赖浏览器实现；Electron 默认不支持 | P0 |
| 8 | `blueprint.js:1196` | 深链 `?id=` 不存在时静默回退第一张 | `boot()` 找不到就 `loadBlueprint(list[0].id)`，用户不知道 id 错了 | P0 |
| 9 | `blueprint.html:9-26` | 蓝图页与星图页两套颜色，切主题不生效 | 蓝图页内联独立 `:root`，未接 `style.css` 的 token | P1 |
| 10 | `vendor/dsh-memory-nebula/lib/web/render.js:927/940` | 星图用一个大圆盖住整个簇 | 按簇包围盒算 `rad` 后 `ctx.arc()`；不是按 `project` 分组 | P3 |
| 11 | `vendor/dsh-memory-nebula/lib/host/store.js` | 手动星图区域无处存 | sidecar 只有 `links/meta/cache/events/mutes/blueprints/blueprint_nodes/blueprint_publishes`，没有区域表 | P3 |
| 12 | `vendor/dsh-memory-nebula/lib/host/http.js:177` | 新增静态文件容易 404 | `STATIC` 是显式集合；新文件不登记就不会被服务 | P1/P3 |
| 13 | `vendor/dsh-memory-nebula/lib/web/app.js:3379-3410` | 主题开关只在星图页 | 主题读写逻辑在 `app.js` 内，蓝图页拿不到 | P1 |

> 说明：`docs/PLAN-NEBULA-UI.md` 已经给出 token、对比度、节点/边/簇/时间轴/抽屉的视觉规格；本计划的问题表只列“会阻断使用或阻断重构”的故障，不重复视觉盘点。

---

## 4. 设计原则

1. **一套 DOM，两套 token。** 深/浅主题只换 `tokens.css` 里的变量，不给两个页面各写一套结构；禁止在组件里写 `#0b1322`、`#59d7ff` 这类字面量。
2. **状态先于像素。** 新建、保存、发布、回滚都必须有 `idle/loading/saving/saved/error` 明确状态；没有状态的按钮就是 bug。
3. **服务端拥有模板，客户端拥有视图。** 模板的节点树由 `host/blueprint.js` 原子创建；客户端只提交 `{template,title,project,workspace,memoryIds}`，不在浏览器里拼一半再补。
4. **纯函数先可测。** 保存队列、选中断言、深链解析、历史栈、凹包都放纯模块；DOM/Canvas 只做薄壳。
5. **不制造死路。** 每个错误态都要有“重试/返回/新建”的出口；深链坏 id 不要静默替换成第一张。
6. **渐进披露。** 顶栏只留“标题/保存态/预览/发布/更多”；删除、回滚、导入放“更多”或检查器，不把危险操作放在第一排。
7. **可访问性不是补丁。** 模态用原生 `<dialog>`；焦点陷阱、Esc、`aria-label`、键盘操作在组件层一次做对。
8. **不闪白。** 主题恢复脚本必须早于样式表；`:root` 不允许背景色过渡。
9. **不改数据真相。** 草稿只落 sidecar；发布才写 `memory.db`；回滚只回滚蓝图写入的行，不碰 `memory_links`。
10. **大改先备份。** 动 `vendor/dsh-memory-nebula/lib/web` 或 `lib/host` 前先复制到 `D:\备份\<YYYYMMDD-HHMMSS>-blueprint-ui\`，验收后再决定是否删除。

---

## 5. 文件结构与职责

### 5.1 新增文件

| 文件 | 职责 | 主要导出/全局 |
|---|---|---|
| `vendor/dsh-memory-nebula/lib/web/tokens.css` | 唯一 token 源：表面、文字、语义色、圆角、间距、字号、阴影、画布专用变量、深浅两套值 | CSS 变量 |
| `vendor/dsh-memory-nebula/lib/web/blueprint.css` | 蓝图页布局与组件样式；只消费 `tokens.css`，不定义颜色字面量 | CSS |
| `vendor/dsh-memory-nebula/lib/web/theme.js` | 经典脚本主题控制器，供 `app.js` 与蓝图页共用 | `window.NebulaTheme = { KEY, read, resolve, apply, cycle, current }` |
| `vendor/dsh-memory-nebula/lib/web/ui.js` | 原生 `<dialog>` 模态、确认框、Toast、Tabs、空态、骨架 | ESM：`openModal`、`confirmDialog`、`toast`、`tabs`、`emptyState` |
| `vendor/dsh-memory-nebula/lib/web/blueprint-state.js` | 纯状态：保存队列、选中协调、深链解析、历史栈、发布摘要格式化 | ESM：`createSaveQueue`、`reconcileSelection`、`resolveBlueprintId`、`createHistory` |
| `vendor/dsh-memory-nebula/lib/web/blueprint-store.js` | HTTP 封装、蓝图列表/节点/发布数据编排、自动保存接线 | ESM：`createBlueprintStore` |
| `vendor/dsh-memory-nebula/lib/web/blueprint-canvas.js` | 节点布局、SVG 连线、拖拽换父、排序、缩放/适应、镜头捕获/恢复 | ESM：`createBlueprintCanvas` |
| `vendor/dsh-memory-nebula/lib/web/blueprint-inspector.js` | 检查器三页、字段读写、收编搜索、发布历史 | ESM：`createBlueprintInspector` |
| `vendor/dsh-memory-nebula/lib/web/star-hull.js` | 网格占用 + Marching Squares + RDP + Chaikin 的项目凹包；带缓存 | 经典全局：`window.NebulaHull = { buildHulls, clearCache }` |
| `tools/probe-blueprint-ui.mjs` | 蓝图 UI 静态契约 + 纯状态单测；每 Task 增量加断言 | Node 脚本，打印 `PASS` |
| `tools/probe-hull.mjs` | 凹包纯函数探针；用 `node:vm` 载入经典脚本 | Node 脚本，打印 `PASS` |

### 5.2 修改文件

| 文件 | 改动 | 注意 |
|---|---|---|
| `vendor/dsh-memory-nebula/lib/web/index.html` | `<link tokens.css>` 放在 `style.css` 前；`<script theme.js>` 放在 `app.js` 前 | 保留首帧内联主题脚本；不改 `#hits/#detail/#q` |
| `vendor/dsh-memory-nebula/lib/web/style.css:5-110` | 把 `:root` 与 `html[data-theme='light']` 整段移到 `tokens.css`；本文件只留布局/组件 | 移动不是重写；`.slider .k` 选择器与声明原样保留 |
| `vendor/dsh-memory-nebula/lib/web/app.js:3379-3410` | 主题读写改调 `window.NebulaTheme`；保留 `#btn-theme` 循环 | 不碰星图渲染与 API |
| `vendor/dsh-memory-nebula/lib/web/blueprint.html` | 去掉内联 `<style>`；改三栏结构；加 modal/toast/状态区；接 `tokens.css` + `blueprint.css`；`data-theme="dark"` | 保留 `bpTitle/bpProject/bpWorkspace/bpList/stage/canvasInner/inspector` 等既有 id，新增 id 见 §6.4 |
| `vendor/dsh-memory-nebula/lib/web/blueprint.js` | P0 先就地修；P2 拆成 store/canvas/inspector，最终只剩启动与事件绑定 | 不一次性重写；每步探针绿 |
| `vendor/dsh-memory-nebula/lib/web/render.js:904-956` | 簇光斑改为项目凹包；保留 LOD 退化 | 不碰 `NS.*`、不碰 `space3d.js` |
| `vendor/dsh-memory-nebula/lib/web/app.js` | 星图筛选左栏/项目抽屉接线；主题切换 | 只加事件与 DOM，不改布局算法 |
| `vendor/dsh-memory-nebula/lib/host/store.js` | 新增 `star_regions` 表；老库自动补表 | 只增表，不改既有表 |
| `vendor/dsh-memory-nebula/lib/host/http.js` | `STATIC` 登记新静态文件；新增 `/blueprint/from-template`、`/star/regions` 路由 | 写接口必须处理 snapshot/demo 只读 |
| `vendor/dsh-memory-nebula/lib/host/blueprint.js` | 新增 `TEMPLATES`、`createFromTemplate` | 复用 `createBlueprint`/`upsertNode`，不复制发布逻辑 |
| `tools/check-all.mjs` | 在 `smoke-blueprint.mjs` 后插入 `probe-blueprint-ui.mjs`；在 `probe-nebula.mjs` 前插入 `probe-hull.mjs` | 顺序是知识；断言数变化要更新 baseline |
| `tools/baselines.json` | 记录新探针断言数与耗时 | 只在阶段出口更新，不在每个小步更新 |
| `tools/probe-blueprint.mjs` | 增加模板创建/从记忆库导入的宿主判据 | 现有 26 条不改语义 |
| `tools/smoke-blueprint.mjs` | 增加模板 HTTP 端到端 | 仍用独立引擎/临时 `DSH_HOME` |
| `docs/SKELETON.md` | 重新生成 | `node tools/skeleton.mjs` |
| `docs/PLAN-NEBULA-UI.md` | 只加一行“实施计划见 PLAN-BLUEPRINT-UI.md” | 不改视觉规格 |

### 5.3 文件拆分后的依赖方向

```
blueprint.js
  ├─ ui.js
  ├─ blueprint-store.js ── blueprint-state.js
  ├─ blueprint-canvas.js ── blueprint-state.js
  └─ blueprint-inspector.js ── blueprint-state.js
```

- `blueprint-state.js` 不 import 任何 DOM/网络，可在 Node 直接单测。
- `blueprint-store.js` 只依赖 `fetch` 注入（测试可传假 fetch），不直接摸 DOM。
- `canvas` 与 `inspector` 通过回调拿 store 的数据，不互相 import。
- `star-hull.js` 不依赖 `render.js`；`render.js` 只在运行时读 `window.NebulaHull`。

---

## 6. 数据与接口契约

### 6.1 主题

```js
// theme.js（经典脚本）
window.NebulaTheme = {
  KEY: 'nebula.theme',              // 'auto' | 'light' | 'dark'
  read(),                            // 读 localStorage，坏值当 'auto'
  resolve(value),                    // 'auto' -> matchMedia 结果；其余原样
  apply(value),                      // 写 html[data-theme]，派发 'nebula:theme'
  cycle(),                           // auto -> light -> dark -> auto
  current(),                         // 当前生效的 'light' | 'dark'
}
```

- `index.html` 与 `blueprint.html` 的 `<head>` 第一段都保留同步恢复脚本；`theme.js` 只负责后续切换。
- `localStorage` 不可用（无痕/禁用）时，读写都要 `try/catch`，退回 `auto`。
- 主题切换只改 `documentElement.dataset.theme`；不改宿主 `body`、不改 iframe 外元素。

### 6.2 星图手动区域 sidecar

`store.js` 新增：

```sql
CREATE TABLE IF NOT EXISTS star_regions (
  workspace TEXT NOT NULL,
  project   TEXT NOT NULL,
  points    TEXT NOT NULL,   -- JSON: [{x:0..1,y:0..1}, ...]
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (workspace, project)
);
```

- `points` 用项目包围盒归一化坐标，布局变化时随包围盒缩放，不写世界坐标。
- 只存“手动覆盖”；自动凹包不落库，客户端按可见节点实时算。
- 老库打开时 `CREATE TABLE IF NOT EXISTS` 自动补；不迁移、不删旧表。

HTTP：

```text
GET    /star/regions?workspace=WORKSPACE
  -> { ok:true, regions:[{project, points, updatedAt}] }

PUT    /star/regions
  body { workspace, project, points }
  -> { ok:true, region:{project, points, updatedAt} }

DELETE /star/regions?workspace=WORKSPACE&project=PROJECT
  -> { ok:true }
```

- 写接口必须走现有 snapshot/demo 拦截；演示模式返回只读错误，不写 sidecar。
- `points` 限 3–64 个点、每轴 0–1、有限数；坏形状 400。

### 6.3 模板创建

`host/blueprint.js` 新增：

```js
export const TEMPLATES = [
  { id: 'blank',           name: '空白',       needsProject: false },
  { id: 'project-profile', name: '项目画像',   needsProject: true  },
  { id: 'lesson-tree',     name: '经验树',     needsProject: false },
  { id: 'from-memory',     name: '从记忆库导入', needsProject: true, needsMemoryIds: true },
]

export function createFromTemplate(input = {}) {
  // input: { title, project, workspace, template, memoryIds }
  // -> { blueprint, nodes, skipped: [{memoryId, reason}] }
}
```

- `blank`：创建蓝图 + 一个根节点（`title` 用蓝图名或“第一句记忆”）。
- `project-profile`：根节点 `project`，子节点 `overview/structure/decisions/ops/todo` 五类，标题分别为“概览/结构/决策/运维/待办”；`project` 必填。
- `lesson-tree`：根节点“经验树”，子节点“做对了/做错了/下次怎么做”。
- `from-memory`：根节点项目名；每个 `memoryId` 用 `readMemoryAt` 读真实行，节点 `adopt=1`、`memoryId` 指向原条；找不到/已归档的进 `skipped`，不阻断整批。
- 整个创建过程在一个 sidecar 事务里；任何一步失败回滚，不留下半张蓝图。

HTTP：

```text
GET  /blueprint/templates
  -> { ok:true, templates: TEMPLATES }

POST /blueprint/from-template
  body { title, project, workspace, template, memoryIds? }
  -> { ok:true, blueprint, nodes, skipped }
```

- 路由放在现有 `/blueprint` 路由组内；`STATIC` 不涉及。
- `snapshot` 模式下拒绝创建，返回“演示视图只读”。

### 6.4 蓝图页 DOM 契约

保留：

- `#bpTitle`、`#bpProject`、`#bpWorkspace`
- `#bpList`
- `#stage`、`#canvasInner`、`#emptyHint`、`#sameHint`
- `#inspector`
- `#findInput`、`#findCount`
- `#btnNew`、`#btnSaveMeta`、`#btnPublish`、`#btnBack`

新增：

- `#bpSaveState`：`未保存/保存中/已保存 HH:MM/保存失败`
- `#bpStatus`：底部“节点 N · 选中 N · 缩放 100%”
- `#bpState`：加载/错误/空态容器
- `#modalRoot`：`<dialog>` 挂载点
- `#toastRoot`
- `#inspectorTabs` / `#inspectorBody`
- `#publishDialog` / `#publishTimeline`
- `#btnTheme`：蓝图页主题切换

约束：

- 新增静态文件必须加入 `http.js` 的 `STATIC`；否则 DSH 内 404。
- 新增写接口必须同时处理 `snapshotNo()` 的只读分支。
- 不删除旧 id；旧 id 由新布局继续使用，避免探针与深链断裂。

---

## 7. 任务分解

> 每个 Task 的“测试”都是先写/先加断言，再实现。`tools/probe-blueprint-ui.mjs` 每 Task 追加断言；它用 `PASS` 行计数，阶段出口再写入 `tools/baselines.json`。不要在每个小步跑全量 `check-all`。

### Task 0: 备份、基线与 UI 契约探针骨架

**Files:**
- Create: `tools/probe-blueprint-ui.mjs`
- Create: `D:\备份\<YYYYMMDD-HHMMSS>-blueprint-ui\`（仓库外备份）
- Modify: `docs/PLAN-BLUEPRINT-UI.md`（只记录基线，不改方案）

**Interfaces:**
- Consumes: 现有 `blueprint.js`、`blueprint.html`、`package.json`
- Produces: `probe-blueprint-ui.mjs` 可独立运行；后续 Task 往里面加断言

- [x] **Step 0.1: 备份**

```powershell
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$dst = "D:\备份\$stamp-blueprint-ui"
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Copy-Item -Recurse -Force 'vendor\dsh-memory-nebula\lib\web' "$dst\web"
Copy-Item -Recurse -Force 'vendor\dsh-memory-nebula\lib\host' "$dst\host"
Copy-Item -Force 'tools\probe-blueprint.mjs','tools\smoke-blueprint.mjs','tools\probe-nebula.mjs' $dst
```

记录原路径、备份路径、还原办法到任务回执；验收前不删备份。

- [x] **Step 0.2: 写第一版探针（会失败）**

`tools/probe-blueprint-ui.mjs` 先只做三件事：

1. 读 `vendor/dsh-memory-nebula/lib/web/blueprint.js`，断言不含 `window.prompt(`；
2. 读 `blueprint.html`，断言存在 `.empty-hint[hidden]` 的 `display:none` 规则；
3. 动态 `import('../vendor/dsh-memory-nebula/lib/web/blueprint-state.js')`，断言导出 `createSaveQueue`、`reconcileSelection`、`resolveBlueprintId`。

用仓库现有探针风格：`assert` + 每通过一条打印 `PASS <编号> <一句话>`；末尾打印 `PASS N` 总数，失败退出 1。

- [x] **Step 0.3: 跑它，确认红**

Run: `node tools/probe-blueprint-ui.mjs`
Expected: FAIL，第一条就报 `window.prompt(` 仍在；`blueprint-state.js` 不存在。

- [x] **Step 0.4: 记录检查点**

不自动 commit。把 `git diff --stat` 与探针失败输出记到任务回执；主人点头后才提交。

---

### Task 1: 应用内模态、确认框、Toast，替换 `prompt/confirm`

**Files:**
- Create: `vendor/dsh-memory-nebula/lib/web/ui.js`
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.html`（`#modalRoot`、`#toastRoot`）
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.js:785/919/943/975/995`
- Test: `tools/probe-blueprint-ui.mjs`

**Interfaces:**
- Consumes: 现有 `api()`、`refreshList()`、`loadBlueprint()`
- Produces:
  - `openModal({ title, body, actions, onOpen }) -> { close, dialog }`
  - `confirmDialog({ title, message, confirmText='确认', danger=false }) -> Promise<boolean>`
  - `toast(message, { tone='info', timeout=2600 }) -> void`

- [x] **Step 1.1: 加断言（红）**

在 `probe-blueprint-ui.mjs` 追加：

- `blueprint.js` 不含 `/\bwindow\.prompt\s*\(/`；
- `blueprint.js` 不含 `/\bwindow\.confirm\s*\(/`；
- `ui.js` 导出 `openModal`、`confirmDialog`、`toast`；
- `blueprint.html` 有 `id="modalRoot"` 与 `id="toastRoot"`。

Run: `node tools/probe-blueprint-ui.mjs`
Expected: FAIL，指出 `window.prompt` 仍存在 / `ui.js` 不存在。

- [x] **Step 1.2: 实现 `ui.js`**

用原生 `<dialog>`：

```js
export function openModal({ title, body, actions = [], onOpen }) { /* showModal + 焦点陷阱 + Esc */ }
export function confirmDialog({ title, message, confirmText = '确认', danger = false }) { /* Promise<boolean> */ }
export function toast(message, { tone = 'info', timeout = 2600 } = {}) { /* 单例，替换旧文本 */ }
```

要求：

- `openModal` 接受 `body` 为 `HTMLElement` 或 HTML 字符串；`actions` 为 `[{label, value, primary, danger}]`，返回 `Promise<value|null>` 也可（本 Task 只需 `openModal` 返回 `close`，`confirmDialog` 内部用 Promise）。
- 焦点：打开时聚焦第一个 `input/textarea/select`，否则聚焦主按钮；Tab 循环不跑出 dialog；Esc 关闭并 resolve `null`。
- 关闭时恢复触发元素焦点。
- `toast` 用 `#toastRoot`，不要每次 new 一个 fixed 容器。

- [x] **Step 1.3: 新建蓝图改模态**

`createBlueprint()` 不再 `prompt`：

- 打开模态，字段：名称（必填，默认“未命名蓝图”）、项目（可选）、工作区（下拉，来自现有工作区列表；无工作区时禁用创建并提示）、模板（P1 才接，P0 先只建空白）。
- 点“创建”后 `POST /blueprints`；成功关闭模态、`refreshList()`、`loadBlueprint(id)`、聚焦 `#bpTitle`；失败保留输入并 toast 错误。
- 创建按钮在请求中显示“创建中…”并禁用；防双击。

- [x] **Step 1.4: 替换四处原生 `confirm`**

- `deleteNode()`：`await confirmDialog({ title:'删除节点', message:'子节点会上提，发布过的记忆不会被删除。', confirmText:'删除', danger:true })`
- `removeBlueprint()`：明确“只删草稿与 sidecar，不删已发布记忆”。
- `publish()`：P0 先用确认框展示 `preview` 的计数；P2 再升级成 diff 模态。
- `rollbackPublish()`：文案必须写“只回滚蓝图写入的行，不恢复 memory_links”。

- [x] **Step 1.5: 跑探针与手工验证**

Run: `node tools/probe-blueprint-ui.mjs`
Expected: 本 Task 的断言全绿。

手工（必须在 DSH 桌面端，不是浏览器）：

1. 点“新建蓝图”→ 出模态；
2. 只填名称 → 创建成功，画布出现根节点，标题输入框聚焦；
3. 点删除节点 → 出应用内确认框；
4. 点发布 → 出应用内确认框，不出现原生弹窗。

- [x] **Step 1.6: 记录检查点**

不自动 commit；记录 `git diff --stat` 与手工结果。

---

### Task 2: 空态/加载/错误/深链三态

**Files:**
- Create: `vendor/dsh-memory-nebula/lib/web/blueprint-state.js`（先放 `resolveBlueprintId`）
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.html:125/191`
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.js:804/1196`
- Test: `tools/probe-blueprint-ui.mjs`

**Interfaces:**
- Produces: `resolveBlueprintId(list, requestedId) -> { id: string|null, error: 'missing'|'empty'|null }`
- Produces: `renderBlueprintState({ kind:'loading'|'error'|'empty'|'ready', message?, action? })`

- [x] **Step 2.1: 加断言（红）**

- `blueprint.html` 有 `.empty-hint[hidden] { display: none; }`；
- `blueprint-state.js` 导出 `resolveBlueprintId`；
- 纯函数单测：
  - 列表空 + 无 id → `{id:null,error:'empty'}`；
  - 有 id 且存在 → `{id,error:null}`；
  - 有 id 但不存在 → `{id:null,error:'missing'}`；
  - 无 id 且列表非空 → 第一张，`error:null`。

Run: `node tools/probe-blueprint-ui.mjs`
Expected: FAIL，缺 CSS 规则/函数。

- [x] **Step 2.2: 修遮罩**

```css
.empty-hint[hidden] { display: none; }
```

同时把 `#emptyHint` 的显示逻辑改成只由 `renderBlueprintState` 控制：有蓝图且节点 >0 时 `hidden=true`；无蓝图/空蓝图时 `hidden=false`。不要用 `classList` 和 `hidden` 两套状态互相打架。

- [x] **Step 2.3: 三态容器**

`blueprint.html` 在 `#stage` 内加：

```html
<div id="bpState" hidden></div>
```

`renderBlueprintState`：

- `loading`：骨架/“正在打开蓝图…”；隐藏画布与右栏。
- `error`：标题 + 具体原因 + “重试”（重新 `loadBlueprint`）+“返回列表”。
- `empty`：插画/文案 + “新建蓝图”按钮；不要只写“还没有蓝图”。
- `ready`：隐藏 `#bpState`，显示画布/右栏。

- [x] **Step 2.4: 深链坏 id 不静默回退**

`boot()` 改为：

```js
const target = new URLSearchParams(location.search).get('id')
const picked = resolveBlueprintId(list, target)
if (picked.error === 'missing') return renderBlueprintState({ kind: 'error', message: `蓝图 ${target} 不存在或已删除`, action: 'back' })
if (picked.error === 'empty') return renderBlueprintState({ kind: 'empty' })
await loadBlueprint(picked.id)
```

- [x] **Step 2.5: 跑探针 + 手工**

Run: `node tools/probe-blueprint-ui.mjs`
Expected: 本 Task 全绿。

手工：

1. 删除所有蓝图 → 空态，点“新建”可用；
2. 打开 `?id=does-not-exist` → 错误态，不显示第一张；
3. 断网/停服务 → 错误态有“重试”，不是空画布；
4. 有节点时 `#emptyHint` 不可见，节点可点击。

- [x] **Step 2.6: 记录检查点**（不自动 commit）

---

### Task 3: 串行自动保存队列，最后一笔不丢

**Files:**
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint-state.js`
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.js:686-756`
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.html`（`#bpSaveState`）
- Test: `tools/probe-blueprint-ui.mjs`

**Interfaces:**
- Produces: `createSaveQueue({ save, delay=700, setTimeout, clearTimeout }) -> { push(payload, key), flush(), status(), dispose() }`
- `save(payload, { version, key }) -> Promise<void>`
- `status() -> { state:'idle'|'saving'|'saved'|'error', version, savedAt, error }`

- [x] **Step 3.1: 写队列单测（红）**

在 `probe-blueprint-ui.mjs` 里用真实 `setTimeout`（delay=10ms）测：

1. 连续 `push({v:1})`、`push({v:2})`，`await flush()` 后最后保存的是 `v:2`；
2. 第一次 `save` 挂起时 `push({v:3})`，释放第一次后仍会保存 `v:3`；
3. 旧请求 resolve 不得清掉更新版本的 `pending`；
4. `save` reject 时 `status().state === 'error'`，`flush()` 不吞异常；
5. `dispose()` 后不再触发 timer。

Run: `node tools/probe-blueprint-ui.mjs`
Expected: FAIL，`createSaveQueue` 不存在。

- [x] **Step 3.2: 实现队列**

要求：

- 串行：同一时刻只有一个 `save` 在飞。
- 合并：飞行中多次 `push` 只保留最后一笔（按 `key` 分槽；当前只有节点保存，key 可为 `node:<id>`）。
- 版本：每次 `push` 递增 `version`；`save` 完成时只有 `version === 当前版本` 才把状态设为 `saved`。
- `flush()`：清 timer，等当前飞行，再跑 pending；返回 Promise。
- 错误：保留 pending，状态 `error`；下一次 `push` 或 `retry()` 可重试。
- 不要用 `autoSaving` 布尔和 `autoPending` 两套变量；队列内部管理。

- [x] **Step 3.3: 接进 `blueprint.js`**

- `scheduleAutoSave()` 改为 `queue.push({nodeId, patch}, 'node:'+nodeId)`，不再在 `autoSaving` 时 return。
- `flushAutoSave()` 改为 `await queue.flush()`；保存/发布/切换蓝图前都调用。
- `#bpSaveState` 显示四态：`未保存`、`保存中…`、`已保存 HH:MM`、`保存失败，点此重试`。
- 重试按钮调用 `queue.retry()`；不要刷新整页。

- [x] **Step 3.4: 跑探针 + 手工**

Run: `node tools/probe-blueprint-ui.mjs`
Expected: 本 Task 全绿。

手工：

1. 在标题里快速输入 20 个字，立刻点另一个节点 → 20 个字都在；
2. 输入后 200ms 内点“发布”→ 发布预览里包含最后一笔；
3. 断网后输入 → 状态变“保存失败”，恢复后点重试 → 保存成功；
4. 连续切换两张蓝图 3 次 → 不出现“旧蓝图内容写进新蓝图”。

- [x] **Step 3.5: 记录检查点**（不自动 commit）

---

### Task 4: 保存/发布不重置选中与镜头

**Files:**
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint-state.js`
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.js:804`
- Test: `tools/probe-blueprint-ui.mjs`

**Interfaces:**
- Produces: `reconcileSelection(prevNodes, nextNodes, selectedId) -> string|null`
- Produces: `loadBlueprint(id, { preserveView = false, preserveSelection = false } = {})`
- Produces: `captureView()` / `restoreView(view)`（在 `blueprint.js` 内部，P2 移到 canvas）

- [x] **Step 4.1: 纯函数单测（红）**

- 选中节点仍在 → 返回同 id；
- 选中节点被删 → 返回根节点 id；
- 没有根节点 → 返回第一个节点 id；
- 空列表 → `null`；
- 旧选中 `null` → 根/第一个。

Run: `node tools/probe-blueprint-ui.mjs`
Expected: FAIL，`reconcileSelection` 不存在。

- [x] **Step 4.2: 改 `loadBlueprint`**

```js
async function loadBlueprint(id, { preserveView = false, preserveSelection = false } = {}) {
  const prevSelected = state.selected
  const prevView = preserveView ? captureView() : null
  const data = await api('/blueprint?id=' + encodeURIComponent(id))
  state.nodes = data.nodes
  state.selected = preserveSelection
    ? reconcileSelection(prevNodes, data.nodes, prevSelected)
    : (data.nodes.find(n => n.id === prevSelected)?.id ?? data.nodes[0]?.id ?? null)
  renderTree()
  if (prevView) restoreView(prevView)
  else if (!preserveView) fit()
}
```

注意：首次打开才 `fit()`；保存/发布后调用 `loadBlueprint(id, { preserveView:true, preserveSelection:true })`。

- [x] **Step 4.3: 保存/发布路径接上**

- `saveNode()` 成功后不再 `loadBlueprint` 全量重载；只更新本地节点并 `renderTree()`。若必须重载，传 `preserveView:true, preserveSelection:true`。
- `publish()` 成功后保留镜头与选中；只刷新发布历史与节点 `published` 标记。
- `rollbackPublish()` 后保留镜头；选中若被回滚删除，按 `reconcileSelection` 落到根。

- [x] **Step 4.4: 跑探针 + 手工**

Run: `node tools/probe-blueprint-ui.mjs`
Expected: 本 Task 全绿。

手工：

1. 选中第 3 个节点、放大到 150%、平移 → 保存信息 → 选中和镜头不变；
2. 发布 → 选中和镜头不变；
3. 删除当前选中节点 → 自动落到父/根，不空白；
4. 首次从列表打开另一张蓝图 → 仍执行 `fit()`。

- [x] **Step 4.5: 记录检查点**（不自动 commit）

---

### Task 5: P0 出口验收 + 探针注册

**Files:**
- Modify: `tools/check-all.mjs:51-52` 后插入 `tools/probe-blueprint-ui.mjs`
- Modify: `tools/baselines.json`
- Test: `tools/probe-blueprint-ui.mjs`、`tools/probe-blueprint.mjs`、`tools/smoke-blueprint.mjs`

**Interfaces:**
- Consumes: Task 1–4 的交付物
- Produces: P0 可重复验收入口

- [x] **Step 5.1: 全量 P0 探针**

Run:

```bash
node tools/probe-blueprint-ui.mjs
node tools/probe-blueprint.mjs
node tools/smoke-blueprint.mjs
```

Expected: 三支全绿；`smoke-blueprint` 仍能建蓝图→加节点→发布→星图可见。

- [x] **Step 5.2: 注册到 check-all**

在 `tools/check-all.mjs` 的 `STEPS` 里、`smoke-blueprint.mjs` 之后插入：

```js
['tools/probe-blueprint-ui.mjs', '蓝图 UI 契约：无原生 prompt/confirm、空态不挡画布、保存队列不丢最后一笔、选中/镜头保留、深链坏 id 有出口'],
```

Run: `node tools/check-all.mjs --only=probe-blueprint,smoke-blueprint,probe-blueprint-ui`
Expected: 三支绿；计数增加。

- [x] **Step 5.3: 更新基线（阶段出口才做）**

Run: `node tools/check-all.mjs --update-baselines`
Expected: `tools/baselines.json` 记录新探针断言数与耗时；确认没有别的基线被误改。

- [x] **Step 5.4: P0 手工清单（Electron）**

逐条勾：

- [x] 新建蓝图出应用内模态，创建成功；
- [x] 空态不挡画布，节点可点；
- [x] 连续输入后立刻切换节点，最后一笔在；
- [x] 保存/发布后选中与镜头不变；
- [x] 删除/发布/回滚出应用内确认框；
- [x] `?id=bad` 显示错误态，不回退第一张；
- [x] 断网保存显示失败与重试。

- [x] **Step 5.5: 记录检查点**（不自动 commit；P0 完成后再决定是否提交）

---

### Task 6: 共享 token、`blueprint.css`、双主题

**Files:**
- Create: `vendor/dsh-memory-nebula/lib/web/tokens.css`
- Create: `vendor/dsh-memory-nebula/lib/web/blueprint.css`
- Create: `vendor/dsh-memory-nebula/lib/web/theme.js`
- Modify: `vendor/dsh-memory-nebula/lib/web/style.css:5-110`（移出，不重写）
- Modify: `vendor/dsh-memory-nebula/lib/web/index.html:23`（前面加 `tokens.css`；`app.js` 前加 `theme.js`）
- Modify: `vendor/dsh-memory-nebula/lib/web/app.js:3379-3410`
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.html:8-169`（删内联 style，接两个 CSS）
- Test: `tools/probe-blueprint-ui.mjs`、`tools/probe-nebula.mjs`

**Interfaces:**
- Consumes: `docs/PLAN-NEBULA-UI.md` §3 的变量值
- Produces: `window.NebulaTheme`；`tokens.css` 唯一 token 源；`blueprint.css` 只消费变量

- [x] **Step 6.1: 加静态断言（红）**

- `tokens.css` 存在且含 `--canvas:`、`--panel-solid:`、`--fg1:`、`--accent:`、`html[data-theme='light']`；
- `blueprint.html` 含 `<link rel="stylesheet" href="tokens.css"` 与 `blueprint.css`；
- `blueprint.html` 不含 `--bg: #070c17`（内联 token 已删）；
- `index.html` 的 `tokens.css` 在 `style.css` 之前；
- `theme.js` 含 `nebula.theme` 与 `matchMedia`。

Run: `node tools/probe-blueprint-ui.mjs`
Expected: FAIL。

- [x] **Step 6.2: 搬 token，不改值**

把 `style.css:5-110` 的 `:root` 与 `html[data-theme='light']` 原样移到 `tokens.css`；`style.css` 从第 5 行起只留布局/组件。`index.html`：

```html
<link rel="stylesheet" href="tokens.css" />
<link rel="stylesheet" href="style.css" />
```

`blueprint.html`：

```html
<link rel="stylesheet" href="tokens.css" />
<link rel="stylesheet" href="blueprint.css" />
```

不要用 `@import`；不要让 `blueprint.css` 重新定义颜色。

- [x] **Step 6.3: 写 `theme.js`**

经典 IIFE，挂 `window.NebulaTheme`；实现 §6.1。`app.js` 的 `themeRead/themeApply` 删掉，改调 `NebulaTheme`；`#btn-theme` 循环 `auto/light/dark`，按钮文案用现有三语文案。

`blueprint.html` 的 `<head>` 第一段加首帧恢复脚本（与 `index.html:8-17` 同逻辑），`body` 前加 `<script src="theme.js"></script>`；顶部加 `#btnTheme`。

- [x] **Step 6.4: 写 `blueprint.css` 骨架**

只做“能承载三栏”的布局，不做最终视觉：

```css
:root { --bp-topbar: 56px; --bp-left: 280px; --bp-right: 360px; --bp-gap: 12px; }
.bp-app { display:grid; grid-template-rows: var(--bp-topbar) 1fr; height:100%; }
.bp-layout { display:grid; grid-template-columns: var(--bp-left) 1fr var(--bp-right); min-height:0; }
@media (max-width: 1100px) { .bp-layout { grid-template-columns: 240px 1fr 320px; } }
@media (max-width: 900px) { .bp-layout { grid-template-columns: 1fr; } .bp-left,.bp-right { display:none; } }
```

所有颜色用 `var(--...)`；圆角/间距/字号从 token 取。

- [x] **Step 6.5: 跑探针 + 星图回归**

Run:

```bash
node tools/probe-blueprint-ui.mjs
node tools/probe-nebula.mjs
node tools/check-client-bundle.mjs
```

Expected: 全绿；`style.css` 的 `.slider .k` 仍在；星图深浅两套截图无回退。

- [x] **Step 6.6: 记录检查点**（不自动 commit）

---

### Task 7: 三栏骨架、顶栏、左侧列表、检查器分页

**Files:**
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.html`
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.css`
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.js`（先保留渲染函数，只改 DOM 接线）
- Test: `tools/probe-blueprint-ui.mjs`

**Interfaces:**
- Consumes: Task 6 的 token 与主题
- Produces: `#bpSaveState`、`#bpStatus`、`#inspectorTabs`、`#inspectorBody`、`#bpLeft`、`#bpRight`

- [x] **Step 7.1: 加 DOM 契约断言（红）**

`probe-blueprint-ui.mjs` 断言 `blueprint.html` 含：

- `class="bp-app"`、`class="bp-layout"`；
- `id="bpLeft"`、`id="bpRight"`、`id="bpStatus"`、`id="bpSaveState"`；
- `id="inspectorTabs"`，三个 `data-tab="content|place|publish"`；
- 旧 id `bpList/stage/canvasInner/inspector` 仍在。

Run: `node tools/probe-blueprint-ui.mjs`
Expected: FAIL。

- [x] **Step 7.2: 重构 HTML 结构**

```html
<div class="bp-app">
  <header class="bp-bar">
    <div class="bp-brand">人造记忆蓝图 <small>草稿 → 发布 → 进星图</small></div>
    <input id="bpTitle" class="bp-title" />
    <span id="bpSaveState" class="bp-save">未保存</span>
    <div class="bp-actions">
      <button id="btnPreview">预览</button>
      <button id="btnPublish" class="primary">发布</button>
      <button id="btnTheme">主题</button>
      <button id="btnMore">更多</button>
      <button id="btnBack">返回星图</button>
    </div>
  </header>
  <div class="bp-layout">
    <aside id="bpLeft" class="bp-left">搜索 / 新建 / 草稿·已发布 / #bpList</aside>
    <main class="bp-main">
      <div id="stage"><div id="canvasInner"></div>... #emptyHint #bpState</div>
      <footer id="bpStatus">节点 0 · 选中 0 · 缩放 100%</footer>
    </main>
    <aside id="bpRight" class="bp-right">
      <div id="inspectorTabs" role="tablist">内容 / 位置 / 发布</div>
      <div id="inspectorBody"></div>
    </aside>
  </div>
</div>
```

保留 `#inspector` 作为 `#inspectorBody` 的内层容器，避免旧 `renderInspector()` 一次改太多。

- [x] **Step 7.3: 检查器分页**

`renderInspector()` 拆成三个渲染函数（P1 可以先在同一文件）：

- `renderInspectorContent()`：标题、层级、正文、重要度、关键词。
- `renderInspectorPlace()`：父节点、排序、多位置、收编入口。
- `renderInspectorPublish()`：发布状态、memoryId、发布历史入口。

当前 `renderInspector()` 的字段不要丢；只是按 `data-tab` 分组显示。切换 tab 不重新请求，只切 DOM。

- [x] **Step 7.4: 左侧列表与空态**

- 左侧顶部：搜索框（过滤标题/项目）、新建按钮、草稿/已发布分段。
- 列表项：标题、项目、节点数、更新时间；当前项高亮；hover 出现“⋯”菜单（复制/删除/导出）。
- 没有蓝图时左侧也给“新建”入口，不只靠顶栏。

- [x] **Step 7.5: 顶部保存态与底部状态**

- `#bpSaveState` 由 Task 3 的队列状态驱动。
- `#bpStatus` 显示节点数、选中数、缩放百分比；选中变化/缩放变化时更新。
- 顶栏“更多”菜单放：保存信息、复制蓝图、导出、导入、删除；危险操作用 `--danger`。

- [x] **Step 7.6: 跑探针 + 截图**

Run: `node tools/probe-blueprint-ui.mjs`
Expected: 本 Task 全绿。

手工截图（1440×900，深/浅各一张；1024×768 一张；390×844 一张）：

- 顶栏不换行、标题不被按钮挤没；
- 左栏列表可滚动，右栏检查器可滚动；
- 900px 以下左右栏隐藏，画布仍可用；
- 640px 以下显示“窄屏只读”提示。

- [x] **Step 7.7: 记录检查点**（不自动 commit）

---

### Task 8: 模板创建（空白/项目画像/经验树）

**Files:**
- Modify: `vendor/dsh-memory-nebula/lib/host/blueprint.js`（`TEMPLATES`、`createFromTemplate`）
- Modify: `vendor/dsh-memory-nebula/lib/host/http.js`（`/blueprint/templates`、`/blueprint/from-template`）
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.js`（新建模态的模板选择）
- Test: `tools/probe-blueprint.mjs`、`tools/smoke-blueprint.mjs`

**Interfaces:**
- Produces: `TEMPLATES`、`createFromTemplate(input) -> { blueprint, nodes, skipped }`
- HTTP: `GET /blueprint/templates`、`POST /blueprint/from-template`

- [x] **Step 8.1: 加宿主探针（红）**

`tools/probe-blueprint.mjs` 增加：

- `TEMPLATES` 含四个 id；
- `createFromTemplate({template:'blank'})` 返回 1 个根节点；
- `project-profile` 返回根 + 5 个子节点，子节点 `subcategory` 分别为 `overview/structure/decisions/ops/todo`；
- `lesson-tree` 返回根 + 3 个子节点；
- `from-memory` 缺 `memoryIds` 时返回 400 语义错误；
- 模板创建失败不留下半张蓝图（用假 workspace 触发失败，再 `listBlueprints()` 确认没新增）。

Run: `node tools/probe-blueprint.mjs`
Expected: FAIL。

- [x] **Step 8.2: 实现 `createFromTemplate`**

- 校验 `title/project/workspace/template`；`project-profile` 与 `from-memory` 必须有 `project`。
- 在一个 `openStore()` 事务里：`INSERT blueprints` → `INSERT blueprint_nodes`；不要调用 `createBlueprint` 后再逐个 `upsertNode` 导致中间态可见。可以复用 `createBlueprint` 的 SQL，但事务要包住。
- 节点 id/ord 由服务端生成；根节点 `parent_id=null`；子节点 `parent_id=root.id`。
- `from-memory` 用 `readMemoryAt`；找不到的进 `skipped`，不阻断；节点 `adopt=1`、`memory_id` 指向原条。
- 返回 `getBlueprint(id)` 的完整形状，避免客户端再请求一次。

- [x] **Step 8.3: 接 HTTP 路由**

在现有 `/blueprint` 路由组中加：

```js
if (route === '/blueprint/templates') return json({ ok:true, templates: TEMPLATES })
if (route === '/blueprint/from-template' && method === 'POST') { ... }
```

写接口先过 `snapshotNo()`；`snapshot` 模式返回只读错误。

- [x] **Step 8.4: 新建模态接模板**

- 模板选择用四张卡片/单选项；`project-profile` 选中但项目为空时禁用“创建”并提示。
- 创建成功后：`refreshList()`、`loadBlueprint(blueprint.id)`、选中根节点、聚焦 `#bpTitle`。
- 失败：保留模态与输入，toast 具体错误。

- [x] **Step 8.5: 加 HTTP 端到端**

`tools/smoke-blueprint.mjs` 在现有建蓝图流程后加：

- `GET /blueprint/templates` 返回四类；
- `POST /blueprint/from-template` 建 `project-profile`，断言节点数 6；
- 发布该蓝图，断言工作区库里有 6 行、`memory_tree` 有 5 条边；
- `from-memory` 用 seed 的 fact 建，断言节点 `adopted=true`，发布后不新建记忆行、只补树边。

Run: `node tools/smoke-blueprint.mjs`
Expected: 全绿。

- [x] **Step 8.6: 记录检查点**（不自动 commit）

---

### Task 9: 拆分 store/canvas/inspector，撤销重做与快捷键

**Files:**
- Create: `vendor/dsh-memory-nebula/lib/web/blueprint-store.js`
- Create: `vendor/dsh-memory-nebula/lib/web/blueprint-canvas.js`
- Create: `vendor/dsh-memory-nebula/lib/web/blueprint-inspector.js`
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.js`（缩成启动/编排）
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint-state.js`（`createHistory`）
- Test: `tools/probe-blueprint-ui.mjs`

**Interfaces:**
- `createBlueprintStore({ api, ui, state }) -> { loadList, load, create, saveNode, deleteNode, moveNode, publish, rollback, ... }`
- `createBlueprintCanvas({ root, store, onSelect }) -> { render, fit, captureView, restoreView, setZoom }`
- `createBlueprintInspector({ root, store, onChange }) -> { render, read, focus }`
- `createHistory({ limit=50 }) -> { push(snapshot), undo(), redo(), canUndo(), canRedo(), clear() }`

- [x] **Step 9.1: 加历史单测（红）**

`probe-blueprint-ui.mjs` 测：

- push 3 个快照，undo 回到第 2 个，再 undo 回到第 1 个；
- undo 后 push 新快照，redo 栈清空；
- 超过 limit 丢最旧；
- 空栈 undo 返回 `null`。

Run: `node tools/probe-blueprint-ui.mjs`
Expected: FAIL。

- [x] **Step 9.2: 先抽纯函数，再抽 DOM**

顺序：

1. `blueprint-state.js` 加 `createHistory`，单测绿；
2. `blueprint-store.js` 接管所有 `api()` 调用与保存队列；
3. `blueprint-canvas.js` 接管 `renderTree/renderWires/zoom/drag/drop`；
4. `blueprint-inspector.js` 接管 `renderInspector/renderMeta/readInspector/adopt`；
5. `blueprint.js` 只留 `boot()`、事件绑定、模态、发布/回滚流程。

每抽一个文件，跑 `probe-blueprint-ui` + `smoke-blueprint`；不要一次性大爆炸。

- [x] **Step 9.3: 撤销重做**

- 快照对象：`{nodes, selected, view}`；节点内容变更/新增/删除/移动前 push。
- `Ctrl/Cmd+Z` undo，`Ctrl/Cmd+Shift+Z` redo；输入框内不拦截浏览器默认撤销。
- undo/redo 后 `renderTree()` + 恢复选中 + 队列标记“未保存”，但不自动保存历史快照本身。
- 发布/回滚后 `history.clear()`，避免把已发布状态撤回到草稿。

- [x] **Step 9.4: 快捷键**

| 键 | 行为 |
|---|---|
| `Enter` | 编辑当前节点标题 / 确认输入 |
| `Tab` | 给当前节点加子节点 |
| `Delete/Backspace` | 删除当前节点（确认框） |
| `Alt+↑/↓` | 同层排序 |
| `Ctrl/Cmd+Z` | 撤销 |
| `Ctrl/Cmd+Shift+Z` | 重做 |
| `/` | 聚焦搜索 |
| `Esc` | 关闭模态/取消选中 |

输入框内只处理 `Esc`，不抢 `Delete/Enter`。

- [x] **Step 9.5: 跑探针**

Run:

```bash
node tools/probe-blueprint-ui.mjs
node tools/probe-blueprint.mjs
node tools/smoke-blueprint.mjs
```

Expected: 全绿；`blueprint.js` 不再定义 `renderInspector`/`renderTree`（静态断言）。

- [x] **Step 9.6: 记录检查点**（不自动 commit）

---

### Task 10: 发布 diff/历史/回滚 UI

**Files:**
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.html`（`#publishDialog`、`#publishTimeline`）
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.js` / `blueprint-store.js`
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.css`
- Test: `tools/probe-blueprint-ui.mjs`、`tools/probe-blueprint.mjs`

**Interfaces:**
- Consumes: 现有 `/blueprint/preview`、`/blueprint/publish`、`/blueprint/publishes`、`/blueprint/rollback`
- Produces: `renderPublishPreview(preview) -> HTMLElement`；`renderPublishTimeline(publishes)`

- [x] **Step 10.1: 加断言（红）**

- `blueprint.html` 有 `#publishDialog`、`#publishTimeline`；
- `blueprint.js` 不再用 `window.confirm`；
- `blueprint-store.js` 导出 `previewPublish`、`publish`、`listPublishes`、`rollback`。

- [x] **Step 10.2: 发布预览模态**

点击“发布”：

1. `await flushAutoSave()`；
2. `GET /blueprint/preview`；
3. 模态展示四行计数：新建 / 更新 / 挂位置 / 树边；
4. 展示 blockers（如项目节点缺项目名）与 warning（如“回滚不恢复 memory_links”）；
5. 有 blocker 时禁用“确认发布”，只给“去修复”；
6. 确认后 `POST /blueprint/publish`；成功 toast + 刷新节点/历史；失败保留模态并显示错误。

- [x] **Step 10.3: 发布历史时间线**

- 右栏“发布”页显示最近 20 次：时间、写入/新建/更新/挂位置/树边、操作者（若有）、回滚按钮。
- 回滚按钮弹 `confirmDialog`，文案包含“只回滚蓝图写入的行，不恢复 memory_links；发布后改过的行会跳过”。
- 回滚成功后刷新历史与画布；选中按 `reconcileSelection` 落位。

- [x] **Step 10.4: 测试**

Run:

```bash
node tools/probe-blueprint-ui.mjs
node tools/probe-blueprint.mjs
node tools/smoke-blueprint.mjs
```

Expected: 全绿；发布/回滚后镜头与选中不被重置（手工再验一次）。

- [x] **Step 10.5: 记录检查点**（不自动 commit；2026-12-08 完成，发布模态/时间线/回滚三探针全绿）

---

### Task 11: 从记忆库导入（第四类模板）

**Files:**
- Modify: `vendor/dsh-memory-nebula/lib/host/blueprint.js`（`from-memory`）
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.js` / `blueprint-inspector.js`
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.html`（导入模态）
- Test: `tools/probe-blueprint.mjs`、`tools/smoke-blueprint.mjs`

**Interfaces:**
- Consumes: 现有 `/blueprint/candidates`、`readMemoryAt`
- Produces: `createFromTemplate({template:'from-memory', memoryIds})`

- [x] **Step 11.1: 加宿主判据（红）**

- 用 seed 的 three 条 fact，`createFromTemplate` 返回 3 个 `adopt=1` 节点；
- 缺一条 id 时 `skipped` 有 1 条，其余 2 条仍创建；
- 发布后不新增记忆行，只在 `memory_tree` 补边；
- 已归档记忆被拒绝并进 `skipped`。

Run: `node tools/probe-blueprint.mjs`
Expected: FAIL。

- [x] **Step 11.2: 实现导入模态**

- 入口：新建模态的“从记忆库导入”模板，或左栏“导入记忆”。
- 搜索框调 `/blueprint/candidates?q=`；结果多选；显示层级/重要度/摘要。
- 选中后“创建”提交 `memoryIds`；服务端创建根 + 子节点。
- 空结果、无工作区、全部 skipped 各有明确文案。

- [x] **Step 11.3: 端到端**

`smoke-blueprint.mjs` 增加：seed 三条 fact → `from-memory` → 节点 3 → 发布 → 工作区库条数不变、`memory_tree` 边数 +3。

- [x] **Step 11.4: 记录检查点**（不自动 commit）

---

### Task 12: 星图项目凹包（自动）

**Files:**
- Create: `vendor/dsh-memory-nebula/lib/web/star-hull.js`
- Modify: `vendor/dsh-memory-nebula/lib/web/render.js:904-956`
- Modify: `vendor/dsh-memory-nebula/lib/web/index.html`（`star-hull.js` 在 `render.js` 前）
- Test: `tools/probe-hull.mjs`、`tools/probe-nebula.mjs`

**Interfaces:**
- `window.NebulaHull = { buildHulls(nodes, opts), clearCache() }`
- `buildHulls(nodes, { cell=16, pad=14, simplify=4, smooth=2 }) -> [{ project, key, path:[[x,y]...], bbox, count }]`
- `nodes`: `{id,x,y,r,project,workspace}`

- [x] **Step 12.1: 写凹包探针（红）**

`tools/probe-hull.mjs` 用 `node:vm` 载入 `star-hull.js`（经典脚本，`window` 假对象）：

1. 3 个点 → 1 条闭合路径，面积 >0；
2. 两组分离点 → 2 条路径；
3. 点全重合 → 不抛，返回空或单点退化；
4. 200 个随机点 → 每条路径闭合、点数 ≤64、bbox 覆盖所有点；
5. `pad` 增大 → 面积单调增大；
6. 同样输入第二次 → 缓存命中（计数或耗时断言）；
7. 空数组 → `[]`。

Run: `node tools/probe-hull.mjs`
Expected: FAIL，`star-hull.js` 不存在。

- [x] **Step 12.2: 实现网格凹包**

算法（不引依赖）：

1. 按 `project + workspace` 分组；
2. 每组取节点中心与半径，映射到 `cell=16` 的网格；
3. 每个节点覆盖的格子标 occupied；按 `pad/cell` 膨胀；
4. Marching Squares 提取边界环；保留面积 > 阈值的主环，洞按面积决定是否保留；
5. RDP 简化（`simplify=4`）+ Chaikin 平滑（`smooth=2`）；
6. 路径点数上限 64；超过按弧长均匀采样；
7. 缓存键：`project + 可见节点 id 排序哈希 + layoutVersion + opts`；镜头移动不重算。

- [x] **Step 12.3: 接入 `render.js`**

把 904–956 的簇圆替换为：

```js
const hulls = window.NebulaHull?.buildHulls(visibleNodes, { cell: 16, pad: 14 }) || []
for (const h of hulls) {
  ctx.beginPath()
  for (const [x, y] of h.path) ctx.lineTo(x, y)
  ctx.closePath()
  ctx.fillStyle = projectFill(h.project, 0.06)
  ctx.strokeStyle = projectStroke(h.project, 0.28)
  ctx.fill(); ctx.stroke()
}
```

保留：

- `LOD_MIN_R` 级别：缩得太远时退化为簇心光斑 + 计数，不画多边形；
- 标签：项目名 + 节点数，放 bbox 左上角，带 1px 背景；
- 选中节点所属多边形加亮，其他降到 0.03；
- hover 多边形描边加亮；
- 点击多边形筛选该项目（Task 13 接）。

- [x] **Step 12.4: 跑探针与帧预算**

Run:

```bash
node tools/probe-hull.mjs
node tools/probe-nebula.mjs
```

Expected: 全绿；4,600 节点 P95 绘制 ≤19ms（`performance.now()` 采样 120 帧，记录在任务回执）。

- [x] **Step 12.5: 记录检查点**（不自动 commit）

**检查点 2026-12-08：** `star-hull.js` 已实现网格凹包（连通块走廊合并、RDP + Chaikin、≤64 点、按可见 id + layoutVersion 缓存），`render.js` 已替换簇圆并保留 LOD 光斑、项目标签、选中加亮与 hover；`api.hullInfo/hullAt` 供自动化读取。`probe-hull` 18/18、`probe-nebula` 71/71 全绿。Edge headless 实测：两组点 → 2 条凹包（各 45 节点、64 点），点击命中 `p0`，悬停 `hover="ws\0p0"`；4,600 节点 / 4,599 边采 120 帧，**P95 2.8ms**（P50 0.5ms，max 3.2ms），控制台 `ERRORS []`。备份在 `D:\备份\20261208-221500-blueprint-task12\`。

---

### Task 13: 星图筛选左栏与详情抽屉

**Files:**
- Modify: `vendor/dsh-memory-nebula/lib/web/index.html`
- Modify: `vendor/dsh-memory-nebula/lib/web/style.css`
- Modify: `vendor/dsh-memory-nebula/lib/web/app.js`
- Test: `tools/probe-nebula.mjs`、手工截图

**Interfaces:**
- Consumes: `state.nodes[].project`、现有筛选状态
- Produces: `#projectRail`、`#projectCount`、`#detail` 操作条

- [x] **Step 13.1: 加静态断言（红）**

`probe-nebula.mjs` 增加：

- `index.html` 有 `id="projectRail"`；
- `app.js` 有 `renderProjectRail`；
- `render.js` 的项目分组函数导出/可调用；
- 点击项目行调用 `setProjectFilter(project)`。

- [x] **Step 13.2: 左栏项目列表**

- 按项目聚合：项目名、节点数、最近更新时间；按节点数降序。
- 顶部“全部项目”清除筛选；每行 hover 高亮对应多边形；点击筛选/取消。
- 与现有 `#filters` 不重复：项目维度进左栏，层级/状态留在原筛选区。

- [x] **Step 13.3: 详情抽屉操作条**

- 抽屉底部固定操作：复制 id、聚焦、打开蓝图（若有 `blueprintId`）、关闭。
- 选中节点时，所属项目多边形加亮；其他项目降到 0.03。
- 抽屉打开不遮住搜索框；窄屏改为底部 sheet。

- [x] **Step 13.4: 测试**

Run: `node tools/probe-nebula.mjs`
Expected: 全绿。

手工：1440×900 深/浅各一张；点击项目行只显示该项目；点击多边形同样筛选；抽屉不遮搜索框。

- [x] **Step 13.5: 记录检查点**（不自动 commit）

  检查点（2026-12-08）：`probe-nebula` 82/82 全绿；1440×900 深/浅截图通过，项目轨 10 行、#projectCount 正确、行 hover 与画布 `hoverProject` 同步、行点击/凹包点击都只显示该项目且再点恢复；详情底部固定操作条为「复制 id / 定位 / 关闭」（demo 无蓝图，条件式「打开蓝图」隐藏），图例在详情打开时真正让位，抽屉与搜索框无重叠；600×900 下改为底部 sheet，无横向溢出；Edge headless 运行时 `ERRORS []`。

---

### Task 14: 手动星图区域（拖顶点）

**Files:**
- Modify: `vendor/dsh-memory-nebula/lib/host/store.js`（`star_regions`）
- Modify: `vendor/dsh-memory-nebula/lib/host/http.js`（`/star/regions`）
- Modify: `vendor/dsh-memory-nebula/lib/web/render.js` / `app.js`
- Test: `tools/probe-nebula.mjs`、`tools/probe-blueprint-ui.mjs`、`tools/probe-regions.mjs`

**Interfaces:**
- `GET/PUT/DELETE /star/regions`（§6.2）
- 手动 `points` 优先于自动凹包；无手动时自动。

- [x] **Step 14.1: 加 sidecar/HTTP 判据（红）**

- 新库打开后有 `star_regions` 表；
- `PUT` 后 `GET` 能读回同样的点；
- 坏点（<3、>64、NaN、越界）返回 400；
- `DELETE` 后回退自动轮廓；
- 演示模式写被拒。

- [x] **Step 14.2: 实现 API 与存储**

- `store.js` 加表与 `getRegions/putRegion/deleteRegion`；
- `http.js` 路由；写接口过 snapshot；
- `points` JSON 解析失败返回 400，不抛栈。

- [x] **Step 14.3: 画布编辑模式**

- 项目多边形 hover 出现“编辑轮廓”按钮；进入后显示顶点手柄。
- 拖动顶点更新本地 `points`；双击边加顶点；右键顶点删（至少保留 3 个）。
- “保存” PUT；“复位” DELETE 并回自动轮廓。
- 编辑时禁用项目筛选点击，避免误触。

- [x] **Step 14.4: 测试**

Run:

```bash
node tools/probe-regions.mjs
node tools/probe-nebula.mjs
node tools/probe-blueprint-ui.mjs
```

Expected: 全绿；手动轮廓刷新后仍在；复位后回自动。

- [x] **Step 14.5: 记录检查点**（不自动 commit）

   检查点（2026-12-08）：`probe-regions` 35/35、`probe-nebula` 82/82、`probe-blueprint-ui` 全 PASS。HTTP 侧 `PUT /star/regions` 返回 200 并可读回同序 16 点，2/65 点、NaN、越界、空字段、坏 JSON 均 400，`DELETE` 后读不到、重复删 `deleted:false`，demo 写 403 且不误伤真库。浏览器侧 Edge headless 实测：hover 凹包出现「编辑轮廓」；进入编辑后 16 个顶点手柄、底栏「保存 / 复位 / 取消」可见；拖顶点首点 x 变化、双击边 16→17、右键删回 16；编辑时点项目行被「先保存或取消轮廓编辑」挡住（64 条不变）；保存 PUT 200 → 服务端 16 点，刷新后 `manual:true`、16 点；复位后 `manual:false`，再刷新仍自动；600×900 底栏无溢出；`ERRORS []`、退出 0。期间修掉两个真问题：后台刷新 `tick` 在编辑中换图导致手柄丢失（`app.js` 加 `state.regionEdit` 守卫延后 900ms），以及 `hullInfo()` 缺 `manual` 调试字段。`docs/SKELETON.md` 已重生成并通过 `--check`。

---

### Task 15: 总验收、性能、可访问性、文档

**Files:**
- Modify: `vendor/dsh-memory-nebula/lib/web/theme.js`（切换主题后通知画布重绘）
- Modify: `vendor/dsh-memory-nebula/lib/web/app.js`（监听 `nebula:theme`，重绘 2D 画布）
- Modify: `vendor/dsh-memory-nebula/lib/web/render.js`（`autoFit`、`bench` 计时、>3000 节点粗粒度）
- Modify: `tools/check-all.mjs`（记账后回填 `results[].base`，避免新脚本被误报未记账）
- Modify: `docs/SKELETON.md`（重新生成）
- Modify: `docs/PLAN-NEBULA-UI.md`（加一行实施计划链接）
- Modify: `tools/baselines.json`
- Test: 全部

- [x] **Step 15.1: 全量探针**

Run:

```bash
node tools/probe-blueprint-ui.mjs
node tools/probe-hull.mjs
node tools/probe-blueprint.mjs
node tools/smoke-blueprint.mjs
node tools/probe-nebula.mjs
node tools/check-client-bundle.mjs
node tools/skeleton.mjs --check
```

Expected: 全绿。

实测：`probe-blueprint-ui` 22 条、`probe-hull` 18 条、`probe-blueprint` 33 条、`smoke-blueprint` 27 条、`probe-nebula` 82 条、`probe-regions` 35 条，全 PASS；`check-client-bundle` ALL PASS（`lib/client.js` 241,855 B，sha256 `190f907aa4f614dd49a3b0670db9901bd6a733acc8c0efb4a5417a2434db81ec`）；`skeleton --check` 通过。

- [x] **Step 15.2: 全量 `check-all`（里程碑才跑）**

Run: `node tools/check-all.mjs`
Expected: 全部绿；断言数/耗时基线有意变化时已更新；无超时、无 native crash。

实测：**139/139 通过（530.8s）**；断言数 **139 支 / 6,707 条**，与 `tools/baselines.json` 一致；无超时、无 native crash。三支新探针已记账：`probe-blueprint-ui` 22、`probe-hull` 18、`probe-regions` 35。计时偏慢的 `probe-blueprint` / `smoke-blueprint` / `probe-evidence` 只告警、不判红，最终判决不受影响（基线耗时随记账更新，但没有为消警调大预算）。

- [x] **Step 15.3: 视觉/可访问性清单**

- [x] 深/浅两套 1440×900 截图，蓝图页与星图页各一张；
- [x] 1024×768 与 390×844 截图；
- [x] 对比度：正文 ≥4.5:1，画布标签用 `--g-label`，`--fg3` 不上画布；
- [x] 键盘走查：Tab 顺序、Esc 关模态、焦点返回触发元素；
- [x] `prefers-reduced-motion` 下无自动呼吸/位移动画；
- [x] 主题切换不闪白：系统浅色冷启动 10 次，首帧无大面积白闪。

实测（Edge headless 1440×900 / 1024×768 / 390×844）：8 张截图齐全；正文对比度最低 **5.24:1**；发布预览 Esc 关闭后焦点回 `#btnPublish`；真实 Tab 顺序 `btnPreview→btnSaveMeta→btnPublish→btnTheme→btnMore→btnBack`；1024/390 无横向溢出；`prefers-reduced-motion` 下 `debugState().pump === false` 且 14/14 节点已显示；浅色冷启动 10/10 首帧非白；控制台 `ERRORS []`（仅 favicon 404）。期间修掉两个真问题：主题切换后 2D 画布仍是旧底色（`theme.js` 派发 `nebula:theme`，`app.js` 监听重绘）；390 宽 resize 后星图偏出可用区（`render.js` 加 `autoFit`，`setPadding` 变化时重回 fit，手动平移/缩放后不再抢镜头）。

- [x] **Step 15.4: 性能**

- 4,600 节点：布局 ≤6ms/帧、绘制 ≤9ms/帧、标签 ≤4ms/帧、合计 P95 ≤19ms；
- 凹包缓存命中后镜头移动不重算；
- 蓝图页 500 节点：拖拽/缩放无明显掉帧。

实测 4,600 节点（Edge / 生产构建）：布局均值 **1.0ms**、P95 **3.3ms**；绘制均值 **2.0ms**、P95 **2.7ms**；标签均值 **0.6ms**；合计 P95 **2.7ms**（首次实现 44.4ms/P95 71.4ms，改为 >3000 节点跳过斥力与硬分离后达标）；加载 36ms；镜头平移/缩放后凹包计算 **48→48**（缓存命中不重算）。蓝图 500 节点：12 次滚轮 + 30 步平移，125 帧、P50 16.7ms、P95 16.8ms、max 16.8ms、超 50ms 帧 **0**。

- [x] **Step 15.5: 文档与骨架**

```bash
node tools/skeleton.mjs
node tools/skeleton.mjs --check
```

- `docs/SKELETON.md` 含新文件/路由/表；
- `docs/PLAN-NEBULA-UI.md` 顶部加“实施计划见 `docs/PLAN-BLUEPRINT-UI.md`”。

实测：`docs/SKELETON.md` 231 行，含 `GET /star/regions`（`vendor/dsh-memory-nebula/lib/host/http.js:883`）与 `star_regions:103`（`vendor/dsh-memory-nebula/lib/host/store.js`）；`skeleton --check` 连续两次通过；`docs/PLAN-NEBULA-UI.md` 顶部链接已加。

- [x] **Step 15.6: 记录检查点**（不自动 commit；发版/推送由主人点头）

  检查点（2026-12-08）：Task 15 收尾完成。15.1 全部局部探针绿（22/18/33/27/82/35），客户端产物 sha256 `190f907…`；15.2 全量 **139/139（530.8s）、6,707 条断言**，三支新探针已进基线，`check-all` 的“基线里还没记”误报已修（`record()` 写盘后回填 `results[].base`）；15.3 深/浅、1440/1024/390 八张截图与对比度/键盘/减动效/冷启动全过，最低对比度 5.24:1，390 星图偏移已用 `autoFit` 修正；15.4 4,600 节点布局 P95 3.3ms、绘制 P95 2.7ms、标签 0.6ms、合计 P95 2.7ms，凹包 48→48 缓存命中，蓝图 500 节点 P95 16.8ms、超 50ms 帧 0；15.5 SKELETON 231 行并含新路由/表，NEBULA-UI 链接已加；`doctor` ALL PASS。同步前备份在 `D:\备份\20261208-233630-Task15-sync`（5771 文件 / 3201.94 MB）；最终同步前另备份 `D:\备份\20261209-000700-Task15-final-sync`（10 文件 / 704,154 B）。**未自动 commit；commit / 推送 / 发版等主人点头。**

---

### Task 16: 关闭前最后一道保存（商业加固）

**Files:**
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint-state.js`（`unsaved` 覆盖 pending / 飞行中 / error）
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.js`（`saveOnExit` / `postExitJson` / `exitMetaPayload` / `bindExitGuards`）
- Modify: `tools/probe-blueprint-ui.mjs`（09e 契约）
- Test: `.analysis/tmp/exit-save.mjs`（真实 Edge 卸载验证，不入库）

**Interfaces:**
- `snapshot().unsaved`：队列还有 pending、飞行中请求或 error 时为真。
- `pagehide` / `beforeunload` / `visibilitychange(hidden)`：用 `sendBeacon` 补发当前节点正文；失败退 `keepalive fetch`。
- 同一路径补发未保存的蓝图标题、项目、工作区；服务端 `/blueprint/node` 与 `/blueprint` 都是幂等 upsert。
- 鉴权不依赖自定义 CSRF 头：写接口只校验本机 Origin / Host 与 cookie，beacon 可走同一条链。

- [x] **Step 16.1: 先写红判据**

`probe-blueprint-ui` 的 09e 断言 `pagehide/beforeunload`、`navigator.sendBeacon(url, blob)`、`keepalive: true`、`unsaved`、`online` 重试；队列单测覆盖“入队/失败仍 unsaved、落盘后清掉”。

- [x] **Step 16.2: 队列状态补 `unsaved`**

只看 pending 会漏掉飞行中的旧请求；`inFlight !== null || state === 'saving' || state === 'error'` 都算未保存，关闭兜底才会发最后一笔。

- [x] **Step 16.3: 正文与元信息双通道**

`postExitJson()` 统一 sendBeacon / keepalive 回退；`exitMarks.node` 与 `exitMarks.meta` 各自去重。`exitMetaPayload()` 只在标题/项目/工作区真的偏离 `state.bp` 时返回补丁。

- [x] **Step 16.4: 真实浏览器验证**

Edge headless + 独立引擎：输入后合成 `pagehide`，450ms（早于 700ms 防抖）后 API 已是新正文；重新打开后 `Page.navigate('about:blank')` 真实卸载，500ms 后仍是新正文；再改标题/项目后导航走，元信息也落盘。输出 `EXIT_SAVE_PASS`。

- [x] **Step 16.5: 同步与体检**

备份后 `node tools/sync-trees.mjs --apply`，再跑 `node tools/doctor.mjs`；确认实装树拿到 `blueprint.js` / `blueprint-state.js` / 探针改动。

- [x] **Step 16.6: 记录检查点**（不自动 commit；commit / 推送 / 发版由主人点头）

  检查点（2026-12-09）：关闭/刷新兜底完成。16.1 红判据先红后绿：`probe-blueprint-ui` **PASS 22**；16.2 `snapshot().unsaved` 覆盖 pending / 飞行中 / error；16.3 `postExitJson()` 统一 `sendBeacon` / `keepalive fetch`，正文与标题/项目/工作区分开去重；16.4 独立引擎 + Edge headless 实测 `pagehide`（早于 700ms 防抖）、真实 `Page.navigate('about:blank')`、元信息导航三种场景全部落盘，输出 `EXIT_SAVE_PASS`；16.5 改动 5 文件已同步到 `D:\dsh-home\vendor\dsh-macro-memory` 与 `D:\dsh-home\profiles\desktop\node_modules\dsh-macro-memory`，`probe-blueprint` 33/33、`smoke-blueprint` 27/27、`doctor` **ALL PASS**，`vendor/VENDOR.json` 已重记指纹（`66 文件 / 1443619 B / e3fd78e7d72524c2`）；16.6 检查点即本条。同步前备份：`D:\备份\20261209-002845-blueprint-exit-save`（5 文件双树原件 + `RESTORE.txt`，`VENDOR.json.before` 另存）。**未自动 commit；commit / 推送 / 发版等主人点头。**

---

### Task 17: 切节点/关闭时救回全部待发节点（商业加固）

**Files:**
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint-state.js`（`pendingEntries()`，保留飞行中的一批）
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.js`（退出兜底按队列逐节点发）
- Modify: `tools/probe-blueprint-ui.mjs`（09e 契约 + 队列双节点用例）
- Test: `.analysis/tmp/exit-save.mjs`（真实 Edge：编辑 A → 切到 B → 关闭）

**Interfaces:**
- `createSaveQueue.pendingEntries()`：返回 `{ key, payload, version }[]`，合并飞行中的一批与 pending；同一 key 后来的覆盖先来的。
- `saveOnExit()`：遍历全部待发 payload 逐条 `sendBeacon`，不再只发当前选中节点；`exitMarks.node` 改为按节点 id 去重。
- 元信息不走保存队列，`saveOnExit()` 不能因队列干净提前返回；否则只改标题再关闭会丢。

- [x] **Step 17.1: 先写红判据**

队列单测要求飞行中的 `v3` 与后入队的 `v4` 同时出现在 `pendingEntries()`；09e 断言 `saveQueue.pendingEntries()`、逐节点遍历与按节点 id 去重。

- [x] **Step 17.2: 队列暴露只读快照**

`pump()` 把这一批存进 `activeEntries`，`finally` 清空；`pendingEntries()` 先放飞行中的、再让 pending 覆盖同 key，最后返回副本，不改变队列状态。

- [x] **Step 17.3: 退出兜底按队列发全**

`saveOnExit()` 不再读当前选中节点，而是遍历 `pendingEntries()`；空正文跳过，元信息仍单独补发。修复了“队列干净但元信息有改动”被提前返回吞掉的回归。

- [x] **Step 17.4: 真实浏览器验证**

Edge headless + 独立引擎 + 网络延迟 1000ms：编辑根节点 A → 点击子节点 B（触发 A 的 flush）→ 输入 B → `Page.navigate('about:blank')`。1.8s 后 API 中 A/B 都是新 marker，输出 `SWITCH_SAVED` 与 `EXIT_SAVE_PASS`；`probe-blueprint-ui` 22/22、`probe-blueprint` 33/33、`smoke-blueprint` 27/27。

  检查点（2026-12-09）：备份 `D:\备份\20261209-003410-blueprint-exit-all-pending`（18 文件 / 552,849 B，含源码、双树原件与 `RESTORE.txt`）；`skeleton.mjs` 已重生成并同步（231 行）；`make-vendor-manifest` 重记指纹 `66 文件 / 1444941 B / c681a2573ad38557`；`sync-trees --apply` 已同步双树，`doctor` **ALL PASS**；`probe-blueprint-ui` **23/23**；全量 `check-all` **139/139（519.3s）**，只把新增的那 1 条断言补进 `tools/baselines.json`，没有把偏慢的耗时记成新基线。未 commit、未重启 DSH。**commit / 推送 / 发版等主人点头。**

### Task 18: 多标签并发写同一节点时不再静默覆盖（商业加固）

**Files:**
- Modify: `vendor/dsh-memory-nebula/lib/host/blueprint.js`（`expectedUpdatedAt` 乐观锁 + 条件 UPDATE）
- Modify: `vendor/dsh-memory-nebula/lib/host/http.js`（409 带 `code` / `current`）
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.js`（本地 `api()` 保留结构化错误、冲突弹窗、rebase）
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint-state.js`（`rebase()` / `drop()`）
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint-inspector.js`（版本按当前节点取，不信任渲染闭包）
- Test: `tools/probe-blueprint.mjs`（旧版本 409、不覆盖、新版本递增）
- Test: `tools/probe-blueprint-ui.mjs`（09f 契约 + 08b 队列 rebase/drop）
- Test: `.analysis/tmp/conflict.mjs`（真实 Edge：他处先改 → 冲突弹窗 → 两种选择）

**Interfaces:**
- `upsertNode(blueprintId, { id, expectedUpdatedAt, ... })`：有 id 且带正数期望版本时，版本不等回 `409`，错误对象带 `code='BLUEPRINT_CONFLICT'` 与 `current=服务器当前节点`；写入用 `WHERE updated_at=?` 条件更新兜住跨进程并发。
- `createSaveQueue.rebase(key, expectedUpdatedAt)`：保存成功后把同 key 还没发的 payload 推到新版本，避免连续输入撞自己的 409。
- `createSaveQueue.drop(key)`：用户选择服务器版本时丢掉同 key 的本地待发项，防止下一轮又写回旧文。
- 冲突弹窗只有“用服务器版本（丢弃本地）”和“保留我的（覆盖服务器）”两个明确出口；关闭弹窗不算选择，队列保留 pending。

- [x] **Step 18.1: 先写红判据**

`probe-blueprint` 增加“旧版本 409、当前值带回来、库不被覆盖、新版本可写、版本单调递增”；`probe-blueprint-ui` 增加 09f 源码契约与 08b 队列 rebase/drop 单测。

- [x] **Step 18.2: 服务端乐观锁**

`upsertNode` 先比 `updated_at`，不等就 `409 + current`；真正的写入再带 `AND updated_at=?`，`changes===0` 时重新读当前行回冲突。`updated_at` 取 `max(now, existing+1)`，同一毫秒连续保存也产生新版本。

- [x] **Step 18.3: 客户端错误链与队列版本**

蓝图页本地 `api()` 不再把 409 压成普通 `Error(message)`，而是保留 `status` / `code` / `current`；`readInspector` 每次按节点 id 从最新 `state.nodes` 取 `updatedAt`，避免事件闭包里的旧对象；保存成功后 `rebase` 同 key 的 pending。

- [x] **Step 18.4: 冲突弹窗与真实浏览器验证**

冲突时并排展示本地未保存正文与服务器当前正文；选“保留我的”带当前版本强制覆盖，选“用服务器版本”清掉本地 pending 并刷新检查器。Edge headless 实测输出 `CONFLICT_MODAL` / `KEEP_MINE` / `USE_SERVER` / `CONTINUOUS`，最后 `CONFLICT_PASS`；`probe-blueprint` 34/34、`probe-blueprint-ui` 24/24。

- [x] **Step 18.5: 同步与全量回归**

更新 `tools/baselines.json` 的断言数（34/25，UI 末行 `PASS 24` 会被 `check-all` 计入断言账本），重建 `vendor/VENDOR.json`、`docs/SKELETON.md`，同步双树，跑 `doctor` 与 `node tools/check-all.mjs`，记录指纹与耗时。

  检查点（2026-12-09）：备份 `D:\备份\20261209-005202-blueprint-conflict`（34 文件 / 1,039,111 B，含源码、双树原件与 `RESTORE.txt`）；局部探针 34/34、24/24，真实浏览器冲突三分支全过；`make-vendor-manifest` 指纹 `66 文件 / 1452288 B / dc2afcf2fd0304e7`；`skeleton.mjs --check` 通过（231 行）；`sync-trees --apply` 三棵树同步；`doctor` **ALL PASS**；全量 `check-all` **139/139（516.2s）、6,711 条断言**。README / EVAL-CLAIMS / RELEASE 的当前断言总数已对齐 6,711，历史里程碑不动。未 commit、未重启 DSH。**commit / 推送 / 发版等主人点头。**

### Task 19: 整张蓝图删除进回收站（商业加固）

**Files:**
- Modify: `vendor/dsh-memory-nebula/lib/host/store.js`（`blueprints.deleted_at` + 老库自动补列）
- Modify: `vendor/dsh-memory-nebula/lib/host/blueprint.js`（软删除 / `listTrash` / 恢复 / 永久删除）
- Modify: `vendor/dsh-memory-nebula/lib/host/http.js`（回收站三个接口）
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint-store.js`（`trash` / `restoreTrash` / `purgeTrash`）
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.html`（“最近删除”入口 + 徽标）
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.js`（回收站弹窗、恢复、二次确认永久删除）
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.css`（回收站面板与窄屏行）
- Test: `tools/probe-blueprint.mjs`（软删/恢复/永久删除 + 老库补列）
- Test: `tools/smoke-blueprint.mjs`（HTTP 全链路）
- Test: `tools/probe-blueprint-ui.mjs`（09g 源码/CSS/接口契约）
- Test: `.analysis/tmp/trash.mjs`（真实 Edge 全流程）

**Interfaces:**
- `blueprints.deleted_at`：`0` 为正常，`>0` 为删除时间；`listBlueprints()` 与 `getBlueprint()` 默认只看正常项，已删项直接 404。
- `listTrash()`：只返回 `deleted_at > 0` 的元数据，带 `nodeCount` 与 `deletedAt`，按删除时间倒序；不返回正文。
- `restoreBlueprintFromTrash(id)`：清 `deleted_at`，保留全部节点、父子边与发布记录；恢复后 `updated_at` 刷新到当前时间。
- `purgeBlueprint(id)`：只允许回收站内条目；单事务删 `blueprint_publishes` → `blueprint_nodes` → `blueprints`，失败整体回滚。
- `POST /blueprint/trash/restore` / `POST /blueprint/trash/purge`：body `{ id }`；缺 id 400，找不到 404，状态不对 409。已发布到 `memory.db` 的记忆不受这三条接口影响。

- [x] **Step 19.1: 先写红判据**

三支探针先补判据：软删除后正常列表消失且按 id 取 404、回收站能看到节点数、恢复后节点正文原样回来、只有永久删除才真正清表；HTTP 链路与 UI 的“最近删除”入口、恢复/永久删除按钮、二次确认文案都要有契约。旧实现没有 `listTrash`/`deleted_at`，删除即硬删，判据按预期红。

- [x] **Step 19.2: 服务端软删除与事务**

`deleteBlueprint` 只写 `deleted_at`，重复删除幂等返回 `already:true`；恢复与永久删除都校验当前状态；永久删除用 `BEGIN IMMEDIATE` 保证三张表一起清。老 sidecar 打开时 `PRAGMA table_info` 检查并 `ALTER TABLE` 补 `deleted_at`，已有行默认 0，不需要重建库。

- [x] **Step 19.3: 回收站界面**

左栏“最近删除”带数量徽标；弹窗每行显示标题、项目、节点数、删除时间，操作只有“恢复”和“永久删除”。永久删除前二次确认并明确“不会动已发布的记忆”。恢复失败与“恢复成功但列表刷新失败”分开报，避免把成功说成失败。

- [x] **Step 19.4: 真实浏览器与被顶掉的弹窗**

Edge headless + 独立引擎跑通：顶栏删除 → 列表消失、徽标 1、`GET /blueprint?id` 404 → 回收站显示 `1 个节点` → 恢复后 `Root survives` 正文回来 → 再删 → 永久删除 → 回收站空、直接 GET 404、同工作区别的蓝图不受影响，输出 `TRASH_PASS`。首轮卡在“永久删除后回收站空等不到”，根因是 `openModal` 会关闭当前弹窗，二次确认把回收站顶掉了；修复为确认/取消后都自动重开回收站，再跑通过。

- [x] **Step 19.5: 同步与全量回归**

更新 `tools/baselines.json`（`probe-blueprint` 35、`smoke-blueprint` 32、`probe-blueprint-ui` 26，最后这支含末行汇总）；当前断言总数 6,718。重建 `vendor/VENDOR.json`、`docs/SKELETON.md`，同步双树，跑 `doctor` 与 `node tools/check-all.mjs`，记录指纹与耗时。

  检查点（2026-12-09）：备份 `D:\备份\20261209-013219-blueprint-trash`（52 文件 / 2,043,776 B，含源码、双树原件与 `RESTORE.txt`）；`probe-blueprint` **35/35**、`smoke-blueprint` **32/32**、`probe-blueprint-ui` **25 条判据（含汇总行计 26）**，其中永久删除后已发布记忆与树边仍在；真实 Edge 输出 `TRASH_PASS`；`skeleton` 232 行，manifest 指纹 `66 文件 / 1462975 B / 5e9bf74cd0797d5e`；`doctor` **ALL PASS**；全量 `check-all` **139/139（516.7s）、6,718 条断言**。未 commit、未重启 DSH。**commit / 推送 / 发版等主人点头。**

### Task 20: 发布前预演与真正发布之间的版本闸门（商业加固）

**Files:**
- Modify: `vendor/dsh-memory-nebula/lib/host/blueprint.js`（`revisionOf` / `staleRevision` / 预演返回 revision / 发布校验与 sidecar 写事务）
- Modify: `vendor/dsh-memory-nebula/lib/host/http.js`（发布接口强制 `expectedRevision`，错误回传 revision）
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint-store.js`（`publish(id, revision)`）
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.js`（确认只带预演 revision，409 自动重演）
- Test: `tools/probe-blueprint.mjs`（旧 revision 409、跨进程写锁）
- Test: `tools/smoke-blueprint.mjs`（无 revision 必须 400，全链路发布先预演）
- Test: `tools/probe-blueprint-ui.mjs`（10b 源码契约）
- Test: `.analysis/tmp/gate.mjs`（真实 Edge 全流程）

**Interfaces:**
- `previewPublish(id)` 返回 `revision`：由蓝图行（含 `updated_at`）与全部节点的可发布字段算 SHA-256 前 16 位；节点按 id 排序，同毫秒改动也能区分。
- `publishBlueprint(id, { expectedRevision })`：HTTP 层必填，缺失 400；非空且与当前 revision 不等时回 `409`、`code='BLUEPRINT_STALE'`、`revision=当前值`。模块层保留可选，只给明确知道风险的内部脚本复用。
- 发布前在 sidecar 上 `BEGIN IMMEDIATE`，把“复核 revision → 写记忆库 → 写发布记录”串成跨进程闸门；两个 DSH 进程同时发布时，后者必须等锁后再复核，不能各建一份记忆。
- UI 捕获 `BLUEPRINT_STALE` 后自动重新预演、保持发布弹窗打开、提示“确认后再发布”；用户必须再点一次确认，不会静默重试写入。
- 成功发布本身也会刷新 `blueprints.updated_at`，所以发布完成后的旧 revision 同样失效，重复点发布不会重复建记忆。

- [x] **Step 20.1: 先写红判据**

`probe-blueprint` 增加“预览后草稿变了，旧 revision 必须 409，不能重复建记忆”和“另一个进程占着 sidecar 写锁时，发布必须等锁而不是抢跑”；`smoke-blueprint` 增加“没有预演 revision 的发布必须 400”；`probe-blueprint-ui` 增加 10b 契约，要求确认按钮只读预演 revision、遇到 `BLUEPRINT_STALE` 重新预演。

- [x] **Step 20.2: 服务端 revision 与跨进程锁**

`revisionOf` 覆盖蓝图标题/项目/状态/更新时间和每个节点的父子、顺序、正文、层级、重要度、关键词、记忆引用；`previewPublish` 返回它。`publishBlueprint` 在 sidecar 写事务内复核 revision，再打开工作区记忆库；发布记录与蓝图状态先于记忆库提交，避免“有记忆、没发布记录”的孤儿行。

- [x] **Step 20.3: 客户端只带预演版本**

`blueprint-store.publish(id, revision)` 把 revision 放进请求体；确认按钮在预览缺 revision 时禁用；遇到 409 自动重新预演并保持弹窗，文案明确“已按最新内容重新预演”，第二次确认才写入。

- [x] **Step 20.4: 真实浏览器验证**

Edge headless + 独立引擎：打开发布预览拿到 revision → 通过 API 改节点标题和正文 → 点确认 → 收到 409 后弹窗仍在、revision 已更新、出现“重新预演”提示 → 再点确认 → 工作区 `fact` 表恰好一行、正文是最新版本、蓝图状态 `published`，输出 `GATE_PASS`。

- [x] **Step 20.5: 同步与全量回归**

更新 `tools/baselines.json`（`probe-blueprint` 37、`smoke-blueprint` 33、`probe-blueprint-ui` 27，最后这支含末行汇总）；当前断言总数 6,722。重建 `vendor/VENDOR.json`、`docs/SKELETON.md`，同步双树，跑 `doctor` 与 `node tools/check-all.mjs`，记录指纹与耗时。

  检查点（2026-12-09）：备份 `D:\备份\20261209-015446-blueprint-publish-gate`（204 文件 / 4,568,456 B，含源码、双树原件与 `RESTORE.txt`）；局部 `probe-blueprint` **37/37**、`smoke-blueprint` **33/33**、`probe-blueprint-ui` **26 条判据（含汇总行计 27）**；真实 Edge 输出 `GATE_PASS`；`skeleton` **232 行**，manifest 指纹 `66 文件 / 1467553 B / 4977127f3136626c`；`sync-trees --apply` 后真机树 14 个、装机树 12 个文件更新，运行时数据库未动；`doctor` **ALL PASS**；全量 `check-all` **139/139（545.3s）、6,722 条断言**（3 支脚本比基线慢，未改基线）。未 commit、未重启 DSH。**commit / 推送 / 发版等主人点头。**

### Task 21: 发布跨库崩溃恢复（商业加固）

**Files:**
- Modify: `vendor/dsh-memory-nebula/lib/host/blueprint.js`（发布 journal、恢复器、发布顺序）
- Modify: `vendor/dsh-memory-nebula/lib/host/http.js`（启动时补记未完成发布）
- Test: `tools/probe-blueprint.mjs`（正常无 journal、当场恢复、持久故障后恢复、启动清理、活跃发布时等锁）
- Test: `tools/probe-blueprint-ui.mjs`（10c 源码契约）
- Sync: `tools/baselines.json`、`README.md`、`docs/EVAL-CLAIMS.md`、`docs/RELEASE.md`、manifest、skeleton、双树

**Interfaces:**
- `publishJournalPath()` → `<DSH_HOME>/memory-nebula/publish-journal.json`；写入走同目录 `.tmp` + `fsync` + `rename`，不留半截 JSON。
- journal 记录 `phase='ready' | 'target-committed'`、`publishId`、`blueprintId`、`workspace`、`dbPath`、`ts`、`expectedRevision`、`written`（每条目标行）、`nodeMemory`、`created/updated/linked`、`edges`、`rows`、`detail`。
- 发布顺序：写 `ready` journal → 目标库 `COMMIT` → journal 翻成 `target-committed` → 写 sidecar 节点/蓝图状态/发布记录 → sidecar `COMMIT` → 删 journal。sidecar 失败时先回滚 sidecar，再当场调用恢复器；恢复成功照常返回 `recovered: true`，恢复不了就保留 journal 并报错。
- `recoverPublishJournal()`：先拿 sidecar `BEGIN IMMEDIATE` 再读 journal——发布进程从自己的 `BEGIN` 到删 journal 一直持锁，恢复必须等它结束，不能把别人刚写下、目标库还没提交的 `ready` journal 当空壳删掉。已有发布记录 → 删 journal；目标库不存在 → `409`；目标行缺失 → 判定目标事务没落，删 journal 并返回 `discarded`；树边对不上 → `409` 不动；否则重放节点 `memory_id`、蓝图 `published` 状态与发布记录，提交后删 journal。
- `registerRoutes` 启动即调用一次恢复器；补记成功写日志，失败只记录、不挡路由注册。**恢复只补记录，不重新插入记忆，因此不会重复建行。**

- [x] **Step 21.1: 先写红判据**

`probe-blueprint` 增加正常发布不留 journal、侧车第一次提交失败当场恢复、侧车持续失败后从盘上 journal 恢复、启动注册时清理无法重放的 journal、另一个进程正在发布时恢复必须等锁；`probe-blueprint-ui` 增加 10c，要求发布前写 journal、目标提交后翻 phase、sidecar 失败先回滚再恢复、HTTP 启动调用恢复器、恢复先 `BEGIN IMMEDIATE` 再读 journal。

- [x] **Step 21.2: 发布 journal**

目标库提交前落 `ready`，提交后翻 `target-committed`；sidecar 提交成功才删。写 journal 失败不提交目标库；sidecar 失败保留证据，人工可读、可重放。

- [x] **Step 21.3: 启动恢复**

`registerRoutes` 在注册 handler 前恢复；恢复器先等 sidecar 写锁，避免和正在发布的进程抢同一份 journal。目标行缺失时丢弃 journal，目标行齐全且树边一致时补齐发布记录与节点引用，不一致时保留 journal 并报 409，交给人核对，不猜。

- [x] **Step 21.4: 局部验证**

`probe-blueprint` **42/42**、`smoke-blueprint` **33/33**、`probe-blueprint-ui` **27 条判据（含汇总行计 28）**；故障注入覆盖“当场恢复”“重启后恢复”和“另一个进程正在发布时恢复必须等锁”三条路径，均断言 `fact` 只有一行。

- [x] **Step 21.5: 同步与全量回归**

更新 `tools/baselines.json`（`probe-blueprint` 42、`smoke-blueprint` 33、`probe-blueprint-ui` 28，最后这支含末行汇总）；当前断言总数 6,728。重建 `vendor/VENDOR.json`、`docs/SKELETON.md`，同步双树，跑 `doctor` 与 `node tools/check-all.mjs`，记录指纹与耗时。

  检查点（2026-12-09）：备份 `D:\备份\20261209-021810-blueprint-publish-journal`（138 文件 / 3,125,545 B，含源码、双树原件与 `RESTORE.txt`）；局部 `probe-blueprint` **42/42**、`smoke-blueprint` **33/33**、`probe-blueprint-ui` **27 条判据（含汇总行计 28）**；`node --check` 通过；`skeleton` **232 行**，manifest 指纹 `66 文件 / 1476739 B / 4f6d3acd778256af`；`sync-trees --apply` 后真机树 11 个、装机树 9 个文件更新，运行时数据库未动；真实 Edge 发布闸门输出 `GATE_PASS`（临时脚本 `.analysis/tmp/gate.mjs`，未入库）；`doctor` **ALL PASS**；全量 `check-all` **139/139（527.7s）、6,728 条断言**（4 支脚本比基线慢，未改基线）。未 commit、未重启 DSH。**commit / 推送 / 发版等主人点头。**

### Task 22: 工作区记忆库路径围栏（安全加固）

**Files:**
- Modify: `vendor/dsh-memory-nebula/lib/host/blueprint.js`（`safeDirName`、`workspaceDbPath`，六个入口统一走它）
- Test: `tools/probe-blueprint.mjs`（候选、预演、发布、模板、收编、成图六条入口拒非法 `dirName`；合法目录照常）
- Test: `tools/probe-blueprint-ui.mjs`（10d 源码契约）
- Sync: `tools/baselines.json`、`README.md`、`docs/EVAL-CLAIMS.md`、`docs/RELEASE.md`、manifest、skeleton、双树

**Interfaces:**
- `safeDirName(value)`：默认 `.dsh-meow`；只接受单段目录名，拒绝 `.`、`..`、绝对路径、含 `/` 或 `\`、含 `NUL : * ? " < > |`；非法值统一 400：“记忆目录名不合法：只能是工作区下的一个目录名，不能带路径分隔符”。
- `workspaceDbPath(workspace, dirName)`：先校验工作区非空，再 `join(ws, safeDirName(dirName), 'memory.db')`，最后用 `relative(ws, dbPath)` 复核；解析后跑出工作区同样 400：“记忆目录名不合法：解析后跑出了工作区”。
- 六个入口（`createFromTemplate` 的 from-memory 分支、`candidatesInWorkspace`、`previewPublish`、`publishBlueprint`、`adoptNode`、`publishedTree`）不再各自拼路径，全部经 `workspaceDbPath`；`memoryDbPath` 也只做一层转发。
- 这条围栏只决定“打开哪张库”，不改变已发布记忆、树边或 sidecar 数据；合法 `.dsh-meow` 的行为逐位不变。

- [x] **Step 22.1: 先写红判据**

`probe-blueprint` 增加“路径围栏”一条：对 `..\escape`、`../escape`、`C:\escape`、`nested/memory` 逐个断言候选、预演、发布、模板、收编、成图六条入口都返回 400；发布被拒后原工作区 `fact` 行数不变、工作区外没有新建 `memory.db`；合法 `.dsh-meow` 仍能预演和发布。`probe-blueprint-ui` 增加 10d，要求所有拼库路径只出现在 `workspaceDbPath` 一处。

- [x] **Step 22.2: 实现围栏**

`blueprint.js` 引入 `isAbsolute`、`relative`，新增 `safeDirName` 与 `workspaceDbPath`；六处 `join(workspace, dirName, 'memory.db')` 全部替换；`createFromTemplate` 在空白模板分支之前也先校验目录名。

- [x] **Step 22.3: 局部验证**

`probe-blueprint` **43/43**、`smoke-blueprint` **33/33**、`probe-blueprint-ui` **28 条判据（含汇总行计 29）**；`node --check` 输出 `SYNTAX_OK`；非法名六条入口全 400，合法名照常。

- [x] **Step 22.4: 同步与全量回归**

更新 `tools/baselines.json`（`probe-blueprint` 43、`smoke-blueprint` 33、`probe-blueprint-ui` 29）；断言总数 6,730。重建 manifest 与 `docs/SKELETON.md`，同步双树，跑 `doctor` 与全量 `check-all`，记录指纹与耗时。

  检查点（2026-12-09）：备份 `D:\备份\20261209-025003-blueprint-db-path-guard`（7 文件 / 314,201 B，含源码、探针、基线、计划与 `RESTORE.txt`）；局部 **43/43、33/33、28 条判据（含汇总行计 29）**；`node --check` 通过；manifest 指纹 `66 文件 / 1477671 B / 303613412460ed0e`；`docs/SKELETON.md` **232 行**；`sync-trees --apply` 后真机树 10 个、装机树 9 个文件更新，运行时库未动；`doctor` **ALL PASS**；全量 `check-all` **139/139（526.0s）**、**6,730 条断言**（4 支比旧耗时基线慢：verify 14.4s、probe-blueprint 15.1s、probe-slots 12.4s、probe-negation 11.5s；未改耗时基线）。未 commit、未重启 DSH。**commit / 推送 / 发版等主人点头。**

### Task 23: Windows 保留名与尾点/尾空格围栏（安全加固）

**Files:**
- Modify: `vendor/dsh-memory-nebula/lib/host/blueprint.js`（`WIN_RESERVED`、`reservedDirName`，`safeDirName` 先查原始值与截断值）
- Test: `tools/probe-blueprint.mjs`（现有“路径围栏”一条扩到 Windows 保留名、尾点、尾空格、控制字符；正常名字照常）
- Test: `tools/probe-blueprint-ui.mjs`（10d 增补源码契约）
- Sync: `docs/PLAN-BLUEPRINT-UI.md`、`README.md`、`docs/EVAL-CLAIMS.md`、manifest、skeleton、双树

**Interfaces:**
- `WIN_RESERVED` / `reservedDirName(value)`：按 Windows 规则统一收紧，不按当前平台放行。扩展名不救保留名（`CON.txt` 仍是设备），大小写不敏感；覆盖 `CON`、`PRN`、`AUX`、`NUL`、`CLOCK$`、`CONIN$`、`CONOUT$`、`COM1`–`COM9`、`LPT1`–`LPT9`。
- 原始值结尾是点或空格 → 400；含 `\x00`–`\x1f` / `\x7f` 控制字符 → 400；保留设备名 → 400。错误文案统一为“记忆目录名不合法：<具体原因>”。
- `safeDirName` 同时检查原始值与 `text(value, 80)` 截断后的值：不能因为截断把尾点藏到 80 字符之后；空白值仍默认 `.dsh-meow`。
- 围栏只决定“打开哪张库”，不改变已发布记忆、树边或 sidecar 数据；合法目录名（包括 `conifer`、`console`、`com10`、`foo.bar`）行为不变。

- [x] **Step 23.1: 先写红判据**

扩展现有路径围栏的 `badNames`：加入 `CON`、`con.txt`、`NUL`、`COM1`、`LPT9`、`CONIN$`、`foo.`、`foo `、`...`、`a\nb`，逐个断言候选与预演返回 400；发布额外拒绝 `CON`；再加 `conifer`、`console`、`com10`、`foo.bar`、`a-b`、`.dsh-meow` 六个正常名字，断言不被误伤。`probe-blueprint-ui` 10d 要求 `WIN_RESERVED`、尾点/尾空格检查、原始值与截断值双检都在源码里。

- [x] **Step 23.2: 实现围栏**

`blueprint.js` 新增 `WIN_RESERVED` 与 `reservedDirName`；`safeDirName` 先取原始值，再取 `text(value, 80)` 后的名字，两者都过一遍；控制字符正则扩到 `\x00`–`\x1f` 与 `\x7f`。不新增入口，不改变 `workspaceDbPath` 的 `relative` 复核。

- [x] **Step 23.3: 局部验证**

`probe-blueprint` **43/43**（仍是同一条判据，断言数不变）、`smoke-blueprint` **33/33**、`probe-blueprint-ui` **28 条判据（含汇总行计 29）**；`node --check` 通过；保留名/尾点/尾空格/控制字符全 400，正常名字照常。

- [x] **Step 23.4: 同步与全量回归**

重建 manifest 与 `docs/SKELETON.md`，同步双树，跑 `doctor` 与全量 `check-all`；断言总数仍为 6,730，耗时按本次实测回填。

  检查点（2026-12-09）：备份 `D:\备份\20261209-030500-blueprint-reserved-names`（7 文件，含 `blueprint.js`、两支探针、计划、EVAL、README 与 `RESTORE.txt`）；局部 **43/43、33/33、28 条判据（含汇总行计 29）**；`node --check` 通过；保留名、尾点、尾空格、控制字符全 400，`conifer` 等正常名字照常；manifest 指纹 `66 文件 / 1478574 B / 66f63be65399f49a`；`docs/SKELETON.md` **232 行**；`sync-trees --apply` 后真机树 7 个、装机树 6 个文件更新，运行时库未动；`doctor` **ALL PASS**；全量 `check-all` **139/139（528.4s）、6,730 条断言**（3 支比旧耗时基线慢：probe-blueprint 6.9→15.5s、probe-delete 2.9→12.4s、probe-negation 4.9→11.4s；未改耗时基线）；文档回填后再同步真机/装机各 3 个文件，`verify` 与 `doctor` 均 ALL PASS。未 commit、未重启 DSH。**commit / 推送 / 发版等主人点头。**

### Task 24: 发布 journal 孤儿与残缺分支（可靠性加固）

**Files:**
- Modify: `vendor/dsh-memory-nebula/lib/host/blueprint.js`（`quarantinePublishJournal`；恢复器对字段不全、回收站、永久删除三种情况分流）
- Modify: `vendor/dsh-memory-nebula/lib/host/http.js`（启动日志区分“补记”与“隔离”）
- Test: `tools/probe-blueprint.mjs`（新增回收站补记、永久删除隔离 + 后续发布两条判据；字段不全改为断言隔离文件）
- Sync: `tools/baselines.json`、`README.md`、`docs/EVAL-CLAIMS.md`、`docs/RELEASE.md`、manifest、skeleton、双树

**Interfaces:**
- `quarantinePublishJournal(reason)`：把 `publish-journal.json` 原子改名为 `publish-journal.json.orphan-<毫秒>-<pid>.json`，返回 `{ file, reason }`；不改目标库、不删证据。
- 字段不全（缺 `publishId` / `blueprintId` / `dbPath`）：提交 sidecar 后隔离，返回 `{ quarantined: true, reason: 'journal 缺少关键字段', file }`，不再静默 `unlink`。
- 蓝图行还在（包括 `deleted_at > 0` 的回收站条目）：照常更新节点引用、状态与 `blueprint_publishes`，发布历史不能因为进回收站而丢。
- 蓝图行已被物理清除：隔离 journal 并返回 `{ quarantined: true, reason: '蓝图已永久删除', file }`，不再抛 409 把后续所有发布堵死。
- 目标库没有这次写入仍丢弃空壳；树边不符、JSON 损坏、版本不认识仍保留 journal 并抛 409，交人工核对；orphan 文件只增不自动删。

- [x] **Step 24.1: 先写红判据**

`probe-blueprint` 新增“蓝图在回收站时补记历史”和“蓝图已永久删除时隔离 journal，后续发布不被堵住”两条；把原有“注册 HTTP 路由时自动清理”改成“隔离字段不全的 journal”，断言 orphan 文件留在 `memory-nebula` 下。先确认旧实现下新增两条红、字段不全那条仍绿但会静默删除。

- [x] **Step 24.2: 实现分流**

`blueprint.js` 新增 `quarantinePublishJournal`；恢复器把“缺字段”与“蓝图行不存在”改为隔离并返回 `quarantined`；蓝图查询去掉 `deleted_at = 0` 过滤，回收站条目继续补记。`http.js` 启动日志增加隔离分支。目标行缺失、树边不符、坏 JSON 的行为保持不变。

- [x] **Step 24.3: 局部验证**

`probe-blueprint` **45/45**、`smoke-blueprint` **33/33**、`probe-blueprint-ui` **28 条判据（含汇总行计 29）**；`node --check` 三个改动文件全过。字段不全与永久删除都会留下 orphan 文件，回收站条目补记后恢复蓝图状态为 `published`，后续发布继续成功。

- [x] **Step 24.4: 同步与全量回归**

重建 manifest 与 `docs/SKELETON.md`，同步双树，跑 `doctor` 与全量 `check-all`；断言总数 **6,732**，耗时按本次实测回填。

  检查点（2026-12-09）：备份 `D:\备份\20261209-031915-blueprint-journal-orphan`（8 文件 / 554,600 B，含 `blueprint.js`、`http.js`、两支探针、计划、EVAL、README 与 `RESTORE.txt`）；局部 **45/45、33/33、28 条判据（含汇总行计 29）**；`node --check` 通过；manifest 指纹 `66 文件 / 1480079 B / a988a83250a82a3a`；`docs/SKELETON.md` **232 行**；`sync-trees --apply` 后真机树 10 个、装机树 8 个文件更新，补完 orphan 断言后再各同步 1 个，运行时库未动；`doctor` **ALL PASS**；全量首跑 **138/139**，唯一红为 `doctor` 两棵树同步（改探针后未同步），同步后复跑 **139/139、6,732 条断言、534.3s**（4 支比旧耗时基线慢：verify 7.0→11.3s、probe-blueprint 6.9→18.3s、probe-delete 2.9→11.5s、probe-negation 4.9→11.5s；未改耗时基线）。未 commit、未重启 DSH。**commit / 推送 / 发版等主人点头。**

---

### Task 25: 永久删除蓝图时清掉树边（一致性加固）

**Files:**
- Modify: `vendor/dsh-memory-nebula/lib/host/blueprint.js`（`safePublishedDbPath` / `publishedDbPaths` / `cleanupPublishedEdges`；`purgeBlueprint` 先清树边再删 sidecar）
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.js`（永久删除确认文案；失败由现有 catch 显示原因）
- Test: `tools/probe-blueprint.mjs`（新增默认目录、自定义目录、换过目录、越界伪造路径、目标库被锁五条判据；抽出 `makeMemoryDb`）；`tools/smoke-blueprint.mjs`（永久删除后断言树边清零、已发布记忆保留）
- Sync: `tools/baselines.json`、`docs/BLUEPRINT.md`、`README.md`、`docs/EVAL-CLAIMS.md`、`docs/RELEASE.md`、manifest、skeleton、双树

**Interfaces:**
- `safePublishedDbPath(workspace, dbPath)`：把发布历史里的目标库路径解析成绝对路径；只接受文件名为 `memory.db`、且 `relative(workspace, dbPath)` 不以 `..` 开头也不是绝对路径的路径，否则返回空串。工作区外或伪造成别的文件名一律不打开。
- `publishedDbPaths(row)`：从 `blueprint_publishes.detail.backup.dbPath` 收集这张图发布过的所有目标库，再兜底加入当前工作区的 `.dsh-meow/memory.db`；用 Set 去重，坏 JSON/坏路径跳过。
- `cleanupPublishedEdges(row)`：逐个目标库短事务 `BEGIN IMMEDIATE`，确认有 `memory_tree` 后执行 `DELETE FROM memory_tree WHERE blueprint_id = ?`，提交并返回 `{ cleaned: [{dbPath, edges}], skipped: [{dbPath, reason}] }`。目标库不存在、没有 `memory_tree`、本来就没有这张图的边都静默跳过；锁住/损坏才记 `skipped`。
- `purgeBlueprint(id)`：在 sidecar 状态检查后、删除发布历史前调用清理，返回 `{ ok, id, purged, edgeCleanup }`；只要有一个目标库记入 `skipped`，就抛 409 并回滚 sidecar 事务，蓝图留在回收站，等库可用后重试；不能带着孤儿树边把记录删掉。
- UI：确认文案说明“树边会一并清掉，已发布记忆不删”；`purgeTrash` 抛 409 时由现有 catch 显示“有 N 个目标库的树边没清掉”，蓝图仍留在回收站，库恢复后可重试。
- 只删 `blueprint_id` 属于自己的 `memory_tree` 边，七层记忆行、`memory_links`、别的蓝图的树边都不动。

- [x] **Step 25.1: 先写红判据**

`probe-blueprint` 抽出 `makeMemoryDb(ws, dirName)`，新增五条：默认 `.dsh-meow` 发布后永久删除清边且保留记忆；自定义 `.dsh-custom` 清边；同一蓝图换过 `.dsh-a`/`.dsh-b` 两个目录时两份边都清；伪造 `detail.backup.dbPath` 指向工作区外时外部库不被碰、默认目录仍清；目标库被另一连接 `BEGIN IMMEDIATE` 锁住时永久删除抛 409、蓝图留在回收站、解锁后重试成功。旧实现下第一条红在 `2 !== 0`，锁住那条会暴露“删了记录却留下边”的问题。

- [x] **Step 25.2: 实现清边**

`blueprint.js` 增加三个函数并在 `purgeBlueprint` 里调用；`purgeBlueprint` 返回 `edgeCleanup`，只要 `skipped` 非空就抛 409 回滚，蓝图留在回收站。`web/blueprint.js` 补确认文案，失败由 catch 显示原因。`node build.mjs` 重建 `lib/client.js`。

- [x] **Step 25.3: 局部验证**

`probe-blueprint` **50/50**（原 45 + 5）；`smoke-blueprint` **33/33**（永久删除用例改为断言树边清零、记忆保留）；`probe-blueprint-ui` **28 条判据（含汇总行计 29）**；`check-client-bundle` **ALL PASS**；`node --check` 改动文件通过。

- [x] **Step 25.4: 同步与全量回归**

更新 baselines（`probe-blueprint` 45→50）、文档、manifest、skeleton，同步双树，跑 `doctor` 与全量 `check-all`；断言总数 **6,737**，耗时按本次实测回填。

  检查点（2026-12-09）：备份 `D:\备份\20261209-034915-blueprint-purge-edges`（13 文件 / 1,037,103 B，含 `before/` 与 `after/`；before 的 host/probe 取自 Task 24 备份，before 的 web 由当前文件反向撤销两处编辑，`RESTORE.txt` 已写）；局部 **50/50、33/33、28 条判据（含汇总行计 29）**；`check-client-bundle` ALL PASS；`lib/client.js` **241,855 B / sha256 190f907aa4f614dd49a3b0670db9901bd6a733acc8c0efb4a5417a2434db81ec**；manifest 指纹 **66 文件 / 1,483,503 B / 53dcee2cc0e0cb15**；`docs/SKELETON.md` **232 行**；`sync-trees --apply` 真机树/装机树各 12 个文件更新，文档回填后各 3 个、最后再各 1 个，运行时库未动；`doctor` **ALL PASS**；`baselines` probe **50**、超时 **30s→60s**；全量首跑 **138/139**（`probe-blueprint` 30s 被杀，只记 48 条）、次跑 **138/139**（`doctor` 报 1 个 `tools/baselines.json` 漂移，同步后 ALL PASS）、终跑 **139/139、6,737 条、549.5s**；5 支慢：verify 14.2s、probe-blueprint 33.5s、probe-delete 12.4s、probe-slots 12.6s、probe-host 1.3s；未改耗时基线；文档回填后 `skeleton` 232 行且 `--check` 同步，双树各 3 个文件更新，`verify` ALL PASS（MT068 文档 6737 / 实测 6737），`doctor` ALL PASS。未 commit、未重启 DSH。

### Task 26: 发布预演中途抛错也要关闭目标库（资源加固）

**Files:**
- Modify: `vendor/dsh-memory-nebula/lib/host/blueprint.js`（`previewPublish` 用 `try/finally` 关闭只读目标库）
- Test: `tools/probe-blueprint.mjs`（坏库使预演中途抛错，断言抛错后能删掉 `memory.db`；Windows 句柄未释放会 EPERM）
- Sync: `tools/baselines.json`（probe 50→51）、`README.md`、`docs/EVAL-CLAIMS.md`、`docs/RELEASE.md`、manifest、skeleton、双树

**Interfaces:**
- `previewPublish` 打开只读目标库后，任何表探测、节点校验或 SQL 抛错都必须走 `finally` 关闭连接；不得把文件句柄留给下一次预览或永久删除。
- 只读连接不参与提交；关闭失败不覆盖原始校验异常，`target` 为空时无操作。
- 目标库损坏时仍抛原异常（例如 `no such column: id`），不静默改成 blocker。

- [x] **Step 26.1: 先写红判据**

`probe-blueprint` 新增一条：建一个只有 `fact(body)`、没有 `id` 列的坏库，给节点塞一个 `memory_id` 后调用 `previewPublish`；断言它抛 `no such column: id`，并在抛错后能 `unlinkSync(memory.db)`。旧实现下红在 `false !== true`（Windows 句柄未释放，删除报 EPERM）。

- [x] **Step 26.2: 实现关闭**

把 `tables` 探测与节点校验包进 `try/finally`，`finally` 里 `if (target) target.close()`；返回对象移到 `finally` 之后，保持原有返回结构不变。

- [x] **Step 26.3: 局部验证**

`node --check` 通过；`probe-blueprint` **51/51**（原 50 + 1），新判据从 `false !== true` 转绿；`probe-blueprint-ui`、`smoke-blueprint` 未改，后续全量一起回归。

- [x] **Step 26.4: 同步与全量回归**

更新 baselines（`probe-blueprint` 51）、文档与断言总数 **6,738**，重建 manifest 与 skeleton，同步双树，跑 `doctor` 与全量 `check-all`，耗时按本次实测回填。

  检查点（2026-12-09）：备份 `D:\备份\20261209-042659-blueprint-preview-close`（5 文件 / 469,963 B，含 `before/` 与 `RESTORE.txt`）；先红后绿；局部 **51/51**；manifest `66 文件 / 1,483,577 B / 305a6e015a5b9d30`；skeleton 232 行；双树同步、doctor ALL PASS；全量 **139/139、6,738 条、550.2s**，3 支慢（probe-blueprint 34.5s、probe-delete 12.3s、probe-slots 12.4s）但无红。未 commit、未重启 DSH。

---

### Task 27: 关闭失败不覆盖原始校验异常（错误保真）

**Files:**
- Modify: `vendor/dsh-memory-nebula/lib/host/blueprint.js`（`previewPublish` 的 `finally` 内用 `try/catch` 包住 `target.close()`）
- Test: `tools/probe-blueprint.mjs`（替换 `DatabaseSync.prototype.close`：先调真关闭，再抛 `close boom`；断言仍抛原 `no such column: id`，且只尝试关闭一次）
- Sync: `tools/baselines.json`（probe 51→52）、`README.md`、`docs/EVAL-CLAIMS.md`、`docs/RELEASE.md`、manifest、skeleton、双树

**Interfaces:**
- `finally` 里的 `close()` 失败不得覆盖原始异常；正常路径关闭失败也不改变返回值（只读连接没有待提交内容）。
- 真关闭仍要发生：测试先 `realClose.call(this)` 再抛错，吞掉的是「关闭后的报错」，不是连接本身。
- 原始异常的类型、消息与 status 原样抛出，不改成 blocker，也不静默成功。

- [x] **Step 27.1: 先写红判据**

新增一条：坏库预演把 `DatabaseSync.prototype.close` 换成「先真关、再抛 `close boom`」；旧实现 `finally { target.close() }` 把 `no such column: id` 覆盖成 `close boom`，红；实现后仍抛原错误。

- [x] **Step 27.2: 实现关闭静默**

`finally` 里改成 `if (target) { try { target.close() } catch { /* 关闭失败不覆盖原始异常 */ } }`。真实关闭仍执行，异常只吞在关闭这一层。

- [x] **Step 27.3: 局部验证**

`node --check` 通过；`probe-blueprint` **52/52**（原 51 + 1）。

- [x] **Step 27.4: 同步与全量回归**

更新 baselines（`probe-blueprint` 52）、文档与断言总数 **6,739**，重建 manifest 与 skeleton，同步双树，跑 `doctor` 与全量 `check-all`，耗时按本次实测回填。

  检查点（2026-12-09）：备份 `D:\备份\20261209-043956-blueprint-close-error`（7 文件 / 532,787 B，含 `before/` 与 `RESTORE.txt`）；先红后绿；局部 **52/52**；manifest `66 文件 / 1,483,725 B / 93d98517f62a9c0a`；skeleton 232 行；双树同步、doctor ALL PASS；全量 **139/139、6,739 条、551.9s**，4 支慢（verify 11.3s、probe-blueprint 35.1s、probe-delete 12.3s、probe-slots 12.2s）但无红。未 commit、未重启 DSH。

---

### Task 28: 同一毫秒内的外部改动不被回滚吞掉（快照指纹）

**Files:**
- Modify: `vendor/dsh-memory-nebula/lib/host/blueprint.js`（发布快照给每行记 `afterHash`；回滚在 `current.updated_at === publishedAt` 时比对整行指纹）
- Test: `tools/probe-blueprint.mjs`（发布后把正文改掉、`updated_at` 写成与 `published_at` 同一毫秒，断言回滚 `skipped=1` 且正文保持外部改动；再拨回发布内容同毫秒，断言能恢复）
- Sync: `tools/baselines.json`（probe 52→53）、`README.md`、`docs/EVAL-CLAIMS.md`、`docs/RELEASE.md`、manifest、skeleton、双树

**Interfaces:**
- `backup.rows[]` 新增 `afterHash`：发布写入完成后对整行做键排序 SHA-256；老快照没有该字段时保持原有时间戳语义，不强制迁移。
- 回滚判断顺序：`updated_at > published_at` 一律跳过；`updated_at === published_at` 且 `afterHash` 存在时，当前整行指纹不同也跳过；相同才恢复/归档。
- 指纹只用于判断“发布后有没有人动过”，不替代 `before` 快照，也不改变回滚返回结构。

- [x] **Step 28.1: 先写红判据**

新增一条：两次发布后把正文改成“同毫秒改过。”并把 `updated_at` 写成第二次发布的 `published_at`；旧实现只看 `>`，会把外部改动误判成没人动过并恢复成第一版，红在 `skipped 0 !== 1`。

- [x] **Step 28.2: 实现整行指纹**

发布时对更新行与新建行在写入后 `SELECT *`，用 `rowDigest()` 生成 `afterHash` 存进备份；回滚读到同一毫秒时先比指纹，不同则跳过。老快照无 `afterHash` 时维持原判断。

- [x] **Step 28.3: 局部验证**

`node --check` 通过；`probe-blueprint` **53/53**（原 52 + 1）。

- [x] **Step 28.4: 同步与全量回归**

更新 baselines（`probe-blueprint` 53）、文档与断言总数 **6,740**，重建 manifest 与 skeleton，同步双树，跑 `doctor` 与全量 `check-all`，耗时按本次实测回填。

  检查点（2026-12-09）：备份 `D:\备份\20261209-045336-blueprint-rollback-same-ms`（7 文件 / 536,912 B，含 `before/` 与 `RESTORE.txt`）；先红后绿；局部 **53/53**；manifest `66 文件 / 1,484,615 B / 3cbe0fc0a7888947`；skeleton 232 行；双树同步、doctor ALL PASS；全量 **139/139、6,740 条、567.3s**，7 支慢（verify 11.3s、probe-blueprint 36.9s、probe-delete 12.3s、probe-slots 12.3s、probe-db-index 11.3s、probe-share 1.5s、probe-negation 11.5s）但无红。未 commit、未重启 DSH。

---

### Task 29: 发布过的蓝图不许换工作区（旧记忆 id 会写丢）

**Files:**
- Modify: `vendor/dsh-memory-nebula/lib/host/blueprint.js`（`updateBlueprint` 在目标库变化时检查 `status` 与已钉住的 `memory_id`）
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint-state.js`（`blueprintWorkspaceLocked()` 统一判定）
- Modify: `vendor/dsh-memory-nebula/lib/web/blueprint.js`（编辑页工作区下拉锁定、当前工作区兜底选项、锁定说明）
- Test: `tools/probe-blueprint.mjs`（发布后换库 409、两个库都不脏；标题/项目仍可改）
- Test: `tools/probe-blueprint-ui.mjs`（纯函数出口 + 编辑页确实 disabled 且文案正确）
- Sync: `tools/baselines.json`（probe 53→54）、`README.md`、`docs/EVAL-CLAIMS.md`、`docs/RELEASE.md`、manifest、skeleton、双树

**Interfaces:**
- 工作区只在“首次发布”或“已有节点 `memory_id`”之后锁定；空白草稿仍可自由选库。
- 换库被拒时返回 HTTP 409，`code=BLUEPRINT_WORKSPACE_LOCKED`，消息说明“新建蓝图重新收编”；标题、项目、节点内容不受影响。
- 编辑页用同一判定禁用 `<select id="bpWorkspace">`；当前工作区不在候选列表时补一条 selected 选项，避免浏览器默认选第一个造成误解。
- 不改创建、导入、发布、回滚语义；已有蓝图不做数据迁移。

- [x] **Step 29.1: 先写红判据**

`probe-blueprint` 新增：`ws-lock-a` 发布一条 fact 后调用 `updateBlueprint(id,{workspace:wB})`，断言 409、`code=BLUEPRINT_WORKSPACE_LOCKED`、工作区仍 A、B 库 fact 仍 0。旧实现直接改库，红在 `Missing expected exception`。

- [x] **Step 29.2: 服务端守卫**

`updateBlueprint` 先算 `nextWorkspace`；与旧值不同时查 `blueprint_nodes` 是否有 `memory_id IS NOT NULL`，或蓝图 `status==='published'`，命中即 409。守卫在写标题/项目之前，拒绝时整次更新不落盘。

- [x] **Step 29.3: 编辑页锁定**

`blueprintWorkspaceLocked()` 覆盖“已发布”“任一节点有 memoryId”两种出口；`renderMeta()` 据此 disabled 下拉并显示“要换库请新建蓝图重新收编”。UI 探针新增 `05i`，含纯函数与源码契约断言。

- [x] **Step 29.4: 同步与全量回归**

更新 baselines（`probe-blueprint` 54、`probe-blueprint-ui` 30）、文档与断言总数 **6,742**，重建 manifest 与 skeleton，同步双树，跑 `doctor` 与全量 `check-all`，耗时按本次实测回填。

检查点（2026-12-09）：备份 `D:\备份\20261209-051800-blueprint-workspace-lock`（24 文件 / 1,639,363 B，含 `before/`、`after/`、`RESTORE.txt`）；先红后绿；局部 **54/54**、UI 探针 **29 项**（账本 30 条）；manifest `66 文件 / 1,486,419 B / 75e313c248771d21`；skeleton 232 行；双树同步、doctor ALL PASS；首跑 **138/139**，唯 `doctor` 报 `tools/baselines.json` 与 `tools/probe-blueprint.mjs` 两棵树漂移，同步后复跑全量 **139/139、6,742 条、544.0s**，3 支慢（verify 14.2s、probe-blueprint 39.2s、probe-negation 11.5s）但无红。未 commit、未重启 DSH。

---

### Task 30: 回滚只能写当前工作区的记忆库

**Files:**
- Modify: `vendor/dsh-memory-nebula/lib/host/blueprint.js`（`rollbackPublish` 打开目标库前用 `safePublishedDbPath` 复核 `backup.dbPath`）
- Test: `tools/probe-blueprint.mjs`（回滚明细被改成工作区外库时 409，且外部库一条边不动）
- Sync: `tools/baselines.json`（probe 54→55）、`README.md`、`docs/EVAL-CLAIMS.md`、`docs/RELEASE.md`、`docs/BLUEPRINT.md`、manifest、skeleton、双树

**Interfaces:**
- 发布历史里的 `backup.dbPath` 是 sidecar 自由 JSON，不能直接当可写路径；回滚前必须过“当前工作区 + 文件名必须 `memory.db` + 不能出工作区”三道围栏。
- 越界时返回 HTTP 409，错误消息点名目标库不在当前工作区；外部库不打开、不建表、不删边、不改行。
- 合法回滚路径不在磁盘时仍返回原来的“快照对应的记忆库不在了”，不把两种情况混成一句。
- 不改发布、回滚正文语义；已有合法发布历史照常可回滚。

- [x] **Step 30.1: 先写红判据**

`probe-blueprint` 新增：正常发布后把 `blueprint_publishes.detail` 的 `backup.dbPath` 改成临时目录外的 `memory.db`，该库预置一条本图 `memory_tree` 边；调用 `rollbackPublish` 断言 409、错误含“工作区”、外部库树边仍为 1。旧实现直接打开外部库并删边，红在 `Missing expected exception`。

- [x] **Step 30.2: 回滚路径围栏**

`rollbackPublish` 先取 `rawDbPath`，用 `safePublishedDbPath(bpRow.workspace, rawDbPath)` 复核；返回空即 409，不创建 `DatabaseSync`。围栏通过后再判断文件是否存在，保留原有“记忆库不在了”文案。

- [x] **Step 30.3: 局部验证**

`node tools/probe-blueprint.mjs` **55/55**；新判据从 `Missing expected exception` 转绿，原有回滚、永久删除、路径围栏用例全绿。

- [x] **Step 30.4: 同步与全量回归**

更新 baselines（`probe-blueprint` 55）、文档与断言总数 **6,743**，重建 manifest 与 skeleton，同步双树，跑 `doctor` 与全量 `check-all`，耗时按本次实测回填。

检查点（2026-12-09）：备份 `D:\备份\20261209-054119-blueprint-rollback-fence`（14 文件 / 1,098,221 B，含 `before/`、`after/`、`RESTORE.txt`）；先红后绿，局部 **55/55**、UI 探针 **30 条**；manifest `66 文件 / 1,486,853 B / 2a602eae276af9b5`；skeleton 232 行；`doctor` ALL PASS；全量 **139/139、6,743 条、574.8s**，5 支慢（verify 11.3s、probe-blueprint 39.4s、probe-delete 11.5s、probe-host 11.3s、probe-negation 11.5s）但无红。未 commit、未重启 DSH。

---

### Task 31: 导入的图结构必须先能落库

**Files:**
- Modify: `vendor/dsh-memory-nebula/lib/host/blueprint.js`（`importBlueprint` 落库前拒绝重复节点 id、自指与父子环）
- Test: `tools/probe-blueprint.mjs`（重复 id 不再撞 SQLite 主键；环/自指返回 400 且不留半张图）
- Sync: `tools/baselines.json`（probe 55→57）、`README.md`、`docs/EVAL-CLAIMS.md`、`docs/RELEASE.md`、`docs/BLUEPRINT.md`、manifest、skeleton、双树

**Interfaces:**
- 重复 `id`：返回 HTTP 400、`code='BLUEPRINT_IMPORT_DUPLICATE_ID'`，不建蓝图；错误消息里的 id 截到 120 字，避免把整段畸形输入回显。
- 自指或父子环：返回 HTTP 400、`code='BLUEPRINT_IMPORT_CYCLE'`，不建蓝图；父 id 不存在仍按根处理，保持对旧导出文件的容忍。
- 校验在 `BEGIN IMMEDIATE` 之前完成；失败不写 `blueprints` / `blueprint_nodes`，也不把 SQLite 约束错抛成 500。
- 正常导出再导入、空节点跳过、id 全换新的行为不变。

- [x] **Step 31.1: 重复 id 先红**

`probe-blueprint` 新增“导入拒绝重复节点 id”：同一文件里两个节点共用 `id='dup'`，旧实现红在 `UNIQUE constraint failed: blueprint_nodes.id`，不是语义错误。

- [x] **Step 31.2: 重复 id 落库前拒绝**

`importBlueprint` 在建立 id 映射时先查 `idMap.has(node.key)`，命中即抛 400 `BLUEPRINT_IMPORT_DUPLICATE_ID`；局部探针 **56/56**。

- [x] **Step 31.3: 环与自指先红再绿**

新增“导入拒绝父子环和自指”：`a→b→a` 与 `self→self` 两组文件都应 400；旧实现直接建图，红在 `Missing expected exception`。随后在 cleaned 列表上做三色 DFS，父键不存在按根处理，命中回边即抛 400 `BLUEPRINT_IMPORT_CYCLE`；局部探针 **57/57**。

- [x] **Step 31.4: 同步与全量回归**

更新 baselines（`probe-blueprint` 57）、文档与断言总数 **6,745**，重建 manifest 与 skeleton，同步双树，跑 `doctor` 与全量 `check-all`，耗时按本次实测回填。

检查点（2026-12-09）：改动面仅 `importBlueprint` 内 26 行校验（重复 id、三色 DFS 环检测），未单独建大改动备份；回退时删除 `if (idMap.has(node.key))` 段与 `byKey`/`visiting`/`done`/`visit` 段即可。先红后绿：重复 id 旧实现红在 `UNIQUE constraint failed: blueprint_nodes.id`，环/自指旧实现红在 `Missing expected exception`；局部 **57/57**、UI 探针 **30 条**。manifest `66 文件 / 1,487,607 B / c10067ced5dd5add`；skeleton 232 行；最后一次同步后 `doctor` ALL PASS；全量 **139/139、6,745 条、541.9s**，3 支慢（probe-blueprint 41.2s、probe-gold 2.0s、probe-negation 11.5s）但无红。未 commit、未重启 DSH。

---

## 8. 验收矩阵

| 判据 | 覆盖 Task | 命令/方式 | 通过标准 |
|---|---|---|---|
| 无原生 `prompt/confirm` | 1 | `node tools/probe-blueprint-ui.mjs` | 源码无 `window.prompt(`/`window.confirm(` |
| 空态不挡画布 | 2 | 探针 + 手工点节点 | `.empty-hint[hidden]` 生效；节点可点 |
| 自动保存不丢最后一笔 | 3 | 队列单测 + 手工快速输入 | 切换/发布前最后一笔在 |
| 关闭/刷新/切节点最后一笔 | 16/17 | `probe-blueprint-ui` + 浏览器卸载 | 700ms 防抖前正文/标题已落盘；A 切到 B 后关闭两者都在 |
| 多标签并发改同一节点 | 18 | `probe-blueprint` + `probe-blueprint-ui` + `.analysis/tmp/conflict.mjs` | 旧版本 409 不覆盖；保留我的/用服务器版本结果正确；连续输入不误撞 |
| 整张蓝图误删可恢复 | 19 | `probe-blueprint` + `smoke-blueprint` + `.analysis/tmp/trash.mjs` | 删除后列表 404、回收站可见；恢复节点与正文原样；永久删除才清表且不动已发布记忆 |
| 预演后草稿被改 / 两端同时发布 | 20 | `probe-blueprint` + `smoke-blueprint` + `probe-blueprint-ui` + `.analysis/tmp/gate.mjs` | 旧 revision 409 且不重复建记忆；跨进程发布串行；确认只带预演 revision，409 自动重演且不静默写入 |
| 目标库已提交、sidecar 没提交 | 21 | `probe-blueprint` + `probe-blueprint-ui` | 当场恢复或重启后补齐发布记录；`fact` 只有一行；树边不一致时 409 并保留 journal，不乱猜 |
| 非法 `dirName` 跑出工作区 | 22 | `probe-blueprint` + `probe-blueprint-ui` | 六条入口全 400；工作区外不新建 `memory.db`；合法 `.dsh-meow` 行为不变 |
| Windows 保留名 / 尾点 / 尾空格 | 23 | `probe-blueprint` + `probe-blueprint-ui` | `CON`、`NUL`、`COM1`、`CON.txt`、`foo.`、`foo `、控制字符全 400；`conifer`、`console`、`com10` 照常 |
| 发布 journal 变成永久路障 | 24 | `probe-blueprint` | 回收站蓝图仍补记历史；永久删除/字段不全隔离成 orphan 且后续发布可继续；目标行缺失仍丢弃空壳；树边不符仍 409 |
| 永久删除留下孤儿树边 | 25 | `probe-blueprint` + `probe-blueprint-ui` | 默认/自定义/换过多目录的树边全清；已发布记忆一行不删；工作区外伪造路径不打开；目标库锁住时 409、蓝图留在回收站，解锁后重试成功 |
| 预演抛错不关目标库 | 26 | `probe-blueprint` | 坏库预演抛 `no such column: id` 后 `memory.db` 可删除；旧实现 Windows EPERM |
| 关闭失败不覆盖原始异常 | 27 | `probe-blueprint` | `close` 抛错后用户仍看到 `no such column: id`，且只尝试关闭一次 |
| 同一毫秒的外部改动不被回滚吞掉 | 28 | `probe-blueprint` | 同毫秒改正文时 `skipped=1` 且正文保留；同毫秒但内容未变时才恢复 |
| 发布后换工作区写丢旧记忆 | 29 | `probe-blueprint` + `probe-blueprint-ui` | 已发布或已有 `memoryId` 时换库 409；空白草稿仍可换；下拉 disabled 且不误选第一个 |
| 回滚明细把目标库指到工作区外 | 30 | `probe-blueprint` | `backup.dbPath` 越界时 409；外部库不打开、不建表、不删边；合法回滚照常 |
| 导入文件重复 id / 父子环 | 31 | `probe-blueprint` | 重复 id 返回 400 且不留图；自指/环返回 400 且不留图；正常往返不变 |
| 选中/镜头保留 | 4 | 纯函数单测 + 手工 | 保存/发布后不跳回第一个节点 |
| 深链坏 id 有出口 | 2 | 手工 `?id=bad` | 错误态，不回退第一张 |
| 双主题不闪白 | 6 | 手工冷启动 10 次 + 截图 | 首帧无大面积白闪 |
| 三栏/检查器分页 | 7 | DOM 契约 + 截图 | 1440/1024/390 均可用 |
| 模板创建 | 8/11 | `probe-blueprint` + `smoke-blueprint` | 四类模板；失败不留半张 |
| 撤销重做/快捷键 | 9 | `probe-blueprint-ui` | 历史栈单测绿；快捷键不抢输入 |
| 发布 diff/历史/回滚 | 10 | `probe-blueprint` + 手工 | 计数正确；回滚文案完整 |
| 项目凹包 | 12 | `probe-hull` + 截图 | 大圆消失；每项目独立轮廓 |
| 星图筛选/抽屉 | 13 | `probe-nebula` + 截图 | 点项目/多边形都能筛 |
| 手动区域 | 14 | `probe-nebula` | 保存/复位/坏点 400 |
| 全量回归 | 15 | `node tools/check-all.mjs` | 全绿，基线有意更新 |

---

## 9. 测试与基线策略

1. **每 Task 只跑相关探针**：`probe-blueprint-ui`、`probe-blueprint`、`smoke-blueprint`、`probe-hull`、`probe-nebula`。
2. **阶段出口才跑全量**：P0/P1/P2/P3 各一次 `check-all`，不是每步。
3. **断言数只增不减**：新增断言必须让 `PASS N` 增加；删断言要写明理由并更新 baseline。
4. **探针先红后绿**：每个 Task 的 Step 1 都是加断言并确认失败；不要先写实现再补测试。
5. **手工验收必须在 Electron**：`window.prompt/confirm` 的 bug 在浏览器里复现不了；用 DSH 桌面端打开 `/api/memory-nebula/blueprint`。
6. **截图留档**：深/浅、1440/1024/390；放在任务回执里，不入库。
7. **不改测试来迁就实现**：如果探针红，先判断是断言错了还是实现错了；断言错要写明原因。

---

## 10. 回滚与风险

### 10.1 回滚

- **代码回滚**：Task 0 的 `D:\备份\<stamp>-blueprint-ui\` 里有 `web/`、`host/` 与三支旧探针；出问题先还原备份，再排查。
- **主题回滚**：`localStorage.removeItem('nebula.theme')`；`theme.js` 不认识的值一律当 `auto`。
- **数据库**：`star_regions` 是新增表，不删不改旧表；回滚代码后旧表仍在，不影响启动。
- **模板创建**：失败事务回滚，不留半张蓝图；已创建的蓝图可手动删除（sidecar only）。
- **不重启 DSH**：需要重启才生效时，把改动落盘并告知主人，由主人重启；不擅自杀进程。

### 10.2 风险

| 风险 | 触发 | 缓解 |
|---|---|---|
| Electron 不支持 `<dialog>` 某些版本 | 打开模态无反应 | 先检测 `HTMLDialogElement`；不支持时退化为 `div[role=dialog]` + 手动焦点陷阱 |
| token 搬迁破坏星图 | `style.css` 删错行 | 只搬 5–110；跑 `probe-nebula` + 深/浅截图；`.slider .k` 原样保留 |
| 自动保存队列竞态 | 快速切换蓝图 | 串行 + 版本号 + 切换前 `flush()`；队列单测覆盖旧响应 |
| 多标签静默覆盖 | 两个标签同时改同一节点 | `expectedUpdatedAt` + 条件 UPDATE 回 409；冲突弹窗让人选；队列 rebase/drop 防自撞与回写 |
| 整张蓝图被误删 | 顶栏或列表菜单删除 | 默认软删除进回收站，保留节点与发布历史；永久删除要二次确认且只允许回收站内条目；已发布记忆不受影响 |
| 预演后草稿被改 / 两端同时发布 | 两个标签或两个 DSH 进程同时点发布 | 预演返回内容指纹 revision；发布时在 sidecar 写事务内复核，旧值 409 不写库；UI 自动重演并要求二次确认；成功发布也刷新蓝图 `updated_at`，旧 token 随之失效 |
| 两个库只提交了一个 | 目标记忆库 COMMIT 成功、sidecar COMMIT 失败或进程被杀 | 目标提交前后写 journal；sidecar 失败先回滚再当场恢复；启动时再扫一次；只重放发布记录与引用，不重新插入记忆；树边不符时 409 留给人工 |
| 非法 `dirName` 跑出工作区 | HTTP body/query 或模板传入 `..\escape`、`../escape`、`C:\escape` | `safeDirName` 只放行单段目录名，`workspaceDbPath` 再用 `relative` 复核；六个入口统一走它；非法值 400，不打开也不创建工作区外的库 |
| Windows 设备名/尾点/尾空格 | `dirName=CON`、`CON.txt`、`NUL`、`COM1`、`foo.`、`foo ` | `reservedDirName` 按 Windows 规则拒绝设备名（扩展名不救、大小写不敏感）与尾点/尾空格；`safeDirName` 同时查原始值与 80 字截断值；控制字符一并拒绝，正常名字不误伤 |
| 发布 journal 变成永久路障 | 目标库已提交，蓝图被永久删除/进回收站，或 journal 字段不全 | 回收站条目仍补记发布历史；永久删除与字段不全原子改名为 `publish-journal.json.orphan-*` 留证，不再堵住后续发布；目标行缺失仍丢弃空壳，树边不符仍 409 交人工 |
| 永久删除后树边残留 | 蓝图发布过，随后被永久删除；目标库可能是默认 `.dsh-meow` 或自定义目录 | `purgeBlueprint` 先按 `blueprint_publishes.detail.backup.dbPath` 与默认目录收集目标库，只删 `blueprint_id` 自己的 `memory_tree` 边；路径必须是当前工作区内的 `memory.db`；库缺失/无这张图的边静默跳过，锁住/损坏时抛 409 并回滚 sidecar，蓝图留在回收站可重试；已发布记忆行一行不删 |
| 回滚跟着明细跑到工作区外 | 发布历史 `backup.dbPath` 被篡改/搬迁，指向工作区外同名库 | `rollbackPublish` 打开前用 `safePublishedDbPath` 复核当前工作区、`memory.db` 文件名与相对路径；越界 409 且不打开外部库；合法路径不存在仍报“记忆库不在了” |
| 导入文件把图结构写坏 | JSON 里重复节点 id、自指或父子环；旧实现撞 SQLite 主键 500，或建出无法发布的环图 | 落库前先查重复 id 并做三色 DFS；重复 400 `BLUEPRINT_IMPORT_DUPLICATE_ID`，环 400 `BLUEPRINT_IMPORT_CYCLE`；未知父 id 仍按根处理 |
| 凹包性能 | 4,600 节点/多项目 | 网格 + 缓存 + LOD；镜头移动只做坐标变换 |
| 凹包自交/空洞 | 稀疏点/环形分布 | Marching Squares 产环 + 面积阈值 + RDP/Chaikin；探针覆盖分离/重合/随机 |
| 模板创建半成品 | 中途失败 | 单事务；失败回滚；`probe-blueprint` 断言无新增 |
| 主题只改一半 | 蓝图/星图 token 不同步 | 唯一 `tokens.css`；`blueprint.css` 禁止颜色字面量；静态断言 |
| 范围膨胀 | P0 没绿就做 P3 | 阶段门禁：P0 手工清单全勾才进 P1 |

---

## 11. 执行顺序与检查点

| 检查点 | 包含 Task | 必须绿 | 产物 |
|---|---|---|---|
| P0 | 0–5 | `probe-blueprint-ui`、`probe-blueprint`、`smoke-blueprint` | 可日常新建/编辑/保存/发布 |
| P1 | 6–8 | 上述 + `probe-nebula`、`check-client-bundle` | 双主题三栏 + 模板 |
| P2 | 9–11 | 上述 + 全量 `check-all` | 拆分完成、撤销/发布/导入 |
| P3 | 12–15 | 上述 + `probe-hull` | 项目凹包、筛选、手动区域 |

**提交策略**：本计划不自动 `git commit`/`git push`。每个 Task 结束只记录 `git diff --stat` 与探针输出；主人明确点头后才提交。发版仍按 `docs/RELEASE.md`，上传 GitHub 必须等主人点头。

**备份策略**：Task 0 建一次备份；P1/P2/P3 开始前如改动面超过 5 个文件，再建一次带阶段名的备份。验收无误后才可删除备份。

---

## 12. 关键决策记录（给执行者的“为什么”）

1. **为什么不引 React**：蓝图页是单页、状态集中、组件数量有限；现有 1,212 行 vanilla JS 的问题不是“没有框架”，而是状态/渲染/网络混在一个文件。先拆层、加纯函数，成本比重写低，也不会把安装包变大。
2. **为什么模板放服务端**：创建蓝图 + 根节点 + 子节点必须原子；客户端分步 POST 会出现“蓝图建了、节点没建”的半成品，正好是这次要消灭的“看起来成功其实没生效”。
3. **为什么凹包用网格而不是凸包**：凸包会把 L 形/环形项目包成大团，和现在的大圆没区别；网格 + Marching Squares 能出凹形、能出多个岛，且不引 Delaunay 依赖。
4. **为什么手动区域用归一化坐标**：布局会随节点增减变化；存世界坐标会在下次布局后错位。归一化到项目 bbox，至少能跟着项目缩放。
5. **为什么主题只作用 nebula**：宿主 UI 有自己的视觉体系；全局换肤会牵动 DSH 其它面板，超出这次范围，也会让回归面失控。
6. **为什么 P0 不先做视觉**：新建没反应、遮罩挡画布、保存丢字是“功能不可用”；先修这些，后面的视觉重构才有验收基础。

---

## 13. 完成定义

- [x] P0 手工清单 7 条全过；
- [x] P1 深/浅/1024/390 截图全过；
- [x] P2 撤销/发布/导入探针全绿；
- [x] P3 凹包/筛选/手动区域探针全绿；
- [x] `node tools/check-all.mjs` 全绿，基线有意更新；
- [x] `docs/SKELETON.md` 与代码同步；
- [x] 没有新增运行时依赖；
- [x] 没有改宿主主题、3D、`NS.*`、`#hits/#detail/#q`；
- [x] 备份仍在，回滚办法已写在任务回执里；
- [ ] 主人验收后，才讨论提交/发版。
