import * as esbuild from 'esbuild'
import { readFileSync, writeFileSync } from 'node:fs'

const r = await esbuild.build({
  entryPoints: ['src/client.ts'],
  bundle: true,
  platform: 'browser',
  format: 'cjs',
  target: 'es2020',
  external: ['react'],
  write: false,
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'warning',
})
const mine = r.outputFiles[0].text.replace(/\r\n/g, '\n')
writeFileSync('out/client.raw.js', mine, 'utf8')

const orig = readFileSync('D:\\dsh-home\\profiles\\desktop\\node_modules\\meow-memory\\lib\\client.js', 'utf8').replace(/\r\n/g, '\n')
const ol = orig.split('\n'), ml = mine.split('\n')
console.log('orig', ol.length, 'L')
console.log('mine', ml.length, 'L')
console.log('--- mine head 3 ---'); console.log(ml.slice(0, 3).join('\n'))
console.log('--- orig head 8 ---'); console.log(ol.slice(0, 8).join('\n'))
// 尝试在 orig 里找 mine 的第一行，判断偏移
const anchor = ml[0]
const idx = ol.indexOf(anchor)
console.log('anchor line index in orig:', idx)
if (idx >= 0) {
  let diff = 0, first = -1
  for (let i = 0; i < ml.length; i++) {
    if (ol[idx + i] !== ml[i]) { diff++; if (first < 0) first = i }
  }
  console.log('differing lines vs aligned region:', diff, first >= 0 ? `first at mine line ${first + 1}` : '')
  if (first >= 0) {
    console.log('  ORIG:', JSON.stringify(ol[idx + first]).slice(0, 240))
    console.log('  MINE:', JSON.stringify(ml[first]).slice(0, 240))
  }
}
