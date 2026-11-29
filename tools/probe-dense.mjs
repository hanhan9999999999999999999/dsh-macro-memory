#!/usr/bin/env node
// [2026-11-29] 稠密通道的探针：判断「模型能不能加载」「中文换说法能不能被救回来」
// 「英文会不会被误伤」这三件事，一次跑完。
//
// 它只读不写：不建库、不改配置、不落缓存（除了引擎自己的向量缓存）。
//
// 用法：
//   node tools/probe-dense.mjs                       # 用 MEOW_VEC_MODEL_DIR 或家目录默认路径
//   node tools/probe-dense.mjs --dir=<模型目录>       # 显式指定
//   node tools/probe-dense.mjs --expect=off          # 只验证「没装模型时静默回退」
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const here = fileURLToPath(new URL('.', import.meta.url))
const require = createRequire(import.meta.url)
const args = process.argv.slice(2)
const flag = (name, dflt) => {
  const hit = args.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))
  if (!hit) return dflt
  const eq = hit.indexOf('=')
  return eq < 0 ? true : hit.slice(eq + 1)
}

const expect = String(flag('expect', 'ready'))
const dir = String(flag('dir', process.env.MEOW_VEC_MODEL_DIR || join(process.env.MEOW_MEMORY_HOME || '.dsh-meow', 'models', 'bge-small-zh-v1.5')))
if (String(flag('dir', '')) !== '') process.env.MEOW_VEC_MODEL_DIR = dir
else if (existsSync(join(dir, 'onnx', 'model_quantized.onnx'))) process.env.MEOW_VEC_MODEL_DIR = dir

const Meow = require(join(here, '..', 'vendor', 'meow-memory', 'lib', 'index.js'))
const ok = []
const bad = []
const check = (name, pass, detail) => {
  ;(pass ? ok : bad).push(`${name}${detail ? ` —— ${detail}` : ''}`)
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` —— ${detail}` : ''}`)
}

const st0 = Meow.denseStatus()
console.log(`模型目录 ${dir}`)
console.log(`启动时 state=${st0.state}${st0.err ? ` err=${st0.err}` : ''}`)

const DOCS = [
  { id: 'a', title: '', content: '主人: 作息调过来了，现在十二点半睡。', keywords: [] },
  { id: 'b', title: '', content: '主人: 我咖啡一天两杯，早上和下午三点。', keywords: [] },
  { id: 'c', title: '', content: '主人: 我写了个截图的小工具，用 Electron 做的。', keywords: [] },
  { id: 'd', title: '', content: '主人: 一般两点多，有时候三点。', keywords: [] },
]

const warm = await Meow.denseWarm(DOCS, {})
const st = Meow.denseStatus()
console.log(`预热 ${JSON.stringify({ state: warm.state, embedded: warm.embedded, cached: warm.cached, model: st.model, dim: st.dim })}`)

if (expect === 'off') {
  check('没装模型时静默回退', st.state !== 'ready', `state=${st.state}`)
  check('词法照常工作', Meow.search('咖啡', DOCS, { k: 4 }).length > 0)
  console.log(`\n结果：${bad.length === 0 ? 'ALL PASS' : `${bad.length} FAIL`}`)
  process.exit(bad.length === 0 ? 0 : 1)
}

check('模型就绪', st.state === 'ready', `state=${st.state}${st.err ? ` err=${st.err}` : ''}`)
check('维度 512（bge-small-zh-v1.5）', st.dim === 512, `dim=${st.dim}`)

// 中文：词法完全接不住（二元组不重合），稠密应该救回来。
const lexicalMiss = Meow.search('现在几点睡', DOCS, { k: 4 })
const rescued = await Meow.searchHybrid('现在几点睡', DOCS, { k: 4 })
check('中文换说法：词法空手', lexicalMiss.length === 0, `词法 ${lexicalMiss.length} 条`)
check('中文换说法：稠密兜底命中 a', rescued.length > 0 && String(rescued[0].id) === 'a', `混合 ${rescued.map((h) => h.id).join(',') || '空'}`)

// 英文：语言门必须让它与纯词法逐位相同（LoCoMo 上 dense 是净负）。
const lexEn = Meow.search('coffee', DOCS, { k: 4 })
const hybEn = await Meow.searchHybrid('coffee', DOCS, { k: 4 })
check(
  '英文问句不走稠密（语言门）',
  lexEn.length === hybEn.length && lexEn.every((h, i) => String(h.id) === String(hybEn[i].id)),
  `词法 ${lexEn.map((h) => h.id).join(',')} / 混合 ${hybEn.map((h) => h.id).join(',')}`,
)

console.log(`\n结果：${bad.length === 0 ? 'ALL PASS' : `${bad.length} FAIL`}`)
process.exit(bad.length === 0 ? 0 : 1)
