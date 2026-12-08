/**
 * 蓝图数据层：所有服务端读写都从这里过。
 *
 * 页面状态仍由 state 持有（DOM 与状态耦合很紧，硬搬会丢交互），
 * 这里负责“怎么问服务端”和“失败时谁兜底”，动作回调由页面注册到 actions。
 */
export function createBlueprintStore({ api, state }) {
  if (typeof api !== 'function') throw new TypeError('createBlueprintStore 需要 api 函数')
  if (!state) throw new TypeError('createBlueprintStore 需要 state')

  const q = (value) => encodeURIComponent(String(value == null ? '' : value))
  const actions = {}

  const store = {
    state,
    actions,

    /** 页面把本地动作注册进来：检查器和键盘都只认这里的方法。 */
    bind(next = {}) {
      Object.assign(actions, next)
      return store
    },

    async list() {
      return api('/blueprints')
    },

    async loadList() {
      const data = await api('/blueprints')
      return data.blueprints || []
    },

    async load(id) {
      return api('/blueprint?id=' + q(id))
    },

    async create(body) {
      return api('/blueprint/from-template', { method: 'POST', body })
    },

    async templates() {
      const data = await api('/blueprint/templates')
      return data.templates || []
    },

    async saveNode(payload) {
      return api('/blueprint/node', { method: 'POST', body: payload })
    },

    async deleteNode(blueprintId, nodeId) {
      return api('/blueprint/node?action=delete&blueprintId=' + q(blueprintId) + '&nodeId=' + q(nodeId), {
        method: 'POST',
        body: { blueprintId, id: nodeId },
      })
    },

    async reorder(blueprintId, nodeId, direction) {
      return api('/blueprint/reorder', {
        method: 'POST',
        body: { blueprintId, id: nodeId, direction },
      })
    },

    async adopt(blueprintId, memoryId, parentId = null) {
      return api('/blueprint/adopt', {
        method: 'POST',
        body: { blueprintId, memoryId, parentId },
      })
    },

    async candidates(blueprintId, text, limit = 8) {
      const data = await api('/blueprint/candidates?id=' + q(blueprintId) + '&q=' + q(text) + '&limit=' + q(limit))
      return data.candidates || []
    },

    /** 新建导入蓝图前还没有蓝图 id，按工作区直接搜。 */
    async candidatesInWorkspace(workspace, text, limit = 8) {
      const data = await api(
        '/blueprint/candidates?workspace=' + q(workspace) + '&q=' + q(text) + '&limit=' + q(limit),
      )
      return data.candidates || []
    },

    async publishes(blueprintId, limit = 20) {
      return api('/blueprint/publishes?id=' + q(blueprintId) + '&limit=' + q(limit))
    },

    async listPublishes(blueprintId, limit = 20) {
      return store.publishes(blueprintId, limit)
    },

    async preview(blueprintId) {
      return api('/blueprint/preview?id=' + q(blueprintId))
    },

    async previewPublish(blueprintId) {
      return store.preview(blueprintId)
    },

    async publish(blueprintId, revision) {
      if (!revision) throw new Error('发布前要先预演，缺少 revision')
      return api('/blueprint/publish', {
        method: 'POST',
        body: { id: blueprintId, expectedRevision: revision },
      })
    },

    async rollback(blueprintId, publishId) {
      return api('/blueprint/rollback', {
        method: 'POST',
        body: { id: blueprintId, publishId },
      })
    },

    async restore(blueprintId, nodes) {
      return api('/blueprint/restore', {
        method: 'POST',
        body: { blueprintId, nodes },
      })
    },

    async updateMeta(blueprintId, patch) {
      return api('/blueprint?id=' + q(blueprintId), { method: 'POST', body: patch })
    },

    async remove(blueprintId) {
      return api('/blueprint?action=delete&id=' + q(blueprintId), { method: 'POST', body: { id: blueprintId } })
    },

    async trash() {
      const data = await api('/blueprint/trash')
      return data.trash || []
    },

    async restoreTrash(blueprintId) {
      return api('/blueprint/trash/restore', { method: 'POST', body: { id: blueprintId } })
    },

    async purgeTrash(blueprintId) {
      return api('/blueprint/trash/purge', { method: 'POST', body: { id: blueprintId } })
    },

    async duplicate(blueprintId) {
      return api('/blueprint/duplicate', { method: 'POST', body: { id: blueprintId } })
    },

    async exportOne(blueprintId) {
      return api('/blueprint/export?id=' + q(blueprintId))
    },

    async importOne(payload) {
      return api('/blueprint/import', { method: 'POST', body: payload })
    },
  }

  return store
}
