/**
 * native-crash.mjs — 认「子进程死在原生层」的退出码。
 *
 * 为什么单独一份：`check-all.mjs` 要拿它决定「要不要重跑一次」，`probe-ci.mjs`
 * 要拿它测行为。两边各抄一份常量，改一处漏一处就会变成「重试形同虚设」或
 * 「普通失败被重试掩盖」，而这恰好是这一支最不该出的错。
 *
 * 只认「进程被原生层打死」的 NTSTATUS：
 *   0xC0000005 ACCESS_VIOLATION        读写了不该碰的地址（node:sqlite / WASM / 原生插件）
 *   0xC00000FD STACK_OVERFLOW          栈溢出
 *   0xC0000409 STACK_BUFFER_OVERRUN    栈缓冲越界，CRT 的 fail-fast
 * 不认退出码 1/2（脚本自己判红）、不认 null（被 timeout 杀掉，check-all 另有分支）、
 * 不认任何「正常退出但断言失败」的情况——那些重跑一次只会多花一趟时间、把真红拖成假绿。
 *
 * 同一个码在 Windows 上可能以有符号 int32 传进来（-1073741819），所以比较前统一 >>> 0。
 */
export const NATIVE_CRASH_CODES = Object.freeze([
  0xc0000005, // ACCESS_VIOLATION
  0xc00000fd, // STACK_OVERFLOW
  0xc0000409, // STACK_BUFFER_OVERRUN / fail-fast
])

/** 这个退出码是不是「死于原生崩溃」？（只接数字；signal / null / 字符串一律 false） */
export const isNativeCrash = (code) =>
  Number.isInteger(code) && NATIVE_CRASH_CODES.includes(code >>> 0)
