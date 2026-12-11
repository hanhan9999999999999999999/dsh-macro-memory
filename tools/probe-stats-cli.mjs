/**
 * 探针：`macro-memory stats` 说的是不是库的真话（0.53.1）
 *
 * 为什么要有这一支：帮助原来写「库规模与工具清单」，实际只把 `memory_admin action=stats`
 * 的**星图概况**原样打出来。用户刚 remember 完跑 stats，看到「0 条记忆 / 0 个连接」，
 * 合理反应是「我刚写的记忆丢了」。这不是排版问题，是两本账被当成一本。
 *
 * 四条硬口径：
 *  1) 库账必须先出现，且条数与 remember / forget / --stale 之后的状态一致（active/stale/archived 分开数）；
 *  2) 星图单独一节，且「图空 ≠ 库空」要在图空时说出来；
 *  3) `stats` 只读：空工作区里跑一次，不许建出 `.dsh-meow/`；
 *  4) 布尔开关不许吃命令：`macro-memory --no-nebula stats` 必须还是 stats，不是打帮助退 1。
 *
 * 隔离：每个用例自己 mkdtemp 一份 `DSH_HOME` + 一个工作区；跑完删目录。
 */
import { root } from './_root.mjs'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const bin = join(root, 'bin', 'macro-memory.mjs')

let pass = 0
let fail = 0
const bad = []
function ok(name, cond, detail) {
  if (cond) {
    pass++
    console.log('PASS ' + name + (detail ? '  ' + detail : ''))
  } else {
    fail++
    bad.push(name + (detail ? '  ' + detail : ''))
    console.log('FAIL ' + name + (detail ? '  ' + detail : ''))
  }
}

const made = []
function sandbox(tag = 'stats') {
  const home = mkdtempSync(join(tmpdir(), `macro-${tag}-home-`))
  const ws = mkdtempSync(join(tmpdir(), `macro-${tag}-ws-`))
  made.push(home, ws)
  return { home, ws }
}

/** 真起子进程跑 CLI；返回 {code, text}，不抛。 */
function run(ctx, argv) {
  const env = { ...process.env, DSH_HOME: ctx.home }
  try {
    const text = execFileSync(process.execPath, [bin, ...argv, '--cwd', ctx.ws], {
      encoding: 'utf8',
      env,
      timeout: 120000,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return { code: 0, text }
  } catch (e) {
    return { code: e.status ?? -1, text: `${e.stdout ?? ''}${e.stderr ?? ''}` }
  }
}

/** 建库 + 信任 + 写一条样本；返回它的 id（从 remember 的回执里取）。 */
function seed(ctx, content, project) {
  const t = run(ctx, ['trust', ctx.ws])
  if (!t.text.includes('已信任')) throw new Error(`trust 失败：${t.text}`)
  const r = run(ctx, [
    'remember', content,
    '--project', project,
    '--keywords', '统计,面板,库,条数,项目,分层,状态,探针',
    '--json',
  ])
  const m = /id=([0-9a-z]+)/.exec(r.text)
  if (!m) throw new Error(`remember 没回 id：${r.text}`)
  return m[1]
}

function jsonOf(ctx, argv) {
  const r = run(ctx, argv)
  const at = r.text.indexOf('{')
  if (at < 0) throw new Error(`没等到 JSON：${r.text}`)
  return { code: r.code, body: JSON.parse(r.text.slice(at)) }
}

try {
  // ── S1 空工作区：只读，不建库 ───────────────────────────────────────────────
  {
    const ctx = sandbox('stats-empty')
    const r = run(ctx, ['stats'])
    ok('S1 空工作区 stats 退 0 并说明库还没建', r.code === 0 && r.text.includes('0 条，库还没建'), `code=${r.code}`)
    ok('S1b stats 不在工作区里建 .dsh-meow（只读）', !existsSync(join(ctx.ws, '.dsh-meow')), join(ctx.ws, '.dsh-meow'))
  }

  // ── S2 写两条：条数、分层、项目都要对得上 ───────────────────────────────────
  {
    const ctx = sandbox('stats-two')
    const idA = seed(ctx, '统计口径样本甲：这条属于项目甲，用来核对库概况的条数', '甲项目')
    seed(ctx, '统计口径样本乙：这条属于项目乙，用来看项目分布', '乙项目')
    const r = run(ctx, ['stats', '--no-nebula'])
    ok('S2 总条数 2、active 2', r.text.includes('共 2 条：active 2 · stale 0 · archived 0'), r.text.slice(0, 160))
    ok('S2b 分层写 fact 2', r.text.includes('fact 2'), r.text.slice(0, 200))
    ok('S2c 项目分布写两个项目各 1 条', r.text.includes('甲项目 1') && r.text.includes('乙项目 1'), r.text.slice(0, 220))

    // ── S3 forget 之后：作废不是删除，总数不变 ────────────────────────────────
    const f = run(ctx, ['forget', idA, '--no-nebula'])
    const r3 = run(ctx, ['stats', '--no-nebula'])
    ok('S3 forget 成功', f.code === 0, `code=${f.code}`)
    ok('S3b 作废后 total 仍 2，archived 1、active 1', r3.text.includes('共 2 条：active 1 · stale 0 · archived 1'), r3.text.slice(0, 200))

    // ── S4 --stale：第三种状态单独数（这是 forget 的变体，不是 update 的开关） ──
    const body = run(ctx, ['search', '--mode', 'list', '--status', 'active', '--json', '--no-nebula']).text
    const idB = /\[([0-9a-z]{8})\]/.exec(body)?.[1]
    const st = run(ctx, ['forget', idB, '--stale', '--no-nebula'])
    const r4 = run(ctx, ['stats', '--no-nebula'])
    ok('S4 --stale 成功', st.code === 0, `code=${st.code} ${st.text.slice(0, 80)}`)
    ok('S4b stale 1 出现在库概况里', r4.text.includes('active 0 · stale 1 · archived 1'), r4.text.slice(0, 200))

    // ── S5 --json：机器可读的库账 ───────────────────────────────────────────
    const { body: j, code } = jsonOf(ctx, ['stats', '--json', '--no-nebula'])
    ok('S5 --json 退 0 且 library.total=2', code === 0 && j.library?.total === 2, `code=${code} total=${j.library?.total}`)
    ok('S5b --json 带库文件大小与状态分布', Number(j.db?.bytes) > 0 && j.library?.status?.archived === 1, JSON.stringify(j.library?.status))
    ok('S5c --no-nebula 时星图一节给的是说明而不是空白', typeof j.panelNote === 'string' && j.panelNote.includes('没挂星图'), j.panelNote)

    // ── S6 星图一节：图空但库里有条目，要说清不是丢了 ─────────────────────────
    const r6 = run(ctx, ['stats'])
    ok('S6 星图一节仍在，并给出标题', r6.text.includes('星图（宏记忆 · 星图）'), r6.text.slice(-300))
    ok('S6b 图空时说「库里仍有 2 条记忆」', r6.text.includes('（库里仍有 2 条记忆'), r6.text.slice(-300))
  }

  // ── S7 帮助：说人话，不再承诺「工具清单」 ──────────────────────────────────
  {
    const ctx = sandbox('stats-help')
    const r = run(ctx, ['--help'])
    ok('S7 帮助里 stats 说的是库与星图概况', r.text.includes('库与星图概况') && !r.text.includes('库规模与工具清单'), '')
  }

  // ── S8 布尔开关不许吃命令 ─────────────────────────────────────────────────
  {
    const ctx = sandbox('stats-flag')
    const r = run(ctx, ['--no-nebula', 'stats'])
    ok('S8 开关在命令前也能跑 stats（不打印帮助）', r.code === 0 && r.text.includes('宏记忆 · 库概况') && !r.text.includes('用法：'), `code=${r.code} head=${r.text.slice(0, 40)}`)
  }

  // ── S9 trust 之后：还没有库文件，stats 给 0 条而不是崩 ──────────────────────
  {
    const ctx = sandbox('stats-trust')
    const t = run(ctx, ['trust', ctx.ws])
    const r = run(ctx, ['stats', '--no-nebula'])
    ok('S9 trust 之后没有库文件：stats 退 0 并给 0 条', t.text.includes('已信任') && r.code === 0 && r.text.includes('条数     0 条'), `code=${r.code} ${r.text.slice(0, 160)}`)
  }

  // ── S10 项目名仅大小写不同：统计合并成一项，JSON 不撞键 ───────────────────
  {
    const ctx = sandbox('stats-case')
    seed(ctx, '大小写统计样本甲：项目名全小写，用来核对合并口径', 'dsh-case')
    seed(ctx, '大小写统计样本乙：项目名全大写，用来核对别名账', 'DSH-CASE')
    // 写入层已会把 DSH-CASE 归一成 dsh-case；这里直接改库，模拟升级前留下的老行。
    const { DatabaseSync } = await import('node:sqlite')
    const rawDb = new DatabaseSync(join(ctx.ws, '.dsh-meow', 'memory.db'))
    rawDb.prepare("UPDATE fact SET project = 'DSH-CASE' WHERE content LIKE '大小写统计样本甲%'").run()
    rawDb.close()
    const r = run(ctx, ['stats', '--no-nebula'])
    ok('S10 大小写变体合并为一项且计数 2', r.text.includes('dsh-case 2') && !r.text.includes('DSH-CASE 1'), r.text.slice(0, 260))
    ok('S10b 明确写出合并来源', r.text.includes('大小写合并 1 组：DSH-CASE → dsh-case（1 条）'), r.text.slice(0, 320))

    const { body: j, code } = jsonOf(ctx, ['stats', '--json', '--no-nebula'])
    const keys = Object.keys(j.library?.projects ?? {})
    ok('S10c --json 的项目键不再有大小写撞键', code === 0 && new Set(keys.map((one) => one.toLowerCase())).size === keys.length, keys.join(','))
    ok('S10d --json 保留合并计数与别名账', keys.length === 1 && keys[0] === 'dsh-case' && j.library.projects['dsh-case'] === 2 && j.library.projectAliases?.[0]?.from === 'DSH-CASE' && j.library.projectAliases?.[0]?.count === 1, JSON.stringify(j.library?.projectAliases))
  }
} finally {
  for (const d of made) rmSync(d, { recursive: true, force: true })
}

console.log('')
console.log(`probe-stats-cli：${pass}/${pass + fail} 通过`)
if (fail > 0) {
  console.log('失败：')
  for (const one of bad) console.log('  - ' + one)
  process.exit(1)
}
