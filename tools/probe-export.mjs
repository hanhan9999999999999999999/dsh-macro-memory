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
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

console.log(failures === 0 ? 'PASS 导出/导入无损 + 敏感扫描全过' : `FAIL ${failures}/${checks} 条不成立`)
try { Meow.closeAllDbs?.() } catch {}
try { rmSync(home, { recursive: true, force: true }) } catch {}
process.exit(failures === 0 ? 0 : 1)
