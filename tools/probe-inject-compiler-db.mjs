/**
 * 手动冒烟：拿一份真实 memory.db 的临时副本，对拍 legacy / compiler 的注入体积。
 * 只读真实库（复制到临时目录后再打开），不写真实 session，不改真实库。
 *
 * 用法：$env:MEMORY_DB='D:\...\memory.db'; node tools/probe-inject-compiler-db.mjs
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'
import { writeHomePointer } from './_home-pointer.mjs'

const src = process.env.MEMORY_DB
if (!src || !existsSync(src)) {
  console.error('MEMORY_DB 不存在')
  process.exit(2)
}
const tmp = mkdtempSync(join(tmpdir(), 'macro-compiler-db-'))
const ws = join(tmp, 'ws')
const home = join(tmp, 'home')
const dbDir = join(ws, '.dsh-meow')
for (const d of [ws, home, dbDir]) mkdirSync(d, { recursive: true })
for (const suffix of ['', '-wal', '-shm']) {
  const from = src + suffix
  if (existsSync(from)) copyFileSync(from, join(dbDir, 'memory.db' + suffix))
}
process.env.DSH_HOME = join(tmp, 'dsh-home')
mkdirSync(join(process.env.DSH_HOME, 'storages'), { recursive: true })
writeHomePointer(home)

const Meow = await import(pathToFileURL(join(root, 'vendor/meow-memory/lib/index.js')).href)
const dir = '.dsh-meow'
const db = Meow.getDb(ws, dir)
const allProjects = db.listProjectNames()
const projects = allProjects.slice(0, 6)
const current = projects[0] ?? null
const sid = `smoke-compiler-${Date.now()}`

const initialLegacy = Meow.buildInjection(db, ws, `${sid}-l`, '', { injectMode: 'legacy', injectMaxChars: 0 }, dir)
const initialCompiler = Meow.buildInjection(db, ws, `${sid}-c`, '', { injectMode: 'compiler', injectMaxChars: 0 }, dir)

let replayLegacy = null
let replayCompiler = null
if (current !== null) {
  Meow.setCurrentProject(ws, `${sid}-l`, current, dir)
  Meow.setCurrentProject(ws, `${sid}-c`, current, dir)
  replayLegacy = Meow.buildReinjection(db, ws, `${sid}-l`, projects.slice(1), {
    injectMode: 'legacy', reinjectMode: 'lean', currentProject: current, injectMaxChars: 0,
  }, dir)
  replayCompiler = Meow.buildReinjection(db, ws, `${sid}-c`, projects.slice(1), {
    injectMode: 'compiler', currentProject: current, injectMaxChars: 0,
  }, dir)
}

const n = (v) => (v === null ? null : v.text.length)
const levels = {}
for (const level of ['soul', 'user', 'rules', 'project', 'fact', 'lesson', 'topic']) {
  const rows = db.list(level, { status: 'active' })
  levels[level] = { count: rows.length, chars: rows.reduce((a, r) => a + String(r.content ?? '').length, 0) }
}
const summary = {
  levels,
  projects: allProjects.length,
  sampledProjects: projects,
  initial: { legacy: n(initialLegacy), compiler: n(initialCompiler) },
  replay: { legacy: n(replayLegacy), compiler: n(replayCompiler) },
  compilerIds: {
    initial: initialCompiler?.injectedIds.length ?? 0,
    replay: replayCompiler?.injectedIds.length ?? 0,
  },
  compilerHead: initialCompiler?.text.split('\n').slice(0, 14).join('\n') ?? '',
}
console.log(JSON.stringify(summary, null, 2))
if (initialCompiler !== null && initialCompiler.text.length > 6000) process.exitCode = 1
if (replayCompiler !== null && replayCompiler.text.length > 4200) process.exitCode = 1
