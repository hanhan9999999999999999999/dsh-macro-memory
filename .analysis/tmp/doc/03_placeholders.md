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
