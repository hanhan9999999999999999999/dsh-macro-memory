import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildReflectMessage, closeAllDbs, composeReflectText, resolveSlotText, setPromptLang } from '../vendor/meow-memory/lib/index.js'

setPromptLang('zh')
const zhPrompt = resolveSlotText('reflect', { projectList: '示例项目' })
assert.match(zhPrompt, /成功流程也是必交作业/)
assert.match(zhPrompt, /项目流水账|项目事实/)
assert.match(zhPrompt, /适用条件/)
assert.match(zhPrompt, /成功判据/)
assert.match(zhPrompt, /不能.*无需记忆/)

setPromptLang('en')
const enPrompt = resolveSlotText('reflect', { projectList: 'Example' })
assert.match(enPrompt, /successful workflow/i)
assert.match(enPrompt, /required deliverable/i)
assert.match(enPrompt, /acceptance criteria|success criteria/i)
setPromptLang('pt-br')
const ptPrompt = resolveSlotText('reflect', { projectList: 'Exemplo' })
assert.match(ptPrompt, /fluxo de sucesso|fluxo bem-sucedido/i)
assert.match(ptPrompt, /entrega obrigatória/i)
assert.match(ptPrompt, /critério de sucesso|critérios de sucesso/i)
setPromptLang('zh')
const normal = composeReflectText('请回顾聊天历史。', '用户: 修一下登录\n助手: 已定位到 token 刷新。', ['⚠️ 这一轮出了事故'])
assert.match(normal, /^\[meow-memory-reflect\] 请回顾聊天历史。/)
assert.match(normal, /【最近一轮摘录】/)
assert.match(normal, /token 刷新/)
assert.match(normal, /⚠️ 这一轮出了事故/)
assert.doesNotMatch(normal, /undefined/)

const long = composeReflectText('p', `HEAD-${'x'.repeat(13000)}-TAIL`)
assert.match(long, /-TAIL$/)
assert.doesNotMatch(long, /HEAD-/)
assert.ok(long.length < 14000, `excerpt should be capped near the 12k budget, got ${long.length}`)

// P162 把反思摘录预算提到 12k：5k 的对话要整段带进去（不再砍头），只有超过预算才从头截。
const medium = composeReflectText('p', `HEAD-${'x'.repeat(5000)}-TAIL`)
assert.match(medium, /HEAD-/)
assert.match(medium, /-TAIL/)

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
  assert.doesNotMatch(text, /【成功流程必记】本轮有/)
  const flow = buildReflectMessage(workspace, '用户: 已发布并复核', '.dsh-meow', null, null, { exitOk: 2, memoryNonMemoryOk: 4 })
  const flowText = flow.content.map((block) => block.text ?? '').join('\n')
  assert.match(flowText, /【成功流程必记】/)
  assert.match(flowText, /2 次成功命令、4 次成功/)
  assert.match(flowText, /写入或追加到 lesson/)
} finally {
  closeAllDbs()
  rmSync(workspace, { recursive: true, force: true })
}

console.log('PASS reflect message: normal / capped / empty turn / empty prompt / english / builder')
