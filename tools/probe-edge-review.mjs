/**
 * 轻量连接审查探针：只钉住提示词入口与 dream 首轮注入，不启动 DSH、不碰真实记忆库。
 * 用法：node tools/probe-edge-review.mjs
 */
import { root } from './_root.mjs'
import { registerHooks } from 'node:module'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const home = mkdtempSync(join(tmpdir(), 'macro-edge-review-'))
process.env.DSH_HOME = home
const stubDir = mkdtempSync(join(tmpdir(), 'macro-edge-review-stub-'))
const stubFile = join(stubDir, 'dsh-llm.mjs')
writeFileSync(
  stubFile,
  'export function createUserMessage(init){return {role:"user",...init}}\nexport function boundContextSummary(t){return String(t).slice(0,120)}\nexport default {createUserMessage,boundContextSummary}\n',
)
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@deepseek-ai/dsh-llm') return { url: pathToFileURL(stubFile).href, shortCircuit: true }
    return nextResolve(specifier, context)
  },
})

let checks = 0
let failures = 0
const check = (name, ok, detail = '') => {
  checks += 1
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`)
}

const Meow = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
Meow.setPromptLang('zh')
const rounds = [
  { kind: 'atomic', groups: [{ name: '', rows: [] }] },
  { kind: 'atomic', groups: [{ name: '', rows: [] }] },
]
const textOf = (message) => message.content.map((c) => c.text ?? '').join('\n')
const first = textOf(Meow.buildDreamMessage(null, 'sess-edge-review', Date.now(), rounds, 0))
const second = textOf(Meow.buildDreamMessage(null, 'sess-edge-review', Date.now(), rounds, 1))

const zhReflect = readFileSync(join(root, 'vendor', 'meow-memory', 'lib', 'prompts', 'zh', 'reflect.md'), 'utf8')
check('R1 反思里有连接抽查入口', zhReflect.includes('连接抽查') && zhReflect.includes('memory_link(action="mute"'))
check('R2 反思明确只断错边、不归档记忆', zhReflect.includes('断的是错边，不是记忆') && zhReflect.includes('最多 1 条'))
check('D1 dream 首轮插入抽检提示', first.includes('连接抽检') && first.includes('memory_admin(action="suspect"'))
check('D2 dream 抽检要求复核两端且不铺邻居', first.includes('memory_read(neighbors=0)') && first.includes('memory_link(action="mute"'))
check('D3 dream 只在第一轮出现一次', (first.match(/连接抽检/g) || []).length === 1 && !second.includes('连接抽检'))
check('D4 dream 抽检上限为 1 条', first.includes('最多挑 1 条') && first.includes('不要归档条目'))

for (const lang of ['zh', 'en', 'pt-br']) {
  const p = join(root, 'vendor', 'meow-memory', 'lib', 'prompts', lang, 'dream-edge-audit.md')
  const t = readFileSync(p, 'utf8')
  check(`${lang} 抽检槽位非空且带上限`, t.length > 100 && /limit=3/.test(t) && /mute/.test(t))
}

rmSync(home, { recursive: true, force: true })
rmSync(stubDir, { recursive: true, force: true })
console.log('---')
console.log(failures === 0 ? `ALL PASS (${checks})` : `${failures} FAILURE(S) / ${checks}`)
process.exit(failures === 0 ? 0 : 1)
