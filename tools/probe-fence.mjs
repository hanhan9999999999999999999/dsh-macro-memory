#!/usr/bin/env node
/**
 * F 组：文件围栏（PLAN-UNIVERSAL §8.3 / U10）。
 *
 * 这一支只测纯函数，不装引擎、不建库、不联网——围栏是唯一会碰用户文件的动作，
 * 判据必须能在一秒内反复跑，才敢在每次改完之后跑。
 *
 * 要防的事故（按严重程度排）：
 *   1. 用户原有内容被改了——哪怕只多一个空行，也算数据损失；
 *   2. 卸载摘不干净，留下半块标记；
 *   3. 重复 init 把块叠成两层；
 *   4. CRLF 仓库里塞进 LF 块，git diff 整文件翻红。
 */
import { locateAll, renderBlock, spliceBlock, stripBlock, locate, looksEmpty, detectEol } from '../lib/core/fence.js'
import { applyBlock, removeBlock, resolveTargets, isProtectedTarget } from '../lib/core/agents-file.js'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { root } from './_root.mjs'

const BIN = path.join(root, 'bin', 'macro-memory.mjs')

let pass = 0
let fail = 0
function check(name, cond, detail = '') {
  if (cond) {
    pass++
    console.log(`PASS  ${name}${detail ? `  ${detail}` : ''}`)
  } else {
    fail++
    console.log(`FAIL  ${name}  ${detail}`)
  }
}

const L0 = '你有记忆工具：memory_search / memory_remember / memory_read。先查再写，一条一事。'

// ── F1 空文件：创建块，摘完回到空 ────────────────────────────────
{
  const a = spliceBlock('', L0)
  const s = stripBlock(a.text)
  check('F1 空文件 → created，摘完回到空（调用方可以据此删文件）',
    a.action === 'created' && looksEmpty(s.text) && s.removed,
    `action=${a.action}`)
}

// ── F2 幂等：同一份 L0 写两次，字节不变 ──────────────────────────
{
  const src = '# AGENTS\n\n写点规矩。\n'
  const a = spliceBlock(src, L0)
  const b = spliceBlock(a.text, L0)
  check('F2 幂等：连写两次字节相同，且第二次是 replaced 不是叠加',
    a.text === b.text && b.action === 'replaced' && (b.text.match(/macro-memory:begin/g) ?? []).length === 1,
    `action=${b.action}`)
}

// ── F3/F4 摘块后逐字节还原（三种结尾各一条，最容易被 eol 处理弄坏）──
for (const [name, src] of [
  ['F3 以两个空行结尾', '# AGENTS\n\n规矩。\n\n'],
  ['F4 不以换行结尾', '# AGENTS\n规矩。'],
  ['F4b 只有一个尾换行', '# AGENTS\n\n规矩。\n'],
]) {
  const a = spliceBlock(src, L0)
  const s = stripBlock(a.text)
  check(`${name} → 摘块后逐字节还原`, s.text === src && s.removed, `sep=${a.sep} 还原=${s.text === src}`)
}

// ── F5 CRLF：块必须跟文件同一种换行 ────────────────────────────
{
  const src = '# AGENTS\r\n\r\n规矩。\r\n'
  const a = spliceBlock(src, L0)
  const blockSlice = a.text.slice(a.text.indexOf('<!-- macro-memory:begin'), a.text.indexOf('<!-- macro-memory:end'))
  const s = stripBlock(a.text)
  check('F5 CRLF 文件：块内也是 CRLF（git diff 不该整文件翻红），摘完逐字节还原',
    detectEol(src) === '\r\n' && !/[^\r]\n/.test(blockSlice) && s.text === src,
    `EOL=${JSON.stringify(detectEol(src))}`)
}

// ── F6 坏块：begin 在、end 不在 → 原样不动 + 报 broken ────────────
{
  const src = '# AGENTS\n<!-- macro-memory:begin sep="1" v="1" -->\n半块（用户手改坏了）\n'
  const s = stripBlock(src)
  check('F6 坏块：不擅自删，原样不动并报 broken（让 CLI 去说人话）',
    s.broken === true && s.text === src && s.removed === false)
}

// ── F7 块在中间：只碰自己，前后用户内容逐字不变 ──────────────────
{
  const head = '# 前半\n\n用户写的。\n\n'
  const tail = '\n\n# 后半\n\n也有用户内容。\n'
  const seeded = `${head}<!-- macro-memory:begin sep="2" v="1" -->\n旧块\n<!-- macro-memory:end -->${tail}`
  const a = spliceBlock(seeded, L0)
  const ok = a.text.startsWith(head) && a.text.endsWith(tail) && a.action === 'replaced' && a.text.includes('先查再写')
  check('F7 块在中间：原地替换，前后用户内容逐字不变', ok, `action=${a.action}`)
}

// ── F8 定位信息够用：sep / version / 区间都能读出来 ──────────────
{
  const src = '<!-- macro-memory:begin sep="1" v="1" -->\nX\n<!-- macro-memory:end -->\n'
  const L = locate(src)
  check('F8 定位：sep、version、区间都对，且不 broken',
    L && L.sep === 1 && L.version === 1 && L.broken === false && src.slice(L.start, L.end).endsWith('<!-- macro-memory:end -->'),
    JSON.stringify({ sep: L?.sep, version: L?.version }))
}

// ── F9 CLI 端到端：uninstall 不装引擎也要能把文件摘回原样 ─────────
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-fence-'))
  const p = path.join(dir, 'AGENTS.md')
  const src = '# 用户原文\n\n两行。\n\n'
  fs.writeFileSync(p, src, 'utf8')
  fs.writeFileSync(p, spliceBlock(src, L0).text, 'utf8') // 等价于 init --agents 写完
  const r = spawnSync(process.execPath, [BIN, 'uninstall', '--file', p], { encoding: 'utf8' })
  const back = fs.readFileSync(p, 'utf8')
  check('F9 CLI uninstall 端到端：不用装配引擎，摘完逐字节还原',
    r.status === 0 && back === src, `exit=${r.status} 还原=${back === src}`)
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

// ── F10 帮助里能看见这三条命令，否则等于没做 ────────────────────
{
  const r = spawnSync(process.execPath, [BIN, '--help'], { encoding: 'utf8' })
  const help = r.stdout ?? ''
  check('F10 --help 里有 refresh / uninstall / --file（发现不了的功能等于不存在）',
    r.status === 0 && help.includes('refresh') && help.includes('uninstall') && help.includes('--file'))
}

// ── F11 用户手删块前空行：不许把正文末尾的换行一起切走（P3-3） ──
{
  const src = 'USER TEXT\n'
  const a = spliceBlock(src, L0)                                   // USER TEXT\n + \n + 块 + \n
  const broken = a.text.replace('USER TEXT\n\n', 'USER TEXT\n')    // 用户手工删掉块前空行
  const s = stripBlock(broken)
  check('F11 块前空行被手删：摘完保留用户末尾换行，不吃正文',
    s.text === src && s.removed, `sep=${a.sep} 实际=${JSON.stringify(s.text)}`)
}

// ── F13 行中标记不认：正文里出现一对示例标记，绝不能被当成本插件的块（P1-3）──
{
  const src = '正文 <!-- macro-memory:begin sep="0" --> 中间 <!-- macro-memory:end --> 尾巴\n'
  const a = spliceBlock(src, L0)
  const s = stripBlock(a.text)
  const beginsAtLineStart = (a.text.match(/^<!-- macro-memory:begin/gm) ?? []).length
  check('F13a 行中标记不吞正文：追加后原句一字不少、只多一个行首块',
    a.text.includes(src.trimEnd()) && beginsAtLineStart === 1, `行首块=${beginsAtLineStart}`)
  check('F13b 摘完逐字节回到原文', s.text === src && s.removed, `实际=${JSON.stringify(s.text)}`)
}

// ── F14 文件里有两块：只留一块，摘块一次摘干净（P1-3）────────────
{
  const one = renderBlock(L0)
  const two = `A\n${one}\nB\n${one}\nC\n`
  const a = spliceBlock(two, L0)
  const beginsAtLineStart = (a.text.match(/^<!-- macro-memory:begin/gm) ?? []).length
  const s = stripBlock(two)
  check('F14a refresh 之后文件里只剩一个块', beginsAtLineStart === 1, `行首块=${beginsAtLineStart}`)
  check('F14b 两块一次摘净，块外正文都在', s.text === 'A\nB\nC\n' && s.removed, `实际=${JSON.stringify(s.text)}`)
}

// ── F15 L0 自带标记：拒绝写，不许把幂等写坏（P1-3）─────────────
{
  let threw = ''
  try {
    renderBlock(`${L0}\n<!-- macro-memory:end -->`)
  } catch (err) {
    threw = String(err?.message ?? err)
  }
  check('F15 正文带围栏标记时拒绝渲染', /标记/.test(threw), `throw=${threw || '没抛'}`)
}

// ── F16 文档示例（sep="N" 不是数字）：不算块，init 不动那一节（P1-3）──
{
  const src = '示例：\n<!-- macro-memory:begin sep="N" -->\n说明文字\n<!-- macro-memory:end -->\n尾\n'
  const a = spliceBlock(src, L0)
  const s = stripBlock(a.text)
  check('F16a sep="N" 的示例不被当成块替换', a.text.startsWith(src.trimEnd()), a.action)
  check('F16b 摘完示例块仍在，回到原文', s.text === src, `实际=${JSON.stringify(s.text)}`)
}

// ── F12 落盘是原子的：不留 .tmp，BOM 保留，摘完逐字节回到原文（2026-12-11 加固） ──
// 反例：writeFileSync 直接写目标文件，进程在写入中途被杀 → 用户 AGENTS.md 被截断。
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fence-atomic-'))
  const p = path.join(dir, 'AGENTS.md')
  const user = '\uFEFF# 用户的规矩\n\n- 不许动我的文件\n'
  fs.writeFileSync(p, user, 'utf8')

  const a = applyBlock(p, L0)
  const onDisk = fs.readFileSync(p, 'utf8')
  const expect = spliceBlock(user, L0).text
  const leftovers = fs.readdirSync(dir).filter((n) => n.endsWith('.tmp'))
  check('F12a 注入后磁盘内容与 spliceBlock 逐字节一致（含 BOM）',
    onDisk === expect && onDisk.startsWith('\uFEFF'), `action=${a.action}`)
  check('F12b 注入后没有 .tmp 残留', leftovers.length === 0, JSON.stringify(leftovers))

  const r = removeBlock(p)
  const back = fs.readFileSync(p, 'utf8')
  const left2 = fs.readdirSync(dir).filter((n) => n.endsWith('.tmp'))
  check('F12c 摘块后逐字节回到原文', back === user && r.status === 'removed', `status=${r.status}`)
  check('F12d 摘块后没有 .tmp 残留', left2.length === 0, JSON.stringify(left2))
  fs.rmSync(dir, { recursive: true, force: true })
}

// ── F17 块头 sep 是文件里的数字：异常大的值不许把用户正文切走（2026-12-13 P42）──
// 反例：sep="999999999" 时 padLen 远大于 hit.start，start 变负，slice(0, 负数) 从文件尾部切。
{
  const body = ['用户正文第一段', '', '<!-- macro-memory:begin sep="999999999" v="1" -->', '假块', '<!-- macro-memory:end -->', '', '用户正文第二段', ''].join('\n')
  const s = stripBlock(body)
  check('F17a sep 异常大：只摘那一块，两段正文都在', s.removed && s.text === '用户正文第一段\n用户正文第二段\n', JSON.stringify(s.text))
  const one = locateAll(body)[0]
  check('F17b 解析时把 sep 夹回 0–2', one?.sep === 2, `sep=${one?.sep}`)
}

// ── P429 行内 end 不算块尾：只认行首的 end（2026-12-16）────────────
{
  const src = [
    '前文',
    '<!-- macro-memory:begin sep="0" v="1" -->',
    '块内说明 <!-- macro-memory:end --> 不应结束',
    '真正的尾行',
    '<!-- macro-memory:end -->',
    '后文',
    '',
  ].join('\n')
  const blocks = locateAll(src)
  const head = blocks[0] ? src.slice(blocks[0].start, blocks[0].end) : ''
  check('P429a 行中 end 不截断块：块尾必须落到行首的真 end',
    blocks.length === 1 && head.includes('真正的尾行') && head.includes('不应结束') && src.slice(blocks[0].end) === '\n后文\n',
    `blocks=${blocks.length} tail=${JSON.stringify(src.slice(blocks[0]?.end ?? 0))}`)
  const s = stripBlock(src)
  check('P429b 摘块只删真块：行中示例与块内文字不被当块外残留',
    s.removed && s.text === '前文\n后文\n', JSON.stringify(s.text))
}

// ── P452 --file 不得指向系统目录或盘符根（2026-12-17 P3-29）────────
{
  const winEnv = {
    SystemRoot: 'C:\\Windows',
    ProgramFiles: 'C:\\Program Files',
    'ProgramFiles(x86)': 'C:\\Program Files (x86)',
    ProgramData: 'C:\\ProgramData',
    SystemDrive: 'C:',
  }
  const winBlocked = [
    'C:\\Windows\\AGENTS.md',
    'C:/Program Files/App/AGENTS.md',
    'C:\\Program Files (x86)\\App\\AGENTS.md',
    'C:\\ProgramData\\tool\\AGENTS.md',
    'C:\\AGENTS.md',
  ]
  check(
    'P452a Windows 系统目录与盘符根一律拦下',
    winBlocked.every((p) => isProtectedTarget(p, { platform: 'win32', env: winEnv })),
    winBlocked.filter((p) => !isProtectedTarget(p, { platform: 'win32', env: winEnv })).join(', ') || 'all blocked',
  )
  check(
    'P452b Linux 系统目录拦下，用户项目目录放行',
    ['/etc/AGENTS.md', '/usr/local/AGENTS.md', '/AGENTS.md'].every((p) => isProtectedTarget(p, { platform: 'linux', env: {} })) &&
      !isProtectedTarget('/home/t/proj/AGENTS.md', { platform: 'linux', env: {} }),
  )
  check(
    'P452c 普通 Windows 用户项目目录仍可用',
    !isProtectedTarget('C:\\Users\\t\\proj\\AGENTS.md', { platform: 'win32', env: winEnv }),
  )
  const bad = process.platform === 'win32'
    ? path.join(process.env.SystemRoot || 'C:\\Windows', 'AGENTS.md')
    : '/etc/AGENTS.md'
  let threw = ''
  try {
    resolveTargets(os.tmpdir(), { files: [bad] })
  } catch (err) {
    threw = String(err?.message ?? err)
  }
  check('P452d resolveTargets 拒绝宿主系统目录并给出原因', /系统目录|盘符根目录/.test(threw), threw || '没抛')
  const r = spawnSync(process.execPath, [BIN, 'uninstall', '--file', bad], { encoding: 'utf8' })
  check(
    'P452e CLI uninstall 对系统目录目标非零退出并说明原因',
    r.status !== 0 && /系统目录|盘符根目录/.test(`${r.stdout ?? ''}\n${r.stderr ?? ''}`),
    `exit=${r.status}`,
  )
}

check(
  'P533a macOS 用户临时目录可作规矩文件',
  ['/private/var/folders/ab/cd/T/proj/AGENTS.md', '/private/tmp/proj/AGENTS.md'].every((p) => !isProtectedTarget(p, { platform: 'darwin', env: {} })),
)
check(
  'P533b macOS 临时目录规则不放过系统目录与穿越路径',
  ['/private/var/root/AGENTS.md', '/private/var/db/x/AGENTS.md', '/private/etc/hosts/AGENTS.md', '/private/var/folders-evil/x/AGENTS.md', '/private/var/folders/ab/../../../etc/x/AGENTS.md'].every((p) => isProtectedTarget(p, { platform: 'darwin', env: {} })),
)
// ── [local-patch 2026-12-17 P515] 临时文件写失败时不许回退直接覆盖用户文件 ──
{
  const ws515 = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-fence-p515-'))
  const p515 = path.join(ws515, 'AGENTS.md')
  const orig515 = '# 用户自己的规矩\n原有正文不可丢。\n'
  fs.writeFileSync(p515, orig515, 'utf8')
  const realWrite515 = fs.writeFileSync
  const realWs515 = fs.realpathSync.native(ws515)
  let threw515 = ''
  try {
    fs.writeFileSync = (file, ...rest) => {
      if (String(file).endsWith('.tmp') && path.dirname(String(file)) === realWs515) {
        const err = new Error('P515 ENOSPC')
        err.code = 'ENOSPC'
        throw err
      }
      return realWrite515.call(fs, file, ...rest)
    }
    syncBuiltinESMExports()
    try {
      applyBlock(p515, L0)
    } catch (err) {
      threw515 = `${err?.code ?? ''} ${err?.message ?? err}`
    }
  } finally {
    fs.writeFileSync = realWrite515
    syncBuiltinESMExports()
  }
  const after515 = fs.readFileSync(p515, 'utf8')
  const left515 = fs.readdirSync(ws515).filter((name) => name.endsWith('.tmp'))
  check(
    'P515 临时文件写失败要抛出且原 AGENTS.md 一字不动',
    /ENOSPC|P515/.test(threw515) && after515 === orig515 && left515.length === 0,
    `threw=${threw515 || '没抛'} afterChanged=${after515 !== orig515} left=${JSON.stringify(left515)}`,
  )
  fs.rmSync(ws515, { recursive: true, force: true })
}

// ── P528 工作区里的目录联接不能把 AGENTS.md 的读写带去别处 ──────────
{
  const base528 = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-fence-p528-'))
  const ext528 = path.join(base528, 'external')
  const ws528 = path.join(base528, 'workspace')
  fs.mkdirSync(ext528)
  fs.mkdirSync(ws528)
  const outside528 = path.join(ext528, 'AGENTS.md')
  const seeded528 = spliceBlock('# 外部项目原文\n', L0).text
  const link528 = path.join(ws528, 'docs')
  fs.symlinkSync(ext528, link528, process.platform === 'win32' ? 'junction' : 'dir')
  fs.writeFileSync(outside528, seeded528, 'utf8')
  const linked528 = path.join(link528, 'AGENTS.md')
  let direct528 = ''
  try {
    applyBlock(linked528, `${L0} P528-DIRECT-INJECT`)
  } catch (err) {
    direct528 = `${err?.code ?? ''} ${err?.message ?? err}`
  }
  check(
    'P528a 直接写入经过目录联接的目标要拒绝，外部文件逐字节不变',
    /MACRO_TARGET_LINKED|符号链接|目录联接/.test(direct528) && fs.readFileSync(outside528, 'utf8') === seeded528,
    direct528 || '没抛',
  )

  fs.writeFileSync(outside528, seeded528, 'utf8')
  let resolve528 = ''
  try {
    resolveTargets(ws528, { files: 'docs/AGENTS.md' })
  } catch (err) {
    resolve528 = `${err?.code ?? ''} ${err?.message ?? err}`
  }
  check(
    'P528b resolveTargets 在预检阶段就拒绝工作区里的目录联接',
    /MACRO_TARGET_LINKED|符号链接|目录联接/.test(resolve528),
    resolve528 || '没抛',
  )

  fs.writeFileSync(outside528, seeded528, 'utf8')
  const cli528 = spawnSync(process.execPath, [BIN, 'uninstall', '--file', 'docs/AGENTS.md'], { cwd: ws528, encoding: 'utf8' })
  const msg528 = `${cli528.stdout ?? ''}\n${cli528.stderr ?? ''}`
  check(
    'P528c CLI uninstall 顺着联接摘块要非零退出，外部文件仍逐字节不变',
    cli528.status !== 0 && /MACRO_TARGET_LINKED|符号链接|目录联接/.test(msg528) && fs.readFileSync(outside528, 'utf8') === seeded528,
    `exit=${cli528.status} unchanged=${fs.readFileSync(outside528, 'utf8') === seeded528}`,
  )

  const normal528 = path.join(base528, 'normal', 'AGENTS.md')
  let normalOk528 = false
  let normalErr528 = ''
  try {
    const created528 = applyBlock(normal528, L0, { root: base528 })
    const removed528 = removeBlock(normal528, { root: base528 })
    normalOk528 = created528.action === 'created' && removed528.status === 'removed' && removed528.deleted === true && !fs.existsSync(normal528)
  } catch (err) {
    normalErr528 = String(err?.message ?? err)
  }
  check('P528d 普通工作区路径照常创建、摘除并清理空文件', normalOk528, normalErr528)

  try { fs.unlinkSync(link528) } catch {}
  fs.rmSync(base528, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

// ── P648 真正成对的块之前若有孤立示例 begin：不得重叠配对吞用户正文 ──
{
  const real648 = renderBlock(L0)
  const before648 = '# 用户规矩\n保留我写的半截示例：\n<!-- macro-memory:begin sep="0" v="1" -->\n这一段是用户自己的说明。\n\n'
  const after648 = '\n\n用户结尾。\n'
  const src648 = `${before648}${real648}${after648}`
  const blocks648 = locateAll(src648)
  check('P648a 孤立示例 begin 不另起重叠块：只认真正成对的受管块',
    blocks648.length === 1 && !blocks648[0].broken && src648.slice(blocks648[0].start, blocks648[0].end) === real648,
    JSON.stringify(blocks648.map((one) => ({ start: one.start, end: one.end, broken: one.broken }))))
  const strip648 = stripBlock(src648)
  check('P648b 摘块保留孤立示例、说明与块后正文，只移除受管块',
    strip648.removed && strip648.text.includes(before648) && strip648.text.includes('用户结尾。') && !strip648.text.includes('memory_search / memory_read'),
    JSON.stringify(strip648.text))
  const refreshed648 = spliceBlock(src648, '新的运行手册')
  check('P648c 刷新保留孤立示例、说明与块后正文，只替换受管块',
    refreshed648.action === 'replaced' && refreshed648.text.startsWith(before648) && refreshed648.text.endsWith(after648) &&
      refreshed648.text.includes('新的运行手册') && !refreshed648.text.includes('memory_search / memory_read'),
    JSON.stringify(refreshed648.text))
}

console.log(`\n${pass} PASS / ${fail} FAIL`)
process.exit(fail === 0 ? 0 : 1)
