# 设置界面改版方案（PLAN-SETTINGS）

> 状态：v2 · 2026-12-04 · 对应插件 0.36.4
> 配套原型：[`docs/proto/settings-preview.html`](proto/settings-preview.html)（单文件、零外链、46 个可编辑字段 + 4 个只读项、深/白双主题）
> 视觉基准：macOS Sonoma 系统设置（分组卡片 + 侧栏 + 毛玻璃工具条 + 克制动效）
> 本文只谈设置页这一屏。星图面板、注入引擎、检索算法不在范围内。

**一句话**：出厂设置页是 9 组 34 项「一列到底」的 760px 表单，没有导航、没有搜索、错误会静默丢输入、也没有白色档；这一版把它做成 macOS 语汇的「左导航 + 右分组卡」面板——46 项字段（新增 12 个真实生效的宿主配置）、深色/白色两套完整 token、十类真实动效（尊重 `prefers-reduced-motion`）、错误就地反馈，并且给出落进 `vendor/` 与 `client.js` 的逐行改法。

---

## 0. 一页摘要

| 维度 | 现状 | 改版后 |
| --- | --- | --- |
| 分组 / 字段 | 9 组 34 项，单列直排 | 10 个字段组 46 项 + 运行状态（只读）+ 危险操作，左导航跳转 |
| 页宽 / 栏宽 | `max-width:760px` | 内容上限 820px，侧栏 236px（900–1080 收 208px） |
| 找到某项 | 滚动 + 肉眼找 | 搜索框（`/` 聚焦）+ 导航计数徽标 |
| 改动可见性 | 顶部一句「已保存」4s 消失 | 吸顶页头常驻保存态 +「N 项已改动」+ 行级琥珀徽标 + 底部上浮提示条 |
| 非法输入 | 静默清空草稿，无提示 | 行内红字 + 红边 + 浅红底，保留用户输入 |
| 时间段 | 单个文本框，解析失败即丢 | 胶囊分段编辑器，逐段报错 |
| 主题 | 只有宿主变量，无白色档 | 深色 / 白色 / 跟随，三档；两套 token 都完整 |
| 材质 | 纯色平铺 | 标题栏/侧栏/工具条毛玻璃 + 内容区不透明，三层 |
| 动效 | 0（只有 CSS 默认值） | 10 类，120–260ms，三条曲线；`reduce` 下全关位移 |
| 字体 | 系统默认 + 等宽 | `-apple-system` 字体栈，22 字重层级 |
| 圆角 | 10 / 8 / 999 混用 | 只三档：控件 8 / 卡片 12 / 大卡片 16 |
| 危险操作 | 与普通行同权重 | 独立淡红卡片 + 二次确认弹窗 |

**改哪里**：`tools/patch-settings-fields.mjs`（构建期补丁，唯一合法改法）+ `lib/index.js`（新增配置键与 schema）+ `vendor/meow-memory/lib/client.js` 的 `CSS2` 样式块。**不改哪里**：`vendor/**` 的其余文件、`lib/client.js`（构建产物）、`tools/check-client-bundle.mjs` 的 11 条断言。

---

## 1. 设计目标：macOS 语汇的六条硬要求

| # | 要求 | 落地判据（可检验） |
| --- | --- | --- |
| 1 | 系统语汇 | 字体栈以 `-apple-system,"SF Pro Text","SF Pro Display"` 开头；圆角只有 8/12/16 三档；分组卡 + 发丝分隔线；38px 轻量标题栏含三颗交通灯；控件高 26px、导航项 28px |
| 2 | 材质分层 | 标题栏/侧栏/工具条 `backdrop-filter: saturate(180%) blur(20px)` + 半透明底；内容区与卡片不透明；阴影最多两级 |
| 3 | 动效 | 10 类动效全部可触发，时长与曲线见 §4 表；不用 `display:none` 做折叠 |
| 4 | 克制 | 单一强调色（深 `#0A84FF` / 浅 `#007AFF`）；成功/警告/危险只出现在语义位置；无渐变、无发光、无彩色图标；8px 网格 |
| 5 | 真做进原型 | 单 HTML、零外链、`<style>` 1 + `<script>` 1、双主题持久化到 `localStorage['macro-memory-theme']`、`?theme=dark\|light\|auto` 可强制 |
| 6 | 自证 | §4 动效清单表 + §8 验收读数 + §6 真实代码落点（带行号） |

### 1.1 为什么是「macOS 设置」而不是「Web 后台」

- macOS 设置的信息密度靠**行**而不是卡片网格：一行一个设置，右侧控件固定宽度右对齐，扫读成本最低；46 个字段正好是这种形态。
- 系统设置的层级只靠**材质 + 发丝线**，不靠投影和描边；投影一多就变成 Web 后台。
- 动效只服务于「状态变化」（开关、分段、折叠、保存），不做入场动画和装饰性位移——这是 Apple HIG 的「motion as feedback」。
- 白色档不是深色反相：内容纯白、侧栏 `#F2F2F7`、分隔线 `rgba(60,60,67,.10)`，用线和底差代替阴影。

---

## 2. 现状盘点与问题清单

### 2.1 出厂形态（实测）

| 项 | 读数 | 来源 |
| --- | --- | --- |
| 设置页容器 | `.meowmm_set_page`，`max-width:760px`，纵向 `gap:10px` | `vendor/meow-memory/lib/client.js:2023` |
| 分组数 | 9 组 | 页面「基础 / 检索与注入 / 星图邻域 / 精排与融合 / 反思与合并 / 合并任务模型 / 空闲整理 / 回复与目录 / 目录与迁移」 |
| 字段数 | 34 项 = vendor 19 + 补丁 15 | `tools/patch-settings-fields.mjs:29-52` 的 `NEW_FIELDS`：8 inject + 6 neighbor + 1 reply |
| 设置页 CSS | `var CSS2`，约 2,973 字符，34 个 `.meowmm_set_*` 选择器 | `client.js:2022` |
| CSS 注入 | `<style data-plugin-css="meow-memory-settings-css">` | `client.js:2021`、`2546-2556` |
| 挂载点 | `ctx.slots.inject("settings.section", …)` | `client.js:2589` |
| 宿主可读键 | 24 个 = 已暴露 8 + 待暴露 12 + 无读取点 4 | 见 §5.3 |

### 2.2 十四个问题（按影响排序）

1. **没有导航**：34 项塞进一列，滚动 3 屏才能找到「目录与迁移」；扩到 46 项后更严重。
2. **没有搜索**：键名 `inject.hitTopK` 与中文标签都在页面上，但只能肉眼找。
3. **没有白色档**：只有 `var(--dsw-alias-*)`，白色宿主下卡片与背景糊在一起。
4. **错误静默**：数字越界时输入框被清回旧值，用户不知道自己填错了。
5. **时间段是单文本框**：`09:00-12:00,13:00-18:00` 解析失败即丢，没有逐段提示。
6. **改动不可见**：只有顶部「已保存」4 秒；不知道改了哪几项、能不能撤销。
7. **保存态不常驻**：滚动离开页头后，不知道当前是否已落盘。
8. **危险操作与普通行同权重**：清空本库、迁移目录混在列表里，误触成本高。
9. **缺少依赖态**：子开关在父开关关闭时仍可点，点了不生效也没有原因说明。
10. **没有折叠说明区**：设计依据、token、状态规范只能写在文档里，评审时要两处对照。
11. **单位与精度不统一**：`0.6`、`0.35`、`320` 混排，没有等宽对齐，扫读困难。
12. **焦点环缺失**：键盘 Tab 到控件只有浏览器默认描边，与深色底对比不足。
13. **中文排版**：正文 13px、hint 12px，行高 1.5，密而不断行；长 hint 会顶到控件。
14. **无 reduced-motion 处理**：一旦加动效，前庭敏感用户没有退出开关。

---

## 3. 视觉系统

### 3.1 Token：共享尺度（两档一致）

| Token | 值 | 用途 |
| --- | --- | --- |
| `--s1`…`--s8` | 4 / 8 / 12 / 16 / 20 / 24 / 32 / 40 | 8px 网格 |
| `--r-sm` | 8px | 输入框、按钮、键名胶囊 |
| `--r-md` / `--r-lg` | 12px / 12px | 分组卡、面板 |
| `--r-xl` | 16px | 弹窗 |
| `--r-pill` | 999px | 开关、徽标、保存条 |
| `--fs-11/12/13/15/20` | 11 / 12 / 13 / 15 / 20px | 辅助 / 正文 / 字段名 / 小标题 / 页面标题 |
| `--lh` | 1.55 | 正文行高 |
| `--dur-1/2/3/4` | 120 / 180 / 220 / 260ms | hover / 分组淡入 / 开关与分段 / 折叠 |
| `--ease-out` | `cubic-bezier(.22,.61,.36,1)` | 位移与淡入 |
| `--ease-io` | `cubic-bezier(.4,0,.2,1)` | 颜色过渡 |
| `--spring` | `cubic-bezier(.34,1.56,.64,1)` | 滑块、胶囊、按钮回弹 |
| `--side-w` | 236px（900–1080 收 208px） | 侧栏 |
| `--max-w` | 820px | 内容上限 |
| `--bar-h` | 38px | 标题栏 |

### 3.2 Token：颜色双列

| Token | 深色（默认） | 白色 | 用途 |
| --- | --- | --- | --- |
| `--bg` | `#1c1c1e` | `#ffffff` | 内容底 |
| `--bg-2` | `#2c2c2e` | `#f2f2f7` | 分段轨道、次级底 |
| `--side-bg` | `rgba(44,44,46,.72)` | `rgba(242,242,247,.78)` | 侧栏（毛玻璃） |
| `--head-bg` | `rgba(28,28,30,.72)` | `rgba(255,255,255,.78)` | 吸顶页头（毛玻璃） |
| `--titlebar` | `rgba(44,44,46,.86)` | `rgba(246,246,248,.90)` | 标题栏（毛玻璃） |
| `--panel` | `#2c2c2e` | `#ffffff` | 卡片 |
| `--panel-2` | `#3a3a3c` | `#f7f7fa` | 行 hover、表头 |
| `--panel-3` | `#48484a` | `#e5e5ea` | 开关轨道（关） |
| `--control-bg` | `rgba(255,255,255,.06)` | `#ffffff` | 输入框底 |
| `--line` | `rgba(255,255,255,.09)` | `rgba(60,60,67,.10)` | 发丝分隔线 |
| `--line-2` | `rgba(255,255,255,.18)` | `rgba(60,60,67,.18)` | 控件边框 |
| `--tx` | `#f2f2f7` | `#1c1c1e` | 主文字 |
| `--tx-2` | `#c7c7cc` | `#3a3a3c` | 正文 |
| `--tx-3` | `#8e8e93` | `#8e8e93` | hint、单位、禁用 |
| `--accent` | `#0a84ff` | `#007aff` | 唯一强调色 |
| `--accent-2` | `#409cff` | `#0063ce` | 强调色 hover |
| `--accent-weak` | `rgba(10,132,255,.16)` | `rgba(0,122,255,.10)` | 选中底 |
| `--accent-line` | `rgba(10,132,255,.45)` | `rgba(0,122,255,.35)` | 选中边 |
| `--on-accent` | `#ffffff` | `#ffffff` | 强调底上的字 |
| `--warn` | `#ff9f0a` | `#b45309` | 已改动 |
| `--warn-weak` | `rgba(255,159,10,.15)` | `rgba(255,149,0,.12)` | 徽标底 |
| `--warn-line` | `rgba(255,159,10,.34)` | `rgba(255,149,0,.32)` | 徽标边 |
| `--danger` | `#ff453a` | `#d70015` | 危险、错误 |
| `--danger-weak` | `rgba(255,69,58,.14)` | `rgba(255,59,48,.08)` | 危险卡底 |
| `--danger-line` | `rgba(255,69,58,.34)` | `rgba(255,59,48,.26)` | 危险卡边 |
| `--ok` | `#30d158` | `#248a3d` | 已保存、正常 |
| `--ok-weak` | `rgba(48,209,88,.15)` | `rgba(52,199,89,.12)` | 状态点光晕 |
| `--ring` | `rgba(10,132,255,.35)` | `rgba(0,122,255,.28)` | 焦点环 |
| `--shadow-1` | `0 1px 2px rgba(0,0,0,.35)` | `0 1px 2px rgba(0,0,0,.05)` | 一级阴影 |
| `--shadow-2` | `0 18px 44px -16px rgba(0,0,0,.72)` | `0 18px 40px -18px rgba(0,0,0,.28)` | 弹窗（唯一二级） |
| `--knob` | `#ffffff` | `#ffffff` | 开关滑块 |
| `--sel-arrow` | `#a1a1a6` | `#8e8e93` | 下拉箭头 |
| `--seg-bg` | `rgba(255,255,255,.08)` | `rgba(120,120,128,.12)` | 分段轨道 |
| `--seg-thumb` | `#636366` | `#ffffff` | 分段选中胶囊 |
| `--row-hover` | `rgba(255,255,255,.035)` | `rgba(0,0,0,.025)` | 行 hover |
| `--window-line` | `rgba(255,255,255,.10)` | `rgba(0,0,0,.10)` | 弹窗/浮层边 |
| `--tl-close/min/max` | `#ff5f57` / `#febc2e` / `#28c840` | 同左 | 交通灯（两档一致） |

**对比度**：两档正文 `--tx` 对 `--panel` ≥ 7:1；`--tx-3` ≥ 4.5:1；`--accent` 上的白字深档 3.6:1（大字/粗体场景），白色档 4.6:1。白色档的 `--warn` 从 `#ff9f0a` 压到 `#b45309`，就是为了在纯白底上过 AA。

### 3.3 三层材质

```
┌ 标题栏 38px   var(--titlebar) + blur(20) saturate(180%)   ← 固定，不随内容滚
├ 侧栏 236px    var(--side-bg)  + blur(20) saturate(180%)   ← 固定，独立滚动
├ 页头 sticky   var(--head-bg)  + blur(20) saturate(180%)   ← 吸顶
└ 内容区        var(--bg) 不透明 + var(--panel) 卡片          ← 唯一实底
```

- 毛玻璃只用在「内容会从下面经过」的三个面，卡片与弹窗面板一律不透明——半透明叠半透明会把对比度拖死。
- 滚动边缘用 `mask-image` 做 14px（上）/16px（下）渐隐，到顶/到底自动取消（`.main.at-top` / `.main.at-bottom`）。
- 阴影只有两级：`--shadow-1` 给分段胶囊与滑块，`--shadow-2` 只给弹窗。

### 3.4 排版与密度

| 元素 | 字号 | 行高 | 间距 |
| --- | --- | --- | --- |
| 页面标题 | 20px / 600 | 1.3 | 页头下 12px |
| 分组名 | 13px / 600 | 1.4 | 卡片头 12px 16px 8px |
| 分组说明 | 12px | 1.55 | 同上，`--tx-3` |
| 字段名 | 13px / 500 | 1.4 | 行上下 10px |
| hint / 键名 | 12px / 11px | 1.55 | 字段名下一行 |
| 数值 | 12px `tabular-nums` | 1.4 | 右对齐，宽 96–120px |
| 单位 | 11px | 1 | 输入框右侧 6px |

- 字段行 `padding:10px 16px`；控件高 26px；导航项 28px——比 Web 后台紧一档，接近系统设置。
- 键名一律等宽 `--mono`，做成可点胶囊：点一下复制 `data-copy`，给 toast 反馈。

### 3.5 状态规范

| 状态 | 视觉 | 实现 |
| --- | --- | --- |
| hover | 行底 `--row-hover` 120ms；导航图标上抬 1px | `.row{transition:background var(--dur-1) linear}`，`.nav-b:hover svg{transform:translateY(-1px)}` |
| focus | `--accent` 边 + 3px `--ring`，仅键盘可见 | `:focus-visible` |
| 禁用 | 整行 `opacity:.55`，右侧写依赖原因 | `.row.is-off` |
| 错误 | 红边 + `--danger-weak` 底 + 行下红字 | `.r-err[role=alert]`，输入值保留 |
| 已改动 | 琥珀徽标 + 导航计数 | `.badge.chg`，非 `hidden` |
| 保存中 | 页头圆点 `busy` +「保存中…」 | `markSaved()` 320ms |
| 已保存 | 绿点 +「已保存 · HH:MM:SS」+ 底部上浮条 1.8s | `showSavebar()` |

---

## 4. 动效清单（10 类，原型实测）

| # | 元素 | 触发 | 时长 | 曲线 | 具体位移/变化 | `prefers-reduced-motion: reduce` |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 分组卡 `.group` | 点导航跳转 | 180ms | `--ease-out` | `opacity 0→1`，`translateY(8px→0)` | 动画关闭，直接显示 |
| 2 | 开关滑块 `.sw .knob` | 点开关 | 220ms | `--spring` | `translateX(0→13px)`；轨道颜色同步 220ms `--ease-io` | 位移取消，只换色 |
| 3 | 分段胶囊 `.seg-thumb` | 切主题 | 220ms / 180ms | `--spring` / `--ease-out` | `translateX` + `width` 跟随选中项 | 位移取消，瞬时到位 |
| 4 | 行 hover `.row` | 鼠标进入 | 120ms | `linear` | 背景 `--row-hover` 淡入 | 保留（颜色过渡不算位移） |
| 5 | 导航图标 `.nav-b svg` | hover | 180ms | `--ease-out` | `translateY(-1px)` | 取消位移 |
| 6 | 按钮 `.btn` | 按下 | 220ms | `--spring` | `scale(.97)`，抬起回弹 | 取消缩放 |
| 7 | 折叠面板 `.acc-body` | 点「设计说明」 | 260ms / 180ms | `--ease-out` / `linear` | `grid-template-rows 0fr→1fr` + `opacity`；箭头旋转 45° 用 `--spring` | 过渡关闭，直接展开 |
| 8 | 内容边缘 `.main` | 滚动 | 即时 | — | `mask-image` 上下渐隐 14/16px，到顶/到底归零 | `mask-image:none` |
| 9 | 保存条 `.savebar` | 保存成功 | 220ms | `--spring` | `translate(-50%,10px)→(-50%,0)` + `scale(.98→1)`，1.8s 后落下 | 只淡入淡出，不上浮 |
| 10 | 弹窗 `.modal-wrap` / `.modal` | 打开 | 180ms / 220ms | `--ease-out` / `--spring` | 遮罩淡入 + 面板 `translateY(8px) scale(.97)→1` | 直接显示 |

**实测（`--dump-dom` + 注入断言，33 项全过）**：点导航后目标卡在 240ms 内带 `.enter`；开关 `aria-checked` 翻转且「已改动」计数 +1；分段胶囊 `translateX(1px→43px)`；折叠面板 `aria-expanded` 与 `.open` 同步、`acc-body` 高度从 0 到内容高；保存条 `.on` 出现且 1.8s 后消失；`--head-h` 实测 81px；`.main.at-top` 在滚动 400px 后取消。

**两个已知的截图伪影（不是缺陷）**：
- headless `--virtual-time-budget` 会冻结 CSS transition 的动画时钟：主题切换时带 `background` 过渡的 `.inp` / `.sel select` 会停在深色旧值，看起来像「白色档输入框发黑」。诊断脚本读到 `--bg-2=#f1f1ee` 但 `backgroundColor=rgb(18,22,29)`，`document.styleSheets` 只有一条 `.inp{background:var(--bg-2)}`，排除层叠问题。截图副本注入 `*{transition:none!important}` 后像素正常。**真实浏览器不受影响**。
- 同理，折叠面板在 virtual-time 下高度停在 0；用无过渡副本测终态即为内容高。

---

## 5. 信息架构与字段扩容

### 5.1 导航（12 组）

| 组 | id | 行数 | 说明 |
| --- | --- | --- | --- |
| 基础 | `g-base` | 3 | 总开关、兼容旧工具名、主题页面索引 |
| 检索与注入 | `g-inject` | 12 | 命中条数/标题字数/块上限/分阈/问句系数/正文与会话预算/重复阈值/重注入/每轮上限/多查询 |
| 星图邻域 | `g-neighbor` | 6 | 邻域开关、条数、字数上限、强度门槛、错边观察轮数、单条边缘阈值 |
| 精排与融合 | `g-rerank` | 6 | 交叉精排开关、融合权重、候选池、中文融合权重、中文候选池、中文模型目录 |
| 反思与合并 | `g-reflect` | 4 | 自动反思、反思间隔、合并任务模型、冲突自动取代 |
| 合并任务模型 | `g-delegate` | 2 | 任务模型 id（留空跟随会话）、推理强度 |
| 空闲整理 | `g-dream` | 7 | 整理开关、空闲判定、静默时间段、静默前保护、检查间隔、时区、准则复查周期 |
| 回复与目录 | `g-reply` | 2 | 目录视图上限、指南文本预算 |
| 语言 | `g-language` | 1 | 提示词语言 |
| 目录与迁移 | `g-storage` | 3 | 项目记忆目录、库根目录预设、自动迁移旧目录 |
| 运行状态（只读） | `g-runtime` | 4 行 | 库位置、条目数、星图边数、版本 |
| 危险操作 | `g-danger` | 0 行 | 迁移、清空本库两个按钮（二次确认） |

> 页脚口径：**46 个可编辑字段 + 4 个只读项 / 12 个导航组**。导航计数徽标只统计「已改动」的字段，不统计只读行。

### 5.2 46 = 34 + 12

- 出厂 34 项：vendor 19 + 补丁 15（`tools/patch-settings-fields.mjs:29-52`，8 inject + 6 neighbor + 1 reply）。
- 新增 12 项全部是宿主已读、但面板没暴露的键，逐键读取行号：

| 键 | 读取点（`lib/index.js`） | 归属组 |
| --- | --- | --- |
| `compatAliases` | 379 / 380 / 648 | 基础 |
| `topicPages` | 621 | 基础 |
| `multiQuery` | 620 | 检索与注入 |
| `guideMaxChars` | 767 | 回复与目录 |
| `rerank` | 424 / 447 / 525 | 精排与融合 |
| `rerankWeight` | 425 / 526 / 2237 | 精排与融合 |
| `rerankPool` | 435 / 436 / 529 | 精排与融合 |
| `rerankCjkWeight` | 430 / 527 | 精排与融合 |
| `rerankCjkPool` | 431 / 433 / 528 | 精排与融合 |
| `rerankCjkModelDir` | 428 | 精排与融合 |
| `consolidate` | 622 | 反思与合并 |
| `autoSupersede` | 623 | 反思与合并 |

### 5.3 四个不暴露的键

`toolWaitMs`、`flushThrottleMs`、`salienceHint`、`evidenceCount` 只出现在默认值 / 白名单 / schema 里，没有读取点。暴露了也不会生效，留在 PLAN 里备查，不进面板。

---

## 6. macOS 风格落进真实代码的落点

### 6.1 `vendor/meow-memory/lib/client.js`（样式与结构）

| 位置 | 现状 | 改法 |
| --- | --- | --- |
| `2021` | `var CSS_ID2 = "meow-memory-settings-css";` | 不改 id；新增 `CSS_ID3 = "meow-memory-settings-css-macos"` 便于灰度与回滚 |
| `2022-2xxx` | `var CSS2 = \`…\`` 约 2,973 字符、34 个 `.meowmm_set_*` 选择器 | 整段替换为原型 `<style>` 的 macOS 版，选择器前缀保持 `.meowmm_set_` 不动（模板字符串，注意反引号与 `${}` 转义） |
| `2546` | `function injectSettingsCss()` | 保持函数签名；内部改为 `tag.textContent = CSS3`，并给 `<style>` 加 `data-mm-theme` |
| `2548` | `document.querySelector('style[data-plugin-css="${CSS_ID2}"]')` | 同步换成 `CSS_ID3`；老 id 的 style 要移除，避免两套规则叠加 |
| `2552` | `tag.dataset.pluginCss = CSS_ID2;` | 同上 |
| `2555` | `tag.textContent = CSS2;` | 换成新常量 |
| `2562` | `injectSettingsCss();`（`applySettingsPage` 内） | 不改；确保主题变化时也调一次 |
| `2574` | `name: "settings.section"` 注册 | 不改槽位名 |
| `2589` | `ctx.slots.inject("settings.section", …)` | 不改挂载方式；渲染函数里补 `titlebar` 与 `notes` 两块 DOM |

**token 挂哪个选择器**（关键决策）：不要挂 `:root`——插件注入进宿主页面，`:root` 会污染整个 DSH 界面。挂 **`.meowmm_set_page`**：

```css
.meowmm_set_page{
  /* 共享尺度 */
  --mm-s1:4px; --mm-s2:8px; --mm-s3:12px; --mm-s4:16px; --mm-s5:20px; --mm-s6:24px;
  --mm-r-sm:8px; --mm-r-md:12px; --mm-r-xl:16px;
  --mm-dur-1:120ms; --mm-dur-2:180ms; --mm-dur-3:220ms; --mm-dur-4:260ms;
  --mm-ease-out:cubic-bezier(.22,.61,.36,1);
  --mm-ease-io:cubic-bezier(.4,0,.2,1);
  --mm-spring:cubic-bezier(.34,1.56,.64,1);
  /* 浅色默认；宿主有 data-theme 时以下面两段覆盖 */
  --mm-bg:#fff; --mm-panel:#fff; --mm-line:rgba(60,60,67,.10);
  --mm-tx:var(--dsw-alias-label-primary,#1c1c1e);
  --mm-tx-2:var(--dsw-alias-label-secondary,#3a3a3c);
  --mm-tx-3:var(--dsw-alias-label-caption,#8e8e93);
  --mm-accent:#007aff;
  color:var(--mm-tx);
  background:var(--mm-bg);
}
html[data-theme="dark"] .meowmm_set_page{
  color-scheme:dark;
  --mm-bg:#1c1c1e; --mm-panel:#2c2c2e; --mm-line:rgba(255,255,255,.09);
  --mm-tx:#f2f2f7; --mm-tx-2:#c7c7cc; --mm-tx-3:#8e8e93;
  --mm-accent:#0a84ff;
}
@media (prefers-color-scheme:dark){
  html:not([data-theme="light"]) .meowmm_set_page{ /* 同一组深色值 */ }
}
```

- 宿主已提供 `--dsw-alias-label-primary/secondary/caption` 与 `--dsw-alias-border-l2/l3`（仓库内实测存在），能复用就复用，其余用 hex 兜底。
- 前缀用 `--mm-`，避免与宿主 `--bg` / `--line` / `--panel` 撞名（星图的 `style.css` 就占了这几个名字）。
- 主题检测：优先 `document.documentElement.dataset.theme`；没有则 `matchMedia('(prefers-color-scheme: dark)')`；监听 `change` 重挂 CSS。

### 6.2 `vendor/meow-memory` 的模板结构

新增/替换的 DOM 骨架（都在 `client.js` 的渲染函数里，`el()` 调用形态）：

```
.meowmm_set_page
├ .mm_titlebar（38px，三颗交通灯 span + 居中标题，纯装饰 aria-hidden）
├ .mm_shell
│  ├ aside.mm_side（236px，搜索框 + 12 个 nav 按钮）
│  └ main.mm_main（页头 sticky + 分组卡 + 设计说明折叠）
└ .mm_savebar（role=status aria-live=polite）
```

对应 34 个旧类：`.meowmm_set_row` → `.mm_row`、`.meowmm_set_ctrl` → `.mm_ctrl`、`.meowmm_set_sw` 复用为 `.mm_sw`；**类名保留 `.meowmm_set_` 前缀也可以**，但两套前缀不要混用，否则 §6.1 的 CSS 会出现半新半旧。

### 6.3 `vendor/dsh-memory-nebula/lib/web/app.js`（星图视图，只做一致性）

- 星图**没有** `settings.section` 注册（全仓库 `grep settings\.section` 只命中 meow-memory）。它的可改点只有三处：
  - `app.js:571` 的 `function section(title, chips, reset)`：分组标题的排版跟设置页统一（13px/600，`--tx-2`）。
  - `app.js:364 / 382 / 412 / 429` 的 chips 行：hover 加 120ms 背景过渡、按下 `scale(.97)`——与设置页同一套 `--mm-dur-1` / `--mm-spring`。
  - `app.js:352 / 371 / 401 / 418` 的 `sw.style.background` 色块：保持语义色，不加过渡（切筛选时同时闪 7 个色块会花）。
- `lib/web/style.css:6-15` 已占用 `--bg` / `--bg-2` / `--panel` / `--line` / `--text` / `--accent`（`#6ce0ff` 青色）。**不要**在 nebula 作用域里套用设置页的 macOS 蓝 token；星图是暗色太空主题，强行统一会毁掉它的星空底。

### 6.4 构建期补丁 `tools/patch-settings-fields.mjs`

- `NEW_FIELDS`（29-52 行）追加 12 个键的字段描述（label / hint / unit / min / max / step / 默认值），字段顺序按 §5.1 分组排。
- 补丁是**锚点唯一**的字符串替换：`var CSS2 = ` 1 处、`tag.textContent = CSS2;` 1 处、`meowmm_set_page` 4 处（不可整段替换）、`injectSettingsCss` 2 处、`CSS_ID2` 3 处、`settings.section` 3 处、`function placeholderOf` 1 处。
- 改完必须跑 `tools/check-client-bundle.mjs` 的 11 条断言（含「CSS 里不得出现 `@import`」「不得出现外链」）。

---

## 7. 实现步骤

| 步骤 | 内容 | 产出 / 验证 |
| --- | --- | --- |
| S1 | 冻结原型：`docs/proto/settings-preview.html` 定稿（本文件 §4/§8 的读数） | 33 项断言全绿、零外链 |
| S2 | 在 `patch-settings-fields.mjs` 追加 12 个字段描述，先在原型里确认文案与默认值 | `node tools/patch-settings-fields.mjs --dry-run` 输出 diff |
| S3 | 用原型 CSS 替换 `CSS2`，类名统一前缀，token 挂 `.meowmm_set_page` | 本地 `dsh web` 打开设置页，深/白各截一张 |
| S4 | 渲染函数补 titlebar / 侧栏 / 搜索 / 计数徽标 / 折叠说明 | 46 项全渲染，导航 12 项 |
| S5 | 交互：开关、分段、行 hover、按钮回弹、折叠、滚动遮罩、保存条 | §4 表逐条手测 |
| S6 | 校验：数字越界、时段四类错误、非法值保留、错误 `role=alert` | 用 `25:00-26:00`、`12:00-09:00`、`09:00-12:00,11:00-13:00` 各测一次 |
| S7 | 主题：`data-theme` 监听 + `prefers-color-scheme` 兜底 + `localStorage` | 三档切换后刷新仍保持 |
| S8 | 回归：`check-client-bundle.mjs` 11 条 + 真机深/白截图 + `reduce` 模拟 | 全绿后交评审 |

---

## 8. 验收判据

| # | 判据 | 测法 |
| --- | --- | --- |
| 1 | 单文件、零外链 | `grep -c 'https\?://\|@import\|<link\|fetch(\|XMLHttpRequest\|src='` = 0 |
| 2 | `<style>` 1 个、`<script>` 1 个、无 `<details>` | 正则计数 |
| 3 | JS 语法 | 抽出 `<script>` 写临时 `.js`，`node --check` 退出码 0（读取必须 `[IO.File]::ReadAllText(path,[Text.UTF8Encoding]::new($false))`，`Get-Content -Raw` 会按 GBK 读成乱码伪造语法错误） |
| 4 | 46 可编辑 + 4 只读 = 50 行 | 渲染后 `.row` 计数 |
| 5 | 12 个导航项、计数徽标只统计改动 | 渲染后 `.nav-b` 计数 |
| 6 | 三档主题 | `?theme=light` 后 `data-theme=light`；`auto` 跟随系统 |
| 7 | 十类动效可触发 | §4 表逐条断言（本次 33/33） |
| 8 | `reduce` 下无位移 | DevTools 模拟 `prefers-reduced-motion: reduce`，检查 `animation:none`、`transform:none`、`mask-image:none` |
| 9 | 对比度 | 深/白各抽 6 组前景/背景，正文 ≥ 7:1、hint ≥ 4.5:1 |
| 10 | 危险操作二次确认 | 清空/迁移都必须勾选确认才可提交 |
| 11 | 时区下拉 | 10 项（跟随宿主 + 9 个常用区），真实实现用 `Intl.supportedValuesOf("timeZone")` 全量 |
| 12 | 补丁不破坏产物 | `check-client-bundle.mjs` 11 条断言 + `git status` 不出现 `lib/client.js` 以外的意外改动 |

### 8.1 本次自证读数（2026-12-04）

| 项 | 读数 |
| --- | --- |
| 原型文件 | 93,702 B / 1,809 行 |
| CSS | 29,079 字符（`<style>` 1 个） |
| JS | 47,183 字符（`<script>` 1 个），`node --check` 退出码 0 |
| 外链扫描 | 0 |
| 渲染行数 | 50（46 可编辑 + 4 只读） |
| 导航项 | 12 |
| 键名胶囊 | 51（50 字段 + 1 示例） |
| 开关 | 9 个 `role="switch"` |
| 交互断言 | 33/33 PASS |
| `prefers-reduced-motion` | CSS 1 个媒体查询块覆盖 7 条规则（时长压平、组切换、折叠、chip、遮罩、按钮位移、滚动），JS 1 处 `matchMedia` 决定 `scrollIntoView` 的 behavior |
| 演示改动 | 2 项（`inject.injectBodyMax=320`、`dream.suppressWindows='09:00-12:00, 14:00-18:00'`） |
| PLAN 文件 | 约 32 KB / 451 行 |

---

## 9. 不做什么

1. 不改 `lib/client.js` 产物，只改构建期补丁与 `tools/`。
2. 不动 `vendor/` 其余插件；nebula 只做一致性微调，不套用 macOS 蓝。
3. 不做多列卡片瀑布：46 项仍是一列，扫读优先。
4. 不加彩色图标、渐变、发光、玻璃拟态堆叠。
5. 不做「自动保存」开关：DSH 设置层本身就是即时生效，多一个开关只会制造歧义。
6. 不引入框架与构建链：原型是单 HTML，真实实现仍用 `el()` 手写 DOM。
7. 不给「运行状态」做可编辑：那是只读快照，编辑没有落点。
8. 不做移动端原生手势；≤720px 只保证可读可用。
9. 不把 token 挂 `:root`，避免污染宿主。
10. 不用 `display:none` 做折叠（高度过渡会断）。
11. 不省略 `prefers-reduced-motion`。
12. 不删除旧 CSS 变量名，先并存一个版本再清理（回滚成本）。

---

## 附录 A · 46 项逐组对照（34 出厂 + 12 新增）

键名一律写面板里的 `data-key`（组前缀已补全），与原型 `<script>` 顶部 `FIELDS` 常量逐字一致。

| 组 | 出厂项（34） | 新增项（12） | 小计 |
| --- | --- | --- | --- |
| 基础 `g-base` | `base.enabled` | `base.compatAliases`、`base.topicPages` | 3 |
| 检索与注入 `g-inject` | `inject.hitTopK`、`inject.titleMax`、`inject.injectMaxChars`、`inject.injectFloor`、`inject.injectQuestionFloor`、`inject.injectBodyMax`、`inject.injectSessionBudget`、`inject.injectRepeatSim`、`inject.injectMarginRatio`、`inject.injectReinjectTurns`、`inject.injectTurnMaxChars` | `inject.multiQuery` | 12 |
| 星图邻域 `g-neighbor` | `neighbor.neighborInject`、`neighbor.neighborMax`、`neighbor.neighborChars`、`neighbor.neighborMinScore`、`neighbor.neighborSuspectTurns`、`neighbor.neighborSoloEdge` | — | 6 |
| 精排与融合 `g-rerank` | — | `rerank.rerank`、`rerank.rerankWeight`、`rerank.rerankPool`、`rerank.rerankCjkWeight`、`rerank.rerankCjkPool`、`rerank.rerankCjkModelDir` | 6 |
| 反思与合并 `g-reflect` | `reflect.reflect`、`reflect.reflectTurns` | `reflect.consolidate`、`reflect.autoSupersede` | 4 |
| 合并任务模型 `g-delegate` | `delegate.model`、`delegate.effort` | — | 2 |
| 空闲整理 `g-dream` | `dream.enabled`、`dream.idleMinutes`、`dream.suppressWindows`、`dream.suppressLeadMinutes`、`dream.checkMinutes`、`dream.timeZone`、`dream.rulesReviewDays` | — | 7 |
| 回复与目录 `g-reply` | `reply.projectMaxChars` | `reply.guideMaxChars` | 2 |
| 语言 `g-language` | `language.promptLang` | — | 1 |
| 目录与迁移 `g-storage` | `storage.projectDir`、`storage.homeDir`、`storage.autoMigrate` | — | 3 |
| 运行状态 `g-runtime` | `rt.version`、`rt.tools`、`rt.db`、`rt.ns`（只读，无输入控件） | — | 4 行 |
| 危险操作 `g-danger` | 迁移 / 清空本库两个按钮（各带二次确认） | — | 0 字段 |

合计：出厂 34（1+11+6+0+2+2+7+1+1+3）+ 新增 12（2+1+6+2+1）= 46 个可编辑字段，再加 4 个只读行 = 渲染 50 行。`isNew` 恰好 12 处，与上表新增列一一对应；新增项全部是宿主已读、但面板此前没暴露的键（读取行号见 §5.2）。

> 口径说明：出厂 34 = vendor 19 + 构建期补丁 15（`tools/patch-settings-fields.mjs:29-52`，8 inject + 6 neighbor + 1 reply）。精排与融合整组 6 项都是新增，所以该组没有出厂项；空闲整理 7 项全在补丁里，因此没有新增项。

## 附录 B · 33 项交互自测（本次全过）

1. 标题栏三颗交通灯；2. 标题文案「宏记忆 · 设置」；3. 分段胶囊有宽度（42px）；4. 默认选中深色；5. 切白色生效；6. 胶囊 `translateX(1px→43px)`；7. 白色按钮 `aria-pressed`；8. `themeNote` 更新；9. 面板初始收起；10. 收起高度 0；11. 点击展开；12. 展开后有高度；13. `aria-controls` 指向正文；14. 工具条按钮能收起；15. 初始 `at-top`；16. 滚 400px 后取消 `at-top`；17. `--head-h=81px`；18. 保存后底部提示条出现；19. 提示条文案「已保存」；20. 字段出现「已改动」徽标；21. 点导航目标卡带 `.enter`；22. 240ms 后自动移除；23. 导航 `aria-current` 跟随；24. 超上限报错「不能大于 10」；25. 非法值不被吞（仍是 `99`）；26. 搜索收窄到 5 行；27. 二次确认弹窗打开；28. Esc 关闭；29. 点键名有 toast 反馈；30. `prefers-reduced-motion` 媒体查询存在；31. 弹簧曲线存在；32. 毛玻璃存在；33. 无 console 报错。

## 附录 C · 文件清单

| 文件 | 作用 |
| --- | --- |
| `docs/proto/settings-preview.html` | 单文件原型（深/白、十类动效、46+4 字段、localStorage 主题） |
| `docs/PLAN-SETTINGS.md` | 本文件：设计依据、token、动效表、真实代码落点、验收读数 |
| `tools/patch-settings-fields.mjs` | 构建期补丁（字段扩容的唯一合法入口） |
| `vendor/meow-memory/lib/client.js` | 设置页 CSS（`CSS2`）与渲染函数（真实实现目标） |
| `vendor/dsh-memory-nebula/lib/web/{app.js,style.css}` | 星图视图，只做交互一致性 |

**打开方式**：直接双击原型，或 `?theme=light` / `?theme=dark` / `?theme=auto` 强制主题；`/` 聚焦搜索、`Esc` 关闭弹窗、点键名复制。
