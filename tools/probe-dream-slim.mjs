// [macro-memory 0.9.3 · W7 / F17] 判据：dream 收尾必须能点数「这一轮把库变重了还是变轻了」。
//
// 为什么要有这一支：旧版 dream 只会「逐轮封存」，天然**只增不减**，而留痕里记的只有
// 「封存了几条」——条数不动时字数可能已经翻倍。Anthropic 那份材料的 wiki 膨胀反例
// （203 KB 对原文 115 KB = 1.77 倍）说的就是这件事：条数看着稳，正文在长。
//
// 这一支钉四件事：
//   F0 形状：字数尺子存在、与条数尺子同一把（都只数 status='active'）、两个观测点
//   F1 收尾能算出净增减：只增不减的输入 → charsDelta > 0 且 rowsDelta >= 0
//   F2 真的变轻时是负数：把长条压短/归档 → charsDelta < 0
//   F3 回执会说这件事：grew / shrunk 两句各自取到对应文案，三语都有这两行
// 零网络、零 LLM、内存库。字数一律用**引擎自己的** dreamStoreChars（SQLite 的 LENGTH 按
// 字符算，JS 的 string.length 与中文一字对一，两者口径相同；数量用 SQL 复核一遍）。
import { readFileSync } from 'node:fs'
// 根只从 _root.mjs 取（verify「根」那一组钉着：check-all 里要读本仓的每一支都得这么写）
import { root } from './_root.mjs'
import { MemoryDb } from '../vendor/meow-memory/lib/index.js'

let pass = 0
let fail = 0
const ok = (name, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`PASS ${name}${detail === '' ? '' : ` · ${detail}`}`) }
  else { fail += 1; console.log(`FAIL ${name}${detail === '' ? '' : ` · ${detail}`}`) }
}
const ENGINE = readFileSync(new URL('../vendor/meow-memory/lib/index.js', import.meta.url), 'utf8')

/** 从引擎源码里挖出 dreamStoreChars 的实现，在测试里原样跑（而不是另抄一份尺子）。 */
function loadStoreChars() {
  const i = ENGINE.indexOf('function dreamStoreChars(db) {')
  if (i < 0) return null
  let depth = 0
  let j = ENGINE.indexOf('{', i)
  const start = j
  for (; j < ENGINE.length; j += 1) {
    if (ENGINE[j] === '{') depth += 1
    else if (ENGINE[j] === '}') {
      depth -= 1
      if (depth === 0) break
    }
  }
  const body = ENGINE.slice(start + 1, j)
  const LEVELS_SRC = (ENGINE.match(/var LEVELS = \[[^\]]*\]/) ?? [''])[0]
  // eslint-disable-next-line no-new-func
  return new Function(`${LEVELS_SRC}\nreturn function (db) {${body}}`)()
}

// ── F0 形状 ─────────────────────────────────────────────────────────────
{
  ok('F0a 字数尺子 dreamStoreChars 存在', ENGINE.includes('function dreamStoreChars(db)'))
  ok('F0b 与条数尺子同一把：都只数 status = \'active\'',
    /SUM\(LENGTH\(content\)\)[\s\S]{0,80}WHERE status = 'active'/.test(ENGINE))
  ok('F0c 开工时在同一刻取（紧跟 digest.store，隔行都会撞上别的会话写入）',
    /digest\.store = dreamStoreScale\(db\);\n[\s\S]{0,300}digest\.storeChars = dreamStoreChars\(db\);/.test(ENGINE))
  ok('F0d 收尾时再取一次并算差额',
    ENGINE.includes('plan.storeCharsEnd = charsEnd') && ENGINE.includes('plan.charsDelta = charsEnd.chars - charsBefore'))
}

const storeChars = loadStoreChars()
let seq = 0
const mk = (db, level, content, status = 'active') => {
  seq += 1
  db.p(`INSERT INTO ${level} (id, content, project, keywords, importance, status, created_at, updated_at)
        VALUES (?, ?, '全局', '[]', 2, ?, ?, ?)`).run(
    `probe${String(seq).padStart(3, '0')}${'x'.repeat(3)}`,
    content, status, 1760000000000 + seq, 1760000000000 + seq,
  )
}
const sqlChars = (db) => {
  let n = 0
  for (const lv of ['soul', 'user', 'project', 'fact', 'lesson', 'topic', 'rules']) {
    n += Number(db.p(`SELECT COALESCE(SUM(LENGTH(content)),0) AS c FROM ${lv} WHERE status='active'`).get()?.c) || 0
  }
  return n
}

// ── F1/F2 净增减能算出来（跑引擎自己的尺子）────────────────────────────
{
  const db = new MemoryDb(':memory:')
  mk(db, 'fact', '甲'.repeat(40))
  mk(db, 'fact', '乙'.repeat(40))
  const before = storeChars(db)
  mk(db, 'fact', '丙'.repeat(300))
  const after = storeChars(db)
  const charsDelta = after.chars - before.chars
  ok('F1a 只增不减的整理能算出正的字数差', charsDelta > 0, `charsDelta=${charsDelta} rows=${after.rows - before.rows}`)
  ok('F1b 尺子和 SQL 对得上（不是两把尺子）', after.chars === sqlChars(db), `engine=${after.chars} sql=${sqlChars(db)}`)
  ok('F1c 条数也一起数（两个量纲同一把尺子出）', after.rows === 3, `rows=${after.rows}`)

  db.p(`UPDATE fact SET content = ? WHERE content = ?`).run('丙'.repeat(60), '丙'.repeat(300))
  const trimmed = storeChars(db)
  ok('F2a 压短后字数是负数（跨层合计）', storeChars(db).chars - after.chars < 0, `charsDelta=${storeChars(db).chars - after.chars}`)

  db.p(`UPDATE fact SET status = 'stale' WHERE content = ?`).run('乙'.repeat(40))
  const afterArchive = storeChars(db)
  ok('F2b 归档的条目不再计入（尺子只数 active）', afterArchive.chars === 40 + 60, `chars=${afterArchive.chars}`)
  ok('F2c 归档也让条数减一', afterArchive.rows === trimmed.rows - 1, `rows=${afterArchive.rows}`)
}

// ── F3 回执会说这件事 ───────────────────────────────────────────────────
{
  ok('F3a 回执按符号分两句（grew / shrunk），不是一句话包打',
    ENGINE.includes('"dream.plan.grew"') && ENGINE.includes('"dream.plan.shrunk"'))
  for (const lang of ['zh', 'en', 'pt-br']) {
    const t = readFileSync(new URL(`../vendor/meow-memory/lib/prompts/${lang}/labels.md`, import.meta.url), 'utf8')
    ok(`F3b ${lang} 有这两行文案且带 {chars}/{rows} 两个占位`,
      /dream\.plan\.grew:[^\n]*\{chars\}[^\n]*\{rows\}/.test(t) && /dream\.plan\.shrunk:[^\n]*\{chars\}/.test(t))
  }
  ok('F3c 只在收尾那次出现（开工回执没有 storeCharsEnd，一个字都不加）',
    ENGINE.includes('digest.storeCharsEnd === void 0 ? ""'))
  ok('F3d 日志行同时印条数与字数（两个量纲并排才看得出膨胀）',
    /plan rows=\$\{plan\.rows\}[\s\S]{0,200}\$\{storeNote\}\$\{charsNote\}`;/.test(ENGINE))
}

console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILED'} · probe-dream-slim ${pass}/${pass + fail}`)
process.exit(fail === 0 ? 0 : 1)
