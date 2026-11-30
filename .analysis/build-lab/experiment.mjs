// 改动闭环实验 2：默认值在源码里有三处硬编码，必须同时改。
import * as esbuild from 'esbuild'
import { readFileSync, writeFileSync } from 'node:fs'

const PATCHES = [
  { file: /defaults\.ts$/, pairs: [['hitTopK: 2,', 'hitTopK: 3,']] },
  { file: /[\\/]index\.ts$/, pairs: [
    ['hitTopK: z.number().min(0).max(10).default(2)', 'hitTopK: z.number().min(0).max(10).default(3)'],
    ['hitTopK: c.hitTopK ?? 2,', 'hitTopK: c.hitTopK ?? 3,'],
  ] },
]

const patchPlugin = {
  name: 'in-memory-patch',
  setup(build) {
    for (const p of PATCHES) {
      build.onLoad({ filter: p.file }, (args) => {
        let src = readFileSync(args.path, 'utf8')
        for (const [from, to] of p.pairs) {
          if (!src.includes(from)) throw new Error(`anchor not found: ${from} in ${args.path}`)
          src = src.split(from).join(to)
        }
        return { contents: src, loader: 'ts' }
      })
    }
  },
}

await esbuild.build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  outfile: 'out/patched.js',
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['@deepseek-ai/*'],
  sourcemap: 'external',
  sourcesContent: true,
  legalComments: 'none',
  plugins: [patchPlugin],
  logLevel: 'warning',
})

const mod = await import(`./out/patched.js?v=${Date.now()}`)
const cfg = (mod.Config ?? mod.config)({})
console.log('schema default hitTopK =', cfg.hitTopK)
console.log('schema default titleMax =', cfg.titleMax)
const hits = Object.keys(mod).filter(k => /resolveConfig|mergeConfigLayer|CONFIG_DEFAULTS|resolveHomeDir/.test(k))
console.log('exposed helpers:', hits.join(', ') || '(none)')

// 与基线逐行 diff
const base = readFileSync('out/index.js', 'utf8').split('\n')
const patched = readFileSync('out/patched.js', 'utf8').split('\n')
let diff = 0
for (let i = 0; i < Math.max(base.length, patched.length); i++) if (base[i] !== patched[i]) diff++
console.log('bundle lines', base.length, '->', patched.length, '| differing lines', diff)
