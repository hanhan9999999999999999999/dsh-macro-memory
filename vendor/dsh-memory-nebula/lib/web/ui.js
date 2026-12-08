/**
 * 页面内的对话框与状态条。
 *
 * 不依赖 window.prompt / window.confirm：Electron 下原生弹窗会被吞掉。
 * 所有节点都挂在页面已有的 #modalRoot / #toastRoot 上，方便主题只作用在 nebula 内。
 */

let activeModal = null

function doc() {
  return globalThis.document || null
}

function asNode(body) {
  const d = doc()
  if (!d) return null
  if (!body) return null
  if (typeof body === 'string') {
    const wrap = d.createElement('div')
    wrap.className = 'ui-modal-copy'
    wrap.innerHTML = body
    return wrap
  }
  if (body.nodeType === 1) return body
  return null
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
}

function focusables(root) {
  return [...root.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter(
    (el) => !el.disabled && el.offsetParent !== null,
  )
}

function restoreFocus(el) {
  if (el && typeof el.focus === 'function') {
    try {
      el.focus()
    } catch {
      /* 触发元素可能已经被重绘移除 */
    }
  }
}

/**
 * 打开一个原生 <dialog>。
 * 返回 { dialog, result, close }；result 在用户点某个 action 时 resolve 那个 value。
 */
export function openModal({ title = '', body = '', actions = [], onOpen, className = '' } = {}) {
  const d = doc()
  if (!d) return { dialog: null, result: Promise.resolve(null), close() {} }
  const root = d.getElementById('modalRoot')
  if (!root) throw new Error('页面缺少 #modalRoot')

  if (activeModal) activeModal.close(null)

  const opener = d.activeElement
  const dialog = d.createElement('dialog')
  dialog.className = 'ui-modal' + (className ? ' ' + className : '')
  dialog.setAttribute('aria-modal', 'true')
  dialog.innerHTML = `
    <div class="ui-modal-head">
      <h2>${escapeHtml(title)}</h2>
      <button type="button" class="ui-modal-x" data-close aria-label="关闭">✕</button>
    </div>
    <div class="ui-modal-body"></div>
    <div class="ui-modal-actions"></div>
  `

  const bodyBox = dialog.querySelector('.ui-modal-body')
  const node = asNode(body)
  if (node) bodyBox.appendChild(node)

  let settle
  const result = new Promise((resolve) => (settle = resolve))
  let closed = false

  function close(value = null) {
    if (closed) return
    closed = true
    if (activeModal && activeModal.dialog === dialog) activeModal = null
    try {
      if (dialog.open) dialog.close()
    } catch {
      /* 某些嵌入环境在移除前已经不在文档里 */
    }
    dialog.remove()
    restoreFocus(opener)
    settle(value)
  }

  const actionBox = dialog.querySelector('.ui-modal-actions')
  for (const action of actions) {
    const button = d.createElement('button')
    button.type = 'button'
    button.className =
      'btn' + (action.primary ? ' primary' : '') + (action.danger ? ' danger' : '') + (action.ghost ? ' ghost' : '')
    button.textContent = action.label
    button.disabled = Boolean(action.disabled)
    if (action.title) button.title = action.title
    button.addEventListener('click', async () => {
      if (action.onClick) {
        const value = await action.onClick({ dialog, close })
        if (value === false) return
        close(value === undefined ? action.value : value)
        return
      }
      close(action.value === undefined ? action.label : action.value)
    })
    actionBox.appendChild(button)
  }

  dialog.querySelector('[data-close]').addEventListener('click', () => close(null))
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault()
    close(null)
  })
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close(null)
  })
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      close(null)
      return
    }
    if (event.key === 'Enter' && event.target && event.target.tagName === 'INPUT') {
      const primary = [...actionBox.querySelectorAll('button')].find(
        (button) => button.classList.contains('primary') && !button.disabled,
      )
      if (primary) {
        event.preventDefault()
        primary.click()
      }
      return
    }
    if (event.key !== 'Tab') return
    const list = focusables(dialog)
    if (list.length === 0) return
    const first = list[0]
    const last = list[list.length - 1]
    if (event.shiftKey && d.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && d.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  })

  root.appendChild(dialog)
  activeModal = { dialog, close }
  dialog.showModal()

  const preferred = dialog.querySelector('input, textarea, select')
  const primary = actionBox.querySelector('.primary:not([disabled])')
  ;(preferred || primary || dialog.querySelector('[data-close]')).focus()
  if (preferred && typeof preferred.select === 'function' && preferred.tagName === 'INPUT') preferred.select()
  if (typeof onOpen === 'function') onOpen({ dialog, close })

  return { dialog, result, close }
}

export async function confirmDialog({
  title = '确认',
  message = '',
  confirmText = '确认',
  cancelText = '取消',
  danger = false,
} = {}) {
  const modal = openModal({
    title,
    body: `<p class="ui-modal-message">${escapeHtml(message)}</p>`,
    className: 'ui-modal-confirm',
    actions: [
      { label: cancelText, value: false, ghost: true },
      { label: confirmText, value: true, primary: true, danger },
    ],
  })
  return Boolean(await modal.result)
}

let toastTimer = null

export function toast(message, { tone = 'info', timeout = 2600 } = {}) {
  const d = doc()
  if (!d) return
  const root = d.getElementById('toastRoot')
  if (!root) return
  let item = root.querySelector('.ui-toast-live')
  if (!item) {
    item = d.createElement('div')
    item.className = 'ui-toast-live'
    root.appendChild(item)
  }
  item.className = 'ui-toast-live ui-toast-' + tone
  item.textContent = String(message)
  item.dataset.open = '1'
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    item.dataset.open = '0'
  }, Math.max(800, Number(timeout) || 2600))
}
