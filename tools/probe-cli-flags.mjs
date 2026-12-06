/**
 * 探针：CLI 不认识的参数会不会被静默吃掉（0.53.2）
 *
 * 为什么要有这一支：`parseArgv` 以前对任何 `--xxx` 都照单全收，没人读的键就静静躺着。
 * 用户把 `--status` 打成 `--stauts`，筛选取值被当成它的值吃掉，命令照跑、输出照旧，
 * 用户只会以为「筛选没生效」或「库里没有 stale」。这不是文档问题，是**手误没有回声**。
 *
 * 五条硬口径：
 *  1) 根本不存在的长参数 → 退 2，并给最近似的写法（--stauts → --status）；
 *  2) `--k=v` 形式同样要拦（不能只拦空格形式）；
 *  3) 单横线短参数只认 -h，`-k 5` 不许被当成位置参数；
 *  4) 合法参数不许误伤：--budget / --neighbors / --no-nebula / --json 照常；
 *  5) `--` 之后的 token 是值，哪怕以 -- 开头（查 `--foo` 不许报参数错）。
 *
 * 隔离：每个用例自己 mkdtemp 一份 DSH_HOME + 工作区；跑完删目录。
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
function sandbox(tag = 'flags') {
  const home = mkdtempSync(join(tmpdir(), `macro-${tag}-home-`))
  const ws = mkdtempSync(join(tmpdir(), `macro-${tag}-ws-`))
  made.push(home, ws)
  return { home, ws }
}

/** 真起子进程跑 CLI；返回 {code, text}，不抛。 */
function run(ctx, argv) {
  const env = { ...process.env, DSH_HOME: ctx.home }
  try {
    const text = execFileSync(process.execPath, [bin, '--cwd', ctx.ws, ...argv], {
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

try {
  // 1) 长参数拼错：退 2、点名、给建议，且没有真的跑 stats
  {
    const c = sandbox()
    const r = run(c, ['--stauts', 'stale', 'stats'])
    ok('F1 --stauts 退 2', r.code === 2, `code=${r.code}`)
    ok('F1b 点名原参数', r.text.includes('不认识的参数：--stauts'))
    ok('F1c 建议 --status', r.text.includes('--status'))
    ok('F1d 没有执行命令', !r.text.includes('宏记忆 · 库概况'))
  }

  // 2) --k=v 形式也要拦
  {
    const c = sandbox()
    const r = run(c, ['--projcet=甲', 'project', '*'])
    ok('F2 equals 形式退 2', r.code === 2, `code=${r.code}`)
    ok('F2b 建议 --project', r.text.includes('--project'))
  }

  // 3) 单横线短参数：只认 -h
  {
    const c = sandbox()
    const r = run(c, ['-k', '5', 'search', 'foo'])
    ok('F3 -k 退 2', r.code === 2, `code=${r.code}`)
    ok('F3b 点名 -k', r.text.includes('不认识的参数：-k'))
    ok('F3c 不打印搜索结果', !r.text.includes('这个词在库里一次都没出现过'))
  }

  // 4) 近似但有多个候选时仍给最接近的（conten-max → content-max）
  {
    const c = sandbox()
    const r = run(c, ['--conten-max', '50', 'search', 'x'])
    ok('F4 建议 --content-max', r.text.includes('--content-max'))
  }

  // 5) 完全不相干：退 2，但不硬猜
  {
    const c = sandbox()
    const r = run(c, ['--totally-unknown', 'stats'])
    ok('F5 未知参数退 2', r.code === 2, `code=${r.code}`)
    ok('F5b 不硬猜', !r.text.includes('是想写'))
    ok('F5c 指向帮助', r.text.includes('macro-memory --help'))
  }

  // 6) 合法参数不误伤
  {
    const c = sandbox()
    const r = run(c, ['search', '--budget', '200', '--k', '3', '--no-nebula', 'hello'])
    ok('F6 合法 search 参数不退 2', r.code === 0, `code=${r.code}`)
  }

  // 7) -- 之后的值不以参数论：先种一条内容就是 --foo 的记忆，再查回来
  {
    const c = sandbox()
    const seed = run(c, ['remember', '--no-nebula', '--project', '探针', '--keywords', 'foo', '--', '--foo'])
    ok('F7 种子写入成功', seed.code === 0 && seed.text.includes('记忆已写入'), `code=${seed.code}`)
    const r = run(c, ['search', '--no-nebula', '--', '--foo'])
    ok('F7b -- 转义不退 2', r.code === 0, `code=${r.code}`)
    ok('F7c 查询词就当值用（正文里查回 --foo）', r.text.includes('--foo'))
    ok('F7d 没报参数错', !r.text.includes('不认识的参数'))
  }

  // 8) help 仍然退 0，并把 --budget / --neighbors 写出来
  {
    const c = sandbox()
    const r = run(c, ['--help'])
    ok('F8 help 退 0', r.code === 0, `code=${r.code}`)
    ok('F8b 帮助含 --budget', r.text.includes('--budget'))
    ok('F8c 帮助含 --neighbors', r.text.includes('--neighbors'))
    ok('F8d 写明会拦未知参数', r.text.includes('不认识的参数会直接报错'))
  }

  // 9) 布尔开关仍不吃命令（与 stats 探针同一条底线）
  {
    const c = sandbox()
    const r = run(c, ['--no-nebula', 'stats'])
    ok('F9 --no-nebula stats 仍是 stats', r.code === 0 && r.text.includes('宏记忆 · 库概况'), `code=${r.code}`)
  }

  // 10) --version 不受影响
  {
    const c = sandbox()
    const r = run(c, ['--version'])
    ok('F10 --version 退 0', r.code === 0, `code=${r.code}`)
    ok('F10b 是版本号', /^\d+\.\d+\.\d+/.test(r.text.trim()))
  }
} finally {
  for (const d of made) {
    try { rmSync(d, { recursive: true, force: true }) } catch {}
  }
}

console.log(`\n${pass}/${pass + fail} 通过`)
if (fail > 0) {
  console.log('FAILED:')
  for (const b of bad) console.log('  - ' + b)
  process.exit(1)
}
