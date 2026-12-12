/**
 * 蓝图画布：布局、连线、节点、缩放与拖拽换父。
 *
 * 只认识 state 里的 nodes/selected/transform 和 root 这一棵 DOM；
 * 选中、加子节点、换父这些“要写数据”的动作都通过回调交回 blueprint.js。
 */
import { descendantsOf } from './blueprint-state.js'

const LEVEL_ZH = {
  soul: '灵魂',
  user: '用户',
  project: '项目',
  fact: '事实',
  lesson: '经验',
  topic: '话题',
  rules: '准则',
}

const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

/**
 * @param {{
 *   root: HTMLElement,
 *   state: any,
 *   onSelect?: (id: string) => void,
 *   onBeforeSelect?: () => Promise<any>,
 *   onAddChild?: (node: any) => void,
 *   onReparent?: (node: any, parentId: string) => void,
 *   onToast?: (message: string, isError?: boolean) => void,
 *   onChange?: () => void,
 * }} options
 */
export function createBlueprintCanvas({
  root,
  state,
  onSelect,
  onBeforeSelect,
  onAddChild,
  onReparent,
  onToast,
  onChange,
}) {
  if (!root) throw new Error('createBlueprintCanvas 需要 root')
  const inner = root.querySelector('#canvasInner')
  if (!inner) throw new Error('画布里缺少 #canvasInner')
  const notify = typeof onToast === 'function' ? onToast : () => {}
  const changed = typeof onChange === 'function' ? onChange : () => {}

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
    for (const rootNode of roots) walk(rootNode, 0)
    for (const n of nodes) if (!pos.has(n.id)) walk(n, 0)
    return pos
  }

  function applyTransform() {
    const { x, y, k } = state.transform
    inner.style.transform = `translate(${x}px, ${y}px) scale(${k})`
    changed()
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
      wires.push(`<path class="wire" d="M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}" />`)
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
          `<path class="same-wire" d="M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}"><title>同一记忆的另一个位置</title></path>`,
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
        <div class="ttl">${esc(n.title || String(n.content ?? '').slice(0, 40))}</div>
        <div class="prev">${esc(String(n.content ?? '').replace(/\s+/g, ' ').slice(0, 48))}</div>
        ${state.readOnly ? '' : `<button class="add" data-add="${esc(n.id)}" title="加子节点">+</button>`}
      </div>`
      })
      .join('')
    inner.innerHTML = `<svg class="wires" width="${maxX}" height="${maxY}">${wires.join('')}${sameWires.join('')}</svg>${nodesHtml}`
    const sameHint = root.querySelector('#sameHint')
    if (sameHint) sameHint.hidden = sameWires.length === 0
    applyTransform()
  }

  /** 把镜头挪到某个节点：保持缩放，只改平移。 */
  function centerOn(node) {
    const p = layout(state.nodes).get(node.id)
    if (!p) return
    const rect = root.getBoundingClientRect()
    const { k } = state.transform
    state.transform.x = rect.width / 2 - (p.x + 104) * k
    state.transform.y = rect.height / 2 - (p.y + 31) * k
    applyTransform()
  }

  function captureView() {
    return { ...state.transform }
  }

  function restoreView(view) {
    if (!view) return
    state.transform = { ...view }
    applyTransform()
  }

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
    const rect = root.getBoundingClientRect()
    const pad = 60
    const k = Math.max(
      0.3,
      Math.min(1.1, Math.min((rect.width - pad * 2) / (maxX - minX || 1), (rect.height - pad * 2) / (maxY - minY || 1))),
    )
    state.transform = { x: pad - minX * k, y: pad - minY * k, k }
    applyTransform()
  }

  function setZoom(k) {
    state.transform.k = Math.max(0.25, Math.min(2.4, Number(k) || 1))
    applyTransform()
  }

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

  /* ---------------- 交互 ---------------- */

  let drag = null
  root.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.node') || e.target.closest('.zoomer')) return
    drag = { x: e.clientX, y: e.clientY, ox: state.transform.x, oy: state.transform.y }
    root.setPointerCapture(e.pointerId)
  })
  root.addEventListener('pointermove', (e) => {
    if (!drag) return
    state.transform.x = drag.ox + (e.clientX - drag.x)
    state.transform.y = drag.oy + (e.clientY - drag.y)
    applyTransform()
  })
  root.addEventListener('pointerup', () => (drag = null))

  /* 把节点拖到另一个节点上 = 换父。落点用画布坐标算，不靠事件目标：
     拖动时指针下面是这个节点自己，elementFromPoint 永远命中它。 */
  let nodeDrag = null
  let suppressClick = false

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
    const stateDrag = nodeDrag
    nodeDrag = null
    if (!stateDrag || !stateDrag.moved) return
    suppressClick = true
    setTimeout(() => (suppressClick = false), 0) // 松手时点击事件可能根本没落在画布上，别让它吃掉下一次点击
    clearDropMarks()
    const node = state.nodes.find((n) => n.id === stateDrag.id)
    if (!node) return
    if (stateDrag.target && stateDrag.target.id !== node.parentId) {
      if (onReparent) onReparent(node, stateDrag.target.id)
    } else if (stateDrag.target && stateDrag.target.id === node.parentId) {
      notify('本来就挂在它下面')
    } else {
      notify('松手时没落在别的节点上，位置没变', true)
    }
  })

  root.addEventListener(
    'wheel',
    (e) => {
      if (!state.bp) return
      e.preventDefault()
      const rect = root.getBoundingClientRect()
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
      if (parent && onAddChild) onAddChild(parent)
      return
    }
    const node = e.target.closest('.node')
    if (node) {
      if (node.dataset.id !== state.selected && onBeforeSelect) {
        void onBeforeSelect().catch((err) => notify('上一个节点还没保存成功：' + String(err.message || err), true))
      }
      if (onSelect) onSelect(node.dataset.id)
    }
  })

  return { layout, renderTree, applyTransform, centerOn, captureView, restoreView, fit, setZoom, nodeAtPoint }
}
