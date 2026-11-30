import { readFileSync } from 'node:fs'
const p = 'D:\\document\\DSH Memory Macro-Regulation System\\.analysis\\deep\\02-dream.md'
const s = readFileSync(p, 'utf8')
const count = (re) => (s.match(re) || []).length
console.log('lines=', s.split('\n').length)
console.log('fences=', count(/^```/gm), '(should be even)')
console.log('tables=', count(/^\|---/gm))
console.log('linerefs(.ts:N)=', count(/\.ts:\d+/g))
console.log('file_refs(dream.ts)=', count(/dream\.ts:\d+/g), ' db.ts=', count(/db\.ts:\d+/g), ' index.ts=', count(/index\.ts:\d+/g))
console.log('h2=', count(/^## /gm))
for (const bad of ['TODO', 'XXX', '待补', '???', '{{', '}}']) {
  if (s.includes(bad)) console.log('LEFTOVER:', bad, s.indexOf(bad))
}
