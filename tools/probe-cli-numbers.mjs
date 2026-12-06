/**
 * 探针：CLI 的数字参数不许静默变成默认值（0.53.3）
 *
 * 为什么要有这一支：`--k` 后面漏写值时，parseArgv 会记成 `true`，`Number(true)` 正好是 1；
 * `read --neighbors abc` 会把 NaN 交给引擎；`ambient --chars abc` 会悄悄忽略这个开关。
 * 这三种都不是「用户写错了」，而是**用户看不到自己写错了**。
 *
 * 口径：
 *  1) 缺值 / 非数字 / 非整数 / 越界都要退 1，并点名参数、给出范围；
 *  2) 负数要当值交给范围校验，不能被当成「缺值」或下一个开关；
 *  3) 校验发生在加载引擎之前：坏参数不建库、不跑检索；
 *  4) 合法数字不许误伤，--k / --chars / --neighbors / --port 照常；
 *  5) remember 的 --project / --keywords 是必填，缺了要给话，不许抛栈。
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
function sandbox(tag = 'numbers') {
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

const has = (r, needle) => r.text.includes(needle)
const noStack = (r) => !/^\s+\S+ .+:\d+:\d+\)?$/m.test(r.text) && !r.text.includes('TypeError')

try {
  // ── search：缺值 / 非数字 / 非整数 / 越界 ─────────────────────────────
  {
    const c = sandbox()
    const r = run(c, ['search', 'foo', '--k'])
    ok('N1 --k 缺值退 1', r.code === 1, `code=${r.code}`)
    ok('N1b 缺值有回声', has(r, '--k 需要数字') && has(r, '缺了值'))
    ok('N1c 没跑检索', !has(r, '这个词在库里'))
  }
  {
    const c = sandbox()
    const r = run(c, ['search', 'foo', '--k', 'abc'])
    ok('N2 --k abc 退 1 并点名', r.code === 1 && has(r, '--k 需要数字') && has(r, 'abc'), `code=${r.code}`)
  }
  {
    const c = sandbox()
    const r = run(c, ['search', 'foo', '--k', '0'])
    ok('N3 --k 0 给范围 1–50', r.code === 1 && has(r, '1–50') && has(r, '0'), `code=${r.code}`)
  }
  {
    const c = sandbox()
    const r = run(c, ['search', 'foo', '--k', '51'])
    ok('N3b --k 51 给范围 1–50', r.code === 1 && has(r, '1–50'))
  }
  {
    const c = sandbox()
    const r = run(c, ['search', 'foo', '--k', '2.5'])
    ok('N4 --k 2.5 要整数', r.code === 1 && has(r, '要整数') && has(r, '2.5'))
  }
  {
    const c = sandbox()
    const r = run(c, ['search', 'foo', '--context', '4'])
    ok('N5 --context 4 给范围 0–3', r.code === 1 && has(r, '0–3'))
  }
  {
    const c = sandbox()
    const r = run(c, ['search', 'foo', '--min-rel', '1.5'])
    ok('N6 --min-rel 1.5 给范围 0–1', r.code === 1 && has(r, '0–1'))
  }
  {
    const c = sandbox()
    const r = run(c, ['search', 'foo', '--offset', '-1'])
    ok('N7 --offset -1 负数当值并给范围', r.code === 1 && has(r, '不能小于 0') && has(r, '-1'))
  }
  {
    const c = sandbox()
    const r = run(c, ['search', 'foo', '--content-max', '1.5'])
    ok('N8 --content-max 1.5 要整数', r.code === 1 && has(r, '要整数'))
  }

  // ── read：以前直接把 NaN 交给引擎 ────────────────────────────────────
  {
    const c = sandbox()
    const r = run(c, ['read', '0mnope', '--neighbors', 'abc'])
    ok('N9 read --neighbors abc 退 1 并点名', r.code === 1 && has(r, '--neighbors 需要数字'), `code=${r.code}`)
  }
  {
    const c = sandbox()
    const r = run(c, ['read', '0mnope', '--neighbors'])
    ok('N10 read --neighbors 缺值退 1', r.code === 1 && has(r, '缺了值'))
  }
  {
    const c = sandbox()
    const r = run(c, ['read', '0mnope', '--neighbors', '51'])
    ok('N11 read --neighbors 51 给范围 0–40', r.code === 1 && has(r, '0–40'))
  }
  {
    const c = sandbox()
    const r = run(c, ['read', '0mnope', '--budget', '-5'])
    ok('N12 read --budget -5 给范围', r.code === 1 && has(r, '不能小于 0'))
  }

  // ── ambient：以前 --chars abc 被悄悄忽略 ─────────────────────────────
  {
    const c = sandbox()
    const r = run(c, ['ambient', '--chars', 'abc'])
    ok('N13 ambient --chars abc 不再静默', r.code === 1 && has(r, '--chars 需要数字'), `code=${r.code}`)
  }
  {
    const c = sandbox()
    const r = run(c, ['ambient', '--chars', '-1'])
    ok('N14 ambient --chars -1 给范围', r.code === 1 && has(r, '不能小于 0'))
  }
  {
    const c = sandbox()
    const r = run(c, ['ambient', '--chars', '2.5'])
    ok('N15 ambient --chars 2.5 要整数', r.code === 1 && has(r, '要整数'))
  }

  // ── remember：必填字段与 importance 范围 ─────────────────────────────
  {
    const c = sandbox()
    const r = run(c, ['remember', '只写正文', '--no-nebula'])
    ok('N16 remember 缺 project 给话不抛栈', r.code === 1 && has(r, '还缺 --project') && noStack(r), `code=${r.code}`)
  }
  {
    const c = sandbox()
    const r = run(c, ['remember', '只写正文', '--project', '探针', '--no-nebula'])
    ok('N17 remember 缺 keywords 给话不抛栈', r.code === 1 && has(r, '还缺 --keywords') && noStack(r), `code=${r.code}`)
  }
  {
    const c = sandbox()
    const r = run(c, ['remember', '正文', '--project', '探针', '--keywords', '数字,探针', '--importance', '0', '--no-nebula'])
    ok('N18 remember --importance 0 给范围 1–4', r.code === 1 && has(r, '1–4'))
  }
  {
    const c = sandbox()
    const r = run(c, ['remember', '正文', '--project', '探针', '--keywords', '数字,探针', '--importance', '--no-nebula'])
    ok('N19 remember --importance 缺值退 1', r.code === 1 && has(r, '缺了值'))
  }

  // ── update / migrate / 端口 ─────────────────────────────────────────
  {
    const c = sandbox()
    const r = run(c, ['update', '0mnope', '--restore', '4'])
    ok('N20 update --restore 4 给范围 1–3', r.code === 1 && has(r, '1–3'))
  }
  {
    const c = sandbox()
    const r = run(c, ['update', '0mnope', '--restore', '1.5'])
    ok('N21 update --restore 1.5 要整数', r.code === 1 && has(r, '要整数'))
  }
  {
    const c = sandbox()
    const r = run(c, ['migrate', '--to', 'abc'])
    ok('N22 migrate --to abc 退 1', r.code === 1 && has(r, '--to 需要数字'))
  }
  {
    const c = sandbox()
    const r = run(c, ['serve', '--install-agent', '--port', '70000', '--dry-run'])
    ok('N23 serve --port 70000 给范围 0–65535', r.code === 1 && has(r, '0–65535'))
  }
  {
    const c = sandbox()
    const r = run(c, ['ui', '--port', '70000'])
    ok('N24 ui --port 70000 给范围 0–65535', r.code === 1 && has(r, '0–65535'))
  }

  // ── 合法值不许误伤 ──────────────────────────────────────────────────
  {
    const c = sandbox()
    const r = run(c, ['search', 'hello', '--k', '3', '--context', '2', '--min-rel', '0.5', '--offset', '0', '--no-nebula'])
    ok('N25 合法 search 数字不退 1', r.code === 0, `code=${r.code}`)
  }
  {
    const c = sandbox()
    const r = run(c, ['ambient', '--chars', '120', '--no-nebula'])
    ok('N26 ambient --chars 120 生效', r.code === 0 && has(r, '120 字'), `code=${r.code}`)
  }
  {
    const c = sandbox()
    const seed = run(c, ['remember', '数字探针正文', '--project', '探针', '--keywords', '数字,探针', '--importance', '4', '--no-nebula'])
    ok('N27 remember 合法参数写入成功', seed.code === 0 && has(seed, '记忆已写入'), `code=${seed.code}`)
    const id = (seed.text.match(/id=(0m[a-z0-9-]+)/) ?? [])[1] ?? ''
    const rd = run(c, ['read', id, '--neighbors', '0', '--budget', '200', '--no-nebula'])
    ok('N28 read --neighbors 0 / --budget 200 合法', rd.code === 0 && rd.text.includes('数字探针正文'), `code=${rd.code} id=${id}`)
  }
  {
    const c = sandbox()
    const r = run(c, ['migrate', '--to', '1', '--dry-run', '--no-nebula'])
    ok('N29 migrate --to 1 合法（空工作区只报没库）', r.code === 0 && has(r, '还没有库'), `code=${r.code}`)
  }
  {
    const c = sandbox()
    const r = run(c, ['project', '*', '--limit', '5', '--budget', '0', '--no-nebula'])
    ok('N30 project --limit / --budget 合法', r.code === 0, `code=${r.code}`)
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
