/**
 * 人造记忆蓝图 · 编辑器
 *
 * 页面只做三件事：画树、编辑节点、发布。
 * 所有写操作都打到 /api/memory-nebula/blueprint*，和星图共用同一条鉴权/CSRF 链。
 */
import { createBlueprintCanvas } from './blueprint-canvas.js'
import { createBlueprintInspector } from './blueprint-inspector.js'
import { createBlueprintStore } from './blueprint-store.js'
import {
  blueprintWorkspaceLocked,
  createHistory,
  createSaveQueue,
  reconcileSelection,
  resolveBlueprintId,
} from './blueprint-state.js'
import { confirmDialog, openModal, toast as uiToast } from './ui.js'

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
  listQuery: '',
  listStatus: 'all',
  tab: 'content',
  readOnly: false,
}

const store = createBlueprintStore({ api, state })

// [autosave] 保存队列在 api() 之后初始化；这里只留引用。
let saveQueue = null
// pagehide 与 beforeunload 可能连着触发；同一节点的同一份正文只发一次，节点之间互不挤占。
const exitMarks = { node: new Map(), meta: '' }

/** 撤销栈：最多 50 个完整快照，跨节点结构变更也能整棵恢复。 */
const editHistory = createHistory({ limit: 50 })
let lastHistoryKey = ''

function cloneNodes(nodes) {
  return nodes.map((node) => ({ ...node, keywords: Array.isArray(node.keywords) ? [...node.keywords] : [] }))
}

function editSnapshot() {
  return { nodes: cloneNodes(state.nodes), selected: state.selected, view: captureView() }
}

/** 一次落盘之后记一个快照；初始状态由 clearEditHistory 垫底，撤销才有地方可退。 */
function commitEdit() {
  if (state.readOnly || !state.bp) return
  const key = JSON.stringify({ nodes: state.nodes, selected: state.selected })
  if (key === lastHistoryKey) return
  editHistory.push(editSnapshot())
  lastHistoryKey = key
}

function clearEditHistory() {
  editHistory.clear()
  lastHistoryKey = ''
  if (!state.bp) return
  editHistory.push(editSnapshot())
  lastHistoryKey = JSON.stringify({ nodes: state.nodes, selected: state.selected })
}

const $ = (id) => document.getElementById(id)
const stage = $('stage')

const canvas = createBlueprintCanvas({
  root: stage,
  state,
  onSelect(id) {
    state.selected = id
    renderTree()
    renderInspector()
  },
  onBeforeSelect: () => flushAutoSave(),
  onAddChild: (node) => void addChild(node),
  onReparent: (node, parentId) => void reparentNode(node, parentId),
  onToast: (message, isError) => toast(message, isError),
  onChange: () => updateStatus(),
})
const renderTree = canvas.renderTree
const applyTransform = canvas.applyTransform
const centerOn = canvas.centerOn
const captureView = canvas.captureView
const restoreView = canvas.restoreView
const fit = canvas.fit

const inspector = createBlueprintInspector({
  root: $('inspector'),
  store,
  onChange: () => updateStatus(),
})
const renderInspector = inspector.render
const readInspector = inspector.read
const applyInspectorTab = inspector.applyTab
const setInspectorTab = inspector.setTab

store.bind({
  saveNode,
  scheduleAutoSave,
  addChild,
  deleteNode,
  reparentNode,
  shiftNode,
  addPlace,
  gotoPlace,
  searchCandidates,
  loadPublishes,
})

function toast(message, isError = false) {
  uiToast(String(message), { tone: isError ? 'error' : 'info' })
}

/** 窄屏只读：手机上可以看图和发布历史，但不在 360px 里改记忆。 */
function narrow() {
  return !!(window.matchMedia && window.matchMedia('(max-width: 900px)').matches)
}

function ensureWritable() {
  if (state.readOnly || narrow()) {
    toast('窄屏只读：需要编辑请打开更宽的窗口。', true)
    return false
  }
  return true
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
  if (!res.ok) {
    const err = new Error((data && data.error) || `HTTP ${res.status}`)
    err.status = res.status
    // 蓝图冲突要带结构化信息回调用方：只留 message 的话，页面只能报“保存失败”，
    // 没法把“另一处改过”变成可选择的冲突弹窗。
    if (data && data.code) err.code = String(data.code)
    if (data && data.current) err.current = data.current
    throw err
  }
  return data
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
}

/* ---------------- 保存状态 ---------------- */

function renderSaveState(status) {
  const head = $('bpSaveState')
  if (head) {
    if (status.state === 'saving') {
      head.textContent = '保存中…'
      head.dataset.tone = ''
    } else if (status.state === 'pending') {
      head.textContent = '未保存'
      head.dataset.tone = ''
    } else if (status.state === 'saved') {
      const time = status.savedAt
        ? new Date(status.savedAt).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })
        : ''
      head.textContent = '已保存' + (time ? ' ' + time : '')
      head.dataset.tone = 'ok'
    } else if (status.state === 'error') {
      head.innerHTML = '<button type="button" id="bpSaveRetry">保存失败，点此重试</button>'
      head.dataset.tone = 'bad'
      const retry = $('bpSaveRetry')
      if (retry) {
        retry.addEventListener('click', async () => {
          try {
            await saveQueue.retry()
            toast('已保存')
          } catch (err) {
            toast(String(err.message || err), true)
          }
        })
      }
    } else {
      head.textContent = ''
      head.dataset.tone = ''
    }
  }
  const auto = $('autoState')
  if (auto) {
    auto.textContent =
      status.state === 'error'
        ? '保存失败：' + (status.error || '未知错误')
        : status.state === 'saving'
          ? '正在保存…'
          : status.state === 'saved'
            ? '已自动保存'
            : status.state === 'pending'
              ? '正在输入…'
              : ''
    auto.style.color = status.state === 'error' ? 'var(--danger, #ff6b6b)' : ''
  }
}

function applyBlueprintData(data) {
  if (!state.bp || !data || !data.blueprint || data.blueprint.id !== state.bp.id) return false
  state.bp = data.blueprint
  state.nodes = data.nodes
  commitEdit()
  renderTree()
  return true
}

function conflictPreview(value) {
  const text = String(value == null ? '' : value)
  return text.length > 1400 ? text.slice(0, 1400) + '\n…（后面还有 ' + (text.length - 1400) + ' 字）' : text
}

/**
 * 另一处先保存过：把本地未发的版本和服务器当前版本并排给用户看。
 * 关闭弹窗不算选择，抛回原错误——队列会把 pending 留着，宁可暂不落盘，也不替人猜。
 */
async function resolveNodeConflict(payload, meta, err) {
  const server = await store.load(state.bp.id)
  const current = server.nodes.find((node) => node.id === payload.id) || err.current || null
  const choice = await openModal({
    title: '这个节点已被另一处修改',
    body: `<div class="ui-modal-message">你编辑期间，另一处已经保存过这个节点。选择要保留的版本；关闭弹窗会保留本地待发内容，但不会写入。</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;max-height:46vh;overflow:auto;margin-top:12px">
        <div><strong>本地未保存</strong><pre style="white-space:pre-wrap;word-break:break-word;margin:6px 0;padding:8px;border:1px solid var(--line,#3a4a5a);border-radius:6px">${esc(conflictPreview(payload.content))}</pre></div>
        <div><strong>服务器当前</strong><pre style="white-space:pre-wrap;word-break:break-word;margin:6px 0;padding:8px;border:1px solid var(--line,#3a4a5a);border-radius:6px">${esc(conflictPreview(current && current.content))}</pre></div>
      </div>`,
    actions: [
      { label: '用服务器版本（丢弃本地）', value: 'server', primary: true },
      { label: '保留我的（覆盖服务器）', value: 'mine', danger: true },
    ],
  }).result
  if (choice === 'server') {
    // 采用服务器版本：同一节点的后续 pending 也要丢掉，否则下一轮又写回本地旧文。
    saveQueue.drop(meta.key)
    applyBlueprintData(server)
    renderInspector()
    renderMeta()
    toast('已采用服务器版本')
    return server
  }
  if (choice === 'mine') {
    const data = await store.saveNode({
      ...payload,
      expectedUpdatedAt: Number(current && current.updatedAt) || 0,
    })
    if (applyBlueprintData(data)) {
      const next = state.nodes.find((node) => node.id === payload.id)
      saveQueue.rebase(meta.key, Number(next && next.updatedAt) || 0)
    }
    await refreshList().catch(() => {})
    toast('已用本地版本覆盖服务器')
    return data
  }
  throw err
}

/** 保存一笔节点正文；队列负责合并与串行，失败时把 pending 留着等重试。 */
async function persistNode(payload, meta = {}) {
  try {
    const data = await store.saveNode(payload)
    if (!applyBlueprintData(data)) return data
    const next = state.nodes.find((node) => node.id === payload.id)
    // 同一节点连续输入时，后一笔的基准版本要跟上刚回来的新版本；否则会误撞自己的 409。
    if (next && saveQueue && typeof saveQueue.rebase === 'function') {
      saveQueue.rebase(meta.key, Number(next.updatedAt) || 0)
    }
    // 侧栏刷新失败不该把已经落盘的正文标成“保存失败”。
    await refreshList().catch(() => {})
    return data
  } catch (err) {
    if (err && err.status === 409 && err.code === 'BLUEPRINT_CONFLICT') {
      return resolveNodeConflict(payload, meta, err)
    }
    throw err
  }
}

saveQueue = createSaveQueue({ delay: 700, save: persistNode, onStatus: renderSaveState })

/* ---------------- 空态与错误态 ---------------- */

function hideStageNotice() {
  const box = $('emptyHint')
  if (!box) return
  box.hidden = true
  box.classList.remove('error')
  box.innerHTML = ''
}

function showStageNotice({ title, message = '', kind = 'empty', actions = [] }) {
  const box = $('emptyHint')
  if (!box) return
  box.hidden = false
  box.classList.toggle('error', kind === 'error')
  box.innerHTML = `<div class="state-card">
    <div class="state-title">${esc(title)}</div>
    ${message ? `<div class="state-copy">${esc(message)}</div>` : ''}
    <div class="state-actions"></div>
  </div>`
  const actionBox = box.querySelector('.state-actions')
  for (const action of actions) {
    const button = document.createElement('button')
    button.className = 'btn' + (action.primary ? ' primary' : action.ghost === false ? '' : ' ghost')
    button.textContent = action.label
    button.addEventListener('click', () => {
      void action.run()
    })
    actionBox.appendChild(button)
  }
}

/* ---------------- 列表 ---------------- */

function fmtAgo(ts) {
  const value = Number(ts) || 0
  if (!value) return '刚刚'
  const diff = Date.now() - value
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return Math.floor(diff / 60_000) + ' 分钟前'
  if (diff < 86_400_000) return Math.floor(diff / 3_600_000) + ' 小时前'
  if (diff < 7 * 86_400_000) return Math.floor(diff / 86_400_000) + ' 天前'
  const d = new Date(value)
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`
}

/** 左栏列表：搜索标题/项目，按草稿/已发布筛选；选中项始终保留在列表里。 */
let itemMenuFor = null

function closeItemMenu() {
  const menu = $('bpItemMenu')
  if (menu) menu.hidden = true
  itemMenuFor = null
}

function openItemMenu(id, anchor) {
  const menu = $('bpItemMenu')
  if (!menu || !anchor) return
  closeMoreMenu()
  itemMenuFor = id
  menu.hidden = false
  const r = anchor.getBoundingClientRect()
  const width = menu.offsetWidth || 168
  const height = menu.offsetHeight || 0
  let left = Math.max(8, Math.min(window.innerWidth - width - 8, r.right - width))
  let top = r.bottom + 6
  if (height && top + height > window.innerHeight - 8) top = Math.max(8, r.top - height - 6)
  menu.style.left = `${left}px`
  menu.style.top = `${top}px`
}

function renderList() {
  const box = $('bpList')
  if (!box) return
  const query = state.listQuery.trim().toLowerCase()
  const published = state.list.filter((b) => b.status === 'published').length
  const count = $('bpListCount')
  if (count) count.textContent = `${state.list.length} 张蓝图 · ${published} 已发布`
  const shown = state.list.filter((b) => {
    if (state.listStatus !== 'all' && b.status !== state.listStatus) return false
    if (!query) return true
    return String(b.title || '').toLowerCase().includes(query) || String(b.project || '').toLowerCase().includes(query)
  })
  if (state.list.length === 0) {
    box.innerHTML = '<div class="meta">还没有蓝图。新建一张，先写第一句记忆。</div>'
  } else if (shown.length === 0) {
    box.innerHTML = '<div class="meta">没有符合条件的蓝图。清掉搜索或换一个筛选。</div>'
  } else {
    box.innerHTML = shown
      .map(
        (b) => `<button class="item${state.bp && state.bp.id === b.id ? ' active' : ''}" data-id="${esc(b.id)}">
          <span class="more" data-more="${esc(b.id)}" title="更多操作" role="button" tabindex="0" aria-haspopup="menu" aria-label="更多操作：${esc(b.title)}">⋯</span>
          <span class="t">${esc(b.title)}</span>
          <span class="m"><span>${b.nodeCount} 个节点</span>${b.project ? `<span>${esc(b.project)}</span>` : ''}<span>${esc(fmtAgo(b.updatedAt))}</span><span class="pill${b.status === 'published' ? ' pub' : ''}">${b.status === 'published' ? '已发布' : '草稿'}</span></span>
        </button>`,
      )
      .join('')
  }
  for (const el of box.querySelectorAll('.item')) {
    el.addEventListener('click', () => loadBlueprint(el.dataset.id))
    const more = el.querySelector('.more')
    if (more) {
      more.addEventListener('click', (e) => {
        e.stopPropagation()
        openItemMenu(el.dataset.id, more)
      })
      more.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          e.stopPropagation()
          openItemMenu(el.dataset.id, more)
        }
      })
    }
  }
}

/* ---------------- 布局与绘制 ---------------- */

/** 多位置导航：点一下就能跳到同一记忆的另一个位置，不用在图里找。 */
function gotoPlace(id) {
  const node = state.nodes.find((n) => n.id === id)
  if (!node) return
  state.selected = id
  renderTree()
  renderInspector()
  centerOn(node)
}

async function addPlace(node) {
  if (!ensureWritable()) return
  const picker = $('fAddPlace')
  if (!picker) return
  const parentId = picker.value || null
  const before = new Set(state.nodes.map((n) => n.id))
  try {
    const data = await store.adopt(state.bp.id, node.memoryId, parentId)
    state.bp = data.blueprint
    state.nodes = data.nodes
    const created = state.nodes.find((n) => !before.has(n.id))
    state.selected = created ? created.id : node.id
    commitEdit()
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

/** 底栏只报事实：多少节点、选中谁、缩放多少。 */
function updateStatus() {
  const nodes = $('bpStatNodes')
  if (nodes) nodes.textContent = `节点 ${state.nodes.length}`
  const selected = $('bpStatSel')
  if (selected) {
    const node = state.nodes.find((n) => n.id === state.selected)
    selected.textContent = node ? `选中「${node.title || node.content.slice(0, 16)}」` : '未选择'
  }
  const zoom = $('bpStatZoom')
  if (zoom) zoom.textContent = `缩放 ${Math.round(state.transform.k * 100)}%`
  const sub = $('bpRightSub')
  if (sub) {
    const node = state.nodes.find((n) => n.id === state.selected)
    sub.textContent = node ? (node.title || '未命名节点') : '未选择节点'
  }
  const titleEl = $('bpTitle')
  if (titleEl) titleEl.readOnly = state.readOnly || !state.bp
  const lock = $('btnPublish')
  if (lock) lock.disabled = state.readOnly || !state.bp
  const save = $('btnSaveMeta')
  if (save) save.disabled = state.readOnly || !state.bp
  const preview = $('btnPreview')
  if (preview) preview.disabled = !state.bp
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

function renderMeta() {
  const box = $('bpMeta')
  if (!box) return
  const title = $('bpTitle')
  if (!state.bp) {
    if (title) title.value = ''
    box.innerHTML = '<div class="meta">还没有选中蓝图。</div>'
    updateStatus()
    return
  }
  // 顶栏标题是唯一输入口：正在打字时不要被后台刷新抢走光标。
  if (title && document.activeElement !== title && title.value !== state.bp.title) title.value = state.bp.title
  const workspaceLocked = blueprintWorkspaceLocked(state.bp, state.nodes)
  const workspaceKnown = state.workspaces.some((w) => w.path === state.bp.workspace)
  box.innerHTML = `
    <div class="meta">${state.bp.status === 'published' ? '已发布' : '草稿'} · ${state.nodes.length} 个节点 · ${esc(fmtAgo(state.bp.updatedAt))}</div>
    <div class="field"><label for="bpProject">项目</label><input id="bpProject" type="text" value="${esc(state.bp.project || '')}" placeholder="这些记忆归属于哪个项目" /></div>
    <div class="field"><label for="bpWorkspace">发布到工作区</label><select id="bpWorkspace"${workspaceLocked ? ' disabled' : ''}>
      <option value="">（未选择）</option>
      ${
        !workspaceKnown && state.bp.workspace
          ? `<option value="${esc(state.bp.workspace)}" selected>${esc(state.bp.workspace)} · 当前工作区</option>`
          : ''
      }
      ${state.workspaces.map((w) => `<option value="${esc(w.path)}"${state.bp.workspace === w.path ? ' selected' : ''}>${esc(w.title)} · ${w.nodes} 条</option>`).join('')}
    </select></div>
    <div class="hint">${
      workspaceLocked
        ? '这张蓝图已经有记忆写进工作区，工作区锁定；要换库请新建蓝图重新收编。'
        : '发布前都只是草稿；发布后才会写进所选工作区的记忆库。'
    }</div>`
  updateStatus()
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
    const list = await store.candidates(state.bp.id, q, 8)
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
  if (!ensureWritable()) return
  if (!state.bp) return
  const parentId = state.selected || null
  try {
    const data = await store.adopt(state.bp.id, memoryId, parentId)
    state.bp = data.blueprint
    state.nodes = data.nodes
    commitEdit()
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

/** 发布预览：四行计数 + 阻断项 + 提醒；返回 HTML，不写库。 */
function renderPublishPreview(preview = {}) {
  const c = preview.counts || {}
  const blockers = Array.isArray(preview.blockers) ? preview.blockers : []
  const warnings = Array.isArray(preview.warnings) ? preview.warnings : []
  const rows = [
    ['新建记忆', c.create || 0],
    ['更新记忆', c.update || 0],
    ['挂位置', c.adopt || 0],
    ['树边', c.links || 0],
  ]
  return `<div class="publish-preview">
    <div class="publish-counts">${rows
      .map(([label, value]) => `<div class="publish-count"><b>${value}</b><span>${label}</span></div>`)
      .join('')}</div>
    ${
      blockers.length
        ? `<div class="publish-blockers"><div class="publish-sub">先处理这些</div>${blockers
            .map((x) => `<div class="meta">⚠ ${esc(x)}</div>`)
            .join('')}</div>`
        : '<div class="meta publish-ok">检查通过，可以发布。</div>'
    }
    ${
      warnings.length
        ? `<div class="publish-warnings"><div class="publish-sub">提醒</div>${warnings
            .map((x) => `<div class="meta">· ${esc(x)}</div>`)
            .join('')}</div>`
        : '<div class="meta">回滚只回滚蓝图写入的行，不恢复 memory_links；发布后改过的行会跳过。</div>'
    }
    <div class="meta publish-revision">${
      preview.revision
        ? `这次预演的版本是 ${esc(preview.revision)}。真发布时会再核对一次：草稿若在期间改过，会先拦下并重新预演，不会重复建记忆。`
        : '这次预览没有带版本标记，请关掉重新打开发布预览。'
    }</div>
  </div>`
}

/** 发布历史时间线：最近 20 次，带写入计数与可回滚按钮。 */
function renderPublishTimeline(publishes = []) {
  if (!publishes.length) return '<div class="meta publish-empty">还没发布过。这张蓝图发布后会在这里留一条记录。</div>'
  return `<div class="publish-timeline-head"><span>发布历史</span><span>最近 ${publishes.length} 次</span></div>
    <div class="publish-timeline-list">${publishes
      .map((p) => {
        const who = p.operator || p.actor || p.publisher || ''
        return `<div class="publish-entry">
          <div class="publish-entry-main">
            <div class="publish-entry-time">${esc(fmtWhen(p.publishedAt))}${who ? ' · ' + esc(who) : ''}</div>
            <div class="publish-entry-nums">写 ${p.written || 0} 条（新 ${p.created || 0} / 更 ${p.updated || 0}） · 挂位置 ${p.linked || 0}</div>
          </div>
          ${
            p.canRollback
              ? `<button type="button" class="btn ghost" data-rollback="${esc(p.id)}">回滚</button>`
              : '<span class="meta">不可回滚</span>'
          }
        </div>`
      })
      .join('')}</div>`
}

async function loadPublishes() {
  if (!state.bp) return
  const box = $('publishTimeline')
  if (!box) return
  try {
    const data = await store.listPublishes(state.bp.id, 20)
    const list = data.publishes || []
    box.innerHTML = renderPublishTimeline(list)
    box.querySelectorAll('[data-rollback]').forEach((btn) => {
      btn.addEventListener('click', () => void rollbackPublish(btn.dataset.rollback))
    })
  } catch (err) {
    box.innerHTML = `<div class="meta">发布历史读不到：${esc(String(err?.message || err))}</div>`
  }
}

/* ---------------- 检查器 ---------------- */

async function reparentNode(node, parentId) {
  if (!ensureWritable()) return
  try {
    await flushAutoSave()
    const data = await store.saveNode({ blueprintId: state.bp.id, id: node.id, parentId: parentId || null })
    state.bp = data.blueprint
    state.nodes = data.nodes
    commitEdit()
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

/** 同层排序：服务端把整层重排成 0..n-1，顺手消掉并列 ord。 */
async function shiftNode(node, direction) {
  if (!ensureWritable()) return
  try {
    await flushAutoSave()
    const data = await store.reorder(state.bp.id, node.id, direction)
    state.bp = data.blueprint
    state.nodes = data.nodes
    commitEdit()
    renderTree()
    renderInspector()
    renderMeta()
    await refreshList()
    toast(data.moved ? (direction === 'up' ? '已上移' : '已下移') : data.reason || '位置没变')
  } catch (err) {
    toast(String(err.message || err), true)
  }
}

/* ---------------- 撤销 / 重做 ---------------- */

async function applyHistorySnapshot(snapshot, label) {
  const data = await store.restore(state.bp.id, snapshot.nodes)
  const previous = state.nodes
  state.bp = data.blueprint || state.bp
  state.nodes = data.nodes || []
  state.selected = snapshot.selected && state.nodes.some((n) => n.id === snapshot.selected)
    ? snapshot.selected
    : reconcileSelection(previous, state.nodes, snapshot.selected)
  renderTree()
  restoreView(snapshot.view)
  renderInspector()
  renderMeta()
  await refreshList()
  const head = $('bpSaveState')
  if (head) {
    head.textContent = label
    head.dataset.tone = 'ok'
  }
  toast(label)
}

async function undo() {
  if (!ensureWritable() || !state.bp) return
  await flushAutoSave()
  const snapshot = editHistory.undo()
  if (!snapshot) {
    toast('没有可撤销的操作')
    return
  }
  try {
    await applyHistorySnapshot(snapshot, '已撤销')
    lastHistoryKey = JSON.stringify({ nodes: state.nodes, selected: state.selected })
  } catch (err) {
    editHistory.redo()
    toast('撤销失败：' + String(err.message || err), true)
  }
}

async function redo() {
  if (!ensureWritable() || !state.bp) return
  await flushAutoSave()
  const snapshot = editHistory.redo()
  if (!snapshot) {
    toast('没有可重做的操作')
    return
  }
  try {
    await applyHistorySnapshot(snapshot, '已重做')
    lastHistoryKey = JSON.stringify({ nodes: state.nodes, selected: state.selected })
  } catch (err) {
    editHistory.undo()
    toast('重做失败：' + String(err.message || err), true)
  }
}

/* ---------------- 动作 ---------------- */

async function saveNode(node) {
  if (!ensureWritable()) return
  try {
    const payload = readInspector(node)
    saveQueue.push(payload, 'node:' + node.id)
    await saveQueue.flush()
    renderInspector()
    renderMeta()
    toast('已保存')
  } catch (err) {
    toast(String(err.message || err), true)
  }
}

/* ---------------- 自动保存 ---------------- */

function scheduleAutoSave(node) {
  if (state.readOnly || narrow()) return
  if (!node || !state.bp || node.id !== state.selected) return
  const payload = readInspector(node)
  if (!String(payload.content || '').trim()) {
    // 空正文服务端会拒；不弹 toast 打断打字，只在检查器里说一句。
    renderSaveState({ state: 'idle', savedAt: 0 })
    const el = $('autoState')
    if (el) {
      el.textContent = '正文还空着，暂不自动保存'
      el.style.color = 'var(--danger, #ff6b6b)'
    }
    return
  }
  // 一个节点的连续输入只记一次起点，Ctrl+Z 才能一把退回编辑前，而不是退一个字符。
  saveQueue.push(payload, 'node:' + node.id)
}

/** 切节点/蓝图/发布前，把还没到点的那一笔立刻发出去——不等防抖，也不悄悄丢。 */
function flushAutoSave() {
  return saveQueue.flush()
}

/** 关闭前补发：优先 sendBeacon，失败退到 keepalive fetch。 */
function exitMark(mark, key) {
  return mark === 'meta' ? exitMarks.meta : exitMarks.node.get(String(key))
}

function setExitMark(mark, key, body) {
  if (mark === 'meta') exitMarks.meta = body
  else exitMarks.node.set(String(key), body)
}

function postExitJson(url, payload, mark, key = '') {
  const body = JSON.stringify(payload)
  if (!body || body === exitMark(mark, key)) return true
  try {
    if (typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([body], { type: 'application/json' })
      if (navigator.sendBeacon(url, blob)) {
        setExitMark(mark, key, body)
        return true
      }
    }
  } catch {
    // sendBeacon 被策略禁用时继续走 keepalive fetch。
  }
  try {
    void fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => {})
    setExitMark(mark, key, body)
    return true
  } catch {
    return false
  }
}

/** 顶栏标题/项目/工作区改过但还没点“保存信息”时，关闭前也要带走。 */
function exitMetaPayload() {
  if (!state.bp) return null
  const titleEl = $('bpTitle')
  const title = String(titleEl ? titleEl.value : state.bp.title).trim()
  if (!title) return null
  const project = document.querySelector('#bpProject') ? $('bpProject').value : state.bp.project || ''
  const workspace = document.querySelector('#bpWorkspace') ? $('bpWorkspace').value : state.bp.workspace || ''
  if (title === state.bp.title && project === (state.bp.project || '') && workspace === (state.bp.workspace || '')) return null
  return { title, project, workspace }
}

/**
 * 页面被切走/关闭时的最后一道兜底。
 *
 * 防抖计时器会被浏览器直接销毁，普通 fetch 也常常来不及完成；这里把队列里
 * 所有待发节点（含飞行中的一批）逐条走 sendBeacon（自带 cookie，且不阻塞卸载），
 * 失败再退到 keepalive fetch。只发当前选中节点会漏掉刚切走的那一个，所以必须
 * 按队列发全。服务端是幂等 upsert，重复发送不会多写一行。
 */
function saveOnExit() {
  if (state.readOnly || narrow() || !state.bp) return false
  // 元信息不走保存队列，不能因为队列干净就提前返回；否则只改标题再关闭会丢。
  const queued = saveQueue && saveQueue.status().unsaved
  const entries = queued && typeof saveQueue.pendingEntries === 'function' ? saveQueue.pendingEntries() : []
  let sent = false
  for (const entry of entries) {
    const payload = entry.payload
    const nodeId = payload && payload.id
    if (!nodeId || !String(payload.content || '').trim()) continue
    sent = postExitJson(PREFIX + '/blueprint/node', payload, 'node', nodeId) || sent
  }
  const meta = exitMetaPayload()
  if (meta) sent = postExitJson(PREFIX + '/blueprint?id=' + encodeURIComponent(state.bp.id), meta, 'meta') || sent
  return sent
}

function bindExitGuards() {
  window.addEventListener('pagehide', saveOnExit)
  // 有些宿主直接销毁 iframe，不派发 pagehide；beforeunload 作为同源兜底。
  window.addEventListener('beforeunload', saveOnExit)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden') return
    // 标签页切走时页面还活着，先给普通队列一次落盘机会；再补 beacon。
    void flushAutoSave().catch(() => {})
    saveOnExit()
  })
  window.addEventListener('online', () => {
    if (!saveQueue || !saveQueue.status().unsaved) return
    void saveQueue.retry().catch((err) => toast('恢复联网后重试保存失败：' + String(err.message || err), true))
  })
}

async function addChild(parent) {
  if (!ensureWritable()) return
  try {
    await flushAutoSave()
    const before = new Set(state.nodes.map((n) => n.id))
    const data = await store.saveNode({
      blueprintId: state.bp.id,
      parentId: parent.id,
      title: '新想法',
      content: '在这里写这条记忆要记住的内容。',
      level: 'fact',
      importance: 2,
      project: parent.project || state.bp.project || '',
      keywords: [],
    })
    state.bp = data.blueprint || state.bp
    state.nodes = data.nodes
    // 按“新出现的 id”认领，不按标题：连点两次都叫「新想法」时标题不唯一。
    const created = data.nodes.find((n) => !before.has(n.id) && n.parentId === parent.id)
    state.selected = created ? created.id : parent.id
    commitEdit()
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
  if (!ensureWritable()) return
  const yes = await confirmDialog({
    title: '删除节点',
    message: `删除「${node.title}」？\n子节点会上提一层，不会跟着消失。`,
    confirmText: '删除',
    danger: true,
  })
  if (!yes) return
  try {
    await flushAutoSave()
    const previous = state.nodes
    const wasSelected = state.selected === node.id
    const data = await store.deleteNode(state.bp.id, node.id)
    state.bp = data.blueprint || state.bp
    state.nodes = data.nodes
    state.selected = wasSelected ? reconcileSelection(previous, data.nodes, node.parentId) : reconcileSelection(previous, data.nodes, state.selected)
    commitEdit()
    renderTree()
    renderInspector()
    renderMeta()
    await refreshList()
    toast('已删除')
  } catch (err) {
    toast(String(err.message || err), true)
  }
}

async function loadBlueprint(id, { preserveView = false, preserveSelection = false } = {}) {
  if (state.bp && state.bp.id !== id) {
    try {
      await flushAutoSave()
    } catch (err) {
      toast('还有一笔没保存成功，先处理再切换：' + String(err.message || err), true)
      return
    }
  }
  const previousNodes = state.nodes
  const previousSelected = state.selected
  const sameBlueprint = Boolean(state.bp && state.bp.id === id)
  const view = preserveView ? captureView() : null

  try {
    const data = await store.load(id)
    state.bp = data.blueprint
    state.nodes = data.nodes
    state.selected = preserveSelection
      ? reconcileSelection(previousNodes, data.nodes, previousSelected)
      : sameBlueprint && previousSelected && data.nodes.some((n) => n.id === previousSelected)
        ? previousSelected
        : data.nodes[0]
          ? data.nodes[0].id
          : null

    const find = $('findInput')
    if (find) find.value = ''
    state.find = { q: '', hits: [], idx: -1 }
    const tag = $('findCount')
    if (tag) tag.textContent = ''

    hideStageNotice()
    renderList()
    renderTree()
    renderInspector()
    renderMeta()
    if (view) restoreView(view)
    else if (!preserveView) fit()
    clearEditHistory()
    // 地址栏跟着当前蓝图走：刷新、复制链接、从星图跳回来都落到同一张。
    const url = new URL(location.href)
    url.searchParams.set('id', id)
    history.replaceState(null, '', url)
  } catch (err) {
    state.bp = null
    state.nodes = []
    state.selected = null
    renderList()
    renderTree()
    renderInspector()
    renderMeta()
    showStageNotice({
      kind: 'error',
      title: '打不开这张蓝图',
      message: String(err.message || err),
      actions: [
        { label: '重试', primary: true, run: () => loadBlueprint(id) },
        ...(state.list[0] && state.list[0].id !== id
          ? [{ label: '打开最近一张', run: () => loadBlueprint(state.list[0].id) }]
          : []),
      ],
    })
  }
}

async function refreshList() {
  const data = await store.list()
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
    const data = await store.preview(state.bp.id)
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
async function exportCurrent(id = state.bp?.id) {
  const source = state.list.find((b) => b.id === id) || (state.bp && state.bp.id === id ? state.bp : null)
  if (!source) return
  try {
    if (state.bp && state.bp.id === id) await flushAutoSave()
    const data = await store.exportOne(id)
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = String(source.title || '蓝图').replace(/[\\/:*?"<>|]+/g, '_') + '.blueprint.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    toast('已导出')
  } catch (err) {
    toast(String(err.message || err), true)
  }
}

/** 导入一份 JSON：建成一张新草稿，父子关系按文件里的 id 重新映射。 */
async function importCurrent(event) {
  if (!ensureWritable()) return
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
    const data = await store.importOne(payload)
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
async function duplicateCurrent(id = state.bp?.id) {
  if (!ensureWritable()) return
  const source = state.list.find((b) => b.id === id) || (state.bp && state.bp.id === id ? state.bp : null)
  if (!source) return
  const btn = $('btnDup')
  if (btn) btn.disabled = true
  try {
    await flushAutoSave()
    const data = await store.duplicate(source.id)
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

/** 删一张草稿只是移到回收站：节点与发布历史都留着，已经发布出去的记忆一条都不动。 */
async function removeBlueprint(id) {
  if (!ensureWritable()) return
  const item = state.list.find((b) => b.id === id)
  if (!item) return
  const yes = await confirmDialog({
    title: '移到回收站',
    message: `把「${item.title}」移到回收站？\n节点和发布历史会保留，可以去「最近删除」里恢复；已经发布出去的记忆一条都不会动。`,
    confirmText: '移到回收站',
    danger: true,
  })
  if (!yes) return
  try {
    await store.remove(id)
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
    await refreshTrashBadge()
    toast('已移到回收站，可在「最近删除」里找回')
  } catch (err) {
    toast(String(err.message || err), true)
  }
}

function setTrashBadge(count) {
  const badge = $('bpTrashCount')
  const button = $('btnTrash')
  const n = Math.max(0, Number(count) || 0)
  if (badge) {
    badge.textContent = n > 99 ? '99+' : String(n)
    badge.hidden = n === 0
  }
  if (button) button.title = n ? `最近删除（${n} 张）` : '最近删除'
}

async function refreshTrashBadge() {
  try {
    setTrashBadge((await store.trash()).length)
  } catch {
    // 回收站计数只是提示；读失败不打断主列表。
  }
}

function trashListHtml(rows) {
  if (!rows.length) {
    return `<div class="trash-empty"><strong>回收站是空的</strong><span>删除的蓝图会先放在这里，随时可以恢复。</span></div>`
  }
  const canWrite = !state.readOnly && !narrow()
  const items = rows
    .map(
      (item) => `<li class="trash-item" data-trash-id="${esc(item.id)}">
        <div class="trash-main">
          <strong class="trash-title">${esc(item.title || '未命名蓝图')}</strong>
          <span class="trash-meta">${esc(item.project || '未归属项目')} · ${Number(item.nodeCount) || 0} 个节点 · ${esc(fmtAgo(item.deletedAt))}删除</span>
        </div>
        <div class="trash-actions">
          <button type="button" class="btn compact" data-trash-act="restore"${canWrite ? '' : ' disabled'}>恢复</button>
          <button type="button" class="btn danger compact" data-trash-act="purge"${canWrite ? '' : ' disabled'}>永久删除</button>
        </div>
      </li>`,
    )
    .join('')
  return `<p class="trash-intro">删除只会把蓝图移到这里；草稿节点和发布历史都还在，恢复后原样回来。已发布出去的记忆不会被删除。</p>
    <ul class="trash-list" role="list">${items}</ul>`
}

/** 最近删除：恢复不重建节点，永久删除才真的清掉 sidecar 里的草稿。 */
async function openTrash() {
  let rows = []
  try {
    rows = await store.trash()
  } catch (err) {
    toast('回收站读取失败：' + String(err.message || err), true)
    return
  }
  const box = document.createElement('div')
  box.className = 'trash-panel'
  const paint = () => {
    box.innerHTML = trashListHtml(rows)
    setTrashBadge(rows.length)
  }
  box.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-trash-act]')
    const holder = button && button.closest('[data-trash-id]')
    if (!button || !holder || button.disabled) return
    if (!ensureWritable()) return
    const id = holder.dataset.trashId
    const item = rows.find((row) => row.id === id)
    if (!item) return
    const act = button.dataset.trashAct
    if (act === 'restore') {
      button.disabled = true
      try {
        await store.restoreTrash(id)
      } catch (err) {
        button.disabled = false
        toast('恢复失败：' + String(err.message || err), true)
        return
      }
      rows = rows.filter((row) => row.id !== id)
      paint()
      toast(`已恢复「${item.title}」`)
      try {
        await refreshList()
      } catch (err) {
        // 恢复已经成功，列表刷新失败不能反过来报“恢复失败”。
        toast('已恢复，但列表刷新失败：' + String(err.message || err), true)
      }
      return
    }
    if (act === 'purge') {
      const yes = await confirmDialog({
        title: '永久删除蓝图',
        message: `永久删除「${item.title}」？\n这次会真的清掉这张草稿的 ${Number(item.nodeCount) || 0} 个节点和发布历史，之后无法恢复。已经发布出去的记忆不会被删除，但这张图写下的树边会一并清掉。`,
        confirmText: '永久删除',
        danger: true,
      })
      if (!yes) {
        // confirmDialog 会顶掉回收站弹窗；取消也要把列表还回来，不能让用户重点一次入口。
        void openTrash()
        return
      }
      button.disabled = true
      try {
        await store.purgeTrash(id)
        rows = rows.filter((row) => row.id !== id)
        paint()
        toast('已永久删除')
      } catch (err) {
        toast('永久删除失败：' + String(err.message || err), true)
      }
      // 确认框替换了回收站弹窗：无论成功失败都回到列表，成功时只剩别的条目，失败时原样还在。
      void openTrash()
    }
  })
  paint()
  openModal({
    title: '最近删除',
    body: box,
    className: 'bp-trash-dialog',
    actions: [{ label: '关闭', value: false, ghost: true }],
  })
}

async function createBlueprint() {
  if (!ensureWritable()) return
  const noWorkspace = state.workspaces.length === 0
  const form = document.createElement('div')
  form.className = 'ui-form'
  form.innerHTML = `
    <div class="field"><label for="createTitle">蓝图名称</label><input id="createTitle" type="text" maxlength="200" value="未命名蓝图" autocomplete="off" /></div>
    <div class="field">
      <label id="createTemplateLabel">从哪开始</label>
      <div class="tpl-grid" id="createTemplates" role="radiogroup" aria-labelledby="createTemplateLabel">
        <div class="meta">正在读取模板…</div>
      </div>
    </div>
    <div class="field"><label for="createProject" id="createProjectLabel">项目（可选）</label><input id="createProject" type="text" maxlength="80" placeholder="这些记忆归属于哪个项目" autocomplete="off" /></div>
    <div class="field"><label for="createWorkspace">发布到工作区</label>
      <select id="createWorkspace">
        ${state.workspaces.map((w) => `<option value="${esc(w.path)}">${esc(w.title)} · ${w.nodes} 条</option>`).join('')}
      </select>
    </div>
    <div class="field import-field" id="createImport" hidden>
      <label for="importSearch" id="importLabel">挑记忆</label>
      <input id="importSearch" type="search" maxlength="100" placeholder="搜标题或正文，至少一个字" autocomplete="off" />
      <div class="meta" id="importState">输入关键词开始搜索。</div>
      <div class="import-list" id="importList" role="listbox" aria-multiselectable="true"></div>
    </div>
    <div class="meta" id="createError"></div>
    <div class="meta" id="createHint"></div>
  `
  const templateBox = form.querySelector('#createTemplates')
  const projectInput = form.querySelector('#createProject')
  const error = form.querySelector('#createError')
  const hint = form.querySelector('#createHint')
  const projectLabel = form.querySelector('#createProjectLabel')
  const workspaceSelect = form.querySelector('#createWorkspace')
  const importField = form.querySelector('#createImport')
  const importSearch = form.querySelector('#importSearch')
  const importState = form.querySelector('#importState')
  const importList = form.querySelector('#importList')
  const importLabel = form.querySelector('#importLabel')
  const picked = new Map()
  let importSeq = 0
  let importTimer = null
  let templates = []
  let template = 'blank'
  let modal = null

  function paintTemplates() {
    if (templates.length === 0) {
      templateBox.innerHTML = '<div class="meta">正在读取模板…</div>'
      return
    }
    templateBox.innerHTML = templates
      .map(
        (t) => `<button type="button" class="tpl-card${t.id === template ? ' on' : ''}" role="radio" aria-checked="${t.id === template}" data-template="${esc(t.id)}">
          <span class="tpl-name">${esc(t.name)}</span>
          <span class="tpl-desc">${esc(t.description)}</span>
          <span class="tpl-count">${t.nodeCount ? t.nodeCount + ' 个节点' : '从记忆库挑'}</span>
        </button>`,
      )
      .join('')
  }

  let importHits = new Map()

  function paintImportHits() {
    if (importHits.size === 0) {
      importList.innerHTML = ''
      return
    }
    importList.innerHTML = [...importHits.values()]
      .map((hit) => {
        const on = picked.has(hit.id)
        return `<button type="button" class="import-hit${on ? ' on' : ''}" role="option" aria-selected="${on}" data-memory-id="${esc(hit.id)}">
          <span class="ih-main">
            <span class="ih-title">${esc(hit.title || '未命名记忆')}</span>
            <span class="ih-snippet">${esc(hit.snippet || '（没有正文）')}</span>
          </span>
          <span class="ih-meta">${esc(hit.level)} · 重要度 ${Number(hit.importance) || 1}</span>
          <span class="ih-check" aria-hidden="true">✓</span>
        </button>`
      })
      .join('')
  }

  function updatePickedLabel() {
    importLabel.textContent = picked.size ? `挑记忆（已选 ${picked.size} 条）` : '挑记忆'
    for (const item of importList.querySelectorAll('[data-memory-id]')) {
      const on = picked.has(item.dataset.memoryId)
      item.classList.toggle('on', on)
      item.setAttribute('aria-selected', String(on))
    }
    updateCreateState()
  }

  async function runImportSearch() {
    const query = importSearch.value.trim()
    const workspace = workspaceSelect.value
    if (!workspace) {
      importState.textContent = '还没有工作区：先去星图侧栏选一个记忆工作区。'
      importList.innerHTML = ''
      return
    }
    if (!query) {
      importState.textContent = '输入关键词开始搜索。'
      importList.innerHTML = ''
      return
    }
    const seq = ++importSeq
    importState.textContent = '搜索中…'
    try {
      const hits = await store.candidatesInWorkspace(workspace, query, 12)
      if (seq !== importSeq) return
      importHits = new Map(hits.map((hit) => [hit.id, hit]))
      paintImportHits()
      importState.textContent = hits.length ? `找到 ${hits.length} 条，点一条收编。` : '没有匹配的记忆，换个词试试。'
    } catch (err) {
      if (seq !== importSeq) return
      importHits = new Map()
      importList.innerHTML = ''
      importState.textContent = String(err.message || err)
    }
  }

  function scheduleImportSearch() {
    clearTimeout(importTimer)
    const query = importSearch.value.trim()
    if (!query) {
      importSeq += 1
      importHits = new Map()
      importList.innerHTML = ''
      importState.textContent = '输入关键词开始搜索。'
      return
    }
    importState.textContent = '搜索中…'
    importTimer = setTimeout(() => void runImportSearch(), 220)
  }

  function updateCreateState() {
    const needsProject = template === 'project-profile' || template === 'from-memory'
    const needsMemories = template === 'from-memory'
    const lacksProject = needsProject && !projectInput.value.trim()
    const lacksMemories = needsMemories && picked.size === 0
    const button = modal?.dialog?.querySelector('.ui-modal-actions .primary')
    if (button) button.disabled = noWorkspace || lacksProject || lacksMemories
    projectLabel.textContent = needsProject ? '项目（必填）' : '项目（可选）'
    projectInput.placeholder = '这些记忆归属于哪个项目'
    importField.hidden = !needsMemories
    if (noWorkspace) hint.textContent = '还没有可发布的工作区：先去星图侧栏选一个记忆工作区。'
    else if (lacksProject) hint.textContent = needsMemories ? '从记忆库导入需要项目名：先填项目，再挑记忆。' : '项目画像需要项目名：先填项目，再创建。'
    else if (lacksMemories) hint.textContent = '至少挑一条记忆：搜索后点一下结果，可以多选。'
    else if (needsMemories) hint.textContent = `已选 ${picked.size} 条；创建后它们只借正文，发布时只补树边。`
    else hint.textContent = '模板会一次建好根节点和子节点；创建后还能改。'
  }

  templateBox.addEventListener('click', (event) => {
    const card = event.target.closest('[data-template]')
    if (!card || card.disabled) return
    template = card.dataset.template
    for (const item of templateBox.querySelectorAll('[data-template]')) {
      const on = item === card
      item.classList.toggle('on', on)
      item.setAttribute('aria-checked', String(on))
      item.tabIndex = on ? 0 : -1
    }
    updateCreateState()
    if (template === 'from-memory') importSearch.focus()
  })
  projectInput.addEventListener('input', updateCreateState)
  importSearch.addEventListener('input', scheduleImportSearch)
  importList.addEventListener('click', (event) => {
    const hit = event.target.closest('[data-memory-id]')
    if (!hit) return
    const id = hit.dataset.memoryId
    if (picked.has(id)) picked.delete(id)
    else if (importHits.has(id)) picked.set(id, importHits.get(id).title || '')
    updatePickedLabel()
  })
  workspaceSelect.addEventListener('change', () => {
    picked.clear()
    importHits = new Map()
    importList.innerHTML = ''
    updatePickedLabel()
    if (template === 'from-memory') scheduleImportSearch()
  })

  modal = openModal({
    title: '新建蓝图',
    body: form,
    actions: [
      { label: '取消', value: null, ghost: true },
      {
        label: '创建',
        value: 'create',
        primary: true,
        disabled: noWorkspace,
        onClick: async ({ close }) => {
          const title = form.querySelector('#createTitle').value.trim()
          const project = projectInput.value.trim()
          if (!title) {
            error.textContent = '名称不能为空'
            form.querySelector('#createTitle').focus()
            return false
          }
          if ((template === 'project-profile' || template === 'from-memory') && !project) {
            error.textContent =
              template === 'from-memory'
                ? '从记忆库导入需要项目名：先填项目，再挑记忆。'
                : '项目画像需要项目名：先填项目，再创建。'
            projectInput.focus()
            return false
          }
          if (template === 'from-memory' && picked.size === 0) {
            error.textContent = '至少挑一条记忆：搜索后点一下结果，可以多选。'
            importSearch.focus()
            return false
          }
          const button = modal.dialog.querySelector('.ui-modal-actions .primary')
          button.disabled = true
          button.textContent = '创建中…'
          error.textContent = ''
          try {
            const data = await store.create({
              template,
              title,
              project,
              workspace: workspaceSelect.value,
              ...(template === 'from-memory' ? { memoryIds: [...picked.keys()] } : {}),
            })
            const skipped = Array.isArray(data.skipped) ? data.skipped : []
            close(null)
            toast(
              skipped.length
                ? `已新建：${data.blueprint.title}；跳过 ${skipped.length} 条（未找到或已归档）`
                : `已新建：${data.blueprint.title}`,
            )
            await refreshList()
            await loadBlueprint(data.blueprint.id)
            const root = data.nodes.find((node) => !node.parentId)
            if (root && state.bp?.id === data.blueprint.id) {
              state.selected = root.id
              renderTree()
              renderInspector()
              centerOn(root)
            }
            const titleInput = $('bpTitle')
            if (titleInput) titleInput.focus()
          } catch (err) {
            error.textContent = String(err.message || err)
            toast(String(err.message || err), true)
            if (button.isConnected) {
              button.disabled = false
              button.textContent = '创建'
            }
          }
          return false
        },
      },
    ],
  })
  updateCreateState()
  void (async () => {
    try {
      templates = await store.templates()
      paintTemplates()
      updateCreateState()
    } catch (err) {
      templateBox.innerHTML = '<div class="meta">模板读取失败，先用空白蓝图。</div>'
      updateCreateState()
      error.textContent = String(err.message || err)
    }
  })()
  await modal.result
}

async function saveMeta({ quiet = false } = {}) {
  if (!state.bp || state.readOnly || narrow()) return false
  const titleEl = $('bpTitle')
  const title = String(titleEl ? titleEl.value : state.bp.title).trim()
  if (!title) {
    toast('蓝图名称不能为空', true)
    titleEl?.focus()
    return false
  }
  const project = document.querySelector('#bpProject') ? $('bpProject').value : state.bp.project
  const workspace = document.querySelector('#bpWorkspace') ? $('bpWorkspace').value : state.bp.workspace
  try {
    const data = await store.updateMeta(state.bp.id, { title, project, workspace })
    state.bp = data.blueprint
    await refreshList()
    if (!quiet) toast('信息已保存')
    return true
  } catch (err) {
    toast(String(err.message || err), true)
    return false
  }
}

/** 发布预览模态：计数、阻断项、提醒；有阻断项时只给“去修复”。 */
function openPublishDialog(preview = {}) {
  const dialog = $('publishDialog')
  if (!dialog) return
  state.publishPreview = preview
  const body = $('publishDialogBody')
  if (body) body.innerHTML = renderPublishPreview(preview)
  const blockers = Array.isArray(preview.blockers) ? preview.blockers : []
  const confirm = $('btnPublishConfirm')
  if (confirm) {
    confirm.disabled = blockers.length > 0 || preview.canPublish === false || !preview.revision
    confirm.textContent = '确认发布'
  }
  const cancel = dialog.querySelector('.ui-modal-actions [data-publish-close]')
  if (cancel) cancel.textContent = blockers.length ? '去修复' : '取消'
  dialog.querySelectorAll('[data-publish-close]').forEach((btn) => {
    btn.onclick = () => dialog.close()
  })
  dialog.oncancel = () => {}
  if (confirm) confirm.onclick = () => void confirmPublish()
  if (!dialog.open) dialog.showModal()
  ;(blockers.length ? cancel : confirm)?.focus()
}

function closePublishDialog() {
  const dialog = $('publishDialog')
  if (dialog?.open) dialog.close()
  state.publishPreview = null
}

async function confirmPublish() {
  if (!state.bp) return
  const dialog = $('publishDialog')
  const confirm = $('btnPublishConfirm')
  const id = state.bp.id
  const revision = state.publishPreview?.revision
  if (!revision) {
    toast('这次预览没有版本标记，正在重新预演…')
    if (confirm) confirm.disabled = false
    await publish()
    return
  }
  if (confirm) {
    confirm.disabled = true
    confirm.textContent = '发布中…'
  }
  try {
    const data = await store.publish(id, revision)
    closePublishDialog()
    toast(`已发布 ${data.published} 条（新 ${data.created ?? 0} / 更 ${data.updated ?? 0}）`)
    await refreshList()
    await loadBlueprint(id, { preserveView: true, preserveSelection: true })
    await loadPublishes()
  } catch (err) {
    if (err?.code === 'BLUEPRINT_STALE') {
      try {
        const preview = await store.previewPublish(id)
        openPublishDialog(preview)
        toast('蓝图在预演后改过了，已按最新内容重新预演；确认后再发布。', true)
      } catch (refreshErr) {
        closePublishDialog()
        toast('蓝图在预演后改过了，重新预演也失败了：' + String(refreshErr.message || refreshErr), true)
      }
      return
    }
    const body = $('publishDialogBody')
    if (body) {
      body.insertAdjacentHTML(
        'beforeend',
        `<div class="publish-error">发布失败：${esc(String(err.message || err))}</div>`,
      )
    }
    toast(String(err.message || err), true)
    if (confirm) {
      confirm.disabled = false
      confirm.textContent = '确认发布'
    }
  }
}

async function publish() {
  if (!state.bp) return
  if (state.readOnly) return toast('窄屏只读：需要编辑请打开更宽的窗口。', true)
  try {
    await flushAutoSave()
  } catch (err) {
    return toast('还有一笔没保存成功，先处理再发布：' + String(err.message || err), true)
  }
  // 顶栏标题是即时输入，发布前必须先落盘，否则发布出去的是旧名字。
  if (!(await saveMeta({ quiet: true }))) return
  if (!state.bp.workspace) return toast('先选一个工作区', true)
  try {
    const preview = await store.previewPublish(state.bp.id)
    openPublishDialog(preview)
  } catch (err) {
    toast('发布预览失败：' + String(err.message || err), true)
  }
}

/** 回滚到某次发布：树边和正文一起回去；发布之后又改过的条目由服务端跳过。 */
async function rollbackPublish(publishId) {
  if (!state.bp) return
  const yes = await confirmDialog({
    title: '回滚发布',
    message: `回滚到这次发布？\n只回滚蓝图写入的行，不恢复 memory_links；发布后改过的行会跳过，不删除任何记忆。`,
    confirmText: '回滚',
    danger: true,
  })
  if (!yes) return
  try {
    const id = state.bp.id
    const data = await store.rollback(id, publishId)
    toast(
      `已回滚：树边 ${data.restoredEdges}，正文 ${data.restoredRows}，归档 ${data.archivedRows}，跳过 ${data.skipped}`,
    )
    await refreshList()
    await loadBlueprint(id, { preserveView: true, preserveSelection: true })
    await loadPublishes()
  } catch (err) {
    toast(String(err.message || err), true)
  }
}

function closeMoreMenu() {
  const menu = $('bpMoreMenu')
  const btn = $('btnMore')
  if (menu) menu.hidden = true
  if (btn) btn.setAttribute('aria-expanded', 'false')
}

function bindChrome() {
  $('zoomIn')?.addEventListener('click', () => {
    state.transform.k = Math.min(2.4, state.transform.k * 1.15)
    applyTransform()
  })
  $('zoomOut')?.addEventListener('click', () => {
    state.transform.k = Math.max(0.25, state.transform.k / 1.15)
    applyTransform()
  })
  $('zoomFit')?.addEventListener('click', fit)
  $('btnNew')?.addEventListener('click', createBlueprint)
  $('btnTrash')?.addEventListener('click', () => void openTrash())
  $('btnSaveMeta')?.addEventListener('click', () => void saveMeta())
  $('btnPublish')?.addEventListener('click', () => void publish())
  $('btnPreview')?.addEventListener('click', () => void previewCurrent())
  $('btnBack')?.addEventListener('click', () => (location.href = PREFIX + '/app'))

  const more = $('btnMore')
  const menu = $('bpMoreMenu')
  more?.addEventListener('click', (e) => {
    e.stopPropagation()
    closeItemMenu()
    if (!menu) return
    const opening = menu.hidden
    menu.hidden = !opening
    more.setAttribute('aria-expanded', opening ? 'true' : 'false')
  })
  document.addEventListener('click', (e) => {
    if (!menu || menu.hidden) return
    if (!e.target.closest('#bpMoreMenu') && !e.target.closest('#btnMore')) closeMoreMenu()
  })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeMoreMenu()
  })

  const itemMenu = $('bpItemMenu')
  itemMenu?.addEventListener('click', (e) => {
    const act = e.target.closest('[data-item-act]')
    const id = itemMenuFor
    closeItemMenu()
    if (!act || !id) return
    if (act.dataset.itemAct === 'duplicate') void duplicateCurrent(id)
    else if (act.dataset.itemAct === 'export') void exportCurrent(id)
    else if (act.dataset.itemAct === 'delete') void removeBlueprint(id)
  })
  document.addEventListener('click', (e) => {
    if (!itemMenu || itemMenu.hidden) return
    if (!e.target.closest('#bpItemMenu') && !e.target.closest('.item .more')) closeItemMenu()
  })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeItemMenu()
  })
  window.addEventListener('resize', closeItemMenu)
  window.addEventListener('scroll', closeItemMenu, true)
  $('btnDup')?.addEventListener('click', () => {
    closeMoreMenu()
    void duplicateCurrent()
  })
  $('btnExport')?.addEventListener('click', () => {
    closeMoreMenu()
    void exportCurrent()
  })
  $('btnImport')?.addEventListener('click', () => {
    closeMoreMenu()
    $('importFile')?.click()
  })
  $('importFile')?.addEventListener('change', (e) => void importCurrent(e))
  $('btnDeleteBp')?.addEventListener('click', () => {
    closeMoreMenu()
    if (state.bp) void removeBlueprint(state.bp.id)
  })

  const tabs = $('inspectorTabs')
  tabs?.addEventListener('click', (e) => {
    const tab = e.target.closest('[data-tab]')
    if (tab) setInspectorTab(tab.dataset.tab)
  })

  const search = $('bpSearch')
  search?.addEventListener('input', () => {
    state.listQuery = search.value
    renderList()
  })
  const filter = $('bpFilter')
  filter?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-status]')
    if (!btn) return
    state.listStatus = btn.dataset.status
    for (const el of filter.querySelectorAll('[data-status]')) {
      const on = el === btn
      el.classList.toggle('on', on)
      el.setAttribute('aria-selected', on ? 'true' : 'false')
    }
    renderList()
  })

  const title = $('bpTitle')
  title?.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    title.blur()
  })
  title?.addEventListener('blur', () => {
    if (!state.bp || state.readOnly || !title.value.trim()) return
    if (title.value.trim() === state.bp.title) return
    void saveMeta({ quiet: true })
  })

  $('findInput')?.addEventListener('input', refreshFind)
  $('findInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      findNext()
    } else if (e.key === 'Escape') {
      e.target.value = ''
      refreshFind()
    }
  })
}
function isEditingTarget(target) {
  if (!target || !target.tagName) return false
  const tag = String(target.tagName).toLowerCase()
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable === true
}

function modalOpen() {
  return Boolean(document.querySelector('dialog[open]'))
}

// 捕获阶段先记下“按 Esc 前浮层是不是开着”：菜单自己的关闭监听会先一步把 hidden 改掉。
let escHadMenu = false
document.addEventListener(
  'keydown',
  (e) => {
    if (e.key !== 'Escape') return
    escHadMenu = Boolean(($('bpMoreMenu') && !$('bpMoreMenu').hidden) || ($('bpItemMenu') && !$('bpItemMenu').hidden))
  },
  true,
)

window.addEventListener('keydown', (e) => {
  if (isEditingTarget(e.target)) {
    // 输入框里把 Esc 当“退出编辑”，其余键留给浏览器/输入法。
    if (e.key === 'Escape') e.target.blur()
    return
  }
  if (modalOpen()) return
  const mod = e.ctrlKey || e.metaKey
  const key = String(e.key || '').toLowerCase()

  if (mod && key === 'z') {
    e.preventDefault()
    if (e.shiftKey) void redo()
    else void undo()
    return
  }
  if (mod) return

  if (e.key === '/') {
    e.preventDefault()
    $('bpSearch')?.focus()
    return
  }
  if (e.key === 'Escape') {
    closeMoreMenu()
    closeItemMenu()
    const find = $('findInput')
    if (find && find === document.activeElement) return
    // Esc 先关浮层，再取消选中；一次只做一件事。
    if (escHadMenu) {
      escHadMenu = false
      return
    }
    if (state.selected) {
      state.selected = null
      renderTree()
      renderInspector()
      updateStatus()
    }
    return
  }
  if (!state.selected) return
  const node = state.nodes.find((n) => n.id === state.selected)
  if (!node) return
  const inCanvas = e.target === document.body || (e.target.closest && (e.target.closest('#stage') || e.target.classList.contains('node')))
  if (!inCanvas) return

  if (e.key === 'Enter') {
    e.preventDefault()
    const title = $('fTitle')
    if (title) {
      title.focus()
      title.select()
    }
  } else if (e.key === 'Tab') {
    e.preventDefault()
    void addChild(node)
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault()
    void deleteNode(node)
  }
})

window.addEventListener('keydown', (e) => {
  if (!e.altKey || !state.selected) return
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
  if (isEditingTarget(e.target)) return
  const node = state.nodes.find((n) => n.id === state.selected)
  if (!node) return
  e.preventDefault()
  void shiftNode(node, e.key === 'ArrowUp' ? 'up' : 'down')
})

function refreshReadOnly() {
  const next = narrow()
  if (next === state.readOnly) return
  state.readOnly = next
  updateStatus()
  renderTree()
}

async function boot() {
  bindChrome()
  refreshReadOnly()
  void refreshTrashBadge()
  if (window.matchMedia) {
    const mq = window.matchMedia('(max-width: 900px)')
    if (mq.addEventListener) mq.addEventListener('change', refreshReadOnly)
  }
  try {
    await refreshList()
    // 从星图点「去蓝图页」会带 ?id=…：命中就打开；不命中要明确报错，不静默换成第一张。
    const want = new URLSearchParams(location.search).get('id')
    const resolved = resolveBlueprintId(state.list, want)
    if (resolved.error === 'empty') {
      renderList()
      showStageNotice({
        title: '还没有蓝图',
        message: '先写下第一句记忆，再往外长枝。',
        actions: [{ label: '新建蓝图', primary: true, run: createBlueprint }],
      })
      return
    }
    if (resolved.error === 'missing') {
      renderList()
      showStageNotice({
        kind: 'error',
        title: '找不到这张蓝图',
        message: `链接里的 id 是「${want}」，它可能已经被删除，或来自另一台机器。`,
        actions: [
          { label: '打开最近一张', primary: true, run: () => loadBlueprint(resolved.id || state.list[0].id) },
          { label: '新建蓝图', run: createBlueprint },
        ],
      })
      return
    }
    await loadBlueprint(resolved.id)
  } catch (err) {
    showStageNotice({
      kind: 'error',
      title: '蓝图列表加载失败',
      message: String(err.message || err),
      actions: [{ label: '重试', primary: true, run: boot }],
    })
  }
}

bindExitGuards()
boot()
