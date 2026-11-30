// 从两个 sourcemap 精确还原源码树到 build-lab/src/，不做任何命名猜测
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'

const PLUGIN = 'D:\\dsh-home\\profiles\\desktop\\node_modules\\meow-memory\\lib'
const OUT = 'D:\\document\\DSH Memory Macro-Regulation System\\.analysis\\build-lab\\src'

const maps = ['index.js.map', 'client.js.map']
const seen = new Map() // relPath -> {content, from}
const conflicts = []

for (const m of maps) {
  const json = JSON.parse(readFileSync(join(PLUGIN, m), 'utf8'))
  json.sources.forEach((src, i) => {
    // '../src/index.ts' -> 'index.ts' ; '../src/i18n/core.ts' -> 'i18n/core.ts'
    const rel = normalize(src).replace(/^\.\.[\\/]/, '').replace(/^src[\\/]/, '').replace(/\\/g, '/')
    const content = json.sourcesContent[i]
    if (content == null) { conflicts.push(`${rel}: sourcesContent missing`); return }
    if (seen.has(rel)) {
      if (seen.get(rel).content !== content) {
        conflicts.push(`${rel}: index vs client 内容不一致`)
      }
      seen.get(rel).maps.push(m)
    } else {
      seen.set(rel, { content, maps: [m] })
    }
  })
}

for (const [rel, v] of seen) {
  const p = join(OUT, rel)
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, v.content, 'utf8')
}

console.log('wrote', seen.size, 'files to', OUT)
console.log('conflicts:', conflicts.length ? conflicts.join('\n') : 'none')
const list = [...seen.keys()].sort()
console.log(list.map(k => `${k}  [${seen.get(k).maps.join('+')}]  ${seen.get(k).content.split('\n').length}L`).join('\n'))
