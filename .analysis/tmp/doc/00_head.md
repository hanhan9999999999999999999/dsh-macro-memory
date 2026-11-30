# 4 · prompt 文案层：11 个模板、占位符与加载器

> 本章是只读深挖的产物。§4.2 的全部模板正文逐字来自实盘
> `D:\dsh-home\profiles\desktop\node_modules\meow-memory\lib\prompts\zh\<slot>.md`，
> 由 `.analysis\tmp\doc\build-doc.ps1` 在成文时读入文件、原样套进围栏，未做任何改写、
> 省略或格式重排；代码引用与行号来自同版本源码副本 `.analysis\meow-memory-src\`
> （与 `lib\index.js` 同一份 bundle 的源）。全过程只读，未修改安装目录下任何文件。

## 4.0 材料与方法

meow-memory 把「给模型看的文案」全部外置成 11 个 Markdown 文件，分三个语言包目录（`zh` / `en` / `pt-br`）。运行时由 `prompt-loader.ts`（149 行）读盘、解析、填占位符，拼接成 system prompt 段落、工具描述、注入块框架词、dream 任务书、一次性提示。

| # | 槽位 | 形态 | zh 字符 | 字节 | 行 | 文件内占位符 | SLOT_PARAMS 登记 |
|---|------|------|--------:|-----:|---:|--------------|------------------|
| 1 | `system-guide.md` | 整段 | 3396 | 7456 | 118 | 无 | — |
| 2 | `reflect.md` | 整段 | 998 | 2504 | 30 | `{projectList}` | ✅ |
| 3 | `dream-header.md` | 整段 | 252 | 648 | 9 | `{timestamp}` `{idx}` `{total}` `{roundKind}` | ✅ |
| 4 | `dream-atomic.md` | 整段 | 1948 | 4668 | 30 | `{list}` `{groupMarker}` | ❌ 未登记 |
| 5 | `dream-topic.md` | 整段 | 1170 | 2908 | 22 | `{list}` `{groupMarker}` | 部分（仅 `list`） |
| 6 | `dream-project-summary.md` | 整段 | 1003 | 2385 | 18 | `{projects}` `{groupMarker}` | 部分（仅 `projects`） |
| 7 | `welcome-guide.md` | 整段 | 613 | 1385 | 12 | `{homePath}` | ✅ |
| 8 | `first-create-notice.md` | 整段 | 292 | 655 | 8 | `{dbPath}` | ❌ 未登记 |
| 9 | `external-memory-notice.md` | 整段 | 366 | 853 | 8 | 无 | — |
| 10 | `labels.md` | 键值 | 2228 | 3557 | 52 | 值内 `{label}` `{list}` `{name}` `{n}` `{global}` `{received}` | — |
| 11 | `tools.md` | 键值 | 5402 | 9762 | 74 | 无 | — |
| | **合计** | | **17668** | **36781** | **381** | | |

**口径**（可复现，见 §4.7 脚本）：字节 = 文件大小；字符 = `ReadAllText` 后先做`replace(/\s+$/,'')`（与加载器一致）再取 `.Length`，即 Unicode code point 数；行 = 同一次处理后按 LF 切分的段数。**编辑器里看到的行号可能比这张表多 1**，因为文件末尾空行被加载器剥掉了（例如 `dream-project-summary.md` 在编辑器里是 19 行、这里记 18 行）。

对照（同一次审计，同口径）：`en` 39738 B / 39251 字符 / 378 行；`pt-br` 44422 B / 42852 字符 / 378 行。三语合计 120941 字节。

统计与校验脚本：`.analysis\tmp\prompts-audit.cjs`（输出 `.analysis\tmp\prompts-audit.txt`）、本章拼装脚本 `.analysis\tmp\doc\build-doc.ps1`。

三节之间的分工：§4.1 讲加载器怎么把这些文件变成字符串；§4.2 是 11 份 zh 原文；§4.3 逐个占位符追到调用点；§4.4 横向比三语；§4.5 解读文案为什么这么写；§4.6 列模板与代码对不上的地方。
