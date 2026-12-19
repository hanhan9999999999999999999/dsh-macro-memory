import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

let pass = 0
const fails = []
const ok = (cond, name, extra = '') => {
  if (cond) { pass += 1; console.log('PASS ' + name) }
  else { fails.push(name); console.log('FAIL ' + name + (extra ? ' ' + extra : '')) }
}

const home = mkdtempSync(join(tmpdir(), 'probe-impc-'))
process.env.DSH_HOME = home
const ws = mkdtempSync(join(tmpdir(), 'probe-impc-ws-'))
const ws2 = mkdtempSync(join(tmpdir(), 'probe-impc-ws2-'))
const P = await import(pathToFileURL(join(root, 'lib', 'macro', 'portability.js')).href)
const M = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)

const lines = [
  JSON.stringify({ level: 'fact', content: 'P120 夹具一：状态写成 done', status: 'done', importance: 2.6 }),
  JSON.stringify({ level: 'fact', content: 'P120 夹具二：状态带尾空格', status: 'archived ', importance: 99 }),
  JSON.stringify({ level: 'fact', content: 'P120 夹具三：字段类型全不对', importance: 'abc', created_at: 'abc', keywords: 'k1,k2' }),
  JSON.stringify({ level: 'fact', id: 'p120dup-0001', content: 'P120 夹具四：同 id 第一条', importance: 3 }),
  JSON.stringify({ level: 'fact', id: 'p120dup-0001', content: 'P120 夹具四：同 id 第二条不该覆盖第一条', importance: 3 }),
]
const text = lines.join('\n') + '\n'
const dry = P.importJsonl({ workspace: ws, text, dryRun: true })
const co = dry.coerced ?? []
const why = (field, line) => co.filter((c) => c.field === field && (line === undefined || c.line === line))

ok(co.length === 7, 'I1 七处兜底全部记账（status×2 / importance×3 / keywords / created_at）', 'got ' + co.length + ' -> ' + JSON.stringify(co.map((c) => c.field)))
ok(why('status', 1).some((c) => c.used === 'active' && String(c.given) === 'done'), 'I2 status:done 说清按 active 处理', JSON.stringify(why('status')))
ok(why('status', 2).some((c) => c.used === 'archived' && c.why.includes('空白')), 'I3 status 带空白去掉后仍认得 archived', JSON.stringify(why('status', 2)))
ok(why('importance').some((c) => c.given === 2.6 && c.used === 3 && c.why.includes('不是整数')), 'I4 importance 2.6 按整数 3 写并说明', JSON.stringify(why('importance')))
ok(why('importance').some((c) => c.given === 99 && c.used === 5 && c.why.includes('1–5')), 'I5 importance 99 夹到 5 并说明', JSON.stringify(why('importance')))
ok(why('keywords', 3).length === 1 && why('created_at', 3).length === 1, 'I6 keywords / created_at 类型不对各有交代', JSON.stringify(co.filter((c) => c.line === 3)))
ok((dry.duplicates ?? []).length === 1 && dry.duplicates[0].line === 5, 'I7 同一文件里 id 重复要单独报，不混进「同 id 已存在」', JSON.stringify(dry.duplicates))

const real = P.importJsonl({ workspace: ws, text, dryRun: false, apply: dry.stamp })
const db = M.getDb(ws, '.dsh-meow')
const rows = db.db.prepare('SELECT id, status, importance, keywords, created_at, content FROM fact ORDER BY rowid').all()
const second = rows.find((r) => String(r.status) === 'archived')
ok(real.status === 'imported' && real.coerced.length === 7, 'I8 真写的回执同样带七处改写', JSON.stringify({ status: real.status, n: (real.coerced ?? []).length }))
ok(second && Number(second.importance) === 5, 'I9 尾空格那条真的进了 archived 层且重要度夹到 5', JSON.stringify(second))
const dupRow = rows.filter((r) => String(r.content).includes('P120 夹具四'))
ok(dupRow.length === 1 && String(dupRow[0].content).includes('第一条'), 'I10 同文件重复 id 只写第一条，第二条没覆盖它', JSON.stringify(dupRow.map((r) => r.content)))

const roundTrip = P.exportMemories({ workspace: ws, format: 'jsonl' })
const back = P.importJsonl({ workspace: ws2, text: roundTrip, dryRun: true })
ok((back.coerced ?? []).length === 0, 'I11 自己导出的文件再导入不该有任何改写（正对照）', JSON.stringify((back.coerced ?? []).slice(0, 3)))

const file = join(ws, 'p120-import.jsonl')
writeFileSync(file, text, 'utf8')
const out = execFileSync(process.execPath, [join(root, 'bin', 'macro-memory.mjs'), 'import', file], { cwd: ws, env: { ...process.env, DSH_HOME: home }, encoding: 'utf8' })
ok(out.includes('字段被改写：7 处') && out.includes('第 1 行 status') && out.includes('文件里同 id 重复：1 条'), 'I12 CLI 预览把改写与重复逐行印出来', out.replace(/\n/g, ' | ').slice(0, 260))

const dupMany = Array.from({ length: 8 }, (_, i) => JSON.stringify({ level: 'fact', id: 'p322dup-0001', content: `P322 重复第 ${i + 1} 条`, importance: 3 })).join('\n') + '\n'
const manyFile = join(ws, 'p322-many.jsonl')
writeFileSync(manyFile, dupMany, 'utf8')
const manyOut = execFileSync(process.execPath, [join(root, 'bin', 'macro-memory.mjs'), 'import', manyFile], { cwd: ws, env: { ...process.env, DSH_HOME: home }, encoding: 'utf8' })
const manyRows = (manyOut.match(/^    第 \d+ 行：p322dup-0001$/gm) ?? []).length
ok(manyOut.includes('文件里同 id 重复：7 条') && manyRows === 5 && manyOut.includes('另有 2 条没逐条列出'), 'P322a 同文件重复超过 5 条时列前 5 条并说明另有 2 条没列', manyOut.replace(/\n/g, ' | ').slice(-260))

const dupFive = Array.from({ length: 5 }, (_, i) => JSON.stringify({ level: 'fact', id: 'p322dup-0002', content: `P322 五条第 ${i + 1} 条`, importance: 3 })).join('\n') + '\n'
const fiveFile = join(ws, 'p322-five.jsonl')
writeFileSync(fiveFile, dupFive, 'utf8')
const fiveOut = execFileSync(process.execPath, [join(root, 'bin', 'macro-memory.mjs'), 'import', fiveFile], { cwd: ws, env: { ...process.env, DSH_HOME: home }, encoding: 'utf8' })
const fiveRows = (fiveOut.match(/^    第 \d+ 行：p322dup-0002$/gm) ?? []).length
ok(fiveOut.includes('文件里同 id 重复：4 条') && fiveRows === 4 && !fiveOut.includes('没逐条列出'), 'P322b 正对照：重复 4 条时全部逐条列出', fiveOut.replace(/\n/g, ' | ').slice(-220))

// ── P502：导入的 private 条目必须有 owner，否则藏不住 ───────────────────────
const p502Bad = [
  JSON.stringify({ level: 'fact', content: 'P502 私密但没有 owner', scope: 'private' }),
  JSON.stringify({ level: 'fact', content: 'P502 只写 visibility=private 也没有 owner', visibility: 'private' }),
].join('\n') + '\n'
const p502BadDry = P.importJsonl({ workspace: ws, text: p502Bad, dryRun: true })
ok(
  p502BadDry.status === 'invalid' && (p502BadDry.invalid ?? []).length === 2
    && (p502BadDry.invalid ?? []).every((x) => /owner/.test(String(x.why ?? ''))),
  'P502a private 条目缺 owner 时整批拒绝（scope 或 visibility 写的都算）',
  JSON.stringify({ status: p502BadDry.status, invalid: p502BadDry.invalid }),
)
const p502Good = JSON.stringify({ level: 'fact', content: 'P502 正对照：有主人的 private', scope: 'private', owner: 'p502-owner' }) + '\n'
const p502GoodDry = P.importJsonl({ workspace: ws, text: p502Good, dryRun: true })
ok(
  p502GoodDry.status === 'dry-run' && p502GoodDry.entries === 1 && (p502GoodDry.invalid ?? []).length === 0,
  'P502b 正对照：private 带合法 owner 仍可导入',
  JSON.stringify({ status: p502GoodDry.status, entries: p502GoodDry.entries, invalid: p502GoodDry.invalid }),
)

// ── P505/P658：矛盾的 scope 与 visibility 不再由 scope 静默覆盖，整批拒绝 ─────
const ws505 = mkdtempSync(join(tmpdir(), 'probe-impc-ws505-'))
const p505Text = [
  JSON.stringify({ level: 'fact', content: 'P505A scope=workspace visibility=private', scope: 'workspace', visibility: 'private', owner: 'p505-owner' }),
  JSON.stringify({ level: 'fact', content: 'P505B scope=private visibility=workspace', scope: 'private', visibility: 'workspace', owner: 'p505-owner' }),
].join('\n') + '\n'
const p505Dry = P.importJsonl({ workspace: ws505, text: p505Text, dryRun: true })
const p505Res = P.importJsonl({ workspace: ws505, text: p505Text, dryRun: false, apply: P.importStamp({ text: p505Text, dbPath: P.portableDbPath({ workspace: ws505, dir: '.dsh-meow' }) }) })
ok(
  p505Dry.status === 'invalid' && p505Dry.invalid.length === 2 && p505Dry.invalid.every((x) => /scope.*visibility|visibility.*scope/.test(String(x.why ?? '')))
    && p505Res.status === 'invalid' && p505Res.inserted === 0 && p505Res.entries === 0 && !existsSync(P.portableDbPath({ workspace: ws505, dir: '.dsh-meow' })),
  'P505/P658 矛盾的可见范围整批拒绝，即使带了合法印也不创建库或写入（不再以 scope 静默覆盖）',
  JSON.stringify({ dry: p505Dry.status, invalid: p505Dry.invalid, status: p505Res.status, inserted: p505Res.inserted, dbExists: existsSync(P.portableDbPath({ workspace: ws505, dir: '.dsh-meow' })) }),
)

for (const d of [ws, ws2, ws505, home]) { try { rmSync(d, { recursive: true, force: true }) } catch {} }
console.log(fails.length === 0 ? 'ALL PASS' : 'FAILURES: ' + fails.length)
if (fails.length !== 0) process.exitCode = 1
