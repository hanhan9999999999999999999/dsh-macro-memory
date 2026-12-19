import { TEXT_OUT, countParam, neighborSection, neighborGapNote, hiddenHit } from '../shared.js'
import { clipText } from '../clip.js'
import { cardTitle } from '../panel.js'
import { workspaceOfExec } from '../dreamledger.js'
import { successionNote } from '../chain.js'
import { provenanceNote } from '../provenance.js'
import { anchorNote } from '../anchors.js'
import { slotsNote } from '../slots.js'
import { expiryNoteFor, expiryOn } from '../expiry.js'
import { treeNote } from '../tree.js'
import { consolidatedNote } from './read.js'

export const GRAPH_APP_PATH = '/api/memory-nebula/app'
export const GRAPH_NEIGHBORS_DEFAULT = 6
export const GRAPH_NEIGHBORS_MAX = 40

export function graphDeepLink(id) {
  return `${GRAPH_APP_PATH}?focus=${encodeURIComponent(String(id ?? '').trim())}`
}

const GRAPH_SNIPPET_MAX = 3
const GRAPH_SNIPPET_CHARS = 180
const GRAPH_EDGE_LABELS = {
  explicit: '人工连线', tree: '蓝图父子', project: '同项目', entity: '同一标识', keyword: '稀有词重叠', semantic: '正文相似', hebbian: '同会话共点亮', mentions: '原文提及',
}

function memoryIdOf(id) {
  const raw = String(id ?? '').trim()
  const match = raw.match(/^meow:.*:([^:]+):(.+)$/)
  return match ? match[2] : raw
}

function parseNeighborMap(section, hidden) {
  const rows = []
  let row = null
  const finish = () => {
    if (row?.id) {
      const memoryId = memoryIdOf(row.id)
      if (!hiddenHit(hidden, memoryId) && !hiddenHit(hidden, row.id)) rows.push({ ...row, memoryId })
    }
    row = null
  }
  for (const line of String(section ?? '').split(/\r?\n/)) {
    const heading = line.match(/^- \[([^\]]+)\]\s+(.+)$/)
    if (heading) {
      finish()
      const type = heading[1].match(/^(\S+)\s+([0-9]*\.?[0-9]+)$/)
      const fields = heading[2].split('  ·  ')
      row = type && fields.length >= 3
        ? { type: type[1], weight: type[2], label: fields.slice(0, -2).join('  ·  '), ws: fields.at(-2), level: fields.at(-1), why: '', id: '' }
        : { raw: [line] }
      continue
    }
    if (!row) continue
    if (row.raw) {
      if (/^\s+/.test(line)) row.raw.push(line)
      continue
    }
    const id = line.match(/^\s+id:\s*(.+?)\s*$/)
    if (id) { row.id = id[1]; continue }
    const why = line.match(/^\s+证据：\s*(.*)$/)
    if (why) { row.why = why[1]; continue }
    if (row.why && /^\s+/.test(line)) row.why += ` ${line.trim()}`
  }
  finish()
  return rows
}

async function addNeighborPreviews(flow, rows, exec, hidden) {
  for (const row of rows.slice(0, GRAPH_SNIPPET_MAX)) {
    if (!row.memoryId || hiddenHit(hidden, row.memoryId)) continue
    let got
    try {
      got = await flow.call('memory_read', { id: row.memoryId, __macroReadOnly: true }, exec)
    } catch { continue }
    if (got?.value?.found === false) continue
    const body = String(got?.value?.content ?? '').replace(/\s+/g, ' ').trim()
    if (body) row.preview = clipText(body, GRAPH_SNIPPET_CHARS)
  }
}

function neighborMapText(rows) {
  if (rows.length === 0) {
    return '**关系地图 · 没有直接相连的记忆**\n星图里没有直接邻居，不等于这条记忆没有同主题内容。下一步可用 memory_search 搜同项目或同主题条目；若刚写入，建图完成后再回来看关系。'
  }
  const lines = [
    `**关系地图 · 连接到的记忆（${rows.length} 条，按关联强度从高到低）**`,
    '读法：类型说明为何连上；权重只是检索排序线索，不是事实真伪或因果证明。',
  ]
  for (const [index, row] of rows.entries()) {
    if (row.raw) { lines.push(...row.raw); continue }
    const kind = GRAPH_EDGE_LABELS[row.type] ?? row.type
    lines.push(`${index + 1}. **[${kind} · ${row.weight}] ${row.label}**`)
    lines.push(`   ${row.id} · ${row.ws} · ${row.level}`)
    lines.push(row.why ? `   证据：${row.why}` : '   证据：未提供文字证据（星图只给出关联评分）；这只是线索，不宜单独当结论。')
    if (row.preview) lines.push(`   摘要：${row.preview}`)
  }
  lines.push('继续追：摘要只是定位线索。要看全文用 memory_read(id, neighbors=0)，它不会重复带出邻居；其余条目可在星图或对应工作区查看。')
  return lines.join('\n')
}

export function createGraph({ flow, config = {}, meowDir = () => '.dsh-meow' }) {
  return {
    name: 'memory_graph',
    description:
      '关系地图：查看一条记忆的正文与关联线索。想知道「它和什么有关、为何相关、先读哪条」时先用 memory_graph；按星图关联强度列出关系类型、权重与文字证据，并为最相关的至多三条可读邻居附短摘要。只想要某条全文时用 memory_read。只读，不改库或图、不增加访问计数。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: '记忆 id（完整 id 或唯一短前缀）。' },
        neighbors: {
          type: 'integer',
          description: `星图里最多列多少条直接邻居，默认 ${GRAPH_NEIGHBORS_DEFAULT}；0=不列邻居，只给聚焦卡片和深链。`,
        },
      },
      required: ['id'],
    },
    output: TEXT_OUT,
    async execute(args = {}, exec) {
      const main = await flow.call('memory_read', { id: args.id, __macroReadOnly: true }, exec)
      let said = String(main.text ?? '').trim()
      if (said.length === 0) {
        return '读取这次没有任何回执（既没有正文，也没说为什么没有）——这不是「这条记忆是空的」：先用 memory_search 或 memory_project 确认 id，再试一次。'
      }
      if (main.value?.found === false) return said
      const readId = String(main.value?.id ?? args.id).trim()
      const dir = typeof meowDir === 'function' ? meowDir() : meowDir
      const workspace = workspaceOfExec(exec)
      const hidden = exec?.visibility?.hidden ?? null

      const chain = successionNote({ workspace, dir, id: readId, hidden })
      let prov = provenanceNote({ workspace, dir, id: readId, hidden })
      const anchor = anchorNote({ workspace, dir, id: readId, content: main.value?.content })
      prov = [prov, anchor].filter(Boolean).join('\n')
      const slot = slotsNote({ workspace, dir, id: readId })
      const expiry = expiryOn(config) ? expiryNoteFor({ workspace, dir, id: readId, now: Date.now() }) : ''
      const tree = treeNote({ workspace, dir, id: readId, hidden })
      const extras = [consolidatedNote(main.value?.content), prov, chain, slot, expiry].filter(Boolean).join('\n')
      if (extras.length > 0) said = `${said}\n\n${extras}`
      if (tree) said = `${said}\n${tree}`

      const nb = countParam('neighbors', args.neighbors, { min: 0, max: GRAPH_NEIGHBORS_MAX, def: GRAPH_NEIGHBORS_DEFAULT })
      const link = graphDeepLink(readId)
      const head = `🕸️ 星图聚焦 · ${readId.slice(0, 8)}`
      const linkLine = `**在星图里看：** [打开星图并定位这条记忆](${link})`
      const linkNote = '（点开后在现有「宏记忆 · 星图」面板里聚焦这条记忆；若星图还没索引到它，面板可能提示暂未找到，等下一轮建图后再试。）'
      const parts = [head, said, linkLine, linkNote]
      if (nb.note) parts.push(nb.note)

      if (nb.value > 0) {
        const inspect = await flow.tryCall('nebula_inspect', { id: readId, neighbors: nb.value, fresh: true }, exec, '星图邻居')
        const section = neighborSection(inspect.text)
        const gap = neighborGapNote(section, inspect.def !== undefined, inspect.text)
        if (section) {
          const rows = parseNeighborMap(section, hidden)
          await addNeighborPreviews(flow, rows, exec, hidden)
          parts.push(neighborMapText(rows))
        }
        if (gap) parts.push(gap)
      } else if (args.neighbors === 0 || args.neighbors === '0') {
        parts.push('（neighbors=0：这次只给聚焦卡片与星图深链，不列邻居。）')
      }
      return parts.filter(Boolean).join('\n\n')
    },
    presentCall(args) {
      return { card: 'generic', title: cardTitle('星图聚焦', args.id), kind: 'read' }
    },
  }
}
