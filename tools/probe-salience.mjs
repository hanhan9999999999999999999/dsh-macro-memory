#!/usr/bin/env node
// 写入端 salience 自检的量尺（0.9.3 · W7 / F19 · PLAN-COMMERCIAL §12.7 F19 + §12.7.5 验收第 4 行）。
//
// 为什么要有这一支：计划里 F19 的验收是两条互相咬着的判据——
//   「一条 ≥200 字记忆写入回执含提示句；一条 40 字记忆**不含**」
// 单看前半句，任何「无脑贴一句」的实现都能过；单看后半句，任何「永远不贴」的实现也能过。
// 合起来才钉住「只在长条上出声」这件事。所以这里两侧都造，而且边界（199 / 200）单独造一条。
//
// 另外三条是这一版真正的风险面，不属于「文案好不好看」：
//   1) 提示排在回执**最后**：它只评论这一条，不该插在取代/巩固中间（顺序错了读起来像我替你判决）；
//   2) 上游没回执（said 为空）时**不许**贴：那条路已经说「这不是已经记住了」，再问「结论还是过程」
//      等于催人给一条没落库的东西下判断；
//   3) 开关三处同值 + 写错退 off：这是个不改库的文案开关，但口径必须跟 consolidate / autoSupersede
//      一致，否则面板上是三套语义，配错还会变成每写一条多一段话。
//
// 不做的事：不连真库、不写文件、不看时钟。全部是桩。
import { root } from './_root.mjs'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRemember, salienceHintOf, salienceLengthOf, salienceMode } from '../lib/macro/defs/remember.js'

void root
const here = root
const R = (p) => readFileSync(join(here, p), 'utf8')

const GREEN = (s) => `\u001b[32m${s}\u001b[0m`
const RED = (s) => `\u001b[31m${s}\u001b[0m`
let pass = 0
let fail = 0

function ok(label, cond, extra) {
  if (cond) {
    pass += 1
    console.log(`PASS  ${label}${extra === undefined ? '' : `  ${extra}`}`)
  } else {
    fail += 1
    console.log(`FAIL  ${label}${extra === undefined ? '' : `  ${extra}`}`)
  }
}

const NEW_ID = '0new0001abcd1420'
const KEYWORDS = ['salience', '写入回执', '结论还是过程']

// 40 字（约）：短条，不该出声。用中文按码点数字数，别用 .length（这里全走 salienceLengthOf）。
const SHORT = '本鲸今天把注入层的两道闸接完了，行数闸与字节闸各自独立，探针 32 条全绿。'
// 199 / 200 / 400 字：边界三连。199 = 差一个码点就不出声；200 恰好出声；400 是典型长条。
const pad = (n) => '海'.repeat(n)
const AT_199 = `短${pad(197)}` // 1 + 197 = 198... 下面用 salienceLengthOf 校准，不靠手数
// 长条：300 字下限，确保远超门槛（探针自己数错字数就会假红——这一版第一版就是这么红的）。
const LONG = `2026-11-27 · 注入层索引化的来龙去脉：${pad(300)}`

/** 假 flow：主写入走 call；巩固/取代的检索走 tryCall。默认把两条可选项都关掉，只量 salience。 */
function makeFlow({ said = null } = {}) {
  const calls = []
  return {
    calls,
    of: (name) => calls.filter((one) => one.name === name && one.via === 'tryCall'),
    main: (name) => calls.filter((one) => one.name === name && one.via === 'call'),
    async call(name, payload) {
      calls.push({ name, payload, via: 'call' })
      if (said !== null) return { text: said, value: {} }
      return { text: `✅ 已写入（${payload.project}/${payload.level ?? 'fact'}）`, value: { id: NEW_ID } }
    },
    async applyLinks() {
      return ''
    },
    async tryCall(name, payload) {
      calls.push({ name, payload, via: 'tryCall' })
      if (name === 'memory_search') return { text: '', value: { hits: [] } }
      return { text: '', value: null }
    },
  }
}

async function run({ content = LONG, config = {}, said = null } = {}) {
  const flow = makeFlow({ said })
  const tool = createRemember({ flow, config: { autoSupersede: 'off', consolidate: 'off', ...config } })
  const text = await tool.execute({ content, project: '宏记忆', keywords: KEYWORDS, importance: 2, level: 'topic' }, {})
  return { text, flow }
}

// ── F0 纯函数形状：量的是码点，不是字节也不是 UTF-16 单元 ────────────────────────────
const n199 = `短${pad(199 - 1)}`
const n200 = `短${pad(200 - 1)}`
ok('F0a salienceLengthOf 数的是码点（中文 1 字算 1，不算 3 字节）', salienceLengthOf('海海海') === 3, String(salienceLengthOf('海海海')))
ok('F0b 首尾空白不计入（同一条换个缩进不该改变判定）', salienceLengthOf(`  ${n200}\n\n`) === 200, String(salienceLengthOf(`  ${n200}\n\n`)))
ok('F0c 非字符串一律当 0（不让 undefined 混进「长条」）', salienceLengthOf(undefined) === 0 && salienceLengthOf(null) === 0 && salienceLengthOf(42) === 0)

// ── F1 阈值：199 静、200 响、40 静（这一组就是验收那两句）──────────────────────────
ok('F1a 199 字：差一个码点，一个字都不加', salienceHintOf({ content: n199, mode: 'on' }) === '', String(salienceLengthOf(n199)))
const at200 = salienceHintOf({ content: n200, mode: 'on' })
ok('F1b 200 字：恰好在门槛上就出声（>=，不是 >）', at200.includes('结论') && at200.includes('过程'), `${at200.length}B`)
ok('F1c 40 字的短条：一个字都不加（短条不打扰）', salienceHintOf({ content: SHORT, mode: 'on' }) === '', String(salienceLengthOf(SHORT)))
ok('F1d 提示里报了这条有多少字，人不用自己数', at200.includes(String(salienceLengthOf(n200))), at200.split('\n')[1] ?? '')

// ── F2 开关：off / 写错值都安静，且与默认档不同 ─────────────────────────────────────
ok('F2a off：长条也不出声', salienceHintOf({ content: n200, mode: 'off' }) === '')
ok('F2b 写错值当 off（这个开关不该因为拼错就变成每条都多一段话）', salienceMode({ salienceHint: 'yes' }) === 'off' && salienceMode({ salienceHint: 1 }) === 'off')
ok('F2c 没配就是 on（在档上的默认值）', salienceMode({}) === 'on' && salienceMode({ salienceHint: ' ON ' }) === 'on')

// ── F3 装进 execute：默认档下长条有、短条没有 ────────────────────────────────────────
const long = await run({ content: LONG })
const short = await run({ content: SHORT })
ok('F3a 默认档：≥200 字的写入回执末尾带提示句', long.text.includes('结论') && long.text.includes('过程'), `${long.text.length}B`)
ok('F3b 40 字：同一条路上一个字都不多（回执只剩上游那句话）', !short.text.includes('结论') && short.text.includes('已写入'), `${short.text.length}B`)
ok('F3c 提示在**最后**一段：它只评论这一条，不夹在中间', long.text.trimEnd().endsWith('再动笔。'), JSON.stringify(long.text.slice(-30)))
ok(
  'F3e 顺序：先报「已写入」，再自检（提示不许抢在上游回执前面）',
  long.text.indexOf('已写入') >= 0 && long.text.indexOf('已写入') < long.text.indexOf('顺手自检一句'),
  `已写入@${long.text.indexOf('已写入')} / 自检@${long.text.indexOf('结论还是过程')}`,
)
// F1（0.19.0）起写入回执可能多一行「槽位：…」——长条切得出四槽、短条切不出，
// 所以对拍「off 档是否只剩上游那句话」时要先把这一行摘掉：这条判据量的是**提示句**有没有少/多，
// 不是量槽位（槽位归 probe-slots 管）。
const stripSlots = (t) => t.split('\n').filter((l) => !l.startsWith('槽位：')).join('\n')
ok('F3d off 档：与短条那条逐字同构（都是上游那句话）', stripSlots((await run({ content: LONG, config: { salienceHint: 'off' } })).text).trim() === stripSlots(short.text).trim())

// ── F4 上游空回执：这条路说「没写进去」，不许再问「结论还是过程」────────────────────
const empty = await run({ content: LONG, said: '' })
ok('F4a 上游一个字没回：回执说「这不是已经记住了」', empty.text.includes('这不是「已经记住了」'))
ok(
  'F4b 而且**不**贴 salience 提示（催人给没落库的东西下判断是错的）',
  !empty.text.includes('顺手自检一句') && !empty.text.includes('下次真会用到') && empty.text.split('\n\n').length === 1,
  `${empty.text.length}B / ${empty.text.split('\n\n').length} 段`,
)
ok('F4c 上游空回执那一路，连 id 都没有——提示必须挂在 newId 上', empty.flow.main('memory_remember').length === 1)

// ── F5 配置三处同值（默认 / 白名单 / schema）──────────────────────────────────────
const libSrc = R('lib/index.js')
const keysOf = (src) => {
  const m = src.match(/const MACRO_KEYS = \[([\s\S]*?)\]/)
  return m ? m[1].split(',').map((x) => x.trim().replace(/['"\s]/g, '')).filter(Boolean) : []
}
const macKeys = keysOf(libSrc)
ok('F5a MACRO_DEFAULTS 里有 salienceHint，默认 on', /salienceHint: 'on'/.test(libSrc))
ok('F5b MACRO_KEYS 白名单里有（不然设置页写了不生效）', macKeys.includes('salienceHint'), macKeys.join(','))
ok('F5c Config schema 里也有（不然写入被宿主 strip 剃掉）', libSrc.includes('salienceHint: z.string().default(MACRO_DEFAULTS.salienceHint)'))
ok('F5d 三处同值：默认值就是 schema 的默认值（不写第二份字面量）', /salienceHint: z\.string\(\)\.default\(MACRO_DEFAULTS\.salienceHint\)/.test(libSrc))

// ── F6 文案本身：可忽略、不说教、不给硬规则 ─────────────────────────────────────────
const hint = at200
ok('F6a 明说「可以忽略、库里已经写完」（提示不是规则）', hint.includes('可以忽略') && hint.includes('已经写完'))
ok('F6b 不问「值不值得记」而是问「结论还是过程」——判断权还给写的人', hint.includes('结论') && hint.includes('过程') && hint.includes('下次真会用到'))
ok('F6c 不许出现「只记失败」「只记结论」这类硬规则', !/只记失败|只记结论|必须只记/.test(hint))
ok('F6d 提示长度有上限（不随正文长度线性膨胀）', hint.length <= 600, `${hint.length}B`)

console.log(fail === 0 ? GREEN(`\n${pass} PASS / 0 FAIL`) : RED(`\n${pass} PASS / ${fail} FAIL`))
process.exitCode = fail === 0 ? 0 : 1
