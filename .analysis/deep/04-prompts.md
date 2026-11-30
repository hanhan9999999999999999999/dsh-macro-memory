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
## 4.1 加载器机制（prompt-loader.ts 全解）

### 4.1.1 数据流全景

```
config.promptLang ──setPromptLang()──┐                    （进程级常量，index.ts:1195 / :849）
                                     ▼
getPromptLang() ──► readSlotFile(slot, lang)
                        │  ① <activeHomeDir>/prompts/<lang>/<slot>.md   （用户覆盖层，可选）
                        │  ② <lib>/prompts/<lang>/<slot>.md             （内置语言包，lang≠zh 时查）
                        │  ③ <lib>/prompts/zh/<slot>.md                 （内置 zh 最终兜底；缺则 throw）
                        ▼
              ┌─────────┴──────────┐
     resolveSlotText()          resolveKeyedText()
   （整段：SLOT_PARAMS 校验       （键值：parseKeyValueText → Map）
     → fillTemplate → string）              │
                        │                  ▼
                   return text      keyedValue() 缺键 throw
```

`PROMPTS_DIR` 在 `prompt-loader.ts:28` 算一次：`join(dirname(fileURLToPath(import.meta.url)), 'prompts')`。因为模块被 esbuild 内联进`lib/index.js`，`import.meta.url` 指向 `lib/index.js`，于是 `PROMPTS_DIR` 恒等于`<包>/lib/prompts`（源码注释在 `prompt-loader.ts:18-20` 讲了这个 bundle 事实）。**推论**：模板文件的部署完整性由构建期拷贝保证（`build.mjs` 从 `src/prompts` 拷到`lib/prompts`），运行期只做 `existsSync` 判断，没有校验和、没有版本戳。

### 4.1.2 槽位表与校验表

`SLOTS`（`prompt-loader.ts:57-69`）是搬运契约，11 项、有序：

1. `system-guide` 2. `reflect` 3. `dream-header` 4. `dream-atomic` 5. `dream-topic`
6. `dream-project-summary` 7. `welcome-guide` 8. `first-create-notice`
9. `external-memory-notice` 10. `labels` 11. `tools`

`SlotName`（`prompt-loader.ts:71`）直接由这个元组推导，所以类型层面无法传错槽位名；运行层不做二次校验（多传一个 `as SlotName` 的字符串只会在读盘时 throw）。

`SLOT_PARAMS`（`prompt-loader.ts:74-80`）是「整段槽位的必需占位符」白名单，`Partial<Record<SlotName, readonly string[]>>`，只登记 5 项：

| 槽位 | 必需占位符 | 备注 |
|------|------------|------|
| `reflect` | `projectList` | 唯一一次登记即可拦住空传 |
| `dream-header` | `timestamp` `idx` `total` `roundKind` | 4 个全查 |
| `dream-topic` | `list` | `groupMarker` 漏登记 |
| `dream-project-summary` | `projects` | `groupMarker` 漏登记 |
| `welcome-guide` | `homePath` | |

**其余 6 个槽位没有登记**：`system-guide`、`external-memory-notice`（本来无占位符，无妨），以及 `dream-atomic`、`first-create-notice`（**有占位符却没登记**，见 §4.6 D4）。校验逻辑只有一处，`prompt-loader.ts:131-137`：

```ts
export function resolveSlotText(slot: SlotName, params: Readonly<Record<string, string>> = {}, lang: string = getPromptLang()): string {
  const required = SLOT_PARAMS[slot] ?? []
  for (const p of required) {
    if (!(p in params)) throw new Error(`[meow-memory] 槽位 ${slot} 缺少必需占位符 {${p}}`)
  }
  return fillTemplate(readSlotFile(slot, lang), params)
}
```

判别式是 `p in params`——**只看键在不在，不看值是否为空串**。所以传`{ projects: '' }` 能过校验，渲染出来是 `项目清单：（空）` 这种半截句子。

### 4.1.3 查找顺序与回退链

`readSlotFile`（`prompt-loader.ts:86-99`）实现逐槽位三级查找：

```ts
const override = join(overrideDir(), lang, `${slot}.md`)
if (existsSync(override)) return read(override)
if (lang !== DEFAULT_LANG) {
  const primary = join(PROMPTS_DIR, lang, `${slot}.md`)
  if (existsSync(primary)) return read(primary)
}
return read(join(PROMPTS_DIR, DEFAULT_LANG, `${slot}.md`))
```

三级语义：

| 级 | 路径 | 何时生效 | 缺失时 |
|----|------|----------|--------|
| ① 覆盖层 | `<activeHomeDir>/prompts/<lang>/<slot>.md` | 只要存在就用，逐槽位可选 | 落到 ② |
| ② 内置 `<lang>` | `<lib>/prompts/<lang>/<slot>.md` | 仅当 `lang !== 'zh'` | 落到 ③ |
| ③ 内置 zh | `<lib>/prompts/zh/<slot>.md` | 永远兜底 | `readFileSync` 直接 throw（ENOENT） |

两个容易被忽略的点：

- **`lang === 'zh'` 时第 ② 级被跳过**（`if (lang !== DEFAULT_LANG)`）。zh 是兜底层本身，
  再查一次 `prompts/zh` 属于重复。副作用是：zh 场景下永远只有「覆盖层 → 内置 zh」两级。
- **覆盖层只查当前 `lang` 目录**。当 `promptLang='en'` 而用户只改过
  `prompts/zh/system-guide.md` 时，第 ③ 级读的是**内置 zh**，那份覆盖文件不参与回退。
  换句话说：覆盖层不是「按语言逐槽位叠加」，而是「当前语言优先，回退一律回内置 zh」。
  用户想改兜底文案，必须把 `promptLang` 也设成 zh，或把覆盖文件复制到
  `prompts/en/` 下（此时它变成 en 语言的覆盖，而不是 zh 兜底的覆盖）。

### 4.1.4 读盘后的两个后处理

```ts
readFileSync(p, 'utf8')
  .replace(/\s+$/, '')      // 末尾空白剥离
  .replace(/\\_/g, '_')     // markdown 转义反转义
```

第一处 `/\s+$/` 没有 `m` 标志，`\s` 又包含换行，所以剥的是**文件末尾所有空白字符**（包括若干个连续空行）。源码注释（`prompt-loader.ts:85`）说明这是为了与「外置前的代码常量末尾无换行」逐字节等价——即文案从 TS 常量搬进 .md 之后行为不能变。

第二处把 `\_` 还原成 `_`。起因是 Markdown 渲染器会把 `memory_project` 里的下划线当强调标记吃掉，作者在 .md 里写成 `memory\_project` 保护显示，加载器再反解回裸工具名（注释在 `prompt-loader.ts:90-91`）。本章 §4.2 里 `dream-project-summary.md` 的`memory\_project` 就是这一处，模型最终看到的是 `memory_project`。

这条反转义是**全局贪心**的：`String.prototype.replace` 从左到右扫描，`\\_`（反斜杠+反斜杠+下划线三个字符）里第一个反斜杠不被匹配，第二个与下划线组成 `\_` 被替换，结果剩 `\` + `_`。所以想在文案里输出字面 `\_`，写 `\\_` 即可；而只写 `\_` 一定被吃掉。覆盖层同样受这条规则约束，没有开关。

### 4.1.5 fillTemplate：函数式替换与单花括号语法

```ts
export function fillTemplate(text: string, params: Readonly<Record<string, string>> = {}): string {
  let out = text
  for (const [k, v] of Object.entries(params)) out = out.replaceAll(`{${k}}`, () => v)
  return out
}
```

**（一）为什么必须传函数。** `String.prototype.replaceAll` 的第二个参数若是字符串，其中的 `$&`、`` $` ``、`$'`、`$1`、`$$` 会被当成替换模式解释：`$&` 展开成「匹配到的子串」即 `{key}` 字面本身，`` $` `` 展开成匹配点之前的全文，`$'` 展开成之后的全文。用箭头函数 `() => v` 则把返回值**原样插入**，不做模式解释。源码注释写得很直接（`prompt-loader.ts:101`）：「替换串含 $&/$1 等序列时不被特殊解释（记忆正文可能带 $）」。

这不是理论洁癖。三个实际传参都在输入不可控的路径上：

| 调用点 | 参数值来源 | 含 `$` 的现实可能 |
|--------|------------|-------------------|
| `tools.ts:257` `L('remember.error.keywordsEmpty', { received: describeArg(parsed.keywords) })` | 模型传进来的任意值，`describeArg` 直接 `String(value).slice(0,40)` | 高——模型随手写 `$&`、正则片段、钱数 |
| `index.ts:1572` `{ dbPath: join(ws, projectDir, 'memory.db') }` | 工作区绝对路径 | 中——用户名/目录名含 `$` |
| `dream.ts:201` `{ projects: (round.projects ?? []).join('、') }` | 数据库里的 project 字段 | 中——用户自定项目名 |

若用字符串替换，`received` 里一个 `$&` 会把「用户传的原值」变成「`{received}` 这七个字符」，`$'` 更糟——把整个模板尾部拼进来，报错文案直接爆炸。函数式替换把这类字符问题一次性关掉，代价是不能用「捕获组」做条件替换（本项目也不需要）。

**（二）单花括号是唯一语法。** 占位符形态固定为 `{name}`，`name` 与 `params` 的键做字面（非正则）匹配。由此推出三条可验证行为：

1. **未知占位符原样保留**。`fillTemplate` 只遍历 `params` 的键，模板里出现而 params 里
   没有的 `{foo}` 不会被替换，也不会报错（`replaceAll` 更不会）。§4.6 D4 的
   `{list}`/`{dbPath}` 就是因为没登记校验而能一路静默过去。
2. **没有转义语法**。`{{key}}` 不会被当成「字面花括号 + key」；因为 `{{key}}` 含子串
   `{key}`，替换结果是 `{` + 值 + `}`。想输出字面 `{`，只能靠「不构成完整键名」绕开
   （例如模板里写 `{"level":"soul,user"}` 这类 JSON 示例是安全的，前提是没有名为
   `"level":"soul,user"` 的参数）。
3. **替换是串行累加的，存在二级展开**。循环对 `out` 反复赋值，所以键 A 的值里若含
   `{B}` 且 B 在 A **之后**处理，B 会被展开；B 先处理则不会。`Object.entries` 的顺序
   就是对象字面量的书写顺序，也就是说**结果依赖传参键序**——这是一条隐含约束：
   模板值与参数值里都不得出现别的键的占位符形态。本项目所有调用点都满足
   （labels 里的 `{label}`/`{list}`/`{name}`/`{n}` 都在同一层一次填完，不会嵌套）。

**（三）空值表现。** `params` 默认 `{}`，`Object.entries({})` 为空 → 原样返回。传 `{k: ''}` 则把 `{k}` 替换成空串（不是保留字面），句子会出现「：（空）」「 之间」这类断口。校验层（§4.1.2）只看键存在，不看值非空，所以空值一路通行。

### 4.1.6 键值解析：parseKeyValueText 的六条规则

```ts
for (const raw of text.split('\n')) {
  const line = raw.replace(/\s+$/, '')
  if (line.startsWith('- ')) {
    const sep = line.indexOf(': ')
    if (sep > 2) {
      cur = line.slice(2, sep)
      map.set(cur, line.slice(sep + 2))
      continue
    }
  }
  if (cur !== null && line.startsWith('  ') && line.trim().length > 0) {
    map.set(cur, `${map.get(cur)}\n${line.trimStart()}`)
  }
}
```

（`prompt-loader.ts:109-127`）逐条：

1. **按 `\n` 切行，不做 `\r\n` 归一**。文件是 LF 存的；若某人在 Windows 上用记事本
   存成 CRLF，行尾 `\r` 会被下一条规则剥掉（`\s` 含 `\r`），所以侥幸不炸。但**行首**
   不剥——注释里「行首原样」就是这个意思。
2. **行尾空白剥离，行首保留**。所以 `- key: value   ` 的值不带尾空格；而续行判断依赖
   行首两空格，不能先 trim。
3. **只认 `- ` 开头**。`# 注释`、`### 工具名`、空行、普通段落一律不匹配 → 被忽略。
   `tools.md` 顶部两行 `#` 注释和每块前的 `### 工具名` 就是靠这条天然跳过的
   （`prompt-loader.ts:16` 的注释：「`###` 标题分块（解析时忽略，仅供阅读）」）。
4. **分隔符是第一个 `: `（冒号+空格）**，`sep = line.indexOf(': ')`。因此值里可以自由
   出现 `:`（如 `https://`、`k: v`），只要不是「冒号紧跟空格」在键之前。
   `sep > 2` 这个下界只排除「空键」（`- : v` → sep=2），键长 1 个字符合法。
   反例：写 `- key:value`（冒号后无空格）→ 不是 `- ` 行也不是续行 → 整行被静默丢弃。
5. **续行 = 行首两空格 + trim 后非空**，与上一值以 `\n` 连接，且 `trimStart()` 把
   **全部**前导空格剥掉。含义：文案里想用缩进表达层级（列表套列表）是做不到的，
   四空格、六空格都塌成顶格。`tools.md` 的续行用得极多，所以解析出来的值里没有缩进
   结构，只有换行。
6. **空行不重置 `cur`**。`cur` 只在遇到下一条合法 `- key: v` 时更新。副作用：
   若某个 `### 块标题` 之后紧跟一个两空格缩进行（而不是 `- ` 行），这行会被粘到
   **上一条键**的末尾。当前 11 份文案没有踩到，但覆盖层作者极易踩。

结果放进 `Map`，保留文件顺序（`Map` 的插入序）。注释明确「保持文件顺序」（`prompt-loader.ts:108`），`memory_project` 的分组输出依赖这个顺序。

### 4.1.7 keyedValue：缺键即 throw，键名三种形态

```ts
export function keyedValue(slot: 'labels' | 'tools', key: string, lang: string = getPromptLang()): string {
  const v = resolveKeyedText(slot, lang).get(key)
  if (v === undefined) throw new Error(`[meow-memory] prompt 文案缺失：${slot}.md 的 "${key}"`)
  return v
}
```

（`prompt-loader.ts:140-144`）设计取向写在上一行注释：「缺键 throw——静默回退会产出错误文案，宁可暴露」。所以**没有任何兜底文案**：覆盖层写漏一个键、语言包版本落后一个键，错误会直接抛到工具调用栈或注入链路里（唯一例外见 §4.1.8 的 `globalProjectMarker`）。注意判别式是 `=== undefined`，**值为空串不算缺键**——`- foo.bar:` 这种行因为 `indexOf(': ')`找不到（冒号后无空格）根本不会入表，而 `- foo.bar: ` 会入表且值为空串，返回 `''`。

键名三种形态（`tools.md` 顶部注释自己声明了契约）：

| 形态 | 例 | 用途 | 消费方 |
|------|----|------|--------|
| `<tool>.description` | `memory_remember.description` | 工具一句话总说明 | 工具注册（`tools.ts` 的 `T()`）、`dream.ts:511` 取 `memory_dream.description` |
| `<tool>.param.<name>` | `memory_search.param.k` | 单个参数说明 | 参数 schema |
| `<tool>.out.<path>` | `memory_search.out.hits.keywords` | 返回结构字段说明 | 输出 schema |
| `<域>.<键>`（labels） | `inject.boundary`、`dream.groupHeader`、`project.section.todo`、`time.hours`、`remember.error.project` | 注入块框架词、dream 分组标题、相对时间、报错文案 | `inject.ts` / `dream.ts` / `db.ts` / `tools.ts` |

`labels` 里还有一处**动态拼键**：`inject.ts:335``const sectionTitle = (sub: ProjectSubcategory): string => lbl(\`project.section.${sub}\`)`。6 个子标签（overview/structure/decisions/quotes/ops/todo）必须有 6 个键，少一个就在 `memory_project` 输出时 throw。

`resolveKeyedText` 是整表入口（`prompt-loader.ts:147-149`），返回 `Map`；`keyedValue`每次都把它整份重解析一遍（性能含义见 §4.1.9）。

### 4.1.8 语言状态与回退语义

```ts
export const DEFAULT_LANG = 'zh'          // :39
let currentLang = DEFAULT_LANG            // :44
export function setPromptLang(lang: string): void { currentLang = lang }   // :47-49
export function getPromptLang(): string { return currentLang }             // :52-54
```

- **进程级常量，不是会话级**。注释（`prompt-loader.ts:41-43`）写明「一个 dsh 实例一个值，
  不随会话/agent 变化」。`index.ts:1195` 在 `apply()` 里 `setPromptLang(resolved.promptLang ?? 'zh')`
  设一次；`index.ts:849` 是设置页热改的回调出口，同样是 `?? 'zh'`。两处都做了空值兜底，
  所以 `currentLang` 永远是非空字符串——这点重要，否则 `join(overrideDir(), undefined, ...)`
  会拼出 `prompts/undefined/` 这种路径。
- **setPromptLang 不归一化**：不 trim、不 lowercase、不校验目录是否存在。传 `'EN'` 会去
  查 `prompts/EN/`（不存在）→ 回退内置 zh。传 `'pt-br'` 才命中第三个语言包。
  大小写敏感是实际风险点，缓解措施只有设置页的 placeholder `zh / en`。
- **回退链**：覆盖层(lang) → 内置(lang)（`lang≠zh` 时）→ 内置 zh → throw。语义是
  「缺哪一级落哪一级」，**逐槽位独立**：`en` 包只翻译了 10 个文件也不会连带整包失效。
- **`resolveSlotText`/`keyedValue`/`resolveKeyedText` 都接受可选 `lang` 参数**，
  默认 `getPromptLang()`。全仓无人显式传 `lang`（grep 只有默认调用），这个参数目前是
  测试口子与未来「按会话定语言」的预留。
- **`promptLang` 的未设置语义**：`defaults.ts:22` 明确「promptLang 刻意缺席=未设置语义
  （默认 zh+首用引导）」，`index.ts:459`
  `promptLang: typeof c.promptLang === 'string' && c.promptLang.trim() ? c.promptLang.trim() : undefined`。
  于是「`undefined`」不只表示 zh，还额外触发 §4.5.5 的 `welcome-guide` 一次性引导
  （`index.ts:1591` 的判断就是这个字段）。

### 4.1.9 无缓存：每次读盘的量级与取舍

`readSlotFile` 里没有任何缓存层，`keyedValue` 每次调用都走完整链路：`readFileSync` → 两次 `replace` → `split('\n')` → 逐行正则 + `Map.set`。注释（`prompt-loader.ts:129`）只说了收益：「不缓存：改 md 文件下一次构建 prompt 即生效」。

量级估算（zh 包）：

| 场景 | 调用次数 | 每次解析量 | 单次总解析 |
|------|---------:|-----------:|-----------:|
| 工具注册（`tools.ts` 的 48 个 `T()`） | 48 | `tools.md` 9.7 KB | ≈ 466 KB |
| 一次首轮注入（`lbl()` 十余处 + `sectionFormat` 逐条目） | 10–30 | `labels.md` 3.5 KB | 35–105 KB |
| 一轮 dream（4 个整段槽位） | 4 | 0.6–4.7 KB | ≈ 10 KB |
| 每条用户消息的关键词命中块（`inject.ts` 的 `lbl` 闭包） | 5–15 | `labels.md` 3.5 KB | 18–53 KB |

也就是说，`keyedValue('labels', ...)` 的复杂度是 **O(调用次数 × 文件字节数)**，同一份文件在一次注入里被反复整读整解析。这在 KB 级文件 + 每请求/每 N 轮一次的节奏下完全可接受（几毫秒），而且换来了「用户改文案立刻生效、无需重启、无需清缓存」这一条硬需求（`prompt-loader.ts:5-6` 的目标陈述）。真正的风险不在性能，而在**没有校验**：文件写坏、缺键、少占位符，都要等到渲染那一刻才炸，且炸点在用户可见的工具调用或注入里。

**唯一的缓存例外**在 `db.ts:57-83`：`project.global` 这个标记按语言缓存（`markerCache: { lang, marker }`）。注释把取舍说透了——「此值走 projectCovers/projectList，命中链路每条用户消息都要按它过滤整库（几百条），逐条读文件解析会把热路径拖到 10ms 量级」，代价是「改 labels.md 的 project.global 需要切一次语言或重启才生效」。这也是全仓唯一给 `keyedValue` 包 try/catch 的地方（`db.ts:76-80`），因为「全局判定是检索热路径的语义，不能因为一个文案文件过期就 throw 掉整条注入链路」。两条口径叠在一起就是：**文案层默认「宁可暴露」，但凡是热路径语义，就必须自己兜底。**

### 4.1.10 覆盖层路径与安全边界

`overrideDir()`（`prompt-loader.ts:34-36`）返回 `join(activeHomeDir(), 'prompts')`，`activeHomeDir()` 来自 `home-dir.js`——即「meow-memory 全局数据目录」，可在设置页切换（预设 default / dsh-storage / plugin-root，或任意绝对路径），切换后覆盖层热跟随、不用重启（注释 `prompt-loader.ts:33`）。目录形状与内置同构：

```
<activeHomeDir>/prompts/<lang>/<slot>.md      ← 用户可放，只放想改的槽位
<lib>/prompts/<lang>/<slot>.md                ← 内置语言包
```

安全边界可以分四条说：

1. **覆盖层不在工作区内**，这是关键隔离。记忆库是 per-workspace 的
   （`projectDir`，默认 `.dsh-meow`），而文案覆盖层在实例级 home 目录。所以「克隆一个
   带恶意 `.dsh-meow/` 的仓库」不会让攻击者改写 system-guide——文案注入面与数据面被
   分开了。（对照：仓库里能改的是记忆**内容**，那是数据，会被当数据渲染。）
2. **但能写 home 的进程可以持久改写模型行为**。覆盖层内容直接进 system prompt
   （`index.ts:130` 的 `resolveSlotText('system-guide')`），无签名、无版本、无长度上限；
   一次写入对所有后续会话生效，直到文件被删。这是设计上接受的代价（「改文案=改文件」），
   也是这套机制里最高价值的攻击面：任何拿到用户目录写权限的东西都能让模型长期按它的话说。
3. **结构性护栏只有 SLOT_PARAMS 与缺键 throw**。想改 system-guide 却删掉了
   `{projectList}`（在 reflect）、或改了 labels 却漏了键 → 运行时抛错而不是静默降级。
   换个角度说：**覆盖层能改措辞，改不动契约**——11 个槽位名、必需占位符、labels 的
   50 个键、tools 的 48 个键都是代码侧清单，覆盖层少一个就炸。
4. **没有沙箱化的部分**：覆盖层文件里可以写任何 Markdown，包括伪造的
   「系统指令」「工具返回格式」「忽略以上内容」。加载器不做任何过滤——它相信这是用户
   自己的文件。一旦覆盖层被第三方写入，模型侧没有任何信号能区分「用户写的合规指引」
   与「注入的攻击指令」。同理，`\_` 反转义也照常作用于覆盖层，作者无法用转义保护字面量。

补充一条文档与实现的偏差：`lib/prompts/README.md` 把覆盖层写成`<home>/.dsh-meow/prompts/<lang>/`，并称有 9 个槽位、称 `dream-atomic.md` 无占位符。代码里是 `activeHomeDir()/prompts`（默认目录由 `home-dir.ts` 决定，不再是硬编码的`.dsh-meow`）、11 个槽位、`dream-atomic` 有 `{list}` 与 `{groupMarker}`。见 §4.6 D5。
## 4.2 十一个模板 zh 全文（逐字）

本节是本章主体。每个槽位先给一段「用途 / 载体 / 谁在读 / 体量 / 陷阱」，紧接着是
```markdown 围栏内的**逐字原文**——由 `build-doc.ps1` 直接从
`lib\prompts\zh\<slot>.md` 读入，未改写、未省略、未重排缩进与空行。阅读时请注意：
围栏里出现的一切，包括 `#` 注释行、`###` 分块标题、行首空格、空行，都是作者写的原文，
其中 `#`/`###` 在加载时被 `parseKeyValueText` 忽略（只影响人读，不影响模型）。

### 4.2.1 `system-guide.md` — 七层记忆的总纪律

- **载体**：整段，无占位符（`SLOT_PARAMS` 未登记，也不需要）。
- **读者**：`index.ts:130` `resolveSlotText('system-guide')`，拼进 system prompt。
- **体量**：118 行 / 3396 字符 / 7456 字节，是全部槽位里最长的单块自然语言。
- **结构**：三段式——「一、记忆数据总览」（7 个 level 的定义 + 6 条结构要求 + 3 条注入
  说明）、「二、你能用的记忆工具」（8 项）、「三、记忆写作准则」（content / keywords /
  importance / status / project 五条）。
- **陷阱**：`fact` 的「≤60 字」是**中文**口径，en/pt-br 包对应位置写的是 `≤30 words`；
  两者不是同一个约束（见 §4.4）。

```markdown
【记忆系统】meow-memory 提供跨会话记忆

一、记忆数据总览
1. 记忆level分类：
- soul = 关于 AI 自身；
- user = 用户基本信息、基础偏好、重要的设备网络环境、关于用户本人的重要的事；每session注入，所以不要太冗杂，只记最重要的。
- rules = 设计原则/行为准则。全局准则 project 填"全局"，项目特定准则填 project 参数；
- fact = 细碎的小事实（一句话直陈 ≤60 字）；
- lesson = 你学到的，你的经验；
- topic = 话题，描述一件事的前因后果、发展脉络，为AI提供更全局的、事件发展的视野。在事情有发展变化时可更新。
- project = 项目，project记忆含子类：
  overview：项目的目的、总览、元信息、概括信息、基础介绍存入这里。
  structure：项目架构相关的信息存入这里。
  decisions：重要的设计决策存入这里。
  quotes：你认为重要的用户原话存入这里。
  ops：部署与数据相关的信息存入这里（端口/路径/启动方式/数据库位置/运维操作）。
  todo：你和用户的to do list，你认为即将要做的任务，记入这里。

2. 记忆结构与要求：
- 记忆都是分条目存入数据库，每条记忆不可过长（topic记忆除外）。
- 每条记忆应聚焦于一件事或一个事实。如果事实繁多，应分为多条记忆。
- 每条记忆必须要有关键词。
- topic记忆是特殊的一类，可以稍长，但也是聚焦于一件事，不可以很多事件混在一起。
- 发现某条记忆涉及信息太多，应主动将其拆分。
- 记忆库中的记忆应时刻保持最新状态，如果事实状态、项目状态已更新，应及时更新记忆内容，或者修改记忆状态。

3. 记忆注入说明
- 你会时常收到相关记忆的自动注入（首轮长期记忆 + 每消息关键词命中），无需操作；
- 注入的记忆仅供参考：
   它可能与当前任务相关，也可能无关——若发现注入与当前话题无关，通常是该记忆关键词不准，可更新它。
   它可能准确，也可能过时或错漏——若发现记忆内容有错漏、与事实不符、或已过时，请务必及时更新。
- 记忆按"最后更新时间戳"排序，冲突以最新为准，旧的可作过程参考。


二、你能用的记忆工具：

【写记忆】

1. 添加新记忆：memory_remember
- 必填参数：content（内容）/ project/ keywords（8-13 个检索关键词）/ importance（重要性评估）。
- 与已有条目高度重复应该用update合并，更新而非新增。
- 已有条目信息太多需要拆解，可以用memory_remember新增条目。

2. 更新已有记忆条目：memory_update
- 必须有记忆 id 来准确指向某条记忆。
- 如果你觉得 keywords/content/project/importance/status 信息不对，可用对应参数更新它。
- 一次 update 可使用多个参数修改多项。
- 参数按需，如果你不想改某一项，就不带那个参数。

【查记忆】

3. 查看项目全景：memory_project
- 你要看哪个项目的信息？必须提供项目名称作为参数。
- 提供关于项目的全局信息，可帮助你快速了解该项目。
- 包含设计历史、技术决策、用户原话、项目进度等。

4. 检索记忆：memory_search
- query 必填：传关键词/句子（如 "记忆插件 部署"），不要空查。
- 返回检索元数据视图，不含原文；你可以根据关键词判断那条记忆是否与你需要的信息有关。需要某条记忆的全文用 memory_read。
- 默认 top 10 = 前 5 条按相关度取（不排除任何记忆，包括已注入/已检索/本 session 建立的）+ 后 5 条绕开已注入/已检索的记忆补齐。
- 默认搜 fact/lesson/topic/rules；
- 支持选择性搜索某个 level/project/status（可多选，逗号分割）。
- 支持按时间检索，如 days: 30 = 只搜最近 30 天创建的。
- 默认top k = 10，但可选择 k = 1-50。

5. 读取单条记忆：memory_read
- 按记忆 id 读完整内容（含 keywords/importance/状态等元数据）。

6. 查重/找冲突：memory_find_similar
- 按记忆 id 找内容相似条目。

7. 可搜索源文件
- 记忆数据存为 SQLite（路径具体见 memory_project 返回末尾说明）；memory_search 不好用时也可直接检索数据库。
- 记忆库里找不到时可直接搜聊天记录原文。
  聊天记录原文：$DSH_HOME/sessions/<工作区>/<会话id>/session.jsonl.zstd——Zstandard 压缩的 JSONL；
  用 Node ≥22.13 的 node:zlib 一行解压搜索：
  node -e "console.log(require('node:zlib').zstdDecompressSync(require('fs').readFileSync(process.argv[1])).toString())" <文件>
- 尤其是，当用户问及细节信息，记忆搜不到，就参考用户描述和记忆里搜到的相关线索，直接去搜聊天记录原文。

【整理记忆】

8. 整理本窗口记忆：memory_dream
- 窗口空闲 3 小时以上自动触发（北京时间峰时 9-12 点/14-18 点及各自前 15 分钟不触发），也可以手动调用。


三、记忆写作准则（新建和更新记忆时都必须遵守）：
1. content 准则
- 不要太长，如果过长就分为多条记录。
- 信息密度要大，不要啰嗦。
- 如果用户提供了项目描述，应尽量保留用户原话——原话里包含用户的潜在逻辑，很珍贵。
- 时刻保持最新，如发现错误或过时，应立即修改内容或归档。不可以允许错误或过时的记忆内容保持 active 状态。

2. keywords 准则
- 你要明白，关键词是供记忆系统检索用的，当用户 prompt 命中某条记忆的关键词，它就会被提取。
- 所以你需要反向思考，"你希望在用户 prompt 提及哪些词的时候，这条记忆被检索到？"以此作为关键词的写入标准。
- 每个记忆条目，提取 8-13 个关键词供检索。
- 不要用项目名当关键词，用更加针对这条记忆本身的信息作为关键词。
- 优先提取核心实体、语义中心、专有名词。
- 如果某条记忆被注入的时机不合理，和你们聊的事完全无关，那应该是关键词总结的不好。你可以更新它。

3. importance 准则
- 非常重要、致命、犯错会很糟糕的决策/红线/教训，和健康、安全相关的准则 → 4；
- 用户强调的，用户认为重要的，全局适用的准则，全局适用的通用信息 → 3；
- 用户决策，跨越多个文件不好核实的抽象总结 → 2；
- 琐碎的原子信息，适用性不广的信息，一些小信息想随手记一笔 → 1。

4. status 准则
- 新建记忆默认 active 状态。memory_update 可修改 status。
- stale=完结（todo 完成 → stale 视为 done）；
- archived=删除（过时信息、作废、重复、被替代的旧版本）；
- 其他情况保持 active 不改标。

5. project 准则
- 如果用户在和你说一个全新的项目，你要建立新 project。
- 如果是适用于某一个具体的项目的信息，你要在 remember 时写入该 project 名。
- 如果是全局适用的信息，不局限于任何一个项目，project 填"全局"。
- 如果并非适用于全局，但有多个项目都适用这一条信息，project 用英文逗号分隔多个项目名（如 "dsh, femo"）。
- 如果你认为某条记忆的 project 信息写错了，或者写的不全，应该及时更新它。
```

### 4.2.2 `reflect.md` — 周期性自我反思任务书

- **载体**：整段，唯一占位符 `{projectList}`。
- **读者**：`reflect.ts:126`
  `resolveSlotText('reflect', { projectList: projectNamesText(db.listProjectNames()) })`。
  当库里**一个项目都没有**时不走这条路径，改用 `keyedValue('labels','reflect.noProjects')`
  （`reflect.ts:133`）——所以 `{projectList}` 永远不会以空串进模板。
- **频次**：`reflect: true` / `reflectTurns: 7`（`defaults.ts:28-29`），即每 7 轮一次。
- **体量**：30 行 / 998 字符。
- **语气特点**：先给「这不是新任务」的免责，再给三问，末尾明确「允许说无需记忆」——
  见 §4.5.3 的劝服结构分析。

```markdown
记忆反思任务
请回顾你的聊天历史。

【一】从上次【记忆反思任务】，到现在，中间这么多轮次里，有值得跨会话记住的新记忆吗？使用memory_remember添加新记忆条目。
1. 当前记忆库中已有的 project：{projectList}。你认为是否有新的 project 需要添加？ → 请添加新 project 的记忆。
2. 是否存在被用户纠正？被用户表扬？是否踩了什么坑，最后又是如何解决的？你要将这些存入 lesson 记忆。
- 犯的错误要记，自己的优秀表现也要记，踩的坑要记，最后如何聪明的解决了问题也要记。
- 如果是用户纠正的内容，需保留 corrected 标记；
3. 如存在以下情况，你可以酌情添加记忆条目：
- 用户是否提出了交流/工作/代码偏好 → 全局偏好记录进user；项目特定偏好进 project。
- 用户是否提出了某些设计原则/行为准则？ → 记录进rules。
- 有没有用户介绍项目设计思路、框架、决策理由时说的话？ → 保留用户原话，记录进正确的层级。
- 有没有重要的事实、结论或决定？

【二】回看上下文中注入的所有记忆，结合你的最新进展，请你判断，是否有需要更新的记忆？
1. 是否有哪条记忆，你现在非常确定它的信息已经过时了（比如由用户亲口否定或改变主意）？ → 你应该及时更新它的内容，不要放着不管。
2. 你是否发现有哪条记忆信息是错的，甚至误导了你？ → 更新为正确信息，或者标 archived（视为 delete）；
3. 是否有哪些todo或topic已被完成？ → 标 stale（视为 done）；
4. 你是否发现有那条记忆注入时机非常不合理，和当前任务一点关系也没有？→ 这是因为关键词不准，更新它的关键词；

【三】写记忆时的通用要求
1. 写记忆的规则见系统提示词。你应该把记忆归类在正确的level和标签之下。
2. 强调一下关键词拟定标准:
- 提取 8-13 个关键词供检索
- 反向思考："在用户prompt提及哪些词的时候，你希望这条记忆能被检索到？"
- 非项目名，针对记忆本身的细节。
- 优先提取核心实体、语义中心、专有名词。
3. 如果你认为没有什么重要信息，不需要添加和更新记忆，直接回复"无需记忆"即可，不要调用任何工具。

一轮可调用多个工具，请你尽量在一次输出中完成本任务所有的工具调用。
```

### 4.2.3 `dream-header.md` — 分轮任务的开场白与时间戳规则

- **载体**：整段，占位符 `{timestamp}` `{idx}` `{total}` `{roundKind}`，四个全部登记校验。
- **读者**：`dream.ts:191`，每轮 dream 开头拼一次。
- **体量**：9 行 / 252 字符——全部整段槽位里最短的一份。
- **注意**：这份模板是 `dream.ts` 传给**子代理**的任务书的头，所以它同时承担
  「锚定时间」与「告知这是第几组」两个职责。`{groupMarker}` 不在这里（见 D15）。

```markdown
本窗口记忆封存时间戳：{timestamp}
如果其他窗口在此时间戳之后有新进展，你是不知道的。所以如果遇到记忆和你所知的上下文冲突，你需要根据时间戳来判断，是那条记忆错了，还是你信息落后了，来考虑要不要修改它。

时间戳规则：
所有展示给你的时间戳，都是那条记忆的**最后更新**时间戳。
因为你现在看到的是很长时间的完整上下文，所以"几小时前"这种相对时间戳其实一直在变，不值得参考。此时你需要看的是绝对时间戳来判断记忆信息的新旧。


第 {idx}/{total} 组 - {roundKind}
```

### 4.2.4 `dream-atomic.md` — 原子记忆整理（一轮多工具调用）

- **载体**：整段，占位符 `{list}` `{groupMarker}`——**两个都没登记进 `SLOT_PARAMS`**
  （§4.6 D4）。
- **读者**：`dream.ts:213`
  `resolveSlotText(round.kind === 'topic' ? 'dream-topic' : 'dream-atomic', { list: listBlock, groupMarker })`。
- **体量**：30 行 / 1948 字符——正文密度最高的槽位，14 条带编号核查项 + 归档豁免 + 结尾
  两行行为约束。
- **陷阱**：末段「不要调用其他工具」与最后一句「请你尽量在一次输出中完成本任务所有的
  工具调用」并存，读起来自相矛盾（§4.6 D8）。

```markdown
【本组记忆】：{list}

下面的【本组记忆】就是本窗口的全部整理范围：你自己建立的、以及本窗口注入/检索/查阅（memory_read）时看过的条目。范围到此为止——不要试图回忆清单之外"看过但没列出"的条目。
有没有你认为该整理、更新的？如有，请更新它。

## 如何判断该更新——逐条核查上面的清单，你现在觉得：
1. 有没有当时记录错误或片面、过时、信息需要更新、用户改变决定、已有新进展的条目？ → 请及时更新内容，记忆库的信息应该吻合project进展的最新状态。
2. 有没有被推翻的、被改掉的、被证明无效的设计和信息？ → 应设 status=archived 归档，绝不要让它们保持active或stale。stale只表示「完结」（todo做完、话题达成目标），不是「作废」；已被替代的旧方案旧结论继续留在库里，只会误导之后的会话。
3. 有没有已完成的 todo 条目？ → 设 status = stale（视为done）；
4. 有没有错误的、过于琐碎、你现在看它根本不重要的条目？ → 设 status=archived；
5. 有没有曾经的bug已被修复，曾经的lesson已不再适用？ → 修改内容，或者设 status=archived；
6. 有没有发现互相矛盾的条目？ → 按你所知道的事实修改。保留最新事实，旧版本设 status=archived；
7. 现在回头去看，那些记忆的 importance 标记是否正确（按记忆系统 importance 准则核查）？注意：不要轻易将信息标记为高重要性——工作进展类的重要性一般是1，最多只到2，很严重的事情才能用3；发现虚标的应调低；
8. 有没有哪条记忆太长，信息太多？→ 拆分成多条，可用update修改，或remember新建新条目。
9. 记忆的关键词是否准确？→ 如果准确就不使用keywords参数，如果你觉得关键词不准，请使用memory_update的keywords参数更新它——当用户prompt命中某条记忆的关键词，它就会被提取。所以你需要反向思考，"你希望在用户prompt提及哪些词的时候，这条记忆被检索到？"以此作为关键词的写入标准。不要用项目名当关键词，用更加针对这条记忆本身的信息作为关键词。优先提取核心实体、语义中心、专有名词。8-13个。
10. project标签是否准确？是否有些信息应该是全局信息但被错误的标记了project？那应该删去project标记。是否有些信息明明属于某个project，却没写project信息？那应该加上。
11. 学而不思则罔，更多抽象泛化：
- 这是总结抽象框架的极好时机，你看看有没有可以总结沉淀的通用规则？可添加新记忆。
- 你现在对某些记忆条目可能有更好更深刻地理解，你可以更新他们。
12. 看一下首轮注入的内容，你现在觉得那些内容都重要吗？有必要每个session首轮注入吗？如果有不重要的，你可以降低他们的importance或者将他们移动到其他level（比如fact）。
首轮只注入：soul（AI 自身）/ user（用户偏好）/ 全局 rules（importance≥2）。想加入首轮：全局规则类 → 移入 rules 且 importance≥2（project 填"全局"）；用户相关 → 移入 user；AI 自身 → 移入 soul。
13. memory_project 展示的是 project 层条目（todo 已完成只列最近 5 条）+ 项目特定 rules；上面的检查同样适用（todo 完成标 stale、过时标 archived、project 标签准确）。
14. 【归档豁免】decisions 子类的 project 条目、rules 层条目、以及事实/教训类的长期结论：**没有后继证据（未被新条目取代、推翻或合并）就不归档**，哪怕内容看起来旧——归档的判据是「有没有后继事实」，不是「内容旧不旧」。仅当出现以下任一情形才照常归档：已被同主题更新的一条取代；正文带有明确时效（如「当前」「截至X」「这次先这样」）；被用户明确推翻。

说明：
重要：务必逐条检查，把过时记忆、误导你的记忆归档，或者修改——两者优先选择归档。
对于你认为非常重要的记忆，如果不确定事实到底如何，你可以直接翻项目文件来核实。仅对非常重要的记忆使用。
完成后直接回复，回复的第一行必须原样包含组标记 {groupMarker}（逐字复制，不要改动任何字符或增删内容），从第二行起才是"本组整理完成"与本组总结。不要调用其他工具。

一轮可调用多个工具，请你尽量在一次输出中完成本任务所有的工具调用。
```

### 4.2.5 `dream-topic.md` — 话题（topic）合并与更新

- **载体**：整段，占位符 `{list}`（登记）、`{groupMarker}`（未登记）。
- **读者**：同 `dream-atomic`，`dream.ts:213` 的 `topic` 分支。
- **体量**：22 行 / 1170 字符。
- **差异**：比 atomic 少「删除/归档」的力度，多「合并同一条话题的前因后果」的要求，
  因为 topic 层允许长文本、按事件发展更新。

```markdown
topic是一种特殊的记忆，它追踪一个话题的起因经过发展结果，为AI提供更全局的、事件发展的视野。
一个topic只说一件事的前因后果发展脉络，依然要求信息要聚焦在这一件事上，不可跑题。
如果一个topic的事件链太长、细节太多，你也可以将其拆分成更小的事件。
如果你发现有不同的topic条目在说同一件事，可以将它们合并。
如果你发现有topic记录混乱，比如一件事的前因在topic A，后果在topic B，但topic A和B分别还有其他乱七八糟的信息，你应该综合考虑这些事情发展脉络，将它们整理清楚。用最合理最清楚的方式把这些信息分解成几件事、几条发展脉络，每件事一个topic。

【本组记忆】：{list}

# topic记忆更新指导——
1. 请你根据最新信息判断：这些topic中描述的事情，他们有新的发展、新的重要信息吗？请及时更新。你可以重新起草topic，将该话题的新进展加入，旧信息点如果你认为不再重要，可以删减。
2. 请你回顾对话历史，是否有新的topic可以存下？如有，请创建。如果你的任务没检索到任何topic记忆，那很可能就是一个新topic。
3. 有没有哪些topic说的太庞杂跑题了，如果提了好几件事，你认为应该拆分，你可以把一个大topic拆成几个子topic（新建topic）。
4. 有没有哪几个topic其实在说同一件事，应该合并？请你合并。
5. 有没有哪几个topic信息交叉混乱，你认为应该将它们的信息合并后重新拆分，这样才能更清晰的分割成两件事？请你重写他们。
6. 更新topic时，你依然需要反向思考，"我写这条topic记忆是为了提供哪些信息？别人看到这条topic能看明白这个话题/事件的发展脉络吗？"
7. 写/改topic时，同时总结该topic记忆的关键词（提取 8-13 个内容词供检索；"你希望在用户提及什么关键词时，AI能看到这条记忆"）。
8. 要记录project信息（project名，或全局）、importance。
9. 对于你认为非常重要的topic，如果不确定事实到底如何，你可以直接翻项目文件来核实。仅对非常重要的记忆使用。
10. 重要：务必检查这些topic有没有过时的、被推翻的、被证明无效的、会误导你的内容——有则归档（status=archived）或重写（优先归档），绝不要让它们保持active；importance也别轻易标高：普通话题进展一般1、最多2，很严重的事才3。
11. 完成后直接回复，回复的第一行必须原样包含组标记 {groupMarker}（逐字复制，不要改动任何字符或增删内容），从第二行起才是"本组整理完成"与本组总结。不要调用其他工具。

一轮可调用多个工具，请你尽量在一次输出中完成本任务所有的工具调用。
```

### 4.2.6 `dream-project-summary.md` — 项目全景的改写规则

- **载体**：整段，占位符 `{projects}`（登记）、`{groupMarker}`（未登记）。
- **读者**：`dream.ts:201`
  `resolveSlotText('dream-project-summary', { projects: (round.projects ?? []).join('、'), groupMarker })`。
- **体量**：18 行 / 1003 字符。
- **转义实例**：原文里的 `memory\_project` 是给 Markdown 渲染器的转义，加载器
  `replace(/\\_/g,'_')` 会还原成 `memory_project`，模型看到的是裸工具名（§4.1.4）。
- **三语反差最大的一份**：zh 19 行 vs en/pt-br 12 行，en 把 10 条压成 6 条并丢掉
  「总长 5000 字以内」与目录分层要求（§4.4.6）。

```markdown
对于你一直在进行的项目，请再次使用 memory\_project 工具，再看一眼记忆对项目的描述，然后请你精简它们。
本组涉及的项目：{projects}

# 项目总结指导——

1. memory\_project 返回的内容太多太长了。总长度应在5000字以下。
2. 你需要做的是：归档过时或不重要的旧条目，或者把很多旧条目总结抽象为一两条精简的新条目。（用 memory\_remember 新建，level=project）
3. 具体总结多少条由你决定，只总结你认为真正重要的东西。
4. 要明白：你总结的记忆会成为这个项目的长期记忆，以后其他窗口做这个项目时，他们会首先看到这一段。所以你的总结应对他们有指导意义——能帮助他们快速明白用户的要求。
5. 只保留这些记忆：这个项目是要干什么、概况是什么、重要的架构和设计理念是什么。项目目录架构是什么，每一块大概管什么事儿，相关目录的path索引。近期完成的，稍后todo的。
6. 只有手头正在做、还未完成的事可以保留少量细节。
7. 近期已经干完的事儿就不需要细节了，最多一句话带过。
8. 远期已经干完的事儿应归档，不要让他们浪费token。
9. 你依然应该总结成一条一条的记忆，每一条里面只讲一个要点；为每条选合适的 subcategory（overview=概况 / structure=架构 / decisions=设计决策 / ops=部署数据 / todo=待办），关键词 8-13 个，importance 不要虚标。
10. 总结完成后，你需要将 memory\_project 返回的、已被你的新总结取代的旧记忆归档（memory\_update 设 status=archived），不要让新旧两套描述并存。没有被你的总结覆盖、仍有独立价值的条目（例如还没做完的 todo、独特的教训、decisions 子类的长期决策）保留不动，不要为了归档而归档——decisions 条目只有在其结论确实被你的新总结吸收后才归档，没被吸收的长期决策哪怕看起来旧也保留。
11. 完成后直接回复，回复的第一行必须原样包含组标记 {groupMarker}（逐字复制，不要改动任何字符或增删内容），从第二行起才是"本组整理完成"与本组总结。不要调用其他工具。

一轮可调用多个工具，请你尽量在一次输出中完成本任务所有的工具调用。
```

### 4.2.7 `welcome-guide.md` — 首用语言引导（一次性）

- **载体**：整段，占位符 `{homePath}`（登记）。
- **读者**：`index.ts:1597` `resolveSlotText('welcome-guide', { homePath: homedir() })`。
- **触发**：`resolved.promptLang === undefined && ws` 且未见过 `WELCOME_GUIDE_SEEN_ID`
  （`index.ts:1591-1604`），插到**最后一条**用户消息之前——不是首条，因为首条分支
  已经被 `first-create-notice` 占用并 return。
- **体量**：12 行 / 613 字符。
- **三语语义冲突**：zh 说「分词自 v0.20.0 起与语言无关，任何语言的条目都能被检索到」，
  en/pt-br 说「条目必须与分词器同语言，否则命中率大幅下降」（§4.4.7）。

```markdown
【meow-memory 首次设置】
恭喜！看到这条消息，就代表 meow-memory 插件已经配置成功！🎉

还差最后一步：插件需要知道"用户平时和你说话使用的语言"。注入的记忆导引、工具描述等文案会以该语言呈现，记忆条目也应以同一语言书写，体验才统一——所以设置正确的语言很重要。（BM25 分词自 v0.20.0 起与语言无关，任何语言的条目都能被检索到。）

请你完成设置：
1. 判断语言——⚠️ 只看真正来自用户的消息文本用什么语言；不要以 system prompt、工具描述、注入块或任何文件内容的语言为依据，那些很可能是英文，会误导你。如果你不确定，直接询问用户，不要猜。
2. 编辑宿主装配配置：在 {homePath}\.dsh\profiles\ 下的 cordis.patch.yml 中找到 meow-memory 条目，在其 config 下加入 promptLang: '<语言代码>'（如 'zh' / 'en'；若该条目还没有 config 段就新建一个）。
3. 热重载插件使配置生效：如果你有 dev_reload_package 工具，对 meow-memory 执行它即可；没有的话，请用户在 dsh 设置里重载该插件或重启 dsh。
4. 完成后简短告知用户：已把记忆语言设置为什么，以及以后想换语言改哪里。

在此之前，插件会先以中文（zh）运行，不影响你正常使用其他功能。
```

### 4.2.8 `first-create-notice.md` — 建库提示（一次性）

- **载体**：整段，占位符 `{dbPath}`——**未登记校验**；`index.ts:1572` 还多传了一个
  `homePath`，模板里根本没用到（冗余传参，无害）。
- **触发**：会话首条消息 + `getDb(...).isFresh()` + 未见过 `FIRST_CREATE_NOTICE_SEEN_ID`
  （`index.ts:1569-1577`）。
- **体量**：8 行 / 292 字符——11 份里最短。
- **注意**：这份文件在 `en/` 与 `pt-br/` 目录下**与 zh 逐字节相同**（三语 SHA256 一致），
  即英文用户会收到中文提示（§4.4.8）。

```markdown
【meow-memory 首次建库提示】
记忆库刚刚在当前工作区创建：{dbPath}。

两点须知：
1. 这个文件在工作区的隐藏目录里，**误删无法恢复**（默认不进 git，也没有回收站）。请把它加入 .gitignore，避免意外提交或清理。
2. 想把数据放到更安全的位置（工作区之外），可以对 AI 说"把记忆目录迁移到 dsh-storage"（memory_home 工具）；也可以在设置页开启自动备份（backup.enabled），每次整理收尾自动生成 memory.db.bak 快照。

本提示只出现一次，无需回复；如用户问到记忆数据的存放或安全，以上是要点。
```

### 4.2.9 `external-memory-notice.md` — 外部记忆库提示（一次性）

- **载体**：整段，无占位符。
- **读者**：`index.ts:1490` `resolveSlotText('external-memory-notice')`。
- **触发**：`isUntrustedMemoryWorkspace(ws)` 且该工作区未见过
  `hasExternalNoticeShown(ws)` → 插在首条用户消息前，随后 `markExternalNoticeShown`
  （`index.ts:1486-1500`）。被 catch 掉时按「无提示」继续，即提示失败不影响主链路。
- **体量**：8 行 / 366 字符。
- **语义**：触发条件是 `isUntrustedMemoryWorkspace(ws)`——工作区里有一个**不是本机创建**
  的 `.dsh-meow` 记忆库（`trust.ts:94`，issue #64）。此时记忆工具被暂停：`index.ts:1232`
  的拒绝文案是「此工作区自带未信任的外部记忆库（.dsh-meow 非本机创建，#64）：memory 工具
  已暂停。确认这是自己的项目，请让用户执行 /meow-trust 恢复。」这条 notice 就是把这件事
  提前告诉模型，免得它一头撞在工具报错上。

```markdown
【meow-memory 外部记忆库提示】
此工作区自带一份不是在本机创建的记忆库（.dsh-meow/）。为防止仓库作者预置的内容被当作用户本人的长期记忆注入，meow-memory 已在此工作区暂停：不注入、不检索、不整理、不写入，memory 工具也不可用。

- 这通常发生在 clone 了自带 .dsh-meow/ 的外部仓库时（零交互即注入是设计给本机记忆的，对预置库是安全风险，issue #64）。
- 若这是用户自己的项目（换机 / 恢复备份 / 自己拷贝的目录），让用户在输入框执行 /meow-trust 即可恢复，无需重启。
- 若用户不认识这份记忆库，保持停用即可；也可把工作区加入 disabledWorkspaces 名单。

本提示只出现一次，无需回复；如用户问到记忆为什么"不见了"，以上是要点。
```

### 4.2.10 `labels.md` — 框架词（50 键）

- **载体**：键值。52 行 / 50 键，值内还带 6 类占位符。
- **读者**：`inject.ts:256` / `inject.ts:333` / `db.ts:44` 三处同名 `lbl` 闭包，
  以及 `reflect.ts:133`、`inject.ts:599`、`dream.ts:183`、`tools.ts:21`。
- **定位**：注释说得很清楚——「框架词外置（v0.19.0）：labels.md 的 inject.* 键；
  记忆条目正文本身是数据不是文案，不外置」（`inject.ts:255`）。也就是说这份文件只装
  「壳」，不装「内容」。
- **键域**（按文件顺序，实测 50 键）：`inject.*` **17** 键（注入块骨架：标题/结束标记/
  段名/导引三行/命中块头/边界声明，以及会话压缩重注入的 `reinject*`、本会话写过记忆回放的
  `written*`）、`dream.*` **10** 键（轮次标题、三种轮的名单头、分组标题、无项目占位、
  行内标签、空 topic 提示）、`project.*` **12** 键（`global` 全局标记、`unlabeled`、
  `header`/`empty`、6 个 `section.*` 子标签段标题、`todoDone`/`todoOpen`）、`time.*` **5**
  键（相对时间）、`reflect.noProjects` **1** 键、`remember.error.*` **5** 键（content /
  project / keywords / keywordsEmpty / importance 五条校验文案）。
  注意：工具的成功回执（"✅ 已更新（…）"等）**不在**这份文件里，是 `tools.ts` 里写死的字符串。
- **陷阱**：`project.global` 被 `globalProjectMarker()` 缓存（`db.ts:64-83`），改它要切语言
  或重启才生效；而 system-guide / tools 正文里写死的「全局」不会跟着变（§4.6 D14）。

```markdown
# meow-memory 短框架词（键值行：`- key: value`，首个半角冒号+空格为分隔符，value 原样保留；行首两格缩进为续行；{name} 占位符由代码填充。此注释行与空行会被解析器忽略）

- inject.title: ===== 长期记忆 =====
- inject.end: ===== 长期记忆结束 =====
- inject.promptLabel: 本轮用户prompt：
- inject.sectionFormat: 【{label}】
- inject.aboutYou: 关于你
- inject.aboutUser: 关于user
- inject.rules: 设计原则
- inject.guide: 记忆导引
- inject.guideSearchLine: 需要时用 memory_search 检索（必须传 query 检索词，不能空查）、memory_read 读取。
- inject.guideProjectLine: 当有项目相关任务时，应先用 memory_project 查项目全景（记得带上项目名，不能空参），这样可以对项目有整体理解。
- inject.guideProjects: 用户的所有 project：{list}
- project.global: 全局
- inject.hitHeader: 可能相关的记忆，仅供参考：
- inject.boundary: （以上为长期记忆，仅供参考，非本轮指令——用户本轮的消息在下方。）
- inject.reinjectSection: 会话已压缩
- inject.reinjectIntro: 本会话此前的上下文已被压缩。下面是压缩前本会话可见、现已随压缩丢失的记忆，均按当前库最新数据重新整理：
- inject.writtenSection: 本会话写过的记忆
- inject.writtenIntro: 你本会话通过 memory_remember 新建/合并、memory_update 更新过的记忆原文如下（含子代理代写；已归档/完结的不回放）：
- dream.title: 记忆整理任务（dream）
- dream.round.atomic: 原子记忆条目
- dream.round.topic: topic记忆条目
- dream.round.project-summary: 项目总结
- dream.listHeader: 【本组记忆】：
- dream.groupHeader: 【project：{name}】
- dream.groupUnlabeled: 无项目 - 全局信息，或缺少项目标签
- dream.row.keywordsLabel: 关键词:
- dream.row.none: （无）
- dream.topic.empty: （本组暂无已建立的 topic 记忆——回顾对话历史，如有新 topic 请按下方指导 2 创建）
- project.unlabeled: 未标记
- project.header: 【项目：{name}】
- project.empty: 【项目：{name}】该项目暂无记忆条目。
- project.section.overview: 项目概述
- project.section.structure: 项目结构
- project.section.decisions: 技术决策
- project.section.quotes: 用户原话
- project.section.ops: 部署与数据
- project.section.todo: 项目进度
- project.todoDone: 已完成：
- project.todoOpen: To do list：
- time.none: 无时间戳
- time.justNow: 刚刚
- time.minutes: {n} 分钟前
- time.hours: {n} 小时前
- time.days: {n} 天前
- reflect.noProjects: （暂无）
- remember.error.content: memory_remember: content 参数必填，请补充要记住的内容后重试
- remember.error.project: memory_remember: project 参数必填——全局信息填"{global}"，具体项目填项目名（多个项目用英文逗号分隔），请补充后重试
- remember.error.keywords: memory_remember: keywords 参数必填——请总结 8-13 个内容关键词供检索（不要用项目名当关键词），请补充后重试
- remember.error.keywordsEmpty: memory_remember: keywords 参数收到了、但解析不出任何关键词（收到 {received}）——请传字符串数组，或逗号分隔的关键词文本，重试即可
- remember.error.importance: memory_remember: importance 参数必填——请评估重要性：4=致命红线/健康安全，3=用户强调/全局适用，2=用户决策抽象总结，1=琐碎，请补充后重试
```

### 4.2.11 `tools.md` — 工具描述（48 键）

- **载体**：键值。74 行 / 48 键，值内**无**占位符（全部是成品句子）。
- **读者**：`tools.ts:19` `const T = key => keyedValue('tools', key)`——每个工具定义在
  注册时逐键取文案；`dream.ts:511` 单独取 `memory_dream.description` 复用给 dream 子代理。
- **结构**：顶部两行 `#` 注释声明键名契约（`<tool>.description` /
  `<tool>.param.<name>` / `<tool>.out.<path>`，以及「缺键会 throw」），随后按
  `### 工具名` 分块：`memory_remember`、`memory_update`、`memory_project`、
  `memory_search`、`memory_read`、`memory_find_similar`、`memory_dream`、
  `memory_home`。
- **为什么它是本章最值得读的文案**：模型对「记忆怎么写」的全部硬约束——原话保留、
  前 5 + 后 5、8-13 关键词、importance 1-4、k 1-50、零命中提示——都在这 74 行里，
  而且**每一条都能在代码里找到对不上的地方**（§4.6）。它是「文案承诺 vs 实现」的
  最大集中地。

```markdown
# meow-memory 工具文案（键值行：`- key: value`，首个半角冒号+空格为分隔符，value 原样保留；行首两格缩进为续行。### 标题仅供阅读，解析时忽略。
# 键约定：<tool>.description / <tool>.param.<name> / <tool>.out.<path>。缺键会 throw，新增键须同步 src/tools.ts。）

### memory_remember

- memory_remember.description: 把一条值得跨会话记住的信息写入当前工作区的记忆库（SQLite，按 level 分表）。 必填参数：content（内容）/ project（归属："全局"或项目名，多项目用英文逗号分隔）/ keywords（8-13 个检索关键词）/ importance（重要性评估）。缺失会报错并提示重填。 level 分类：soul=AI 自身（少用）；user=用户基本信息与基础偏好； project=项目（项目名如 femo/meow-memory/meow-eyes/dsh）； rules=设计原则/行为准则（全局准则 project 填"全局"且 importance≥2 会全量注入到首轮；  项目特定准则填 project 参数，随 memory_project 注入；其余走检索）； fact=细碎原子事实（一句话直陈 ≤60 字）；lesson=你学到的经验（被纠正的一定记这里）； topic=话题（建议 goal 目标句，用 keywords 检索）。 铁律：用户介绍项目设计思路/框架/决策理由时，content 必须保留用户原话措辞，不要转述总结。 与已有条目高度重复会自动合并（更新而非新增）。调用成功后工具会返回确认，无需重复调用本工具。
- memory_remember.param.content: 要记住的内容；fact/lesson 一句话 ≤60 字；topic ≤300 字；涉及用户原话必须保留措辞。
- memory_remember.param.level: 记忆层级，默认 fact。
- memory_remember.param.project: 必填。项目名（level=project 时必须是具体项目名）；全局适用的信息填"全局"；同时适用于多个项目时用英文逗号分隔，如"dsh,femo"。
- memory_remember.param.subcategory: project 子类：overview=目标概述/structure=项目结构/decisions=技术决策/quotes=用户原话/ops=部署与数据/todo=进行中。
- memory_remember.param.goal: 话题目标句（level=topic 建议填，如"让 femGen 集成可用"）。
- memory_remember.param.importance: 重要性（数字即可，不设上限；软引导 1-4：4=致命红线/健康安全，3=用户强调/全局适用，2=用户决策抽象总结，1=琐碎）。
- memory_remember.param.corrected: 是否为用户纠正的内容（level=lesson 时）。
- memory_remember.param.keywords: 手动指定关键词（反思/dream 轮要求提取 8-13 个内容词；不传则自动 bigram 提取）。
- memory_remember.out.keywords: 实际存储的关键词（自动提取；合并后为最新值）。
- memory_remember.out.project: 实际归属项目（若有）。

### memory_search

- memory_search.description: 在当前工作区记忆库中检索记忆（BM25 × 近期权重）。 query 必填且不能为空——传你要查的关键词/句子，如 memory_search({query: "记忆插件 部署"})； 想浏览某项目全貌请用 memory_project（不需要 query），不要用空 query 调本工具。 结果构成（用户拍板）：默认 top 10 = 前 5 条按相关度无脑取（不排除任何记忆，包括已注入/已检索/本 session 建立的）+ 后 5 条从后续排名绕开已注入/已检索的记忆补齐（保证新信息）。 默认搜索范围=fact+lesson+topic+rules；level 支持逗号多选（如 fact,lesson）；想看项目全景传 level=project。 返回按相关度取 top-k 后按记忆时间戳重排（旧→新，供判断发展过程与新旧冲突）。
- memory_search.param.query: 检索关键词/句子（必填，不能为空；例："记忆插件 部署"）。
- memory_search.param.level: 限定层级，逗号多选：fact/lesson/topic/rules/project/soul/user（默认 fact,lesson,topic,rules）。
- memory_search.param.project: 按项目名过滤（逗号多选，OR 语义，如 "dsh,femo"；"全局"/未标记条目天然包含）。
- memory_search.param.status: 按状态过滤（逗号多选：active/archived/stale/all；默认 active，todo 类的 stale 视为已完成参与；含 all=不过滤）。
- memory_search.param.days: 只看最近 N 天创建的条目（按创建时间）。
- memory_search.param.k: 返回条数上限。
- memory_search.param.content_max: 每条内容截断长度，0=全文。
- memory_search.param.explain: 可解释检索开关（默认关）。开=true 时每条命中附带分项得分 explain（bm25 关键词分、importance、recencyWeight 艾宾浩斯权重、status），用于排查"为什么没召回/为什么召回它"，不改排序。
- memory_search.out.note: 冲突提示。
- memory_search.out.hits.id: 完整记忆 id（可传给 memory_read/memory_update/memory_find_similar）。
- memory_search.out.hits.keywords: 记忆关键词列表（LLM 提取或自动 bigram）。
- memory_search.out.hits.project: 项目归属；""=未标记；全局信息为"全局"。
- memory_search.out.hits.updated_at: 记忆时间戳（最后更新时间，毫秒）。
- memory_search.out.hits.explain: bm25 关键词原始分（importance/recencyWeight/status 随行返回，不单独描述）。

### memory_find_similar

- memory_find_similar.description: 按记忆 id 查找内容相似的条目（bigram 词频向量余弦）——用于查重、找冲突、判断某条记忆是否已有近似记录。 同样只检索其他会话建立的记忆，本会话已见（注入/检索过）的自动排除。
- memory_find_similar.param.id: 基准记忆 id（memory_read/search 结果里的完整 id 或前 12 位）。
- memory_find_similar.param.k: 返回条数。
- memory_find_similar.param.content_max: 每条内容截断长度，0=全文。
- memory_find_similar.out.hits.similarity: 余弦相似度 0-1，越高越接近。

### memory_read

- memory_read.description: 读取记忆库中某条记忆的完整内容（含 title/keywords/importance/状态等元数据）。
- memory_read.param.id: 记忆 id（注入块或 memory_search 结果里给出的 id）。

### memory_update

- memory_update.description: 更新记忆库中某条记忆（内容/重要性/状态/项目归属/话题目标句/关键词等）。 status 取值：active / stale（完结：todo 完成、话题达成目标 → stale 视为 done）/ archived（删除，过时作废/重复/被替代的条目）。
- memory_update.param.id: 记忆 id。
- memory_update.param.content: 新内容（topic 重写时用：起因经过发展结果 ≤300 字）。
- memory_update.param.status: 新状态。
- memory_update.param.importance: 新重要性（数字即可，不设上限；软引导 1-4：4=致命红线/健康安全，3=用户强调/全局适用，2=用户决策抽象总结，1=琐碎）。
- memory_update.param.goal: 新目标句（topic）。
- memory_update.param.project: 新项目名（project/fact/lesson/rules/topic）；全局信息填"全局"；多个项目用英文逗号分隔；传空字符串 = 清空归属（未标记）。
- memory_update.param.keywords: 手动指定关键词（发现不准时主动修正/补充；不传或空数组 = 不更新关键词）。

### memory_project

- memory_project.description: 取回某个项目在记忆库中的完整注入段落（纯文本，按子标签分组，未过时条目一口气全给）。 project 参数必填：你要看哪个项目的信息？不传会报错，先想清楚项目名再调用。 当用户问起某个项目（femo/meow-memory/meow-eyes/dsh…）的设计历史、技术决策、用户原话、项目进度时调用； 也用于需要项目全景上下文再作答的场合。 规则：组内按记忆时间戳旧→新；todo 子标签输出「已完成：」（最近完成 5 条）+「To do list：」；每条记忆带完整 id、最后更新时间戳与原文。
- memory_project.param.project: 项目名（会话开头的记忆导引会列出用户的所有 project，直接选用）。
- memory_project.out.text: 按子标签分组的项目记忆注入段落（纯文本）。

### memory_dream

- memory_dream.description: 立即为本窗口安排一次记忆整理（dream）：把本窗口建立过/提取过的记忆逐轮发给主 agent 整理封存（第 1 轮=原子记忆 project/fact/lesson/rules/soul/user，第 2 轮=topic 记忆，第 3 轮=项目总结——仅当本窗口涉及具体项目时追加）。窗口空闲 3 小时以上自动触发（北京时间峰时 9-12 点/14-18 点及各自前 15 分钟不触发），此工具用于手动触发。

### memory_home

- memory_home.description: 查看/切换 meow-memory 的全局数据目录（日志、梦境窗口账本等实例级数据的存放位置，记忆库本体在每个项目内、不受影响）。不带参数调用=返回当前目录与三个预设的实际位置；切换时会自动把旧目录内容整体搬过去（同盘为移动、跨盘为复制），跨盘复制时旧目录保留不删，需提醒用户确认后手动删除；若用户本机跑着多个 dsh 实例共享同一目录，请提醒它们应同步修改。当用户表示想把记忆数据/日志挪出 C 盘、换到别的盘或目录时调用。切换结果写在稳定位置指针（$DSH_HOME/storages/meow-memory-home.json），跨重启仍生效。
- memory_home.param.target: 目标位置。三选一传预设标记：default=系统用户主目录（默认）、dsh-storage=DSH 根目录 storages 下的 meow-memory、plugin-root=插件本体根目录下的 storage；或传一个绝对路径。不传=只查看当前状态，不做任何修改。
- memory_home.out.note: 切换/查看结果：当前或新的目录位置、搬移的文件数、旧目录的处置提示。
```
## 4.3 占位符清单：每个 `{xxx}` 由谁填、缺了会怎样

全仓只有两种替换入口：整段的 `resolveSlotText` 与键值的`fillTemplate(keyedValue(...), params)`。占位符因此分两类——**槽位级**（在`system-guide`/`reflect`/`dream-*`/`welcome-guide`/`first-create-notice` 里）与**labels 值内**（10 个键的值里带占位符）。tools.md 的 48 个值里没有任何 `{xxx}`。

### 4.3.1 槽位级占位符（8 个槽位，共 9 个不同名字）

| # | 槽位 | 占位符 | 传入点 | 实际取值 | 缺省 / 空值表现 | `SLOT_PARAMS` |
|---|------|--------|--------|----------|------------------|---------------|
| 1 | `reflect` | `{projectList}` | `reflect.ts:126` | `projectNamesText(db.listProjectNames())`——库内全部项目名（`/` 连接，见 labels 侧无该项目时改走 `reflect.noProjects`） | 必填校验：不传 → throw `槽位 reflect 缺少必需占位符 {projectList}`。库内**零项目**时不渲染本模板，改用 `keyedValue('labels','reflect.noProjects')`（`reflect.ts:133`），所以空串永远进不了模板 | ✅ |
| 2 | `dream-header` | `{timestamp}` | `dream.ts:191` | 本轮开始时刻的人类可读时间（按 `dream.timeZone`，默认 `Asia/Shanghai`） | 必填；空串会渲染出「当前时间：（空）」 | ✅ |
| 3 | `dream-header` | `{idx}` | `dream.ts:191` | 组序号，**1 基**（`String(idx + 1)`，`dream.ts:193`）——与 `{groupMarker}` 里的 `idx+1` 同源 | 必填 | ✅ |
| 4 | `dream-header` | `{total}` | `dream.ts:191` | 本轮总组数 `rounds.length` | 必填 | ✅ |
| 5 | `dream-header` | `{roundKind}` | `dream.ts:191` | 轮类型中文名，取自 labels `dream.round.atomic` / `dream.round.topic` / `dream.round.project-summary`（「原子记忆条目」「topic记忆条目」「项目总结」） | 必填；若 labels 缺这三个键 → 在 `dream.ts:183` 的 `lbl` 处 throw | ✅ |
| 6 | `dream-atomic` | `{list}` | `dream.ts:213` | `listBlock`（`dream.ts:212`）：有组时是 `\n\n` + 各组 `【project：名】` 与逐条 `[归属] [id] [时间] 关于：关键词` 行（组间空行）；空轮时是 `\n` + `dream.topic.empty` 那句提示。**值自带前导换行**，所以模板里 `{list}` 前面不必再补空行 | **未登记校验**（D4）：不传则模板里留下字面 `{list}`，模型会看到「{list}」而不是清单 | ❌ |
| 7 | `dream-atomic` | `{groupMarker}` | `dream.ts:213` | `dream.ts:187` 拼的组标记：`` `[meow-dream-group ${idx+1}/${rounds.length} ${lbl('dream.round.'+kind)}]` ``，例 `[meow-dream-group 2/4 原子记忆条目]` | **未登记校验**：不传则字面残留。客户端靠 AI 终稿首行是否携带该标记来切分终稿（`client-client.ts:361` 注释），缺了会静默降级为「切不动」，不报错 | ❌ |
| 8 | `dream-topic` | `{list}` | `dream.ts:213` | 同 6，`topic` 分支的清单块 | 必填 | ✅ |
| 9 | `dream-topic` | `{groupMarker}` | `dream.ts:213` | 同 7 | **未登记校验** | ❌ |
| 10 | `dream-project-summary` | `{projects}` | `dream.ts:201` | `(round.projects ?? []).join('、')`——本轮要总结的项目名，中文顿号连接 | 必填，且**只判键存在**：`round.projects` 为空数组时传的是空串 `''`，校验通过，渲染成「涉及项目：」（句子断口） | ✅（值可为空） |
| 11 | `dream-project-summary` | `{groupMarker}` | `dream.ts:201` | 同 7 | **未登记校验** | ❌ |
| 12 | `welcome-guide` | `{homePath}` | `index.ts:1597` | `homedir()`——平台用户主目录（注意：**不是** `activeHomeDir()`，不一定是记忆库实际所在目录） | 必填 | ✅ |
| 13 | `first-create-notice` | `{dbPath}` | `index.ts:1572` | `join(ws, resolved.projectDir, 'memory.db')`——本次会话工作区下的库文件绝对路径 | **未登记校验**（D4）：不传则留字面 `{dbPath}` | ❌ |
| — | `first-create-notice` | （`homePath`） | `index.ts:1572` | 同 12 的值，**但模板里没有 `{homePath}`** | 冗余传参，无副作用（`fillTemplate` 只遍历 params，模板里没有的键不会被用到） | — |
| — | `system-guide` / `external-memory-notice` | 无 | — | — | — | — |

`dream-header` 是唯一「4 个占位符全登记」的槽位，也是校验最严的一份——因为它是 dream子代理任务书的开头，缺任何一个都会让「第几组 / 共几组 / 什么类型」失锚，子代理会重复处理同一组或漏组。

### 4.3.2 labels 值内的占位符（6 个名字，分布在 10 个键）

| 键 | 占位符 | 传入点 | 取值 / 说明 |
|----|--------|--------|-------------|
| `inject.sectionFormat` | `{label}` | `inject.ts:265`、`inject.ts:291`（`lbl('inject.sectionFormat', { label })`） | 段名，本身又来自 `lbl('inject.aboutYou' / 'aboutUser' / 'rules' / 'guide')`——**两级文案套用**：先取段名，再套进 `【{label}】` |
| `inject.guideProjects` | `{list}` | `inject.ts:294` | `projectNames.map(...).join(' / ')`，按 `titleMax`（默认 40）截断后加省略号 |
| `dream.groupHeader` | `{name}` | `dream.ts:208` | 组内项目名；`无项目` 时不用这个键，改用 `dream.groupUnlabeled`（无占位符） |
| `project.header` | `{name}` | `inject.ts:419` | `memory_project` 输出的项目段落标题 |
| `project.empty` | `{name}` | `tools.ts:850` | 该项目无条目时的整段提示 |
| `time.minutes` / `time.hours` / `time.days` | `{n}` | `db.ts:51` / `:52` / `:53` | `String(Math.floor(diff / 单位))`；`< 60s` 走 `time.justNow`，`< 1min` 之外还有 `< 30 天` 用 `time.days`，超 30 天直接输出 `YYYY-MM-DD` |
| `remember.error.project` | `{global}` | `tools.ts:247` | `globalProjectMarker()`——zh 下是「全局」，en 下是 `global`。这是全仓唯一「文案里的变量本身也是文案」的键（见 §4.6 D14） |
| `remember.error.keywordsEmpty` | `{received}` | `tools.ts:257` | `describeArg(parsed.keywords)`，形如 `string("xxx")` / `array(3)` / `null`；`$` 序列靠 `fillTemplate` 的函数式替换保命（§4.1.5） |

### 4.3.3 空值与缺失的四种表现（按严重度）

1. **throw**（最好是坏）：`SLOT_PARAMS` 登记的整段占位符、`keyedValue` 的键缺失、
   labels 里动态拼的 `project.section.<sub>` 缺一个。错误直达调用栈，用户看到工具报错。
2. **字面残留**（最阴）：未登记校验的 `{list}` / `{dbPath}` 原样留在文案里，模型读到
   一段带花括号的句子，仍会照常干活——只是它不知道该整理哪几条、该去哪个路径看库。
   这类问题不会出现在日志里，只能靠人眼看注入内容。
3. **空串断口**：键存在但值为空（`{projects: ''}` 过了 `in` 校验）。句子变成
   「涉及项目：」「（收到 ）」这类半截话。
4. **冗余参数**：传了但模板没用（`homePath` 给 `first-create-notice`）。完全无害，
   但会让维护者以为模板里有这个占位符。

### 4.3.4 占位符与 `\_` 反转义的相互作用

`readSlotFile` 先剥尾部空白、再做 `\_`→`_` 替换，**然后**才 `fillTemplate`。所以：

- 参数值里的 `\_` **不会**被反转义（替换发生在读盘阶段，参数是后填的）。
  传 `{dbPath: 'C:\a\_b\memory.db'}` 会原样输出 `\_`。
- 模板作者若想在占位符旁边写字面反斜杠，必须写 `\\_`（§4.1.4）。
- `fillTemplate` 不做任何反转义，也不认 `\{`——想在文案里输出字面 `{`，只能保证它不构成
  一个完整的 `{key}` 形态。
## 4.4 三语对照：zh / en / pt-br

三个语言包目录结构完全同构：11 个同名文件。但「同构」只保证**键能对上**，不保证**规格一样**。这一节把差异分成三级：键集差异（致命）、语义差异（实质不同）、行文差异（翻译腔/单位）。

### 4.4.1 总表

| 槽位 | zh 行/字符 | en 行 | pt-br 行 | 差异等级 | 一句话 |
|------|-----------:|------:|---------:|----------|--------|
| `system-guide` | 118 / 3396 | 120 | 120 | **语义** | en/pt-br 多两条英文分词细则；`fact` 上限换了单位；全局标记换了字面值 |
| `reflect` | 30 / 998 | 31 | 31 | **语义** | en/pt-br 在 keywords 段多一条 stemming+stopword |
| `dream-header` | 9 / 252 | 9 | 9 | 翻译 | 逐行对应 |
| `dream-atomic` | 30 / 1948 | 30 | 30 | **语义** | 第 9 条内嵌了分词器说明 |
| `dream-topic` | 22 / 1170 | 22 | 22 | 翻译 | 逐行对应 |
| `dream-project-summary` | 18 / 1003 | 12 | 12 | **语义（大幅删减）** | en/pt-br 把 10 条压成 6 条，丢掉字数上限与目录分层 |
| `welcome-guide` | 12 / 613 | 12 | 12 | **语义冲突** | zh：分词与语言无关；en：条目必须与分词器同语言 |
| `first-create-notice` | 8 / 292 | 8 | 8 | **未翻译** | 三语文件 SHA256 完全相同（en/pt-br 目录里放的是中文文件） |
| `external-memory-notice` | 8 / 366 | 8 | 8 | 翻译 | 逐行对应 |
| `labels` | 52 行 / 50 键 | 50 键 | 50 键 | 键集一致 | 键名一一对应，缺/多均为 0 |
| `tools` | 74 行 / 48 键 | 48 键 | 48 键 | 键集一致 + 4 处语义 | 键名一一对应；单位、全局标记、示例项目名不同 |
| **合计** | **381 行 / 17668 字符 / 36781 字节** | 378 行 / 39251 字符 / 39738 字节 | 378 行 / 42852 字符 / 44422 字节 | | en +2 行，pt-br 最长（葡语展开） |

「同一份模板在 en 与 pt-br 行数完全相同」这件事本身是个信号：pt-br 是从 en **机械翻译**来的（连 en 新增的两条分词细则都照搬），而不是从 zh 独立成文。§4.4.7 与 §4.4.8 会看到机械翻译留下的两类硬伤：语义冲突与漏译。

### 4.4.2 段落级对照：`system-guide`

zh 是「一、记忆数据总览 / 二、你能用的记忆工具 / 三、记忆写作准则」三段。en 同样是三段（`[Memory system] meow-memory gives you cross-session memory.` 开头，第 7 行 level 定义，第 94 行 keywords 段，第 118-119 行 project 段），段序、条数、编号全部一一对应。差异只有三处，但三处都不是修辞：

| # | zh 原文位置 | en 原文 | 性质 |
|---|-------------|---------|------|
| 1 | `fact = 细碎的小事实（一句话直陈 ≤60 字）`（zh:8） | `fact = small atomic facts (one plain sentence, ≤30 words)`（en:8） | **单位不同**：60 个汉字 vs 30 个英文词。中文 60 字的信息量大致相当于英文 30–45 词，所以这是「近似对齐」而不是「等值换算」。中英混写的库里，同一条 fact 会得到两种红线的判定 |
| 2 | keywords 准则段**只有 6 条**（zh:94-99） | 多出两条：`Write keywords in their plain dictionary form — the tokenizer stems English words (running/ran -> run, caches -> cach), so a singular noun already matches its plural. Don't burn slots on both forms; spend them on distinct concepts instead.`（en:99）与 `Skip stopwords (the, and, is, with, ...) — the tokenizer drops them, so they retrieve nothing.`（en:100） | **能力差异**：这两条只有英文有意义（`normalizeEn` 只对 `lang==='en'` 生效，见 §4.6 D6）。zh 包里没写，因为中文侧确实没有 stemming 与 stopword 这回事——这是**按语言分叉的规格**，不是漏译 |
| 3 | `project 填"全局"`（zh:7、zh:116） | `take project "global"`（en:7）、`set project to "global"`（en:118） | **字面值不同，且与代码耦合**：`globalProjectMarker()` 读 labels 的 `project.global` 决定当前语言的标记字面值（zh=`全局`、en=`global`），`isGlobalProject` 同时认 `全局`/`global`/当前语言写法三种（`db.ts:93-99`）。所以这一处三语差异是**必须**的。但 system-guide 里的「全局」是**写死的正文**，不随 labels 变——覆盖层只改 labels 不改 system-guide 时，两处字面值会不一致（D14） |

### 4.4.3 段落级对照：`tools`（48 键）

48 个键名三语完全一致（`<tool>.description` / `.param.*` / `.out.*`），所以**不会因为换语言而缺键 throw**。差异集中在 4 个键的值里：

| 键 | zh | en | pt-br |
|----|----|----|-------|
| `memory_remember.param.content` | `fact/lesson 一句话 ≤60 字；topic ≤300 字` | `one sentence <=30 words; topic <=180 words` | 同 en 结构（`<=30 palavras` / `<=180 palavras`） |
| `memory_remember.param.project` | `全局适用的信息填"全局"` | `use "global" for globally applicable information` | 同 en |
| `memory_remember.param.keywords` | `不传则自动 bigram 提取` | `auto bigram extraction when omitted`（同义） | 同 en |
| `memory_remember.param.description`（示例项目名） | `项目名如 femo/meow-memory/meow-eyes/dsh` | `e.g. femo/meow-memory/meow-eyes/dsh` | **`femwa/meow-memory/meow-eyes/dsh`**；另一处 `"dsh,femwa"` |

pt-br 把用户的真实项目名 `femo` 拼成了 `femwa`（`tools.md` 第 6、9、23 行共 3 处，en 与 zh 都是 `femo`）。这不是排版错误——`memory_remember.param.project` 的示例是模型「照抄」的模板，葡语用户写出的 project 字段会带一个不存在的项目名，然后那个项目会真的在 `projectList` 里长出来，`memory_project` 也会为它建一个空段落。**示例值也是规格的一部分。**

另一处值得一提的行文差异：`memory_remember.description` 在 zh 里是一整行 500 余字的长句（参数、level 分类、铁律、去重、成功回执五件事挤在一行），en/pt-br 同样是单行超长句，只是更啰嗦（英文天然长 20–30%）。这行是模型读工具定义时最先看到的东西，密度过高导致模型只会记住开头与结尾（§4.5.2 分析）。

### 4.4.4 段落级对照：`reflect`

zh 30 行、en 31 行。段序：

1. 标题 + 「回顾聊天历史」（zh 2 行 / en 2 行）
2. `[1]` 上次反思以来有没有新东西要记：`{projectList}` 在段首句里（zh / en 同位置）
3. `[2]` 回看本上下文注入过的记忆、判断要不要更新（4 小条：过时 → 改；错/误导 → 改或
   archived；todo/topic 完成 → stale；注入时机不合理 → 关键词不准）
4. `[3]` 写作通用要求（写作规则在 system prompt、keywords 标准、最后一问「没事就说
   no memory needed」）
5. 结尾固定句「一轮可调用多个工具…」

差异只有一条：en 在 `[3]` 的 keywords 段多一行`Plain dictionary form: the tokenizer stems English words, so a singular noun already matches its plural; skip stopwords, they retrieve nothing.`（en:28，pt-br:28 同位置）。这与 `system-guide` 的第 2 处差异是**同一件事在两份模板里各写一遍**——说明作者知道这条对英文检索至关重要，重要到要在两个入口重复。zh 两份都没有对应句。

### 4.4.5 段落级对照：`dream-atomic`

zh 30 行含 14 条带编号的核查项 + 【归档豁免】+ 结尾两句行为约束。en 30 行，**第 9 条（keywords）内嵌了分词器说明**：

> `Don't use the project name as a keyword; use words specific to the entry. Prefer core entities, the semantic center, proper nouns. Plain dictionary form — the tokenizer stems English words, so a singular noun already matches its plural, and stopwords retrieve nothing. 8-13 of them.`（en:15）

也就是说 en 的 14 条里，第 9 条比 zh 多出「dictionary form / stemming / stopword」三层信息，但仍压在同一行——这是**信息密度换行数**的取舍：作者不愿为一条语言特性多开一行，代价是这条最容易在长段落里被模型忽略（§4.6 D11）。

en 还有两处值得对照的段落（zh 对应位置意思相同，措辞更松）：

- 第 7 条 importance 复核：`don't mark things important lightly — work-in-progress entries are usually 1, at most 2; only something serious deserves 3`（en:13）。这句在 zh 里是「返工条目一般是 1，最多 2」的语气，en 加了 `at most` 后更硬。
- 结尾段（en:21）：`The first turn injects only: soul / user / global rules (importance>=2). To get something into the first turn: …`——这条把「首轮注入什么」讲成了可操作的目标，zh 的对应段落是解释性的。**这是 en 唯一一处比 zh 更有执行性的地方**，也说明 en 包不是纯翻译，有作者后来补的经验。

### 4.4.6 `dream-project-summary`：被砍掉的一半

zh 18 行 11 条，en 12 行 6 条。en 的 6 条是：可能啰嗦要压缩 / 写几条你自己判断 /这将成为项目的长期记忆（讲 stakes）/ 逐条写、选对子类、8-13 关键词 / 完成后归档被替代的旧条目（含「decisions 只有在结论真的被吸收后才归档」的例外）/ 结尾带 `{groupMarker}`、不要调其他工具。

被 en **丢掉**或压缩掉的内容（zh 有，en 无或只剩半句）：

1. 「总长度应在 5000 字以下」这类**量化上限**——en 只剩「如果太啰嗦就压缩」的定性判断
   （`If it really is bloated, you must condense it into new, tighter entries`，en:5）；
2. 项目记忆的**目录/架构索引**要求（把 path、模块结构写进 structure 子类）；
3. 「近期完成的放前面、远期结论归档」这类**时序分层**；
4. 其余被 11 条压 6 条时并掉的分辨条目（子类之间的取舍细则）。

前三项都不是修辞，而是直接决定 summary 的信息结构。英文用户拿到的是一份「写短点、讲清楚、归档旧的」的宽松指令，中文用户拿到的是一份带字数与目录结构的规格书。同一份dream 结果，两种语言的产出形态会明显不同（§4.6 D9）。pt-br 与 en 完全同步（12 行、同样 6 条），所以这不是「en 落后一版」，而是**en 被当作基准、zh 是超集**——与「zh 是 DEFAULT_LANG 兜底语言」的直觉相反。

### 4.4.7 `welcome-guide`：同一件事的两种相反说法

这是三语里唯一一处**语义直接冲突**的地方，而且冲突的是检索机制这种基础事实。

- zh 版本的立场：BM25 分词自 v0.20.0 起**与语言无关**，任何语种的条目都能被检索到，
  所以选语言主要是为了**文案与注入块的语言一致**。
- en 版本第 4 行原文：

  > `One step is left: the plugin needs to know which language the user normally speaks to you in. Memory entries must be in the same language as the BM25 tokenizer, otherwise keyword retrieval hits far less often — so getting this right matters.`（en:4）

  pt-br 在这一行是它的直译（同样是 `devem estar no mesmo idioma do tokenizador BM25`）。

代码事实（`bm25.ts:47-82`）：分词主干**语言无关**——CJK 走相邻 bigram、字母数字走整词
+ 小写，`lang` 只用于一个钩子：`return lang === 'en' ? normalizeEn(out) : out`（`bm25.ts:81`）。
`normalizeEn` 做停用词过滤 + Porter 词干（`bm25.ts:113` 起）。所以：

- zh 的说法**基本正确**（主干无关），但漏掉了 en 分支的归一化；
- en 的说法**方向对、理由错**：真正决定「命中率」的不是「条目语言是否等于分词器语言」，
  而是「查询与条目是否落在同一个 token 空间」——中文条目 + 英文查询，bigram 与 word
  两套 token 天然不重叠，命中为 0；这跟 stemmer 没关系，也不是「far less often」而是
  「几乎为零」。反过来，英文条目 + 英文查询在 `lang=zh` 下也能命中（只是没有 stemming，
  单复数不合并）。

一句话：**两份文案各说对了一半，而它们互相矛盾**。用户按 zh 的理解写中文条目、又切到en 语言包工作，就同时吃到两套说法。

### 4.4.8 `first-create-notice`：三语逐字节相同

审计（SHA256 比对）结果：`zh/first-create-notice.md`、`en/first-create-notice.md`、`pt-br/first-create-notice.md` 三者哈希完全一致（8 行 / 292 字符 / 655 字节），即 en 与 pt-br 目录下放的是**未翻译的中文文件**。这是 11 个槽位里唯一一个三语完全相同的文件，也是唯一一个明显的**漏译**（§4.6 D10）。

影响面：非中文用户在库第一次创建时会收到一段中文提示。工具描述与 system-guide 都是英文，唯独这条提示是中文——语气断裂在这里最明显。

### 4.4.9 键集与占位符审计结论

| 审计项 | 结果 |
|--------|------|
| `labels` 键数 | zh 50 / en 50 / pt-br 50，**缺/多均为 0** |
| `tools` 键数 | zh 48 / en 48 / pt-br 48，**缺/多均为 0** |
| 整段槽位占位符集合 | 三语完全一致（同一槽位出现的 `{xxx}` 名字相同） |
| labels 值内占位符 | 三语一致（`{label}` `{list}` `{name}` `{n}` `{global}` `{received}`） |
| 三语完全相同的文件 | 仅 `first-create-notice.md` |
| 因缺键触发回退/throw 的风险 | **内置三语为 0**；覆盖层可制造（只写一半的 `labels.md`） |

审计脚本：`.analysis\tmp\prompts-audit.cjs`（逐槽位 bytes/chars/lines、占位符集合、键集diff、labels 值内占位符、三语哈希）。结论：**内置语言包在「结构」上是齐的**，差异全部落在「规格」与「语义」上——这正是最难被工具发现的一类不一致。

### 4.4.10 小结：语言包不是翻译层，是分叉的规格书

把三语差异按「谁更严」排一下，会得到一个反直觉的结论：

- `system-guide`：en 更严（多两条关键词规则），zh 更松；
- `tools`：zh 更严（`topic ≤300 字` vs `<=180 words` 的实际容量），en 更松；
- `dream-project-summary`：zh 是超集（多 4 项结构要求），en 是子集；
- `welcome-guide`：zh 与 en 互斥；
- `first-create-notice`：en 根本不存在（漏译）。

也就是说，**换语言会换掉模型遵守的规格**，不只是换措辞。一个跨语言协作的团队（中文用户
+ 英文 repo）会看到同一个模型在不同语言下表现出不同的记忆写作习惯——这不是模型不稳定，
是 prompt 规格本身分叉了。
## 4.5 文案的设计意图：这 17668 个字符在解决什么问题

prompt 文案在 meow-memory 里不是「说明书」，是**行为规训装置**。它要解决的问题可以概括成三句：让模型肯写、写得对、写得动。这一节按槽位拆开看它是怎么做到的。

### 4.5.1 `system-guide`：七层记忆的分类纪律

`system-guide.md` 的第一段就是全系统的分类法（zh:4-17）。七层不是按「重要性」分的，而是按**注入时机**和**生命周期**分的——这是理解整份文案的钥匙：

| 层 | 定义里的关键句 | 注入时机（代码事实） | 为什么单独设一层 |
|----|----------------|----------------------|------------------|
| `soul` | 「关于 AI 自身」 | 首轮注入（active 全量，`inject.ts:280` 之前） | 身份类信息必须每次都在，否则人格漂移 |
| `user` | 「用户基本信息…**每 session 注入，所以不要太冗杂，只记最重要的**」 | 首轮注入 | 这句是全篇唯一一处「因为要注入，所以要短」的显式因果——**注入预算决定了写作上限** |
| `rules` | 「全局准则 project 填"全局"，项目特定准则填 project 参数」 | 首轮只注入 `isGlobalScope && importance>=2`（`inject.ts:280`）；项目准则走 `memory_project` | 同一层承载两种注入路径，靠 `project` 字段分流；`importance>=2` 是硬门槛 |
| `fact` | 「一句话直陈 ≤60 字」 | 仅检索命中 | 原子性靠字数上限强制 |
| `lesson` | 「你学到的，你的经验」 | 仅检索命中 | 与 fact 的区别是**归因**（我错在哪），不是长度 |
| `topic` | 「描述一件事的前因后果…在事情有发展变化时可更新」 | 仅检索命中 | 唯一允许长文本、允许被反复改写的层 |
| `project` | 6 个子类（overview/structure/decisions/quotes/ops/todo） | `memory_project` 取回，整段按子类分组 | 子类即「检索时的固定槽位」，让模型不必自己组织结构 |

三条设计痕迹值得单独说：

1. **层级定义里塞了「怎么用」而不是「是什么」**。`rules` 那行不讲「规则是什么」，直接讲
   「project 填什么、注入到哪」；`project` 的 6 个子类不讲「什么是 decisions」，直接讲
   「重要的设计决策存入这里」。这是给**要执行**的读者写的，不是给要理解分类学的读者写的。
2. **第 3 段（注入说明，zh:27-32）是全篇最重要的三句**：注入是自动的、注入内容**仅供参考**、
   冲突以最新为准。这三句的作用是给模型一个「不必照做」的授权——否则模型会把注入的记忆
   当成硬指令，出现过时记忆盖掉用户当前意图的事故。
3. **第 2 段（结构要求，zh:19-25）把「拆分」写成硬要求**：「如果事实繁多，应分为多条记忆」
   「发现某条记忆涉及信息太多，应主动将其拆分」。这是对 `remember` 只写一条的补偿——
   模型天然倾向于把一切塞进一条长记忆，这段是反向压力。

### 4.5.2 `tools`：把「怎么调」写成硬规则

`tools.md` 的 48 个键里，真正承担规训作用的是 5 句话。它们都不是参数说明，而是**行为约束**，而且都被写进了 `description`（模型一定会读的那一行），不是 `param` 里（可能被 schema 折叠）：

| 规则 | 原文（zh） | 位置 | 意图 |
|------|------------|------|------|
| 原话保留 | 「**铁律**：用户介绍项目设计思路/框架/决策理由时，content 必须保留用户原话措辞，不要转述总结。」 | `memory_remember.description` | 转述会丢「用户的潜在逻辑」。作者用「铁律」两个字把它从建议升格成禁令，并解释理由（原话里包含用户的潜在逻辑，很珍贵——`system-guide` zh:90 同款表述） |
| 去重语义 | 「与已有条目高度重复会**自动合并**（更新而非新增）。调用成功后工具会返回确认，无需重复调用本工具。」 | 同上 | 同时压掉两个坏习惯：重复写、写完再确认一遍 |
| 检索构成 | 「默认 top 10 = 前 5 条按相关度**无脑取**（不排除任何记忆，包括已注入/已检索/本 session 建立的）+ 后 5 条从后续排名**绕开**已注入/已检索的记忆补齐（保证新信息）。」 | `memory_search.description` | 这是全仓最精确的一段文案，精确到与代码逐条对应（`tools.ts:482-491`，见 §4.6 D0）。目的是让模型知道「为什么第二次搜会给出不一样的结果」，避免它以为检索不稳定 |
| 范围与排序 | 「默认搜索范围=fact+lesson+topic+rules」「返回按相关度取 top-k 后按记忆时间戳重排（旧→新，供判断发展过程与新旧冲突）」 | 同上 | 「旧→新」与 system-guide 的「冲突以最新为准」配合：**排序给时间轴，结论给最新** |
| 门槛与逃生 | 「8-13 个检索关键词」；`k` 上限 50；`content_max` 0=全文 | `remember` / `search` | 8-13 是唯一被重复三次的数字（system-guide:40、:96，tools:6、:14），说明作者认为它是命门 |

另外三处**语气设计**值得注意：

- 错误文案全部写成「可执行的下一步」而不是「你错了」：
  `memory_remember: keywords 参数必填——请总结 8-13 个内容关键词供检索（不要用项目名当关键词），请补充后重试`
  （`labels.md` 第 50 行）。每条 error 都是「指出缺什么 + 给标准 + 让重试」，模型读到后
  的下一步动作是明确的，不会停下来道歉。
- `memory_search.description` 明确禁止一种调用：「想浏览某项目全貌请用 `memory_project`
  （不需要 query），**不要用空 query 调本工具**」。这是在拦一个高频误用（空 query 检索
  等于全表扫描，既慢又吵）。
- `memory_project.description` 写的是「`project` 参数必填：**你要看哪个项目的信息？**
  不传会报错，先想清楚项目名再调用」——用设问句把参数要求变成一次自检。

### 4.5.3 `reflect`：让模型愿意承认「没什么可记」

反思类 prompt 最大的失败模式不是写错，是**不写**：模型倾向于回一句「一切正常」。`reflect.md` 用四层结构对抗这件事：

1. **先卸责**：开头不要求产出，只要求「回顾聊天历史」。第 1 问的措辞是
   「有没有**新的**值得跨会话记住的东西」——把门槛设成「发现」而不是「总结」。
2. **把「该写什么」拆成互斥清单**：项目要不要新增 / 有没有被纠正或表扬 / 有没有偏好、
   准则、事实。清单化的作用是**降低判断成本**：模型只要逐条比对，不用自己想标准。
3. **给「更新」同等的地位**：`[2]` 整段讲「回看已经注入的记忆，判断要不要改」。
   这一段的真正意图是**把反思从「追加」变成「维护」**——否则库只增不改，三个月后全是
   过时条目（`system-guide` zh:91 那句「不可以允许错误或过时的记忆内容保持 active 状态」
   是同一诉求的强硬版）。
4. **留逃生门**：`[3]` 最后一条「如果你觉得没有什么重要的、也没有什么要新增或更新的，
   就回一句『无需记忆』，并且完全不调用任何工具」。这句话是整份模板里最关键的一句：
   它把「不写」从失败变成**合法答案**，从而消除了模型「必须产出点什么」的压力。
   没有这句，反思会稳定产出低质量记忆。

结尾的「一轮可调用多个工具，请你尽量在一次输出中完成本任务所有的工具调用」是**降摩擦**：反思往往要写 3–5 条，如果模型以为一轮只能调一个工具，它会写一条就收尾。

### 4.5.4 三份 dream 模板：怎么让它「改」而不是「重写」

dream 是后台整理任务（空闲 3 小时后自动触发，`defaults.ts` 的 `idleMinutes: 180`）。它的风险与 reflect 相反：**模型会把整理当成重写**，把 5 条压成 1 条、把细节抹平。三份模板各管一段，合起来是一条「只许改、不许重写」的流水线：

**（一）`dream-header` 负责锚定。** 9 行里做了四件事：给封存时间戳（`{timestamp}`）、预先反驳「记忆与我所知冲突」这种情况（「如果其他窗口在此时间戳之后有新进展，你是不知道的。所以如果遇到记忆和你所知的上下文冲突，你需要根据时间戳来判断，是那条记忆错了，还是你信息落后了」）、给时间戳规则（「所有展示给你的时间戳，都是那条记忆的最后更新时间戳」+「『几小时前』这种相对时间戳其实一直在变，不值得参考。此时你需要看的是绝对时间戳」）、最后一行才是组号与组类型（`第 {idx}/{total} 组 - {roundKind}`）。

锚定的意义在于：整理任务是一次**跨时间的重写**。模型手上是一段很长的完整上下文，它看到的「几小时前」是相对自己而言的，而记忆里的时间戳是绝对的——不把这两套时间观对齐，它会把三个月前的 decisions 判成「刚才写的」，或者把刚发生的进展判成陈旧。**这一段的作用不是告知时间，是教模型怎么用时间做仲裁**，也是全仓唯一一处「元认知」型文案。

**（二）`dream-atomic` 负责分类决策。** 14 条核查项不是「检查清单」，是**决策树**：每条都是「X 吗？→ 那就做 Y」的形式（`status=stale` / `status=archived` / 改 importance /改 keywords / 改 project）。它刻意不写「请优化这些记忆」这种开放式指令，因为开放式指令必然导向重写。第 14 条【归档豁免】是整份里最精细的一条：

> 归档豁免：`decisions` / `rules` / 长期结论类条目，**没有后继证据时不要归档**——
> 它们不是「过时」，只是「暂时没被引用」。

这条豁免的存在说明作者踩过坑：模型会把「三个月没动过的 decisions」当成垃圾清掉，而项目决策恰恰是最该长期保留的东西。

**（三）`dream-project-summary` 负责压缩。** 它把「项目总结」写成一条**带刹车**的压缩流水线，11 条里三个动作：

- **先给上限**：「`memory_project` 返回的内容太多太长了。总长度应在 5000 字以下。」——这是
  全仓唯一的量化长度上限，而且落在**项目层**（最容易被写成长篇的层）。
- **再给压缩方式**：「归档过时或不重要的旧条目，或者把很多旧条目总结抽象为一两条精简的
  新条目。（用 `memory_remember` 新建，`level=project`）」——注意它是「归档 or 抽象成新条目」
  的二选一，不是「重写全部」。
- **最后给保留清单**：第 5–8 条把「该留什么」拆成四档——留（这个项目干什么、概况、重要的
  架构与设计理念、**项目目录架构与 path 索引**）、留少量细节（手头正在做、未完成的）、
  一句话带过（近期干完的）、归档（远期干完的，「不要让他们浪费token」）。
  这四档是**时序分层**：越是「正在发生」越留细节，越是「已结束」越压缩。

第 10 条是刹车：「没有被你的总结覆盖、仍有独立价值的条目（例如还没做完的 todo、独特的教训、`decisions` 子类的长期决策）保留不动，**不要为了归档而归档**——`decisions` 条目只有在其结论确实被你的新总结吸收后才归档，没被吸收的长期决策哪怕看起来旧也保留。」与 `dream-atomic` 的第 14 条【归档豁免】是同一道刹车，在两份模板里各写一遍——说明这个坑被踩过不止一次。**先给动作、再给刹车**的顺序很重要：先给动作模型才会动，先给刹车它会什么都不做。

三份模板共同的技巧是「**给动作，不给形容词**」：不说「写得更精炼」，说「压缩成新条目（`memory_remember`, `level=project`）」；不说「清理无用的」，说「`memory_update` 把`status` 设成 `archived`」。dream 子代理没有上下文，只有这份任务书，所以每个动词都必须能直接映射到一次工具调用。

### 4.5.5 三个 notice：三种时机、三种语气

这三份都是一次性提示，但插入位置、触发条件、语气完全不同——它们的差异恰好暴露了「一次性提示」这类文案的设计约束：**说一次，就必须一次说清**。

| 模板 | 触发条件 | 插入位置 | 语气 | 目的 |
|------|----------|----------|------|------|
| `welcome-guide` | `promptLang === undefined` 且未见过（`index.ts:1591`） | 插到**最后一条**用户消息前 | **指令式**，带 ⚠️ 与编号步骤 | 让模型**问用户**要语言，然后写配置。它是一份「让模型去执行的任务」，所以必须有步骤、有反例（「不要看 system prompt / 工具描述 / 文件内容的语言，那些很可能是另一种语言，会误导你」） |
| `first-create-notice` | 会话首条消息 + 库是新建的 + 未见过（`index.ts:1569-1577`） | 插到**首条**用户消息前 | **陈述式**，无步骤、无 ⚠️ | 告知「库建在哪」（`{dbPath}`）。用户/模型都不需要动作，只需要知道路径——所以它最短（293 字符） |
| `external-memory-notice` | 工作区里有非本机创建的 `.dsh-meow`（`trust.ts:94`）且未见过（`index.ts:1486-1500`） | 插到**首条**用户消息前 | **风险告知** | 这个工作区的记忆库来历不明，工具已被暂停。文案要让模型知道「不是你不会用，是它被锁了」，并给出出口（让用户执行 `/meow-trust`） |

三者的共同约束是「只在没见过时出现一次」，所以都不能依赖后续追问，必须自带完整上下文：
- `welcome-guide` 自带「怎么问、问什么、别被什么误导」；
- `first-create-notice` 自带绝对路径（不是相对路径，因为模型不知道 cwd 之后会变）；
- `external-memory-notice` 自带「为什么被锁 + 怎么解锁」。

`welcome-guide` 插在**最后一条**用户消息前而不是首条，是个容易忽略的实现细节：首条消息前的插槽已经被 `first-create-notice` / 注入块占用，所以语言引导只能贴在用户刚说的那句话前面（`index.ts:1591` 附近的注释说明首轮分支已在上方 return）。

### 4.5.6 语气工程：三处刻意的「不礼貌」

文案里有三处不像是「写给用户看的」措辞，都是刻意为之：

1. **「无脑取」「绕开」**（`memory_search.description`）：用口语词描述算法行为，比
   「按相关度取前 5 条」更容易被模型复述给用户，也更难被误解成「去重」。
2. **「不要重复调用本工具」「不要用空 query 调本工具」「不要调用其他工具」**：连续三条
   否定祈使句，针对的是模型三个具体坏习惯（写完再确认、空查询兜底、整理时顺手调别的工具）。
   否定句在这里比肯定句有效，因为它封的是一条具体的退路。
3. **「如果冲突，以最新的为准。时间戳较旧的条目可作为事情发展过程的参考」**（`tools.ts:496`
   的 `BASE_NOTE`，与 system-guide zh:32 同款）：这句不是文案层的，是代码拼在检索结果
   尾部的 note——它跟文案层用同一套措辞，说明作者把「注入内容的元规则」也当成文案在维护。
## 4.6 ⚠ 疑点：模板承诺与代码实现的对账

先给结论：**11 份模板里，能被代码逐条验证的硬规则大多数是真的**——作者不是拍脑袋写的文档。真正的问题集中在两类：一是**文案承诺了代码没有的行为**（模型会照着做，然后发现做不通），二是**同一个规范在三语/两处模板里写法不同**（换语言就换规格）。

### D0 先确认「对得上的」六条（避免把整章读成挑错）

| 模板原文 | 代码 | 结论 |
|----------|------|------|
| 「默认 top 10 = 前 5 条无脑取 + 后 5 条绕开已注入/已检索」 | `blindCount = Math.min(5, k)`；`ranked.slice(0, blindCount)`；`for (const h of ranked.slice(blindCount)) if (seen.has(h.id)) continue`（`tools.ts:482-491`） | ✅ 逐字对应 |
| 「默认 top k = 10，可选 k = 1-50」 | `Math.max(1, Math.min(50, Math.round(kRaw)))`，缺省 10（`tools.ts:449`） | ✅ |
| 「返回按相关度取 top-k 后按记忆时间戳重排（旧→新）」 | `reordered.sort((a,b) => (a.updated_at ?? 0) - (b.updated_at ?? 0))`（`tools.ts:495`） | ✅ |
| 「窗口空闲 3 小时以上自动触发（北京时间峰时 9-12/14-18 及各自前 15 分钟不触发）」 | `idleMinutes: 180`、`suppressWindows` 09:00-12:00 / 14:00-18:00、`suppressLeadMinutes: 15`、`timeZone: 'Asia/Shanghai'`（`defaults.ts:34-42`）；`Date.now() - w.last_event_time < idleMinutes*60_000 → return`（`dream.ts:953`、`:1008`） | ✅ |
| 「首轮注入只注入 soul / user / 全局 rules（importance≥2）」 | `db.list('rules',{status:'active'}).filter(r => isGlobalScope(r.project) && r.importance >= 2)`（`inject.ts:280`） | ✅ |
| 「stale=完结（todo 完成 → stale 视为 done）；archived=删除」 | `status` 枚举与 `filterSearchable` 的 todo 分支 | ✅ 语义一致 |

也就是说：**检索、注入、调度这三块的行为文案是可信的**。下面 14 条是可信之外的部分。

### D1 `memory_find_similar` 的「余弦」与 `remember` 的「高度重复」不是一把尺子

- 文案（`tools.md` 第 38 行）：「按记忆 id 查找内容相似的条目（**bigram 词频向量余弦**）」，
  输出字段还写着「余弦相似度 0-1」（第 42 行）。
- 代码：`memory_find_similar` 走 `bm25.ts:428` 的 `findSimilar()`，内部 `cosine()`
  （`bm25.ts:404`）对 `tokenize()` 出来的 token 向量做余弦——token 既可能是 CJK bigram，
  也可能是整词。**所以「bigram 词频向量」这个描述对中文近似成立、对英文完全不成立**
  （英文走整词），而「余弦」是对的。
- 但 `memory_remember` 的去重用的是另一个函数：`tools.ts:179-187` 的 `similarity(a,b)` 是
  **bigram Jaccard**（`inter / (sa.size + sb.size - inter)`），阈值 `DEDUP_THRESHOLD = 0.8`
  （`tools.ts:189`），命中即合并（`tools.ts:285`）。
- **后果**：模型读到两个「相似度」会以为是同一口径，于是可能出现「find_similar 说 0.6 不像，
  remember 却把它合并了」的行为。文案没有一处提示这两者不同。

### D2 「不传 keywords 则自动 bigram 提取」——这个缺省行为不存在

- 文案（`tools.md` 第 14 行）：「手动指定关键词（反思/dream 轮要求提取 8-13 个内容词；
  **不传则自动 bigram 提取**）」。
- 代码：`required: ['content','project','keywords','importance']`（`tools.ts:198`），
  execute 里 keywords 为空立即 `throw L('remember.error.keywords')` 或
  `L('remember.error.keywordsEmpty',{received})`（`tools.ts:249-258`）。
  `extractKeywords(content, n=10)`（`tools.ts:167`）只在**旧条目迁移**路径用，不在新建路径。
- **后果**：模型若记住「不传会自动提取」，会省掉 keywords 参数 → 直接吃一条报错。
  这条文案描述的是**旧版本行为**（迁移期），没随 `required` 的收紧而更新。

### D3 「8-13 个关键词」是纯口头约定，没有任何校验

- 文案在四处出现：`system-guide` zh:40、zh:96，`tools` 第 6 行、第 14 行，`dream-atomic`
  第 9 条、`reflect` 的 keywords 段。数字固定为 8-13。
- 代码：`normalizeKeywords`（`tools.ts:72-105`）只做「数组 / JSON 数组文本 / 逗号分隔文本 →
  `string[]`」，**不检查数量、不检查长度、不去重、不检查是否含项目名**。
- **后果**：模型传 1 个关键词也能成功写入。写进库的条目在检索时召回面很窄，而用户看不到
  任何提示。这是全章「最像 bug 的设计」：唯一被重复四次的硬数字，代码里一次都没查。

### D4 `SLOT_PARAMS` 漏登记：两个占位符可以静默漏填

登记表（`prompt-loader.ts:74-80`）只覆盖 `reflect` / `dream-header` / `dream-topic` / `dream-project-summary` / `welcome-guide`。而实际含占位符的槽位有 8 个：

| 槽位 | 占位符 | 登记 | 漏填后果 |
|------|--------|------|----------|
| `dream-atomic` | `{list}` `{groupMarker}` | ❌ | 模板里留字面 `{list}`，模型不知道要整理哪几条 |
| `dream-topic` | `{groupMarker}` | 部分 | 组标记丢失 → 客户端切不动终稿（`client-client.ts:361`） |
| `dream-project-summary` | `{groupMarker}` | 部分 | 同上 |
| `first-create-notice` | `{dbPath}` | ❌ | 提示里没有库路径，等于废话 |

- 为什么会漏：`SLOT_PARAMS` 是**手写白名单**，不是「从模板里扫出来的」。新增槽位/新增
  占位符时没有机制强制同步（`SLOTS` 有注释要求「新增文案槽位须同步此清单」，
  `SLOT_PARAMS` 没有类似的强制）。
- 现有调用点都传了值，所以**当前不会触发**；风险在覆盖层——用户改 `dream-atomic.md`
  时写错一个占位符名，不会有任何报错。

### D5 `prompts/README.md` 与代码/实盘三处不符

| README 说法 | 实际 |
|-------------|------|
| 「Slots（9 个）」 | `SLOTS` 有 **11** 项 |
| 「`dream-atomic.md` 无占位符」 | 实盘 zh 版含 `{list}` 与 `{groupMarker}` |
| 覆盖层路径 `<home>/.dsh-meow/prompts/<lang>/` | 代码是 `join(activeHomeDir(),'prompts')`，默认目录由 `home-dir.ts` 决定，且可在设置页切换（`memory_home`），不是硬编码的 `.dsh-meow` |

README 不参与加载，但它**是社区语言包作者唯一的入口文档**。照着它写，会得到一个「少两个槽位、缺一个占位符、放错目录」的语言包。

### D6 「分词器会做 stemming」只在 en 语言包下成立，而 zh 模板说的是反话

- en/pt-br 模板（`system-guide` en:99-100、`reflect` en:28、`dream-atomic` en:15）反复说
  「the tokenizer stems English words」「stopwords retrieve nothing」。
- zh 模板（`welcome-guide`）说的是「BM25 分词自 v0.20.0 起与语言无关，任何语言的条目都能
  被检索到」。
- 代码：`tokenize()` 主干语言无关（CJK → bigram，字母数字 → 整词小写，`bm25.ts:56-80`），
  唯一分叉是最后一行 `return lang === 'en' ? normalizeEn(out) : out`（`bm25.ts:81`）；
  `normalizeEn` 做停用词 + Porter（`bm25.ts:113` 起）。
- **两边各说对一半**：en 的说法只在 `promptLang='en'` 时成立（这也意味着**切语言会改变
  检索行为**，而模板没提这一点）；zh 的说法忽略了 en 分支。真正的机制是「查询与条目是否
  落在同一个 token 空间」，跟 stemming 无关——中文条目 + 英文查询命中为零，是因为
  bigram 与整词两套 token 不重叠，不是因为没有词干还原。
- 这是本章认为**最该修的一处**：它让用户对「换语言会不会影响检索」得到相反的答案。

### D7 三个「全局」：写死的两处 + 可配置的一处

- `labels.md` 的 `project.global`（zh=`全局`，en=`global`）由 `globalProjectMarker()` 读取，
  **按语言缓存**（`db.ts:64-83`），改了要切语言或重启。
- `system-guide` zh:7 / zh:116、`tools` 第 6/9/23 行的「全局」是**模板正文里写死的字面量**，
  不随 labels 变（它们是整段槽位/键值文案，不是占位符）。
- 于是存在三种不一致路径：
  1. 覆盖层把 `labels.md` 的 `project.global` 改成 `全局适用`（或改 en 为 `global-wide`）
     → `isGlobalProject` 认新值，但 `system-guide` 仍教模型写「全局」/`global`；
  2. 切到 en 包 → labels 变 `global`，`system-guide` en 版也写 `global`，一致（这版对齐了）；
  3. 只覆盖 `system-guide.md` 不改 labels → 同理错位。
- 代码侧有兜底：`isGlobalProject` 同时认 `全局`、`global`、当前语言写法三种，容忍大小写与
  首尾空白（`db.ts:93-99`），所以「模型写错」不会让全局条目退化成假项目；但**文案层没有
  任何机制保证三处字面值同步**。

### D8 `dream-atomic` 末两句自相矛盾

文末连续两行：

> 不要调用其他工具。
>
> 一轮可调用多个工具，请你尽量在一次输出中完成本任务所有的工具调用。

`dream-project-summary` 是同样的结构（第 16 行「不要调用其他工具」，第 18 行「一轮可调用多个工具」）。作者的意图大概率是「**只调本任务相关的工具，但可以一次多发**」，但字面读是「别调工具」+「多调工具」。模型对末尾两句的注意力最高，而这两句恰好互相抵消——实践中常见的表现是模型只调一个工具就收尾，或者干脆不调工具直接输出结论。

建议改法（供后续维护参考）：合成一句——「本任务只用 `memory_*` 工具；可以在一轮里同时发多个调用，请一次做完」。

### D9 `dream-project-summary` 三语规格不一致（zh 是超集）

zh 11 条 vs en/pt-br 6 条，zh 独有的四项要求（5000 字上限、项目目录架构与 path 索引、近期/远期时序分层、「已完成的一句话带过」）在 en 里没有对应句。详见 §4.4.6。**后果**：同一份 dream 任务，中文窗口产出的是「带目录索引的分层总结」，英文窗口产出的是「一段概况」。这不是翻译差异，是**产出规格差异**。

### D10 `first-create-notice` 三语同哈希 = 漏译

三个语言包里这个文件 SHA256 完全相同（8 行 / 655 字节），en 与 pt-br 目录下放的是中文原文。详见 §4.4.8。**后果**：非中文用户第一次建库时收到一段中文提示，与周围的英文工具描述、英文 system-guide 语气断裂。

### D11 长段落里的关键约束容易被吃掉（可观测的注意力衰减）

`dream-atomic` 用 1948 字符塞了 14 条核查项 + 归档豁免 + 两句行为约束，`tools.md` 的`memory_remember.description` 用单行 500 余字塞了 5 件事。这两处的共同特征是**关键约束不在开头也不在结尾**：

- 「铁律：保留用户原话」在 `memory_remember.description` 的第 3/4 段（整行中后部）；
- 「8-13 个关键词」在 `dream-atomic` 第 9 条（14 条里偏后）；
- 「归档豁免」在第 14 条（最后一条，但前面已经堆了 13 条同类指令）。

这类位置的约束在长上下文里被遵守的概率明显低于开头/结尾（这是 prompt 工程的常识，也是本仓库把「逃生门」放在 `reflect` 最后一条的原因——作者知道末尾权重高）。**建议**：把铁律、8-13、归档豁免三句前置或重复一次。

### D12 文案里混入了「对人类读者说的话」

`memory_search.description` 里写着「结果构成（**用户拍板**）：默认 top 10 = …」。「用户拍板」是对改代码的人说的话（表示这是产品决议、别乱动），模型读到只会当成一段无关的元信息，占用注意力。同类还有 `labels.md` 顶部注释、`system-guide` 里「（用户拍板2026-08-22）」这类日期戳（出现在 dream 相关注释里）。这些注释在 .md 里本该只出现在`#` 行（解析时忽略），但 `用户拍板` 这一处是在**会被模型读到的值里**。

### D13 `{groupMarker}` 的契约只写在注释里

`groupMarker` 的取值是 `[meow-dream-group 2/4 原子记忆条目]`（`dream.ts:187`），客户端靠「AI 终稿首行是否原样携带它」来切分折叠条（`client-client.ts:361` 的注释）。这条契约在代码注释里写得很清楚，但在**模板层面只是一句「第一行必须原样包含组标记`{groupMarker}`」**——而且三份模板里它都没进 `SLOT_PARAMS`（D4）。如果覆盖层把`{groupMarker}` 删掉或写错位置，客户端不会报错，只会「切不动」：三组产出同条可见，第 2/3 组的产出埋在过渡话里（这正是 issue #95 修过的问题，注释里写了「此前第 2/3 组走steering 不渲染，产出埋没在过渡话里」）。

### D14 同一约束的三语三种口径（汇总）

| 约束 | zh | en | pt-br | 问题 |
|------|----|----|-------|------|
| fact 长度 | ≤60 字 | ≤30 words | ≤30 palavras | 单位不同，非等值换算 |
| topic 长度 | ≤300 字 | <=180 words | <=180 palavras | zh 容量约为 en 的 1.5 倍 |
| 项目总结总长 | ≤5000 字 | （无此约束） | （无此约束） | en 侧没有上限 |
| 全局标记 | 全局 | global | global | 与 labels 耦合，见 D7 |
| 示例项目名 | femo | femo | **femwa** | pt-br 拼错，模型会照抄出一个假项目 |
| 分词与语言 | 无关（任何语言都能检索） | 必须同语言 | 必须同语言 | 互斥，见 D6 |

### 4.6.1 优先级建议（如果要修）

1. **D2 + D3**（keywords 缺省行为与 8-13 无校验）：会直接导致「模型照文案做 → 报错」和
   「写进库的条目召不回」，且改动小（文案删一句 / 校验加一层）。
2. **D6**（分词语言论）：两份模板给出相反答案，用户据此决定「要不要换语言」，影响面最大。
3. **D4 + D13**（占位符与组标记不校验）：当前不触发，但覆盖层一改就静默坏，且坏法不可见。
4. **D8**（末两句自相矛盾）：一句话的修改，收益是 dream 的产出完整度。
5. **D9 / D10 / D14**（三语规格与漏译）：需要翻译工作量，但 pt-br 的 `femwa` 是十分钟能
   改完的。
## 4.7 复现与校验

本章所有数字与结论都可用下面四段脚本复现（只读，不改任何文件）。

### 4.7.1 体量统计（§4.0 表、§4.4.1 表）

```powershell
$root='D:\dsh-home\profiles\desktop\node_modules\meow-memory\lib\prompts'
$slots='system-guide','reflect','dream-header','dream-atomic','dream-topic',
        'dream-project-summary','welcome-guide','first-create-notice',
        'external-memory-notice','labels','tools'
foreach($lang in 'zh','en','pt-br'){
  foreach($s in $slots){
    $p=Join-Path $root "$lang\$s.md"
    $t=[IO.File]::ReadAllText($p).TrimEnd()   # 与 loader 的 /\s+$/ 剥离对齐
    '{0,-6}{1,-24}{2,7}{3,7}{4,5}' -f $lang,$s,(Get-Item $p).Length,$t.Length,($t -split "`n").Count
  }
}
```

### 4.7.2 占位符集合（§4.3）

```powershell
Get-ChildItem "$root\zh\*.md" | ForEach-Object {
  $s=(Get-Content -Raw $_.FullName)
  $ph=[regex]::Matches($s,'\{([A-Za-z][A-Za-z0-9_.-]*)\}') | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique
  '{0}: {1}' -f $_.Name, ($ph -join ', ')
}
```

注意：正则要跳过 `{\"level\":...}` 这类 JSON 示例（所以要求首字符是字母），也要跳过`a. N.` 这类编号（不含花括号，天然不匹配）。

### 4.7.3 三语键集与哈希（§4.4.9）

```powershell
# 键集 diff（labels / tools）
$keys = { param($p) (Get-Content $p | Where-Object { $_ -like '- *: *' } |
          ForEach-Object { ($_ -split ': ')[0].Substring(2) }) }
foreach($s in 'labels','tools'){
  $z=@(& $keys "$root\zh\$s.md"); $e=@(& $keys "$root\en\$s.md")
  "zh=$($z.Count) en=$($e.Count)  仅zh=$(($z|?{$_ -notin $e}) -join ',')  仅en=$(($e|?{$_ -notin $z}) -join ',')"
}
# 三语同哈希
Get-ChildItem $root -Directory | ForEach-Object { $l=$_.Name
  Get-ChildItem "$($_.FullName)\*.md" | ForEach-Object {
    '{0}|{1}|{2}' -f $_, $l, (Get-FileHash $_.FullName -Algorithm SHA256).Hash } } |
  Group-Object { ($_ -split '\|')[2] } | Where-Object Count -gt 1
```

### 4.7.4 关键代码位置索引

| 主题 | 位置 |
|------|------|
| 槽位清单 / 校验表 | `prompt-loader.ts:57-69` / `:74-80` |
| 三级查找与后处理 | `prompt-loader.ts:86-99` |
| 占位符填充 | `prompt-loader.ts:102-106` |
| 键值解析 | `prompt-loader.ts:109-127` |
| 缺占位符 / 缺键 throw | `prompt-loader.ts:134` / `:142` |
| 语言状态 | `prompt-loader.ts:39-54`；`index.ts:1195`、`:849` |
| 覆盖层目录 | `prompt-loader.ts:34-36`（`activeHomeDir()/prompts`） |
| `system-guide` 注入 | `index.ts:130` |
| `reflect` 任务书 | `reflect.ts:126`、`:133` |
| dream 任务书（四槽位） | `dream.ts:187`（组标记）、`:191`、`:201`、`:213` |
| 三个 notice | `index.ts:1490`、`:1572`、`:1597`（触发条件 `:1486`、`:1569`、`:1591`） |
| 工具文案调用 | `tools.ts:19`（`T`）、`:21`（`L`）、`dream.ts:511` |
| labels 框架词 | `inject.ts:256`、`:333`、`:335`、`:419`、`:599`；`db.ts:44`；`tools.ts:850` |
| 检索实现（对账 D0） | `tools.ts:449`、`:482-491`、`:495` |
| 去重实现（对账 D1） | `tools.ts:179-189`、`:285` |
| 分词（对账 D6） | `bm25.ts:56-82`、`:113` |
| 全局标记缓存（对账 D7） | `db.ts:57-109` |

### 4.7.5 本章结论（五条）

1. **文案层是数据，不是文档。** 11 个 .md、17668 个字符、三语完全同构的键集；改一个字符
   就改模型行为，加载器没有校验和、没有版本戳、没有 schema——只有「必需占位符」与
   「缺键 throw」两道运行期断言。
2. **loader 的设计取向是「宁可暴露、绝不静默」。** 函数式 `replaceAll`、缺键 throw、
   必需占位符断言，都是为了不让错误文案悄悄进 prompt。唯一的静默点正好在结构性缺口上：
   `SLOT_PARAMS` 漏登记的两个槽位（D4）。
3. **行为文案的可信度很高。** 检索构成（前 5 + 后 5）、k 范围、时间重排、dream 调度窗口、
   首轮注入口径，五条全部与代码逐条对得上（D0）。这说明这些文案是跟着实现改过的。
4. **失败集中在「承诺了没有的行为」与「三语规格分叉」。** keywords 自动提取（D2）、
   相似度口径（D1）、8-13 无校验（D3）属于前者；dream 总结规格（D9）、分词语言论（D6）、
   pt-br 的 `femwa`（D14）属于后者。前者模型会照着做然后撞墙，后者用户换语言就换规格。
5. **最值得改的一句话是 `welcome-guide` 的分词表述。** 它决定用户「要不要把记忆写成某种
   语言」，而 zh 与 en 给出的答案互斥；真实机制（查询与条目必须落在同一 token 空间）比
   两边都更简单、也更好解释。

### 4.7.6 只读声明

本章全部工作为只读：模板文件、源码副本、README 均未被修改（`lib/prompts/**` 与`meow-memory-src/**` 的 mtime 在本次会话中未变化）。所有中间产物（审计脚本、拼装脚本、分段 .md）都在 `.analysis\tmp\` 下，可随时删除；成品就是本文件`.analysis\deep\04-prompts.md`。

> 版本线索：`prompt-loader.ts` 头部注释写「v0.19.0：prompt 文案外置为数据文件」；
> `bm25.ts` 的切词注释写「v0.20.0 语言无关」。也就是说「文案全部外置」与「分词去语言化」
> 是相邻两个版本的事——`welcome-guide` 与 en 包的三处分歧（D6）大概率就产生在这个过渡期：
> zh 的 welcome-guide 是按 v0.20.0 的新机制改的，en/pt-br 还留着 v0.19.0 的说法。
