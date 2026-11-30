// 一键验收：把还原源码重新构建，逐字节对比原始产物，并做加载断言。
// 用法：node verify.mjs   （退出码 0 = 全部通过）
import * as esbuild from 'esbuild'
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const LIB = 'D:\\dsh-home\\profiles\\desktop\\node_modules\\meow-memory\\lib'
const OUT = 'out/verify'
mkdirSync(`${OUT}/prompts/zh`, { recursive: true })
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`) }
const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16)

// ── host ────────────────────────────────────────────────────────────────
await esbuild.build({
  entryPoints: ['src/index.ts'], bundle: true, platform: 'node', format: 'esm',
  target: 'node22', external: ['@deepseek-ai/*'], outfile: `${OUT}/index.js`,
  sourcemap: 'external', sourcesContent: true, legalComments: 'none', logLevel: 'warning',
})
const hostOrig = readFileSync(`${LIB}/index.js`, 'utf8')
const hostNewRaw = readFileSync(`${OUT}/index.js`, 'utf8')
// esbuild 0.25 + outfile 写盘时不追加 sourceMappingURL 注释，手工补回（原产物有）
const hostNew = hostNewRaw.includes('sourceMappingURL=') ? hostNewRaw : hostNewRaw + '//# sourceMappingURL=index.js.map\n'
check('host bundle 逐字节一致', hostOrig === hostNew, `${Buffer.byteLength(hostOrig)}B vs ${Buffer.byteLength(hostNew)}B  sha ${sha(hostOrig)}/${sha(hostNew)}`)

// ── client ──────────────────────────────────────────────────────────────
const HEAD = `window.__ModuleLoader__.load({\n  id: "meow-memory",\n  factory: (require) => {\n    var module = { exports: {} };\n    var exports = module.exports;\n"use strict";\n`
const FOOT = `    return module.exports;\n  }\n});\n`
await esbuild.build({
  entryPoints: ['src/client.ts'], bundle: true, platform: 'browser', format: 'cjs',
  target: 'es2020', external: ['react'], outfile: `${OUT}/client.body.js`,
  sourcemap: 'external', sourcesContent: true, legalComments: 'none', logLevel: 'warning',
})
const body = readFileSync(`${OUT}/client.body.js`, 'utf8').replace(/\n$/, '')
const clientNew = HEAD + body + '\n' + FOOT + '//# sourceMappingURL=client.js.map\n'
const clientOrig = readFileSync(`${LIB}/client.js`, 'utf8')
check('client bundle 逐字节一致', clientOrig === clientNew, `${Buffer.byteLength(clientOrig)}B vs ${Buffer.byteLength(clientNew)}B`)

// ── 运行时加载 ──────────────────────────────────────────────────────────
mkdirSync('node_modules/@deepseek-ai/dsh-llm', { recursive: true })
copyFileSync('stub/@deepseek-ai/dsh-llm/index.js', 'node_modules/@deepseek-ai/dsh-llm/index.js')
copyFileSync('stub/@deepseek-ai/dsh-llm/package.json', 'node_modules/@deepseek-ai/dsh-llm/package.json')
copyFileSync(`${LIB}/index.js`, `${OUT}/orig.js`)
copyFileSync(`${LIB}/prompts/zh/labels.md`, `${OUT}/prompts/zh/labels.md`)
const orig = await import(`./${OUT}/orig.js`)
const mine = await import(`./${OUT}/index.js`)
const cfgOf = (m) => JSON.stringify((m.Config ?? m.config)({}))
check('导出符号数一致', Object.keys(orig).length === Object.keys(mine).length, `${Object.keys(orig).length} vs ${Object.keys(mine).length}`)
check('导出键集合一致', JSON.stringify(Object.keys(orig).sort()) === JSON.stringify(Object.keys(mine).sort()))
check('name / inject 一致', orig.name === mine.name && JSON.stringify(orig.inject) === JSON.stringify(mine.inject), `${mine.name} ${JSON.stringify(mine.inject)}`)
check('Config 默认值一致', cfgOf(orig) === cfgOf(mine), `${cfgOf(mine).length}B`)

const failed = results.filter(r => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} passed`)
process.exit(failed.length ? 1 : 0)
