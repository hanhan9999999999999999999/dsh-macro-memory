/**
 * probe-dense.mjs —— 门控 fuse 的回归探针（D 组）。
 *
 * 这一支只测「判据」与「回退路径」，不跑推理：真起一次 embedding 要 250ms 且依赖 30MB 模型，
 * 不适合放进每次 check-all。推理链路另有 E:\Temp\probe-prod-dense.mjs 做人工验证。
 *
 * 覆盖的判据（都是 0.22.5 新写的）：
 *   D1  lexHits 空 → 让稠密并票（空手正是最该说话的时候）
 *   D2  高覆盖（0.8）→ 不许并票（保住词法强序，真库 89% 靠这一条不受影响）
 *   D3  低覆盖（0.3）→ 并票
 *   D4  边界：cover 恰好 0.6 → 不并票（判据是严格小于）
 *   D5  denseFuseCover=0 → 显式关，一律不并
 *   D6  阈值收紧到 0.2 → 覆盖 0.3 的题不再并票
 *   D7  阈值放宽到 0.9 → 覆盖 0.3 的题并票
 *   D8  cover 不是有限数 → 不猜（return false）
 *   D9  searchHybrid 在稠密不可用时逐字返回词法结果
 *   D10 searchHybrid 非 CJK 查询不动（语言门）
 *   D11 rescue 默认不再触发（回执上没有 rescueAdded / rescueTrimmed）
 *   D12 返回答疑里没有 trimmed 折尾标记
 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const ENGINE = new URL('../vendor/meow-memory/lib/index.js', import.meta.url).pathname
const Meow = await import(`file:///${ENGINE.replace(/^\//, '')}`)

let pass = 0
let fail = 0
const ok = (name, cond, extra = '') => {
  if (cond) {
    pass += 1
    console.log(`  ok   ${name}${extra ? '  ' + extra : ''}`)
  } else {
    fail += 1
    console.log(`  FAIL ${name}${extra ? '  ' + extra : ''}`)
  }
}

console.log('── denseFuseWanted 判据 ──')
const F = Meow.denseFuseWanted
ok('D1 空命中 → 并票', F([]) === true)
ok('D2 cover 0.8 → 拦住', F([{ cover: 0.8 }]) === false)
ok('D3 cover 0.3 → 并票', F([{ cover: 0.3 }]) === true)
ok('D4 cover 恰好 0.6 → 拦住（严格小于）', F([{ cover: 0.6 }]) === false)
ok('D5 denseFuseCover=0 → 一律不并', F([{ cover: 0.1 }], { denseFuseCover: 0 }) === false)
ok('D6 阈值收紧 0.2 → 0.3 不并', F([{ cover: 0.3 }], { denseFuseCover: 0.2 }) === false)
ok('D7 阈值放宽 0.9 → 0.3 并票', F([{ cover: 0.3 }], { denseFuseCover: 0.9 }) === true)
ok('D8 cover 非数 → 不猜', F([{ cover: NaN }]) === false)
ok('D8b 没有 cover 字段 → 不猜', F([{}]) === false)

console.log('\n── searchHybrid 回退路径 ──')
const docs = [
  { id: 'a', title: '', content: '主人喜欢把备份放在 D 盘的备份目录，命名带时间戳', keywords: [], level: 'fact' },
  { id: 'b', title: '', content: '周末通常在家做饭，喜欢番茄牛腩', keywords: [], level: 'fact' },
  { id: 'c', title: '', content: 'DSH 的数据目录已经迁到 D 盘，C 盘只剩旧残留', keywords: [], level: 'fact' },
]

const baseOpts = { k: 5, bandKeep: false }
const lexOnly = Meow.search('备份放在哪', docs, baseOpts)

// D9：稠密未就绪时，searchHybrid 必须逐字返回词法结果（不抛错、不返回空）
const hybrid = await Meow.searchHybrid('备份放在哪', docs, baseOpts)
const st = Meow.denseStatus()
const ids = (h) => h.map((x) => x.id).join(',')
if (st.state === 'ready') {
  // 模型已加载的机器上，这条退化成「结果非空」——真正要保证的是不抛错
  ok('D9 稠密就绪时也不抛错', Array.isArray(hybrid) && hybrid.length > 0, `state=${st.state}`)
} else {
  ok('D9 稠密不可用 → 逐字等于词法', ids(hybrid) === ids(lexOnly), `state=${st.state}`)
}

// D10：非 CJK 查询，语言门直接放行词法，dense 不论是否就绪都不介入
const en = await Meow.searchHybrid('where is the backup', docs, baseOpts)
const enLex = Meow.search('where is the backup', docs, baseOpts)
ok('D10 非 CJK 查询不动', ids(en) === ids(enLex))

// D11/D12：默认不再走 rescue，回执上不该出现 rescueAdded / trimmed
const probe = await Meow.searchHybrid('备份', docs, baseOpts)
ok('D11 默认不触发 rescue', probe.rescueAdded === undefined, `rescueAdded=${probe.rescueAdded}`)
ok('D12 默认不折尾', probe.trimmed === undefined, `trimmed=${probe.trimmed}`)

// 显式点名仍然能开回来（能力不砍）
const forced = await Meow.searchHybrid('备份', docs, { ...baseOpts, denseRescue: true })
ok('D13 denseRescue:true 仍可显式启用', Array.isArray(forced))

console.log(`\n${pass} 通过 / ${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
