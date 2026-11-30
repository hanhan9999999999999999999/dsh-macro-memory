import { copyFileSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'

// 1) stub 装进 node_modules，让两条产物都能解析 @deepseek-ai/dsh-llm
const stubDir = 'node_modules/@deepseek-ai/dsh-llm'
mkdirSync(stubDir, { recursive: true })
copyFileSync('stub/@deepseek-ai/dsh-llm/index.js', `${stubDir}/index.js`)
copyFileSync('stub/@deepseek-ai/dsh-llm/package.json', `${stubDir}/package.json`)

// 2) 重建产物改名 index.js
const built = readFileSync('out/index.a.js', 'utf8').replace('//# sourceMappingURL=index.a.js.map', '//# sourceMappingURL=index.js.map')
writeFileSync('out/index.js', built, 'utf8')

// 3) 原产物复制到 lab（内容不动，仅为 import 解析）
copyFileSync('D:\\dsh-home\\profiles\\desktop\\node_modules\\meow-memory\\lib\\index.js', 'out/orig-index.js')

const orig = await import('./out/orig-index.js')
const mine = await import('./out/index.js')

const schemaOf = (m) => (m.Config ?? m.config)
const pick = (m) => ({
  name: m.name,
  inject: m.inject,
  exportKeys: Object.keys(m).sort(),
  defaults: JSON.stringify(schemaOf(m) ? schemaOf(m)({}) : null),
})

const a = pick(orig), b = pick(mine)
console.log('orig:', a.name, JSON.stringify(a.inject))
console.log('mine:', b.name, JSON.stringify(b.inject))
console.log('export keys equal:', JSON.stringify(a.exportKeys) === JSON.stringify(b.exportKeys), '| count', a.exportKeys.length)
console.log('defaults equal:', a.defaults === b.defaults, '| bytes', a.defaults.length)
console.log('defaults:', a.defaults.slice(0, 600))
