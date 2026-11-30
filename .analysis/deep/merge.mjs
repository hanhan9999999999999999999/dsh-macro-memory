import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const DIR = 'D:\\document\\DSH Memory Macro-Regulation System\\.analysis\\deep'
const OUT = 'D:\\document\\DSH Memory Macro-Regulation System\\meow-memory-彻底剖析.md'

// 章文件 → 合并后的规范标题（替换该文件的首个 H1）
const ORDER = [
  ['front.md', null],
  ['00-framework.md', '# 第 0 章 全景：它到底在解决什么，以及靠什么解决'],
  ['01-retrieval-injection.md', '# 第 1 章 检索算法与注入编排'],
  ['02-dream.md', '# 第 2 章 dream 与 reflect：状态机与调度'],
  ['03-data-tools.md', '# 第 3 章 存储模型与工具面：从 DDL 到 8 个工具'],
  ['04-prompts.md', '# 第 4 章 提示词层：11 个模板、占位符与加载器'],
  ['05-client.md', '# 第 5 章 客户端：在没有 DOM 契约的宿主上长出界面'],
  ['06-runtime.md', '# 第 6 章 装配与运行时行为'],
  ['07-fossils.md', '# 第 7 章 化石层：57 个 issue 编号里的变更史'],
  ['08-performance.md', '# 第 8 章 实测、容量与代价'],
  ['stats-report.md', '# 附录 A 真实库统计（DSH Live2D 工作区，只读副本）'],
]

const parts = []
const missing = []
const sizes = []
for (const [name, title] of ORDER) {
  const p = join(DIR, name)
  if (!existsSync(p)) { missing.push(name); continue }
  let t = readFileSync(p, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trimEnd()
  if (title) {
    // 只替换第一个 H1
    t = t.replace(/^#[^\n]*/, title)
  }
  sizes.push(`${name} ${t.split('\n').length}`)
  parts.push(t)
}

const head = `# meow-memory 彻底剖析

> 实现级剖析 · 11 章 · 由 \`.analysis/deep/\` 下各章合并生成，章节顺序 = 阅读顺序。
> 综述见 \`meow-memory-原理分析.md\`（先建立模型，再读这份看实现）。
${missing.length ? `> 合并时缺失的章：${missing.join(', ')}\n` : ''}`

const body = parts.join('\n\n---\n\n')
const out = head + '\n' + body + '\n'
writeFileSync(OUT, out, 'utf8')
console.log('wrote', OUT)
console.log('chapters', parts.length, 'missing', missing.join(',') || '-')
console.log('lines', out.split('\n').length, 'KB', Math.round(Buffer.byteLength(out, 'utf8') / 1024))
console.log(sizes.join('\n'))
