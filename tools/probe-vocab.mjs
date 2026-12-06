// [macro-memory 0.51.10 · W5] 空结果里的「最近词」。
//
// 背景：引擎在 `noSuchWord` 时只说「这个词一次都没出现过，换词再查」，
// 但不说库里实际用的是什么词。用户只能翻 memory_list / memory_project，或者再猜一个同义说法。
//
// 这个探针证明五件事：
//   V1 纯函数：折光律 → 折光率；发板 → 发版；zzzqqq / 否定词不乱建议
//   V2 词表只收结构化字段：keywords 的数组 / JSON / 逗号串都读得懂，中文引号会清掉
//   V3 只读 active：archived / stale / hidden 的 keyword 不进词表
//   V4 真出口：`noSuchWord` 回执末尾出现候选；正常命中一个字都不多
//   V5 空库：库空时仍然只说「还没有记忆」，不拿词表乱补
//
// 零网络、零 LLM：临时工作区里的一只真库 + 假 flow。
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as Meow from '../vendor/meow-memory/lib/index.js'
import { cleanTerm, keywordsOf, suggestTerms, termMissText, vocabIndex } from '../lib/macro/vocab.js'
import { createSearch } from '../lib/macro/defs/search.js'

let pass = 0
let fail = 0
const ok = (name, cond, detail = '') => {
  if (cond) {
    pass += 1
    console.log(`PASS ${name}${detail === '' ? '' : ` · ${detail}`}`)
  } else {
    fail += 1
    console.log(`FAIL ${name}${detail === '' ? '' : ` · ${detail}`}`)
  }
}

const INDEX = [
  { term: '折光率', count: 3 },
  { term: '翡翠', count: 5 },
  { term: '折射仪', count: 1 },
  { term: '发版', count: 6 },
  { term: 'macOS', count: 2 },
]

// ── V1 纯函数 ─────────────────────────────────────────────────────────────
{
  const typo = suggestTerms('折光律', INDEX, 3)
  ok('V1a 折光律 → 折光率', typo.some((one) => one.term === '折光率'), typo.map((one) => `${one.term}:${one.score.toFixed(2)}`).join(', '))
  const short = suggestTerms('发板', INDEX, 3)
  ok('V1b 发板 → 发版（两字词差一字的短词地板）', short.some((one) => one.term === '发版'), short.map((one) => `${one.term}:${one.score.toFixed(2)}`).join(', '))
  ok('V1c 纯噪声不出候选', suggestTerms('zzzqqq', INDEX, 3).length === 0)
  ok('V1d 窄否定守卫：不存在不推成存在', suggestTerms('不存在', INDEX, 3).length === 0)
  const text = termMissText('折光律', INDEX, 3)
  ok('V1e 回执句含「字面最接近」和候选', text.includes('字面最接近的说法是') && text.includes('「折光率」'), text.slice(0, 100))
  ok('V1f 没有候选时回空串', termMissText('zzzqqq', INDEX, 3) === '')
}

// ── V2 词表形态 ───────────────────────────────────────────────────────────
{
  ok('V2a keywords 真数组', JSON.stringify(keywordsOf(['翡翠', ' 折光率 ', ''])) === JSON.stringify(['翡翠', '折光率']))
  ok('V2b keywords JSON 串', JSON.stringify(keywordsOf('["翡翠","折光率"]')) === JSON.stringify(['翡翠', '折光率']))
  ok('V2c keywords 逗号/顿号串', JSON.stringify(keywordsOf('翡翠, 折光率、宝石')) === JSON.stringify(['翡翠', '折光率', '宝石']))
  ok('V2d 中文引号会清掉', cleanTerm('「折光率」') === '折光率', cleanTerm('「折光率」'))
}

const workspace = mkdtempSync(join(tmpdir(), 'macro-vocab-ws-'))
const emptyWorkspace = mkdtempSync(join(tmpdir(), 'macro-vocab-empty-'))
const dir = '.dsh-meow'
const db = Meow.getDb(workspace, dir)
const active = db.insert({
  level: 'fact',
  content: '翡翠的折光率是 1.66，用折射仪量。',
  keywords: ['翡翠', '折光率'],
  project: '宝石',
  importance: 2,
})
const activeId = active?.id ?? active
db.insert({
  level: 'fact',
  content: '这条已经归档。',
  keywords: ['已归档词', '旧光率'],
  project: '宝石',
  importance: 1,
  status: 'archived',
})
db.insert({
  level: 'fact',
  content: '这条已经过时。',
  keywords: ['过时词'],
  project: '宝石',
  importance: 1,
  status: 'stale',
})
db.insert({
  level: 'lesson',
  content: '发光的习惯：每天记录一次。',
  keywords: ['发光率'],
  project: '工具',
  importance: 2,
})

function noSuch(query) {
  const value = { hits: [] }
  Object.defineProperty(value, '_verdict', {
    value: { kind: 'noSuchWord', dfSeen: 0, dfTotal: 0, docCount: 1 },
    enumerable: false,
  })
  return { text: `库里没有「${query}」这个词：一次都没出现过。换词再查。`, value }
}

function hit(query) {
  return {
    text: `命中：${query}（1 条）\n- [${activeId}] 翡翠的折光率是 1.66`,
    value: { hits: [{ id: activeId, content: '翡翠的折光率是 1.66' }] },
  }
}

const flow = {
  async flushLinks() {},
  async call(name, args) {
    if (name !== 'memory_search') throw new Error(`探针假 flow 只认 memory_search：${name}`)
    return String(args.query ?? '').includes('翡翠') ? hit(args.query) : noSuch(args.query)
  },
  async tryCall() {
    return null
  },
}

try {
  // ── V3 索引只收 active ─────────────────────────────────────────────────
  {
    const index = vocabIndex({ workspace, dir })
    const terms = new Set(index.map((one) => one.term))
    ok('V3a 词表收了 keywords 里的折光率', terms.has('折光率'), [...terms].join(','))
    ok('V3b 词表收了 project 宝石', terms.has('宝石'), [...terms].join(','))
    ok('V3c archived 的 keyword 不进词表', !terms.has('已归档词'))
    ok('V3d stale 的 keyword 不进词表', !terms.has('过时词'))
    const hidden = vocabIndex({ workspace, dir, hidden: new Set([activeId]) })
    ok('V3e hidden 条目整条不进词表', !hidden.some((one) => one.term === '折光率'))

    const toolTerms = new Set(vocabIndex({ workspace, dir, project: '工具' }).map((one) => one.term))
    ok('V3f 项目过滤只收本项目词', toolTerms.has('发光率') && toolTerms.has('工具') && !toolTerms.has('折光率') && !toolTerms.has('宝石'), [...toolTerms].join(','))

    const lessonTerms = new Set(vocabIndex({ workspace, dir, levels: ['lesson'] }).map((one) => one.term))
    ok('V3g 层过滤只收本层词', lessonTerms.has('发光率') && !lessonTerms.has('折光率'), [...lessonTerms].join(','))

    const archivedTerms = new Set(vocabIndex({ workspace, dir, status: 'archived' }).map((one) => one.term))
    ok('V3h status=archived 时只收归档词', archivedTerms.has('旧光率') && !archivedTerms.has('折光率'), [...archivedTerms].join(','))
  }

  const exec = { agent: { session: { header: { cwd: workspace } } } }
  const tool = createSearch({ flow, meowDir: dir })
  const textOf = (v) => (typeof v === 'string' ? v : JSON.stringify(v))

  // ── V4 真出口 ─────────────────────────────────────────────────────────
  {
    const miss = textOf(await tool.execute({ query: '折光律', expand: false }, exec))
    ok('V4a noSuchWord 回执照旧说「一次都没出现过」', miss.includes('一次都没出现过'), miss.slice(0, 100))
    ok('V4b 回执追加了字面最近的折光率', miss.includes('字面最接近的说法是') && miss.includes('「折光率」'), miss.slice(-180))
    const normal = textOf(await tool.execute({ query: '翡翠', expand: false }, exec))
    ok('V4c 正常命中不出现候选句', !normal.includes('字面最接近的说法是'), normal.slice(0, 100))
    const noise = textOf(await tool.execute({ query: 'zzzqqq', expand: false }, exec))
    ok('V4d 纯噪声不出候选句', !noise.includes('字面最接近的说法是'), noise.slice(-100))

    const scoped = textOf(await tool.execute({ query: '发光律', project: '工具', level: 'lesson', expand: false }, exec))
    ok('V4e 项目/层过滤后只荐本范围内的词', scoped.includes('「发光率」') && !scoped.includes('「折光率」'), scoped.slice(-160))

    const crossProject = textOf(await tool.execute({ query: '折光律', project: '工具', expand: false }, exec))
    ok('V4f 不在本项目里时不许跨项目荐词', !crossProject.includes('字面最接近的说法是'), crossProject.slice(-100))

    const historical = textOf(await tool.execute({ query: '折光律', as_of: '2026-01-01', expand: false }, exec))
    ok('V4g as_of 回溯不拿今天的词表荐词', !historical.includes('字面最接近的说法是'), historical.slice(-100))
  }

  // ── V5 空库 ───────────────────────────────────────────────────────────
  {
    const emptyDb = Meow.getDb(emptyWorkspace, dir)
    emptyDb.list('fact', {})
    const emptyExec = { agent: { session: { header: { cwd: emptyWorkspace } } } }
    const emptyText = textOf(await tool.execute({ query: '折光律', expand: false }, emptyExec))
    ok('V5a 空库不追加候选句', !emptyText.includes('字面最接近的说法是'), emptyText.slice(-100))
  }
} finally {
  try {
    db.close()
  } catch {}
  for (const one of [workspace, emptyWorkspace]) {
    try {
      rmSync(one, { recursive: true, force: true })
    } catch {}
  }
}

console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILED'} · probe-vocab ${pass}/${pass + fail}`)
process.exit(fail === 0 ? 0 : 1)
