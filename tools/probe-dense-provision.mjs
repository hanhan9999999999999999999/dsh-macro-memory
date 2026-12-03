/**
 * probe-dense-provision.mjs —— 中文稠密模型「按需下载」的判据（DP 组）。
 *
 * 为什么单独一支：`lib/dense/provision.js` 是 0.30.0 给中文补的那条路——引擎只会**找**模型、
 * 不会下，缺了就永久退词法（中文 LoCoMo 实测 hit@1 0.4850 vs 0.5600）。这条路的三件事
 * 必须被钉住，且**一条都不许真联网**：
 *   1. 目录选择跟着引擎候选走（优先 bge-small-zh-v1.5，否则第一条）；
 *   2. 落地是原子的、可重入的（`.part` 改名、已有够大的文件跳过、第二次直接 skipped）；
 *   3. 失败必须**说人话且不抛**（HTTP 错、半截文件都返回 reason）。
 *
 * 全部用假 `fetch`：CI 没有模型仓库的带宽，也不该因为上游抖动就红。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readdirSync, writeFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DENSE_FILES, denseModelReady, pickDenseDir, provisionDense } from '../lib/dense/provision.js'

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

const tmp = mkdtempSync(join(tmpdir(), 'dense-provision-'))

// ── 假仓库：按 DENSE_FILES 的最小字节数各给一份「刚好够」的正文 ──
const payloadOf = (rel) => Buffer.alloc(DENSE_FILES[rel].min, 0x61)
let calls = []
let mode = 'ok'
const realFetch = globalThis.fetch
globalThis.fetch = async (url) => {
  calls.push(url)
  const rel = String(url).split('/resolve/main/')[1]
  if (mode === '404') return { ok: false, status: 404, body: null }
  const body = mode === 'short' ? Buffer.alloc(8, 0x61) : payloadOf(rel)
  return {
    ok: true,
    status: 200,
    body: (async function* () {
      yield body
    })(),
  }
}

try {
  console.log('── 目录选择 ──')
  ok('DP1 空目录不算装好', denseModelReady(join(tmp, 'nope')) === false)
  const cands = [join(tmp, 'dense-model'), join(tmp, 'models', 'bge-small-zh-v1.5')]
  ok('DP2 优先 bge-small-zh-v1.5 那条', pickDenseDir(cands) === cands[1])
  ok('DP3 没有同名候选就退第一条', pickDenseDir([join(tmp, 'x'), join(tmp, 'y')]) === join(tmp, 'x'))
  ok('DP4 没有候选就空串', pickDenseDir([]) === '')

  console.log('\n── 下载与落地 ──')
  const dir = join(tmp, 'models', 'bge-small-zh-v1.5')
  const first = await provisionDense({ dir })
  ok('DP5 首次五个文件全下齐', first.ok === true && denseModelReady(dir) === true, `bytes=${first.bytes}`)
  const left = readdirSync(dir).filter((f) => f.endsWith('.part'))
  ok('DP6 不留 .part 半截文件', left.length === 0)
  const onnx = statSync(join(dir, 'onnx', 'model_quantized.onnx')).size
  ok('DP7 onnx 落在 onnx/ 子目录（transformers.js 约定）', onnx === DENSE_FILES['onnx/model_quantized.onnx'].min)

  const before = calls.length
  const second = await provisionDense({ dir })
  ok('DP8 已装好时第二次直接 skipped、不再发请求', second.skipped === true && calls.length === before)

  console.log('\n── 失败路径 ──')
  const half = join(tmp, 'half')
  mode = 'short'
  const short = await provisionDense({ dir: half })
  ok(
    'DP9 半截正文 → ok:false 且点名太小',
    short.ok === false && /太小/.test(short.reason ?? ''),
    short.reason ?? ''
  )
  mode = '404'
  const bad = await provisionDense({ dir: join(tmp, 'http') })
  ok('DP10 HTTP 404 → ok:false 且带状态码', bad.ok === false && /HTTP 404/.test(bad.reason ?? ''), bad.reason ?? '')
  ok('DP11 没目录时给 no-dense-dir，不抛', (await provisionDense({ candidates: [] })).reason === 'no-dense-dir')

  // 可重入：把最后一个文件删掉再补，只补那一个
  const again = join(tmp, 'resume')
  writeFileSync(join(tmp, 'placeholder'), '')
  mkdirSync(join(again, 'onnx'), { recursive: true })
  for (const rel of Object.keys(DENSE_FILES)) {
    if (rel === 'onnx/model_quantized.onnx') continue
    writeFileSync(join(again, rel), payloadOf(rel))
  }
  mode = 'ok'
  calls = []
  const resumed = await provisionDense({ dir: again })
  ok(
    'DP12 可重入：只补缺的那一个',
    resumed.ok === true && calls.length === 1 && calls[0].endsWith('onnx/model_quantized.onnx'),
    `calls=${calls.length}`
  )

  console.log('\n── 引擎侧入口 ──')
  const Meow = await import('../vendor/meow-memory/lib/index.js')
  ok('DP13 引擎导出 denseReset（补完模型不用重启）', typeof Meow.denseReset === 'function')
  const s0 = Meow.denseStatus().state
  const reset = Meow.denseReset()
  const s1 = Meow.denseStatus().state
  ok(
    'DP14 只有 off 才允许重试（其余状态原样）',
    s0 === 'off' ? s1 === 'unloaded' : reset === false && s1 === s0,
    `${s0} → ${s1}`
  )
  assert.equal(typeof Meow.denseStatus().modelDirs?.length, 'number')
  ok('DP15 候选目录清单可读（产品承诺：零配置能看见去哪儿找）', Meow.denseStatus().modelDirs.length > 0)
} finally {
  globalThis.fetch = realFetch
}

console.log(fail === 0 ? `\nALL PASS · probe-dense-provision ${pass}/${pass + fail}` : `\nFAILED ${fail} · ${pass}/${pass + fail}`)
process.exit(fail === 0 ? 0 : 1)
