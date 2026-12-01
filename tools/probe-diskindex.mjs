/**
 * probe-diskindex —— 冷启动的判据 R37（0.23.0 落盘 / 0.24.0 默认关）
 *
 * 背景：真库 2,660 条、首次检索 163.9s（`--cpu-prof` 里 `buildCoocSyn` 独占 65.8%）。
 * 0.23.0 做了两件事，这一支只管第二件：
 *   ① 建表算法本身的三处等价加速（`pickFrom` 有界 top-K、`cmpText` 切段记忆化、项目层 Set）
 *   ② **索引落盘**：索引是 docs 的纯函数（签名 + 口径位就是键），那就把它原样写到盘上，
 *      下一个进程按键取回来，不用再切一遍词。CLI 一次 `search`、MCP 每次重启都是新进程，
 *      这是「卡住」与「秒回」的差别。
 *
 * 落盘这一层有四条命门，缺一条都是「快但错」，所以每条都有阴性对照：
 *   R37.1 读盘表与现建表的命中逐位相同（id 与分数都不许飘）
 *   R37.2 盘上真落了文件（不是「以为存了其实什么都没写」）
 *   R37.3 坏文件当没命中：重建、结果不变、文件被换成好的（坏表绝不许参与排序）
 *   R37.4 代码指纹不符就作废：改过建表逻辑的旧表不能拿来答新问题，且会被新表覆盖
 *   R37.5 库变了就换键：新条目要能查到，旧键的表不许冒充
 *   R37.6 `diskCache:false` 一张文件都不写（给「量别的轴」的探针留一条干净路）
 *   R37.7 内存缓存命中时不再碰盘（第二问不许重复反序列化）
 *   R37.8 默认不落盘，要它得显式说（`MEOW_INDEX_DISK=on` 打开；`=off` 连显式 diskCache:true 也硬关）
 *
 * [0.24.0] 项目层改成闭式之后建库只剩 0.4s，一个 10.7MB 的索引文件换不回什么，反而多一遍
 * 序列化 + 写盘，实测比现建还慢——所以落盘默认关掉了，机制留着给万条级大库，判据一条没删。
 *
 * 用法：node tools/probe-diskindex.mjs
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serialize, deserialize } from 'node:v8'
import { search, clearSearchIndexCache, searchIndexDiskInfo, setActiveHomeDir } from '../vendor/meow-memory/lib/index.js'

let pass = 0
const fails = []
function ok(id, fn) {
  try {
    fn()
    pass += 1
    console.log(`PASS   ${id}`)
  } catch (err) {
    fails.push(`${id}: ${err.message}`)
    console.log(`FAIL   ${id} — ${err.message}`)
  }
}
const eq = (a, b, w) => {
  if (a !== b) throw new Error(`${w}: 期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`)
}
const truthy = (v, w) => {
  if (!v) throw new Error(w)
}

// 临时家目录放系统 temp：不写死盘符，跑完自删（探针之间也不互相踩）。
const HOME = mkdtempSync(join(tmpdir(), 'meow-diskindex-'))
setActiveHomeDir(HOME)
const CACHE_DIR = join(HOME, 'index-cache')

const mk = (i, body, kw) => ({
  id: `d${i}`,
  title: `第 ${i} 条`,
  content: body,
  keywords: kw,
  project: i % 3 === 0 ? '甲项目' : '乙项目',
  level: 'fact',
  status: 'active',
  importance: 2,
  created_at: 1700000000000 + i * 1000,
  updated_at: 1700000000000 + i * 1000,
})

const DOCS = [
  mk(1, '稠密检索要走模型，模型没装的时候必须逐位退回词法，不许凭空加分。', ['稠密', '降级', '词法']),
  mk(2, '冷启动慢是因为每次进程都重新建一遍共现桥词表，真库要切一亿次比较。', ['冷启动', '共现', '索引']),
  mk(3, '把索引写到盘上，键是签名加口径位，签名一变就换一份新的表。', ['索引', '落盘', '签名']),
  mk(4, '序列化要能原样往返 Map 与 Set，键的顺序也必须一模一样。', ['序列化', 'Map', '顺序']),
  mk(5, '坏文件不许参与排序，读到一半断电留下的半个文件要当没命中处理。', ['坏文件', '容错', '排序']),
  mk(6, '代码指纹把建表函数的源码串起来哈希，逻辑一改旧表自动作废。', ['指纹', '作废', '源码']),
  mk(7, 'qwen embedding 的中文模型比 bge 大，但本地推理更慢，要按轴分别量。', ['模型', 'embedding', '推理']),
  mk(8, '判据要能红：挖掉指纹校验，旧表就会被拿来答新库，这一条必须检测得到。', ['判据', '指纹', '红线']),
  mk(9, '项目层的共现用 Set 判同条，别对整张词表做 indexOf 线性扫描。', ['共现', 'Set', '性能']),
  mk(10, '有界 top-K 与整表排序逐位相同，并列靠词面兜底，不靠插入顺序。', ['top-K', '排序', '并列']),
]

const FRESH = { cache: false, context: false, hop2: false, rerank: false, k: 5 }
// `cache:false` 是「内存盘上一律不缓存」的旧口径（量真冷建时用它），所以这一支要测落盘时
// 走的是 `cache:true` + `clearSearchIndexCache()`：内存清空、盘上那张还在，正好只剩读盘一条路。
const DISK = { ...FRESH, cache: true, diskCache: true }
const sigOf = (hits) => JSON.stringify(hits.map((h) => [h.id, Math.round(h.score * 1e9) / 1e9]))
const Q = '索引落盘之后冷启动还慢吗'

const files = () => (existsSync(CACHE_DIR) ? readdirSync(CACHE_DIR).filter((x) => x.startsWith('idx-') && x.endsWith('.bin')) : [])

console.log('probe-diskindex — 0.23.0 落盘 · 0.24.0 默认关（要它得显式说）\n')

// 基准：不落盘、现建一份，后面所有「读回来的」都要和它逐位相同
const fresh = sigOf(search(Q, DOCS, FRESH))
truthy(fresh.length > 10, '基准检索一条都没命中，后面的对照没有意义')

ok('R37.1 读盘表与现建表命中逐位相同', () => {
  clearSearchIndexCache()
  const a = sigOf(search(Q, DOCS, DISK)) // 建 + 落盘
  clearSearchIndexCache()
  const b = sigOf(search(Q, DOCS, DISK)) // 读盘
  eq(b, a, '读盘与现建')
  eq(a, fresh, '与不落盘的基准')
})

ok('R37.2 盘上真落了文件且有体积', () => {
  const fs2 = files()
  truthy(fs2.length >= 1, `缓存目录里没有 idx-*.bin（${CACHE_DIR}）`)
  const info = searchIndexDiskInfo()
  truthy(info.bytes > 1000, `落盘体积 ${info.bytes} B 太小，像是空表`)
  eq(info.dir, CACHE_DIR, '自述目录')
})

ok('R37.3 坏文件当没命中：重建、结果不变、文件被换好', () => {
  const f = files()[0]
  writeFileSync(join(CACHE_DIR, f), Buffer.from('这不是一个 v8 序列化的盒子'))
  clearSearchIndexCache()
  const got = sigOf(search(Q, DOCS, DISK))
  eq(got, fresh, '坏文件之后的结果')
  const box = deserialize(readFileSync(join(CACHE_DIR, f)))
  truthy(box && box.magic === 'meow-index-v1', '坏文件没被新表覆盖')
})

ok('R37.4 代码指纹不符就作废（旧表不能答新问题）', () => {
  const f = files()[0]
  const box = deserialize(readFileSync(join(CACHE_DIR, f)))
  const goodFp = box.fp
  box.fp = 'deadbeef'
  writeFileSync(join(CACHE_DIR, f), serialize(box))
  clearSearchIndexCache()
  const got = sigOf(search(Q, DOCS, DISK))
  eq(got, fresh, '指纹不符时的结果')
  const after = deserialize(readFileSync(join(CACHE_DIR, f)))
  eq(after.fp, goodFp, '作废后应被新表覆盖回真指纹')
})

ok('R37.5 库变了就换键：新条目查得到，旧表不冒充', () => {
  const before = files().length
  const more = DOCS.concat([mk(99, '刚写进来的一条：索引落盘之后冷启动只要两秒。', ['冷启动', '落盘', '秒回'])])
  clearSearchIndexCache()
  const hits = search('索引落盘之后冷启动只要几秒', more, DISK)
  truthy(hits.some((h) => h.id === 'd99'), '新条目没出现在结果里（拿旧表答新库）')
  truthy(files().length > before, '键变了却还是只留一份表')
})

ok('R37.6 diskCache:false 一张文件都不写', () => {
  const snapshot = files().sort().join(',')
  clearSearchIndexCache()
  const got = sigOf(search(Q, DOCS, { ...DISK, diskCache: false }))
  eq(got, fresh, '结果')
  eq(files().sort().join(','), snapshot, '文件列表')
})

ok('R37.7 内存缓存命中时不再碰盘', () => {
  clearSearchIndexCache()
  const dir = CACHE_DIR
  search(Q, DOCS, DISK) // 填内存
  // 把盘上所有文件删掉：如果第二问还去读盘，就会退化成重建（结果仍对，但这一条要证的是「没去读」）
  for (const f of files()) unlinkSync(join(dir, f))
  const got = sigOf(search(Q, DOCS, DISK))
  eq(got, fresh, '结果')
  eq(files().length, 0, '第二问又把表写回盘上，说明内存缓存没命中')
})

ok('R37.8 默认不落盘，要它得显式说：MEOW_INDEX_DISK=on 打开，=off / 不设都关', () => {
  const before = files().length
  // [0.24.0] 建库 0.4s 之后落盘默认关掉了：不设环境变量、也不传 diskCache 时一张都不许写。
  delete process.env.MEOW_INDEX_DISK
  clearSearchIndexCache()
  eq(sigOf(search(Q, DOCS, { ...FRESH, cache: true })), fresh, '默认口径的结果')
  eq(files().length, before, '默认口径的文件数')
  process.env.MEOW_INDEX_DISK = 'on'
  try {
    clearSearchIndexCache()
    eq(sigOf(search(Q, DOCS, { ...FRESH, cache: true })), fresh, 'MEOW_INDEX_DISK=on 的结果')
    truthy(files().length > before, 'MEOW_INDEX_DISK=on 没打开落盘')
  } finally {
    process.env.MEOW_INDEX_DISK = 'off'
  }
  try {
    const now = files().length
    clearSearchIndexCache()
    eq(sigOf(search(Q, DOCS, DISK)), fresh, 'MEOW_INDEX_DISK=off 的结果')
    eq(files().length, now, 'MEOW_INDEX_DISK=off 仍然写了盘（显式 diskCache:true 也得听环境开关）')
  } finally {
    delete process.env.MEOW_INDEX_DISK
  }
})

rmSync(HOME, { recursive: true, force: true })
if (existsSync(HOME)) console.log(`  注意：临时家目录没删掉（${HOME}）`)

console.log(`\n${pass} 通过 / ${fails.length} 失败`)
if (fails.length > 0) {
  for (const f of fails) console.log(`  · ${f}`)
  process.exitCode = 1
}
