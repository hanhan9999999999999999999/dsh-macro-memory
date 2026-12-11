// [local-patch 2026-12-11 P3-8] 这段原来以 <script>…</script> 内联在 index.html 里，
// 页面 CSP 就不得不开 script-src 'unsafe-inline'。抽成外部文件后，内联脚本一条不剩，
// CSP 只留 'self' + 本机独立引擎的端口。
//
// 三维视图脚本可能还没被宿主进程认识（宿主跑旧代码时 404）→ 回落到本机独立引擎。
// 静态文件由服务端 no-store 发出，不需要再拼时间戳。
;(function () {
  var s = document.createElement('script')
  s.src = 'space3d.js'
  s.onerror = function () {
    var t = document.createElement('script')
    t.src = 'http://127.0.0.1:7890/api/memory-nebula/space3d.js'
    document.head.appendChild(t)
  }
  document.head.appendChild(s)
})()
