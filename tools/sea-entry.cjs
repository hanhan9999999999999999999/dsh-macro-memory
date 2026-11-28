/**
 * 单文件二进制的引导器（被 tools/build-sea.mjs 打进 SEA 主脚本位）。
 *
 * 为什么是 `.cjs` 而不是 `.mjs`：Node 的 SEA 把内嵌主脚本按 CommonJS 加载，
 * `.mjs` 主脚本在这台机器的 Node 24.17 上会报
 * 「Failed to load the ES module … set "type": "module"」——
 * 而单文件产物里没有外层 package.json 可以设 type。写成 CJS、用 `await import()`
 * 去加载解包出来的真入口，两种情况都成立。
 *
 * 它做四件事，别的什么都不做：
 *   1. 从自身拿记忆包（`node:sea` 的 `getAsset('bundle.mmb')`）；
 *   2. 校验包头 `MMB1` 并解出 manifest；
 *   3. 解到临时目录（按包的 sha256 前 16 位分目录，同一版只解一次）；
 *   4. 归一 `process.argv`（SEA 里 argv[1] 就是 exe 自己，会让 `slice(2)` 少一个参数）
 *      然后 `import()` 真正的 bin/macro-memory.mjs。
 */

const { createRequire } = require('node:module')
const { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } = require('node:fs')
const { createHash } = require('node:crypto')
const { tmpdir } = require('node:os')
const { dirname, join } = require('node:path')

const ASSET = 'bundle.mmb'

function die(msg, code) {
  process.stderr.write(String(msg) + '\n')
  process.exit(code)
}

async function boot() {
  const req = createRequire(process.execPath)
  let asset
  try {
    asset = req('node:sea').getAsset(ASSET)
  } catch (err) {
    die('macro-memory：这个可执行文件里没有记忆包（不是用 tools/build-sea.mjs 打出来的？）\n' + String((err && err.message) || err), 2)
  }

  const buf = Buffer.from(asset)
  const nl1 = buf.indexOf(0x0a)
  const nl2 = nl1 < 0 ? -1 : buf.indexOf(0x0a, nl1 + 1)
  if (nl1 < 0 || nl2 < 0 || buf.subarray(0, nl1).toString('utf8') !== 'MMB1') {
    die('macro-memory：记忆包头坏了（MMB1 标记不在）', 2)
  }

  let manifest
  try {
    manifest = JSON.parse(buf.subarray(nl1 + 1, nl2).toString('utf8'))
  } catch (err) {
    die('macro-memory：记忆包 manifest 不是 JSON\n' + String((err && err.message) || err), 2)
  }
  if (!manifest || !Array.isArray(manifest.files)) die('macro-memory：记忆包 manifest 里没有 files', 2)

  const dataStart = nl2 + 1
  const stamp = createHash('sha256').update(buf).digest('hex').slice(0, 16)
  // 共享 /tmp 的多用户机器（mac 默认就是）上，同版本包必须按 uid 分目录，
  // 否则 A 用户先解出来的文件 B 用户写不进去、也读不到。
  const uid = typeof process.getuid === 'function' ? '-u' + process.getuid() : ''
  const base = join(tmpdir(), 'macro-memory-sea-' + stamp + uid)
  const entry = join(base, 'bin', 'macro-memory.mjs')
  const bootShim = join(base, '_sea_boot.cjs')
  const shimBody =
    "const { pathToFileURL } = require('node:url')\n" +
    "import(pathToFileURL(process.argv[1]).href).catch((err) => {\n" +
    "  process.stderr.write('macro-memory 启动失败：' + String((err && err.stack) || err) + '\\n')\n" +
    '  process.exit(2)\n' +
    '})\n'

  if (!existsSync(entry)) {
    // 先解到临时目录再整体 rename：两个进程同时首启时，谁也不会读到解了一半的树
    const stage = base + '.tmp-' + process.pid + '-' + Date.now()
    try {
      for (const f of manifest.files) {
        const abs = join(stage, String(f.path))
        mkdirSync(dirname(abs), { recursive: true })
        writeFileSync(abs, buf.subarray(dataStart + f.offset, dataStart + f.offset + f.size))
      }
      writeFileSync(join(stage, '_sea_boot.cjs'), shimBody, 'utf8')
      renameSync(stage, base)
    } catch (err) {
      try {
        rmSync(stage, { recursive: true, force: true })
      } catch {
        // 清理失败不影响「另一个进程已经解好了」这个判断
      }
      if (!existsSync(entry)) throw err
    }
  }
  if (!existsSync(bootShim)) writeFileSync(bootShim, shimBody, 'utf8')

  // 后台服务要用「同一个二进制」起自己，而不是 node + 解包出来的脚本
  process.env.MACRO_MEMORY_SEA_BIN = process.execPath

  // SEA 里 argv = [exe, exe, ...用户参数]；直接 slice(2) 会少一个参数。
  const argv = process.argv.slice()
  if (process.env.MACRO_MEMORY_SEA_DEBUG === '1') process.stderr.write('ARGV ' + JSON.stringify(argv) + '\n')
  const skip = argv.length > 1 && argv[1] === process.execPath ? 2 : 1
  const userArgs = argv.slice(skip)
  process.argv.length = 0
  process.argv.push(process.execPath, entry, ...userArgs)

  // Node 26+ 的 SEA 内嵌上下文禁止直接 import(file://...)（ERR_UNKNOWN_BUILTIN_MODULE），
  // 交给磁盘上的 CJS 垫片转发到正常 ESM 加载路径（Node 24/26 通用）。
  createRequire(entry)(bootShim)
}

boot().catch((err) => {
  die('macro-memory 启动失败：' + String((err && err.stack) || err), 2)
})
