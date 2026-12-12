/**
 * [0.18.0 · W4] 记忆的可搬运层：导出、导入、敏感信息浅扫描。
 *
 * 病（PLAN-COMMERCIAL §3.2 A / §3.3）：
 *  ① 记忆只活在 `.dsh-meow/memory.db` 里，换机器、换工作区、换插件版本都搬不走。
 *     用户能看见「5195 条记忆」，却拿不出一份能读、能带走、能再装回去的东西。
 *  ② 导出的意义在**导得回来**：只写不读的导出格式（比如只给人看的 Markdown）
 *     在「搬家」这件事上等于零。所以这里必须有 round-trip——同一个 id、同一段正文，
 *     出去再回来逐字相同。
 *  ③ 记忆里会混进密钥、token、卡号、身份证号。导出是这些内容**离开本机库**的那一步，
 *     必须在出口处说一句「第 X 行疑似含敏感信息」——只提示，不改、不拦。
 *
 * 边界（改这个文件之前先读）：
 *  - **不重写存储层**。读走 `Meow.getDb(ws, dir).list(level)`，写走同一个 store 的
 *    `insert(row)`（它本来就支持显式 id / created_at），不另开一条 INSERT 语句。
 *    两份 schema 映射一定会漂：0.2.35 的教训。
 *  - **不碰别的插件的库**。星图手工连线是 `$DSH_HOME/memory-nebula/nebula.db`，
 *    这里只读它来做 `links` 字段；导入时也只写 `links` 一张表，不重建图、不改缓存。
 *  - **导入默认只预览**。`--apply=<stamp>` 必须与 `importStamp()` 算出来的一字不差
 *    （§2.4 既有的危险动作范式：不接受裸 `--apply`）。
 *  - 导入是**全有或全无**的一条事务：任何一行校验失败就整批不写，先让人看清是哪一行。
 *  - 归档（status=archived）的条目默认也导出——「无损」包括把删掉的东西原样带走，
 *    否则退回来的时候会发现自己少了几条。
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import * as Meow from '../../vendor/meow-memory/lib/index.js'
import { importSecretNote } from './secret.js'

/** 层顺序：和 meow 自己的 LEVELS 保持一致，导出顺序稳定。 */
export const LEVELS = Array.isArray(Meow.LEVELS) ? Meow.LEVELS : ['soul', 'user', 'project', 'fact', 'lesson', 'topic', 'rules']

/** JSONL 每行的键顺序（前面九个是 PLAN §3.2 A 点名的，后面是保真补充）。 */
const JSONL_KEYS = [
  'id',
  'level',
  'project',
  'content',
  'keywords',
  'importance',
  'status',
  'created_at',
  'links',
  'title',
  'subcategory',
  'goal',
  'corrected',
  'source_session',
  'hit_count',
  'read_count',
  'updated_at',
  'last_accessed_at',
]

/** 敏感信息形态。判据只看「像不像」；卡号与身份证还要过校验位（见下方），否则误报一片。 */
const SECRET_PATTERNS = [
  { kind: 'openai-key', re: /\bsk-[A-Za-z0-9_-]{20,}\b/g },
  { kind: 'aws-key-id', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: 'github-token', re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g },
  { kind: 'private-key', re: /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/g },
]
const CARD_RE = /\b(?:\d[ -]?){15,18}\d\b/g
const CN_ID_RE = /\b\d{17}[\dXx]\b/g

/** 这台机器拿不拿得到 node:sqlite（星图连线那一层要用；拿不到就只是没有 links）。 */
let DatabaseSyncCtor = null
try {
  const mod = await import('node:sqlite')
  const ctor = mod?.DatabaseSync ?? mod?.default?.DatabaseSync ?? null
  if (typeof ctor === 'function') DatabaseSyncCtor = ctor
} catch {
  /* 没有就没有：导出照常，只是 links 一栏空着 */
}

const nowMs = () => Date.now()

/** 库文件路径；工作区为空时抛（调用方要给出人话）。 */
export function portableDbPath({ workspace = '', dir = '.dsh-meow' } = {}) {
  const ws = String(workspace ?? '').trim()
  if (ws === '') throw new Error('导出/导入需要一个工作区（--cwd 或 MACRO_MEMORY_WORKSPACE）')
  try {
    return Meow.memoryDbPath(ws, dir)
  } catch {
    return join(ws, dir, 'memory.db')
  }
}

/** 星图 sidecar 库路径。**只读**：不存在就当作没有手工连线。 */
export function nebulaDbPath({ home = '' } = {}) {
  const root = String(home ?? '').trim() !== '' ? String(home).trim() : Meow.dshHomeDir()
  return join(root, 'memory-nebula', 'nebula.db')
}

/**
 * 读一个工作区的全部条目。
 * @returns {{dbPath:string, exists:boolean, entries:object[], byLevel:Record<string,number>}}
 */
export function collectEntries({ workspace = '', dir = '.dsh-meow', levels = LEVELS, status = 'all', project = '' } = {}) {
  const dbPath = portableDbPath({ workspace, dir })
  const exists = existsSync(dbPath)
  const out = []
  const byLevel = {}
  if (!exists) return { dbPath, exists, entries: out, byLevel }
  const store = Meow.getDb(workspace, dir)
  const wanted = levels.filter((l) => LEVELS.includes(l))
  const proj = String(project ?? '').trim()
  for (const level of wanted) {
    let rows = []
    try {
      rows = store.list(level, status === 'all' ? {} : { status })
    } catch {
      rows = []
    }
    for (const row of rows) {
      if (proj !== '' && String(row.project ?? '') !== proj) continue
      out.push(normalizeEntry(row, level))
      byLevel[level] = (byLevel[level] ?? 0) + 1
    }
  }
  out.sort((a, b) => (a.created_at - b.created_at) || String(a.id).localeCompare(String(b.id)))
  return { dbPath, exists, entries: out, byLevel }
}

/** 把 store 的行收敛成导出用的形状（键顺序固定，round-trip 才好对拍）。 */
export function normalizeEntry(row, level) {
  return {
    id: String(row.id ?? ''),
    level: String(level ?? row.level ?? ''),
    project: row.project == null ? null : String(row.project),
    content: String(row.content ?? ''),
    keywords: Array.isArray(row.keywords) ? row.keywords.map((k) => String(k)) : [],
    importance: Number(row.importance ?? 1),
    status: String(row.status ?? 'active'),
    created_at: Number(row.created_at ?? 0),
    links: [],
    title: row.title == null ? null : String(row.title),
    subcategory: row.subcategory == null ? null : String(row.subcategory),
    goal: row.goal == null ? null : String(row.goal),
    corrected: Number(row.corrected ?? 0),
    source_session: row.source_session == null ? null : String(row.source_session),
    hit_count: Number(row.hit_count ?? 0),
    read_count: Number(row.read_count ?? 0),
    updated_at: Number(row.updated_at ?? 0),
    last_accessed_at: row.last_accessed_at == null ? null : Number(row.last_accessed_at),
  }
}

/**
 * 读星图的手工连线（只读，不建库）。
 * @returns {{path:string, exists:boolean, rows:{a:string,b:string,note:string,createdAt:number,updatedAt:number}[], error:string}}
 */
export function readLinkRows({ home = '' } = {}) {
  const path = nebulaDbPath({ home })
  const out = { path, exists: existsSync(path), rows: [], error: '' }
  if (!out.exists) return out
  if (DatabaseSyncCtor === null) {
    out.error = '这台机器的 Node 没有内置 node:sqlite，读不了星图连线'
    return out
  }
  let db = null
  try {
    db = new DatabaseSyncCtor(path, { readOnly: true })
    const rows = db.prepare('SELECT a, b, note, created_at, updated_at FROM links ORDER BY updated_at DESC').all()
    out.rows = rows.map((r) => ({
      a: String(r.a),
      b: String(r.b),
      note: String(r.note ?? ''),
      createdAt: Number(r.created_at ?? 0),
      updatedAt: Number(r.updated_at ?? 0),
    }))
  } catch (err) {
    out.error = String(err?.message ?? err)
  } finally {
    try {
      db?.close()
    } catch {
      /* 关不掉不影响读到的内容 */
    }
  }
  return out
}

/**
 * 星图节点 id 的形状是 `meow:<工作区短键>:<层>:<记忆 id>`（见 nebula 的 adapters/meow.js）。
 * 导出时只认后面两段：记忆 id 换台机器也一样，工作区短键则一定变。
 */
export function parseNodeId(nodeId) {
  const s = String(nodeId ?? '')
  const m = /^meow:[^:]*:(soul|user|project|fact|lesson|topic|rules):([0-9a-z][0-9a-z-]{5,})$/i.exec(s)
  if (m) return { adapter: 'meow', level: m[1].toLowerCase(), id: m[2] }
  const raw = s.split(':').pop()
  if (raw && /^[0-9a-z][0-9a-z-]{5,}$/i.test(raw)) return { adapter: '', level: '', id: raw }
  return null
}

/** 工作区短键：与 nebula 的 `workspaceKey()` 同一套算法（title 去空格截 24）。 */
export function workspaceKeyOf(workspace, { home = '' } = {}) {
  const ws = String(workspace ?? '').trim()
  let title = ''
  try {
    const root = String(home ?? '').trim() !== '' ? String(home).trim() : Meow.dshHomeDir()
    const file = join(root, 'storages', 'workspace.json')
    if (existsSync(file)) {
      const data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
      const table = data?.tables?.workspaces
      if (table && typeof table === 'object') {
        const want = ws.replace(/[\\/]+$/, '').toLowerCase()
        for (const rec of Object.values(table)) {
          const p = typeof rec?.path === 'string' ? rec.path.replace(/[\\/]+$/, '') : ''
          if (p !== '' && p.toLowerCase() === want && typeof rec?.title === 'string' && rec.title.trim() !== '') {
            title = rec.title
            break
          }
        }
      }
    }
  } catch {
    /* 注册表读不到就用目录名兜底 */
  }
  if (title === '') {
    const base = ws.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? ''
    title = base === '' ? ws : base
  }
  return title.replace(/\s+/g, '').slice(0, 24)
}

/**
 * 把连线挂到条目上：只留两端都在导出集合里的（另一端不在，带出去也接不回来）。
 * 星图节点 id 带 `meow:<工作区>:<层>:` 前缀，这里剥掉再按「层 + 记忆 id」对。
 */
export function attachLinks(entries, linkRows) {
  const byId = new Map(entries.map((e) => [e.id, e]))
  const byLevelId = new Map(entries.map((e) => [`${e.level}\u0000${e.id}`, e]))
  const pick = (nodeId) => {
    const p = parseNodeId(nodeId)
    if (!p) return null
    if (p.level !== '' && byLevelId.has(`${p.level}\u0000${p.id}`)) return byLevelId.get(`${p.level}\u0000${p.id}`)
    return byId.get(p.id) ?? null
  }
  let n = 0
  for (const row of linkRows) {
    const a = pick(row.a)
    const b = pick(row.b)
    if (a && b && a !== b) {
      a.links.push(b.id)
      b.links.push(a.id)
      n += 1
    }
  }
  for (const e of entries) e.links = Array.from(new Set(e.links)).sort()
  return { ids: byId.size, links: n }
}

/** 一条条目 → 一行 JSON（键顺序固定）。 */
export function entryToLine(entry) {
  const obj = {}
  for (const k of JSONL_KEYS) obj[k] = entry[k] ?? (k === 'keywords' || k === 'links' ? [] : null)
  return JSON.stringify(obj)
}

/**
 * 导出 JSONL。
 * @returns {{text:string, lines:number}}
 */
export function toJsonl(entries) {
  const lines = entries.map((e) => entryToLine(e))
  return { text: lines.length === 0 ? '' : `${lines.join('\n')}\n`, lines: lines.length }
}

const pad2 = (n) => String(n).padStart(2, '0')
/** 人读的时间（本地时区，和人对表用）。 */
export function humanTime(ms) {
  const n = Number(ms)
  if (!Number.isFinite(n) || n <= 0) return '—'
  const d = new Date(n)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/**
 * 导出 Markdown（纯文本查看器就能读：不依赖插件、不依赖表格对齐）。
 * 按 project 分节；没有 project 的归到「未归类」。
 */
export function toMarkdown(entries, { workspace = '', generatedAt = nowMs() } = {}) {
  const byProject = new Map()
  for (const e of entries) {
    const key = String(e.project ?? '').trim() === '' ? '未归类' : String(e.project).trim()
    if (!byProject.has(key)) byProject.set(key, [])
    byProject.get(key).push(e)
  }
  const names = Array.from(byProject.keys()).sort((a, b) => (a === '未归类' ? 1 : b === '未归类' ? -1 : a.localeCompare(b)))
  const layerCount = {}
  for (const e of entries) layerCount[e.level] = (layerCount[e.level] ?? 0) + 1
  const lines = [
    `# 宏记忆导出 · ${workspace === '' ? '（未知工作区）' : workspace}`,
    '',
    `生成时间：${humanTime(generatedAt)} · 共 ${entries.length} 条 · ${Object.entries(layerCount).map(([k, v]) => `${k} ${v}`).join(' / ') || '空'}`,
    '（这份是给人读的；要导回库里请用 --format=jsonl 的那份）',
    '',
  ]
  if (entries.length === 0) {
    lines.push('库里一条都没有。')
    return lines.join('\n')
  }
  for (const name of names) {
    const list = byProject.get(name)
    lines.push(`## 项目：${name}（${list.length} 条）`, '')
    for (const e of list) {
      lines.push(...renderEntryMarkdown(e))
    }
  }
  return lines.join('\n')
}

function renderEntryMarkdown(e) {
  const title = String(e.title ?? '').trim() === '' ? firstLine(e.content, 48) : String(e.title).trim()
  const meta = [
    `id：${e.id}`,
    `重要度 ${e.importance} · 状态 ${e.status} · ${humanTime(e.created_at)}`,
  ]
  if (e.keywords.length > 0) meta.push(`关键词：${e.keywords.join(' / ')}`)
  if (e.links.length > 0) meta.push(`连线：${e.links.join(' / ')}`)
  if (e.goal) meta.push(`目标：${e.goal}`)
  const body = String(e.content ?? '').trim()
  const lines = [`### [${e.level}] ${title}`, ...meta.map((m) => `- ${m}`), '', body, '', '---', '']
  return lines
}

function firstLine(text, max) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim()
  return s.length > max ? `${s.slice(0, max)}…` : s
}

/**
 * 卡号还得看发卡行前缀（IIN）。
 * 只用 Luhn 会有一成随机数字蒙过去：真实库里第一条假阳就是 `202611…36`
 * 这种时间戳串——Luhn 过了，可谁家卡号也不是 2026 开头的。
 * 认这几种：Visa 4 / MasterCard 51-55 与 2221-2720 / Amex 34-37 / JCB 35 /
 * Discover 6011 与 65 / 银联 62。
 */
export function cardIinOk(digits) {
  const s = String(digits ?? '').replace(/\D/g, '')
  if (s.length < 16 || s.length > 19) return false
  if (s[0] === '4') return true
  if (/^5[1-5]/.test(s)) return true
  if (/^2[2-7]/.test(s)) return true
  if (/^3[47]/.test(s)) return true
  if (/^35/.test(s)) return true
  if (/^6011/.test(s)) return true
  if (/^65/.test(s)) return true
  if (/^62/.test(s)) return true
  return false
}

/** Luhn 校验：卡号形态里绝大多数随机数字都过不了这一关。 */
export function luhnOk(digits) {
  const s = String(digits ?? '').replace(/\D/g, '')
  if (s.length < 16 || s.length > 19) return false
  let sum = 0
  let alt = false
  for (let i = s.length - 1; i >= 0; i -= 1) {
    let n = Number(s[i])
    if (alt) {
      n *= 2
      if (n > 9) n -= 9
    }
    sum += n
    alt = !alt
  }
  return sum % 10 === 0
}

/** 18 位身份证校验位（GB 11643）：随机 18 位数字约 11 分之一才能过。 */
export function cnIdOk(text) {
  const s = String(text ?? '').trim()
  if (!/^\d{17}[\dXx]$/.test(s)) return false
  const y = Number(s.slice(6, 10))
  const m = Number(s.slice(10, 12))
  const d = Number(s.slice(12, 14))
  if (y < 1900 || y > 2099 || m < 1 || m > 12 || d < 1 || d > 31) return false
  const w = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2]
  const map = '10X98765432'
  let sum = 0
  for (let i = 0; i < 17; i += 1) sum += Number(s[i]) * w[i]
  return map[sum % 11] === s[17].toUpperCase()
}

/** 掩码：只留前 6 个字符，够人对上「是哪一条」，又不把密钥本身再抄一遍。 */
function mask(sample) {
  const s = String(sample)
  if (s.length <= 8) return `${s.slice(0, 2)}…`
  return `${s.slice(0, 6)}…${s.slice(-2)}`
}

/**
 * 浅扫描一段文本里的敏感信息。
 * @returns {{line:number, kind:string, sample:string}[]}
 */
export function scanSensitive(text) {
  const hits = []
  const lines = String(text ?? '').split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    for (const { kind, re } of SECRET_PATTERNS) {
      re.lastIndex = 0
      let m
      while ((m = re.exec(line)) !== null) {
        hits.push({ line: i + 1, kind, sample: mask(m[0]) })
        if (m[0] === '') break
      }
    }
    CARD_RE.lastIndex = 0
    let cm
    while ((cm = CARD_RE.exec(line)) !== null) {
      if (luhnOk(cm[0]) && cardIinOk(cm[0])) hits.push({ line: i + 1, kind: 'bank-card', sample: mask(cm[0]) })
      if (cm[0] === '') break
    }
    CN_ID_RE.lastIndex = 0
    let im
    while ((im = CN_ID_RE.exec(line)) !== null) {
      if (cnIdOk(im[0])) hits.push({ line: i + 1, kind: 'cn-id', sample: mask(im[0]) })
      if (im[0] === '') break
    }
  }
  return hits
}

/** 敏感信息说成人话（导出回执末尾那一段）。 */
export function sensitiveReport(hits, totalLines) {
  if (hits.length === 0) return `敏感信息：${totalLines} 行里没扫到（只提示，不改内容）`
  const kinds = {}
  for (const h of hits) kinds[h.kind] = (kinds[h.kind] ?? 0) + 1
  const lines = [`敏感信息：${hits.length} 处（只提示，不改内容）——${Object.entries(kinds).map(([k, v]) => `${k} ${v}`).join(' / ')}`]
  for (const h of hits.slice(0, 12)) lines.push(`  第 ${h.line} 行疑似含敏感信息：${h.kind}（${h.sample}）`)
  if (hits.length > 12) lines.push(`  另有 ${hits.length - 12} 处没逐条列出`)
  return lines.join('\n')
}

/**
 * 导入的确认印：同一份文件 + 同一个库 → 同一个印。
 * 换文件或换库都会变，抄旧印没用。
 */
export function importStamp({ text = '', dbPath = '' } = {}) {
  return createHash('sha256').update(String(text)).update('\u0000').update(String(dbPath)).digest('hex').slice(0, 8)
}

/**
 * 解析 JSONL。空行跳过；`_meta` 行跳过；其余逐行校验。
 * @returns {{entries:object[], invalid:{line:number, why:string}[], meta:object|null}}
 */
export function parseJsonl(text) {
  const entries = []
  const invalid = []
  let meta = null
  const lines = String(text ?? '').split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i].trim()
    if (raw === '') continue
    let obj
    try {
      obj = JSON.parse(raw)
    } catch (err) {
      invalid.push({ line: i + 1, why: `不是合法 JSON：${String(err?.message ?? err).slice(0, 80)}` })
      continue
    }
    if (obj && obj._meta !== undefined) {
      meta = obj._meta
      continue
    }
    if (!obj || typeof obj !== 'object') {
      invalid.push({ line: i + 1, why: '不是一个对象' })
      continue
    }
    const level = String(obj.level ?? '').trim()
    if (!LEVELS.includes(level)) {
      invalid.push({ line: i + 1, why: `level 不认识：${level === '' ? '（空）' : level}` })
      continue
    }
    if (typeof obj.content !== 'string' || obj.content.trim() === '') {
      invalid.push({ line: i + 1, why: 'content 是空的' })
      continue
    }
    const id = typeof obj.id === 'string' ? obj.id.trim() : ''
    if (id !== '' && !/^[0-9a-z][0-9a-z-]{5,}$/i.test(id)) {
      invalid.push({ line: i + 1, why: `id 形状不对：${id.slice(0, 24)}` })
      continue
    }
    entries.push({
      id: id === '' ? null : id,
      level,
      project: obj.project == null ? null : String(obj.project),
      content: obj.content,
      keywords: Array.isArray(obj.keywords) ? obj.keywords.map((k) => String(k)) : [],
      importance: Number.isFinite(Number(obj.importance)) ? Number(obj.importance) : 1,
      status: ['active', 'stale', 'archived'].includes(String(obj.status)) ? String(obj.status) : 'active',
      created_at: Number.isFinite(Number(obj.created_at)) && Number(obj.created_at) > 0 ? Number(obj.created_at) : nowMs(),
      links: Array.isArray(obj.links) ? obj.links.map((x) => String(x)).filter((x) => x !== '') : [],
      title: obj.title == null ? null : String(obj.title),
      subcategory: obj.subcategory == null ? null : String(obj.subcategory),
      goal: obj.goal == null ? null : String(obj.goal),
      corrected: obj.corrected === true || Number(obj.corrected) === 1 ? 1 : 0,
      source_session: obj.source_session == null ? null : String(obj.source_session),
      hit_count: Number.isFinite(Number(obj.hit_count)) ? Number(obj.hit_count) : 0,
      read_count: Number.isFinite(Number(obj.read_count)) ? Number(obj.read_count) : 0,
      updated_at: Number.isFinite(Number(obj.updated_at)) && Number(obj.updated_at) > 0 ? Number(obj.updated_at) : Number(obj.created_at) || nowMs(),
      last_accessed_at: obj.last_accessed_at == null ? null : Number(obj.last_accessed_at),
      _line: i + 1,
    })
  }
  return { entries, invalid, meta }
}

/** 把一条解析结果变成 store.insert 认的行。 */
function insertRowOf(e) {
  return {
    ...(e.id === null ? {} : { id: e.id }),
    level: e.level,
    title: e.title,
    content: e.content,
    importance: e.importance,
    keywords: e.keywords,
    status: e.status,
    corrected: e.corrected,
    project: e.project ?? (e.level === 'project' ? '' : null),
    subcategory: e.subcategory,
    goal: e.goal,
    source_session: e.source_session,
    hit_count: e.hit_count,
    created_at: e.created_at,
    updated_at: e.updated_at,
    last_accessed_at: e.last_accessed_at,
  }
}

/**
 * 导入。默认 dry-run（一个字节不写）。
 *
 * @param {object} opts
 * @param {string} opts.workspace 工作区
 * @param {string} [opts.dir]
 * @param {string} opts.text JSONL 原文
 * @param {boolean} [opts.overwrite] 同 id 已存在时替换（默认跳过）
 * @param {boolean} [opts.dryRun]
 * @param {string} [opts.apply] 必须等于 importStamp() 算出来的印
 * @returns {{status:string, stamp:string, dbPath:string, entries:number, invalid:object[], inserted:number, skipped:number, replaced:number, links:number, secretNote:string, why?:string}}
 */
export function importJsonl({ workspace = '', dir = '.dsh-meow', text = '', overwrite = false, dryRun = true, apply = '' } = {}) {
  const dbPath = portableDbPath({ workspace, dir })
  const stamp = importStamp({ text, dbPath })
  const parsed = parseJsonl(text)
  const report = {
    status: 'dry-run',
    stamp,
    dbPath,
    entries: parsed.entries.length,
    invalid: parsed.invalid,
    inserted: 0,
    skipped: 0,
    replaced: 0,
    links: 0,
    secretNote: '',
  }
  if (parsed.invalid.length > 0) {
    report.status = 'invalid'
    report.why = `有 ${parsed.invalid.length} 行没通过校验，整批不写（先改文件）`
    return report
  }
  if (dryRun) {
    // 预览也要知道会跳过几条：拿现库的 id 集合对一遍，不写。
    const known = new Set()
    if (existsSync(dbPath)) {
      const store = Meow.getDb(workspace, dir)
      for (const level of LEVELS) {
        for (const row of store.list(level)) known.add(String(row.id))
      }
    }
    for (const e of parsed.entries) if (e.id !== null && known.has(e.id)) report.skipped += 1
    report.wouldInsert = parsed.entries.length - report.skipped
    return report
  }
  if (String(apply) !== stamp) {
    report.status = 'need-apply'
    report.why = `真写要加 --apply=${stamp}（这个印只对这份文件 + 这个库有效）`
    return report
  }
  if (parsed.entries.length === 0) {
    report.status = 'empty'
    report.why = '文件里没有可导入的条目'
    return report
  }
  const store = Meow.getDb(workspace, dir)
  const known = new Set()
  for (const level of LEVELS) for (const row of store.list(level)) known.add(String(row.id))
  // [0.38.0 · L0] 真写进去的这批（id + 正文），写完要给「入库检测」再扫一遍：
  // 导入是唯一一条「外部文件整批进库」的路，走不到 remember / update 那两个提醒点。
  const written = []
  let tx = false
  try {
    store.db.exec('BEGIN IMMEDIATE')
    tx = true
    for (const e of parsed.entries) {
      const exists = e.id !== null && known.has(e.id)
      if (exists && !overwrite) {
        report.skipped += 1
        continue
      }
      if (exists && overwrite) {
        // [0.62.11 · P1-4] 存在性按七层合并判定，删除却只按导入文件自称的层删：
        // 旧条目在别的层时删不到，随后又用同一个 id 插进新层 → 同 id 跨层并存，
        // 召回继续拿到旧正文，memory_read / memory_update 拿到的 id 也不再唯一。
        let removed = 0
        for (const level of LEVELS) {
          const r = store.db.prepare(`DELETE FROM ${level} WHERE id = ?`).run(e.id)
          removed += Number(r?.changes ?? 0)
        }
        if (removed > 0) report.replaced += 1
      }
      const row = store.insert(insertRowOf(e))
      // meow 的 insert() 语句里没有 read_count 这一列（只有 hit_count），
      // 但「无损」得算上它：同一事务里补一条 UPDATE，别让它悄悄归零。
      if (e.read_count > 0) {
        store.db.prepare(`UPDATE ${e.level} SET read_count = ? WHERE id = ?`).run(e.read_count, row.id)
      }
      known.add(String(row.id))
      report.inserted += 1
      written.push({ id: String(row.id), content: e.content })
      if (e.id === null) e.id = String(row.id)
    }
    store.db.exec('COMMIT')
    tx = false
  } catch (err) {
    if (tx) {
      try {
        store.db.exec('ROLLBACK')
      } catch {
        /* 回滚失败就让它带着原错误往上走 */
      }
    }
    report.status = 'error'
    report.why = String(err?.message ?? err)
    return report
  }
  // 连线：另开一份 sidecar 写，只写 links 表；图会在下一轮巡检自己收进来。
  report.secretNote = importSecretNote({ workspace, dir, items: written })
  report.links = restoreLinks(parsed.entries, { workspace })
  report.status = 'imported'
  return report
}

/**
 * 把条目里的 links 还原成星图手工边。
 * 只写 `$DSH_HOME/memory-nebula/nebula.db` 的 links 表（nebula 自己的 `addLink` 也就是这一句），
 * 不重建图、不碰缓存；下一轮巡检（约 12s）会把边收进图里。
 *
 * 写进去的是**完整节点 id**（`meow:<目标工作区短键>:<层>:<id>`），不是裸记忆 id：
 * 建图时 `graph.js:808` 用 `index.get(m.a)` 精确查节点，裸 id 查不到，边会被静默丢掉。
 */
export function restoreLinks(entries, { workspace = '', home = '' } = {}) {
  const path = nebulaDbPath({ home })
  if (!existsSync(path) || DatabaseSyncCtor === null) return 0
  const key = workspaceKeyOf(workspace, { home })
  const nodeIdOf = (e) => `meow:${key}:${e.level}:${e.id}`
  const byId = new Map(entries.filter((e) => e.id !== null).map((e) => [String(e.id), e]))
  const pairs = []
  for (const e of entries) {
    if (e.id === null) continue
    for (const other of e.links) {
      const peer = byId.get(other)
      if (!peer) continue
      const x = nodeIdOf(e)
      const y = nodeIdOf(peer)
      if (x === y) continue
      pairs.push(x < y ? [x, y] : [y, x])
    }
  }
  if (pairs.length === 0) return 0
  let db = null
  let n = 0
  try {
    db = new DatabaseSyncCtor(path)
    const now = nowMs()
    const stmt = db.prepare(
      `INSERT INTO links (id, a, b, note, created_at, updated_at) VALUES (?, ?, ?, '', ?, ?)
       ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at`,
    )
    const seen = new Set()
    for (const [a, b] of pairs) {
      const id = `${a}\u0000${b}`
      if (seen.has(id)) continue
      seen.add(id)
      stmt.run(id, a, b, now, now)
      n += 1
    }
  } catch {
    return n
  } finally {
    try {
      db?.close()
    } catch {
      /* 关不掉不影响已经写进去的边 */
    }
  }
  return n
}

/** 导出一步到位：读库 → 挂连线 → 生成文本 → 扫敏感信息。 */
export function exportMemories({ workspace = '', dir = '.dsh-meow', format = 'jsonl', status = 'all', levels = LEVELS, project = '', withLinks = true, generatedAt = nowMs() } = {}) {
  const collected = collectEntries({ workspace, dir, levels, status, project })
  let linkInfo = { ids: 0, links: 0 }
  let linkError = ''
  if (withLinks && collected.exists) {
    const lr = readLinkRows()
    linkError = lr.error
    if (lr.rows.length > 0) linkInfo = attachLinks(collected.entries, lr.rows)
  }
  const text = format === 'md' ? toMarkdown(collected.entries, { workspace, generatedAt }) : toJsonl(collected.entries).text
  const hits = scanSensitive(text)
  return {
    workspace,
    dbPath: collected.dbPath,
    exists: collected.exists,
    format,
    entries: collected.entries.length,
    byLevel: collected.byLevel,
    links: linkInfo.links,
    linkError,
    bytes: Buffer.byteLength(text, 'utf8'),
    text,
    sensitive: hits,
    generatedAt,
  }
}

/** 写文件（导出用；目录不存在就建）。 */
export function writeExportFile(file, text) {
  const target = String(file ?? '').trim()
  if (target === '') throw new Error('--to 要给一个文件路径')
  // 目录不存在这一类错误最常见：先建一次再写，别让人手动 mkdir。
  const dir = dirname(target)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  writeFileSync(target, text, 'utf8')
  return { file: target, bytes: statSync(target).size }
}

/** 读文件（导入用）；读不到就把原因说清楚。 */
export function readImportFile(file) {
  const target = String(file ?? '').trim()
  if (target === '') throw new Error('--from 要给一个 JSONL 文件路径')
  if (!existsSync(target)) throw new Error(`文件不存在：${target}`)
  return readFileSync(target, 'utf8')
}
