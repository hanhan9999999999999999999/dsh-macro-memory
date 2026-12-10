/**
 * 探针：lesson 三段式（0.58.0 · P0-2）
 *
 * 为什么要有这一支：lesson 是七层里最长的一层（真库中位 300+ 字），注入给每条的预算
 * 只有 injectBodyMax（默认 240）字，squeezeBody 只能从头截——而人写 lesson 时最值钱的
 * 往往在末尾那几行「坑」。这一支把带 `## 何时用 / ## 步骤 / ## 坑` 的 lesson 重排成
 * 「何时用：…；步骤：①…②…；坑：…」，守的是七条底线：
 *  ① 开关关着必须逐字回到 0.57.x（同一批 entries 输出完全相等）。
 *  ② 没有这三个标题的老 lesson 一个字都不改——不迁移、不猜。
 *  ③ 只认整行标题：`## 步骤说明` / `## 背景` 里的内容不许被当成三段。
 *  ④ 预算不够时按 坑 → 步骤 → 何时用 丢（先保「别怎么做」）。
 *  ⑤ 效果只及 lesson：fact / topic 就算写了同样的标题也原样走 squeezeBody。
 *  ⑥ 上限可调且单调，坏值回默认，不炸。
 *  ⑦ 头行、条数、picks 口径不变——三段式只换正文那一块。
 */
import { root } from './_root.mjs'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const V = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
const src = readFileSync(join(root, 'vendor', 'meow-memory', 'lib', 'index.js'), 'utf8')

let pass = 0
let fail = 0
const bad = []
function ok(name, cond, detail) {
  if (cond) {
    pass++
    console.log('PASS ' + name + (detail ? '  ' + detail : ''))
  } else {
    fail++
    bad.push(name + '  ' + (detail ?? ''))
    console.log('FAIL ' + name + '  ' + (detail ?? ''))
  }
}

const LESSON = [
  '> 部署前先看这条。',
  '',
  '## 何时用',
  '改 dsh-home 下的配置文件、或者动 vendor 里的随包源码之前。',
  '',
  '## 步骤',
  '1. 先把要改的文件整份拷到 D:\\备份\\<时间戳>-<任务名>\\。',
  '2. 改完跑对应的 probe，再跑 skeleton --check。',
  '3. 最后才让主人重启 DSH。',
  '',
  '## 坑',
  '- 别顺手重启 DSH 进程，主人自己来。',
  '- 别直接改 lib/client.js，下次 build 会被覆盖。',
].join('\n')

const BASE = { injectMaxChars: 0, titleMax: 40, injectBodyMax: 240 }
const entry = (content, level = 'lesson') => ({
  id: 'a1b2c3d4e5f6',
  level,
  content,
  project: 'dsh-macro-memory',
  updated_at: 1765331200000,
})
const render = (e, opts) => V.renderHitEntries([e], { ...BASE, ...opts }, '改配置文件前要做什么').text

// —— ① 开关默认与关态 ——
ok('A1 DEFAULT_OPTS 里 lessonSection 默认 false', /lessonSection:\s*false/.test(src) && /lessonSectionMax:\s*LESSON_SECTION_MAX_DEF/.test(src))
const offText = render(entry(LESSON), { lessonSection: false })
const offImplicit = render(entry(LESSON), {})
ok('A2 不传开关 === 显式 false（逐字）', offText === offImplicit)
ok('A3 关着时不含三段写的正文', !offText.includes('何时用：') && !offText.includes('坑：'))

// —— ② 开态：三段出现，markdown 标题消失 ——
const onText = render(entry(LESSON), { lessonSection: true })
ok('B1 开态给出「何时用：」', onText.includes('何时用：改 dsh-home 下的配置文件'), onText.split('\n').find((l) => l.includes('何时用：')))
ok('B2 开态给出「步骤：①…②…」且只两条', onText.includes('步骤：①先把要改的文件') && onText.includes('②改完跑对应的 probe') && !onText.includes('③'))
ok('B3 开态给出「坑：」且两条都在', onText.includes('坑：别顺手重启 DSH 进程') && onText.includes('别直接改 lib/client.js'))
ok('B4 开态不再出现 markdown 标题', !/##\s*(何时用|步骤|坑)/.test(onText))
ok('B5 开态比关态短（同一预算下信息密度更高）', onText.length < offText.length, `${onText.length} < ${offText.length}`)
ok('B6 列表序号被改写、原文「1. 」没漏进来', !onText.includes('1. 先把') && !onText.includes('- 别顺手'))

// —— ③ 没有三段标题的老 lesson：一字不改 ——
const OLD = '这是一条 2026 年 7 月写的老 lesson，没有小标题，只有一段很长的话。'.repeat(6)
ok('C1 老 lesson 开与关逐字相同', render(entry(OLD), { lessonSection: true }) === render(entry(OLD), {}))

// 标题必须整行：`## 步骤说明` 不算
const NEAR = '## 步骤说明\n先看日志再看代码。\n## 背景\n这段别被当成坑。'
ok('C2 近似标题（## 步骤说明）不算三段', render(entry(NEAR), { lessonSection: true }) === render(entry(NEAR), {}))

// —— ④ 只认 lesson 层 ——
ok('D1 fact 层写了三段标题也不重排', render(entry(LESSON, 'fact'), { lessonSection: true }) === render(entry(LESSON, 'fact'), {}))
ok('D2 topic 层同样不重排', render(entry(LESSON, 'topic'), { lessonSection: true }) === render(entry(LESSON, 'topic'), {}))

// —— ⑤ 预算丢弃顺序：坑 → 步骤 → 何时用 ——
const tight = render(entry(LESSON), { lessonSection: true, lessonSectionMax: 40 })
ok('E1 上限 40 字：只留「何时用」一段', tight.includes('何时用：') && !tight.includes('坑：') && !tight.includes('步骤：'), tight.split('\n').find((l) => l.includes('何时用：')))
const mid = render(entry(LESSON), { lessonSection: true, lessonSectionMax: 130 })
ok('E2 上限 130：留到「步骤」、丢掉「坑」', mid.includes('步骤：') && !mid.includes('坑：'), mid.split('\n').find((l) => l.includes('步骤：')))
const wide = render(entry(LESSON), { lessonSection: true, lessonSectionMax: 400 })
ok('E3 上限 400：三段全在', wide.includes('何时用：') && wide.includes('步骤：') && wide.includes('坑：'))

// —— ⑥ 上限真的生效、坏值不炸 ——
const bodyOf = (t) => t.split('\n').filter((l) => /^(何时用|步骤|坑)：/.test(l)).join('')
const tightBody = bodyOf(tight)
ok('F1 上限 40：三段写正文 ≤ 40 字', tightBody.length <= 40, `${tightBody.length} 字`)
const nan = render(entry(LESSON), { lessonSection: true, lessonSectionMax: 'abc' })
ok('F2 上限写坏（字符串）回默认 240、不炸', nan.includes('何时用：') && bodyOf(nan).length <= 240, `${bodyOf(nan).length} 字`)
const zero = render(entry(LESSON), { lessonSection: true, lessonSectionMax: 0 })
ok('F3 上限 0 夹成 ≥1、不产生空正文', zero.includes('何时用：') || zero.includes('坑：'))

// —— ⑦ 只换正文：头行与条数不变 ——
const two = [
  { ...entry(LESSON), id: 'aaaaaaaa1111' },
  { ...entry('## 坑\n- 第二条也有坑。'), id: 'bbbbbbbb2222' },
]
const onTwo = V.renderHitEntries(two, { ...BASE, lessonSection: true }, 'q')
const offTwo = V.renderHitEntries(two, { ...BASE }, 'q')
ok('G1 开与关条数相同', onTwo.modes.length === offTwo.modes.length, `${onTwo.modes.length} / ${offTwo.modes.length}`)
ok('G2 两条 id 前 8 位都在（头行不变）', onTwo.text.includes('aaaaaaaa') && onTwo.text.includes('bbbbbbbb'))
ok('G3 空正文不炸', typeof render(entry(''), { lessonSection: true }) === 'string')

// —— ⑧ 源码口径：只对 lesson、只在 squeezeBody 前换正文 ——
ok('H1 只在 level === lesson 时调用', /o\.lessonSection === true && left\.level === 'lesson' \? lessonSectionOf\(/.test(src))
ok('H2 squeezeBody 收的是 bodySrc 而不是 left.content', /squeezeBody\(bodySrc, per, qTerms\)/.test(src))
ok('H3 有「没有三段标题就返回 null」的出口', /if \(secs\.when\.length === 0 && secs\.step\.length === 0 && secs\.pit\.length === 0\) return null/.test(src))

// —— ⑨ 写作提示：只对 lesson 提，且仍是「提示」不是「校验」 ——
const R = await import(pathToFileURL(join(root, 'lib', 'macro', 'defs', 'remember.js')).href)
const long = '过程'.repeat(150)
const hintLesson = R.salienceHintOf({ content: long, level: 'lesson' })
const hintFact = R.salienceHintOf({ content: long, level: 'fact' })
ok('I1 lesson 长文提示里带三段写建议', hintLesson.includes('写法建议') && hintLesson.includes('## 何时用') && hintLesson.includes('## 坑'))
ok('I2 fact 长文不贴 lesson 建议', !hintFact.includes('写法建议'))
ok('I3 提示仍是「可以忽略」，不出现强制措辞', hintLesson.includes('可以忽略') && !hintLesson.includes('必须') && !hintLesson.includes('禁止'))

console.log('')
console.log(`ALL PASS：${pass}/${pass + fail}`)
if (fail > 0) {
  for (const b of bad) console.log(b)
  process.exit(1)
}
