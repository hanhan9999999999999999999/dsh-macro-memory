// [local-patch 2026-12-13 P134] 判据：注入取数要能「按谁看」——操作者视角看得见所有 agent 的 private，
// 而某个 agent 真拿到的注入必须过 hidden。两个口径都要写在回执里，不许各说一套。
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { at } from './_root.mjs'

const { createMacroEngine } = await import(pathToFileURL(at('lib', 'core', 'engine.js')).href)

let pass = 0
let fail = 0
const ok = (name, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`PASS ${name}${detail === '' ? '' : ` · ${detail}`}`) }
  else { fail += 1; console.log(`FAIL ${name}${detail === '' ? '' : ` · ${detail}`}`) }
}

const ws = mkdtempSync(join(tmpdir(), 'probe-ambient-view-'))
const eng = await createMacroEngine({ dataDir: ws, homeDir: ws, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
eng.trust(ws)
const as = (name) => ({ cwd: ws, agentId: name })
await eng.call('memory_remember', { content: '公开待办：大家都能看见的收尾项。', level: 'project', subcategory: 'todo', project: 'open-proj', keywords: ['公开','待办','收尾','open','todo','p134','share','x','y','z'], importance: 2 }, as('A'))
await eng.call('memory_remember', { content: '隐私待办：只属于 A 的私事。', level: 'project', subcategory: 'todo', project: 'secret-proj', keywords: ['隐私','待办','私事','secret','todo','p134','hide','x','y','z'], scope: 'private', importance: 3 }, as('A'))

const viewA = await eng.ambient({ cwd: ws, agentId: 'A' })
const viewB = await eng.ambient({ cwd: ws, agentId: 'B' })
const viewOp = await eng.ambient({ cwd: ws })
const textOf = (r) => String(r?.text ?? '')

ok('V1 同一个 agent 看自己：两条未收尾都在常驻状态里，并带各自项目名', textOf(viewA).includes('secret-proj') && textOf(viewA).includes('open-proj'), textOf(viewA).slice(0, 110))
ok('V2 别的 agent 看：private 那条一个字都不进（连项目名与条数也不带）', !textOf(viewB).includes('隐私待办') && !textOf(viewB).includes('secret-proj'), textOf(viewB).slice(0, 80))
ok('V3 别的 agent 仍看得见公开待办及其项目名', textOf(viewB).includes('open-proj'), textOf(viewB).slice(0, 90))
ok('V4 回执写清按谁看：agent 口径 filtered=true', viewA.view?.agentId === 'A' && viewA.view?.filtered === true, JSON.stringify(viewA.view))
ok('V5 操作者视角不装成「已过滤」', viewOp.view?.agentId === '' && viewOp.view?.filtered === false, JSON.stringify(viewOp.view))
ok('V6 操作者视角照旧看得见全部（含 private）', textOf(viewOp).includes('secret-proj') && textOf(viewOp).includes('open-proj'), textOf(viewOp).slice(0, 110))

console.log(fail === 0 ? 'ALL PASS' : `FAILURES: ${fail}`)
try { rmSync(ws, { recursive: true, force: true }) } catch {}
process.exit(fail === 0 ? 0 : 1)
