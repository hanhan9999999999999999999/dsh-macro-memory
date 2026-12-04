#!/usr/bin/env node
// 中文疑问框架剥离（0.36.2）量尺：回执说「剥掉了什么」，就必须真的剥掉什么。
//
// 为什么要有这一支：`stripQuestionFrame` 里有两张表——`matched`（回执里报剥了哪些词）用宽表，
// 真正执行 `replace` 的 `QUESTION_FRAME` 用窄表，宽表多出 9 个模式：
//   `什么时间 / 多长时间 / 怎么样 / 要不要 / 可不可以 / 需不需要 / 哪一 / 什么叫 / 什么是`
// 于是问句里只要出现这 9 个，回执报「疑问框架按虚词处理了：要不要」，而 `text` 一个字都没动、
// bigram 照原样进打分。这种「报而不剥」在纯词法引擎里是隐形的：读数只会差一点点，
// 回执却明确宣称做过处理。`哪一` 尤其要紧——中文时间题大量用「哪一天 / 哪一个」，
// 而窄表只挡「哪个 / 哪些」，`CJK_FUNC_WORDS` 里也没有「哪一」。
//
// 判据只看「说与做是否一致」，不钉读数：
//   S1 26 个框架词逐个灌进问句：`stripped` 报了它，`text` 里就必须真的没有它；
//   S2 反过来也不能漏：26 个词每个都得进 `stripped`；
//   S3 阴性对照：不含框架词的问句，`text` 原样、`stripped` 为空；
//   S4 短句护栏：剥完不足 4 个字符就整体回退（宁可带噪声，不许凭空空手），`stripped` 也清空；
//   S5 一句多个框架词：全部进 `stripped`，且 `text` 里一个不剩；
//   S6 幂等：同一句剥两次，第二次 `stripped` 为空、`text` 不再变化。
import { root } from './_root.mjs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const GREEN = (s) => `\u001b[32m${s}\u001b[0m`
const RED = (s) => `\u001b[31m${s}\u001b[0m`
let pass = 0
let fail = 0
function check(label, ok, extra) {
  if (ok) {
    pass += 1
    console.log(`PASS  ${label}${extra === undefined ? '' : `  ${extra}`}`)
  } else {
    fail += 1
    console.log(`FAIL  ${label}${extra === undefined ? '' : `  ${extra}`}`)
  }
}

const { stripQuestionFrame } = await import(pathToFileURL(join(root, 'vendor/meow-memory/lib/index.js')).href)

// 引擎 `QUESTION_FRAME` 的完整清单：改这张表就该同时改这里，两边不一致就说明有人在改词表时漏了判据。
const FRAMES = [
  '什么时候', '什么时间', '多长时间', '多久', '怎么办', '怎么样', '怎么', '为什么', '为啥',
  '要不要', '是不是', '能不能', '会不会', '有没有', '可不可以', '需不需要', '该不该',
  '哪些', '哪个', '哪一', '多少', '是否', '如何', '什么叫', '什么是', '是什么',
]

// S1 说剥就真剥
const leaked = []
const notReported = []
for (const p of FRAMES) {
  const q = `${p}这个功能值得做吗`
  const r = stripQuestionFrame(q)
  if (!r.stripped.includes(p)) notReported.push(p)
  else if (r.text.includes(p)) leaked.push(p)
}
check('S1 26 个框架词：报剥掉的必须真从 text 里消失（「报而不剥」= 回执撒谎）', leaked.length === 0,
  leaked.length === 0 ? '26/26 一致' : `漏剥 ${leaked.length} 个：${leaked.join(' / ')}`)
check('S2 26 个框架词一个不漏地进 stripped（窄表漏掉的那 9 个曾经既不报也不剥）', notReported.length === 0,
  notReported.length === 0 ? '26/26 命中' : `没认出来 ${notReported.length} 个：${notReported.join(' / ')}`)

// S3 阴性对照
{
  const q = '把索引换成 B 树试试'
  const r = stripQuestionFrame(q)
  check('S3 不含框架词的问句：text 逐字不变、stripped 为空（剥离不许误伤普通问句）',
    r.text === q && r.stripped.length === 0, `text=${JSON.stringify(r.text)} stripped=${JSON.stringify(r.stripped)}`)
}

// S4 短句护栏
{
  const q = '怎么办'
  const r = stripQuestionFrame(q)
  check('S4 剥完不足 4 字符时整体回退：text 原样、stripped 清空（不许凭空空手）',
    r.text === q && r.stripped.length === 0, `text=${JSON.stringify(r.text)} stripped=${JSON.stringify(r.stripped)}`)
}

// S5 一句多个框架词
{
  const q = '什么时候该不该改成异步，要不要先量一下'
  const r = stripQuestionFrame(q)
  const want = ['什么时候', '该不该', '要不要']
  const got = want.filter((w) => r.stripped.includes(w))
  const left = want.filter((w) => r.text.includes(w))
  check('S5 一句里的多个框架词全部剥掉：stripped 全收、text 一个不剩',
    got.length === want.length && left.length === 0,
    `stripped=${JSON.stringify(r.stripped)} 残留=${JSON.stringify(left)}`)
}

// S6 幂等
{
  const q = '哪一天他们去的公园，需不需要提前订票'
  const a = stripQuestionFrame(q)
  const b = stripQuestionFrame(a.text)
  check('S6 二次剥离幂等：再剥一次不再变化、也不报词（同一段词被剥两次只报一次的上游保证）',
    b.text === a.text && b.stripped.length === 0, `a=${JSON.stringify(a.text)} b=${JSON.stringify(b.text)}`)
}

console.log(fail === 0 ? GREEN(`\nALL PASS  ${pass}/${pass + fail}`) : RED(`\nFAILED  ${fail}/${pass + fail}`))
process.exit(fail === 0 ? 0 : 1)
