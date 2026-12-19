# 开发

本文写清楚两件事：本地怎么把项目跑起来，以及改一处代码时哪些东西必须跟着动。

先给结论：

- 运行时只依赖 Node.js ≥ 24 和仓库自带的 `vendor/`，不需要先装 DSH。
- 开发的主战场是 `lib/` 与 `tools/`；`vendor/` 是随包引擎，改动要按第三方代码对待。
- 当前 Git 工作树与装机树不一致时，`doctor` 会报漂移；`sync-trees` 还会检查第三棵。任何一棵落后，都先确认方向再同步。
- 提交前至少跑相关探针；发版前跑全量 `check-all`。

## 1. 环境

### 1.1 必需

| 项 | 要求 | 说明 |
| --- | --- | --- |
| Node.js | ≥ 24 | 依赖内置 `node:sqlite`；Node 22 没有稳定 API |
| 操作系统 | Windows / macOS / Linux | Windows 是主要开发环境，mac 有单独适配 |
| Git | 任意近两年版本 | 仓库含大文件与 tag，浅克隆会影响 `check-release` |

检查：

```bash
node --version
git --version
```

`node --version` 必须是 `v24.x` 或更高。低于 24 时，`node:sqlite` 的导入会直接失败，表现不是“功能少一点”，而是启动即挂。

### 1.2 可选

- `pnpm`：只在需要重建客户端 bundle 或跑打包脚本时用到；日常探针不需要。
- GitHub CLI（`gh`）：只在发版与 Release 操作时需要。
- Homebrew（macOS）：只在验证 formula 时需要。

### 1.3 环境变量

| 变量 | 作用 | 默认 |
| --- | --- | --- |
| `DSH_HOME` | DSH 数据根目录 | Windows `D:\dsh-home`；mac/Linux `~/.dsh` |
| `MACRO_MEMORY_HOME` | 覆盖本插件的数据目录 | 平台数据目录 |
| `MACRO_MEMORY_WORKSPACE` | CLI 的工作区 | 当前目录 |
| `DSH_MACRO_DOC` | 阅读树路径（同步脚本用） | Windows `D:\document\DSH Memory Macro-Regulation System` |
| `MACRO_SECRET_SCAN` | 设为 `off` 关闭入库敏感信息扫描 | 开启 |

不要把 `DSH_HOME` 指向真实用户目录做测试。探针一律使用临时目录；需要模拟 DSH 时用 `tools/_home-pointer.mjs` 写指针，不要改真实配置。

## 2. 第一次跑起来

```bash
git clone <repo> dsh-macro-memory
cd dsh-macro-memory
node --version
node verify.mjs
node tools/probe-core.mjs
```

三条命令分别验证：

- `verify.mjs`：插件入口形状、10 个工具、L0 注入、客户端 bundle 的三个模块 id。
- `probe-core.mjs`：内核能在没有 DSH 的临时目录里完成“写入 → 检索 → 读回”，并检查信任门、版本门、MCP、CLI、平台路径。
- 如果这两条都过，说明运行时地基是好的；后面失败大概率是某支专项探针或环境路径问题。

不需要 `npm install`。仓库运行时不依赖 `node_modules`；`vendor/` 已自带两个引擎。只有构建客户端或打双包时才需要额外工具。

## 3. 目录与改动位置

```text
lib/index.js          插件入口；改配置字段、装配顺序、注入时先看这里
lib/core/             与宿主无关的内核；改路径、信任、版本、共享、CLI 时看这里
lib/macro/            融合层；改工具、排序、注入、脱敏、面板时看这里
lib/macro/defs/       10 个工具的参数与说明；加工具从这里开始
lib/mcp/              MCP 协议实现；改协议版本或工具暴露时看这里
lib/ui/               本地界面；改面板时看这里
lib/rerank/           重排；改模型、权重、池大小时看这里
lib/dense/            稠密模型下载与缓存；改供应逻辑时看这里
bin/macro-memory.mjs  CLI 全入口；加子命令从这里开始
build.mjs             生成 lib/client.js（浏览器侧组合层）
verify.mjs            入口与客户端形状自检
tools/                探针与发布脚本；不进入运行时
vendor/               随包引擎；按第三方代码对待
docs/                 文档
```

一个判断原则：**产品行为不能只存在于 `tools/`**。如果某个能力是用户可见的，它必须落在 `lib/`；`tools/` 只负责验证它。

## 4. 三棵树

先确认哪棵是当前 Git 工作树：

```bash
git rev-parse --show-toplevel
git log -1 --oneline
git status --short
```

本机常见布局（路径只是示例，换机器会变）：

| 树 | 典型路径 | 职责 |
| --- | --- | --- |
| Git 工作树 / 源树 | 当前仓库（本机 `D:\document\DSH Memory Macro-Regulation System`） | 改代码、跑探针、提交、打 tag |
| 阅读树（可选） | `DSH_MACRO_DOC` 指向的副本；也可以就是当前仓库 | 人读、搜索、写文档，不承担运行时 |
| 装机树 | `%DSH_HOME%\profiles\desktop\node_modules\dsh-macro-memory` | DSH 启动时真正加载的那份 |

`D:\dsh-home\vendor\dsh-macro-memory` 是旧布局里常见的源树位置，但本机这份停在旧版本；不要把“路径像源树”当成“它就是最新源树”。判断只看 `git log -1` 和 `package.json` 版本，落后的一棵不许反向覆盖当前仓库。

### 4.1 为什么要三棵

- 源树是 Git 仓库，负责历史与发布。
- 阅读树是可选的第二份工作副本；如果它和源树是同一目录，就不存在阅读树同步。
- 装机树是 DSH 的 `node_modules` 解析结果；DSH 启动时只看这一棵。

只改一棵的后果很具体：

- 只改源树：DSH 仍跑旧代码，表现为“我明明改了但没生效”。
- 只改装机树：下次安装/同步被覆盖，且 `doctor` 会报两处不一致。
- 只改阅读树：如果阅读树不是当前 Git 工作树，探针与提交都不包含这次改动，等于没改。

### 4.2 同步命令

```bash
# 只体检，不写盘（默认）
node tools/sync-trees.mjs

# 真同步：只增改，从不删除
node tools/sync-trees.mjs --apply

# 只同步某一棵
node tools/sync-trees.mjs --apply --target=doc
node tools/sync-trees.mjs --apply --target=vendor
node tools/sync-trees.mjs --apply --target=inst
```

`--target=vendor` 会写 `%DSH_HOME%\vendor\dsh-macro-memory`；如果那棵树是旧的、你不想动它，就不要加这个 target。`--target=inst` 只更新装机树。

规则：

- 同步器**只增改，不删除**。不要用 `/MIR`、`/PURGE`、`rm -rf` 代替它。
- 同步器跳过 `node_modules`、`.git`、`.dsh-meow`、`.analysis`、`sessions`、`attachments`、`logs`，以及所有 `.db`/`.db-wal`/`.db-shm`/`.sqlite` 文件。
- 这条规则来自一次真实事故：同步把 fixture 空库覆盖到活库上，6,000 多条记忆只剩能从会话转写的部分。**代码同步器不允许碰运行时数据，一个字节都不碰。**

### 4.3 同步后的顺序

```bash
node tools/sync-trees.mjs --apply
node tools/make-vendor-manifest.mjs   # 只有改了 vendor 才需要
node tools/check-all.mjs --only=doctor
```

`sync-trees` 不会自动跑 manifest 或 doctor，因为这两步会改文件、会判红；留给人按顺序决定。

## 5. 配置与默认值

### 5.1 两套配置不要混

- **宿主配置**：DSH 的插件配置，字段由 `Config` schema 定义。
- **插件配置**：`<dataDir>/config.json`，由 `lib/core/config.js` 管理。

宿主配置解析顺序：

```text
meow 旧段 → 根键覆盖
nebula 原样
macro 默认 → 旧 macro 段 → 根键覆盖
```

插件配置默认值：

```json
{
  "version": 1,
  "projectDir": ".dsh-meow",
  "homeDir": "",
  "agent": { "id": "", "label": "" },
  "engines": { "meow": { "bandExpose": true, "emptyGuard": false }, "nebula": {} },
  "macro": {},
  "bandExpose": true,
  "emptyGuard": false
}
```

约束：

- 坏 JSON 直接报错，不覆盖原文件。
- 写入用临时文件再 `rename`，避免半截文件。
- 未知键保留；不要“读进来再写回去”时把别人的键洗掉。

### 5.2 加一个配置项

1. 在 `lib/index.js` 的 `MACRO_DEFAULTS` 加默认值。
2. 在 `Config` schema 加字段（有类型、有默认）。
3. 在 `resolveConfig` 的 macro 段接入；如果它属于 meow/nebula，接到对应段。
4. 在 `docs/OPERATIONS.md` 或 `docs/ARCHITECTURE.md` 写清楚作用与默认。
5. 补一支探针，证明：
   - 默认值不变；
   - 显式设置生效；
   - 关掉/非法值时行为可预测。

## 6. 加一个工具

以新增 `memory_xxx` 为例：

1. 在 `lib/macro/defs/xxx.js` 写 `createXxx({ bridge, config })`，返回 `{ name, description, parameters, execute }`。
2. 在 `lib/macro/tools.js` import 并按固定顺序 push。
3. 如果它有必填参数，确认 `withRequiredArgs` 能覆盖；`memory_link` 是唯一跳过前置校验的工具，因为它要自己给出更具体的缺参说明。
4. 如果它是内容出口，把它加进 `lib/macro/bridge.js` 的 `CONTENT_TOOLS`，否则脱敏会漏。
5. 如果它需要可见性过滤，套 `withVisibility`。
6. 更新 `tools/coverage-audit.mjs` 与 `tools/param-audit.mjs` 的映射。
7. 补探针：正常路径、缺参、无权限、空结果、开关关闭。
8. 更新 `docs/ARCHITECTURE.md` 的工具面与 `README.md` 的工具表。

不要做的事：

- 不要在 `defs/` 里直接读 SQLite；走 bridge。
- 不要绕过 `withRequiredArgs` 自己抛一个没有“实收了哪些键”的错。
- 不要把工具名加到旧名别名里充数；别名只用于兼容。

## 7. 改检索/排序

检索是最容易“看起来变好、实际过拟合”的地方。改动必须带四样东西：

1. **开关**：默认关闭，打开才生效。
2. **阴性对照**：构造一批“不该召回”的问句，证明没有变差。
3. **读数**：hit@1、hit@3、MRR，或至少一组可复现的排序快照。
4. **回滚**：关掉开关能回到旧行为，逐字节一致。

改动位置：

- 词面/分层/衰减：`vendor/meow-memory` 的召回层；这是第三方代码，改动要慎重。
- 融合：`lib/macro/fusion.js`。
- 重排：`lib/rerank/`。
- 邻域：`lib/macro/neighbor.js`。

跑相关探针：

```bash
node tools/probe-recall.mjs
node tools/probe-gold.mjs
node tools/probe-mq.mjs
node tools/probe-rrf.mjs
node tools/probe-rerank.mjs
node tools/probe-negation.mjs
node tools/probe-determinism.mjs
```

`probe-determinism` 必须过：同一问句、同一库、打乱插入顺序，结果逐位相同。排序不稳定比排序不准更难查。

## 8. 改注入

注入分两块：

- L0：`lib/macro/prompt.js` 的 `GUIDE_TEXT`；上限 `GUIDE_MAX_CHARS = 1400`。
- 每轮邻域：`lib/macro/neighbor.js`；默认开，4 条 / 420 字符 / 强度 0.35。

改 L0 的纪律：

- 只写“什么时候用/不用”，不写大段示例。
- 字符数必须 ≤ 1,400；`probe-words` 与 `probe-inject` 会核对。
- 改了工具名或参数，必须同步 L0，否则模型会按旧名调用。

改邻域注入的纪律：

- 变化内容不得进 system prompt 前缀。
- 没有邻居就一个字都不注入。
- 注入块必须自报“自动带来的”，并给全文读法。
- 剩余预算不足 140 字符时整块不带。
- 同一错边连标 3 轮暂停，不能每轮重复收噪音。

跑：

```bash
node tools/probe-neighbor.mjs
node tools/probe-inject.mjs
node tools/probe-injectlog.mjs
node tools/probe-budget.mjs
node tools/probe-floor.mjs
```

## 9. 客户端 bundle

`lib/client.js` 不是手写的，是 `build.mjs` 拼出来的：

```bash
node build.mjs
```

它做三件事：

1. 取 `vendor/meow-memory/lib/client.js` 全文，把模块 id 改成 `dsh-macro-memory-meow`。
2. 取 `vendor/dsh-memory-nebula/lib/client.js` 全文，把模块 id 改成 `dsh-macro-memory-nebula`。
3. 追加组合层，注册 `dsh-macro-memory`，把两个 UI 子插件挂上。

约束：

- 只改顶层 `load` 的 id，不改 bundle 内部 `slots.register` 的 id。
- 每个替换都校验出现次数；少一处/多一处都直接报错，不静默放行。
- 改完跑 `node verify.mjs` 与 `node tools/check-client-bundle.mjs`。

## 10. 编码与文件写入

这个仓库对中文文件的编码很敏感。

规则：

- 只用编辑器或 node 脚本写文件。
- 不用 PowerShell 的 `Get-Content | Set-Content`、here-string、`Out-File` 写源码或文档。
- 不用带 BOM 的 UTF-8 写 JSON 配置；DSH 的配置解析对 BOM 不容忍。
- 读写 JSON 时保留原有键；不要 `JSON.parse` 后直接覆盖整个对象。

检查一个文件有没有 BOM：

```bash
node -e "const b=require('fs').readFileSync('path','utf8');console.log(b.charCodeAt(0)===0xFEFF?'BOM':'OK')"
```

## 11. 提交前

最小检查：

```bash
node verify.mjs
node tools/probe-core.mjs
node tools/check-all.mjs --only=<你改到的探针>
```

改动跨层时：

```bash
node tools/check-all.mjs
```

全量大约 5 分钟（0.50.0 基线 299.4 秒，121 支 / 6,164 条）。不要因为“只改了一行”就跳过相关探针；这个项目的历史缺陷大多不是逻辑写错，而是“改了一处，另一处没跟上”。

提交信息：

```text
<type>: <一句话说明> (<版本或范围>)
```

`type` 用 `feat`、`fix`、`docs`、`test`、`chore`、`refactor`。不要在提交信息里写“各种修复”。

## 12. 常见开发故障

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `node:sqlite` 导入失败 | Node < 24 | 升级 Node |
| 探针报 EPERM（Windows） | 用管道收子进程输出 | 改用临时文件 + fd，参考 `tools/check-all.mjs` |
| 改了代码但 DSH 没变 | 只改了源树/阅读树 | `sync-trees --apply --target=inst`，重启 DSH |
| `doctor` 报两处不一致 | 当前仓库与装机树版本不同 | 先同步装机树，再跑 `doctor` |
| 中文变乱码 | 用了 PowerShell 写文件 | 用编辑器/node 重写该文件，检查 BOM |
| 探针通过但线上仍错 | 只测了 happy path | 补阴性对照与失败路径 |
| `check-release` 报 npm 版本缺失 | 发布后 CDN 还没刷新 | 等 3–5 分钟再查，不要重复 publish |

## 13. 不要做的事

- 不擅自关闭、重启或结束 DSH 进程。
- 不打断其他会话：不删 `sessions/`、不清锁、不往别人正在用的目录写。
- 不做批量删除；需要删时先列清单、问人、再动手。
- 不把真实记忆库复制进仓库或测试目录。
- 不在默认路径上留调试开关。
- 不为了“让测试过”改断言数；断言数下降就是红。
- 不把历史文档改成“看起来像现状”；要加状态提示，而不是重写历史。
