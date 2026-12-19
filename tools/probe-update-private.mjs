import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { at } from './_root.mjs'

// [local-patch 2026-12-13 P143] 被别人拒掉的 memory_update 不许留下任何铺垫：
// 不留底、不改 last_editor、不挂「改之前那一版留底了」。
const home = mkdtempSync(join(tmpdir(), 'p143-home-'))
process.env.DSH_HOME = home
const ws = mkdtempSync(join(tmpdir(), 'p143-ws-'))
const { createMacroEngine } = await import(pathToFileURL(at('lib', 'core', 'engine.js')).href)
const Meow = await import(pathToFileURL(at('vendor', 'meow-memory', 'lib', 'index.js')).href)

const eng = await createMacroEngine({ homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
await eng.trust(ws)
const A = { cwd: ws, agentId: 'A', sessionId: 'p143-a' }
const B = { cwd: ws, agentId: 'B', sessionId: 'p143-b' }
const text = (r) => String(r?.text ?? r ?? '')
const idOf = (r) => (/id=([0-9a-z-]+)/i.exec(text(r)) ?? [])[1] ?? ''
const db = Meow.getDb(ws, '.dsh-meow')
const revs = (id) => {
  try {
    return db.db.prepare('SELECT count(*) AS n FROM memory_revisions WHERE memory_id LIKE ?').get(`${id}%`)?.n ?? -1
  } catch {
    return -1
  }
}
const editor = (id) => {
  try {
    return String(db.db.prepare('SELECT last_editor FROM mem_owner WHERE id LIKE ?').get(`${id}%`)?.last_editor ?? '')
  } catch {
    return 'ERR'
  }
}
const results = []
const ok = (cond, name, extra = '') => results.push({ ok: Boolean(cond), name, extra })

const priv = idOf(await eng.call('memory_remember', {
  content: 'P143 甲：私密正文只该由写它的人改',
  project: 'p143', importance: 3, keywords: ['p143'], scope: 'private',
}, A))
ok(priv !== '', 'P143 前置：private 条目写得进库', priv)
ok(revs(priv) === 0 && editor(priv) === 'A', 'P143 前置：刚写进来时没有留底、编辑人是 A', `revs=${revs(priv)} editor=${editor(priv)}`)

const refused = text(await eng.call('memory_update', { id: priv, content: 'B 想整段换掉' }, B))
ok(refused.includes('private'), 'P143a 整段替换被拒时点明是别人的 private', refused.slice(0, 80))
ok(!refused.includes('留底'), 'P143b 被拒的更新不许说「留底了」', refused.slice(-80))
ok(!refused.includes('restore:1'), 'P143c 被拒的更新不许教人 restore:1', refused.slice(-80))
ok(revs(priv) === 0, 'P143d 被拒之后版本表里不该多出一行', `revs=${revs(priv)}`)
ok(editor(priv) === 'A', 'P143e 被拒之后 last_editor 仍是 A', `editor=${editor(priv)}`)

const patchRefused = text(await eng.call('memory_update', { id: priv, patch: [{ find: '私密', replace: '公开' }] }, B))
ok(patchRefused.includes('private') && patchRefused.includes('这次没改'), 'P143f 按句改同样被拒并说清没改', patchRefused.slice(0, 100))
ok(revs(priv) === 0 && editor(priv) === 'A', 'P143g 按句改被拒也不留底、不改归属', `revs=${revs(priv)} editor=${editor(priv)}`)

const own = text(await eng.call('memory_update', { id: priv, content: 'P143 甲：A 自己改过的正文' }, A))
ok(own.includes('已更新') && own.includes('留底了'), 'P143h 自己改自己时照旧留底并说出来', own.slice(0, 100))
ok(revs(priv) === 1 && editor(priv) === 'A', 'P143i 自己改完真的多了一版、编辑人还是 A', `revs=${revs(priv)} editor=${editor(priv)}`)

const shared = idOf(await eng.call('memory_remember', {
  content: 'P143 乙：共享条目谁都能改',
  project: 'p143', importance: 2, keywords: ['p143'], scope: 'workspace',
}, A))
const sharedEdit = text(await eng.call('memory_update', { id: shared, content: 'P143 乙：B 也能改共享条目' }, B))
ok(sharedEdit.includes('已更新'), 'P143j 共享条目别人照样改得动（正对照）', sharedEdit.slice(0, 80))
ok(editor(shared) === 'B', 'P143k 共享条目改完 last_editor 记成 B', `editor=${editor(shared)}`)

const scopeOf = (id) => db.db.prepare('SELECT scope FROM mem_owner WHERE id = ?').get(id)?.scope ?? ''
const oldP410 = idOf(await eng.call('memory_remember', {
  content: '版本 1.0.0：P410 旧版本正文',
  project: 'p410', importance: 2, keywords: ['p410'], scope: 'workspace',
}, A))
const updP410 = text(await eng.call('memory_update', {
  id: oldP410, content: '版本 1.1.0：P410 新版本正文', scope: 'private',
}, A))
const newP410 = db.db.prepare('SELECT id FROM fact WHERE content = ?').get('版本 1.1.0：P410 新版本正文')?.id ?? ''
ok(oldP410 !== '' && newP410 !== '' && newP410 !== oldP410 && updP410.includes('版本并存'), 'P410a 版本号变化确实另存新条（正对照）', updP410.slice(0, 140))
ok(scopeOf(newP410) === 'private', 'P410b scope=private 记在新版本上', `new=${newP410.slice(0, 8)} scope=${scopeOf(newP410) || '(无)'}`)
ok(scopeOf(oldP410) === 'workspace', 'P410c 没被覆盖的旧条保持原可见范围', `old=${oldP410.slice(0, 8)} scope=${scopeOf(oldP410) || '(无)'}`)
const readNewByB = text(await eng.call('memory_read', { id: newP410, neighbors: 0 }, B))
ok(!readNewByB.includes('P410 新版本正文'), 'P410d 新版本设 private 后别的 agent 读不到正文', readNewByB.slice(0, 100))

const rowContent = (id) => db.db.prepare('SELECT content FROM fact WHERE id = ?').get(id)?.content ?? ''
const upd411a = text(await eng.call('memory_update', {
  id: priv, content: 'P143 甲：P411 带同一个 private 再改一次', scope: 'private',
}, A))
ok(upd411a.includes('已更新') && rowContent(priv).includes('P411'), 'P411a 同 scope 的正文更新不该被“已经是 private”挡回', upd411a.slice(0, 120))
const upd411b = text(await eng.call('memory_update', {
  id: shared, content: 'P143 乙：P411 带同一个 workspace 再改一次', scope: 'workspace',
}, B))
ok(upd411b.includes('已更新') && rowContent(shared).includes('P411'), 'P411b 共享条目带同一个 workspace 也不该以“别人的边界”拒掉正文更新', upd411b.slice(0, 120))
const sameOnly = text(await eng.call('memory_update', { id: priv, scope: 'private' }, A))
ok(sameOnly.includes('已经是 private') && sameOnly.includes('没有动'), 'P411c 只改同一个 scope 仍说清“已经是 private、没动”（正对照）', sameOnly.slice(0, 100))

// [local-patch 2026-12-16 P416] 短 id 撞前缀时，融合层的读前解析不能静默拿第一条：
// scope-only 会绕过上游歧义守卫把归属写到错条目，patch 会先给错条目留底再被上游拒绝。
const p416a = 'p416x2aa-11111111111111111111111111111111'
const p416b = 'p416x2aa-22222222222222222222222222222222'
db.insert({ id: p416a, level: 'fact', content: 'P416 甲：这条不能被短 id 误改', importance: 3, keywords: ['p416'], project: 'p416', status: 'active' })
db.insert({ id: p416b, level: 'fact', content: 'P416 乙：同前缀的另一条也不能被误改', importance: 3, keywords: ['p416'], project: 'p416', status: 'active' })
const tryCall416 = async (args, who) => {
  try { return text(await eng.call('memory_update', args, who)) } catch (err) { return String(err?.message ?? err) }
}
const ownerScope416 = (id) => db.db.prepare('SELECT scope FROM mem_owner WHERE id = ?').get(id)?.scope ?? ''
const scope416 = await tryCall416({ id: 'p416x2aa', scope: 'private' }, A)
ok(!ownerScope416(p416a) && !ownerScope416(p416b), 'P416a 短 id 撞前缀时 scope-only 不许改任何一条', `甲=${ownerScope416(p416a) || '无'} 乙=${ownerScope416(p416b) || '无'} 回执=${scope416.slice(0, 120)}`)
const beforeRev416 = Number(db.db.prepare('SELECT count(*) AS n FROM memory_revisions WHERE memory_id = ?').get(p416a)?.n ?? 0)
const patch416 = await tryCall416({ id: 'p416x2aa', patch: [{ find: '不能被短 id 误改', replace: '被短 id 改掉了' }] }, A)
const afterRev416 = Number(db.db.prepare('SELECT count(*) AS n FROM memory_revisions WHERE memory_id = ?').get(p416a)?.n ?? 0)
ok(patch416.includes('这次没改') && afterRev416 === beforeRev416, 'P416b 短 id 撞前缀时 patch 要在留底前拒绝，且说明没有改', `回执=${patch416.slice(0, 140)} 留底 ${beforeRev416}→${afterRev416}`)
const full416 = await tryCall416({ id: p416a, content: 'P416 甲：完整 id 的更新仍然正常，不会误伤同前缀的乙' }, A)
ok(full416.includes('已更新') && rowContent(p416a).includes('完整 id 的更新仍然正常') && rowContent(p416b).includes('同前缀的另一条'), 'P416c 完整 id 更新照常成功，另一条不受影响', `回执=${full416.slice(0, 100)}`)

// [local-patch 2026-12-16 P422] visibility 不是调用参数，也不是改了 scope 之后留下的旧值：
// 旁表里 scope 与 visibility 必须一起走，否则导出/导入会带着自相矛盾的归属。
const ownerRow422 = (id) => db.db.prepare('SELECT owner, scope, visibility FROM mem_owner WHERE id = ?').get(id) ?? {}
const p422a = idOf(await eng.call('memory_remember', {
  content: 'P422 甲：调用参数里硬塞的 visibility 不该绕过 scope',
  project: 'p422', importance: 2, keywords: ['p422'], scope: 'workspace', visibility: 'private',
}, A))
const row422a = ownerRow422(p422a)
ok(row422a.scope === 'workspace' && row422a.visibility === 'workspace', 'P422a remember 带 visibility 参数时不按它写，旁表仍与 scope 一致', `scope=${row422a.scope || '(无)'} visibility=${row422a.visibility || '(无)'}`)
const p422b = idOf(await eng.call('memory_remember', {
  content: 'P422 乙：先写私密，再放宽给工作区',
  project: 'p422', importance: 2, keywords: ['p422'], scope: 'private',
}, A))
const upd422b = text(await eng.call('memory_update', { id: p422b, scope: 'workspace' }, A))
const row422b = ownerRow422(p422b)
ok(row422b.scope === 'workspace' && row422b.visibility === 'workspace' && upd422b.includes('可见范围已改成 workspace'), 'P422b scope 放宽回 workspace 时 visibility 跟着改，不留下 private 旧值', `scope=${row422b.scope || '(无)'} visibility=${row422b.visibility || '(无)'} ${upd422b.slice(0, 80)}`)
const p422c = idOf(await eng.call('memory_remember', {
  content: 'P422 丙：公开条目收窄回私密',
  project: 'p422', importance: 2, keywords: ['p422'], scope: 'workspace',
}, A))
text(await eng.call('memory_update', { id: p422c, scope: 'private' }, A))
const row422c = ownerRow422(p422c)
ok(row422c.scope === 'private' && row422c.visibility === 'private', 'P422c scope 收窄到 private 时两边一起收紧（正对照）', `scope=${row422c.scope || '(无)'} visibility=${row422c.visibility || '(无)'}`)

// [P606] 版本另存会换 id；延续同一条记忆的归属边界，不能把 private 新版变成无主的共享条目。
const p606a = idOf(await eng.call('memory_remember', {
  content: '版本 0.1.0：P606 甲的私密发布预案',
  project: 'p606', importance: 3, keywords: ['p606', '版本'], scope: 'private',
}, A))
const upd606a = text(await eng.call('memory_update', {
  id: p606a, content: '版本 0.2.0：P606 甲的私密发布预案新版',
}, A))
const new606a = db.db.prepare('SELECT id FROM fact WHERE content = ?').get('版本 0.2.0：P606 甲的私密发布预案新版')?.id ?? ''
const own606a = ownerRow422(new606a)
ok(new606a !== '' && new606a !== p606a && upd606a.includes('版本并存'), 'P606a 未传 scope 的私密版本更新确实另存新条（正对照）', upd606a.slice(0, 140))
ok(own606a.owner === 'A' && own606a.scope === 'private' && own606a.visibility === 'private', 'P606b 新版本继承原私密条目的 owner 与 scope/visibility', `new=${new606a.slice(0, 8)} owner=${own606a.owner || '(无)'} scope=${own606a.scope || '(无)'} visibility=${own606a.visibility || '(无)'}`)
const read606aB = text(await eng.call('memory_read', { id: new606a, neighbors: 0 }, B))
const read606aA = text(await eng.call('memory_read', { id: new606a, neighbors: 0 }, A))
ok(!read606aB.includes('P606 甲的私密发布预案新版') && read606aA.includes('P606 甲的私密发布预案新版'), 'P606c 新版只对原作者可读，其他 agent 按不可见处理', `B=${read606aB.slice(0, 100)} A=${read606aA.slice(0, 100)}`)
const oldOwn606a = ownerRow422(p606a)
ok(oldOwn606a.scope === 'private' && oldOwn606a.owner === 'A' && rowContent(p606a).includes('版本 0.1.0'), 'P606d 旧版仍归 A 私有且正文未动', `old=${JSON.stringify(oldOwn606a)}`)

const p606e = idOf(await eng.call('memory_remember', {
  content: '版本 0.1.0：P606 乙的共享发布清单',
  project: 'p606', importance: 2, keywords: ['p606', '版本'], scope: 'workspace',
}, A))
const upd606e = text(await eng.call('memory_update', {
  id: p606e, content: '版本 0.2.0：P606 乙的共享发布清单新版', scope: 'workspace',
}, B))
const new606e = db.db.prepare('SELECT id FROM fact WHERE content = ?').get('版本 0.2.0：P606 乙的共享发布清单新版')?.id ?? ''
const own606e = ownerRow422(new606e)
const editor606e = String(db.db.prepare('SELECT last_editor FROM mem_owner WHERE id = ?').get(new606e)?.last_editor ?? '')
ok(new606e !== '' && new606e !== p606e && upd606e.includes('版本并存'), 'P606e 共享条目由另一 agent 更新版本时照常另存', upd606e.slice(0, 120))
ok(own606e.owner === 'A' && own606e.scope === 'workspace' && own606e.visibility === 'workspace' && editor606e === 'B', 'P606f 共享版本延续原作者与范围，只把最后编辑人记为实际执行者', `new=${new606e.slice(0, 8)} ${JSON.stringify(own606e)} editor=${editor606e || '(无)'}`)

const p606g = idOf(await eng.call('memory_remember', {
  content: '版本 0.1.0：P606 丙的私密转共享记录',
  project: 'p606', importance: 2, keywords: ['p606', '版本'], scope: 'private',
}, A))
const upd606g = text(await eng.call('memory_update', {
  id: p606g, content: '版本 0.2.0：P606 丙的私密转共享记录新版', scope: 'workspace',
}, A))
const new606g = db.db.prepare('SELECT id FROM fact WHERE content = ?').get('版本 0.2.0：P606 丙的私密转共享记录新版')?.id ?? ''
const own606g = ownerRow422(new606g)
const read606gB = text(await eng.call('memory_read', { id: new606g, neighbors: 0 }, B))
const read606gOldB = text(await eng.call('memory_read', { id: p606g, neighbors: 0 }, B))
ok(new606g !== '' && new606g !== p606g && own606g.scope === 'workspace' && own606g.visibility === 'workspace', 'P606g 显式放宽为 workspace 时新版本按请求公开', `new=${new606g.slice(0, 8)} ${JSON.stringify(own606g)} ${upd606g.slice(0, 100)}`)
ok(upd606g.includes('可见范围已改成 workspace') && read606gB.includes('P606 丙的私密转共享记录新版') && !read606gOldB.includes('P606 丙的私密转共享记录新版'), 'P606h 放宽只作用新版本，旧版本仍不向其他 agent 公开', `Bnew=${read606gB.slice(0, 100)} Bold=${read606gOldB.slice(0, 100)}`)

const p606i = idOf(await eng.call('memory_remember', {
  content: '版本 0.1.0：P606 丁显式重申私密的记录',
  project: 'p606', importance: 2, keywords: ['p606', '版本'], scope: 'private',
}, A))
const upd606i = text(await eng.call('memory_update', {
  id: p606i, content: '版本 0.2.0：P606 丁显式重申私密的记录新版', scope: 'private',
}, A))
const new606i = db.db.prepare('SELECT id FROM fact WHERE content = ?').get('版本 0.2.0：P606 丁显式重申私密的记录新版')?.id ?? ''
const own606i = ownerRow422(new606i)
const read606iB = text(await eng.call('memory_read', { id: new606i, neighbors: 0 }, B))
ok(new606i !== '' && new606i !== p606i && own606i.owner === 'A' && own606i.scope === 'private' && own606i.visibility === 'private', 'P606i 显式重申与原条相同的 private，另存新条也保留原归属', `new=${new606i.slice(0, 8)} ${JSON.stringify(own606i)} ${upd606i.slice(0, 100)}`)
ok(!read606iB.includes('P606 丁显式重申私密的记录新版'), 'P606j 显式重申 private 后其他 agent 仍读不到新版', read606iB.slice(0, 100))

// [P607/P610] 不要求 private 的同文可合并，但合并请求不能借机收窄或放宽别人拥有的旧条目；显式 private 按 P610 另存本人副本。
const p607aText = 'P607 甲：发布窗口定在周五晚九点，这条共享事实只应有一份。'
const p607a = idOf(await eng.call('memory_remember', {
  content: p607aText, project: 'p607', importance: 3, keywords: ['p607', '窗口'], scope: 'workspace',
}, A))
const p607aReply = text(await eng.call('memory_remember', {
  content: p607aText, project: 'p607', importance: 3, keywords: ['p607', '窗口'], scope: 'private',
}, B))
const p607aOwner = ownerRow422(p607a)
const p607aEditor = String(db.db.prepare('SELECT last_editor FROM mem_owner WHERE id = ?').get(p607a)?.last_editor ?? '')
const p607aNew = String(db.db.prepare('SELECT id FROM fact WHERE content = ?').all(p607aText).map((r) => r.id).find((id) => id !== p607a) ?? '')
const p607aNewOwner = p607aNew ? ownerRow422(p607aNew) : {}
const p607aBRead = text(await eng.call('memory_read', { id: p607a, neighbors: 0 }, B))
ok(p607a !== '' && p607aReply.includes('已写入') && p607aNew !== '' && p607aNew !== p607a && p607aNewOwner.owner === 'B' && p607aNewOwner.scope === 'private', 'P607a/P610 乙显式 private 重复同一共享事实时另存自己的私密副本', `old=${p607a.slice(0, 8)} new=${p607aNew.slice(0, 8)} ${JSON.stringify(p607aNewOwner)} ${p607aReply.slice(0, 100)}`)
ok(p607aOwner.owner === 'A' && p607aOwner.scope === 'workspace' && p607aOwner.visibility === 'workspace' && p607aEditor === 'A', 'P607b 乙要求 private 不改甲拥有的共享条目的归属、范围或编辑人', `${JSON.stringify(p607aOwner)} editor=${p607aEditor || '(无)'}`)
ok(p607aBRead.includes(p607aText), 'P607c 原共享事实仍按甲的 workspace 边界对乙可读', p607aBRead.slice(0, 120))

const p607dText = 'P607 丁：值班表只有这一份，不能由合并请求放宽到全局。'
const p607d = idOf(await eng.call('memory_remember', {
  content: p607dText, project: 'p607', importance: 2, keywords: ['p607', '值班'], scope: 'workspace',
}, A))
const p607dReply = text(await eng.call('memory_remember', {
  content: p607dText, project: 'p607', importance: 2, keywords: ['p607', '值班'], scope: 'global',
}, B))
const p607dOwner = ownerRow422(p607d)
ok(p607d !== '' && p607dReply.includes('合并') && p607dOwner.scope === 'workspace' && p607dOwner.visibility === 'workspace', 'P607d 乙合并时要求 global 不能放宽甲拥有的工作区条目', `id=${p607d.slice(0, 8)} ${JSON.stringify(p607dOwner)} ${p607dReply.slice(0, 100)}`)

const p607eText = 'P607 戊：我自己写的复盘先共享，随后决定只留给自己。'
const p607e = idOf(await eng.call('memory_remember', {
  content: p607eText, project: 'p607', importance: 2, keywords: ['p607', '复盘'], scope: 'workspace',
}, A))
const p607eReply = text(await eng.call('memory_remember', {
  content: p607eText, project: 'p607', importance: 2, keywords: ['p607', '复盘'], scope: 'private',
}, A))
const p607eOwner = ownerRow422(p607e)
const p607eBRead = text(await eng.call('memory_read', { id: p607e, neighbors: 0 }, B))
ok(p607eReply.includes('合并') && p607eOwner.owner === 'A' && p607eOwner.scope === 'private' && p607eOwner.visibility === 'private', 'P607e 原作者重复记住并收窄自己的条目仍照常生效（正对照）', `${JSON.stringify(p607eOwner)} ${p607eReply.slice(0, 100)}`)
ok(!p607eBRead.includes(p607eText), 'P607f 原作者的主动收窄对乙实际生效，乙读不到正文', p607eBRead.slice(0, 120))

// [P608] 明确要求 private 的更长正文不能借相似合并写进别人拥有的共享条目。
const p608Base = 'P608 甲发布的共享工作安排：本周五晚九点开始上线，由甲担任发布负责人，乙负责回滚演练，值班表已经确认，所有联系人与交接步骤见共享清单。'
const p608Secret = '乙的交接口令是青鲸七号。'
const p608a = idOf(await eng.call('memory_remember', {
  content: p608Base, project: 'p608-a', importance: 2, keywords: ['p608'], scope: 'workspace',
}, A))
const p608aReply = text(await eng.call('memory_remember', {
  content: `${p608Base}补充：${p608Secret}`, project: 'p608-a', importance: 2, keywords: ['p608'], scope: 'private',
}, B))
const p608New = String(db.db.prepare('SELECT id FROM fact WHERE content = ?').get(`${p608Base}补充：${p608Secret}`)?.id ?? '')
const p608Own = p608New ? ownerRow422(p608New) : {}
const p608ARecord = String(db.db.prepare('SELECT content FROM fact WHERE id = ?').get(p608a)?.content ?? '')
const p608ARead = text(await eng.call('memory_read', { id: p608a, neighbors: 0 }, A))
ok(p608a !== '' && p608aReply.includes('已写入') && p608New !== '' && p608New !== p608a, 'P608a 乙的 private 增补另落自己的新条目', `old=${p608a.slice(0, 8)} new=${p608New.slice(0, 8)} ${p608aReply.slice(0, 120)}`)
ok(p608ARecord === p608Base && !p608ARead.includes(p608Secret), 'P608b 甲的共享原文保持原样，不被乙的私密增补扩写', `content=${p608ARecord.slice(0, 100)} read=${p608ARead.slice(0, 100)}`)
ok(p608New !== '' && p608Own.owner === 'B' && p608Own.scope === 'private' && p608Own.visibility === 'private', 'P608c 乙的新条确实由乙私有，正文和归属一致', JSON.stringify(p608Own))

const p608OwnBase = 'P608 乙自己的草稿：准备把发布清单整理成三栏，先私下保留，第一栏列负责人和备份窗口，第二栏列回滚演练步骤，第三栏列上线后的观察指标和交接提醒，暂时只留给自己核对。'
const p608OwnId = idOf(await eng.call('memory_remember', {
  content: p608OwnBase, project: 'p608-d', importance: 2, keywords: ['p608'], scope: 'private',
}, B))
const p608OwnNext = `${p608OwnBase}再补充一条私密批注。`
const p608OwnReply = text(await eng.call('memory_remember', {
  content: p608OwnNext, project: 'p608-d', importance: 2, keywords: ['p608'], scope: 'private',
}, B))
const p608OwnContent = String(db.db.prepare('SELECT content FROM fact WHERE id = ?').get(p608OwnId)?.content ?? '')
const p608OwnAfter = ownerRow422(p608OwnId)
const p608OtherRead = text(await eng.call('memory_read', { id: p608OwnId, neighbors: 0 }, A))
ok(p608OwnReply.includes('合并') && p608OwnContent === p608OwnNext && p608OwnAfter.owner === 'B' && p608OwnAfter.scope === 'private' && !p608OtherRead.includes('再补充一条私密批注'), 'P608d 乙在自己的私密条目上继续合并增补照常成功且仍对甲保密（正对照）', `${JSON.stringify(p608OwnAfter)} ${p608OwnReply.slice(0, 140)}`)

const p608SharedBase = 'P608 公开协作说明：本周五晚九点开始上线，由甲负责发布和检查清单，乙负责回滚演练与数据校验，丙负责上线后的观察记录，值班表已经确认，详细交接步骤见共享文档，请所有参与人按约定时间进入发布频道。'
const p608SharedId = idOf(await eng.call('memory_remember', {
  content: p608SharedBase, project: 'p608-e', importance: 2, keywords: ['p608'], scope: 'workspace',
}, A))
const p608SharedNext = `${p608SharedBase}补充：回滚演练改到周六上午。`
const p608SharedReply = text(await eng.call('memory_remember', {
  content: p608SharedNext, project: 'p608-e', importance: 2, keywords: ['p608'], scope: 'workspace',
}, B))
const p608SharedAfter = ownerRow422(p608SharedId)
const p608SharedContent = String(db.db.prepare('SELECT content FROM fact WHERE id = ?').get(p608SharedId)?.content ?? '')
ok(p608SharedReply.includes('合并') && p608SharedContent === p608SharedNext && p608SharedAfter.owner === 'A' && p608SharedAfter.scope === 'workspace', 'P608e 乙对共享条目的公开增补仍按原规则合并，归属不换（正对照）', `${JSON.stringify(p608SharedAfter)} ${p608SharedReply.slice(0, 140)}`)

const p608OwnPublicBase = 'P608 乙自己写的共享笔记：先公开记录发布检查项目，包括配置核对、数据库备份、服务健康检查、日志采样、回滚演练和交接确认，稍后决定只把增补留给自己。'
const p608OwnPublicId = idOf(await eng.call('memory_remember', {
  content: p608OwnPublicBase, project: 'p608-f', importance: 2, keywords: ['p608'], scope: 'workspace',
}, B))
const p608OwnPublicNext = `${p608OwnPublicBase}补充：这条新增的核对备注改为私密。`
const p608OwnPublicReply = text(await eng.call('memory_remember', {
  content: p608OwnPublicNext, project: 'p608-f', importance: 2, keywords: ['p608'], scope: 'private',
}, B))
const p608OwnPublicAfter = ownerRow422(p608OwnPublicId)
const p608OwnPublicContent = String(db.db.prepare('SELECT content FROM fact WHERE id = ?').get(p608OwnPublicId)?.content ?? '')
const p608OwnPublicReadA = text(await eng.call('memory_read', { id: p608OwnPublicId, neighbors: 0 }, A))
ok(p608OwnPublicReply.includes('合并') && p608OwnPublicContent === p608OwnPublicNext && p608OwnPublicAfter.owner === 'B' && p608OwnPublicAfter.scope === 'private' && !p608OwnPublicReadA.includes('改为私密'), 'P608f 乙给自己写的共享笔记增补并同时收窄为 private，仍可原地合并生效', `${JSON.stringify(p608OwnPublicAfter)} ${p608OwnPublicReply.slice(0, 140)}`)

// [P609] level 在写归属、默认范围和合并守卫前就必须按上游落库规则归一；带首尾空白的 user 仍是 user。
const p609aText = 'P609 乙的个人默认范围记录：只给自己留一份交接备忘，里面写明了复核顺序、回滚口令和联系人，请不要让其他人的检索看到这些私人安排。'
const p609aReply = text(await eng.call('memory_remember', {
  content: p609aText, level: ' user ', project: 'p609-a', importance: 2, keywords: ['p609'],
}, B))
const p609aId = db.db.prepare('SELECT id FROM user WHERE content = ?').get(p609aText)?.id ?? ''
const p609aOwner = p609aId ? ownerRow422(p609aId) : {}
const p609aARead = text(await eng.call('memory_read', { id: p609aId, neighbors: 0 }, A))
const p609aLevel = p609aId ? String(db.db.prepare('SELECT level FROM mem_owner WHERE id = ?').get(p609aId)?.level ?? '') : ''
ok(p609aId !== '' && p609aReply.includes('已写入') && p609aLevel === 'user' && p609aOwner.owner === 'B' && p609aOwner.scope === 'private' && p609aOwner.visibility === 'private', 'P609a 带空白的 user 按默认 private 记归属，不降成 workspace', `${p609aReply.slice(0, 120)} level=${p609aLevel} ${JSON.stringify(p609aOwner)}`)
ok(p609aId !== '' && !p609aARead.includes(p609aText), 'P609b 乙默认 private 的 user 条目对甲实际不可见', p609aARead.slice(0, 120))

const p609Base = 'P609 甲发布的共享部署说明：今晚十点开始发布，甲负责检查和切换，乙负责回滚验证和数据校验，所有步骤和联系人见共享值班清单，大家按既定窗口执行。'
const p609Secret = '乙的私人口令是蓝鲸七号。'
const p609Shared = idOf(await eng.call('memory_remember', {
  content: p609Base, level: 'user', project: 'p609-b', importance: 2, keywords: ['p609'], scope: 'workspace',
}, A))
const p609Padded = text(await eng.call('memory_remember', {
  content: `${p609Base}补充：${p609Secret}`, level: ' user ', project: 'p609-b2', importance: 2, keywords: ['p609'],
}, B))
const p609New = db.db.prepare('SELECT id FROM user WHERE content = ?').get(`${p609Base}补充：${p609Secret}`)?.id ?? ''
const p609SharedAfter = db.db.prepare('SELECT content FROM user WHERE id = ?').get(p609Shared)?.content ?? ''
const p609SharedARead = text(await eng.call('memory_read', { id: p609Shared, neighbors: 0 }, A))
ok(p609Shared !== '' && p609New !== '' && p609New !== p609Shared && p609Padded.includes('已写入'), 'P609c 乙带空白的默认 private user 增补另落新条，不并入甲公开条目', `old=${p609Shared.slice(0, 8)} new=${p609New.slice(0, 8)} ${p609Padded.slice(0, 130)}`)
ok(p609SharedAfter === p609Base && !p609SharedARead.includes(p609Secret), 'P609d 甲的公开 user 原文不变，甲看不到乙的私密口令', `content=${p609SharedAfter.slice(0, 100)} read=${p609SharedARead.slice(0, 100)}`)
const p609NewOwner = p609New ? ownerRow422(p609New) : {}
ok(p609New !== '' && p609NewOwner.owner === 'B' && p609NewOwner.scope === 'private' && p609NewOwner.visibility === 'private', 'P609e 乙另落的 user 新条由乙私有并由乙编辑', JSON.stringify(p609NewOwner))

const p609OwnBase = 'P609 乙自己的私人发布草稿：第一栏列负责人和备份窗口，第二栏列回滚演练步骤，第三栏列上线后的观察指标和交接提醒，暂时只留给自己核对。'
const p609Own = idOf(await eng.call('memory_remember', {
  content: p609OwnBase, level: 'user', project: 'p609-d', importance: 2, keywords: ['p609'], scope: 'private',
}, B))
const p609OwnNext = `${p609OwnBase}再补一条自己的复核备注。`
const p609OwnReply = text(await eng.call('memory_remember', {
  content: p609OwnNext, level: ' user ', project: 'p609-d', importance: 2, keywords: ['p609'],
}, B))
const p609OwnAfter = p609Own ? ownerRow422(p609Own) : {}
const p609OwnARead = text(await eng.call('memory_read', { id: p609Own, neighbors: 0 }, A))
ok(p609Own !== '' && p609OwnReply.includes('合并') && p609OwnAfter.owner === 'B' && p609OwnAfter.scope === 'private' && !p609OwnARead.includes('再补一条自己的复核备注'), 'P609f 乙带空白的 user 增补仍可并入自己的私密条目且保持私有（正对照）', `${JSON.stringify(p609OwnAfter)} ${p609OwnReply.slice(0, 140)}`)
const p609BadText = 'P609 错层回归：调用者把 lesson 写成复数 lessons，回执必须明说降成了 fact。'
const p609BadReply = text(await eng.call('memory_remember', {
  content: p609BadText, level: 'lessons', project: 'p609-invalid', importance: 2, keywords: ['p609'],
}, B))
const p609BadId = String(db.db.prepare('SELECT id FROM fact WHERE content = ?').get(p609BadText)?.id ?? '')
const p609BadOwner = p609BadId ? ownerRow422(p609BadId) : {}
ok(p609BadId !== '' && p609BadReply.includes('不在七层里') && p609BadReply.includes('被记进了 fact') && p609BadReply.includes('这不是「按你说的层写好了」') && p609BadOwner.owner === 'B' && p609BadOwner.scope === 'workspace' && String(db.db.prepare('SELECT level FROM mem_owner WHERE id = ?').get(p609BadId)?.level ?? '') === 'fact', 'P609g 无效层仍由上游明说降成 fact，回执保留警告且归属按 fact', `${p609BadReply.slice(0, 180)} ${JSON.stringify(p609BadOwner)}`)
ok(!p609BadReply.includes('已写入（lessons') && db.db.prepare('SELECT COUNT(*) AS n FROM lesson WHERE content = ?').get(p609BadText).n === 0, 'P609h 无效层不声称写进 lessons，实际只在 fact 表出现', p609BadReply.slice(0, 100))

// [P610] 显式 private 的逐字同文也必须只和本人条目合并，不能把乙的私有标签、重要度和文档写进甲的公开行。
const p610Text = 'P610 甲乙逐字同文的加密备份步骤：先导出恢复密钥，再校验校验和，最后离线保存。'
const p610Row = (id) => db.db.prepare('SELECT content, importance, keywords, project, doc_id, doc_title, updated_at FROM fact WHERE id = ?').get(id) ?? {}
const p610Old = idOf(await eng.call('memory_remember', {
  content: p610Text, project: 'p610', importance: 2, keywords: ['公开词'], scope: 'workspace', docId: 'p610-public-doc', docTitle: '公开文档',
}, A))
const p610Before = p610Row(p610Old)
await new Promise((resolve) => setTimeout(resolve, 25))
const p610Reply = text(await eng.call('memory_remember', {
  content: p610Text, project: 'p610', importance: 4, keywords: ['乙的私密标签'], scope: 'private', docId: 'p610-b-private-doc', docTitle: '乙的私密文档',
}, B))
const p610New = String(db.db.prepare('SELECT id FROM fact WHERE content = ?').all(p610Text).map((r) => r.id).find((id) => id !== p610Old) ?? '')
const p610After = p610Row(p610Old)
const p610NewRow = p610Row(p610New)
const p610NewOwner = p610New ? ownerRow422(p610New) : {}
const p610ReadA = p610New ? text(await eng.call('memory_read', { id: p610New, neighbors: 0 }, A)) : ''
const p610ReadB = p610New ? text(await eng.call('memory_read', { id: p610New, neighbors: 0 }, B)) : ''
ok(p610Reply.includes('已写入') && p610New !== '' && p610New !== p610Old, 'P610a 乙显式 private 的逐字同文另存自己的条目，不并入甲的公开行', `old=${p610Old.slice(0, 8)} new=${p610New.slice(0, 8)} ${p610Reply.slice(0, 140)}`)
ok(p610Old !== '' && JSON.stringify(p610After) === JSON.stringify(p610Before), 'P610b 甲的公开行内容、标签、重要度、文档归属与更新时间全部保持原样', `before=${JSON.stringify(p610Before)} after=${JSON.stringify(p610After)}`)
ok(p610New !== '' && p610NewRow.content === p610Text && p610NewRow.importance === 4 && String(p610NewRow.keywords).includes('乙的私密标签') && p610NewRow.doc_id === 'p610-b-private-doc' && p610NewRow.doc_title === '乙的私密文档' && p610NewOwner.owner === 'B' && p610NewOwner.scope === 'private' && p610NewOwner.visibility === 'private', 'P610c 乙的新条保留自己的重要度、标签、文档与私有归属', `${JSON.stringify(p610NewRow)} ${JSON.stringify(p610NewOwner)}`)
ok(p610New !== '' && !p610ReadA.includes(p610Text) && !p610ReadB.includes('乙的私密标签') && p610ReadB.includes(p610Text), 'P610d 乙写回的私密副本甲读不到，乙可读自己的新条', `A=${p610ReadA.slice(0, 100)} B=${p610ReadB.slice(0, 160)}`)

const p610PublicText = 'P610 公开逐字同文对照：今晚发布前核对备份校验和、值班联系人和回滚窗口，所有事项已经记录在共享清单里。'
const p610PublicOld = idOf(await eng.call('memory_remember', {
  content: p610PublicText, project: 'p610-public', importance: 2, keywords: ['旧公开词'], scope: 'workspace',
}, A))
const p610PublicReply = text(await eng.call('memory_remember', {
  content: p610PublicText, project: 'p610-public', importance: 2, keywords: ['新公开词'], scope: 'workspace',
}, B))
const p610PublicAfter = p610Row(p610PublicOld)
const p610PublicOwner = ownerRow422(p610PublicOld)
ok(p610PublicReply.includes('合并') && String(p610PublicAfter.keywords).includes('新公开词') && p610PublicOwner.owner === 'A' && p610PublicOwner.scope === 'workspace' && p610PublicOwner.visibility === 'workspace', 'P610e 不要求 private 的逐字同文仍按公开协作规则合并（正对照）', `${p610PublicReply.slice(0, 120)} ${JSON.stringify(p610PublicAfter)} ${JSON.stringify(p610PublicOwner)}`)

let bad = 0
for (const one of results) {
  if (one.ok) console.log(`PASS ${one.name}`)
  else {
    bad += 1
    console.log(`FAIL ${one.name}  ${one.extra}`)
  }
}
console.log(bad === 0 ? `ALL PASS — ${results.length} passed` : `FAILURES: ${bad}`)
process.exit(bad === 0 ? 0 : 1)
