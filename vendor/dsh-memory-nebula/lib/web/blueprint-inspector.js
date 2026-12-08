/**
 * 蓝图检查器：内容 / 位置 / 发布三页。
 *
 * 只负责读 state、画 DOM、把用户动作转给 store.actions；不发请求、不碰画布。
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
const LEVEL_ORDER = ['soul', 'user', 'project', 'fact', 'lesson', 'topic', 'rules']
const BASE_IMPORTANCE = { soul: 4, rules: 4, user: 3, project: 3, topic: 2, fact: 2, lesson: 2 }

const esc = (value) =>
  String(value == null ? '' : value).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )

export function createBlueprintInspector({ root, store, onChange = () => {} }) {
  if (!root) throw new TypeError('createBlueprintInspector 需要 root')
  if (!store || !store.state) throw new TypeError('createBlueprintInspector 需要 store')

  const state = store.state
  const $ = (id) => root.querySelector('#' + id)
  const acts = () => store.actions || {}

  function suggestImportance(node) {
    let value = BASE_IMPORTANCE[node.level] || 2
    if ((node.keywords || []).length >= 5) value += 1
    if (node.content.length > 400) value += 0
    return Math.max(1, Math.min(4, value))
  }

  function placesOf(node) {
    return node.memoryId ? state.nodes.filter((n) => n.memoryId === node.memoryId) : []
  }

  function placesHtml(node) {
    const places = placesOf(node)
    if (places.length < 2) return ''
    return `<div class="field"><label>位置（同一记忆挂了 ${places.length} 处）</label>
      <div class="places">${places
        .map((n, i) => `<button type="button" class="btn ghost place${n.id === node.id ? ' on' : ''}" data-goto="${esc(n.id)}">${i + 1}. ${esc(n.title || '未命名')}${n.parentId ? '' : '（根层）'}</button>`)
        .join('')}</div></div>`
  }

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

  function parentFieldHtml(node) {
    const banned = descendantsOf(state.nodes, node.id)
    const options = state.nodes
      .filter((n) => !banned.has(n.id))
      .map((n) => `<option value="${esc(n.id)}"${node.parentId === n.id ? ' selected' : ''}>${esc(n.title || n.content.slice(0, 30))}</option>`)
      .join('')
    return `<div class="field"><label>父节点</label><select id="fParent"><option value=""${node.parentId ? '' : ' selected'}>（根层）</option>${options}</select></div>`
  }

  function orderFieldHtml() {
    return `<div class="field"><label>同层顺序</label>
      <div class="row2">
        <button class="btn" id="btnMoveUp" title="在同层里往前挪一位（Alt+↑）">↑ 上移</button>
        <button class="btn" id="btnMoveDown" title="在同层里往后挪一位（Alt+↓）">↓ 下移</button>
      </div></div>`
  }

  function applyTab() {
    const tabs = document.querySelector('#inspectorTabs')
    if (tabs) {
      for (const btn of tabs.querySelectorAll('[data-tab]')) {
        const on = btn.dataset.tab === state.tab
        btn.classList.toggle('on', on)
        btn.setAttribute('aria-selected', on ? 'true' : 'false')
      }
    }
    for (const panel of root.querySelectorAll('[data-panel]')) panel.hidden = panel.dataset.panel !== state.tab
    const timeline = document.getElementById('publishTimeline')
    if (timeline) timeline.hidden = state.tab !== 'publish'
  }

  function setTab(tab) {
    if (!['content', 'place', 'publish'].includes(tab)) return
    state.tab = tab
    applyTab()
    if (tab === 'publish') void acts().loadPublishes?.()
  }

  function render() {
    const node = state.nodes.find((n) => n.id === state.selected)
    const suggested = node ? suggestImportance(node) : 0
    const projectField =
      node && node.level === 'project'
        ? `<div class="field"><label for="fSubcategory">子类（项目画像六段）</label>
          <select id="fSubcategory">
            ${['overview', 'structure', 'decisions', 'quotes', 'ops', 'todo'].map((v) => `<option value="${v}"${node.subcategory === v ? ' selected' : ''}>${v}</option>`).join('')}
          </select></div>`
        : ''
    const goalField =
      node && node.level === 'topic'
        ? `<div class="field"><label for="fGoal">目标句</label><input type="text" id="fGoal" value="${esc(node.goal || '')}" placeholder="这个窗口要把什么事做成" /></div>`
        : ''
    const projectInput =
      node && (node.level === 'project' || ['fact', 'lesson', 'rules', 'topic'].includes(node.level))
        ? `<div class="field"><label for="fProject">项目</label><input type="text" id="fProject" value="${esc(node.project || '')}" placeholder="留空则跟随蓝图的项目" /></div>`
        : ''

    let content = ''
    let place = ''
    if (!node) {
      content = `<section class="inspector-panel" data-panel="content">
        <div class="meta" id="inspectorEmpty">在画布或左栏选一个节点，或者新建一个。</div>
      </section>`
    } else if (node.adopted) {
      content = `<section class="inspector-panel" data-panel="content">
        <div class="hint">借来的记忆：正文归记忆库管，发布时只补树边，不改原文。</div>
        <div class="field"><label>标题</label><div class="meta">${esc(node.title)}</div></div>
        <div class="field"><label>层级</label><div class="meta">${esc(LEVEL_ZH[node.level] || node.level)}</div></div>
        <div class="field"><label>正文</label><div class="meta">${esc(node.content.slice(0, 500))}${node.content.length > 500 ? '…' : ''}</div></div>
        <div class="field"><label>引用记忆</label><div class="meta">${esc(node.memoryId || '')}</div></div>
        <div class="sep"></div>
        <button class="btn" id="btnAddChild">加子节点</button>
        <button class="btn danger" id="btnDeleteNode">从蓝图里移除</button>
      </section>`
      place = `<section class="inspector-panel" data-panel="place">
        ${parentFieldHtml(node)}
        ${orderFieldHtml(node)}
        ${placesHtml(node)}
        ${addPlaceFieldHtml(node)}
        <div class="hint">同一条记忆可以有多个父；发布时两处都会补树边，正文仍只有一份。</div>
      </section>`
    } else {
      content = `<section class="inspector-panel" data-panel="content">
        <div class="field"><label for="fTitle">标题</label><input type="text" id="fTitle" value="${esc(node.title)}" /></div>
        <div class="row2">
          <div class="field"><label for="fLevel">层级</label><select id="fLevel">${LEVEL_ORDER.map((v) => `<option value="${v}"${node.level === v ? ' selected' : ''}>${LEVEL_ZH[v]}</option>`).join('')}</select></div>
          <div class="field"><label>重要性</label><div class="impbar" id="fImp">${[1, 2, 3, 4].map((v) => `<button type="button" data-imp="${v}" class="${node.importance === v ? 'on' : ''}">${v}</button>`).join('')}</div></div>
        </div>
        <div class="hint">按层级建议 ${suggested} 分（预填，不替你决定）${node.importance !== suggested ? ` · <a href="#" id="useSuggest">采用建议</a>` : ''}</div>
        ${projectInput}
        ${projectField}
        ${goalField}
        <div class="field"><label for="fKeywords">关键词（逗号分隔，最多 13 个）</label><input type="text" id="fKeywords" value="${esc((node.keywords || []).join(', '))}" /></div>
        <div class="field"><label for="fContent">正文（这条记忆真正写什么）</label><textarea id="fContent">${esc(node.content)}</textarea></div>
        <div class="sep"></div>
        <div class="row2">
          <button class="btn" id="btnSaveNode">保存节点</button>
          <button class="btn" id="btnAddChild">加子节点</button>
        </div>
        <button class="btn danger" id="btnDeleteNode">删除这个节点</button>
        <div class="meta" id="autoState"></div>
        <div class="meta">${node.memoryId ? '已发布：' + esc(node.memoryId) : '尚未发布'}</div>
      </section>`
      place = `<section class="inspector-panel" data-panel="place">
        ${parentFieldHtml(node)}
        ${orderFieldHtml(node)}
        ${placesHtml(node)}
        ${addPlaceFieldHtml(node)}
        <div class="hint">拖到另一个节点上也能换父；拖到空白处松手，位置不变。</div>
      </section>`
    }

    const publish = `<section class="inspector-panel" data-panel="publish">
      <div class="field"><label>发布状态</label><div class="meta">${node && node.memoryId ? '已写进记忆库 · ' + esc(node.memoryId) : '尚未发布'}</div></div>
      <div class="field"><label>从记忆库收编</label><input type="text" id="adoptQ" placeholder="搜标题或正文，回车" /></div>
      <div id="adoptList"></div>
      <div id="previewBox"></div>
      <div class="hint">预览只读，不写库；确认后才会把这张蓝图发布到所选工作区。</div>
    </section>`

    root.innerHTML = content + place + publish

    // 正文/层级/项目等字段：输入 700ms 没动就落盘。保存成功不重绘检查器，避免光标被踢回开头。
    for (const el of root.querySelectorAll('#fTitle, #fLevel, #fProject, #fSubcategory, #fGoal, #fKeywords, #fContent')) {
      el.addEventListener('input', () => acts().scheduleAutoSave?.(node))
      el.addEventListener('change', () => acts().scheduleAutoSave?.(node))
    }
    // 层级一变，项目/子类/目标句要跟着出现或收起；先把当前输入收进 node，再重画。
    $('fLevel')?.addEventListener('change', () => {
      if (!node || node.adopted) return
      Object.assign(node, read(node))
      render()
      acts().scheduleAutoSave?.(node)
    })
    const q = $('adoptQ')
    if (q) {
      q.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          void acts().searchCandidates?.()
        }
      })
    }
    if (node) {
      root.querySelectorAll('#fImp button').forEach((btn) => {
        btn.addEventListener('click', () => {
          node.importance = Number(btn.dataset.imp)
          render()
          acts().scheduleAutoSave?.(node)
        })
      })
      $('useSuggest')?.addEventListener('click', (e) => {
        e.preventDefault()
        node.importance = suggested
        render()
        acts().scheduleAutoSave?.(node)
      })
      $('btnSaveNode')?.addEventListener('click', () => acts().saveNode?.(node))
      $('btnAddChild')?.addEventListener('click', () => acts().addChild?.(node))
      $('btnDeleteNode')?.addEventListener('click', () => acts().deleteNode?.(node))
      $('fParent')?.addEventListener('change', (e) => acts().reparentNode?.(node, e.target.value))
      $('btnAddPlace')?.addEventListener('click', () => acts().addPlace?.(node))
      root.querySelectorAll('[data-goto]').forEach((btn) => btn.addEventListener('click', () => acts().gotoPlace?.(btn.dataset.goto)))
      $('btnMoveUp')?.addEventListener('click', () => acts().shiftNode?.(node, 'up'))
      $('btnMoveDown')?.addEventListener('click', () => acts().shiftNode?.(node, 'down'))
    }
    applyTab()
    onChange()
    if (state.bp) void acts().loadPublishes?.()
  }

  function read(node) {
    const value = (id) => ($(id) ? $(id).value : undefined)
    // 事件监听器闭包捕获的是渲染时的 node 快照；保存成功后 state.nodes 已换成新对象，
    // 这里必须按 id 取当前版本，否则下一次输入会拿旧 updatedAt 撞自己的 409。
    const current = state.nodes.find((n) => n.id === node.id) || node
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
      // 乐观锁版本：服务端只认这个 updatedAt，过期就回 409，避免多标签静默覆盖。
      expectedUpdatedAt: Number(current.updatedAt) || 0,
    }
  }

  function focusTitle() {
    $('fTitle')?.focus()
  }

  return { render, read, focus: focusTitle, setTab, applyTab }
}
