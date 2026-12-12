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
import { applyBlock, removeBlock } from '../lib/core/agents-file.js'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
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

console.log(`\n${pass} PASS / ${fail} FAIL`)
process.exit(fail === 0 ? 0 : 1)
