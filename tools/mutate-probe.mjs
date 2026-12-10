#!/usr/bin/env node
/**
 * 变异测试驱动器 —— 证明 `tools/probe-*.mjs` 的判据**真的会红**。
 *
 * 为什么需要它：探针全绿只说明「在当前代码下没报错」，不说明「改坏了它会报错」。
 * 本仓已经踩过两次：①只断言「四桶之和 == n」，删掉一个桶照样绿；②`slice` 三档只验和，
 * 全落 early 档也绿。两次都是靠手工改代码才发现，改完就丢了。
 * 这个脚本把「改坏 → 探针必须红」变成可重跑的检查，每次改完探针都跑一遍。
 *
 * 用法：
 *   node tools/mutate-probe.mjs                 # 跑全部变异，报告哪些被抓住
 *   node tools/mutate-probe.mjs --verbose       # 打印每个变异的失败断言
 *   node tools/mutate-probe.mjs --only=M1,M7    # 只跑指定变异
 *   node tools/mutate-probe.mjs --list          # 列出所有变异
 *
 * 退出码：全部被抓 = 0；有漏网 = 1。
 * 安全：每个变异都在**临时副本**上做，绝不动仓库里的真文件。
 */
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { root } from './_root.mjs'

const VERBOSE = process.argv.includes('--verbose')
const LIST = process.argv.includes('--list')
const onlyArg = process.argv.find((a) => a.startsWith('--only='))
const only = onlyArg ? new Set(onlyArg.slice('--only='.length).split(',').map((s) => s.trim())) : null

/** 目标文件与被它守护的探针。加新探针时在这里登记一行。 */
const TARGETS = [
  { file: 'tools/bench-locomo.mjs', probe: 'tools/probe-locomo-bench.mjs' },
  // 分档字段（§9 W1）横跨两条路：档号由引擎算、人话由工具回执翻译、标记由 render 打。
  // 三处都得被 `tools/probe-band.mjs` 钉住，所以引擎也登记进 TARGETS。
  { file: 'vendor/meow-memory/lib/index.js', probe: 'tools/probe-band.mjs' },
  // 同一个引擎，另一支守卫：三种「不知道」的判据在 `verdictOf` 里（§9 W1 后半段）。
  { file: 'vendor/meow-memory/lib/index.js', probe: 'tools/probe-verdict.mjs' },
  // 空手判据还决定「过滤后为空」与「真空库」的文案（0.51.8）。
  { file: 'vendor/meow-memory/lib/index.js', probe: 'tools/probe-expiry.mjs' },
  // 第三支守卫：注入层的两道闸 + 索引渲染（0.9.3 · W7 / D10）。
  { file: 'vendor/meow-memory/lib/index.js', probe: 'tools/probe-inject-index.mjs' },
  { file: 'vendor/meow-memory/lib/index.js', probe: 'tools/probe-dream-slim.mjs' },
  // 第四支守卫：死链二次 pass 的规矩是纯函数（links.js），接线在 defs/link.js（0.9.3 · W7 / F18）。
  { file: 'lib/macro/links.js', probe: 'tools/probe-debt-fix.mjs' },
  { file: 'lib/macro/defs/link.js', probe: 'tools/probe-debt-fix.mjs' },
  // 第五支守卫：写入端 salience 自检的文案与阈值都在 defs/remember.js，开关注册在 lib/index.js（0.9.3 · W7 / F19）。
  { file: 'lib/macro/defs/remember.js', probe: 'tools/probe-salience.mjs' },
  { file: 'lib/index.js', probe: 'tools/probe-salience.mjs' },
  // 第六支守卫：主题页 wiki-lite 的三条门槛与膨胀比在 topicpages.js，导航接线在 defs/search.js，
  // 开关三处注册在 lib/index.js（0.15.0 · W8 / F20）。
  { file: 'lib/macro/topicpages.js', probe: 'tools/probe-topic-pages.mjs' },
  // 高频问句预计算（0.51.12 · W6 / F15）：失效校验在 precomputed.js，接线在 defs/search.js。
  { file: 'lib/macro/precomputed.js', probe: 'tools/probe-precomputed.mjs' },
  { file: 'lib/macro/defs/search.js', probe: 'tools/probe-topic-pages.mjs' },
  // 第七支守卫：快照四门的 CLI 形态（0.16.0 · W2）。门的错法与函数的错法不一样——
  // 函数全绿、命令照样能认错快照、dry-run 照样写盘，所以单列一支、真起子进程跑。
  { file: 'bin/macro-memory.mjs', probe: 'tools/probe-snapshot-cli.mjs' },
  { file: 'lib/macro/snapshot.js', probe: 'tools/probe-snapshot-cli.mjs' },
  // 第八支守卫：档位露出的独立回滚面（0.17.0 · W3）。这一支要抓的是**减法开关切错了地方**——
  // 把判据一起关掉（S3）、或者关了还漏一个出口（S1f）。两种都只看代码看不出来：
  // 代码「看起来」都还正常跑，是回执的形状变了。
  { file: 'vendor/meow-memory/lib/index.js', probe: 'tools/probe-band-switch.mjs' },
  { file: 'vendor/meow-memory/lib/index.js', probe: 'tools/probe-empty-guard.mjs' },
  // 第九支守卫：mac 适配账（0.20.0 · PLAN-MAC）。这一支要抓的错法是「在 Windows 上看着全对」——
  // 平台分支推演错了、UDS 上限记成同一个数、回退码表少一个、卸载把库一起删，都只有判据能抓。
  { file: 'lib/macro/platform.js', probe: 'tools/probe-mac.mjs' },
  { file: 'lib/core/serve.js', probe: 'tools/probe-mac.mjs' },
  { file: 'lib/core/client.js', probe: 'tools/probe-mac.mjs' },
  { file: 'lib/core/trust.js', probe: 'tools/probe-mac.mjs' },
  { file: 'lib/core/engine.js', probe: 'tools/probe-mac.mjs' },
  { file: 'lib/core/daemon.js', probe: 'tools/probe-mac.mjs' },
  { file: 'tools/build-sea.mjs', probe: 'tools/probe-mac.mjs' },
  { file: 'tools/sea-entry.cjs', probe: 'tools/probe-mac.mjs' },
  // 第十支守卫：中文疑问框架（0.36.2）。这一支要抓的错法是「回执说剥了、实际没剥」——
  // 两张表各写各的，读数只差 0.1pp，只有把「说与做是否一致」写成判据才看得见。
  { file: 'vendor/meow-memory/lib/index.js', probe: 'tools/probe-question-strip.mjs' },
]

/**
 * 变异清单。每条：
 *   id    变异编号，报告里用
 *   file  改哪个文件
 *   why   这条变异模拟的真实缺陷（写清楚，否则半年后没人知道为什么造它）
 *   find  原文片段（必须唯一命中，否则 SKIP）
 *   repl  替换后的坏代码
 */
const MUTANTS = [
  {
    id: 'MAC1',
    file: 'lib/macro/platform.js',
    why: 'UDS 上限两个平台记成同一个数（mac 上超长路径不再被提前拦住）',
    find: "  return platform === 'darwin' ? 104 : 108",
    repl: "  return platform === 'darwin' ? 108 : 108",
  },
  {
    id: 'MAC2',
    file: 'lib/macro/platform.js',
    why: 'GUI PATH 丢了 Homebrew 目录（launchd 起的服务找不到 node，命令行却一切正常）',
    find: "    '/opt/homebrew/bin',\n    '/opt/homebrew/sbin',\n",
    repl: "    '/usr/local/bin',\n",
  },
  {
    id: 'MAC3',
    file: 'lib/core/serve.js',
    why: '不量 sun_path 字节直接 listen（mac 上超 104 字节必然失败，却报成「服务起不来」）',
    find: "Buffer.byteLength(candidateSock, 'utf8') >= udsMaxPathBytes()",
    repl: 'Buffer.byteLength(candidateSock, \'utf8\') >= 1e9',
  },
  {
    id: 'MAC4',
    file: 'lib/core/client.js',
    why: '回退码表少了 ENOENT（socket 被删后客户端死死卡在 UDS 上，TCP 明明通）',
    find: "new Set(['ENOENT', 'ECONNREFUSED', 'EACCES', 'ENOTSOCK', 'EPERM', 'EINVAL', 'ENAMETOOLONG'])",
    repl: "new Set(['ECONNREFUSED', 'EACCES', 'ENOTSOCK', 'EPERM', 'EINVAL', 'ENAMETOOLONG'])",
  },
  {
    id: 'MAC5',
    file: 'lib/core/trust.js',
    why: '信任键不归一 NFC（同一个工作区在 mac 上算出两个键、库分家）',
    find: "  return String(p).normalize('NFC').replace(/\\\\/g, '/')",
    repl: "  return String(p).replace(/\\\\/g, '/')",
  },
  {
    id: 'MAC6',
    file: 'lib/core/daemon.js',
    why: 'plist 不写 RunAtLoad（装了服务但登录后不会自己起，用户以为装好了）',
    find: "    '    <key>RunAtLoad</key>',\n    '    <true/>',\n",
    repl: '',
  },
  {
    id: 'MAC7',
    file: 'tools/build-sea.mjs',
    why: 'mac 注入不带 NODE_SEA 段名（Mach-O 段写错位置，产物一执行就崩）',
    find: "      ...(isMacTarget ? ['--macho-segment-name', 'NODE_SEA'] : []),\n",
    repl: '',
  },
  {
    id: 'MAC8',
    file: 'tools/sea-entry.cjs',
    why: '临时目录不按 uid 分家（多用户 mac 上第一个人解完，第二个人读不到也写不进）',
    find: "  const uid = typeof process.getuid === 'function' ? '-u' + process.getuid() : ''\n  const base = join(tmpdir(), 'macro-memory-sea-' + stamp + uid)",
    repl: "  const base = join(tmpdir(), 'macro-memory-sea-' + stamp)",
  },
  {
    id: 'M1',
    file: 'tools/bench-locomo.mjs',
    why: '把 #2-5 桶并进 #6-k（中段分桶被吞）',
    find: "else if (best > 0 && best < 5) agg.firstRank['2-5'] += 1",
    repl: "else if (best > 0 && best < 5) agg.firstRank['6-k'] += 1",
  },
  {
    id: 'M3',
    file: 'tools/bench-locomo.mjs',
    why: 'overflow 永不累加（溢出档读数恒 0，假报填得刚好）',
    find: '    if (hits.length > K) agg.overflow += (hits.length - K) / K',
    repl: '    if (false) agg.overflow += (hits.length - K) / K',
  },
  {
    id: 'M4',
    file: 'tools/bench-locomo.mjs',
    why: 'kCurve 不看名次只看是否命中（各档读数全相等，曲线失去意义）',
    find: '    for (const ck of CURVE_KS) if (best >= 0 && best < ck) agg.kCurve[ck] += 1',
    repl: '    for (const ck of CURVE_KS) if (best >= 0) agg.kCurve[ck] += 1',
  },
  {
    id: 'M5',
    file: 'tools/bench-locomo.mjs',
    why: 'slice 全落 early 档（时间切分失效但仍满足「三档和为 n」）',
    find: '      agg.slice[band].n += 1',
    repl: "      agg.slice['early'].n += 1",
  },
  {
    id: 'M6',
    file: 'tools/bench-locomo.mjs',
    why: 'hops 的 allHit 退化成 hit（多跳全命中率虚高）',
    find: '      if (allIn) agg.hops[hk].all += 1',
    repl: '      if (allIn || best >= 0) agg.hops[hk].all += 1',
  },
  {
    id: 'M7',
    file: 'tools/bench-locomo.mjs',
    why: '丢掉上界 best < K（本该 miss 的题被算进 #6-k）',
    find: "    else if (best >= 5 && best < K) agg.firstRank['6-k'] += 1",
    repl: "    else if (best >= 5) agg.firstRank['6-k'] += 1",
  },
  {
    id: 'M7b',
    file: 'tools/bench-locomo.mjs',
    why: '未命中题（best = -1）也被算进 #6-k',
    find: "    else if (best >= 5 && best < K) agg.firstRank['6-k'] += 1",
    repl: "    else if (best >= 5 || best < 0) agg.firstRank['6-k'] += 1",
  },
  {
    id: 'M59',
    file: 'tools/bench-locomo.mjs',
    why: 'recall 回到「命中一条就记 1/|gold|」——命中条数不进分子，多金标题的 recall 比 hitAny 还低，读不出含义（0.36.1 修掉的那个 bug）',
    find: '    const recVal = gold.length > 0 ? hitsInK / gold.length : 0',
    repl: '    const recVal = best >= 0 && gold.length > 0 ? 1 / gold.length : 0',
  },
  {
    id: 'M61',
    file: 'tools/bench-locomo.mjs',
    why: 'bench rerank 调用丢掉 extra（实验者显式给 --rerank-cfg-pool=40 时，尾部并集候选又被裁掉，union 读数变成假实验）',
    find: 'const got = await rerankProvider({ query: queryText, docs, hits: scoring, k: K, extra: unionIds.length })',
    repl: 'const got = await rerankProvider({ query: queryText, docs, hits: scoring, k: K })',
  },
  {
    id: 'M62',
    file: 'tools/bench-locomo.mjs',
    probe: 'tools/probe-locomo-bench.mjs',
    why: '稠密没就绪时 `--union=dense` 静默退化为纯 CE，运行照常出分，读的人会把这次基线当成并集读数',
    find: '  process.exit(3)',
    repl: '  process.exit(0)',
  },
  {
    id: 'M60',
    file: 'vendor/meow-memory/lib/index.js',
    // 引擎这一个文件登记了十几条探针，TARGETS 只会 find 到第一条；条目自己写 probe 才跑得对。
    probe: 'tools/probe-question-strip.mjs',
    why: '疑问框架回到两张表：matched 用宽表（回执报剥了什么）、QUESTION_FRAME 用窄表（真正执行剥离），于是「什么时间 / 多长时间 / 怎么样 / 要不要 / 可不可以 / 需不需要 / 哪一 / 什么叫 / 什么是」一律报而不剥（0.36.2 修掉的那个 bug）',
    find: `var QUESTION_FRAME = /什么时候|什么时间|多长时间|多久|怎么办|怎么样|怎么|为什么|为啥|要不要|是不是|能不能|会不会|有没有|可不可以|需不需要|该不该|哪些|哪个|哪一|多少|是否|如何|什么叫|什么是|是什么/g;
var QUESTION_FRAME_MIN = 4;
function stripQuestionFrame(text) {
  const raw = String(text ?? "");
  if (raw.length === 0) return { text: raw, stripped: [] };
  const matched = raw.match(QUESTION_FRAME) ?? [];`,
    repl: `var QUESTION_FRAME = /什么时候|多久|怎么办|怎么|为什么|为啥|是不是|能不能|会不会|有没有|该不该|哪些|哪个|多少|是否|如何|是什么/g;
var QUESTION_FRAME_MIN = 4;
function stripQuestionFrame(text) {
  const raw = String(text ?? "");
  if (raw.length === 0) return { text: raw, stripped: [] };
  const matched = raw.match(/什么时候|什么时间|多长时间|多久|怎么办|怎么样|怎么|为什么|为啥|要不要|是不是|能不能|会不会|有没有|可不可以|需不需要|该不该|哪些|哪个|哪一|多少|是否|如何|什么叫|什么是|是什么/g) ?? [];`,
  },
  {
    id: 'M8',
    file: 'tools/bench-locomo.mjs',
    why: '#1 桶吞掉所有命中（首命中率虚报为 hit@K）',
    find: '    if (best === 0) agg.firstRank[1] += 1',
    repl: '    if (best >= 0) agg.firstRank[1] += 1',
  },
  {
    id: 'M9',
    file: 'tools/bench-locomo.mjs',
    why: 'slice 恒定落 mid 档（三档都非空但分档是假的）',
    find: '      agg.slice[band].n += 1',
    repl: "      agg.slice['mid'].n += 1",
  },
  {
    id: 'M10',
    file: 'tools/bench-locomo.mjs',
    why: 'allIn 恒真（多跳全命中恒等于单跳命中）',
    find: '      if (allIn) agg.hops[hk].all += 1',
    repl: '      if (true) agg.hops[hk].all += 1',
  },
  {
    id: 'M11',
    file: 'tools/bench-locomo.mjs',
    why: '删掉 (诊断口径) 标记（V4：提示不拦等于没拦，读数照出、表格照抄）',
    find: "  const pre = DIAG ? '(诊断口径) ' : ''",
    repl: "  const pre = ''",
  },
  {
    id: 'M12',
    file: 'tools/bench-locomo.mjs',
    why: '诊断标记反向失效（k=depth 的正口径也被打上标记，读者分不清哪档是正口径）',
    find: "  const pre = DIAG ? '(诊断口径) ' : ''",
    repl: "  const pre = '(诊断口径) '",
  },
  // ── W1 分档字段（§9）──────────────────────────────────────────────────
  // 这几条改的是**引擎**（vendor/meow-memory/lib/index.js），探针是 tools/probe-band.mjs。
  // 它们模拟的缺陷都真实发生过或极可能发生：
  //   M13/M14/M15 是「档位没算出来 / 算歪了」，M16/M17 是「算出来却没送到人眼前」，
  //   M18 是「送到了却把内部字段一起漏出去」——最后这条是本轮真踩过的坑。
  {
    id: 'M13',
    file: 'vendor/meow-memory/lib/index.js',
    why: '档位恒「强」（bandLabelOf 把所有档号都翻成强：回执有字段、看着像做了，其实等于没做）',
    find: '  if (band <= 0) return "强";\n  if (band === 1) return "中";\n  return "弱";',
    repl: '  return "强";',
  },
  {
    id: 'M14',
    file: 'vendor/meow-memory/lib/index.js',
    why: '档号不去重拿（bandLabelOf 只认 `band` 人话，喂进去恒空 → 整批掉档）',
    find: '          const bandRaw = h._bandOut === void 0 ? h.band : h._bandOut;',
    repl: '          const bandRaw = h.band;',
  },
  {
    id: 'M15',
    file: 'vendor/meow-memory/lib/index.js',
    why: '档号的出口没算（bandize 末尾不写 `_bandOut`，`_band` 又被 trimByBand 删掉 → 一条都带不上档）',
    find: '    h._bandOut = h._band;',
    repl: '    h._bandOut = void 0;',
  },
  {
    id: 'M16',
    file: 'vendor/meow-memory/lib/index.js',
    why: 'render 把档号当人话喂（`bandLabelOf(h.band)`：入参是「强/中/弱」，typeof 不是 number → 恒空 → 文本层永不显示档位）',
    find: '          const bandTag = bandLabelOf(h._band) === "" ? "" : ` \\u00B7 ${bandLabelOf(h._band)}`;',
    repl: '          const bandTag = bandLabelOf(h.band) === "" ? "" : ` \\u00B7 ${bandLabelOf(h.band)}`;',
  },
  {
    id: 'M17',
    file: 'vendor/meow-memory/lib/index.js',
    why: '档位标签常量化（渲染恒打「强」，文本与 hits 串位）',
    find: '          const bandTag = bandLabelOf(h._band) === "" ? "" : ` \\u00B7 ${bandLabelOf(h._band)}`;',
    repl: '          const bandTag = " \\u00B7 强";',
  },
  {
    id: 'M18',
    file: 'vendor/meow-memory/lib/index.js',
    why: '档号以可枚举属性进回执（`_band` 漏进 JSON，污染所有序列化断言与用户看到的回执）',
    find: '              Object.defineProperty(rec, "_band", { value: bandRaw, enumerable: false, configurable: true, writable: true });',
    repl: '              Object.defineProperty(rec, "_band", { value: bandRaw, enumerable: true, configurable: true, writable: true });',
  },
  {
    id: 'M19',
    file: 'vendor/meow-memory/lib/index.js',
    // 这条原先写的是「缺失档号也返回强」，实测**抓不住**——零命中时 hits 是空数组，
    // 翻译函数一次都不会被调用，那条分支在语义上就没有可观察差异。判据抓不到的变异
    // 不该留在表里冒充覆盖（会让人误以为这条防线存在），换成一条真能翻车的：
    why: '档位阈值错位（`<=0` 写成 `<=1`：档 1 被算成「强」，中档整批消失，回执只剩强与弱两档）',
    find: '  if (band <= 0) return "强";\n  if (band === 1) return "中";',
    repl: '  if (band <= 1) return "强";\n  if (band === 1) return "中";',
  },
  // ── 三种「不知道」（0.9.2 · W1 后半段）───────────────────────────────
  // 这一组变异专挑判据最容易写歪的地方：库空与「词没出现过」对调、把「没算档」当成「很弱」、
  // 把「候选被折掉」读成「没出现过」。每一条都必须让 probe-verdict 红，否则那半句文案就是装饰。
  {
    id: 'M20',
    file: 'vendor/meow-memory/lib/index.js',
    probe: 'tools/probe-verdict.mjs',
    why: '库空与「词在库里没出现过」对调（空库教人换词、有库却教人先写一条——两边都说错话）',
    find: '  if (docCount === 0) kind = "emptyLib";\n  else if (found === 0 && dfSeen === 0) kind = "noSuchWord";',
    repl: '  if (docCount === 0) kind = "noSuchWord";\n  else if (found === 0 && dfSeen === 0) kind = "emptyLib";',
  },
  {
    id: 'M21',
    file: 'vendor/meow-memory/lib/index.js',
    probe: 'tools/probe-verdict.mjs',
    why: '把「命中条目没算档」当成「很弱」（没档 = 判不了强弱，判成 notRanked 等于凭空贬低一次正常命中）',
    find: '  else if (bandCounts.none > 0) kind = "ok";',
    repl: '  else if (bandCounts.none > 0) kind = "notRanked";',
  },
  {
    id: 'M22',
    file: 'vendor/meow-memory/lib/index.js',
    probe: 'tools/probe-verdict.mjs',
    why: '候选被上游折掉时不记账（found 不算 dropped，「找到过但全被折掉」被说成「一条都没找到」）',
    find: '  const found = list.length + (dropped > 0 ? dropped : 0);',
    repl: '  const found = list.length;',
  },
  {
    id: 'M23',
    file: 'vendor/meow-memory/lib/index.js',
    probe: 'tools/probe-verdict.mjs',
    why: '同一句空手文案被两种原因共用（判据还在，但用户读到的是同一句话——三种「不知道」等于退化回一种）',
    find: '  else if (bandCounts.weak > 0) kind = "notRanked";',
    repl: '  else if (bandCounts.weak > 0) kind = "noSuchWord";',
  },
  // ── 注入层索引化（0.9.3 · W7 / D10）──────────────────────────────────
  // 这一组挑的是「说了上限、但还是会少说」的几个典型走样：超线仍旧丢条、不管更短没更短
  // 都换成索引版、一行一改回三行一组、压句时把硬信息丢掉、两道闸写成「都要超才动」。
  {
    id: 'M24',
    file: 'vendor/meow-memory/lib/index.js',
    probe: 'tools/probe-inject-index.mjs',
    why: '索引化时仍按老的「装不下就丢」结账（dropped 留着断点值）——条数守恒当场破功',
    find: 'index: true, indexLines: totalLines,',
    repl: 'index: true, indexLines: totalLines, dropped: dropped + 1,',
  },
  {
    id: 'M25',
    file: 'vendor/meow-memory/lib/index.js',
    probe: 'tools/probe-inject-index.mjs',
    why: '不量就换：索引版比原文还长也照样接管（「必要时才压」退化成「总是压」）',
    find: '    if (totalLines < nowLines || totalBytes < nowBytes) {',
    repl: '    if (true) {',
  },
  {
    id: 'M26',
    file: 'vendor/meow-memory/lib/index.js',
    probe: 'tools/probe-inject-index.mjs',
    why: '索引渲染退回三行一组（头行+正文+空行）——200 条又变成 600 行，闸门形同虚设',
    find: "    blocks.push(line === '' ? head : `${head} ${line}`)",
    repl: "    blocks.push(head, line, '')",
  },
  {
    id: 'M27',
    file: 'vendor/meow-memory/lib/index.js',
    probe: 'tools/probe-inject-index.mjs',
    why: '压句只留首句（硬信息句的 pick 被拿掉）——压完答不了，阈值/路径/版本号全丢',
    find: '  const hardIdx = sents.findIndex((x) => INJECT_HARD_RE.test(x))',
    repl: '  const hardIdx = -1',
  },
  {
    id: 'M28',
    file: 'vendor/meow-memory/lib/index.js',
    probe: 'tools/probe-inject-index.mjs',
    // 变异体必须让「两道闸各管各的病」这条判据变红：只超行数时不许换成索引版。
    // 第一版写 `|| → &&` 是不红的——因为直接把 byteCap 设成 1e9 时「&&」照样成立
    // （两边都 > 0），真正能破的是「关掉另一道闸」（=0），那才等价于「只留一道」。
    why: '只剩一道闸时必须按它办：把「任一道超就动」写成「两道都超才动」，关掉一道就等于没闸',
    find: '  if (lineCap > 0 || byteCap > 0) {',
    repl: '  if ((lineCap > 0 ? 1 : 0) + (byteCap > 0 ? 1 : 0) > 1) {',
  },
  {
    id: 'M29',
    file: 'vendor/meow-memory/lib/index.js',
    probe: 'tools/probe-dream-slim.mjs',
    why: '字数尺子不再只数 active：归档条目的字也算进库大小，「压缩」永远看不出来',
    find: "WHERE status = 'active'`).get()\n      chars += Number(r?.c) || 0",
    repl: '`).get()\n      chars += Number(r?.c) || 0',
  },
  {
    id: 'M30',
    file: 'vendor/meow-memory/lib/index.js',
    probe: 'tools/probe-dream-slim.mjs',
    why: '两个观测点不在同一刻取：开工字数晚于条数，差额就没有解释力',
    find: '  digest.storeChars = dreamStoreChars(db);\n',
    repl: '  digest.storeCharsLater = dreamStoreChars;\n',
  },
  {
    id: 'M31',
    file: 'vendor/meow-memory/lib/index.js',
    probe: 'tools/probe-dream-slim.mjs',
    why: '回执不分符号、只说一句「变了」：净增被藏进语气里，就不会有人去看',
    find: 'lbl4(digest.charsDelta > 0 ? "dream.plan.grew" : "dream.plan.shrunk", {',
    repl: 'lbl4("dream.plan.shrunk", {',
  },
  {
    id: 'M32',
    file: 'vendor/meow-memory/lib/index.js',
    probe: 'tools/probe-dream-slim.mjs',
    why: '日志只印条数不印字数：条数不动时字数翻倍这件事从此无从发现',
    find: '${storeNote}${charsNote}`;',
    repl: '${storeNote}`;',
  },
  // ── 0.9.3 · W7 / F18：死链二次 pass ────────────────────────────────────────
  {
    id: 'M33',
    file: 'lib/macro/links.js',
    probe: 'tools/probe-debt-fix.mjs',
    // 这是这一段里代价最大的错：bridge 抖一下（读没读成）就把用户写过的连线判成死链摘掉。
    why: '「查不出来」被当成「查着了、没有」：unknown 通道不再挡住摘除',
    find: "    if (typeof exists.unknown === 'function' && exists.unknown(e.b) === true) {",
    repl: '    if (false) {',
  },
  {
    id: 'M34',
    file: 'lib/macro/links.js',
    probe: 'tools/probe-debt-fix.mjs',
    why: '改指时把用户当初写的 note 顶掉（替用户改了他写过的话）',
    find: '    const note = from.note && from.note !== \'\' ? `${from.note}（${mark}）` : mark',
    repl: '    const note = mark',
  },
  {
    id: 'M35',
    file: 'lib/macro/links.js',
    probe: 'tools/probe-debt-fix.mjs',
    why: '两个接手者也照改指（改指谁都是猜，等于编出一条用户没写过的关系）',
    find: '    if (heirs.length !== 1 || seen.has(`${e.a}\\u0000${heirs[0]}`)) {',
    repl: '    if (heirs.length === 0 || seen.has(`${e.a}\\u0000${heirs[0]}`)) {',
  },
  {
    id: 'M36',
    file: 'lib/macro/defs/link.js',
    probe: 'tools/probe-debt-fix.mjs',
    // 少了这个分支，fixDebt 会被当成缺参：走 runLink 的缺 a/b 早退，一个死链都扫不到，
    // 面板还会说「没给 action 的两端」——用户看到的是「我明明点了扫一遍」。
    why: 'fixDebt 掉进缺参分支（扫一遍死链变成「缺 a/b」的一句抱怨）',
    find: "      if (act0.name === 'fixDebt') return runFixDebt(flow, exec)",
    repl: '      if (false) return runFixDebt(flow, exec)',
  },
  {
    id: 'M37',
    file: 'lib/macro/links.js',
    probe: 'tools/probe-debt-fix.mjs',
    why: '活着的目标也被判成死链（还能补的连线被提前摘掉）',
    find: '    if (exists(e.b)) { wait.push(e); continue }',
    repl: '    if (false) { wait.push(e); continue }',
  },
  // ── 0.9.3 · W7 / F19：写入端 salience 自检 ──────────────────────────────────
  {
    id: 'M38',
    file: 'lib/macro/defs/remember.js',
    probe: 'tools/probe-salience.mjs',
    // 门槛从 >= 变成 >：200 字整好卡在线上，「刚要长到值得一问」的那一档永远不出声。
    // 这是最容易写错也最难被发现的偏差——差一个码点，读数看起来完全正常。
    why: '门槛差一个码点：200 字整条不出声（>= 写成 >）',
    find: '  if (len < floor) return \'\'',
    repl: '  if (len <= floor) return \'\'',
  },
  {
    id: 'M39',
    file: 'lib/macro/defs/remember.js',
    probe: 'tools/probe-salience.mjs',
    // 不挂 newId：上游没回执的那条路（「这不是已经记住了」）也会跟着催人下判断。
    // 第一版写成 if (newId) → if (true)：不红。因为 said 为空时早就 return 了，那一段根本走不到——
    // 要模拟的是「空回执那条路也把提示贴出去」，也就是把提前 return 拆掉，让 out 带着提示往下走。
    why: '空回执不再提前收口：没写进库的那条路也会贴一句「结论还是过程」',
    find: '        return `写入这次没有任何回执（既没说写进了哪一层，也没说为什么没写）——这不是「已经记住了」：先 memory_search 查一眼这条内容在不在库里，再决定要不要重试。${skip}`',
    repl: '        out0 = `写入这次没有任何回执（既没说写进了哪一层，也没说为什么没写）——这不是「已经记住了」：先 memory_search 查一眼这条内容在不在库里，再决定要不要重试。${skip}`',
  },
  {
    id: 'M40',
    file: 'lib/macro/defs/remember.js',
    probe: 'tools/probe-salience.mjs',
    why: '开关写错值当 on（拼错一个字就变成每条都多一段话，与 consolidate/autoSupersede 的纪律相反）',
    find: "  return mode === 'on' || mode === 'off' ? mode : 'off'",
    repl: "  return mode === 'off' ? 'off' : 'on'",
  },
  {
    id: 'M41',
    file: 'lib/index.js',
    // 这条变异动的是 MACRO_KEYS 的末尾项；守它的必须是那支会去解析这个数组的探针
    // （probe-salience 只判 salienceHint 那一个键，看不到 topicPages 掉没掉）。
    probe: 'tools/probe-topic-pages.mjs',
    // 白名单漏一个键：schema 与默认值都对，但 resolveConfig 根本不把用户值搬进 macro 段——
    // 设置页写了不生效，而且不报错。这种「配了没用」比配错更难查。
    why: 'MACRO_KEYS 漏了末尾那个键：设置页写了不生效，且不报错',
    find: "  'topicPages',\n]",
    repl: ']',
  },
  {
    id: 'M42',
    file: 'lib/macro/defs/remember.js',
    probe: 'tools/probe-salience.mjs',
    // 提示挪到最前面：读起来像我写完先判了它一句，再报「已写入」。
    why: '提示插在回执最前面（先判决、再报写入顺序反了）',
    find: "      const out = [said]",
    repl: "      const out = [salienceHintOf({ content: typeof args.content === 'string' ? args.content : '', mode: salienceMode(config) }), said]",
  },
  {
    id: 'M43',
    file: 'lib/macro/topicpages.js',
    probe: 'tools/probe-topic-pages.mjs',
    // 分组也按 12 切：30 条同主题被拆成 12 + 12 + 6 三页——一个主题拆成三张互不认识的页，
    // 读者得自己拼回一个主题。这是本轮真踩过的坑（第一版就是这么写的）。
    why: '分组时也按印数上限截断：一个主题被拆成好几张互不认识的页',
    find: '          if (taken.has(cand.row.id)) continue',
    repl: '          if (taken.has(cand.row.id) || group.length >= TOPIC_PAGE_MEMBER_MAX) continue',
  },
  {
    id: 'M44',
    file: 'lib/macro/topicpages.js',
    probe: 'tools/probe-topic-pages.mjs',
    // 膨胀比的分母只算印出来的那些：截得越狠比值越好看，等于自己改判据。
    why: '膨胀比的分母只算印出来的成员（截得越狠比值越漂亮，判据自己骗自己）',
    find: '  for (const m of page.all ?? page.members) {',
    repl: '  for (const m of page.members) {',
  },
  {
    id: 'M45',
    file: 'lib/macro/topicpages.js',
    probe: 'tools/probe-topic-pages.mjs',
    // 页正文里抄原文：膨胀比立刻崩（这正是 Anthropic 那个 1.77 倍的形状）。
    why: '页里抄原文而不只留一句话：膨胀比越过 1.0（Anthropic 的 1.77 倍就是这么来的）',
    find: '      head: headOf(r.row.content),',
    repl: '      head: String(r.row.content ?? \'\'),',
  },
  {
    id: 'M46',
    file: 'lib/macro/topicpages.js',
    probe: 'tools/probe-topic-pages.mjs',
    // 短前缀不认：回执里印的是短 id，识别率归零 → 导航段永远不出现（功能静默失效）。
    why: '只认全 id 不认短前缀：导航段永远命中 0 条，功能静默失效',
    find: '    return ids.some((one) => one === full || (one.length >= 8 && full.startsWith(one)) || (full.length >= 8 && one.startsWith(full)))',
    repl: '    return ids.some((one) => one === full)',
  },
  {
    id: 'M47',
    file: 'lib/macro/defs/search.js',
    probe: 'tools/probe-topic-pages.mjs',
    // 导航排在条目之后：计划写的是「先页后条」，读者先读四十行条目才发现「其实这是一页」。
    why: '导航段拼在条目之后（先条后页，与计划相反）',
    // 0.15.0 重构后导航接在 runSearch 那一层，锚点跟着挪（薄壳那三行已被判据钉死，改不动）。
    find: "return nav === '' ? text : `${nav}\\n\\n${text}`",
    repl: "return nav === '' ? text : `${text}\\n\\n${nav}`",
  },
  {
    id: 'M48',
    file: 'lib/macro/defs/search.js',
    probe: 'tools/probe-topic-pages.mjs',
    // 开关判断挪到读库之后：关着也照读全库——默认关就白关了，老库每次检索多读一遍。
    why: '开关判断挪到取库之后：默认关也照读全库（关的意义没了）',
    find: "  if (topicPagesMode(config) !== 'on') return ''\n  const ids = Array.isArray(flags?.hitIds) ? flags.hitIds : []",
    repl: "  const ids = Array.isArray(flags?.hitIds) ? flags.hitIds : []\n  if (topicPagesMode(config) !== 'on') return ''",
  },
  {
    id: 'M49',
    file: 'lib/macro/snapshot.js',
    probe: 'tools/probe-snapshot-cli.mjs',
    // 认快照退化成「拿 mtime 当身份」：复制一份、备份工具碰一下，mtime 就变了，
    // 同一个人抄同一个 stamp 忽而认得出忽而认不出。时间戳只能从文件名里来。
    why: '认快照改用 mtime 当身份（拷一份、备份工具碰一下，同一个 stamp 就认不出了）',
    find: "  const hits = list.filter((item) => item.name.replace(/\\D+/g, '').slice(0, 14) === key)",
    repl: "  const hits = list.filter((item) => item.file === raw || item.name === raw)",
  },
  {
    id: 'M50',
    file: 'bin/macro-memory.mjs',
    probe: 'tools/probe-snapshot-cli.mjs',
    // 裸 --apply 当成「确认」：少抄那 14 位数字，手滑一下就把活库盖上，
    // 而 Windows 上这一下同时会丢掉 -wal 里没 checkpoint 的那几条。
    why: '把裸 --apply 当成确认（少抄一串数字，手滑一下直接覆盖活库）',
    find: '    if (args.apply === true && !json) {\n      out([\n        \'不接受裸 --apply。\',',
    repl: '    if (false) {\n      out([\n        \'不接受裸 --apply。\',',
  },
  {
    id: 'M51',
    file: 'bin/macro-memory.mjs',
    probe: 'tools/probe-snapshot-cli.mjs',
    // dry-run 里顺手 VACUUM INTO 一份：看着是「不写」，其实每看一次盘上多一份，
    // 真有 7 份上限的话，看几次就把该留的那份轮转掉了。
    why: 'dry-run 顺手存一份快照（每看一次多一份，把该留的轮转掉）',
    find: '    const plan = S.restorePlan({ workspace: cwd, dir, stamp: want })',
    repl: '    S.takeSnapshot({ workspace: cwd, dir, force: true })\n    const plan = S.restorePlan({ workspace: cwd, dir, stamp: want })',
  },
  {
    id: 'M52',
    file: 'bin/macro-memory.mjs',
    probe: 'tools/probe-snapshot-cli.mjs',
    // 不给 stamp 时默认退最新那份：CLI 里「默认选一个」是最危险的默认值，
    // 用户只是想看看，结果退回三天前。
    why: '空 stamp 报完清单却 exit 0（看起来「知道了」，脚本里接着往下跑就没人拦）',
    find: "      if (plan.want === '') {",
    repl: "      if (plan.want === '') {\n        out(`要指定退哪一份。现有：\\n${plan.list.map((x) => `  ${x.name}`).join('\\n')}\\n\\n例：macro-memory snapshot restore ${plan.list[0]?.name ?? '<stamp>'}`)\n        return bye(0)\n      }\n      if (plan.want === '') {",
  },
  {
    id: 'M53',
    file: 'vendor/meow-memory/lib/index.js',
    probe: 'tools/probe-band-switch.mjs',
    // 这正是 0.17.0 第一版真踩过的错：把 `_bandOut` 也塞进 `if (expose)`。
    // 后果不是「档位不显示」这么轻——`trimByBand` 在上游已删掉 `_band`，
    // `_bandOut` 是 `verdictOf` 唯一的判据载体，关掉它等于关掉空手判定，
    // 第三种「不知道」（有命中但全在弱档）会静默退化成 ok。S3c/S3e 就是为它写的。
    why: '开关切在「算出」一侧：关掉档位顺带把判据载体 _bandOut 也关了（空手判定失去地基）',
    find: '    h._bandOut = h._band;',
    repl: '    if (!(opts.expose === false)) h._bandOut = h._band;',
  },
  {
    id: 'M54',
    file: 'vendor/meow-memory/lib/index.js',
    probe: 'tools/probe-band-switch.mjs',
    // 反向漏：对外回执的 `band` 字段拦住了，但 render 头行读的那条**非枚举 `_band`** 忘了拦。
    // 用户看到的就是「JSON 里没有档位、正文里还有 · 强」——一份回执两种说法。
    why: '关了 JSON 里的 band 却漏了 render 头行（回执里没有、正文里还有「· 强」）',
    find: '          if (expose !== false && bandLabelOf(bandRaw) !== "") {',
    repl: '          if (bandLabelOf(bandRaw) !== "") {',
  },
  {
    id: 'M55',
    file: 'vendor/meow-memory/lib/index.js',
    probe: 'tools/probe-empty-guard.mjs',
    // 这正是本轮真踩过的错：第一版判据是「首条是强档就不判空」，把它当成保护，
    // 实际是数据证明无效——负题 9 条噪音首条就是强档（彩虹 3.59、北极熊 3.52），
    // 加了这个条件等于给最强的噪音开后门。E4/E5 会当场红。
    why: '把「非强档才判空」当保护加回去（强档噪音全部走后门，负题切率掉到 0/19）',
    find: '        Number(guardTop.score) < EMPTY_GUARD_FLOOR && guardBare;',
    repl: '        Number(guardTop.score) < EMPTY_GUARD_FLOOR && !(typeof guardBand === "number" && guardBand <= 0);',
  },
  {
    id: 'M56',
    file: 'vendor/meow-memory/lib/index.js',
    probe: 'tools/probe-empty-guard.mjs',
    // 线画到 2.0 是第一版拍的数：只拦 2/19 噪音，等于这道闸形同虚设。
    why: '空手线退回 2.0（拍脑袋的初值，只拦 2/19 噪音，闸名存实亡）',
    find: '      const EMPTY_GUARD_FLOOR = 5.5;',
    repl: '      const EMPTY_GUARD_FLOOR = 2.0;',
  },
  {
    id: 'M57',
    file: 'vendor/meow-memory/lib/index.js',
    probe: 'tools/probe-empty-guard.mjs',
    // 最危险的一种：判空顺手把 `_verdict` 也改成「空手」。
    // 后果是记账层面撒谎——`bandCounts` 明明有候选，却报成 notRanked。
    why: '判空顺手改写 _verdict（回执说空手，账面却记着有候选——两套账）',
    find: '      if (guardFires) reordered.length = 0;',
    repl: '      if (guardFires) { reordered.length = 0; if (verdict) verdict.kind = "notRanked"; }',
  },
  {
    id: 'M58',
    file: 'vendor/meow-memory/lib/index.js',
    probe: 'tools/probe-empty-guard.mjs',
    // 开关写宽一格：`!== false` 会让 undefined / 脏值全部当开，默认就成了开。
    why: '开关判据写宽（`emptyGuard !== false`）：不传也开，默认值与计划 §1.4 相反',
    find: '      const emptyGuardOn = view?.()?.emptyGuard === true;',
    repl: '      const emptyGuardOn = view?.()?.emptyGuard !== false;',
  },
  {
    id: 'M63',
    file: 'vendor/meow-memory/lib/index.js',
    probe: 'tools/probe-expiry.mjs',
    // 过滤后 0 条时，库里明明有东西，却退回「工作区还没有记忆」。
    why: '过滤后空手退回空库文案（project 写错被说成工作区没有记忆）',
    find: '        ? (verdict.libraryCount > 0',
    repl: '        ? (false',
  },
  {
    id: 'M64',
    file: 'lib/macro/defs/search.js',
    probe: 'tools/probe-expiry.mjs',
    // 过滤后 0 条只解释「这是硬过滤」，不告诉用户库里真正叫什么——用户还是只能自己猜。
    why: '项目零命中不再列真实项目名（候选提示被静默删掉）',
    find: "  return projectSearchMissText(project, projectIndex({ workspace, dir, hidden }), 5, {\n    anchor: projectAnchor({ workspace, dir }),\n  })",
    repl: "  return ''",
  },
  {
    id: 'M65',
    file: 'lib/macro/precomputed.js',
    probe: 'tools/probe-precomputed.mjs',
    // 命中条目改过仍返回旧缓存：读者拿到的是改动前的命中序列与正文，且完全看不出来。
    why: '预计算不校验条目 updated_at：条目更新后仍命中旧缓存',
    find: '      if (Number(row.updated_at ?? 0) !== Number(hit.updated_at ?? 0)) return false',
    repl: '      if (false) return false',
  },
]

if (LIST) {
  for (const m of MUTANTS) console.log(`${m.id.padEnd(4)} ${m.file}  ${m.why}`)
  process.exit(0)
}

const picked = only ? MUTANTS.filter((m) => only.has(m.id)) : MUTANTS
if (picked.length === 0) {
  console.log('没有匹配的变异编号。用 --list 看清单。')
  process.exit(1)
}

const dir = mkdtempSync(join(tmpdir(), 'mutate-probe-'))
const results = []
let missed = 0

/** 按 file 查出该用它哪个探针（变异条目自己不带 probe，由 TARGETS 统一登记）。 */
const probeOf = (m) => {
  // 同一个文件可能被多支探针守护（引擎既被 probe-band 钉档位、又被 probe-verdict 钉三种「不知道」）：
  // 变异条目自己写了 probe 就以它为准，没写才回落到 TARGETS——TARGETS 里一个文件只能登记一行。
  if (m.probe) {
    if (!TARGETS.some((x) => x.probe === m.probe)) throw new Error(`变异的 probe 没在 TARGETS 里登记：${m.probe}`)
    return m.probe
  }
  const t = TARGETS.find((x) => x.file === m.file)
  if (!t) throw new Error(`变异指向了未登记的文件：${m.file}。先在 TARGETS 里登记它的探针。`)
  return t.probe
}

for (const m of picked) {
  const srcPath = join(root, m.file)
  const probePath = join(root, probeOf(m))
  const original = readFileSync(srcPath, 'utf8')
  if (original.indexOf(m.find) < 0) {
    results.push({ id: m.id, verdict: 'SKIP', detail: '锚点没命中（原文片段不存在）', why: m.why })
    continue
  }
  const mutated = original.split(m.find).join(m.repl)
  if (mutated === original) {
    results.push({ id: m.id, verdict: 'SKIP', detail: '替换没有产生任何变化', why: m.why })
    continue
  }
  // 改完立刻写回去：探针必须从磁盘读，不能只改内存
  try {
    writeFileSync(srcPath, mutated, 'utf8')
    const r = spawnSync(process.execPath, [probePath], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    const red = r.status !== 0
    if (red) {
      const fails = (r.stdout || '')
        .split('\n')
        .filter((l) => /^\s*FAIL/.test(l))
        .map((l) => l.replace(/^\s*FAIL\s+/, '').split('—')[0].trim())
      results.push({ id: m.id, verdict: 'RED-OK', detail: fails.join(' / '), why: m.why })
    } else {
      missed += 1
      results.push({ id: m.id, verdict: 'GREEN-MISSED', detail: '探针没红 —— 这条判据是假的', why: m.why })
    }
  } finally {
    // 无论成败都还原，绝不留坏代码
    writeFileSync(srcPath, original, 'utf8')
    // 还原后再读一次确认字节一致 —— 写失败、编码差异、被别的进程改写都在这里暴露。
    // 不做这一步的话，「变异没还原」会静默污染仓库，下一轮全绿就成了假象
    // （本轮就发生过：一次还原因编码不一致没落盘，却被 surface 成「已修复」）。
    const back = readFileSync(srcPath, 'utf8')
    if (back !== original) {
      console.error(`\n致命：${m.file} 在 ${m.id} 之后没有还原成功！立即人工检查。`)
      process.exit(2)
    }
  }
}

rmSync(dir, { recursive: true, force: true })

console.log('\n===== 变异测试：探针能不能红 =====')
for (const r of results) {
  console.log(`${r.id.padEnd(4)} ${r.verdict.padEnd(13)} ${r.why}`)
  if (r.detail && (VERBOSE || r.verdict !== 'RED-OK')) console.log(`     被抓住于：${r.detail}`)
}
const caught = results.filter((r) => r.verdict === 'RED-OK').length
const skipped = results.filter((r) => r.verdict === 'SKIP').length
console.log(`\n合计 ${results.length} 个变异：抓住 ${caught}，漏网 ${missed}，跳过 ${skipped}`)
if (missed > 0) {
  console.log('漏网 = 探针对应分支没被覆盖到，不是「代码没问题」，而是「判据是假的」。')
  process.exit(1)
}
process.exit(0)
