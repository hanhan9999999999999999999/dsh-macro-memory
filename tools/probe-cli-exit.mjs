/**
 * 探针：CLI 的「没读到 / 没这个项目」不能退 0（0.53.5）。
 *
 * 用户能看到的那层错误有两类：
 *   ① `read <id>`：id 拼错、短 id 位数不够、记忆在别的 cwd —— 正文说「一条都没有」，
 *      但以前退出码是 0，脚本会当成读到了；
 *   ② `project <名字>`：名字一条都对不上，正文说「这个名字在库里一条都对不上」，
 *      以前同样退 0，脚本会当成项目空而不是名字错。
 *
 * 这组判据只钉「退出码 + 原话还在」：不改正文、不改检索、不改写入。
 * 每个用例独立 DSH_HOME + 工作区，跑完删目录。
 */
import { root } from './_root.mjs'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const bin = join(root, 'bin', 'macro-memory.mjs')
const made = []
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

function sandbox(tag = 'exit') {
  const home = mkdtempSync(join(tmpdir(), `macro-${tag}-home-`))
  const ws = mkdtempSync(join(tmpdir(), `macro-${tag}-ws-`))
  made.push(home, ws)
  return { home, ws }
}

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
  const c = sandbox()

  // read：找不到必须是运行错（2），不能是 0。
  {
    const r = run(c, ['read', 'does-not-exist'])
    ok('E1 read 找不到退 2', r.code === 2, `code=${r.code}`)
    ok('E1b 仍是「一条都没有」', r.text.includes('这个工作区里一条都没有'))
  }

  // --json 也要带同一个退出码，机器读和人都不能把失败当成功。
  {
    const r = run(c, ['read', 'does-not-exist', '--json'])
    ok('E2 read --json 找不到退 2', r.code === 2, `code=${r.code}`)
    let parsed = null
    try { parsed = JSON.parse(r.text) } catch {}
    ok('E2b --json 仍是合法 JSON 且带原话',
      parsed !== null && String(parsed.text ?? '').includes('这个工作区里一条都没有'))
  }

  // project：名字对不上是「查无此名」，不是「这个项目没有记忆」。
  {
    const r = run(c, ['project', 'no-such-project'])
    ok('E3 project 查无此名退 2', r.code === 2, `code=${r.code}`)
    ok('E3b 明确说名字没对上', r.text.includes('这个名字在库里一条都对不上'))
  }
  {
    const r = run(c, ['project', 'no-such-project', '--json'])
    ok('E4 project --json 查无此名退 2', r.code === 2, `code=${r.code}`)
    let parsed = null
    try { parsed = JSON.parse(r.text) } catch {}
    ok('E4b --json 是合法 JSON', parsed !== null && typeof parsed.text === 'string')
  }

  // 项目索引不是错误：`project *` 仍退 0。
  {
    const r = run(c, ['project', '*'])
    ok('E5 project * 退 0', r.code === 0, `code=${r.code}`)
  }

  // 同类的写入口径已经硬了，这里顺手钉住，防止以后只修 read 又漏掉。
  {
    const r = run(c, ['update', 'does-not-exist', '--append', 'x'])
    ok('E6 update 找不到退 2', r.code === 2, `code=${r.code}`)
  }
  {
    const r = run(c, ['forget', 'does-not-exist'])
    ok('E7 forget 找不到退 2', r.code === 2, `code=${r.code}`)
  }

  // 用法错仍是 1，不把「少给参数」混进运行错。
  {
    const r = run(c, ['read'])
    ok('E8 read 缺 id 退 1', r.code === 1, `code=${r.code}`)
  }
  {
    const r = run(c, ['project'])
    ok('E9 project 缺名字退 1', r.code === 1, `code=${r.code}`)
  }
} finally {
  for (const dir of made) {
    try { rmSync(dir, { recursive: true, force: true }) } catch {}
  }
}

console.log(`\n结果：${pass}/${pass + fail} ${fail === 0 ? 'ALL PASS' : 'FAIL'}`)
if (fail > 0) {
  console.log('失败：' + bad.join('；'))
  process.exit(1)
}
