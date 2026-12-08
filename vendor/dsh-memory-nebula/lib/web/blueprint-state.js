/**
 * 蓝图编辑器的纯状态工具。
 *
 * 这里不碰 DOM、不发请求：保存队列、选中回退、深链解析都能在 Node 里单测。
 */

/**
 * 决定 ?id= 该打开哪张蓝图。
 * - 没带 id：有列表就第一张，没有就是空态
 * - 带了且命中：打开它
 * - 带了但不命中：明确报 missing，不静默回退
 */
export function resolveBlueprintId(list, requestedId) {
  const rows = Array.isArray(list) ? list : []
  if (rows.length === 0) return { id: null, error: 'empty' }
  if (!requestedId) return { id: rows[0].id, error: null }
  const hit = rows.find((row) => row.id === requestedId)
  return hit ? { id: hit.id, error: null } : { id: null, error: 'missing' }
}

/**
 * 重载节点后把选中放回一个仍然存在的位置。
 * 优先原选中；原节点没了就回根层；没有根层就第一个节点。
 */
export function reconcileSelection(prevNodes, nextNodes, selectedId) {
  const next = Array.isArray(nextNodes) ? nextNodes : []
  if (next.length === 0) return null
  if (selectedId && next.some((node) => node.id === selectedId)) return selectedId
  const ids = new Set(next.map((node) => node.id))
  const root = next.find((node) => !node.parentId || !ids.has(node.parentId))
  return (root || next[0]).id
}

/** 某节点自己 + 全部下游：拖拽换父时不能把父挂到自己子树里。 */
export function descendantsOf(nodes, id) {
  const out = new Set([id])
  let grew = true
  while (grew) {
    grew = false
    for (const node of nodes) {
      if (node.parentId && out.has(node.parentId) && !out.has(node.id)) {
        out.add(node.id)
        grew = true
      }
    }
  }
  return out
}

/**
 * 工作区是否已经钉死。
 *
 * 发布过的节点带着旧工作区的 memory_id；再换库，下一次发布会在新库里查不到它们。
 * 所以只要发布过、或任一节点已经有 memory_id，编辑页就不给换下拉。
 */
export function blueprintWorkspaceLocked(blueprint, nodes = []) {
  if (!blueprint) return false
  if (String(blueprint.status || '') === 'published') return true
  return (Array.isArray(nodes) ? nodes : []).some((node) => Boolean(node && node.memoryId))
}

/**
 * 编辑历史：保存有限个快照，撤销/重做只在快照间移动。
 *
 * 语义按“状态栈”而不是“命令栈”：push 记下当前状态，undo 返回上一个状态；
 * 撤销后再 push 会清空 redo，和编辑器直觉一致。最多保留 limit 个状态（含当前）。
 */
export function createHistory({ limit = 50 } = {}) {
  const max = Math.max(1, Math.floor(Number(limit) || 50))
  let current = null
  let past = []
  let future = []

  return {
    push(snapshot) {
      if (current !== null) {
        past.push(current)
        while (past.length + 1 > max) past.shift()
      }
      current = snapshot
      future = []
      return snapshot
    },

    undo() {
      if (past.length === 0) return null
      future.push(current)
      current = past.pop()
      return current
    },

    redo() {
      if (future.length === 0) return null
      past.push(current)
      current = future.pop()
      return current
    },

    canUndo() {
      return past.length > 0
    },

    canRedo() {
      return future.length > 0
    },

    current() {
      return current
    },

    clear() {
      current = null
      past = []
      future = []
    },
  }
}

/**
 * 串行保存队列。
 *
 * 关键约束：同一 key 只保留最后一笔；飞行中来的新输入进入下一次保存，不丢；
 * 失败时把 pending 留在队列里，下一次 flush/retry 继续。
 */
export function createSaveQueue({ save, delay = 700, onStatus } = {}) {
  if (typeof save !== 'function') throw new TypeError('createSaveQueue: save 必须是函数')

  const pending = new Map()
  // pump() 会把 pending 整体取走；飞行中的这一批要单独留着，退出兜底才看得到。
  let activeEntries = []
  let timer = null
  let inFlight = null
  let disposed = false
  let version = 0
  let savedVersion = 0
  let savedAt = 0
  let lastError = null
  let state = 'idle'

  const snapshot = () => ({
    state,
    pending: pending.size,
    version,
    savedVersion,
    savedAt,
    // 关闭页面时不能只看 pending：飞行中的旧请求 + 未入队的输入同样会丢。
    unsaved: pending.size > 0 || inFlight !== null || state === 'saving' || state === 'error',
    error: lastError ? String(lastError.message || lastError) : null,
  })

  function emit() {
    if (typeof onStatus === 'function') onStatus(snapshot())
  }

  function setState(next) {
    state = next
    emit()
  }

  function clearTimer() {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }

  function arm() {
    clearTimer()
    if (disposed || pending.size === 0) return
    timer = setTimeout(() => {
      timer = null
      void pump().catch(() => {})
    }, Math.max(0, Number(delay) || 0))
  }

  function pump() {
    if (disposed) return Promise.resolve()
    if (inFlight) return inFlight
    if (pending.size === 0) {
      if (state === 'pending') setState('idle')
      return Promise.resolve()
    }

    const entries = [...pending.entries()]
    activeEntries = entries
    pending.clear()
    setState('saving')

    const run = (async () => {
      let firstError = null
      for (const [key, item] of entries) {
        try {
          await save(item.payload, { key, version: item.version })
          savedVersion = Math.max(savedVersion, item.version)
          savedAt = Date.now()
          lastError = null
        } catch (err) {
          firstError = err
          lastError = err
          // 失败时只把“没有被更新版本顶掉”的那笔放回去。
          if (!pending.has(key)) pending.set(key, item)
          break
        }
      }

      if (firstError) {
        setState('error')
        throw firstError
      }
      setState(pending.size === 0 && savedVersion >= version ? 'saved' : 'pending')
      if (pending.size > 0) arm()
    })()

    // 定时器路径不能留下未处理的 rejection；flush() 仍然拿到原始 promise。
    run.catch(() => {})
    inFlight = run.finally(() => {
      activeEntries = []
      inFlight = null
    })
    return inFlight
  }

  return {
    push(payload, key = 'default') {
      if (disposed) return 0
      version += 1
      pending.set(String(key), { payload, version })
      lastError = null
      setState('pending')
      arm()
      return version
    },

    async flush() {
      clearTimer()
      let firstError = null
      while (!disposed && (pending.size > 0 || inFlight)) {
        try {
          if (inFlight) await inFlight
          else await pump()
        } catch (err) {
          firstError = firstError || err
          break
        }
      }
      if (firstError) throw firstError
      return snapshot()
    },

    async retry() {
      clearTimer()
      if (pending.size > 0 || inFlight) return this.flush()
      return snapshot()
    },

    /**
     * 退出兜底专用：飞行中的一批 + 还没发出去的，按 key 合并，后来的覆盖先来的。
     * 只读快照，不改变队列状态；payload 由调用方决定怎么发。
     */
    pendingEntries() {
      const merged = new Map(activeEntries)
      for (const [key, item] of pending) merged.set(key, item)
      return [...merged.entries()].map(([key, item]) => ({ key, payload: item.payload, version: item.version }))
    },

    /**
     * 一笔保存成功后，把同一个 key 里排队的后续 payload 的基准版本推到新值。
     * 队列是串行的，所以飞行中的那一笔刚回来时，后面的还没发；不推就会把
     * “自己刚写完的版本”误判成“别人改的版本”，连续输入必然撞 409。
     */
    rebase(key, expectedUpdatedAt) {
      const item = pending.get(key)
      if (!item || !item.payload || typeof item.payload !== 'object') return false
      item.payload.expectedUpdatedAt = expectedUpdatedAt
      return true
    },

    /** 用户选择采用服务器版本时，丢掉这个 key 的本地待发项，避免下一轮又把它写回去。 */
    drop(key) {
      const had = pending.delete(key)
      if (pending.size === 0) clearTimer()
      return had
    },

    status: snapshot,

    dispose() {
      disposed = true
      clearTimer()
      pending.clear()
      activeEntries = []
      setState('idle')
    },
  }
}
