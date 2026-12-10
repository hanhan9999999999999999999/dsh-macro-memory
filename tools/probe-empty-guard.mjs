#!/usr/bin/env node
// probe-empty-guard —— `emptyGuard` 空手判定的独立回滚面（0.17.0 · W3）
//
// 背景：`verdictOf` 只会说「有档且弱」，但实测里最脏的是**噪音命中**——
// 与库无关的问句靠「沾了一两个常见词」挤进回执，档位还可能是「强」。
// `emptyGuard` 是叠在它上面的一道绝对分线硬闸：首条**没有档位**且首分低于线，
// 就当这一问空手，直接把 hits 清空（分数一条不改，`_verdict` 早已算好、不受影响）。
//
// 本探针钉住四件：
//   ① 关（默认）时它与不存在完全等价——不传、显式 false、脏值落回，三者逐字同形；
//   ② 开时只切「无档 + 低分」这一子集：低分但有档的正题一律不切（这是判据 C 的核心）；
//   ③ 开时切干净的四类噪音真的切干净，文案说清「低于空手线」并给换词建议；
//   ④ 切只动回执，不动 `_verdict`——三种「不知道」的判据在开/关两档下逐字相同。
//
// 语料 40 条 + 正题 40 道 + 负题 152 道，取自 `docs/INTERNAL.md` §9.302 的实测集。
// 阈值 5.5 与判据 C 是**数据选出来的**，不是拍的：线 5.0 能拦 19/19 负题，但要误切 4 道真答案。
//
// 实测读数（本探针 E5 钉住）：正题 38 有命中 → 切 1（1.48「多久换一次气」）；
// 负题 19 有命中 → 切 9。漏过的 10 道里 9 道首条带**强档**（相机光圈 1.45 / 汇率 1.45 /
// 雪花 1.56 / 火星 2.08 / 身份证 2.45 / 衣服缩水 2.51 / 海浪 2.60 / 极光 2.77 /
// 北极熊 3.52 / 彩虹 3.59），「强档≠真相关」是本轮最重要的发现，判据 C 明码标价把它们放过。
import { mkdtempSync, mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// 根只从 _root.mjs 取（仓规：verify.mjs 的「根」那条钉着这一条）。
// 以前这里自己算过 `dirname(fileURLToPath(import.meta.url))` + `..`，
// 和别处十几种写法一起被记账——换个目录跑就会从别处找根。
import { root as ROOT } from './_root.mjs'

const ENGINE = join(ROOT, 'vendor', 'meow-memory', 'lib', 'index.js')

let pass = 0
let fail = 0
const bad = []
// 逐条打 `PASS`/`FAIL`（0.35.0）：`check-all.mjs` 的 countPass 只数行首 `PASS|WARN`，
// 以前这里只在结尾打一行「N 通过 / M 失败」，于是 100 条断言在账本里一直是 0 条。
const ok = (cond, msg, extra) => {
  if (cond) { pass++; console.log('PASS ' + msg); return }
  fail++
  bad.push(msg + (extra ? '  → ' + extra : ''))
  console.log('FAIL ' + msg + (extra ? '  → ' + extra : ''))
}
const eq = (a, b, msg) => ok(a === b, msg, `实际 ${JSON.stringify(a)} / 期望 ${JSON.stringify(b)}`)

// 本探针只量纯词法空手判定：环境里是否有稠密模型不该改变判据。
process.env.MEOW_DENSE = '0'
const Meow = await import('../vendor/meow-memory/lib/index.js')

const home = mkdtempSync(join(tmpdir(), 'probe-empty-guard-'))
const ws = join(home, 'ws')
mkdirSync(ws, { recursive: true })

// ── 语料：40 条，每条的 keywords 只填自己正文里出现过的词（probe-band D0 的教训）
const CORPUS = [
  ['翡翠的折光率约 1.66，点测法常见 1.65 到 1.67，比软玉的 1.61 高。', ['翡翠', '折光率'], '宝石'],
  ['折光仪用蒸馏水在 20 度校准到 1.3330，每次测前擦净棱镜。', ['折光仪', '校准'], '宝石'],
  ['软玉的密度在 2.95 左右，翡翠 3.33，掂重能分辨但不如折光率稳。', ['软玉', '密度'], '宝石'],
  ['蓝宝石二色性明显，转动样品时颜色会在蓝紫之间切换。', ['蓝宝石', '二色性'], '宝石'],
  ['红宝石的荧光在长波紫外下最强，合成品往往更亮。', ['红宝石', '荧光'], '宝石'],
  ['晶体包裹体是区分天然与合成的重要证据之一。', ['包裹体', '合成'], '宝石'],
  ['潮汐表按小时给出高低潮，看当日潮高与潮时两列，赶海留出退潮窗口。', ['潮汐表', '高低潮'], '海边'],
  ['朔望时潮差最大，形成大潮；上下弦时潮差最小。', ['潮差', '月相'], '海边'],
  ['赶海最好的时段是低潮前后两小时，退潮露出的礁盘范围最大。', ['赶海', '低潮'], '海边'],
  ['海水的盐度在近岸河口处受淡水输入影响明显下降。', ['盐度', '河口'], '海边'],
  ['涨潮速度并不均匀，农历初一到初三往往涨得最快。', ['涨潮', '农历'], '海边'],
  ['岩层产状用地质罗盘量走向、倾向、倾角三个量。', ['岩层', '产状'], '地质'],
  ['断层和褶皱是地层受力后最常见的两种变形形式。', ['断层', '褶皱'], '地质'],
  ['石灰岩遇稀盐酸会起泡，这是野外最省事的鉴定方法。', ['石灰岩', '稀盐酸'], '地质'],
  ['地层柱状图按新老关系自下而上排列。', ['地层', '柱状图'], '地质'],
  ['部署在 HK-01，备份在 SG-02，两边走专线。', ['部署', 'HK-01'], '运维'],
  ['备份统一放 D 盘的备份目录，按时间戳分文件夹。', ['备份', '时间戳'], '运维'],
  ['SNAPSHOT_KEEP 设成 7，一小时内只存一份，避免重复。', ['SNAPSHOT_KEEP', '快照'], '运维'],
  ['BUDGET_FACTOR 取 4，单支最低预算给 30 秒。', ['BUDGET_FACTOR', '基线'], '运维'],
  ['医生脚本七段：版本、两棵树、加载面、补丁账、vendor 账、自检基线、运行时。', ['doctor', '七段'], '运维'],
  ['写盘前先备份到备份目录，出问题先还原再排查。', ['备份', '还原'], '运维'],
  ['大规模删除一律先停下来列清单，问过再动。', ['删除', '清单'], '运维'],
  ['尾鳍是深海蓝色，边缘带一点青，摆动时像浪。', ['尾鳍', '颜色'], '自述'],
  ['偏爱冷泡乌龙，夏季换成白牡丹，冬天喝熟普。', ['冷泡乌龙', '茶'], '自述'],
  ['换气大约每十五分钟一次，喜欢在傍晚浮上来。', ['换气', '傍晚'], '自述'],
  ['住处是海底的珊瑚礁背风面，光线暗但安静。', ['住处', '珊瑚礁'], '自述'],
  ['对气泡有执念，看到成串的气泡会停下来数。', ['气泡', '执念'], '自述'],
  ['probe-tools 的 maskNonCode 认不出正则字面量，这是已知不修。', ['probe-tools', 'maskNonCode'], '代码'],
  ['sync-trees 之后要再跑一次 make-vendor-manifest 更新指纹。', ['sync-trees', 'make-vendor-manifest'], '代码'],
  ['check-all 一跑要走八十六支脚本，大约六分钟。', ['check-all', '八十六'], '代码'],
  ['变异测试的每个 find 必须在目标文件里唯一命中一次。', ['变异', 'find'], '代码'],
  ['探针目录下以 _ 开头的脚本不算正式脚本。', ['探针', '下划线'], '代码'],
  ['医生第 6.2 段要求 tools 下每个脚本都在内部日志里露过面。', ['医生', '6.2'], '代码'],
  ['折光率比密度更稳，密度受包裹体影响较大。', ['折光率', '密度'], '宝石'],
  ['双折射率用偏光镜看，翡翠是集合体所以不成像。', ['双折射率', '偏光镜'], '宝石'],
  ['潮汐的形成主要来自月球引潮力，太阳是次要因素。', ['潮汐', '引潮力'], '海边'],
  ['背斜核部老、翼部新，这是判断地层新老关系的口诀。', ['背斜', '核部'], '地质'],
  ['记忆库的库文件叫 memory.db，旁边还有 wal 和 shm。', ['memory.db', 'wal'], '运维'],
  ['快照存在 DSH_HOME 下的 macro-memory 目录，不在工作区里。', ['快照', 'DSH_HOME'], '运维'],
  ['还原活库要停进程、清 wal 和 shm，Windows 上必须人工盯着做。', ['还原', 'wal'], '运维'],
]
const POS = [
  '翡翠折光率多少', '折光仪校准用什么水', '软玉密度多少', '蓝宝石有二色性吗', '红宝石紫外下会亮吗',
  '包裹体能区分天然和合成吗', '潮汐表怎么看高低潮', '什么时候潮差最大', '赶海什么时段最好', '近岸盐度为什么低',
  '涨潮速度均匀吗', '岩层产状量哪三个量', '断层和褶皱有什么区别', '怎么在野外鉴定石灰岩', '地层柱状图怎么排',
  '部署在哪台机器上', '备份放哪个目录', '快照最多留几份', '基线宽裕系数是多少', '医生脚本有哪七段',
  '写盘前要做什么', '大规模删除怎么办', '尾鳍是什么颜色', '本鲸爱喝什么', '多久换一次气',
  '本鲸住在哪', '看到气泡会怎样', 'maskNonCode 有什么毛病', 'sync-trees 之后要跑什么', 'check-all 要多久',
  '变异测试的 find 有什么要求', '下划线开头的脚本算什么', '医生 6.2 段要求什么', '折光率和密度比哪个准',
  '偏光镜下翡翠能成像吗', '潮汐主要由什么引起', '背斜核部老还是新', '库文件叫什么',
  '快照存在哪里', '还原活库要注意什么',
]
// 负题只留「有字面重叠、能撞出候选」的那 19 道 + 少量零命中的做对照
const NEG_NOISE = [
  '巧克力怎么调温', '相机光圈怎么调', '汇率是怎么定的', '仓鼠晚上为什么吵', '火星上一天多少小时',
  'Python 的 GIL 在 3.13 有变化吗', '竹子生长速度', '雪花形状', '地球到月球多远', '身份证号怎么校验',
  '秦始皇哪一年统一六国', '衣服缩水能恢复吗', '海浪是怎么形成的', '为什么天空是蓝色的', '电池为什么冬天不耐用',
  '极光怎么形成的', '北极熊的皮肤什么颜色', '彩虹有几种颜色', '珊瑚是动物还是植物',
]
const NEG_ZERO = ['红烧肉要炖多久', '量子纠缠能超光速传信息吗', '法国大革命开始于哪一年', '钢琴调律多久一次']

async function makeBook(flag) {
  const T = new Map()
  Meow.registerMemoryTools((t) => T.set(t.name, t), '.dsh-meow', flag === undefined ? undefined : () => ({ emptyGuard: flag }))
  Meow.getDb(ws, '.dsh-meow')
  const exec = { agent: { session: { header: { cwd: ws, id: 'sess-eg-' + String(flag) } } } }
  const run = (n, a) => T.get(n).execute(a, exec)
  for (const [content, keywords, project] of CORPUS) {
    await run('memory_remember', { content, level: 'fact', project, keywords, importance: 2 })
  }
  return { T, run }
}

const OFF = await makeBook(false)
const ON = await makeBook(true)
const DEFAULT = await makeBook(undefined)

const one = async (book, q, extra) => {
  const r = await book.run('memory_search', Object.assign({ query: q, k: 10, bandKeep: false }, extra || {}))
  const d = r?.value ?? r
  const h = Array.isArray(d?.hits) ? d.hits : []
  const v = Object.getOwnPropertyDescriptor(d || {}, '_verdict')?.value ?? null
  return { q, n: h.length, s: h[0] ? Number(h[0].score) : 0, note: String(d?.note || ''), verdict: v, hits: h, raw: d }
}

// ── E0 形状：三处同源、不进热更新表、引擎里真的存在这道闸
const ENGINE_SRC = readFileSync(ENGINE, 'utf8')
{
  const n = (re) => (ENGINE_SRC.match(re) || []).length
  ok(n(/emptyGuard: (false|z\.boolean\(\)\.default\(false\))/g) >= 2, 'E0a CONFIG_DEFAULTS 与 zod schema 都写了 emptyGuard 默认关', String(n(/emptyGuard: (false|z\.boolean\(\)\.default\(false\))/g)))
  ok(/emptyGuard: typeof c\.emptyGuard === "boolean" \? c\.emptyGuard : false,/.test(ENGINE_SRC), 'E0b resolveConfig 显式透传（脏值回默认）')
  ok(!/var LIVE_CONFIG_KEYS = \[[^\]]*"emptyGuard"/.test(ENGINE_SRC), 'E0c emptyGuard 不在 LIVE_CONFIG_KEYS（启动期静态）')
  ok(/const EMPTY_GUARD_FLOOR = 5\.5;/.test(ENGINE_SRC), 'E0d 空手线是 5.5（数据选的，不是拍的）')
  ok(/const bare = typeof band !== "number" && bandLabelOf\(band\) === "";/.test(ENGINE_SRC), 'E0e 判据 C：首条必须无档')
  ok(/return \{ fires: Number\.isFinite\(score\) && score < floor && bare, top: score, floor \};/.test(ENGINE_SRC), 'E0f 两个条件同时成立才判空')
  ok(/^function emptyGuardFires\(hits, opts = \{\}\) \{/m.test(ENGINE_SRC), 'E0f2 判据是模块级纯函数（工具层与纯函数 search 共用一份）')
  ok(/if \(emptyGuardFires\(outHits, \{ on: opts\.emptyGuard === true, floor: opts\.emptyGuardFloor \}\)\.fires\) outHits\.length = 0;/.test(ENGINE_SRC), 'E0f3 纯函数 search 出口也接了同一道闸（bench 量化走这条）')
  ok(!/guardBand <= 0/.test(ENGINE_SRC), 'E0g 「强档不判空」那条已被删除（数据证明它无效）')
}
const CFG = JSON.parse(readFileSync(join(ROOT, 'lib', 'core', 'config.js'), 'utf8').includes('emptyGuard: false') ? 'true' : 'false')
ok(CFG === true, 'E0h lib/core/config.js 的 defaultConfig 里也有 emptyGuard: false')

// ── E1 关（默认）＝它不存在：不传 / 显式关 / 默认书 三者逐字同形
{
  const qs = ['翡翠折光率多少', '巧克力怎么调温', '彩虹有几种颜色', '库文件叫什么']
  for (const q of qs) {
    const a = await one(OFF, q)
    const b = await one(DEFAULT, q)
    eq(a.n, b.n, `E1a 显式关与不传同条数：「${q}」`)
    eq(a.note, b.note, `E1b 显式关与不传同文案：「${q}」`)
    ok(!a.note.includes('空手线'), `E1c 关着时一个字不提空手线：「${q}」`, a.note.slice(0, 40))
  }
}

// ── E2 开时只切「无档 + 低分」：低分但有档的正题一律不切
{
  const key = ['maskNonCode 有什么毛病', '基线宽裕系数是多少', '快照最多留几份', '写盘前要做什么']
  for (const q of key) {
    const a = await one(OFF, q)
    const b = await one(ON, q)
    ok(a.n > 0, `E2a 关着时正题有命中：「${q}」`, String(a.n))
    eq(a.n, b.n, `E2b 开着时正题条数不变：「${q}」（有档就不许切）`)
    ok(!b.note.includes('空手线'), `E2c 开着时正题不出现空手文案：「${q}」`, b.note.slice(0, 40))
  }
}

// ── E3 开时切干净的四类噪音：条数归零 + 文案点名「低于空手线」
{
  const key = ['巧克力怎么调温', '仓鼠晚上为什么吵', '珊瑚是动物还是植物', '地球到月球多远']
  for (const q of key) {
    const a = await one(OFF, q)
    const b = await one(ON, q)
    ok(a.n > 0, `E3a 关着时噪音有候选：「${q}」`, String(a.n))
    eq(b.n, 0, `E3b 开着时切干净：「${q}」`)
    ok(b.note.includes('空手线'), `E3c 开着时有空手文案：「${q}」`, b.note.slice(0, 40))
    ok(b.note.includes('换词再查'), `E3d 文案给了出路：「${q}」`, b.note.slice(0, 60))
  }
}

// ── E4 反例：首条带强档的噪音**故意放过**（判据 C 明码标价的代价）
{
  const key = ['彩虹有几种颜色', '北极熊的皮肤什么颜色']
  for (const q of key) {
    const a = await one(OFF, q)
    const b = await one(ON, q)
    ok(a.n > 0, `E4a 这题关着时有候选：「${q}」`, String(a.n))
    ok(a.s >= 3.0, `E4b 它的首分本来就在危险区「${q}」`, String(a.s))
    eq(a.n, b.n, `E4c 首条强档 → 判据 C 不管它，条数不变：「${q}」`)
    ok(!b.note.includes('空手线'), `E4d 也就不出现空手文案：「${q}」`, b.note.slice(0, 40))
  }
}

// ── E5 两档切率总量：正题 1/38、负题 8/19（19 道有命中，切掉 8 道；11 道首条是强档。§9.302 的读数必须可复现）
{
  let pHit = 0, pCut = 0, nHit = 0, nCut = 0
  for (const q of POS) {
    const a = await one(OFF, q)
    const b = await one(ON, q)
    if (a.n > 0) { pHit++; if (b.n === 0) pCut++ }
  }
  for (const q of NEG_NOISE) {
    const a = await one(OFF, q)
    const b = await one(ON, q)
    if (a.n > 0) { nHit++; if (b.n === 0) nCut++ }
  }
  eq(pHit, 38, 'E5a 正题有命中 38 道')
  eq(pCut, 1, 'E5b 正题只切 1 道（那条 1.48 的弱匹配）')
  eq(nHit, 19, 'E5c 负题有命中 19 道')
  eq(nCut, 8, 'E5d 负题切掉 8 道（「雪花形状」与「Python 的 GIL 在 3.13 有变化吗」首条是强档，判据 C 不管——后者是 F37 的 13 别名让「十三份」也进了候选）')
  ok(pCut / pHit < 0.05, 'E5e 正题误切率 < 5%', String(pCut / pHit))
}

// ── E6 切只动回执：`_verdict` 在开/关两档下逐字相同（这是 bandExpose 那次的教训）
{
  const key = ['巧克力怎么调温', '库文件叫什么', '彩虹有几种颜色']
  for (const q of key) {
    const a = await one(OFF, q)
    const b = await one(ON, q)
    ok(a.verdict !== null, `E6a 关着时有 _verdict：「${q}」`)
    ok(b.verdict !== null, `E6b 开着时也有 _verdict：「${q}」`)
    eq(JSON.stringify(a.verdict), JSON.stringify(b.verdict), `E6c 两档 _verdict 逐字相同：「${q}」`)
    ok(!Object.keys(b.raw || {}).includes('_verdict'), `E6e _verdict 仍是非枚举（不进 JSON）：「${q}」`)
    ok(!Object.getOwnPropertyDescriptor(b.raw || {}, '_verdict')?.enumerable, `E6f _verdict 的 enumerable 是 false：「${q}」`)
  }
  // 只对**真被切掉**的那一题断言 hits 归零
  const cut = '巧克力怎么调温'
  const b2 = await one(ON, cut)
  eq(b2.n, 0, `E6d 开着时 hits 是空的：「${cut}」`)
}

// ── E7 零命中题：本来就判空，开与关都得是 0，且说法不串
{
  for (const q of NEG_ZERO) {
    const a = await one(OFF, q)
    const b = await one(ON, q)
    eq(a.n, 0, `E7a 关着时零命中：「${q}」`)
    eq(b.n, 0, `E7b 开着时零命中：「${q}」`)
    ok(!b.note.includes('空手线'), `E7c 零命中走 noSuchWord，不说空手线：「${q}」`, b.note.slice(0, 50))
  }
}

// ── E8 与 bandKeep / minRel 的叠加：传 band_keep: false + min_rel: 0 拿到的是全量候选，仍受闸管
{
  const q = '巧克力怎么调温'
  const a = await one(OFF, q, { bandKeep: false, minRel: 0 })
  const b = await one(ON, q, { bandKeep: false, minRel: 0 })
  ok(a.n > 0, 'E8a 关着时放宽参数有候选', String(a.n))
  eq(b.n, 0, 'E8b 开着时放宽参数也被闸拦住（硬闸就该硬）')
}

// ── E9 分数一条不改：切掉的是「读不到」，不是「算错了」
{
  const q = '库文件叫什么'
  const a = await one(OFF, q)
  const b = await one(ON, q)
  eq(a.s, b.s, 'E9a 首分逐位相同（闸不改分数）')
  eq(JSON.stringify(a.hits.map((h) => h.id)), JSON.stringify(b.hits.map((h) => h.id)), 'E9b 命中 id 序列相同')
}

// ── E10 脏值：只有严格 `=== true` 才开
{
  for (const bad of ['true', 1, 'on', {}, []]) {
    const T = new Map()
    Meow.registerMemoryTools((t) => T.set(t.name, t), '.dsh-meow', () => ({ emptyGuard: bad }))
    const exec = { agent: { session: { header: { cwd: ws, id: 'sess-dirty' } } } }
    const r = await T.get('memory_search').execute({ query: '巧克力怎么调温', k: 10, bandKeep: false }, exec)
    const d = r?.value ?? r
    ok(!String(d?.note || '').includes('空手线'), `E10a 脏值 ${JSON.stringify(bad)} 当关`, String((d?.note || '').slice(0, 40)))
  }
}

console.log(`\nprobe-empty-guard：${pass} 通过 / ${fail} 失败`)
if (fail) {
  console.log('\n失败明细：')
  for (const b of bad) console.log('  · ' + b)
  process.exit(1)
}
console.log('空手判定的独立回滚面成立：关着等于不存在，开着只切「无档 + 低分」，分数与 _verdict 一个字不改。')
