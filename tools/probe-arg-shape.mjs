// [local-patch 2026-12-13 P149] id / project 收到数组、数字、对象时，以前一律说「不能为空」——
// 调用方明明给了东西，回执却说没给。形状不对与没给要分开说。
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { at } from './_root.mjs'

const home = mkdtempSync(join(tmpdir(), 'p149-shape-home-'))
const ws = mkdtempSync(join(tmpdir(), 'p149-shape-ws-'))
process.env.DSH_HOME = home
const { createMacroEngine } = await import(pathToFileURL(at('lib', 'core', 'engine.js')).href)
const eng = await createMacroEngine({ homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false }, macro: { linkWaitMs: 10, pollStepMs: 10 } })
await eng.trust(ws)
const exec = { cwd: ws, agentId: 'A', sessionId: 'p149' }
const text = (r) => String(r?.text ?? r ?? '')
const call = async (name, args) => {
  try {
    return { ok: true, text: text(await eng.call(name, args, exec)) }
  } catch (err) {
    return { ok: false, text: String(err?.message ?? err) }
  }
}
const results = []
const ok = (cond, name, extra = '') => results.push({ cond: Boolean(cond), name, extra })

// [local-patch 2026-12-14 P249] hygiene 空图也要带出 limit 坏形状说明，不能被早退吞掉。
// 必须在任何 memory_remember 之前跑：图里一旦有节点，走的就不是空图分支。
const p249Bool = await call('memory_admin', { action: 'hygiene', limit: true })
ok(
  p249Bool.ok && p249Bool.text.includes('limit 给的是 布尔值（true）') && p249Bool.text.includes('默认 6') && p249Bool.text.includes('星图里还没有节点'),
  'P249a 空图 hygiene limit:true 仍说明按默认 6 算', p249Bool.text.slice(0, 300),
)
const p249Str = await call('memory_admin', { action: 'hygiene', limit: 'abc' })
ok(
  p249Str.ok && p249Str.text.includes('limit 给的是「abc」') && p249Str.text.includes('默认 6') && p249Str.text.includes('星图里还没有节点'),
  'P249b 空图 hygiene limit:"abc" 仍说原值并按默认', p249Str.text.slice(0, 300),
)
const p249Good = await call('memory_admin', { action: 'hygiene', limit: 3 })
ok(
  p249Good.ok && p249Good.text.includes('记忆体检') && !p249Good.text.includes('不是数字'),
  'P249c 正常 limit 不许多嘴（正对照）', p249Good.text.slice(0, 300),
)

// [local-patch 2026-12-14 P250] sources 空图也要把会话数显示成 0，别印 undefined。
const p250Sources = await call('memory_admin', { action: 'sources' })
ok(
  p250Sources.ok && /星图：\d+ 节点/.test(p250Sources.text) && p250Sources.text.includes('会话') && !p250Sources.text.includes('undefined'),
  'P250a sources 空图显示 0 会话且不印 undefined', p250Sources.text.slice(0, 400),
)

// [local-patch 2026-12-15 P252] 空数组 / [""] 的 String() 是空串，会绕过 P187 的形状说明当成没给。
const p252HygEmpty = await call('memory_admin', { action: 'hygiene', limit: [] })
ok(
  p252HygEmpty.ok && p252HygEmpty.text.includes('limit 给的是 数组（0 项）') && p252HygEmpty.text.includes('默认 6') && p252HygEmpty.text.includes('星图里还没有节点'),
  'P252a 空图 hygiene limit:[] 仍说明数组按默认 6 算', p252HygEmpty.text.slice(0, 400),
)
const p252HygBlank = await call('memory_admin', { action: 'hygiene', limit: [''] })
ok(
  p252HygBlank.ok && p252HygBlank.text.includes('limit 给的是 数组（1 项）') && p252HygBlank.text.includes('默认 6') && p252HygBlank.text.includes('星图里还没有节点'),
  'P252b 空图 hygiene limit:[""] 同样说明数组形状', p252HygBlank.text.slice(0, 400),
)
const p252StatsEmpty = await call('memory_admin', { action: 'stats', hubs: [] })
ok(
  p252StatsEmpty.ok && p252StatsEmpty.text.includes('hubs 给的是 数组（0 项）') && p252StatsEmpty.text.includes('默认 10'),
  'P252c 空图 stats hubs:[] 仍说明数组按默认 10 算', p252StatsEmpty.text.slice(0, 400),
)
const p252BlankStr = await call('memory_admin', { action: 'hygiene', limit: '' })
ok(
  p252BlankStr.ok && p252BlankStr.text.includes('记忆体检') && !p252BlankStr.text.includes('不是数字'),
  'P252d 空字符串仍按没给处理（正对照）', p252BlankStr.text.slice(0, 300),
)

// [local-patch 2026-12-15 P255] nebula_path 的空图 / 出错 / 同一条记忆早退不能吞掉 maxHops 的夹值说明。
// 这段也必须在星图建起来之前跑：有节点后走的是正常路径（P199 / P253 已覆盖）。
const p255Seed = await call('memory_remember', {
  content: 'P255 前置：空图路径也要带参数说明', project: 'shape255', importance: 2, keywords: ['p255seed'],
})
const p255Id = /id=([0-9a-z-]+)/.exec(p255Seed.text)?.[1] ?? ''
ok(p255Id !== '', 'P255 前置：写到一条记忆并拿到 id', p255Seed.text.slice(0, 160))
const p255Empty = await call('memory_link', { action: 'path', a: p255Id, b: p255Id, maxHops: 0 })
ok(
  p255Empty.ok && p255Empty.text.includes('星图里还没有节点') && p255Empty.text.includes('maxHops 给的是「0」') && p255Empty.text.includes('超出 1–12') && p255Empty.text.includes('这次按 1 算'),
  'P255a 空图时 path 的 maxHops:0 仍说明怎么夹值', p255Empty.text.slice(0, 500),
)
const p255EmptyDecimal = await call('memory_link', { action: 'path', a: p255Id, b: p255Id, maxHops: 2.5 })
ok(
  p255EmptyDecimal.ok && p255EmptyDecimal.text.includes('星图里还没有节点') && p255EmptyDecimal.text.includes('只能是整数') && p255EmptyDecimal.text.includes('按 2 算'),
  'P255b 空图时 path 的 maxHops:2.5 仍说明取整', p255EmptyDecimal.text.slice(0, 500),
)
const p255Good = await call('memory_link', { action: 'path', a: p255Id, b: p255Id, maxHops: 6 })
ok(
  p255Good.ok && p255Good.text.includes('星图里还没有节点') && !p255Good.text.includes('maxHops 给的是'),
  'P255c 正常 maxHops 不许多嘴（正对照）', p255Good.text.slice(0, 300),
)

const wrote = await call('memory_remember', {
  content: 'P149 甲：参数形状不对时要说清，不许说成没给', project: 'shape149', importance: 2, keywords: ['p149', 'shape'],
})
const id = /id=([0-9a-z-]+)/.exec(wrote.text)?.[1] ?? ''
ok(id !== '', 'P149 前置：写到一条记忆并拿到 id', wrote.text.slice(0, 160))

const arrId = await call('memory_read', { id: [id] })
ok(!arrId.ok && arrId.text.includes('要给成字符串'), 'P149a 数组 id 要说形状不对', arrId.text.slice(0, 200))
ok(!arrId.text.includes('不能为空'), 'P149b 形状不对不许说成「不能为空」', arrId.text.slice(0, 200))
const numId = await call('memory_read', { id: 42 })
ok(!numId.ok && numId.text.includes('要给成字符串') && numId.text.includes('number'), 'P149c 数字 id 同样说清类型', numId.text.slice(0, 200))
const upd = await call('memory_update', { id: [id], importance: 3 })
ok(!upd.ok && upd.text.includes('要给成字符串'), 'P149d update 的 id 也要说形状', upd.text.slice(0, 200))
const proj = await call('memory_project', { project: ['shape149'] })
ok(proj.text.includes('要给成字符串') && proj.text.includes('一条都没查'), 'P149e project 收到数组要说形状', proj.text.slice(0, 200))
const blank = await call('memory_read', { id: '  ' })
ok(!blank.ok && blank.text.includes('不能为空'), 'P149f 真空串仍说「不能为空」（正对照）', blank.text.slice(0, 160))
const real = await call('memory_read', { id })
ok(real.ok && real.text.includes('P149 甲'), 'P149g 真 id 照常读到（正对照）', real.text.slice(0, 160))

// [local-patch 2026-12-14 P167] 其它工具的同一种错：给了但形状不对，不许说成「没给」。
const qArr = await call('memory_search', { query: ['形状'] })
ok(qArr.text.includes('要给成字符串') && qArr.text.includes('一条都没查'), 'P167a search 的 query 收到数组要说形状', qArr.text.slice(0, 200))
ok(!qArr.text.includes('本地检索需要 query'), 'P167b 形状不对不许说成「需要 query」', qArr.text.slice(0, 200))
const modeNum = await call('memory_search', { query: '形状', mode: 1 })
ok(modeNum.text.includes('mode 要给成字符串'), 'P167c search 的 mode 收到数字要说形状', modeNum.text.slice(0, 200))
const actArr = await call('memory_link', { action: ['link'], a: id, b: id })
ok(actArr.text.includes('action 要给成字符串') && !actArr.text.includes('：没给 action。'), 'P167d link 的 action 收到数组不许说成没给', actArr.text.slice(0, 200))
const aNum = await call('memory_link', { action: 'link', a: 123, b: id })
ok(aNum.text.includes('a 要给成字符串') && !aNum.text.includes('：缺 a（'), 'P167e link 的 a 收到数字不许说成缺 a', aNum.text.slice(0, 200))
const scopeArr = await call('memory_audit', { scope: ['links'] })
ok(scopeArr.text.includes('scope 要给成字符串') && !scopeArr.text.includes('scope 给的是'), 'P167f audit 的 scope 收到数组要说形状', scopeArr.text.slice(0, 200))
const contentNum = await call('memory_remember', { content: 123, project: 'shape167', importance: 2, keywords: ['p167'] })
ok(contentNum.text.includes('content 要给成字符串') && !contentNum.text.includes('必填'), 'P167g remember 的 content 收到数字不许说成没填', contentNum.text.slice(0, 200))

// [local-patch 2026-12-14 P168] docScope 给数组时，以前被当成「没给」，照样跑普通检索。
const docArr = await call('memory_search', { query: 'P149 甲', docScope: ['shape149'] })
ok(docArr.text.includes('docScope 要给成字符串') && docArr.text.includes('一条都没查'), 'P168a docScope 收到数组要说形状', docArr.text.slice(0, 200))
ok(!docArr.text.includes('关于：p149'), 'P168b 形状不对不许照样跑普通检索', docArr.text.slice(0, 200))
const listDocArr = await call('memory_search', { mode: 'list', docScope: ['shape149'] })
ok(listDocArr.text.includes('docScope 要给成字符串'), 'P168c list 模式同样不许忽略 docScope 的形状', listDocArr.text.slice(0, 200))

// [local-patch 2026-12-14 P174] patch 给错形状时，以前 filter 成空数组，回执说「只给了 id」。
const patchStr = await call('memory_update', { id, patch: '旧句=>新句' })
ok(patchStr.text.includes('patch 要给成数组') && !patchStr.text.includes('只给了 id'), 'P174a patch 收到字符串要说形状', patchStr.text.slice(0, 200))
const patchEmpty = await call('memory_update', { id, patch: [] })
ok(patchEmpty.text.includes('空数组') && !patchEmpty.text.includes('只给了 id'), 'P174b 空数组要说清没有一句要改', patchEmpty.text.slice(0, 200))
const patchMixed = await call('memory_update', { id, patch: [{ find: 'P149 甲', replace: 'P149 甲' }, '旧=>新'] })
ok(patchMixed.text.includes('不是「{find') && patchMixed.text.includes('1 条'), 'P174c 数组里混了非对象要指出来', patchMixed.text.slice(0, 200))
const patchOk = await call('memory_update', { id, patch: [{ find: 'P149 甲', replace: 'P149 乙' }] })
ok(patchOk.text.includes('已更新'), 'P174d 正常 patch 照旧生效（正对照）', patchOk.text.slice(0, 200))

// [local-patch 2026-12-14 P178] admin 的 id/compare 与别名表里的名字：形状不对不许 String() 强转。
const whyNum = await call('memory_admin', { action: 'why', id: 123 })
ok(whyNum.text.includes('id 要给成字符串') && whyNum.text.includes('number'), 'P178a admin why 的数字 id 要说形状', whyNum.text.slice(0, 200))
ok(!whyNum.text.includes('查不到'), 'P178b 形状不对不许说成「查不到这条」', whyNum.text.slice(0, 200))
const whyCmp = await call('memory_admin', { action: 'why', id, compare: ['P149 甲'] })
ok(whyCmp.text.includes('compare 要给成字符串'), 'P178c admin why 的 compare 收到数组要说形状', whyCmp.text.slice(0, 200))
const aliasNum = await call('memory_admin', { action: 'projects', aliases: [{ from: 1, to: 2 }] })
ok(aliasNum.text.includes('from 要给成字符串') && !aliasNum.text.includes('「1」→「2」'), 'P178d 别名表的数字 from 要说形状、不许写成别名', aliasNum.text.slice(0, 240))
const aliasToNum = await call('memory_admin', { action: 'projects', aliases: [{ from: 'P178 旧名', to: true }] })
ok(aliasToNum.text.includes('to 要给成字符串') && !aliasToNum.text.includes('「P178 旧名」→「true」'), 'P178e 别名表的数字/布尔 to 同样挡住', aliasToNum.text.slice(0, 240))
const aliasOk = await call('memory_admin', { action: 'projects', aliases: [{ from: 'P178 旧名', to: 'P178 新名' }] })
ok(aliasOk.text.includes('P178 旧名') && !aliasOk.text.includes('要给成字符串'), 'P178f 正常别名照旧进计划（正对照）', aliasOk.text.slice(0, 240))

// [local-patch 2026-12-14 P180] admin 的 action 收到对象/数组时，以前 String() 成「[object Object]」再报未知 action。
const actObj = await call('memory_admin', { action: { a: 1 } })
ok(actObj.text.includes('action 要给成字符串') && !actObj.text.includes('[object Object]'), 'P180a admin 的 action 收到对象要说形状、不许印 [object Object]', actObj.text.slice(0, 200))
const actArr2 = await call('memory_admin', { action: ['hygiene'] })
ok(actArr2.text.includes('action 要给成字符串') && actArr2.text.includes('数组'), 'P180b admin 的 action 收到数组要显示原形', actArr2.text.slice(0, 200))
const actMissing = await call('memory_admin', {})
ok(actMissing.text.includes('缺少必填参数 action') && !actMissing.text.includes('[object Object]'), 'P180c 真没给由必填校验说清（正对照）', actMissing.text.slice(0, 200))

// [local-patch 2026-12-14 P181] project / group / kind / since / until：数组被 String() 拍平后看起来像真筛了。
const sProj = await call('memory_search', { query: 'P149 甲', project: ['shape149'] })
ok(sProj.text.includes('project 给的是数组：按里面的「shape149」查了'), 'P181a search 的单元素 project 数组要带说明转换', sProj.text.slice(0, 200))
const pGroup = await call('memory_project', { project: 'shape149', group: ['docs'] })
ok(pGroup.text.includes('group 要给成字符串') && pGroup.text.includes('组名不是列表'), 'P181b project 的 group 收到数组既有守卫仍生效（正对照）', pGroup.text.slice(0, 200))
const aKind = await call('memory_admin', { action: 'hygiene', kind: ['stale'] })
ok(aKind.text.includes('kind 要给成字符串'), 'P181c hygiene 的 kind 收到数组要说形状', aKind.text.slice(0, 200))
const aSince = await call('memory_admin', { action: 'dream', since: [2026] })
ok(aSince.text.includes('since 要给成字符串'), 'P181d 整理账的 since 收到数组要说形状', aSince.text.slice(0, 200))
const aUntil = await call('memory_admin', { action: 'dream', until: { d: 1 } })
ok(aUntil.text.includes('until 要给成字符串'), 'P181e 整理账的 until 收到对象要说形状', aUntil.text.slice(0, 200))

// [local-patch 2026-12-14 P183] 布尔开关的字符串词：expand:"false" 以前按默认（开）算，history:"true" 被当没给。
const sFalse = await call('memory_search', { query: 'P149 甲', expand: 'false' })
ok(sFalse.text.includes('expand 给的是「false」，按 false 处理了'), 'P183a expand 的 "false" 按字面关掉', sFalse.text.slice(0, 240))
ok(!sFalse.text.includes('expand 给的是「false」，不是 true/false'), 'P183b 不许把明确的 false 说成没给', sFalse.text.slice(0, 240))
const sMaybe = await call('memory_search', { query: 'P149 甲', expand: 'maybe' })
ok(sMaybe.text.includes('不是 true/false') && sMaybe.text.includes('按默认处理'), 'P183c 含糊的值仍按默认并说明（正对照）', sMaybe.text.slice(0, 240))
const longText = 'P183 缩小夹具：这一版正文故意写长一些，后面要把它改短三成以上'
const shortW = await call('memory_remember', { content: longText, project: 'shape149', keywords: ['p183'], importance: 2 })
const shortId = /id=([0-9a-z-]+)/.exec(shortW.text)?.[1] ?? ''
await call('memory_update', { id: shortId, content: 'P183 第二版：短一些但仍算正文。' })
const histTrue = await call('memory_read', { id: shortId, history: 'true', neighbors: 0 })
ok(histTrue.text.includes('版本历史'), 'P183d read 的 history:"true" 要真的取历史', histTrue.text.slice(0, 240))
const histFalse = await call('memory_read', { id: shortId, history: 'false', neighbors: 0 })
ok(!histFalse.text.includes('版本历史'), 'P183e history:"false" 不许当没给', histFalse.text.slice(0, 240))
const shrink = await call('memory_update', { id: shortId, content: '短', allowShrink: 'true' })
ok(shrink.text.includes('已更新'), 'P183f allowShrink:"true" 要真的放行', shrink.text.slice(0, 240))
const badProf = await call('memory_project', { project: 'shape149', profile: 'maybe' })
ok(badProf.text.includes('要给成布尔值') && badProf.text.includes('布尔值'), 'P183g 含糊的 profile 要说清形状', badProf.text.slice(0, 240))

// [local-patch 2026-12-14 P184] remember 的 project / level / keywords：数组只剩「必填」或静默落 fact。
const remBase = { content: 'P184 形状夹具：这一条不该写进去', keywords: ['p184'], importance: 2 }
const pArr = await call('memory_remember', { ...remBase, project: ['甲', '乙'] })
ok(pArr.text.includes('project 要给成字符串') && !pArr.text.includes('project 参数必填'), 'P184a project 数组要说形状，不许说成没给', pArr.text.slice(0, 240))
const pNum = await call('memory_remember', { ...remBase, project: 7 })
ok(pNum.text.includes('project 要给成字符串'), 'P184b project 数字要说形状', pNum.text.slice(0, 240))
const lArr = await call('memory_remember', { ...remBase, project: 'shape149', level: ['rules'] })
ok(lArr.text.includes('level 要给成字符串') && lArr.text.includes('rules'), 'P184c level 数组要说形状，不许静默落 fact', lArr.text.slice(0, 240))
const lBad = await call('memory_remember', { ...remBase, project: 'shape149', level: 'RULES' })
ok(lBad.text.includes('写成 fact 了'), 'P184d level 写错字符串仍按旧口径说明（正对照）', lBad.text.slice(0, 240))
const kwMix = await call('memory_remember', { ...remBase, project: 'shape149', content: 'P184 关键词混了非字符串：这一段是正文', keywords: ['保留词', 9] })
ok(kwMix.text.includes('有 1 项不是字符串') && kwMix.text.includes('保留词'), 'P184e keywords 里的非字符串要交代，不许静默丢', kwMix.text.slice(0, 260))

// [local-patch 2026-12-14 P185] update 的 status / project / keywords：数组被 String() 后理由反着说。
const uStat = await call('memory_update', { id: shortId, status: ['stale'] })
ok(uStat.text.includes('status（给的是 array(1)') && !uStat.text.includes('stale 不在 active/stale/archived'), 'P185a status 数组要说形状，不许说合法值不在枚举里', uStat.text.slice(0, 260))
const uProj = await call('memory_update', { id: shortId, project: ['甲', '乙'] })
ok(uProj.text.includes('project（给的是 array(2)') && !uProj.text.includes('层不接受项目归属'), 'P185b project 数组要说形状，不许说成层级不收', uProj.text.slice(0, 260))
const uKw = await call('memory_update', { id: shortId, keywords: ['保留词二', 7] })
const uKwHit = await call('memory_search', { query: '保留词二', k: 1 })
ok(uKw.text.includes('有 1 项不是字符串') && uKwHit.text.includes(shortId.slice(0, 8)), 'P185c update 的 keywords 混非字符串要交代，能用的词仍留着', uKw.text.slice(0, 260))
const uStatBad = await call('memory_update', { id: shortId, status: 'gone' })
ok(uStatBad.text.includes('gone 不在 active/stale/archived'), 'P185d status 写错字符串仍按旧口径说明（正对照）', uStatBad.text.slice(0, 260))

// [local-patch 2026-12-14 P186] Number(true)=1、Number(['3'])=3：布尔与数组被悄悄当成条数 / 预算。
const nbTrue = await call('memory_read', { id: shortId, neighbors: true })
ok(nbTrue.text.includes('neighbors 要给成数字'), 'P186a read 的 neighbors:true 要说形状', nbTrue.text.slice(0, 260))
const nbArr = await call('memory_read', { id: shortId, neighbors: ['0'] })
ok(nbArr.text.includes('neighbors 要给成数字') && nbArr.text.includes('数组'), 'P186b read 的 neighbors 数组要说形状', nbArr.text.slice(0, 260))
const limBool = await call('memory_admin', { action: 'cost', limit: true })
ok(limBool.text.includes('limit 要给成数字'), 'P186c 面板的 limit:true 要说形状', limBool.text.slice(0, 260))
const budBool = await call('memory_read', { id: shortId, budget: true })
ok(budBool.text.includes('budget 要给成数字'), 'P186d budget:true 要说形状', budBool.text.slice(0, 260))

// [local-patch 2026-12-14 P187] 星图侧 numParam：Number(true)=1、Number(['3'])=3。
const nebSrc = readFileSync(at('vendor', 'dsh-memory-nebula', 'lib', 'index.js'), 'utf8')
const nebFn = nebSrc.match(/function numParam\([\s\S]*?\n}\n/)
const numParam = nebFn ? new Function(`${nebFn[0]}\nreturn numParam`)() : null
const nb = (name, raw, opt) => (numParam ? numParam(name, raw, opt) : { value: NaN, note: '' })
const nbShapeTrue = nb('limit', true, { min: 1, max: 20, def: 6, int: true })
ok(nbShapeTrue.value === 6 && nbShapeTrue.note.includes('布尔值'), 'P187a 星图 limit:true 按默认且说形状', JSON.stringify(nbShapeTrue))
const nbShapeArr = nb('neighbors', ['3'], { min: 1, max: 40, def: 12, int: true })
ok(nbShapeArr.value === 12 && nbShapeArr.note.includes('数组'), 'P187b 星图 neighbors:["3"] 按默认且说形状', JSON.stringify(nbShapeArr))
const nbShapeNum = nb('limit', 5, { min: 1, max: 20, def: 6, int: true })
ok(nbShapeNum.value === 5 && nbShapeNum.note === '', 'P187c 真数字照办且不多话（正对照）', JSON.stringify(nbShapeNum))
const nbShapeZero = nb('min_weight', 0, { min: 0, max: 1, def: 0.5 })
ok(nbShapeZero.value === 0 && nbShapeZero.note === '', 'P187d 权重给 0 照办 0（正对照）', JSON.stringify(nbShapeZero))
const nbShapeEmptyArr = nb('limit', [], { min: 1, max: 20, def: 6, int: true })
ok(nbShapeEmptyArr.value === 6 && nbShapeEmptyArr.note.includes('数组（0 项）'), 'P252e numParam 空数组不再当成没给', JSON.stringify(nbShapeEmptyArr))

// [local-patch 2026-12-14 P188] importance:true、supersedes:5 都被静默吞掉。
const impTrue = await call('memory_remember', { content: 'P188 重要性布尔', project: 'p188', keywords: ['甲'], importance: true })
ok(impTrue.text.includes('importance 要给成') && !impTrue.text.includes('参数必填'), 'P188a importance:true 要说形状，不许说成没给', impTrue.text.slice(0, 240))
const supNum = await call('memory_remember', { content: 'P188 单条数字取代', project: 'p188', keywords: ['甲'], importance: 2, supersedes: 5 })
ok(supNum.text.includes('supersedes 要给成') && supNum.text.includes('number'), 'P188b supersedes:5 要说形状且不假装做过', supNum.text.slice(0, 260))
const oldOne = await call('memory_remember', { content: 'P188 将被取代的旧条', project: 'p188', keywords: ['乙'], importance: 2 })
const oldId = /id=([0-9a-z-]+)/.exec(oldOne.text)?.[1] ?? ''
const supMix = await call('memory_remember', { content: 'P188 混形状取代', project: 'p188', keywords: ['丙'], importance: 2, supersedes: [oldId, 7] })
ok(supMix.text.includes('第 2 项') && supMix.text.includes('number'), 'P188c supersedes 混进数字要点名第几项', supMix.text.slice(0, 300))
const supEmpty = await call('memory_remember', { content: 'P188 空数组取代（正对照）', project: 'p188', keywords: ['丁'], importance: 2, supersedes: [] })
ok(!supEmpty.text.includes('supersedes 要给成'), 'P188d 空数组不多话（正对照）', supEmpty.text.slice(0, 200))

// [local-patch 2026-12-14 P198] expires_hint 给数字：记忆照写、到期账没落，回执一个字都不提。
const expShapeNum = await call('memory_remember', { content: 'P198 到期给数字', project: 'p198', keywords: ['到期'], importance: 2, expires_hint: 20261220 })
ok(expShapeNum.text.includes('expires_hint 要给成') && expShapeNum.text.includes('number'), 'P198a expires_hint 给数字要说形状', expShapeNum.text.slice(0, 240))
const expGone = await call('memory_search', { query: 'P198 到期给数字', status: 'all' })
const expBlocks = expGone.text.split(/\n(?=\s*\[\d+\])/)
const expCarries = expBlocks.some((b) => /\[0mx[0-9a-z-]+\]/.test(b) && b.includes('P198 到期给数字'))
ok(!expCarries, 'P198b 形状不对时一条都没写', expGone.text.slice(0, 240))
const expStr = await call('memory_remember', { content: 'P198 到期给字符串', project: 'p198', keywords: ['到期'], importance: 2, expires_hint: '2026-12-20' })
ok(expStr.text.includes('记下到期时间'), 'P198c 字符串日期照常记（正对照）', expStr.text.slice(0, 240))

// [local-patch 2026-12-14 P189] context:true 被 Number() 成 1；as_of 给数字被当成没给。
const ctxTrue = await call('memory_search', { query: 'P149', context: true })
ok(ctxTrue.text.includes('context 要给成整数') && ctxTrue.text.includes('按 0'), 'P189a context:true 要说形状且不铺邻居', ctxTrue.text.slice(0, 240))
const asOfNum = await call('memory_search', { query: 'P149', as_of: 20260101 })
ok(!asOfNum.ok && asOfNum.text.includes('as_of 要给成'), 'P189b as_of 给数字要说形状', asOfNum.text.slice(0, 240))
const ctxZero = await call('memory_search', { query: 'P149', context: 0 })
ok(!ctxZero.text.includes('context 要给成'), 'P189c context:0 不多话（正对照）', ctxZero.text.slice(0, 160))
const asOfStr = await call('memory_search', { query: 'P149', as_of: '2026-01-01' })
ok(!asOfStr.text.includes('as_of 要给成'), 'P189d as_of 给字符串照常（正对照）', asOfStr.text.slice(0, 160))

// [local-patch 2026-12-14 P190] update 的写死字段与非字符串 goal / expires_hint 以前被静默丢掉。
const goalNum = await call('memory_update', { id, goal: 456 })
ok(goalNum.text.includes('goal 要给成') && !goalNum.text.includes('只给了 id'), 'P190a goal 给数字要说形状', goalNum.text.slice(0, 220))
const expNum = await call('memory_update', { id, expires_hint: 123 })
ok(expNum.text.includes('expires_hint 要给成') && !expNum.text.includes('只给了 id'), 'P190b expires_hint 给数字要说形状', expNum.text.slice(0, 220))
const subNum = await call('memory_update', { id, subcategory: 7 })
ok(subNum.text.includes('只在 memory_remember') && !subNum.text.includes('只给了 id'), 'P190c 写入专属字段要说「改不了」而不是「没给」', subNum.text.slice(0, 220))
const topicW = await call('memory_remember', { content: 'P190 目标句正对照', project: 'p190', keywords: ['甲'], importance: 2, level: 'topic', goal: '原目标' })
const topicId = /id=([0-9a-z-]+)/.exec(topicW.text)?.[1] ?? ''
const goalOk = await call('memory_update', { id: topicId, goal: '新目标句' })
ok(!goalOk.text.includes('goal 要给成'), 'P190d goal 给字符串照常（正对照）', goalOk.text.slice(0, 200))
// [local-patch 2026-12-14 P192] status 同值不许假装改过、顶 updated_at。
const stSame = await call('memory_update', { id, status: 'active' })
ok(stSame.text.includes('status 已经是 active') && !stSame.text.includes('✅ 已更新'), 'P192a status 同值要说没动', stSame.text.slice(0, 220))
const stReal = await call('memory_update', { id, status: 'stale' })
ok(stReal.text.includes('✅ 已更新') && stReal.text.includes('status'), 'P192b 真改 status 照常（正对照）', stReal.text.slice(0, 200))
const stStale = await call('memory_update', { id, status: 'stale' })
ok(stStale.text.includes('status 已经是 stale'), 'P192c 再给同一个值仍说没动', stStale.text.slice(0, 200))
// [local-patch 2026-12-14 P193] project 给数字以前被当成项目名「5」去查，回「project=5 共 0 条」。
const projNum = await call('memory_search', { mode: 'list', project: 5 })
ok(projNum.text.includes('project 要给成') && projNum.text.includes('number'), 'P193a project 给数字要说形状', projNum.text.slice(0, 240))
const projBool = await call('memory_search', { mode: 'list', project: true })
ok(projBool.text.includes('project 要给成') && projBool.text.includes('boolean'), 'P193b project 给布尔要说形状', projBool.text.slice(0, 240))
const projStr = await call('memory_search', { mode: 'list', project: 'p193' })
ok(!projStr.text.includes('project 要给成'), 'P193c project 给字符串照常（正对照）', projStr.text.slice(0, 200))

// [local-patch 2026-12-14 P199] memory_link 的 note 给数字、maxHops 给字符串以前被静默丢掉。
const noteNum = await call('memory_link', { action: 'link', a: id, b: topicId, note: 3 })
ok(noteNum.text.includes('note 要给成') && noteNum.text.includes('一条都没动'), 'P199a note 给数字要拒绝且不连', noteNum.text.slice(0, 240))
const noteBool = await call('memory_link', { action: 'mute', pairs: [[id, topicId]], note: true })
ok(noteBool.text.includes('note 要给成') && noteBool.text.includes('boolean'), 'P199b note 给布尔也要拒绝', noteBool.text.slice(0, 240))
const noteOk = await call('memory_link', { action: 'link', a: id, b: topicId, note: 'P199 甲与乙' })
ok(!noteOk.text.includes('note 要给成'), 'P199c note 给字符串照常（正对照）', noteOk.text.slice(0, 200))
const hopsStr = await call('memory_link', { action: 'path', a: id, b: topicId, maxHops: 'x' })
ok(hopsStr.text.includes('maxHops 给的是「x」') && hopsStr.text.includes('默认 6 跳'), 'P199d maxHops 给字符串要说清按默认算', hopsStr.text.slice(-200))
const hopsNum = await call('memory_link', { action: 'path', a: id, b: topicId, maxHops: 3 })
ok(!hopsNum.text.includes('maxHops 给的是'), 'P199e maxHops 给数字不多话（正对照）', hopsNum.text.slice(0, 200))

// [local-patch 2026-12-15 P253] maxHops 的对象 / 数组 / 布尔经 String() 印成 [object Object]、「3」、true。
const hopsObj = await call('memory_link', { action: 'path', a: id, b: topicId, maxHops: { x: 1 } })
ok(hopsObj.text.includes('maxHops 给的是 object') && hopsObj.text.includes('默认 6 跳') && !hopsObj.text.includes('[object Object]'), 'P253a maxHops 给对象说形状，不印 [object Object]', hopsObj.text.slice(-240))
const hopsArr = await call('memory_link', { action: 'path', a: id, b: topicId, maxHops: ['3'] })
ok(hopsArr.text.includes('maxHops 给的是 数组（"3"）') && hopsArr.text.includes('默认 6 跳') && !hopsArr.text.includes('给的是「3」'), 'P253b maxHops 给数组说数组，不假装是字符串 3', hopsArr.text.slice(-240))
const hopsBool = await call('memory_link', { action: 'path', a: id, b: topicId, maxHops: true })
ok(hopsBool.text.includes('maxHops 给的是 boolean') && hopsBool.text.includes('默认 6 跳'), 'P253c maxHops 给布尔说 boolean', hopsBool.text.slice(-240))
const hopsEmpty = await call('memory_link', { action: 'path', a: id, b: topicId, maxHops: [] })
ok(hopsEmpty.text.includes('maxHops 给的是 数组（）') && hopsEmpty.text.includes('默认 6 跳'), 'P253d maxHops 给空数组说空数组', hopsEmpty.text.slice(-240))

// [local-patch 2026-12-15 P254] fixDebt 早退绕过 linkNotes：多余参数全被静默吞掉，note 形状也没提示。
const fixDebtExtra = await call('memory_link', { action: 'fixDebt', a: id, b: topicId, pairs: [[id, topicId]], note: '理由', maxHops: 4 })
ok(
  (fixDebtExtra.text.includes('待补连线：0 条') || fixDebtExtra.text.includes('死链二次 pass')) &&
    fixDebtExtra.text.includes('fixDebt 不用 a / b') &&
    fixDebtExtra.text.includes('maxHops 只在 path 这个动作生效（这次是 fixDebt）') &&
    fixDebtExtra.text.includes('note 只有 link / mute 会存下来（这次是 fixDebt）') &&
    fixDebtExtra.text.includes('pairs 只在 mute 生效（这次是 fixDebt）'),
  'P254a fixDebt 的多余参数逐项说明没用上',
  fixDebtExtra.text.slice(-420),
)
const fixDebtNoteShape = await call('memory_link', { action: 'fixDebt', note: true })
ok(fixDebtNoteShape.text.includes('note 只有 link / mute 会存下来（这次是 fixDebt）'), 'P254b fixDebt 给非字符串 note 也要提醒不存', fixDebtNoteShape.text.slice(-220))
const fixDebtPlain = await call('memory_link', { action: 'fixDebt' })
ok(
  (fixDebtPlain.text.includes('待补连线：0 条') || fixDebtPlain.text.includes('死链二次 pass')) &&
    !fixDebtPlain.text.includes('没用上') &&
    !fixDebtPlain.text.includes('只有 link / mute'),
  'P254c 干净 fixDebt 不多话（正对照）',
  fixDebtPlain.text.slice(-200),
)
const unlinkBadNote = await call('memory_link', { action: 'unlink', a: id, b: topicId, note: true })
ok(unlinkBadNote.text.includes('note 只有 link / mute 会存下来（这次是 unlink）'), 'P254d unlink 给非字符串 note 也要提醒不存', unlinkBadNote.text.slice(-220))

// [local-patch 2026-12-14 P201] scope 拼错一个字母，以前静默退回 workspace 照写，回执不提。
const scopeTypo = await call('memory_remember', { content: 'P201 拼错 scope 的一条', project: 'p201', keywords: ['甲'], importance: 2, scope: 'privet' })
ok(scopeTypo.text.includes('scope 只认 private') && scopeTypo.text.includes('这次没写'), 'P201a scope 拼错要拒绝且说清没写', scopeTypo.text.slice(0, 260))
const scopeAfter = await call('memory_search', { query: 'P201 拼错 scope 的一条' })
ok(!scopeAfter.text.includes('P201 拼错 scope 的一条'), 'P201b 被拒绝的那条真的没落库', scopeAfter.text.slice(0, 200))
const scopeNum = await call('memory_remember', { content: 'P201 scope 给数字', project: 'p201', keywords: ['甲'], importance: 2, scope: 3 })
ok(scopeNum.text.includes('scope 要给成字符串') && scopeNum.text.includes('number'), 'P201c scope 给数字要说形状', scopeNum.text.slice(0, 240))
const scopeOk = await call('memory_remember', { content: 'P201 合法的 private 一条', project: 'p201', keywords: ['乙'], importance: 2, scope: 'private' })
ok(scopeOk.text.includes('记忆已写入') && !scopeOk.text.includes('scope 只认'), 'P201d 合法 scope 照常写（正对照）', scopeOk.text.slice(0, 200))

// [local-patch 2026-12-14 P202] docId/docTitle/corrected/overwrite 给错形状以前一声不吭。
const docIdNum = await call('memory_remember', { content: 'P202 docId 给数字', project: 'p202', keywords: ['甲'], importance: 2, docId: 5 })
ok(docIdNum.text.includes('docId 要给成字符串') && docIdNum.text.includes('一条都没写'), 'P202a docId 给数字要拒绝', docIdNum.text.slice(0, 240))
const docTitleNum = await call('memory_remember', { content: 'P202 docTitle 给数字', project: 'p202', keywords: ['甲'], importance: 2, docTitle: 7 })
ok(docTitleNum.text.includes('docTitle 要给成字符串'), 'P202b docTitle 给数字要拒绝', docTitleNum.text.slice(0, 240))
const owStr = await call('memory_remember', { content: 'P202 overwrite 给字符串', project: 'p202', keywords: ['甲'], importance: 2, overwrite: 'yes' })
ok(owStr.text.includes('overwrite 要给成') && owStr.text.includes('boolean'), 'P202c overwrite 给字符串要拒绝', owStr.text.slice(0, 240))
const corrStr = await call('memory_remember', { content: 'P202 corrected 给字符串', project: 'p202', keywords: ['甲'], importance: 2, corrected: 'yes' })
ok(corrStr.text.includes('corrected 要给成') && corrStr.text.includes('boolean'), 'P202d corrected 给字符串要拒绝', corrStr.text.slice(0, 240))
const docOk = await call('memory_remember', { content: 'P202 docId 给字符串', project: 'p202', keywords: ['乙'], importance: 2, docId: 'doc-202' })
ok(docOk.text.includes('记忆已写入') && !docOk.text.includes('要给成'), 'P202e docId 给字符串照常（正对照）', docOk.text.slice(0, 200))

// [local-patch 2026-12-14 P203] 整段换正文以前绕过 shrinkGuard；allowShrink 的字符串按真值算。
const p203 = await call('memory_remember', { content: 'P203 长正文 '.repeat(60), project: 'p203', keywords: ['长'], importance: 2 })
const p203id = /id=([0-9a-z-]+)/.exec(p203.text)?.[1] ?? ''
const shrinkStr = await call('memory_update', { id: p203id, content: '短', allowShrink: 'no' })
ok(!shrinkStr.text.includes('已更新') && shrinkStr.text.includes('不像改一句'), 'P203a allowShrink:"no" 不再被当真，整段缩短要拦下', shrinkStr.text.slice(0, 260))
const after = await call('memory_read', { id: p203id })
ok(after.text.includes('P203 长正文'), 'P203b 被拦下的那次真的没缩短正文', after.text.slice(0, 160))
const shrinkJunk = await call('memory_update', { id: p203id, content: '短', allowShrink: 'maybe' })
ok(shrinkJunk.text.includes('allowShrink 要给成布尔值') && shrinkJunk.text.includes('这次没照它做'), 'P203c allowShrink 给认不出的字符串要拒绝', shrinkJunk.text.slice(0, 240))
const shrinkOk = await call('memory_update', { id: p203id, content: 'P203 短版', allowShrink: true })
ok(shrinkOk.text.includes('已更新') && !shrinkOk.text.includes('要给成'), 'P203d allowShrink:true 照常放行（正对照）', shrinkOk.text.slice(0, 200))

const srcNo = await call('memory_admin', { action: 'sources', verbose: 'no' })
ok(srcNo.text.includes('verbose 给的是「no」') && srcNo.text.includes('按 false 处理了'), 'P205a verbose:"no" 要折成 false 并说出来', srcNo.text.slice(0, 260))
const srcYes = await call('memory_admin', { action: 'sources', verbose: 'YES' })
ok(srcYes.text.includes('按 true 处理了'), 'P205b verbose:"YES" 大小写不敏感', srcYes.text.slice(0, 200))
const srcNum = await call('memory_admin', { action: 'sources', verbose: 0 })
ok(srcNum.text.includes('verbose 要给成布尔值') && srcNum.text.includes('number'), 'P205c verbose:0 要说形状，不许当成没给', srcNum.text.slice(0, 240))
const srcBool = await call('memory_admin', { action: 'sources', verbose: true })
ok(!srcBool.text.includes('处理了'), 'P205d verbose:true 不额外交代（正对照）', srcBool.text.slice(0, 160))

const ingNum = await call('memory_admin', { action: 'ingest', provider: 123, items: [{ content: '甲', level: 'fact' }] })
ok(ingNum.text.includes('provider 要给成字符串') && !ingNum.text.includes('需要 provider'), 'P206a provider:123 要说形状，不许说成没给', ingNum.text.slice(0, 260))
const ingItems = await call('memory_admin', { action: 'ingest', provider: 'p', items: 'not-array' })
ok(ingItems.text.includes('items 要给成数组') && !ingItems.text.includes('需要 items'), 'P206b items 给字符串要说形状', ingItems.text.slice(0, 260))
const ingEmpty = await call('memory_admin', { action: 'ingest', provider: 'p', items: [] })
ok(ingEmpty.text.includes('空数组') && !ingEmpty.text.includes('需要 items'), 'P206c items 空数组不许说成没给', ingEmpty.text.slice(0, 240))
const ingMix = await call('memory_admin', { action: 'ingest', provider: 'p', items: [{ content: '甲' }, 5] })
ok(ingMix.text.includes('第 2 项') && ingMix.text.includes('number'), 'P206d items 混进非对象要点名第几项', ingMix.text.slice(0, 260))
const homeNum = await call('memory_admin', { action: 'home', target: 123 })
ok(homeNum.text.includes('target 要给成字符串') && !homeNum.text.includes('当前全局数据目录'), 'P206e home target:123 不许悄悄当成没给', homeNum.text.slice(0, 260))

const sortArr = await call('memory_search', { mode: 'list', sort: ['recent'] })
ok(sortArr.text.includes('sort 要给成字符串') && sortArr.text.includes('数组') && !sortArr.text.includes('记忆列表'), 'P208a sort:["recent"] 要说形状，不许静默按 recent 列', sortArr.text.slice(0, 240))
const sortNum = await call('memory_search', { mode: 'list', sort: 1 })
ok(sortNum.text.includes('sort 要给成字符串') && sortNum.text.includes('number') && !sortNum.text.includes('记忆列表'), 'P208b sort:1 同样挡', sortNum.text.slice(0, 240))
const sortOk = await call('memory_search', { mode: 'list', sort: 'created' })
ok(sortOk.text.includes('记忆列表') && sortOk.text.includes('sort=created'), 'P208c 正对照：sort 串照常列', sortOk.text.slice(0, 160))

const listDaysBool = await call('memory_search', { mode: 'list', days: true })
ok(listDaysBool.text.includes('days 要给成数字') && listDaysBool.text.includes('boolean') && !listDaysBool.text.includes('记忆列表'), 'P213a list 的 days:true 不许被当成 1 天', listDaysBool.text.slice(0, 240))
const listKBool = await call('memory_search', { mode: 'list', k: ['2'] })
ok(listKBool.text.includes('k 要给成数字') && listKBool.text.includes('数组') && !listKBool.text.includes('记忆列表'), 'P213b list 的 k:["2"] 要说形状', listKBool.text.slice(0, 240))
const listOffsetBool = await call('memory_search', { mode: 'list', offset: true })
ok(listOffsetBool.text.includes('offset 要给成数字') && listOffsetBool.text.includes('boolean'), 'P213c list 的 offset:true 不许悄悄跳过第一条', listOffsetBool.text.slice(0, 240))
const listCmNum = await call('memory_search', { mode: 'list', content_max: true })
ok(listCmNum.text.includes('content_max 要给成数字') && listCmNum.text.includes('boolean'), 'P213d list 的 content_max:true 不许按 1 字预览', listCmNum.text.slice(0, 240))
const listStrOk = await call('memory_search', { mode: 'list', days: '3', k: '5' })
ok(listStrOk.text.includes('记忆列表') && !listStrOk.text.includes('要给成数字'), 'P213e 正对照：数字字符串照常列', listStrOk.text.slice(0, 160))

// [local-patch 2026-12-14 P214] 本地检索的数值参数：形状不对要说形状，且融合层的 days 过滤要跟 meow 同口径。
const localDaysBool = await call('memory_search', { query: 'P149 甲', days: true, expand: false })
ok(
  localDaysBool.text.includes('days 给的是 boolean') && localDaysBool.text.includes('不是数字') &&
    !localDaysBool.text.includes('days=1') && !localDaysBool.text.includes('已在本地结果上生效'),
  'P214a days:true 说形状，且不再出现「days=1 已生效」的自相矛盾',
  localDaysBool.text.slice(0, 260),
)
const localDaysArr = await call('memory_search', { query: 'P149 甲', days: ['3'], expand: false })
ok(
  localDaysArr.text.includes('days 给的是 array(1)') && !localDaysArr.text.includes('days=3'),
  'P214b days:["3"] 说数组形状，不覆盖成 3 天',
  localDaysArr.text.slice(0, 260),
)
const localKBool = await call('memory_search', { query: 'P149 甲', k: true, expand: false })
ok(
  localKBool.text.includes('k 给的是 boolean') && localKBool.text.includes('按默认的 10 条'),
  'P214c k:true 说形状并按默认条数',
  localKBool.text.slice(0, 260),
)
const localCmArr = await call('memory_search', { query: 'P149 甲', content_max: ['20'], expand: false })
ok(
  localCmArr.text.includes('content_max 给的是 array(1)') && localCmArr.text.includes('按默认的 300'),
  'P214d content_max:["20"] 说形状并按默认字数',
  localCmArr.text.slice(0, 260),
)
const localRelBool = await call('memory_search', { query: 'P149 甲', min_rel: true, expand: false })
ok(
  localRelBool.text.includes('min_rel 给的是 boolean') && localRelBool.text.includes('默认的 0.3'),
  'P214e min_rel:true 说形状并按默认相关度',
  localRelBool.text.slice(0, 260),
)
const localDaysEmpty = await call('memory_search', { query: 'P149 甲', days: [], expand: false })
ok(
  localDaysEmpty.text.includes('days 给的是 array(0)') && localDaysEmpty.text.includes('不是数字'),
  'P214f days:[] 不再被当「没给」静默忽略',
  localDaysEmpty.text.slice(0, 260),
)
const localDaysOk = await call('memory_search', { query: 'P149 甲', days: '3', expand: false })
ok(localDaysOk.text.includes('P149') && !localDaysOk.text.includes('不是数字'), 'P214g 正对照：days:"3" 照常', localDaysOk.text.slice(0, 160))
const { graphFiltersOf } = await import(pathToFileURL(at('lib', 'macro', 'graphfilter.js')).href)
const gfBool = graphFiltersOf({ days: true })
const gfArr = graphFiltersOf({ days: ['3'] })
const gfStr = graphFiltersOf({ days: '3' })
ok(
  gfBool.active === false && gfBool.days === 0 && gfArr.active === false && gfArr.days === 0 && gfStr.active === true && gfStr.label === 'days=3',
  'P214h graphFiltersOf 的 days 只认数字和数字字符串',
  JSON.stringify({ gfBool, gfArr, gfStr }),
)

// [local-patch 2026-12-14 P215] memory_audit 的 limit 不再把布尔/数组 Number() 成 1/5；memory_read 的 as_of 非字符串要拒绝。
const auditBool = await call('memory_audit', { scope: 'budget', limit: true })
ok(
  auditBool.text.includes('limit 要给成数字') && auditBool.text.includes('boolean') && auditBool.text.includes('按默认 12 项'),
  'P215a memory_audit limit:true 要说形状并按默认 12 项，不许实际按 1 条却写 12',
  auditBool.text.slice(-220),
)
const auditArr = await call('memory_audit', { scope: 'budget', limit: ['5'] })
ok(
  auditArr.text.includes('limit 要给成数字') && auditArr.text.includes('数组') && auditArr.text.includes('按默认 12 项'),
  'P215b memory_audit limit:["5"] 说数组形状，不许按 5 条跑',
  auditArr.text.slice(-220),
)
const auditNeg = await call('memory_audit', { scope: 'budget', limit: '-3' })
ok(auditNeg.text.includes('limit 至少 1 项') && !auditNeg.text.includes('不是数字'), 'P215c memory_audit limit:"-3" 按夹值说明，不再谎称按默认 12 项', auditNeg.text.slice(-200))
const auditOkStr = await call('memory_audit', { scope: 'budget', limit: '5' })
ok(auditOkStr.text.includes('宏记忆｜审计') && !auditOkStr.text.includes('limit 给的是') && !auditOkStr.text.includes('默认 12'), 'P215d memory_audit limit:"5" 正对照：数字字符串照常生效', auditOkStr.text.slice(-160))
const readAsNum = await call('memory_read', { id, as_of: 20260101 })
ok(
  !readAsNum.ok && readAsNum.text.includes('as_of 要给成字符串') && readAsNum.text.includes('number') && readAsNum.text.includes('一条都没读'),
  'P215e memory_read as_of:20260101 要拒绝并说形状，不许静默读当前版',
  readAsNum.text.slice(0, 220),
)
const readAsArr = await call('memory_read', { id, as_of: ['2026-12-31'] })
ok(!readAsArr.ok && readAsArr.text.includes('as_of 要给成字符串') && readAsArr.text.includes('数组'), 'P215f memory_read as_of 数组同样拒绝', readAsArr.text.slice(0, 220))
const readAsOk = await call('memory_read', { id, as_of: '2026-12-31' })
ok(readAsOk.ok && readAsOk.text.includes('那一刻') && !readAsOk.text.includes('要给成'), 'P215g memory_read as_of 字符串正对照照常读', readAsOk.text.slice(0, 160))

// [local-patch 2026-12-14 P216] restore 的布尔/数组不再被 Number() 成第 1 版，要按形状拒绝且不动正文。
const p216 = await call('memory_remember', { content: 'P216 第一版正文', project: 'p216', keywords: ['p216'], importance: 2 })
const p216id = /id=([0-9a-z-]+)/.exec(p216.text)?.[1] ?? ''
await call('memory_update', { id: p216id, content: 'P216 第二版正文', allowShrink: true })
const restoreBool = await call('memory_update', { id: p216id, restore: true })
ok(
  restoreBool.text.includes('restore 要给成 1–') && restoreBool.text.includes('boolean') && !restoreBool.text.includes('已更新'),
  'P216a restore:true 要说形状，不许退第 1 版',
  restoreBool.text.slice(0, 220),
)
const restoreAfter = await call('memory_read', { id: p216id })
ok(restoreAfter.text.includes('P216 第二版正文') && !restoreAfter.text.includes('P216 第一版正文'), 'P216b 被拒的 restore:true 没动正文', restoreAfter.text.slice(0, 160))
const restoreArr = await call('memory_update', { id: p216id, restore: ['1'] })
ok(restoreArr.text.includes('restore 要给成 1–') && restoreArr.text.includes('数组'), 'P216c restore:["1"] 说数组形状', restoreArr.text.slice(0, 220))
const restoreOk = await call('memory_update', { id: p216id, restore: '1' })
const restoreBack = await call('memory_read', { id: p216id })
ok(restoreOk.text.includes('已更新') && restoreBack.text.includes('P216 第一版正文'), 'P216d restore:"1" 正对照照常退回第 1 版', restoreOk.text.slice(0, 160))

// [local-patch 2026-12-14 P217] dream 面板的 page / id 收到布尔与数组时按形状拒绝，不再被 Number()/String() 当成合法页码或编号。
const dreamPageBool = await call('memory_admin', { action: 'dream', page: true })
ok(
  !dreamPageBool.ok && dreamPageBool.text.includes('page 要给成数字') && dreamPageBool.text.includes('boolean'),
  'P217a dream page:true 要说形状，不许被当成第 1 页',
  dreamPageBool.text.slice(0, 240),
)
const dreamPageArr = await call('memory_admin', { action: 'dream', page: ['2'] })
ok(!dreamPageArr.ok && dreamPageArr.text.includes('page 要给成数字') && dreamPageArr.text.includes('数组'), 'P217b dream page:["2"] 说数组形状', dreamPageArr.text.slice(0, 240))
const dreamIdBool = await call('memory_admin', { action: 'dream', id: true })
ok(!dreamIdBool.ok && dreamIdBool.text.includes('id 要给成') && dreamIdBool.text.includes('boolean'), 'P217c dream id:true 要说形状，不许当成编号', dreamIdBool.text.slice(0, 240))
const dreamIdArr = await call('memory_admin', { action: 'dream', id: ['r1'] })
ok(!dreamIdArr.ok && dreamIdArr.text.includes('id 要给成') && dreamIdArr.text.includes('数组'), 'P217d dream id:["r1"] 说数组形状', dreamIdArr.text.slice(0, 240))
const dreamPageOk = await call('memory_admin', { action: 'dream', page: '2' })
ok(!dreamPageOk.text.includes('要给成数字'), 'P217e page:"2" 正对照：数字字符串照常', dreamPageOk.text.slice(0, 160))

// [local-patch 2026-12-15 P263] page / id 给小数或超过上限时以前直接截断/夹值，回执还按被改过的数念。
const dreamPageFraction = await call('memory_admin', { action: 'dream', page: 1.9 })
ok(
  !dreamPageFraction.ok && dreamPageFraction.text.includes('整数') && dreamPageFraction.text.includes('小数') && dreamPageFraction.text.includes('1.9'),
  'P263a page:1.9 要打回，不许悄悄截成第 1 页',
  dreamPageFraction.text.slice(0, 240),
)
const dreamPageHuge = await call('memory_admin', { action: 'dream', page: '1000000' })
ok(
  !dreamPageHuge.ok && dreamPageHuge.text.includes('最多 100000') && dreamPageHuge.text.includes('1000000'),
  'P263b page 超过上限要打回，不许悄悄夹成第 100000 页',
  dreamPageHuge.text.slice(0, 240),
)
const dreamIdFraction = await call('memory_admin', { action: 'dream', id: 2.9 })
ok(
  !dreamIdFraction.ok && dreamIdFraction.text.includes('整数') && dreamIdFraction.text.includes('小数') && dreamIdFraction.text.includes('2.9'),
  'P263c id:2.9 要打回，不许悄悄截成第 2 条',
  dreamIdFraction.text.slice(0, 240),
)
const dreamIdHashFraction = await call('memory_admin', { action: 'dream', id: '#2.9' })
ok(
  !dreamIdHashFraction.ok && dreamIdHashFraction.text.includes('整数') && dreamIdHashFraction.text.includes('2.9'),
  'P263d id:"#2.9" 也要打回',
  dreamIdHashFraction.text.slice(0, 240),
)
const dreamIdHuge = await call('memory_admin', { action: 'dream', id: 100000000 })
ok(
  !dreamIdHuge.ok && dreamIdHuge.text.includes('最多 1000000') && dreamIdHuge.text.includes('100000000'),
  'P263e id 超过上限要打回，不许悄悄夹成第 1000000 条',
  dreamIdHuge.text.slice(0, 240),
)
const dreamIntOk = await call('memory_admin', { action: 'dream', page: 2, id: 2 })
ok(dreamIntOk.ok && !dreamIntOk.text.includes('只认整数'), 'P263f 整数 page/id 正对照照常', dreamIntOk.text.slice(0, 160))

// [local-patch 2026-12-14 P218] 注入预算的段值收到布尔/数组时以前被 Number() 当数值，
// reason 非字符串被折成空串，reset:"yes" 被当没给；现在都按形状说明。
const ibBool = await call('memory_admin', { action: 'inject_budget', inject: { initial: true } })
ok(
  ibBool.text.includes('initial 给的是 布尔值（true），不是数字') && !ibBool.text.includes('从 1 夹到'),
  'P218a initial:true 说形状，不许说成「从 1 夹到」',
  ibBool.text.slice(-260),
)
const ibArr = await call('memory_admin', { action: 'inject_budget', inject: { initial: ['3000'] } })
ok(
  ibArr.text.includes('initial 给的是 数组（1 项），不是数字') && !ibArr.text.includes('3000 字（继承）'),
  'P218b initial:["3000"] 说数组形状，不许静默按 3000 写入',
  ibArr.text.slice(-260),
)
const ibReason = await call('memory_admin', { action: 'inject_budget', inject: { initial: 3000, reason: 5 } })
ok(
  !ibReason.ok && ibReason.text.includes('inject.reason 要给成字符串') && ibReason.text.includes('number') && ibReason.text.includes('一个字段都没改'),
  'P218c reason:5 按形状拒绝且不写入',
  ibReason.text.slice(0, 240),
)
const ibReset = await call('memory_admin', { action: 'inject_budget', inject: { reset: 'maybe' } })
ok(
  !ibReset.ok && ibReset.text.includes('inject.reset 要给成布尔值') && ibReset.text.includes('string'),
  'P218d reset:"maybe" 说布尔形状',
  ibReset.text.slice(0, 240),
)
const ibResetOk = await call('memory_admin', { action: 'inject_budget', inject: { reset: 'yes' } })
ok(ibResetOk.ok && ibResetOk.text.includes('已删除这个工作区的运行时覆盖文件'), 'P218e reset:"yes" 正对照按 true 删掉覆盖', ibResetOk.text.slice(0, 200))

// [local-patch 2026-12-14 P219] memory_update 的 content / append / patch 字段 / links 收到
// 错形状时以前说成「没给」「空串」「漏写 replace」；现在按形状拒绝，正文一条不动。
const p219 = await call('memory_remember', { content: 'P219 原始正文：这段谁都不许被坏形状的更新改掉。', project: 'p219', keywords: ['p219'], importance: 2 })
const p219id = /id=([0-9a-z-]+)/.exec(p219.text)?.[1] ?? ''
const updContentNum = await call('memory_update', { id: p219id, content: 5 })
ok(
  updContentNum.text.includes('content 要给成字符串') && updContentNum.text.includes('number') && !updContentNum.text.includes('只给了 id'),
  'P219a content:5 说形状，不许说成只给了 id',
  updContentNum.text.slice(0, 240),
)
const updContentArr = await call('memory_update', { id: p219id, content: ['新正文'] })
ok(updContentArr.text.includes('content 要给成字符串') && updContentArr.text.includes('数组'), 'P219b content 数组说形状', updContentArr.text.slice(0, 220))
const updAppendNum = await call('memory_update', { id: p219id, append: 5 })
ok(updAppendNum.text.includes('append 要给成字符串') && updAppendNum.text.includes('number'), 'P219c append:5 说形状', updAppendNum.text.slice(0, 240))
const updFindNum = await call('memory_update', { id: p219id, patch: [{ find: 5, replace: 'x' }] })
ok(
  updFindNum.text.includes('第 1 条 patch 的 find 要给成字符串') && updFindNum.text.includes('number') && !updFindNum.text.includes('空串'),
  'P219d patch find:5 说形状，不许说成空串',
  updFindNum.text.slice(0, 240),
)
const updReplaceNum = await call('memory_update', { id: p219id, patch: [{ find: '原始正文', replace: 5 }] })
ok(
  updReplaceNum.text.includes('第 1 条 patch 的 replace 要给成字符串') && updReplaceNum.text.includes('number') && !updReplaceNum.text.includes('只给了 find、没写 replace'),
  'P219e patch replace:5 说形状，不许说成没写 replace',
  updReplaceNum.text.slice(0, 240),
)
const updLinksStr = await call('memory_update', { id: p219id, links: 'bad' })
ok(
  updLinksStr.text.includes('links 要给成数组') && updLinksStr.text.includes('string') && updLinksStr.text.includes('一条都没连') && !updLinksStr.text.includes('只给了 id'),
  'P219f links:"bad" 说形状且不先跑一遍空白更新',
  updLinksStr.text.slice(0, 240),
)
const p219after = await call('memory_read', { id: p219id })
ok(p219after.text.includes('P219 原始正文'), 'P219g 被拒的形状一个都没动正文', p219after.text.slice(0, 180))
const updPatchOk = await call('memory_update', { id: p219id, patch: [{ find: '原始正文', replace: '改过的正文' }] })
const p219after2 = await call('memory_read', { id: p219id })
ok(updPatchOk.text.includes('已更新') && p219after2.text.includes('P219 改过的正文'), 'P219h 字符串 patch 正对照照常改', updPatchOk.text.slice(0, 200))

// [local-patch 2026-12-14 P220] memory_admin dream 的 project 收到数字/数组时以前被
// String() 成「5」/「甲,乙」再去筛账，回执像「这个项目没有账」。
const dreamProjectNum = await call('memory_admin', { action: 'dream', project: 5 })
ok(
  !dreamProjectNum.ok && dreamProjectNum.text.includes('project 要给成字符串') && dreamProjectNum.text.includes('number') && dreamProjectNum.text.includes('这次没有筛任何账'),
  'P220a dream project:5 说形状且说明没有筛账',
  dreamProjectNum.text.slice(0, 240),
)
const dreamProjectArr = await call('memory_admin', { action: 'dream', project: ['甲'] })
ok(
  !dreamProjectArr.ok && dreamProjectArr.text.includes('project 要给成字符串') && dreamProjectArr.text.includes('数组'),
  'P220b dream project:["甲"] 说数组形状',
  dreamProjectArr.text.slice(0, 240),
)
const dreamProjectOk = await call('memory_admin', { action: 'dream', project: 'p220' })
ok(dreamProjectOk.ok && !dreamProjectOk.text.includes('要给成字符串'), 'P220c dream project:"p220" 正对照照常按项目筛', dreamProjectOk.text.slice(0, 160))

// [local-patch 2026-12-14 P221] memory_remember 的 links 非数组时以前先写库再报「链接没生效」；
// 与 update 的 P219 入口守卫统一：坏形状一条都不写。
const recLinksStr = await call('memory_remember', { content: 'P221 不该被写进去的正文：形状标记甲', project: 'p221', keywords: ['p221'], importance: 2, links: 'bad' })
ok(
  recLinksStr.ok && recLinksStr.text.includes('links 要给成数组') && recLinksStr.text.includes('string') && recLinksStr.text.includes('不是数组') && recLinksStr.text.includes('没法用') && recLinksStr.text.includes('一条都没写'),
  'P221a remember links:"bad" 按形状拒绝且一条都没写',
  recLinksStr.text.slice(0, 240),
)
const recLinksNum = await call('memory_remember', { content: 'P221 不该被写进去的正文：形状标记乙', project: 'p221', keywords: ['p221'], importance: 2, links: 5 })
ok(
  recLinksNum.ok && recLinksNum.text.includes('links 要给成数组') && recLinksNum.text.includes('number') && recLinksNum.text.includes('不是数组'),
  'P221b remember links:5 说数字形状',
  recLinksNum.text.slice(0, 240),
)
const recLinksAfter = await call('memory_search', { query: 'P221 不该被写进去的正文：形状标记', k: 3 })
ok(!recLinksAfter.text.includes('不该被写进去的正文'), 'P221c 被拒的两次都没有落库', recLinksAfter.text.slice(0, 240))
const recLinksArr = await call('memory_remember', { content: 'P221 数组空链接正对照：这段要照常写入', project: 'p221', keywords: ['p221'], importance: 2, links: [] })
const recLinksOk = await call('memory_search', { query: 'P221 数组空链接正对照', k: 1 })
ok(recLinksArr.ok && recLinksOk.text.includes('P221 数组空链接正对照'), 'P221d links:[] 数组正对照照常写入', recLinksArr.text.slice(0, 200))

// [local-patch 2026-12-14 P222] memory_search 的 similar 模式收到数字/数组 id 时说成「需要 id」；
// 与 P167 同口径：给了但形状不对按形状说，不冒充没给。
const simNum = await call('memory_search', { mode: 'similar', id: 5 })
ok(
  !simNum.ok && simNum.text.includes('id 要给成字符串') && simNum.text.includes('number') && !simNum.text.includes('需要 id'),
  'P222a similar id:5 说形状，不许说成「需要 id」',
  simNum.text.slice(0, 220),
)
const simArr = await call('memory_search', { mode: 'similar', id: [p219id] })
ok(
  !simArr.ok && simArr.text.includes('id 要给成字符串') && simArr.text.includes('数组') && !simArr.text.includes('需要 id'),
  'P222b similar id 数组说形状',
  simArr.text.slice(0, 220),
)
const simMissing = await call('memory_search', { mode: 'similar' })
ok(simMissing.text.includes('需要 id'), 'P222c 真没给 id 仍说需要 id（正对照）', simMissing.text.slice(0, 160))
const simOk = await call('memory_search', { mode: 'similar', id: p219id, k: 2 })
ok(simOk.ok && !simOk.text.includes('要给成字符串') && !simOk.text.includes('需要 id'), 'P222d 字符串 id 正对照照常进相似检索', simOk.text.slice(0, 180))

// [local-patch 2026-12-14 P223] memory_ids 以前非数组被当空数组、数组里的非字符串被静默筛掉，
// 回执说成「需要 query 或 memory_ids 至少一个」。入口按形状拒绝，不查也不写。
const midsNum = await call('memory_search', { mode: 'graph', memory_ids: 5 })
ok(
  !midsNum.ok && midsNum.text.includes('memory_ids 要给成数组') && midsNum.text.includes('number') && !midsNum.text.includes('需要 query'),
  'P223a graph memory_ids:5 说形状，不说成没给',
  midsNum.text.slice(0, 240),
)
const midsStr = await call('memory_search', { mode: 'graph', memory_ids: p219id })
ok(
  !midsStr.ok && midsStr.text.includes('memory_ids 要给成数组') && midsStr.text.includes('string'),
  'P223b 单个字符串 id 也要写成数组',
  midsStr.text.slice(0, 240),
)
const midsMixed = await call('memory_search', { mode: 'graph', query: '鲸', memory_ids: [p219id, 5] })
ok(
  !midsMixed.ok && midsMixed.text.includes('第 2 项') && midsMixed.text.includes('number'),
  'P223c 数组里的非字符串项要点名第几项',
  midsMixed.text.slice(0, 240),
)
const midsOk = await call('memory_search', { query: '鲸', memory_ids: [p219id], k: 1 })
ok(
  midsOk.ok && !midsOk.text.includes('memory_ids 要给成数组') && !midsOk.text.includes('第'),
  'P223d 字符串数组正对照照常检索',
  midsOk.text.slice(0, 180),
)

// [local-patch 2026-12-14 P224] maxHops 的回执与 payload 必须同一口径：布尔/数组原来说「按默认 6 跳」，
// 星图却收到 1 / 3；空串更悄悄传了 0。
const linkflow = await import(pathToFileURL(at('lib', 'macro', 'linkflow.js')).href)
const { createLink } = await import(pathToFileURL(at('lib', 'macro', 'defs', 'link.js')).href)
const hopsSeen = []
const hopsFlow = linkflow.createLinkFlow({
  bridge: {
    async call(name, args) {
      hopsSeen.push({ name, args })
      return { entry: { name }, text: name === 'nebula_path' ? 'a → b（1 跳）\n每一步都来自建图时算出的边' : 'ok' }
    },
    async tryCall(name, args) { return this.call(name, args) },
  },
  config: { linkWaitMs: 100, linkCallMs: 2000, flushThrottleMs: 0 },
})
const hopsTool = createLink({ flow: hopsFlow })
const FULL = (x) => String(x).padEnd(36, '0')
const runHops = async (maxHops) => {
  hopsSeen.length = 0
  const out = String(await hopsTool.execute({ action: 'path', a: FULL('a'), b: FULL('b'), maxHops }, {}))
  return { out, hops: hopsSeen.find((x) => x.name === 'nebula_path')?.args?.maxHops }
}
for (const [label, raw] of [['a', true], ['b', ['3']], ['c', '']]) {
  const r = await runHops(raw)
  ok(r.hops === undefined && r.out.includes('按默认 6 跳'), `P224${label} maxHops=${JSON.stringify(raw)} 说按默认就真按默认`, `hops=${JSON.stringify(r.hops)} ${r.out.slice(-100)}`)
}
const hopsStr3 = await runHops('3')
ok(hopsStr3.hops === 3 && !hopsStr3.out.includes('按默认 6 跳'), 'P224d 数字字符串 maxHops:"3" 照常传 3（正对照）', `hops=${JSON.stringify(hopsStr3.hops)}`)
const hopsNum3 = await runHops(3)
ok(hopsNum3.hops === 3 && !hopsNum3.out.includes('按默认 6 跳'), 'P224e 数字 maxHops:3 照常传 3（正对照）', `hops=${JSON.stringify(hopsNum3.hops)}`)

// [local-patch 2026-12-14 P225] update 的 keywords 给标量时被说成「归一后是空列表 / 空数组」，其实形状不对
const kwNum = await call('memory_update', { id, keywords: 5 })
ok(kwNum.text.includes('keywords（给的是 number') && kwNum.text.includes('不是数组或字符串') && !kwNum.text.includes('归一后是空列表'), 'P225a keywords:5 说形状不许说成空列表', kwNum.text.slice(0, 260))
const kwBool = await call('memory_update', { id, keywords: true })
ok(kwBool.text.includes('keywords（给的是 boolean') && !kwBool.text.includes('归一后是空列表'), 'P225b keywords:true 说形状', kwBool.text.slice(0, 260))
const kwStr = await call('memory_update', { id, keywords: 'p225甲,p225乙' })
ok(!kwStr.text.includes('keywords（给的是') && !kwStr.text.includes('归一后是空列表'), 'P225c 逗号分隔的 keywords 照常更新（正对照）', kwStr.text.slice(0, 260))
const kwEmpty = await call('memory_update', { id, keywords: [] })
ok(kwEmpty.text.includes('归一后是空列表'), 'P225d 空数组仍走旧口径（正对照）', kwEmpty.text.slice(0, 260))

// [local-patch 2026-12-14 P226] links 条目里 note 给数字 / 布尔：以前被当成「没写」换成默认理由，一声不吭
const lnNum = linkflow.linkArgs([{ id: 'abc', note: 5 }])
const lnNumNote = linkflow.linkDropNote(lnNum.drop)
ok(lnNum.items.length === 0 && lnNum.drop.badNote === 1 && lnNum.drop.total === 1 && lnNumNote.includes('note 不是字符串'), 'P226a links 的 note:5 不静默换默认理由', `${JSON.stringify(lnNum.drop)} ${lnNumNote}`)
const lnBool = linkflow.linkArgs([{ id: 'abc', note: true }])
const lnBoolNote = linkflow.linkDropNote(lnBool.drop)
ok(lnBool.items.length === 0 && lnBool.drop.badNote === 1 && lnBoolNote.includes('note 不是字符串'), 'P226b links 的 note:true 要说形状', `${JSON.stringify(lnBool.drop)} ${lnBoolNote}`)
const lnGood = linkflow.linkArgs([{ id: 'abc', note: '真理由' }])
ok(lnGood.items.length === 1 && lnGood.items[0].note === '真理由' && lnGood.drop.total === 0, 'P226c 字符串 note 照常连（正对照）', JSON.stringify(lnGood))
const lnPlain = linkflow.linkArgs(['abc'])
ok(lnPlain.items.length === 1 && lnPlain.items[0].id === 'abc' && lnPlain.drop.total === 0, 'P226d 纯 id 字符串照常连（正对照）', JSON.stringify(lnPlain))

// [local-patch 2026-12-14 P227] 预算收紧重查时把已说明「按默认算」的坏形状又 Number() 成 1：回执自相矛盾
const p227Long = 'P227 鲸歌在深海里回荡，尾鳍划开长长的水痕。'.repeat(30)
await call('memory_remember', { content: p227Long, project: 'shape227', importance: 2, keywords: ['p227', '鲸歌'] })
const p227Ctx = await call('memory_search', { query: '鲸歌', budget: 120, context: true })
ok(p227Ctx.text.includes('context 要给成整数') && p227Ctx.text.includes('按 0 算') && !p227Ctx.text.includes('context 1→0'), 'P227a 坏形状 context 不被预算收紧当成 1', p227Ctx.text.slice(-320))
const p227K = await call('memory_search', { query: '鲸歌', budget: 120, k: true })
ok(p227K.text.includes('按默认的 10 条') && !p227K.text.includes('k 1→1'), 'P227b 坏形状 k 不被预算收紧当成 1', p227K.text.slice(-320))
const p227Cm = await call('memory_search', { query: '鲸歌', budget: 120, content_max: true })
ok(p227Cm.text.includes('按默认的 300') && !p227Cm.text.includes('content_max 1→1'), 'P227c 坏形状 content_max 不被预算收紧当成 1', p227Cm.text.slice(-320))

// [local-patch 2026-12-14 P229] update 拆成「先改 scope、后校验正文」：正文被守卫拦下时回执说没改，可见范围却已经变了
const p229Body = 'P229 原始正文要足够长，用来检查可见范围与正文更新是不是同一次原子操作。'
const p229Long = p229Body.repeat(4)
const p229w = await call('memory_remember', { content: p229Long, project: 'shape229', importance: 2, keywords: ['p229'] })
const p229id = /id=([0-9a-z-]+)/.exec(p229w.text)?.[1] ?? ''
const p229execB = { cwd: ws, agentId: 'B', sessionId: 'p229b' }
const p229failed = await call('memory_update', { id: p229id, scope: 'private', content: '短' })
const p229readB1 = String((await eng.call('memory_read', { id: p229id }, p229execB))?.text ?? '')
ok(p229failed.text.includes('这次没改') && p229readB1.includes('P229 原始正文') && !p229readB1.includes('另一个 agent 的 private'), 'P229a 正文被拦后 scope 仍保持原样，B 照常能读到', `${p229failed.text.slice(0, 120)} / ${p229readB1.slice(0, 120)}`)
const p229ok = await call('memory_update', { id: p229id, scope: 'private', content: p229Long + '（追加）' })
const p229readA = await call('memory_read', { id: p229id })
const p229readB2 = String((await eng.call('memory_read', { id: p229id }, p229execB))?.text ?? '')
ok(p229ok.text.includes('可见范围已改成 private') && p229readA.text.includes('（追加）') && p229readB2.includes('另一个 agent 的 private'), 'P229b 正文更新与 scope 都成功时才一起生效', `${p229ok.text.slice(0, 160)} / ${p229readB2.slice(0, 120)}`)
const p229w2 = await call('memory_remember', { content: 'P229 第二条：只改可见范围顺带一个没变的 status。', project: 'shape229', importance: 2, keywords: ['p229b'] })
const p229id2 = /id=([0-9a-z-]+)/.exec(p229w2.text)?.[1] ?? ''
const p229same = await call('memory_update', { id: p229id2, status: 'active', scope: 'private' })
const p229readB3 = String((await eng.call('memory_read', { id: p229id2 }, p229execB))?.text ?? '')
ok(p229same.text.includes('只改了可见范围') && p229readB3.includes('另一个 agent 的 private'), 'P229c 同状态加 scope 时仍真的改了可见范围', `${p229same.text.slice(0, 180)} / ${p229readB3.slice(0, 120)}`)

// [local-patch 2026-12-14 P230] ingest 条目内部字段以前被 String()/Number() 静默强转：title:123 写成 "123"、importance:"high" 变 0
const p230Title = await call('memory_admin', { action: 'ingest', provider: 'p230', items: [{ title: 123, content: '甲' }] })
ok(p230Title.text.includes('items 第 1 项') && p230Title.text.includes('title 要给成字符串') && p230Title.text.includes('number') && p230Title.text.includes('一条都没推进去'), 'P230a ingest 的 title:123 要说形状、不许写成 "123"', p230Title.text.slice(0, 260))
const p230Kw = await call('memory_admin', { action: 'ingest', provider: 'p230', items: [{ content: '甲' }, { content: '乙', keywords: [5, '文'] }] })
ok(p230Kw.text.includes('items 第 2 项') && p230Kw.text.includes('keywords 第 1 个不是字符串') && p230Kw.text.includes('number') && p230Kw.text.includes('一条都没推进去'), 'P230b ingest 的 keywords 混数字要指出来', p230Kw.text.slice(0, 280))
const p230Imp = await call('memory_admin', { action: 'ingest', provider: 'p230', items: [{ content: '甲', importance: 'high' }] })
ok(p230Imp.text.includes('importance 要给成数字') && p230Imp.text.includes('string') && p230Imp.text.includes('一条都没推进去'), 'P230c importance:"high" 不许悄悄变 0', p230Imp.text.slice(0, 260))
const p230Time = await call('memory_admin', { action: 'ingest', provider: 'p230', items: [{ content: '甲', createdAt: '明天' }] })
ok(p230Time.text.includes('createdAt 要给成时间') && p230Time.text.includes('明天') && p230Time.text.includes('一条都没推进去'), 'P230d createdAt:"明天" 不许悄悄变 0', p230Time.text.slice(0, 260))
const p230Ok = await call('memory_admin', { action: 'ingest', provider: 'p230', items: [{ title: '甲', content: '乙', level: 'fact', keywords: ['k'], importance: 2, createdAt: '2026-12-14T00:00:00Z' }] })
ok(!p230Ok.text.includes('要给成') && !p230Ok.text.includes('第 1 项'), 'P230e 合法形状的条目不被入口守卫拦（正对照）', p230Ok.text.slice(0, 220))

// [local-patch 2026-12-14 P245] ingest 的 importance 只验有限数字会放过 99 / -3：入口说 0–4，
// 写入侧原样落 JSONL，读取侧却夹到 0–4。范围不符要在入口一次拒绝。
const p245Big = await call('memory_admin', { action: 'ingest', provider: 'p245', items: [{ content: '甲', importance: 99 }] })
ok(p245Big.text.includes('importance 要在 0–4 之间') && p245Big.text.includes('99') && p245Big.text.includes('一条都没推进去') && !p245Big.text.includes('nebula.ingest'), 'P245a importance:99 不许绕过 0–4 范围', p245Big.text.slice(0, 240))
const p245Neg = await call('memory_admin', { action: 'ingest', provider: 'p245', items: [{ content: '甲', importance: -3 }] })
ok(p245Neg.text.includes('importance 要在 0–4 之间') && p245Neg.text.includes('-3') && p245Neg.text.includes('一条都没推进去') && !p245Neg.text.includes('nebula.ingest'), 'P245b importance:-3 同样拒绝', p245Neg.text.slice(0, 240))
const p245Nan = await call('memory_admin', { action: 'ingest', provider: 'p245', items: [{ content: '甲', importance: NaN }] })
ok(p245Nan.text.includes('importance 要给成数字（0–4）') && p245Nan.text.includes('NaN') && p245Nan.text.includes('一条都没推进去') && !p245Nan.text.includes('nebula.ingest'), 'P245c importance:NaN 要说清坏数字、不许说成 number 形状', p245Nan.text.slice(0, 240))
const p245Ok4 = await call('memory_admin', { action: 'ingest', provider: 'p245', items: [{ content: '甲', importance: 4 }] })
ok(!p245Ok4.text.includes('importance 要') && !p245Ok4.text.includes('0–4 之间'), 'P245d importance:4 是合法上界（正对照）', p245Ok4.text.slice(0, 220))
const p245Ok0 = await call('memory_admin', { action: 'ingest', provider: 'p245', items: [{ content: '甲', importance: 0 }] })
ok(!p245Ok0.text.includes('importance 要') && !p245Ok0.text.includes('0–4 之间'), 'P245e importance:0 是合法下界（正对照）', p245Ok0.text.slice(0, 220))

// [local-patch 2026-12-14 P231] local 扩散的 limit/hops：坏形状以前原样递给星图、尾注照原样印；
// 星图为空时还把「没算」说成「真的用了它」。用假 bridge 固定返回空图，不靠后台索引时机。
const { createUnifiedTools } = await import(pathToFileURL(at('lib', 'macro', 'tools.js')).href)
const runP231 = async (args) => {
  const seen = []
  const bridge = {
    has: (n) => n === 'memory_search' || n === 'nebula_recall',
    get: () => undefined,
    names: () => ['memory_search', 'nebula_recall'],
    awaitTool: async (n) => ({ name: n }),
    call: async (name, callArgs) => {
      seen.push({ name, args: callArgs })
      return { entry: { name }, value: { hits: [{ id: 'm1', level: 'fact', content: 'P231 假记忆' }] }, text: '检索到 1 条记忆：\n- [m1] P231 假记忆' }
    },
    tryCall: async (name, callArgs) => {
      seen.push({ name, args: callArgs })
      return { entry: { name }, value: undefined, text: 'nebula_recall: 星图里还没有节点（图是空的），沿关联扩散这次没算。' }
    },
    promptDeclarations: () => [],
  }
  const tools = createUnifiedTools({ bridge, config: { toolWaitMs: 10, linkWaitMs: 10, flushThrottleMs: 0 } })
  const tool = tools.find((t) => t.name === 'memory_search')
  const text = String(await tool.execute({ query: 'P231', expand: true, ...args }, {}))
  return { text, spread: seen.find((s) => s.name === 'nebula_recall')?.args }
}
const p231Limit = await runP231({ limit: true })
ok(
  p231Limit.spread?.limit === 5 && p231Limit.text.includes('limit 给的是 boolean，不是数字') && p231Limit.text.includes('按默认 5 算') && !p231Limit.text.includes('limit=true'),
  'P231a limit:true 传给星图默认 5 并说清，不许印成 limit=true',
  `${JSON.stringify(p231Limit.spread)} ${p231Limit.text.slice(-300)}`,
)
ok(
  p231Limit.text.includes('星图现在是空的') && p231Limit.text.includes('没参与这次结果') && !p231Limit.text.includes('真的用了它'),
  'P231b 星图为空时不许说「这次扩散真的用了它」',
  p231Limit.text.slice(-300),
)
const p231Hops = await runP231({ hops: 'no' })
ok(
  p231Hops.spread?.hops === 2 && p231Hops.text.includes('hops 给的是「no」，不是数字') && p231Hops.text.includes('按默认 2 算') && !p231Hops.text.includes('hops=no'),
  'P231c hops:"no" 传给星图默认 2 并说清，不许印成 hops=no',
  `${JSON.stringify(p231Hops.spread)} ${p231Hops.text.slice(-300)}`,
)
const p231Good = await runP231({ limit: 7 })
ok(
  p231Good.spread?.limit === 7 && p231Good.text.includes('会用 limit=7') && p231Good.text.includes('没参与这次结果') && !p231Good.text.includes('真的用了它'),
  'P231d 正常数字 limit=7 在空图时也不冒充真的用了',
  `${JSON.stringify(p231Good.spread)} ${p231Good.text.slice(-300)}`,
)

// [local-patch 2026-12-14 P238] graph / bridge 空图退回本地时，星图 numParam 的形状说明会被丢掉；
// 融合层必须在回退出口补回来，且不能把正常数字说成形状错误。
const runP238 = async (args) => {
  const seen = []
  const bridge = {
    has: (n) => ['memory_search', 'nebula_recall', 'nebula_bridge'].includes(n),
    get: () => undefined,
    names: () => ['memory_search', 'nebula_recall', 'nebula_bridge'],
    awaitTool: async (n) => ({ name: n }),
    call: async (name, callArgs) => {
      seen.push({ name, args: callArgs })
      return { entry: { name }, value: undefined, text: '本地结果：P238 假记忆' }
    },
    tryCall: async (name, callArgs) => {
      seen.push({ name, args: callArgs })
      if (name === 'memory_search') return { entry: { name }, value: undefined, text: '本地结果：P238 假记忆' }
      return {
        entry: { name },
        value: undefined,
        text: `${name === 'nebula_recall' ? 'nebula_recall' : 'nebula_bridge'}：星图里还没有节点（图是空的），这次没算。`,
      }
    },
    promptDeclarations: () => [],
  }
  const tools = createUnifiedTools({ bridge, config: { toolWaitMs: 10, linkWaitMs: 10, flushThrottleMs: 0 } })
  const tool = tools.find((t) => t.name === 'memory_search')
  const text = String(await tool.execute({ query: 'P238', ...args }, {}))
  return { text, seen }
}
const p238GraphLim = await runP238({ mode: 'graph', limit: true })
ok(
  p238GraphLim.text.includes('星图现在还') && p238GraphLim.text.includes('limit 给的是 boolean') && p238GraphLim.text.includes('按默认 10 算'),
  'P238a graph 空图回退时 limit:true 的形状说明不能丢',
  p238GraphLim.text.slice(-320),
)
const p238GraphHops = await runP238({ mode: 'graph', hops: ['2'] })
ok(
  p238GraphHops.text.includes('hops 给的是 数组') && p238GraphHops.text.includes('按默认 2 算'),
  'P238b graph 空图回退时 hops 数组的形状说明不能丢',
  p238GraphHops.text.slice(-320),
)
const p238BridgeChars = await runP238({ mode: 'bridge', chars: true })
ok(
  p238BridgeChars.text.includes('chars 给的是 boolean') && p238BridgeChars.text.includes('按默认 900 算'),
  'P238c bridge 空图回退时 chars:true 的形状说明不能丢',
  p238BridgeChars.text.slice(-320),
)
const p238BridgeLimit = await runP238({ mode: 'bridge', limit: { x: 1 } })
ok(
  p238BridgeLimit.text.includes('limit 给的是 object') && p238BridgeLimit.text.includes('按默认 4 算'),
  'P238d bridge 空图回退时 limit 对象的形状说明不能丢',
  p238BridgeLimit.text.slice(-320),
)
const p238Good = await runP238({ mode: 'graph', limit: 5 })
ok(
  !p238Good.text.includes('limit 给的是') && !p238Good.text.includes('按默认 10 算'),
  'P238e graph 正常数字 limit=5 不要多话（正对照）',
  p238Good.text.slice(-260),
)

// [local-patch 2026-12-14 P232] mute 给 pairs:[] 时，以前说「缺 a / 缺 b」；同时给了 a/b 还会把空清单丢一边照摘。
const p232Empty = await call('memory_link', { action: 'mute', pairs: [] })
ok(
  p232Empty.text.includes('pairs 是空数组') && p232Empty.text.includes('一条都没动') && !p232Empty.text.includes('缺 a'),
  'P232a mute pairs:[] 要说空清单，不许说成缺 a / 缺 b',
  p232Empty.text.slice(0, 240),
)
const p232WithEnds = await call('memory_link', { action: 'mute', a: id, b: id, pairs: [] })
ok(
  p232WithEnds.text.includes('pairs 是空数组') && p232WithEnds.text.includes('没拿它们顶上') && !p232WithEnds.text.includes('这个工作区里没有这条记忆'),
  'P232b pairs:[] 同时给 a/b 也不许拿 a/b 顶上照摘',
  p232WithEnds.text.slice(0, 240),
)
const p232BadStill = await call('memory_link', { action: 'mute', pairs: [['only']] })
ok(
  p232BadStill.text.includes('有 1 对形状不对') && p232BadStill.text.includes('缺 a'),
  'P232c 非空但没成型的 pairs 仍照旧说形状并提示缺 a（正对照）',
  p232BadStill.text.slice(0, 240),
)

// [local-patch 2026-12-14 P233] 数组里的非字符串项以前被 String() 成项目名 / 状态名：project:[5] 回「project=5 共 0 条」。
const p233ProjectNum = await call('memory_search', { mode: 'list', project: [5] })
ok(
  p233ProjectNum.text.includes('project 数组的第 1 项要给成字符串') && p233ProjectNum.text.includes('number') && p233ProjectNum.text.includes('一条都没查') && !p233ProjectNum.text.includes('project=5') && !p233ProjectNum.text.includes('按里面的'),
  'P233a project 数组里的数字项要说形状，不许当项目名去查',
  p233ProjectNum.text.slice(0, 260),
)
const p233ProjectNull = await call('memory_search', { mode: 'list', project: ['shape149', null] })
ok(
  p233ProjectNull.text.includes('project 数组的第 2 项要给成字符串') && p233ProjectNull.text.includes('object') && p233ProjectNull.text.includes('一条都没查') && !p233ProjectNull.text.includes('空数组'),
  'P233b project 数组里的 null 项不许被过滤成空数组',
  p233ProjectNull.text.slice(0, 260),
)
const p233LevelNum = await call('memory_search', { mode: 'list', level: [5] })
ok(
  p233LevelNum.text.includes('level 数组的第 1 项要给成字符串') && p233LevelNum.text.includes('number') && !p233LevelNum.text.includes('level 只认'),
  'P233c level 数组里的数字项要说数组第几项，不许说成层名写错',
  p233LevelNum.text.slice(0, 260),
)
const p233StatusBool = await call('memory_search', { mode: 'list', status: [true] })
ok(
  p233StatusBool.text.includes('status 数组的第 1 项要给成字符串') && p233StatusBool.text.includes('boolean') && !p233StatusBool.text.includes('status 只认'),
  'P233d status 数组里的布尔项要说形状，不许说成状态名写错',
  p233StatusBool.text.slice(0, 260),
)
const p233Good = await call('memory_search', { mode: 'list', project: ['shape149'] })
ok(
  p233Good.ok && p233Good.text.includes('project=shape149') && p233Good.text.includes('按里面的「shape149」查了'),
  'P233e project 数组里全是字符串照旧查（正对照）',
  p233Good.text.slice(0, 260),
)

// [local-patch 2026-12-14 P234] 更新失败时以前仍把 links 排队、把 expires_hint 记进旁表；
// 只给 links 时又说「只给了 id，别的字段一个都没带」。
const p234A = await call('memory_remember', { content: 'P234 甲：失败更新不许落副作用', project: 'shape149', importance: 2, keywords: ['p234'] })
const p234B = await call('memory_remember', { content: 'P234 乙：作为连线目标', project: 'shape149', importance: 2, keywords: ['p234'] })
const p234Aid = /id=([0-9a-z-]+)/.exec(p234A.text)?.[1] ?? ''
const p234Bid = /id=([0-9a-z-]+)/.exec(p234B.text)?.[1] ?? ''
// [cost-on-demand] 用不会与读回执里的「当前时间」重合的日期；否则测试当天恰好
// 等于这个日期时，带时间戳的正常回执也会被误判成写进了到期旁表。
const p234Failed = await call('memory_update', { id: p234Aid, status: 'bogus', links: [p234Bid], expires_hint: '2099-12-22' })
ok(
  p234Failed.text.includes('没生效的是这些：status') && p234Failed.text.includes('关联这次也没处理') && p234Failed.text.includes('到期提示这次也没记') && !p234Failed.text.includes('关联已排队') && !p234Failed.text.includes('记下到期时间') && !p234Failed.text.includes('只给了 id'),
  'P234a 更新失败时不排队连线、不记到期，并说明两样都没处理',
  p234Failed.text.slice(0, 360),
)
const p234Read = await call('memory_read', { id: p234Aid })
ok(
  !p234Read.text.includes('2099-12-22') && !p234Read.text.includes('⏳ 这条'),
  'P234b 失败的更新没有把到期时间写进旁表',
  p234Read.text.slice(0, 260),
)
const p234LinksOnly = await call('memory_update', { id: p234Aid, links: [p234Bid] })
ok(
  p234LinksOnly.text.includes('库里的字段这次一个都没写') && p234LinksOnly.text.includes('关联已排队') && !p234LinksOnly.text.includes('只给了 id') && !p234LinksOnly.text.includes('这次什么都没改'),
  'P234c 只给 links 时如实说库里字段没写、关联已处理，不许自称只给了 id',
  p234LinksOnly.text.slice(0, 360),
)
const p234Good = await call('memory_update', { id: p234Bid, status: 'stale', links: [p234Aid] })
ok(
  p234Good.text.includes('已更新') && p234Good.text.includes('关联已排队'),
  'P234d 正常更新仍照旧应用 links（正对照）',
  p234Good.text.slice(0, 260),
)

// [local-patch 2026-12-14 P235] level / status 给数字或布尔时，引擎当「没给」按默认查，
// 融合层却印「level=5 已在本地结果上生效」——形状不对要停下，别查也别说生效。
const p235Seed = await call('memory_remember', { content: 'P235 正对照：字符串过滤照常命中', project: 'shape149', importance: 2, keywords: ['p235good'] })
ok(p235Seed.ok, 'P235 前置：写入正对照记忆', p235Seed.text.slice(0, 160))
const p235LevelNum = await call('memory_search', { query: 'p235good', level: 5 })
ok(
  !p235LevelNum.ok && p235LevelNum.text.includes('level 要给成字符串') && p235LevelNum.text.includes('number') && p235LevelNum.text.includes('一条都没查') && !p235LevelNum.text.includes('已在本地结果上生效') && !p235LevelNum.text.includes('level=5'),
  'P235a level 给数字要说形状，不许照查默认层还声称生效',
  p235LevelNum.text.slice(0, 260),
)
const p235LevelBool = await call('memory_search', { query: 'p235good', level: true })
ok(
  !p235LevelBool.ok && p235LevelBool.text.includes('level 要给成字符串') && p235LevelBool.text.includes('boolean') && !p235LevelBool.text.includes('已在本地结果上生效') && !p235LevelBool.text.includes('level=true'),
  'P235b level 给布尔要说形状，不许照查默认层还声称生效',
  p235LevelBool.text.slice(0, 260),
)
const p235StatusBool = await call('memory_search', { query: 'p235good', status: true })
ok(
  !p235StatusBool.ok && p235StatusBool.text.includes('status 要给成字符串') && p235StatusBool.text.includes('boolean') && !p235StatusBool.text.includes('已在本地结果上生效') && !p235StatusBool.text.includes('status=true'),
  'P235c status 给布尔要说形状，不许照查默认状态还声称生效',
  p235StatusBool.text.slice(0, 260),
)
const p235StatusNum = await call('memory_search', { query: 'p235good', status: 5 })
ok(
  !p235StatusNum.ok && p235StatusNum.text.includes('status 要给成字符串') && p235StatusNum.text.includes('number') && !p235StatusNum.text.includes('已在本地结果上生效') && !p235StatusNum.text.includes('status=5'),
  'P235d status 给数字要说形状，不许照查默认状态还声称生效',
  p235StatusNum.text.slice(0, 260),
)
const p235Good = await call('memory_search', { query: 'p235good', level: 'fact', status: 'active' })
ok(
  p235Good.ok && p235Good.text.includes('P235 正对照') && !p235Good.text.includes('要给成字符串'),
  'P235e 字符串 level/status 仍照旧生效（正对照）',
  p235Good.text.slice(0, 260),
)

// [local-patch 2026-12-14 P237] similar 模式的 k / content_max 给坏形状时，memory_find_similar 静默按 5/200；
// 融合层不改写、也不回执——现在先归一默认并把形状说明留在结果里（预算重查也不丢）。
const p237A = await call('memory_remember', { content: 'P237 鲸歌在深海里回荡，尾鳍划开长长的水痕。', project: 'shape237', importance: 2, keywords: ['p237鲸歌'] })
const p237Aid = /id=([0-9a-z-]+)/.exec(p237A.text)?.[1] ?? ''
await call('memory_remember', { content: 'P237 另一条：鲸歌在深海里回荡，尾鳍划开水痕。', project: 'shape237', importance: 2, keywords: ['p237鲸歌'] })
const p237K = await call('memory_search', { mode: 'similar', id: p237Aid, k: true })
ok(
  p237K.ok && p237K.text.includes('k 给的是 boolean') && p237K.text.includes('按默认 5 算') && !p237K.text.includes('k 1'),
  'P237a similar 的 k:true 要按默认 5 并说形状',
  p237K.text.slice(-300),
)
const p237KStr = await call('memory_search', { mode: 'similar', id: p237Aid, k: 'abc' })
ok(
  p237KStr.text.includes('k 给的是「abc」') && p237KStr.text.includes('按默认 5 算'),
  'P237b similar 的 k:"abc" 要说清不是数字并按默认 5',
  p237KStr.text.slice(-300),
)
const p237Cm = await call('memory_search', { mode: 'similar', id: p237Aid, content_max: true })
ok(
  p237Cm.text.includes('content_max 给的是 boolean') && p237Cm.text.includes('按默认 200 算'),
  'P237c similar 的 content_max:true 要按默认 200 并说形状',
  p237Cm.text.slice(-300),
)
const p237Good = await call('memory_search', { mode: 'similar', id: p237Aid, k: 2, content_max: 80 })
ok(
  p237Good.ok && !p237Good.text.includes('给的是') && !p237Good.text.includes('按默认'),
  'P237d similar 的正常数字 k/content_max 不许多话（正对照）',
  p237Good.text.slice(-260),
)

// [local-patch 2026-12-15 P276] similar 的 k / content_max 有限数值：meow 静默四舍五入/夹值，
// 回执要给出原值与实际采用的数，不能假装原样生效。
const p276K0 = await call('memory_search', { mode: 'similar', id: p237Aid, k: 0 })
ok(
  p276K0.text.includes('k 给的是 0') && p276K0.text.includes('小于下限 1') && p276K0.text.includes('按 1 条算'),
  'P276a similar 的 k:0 要说明低于下限并按 1 条算',
  p276K0.text.slice(-260),
)
const p276K100 = await call('memory_search', { mode: 'similar', id: p237Aid, k: 100 })
ok(
  p276K100.text.includes('k 给的是 100') && p276K100.text.includes('超过上限 20') && p276K100.text.includes('按 20 条算'),
  'P276b similar 的 k:100 要说明超过上限并按 20 条算',
  p276K100.text.slice(-260),
)
const p276K25 = await call('memory_search', { mode: 'similar', id: p237Aid, k: 2.5 })
ok(
  p276K25.text.includes('k 给的是 2.5') && p276K25.text.includes('只认整数') && p276K25.text.includes('按 3 条算（四舍五入）'),
  'P276c similar 的 k:2.5 要说明取整并按 3 条算',
  p276K25.text.slice(-260),
)
const p276CmNeg = await call('memory_search', { mode: 'similar', id: p237Aid, content_max: -5 })
ok(
  p276CmNeg.text.includes('content_max 给的是 -5') && p276CmNeg.text.includes('小于下限 0') && p276CmNeg.text.includes('按 0 字算'),
  'P276d similar 的 content_max:-5 要说明低于下限并按 0 字算',
  p276CmNeg.text.slice(-260),
)
const p276CmBig = await call('memory_search', { mode: 'similar', id: p237Aid, content_max: 6000 })
ok(
  p276CmBig.text.includes('content_max 给的是 6000') && p276CmBig.text.includes('超过上限 5000') && p276CmBig.text.includes('按 5000 字算'),
  'P276e similar 的 content_max:6000 要说明超过上限并按 5000 字算',
  p276CmBig.text.slice(-260),
)
const p276Cm25 = await call('memory_search', { mode: 'similar', id: p237Aid, content_max: 2.5 })
ok(
  p276Cm25.text.includes('content_max 给的是 2.5') && p276Cm25.text.includes('只认整数') && p276Cm25.text.includes('按 3 字算（四舍五入）'),
  'P276f similar 的 content_max:2.5 要说明取整并按 3 字算',
  p276Cm25.text.slice(-260),
)
const p276KStr = await call('memory_search', { mode: 'similar', id: p237Aid, k: '2.5' })
ok(
  p276KStr.text.includes('k 给的是「2.5」') && p276KStr.text.includes('按 3 条算（四舍五入）'),
  'P276g similar 的数字字符串 k:"2.5" 也要说清取整',
  p276KStr.text.slice(-260),
)
const p276Ok = await call('memory_search', { mode: 'similar', id: p237Aid, k: 2, content_max: 80 })
ok(
  p276Ok.ok && !p276Ok.text.includes('k 给的是') && !p276Ok.text.includes('content_max 给的是') && !p276Ok.text.includes('只认整数'),
  'P276h similar 的正常数字仍不许多话（正对照）',
  p276Ok.text.slice(-260),
)

// [local-patch 2026-12-14 P240] list 分支在 query 形状校验前就返回：query:5 / true / ['x'] 被
// typeof 当「没给」，直接列出整页。形状不对要当场拒绝，不能假装没传。
const p240Seed = await call('memory_remember', { content: 'P240 列表查询形状钳子', project: 'shape240', importance: 2, keywords: ['p240list'] })
ok(p240Seed.ok, 'P240 前置：写入列表正对照记忆', p240Seed.text.slice(0, 160))
for (const [suffix, badValue, shape] of [['a', 5, 'number'], ['b', true, 'boolean'], ['c', ['x'], '数组'], ['d', { x: 1 }, 'object']]) {
  const r = await call('memory_search', { mode: 'list', query: badValue })
  ok(
    !r.ok && r.text.includes('query 要给成字符串') && r.text.includes(shape) && r.text.includes('一条都没列') && !r.text.includes('记忆列表'),
    `P240${suffix} list 的 query 给${shape}要当场拒绝，不许静默列整页`,
    r.text.slice(0, 260),
  )
}
const p240Good = await call('memory_search', { mode: 'list', query: 'x' })
ok(
  !p240Good.ok && p240Good.text.includes('按条件浏览'),
  'P240e list 给字符串 query 仍按冲突提示（正对照）',
  p240Good.text.slice(0, 220),
)
const p240Plain = await call('memory_search', { mode: 'list', k: 3 })
ok(
  p240Plain.ok && p240Plain.text.includes('P240 列表查询形状钳子') && !p240Plain.text.includes('要给成字符串'),
  'P240f 不给 query 的列表照常列出（正对照）',
  p240Plain.text.slice(0, 220),
)

// [local-patch 2026-12-14 P241] memory_search 的布尔开关以前 String() 一切：[false] 变 "false" 真生效，
// {x:1} 被印成「[object Object]」。只认布尔值和明确词串，其它形状入口拒绝。
const p241Seed = await call('memory_remember', { content: 'P241 布尔开关形状测试', project: 'shape241', importance: 2, keywords: ['p241bool'] })
ok(p241Seed.ok, 'P241 前置：写入布尔开关正对照记忆', p241Seed.text.slice(0, 160))
for (const [suffix, args, field, shape] of [
  ['a', { query: 'p241bool', expand: [false] }, 'expand', '数组'],
  ['b', { query: 'p241bool', rrf: ['no'] }, 'rrf', '数组'],
  ['c', { query: 'p241bool', abstract: { x: 1 } }, 'abstract', 'object'],
  ['d', { query: 'p241bool', entity: ['true'] }, 'entity', '数组'],
  ['e', { query: 'p241bool', explain: 1 }, 'explain', 'number'],
]) {
  const r = await call('memory_search', args)
  ok(
    !r.ok && r.text.includes(`${field} 要给成布尔值`) && r.text.includes(shape) && r.text.includes('一条都没查') && !r.text.includes('处理了') && !r.text.includes('[object Object]'),
    `P241${suffix} ${field} 给${shape}要在入口按形状拒绝，不许 String() 成词生效`,
    r.text.slice(0, 260),
  )
}
const p241Word = await call('memory_search', { query: 'p241bool', rrf: 'no' })
ok(
  p241Word.ok && p241Word.text.includes('rrf 给的是「no」，按 false 处理了') && p241Word.text.includes('P241 布尔开关形状测试'),
  'P241f 明确词串 rrf:"no" 仍按 false 处理（正对照）',
  p241Word.text.slice(-300),
)
const p241Bool = await call('memory_search', { query: 'p241bool', expand: false })
ok(
  p241Bool.ok && p241Bool.text.includes('P241 布尔开关形状测试') && !p241Bool.text.includes('要给成布尔值'),
  'P241g 真布尔 expand:false 照常放行（正对照）',
  p241Bool.text.slice(-260),
)

// [local-patch 2026-12-14 P242] contextClampNote 对布尔/数组说「按 0 算」，可 vendor 的
// Number(true)/Number([2]) 仍会铺开 1 / 2 条邻居：回执与真实结果互相矛盾。
for (const one of [
  ['种子苹果在左边', 'P242alpha'],
  ['银河列车在星期三晚点', '列车'],
  ['珊瑚礁里藏着蓝鲸的歌声', '珊瑚'],
  ['旧灯塔在雾里亮了一夜', '灯塔'],
]) {
  const wrote = await call('memory_remember', { content: one[0], project: 'shape242', keywords: [one[1], 'p242ctx'], importance: 2 })
  ok(wrote.ok, `P242 前置：写入相邻上下文夹具备 ${one[0].slice(0, 6)}`, wrote.text.slice(0, 160))
}
const p242Query = '种子苹果在左边'
const p242True = await call('memory_search', { query: p242Query, project: 'shape242', k: 1, context: true, pack: false, expand: false })
ok(
  p242True.text.includes('context 要给成整数') && p242True.text.includes('按 0') && !p242True.text.includes('银河列车'),
  'P242a context:true 说按 0 就必须真不铺邻居',
  p242True.text.slice(0, 600),
)
const p242Arr = await call('memory_search', { query: p242Query, project: 'shape242', k: 1, context: [2], pack: false, expand: false })
ok(
  p242Arr.text.includes('context 要给成整数') && p242Arr.text.includes('按 0') && !p242Arr.text.includes('银河列车') && !p242Arr.text.includes('珊瑚礁'),
  'P242b context:[2] 说按 0 就必须真不铺邻居',
  p242Arr.text.slice(0, 600),
)
const p242One = await call('memory_search', { query: p242Query, project: 'shape242', k: 1, context: 1, pack: false, expand: false })
ok(
  p242One.text.includes('银河列车') && !p242One.text.includes('珊瑚礁') && !p242One.text.includes('要给成整数'),
  'P242c 正常 context:1 照常铺一条相邻邻居（正对照）',
  p242One.text.slice(0, 500),
)

// [local-patch 2026-12-14 P243] private_boost 曾用 Number() 把 true / [2] 变成 1 / 2 生效，
// 排序当场翻转却不回一词；现在只认数字或数字字符串，坏形状/越界按默认 1.3 并说明。
const p243Priv = await call('memory_remember', { content: 'P243 鲸歌一号 抹香鲸的远航记录', scope: 'private', project: 'shape243', keywords: ['鲸歌', '远航', '抹香鲸'], importance: 2 })
const p243Work = await call('memory_remember', { content: 'P243 鲸歌二号 蓝鲸的远航记录', scope: 'workspace', project: 'shape243', keywords: ['鲸歌', '远航', '蓝鲸'], importance: 2 })
const p243PrivId = /id=([0-9a-z-]+)/.exec(p243Priv.text)?.[1] ?? ''
const p243WorkId = /id=([0-9a-z-]+)/.exec(p243Work.text)?.[1] ?? ''
ok(p243Priv.ok && p243Work.ok && p243PrivId !== '' && p243WorkId !== '', 'P243 前置：写入 private / workspace 两条同题记忆', p243Priv.text.slice(0, 160))
const p243True = await call('memory_search', { query: '鲸歌 远航', project: 'shape243', k: 2, expand: false, private_boost: true })
ok(
  p243True.ok && p243True.text.includes('private_boost 给的是 boolean') && p243True.text.includes('按默认的 1.3 处理')
    && p243True.text.indexOf(p243PrivId) >= 0 && p243True.text.indexOf(p243PrivId) < p243True.text.indexOf(p243WorkId),
  'P243a private_boost:true 要说明形状并按默认 1.3，不许静默无偏置翻转排序',
  p243True.text.slice(0, 420),
)
const p243Arr = await call('memory_search', { query: '鲸歌 远航', project: 'shape243', k: 2, expand: false, private_boost: [2] })
ok(
  p243Arr.ok && p243Arr.text.includes('private_boost 给的是 array(1)') && p243Arr.text.includes('按默认的 1.3 处理'),
  'P243b private_boost:[2] 要说明形状并按默认 1.3（不许当 2 生效）',
  p243Arr.text.slice(0, 320),
)
const p243Huge = await call('memory_search', { query: '鲸歌 远航', project: 'shape243', k: 2, expand: false, private_boost: 11 })
ok(
  p243Huge.ok && p243Huge.text.includes('private_boost 给的是「11」') && p243Huge.text.includes('不在 0–10 里'),
  'P243c private_boost:11 越界要说并按默认 1.3（不许静默退回）',
  p243Huge.text.slice(0, 320),
)
const p243Bad = await call('memory_search', { query: '鲸歌 远航', project: 'shape243', k: 2, expand: false, private_boost: 'x' })
ok(
  p243Bad.ok && p243Bad.text.includes('private_boost 给的是「x」') && p243Bad.text.includes('不是数字'),
  'P243d private_boost:"x" 要说不是数字（不许静默退回）',
  p243Bad.text.slice(0, 320),
)
const p243Good = await call('memory_search', { query: '鲸歌 远航', project: 'shape243', k: 2, expand: false, private_boost: '2' })
ok(
  p243Good.ok && !p243Good.text.includes('private_boost 给的是') && p243Good.text.indexOf(p243PrivId) >= 0 && p243Good.text.indexOf(p243PrivId) < p243Good.text.indexOf(p243WorkId),
  'P243e 数字字符串 private_boost:"2" 照常生效且不许多话（正对照）',
  p243Good.text.slice(0, 320),
)

// [local-patch 2026-12-14 P244] 星图回「找不到这两条记忆」时，外层以前不看 action 一律说「这次静音没有记下」。
// 假星图固定返回缺节点失败文案：link 会转成排队；mute / unmute / unlink / path 各说各的动作。
const p244Dir = mkdtempSync(join(tmpdir(), 'p244-link-'))
const p244Fail = 'nebula_link 没做成：找不到这两条记忆：aaaa、bbbb'
const p244Flow = {
  meowDir: p244Dir,
  linkCallMs: 1000,
  resolveIdDetail: async (id) => ({ kind: 'ok', id: String(id) }),
  flushLinks: async () => {},
  tryCall: async (name) => ({ entry: { tool: name }, text: p244Fail }),
}
const p244Link = createLink({ flow: p244Flow, meowDir: p244Dir })
const p244Run = async (action) => {
  try {
    return { ok: true, text: String(await p244Link.execute({ action, a: 'aaaa', b: 'bbbb' }, exec)) }
  } catch (err) {
    return { ok: false, text: String(err?.message ?? err) }
  }
}
const p244Path = await p244Run('path')
ok(
  p244Path.ok && p244Path.text.includes('这次路径还没算出来') && p244Path.text.includes('action="path"') && !p244Path.text.includes('静音'),
  'P244a path 缺节点失败要说路径没算出来，不许说成静音',
  p244Path.text.slice(-320),
)
const p244Unmute = await p244Run('unmute')
ok(
  p244Unmute.ok && p244Unmute.text.includes('这次撤销屏蔽没有记下') && p244Unmute.text.includes('action="unmute"') && !p244Unmute.text.includes('静音'),
  'P244b unmute 缺节点失败要说撤销屏蔽没记下，不许说成静音',
  p244Unmute.text.slice(-320),
)
const p244Unlink = await p244Run('unlink')
ok(
  p244Unlink.ok && p244Unlink.text.includes('这次断开没有生效') && p244Unlink.text.includes('action="unlink"') && !p244Unlink.text.includes('静音'),
  'P244c unlink 缺节点失败要说断开没生效，不许说成静音',
  p244Unlink.text.slice(-320),
)
const p244Mute = await p244Run('mute')
ok(
  p244Mute.ok && p244Mute.text.includes('这次静音没有记下') && p244Mute.text.includes('action="mute"'),
  'P244d mute 缺节点失败仍说静音没记下（正对照）',
  p244Mute.text.slice(-320),
)
const p244LinkOut = await p244Run('link')
ok(
  p244LinkOut.ok && p244LinkOut.text.includes('连线已排队') && !p244LinkOut.text.includes('静音'),
  'P244e link 缺节点走排队、不许说静音没记下（正对照）',
  p244LinkOut.text.slice(-320),
)

// [local-patch 2026-12-15 P256] mute 带 pairs 时 a / b 不参与，以前连坏形状都不提。
const p256Dir = mkdtempSync(join(tmpdir(), 'p256-link-'))
const p256Flow = {
  meowDir: p256Dir,
  linkCallMs: 1000,
  resolveIdDetail: async (id) => ({ kind: 'ok', id: String(id) }),
  flushLinks: async () => {},
  tryCall: async (name, payload) => ({ entry: { tool: name }, text: `已屏蔽这条关联：${payload.a} ↔ ${payload.b}` }),
}
const p256Link = createLink({ flow: p256Flow, meowDir: p256Dir })
const p256Run = async (args) => {
  try {
    return { ok: true, text: String(await p256Link.execute(args, exec)) }
  } catch (err) {
    return { ok: false, text: String(err?.message ?? err) }
  }
}
const p256BadA = await p256Run({ action: 'mute', pairs: [['aaaa', 'bbbb']], a: true })
ok(
  p256BadA.ok && p256BadA.text.includes('pairs 已经给了') && p256BadA.text.includes('a / b 没用上') &&
    p256BadA.text.includes('a 给的是 boolean') && p256BadA.text.includes('已屏蔽这条关联') && !p256BadA.text.includes('[object Object]'),
  'P256a mute 带 pairs 又给坏形状 a 要说没用上且点明形状',
  p256BadA.text.slice(-320),
)
const p256ExtraEnds = await p256Run({ action: 'mute', pairs: [['aaaa', 'bbbb']], a: 'zzzz', b: 'yyyy' })
ok(
  p256ExtraEnds.ok && p256ExtraEnds.text.includes('pairs 已经给了') && p256ExtraEnds.text.includes('a / b 没用上') &&
    !p256ExtraEnds.text.includes('给的是') && p256ExtraEnds.text.includes('已屏蔽这条关联'),
  'P256b mute 带 pairs 又给 a / b 要说没用上，不把它们当成额外一对',
  p256ExtraEnds.text.slice(-320),
)
const p256Plain = await p256Run({ action: 'mute', pairs: [['aaaa', 'bbbb']] })
ok(
  p256Plain.ok && !p256Plain.text.includes('a / b 没用上') && p256Plain.text.includes('已屏蔽这条关联'),
  'P256c 只给 pairs 不多话（正对照）',
  p256Plain.text.slice(-220),
)
const p256Fallback = await p256Run({ action: 'mute', pairs: [['only']], a: 'aaaa', b: 'bbbb' })
ok(
  p256Fallback.ok && p256Fallback.text.includes('有 1 对形状不对') && p256Fallback.text.includes('已屏蔽这条关联') &&
    !p256Fallback.text.includes('a / b 没用上'),
  'P256d pairs 全坏而 a / b 合法时回退用 a / b，不说它们没用上（正对照）',
  p256Fallback.text.slice(-320),
)

// [local-patch 2026-12-14 P246] remember 的 subcategory / goal 给非字符串时，
// 上游用 typeof === 'string' 判断后静默丢掉，回执照说写入成功。
const p246SubNum = await call('memory_remember', {
  content: 'P246 甲：子类给数字不该写进去',
  level: 'project',
  project: 'shape246',
  subcategory: 7,
  keywords: ['p246unique'],
  importance: 2,
})
ok(
  !p246SubNum.ok && p246SubNum.text.includes('subcategory 要给成字符串') && p246SubNum.text.includes('number') && p246SubNum.text.includes('一条都没写'),
  'P246a remember subcategory:7 要说形状且一条都没写',
  p246SubNum.text.slice(0, 240),
)
const p246GoalBool = await call('memory_remember', {
  content: 'P246 乙：目标句给布尔不该写进去',
  level: 'topic',
  project: 'shape246',
  goal: true,
  keywords: ['p246unique'],
  importance: 2,
})
ok(
  !p246GoalBool.ok && p246GoalBool.text.includes('goal 要给成字符串') && p246GoalBool.text.includes('boolean') && p246GoalBool.text.includes('一条都没写'),
  'P246b remember goal:true 要说形状且一条都没写',
  p246GoalBool.text.slice(0, 240),
)
const p246After = await call('memory_search', { query: 'p246unique', k: 3 })
ok(
  !p246After.text.includes('P246 甲：') && !p246After.text.includes('P246 乙：'),
  'P246c 被拒的两条都没落库',
  p246After.text.slice(0, 240),
)
const p246SubArr = await call('memory_remember', {
  content: 'P246 丙：子类给数组',
  level: 'project',
  project: 'shape246',
  subcategory: ['ops'],
  keywords: ['p246c'],
  importance: 2,
})
ok(
  !p246SubArr.ok && p246SubArr.text.includes('subcategory 要给成字符串') && p246SubArr.text.includes('数组'),
  'P246d remember subcategory:["ops"] 说数组形状',
  p246SubArr.text.slice(0, 240),
)
const p246GoalNum = await call('memory_remember', {
  content: 'P246 丁：目标句给数字',
  level: 'topic',
  project: 'shape246',
  goal: 12,
  keywords: ['p246d'],
  importance: 2,
})
ok(
  !p246GoalNum.ok && p246GoalNum.text.includes('goal 要给成字符串') && p246GoalNum.text.includes('number'),
  'P246e remember goal:12 说数字形状',
  p246GoalNum.text.slice(0, 240),
)
const p246Ok = await call('memory_remember', {
  content: 'P246 正对照：子类和目标句都给字符串',
  level: 'project',
  project: 'shape246',
  subcategory: 'ops',
  keywords: ['p246ok'],
  importance: 2,
})
ok(p246Ok.ok && p246Ok.text.includes('记忆已写入'), 'P246f 字符串 subcategory 正对照照常写入', p246Ok.text.slice(0, 200))

// [local-patch 2026-12-14 P247] update 的 importance 收到对象/数组等坏形状时，回执按形状说，不印 [object Object]。
const p247Seed = await call('memory_remember', {
  content: 'P247 形状测试：importance 坏形状', level: 'fact', project: 'shape247',
  keywords: ['p247'], importance: 2,
})
const p247Id = /id=([0-9a-z-]+)/.exec(p247Seed.text)?.[1] ?? ''
const p247Obj = await call('memory_update', { id: p247Id, importance: {} })
ok(
  p247Obj.ok && p247Obj.text.includes('importance（给的是 object，不是数字') && !p247Obj.text.includes('[object Object]'),
  'P247a importance:{} 说 object 且不印 [object Object]', p247Obj.text.slice(0, 240),
)
const p247Arr = await call('memory_update', { id: p247Id, importance: [2] })
ok(
  p247Arr.ok && p247Arr.text.includes('importance（给的是 array(1)，不是数字') && !p247Arr.text.includes('2 不是数字'),
  'P247b importance:[2] 说 array(1) 且不印「2 不是数字」', p247Arr.text.slice(0, 240),
)
const p247Bool = await call('memory_update', { id: p247Id, importance: true })
ok(
  p247Bool.ok && p247Bool.text.includes('importance（给的是 boolean，不是数字'),
  'P247c importance:true 说 boolean', p247Bool.text.slice(0, 240),
)
const p247Str = await call('memory_update', { id: p247Id, importance: 'abc' })
ok(
  p247Str.ok && p247Str.text.includes('importance（给的是 string("abc")，不是数字'),
  'P247d importance:"abc" 说 string("abc")', p247Str.text.slice(0, 240),
)
const p247Good = await call('memory_update', { id: p247Id, importance: 3 })
ok(
  p247Good.ok && p247Good.text.includes('已更新') && !p247Good.text.includes('不是数字'),
  'P247e importance:3 正对照照常更新', p247Good.text.slice(0, 240),
)

// [local-patch 2026-12-14 P248] project 的 budget/limit 坏形状按形状说，不印 [object Object] / 1,2。
const p248Obj = await call('memory_project', { project: 'shape248', budget: {} })
ok(
  p248Obj.ok && p248Obj.text.includes('budget 给的是 object，不是数字') && !p248Obj.text.includes('[object Object]'),
  'P248a budget:{} 说 object 且不印 [object Object]', p248Obj.text.slice(0, 240),
)
const p248Arr = await call('memory_project', { project: 'shape248', budget: [1, 2] })
ok(
  p248Arr.ok && p248Arr.text.includes('budget 给的是 数组（"1"、"2"），不是数字') && !p248Arr.text.includes('「1,2」'),
  'P248b budget:[1,2] 说数组内容且不印「1,2」', p248Arr.text.slice(0, 240),
)
const p248Bool = await call('memory_project', { project: 'shape248', limit: true })
ok(
  p248Bool.ok && p248Bool.text.includes('limit 给的是 boolean，不是数字') && p248Bool.text.includes('一条都没查'),
  'P248c limit:true 说 boolean 且说清没查', p248Bool.text.slice(0, 240),
)
const p248Str = await call('memory_project', { project: 'shape248', budget: 'abc' })
ok(
  p248Str.ok && p248Str.text.includes('budget 给的是 「abc」，不是数字'),
  'P248d budget:"abc" 保留原值', p248Str.text.slice(0, 240),
)
const p248Neg = await call('memory_project', { project: 'shape248', budget: -5 })
ok(
  p248Neg.ok && p248Neg.text.includes('budget 给的是 -5，是负数'),
  'P248e budget:-5 仍说负数', p248Neg.text.slice(0, 240),
)

// [local-patch 2026-12-15 P264] why 的 limit=0 以前被默认 3 吞掉、limit>8 又静默压到 8；现在 0 真不列、上限与截断都说清楚。
// 这组夹具放最后，避免“鲸”等常见词污染前面已有的检索正对照。
const p264Prefix = 'P264 鲸鱼海流歌者长期观察海洋潮汐变化并记录同一现象'
const p264Target = await call('memory_remember', {
  content: `${p264Prefix} 原始目标条目在这里`, level: 'fact', project: 'shape264',
  keywords: ['p264shape', '鲸鱼', '潮汐'], importance: 2,
})
const p264Id = /id=([0-9a-z-]+)/.exec(p264Target.text)?.[1] ?? ''
const p264Suffixes = [
  '随后研究珊瑚礁灯光的月相周期', '另外记录海藻森林盐度浮动规律', '并追踪极地浮冰边缘的季节性移动',
  '还比较不同洋流深度温度计读数', '同时整理深水鱼群迁徙路线的变化', '接着描述海豚回声定位信号特征',
  '补充潮间带贝类附着密度的观察', '再分析暴风浪对浅滩沉积物的影响', '也留意鲸歌频率随纬度变化的差异',
  '最后归纳长期航海日志里的异常涌浪',
]
for (let i = 0; i < p264Suffixes.length; i += 1) {
  await call('memory_remember', {
    content: `${p264Prefix}，${p264Suffixes[i]}。`, level: 'fact', project: 'shape264',
    keywords: ['p264shape', '候选', String(i + 1)], importance: 2,
  })
}
const p264Why = async (extra = {}) => call('memory_admin', { action: 'why', id: p264Id, ...extra })
const p264Overlaps = (text) => (text.match(/词面重叠 \d+%/g) ?? []).length
const p264Zero = await p264Why({ limit: 0 })
ok(
  p264Zero.ok && p264Zero.text.includes('limit 给的是 0') && p264Zero.text.includes('同题冲突一条都没列') &&
    p264Zero.text.includes('不是没有冲突') && p264Overlaps(p264Zero.text) === 0 && !p264Zero.text.includes('没有发现同题冲突'),
  'P264a why limit:0 要真一条都不列，且不能说成没有冲突',
  p264Zero.text.slice(-320),
)
const p264Nine = await p264Why({ limit: 9 })
ok(
  p264Nine.ok && p264Overlaps(p264Nine.text) === 9 && !p264Nine.text.includes('最多检查、显示前'),
  'P264b why limit:9 要列 9 条，不再静默压到 8',
  p264Nine.text.slice(-320),
)
const p264Twenty = await p264Why({ limit: 20 })
ok(
  p264Twenty.ok && p264Overlaps(p264Twenty.text) === 10 && !p264Twenty.text.includes('最多检查、显示前'),
  'P264c why limit:20 有几条列几条（这里 10 条），不被隐藏的 8 条上限截断',
  p264Twenty.text.slice(-320),
)
const p264Huge = await p264Why({ limit: 500 })
ok(
  p264Huge.ok && p264Overlaps(p264Huge.text) === 10 && p264Huge.text.includes('最多检查、显示前 120 条') &&
    p264Huge.text.includes('你要的是 500 条') && p264Huge.text.includes('按 120 条的上限来'),
  'P264d why limit:500 要说明最多检查/显示前 120 条，不许沉默',
  p264Huge.text.slice(-360),
)
const p264Default = await p264Why()
ok(
  p264Default.ok && p264Overlaps(p264Default.text) === 3 && !p264Default.text.includes('最多检查、显示前') &&
    !p264Default.text.includes('limit 给的是'),
  'P264e why 不给 limit 正对照：仍按默认 3 条，不添上限说明',
  p264Default.text.slice(-280),
)

// [local-patch 2026-12-15 P284] why 的前缀歧义列表最多列 6 条，超出的没交代。
const Meow = await import(pathToFileURL(at('vendor', 'meow-memory', 'lib', 'index.js')).href)
const p284Db = Meow.getDb(ws, '.dsh-meow')
for (let i = 1; i <= 8; i += 1) {
  p284Db.insert({ id: `p284a00${i}`, level: 'fact', content: `P284 前缀歧义 ${i}`, importance: 2 })
}
for (let i = 1; i <= 6; i += 1) {
  p284Db.insert({ id: `p284b00${i}`, level: 'fact', content: `P284 前缀正对照 ${i}`, importance: 2 })
}
const p284Eight = await call('memory_admin', { action: 'why', id: 'p284a' })
ok(
  p284Eight.ok && p284Eight.text.includes('命中了 8 条') && p284Eight.text.includes('fact p284a001') &&
    p284Eight.text.includes('fact p284a006') && p284Eight.text.includes('…还有 2 条没列（共 8 条）') &&
    !p284Eight.text.includes('p284a007'),
  'P284a why 前缀命中 8 条：列前 6 条并说明还有 2 条没列',
  p284Eight.text.slice(0, 260),
)
const p284Six = await call('memory_admin', { action: 'why', id: 'p284b' })
ok(
  p284Six.ok && p284Six.text.includes('命中了 6 条') && p284Six.text.includes('fact p284b006') &&
    !p284Six.text.includes('没列'),
  'P284b why 前缀命中 6 条正对照：不出现余量句',
  p284Six.text.slice(0, 260),
)

// [local-patch 2026-12-15 P301] 同题冲突比较项目时拿整串等值，多项目「a,b」与单项目「a」不算同项目。
const p301Base = 'P301 潮汐观测记录：鲸鱼迁徙与海流温度变化，长期追踪珊瑚礁生长周期和鱼群活动规律。'
const p301Rows = [
  ['p301a001', 'p301pA,p301pB', '多项目目标'],
  ['p301a002', 'p301pA', '只归A'],
  ['p301a003', ' p301pB , p301pC ', '带空格的B和C'],
  ['p301a004', 'p301pD', '只归D'],
  ['p301a005', '', '全局目标'],
  ['p301a006', 'p301pE, p301pD', 'E和D'],
  ['p301a007', '   ', '空白项目'],
  ['p301a008', 'p301pA', '只归A甲'],
]
for (const [id, project, tail] of p301Rows) {
  p284Db.insert({ id, level: 'fact', content: `${p301Base} ${tail}`, project, importance: 2 })
}
const p301a = await call('memory_admin', { action: 'why', id: 'p301a001', limit: 20 })
ok(
  p301a.ok && p301a.text.includes('p301a002') && p301a.text.includes('p301a003') && p301a.text.includes('p301a008') &&
    !p301a.text.includes('p301a004') && !p301a.text.includes('p301a006') && !p301a.text.includes('p301a007') &&
    !p301a.text.includes('没有发现同题冲突'),
  'P301a why 多项目目标应认共享 A 或 B 的同项目条目',
  p301a.text.slice(-320),
)
const p301b = await call('memory_admin', { action: 'why', id: 'p301a004', limit: 20 })
ok(
  p301b.ok && p301b.text.includes('p301a006') && !p301b.text.includes('p301a002') && !p301b.text.includes('p301a003') &&
    !p301b.text.includes('没有发现同题冲突'),
  'P301b why 单项目 D 应认「E,D」里的 D',
  p301b.text.slice(-320),
)
const p301c = await call('memory_admin', { action: 'why', id: 'p301a005', limit: 20 })
ok(
  p301c.ok && p301c.text.includes('p301a007') && !p301c.text.includes('p301a002') && !p301c.text.includes('没有发现同题冲突'),
  'P301c why 全局条目仍与空白项目算同项目（旧口径正对照）',
  p301c.text.slice(-320),
)
const p301d = await call('memory_admin', { action: 'why', id: 'p301a008', limit: 20 })
ok(
  p301d.ok && p301d.text.includes('p301a002') && !p301d.text.includes('没有发现同题冲突'),
  'P301d why 字面相同项目仍命中（旧口径正对照）',
  p301d.text.slice(-320),
)

// [local-patch 2026-12-16 P344] why 的同题冲突比较项目时只认字面成员：global 与 全局 互不相认，
// 自定义 project.global 标记也不进同一个全局口径；普通项目与空白归属的既有判据保持不动。
const p344Base = 'P344 海雾观测记录：潮位、盐度和浮游生物密度每天同一时刻采样，异常值写进航海日志。'
const p344Rows = [
  ['p344g001', 'global', '英文全局'],
  ['p344g002', '全局', '中文全局'],
  ['p344g003', 'Alpha', '普通项目'],
  ['p344m001', 'Alpha,global', '带全球标记的甲'],
  ['p344m002', 'Alpha', '甲项目'],
  ['p344m003', 'Beta', '乙项目'],
]
for (const [id, project, tail] of p344Rows) {
  p284Db.insert({ id, level: 'fact', content: `${p344Base} ${tail}`, project, importance: 2 })
}
const p344a = await call('memory_admin', { action: 'why', id: 'p344g001', limit: 20 })
ok(
  p344a.ok && p344a.text.includes('p344g002') && !p344a.text.includes('p344g003') && !p344a.text.includes('没有发现同题冲突'),
  'P344a why global 与 全局 是同一个全局口径（不混普通项目）',
  p344a.text.slice(-320),
)
const p344b = await call('memory_admin', { action: 'why', id: 'p344g002', limit: 20 })
ok(
  p344b.ok && p344b.text.includes('p344g001') && !p344b.text.includes('p344g003') && !p344b.text.includes('没有发现同题冲突'),
  'P344b why 反向：全局 也能看到 global 的同题条目',
  p344b.text.slice(-320),
)
const p344c = await call('memory_admin', { action: 'why', id: 'p344m001', limit: 20 })
ok(
  p344c.ok && p344c.text.includes('p344m002') && !p344c.text.includes('p344g002') && !p344c.text.includes('p344m003'),
  'P344c why 夹带全局标记的多项目仍按共享普通项目匹配，不并入纯全局',
  p344c.text.slice(-320),
)
mkdirSync(join(home, 'prompts', 'p344'), { recursive: true })
writeFileSync(
  join(home, 'prompts', 'p344', 'labels.md'),
  readFileSync(at('vendor', 'meow-memory', 'lib', 'prompts', 'zh', 'labels.md'), 'utf8').replace('- project.global: 全局', '- project.global: 全齐'),
)
const p344OldLang = typeof Meow.getPromptLang === 'function' ? Meow.getPromptLang() : null
try {
  Meow.setPromptLang('p344')
  p284Db.insert({ id: 'p344c001', level: 'fact', content: `${p344Base} 自定义全局`, project: '全齐', importance: 2 })
  const p344d = await call('memory_admin', { action: 'why', id: 'p344c001', limit: 20 })
  ok(
    p344d.ok && p344d.text.includes('p344g001') && p344d.text.includes('p344g002') && !p344d.text.includes('p344g003'),
    'P344d why 自定义全局标记 全齐 与 global/全局 同口径，不含 Alpha',
    p344d.text.slice(-320),
  )
} finally {
  if (p344OldLang !== null) Meow.setPromptLang(p344OldLang)
}

// [local-patch 2026-12-16 P352] why 的 sameProject 在夹带全局标记的混合项目之间拿拆出的「全局」
// 当共享项目（Alpha,全局 对 Beta,全局），把不相干项目错配成同题冲突。
const p352Base = 'P352 极地冰盖观测记录：风速、气温与海冰厚度每天固定时刻测量，异常数据记入航海日志。'
const p352Rows = [
  ['p352a001', 'Alpha,全局', '甲全局'],
  ['p352a002', 'Beta,全局', '乙全局'],
  ['p352b001', 'Alpha,global', '甲英文全局'],
  ['p352b002', 'Beta,global', '乙英文全局'],
  ['p352c001', 'Gamma,全局', '丙全局'],
  ['p352c002', 'Gamma,global', '丙英文全局'],
]
for (const [id, project, tail] of p352Rows) {
  p284Db.insert({ id, level: 'fact', content: `${p352Base} ${tail}`, project, importance: 2 })
}
const p352a = await call('memory_admin', { action: 'why', id: 'p352a001', limit: 20 })
ok(
  p352a.ok && p352a.text.includes('p352b001') && !p352a.text.includes('p352a002') && !p352a.text.includes('p352b002'),
  'P352a why 混合项目 Alpha,全局 不因共有的全局标记连到 Beta,全局，但共享 Alpha 仍相连',
  p352a.text.slice(-320),
)
const p352b = await call('memory_admin', { action: 'why', id: 'p352b001', limit: 20 })
ok(
  p352b.ok && p352b.text.includes('p352a001') && !p352b.text.includes('p352a002') && !p352b.text.includes('p352b002'),
  'P352b why 混合项目 Alpha,global 不因共有的 global 标记连到 Beta,global，但共享 Alpha 仍相连',
  p352b.text.slice(-320),
)
const p352c = await call('memory_admin', { action: 'why', id: 'p352c001', limit: 20 })
ok(
  p352c.ok && p352c.text.includes('p352c002') && !p352c.text.includes('p352a002'),
  'P352c why 共享真实项目 Gamma 的两种全局别名混排仍能互认（正对照）',
  p352c.text.slice(-320),
)
let p352dPass = false
let p352dDetail = ''
try {
  Meow.setPromptLang('p344')
  p284Db.insert({ id: 'p352d001', level: 'fact', content: `${p352Base} 丁自定义全局`, project: 'Delta,全齐', importance: 2 })
  p284Db.insert({ id: 'p352d002', level: 'fact', content: `${p352Base} 乙自定义全局`, project: 'Beta,全齐', importance: 2 })
  const p352d = await call('memory_admin', { action: 'why', id: 'p352d001', limit: 20 })
  p352dPass = p352d.ok && !p352d.text.includes('p352d002')
  p352dDetail = p352d.text.slice(-320)
} finally {
  if (p344OldLang !== null) Meow.setPromptLang(p344OldLang)
}
ok(p352dPass, 'P352d why 自定义全局标记 全齐 的混合项目也不把全局词当共享项目', p352dDetail)

// [local-patch 2026-12-16 P357] why 回执里的短 id 曾一律切前 8 位；同前缀记忆会印出两个相同标签，
// 冲突列表让人照抄去 memory_update 更会撞歧义拒绝。改用全库最短唯一前缀。
const p357Base = 'P357 灯塔值守记录：每晚检查灯器和电池，雾天加测能见度，把故障写进值班簿。'
const p357A = `0mp357aa-${'1'.repeat(27)}`
const p357B = `0mp357aa-${'2'.repeat(27)}`
p284Db.insert({ id: p357A, level: 'fact', content: `${p357Base} 甲值守`, project: 'p357', importance: 2 })
p284Db.insert({ id: p357B, level: 'fact', content: `${p357Base} 乙值守`, project: 'p357', importance: 2 })
const p357a = await call('memory_admin', { action: 'why', id: '0mp357aa' })
ok(
  p357a.ok && p357a.text.includes('fact 0mp357aa-1') && p357a.text.includes('fact 0mp357aa-2') &&
    !p357a.text.includes('fact 0mp357aa、'),
  'P357a why 前缀命中同前缀两条时，歧义列表给出各自唯一前缀而不是两个相同的 8 位标签',
  p357a.text.slice(0, 360),
)
const p357b = await call('memory_admin', { action: 'why', id: p357A, limit: 20 })
ok(
  p357b.ok && p357b.text.includes('## 为什么是这条：0mp357aa-1') && p357b.text.includes('- 0mp357aa-2「') &&
    !p357b.text.includes('- 0mp357aa「'),
  'P357b why 的标题与同题冲突列表使用唯一短 id，冲突条目不会和标题撞同一个 8 位前缀',
  `${p357b.text.slice(0, 200)} ... ${p357b.text.slice(-260)}`,
)
const p357c = await call('memory_admin', { action: 'why', id: '0mp357aa-1', limit: 20 })
ok(
  p357c.ok && p357c.text.includes('## 为什么是这条：0mp357aa-1') && p357c.text.includes('- 0mp357aa-2「'),
  'P357c why 接受回执里列出的唯一前缀并定位到唯一一条（照抄能执行的闭环）',
  p357c.text.slice(0, 260),
)

// [local-patch 2026-12-16 P417] compare 是 why 的额外对比项，以前走 scored.find / findByIdAll().find 直接取第一条：
// 短前缀撞两条时替人挑一条、compare 写主条目自己时把自己列成冲突、compare 根本不存在时又一声不吭。
const p417Base = 'P417 灯塔值守对比：每晚检查灯器和电池，雾天加测能见度，把故障写进值班簿。'
const p417Main = `0mp417aa-${'1'.repeat(27)}`
const p417A = `0mp417aa-${'2'.repeat(27)}`
const p417B = `0mp417aa-${'3'.repeat(27)}`
p284Db.insert({ id: p417Main, level: 'fact', content: `${p417Base} 主条目`, project: 'p417', importance: 2 })
p284Db.insert({ id: p417A, level: 'fact', content: `${p417Base} 甲对比`, project: 'p417', importance: 2 })
p284Db.insert({ id: p417B, level: 'fact', content: `${p417Base} 乙对比`, project: 'p417', importance: 2 })
const p417a = await call('memory_admin', { action: 'why', id: p417Main, compare: '0mp417aa', limit: 20 })
ok(
  p417a.ok && p417a.text.includes('对比项「0mp417aa」命中了 3 条') &&
    p417a.text.includes('fact 0mp417aa-1') && p417a.text.includes('fact 0mp417aa-2') && p417a.text.includes('fact 0mp417aa-3') &&
    !p417a.text.includes('你点名要对比的这条'),
  'P417a compare 短前缀命中三条时列出来而不替人挑一条',
  p417a.text.slice(-520),
)
const p417b = await call('memory_admin', { action: 'why', id: p417Main, compare: p417Main, limit: 20 })
ok(
  p417b.ok && p417b.text.includes('对比项就是这条本身') && !p417b.text.includes(`- 0mp417aa-1「${p417Base} 主条目`),
  'P417b compare 写主条目自己时不把同一条记忆列成冲突',
  p417b.text.slice(-520),
)
const p417c = await call('memory_admin', { action: 'why', id: p417Main, compare: 'p417no-such-id', limit: 20 })
ok(
  p417c.ok && p417c.text.includes('对比项「p417no-such-id」没找到'),
  'P417c compare 查不到时明说，不当作没传过',
  p417c.text.slice(-520),
)
const p417d = await call('memory_admin', { action: 'why', id: p417Main, compare: p417B, limit: 20 })
ok(
  p417d.ok && p417d.text.includes('- 0mp417aa-3「'),
  'P417d compare 给完整 id 时仍能把点名条目并排摆出（正对照）',
  p417d.text.slice(-520),
)

// [local-patch 2026-12-15 P271] limitOf 曾把纯空白当 Number("   ")=0，回执还说「是你要求不列」。
const { limitOf } = await import(pathToFileURL(at('lib', 'macro', 'panel.js')).href)
const p271Blank = limitOf({ defaultLimit: 5 }, { limit: '   ' })
ok(
  p271Blank.value === 5 && p271Blank.note === '',
  'P271a limitOf 纯空白按没给，回默认 5 不说话',
  JSON.stringify(p271Blank),
)
const p271Zero = limitOf({ defaultLimit: 5 }, { limit: 0 })
ok(
  p271Zero.value === 0 && p271Zero.note.includes('limit 给的是 0'),
  'P271b limitOf limit:0 仍照办并说明（正对照）',
  JSON.stringify(p271Zero),
)

// [local-patch 2026-12-15 P278] budgetOf 曾把小数预算静默 Math.floor（80.9→80、20000.9→20000），
// 还把 20001.5 的原始值报成取整后的 20001；read/search 都拿着这个值做事。
const { budgetOf } = await import(pathToFileURL(at('lib', 'macro', 'tokencost.js')).href)
const p278a = budgetOf(80.9)
ok(
  p278a.value === 80 && p278a.note.includes('budget 给的是「80.9」') &&
    p278a.note.includes('token 数只认整数') && p278a.note.includes('按 80 token 算'),
  'P278a budgetOf 80.9 要按 80 算并说明小数被抹掉', JSON.stringify(p278a),
)
const p278b = budgetOf(400)
ok(p278b.value === 400 && p278b.note === '', 'P278b budgetOf 400 正对照不加说明', JSON.stringify(p278b))
const p278c = budgetOf(20000.9)
ok(
  p278c.value === 20000 && p278c.note.includes('budget 给的是「20000.9」') &&
    p278c.note.includes('token 数只认整数') && p278c.note.includes('按 20000 token 算'),
  'P278c budgetOf 20000.9 要说明取整', JSON.stringify(p278c),
)
const p278d = budgetOf(20001.5)
ok(
  p278d.value === 20000 && p278d.note.includes('budget 给的是「20001.5」') &&
    p278d.note.includes('超出上界 20000') && p278d.note.includes('按 20000 token 算'),
  'P278d budgetOf 20001.5 既报原值又说明超上界', JSON.stringify(p278d),
)
const p278e = budgetOf(20.5)
ok(
  p278e.value === null && p278e.note.includes('最小可用预算 80'),
  'P278e budgetOf 20.5 仍按太小处理（正对照）', JSON.stringify(p278e),
)
const p278Seed = await call('memory_remember', {
  content: 'P278 长正文预算小数测试：' + '鲸鱼在深海里慢慢游过珊瑚与海草，尾鳍划开一层又一层水光。'.repeat(5),
  level: 'fact', project: 'shape278', keywords: ['p278budget', '鲸鱼', '深海'], importance: 2,
})
const p278Id = /id=([0-9a-z-]+)/.exec(p278Seed.text)?.[1] ?? ''
const p278Read = await call('memory_read', { id: p278Id, neighbors: 0, budget: 80.9 })
ok(
  p278Read.ok && p278Read.text.includes('budget 给的是「80.9」') &&
    p278Read.text.includes('按 80 token 算') && p278Read.text.includes('预算 80 token'),
  'P278f memory_read budget:80.9 要把取整说明带进回执', p278Read.text.slice(-420),
)
const p278Str = budgetOf('120.5')
ok(
  p278Str.value === 120 && p278Str.note.includes('budget 给的是「120.5」') &&
    p278Str.note.includes('按 120 token 算'),
  'P278g budgetOf "120.5" 数字字符串同样说明取整', JSON.stringify(p278Str),
)

// [local-patch 2026-12-15 P279] context 同时带小数又越界时，旧说明只提「零头不算」，
// 会让 4.5→3 看起来像丢零头得到的 4；-0.5 也只说零头、不说负数。
const p279Search = (context) => call('memory_search', {
  query: 'P278 长正文预算小数测试', mode: 'local', context, k: 3,
})
const p279a = await p279Search(4.5)
ok(
  p279a.ok && p279a.text.includes('context 给的是「4.5」') && p279a.text.includes('只认整数') &&
    p279a.text.includes('最多铺 3 条') && p279a.text.includes('按 3 条算') && !p279a.text.includes('按 4 条算'),
  'P279a context:4.5 要同时说明取整与封顶 3 条', p279a.text.slice(-560),
)
const p279b = await p279Search(-0.5)
ok(
  p279b.ok && p279b.text.includes('context 给的是「-0.5」') && p279b.text.includes('是负数') &&
    p279b.text.includes('只认整数') && p279b.text.includes('按 0 条算'),
  'P279b context:-0.5 要同时说明负数与取整', p279b.text.slice(-560),
)
const p279c = await p279Search(2.5)
ok(
  p279c.ok && p279c.text.includes('邻居只能整条数') && p279c.text.includes('按 2 条算（零头不算）') &&
    !p279c.text.includes('最多铺'),
  'P279c context:2.5 原有单条件说明不变（正对照）', p279c.text.slice(-560),
)
const p279d = await p279Search(5)
ok(
  p279d.ok && p279d.text.includes('最多铺 3 条') && p279d.text.includes('按 3 条算') &&
    !p279d.text.includes('只认整数'),
  'P279d context:5 原有封顶说明不变（正对照）', p279d.text.slice(-560),
)
const p279e = await p279Search(0)
ok(
  p279e.ok && !p279e.text.includes('context 给的是'),
  'P279e context:0 不许多嘴（正对照）', p279e.text.slice(-560),
)

// [local-patch 2026-12-15 P297] normalizeBoolArgs 把坏值静默 slice 到 24 字再引用，
// 长串看起来像原样给的值、也不说总长。
const p297Long = 'x'.repeat(60)
const p297a = await call('memory_search', { query: 'p241bool', expand: p297Long })
ok(
  p297a.ok &&
    p297a.text.includes(`expand 给的是「${'x'.repeat(24)}…（共 60 字）」`) &&
    p297a.text.includes('按默认处理'),
  'P297a 超长坏布尔值要保留前 24 字、加省略号并报总字数', p297a.text.slice(-360),
)
const p297b = await call('memory_search', { query: 'p241bool', rrf: `false${' '.repeat(40)}` })
ok(
  p297b.ok && p297b.text.includes('rrf 给的是「false」，按 false 处理了') && !p297b.text.includes('共 45 字'),
  'P297b 尾部空格 trim 后仍是明确词（正对照）', p297b.text.slice(-300),
)
const p297c = await call('memory_search', { query: 'p241bool', abstract: 'x'.repeat(24) })
ok(
  p297c.ok && p297c.text.includes(`abstract 给的是「${'x'.repeat(24)}」，不是 true/false`) && !p297c.text.includes('…（共'),
  'P297c 恰好 24 字不加余量说明（正对照）', p297c.text.slice(-360),
)

// [local-patch 2026-12-15 P311] 连线失败转述星图原话时静默截断（200 / 120 字），没有省略号与总长。
const p311Dir = mkdtempSync(join(tmpdir(), 'p311-link-'))
const p311Run = async (rawText) => {
  const flow = {
    meowDir: p311Dir,
    linkCallMs: 1000,
    resolveIdDetail: async (id) => ({ kind: 'ok', id: String(id) }),
    flushLinks: async () => {},
    tryCall: async (name) => ({ entry: { tool: name }, text: rawText }),
  }
  const link = createLink({ flow, meowDir: p311Dir })
  return String(await link.execute({ action: 'link', a: 'aaaa', b: 'bbbb' }, exec))
}
const p311SelfWhy = `不能把一条记忆和它自己配成一对：aaaa / aaaa${'自'.repeat(240)}`
const p311Self = await p311Run(`nebula_link 没做成：${p311SelfWhy}`)
ok(
  p311Self.includes(`…（共 ${p311SelfWhy.length} 字）`) && !p311Self.includes('自'.repeat(201)),
  'P311a 自连失败带长原话要加省略号并报总长', p311Self.slice(0, 280),
)
const p311Why = `星图内部错误：${'错'.repeat(180)}`
const p311Other = await p311Run(`nebula_link 没做成：${p311Why}`)
ok(
  p311Other.includes(`…（共 ${p311Why.length} 字）`) && p311Other.includes('连线暂时没落图') && !p311Other.includes('错'.repeat(121)),
  'P311b 其它连线失败带长原话要加省略号并报总长', p311Other.slice(0, 280),
)

// [local-patch 2026-12-15 P312] resolveIdDetail 把 memory_read 的失败原因静默截到 120 字。
const { createLinkFlow } = await import(pathToFileURL(at('lib', 'macro', 'linkflow.js')).href)
const p312Why = `memory_read 失败得很长：${'故'.repeat(200)}`
const p312Flow = createLinkFlow({
  bridge: {
    call: async () => ({ entry: {}, value: undefined, text: '' }),
    tryCall: async () => ({ entry: { tool: 'memory_read' }, value: undefined, text: `未完成：${p312Why}` }),
  },
})
const p312Short = await p312Flow.resolveIdDetail('0mabc', exec)
ok(
  p312Short.kind === 'unavailable' && p312Short.note.includes(`…（共 ${p312Why.length} 字）`),
  'P312a 短 id 查读失败的长原因要带省略号并报总长', p312Short.note.slice(0, 260),
)
const p312Full = await p312Flow.resolveIdDetail('f'.repeat(40), exec, { fresh: true })
ok(
  p312Full.kind === 'ok' && p312Full.degraded === true && p312Full.note.includes(`…（共 ${p312Why.length} 字）`),
  'P312b 完整 id 降级回执里的长原因也要带省略号并报总长', String(p312Full.note).slice(0, 260),
)

// [local-patch 2026-12-15 P314] mute 批量失败清单把单跳星图原话静默截到 70 字。
const p314Dir = mkdtempSync(join(tmpdir(), 'p314-link-'))
const p314Why = `星图失败：${'错'.repeat(180)}`
const p314Line = `nebula_link 没做成：${p314Why}`
const p314Flow = {
  meowDir: p314Dir,
  linkCallMs: 1000,
  resolveIdDetail: async (id) => ({ kind: 'ok', id: String(id) }),
  flushLinks: async () => {},
  tryCall: async (name) => ({ entry: { tool: name }, text: p314Line }),
}
const p314Link = createLink({ flow: p314Flow, meowDir: p314Dir })
const p314Long = String(await p314Link.execute({ action: 'mute', pairs: [['aaaa', 'bbbb'], ['cccc', 'dddd']] }, exec))
ok(
  p314Long.includes(`${p314Line.slice(0, 70)}…（共 ${p314Line.length} 字）`) && !p314Long.includes('错'.repeat(111)),
  'P314a mute 批量失败清单的超长原话要带省略号并报总长', p314Long.slice(0, 300),
)
const p314ShortLine = 'nebula_link 没做成：短错'
const p314ShortFlow = { ...p314Flow, tryCall: async (name) => ({ entry: { tool: name }, text: p314ShortLine }) }
const p314ShortLink = createLink({ flow: p314ShortFlow, meowDir: mkdtempSync(join(tmpdir(), 'p314-link-')) })
const p314Short = String(await p314ShortLink.execute({ action: 'mute', pairs: [['aaaa', 'bbbb'], ['cccc', 'dddd']] }, exec))
ok(
  p314Short.includes(p314ShortLine) && !p314Short.includes('字）'),
  'P314b mute 批量失败的短原话原样引用、不加省略说明', p314Short.slice(0, 260),
)

// [local-patch 2026-12-16 P345] 全局标记不是项目名：多项目字段里夹带的 全局/global/自定义标记也要滤掉。
mkdirSync(join(home, 'prompts', 'p345'), { recursive: true })
writeFileSync(
  join(home, 'prompts', 'p345', 'labels.md'),
  readFileSync(at('vendor', 'meow-memory', 'lib', 'prompts', 'zh', 'labels.md'), 'utf8').replace('- project.global: 全局', '- project.global: 全齐'),
)
const p345OldLang = typeof Meow.getPromptLang === 'function' ? Meow.getPromptLang() : null
Meow.setPromptLang('p345')
const p345List = Meow.projectList('Alpha, 全局, global, GLOBAL, 全齐, , Beta, 全局,Gamma')
ok(
  JSON.stringify(p345List) === JSON.stringify(['Alpha', 'Beta', 'Gamma']),
  'P345a projectList 拆出的全局别名不当作项目名', JSON.stringify(p345List),
)
const p345Label = Meow.projectLabel('Alpha,全局')
const p345Pure = Meow.projectLabel('全齐')
ok(
  p345Label === 'Alpha' && p345Pure === '全齐',
  'P345b projectLabel 混合字段只印真实项目，纯全局仍印全局标记',
  `${JSON.stringify(p345Label)} / ${JSON.stringify(p345Pure)}`,
)
const p345Covers = [Meow.projectCovers('Alpha,全局', 'Alpha'), Meow.projectCovers('Alpha,全局', '全局'), Meow.projectCovers('Beta,全齐', '全齐')]
ok(
  JSON.stringify(p345Covers) === JSON.stringify([true, false, false]),
  'P345c projectCovers 不把混合字段里的全局标记当成可筛项目名', JSON.stringify(p345Covers),
)
const p345Ws = mkdtempSync(join(tmpdir(), 'p345-project-names-'))
const p345Db = Meow.getDb(p345Ws, '.dsh-meow')
p345Db.insert({ id: 'p345a001', level: 'fact', content: 'P345 混合全局', project: 'Alpha,全局', importance: 2 })
p345Db.insert({ id: 'p345b001', level: 'fact', content: 'P345 混合英文全局', project: 'Gamma,global', importance: 2 })
p345Db.insert({ id: 'p345c001', level: 'fact', content: 'P345 混合自定义全局', project: 'Delta,全齐', importance: 2 })
p345Db.insert({ id: 'p345d001', level: 'fact', content: 'P345 普通项目', project: 'Beta', importance: 2 })
const p345Names = p345Db.listProjectNames()
ok(
  p345Names.includes('Alpha') && p345Names.includes('Beta') && p345Names.includes('Delta') && p345Names.includes('Gamma')
  && !p345Names.includes('全局') && !p345Names.includes('global') && !p345Names.includes('全齐'),
  'P345d db.listProjectNames 不把混合字段里的全局标记列进项目目录',
  JSON.stringify(p345Names),
)
if (p345OldLang !== null) Meow.setPromptLang(p345OldLang)

// [local-patch 2026-12-16 P364] memory_link 碰到已归档/已删除条目时只印 8 位 sid，
// 下文却让人拿它去 memory_update 把 status 改回 active；同前缀撞车时照抄会命中多条。
const p364Dir = '.dsh-meow-p364'
const p364Db = Meow.getDb(ws, p364Dir)
const p364A = `0mp364aa-${'1'.repeat(27)}`
const p364B = `0mp364aa-${'2'.repeat(27)}`
const p364ShortA = p364A.slice(0, 10)
p364Db.insert({ id: p364A, level: 'fact', content: 'P364 已归档条目。', importance: 2, status: 'archived' })
p364Db.insert({ id: p364B, level: 'fact', content: 'P364 活跃条目。', importance: 2 })
const p364Exec = { agent: { session: { header: { cwd: ws } } } }
const p364Flow = {
  meowDir: p364Dir,
  linkCallMs: 1000,
  resolveIdDetail: async (id) => (id === 'goneA' ? { kind: 'gone', id: p364A, status: 'archived' } : { kind: 'ok', id: p364B }),
  flushLinks: async () => {},
  tryCall: async () => ({}),
}
const p364Link = createLink({ flow: p364Flow, meowDir: p364Dir })
const p364Path = String(await p364Link.execute({ action: 'path', a: 'goneA', b: p364B }, p364Exec))
ok(
  p364Path.includes(`路径不存在：${p364ShortA} 这条记忆已归档`) && !p364Path.includes('路径不存在：0mp364aa '),
  'P364a link path 遇到已归档条目时给出唯一短 id，照抄 memory_update 不会撞歧义',
  p364Path.slice(0, 200),
)
const p364Mute = String(await p364Link.execute({ action: 'mute', a: 'goneA', b: p364B }, p364Exec))
ok(
  p364Mute.includes(`（${p364ShortA}）`) && !p364Mute.includes('（0mp364aa）'),
  'P364b link mute 遇到已归档条目时提示里的 id 也使用唯一短 id',
  p364Mute.slice(0, 200),
)

// [local-patch 2026-12-16 P420] snapshot 的 apply 形状校验排在 takeSnapshot 之后：
// 含糊的 apply 被拒绝时，库里已经多了一份快照、旧快照也可能已被轮转删掉。
const { listSnapshots } = await import(pathToFileURL(at('lib', 'macro', 'snapshot.js')).href)
const p420Before = listSnapshots(ws).length
const p420Bad = await call('memory_admin', { action: 'snapshot', apply: 'maybe' })
const p420After = listSnapshots(ws).length
ok(
  !p420Bad.ok && p420Bad.text.includes('apply 要给成布尔值'),
  'P420a snapshot 的 apply 含糊值仍按形状错误拒绝',
  p420Bad.text.slice(0, 220),
)
ok(
  p420After === p420Before,
  'P420b apply 被拒绝之前不许先存快照（多出来的快照会挤掉旧快照）',
  `snapshots ${p420Before} -> ${p420After}`,
)
const p420Good = await call('memory_admin', { action: 'snapshot', apply: false })
const p420GoodAfter = listSnapshots(ws).length
ok(
  p420Good.ok && p420GoodAfter === p420Before + 1,
  'P420c 合法的 snapshot 调用仍会落一份快照（正对照）',
  `ok=${p420Good.ok} snapshots ${p420Before} -> ${p420GoodAfter}`,
)

// [local-patch 2026-12-20 P721] 用户可见的诊断与项目名上限按码点算，不按 UTF-16 码元。
const p721Lone = (s) => /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s)
const p721Face = '😀'
const p721Bool = p721Face.repeat(30)
const p721SearchText = await call('memory_search', { query: 'p241bool', expand: p721Bool })
ok(
  p721SearchText.ok &&
    p721SearchText.text.includes(`expand 给的是「${p721Face.repeat(24)}…（共 30 字）」`) &&
    !p721Lone(p721SearchText.text),
  'P721a 坏布尔值引用按码点截 24 字并准确报 30，不留孤立代理',
  p721SearchText.text.slice(-360),
)

const { rerankDegradeNote } = await import(pathToFileURL(at('lib', 'macro', 'defs', 'search.js')).href)
const p721Err = `甲${p721Face.repeat(160)}`
const p721Rerank = rerankDegradeNote(() => ({ enabled: true, engineError: p721Err }), 'p721')
ok(
  p721Rerank.includes(`${Array.from(p721Err).slice(0, 160).join('')}…（共 161 字）`) &&
    !p721Lone(p721Rerank),
  'P721b 重排降级错误引用按码点截 160 字并准确报 161，不留孤立代理',
  p721Rerank.slice(0, 260),
)

const p721Why = `甲${p721Face.repeat(140)}`
const p721WhyText = Array.from(p721Why)
const p721Link = await p311Run(`nebula_link 没做成：${p721Why}`)
ok(
  p721Link.includes(`${p721WhyText.slice(0, 120).join('')}…（共 141 字）`) &&
    p721Link.includes('连线暂时没落图') &&
    !p721Lone(p721Link),
  'P721c 连线失败原话按码点截 120 字并准确报 141，不留孤立代理',
  p721Link.slice(0, 280),
)

const p721Flow = createLinkFlow({
  bridge: {
    call: async () => ({ entry: {}, value: undefined, text: '' }),
    tryCall: async () => ({ entry: { tool: 'memory_read' }, value: undefined, text: `未完成：${p721Why}` }),
  },
})
const p721Resolved = await p721Flow.resolveIdDetail('0mabc', exec)
ok(
  p721Resolved.kind === 'unavailable' &&
    p721Resolved.note.includes(`${p721WhyText.slice(0, 120).join('')}…（共 141 字）`) &&
    !p721Lone(p721Resolved.note),
  'P721d 查读失败原因按码点截 120 字并准确报 141，不留孤立代理',
  String(p721Resolved.note).slice(0, 260),
)

const p721Line = `nebula_link 没做成：${p721Why}`
const p721LineText = Array.from(p721Line)
const p721MuteFlow = { ...p314Flow, tryCall: async (name) => ({ entry: { tool: name }, text: p721Line }) }
const p721MuteDir = mkdtempSync(join(tmpdir(), 'p721-link-'))
let p721Mute = ''
try {
  const p721MuteLink = createLink({ flow: p721MuteFlow, meowDir: p721MuteDir })
  p721Mute = String(await p721MuteLink.execute({ action: 'mute', pairs: [['aaaa', 'bbbb'], ['cccc', 'dddd']] }, exec))
} finally {
  rmSync(p721MuteDir, { recursive: true, force: true })
}
ok(
  p721Mute.includes(`${p721LineText.slice(0, 70).join('')}…（共 ${p721LineText.length} 字）`) && !p721Lone(p721Mute),
  'P721e 批量屏蔽失败清单按码点截 70 字并准确报总字数，不留孤立代理',
  p721Mute.slice(0, 300),
)

const p721AdminOk = await call('memory_admin', { action: 'dream', project: p721Face.repeat(41) })
ok(
  p721AdminOk.ok && !p721AdminOk.text.includes('80 字以内') && !p721Lone(p721AdminOk.text),
  'P721f 41 个 emoji 的合法项目名没有超过 80 字，dream 正常按项目筛',
  p721AdminOk.text.slice(0, 260),
)
const p721AdminLong = await call('memory_admin', { action: 'dream', project: p721Face.repeat(81) })
ok(
  !p721AdminLong.ok &&
    p721AdminLong.text.includes('80 字以内') &&
    p721AdminLong.text.includes(`给的是「${p721Face.repeat(40)}…」`) &&
    !p721Lone(p721AdminLong.text),
  'P721g 81 个 emoji 才超过 80 字；拒绝时清晰引用前 40 字且不留孤立代理',
  p721AdminLong.text.slice(0, 260),
)

const failed = results.filter((one) => !one.cond)
for (const one of results) console.log(`${one.cond ? 'PASS' : 'FAIL'} ${one.name}${one.cond || one.extra === '' ? '' : `  <-- ${one.extra}`}`)
if (failed.length > 0) {
  console.log(`\nFAILURES: ${failed.length}`)
  process.exit(1)
}
console.log(`\nALL PASS — ${results.length} passed`)
