/**
 * probe-packtool.mjs —— 「同一段对话的相邻轮并成一块」在**工具层**的判据（0.29.0 · K1）
 *
 * 为什么要有这一支：引擎里的 `packHits` 只是纯函数，谁都能调；真正会被用到的入口是
 * `memory_search({pack: true})`。工具层的接线有三处最容易接错，而且错法都很安静：
 *   ① 打包插在了 `search()` 里面——工具路径给 `search()` 的 k 是 docs.length（先全排再切），
 *      于是整段会话被并成一块，回执只剩一条；
 *   ② 打包改动了排序或分数（它只许换「回执位」，不许换名次）；
 *   ③ 关着的时候回执形状变了（多出 `ids` / `pack` 字段，或渲染多一行）。
 *
 * 做法：临时 DSH_HOME + 临时工作区，CLI 写真记忆（走真库），再把这几条的 source_session
 * 改成同一个（模拟「同一段会话里连续写下」），然后对着 `searchTool` 的两档做逐位比较。
 * 全程只碰临时目录。
 */
import { root } from './_root.mjs'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const home = mkdtempSync(join(tmpdir(), 'macro-packtool-home-'))
process.env.DSH_HOME = home
const ws = join(home, 'ws')
mkdirSync(ws, { recursive: true })
mkdirSync(join(home, 'storages'), { recursive: true })
writeFileSync(
  join(home, 'storages', 'workspace.json'),
  JSON.stringify({
    unit: { name: 'workspace', version: 2 },
    tables: { workspaces: { ws: { path: ws, title: 'probe-packtool' } } },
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

function cli(...args) {
  const r = spawnSync(process.execPath, [join(root, 'bin', 'macro-memory.mjs'), ...args], {
    cwd: ws,
    env: { ...process.env, DSH_HOME: home },
    encoding: 'utf8',
  })
  return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}` }
}

// ---------- P0 造样本：四条同一个话题、彼此不重复的记忆 ----------
const LINES = [
  ['部署脚本', '发布前先跑 rsync 到 staging，再建 symlink 切流，回滚只要把链接指回上一版。'],
  ['部署流程', '部署分三步：冻结写入、跑迁移、切 symlink；任何一步失败就停在原地等人。'],
  ['发布检查', '发布检查清单只有四条：迁移可回滚、健康检查绿、日志无新 ERROR、监控面板无尖刺。'],
  ['回滚演练', '每月做一次回滚演练，专挑周五下午，练的是「人慌了还记不记得那三条命令」。'],
]
for (const [, content] of LINES) {
  const r = cli('remember', content, '--project=探针', '--level=fact', '--importance=3', '--keywords=部署,发布,回滚,rsync,symlink,staging')
  if (r.code !== 0) {
    console.log('FAIL  P0 写样本记忆失败：' + r.out.slice(0, 200))
    process.exit(1)
  }
}
// ---------- P0b 把它们标成同一段会话 ----------
const dbPath = join(ws, '.dsh-meow', 'memory.db')
{
  const db = new DatabaseSync(dbPath)
  // P0 的判决挪到这里：上面只看了 CLI 退出码，真正要证的是四条正文都进了库。
  const got = db.prepare(`SELECT COUNT(*) AS n FROM fact WHERE content IN (${LINES.map(() => '?').join(',')})`).get(...LINES.map(([, c]) => c))
  check('P0 四条样本都写进了真库（按正文查得到）', Number(got?.n) === LINES.length, `库里 ${Number(got?.n ?? 0)}/${LINES.length}`)
  const upd = db.prepare(`UPDATE fact SET source_session = 'probe-packtool-sess' WHERE content IN (${LINES.map(() => '?').join(',')})`)
  const info = upd.run(...LINES.map(([, c]) => c))
  db.close()
  check('P0b 四条都被标成同一段会话', Number(info.changes) === LINES.length, `changes=${String(info.changes)}`)
}

// 两条「另一个话题」的记忆：用来验工具路径的锚点门（真库的 session 是混话题的）
const COLOR = [
  ['配色方案', '主色是深海蓝配米白，强调色只用一点珊瑚橙，别超过一成面积。'],
  ['字体选择', '正文用思源宋体，标题用思源黑体，字号差两个档，行高 1.7。'],
]
for (const [, content] of COLOR) {
  const r = cli('remember', content, '--project=探针', '--level=fact', '--importance=3', '--keywords=配色,字体,深海蓝,思源')
  if (r.code !== 0) {
    console.log('FAIL  P0c 写对照记忆失败：' + r.out.slice(0, 200))
    process.exit(1)
  }
}
{
  const db = new DatabaseSync(dbPath)
  const upd = db.prepare(`UPDATE fact SET source_session = 'probe-packtool-sess' WHERE content IN (${COLOR.map(() => '?').join(',')})`)
  const info = upd.run(...COLOR.map(([, c]) => c))
  db.close()
  check('P0c 两条对照记忆也标成同一段会话（混话题）', Number(info.changes) === COLOR.length, `changes=${String(info.changes)}`)
}

// ---------- P1 开关两档：关着一条 ids 都不带 ----------
const Meow = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
const exec = { agent: { session: { header: { cwd: ws } } }, agentId: 'probe-packtool' }
const tool = Meow.searchTool('.dsh-meow', () => ({}))
const args = { query: '部署 发布 回滚', k: 5, band_keep: false, min_rel: 0 }
const rOff = await tool.execute({ ...args }, exec)
const rOn = await tool.execute({ ...args, pack: true }, exec)

check('P1 关着时没有任何一条带 ids', (rOff.hits ?? []).every((h) => !('ids' in h)), `${(rOff.hits ?? []).length} 条`)
check('P1b 关着时没有任何一条带 pack', (rOff.hits ?? []).every((h) => !('pack' in h)))
check('P1c 开着时回执条数只减不增', (rOn.hits ?? []).length <= (rOff.hits ?? []).length, `${(rOff.hits ?? []).length} → ${(rOn.hits ?? []).length}`)
check('P1d 开着时至少并出一块（四条样本同段相邻）', (rOn.hits ?? []).some((h) => Array.isArray(h.ids) && h.ids.length > 1))

// ---------- P2 名次不动：块的位次 = 块内最高分那条原来的位次 ----------
const offIds = (rOff.hits ?? []).map((h) => h.id)
const onTop = rOn.hits?.[0]
check('P2 第一名没变（打包只换回执位，不换名次）', String(onTop?.id) === String(offIds[0]), `${String(offIds[0])} vs ${String(onTop?.id)}`)
const offScoreOf = new Map((rOff.hits ?? []).map((h) => [String(h.id), Number(h.score ?? 0)]))
check('P2b 块的分数 = 块内最高分（不是求和）', (rOn.hits ?? []).every((h) => !h.ids || Number(h.score ?? 0) === Math.max(...h.ids.map((id) => offScoreOf.get(String(id)) ?? -1))))

// ---------- P3 块的内容与成员顺序 ----------
const block = (rOn.hits ?? []).find((h) => Array.isArray(h.ids) && h.ids.length > 1)
check('P3 块带完整几何（n / lo / hi / session）', block?.pack?.n === block?.ids?.length && typeof block?.pack?.lo === 'number' && typeof block?.pack?.hi === 'number' && typeof block?.pack?.session === 'string', JSON.stringify(block?.pack))
const members = (block?.ids ?? []).map((id) => (rOff.hits ?? []).find((h) => String(h.id) === String(id)))
check('P3b 块内成员都是这一问已入选的命中', members.every((m) => m !== undefined), `${members.length} 个`)
check('P3c 块正文按写下顺序连着排（库的列表是倒序，这里必须按 created_at 翻正）', (block?.content ?? '') === LINES.map(([, c]) => c).join('\n'), String(block?.content ?? '').slice(0, 40))

// ---------- P4 渲染：开着时先说明「这是几轮拼的」，关着时一个字都不多 ----------
const renderOf = (value) => {
  const render = typeof tool.render === 'function' ? tool.render : tool.output?.render
  return (render(args, value) ?? []).map((b) => b.text).join('\n')
}
const textOn = renderOf(rOn)
const textOff = renderOf(rOff)
check('P4 开着时渲染有一行「同一段对话的 N 轮并成一块」', /同一段对话的 \d+ 轮并成一块/u.test(textOn))
check('P4b 关着时渲染没有这一行', !/并成一块/u.test(textOff))

// ---------- P5 不传 / 传 false 都与老版逐位相同 ----------
const rFalse = await tool.execute({ ...args, pack: false }, exec)
check('P5 pack:false 与不传逐位相同（id + 顺序 + 字段集）', JSON.stringify(rFalse.hits?.map((h) => [h.id, Object.keys(h).sort()])) === JSON.stringify(rOff.hits?.map((h) => [h.id, Object.keys(h).sort()])))

// ---------- P6 工具层锚点门：同一个 session 里的另一个话题不许被并进块 ----------
// 真库的 session 是「一次工作会话」，只按轮距并块会把相邻但不相干的条目拼到一起；
// 工具路径默认走 anchor 模式（引擎里 `mode: 'anchor'`），这一条就钉这个默认。
const rColors = await tool.execute({ query: '配色 字体 深海蓝', k: 4, band_keep: false, min_rel: 0 }, exec)
check('P6 对照话题能被检索到（否则这一条判据没有意义）', (rColors.hits ?? []).length >= 1, `${(rColors.hits ?? []).length} 条`)
// 话题按**正文**判，不按「哪一问取回来的」判：同一段会话里两问的候选会互相串。
const rPlain = await tool.execute({ query: '部署 回滚 配色 字体', k: 10, band_keep: false, min_rel: 0 }, exec)
const bodyOf = new Map((rPlain.hits ?? []).map((h) => [String(h.id), String(h.content ?? '')]))
const topicOf = (id) => (/配色|字体|深海蓝|宋体|珊瑚/u.test(bodyOf.get(String(id)) ?? '') ? 'visual' : 'deploy')
const rMix = await tool.execute({ query: '部署 回滚 配色 字体', k: 8, band_keep: false, min_rel: 0, pack: true }, exec)
const mixedBlocks = (rMix.hits ?? []).filter((h) => Array.isArray(h.ids) && h.ids.length > 1)
const crossBlocks = mixedBlocks.filter((h) => new Set(h.ids.map(topicOf)).size > 1)
check('P6b 锚点门开着时，跨话题的两条不会被并进同一块', crossBlocks.length === 0, JSON.stringify(mixedBlocks.map((h) => [h.ids, h.ids.map(topicOf)])))
check('P6c 同话题的照样并块（门不是「一律不并」）', mixedBlocks.some((h) => new Set(h.ids.map(topicOf)).size === 1), JSON.stringify(mixedBlocks.map((h) => [h.ids, h.ids.map(topicOf)])))

console.log('')
if (failures > 0) {
  console.log(`FAIL · probe-packtool ${checks - failures}/${checks}`)
  process.exit(1)
}
console.log(`ALL PASS · probe-packtool ${checks}/${checks}`)
