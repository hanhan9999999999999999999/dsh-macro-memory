import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { at } from './_root.mjs'

const home = mkdtempSync(join(tmpdir(), 'p561-home-'))
const scratch = mkdtempSync(join(tmpdir(), 'p561-scratch-'))
process.env.DSH_HOME = home
const { createMacroEngine } = await import(pathToFileURL(at('lib', 'core', 'engine.js')).href)
const eng = await createMacroEngine({ homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
const ws = (name) => mkdtempSync(join(scratch, `${name}-`))
let pass = 0
let fail = 0
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS ${name}`) }
  else { fail++; console.log(`FAIL ${name}  <-- ${detail}`) }
}
let pages
try { pages = await import(pathToFileURL(at('lib', 'macro', 'project-briefs.js')).href) } catch (err) { pages = { importError: String(err?.message ?? err) } }
const ready = !pages.importError
const files = (dir) => existsSync(dir) ? readdirSync(dir, { recursive: true }).map(String).sort() : []
const call = (name, args) => eng.call(name, args, { cwd: workspace })
let workspace = ws('empty')
try {
  ok('P561a 专题页模块存在', ready, pages.importError ?? '')
  if (ready) {
    const emptyList = pages.listProjectPages({ workspace })
    const emptyRead = pages.readProjectPage({ workspace, id: 'pg-missing' })
    const emptySave = pages.saveProjectPage({ workspace, project: 'P561', topic: '空库', title: '无', claims: [{ key: 'k', text: 't', cites: ['missing'] }] })
    ok('P561b 空工作区只读不建库，保存因无真实引证被拒且不落盘', emptyList.ok && emptyList.pages.length === 0 && emptyList.missing === 'no-db' && !emptyRead.ok && !emptySave.ok && files(workspace).length === 0, JSON.stringify({ emptyList, emptyRead, emptySave, files: files(workspace) }))

    workspace = ws('real')
    await eng.trust(workspace)
    await call('memory_remember', { content: '专题页引证甲：本地账本只存有界的候选经验。', level: 'fact', project: 'P561', keywords: ['候选', '账本'], scope: 'workspace', importance: 2 })
    await call('memory_remember', { content: '专题页引证乙：回滚创建新版本，不修改旧版本。', level: 'lesson', project: 'P561', keywords: ['回滚', '版本'], scope: 'workspace', importance: 2 })
    const preTable = pages.listProjectPages({ workspace })
    ok('P561c 已有记忆库但未保存过专题页时只报缺表，不创建任何旁表', preTable.ok && preTable.missing === 'no-table' && preTable.pages.length === 0, JSON.stringify(preTable))
    const ro = new DatabaseSync(join(workspace, '.dsh-meow', 'memory.db'), { readOnly: true })
    let a, b
    try {
      a = ro.prepare("SELECT id FROM fact WHERE content LIKE '专题页引证甲%'").get().id
      b = ro.prepare("SELECT id FROM lesson WHERE content LIKE '专题页引证乙%'").get().id
    } finally { ro.close() }
    await call('memory_update', { id: a, evidence_level: 'verified', evidence_ref: '复测：临时账本夹具通过' })
    const firstClaims = [{ key: '回滚方式', text: '回滚追加新版本，旧版本保持不可变。', cites: [b] }, { key: '候选边界', text: '候选先待审，人工明确接受才写正式库。', cites: [a] }]
    const saved = pages.saveProjectPage({ workspace, project: 'P561', topic: '版本与证据', title: '专题页首版', claims: firstClaims, at: 1797600000000 })
    ok('P561d 保存成 v1：每条主张落有来源指纹的引证，保留 claim 的独立异见', saved.ok && saved.currentRev === 1 && saved.points === 2 && saved.conflicts === 0, JSON.stringify(saved))
    const shown = pages.readProjectPage({ workspace, id: saved.id, history: true })
    const gradeA = shown.page?.claims?.flatMap((c) => c.cites).find((c) => c.id === a)
    const gradeB = shown.page?.claims?.flatMap((c) => c.cites).find((c) => c.id === b)
    ok('P561e 读回引证时核验正文指纹并带上当前证据等级与依据', shown.ok && shown.page.currentRev === 1 && gradeA?.grade === 'verified' && gradeA.state === 'current' && gradeA.ref.includes('复测') && gradeB?.grade === 'candidate' && gradeB.state === 'current', JSON.stringify({ error: shown.error, gradeA, gradeB }))
    const withConflict = pages.saveProjectPage({ workspace, project: 'P561', topic: '版本与证据', title: '两种回滚意见并存', claims: [...firstClaims, { key: '回滚方式', text: '回滚应该直接覆盖当前摘要，不应追加历史。', cites: [a] }], expectedRev: 1, at: 1797600001000 })
    ok('P561f 同争点不同立场可并存，报告冲突但不投票删掉任一方', withConflict.ok && withConflict.currentRev === 2 && withConflict.points === 2 && withConflict.conflicts === 1, JSON.stringify(withConflict))
    const clash = pages.saveProjectPage({ workspace, project: 'P561', topic: '版本与证据', title: '旧界面覆盖', claims: firstClaims, expectedRev: 1 })
    const afterClash = pages.readProjectPage({ workspace, id: saved.id, history: true })
    ok('P561g 乐观版本冲突整页拒绝，不覆盖 v2，也不增版本', !clash.ok && clash.conflict === true && clash.currentRev === 2 && afterClash.page.currentRev === 2 && afterClash.page.history.length === 2 && afterClash.page.title === '两种回滚意见并存', JSON.stringify({ clash, revs: afterClash.page?.history }))
    const dup = pages.saveProjectPage({ workspace, project: 'P561', topic: '版本与证据', title: '重复', claims: [firstClaims[0], { ...firstClaims[0] }], expectedRev: 2 })
    const badRefs = pages.saveProjectPage({ workspace, project: 'P561', topic: '版本与证据', title: '坏引证', claims: [{ key: '凭空', text: '不该落盘', cites: [b, 'not-a-real-memory-id'] }], expectedRev: 2 })
    const afterBad = pages.readProjectPage({ workspace, id: saved.id })
    ok('P561h 同争点逐字重复或含不存在引证都拒绝整页，当前版本保持 v2', !dup.ok && !badRefs.ok && afterBad.page.currentRev === 2 && afterBad.page.title === '两种回滚意见并存', JSON.stringify({ dup, badRefs }))
    const rolled = pages.rollbackProjectPage({ workspace, id: saved.id, toRev: 1, reason: '取回单一立场', at: 1797600002000 })
    const oldCopy = pages.readProjectPage({ workspace, id: saved.id, history: true })
    ok('P561i 回滚 v1 实际追加 v3，旧 v2 与新 v1 都保持原样可追查', rolled.ok && rolled.currentRev === 3 && rolled.restoredFrom === 1 && oldCopy.page.currentRev === 3 && oldCopy.page.title === '专题页首版' && oldCopy.page.claims.length === 2 && oldCopy.page.history.map((r) => r.rev).join(',') === '3,2,1' && oldCopy.page.history.find((r) => r.rev === 2).title === '两种回滚意见并存', JSON.stringify({ rolled, shown: oldCopy.page }))
    const sourceChanged = await call('memory_update', { id: b, content: '专题页引证乙（已修订）：回滚要先预览差异，再明确确认。' })
    const afterText = pages.readProjectPage({ workspace, id: saved.id })
    const changedB = afterText.page?.claims?.flatMap((c) => c.cites).find((c) => c.id === b)
    ok('P561j 来源正文变化后旧摘要引证标为已变化且成为陈旧，不把旧依据套给新正文', afterText.ok && changedB?.state === 'changed' && changedB?.hash !== (await import(pathToFileURL(at('lib', 'macro', 'anchors.js')).href)).contentHashOf('专题页引证乙（已修订）：回滚要先预览差异，再明确确认。') && afterText.page.stale >= 1 && afterText.page.claims.some((c) => c.stale) && !String(sourceChanged?.text ?? '').includes('引擎错误'), JSON.stringify({ changedB, stale: afterText.page?.stale, sourceChanged: typeof sourceChanged === 'string' ? sourceChanged.slice(0, 80) : sourceChanged?.text?.slice(0, 80) }))
    const afterRollbackAgain = pages.rollbackProjectPage({ workspace, id: saved.id, toRev: 1, reason: '再取一次旧摘要' })
    const stillOld = pages.readProjectPage({ workspace, id: saved.id })
    ok('P561k 回滚摘要不把已改正文倒回，也不清除陈旧警示；没有该版本则整页拒绝', afterRollbackAgain.ok && afterRollbackAgain.currentRev === 4 && stillOld.page.stale >= 1 && stillOld.page.claims.find((c) => c.cites.some((x) => x.id === b)).cites[0].state === 'changed' && pages.rollbackProjectPage({ workspace, id: saved.id, toRev: 99 }).ok === false && pages.readProjectPage({ workspace, id: saved.id }).page.currentRev === 4, JSON.stringify({ afterRollbackAgain, stale: stillOld.page?.stale }))
    const archived = await call('memory_update', { id: a, status: 'archived' })
    const afterArchive = pages.readProjectPage({ workspace, id: saved.id })
    const inactiveA = afterArchive.page?.claims?.flatMap((c) => c.cites).find((c) => c.id === a)
    ok('P561l 来源被停用后标为 inactive 并让页面陈旧；新页不能再引用停用记忆', inactiveA?.state === 'inactive' && afterArchive.page.stale >= 2 && pages.saveProjectPage({ workspace, project: 'P561', topic: '版本与证据', title: '停用引证', claims: [{ key: 'k', text: 't', cites: [a] }] }).ok === false, JSON.stringify({ inactiveA, stale: afterArchive.page?.stale, archived }))

    await call('memory_remember', { content: '专题页引证丙：证据等级可能在新复核时被改变。', level: 'fact', project: 'P561', keywords: ['复核'], scope: 'workspace', importance: 2 })
    const cdb = new DatabaseSync(join(workspace, '.dsh-meow', 'memory.db'), { readOnly: true })
    let c
    try { c = cdb.prepare("SELECT id FROM fact WHERE content LIKE '专题页引证丙%'").get().id } finally { cdb.close() }
    await call('memory_update', { id: c, evidence_level: 'verified', evidence_ref: '初核：实验记录 R1' })
    const gradePage = pages.saveProjectPage({ workspace, project: 'P561', topic: '证据复核', title: '复核页', claims: [{ key: '复核', text: '乙的数据已经初核。', cites: [c] }], at: 1797600003000 })
    const pinBefore = pages.readProjectPage({ workspace, id: gradePage.id }).page.claims[0].cites[0]
    const revise = await call('memory_update', { id: c, evidence_level: 'disputed', evidence_ref: '复核：样本标签写反' })
    const pinAfter = pages.readProjectPage({ workspace, id: gradePage.id }).page.claims[0].cites[0]
    ok('P561m 来源等级被新证据反驳时，旧摘要标为 evidence-changed 并保留写作时旧等级供追溯', pinBefore.grade === 'verified' && pinBefore.state === 'current' && pinAfter.state === 'evidence-changed' && pinAfter.grade === 'verified' && pages.readProjectPage({ workspace, id: gradePage.id }).page.stale === 1, JSON.stringify({ pinBefore, pinAfter, revise: typeof revise === 'string' ? revise.slice(0, 180) : revise?.text?.slice(0, 180) }))
    const hiddenList = pages.listProjectPages({ workspace, project: 'P561', hidden: [c] })
    const hiddenRead = pages.readProjectPage({ workspace, id: gradePage.id, hidden: [c] })
    ok('P561n 引证落在调用方不可见的集合里时，页不进入索引，也不能按 ID 读出', hiddenList.pages.every((p) => p.id !== gradePage.id) && !hiddenRead.ok && hiddenRead.missing === 'not-found' && pages.readProjectPage({ workspace, id: gradePage.id }).ok, JSON.stringify({ hiddenList, hiddenRead }))
    const leakStart = pages.saveProjectPage({ workspace, project: 'P561', topic: '历史边界', title: '秘密草稿代号海鸥', reason: '私密线索蓝鲸', claims: [{ key: '初稿', text: '只供内部复核。', cites: [c] }], at: 1797600004000 })
    const leakCleared = pages.saveProjectPage({ workspace, project: 'P561', topic: '历史边界', title: '公开版摘要', reason: '改用公开依据', expectedRev: 1, claims: [{ key: '公开结论', text: '公开摘要只引用乙。', cites: [b] }], at: 1797600005000 })
    const leakHidden = pages.readProjectPage({ workspace, id: leakStart.id, hidden: [c], history: true })
    const leakFull = pages.readProjectPage({ workspace, id: leakStart.id, history: true })
    const oldMeta = leakHidden.page?.history?.find((r) => r.rev === 1)
    const newMeta = leakHidden.page?.history?.find((r) => r.rev === 2)
    ok('P561z 当前版只引用公开来源时历史仍按版本过滤：不可见旧版的标题与理由不泄露，全量读者仍可追查', leakStart.ok && leakCleared.ok && leakHidden.ok && newMeta?.title === '公开版摘要' && newMeta?.reason === '改用公开依据' && !JSON.stringify(leakHidden.page?.history ?? []).includes('海鸥') && !JSON.stringify(leakHidden.page?.history ?? []).includes('蓝鲸') && leakFull.page?.history?.length === 2 && leakFull.page.history.some((r) => r.title === '秘密草稿代号海鸥' && r.reason === '私密线索蓝鲸'), JSON.stringify({ start: leakStart, cleared: leakCleared, hidden: leakHidden, full: leakFull }))
    const raw = new DatabaseSync(join(workspace, '.dsh-meow', 'memory.db'))
    try { raw.prepare('DELETE FROM fact WHERE id = ?').run(c) } finally { raw.close() }
    const gone = pages.readProjectPage({ workspace, id: gradePage.id })
    ok('P561o 引证被库外操作删掉时读回标为 missing，不继续声称有来源', gone.ok && gone.page.claims[0].cites[0].state === 'missing' && gone.page.stale === 1, JSON.stringify(gone.page?.claims?.[0]))
    const formatted = pages.formatProjectPage(afterArchive.page)
    const summary = pages.projectPagesNote(pages.listProjectPages({ workspace, project: 'P561' }).pages)
    ok('P561p 展示明确区分人工摘要、来源陈旧与版本，并指向 CLI 查全文', formatted.includes('⚠') && formatted.includes('旧文字') && formatted.includes('不会让失效引证重新有效') && formatted.includes('v4') && summary.includes(saved.id) && summary.includes('摘要非原始记忆') && summary.includes('pages show'), JSON.stringify({ formatted: formatted.slice(0, 300), summary }))
    const stanceClaims = ['回滚追加新版本。', '回滚直接覆盖当前摘要。', '回滚只生成预览而不写版本。'].map((text) => ({ key: '回滚方式', text, cites: [b] }))
    const stanceSaved = pages.saveProjectPage({ workspace, project: 'P561', topic: '多立场统计', title: '三方意见', claims: stanceClaims, at: 1797600006000 })
    const stanceListed = pages.listProjectPages({ workspace, project: 'P561' }).pages.find((p) => p.id === stanceSaved.id)
    const stanceRead = pages.readProjectPage({ workspace, id: stanceSaved.id })
    const stanceNote = pages.projectPagesNote(stanceListed ? [stanceListed] : [])
    const stanceFormat = stanceRead.ok ? pages.formatProjectPage(stanceRead.page) : ''
    const stanceHeaders = stanceFormat.split('\n').filter((line) => line.startsWith('争点：'))
    ok('P700a 同一争点的三种立场只算一处争议，索引、保存回执与详情一致且保留全部立场', stanceSaved.ok && stanceSaved.points === 1 && stanceSaved.conflicts === 1 && stanceListed?.points === 1 && stanceListed?.conflicts === 1 && stanceRead.ok && stanceNote.includes('1 个争点，1 处立场并存') && stanceHeaders.length === 1 && stanceHeaders[0] === '争点：回滚方式（3 种立场并存）' && stanceClaims.every((claim) => stanceFormat.includes(claim.text)), JSON.stringify({ saved: stanceSaved, listed: stanceListed, note: stanceNote, headers: stanceHeaders }))

    const mixedClaims = [
      { key: '展示顺序', text: '先按作者书写顺序展示。', cites: [b] },
      { key: '回滚方式', text: '回滚只追加版本记录。', cites: [b] },
      { key: '展示顺序', text: '先按争点聚在一起展示。', cites: [b] },
      { key: '回滚方式', text: '回滚会改写已有版本。', cites: [b] },
      { key: '回滚方式', text: '回滚仅预览不写版本。', cites: [b] },
    ]
    const mixedSaved = pages.saveProjectPage({ workspace, project: 'P561', topic: '交错主张', title: '分组展示', claims: mixedClaims, at: 1797600007000 })
    const mixedRead = pages.readProjectPage({ workspace, id: mixedSaved.id })
    const mixedFormat = mixedRead.ok ? pages.formatProjectPage(mixedRead.page) : ''
    const mixedHeaders = mixedFormat.split('\n').filter((line) => line.startsWith('争点：'))
    const mixedExpected = ['争点：展示顺序（2 种立场并存）', '争点：回滚方式（3 种立场并存）']
    ok('P700b 合法交错保存的主张按争点首次出现顺序聚合展示，每个争点只出现一次且不丢任何立场', mixedSaved.ok && mixedRead.ok && mixedRead.page.claims.map((claim) => claim.text).join('|') === mixedClaims.map((claim) => claim.text).join('|') && mixedHeaders.length === 2 && mixedHeaders.every((heading, i) => heading === mixedExpected[i]) && mixedClaims.every((claim) => mixedFormat.includes(claim.text)), JSON.stringify({ saved: mixedSaved, headers: mixedHeaders, expected: mixedExpected, body: mixedFormat }))

    const singleSaved = pages.saveProjectPage({ workspace, project: 'P561', topic: '单立场对照', title: '只有一条路径', claims: [{ key: '发布节奏', text: '只做本地维护提交。', cites: [b] }], at: 1797600008000 })
    const singleListed = pages.listProjectPages({ workspace, project: 'P561' }).pages.find((p) => p.id === singleSaved.id)
    const singleNote = pages.projectPagesNote(singleListed ? [singleListed] : [])
    const singleRead = pages.readProjectPage({ workspace, id: singleSaved.id })
    const singleHeaders = singleRead.ok ? pages.formatProjectPage(singleRead.page).split('\n').filter((line) => line.startsWith('争点：')) : []
    ok('P700c 正对照：单立场没有争议计数，详情标题保持原样', singleSaved.ok && singleSaved.points === 1 && singleSaved.conflicts === 0 && singleNote.includes('1 个争点）') && !singleNote.includes('立场并存') && singleHeaders.length === 1 && singleHeaders[0] === '争点：发布节奏', JSON.stringify({ saved: singleSaved, note: singleNote, headers: singleHeaders }))

    const meow = await import(pathToFileURL(at('vendor', 'meow-memory', 'lib', 'index.js')).href)
    const opened = meow.getDb(workspace, '.dsh-meow')
    const queries = []
    const nativeP = opened.p
    const nativeList = opened.list
    const listCalls = []
    opened.p = function recordSql(sql) { queries.push(String(sql)); return nativeP.call(this, sql) }
    opened.list = function recordList(...args) { listCalls.push(String(args[0])); return nativeList.apply(this, args) }
    let picked
    try { picked = pages.listProjectPages({ workspace, project: 'P561' }) } finally { delete opened.p; delete opened.list }
    const schemaQueries = queries.filter((sql) => /sqlite_master/i.test(sql))
    const dataQueries = queries.filter((sql) => !/sqlite_master/i.test(sql))
    ok('P564a 专题列表只读目录和当前修订，不扫描七层记忆或证据旁表', picked.ok && picked.pages.length > 0 && listCalls.length === 0 && schemaQueries.length === 2 && schemaQueries.every((sql) => /FROM sqlite_master WHERE type='table' AND name = \?/.test(sql)) && dataQueries.length === 1 && /FROM memory_project_pages m JOIN memory_project_page_revisions/.test(dataQueries[0]) && !queries.some((sql) => /FROM (memory_evidence|soul|user|project|fact|lesson|topic|rules)\b/.test(sql)), JSON.stringify({ listCalls, count: queries.length, queries }))
    const missingRollback = pages.readProjectPage({ workspace, id: saved.id })
    ok('P561q 展示与摘要索引不修改已存历史或更新时间', missingRollback.page.currentRev === 4 && missingRollback.page.history === undefined, JSON.stringify({ rev: missingRollback.page?.currentRev }))

    const cliHome = mkdtempSync(join(scratch, 'cli-home-'))
    const cli = (argv) => spawnSync(process.execPath, [at('bin', 'macro-memory.mjs'), ...argv], { cwd: scratch, env: { ...process.env, DSH_HOME: cliHome }, encoding: 'utf8', timeout: 120000 })
    const parse = (r) => { try { return JSON.parse(r.stdout) } catch { return null } }
    const emptyCli = ws('cli-empty')
    const emptyOut = cli(['pages', 'list', '--cwd', emptyCli, '--json'])
    const emptyJson = parse(emptyOut)
    ok('P561r CLI 列空专题页是只读的：零页面、缺库说明，不建台账或工作区库', emptyOut.status === 0 && emptyJson?.ok === true && emptyJson?.missing === 'no-db' && emptyJson?.pages?.length === 0 && files(cliHome).length === 0 && files(emptyCli).length === 0, `status=${emptyOut.status} out=${emptyOut.stdout.slice(0, 240)} err=${emptyOut.stderr.slice(0, 180)} files=${files(emptyCli)}`)
    const payloadFile = join(scratch, 'p561-save.json')
    const payload = { project: 'P561', topic: 'CLI专题', title: '命令行保存的摘要', claims: [{ key: '保存路径', text: '专题页按人工保存的摘要版本管理。', cites: [b] }], reason: '人工整理', expectedRev: 0 }
    writeFileSync(payloadFile, JSON.stringify(payload))
    const saveOut = cli(['pages', 'save', payloadFile, '--cwd', workspace, '--json'])
    const saveJson = parse(saveOut)
    ok('P561s CLI 从 JSON 文件保存专题页：首版成功、引用真实记忆并返回版本 ID', saveOut.status === 0 && saveJson?.ok === true && saveJson?.currentRev === 1 && saveJson?.id?.startsWith('pg-'), `status=${saveOut.status} out=${saveOut.stdout.slice(0, 300)} err=${saveOut.stderr.slice(0, 220)}`)
    const showOut = cli(['pages', 'show', saveJson?.id ?? 'missing', '--cwd', workspace, '--json'])
    const showJson = parse(showOut)
    const listOut = cli(['pages', 'list', '--cwd', workspace, '--project', 'P561', '--json'])
    const listJson = parse(listOut)
    ok('P561t CLI show 返回实时核验的引证，list 可按项目列出已保存摘要', showOut.status === 0 && showJson?.ok === true && showJson?.page?.claims?.[0]?.cites?.[0]?.state === 'current' && showJson?.page?.stale === 0 && listOut.status === 0 && listJson?.pages?.some((p) => p.id === saveJson?.id && p.project === 'P561'), `show=${showOut.stdout.slice(0, 300)} showErr=${showOut.stderr.slice(0, 180)} list=${listOut.stdout.slice(0, 200)}`)
    payload.title = '未经读取的覆盖'
    writeFileSync(payloadFile, JSON.stringify(payload))
    const staleOut = cli(['pages', 'save', payloadFile, '--cwd', workspace, '--json'])
    const staleJson = parse(staleOut)
    const afterStale = parse(cli(['pages', 'show', saveJson?.id ?? 'missing', '--cwd', workspace, '--json']))
    ok('P561u CLI 对过期 expectedRev 返回失败，整页未覆盖，当前仍为 v1 原题', staleOut.status === 1 && staleJson?.ok === false && staleJson?.conflict === true && afterStale?.page?.currentRev === 1 && afterStale?.page?.title === '命令行保存的摘要', `status=${staleOut.status} out=${staleOut.stdout.slice(0, 300)} err=${staleOut.stderr.slice(0, 260)}`)
    const flagFile = join(scratch, 'p561-flag.json')
    const flagBase = { project: 'P561', topic: 'CLI旗标', title: '旗标首版', claims: [{ key: '约束', text: '并发保存必须显式带预期版本。', cites: [b] }], reason: '人工整理' }
    writeFileSync(flagFile, JSON.stringify(flagBase))
    const flagFirst = parse(cli(['pages', 'save', flagFile, '--cwd', workspace, '--json']))
    writeFileSync(flagFile, JSON.stringify({ ...flagBase, title: '旗标次版' }))
    const flagOut = cli(['pages', 'save', flagFile, '--cwd', workspace, '--expected-rev', '1', '--json'])
    const flagJson = parse(flagOut)
    const flagReplay = cli(['pages', 'save', flagFile, '--cwd', workspace, '--expected-rev', '1', '--json'])
    const flagReplayJson = parse(flagReplay)
    const flagAfter = parse(cli(['pages', 'show', flagFirst?.id ?? 'missing', '--cwd', workspace, '--json']))
    ok('P561u2 CLI 的短横线并发旗标真生效：匹配预期版本才更新，重放旧旗标不覆盖', flagFirst?.ok === true && flagOut.status === 0 && flagJson?.ok === true && flagJson?.currentRev === 2 && flagJson?.title === '旗标次版' && flagReplay.status === 1 && flagReplayJson?.conflict === true && flagAfter?.page?.currentRev === 2 && flagAfter?.page?.title === '旗标次版', `first=${JSON.stringify(flagFirst)} out=${flagOut.stdout.slice(0, 300)} err=${flagOut.stderr.slice(0, 220)} replay=${flagReplay.stdout.slice(0, 220)}`)
    const rollOut = cli(['pages', 'rollback', saveJson?.id ?? 'missing', '1', '--cwd', workspace, '--reason', '人工重选', '--json'])
    const rollJson = parse(rollOut)
    const historyOut = cli(['pages', 'show', saveJson?.id ?? 'missing', '--cwd', workspace, '--history', '--json'])
    const historyJson = parse(historyOut)
    ok('P561v CLI 回滚追加可查版本：v1 内容另存为 v2，仍能看见 v1 与回滚原因', rollOut.status === 0 && rollJson?.ok === true && rollJson?.currentRev === 2 && rollJson?.restoredFrom === 1 && historyOut.status === 0 && historyJson?.page?.reason?.includes('回滚到 v1') && historyJson?.page?.history?.map((r) => r.rev).join(',') === '2,1', `roll=${rollOut.stdout.slice(0, 260)} err=${rollOut.stderr.slice(0, 180)} hist=${historyOut.stdout.slice(0, 400)}`)
    writeFileSync(payloadFile, JSON.stringify({ ...payload, stray: '不要悄悄忽略' }))
    const badOut = cli(['pages', 'save', payloadFile, '--cwd', workspace, '--json'])
    const afterBadCli = parse(cli(['pages', 'show', saveJson?.id ?? 'missing', '--cwd', workspace, '--json']))
    ok('P561w CLI 不静默忽略未知保存字段，失败后现有摘要版本不变', badOut.status === 1 && afterBadCli?.page?.currentRev === 2 && `${badOut.stderr}`.includes('stray'), `status=${badOut.status} out=${badOut.stdout.slice(0, 200)} err=${badOut.stderr.slice(0, 220)} rev=${afterBadCli?.page?.currentRev}`)

    workspace = ws('profile')
    await eng.trust(workspace)
    const seededProject = await call('memory_remember', { content: 'P561项目画像正文：先做本地有证据、可回滚的摘要，再交给主人验收。', level: 'project', subcategory: 'overview', project: 'P561', keywords: ['专题', '画像'], scope: 'workspace', importance: 3 })
    const pdb = new DatabaseSync(join(workspace, '.dsh-meow', 'memory.db'), { readOnly: true })
    let projectSeed
    try { projectSeed = pdb.prepare("SELECT id FROM project WHERE content LIKE 'P561项目画像正文%'").get()?.id } finally { pdb.close() }
    const profileBefore = await eng.call('memory_project', { project: 'P561', budget: 800 }, { cwd: workspace })
    const profileBeforeText = String(profileBefore?.text ?? '')
    const pageForProfile = pages.saveProjectPage({ workspace, project: 'P561', topic: '画像引证', title: '专题入口', claims: [{ key: '实施顺序', text: '先做本地可回滚摘要。', cites: [projectSeed] }] })
    const profileAfter = await eng.call('memory_project', { project: 'P561', budget: 800 }, { cwd: workspace })
    const profileAfterText = String(profileAfter?.text ?? '')
    ok('P561x 项目画像把专题页作简短入口，明示摘要类型与查全文命令，原有画像仍在预算内', Boolean(projectSeed) && profileBefore?.refused !== true && profileBeforeText.includes('P561项目画像正文') && !profileBeforeText.includes('专题页（人工维护') && pageForProfile.ok && profileAfter?.refused !== true && profileAfterText.includes('P561项目画像正文') && profileAfterText.includes('专题页（人工维护') && profileAfterText.includes(pageForProfile.id) && profileAfterText.includes('pages show') && profileAfterText.length <= 800, JSON.stringify({ seed: projectSeed, seedResult: seededProject, page: pageForProfile, before: profileBeforeText.slice(0, 220), after: profileAfterText.slice(-360), chars: profileAfterText.length }))
    const grouped = await eng.call('memory_project', { project: 'P561', budget: 800, group: 'overview' }, { cwd: workspace })
    const noProfile = await eng.call('memory_project', { project: 'P561', budget: 800, profile: false }, { cwd: workspace })
    const fullProfile = await eng.call('memory_project', { project: 'P561', budget: 0 }, { cwd: workspace })
    ok('P561y 分组视图、profile=false 和 budget=0 原语义不被专题入口侵入', ![grouped?.text, noProfile?.text, fullProfile?.text].some((t) => String(t ?? '').includes('专题页（人工维护')), JSON.stringify({ groupTail: String(grouped?.text ?? '').slice(-120), offTail: String(noProfile?.text ?? '').slice(-120) }))
  }
} catch (err) {
  fail++
  console.log(`FAIL P561 probe exception <-- ${err?.stack ?? err}`)
}
try { await eng.close() } catch {}
for (const dir of [home, scratch]) { try { rmSync(dir, { recursive: true, force: true }) } catch {} }
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail > 0 ? 1 : 0)
