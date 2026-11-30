import * as esbuild from 'esbuild'
import { readFileSync, writeFileSync } from 'node:fs'

const OUT = 'out'
const variant = process.argv[2] || 'a'

const configs = {
  // 猜测 A：external 通配 @deepseek-ai/*
  a: { external: ['@deepseek-ai/*'], target: 'node22', banner: false },
  // 猜测 B：显式两个包 + node22
  b: { external: ['@deepseek-ai/dsh-llm', '@deepseek-ai/schemastery'], target: 'node22', banner: false },
  // 猜测 C：platform node + target node20
  c: { external: ['@deepseek-ai/*'], target: 'node20', banner: false },
}

const c = configs[variant]
const r = await esbuild.build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  outfile: `${OUT}/index.${variant}.js`,
  platform: 'node',
  format: 'esm',
  target: c.target,
  external: c.external,
  sourcemap: true,
  legalComments: 'none',
  logLevel: 'warning',
  metafile: true,
})

const orig = readFileSync('D:\\dsh-home\\profiles\\desktop\\node_modules\\meow-memory\\lib\\index.js', 'utf8')
const mine = readFileSync(`${OUT}/index.${variant}.js`, 'utf8')
const ol = orig.split('\n'), ml = mine.split('\n')
console.log(`variant ${variant}: orig ${ol.length}L ${Buffer.byteLength(orig)}B | mine ${ml.length}L ${Buffer.byteLength(mine)}B`)
console.log('identical:', orig === mine)
console.log('first 3 mine:'); console.log(ml.slice(0, 3).join('\n'))
// 统计不同的行（按顺序对齐）
let diff = 0
for (let i = 0; i < Math.max(ol.length, ml.length); i++) if (ol[i] !== ml[i]) diff++
console.log('differing lines (positional):', diff)
