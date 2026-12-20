/**
 * 真库端到端探针：导出/导入到底无损不无损，敏感扫描到底会不会乱报。
 *
 * 为什么要有这一支：`export` 说「无损」，可无损这四个字最容易自欺——
 *   · 条目少了字段（read_count 就是一例：meow 的 insert() 语句里根本没有它，回导 60 条就悄悄归零）；
 *   · 层专属字段丢了（lesson 的 corrected、topic 的 goal、project 的 subcategory）；
 *   · 连线没跟过去（星图是另一份索引，不跟着条目走）；
 *   · Markdown 里混进替换字符，离开插件就成了乱码。
 * 这些都只有「导出一遍、导回来、逐字段对拍」能抓到。敏感扫描同理：只报不拦是设计，
 * 但要是普通中文记忆也被标红，用户就会学会无视它——所以正样本与负样本必须一起验。
 *
 * 做法：临时 DSH_HOME + 两个临时工作区，56 条样本（50 条普通中文 + 6 条已知敏感形态），
 * 导出 → 扫描 → Markdown 可读性 → 预览 → 不带印被拒 → 带印真写 → 再导出逐字节对拍 → 重复导入。
 * 全程只碰临时目录。
 */
import { root } from './_root.mjs'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const home = mkdtempSync(join(tmpdir(), 'macro-export-home-'))
process.env.DSH_HOME = home
const wsA = join(home, 'ws-a')
const wsB = join(home, 'ws-b')
mkdirSync(wsA, { recursive: true })
mkdirSync(wsB, { recursive: true })
mkdirSync(join(home, 'storages'), { recursive: true })
// 工作区短键来自注册表的 title（星图节点 id 用它做命名空间），两份都登记
writeFileSync(
  join(home, 'storages', 'workspace.json'),
  JSON.stringify({
    unit: { name: 'workspace', version: 2 },
    tables: { workspaces: { 'ws-a': { path: wsA, title: 'probe-export-a' }, 'ws-b': { path: wsB, title: 'probe-export-b' } } },
  }),
  'utf8',
)

let failures = 0
let checks = 0
function check(name, ok, detail = '') {
  checks += 1
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`)
}

const Meow = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
const P = await import(pathToFileURL(join(root, 'lib', 'macro', 'portability.js')).href)
const { DatabaseSync } = await import('node:sqlite')

// ---------- E1 造样本：50 条普通中文 + 6 条敏感形态 ----------
const store = Meow.getDb(wsA, '.dsh-meow')
const base = 1795852800000
const NORMAL = [
  '部署脚本用 rsync 同步到 staging，回滚只切 symlink。',
  '体检报告里 20261128153000 这种时间戳串不该被当成卡号。',
  '版本号 0.18.0 的收口顺序：先备份、再改、最后三验。',
  '订单编号 4321 与金额 1,299.00 都不是银行卡号。',
  '缓存键 abcdef0123456789abcdef 是 22 位十六进制，不是密钥。',
  '端口 6379 与进程号 12873 都不该触发敏感规则。',
  '工作区路径 D:\\document\\DSH Memory Macro-Regulation System 里有空格。',
  '中文记忆里出现「身份证」三个字本身不算命中，要有 18 位号码才报。',
  '十六位纯数字 1234567890123456 过不了 Luhn，按设计不该报。',
  '日志里的 trace id 0af7651916cd43dd8448eb211c80319c 是 32 位十六进制。',
]
const seeded = []
for (let i = 0; i < 50; i += 1) {
  const level = ['fact', 'lesson', 'topic'][i % 3]
  const row = {
    content: `${NORMAL[i % NORMAL.length]}（样本 ${i + 1}）`,
    importance: (i % 4) + 1,
    keywords: ['样本', `第${i + 1}条`, '导出', '无损', '探针', '中文', '普通', '扫描'],
    status: 'active',
    created_at: base + i * 1000,
    updated_at: base + i * 1000,
    project: '导出探针',
  }
  if (level === 'lesson') row.corrected = i % 2 === 0 ? 1 : 0
  if (level === 'topic') row.goal = `第 ${i + 1} 条样本要把导出验到位`
  if (i % 5 === 0) row.hit_count = 2
  seeded.push({ level, id: String(store.insert({ ...row, level }).id) })
}
// 层专属字段：project 的 subcategory、user 无 project
store.insert({ level: 'project', content: '导出探针：这一条是 project 层，带 subcategory。', importance: 3, keywords: ['项目', '子类', '导出'], project: '导出探针', subcategory: 'ops', created_at: base + 60000 })
store.insert({ level: 'rules', content: '导出探针：这一条是 rules 层，红线四条要跟着走。', importance: 4, keywords: ['准则', '红线', '导出'], project: '导出探针', created_at: base + 61000 })
store.insert({ level: 'user', content: '导出探针：这一条是 user 层，没有 project 列。', importance: 3, keywords: ['用户', '环境', '导出'], created_at: base + 62000 })

const SECRETS = [
  ['fact', '配置里写着 sk-abcdefghijklmnopqrstuvwxyz012345 这个键，导出时该被点出来。', 'sk-'],
  ['fact', '云账号 AKIAIOSFODNN7EXAMPLE 出现在脚本注释里。', 'AKIA'],
  ['fact', '旧 token ghp_0123456789abcdefghijklmnopqrstuvwxyz 忘了删。', 'ghp_'],
  ['lesson', '-----BEGIN RSA PRIVATE KEY----- 这段头被人贴进记忆了。', 'pem'],
  ['fact', '测试卡号 4111111111111111 是 Luhn 合法的 Visa 测试号。', 'card'],
  ['fact', '身份证样例 11010519491231002X 是 GB 11643 的经典合法样本。', 'cnid'],
]
for (const [level, content, tag] of SECRETS) {
  store.insert({ level, content, importance: 2, keywords: ['敏感', '样本', tag, '导出', '扫描', '探针'], project: '敏感样本', created_at: base + 90000 })
}
// 一条归档的：默认 status=all 要能导出来，--status=active 要能滤掉
store.insert({ level: 'fact', content: '导出探针：这条已归档，默认导出仍应带上。', importance: 1, keywords: ['归档', '导出', '状态'], project: '导出探针', status: 'archived', created_at: base + 95000 })

// read_count 是「无损」最容易漏的一列：meow 的 insert() 语句里根本没有它，
// 所以样本要先真的把库里的值改出来（insert 时传没用），round-trip 才验得到东西。
const readCountIds = seeded.filter((s) => s.level === 'fact').slice(0, 5)
for (const s of readCountIds) store.db.prepare('UPDATE fact SET read_count = 3 WHERE id = ?').run(s.id)

// 星图手工边：写完整节点 id（建图时用 index.get 精确查，裸 id 会被静默丢掉）
const keyA = P.workspaceKeyOf(wsA)
const allRows = P.collectEntries({ workspace: wsA }).entries
const linkA = allRows.find((e) => e.level === 'fact')
const linkB = allRows.find((e) => e.level === 'lesson')
const nebulaFile = join(home, 'memory-nebula', 'nebula.db')
mkdirSync(join(home, 'memory-nebula'), { recursive: true })
const ndb = new DatabaseSync(nebulaFile)
ndb.exec('CREATE TABLE links(id TEXT PRIMARY KEY, a TEXT NOT NULL, b TEXT NOT NULL, note TEXT NOT NULL DEFAULT \'\', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)')
ndb.prepare('INSERT INTO links(id,a,b,note,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(
  `${keyA}\u0000x`,
  `meow:${keyA}:${linkA.level}:${linkA.id}`,
  `meow:${keyA}:${linkB.level}:${linkB.id}`,
  '导出探针：这条边要跟着条目走',
  base,
  base,
)
ndb.close()

const total = allRows.length
check('E1 造样本条数 60（50 普通 + 3 层样本 + 6 敏感 + 1 归档）', total === 60, `实际 ${total}`)
check('E1 层分布含 project/lesson/topic/rules/user', ['project', 'lesson', 'topic', 'rules', 'user'].every((l) => allRows.some((e) => e.level === l)), JSON.stringify(P.collectEntries({ workspace: wsA }).byLevel))
check('E1 库里真有 read_count>0 的样本', allRows.filter((e) => e.read_count > 0).length === 5, `${allRows.filter((e) => e.read_count > 0).length}`)

// ---------- E2 导出 + 敏感扫描：正样本全中、负样本零误报 ----------
const exported = P.exportMemories({ workspace: wsA, format: 'jsonl' })
check('E2 导出条数与库一致', exported.entries === total, `${exported.entries}/${total}`)
check('E2 连线跟着条目走', exported.links === 1, `links=${exported.links}`)
const kinds = new Set(exported.sensitive.map((h) => h.kind))
check('E2 六类敏感形态全部命中', ['openai-key', 'aws-key-id', 'github-token', 'private-key', 'bank-card', 'cn-id'].every((k) => kinds.has(k)), [...kinds].join(','))
const lines = exported.text.split('\n').filter(Boolean)
const hitLines = new Set(exported.sensitive.map((h) => h.line))
const secretLineIdx = lines.map((l, i) => (l.includes('敏感') || l.includes('PRIVATE KEY') ? i + 1 : 0)).filter(Boolean)
check('E2 没有一条普通记忆被标红', exported.sensitive.every((h) => secretLineIdx.includes(h.line)), `命中行 ${[...hitLines].join(',')}`)
check('E2 命中条数就是 6 条敏感样本', exported.sensitive.length === 6, `实际 ${exported.sensitive.length}`)
check('E2 报告说清「只提示不改不拦」', /只提示/.test(P.sensitiveReport(exported.sensitive, lines.length)), P.sensitiveReport(exported.sensitive, lines.length).split('\n')[0])

// ---------- E3 Markdown：离开插件也要能读 ----------
const md = P.exportMemories({ workspace: wsA, format: 'md' })
check('E3 Markdown 无替换字符', !md.text.includes('\ufffd'), '')
check('E3 Markdown 有项目分节与层级标题', /## 项目：/.test(md.text) && /### \[fact\]/.test(md.text), '')
check('E3 Markdown 带 id 与元数据行', md.text.includes(linkA.id) && /重要度/.test(md.text), '')
check('E3 Markdown 行数多于条数（一条至少三行）', md.text.split('\n').length > md.entries * 3, `${md.text.split('\n').length} 行 / ${md.entries} 条`)

// ---------- E4 --status 过滤 ----------
const activeOnly = P.exportMemories({ workspace: wsA, status: 'active' })
check('E4 status=active 滤掉归档那条', activeOnly.entries === total - 1, `${activeOnly.entries}`)
check('E4 status=all 带着归档那条', exported.entries === total, `${exported.entries}`)

// ---------- E5 预览 → 裸 apply 被拒 → 带印真写 ----------
const preview = P.importJsonl({ workspace: wsB, text: exported.text })
check('E5 预览不写库', preview.status === 'dry-run' && preview.inserted === 0 && preview.wouldInsert === total, JSON.stringify([preview.status, preview.inserted, preview.wouldInsert]))
check('E5 预览给了印', typeof preview.stamp === 'string' && preview.stamp.length === 8, preview.stamp)
const bare = P.importJsonl({ workspace: wsB, text: exported.text, dryRun: false })
check('E5 不带印真写被拒', bare.status === 'need-apply' && bare.inserted === 0, bare.status)
const wrong = P.importJsonl({ workspace: wsB, text: exported.text, dryRun: false, apply: 'deadbeef' })
check('E5 印不对也拒', wrong.status === 'need-apply' && wrong.inserted === 0, wrong.status)
const written = P.importJsonl({ workspace: wsB, text: exported.text, dryRun: false, apply: preview.stamp })
check('E5 带对印写入成功', written.status === 'imported' && written.inserted === total, JSON.stringify([written.status, written.inserted, written.skipped]))
check('E5 连线一并还原', written.links === 1, `links=${written.links}`)

// ---------- E6 round-trip 逐字节对拍 ----------
const back = P.exportMemories({ workspace: wsB, format: 'jsonl' })
check('E6 回导条数相等', back.entries === total, `${back.entries}/${total}`)
check('E6 回导逐字节相同（字段、顺序、连线全等）', back.text === exported.text, back.text === exported.text ? '' : `首个差异在 ${[...exported.text].findIndex((c, i) => c !== back.text[i])} 字符处`)
const idsA = JSON.stringify(allRows.map((e) => `${e.level}:${e.id}`).sort())
const idsB = JSON.stringify(P.collectEntries({ workspace: wsB }).entries.map((e) => `${e.level}:${e.id}`).sort())
check('E6 id 集合完全一致（不分层丢失）', idsA === idsB, '')
const readCounts = P.collectEntries({ workspace: wsB }).entries.filter((e) => e.read_count > 0).length
check('E6 read_count 没被 insert() 悄悄归零', readCounts === 5, `回导后 ${readCounts} 条（应为 5）`)

// ---------- E7 重复导入不重复写 ----------
const again = P.importJsonl({ workspace: wsB, text: exported.text, dryRun: false, apply: P.importStamp({ text: exported.text, dbPath: P.portableDbPath({ workspace: wsB }) }) })
check('E7 重复导入全跳过', again.status === 'imported' && again.inserted === 0 && again.skipped === total, JSON.stringify([again.inserted, again.skipped]))

// ---------- E8 坏文件整批不写 ----------
const bad = `${lines[0]}\n{"id":"x","level":"nope","content":"坏的"}\n`
const refused = P.importJsonl({ workspace: join(home, 'ws-c'), text: bad, dryRun: false, apply: P.importStamp({ text: bad, dbPath: P.portableDbPath({ workspace: join(home, 'ws-c') }) }) })
check('E8 有一行不合规就整批不写', refused.status === 'invalid' && refused.inserted === 0 && refused.invalid.length === 1, JSON.stringify([refused.status, refused.invalid.length]))

// ---------- E9 CLI 面：命令真能跑通 ----------
const outFile = join(home, 'cli.jsonl')
const cli = spawnSync(process.execPath, [join(root, 'bin', 'macro-memory.mjs'), 'export', '--cwd', wsA, '--format', 'jsonl', '--to', outFile], { env: { ...process.env, DSH_HOME: home }, encoding: 'utf8' })
const cliText = readFileSync(outFile, 'utf8')
check('E9 CLI export 成功且文件与 API 一致', cli.status === 0 && cliText === exported.text, cli.status === 0 ? `${cliText.length} B` : (cli.stderr ?? '').trim().split('\n').slice(-1)[0])
const cliImport = spawnSync(process.execPath, [join(root, 'bin', 'macro-memory.mjs'), 'import', outFile, '--cwd', wsB, '--apply'], { env: { ...process.env, DSH_HOME: home }, encoding: 'utf8' })
check('E9 CLI 裸 --apply 被拒（exit 1）', cliImport.status === 1, `${cliImport.status} ${(cliImport.stdout ?? '').trim().split('\n').slice(-1)[0]}`)
const cliPreview = spawnSync(process.execPath, [join(root, 'bin', 'macro-memory.mjs'), 'import', outFile, '--cwd', wsB], { env: { ...process.env, DSH_HOME: home }, encoding: 'utf8' })
check('E9 CLI 预览报出印', cliPreview.status === 0 && new RegExp(P.importStamp({ text: exported.text, dbPath: P.portableDbPath({ workspace: wsB }) })).test(cliPreview.stdout ?? ''), (cliPreview.stdout ?? '').trim().split('\n').slice(-1)[0])

// ---------- E10 跨层同 id 覆盖（P1-4）----------
// 旧条目在 lesson 层、导入文件自称 fact 层：只按自稱层删会删不到，随后又插一条同 id，
// 于是同 id 跨层并存 —— 召回拿旧正文，memory_read/update 拿到的 id 也不再唯一。
const wsD = join(home, 'ws-d')
const seedText = '{"id":"dup0001abc","level":"lesson","content":"OLD-LESSON-CONTENT"}\n'
P.importJsonl({ workspace: wsD, text: seedText, dryRun: false, apply: P.importStamp({ text: seedText, dbPath: P.portableDbPath({ workspace: wsD }) }) })
const overText = '{"id":"dup0001abc","level":"fact","content":"NEW-FACT-CONTENT"}\n'
const over = P.importJsonl({ workspace: wsD, text: overText, dryRun: false, overwrite: true, apply: P.importStamp({ text: overText, dbPath: P.portableDbPath({ workspace: wsD }) }) })
const dupRows = P.collectEntries({ workspace: wsD }).entries.filter((e) => String(e.id) === 'dup0001abc')
check('E10 跨层覆盖后同 id 只剩一行', dupRows.length === 1 && dupRows[0].level === 'fact', JSON.stringify(dupRows.map((e) => `${e.level}:${e.content}`)))
check('E10 旧层的旧正文不许留着', !dupRows.some((e) => String(e.content) === 'OLD-LESSON-CONTENT'), '')
check('E10 覆盖计一条 replaced', over.replaced === 1, JSON.stringify([over.replaced, over.inserted]))

// ---------- E11 导出件原子落盘（P13）----------
// 病：writeExportFile 直接 writeFileSync(target)。导出件是用户的备份，写一半断电/写满就把
// 上一份好备份顶成半截，而返回值还报「写了 N 字节」。改法是同目录临时名 + rename。
const atomicDir = join(home, 'ws-atomic')
mkdirSync(atomicDir, { recursive: true })
const atomicFile = join(atomicDir, 'backup.jsonl')
P.writeExportFile(atomicFile, 'FIRST\n')
P.writeExportFile(atomicFile, 'SECOND\n')
check('E11 覆盖写之后是新的完整内容', readFileSync(atomicFile, 'utf8') === 'SECOND\n', JSON.stringify(readFileSync(atomicFile, 'utf8')))
check('E11 成功写完不留临时件', readdirSync(atomicDir).filter((n) => n.endsWith('.tmp')).length === 0, JSON.stringify(readdirSync(atomicDir)))
mkdirSync(join(atomicDir, 'as-dir'), { recursive: true })
let rejected = false
try { P.writeExportFile(join(atomicDir, 'as-dir'), 'X') } catch { rejected = true }
check('E11 写失败抛错且临时件收干净', rejected && readdirSync(atomicDir).filter((n) => n.endsWith('.tmp')).length === 0, JSON.stringify(readdirSync(atomicDir)))
const p13src = readFileSync(join(root, 'lib', 'macro', 'portability.js'), 'utf8')
check('E11 落盘走同目录 rename，不再直接写目标', p13src.includes('renameSync(tmp, target)') && !p13src.includes('writeFileSync(target, text'), '')

// ---------- E12 覆盖导入把旧正文的旁表一起清掉（P27）----------
// 病：id 换了另一条记忆，七层那行删了，memory_slots / memory_expiry 还按 id 挂着旧主体、
// 旧事件、旧截止日。读槽位念旧主体，到期提醒按旧截止日说新正文「已过期」。
const S = await import(pathToFileURL(join(root, 'lib', 'macro', 'slots.js')).href)
const E = await import(pathToFileURL(join(root, 'lib', 'macro', 'expiry.js')).href)
const sideId = 'dup0001abc'
S.saveSlots({ workspace: wsD, id: sideId, level: 'fact', slots: { subject: '旧主体', event: '旧事件', time: '旧时间', conclusion: '旧结论' } })
E.saveExpiry({ workspace: wsD, id: sideId, at: Date.now() + 86400000, source: 'explicit' })
const keepText = '{"id":"dup0001abc","level":"fact","content":"NEW-FACT-CONTENT"}\n'
const kept = P.importJsonl({ workspace: wsD, text: keepText, dryRun: false, overwrite: false, apply: P.importStamp({ text: keepText, dbPath: P.portableDbPath({ workspace: wsD }) }) })
check('E12 不覆盖（跳过）时旧槽位留着', kept.skipped === 1 && JSON.stringify(S.readSlots({ workspace: wsD, id: sideId })).includes('旧主体'), JSON.stringify(S.readSlots({ workspace: wsD, id: sideId })))
const sideText = '{"id":"dup0001abc","level":"fact","content":"NEWEST-CONTENT"}\n'
const sideOver = P.importJsonl({ workspace: wsD, text: sideText, dryRun: false, overwrite: true, apply: P.importStamp({ text: sideText, dbPath: P.portableDbPath({ workspace: wsD }) }) })
const slotsAfter = S.readSlots({ workspace: wsD, id: sideId })
const expiryAfter = E.readExpiry({ workspace: wsD, id: sideId })
check('E12 覆盖导入后旧槽位不再挂着', sideOver.replaced === 1 && slotsAfter.missing === 'not-found' && !slotsAfter.slots, JSON.stringify(slotsAfter))
check('E12 覆盖导入后旧截止日不再挂着', expiryAfter.missing === 'not-found' && !expiryAfter.expiry, JSON.stringify(expiryAfter))

// ---------- P404 覆盖导入要清掉版本到期快照（memory_revision_expiry）----------
const R = await import(pathToFileURL(join(root, 'lib', 'macro', 'revisions.js')).href)
const storeD = Meow.getDb(wsD, '.dsh-meow')
R.saveRevision({ workspace: wsD, id: sideId, level: 'fact', content: 'P404-OLD-REVISION-CONTENT', reason: 'manual' })
const snapBefore = Number(storeD.db.prepare('SELECT COUNT(*) AS n FROM memory_revision_expiry WHERE memory_id = ?').get(sideId)?.n ?? 0)
const p404Text = '{"id":"dup0001abc","level":"fact","content":"P404-NEWEST-CONTENT"}\n'
const p404Over = P.importJsonl({ workspace: wsD, text: p404Text, dryRun: false, overwrite: true, apply: P.importStamp({ text: p404Text, dbPath: P.portableDbPath({ workspace: wsD }) }) })
const snapAfter = Number(storeD.db.prepare('SELECT COUNT(*) AS n FROM memory_revision_expiry WHERE memory_id = ?').get(sideId)?.n ?? 0)
check('P404 覆盖导入后到期快照也清掉（memory_revision_expiry 无残留）', p404Over.replaced === 1 && snapBefore === 1 && snapAfter === 0, JSON.stringify({ replaced: p404Over.replaced, snapBefore, snapAfter }))

// ---------- E13 到期日随导出/导入走（P128）----------
// 病：JSONL 只带主表那几列，memory_expiry 不跟过去。换台机器导入之后，2020 年就该过期的
// 条目变成永不过期，而回执照样说「无损」。
const wsF = join(home, 'ws-f')
const wsG = join(home, 'ws-g')
const storeF = Meow.getDb(wsF, '.dsh-meow')
const expId = storeF.insert({ level: 'fact', content: 'E13：这条 2020 年就过期了', project: '全局', importance: 2, keywords: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] }).id
const expAt = Date.parse('2020-01-01T00:00:00Z')
E.saveExpiry({ workspace: wsF, dir: '.dsh-meow', id: expId, at: expAt, hint: '2020-01-01', source: 'hint' })
const expText = P.exportMemories({ workspace: wsF, format: 'jsonl' }).text
check('E13 导出行里带 expires_at', expText.includes(`"expires_at":${expAt}`), expText.slice(-80))
check('E13 没有到期日的条目写 null（不假装）', P.exportMemories({ workspace: wsB, format: 'jsonl' }).text.includes('"expires_at":null'), '')
const expPre = P.importJsonl({ workspace: wsG, text: expText })
const expDone = P.importJsonl({ workspace: wsG, text: expText, dryRun: false, apply: expPre.stamp })
check('E13 预览就说清有几条到期日要写回', expPre.expiry === 1, JSON.stringify([expPre.expiry, expPre.expiryWritten]))
check('E13 导入后旁表真写回去了', expDone.expiryWritten === 1 && Number(E.readExpiry({ workspace: wsG, id: expId }).expiry?.at) === expAt, JSON.stringify([expDone.expiry, expDone.expiryWritten]))
check('E13 回导逐字节相同（到期日也一致）', P.exportMemories({ workspace: wsG, format: 'jsonl' }).text === expText, '')

// ---------- E14 层名打错不再静默导出一份空文件（P132）----------
const splitOnce = P.splitLevelsArg('fact, factt ,lesson')
check('E14 层名拆分：认识的留下、不认识的点名', splitOnce.levels.join(',') === 'fact,lesson' && splitOnce.unknown.join(',') === 'factt', JSON.stringify(splitOnce))
const badCli = spawnSync(process.execPath, [join(root, 'bin', 'macro-memory.mjs'), 'export', '--cwd', wsB, '--level=factt'], { encoding: 'utf8' })
const badOut = `${badCli.stdout ?? ''}${badCli.stderr ?? ''}`
check('E14 CLI 遇到不认识的层名直接顶回去', badCli.status === 1 && /--level 只认/.test(badOut) && /factt/.test(badOut), `${badCli.status} · ${badOut.slice(0, 120)}`)
const apiUnknown = P.exportMemories({ workspace: wsB, format: 'jsonl', levels: ['factt'] })
check('E14 API 也不假装：0 条且 unknownLevels 记着', apiUnknown.entries === 0 && apiUnknown.unknownLevels.includes('factt'), JSON.stringify([apiUnknown.entries, apiUnknown.unknownLevels]))

// ---------- E15 项目过滤认多项目条目（P300）----------
// 病：记忆的 project 支持「甲,乙」多项目写法，导出过滤却拿整串 row.project === proj
// 做等值比较，给 --project 甲 时把「甲,乙」的条目漏掉，导出的备份少了一半。
const wsH = join(home, 'ws-h')
const storeH = Meow.getDb(wsH, '.dsh-meow')
storeH.insert({ level: 'fact', content: 'P300-MULTI 甲乙都要导', project: '甲,乙', importance: 2, keywords: ['P300', '项目', '过滤', '导出', '多项目', '甲', '乙', '样本'] })
storeH.insert({ level: 'fact', content: 'P300-SINGLE-A 只归甲', project: '甲', importance: 2, keywords: ['P300', '项目', '过滤', '导出', '单项目', '甲', '样本', '一'] })
storeH.insert({ level: 'fact', content: 'P300-SINGLE-B 只归乙', project: '乙', importance: 2, keywords: ['P300', '项目', '过滤', '导出', '单项目', '乙', '样本', '二'] })
storeH.insert({ level: 'fact', content: 'P300-SPACE 带空格的甲乙', project: ' 甲 , 乙 ', importance: 2, keywords: ['P300', '项目', '过滤', '导出', '空格', '甲', '乙', '样本'] })
const p300a = P.collectEntries({ workspace: wsH, project: '甲' }).entries
check('P300a 导出过滤「甲」包含「甲,乙」与带空格写法', p300a.length === 3 && p300a.some((e) => e.content.includes('P300-MULTI')) && p300a.some((e) => e.content.includes('P300-SPACE')), JSON.stringify(p300a.map((e) => e.content)))
const p300b = P.exportMemories({ workspace: wsH, project: '乙' })
check('P300b 导出过滤「乙」包含两类多项目条目', p300b.entries === 3 && p300b.text.includes('P300-SINGLE-B') && p300b.text.includes('P300-MULTI') && !p300b.text.includes('P300-SINGLE-A'), JSON.stringify([p300b.entries, p300b.text.includes('P300-MULTI')]))
const p300c = P.collectEntries({ workspace: wsH, project: '甲, 乙' }).entries
check('P300c 导出过滤给多个项目名取并集', p300c.length === 4, JSON.stringify(p300c.map((e) => e.content)))
const p300d = P.collectEntries({ workspace: wsH, project: '丙' }).entries
check('P300d 正对照：不存在的项目仍导出 0 条', p300d.length === 0, JSON.stringify(p300d.length))

// ---------- E16 导出过滤参数缺值不许静默变成「不过滤」（P318）----------
const wsI = join(home, 'ws-i')
const storeI = Meow.getDb(wsI, '.dsh-meow')
storeI.insert({ level: 'fact', content: 'P318-ALPHA 甲项目', project: 'P318甲', importance: 2, keywords: ['P318', '导出', '缺值', '过滤', '项目', '样本', '一', '甲'] })
storeI.insert({ level: 'lesson', content: 'P318-BETA 乙项目', project: 'P318乙', importance: 2, keywords: ['P318', '导出', '缺值', '过滤', '层名', '样本', '二', '乙'] })
const runExport = (...tail) => {
  const r = spawnSync(process.execPath, [join(root, 'bin', 'macro-memory.mjs'), 'export', '--cwd', wsI, ...tail], { encoding: 'utf8' })
  return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}`, stdout: r.stdout ?? '' }
}
const p318a = runExport('--project')
check('P318a export --project 缺值要报错，不许导出全部', p318a.code === 1 && /--project/.test(p318a.out) && /缺值/.test(p318a.out) && !p318a.out.includes('P318-ALPHA'), `${p318a.code} · ${p318a.out.slice(0, 160)}`)
const p318b = runExport('--project', '--level', 'fact')
check('P318b --project 后紧跟别的开关也算缺值', p318b.code === 1 && /--project/.test(p318b.out) && /缺值/.test(p318b.out) && !p318b.out.includes('P318-ALPHA'), `${p318b.code} · ${p318b.out.slice(0, 160)}`)
const p318c = runExport('--project=')
check('P318c export --project= 空值也要报错', p318c.code === 1 && /--project/.test(p318c.out) && /缺值/.test(p318c.out) && !p318c.out.includes('P318-ALPHA'), `${p318c.code} · ${p318c.out.slice(0, 160)}`)
const p318d = runExport('--level')
check('P318d export --level 缺值要报错，不许导 0 条', p318d.code === 1 && /--level/.test(p318d.out) && /缺值/.test(p318d.out) && !p318d.out.includes('P318-ALPHA'), `${p318d.code} · ${p318d.out.slice(0, 160)}`)
const p318e = runExport('--level=')
check('P318e export --level= 空值也要报错', p318e.code === 1 && /--level/.test(p318e.out) && /缺值/.test(p318e.out) && !p318e.out.includes('P318-ALPHA'), `${p318e.code} · ${p318e.out.slice(0, 160)}`)
const p318f = runExport('--project', 'P318甲')
check('P318f 正对照：合法 --project 仍只导甲项目', p318f.code === 0 && p318f.stdout.includes('P318-ALPHA') && !p318f.stdout.includes('P318-BETA'), `${p318f.code} · ${p318f.out.slice(0, 160)}`)
const p318g = runExport('--level', 'fact')
check('P318g 正对照：合法 --level 仍只导 fact 层', p318g.code === 0 && p318g.stdout.includes('P318-ALPHA') && !p318g.stdout.includes('P318-BETA'), `${p318g.code} · ${p318g.out.slice(0, 160)}`)
const p318h = runExport('--to')
check('P318h export --to 缺值要报错，不许改打屏幕', p318h.code === 1 && /--to/.test(p318h.out) && /缺值/.test(p318h.out) && !p318h.out.includes('P318-ALPHA'), `${p318h.code} · ${p318h.out.slice(0, 160)}`)

// ---------- P412 归属旁表随导出/导入走，覆盖导入清旧树边 ----------
const O = await import(pathToFileURL(join(root, 'lib', 'core', 'owner.js')).href)
const wsJ = join(home, 'ws-j')
const wsK = join(home, 'ws-k')
const storeJ = Meow.getDb(wsJ, '.dsh-meow')
const p412PrivId = storeJ.insert({ level: 'fact', content: 'P412 PRIVATE 私密条目', project: 'p412', importance: 3, keywords: ['P412', '归属', '私密', '导出', '导入', '旁表', 'owner', 'scope'] }).id
const p412PubId = storeJ.insert({ level: 'fact', content: 'P412 PUBLIC 公开条目', project: 'p412', importance: 2, keywords: ['P412', '归属', '公开', '导出', '导入', '旁表', 'owner', 'scope'] }).id
const ownJ = O.createOwnerStore(storeJ)
ownJ.record(p412PrivId, { owner: 'alice', scope: 'private', visibility: 'private', level: 'fact', editor: 'alice' })
ownJ.record(p412PubId, { owner: 'bob', scope: 'workspace', visibility: 'workspace', level: 'fact', editor: 'carol' })
const p412Since = base + 999
storeJ.db.prepare('UPDATE mem_owner SET private_since = ? WHERE id = ?').run(p412Since, p412PrivId)
storeJ.db.exec(`CREATE TABLE IF NOT EXISTS memory_tree (
  child_id TEXT NOT NULL,
  parent_id TEXT NOT NULL DEFAULT '',
  blueprint_id TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (child_id, parent_id, blueprint_id)
)`)
const insTree = storeJ.db.prepare('INSERT INTO memory_tree (child_id, parent_id, blueprint_id, created_at) VALUES (?, ?, ?, ?)')
insTree.run(p412PrivId, 'p412-old-parent', 'bp-p412', 1001)
insTree.run('p412-old-child', p412PrivId, 'bp-p412', 1001)
insTree.run('p412-keep-child', 'p412-keep-parent', 'bp-p412', 1001)
const p412Out = P.exportMemories({ workspace: wsJ, format: 'jsonl' })
const p412Rows = p412Out.text.split('\n').filter(Boolean).map((line) => JSON.parse(line))
const p412PrivRow = p412Rows.find((r) => r.id === p412PrivId)
const p412PubRow = p412Rows.find((r) => r.id === p412PubId)
check(
  'P412a 导出带上归属与可见范围字段',
  p412PrivRow?.owner === 'alice' &&
    p412PrivRow?.scope === 'private' &&
    p412PrivRow?.visibility === 'private' &&
    p412PrivRow?.last_editor === 'alice' &&
    p412PrivRow?.private_since === p412Since &&
    p412PubRow?.owner === 'bob' &&
    p412PubRow?.scope === 'workspace' &&
    p412PubRow?.last_editor === 'carol',
  JSON.stringify({ priv: p412PrivRow && [p412PrivRow.owner, p412PrivRow.scope, p412PrivRow.visibility, p412PrivRow.last_editor, p412PrivRow.private_since], pub: p412PubRow && [p412PubRow.owner, p412PubRow.scope, p412PubRow.last_editor] }),
)
const p412Pre = P.importJsonl({ workspace: wsK, text: p412Out.text, overwrite: true })
const p412Done = P.importJsonl({ workspace: wsK, text: p412Out.text, overwrite: true, dryRun: false, apply: p412Pre.stamp })
const storeK = Meow.getDb(wsK, '.dsh-meow')
let p412OwnerK = null
try {
  p412OwnerK = storeK.db.prepare('SELECT owner, scope, visibility, last_editor, private_since FROM mem_owner WHERE id = ?').get(p412PrivId)
} catch {
  p412OwnerK = null
}
check(
  'P412b 导入恢复归属、边界、最后编辑者与 private_since',
  p412Done.inserted === 2 &&
    p412OwnerK?.owner === 'alice' &&
    p412OwnerK?.scope === 'private' &&
    p412OwnerK?.visibility === 'private' &&
    p412OwnerK?.last_editor === 'alice' &&
    Number(p412OwnerK?.private_since) === p412Since,
  JSON.stringify({ inserted: p412Done.inserted, owner: p412OwnerK }),
)
const ownK = O.createOwnerStore(storeK)
check(
  'P412c 导入后私密边界跟着条目走',
  ownK.hiddenFor('bob').has(p412PrivId) && !ownK.hiddenFor('alice').has(p412PrivId) && !ownK.hiddenFor('bob').has(p412PubId),
  JSON.stringify({ bobHides: [...ownK.hiddenFor('bob')], aliceHides: [...ownK.hiddenFor('alice')] }),
)
const p412Back = P.exportMemories({ workspace: wsK, format: 'jsonl' }).text
check('P412d 归属随 JSONL 回导后逐字节一致', p412Back === p412Out.text, '')
const p412Over = P.importJsonl({ workspace: wsJ, text: p412Out.text, overwrite: true, dryRun: false, apply: P.importStamp({ text: p412Out.text, dbPath: P.portableDbPath({ workspace: wsJ }) }) })
const p412Edges = storeJ.db.prepare('SELECT child_id, parent_id FROM memory_tree ORDER BY child_id, parent_id').all()
const p412Touched = p412Edges.filter((e) => e.child_id === p412PrivId || e.parent_id === p412PrivId).length
const p412Keep = p412Edges.some((e) => e.child_id === 'p412-keep-child' && e.parent_id === 'p412-keep-parent')
check('P412e 覆盖导入清旧树边且不动别的边', p412Over.replaced === 2 && p412Touched === 0 && p412Keep, JSON.stringify({ replaced: p412Over.replaced, touched: p412Touched, edges: p412Edges }))
const p412Bare = `${JSON.stringify({ id: p412PubId, level: 'fact', content: 'P412 BARE 覆盖后没有归属字段', project: 'p412', importance: 2, keywords: ['P412', '覆盖', '无归属', '甲', '乙', '丙', '丁', '戊'] })}\n`
const p412BareDone = P.importJsonl({ workspace: wsJ, text: p412Bare, overwrite: true, dryRun: false, apply: P.importStamp({ text: p412Bare, dbPath: P.portableDbPath({ workspace: wsJ }) }) })
const p412OwnerLeft = Number(storeJ.db.prepare('SELECT COUNT(*) AS n FROM mem_owner WHERE id = ?').get(p412PubId)?.n ?? 0)
check('P412f 覆盖导入不带归属时旧归属不残留', p412BareDone.replaced === 1 && p412OwnerLeft === 0, JSON.stringify({ replaced: p412BareDone.replaced, ownerLeft: p412OwnerLeft }))

// ---------- P414 导出默认按当前 agent 可见范围；完整导出需显式 --include-private ----------
// docs/SECURITY.md 写了「导出默认按当前可见范围；需要完整导出时要显式确认」，
// 但 exportMemories 从不接收身份/可见范围，CLI 也没有完整导出开关，别人的 private 一直全量出门。
const p414Base = P.exportMemories({ workspace: wsJ, format: 'jsonl' })
const p414Bob = P.exportMemories({ workspace: wsJ, format: 'jsonl', selfId: 'bob' })
const p414Alice = P.exportMemories({ workspace: wsJ, format: 'jsonl', selfId: 'alice' })
const p414Full = P.exportMemories({ workspace: wsJ, format: 'jsonl', selfId: 'bob', includePrivate: true })
const p414Rows = (text) => text.split('\n').filter(Boolean).map((line) => JSON.parse(line))
const p414BobRows = p414Rows(p414Bob.text)
check(
  'P414a 默认按当前 agent 隐藏别人的 private 并报未导出条数',
  p414Bob.entries === 1 &&
    p414Bob.hiddenCount === 1 &&
    !p414BobRows.some((r) => r.id === p412PrivId) &&
    p414BobRows.some((r) => r.id === p412PubId),
  JSON.stringify({ entries: p414Bob.entries, hiddenCount: p414Bob.hiddenCount, ids: p414BobRows.map((r) => r.id) }),
)
check(
  'P414b 本人视角与显式完整导出包含 private，无身份调用保持全量',
  p414Alice.entries === 2 &&
    p414Alice.hiddenCount === 0 &&
    p414Rows(p414Alice.text).some((r) => r.id === p412PrivId) &&
    p414Full.entries === 2 &&
    p414Full.hiddenCount === 0 &&
    p414Rows(p414Full.text).some((r) => r.id === p412PrivId) &&
    p414Base.entries === 2 &&
    p414Base.hiddenCount === 0,
  JSON.stringify({ alice: [p414Alice.entries, p414Alice.hiddenCount], full: [p414Full.entries, p414Full.hiddenCount], base: [p414Base.entries, p414Base.hiddenCount] }),
)
const p414Bin = join(root, 'bin', 'macro-memory.mjs')
const p414Env = { ...process.env, DSH_HOME: home }
const p414Read = (file) => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}
const p414FileBob = join(home, 'p414-bob.jsonl')
const p414CliBob = spawnSync(process.execPath, [p414Bin, 'export', '--cwd', wsJ, '--agent', 'bob', '--to', p414FileBob], { env: p414Env, encoding: 'utf8' })
const p414BobText = p414Read(p414FileBob)
check(
  'P414c CLI --agent bob 默认不导出别人的 private，并说明未导出条数与完整导出开关',
  p414CliBob.status === 0 &&
    !p414BobText.includes('P412 PRIVATE') &&
    p414BobText.includes('P412 BARE') &&
    /未导出 1 条/.test(p414CliBob.stdout ?? '') &&
    /--include-private/.test(p414CliBob.stdout ?? ''),
  `${p414CliBob.status} · ${(p414CliBob.stdout ?? '').slice(0, 220)}`,
)
const p414FileAlice = join(home, 'p414-alice.jsonl')
const p414CliAlice = spawnSync(process.execPath, [p414Bin, 'export', '--cwd', wsJ, '--agent', 'alice', '--to', p414FileAlice], { env: p414Env, encoding: 'utf8' })
const p414AliceText = p414Read(p414FileAlice)
check(
  'P414d CLI --agent alice 能看到自己的 private',
  p414CliAlice.status === 0 && p414AliceText.includes('P412 PRIVATE') && p414AliceText.includes('P412 BARE') && !/未导出 \d+ 条/.test(p414CliAlice.stdout ?? ''),
  `${p414CliAlice.status} · ${(p414CliAlice.stdout ?? '').slice(0, 220)}`,
)
const p414FileFull = join(home, 'p414-full.jsonl')
const p414CliFull = spawnSync(process.execPath, [p414Bin, 'export', '--cwd', wsJ, '--agent', 'bob', '--include-private', '--to', p414FileFull], { env: p414Env, encoding: 'utf8' })
const p414FullText = p414Read(p414FileFull)
check(
  'P414e CLI --include-private 显式完整导出包含别人的 private',
  p414CliFull.status === 0 &&
    p414FullText.includes('P412 PRIVATE') &&
    p414FullText.includes('P412 BARE') &&
    /完整导出/.test(p414CliFull.stdout ?? ''),
  `${p414CliFull.status} · ${(p414CliFull.stdout ?? '').slice(0, 220)}`,
)

// ---------- P459 导入/预览判重只读 id，不整表拉七层正文 ----------
const wsP459 = join(home, 'ws-p459')
const storeP459 = Meow.getDb(wsP459, '.dsh-meow')
const p459ExistId = storeP459.insert({
  level: 'fact',
  content: 'P459 已在库里的条目',
  project: 'p459',
  importance: 2,
  keywords: ['P459', '导入', '判重', 'id', '元数据', '正文', '整表读', '回退'],
}).id
const p459Text = [
  JSON.stringify({ id: p459ExistId, level: 'fact', content: 'P459 已存在', project: 'p459', importance: 2, keywords: ['P459', '导入', '判重', 'id', '元数据', '正文', '整表读', '回退'] }),
  JSON.stringify({ id: 'p459jjjj-0001', level: 'fact', content: 'P459 新条目', project: 'p459', importance: 2, keywords: ['P459', '导入', '判重', 'id', '元数据', '正文', '整表读', '回退'] }),
].join('\n') + '\n'
const p459SavedList = storeP459.list
let p459ListCalls = 0
storeP459.list = (...args) => {
  p459ListCalls += 1
  return p459SavedList.apply(storeP459, args)
}
let p459Dry = null
let p459Real = null
let p459Err = ''
try {
  p459Dry = P.importJsonl({ workspace: wsP459, text: p459Text, dryRun: true })
  p459Real = P.importJsonl({ workspace: wsP459, text: p459Text, dryRun: false, apply: p459Dry.stamp })
} catch (err) {
  p459Err = String(err?.message ?? err)
} finally {
  storeP459.list = p459SavedList
}
check(
  'P459a 预览与真写判重走 SELECT id，不调用 store.list 也不读七层正文',
  p459Err === '' &&
    p459ListCalls === 0 &&
    p459Dry?.wouldInsert === 1 &&
    p459Dry?.skipped === 1 &&
    p459Real?.inserted === 1 &&
    p459Real?.skipped === 1,
  JSON.stringify({ err: p459Err, listCalls: p459ListCalls, dry: p459Dry && [p459Dry.wouldInsert, p459Dry.skipped], real: p459Real && [p459Real.inserted, p459Real.skipped] }),
)

// ---------- P470 导出隐藏、归属导出与覆盖清理都要认 P468 隔离归属账 ----------
const wsP470 = join(home, 'ws-p470')
const storeP470 = Meow.getDb(wsP470, '.dsh-meow')
const p470PubId = storeP470.insert({ level: 'fact', content: 'P470 PUBLIC 公开条目', project: 'p470', importance: 2, keywords: ['P470', '公开', '导出', '隔离'] }).id
const p470LostId = storeP470.insert({ level: 'fact', content: 'P470 LOST PRIVATE 鲸落坐标 88N', project: 'p470', importance: 2, keywords: ['P470', '私密', '导出', '隔离'] }).id
const own470 = O.createOwnerStore(storeP470)
void own470.available
const now470 = Date.now()
const since475 = now470 - 5000
storeP470.db
  .prepare('INSERT INTO mem_owner_lost (id, owner, scope, level, created_at, updated_at, private_since) VALUES (?,?,?,?,?,?,?)')
  .run(p470LostId, 'alice', 'private', 'fact', now470, now470, since475)
const p470Bob = P.exportMemories({ workspace: wsP470, format: 'jsonl', selfId: 'bob' })
check(
  'P470a 导出默认隐藏 mem_owner_lost 里别人的 private',
  p470Bob.entries === 1 && p470Bob.hiddenCount === 1 && !p470Bob.text.includes('P470 LOST PRIVATE') && p470Bob.text.includes('P470 PUBLIC'),
  JSON.stringify({ entries: p470Bob.entries, hiddenCount: p470Bob.hiddenCount }),
)
const p470Alice = P.exportMemories({ workspace: wsP470, format: 'jsonl', selfId: 'alice' })
const p470AliceRows = p470Alice.text.split('\n').filter(Boolean).map((line) => JSON.parse(line))
const p470LostRow = p470AliceRows.find((r) => r.id === p470LostId)
check(
  'P470b 导出保留隔离账的 owner/scope/visibility',
  p470Alice.entries === 2 && p470Alice.hiddenCount === 0 && p470LostRow?.owner === 'alice' && p470LostRow?.scope === 'private' && p470LostRow?.visibility === 'private',
  JSON.stringify(p470LostRow && { owner: p470LostRow.owner, scope: p470LostRow.scope, visibility: p470LostRow.visibility }),
)
check(
  'P475 导出隔离 private 时保留 private_since（不能退回创建时间）',
  p470LostRow?.private_since === since475,
  JSON.stringify({ got: p470LostRow?.private_since, want: since475 }),
)
const p470Bare = JSON.stringify({ id: p470LostId, level: 'fact', content: 'P470 覆盖后的公开条目', project: 'p470', importance: 2, keywords: ['P470', '覆盖', '清理', '隔离', '归属', '导出'] }) + '\n'
const p470Done = P.importJsonl({ workspace: wsP470, text: p470Bare, overwrite: true, dryRun: false, apply: P.importStamp({ text: p470Bare, dbPath: P.portableDbPath({ workspace: wsP470 }) }) })
const p470LostLeft = Number(storeP470.db.prepare('SELECT COUNT(*) AS n FROM mem_owner_lost WHERE id = ?').get(p470LostId)?.n ?? 0)
check(
  'P470c 覆盖导入清掉旧隔离归属行',
  p470Done.replaced === 1 && p470LostLeft === 0,
  JSON.stringify({ replaced: p470Done.replaced, lostLeft: p470LostLeft }),
)

// P476：导出隐藏与归属元数据都必须主表优先，主表已有 workspace 行时残留隔离行不能盖过它。
const wsP476 = join(home, 'ws-p476')
const storeP476 = Meow.getDb(wsP476, '.dsh-meow')
const p476Id = storeP476.insert({ level: 'fact', content: 'P476 MAIN WINS 公开条目', project: 'p476', importance: 2, keywords: ['P476', '主表优先', '隔离'] }).id
const own476 = O.createOwnerStore(storeP476)
void own476.available
const now476 = Date.now()
storeP476.db
  .prepare('INSERT INTO mem_owner (id, owner, scope, visibility, level, created_at, updated_at, private_since) VALUES (?,?,?,?,?,?,?,NULL)')
  .run(p476Id, 'alice', 'workspace', 'workspace', 'fact', now476, now476)
storeP476.db
  .prepare('INSERT INTO mem_owner_lost (id, owner, scope, level, created_at, updated_at, private_since) VALUES (?,?,?,?,?,?,?)')
  .run(p476Id, 'alice', 'private', 'fact', now476, now476, now476)
const p476Bob = P.exportMemories({ workspace: wsP476, format: 'jsonl', selfId: 'bob' })
const p476Alice = P.exportMemories({ workspace: wsP476, format: 'jsonl', selfId: 'alice' })
const p476Row = p476Alice.text.split('\n').filter(Boolean).map((line) => JSON.parse(line)).find((r) => r.id === p476Id)
check(
  'P476c 导出隐藏与归属元数据以主表为准，残留隔离行不遮 workspace',
  p476Bob.entries === 1 && p476Bob.hiddenCount === 0 && p476Bob.text.includes('P476 MAIN WINS') &&
    p476Row?.scope === 'workspace' && p476Row?.visibility === 'workspace' && (p476Row?.private_since === null || p476Row?.private_since === undefined),
  JSON.stringify({ entries: p476Bob.entries, hidden: p476Bob.hiddenCount, scope: p476Row?.scope, since: p476Row?.private_since }),
)

// P487：mem_owner 表存在但读不出来时，导出不能把别人的 private 当公开带出，也不能丢掉归属元数据。
const wsP487 = join(home, 'ws-p487')
const storeP487 = Meow.getDb(wsP487, '.dsh-meow')
const p487Pub = storeP487.insert({ level: 'fact', content: 'P487 PUBLIC 公开条目', project: 'p487', importance: 2, keywords: ['P487', '公开', '导出', '归属', '故障'] }).id
const p487Priv = storeP487.insert({ level: 'fact', content: 'P487 PRIVATE 鲸落坐标 99S', project: 'p487', importance: 2, keywords: ['P487', '私密', '导出', '归属', '故障'] }).id
const own487 = O.createOwnerStore(storeP487)
void own487.available
const now487 = Date.now()
storeP487.db.prepare('INSERT INTO mem_owner (id, owner, scope, visibility, level, created_at, updated_at, private_since) VALUES (?,?,?,?,?,?,?,?)').run(p487Pub, 'alice', 'workspace', 'workspace', 'fact', now487, now487, null)
storeP487.db.prepare('INSERT INTO mem_owner (id, owner, scope, visibility, level, created_at, updated_at, private_since) VALUES (?,?,?,?,?,?,?,?)').run(p487Priv, 'alice', 'private', 'private', 'fact', now487, now487, now487)
const p487Before = P.exportMemories({ workspace: wsP487, format: 'jsonl', selfId: 'bob' })
storeP487.db.exec('DROP TABLE mem_owner; CREATE TABLE mem_owner (id TEXT PRIMARY KEY)')
let p487Threw = false
let p487Result = null
let p487Err = ''
try {
  p487Result = P.exportMemories({ workspace: wsP487, format: 'jsonl', selfId: 'bob' })
} catch (err) {
  p487Threw = true
  p487Err = String(err?.message ?? err)
}
check(
  'P487a mem_owner 表存在但读不出来时，默认导出必须报错而不是把别人的 private 当公开',
  p487Before.entries === 1 && p487Before.hiddenCount === 1 && p487Threw && /归属账|导出/.test(p487Err),
  JSON.stringify({ before: { entries: p487Before.entries, hidden: p487Before.hiddenCount }, threw: p487Threw, err: p487Err, leaked: p487Result?.text?.includes('P487 PRIVATE') ?? false }),
)
let p487FullThrew = false
let p487FullErr = ''
try {
  P.exportMemories({ workspace: wsP487, format: 'jsonl', selfId: 'bob', includePrivate: true })
} catch (err) {
  p487FullThrew = true
  p487FullErr = String(err?.message ?? err)
}
check(
  'P487b includePrivate 导出读不到归属账时也要报错，不能生成缺归属元数据的备份',
  p487FullThrew && /归属账|导出/.test(p487FullErr),
  JSON.stringify({ threw: p487FullThrew, err: p487FullErr }),
)
const wsP487c = join(home, 'ws-p487c')
const storeP487c = Meow.getDb(wsP487c, '.dsh-meow')
storeP487c.insert({ level: 'fact', content: 'P487 OLD DB 无归属表', project: 'p487', importance: 2, keywords: ['P487', '老库', '导出'] })
let p487OldOk = false
try {
  const oldOut = P.exportMemories({ workspace: wsP487c, format: 'jsonl', selfId: 'bob' })
  p487OldOk = oldOut.entries === 1 && oldOut.text.includes('P487 OLD DB')
} catch {}
check('P487c 老库没有 mem_owner 表时导出照常可用', p487OldOk, '')

const wsP487d = join(home, 'ws-p487d')
const storeP487d = Meow.getDb(wsP487d, '.dsh-meow')
const p487dPriv = storeP487d.insert({ level: 'fact', content: 'P487 VIEW PRIVATE 鲸落坐标 77T', project: 'p487', importance: 2, keywords: ['P487', '视图', '私密', '导出', '故障'] }).id
const own487d = O.createOwnerStore(storeP487d)
void own487d.available
const now487d = Date.now()
storeP487d.db.prepare('INSERT INTO mem_owner (id, owner, scope, visibility, level, created_at, updated_at, private_since) VALUES (?,?,?,?,?,?,?,?)').run(p487dPriv, 'alice', 'private', 'private', 'fact', now487d, now487d, now487d)
storeP487d.db.exec('DROP TABLE mem_owner; CREATE VIEW mem_owner AS SELECT \'x\' AS id')
let p487dThrew = false
let p487dErr = ''
try {
  P.exportMemories({ workspace: wsP487d, format: 'jsonl', selfId: 'bob' })
} catch (err) {
  p487dThrew = true
  p487dErr = String(err?.message ?? err)
}
check(
  'P487d mem_owner 被同名坏视图占名时同样不能当作没有归属表',
  p487dThrew && /归属账|导出/.test(p487dErr),
  JSON.stringify({ threw: p487dThrew, err: p487dErr }),
)

// P488：某层表存在但读不出来时，导出不能把整层静默当空；老库缺这层表仍跳过。
const wsP488 = join(home, 'ws-p488')
const storeP488 = Meow.getDb(wsP488, '.dsh-meow')
const p488Fact = storeP488.insert({ level: 'fact', content: 'P488 FACT 公开层仍在', project: 'p488', importance: 2, keywords: ['P488', '层读取', '导出'] }).id
storeP488.insert({ level: 'lesson', content: 'P488 LESSON 这一层坏了', project: 'p488', importance: 2, keywords: ['P488', '层读取', '导出'] })
storeP488.db.exec('DROP TABLE lesson; CREATE VIEW lesson AS SELECT * FROM __p488_missing__')
storeP488.__listCache.clear()
let p488Threw = false
let p488Err = ''
try {
  P.exportMemories({ workspace: wsP488, format: 'jsonl', selfId: 'bob' })
} catch (err) {
  p488Threw = true
  p488Err = String(err?.message ?? err)
}
check(
  'P488a 某层存在但读不出来时，导出必须报错而不是静默丢掉整层',
  p488Threw && /lesson/.test(p488Err) && /读不出来|导出/.test(p488Err),
  JSON.stringify({ fact: p488Fact, threw: p488Threw, err: p488Err }),
)

const wsP488b = join(home, 'ws-p488b')
const storeP488b = Meow.getDb(wsP488b, '.dsh-meow')
storeP488b.insert({ level: 'fact', content: 'P488b OLD DB 只有部分层', project: 'p488', importance: 2, keywords: ['P488', '老库', '缺层'] })
storeP488b.db.exec('DROP TABLE lesson')
storeP488b.__listCache.clear()
let p488bOut = null
try {
  p488bOut = P.exportMemories({ workspace: wsP488b, format: 'jsonl', selfId: 'bob' })
} catch {}
check(
  'P488b 老库缺某一层表时，导出照常保留其余层',
  p488bOut?.entries === 1 && p488bOut.text.includes('P488b OLD DB'),
  JSON.stringify({ entries: p488bOut?.entries, has: p488bOut?.text?.includes('P488b OLD DB') }),
)

// P489：到期表存在但读不出来时，导出不能静默丢掉到期日；非导出读路径仍降级；老库无到期表时不建表。
const wsP489 = join(home, 'ws-p489')
const storeP489 = Meow.getDb(wsP489, '.dsh-meow')
const p489Id = storeP489.insert({ level: 'fact', content: 'P489 到期表读取故障', project: 'p489', importance: 2, keywords: ['P489', '到期', '导出'] }).id
const exp489At = Date.now() + 30 * 86400000
E.saveExpiry({ workspace: wsP489, dir: '.dsh-meow', id: p489Id, at: exp489At, hint: 'P489 截止', source: 'explicit' })
storeP489.db.exec('DROP TABLE memory_expiry; CREATE VIEW memory_expiry AS SELECT * FROM __p489_missing__')
let p489Threw = false
let p489Err = ''
try {
  P.exportMemories({ workspace: wsP489, format: 'jsonl', selfId: 'bob' })
} catch (err) {
  p489Threw = true
  p489Err = String(err?.message ?? err)
}
check(
  'P489a 到期表存在但读不出来时，导出必须报错而不是静默丢掉到期日',
  p489Threw && /到期|导出/.test(p489Err),
  JSON.stringify({ threw: p489Threw, err: p489Err }),
)
const p489Grace = E.readExpiries({ workspace: wsP489, dir: '.dsh-meow', ids: [p489Id] })
check(
  'P489b 非导出读路径 readExpiries 遇坏到期表仍降级为空 Map',
  p489Grace instanceof Map && p489Grace.size === 0,
  JSON.stringify({ size: p489Grace?.size }),
)
const wsP489c = join(home, 'ws-p489c')
const storeP489c = Meow.getDb(wsP489c, '.dsh-meow')
storeP489c.insert({ level: 'fact', content: 'P489c 老库没有到期表', project: 'p489', importance: 2, keywords: ['P489', '老库', '只读'] })
let p489cOut = null
try {
  p489cOut = P.exportMemories({ workspace: wsP489c, format: 'jsonl', selfId: 'bob' })
} catch {}
const p489cHasExpiry = Boolean(storeP489c.db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE name = 'memory_expiry'").get())
check(
  'P489c 老库没有到期表时导出仍成功，且只读导出不新建 memory_expiry 表',
  p489cOut?.entries === 1 && !p489cHasExpiry,
  JSON.stringify({ entries: p489cOut?.entries, hasTable: p489cHasExpiry }),
)

// ---------- P638 覆盖导入的预览必须与真实模式一致，给出的下一步命令要能直接执行 ----------
const wsP638 = join(home, 'ws-p638')
mkdirSync(wsP638, { recursive: true })
const storeP638 = Meow.getDb(wsP638, '.dsh-meow')
const p638Keep = 'p638existing-0001'
const p638Fresh = 'p638fresh-0002'
storeP638.insert({ level: 'fact', id: p638Keep, content: 'P638 覆盖前旧正文', project: 'p638', importance: 2, keywords: ['P638', '覆盖', '预览', '旧条目', '夹具', '导入', '替换', '计数'] })
const p638Rows = [
  { level: 'fact', id: p638Keep, content: 'P638 覆盖后的新正文', project: 'p638', importance: 2, keywords: ['P638', '覆盖', '预览', '新条目', '夹具', '导入', '替换', '计数'] },
  { level: 'fact', id: p638Fresh, content: 'P638 同批新增的正文', project: 'p638', importance: 2, keywords: ['P638', '新增', '预览', '新条目', '夹具', '导入', '替换', '计数'] },
]
const p638Text = p638Rows.map((row) => JSON.stringify(row)).join('\n') + '\n'
const p638File = join(wsP638, 'overwrite.jsonl')
writeFileSync(p638File, p638Text, 'utf8')
const p638Preview = P.importJsonl({ workspace: wsP638, text: p638Text, overwrite: true, dryRun: true })
check(
  'P638a 覆盖预览如实区分新增与替换：两条会写、其中替换一条，不再把已有 id 全算成跳过',
  p638Preview.status === 'dry-run' && p638Preview.entries === 2 && p638Preview.skipped === 0 && p638Preview.wouldInsert === 2 && p638Preview.wouldReplace === 1,
  JSON.stringify({ status: p638Preview.status, entries: p638Preview.entries, skipped: p638Preview.skipped, wouldInsert: p638Preview.wouldInsert, wouldReplace: p638Preview.wouldReplace }),
)
const p638Cli = spawnSync(process.execPath, [join(root, 'bin', 'macro-memory.mjs'), 'import', p638File, '--cwd', wsP638, '--overwrite'], { env: { ...process.env, DSH_HOME: home }, encoding: 'utf8' })
const p638Out = String(p638Cli.stdout ?? '')
check(
  'P638b CLI 预览在 --overwrite 下报两条会写、替换一条、零跳过，并保留可复制的替换开关与印',
  p638Cli.status === 0 && /会写：\s*2 条（其中替换 1 条）/.test(p638Out) && /会跳过：\s*0 条/.test(p638Out) && p638Out.includes('--overwrite') && p638Out.includes(`--apply=${p638Preview.stamp}`),
  JSON.stringify({ status: p638Cli.status, out: p638Out, err: p638Cli.stderr, stderr: p638Cli.stderr }).slice(0, 900),
)
const p638Kept = P.importJsonl({ workspace: wsP638, text: p638Text, overwrite: false, dryRun: true })
check(
  'P638c 阴性对照：不带 overwrite 的预览仍报只新增一条、跳过已有一条，推荐补 --overwrite',
  p638Kept.status === 'dry-run' && p638Kept.skipped === 1 && p638Kept.wouldInsert === 1 && !p638Kept.wouldReplace,
  JSON.stringify({ status: p638Kept.status, skipped: p638Kept.skipped, wouldInsert: p638Kept.wouldInsert, wouldReplace: p638Kept.wouldReplace }),
)
const p638Real = spawnSync(process.execPath, [join(root, 'bin', 'macro-memory.mjs'), 'import', p638File, '--cwd', wsP638, '--overwrite', `--apply=${p638Preview.stamp}`], { env: { ...process.env, DSH_HOME: home }, encoding: 'utf8' })
const p638After = storeP638.db.prepare('SELECT id, content FROM fact WHERE id IN (?, ?) ORDER BY id').all(p638Keep, p638Fresh)
check(
  'P638d 按预览保留的开关与印真写：新增一条、替换一条、跳过零条，旧正文确已换成新正文',
  p638Real.status === 0 && p638After.length === 2 && p638After.find((row) => row.id === p638Keep)?.content === 'P638 覆盖后的新正文' && p638After.find((row) => row.id === p638Fresh)?.content === 'P638 同批新增的正文' && /导入完成：写进 2 条 · 跳过 0 条 · 替换 1 条/.test(String(p638Real.stdout ?? '')),
  JSON.stringify({ status: p638Real.status, rows: p638After, out: p638Real.stdout, err: p638Real.stderr }).slice(0, 900),
)

// ---------- P658 导入拒绝互相矛盾的 scope / visibility，不能把声明 private 的条目录成公开 ----------
const wsP658 = join(home, 'ws-p658')
mkdirSync(wsP658, { recursive: true })
const p658Row = (id, owner, scope, visibility, rest = {}) => JSON.stringify({ id, level: 'fact', content: `P658 ${id} 可见范围校验`, project: 'p658', importance: 3, keywords: ['P658', '归属', '私密', '冲突', '导入'], owner, scope, visibility, ...rest }) + '\n'
const p658Conflict = p658Row('p658conflict-0001', 'alice', 'workspace', 'private')
const p658Dry = P.importJsonl({ workspace: wsP658, text: p658Conflict, dryRun: true })
check(
  'P658a scope=workspace 与 visibility=private 的导入整行拒绝，预览不当作可写',
  p658Dry.status === 'invalid' && p658Dry.invalid.length === 1 && p658Dry.entries === 0 && /scope|visibility|冲突|不一致/.test([p658Dry.why, p658Dry.invalid[0]?.why].join(' ')) && /private/.test([p658Dry.why, p658Dry.invalid[0]?.why].join(' ')),
  JSON.stringify({ status: p658Dry.status, entries: p658Dry.entries, invalid: p658Dry.invalid, why: p658Dry.why }),
)
const p658Global = P.importJsonl({ workspace: wsP658, text: p658Row('p658global-0002', 'alice', 'global', 'private'), dryRun: true })
check('P658b scope=global 与 visibility=private 的组合同样拒绝', p658Global.status === 'invalid' && p658Global.invalid.length === 1 && p658Global.entries === 0, JSON.stringify({ status: p658Global.status, invalid: p658Global.invalid }))
const p658Reverse = P.parseJsonl(p658Row('p658reverse-0003', 'alice', 'private', 'workspace'))
check('P658c 反向矛盾 scope=private 与 visibility=workspace 也拒绝，不靠优先级偷偷决定边界', p658Reverse.invalid.length === 1 && p658Reverse.entries.length === 0, JSON.stringify({ invalid: p658Reverse.invalid, entries: p658Reverse.entries.length }))
const p658Private = p658Row('p658private-0004', 'alice', 'private', 'private')
const p658Plan = P.importJsonl({ workspace: wsP658, text: p658Private, dryRun: true })
const p658Done = P.importJsonl({ workspace: wsP658, text: p658Private, dryRun: false, apply: p658Plan.stamp })
const storeP658 = Meow.getDb(wsP658, '.dsh-meow')
const ownP658 = O.createOwnerStore(storeP658)
const p658Saved = storeP658.db.prepare('SELECT owner, scope, visibility, private_since FROM mem_owner WHERE id = ?').get('p658private-0004')
check(
  'P658d 正对照：一致的 private 仍可导入，归属保存且只对 alice 可见',
  p658Done.status === 'imported' && p658Saved?.owner === 'alice' && p658Saved?.scope === 'private' && p658Saved?.visibility === 'private' && Number(p658Saved?.private_since) > 0 && ownP658.hiddenFor('bob').has('p658private-0004') && !ownP658.hiddenFor('alice').has('p658private-0004'),
  JSON.stringify({ status: p658Done.status, saved: p658Saved, bobHides: [...ownP658.hiddenFor('bob')], aliceHides: [...ownP658.hiddenFor('alice')] }),
)
const p658ViaVisibility = p658Row('p658viavis-0005', 'alice', undefined, 'private')
const p658ViaPlan = P.parseJsonl(p658ViaVisibility)
check('P658e 只写 visibility=private、scope 留空并有 owner 的旧格式仍兼容', p658ViaPlan.invalid.length === 0 && p658ViaPlan.entries.length === 1 && p658ViaPlan.entries[0].visibility === 'private' && p658ViaPlan.entries[0].owner === 'alice', JSON.stringify({ invalid: p658ViaPlan.invalid, entries: p658ViaPlan.entries.length }))

// ---------- P659 坏到期值不得静默变成永不过期 ----------
const p659Row = (id, expires_at) => JSON.stringify({ id, level: 'fact', content: 'P659 到期字段校验 ' + id, ...(expires_at === undefined ? {} : { expires_at }) }) + '\n'
const p659BadValues = ['garbage', '2027-01-01T00:00:00Z', -1, 0, true, { at: 1 }]
const p659Plans = p659BadValues.map((val, i) => P.parseJsonl(p659Row('p659bad-' + i, val)))
check(
  'P659a 非正数/非数值的到期时间逐行拒绝，不静默归为 null 或 1970 年',
  p659Plans.every((r) => r.entries.length === 0 && r.invalid.length === 1 && /expires_at/.test(r.invalid[0].why) && /到期/.test(r.invalid[0].why)),
  JSON.stringify(p659Plans.map((r) => ({ entries: r.entries.length, invalid: r.invalid }))),
)
const p659Null = P.parseJsonl(p659Row('p659null-0001', null))
const p659Omitted = P.parseJsonl(p659Row('p659omit-0002', undefined))
check(
  'P659b 对照：显式 null 或省略到期字段仍是合法永不过期，不混入改写或坏行',
  p659Null.entries.length === 1 && p659Omitted.entries.length === 1 && p659Null.entries[0].expires_at === null && p659Omitted.entries[0].expires_at === null && p659Null.coerced.length === 0 && p659Omitted.coerced.length === 0 && p659Null.invalid.length === 0 && p659Omitted.invalid.length === 0,
  JSON.stringify({ nullRow: p659Null, omittedRow: p659Omitted }),
)
const p659At = Date.parse('2031-05-06T07:08:09Z')
const p659Good = P.parseJsonl(p659Row('p659num-0001', p659At) + p659Row('p659str-0002', String(p659At)))
check(
  'P659c 对照：正数毫秒时间戳及其数字字符串仍原样识别',
  p659Good.invalid.length === 0 && p659Good.entries.length === 2 && p659Good.entries[0].expires_at === p659At && p659Good.entries[1].expires_at === p659At && p659Good.coerced.length === 0,
  JSON.stringify(p659Good),
)
const wsP659 = join(home, 'ws-p659')
const p659Text = p659BadValues.map((val, i) => p659Row('p659real-' + i, val)).join('')
const p659Dry = P.importJsonl({ workspace: wsP659, text: p659Text })
check(
  'P659d 预览不把坏到期行算成待导入，也不预告会写到期日',
  p659Dry.status === 'invalid' && p659Dry.entries === 0 && p659Dry.invalid.length === p659BadValues.length && p659Dry.expiry === 0 && p659Dry.coerced.length === 0,
  JSON.stringify({ status: p659Dry.status, entries: p659Dry.entries, invalid: p659Dry.invalid, expiry: p659Dry.expiry, coerced: p659Dry.coerced }),
)
const p659Db = P.portableDbPath({ workspace: wsP659, dir: '.dsh-meow' })
const p659Real = P.importJsonl({ workspace: wsP659, text: p659Text, dryRun: false, apply: P.importStamp({ text: p659Text, dbPath: p659Db }) })
check(
  'P659e 带正确印也整批拒绝坏到期值，不创建库、不写正文或到期记录',
  p659Real.status === 'invalid' && p659Real.inserted === 0 && p659Real.entries === 0 && p659Real.invalid.length === p659BadValues.length && !existsSync(p659Db),
  JSON.stringify({ status: p659Real.status, inserted: p659Real.inserted, invalid: p659Real.invalid, dbExists: existsSync(p659Db) }),
)

// ---------- P725 敏感号码先验型：卡组织前缀与真实历法 ----------
const p725Card = (prefix) => {
  for (let digit = 0; digit <= 9; digit += 1) {
    const s = `${prefix}${'0'.repeat(15 - prefix.length)}${digit}`
    if (P.luhnOk(s)) return s
  }
  throw new Error(`P725 fixture prefix has no Luhn check digit: ${prefix}`)
}
const p725Mc2200 = p725Card('2200')
const p725Mc2221 = p725Card('2221')
const p725Mc2720 = p725Card('2720')
const p725Mc2721 = p725Card('2721')
check(
  'P725a 万事达 2 系列区间端点：2221、2720 通过，2200 不通过',
  [p725Mc2200, p725Mc2221, p725Mc2720].every((s) => P.luhnOk(s)) && !P.cardIinOk(p725Mc2200) && P.cardIinOk(p725Mc2221) && P.cardIinOk(p725Mc2720),
  JSON.stringify({ '2200': P.cardIinOk(p725Mc2200), '2221': P.cardIinOk(p725Mc2221), '2720': P.cardIinOk(p725Mc2720) }),
)
check(
  'P725b 万事达 2 系列上界外 2721 与 2799 不通过，四数字前缀不按单字符宽放',
  [p725Mc2721, p725Card('2799')].every((s) => P.luhnOk(s)) && !P.cardIinOk(p725Mc2721) && !P.cardIinOk(p725Card('2799')),
  JSON.stringify({ '2721': P.cardIinOk(p725Mc2721), '2799': P.cardIinOk(p725Card('2799')) }),
)
const p725Id = (year, month, day) => {
  const base = `110105${year}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}001`
  const w = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2]
  const sum = [...base].reduce((total, digit, i) => total + Number(digit) * w[i], 0)
  return base + '10X98765432'[sum % 11]
}
const p725BadDates = [[1999, 2, 31], [2000, 2, 30], [2001, 4, 31], [2023, 2, 29], [1900, 2, 29]]
const p725GoodDates = [[2000, 2, 29], [2024, 2, 29], [2001, 4, 30], [1999, 12, 31]]
check(
  'P725c 校验码正确也不把不存在的日历日期当身份证：二月超日、四月三十一日、平年二月二十九日',
  p725BadDates.every(([y, m, d]) => P.cnIdOk(p725Id(y, m, d)) === false),
  JSON.stringify(p725BadDates.map(([y, m, d]) => [p725Id(y, m, d), P.cnIdOk(p725Id(y, m, d))])),
)
check(
  'P725d 历法正控：2000 年闰日、2024 年闰日、4 月 30 日及年末均继续识别',
  p725GoodDates.every(([y, m, d]) => P.cnIdOk(p725Id(y, m, d)) === true),
  JSON.stringify(p725GoodDates.map(([y, m, d]) => [p725Id(y, m, d), P.cnIdOk(p725Id(y, m, d))])),
)
check(
  'P725e 导出敏感扫描不把越界卡前缀与假日期报成疑似敏感号码',
  P.scanSensitive([p725Mc2200, p725Mc2721, p725Id(2001, 4, 31)].join('\n')).length === 0,
  JSON.stringify(P.scanSensitive([p725Mc2200, p725Mc2721, p725Id(2001, 4, 31)].join('\n'))),
)
check(
  'P725f 导出敏感扫描仍识别区间内卡号与真实闰日身份证，各一处',
  JSON.stringify(P.scanSensitive(`${p725Mc2221}\n${p725Id(2024, 2, 29)}`).map((h) => h.kind)) === '["bank-card","cn-id"]',
  JSON.stringify(P.scanSensitive(`${p725Mc2221}\n${p725Id(2024, 2, 29)}`)),
)
check(
  'P725g 原有其他卡组织形态不受 2 系列区间收紧影响：Visa、银联、JCB 仍识别',
  ['4', '62', '35'].every((prefix) => P.cardIinOk(p725Card(`${prefix}${'0'.repeat(3)}`))),
  JSON.stringify(['4', '62', '35'].map((prefix) => P.cardIinOk(p725Card(`${prefix}000`)))),
)

// ---------- P731 事务回滚后，错误回执不保留已回滚的写入计数 ----------
const wsP731 = join(home, 'ws-p731')
mkdirSync(wsP731, { recursive: true })
const p731Store = Meow.getDb(wsP731, '.dsh-meow')
const p731Db = P.portableDbPath({ workspace: wsP731, dir: '.dsh-meow' })
const p731Row = (id, content) => JSON.stringify({ id, level: 'fact', content, importance: 2, status: 'active', keywords: ['p731', '导入', '回滚', '计数', '事务', '探针', '证据', '实际'], created_at: 1796000000000 })
const p731Import = (text, overwrite = false) => P.importJsonl({ workspace: wsP731, text, overwrite, dryRun: false, apply: P.importStamp({ text, dbPath: p731Db }) })
const p731Rows = () => p731Store.db.prepare('SELECT id, content FROM fact ORDER BY id').all().map((r) => ({ id: String(r.id), content: String(r.content) }))
p731Store.db.exec("CREATE TRIGGER p731_block BEFORE INSERT ON fact WHEN NEW.content = 'P731 poison' BEGIN SELECT RAISE(ABORT, 'P731 injected insert failure'); END;")
const p731FreshText = `${p731Row('p731fresh-0001', 'P731 first row fits')}\n${p731Row('p731fresh-0002', 'P731 poison')}\n`
const p731Fresh = p731Import(p731FreshText)
const p731FreshRows = p731Rows()
check(
  'P731a 第二条插入失败并回滚：状态为 error，已写入计数归零，库里两条都不在',
  p731Fresh.status === 'error' && p731Fresh.why.includes('P731 injected insert failure') && p731Fresh.inserted === 0 && p731Fresh.replaced === 0 && p731FreshRows.length === 0,
  JSON.stringify({ status: p731Fresh.status, inserted: p731Fresh.inserted, replaced: p731Fresh.replaced, why: p731Fresh.why, rows: p731FreshRows }),
)
const p731Old = 'P731 old content before failed overwrite'
const p731Seed = p731Import(p731Row('p731old-0001', p731Old) + '\n')
const p731OverwriteText = `${p731Row('p731old-0001', 'P731 replacement rolled back')}\n${p731Row('p731bad-0002', 'P731 poison')}\n`
const p731Overwrite = p731Import(p731OverwriteText, true)
const p731AfterFail = p731Rows()
check(
  'P731b 覆盖中途失败：删旧与写新一起回滚，已替换与已写入都不计数，旧正文仍在',
  p731Seed.status === 'imported' && p731Seed.inserted === 1 && p731Overwrite.status === 'error' && p731Overwrite.inserted === 0 && p731Overwrite.replaced === 0 && p731AfterFail.length === 1 && p731AfterFail[0].id === 'p731old-0001' && p731AfterFail[0].content === p731Old,
  JSON.stringify({ seed: [p731Seed.status, p731Seed.inserted], status: p731Overwrite.status, inserted: p731Overwrite.inserted, replaced: p731Overwrite.replaced, why: p731Overwrite.why, rows: p731AfterFail }),
)
p731Store.db.exec('DROP TRIGGER p731_block')
const p731Recovered = p731Import(p731OverwriteText, true)
const p731AfterOk = p731Rows()
check(
  'P731c 故障解除后覆盖正控：仍正确报告已写入 2、已替换 1，新旧两行实际落库',
  p731Recovered.status === 'imported' && p731Recovered.inserted === 2 && p731Recovered.replaced === 1 && p731Recovered.skipped === 0 && p731AfterOk.length === 2 && p731AfterOk.some((r) => r.id === 'p731old-0001' && r.content === 'P731 replacement rolled back') && p731AfterOk.some((r) => r.id === 'p731bad-0002' && r.content === 'P731 poison'),
  JSON.stringify({ status: p731Recovered.status, inserted: p731Recovered.inserted, replaced: p731Recovered.replaced, skipped: p731Recovered.skipped, rows: p731AfterOk }),
)

console.log(failures === 0 ? 'PASS 导出/导入无损 + 敏感扫描全过' : `FAIL ${failures}/${checks} 条不成立`)
try { Meow.closeAllDbs?.() } catch {}
try { rmSync(home, { recursive: true, force: true }) } catch {}
process.exit(failures === 0 ? 0 : 1)
