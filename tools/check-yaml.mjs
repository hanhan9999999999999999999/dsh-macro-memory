/**
 * 本机 profile 装配体检 —— 只念给人看，**不进 check-all 的断言账本**（0.35.0 起写成明文）。
 *
 * 为什么不记账：这一支的条数随「本机有没有 profile」变化。记进基线之后，换一台机器
 * （或 CI）就会报「断言数回退」，正是 `countPass` 注释里医生脚本踩过的那个坑——
 * 账本只能反映代码，不能反映运行时状态。
 *
 * 代价是它必须自己会红：**有 profile 时**装配不全、id 重复、yaml 解析不了，一律 exit 1；
 * **没有 profile 时**（CI / 新装机器）打一行说明后 exit 0，不算失败。
 *
 * 0.35.0 修的两处：① 它以前只打印、从不 exit 1，装配坏了也没人知道；
 * ② 判据停在「三件套各自装配」的旧布局——0.3x 起 meow-memory 与 dsh-memory-nebula
 * 已融合进 dsh-macro-memory 的 vendor，profile 里只有一条 patch 与一个 bundle。
 * 现在验的是**融合装配真的完整**：vendor 下两套引擎都得在。
 */
import { readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'

const profileDir = 'D:/dsh-home/profiles/desktop'
const patchPath = profileDir + '/cordis.patch.yml'
const pkgPath = profileDir + '/package.json'

if (!existsSync(patchPath) || !existsSync(pkgPath)) {
  console.log(`本机没有 profile（${profileDir}），跳过装配体检（这一支不计入断言账本）`)
  process.exit(0)
}

const bad = []
const appRequire = createRequire('D:/DSH/DSH NEXT/resources/app/package.json')
const profileRequire = createRequire(profileDir + '/package.json')

// 解析器来源链：app 自带的 js-yaml → profile 里装的 → Python 的 PyYAML。
// 2026-12-12 DSH 升到 2.0.25-next 后 app/node_modules 里不再有 js-yaml，体检于是
// 在本机「装配本来是好的」时候报 exit 1（probe-count-account 的 C3b 会跟着红）。
// PyYAML 与本机 python 一起装（6.0.3），只要求它解析出条目结构，不求值任何表达式。
const PY_YAML = [
  'import sys, json, yaml',
  'class L(yaml.SafeLoader): pass',
  'def js(loader, node): return {"js": loader.construct_scalar(node)}',
  'L.add_constructor("tag:yaml.org,2002:js", js)',
  'd = yaml.load(open(sys.argv[1], encoding="utf-8").read(), Loader=L)',
  'print(json.dumps(d, ensure_ascii=False, default=str))',
].join('\n')
function parseWithPython() {
  const r = spawnSync(process.env.PYTHON || 'python', ['-c', PY_YAML, patchPath], { encoding: 'utf8' })
  if (r.error) throw new Error('python 起不来：' + r.error.message)
  if (r.status !== 0) throw new Error('PyYAML 解析失败：' + String(r.stderr || '').trim())
  return JSON.parse(r.stdout)
}

let doc
try {
  let yaml
  try { yaml = appRequire('js-yaml') } catch { yaml = null }
  if (!yaml) { try { yaml = profileRequire('js-yaml') } catch { yaml = null } }
  if (!yaml) {
    doc = parseWithPython()
  } else {
    // DSH 的 cordis.patch.yml 允许 `!!js <表达式>`（宿主在装配时求值，例如
    // `command: !!js process.execPath`），js-yaml 默认 schema 不认这个 tag，
    // 整份文件会在解析这一步就失败——体检要看的是「条目齐不齐」，不是「表达式怎么算」。
    // 这里把它收成一个 { js: "<表达式>" } 的标量，不求值，也不放宽其它未知 tag。
    const JsTag = new yaml.Type('tag:yaml.org,2002:js', {
      kind: 'scalar',
      construct: (data) => ({ js: String(data) }),
    })
    let schema
    try {
      schema = yaml.DEFAULT_SCHEMA.extend([JsTag])
    } catch {
      schema = undefined
    }
    doc = yaml.load(readFileSync(patchPath, 'utf8'), schema ? { schema } : undefined)
  }
} catch (e) {
  console.log('yaml 解析失败：' + (e?.message || e))
  process.exit(1)
}

console.log('parsed OK, top-level type =', Array.isArray(doc) ? 'array' : typeof doc)
if (!Array.isArray(doc)) {
  bad.push('cordis.patch.yml 顶层不是数组')
  doc = []
}
console.log('entries =', doc.length)
if (doc.length === 0) bad.push('cordis.patch.yml 没有任何条目')

const ids = doc.map((e) => e && e.id).filter(Boolean)
const dup = ids.filter((id, i) => ids.indexOf(id) !== i)
console.log('duplicate ids =', dup.length ? dup : 'none')
if (dup.length) bad.push(`patch id 重复：${[...new Set(dup)].join('、')}`)

// 融合布局：profile 只需要一条 macro-memory；meow-memory / dsh-memory-nebula 不再是独立 bundle。
for (const want of ['macro-memory']) {
  const hits = doc.filter((e) => e && e.id === want)
  console.log(`  ${want}: ${hits.length}`)
  if (hits.length === 0) bad.push(`patch 里缺 ${want}`)
  for (const h of hits) console.log('    ' + JSON.stringify(h))
}

// bundles（宿主重写 manifest 时可能带 UTF-8 BOM，见 doctor.mjs 的同款注释）
let bundles = []
try {
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8').replace(/^\uFEFF/, ''))
  bundles = pkg?.dsh?.profile?.bundles ?? []
} catch (e) {
  bad.push('profile package.json 读不了：' + (e?.message || e))
}
console.log('bundles =', bundles.length)
for (const want of ['dsh-macro-memory']) {
  const has = bundles.includes(want)
  console.log(`  has ${want}:`, has)
  if (!has) bad.push(`bundles 里缺 ${want}`)
}

// 融合装配的里子：两套引擎必须都在 macro-memory 的 vendor 下，缺一个就等于只有半个插件。
const fused = 'D:/dsh-home/vendor/dsh-macro-memory/vendor'
for (const [label, rel] of [['meow-memory', 'meow-memory/package.json'], ['dsh-memory-nebula', 'dsh-memory-nebula/package.json']]) {
  const has = existsSync(`${fused}/${rel}`)
  console.log(`  vendor 里 has ${label}:`, has)
  if (!has) bad.push(`vendor 里缺 ${label}（融合装配只剩一半）`)
}

// DSH 自带的基础包由 app 的 resources/app/node_modules 提供，不在 profile 里，
// 所以它们「不在 profile」是正常的；这里只报真正该由 profile 装的东西缺失。
// 2026-12-12 DSH 2.0.25-next 把商店与 Agents Anywhere 桥接也搬进了 app 的 node_modules，
// profile 只留 bundle 名——照旧当成「缺包」会把好装配判成红的（probe-count-account C3b）。
const APP_NODE_MODULES = 'D:/DSH/DSH NEXT/resources/app/node_modules'
const HOST_PROVIDED = new Set(['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'])
let missing = 0
for (const b of bundles) {
  const p = `${profileDir}/node_modules/${b}/package.json`
  if (existsSync(p)) continue
  if (HOST_PROVIDED.has(b)) {
    console.log('  host-provided (来自 app resources):', b)
    continue
  }
  if (existsSync(`${APP_NODE_MODULES}/${b}/package.json`)) {
    console.log('  host-provided (app/node_modules 里):', b)
    continue
  }
  missing += 1
  console.log('  MISSING package:', b)
}
console.log(missing === 0 ? '  bundle 依赖齐全' : `  bundle 缺 ${missing} 个包`)
if (missing > 0) bad.push(`bundle 依赖缺 ${missing} 个包`)

if (bad.length) {
  console.log('\n装配体检不通过：')
  for (const b of bad) console.log('  · ' + b)
  process.exit(1)
}
console.log('\n装配体检通过：macro-memory 在 patch，融合装配的两套引擎都在 vendor 里，依赖无缺')
