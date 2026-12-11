import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildReflectMessage, closeAllDbs, composeReflectText, setPromptLang } from '../vendor/meow-memory/lib/index.js'

setPromptLang('zh')
const normal = composeReflectText('请回顾聊天历史。', '用户: 修一下登录\n助手: 已定位到 token 刷新。', ['⚠️ 这一轮出了事故'])
assert.match(normal, /^\[meow-memory-reflect\] 请回顾聊天历史。/)
assert.match(normal, /【最近一轮摘录】/)
assert.match(normal, /token 刷新/)
assert.match(normal, /⚠️ 这一轮出了事故/)
assert.doesNotMatch(normal, /undefined/)

const long = composeReflectText('p', `HEAD-${'x'.repeat(5000)}-TAIL`)
assert.match(long, /-TAIL$/)
assert.doesNotMatch(long, /HEAD-/)
assert.ok(long.length < 3200, `excerpt should be capped, got ${long.length}`)

const emptyTurn = composeReflectText('p', '   ')
assert.match(emptyTurn, /本轮没有可摘录的对话文本/)
assert.match(emptyTurn, /不要声称消息为空/)

const emptyPrompt = composeReflectText('   ', '用户: 只发了一句')
assert.match(emptyPrompt, /提示词文件为空/)
assert.match(emptyPrompt, /只发了一句/)
assert.ok(emptyPrompt.replace('[meow-memory-reflect]', '').trim().length > 20)

setPromptLang('en')
const english = composeReflectText('', 'user: hello')
assert.match(english, /\[Latest turn excerpt\]/)
assert.match(english, /prompt file is empty/)
assert.doesNotMatch(english, /提示词文件为空/)

setPromptLang('zh')
const workspace = mkdtempSync(join(tmpdir(), 'probe-reflect-message-'))
try {
  const message = buildReflectMessage(workspace, '用户: BUILD-UNIQUE-TEXT')
  const text = message.content.map((block) => block.text ?? '').join('\n')
  assert.match(text, /^\[meow-memory-reflect\] 记忆反思任务/)
  assert.match(text, /【最近一轮摘录】/)
  assert.match(text, /BUILD-UNIQUE-TEXT/)
} finally {
  closeAllDbs()
  rmSync(workspace, { recursive: true, force: true })
}

console.log('PASS reflect message: normal / capped / empty turn / empty prompt / english / builder')
