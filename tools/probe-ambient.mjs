/**
 * 验收：L0.5「宏记忆 · 现状」快照（lib/macro/ambient.js）。
 *
 * 这一段每轮都会进请求（追加在消息尾部），所以坏法的代价不对称：
 * - 多写一句 = 每轮多付一次 token；写错一句 = 每轮都错，而且看起来很像「模型自己记岔了」。
 * - 抛错 = 宿主 assemble 直接失败 → 整个插件被别人当成「会把会话搞崩的插件」。
 * 因此这支探针按三块验：
 * 1) **纯函数** buildAmbient：分层计数、规矩、待办、项目、上限截断、尾巴标记、空库/坏库。
 * 2) **开关与缓存** createAmbient：enabled 关掉是否真不出现、库不存在时是否**绝不建库**、
 *    同一工作区是否命中缓存、TTL 过期是否重建、text 必须是同步的纯字符串。
 * 3) **接线**（index.js 源码形状）：section 与 context 都注册了吗、开关是否走活配置、
 *    section 那段的文字有没有被顺手改成「跟现状走」（那样就每轮打前缀缓存）。
 * 4) **CLI 出口** `macro-memory ambient`：口径函数与注入层同一把尺、engine 不自算一遍账、
 *    空工作区跑一遍不建库且把「为什么没有」说清楚。
 *
 * 不启动 DSH、不碰真库：假 db 喂数据，假 meow 记账；CLI 那两条跑在临时目录里。
 * 用法：node tools/probe-ambient.mjs
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  AMBIENT_MAX_CHARS,
  AMBIENT_MAX_CHARS_HARD,
  AMBIENT_NAME,
  AMBIENT_ORDER,
  AMBIENT_TAIL_MARK,
  AMBIENT_TODO_FRESH_DAYS,
  ambientAllowed,
  ambientCharsOf,
  ambientEnabledOf,
  buildAmbient,
  createAmbient,
} from '../lib/macro/ambient.js'
import { root } from './_root.mjs'

const results = []
const check = (label, ok, extra = '') => {
  results.push({ label, ok, extra })
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (extra ? '  ' + extra : ''))
}
const norm = (s) => s.replace(/\r\n/g, '\n')
const DAY = 864e5
const NOW = Date.UTC(2026, 11, 6, 10, 0, 0)

/** 造一个「像 meow db」的对象：按层给行，可选让某层抛错。 */
function fakeDb(byLevel, { throwOn = [] } = {}) {
  return {
    list(level) {
      if (throwOn.includes(level)) throw new Error('boom')
      return byLevel[level] ?? []
    },
  }
}
const row = (over = {}) => ({
  id: 'x',
  title: '标题',
  content: '正文',
  importance: 1,
  status: 'active',
  project: '全局',
  subcategory: null,
  created_at: NOW - DAY,
  updated_at: NOW - DAY,
  ...over,
})

// ── 1. 纯函数 ───────────────────────────────────────────────────────────────
{
  const db = fakeDb({
    user: [row({ title: '我在做 DSH 插件' })],
    rules: [
      row({ title: '旧的次要规矩', importance: 2, updated_at: NOW - 30 * DAY }),
      row({ title: '红线：别动 DSH 进程', importance: 4, updated_at: NOW - 9 * DAY }),
      row({ title: '口径：先备份再改', importance: 3, updated_at: NOW - 2 * DAY }),
      row({ title: '第四条不该出现', importance: 1, updated_at: NOW - DAY }),
    ],
    fact: [row({ title: 'f1' }), row({ title: 'f2' })],
    project: [
      row({ title: '星港要收尾', project: '星港', subcategory: 'todo', importance: 3 }),
      row({ title: '星港的定位', project: '星港' }),
      row({ title: '旧待办早做完了', project: '星港', subcategory: 'todo', updated_at: NOW - 90 * DAY }),
      row({ title: '宏记忆的分层', project: '宏记忆' }),
    ],
  })
  const built = buildAmbient(db, { now: NOW })
  check('分层计数与总数对得上', built.total === 11 && built.byLevel.rules === 4 && built.byLevel.project === 4, `total=${built.total}`)
  check('标题行写明「共 N 条在用」和近 7 天更新数', built.text.includes('共 11 条在用') && built.text.includes('近 7 天更新'), built.text.split('\n')[0])
  check('规矩按重要度优先，且最多 3 条', built.rules.length === 3 && built.rules[0].startsWith('红线'), JSON.stringify(built.rules))
  check('规矩之外的第 4 条不进正文', !built.text.includes('第四条不该出现'))
  check('7 天内的待办出现，90 天前的不出现', built.todos.length === 1 && built.todos[0].includes('星港要收尾') && !built.text.includes('旧待办'), JSON.stringify(built.todos))
  check('待办带相对时间（今天/昨天/N 天前）', /（(今天|昨天|\d+ 天前)）$/.test(built.todos[0]), built.todos[0])
  check('项目按条数排序', built.projects[0].name === '星港' && built.projects[0].count === 3, JSON.stringify(built.projects))
  check(
    'camelCase 的行也认（宏层别处给的是这种）',
    buildAmbient(fakeDb({ fact: [row({ created_at: undefined, updated_at: undefined, createdAt: NOW, updatedAt: NOW - DAY })] }), { now: NOW }).recent === 1,
  )
}
{
  // 0.53.1：上限不再只是「截短」，宽预算要真的多列——否则那个旋钮会说谎。
  const wideDb = fakeDb({
    rules: Array.from({ length: 8 }, (_, i) => row({ title: `规矩 ${i}`, importance: 4 })),
    project: [
      ...Array.from({ length: 6 }, (_, i) => row({ title: `项目 ${i}`, project: `P${i}` })),
      ...Array.from({ length: 5 }, (_, i) => row({ title: `待办 ${i}`, project: 'P0', subcategory: 'todo' })),
    ],
  })
  const narrow = buildAmbient(wideDb, { now: NOW })
  const wide = buildAmbient(wideDb, { now: NOW, maxChars: 1200 })
  check('默认预算只列最要紧的几条（规矩 3 / 项目 3 / 待办 2）', narrow.rules.length === 3 && narrow.projects.length === 3 && narrow.todos.length === 2, `${narrow.rules.length}/${narrow.projects.length}/${narrow.todos.length}`)
  check('预算拉到 900 以上就多列（规矩 6 / 项目 5 / 待办 4）', wide.rules.length === 6 && wide.projects.length === 5 && wide.todos.length === 4, `${wide.rules.length}/${wide.projects.length}/${wide.todos.length}`)
  check('多列了也仍在自己的额度内', wide.text.length <= 1200, `len=${wide.text.length}`)
}
{
  const many = Array.from({ length: 40 }, (_, i) => row({ title: `第 ${i} 条很长的规矩内容` }))
  const capped = buildAmbient(fakeDb({ rules: many }), { now: NOW, maxChars: 60 })
  check('上限真的兜住：文本不超过 maxChars', capped.text.length <= 60, `len=${capped.text.length}`)
  check('截断时带上尾巴标记，读者知道这是残的', capped.text.endsWith(AMBIENT_TAIL_MARK))
  const zero = buildAmbient(fakeDb({ rules: many }), { now: NOW, maxChars: 0 })
  check('maxChars=0 等于明确关掉（空串，不是空壳文本）', zero.text === '')
  check('默认上限就是 AMBIENT_MAX_CHARS', buildAmbient(fakeDb({ rules: many }), { now: NOW }).text.length <= AMBIENT_MAX_CHARS)
}
{
  const empty = buildAmbient(fakeDb({}), { now: NOW })
  check('空库给空串', empty.text === '' && empty.total === 0)
  check('不传 db 也给空串，不抛', buildAmbient(null, { now: NOW }).text === '')
  const broken = buildAmbient(fakeDb({ rules: [row({ title: '能读的那层' })], fact: [] }, { throwOn: ['fact', 'user'] }), { now: NOW })
  check('某一层读崩了，其余层照常出文本', broken.text.includes('能读的那层') && broken.total === 1, broken.text)
}

// ── 2. 开关与缓存 ───────────────────────────────────────────────────────────
{
  check(
    '开关只认 true/false/on/off，别的字一律当关',
    ambientAllowed(true) && ambientAllowed('on') && ambientAllowed(' ON ') && !ambientAllowed('yes') && !ambientAllowed(undefined) && !ambientAllowed(1),
  )
}
{
  let built = 0
  const meow = {
    memoryDbPath: (ws, dir) => join(ws, dir, 'memory.db'),
    getDb: () => {
      built += 1
      return fakeDb({ rules: [row({ title: '缓存测试' })] })
    },
  }
  const existsYes = () => true
  const ticking = (() => {
    let t = NOW
    return () => (t += 10)
  })()
  const mk = () =>
    createAmbient({ enabled: true, maxChars: 300, ttlMs: 50, dirOf: () => '.dsh-meow', meow, existsSync: existsYes, now: ticking, log: () => {} })
  const one = mk()
  const ctx = { agent: { session: { header: { cwd: 'C:\\ws' } } } }
  const t0 = one.decl.text(ctx)
  const t1 = one.decl.text(ctx)
  check('text 是同步字符串（宿主 assemble 不 await）', typeof t0 === 'string' && t0.length > 0)
  check('同一工作区第二次走缓存，不再开库', built === 1 && t1 === t0, `built=${built}`)
  one.clear()
  one.decl.text(ctx)
  check('clear() 之后重建', built === 2)
  const off = createAmbient({ enabled: false, dirOf: () => '.dsh-meow', meow, existsSync: existsYes, log: () => {} })
  check('enabled=false 时正文为空（但段照样注册，免得装配报错）', off.decl.text(ctx) === '' && off.enabled === false)
  const lifeless = createAmbient({ enabled: () => false, dirOf: () => '.dsh-meow', meow, existsSync: existsYes, log: () => {} })
  check('开关是函数时按函数走（设置页改完下一轮生效）', lifeless.decl.text(ctx) === '')
}
{
  let opened = 0
  const noLib = createAmbient({
    enabled: true,
    dirOf: () => '.dsh-meow',
    meow: {
      memoryDbPath: (ws, dir) => join(ws, dir, 'memory.db'),
      getDb: () => {
        opened += 1
        return fakeDb({})
      },
    },
    existsSync: () => false,
    log: () => {},
  })
  const got = noLib.decl.text({ agent: { session: { header: { cwd: 'C:\\nope' } } } })
  check('库里没有这个工作区时绝不建库（getDb 一次都没调）', got === '' && opened === 0)
  const noCwd = noLib.decl.text({})
  check('拿不到 cwd 时给空串而不是猜一个工作区', noCwd === '')
}
{
  check('段名与顺序是常量，不和别处重名', AMBIENT_NAME === 'macro-memory:ambient' && AMBIENT_ORDER === 940)
  check('待办新鲜度窗口是 7 天', AMBIENT_TODO_FRESH_DAYS === 7)
}

// ── 3. 接线（源码形状） ─────────────────────────────────────────────────────
{
  const idx = norm(readFileSync(join(root, 'lib', 'index.js'), 'utf8'))
  check('section 与 context 都注册了', /svc\.section\(\{/.test(idx) && /svc\.context\(ambient\.decl\)/.test(idx))
  check('拆的时候两段一起拆', /disposeSection\?\.\(\)[\s\S]{0,300}disposeAmbient\?\.\(\)/.test(idx))
  check('开关与上限走活配置，不是挂载时读一次', /getCfg:\s*\(\)\s*=>\s*macroCfg/.test(idx))
  // [0.60.1 · AUDIT A] buildSurface 是模块级函数，里面直接写 macroCfg / rerank 会 ReferenceError；
  // 两个活值必须由 apply 一侧注入，设置页改了才即时生效。
  check('buildSurface 的活值从参数进，不引用 apply 内局部量', /function buildSurface\(ctx, bridge, macro, logger, live = \{\}\)/.test(idx) && /rerankState:\s*live\.rerankState/.test(idx) && /getCfg:\s*live\.getCfg/.test(idx))
  check('调用点把 rerankState 的实时状态（含引擎错误）传进去', /rerankState:\s*\(\)\s*=>\s*\(\{[\s\S]{0,200}engineError:/.test(idx))
  check('两个键进了 MACRO_KEYS（不然设置页存不住）', /'ambient'/.test(idx) && /'ambientMaxChars'/.test(idx))
  check('默认是开、默认上限来自 ambient.js 的常量', /ambient:\s*z\.union/.test(idx) && /ambientMaxChars:\s*AMBIENT_MAX_CHARS/.test(idx))
  check('section 那段文字仍是静态的（动态内容只能走 context，否则每轮打缓存）', !/clampGuide\([^)]*buildAmbient/.test(idx))
}

// ── 4. CLI 出口 ─────────────────────────────────────────────────────────────
{
  check('上限口径：字符串数字照收', ambientCharsOf('160') === 160)
  check('上限口径：负数落到 0（=关）', ambientCharsOf(-5) === 0)
  check('上限口径：写坏了回默认，不猜', ambientCharsOf('abc') === AMBIENT_MAX_CHARS && ambientCharsOf(undefined) === AMBIENT_MAX_CHARS)
  check('上限口径：函数形式（设置页热改）也认', ambientCharsOf(() => 200) === 200)
  check('开关口径：on/OFF/大小写都按同一套', ambientEnabledOf('on') === true && ambientEnabledOf(' OFF ') === false)
  check('开关口径：没写=开、写坏=关', ambientEnabledOf(undefined) === true && ambientEnabledOf('maybe') === false)
  check('开关口径：函数形式也认', ambientEnabledOf(() => false) === false)
  // 0.53.1：上限必须有上沿——设置页手滑多打两个零，不能让每轮请求跟着涨两个零。
  check('上限口径：填多大都封在硬上沿（数字与函数两种写法）', ambientCharsOf('999999') === AMBIENT_MAX_CHARS_HARD && ambientCharsOf(() => 1e9) === AMBIENT_MAX_CHARS_HARD, `hard=${AMBIENT_MAX_CHARS_HARD}`)
}
{
  const eng = norm(readFileSync(join(root, 'lib', 'core', 'engine.js'), 'utf8'))
  check('engine 引的是同一份 buildAmbient 与同一把尺', /import \{[^}]*buildAmbient[^}]*\} from '\.\.\/macro\/ambient\.js'/.test(eng) && /import \{[^}]*ambientCharsOf[^}]*\} from '\.\.\/macro\/ambient\.js'/.test(eng))
  check('engine 的 ambient() 直接吐 buildAmbient 的结果，不自己再数一遍', /ambient\(\{ cwd[\s\S]{0,1400}buildAmbient\(Meow\.getDb/.test(eng) && !/ambient\(\{ cwd[\s\S]{0,1400}db\.list\(/.test(eng))
  check('库不在时先判存在、绝不新建', /ambient\(\{ cwd[\s\S]{0,900}fs\.existsSync\(file\)/.test(eng))
  const bin = norm(readFileSync(join(root, 'bin', 'macro-memory.mjs'), 'utf8'))
  check('CLI 有 ambient 命令，且帮助里写了它', /case 'ambient':/.test(bin) && /ambient\s+打印现状快照/.test(bin))
  // 0.53.1：输入框自己也得有上沿——引擎封顶是兜底，界面上不该允许填出越界的数。
  const patch = norm(readFileSync(join(root, 'tools', 'patch-settings-fields.mjs'), 'utf8'))
  check('设置页那一格写了上沿（max 4000，与引擎同一把尺）', /key: "ambientMaxChars"[\s\S]{0,200}max: 4000/.test(patch))
}
{
  const ws = mkdtempSync(join(tmpdir(), 'amb-cli-'))
  const dataDir = mkdtempSync(join(tmpdir(), 'amb-cli-data-'))
  const cacheDir = mkdtempSync(join(tmpdir(), 'amb-cli-cache-'))
  const run = (args) =>
    spawnSync(process.execPath, [join(root, 'bin', 'macro-memory.mjs'), 'ambient', '--cwd', ws, '--data-dir', dataDir, '--no-nebula', ...args], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, XDG_CACHE_HOME: cacheDir, LOCALAPPDATA: cacheDir },
      timeout: 60000,
    })
  const json = run(['--json'])
  let got = null
  try {
    got = JSON.parse(String(json.stdout ?? '').trim())
  } catch {
    got = null
  }
  check('空工作区跑 CLI：退出码 0、JSON 能解析', json.status === 0 && got !== null, String(json.stderr ?? '').trim().slice(0, 120))
  check('空工作区跑 CLI：给空文本 + 一句「为什么没有」', got?.text === '' && /还没有记忆库/.test(String(got?.why ?? '')))
  check('空工作区跑 CLI：**没有**顺手建出 .dsh-meow', !existsSync(join(ws, '.dsh-meow')))
  check('空工作区跑 CLI：上限与开关照配置报（默认 420 / 开）', got?.limit === AMBIENT_MAX_CHARS && got?.enabled === true)
  const human = run([])
  const flat = String(human.stdout ?? '')
  check('人读版把工作区/开关/上限/说明都摆出来了', human.status === 0 && /工作区/.test(flat) && /开关\s+开/.test(flat) && /上限\s+420 字/.test(flat) && /说明\s+这个工作区还没有记忆库/.test(flat))
}

// ── 汇总 ───────────────────────────────────────────────────────────────────
const failed = results.filter((r) => !r.ok)
console.log('---')
console.log(`结果：${results.length - failed.length}/${results.length} PASS`)
if (failed.length) {
  console.log('失败项：')
  for (const f of failed) console.log('  - ' + f.label + (f.extra ? '  ' + f.extra : ''))
}
process.exit(failed.length ? 1 : 0)
