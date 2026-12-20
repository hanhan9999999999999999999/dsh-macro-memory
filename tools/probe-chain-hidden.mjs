#!/usr/bin/env node
// 取代链的另一半：接手它的那条如果是别人的 private 记忆，链不许说「被删了」。
//
// 为什么单开一支：`chain.js` 的 `mine` 有三种状态（exact / absent / ambiguous），但
// 「可见集里查不到」有两种完全不同的原因——真的不在了，还是它藏在别人的 private 里。
// 前者让人去重写，后者让人别照着前缀改（改也可能改错），两种建议相反，混成一句就是假话。
import { root } from './_root.mjs'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const tmpHome = mkdtempSync(join(tmpdir(), 'macro-chain-hidden-home-'))
process.env.DSH_HOME = tmpHome
const ws = mkdtempSync(join(tmpdir(), 'macro-chain-hidden-ws-'))
process.on('exit', () => {
  try { rmSync(tmpHome, { recursive: true, force: true }) } catch {}
  try { rmSync(ws, { recursive: true, force: true }) } catch {}
})

const meow = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
const chain = await import(pathToFileURL(join(root, 'lib', 'macro', 'chain.js')).href)
const { buildWhy } = await import(pathToFileURL(join(root, 'lib', 'macro', 'why.js')).href)

let pass = 0
let fail = 0
function check(label, ok, extra) {
  if (ok) {
    pass += 1
    console.log(`PASS  ${label}${extra === undefined ? '' : `  ${extra}`}`)
  } else {
    fail += 1
    console.log(`FAIL  ${label}${extra === undefined ? '' : `  ${extra}`}`)
  }
}
const clip = (s, n = 180) => String(s ?? '').replace(/\s+/g, ' ').slice(0, n)

const DIR = '.dsh-meow-chain-hidden'
const db = meow.getDb(ws, DIR)
const OLD_ID = 'chnhid01-1111-2222-3333-444444444444'
const NEW_ID = 'chnhid02-1111-2222-3333-444444444444'
const HEAD = '接手者正文开头：这条是别人的私事'

db.insert({
  id: OLD_ID,
  level: 'fact',
  title: '旧结论',
  content: `旧结论正文。\n（已被取代：${NEW_ID.slice(0, 8)}「${HEAD}」, 2026-12-13）`,
  project: '探针链私事',
  keywords: ['链', '私事'],
  importance: 2,
  status: 'stale',
  created_at: Date.parse('2026-01-01T00:00:00.000Z'),
})
db.insert({
  id: NEW_ID,
  level: 'fact',
  title: '新结论',
  content: `${HEAD}，不该被别的 agent 看见。`,
  project: '探针链私事',
  keywords: ['链', '私事'],
  importance: 2,
  status: 'active',
  created_at: Date.parse('2026-01-01T00:05:00.000Z'),
})

const open = chain.successionOf({ workspace: ws, dir: DIR, id: OLD_ID })
check('CH1 不带隐藏集时认出接手者（exact）', open.mine?.state === 'exact' && open.mine?.hits === 1, JSON.stringify(open.mine))

const hidden = new Set([NEW_ID.slice(0, 8)])
const blind = chain.successionOf({ workspace: ws, dir: DIR, id: OLD_ID, hidden })
check('CH2 接手者在隐藏集里 → 状态是 hidden，不是 absent', blind.mine?.state === 'hidden', JSON.stringify(blind.mine))

const noteOpen = chain.successionNote({ workspace: ws, dir: DIR, id: OLD_ID })
const noteBlind = chain.successionNote({ workspace: ws, dir: DIR, id: OLD_ID, hidden })
check(
  'CH3 回执说「是别人的 private」，不说「被删了或搬走了」',
  noteBlind.includes('private') && !noteBlind.includes('不在库里') && noteOpen.includes('已被'),
  clip(noteBlind),
)

// [local-patch 2026-12-16 P365] 生产环境的 hidden 集合装的是完整 id，不是 8 位前缀。
// 之前 isHiddenId 只做 s.startsWith(h)（短前缀 → 长隐藏 id 永远 false），会把 private 接手者说成缺席。
const fullHidden = new Set([NEW_ID])
const fullBlind = chain.successionOf({ workspace: ws, dir: DIR, id: OLD_ID, hidden: fullHidden })
check(
  'CH4 隐藏集是完整 id 时也认出接手者是 hidden（不是 absent）',
  fullBlind.mine?.state === 'hidden',
  JSON.stringify(fullBlind.mine),
)
const fullNote = chain.successionNote({ workspace: ws, dir: DIR, id: OLD_ID, hidden: fullHidden })
check(
  'CH5 隐藏集是完整 id 时回执仍说 private，不说被删/搬走',
  fullNote.includes('private') && !fullNote.includes('不在库里'),
  clip(fullNote),
)

// [local-patch 2026-12-16 P369] P361 起取代句写的是全库唯一短前缀（可能长于 8 位、带连字符）。
// chain.js 之前按 [0-9a-z]{4,} 解析、按前 8 位比对：含连字符的前缀被截回 8 位，开头也读丢，
// 同头兄弟条会被判成 ambiguous；标记指向甲时还会被算到乙的「接手过」里。
const P369_HEAD = 'P369 两条同头新条。'
const P369_A = '0mp369aa-11111111111111111111111111111111'
const P369_B = '0mp369aa-22222222222222222222222222222222'
const P369_OLD = '0mp369cc-33333333333333333333333333333333'
const P369_D1 = '0mp369dd-44444444444444444444444444444444'
const P369_D2 = '0mp369dd-55555555555555555555555555555555'
const p369Mark = (id8, head = P369_HEAD, day = '2026-12-16') => `（已被取代：${id8}「${head}」，${day}）`
db.insert({
  id: P369_A, level: 'fact', title: 'P369 甲', content: P369_HEAD, project: '探针链369',
  keywords: ['链369'], importance: 1, status: 'active', created_at: 1765756801000,
})
db.insert({
  id: P369_B, level: 'fact', title: 'P369 乙', content: P369_HEAD, project: '探针链369',
  keywords: ['链369'], importance: 1, status: 'active', created_at: 1765756802000,
})
for (const [id, content, created] of [
  [P369_OLD, `P369 旧条正文。\n${p369Mark('0mp369aa-1')}`, 1765756803000],
  [P369_D1, `P369 旧条一。\n${p369Mark('0mp369aa-1')}`, 1765756804000],
  [P369_D2, `P369 旧条二。\n${p369Mark('0mp369aa-1')}`, 1765756805000],
]) {
  db.insert({
    id, level: 'fact', title: 'P369 旧', content, project: '探针链369',
    keywords: ['链369'], importance: 1, status: 'stale', created_at: created,
  })
}
const parsed369 = chain.supersededBy(`开头\n${p369Mark('0mp369aa-1')}`)
check(
  'P369a 含连字符的唯短前缀与开头完整解析',
  parsed369?.id8 === '0mp369aa-1' && parsed369?.head === P369_HEAD && parsed369?.day === '2026-12-16',
  JSON.stringify(parsed369),
)
check(
  'P369b 前缀命中数按实际前缀算：唯短前缀只中一条，8 位前缀中两条',
  chain.prefixState([P369_A, P369_B], '0mp369aa-1') === 1 &&
    chain.prefixState([P369_A, P369_B], '0mp369aa-2') === 1 &&
    chain.prefixState([P369_A, P369_B], '0mp369aa') === 2,
  `${chain.prefixState([P369_A, P369_B], '0mp369aa-1')}/${chain.prefixState([P369_A, P369_B], '0mp369aa-2')}/${chain.prefixState([P369_A, P369_B], '0mp369aa')}`,
)
const ch369 = chain.successionOf({ workspace: ws, dir: DIR, id: P369_OLD })
check(
  'P369c 唯短前缀指向同头双条中的一条，仍能解析为 exact',
  ch369.mine?.state === 'exact' && ch369.mine?.id8 === '0mp369aa-1' && ch369.mine?.head === P369_HEAD,
  JSON.stringify(ch369.mine),
)
const ch369B = chain.successionOf({ workspace: ws, dir: DIR, id: P369_B })
check(
  'P369d 取代标记只指向甲时，不把三条旧条算到乙头上',
  ch369B.killed.length === 0,
  JSON.stringify(ch369B.killed.slice(0, 2)),
)
const note369 = chain.successionNote({ workspace: ws, dir: DIR, id: P369_OLD })
check(
  'P369e 回执用唯短前缀点名接手者，不再说认不出',
  note369.includes('已被人接手：0mp369aa-1') && note369.includes(P369_HEAD) && !note369.includes('认不出'),
  clip(note369),
)
const ch369A = chain.successionOf({ workspace: ws, dir: DIR, id: P369_A })
const note369A = chain.successionNote({ workspace: ws, dir: DIR, id: P369_A })
check(
  'P369f 接手过的旧条同前缀撞车时，回执两条都印唯短前缀',
  ch369A.killed.length === 3 &&
    note369A.includes('0mp369dd-4') &&
    note369A.includes('0mp369dd-5') &&
    !note369A.includes('fact 0mp369dd（'),
  `${ch369A.killed.length}|${clip(note369A, 240)}`,
)
check(
  'P369g 同前缀兄弟条的 selfHits 按前 8 位计，回执提示按开头核对',
  ch369A.selfHits === 2 &&
    note369A.includes('库里还有 1 条 id 前 8 位也是 0mp369aa') &&
    note369A.includes('按开头核对过'),
  `selfHits=${ch369A.selfHits}|${clip(note369A, 260)}`,
)

// [P685] 旧八位取代标记碰巧与一条公开条目同前缀时，隐藏的接手者仍须认作 hidden；
// 可见条目只有开头与标记相符才是接手者，不能仅因它是唯一「看得见的同前缀行」就被点名。
const P685_HEAD = 'P685 私密接手结论'
const P685_HID = '0mp685aa-11111111111111111111111111111111'
const P685_VIS = '0mp685aa-99999999999999999999999999999999'
const P685_OLD = '0mp685bb-11111111111111111111111111111111'
const P685_BASE = { level: 'fact', title: 'P685', project: '探针链685', keywords: ['链685'], importance: 1, status: 'active' }
db.insert({ ...P685_BASE, id: P685_HID, content: `${P685_HEAD}，藏在别人的私事里。`, created_at: 1765756811000 })
db.insert({ ...P685_BASE, id: P685_VIS, title: 'P685 无关公开条目', content: '旧的结论：这是另一件事，和私密接手结论没有关系。', created_at: 1765756812000 })
db.insert({
  ...P685_BASE, id: P685_OLD, title: 'P685 旧结论', status: 'stale',
  content: `旧的结论：退位前的正文。\n${p369Mark('0mp685aa', P685_HEAD, '2026-12-20')}`, created_at: 1765756813000,
})
const p685Hidden = new Set([P685_HID])
const ch685 = chain.successionOf({ workspace: ws, dir: DIR, id: P685_OLD, hidden: p685Hidden })
check('P685a 隐藏接手者与无关公开条目同前缀 → hidden，不把公开条目认作接手者', ch685.mine?.state === 'hidden' && ch685.mine?.short === '' && ch685.mine?.level === '', JSON.stringify(ch685.mine))
const note685 = chain.successionNote({ workspace: ws, dir: DIR, id: P685_OLD, hidden: p685Hidden })
check('P685b 回执提示 private，且不点名同前缀的公开条目', note685.includes('private') && !note685.includes('已被人接手') && !note685.includes('0mp685aa-9'), clip(note685))
const why685 = buildWhy({ workspace: ws, dir: DIR, id: P685_OLD, hidden: p685Hidden })
const chain685Text = why685.slice(why685.indexOf('### 取代链'), why685.indexOf('### 同题冲突'))
check('P685c 来源解释的取代链同样不误认公开条目', chain685Text.includes('private') && !chain685Text.includes('已被人接手') && !chain685Text.includes('0mp685aa-9'), clip(chain685Text))
const ch685Open = chain.successionOf({ workspace: ws, dir: DIR, id: P685_OLD })
check('P685d 正对照：同前缀且开头可区分时仍认出实际接手者', ch685Open.mine?.state === 'exact' && ch685Open.mine?.short === '0mp685aa-1', JSON.stringify(ch685Open.mine))

// 隐藏与公开两条开头都相符时，唯一可确定的是「无法归因」，不能任选可见的那一条。
const P685_HID2 = '0mp685dd-11111111111111111111111111111111'
const P685_VIS2 = '0mp685dd-99999999999999999999999999999999'
const P685_OLD2 = '0mp685ee-11111111111111111111111111111111'
db.insert({ ...P685_BASE, id: P685_HID2, content: `${P685_HEAD}，私密同头。`, created_at: 1765756814000 })
db.insert({ ...P685_BASE, id: P685_VIS2, content: `${P685_HEAD}，公开同头。`, created_at: 1765756815000 })
db.insert({ ...P685_BASE, id: P685_OLD2, title: 'P685 同头旧结论', status: 'stale', content: `旧的结论：同头退位。\n${p369Mark('0mp685dd', P685_HEAD, '2026-12-20')}`, created_at: 1765756816000 })
const ch685Ambig = chain.successionOf({ workspace: ws, dir: DIR, id: P685_OLD2, hidden: new Set([P685_HID2]) })
check('P685e 隐藏与公开同前缀且开头都相符 → ambiguous，不归因给公开条', ch685Ambig.mine?.state === 'ambiguous' && ch685Ambig.mine?.short === '', JSON.stringify(ch685Ambig.mine))
const ch685VisOnly = chain.successionOf({ workspace: ws, dir: DIR, id: P685_OLD, hidden: new Set([P685_VIS]) })
check('P685f 正对照：按开头消歧后只剩一条可见接手者时仍认作 exact', ch685VisOnly.mine?.state === 'exact' && ch685VisOnly.mine?.short === '0mp685aa-1', JSON.stringify(ch685VisOnly.mine))

// [P712] P539 的短前缀防探测必须与 P685 的整库碰撞归因同时成立：猜测不足 8 位时，隐藏行不参与结论。
const P712_HEAD = 'P712 私密接手结论'
const P712_BASE = { level: 'fact', title: 'P712', project: '探针链712', keywords: ['链712'], importance: 1, status: 'active' }
const p712Mark = (id8, head = P712_HEAD) => `旧的结论。\n（已被取代：${id8}「${head}」，2026-12-20）`
const P712_HID = '0mp712hh-11111111111111111111111111111111'
const P712_OWN = '0mp712oo-11111111111111111111111111111111'
db.insert({ ...P712_BASE, id: P712_HID, content: `${P712_HEAD}，只有写它的 agent 能看。`, created_at: 1765756820000 })
db.insert({ ...P712_BASE, id: P712_OWN, title: 'P712 猜测短前缀', status: 'stale', content: p712Mark('0mp712h'), created_at: 1765756821000 })
const p712Guess = chain.successionOf({ workspace: ws, dir: DIR, id: P712_OWN, hidden: new Set([P712_HID]) })
const p712GuessNote = chain.successionNote({ workspace: ws, dir: DIR, id: P712_OWN, hidden: new Set([P712_HID]) })
check('P712a 不足 8 位的私有前缀猜测与不存在同样归 absent，不计数隐藏命中', p712Guess.mine?.state === 'absent' && p712Guess.mine?.hits === 0 && p712GuessNote.includes('不在库里') && !p712GuessNote.includes('private'), JSON.stringify(p712Guess.mine) + ' | ' + clip(p712GuessNote))

const P712_HID2 = '0mp712jj-11111111111111111111111111111111'
const P712_VIS2 = '0mp712jj-99999999999999999999999999999999'
const P712_OWN2 = '0mp712pp-11111111111111111111111111111111'
db.insert({ ...P712_BASE, id: P712_HID2, content: `${P712_HEAD}，私密同头。`, created_at: 1765756822000 })
db.insert({ ...P712_BASE, id: P712_VIS2, content: `${P712_HEAD}，公开接手。`, created_at: 1765756823000 })
db.insert({ ...P712_BASE, id: P712_OWN2, title: 'P712 可见接手者', status: 'stale', content: p712Mark('0mp712j'), created_at: 1765756824000 })
const p712Visible = chain.successionOf({ workspace: ws, dir: DIR, id: P712_OWN2, hidden: new Set([P712_HID2]) })
const p712VisibleNote = chain.successionNote({ workspace: ws, dir: DIR, id: P712_OWN2, hidden: new Set([P712_HID2]) })
check('P712b 不足 8 位时只按可见候选归因：隐藏同头不把可确认的公开接手者变成歧义', p712Visible.mine?.state === 'exact' && p712Visible.mine?.level === 'fact' && p712Visible.mine?.hits === 1 && p712VisibleNote.includes('已被人接手') && !p712VisibleNote.includes('private'), JSON.stringify(p712Visible.mine))

const P712_VIS3 = '0mp712jk-88888888888888888888888888888888'
const P712_OWN3 = '0mp712qq-11111111111111111111111111111111'
db.insert({ ...P712_BASE, id: P712_VIS3, content: `${P712_HEAD}，公开同头。`, created_at: 1765756825000 })
db.insert({ ...P712_BASE, id: P712_OWN3, title: 'P712 两个可见同前缀', status: 'stale', content: p712Mark('0mp712j'), created_at: 1765756826000 })
const p712Collision = chain.successionOf({ workspace: ws, dir: DIR, id: P712_OWN3, hidden: new Set([P712_HID2]) })
check('P712c 可见候选本身仍按碰撞归 ambiguous，不靠隐藏计数', p712Collision.mine?.state === 'ambiguous' && p712Collision.mine?.hits === 2 && p712Collision.mine?.short === '', JSON.stringify(p712Collision.mine))

meow.closeAllDbs?.()
console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILED'}  ${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
