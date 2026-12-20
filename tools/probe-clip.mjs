/**
 * [0.65.0] 截断口径的统一探针。
 *
 * 钉的是「按码点切，不按 UTF-16 码元切」：
 *   ① clipText / cutHead / cutTail 在 emoji、生僻字边界上不留孤立代理；
 *   ② 短于等于上限时原样返回，不添省略号，也不改变内容；
 *   ③ 全仓不再有旧的 slice(0, …) 截断写法（静态形状）；
 *   ④ charCount 数的是字符数，不是码元数。
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

let pass = 0
let fail = 0
const failures = []
function check(name, ok, detail = '') {
  if (ok) {
    pass += 1
    console.log(`PASS ${name}${detail === '' ? '' : `  ${detail}`}`)
  } else {
    fail += 1
    failures.push(name)
    console.log(`FAIL ${name}${detail === '' ? '' : `  ${detail}`}`)
  }
}

const loneHigh = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/
const loneLow = /(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/
const clean = (s) => !loneHigh.test(s) && !loneLow.test(s)

const { clipText, cutHead, cutTail, charCount } = await import(pathToFileURL(join(root, 'lib', 'macro', 'clip.js')).href)

// ── C1 clipText：切点落在 emoji 中间 ────────────────────────────────
{
  const text = `${'A'.repeat(46)}😀掉在边界上`
  const out = clipText(text, 48)
  check('C1a 切点落在 emoji 中间时没有孤立代理', clean(out), JSON.stringify(out.slice(-4)))
  check('C1b 真的截断了（末尾是省略号、码点数不超过上限）', out.endsWith('…') && charCount(out) <= 48, out)
  check('C1c 短文本原样返回', clipText('短句', 48) === '短句')
  check('C1d 上限为 0 / 非法值时返回空串', clipText('abc', 0) === '' && clipText('abc', Number.NaN) === '')
}

// ── C2 cutHead / cutTail：不加省略号，正好 max 个码点 ────────────────
{
  const text = `${'B'.repeat(3)}😀${'C'.repeat(3)}`
  const head = cutHead(text, 4)
  check('C2a cutHead 取满 4 个码点且不留半个 emoji', charCount(head) === 4 && clean(head), head)
  const tail = cutTail(text, 4)
  check('C2b cutTail 从尾部取满 4 个码点且不留半个 emoji', charCount(tail) === 4 && clean(tail), tail)
  check('C2c 不超过上限时返回原串', cutHead('😀😀', 5) === '😀😀' && cutTail('😀😀', 2) === '😀😀')
}

// ── C3 charCount 数码点 ────────────────────────────────────────────
{
  check('C3a charCount 把 emoji 算作 1 个字符', charCount('😀😀a') === 3, String(charCount('😀😀a')))
  check('C3b charCount 对空值给 0', charCount(null) === 0 && charCount(undefined) === 0)
}

// ── C4 静态形状：旧的码元截断不许回来 ───────────────────────────────
{
  const scans = [
    ['lib/macro/chain.js', /\.slice\(0, HEAD_MAX\)/],
    ['lib/macro/tree.js', /\.slice\(0, HEAD_MAX\)/],
    ['lib/macro/defs/project.js', /\.slice\(0, ROW_HEAD - 1\)/],
    ['lib/macro/defs/search.js', /\.slice\(0, MQ_ROW_CHARS\)/],
    ['lib/macro/topicpages.js', /\.slice\(0, TOPIC_TITLE_MAX - 1\)/],
    ['lib/macro/dreamledger.js', /raw\.slice\(0, CAP\)/],
    ['lib/macro/prompt.js', /t\.slice\(0, budget\)/],
  ]
  const bad = scans.filter(([file, re]) => re.test(readFileSync(join(root, file), 'utf8'))).map(([f]) => f)
  check('C4a 旧的码元截断写法已经清干净', bad.length === 0, bad.join('、'))

  const uses = [
    'lib/macro/chain.js',
    'lib/macro/fusion.js',
    'lib/macro/panel.js',
    'lib/macro/neighbor.js',
    'lib/macro/projects.js',
    'lib/macro/projectprofile.js',
    'lib/macro/defs/project.js',
    'lib/macro/defs/read.js',
    'lib/macro/defs/search.js',
    'lib/macro/tree.js',
    'lib/macro/topicpages.js',
    'lib/macro/why.js',
    'lib/macro/defs/audit.js',
  ]
  const lack = uses.filter((f) => !readFileSync(join(root, f), 'utf8').includes('clipText('))
  check('C4b 各调用点都走 clipText', lack.length === 0, lack.join('、'))

  // 递归扫一遍：lib/macro 下不允许出现 `${x.slice(0, N)}…` 这种模板截断
  const hits = []
  const walk = (dir) => {
    for (const one of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, one.name)
      if (one.isDirectory()) { walk(abs); continue }
      if (!one.name.endsWith('.js') || one.name === 'clip.js') continue
      const src = readFileSync(abs, 'utf8')
      const re = /\.slice\(0, [A-Z][A-Z0-9_]*(?: - 1)?\)\}/g
      if (re.test(src)) hits.push(abs.slice(root.length + 1))
    }
  }
  walk(join(root, 'lib', 'macro'))
  check('C4c 模板字符串里的码元截断也清干净了', hits.length === 0, hits.join('、'))
}

// ── C5 「N 字」的口径：说字就数码点，别拿码元冒充 ─────────────────
{
  const { rewriteGuard, shrinkGuard, applyPatches } = await import(pathToFileURL(join(root, 'lib', 'macro', 'revisions.js')).href)
  const short = rewriteGuard('😀'.repeat(100), '换了', { level: 'lesson' })
  check('C5a 100 个 emoji 的 lesson 只有 100 字，不到 120 字闸', short.ok === true, JSON.stringify(short))
  const long = rewriteGuard('😀'.repeat(130), '换了', { level: 'lesson' })
  check('C5b 130 个 emoji 就是 130 字，过闸并报 130 字（不是 260）', long.ok === false && /有 130 字/.test(long.why), long.why ?? '')

  const scans = [
    ['lib/macro/defs/read.js', /\${said\.length} 字/],
    ['lib/macro/defs/project.js', /\${full\.length} 字/],
    ['lib/macro/revisions.js', /\${b\.length} 字/],
  ]
  const bad = scans.filter(([f, re]) => re.test(readFileSync(join(root, f), 'utf8'))).map(([f]) => f)
  check('C5c 「N 字」的旧写法（.length）已经清干净', bad.length === 0, bad.join('、'))
  const uses = ['lib/macro/defs/read.js', 'lib/macro/defs/project.js', 'lib/macro/revisions.js']
  const lack = uses.filter((f) => !readFileSync(join(root, f), 'utf8').includes('charCount('))
  check('C5d 三处报字数都走 charCount', lack.length === 0, lack.join('、'))

  // [local-patch 2026-12-20 P698] 防误删闸也按字（码点）：码元数把 emoji 当两个字，会同时放过误删与拦下正常改写。
  const before = '甲'.repeat(20) + '😀'.repeat(20)
  const tooShort = shrinkGuard(before, '甲'.repeat(2) + '😀'.repeat(20))
  check('P698a 40 字删到 22 字（55%）要拦下，并报真实的 22/40/18 字', tooShort.ok === false && tooShort.why.includes('只剩 22 字，原文 40 字') && tooShort.why.includes('少了 18 字'), JSON.stringify(tooShort))
  const mild = shrinkGuard(before, '甲'.repeat(25) + '😀'.repeat(8))
  check('P698b 40 字改到 33 字（82.5%）可以过，不因 emoji 占两码元而被当成删太狠', mild.ok === true, JSON.stringify(mild))
  const rejected = shrinkGuard(before, '甲'.repeat(6) + '😀'.repeat(12))
  check('P698c 40 字删到 18 字要拦下，回执按 18/40/22 字而非码元 30/60/30', rejected.ok === false && rejected.why.includes('只剩 18 字，原文 40 字') && rejected.why.includes('少了 22 字'), JSON.stringify(rejected))
  const bmpOk = shrinkGuard('甲'.repeat(40), '甲'.repeat(28))
  const bmpNo = shrinkGuard('甲'.repeat(40), '甲'.repeat(27))
  check('P698d 纯汉字正对照：恰好七成放行，少一字拦下', bmpOk.ok === true && bmpNo.ok === false, JSON.stringify({ bmpOk, bmpNo }))
  const forced = shrinkGuard(before, '甲'.repeat(2) + '😀'.repeat(20), true)
  check('P698e allowShrink:true 仍能显式放行', forced.ok === true, JSON.stringify(forced))

  // [local-patch 2026-12-20 P715] 定位失败的回执也按码点截断与报数，不能让定位句在 emoji 中间被切坏。
  const badFind = '甲'.repeat(39) + '😀乙'
  const findLone = (s) => /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s)
  const miss = applyPatches('完全不同', [{ find: badFind, replace: 'x' }])
  check('P715a 找不到时回执保留完整 emoji，并按 41 字截成 39 甲 + 😀 + …', miss.ok === false && miss.why.includes(`${'甲'.repeat(39)}😀…（共 41 字）`) && !findLone(miss.why), miss.why ?? '')
  const twice = applyPatches(badFind + badFind, [{ find: badFind, replace: 'x' }])
  check('P715b 多次命中的定位句同样保留完整 emoji 并报 41 字', twice.ok === false && twice.why.includes('出现了 2 次') && twice.why.includes(`${'甲'.repeat(39)}😀…（共 41 字）`) && !findLone(twice.why), twice.why ?? '')
  const shortEmoji = '甲'.repeat(38) + '😀' + '乙'
  const missShort = applyPatches('完全不同', [{ find: shortEmoji, replace: 'x' }])
  check('P715c 恰好 40 字含 emoji 不截断，原文完整回显', missShort.ok === false && missShort.why.includes(`「${shortEmoji}」`) && !missShort.why.includes('共 40 字') && !findLone(missShort.why), missShort.why ?? '')
  const ascii = 'a'.repeat(41)
  const missAscii = applyPatches('完全不同', [{ find: ascii, replace: 'x' }])
  check('P715d ASCII 正对照保持原口径：前 40 字符 + …（共 41 字）', missAscii.ok === false && missAscii.why.includes(`${'a'.repeat(40)}…（共 41 字）`), missAscii.why ?? '')
  const exactCjk = '甲'.repeat(40)
  const missExact = applyPatches('完全不同', [{ find: exactCjk, replace: 'x' }])
  check('P715e 纯汉字恰好 40 字正对照，仍完整回显', missExact.ok === false && missExact.why.includes(`「${exactCjk}」`) && !missExact.why.includes('共 40 字'), missExact.why ?? '')
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail > 0) {
  console.log(`失败：${failures.join('、')}`)
  process.exit(1)
}
