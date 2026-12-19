#!/usr/bin/env node
/**
 * macro-memory CLI —— 没有 DSH 时的全部入口。
 *
 *   macro-memory mcp                 起 MCP stdio 服务器（Codex / Claude / Cursor 接这个）
 *   macro-memory init                写配置，并打印各宿主的接线片段
 *   macro-memory trust [dir]         信任一个工作区的记忆库（等价 DSH 的 /meow-trust）
 *   macro-memory remember "…"        写一条记忆
 *   macro-memory search "…"          检索
 *   macro-memory read <id>           读一条
 *   macro-memory project <名字|*>    项目全景；* 只列项目索引
 *   macro-memory injection           看常驻注入文本（L0）
 *   macro-memory snapshot list       列出库快照（时间、大小、条数、与现库的差）
 *   macro-memory snapshot now        手动打一份快照
 *   macro-memory snapshot diff [s]   某份快照与现库逐项比
 *   macro-memory snapshot restore s  还原方案（默认只打印，--apply=<stamp> 才真做）
 *   macro-memory doctor              自检：引擎、库、信任、路径、四种假现场
 *   macro-memory serve               前台单写者服务（Ctrl-C 停）
 *   macro-memory serve --install-agent    装成用户级后台服务（launchd / systemd --user / 计划任务）
 *   macro-memory serve --uninstall-agent  卸掉后台服务（只删服务定义，不碰记忆库）
 *   macro-memory serve --install-agent --dry-run   只打印服务文件与命令，不写盘
 *   macro-memory ui --open           起管理界面并交给系统默认浏览器
 *   macro-memory stats               库与星图概况：各层条数、项目分布、库文件大小、星图节点
 *
 * 设计约束：只依赖 node 内置；不写任何全局状态；每条命令结束都关库、退出码明确
 * （0 成功 / 1 用法错 / 2 运行错），方便脚本判断。
 */

import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

// 平台相关的动作（打开浏览器、mac 提醒）都从这一处问，不在命令里直接读宿主
import { browserOpenSpec, isMac } from '../lib/macro/platform.js'
// 回执认字与库里同一份判据：`这次没改：…` 必须退非 0，否则脚本以为改成了（0.53.1）
import { projectAnswerKind, readAnswerKind, searchAnswerKind, updateAnswerKind } from '../lib/macro/contract.js'
import { loadConfig } from '../lib/core/config.js'
import { dbBrokenHelp, isDbBrokenError } from '../lib/core/dbbroken.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PKG_ROOT = path.resolve(HERE, '..')

/** 自报版本：直接读 package.json，避免两处版本号打架。 */
function readVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8'))
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0'
  } catch {
    return '0.0.0'
  }
}

const HELP = `macro-memory —— 一套记忆，所有 agent

用法：
  macro-memory <命令> [参数]

命令：
  mcp                 起 MCP stdio 服务器（给 Codex / Claude Code / Cursor 用）
  init                写配置到数据目录，并打印各宿主的接线片段
  trust [目录]        信任一个工作区的记忆库（等价 DSH 里的 /meow-trust）
  remember <内容>     写一条记忆（还要 --project 名字 --keywords a,b,c）
  search [查询]       检索记忆（可带 --mode / --project / --context / --pack / --as-of）
                      --mode list 时不用查询，按 --project / --level / --status 浏览
  read <id>           读一条记忆
  update <id>         改一条记忆：--content / --patch "旧句=>新句" / --append / --restore N / --status …
  forget <id>         作废一条记忆（archived）；--stale 改成「完结」。都不删，还能改回来
  project <项目名|*>  看一个项目的全景；* 只列库里所有项目名
  injection           打印常驻注入文本（L0，会被塞进系统提示的那段）
  ambient             打印现状快照（L0.5，每轮缀在消息尾部的那段；--chars N 临时试算）
  refresh             刷新 AGENTS.md 里的 L0（升级后跑一次即可）
  uninstall           摘掉 AGENTS.md 里的 L0，原有内容逐字节还原
  migrate             把库的 schema 版本抬到本适配层认识的版本（先出一致副本）
  serve               起单写者服务（多 agent 共用一个库时，写只走它一条队列）
  attach              加入共享：登记自己 + 把待补交的写交上去
  detach              退出共享：删发现文件，回到直连（服务本身不动）
  share               看共享状态：谁是写者、队列多长、服务在不在
  ui                  开管理界面（只听 127.0.0.1，一次性令牌放 URL，关掉就消失）
  snapshot list       列出库快照：时间、大小、条数、与现库的差
  snapshot now        手动打一份快照（库里没变时不会重复存）
  snapshot diff [s]   某份快照与现库逐项比：之后新写几条、退回去会带回来几条
  snapshot restore s  还原方案。默认只打印（一个字节不写）；--apply=<s> 才真做
  export              导出记忆：--format=jsonl|md --to=<文件>（不给 --to 就打到屏幕）
  import <文件>       导入 JSONL：默认只预览；--apply=<印> 才真写，同 id 默认跳过
  doctor              自检：引擎就绪、库位置、信任状态、路径、四种假现场
  stats               库与星图概况：各层条数、项目分布、库文件大小、星图节点
  inbox list          列经验收件箱的待审候选；--status pending|accepted|rejected|all
  inbox accept <id>   人工审核后把候选写入正式记忆（--content --project --keywords），成功才结案
  inbox reject <id>   只把候选标为已拒绝，不写记忆库；--reason 记审核理由
  pages list          列已保存的项目专题摘要；--project 过滤
  pages show <id>     读专题摘要并核验引证是否仍有效；--history 看版本史
  pages save <文件>   从 JSON 保存/更新专题摘要（project/topic/title/claims），--expected-rev 防覆盖
  pages rollback <id> <版本>  追加一份旧摘要的新版本；--reason 说明，不改原记忆

通用参数：
  --cwd <目录>        按哪个工作区算（默认当前目录）
  --data-dir <目录>   配置/日志放哪（默认按平台；快照与版本库仍跟 --home-dir 走，不在这里）
  --project-dir <名>  工作区内的库目录名（默认 .dsh-meow，与 DSH 共用）
  --home-dir <目录>   全局库目录（默认跟随 meow：装了 DSH 就是 DSH 的 storages）；快照/版本库也落在这下面
  --json              机器可读输出
  --no-nebula         不挂星图引擎（更快、更省内存）
  --verbose           打印引擎诊断：哪一步慢、为什么降级
  （不认识的参数会直接报错并提示最接近的写法，不会被静默忽略；要把以 - 开头的内容当值，写在 -- 后面）
  （数字参数会校验缺值、非数字与越界：--k 1–50、--context 0–3、--importance 1–4、--port 0–65535，写错直接报错）

search 选项：
  --mode <模式>       local（默认）/ graph / bridge / similar / list
  --sort <排序>       list 模式：recent（默认）/ created / importance
  --offset <条数>     list 模式：从第几条开始（默认 0）
  --id <记忆 id>      similar 模式的基准条目
  --expand            追加星图扩散（默认开；--no-expand 关）
  --k <1-50>          返回条数（默认 10）
  --budget <数>       回执预算（按 token 估算；search / read 都认，越小越省）
  --neighbors <0-40>  read 时带出多少条星图邻居（默认 6；0 = 不带）
  --limit <条数>      graph / bridge 模式的条数
  --hops <跳数>       星图扩散跳数（默认 2）
  --context <0-3>     每条命中带同层前后 N 条（默认 0）
  --pack              合并同一段对话里相邻的命中（--no-pack 关）
  --as-of <时间>      回溯某一刻（YYYY-MM-DD 或 ISO 时间）
  --min-rel <0-1>     相关度下限（默认 0.30）
  --content-max <字>  每条正文最多多少字；0 = 全文
  --level <层>        fact / lesson / topic / rules / project / soul / user（逗号多选）
  --project <项目>    按项目过滤（逗号多选；* 只列项目名）
  --status <状态>     active / stale / archived / all
  --days <天数>       只看最近 N 天创建
  --private-boost <数> 本 agent private 段权重（默认 1.3）
  --band-keep         只保留与榜首同档的命中（--no-band-keep 关）
  --dedupe            折叠逐字重复（--no-dedupe 关）
  --rrf               三段召回融合（--no-rrf 关）
  --explain           附带分项得分（--no-explain 关）

project 选项：
  --group <组>        只看一组（rules/overview/structure/decisions/quotes/ops/todo）
  --limit <条数>      每组最多几条
  --budget <字>       回执上限；0 = 全量
  --profile           带项目画像（默认开；--no-profile 关）
  --no-profile        不带项目画像，只看原来的分组全景

ambient 选项：
  --chars <数>        临时试算上限，不改配置；0 = 不限
  --agent <名字>      按这个 agent 的归属算：别的 agent 的 private 不进这段（不给就是操作者全量视角）

migrate 选项：
  --to <版本>         目标 schema 版本（默认适配层当前版本）

update / forget 选项：
  --content <正文>    整段替换（与 --patch / --append / --restore 互斥）
  --patch <旧=>新>    只改一句，find 要在这条正文里唯一命中；可给多次；删一段就写 "旧句=>"
  --append <正文>     在末尾补一段（空行分隔）
  --restore <1-3>     退回改之前的某一版（退之前会把现在这版也留底）
  --status <状态>     active / stale / archived
  --stale             forget 的变体：标「完结」而不是「作废」（--no-stale 关）
  --importance <1-4>  改重要性
  --keywords <词,词>  重设关键词（整组覆盖，不是追加）
  --project <项目>    改归属；给空串即清空
  --goal <一句话>     topic 层换目标句
  --expires <提示>    换到期提示；none 清除
  --allow-shrink      允许改完比原文短三成以上（默认拦，防「改一句」变成「整段删」；--no-allow-shrink 关）
  --rewrite           改 lesson 时允许整段替换（>120 字默认拦，防把判据一起冲掉；--no-rewrite 关）

其他选项：
  --file <路径>       改哪个文件（默认 AGENTS.md；可给多次或逗号分隔）
  --agents            init 时顺手把 L0 写进 AGENTS.md（宿主没装 MCP 也能看见）
  --format <格式>     export 用：jsonl（可导回）/ md（给人读），默认 jsonl
  --to <文件>         export 写到哪；不给就打屏幕（配合 > 重定向也行）
  --from <文件>       import 从哪读（也可以直接写在命令后面）
  --status <状态>     export 只导某一类：all（默认）/ active / stale / archived
  --level <层>        export 只要某几层（逗号分隔，如 fact,lesson）
  --project <项目>    export 只要某个项目
  --no-links          export 不带星图手工连线
  --include-private   export 完整导出（含别的 agent 的 private；默认按当前 agent 的可见范围）
  --overwrite         import 时同 id 已存在就替换（默认跳过）
  --apply=<印>        import 真写（印来自预览那一步；裸 --apply 不认）
  --dry-run           只打印要做什么，不写盘（migrate / import / serve --install-agent）
  --port <端口>       serve / ui 监听端口（默认 0 = 系统挑一个，serve 会写进 serve.json）
  --quiet             serve：不打印启动/停止横幅与令牌（后台服务默认开启；看 serve.json 里的 token）
  --install-agent     serve：装成用户级后台服务（launchd / systemd --user / 计划任务）
  --uninstall-agent   serve：卸掉后台服务（只删服务定义，不碰记忆库）
  --open              ui：打开系统默认浏览器
  --agent <名字>      这次调用自报的名字（remember/update/search/export 等都认；不给就用配置里的 agent.id）
  --label <名字>      init / trust 时写进配置的 agent 标签
  --force             snapshot now：库没变也打一份；serve：明知上一个 serve 还答得动也要接管（危险）
  --version           只打版本号就退出（脚本里判断装的是哪一版）
  -h, --help          看这个

例子：
  npx -y macro-memory mcp
  npx -y macro-memory init
  npx -y macro-memory remember "预发库只读，改数据走主库" --project 运维 --keywords 预发,只读,主库
  npx -y macro-memory search "预发库"
`
// 命令名单独列一份：未知命令要能猜最近的那个，`<命令> --help` 也要知道
// 这是不是一个真命令。顺序按帮助里的顺序，猜错时优先靠前的。
const COMMAND_NAMES = [
  'mcp', 'init', 'trust', 'remember', 'search', 'read', 'update', 'forget',
  'project', 'injection', 'ambient', 'refresh', 'uninstall', 'migrate',
  'serve', 'attach', 'detach', 'share', 'ui', 'doctor', 'snapshot',
  'export', 'import', 'stats', 'inbox', 'pages',
]

// 子命令帮助只写一行用法；其余选项从 HELP 里按标题整段取，避免两份文字漂移。
const COMMAND_USAGE = {
  mcp: 'macro-memory mcp',
  init: 'macro-memory init',
  trust: 'macro-memory trust [目录]',
  remember: 'macro-memory remember <内容> --project <名字> --keywords <a,b,c>',
  search: 'macro-memory search [查询] [选项]',
  read: 'macro-memory read <id> [--neighbors N] [--budget N]',
  update: 'macro-memory update <id> [--content|--patch|--append|--restore|…]',
  forget: 'macro-memory forget <id> [--stale]',
  project: 'macro-memory project <项目名|*> [选项]',
  injection: 'macro-memory injection',
  ambient: 'macro-memory ambient [--chars N] [--agent 名字]',
  refresh: 'macro-memory refresh [--file 路径]',
  uninstall: 'macro-memory uninstall [--file 路径]',
  migrate: 'macro-memory migrate [--to 版本] [--dry-run]',
  serve: 'macro-memory serve [--port N] [--install-agent]',
  attach: 'macro-memory attach [--agent 名字]',
  detach: 'macro-memory detach',
  share: 'macro-memory share',
  ui: 'macro-memory ui [--port N] [--open]',
  doctor: 'macro-memory doctor',
  snapshot: 'macro-memory snapshot <list|now|diff|restore> [参数]',
  export: 'macro-memory export [--format jsonl|md] [--to 文件] [--agent 名字] [--include-private]',
  import: 'macro-memory import <文件> [--apply=印] [--overwrite]',
  stats: 'macro-memory stats',
  inbox: 'macro-memory inbox <list|accept|reject> [参数]',
  pages: 'macro-memory pages <list|show|save|rollback> [参数]',
}

// 每个命令该带哪几段选项。没列的只给通用参数，不硬凑。
const COMMAND_SECTIONS = {
  search: ['search 选项：', '通用参数：'],
  read: ['search 选项：', '通用参数：'],
  project: ['project 选项：', '通用参数：'],
  ambient: ['ambient 选项：', '通用参数：'],
  migrate: ['migrate 选项：', '通用参数：'],
  update: ['update / forget 选项：', '通用参数：'],
  forget: ['update / forget 选项：', '通用参数：'],
  export: ['其他选项：', '通用参数：'],
  import: ['其他选项：', '通用参数：'],
  serve: ['其他选项：', '通用参数：'],
  attach: ['其他选项：', '通用参数：'],
  ui: ['其他选项：', '通用参数：'],
  snapshot: ['其他选项：', '通用参数：'],
}

/** 从总帮助里取一整段（标题行到下一个空行）。标题不存在就返回空串。 */
function helpSection(title) {
  const marker = `\n${title}\n`
  const at = HELP.indexOf(marker)
  if (at < 0) return ''
  const start = at + 1
  const end = HELP.indexOf('\n\n', start)
  return HELP.slice(start, end < 0 ? HELP.length : end).trimEnd()
}

/** 单个命令的帮助：自己的用法 + 相关选项 + 通用参数，不再倾泻全部命令。 */
function commandHelp(cmd) {
  const lines = [
    `macro-memory ${cmd}`,
    '',
    '用法：',
    `  ${COMMAND_USAGE[cmd] ?? `macro-memory ${cmd} [参数]`}`,
    '',
  ]
  for (const title of COMMAND_SECTIONS[cmd] ?? ['通用参数：']) {
    const body = helpSection(title)
    if (body.length > 0) lines.push(body, '')
  }
  lines.push('看全部命令与选项：macro-memory --help')
  return lines.join('\n')
}

/** 命令名拼错时给最近的那个；差太远就不猜（和参数提示同一套口径）。 */
function nearestCommand(word) {
  let best = ''
  let bestD = 3
  for (const cand of COMMAND_NAMES) {
    const d = editDistance(word, cand)
    if (d < bestD) { best = cand; bestD = d }
  }
  return bestD <= 2 ? best : ''
}

function reportUnknownCommand(cmd) {
  const guess = nearestCommand(cmd)
  process.stderr.write(`没有这个命令：${cmd}${guess.length > 0 ? `（是想写 ${guess} 吗？）` : ''}\n`)
  process.stderr.write('看全部命令：macro-memory --help\n')
  process.exit(1)
}

/** 极简参数解析：只认 `--k v` / `--k=v` / `--flag`，其余进位置参数。 */
function editDistance(a, b) {
  const m = a.length
  const n = b.length
  let prev = Array.from({ length: n + 1 }, (_, j) => j)
  for (let i = 1; i <= m; i += 1) {
    const cur = [i]
    for (let j = 1; j <= n; j += 1) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
    }
    prev = cur
  }
  return prev[n]
}

// 布尔开关：后面跟的 token 是**命令或下一个参数**，不能被当成它的值。
// 没有这张表时 `macro-memory --no-nebula stats` 会把 stats 吃成 --no-nebula 的值，
// 于是「命令为空」→ 打帮助退 1，看起来像命令不存在。
const BOOLEAN = new Set([
  'json', 'no-nebula', 'verbose', 'help', 'version',
  'allow-shrink', 'no-allow-shrink', 'rewrite', 'no-rewrite', 'stale', 'no-stale',
  'expand', 'no-expand', 'pack', 'no-pack', 'dedupe', 'no-dedupe', 'rrf', 'no-rrf',
  'explain', 'no-explain', 'band-keep', 'no-band-keep', 'no-profile', 'no-links', 'overwrite',
  'agents', 'dry-run', 'force', 'open', 'profile', 'install-agent', 'uninstall-agent',
  'include-private', 'quiet', 'history',
])
// 全部认识的参数（命令共用一张表，不做逐命令白名单：合法参数用错命令只当没用到，
// 这里只拦「根本不存在」的写法）。没有这张表时 `--stauts stale` 会被静默当成
// 一个没人读的键，用户以为筛选生效了，实际看到的还是全量结果。
const KNOWN = new Set([
  ...BOOLEAN,
  'cwd', 'data-dir', 'project-dir', 'home-dir',
  'agent', 'label', 'file', 'agents', 'dry-run', 'to',
  'keywords', 'level', 'importance', 'project', 'mode',
  'budget', 'k', 'limit', 'hops', 'context', 'content-max', 'days',
  'min-rel', 'private-boost', 'offset', 'neighbors',
  'patch', 'content', 'append', 'restore', 'status', 'goal', 'expires',
  'group', 'profile', 'chars', 'force', 'apply', 'format', 'from',
  'port', 'uninstall-agent', 'install-agent', 'open', 'sort', 'id', 'as-of', 'reason', 'expected-rev',
])
// [local-patch 2026-12-15 P319] 非布尔/非数字参数缺值时，各命令常把 true 当「没给」退回默认
// （--cwd 退回进程目录、--project-dir 退回 .dsh-meow、--agent 退回配置/默认身份）。集中拦下。
const BARE_OK = new Set([
  ...BOOLEAN, 'agents', 'profile', 'force', 'dry-run', 'apply', 'open', 'install-agent', 'uninstall-agent',
])
// 数字参数缺值由 cliNumber 给专门回声；--to 在 export 走 textArg、在 migrate 走 cliNumber。
const NUMERIC_ARGS = new Set([
  'importance', 'budget', 'k', 'limit', 'hops', 'context', 'content-max', 'days',
  'min-rel', 'private-boost', 'offset', 'neighbors', 'restore', 'chars', 'port', 'to',
])
// [local-patch 2026-12-15 P320] 这些路径/文件参数显式给空值时，旧逻辑会静默退回进程目录、
// 默认库目录或默认 AGENTS.md——用户以为指了别处，实际写到/读到另一个位置。空串/纯空白一律当缺值。
const NON_EMPTY_ARGS = new Set(['cwd', 'data-dir', 'project-dir', 'home-dir', 'file'])
function checkValueFlags(args) {
  for (const [key, value] of Object.entries(args)) {
    if (key === '_' || key === '__unknown') continue
    if (value !== true) continue
    if (BARE_OK.has(key) || NUMERIC_ARGS.has(key)) continue
    out(`--${key} 缺值：后面要跟一个值，这次什么都没做。`)
    process.exit(1)
  }
  for (const [key, value] of Object.entries(args)) {
    if (key === '_' || key === '__unknown' || !NON_EMPTY_ARGS.has(key)) continue
    const vals = Array.isArray(value) ? value : [value]
    if (vals.length === 0 || vals.every((v) => String(v ?? '').trim() === '')) {
      out(`--${key} 缺值：后面要跟一个非空值，这次什么都没做。`)
      process.exit(1)
    }
  }
}
// 拼错一个字母时给最近的那个；差太远就不猜。
const nearestFlag = (word) => {
  let best = ''
  let bestD = 3
  for (const cand of KNOWN) {
    const d = editDistance(word, cand)
    if (d < bestD) { best = cand; bestD = d }
  }
  return bestD <= 2 ? best : ''
}

function parseArgv(argv) {
  const out = { _: [] }
  // 可以出现多次、每次各算一个值的键（--file AGENTS.md --file CLAUDE.md）
  const multi = new Set(['file', 'patch'])
  out.__unknown = []
  const put = (k, v) => {
    if (multi.has(k)) (out[k] ??= []).push(v)
    else out[k] = v
  }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--') {
      out._.push(...argv.slice(i + 1))
      break
    }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=')
      if (eq > 0) {
        const key = a.slice(2, eq)
        if (!KNOWN.has(key)) out.__unknown.push({ raw: `--${key}`, key })
        if (BOOLEAN.has(key)) {
          // [local-patch 2026-12-15 P321] --dry-run=true / --json=true 以前存成字符串，
          // 后面 `=== true` 全判假：dry-run 反而写盘、agents 不写、json 不打 JSON。
          const v = a.slice(eq + 1).trim().toLowerCase()
          const yes = v === 'true' || v === '1' || v === 'yes' || v === 'on'
          const no = v === 'false' || v === '0' || v === 'no' || v === 'off'
          if (!yes && !no) {
            out(`--${key} 只认 true / false（或直接用 --no-${key}）`)
            process.exit(1)
          }
          put(key, yes)
        } else {
          put(key, a.slice(eq + 1))
        }
        continue
      }
      const key = a.slice(2)
      if (!KNOWN.has(key)) {
        // 不认识的参数不配吃下一个 token：若照旧吞掉 `stats`，命令位就空了，
        // 用户看到的是帮助退 1，而不是「--xxx 写错了」。
        out.__unknown.push({ raw: `--${key}`, key })
        put(key, true)
        continue
      }
      if (BOOLEAN.has(key)) {
        put(key, true)
        continue
      }
      const next = argv[i + 1]
      // 负数是值，不是下一个开关：`--chars -1` 要交给数字校验去顶回范围，
      // 不能被当成「--chars 缺值」。`-5` / `-.5` 都算数字写法。
      const negative = next !== undefined && /^-(?:\d|\.\d)/.test(next)
      if (next !== undefined && (!next.startsWith('-') || negative)) {
        put(key, next)
        i += 1
      } else {
        put(key, true)
      }
      continue
    }
    if (a === '-h') {
      out.help = true
      continue
    }
    // 单横线短参数只认 -h；`-k 5` 这类手误以前会被当成位置参数（查询词），
    // 于是「筛选没生效」但屏幕上一切正常。
    if (/^-[A-Za-z]/.test(a)) {
      out.__unknown.push({ raw: a, key: a })
      continue
    }
    out._.push(a)
  }
  return out
}

function engineOptions(args) {
  const opts = {}
  if (typeof args['data-dir'] === 'string') opts.dataDir = args['data-dir']
  // [local-patch 2026-12-13 P38] config.json 原来只有 init 读：projectDir / homeDir / agent.id /
  // engines.meow / macro 写进文件也不生效，CLI 每次调用还硬写 agentId:'cli'。这里按
  // 「旗标 > 配置 > 默认」合并；配置坏了让它抛（报错带文件名与键名，见 P37）。
  const { config } = loadConfig({ dir: typeof args['data-dir'] === 'string' ? args['data-dir'] : undefined })
  const projectDir = typeof args['project-dir'] === 'string' ? args['project-dir'] : config.projectDir
  if (typeof projectDir === 'string' && projectDir.length > 0) opts.projectDir = projectDir
  const homeDir = typeof args['home-dir'] === 'string' ? args['home-dir'] : config.homeDir
  if (typeof homeDir === 'string' && homeDir.length > 0) opts.homeDir = homeDir
  // 配置了 agent.id 就以它为准；没配置的沿用旧默认 cli，老库里记在 cli 名下的条目不会平白换人。
  // [local-patch 2026-12-13 P52] `--agent` 是所有子命令都收的旗标（help 里也印着），但以前只有
  // init / attach 真读它，remember / update / search 传了会被静默丢掉——自报的身份不生效，
  // 归属还是配置里那个。这里按「旗标 > 配置 > 默认」排，显式给了就以显式为准。
  const flagAgent = typeof args.agent === 'string' ? args.agent.trim() : ''
  const configuredAgent = config.agent && typeof config.agent.id === 'string' ? config.agent.id.trim() : ''
  opts.agentId = flagAgent !== '' ? flagAgent : configuredAgent !== '' ? configuredAgent : 'cli'
  if (config.engines && config.engines.meow && typeof config.engines.meow === 'object') opts.meow = { ...config.engines.meow }
  if (config.macro && typeof config.macro === 'object') opts.macro = { ...config.macro }
  if (args['no-nebula'] === true) opts.withNebula = false
  if (args.verbose === true) opts.verbose = true
  return opts
}

function cwdOf(args) {
  // MCP 客户端启动子进程时，cwd 常常是宿主自己的目录（不一定是项目目录），
  // 所以除了 --cwd，还认一个环境变量：配置里写死一行 env，比让宿主改 cwd 现实。
  const raw = typeof args.cwd === 'string'
    ? args.cwd
    : (typeof process.env.MACRO_MEMORY_WORKSPACE === 'string' && process.env.MACRO_MEMORY_WORKSPACE.trim().length > 0
      ? process.env.MACRO_MEMORY_WORKSPACE.trim()
      : process.cwd())
  return path.resolve(raw)
}

function out(text) {
  process.stdout.write(text.endsWith('\n') ? text : `${text}\n`)
}

async function loadEngine(args) {
  const { createMacroEngine } = await import('../lib/core/engine.js')
  return createMacroEngine(engineOptions(args))
}

/** 把一段文本按终端宽度折行（中文按 2 列算），CLI 的正文不留超长行。 */
function wrap(text, width = 100) {
  const lines = []
  for (const para of String(text).split('\n')) {
    if (para.length === 0) {
      lines.push('')
      continue
    }
    let cur = ''
    let w = 0
    for (const ch of para) {
      const cw = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(ch) ? 2 : 1
      if (w + cw > width) {
        lines.push(cur)
        cur = ''
        w = 0
      }
      cur += ch
      w += cw
    }
    if (cur.length > 0) lines.push(cur)
  }
  return lines.join('\n')
}

async function cmdMcp(args) {
  const { serveStdio } = await import('../lib/mcp/server.js')
  const eng = await loadEngine(args)
  if (!eng.ready.meow) {
    process.stderr.write('macro-memory：记忆引擎没装配起来，先跑 `macro-memory doctor` 看原因。\n')
    await eng.close()
    process.exit(2)
  }
  // [0.16.0 · W2 / §2.2 B 第 4 条] 起服务时把「连的是哪个库」说出来。
  // `mcp serve` 落回 process.cwd() 的时候，用户看到的现象是「我的记忆丢了」，
  // 而这条路径一路不报错——所以至少要留一行字，让人能自己看出连错了地方。
  // **只警告，不改行为**：故意在空目录里跑是合法用法，硬拦反而挡住正当场景。
  const ws = cwdOf(args)
  const { judgeMcpWorkspace } = await import('../lib/macro/fakesites.js')
  const { existsSync } = await import('node:fs')
  const { join } = await import('node:path')
  const call = judgeMcpWorkspace({
    workspace: ws,
    isGit: existsSync(join(ws, '.git')),
    hasDsh: existsSync(join(ws, '.dsh')),
    hasDocs: existsSync(join(ws, 'docs')),
  })
  process.stderr.write(`macro-memory：MCP 工作区 ${ws}\n`)
  if (call.level !== 'PASS') process.stderr.write(`${call.level} ${call.why}\n`)
  await serveStdio({
    engine: eng,
    version: readVersion(),
    name: 'macro-memory',
    // 宿主不会在 tools/call 里带 cwd，所以把 --cwd / MACRO_MEMORY_WORKSPACE 的结论
    // 作为默认工作区交下去；否则库会落在 MCP 子进程的 process.cwd()（宿主临时目录）里。
    cwd: ws,
    log: (m) => process.stderr.write(`${m}\n`),
  })
}

async function cmdInit(args) {
  const { loadConfig, writeConfigFile, defaultConfig } = await import('../lib/core/config.js')
  const opts = engineOptions(args)
  const loaded = loadConfig({ dir: opts.dataDir })
  const current = loaded.config
  const next = {
    ...current,
    ...(opts.projectDir !== undefined ? { projectDir: opts.projectDir } : {}),
    ...(opts.homeDir !== undefined ? { homeDir: opts.homeDir } : {}),
    agent: {
      id: typeof args.agent === 'string' ? args.agent : current.agent?.id ?? '',
      label: typeof args.label === 'string' ? args.label : current.agent?.label ?? '',
    },
  }
  const file = writeConfigFile({ dir: opts.dataDir }, next)
  const cwd = cwdOf(args)
  const serverCmd = 'npx -y macro-memory mcp'
  out(`配置文件：${file}`)
  out(`工作区：  ${cwd}`)
  out(`库目录：  ${path.join(cwd, next.projectDir ?? '.dsh-meow')}（与 DSH 共用同一份）`)
  out('')
  out('把下面这段加到宿主的 MCP 配置里即可（Codex 用 ~/.codex/config.toml 的 [mcp_servers]，')
  out('Claude Code 用 `claude mcp add`，Cursor 用 Settings → MCP）：')
  out('')
  out('  {')
  out('    "mcpServers": {')
  out('      "macro-memory": {')
  out(`        "command": "${serverCmd.split(' ')[0]}",`)
  out(`        "args": ${JSON.stringify(serverCmd.split(' ').slice(1))}`)
  out('      }')
  out('    }')
  out('  }')
  out('')
  out('接上之后，agent 会看到 9 个 memory_* 工具；第一次在某个工作区写入前若提示未信任，')
  out(`跑一次：macro-memory trust "${cwd}"`)
  // 顺手把默认配置写全，免得下次 loadConfig 又是一份 patch
  if (!loaded.exists) writeConfigFile({ dir: opts.dataDir }, defaultConfig(next))
  // --agents（或给了 --file）时顺手把 L0 写进 AGENTS.md：MCP 之外的第二条路，
  // 宿主没装 MCP、只读项目文件也能看见这套工具。
  if (args.agents === true || typeof args.file !== 'undefined') {
    await writeAgentsFiles(args, 'init')
  }
}

/**
 * init --agents / refresh 共用：装配引擎取 L0，写进目标文件。
 *
 * 先对所有目标做一次只读预检再动手——多目标时不能「前两个改了、第三个坏块报错」，
 * 那种半成品最难收拾。
 */
async function writeAgentsFiles(args, mode) {
  const { resolveTargets, inspectBlock, applyBlock } = await import('../lib/core/agents-file.js')
  const cwd = cwdOf(args)
  const targets = resolveTargets(cwd, { files: args.file })
  const broken = targets.map((p) => inspectBlock(p, { root: cwd })).filter((r) => r.broken)
  if (broken.length > 0) {
    for (const r of broken) out(`坏块：${r.path}（有 begin 没有 end，多半被手改坏）— 先修好或删掉那半块，这次一个文件都没动`)
    process.exit(2)
  }
  const eng = await loadEngine(args)
  const l0 = eng.injection()
  await eng.close()
  if (typeof l0 !== 'string' || l0.trim().length === 0) {
    out('注入文本是空的：引擎大概没装配起来。先跑 `macro-memory doctor` 看原因。')
    process.exit(2)
  }
  const rows = targets.map((p) => applyBlock(p, l0, { root: cwd }))
  out(mode === 'refresh' ? '刷新常驻注入（L0）：' : '写入常驻注入（L0）：')
  for (const r of rows) {
    const action = r.action === 'created' ? '新建' : r.action === 'appended' ? '追加到文件末尾' : '原地刷新'
    out(`  ${r.path}  ${action}，${r.chars} 字符 / 文件 ${r.bytes} 字节`)
  }
  out('')
  out('这套工具每轮都会读到这里；更新用 `macro-memory refresh`，摘掉用 `macro-memory uninstall`。')
}

async function cmdRefresh(args) {
  await writeAgentsFiles(args, 'refresh')
}

/**
 * `macro-memory migrate`：显式把库的 schema 版本抬到适配层认识的版本。
 * 默认 dry-run 之外的行为都写进回执——这一步会往用户库里写一个数字，必须说清楚。
 */
async function cmdMigrate(args) {
  const to = cliNumber(args, 'to', 'to', { integer: true, min: 0, max: 999 })
  const eng = await loadEngine(args)
  const cwd = cwdOf(args)
  const res = eng.migrateSchema(cwd, {
    dryRun: args['dry-run'] === true,
    ...(to === undefined ? {} : { to }),
  })
  await eng.close()
  if (args.json === true) {
    out(JSON.stringify(res, null, 2))
    process.exit(res.ok ? 0 : 1)
  }
  if (res.reason === 'no-db') {
    out(`这个工作区还没有库：${path.join(cwd, '.dsh-meow', 'memory.db')}（首次写入时会创建，不需要迁移）`)
    process.exit(0)
  }
  if (res.reason === 'already') {
    out(`库已经是 v${res.to}，不用迁。`)
    process.exit(0)
  }
  if (res.reason === 'db-newer') {
    out(`库是 v${res.from}，比适配层认识的 v${res.to} 新——不降级。升级 macro-memory 才是正路。`)
    process.exit(1)
  }
  if (res.reason === 'untrusted') {
    out(res.why || '这个工作区还没被信任，先显式信任再迁移。')
    process.exit(1)
  }
  if (res.reason === 'unreadable') {
    out('读不出库版本（PRAGMA user_version 没反应），先确认这个库没坏。')
    process.exit(1)
  }
  if (res.reason === 'would-stamp') {
    out(`会从 v${res.from} 抬到 v${res.to}（dry-run，没动库）。去掉 --dry-run 才真写。`)
    process.exit(0)
  }
  out(`已迁移：v${res.from} → v${res.to}`)
  out(`迁移前的一致副本：${res.backup}`)
  out('v0 → v1 表结构与 meow 建出来的完全一样，这一步只是记账；将来加列/加表的 DDL 都挂在这里。')
}

async function cmdUninstall(args) {
  const { resolveTargets, removeBlock } = await import('../lib/core/agents-file.js')
  const cwd = cwdOf(args)
  const targets = resolveTargets(cwd, { files: args.file })
  const quiet = args.json === true
  const rows = targets.map((p) => ({ ...removeBlock(p, { root: cwd }), path: p }))
  if (quiet) {
    out(JSON.stringify({ cwd, rows }, null, 2))
  } else {
    for (const r of rows) {
      if (r.status === 'removed') {
        out(`已摘除：${r.path}${r.deleted ? '（摘完只剩空白，文件一并删掉）' : '（原有内容逐字节还原）'}`)
      } else if (r.status === 'skipped') {
        out(`坏块没动：${r.path}（有 begin 没有 end，先手工修好）`)
      } else {
        out(`没有块：${r.path}（跳过）`)
      }
    }
    if (rows.some((r) => r.status === 'removed')) {
      out('')
      out('记忆库原样保留（摘注入不等于删数据）：工作区库在 <工作区>/.dsh-meow，全局库在 meow 的 storages。')
    }
  }
  process.exit(rows.some((r) => r.status === 'skipped') ? 1 : 0)
}

async function cmdTrust(args) {
  const eng = await loadEngine(args)
  const target = typeof args._[0] === 'string' ? args._[0] : cwdOf(args)
  const res = eng.trust(target)
  out(res.trusted ? `已信任：${res.workspace}` : `写入信任表失败：${res.workspace}（检查 ${res.homeDir} 的权限）`)
  await eng.close()
  process.exit(res.trusted ? 0 : 2)
}

async function cmdRemember(args) {
  const content = args._.join(' ').trim()
  if (content.length === 0) {
    out('用法：macro-memory remember "<内容>" --project <项目> --keywords a,b,c [--level fact] [--importance 2]')
    process.exit(1)
  }
  const project = typeof args.project === 'string' ? args.project.trim() : ''
  if (project === '') {
    out('remember 还缺 --project：这条记忆属于哪个项目？跨项目的写 --project 全局。')
    process.exit(1)
  }
  const keywords = typeof args.keywords === 'string'
    ? args.keywords.split(',').map((s) => s.trim()).filter(Boolean)
    : []
  if (keywords.length === 0) {
    out('remember 还缺 --keywords：给几个内容关键词，用逗号分隔，例如 --keywords 发布,备份,还原。')
    process.exit(1)
  }
  const importance = cliNumber(args, 'importance', 'importance', { integer: true, min: 1, max: 4 })
  const eng = await loadEngine(args)
  const payload = {
    content,
    level: typeof args.level === 'string' ? args.level : 'fact',
    importance: importance === undefined ? 2 : importance,
    project,
    keywords,
  }
  const res = await eng.call('memory_remember', payload, { cwd: cwdOf(args) })
  out(args.json === true ? JSON.stringify(res) : res.text)
  await eng.close()
  process.exit(res.refused === true ? 2 : 0)
}

/**
 * CLI 的数字参数：给了就必须是数字，缺值 / 非数字 / 越界都当场顶回去。
 *
 * 以前的坑：`--k` 后面漏写值会被 parseArgv 记成 `true`，`Number(true)` 正好是 1——
 * 用户以为默认 10，实际只拿到 1；`read --neighbors abc` 则是把 NaN 交给引擎。
 * 这里把三种情况收成一套回声，`spec` 再管整数与范围。
 */
function cliNumber(args, name, label = name, spec = {}) {
  if (args[name] === undefined) return undefined
  const raw = args[name]
  if (raw === true) {
    out(`--${label} 需要数字，后面缺了值。`)
    process.exit(1)
  }
  const text = String(raw).trim()
  if (text === '') {
    out(`--${label} 需要数字，收到空值。`)
    process.exit(1)
  }
  const n = Number(text)
  if (!Number.isFinite(n)) {
    out(`--${label} 需要数字，收到 ${JSON.stringify(raw)}`)
    process.exit(1)
  }
  if (spec.integer === true && !Number.isInteger(n)) {
    out(`--${label} 要整数，收到 ${n}`)
    process.exit(1)
  }
  const below = spec.min !== undefined && n < spec.min
  const above = spec.max !== undefined && n > spec.max
  if (below || above) {
    const range = spec.min !== undefined && spec.max !== undefined
      ? `要在 ${spec.min}–${spec.max} 之间`
      : spec.min !== undefined
        ? `不能小于 ${spec.min}`
        : `不能大于 ${spec.max}`
    out(`--${label} ${range}，收到 ${n}`)
    process.exit(1)
  }
  return n
}

/** CLI 的布尔参数：支持 --pack / --pack=false / --no-pack 三种写法。 */
function cliBool(args, name) {
  if (args[`no-${name}`] !== undefined) return false
  if (args[name] === undefined) return undefined
  if (args[name] === true) return true
  const v = String(args[name]).trim().toLowerCase()
  if (v === 'true' || v === '1' || v === 'yes' || v === 'on') return true
  if (v === 'false' || v === '0' || v === 'no' || v === 'off') return false
  out(`--${name} 只认 true / false（或直接用 --no-${name}）`)
  process.exit(1)
}

async function cmdSearch(args) {
  const query = args._.join(' ').trim()
  const mode = typeof args.mode === 'string' ? args.mode.trim().toLowerCase() : ''
  if (mode === 'list') {
    if (query.length > 0) {
      out('mode=list 是按条件浏览，不跑关键词排序；要按词查请去掉 --mode list（用法：search [查询] --mode local）。')
      process.exit(1)
    }
  } else if (query.length === 0) {
    out('用法：macro-memory search "<查询>" [--mode local|graph|bridge|similar] [--project 名字] [--k 10] [--context 1] [--pack] [--budget 800]')
    out('      按条件浏览用：macro-memory search --mode list [--project 名字] [--level fact,lesson] [--status active] [--sort recent] [--offset 0] [--k 20]')
    process.exit(1)
  }
  const payload = query.length === 0 ? {} : { query }
  const put = (k, v) => {
    if (v !== undefined) payload[k] = v
  }
  put('budget', cliNumber(args, 'budget', 'budget', { integer: true, min: 0 }))
  put('k', cliNumber(args, 'k', 'k', { integer: true, min: 1, max: 50 }))
  put('limit', cliNumber(args, 'limit', 'limit', { integer: true, min: 0 }))
  put('hops', cliNumber(args, 'hops', 'hops', { integer: true, min: 0 }))
  put('context', cliNumber(args, 'context', 'context', { integer: true, min: 0, max: 3 }))
  put('content_max', cliNumber(args, 'content-max', 'content-max', { integer: true, min: 0 }))
  put('days', cliNumber(args, 'days', 'days', { integer: true, min: 0 }))
  put('min_rel', cliNumber(args, 'min-rel', 'min-rel', { min: 0, max: 1 }))
  put('private_boost', cliNumber(args, 'private-boost', 'private-boost', { min: 0 }))
  put('offset', cliNumber(args, 'offset', 'offset', { integer: true, min: 0 }))
  for (const name of ['mode', 'id', 'level', 'project', 'status', 'as-of', 'sort']) {
    const v = args[name]
    if (v === undefined) continue
    if (v === true) {
      out(`--${name} 需要值`)
      process.exit(1)
    }
    put(name === 'as-of' ? 'as_of' : name, String(v))
  }
  for (const name of ['expand', 'pack', 'band-keep', 'dedupe', 'rrf', 'explain']) {
    put(name.replace('-', '_'), cliBool(args, name))
  }
  const eng = await loadEngine(args)
  const res = await eng.call('memory_search', payload, { cwd: cwdOf(args) })
  out(args.json === true ? JSON.stringify(res) : wrap(res.text))
  await eng.close()
  // [local-patch 2026-12-13 P64] 模式/层/状态写错时引擎是「一条都没查」，不是「查了没有」：
  // 脚本不能把参数写错当成空结果（--k 0 之类在 CLI 侧本来就 exit 1）。
  // 只有「根本没查」（notRun / levelNone / noReply）才退 2；空库、没这个词、弱匹配都是真答案，仍退 0。
  const kind64 = searchAnswerKind(res.text)
  process.exit(res.refused === true || kind64 === 'notRun' || kind64 === 'levelNone' || kind64 === 'noReply' ? 2 : 0)
}

async function cmdRead(args) {
  const id = typeof args._[0] === 'string' ? args._[0] : ''
  if (id.length === 0) {
    out('用法：macro-memory read <id> [--neighbors 6] [--budget 800]')
    process.exit(1)
  }
  const neighbors = cliNumber(args, 'neighbors', 'neighbors', { integer: true, min: 0, max: 40 })
  const budget = cliNumber(args, 'budget', 'budget', { integer: true, min: 0 })
  const eng = await loadEngine(args)
  const res = await eng.call('memory_read', { id, neighbors, budget }, { cwd: cwdOf(args) })
  out(args.json === true ? JSON.stringify(res) : wrap(res.text))
  await eng.close()
  // 「一条都没有 / 短 id 撞车 / 没有回执」都是没读到：脚本不能把退出码 0 当成读到了。
  process.exit(res.refused === true || readAnswerKind(res.text) !== 'ok' ? 2 : 0)
}

/**
 * `update`（0.53.1）：用户自己改一条记忆。
 *
 * 为什么要有这一门：CLI 早就能写（remember）、能查（search）、能读（read），却**没有一条
 * 能改**——记错一个词、归属挂错项目、关键词写歪，用户只能去求助手，或者直接改库：前者把
 * 「用户自己的记忆」交回给模型，后者等于让用户裸手碰 SQLite。
 *
 * 三条口径：
 *  ① 与 `memory_update` 同源：不在这里重造修改逻辑，只把参数原样搬过去；
 *  ② 局部修改优先（--patch / --append / --restore），整段替换要显式给 --content；
 *  ③ 一个字段都没给就直说，不猜「大概想清空」。
 */
async function cmdUpdate(args) {
  const id = typeof args._[0] === 'string' ? args._[0].trim() : ''
  if (id === '') {
    out('用法：macro-memory update <id> [--content "新正文"] [--patch "旧句=>新句"] [--append "…"] [--restore 1]')
    out('      还能改：--status active|stale|archived  --importance 1-4  --keywords a,b  --project 名字  --goal "…"  --expires "…"')
    process.exit(1)
  }
  const payload = { id }
  const put = (k, v) => {
    if (v !== undefined) payload[k] = v
  }

  // --patch 允许多次：一次改好几处比跑好几趟省事；写错的格式当场顶回去，不交给引擎猜。
  const rawPatches = args.patch === undefined ? [] : (Array.isArray(args.patch) ? args.patch : [args.patch])
  if (rawPatches.length > 0) {
    const patches = []
    for (const raw of rawPatches) {
      const text = String(raw)
      const at = text.indexOf('=>')
      if (at < 0) {
        out('--patch 要写成 "旧句=>新句"（删掉一段就写 "旧句=>"）。find 要在这条正文里唯一命中，先 read 看一眼原文。')
        process.exit(1)
      }
      patches.push({ find: text.slice(0, at), replace: text.slice(at + 2) })
    }
    payload.patch = patches
  }
  put('content', typeof args.content === 'string' ? args.content : undefined)
  put('append', typeof args.append === 'string' ? args.append : undefined)
  put('restore', cliNumber(args, 'restore', 'restore', { integer: true, min: 1, max: 3 }))
  put('allowShrink', cliBool(args, 'allow-shrink'))
  // 0.58.0：lesson 超过 120 字的整段替换要显式说「我是要重写」，否则退回 patch/append。
  put('rewrite', cliBool(args, 'rewrite'))

  const status = typeof args.status === 'string' ? args.status.trim() : undefined
  if (status !== undefined && !['active', 'stale', 'archived'].includes(status)) {
    out(`--status 只认 active / stale / archived，收到 ${JSON.stringify(args.status)}`)
    process.exit(1)
  }
  put('status', status)
  put('importance', cliNumber(args, 'importance', 'importance', { integer: true, min: 1, max: 4 }))
  put('goal', typeof args.goal === 'string' ? args.goal : undefined)
  put('keywords', typeof args.keywords === 'string'
    ? args.keywords.split(',').map((s) => s.trim()).filter(Boolean)
    : undefined)
  // 空串是有意义的（清空归属）：`--project ""` 与「没给」必须分开。
  if (typeof args.project === 'string') payload.project = args.project
  if (typeof args.expires === 'string') payload.expires_hint = args.expires

  const changed = ['content', 'patch', 'append', 'restore', 'status', 'importance', 'goal', 'keywords', 'project', 'expires_hint']
  if (!changed.some((k) => payload[k] !== undefined)) {
    out('这次一个字段都没给：要改什么就带上对应的开关（--content / --patch / --status …）。')
    process.exit(1)
  }

  const eng = await loadEngine(args)
  const res = await eng.call('memory_update', payload, { cwd: cwdOf(args) })
  out(args.json === true ? JSON.stringify(res) : wrap(res.text))
  await eng.close()
  // 只有真落库才退 0：「这次没改：…」「找不到这条记忆」都是一个字没写，脚本要能看出来。
  const kind = updateAnswerKind(res.text)
  process.exit(res.refused === true || kind === 'nothing' || kind === 'notFound' ? 2 : 0)
}

/**
 * `forget`（0.53.1）：用户自己作废一条记忆。
 *
 * 「作废」不是删除：status 改成 archived，正文还在——read 得到，update 也能改回来。真正
 * 删库是快照还原那一级的事，不该由一个动词很轻的命令完成。`--stale` 是同一门的另一半：
 * 事做完了用 stale，记错了用 archived。
 */
async function cmdForget(args) {
  const id = typeof args._[0] === 'string' ? args._[0].trim() : ''
  if (id === '') {
    out('用法：macro-memory forget <id> [--stale]（默认 archived；--stale 是「这事做完了」）')
    process.exit(1)
  }
  const stale = cliBool(args, 'stale') === true
  const status = stale ? 'stale' : 'archived'
  const eng = await loadEngine(args)
  const res = await eng.call('memory_update', { id, status }, { cwd: cwdOf(args) })
  // 只有真落库才说「已作废」；没写成（没库 / 找不到 id / 拒收）就只退码，不补一句假安慰。
  const kind = updateAnswerKind(res.text)
  const wrote = res.refused !== true && kind !== 'nothing' && kind !== 'notFound'
  if (args.json === true) {
    out(JSON.stringify({ ...res, status }))
  } else {
    out(wrap(res.text))
    if (wrote) {
      out(stale
        ? `已标完结：read ${id} 还读得到，要改回来用 update ${id} --status active。`
        : `已作废但没删：read ${id} 还读得到，要改回来用 update ${id} --status active。`)
    }
  }
  await eng.close()
  process.exit(wrote ? 0 : 2)
}

async function cmdProject(args) {
  const project = args._.join(' ').trim()
  if (project.length === 0) {
    out('用法：macro-memory project <项目名|*>（查项目传名字；查索引传 *）')
    process.exit(1)
  }
  const payload = { project }
  if (typeof args.group === 'string' && args.group.trim() !== '') payload.group = args.group.trim()
  const limit = cliNumber(args, 'limit')
  if (limit !== undefined) payload.limit = limit
  const budget = cliNumber(args, 'budget')
  if (budget !== undefined) payload.budget = budget
  const profile = cliBool(args, 'profile')
  if (profile !== undefined) payload.profile = profile
  const eng = await loadEngine(args)
  const res = await eng.call('memory_project', payload, { cwd: cwdOf(args) })
  out(args.json === true ? JSON.stringify(res) : wrap(res.text))
  await eng.close()
  // 名字一条都对不上是查错名字，不是「这个项目没有记忆」：退 2，让脚本能分开。
  process.exit(res.refused === true || projectAnswerKind(res.text) === 'nameNotFound' ? 2 : 0)
}

async function cmdInjection(args) {
  const eng = await loadEngine(args)
  const text = eng.injection()
  out(args.json === true ? JSON.stringify({ chars: text.length, text }) : text)
  await eng.close()
}

/**
 * `ambient`（0.53.0）：打印「这一轮真要注入的那段现状」——原样，不加工。
 *
 * 为什么用户需要它：L0.5 是**只对模型说话**的一层。用户能开关、能设上限，却看不见自己
 * 正被念着什么。这里把 engine 里那份同源文本打出来，附上工作区、库在不在、上限、有没有
 * 被截断、分了多少层——看一遍就知道「它是不是在念我的东西」。
 *
 * 三条：① 与注入层同一份 buildAmbient、同一把尺（不在 CLI 里再算一遍账）；
 *      ② 只读，库不在就直说，**绝不建库**；③ `--chars N` 只是临时试算，不改配置。
 */
async function cmdAmbient(args) {
  const chars = cliNumber(args, 'chars', 'chars', { integer: true, min: 0 })
  const eng = await loadEngine(args)
  // [local-patch 2026-12-13 P134] 注入取数补一个「按谁看」的口径：不给 --agent 就是操作者全量。
  const agent = typeof args.agent === 'string' ? args.agent.trim() : ''
  const res = eng.ambient({ cwd: cwdOf(args), ...(agent === '' ? {} : { agentId: agent }), ...(chars === undefined ? {} : { maxChars: chars }) })
  out(args.json === true ? JSON.stringify(res) : ambientReport(res, chars !== undefined))
  await eng.close()
}

/** `ambient` 的人读版：先报口径（工作区/库/开关/上限/截断/分层），再原样贴那段文本。 */
function ambientReport(res, overridden = false) {
  const n = (v) => Number(v || 0).toLocaleString('en-US')
  const b = res.built
  const lines = ['现状快照（L0.5：追加在消息尾部，不进提示词前缀）']
  lines.push(`  工作区  ${res.workspace}`)
  lines.push(`  库      ${res.exists ? res.file : `${res.file || '（路径未知）'} —— 还没有，不会建空库`}`)
  lines.push(`  开关    ${res.enabled ? '开' : '关'}`)
  // [local-patch 2026-12-13 P134] 先报「按谁看」：同一份库，操作者看得见所有 agent 的 private，
  // 而某个 agent 真拿到的注入是过了 hidden 的——不写清这一行，两边的数字对不上会被当成 bug。
  if (res.view && res.view.agentId !== '') {
    lines.push(`  视角    agent=${res.view.agentId}（别的 agent 的 private 不进这段${res.view.filtered ? '' : '；归属账读不到，这次按不过滤算'}）`)
  } else if (res.view) {
    lines.push('  视角    操作者全量（含各 agent 的 private）——要看某个 agent 真拿到的注入，加 --agent <名字>')
  }
  lines.push(`  上限    ${n(res.limit)} 字${overridden ? '（--chars 临时试算）' : '（设置里改）'}`)
  if (res.why !== '') {
    lines.push(`  说明    ${res.why}`)
    return lines.join('\n')
  }
  if (b && b.total > 0) {
    const byLevel = Object.entries(b.byLevel ?? {}).map(([k, v]) => `${k} ${n(v)}`).join(' · ')
    lines.push(`  这一轮  ${n(res.text.length)} 字，${res.truncated ? `已按上限截断（尾巴带「${res.tailMark}」）` : '没到上限'}`)
    lines.push(`  账      共 ${n(b.total)} 条在用${byLevel === '' ? '' : `（${byLevel}）`}；近 7 天更新 ${n(b.recent)} 条`)
    const rulesN = Number(b.byLevel?.rules ?? 0)
    const todoN = Number(b.byLevel?.project ?? 0)
    lines.push(`          规矩 ${n(rulesN)} 条、列了 ${n(b.rules?.length ?? 0)}；项目层 ${n(todoN)} 条、没收尾列了 ${n(b.todos?.length ?? 0)}；项目 ${n(b.projects?.length ?? 0)} 个`)
  }
  lines.push('  ────')
  lines.push(res.text)
  return lines.join('\n')
}

/**
 * `snapshot` 四门（W2 / 0.16.0）：list / now / diff / restore。
 *
 * 为什么单开一个命令组而不是塞进 doctor：doctor 是「我这套装得好不好」的体检，快照是
 * 「我的数据还在不在、退得回哪一天」的账。**事故现场最先要的是后者**，而 0.15.0 之前
 * 这一层做得再扎实，CLI 18 个命令里一个入口都没有——等于没有。
 *
 * 三条硬规矩：
 *  ① **不写新的快照逻辑**，全部走 `lib/macro/snapshot.js` 的既有导出。两份实现一定漂（0.2.35）。
 *  ② `restore` **默认一个字节不写**；真动手必须 `--apply=<stamp>`，stamp 要能和盘上那份对上
 *     （抄文件名、抄全路径、抄 `20261128-101820` 都认，见 `pickByStamp`）。裸 `--apply` 直接顶回去。
 *  ③ `restore` 自己不复制文件、不删 `-wal`/`-shm`：那三件事在 Windows 上要停进程，必须由一个
 *     看着库的人做。这里只把方案算清楚 + 给一行现成命令（`tools/restore-live-db.mjs`）。
 */
async function cmdSnapshot(args) {
  const sub = String(args._.shift() ?? '').trim()
  const S = await import('../lib/macro/snapshot.js')
  const cwd = cwdOf(args)
  const dir = typeof args['project-dir'] === 'string' && args['project-dir'].trim() !== '' ? args['project-dir'] : '.dsh-meow'
  const json = args.json === true
  // 每个子命令都要收口：把引擎的连接关掉，别让 CLI 变成一个握着库的僵尸进程。
  const bye = async (code = 0) => {
    try {
      const Meow = await import('../vendor/meow-memory/lib/index.js')
      Meow.closeAllDbs?.()
    } catch {
      /* 关不掉不影响退出码 */
    }
    process.exit(code)
  }

  if (sub === '' || sub === 'help') {
    out([
      'macro-memory snapshot —— 库快照（记忆库被写坏时的退路）',
      '',
      '  snapshot list            列出快照：时间、大小、条数、与现库的差',
      '  snapshot now             手动打一份（库里没变、或距上一份不足间隔时不重复存）',
      '  snapshot diff [stamp]    某份与现库逐项比（默认最新那份读得动的）',
      '  snapshot restore <stamp>         只打印还原方案，一个字节不写',
      '  snapshot restore <stamp> --apply=<stamp>   真做（要退出 DSH 后再跑）',
      '',
      'stamp 抄哪一种都认：memory-20261128-101820.db / 全路径 / 20261128-101820。',
    ].join('\n'))
    return bye(0)
  }

  if (!S.sqliteAvailable()) {
    out(`这台机器的 Node 没有内置 node:sqlite，快照这一层用不了（记忆读写不受影响）：${S.sqliteReason()}`)
    return bye(2)
  }

  if (sub === 'list') {
    const list = S.listSnapshots(cwd)
    const keep = S.SNAPSHOT_KEEP
    let cmp
    try {
      cmp = S.compareWithLive({ workspace: cwd, dir })
    } catch {
      cmp = undefined
    }
    if (json) {
      out(JSON.stringify({ workspace: cwd, dir, count: list.length, keep, items: list.map((x) => ({ name: x.name, bytes: x.bytes, at: x.at, stamp: x.stamp })), compare: cmp === undefined ? null : { status: cmp.status, added: cmp.added?.total ?? 0, removed: cmp.removed?.total ?? 0 } }, null, 2))
      return bye(0)
    }
    const lines = [`快照（${list.length} 份，最多留 ${keep} 份）· 工作区 ${cwd}`]
    if (list.length === 0) {
      lines.push('  一份都没有。库第一次变动后会在下一轮自动存；要现在存：macro-memory snapshot now')
      out(lines.join('\n'))
      return bye(0)
    }
    for (const line of S.compareLines(cmp, { stamp: S.humanStamp(list[0].stamp) })) lines.push(line)
    if (Array.isArray(cmp?.skipped) && cmp.skipped.length > 0) {
      lines.push(`  另有 ${cmp.skipped.length} 份读不出来（退的时候别选）：${cmp.skipped.map((x) => x.name).join(' / ')}`)
    }
    lines.push('')
    for (const item of list) {
      const bad = Array.isArray(cmp?.skipped) && cmp.skipped.some((x) => x.file === item.file)
      lines.push(`  ${S.humanStamp(item.stamp)}  ${S.humanBytes(item.bytes).padStart(8)}  ${item.name}${bad ? '  ← 读不出来' : ''}`)
    }
    lines.push('', '退一份回去：macro-memory snapshot restore <stamp>（先看方案，不加 --apply 不会动盘）')
    out(lines.join('\n'))
    return bye(0)
  }

  if (sub === 'now') {
    const before = S.listSnapshots(cwd).length
    const r = S.takeSnapshot({ workspace: cwd, dir, force: args.force === true })
    if (json) {
      out(JSON.stringify(r, null, 2))
      return bye(r.status === 'error' ? 2 : 0)
    }
    const why = {
      taken: `已存：${r.file}（${S.humanBytes(r.bytes)}${r.removed > 0 ? `，顺手清掉 ${r.removed} 份旧的` : ''}）`,
      fresh:
        r.skipped === 'unchanged'
          ? `库里没变，与最新一份是同一份，这次没多存：${r.file}（要强制存一份加 --force）`
          : r.skipped === 'gap'
            ? `距上一份不足 ${Math.round(S.SNAPSHOT_GAP_MS / 60000)} 分钟，这次没多存：${r.file}（要强制存一份加 --force）`
            : `这一秒已经存过了，这次没多存：${r.file}`,
      'no-db': '这个工作区还没有记忆库——没有可快照的东西。',
      'no-ws': '拿不到工作区。',
      error: `没存成：${r.error}`,
    }[r.status] ?? `没存成：${r.status}`
    out(`${why}\n（盘上共 ${before} → ${S.listSnapshots(cwd).length} 份）`)
    return bye(r.status === 'error' ? 2 : 0)
  }

  if (sub === 'diff') {
    const want = String(args._[0] ?? '').trim()
    let cmp
    if (want === '') {
      cmp = S.compareWithLive({ workspace: cwd, dir })
    } else {
      const picked = S.pickByStamp(cwd, want)
      if (picked.status === 'no-snapshot') {
        out('一份快照都没有——没有可比的。跑 macro-memory snapshot now 存一份。')
        return bye(1)
      }
      if (picked.status === 'no-match') {
        out(`盘上没有对得上「${want}」的快照。现有：\n${picked.list.map((x) => `  ${x.name}`).join('\n')}`)
        return bye(1)
      }
      cmp = S.compareWithLive({ workspace: cwd, dir, file: picked.item.file })
    }
    if (json) {
      out(JSON.stringify(cmp, null, 2))
      return bye(cmp.status === 'ok' ? 0 : 1)
    }
    const lines = []
    if (cmp.status === 'no-snapshot') {
      out('一份快照都没有——没有可比的。')
      return bye(1)
    }
    const stamp = cmp.file === undefined ? '' : S.humanStamp(
      (S.listSnapshots(cwd).find((x) => x.file === cmp.file) ?? { stamp: 0 }).stamp,
    )
    for (const line of S.compareLines(cmp, { stamp })) lines.push(line.replace(/^ {2}· /, ''))
    if (lines.length === 0) lines.push(`没比成：${cmp.status}`)
    if (cmp.status === 'ok') {
      lines.push('', `之后新写 ${cmp.added.total} 条、快照有现库没有 ${cmp.removed.total} 条。`)
    }
    out(lines.join('\n'))
    return bye(cmp.status === 'ok' ? 0 : 1)
  }

  if (sub === 'restore') {
    const want = String(args._[0] ?? '').trim()
    // `--apply` 的三种形态先摊开说清楚（P11）：不写、写错、不带参数。
    // `--apply` 后面跟一个不以 `-` 开头的值 → parseArgv 收成字符串；裸 `--apply` → true。
    const applyWant = typeof args.apply === 'string' ? args.apply.trim() : ''
    if (args.apply === true && !json) {
      out([
        '不接受裸 --apply。',
        '',
        '还原要停进程、覆盖活库、删 -wal/-shm——这三件事只靠「一条命令」分不开手滑和有意。',
        '所以要么不给 --apply（只看方案，一个字节不写），要么把它抄全：',
        '',
        '  macro-memory snapshot restore <stamp> --apply=<stamp>',
        '',
        `例如：macro-memory snapshot restore ${String(args._[0] ?? '').trim() || '<stamp>'} --apply=${String(args._[0] ?? '').trim() || '<stamp>'}`,
      ].join('\n'))
      return bye(1)
    }
    const plan = S.restorePlan({ workspace: cwd, dir, stamp: want })
    if (json && args.apply !== true && applyWant === '') {
      out(JSON.stringify(plan, null, 2))
      return bye(plan.status === 'ok' ? 0 : 1)
    }
    if (plan.status === 'no-snapshot') {
      out('一份快照都没有——没有能退的东西。')
      return bye(1)
    }
    if (plan.status === 'no-match') {
      // 空 stamp 与「抄错了」分开说：前者是没指定，后者是抄错/那份已经不在了。
      if (plan.want === '') {
        out(
          `要指定退哪一份。现有：\n${plan.list.map((x) => `  ${x.name}`).join('\n')}\n\n例：macro-memory snapshot restore ${plan.list[0]?.name ?? '<stamp>'}`,
        )
      } else {
        out(`盘上没有对得上「${plan.want}」的快照。现有：\n${plan.list.map((x) => `  ${x.name}`).join('\n')}`)
      }
      return bye(1)
    }
    if (plan.status === 'bad-source') {
      out(`那一份读不出来（${plan.error}）——别退它。换一份：macro-memory snapshot list`)
      return bye(1)
    }
    const target = plan.item
    const lines = []
    lines.push(`还原方案（${applyWant === '' ? '只看不动' : '要真做'}）`)
    lines.push(`  源快照：  ${target.file}`)
    lines.push(`  快照时刻：${S.humanStamp(target.stamp)}（${S.humanBytes(target.bytes)}）`)
    lines.push(`  现库：    ${plan.live.path === '' ? '（路径取不到）' : plan.live.path}`)
    lines.push(
      `             ${plan.live.exists ? `${S.humanBytes(plan.live.bytes)} · ${plan.live.total} 条（${S.levelTally(plan.live.byLevel) || '空'}）` : '还没有库'}`,
    )
    if (plan.status === 'empty-source') {
      lines.push('')
      lines.push(`**这一份里一条记忆都没有**（空 schema / 坏库）——退它等于把现库 ${plan.live.total} 条全清掉。`)
      lines.push('别退这一份。snapshot list 里选别的，或先查为什么会出现空壳。')
      out(lines.join('\n'))
      return bye(1)
    }
    lines.push(
      `  快照里：  ${plan.snapshot.total} 条（${S.levelTally(plan.snapshot.byLevel)}）${plan.integrity === 'ok' ? ' · integrity_check 通过' : plan.integrity === '' ? '' : ` · integrity_check：${plan.integrity}`}`,
    )
    if (plan.others.length > 0) {
      lines.push(`  同一时刻还有 ${plan.others.length} 份（这次选的是最新那份；要别的请抄全名）：${plan.others.map((x) => x.name).join(' / ')}`)
    }
    if (plan.sidecars.length > 0) lines.push(`  会先删：  ${plan.sidecars.join('、')}（留着会被回放，把退回去的库又带歪）`)
    lines.push('')
    lines.push('要做的事（按顺序，中途别开 DSH）：')
    lines.push('  1) 完全退出 DSH（Windows 下这一步省不得：进程握着库，覆盖会失败或写出半个库）')
    lines.push(`  2) 备份现状：${plan.live.path} 连同 -wal / -shm 复制到别处`)
    lines.push(`  3) 拷回快照：${target.file} → ${plan.live.path}`)
    if (plan.sidecars.length > 0) lines.push(`  4) 删掉旧日志：${plan.sidecars.join('、')}`)
    lines.push('  5) 起 DSH，数一遍：记忆条数应等于上面「快照里」那个数')
    lines.push('')
    lines.push(
      `现成脚本（做了 2–4 步 + 自检）：node tools/restore-live-db.mjs --source "${target.file}" --workspace "${plan.live.workspace ?? ''}"${applyWant === '' ? ' --dry-run' : ''}`,
    )

    if (applyWant === '') {
      lines.push('')
      lines.push(`真要退，把它抄一遍：--apply=${target.name}`)
      out(lines.join('\n'))
      return bye(0)
    }

    // ── 真做：先核「抄的那一份」与「算方案的那一份」是同一份 ─────────────────
    if (applyWant !== target.name && applyWant !== target.file) {
      lines.push('')
      lines.push(`--apply=${applyWant} 与方案里的「${target.name}」不是同一份。抄错等于退错库，这次不动。`)
      out(lines.join('\n'))
      return bye(1)
    }
    lines.push('')
    lines.push('上面这些是方案，本进程到此为止——**覆盖活库不在这里做**。')
    lines.push('理由：Windows 上要停进程、删 -wal/-shm，得由一个看着库的人执行；本命令只把方案算准。')
    lines.push('把上面「现成脚本」那一行里去掉 --dry-run，跑它即可（它会先备份三件套再动手）。')
    out(lines.join('\n'))
    return bye(0)
  }

  out(`snapshot 没有这个子命令：${sub}\n\n  可选：list / now / diff / restore`)
  return bye(1)
}

/**
 * `export`（0.18.0 · W4）：把记忆导出成能带走、能导回来的东西。
 *
 * 三条硬规矩：
 *  ① 逻辑全在 `lib/macro/portability.js`，CLI 只做参数与回执——两份实现一定漂。
 *  ② `--to` 不给就把正文打到 stdout（可以 `> file`），摘要走 stderr：
 *     混在一起会毁掉重定向出来的文件。
 *  ③ 敏感信息**只提示**，不改正文、不阻断导出：这是出口处的提醒，不是审查。
 */
async function cmdExport(args) {
  const P = await import('../lib/macro/portability.js')
  const cwd = cwdOf(args)
  const dir = typeof args['project-dir'] === 'string' && args['project-dir'].trim() !== '' ? args['project-dir'] : '.dsh-meow'
  // [local-patch 2026-12-15 P318] 缺值会被 parseArgv 记成 true：别让过滤/输出参数静默退回「全部 / 屏幕」。
  const textArg = (key, what) => {
    const raw = args[key]
    if (raw === undefined) return undefined
    if (typeof raw !== 'string' || raw.trim() === '') {
      out(`--${key} 缺值：后面要跟${what}——这次一条都没导出。`)
      process.exit(1)
    }
    return raw
  }
  const format = String(args.format ?? 'jsonl').trim().toLowerCase()
  if (format !== 'jsonl' && format !== 'md') {
    out(`--format 只认 jsonl / md，收到 ${format}`)
    process.exit(1)
  }
  const status = String(args.status ?? 'all').trim()
  if (!['all', 'active', 'stale', 'archived'].includes(status)) {
    out(`--status 只认 all / active / stale / archived，收到 ${status}`)
    process.exit(1)
  }
  // [local-patch 2026-12-13 P132] 层名打错不再静默导出一份 0 条：旧行为把不认识的层直接丢掉，
  // 回执只写「条目：0 条 / 空」，看起来像库是空的。
  const levelArg = textArg('level', '层名（逗号分隔，如 fact,lesson）')
  const split = levelArg === undefined ? { levels: undefined, unknown: [] } : P.splitLevelsArg(levelArg)
  if (split.unknown.length > 0) {
    out(`--level 只认 ${P.LEVELS.join(' / ')}，收到 ${split.unknown.join('、')}——这次一条都没导出。`)
    process.exit(1)
  }
  const levels = split.levels
  const project = textArg('project', '一个非空项目名（多项目用英文逗号分隔）') ?? ''
  const agentId = engineOptions(args).agentId
  const includePrivate = args['include-private'] === true
  const r = P.exportMemories({
    workspace: cwd,
    dir,
    format,
    status,
    ...(levels === undefined ? {} : { levels }),
    project,
    withLinks: args['no-links'] !== true,
    selfId: agentId,
    includePrivate,
  })
  if (!r.exists) {
    out(`这个工作区还没有记忆库：${r.dbPath}\n（先 remember 一条，或确认 --cwd 指对了）`)
    process.exit(1)
  }
  const toArg = textArg('to', '导出文件路径')
  const to = toArg !== undefined ? toArg : (typeof args._[0] === 'string' ? args._[0] : '')
  const saved = to === '' ? null : P.writeExportFile(to, r.text)
  const layers = Object.entries(r.byLevel).map(([k, v]) => `${k} ${v}`).join(' / ') || '空'
  const viewText = includePrivate
    ? '完整导出（--include-private：含别的 agent 的 private）'
    : `agent=${agentId}${r.hiddenCount > 0 ? `（别人的 private 未导出 ${r.hiddenCount} 条；完整导出加 --include-private）` : '（按当前可见范围，没有隐藏条目）'}`
  const summary = [
    `导出（${format}）· 工作区 ${cwd}`,
    `  库：      ${r.dbPath}`,
    `  视角：    ${viewText}`,
    `  条目：    ${r.entries} 条${status === 'all' ? '' : `（只导 ${status}）`}${project === '' ? '' : `（只导项目 ${project}）`} · ${layers}${r.unknownLevels?.length > 0 ? `\n  层名：    有 ${r.unknownLevels.join('、')} 不认识，跳过了——这一份里没有它们` : ''}`,
    `  连线：    ${r.links} 条${r.linkDropped > 0 ? `（另有 ${r.linkDropped} 条另一端不在导出范围里，没带出去）` : ''}${r.linkError ? `（星图读不了：${r.linkError}）` : ''}`,
    `  内容：    ${r.bytes.toLocaleString('en-US')} B${saved ? ` → ${saved.file}` : '（打到屏幕）'}`,
    P.sensitiveReport(r.sensitive, r.text.split('\n').length),
  ]
  if (format === 'jsonl') summary.push(`  导回来：  macro-memory import ${saved ? saved.file : '<文件>'}（先预览，再 --apply=<印>）`)
  if (args.json === true) {
    out(JSON.stringify({
      workspace: cwd,
      dbPath: r.dbPath,
      format,
      status,
      viewAgent: agentId,
      includePrivate,
      hiddenCount: r.hiddenCount,
      entries: r.entries,
      byLevel: r.byLevel,
      links: r.links,
      linkError: r.linkError,
      bytes: r.bytes,
      file: saved === null ? null : saved.file,
      sensitive: r.sensitive,
    }, null, 2))
  } else if (saved === null) {
    // 正文 → stdout，摘要 → stderr：重定向出来的文件里只有正文。
    process.stdout.write(r.text.endsWith('\n') || r.text === '' ? r.text : `${r.text}\n`)
    process.stderr.write(`${summary.join('\n')}\n`)
  } else {
    out(summary.join('\n'))
  }
}

/**
 * `import`（0.18.0 · W4）：把导出的 JSONL 装回去。
 *
 * 默认 dry-run：只算「会写几条、会跳过几条」，一个字节不动。
 * 真写要 `--apply=<印>`：印 = sha256(文件内容 + 目标库路径) 前 8 位，换文件或换库都会变。
 * 裸 `--apply` 一律顶回去（§2.4 的既有范式）。
 */
async function cmdImport(args) {
  const P = await import('../lib/macro/portability.js')
  const cwd = cwdOf(args)
  const dir = typeof args['project-dir'] === 'string' && args['project-dir'].trim() !== '' ? args['project-dir'] : '.dsh-meow'
  const file = String(args.from ?? args._[0] ?? '').trim()
  if (file === '') {
    out('import 要一个文件：macro-memory import <文件.jsonl>')
    process.exit(1)
  }
  if (args.apply === true) {
    out('裸 --apply 不认：先跑一次预览，把回执里的 --apply=<印> 整行抄过来。')
    process.exit(1)
  }
  const text = P.readImportFile(file)
  const dryRun = args['dry-run'] === true || args.apply === undefined
  const r = P.importJsonl({
    workspace: cwd,
    dir,
    text,
    overwrite: args.overwrite === true,
    dryRun,
    apply: typeof args.apply === 'string' ? args.apply : '',
  })
  if (args.json === true) {
    out(JSON.stringify(r, null, 2))
    process.exit(r.status === 'error' ? 2 : r.status === 'invalid' || r.status === 'need-apply' || r.status === 'empty' ? 1 : 0)
  }
  if (r.status === 'invalid') {
    const lines = [`文件没通过校验：${r.invalid.length} 行有问题，整批不写`, '']
    for (const bad of r.invalid.slice(0, 12)) lines.push(`  第 ${bad.line} 行：${bad.why}`)
    if (r.invalid.length > 12) lines.push(`  另有 ${r.invalid.length - 12} 行没逐条列出`)
    out(lines.join('\n'))
    process.exit(1)
  }
  if (r.status === 'need-apply') {
    out([`${r.why}`, '', `预览结果：会写 ${r.wouldInsert ?? '?'} 条${r.wouldReplace > 0 ? `（其中替换 ${r.wouldReplace} 条）` : ''}，跳过 ${r.skipped} 条${r.skipped > 0 ? '（同 id 已存在）' : ''}`, ...importRewriteNote(r)].join('\n'))
    process.exit(1)
  }
  if (r.status === 'empty') {
    out(r.why)
    process.exit(1)
  }
  if (r.status === 'error') {
    out(`没导成：${r.why}`)
    process.exit(2)
  }
  if (r.status === 'dry-run') {
    out([
      `预览：${r.entries} 条待导入 · ${r.dbPath}`,
      `  会写：    ${r.wouldInsert ?? '?'} 条${r.wouldReplace > 0 ? `（其中替换 ${r.wouldReplace} 条）` : ''}`,
      `  会跳过：  ${r.skipped} 条${r.skipped > 0 ? (args.overwrite === true ? '（文件里重复的 id，只认第一条）' : '（同 id 已经在库里；要替换加 --overwrite）') : ''}`,
      (r.expiry ?? 0) > 0 ? `  到期日：  文件里 ${r.expiry} 条（真写时逐条写回到期表）` : '',
      `  印：      ${r.stamp}`,
      ...importRewriteNote(r),
      '',
      `真写：macro-memory import "${file}"${args.overwrite === true ? ' --overwrite' : ''} --apply=${r.stamp}`,
    ].join('\n'))
    process.exit(0)
  }
  const expTotal = Number(r.expiry ?? 0)
  const expWritten = Math.max(0, Number(r.expiryWritten ?? 0))
  const expMissing = Math.max(0, expTotal - expWritten)
  out([
    `导入完成：写进 ${r.inserted} 条 · 跳过 ${r.skipped} 条${r.replaced > 0 ? ` · 替换 ${r.replaced} 条` : ''} · 连线 ${r.links} 条${r.linkRemoved > 0 ? ` · 清掉旧连线 ${r.linkRemoved} 条` : ''}`,
    `  库：${r.dbPath}`,
    expTotal > 0 ? `  到期日：  文件里 ${expTotal} 条 · 写回 ${expWritten} 条${expMissing > 0 ? ` · ${expMissing} 条没写进到期表（正文已导入，但到期提醒会缺失；修好到期表后可重试导入或单独更新到期时间）` : ''}` : '',
    r.secretNote,
    ...importRewriteNote(r),
    r.links > 0 ? '  连线已写进星图 sidecar，下一轮巡检（约 12 秒）会把它们收进图里。' : '',
    r.linkRemoved > 0 ? `  覆盖导入清掉旧连线 ${r.linkRemoved} 条（旧正文的关系不会继续挂在新条目上）。` : '',
    r.linkFromLibrary > 0 ? `  其中 ${r.linkFromLibrary} 条的对面是库里已经有的记忆（不在这次文件里）。` : '',
    Array.isArray(r.linkMissing) && r.linkMissing.length > 0
      ? `  有 ${r.linkMissing.length} 条连线接不上：对面那条在文件和库里都找不到（${r.linkMissing.slice(0, 3).map((m) => m.peer).join('、')}${r.linkMissing.length > 3 ? '…' : ''}）`
      : '',
    r.linkSelfSkipped > 0 ? `  自指的连线跳过 ${r.linkSelfSkipped} 条（一条记忆连自己没意义）。` : '',
    r.linkDuplicates > 0 ? `  文件里重复的连线合并掉 ${r.linkDuplicates} 条。` : '',
    r.linkError ? `  连线没写进星图：${r.linkError}` : '',
  ].filter((x) => x !== '').join('\n'))
  process.exit(0)
}

// [local-patch 2026-12-13 P120] 导入时被兜底改写的字段与同文件重复的 id：逐行说清楚。
function importRewriteNote(r) {
  const lines = []
  const co = Array.isArray(r.coerced) ? r.coerced : []
  if (co.length > 0) {
    lines.push(`  字段被改写：${co.length} 处（不是原样进库）`)
    for (const c of co.slice(0, 8)) lines.push(`    第 ${c.line} 行 ${c.field}：${String(c.given)} → ${String(c.used)}（${c.why}）`)
    if (co.length > 8) lines.push(`    另有 ${co.length - 8} 处没逐条列出`)
  }
  const dup = Array.isArray(r.duplicates) ? r.duplicates : []
  if (dup.length > 0) {
    lines.push(`  文件里同 id 重复：${dup.length} 条（只写第一条；--overwrite 也不会替换同一文件里刚写进去的那条）`)
    for (const d of dup.slice(0, 5)) lines.push(`    第 ${d.line} 行：${d.id}`)
    // [local-patch 2026-12-15 P322] 超过 5 条重复也要说明没逐条列出的条数
    if (dup.length > 5) lines.push(`    另有 ${dup.length - 5} 条没逐条列出`)
  }
  return lines
}

async function cmdDoctor(args) {
  const eng = await loadEngine(args)
  const cwd = cwdOf(args)
  const trust = eng.trustState(cwd)
  const stats = eng.stats()
  const lines = []
  lines.push('macro-memory doctor')
  lines.push(`  版本：      ${readVersion()}`)
  lines.push(`  数据目录：  ${eng.dataDir}`)
  lines.push(`  工作区：    ${cwd}`)
  lines.push(`  库目录：    ${trust.dir}${fs.existsSync(trust.dir) ? '' : '（还不存在，首次写入时创建）'}`)
  lines.push(`  全局库：    ${trust.homeDir}`)
  const schema = eng.schemaState(cwd)
  lines.push(`  库版本：    适配层 v${schema.adapterVersion} / 库 ${schema.dbVersion === null ? '还没有库' : `v${schema.dbVersion}`}${schema.readOnly ? '（比适配层新：只读）' : ''}`)
  const share = await eng.shareState()
  lines.push(`  共享：      ${share.mode} —— ${share.mode === 'standalone' ? '直连本地库（没装服务，功能一条不少）' : share.mode === 'shared' ? `写交给 pid ${share.info?.pid}（${share.info?.url ?? ''}），已服务 ${share.stats?.calls ?? 0} 次` : `serve.json 还在但连不上：${share.reason}`}${share.pending > 0 ? `，待补交 ${share.pending} 条` : ''}`)
  lines.push(`  信任：      ${trust.trusted ? '已信任' : `未信任（跑 macro-memory trust "${cwd}"）`}`)
  lines.push(`  引擎：      meow=${eng.ready.meow ? '就绪' : '未就绪'}  nebula=${eng.ready.nebula ? '就绪' : '未就绪'}`)
  lines.push(`  子工具：    ${stats.captured} 个被融合层收下`)
  lines.push(`  工具面：    ${eng.tools.map((t) => t.name).join('、')}`)
  lines.push(`  注入：      L0 ${eng.injection().length} 字符`)
  // mac 上最常见的一种「命令行好好的、后台服务找不到 node」：GUI 会话的 PATH 里没有 Homebrew
  const macPathOk = !isMac() || String(process.env.PATH ?? '').split(':').includes('/opt/homebrew/bin')
  if (isMac()) lines.push(`  macOS：      PATH ${macPathOk ? '含 Homebrew' : '缺 /opt/homebrew/bin（GUI 启动的进程常这样）'}`)
  lines.push('')
  const problems = []
  if (!macPathOk) problems.push('macOS 的 PATH 缺 /opt/homebrew/bin：命令行能用，但 GUI/launchd 起的服务可能找不到 node（serve --install-agent 会把完整 PATH 写进 plist）')
  if (!eng.ready.meow) problems.push('记忆引擎未就绪：多半是库打不开或迁移失败（跑 --verbose 看细节）')
  if (!eng.ready.nebula) problems.push('星图引擎未就绪：检索仍可用，只是没有关联扩散')
  if (!trust.trusted) problems.push('当前工作区未信任：写入会被拒绝（这是有意的防护）')
  if (schema.readOnly) problems.push(`库 schema v${schema.dbVersion} 比适配层 v${schema.adapterVersion} 新：读写暂停，升级 macro-memory 或显式跑 migrate`)
  if (share.mode === 'readonly') problems.push(`serve.json 还在但服务连不上（${share.reason}）：现在写不进去，${share.pending} 条在排队——起 macro-memory serve 补交，或 macro-memory detach 认输回直连`)
  if (problems.length === 0) {
    lines.push('结果：一切正常。')
  } else {
    lines.push('发现的问题：')
    for (const p of problems) lines.push(`  - ${p}`)
  }
  out(args.json === true
    ? JSON.stringify({ version: readVersion(), dataDir: eng.dataDir, trust, ready: eng.ready, stats, problems }, null, 2)
    : lines.join('\n'))
  await eng.close()
  process.exit(problems.length === 0 ? 0 : 1)
}

async function cmdInbox(args) {
  const action = typeof args._[0] === 'string' ? args._[0] : ''
  const cwd = cwdOf(args)
  const { readExperienceInbox, decideExperience } = await import('../lib/macro/experience-inbox.js')
  if (action === 'list') {
    const state = readExperienceInbox(cwd)
    if (!state.ok) {
      process.stderr.write(`inbox：${state.error}\n`)
      process.exit(1)
    }
    const filter = typeof args.status === 'string' ? args.status.trim().toLowerCase() : 'pending'
    if (!['pending', 'accepted', 'rejected', 'all'].includes(filter)) {
      out('inbox list 的 --status 只认 pending / accepted / rejected / all。')
      process.exit(1)
    }
    const entries = filter === 'all' ? state.entries : state.entries.filter((entry) => entry.status === filter)
    if (args.json === true) {
      out(JSON.stringify({ ok: true, workspace: cwd, path: state.path, total: state.entries.length, pending: state.pending, accepted: state.accepted, rejected: state.rejected, entries }))
      return
    }
    if (entries.length === 0) {
      out(filter === 'pending' ? '收件箱是空的：没有待审的候选经验。' : `收件箱里没有 ${filter} 状态的候选经验。`)
      return
    }
    const lines = [`经验收件箱（${filter}）：${entries.length} 条 · 待审 ${state.pending} · 已接受 ${state.accepted} · 已拒绝 ${state.rejected}`]
    for (const entry of entries) {
      lines.push(`- ${entry.id} [${entry.kind}] ${entry.text}`)
      if (entry.memoryId) lines.push(`  已写入记忆 ${entry.memoryId}`)
    }
    if (state.pending > 0) lines.push('审核：macro-memory inbox accept <ID> --cwd <工作区> --content "<确认后的正文>" --project <项目> --keywords a,b,c')
    out(lines.join('\n'))
    return
  }
  if (action === 'accept' || action === 'reject') {
    const id = typeof args._[1] === 'string' ? args._[1].trim() : ''
    if (id === '') {
      out(`用法：macro-memory inbox ${action} <候选ID> ...`)
      process.exit(1)
    }
    const state = readExperienceInbox(cwd)
    if (!state.ok) {
      process.stderr.write(`inbox：${state.error}\n`)
      process.exit(1)
    }
    const existing = state.entries.find((entry) => entry.id === id)
    if (!existing) {
      process.stderr.write(`inbox：这个工作区里没有候选 ${id}。\n`)
      process.exit(1)
    }
    if (existing.status !== 'pending') {
      process.stderr.write(`这个候选已经结案（${existing.status}${existing.memoryId ? `；记忆 ${existing.memoryId}` : ''}），没有重复写入。\n`)
      process.exit(1)
    }
    if (action === 'reject') {
      const result = decideExperience({ workspace: cwd, id, status: 'rejected', reason: typeof args.reason === 'string' ? args.reason : '' })
      if (!result.ok) {
        process.stderr.write(`inbox：${result.error}\n`)
        process.exit(1)
      }
      out(args.json === true ? JSON.stringify({ ok: true, ...result }) : `已拒绝候选 ${id}；只结案，没写入记忆库。`)
      return
    }
    const content = typeof args.content === 'string' ? args.content.trim() : ''
    if (content === '') {
      out('inbox accept 还缺 --content：人工确认后的正文是什么？候选原文留在收件箱，这次未写库、未结案。')
      process.exit(1)
    }
    const project = typeof args.project === 'string' ? args.project.trim() : ''
    if (project === '') {
      out('inbox accept 还缺 --project：正式记忆归哪个项目？例如 --project 项目名 或 --project 全局。')
      process.exit(1)
    }
    const keywords = typeof args.keywords === 'string' ? args.keywords.split(/[,，]/).map((s) => s.trim()).filter(Boolean) : []
    if (keywords.length === 0) {
      out('inbox accept 还缺 --keywords：给几个检索关键词，用逗号分隔。')
      process.exit(1)
    }
    const level = typeof args.level === 'string' ? args.level.trim() : 'lesson'
    if (!['lesson', 'fact', 'topic', 'rules'].includes(level)) {
      out('inbox accept 的 --level 只认 lesson / fact / topic / rules。')
      process.exit(1)
    }
    const importance = cliNumber(args, 'importance', 'importance', { integer: true, min: 1, max: 4 })
    const evidenceRef = Array.from(`收件箱 ${existing.id} 人工接受（${existing.kind}）：${existing.text}`).slice(0, 240).join('')
    const payload = {
      content, level, importance: importance === undefined ? 3 : importance, project, keywords, scope: 'workspace',
      corrected: existing.kind === 'correction', evidence_level: 'candidate', evidence_ref: evidenceRef,
    }
    const eng = await loadEngine(args)
    let result
    try { result = await eng.call('memory_remember', payload, { cwd }) } finally { await eng.close() }
    const receipt = [typeof result?.value === 'string' ? result.value : '', result?.text ?? ''].join('\n')
    const memoryId = (typeof result?.value?.id === 'string' ? result.value.id : '') || receipt.match(/\bid=([A-Za-z0-9][A-Za-z0-9_-]{7,})/)?.[1] || ''
    if (result?.refused === true || memoryId === '') {
      process.stderr.write(`正式记忆没写成，候选仍是待审：${result?.text ?? '引擎没有返回记忆 ID'}\n`)
      process.exit(2)
    }
    const decided = decideExperience({ workspace: cwd, id, status: 'accepted', memoryId })
    if (!decided.ok) {
      process.stderr.write(`正式记忆已写入（${memoryId}），但候选结案没写成：${decided.error}。请保留此 ID，修好收件箱文件权限后人工结案，别盲目重放以免重复写入。\n`)
      process.exit(1)
    }
    out(args.json === true ? JSON.stringify({ ok: true, memoryId, entry: decided.entry, memory: result.value }) : `${result.text}\n候选 ${id} 已接受并结案（记忆 ${memoryId}）。`)
    return
  }
  out('用法：macro-memory inbox <list|accept|reject> [参数]；帮助见 macro-memory --help。')
  process.exit(1)
}

async function cmdPages(args) {
  const action = typeof args._[0] === 'string' ? args._[0] : ''
  const cwd = cwdOf(args)
  const { listProjectPages, readProjectPage, saveProjectPage, rollbackProjectPage, formatProjectPage } = await import('../lib/macro/project-briefs.js')
  if (action === 'list') {
    const project = typeof args.project === 'string' ? args.project : ''
    const result = listProjectPages({ workspace: cwd, project })
    if (args.json === true) {
      out(JSON.stringify({ ok: result.ok, workspace: cwd, missing: result.missing, error: result.error, pages: result.pages }))
    } else if (!result.ok) {
      process.stderr.write(`pages：${result.error || result.missing}\n`)
    } else if (result.pages.length === 0) {
      out(result.missing === 'no-db' ? '这个工作区还没有记忆库；没有可列的专题页。' : result.missing === 'no-table' ? '还没有保存过专题页。' : '没有找到符合条件的专题页。')
    } else {
      out(result.pages.map((p) => `- ${p.id} ${p.title}（${p.project} · ${p.topic} · v${p.currentRev} · ${p.points} 个争点${p.conflicts ? ` · ${p.conflicts} 处立场并存` : ''}）`).join('\n'))
    }
    process.exit(result.ok ? 0 : 1)
  }
  if (action === 'show') {
    const id = typeof args._[1] === 'string' ? args._[1].trim() : ''
    if (id === '') { out('用法：macro-memory pages show <专题页ID> [--history] [--json]'); process.exit(1) }
    const result = readProjectPage({ workspace: cwd, id, history: args.history === true })
    if (args.json === true) out(JSON.stringify(result))
    else if (result.ok) {
      out(formatProjectPage(result.page))
      if (args.history === true) out(`版本史：${result.page.history.map((r) => `v${r.rev} ${r.title}（${r.reason}）`).join('；')}`)
    } else process.stderr.write(`pages：${result.error}\n`)
    process.exit(result.ok ? 0 : 1)
  }
  if (action === 'save') {
    const file = typeof args.file === 'string' && args.file.trim() !== '' ? args.file.trim() : (typeof args._[1] === 'string' ? args._[1].trim() : '')
    if (file === '') { out('用法：macro-memory pages save <JSON文件> [--expected-rev N] [--json]'); process.exit(1) }
    let input
    try {
      const full = path.resolve(file)
      if (fs.statSync(full).size > 65536) throw new Error('JSON 文件超过 64 KiB，请精简主张后再存')
      input = JSON.parse(fs.readFileSync(full, 'utf8'))
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('JSON 顶层要给对象')
    } catch (err) {
      process.stderr.write(`pages：读不了这份 JSON（${err?.message ?? err}）。\n`)
      process.exit(1)
    }
    const allowed = new Set(['project', 'topic', 'title', 'claims', 'reason', 'expectedRev'])
    const unknown = Object.keys(input).filter((k) => !allowed.has(k))
    if (unknown.length > 0) { process.stderr.write(`pages：不认识的保存字段 ${unknown.join('、')}；允许 project/topic/title/claims/reason/expectedRev。\n`); process.exit(1) }
    let expectedRev = input.expectedRev
    if (args['expected-rev'] !== undefined) {
      const flagRev = cliNumber(args, 'expected-rev', 'expected-rev', { integer: true, min: 0 })
      expectedRev = flagRev
    }
    const result = saveProjectPage({ workspace: cwd, project: input.project, topic: input.topic, title: input.title, claims: input.claims, ...(typeof input.reason === 'string' ? { reason: input.reason } : {}), ...(expectedRev === undefined ? {} : { expectedRev }) })
    if (args.json === true) out(JSON.stringify(result))
    else if (result.ok) out(`已保存专题页 ${result.id}「${result.title}」v${result.currentRev}，${result.points} 个争点${result.conflicts ? `，${result.conflicts} 处立场并存` : ''}。`)
    else process.stderr.write(`pages：${result.error}\n`)
    process.exit(result.ok ? 0 : 1)
  }
  if (action === 'rollback') {
    const id = typeof args._[1] === 'string' ? args._[1].trim() : ''
    const rawRev = typeof args._[2] === 'string' ? args._[2].trim() : ''
    if (id === '' || !/^\d+$/.test(rawRev)) { out('用法：macro-memory pages rollback <专题页ID> <正整数版本> [--reason 说明] [--json]'); process.exit(1) }
    const result = rollbackProjectPage({ workspace: cwd, id, toRev: Number(rawRev), reason: typeof args.reason === 'string' ? args.reason : '' })
    if (args.json === true) out(JSON.stringify(result))
    else if (result.ok) out(`已回滚到摘要内容 v${result.restoredFrom}，保存成新版本 v${result.currentRev}；不会撤销原记忆或旧引证的变化。`)
    else process.stderr.write(`pages：${result.error}\n`)
    process.exit(result.ok ? 0 : 1)
  }
  out('用法：macro-memory pages <list|show|save|rollback> [参数]；帮助见 macro-memory --help。')
  process.exit(1)
}

async function cmdStats(args) {
  const cwd = cwdOf(args)
  const dir = typeof args['project-dir'] === 'string' && args['project-dir'].trim() !== '' ? args['project-dir'] : '.dsh-meow'
  // 库账与星图账是两本账：先数库（只读条数），再问星图（可选面板）。
  const { libraryCounts, LIST_LEVELS } = await import('../lib/macro/list.js')
  const lib = libraryCounts(cwd, dir)
  const dbPath = path.join(cwd, dir, 'memory.db')
  // [local-patch 2026-12-13 P106] stats 说自己是只读的，但 loadEngine 会顺手把空库建出来：
  // 空工作区跑一次 stats 就多一个 4 KB 的 memory.db，S1b 判据当场红。
  // 库文件不在时连引擎都不起——要看的东西一样都没有，先把「不建库」这条守住。
  if (!fs.existsSync(dbPath)) {
    const missingNote = '库还没建，星图这次也没问（没有条目可连）。'
    if (args.json === true) {
      out(JSON.stringify({ version: readVersion(), workspace: cwd, dir, db: { path: dbPath, bytes: null }, library: lib, engine: null, panel: '', panelNote: missingNote }, null, 2))
      return
    }
    out([
      '宏记忆 · 库概况',
      `  版本     ${readVersion()}`,
      `  工作区   ${cwd}`,
      `  库       ${dbPath}（文件还没建）`,
      '  条数     0 条，库还没建——写第一条：macro-memory remember "……" --project 项目名',
      '  引擎     没启动（库还没建：stats 只看不建，不为你看一眼就落一个空库）',
      '',
      '星图（宏记忆 · 星图）——这是「条目之间连过线」的图，不是库的条数账：',
      `  ${missingNote}`,
    ].join('\n'))
    return
  }
  const eng = await loadEngine(args)
  const engine = eng.stats()
  let panel = ''
  let panelNote = ''
  if (engine.ready?.nebula === false) {
    panelNote = '这次没挂星图（--no-nebula，或星图插件没装），只看库账。'
  } else {
    try {
      const res = await eng.call('memory_admin', { action: 'stats' }, { cwd })
      panel = String(res.text ?? '')
    } catch (err) {
      panelNote = `星图这次没取到：${String(err?.message ?? err)}`
    }
  }
  let bytes = null
  try {
    bytes = fs.statSync(dbPath).size
  } catch {
    bytes = null
  }
  if (args.json === true) {
    out(JSON.stringify({ version: readVersion(), workspace: cwd, dir, db: { path: dbPath, bytes }, library: lib, engine, panel, panelNote }, null, 2))
    await eng.close()
    return
  }
  const size = bytes === null
    ? '文件还没建'
    : bytes >= 1024 * 1024
      ? `${(bytes / 1048576).toFixed(1)} MB`
      : `${(bytes / 1024).toFixed(1)} KB`
  const lines = [
    '宏记忆 · 库概况',
    `  版本     ${readVersion()}`,
    `  工作区   ${cwd}`,
    `  库       ${dbPath}（${size}）`,
  ]
  if (lib.total === 0) {
    lines.push(lib.exists === false
      ? '  条数     0 条，库还没建——写第一条：macro-memory remember "……" --project 项目名'
      : '  条数     0 条——写第一条：macro-memory remember "……" --project 项目名')
  } else {
    lines.push(`  条数     共 ${lib.total} 条：active ${lib.status.active ?? 0} · stale ${lib.status.stale ?? 0} · archived ${lib.status.archived ?? 0}`)
    const levelText = LIST_LEVELS.filter((one) => Number(lib.levels[one]) > 0).map((one) => `${one} ${lib.levels[one]}`)
    if (levelText.length > 0) lines.push(`  分层     ${levelText.join(' · ')}`)
    const projects = Object.entries(lib.projects).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    if (projects.length > 0) {
      const top = projects.slice(0, 6).map(([name, n]) => `${name} ${n}`)
      const more = projects.length > 6 ? ` 等 ${projects.length} 个` : ''
      lines.push(`  项目     ${top.join(' · ')}${more}`)
    }
    const aliases = Array.isArray(lib.projectAliases) ? lib.projectAliases : []
    if (aliases.length > 0) {
      const shown = aliases.slice(0, 3).map((one) => `${one.from} → ${one.to}（${one.count} 条）`)
      const more = aliases.length > 3 ? ` 等 ${aliases.length} 组` : ''
      lines.push(`  项目名   大小写合并 ${aliases.length} 组：${shown.join('；')}${more}`)
    }
  }
  lines.push(`  引擎     meow ${engine.ready?.meow ? '✓' : '×'} · 星图 ${engine.ready?.nebula ? '✓' : '×'} · 收下 ${engine.captured ?? 0} 个子工具`)
  lines.push('', '星图（宏记忆 · 星图）——这是「条目之间连过线」的图，不是库的条数账：')
  if (panelNote !== '') {
    lines.push(`  ${panelNote}`)
  } else {
    for (const one of panel.split('\n')) lines.push(one === '' ? '' : `  ${one}`)
    if (/还是空的|0 条记忆|0 条连接/.test(panel) && lib.total > 0) {
      lines.push(`  （库里仍有 ${lib.total} 条记忆：图空只说明星图没建或没接上来源，不是记忆丢了。）`)
    }
  }
  out(lines.join('\n'))
  await eng.close()
}

/** 共享层四个命令共用的最小装配：只要 dataDir 与探测，不要全套工具（省内存）。 */
async function shareLite(args) {
  const { resolveDataDir } = await import('../lib/core/paths.js')
  const client = await import('../lib/core/client.js')
  const dataDir = resolveDataDir({ dir: args['data-dir'] })
  return { dataDir, client }
}

/**
 * `serve --install-agent` / `--uninstall-agent`：用户级后台常驻。
 * 默认**不装**，只有用户显式要求才写盘；`--dry-run` 只打印服务文件与命令，零副作用。
 */
async function cmdServeAgent(args) {
  const port = cliNumber(args, 'port', 'port', { integer: true, min: 0, max: 65535 })
  const { dataDir } = await shareLite(args)
  const { installDaemon, uninstallDaemon } = await import('../lib/core/daemon.js')
  const dryRun = args['dry-run'] === true
  const common = {
    dataDir,
    cwd: cwdOf(args),
    port: port === undefined ? 0 : port,
    dryRun,
    execPath: process.execPath,
    entryScript: fileURLToPath(import.meta.url),
  }
  const fmtCmds = (spec) =>
    [...(spec.installCmd ?? []), ...(spec.uninstallCmd ?? [])]
      .map(([cmd, argv]) => `${cmd} ${argv.join(' ')}`)
      .filter((line, i, all) => all.indexOf(line) === i)

  if (args['uninstall-agent'] === true) {
    const res = uninstallDaemon(common)
    if (args.json === true) {
      out(JSON.stringify({
        ok: res.ok,
        dryRun: res.dryRun,
        kind: res.kind,
        servicePath: res.servicePath,
        removed: res.removed,
        stopped: res.stopped,
        ...(Number.isFinite(res.livePid) ? { livePid: res.livePid } : {}),
        ...(res.error ? { error: res.error } : {}),
      }))
    } else if (res.dryRun) {
      out(`（演练，没动任何东西）将卸载 ${res.kind} 服务：${res.servicePath}`)
      for (const line of fmtCmds(res.spec)) out(`  ${line}`)
    } else if (res.ok === false) {
      out([
        `卸载 ${res.kind} 服务未完成：${res.servicePath}（文件已删=${res.removed}，进程已停=${res.stopped}）`,
        `  原因：${res.error ?? '未知错误'}`,
        '记忆库原样保留：只删服务定义与发现文件，一条记忆都不动。',
      ].join('\n'))
    } else if (res.removed || res.stopped) {
      out([
        `已卸载 ${res.kind} 服务：${res.servicePath}（文件已删=${res.removed}，进程已停=${res.stopped}）`,
        '记忆库原样保留：只删服务定义与发现文件，一条记忆都不动。',
      ].join('\n'))
    } else {
      // [local-patch 2026-12-13 P3-32] 没装过不是失败：卸载命令要可以重复执行。
      out(`没有可卸载的 ${res.kind} 服务（${res.servicePath} 不存在）：无需处理，记忆库未动。`)
    }
    process.exit(res.ok === false ? 1 : 0)
  }

  const res = installDaemon(common)
  if (args.json === true) {
    out(JSON.stringify({ ok: res.ok, dryRun: res.dryRun, kind: res.kind, servicePath: res.servicePath, activated: res.activated, warning: res.warning }))
  } else if (res.dryRun) {
    out(`（演练，没写盘）将安装 ${res.kind} 服务：${res.servicePath}`)
    out('')
    out(res.spec.content.trimEnd())
    out('')
    for (const line of res.spec.installCmd.map(([cmd, argv]) => `${cmd} ${argv.join(' ')}`)) out(`  ${line}`)
  } else {
    out([
      `已安装 ${res.kind} 服务：${res.servicePath}（已激活=${res.activated}）`,
      ...(res.warning ? [`  注意：${res.warning}`] : []),
      '',
      '  看状态：  macro-memory share',
      '  要卸载：  macro-memory serve --uninstall-agent',
      '  日志：    <数据目录>/serve.log',
    ].join('\n'))
  }
  process.exit(res.dryRun || res.activated ? 0 : 1)
}

/**
 * `serve`：前台常驻的单写者（PLAN 第 6 节）。
 *
 * 三件事只有它干：唯一写连接、唯一跑 dream 的、唯一打快照的。默认前台；
 * 要开机自启得显式 `serve --install-agent`（launchd / systemd --user / 计划任务）。
 */
async function cmdServe(args) {
  if (args['install-agent'] === true || args['uninstall-agent'] === true) return cmdServeAgent(args)
  const { startServe } = await import('../lib/core/serve.js')
  const port = cliNumber(args, 'port', 'port', { integer: true, min: 0, max: 65535 }) ?? 0
  const srv = await startServe({
    dataDir: args['data-dir'],
    projectDir: args['project-dir'],
    homeDir: args['home-dir'],
    cwd: cwdOf(args),
    port,
    verbose: args.verbose === true,
    force: args.force === true,
  })
  const quiet = args.quiet === true
  if (quiet) {
    // 后台服务的 stdout/stderr 会追加到 serve.log；凭据只留在 0600 的发现文件里。
  } else if (args.json === true) {
    out(JSON.stringify({ url: srv.url, pid: srv.pid, token: srv.token, serveFile: srv.info.file, dataDir: srv.dataDir }))
  } else {
    out([
      '单写者服务起来了（前台运行，Ctrl-C 停）。',
      `  端点：      ${srv.url}`,
      `  pid：       ${srv.pid}`,
      `  令牌：      ${srv.token}`,
      `  发现文件：  ${srv.info.file}`,
      '',
      '从现在起，本机所有走这套 core 的 agent 都会把写交给这条队列（各自不用改配置）。',
      '  · 看状态：  macro-memory share',
      '  · 退出共享：macro-memory detach（服务还活着，只是发现文件被摘掉）',
      '  · 停服务：  Ctrl-C（serve.json 会自己删掉，大家回落直连）',
    ].join('\n'))
  }
  let stopping = false
  const stop = async (sig) => {
    if (stopping) return
    stopping = true
    const r = await srv.close(sig)
    if (!quiet) {
      if (args.json === true) out(JSON.stringify({ stopped: true, reason: r.reason, removed: r.removed }))
      else out(`已停（${r.reason}）：serve.json ${r.removed ? '已删掉，回到直连' : '没删（不是本进程写的，或者已经被清过）'}。`)
    }
    process.exit(0)
  }
  process.on('SIGINT', () => void stop('SIGINT'))
  process.on('SIGTERM', () => void stop('SIGTERM'))
  await new Promise(() => {}) // 前台常驻，只等信号
}

/** `attach`：加入共享（登记 + 补交）。服务不在时如实说，并给出两条路。 */
async function cmdAttach(args) {
  const { dataDir, client } = await shareLite(args)
  const info = client.readServeInfo(dataDir)
  const agent = typeof args.agent === 'string' && args.agent.trim().length > 0 ? args.agent.trim() : `cli-${process.pid}`
  if (!info) {
    out([
      '没有服务在跑（standalone）：直连本地库，记 / 查 / 注入 / dream 一条不少。',
      `  发现文件：  ${client.serveFilePath(dataDir)}（不存在）`,
      '',
      '要让多个 agent 共用一个库、写只走一条队列：另开一个终端跑',
      '  macro-memory serve',
    ].join('\n'))
    process.exit(0)
  }
  const found = await client.discover(dataDir)
  if (found.mode !== 'shared') {
    const pending = client.pendingCount(dataDir)
    out([
      `serve.json 在，但服务连不上（${found.reason}）：现在处于只读档。`,
      `  端点：      ${info.url ?? info.socketPath}`,
      `  pid：       ${info.pid}`,
      `  待补交：    ${pending} 条（${path.join(dataDir, client.PENDING_FILE)}）`,
      '',
      '起服务就补交：macro-memory serve',
      '不想用服务：macro-memory detach',
    ].join('\n'))
    process.exit(1)
  }
  const res = await client.request(info, 'POST', '/attach', { agent, cwd: cwdOf(args) })
  const done = await client.flushPending(dataDir, info)
  const st = res.json
  out([
    `已加入共享（mode=shared），自报名字：${st?.agent ?? agent}`,
    `  端点：      ${info.url ?? info.socketPath}`,
    `  写者：      pid ${info.pid}`,
    `  这次补交：  ${done.sent} 条${done.left > 0 ? `，还剩 ${done.left} 条（服务那边还没写进去，下次再试）` : ''}`,
    `  队列：      ${client.pendingCount(dataDir)} 条待补交`,
    ...(client.deadLetterCount(dataDir) > 0
      ? [`  死信：      ${client.deadLetterCount(dataDir)} 条（${path.join(dataDir, client.DEAD_FILE)}）——补交彻底失败或服务端拒写，不会自动重试`]
      : []),
  ].join('\n'))
  process.exit(0)
}

/** `detach`：删发现文件，回落直连。服务本身不动（它可能还有别的 agent 在用）。 */
async function cmdDetach(args) {
  const { dataDir, client } = await shareLite(args)
  const info = client.readServeInfo(dataDir)
  const pending = client.pendingCount(dataDir)
  const removed = client.removeServeInfo(dataDir)
  const lines = []
  if (!info) {
    lines.push('本来就没在共享（没有 serve.json）：什么都不用做。')
  } else {
    lines.push(`已退出共享：发现文件${removed ? '删掉了' : '删不掉（权限？）'}，之后写库由本进程直连负责。`)
    lines.push(`  被摘掉的写者：pid ${info.pid}（${info.url ?? info.socketPath}）—— 服务本身没被停，别人还能用。`)
  }
  if (pending > 0) {
    lines.push('')
    lines.push(`还有 ${pending} 条待补交（${path.join(dataDir, client.PENDING_FILE)}）。`)
    lines.push('  直连模式下它们不会自动写进去（怕和服务的队列打架）。两条路：')
    lines.push('  1. 先 `macro-memory serve` + `macro-memory attach` 把队列交上去，再 detach；')
    lines.push('  2. 确认这几条不重要，直接删掉那个文件。')
  }
  out(args.json === true ? JSON.stringify({ removed, had: info ? { pid: info.pid, url: info.url } : null, pending }) : lines.join('\n'))
  process.exit(0)
}

/** `share`：只读地看共享层现在什么样。 */
async function cmdShare(args) {
  const { dataDir, client } = await shareLite(args)
  const info = client.readServeInfo(dataDir)
  const found = await client.discover(dataDir)
  const pending = client.pendingCount(dataDir)
  const mode = found.mode === 'stale' ? 'readonly' : found.mode
  const lines = []
  lines.push('macro-memory share')
  lines.push(`  数据目录：  ${dataDir}`)
  lines.push(`  模式：      ${mode} —— ${client.modeNote(mode)}`)
  lines.push(`  发现文件：  ${client.serveFilePath(dataDir)}${info ? '' : '（不存在）'}`)
  if (info) {
    lines.push(`  写者：      pid ${info.pid}  ${info.url ?? info.socketPath}`)
    if (found.stats) {
      const s = found.stats
      lines.push(`  已服务：    ${s.calls} 次调用 / ${s.writes} 次写 / 去重 ${s.dedup} 次`)
      lines.push(`  队列：      现在 ${s.queue} 条，历史峰值 ${s.maxQueue} 条`)
      lines.push(`  连接过的 agent：${(s.agents ?? []).length === 0 ? '（还没有）' : s.agents.map((a) => `${a.agent}×${a.n}`).join('、')}`)
      lines.push(`  运行时长：  ${Math.round((s.uptimeMs ?? 0) / 1000)} 秒（版本 ${s.version}）`)
    }
  }
  lines.push(`  待补交：    ${pending} 条${pending > 0 ? `（${path.join(dataDir, client.PENDING_FILE)}）` : ''}`)
  const deadCount = client.deadLetterCount(dataDir)
  if (deadCount > 0) {
    lines.push(`  死信：      ${deadCount} 条（${path.join(dataDir, client.DEAD_FILE)}）——补交彻底失败或被拒写，不会自动重试`)
  }
  if (mode === 'standalone') {
    lines.push('')
    lines.push('直连模式：功能一条不少，只是没有一个统一的写队列。要共享就 macro-memory serve。')
  }
  out(args.json === true ? JSON.stringify({ mode, dataDir, info: info ? { pid: info.pid, url: info.url, startedAt: info.startedAt } : null, stats: found.stats ?? null, pending, dead: deadCount, reason: found.reason ?? null }, null, 2) : lines.join('\n'))
  process.exit(mode === 'readonly' ? 1 : 0)
}

/**
 * `ui`：开一扇窗。
 *
 * 三种退出方式都算正常：Ctrl-C、关掉终端、或者直接在页面上用够了。关闭走 `close()`，
 * 端口与临时服务一起消失——不留后台进程，不留端口，也不留 `serve.json`（它是客户端，
 * 不是共享服务）。
 */
async function cmdUi(args) {
  const { dataDir } = await shareLite(args)
  const { startUi } = await import('../lib/ui/server.js')
  const cwd = path.resolve(args.cwd ?? process.cwd())
  const port = cliNumber(args, 'port', 'port', { integer: true, min: 0, max: 65535 }) ?? 0
  const ui = await startUi({ dataDir, cwd, port, ...(args.agent ? { agent: String(args.agent) } : {}) })
  if (args.json === true) {
    out(JSON.stringify({ url: ui.url, port: ui.port, token: ui.token, upstream: ui.upstream, dataDir, cwd }, null, 2))
  } else {
    out(
      [
        'macro-memory ui',
        `  地址：      ${ui.url}`,
        `  上游：      ${ui.upstream === 'shared' ? '借用已在跑的 serve' : '界面自己临时起了一个（不写发现文件）'}`,
        `  工作区：    ${cwd}`,
        '',
        '  浏览器打开上面那条地址（带 t= 的那条就是凭据，别贴给别人）。',
        '  Ctrl-C 关掉：端口与临时服务一起消失，不留后台进程。',
      ].join('\n'),
    )
  }
  if (args.open === true && args.json !== true) {
    const { spawn } = await import('node:child_process')
    const spec = browserOpenSpec(ui.url)
    try {
      spawn(spec.command, spec.args, { detached: true, stdio: 'ignore' }).unref()
      out('  已交给系统默认浏览器（--open）。')
    } catch (err) {
      out(`  打不开浏览器（${String(err?.message ?? err)}）：请手动复制上面那条地址。`)
    }
  }
  const bye = async (sig) => {
    try {
      await ui.close(sig)
    } catch {
      // 关不干净也要退
    }
    process.exit(0)
  }
  process.on('SIGINT', () => void bye('SIGINT'))
  process.on('SIGTERM', () => void bye('SIGTERM'))
  await new Promise(() => {})
}

/**
 * 组装 → 执行。所有命令共用一套：解析参数、选命令、异常兜底（打印到 stderr、退 2）。
 */
async function main() {
  const args = parseArgv(process.argv.slice(2))
  if (args.version === true || args._[0] === 'version') {
    out(readVersion())
    process.exit(0)
  }
  if (args.help === true) {
    const target = args._[0]
    if (target === undefined) {
      out(HELP)
      process.exit(0)
    }
    if (!COMMAND_NAMES.includes(target)) reportUnknownCommand(target)
    out(commandHelp(target))
    process.exit(0)
  }
  if (args._.length === 0) {
    out(HELP)
    process.exit(1)
  }
  const cmd = args._.shift()
  if (args.__unknown.length > 0) {
    const first = args.__unknown[0]
    const guess = first.key.startsWith('-') ? '' : nearestFlag(first.key)
    process.stderr.write(`不认识的参数：${first.raw}${guess.length > 0 ? `（是想写 --${guess} 吗？）` : ''}\n`)
    process.stderr.write('参数表看 macro-memory --help；要把以 - 开头的内容当值，请写在 -- 后面。\n')
    process.exit(2)
  }
  if (cmd === 'help') {
    const target = args._[0]
    if (target === undefined) {
      out(HELP)
      process.exit(0)
    }
    if (!COMMAND_NAMES.includes(target)) reportUnknownCommand(target)
    out(commandHelp(target))
    process.exit(0)
  }
  if (!COMMAND_NAMES.includes(cmd)) reportUnknownCommand(cmd)
  checkValueFlags(args)
  switch (cmd) {
    case 'mcp':
      return cmdMcp(args)
    case 'init':
      return cmdInit(args)
    case 'trust':
      return cmdTrust(args)
    case 'remember':
      return cmdRemember(args)
    case 'search':
      return cmdSearch(args)
    case 'read':
      return cmdRead(args)
    case 'update':
      return cmdUpdate(args)
    case 'forget':
      return cmdForget(args)
    case 'project':
      return cmdProject(args)
    case 'injection':
      return cmdInjection(args)
    case 'ambient':
      return cmdAmbient(args)
    case 'refresh':
      return cmdRefresh(args)
    case 'uninstall':
      return cmdUninstall(args)
    case 'migrate':
      return cmdMigrate(args)
    case 'serve':
      return cmdServe(args)
    case 'attach':
      return cmdAttach(args)
    case 'detach':
      return cmdDetach(args)
    case 'share':
      return cmdShare(args)
    case 'ui':
      return cmdUi(args)
    case 'doctor':
      return cmdDoctor(args)
    case 'snapshot':
      return cmdSnapshot(args)
    case 'export':
      return cmdExport(args)
    case 'import':
      return cmdImport(args)
    case 'stats':
      return cmdStats(args)
    case 'inbox':
      return cmdInbox(args)
    case 'pages':
      return cmdPages(args)
    default:
      out(`没有这个命令：${cmd}\n\n${HELP}`)
      process.exit(1)
  }
}

main().catch((err) => {
  // [local-patch 2026-12-13 P107] 库被写坏时不再甩 node:sqlite 的原文与整段调用栈：
  // 那不是「命令写错了」，用户要的是「哪个文件、接下来怎么办」。
  if (isDbBrokenError(err)) {
    process.stderr.write(`macro-memory：${dbBrokenHelp(targetDbPath(), err?.message ?? err)}\n`)
    process.exit(2)
  }
  process.stderr.write(`macro-memory 出错：${err?.stack ?? err}\n`)
  process.exit(2)
})

/** 从命令行里认出这次要碰的库文件，只给坏库话术指路用；认不出就退回默认路径。 */
function targetDbPath() {
  const argv = process.argv.slice(2)
  const valueOf = (flag) => {
    const i = argv.indexOf(flag)
    if (i < 0) return ''
    const next = argv[i + 1]
    return typeof next === 'string' && !next.startsWith('-') ? next : ''
  }
  const base = valueOf('--cwd') || process.cwd()
  const dir = valueOf('--project-dir') || '.dsh-meow'
  return path.join(base, dir, 'memory.db')
}
