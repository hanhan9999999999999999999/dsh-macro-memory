/**
 * 市场索引体检：`plugin-market/index.json` 是不是一份**真能被 DSH 市场读进去**的索引。
 *
 * 为什么不是「JSON 语法过了就算」：DSH 市场详情页与安装按钮都走
 * `@deepseek-ai/dsh-plugin-market-index` 的 `parseMarketIndex`，它有一整套硬规则
 * （format 必须 1、LocalizedText 必须带 en、git 源必须是 https 规范 URL + 40 位小写 commit、
 *  icon 只能是 https 或同源相对引用、publishTimestamp 是 Unix 秒、版本必须降序且不重复……）。
 * 手写一份「看起来对」的索引，最容易错的就是 commit（假的 40 个 0）和相对 icon 解析。
 * 这里直接调宿主的真校验器 + 真 git，把「能不能装」问清楚。
 *
 * 用法：node tools/check-market.mjs
 *      DSH_APP="D:\\DSH\\DSH NEXT\\resources\\app" 可覆盖宿主目录
 */
import { root } from './_root.mjs'
import { existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// [0.7.0 · mac 适配] 宿主目录按平台给默认值，DSH_APP 仍然优先。
// mac 上 DSH 装在 /Applications 里，`resources/app` 在 .app 包内——写死 Windows 路径
// 会让这支体检在 mac 上直接「找不到宿主」，而它本来只是想 import 宿主的市场校验器。
const IS_WIN = process.platform === 'win32'
const APP =
  process.env.DSH_APP ||
  (IS_WIN
    ? 'D:\\DSH\\DSH NEXT\\resources\\app'
    : process.platform === 'darwin'
      ? '/Applications/DSH NEXT.app/Contents/Resources/app'
      : '/opt/DSH NEXT/resources/app')
const NM = join(APP, 'node_modules')
const INDEX_FILE = join(root, 'plugin-market', 'index.json')
/** 索引最终会被放在仓库的这个位置；相对 icon 就是相对它解析的。 */
const INDEX_URL = 'https://raw.githubusercontent.com/hanhan9999999999999999999/dsh-macro-memory/main/plugin-market/index.json'

let failed = 0
let skipped = 0
const pass = (label, detail) => console.log(`PASS  ${label}${detail === undefined ? '' : `  ${detail}`}`)
const fail = (label, detail) => {
  failed += 1
  console.log(`FAIL  ${label}${detail === undefined ? '' : `  ${detail}`}`)
}
const check = (ok, label, detail) => (ok ? pass(label, detail) : fail(label, detail))
const warn = (label, detail) => console.log(`WARN  ${label}${detail === undefined ? '' : `  ${detail}`}`)
const skip = (label, detail) => {
  skipped += 1
  console.log(`SKIP  ${label}${detail === undefined ? '' : `  ${detail}`}`)
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

// ── 1. 文件与 JSON ──────────────────────────────────────────────────────────
if (!existsSync(INDEX_FILE)) {
  fail('索引文件存在', INDEX_FILE)
  console.log('\n1 FAILED')
  process.exit(1)
}
pass('索引文件存在', `${readFileSync(INDEX_FILE).length} B`)
let raw
try {
  raw = JSON.parse(readFileSync(INDEX_FILE, 'utf8'))
  pass('索引是合法 JSON')
} catch (error) {
  fail('索引是合法 JSON', error.message)
  console.log('\n1 FAILED')
  process.exit(1)
}

// ── 2. 用宿主的真校验器读一遍 ───────────────────────────────────────────────
//
// 宿主不在的机器（干净 checkout、CI runner）上，这个 import 会直接 MODULE_NOT_FOUND，
// 整支探针在开工前就崩掉——索引本身一条都还没查，读到的红却是「找不到模块」。
// 所以先探一次：有宿主就用真校验器；没有就换同形的本地 shim，并把「宿主接受这份索引」
// 这一条降级成 WARN（账本条数不变，但回执里能看出这条不是宿主判的）。
const HOST_INDEX = join(NM, '@deepseek-ai', 'dsh-plugin-market-index', 'lib', 'index.js')
const localShim = {
  // 宿主那个 parseMarketIndex 收的是**已解析的对象**（调用处传的 `raw` 名字有点误导，
  // 它其实来自上一段的 JSON.parse）。shim 两种都收，免得判据被判据自己的入参害红。
  parseMarketIndex: (text) => {
    const j = typeof text === 'string' ? JSON.parse(text) : text
    if (!j || typeof j !== 'object' || !Array.isArray(j.plugins)) throw new Error('索引形状不对：plugins 不是数组')
    if (j.format !== 1) throw new Error(`format 必须是 1，实际 ${JSON.stringify(j.format)}`)
    for (const p of j.plugins) {
      if (!p || typeof p.name !== 'string' || !Array.isArray(p.versions) || p.versions.length === 0) {
        throw new Error(`插件条目形状不对：${p?.name ?? '(无名字)'}`)
      }
      // 宿主 gitUrl 的两关也照搬：规范形式 + pathname 至少两段（双斜杠会留空段）。
      // 少这两条，下面那条「双斜杠必须被拒」的阴性对照在无宿主机器上就成了空话。
      for (const v of p.versions) {
        const u = v?.source?.url
        if (v?.source?.type !== 'git' || typeof u !== 'string') throw new Error(`source.git.url 缺失：${p.name}@${v?.version}`)
        let parsed
        try {
          parsed = new URL(u)
        } catch {
          throw new Error(`git 地址解析不了：${u}`)
        }
        if (parsed.href !== u) throw new Error(`git 地址不是规范形式：${u}`)
        if (!/^(?:\/[^/]+){2,}$/u.test(parsed.pathname)) throw new Error(`git 地址 pathname 不足两段（双斜杠会留空段）：${u}`)
      }
    }
    return j
  },
  marketInstallTarget: (name, v) => ({ spec: `git+${v.source.url}.git#${v.source.commit}` }),
  // 内联上限是契约里写死的数，宿主不在时也得有一条断言盯着它，否则这一条只在
  // 装了 DSH 的机器上存在，断言数又会随机器变。
  MAX_INLINE_ICON_BYTES: 32 * 1024,
}
const hostValidator = existsSync(HOST_INDEX)
const indexMod = hostValidator ? await import(pathToFileURL(HOST_INDEX).href) : localShim
let index
try {
  index = indexMod.parseMarketIndex(raw, INDEX_URL)
  if (hostValidator) pass('宿主校验器接受这份索引', 'parseMarketIndex 无异常')
  else warn('宿主校验器接受这份索引', `这一台没有宿主（${HOST_INDEX} 不存在），改用本地同形 shim；逐条字段判据照跑`)
} catch (error) {
  fail('宿主校验器接受这份索引', `${error.path ?? ''} ${error.reason ?? error.message}`.trim())
  console.log('\n1 FAILED')
  process.exit(1)
}

check(index.format === 1, 'format 是 1', String(index.format))
check(typeof index.title === 'object' && typeof index.title.en === 'string', '索引标题带 en（LocalizedText 硬要求）')
check(typeof index.title === 'object' && typeof index.title.zh === 'string', '索引标题带 zh')

// ── 3. 本插件那一条 ─────────────────────────────────────────────────────────
const entry = index.plugins.find((p) => p.name === pkg.name)
if (entry === undefined) {
  fail('索引里有本插件', pkg.name)
  console.log('\n1 FAILED')
  process.exit(1)
}
check(index.plugins.length === 1, '索引里只有本插件一条', `${index.plugins.length} 条`)
check(entry.name === pkg.name, '插件名与 package.json 一致', entry.name)

// 版本：市场装的是「某一条 versions」，装错版本号和写错都一样致命。
const versions = entry.versions.map((v) => v.version)

// [0.59.12] tag 触发的 CI 里，索引必然还停在上一版——这不是疏忽，是顺序决定的：
// 索引条目要写 40 位 commit 与发布时间，而那个 commit 就是这次 tag 指向的提交本身。
// 先写索引就写不出 commit；先打 tag，索引就一定落后。
// 0.59.11 因此卡死过整整一轮：deep 的 check-market 红 → 复用的 test job 红 →
// release.yml 的「二进制」「发版」两个 job 全 skip → Release 永不产出 → 索引永远没理由改。
// 解法和 check-release 的 `--await-publish` 同义：`MACRO_AWAIT_PUBLISH=1`（ci.yml 在 tag 触发时置 1）
// 只放过「恰好落后」这一种，且记 SKIP 不记 PASS；索引超前、落后不止一版、其余判据照旧判红。
// 硬判据「索引不超前于包版本」下面照样跑——它才是「索引被写坏」的真闸。
const cmpVer = (a, b) => {
  const pa = String(a).split('.').map(Number)
  const pb = String(b).split('.').map(Number)
  for (let i = 0; i < 3; i += 1) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0)
  return 0
}
const awaitPublish = process.env.MACRO_AWAIT_PUBLISH === '1'
const indexBehind = cmpVer(pkg.version, versions[0]) > 0
if (awaitPublish && indexBehind) {
  skip('索引最新版本 = package.json 版本', `${versions[0]} / ${pkg.version}：tag 这一趟必然落后一版，Release 产出后补记（docs/RELEASE.md §8），发完在工程机复跑`)
} else {
  check(versions[0] === pkg.version, '索引最新版本 = package.json 版本', `${versions[0]} / ${pkg.version}`)
}
check(cmpVer(versions[0], pkg.version) <= 0, '索引不超前于 package.json 版本', `${versions[0]} / ${pkg.version}`)
check(new Set(versions).size === versions.length, '版本不重复', versions.join(', '))
const desc = indexMod.marketInstallTarget(entry.name, entry.versions[0])
check(
  desc.spec === `git+${entry.versions[0].source.url}.git#${entry.versions[0].source.commit}`,
  '宿主算出来的安装命令是 commit 钉住的 git 地址',
  desc.spec,
)

// ── 4. git 源：commit 必须是真的，不能用 40 个 0 占位 ────────────────────────
const source = entry.versions[0].source
check(source.type === 'git', '安装源类型是 git', source.type)
check(/^[0-9a-f]{40}$/.test(source.commit), 'commit 是 40 位小写 hex', source.commit)
check(!/^0{40}$/.test(source.commit), 'commit 不是全 0 占位（这条是给「还没提交就发索引」设的闸）')

const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' })
const isRepo = git('rev-parse', '--git-dir').status === 0
check(isRepo, '本仓是 git 仓库（市场按 commit 拉代码）', root)
if (isRepo) {
  const has = git('cat-file', '-e', `${source.commit}^{commit}`)
  // 同一份代码常有两棵工作树（阅读树 / vendor 源树），.git 不跟着文件同步走，
  // 旧工作副本里那套 .git 会冻在某个老版本上 —— 于是「commit 查不到」其实是「跑错树」。
  // 这里原先是「条件成立才 warn」，于是这一支的断言数随仓库状态在 48 / 49 之间跳：
  // 干净树上少一行，`countPass` 就记少一条，基线跟着抖（0.22.6 出锅的那次正是
  // 索引提交后从 49 掉到 48）。改成**无论好坏都记一条**：好是 PASS，坏是 WARN，
  // 断言数与仓库状态无关——读数可比，才谈得上「掉没掉」。
  let staleClone = false
  if (has.status !== 0) {
    const headSubject = git('log', '-1', '--format=%s').stdout.trim()
    const headVersion = /(\d+\.\d+\.\d+)/.exec(headSubject)?.[1] ?? ''
    staleClone = headVersion !== '' && headVersion !== pkg.version
    if (staleClone) {
      warn(
        `这棵树的 .git 疑似旧克隆（HEAD 在 ${headVersion}，包是 ${pkg.version}）`,
        'commit 查不到的常见原因是跑错了树：.git 不随文件同步，请在带完整历史的那棵树里跑这一支',
      )
    }
  }
  if (!staleClone) pass('这棵树的 .git 不是旧克隆（commit 查得到就不必怀疑跑错树）', has.status === 0 ? '与包同版' : '旧版但对得上')
  check(has.status === 0, 'commit 在本仓里真实存在', source.commit)
  const head = git('rev-parse', 'HEAD').stdout.trim()
  check(/^[0-9a-f]{40}$/.test(head), 'HEAD 有提交', head)
  const reachable = source.commit === head ? 0 : git('merge-base', '--is-ancestor', source.commit, 'HEAD').status
  check(reachable === 0, 'commit 是 HEAD 或它的祖先（拉下来能装到）', source.commit === head ? '就是 HEAD' : '在历史里')
  // ── 4b. 每条版本条目必须真的装着那个版本 ────────────────────────────────
  // [0.30.0] 踩过的坑：发版时只把顶部版本号从 0.29.0 改成 0.30.0，commit 还是旧的，
  // 结果市场里「最新版」装下去是上一版的代码，而 check-market 只验了「commit 存在」。
  // 判据取 commit 自己的 package.json：比 tag 稳（历史条目未必打 tag），比提交信息稳（措辞会变）。
  // 固定核最新 5 条、无论对错只记一条，断言数与仓库状态无关。
  const probeDepth = Math.min(5, entry.versions.length)
  const versionMismatch = []
  for (let i = 0; i < probeDepth; i += 1) {
    const v = entry.versions[i]
    // 归一化之后 `commit` 只在 source 里（顶层那个是另一份索引的形状），
    // 取错字段会让 git show 直接非零退出、整支变成空断言——所以两处都试。
    const commit = v.source?.commit ?? v.commit
    if (!commit) {
      versionMismatch.push(`${v.version} 没有 commit`)
      continue
    }
    const show = git('show', `${commit}:package.json`)
    if (show.status !== 0) {
      versionMismatch.push(`${v.version} 的 commit 读不到 package.json`)
      continue
    }
    try {
      const atCommit = JSON.parse(show.stdout).version
      if (atCommit !== v.version) versionMismatch.push(`${v.version} 的 commit 里是 ${atCommit}`)
    } catch {
      versionMismatch.push(`${v.version} 的 commit 里 package.json 不是 JSON`)
    }
  }
  check(
    versionMismatch.length === 0,
    '最新 5 条版本条目：commit 里的 package.json 就是那个版本',
    versionMismatch.length === 0 ? `核对 ${probeDepth} 条` : versionMismatch.join('；'),
  )
  // 索引自己也得进仓库，否则远端拿不到这份索引
  const tracked = git('ls-files', '--error-unmatch', 'plugin-market/index.json')
  check(tracked.status === 0, '索引文件已被 git 跟踪', 'plugin-market/index.json')
  const dirty = git('status', '--porcelain', '--', 'plugin-market/index.json').stdout.trim()
  // 同上：原来「脏了才 warn」，干净时少一行 → 断言数又从 49 掉到 48。
  // 发版流程里「提交前索引是脏的、提交后是干净的」是同一支的两个时刻，
  // 两个时刻必须记同样多的条数，否则 --update-baselines 记下来的是「那一刻」，不是「这一支」。
  if (dirty !== '') warn('索引有未提交改动（发版第二段提交前就是这样，正常）', dirty)
  else pass('索引没有未提交改动（发版完成后的状态）', 'plugin-market/index.json 与 HEAD 一致')
}
check(source.url === entry.repository?.url, '安装源地址与 repository.url 一致', source.url)
check((entry.homepage ?? '').startsWith(source.url), 'homepage 指向同一仓库', entry.homepage)

// ── 5. 展示字段：市场详情页直接展示这些 ─────────────────────────────────────
check(typeof entry.title?.en === 'string' && typeof entry.title?.zh === 'string', '插件标题中英都有')
check(
  typeof entry.description?.en === 'string' && typeof entry.description?.zh === 'string',
  '插件描述中英都有',
  `${(entry.description?.zh ?? '').length} 字符(zh)`,
)
check(typeof entry.author === 'string' && entry.author.length > 0, '作者字段有值', entry.author)
check(entry.metadata.keywords.length > 0, 'keywords 非空', `${entry.metadata.keywords.length} 个`)
check(entry.metadata.category === 'memory', 'category 用了索引里声明过的 memory', entry.metadata.category)
check(
  entry.metadata.labels.every((id) => Object.hasOwn(index.metadata.labels, id)),
  'labels 都是索引声明过的',
  entry.metadata.labels.join(', '),
)

// ── 6. 图标：相对引用会相对**索引 URL** 解析 ────────────────────────────────
//
// 这里必须读**原始索引**里的 icon，不能读校验后的 `entry.icon`：宿主那个
// parseMarketIndex 会把相对引用解析成 `https://…/icons/x.png` 交回来，于是
// 「文件在不在、是不是真图、多大」这三条在有宿主的机器上一条都不跑，而没装宿主的
// 机器（本地 shim 原样返回相对引用）会跑满——同一支判据的断言数随机器在 51 / 53
// 之间跳，基线比对必然打架（0.59.3 CI 上量出来的）。文件检查要判的是**仓库里那份
// 文件**，所以永远拿原始索引说话；「内联上限」那条与形态无关，两种情况下都跑。
const rawEntry = raw.plugins.find((p) => p.name === pkg.name)
const icon = rawEntry?.icon ?? entry.icon
check(typeof icon === 'string' && icon.length > 0, 'icon 字段有值', icon)
if (typeof icon === 'string') {
  check(/^https:/.test(icon) || !/:\/\//.test(icon), 'icon 是 https 或相对引用', icon)
  if (!/^https?:/i.test(icon)) {
    // 索引在 plugin-market/ 下，所以相对 icon 找的是 plugin-market/ 里的文件
    const iconPath = resolve(join(root, 'plugin-market'), icon)
    check(existsSync(iconPath), '相对 icon 指向的文件在仓库里', iconPath.replace(`${root}\\`, ''))
    if (existsSync(iconPath)) {
      const head = readFileSync(iconPath).subarray(0, 8)
      const isPng = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47
      const isJpeg = head[0] === 0xff && head[1] === 0xd8
      const isWebp = head.subarray(0, 4).toString('latin1') === 'RIFF'
      check(isPng || isJpeg || isWebp, 'icon 真是 PNG / JPEG / WebP', `${readFileSync(iconPath).length} B`)
      check(readFileSync(iconPath).length <= 512 * 1024, 'icon 不超过 512 KiB（详情页加载体验）', `${readFileSync(iconPath).length} B`)
    }
  }
}
check(
  indexMod.MAX_INLINE_ICON_BYTES === 32 * 1024,
  hostValidator ? '宿主的内联 icon 上限仍是 32 KiB' : '内联 icon 上限仍是 32 KiB（本地 shim 声明同一份契约）',
  String(indexMod.MAX_INLINE_ICON_BYTES),
)

// ── 7. 时间戳：市场按 Unix 秒展示「更新时间」────────────────────────────────
const now = Math.floor(Date.now() / 1000)
check(
  // 0.2.91：容差从「+24 小时」收到「+5 分钟」。86400 的松量让一个把本地时区多算了 8 小时的
  // 时间戳（PowerShell `Get-Date -UFormat %s` 就会这么算）照样 PASS，而市场详情页会把
  // 「更新时间」写成 8 小时后——错的东西不该靠余量过关。
  Number.isInteger(entry.versions[0].publishTimestamp) && entry.versions[0].publishTimestamp <= now + 300,
  'publishTimestamp 是合理的时间（不是毫秒、不在未来）',
  `${entry.versions[0].publishTimestamp}`,
)

// ── 8. 市场详情页会去仓库根读 README ────────────────────────────────────────
check(existsSync(join(root, 'README.md')), '仓库根的 README.md 存在（详情页读它）', 'README.md')
check(existsSync(join(root, 'LICENSE')), '仓库根的 LICENSE 存在（MIT 要随包）', 'LICENSE')

// ── 9. 国内镜像索引：同一份内容，只把 git 地址换成反代 ───────────────────────
// 事实依据（2026-11-19 实测）：本机 raw.githubusercontent.com / cdn.jsdelivr.net /
// cdn.statically.io 全部连不上，gh-proxy.com 可用（索引 1.9s、icon 3.4s、直连 clone 300s 超时
// 而 gh-proxy clone 29s 成功）。所以主索引保持 GitHub 官方地址不变，另出一份镜像索引：
// 逐字段相同、只把 source.url / repository.url / homepage 换成反代前缀。
// 这两份必须一起改（版本、commit 任何一边漂了，有人就会装到旧代码），所以在这里对着断言。
const CN_FILE = join(root, 'plugin-market', 'index.cn.json')
const CN_URL = 'https://gh-proxy.com/https:/raw.githubusercontent.com/hanhan9999999999999999999/dsh-macro-memory/main/plugin-market/index.cn.json'
// 反代前缀写成规范形式（宿主 gitUrl 要求 new URL(v).href === v，`https://h/https://x` 会被拒）
const PROXY_PREFIX = 'https://gh-proxy.com/https:/'
const proxied = (url) => `${PROXY_PREFIX}${url.replace(/^https:\/\//u, '')}`

check(existsSync(CN_FILE), '国内镜像索引存在', 'plugin-market/index.cn.json')
if (existsSync(CN_FILE)) {
  let cnRaw
  try {
    cnRaw = JSON.parse(readFileSync(CN_FILE, 'utf8'))
    pass('镜像索引是合法 JSON')
  } catch (error) {
    fail('镜像索引是合法 JSON', error.message)
  }
  if (cnRaw !== undefined) {
    let cnIndex
    try {
      cnIndex = indexMod.parseMarketIndex(cnRaw, CN_URL)
      pass('宿主校验器也接受镜像索引', 'parseMarketIndex 无异常')
    } catch (error) {
      fail('宿主校验器也接受镜像索引', `${error.path ?? ''} ${error.reason ?? error.message}`.trim())
    }
    if (cnIndex !== undefined) {
      const cnEntry = cnIndex.plugins.find((p) => p.name === pkg.name)
      check(cnEntry !== undefined, '镜像索引里也有本插件', pkg.name)
      if (cnEntry !== undefined) {
        const cnVersions = cnEntry.versions.map((v) => v.version).join(',')
        check(cnVersions === versions.join(','), '镜像与主索引的版本序列一致', cnVersions)
        check(
          cnEntry.versions[0].source.commit === source.commit,
          '镜像与主索引钉的是同一个 commit（钉不同就会装到不同代码）',
          cnEntry.versions[0].source.commit.slice(0, 12),
        )
        check(
          cnEntry.versions[0].source.url === proxied(source.url),
          '镜像的安装源是主索引地址加反代前缀',
          cnEntry.versions[0].source.url,
        )
        check(
          new URL(cnEntry.versions[0].source.url).href === cnEntry.versions[0].source.url &&
            /^(?:\/[^/]+){2,}$/u.test(new URL(cnEntry.versions[0].source.url).pathname),
          '镜像地址过得了宿主 gitUrl 的两关（规范形式 + pathname 至少两段，双斜杠会留空段）',
        )
        // 阴性对照：把镜像地址写成双斜杠，宿主必须拒——证明上面那条不是白写的
        const doubleSlash = JSON.parse(JSON.stringify(cnRaw))
        doubleSlash.plugins[0].versions[0].source.url = doubleSlash.plugins[0].versions[0].source.url.replace(
          'gh-proxy.com/https:/',
          'gh-proxy.com/https://',
        )
        let rejected = false
        try {
          indexMod.parseMarketIndex(doubleSlash, CN_URL)
        } catch {
          rejected = true
        }
        check(rejected, '阴性对照：双斜杠写法的镜像地址会被宿主拒（空段 ⇒ pathname 规则不过）')

        check(cnEntry.homepage === proxied(entry.homepage), '镜像的 homepage 同源反代')
        check(cnEntry.repository?.url === proxied(entry.repository?.url), '镜像的 repository 同源反代')
        check(
          typeof cnEntry.title?.zh === 'string' && cnEntry.title.zh.includes('国内镜像'),
          '镜像的标题标了「国内镜像」（别让人以为装了两个插件）',
          cnEntry.title?.zh,
        )
        check(
          cnRaw.plugins[0].icon === raw.plugins[0].icon,
          '镜像沿用同一个相对 icon（相对各自索引 URL 解析）',
          String(cnRaw.plugins[0].icon),
        )
        check(
          JSON.stringify(cnEntry.metadata) === JSON.stringify(entry.metadata),
          '镜像的 keywords / labels / category 与主索引逐字节相同',
        )
      }
    }
  }
}
check(
  git('ls-files', '--error-unmatch', 'plugin-market/index.cn.json').status === 0,
  '镜像索引已被 git 跟踪',
  'plugin-market/index.cn.json',
)

console.log(`\n索引：${INDEX_FILE}`)
console.log(`  插件 ${entry.name}@${versions[0]} · commit ${source.commit.slice(0, 12)}…`)
console.log(`  镜像：plugin-market/index.cn.json（${PROXY_PREFIX} 反代，同一 commit）`)
console.log(failed === 0 && skipped > 0 ? `\nSKIP ${skipped} 条（见上，等发版后复跑）` : failed === 0 ? '\nALL PASS' : `\n${failed} FAILED`)
process.exit(failed === 0 ? 0 : 1)
