/**
 * 探针：CLI 的命令发现体验（0.53.4）
 *
 * 为什么要有这一支：用户找命令有两条常见路径——拼错（serch）和想看单个命令
 * 怎么用（search --help）。以前两条路都掉进同一张 118 行（108 行正文）总帮助：拼错时真正的
 * 错误被冲走，想查一个选项要自己在一屏里找。
 *
 * 五条硬口径：
 *  1) `<命令> --help` 只给这个命令的用法 + 相关选项 + 通用参数，退出 0；
 *  2) 子命令帮助必须真的含它自己的关键选项（search 的 --content-max、
 *     update 的 --patch、import 的 --apply=、serve 的 --install-agent）；
 *  3) 未知命令退 1，点名，并在差 ≤2 时给最近命令（serch → search）；
 *  4) 未知命令不再打印整页帮助，只留一行“看全部命令”的指路；
 *  5) 无子命令的 `--help` / `-h` 仍是完整总帮助，`--help search` 也认。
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
function sandbox(tag = 'help') {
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
  // 1) search --help：只给 search 这一段，不夹带 snapshot 的命令
  {
    const c = sandbox()
    const r = run(c, ['search', '--help'])
    ok('H1 search --help 退 0', r.code === 0, `code=${r.code}`)
    ok('H1b 点名 search 用法', r.text.includes('macro-memory search'))
    ok('H1c 带 search 选项段', r.text.includes('search 选项：'))
    ok('H1d 带关键选项 --content-max', r.text.includes('--content-max'))
    ok('H1e 带通用参数', r.text.includes('通用参数：'))
    ok('H1f 不再夹带 snapshot 命令', !r.text.includes('snapshot restore'))
    ok('H1g 行数收窄到 60 行以内', r.text.split('\n').length < 60, `lines=${r.text.split('\n').length}`)
    ok('H1h 没有真的去检索', !r.text.includes('这个词在库里一次都没出现过'))
  }

  // 2) remember --help：必填参数要写在最前面
  {
    const c = sandbox()
    const r = run(c, ['remember', '--help'])
    ok('H2 remember --help 退 0', r.code === 0, `code=${r.code}`)
    ok('H2b 写明 --project 必填', r.text.includes('--project'))
    ok('H2c 写明 --keywords 必填', r.text.includes('--keywords'))
    ok('H2d 不夹带 search 选项', !r.text.includes('search 选项：'))
  }

  // 3) project / update / import / serve 各自的段要被带出来
  {
    const c = sandbox()
    const project = run(c, ['project', '--help'])
    ok('H3 project --help 带 project 选项', project.text.includes('project 选项：') && project.text.includes('--no-profile'))
    const update = run(c, ['update', '--help'])
    ok('H3b update --help 带 --patch / --restore', update.text.includes('update / forget 选项：') && update.text.includes('--patch') && update.text.includes('--restore'))
    const imp = run(c, ['import', '--help'])
    ok('H3c import --help 带 --apply= / --overwrite', imp.text.includes('--apply=') && imp.text.includes('--overwrite'))
    const serve = run(c, ['serve', '--help'])
    ok('H3d serve --help 带 --install-agent / --uninstall-agent', serve.text.includes('--install-agent') && serve.text.includes('--uninstall-agent'))
    const snap = run(c, ['snapshot', '--help'])
    ok('H3e snapshot --help 带子命令与 --apply=', snap.text.includes('snapshot <list|now|diff|restore>') && snap.text.includes('--apply='))
  }

  // 4) 拼错命令：退 1、点名、给最近命令、不倾泻总帮助
  {
    const c = sandbox()
    const r = run(c, ['serch'])
    ok('H4 serch 退 1', r.code === 1, `code=${r.code}`)
    ok('H4b 点名原命令', r.text.includes('没有这个命令：serch'))
    ok('H4c 建议 search', r.text.includes('是想写 search 吗'))
    ok('H4d 指向总帮助', r.text.includes('macro-memory --help'))
    ok('H4e 不再打印整页帮助', !r.text.includes('macro-memory —— 一套记忆'))
  }

  // 5) 另一种拼错也给建议；完全不相干时不硬猜
  {
    const c = sandbox()
    const r = run(c, ['statsx'])
    ok('H5 statsx 建议 stats', r.text.includes('是想写 stats 吗'))
    const z = run(c, ['zzzzzz'])
    ok('H5b 不相干命令不硬猜', !z.text.includes('是想写'))
    ok('H5c 不相干命令仍退 1', z.code === 1, `code=${z.code}`)
  }

  // 6) 拼错 + --help 也不能假装成功
  {
    const c = sandbox()
    const r = run(c, ['serch', '--help'])
    ok('H6 serch --help 退 1', r.code === 1, `code=${r.code}`)
    ok('H6b 仍给 search 建议', r.text.includes('是想写 search 吗'))
  }

  // 7) 总帮助仍然是完整的；--help search 也能进分命令帮助
  {
    const c = sandbox()
    const full = run(c, ['--help'])
    ok('H7 --help 退 0 且是总帮助', full.code === 0 && full.text.includes('命令：') && full.text.includes('snapshot restore'))
    const short = run(c, ['--help', 'search'])
    ok('H7b --help search 只给 search 段', short.text.includes('macro-memory search') && !short.text.includes('snapshot restore'))
    const h = run(c, ['-h'])
    ok('H7c -h 也是总帮助', h.code === 0 && h.text.includes('命令：'))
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
