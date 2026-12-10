#!/usr/bin/env node
/**
 * 项目骨架生成器（只读扫描，不执行插件代码）。
 *
 *   node tools/skeleton.mjs            # 生成 docs/SKELETON.md
 *   node tools/skeleton.mjs --check    # 只比对，漂移则 exit 1
 *   node tools/skeleton.mjs --stdout   # 打到标准输出
 *
 * 设计约束：
 * 1. 文档里的每个文件名、行号、导出名、工具名、路由、表名都来自源码扫描，
 *    没有一条是手写的——手写的事实会腐烂，扫描的事实不会。
 * 2. 输出不含时间戳、不含 git HEAD 与工作区状态：同一版本在两棵树（源树/阅读树）里
 *    生成结果必须逐字相同，否则 sync-trees 一复制，另一棵树的 --check 就红。
 *    漂移只由「源码结构变了」触发，不由「换了个 checkout」触发。
 *    这意味着「文档与代码同一提交」是可判定的，而不是靠自觉。
 * 3. 不给 vendor 第三方文件做语义解释，只登记路径与体量，避免把上游实现
 *    当成自己的契约。
 */
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const OUT = join(ROOT, 'docs', 'SKELETON.md')
const rel = (p) => relative(ROOT, p).split(sep).join('/')
const kb = (n) => (n / 1024).toFixed(1)

function walk(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, ent.name)
    if (ent.isDirectory()) {
      if (ent.name === 'node_modules' || ent.name === '.git') continue
      walk(p, out)
    } else if (ent.name.endsWith('.js') || ent.name.endsWith('.mjs') || ent.name.endsWith('.cjs')) {
      out.push(p)
    }
  }
  return out
}

const lines = (p) => readFileSync(p, 'utf8').split(/\r?\n/)
// [0.59.3] 体积按「行尾归一后的字节数」算，不按 statSync。
// 上面第 2 条约束说的是「同一版本在两棵树里结果逐字相同」，但 `.gitattributes` 是
// `eol=lf`，而 Windows 工作树里检出的是 CRLF（`core.autocrlf=true` 的老克隆 / 编辑器
// 存回），statSync 会把每个 CRLF 多算一个字节：同一个提交在 Linux runner 上生成的
// 数字比 Windows 工作树小 0.5 KB 上下，`--check` 于是只在 Windows 上绿——这正是它
// 一直没进 CI 的原因。归一后两棵树算的是同一串字节。
const size = (p) => {
  const buf = readFileSync(p)
  let crlf = 0
  for (let i = 1; i < buf.length; i++) if (buf[i] === 0x0a && buf[i - 1] === 0x0d) crlf++
  return buf.length - crlf
}

function exportsOf(p) {
  const src = readFileSync(p, 'utf8')
  const out = []
  const re = /^export\s+(?:async\s+)?(?:function|const|let|class)\s+([A-Za-z0-9_$]+)/gm
  for (const m of src.matchAll(re)) {
    const line = src.slice(0, m.index).split('\n').length
    out.push(`${m[1]}:${line}`)
  }
  return out
}

function toolNames(p) {
  const src = readFileSync(p, 'utf8')
  const out = []
  for (const m of src.matchAll(/name:\s*'(memory_[a-z0-9_]+)'/g)) {
    out.push({ name: m[1], line: src.slice(0, m.index).split('\n').length })
  }
  return out
}

function tableSection() {
  const files = [
    ['vendor/meow-memory/lib/index.js', 'meow 七层记忆库与工具实现'],
    ['vendor/dsh-memory-nebula/lib/host/store.js', 'nebula 只读索引 sidecar'],
  ]
  const rows = []
  for (const [p, role] of files) {
    const abs = join(ROOT, p)
    if (!existsSync(abs)) continue
    const ls = lines(abs)
    const names = []
    ls.forEach((line, i) => {
      const m = line.match(/CREATE TABLE IF NOT EXISTS\s+(?:\$\{([A-Z_]+)\}|([A-Za-z_][\w]*))/)
      if (!m) return
      names.push(`${m[1] ? '<' + m[1] + '>' : m[2]}:${i + 1}`)
    })
    rows.push(`| \`${p}\` | ${role} | ${names.join(' · ') || '—'} |`)
  }
  return rows.join('\n')
}

function routeSection() {
  const rows = []
  const nebula = join(ROOT, 'vendor/dsh-memory-nebula/lib/host/http.js')
  if (existsSync(nebula)) {
    const src = readFileSync(nebula, 'utf8')
    for (const m of src.matchAll(/method\s*===\s*'(GET|POST)'\s*&&\s*route\s*===\s*'([^']+)'/g)) {
      rows.push(`| nebula | ${m[1]} | \`${m[2]}\` | \`vendor/dsh-memory-nebula/lib/host/http.js:${src.slice(0, m.index).split('\n').length}\` |`)
    }
  }
  const meow = join(ROOT, 'vendor/meow-memory/lib/index.js')
  if (existsSync(meow)) {
    const src = readFileSync(meow, 'utf8')
    for (const m of src.matchAll(/path:\s*'(\/meow-memory\/[^']+)'/g)) {
      rows.push(`| meow | GET/POST | \`${m[1]}\` | \`vendor/meow-memory/lib/index.js:${src.slice(0, m.index).split('\n').length}\` |`)
    }
  }
  const macro = join(ROOT, 'lib/macro/panel.js')
  if (existsSync(macro)) {
    const src = readFileSync(macro, 'utf8')
    for (const m of src.matchAll(/route(?:Path)?:\s*'([^']+)'/g)) {
      rows.push(`| macro | GET/POST | \`${m[1]}\` | \`lib/macro/panel.js:${src.slice(0, m.index).split('\n').length}\` |`)
    }
  }
  return rows.join('\n')
}

function main() {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

  const libFiles = walk(join(ROOT, 'lib'))
  const vendorFiles = walk(join(ROOT, 'vendor'))
  const docDir = join(ROOT, 'docs')
  const docs = existsSync(docDir)
    ? readdirSync(docDir, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith('.md') && e.name !== 'SKELETON.md')
        .map((e) => ({ name: e.name, size: size(join(docDir, e.name)) }))
        .sort((a, b) => a.name.localeCompare(b.name))
    : []
  const probes = existsSync(join(ROOT, 'tools'))
    ? readdirSync(join(ROOT, 'tools')).filter((n) => /^probe-.*\.mjs$/.test(n))
    : []

  const dirs = new Map()
  for (const p of [...libFiles, ...vendorFiles]) {
    const parts = rel(p).split('/')
    const key = parts.slice(0, parts.length > 2 ? 2 : 1).join('/')
    const cur = dirs.get(key) ?? { n: 0, b: 0 }
    cur.n += 1
    cur.b += size(p)
    dirs.set(key, cur)
  }

  const modules = []
  for (const p of libFiles) {
    const r = rel(p)
    if (r.split('/').length > 3) continue
    const ex = exportsOf(p)
    modules.push(`| \`${r}\` | ${kb(size(p))} | ${ex.length ? ex.map((x) => '`' + x + '`').join(' ') : '—'} |`)
  }

  const tools = []
  const defsDir = join(ROOT, 'lib/macro/defs')
  if (existsSync(defsDir)) {
    for (const n of readdirSync(defsDir).sort()) {
      if (!n.endsWith('.js')) continue
      for (const t of toolNames(join(defsDir, n))) {
        tools.push(`| \`${t.name}\` | \`lib/macro/defs/${n}:${t.line}\` |`)
      }
    }
  }

  const header = [
    '# SKELETON · 项目骨架索引',
    '',
    '> 本文件由 `node tools/skeleton.mjs` 从源码扫描生成，**不要手改**。',
    '> 校验：`node tools/skeleton.mjs --check`（代码与文档不同步时 exit 1）。',
    '',
    `- 包名 / 版本：\`${pkg.name}\` @ \`${pkg.version}\``,
    `- 入口：\`${pkg.main}\``,
    `- 规模：lib ${libFiles.length} 个 JS 文件 · vendor ${vendorFiles.length} 个 · docs ${docs.length} 份 · 探针 ${probes.length} 支`,
    '',
    '## 1. 发布面',
    '',
    '| 键 | 值 |',
    '| --- | --- |',
    `| exports | ${Object.keys(pkg.exports ?? {}).map((k) => '`' + k + '`').join(' ')} |`,
    `| bin | ${Object.entries(pkg.bin ?? {}).map(([k, v]) => '`' + k + '` → `' + v + '`').join(' ')} |`,
    `| scripts | ${Object.entries(pkg.scripts ?? {}).map(([k, v]) => '`' + k + '`').join(' ')} |`,
    `| files | ${(pkg.files ?? []).map((f) => '`' + f + '`').join(' ')} |`,
    '',
    '## 2. 目录分层',
    '',
    '| 目录 | 文件数 | 体量 |',
    '| --- | --- | --- |',
    ...[...dirs.entries()].sort().map(([k, v]) => `| \`${k}\` | ${v.n} | ${kb(v.b)} KB |`),
    '',
    '## 3. 模块清单（lib/**，导出名:行号）',
    '',
    '| 文件 | KB | 导出 |',
    '| --- | --- | --- |',
    ...modules,
    '',
    '## 4. 工具面（memory_* 注册点）',
    '',
    '| 工具 | 位置 |',
    '| --- | --- |',
    ...tools,
    '',
    '## 5. HTTP 路由面',
    '',
    '| 提供方 | 方法 | 路由 | 注册点 |',
    '| --- | --- | --- | --- |',
    routeSection(),
    '',
    '## 6. 数据模型（CREATE TABLE 事实）',
    '',
    '| 文件 | 角色 | 表（名称:行号） |',
    '| --- | --- | --- |',
    tableSection(),
    '',
    '## 7. 前端与产物',
    '',
    '| 文件 | KB | 说明 |',
    '| --- | --- | --- |',
    `| \`lib/client.js\` | ${existsSync(join(ROOT, 'lib/client.js')) ? kb(size(join(ROOT, 'lib/client.js'))) : '—'} | 由 \`build.mjs\` 拼接生成，禁止手改 |`,
    `| \`vendor/dsh-memory-nebula/lib/web/app.js\` | ${existsSync(join(ROOT, 'vendor/dsh-memory-nebula/lib/web/app.js')) ? kb(size(join(ROOT, 'vendor/dsh-memory-nebula/lib/web/app.js'))) : '—'} | 星图单页应用（同源 iframe） |`,
    `| \`vendor/dsh-memory-nebula/lib/web/api.js\` | ${existsSync(join(ROOT, 'vendor/dsh-memory-nebula/lib/web/api.js')) ? kb(size(join(ROOT, 'vendor/dsh-memory-nebula/lib/web/api.js'))) : '—'} | 前端 API 封装（写操作受 snapshotNo 拦截） |`,
    '',
    '## 8. 验证面',
    '',
    `- 探针：\`tools/probe-*.mjs\` 共 ${probes.length} 支；全量入口 \`node tools/check-all.mjs\`，判据源 \`tools/criteria.mjs\`。`,
    '- 构建：`node build.mjs` 生成 `lib/client.js`；`node tools/build-dual.mjs`、`node tools/build-sea.mjs` 负责发行包。',
    '- 同步：`node tools/sync-trees.mjs`（工作树 ↔ 实装目录，`--apply` 才写）。',
    '',
    '## 9. 文档面',
    '',
    '| 文档 | KB |',
    '| --- | --- |',
    ...docs.map((d) => `| \`docs/${d.name}\` | ${kb(d.size)} |`),
    '',
  ].join('\n')

  if (process.argv.includes('--stdout')) {
    process.stdout.write(header)
    return
  }
  if (process.argv.includes('--check')) {
    if (!existsSync(OUT)) {
      console.error('SKELETON.md 不存在，先运行 node tools/skeleton.mjs')
      process.exit(1)
    }
    const old = readFileSync(OUT, 'utf8')
    if (old !== header) {
      console.error('SKELETON.md 与源码不同步：请重新生成并审查 diff')
      process.exit(1)
    }
    console.log('SKELETON.md 同步')
    return
  }
  writeFileSync(OUT, header, 'utf8')
  console.log(`已生成 ${rel(OUT)}（${header.split('\n').length} 行）`)
}

main()
