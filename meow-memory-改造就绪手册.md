# meow-memory 改造就绪手册

> 目的：把「能读懂」推进到「能动手改，并且改完能自证没改坏」。
> 当前状态：**不改插件**（`node_modules/meow-memory` 一个字节未动），所有实验都在
> `D:\document\DSH Memory Macro-Regulation System\.analysis\build-lab\` 里做。
> 配套文档：《meow-memory-彻底剖析.md》（实现细节）、《meow-memory-原理分析.md》（设计意图）。

---

## 0 现在能做到什么（四条已验证）

| 能力 | 证据 | 复现命令 |
|---|---|---|
| 源码完整还原 | 33 个 `.ts` 从两个 sourcemap 精确还原，`defaults.ts` / `source.ts` 被宿主与客户端同时引用且内容一致 | `node build-src.mjs` |
| 宿主产物逐字节重建 | `lib/index.js` 243,188 B / 5,676 行，sha `adcfc27be432ea95` **完全一致** | `node verify.mjs` |
| 客户端产物逐字节重建 | `lib/client.js` 150,817 B / 3,295 行，**完全一致** | `node verify.mjs` |
| 改动可注入 + 可验证 | 把 `hitTopK` 2→3，bundle 只差 5 行，`Config({}).hitTopK` 从 2 变 3 | `node experiment.mjs` |

`verify.mjs` 当前输出：

```
PASS  host bundle 逐字节一致   243188B vs 243188B  sha adcfc27be432ea95/adcfc27be432ea95
PASS  client bundle 逐字节一致 150817B vs 150817B
PASS  导出符号数一致           125 vs 125
PASS  导出键集合一致
PASS  name / inject 一致       meow-memory ["tools"]
PASS  Config 默认值一致        620B
6/6 passed
```

含义：**源码与产物的对应关系已被证明是确定的**，不是"看起来差不多"。任何改动都能在
重建后与基线做字节级 diff，改动范围一眼可见。

---

## 1 十分钟上手

```powershell
cd 'D:\document\DSH Memory Macro-Regulation System\.analysis\build-lab'

node build-src.mjs     # 从 sourcemap 还原 src/（幂等，可重复跑）
node verify.mjs        # 重建 + 与原始产物逐字节对比 + 加载断言（应 6/6）
node smoke.mjs         # 纯函数行为冒烟（分词/时间/项目名/配置合并）
node experiment.mjs    # 改动注入演示（内存补丁，不改源文件）
```

环境事实（已实测）：

| 项 | 值 |
|---|---|
| Node | v24.17.0（`node:sqlite` 可用，插件依赖它） |
| esbuild | 0.25.12（作者 devDependency 声明 `^0.25.0`；0.28 未验证） |
| `@deepseek-ai/schemastery` | 3.18.1（本地已装，与宿主同版本线） |
| `@deepseek-ai/dsh-llm` | **宿主注入**，profile 的 node_modules 里没有，加载需 stub（`stub/@deepseek-ai/dsh-llm/index.js`，只实现 `createUserMessage` 与 `boundContextSummary` 两个符号） |
| 网络 | npm registry 可达（`registry.npmjs.org`）；`npm.ps1` 被执行策略拦，用 `npm.cmd` |

---

## 2 源码树与产物

### 2.1 目录（还原后）

```
build-lab/
  src/                      33 个文件（sourcemap 还原）
    index.ts        2248 行   插件入口：apply / 配置 / 注入主链 / HTTP / 命令
    db.ts            888      七层表 + windows/dream_log/dream_meta/dream_skip
    bm25.ts          489      分词、BM25、相似度、相对时间权重
    inject.ts        623      首轮/命中/重注入/项目全景文本
    tools.ts         926      7 个工具 + memory_dream / memory_home
    dream.ts         1133     调度、租约、三轮计划、失败矩阵
    reflect.ts       137      反思轮扫描与消息
    dream-signal.ts  141      dream 状态广播与 SSE 帧
    prompt-loader.ts 150      模板读盘、占位替换、语言回退
    home-dir.ts      217      全局目录三预设与热切换
    trust.ts         203      工作区信任门（sha256 marker）
    auth-gate.ts     189      HTTP 鉴权包装
    migrate.ts       147      PROJECT.md → SQLite 遗留迁移
    migrate-v0.ts    379      v0 会话 zstd 帧扫描迁移
    delegate.ts       48      模型路由历史常量（v0.24 起不再 fork）
    defaults.ts       68      出厂默认值（host + client 共用，禁止 import host 依赖）
    source.ts         49      消息生产者标识（host + client 共用）
    client.ts        945      客户端入口（UMD 装配 / 折叠 / 挂载）
    client-fold.ts   461      注入折叠判定（DOM 层）
    client-delegate-notice.ts 374
    client-delegate-vanish.ts 221
    client-dream-events.ts    153   60 秒轮询 diff（不是 SSE）
    client-dream-icon.ts      314   三态月牙
    client-dream-skip.ts      470   跳过面板
    client-conversation-dom.ts 14
    client-i18n-replay.ts      52
    client-menu-dream.ts      143
    settings-page.ts  823      设置页（FIELDS 在 :84）
    i18n/core.ts      368      语言回退链与注册
    i18n/keys.ts      129      96 个 UI 键（UI_KEYS）
    i18n/en.ts        136
    i18n/zh.ts        125
    i18n/pt-br.ts     127
    i18n/index.ts       手写    **不在 sourcemap 里**（纯重导出被 esbuild 消除），5 行补齐
  out/                      构建产物与加载探针
  stub/                     @deepseek-ai/dsh-llm 的最小替身
```

### 2.2 两个入口，两种形态

| | `src/index.ts` | `src/client.ts` |
|---|---|---|
| 产物 | `lib/index.js` | `lib/client.js` |
| 模块格式 | ESM（`import`/`export`） | CJS，外套 `window.__ModuleLoader__.load({ id, factory })` |
| 平台 | `platform: 'node'` | `platform: 'browser'` |
| 外部依赖 | `@deepseek-ai/*`（宿主注入） | `react`（宿主基座提供） |
| 行数 | 5,676 | 3,295 |
| 字节 | 243,188 | 150,817 |

### 2.3 `prompts/` 是**运行时资源，不在 bundle 里**

`lib/prompts/{zh,en,pt-br}/` 共 11 个 `.md` 模板，由 `prompt-loader.ts` 每次读盘、无缓存。
后果：

- 改文案（`system-guide.md`、`tools.md`、各 `*.md`）**不需要重新构建**，改完重启 DSH 即生效。
- 产物与 `prompts/` 必须保持同级：`relativeTime()` 会去 `<产物目录>/prompts/zh/labels.md` 取文案。
  实测在 `build-lab/out/index.js` 里调用 `relativeTime` 会报
  `ENOENT ... out\prompts\zh\labels.md`，把 prompts 复制过去就正常（输出“刚刚”“3 小时前”）。
- `plugin-root` 这个 homeDir 预设是**从产物自身位置反推**的：产物放 `build-lab/out/` 时，
  预设值算成 `...\build-lab\storage`。所以重建产物必须放回 `node_modules/meow-memory/lib/`。

---

## 3 构建链逐字配方

### 3.1 宿主

```js
await esbuild.build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['@deepseek-ai/*'],
  outfile: 'out/verify/index.js',
  sourcemap: 'external',
  sourcesContent: true,
  legalComments: 'none',
})
```

### 3.2 客户端

```js
const HEAD = `window.__ModuleLoader__.load({\n  id: "meow-memory",\n  factory: (require) => {\n    var module = { exports: {} };\n    var exports = module.exports;\n"use strict";\n`
const FOOT = `    return module.exports;\n  }\n});\n`

await esbuild.build({
  entryPoints: ['src/client.ts'],
  bundle: true,
  platform: 'browser',
  format: 'cjs',
  target: 'es2020',
  external: ['react'],
  outfile: 'out/verify/client.body.js',
  sourcemap: 'external',
  sourcesContent: true,
  legalComments: 'none',
})
const js = readFileSync('out/verify/client.body.js', 'utf8').replace(/\n$/, '')
writeFileSync('out/verify/client.js', HEAD + js + '\n' + FOOT + '//# sourceMappingURL=client.js.map\n')
```

包壳里的三行不能省也不能改：

- `var exports = module.exports;` —— 产物内部用的是 `exports.xxx =` 赋值，缺这行所有导出丢失；
- `"use strict";` —— esbuild 的 cjs 输出不自带（实测），必须由包壳提供；
- `factory: (require) => ...` —— 客户端唯一的宿主依赖 `react` 就是这样传进来的（源码里是
  `client.ts:20` `import { createElement, useCallback, ... } from 'react'` 与 `settings-page.ts:22`
  `import * as React from 'react'`，esbuild 转到 cjs 后变成两处 `require("react")`）。

### 3.3 为什么能逐字节一致（三个必要条件）

1. **sourcesContent 完整**：两个 map 都带全文，33 个文件无一缺失；共用文件在两份 map 里内容一致。
2. **esbuild 版本与参数匹配**：`0.25.12` + 上述参数，输出与原产物 sha 相同。改 target 或加
   `minify` 都会立刻产生大量 diff（不是"等价"问题，是字节不同）。
3. **输出文件名一致**：`//# sourceMappingURL=index.js.map` 这一行含文件名，输出名不同就差这 2 字节。
   另外实测 esbuild 0.25 用 `outfile` 写盘时**不会**自动追加该注释，需手工补（`verify.mjs` 里做了）。

> 已知未验证项：esbuild 0.25.12 与原作者的 esbuild 具体小版本可能不同，但当前输出已 bit-identical，
> 说明行为一致。若要换版本，先跑 `verify.mjs`，6/6 通过再用。

---

## 4 改动面地图

| 层 | 载体 | 改动方式 | 要重建吗 | 验证 |
|---|---|---|---|---|
| A 提示词文案 | `lib/prompts/*/*.md` | 直接编辑 md | **不用** | 重启后看注入文本 / `keyedValue` 不抛错 |
| B 宿主逻辑 | `src/*.ts`（除 client 系列） | 改 TS → 重建 `index.js` | 要 | `verify.mjs`（应仍 6/6）+ `node --check` + 定向断言 |
| C 客户端 UI | `src/client*.ts`、`src/settings-page.ts`、`src/i18n/*` | 改 TS → 重建 `client.js` | 要 | `verify.mjs` + 浏览器里看折叠/月牙/设置页 |
| D 数据形状 | `src/db.ts` DDL | 改 DDL + 迁移 | 要 | 只读副本上 `PRAGMA table_info` 对比 |
| E 配置项 | `index.ts` schema + `defaults.ts` + client FIELDS | 三处以上同改 | 要（两侧都重建） | `Config({})` 断言 + 设置页回归 |

决策规则：**只改 md = A 层，零风险**；动 `.ts` 就必须重建对应产物，且必须跑 `verify.mjs`
确认"除了我改的那几行，其他字节没动"。

---

## 5 改动 recipe

### 5.1 改一个默认值（最容易踩坑的一条）

`hitTopK` 在源码里有**三处**独立硬编码，只改一处不会生效：

| 位置 | 作用 | 只改它的后果 |
|---|---|---|
| `src/index.ts:231` `hitTopK: z.number().min(0).max(10).default(2)` | schemastery schema 默认值 → `Config({})` 与设置页展示 | 设置页显示 3，但 `resolveConfig` 兜底仍是 2 |
| `src/index.ts:454` `hitTopK: c.hitTopK ?? 2` | `resolveConfig` 的 undefined 兜底 | 运行时用 3，schema 与设置页仍 2 |
| `src/defaults.ts:26` `hitTopK: 2` | `CONFIG_DEFAULTS`，"恢复默认"按钮与"已覆盖"徽章的基准 | 点"恢复默认"回到 2，与 schema 打架 |

实测：只改 `defaults.ts` → `Config({}).hitTopK` 仍是 2；三处同改 → 变 3，且邻居 `titleMax` 仍 40，
bundle 只差 5 行。

### 5.2 新增一个配置项

落点（缺一处就会出现"设置页能改但不生效"或"改了不持久"）：

1. `src/index.ts:211-287` schema：`z.number()/z.string()/z.boolean()` + `.default()`
2. `src/index.ts:316-392` `validateConfigUserLayer`：加类型校验分支（手写白名单，不校验就等于放行脏数据）
3. `src/defaults.ts:23-50` `CONFIG_DEFAULTS`：出厂默认（设置页"恢复默认"要用）
4. `src/index.ts:445-486` `resolveConfig`：转成 `ResolvedConfig` 字段（带兜底）
5. 若需热更新：`src/index.ts:714` `LIVE_CONFIG_KEYS` 加键（否则改完要重启 DSH）
6. 客户端：`src/settings-page.ts:84` `FIELDS` 加一项（`key` / `sub` / 控件类型）
7. 三语文案：`src/i18n/keys.ts` 加键 + `en.ts` / `zh.ts` / `pt-br.ts` 各补一条（`missingKeys()` 会检查）

`dream.*` 子键还要走 `src/index.ts:718-721` 的 `LIVE_DREAM_KEYS`。

### 5.3 新增一个记忆层（如 `insight`）

`LEVELS` 是单一枚举（`src/db.ts:26`），多数方法循环它，所以改动集中在：

1. `src/db.ts:26` `LEVELS` 加值
2. `src/db.ts:182-200` `SCHEMAS` 加该层 DDL（差异列：`project` 层要 `project NOT NULL` + `subcategory`）
3. `src/db.ts:130` `MemoryRow` 接口 + `src/db.ts:804` `fromRow()` 补字段映射
4. `src/db.ts:495-502` `listSearchable()`：决定新层是否参与关键词检索（现有特例：project 层把
   `status='stale' AND subcategory='todo'` 也算可检索）
5. `src/tools.ts` `memory_remember` 的 level 枚举与说明；`prompts/zh/tools.md` 的 level 文案
6. `src/dream.ts:122` `collectDreamRounds()` 加该层的整理分支（不加就永远不被 dream 处理）
7. `src/inject.ts` 首轮注入是否要带它（现在只带 soul / user / rules / 项目全景）
8. `lib/prompts/*/system-guide.md` 的七层说明

风险：`findById()` 遍历 `LEVELS` 做前缀 LIKE（`src/db.ts:407`），加层会让短前缀碰撞概率上升。

### 5.4 新增一个工具

1. `src/tools.ts:917` `registerMemoryTools()` 里 `register({...})`
2. `lib/prompts/{zh,en,pt-br}/tools.md` 必须补齐 `<tool>.description` / `<tool>.param.<name>` / `<tool>.out.<path>`
   —— **缺键会 throw**（`prompt-loader.ts` 的 `keyedValue`），不是降级
3. 若要过记忆门控：`src/index.ts:1229-1247` 的 `setMemoryToolGate({refuseRead, refuseWrite})`
4. 工具名以 `memory_` 开头会自动影响反思判定（`src/index.ts:1734`：`if (lastToolName !== undefined && lastToolName.startsWith('memory_')) return // 已主动记忆`）

### 5.5 改注入文本 / 排版

- 首轮快照：`src/inject.ts` `buildInjection()`；命中：`buildHitInjection()`；重注入：`buildReinjection()`
- 文本模板都在 `lib/prompts/*/`，占位符是**单花括号** `{key}`（`fillTemplate` 用 `replaceAll`，不支持嵌套/表达式）
- 消息形态不要动：`source.form='snapshot'` + `sections[0]={name:'__meta__', text: JSON}` 是客户端折叠的唯一依据
  （无 meta 时客户端会退化为文本嗅探，能折叠但样式不稳）

### 5.6 新增一个 HTTP 端点

`src/index.ts:1908-2033` 有现成三段式：`webServer` 服务探测（1s×20 重试）→ `authGateLazy(...)`
→ `ctx.effect()` 注册清理。客户端侧的契约是字面量路径（没有共享常量模块），加端点要同时改
`src/client-dream-events.ts` / `client-dream-skip.ts` 里的 URL 与返回结构断言。

### 5.7 改检索算法

只有两个文件参与：`src/bm25.ts`（打分）+ `src/inject.ts`（怎么用分数）。改之前先读
《彻底剖析》第 1 章的三条不变量：

1. 写入侧与检索侧必须走**同一个** `tokenize()`（否则 keyword 原文与 query 分词不一致，永远命中不了）
2. `search()` 的 `k` 与 `memory_search` 的"前 5 无脑 + 后 5 绕开已见"是两层不同逻辑（`src/tools.ts:479-491`）
3. 展示层最后按 `updated_at` **升序**重排（`src/tools.ts:495`），第 1 名常被排到末尾——这是设计，不是 bug

### 5.8 改 dream 调度 / 成本

- 触发条件：`src/dream.ts` `dreamSweepTick`（60 秒门闸 → 峰时抑制 → 挂起检测）与 `windowNeedsDream`
- 成本大头是"把整组记忆正文灌进主会话"（一次约 1 万 tokens，是单次命中的 60 倍）；
  降成本优先改 `collectDreamRounds` 的取数范围，而不是改触发频率
- 每轮只开一个窗口（`dreamSweepOnce`），这是硬约束，改并行会撞租约

### 5.9 改客户端折叠 / 图标

- 折叠判定三重条件在 `src/client-fold.ts`（`kind context/turn-trigger` + `isMeowSource` + 前 40 字符含 marker）
- `start.exact === true` 才隐藏（issue #72）：不能藏 turn 首行，否则用户自己的消息会整行消失
- 客户端**绝不能**在 `inject` 里加服务名（`src/client.ts:854` 只有 `['slots','sessions','remote.settings']`），
  多一项会在缺该服务的宿主上让整个插件停在 waiting for service
- DOM 选择器只能用 `class*=`，`class$=` 对选中态会失配（实测注释在 issue #53/#58）

### 5.10 改数据库结构

`src/db.ts` 的 DDL 是 `CREATE TABLE IF NOT EXISTS`，**没有迁移框架**：老库不会自动加列。
两条路：

1. 加新表 + 运行时 `try/catch` 兜底（最安全）
2. 改老表 → 必须自己写 `ALTER TABLE ... ADD COLUMN` 幂等迁移，并在 `MemoryDb` 构造后执行

任何情况下都先在只读副本上 `PRAGMA table_info(<table>)` 对比，再动真库。

---

## 6 不可破坏的不变量

| # | 不变量 | 为什么 | 破坏了会怎样 | 怎么检测 |
|---|---|---|---|---|
| 1 | 注入消息的 `source.kind='plugin'` + `form='snapshot'` + `sections[0].name='__meta__'` | 客户端折叠与 meta 解析靠它 | 注入不被折叠，聊天区被长文淹没 | `verify.mjs` 的导出面 + 手工看一条 `user/message` 事件 |
| 2 | 首轮快照的 meta 带 `kind:'initial'`、命中带 `ids` | 客户端图标/计数与 `releaseSeen` 去重 | 同一批记忆反复注入 | 连续两轮看 `readInjected` |
| 3 | `prompts/*/tools.md` 的键集完整 | `keyedValue` 缺键直接 throw | 插件启动即挂 | 跑一次 `resolveSlotText('tools')` |
| 4 | 写入与检索共用 `tokenize()` | 分词不一致 = 永久零命中 | 记忆写了搜不到 | `smoke.mjs` 的分词断言 |
| 5 | `config.meta.volatile = true` | 宿主据此不把配置当稳定前缀 | KV 缓存反复失效 | `Config({}).meta` |
| 6 | system guide 文本恒定（不拼时间戳/随机量） | 它是 system prompt 的一段，变了就破 KV 缓存 | 每轮全量重算，费用飙升 | 两次 `getMemoryGuide()` 比对 |
| 7 | 所有注入/检索失败 fail-open | 记忆是旁路，不能挡住主对话 | 插件异常导致整轮对话失败 | 注入链外的 try/catch 包裹 |
| 8 | dream 单租约 + CAS（`claimDream`/`advanceDreamLease`） | 多进程会重复整理同一窗口 | 重复封存、时间戳乱跳 | `dream_meta` 的 `lease` 字段 |
| 9 | 每轮 dream 最多开一个窗口 | 成本控制 + 租约安全 | 一次触发 N 个窗口的 token 爆炸 | `dreamSweepOnce` 的返回 |
| 10 | `status` 三态语义（active/stale/archived） | `listSearchable` 只取 active + project/todo | 归档条目重新参与检索，扫描集失控 | `SELECT status,count(*)` |
| 11 | 客户端 `inject` 只声明 3 项 | 多一项在缺服务的宿主上整插件 pending | 客户端完全不渲染 | `client.ts:854` |
| 12 | 产物与 `prompts/` 同级、产物在 `lib/` 下 | `pluginRootDir()` 由产物位置反推 | `plugin-root` 预设指错、文案读不到 | 加载后打印 `homeDirPresets` |

---

## 7 雷区（本次实测踩到或验证到的）

1. **默认值三处**：`index.ts:231` / `index.ts:454` / `defaults.ts:26`。只改一处，现象是"设置页显示新值但运行用旧值"。
2. **esbuild 0.25 + outfile 不写 sourceMappingURL 注释**：需要手工补，否则与原件差 34 字节，verify 报 FAIL（内容其实一致）。
3. **`i18n/index.ts` 不在 sourcemap 里**：纯重导出被消除；重建时必须手写，否则 client 构建报 `Could not resolve "./i18n/index.js"`。
4. **`@deepseek-ai/dsh-llm` 本地不存在**：由宿主注入。本地加载必须 stub，否则 `ERR_MODULE_NOT_FOUND`。
5. **`prompts/` 必须跟着产物走**：`relativeTime` 直接读 `prompts/<lang>/labels.md`，缺了就 ENOENT。
6. **`plugin-root` 预设依赖产物路径**：在 build-lab 里加载时它算成 `build-lab\storage`——这不是 bug，是位置推导。
7. **`npm.ps1` 被执行策略禁止**：用 `npm.cmd`，或用 node 直接 fetch registry。
8. **PowerShell 的 `-replace` / `Where-Object` 改 JS 源码很危险**：一次误删了 import 整行（多符号同一行），一次把文件截断。改源码用 `edit` 工具，不要用 shell 正则。
9. **`Config({})` 反映 schema 默认值，不反映 `CONFIG_DEFAULTS`**：两者是独立的两份，判断"默认值改没改对"要分别验。

---

## 8 验收、部署、回滚

### 8.1 改完的自检顺序

```
1) node verify.mjs      → 必须 6/6（若 FAIL，看是不是只差 sourceMappingURL 或默认值同步）
2) node smoke.mjs       → 分词 / 时间 / 项目名 / 浅合并 断言全绿
3) node experiment.mjs  → 可选：演示改动注入仍可用
4) 定向断言：import 产物，直接调你改的那个函数，打印前后对比
```

### 8.2 部署（等主人点头再做）

1. 备份：把 `D:\dsh-home\profiles\desktop\node_modules\meow-memory\lib\` 整个复制到
   `D:\备份\<YYYYMMDD-HHMMSS>-meow-memory-lib\`
2. 覆盖：`lib/index.js`（+ `.map`）、`lib/client.js`（+ `.map`）；改过文案则同步 `lib/prompts/`
3. 核对：文件大小、`prompts/` 是否同级、`package.json` 未动
4. **重启 DSH 由主人执行**——不代劳、不 kill 进程
5. 起来后看：`perf.log` / `apply-error.log` 无新错误、聊天区注入横条正常折叠、设置页能开

### 8.3 回滚

```
1) 关掉 DSH（主人操作）
2) 用备份覆盖回 lib/
3) 起 DSH，确认版本行为回到改动前
```

DB 不受产物影响：schema 没改就不用回滚数据；改过 schema 则先用备份的 `memory.db` 覆盖回去再排查。

---

## 9 与本机环境的耦合清单

| 耦合点 | 事实 | 改动的注意 |
|---|---|---|
| DSH_HOME | `D:\dsh-home\`（C 盘 `.dsh` 只剩 12 MB 残留） | 一切路径以 D 盘为准 |
| 插件位置 | `D:\dsh-home\profiles\desktop\node_modules\meow-memory` | 直接改这里就等于改生产；先备份 |
| 记忆数据 | 12 个工作区各自 `<ws>\.dsh-meow\memory.db`；全局目录 `D:\dsh-home\storages\meow-memory` | 改 schema 前先只读副本验证 |
| 宿主 API | settings / events / systemPrompt / webServer / commands 五处能力探测，兼容 0.1.2–0.2.x | 改这些调用必须保留"能力不存在"的分支 |
| Node | 24.17.0（`node:sqlite`） | 不能降级到 <22.5 |
| esbuild | 0.25.12 已验证 | 换版本先跑 verify |

---

## 附：一句话

**现在这份代码是「可编译、可复现、可断言、可回滚」的**——改任何一行，`verify.mjs` 都能告诉你
"除了你改的地方，其余 24 万字节没动"。
