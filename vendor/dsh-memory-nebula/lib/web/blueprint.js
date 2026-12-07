/**
 * 人造记忆蓝图 · 编辑器
 *
 * 页面只做三件事：画树、编辑节点、发布。
 * 所有写操作都打到 /api/memory-nebula/blueprint*，和星图共用同一条鉴权/CSRF 链。
 */
const PREFIX = '/api/memory-nebula'
const LEVEL_ZH = {
  soul: '灵魂',
  user: '用户',
  project: '项目',
  fact: '事实',
  lesson: '经验',
  topic: '话题',
  rules: '准则',
}
const LEVEL_ORDER = ['soul', 'user', 'project', 'fact', 'lesson', 'topic', 'rules']
const BASE_IMPORTANCE = { soul: 4, rules: 4, user: 3, project: 3, topic: 2, fact: 2, lesson: 2 }

const state = {
  list: [],
  workspaces: [],
  levels: LEVEL_ORDER,
  bp: null,
  nodes: [],
  selected: null,
  transform: { x: 40, y: 40, k: 1 },
  find: { q: '', hits: [], idx: -1 },
}

// [autosave] 这两格是「还没落盘的手」：timer 挂着防抖，pending 记着该写哪个节点。
let autoTimer = null
let autoPending = null
let autoSaving = false

const $ = (id) => document.getElementById(id)
const stage = $('stage')
const inner = $('canvasInner')
let toastTimer = 0

function toast(message, isError = false) {
  const el = $('toast')
  el.textContent = message
  el.className = 'toast show' + (isError ? ' err' : '')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (el.className = 'toast'), 2600)
}

async function api(path, options = {}) {
  const res = await fetch(PREFIX + path, {
    credentials: 'same-origin',
    headers: options.body ? { 'content-type': 'application/json' } : undefined,
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  })
  const text = await res.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = { error: text.slice(0, 200) }
  }
  if (!res.ok) throw new Error((data && data.error) || `HTTP ${res.status}`)
  return data
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
}

/* ---------------- 列表 ---------------- */

function renderList() {
  const box = $('bpList')
  if (state.list.length === 0) {
    box.innerHTML = '<div class="meta" style="padding: 6px 10px">还没有草稿。</div>'
    return
  }
  box.innerHTML = state.list
    .map(
      (b) => `<button class="item${state.bp && state.bp.id === b.id ? ' active' : ''}" data-id="${esc(b.id)}">
        <span class="x" data-del="${esc(b.id)}" title="删除这张草稿">✕</span>
        <span class="t">${esc(b.title)}</span>
        <span class="m"><span>${b.nodeCount} 个节点</span>${b.project ? `<span>${esc(b.project)}</span>` : ''}<span class="pill${b.status === 'published' ? ' pub' : ''}">${b.status === 'published' ? '已发布' : '草稿'}</span></span>
      </button>`,
    )
    .join('')
  for (const el of box.querySelectorAll('.item')) {
    el.addEventListener('click', () => loadBlueprint(el.dataset.id))
    const x = el.querySelector('.x')
    if (x) {
      x.addEventListener('click', (e) => {
        e.stopPropagation()
        void removeBlueprint(el.dataset.id)
      })
    }
  }
}

/* ---------------- 布局与绘制 ---------------- */

function layout(nodes) {
  const ids = new Set(nodes.map((n) => n.id))
  const children = new Map()
  const roots = []
  for (const n of nodes) {
    const parent = n.parentId && ids.has(n.parentId) ? n.parentId : null
    if (!parent) roots.push(n)
    else {
      const list = children.get(parent) || []
      list.push(n)
      children.set(parent, list)
    }
  }
  const order = (a, b) => a.ord - b.ord || a.createdAt - b.createdAt
  roots.sort(order)
  for (const list of children.values()) list.sort(order)

  const pos = new Map()
  let row = 0
  const walk = (node, depth) => {
    const kids = children.get(node.id) || []
    let y
    if (kids.length === 0) y = row++
    else {
      const ys = kids.map((k) => walk(k, depth + 1))
      y = (ys[0] + ys[ys.length - 1]) / 2
    }
    pos.set(node.id, { x: 40 + depth * 286, y: 40 + y * 100 })
    return y
  }
  for (const root of roots) walk(root, 0)
  for (const n of nodes) if (!pos.has(n.id)) walk(n, 0)
  return pos
}

/** 同一记忆在这张图里的所有位置：多父发布后，一条记忆可以挂在不同父下。 */
function placesOf(node) {
  return node.memoryId ? state.nodes.filter((n) => n.memoryId === node.memoryId) : []
}

/** 多位置导航：点一下就能跳到同一记忆的另一个位置，不用在图里找。 */
function placesHtml(node) {
  const places = placesOf(node)
  if (places.length < 2) return ''
  return `<div class="field"><label>位置（同一记忆挂了 ${places.length} 处）</label>
    <div class="places">${places
      .map((n, i) => `<button type="button" class="btn ghost place${n.id === node.id ? ' on' : ''}" data-goto="${esc(n.id)}">${i + 1}. ${esc(n.title || '未命名')}${n.parentId ? '' : '（根层）'}</button>`)
      .join('')}</div></div>`
}

function gotoPlace(id) {
  const node = state.nodes.find((n) => n.id === id)
  if (!node) return
  state.selected = id
  renderTree()
  renderInspector()
  centerOn(node)
}

/** 再挂一处：能选的父不能是这条记忆自己、它的下游，也不能已经挂着同一记忆。 */
function placeCandidates(node) {
  if (!node.memoryId) return []
  const banned = new Set()
  for (const place of placesOf(node)) {
    for (const id of descendantsOf(state.nodes, place.id)) banned.add(id)
  }
  return state.nodes.filter((n) => {
    if (banned.has(n.id) || n.memoryId === node.memoryId) return false
    return !state.nodes.some((child) => child.parentId === n.id && child.memoryId === node.memoryId)
  })
}

function addPlaceFieldHtml(node) {
  if (!node.memoryId) return ''
  const candidates = placeCandidates(node)
  const rootTaken = state.nodes.some((n) => !n.parentId && n.memoryId === node.memoryId)
  const options = candidates
    .map((n) => `<option value="${esc(n.id)}">${esc(n.title || n.content.slice(0, 30))}</option>`)
    .join('')
  if (!options && rootTaken) {
    return '<div class="hint" id="addPlaceFull">这条记忆在图上已经没有可再挂的位置了。</div>'
  }
  return `<div class="field"><label>再挂一个位置</label>
    <div class="row2">
      <select id="fAddPlace"><option value=""${rootTaken ? ' disabled' : ''}>（根层）</option>${options}</select>
      <button class="btn" id="btnAddPlace">挂上去</button>
    </div>
    <div class="hint">同一条记忆可以有两个父；发布时两处都会补树边，正文仍只有一份。</div></div>`
}

async function addPlace(node) {
  const picker = $('fAddPlace')
  if (!picker) return
  const parentId = picker.value || null
  const before = new Set(state.nodes.map((n) => n.id))
  try {
    const data = await api('/blueprint/adopt', {
      method: 'POST',
      body: { blueprintId: state.bp.id, memoryId: node.memoryId, parentId },
    })
    state.bp = data.blueprint
    state.nodes = data.nodes
    const created = state.nodes.find((n) => !before.has(n.id))
    state.selected = created ? created.id : node.id
    renderTree()
    renderInspector()
    renderMeta()
    await refreshList()
    toast(parentId ? '已在新的父下挂一处' : '已在根层挂一处')
  } catch (err) {
    toast(String(err.message || err), true)
    renderInspector()
  }
}

function applyTransform() {
  const { x, y, k } = state.transform
  inner.style.transform = `translate(${x}px, ${y}px) scale(${k})`
}

function findHits() {
  const q = state.find.q.trim().toLowerCase()
  if (!q) return []
  return state.nodes.filter((n) => {
    const title = String(n.title || '').toLowerCase()
    const body = String(n.content || '').toLowerCase()
    return title.includes(q) || body.includes(q)
  })
}

function refreshFind() {
  const input = $('findInput')
  state.find.q = input ? input.value : ''
  state.find.hits = findHits()
  state.find.idx = -1
  const tag = $('findCount')
  if (tag) tag.textContent = state.find.q.trim() ? `${state.find.hits.length} 个匹配` : ''
  renderTree()
}

/** 把镜头挪到某个节点：保持缩放，只改平移。 */
function centerOn(node) {
  const p = layout(state.nodes).get(node.id)
  if (!p) return
  const rect = stage.getBoundingClientRect()
  const { k } = state.transform
  state.transform.x = rect.width / 2 - (p.x + 104) * k
  state.transform.y = rect.height / 2 - (p.y + 31) * k
  applyTransform()
}

/** 回车在匹配里循环：选中 + 检查器跟上 + 镜头居中。 */
function findNext() {
  const prev = state.find.hits[state.find.idx] ? state.find.hits[state.find.idx].id : null
  state.find.hits = findHits()
  const tag = $('findCount')
  if (tag) tag.textContent = state.find.q.trim() ? `${state.find.hits.length} 个匹配` : ''
  if (state.find.hits.length === 0) {
    toast('没有匹配的节点')
    return
  }
  const at = prev ? state.find.hits.findIndex((n) => n.id === prev) : -1
  state.find.idx = at >= 0 ? (at + 1) % state.find.hits.length : 0
  const node = state.find.hits[state.find.idx]
  state.selected = node.id
  renderTree()
  renderInspector()
  centerOn(node)
}

function renderTree() {
  const pos = layout(state.nodes)
  const hits = new Set(state.find.q.trim() ? state.find.hits.map((n) => n.id) : [])
  const cur = state.find.idx >= 0 && state.find.hits[state.find.idx] ? state.find.hits[state.find.idx].id : null
  const kids = new Map()
  for (const n of state.nodes) if (n.parentId) kids.set(n.parentId, (kids.get(n.parentId) || 0) + 1)
  const uses = new Map()
  for (const n of state.nodes) if (n.memoryId) uses.set(n.memoryId, (uses.get(n.memoryId) || 0) + 1)
  const maxX = Math.max(0, ...[...pos.values()].map((p) => p.x)) + 320
  const maxY = Math.max(0, ...[...pos.values()].map((p) => p.y)) + 140
  const wires = []
  for (const n of state.nodes) {
    if (!n.parentId || !pos.has(n.parentId)) continue
    const a = pos.get(n.parentId)
    const b = pos.get(n.id)
    const x1 = a.x + 208
    const y1 = a.y + 31
    const x2 = b.x
    const y2 = b.y + 31
    const mx = (x1 + x2) / 2
    wires.push(`<path d="M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}" fill="none" stroke="#2b4466" stroke-width="1.6" />`)
  }
  const sameWires = []
  const byMemory = new Map()
  for (const n of state.nodes) {
    if (!n.memoryId || !pos.has(n.id)) continue
    const list = byMemory.get(n.memoryId) || []
    list.push(n)
    byMemory.set(n.memoryId, list)
  }
  for (const list of byMemory.values()) {
    if (list.length < 2) continue
    list.sort((a, b) => pos.get(a.id).y - pos.get(b.id).y || pos.get(a.id).x - pos.get(b.id).x)
    for (let i = 0; i < list.length - 1; i++) {
      const a = pos.get(list[i].id)
      const b = pos.get(list[i + 1].id)
      const rightward = b.x >= a.x
      const x1 = rightward ? a.x + 208 : a.x
      const y1 = a.y + 31
      const x2 = rightward ? b.x : b.x + 208
      const y2 = b.y + 31
      const mx = (x1 + x2) / 2
      sameWires.push(
        `<path class="same-wire" d="M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}" fill="none" stroke="#ff9ed8" stroke-width="1.4" stroke-dasharray="5 5" opacity="0.65"><title>同一记忆的另一个位置</title></path>`,
      )
    }
  }
  const nodesHtml = state.nodes
    .map((n) => {
      const p = pos.get(n.id)
      const level = LEVEL_ZH[n.level] || n.level
      const stars = '●'.repeat(Math.max(1, Math.min(4, n.importance || 1)))
      return `<div class="node${state.selected === n.id ? ' sel' : ''}${n.memoryId ? ' published' : ''}${n.adopted ? ' adopted' : ''}${hits.has(n.id) ? ' hit' : ''}${cur === n.id ? ' hitcur' : ''}"
          data-id="${esc(n.id)}" style="left:${p.x}px; top:${p.y}px">
        <div class="lv"><span>${esc(level)}</span><span class="imp">${stars}</span>${kids.get(n.id) ? `<span class="kids">${kids.get(n.id)} 子</span>` : ''}${n.memoryId && uses.get(n.memoryId) > 1 ? `<span class="places" title="同一记忆在图里有 ${uses.get(n.memoryId)} 个位置">${uses.get(n.memoryId)} 处</span>` : ''}</div>
        <div class="ttl">${esc(n.title || n.content.slice(0, 40))}</div>
        <div class="prev">${esc(n.content.replace(/\s+/g, ' ').slice(0, 48))}</div>
        <button class="add" data-add="${esc(n.id)}" title="加子节点">+</button>
      </div>`
    })
    .join('')
  inner.innerHTML = `<svg class="wires" width="${maxX}" height="${maxY}">${wires.join('')}${sameWires.join('')}</svg>${nodesHtml}`
  const sameHint = $('sameHint')
  if (sameHint) sameHint.hidden = sameWires.length === 0
  applyTransform()
}

function renderMeta() {
  const box = $('bpMeta')
  if (!state.bp) {
    box.innerHTML = '<div class="meta">还没有选中蓝图。</div>'
    return
  }
  box.innerHTML = `
    <div class="field"><label>蓝图标题</label><input type="text" id="bpTitle" value="${esc(state.bp.title)}" /></div>
    <div class="field"><label>项目</label><input type="text" id="bpProject" value="${esc(state.bp.project || '')}" placeholder="这些记忆归属于哪个项目" /></div>
    <div class="field"><label>发布到工作区</label><select id="bpWorkspace">
      <option value="">（未选择）</option>
      ${state.workspaces.map((w) => `<option value="${esc(w.path)}"${state.bp.workspace === w.path ? ' selected' : ''}>${esc(w.title)} · ${w.nodes} 条</option>`).join('')}
    </select></div>
    <div class="meta">${state.bp.status === 'published' ? '已发布' : '草稿'} · ${state.nodes.length} 个节点</div>
    <div class="row">
      <button class="btn" id="btnDup">复制这张蓝图</button>
      <button class="btn" id="btnPreview">发布预览</button>
      <button class="btn" id="btnExport">导出 JSON</button>
      <button class="btn" id="btnImport">导入 JSON</button>
      <input type="file" id="importFile" accept="application/json,.json" hidden />
    </div>
    <div id="previewBox"></div>
    <div class="hint">把节点拖到另一个节点上就能换父；拖到空白处松手，位置不变。</div>
    <div class="field" style="margin-top:10px"><label>从记忆库收编</label><input type="text" id="adoptQ" placeholder="搜标题或正文，回车" /></div>
    <div id="adoptList"></div>
    <div class="hist" id="bpHist"></div>`
  const q = $('adoptQ')
  if (q) {
    q.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault()
        void searchCandidates()
      }
    })
  }
  const dup = $('btnDup')
  if (dup) dup.addEventListener('click', () => void duplicateCurrent())
  const prev = $('btnPreview')
  if (prev) prev.addEventListener('click', () => void previewCurrent())
  const exp = $('btnExport')
  if (exp) exp.addEventListener('click', () => void exportCurrent())
  const imp = $('btnImport')
  const file = $('importFile')
  if (imp && file) imp.addEventListener('click', () => file.click())
  if (file) file.addEventListener('change', (e) => void importCurrent(e))
  void loadPublishes()
}

async function searchCandidates() {
  if (!state.bp) return
  const box = $('adoptList')
  if (!box) return
  const q = ($('adoptQ')?.value || '').trim()
  if (!q) {
    box.innerHTML = ''
    return
  }
  try {
    const data = await api('/blueprint/candidates?id=' + encodeURIComponent(state.bp.id) + '&q=' + encodeURIComponent(q) + '&limit=8')
    const list = data.candidates || []
    if (!list.length) {
      box.innerHTML = '<div class="meta">记忆库里没搜到。</div>'
      return
    }
    box.innerHTML = list
      .map(
        (c) =>
          `<button type="button" class="btn" data-mid="${esc(c.id)}" style="display:block;width:100%;text-align:left;margin-top:6px">` +
          `<b>${esc(LEVEL_ZH[c.level] || c.level)}</b> ${esc(c.title)}<br><span class="meta">${esc(c.snippet)}</span></button>`,
      )
      .join('')
    box.querySelectorAll('button[data-mid]').forEach((b) => b.addEventListener('click', () => void adopt(b.dataset.mid)))
  } catch (err) {
    box.innerHTML = `<div class="meta">搜不到：${esc(String(err?.message || err))}</div>`
  }
}

/** 收编：挂在当前选中的节点下面；没选就放根层。 */
async function adopt(memoryId) {
  if (!state.bp) return
  const parentId = state.selected || null
  try {
    const data = await api('/blueprint/adopt', {
      method: 'POST',
      body: { blueprintId: state.bp.id, memoryId, parentId },
    })
    state.bp = data.blueprint
    state.nodes = data.nodes
    renderTree()
    renderMeta()
    renderInspector()
    await refreshList()
    toast(parentId ? '已收到选中节点下面' : '已收进蓝图根层')
  } catch (err) {
    toast(String(err.message || err), true)
  }
}

function fmtWhen(ts) {
  const n = Number(ts) || 0
  if (!n) return '—'
  const d = new Date(n)
  const pad = (v) => String(v).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

async function loadPublishes() {
  if (!state.bp) return
  const box = $('bpHist')
  if (!box) return
  try {
    const data = await api('/blueprint/publishes?id=' + encodeURIComponent(state.bp.id) + '&limit=5')
    const list = data.publishes || []
    if (!list.length) {
      box.innerHTML = '<div class="meta">还没发布过。</div>'
      return
    }
    box.innerHTML =
      '<div class="meta" style="margin-top:10px">发布历史</div>' +
      list
        .map(
          (p) =>
            `<div class="meta">${fmtWhen(p.publishedAt)} · 写 ${p.written} 条（新 ${p.created} / 更 ${p.updated}）${
              p.canRollback
                ? ` <button type="button" class="btn" data-rollback="${esc(p.id)}" style="padding:2px 8px;margin-left:6px">回滚</button>`
                : ''
            }</div>`,
        )
        .join('')
    box.querySelectorAll('[data-rollback]').forEach((btn) => {
      btn.addEventListener('click', () => void rollbackPublish(btn.dataset.rollback))
    })
  } catch (err) {
    box.innerHTML = `<div class="meta">发布历史读不到：${esc(String(err?.message || err))}</div>`
  }
}

/* ---------------- 检查器 ---------------- */

function suggestImportance(node) {
  let value = BASE_IMPORTANCE[node.level] || 2
  if ((node.keywords || []).length >= 5) value += 1
  if (node.content.length > 400) value += 0
  return Math.max(1, Math.min(4, value))
}

function descendantsOf(nodes, id) {
  const out = new Set([id])
  let grew = true
  while (grew) {
    grew = false
    for (const n of nodes) {
      if (n.parentId && out.has(n.parentId) && !out.has(n.id)) {
        out.add(n.id)
        grew = true
      }
    }
  }
  return out
}

/** 父节点下拉：不能选自己和自己的子孙（服务端也会拦，这里先不给人选）。 */
function parentFieldHtml(node) {
  const banned = descendantsOf(state.nodes, node.id)
  const options = state.nodes
    .filter((n) => !banned.has(n.id))
    .map((n) => `<option value="${esc(n.id)}"${node.parentId === n.id ? ' selected' : ''}>${esc(n.title || n.content.slice(0, 30))}</option>`)
    .join('')
  return `<div class="field"><label>父节点</label><select id="fParent"><option value=""${node.parentId ? '' : ' selected'}>（根层）</option>${options}</select></div>`
}

async function reparentNode(node, parentId) {
  try {
    const data = await api('/blueprint/node', {
      method: 'POST',
      body: { blueprintId: state.bp.id, id: node.id, parentId: parentId || null },
    })
    state.bp = data.blueprint
    state.nodes = data.nodes
    renderTree()
    renderInspector()
    renderMeta()
    await refreshList()
    toast(parentId ? '已换父节点' : '已挪到根层')
  } catch (err) {
    toast(String(err.message || err), true)
    renderInspector()
  }
}

/** 同层排序：按钮或 Alt+↑/↓；服务端把整层重排成 0..n-1，顺手消掉并列 ord。 */
function orderFieldHtml() {
  return `<div class="field"><label>同层顺序</label>
    <div class="row2">
      <button class="btn" id="btnMoveUp" title="在同层里往前挪一位（Alt+↑）">↑ 上移</button>
      <button class="btn" id="btnMoveDown" title="在同层里往后挪一位（Alt+↓）">↓ 下移</button>
    </div></div>`
}

async function shiftNode(node, direction) {
  try {
    const data = await api('/blueprint/reorder', {
      method: 'POST',
      body: { blueprintId: state.bp.id, id: node.id, direction },
    })
    state.bp = data.blueprint
    state.nodes = data.nodes
    renderTree()
    renderInspector()
    renderMeta()
    await refreshList()
    toast(data.moved ? (direction === 'up' ? '已上移' : '已下移') : data.reason || '位置没变')
  } catch (err) {
    toast(String(err.message || err), true)
  }
}

function renderInspector() {
  const box = $('inspector')
  const node = state.nodes.find((n) => n.id === state.selected)
  if (!node) {
    box.innerHTML = '<div class="meta" id="inspectorEmpty">在左边选一个节点，或者新建一个。</div>'
    return
  }
  const suggested = suggestImportance(node)
  if (node.adopted) {
    // 借来的记忆：正文与层级归记忆库管，蓝图这边只决定它挂在哪。
    box.innerHTML = `
      <div class="hint">借来的记忆：正文归记忆库管，发布时只补树边，不改原文。</div>
      <div class="field"><label>标题</label><div class="meta">${esc(node.title)}</div></div>
      <div class="field"><label>层级</label><div class="meta">${esc(LEVEL_ZH[node.level] || node.level)}</div></div>
      ${parentFieldHtml(node)}
      ${orderFieldHtml(node)}
      ${placesHtml(node)}
      ${addPlaceFieldHtml(node)}
      <div class="field"><label>正文</label><div class="meta">${esc(node.content.slice(0, 500))}${node.content.length > 500 ? '…' : ''}</div></div>
      <div class="sep"></div>
      <button class="btn" id="btnAddChild">加子节点</button>
      <button class="btn danger" id="btnDeleteNode">从蓝图里移除</button>
      <div class="meta">引用记忆：${esc(node.memoryId || '')}</div>`
    box.querySelector('#btnAddChild').addEventListener('click', () => addChild(node))
    box.querySelector('#btnDeleteNode').addEventListener('click', () => deleteNode(node))
    box.querySelector('#fParent').addEventListener('change', (e) => reparentNode(node, e.target.value))
    const addPlaceBtn = box.querySelector('#btnAddPlace')
    if (addPlaceBtn) addPlaceBtn.addEventListener('click', () => addPlace(node))
    box.querySelectorAll('[data-goto]').forEach((btn) => btn.addEventListener('click', () => gotoPlace(btn.dataset.goto)))
    box.querySelector('#btnMoveUp').addEventListener('click', () => shiftNode(node, 'up'))
    box.querySelector('#btnMoveDown').addEventListener('click', () => shiftNode(node, 'down'))
    return
  }
  const projectField =
    node.level === 'project'
      ? `<div class="field"><label>子类（项目画像六段）</label>
          <select id="fSubcategory">
            ${['overview', 'structure', 'decisions', 'quotes', 'ops', 'todo'].map((v) => `<option value="${v}"${node.subcategory === v ? ' selected' : ''}>${v}</option>`).join('')}
          </select></div>`
      : ''
  const goalField =
    node.level === 'topic'
      ? `<div class="field"><label>目标句</label><input type="text" id="fGoal" value="${esc(node.goal || '')}" placeholder="这个窗口要把什么事做成" /></div>`
      : ''
  const projectInput =
    node.level === 'project' || ['fact', 'lesson', 'rules', 'topic'].includes(node.level)
      ? `<div class="field"><label>项目</label><input type="text" id="fProject" value="${esc(node.project || '')}" placeholder="留空则跟随蓝图的项目" /></div>`
      : ''

  box.innerHTML = `
    ${parentFieldHtml(node)}
    ${orderFieldHtml(node)}
    ${placesHtml(node)}
    ${addPlaceFieldHtml(node)}
    <div class="field"><label>标题</label><input type="text" id="fTitle" value="${esc(node.title)}" /></div>
    <div class="row2">
      <div class="field"><label>层级</label><select id="fLevel">${LEVEL_ORDER.map((v) => `<option value="${v}"${node.level === v ? ' selected' : ''}>${LEVEL_ZH[v]}</option>`).join('')}</select></div>
      <div class="field"><label>重要性</label><div class="impbar" id="fImp">${[1, 2, 3, 4].map((v) => `<button type="button" data-imp="${v}" class="${node.importance === v ? 'on' : ''}">${v}</button>`).join('')}</div></div>
    </div>
    <div class="hint">按层级建议 ${suggested} 分（预填，不替你决定）${node.importance !== suggested ? ` · <a href="#" id="useSuggest" style="color:var(--accent)">采用建议</a>` : ''}</div>
    ${projectInput}
    ${projectField}
    ${goalField}
    <div class="field"><label>关键词（逗号分隔，最多 13 个）</label><input type="text" id="fKeywords" value="${esc((node.keywords || []).join(', '))}" /></div>
    <div class="field"><label>正文（这条记忆真正写什么）</label><textarea id="fContent">${esc(node.content)}</textarea></div>
    <div class="sep"></div>
    <div class="row2">
      <button class="btn" id="btnSaveNode">保存节点</button>
      <button class="btn" id="btnAddChild">加子节点</button>
    </div>
    <button class="btn danger" id="btnDeleteNode">删除这个节点</button>
    <div class="meta" id="autoState"></div>
    <div class="meta">${node.memoryId ? '已发布：' + esc(node.memoryId) : '尚未发布'}</div>
  `

  box.querySelectorAll('#fImp button').forEach((btn) => {
    btn.addEventListener('click', () => {
      node.importance = Number(btn.dataset.imp)
      renderInspector()
      scheduleAutoSave(node)
    })
  })
  const useSuggest = box.querySelector('#useSuggest')
  if (useSuggest) {
    useSuggest.addEventListener('click', (e) => {
      e.preventDefault()
      node.importance = suggested
      renderInspector()
      scheduleAutoSave(node)
    })
  }
  box.querySelector('#btnSaveNode').addEventListener('click', () => saveNode(node))
  box.querySelector('#btnAddChild').addEventListener('click', () => addChild(node))
  box.querySelector('#btnDeleteNode').addEventListener('click', () => deleteNode(node))
  box.querySelector('#fParent').addEventListener('change', (e) => reparentNode(node, e.target.value))
  const addPlaceBtn = box.querySelector('#btnAddPlace')
  if (addPlaceBtn) addPlaceBtn.addEventListener('click', () => addPlace(node))
  box.querySelectorAll('[data-goto]').forEach((btn) => btn.addEventListener('click', () => gotoPlace(btn.dataset.goto)))
  box.querySelector('#btnMoveUp').addEventListener('click', () => shiftNode(node, 'up'))
  box.querySelector('#btnMoveDown').addEventListener('click', () => shiftNode(node, 'down'))
  // [autosave] 输入 700ms 没动就落盘：蓝图是草稿不是正式记忆，丢了没人能替你重建。
  // 只挂 input/change，不拦手动保存；保存成功不再重绘检查器，否则光标会被踢到开头。
  for (const el of box.querySelectorAll('#fTitle, #fLevel, #fProject, #fSubcategory, #fGoal, #fKeywords, #fContent')) {
    el.addEventListener('input', () => scheduleAutoSave(node))
    el.addEventListener('change', () => scheduleAutoSave(node))
  }
}

function readInspector(node) {
  const value = (id) => ($(id) ? $(id).value : undefined)
  return {
    id: node.id,
    blueprintId: state.bp.id,
    parentId: node.parentId,
    title: value('fTitle'),
    level: value('fLevel'),
    importance: node.importance,
    project: value('fProject'),
    subcategory: value('fSubcategory'),
    goal: value('fGoal'),
    keywords: value('fKeywords')
      .split(/[,，、]/)
      .map((s) => s.trim())
      .filter(Boolean),
    content: value('fContent'),
  }
}

/* ---------------- 动作 ---------------- */

async function saveNode(node) {
  clearTimeout(autoTimer)
  autoPending = null
  try {
    const payload = readInspector(node)
    const data = await api('/blueprint/node', { method: 'POST', body: payload })
    state.bp = data.blueprint
    state.nodes = data.nodes
    renderTree()
    renderInspector()
    renderMeta()
    await refreshList()
    toast('已保存')
  } catch (err) {
    toast(String(err.message || err), true)
  }
}

/* ---------------- 自动保存 ---------------- */

function setAutoState(text, bad = false) {
  const el = $('autoState')
  if (!el) return
  el.textContent = text
  el.style.color = bad ? 'var(--danger, #ff6b6b)' : ''
}

function scheduleAutoSave(node) {
  if (!node || !state.bp || node.id !== state.selected) return
  autoPending = node
  setAutoState('正在输入…')
  clearTimeout(autoTimer)
  autoTimer = setTimeout(() => autoSave(node), 700)
}

async function autoSave(node) {
  clearTimeout(autoTimer)
  if (autoSaving) return
  const payload = readInspector(node)
  if (!String(payload.content || '').trim()) {
    // 空正文服务端会拒；不弹 toast 打断打字，只在检查器里说一句。
    setAutoState('正文还空着，暂不自动保存', true)
    return
  }
  autoSaving = true
  try {
    const data = await api('/blueprint/node', { method: 'POST', body: payload })
    state.bp = data.blueprint
    state.nodes = data.nodes
    const fresh = state.nodes.find((n) => n.id === node.id)
    if (fresh) Object.assign(node, fresh)
    renderTree()
    await refreshList()
    const now = new Date().toLocaleTimeString('zh-CN', { hour12: false })
    setAutoState(`已自动保存 ${now}`)
    autoPending = null
  } catch (err) {
    setAutoState('自动保存失败：' + String(err.message || err), true)
  } finally {
    autoSaving = false
  }
}

/** 切到别的节点前，把还没到点的那次输入立刻发出去——不等 700ms，也不悄悄丢。 */
function flushAutoSave() {
  if (!autoPending) return Promise.resolve()
  const node = autoPending
  clearTimeout(autoTimer)
  return autoSave(node)
}

async function addChild(parent) {
  try {
    const data = await api('/blueprint/node', {
      method: 'POST',
      body: {
        blueprintId: state.bp.id,
        parentId: parent.id,
        title: '新想法',
        content: '在这里写这条记忆要记住的内容。',
        level: 'fact',
        importance: 2,
        project: parent.project || state.bp.project || '',
        keywords: [],
      },
    })
    state.nodes = data.nodes
    const created = data.nodes.find((n) => n.parentId === parent.id && n.title === '新想法')
    state.selected = created ? created.id : parent.id
    renderTree()
    renderInspector()
    renderMeta()
    await refreshList()
    setTimeout(() => $('fTitle') && $('fTitle').select(), 30)
  } catch (err) {
    toast(String(err.message || err), true)
  }
}

async function deleteNode(node) {
  if (!confirm(`删除「${node.title}」？子节点会上提一层，不会跟着消失。`)) return
  try {
    const data = await api('/blueprint/node?action=delete', {
      method: 'POST',
      body: { blueprintId: state.bp.id, id: node.id },
    })
    state.nodes = data.nodes
    state.selected = null
    renderTree()
    renderInspector()
    renderMeta()
    await refreshList()
    toast('已删除')
  } catch (err) {
    toast(String(err.message || err), true)
  }
}

async function loadBlueprint(id) {
  if (state.bp && state.bp.id !== id) await flushAutoSave()
  try {
    const data = await api('/blueprint?id=' + encodeURIComponent(id))
    state.bp = data.blueprint
    state.nodes = data.nodes
    state.selected = state.nodes[0] ? state.nodes[0].id : null
    const find = $('findInput')
    if (find) find.value = ''
    state.find = { q: '', hits: [], idx: -1 }
    const tag = $('findCount')
    if (tag) tag.textContent = ''
    renderList()
    renderTree()
    renderInspector()
    renderMeta()
    fit()
  } catch (err) {
    toast(String(err.message || err), true)
  }
}

async function refreshList() {
  const data = await api('/blueprints')
  state.list = data.blueprints
  state.workspaces = data.workspaces
  state.levels = data.levels
  renderList()
  if (state.bp) renderMeta()
}

/** 发布预演：先看清会发生什么，再决定按不按发布。 */
async function previewCurrent() {
  if (!state.bp) return
  const box = $('previewBox')
  if (!box) return
  try {
    await flushAutoSave()
    const data = await api('/blueprint/preview?id=' + encodeURIComponent(state.bp.id))
    const c = data.counts || {}
    const head = `将新建 ${c.create || 0} 条 · 更新 ${c.update || 0} 条 · 挂位置 ${c.adopt || 0} 条 · 树边 ${c.links || 0} 条`
    const warn = (data.blockers || []).map((x) => `<div class="meta">⚠ ${esc(x)}</div>`).join('')
    box.innerHTML = `<div class="hint">${head}</div>${warn || '<div class="meta">检查通过，可以发布。</div>'}`
    toast(data.canPublish ? '检查通过，可以发布' : '还有要先处理的事', !data.canPublish)
  } catch (err) {
    box.innerHTML = `<div class="meta">预览失败：${esc(String(err.message || err))}</div>`
  }
}

/** 导出成一份 JSON 文件：结构全带走，记忆引用与发布状态不带走。 */
async function exportCurrent() {
  if (!state.bp) return
  try {
    await flushAutoSave()
    const data = await api('/blueprint/export?id=' + encodeURIComponent(state.bp.id))
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = String(state.bp.title || '蓝图').replace(/[\\/:*?"<>|]+/g, '_') + '.blueprint.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    toast('已导出')
  } catch (err) {
    toast(String(err.message || err), true)
  }
}

/** 导入一份 JSON：建成一张新草稿，父子关系按文件里的 id 重新映射。 */
async function importCurrent(event) {
  const input = event.target
  const picked = input && input.files && input.files[0] ? input.files[0] : null
  if (input) input.value = ''
  if (!picked) return
  try {
    const raw = await picked.text()
    let payload = null
    try {
      payload = JSON.parse(raw)
    } catch {
      throw new Error('这不是有效的 JSON 文件')
    }
    const data = await api('/blueprint/import', { method: 'POST', body: payload })
    await refreshList()
    await loadBlueprint(data.blueprint.id)
    const url = new URL(location.href)
    url.searchParams.set('id', data.blueprint.id)
    history.replaceState(null, '', url)
    toast(`已导入：${data.blueprint.title}`)
  } catch (err) {
    toast(String(err.message || err), true)
  }
}

/** 复制当前这张：节点、层级、顺序都带走；借来的节点在副本里落成普通草稿。 */
async function duplicateCurrent() {
  if (!state.bp) return
  const btn = $('btnDup')
  if (btn) btn.disabled = true
  try {
    await flushAutoSave()
    const data = await api('/blueprint/duplicate', { method: 'POST', body: { id: state.bp.id } })
    await refreshList()
    await loadBlueprint(data.blueprint.id)
    const url = new URL(location.href)
    url.searchParams.set('id', data.blueprint.id)
    history.replaceState(null, '', url)
    toast(`复制好了：${data.blueprint.title}`)
  } catch (err) {
    toast(String(err.message || err), true)
  } finally {
    if (btn) btn.disabled = false
  }
}

/** 删一张草稿：只删草稿与节点，已经发布出去的记忆一条都不动。 */
async function removeBlueprint(id) {
  const item = state.list.find((b) => b.id === id)
  if (!item) return
  if (!confirm(`删除「${item.title}」？\n只删这张草稿；已经发布出去的记忆一条都不会动。`)) return
  try {
    await api('/blueprint?action=delete&id=' + encodeURIComponent(id), { method: 'POST', body: { id } })
    const wasCurrent = state.bp && state.bp.id === id
    await refreshList()
    if (wasCurrent) {
      state.bp = null
      state.nodes = []
      state.selected = null
      state.find = { q: '', hits: [], idx: -1 }
      renderTree()
      renderInspector()
      renderMeta()
      if (state.list[0]) await loadBlueprint(state.list[0].id)
    }
    toast('已删除草稿')
  } catch (err) {
    toast(String(err.message || err), true)
  }
}

async function createBlueprint() {
  const title = prompt('蓝图名字（可以之后改）', '新蓝图')
  if (title === null) return
  const workspace = state.workspaces[0] ? state.workspaces[0].path : ''
  try {
    const data = await api('/blueprints', { method: 'POST', body: { title: title || '未命名蓝图', workspace } })
    await refreshList()
    await loadBlueprint(data.blueprint.id)
    toast('已新建')
  } catch (err) {
    toast(String(err.message || err), true)
  }
}

async function saveMeta() {
  if (!state.bp) return
  const title = document.querySelector('#bpTitle') ? $('bpTitle').value : state.bp.title
  const project = document.querySelector('#bpProject') ? $('bpProject').value : state.bp.project
  const workspace = document.querySelector('#bpWorkspace') ? $('bpWorkspace').value : state.bp.workspace
  try {
    const data = await api('/blueprint?id=' + encodeURIComponent(state.bp.id), {
      method: 'POST',
      body: { title, project, workspace },
    })
    state.bp = data.blueprint
    await refreshList()
    toast('信息已保存')
  } catch (err) {
    toast(String(err.message || err), true)
  }
}

async function publish() {
  if (!state.bp) return
  if (!state.bp.workspace) return toast('先选一个工作区', true)
  await flushAutoSave()
  if (!confirm(`把「${state.bp.title}」发布到 ${state.bp.workspace}？\n发布后这些就会成为真实记忆，AI 立刻能检索到。`)) return
  $('btnPublish').disabled = true
  try {
    const data = await api('/blueprint/publish', { method: 'POST', body: { id: state.bp.id } })
    toast(`已发布 ${data.published} 条（新 ${data.created ?? 0} / 更 ${data.updated ?? 0}）`)
    await refreshList()
    await loadBlueprint(state.bp.id)
    await loadPublishes()
  } catch (err) {
    toast(String(err.message || err), true)
  } finally {
    $('btnPublish').disabled = false
  }
}

/** 回滚到某次发布：树边和正文一起回去；发布之后又改过的条目由服务端跳过。 */
async function rollbackPublish(publishId) {
  if (!state.bp) return
  if (
    !confirm(
      `回滚到这次发布？\n树结构和记忆正文会恢复到发布前的样子；发布之后又改过的条目会跳过，不删除任何记忆。`,
    )
  )
    return
  try {
    const data = await api('/blueprint/rollback', {
      method: 'POST',
      body: { id: state.bp.id, publishId },
    })
    toast(
      `已回滚：树边 ${data.restoredEdges}，正文 ${data.restoredRows}，归档 ${data.archivedRows}，跳过 ${data.skipped}`,
    )
    await refreshList()
    await loadBlueprint(state.bp.id)
    await loadPublishes()
  } catch (err) {
    toast(String(err.message || err), true)
  }
}

/* ---------------- 交互 ---------------- */

let drag = null
stage.addEventListener('pointerdown', (e) => {
  if (e.target.closest('.node') || e.target.closest('.zoomer')) return
  drag = { x: e.clientX, y: e.clientY, ox: state.transform.x, oy: state.transform.y }
  stage.setPointerCapture(e.pointerId)
})
stage.addEventListener('pointermove', (e) => {
  if (!drag) return
  state.transform.x = drag.ox + (e.clientX - drag.x)
  state.transform.y = drag.oy + (e.clientY - drag.y)
  applyTransform()
})
stage.addEventListener('pointerup', () => (drag = null))

/* 把节点拖到另一个节点上 = 换父。落点用画布坐标算，不靠事件目标：
   拖动时指针下面是这个节点自己，elementFromPoint 永远命中它。 */
let nodeDrag = null
let suppressClick = false

function nodeAtPoint(e, exceptId) {
  // 用真实布局盒判定落点：节点高度随正文行数变，算死尺寸会在长节点下沿漏判。
  for (const el of inner.querySelectorAll('.node')) {
    if (el.dataset.id === exceptId) continue
    const r = el.getBoundingClientRect()
    if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
      return state.nodes.find((n) => n.id === el.dataset.id) || null
    }
  }
  return null
}

function clearDropMarks() {
  inner.querySelectorAll('.node.dragging, .node.drop').forEach((el) => el.classList.remove('dragging', 'drop'))
}

inner.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return
  const el = e.target.closest('.node')
  if (!el || e.target.closest('[data-add]')) return
  nodeDrag = { id: el.dataset.id, x: e.clientX, y: e.clientY, moved: false, target: null }
})

window.addEventListener('pointermove', (e) => {
  if (!nodeDrag) return
  if (!nodeDrag.moved) {
    if (Math.hypot(e.clientX - nodeDrag.x, e.clientY - nodeDrag.y) < 5) return
    nodeDrag.moved = true
    const el = inner.querySelector(`.node[data-id="${nodeDrag.id}"]`)
    if (el) el.classList.add('dragging')
  }
  const hit = nodeAtPoint(e, nodeDrag.id)
  const banned = descendantsOf(state.nodes, nodeDrag.id)
  const ok = hit && !banned.has(hit.id) ? hit : null
  if ((nodeDrag.target && nodeDrag.target.id) !== (ok && ok.id)) {
    inner.querySelectorAll('.node.drop').forEach((el) => el.classList.remove('drop'))
    if (ok) {
      const el = inner.querySelector(`.node[data-id="${ok.id}"]`)
      if (el) el.classList.add('drop')
    }
  }
  nodeDrag.target = ok
})

window.addEventListener('pointerup', () => {
  const dragState = nodeDrag
  nodeDrag = null
  if (!dragState || !dragState.moved) return
  suppressClick = true
  setTimeout(() => (suppressClick = false), 0) // 松手时点击事件可能根本没落在画布上，别让它吃掉下一次点击
  clearDropMarks()
  const node = state.nodes.find((n) => n.id === dragState.id)
  if (!node) return
  if (dragState.target && dragState.target.id !== node.parentId) {
    void reparentNode(node, dragState.target.id)
  } else if (dragState.target && dragState.target.id === node.parentId) {
    toast('本来就挂在它下面')
  } else {
    toast('松手时没落在别的节点上，位置没变', true)
  }
})

stage.addEventListener(
  'wheel',
  (e) => {
    if (!state.bp) return
    e.preventDefault()
    const rect = stage.getBoundingClientRect()
    const px = e.clientX - rect.left
    const py = e.clientY - rect.top
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12
    const k = Math.max(0.25, Math.min(2.4, state.transform.k * factor))
    state.transform.x = px - ((px - state.transform.x) * k) / state.transform.k
    state.transform.y = py - ((py - state.transform.y) * k) / state.transform.k
    state.transform.k = k
    applyTransform()
  },
  { passive: false },
)

inner.addEventListener('click', (e) => {
  if (suppressClick) {
    suppressClick = false
    e.stopPropagation()
    return
  }
  const add = e.target.closest('[data-add]')
  if (add) {
    e.stopPropagation()
    const parent = state.nodes.find((n) => n.id === add.dataset.add)
    if (parent) addChild(parent)
    return
  }
  const node = e.target.closest('.node')
  if (node) {
    if (node.dataset.id !== state.selected) void flushAutoSave()
    state.selected = node.dataset.id
    renderTree()
    renderInspector()
  }
})

function fit() {
  if (state.nodes.length === 0) {
    state.transform = { x: 40, y: 40, k: 1 }
    applyTransform()
    return
  }
  const pos = layout(state.nodes)
  const xs = [...pos.values()].map((p) => p.x)
  const ys = [...pos.values()].map((p) => p.y)
  const minX = Math.min(...xs)
  const minY = Math.min(...ys)
  const maxX = Math.max(...xs) + 208
  const maxY = Math.max(...ys) + 62
  const rect = stage.getBoundingClientRect()
  const pad = 60
  const k = Math.max(0.3, Math.min(1.1, Math.min((rect.width - pad * 2) / (maxX - minX || 1), (rect.height - pad * 2) / (maxY - minY || 1))))
  state.transform = { x: pad - minX * k, y: pad - minY * k, k }
  applyTransform()
}

$('zoomIn').addEventListener('click', () => {
  state.transform.k = Math.min(2.4, state.transform.k * 1.15)
  applyTransform()
})
$('zoomOut').addEventListener('click', () => {
  state.transform.k = Math.max(0.25, state.transform.k / 1.15)
  applyTransform()
})
$('zoomFit').addEventListener('click', fit)
$('btnNew').addEventListener('click', createBlueprint)
$('btnSaveMeta').addEventListener('click', saveMeta)
$('btnPublish').addEventListener('click', publish)
$('btnBack').addEventListener('click', () => (location.href = PREFIX + '/app'))
$('findInput').addEventListener('input', refreshFind)
$('findInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault()
    findNext()
  } else if (e.key === 'Escape') {
    e.target.value = ''
    refreshFind()
  }
})
window.addEventListener('keydown', (e) => {
  if (!e.altKey || !state.selected) return
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
  const tag = e.target && e.target.tagName ? String(e.target.tagName).toLowerCase() : ''
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return
  const node = state.nodes.find((n) => n.id === state.selected)
  if (!node) return
  e.preventDefault()
  void shiftNode(node, e.key === 'ArrowUp' ? 'up' : 'down')
})

async function boot() {
  try {
    await refreshList()
    // 从星图点「去蓝图页」会带 ?id=…：直接打开那一张，而不是永远回第一张。
    const want = new URLSearchParams(location.search).get('id')
    const hit = want ? state.list.find((b) => b.id === want) : null
    if (state.list.length > 0) await loadBlueprint(hit ? hit.id : state.list[0].id)
    else {
      $('emptyHint').hidden = false
      renderList()
    }
  } catch (err) {
    toast(String(err.message || err), true)
  }
}

boot()
