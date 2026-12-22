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
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
  cutByCodePoint,
} from '../lib/macro/ambient.js'
import { root } from './_root.mjs'
import * as Meow from '../vendor/meow-memory/lib/index.js'
import { saveExpiry } from '../lib/macro/expiry.js'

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
/** [local-patch 2026-12-17 P458] 带 p() 的替身：按 SQL 只回它点名的列，content 只在显式查询时返回。 */
function fakePdb(byLevel, { throwOn = [] } = {}) {
  const sqls = []
  let listCalls = 0
  return {
    sqls,
    get listCalls() { return listCalls },
    list(level) {
      listCalls += 1
      return byLevel[level] ?? []
    },
    p(sql) {
      sqls.push(sql)
      const level = /FROM\s+([a-z]+)/i.exec(sql)?.[1]
      if (!level || throwOn.includes(level)) throw new Error('boom')
      return {
        all(...args) {
          const data = byLevel[level] ?? []
          if (/SELECT id, content FROM/.test(sql)) {
            const wanted = new Set(args.map(String))
            return data.filter((r) => wanted.has(String(r.id))).map((r) => ({ id: r.id, content: r.content }))
          }
          const head = sql.split(' FROM ')[0]
          return data.map((r) => {
            const out = { id: r.id, created_at: r.created_at, updated_at: r.updated_at }
            for (const key of ['importance', 'title', 'project', 'subcategory']) {
              if (new RegExp(`\\b${key}\\b`).test(head)) out[key] = r[key]
            }
            return out
          })
        },
      }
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

{
  // [P14] 现状串每轮都进上下文：隐藏账要在纯函数这一层就扣掉，别等上层再擦。
  const db = fakeDb({
    rules: [row({ id: 'vis-rule', title: '公开的规矩', importance: 4 }), row({ id: 'hid-rule', title: '别人私有的规矩', importance: 4 })],
    project: [row({ id: 'hid-todo', title: '别人私有的待办', project: 'X', subcategory: 'todo' })],
  })
  const hidden = new Set(['hid-rule', 'hid-todo'])
  const kept = buildAmbient(db, { now: NOW, hidden })
  check('隐藏的记忆不进现状串（标题不露）', !kept.text.includes('别人私有'), kept.text)
  check(
    '隐藏的记忆也不进条数：总数与分层都扣掉',
    kept.total === 1 && kept.byLevel.rules === 1 && kept.byLevel.project === undefined,
    `total=${kept.total} byLevel=${JSON.stringify(kept.byLevel)}`
  )
  check('没被隐藏的照旧出现', kept.text.includes('公开的规矩'))
  const arr = buildAmbient(db, { now: NOW, hidden: ['hid-rule'] })
  check('hidden 给数组也认（内部统一成 Set）', arr.total === 2 && arr.text.includes('别人私有的待办'), `total=${arr.total}`)
}

{
  // [P51] 回执上印的是 8 位短 id，隐藏账里也就可能是短 id——只按全 id 判等于没挡住。
  const db = fakeDb({
    rules: [
      row({ id: 'amb51aaaa-bbbb', title: '公开的规矩 P51', importance: 4 }),
      row({ id: 'amb51cccc-dddd', title: '别人私有的短 id 规矩', importance: 4 }),
    ],
  })
  const byShort = buildAmbient(db, { now: NOW, hidden: new Set(['amb51ccc']) })
  check('hidden 里是 8 位以内的短 id 时也挡（不念标题、不算条数）', !byShort.text.includes('短 id 规矩') && byShort.total === 1, `total=${byShort.total} text=${byShort.text}`)
  const byFull = buildAmbient(db, { now: NOW, hidden: new Set(['amb51cccc-dddd']) })
  check('hidden 里是全 id 时照旧挡', !byFull.text.includes('短 id 规矩') && byFull.total === 1, `total=${byFull.total}`)
  const stranger = buildAmbient(db, { now: NOW, hidden: new Set(['zzzzzzzz']) })
  check('前缀对不上时不误伤', stranger.total === 2 && stranger.text.includes('短 id 规矩'), `total=${stranger.total}`)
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
  // [P14] 隐藏账随 agent 变：同一个工作区换一份 hidden，不能在 TTL 内继续念旧标题。
  const meow = {
    memoryDbPath: (ws, dir) => join(ws, dir, 'memory.db'),
    getDb: () =>
      fakeDb({
        rules: [row({ id: 'hid-1', title: '只给 A 看', importance: 4 }), row({ id: 'vis-1', title: '谁都能看', importance: 3 })],
      }),
  }
  let hiddenNow = new Set()
  const live = createAmbient({
    enabled: true,
    dirOf: () => '.dsh-meow',
    meow,
    existsSync: () => true,
    now: () => NOW,
    hiddenOf: () => hiddenNow,
    log: () => {},
  })
  const ctx = { agent: { session: { header: { cwd: 'C:\\ws2' } } } }
  const before = live.decl.text(ctx)
  hiddenNow = new Set(['hid-1'])
  const after = live.decl.text(ctx)
  check(
    'hiddenOf 现算：标记隐藏后同一秒就看不见（缓存键含隐藏指纹）',
    before.includes('只给 A 看') && !after.includes('只给 A 看'),
    `${before.split('\n')[0]} | ${after.split('\n')[0]}`
  )
  check(
    '隐藏后只剩可见规则，版本随显示内容改变',
    after.includes('谁都能看') && !after.includes('只给 A 看') && before.split('\n')[0] !== after.split('\n')[0],
    after.split('\n')[0]
  )
  const throwing = createAmbient({
    enabled: true,
    dirOf: () => '.dsh-meow',
    meow,
    existsSync: () => true,
    now: () => NOW,
    hiddenOf: () => {
      throw new Error('账坏了')
    },
    log: () => {},
  })
  check('hiddenOf 抛错时按放行处理，现状串不整段消失', throwing.decl.text({ agent: { session: { header: { cwd: 'C:\\ws3' } } } }) !== '')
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
  // [P14] 第四条注入路径也要过同一本隐藏账（meow 三条注入走 index.js:582 的 provider）。
  check(
    '现状串的隐藏账与 meow 注入同源：index 按当前 agent 现算后传下去',
    /hiddenOf:\s*\(context\)\s*=>\s*visibilityFor\(\{ agent: context\?\.agent \}, meowDirReader\)/.test(idx) &&
      /hiddenOf:\s*typeof ambientOpts\.hiddenOf === 'function'/.test(idx)
  )
  const ambSrc = norm(readFileSync(join(root, 'lib', 'macro', 'ambient.js'), 'utf8'))
  check(
    '隐藏账真的喂进 buildAmbient（不是算完丢掉）',
    /hidden:\s*hiddenIds/.test(ambSrc) && /opts\.hidden instanceof Set/.test(ambSrc) && /hiddenHit\(hiddenIds,\s*row\?\.id\)/.test(ambSrc)
  )
  // P152 · issue #2 B1：同一个工作区可以配不同的 projectDir，键里不带 dir 时先问的那份会冒充另一份。
  check(
    '缓存键带上 projectDir（同一工作区换目录不许串味）',
    /const key = `\$\{workspace\}\\u0000\$\{dir \?\? ''\}\\u0000/.test(ambSrc)
  )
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
  check('engine 引的是同一份 buildResident 与同一把尺', /import \{[^}]*buildResident[^}]*\} from '\.\.\/macro\/ambient\.js'/.test(eng) && /import \{[^}]*ambientCharsOf[^}]*\} from '\.\.\/macro\/ambient\.js'/.test(eng))
  check('engine 的 ambient() 直接吐 buildResident 的结果，不自己再数一遍', /ambient\(\{ cwd[\s\S]{0,3200}buildResident\(Meow\.getDb/.test(eng) && !/ambient\(\{ cwd[\s\S]{0,3200}db\.list\(/.test(eng))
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

// ── P65：按码点截断，注入文本里不出现半个 emoji ───────────────────────────
{
  check('P65a cutByCodePoint 不劈开代理对', cutByCodePoint('a😀b', 2) === 'a😀', JSON.stringify(cutByCodePoint('a😀b', 2)))
  check('P65b cutByCodePoint 够短就原样返回', cutByCodePoint('😀😀', 5) === '😀😀')
  const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
  const emojiRow = (i) => row({ id: `e${i}`, title: `😀😀 待办第 ${i} 条 😀😀`, content: `😀 ${i}`, project: '全局', subcategory: 'todo', importance: 4, created_at: NOW, updated_at: NOW })
  const emojiRules = (i) => row({ id: `r${i}`, title: `😀 规矩 ${i} 要记住 😀`, content: '😀', importance: 4, created_at: NOW, updated_at: NOW })
  const dbEmoji = fakeDb({ project: Array.from({ length: 8 }, (_, i) => emojiRow(i)), rules: Array.from({ length: 4 }, (_, i) => emojiRules(i)), fact: [row()] })
  const bad = []
  let trimmed = false
  for (let max = 40; max <= 140; max += 1) {
    const got = buildAmbient(dbEmoji, { now: NOW, maxChars: max })
    if (got.text.includes(AMBIENT_TAIL_MARK)) trimmed = true
    if (lone.test(got.text)) bad.push(max)
    if (Array.from(got.text).length > max) bad.push(`over${max}`)
  }
  check('P65c 上限 40–140 每个值下都不出现孤立代理，也没超上限', bad.length === 0, bad.slice(0, 6).join(','))
  check('P65d 那批上限确实走到了截断路径（尾巴标记出现过）', trimmed)
}

// ── P81 已过期的待办不该再摊进「还没收尾」 ─────────────────────────────
{
  const ws = mkdtempSync(join(tmpdir(), 'amb-ttl-'))
  const db2 = Meow.getDb(ws, '.dsh-meow')
  const goneId = 'amb00081aaaaaaaaaaaaaaaaaaaaaaaaaaa'
  db2.insert({ id: goneId, level: 'project', title: '过期待办：删掉临时脚本', content: '过期待办：删掉临时脚本', subcategory: 'todo', project: 'ttl', importance: 2, status: 'active', created_at: NOW - DAY, updated_at: NOW - DAY })
  db2.insert({ id: 'amb00082bbbbbbbbbbbbbbbbbbbbbbbbbbb', level: 'project', title: '活着待办：留住长期脚本', content: '活着待办：留住长期脚本', subcategory: 'todo', project: 'ttl', importance: 2, status: 'active', created_at: NOW - DAY, updated_at: NOW - DAY })
  saveExpiry({ workspace: ws, dir: '.dsh-meow', id: goneId, at: Date.parse('2020-01-01T00:00:00Z') })
  const got = buildAmbient(db2, { now: NOW, workspace: ws, dir: '.dsh-meow' })
  check('P81a 已过期的待办不再进「还没收尾」', !got.text.includes('删掉临时脚本'), got.text.split('\n').slice(0, 2).join(' / '))
  check('P81b 没过期的待办照旧列出来', got.text.includes('留住长期脚本'), got.text.split('\n').slice(0, 2).join(' / '))
  check('P81c 文本说清有几条过期被略过', got.text.includes('另有 1 条已过期'), got.text.split('\n').slice(0, 2).join(' / '))
  db2.close?.()
}
// ── P295：多项目条目要按逗号拆开，各自计一次 ─────────────────────────────
{
  const dbP = fakeDb({
    project: [
      row({ title: '多项目一', project: '甲,乙' }),
      row({ title: '甲一', project: '甲' }),
      row({ title: '乙一', project: '乙' }),
      row({ title: '乙二', project: '乙' }),
      row({ title: '多项目空白', project: ' 甲 , 乙 ' }),
    ],
  })
  const got = buildAmbient(dbP, { now: NOW })
  check('P295a 多项目条目按每个项目各计一条', got.projects.length === 2 && got.projects[0].name === '乙' && got.projects[0].count === 4 && got.projects[1].name === '甲' && got.projects[1].count === 3, JSON.stringify(got.projects))
  check('P295b 现状串不把「甲,乙」当单个项目名', got.text.includes('项目：乙 4 · 甲 3') && !got.text.includes('甲,乙'), got.text.split('\n').find((l) => l.startsWith('项目：')) ?? '')
  const dbDup = fakeDb({ project: [row({ title: '重复名', project: '甲,甲' }), row({ title: '甲单', project: '甲' })] })
  const gotDup = buildAmbient(dbDup, { now: NOW })
  check('P295c 同一行重复写同一项目名只计一次', gotDup.projects.length === 1 && gotDup.projects[0].name === '甲' && gotDup.projects[0].count === 2, JSON.stringify(gotDup.projects))
  const gotSingle = buildAmbient(fakeDb({ project: [row({ title: '单项目', project: '甲' })] }), { now: NOW })
  check('P295d 单项目正对照照旧计 1', gotSingle.projects.length === 1 && gotSingle.projects[0].name === '甲' && gotSingle.projects[0].count === 1, JSON.stringify(gotSingle.projects))
}

// ── [local-patch 2026-12-16 P338] 现状快照的项目分布不把全局标记当项目 ────
{
  const got = buildAmbient(fakeDb({
    project: [
      row({ title: '全局一', project: '全局' }),
      row({ title: '全局二', project: 'global' }),
      row({ title: '混合', project: 'Alpha,global' }),
      row({ title: '普通', project: 'Alpha' }),
    ],
  }), { now: NOW })
  const line = got.text.split('\n').find((l) => l.startsWith('项目：')) ?? ''
  check('P338a 现状项目分布不算 全局 / global，混合字段只算真实项目', got.projects.length === 1 && got.projects[0].name === 'Alpha' && got.projects[0].count === 2, JSON.stringify(got.projects))
  check('P338b 现状勾出的项目行不出现全局标记', line === '项目：Alpha 2', line)

  const home = mkdtempSync(join(tmpdir(), 'probe-ambient-p338-home-'))
  mkdirSync(join(home, 'prompts', 'p338'), { recursive: true })
  const labels = readFileSync(join(root, 'vendor/meow-memory/lib/prompts/zh/labels.md'), 'utf8')
  writeFileSync(join(home, 'prompts', 'p338', 'labels.md'), labels.replace(/^- project\.global:.*$/m, '- project.global: 全齐'), 'utf8')
  Meow.setActiveHomeDir(home)
  Meow.setPromptLang('p338')
  const marker = Meow.globalProjectMarker()
  const custom = buildAmbient(fakeDb({
    project: [
      row({ title: '自定义全局', project: marker }),
      row({ title: '自定义混合', project: 'Alpha,全齐' }),
      row({ title: '普通', project: 'Alpha' }),
    ],
  }), { now: NOW })
  const customLine = custom.text.split('\n').find((l) => l.startsWith('项目：')) ?? ''
  check('P338c 自定义 project.global 标记也不当项目，混合字段只算真实项目', marker === '全齐' && custom.projects.length === 1 && custom.projects[0].name === 'Alpha' && custom.projects[0].count === 2 && customLine === '项目：Alpha 2', `marker=${marker} projects=${JSON.stringify(custom.projects)} line=${customLine}`)
  const onlyGlobal = buildAmbient(fakeDb({
    project: [row({ title: '全全局', project: '全局' }), row({ title: '自定义全局', project: marker })],
  }), { now: NOW })
  check('P338d 只有全局标记时不出现「项目：」行', onlyGlobal.projects.length === 0 && !onlyGlobal.text.includes('项目：'), onlyGlobal.text)
  Meow.setPromptLang('zh')
  try { rmSync(home, { recursive: true, force: true }) } catch {}
}

// ── P304 现状串按条数上限截断时，要说清还有多少没列 ───────────────────────
{
  const rulesDb = fakeDb({ rules: Array.from({ length: 4 }, (_, i) => row({ title: `规矩${i}`, importance: 4 - i })) })
  const r = buildAmbient(rulesDb, { now: NOW })
  const ruleLine = r.text.split('\n').find((l) => l.startsWith('你的规矩')) ?? ''
  check('P304a 规矩被上限截掉时说明总数与余量', ruleLine.includes('（共 4 条，另 1 条未列）') && !r.text.includes('规矩3'), ruleLine)

  const projDb = fakeDb({ project: [1, 2, 3, 4, 5].map((i) => row({ title: `P${i}项`, project: `P${i}` })) })
  const p = buildAmbient(projDb, { now: NOW })
  const projLine = p.text.split('\n').find((l) => l.startsWith('项目：')) ?? ''
  check('P304b 项目被上限截掉时说明总项目数与余量', projLine.includes('（共 5 个项目，另 2 个未列）') && !projLine.includes('P4 1') && !projLine.includes('P5 1'), projLine)

  const todoDb = fakeDb({
    project: Array.from({ length: 4 }, (_, i) => row({ title: `待办${i}`, project: 'T', subcategory: 'todo', importance: 4 - i })),
  })
  const t = buildAmbient(todoDb, { now: NOW })
  const todoLine = t.text.split('\n').find((l) => l.startsWith('还没收尾')) ?? ''
  check('P304c 待办被上限截掉时说明还有几条未列', todoLine.includes('（另有 2 条未列）') && !todoLine.includes('待办2') && !todoLine.includes('待办3'), todoLine)

  const small = fakeDb({ rules: [row({ title: '唯一规矩', importance: 4 })], project: [row({ title: '唯一待办', project: '唯一项目', subcategory: 'todo' })] })
  const s = buildAmbient(small, { now: NOW })
  check('P304d 小库正对照不出现未列提示', !s.text.includes('未列') && !s.text.includes('个项目'), s.text)

  const wideDb = fakeDb({
    rules: Array.from({ length: 8 }, (_, i) => row({ title: `宽规矩${i}`, importance: 4 })),
    project: [
      ...Array.from({ length: 6 }, (_, i) => row({ title: `宽项目${i}`, project: `W${i}` })),
      ...Array.from({ length: 5 }, (_, i) => row({ title: `宽待办${i}`, project: 'W0', subcategory: 'todo', importance: 4 })),
    ],
  })
  const w = buildAmbient(wideDb, { now: NOW, maxChars: 1200 })
  const wl = w.text.split('\n')
  check(
    'P304e 宽预算档同样报余量',
    (wl.find((l) => l.startsWith('你的规矩')) ?? '').includes('（共 8 条，另 2 条未列）') &&
      (wl.find((l) => l.startsWith('项目：')) ?? '').includes('（共 6 个项目，另 1 个未列）') &&
      (wl.find((l) => l.startsWith('还没收尾')) ?? '').includes('（另有 1 条未列）'),
    w.text,
  )
}

// ── [local-patch 2026-12-16 P390] createAmbient 要把 workspace/dir 传下去，生产路径才读得到到期表
{
  const ws = mkdtempSync(join(tmpdir(), 'amb-p390-'))
  const dir = '.dsh-meow-p390'
  const db390 = Meow.getDb(ws, dir)
  const now390 = Date.now()
  const gone390 = '0mp390aa-' + '1'.repeat(32)
  const live390 = '0mp390aa-' + '2'.repeat(32)
  db390.insert({ id: gone390, level: 'project', title: 'P390 过期待办：删掉临时脚本', content: 'P390 过期待办：删掉临时脚本', subcategory: 'todo', project: 'p390amb', importance: 2, status: 'active', created_at: now390 - 1000, updated_at: now390 - 1000 })
  db390.insert({ id: live390, level: 'project', title: 'P390 活着待办：留住长期脚本', content: 'P390 活着待办：留住长期脚本', subcategory: 'todo', project: 'p390amb', importance: 2, status: 'active', created_at: now390 - 1000, updated_at: now390 - 1000 })
  saveExpiry({ workspace: ws, dir, id: gone390, at: Date.parse('2020-01-01T00:00:00Z') })
  const amb390 = createAmbient({ enabled: true, maxChars: 400, ttlMs: 0, dirOf: () => dir, meow: Meow, existsSync, now: () => now390, log: () => {} })
  const ctx390 = { agent: { session: { header: { cwd: ws } } } }
  const txt390 = amb390.decl.text(ctx390)
  check('P390a createAmbient 接线按 workspace/dir 读到到期表，过期待办不再进「还没收尾」', !txt390.includes('P390 过期待办'), txt390)
  check('P390b 未过期待办照旧保留', txt390.includes('P390 活着待办'), txt390)
  check('P390c 现状串如实说明有一条过期被略过', txt390.includes('另有 1 条已过期'), txt390)
  db390.close?.()
  rmSync(ws, { recursive: true, force: true })
}

// ── [local-patch 2026-12-17 P458] 现状快照先读元数据，不整表读正文 ───────────
{
  const pdb = fakePdb({
    rules: [row({ title: '元数据规矩', importance: 4 })],
    fact: [row({ title: '隐藏正文', content: '很长很长的正文'.repeat(100) })],
    project: [row({ title: '元数据项目', project: '甲' })],
  })
  const built = buildAmbient(pdb, { now: NOW })
  const sqlText = pdb.sqls.join('\n')
  const factSqls = pdb.sqls.filter((s) => /FROM fact\b/.test(s))
  const listSqls = pdb.sqls.filter((s) => /FROM rules\b/.test(s) && /\btitle\b/.test(s))
  const projectSqls = pdb.sqls.filter((s) => /FROM project\b/.test(s) && /\btitle\b/.test(s))
  check(
    'P458a 现状快照走元数据查询，不调用 db.list，也不为 fact 取正文',
    built.total === 3 && built.rules[0].startsWith('元数据规矩') && built.projects[0].name === '甲' &&
      pdb.listCalls === 0 && factSqls.length > 0 && !factSqls.some((s) => /\bcontent\b/.test(s)) &&
      listSqls.length > 0 && projectSqls.length > 0 && !/SELECT id, content/.test(sqlText),
    sqlText,
  )

  const pdb2 = fakePdb({
    rules: [row({ title: '', content: '规则没有标题才回退正文', importance: 4 })],
    project: [row({ title: null, content: '待办没有标题也回退正文', project: '乙', subcategory: 'todo', importance: 2 })],
  })
  const built2 = buildAmbient(pdb2, { now: NOW })
  const contentSqls = pdb2.sqls.filter((s) => /SELECT id, content FROM/.test(s))
  check(
    'P458b 只有标题为空的 rules / project 才按 id 补查正文',
    built2.rules[0].includes('规则没有标题') && built2.todos[0].includes('待办没有标题') &&
      contentSqls.some((s) => /FROM rules\b/.test(s)) && contentSqls.some((s) => /FROM project\b/.test(s)) &&
      !contentSqls.some((s) => /FROM fact\b/.test(s)),
    contentSqls.join('\n'),
  )
}

// ── [local-patch 2026-12-19 P618] 隐私缓存键不能用可碰撞的 32 位指纹 ─────────
{
  const secret618 = 'secret-fd1df660'
  const decoy618 = 'hidden-8e2a250f'
  const meow618 = {
    memoryDbPath: (ws, dir) => join(ws, dir, 'memory.db'),
    getDb: () => fakeDb({
      rules: [
        row({ id: decoy618, title: 'P618 自己的可见占位', importance: 4 }),
        row({ id: secret618, title: 'P618 只该给另一位看的私密规则', importance: 4 }),
      ],
    }),
  }
  let hidden618 = new Set([decoy618])
  const amb618 = createAmbient({
    enabled: true, maxChars: 800, ttlMs: 60000, dirOf: () => '.dsh-meow', meow: meow618,
    existsSync: () => true, now: () => NOW, hiddenOf: () => hidden618, log: () => {},
  })
  const ctx618 = { agent: { session: { header: { cwd: 'C:\\p618-ws' } } } }
  const first618 = amb618.decl.text(ctx618)
  check('P618a 第一位执行者隐藏占位条后，正常看到自己的私密规则', first618.includes('P618 只该给另一位看的私密规则') && !first618.includes('P618 自己的可见占位'), first618)
  hidden618 = new Set([secret618])
  const second618 = amb618.decl.text(ctx618)
  check('P618b 碰撞指纹的两位执行者不共用快照：第二位看不到对方私密规则，且看到自己的可见占位', !second618.includes('P618 只该给另一位看的私密规则') && second618.includes('P618 自己的可见占位'), second618)
}

// ── P708：注入额度按码点算，不把 emoji 误判成已超限 ───────────────────────────
{
  const face30 = '😀'.repeat(30)
  const fitRule = buildAmbient(fakeDb({ rules: [row({ id: 'p708-rule-fit', title: face30 })] }), { now: NOW, maxChars: 420 })
  check('P708a 规矩标题 30 个 emoji（30 码点）没超过 40 字，原样保留，不凭空加省略号', fitRule.rules[0] === face30, JSON.stringify(fitRule.rules[0]))

  const tooLong = '甲'.repeat(25) + '😀'.repeat(20)
  const cutRule = buildAmbient(fakeDb({ rules: [row({ id: 'p708-rule-cut', title: tooLong })] }), { now: NOW, maxChars: 420 })
  const cutExpected = '甲'.repeat(25) + '😀'.repeat(14) + '…'
  check('P708b 规矩标题 45 个码点确实超过 40 字，保留前 39 个码点再加省略号', cutRule.rules[0] === cutExpected && Array.from(cutRule.rules[0]).length === 40, JSON.stringify(cutRule.rules[0]))

  const todoTitle = '🧭'.repeat(22)
  const fitTodo = buildAmbient(fakeDb({ project: [row({ id: 'p708-todo-fit', title: todoTitle, project: 'P708', subcategory: 'todo', importance: 4, updated_at: NOW })] }), { now: NOW, maxChars: 420 })
  check('P708c 待办标题 22 个 emoji（22 码点）没超过 24 字，原样展示并照常附相对时间', fitTodo.todos[0] === `${todoTitle}（今天）`, JSON.stringify(fitTodo.todos[0]))

  const longProject = '😀'.repeat(30)
  const projectDb = fakeDb({ project: [row({ id: 'p708-budget-fit', title: '项目', project: longProject, updated_at: NOW })] })
  const fullText = buildAmbient(projectDb, { now: NOW, maxChars: 420 }).text
  const fitBudget = buildAmbient(projectDb, { now: NOW, maxChars: 80 })
  check('P708d 完整快照 77 个码点、额度 80 字，本可整段放入：不截断、不附截断尾巴，完整项目名保留', Array.from(fullText).length === 77 && fitBudget.text === fullText && !fitBudget.text.includes(AMBIENT_TAIL_MARK), `full=${Array.from(fullText).length} units=${fullText.length} got=${fitBudget.text}`)

  const tightBudget = buildAmbient(projectDb, { now: NOW, maxChars: 60 })
  check('P708e 完整快照 77 个码点确实超过额度 60 字：仍截断到 60 个码点以内并说明上限', Array.from(fullText).length === 77 && Array.from(tightBudget.text).length <= 60 && tightBudget.text.includes(AMBIENT_TAIL_MARK), `len=${Array.from(tightBudget.text).length} text=${tightBudget.text}`)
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
