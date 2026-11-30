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
