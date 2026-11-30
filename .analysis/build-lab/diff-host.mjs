import { readFileSync } from 'node:fs'
const orig = readFileSync('D:\\dsh-home\\profiles\\desktop\\node_modules\\meow-memory\\lib\\index.js', 'utf8').split('\n')
const mine = readFileSync('out/index.a.js', 'utf8').split('\n')
for (let i = 0; i < Math.max(orig.length, mine.length); i++) {
  if (orig[i] !== mine[i]) {
    console.log(`line ${i + 1}`)
    console.log('  ORIG:', JSON.stringify(orig[i]).slice(0, 300))
    console.log('  MINE:', JSON.stringify(mine[i]).slice(0, 300))
  }
}
console.log('bytes orig', Buffer.byteLength(orig.join('\n')), 'mine', Buffer.byteLength(mine.join('\n')))
