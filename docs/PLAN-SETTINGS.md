# 设置界面改版方案（PLAN-SETTINGS）

> 状态：草案 v1 · 2026-12-04 · 对应插件 0.36.4
> 配套原型：[`docs/proto/settings-preview.html`](proto/settings-preview.html)（单文件、零外链、46 个可编辑字段 + 4 个只读项）
> 本文只谈设置页这一屏。星图面板、注入引擎、检索算法不在范围内。

**一句话**：出厂设置页是 9 组 34 项「一列到底」的 760px 表单，没有导航、没有搜索、错误会静默丢输入、也没有白色档；改版把它做成「左导航 + 右单列」的两栏面板，字段扩到 46 项（新增 12 个真实生效的宿主配置），补上白色高级风与错误反馈，并且**一个字节都不动 `vendor/` 与 `lib/client.js`**。

---

## 0. 一页摘要

| 维度 | 现状 | 改版后 |
| --- | --- | --- |
| 分组 / 字段 | 9 组 34 项，单列直排 | 10 组 46 项 + 1 组只读，左导航跳转 |
| 页宽 | `max-width:760px` | 内容区 940px 上限，左侧 252px 导航 |
| 找到某项 | 滚动 + 肉眼找 | 搜索框（`/` 聚焦）+ 导航计数徽标 |
| 改动可见性 | 顶部一句「已保存」4s 消失 | sticky 页头常驻保存态 + 「N 项已改动」+ 行级微光 |
| 非法输入 | 静默清空草稿，无提示 | 行内红字 + 边框高亮 + 保留用户输入 |
| 时间段 | 单个文本框，解析失败即丢 | 胶囊分段编辑器，逐段报错 |
| 主题 | 只有宿主变量，无白色档 | 深色 / 白色高级风 / 跟随，三档 |
| 字号 | 16 / 13 / 12 / 11 | 20 / 15 / 13 / 12 / 11（仍 5 档，标题与分节拉开层级） |
| 危险操作 | 与普通行同权重 | 独立淡红卡片 + 二次确认 |

**改哪里**：`tools/patch-settings-fields.mjs`（构建期补丁，唯一合法改法）+ `lib/index.js`（新增配置键与 schema）。**不改哪里**：`vendor/**`、`lib/client.js`（产物）、`tools/check-client-bundle.mjs` 的 11 条断言。

---

## 1. 现状盘点

### 1.1 构建链：面板代码是三条流拼出来的

```
vendor/meow-memory/lib/client.js  ──┐
vendor/dsh-memory-nebula/lib/client.js ──┼─► build.mjs（纯文本拼接）─► lib/client.js（产物）
tools/patch-settings-fields.mjs  ──┘                                  190,368 B
```

四条硬事实（改动前必须记住）：

1. `lib/client.js` 是**产物**，190,368 B，直接改会在下次 `npm run build` 时消失，且 `probe-settings` S0 会报「vendor bundle 被手改」。
2. `build.mjs:70` 调 `applySettingsFields(meow)`，真正往面板里塞字段、塞文案、塞样式的是 `tools/patch-settings-fields.mjs`（30,210 B，396 行）。**所有 UI 改动都在这里做**。
3. 该脚本是**锚点式**的：每处 `replace` 都断言「命中次数必须恰好为 1」，少一处或多一处直接抛错终止构建。所以新增补丁也必须自带唯一性断言，不许模糊匹配。
4. `vendor/VENDOR.json` 记录 vendor 三个文件的哈希；改 vendor 会同时踩 S0 的哈希断言。

### 1.2 面板组件结构（行号指 `vendor/meow-memory/lib/client.js`）

| 区域 | 行号 | 说明 |
| --- | --- | --- |
| `resolveSettingsNs(probe)` | 1996 | 猜设置命名空间 |
| `bindSettingsScope(scope, order)` | 2006 | `scope.bind({namespace})`，候选 `macro-memory → dsh-macro-memory → meow-memory` |
| `CSS_ID2` / `CSS2` | 2021 / 2022–2054 | 33 行样式，全部 `.meowmm_set_*` 前缀 |
| `FIELDS` | 2056–2111 | 出厂 7 组 19 项 |
| `parseSuppressWindows` / `serialize` | 2116–2130 | 正则 `^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$`，分隔 `[,，]` |
| `fieldValue` / `inUserLayer` / `draftKey` / `jsonEqual` | 2133–2150 | 值解析与草稿键 |
| `MemorySettingsSection(props)` | 2162–2488 | 组件本体，327 行 |
| `apply2` / `reset` | 2185 / 2229 | 写入 + 「落盘」二次校验（立即比一次、300ms 后再比一次） |
| `softService` / `probeMutationRejection` | 2489 / 2498 | 服务探测 |
| `injectSettingsCss()` | 2539–2549 | **`tag.textContent = CSS2;`（:2548）是唯一注入点** |
| `applySettingsPage(ctx, opts)` | 2550–2601 | 注册 `settings.section` 槽位，`order:35` |

渲染结构（:2467–2487）：`div.meowmm_set_page` → 标题 → 说明 → 可选只读横幅 → saved 文本 → error → 9 个 `div.meowmm_set_card`（每组一张卡，卡内 group 标题 + 字段行）。**没有导航、没有锚点、没有折叠、没有搜索、没有 sticky、没有分区序号。**

### 1.3 字段清单：9 组 34 项

出厂 `FIELDS` 19 项 + 补丁新增 15 项 = **34 项**（补丁 `NEW_FIELDS` 位于 `tools/patch-settings-fields.mjs:29-52`）。

| 组 | 项数 | 字段 | 来源 |
| --- | --- | --- | --- |
| base 基础 | 1 | `enabled` | vendor |
| inject 检索与注入 | 11 | `hitTopK` `titleMax` `injectMaxChars` / `injectFloor` `injectQuestionFloor` `injectBodyMax` `injectSessionBudget` `injectRepeatSim` `injectMarginRatio` `injectReinjectTurns` `injectTurnMaxChars` | 3 vendor + 8 补丁 |
| neighbor 星图邻域 | 6 | `neighborInject` `neighborMax` `neighborChars` `neighborMinScore` `neighborSuspectTurns` `neighborSoloEdge` | 补丁 |
| reflect 反思与合并 | 2 | `reflect` `reflectTurns` | vendor |
| delegate 合并任务模型 | 2 | `model`（`sub:'delegate'`）`effort`（`sub:'delegate'`） | vendor |
| dream 空闲整理 | 7 | `enabled`(sub) `idleMinutes` `suppressWindows` `suppressLeadMinutes` `checkMinutes` `timeZone` `rulesReviewDays` | vendor |
| language 语言 | 1 | `promptLang` | vendor |
| storage 目录与迁移 | 3 | `projectDir` `homeDir`（`type:'homeDir'`）`autoMigrate` | vendor |
| reply 回复与目录 | 1 | `projectMaxChars` | 补丁 |

补丁默认值（`DEFAULTS_BLOCK` :283-307）：`injectFloor 0.35`、`injectQuestionFloor 0.6`、`injectBodyMax 240`、`injectSessionBudget 0`、`injectRepeatSim 0.25`、`injectMarginRatio 0.2`、`injectReinjectTurns 12`、`injectTurnMaxChars 0`、`neighborInject true`、`neighborMax 4`、`neighborChars 420`、`neighborMinScore 0.35`、`neighborSuspectTurns 3`、`neighborSoloEdge 0.55`、`projectMaxChars 3000`。

### 1.4 样式现状（`CSS2`，33 行）

- **0 个 `@media`**：760px 一行排到底，窄屏靠字段名自然换行。
- **0 个 `:focus` / `:focus-visible`**：键盘用户看不到焦点。
- **0 个 `transition`**：所有状态是硬切。
- 字号只有 **4 档**：16 / 13 / 12 / 11。
- **4 个硬编码强调色**：`#f59e0b`（override 徽标）、`#60a5fa`（prefill 徽标）、`#f43f5e`（错误）、`#34d399`（已保存）——不跟宿主主题走，白色底上 `#34d399` 对比度不足。
- 卡片背景用 `color-mix(in srgb, currentColor 3%, transparent)`：深色底靠「提亮」、浅色底靠「压暗」，**没有真正的白色档 token**。

### 1.5 宿主配置面：24 个键

`lib/index.js:57` `MACRO_DEFAULTS` 定义 24 个真实配置键，`MACRO_KEYS`（:194）是白名单，`Config`（:259）是 zod schema，`resolveConfig`（:328）语义为「嵌套段铺底、根键覆盖」。

| 类别 | 键 | 结论 |
| --- | --- | --- |
| 已上面板（8） | `neighborInject` `neighborMax` `neighborChars` `neighborMinScore` `neighborSuspectTurns` `neighborSoloEdge` `injectTurnMaxChars` `projectMaxChars` | 本轮只做视觉与分组归类 |
| 待暴露（12） | `compatAliases` `guideMaxChars` `multiQuery` `consolidate` `autoSupersede` `topicPages` `rerank` `rerankWeight` `rerankCjkWeight` `rerankCjkPool` `rerankPool` `rerankCjkModelDir` | **进 §4 扩容清单** |
| 无读取点（4） | `toolWaitMs` `flushThrottleMs` `salienceHint` `evidenceCount` | 在 `lib/` 内只剩「默认值 / 白名单 / schema」三处声明，grep 不到任何读取点，**不暴露**（见 D5） |

### 1.6 判据工具现状

| 工具 | 断言内容 | 与本方案的关系 |
| --- | --- | --- |
| `tools/probe-settings.mjs`（13,706 B） | S0–S6，逐条扫描 `lib/client.js` **文本**：字段在不在、类型对不对、分组顺序、三语文案、schema 白名单、写入是否真透传 | 改面板必须让它继续全绿；新增字段要补对应断言 |
| `tools/check-client-bundle.mjs`（2,598 B） | 11 条：`__macroGuarded` 位置、3 处 `load`、3 个注册 id、组合层 require 两个子模块、`SETTINGS_NS_CANDIDATES` 仍在、无未替换原 id | **红线**：破坏任何一条即产物非法 |
| `tools/probe-toolsize.mjs` | 工具 schema 体积（`BUDGET_BYTES 26700`、`memory_search 9400`） | 与设置页无关，仅提醒别顺手改工具描述 |

---

## 2. 问题清单

按「用户能感知 + 有代码证据」筛选，14 条。处置列里「本轮」= 本次原型已体现、「落地」= 写进 §5 实施步骤。

| # | 现象 | 证据 | 影响 | 处置 |
| --- | --- | --- | --- | --- |
| P1 | 34 项一列到底，无导航无锚点 | 渲染结构 `:2467-2487`，无 nav 元素 | 找「静默时间段」要滚 3000px，不知道自己在哪一组 | 本轮：左导航 + 当前组高亮 + 计数徽标 |
| P2 | 无搜索 | 全组件无 input 过滤逻辑 | 记得键名但记不住分组时只能硬找 | 本轮：搜索框，匹配字段名/hint/键名，`/` 聚焦 |
| P3 | 「已保存」提示固定在页面顶部 | `:2481` saved 文本在卡片之前 | 滚到底改开关，看不到是否保存成功 | 落地：sticky 页头常驻保存态 + 行级 1.2s 微光 |
| P4 | 默认态每行都挂「Default」徽标 | `:2458` 每字段常驻徽标 | 34 个蓝标签 = 纯噪声，真改动反而看不出 | 本轮：只在「已改动」时显示 amber 徽标 |
| P5 | 数字非法输入静默丢 | `:2375-2383` 空串/非有限数/未变一律 `clearDraft`，无错误态 | 用户以为改成功，实际被丢弃 | 本轮：行内红字「不能大于 10」+ 边框高亮 + 保留输入 |
| P6 | 时间段解析失败静默丢 | `:2394-2400` `setSuppressText(null)` 后直接 return | 输入消失且红字同时消失，最恶劣的一种 | 本轮：胶囊分段编辑器，逐段报错（格式/越界/倒序/重叠） |
| P7 | 库根目录「自定义」radio 是死控件 | `:2330-2331` `onChange: () => {}` | 点它没反应，只有点输入框才生效 | 本轮：点 radio 即聚焦输入框；落地修 `onChange` |
| P8 | 页宽锁死 760px | `.meowmm_set_page{max-width:760px}` | 宽屏右侧大片留白，控件与说明挤在一起 | 本轮：940px + 两栏 |
| P9 | 无 focus-visible、无 transition | CSS2 里 0 处 | 键盘不可见焦点；状态硬切显廉价 | 本轮：`--ring` 焦点环 + 160ms 过渡 |
| P10 | 4 个硬编码色不跟主题 | `#f59e0b` `#60a5fa` `#f43f5e` `#34d399` | 白色底上对比度不足，且与宿主主题割裂 | 本轮：语义色 token 化（warn/danger/ok） |
| P11 | 没有白色档 | 全靠 `color-mix` 提亮/压暗 | 浅色宿主下卡片几乎消失 | 本轮：完整白档 token（§3.1） |
| P12 | 分组无说明，hint 与字段名同权重 | 每行 label 13px、hint 12px，无 group blurb | 34 项平铺，用户不知道哪组更值得调 | 本轮：每组一句 blurb + 二级标题 15px |
| P13 | 无「已改动 N 项」汇总，无批量恢复 | 只有单行「恢复默认」 | 试完一轮旋钮后无法一键回到出厂 | 本轮：页头计数 + 「全部恢复默认」+ 二次确认 |
| P14 | 危险操作与普通设置同权重 | 无危险区概念 | 迁移目录 / 清空库混在表单里，误触代价高 | 本轮：独立淡红卡片 + 命令式确认弹窗 |

---

## 3. 视觉方案

### 3.0 五条原则

1. **一屏一事**：左导航负责「去哪」，右列负责「改什么」，页头负责「改没改成」。三者不抢。
2. **默认安静，改动出声**：出厂态只有文字与发丝线；只有「已改动 / 新增 / 只读」三种徽标会亮。
3. **控件右对齐、说明左对齐**：眼睛沿左侧一列扫标签，右手在固定 x 位置操作，不用来回找。
4. **错误在行内，不在页顶**：错误的距离必须等于出错控件的距离。
5. **不用颜色代替层级**：层级靠字号、字重、留白与线，颜色只表达语义（warn / danger / ok）。

### 3.1 主题系统：深色 + 白色高级风

三档：`深色` / `白色` / `跟随`，默认 **跟随**（理由见 D3）。切换控件在页头右上角，三格 segmented，存 `localStorage['macro-memory-theme']`。

**白色不是反色**，六条规矩：

1. 底色不用纯白，用**近白暖灰** `#f6f6f4`；卡片才是纯白 `#ffffff`，靠 1px 发丝线浮起来。
2. 白色档**取消投影**（`--shadow:none`），只用分割线表达层次；投影只留给弹窗与 toast。
3. 强调色**克制**：深板岩蓝 `#2e4b73`，只出现在开关开启态、焦点环、当前导航条、链接。
4. 语义色降饱和：warn `#8a6520`、danger `#a3453b`、ok `#2c7561`，都用低透明度底（7–9%）而不是实色块。
5. 圆角只留一档主值 **12px**（卡片），控件 6px、弹窗 16px、徽标 999px。
6. 字号只留 4 档主用（20 / 15 / 13 / 12）+ 1 档辅助（11），不新增中间档。

**双列 token 表**（落地即照抄；星图面板复用本表，不另立一套）

| Token | 用途 | 深色 | 白色高级风 |
| --- | --- | --- | --- |
| `--bg` | 页面底 | `#0e1116` | `#f6f6f4` |
| `--bg-2` | 侧栏 / 输入框底 | `#12161d` | `#f1f1ee` |
| `--panel` | 卡片面 | `#171c24` | `#ffffff` |
| `--panel-2` | 卡片内二级面 | `#1c222b` | `#f7f7f4` |
| `--panel-3` | 胶囊 / 键名 chip | `#212933` | `#edede8` |
| `--line` | 分割线 / 卡片边 | `#262e39` | `#e8e7e2` |
| `--line-2` | 控件边 / hover 边 | `#333d4b` | `#d6d5cf` |
| `--tx` | 主文字 | `#e8ecf3` | `#15171a` |
| `--tx-2` | 次文字 / 值 | `#a6b0bf` | `#4b5058` |
| `--tx-3` | 说明 / 占位符 | `#79838f` | `#6e7278` |
| `--accent` | 强调 / 开关开启 | `#6ea8fe` | `#2e4b73` |
| `--accent-2` | 强调 hover | `#8fbaff` | `#243c5d` |
| `--accent-weak` | 强调底（选中行） | `rgba(110,168,254,.13)` | `rgba(46,75,115,.07)` |
| `--accent-line` | 强调边 / 导航条 | `rgba(110,168,254,.42)` | `rgba(46,75,115,.30)` |
| `--warn` | 已改动 | `#d8a44e` | `#8a6520` |
| `--warn-weak` | 已改动底 | `rgba(216,164,78,.13)` | `rgba(138,101,32,.09)` |
| `--warn-line` | 已改动边 | `rgba(216,164,78,.34)` | `rgba(138,101,32,.26)` |
| `--danger` | 错误 / 危险 | `#e27a72` | `#a3453b` |
| `--danger-weak` | 错误底 | `rgba(226,122,114,.12)` | `rgba(163,69,59,.07)` |
| `--danger-line` | 错误边 | `rgba(226,122,114,.38)` | `rgba(163,69,59,.26)` |
| `--ok` | 已保存 | `#5cbfa0` | `#2c7561` |
| `--ok-weak` | 已保存底 | `rgba(92,191,160,.13)` | `rgba(44,117,97,.09)` |
| `--ring` | 焦点环 | `rgba(110,168,254,.30)` | `rgba(46,75,115,.16)` |
| `--shadow` | 卡片投影 | `0 1px 2px rgba(0,0,0,.30), 0 12px 32px -16px rgba(0,0,0,.72)` | `none` |
| `--shadow-pop` | 弹窗 / toast | `0 24px 64px -20px rgba(0,0,0,.72)` | `0 16px 40px -22px rgba(20,22,26,.30)` |
| `--seg-shadow` | segmented 底 | `0 1px 2px rgba(0,0,0,.20)` | `0 0 0 1px var(--line-2)` |
| `--head-bg` | sticky 页头底 | `rgba(14,17,22,.82)` | `rgba(246,246,244,.90)` |
| `--row-hover` | 行 hover | `rgba(255,255,255,.022)` | `rgba(20,22,26,.020)` |
| `--knob` | 开关圆钮 | `#0e1116` | `#ffffff` |
| `--sel-arrow` | 下拉箭头 | `#8a94a2` | `#7e838a` |

两档都必须显式声明 `color-scheme`（`dark` / `light`），否则原生下拉、滚动条、复选框会按系统主题渲染，在反向主题里穿帮。

**切换开关落点**：`applySettingsPage` 注册的是 `settings.section` 槽位，面板本身没有全局页头。落地时首选**读宿主主题**（跟随 DSH 自己的主题属性/`prefers-color-scheme`），三档控件只覆盖「本面板」；即：`auto` = 跟随宿主，`dark`/`light` = 强制。这样不新增配置键、不碰 schema（见 D3）。

### 3.2 度量阶

| 类别 | 值 |
| --- | --- |
| 间距 | 4 / 8 / 12 / 16 / 20 / 24 / 32 / 40（`--s1`–`--s8`） |
| 圆角 | 6 控件 / 8 小卡 / 12 主卡 / 16 弹窗 / 999 徽标与开关 |
| 字号 | 20（页标题 600）/ 15（分组标题 600）/ 13（字段名 500、输入值 400）/ 12（hint、副标题）/ 11（徽标、单位、键名） |
| 行高 | 1.6（说明）/ 1.35（标题） |
| 宽度 | 侧栏 252 / 内容 940 / 数字输入 132 / 文本输入 300 / 下拉 178 |
| 动效 | 160ms `cubic-bezier(.2,.7,.3,1)`，只用于颜色与位移，不做缩放 |
| 断点 | 1080（侧栏 252→216）/ 900（侧栏转顶部横滚）/ 720（字段行堆叠，控件满宽） |

### 3.3 组件规范

| 组件 | 规范 |
| --- | --- |
| 分组卡片 | `--panel` 底、1px `--line` 边、12px 圆角、行间 1px 分割线（不用行内 padding 撑分隔） |
| 字段行 | 左：字段名 13/500 + 键名 chip（mono 11）+ hint 12/`--tx-3`；右：控件 + 单位 + 「恢复默认」。行 padding 14px 16px |
| 开关 | 36×20 轨道，开= `--accent`，关= `--panel-3`，圆钮 `--knob`，位移 16px，`aria-checked` |
| 数字 | 132px，右对齐，`tabular-nums`，单位后缀在框外 8px 处；数值与默认值不同才亮 amber |
| 下拉 | 178px，自绘箭头（CSS 三角，无图片），`appearance:none` |
| 时间段 | 胶囊列表（`--panel-3` 底、mono 数字、× 删除）+ 「添加一段」虚线按钮；解析错误红字挂在行下 |
| 路径预设 | 四个 radio 行，选中行 `--accent-weak` 底 + 1px `--accent-line`；自定义行内嵌输入框，占位符写「填一个绝对路径，留空不生效」 |
| 徽标 | 高 18px、11px、padding 0 7px、999 圆角；三种：`新增`（accent-weak）、`已改动`（warn-weak）、`只读`（panel-3） |
| 只读行 | 值用 mono 右对齐 + `只读` 徽标，整行 `cursor:default`，不可聚焦 |
| 危险卡片 | `--danger-weak` 底 + `--danger-line` 边，标题带警示图标，三个动作各占一行，右对齐按钮 |
| 弹窗 | 居中 480px，`--shadow-pop`，标题 15 + 正文 13 + 底部「取消 / 确认」；`Esc` 关闭，焦点锁在弹窗内 |

### 3.4 状态与反馈

| 状态 | 表现 |
| --- | --- |
| 出厂态 | 无徽标、无红字、「恢复默认」为 40% 透明且不可点 |
| 已改动 | amber 徽标 + 页头「N 项已改动」计数 |
| 保存中 | 页头 pill 转「保存中…」，控件不禁用（写失败要能重试） |
| 已保存 | 页头绿点 + 「已保存」，2.4s 后回落到「已保存」常驻文案，不消失 |
| 校验失败 | 行内红字 + `--danger` 边框 + `aria-invalid` + `aria-describedby` 指向错误文本；**保留用户输入** |
| 写入未落盘 | 复用宿主 `settings.saveNotApplied` 文案，附「重试」按钮 |
| 搜索无结果 | 空状态：图标 + 「没有匹配的设置项」+ 「清空搜索」按钮 |
| 危险操作 | 命令式确认：按钮文案写明后果（如「确认清空」），不用「确定/取消」泛词 |

### 3.5 键盘与无障碍

- 全站 `:focus-visible` 2px `--accent` 焦点环，`outline-offset:2px`。
- 搜索框 `aria-label`，`/` 聚焦、`Esc` 清空并失焦。
- 开关用 `role="switch"` + `aria-checked`；导航用 `aria-current="true"`。
- 徽标文字不依赖颜色（「已改动」有字，不是只有色点）。
- 对比度：正文 `--tx`/`--bg` ≥ 12:1，hint `--tx-3`/`--bg` ≥ 4.6:1（两档都测）。
- 减少动效：`@media (prefers-reduced-motion: reduce)` 下把 `--dur` 归零。

### 3.6 响应式

| 断点 | 变化 |
| --- | --- |
| ≥1080 | 两栏，侧栏 252 |
| 900–1080 | 侧栏 216，字号不变 |
| 720–900 | 侧栏转顶部横向滚动条（sticky），导航项横向排 |
| <720 | 字段行堆叠：控件换到下一行、满宽；数字输入右对齐改为左对齐 |

### 3.7 token 落点（不改 vendor 的注入方式）

| 要落的东西 | 落点 | 锚点（必须唯一） |
| --- | --- | --- |
| 主题变量与全部新样式 | 新增 `var SETTINGS_CSS_V2 = \`…\`;`，紧随 `var CSS2` 之后 | `var CSS2 = ` 全文 1 处（已验证） |
| 注入 | 把 `tag.textContent = CSS2;` 改成 `tag.textContent = CSS2 + SETTINGS_CSS_V2;` | `tag.textContent = CSS2;` 全文 1 处（已验证） |
| 组件结构（导航 / 搜索 / 分组 blurb / 危险区） | 替换 `MemorySettingsSection` 的返回块与行渲染函数 | `"meowmm_set_page"` 全文 4 处（CSS 1 + 渲染 1 + 另 2 处），**不能整段替换**，只替换渲染函数体内那一段并断言命中 1 次 |
| 字段与默认值 | 扩展 `NEW_FIELDS` / `DEFAULTS_BLOCK` / `FIELDS_BLOCK` / `GROUP_BLOCK` | 现有锚点已自带断言，按现有写法追加 |
| 三语文案 | `TEXT`（en/zh/ja），zh 由 `escZh`（:342）转 `\uXXXX` | 追加到现有数组尾部 |

---

## 4. 设置项扩容清单（12 条）

原则：**只暴露在 `lib/` 里有真实读取点的键**。每条都能指出「改了它，运行时哪里会变」。

| # | 键 | 新分组 | 类型 / 默认 | 读取点 | 为什么值得暴露 |
| --- | --- | --- | --- | --- | --- |
| 1 | `compatAliases` | 基础 | bool / `false` | `lib/index.js:379`、`:380`、`:648` | 决定是否保留 `memory_remember`/`nebula_link` 等旧工具名；关掉省 schema token。属「性能 vs 兼容」取舍，必须可关 |
| 2 | `topicPages` | 基础 | `'off' \| 'on'` / `'off'` | `lib/index.js:621` | 为每个项目生成一层主题页索引；开着检索更准但多一跳，属典型成本开关 |
| 3 | `multiQuery` | 检索与注入 | `'conservative' \| 'off'` / `'conservative'` | `lib/index.js:620` | 多查询扩召回；关掉即退化为单查询，延迟敏感场景要用 |
| 4 | `guideMaxChars` | 回复与目录 | num / `GUIDE_MAX_CHARS` | `lib/index.js:767` `guideBudget(macro.guideMaxChars)` | `memory_admin guide` 一次能吐多少字；与 `projectMaxChars` 是同一类预算，缺一个就半边可调 |
| 5 | `rerank` | 精排与融合 | bool / `true` | `lib/index.js:424`、`:447`、`:525` | 总闸门：关掉与 0.20.0 逐位相同（有 probe-rerank R1 守着）。是最该让人一键关掉的旋钮 |
| 6 | `rerankWeight` | 精排与融合 | num 0–4 / `0.8` | `lib/index.js:425`、`:526`、`:2237` | 语义分与向量分的融合权重，直接决定排序口味 |
| 7 | `rerankPool` | 精排与融合 | num 0–100 / `40` | `lib/index.js:435`、`:436`、`:529` | 精排候选池大小；`0` = 用内置默认。延迟与精度的手柄 |
| 8 | `rerankCjkWeight` | 精排与融合 | string / `'1.3'` | `lib/index.js:430`、`:527` | 中文专用权重（乘在通用权重上）；中文库必须能调 |
| 9 | `rerankCjkPool` | 精排与融合 | num 0–100 / `40` | `lib/index.js:431`、`:433`、`:528` | 中文候选池；与 7 分开是因为中文短句的池子要更小 |
| 10 | `rerankCjkModelDir` | 精排与融合 | string / `''` | `lib/index.js:428` | 覆盖 `DSH_RERANK_CJK_MODEL_DIR`；离线/自建模型时唯一入口 |
| 11 | `consolidate` | 反思与合并 | `'suggest' \| 'off'` / `'suggest'` | `lib/index.js:622` | 把同一主题多条记忆并成一条，只给建议不动手；影响记忆增长速度 |
| 12 | `autoSupersede` | 反思与合并 | `'suggest' \| 'off'` / `'suggest'` | `lib/index.js:623` | 新条目与旧条目冲突时标旧条为 stale；影响「旧账会不会一直挂着」 |

**不暴露的 4 个键**（写进 §7）：`toolWaitMs`、`flushThrottleMs`、`salienceHint`、`evidenceCount`——在 `lib/` 内 grep 只有「默认值 / 白名单 / schema」三处声明，没有任何读取点。暴露它们 = 造 4 个假开关，与 DESIGN.md「不支持写入是一种谎」同一立场。

**分组调整**：新增 `精排与融合` 组（`rerank*` 6 项，父开关 `rerank` 折叠/置灰其余 5 项）；`基础` 组从 1 项扩到 3 项；`反思与合并` 从 2 项扩到 4 项；`回复与目录` 从 1 项扩到 2 项。总数 34 + 12 = **46**。

**联动规则**（原型已实现，落地照抄）：

- `enabled=false` → 整页除「基础」外全部置灰（`aria-disabled`，不隐藏，避免布局跳动）。
- `rerank=false` → `rerankWeight/rerankPool/rerankCjk*` 五行置灰。
- `dream.enabled=false` → 空闲整理其余 6 项置灰。
- `neighborInject=false` → 邻域 5 项置灰。

---

## 5. 实现步骤

每步都能独立验收、独立回滚。**S0 是硬前置**。

### S1 备份（动手前）

```powershell
$ts = Get-Date -Format 'yyyyMMdd-HHmmss'
$dst = "D:\备份\$ts-settings-ui"
New-Item -ItemType Directory -Force $dst | Out-Null
$r = 'D:\document\DSH Memory Macro-Regulation System'
Copy-Item "$r\tools\patch-settings-fields.mjs" $dst
Copy-Item "$r\vendor\meow-memory\lib\client.js" $dst -Force
Copy-Item "$r\lib\client.js" $dst -Force
Copy-Item "$r\vendor\VENDOR.json" $dst -Force
Copy-Item "$r\lib\index.js" $dst -Force
```

还原：把 `$dst` 里的同名文件拷回原位，再 `npm run build`。回执里必须写明「原路径 / 备份路径 / 还原办法」三行。

### S2 骨架：补丁脚本加样式通道

- 在 `tools/patch-settings-fields.mjs` 增加 `SETTINGS_CSS_V2` 常量（§3.1 + §3.3 的全量 CSS）。
- 新增两处替换并断言命中 1：`var CSS2 = ` 之后插入常量；`tag.textContent = CSS2;` → `tag.textContent = CSS2 + SETTINGS_CSS_V2;`。
- 验收：`npm run build && node tools/probe-settings.mjs`，S0 全绿；打开设置页确认样式已生效且**旧样式未被覆盖**（两级样式表叠加，新规则靠更高特异性或后者优先）。

### S3 结构：导航 + 搜索 + 分组 blurb

- 替换 `MemorySettingsSection` 的渲染返回块：`div.meowmm_set_page` → `div.mm2_shell`（`nav.mm2_side` + `div.mm2_main`）。
- 导航项由 `GROUPS` 动态生成，滚动时用 `IntersectionObserver` 同步高亮（不要监听 `scroll` 事件算位置，34 行会抖）。
- 搜索：本地过滤 `FIELDS`，匹配 label / key / hint 三处；命中为空时渲染空状态。
- 每个分组卡片标题下加一句 blurb（文案见原型）。
- 验收：导航点击跳转正确、`aria-current` 只在一个项上、搜索 `注入` 命中的行数 = 原型同值。

### S4 控件升级

- 数字：`onInput` 校验 + `onBlur` 提交；错误状态 `aria-invalid`；非法值**不进草稿、不清草稿**（P5）。
- 时间段：抽 `parseWindows` / `serializeWindows`，保留 `HH:MM-HH:MM` 逗号分隔的存储格式（兼容存量数据），UI 层拆胶囊；逐段错误（P6）。
- 库根目录：修 `onChange` 空函数（P7），点 radio 即聚焦输入框。
- 徽标：默认不渲染，`overridden` 才渲染（P4）。
- 验收：`probe-settings` S1/S2/S3 全绿；手工验 6 条：超上限、非数字、空串、时段重叠、时段倒序、自定义路径。

### S5 反馈层

- sticky 页头：保存态 pill + 「N 项已改动」+ 「全部恢复默认」+ 「设计说明」折叠。
- 保存态用 `flashSaved` 现有 4s 窗口，改成「保存中 → 已保存（常驻）」，并给刚写入的行加 1.2s 微光。
- 危险区独立卡片 + 命令式确认弹窗（`Esc` 关闭、焦点锁）。
- 验收：滚到底改开关，页头状态仍可见；点「全部恢复默认」必须二次确认，取消后计数不变。

### S6 扩容 12 键

- `lib/index.js`：这 12 个键**已在** `MACRO_DEFAULTS` / `MACRO_KEYS` / `Config` 里，**不需要改 schema**（已核对 §4 行号）。
- `tools/patch-settings-fields.mjs`：按现有写法把 12 项追加进 `NEW_FIELDS`（含 `group` 与新组 `rerank`）、`DEFAULTS_BLOCK`（12 个出厂值）、`FIELDS_BLOCK`、`GROUP_BLOCK`（`rerank` 组插在 `reflect` 之前）、`TEXT`（三语 12 组 label + hint）。
- 顺序要求：`neighbor` 组必须在 `reflect` 之前（S1 断言守着）；新增 `rerank` 组插在 `neighbor` 与 `reflect` 之间。
- 验收：`node tools/probe-settings.mjs` 全绿；逐项改一次值，确认 `scope.getSnapshot().user` 立即出现该键，且引擎侧读到新值（S6 已有同类断言，照抄 4 条）。

### S7 主题三档

- `data-theme` 落在 `html`；`auto` 时监听 `matchMedia('(prefers-color-scheme: dark)')` 的 `change`。
- 首帧防闪：样式表在 `<head>` 后由 `injectSettingsCss` 注入，主题值从 `localStorage` 读，读不到按 `auto` 解析。
- 验收：三档各截一张图，切到白色后**所有原生控件**（select 箭头、checkbox、滚动条）也跟着变（靠 `color-scheme`）。

### S8 收尾

- 跑 `node tools/probe-settings.mjs`、`node tools/check-client-bundle.mjs`、`node tools/probe-toolsize.mjs`（后者只确认没被顺手改动）。
- 备份里删掉 `lib/client.js`（可重建），保留补丁脚本与 `lib/index.js`。
- **不重启 DSH**：产物生效需要重启由用户决定（见 D11）。

**禁止清单**（红线）：不跑 `tools/check-all.mjs`、`tools/sync-trees.mjs`；不 `git commit` / `git push` / `npm publish` / `bump-version`；不结束 DSH 进程。

---

## 6. 判据验收

### 6.1 机器判据（必须全绿）

| 脚本 | 断言 | 通过标准 |
| --- | --- | --- |
| `tools/probe-settings.mjs` | S0 产物完整性与 vendor 未手改；S1 字段/S2 出厂值/S3 三语文案/S4 UI 键/S5 融合层 schema 与白名单/S6 写入透传 | 现有断言 0 失败 + 本轮新增断言 0 失败 |
| `tools/check-client-bundle.mjs` | 11 条产物契约 | 11/11 |
| 新增（建议放 `probe-settings.mjs` 内） | S7：`SETTINGS_CSS_V2` 已在产物中且出现 1 次；S8：12 个新键都在 `FIELDS_BLOCK` 且类型正确（`rerank` bool，其余按 §4）；S9：主题三档字符串存在、`color-scheme` 两档都在 | 全绿 |

### 6.2 人工验收（12 条，逐条打勾）

1. 左导航 10 组 + 「运行状态（只读）」+ 「危险操作」，点击跳转定位准确。
2. 搜索「注入」→ 命中数与导航计数一致；搜索「zzz」→ 空状态 + 清空按钮可用。
3. `/` 聚焦搜索，`Esc` 清空并失焦。
4. 改任一数字 → 行徽标变「已改动」、页头计数 +1、对应导航项出现计数点。
5. 输入 `999` 到「每轮命中条数」→ 红字「不能大于 10」，输入**仍在**，未保存。
6. 时间段输入 `25:00-26:00` → 红字「第 1 段时间超出 00:00-23:59」；输入 `14:00-09:00` → 倒序报错。
7. 关掉「星图邻域注入」→ 其下 5 项置灰且不可聚焦。
8. 点库根目录「自定义」→ 输入框立刻聚焦。
9. 「全部恢复默认」→ 弹窗列出将恢复的项数；取消后计数不变；确认后计数归零。
10. 滚到页面底部改开关 → 页头保存态仍可见且变为「已保存」。
11. 三档主题各切一次，白色档下卡片有边无影、强调色为深板岩蓝、正文对比度足够。
12. 仅键盘走完：Tab 到开关 → 空格切换 → Tab 到「恢复默认」→ 回车生效。

### 6.3 截图验收

| 图 | 内容 | 判定 |
| --- | --- | --- |
| 深色全页 | 1310×4300 | 导航高亮、卡片分节、徽标、开关、危险区都在 |
| 白色全页 | 同上 | 发丝线可见、无投影、强调色不刺眼 |
| 白色下半部 | 1300×1600 | 目录与迁移四预设、只读行、危险卡片、页脚 |

截图命令注意两点：`--screenshot` 必须配 `-RedirectStandardOutput` 才出图；**注入 `*{transition:none!important}`**，否则主题切换的过渡帧会被冻结成错误的深色控件（本次已踩过，属截图伪影，不是样式 bug）。

---

## 7. 不做什么 + 决策记录

### 7.1 不做

1. **不暴露 4 个无读取点键**（`toolWaitMs` / `flushThrottleMs` / `salienceHint` / `evidenceCount`）。假开关比没开关更坏。
2. **不改 `vendor/**`**，不手改 `lib/client.js`。唯一合法入口是 `tools/patch-settings-fields.mjs`。
3. **不做设置项预设方案**（「省 token / 高召回」一键切换）。当前没有可靠的方案注册机制，先做会变成硬编码数组。
4. **不做导入导出 JSON**。写入通道已有镜像模式与落盘校验，绕过它的入口要另设一套校验，风险大于收益。
5. **不做跨标签页同步**。`settings.section` 是单页槽位，同页多实例的场景不存在。
6. **不动 `probe-toolsize.mjs` 的预算**。工具 schema 与设置页无关。
7. **不重启 DSH 验证产物**。构建完把「需重启生效」写进回执，由用户决定。

### 7.2 决策记录

| # | 决策 | 理由 | 备选与为什么否掉 |
| --- | --- | --- | --- |
| D1 | 所有 UI 改动走 `tools/patch-settings-fields.mjs` | vendor 有哈希校验（`VENDOR.json`），`lib/client.js` 是产物；补丁脚本是唯一带断言的可维护入口 | 直接改 vendor：下次升级合并冲突；直接改产物：构建即丢 |
| D2 | 采用「左导航 + 右单列」而非 tabs | 46 项分 10 组，tabs 会隐藏 90% 内容且丢失「全局扫一眼」的能力；单列 + 导航保留滚动连续性 | tabs：切组后无法确认「另一组改没改」；折叠面板：默认全展开等于没折叠 |
| D3 | 主题默认**跟随**，偏好存 `localStorage`，不新增配置键 | 面板主题是「看」的偏好，不是「行为」配置；进 schema 意味着要处理迁移、镜像只读、落盘校验三条链路，成本远大于收益 | 默认深色：白色宿主下首次打开刺眼；新增 `theme` 配置键：要动 `MACRO_DEFAULTS`/`MACRO_KEYS`/`Config` 三处且镜像模式下不可写 |
| D4 | 白色档**不做纯白**，用 `#f6f6f4` + 纯白卡片 | 纯白底 + 纯白卡片必须靠投影分层，页面会显「浮」；近白底 + 发丝线更安静，也更像「高级」 | 纯白 + 重投影：长表单里 10 张卡叠投影很脏 |
| D5 | 扩容只收有读取点的 12 键 | 「改了有效果」是可验证的承诺；无读取点的键无法被 S6 类断言覆盖 | 全 16 键都放：4 个假开关会污染整个面板的可信度 |
| D6 | 数字非法输入**保留**并报错，不静默清空 | 原实现 `:2375-2383` 静默 `clearDraft` 等于「假装保存成功」；与 DESIGN.md §89 立场冲突 | 保留静默：用户以为生效，实际丢弃 |
| D7 | 时间段用胶囊分段，但**存储格式不变** | 存量数据是 `"09:00-12:00, 14:00-18:00"`，换格式要迁移；胶囊只改 UI 层 | 改存数组：要写迁移 + 兼容读，收益只是少一次 parse |
| D8 | 徽标默认不渲染 | 34 个「Default」是纯噪声（P4），噪声会让真正的「已改动」失效 | 保留但调淡：仍是 34 个色块 |
| D9 | 保存态放 sticky 页头，保留行级微光 | 原 saved 在顶部（`:2481`），滚到底看不见；sticky 是唯一不打断滚动的位置 | 右下 toast：会遮住危险区按钮 |
| D10 | 危险操作独立卡片 + 命令式确认 | 迁移/清空是磁盘级动作，必须与表单视觉分离 | 与普通行同列：误触代价 = 数据丢失 |
| D11 | 不在本次重启 DSH 验证 | 重启会打断其他会话（主人明确要求） | 自行重启：影响面不可控 |
| D12 | 原型 46 项 = 出厂 34 + 本轮 12，逐项对照写死在 §4 与附录 A | 评审时最容易对不上的就是「原型比实现多几项」 | 不写对照：评审必然追问 |

---

## 附录 A：原型字段 vs 出厂字段对照

**46 个可编辑项 = 出厂 34 项 + 本轮新增 12 项。** 4 个只读项（`rt.version` / `rt.tools` / `rt.db` / `rt.ns`）不属于配置，只做展示。

| 组 | 出厂 | 本轮新增 | 小计 |
| --- | --- | --- | --- |
| 基础 | `enabled` | `compatAliases` `topicPages` | 3 |
| 检索与注入 | 11 | `multiQuery` | 12 |
| 星图邻域 | 6 | — | 6 |
| 精排与融合 | — | `rerank` `rerankWeight` `rerankPool` `rerankCjkWeight` `rerankCjkPool` `rerankCjkModelDir` | 6 |
| 反思与合并 | 2 | `consolidate` `autoSupersede` | 4 |
| 合并任务模型 | 2 | — | 2 |
| 空闲整理 | 7 | — | 7 |
| 回复与目录 | 1 | `guideMaxChars` | 2 |
| 语言 | 1 | — | 1 |
| 目录与迁移 | 3 | — | 3 |
| **合计** | **34** | **12** | **46** |

## 附录 B：原型交互点清单（落地时逐条对齐）

导航跳转 / 导航计数 / 搜索过滤 / 空搜索态 / `/` 聚焦 / `Esc` 清空 / 开关切换 / 数字 blur 提交 / 数字越界报错 / 数字非法保留 / 时段胶囊渲染 / 时段增删 / 时段四类报错 / 下拉选择 / 路径四预设 / 自定义聚焦 / 键名点击复制 / 单行恢复默认 / 全部恢复默认 / 二次确认弹窗 / 弹窗取消 / 弹窗 Esc / 主题三档 / 保存态切换 / 敏感项置灰 / 设计说明折叠 / 只读行不可编辑。

共 **27 个交互点**。

---

## 附录 C：进度

- [x] 现状勘探（构建链、组件、字段、样式、配置面、判据）
- [x] 交互原型（`docs/proto/settings-preview.html`，双主题、46 项、27 个交互点）
- [x] 27 项交互自测脚本全绿
- [ ] S2 样式通道（补丁脚本）
- [ ] S3 结构（导航 / 搜索 / blurb）
- [ ] S4 控件升级
- [ ] S5 反馈层
- [ ] S6 扩容 12 键
- [ ] S7 主题三档
