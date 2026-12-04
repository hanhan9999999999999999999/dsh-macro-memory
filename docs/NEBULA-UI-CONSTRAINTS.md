# 星图 UI 改版：判据边界清单

> 用途：让「ui 大改」在动手前就知道哪些字节是被钉住的，别等交付后返工。
> 这份清单不是我猜的，每一条都能指着 `tools/` 或 `verify.mjs` 的行号说「就是这里在红」。
> 读法：§2 是必背的十四条字面量，§3 是沙箱边界，§6 是**可以随便重写**的部分。
> 最后更新：0.36.5 之后，与 `tools/probe-nebula.mjs`（51 条）、`verify.mjs` FR 组（7 条）、
> `verify.mjs` 改名组（12 条）、`tools/probe-client-ui.mjs`（22 条）对齐。

---

## 0. 一句话

星图的视觉层（配色、排版、间距、圆角、阴影、动画、图标、布局结构）**几乎完全自由**；
被钉死的只有 14 处字面量、3 个纯函数的签名、1 个沙箱边界、2 个「形状」陷阱。
把这 20 项当成不可协商的接口，剩下全部可以推倒重来。

---

## 1. 谁会打红你：判据地图

| 文件 | 谁在管 | 条数 | 管的是什么 |
| --- | --- | --- | --- |
| `vendor/dsh-memory-nebula/lib/web/space3d.js` | `tools/probe-nebula.mjs` | 约 20 | 三个纯函数的行为 + 9 条接线形状 |
| `vendor/dsh-memory-nebula/lib/web/app.js` | `tools/probe-nebula.mjs` | 约 14 | 12 条面板接线 + 画布水印 |
| `vendor/dsh-memory-nebula/lib/web/style.css` | `tools/probe-nebula.mjs` | 1 | 只要 `.slider .k {` 还在 |
| `vendor/dsh-memory-nebula/lib/web/index.html` | `verify.mjs` | 2 | `<title>` 逐字、无旧名 |
| `vendor/dsh-memory-nebula/lib/web/i18n.js` | `verify.mjs` | 4 | 改名标记、英文名、窗口标题、旧名只留一处说明 |
| `vendor/dsh-memory-nebula/lib/web/render.js` | `verify.mjs` | 1 | 只查「无旧名」，**没有任何结构断言** |
| `vendor/dsh-memory-nebula/lib/web/nav.js` | 无人 | 0 | 完全自由 |
| `vendor/dsh-memory-nebula/lib/client.js` | `verify.mjs:415` | 1 | `var LABEL = '宏记忆 · 星图'` 逐字 |
| `vendor/dsh-memory-nebula/lib/host/share.js` | `verify.mjs:429` | 1 | needle `'<title>宏记忆 · 星图</title>'` |

读法：`render.js` 与 `nav.js` 合计 113 KB，**一条结构判据都没有**——视觉重构的主战场就在这里。

---

## 2. 必须活着的十四条字面量

改完用 §7 的命令验收；下面每一条都是 `includes()` 全串匹配，少一个字符就红。

### 2.1 页面身份（`verify.mjs:405-432`）

| # | 文件 | 必须含 |
| --- | --- | --- |
| 1 | `lib/web/index.html` | `<title>宏记忆 · 星图</title>` |
| 2 | `lib/web/i18n.js` | `[macro-fusion 0.2.11]`（改名标记，注释里即可） |
| 3 | `lib/web/i18n.js` | `"宏记忆 · 星图": "Macro Memory · Graph"` |
| 4 | `lib/web/i18n.js` | `lang === 'en' ? 'Macro Memory · Graph' : '宏记忆 · 星图'` |
| 5 | `lib/host/share.js` | `'<title>宏记忆 · 星图</title>'`（带单引号，与 index.html 的 title 一字不差） |
| 6 | `lib/client.js` | `var LABEL = '宏记忆 · 星图'` |

### 2.2 画布水印（`verify.mjs:412`）

| # | 文件 | 必须含 |
| --- | --- | --- |
| 7 | `lib/web/app.js` | `g.fillText('MACRO MEMORY'` |

注意是**单引号**、全大写、`g.` 前缀。视觉上想换成更淡的字重可以，但这一行要留着（可以调整 `globalAlpha` 与字体）。

### 2.3 旧名残留（`verify.mjs:407-411`）

| # | 文件 | 必须**不含** |
| --- | --- | --- |
| 8 | `index.html` / `app.js` / `render.js` | `记忆星图`（零处） |
| 9 | `i18n.js` | `记忆星图` **恰好一处**，且那一处必须匹配 `/原来叫「记忆星图」/` |

这条很阴：`i18n.js` 里如果为了「迁移说明」再写一次旧名，计数变 2 就红。

### 2.4 面板接线（`probe-nebula.mjs` + `verify.mjs:10410-10414`）

| # | 文件 | 必须含 |
| --- | --- | --- |
| 10 | `app.js` | `state.space3d.setLocal(null, 0)` |
| 11 | `app.js` | `先点一颗星，局部图才知道从谁出发` |
| 12 | `app.js` | `const base = (NS && NS.FORCE_BASE)` |
| 13 | `app.js` | `const FORCE_KEY = 'nebula.force'` |
| 14 | `style.css` | `.slider .k {` |

### 2.5 还有两条「不许出现」

| 文件 | 不许出现 | 出处 |
| --- | --- | --- |
| `app.js` | `window.NebulaSpace.FORCE_BASE` | `verify.mjs:10402`，必须走 `NS && NS.FORCE_BASE` |
| `space3d.js` | `memory_`（任何位置，含注释） | `verify.mjs:10418` |

---

## 3. `space3d.js` 的沙箱边界（最容易踩的一条）

`probe-nebula.mjs:39-51` 用 `vm.runInNewContext` 跑这个文件，给的全套全局只有：

```js
window, localStorage{getItem,setItem,removeItem}, document{createElement},
requestAnimationFrame, cancelAnimationFrame, performance{now}, console, globalThis, self
```

而 `document.createElement` 返回的是一个**假 canvas**：

```js
{ style: {}, getContext: () => null, addEventListener: noop }
```

### 因此，`space3d.js` 的**顶层**（`create()` 外面）绝对不能出现：

- `document.documentElement` / `document.body` / `document.getElementById` / `querySelector`
- `window.matchMedia(...)`（沙箱里没有）
- `window.addEventListener` / `document.addEventListener`
- `getComputedStyle(...)`
- 任何在顶层 `canvas.getContext('2d')` 后立刻用返回值的写法（`getContext()` 返回 `null`）

### 主题色怎么进渲染器

不许多读一次 DOM。两条合法路径：

1. **`create(canvas, opts)` 里传**：`app.js` 读 `getComputedStyle` 拿 token，把颜色对象作为 `opts.colors` 传进去；
2. **导出一个 setter**：`NS.setColors({...})`，由 `app.js` 在主题切换时调用，内部只改模块级变量。

`LEVEL_COLOR` / `TYPE_COLOR` 是导出常量（`probe-nebula` 不查值，但 `create()` 依赖它们），
若要改成从 CSS 变量取，必须走上面两条路径之一，不能在顶层求值。

---

## 4. 三个纯函数的签名契约

`probe-nebula.mjs:63-66` 与 `verify.mjs:10387-10393` 要求导出**整串逐字**：

```js
window.NebulaSpace = { create, LEVEL_COLOR, TYPE_COLOR, neighborhoodIds, forceParams, labelAlpha, FORCE_BASE }
```

- **顺序不能变**，空格不能变，逗号不能变。想加 `setColors`，只能另起一行追加：
  ```js
  window.NebulaSpace.setColors = setColors
  ```
- 行为契约（改签名就红，改内部实现随便）：
  - `neighborhoodIds(edges, id, depth)` → `Set | null`。`depth=0` 或空 `id` 返回 **`null`**（不是空集合）；坏边跳过；孤岛只含起点。
  - `forceParams(ui)` → 夹取后的力参数。`repulse` 上限 20000、`springRest` 下限 30、`clusterPull` 下限 0.08、`damping` 上限 0.96、非数字/null 回默认。
  - `labelAlpha(dist, near, far)` → 窗口内 1→0 线性；边界仍是 1 与 0；窗口反了按近端一刀切；`NaN` 返回 0。

---

## 5. 两个「形状」陷阱

### 5.1 `FORCE` 对象必须以 4 空格缩进的 `}` 收尾

`probe-nebula.mjs` 用 `/const FORCE = \{[\s\S]*?\n    \}/` 抓这个字面量，再与 `FORCE_BASE` 逐位比。
如果把 `const FORCE = {...}` 重排成 2 空格缩进、或改成 `Object.freeze({...})`、或拆成多行 `const FORCE =\n  {...}`，正则抓不到 → 判据会以一种看不懂的方式红。

**建议：这块一个字都别动**，视觉改版不需要碰物理参数。

### 5.2 `state.local && !state.local.has` 只能出现一次

`verify.mjs:10397` 数的是 `(s3d.match(/state\.local && !state\.local\.has/g) || []).length === 1`。
如果为了「命中集高亮」再写一次同样的判断，立刻变 2 → 红。

**合法做法**：抽成一个局部函数 `const hiddenByLocal = (n) => state.local && !state.local.has(n.id)`，
但那样 `visible()` 里那**唯一一处**就没了，同样红。所以正确姿势是：

```js
// 唯一一处，就是这个表达式本身
if (state.local && !state.local.has(n.id)) return false
```

其它地方要判局部图，写 `!visible(n)` 或 `state.local.size`，别复制这个表达式。

---

## 6. 可以自由重写的部分（占视觉层 95%）

明确列出，免得过度保守：

- `style.css` **整份重写**（60 KB / 1,700+ 行）——只要保留 `.slider .k {` 这一条选择器。
  - token 可以整体换代（`--bg` / `--panel` / `--accent` 等），因为星图的 web 文件**不读宿主 CSS 变量**；
    但注意 `docs/PLAN-SETTINGS.md` 定过一条：设置页用 `--mm-` 前缀就是为了避开星图已占的 `--bg/--panel/--line`，
    所以**星图这三个名字要继续占着**，别让设置页的 token 泄进来。
- `index.html` 结构重排——`<title>` 之外随便改；`<details>` 建议换 `<dialog>`。
- `render.js` 配色、层级、光晕、边束、标签排版——**没有任何结构断言**。
- `nav.js` 整份——**零判据**。
- `app.js` 的 DOM 结构、工具栏布局、结果列表、详情抽屉、面包屑、空状态、快捷键——
  只要 §2.4 那五条字面量还在、§5.1 的 `FORCE` 不动、`inp.oninput` 里不出现 `applyForceToStage|setForce`、
  `inp.onchange` 里保留 `saveForceUI(forceUI)\n      applyForceToStage()` 这两行（缩进 6 空格）。
- 三档主题（深/浅/跟随系统）：新增 `data-theme` 开关完全可以，`app.js` 不在沙箱里，`matchMedia` 随便用。

---

## 7. 验收命令与预期读数

```powershell
node tools/probe-nebula.mjs      # 51 条，全 PASS
node tools/probe-client-ui.mjs   # 22 条，全 PASS
node tools/doctor.mjs            # ALL PASS，顶格 171 条
```

只改 `lib/web/` 下文件时，不必跑全量 `check-all`（约 400 秒）；但 `doctor` 必须跑，
因为它核 `VENDOR.json` 的账本指纹——改了 vendor 下任何字节都要先：

```powershell
node tools/make-vendor-manifest.mjs   # 重算 53 文件 / 字节数 / sha256
```

并同步两棵安装树的 `vendor/dsh-memory-nebula/`（否则安装态与仓库态不一致）。

---

## 8. 撞红速查

| 症状 | 真实原因 |
| --- | --- |
| `space3d.js 能在纯 window 沙箱里跑起来` FAIL | 顶层碰了 `document` / `matchMedia` / `getComputedStyle` |
| `导出了三个纯函数与 FORCE_BASE` FAIL | 导出语句被重排，或改成了 `export {}` 风格 |
| `面板兜底值与 FORCE_BASE 同数` FAIL | 改了 `FORCE_BASE` 没同步 `app.js` 里 `|| {...}` 的兜底 |
| 一条 FR 判据莫名 FAIL 且没有报错细节 | `const FORCE = {...}` 的缩进变了，正则抓不到 |
| `局部图只在 visible() 里裁` FAIL | `state.local && !state.local.has` 出现了 0 次或 2 次 |
| `口径: 星图前端没有旧名残留` FAIL | 新文案/注释里写了「记忆星图」 |
| `口径: 离线快照的 needle 与页面标题一致` FAIL | 改了 `<title>` 没同步 `lib/host/share.js` |
| `口径: 侧栏/iframe 标签与面板同名` FAIL | 改了 `lib/client.js` 的 `var LABEL` |
| `doctor` 报账本指纹不一致 | 改了 vendor 下文件但没重跑 `make-vendor-manifest` |

---

## 9. 一句话给改版的人

被钉住的是**接口**，不是**长相**。那十四条字面量是「产品名字」，三个纯函数是「物理引擎」，
沙箱边界是「这个文件必须能被单独加载」。除此之外——把 60 KB 的 CSS 全部扔掉重写，没人会拦你。
