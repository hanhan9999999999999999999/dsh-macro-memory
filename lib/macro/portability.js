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
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import * as Meow from '../../vendor/meow-memory/lib/index.js'
import { cut as cutNebula } from '../../vendor/dsh-memory-nebula/lib/host/text.js'
import { importSecretNote } from './secret.js'
import { readExpiries, saveExpiry } from './expiry.js'
import { SCOPES, createOwnerStore, defaultScopeOf } from '../core/owner.js'
import { clipText } from './clip.js'
import { splitProjectNames } from './projects.js'
import { hiddenHit } from './shared.js'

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
  // [local-patch 2026-12-13 P128] 到期日（memory_expiry）也是这条记忆的一部分：以前导出只带
  // 主表那几列，换台机器/换工作区导入之后，「2020 年就过期了」的条目变成永不过期，
  // 而回执照样说「无损」。带上它，导入侧再写回旁表。
  'expires_at',
  // [local-patch 2026-12-16 P412] 归属旁表 mem_owner 里的五个字段也是这条记忆的一部分：
  // 以前 JSONL 只带七层主表，换库/换机器后私密条目变成「没有归属记录」的默认可读条目。
  'owner',
  'scope',
  'visibility',
  'last_editor',
  'private_since',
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
 * [local-patch 2026-12-13 P132] 把 `--level` 这种逗号串拆成「认识的 / 不认识的」两拨。
 *
 * 旧行为是 `collectEntries` 里 `levels.filter((l) => LEVELS.includes(l))` 直接把不认识的丢掉：
 * `--level=factt` 于是安静地导出一份 0 条的文件，回执还写「条目：0 条 / 空」——看起来像库是空的，
 * 实际是层名打错了。拆分交给调用方：认识的照常用，不认识的点名报错。
 */
export function splitLevelsArg(raw) {
  const all = String(raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '')
  return { levels: all.filter((l) => LEVELS.includes(l)), unknown: all.filter((l) => !LEVELS.includes(l)) }
}

// [local-patch 2026-12-17 P487] 归属账表在却读不出来时不能当作「没有隐藏/没有归属」：
// 那会把别人的 private 当公开导出，或生成缺 owner/scope 元数据的备份。这里把表缺失和读失败分开。
function ownerTableExists(store, name, what = '归属账状态') {
  try {
    return Boolean(store.db.prepare('SELECT 1 AS ok FROM sqlite_master WHERE name = ?').get(name))
  } catch (err) {
    throw new Error(`${what}读不出来，导出暂停：${String(err?.message ?? err)}`)
  }
}

function ownerReadError(table, err) {
  return new Error(`归属账 ${table} 读不出来，导出暂停：${String(err?.message ?? err)}`)
}

function readOwnerRows(store, ids) {
  const out = new Map()
  const list = [...new Set((Array.isArray(ids) ? ids : []).map((x) => String(x ?? '').trim()).filter(Boolean))]
  if (list.length === 0 || !store?.db || typeof store.db.prepare !== 'function') return out
  const read = (sql, part, kind, fallbackSql = null, table = '') => {
    if (!ownerTableExists(store, table)) return
    let rows = []
    try {
      rows = store.db.prepare(sql).all(...part)
    } catch (err) {
      if (fallbackSql !== null) {
        try {
          rows = store.db.prepare(fallbackSql).all(...part)
        } catch (err2) {
          throw ownerReadError(table, err2)
        }
      } else {
        throw ownerReadError(table, err)
      }
    }
    for (const row of Array.isArray(rows) ? rows : []) {
      const id = String(row.id)
      if (out.has(id)) continue
      const scopeRaw = row.scope == null ? '' : String(row.scope).trim().toLowerCase()
      const scope = SCOPES.includes(scopeRaw) ? scopeRaw : null
      const visRaw = row.visibility == null ? '' : String(row.visibility).trim().toLowerCase()
      const sinceRaw = Number(row.private_since)
      const fallback = Number(row.created_at ?? 0) || Number(row.updated_at ?? 0) || 0
      const owner = row.owner == null || String(row.owner).trim() === '' ? null : String(row.owner).trim()
      out.set(id, {
        owner,
        scope,
        visibility: SCOPES.includes(visRaw) ? visRaw : (kind === 'lost' && scope === 'private' ? 'private' : null),
        last_editor: row.last_editor == null || String(row.last_editor).trim() === '' ? (kind === 'lost' ? owner : null) : String(row.last_editor).trim(),
        private_since: scope === 'private' ? (Number.isFinite(sinceRaw) && sinceRaw > 0 ? sinceRaw : (fallback > 0 ? fallback : null)) : null,
      })
    }
  }
  for (let at = 0; at < list.length; at += 400) {
    const part = list.slice(at, at + 400)
    const marks = part.map(() => '?').join(', ')
    read(`SELECT id, owner, scope, visibility, last_editor, private_since, created_at, updated_at FROM mem_owner WHERE id IN (${marks})`, part, 'owner', null, 'mem_owner')
    // [local-patch 2026-12-17 P470] P468 的隔离账也是归属来源，导出不能丢 private 标记。
    // [local-patch 2026-12-17 P475] 隔离账的 private_since 也要导出；老库无此列时退回 NULL（读侧按创建时间兜底）。
    read(
      `SELECT id, owner, scope, NULL AS visibility, NULL AS last_editor, private_since, created_at, updated_at FROM mem_owner_lost WHERE id IN (${marks})`,
      part,
      'lost',
      `SELECT id, owner, scope, NULL AS visibility, NULL AS last_editor, NULL AS private_since, created_at, updated_at FROM mem_owner_lost WHERE id IN (${marks})`,
      'mem_owner_lost',
    )
  }
  return out
}

// [local-patch 2026-12-16 P414] 与 owner.js 的 hiddenFor(selfId) 同一口径，但只读：
// mem_owner 不存在时当作没有隐藏条目，不在导出这种只读动作里顺手建表。
function readHiddenIds(store, selfId) {
  const out = new Set()
  const self = typeof selfId === 'string' && selfId.trim() !== '' ? selfId.trim() : ''
  if (self === '' || !store?.db || typeof store.db.prepare !== 'function') return out
  // [local-patch 2026-12-17 P470] 与 owner.hiddenFor 同口径：mem_owner 与 P468 隔离账都要读。
  // [local-patch 2026-12-17 P476] 主表已有该 id 时以主表 scope 为准，隔离表只兜底主表缺席的条目。
  const hasMain = ownerTableExists(store, 'mem_owner')
  const hasLost = ownerTableExists(store, 'mem_owner_lost')
  if (hasMain) {
    try {
      const rows = store.db
        .prepare("SELECT id FROM mem_owner WHERE scope = 'private' AND owner IS NOT NULL AND owner <> ?")
        .all(self)
      for (const row of Array.isArray(rows) ? rows : []) out.add(String(row.id))
    } catch (err) {
      throw ownerReadError('mem_owner', err)
    }
  }
  if (hasLost) {
    try {
      const lostSql = hasMain
        ? `SELECT l.id FROM mem_owner_lost l
           WHERE l.scope = 'private' AND l.owner IS NOT NULL AND l.owner <> ?
             AND NOT EXISTS (SELECT 1 FROM mem_owner m WHERE m.id = l.id)`
        : "SELECT id FROM mem_owner_lost WHERE scope = 'private' AND owner IS NOT NULL AND owner <> ?"
      const rows = store.db.prepare(lostSql).all(self)
      for (const row of Array.isArray(rows) ? rows : []) out.add(String(row.id))
    } catch (err) {
      throw ownerReadError('mem_owner_lost', err)
    }
  }
  return out
}

/**
 * 读一个工作区的全部条目。
 * @returns {{dbPath:string, exists:boolean, entries:object[], byLevel:Record<string,number>, unknownLevels:string[], hiddenCount:number}}
 */
export function collectEntries({ workspace = '', dir = '.dsh-meow', levels = LEVELS, status = 'all', project = '', hidden = null } = {}) {
  const dbPath = portableDbPath({ workspace, dir })
  const exists = existsSync(dbPath)
  const out = []
  const byLevel = {}
  let hiddenCount = 0
  const unknownLevels = levels.filter((l) => !LEVELS.includes(l)).map((l) => String(l))
  if (!exists) return { dbPath, exists, entries: out, byLevel, unknownLevels, hiddenCount }
  const store = Meow.getDb(workspace, dir)
  const wanted = levels.filter((l) => LEVELS.includes(l))
  const proj = String(project ?? '').trim()
  // [local-patch 2026-12-15 P300] 一条记忆可以挂多个项目（「甲,乙」）。导出过滤以前拿整串等值比较，
  // 给 --project 甲 时会把多项目条目漏掉，导出的备份悄悄少一半。
  const wantedProjects = new Set(splitProjectNames(proj))
  for (const level of wanted) {
    // [local-patch 2026-12-17 P488] 层表存在但读不出来时不能把整层当空：导出备份会静默少一整层。
    // 老库真的没有这层表时仍跳过，保持兼容。
    if (!ownerTableExists(store, level, `${level} 层`)) continue
    let rows = []
    try {
      rows = store.list(level, status === 'all' ? {} : { status })
    } catch (err) {
      throw new Error(`${level} 层读不出来，导出暂停：${String(err?.message ?? err)}`)
    }
    for (const row of rows) {
      if (proj !== '' && !splitProjectNames(row.project).some((one) => wantedProjects.has(one))) continue
      if (hiddenHit(hidden, row.id)) {
        hiddenCount += 1
        continue
      }
      out.push(normalizeEntry(row, level))
      byLevel[level] = (byLevel[level] ?? 0) + 1
    }
  }
  out.sort((a, b) => (a.created_at - b.created_at) || String(a.id).localeCompare(String(b.id)))
  const ownerRows = readOwnerRows(store, out.map((e) => e.id))
  for (const one of out) {
    const own = ownerRows.get(String(one.id))
    if (own) Object.assign(one, own)
  }
  return { dbPath, exists, entries: out, byLevel, unknownLevels, hiddenCount }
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
    owner: null,
    scope: null,
    visibility: null,
    last_editor: null,
    private_since: null,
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
  // [local-patch 2026-12-20 P690] 与星图共用同一个截断实现，恢复的节点 id 才能对得上。
  return cutNebula(title.replace(/\s+/g, ''), 24)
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
  // [local-patch 2026-12-13 P121] 另一端不在导出范围里的边会被丢掉：丢了几条也要说，
  // 否则「导出 12 条连线」听起来像整张图都在。
  let dropped = 0
  for (const row of linkRows) {
    const a = pick(row.a)
    const b = pick(row.b)
    if (a && b && a !== b) {
      a.links.push(b.id)
      b.links.push(a.id)
      n += 1
    } else {
      dropped += 1
    }
  }
  for (const e of entries) e.links = Array.from(new Set(e.links)).sort()
  return { ids: byId.size, links: n, dropped }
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
  return clipText(s, max)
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
  const mc = Number(s.slice(0, 4))
  if (mc >= 2221 && mc <= 2720) return true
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
  if (d > new Date(Date.UTC(y, m, 0)).getUTCDate()) return false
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
    const metaErr = (() => {
      if (obj.owner != null && typeof obj.owner !== 'string') return 'owner 要给字符串'
      if (obj.scope != null && typeof obj.scope !== 'string') return 'scope 要给字符串'
      if (obj.scope != null && obj.scope.trim() !== '' && !SCOPES.includes(obj.scope.trim().toLowerCase())) return `scope 不认识：${String(obj.scope).slice(0, 20)}`
      if (obj.visibility != null && typeof obj.visibility !== 'string') return 'visibility 要给字符串'
      if (obj.visibility != null && obj.visibility.trim() !== '' && !SCOPES.includes(obj.visibility.trim().toLowerCase())) return `visibility 不认识：${String(obj.visibility).slice(0, 20)}`
      if (obj.last_editor != null && typeof obj.last_editor !== 'string') return 'last_editor 要给字符串'
      if (obj.private_since != null && obj.private_since !== '' && (!Number.isFinite(Number(obj.private_since)) || Number(obj.private_since) <= 0)) return 'private_since 不是正时间戳'
      // [local-patch 2026-12-20 P659] 坏到期值若兜底成 null 会复活本该过期的条目；布尔/对象也不能被 Number() 偷换成时间戳。
      const expiryEmpty = obj.expires_at == null || (typeof obj.expires_at === 'string' && obj.expires_at.trim() === '')
      if (!expiryEmpty) {
        const expiryNum = Number(obj.expires_at)
        const expiryNumeric = typeof obj.expires_at === 'number' || typeof obj.expires_at === 'string'
        if (!expiryNumeric || !Number.isFinite(expiryNum) || expiryNum <= 0) return `expires_at 是到期时间，只认 null（不过期）、空值或正数毫秒时间戳，收到 ${String(obj.expires_at).slice(0, 30)}；整行未导入`
      }
      const sc = typeof obj.scope === 'string' ? obj.scope.trim().toLowerCase() : ''
      const vis = typeof obj.visibility === 'string' ? obj.visibility.trim().toLowerCase() : ''
      const hasOwner = typeof obj.owner === 'string' && obj.owner.trim() !== ''
      // [local-patch 2026-12-20 P658] 两列读侧只认 scope；带着 private 声明却按 workspace 落盘会把私密记忆公开。
      if (sc !== '' && vis !== '' && sc !== vis) {
        return `scope 与 visibility 冲突：${sc} ≠ ${vis}。两者必须一致，或把由另一方决定的那个留空；整行未导入`
      }
      if ((sc === 'private' || (sc === '' && vis === 'private')) && !hasOwner) {
        return 'scope 是 private 时必须给 owner（不能为空），否则导入后对所有人可见'
      }
      return ''
    })()
    if (metaErr !== '') {
      invalid.push({ line: i + 1, why: metaErr })
      continue
    }
    const owner = typeof obj.owner === 'string' && obj.owner.trim() !== '' ? obj.owner.trim() : null
    const scope = typeof obj.scope === 'string' && obj.scope.trim() !== '' ? obj.scope.trim().toLowerCase() : null
    const visibility = typeof obj.visibility === 'string' && obj.visibility.trim() !== '' ? obj.visibility.trim().toLowerCase() : null
    const lastEditor = typeof obj.last_editor === 'string' && obj.last_editor.trim() !== '' ? obj.last_editor.trim() : null
    const privateSince = obj.private_since != null && obj.private_since !== '' ? Number(obj.private_since) : null
    // [local-patch 2026-12-13 P120] 导入是外部文件整批进库的唯一一条路：字段认不出就兜底，
    // 但兜底必须记账——否则 status:"done" 会静默变成 active、importance 99 原样进库影响排序。
    const coerced = []
    const statusRaw = obj.status == null ? '' : String(obj.status)
    const statusTrimmed = statusRaw.trim()
    let status = 'active'
    if (['active', 'stale', 'archived'].includes(statusTrimmed)) status = statusTrimmed
    else if (statusRaw !== '') {
      coerced.push({ field: 'status', given: statusRaw, used: 'active', why: '不是 active / stale / archived 之一' })
    }
    if (statusTrimmed !== statusRaw && statusRaw !== '' && ['active', 'stale', 'archived'].includes(statusTrimmed)) {
      coerced.push({ field: 'status', given: statusRaw, used: statusTrimmed, why: '首尾有空白，去掉后才认得' })
    }
    let importance = 1
    if (Number.isFinite(Number(obj.importance))) {
      const givenNum = Number(obj.importance)
      importance = Math.round(givenNum)
      if (!Number.isInteger(givenNum)) coerced.push({ field: 'importance', given: givenNum, used: importance, why: '不是整数' })
      if (importance < 1 || importance > 5) {
        const before = importance
        importance = Math.min(5, Math.max(1, importance))
        coerced.push({ field: 'importance', given: before, used: importance, why: '超出 1–5' })
      }
    } else if (obj.importance !== undefined) {
      coerced.push({ field: 'importance', given: obj.importance, used: 1, why: '不是一个数' })
    }
    let keywords = []
    if (Array.isArray(obj.keywords)) keywords = obj.keywords.map((k) => String(k))
    else if (obj.keywords !== undefined && obj.keywords !== null && obj.keywords !== '') {
      coerced.push({ field: 'keywords', given: obj.keywords, used: [], why: '不是一个数组' })
    }
    const createdRaw = Number(obj.created_at)
    const createdOk = Number.isFinite(createdRaw) && createdRaw > 0
    if (!createdOk && obj.created_at !== undefined) {
      coerced.push({ field: 'created_at', given: obj.created_at, used: '（导入时刻）', why: '不是一个正数时间戳' })
    }
    entries.push({
      id: id === '' ? null : id,
      level,
      project: obj.project == null ? null : String(obj.project),
      content: obj.content,
      keywords,
      importance,
      status,
      created_at: createdOk ? createdRaw : nowMs(),
      _coerced: coerced,
      links: Array.isArray(obj.links) ? obj.links.map((x) => String(x)).filter((x) => x !== '') : [],
      title: obj.title == null ? null : String(obj.title),
      subcategory: obj.subcategory == null ? null : String(obj.subcategory),
      goal: obj.goal == null ? null : String(obj.goal),
      corrected: obj.corrected === true || Number(obj.corrected) === 1 ? 1 : 0,
      source_session: obj.source_session == null ? null : String(obj.source_session),
      hit_count: Number.isFinite(Number(obj.hit_count)) ? Number(obj.hit_count) : 0,
      read_count: Number.isFinite(Number(obj.read_count)) ? Number(obj.read_count) : 0,
      updated_at: Number.isFinite(Number(obj.updated_at)) && Number(obj.updated_at) > 0 ? Number(obj.updated_at) : (createdOk ? createdRaw : nowMs()),
      last_accessed_at: obj.last_accessed_at == null ? null : Number(obj.last_accessed_at),
      // [local-patch 2026-12-13 P128] 到期日：导出带上了就得认回来。旧文件没这个键 → null（照旧不过期）。
      expires_at: Number.isFinite(Number(obj.expires_at)) && Number(obj.expires_at) > 0 ? Number(obj.expires_at) : null,
      owner,
      scope,
      visibility,
      last_editor: lastEditor,
      private_since: privateSince,
      _line: i + 1,
    })
  }
  const coerced = entries.flatMap((e) => (e._coerced ?? []).map((c) => ({ line: e._line, ...c })))
  return { entries, invalid, meta, coerced }
}

/**
 * [local-patch 2026-12-13 P27] 覆盖导入是「同一个 id 换了另一条记忆」：七层那行删了，
 * 但 memory_slots / memory_expiry / memory_revisions / memory_revision_expiry / memory_validity / memory_anchors /
 * memory_evidence / memory_evidence_log 还按 id 挂着旧正文的槽位、截止日、历史、版本到期快照、原文锚点与证据等级。不清掉，读槽位会念旧主体，到期提醒
 * 会按旧截止日说这条「已过期」，旧锚点会被当成新正文的原文，孤儿快照也会留在库里。
 * 表可能还没建（老库/没跑过对应功能），DELETE 失败就当没有。
 */
function dropSidecarRows(store, id) {
  let dropped = 0
  for (const table of ['memory_slots', 'memory_expiry', 'memory_revisions', 'memory_revision_expiry', 'memory_validity', 'memory_anchors', 'memory_evidence', 'memory_evidence_log']) {
    try {
      const r = store.db.prepare(`DELETE FROM ${table} WHERE memory_id = ?`).run(id)
      dropped += Number(r?.changes ?? 0)
    } catch {
      /* 表不在：这份库里没有这类旁表 */
    }
  }
  for (const table of ['mem_owner', 'mem_owner_lost']) {
    try {
      const r = store.db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id)
      dropped += Number(r?.changes ?? 0)
    } catch {
      /* 归属旁表不在：没有旧归属可清 */
    }
  }
  try {
    const r = store.db.prepare('DELETE FROM memory_tree WHERE child_id = ? OR parent_id = ?').run(id, id)
    dropped += Number(r?.changes ?? 0)
  } catch {
    /* 蓝图树旁表不在：没有旧树边可清 */
  }
  return dropped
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

// 导入/预览只需要 id 判重；不要为这一列把七层的正文全读出来。
function idsAtLevel(store, level) {
  if (typeof store?.p === 'function') {
    try {
      const rows = store.p(`SELECT id FROM ${level}`).all()
      if (Array.isArray(rows)) return rows.map((row) => String(row.id))
    } catch {
      // 表还没建或测试替身没有 p()：回退到旧路，保持原行为。
    }
  }
  const rows = store.list(level) ?? []
  return Array.isArray(rows) ? rows.map((row) => String(row.id)) : []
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
    wouldReplace: 0,
    links: 0,
    linkRemoved: 0,
    // [local-patch 2026-12-13 P128] 到期日：expiry=原文里带到期日的条数，expiryWritten=真写回旁表的条数。
    expiry: parsed.entries.filter((e) => Number(e.expires_at ?? 0) > 0).length,
    expiryWritten: 0,
    secretNote: '',
    // [local-patch 2026-12-13 P120] 兜底改写了哪些字段：逐行列出来，别让「3 条全部导入」
    // 掩盖「其中一条的 status 从 done 变成了 active」。
    coerced: parsed.coerced,
    duplicates: [],
    linkFromLibrary: 0,
    linkMissing: [],
    linkSelfSkipped: 0,
    linkDuplicates: 0,
    linkError: '',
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
        for (const rid of idsAtLevel(store, level)) known.add(rid)
      }
    }
    const seenDry = new Set()
    for (const e of parsed.entries) {
      if (e.id !== null && seenDry.has(e.id)) {
        report.skipped += 1
        report.duplicates.push({ line: e._line, id: e.id })
        continue
      }
      if (e.id !== null) seenDry.add(e.id)
      if (e.id !== null && known.has(e.id)) {
        if (overwrite) report.wouldReplace += 1
        else report.skipped += 1
      }
    }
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
  const levelsById = new Map()
  const allLevelsById = new Map()
  for (const level of LEVELS) {
    for (const rid of idsAtLevel(store, level)) {
      known.add(rid)
      levelsById.set(rid, level)
      if (!allLevelsById.has(rid)) allLevelsById.set(rid, new Set())
      allLevelsById.get(rid).add(level)
    }
  }
  const replaceNodes = new Map()
  // [0.38.0 · L0] 真写进去的这批（id + 正文），写完要给「入库检测」再扫一遍：
  // 导入是唯一一条「外部文件整批进库」的路，走不到 remember / update 那两个提醒点。
  const written = []
  // [local-patch 2026-12-16 P441] 星图连线只认这次真写进库的条目；被跳过/丢弃的行不能改图。
  const writtenEntries = []
  let ownerStore = null
  let tx = false
  try {
    store.db.exec('BEGIN IMMEDIATE')
    tx = true
    const seenInFile = new Set()
    for (const e of parsed.entries) {
      // 同一个文件里同 id 出现两次：只认第一条，第二条不许因为 --overwrite 就把刚写进去的那条替换掉。
      if (e.id !== null && seenInFile.has(e.id)) {
        report.skipped += 1
        report.duplicates.push({ line: e._line, id: e.id })
        continue
      }
      if (e.id !== null) seenInFile.add(e.id)
      const exists = e.id !== null && known.has(e.id)
      if (exists && !overwrite) {
        report.skipped += 1
        continue
      }
      if (exists && overwrite) {
        const oldLevels = allLevelsById.get(String(e.id)) ?? new Set()
        if (!replaceNodes.has(String(e.id))) replaceNodes.set(String(e.id), new Set())
        for (const oldLevel of oldLevels) replaceNodes.get(String(e.id)).add(oldLevel)
        replaceNodes.get(String(e.id)).add(e.level)
        // [0.62.11 · P1-4] 存在性按七层合并判定，删除却只按导入文件自称的层删：
        // 旧条目在别的层时删不到，随后又用同一个 id 插进新层 → 同 id 跨层并存，
        // 召回继续拿到旧正文，memory_read / memory_update 拿到的 id 也不再唯一。
        let removed = 0
        for (const level of LEVELS) {
          const r = store.db.prepare(`DELETE FROM ${level} WHERE id = ?`).run(e.id)
          removed += Number(r?.changes ?? 0)
        }
        if (removed > 0) report.replaced += 1
        dropSidecarRows(store, e.id)
      }
      const row = store.insert(insertRowOf(e))
      // meow 的 insert() 语句里没有 read_count 这一列（只有 hit_count），
      // 但「无损」得算上它：同一事务里补一条 UPDATE，别让它悄悄归零。
      if (e.read_count > 0) {
        store.db.prepare(`UPDATE ${e.level} SET read_count = ? WHERE id = ?`).run(e.read_count, row.id)
      }
      if (e.owner !== null || e.scope !== null || e.visibility !== null || e.last_editor !== null) {
        const owners = ownerStore || (ownerStore = createOwnerStore(store))
        const recorded = owners.record(row.id, {
          owner: e.owner ?? undefined,
          scope: e.scope ?? undefined,
          visibility: e.visibility ?? undefined,
          level: e.level,
          editor: e.last_editor ?? undefined,
        })
        if (!recorded) throw new Error(`第 ${e._line} 行归属写不进库：${owners.error ?? '未知错误'}`)
        const saved = store.db.prepare('SELECT owner, scope, visibility FROM mem_owner WHERE id = ?').get(row.id)
        const finalOwner = e.owner
        const finalScope = e.scope ?? saved?.scope ?? defaultScopeOf(e.level)
        const finalVisibility = finalScope
        store.db
          .prepare('UPDATE mem_owner SET owner = ?, scope = ?, visibility = ?, last_editor = ?, private_since = ? WHERE id = ?')
          .run(finalOwner, finalScope, finalVisibility, e.last_editor, finalScope === 'private' ? (e.private_since ?? Date.now()) : null, row.id)
      }
      known.add(String(row.id))
      report.inserted += 1
      if (e.id === null) e.id = String(row.id)
      written.push({ id: String(row.id), content: e.content, expires_at: e.expires_at ?? null })
      writtenEntries.push(e)
    }
    store.db.exec('COMMIT')
    tx = false
    // [local-patch 2026-12-13 P128] 到期日写回旁表放在提交之后：saveExpiry 自己开连接，挤在事务里会打架。
    // 写不进去不算导入失败（正文已经进去了），但要计数让人看见。
    for (const one of written) {
      const at = Number(one.expires_at ?? 0)
      if (!(at > 0)) continue
      try {
        if (saveExpiry({ workspace, dir, id: one.id, at, hint: '', source: 'import' })) report.expiryWritten += 1
      } catch {
        /* 旁表写不进去：报告里 expiryWritten 会少于 expiry */
      }
    }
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
    // [local-patch 2026-12-20 P731] 回滚后的写入计数不能沿用事务中的累计值。
    report.inserted = 0
    report.replaced = 0
    return report
  }
  // 连线：另开一份 sidecar 写，只写 links 表；图会在下一轮巡检自己收进来。
  report.secretNote = importSecretNote({ workspace, dir, items: written })
  const linkInfo = restoreLinks(writtenEntries, { workspace, levelsById, replace: replaceNodes })
  report.links = linkInfo.written
  report.linkRemoved = linkInfo.removed
  report.linkFromLibrary = linkInfo.fromLibrary
  report.linkMissing = linkInfo.missing
  report.linkSelfSkipped = linkInfo.selfSkipped
  report.linkDuplicates = linkInfo.duplicates
  report.linkError = linkInfo.error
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
export function restoreLinks(entries, { workspace = '', home = '', levelsById = null, replace = null } = {}) {
  const out = { written: 0, removed: 0, fromFile: 0, fromLibrary: 0, missing: [], selfSkipped: 0, duplicates: 0, error: '' }
  const path = nebulaDbPath({ home })
  if (!existsSync(path) || DatabaseSyncCtor === null) {
    out.error = existsSync(path) ? '这台机器的 Node 没有内置 node:sqlite，写不了星图连线' : '星图 sidecar 还没建（nebula.db 不存在），连线没写进去'
    return out
  }
  const key = workspaceKeyOf(workspace, { home })
  const byId = new Map(entries.filter((e) => e.id !== null).map((e) => [String(e.id), e]))
  const levelOf = (id) => {
    const own = byId.get(id)
    if (own) return own.level
    const known = levelsById instanceof Map ? levelsById.get(id) : null
    return typeof known === 'string' && LEVELS.includes(known) ? known : null
  }
  const nodeIdOf = (level, id) => `meow:${key}:${level}:${id}`
  const removeNodes = new Set()
  if (replace instanceof Map) {
    for (const [id, levels] of replace) {
      const list = levels instanceof Set ? Array.from(levels) : Array.isArray(levels) ? levels : [levels]
      for (const level of list) if (LEVELS.includes(level)) removeNodes.add(nodeIdOf(level, id))
    }
  }
  const pairs = []
  const seen = new Set()
  for (const e of entries) {
    if (e.id === null) continue
    for (const other of e.links) {
      const peerLevel = levelOf(other)
      if (!peerLevel) {
        // [local-patch 2026-12-13 P121] 对端在导入文件和库里都没有：这条边接不回来，
        // 要进回执，不能像以前那样默默 continue。
        if (!out.missing.some((m) => m.peer === other)) out.missing.push({ from: String(e.id), peer: other })
        continue
      }
      if (String(other) === String(e.id)) {
        out.selfSkipped += 1
        continue
      }
      const x = nodeIdOf(e.level, e.id)
      const y = nodeIdOf(peerLevel, other)
      const pair = x < y ? [x, y] : [y, x]
      const id = `${pair[0]}\u0000${pair[1]}`
      if (seen.has(id)) {
        out.duplicates += 1
        continue
      }
      seen.add(id)
      pairs.push(pair)
      if (byId.has(String(other))) out.fromFile += 1
      else out.fromLibrary += 1
    }
  }
  if (pairs.length === 0 && removeNodes.size === 0) return out
  let db = null
  try {
    db = new DatabaseSyncCtor(path)
    if (removeNodes.size > 0) {
      const del = db.prepare('DELETE FROM links WHERE a = ? OR b = ?')
      for (const node of removeNodes) {
        const r = del.run(node, node)
        out.removed += Number(r?.changes ?? 0)
      }
    }
    const now = nowMs()
    const stmt = db.prepare(
      `INSERT INTO links (id, a, b, note, created_at, updated_at) VALUES (?, ?, ?, '', ?, ?)
       ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at`,
    )
    for (const [a, b] of pairs) {
      stmt.run(`${a}\u0000${b}`, a, b, now, now)
      out.written += 1
    }
  } catch (err) {
    out.error = String(err?.message ?? err)
  } finally {
    try {
      db?.close()
    } catch {
      /* 关不掉不影响已经写进去的边 */
    }
  }
  return out
}

/** 导出一步到位：读库 → 挂连线 → 生成文本 → 扫敏感信息。 */
export function exportMemories({ workspace = '', dir = '.dsh-meow', format = 'jsonl', status = 'all', levels = LEVELS, project = '', withLinks = true, home = '', generatedAt = nowMs(), selfId = '', includePrivate = false, hidden = null } = {}) {
  const dbPath = portableDbPath({ workspace, dir })
  let useHidden = includePrivate ? null : hidden
  if (!includePrivate && useHidden === null && typeof selfId === 'string' && selfId.trim() !== '' && existsSync(dbPath)) {
    useHidden = readHiddenIds(Meow.getDb(workspace, dir), selfId.trim())
  }
  const collected = collectEntries({ workspace, dir, levels, status, project, hidden: useHidden })
  // [local-patch 2026-12-13 P128] 到期日随导出一起走：只挂到有那行的条目上，其余留 null。
  if (collected.exists && collected.entries.length > 0) {
    const marks = readExpiries({ workspace, dir, ids: collected.entries.map((e) => e.id), strict: true })
    for (const e of collected.entries) {
      const mark = marks.get(String(e.id))
      const at = Number(mark?.at ?? 0)
      if (Number.isFinite(at) && at > 0) e.expires_at = at
    }
  }
  let linkInfo = { ids: 0, links: 0 }
  let linkError = ''
  if (withLinks && collected.exists) {
    const lr = readLinkRows({ home })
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
    unknownLevels: collected.unknownLevels,
    hiddenCount: collected.hiddenCount,
    links: linkInfo.links,
    linkDropped: linkInfo.dropped ?? 0,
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
  // [local-patch 2026-12-13 P13] 导出件是用户的备份：写一半断电/写满，不能把上一份好的
  // 备份顶掉半截。同目录临时名 + rename 才是原子的；rename 失败把临时件收干净再抛。
  const tmp = `${target}.${process.pid}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}.tmp`
  try {
    writeFileSync(tmp, text, 'utf8')
    renameSync(tmp, target)
  } catch (err) {
    try { rmSync(tmp, { force: true }) } catch {}
    throw err
  }
  return { file: target, bytes: statSync(target).size }
}

/** 读文件（导入用）；读不到就把原因说清楚。 */
export function readImportFile(file) {
  const target = String(file ?? '').trim()
  if (target === '') throw new Error('--from 要给一个 JSONL 文件路径')
  if (!existsSync(target)) throw new Error(`文件不存在：${target}`)
  return readFileSync(target, 'utf8')
}
