/**
 * probe-dense.mjs —— 门控 fuse 的回归探针（D 组）。
 *
 * 这一支只测「判据」与「回退路径」，不跑推理：真起一次 embedding 要 250ms 且依赖 30MB 模型，
 * 不适合放进每次 check-all。推理链路另有 E:\Temp\probe-prod-dense.mjs 做人工验证。
 *
 * 覆盖的判据（都是 0.22.5 新写的）：
 *   D1  lexHits 空 → 让稠密并票（空手正是最该说话的时候）
 *   D2  高覆盖（0.8）→ 不许并票（保住词法强序，真库 89% 靠这一条不受影响）
 *   D3  低覆盖（0.3）→ 并票
 *   D4  边界：cover 恰好 0.6 → 不并票（判据是严格小于）
 *   D5  denseFuseCover=0 → 显式关，一律不并
 *   D6  阈值收紧到 0.2 → 覆盖 0.3 的题不再并票
 *   D7  阈值放宽到 0.9 → 覆盖 0.3 的题并票
 *   D8  cover 不是有限数 → 不猜（return false）
 *   D9  searchHybrid 在稠密不可用时逐字返回词法结果
 *   D10 非 CJK 查询不再被语言门直接放行（0.40.0）；CE 在场时中英都让位（0.40.1，见 D48–D50）
 *   D11 rescue 默认不再触发（回执上没有 rescueAdded / rescueTrimmed）
 *   D12 返回答疑里没有 trimmed 折尾标记
 *   D28–D31 [0.22.9] query 指令：中文默认加、英文不加、能关、能换
 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const ENGINE = new URL('../vendor/meow-memory/lib/index.js', import.meta.url).pathname
const Meow = await import(`file:///${ENGINE.replace(/^\//, '')}`)

let pass = 0
let fail = 0
const ok = (name, cond, extra = '') => {
  if (cond) {
    pass += 1
    console.log(`PASS   ${name}${extra ? '  ' + extra : ''}`)
  } else {
    fail += 1
    console.log(`FAIL   ${name}${extra ? '  ' + extra : ''}`)
  }
}

console.log('── denseFuseWanted 判据 ──')
const F = Meow.denseFuseWanted
ok('D1 空命中 → 并票', F([]) === true)
ok('D2 cover 0.8 → 拦住', F([{ cover: 0.8 }]) === false)
ok('D3 cover 0.3 → 并票', F([{ cover: 0.3 }]) === true)
ok('D4 cover 恰好 0.6 → 拦住（严格小于）', F([{ cover: 0.6 }]) === false)
ok('D5 denseFuseCover=0 → 一律不并', F([{ cover: 0.1 }], { denseFuseCover: 0 }) === false)
ok('D6 阈值收紧 0.2 → 0.3 不并', F([{ cover: 0.3 }], { denseFuseCover: 0.2 }) === false)
ok('D7 阈值放宽 0.9 → 0.3 并票', F([{ cover: 0.3 }], { denseFuseCover: 0.9 }) === true)
ok('D8 cover 非数 → 不猜', F([{ cover: NaN }]) === false)
ok('D8b 没有 cover 字段 → 不猜', F([{}]) === false)

console.log('\n── searchHybrid 回退路径 ──')
const docs = [
  { id: 'a', title: '', content: '主人喜欢把备份放在 D 盘的备份目录，命名带时间戳', keywords: [], level: 'fact' },
  { id: 'b', title: '', content: '周末通常在家做饭，喜欢番茄牛腩', keywords: [], level: 'fact' },
  { id: 'c', title: '', content: 'DSH 的数据目录已经迁到 D 盘，C 盘只剩旧残留', keywords: [], level: 'fact' },
]

const baseOpts = { k: 5, bandKeep: false }
const lexOnly = Meow.search('备份放在哪', docs, baseOpts)

// D9：稠密未就绪时，searchHybrid 必须逐字返回词法结果（不抛错、不返回空）
const hybrid = await Meow.searchHybrid('备份放在哪', docs, baseOpts)
const st = Meow.denseStatus()
const ids = (h) => h.map((x) => x.id).join(',')
if (st.state === 'ready') {
  // 模型已加载的机器上，这条退化成「结果非空」——真正要保证的是不抛错
  ok('D9 稠密就绪时也不抛错', Array.isArray(hybrid) && hybrid.length > 0, `state=${st.state}`)
} else {
  ok('D9 稠密不可用 → 逐字等于词法', ids(hybrid) === ids(lexOnly), `state=${st.state}`)
}

// D10：[0.40.0] 语言门撤掉后，英文与中文走同一道覆盖度闸门；[0.40.1] 再多一道
// 「CE 在场就让位」。这里没有 provider，所以英文该落在「参与过」的那几种里。
const en = await Meow.searchHybrid('where is the backup', docs, baseOpts)
const enLex = Meow.search('where is the backup', docs, baseOpts)
const enArm0 = Meow.denseCallInfo()
ok('D10 非 CJK 查询不再被语言门直接放行（arm 落在参与过的几种，或稠密不可用）',
  ['not-ready', 'off-env', 'confident', 'fuse', 'rescue', 'ce'].includes(enArm0.arm),
  `arm=${enArm0.arm} same=${ids(en) === ids(enLex)}`)

// D11/D12：默认不再走 rescue，回执上不该出现 rescueAdded / trimmed
const probe = await Meow.searchHybrid('备份', docs, baseOpts)
ok('D11 默认不触发 rescue', probe.rescueAdded === undefined, `rescueAdded=${probe.rescueAdded}`)
ok('D12 默认不折尾', probe.trimmed === undefined, `trimmed=${probe.trimmed}`)

// 显式点名仍然能开回来（能力不砍）
const forced = await Meow.searchHybrid('备份', docs, { ...baseOpts, denseRescue: true })
ok('D13 denseRescue:true 仍可显式启用', Array.isArray(forced))


console.log('\n── denseDegradeNote 判据（0.22.6 · P0-1）──')
// 回执要不要交代「这次稠密没跑」，判据在 lib/macro/defs/search.js 的 denseDegradeNote。
// 这里只喂假状态：真起一次编码要 250ms 且依赖模型，不适合放进 check-all。
const { denseDegradeNote: note } = await import('../lib/macro/defs/search.js')
const mkState = (arm, query = 'q', err = '') => ({ status: { err }, last: { arm, query, cover: 0.5 } })

ok('D14 not-ready 有话说（带 err）', (() => {
  const t = note(() => mkState('not-ready', 'q', 'cannot find module onnxruntime-node'), 'q')
  return t.includes('没有语义兜底') && t.includes('onnxruntime-node')
})())
ok('D15 not-ready 无 err 也不哑', note(() => mkState('not-ready'), 'q').includes('稠密模型没就绪'))
// 用户自己关的（off / off-env / fuse-off）一个字不说：那不是降级，是选择
ok('D16 用户关掉时沉默',
  note(() => mkState('off'), 'q') === '' &&
    note(() => mkState('off-env'), 'q') === '' &&
    note(() => mkState('fuse-off'), 'q') === '')
// 设计如此 / 真跑起来了，都不该多嘴
ok('D17 跑起来或有把握时沉默',
  note(() => mkState('fuse'), 'q') === '' &&
    note(() => mkState('rescue'), 'q') === '' &&
    note(() => mkState('confident'), 'q') === '')
// 并发两路检索时，上一次的 arm 不能拿来解释这一条问句
ok('D18 query 对不上就沉默', note(() => mkState('not-ready', '别的问句'), 'q') === '')
ok('D19 没接线（denseState 返回 null）沉默', note(() => null, 'q') === '' && note(undefined, 'q') === '')

console.log('\n── 引擎侧的 arm 留痕 ──')
// arm 是 searchHybrid 七条返回路径各留的一个记号（vendor/meow-memory/lib/index.js 的 denseCall）
await Meow.searchHybrid('备份放在哪', docs, { ...baseOpts, dense: false })
ok('D20 dense:false → arm=off', Meow.denseCallInfo().arm === 'off', `arm=${Meow.denseCallInfo().arm}`)
await Meow.searchHybrid('where is the backup', docs, baseOpts)
const enArm = Meow.denseCallInfo()
ok('D21 英文问句不再被语言门拦下（0.40.0 起与中文同一道覆盖度闸门）',
  ['not-ready', 'off-env', 'confident', 'rescue', 'fuse'].includes(enArm.arm),
  `arm=${enArm.arm}`)
await Meow.searchHybrid('备份放在哪', docs, baseOpts)
const cjkArm = Meow.denseCallInfo()
ok('D22 中文问句 → arm 是「参与过」的那几种',
  ['not-ready', 'confident', 'rescue', 'fuse'].includes(cjkArm.arm),
  `arm=${cjkArm.arm} cover=${cjkArm.cover}`)
ok('D23 arm 留痕把问句原样记下来', cjkArm.query === '备份放在哪', JSON.stringify(cjkArm.query))
// [0.22.7 · 模型发现] D24–D25：**零配置找得到模型**才算「语义检索能用」。
// 背景：`activeHomeDir()` 是引擎自己的家目录（默认 `~/.dsh-meow`），而装配式插件把库与模型放在
// `<DSH_HOME>/macro-memory/` 下。两者不一致时用户明明把 48MB 模型放对了地方，`denseStatus().state`
// 还是 `off`，报错只有一句「候选目录里没有 config.json」——这条判据钉住「DSH_HOME 那条必须在候选里」。
const cands = Meow.denseModelCandidates()
const norm = (s) => String(s).replace(/\\/g, '/')
ok('D24 候选里包含 <DSH_HOME>/macro-memory/models/bge-small-zh-v1.5（插件数据目录零配置可用）',
  cands.some((p) => norm(p).endsWith('/macro-memory/models/bge-small-zh-v1.5')),
  JSON.stringify(cands.map(norm)))
ok('D25 显式 MEOW_VEC_MODEL_DIR 时只有一条（指哪用哪，不去猜第二个地方）', (() => {
  const old = process.env.MEOW_VEC_MODEL_DIR
  process.env.MEOW_VEC_MODEL_DIR = 'Z:/only-this'
  const list = Meow.denseModelCandidates()
  if (old === undefined) delete process.env.MEOW_VEC_MODEL_DIR
  else process.env.MEOW_VEC_MODEL_DIR = old
  return list.length === 1 && list[0] === 'Z:/only-this'
})(), JSON.stringify(cands.length))
// [0.22.8 · P4] 并票深度：候选深度从 30 提到 100。中文 LoCoMo 1,531 题实测
// 30 → 100 是 hit@1 0.3860→0.3899、hit@5 0.6734→0.6858、hit@10 0.7583→0.7740、MRR 0.5089→0.5153；
// 100 → 300 打平（拐点在 100）。这两条钉住「默认值」与「旋钮还能覆盖」，不然改常数没人拦得住。
ok('D26 并票候选深度默认 100（丢掉了 30 那一档的多数第二证据）',
  Meow.denseFuseDepth() === 100, `depth=${Meow.denseFuseDepth()}`)
ok('D27 denseTop 覆盖默认值（复现旧读数用 --dense-top=30）',
  Meow.denseFuseDepth({ denseTop: 30 }) === 30 && Meow.denseFuseDepth({ denseTop: 0 }) === 0,
  `30→${Meow.denseFuseDepth({ denseTop: 30 })} 0→${Meow.denseFuseDepth({ denseTop: 0 })}`)
// [0.22.9 · 非对称检索] D28–D31：query 指令。
// bge 中文检索模型是**非对称**训练的：文档裸编码、query 要带「为这个句子生成表示以用于检索相关文章：」。
// 不带的后果不是报错，是余弦整体偏移——表现为「语义检索好像没什么用」，谁都查不出来。
// 中文 LoCoMo 1,531 题实测（dense 开、rerank 关）：hit@1 0.3899→0.4076、MRR 0.5153→0.5270，
// 五折全部同号；英文档 off/on 逐位相同（语言门挡对了）。这四条钉住「默认加、能关、能换、别碰英文」。
const zhRt = { model: 'bge-small-zh-v1.5#q8' }
const enRt = { model: 'bge-small-en-v1.5#q8' }
const CE_RT = '为这个句子生成表示以用于检索相关文章：'
ok('D28 中文 bge 模型默认加 query 指令（不带就等于没用模型卡）',
  Meow.denseQueryText('王先生做了什么？', {}, zhRt) === CE_RT + '王先生做了什么？',
  JSON.stringify(Meow.denseQueryText('王先生做了什么？', {}, zhRt)))
ok('D29 英文 bge 模型一个字符都不加（那套权重按裸 query 定标）',
  Meow.denseQueryText('what did he do', {}, enRt) === 'what did he do',
  JSON.stringify(Meow.denseQueryText('what did he do', {}, enRt)))
ok('D30 可以整条关掉（opts 与环境变量两条路都要认）', (() => {
  const byOpt = Meow.denseQueryText('问题', { denseQueryPrefix: 'off' }, zhRt)
  const old = process.env.MEOW_DENSE_QPREFIX
  process.env.MEOW_DENSE_QPREFIX = 'off'
  const byEnv = Meow.denseQueryText('问题', {}, zhRt)
  if (old === undefined) delete process.env.MEOW_DENSE_QPREFIX
  else process.env.MEOW_DENSE_QPREFIX = old
  return byOpt === '问题' && byEnv === '问题'
})(), JSON.stringify(Meow.denseQueryText('问题', { denseQueryPrefix: 'off' }, zhRt)))
ok('D31 可以整条替换（A/B 要在同一份代码上只改一个开关）',
  Meow.denseQueryText('问题', { denseQueryPrefix: 'Q: ' }, enRt) === 'Q:问题',
  JSON.stringify(Meow.denseQueryText('问题', { denseQueryPrefix: 'Q: ' }, enRt)))
// [0.24.4 · 缓存水位线] D32–D36：向量缓存按内容指纹存，改一条就多一个键、删掉的条目也不走，
// 于是本机 2,685 条的库养出 12,095 条 / 31.8MB 的缓存（4.5 倍冗余，每次会话还要整份 parse）。
// 这五条钉住「有上限、留最近的、不超限一条不删、能关、状态里看得见」。
const mkVecs = (keys) => new Map(keys.map((k) => [k, new Float32Array(2)]))
const mkUsed = (keys) => new Map(keys.map((k, i) => [k, i + 1]))
ok('D32 缓存默认上限 12,000 条（≈33MB，4,000 条库的两倍余量）',
  Meow.denseCacheMax() === 12000, `cap=${Meow.denseCacheMax()}`)
ok('D33 超限只丢最老的：留 cap 条、最新的一条不丢',
  (() => {
    const keys = ['a', 'b', 'c', 'd', 'e', 'f']
    const drop = Meow.densePrunePlan(mkVecs(keys), mkUsed(keys), 4)
    return drop.length === 2 && drop.includes('a') && drop.includes('b') && !drop.includes('f')
  })(), JSON.stringify(Meow.densePrunePlan(mkVecs(['a', 'b', 'c']), mkUsed(['a', 'b', 'c']), 4)))
ok('D34 不超限一条不删（水位线不许变成「每次都缩一截」）',
  Meow.densePrunePlan(mkVecs(['a', 'b']), mkUsed(['a', 'b']), 4).length === 0)
ok('D35 cap=0 / 负数 = 不限（老行为原样保留，能整条关掉）',
  Meow.densePrunePlan(mkVecs(['a', 'b', 'c']), mkUsed(['a', 'b', 'c']), 0).length === 0 &&
  Meow.densePrunePlan(mkVecs(['a', 'b', 'c']), mkUsed(['a', 'b', 'c']), -5).length === 0)
ok('D36 状态里报得出上限（用户/体检看得见，不是隐形行为）',
  Number.isFinite(Meow.denseStatus().cacheMax), `cacheMax=${Meow.denseStatus().cacheMax}`)
// [0.24.5 · 依赖发现] D37–D40：「可选依赖没装」不等于「语义检索不能用」。
// 实测同一台机器两棵树，vendor 那份有 @huggingface/transformers，profile 那份只有 @deepseek-ai/*，
// 于是同一台机器一份能跑语义、一份只会报 Cannot find package。四条钉住「显式优先、自己身边优先、
// 借只借 DSH_HOME 里的、路径判据不能把 dsh-home2 当 dsh-home」。
ok('D37 显式给的模块路径就是唯一候选（A/B 要能钉死一份）',
  (() => {
    const old = process.env.MEOW_VEC_MODULE
    process.env.MEOW_VEC_MODULE = 'X:/somewhere/transformers.node.mjs'
    const got = Meow.denseModuleCandidates({})
    if (old === undefined) delete process.env.MEOW_VEC_MODULE
    else process.env.MEOW_VEC_MODULE = old
    return got.length === 1 && got[0] === 'X:/somewhere/transformers.node.mjs'
  })())
ok('D38 第一候选还是裸包名，自己身边那条按 <插件根>/node_modules 往上三层算',
  (() => {
    const got = Meow.denseModuleCandidates({})
    return got[0] === '@huggingface/transformers' &&
      got.some((s) => s.replace(/\\/g, '/').endsWith('/node_modules/@huggingface/transformers/dist/transformers.node.mjs'))
  })(), JSON.stringify(Meow.denseModuleCandidates({})))
ok('D39 目录判据停在边界上：dsh-home2 不算 dsh-home，大小写与结尾斜杠都不影响',
  Meow.underDir('D:/dsh-home2/vendor', 'D:/dsh-home') === false &&
  Meow.underDir('D:/DSH-Home/vendor/x', 'D:/dsh-home/') === true &&
  Meow.underDir('D:/dsh-home', 'D:/dsh-home') === true,
  JSON.stringify([Meow.underDir('D:/dsh-home2/vendor', 'D:/dsh-home'), Meow.underDir('D:/DSH-Home/vendor/x', 'D:/dsh-home/')]))
ok('D40 借依赖只借 DSH_HOME 里那几处，仓库里跑时一条都不借（尺子不许跟着本机装没装插件变）',
  (() => {
    const got = Meow.denseModuleCandidates({})
    const borrowed = got.some((s) => /\/vendor\/dsh-macro-memory\/|\/macro-memory\/node_modules\//.test(s.replace(/\\/g, '/')))
    // 判据看引擎自己的落点，不看 cwd：check-all 会给每支探针换独立 cwd，
    // 用 cwd 会把「引擎就在 DSH_HOME 下」误判成「仓库里跑」。
    const selfUnderHome = Meow.underDir(ENGINE.replace(/^\//, ''), Meow.dshHomeDir())
    return selfUnderHome ? borrowed : borrowed === false
  })(), JSON.stringify(Meow.denseModuleCandidates({})))
ok('D41 DSH 根能从自己的路径倒推（宿主不传 DSH_HOME 时，装机树也能找到模型）',
  Meow.dshHomeFromSelf('D:/dsh-home/profiles/desktop/node_modules/dsh-macro-memory/vendor/meow-memory/lib') === 'D:/dsh-home' &&
  Meow.dshHomeFromSelf('D:\\dsh-home\\vendor\\dsh-macro-memory\\vendor\\meow-memory\\lib') === 'D:/dsh-home' &&
  Meow.dshHomeFromSelf('D:/work/profiles/desktop/src') === undefined &&
  Meow.dshHomeFromSelf('D:/document/DSH Memory Macro-Regulation System/vendor/meow-memory/lib') === undefined,
  JSON.stringify([
    Meow.dshHomeFromSelf('D:/dsh-home/profiles/desktop/node_modules/dsh-macro-memory/vendor/meow-memory/lib'),
    Meow.dshHomeFromSelf('D:/document/DSH Memory Macro-Regulation System/vendor/meow-memory/lib'),
  ]))
ok('D42 模型候选跟着同一个 DSH 根走（模块找到了、模型找不到，等于没修）',
  (() => {
    const got = Meow.denseModelCandidates({})
    return got.some((p) => /storages[\\/]meow-memory[\\/]models/.test(p)) || got.some((p) => /macro-memory[\\/]models/.test(p))
  })(), JSON.stringify(Meow.denseModelCandidates({}).slice(-4)))
// [0.24.6 · 预热增量] D43–D47：新记忆不能永远没有向量。
// 病：0.24.5 之前 `denseWarmPromise === null` 是每进程只排一次的闸门——会话里新写的条目
// 直到重启都不会被编码，语义检索对它们彻底失明；而整库热身只在末尾落一次盘，中途退出全白干。
// 这五条钉住：默认一小批、能关、只挑缺向量的、按顺序不重复、状态里看得见进度。
ok('D43 自动预热默认一小批（64 条），能整条关（0/off），设多大都有上限',
  (() => {
    const old = process.env.MEOW_DENSE_WARM_BATCH
    const probe = (v) => {
      if (v === undefined) delete process.env.MEOW_DENSE_WARM_BATCH
      else process.env.MEOW_DENSE_WARM_BATCH = v
      return Meow.denseWarmBatch()
    }
    const got = [probe(undefined), probe('3'), probe('off'), probe('0'), probe('-2'), probe('100000')]
    if (old === undefined) delete process.env.MEOW_DENSE_WARM_BATCH
    else process.env.MEOW_DENSE_WARM_BATCH = old
    return got[0] === 64 && got[1] === 3 && got[2] === 0 && got[3] === 0 && got[4] === 0 && got[5] === 512
  })(), JSON.stringify([Meow.denseWarmBatch()]))
ok('D44 只挑「还没有向量」的条目（新记忆下一问就能补上，老条目一条不重算）',
  (() => {
    const a = { id: 'a', content: '甲' }
    const b = { id: 'b', content: '乙' }
    const vecs = new Map([[Meow.denseKeyOf(a), new Float32Array(2)]])
    const plan = Meow.denseWarmPlan([a, b], vecs, 10)
    return plan.length === 1 && plan[0].key === Meow.denseKeyOf(b) && plan[0].text.includes('乙')
  })(), JSON.stringify(Meow.denseWarmPlan([{ id: 'a', content: '甲' }, { id: 'b', content: '乙' }], null, 10).length))
ok('D45 一小批就是一小批：cap 生效、按入参顺序、同一条不重复排队',
  (() => {
    const docs = [
      { id: 'a', content: '1' }, { id: 'b', content: '2' }, { id: 'a', content: '1' }, { id: 'c', content: '3' }
    ]
    const plan = Meow.denseWarmPlan(docs, null, 2)
    return plan.length === 2 && plan[0].text === '1' && plan[1].text === '2'
  })())
ok('D46 cap<=0 或空库 = 不排活（关掉预热时后台一声不响）',
  Meow.denseWarmPlan([{ id: 'a', content: 'x' }], null, 0).length === 0 &&
  Meow.denseWarmPlan([], null, 5).length === 0 &&
  Meow.denseWarmPlan([{ id: 'a', content: 'x' }], null, -1).length === 0)
ok('D47 状态里报得出预热进度（batch/busy/ticks/embedded 都在，用户能看见它在往前走）',
  (() => {
    const w = Meow.denseStatus().warm
    return !!w && Number.isFinite(w.batch) && typeof w.busy === 'boolean' &&
      Number.isFinite(w.ticks) && Number.isFinite(w.embedded)
  })(), JSON.stringify(Meow.denseStatus().warm))
// [0.40.1 · CE 在场就让位] 为什么单列三条：0.40.0 的判据错在「按语种切」，而真正的分界是
// 「这一路还有没有更强的语义信号」。产品默认带 cross-encoder，两路同时投票实测 hit@1 −1.24pp、
// 单跳 +19/−52（p<0.0001）——所以 provider 在场时稠密必须让位，且要有两个显式放行口。
console.log('\n── CE 在场时的让位规矩（0.40.1）──')
const ceArm = async (q, o) => {
  Meow.setRerankProvider(async () => ({ scores: [] }))
  try {
    const got = await Meow.searchHybrid(q, docs, { ...baseOpts, ...o })
    return { arm: Meow.denseCallInfo().arm, ids: ids(got) }
  } finally {
    Meow.setRerankProvider(null)
  }
}
const ceEn = await ceArm('where is the backup')
const ceZh = await ceArm('备份放在哪')
const dhEn = await ceArm('where is the backup', { denseWithRerank: true })
const daEn = await ceArm('where is the backup', { denseAll: true })
ok('D48 provider 在场时英文让位（arm=ce，且结果逐字等于词法）',
  ceEn.arm === 'ce' && ceEn.ids === ids(enLex), `arm=${ceEn.arm} same=${ceEn.ids === ids(enLex)}`)
ok('D49 provider 在场时中文也让位（判据不再按语种切）',
  ceZh.arm === 'ce' && ceZh.ids === ids(Meow.search('备份放在哪', docs, baseOpts)),
  `arm=${ceZh.arm}`)
ok('D50 两个显式放行口还在：denseWithRerank / denseAll 都能强行并票',
  dhEn.arm !== 'ce' && daEn.arm !== 'ce', `with=${dhEn.arm} all=${daEn.arm}`)

console.log('\n── 稠密文本口径：关键词只是标签，不进向量 ──')
const denseBase = { id: 'dense-text-1', title: '备份位置', content: '备份文件放在 E 盘。' }
const denseTagged = { ...denseBase, keywords: ['备份', 'E 盘', '恢复'] }
ok('D51 同 id/标题/正文，改关键词不改稠密向量键（kw 不进向量）',
  Meow.denseKeyOf(denseBase) === Meow.denseKeyOf(denseTagged),
  `bare=${Meow.denseKeyOf(denseBase)} tagged=${Meow.denseKeyOf(denseTagged)}`)
ok('D52 标题与正文仍进稠密文本：任一改动都会换键',
  Meow.denseKeyOf(denseBase) !== Meow.denseKeyOf({ ...denseBase, title: '备份路径' }) &&
  Meow.denseKeyOf(denseBase) !== Meow.denseKeyOf({ ...denseBase, content: '备份文件放在 F 盘。' }))

console.log(`\n${pass} 通过 / ${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
