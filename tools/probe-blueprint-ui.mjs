/**
 * 蓝图 UI 契约探针：不启浏览器，只验能在 Node 里稳定复现的约束。
 *
 * 运行：node tools/probe-blueprint-ui.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root as ROOT } from './_root.mjs'

const WEB = join(ROOT, 'vendor', 'dsh-memory-nebula', 'lib', 'web')
const HOST = join(ROOT, 'vendor', 'dsh-memory-nebula', 'lib', 'host')
const read = (name) => readFileSync(join(WEB, name), 'utf8')
const readHost = (name) => readFileSync(join(HOST, name), 'utf8')

let passed = 0
async function ok(name, fn) {
  try {
    await fn()
  } catch (err) {
    console.log('FAIL ' + name + ' — ' + (err?.message || err))
    throw err
  }
  passed += 1
  console.log('PASS ' + name)
}

async function loadState() {
  return import(pathToFileURL(join(WEB, 'blueprint-state.js')).href)
}

const js = read('blueprint.js')
const html = read('blueprint.html')
const css = read('blueprint.css')
const canvasJs = read('blueprint-canvas.js')
const inspectorJs = read('blueprint-inspector.js')
const storeJs = read('blueprint-store.js')

await ok('01 blueprint.js 不含原生 prompt', () => {
  assert.doesNotMatch(js, /\bprompt\s*\(/)
})

await ok('02 blueprint.js 不含原生 confirm', () => {
  assert.doesNotMatch(js, /\bconfirm\s*\(/)
})

await ok('03 ui.js 导出 openModal / confirmDialog / toast', async () => {
  const ui = await import(pathToFileURL(join(WEB, 'ui.js')).href)
  assert.equal(typeof ui.openModal, 'function')
  assert.equal(typeof ui.confirmDialog, 'function')
  assert.equal(typeof ui.toast, 'function')
})

await ok('04 blueprint.html 有 modalRoot 与 toastRoot', () => {
  assert.match(html, /id="modalRoot"/)
  assert.match(html, /id="toastRoot"/)
})

await ok('05 empty-hint hidden 真正隐藏', () => {
  assert.match(css, /\.empty-hint\[hidden\]\s*\{\s*display:\s*none/)
})

await ok('05b 主题与 token 先于页面样式加载', () => {
  assert.match(html, /<script src="theme\.js"><\/script>\s*<link rel="stylesheet" href="tokens\.css" \/>\s*<link rel="stylesheet" href="blueprint\.css" \/>/)
  assert.doesNotMatch(html, /data-theme="dark"/)
})

await ok('05c 三栏骨架与检查器三页', () => {
  for (const id of ['bpLeft', 'bpRight', 'bpStatus', 'bpSearch', 'bpFilter', 'inspectorTabs', 'inspectorBody']) {
    assert.match(html, new RegExp(`id="${id}"`))
  }
  for (const tab of ['content', 'place', 'publish']) {
    assert.match(html, new RegExp(`data-tab="${tab}"`))
  }
})

await ok('05d blueprint.css 只用 token，不写死深色面板', () => {
  assert.match(css, /var\(--panel-solid\)/)
  assert.match(css, /var\(--accent\)/)
  assert.doesNotMatch(css, /background:\s*#0[0-9a-f]{5}/i)
})

await ok('05e 窄屏说明贴底，不压画布节点', () => {
  assert.match(css, /\.bp-narrow-note\s*\{[^}]*bottom:\s*10px/s)
  assert.match(css, /\.bp-narrow-note\s*\{[^}]*max-width:\s*calc\(100% - 170px\)/s)
  assert.doesNotMatch(css, /\.bp-narrow-note\s*\{[^}]*top:\s*54px/s)
})

await ok('05f 窄屏只读覆盖顶栏标题，保存前二次拦截', () => {
  assert.match(js, /titleEl\.readOnly = state\.readOnly \|\| !state\.bp/)
  assert.match(js, /if \(!state\.bp \|\| state\.readOnly \|\| narrow\(\)\) return false/)
  assert.match(css, /#btnPreview, #btnSaveMeta, #btnPublish, #btnMore, \.save-state \{ display: none; \}/)
})

await ok('05g 列表项有 hover 更多菜单（复制/导出/删除）', () => {
  assert.match(html, /id="bpItemMenu"/)
  for (const act of ['duplicate', 'export', 'delete']) {
    assert.match(html, new RegExp(`data-item-act="${act}"`))
  }
  assert.match(js, /class="more"/)
  assert.match(js, /openItemMenu\(/)
  assert.match(js, /duplicateCurrent\(id\)/)
  assert.match(js, /exportCurrent\(id\)/)
  assert.match(css, /\.item \.more/)
  assert.match(css, /\.item:hover \.more/)
})

await ok('05h 新建模态有四张模板卡，创建走服务端模板', () => {
  assert.match(storeJs, /\/blueprint\/templates/)
  assert.match(storeJs, /\/blueprint\/from-template/)
  assert.match(js, /class="tpl-card/)
  assert.match(js, /data-template="\$\{esc\(t\.id\)\}"/)
  assert.match(js, /role="radio"/)
  assert.match(js, /\(template === 'project-profile' \|\| template === 'from-memory'\) && !project/)
  assert.match(js, /data\.nodes\.find\(\(node\) => !node\.parentId\)/)
  assert.match(css, /\.tpl-grid\s*\{/)
  assert.match(css, /\.tpl-card\.on\s*\{/)
})

await ok('06 resolveBlueprintId 四种出口', async () => {
  const { resolveBlueprintId } = await loadState()
  assert.deepEqual(resolveBlueprintId([], null), { id: null, error: 'empty' })
  assert.deepEqual(resolveBlueprintId([{ id: 'a' }], 'a'), { id: 'a', error: null })
  assert.deepEqual(resolveBlueprintId([{ id: 'a' }], 'bad'), { id: null, error: 'missing' })
  assert.deepEqual(resolveBlueprintId([{ id: 'a' }, { id: 'b' }], null), { id: 'a', error: null })
})

await ok('07 reconcileSelection 保留 / 回根 / 空', async () => {
  const { reconcileSelection } = await loadState()
  const prev = [{ id: 'root' }, { id: 'a', parentId: 'root' }, { id: 'b', parentId: 'root' }]
  assert.equal(reconcileSelection(prev, prev, 'b'), 'b')
  assert.equal(reconcileSelection(prev, [{ id: 'root' }, { id: 'a', parentId: 'root' }], 'b'), 'root')
  assert.equal(reconcileSelection(prev, [{ id: 'a', parentId: 'root' }], 'b'), 'a')
  assert.equal(reconcileSelection(prev, [], 'b'), null)
  const noRoot = [{ id: 'a', parentId: 'gone' }, { id: 'b', parentId: 'a' }]
  assert.equal(reconcileSelection(prev, noRoot, 'b'), 'b')
  assert.equal(reconcileSelection(prev, noRoot, 'x'), 'a')
})

await ok('09b createHistory 撤销/重做、清空与上限', async () => {
  const { createHistory } = await loadState()
  const history = createHistory({ limit: 50 })
  history.push({ step: 1 })
  history.push({ step: 2 })
  history.push({ step: 3 })
  assert.deepEqual(history.undo(), { step: 2 })
  assert.deepEqual(history.undo(), { step: 1 })
  assert.equal(history.undo(), null)
  assert.deepEqual(history.redo(), { step: 2 })
  history.push({ step: 9 })
  assert.equal(history.canRedo(), false, '撤销后新 push 应清空 redo')
  assert.deepEqual(history.undo(), { step: 2 })

  const capped = createHistory({ limit: 2 })
  capped.push('a')
  capped.push('b')
  capped.push('c')
  assert.deepEqual(capped.undo(), 'b')
  assert.equal(capped.undo(), null, '超过上限应丢掉最旧快照')
  capped.clear()
  assert.equal(capped.canUndo(), false)
  assert.equal(capped.canRedo(), false)
})

await ok('05i 工作区锁定：已发布或已有记忆 id 时锁住', async () => {
  const { blueprintWorkspaceLocked } = await loadState()
  assert.equal(blueprintWorkspaceLocked(null, []), false)
  assert.equal(blueprintWorkspaceLocked({ status: 'draft' }, [{ memoryId: null }]), false)
  assert.equal(blueprintWorkspaceLocked({ status: 'published' }, []), true)
  assert.equal(blueprintWorkspaceLocked({ status: 'draft' }, [{ memoryId: 'm-1' }]), true)
  assert.match(js, /blueprintWorkspaceLocked\(state\.bp, state\.nodes\)/, '编辑页要用同一个锁定判定')
  assert.match(js, /workspaceLocked \? ' disabled' : ''/, '锁定后下拉必须 disabled')
  assert.match(js, /工作区锁定；要换库请新建蓝图重新收编/, '锁定后要说清为什么')
})

await ok('09c 撤销/重做走服务端快照恢复，快捷键不抢输入框', () => {
  assert.match(js, /createHistory\(\{\s*limit:\s*50\s*\}\)/)
  assert.match(js, /function editSnapshot\(\)/)
  assert.match(js, /function commitEdit\(\)/)
  assert.match(js, /function clearEditHistory\(\)/)
  assert.match(js, /editHistory\.push\(editSnapshot\(\)\)/)
  assert.match(js, /store\.restore\(state\.bp\.id, snapshot\.nodes\)/)
  assert.match(storeJs, /\/blueprint\/restore/)
  assert.match(js, /function applyHistorySnapshot\(snapshot, label\)/)
  assert.match(js, /function undo\(\)/)
  assert.match(js, /function redo\(\)/)
  assert.match(js, /ctrlKey \|\| e\.metaKey/)
  assert.match(js, /shiftKey/)
  assert.equal(js.includes('function isEditingTarget('), true)
  assert.equal(js.includes('isEditingTarget(e.target)'), true)
  assert.equal(js.includes('escHadMenu'), true)

  const host = readHost('blueprint.js')
  assert.equal(host.includes('export function restoreBlueprint('), true)
  assert.equal(host.includes("db.exec('BEGIN IMMEDIATE')"), true)
  assert.equal(host.includes('借来的节点已不存在'), true)
  const http = readHost('http.js')
  assert.equal(http.includes("route === '/blueprint/restore'"), true)
  assert.equal(http.includes('restoreBlueprint(body.blueprintId, body)'), true)
})

await ok('09d 画布/检查器/数据层拆成独立模块，主文件只做编排', () => {
  assert.doesNotMatch(js, /function renderTree\s*\(/)
  assert.doesNotMatch(js, /function renderInspector\s*\(/)
  assert.doesNotMatch(js, /function layout\s*\(/)
  assert.match(js, /createBlueprintCanvas\(\{/)
  assert.match(js, /createBlueprintInspector\(\{/)
  assert.match(js, /createBlueprintStore\(\{ api, state \}\)/)
  assert.match(canvasJs, /export function createBlueprintCanvas/)
  assert.match(canvasJs, /function renderTree\s*\(/)
  assert.match(canvasJs, /root\.addEventListener\('pointerdown'/)
  // content 可能是 null（/blueprint/import 能导入这种节点）：渲染里不许直接 .slice/.replace，否则整张画布白屏
  assert.doesNotMatch(canvasJs, /n\.content\.(slice|replace)\(/)
  assert.match(canvasJs, /String\(n\.content \?\? ''\)/)
  assert.match(inspectorJs, /export function createBlueprintInspector/)
  assert.match(inspectorJs, /function render\s*\(/)
  assert.match(inspectorJs, /function read\s*\(/)
  assert.match(storeJs, /export function createBlueprintStore/)
  assert.match(storeJs, /async saveNode\(payload\)/)
  assert.match(storeJs, /async restore\(blueprintId, nodes\)/)
  const http = readHost('http.js')
  for (const name of ['blueprint-canvas.js', 'blueprint-inspector.js', 'blueprint-store.js']) {
    assert.equal(http.includes(`'${name}'`), true, `${name} 必须在静态白名单里`)
  }
})

await ok('09e 关闭/切走前用 beacon 兜底且失败可在线重试', () => {
  assert.match(js, /window\.addEventListener\('pagehide', saveOnExit\)/)
  assert.match(js, /window\.addEventListener\('beforeunload', saveOnExit\)/)
  assert.match(js, /document\.addEventListener\('visibilitychange'/)
  assert.match(js, /navigator\.sendBeacon\(url, blob\)/)
  assert.match(js, /keepalive:\s*true/)
  assert.equal(js.includes('saveQueue.status().unsaved'), true)
  assert.match(js, /window\.addEventListener\('online'/)
  assert.match(js, /saveQueue\.retry\(\)/)
  assert.match(js, /bindExitGuards\(\)\s*boot\(\)/)
  // 正文和顶栏元信息都要有各自的一次性 beacon，不能只救正文。
  assert.match(js, /const exitMarks = \{ node: new Map\(\), meta: '' \}/)
  assert.match(js, /function exitMetaPayload\(\)/)
  assert.match(js, /const queued = saveQueue && saveQueue\.status\(\)\.unsaved/)
  assert.match(js, /saveQueue\.pendingEntries\(\)/)
  assert.match(js, /for \(const entry of entries\)/)
  assert.match(js, /postExitJson\(PREFIX \+ '\/blueprint\/node', payload, 'node', nodeId\)/)
  assert.match(js, /postExitJson\(PREFIX \+ '\/blueprint\?id=' \+ encodeURIComponent\(state\.bp\.id\)/)
})

await ok('09f 节点冲突：版本入队、rebase 跟上、drop 可弃本地', () => {
  assert.match(inspectorJs, /const current = state\.nodes\.find\(\(n\) => n\.id === node\.id\) \|\| node/)
  assert.match(inspectorJs, /expectedUpdatedAt:\s*Number\(current\.updatedAt\) \|\| 0/)
  assert.match(js, /function resolveNodeConflict\(payload, meta, err\)/)
  assert.match(js, /err\.status === 409 && err\.code === 'BLUEPRINT_CONFLICT'/)
  assert.match(js, /saveQueue\.drop\(meta\.key\)/)
  assert.match(js, /saveQueue\.rebase\(meta\.key, Number\(next\.updatedAt\) \|\| 0\)/)
  assert.match(js, /用服务器版本（丢弃本地）/)
  assert.match(js, /保留我的（覆盖服务器）/)
  assert.match(js, /err\.status = res\.status/)
  assert.match(js, /if \(data && data\.code\) err\.code = String\(data\.code\)/)
  assert.match(js, /if \(data && data\.current\) err\.current = data\.current/)
})

await ok('09g 回收站：入口可见、删除只移走、恢复与永久删除分开', () => {
  assert.match(html, /id="btnTrash"/)
  assert.match(html, /id="bpTrashCount"/)
  assert.match(html, /移到回收站/)
  assert.doesNotMatch(html, /删除草稿/)
  assert.match(js, /function openTrash\(/)
  assert.match(js, /function trashListHtml\(/)
  assert.match(js, /function refreshTrashBadge\(/)
  assert.match(js, /store\.trash\(\)/)
  assert.match(js, /store\.restoreTrash\(id\)/)
  assert.match(js, /store\.purgeTrash\(id\)/)
  assert.match(js, /删除只会把蓝图移到这里/)
  assert.match(js, /永久删除/)
  assert.match(css, /\.bp-trash-dialog/)
  assert.match(css, /\.trash-item/)
  assert.match(css, /\.trash-actions/)
  assert.match(storeJs, /async trash\(\)/)
  assert.match(storeJs, /async restoreTrash\(blueprintId\)/)
  assert.match(storeJs, /async purgeTrash\(blueprintId\)/)
  assert.match(storeJs, /\/blueprint\/trash\/restore/)
  assert.match(storeJs, /\/blueprint\/trash\/purge/)
  const host = readHost('blueprint.js')
  assert.match(host, /export function listTrash\(\)/)
  assert.match(host, /export function restoreBlueprintFromTrash\(id\)/)
  assert.match(host, /export function purgeBlueprint\(id\)/)
  assert.match(host, /COALESCE\(b\.deleted_at, 0\) = 0/)
  assert.match(host, /只有回收站里的蓝图才能永久删除/)
  const http = readHost('http.js')
  assert.match(http, /route === '\/blueprint\/trash'/)
  assert.match(http, /\/blueprint\/trash\/restore/)
  assert.match(http, /\/blueprint\/trash\/purge/)
})

async function queueRebaseCase() {
  const { createSaveQueue } = await loadState()
  const calls = []
  let release = null
  const queue = createSaveQueue({
    delay: 10,
    save: async (payload) => {
      calls.push(payload)
      if (payload.wait) await new Promise((resolve) => (release = resolve))
    },
  })
  queue.push({ v: 1, expectedUpdatedAt: 100, wait: true }, 'node:a')
  await new Promise((r) => setTimeout(r, 20))
  queue.push({ v: 2, expectedUpdatedAt: 100 }, 'node:a')
  assert.equal(queue.rebase('node:a', 200), true, '同一节点的待发版本要能被推到新版本')
  assert.equal(queue.pendingEntries()[0].payload.expectedUpdatedAt, 200)
  assert.equal(queue.rebase('node:missing', 200), false)
  release()
  await queue.flush()
  assert.deepEqual(
    calls.map((c) => [c.v, c.expectedUpdatedAt]),
    [
      [1, 100],
      [2, 200],
    ],
    '后一笔必须用刚回来的新版本，不能拿旧版本撞自己的 409',
  )

  calls.length = 0
  queue.push({ v: 3, wait: true }, 'node:a')
  await new Promise((r) => setTimeout(r, 20))
  queue.push({ v: 4 }, 'node:a')
  assert.equal(queue.drop('node:a'), true, '采用服务器版本时同一节点的后续 pending 要能丢掉')
  assert.equal(queue.drop('node:missing'), false)
  release()
  await queue.flush()
  assert.deepEqual(calls.map((c) => c.v), [3], 'drop 后不能再把本地旧文写回去')
  assert.equal(queue.pendingEntries().length, 0)
  queue.dispose()
}

await ok('08b 保存队列 rebase/drop：连续输入不误撞，采用服务器版本能弃本地', queueRebaseCase)

await ok('10 发布预览模态、历史时间线与回滚入口', () => {
  assert.match(html, /id="publishDialog"/)
  assert.match(html, /id="publishTimeline"/)
  assert.match(html, /id="btnPublishConfirm"/)
  assert.equal(js.includes('window.confirm('), false)
  assert.match(js, /function renderPublishPreview\(preview = \{\}\)/)
  assert.match(js, /function renderPublishTimeline\(publishes = \[\]\)/)
  assert.match(js, /store\.previewPublish\(state\.bp\.id\)/)
  assert.match(js, /store\.listPublishes\(state\.bp\.id, 20\)/)
  assert.match(js, /function openPublishDialog\(/)
  assert.match(js, /showModal\(\)/)
  assert.match(js, /confirm\.disabled = blockers\.length > 0 \|\| preview\.canPublish === false \|\| !preview\.revision/)
  assert.match(js, /只回滚蓝图写入的行，不恢复 memory_links/)
  assert.match(js, /publishTimeline/)
  assert.match(storeJs, /async previewPublish\(blueprintId\)/)
  assert.match(storeJs, /async listPublishes\(blueprintId, limit = 20\)/)
  assert.match(storeJs, /async publish\(blueprintId, revision\)/)
  assert.match(storeJs, /async rollback\(blueprintId, publishId\)/)
  assert.match(css, /\.publish-counts\s*\{/)
  assert.match(css, /\.publish-entry\s*\{/)
})

await ok('10b 发布版本闸门：确认只带预演 revision，409 自动重演', () => {
  assert.match(js, /const revision = state\.publishPreview\?\.revision/)
  assert.match(js, /store\.publish\(id, revision\)/)
  assert.match(js, /err\?\.code === 'BLUEPRINT_STALE'/)
  assert.match(js, /await store\.previewPublish\(id\)/)
  assert.match(js, /openPublishDialog\(preview\)/)
  assert.match(js, /publish-revision/)
  assert.match(storeJs, /if \(!revision\) throw new Error/)
  assert.match(storeJs, /expectedRevision: revision/)
  const hostJs = readHost('blueprint.js')
  assert.match(hostJs, /function revisionOf\(bpRow, nodes\)/)
  assert.match(hostJs, /function staleRevision\(revision\)/)
  assert.match(hostJs, /err\.code = 'BLUEPRINT_STALE'/)
  assert.match(hostJs, /expectedRevision && expectedRevision !== currentRevision/)
  assert.match(hostJs, /db\.exec\('PRAGMA busy_timeout = 5000'\)/)
  assert.match(hostJs, /db\.exec\('BEGIN IMMEDIATE'\)/)
  assert.match(readHost('http.js'), /缺少 expectedRevision/)
})

await ok('10c 发布 journal：崩溃后按盘上证据补记，启动时自动恢复', () => {
  const hostJs = readHost('blueprint.js')
  assert.match(hostJs, /function publishJournalPath\(\)/)
  assert.match(hostJs, /function writePublishJournal\(data\)/)
  assert.match(hostJs, /export function recoverPublishJournal\(\)/)
  assert.match(hostJs, /journal\.phase = 'target-committed'/)
  assert.match(hostJs, /journalWritten && !targetCommitted/)
  assert.match(hostJs, /recoverPublishJournal\(\)\n  const db = openStore\(\)/)
  assert.match(hostJs, /db\.exec\('BEGIN IMMEDIATE'\)\n  let settled = false\n  try \{\n    const entry = readPublishJournal\(\)/)
  assert.match(hostJs, /if \(recovered\?\.recovered\)/)
  assert.match(hostJs, /recovered: true/)
  assert.match(hostJs, /目标库没有这次写入/)
  assert.match(readHost('http.js'), /blueprint\.recoverPublishJournal\(\)/)
})

await ok('10d 工作区记忆库路径围栏：dirName 只能是单段目录名，所有入口走同一处', () => {
  const hostJs = readHost('blueprint.js')
  assert.match(hostJs, /function safeDirName\(value\)/)
  assert.match(hostJs, /function workspaceDbPath\(workspace, dirName\)/)
  assert.match(hostJs, /function reservedDirName\(value\)/)
  assert.equal(hostJs.includes('const WIN_RESERVED ='), true, 'Windows 保留设备名表要在')
  assert.equal(hostJs.includes('if (/[. ]$/.test(raw))'), true, '尾点/尾空格要在入口拒绝')
  assert.equal(hostJs.includes('WIN_RESERVED.test(raw)'), true, '保留名判断要真的接上')
  assert.equal(
    hostJs.includes("const reserved = (rawName.trim() ? reservedDirName(rawName) : '') || reservedDirName(name)"),
    true,
    'safeDirName 必须同时检查原始值与截断后的值',
  )
  assert.match(hostJs, /记忆目录名不合法：\$\{reserved\}/)
  assert.match(hostJs, /isAbsolute\(name\)/)
  assert.match(hostJs, /relative\(ws, dbPath\)/)
  assert.match(hostJs, /join\(ws, safeDirName\(dirName\), 'memory\.db'\)/)
  assert.equal((hostJs.match(/= join\([^\n]*'memory\.db'\)/g) || []).length, 1, '只有 workspaceDbPath 能拼库路径')
  assert.match(hostJs, /const dbPath = workspaceDbPath\(workspace, dirName\)/)
  assert.match(hostJs, /const dbPath = workspaceDbPath\(workspace, opts\.dirName\)/)
  assert.match(hostJs, /const dbPath = workspaceDbPath\(ws, dirName\)/)
})

await ok('11 从记忆库导入：工作区候选、多选、归档跳过与全跳过文案', () => {
  assert.match(js, /id="createImport"/)
  assert.match(js, /id="importSearch"/)
  assert.match(js, /id="importList"/)
  assert.equal(js.includes('稍后接入'), false, '第四类模板不应再标稍后接入')
  assert.equal(js.includes("const soon = t.id === 'from-memory'"), false)
  assert.match(js, /store\.candidatesInWorkspace\(workspace, query, 12\)/)
  assert.match(js, /memoryIds: \[\.\.\.picked\.keys\(\)\]/)
  assert.match(js, /未找到或已归档/)
  assert.match(js, /至少挑一条记忆/)
  assert.match(storeJs, /async candidatesInWorkspace\(workspace, text, limit = 8\)/)
  const host = readHost('blueprint.js')
  assert.match(host, /export function candidatesInWorkspace\(workspace, query, limit = 20/)
  assert.match(host, /String\(found\.row\.status \?\? ''\) === 'archived'/)
  assert.match(host, /选中的记忆都不在库里/)
  assert.match(host, /这条记忆已归档，不能收编/)
  assert.match(readHost('http.js'), /blueprint\.candidatesInWorkspace\(workspace, q, limit, dirName\)/)
  assert.match(css, /\.import-hit\.on/)
})

async function queueCase() {
  const { createSaveQueue } = await loadState()
  const calls = []
  let release = null
  const queue = createSaveQueue({
    delay: 10,
    save: async (payload, meta) => {
      calls.push({ payload, meta })
      if (payload.wait) await new Promise((resolve) => (release = resolve))
    },
  })
  assert.equal(queue.status().unsaved, false)
  queue.push({ v: 1 }, 'node:a')
  assert.equal(queue.status().unsaved, true, '入队后必须能被关闭兜底识别为未保存')
  queue.push({ v: 2 }, 'node:a')
  assert.deepEqual(
    queue.pendingEntries().map((entry) => [entry.key, entry.payload.v]),
    [['node:a', 2]],
    '退出前必须能拿到每个待发节点的 payload',
  )
  await queue.flush()
  assert.deepEqual(calls.map((c) => c.payload.v), [2])
  assert.equal(queue.pendingEntries().length, 0, '落盘后队列里不应再有待发项')
  assert.equal(queue.status().unsaved, false, '落盘后不应再触发关闭兜底')

  calls.length = 0
  queue.push({ v: 3, wait: true }, 'node:a')
  await new Promise((r) => setTimeout(r, 20))
  // 另一个节点用另一个 key：队列按 key 合并，不同节点必须同时留在待发列表里。
  queue.push({ v: 4 }, 'node:b')
  assert.deepEqual(
    queue.pendingEntries().map((entry) => [entry.key, entry.payload.v]),
    [['node:a', 3], ['node:b', 4]],
    '飞行中的一批和后来入队的都要列出来，退出时不能只救当前节点',
  )
  release()
  await queue.flush()
  assert.deepEqual(calls.map((c) => c.payload.v), [3, 4])
  assert.equal(queue.status().state, 'saved')

  queue.dispose()
}

await ok('08 createSaveQueue 串行、合并、飞行中不丢', queueCase)

async function queueErrorCase() {
  const { createSaveQueue } = await loadState()
  let fail = true
  let calls = 0
  const queue = createSaveQueue({
    delay: 5,
    save: async () => {
      calls += 1
      if (fail) throw new Error('nope')
    },
  })
  queue.push({ v: 1 }, 'node:a')
  await assert.rejects(() => queue.flush(), /nope/)
  assert.equal(queue.status().state, 'error')
  assert.equal(queue.status().unsaved, true, '失败时关闭兜底仍应尝试最后一笔')
  fail = false
  await queue.flush()
  assert.equal(queue.status().state, 'saved')
  assert.equal(queue.status().unsaved, false)
  assert.equal(calls, 2)
  queue.dispose()
}

await ok('09 createSaveQueue 失败保留 pending，flush 可重试', queueErrorCase)

await ok('10b app.js 的 bp 只在 for 循环体内被引用（挂进蓝图面板曾在循环外取 bp.id，块级作用域下必抛 ReferenceError）', () => {
  const src = read('app.js')
  const fnAt = src.indexOf('async function openAdoptPicker')
  assert.ok(fnAt > 0, 'openAdoptPicker 不在 app.js 里了：这条判据要跟着改')
  // 花括号配平取出整段函数：只看这一段，别把文件里别的 bp 变量算进来。
  let depth = 0
  let end = -1
  for (let i = src.indexOf('{', fnAt); i < src.length; i += 1) {
    if (src[i] === '{') depth += 1
    else if (src[i] === '}') {
      depth -= 1
      if (depth === 0) {
        end = i
        break
      }
    }
  }
  assert.ok(end > 0, '取不出 openAdoptPicker 的整段函数')
  const body = src.slice(fnAt, end + 1)
  // 注释里写出来的反面例子（「以前在这里取 bp.id」）不算引用：先剥掉整行注释再判。
  const code = body.replace(/(^|[^:])\/\/[^\n]*/g, '$1')
  const loopAt = code.search(/for \(const bp of/)
  assert.ok(loopAt > 0, 'openAdoptPicker 里找不到 for (const bp of)')
  assert.doesNotMatch(code.slice(0, loopAt), /\bbp\./, '循环体外面引用了 bp，运行时必 ReferenceError')
  // 链接只能拿到具体那张蓝图的 id 之后才定得下来 —— 所以赋值必须落在循环里。
  assert.match(code.slice(loopAt), /page\.href\s*=/, '「去蓝图页」的 href 要在挑中蓝图之后才赋值')
})

console.log('PASS ' + passed)
