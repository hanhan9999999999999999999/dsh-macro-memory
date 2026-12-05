/**
 * 验收：归属账（PLAN-UNIVERSAL §4.1 / P1-2 / 判据 U6）。
 *
 * 检的是「几个 agent 共用一个库时，还分得清谁写的」：
 *   S1 A 写的条目，B 搜到时带 `[agent:A]`
 *   S2 自己搜到自己带 `[self]`
 *   S3 B 改 A 的条目：owner 不动，只换 last_editor（改内容≠改主人）
 *   S4 没有归属记录的老条目**不加标签**（不写「未知」那种假话）
 *   S5 scope 默认：人格/用户 → private，规矩/事实 → workspace；显式 global 标 `[global]`
 *   S6 标签只印在行首 id 上，正文里同形的 8 位串不被误标
 *   S7 归属账打不开时记忆照旧能写（归属是增强，不是前置条件）
 *   S8 别人的 private：检索里一条都看不见（连候选池都不进，不占 k）
 *   S9 别人的 private：直读被拒，且说的是「不给你看」不是「查不到」
 *   S10 自己写的 private：搜得到也读得到（隔离不是自己关自己）
 *   S11 owner 为空的 private 不误挡（0.9 之前的老条目一挡就是整库消失）
 *
 * 全部在临时目录里做，不碰真实库。
 * 用法：node tools/probe-share.mjs
 */
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'
// [0.28.1] 指针只许写临时 DSH_HOME：见 tools/_home-pointer.mjs 文件头（12-02 生产指针被污染的教训）。
import { writeHomePointer } from './_home-pointer.mjs'

const mod = (p) => import(pathToFileURL(join(root, p)).href)

let pass = 0
let fail = 0
function check(name, cond, detail = '') {
  if (cond) {
    pass += 1
    console.log(`PASS  ${name}  ${detail}`)
  } else {
    fail += 1
    console.log(`FAIL  ${name}  ${detail}`)
  }
}

const tmp = mkdtempSync(join(tmpdir(), 'macro-share-'))
const ws = join(tmp, 'ws')
const home = join(tmp, 'home')
const dataDir = join(tmp, 'data')
for (const d of [ws, home, dataDir]) mkdirSync(d, { recursive: true })

// 与 probe-core 同样的隔离：meow 的 switchHomeDir 会把全局目录指针写进 <DSH_HOME>/storages，
// 不隔离就等于改宿主的真实指针。先把指针写成「当前就是本支 home」，迁移不发生。
process.env.DSH_HOME = join(tmp, 'dsh-home')
mkdirSync(join(process.env.DSH_HOME, 'storages'), { recursive: true })
writeHomePointer(home)

const { createMacroEngine } = await mod('lib/core/engine.js')
const { createOwnerStore } = await mod('lib/core/owner.js')
const Meow = await mod('vendor/meow-memory/lib/index.js')

const eng = await createMacroEngine({ dataDir, homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
const as = (agentId) => ({ cwd: ws, agentId })

// ── S1/S2 A 写 B 读 ────────────────────────────────────────────
const KEY = '归属账炮台词'
const wrote = await eng.call(
  'memory_remember',
  { content: '归属账：这条是 codex 写的，用来验证别的 agent 读到时能看见是谁写的。', level: 'fact', keywords: [KEY, '归属账'], importance: 2, project: 'share' },
  as('codex'),
)
const idA = wrote.value?.id ?? /id\s*=\s*([0-9a-z][0-9a-z-]{5,})/.exec(wrote.text)?.[1] ?? ''
check('S0 codex 写入成功并拿到 id', idA !== '', idA)

const seenByB = await eng.call('memory_search', { query: KEY, k: 5 }, as('claude'))
check('S1 B 搜到 A 写的条目，行首带 [agent:codex]', seenByB.text.includes('[agent:codex]'), seenByB.text.split('\n').find((l) => l.includes('[agent:codex]')) ?? seenByB.text.slice(0, 160))

const seenByA = await eng.call('memory_search', { query: KEY, k: 5 }, as('codex'))
check('S2 自己搜到自己带 [self]', seenByA.text.includes('[self]'), seenByA.text.split('\n').find((l) => l.includes('[self]')) ?? seenByA.text.slice(0, 160))

// ── S3 update 不改主人 ────────────────────────────────────────
await eng.call('memory_update', { id: idA, content: '归属账：这条被 claude 改过一次，主人还是 codex。' }, as('claude'))
const db = Meow.getDb(ws, '.dsh-meow')
const store = createOwnerStore(db)
const row = store.ownersOf([idA]).get(idA)
check('S3 改内容后 owner 仍是 codex', row?.owner === 'codex', String(row?.owner))
check('S3 last_editor 换成 claude', row?.last_editor === 'claude', String(row?.last_editor))

// ── S5 scope 默认与显式 ──────────────────────────────────────
const soul = await eng.call('memory_remember', { content: '归属账：人格层的私事，默认该是 private。', level: 'soul', project: 'share', keywords: [KEY], importance: 2 }, as('codex'))
const idSoul = soul.value?.id ?? /id\s*=\s*([0-9a-z][0-9a-z-]{5,})/.exec(soul.text)?.[1] ?? ''
const rules = await eng.call('memory_remember', { content: '归属账：规矩是工作区的，默认 workspace。', level: 'rules', project: 'share', keywords: [KEY], importance: 2 }, as('codex'))
const idRules = rules.value?.id ?? /id\s*=\s*([0-9a-z][0-9a-z-]{5,})/.exec(rules.text)?.[1] ?? ''
const glob = await eng.call('memory_remember', { content: '归属账：这条显式声明给所有 agent 看。', level: 'fact', project: 'share', scope: 'global', keywords: [KEY], importance: 2 }, as('codex'))
const idGlob = glob.value?.id ?? /id\s*=\s*([0-9a-z][0-9a-z-]{5,})/.exec(glob.text)?.[1] ?? ''

// ── S12 回执印的必须是完整 id（36 ms 窗口那次真 bug 的判据）────
// 只印前 8 位时，同一毫秒里连写的两条 id 前缀一模一样；探针再从回执里捞 id，
// 就会把两条当成同一条，owner 表互相覆盖——0.9.0 之前 Linux CI 上真发生过
// （probe-share S5 把 soul/rules 读成 global，probe-rrf Q4/Q6 同源）。
// docs/INTERNAL.md 9.292 记着这件事。这条判据盯住「回执够不够长」，
// 让人以后再想 `.slice(0, 8)` 时先被这里拦一次。
const fullId = /id\s*=\s*([0-9a-z][0-9a-z-]{5,})/.exec(soul.text)?.[1] ?? ''
check('S12 回执印的是完整 id，不是 8 位前缀', fullId.includes('-') && fullId.length >= 16, fullId || '(回执里没找到 id=)')

const rows = store.ownersOf([idSoul, idRules, idGlob])
check('S5 soul 默认 private', rows.get(idSoul)?.scope === 'private', String(rows.get(idSoul)?.scope))
check('S5 rules 默认 workspace', rows.get(idRules)?.scope === 'workspace', String(rows.get(idRules)?.scope))
check('S5 显式 global 生效', rows.get(idGlob)?.scope === 'global', String(rows.get(idGlob)?.scope))
const globalSeen = await eng.call('memory_search', { query: '显式声明给所有 agent', k: 5 }, as('claude'))
check('S5 global 条目在别人那儿标 [global]', globalSeen.text.includes('[global]'), globalSeen.text.split('\n').find((l) => l.includes('[global]')) ?? globalSeen.text.slice(0, 160))

// ── S4 没有归属记录的老条目不乱标 ────────────────────────────
db.p('DELETE FROM mem_owner WHERE id = ?').run(idA)
const seenNoOwner = await eng.call('memory_search', { query: KEY, k: 5 }, as('claude'))
const lineA = seenNoOwner.text.split('\n').find((l) => l.includes(idA)) ?? ''
check('S4 删掉归属记录后那条不再有 agent 标签', lineA !== '' && !/\[agent:|\[self\]|\[global\]/.test(lineA), lineA.slice(0, 120))

// ── S6 正文里的 8 位串不被误标 ──────────────────────────────
const tricky = await eng.call(
  'memory_remember',
  { content: '归属账：正文里提到一个构建号 ab12cd34 和一个哈希 deadbeef，它们不是记忆 id。', level: 'fact', project: 'share', keywords: [KEY], importance: 1 },
  as('codex'),
)
const idTricky = tricky.value?.id ?? /id\s*=\s*([0-9a-z][0-9a-z-]{5,})/.exec(tricky.text)?.[1] ?? ''
const trickySeen = await eng.call('memory_search', { query: '构建号 ab12cd34', k: 5 }, as('claude'))
const bodies = trickySeen.text.split('\n').filter((l) => l.includes('ab12cd34'))
check('S6 正文里的 ab12cd34 后面没有跟着标签', bodies.length > 0 && bodies.every((l) => !/ab12cd34`?\[/.test(l)), bodies[0]?.slice(0, 140) ?? '没找到')
check('S6 那条自己的行首 id 仍然带标签', trickySeen.text.includes('[agent:codex]'), trickySeen.text.split('\n').find((l) => l.includes('[agent:codex]'))?.slice(0, 120) ?? '')

// ── S8–S11 可见性：别人的 private 看不见 ────────────────────
// 这一组要在 S7 之前跑：S7 会把 mem_owner 整张表 DROP 掉。
const idOf = (r) => r.value?.id ?? /id\s*=\s*([0-9a-z][0-9a-z-]{5,})/.exec(r.text)?.[1] ?? ''
const priv = await eng.call(
  'memory_remember',
  { content: '归属账：这条是 codex 的私事，别人不该看见（私有炮台词）。', level: 'fact', project: 'share', keywords: ['私有炮台词'], importance: 2, scope: 'private' },
  as('codex'),
)
const idPriv = idOf(priv)
check('S8 一条 private 写进去了', idPriv !== '', idPriv)

const privByB = await eng.call('memory_search', { query: '私有炮台词', k: 5 }, as('claude'))
check(
  'S8 别人搜不到这条 private（连候选都不占）',
  !privByB.text.includes(idPriv),
  privByB.text.split('\n').slice(0, 2).join(' | ').slice(0, 150),
)

const privBySelf = await eng.call('memory_search', { query: '私有炮台词', k: 5 }, as('codex'))
check(
  'S9 自己搜得到，并带 [self]',
  privBySelf.text.includes(idPriv) && privBySelf.text.includes('[self]'),
  privBySelf.text.split('\n').find((l) => l.includes(idPriv))?.slice(0, 130) ?? '',
)

const readByB = await eng.call('memory_read', { id: idPriv }, as('claude'))
check(
  'S9 别人直读被拒，且说的是「private 不给你看」不是「查不到」',
  /private 记忆|不给你看/.test(readByB.text) && !/在七层表里都查不到/.test(readByB.text),
  readByB.text.split('\n')[0]?.slice(0, 130) ?? '',
)

const readBySelf = await eng.call('memory_read', { id: idPriv }, as('codex'))
check(
  'S10 自己直读拿到正文（隔离不关自己）',
  readBySelf.text.includes('私有炮台词') && !/private 记忆|不给你看/.test(readBySelf.text),
  readBySelf.text.split('\n')[0]?.slice(0, 120) ?? '',
)

// S14：项目全景也是「读」，别人的 private 不能从这条侧门漏出去。
const privProject = await eng.call(
  'memory_remember',
  { content: '归属账：项目层的私事，别人也不该在项目全景里看见（项目私有炮台词）。', level: 'project', project: 'share', subcategory: 'overview', keywords: ['项目私有炮台词'], importance: 2, scope: 'private' },
  as('codex'),
)
const idPrivProject = idOf(privProject)
check('S14 一条 project 层 private 写进去了', idPrivProject !== '', idPrivProject)
const projectByB = await eng.call('memory_project', { project: 'share', budget: 0 }, as('claude'))
check(
  'S14 别人在项目全景里看不到这条 private',
  !projectByB.text.includes(idPrivProject) && !projectByB.text.includes('项目私有炮台词'),
  projectByB.text.split('\n').find((l) => l.includes('项目私有炮台词'))?.slice(0, 140) ?? projectByB.text.slice(0, 100),
)
const projectBySelf = await eng.call('memory_project', { project: 'share', budget: 0 }, as('codex'))
check(
  'S14 自己在项目全景里仍看得到（隔离不关自己）',
  projectBySelf.text.includes(idPrivProject) && projectBySelf.text.includes('项目私有炮台词'),
  projectBySelf.text.split('\n').find((l) => l.includes(idPrivProject))?.slice(0, 140) ?? projectBySelf.text.slice(0, 100),
)

// S15：why 直接查库拼来源，也要过 hidden；否则「解释来源」会变成看别人私事的后门。
const whyByB = await eng.call('memory_admin', { action: 'why', id: idPriv }, as('claude'))
check(
  'S15 别人的 private 在 why 里不出现正文，且明确说不给看',
  !whyByB.text.includes('私有炮台词') && /private|不给你看|不给看/.test(whyByB.text),
  whyByB.text.split('\n').slice(0, 2).join(' | ').slice(0, 160),
)
const whyBySelf = await eng.call('memory_admin', { action: 'why', id: idPriv }, as('codex'))
check(
  'S15 自己的 private 在 why 里仍能解释（隔离不关自己）',
  whyBySelf.text.includes('私有炮台词') && !/private 记忆|不给你看/.test(whyBySelf.text),
  whyBySelf.text.split('\n')[0]?.slice(0, 120) ?? '',
)

// owner 为空的 private：0.9 之前写的老条目没有归属记录，一挡就是「整库消失」。
db.p("INSERT OR REPLACE INTO mem_owner (id, owner, scope, visibility, level, last_editor, created_at, updated_at) VALUES (?, NULL, 'private', 'private', 'fact', NULL, ?, ?)")
  .run(idRules, Date.now(), Date.now())
const orphanSeen = await eng.call('memory_search', { query: '规矩是工作区的', k: 5 }, as('claude'))
check(
  'S11 owner 为空的 private 不误挡（老条目不该被藏）',
  orphanSeen.text.includes(idRules),
  orphanSeen.text.split('\n').find((l) => l.includes(idRules))?.slice(0, 120) ?? '',
)

// ── S7 归属账坏了也不挡写入 ─────────────────────────────────
db.db.exec('DROP TABLE mem_owner')
const stillWrites = await eng.call(
  'memory_remember',
  { content: '归属账：表被我删了，这条照样得写进去。', level: 'fact', project: 'share', keywords: [KEY], importance: 2 },
  as('codex'),
)
check('S7 mem_owner 表没了，记忆照旧写入成功', stillWrites.refused !== true && /写入|已记|✅/.test(stillWrites.text), stillWrites.text.split('\n')[0]?.slice(0, 120) ?? '')

// ── S13 8 位前缀撞车不许乱标 ──────────────────────────────────
// 同一 36 ms 窗口里连写的几条前缀一模一样。撞车时「随手取第一条」会把私事标成 [global]
// （Linux CI 上真发生过，docs/INTERNAL.md 9.292）。这里用一个独立内存库把三种情形钉死，
// 不依赖「本机跑得快不快」这种时序条件。
{
  const { tagOwners } = await mod('lib/core/owner.js')
  const mem = new DatabaseSync(':memory:')
  const ms = createOwnerStore(mem)
  const PRE = '0mwy5o7ac'
  const gid = `${PRE}-${'b'.repeat(26)}`
  ms.record(`${PRE}-${'a'.repeat(26)}`, { owner: 'codex', scope: 'private', level: 'fact' })
  ms.record(gid, { owner: 'codex', scope: 'global', level: 'fact' })
  ms.record(`0mzzzzzzz-${'c'.repeat(26)}`, { owner: 'codex', scope: 'private', level: 'fact' })
  ms.record(`0mzzzzzzz-${'d'.repeat(26)}`, { owner: 'codex', scope: 'private', level: 'fact' })

  const exact = tagOwners('`[' + gid + ']` 正文', ms, 'claude')
  check('S13 完整 id 精确命中，标的是那一条自己的 scope', exact.includes('[global]'), exact)

  const clash = tagOwners('- 0mwy5o7a（fact）正文', ms, 'claude')
  check('S13 前缀撞车且 scope 不同 → 不标（不猜、不说假话）', !/\[global\]|\[self\]|\[agent:/.test(clash), clash)

  const same = tagOwners('- 0mzzzzzzz（fact）正文', ms, 'claude')
  check(
    'S13 前缀撞车但 owner/scope 相同 → 照标，且标签在 id 后面而不是插进 id 中间',
    same.includes('0mzzzzzzz`[agent:codex]`'),
    same,
  )
}

// ── S16–S19 星图：private 不能从 recall / bridge / inspect 漏出去 ────────────
// 星图是另一条直接读库再拼文本的路：它不经过 meow 的 filterSearchable，也不经过
// memory_read 的直读守卫。这里用一个不启动 DSH 的纯过滤模块钉住出口行为。
let privacy = null
try {
  privacy = await mod('vendor/dsh-memory-nebula/lib/host/privacy.js')
} catch (err) {
  console.log(`（星图 private 过滤模块尚未实现：${err?.code || err?.message || err}）`)
}
const hidden = new Set(['0mpriv00', '0mpriv01', '0mpriv02', '0mpriv03', '0mpriv04'])
check(
  'S16 星图认得 hidden 账本：短 id 前缀与完整 id 都算隐藏',
  !!privacy &&
    privacy.hiddenOf({ visibility: { hidden } }) === hidden &&
    privacy.isHiddenId(hidden, '0mpriv00-aaaaaaaaaaaaaaaaaaaaaaaaaa') === true &&
    privacy.isHiddenId(hidden, '0mvis000-bbbbbbbbbbbbbbbbbbbbbbbbbb') === false,
  privacy ? '' : 'privacy.js 未导出 hiddenOf/isHiddenId',
)

const recallRaw = {
  query: '测试',
  scans: 2,
  scanned: 9,
  folded: 1,
  nodes: 12,
  seeds: [{ id: '0mpriv02-cccccccccccccccccccccccccc', label: '隐藏种子' }],
  hits: [
    { id: '0mpriv00-aaaaaaaaaaaaaaaaaaaaaaaaaa', uid: 'a', label: '私密甲', score: 0.9, also: [] },
    {
      id: '0mvis000-bbbbbbbbbbbbbbbbbbbbbbbbbb',
      uid: 'b',
      label: '可见乙',
      score: 0.8,
      also: ['0mpriv01-dddddddddddddddddddddddddd', '0mvis001-eeeeeeeeeeeeeeeeeeeeeeeeee'],
    },
  ],
}
const recallSafe = privacy ? privacy.filterRecallResult(recallRaw, hidden) : recallRaw
check(
  'S17 nebula_recall 的命中、种子与同题副本都过滤 private，且不误伤可见条目',
  recallSafe.hits.length === 1 &&
    recallSafe.hits[0].id === '0mvis000-bbbbbbbbbbbbbbbbbbbbbbbbbb' &&
    recallSafe.hits[0].also.length === 1 &&
    recallSafe.hits[0].also[0] === '0mvis001-eeeeeeeeeeeeeeeeeeeeeeeeee' &&
    recallSafe.seeds.length === 0 &&
    !JSON.stringify(recallSafe).includes('私密甲'),
  JSON.stringify(recallSafe.hits),
)

const bridgeRaw = {
  items: [
    { id: '0mpriv03-ffffffffffffffffffffffffffff', uid: 'f', title: '私密丙', label: '私密丙', level: 'fact', wsTitle: '工作区', why: ['同项目'] },
    { id: '0mvis002-11111111111111111111111111', uid: '1', title: '可见丁', label: '可见丁', level: 'fact', wsTitle: '工作区', why: ['同关键词'] },
  ],
  seeds: [{ id: '0mpriv03-ffffffffffffffffffffffffffff', title: '私密丙' }],
  text: '- 【事实·工作区】私密丙 —— 同项目\n- 【事实·工作区】可见丁 —— 同关键词',
  stats: { seedCount: 1, considered: 2, picked: 2, chars: 60, hops: 1 },
}
const bridgeSafe = privacy ? privacy.filterBridgeResult(bridgeRaw, hidden) : bridgeRaw
check(
  'S18 nebula_bridge 过滤 private 条目后重排正文，标题不从旧 text 漏出',
  bridgeSafe.items.length === 1 &&
    bridgeSafe.items[0].title === '可见丁' &&
    bridgeSafe.seeds.length === 0 &&
    bridgeSafe.stats.picked === 1 &&
    bridgeSafe.text.includes('可见丁') &&
    !bridgeSafe.text.includes('私密丙') &&
    !bridgeSafe.text.includes('0mpriv03'),
  bridgeSafe.text.slice(0, 120),
)

const detailHidden = privacy
  ? privacy.filterDetail({ id: '0mpriv04-22222222222222222222222222', title: '私密戊', neighbors: [] }, hidden)
  : null
const detailVisible = privacy
  ? privacy.filterDetail(
      {
        id: '0mvis003-33333333333333333333333333',
        title: '可见己',
        degree: 2,
        neighbors: [
          { id: '0mpriv04-22222222222222222222222222', label: '私密戊', type: 'same_project', weight: 0.9 },
          { id: '0mvis004-44444444444444444444444444', label: '可见庚', type: 'same_keyword', weight: 0.8 },
        ],
      },
      hidden,
    )
  : null
check(
  'S19 nebula_inspect 对 private 本条直接隐藏，可见条目的私有邻居也剔掉',
  detailHidden === null &&
    !!detailVisible &&
    detailVisible.neighbors.length === 1 &&
    detailVisible.neighbors[0].label === '可见庚' &&
    detailVisible.degree === 1,
  JSON.stringify(detailVisible),
)

// S20：纯函数对了，还得确认星图工具出口真的把 exec 里的账本接上——否则函数写得再对，
// 生产里 execute 仍是 `async execute(args = {})`，hidden 永远是 null。
const nebulaSrc = readFileSync(join(root, 'vendor', 'dsh-memory-nebula', 'lib', 'index.js'), 'utf8')
check(
  'S20 星图七条读/写口都接 exec，并在出口调用过滤函数',
  (nebulaSrc.match(/async execute\(args = \{\}, exec\)/g) || []).length >= 7 &&
    /filterRecallResult\(raw, hidden\)/.test(nebulaSrc) &&
    /filterBridgeResult\(raw, hidden\)/.test(nebulaSrc) &&
    /filterDetail\(raw, hidden\)/.test(nebulaSrc) &&
    /filterPathResult\(raw, hidden\)/.test(nebulaSrc) &&
    /filterStatsOverview\(await nebula\.overviewAsync/.test(nebulaSrc) &&
    /filterHygieneResult\(await nebula\.hygieneAsync/.test(nebulaSrc) &&
    /isHiddenId\(hidden, raw\.id\)/.test(nebulaSrc) &&
    /isHiddenId\(hidden, a\) \|\| isHiddenId\(hidden, b\)/.test(nebulaSrc),
  `execute(args, exec) 计数 ${(nebulaSrc.match(/async execute\(args = \{\}, exec\)/g) || []).length}`,
)

// S21：路径是证据链。链上有一个 private 节点时，删掉它再拼会伪造一条 A→C 的边，
// 所以整条不给，且要能区分「经过私事」与「没有关系」。
const pathRaw = {
  found: true,
  hops: 2,
  score: 0.42,
  nodes: [
    { id: '0mvis010-aaaaaaaaaaaaaaaaaaaaaaaaaa', label: '可见起点' },
    { id: '0mpriv02-cccccccccccccccccccccccccc', label: '私密中转' },
    { id: '0mvis011-bbbbbbbbbbbbbbbbbbbbbbbbbb', label: '可见终点' },
  ],
  edges: [
    { a: '0mvis010-aaaaaaaaaaaaaaaaaaaaaaaaaa', b: '0mpriv02-cccccccccccccccccccccccccc', w: 0.7, t: 'same_keyword', why: '同词' },
    { a: '0mpriv02-cccccccccccccccccccccccccc', b: '0mvis011-bbbbbbbbbbbbbbbbbbbbbbbbbb', w: 0.6, t: 'same_project', why: '同项目' },
  ],
}
const pathSafe = privacy ? privacy.filterPathResult(pathRaw, hidden) : pathRaw
const pathVisibleRaw = {
  ...pathRaw,
  nodes: [pathRaw.nodes[0], pathRaw.nodes[2]],
  edges: [{ a: pathRaw.nodes[0].id, b: pathRaw.nodes[2].id, w: 0.5, t: 'same_keyword', why: '同词' }],
}
const pathVisible = privacy ? privacy.filterPathResult(pathVisibleRaw, hidden) : pathVisibleRaw
check(
  'S21 nebula_path 的链经过 private 就整条不给（不说成没有关系），全可见的链原样返回',
  pathSafe.privateBlocked === true &&
    pathSafe.found === false &&
    pathSafe.nodes.length === 0 &&
    !JSON.stringify(pathSafe).includes('私密中转') &&
    pathVisible === pathVisibleRaw,
  JSON.stringify(pathSafe),
)

// S22：统计的枢纽榜带标题。全图计数保留，但榜单不能出现 private 条目。
const statsRaw = {
  stats: { nodes: 9, edges: 8, workspaces: 2, sessions: 3, orphans: 1, avgDegree: 1.78 },
  hubs: [
    { id: '0mpriv00-aaaaaaaaaaaaaaaaaaaaaaaaaa', label: '私密枢纽', ws: '工作区', level: 'fact', degree: 9, importance: 2 },
    { id: '0mvis012-dddddddddddddddddddddddddd', label: '可见枢纽', ws: '工作区', level: 'fact', degree: 4, importance: 2 },
  ],
}
const statsSafe = privacy ? privacy.filterStatsOverview(statsRaw, hidden) : statsRaw
check(
  'S22 nebula_stats 的枢纽榜滤掉 private，可见枢纽与全图计数都还在',
  statsSafe.hubs.length === 1 &&
    statsSafe.hubs[0].label === '可见枢纽' &&
    statsSafe.stats.nodes === 9 &&
    !JSON.stringify(statsSafe).includes('私密枢纽'),
  JSON.stringify(statsSafe.hubs),
)

// S23：体检条目带标题和 id。dup/contain 只要一端是 private，整条不列。
const hygieneRaw = {
  total: 4,
  counts: { dup: 1, contain: 1, unread: 1, thin: 1 },
  items: {
    dup: [{ a: { id: '0mpriv03-eeeeeeeeeeeeeeeeeeeeeeeeee', label: '私密甲' }, b: { id: '0mvis013-ffffffffffffffffffffffffffff', label: '可见甲' }, sim: 0.9 }],
    contain: [{ id: '0mvis014-11111111111111111111111111', label: '可见乙', other: '0mpriv04-22222222222222222222222222', otherLabel: '私密乙' }],
    unread: [{ id: '0mpriv02-cccccccccccccccccccccccccc', label: '私密丙' }],
    thin: [{ id: '0mvis015-33333333333333333333333333', label: '可见丙', degree: 1, avg: 0.2 }],
  },
}
const hygieneSafe = privacy ? privacy.filterHygieneResult(hygieneRaw, hidden) : hygieneRaw
check(
  'S23 nebula_hygiene 的条目只要一端是 private 就整条不列，可见条目不动',
  hygieneSafe.items.dup.length === 0 &&
    hygieneSafe.items.contain.length === 0 &&
    hygieneSafe.items.unread.length === 0 &&
    hygieneSafe.items.thin.length === 1 &&
    hygieneSafe.items.thin[0].label === '可见丙' &&
    !JSON.stringify(hygieneSafe).includes('私密'),
  JSON.stringify(hygieneSafe.items),
)

console.log(`\n${pass} PASS / ${fail} FAIL`)
await eng.close()
process.exit(fail === 0 ? 0 : 1)
