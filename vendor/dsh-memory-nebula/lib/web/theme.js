/* 主题三档：跟随系统 / 深色 / 浅色。
   这个文件必须在样式表之前同步加载：先落 data-theme，再让 CSS 上色，避免浅色档闪一帧深色。
   它不碰页面结构，只负责 <html data-theme>、按钮提示与 localStorage。 */
(function () {
  'use strict'

  var KEY = 'nebula.theme'
  var MODES = ['auto', 'light', 'dark']
  var LABEL = { auto: '跟随系统', light: '浅色', dark: '深色' }
  var NEXT = { auto: 'light', light: 'dark', dark: 'auto' }
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null

  function stored() {
    try {
      var value = localStorage.getItem(KEY)
      return MODES.indexOf(value) >= 0 ? value : null
    } catch (_) {
      return null
    }
  }

  function read() {
    return stored() || 'auto'
  }

  function resolved(mode) {
    if (mode === 'light' || mode === 'dark') return mode
    return mq && mq.matches ? 'light' : 'dark'
  }

  function store(mode) {
    try { localStorage.setItem(KEY, mode) } catch (_) { /* 无痕模式只影响下次打开 */ }
  }

  function paintMeta(value) {
    var meta = document.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', value === 'light' ? '#F4F1EA' : '#080A0F')
  }

  function paintButton(button, mode) {
    if (!button) return
    var tip = '主题：' + LABEL[mode] + '（点击切换）'
    button.title = tip
    button.setAttribute('aria-label', tip)
    button.dataset.mode = mode
    button.dataset.themeMode = mode
  }

  function apply(mode, options) {
    var next = MODES.indexOf(mode) >= 0 ? mode : 'auto'
    var value = resolved(next)
    document.documentElement.setAttribute('data-theme', value)
    document.documentElement.style.colorScheme = value
    paintMeta(value)
    var opts = options || {}
    var button = opts.button || document.getElementById('btnTheme') || document.getElementById('btn-theme')
    paintButton(button, next)
    if (opts.remember) store(next)
    // CSS 变量换完了，但 canvas 是画上去的：通知渲染器按新主题重画一帧。
    // 页面可能还没启动（首帧 apply），没有监听者时这个事件自然无害。
    try {
      window.dispatchEvent(new CustomEvent('nebula:theme', { detail: { mode: next, value: value } }))
    } catch (_) { /* 老浏览器没有 CustomEvent 构造器时忽略 */ }
    return next
  }

  function cycle(options) {
    return apply(NEXT[read()] || 'auto', options)
  }

  function bind(button) {
    if (!button || button.dataset.themeBound === '1') {
      paintButton(button, read())
      return
    }
    button.dataset.themeBound = '1'
    paintButton(button, read())
    button.addEventListener('click', function () { cycle({ remember: true, button: button }) })
  }

  // 首帧：同步落主题，不能等 DOMContentLoaded。
  apply(read(), { remember: false })

  function boot() {
    paintMeta(resolved(read()))
    bind(document.getElementById('btnTheme') || document.getElementById('btn-theme'))
    if (mq && mq.addEventListener) {
      mq.addEventListener('change', function () {
        if (read() === 'auto') apply('auto', { remember: false })
      })
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot)
  else boot()

  window.NebulaTheme = { key: KEY, modes: MODES.slice(), read: read, resolved: resolved, apply: apply, cycle: cycle, bind: bind }
})()
