// 只读审计：三语 prompt 包的键集/占位符/字符量对比
const fs = require('fs')
const path = require('path')
const ROOT = 'D:\\dsh-home\\profiles\\desktop\\node_modules\\meow-memory\\lib\\prompts'
const LANGS = ['zh', 'en', 'pt-br']
const SLOTS = ['system-guide','reflect','dream-header','dream-atomic','dream-topic','dream-project-summary','welcome-guide','first-create-notice','external-memory-notice','labels','tools']

function readSlot(lang, slot) {
  return fs.readFileSync(path.join(ROOT, lang, slot + '.md'), 'utf8')
    .replace(/\s+$/, '')
    .replace(/\\_/g, '_')
}
function parseKV(text) {
  const map = new Map(); let cur = null
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\s+$/, '')
    if (line.startsWith('- ')) {
      const sep = line.indexOf(': ')
      if (sep > 2) { cur = line.slice(2, sep); map.set(cur, line.slice(sep + 2)); continue }
    }
    if (cur !== null && line.startsWith('  ') && line.trim().length > 0) map.set(cur, map.get(cur) + '\n' + line.trimStart())
  }
  return map
}
function placeholders(text) {
  const s = new Set()
  for (const m of text.matchAll(/\{([A-Za-z_][A-Za-z0-9_.]*)\}/g)) s.add(m[1])
  return [...s].sort()
}

const out = []
out.push('=== 字符量（UTF-8 bytes / chars / lines）===')
const totals = {}
for (const lang of LANGS) {
  let tb = 0, tc = 0, tl = 0
  for (const slot of SLOTS) {
    const raw = fs.readFileSync(path.join(ROOT, lang, slot + '.md'), 'utf8')
    const b = Buffer.byteLength(raw, 'utf8'), c = [...raw].length, l = raw.split('\n').length - 1
    tb += b; tc += c; tl += l
    out.push(`${lang}\t${slot}\t${b}B\t${c}ch\t${l}行`)
  }
  totals[lang] = [tb, tc, tl]
  out.push(`-- ${lang} 合计: ${tb}B ${tc}ch ${tl}行`)
}
out.push('')
out.push('=== 整段槽位占位符 ===')
const ph = {}
for (const lang of LANGS) {
  for (const slot of SLOTS) {
    if (slot === 'labels' || slot === 'tools') continue
    const t = readSlot(lang, slot)
    const p = placeholders(t)
    ph[`${lang}/${slot}`] = p
    out.push(`${lang}/${slot}: ${p.length ? p.join(', ') : '（无）'}`)
  }
}
out.push('')
out.push('=== 整段槽位 zh vs 其它 占位符差异 ===')
for (const slot of SLOTS) {
  if (slot === 'labels' || slot === 'tools') continue
  const z = ph[`zh/${slot}`]
  for (const lang of ['en','pt-br']) {
    const o = ph[`${lang}/${slot}`]
    const missing = z.filter(x => !o.includes(x)), extra = o.filter(x => !z.includes(x))
    if (missing.length || extra.length) out.push(`${lang}/${slot}: 缺[${missing}] 多[${extra}]`)
  }
}
out.push('')
out.push('=== labels 键对比 ===')
const lk = {}
for (const lang of LANGS) lk[lang] = [...parseKV(readSlot(lang,'labels')).keys()]
out.push(`键数: zh=${lk.zh.length} en=${lk.en.length} pt-br=${lk['pt-br'].length}`)
for (const lang of ['en','pt-br']) {
  out.push(`${lang} 缺: ${lk.zh.filter(k=>!lk[lang].includes(k)).join(', ') || '无'}`)
  out.push(`${lang} 多: ${lk[lang].filter(k=>!lk.zh.includes(k)).join(', ') || '无'}`)
}
out.push('')
out.push('=== tools 键对比 ===')
const tk = {}
for (const lang of LANGS) tk[lang] = [...parseKV(readSlot(lang,'tools')).keys()]
out.push(`键数: zh=${tk.zh.length} en=${tk.en.length} pt-br=${tk['pt-br'].length}`)
for (const lang of ['en','pt-br']) {
  out.push(`${lang} 缺: ${tk.zh.filter(k=>!tk[lang].includes(k)).join(', ') || '无'}`)
  out.push(`${lang} 多: ${tk[lang].filter(k=>!tk.zh.includes(k)).join(', ') || '无'}`)
}
out.push('')
out.push('=== labels 值内占位符（zh 键 → 占位符） ===')
const zl = parseKV(readSlot('zh','labels'))
for (const [k,v] of zl) { const p = placeholders(v); if (p.length) out.push(`${k} -> ${p.join(', ')}`) }
out.push('')
out.push('=== tools 值内是否含 {xxx} ===')
const zt = parseKV(readSlot('zh','tools'))
for (const [k,v] of zt) { const p = placeholders(v); if (p.length) out.push(`${k} -> ${p.join(', ')}`) }
fs.writeFileSync('D:\\document\\DSH Memory Macro-Regulation System\\.analysis\\tmp\\prompts-audit.txt', out.join('\n'), 'utf8')
console.log(out.join('\n'))
