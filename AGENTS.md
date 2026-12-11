# AGENTS.md · 给接手者的第一页

这个仓库是 DSH 的宏记忆插件：**meow-memory 提供七层记忆库与工具实现，dsh-memory-nebula 提供只读星图与面板，根插件把两者融成 9 个 `memory_*` 工具 + 一段注入**。读完这一页，再按 `docs/SKELETON.md` 的索引跳转，不需要先读 196 KB 的 INTERNAL.md。

## 1. 权威顺序

代码 > `docs/SKELETON.md`（由源码生成）> 其它 docs。

- `docs/SKELETON.md` 是生成物：`node tools/skeleton.mjs --check` 不通过，说明文档与代码不同步，先重生成再改代码。
- `docs/INTERNAL.md`、`DESIGN.md`、`PLAN-*.md` 是历史台账，写的是“当时为什么这样做”，不是“现在是什么样”。任何与代码冲突的句子，以代码为准，并把该句标注为待核实，不要照着改。

## 2. 目录导航

| 路径 | 作用 |
| --- | --- |
| `lib/index.js` | 插件入口：导出 `name` / `version` / `inject` / `Config` / `apply` |
| `lib/macro/` | 融合层：工具定义、召回、注入、画像、快照、可移植性 |
| `lib/macro/defs/` | 9 个 `memory_*` 工具，一个工具一个文件 |
| `lib/core/` | 与 DSH 解耦的通用层：配置、路径、daemon、MCP、UI、权限 |
| `vendor/meow-memory/` | 记忆库真相：七层 SQLite + 工具实现 + 客户端 bundle 源 |
| `vendor/dsh-memory-nebula/` | 星图：只读索引 sidecar + HTTP 路由 + 单页面板 |
| `vendor/dsh-memory-nebula/lib/host/blueprint.js` | 人造记忆蓝图：草稿 → 发布 → `memory_tree` 树边（见 `docs/BLUEPRINT.md`） |
| `vendor/dsh-memory-nebula/lib/web/blueprint.html` / `.js` | 蓝图编辑页（同源静态文件，无构建） |
| `build.mjs` | 把两个 vendor 的 client bundle 拼成 `lib/client.js` |
| `tools/` | 探针与构建脚本；`tools/check-all.mjs` 是全量入口 |
| `docs/SKELETON.md` | 生成的项目骨架索引（导出、工具、路由、表、文档清单） |
| `reports/` | 审查与加固报告，按日期命名：`AUDIT-*` 是缺陷清单（含严重度与复现），`FIX-*` 是逐条改法、验证证据与还原办法。改代码前先看当天有没有同类报告，别重复踩 |

## 3. 五条不变量

1. **写记忆只有一个真相**：meow 的 SQLite。nebula 的 `store.js` 明确写着“绝不写别的插件的记忆库”，它只建 `links` / `mutes` / `meta` / `cache` / `events` / `blueprints` / `blueprint_nodes` 七张辅助表。唯一例外是**蓝图发布**：人在编辑页点过确认之后，`host/blueprint.js` 会按 meow 的表结构把节点写进工作区 `memory.db`，并建 `memory_tree` 旁表记父子边（见 `docs/BLUEPRINT.md`）。除此之外任何新功能要落记忆，走 meow（或融合层复用它），不要往 nebula sidecar 里塞正文。
2. **`lib/client.js` 是生成物**：由 `build.mjs` 读取 `vendor/meow-memory/lib/client.js` 与 `vendor/dsh-memory-nebula/lib/client.js` 拼接。改了任一 vendor 的 client 源码，必须 `node build.mjs` 重建，并在产物里 grep 到改动标记；直接改 `lib/client.js` 会在下次构建被覆盖。
3. **工具面只有 9 个 `memory_*`**：由 `lib/macro/tools.js` 的 `createUnifiedTools` 组装（remember / update / search / read / project / link / dream / admin / audit）。写路径一律复用子插件自己的工具定义，融合层只做参数路由与结果拼接，不重写记忆逻辑。`memory_audit` 只读诊断，不执行写入。
4. **面板是同源 iframe**：侧边栏入口在 `vendor/dsh-memory-nebula/lib/client.js`，页面地址 `/api/memory-nebula/app`；后端前缀 `/api/memory-nebula`。前端写操作统一经过 `snapshotNo()` 拦截，新增写接口必须同时处理快照模式，否则演示/快照视图会被写穿。
5. **发版前跑发布检查，不全量跑回归**：日常改动用对应 `tools/probe-*.mjs` 局部探针；只有里程碑才 `node tools/check-all.mjs`。发布面用 `node tools/check-release.mjs` 校验，构建产物用 `node tools/check-client-bundle.mjs`。

## 4. 常用命令

```bash
node build.mjs                     # 重建 lib/client.js
node tools/skeleton.mjs            # 重新生成 docs/SKELETON.md
node tools/skeleton.mjs --check    # 文档漂移检查（CI 用）
node tools/probe-fusion.mjs        # 融合层探针
node tools/check-all.mjs           # 全量判据（里程碑才跑）
node tools/sync-trees.mjs --apply  # 工作树 → 实装目录（写操作，先看 dry-run）
```

## 5. 改一个功能的标准流程

1. 在 `docs/SKELETON.md` 找到落点文件与导出名，确认改动属于哪一层（core / macro / defs / vendor）。
2. 若动到 vendor 的浏览器侧代码：改源文件 → `node build.mjs` → 在 `lib/client.js` 里确认新字符串存在。
3. 写/改一支局部探针，先让它红，再让它绿；判据要能指出“哪一行坏了”，不是只报总数。
4. `node tools/skeleton.mjs` 重生成骨架；diff 里出现非预期文件变化，说明改动面超出预期。
5. 里程碑才跑 `check-all`；发版按 `docs/RELEASE.md`，上传由人点头。

## 6. 红线

- 不擅自结束或重启 DSH 进程；需要重启时把改动落盘并告知。
- 不把 API key、token 写进仓库文件、记忆或日志。
- 不批量删除记忆库、快照或 `sessions/`；删除前列清单等人确认。
- 不动 `C:\Windows`、`C:\Program Files` 与系统盘根目录；DSH 数据以 `D:\dsh-home\` 为准。
