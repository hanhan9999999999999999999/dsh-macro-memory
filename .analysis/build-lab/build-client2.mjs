import * as esbuild from 'esbuild'
import { readFileSync, writeFileSync } from 'node:fs'

const HEAD = `window.__ModuleLoader__.load({
  id: "meow-memory",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
"use strict";
`
const FOOT = `    return module.exports;
  }
});
`

await esbuild.build({
  entryPoints: ['src/client.ts'],
  bundle: true,
  platform: 'browser',
  format: 'cjs',
  target: 'es2020',
  external: ['react'],
  outfile: 'out/client.body.js',
  sourcemap: 'external',
  sourcesContent: true,
  legalComments: 'none',
  logLevel: 'warning',
})

const js = readFileSync('out/client.body.js', 'utf8').replace(/\r\n/g, '\n').replace(/\n$/, '')
const map = readFileSync('out/client.body.js.map', 'utf8').replace(/\r\n/g, '\n')

const built = HEAD + js + '\n' + FOOT + '//# sourceMappingURL=client.js.map\n'
writeFileSync('out/client.js', built, 'utf8')
writeFileSync('out/client.js.map', map, 'utf8')

const orig = readFileSync('D:\\dsh-home\\profiles\\desktop\\node_modules\\meow-memory\\lib\\client.js', 'utf8').replace(/\r\n/g, '\n')
const origMap = readFileSync('D:\\dsh-home\\profiles\\desktop\\node_modules\\meow-memory\\lib\\client.js.map', 'utf8').replace(/\r\n/g, '\n')

const ol = orig.split('\n'), bl = built.split('\n')
let diff = 0, firstDiff = -1
for (let i = 0; i < Math.max(ol.length, bl.length); i++) if (ol[i] !== bl[i]) { diff++; if (firstDiff < 0) firstDiff = i }
console.log('client.js  identical:', orig === built, '| orig', ol.length, 'L', Buffer.byteLength(orig), 'B | mine', bl.length, 'L', Buffer.byteLength(built), 'B | diffLines', diff, firstDiff >= 0 ? `first@${firstDiff + 1}` : '')
if (firstDiff >= 0) {
  console.log('  ORIG:', JSON.stringify(ol[firstDiff]).slice(0, 200))
  console.log('  MINE:', JSON.stringify(bl[firstDiff]).slice(0, 200))
}
console.log('client.js.map identical:', origMap === map, '| orig', Buffer.byteLength(origMap), 'B | mine', Buffer.byteLength(map), 'B')
if (origMap !== map) {
  const om = JSON.parse(origMap), nm = JSON.parse(map)
  console.log('  sources equal:', JSON.stringify(om.sources) === JSON.stringify(nm.sources))
  console.log('  mappings equal:', om.mappings === nm.mappings, '| len', om.mappings.length, 'vs', nm.mappings.length)
}
