import { readFileSync } from 'node:fs'
const o = readFileSync('D:\\dsh-home\\profiles\\desktop\\node_modules\\meow-memory\\lib\\index.js', 'utf8').split('\n')
const n = readFileSync('out/verify/index.js', 'utf8').split('\n')
console.log('lines', o.length, n.length, '| bytes', Buffer.byteLength(o.join('\n')), Buffer.byteLength(n.join('\n')))
let shown = 0
for (let i = 0, j = 0; i < o.length || j < n.length; i++, j++) {
  if (o[i] !== n[j]) {
    console.log(`--- line ${i + 1}`)
    console.log('  ORIG:', JSON.stringify(o[i]).slice(0, 300))
    console.log('  NEW :', JSON.stringify(n[j]).slice(0, 300))
    if (++shown >= 6) break
  }
}
