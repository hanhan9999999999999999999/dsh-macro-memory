/**
 * probe-degrade —— A3「降级要可见」的判据（R26 / R32 / R33 / R35）
 *
 * 背景：插件有五处静默降级，其中最误导的一条是「中文问句被语言门整段跳过」——
 * 模型加载了、日志打了「运行时就绪」、回执却因为 `runtime==='ready'` 而一个字不说，
 * 用户（和审计者）都以为重排生效了。这个探针钉的就是这条：
 *
 *   R26  skipReasonOf 四个分支各自的码值 + CJK 阈值边界
 *   R32  status() 报的是「实绩」而不只是「能力」（attempted/applied/cjkSkipped）
 *   R33  provider 每次调用都留痕，且留的是**这一次**的问句
 *   R35  正常路径（英文 + 未跳过）回执不多话
 *
 * 不需要模型也能跑：语言门那道专门抽成了纯函数，正因为原来它「没模型就测不出来」。
 *
 * 用法：node tools/probe-degrade.mjs
 */
import { createRerank, skipReasonOf } from '../lib/rerank/provider.js'
import { rerankDegradeNote } from '../lib/macro/defs/search.js'

let pass = 0
const fails = []

function ok(id, fn) {
  try {
    fn()
    pass += 1
    console.log(`PASS   ${id}`)
  } catch (err) {
    fails.push(`${id}: ${err.message}`)
    console.log(`FAIL   ${id} — ${err.message}`)
  }
}

function eq(actual, expected, what) {
  if (actual !== expected) throw new Error(`${what}: 期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`)
}

console.log('probe-degrade — A3 降级可见性\n')

// ── R26 · skipReasonOf 的四个分支 ────────────────────────────────
ok('R26.1 关掉开关 → disabled', () => eq(skipReasonOf({ enabled: false }), 'disabled', '码值'))
ok('R26.2 没有运行时 → no-runtime', () => eq(skipReasonOf({ runtimeReady: false }), 'no-runtime', '码值'))
ok('R26.3 零命中 → no-hits', () => eq(skipReasonOf({ hitCount: 0 }), 'no-hits', '码值'))
ok('R26.4 中文问句 → cjk', () => eq(skipReasonOf({ query: '存档放在哪个目录' }), 'cjk', '码值'))
ok('R26.5 中文 + allowCjk → 放行', () => eq(skipReasonOf({ query: '存档放在哪个目录', allowCjk: true }), '', '码值'))
ok('R26.6 英文问句 → 放行', () => eq(skipReasonOf({ query: 'where is the archive stored' }), '', '码值'))
// 阈值 = 30%：CJK 码点占比 >= 0.3 算中文。这两个用例钉住边界两侧。
ok('R26.7 边界上（2/5=40%）→ cjk', () => eq(skipReasonOf({ query: 'abc中文' }), 'cjk', '码值'))
ok('R26.8 边界下（2/10=20%）→ 放行', () => eq(skipReasonOf({ query: 'abcdefgh中文' }), '', '码值'))
ok('R26.9 纯空格/空串 → 放行', () => eq(skipReasonOf({ query: '   ' }), '', '码值'))

// ── R32 · status() 报实绩，不只报能力 ─────────────────────────────
const r = createRerank({ autoDownload: false, modelDir: 'E:\\Temp\\probe-degrade-no-model', weight: 0.8 })
const st0 = r.status()
ok('R32.1 status 有 attempted/applied/cjkSkipped', () => {
  eq(st0.attempted, 0, 'attempted 初值')
  eq(st0.applied, 0, 'applied 初值')
  eq(st0.cjkSkipped, 0, 'cjkSkipped 初值')
})
ok('R32.2 status 有 lastSkip/lastQuery', () => {
  eq(st0.lastSkip, '', 'lastSkip 初值')
  eq(st0.lastQuery, '', 'lastQuery 初值')
})

// ── R33 · provider 每次调用留痕，且记的是这一次 ────────────────────
const docs = [
  { id: 1, title: '存档位置', content: '备份到 E 盘 f26-backup 目录' },
  { id: 2, title: '端口', content: '本地服务监听 49533' },
]
const hits = [
  { id: 1, score: 3 },
  { id: 2, score: 2 },
]

const zh = '存档放在哪个目录'
const en = 'where is the backup stored'

const gotZh = await r.provider({ query: zh, docs, hits })
const stZh = r.status()
ok('R33.1 中文 query 返回 null（不进 CE）', () => eq(gotZh, null, '返回值'))
ok('R33.2 attempted 记账 +1', () => eq(stZh.attempted, 1, 'attempted'))
ok('R33.3 lastQuery 就是这一次的问句（不是上一条）', () => eq(stZh.lastQuery, zh, 'lastQuery'))
ok('R33.4 中文没有自己的模型时报 cjk（不再借用英文模型的状态说 no-runtime）', () => {
  // 0.24.9 起跳过理由按「这门语言有没有模型」分开：中文没有 zh 模型就是 cjk，
  // 英文没有 en 模型才是 no-runtime。老口径按英文 runtime 的 modelReady 推 want，
  // 会在「英文模型没装、中文模型也没装」时误报 no-runtime。
  eq(stZh.lastSkip, 'cjk', 'lastSkip')
})
ok('R33.5 cjkSkipped 只在真被语言门拦时才 +1', () => {
  eq(stZh.cjkSkipped, stZh.lastSkip === 'cjk' ? 1 : 0, 'cjkSkipped')
})

const gotEn = await r.provider({ query: en, docs, hits })
const stEn = r.status()
ok('R33.6 英文 query 不记 cjk', () => {
  eq(stEn.cjkSkipped, stZh.cjkSkipped, 'cjkSkipped 不应增长')
  if (stEn.lastSkip === 'cjk') throw new Error('英文问句被当成 CJK 拦了')
})
ok('R33.7 attempted 累加到 2', () => eq(stEn.attempted, 2, 'attempted'))
ok('R33.8 英文在无运行时下同样留痕', () => {
  if (stEn.modelReady !== true) eq(stEn.lastSkip, 'no-runtime', 'lastSkip')
})

// ── R35 · 回执说真话（且不张冠李戴） ────────────────────────────
const readyCjk = {
  enabled: true,
  runtime: 'ready',
  modelReady: true,
  lastSkip: 'cjk',
  lastQuery: zh,
}
ok('R35.1 中文且就是这一枪 → 明说中文模型没装，并给出放法', () => {
  const note = rerankDegradeNote(() => readyCjk, zh)
  // [0.24.9] 语言门已经拆了：中文不再「被跳过」，cjk 现在只表示「中文模型没装」。
  // 断言跟着语义走——要用户能照着这句话把模型放对地方，而不是去找一个不存在的开关。
  if (!note.includes('中文重排模型')) throw new Error(`没提中文重排模型：${JSON.stringify(note)}`)
  if (!note.includes('DSH_RERANK_CJK_MODEL_DIR')) throw new Error(`没给放法：${JSON.stringify(note)}`)
  if (!note.includes('纯词法')) throw new Error('没说明退回词法')
})
ok('R35.2 换一条问句 → 不能拿别人的 skip 说事', () => {
  eq(rerankDegradeNote(() => readyCjk, '另一条完全不同的问句'), '', '回执')
})
ok('R35.3 runtime ready 且没跳过 → 不多话', () => {
  eq(rerankDegradeNote(() => ({ ...readyCjk, lastSkip: '', lastQuery: en }), en), '', '回执')
})
ok('R35.4 缺 onnxruntime-node → 照旧提示装它', () => {
  const note = rerankDegradeNote(() => ({ enabled: true, runtime: 'error', modelReady: true, lastSkip: '', lastQuery: '' }), 'x')
  if (!note.includes('onnxruntime-node')) throw new Error(`没提依赖：${JSON.stringify(note)}`)
})
ok('R35.5 用户自己关掉（enabled=false）→ 一个字不说', () => {
  eq(rerankDegradeNote(() => ({ enabled: false, runtime: 'error' }), 'x'), '', '回执')
})
ok('R35.6 rerankState 抛错 → 回执不能跟着崩', () => {
  eq(
    rerankDegradeNote(() => {
      throw new Error('boom')
    }, 'x'),
    '',
    '回执',
  )
})

await r.dispose()

console.log(`\n${pass} 通过 / ${fails.length} 失败`)
if (fails.length > 0) {
  for (const f of fails) console.log(`  · ${f}`)
  process.exitCode = 1
}
