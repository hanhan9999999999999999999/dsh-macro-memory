#!/usr/bin/env node
// [2026-11-29] 一条命令把中文向量模型取到插件家目录，让 dense 通道真的能用。
//
// 为什么需要它：`searchHybrid` 的稠密兜底在模型没就位时**静默回退**（这是对的——不让没装
// 模型的用户每轮都看一遍警告），于是「装了插件但中文换说法搜不到」这件事没有任何出口。
// 这个脚本就是那个出口：下完就有，不下也没有副作用。
//
// 模型选 bge-small-zh-v1.5（BAAI，512 维，量化后 24 MB）：引擎的默认搜索路径里本来就写着
// `<home>/models/bge-small-zh-v1.5`（见 `vendor/meow-memory/lib/index.js` 的 denseModelDirs），
// 下到这个位置不用配任何环境变量。
import { mkdirSync, existsSync, statSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const args = process.argv.slice(2)
const flag = (name, dflt) => {
  const hit = args.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))
  if (!hit) return dflt
  const eq = hit.indexOf('=')
  return eq < 0 ? true : hit.slice(eq + 1)
}

const REPO = 'Xenova/bge-small-zh-v1.5'
const MIRROR = String(flag('mirror', 'https://hf-mirror.com'))
const HOME = String(flag('home', process.env.MEOW_MEMORY_HOME || '.dsh-meow'))
const DIR = String(flag('dir', join(HOME, 'models', 'bge-small-zh-v1.5')))
const DRY = flag('dry', '') !== ''

// 只下 transformers.js 真正会读的那几个；model.onnx（fp32, 95 MB）不必要——默认 dtype 是 q8。
const FILES = [
  ['config.json', 716],
  ['tokenizer.json', 439125],
  ['tokenizer_config.json', 367],
  ['special_tokens_map.json', 125],
  ['onnx/model_quantized.onnx', 24010842],
]

const sizeOf = (p) => {
  try {
    return statSync(p).size
  } catch {
    return -1
  }
}

let need = 0
let got = 0
console.log(`模型 ${REPO}`)
console.log(`落点 ${DIR}`)
for (const [rel, expect] of FILES) {
  const full = join(DIR, rel)
  const have = sizeOf(full)
  const ok = have === expect
  console.log(`  ${ok ? 'OK  ' : '缺  '} ${rel}${ok ? '' : `（${have < 0 ? '不存在' : have + ' B，应为 ' + expect + ' B'}）`}`)
  if (!ok) {
    need += 1
    got += expect
  }
}
if (need === 0) {
  console.log('\n全部就位。用 `MEOW_VEC_MODEL_DIR` 指过来，或直接放在家目录（默认就会找）。')
  process.exit(0)
}
console.log(`\n需要补 ${need} 个文件，约 ${(got / 1048576).toFixed(1)} MB`)
if (DRY) {
  console.log('--dry：只检查，不下载。')
  process.exit(0)
}

mkdirSync(join(DIR, 'onnx'), { recursive: true })
// 用 curl 而不是 node:https：断点续传、重定向、代理环境变量它都现成，且这台机器上已经验证过。
const { spawnSync } = await import('node:child_process')
for (const [rel] of FILES) {
  const full = join(DIR, rel)
  mkdirSync(dirname(full), { recursive: true })
  const url = `${MIRROR}/${REPO}/resolve/main/${rel}`
  process.stdout.write(`  下载 ${rel} … `)
  const r = spawnSync('curl', ['-sL', '--fail', '-C', '-', '-o', full, url], { stdio: ['ignore', 'ignore', 'pipe'] })
  const n = sizeOf(full)
  if (r.status !== 0 || n < 0) {
    console.log(`失败（curl exit=${r.status}）`)
    if (r.stderr) console.log(String(r.stderr).trim().slice(0, 300))
    process.exit(1)
  }
  console.log(`${(n / 1048576).toFixed(1)} MB`)
}
console.log('\n完成。验证：`node tools/probe-dense.mjs`（或直接在检索里看 denseStatus().state === "ready"）。')
