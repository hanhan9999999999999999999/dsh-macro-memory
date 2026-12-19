/**
 * 验收：CI 矩阵（PLAN-UNIVERSAL §16 / P2-6）。
 *
 * 检的是「三平台全绿才发版」这条纪律有没有落在文件里，而不是落在口头：
 *   C1  两个 workflow 在位（ci.yml / release.yml）
 *   C2  矩阵是三个平台 × Node 主版本，且那个版本满足 package.json 的 engines
 *   C3  每个 job 都有 timeout-minutes；测试 job 有 checkout 与 setup-node
 *   C4  ci.yml 里没有 publish——发版只在 release.yml，且由 tag 触发
 *   C5  ci.yml 可被复用（workflow_call），release 才能等它跑完
 *   C6  没有 continue-on-error（不掩盖失败）；mac 上的 SEA 用 runner.os 守卫，不是「忽略失败」
 *   C7  release.yml：tag 只有 v*、publish 依赖 test、复用的就是 ci.yml
 *   C8  release.yml：tag 与 package.json 版本必须同号（先判再发）
 *   C9  release.yml：凭据只从 secrets 取，没有凭据时明说「这次不发」而不是静默成功
 *   C10 release.yml：两个 npm 包都发（同一份代码的两个名字）+ Release 附件带 SHA256SUMS
 *   C11 失败时把日志带走（upload-artifact + if: failure()）
 *   C12 旧仓库名仍能解析（改名后 301；这条是 PLAN §16 第 2 条要求的）
 *   C13 ci.yml 的 --only 名单里每个名字都能在 check-all 的 STEPS 里找到（改名后不许静默跑空集）
 *   C14 YAML 形状：没有 tab、没有行尾空格、缩进是 2 的倍数
 *   C15 原生崩溃码认得出（0xC0000005 / 0xC00000FD / 0xC0000409），普通退出码不认
 *   C16 check-all 只对原生崩溃重跑，且最多一次（once(1) → once(2)，没有 once(3)）
 *   C17 超时与普通 FAIL 不进入重跑（预算是墙、真红不许被拖成假绿）
 *   C18 重跑必须留名：输出点名第一次的码，第二次的日志单独一份
 *   C19 探针 import 的每个 tools/*.mjs 都在 git 索引里（本地有、CI 上没有的那类红）
 *   C19b 阴性对照：清单里少一个文件必须被点名（判据不许恒绿）
 *   C22 check-all 拼出来的 tools 路径也在 git 索引里（`--import` 钩子不许被 `_*.mjs` 吞掉）
 *   C22b 阴性对照：假钩子必须被点名
 *   C20 三支可移植判据与全量 job 必须真的在 ci.yml 里
 *   C20b 阴性对照：改名一支必须被点名
 *   C21 deep 的结局写成匿名可读的 commit status（--json → deep-status），退出码不被吞
 *   C21b 阴性对照：删掉写 status 那一步必须被点名
 *   C23 全量 job 的 checkout 必须是完整历史（fetch-depth: 0）——check-market 要读老 commit
 *   C23b 阴性对照：改成浅克隆必须被点名
 *   C28 全量排在发布面体检之前，且发布面 always() 跑（发布面先红不许把全量吃掉）
 *   C28b 缺 deep.json 时说「没跑到全量」，不许把没跑栽成「判据红了」
 *   C30 版本检查覆盖英文 README 与 docs 总览，九处对齐
 *   C31 --nebula 用独立引擎目标，主版本与引擎各写各的
 *   C32 非法版本参数/未知选项/多余版本/--check 混用一律拒绝且不改盘
 *
 * 诚实说明：这一支是**静态判据**——它证「文件里该有的都在」，证不了「GitHub 上跑得过」。
 * 第一次 push 之后的真实运行记录才算数（与 build-sea 那次同样的教训：静态判据证材料对）。
 *
 * 用法：node tools/probe-ci.mjs
 */
import { existsSync, readFileSync, readdirSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { root } from './_root.mjs'
import { NATIVE_CRASH_CODES, isNativeCrash } from './native-crash.mjs'

let pass = 0
let fail = 0
function check(name, cond, detail = '') {
  if (cond) {
    pass += 1
    console.log(`PASS  ${name}  ${detail}`)
  } else {
    fail += 1
    console.log(`FAIL  ${name}  ${detail}`)
  }
}

const CI_PATH = join(root, '.github', 'workflows', 'ci.yml')
const REL_PATH = join(root, '.github', 'workflows', 'release.yml')
const ci = existsSync(CI_PATH) ? readFileSync(CI_PATH, 'utf8') : ''
const rel = existsSync(REL_PATH) ? readFileSync(REL_PATH, 'utf8') : ''
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const checkAllSrc = readFileSync(join(root, 'tools', 'check-all.mjs'), 'utf8')

// C1
check(
  'C1 两个 workflow 在位',
  ci.length > 0 && rel.length > 0,
  `ci.yml ${ci.length} B · release.yml ${rel.length} B`
)

// C2 矩阵与 engines 对齐
const osList = (ci.match(/^\s+os:\s*\[([^\]]*)\]/m)?.[1] ?? '').split(',').map((s) => s.trim()).filter(Boolean)
const nodeList = (ci.match(/^\s+node:\s*\[([^\]]*)\]/m)?.[1] ?? '').split(',').map((s) => s.trim().replace(/['"]/g, '')).filter(Boolean)
const engineMin = Number((String(pkg.engines?.node ?? '').match(/(\d+)/) ?? [])[1] ?? 0)
const nodeOkEverywhere = nodeList.length > 0 && nodeList.every((v) => Number(v.split('.')[0]) >= engineMin)
const platOk = ['windows', 'macos', 'ubuntu'].every((k) => osList.some((o) => o.toLowerCase().startsWith(k)))
check(
  'C2 矩阵是三个平台 × Node 主版本，且满足 engines',
  platOk && nodeOkEverywhere,
  `os ${osList.join('/')} · node ${nodeList.join('/')} · engines ${pkg.engines?.node}`
)

// C3 超时与基本步骤（复用别人的 job 不能设 timeout，只要求「有 steps 的 job 都设了」）
function jobsOf(text) {
  const seg = text.split(/^jobs:\s*$/m)[1] ?? ''
  const out = []
  let cur = null
  for (const line of seg.split('\n')) {
    const m = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line)
    if (m) {
      cur = { name: m[1], lines: [] }
      out.push(cur)
      continue
    }
    if (cur) cur.lines.push(line)
  }
  return out.map((j) => ({ name: j.name, body: j.lines.join('\n') }))
}
const allJobs = jobsOf(ci).concat(jobsOf(rel))
const withSteps = allJobs.filter((j) => /\n\s+steps:/.test('\n' + j.body))
const missingTimeout = withSteps.filter((j) => !/timeout-minutes:\s*\d+/.test(j.body)).map((j) => j.name)
check(
  'C3 有 steps 的 job 都设了 timeout-minutes；测试 job 有 checkout 与 setup-node',
  withSteps.length >= 2 && missingTimeout.length === 0 && /uses: actions\/checkout@/.test(ci) && /uses: actions\/setup-node@/.test(ci),
  `${allJobs.length} 个 job（${withSteps.length} 个带 steps）${missingTimeout.length ? '，缺 timeout：' + missingTimeout.join(', ') : ''}`
)

// C4 CI 里不发版
check(
  'C4 ci.yml 里没有 publish（发版只在 release.yml，且由 tag 触发）',
  !/npm\s+publish/.test(ci) && /tags:\s*\['v\*'\]/.test(rel) && /npm\s+publish/.test(rel),
  'ci 只验，release 才发'
)

// C5 可被复用
check(
  'C5 ci.yml 可被复用（workflow_call），release 才能等它跑完',
  /workflow_call:/.test(ci) && /uses:\s*\.\/\.github\/workflows\/ci\.yml/.test(rel),
  'release 的 test job 就是这一份'
)

// C6 不掩盖失败
const noContinueOnError = !/continue-on-error/.test(ci) && !/continue-on-error/.test(rel)
const macGuard = /if:\s*runner\.os\s*!=\s*'macOS'/.test(ci)
check(
  'C6 没有 continue-on-error；mac 上的 SEA 用 runner.os 守卫',
  noContinueOnError && macGuard,
  noContinueOnError ? '没有「忽略失败」的开关' : '出现了 continue-on-error'
)

// C7 release 结构
// [0.30.2] 二进制改成四平台矩阵之后，发版要等的从「测试」变成「测试 + 四份二进制」：
// 只等测试就发版，Release 里会缺平台附件，Homebrew formula 又得回去吃占位符。
// 判据直接钉住矩阵的四个 target 名——少一个都算红，因为 formula 用的就是这四个名字。
const REL_TARGETS = ['linux-x64', 'linux-arm64', 'mac-arm64', 'mac-x64']
const relTargetsMissing = REL_TARGETS.filter((t) => !new RegExp(`target:\\s*${t}\\s*$`, 'm').test(rel))
check(
  'C7 release.yml：publish 等 test 与四平台二进制（少一个平台 formu 就得吃占位符）',
  /needs:\s*\[test(?:,\s*binaries)?\]/.test(rel) &&
    /^ {2}test:\s*$/m.test(rel) &&
    /^ {2}binaries:\s*$/m.test(rel) &&
    /^ {2}publish:\s*$/m.test(rel) &&
    relTargetsMissing.length === 0,
  relTargetsMissing.length ? `矩阵缺 target：${relTargetsMissing.join(', ')}` : `四个 target 齐（${REL_TARGETS.join(' / ')}）`
)

// C8 tag 与版本同号
check(
  'C8 release.yml：tag 与 package.json 版本必须同号，先判再发',
  /GITHUB_REF_NAME#v/.test(rel) && /require\('\.\/package\.json'\)\.version/.test(rel) && /test "\$tag" = "\$ver"/.test(rel),
  '改版本再打 tag'
)

// C9 凭据只在 secrets，没有就不发
check(
  'C9 凭据只从 secrets 取；没有凭据时明说「这次不发」而不是静默成功',
  /NODE_AUTH_TOKEN:\s*\$\{\{\s*secrets\.NPM_TOKEN\s*\}\}/.test(rel) &&
    /if \[ -z "\$\{NODE_AUTH_TOKEN:-\}" \]/.test(rel) &&
    /这次不发 npm/.test(rel),
  '不猜、不静默、不假装发过'
)

// C10 两包 + Release 附件
check(
  'C10 两个 npm 包都发，Release 附件带 SHA256SUMS',
  /build-dual\.mjs --apply --pack/.test(rel) && /for tgz in/.test(rel) && /gh release create|gh release upload/.test(rel) && /SHA256SUMS\.txt/.test(rel),
  '两个名字 + 每个平台一份产物'
)

// C11 失败日志
check(
  'C11 失败时把日志带走（upload-artifact + if: failure()）',
  /uses: actions\/upload-artifact@/.test(ci) && /if:\s*failure\(\)/.test(ci),
  '否则 runner 一销毁就只剩一行红'
)

// C12 两个仓库名的可达性（当前名必须活；改名目标允许还没生效）
const curUrl = /https:\/\/github\.com\/\$?\{?owner\}?\/dsh-macro-memory/.test(ci) || /github\.com\/[^\s"']+\/dsh-macro-memory/.test(ci)
const nextUrl = /https:\/\/github\.com\/\$?\{?owner\}?\/macro-memory/.test(ci) || /github\.com\/[^\s"']+\/macro-memory/.test(ci)
const allow404 = /^\s*404\)/m.test(ci) && ci.includes('不判红')
const oldRed = /旧名解析不了/.test(ci)
check(
  'C12 两个仓库名都探：当前名必须 200/301/302，改名目标允许 404（改名之前不判红，只钉「两个名字不许同时死」）',
  curUrl && nextUrl && /200\|301\|302/.test(ci) && allow404 && !oldRed,
  `${curUrl ? '有当前名' : '缺当前名'} / ${nextUrl ? '有改名目标' : '缺改名目标'} / ${allow404 ? '404 分支带说明' : '缺 404 说明'}`
)

// C13 --only 名单与 check-all 的 STEPS 对得上
const onlyList = (ci.match(/--only=([^\s\\]+)/)?.[1] ?? '').split(',').filter(Boolean)
const knownSteps = [...checkAllSrc.matchAll(/'tools\/([A-Za-z0-9_.-]+\.mjs)'/g)].map((m) => m[1])
const unknown = onlyList.filter((n) => !knownSteps.some((f) => f.includes(n)))
check(
  'C13 ci.yml 的 --only 名单每个名字都能在 check-all 的 STEPS 里找到',
  onlyList.length >= 5 && unknown.length === 0,
  `${onlyList.length} 个名字${unknown.length ? '，认不出：' + unknown.join(', ') : '，全部对得上'}`
)

// C14 YAML 形状
const shape = []
for (const [file, text] of [['ci.yml', ci], ['release.yml', rel]]) {
  text.split('\n').forEach((line, i) => {
    if (/\t/.test(line)) shape.push(`${file}:${i + 1} 有 tab`)
    if (/\s+$/.test(line) && line.trim() !== '') shape.push(`${file}:${i + 1} 行尾有空格`)
    const indent = line.length - line.trimStart().length
    if (line.trim() !== '' && indent % 2 !== 0) shape.push(`${file}:${i + 1} 缩进 ${indent} 不是 2 的倍数`)
  })
}
check('C14 YAML 形状：没有 tab、没有行尾空格、缩进是 2 的倍数', shape.length === 0, shape.slice(0, 3).join(' · ') || '干净')

// C15 崩溃码的行为（不是抄常量，是真调函数）
const crashYes = [3221225477, 3221225725, 3221226505, -1073741819, 0xc0000409]
const crashNo = [0, 1, 2, 127, 3221225478, null, undefined, 'SIGKILL']
const yesOk = crashYes.every((c) => isNativeCrash(c) === true)
const noOk = crashNo.every((c) => isNativeCrash(c) === false)
check(
  'C15 原生崩溃码认得出，普通退出码不认',
  yesOk && noOk && NATIVE_CRASH_CODES.length === 3,
  `认：0xC0000005/0xC00000FD/0xC0000409（含 int32 负数）· 不认：0/1/127/null/undefined/signal`,
)

// C16 只对崩溃重跑、最多一次
check(
  'C16 check-all 只对原生崩溃重跑，且最多一次',
  /const first = once\(1\)/.test(checkAllSrc) &&
    /!isNativeCrash\(first\.code\)\) return first/.test(checkAllSrc) &&
    /const second = once\(2\)/.test(checkAllSrc) &&
    !/once\(3\)/.test(checkAllSrc),
  'once(1) → 命中崩溃码 → once(2)',
)

// C17 超时与普通 FAIL 都不重跑
check(
  'C17 超时与普通 FAIL 不进入重跑（预算是墙、真红不许被拖成假绿）',
  /if \(first\.ok \|\| first\.timedOut \|\| !isNativeCrash\(first\.code\)\) return first/.test(checkAllSrc),
  '三个出口都在 isNativeCrash 之前',
)

// C18 重跑留名
check(
  'C18 重跑必须留名：输出点名第一次的码，第二次日志单独一份',
  checkAllSrc.includes('↻ 第一次死于原生崩溃') &&
    checkAllSrc.includes('.try${attempt}') &&
    checkAllSrc.includes('retriedSteps') &&
    checkAllSrc.includes('原生崩溃重跑'),
  '汇总段 + 单支行 + *.try2.log',
)

// C19 探针 import 的每个 tools 文件都必须入库
//
// 0.28.x 的教训：`tools/_home-pointer.mjs` 被 `.gitignore` 的 `_*.mjs` 挡在仓库外，
// 四个探针（core / rrf / mcp / share）import 它 → 每次 tag 触发的 CI 在三平台同时
// ERR_MODULE_NOT_FOUND，release job 被 skip，npm 与 Release 一个都没发出去，
// 而本机 check-all 全绿。判据只认 git 索引：磁盘上有没有不算数。
function untrackedImports(sources, tracked) {
  const missing = []
  for (const { name, src } of sources) {
    for (const m of src.matchAll(/from\s+'\.\/([A-Za-z0-9_.-]+\.mjs)'/g)) {
      if (!tracked.has(`tools/${m[1]}`)) missing.push(`${name} → tools/${m[1]}`)
    }
  }
  return missing
}

const toolsDir = join(root, 'tools')
const toolNames = readdirSync(toolsDir).filter((f) => f.endsWith('.mjs'))
const toolSources = toolNames.map((name) => ({ name, src: readFileSync(join(toolsDir, name), 'utf8') }))
const lsFiles = spawnSync('git', ['ls-files', 'tools'], { cwd: root, encoding: 'utf8' })
const trackedTools = new Set(
  String(lsFiles.stdout || '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean),
)
const realMissing = untrackedImports(toolSources, trackedTools)
check(
  'C19 探针 import 的每个 tools 文件都在 git 索引里（本地有、CI 上没有的那类红）',
  lsFiles.status === 0 && realMissing.length === 0,
  realMissing.length > 0
    ? `没入库：${realMissing.join(' · ')}`
    : `${toolSources.length} 个探针，相对 import 全部已入库`,
)

// 阴性对照的样本串要拼出来：直接写进源码会被上面那条扫描当成真 import（自己踩过）
const ghostSrc = "import { a } from './" + '__ghost_not_tracked.mjs' + "'"
const ghost = untrackedImports([{ name: 'x.mjs', src: ghostSrc }], trackedTools)
check(
  'C19b 阴性对照：清单里少一个文件必须被点名',
  ghost.length === 1 && ghost[0].includes('__ghost_not_tracked.mjs'),
  ghost.length === 1 ? '点名了假文件（判据不是恒绿）' : `没收住：${JSON.stringify(ghost)}`,
)

// C22 check-all 自己拼出来的 tools 路径也必须入库
//
// 0.59.3 的踩点：干净 checkout 靠 `--import <钩子>` 补裸说明符的落点，而钩子文件叫
// `tools/_resolve.mjs`——`.gitignore` 第 21 行是 `_*.mjs`，于是它只在本机存在。
// C19 只扫源码里那种相对 import 的写法，钩子是命令行参数、扫不到，CI 上 146 支会一起因为
// 「--import 指向的文件不存在」启动失败。所以这里把 check-all 里 `join(root, 'tools', '...')`
// 这种拼出来的路径也逐个对一遍索引。
function untrackedToolRefs(src, tracked) {
  const missing = []
  for (const m of src.matchAll(/join\(\s*root\s*,\s*'tools'\s*,\s*'([A-Za-z0-9_.-]+\.mjs)'\s*\)/g)) {
    if (!tracked.has('tools/' + m[1])) missing.push('tools/' + m[1])
  }
  return missing
}
const hookMissing = untrackedToolRefs(checkAllSrc, trackedTools)
check(
  'C22 check-all 拼出来的 tools 路径都在 git 索引里（--import 钩子不许被 .gitignore 吞掉）',
  lsFiles.status === 0 && hookMissing.length === 0,
  hookMissing.length > 0 ? `没入库：${hookMissing.join(' · ')}` : '钩子文件已入库',
)
const ghostHook = untrackedToolRefs("join(root, 'tools', '" + '__ghost_hook.mjs' + "')", trackedTools)
check(
  'C22b 阴性对照：假钩子必须被点名',
  ghostHook.length === 1 && ghostHook[0].includes('__ghost_hook.mjs'),
  ghostHook.length === 1 ? '点名了假文件（判据不是恒绿）' : `没收住：${JSON.stringify(ghostHook)}`,
)

// C20 那三支「不装依赖、不连宿主」的判据必须真的在 CI 里跑，外加一份全量
//
// 0.59.3 的来路：这三支以前一条都不在 CI 里。理由写在注释里——「verify 要宿主契约」
// 「骨架检查是本机的事」——两条都不成立：verify 自己 stub 了 dsh-llm，真正卡住它的是
// 干净 checkout 里没有 node_modules 时的裸说明符；骨架检查卡住它的是 CRLF 让体积大
// 0.5 KB。两支修成可移植之后，判据也得跟着钉住「CI 里必须出现这三行」，
// 否则下一次重构 workflow 时它们又会悄悄消失，而没人会注意到红不红。
const CI_REQUIRED = [
  ['node verify.mjs', '宿主侧装配契约'],
  ['node tools/skeleton.mjs --check', '骨架文档同步'],
  ['node tools/check-client-bundle.mjs', '客户端产物没被手改'],
]
const missingInCi = (text) => {
  const out = CI_REQUIRED.filter(([needle]) => !text.includes(needle)).map(([, label]) => label)
  // 全量那行现在是 `run: |` 里的多行脚本（要 tee 出日志），不能只认单行形态：
  // 钉住「deep job 这一段里出现了 node tools/check-all.mjs」，别处出现不算。
  const deep = text.match(/\n {2}deep:\n([\s\S]*?)(?=\n {2}[A-Za-z0-9_-]+:\n|$)/)
  if (!deep || !/node tools\/check-all\.mjs/.test(deep[1])) out.push('全量 check-all')
  return out
}
const ciMissing = missingInCi(ci)
check(
  'C20 ci.yml 里真的跑 verify / 骨架检查 / 客户端产物检查，并有一份全量 check-all',
  ciMissing.length === 0,
  ciMissing.length ? `缺：${ciMissing.join(' · ')}` : `${CI_REQUIRED.length} 支逐条在位 + 全量 job`,
)

// 阴性对照：把 verify 那行改名，判据必须点名它（不许恒绿）
const cutCi = ci.replace('node verify.mjs', 'node verify.disabled.mjs')
const cutMissing = missingInCi(cutCi)
check(
  'C20b 阴性对照：删掉/改名一支必须被点名',
  cutMissing.includes(CI_REQUIRED[0][1]) && cutMissing.length === 1,
  cutMissing.length === 1 ? `点名了「${cutMissing[0]}」（判据不是恒绿）` : `没收住：${JSON.stringify(cutMissing)}`,
)

// C24 发布面体检必须真的在 CI 里跑，而且必须「tag 不在就跳过」
//
// 来路：0.59.3 发完，tag / Release / npm 全绿，唯独 formula 那四个 sha256 还是上一次构建的值。
// 这批事实全在仓库之外——本地 verify 与 doctor 看不见，deep 的 143 支也看不见；唯一的探针
// `tools/check-release.mjs` 只有人想起来才会跑。判据把这一步钉进 ci.yml，并且钉住它的两半：
// `--if-released`（否则版本号一往前、tag 还没打，每次推 main 都红）与 GITHUB_TOKEN
// （runner 的出口 IP 是共用的，匿名 60 次/小时很容易被别人用光）。
const releaseProblem = (text) => {
  const step = text.match(/\n {6}- name: 发布面体检[^\n]*\n([\s\S]*?)(?=\n {6}- |\n {2}[A-Za-z0-9_-]+:\n|$)/)
  if (!step) return 'ci.yml 里没有「发布面体检」这一步'
  const body = step[1]
  if (!/run: node tools\/check-release\.mjs/.test(body)) return '这一步没跑 check-release'
  if (!/--if-released/.test(body)) return '少了 --if-released（开发期会把「还没发」判成红）'
  if (!/GITHUB_TOKEN: \$\{\{ github\.token \}\}/.test(body)) return '没带 GITHUB_TOKEN（匿名额度会被共用出口 IP 用光）'
  return null
}
const releaseIssue = releaseProblem(ci)
check(
  'C24 ci.yml 真的跑发布面体检（check-release --if-released + token）',
  releaseIssue === null,
  releaseIssue ?? '在位：tag 不在就跳过，tag 在就逐条判',
)

// 阴性对照：把 run 行里的 --if-released 抽掉，判据必须点名这一条（不许只认「有这一步」）。
// 注意别改注释里那处字样——第一版就是这么写的，注释里的 `--if-released` 先被替换掉，
// run 行没动，判据照样绿，阴性对照自己成了恒绿。
const releaseCut = releaseProblem(ci.replace('node tools/check-release.mjs --if-released', 'node tools/check-release.mjs'))
check(
  'C24b 阴性对照：抽掉 --if-released 必须被点名',
  releaseCut === '少了 --if-released（开发期会把「还没发」判成红）',
  releaseCut ? `点名了「${releaseCut}」` : '没收住：判据恒绿',
)

// C21 失败清单必须能被「不在登录态的人」读到
//
// 来路：公开仓库的 Actions 日志同样要凭据才读得到（`/actions/jobs/<id>/logs` 匿名 403），
// 于是「deep 红了」在仓库外只有一个红叉：哪一支红的、红在哪一句，全得登录去看。
// Linux 上的失败只有 CI 能复现（本机没 WSL、没 Docker），看不到细节就只能一轮一轮瞎猜——
// 每一轮八分钟。处方是让 job 自己把结局写成 commit status（匿名可读、140 字一条）。
// 这一条钉住两件事：deep 得产出结构化汇总（`--json`），且必须交给 deep-status 去写；
// 另外退出码要留住，否则「红了也没红」，`needs` 就成了摆设。
const deepBlock = (text) => text.match(/\n {2}deep:\n([\s\S]*?)(?=\n {2}[A-Za-z0-9_-]+:\n|$)/)?.[1] ?? ''
const statusSrc = existsSync(join(root, 'tools', 'deep-status.mjs')) ? readFileSync(join(root, 'tools', 'deep-status.mjs'), 'utf8') : ''

const c21Missing = (text) => {
  const d = deepBlock(text)
  return [
    ['deep 产出结构化汇总', /node tools\/check-all\.mjs --json > deep\.json/.test(d)],
    ['退出码留住（红了 job 就得红）', /exit "\$code"/.test(d)],
    ['结局交给 deep-status 写', /node tools\/deep-status\.mjs deep\.json/.test(d)],
    ['工具真的会写 status（POST /statuses/<sha>）', /\/statuses\/\$\{sha\}/.test(statusSrc)],
    ['绿也留痕（deep-ok），不是只在红的时候说话', statusSrc.includes("context: 'deep-ok'") && /state: 'success'/.test(statusSrc)],
    ['红的时候带第一条 FAIL 原文', statusSrc.includes('s.firstFail') && statusSrc.includes('DESC_LIMIT')],
    ['崩了也留栈（crash 分条写）', statusSrc.includes('deep-crash-') && statusSrc.includes('report.crash')],
    ['连 JSON 都没有时去读 stderr 尾巴', statusSrc.includes('deep.log') && statusSrc.includes('diagnoseNoJson')],
    ['check-all 崩了也走同一份 schema', checkAllSrc.includes("process.on('uncaughtException', crashReport)") && checkAllSrc.includes('crash: frames') && checkAllSrc.includes('jsonWritten = true')],
  ]
    .filter(([, ok]) => !ok)
    .map(([label]) => label)
}
const c21Bad = c21Missing(ci)
check(
  'C21 deep 的结局写成匿名可读的 commit status，且退出码不被吞',
  c21Bad.length === 0,
  c21Bad.length ? `缺：${c21Bad.join(' · ')}` : '8 条接线到位（含崩溃留栈与 stderr 尾巴）',
)
const cut21 = c21Missing(ci.replace(/node tools\/deep-status\.mjs deep\.json/, 'true'))
check(
  'C21b 阴性对照：删掉写 status 那一步必须被点名',
  c21Bad.length === 0 && cut21.length === 1 && cut21[0] === '结局交给 deep-status 写',
  cut21.length === 1 ? `点名了「${cut21[0]}」（判据不是恒绿）` : `没收住：${JSON.stringify(cut21)}`,
)

// C23 全量 job 必须拿完整历史：浅克隆会让读历史的探针红得莫名其妙
//
// 来路：`check-market` 要证明市场索引点名的 commit 真实存在、是 HEAD 的祖先、且那些
// commit 里的 package.json 就是索引写的版本。`actions/checkout` 默认 fetch-depth: 1，
// 这些 commit 一个都不在——在 LF 副本里我第一次跑全量时，它红成
// 「commit 在本仓里真实存在 9ccbb09…」，红的话里没有一个字提到浅克隆。
// 判据只认 deep 这一段里的 `fetch-depth: 0`：矩阵那三支不读历史，不需要为它多花时间。
const shallowMissing = (text) => {
  const d = deepBlock(text)
  return /actions\/checkout@v4\s*\n\s*with:\s*\n\s*fetch-depth:\s*0/.test(d) ? [] : ['全量 job 的 checkout 没有 fetch-depth: 0']
}
const shallowBad = shallowMissing(ci)
check(
  'C23 全量 job 拿完整历史（check-market 要读老 commit，浅克隆必红）',
  shallowBad.length === 0,
  shallowBad.length ? `缺：${shallowBad.join(' · ')}` : 'fetch-depth: 0 在位',
)
const cutShallow = shallowMissing(ci.replace(/fetch-depth:\s*0/, 'fetch-depth: 1'))
check(
  'C23b 阴性对照：改成浅克隆必须被点名',
  shallowBad.length === 0 && cutShallow.length === 1,
  cutShallow.length === 1 ? '点名了浅克隆（判据不是恒绿）' : `没收住：${JSON.stringify(cutShallow)}`,
)


// C25 tag 触发的 CI：Release 与 npm 在那一趟里都还没产出（前者由后面的 job 产出、
// 后者由发版后本机 publish），发布面体检不能把这件「还没到」判成红，否则发版永远卡在第一步。
// 判据分两半：ci.yml 真的把开关递进去；check-release 真的认这个开关，而且只跳这两项。
// 开关从 0.59.12 起写在 deep **job 级**：同一个开关既要喂「发布面体检」（Release / npm 还没产出），
// 也要喂「全量」那一步的 check-market（索引必然落后一版）——以前只喂前者，后者于是必红，
// 复用的 test job 跟着红，release.yml 的二进制与发版两个 job 全 skip，Release 永不产出。
// 所以这里钉的是「deep job 里有这个开关」，不再钉「它挂在发布面体检那几步里」；步骤级写法同样算数。
const AWAIT_LINE = /MACRO_AWAIT_PUBLISH:\s*\$\{\{\s*startsWith\(github\.ref, 'refs\/tags\/'\)\s*&&\s*'1'\s*\|\|\s*'0'\s*\}\}/
const deepStart = ci.indexOf('\n  deep:')
const deepJob = (() => {
  if (deepStart < 0) return ''
  const rest = ci.slice(deepStart + 1)
  const nextJob = rest.match(/\n  [A-Za-z][A-Za-z0-9_-]*:\s*\n/)
  return nextJob ? rest.slice(0, nextJob.index) : rest
})()
const awaitWired = AWAIT_LINE.test(deepJob) && /node tools\/check-release\.mjs/.test(deepJob)
check(
  'C25 tag 触发的 CI 给发布面体检传 MACRO_AWAIT_PUBLISH',
  awaitWired,
  awaitWired ? 'deep job 里带了这个开关（job 级即可，步骤级也认）' : 'ci.yml 没把「tag 触发」这件事告诉 check-release',
)
const crPath = join(root, 'tools', 'check-release.mjs')
const cr = existsSync(crPath) ? readFileSync(crPath, 'utf8') : ''
const awaitHonored =
  /argv\.includes\('--await-publish'\)/.test(cr) &&
  /process\.env\.MACRO_AWAIT_PUBLISH\s*===\s*'1'/.test(cr) &&
  (cr.match(/if \(awaitPublish\)/g) || []).length === 2
check(
  'C25b check-release 认这个开关，且只跳 Release 与 npm 两项',
  awaitHonored,
  awaitHonored
    ? '参数 + env 两条入口，两处 if (awaitPublish)'
    : '要么没认开关，要么跳的项不止 Release/npm（判据会被放大成免检）',
)

// C25c 发布面体检的「正文与 CHANGELOG 一致」必须拿 **tag 时刻** 的原文比。
// 0.68.0 发完之后又在同一段里补了 P205/P206，main 的 deep job 立刻红在 1863 vs 1967：
// 补记明明属于下一版，却让已发出的 Release 看起来写错了。期望值改从 tag 读（本地 git show，
// CI 没取 tag 就按 ref 读仓库），读不到才退回工作区；不许反过来。
const tagNotesCmp =
  /async function notesAtTag\(/.test(cr) &&
  /\(await notesAtTag\(tag\)\) \|\| localNotes/.test(cr) &&
  /contents\/docs\/CHANGELOG\.md\?ref=/.test(cr) &&
  /正文与 tag 时刻的 CHANGELOG 不一致/.test(cr)
check(
  'C25c Release 正文按 tag 时刻的 CHANGELOG 核对（发版后补记不许打红 main）',
  tagNotesCmp,
  tagNotesCmp ? 'tag 原文优先 + 仓库 API 兜底 + 读不到才退回工作区' : '还在拿工作区 CHANGELOG 比旧 Release，每补记一次就假红一次',
)

// C27 check-market 也得认同一个开关。tag 那一趟索引**必然**落后一版：条目要写 40 位 commit，
// 而那个 commit 就是这次 tag 指向的提交本身，先写索引写不出 commit、先打 tag 索引就一定旧。
// 0.59.11 因此卡死过一整轮：deep 红在 check-market → test 红 → 二进制/发版全 skip → 索引没理由改。
// 判据三半：认开关、只在「落后」时跳、「索引超前」这条硬判据还在（跳不等于免检）。
const cmPath = join(root, 'tools', 'check-market.mjs')
const cm = existsSync(cmPath) ? readFileSync(cmPath, 'utf8') : ''
const cmAwait =
  /process\.env\.MACRO_AWAIT_PUBLISH\s*===\s*'1'/.test(cm) &&
  /if \(awaitPublish && indexBehind\)/.test(cm) &&
  /check\(cmpVer\(versions\[0\], pkg\.version\) <= 0, '索引不超前于 package\.json 版本'/.test(cm)
check(
  'C27 check-market 认 await 开关，但「索引超前」照红',
  cmAwait,
  cmAwait ? '落后记 SKIP + 超前硬判 + 其余判据一条不放' : 'tag 那趟会红在索引版本上，发版流程会被自己卡死',
)
// 跳过必须出声：check-all 只认「行首 SKIP 行 + 一行 FAIL 都没有」这一种跳过，
// 偷偷退 0 会把它记成 PASS 进账，等于把「还没发」洗成「已经对」。
const cmSkipVoice = /console\.log\(`SKIP {2}\$\{label\}/.test(cm) && /SKIP \$\{skipped\} 条/.test(cm)
check(
  'C27b 跳过要出声（行首 SKIP + 末尾点名 N 条），不许退 0 装绿',
  cmSkipVoice,
  cmSkipVoice ? 'skip() 打印行首 SKIP，末尾另点一句' : '跳过不说话，check-all 会把它当 PASS 记账',
)

// C26 CI 检出的是**轻量 ref**：v0.59.4 的 tag 明明是 annotated，runner 上 `cat-file -t`
// 却只看到 commit，发版第一关就被判红。判据钉住「本地说不是就问远端」。
const peeledSafe =
  /async function tagKind\(\)/.test(cr) &&
  /git\/ref\/tags\/\$\{tag\}/.test(cr) &&
  /if \(local === 'tag'\) return 'tag'/.test(cr)
check(
  'C26 轻量检出下 annotated 判据会问远端（v0.59.4 就卡在这）',
  peeledSafe,
  peeledSafe ? '本地判 commit 时回落 API 的 git/ref/tags' : 'check-release 只看本地 cat-file：CI 上永远判 lightweight',
)

// [0.66.0] 发布面体检曾经排在全量**前面**：npm 还没 publish 时它先红，job 立刻结束，
// 全量一次都没跑、deep.json 不存在，deep-status 却写「全量判据红了」——把「没跑」栽给探针。
// 判据钉两件事：顺序（全量在前）与措辞（缺 JSON 时说「没跑到」而不是「红了」）。
const deepStatusSrc = readFileSync(join(root, 'tools', 'deep-status.mjs'), 'utf8')
const iDeep = ci.indexOf('name: 全量（')
const iRelease = ci.indexOf('name: 发布面体检')
const releaseAlways = /name: 发布面体检[\s\S]{0,200}?if: always\(\)/.test(ci)
const orderSafe = iDeep > 0 && iRelease > iDeep && releaseAlways
check(
  'C28 全量排在发布面体检之前，且发布面 always() 跑（红也要先把全量跑完）',
  orderSafe,
  orderSafe ? '全量 → deep-status → 发布面体检（always）' : `顺序：全量@${iDeep} 发布面@${iRelease} always=${releaseAlways}`,
)
const missingSafe = /_missing: missing/.test(deepStatusSrc) && /全量这次没跑/.test(deepStatusSrc) && /e\?\.code === 'ENOENT'/.test(deepStatusSrc)
check(
  'C28b 缺 deep.json 时说「没跑到全量」，不许把没跑栽成「判据红了」',
  missingSafe,
  missingSafe ? 'ENOENT 单独措辞并带 _missing' : 'deep-status 仍把缺文件写成「全量判据红了」',
)

// [local-patch 2026-12-15 P302] skeleton.mjs 的模块清单依赖 readdir 顺序，Linux/macOS 上排序与 Windows 不同。
// 造两棵顺序相反的临时树，比对 --stdout 是否逐字一致；逆序实现把 readdirSync 的返回倒过来。
{
  const c29 = mkdtempSync(join(tmpdir(), 'skeleton-order-'))
  try {
    mkdirSync(join(c29, 'lib', 'macro'), { recursive: true })
    mkdirSync(join(c29, 'vendor', 'v'), { recursive: true })
    mkdirSync(join(c29, 'docs'), { recursive: true })
    mkdirSync(join(c29, 'tools'), { recursive: true })
    writeFileSync(join(c29, 'package.json'), JSON.stringify({ name: 'x', version: '1.0.0', main: 'lib/index.js' }))
    writeFileSync(join(c29, 'lib', 'b.js'), 'export function b() {}\n')
    writeFileSync(join(c29, 'lib', 'a.js'), 'export const a = 1\n')
    writeFileSync(join(c29, 'lib', 'macro', 'z.js'), 'export function z() {}\n')
    writeFileSync(join(c29, 'lib', 'macro', 'a.js'), 'export function a() {}\n')
    writeFileSync(join(c29, 'vendor', 'v', 'z.js'), 'export function z() {}\n')
    writeFileSync(join(c29, 'vendor', 'v', 'a.js'), 'export function a() {}\n')
    writeFileSync(join(c29, 'docs', 'B.md'), 'B')
    writeFileSync(join(c29, 'docs', 'A.md'), 'A')
    const skelSrc = readFileSync(join(root, 'tools', 'skeleton.mjs'), 'utf8')
    writeFileSync(join(c29, 'tools', 'skeleton-normal.mjs'), skelSrc)
    writeFileSync(
      join(c29, 'tools', 'fs-wrap.mjs'),
      [
        "import fs from 'node:fs'",
        'export const readFileSync = fs.readFileSync',
        'export const writeFileSync = fs.writeFileSync',
        'export const existsSync = fs.existsSync',
        'export const statSync = fs.statSync',
        'export function readdirSync(...args) { const out = fs.readdirSync(...args); return Array.isArray(out) ? out.slice().reverse() : out }',
        '',
      ].join('\n'),
    )
    writeFileSync(
      join(c29, 'tools', 'skeleton-reverse.mjs'),
      skelSrc.replace("from 'node:fs'", "from '" + './' + "fs-wrap.mjs'"),
    )
    const runSkel = (name) => spawnSync(process.execPath, [`tools/${name}`, '--stdout'], { cwd: c29, encoding: 'utf8' })
    const normal = runSkel('skeleton-normal.mjs')
    const reverse = runSkel('skeleton-reverse.mjs')
    const same = normal.status === 0 && reverse.status === 0 && normal.stdout === reverse.stdout
    check(
      'C29 骨架生成与 readdir 顺序无关（逆序目录输出逐字相同）',
      same,
      same ? `两份均 ${normal.stdout.length} B，模块按路径排序` : `normal ${normal.status}/${normal.stdout.length} B · reverse ${reverse.status}/${reverse.stdout.length} B`,
    )
  } finally {
    try {
      rmSync(c29, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}

{
  const bump = spawnSync(process.execPath, [join(root, 'tools', 'bump-version.mjs'), '--check'], { cwd: root, encoding: 'utf8' })
  const output = `${bump.stdout ?? ''}${bump.stderr ?? ''}`
  const covered = bump.status === 0 && output.includes('README.en 首段「Current version」') && output.includes('docs/README 的「当前版本」')
  check('C30 版本号检查覆盖英文 README 与 docs 总览，且当前九处对齐', covered, covered ? 'bump-version --check 九处通过' : output.split('\n').filter((line) => line.startsWith('FAIL')).join('；') || `exit ${bump.status}`)
}

{
  const c31 = mkdtempSync(join(tmpdir(), 'macro-bump-'))
  try {
    for (const rel of ['package.json', 'lib/index.js', 'tools/baselines.json', 'packaging/homebrew/macro-memory.rb', 'README.md', 'README.en.md', 'docs/README.md', 'docs/EVAL-CLAIMS.md', 'docs/CHANGELOG.md', 'tools/bump-version.mjs', 'vendor/dsh-memory-nebula/package.json']) {
      mkdirSync(dirname(join(c31, rel)), { recursive: true })
      writeFileSync(join(c31, rel), readFileSync(join(root, rel)))
    }
    writeFileSync(join(c31, 'docs/CHANGELOG.md'), '> **98.76.0 里程碑**\n\n' + readFileSync(join(c31, 'docs/CHANGELOG.md'), 'utf8'))
    const runBump = (...args) => spawnSync(process.execPath, [join(c31, 'tools/bump-version.mjs'), ...args], { cwd: c31, encoding: 'utf8' })
    const applied = runBump('98.76.0', '--nebula', '1.11.80', '--apply')
    const mainVer = JSON.parse(readFileSync(join(c31, 'package.json'), 'utf8')).version
    const engineVer = JSON.parse(readFileSync(join(c31, 'vendor/dsh-memory-nebula/package.json'), 'utf8')).version
    const mainDocs = ['README.md', 'README.en.md', 'docs/README.md'].map((rel) => readFileSync(join(c31, rel), 'utf8'))
    const independent = applied.status === 0 && mainVer === '98.76.0' && engineVer === '1.11.80' && mainDocs[0].includes('当前版本 **98.76.0**') && mainDocs[1].includes('Current version **98.76.0**') && mainDocs[2].includes('- 当前版本：`98.76.0`')
    check('C31 --nebula 以独立引擎版本落盘，主版本九处与引擎各归各', independent, `exit ${applied.status} · 主 ${mainVer} · 引擎 ${engineVer}`)

    const guarded = ['package.json', 'vendor/dsh-memory-nebula/package.json'].map((rel) => readFileSync(join(c31, rel), 'utf8')).join('|')
    const rejected = [runBump('98.77.0', '--nebula'), runBump('98.77.0', '--nebula', 'banana'), runBump('98.76.0', '--bogus'), runBump('--check', '--nebula', '1.11.80'), runBump('98.77.0', '98.78.0')]
    const unchanged = ['package.json', 'vendor/dsh-memory-nebula/package.json'].map((rel) => readFileSync(join(c31, rel), 'utf8')).join('|') === guarded
    const allRejected = rejected.every((r) => r.status !== 0)
    check('C32 缺值/非法引擎版本、未知参数、额外版本与 --check 混用都拒绝且不改盘', allRejected && unchanged, `exit ${rejected.map((r) => r.status).join(',')} · 门面${unchanged ? '未动' : '被改'}`)
  } finally {
    try {
      rmSync(c31, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}

console.log('')
if (fail === 0) {
  console.log(`ALL PASS  probe-ci：${pass}/${pass}`)
  console.log('注：这是静态判据，第一次 push 之后的真实运行记录才算数。')
  process.exit(0)
}
console.log(`FAILED  probe-ci：${pass} PASS / ${fail} FAIL`)
process.exit(1)
