/**
 * W5 · F5 命中词探针：每条回执到底说不说得清「凭什么取到它」。
 *
 * 为什么要有这一支：分档（W1）只回答「强/中/弱」，用户拿到 20 条仍然不知道为什么是这 20 条。
 * F5 的做法是给每条挂一行 `命中词：A、B`——问句里**真正出现在这条记忆里**的词。
 * 这一行最容易自欺的三种写法，必须各有一条判据守着：
 *   ① 把问句照抄一遍（用户一眼看出没用：`命中词：怎么、的、我`）；
 *   ② 把汉字二元组直接印出来（`部署脚本` 变成 `部署、署脚、脚本`，第三行那种碎片看着像 bug）；
 *   ③ 一个词都没对上时仍然印一行空的「命中词：」——那不是证据，是噪声。
 *
 * 做法：临时 DSH_HOME + 一个临时工作区，用 CLI 写三条真记忆（走真库、真检索），
 * 再断言：渲染里有这行 / 词都在问句里 / 每个词确实出现在该条正文或关键词里 / 最长匹配不留碎片 /
 * 对不上就不印 / 关掉开关逐位退回（没有 matched 字段、没有这行、命中顺序一条不变）。
 * 全程只碰临时目录。
 */
import { root } from './_root.mjs'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const home = mkdtempSync(join(tmpdir(), 'macro-hitwords-home-'))
process.env.DSH_HOME = home
const ws = join(home, 'ws')
mkdirSync(ws, { recursive: true })
mkdirSync(join(home, 'storages'), { recursive: true })
writeFileSync(
  join(home, 'storages', 'workspace.json'),
  JSON.stringify({
    unit: { name: 'workspace', version: 2 },
    tables: { workspaces: { ws: { path: ws, title: 'probe-hitwords' } } },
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

// ---------- H0 造样本：三条互不重叠的真记忆 ----------
const SAMPLES = [
  ['部署脚本用 rsync 同步到 staging，回滚只切 symlink。', '部署,rsync,staging,symlink,回滚,同步,脚本,发布', '发布'],
  ['缓存键用 sha256 前十六位，过期时间固定三百秒。', '缓存,sha256,过期,十六位,三百秒,键值,TLL,命中率', '缓存'],
  ['数据库连接池上限二十，超过就排队而不是报错。', '数据库,连接池,上限,排队,报错,并发,超时,容量', '容量'],
]
for (const [content, keywords, project] of SAMPLES) {
  const r = cli('remember', content, '--level', 'fact', '--project', project, '--keywords', keywords)
  check('H0 样本写入', r.code === 0 && /记忆已写入/u.test(r.out), content.slice(0, 12) + '…')
}

// ---------- H1 渲染里真有这行 ----------
const q1 = '部署脚本 rsync 怎么回滚'
const s1 = cli('search', q1)
check('H1 回执行里出现「命中词：」', /命中词：/u.test(s1.out), s1.out.split('\n').find((l) => l.includes('命中词：')) ?? '(没有)')

const m1 = (s1.out.match(/命中词：(.+)/u) ?? [])[1] ?? ''
const words1 = m1.split('、').map((w) => w.trim()).filter((w) => w.length > 0)

// ---------- H2 词都来自问句 ----------
check(
  'H2 每个命中词都出现在问句里',
  words1.length > 0 && words1.every((w) => q1.toLowerCase().includes(w.toLowerCase())),
  words1.join(' / '),
)

// ---------- H3 每个词真的长在这条记忆身上 ----------
const first = SAMPLES[0]
const hay = `${first[0]} ${first[1]}`.toLowerCase()
check(
  'H3 每个命中词都出现在该条正文或关键词里',
  words1.length > 0 && words1.every((w) => hay.includes(w.toLowerCase())),
  words1.join(' / '),
)

// ---------- H4 最长匹配：不留跨词碎片 ----------
check('H4 最长匹配：整段「部署脚本」留下', words1.includes('部署脚本'), words1.join(' / '))
check('H4b 不留二元组碎片「署脚」', !words1.includes('署脚'), words1.join(' / '))

// ---------- H5 上限与去重 ----------
const longQ = '部署脚本 rsync staging symlink 回滚 同步 脚本 发布 怎么 才 稳'
const s5 = cli('search', longQ)
const m5 = ((s5.out.match(/命中词：(.+)/u) ?? [])[1] ?? '').split('、').map((w) => w.trim()).filter((w) => w.length > 0)
check('H5 命中词最多 6 个', m5.length <= 6, `${m5.length} 个`)
check('H5b 命中词不重复', new Set(m5).size === m5.length, m5.join(' / '))

// ---------- H6 对不上就不印（不是「印一行空的」） ----------
const s6 = cli('search', '量子纠缠 超导磁悬浮')
check('H6 一个词都对不上时不印「命中词：」', !/命中词：/u.test(s6.out), s6.out.split('\n')[0]?.slice(0, 40) ?? '')
const s6b = cli('search', '的了吗呢')
check('H6b 只给虚词时不印「命中词：」', !/命中词：/u.test(s6b.out), s6b.out.split('\n')[0]?.slice(0, 40) ?? '')

// ---------- H7 开关：关掉即逐位退回（字段不出现、行不印、顺序不变） ----------
const Meow = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
const exec = { agent: { session: { header: { cwd: ws } } }, agentId: 'probe-hitwords' }
const on = Meow.searchTool('.dsh-meow', () => ({ hitWords: true }))
const off = Meow.searchTool('.dsh-meow', () => ({ hitWords: false }))
const args7 = { query: q1, k: 5 }
const rOn = await on.execute(args7, exec)
const rOff = await off.execute(args7, exec)
const hasMatched = (r) => (r.hits ?? []).some((h) => Array.isArray(h.matched) && h.matched.length > 0)
check('H7 开关开着时 hits 带 matched', hasMatched(rOn), `${(rOn.hits ?? []).length} 条`)
check('H7b 开关关掉时一条都不带 matched', !hasMatched(rOff))
check('H7c 开关关掉时字段整个不出现', (rOff.hits ?? []).every((h) => !('matched' in h)))

const renderOf = (tool, args, value) => {
  const render = typeof tool.render === 'function' ? tool.render : tool.output?.render
  if (typeof render !== 'function') throw new Error('这个工具对象没有 render（output.render 也没有）')
  return (render(args, value) ?? []).map((b) => b.text).join('\n')
}
const textOn = renderOf(on, args7, rOn)
const textOff = renderOf(off, args7, rOff)
check('H7d 开关关掉时渲染不印「命中词：」', !textOff.includes('命中词：'))
check('H7e 开关关掉后命中顺序一条不变', JSON.stringify((rOn.hits ?? []).map((h) => h.id)) === JSON.stringify((rOff.hits ?? []).map((h) => h.id)))

// ---------- H8 命中词不进 JSON 之外的旁路：顺序仍是分数顺序 ----------
const scores = (rOn.hits ?? []).map((h) => Number(h.score ?? 0))
check(
  'H8 matched 不影响排序（分数单调不升）',
  scores.every((v, i) => i === 0 || scores[i - 1] >= v - 1e-9),
  scores.slice(0, 4).join(' ≥ '),
)

// 进程里还攥着 sqlite 句柄，Windows 上删目录会 EPERM——清理失败不算判据失败，临时目录交给系统清。
try {
  rmSync(home, { recursive: true, force: true, maxRetries: 5 })
} catch {
  // 忽略：临时目录残留不影响判据
}
console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}  ${checks} checks`)
process.exit(failures === 0 ? 0 : 1)
