/**
 * 数清两套插件「工具 schema」的静态体积（不加载插件、不碰运行中的 DSH）。
 * 支持两种源码形态：
 *   A. ctx.tools.register({ name, ... })         —— nebula 的写法（内联字面量）
 *   B. function xxxTool() { return { name, ... } } —— meow 编译后的写法（工厂返回字面量）
 * 口径（0.2.126 起分两本账）：
 *   · schema = parameters + output 两段（真正投影进宿主上下文的那部分），**受预算管**；
 *   · 整字面量 = 连 render 闭包、局部引用一起数，只当「粗胖警戒线」，不看小波动。
 * 分开的理由：0.2.126 的 render 去重让 memory_search 的字面量长了 1.3 KB，schema 一个字节
 * 没动——拿字面量当判据，会把「改实现」误判成「塞描述」，人就开始抬上界。
 * 描述文本若走 i18n（T("key")）则不计入，需另看 prompts/*.md。
 *
 * [macro-fusion 0.2.82] 这个脚本原本跑不动（用了没导入的 root，ReferenceError），
 * 因为没人跑、也没断言盯着，坏了很久。现在它取 vendorDir，并自己判「17 个原工具一个不少、
 * 字面量不膨胀」，进了 check-all——不跑的脚本一定会烂。
 */
import { vendorDir } from './_root.mjs'
import { readFileSync } from 'node:fs'


function cutObject(src, openIdx) {
  let depth = 0, inS = null, esc = false
  for (let i = openIdx; i < src.length; i++) {
    const c = src[i]
    if (inS) {
      if (esc) { esc = false; continue }
      if (c === '\\') { esc = true; continue }
      if (c === inS) inS = null
      continue
    }
    // [macro-fusion 0.9.0] 注释要先跳过去。之前这里只认字符串定界符，于是注释里
    // 出现一个反引号（`id.slice(0, 8)` 这种）就被当成模板字符串的开头，后面整段
    // 被吞进「字符串」里，配对的 `}` 全找错——结果 memory_search 的 schema 从
    // 5,927 B 涨到 7,150 B，两条体积判据红在一句注释上。探针自己的词法得先对。
    if (c === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i)
      i = nl < 0 ? src.length : nl
      continue
    }
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2)
      i = end < 0 ? src.length : end + 1
      continue
    }
    if (c === '"' || c === "'" || c === '`') { inS = c; continue }
    if (c === '{') depth++
    else if (c === '}') { depth--; if (depth === 0) return src.slice(openIdx, i + 1) }
  }
  return src.slice(openIdx)
}

/** schema 字节：parameters + output 两段（写进宿主上下文的就是这两段）。 */
function schemaOf(block) {
  const pi = block.indexOf('parameters:')
  if (pi < 0) return -1
  const params = cutObject(block, block.indexOf('{', pi))
  let out = ''
  const oi = block.indexOf('output:', pi)
  if (oi > 0) out = cutObject(block, block.indexOf('{', oi))
  return Buffer.byteLength(params + out, 'utf8')
}

const allRows = []

function scan(file, label) {
  const src = readFileSync(file, 'utf8')
  const rows = []
  const seen = new Set()

  // A. ctx.tools.register({ ... })
  for (const m of src.matchAll(/tools\.register\s*\(\s*\{/g)) {
    const open = src.indexOf('{', m.index + m[0].length - 1)
    const block = cutObject(src, open)
    const nm = block.match(/name:\s*['"]([a-z_0-9]+)['"]/)
    const name = nm ? nm[1] : '(unnamed)'
    if (seen.has(name)) continue
    seen.add(name)
    const schemaBytes = schemaOf(block)
    if (schemaBytes < 0) continue
    rows.push({ name, bytes: Buffer.byteLength(block, 'utf8'), schema: schemaBytes, form: 'register' })
  }

  // B. return { name: "<tool>", ... }  （name 字面量以双引号出现，且前面 60 行内有 function）
  for (const m of src.matchAll(/name: "([a-z_]+_[a-z_]+)",/g)) {
    const name = m[1]
    if (seen.has(name)) continue
    const back = src.lastIndexOf('return {', m.index)
    if (back < 0 || m.index - back > 4000) continue
    const open = back + 'return '.length
    const block = cutObject(src, open)
    if (!block.includes('parameters')) continue
    seen.add(name)
    const schemaBytes = schemaOf(block)
    if (schemaBytes < 0) continue
    rows.push({ name, bytes: Buffer.byteLength(block, 'utf8'), schema: schemaBytes, form: 'factory' })
  }

  allRows.push(...rows)
  const total = rows.reduce((a, r) => a + r.bytes, 0)
  const schemaTotal = rows.reduce((a, r) => a + r.schema, 0)
  console.log('== ' + label + '：' + rows.length + ' 个工具，schema 合计 ' + schemaTotal + ' B，整字面量 ' + total + ' B')
  for (const r of rows) console.log('   ' + r.name.padEnd(22) + 'schema ' + String(r.schema).padStart(6) + ' B · 字面量 ' + String(r.bytes).padStart(6) + ' B  (' + r.form + ')')
  return schemaTotal
}

const a = scan(vendorDir + '/meow-memory/lib/index.js', 'meow-memory')
const b = scan(vendorDir + '/dsh-memory-nebula/lib/index.js', 'memory-nebula')
const sum = a + b
const literalSum = allRows.reduce((acc, r) => acc + r.bytes, 0)
console.log('\n合计 = schema ' + sum + ' B（' + (sum / 1024).toFixed(1) + ' KB）· 整字面量 ' + literalSum + ' B')
console.log('粗估 token：混合中英按 3.5–4 字符/token → 约 ' + Math.round(sum / 4 / 1000) + '–' + Math.round(sum / 3.5 / 1000) + ' K token')
console.log('注：JSON 化后含 key 引号与转义，线上体积略大于此值；不含宿主附加字段；i18n 描述（T("key")）另计。')
console.log('※ 这是 0.1.x「拼接态」的下界基线（17 个原工具，未做 i18n 描述与 JSON 开销）；')
console.log('  0.2.x 融合后对外只注册 10 个工具：原始参数见 verify.mjs A 段，')
console.log('  宿主 projectToolSchema 当前预算上限 21,100 B（tools/probe-host.mjs D2 实测值见该支报告）。')

// ── 判据（0.2.82）──────────────────────────────────────────────────────────
// 这个脚本 0.2.7x 起就跑不动（用了没导入的 `root`），因为没人跑它、也没有断言盯着它，
// 坏了三个月没人知道。修法不是「修一行」，是让它进 check-all 并自己出判决：
//   · 清单：两个引擎的原工具一个不少、也没有多出来的（「meow 原有功能绝不能砍」的可执行版）；
//   · 体积：合计不许膨胀（参数只许变瘦，不许悄悄长回去）。
// 注意 --check 抓不到 ReferenceError：语法过 ≠ 跑得过，只有真跑一次才算数。
const MEOW_TOOLS = [
  'memory_remember', 'memory_search', 'memory_find_similar', 'memory_read',
  'memory_update', 'memory_project', 'memory_home', 'memory_dream',
]
const NEBULA_TOOLS = [
  'nebula_recall', 'nebula_inspect', 'nebula_link', 'nebula_path', 'nebula_stats',
  'nebula_hygiene', 'nebula_bridge', 'nebula_sources', 'nebula_ingest',
]
// 上界不是等号：设成「今天的实测值」时，任何一次正当改动都会踩线（0.2.85 只加了
// importanceWeight 一个字段 + 排序表达式改长，就 87,419 > 87,326）。留 ~5% 余量：
// 判据要抓的是「悄悄长胖」（有人塞一段长描述、多开十个参数），不是「代码有变化」。
// [macro-fusion 0.2.123] 上界从 92,000 抬到 94,000：memory_search 新增了 context 参数
// （输入 1 行 + 输出 1 行 + render 两行 + execute 里的窗口取值），实测 16,083 → 17,023 B。
// 这是「加了一个真功能」，不是「有人塞了一段长描述」——但为了让两者以后还分得开，
// 再加一道单项护栏：最大的那个工具自己也有上界，总量涨了必须能指到是哪个工具涨的。
// [0.2.126] 判据的量从「整字面量」换成「schema」：render 实现变了，schema 没变，就不该红。
// 实测（0.2.126）：schema 合计 21,973 B（meow 16,415 + 星图 5,558），memory_search 单项 5,927 B。
// 上界留 ~9% 余量抓「悄悄长胖」，不是等于实测值。
// [0.19.0 W5 F5] schema 两项 23,907 / 7,394 → 24,245 / 7,732：`memory_search` 的 hits 多一个
// `matched`（类型 + items，不带描述——描述走 i18n 键 memory_search.out.hits.matched），render 多
// 一行「命中词：」。按老规矩只给实测值留 ~1%：24,500 / 7,800。
// 顺带记一笔踩过的坑：这条线量的是**工具对象字面量**（parameters + output，含 render 函数体），
// 所以写进 render 里的注释也算字节——第一版光注释就多花 200 B，被这两条判据当场抓住。
// [0.19.0 W5 F14] 24,245 / 7,732 → 24,920 / 7,732（memory_search 没再动）：涨的全在星图一侧——
// `nebula_stats` 加了可选 `ids`（类型 + items + 一句描述），整字面量同时多出那支批量分支与注释。
// 仍然只给实测值留 ~1%（25,200）；粗胖线 124,000 → 127,000（实测 125,743）。没有新增工具，
// S7b 的「工具总数 = 8」照旧——这一笔是给旧工具加参数换来的一次批量取数。
// [0.19.0 W5 F21] memory_search 多两个可选参数：`context`（两段式开合）与 `context_window`
// （邻居窗口宽），各自类型 + 默认值 + 一句描述，实测 7,732 → 7,877 B；整字面量 125,743 → 127,472。
// 抬上界照老规矩只贴实测值（+~1%，7,960 / 128,700），不按「反正没到合计线」随口放宽。
// [0.29.0 K1b] 25,200 → 26,700：`memory_search` 多一个可选参数 `pack`（类型 + 默认值 + 一句描述）
// 与回执里的块字段（`ids` / `pack{n,lo,hi,session}`），实测 schema 合计 25,200 → 26,544（+1,344）。
// 抬上界只给实测值留 ~0.6%，老规矩：上界贴着实测值才抓得住下一次悄悄长胖。
// [0.44.0 · as_of] 回溯参数给 memory_search 加了一整套候选集换行分支；
// 上界按真实增量抬 200 B，仍低于「再加一个中型参数就报警」的粗胖线。
// [F13 · 读时摘要] `abstract` 输入（类型 + 默认值 + 描述）与 `abstracted` 输出字段，
// 实测 27,254 B（+354）；抬到 27,400，留 146 B（~0.5%），仍按实测值贴线。
// [0.51.3 · 长文文档] `docId` / `docTitle`、`docScope` 与 `group:"docs"` 三处都是真参数：
// 实测 27,254 → 28,644（+1,390）；按老规矩贴实测留 ~0.9%，抬到 28,900。
// [local-patch 2026-12-13 P76] memory_read 新增 history 参数与两段版本史 render（+2,315 B），
// [local-patch 2026-12-13 P77] 再添 as_of 参数与回溯说明行（实测 30,126 B）。
// 按老规矩给实测值留 ~1%：30,450。
const BUDGET_BYTES = 30450
// [0.2.167] 6500 → 7500：memory_search 新增 band_keep（一整个参数：类型 + 默认值 + 描述，
// 统一工具与 meow 原工具各一份），实测 5,927 → 6,852 B。抬上界按老规矩只给实测值加 ~9.5%，
// 不按「反正还没到合计线」随口放宽——上界贴着实测值才抓得住下一次悄悄长胖。
// [0.29.0 K1b] 7,960 → 9,400：`pack` 参数（类型 + 默认值 + 描述）与 `ids` / `pack` 两个回执字段，
// 实测 7,960 → 9,254（+1,294，其中描述已按「只写形状」压到 61 字）。这是真功能，不是文案。
// [0.44.0 · as_of] 9459 B：多一个 as_of 参数与两句模式说明，单项上界抬到 9500。
// [F13 · 读时摘要] 9,857 B：多一个 abstract 参数与 abstracted 回执字段，抬到 9,950。
// [0.51.3 · 长文文档] `docScope` 加整篇候选集分支，实测 9,857 → 10,298（+441）；
// 抬到 10,400，留 ~1%——涨的是取整篇的入口，不是描述堆出来的。
const TOOL_BUDGET = { memory_search: 10400 }
// 整字面量只当粗胖警戒线（含 render 闭包、局部引用）：真有人塞一段长代码时它也拦得住。
// 105,000 → 106,000（0.2.170）：疑问框架剥离要在 explain 里说清「改过你的问法」，实测 105,156，
// 超 0.15%。这条线本来就不看小波动，为 156 B 去删一句可追溯性话反而本末倒置。
// 106,000 → 110,000（0.2.171）：历史补录整段（ident 过滤 + 逐层收 stale + 先打分再取前 N +
// 自己报名）是三十行真逻辑，实测 108,705。这不是文案膨胀，是功能本身——但也就到这儿了：
// 再往上就该拆工具（memory_search 已经 6,972 / 7,500），不是抬线。
// 110,000 → 112,000（0.4.0 P4）：星图加实体层 + 动态跳数，nebula_recall 多两个参数、
// 回执多两行（实体命中 / 走几跳），实测 110,3xx。加的是真功能，按老规矩只给实测值留 ~1.5% 余量。
// 112,000 → 116,000（0.9.2 W1）：分档可见。`memory_search` 的 render 多一个 `bandTag` 三元
// 与一处拼接，`hits` 对象多一个不可枚举的档号；实测 114,486（+2,486）。同样是功能，不是文案：
// 这条线量的是「整块工具字面量」，render 的真实逻辑一律算在内。按老规矩留 ~1.3% 余量。
// 116,000 → 120,000（0.9.2 W1 后半段）：三种「不知道」。出口多三个 note 常量（各自带一句
// 「该做什么」）、一个 `verdictOn` 守卫与一次 `verdictOf` 调用，实测 118,355（+3,869）。
// 数字不只花在文案上：`verdictOf` 这个纯函数的定义在引擎别处，这里只算它被**接进工具**的那几行——
// 但三个常量 + 让位判断 + 非枚举 `_verdict` 是真的长在 render 里的。留 ~1.4% 余量。
// 注意这一步把 schema 与字面量**分开看**是对的——schema 那两项（23,907 / 7,394）**没有**抬，
// 因为它们本来就紧贴实测值，抬它们等于把「不许悄悄长胖」作废。
// 120,000 → 122,000（0.17.0 W3）：`memory_search` 里接进两把回滚开关的**消费侧**——
// `const expose = view?.()?.bandExpose !== false;` 与 `const emptyGuardOn = ...` 两行、
// hits 序列化那处三元加一个条件、`_band` 非枚举那段加一个守卫、空手闸三行（`guard` /
// `guardFires` / `guardNote` 文案）外加 note 数组多插一格，实测 121,543（+3,188）。
// 判据本体（`emptyGuardFires` / `EMPTY_GUARD_FLOOR` / `bandNoOf`）在**工具之外**的模块级，
// 不进这个数——这正是当初把它提到模块级的附带好处。按老规矩只给实测值留 ~1.5% 余量。
// 122,000 → 124,000（0.18.0 W4）：`memory_link` 多了 `gone` 那一支的两句人话（path 版与普通版），
// 外加 `memory_link` 描述里「归档的记忆不参与星图」一句，实测 122,283（+740）。
// schema 两项照旧不抬（它俩紧贴实测，抬了等于把「不许悄悄长胖」作废）。
// 128,700 → 130,300（0.20.0 F54/F55 收口）：实测 129,019（+1,547）。涨的是 `memory_search`
// 一侧的说明文字与回执行——**schema 合计 25,112 B 没动**（≤ 25,200），也就是没多一个参数：
// 语义通道与日期锚都是「注入了才生效」的先验，不新增可调项，回执里只多出它们各自的 explain 字段。
// 按老规矩只给实测值留 ~1%（130,300）。哪天真要再加参数，先看 schema 那条线，别拿这条粗胖线当借口。
// 130,300 → 132,400（0.26.2）：实测 131,081（+781）。涨的全部在 nebula 的 `memory_admin`
// 一侧：体检拆出「跨工作区副本」——render 多一段抬头（说清这不是两条该合并的记忆、
// 归档哪边会空）与一个 mirror 分支（印两个工作区名 + 两行 id），`HY_NAME` 多一条。
// **schema 合计 25,156 B 没动**（≤ 25,200），也就是没多一个参数；`kind` 枚举仍是十类。
// 按老规矩只给实测值留 ~1%（132,400）。
// 132,400 → 134,600（0.26.8）：实测 133,230（+830）。涨的全部在 nebula 的 `memory_admin` 一侧：
// 体检多一类 `contain`——`HYGIENE_META` 多一条元信息、render 多一段「这一对是跨项目还是版本沿革」的
// 分档说明与两行 id、`NAME` 多一条中文名。**schema 合计 25,166 B**（≤ 25,200），多出来的就是
// `kind` 枚举里那个 `'contain'`，没多参数。按老规矩只给实测值留 ~1%（134,600）。
// [0.29.0 K1b] 134,600 → 136,700：`pack` 的 schema 与 render 一行「同一段对话的 N 轮并成一块」，
// 实测 134,600 → 135,915（+1,315）。粗胖线只拦「塞了长代码」，给实测值留 ~0.6%。
// [0.41.0 · CE 并集] 136,700 → 140,000：并集要读 `extra`、算 `max(cap, 4k) + extra`，
// `provider()` 与 `capRerankHits` 各多一段注释与两行逻辑，实测 135,915 → 138,355（+2,440）。
// 这次是**逻辑**不是长代码：新增的是「并集条目不许被用户配置的池裁掉」那条判据，
// 没有新增工具、没有新增参数。留 ~1.2% 余量，别把这条粗胖线当日常调参的借口。
// [0.44.0 · as_of] 141234 B：候选集换行、历史版本读取与回执说明都在这段闭包里；
// 抬到 142000 B，留 766 B 余量，超过就说明又塞进了不该塞的东西。
// [0.46.0 · 星图 private 闸] 实测 144918 B（+2249）：七个 execute 接 `exec`、取 hidden、
// 过滤入参与回执，path/stats/hygiene 的说明文字也在这份字面量里；过滤函数本体在
// privacy.js，不计入。抬到 145500 B，留 582 B（~0.4%）——这条线仍只抓「悄悄塞长代码」，
// 不抓一次带判据的接线。
// [F13 · 读时摘要] 实测 146,580 B（+1,662）：render 的后缀分支与摘要字段进了字面量，
// 抬到 147,500，留 920 B（~0.6%）；仍只拦「悄悄塞长代码」。
// [0.51.3 · 长文文档] docScope 补榜/整篇排序、写入后挂接文档、项目 docs 视图都在闭包里：
// 实测 146,580 → 154,910（+8,330）。这是一整条取数路径，不是文案；抬到 156,500，留 ~1%。
// [2026-12-13 P11] 156,500 → 158,500：private 权限修复把过滤逻辑写进了两个工具的
// execute 里——memory_read 短 id 歧义清单先按 hidden 过滤（+481 B）、memory_update 补
// writable 集合与拒绝出口（+781 B），合计 +1,262 B，实测 157,505。这是功能，不是描述
// 膨胀：schema 两段一个字节没动（28,665 ≤ 28,900）。按老规矩只给实测值留 ~0.6%。
// [2026-12-13 P50] 158,500 → 161,500：P40–P45 的写路径持久幂等账、可见性统一与
// 项目/列表侧门都落在工具闭包里，实测 160,660。schema 仍未动；只按实测留 ~0.5%。
// [local-patch 2026-12-13 P76] 实测 163,772 B（+2,272）。
// [local-patch 2026-12-13 P77] 实测 164,880 B，粗胖线留 ~0.6%：165,900。
// [local-patch 2026-12-14 P204] P167–P203 的形状守卫（「你给的是数组，不是没给」这类回执）
// 每条都是用户可见的说明文字，实测 175,208 B；粗胖线抬到 176,000（仍留 0.45%）。
// [local-patch 2026-12-15 0.70.0] P275–P279 等新增用户可见说明文字后实测 178,045 B；
// 粗胖线抬到 179,000（仍留 ~0.54%）。
// [local-patch 2026-12-19 0.77.0] v0.76.0 → 本次发布：P608 私密合并候选过滤、P611 真实正文变更标记、
// P613 引用别的版本号时不误拆版本等修复进入工具闭包；实测 179,000 → 179,979 B。schema 合计仍 30,060 B，
// 工具数、参数与预算都没涨。粗胖线按实测留约 0.5%，只拦此后悄悄塞进闭包的长文案或无关逻辑。
const LITERAL_CEIL = 180900


let failures = 0
function ok(cond, label, detail) {
  if (!cond) failures++
  console.log((cond ? 'PASS' : 'FAIL') + '  ' + label + (detail ? '  ' + detail : ''))
}

const srcA = readFileSync(vendorDir + '/meow-memory/lib/index.js', 'utf8')
const srcB = readFileSync(vendorDir + '/dsh-memory-nebula/lib/index.js', 'utf8')
const missingM = MEOW_TOOLS.filter((n) => !srcA.includes(`"${n}"`))
const missingN = NEBULA_TOOLS.filter((n) => !srcB.includes(`'${n}'`))
ok(missingM.length === 0, '清单：meow 的 8 个原工具一个不少', missingM.length ? '缺 ' + missingM.join(',') : '8/8')
ok(missingN.length === 0, '清单：星图的 9 个原工具一个不少', missingN.length ? '缺 ' + missingN.join(',') : '9/9')
ok(sum <= BUDGET_BYTES, '体积：17 个工具 schema 合计没有膨胀', sum + ' B ≤ ' + BUDGET_BYTES + ' B')
ok(literalSum <= LITERAL_CEIL, '体积：整字面量（含 render 闭包）没到粗胖线', literalSum + ' B ≤ ' + LITERAL_CEIL + ' B')
// 单项护栏：合计算的是两套引擎的总账；总账一轮就抬 2,000 B 太粗，涨了多少得指到具体工具。
for (const name of Object.keys(TOOL_BUDGET)) {
  const hit = allRows.find((r) => r.name === name)
  ok(hit !== undefined && hit.schema <= TOOL_BUDGET[name],
    '体积：单项 schema ' + name + ' 没有膨胀',
    hit ? hit.schema + ' B ≤ ' + TOOL_BUDGET[name] + ' B' : '没有这个工具')
}

console.log(failures === 0 ? 'ALL PASS' : 'FAILURES: ' + failures)
if (failures !== 0) process.exitCode = 1
