/**
 * 探针：`update` / `forget` 两门的 CLI 形态（0.53.1）
 *
 * 为什么要有这一支：CLI 早就能写（remember）、能查（search）、能读（read），却**没有一条
 * 能改**——记错的词、挂错的项目、写歪的关键词，用户只能去求助手或裸手改库。这一版补了
 * `update` 与 `forget`，而命令是可以开错的：参数搬丢、局部改当成整段换、失败却退 0。
 *
 * 三条硬口径：
 *  1) **没写进去就必须退非 0**：`这次没改：…`（patch 找不到 / content 与 patch 混给）与
 *     `找不到这条记忆` 都是零写入，脚本要能靠退出码判断，不能只看回执里有没有 ✅；
 *  2) `forget` 是**作废不是删除**：archived 之后 read 仍读得到，update --status active 能改回来；
 *  3) `--stale` 与默认 archived 是两个状态，不许合并成一种说法。
 *
 * 隔离：每个用例自己 mkdtemp 一份 `DSH_HOME` + 一个工作区，先 trust 再写；跑完删目录。
 */
import { root } from './_root.mjs'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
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
function sandbox(tag = 'upd') {
  const home = mkdtempSync(join(tmpdir(), `macro-${tag}-home-`))
  const ws = mkdtempSync(join(tmpdir(), `macro-${tag}-ws-`))
  made.push(home, ws)
  return { home, ws }
}

/** 真起子进程跑 CLI；返回 {code, text}，不抛。 */
function run(ctx, argv) {
  const env = { ...process.env, DSH_HOME: ctx.home }
  try {
    const text = execFileSync(process.execPath, [bin, ...argv, '--cwd', ctx.ws, '--no-nebula'], {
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
function seed(ctx, content) {
  const t = run(ctx, ['trust', ctx.ws])
  if (!t.text.includes('已信任')) throw new Error(`trust 失败：${t.text}`)
  const r = run(ctx, ['remember', content, '--project', '探针', '--keywords', '探针,测试,样本,更新,命令,退出码,记忆,验证', '--json'])
  const m = /id=([0-9a-z]+)/.exec(r.text)
  if (!m) throw new Error(`remember 没回 id：${r.text}`)
  return m[1]
}

/** read 一条（不带邻居）：看状态与正文。 */
function body(ctx, id) {
  return run(ctx, ['read', id, '--neighbors', '0']).text
}

try {
  // ── C1–C3 用法错：退 1，且给出能照着改的那一句 ─────────────────────────────
  {
    const ctx = sandbox('usage')
    const noId = run(ctx, ['update'])
    ok('C1 update 没给 id → 退 1 + 用法', noId.code === 1 && noId.text.includes('用法：macro-memory update'), `code=${noId.code}`)

    const id = seed(ctx, '样本：预发库只读，改数据走主库。')
    const noField = run(ctx, ['update', id])
    ok('C2 一个字段都没给 → 退 1 + 不猜', noField.code === 1 && noField.text.includes('一个字段都没给'), `code=${noField.code}`)

    const badShape = run(ctx, ['update', id, '--patch', '没有箭头'])
    ok('C3 --patch 缺 => → 退 1 + 讲格式', badShape.code === 1 && badShape.text.includes('旧句=>新句'), `code=${badShape.code}`)
    rmSync(ctx.home, { recursive: true, force: true })
    rmSync(ctx.ws, { recursive: true, force: true })
  }

  // ── C4–C9 改得动：append / patch / 两处同改 / restore 退回上一版 ──────────────
  {
    const ctx = sandbox('edit')
    const id = seed(ctx, '原句甲：预发库只读，改数据走主库。')
    const appended = run(ctx, ['update', id, '--append', '追加句丙：这是权限模型，不是临时状态。'])
    ok('C4 --append → 退 0 + 正文多一段', appended.code === 0 && body(ctx, id).includes('追加句丙'), `code=${appended.code}`)

    const patched = run(ctx, ['update', id, '--patch', '原句甲=>改后乙'])
    const after = body(ctx, id)
    ok('C5 --patch 只改一句 → 退 0 + 新句在旧句没了', patched.code === 0 && after.includes('改后乙') && !after.includes('原句甲'), `code=${patched.code}`)

    const two = run(ctx, ['update', id, '--patch', '改后乙=>第二版丁', '--patch', '追加句丙=>追加句戊'])
    const both = body(ctx, id)
    ok('C6 两次 --patch 一次落库 → 两处都改到', two.code === 0 && both.includes('第二版丁') && both.includes('追加句戊'), `code=${two.code}`)

    const restored = run(ctx, ['update', id, '--restore', '1'])
    const back = body(ctx, id)
    ok('C7 --restore 1 退回上一版 → 回到改前', restored.code === 0 && back.includes('改后乙') && !back.includes('第二版丁'), `code=${restored.code}`)

    const bad = run(ctx, ['update', id, '--patch', '库里根本没有这句=>随便'])
    const still = body(ctx, id)
    ok('C8 patch 找不到 → 退 2（不是 0）+ 正文一个字没动', bad.code === 2 && bad.text.includes('这次没改') && still.includes('改后乙'), `code=${bad.code}`)

    const mixed = run(ctx, ['update', id, '--content', '整段新正文', '--patch', '改后乙=>x'])
    ok('C9 content + patch 混给 → 退 2 + 讲清为什么', mixed.code === 2 && mixed.text.includes('不能同时给'), `code=${mixed.code}`)
    rmSync(ctx.home, { recursive: true, force: true })
    rmSync(ctx.ws, { recursive: true, force: true })
  }

  // ── C10–C13 forget 两态与找回；未知 id 不许退 0 ─────────────────────────────
  {
    const ctx = sandbox('forget')
    const id = seed(ctx, '样本：这条要被作废。')
    const forgot = run(ctx, ['forget', id])
    ok('C10 forget 默认 archived → 退 0 + 状态变了', forgot.code === 0 && body(ctx, id).includes('（archived）'), `code=${forgot.code}`)

    const revived = run(ctx, ['update', id, '--status', 'active'])
    ok('C11 update --status active 能救回来', revived.code === 0 && body(ctx, id).includes('（active）'), `code=${revived.code}`)

    const stale = run(ctx, ['forget', id, '--stale'])
    ok('C12 forget --stale 是「完结」不是「作废」', stale.code === 0 && body(ctx, id).includes('（stale）'), `code=${stale.code}`)

    const ghost = run(ctx, ['forget', '0mzzzzzzz'])
    // 两种说法都算说得清：defs 的「找不到这条记忆」与 vendor 的「没有这个 id」。
    ok('C13 未知 id → 退 2 + 说找不到', ghost.code === 2 && /找不到这条记忆|没有这个 id/.test(ghost.text), `code=${ghost.code}`)
    ok('C13b 没写成就不许补「已作废」的假安慰', ghost.code === 2 && !ghost.text.includes('已作废'), '')
    rmSync(ctx.home, { recursive: true, force: true })
    rmSync(ctx.ws, { recursive: true, force: true })
  }

  // ── C14–C16 机器可读 / 帮助 / 只读库不被写 ─────────────────────────────────
  {
    const ctx = sandbox('meta')
    const id = seed(ctx, '样本：给 --json 用。')
    const json = run(ctx, ['update', id, '--importance', '3', '--json'])
    let parsed = null
    try {
      parsed = JSON.parse(json.text)
    } catch {
      parsed = null
    }
    ok('C14 --json 是合法 JSON 且带 text', json.code === 0 && parsed !== null && typeof parsed.text === 'string', `code=${json.code}`)

    const help = run(ctx, ['--help'])
    ok('C15 帮助里有两门并写清「都不删」', help.text.includes('update <id>') && help.text.includes('forget <id>') && help.text.includes('都不删'), '')

    // 没有库的工作区：update 不许顺手建库（与 ambient 同一条规矩）
    const empty = sandbox('empty')
    const noDb = run(empty, ['update', '0mzzzzzzz', '--append', 'x'])
    const { existsSync } = await import('node:fs')
    ok('C16 空工作区 → 退 2 且不建 .dsh-meow', noDb.code === 2 && !existsSync(join(empty.ws, '.dsh-meow')), `code=${noDb.code}`)
    rmSync(empty.home, { recursive: true, force: true })
    rmSync(empty.ws, { recursive: true, force: true })
    rmSync(ctx.home, { recursive: true, force: true })
    rmSync(ctx.ws, { recursive: true, force: true })
  }
} finally {
  for (const dir of made) {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      /* 清理失败不影响结论 */
    }
  }
}

console.log(`\n${pass}/${pass + fail} 通过`)
if (fail > 0) {
  console.log('失败：')
  for (const line of bad) console.log('  - ' + line)
  process.exit(1)
}
