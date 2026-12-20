/**
 * [macro-fusion 0.15.0 · F20] 主题页（wiki-lite）：给星图补上「页」这一层。
 *
 * 病（`docs/PLAN-COMMERCIAL.md` §12.7.4）：库里同一个大主题下攒着三十条记忆，检索只能靠打分
 * 一条一条捞。人翻笔记时不是这样：先看见「这一摞是讲注入的」，再翻里面。我们只有点（记忆）
 * 和边（星图关联），**没有「页」这一层抽象**——Anthropic 那篇的实测是 wiki + search 54%→61%，
 * 单 wiki 48%、单 search 53%，且每题省约 20,000 token。
 *
 * 三条硬边界（改这个文件之前先读，全是踩过的坑，见 PLAN §12.7 与 §13）：
 *
 *  ① **页是算出来的，不是存下来的。** 每轮按需从库里实时聚，一个字节都不落盘。
 *     存一份页 = 两份真相 = 迟早不同步（Anthropic 那个 LAB 任务里四个 agent 共写
 *     `provisions.md`，57 条评分事实只剩 41 条，72%）。**一页一主题、单写者**这条规矩，
 *     在这里的形态就是「没有写者」——页永远等于此刻库里那堆条目的投影。
 *
 *  ② **页只做导航，不改排序核心。** 页给出 id 列表 + 一句话，检索照旧按打分排；
 *     页只在回执前面加一句「这几条同属一页」，绝不参与本地检索的打分与去重。
 *     判据钉的是「有页时 top-20 命中变化 ≤ 0.005」。
 *
 *  ③ **膨胀比 ≤ 1.0。** Anthropic 记录的反例是 wiki 长到原文 1.77 倍、等于零抽象。
 *     所以页的字节总和必须**小于等于**它覆盖条目的字节总和；不是「大致相当」，是硬判据
 *     （`tools/probe-topic-pages.mjs` 的 P4）。页里只放 id + 一句话，正文一个字都不抄。
 *
 * 开关 `topicPages` 默认关：关掉时这个模块的出口全部返回空/零，检索回执逐字节同 0.9.3。
 */
import * as Meow from '../../vendor/meow-memory/lib/index.js'
import { clipText } from './clip.js'

/** 聚页的三条门槛，与 PLAN §12.7.4 F20 行一字不差。 */
export const TOPIC_MIN_SHARED_KEYWORDS = 2
export const TOPIC_MIN_MEMBERS = 3
export const TOPIC_MIN_GRAPH_LINKS = 1

/**
 * 一页最多**印**多少条成员（列不下就在页尾说「还有 N 条」，绝不静默吞）。
 *
 * 注意它只管印，不管分组：早先这一版拿它当分组的切断条件，30 条同主题记忆被切成
 * 12 + 12 + 6 三页——**同一个主题被拆成三张互相不认识的页**，那正是「页」这个抽象
 * 最不该犯的错（读者得自己把三页拼回一个主题）。分组不设上限，印的时候才截。
 */
export const TOPIC_PAGE_MEMBER_MAX = 12
/** 页名最长多少字（页名是被拿来当导航标题的，长了就不像标题）。 */
export const TOPIC_TITLE_MAX = 18
/** 一句话摘要最长多少字。 */
export const TOPIC_SUMMARY_MAX = 40

/** 开关三态：只有 'on' 才开，写错一律当关（与 salienceHint 同一口径）。 */
export function topicPagesMode(config = {}) {
  const raw = config?.topicPages
  if (raw === undefined || raw === null || raw === '') return 'off'
  return raw === 'on' ? 'on' : 'off'
}

/** 项目名按逗号拆（与 project.js 的 projectList 同口径：一条记忆可挂多个项目）。 */
function projectList(raw) {
  // [local-patch 2026-12-16 P346] 全局标记不是项目边界：纯全局条目不聚成「全局」页，
  // 多项目字段夹带的全局标记也不得把条目塞进跨项目桶。
  return String(raw ?? '')
    .split(',')
    .map((one) => one.trim())
    .filter((one) => one !== '' && !Meow.isGlobalProject(one))
}

/** 关键词表：去空、去重、小写（`注入层` 与 `注入层 ` 是同一个词）。 */
export function keywordsOf(row) {
  const raw = row?.keywords
  const list = Array.isArray(raw) ? raw : String(raw ?? '').split(',')
  const out = []
  const seen = new Set()
  for (const one of list) {
    const k = String(one ?? '').trim()
    if (k === '') continue
    const low = k.toLowerCase()
    if (seen.has(low)) continue
    seen.add(low)
    out.push(k)
  }
  return out
}

/** 正文扁平化 + 首句（页的「一句话」就是这条的首句，不重写、不润色）。 */
function headOf(content, max = TOPIC_SUMMARY_MAX) {
  const flat = String(content ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  if (flat === '') return '（正文为空）'
  const m = flat.match(/^[\s\S]*?[。！？；!?;]/)
  const first = m === null ? flat : m[0]
  return clipText(first, max)
}

/** [local-patch 2026-12-13 P43] 聚页是第五条读路径：别人的 private 条目不该进页
 *  （页里带标题与首句）。隐藏账里可能存 8 位短 id，命中是真 id，按前缀也算。 */
function hiddenSetOf(hidden) {
  if (hidden instanceof Set) return hidden
  if (Array.isArray(hidden)) return new Set(hidden.map((one) => String(one ?? '').trim()).filter((one) => one !== ''))
  return null
}
function hiddenHit(id, set) {
  if (!set || set.size === 0) return false
  const full = String(id ?? '')
  if (full === '') return false
  if (set.has(full)) return true
  for (const one of set) {
    if (full.startsWith(String(one))) return true
  }
  return false
}

/**
 * 从库里取参与聚页的条目（active，且有 keywords）。
 * 读失败返回 null——聚页是加法，**绝不许因为聚页失败把检索弄坏**。
 */
export function topicRowsOf(workspace, dir, hidden = null) {
  if (workspace === '') return null
  try {
    const db = Meow.getDb(workspace, dir)
    const hiddenSet = hiddenSetOf(hidden)
    const out = []
    for (const level of ['project', 'rules', 'fact', 'lesson', 'topic', 'user', 'soul']) {
      const rows = db.list(level, {}) ?? []
      for (const r of rows) {
        if (r?.status !== 'active') continue
        if (hiddenHit(r?.id, hiddenSet)) continue
        const kw = keywordsOf(r)
        if (kw.length === 0) continue
        out.push({ row: r, level, keywords: kw })
      }
    }
    return out
  } catch {
    return null
  }
}

/**
 * 两条记忆之间「共享 ≥ N 个关键词」。返回共享词数组（按 A 的顺序，稳定）。
 */
export function sharedKeywords(a, b, min = TOPIC_MIN_SHARED_KEYWORDS) {
  const setB = new Set(b.map((k) => k.toLowerCase()))
  const hit = []
  for (const k of a) {
    if (setB.has(k.toLowerCase())) hit.push(k)
  }
  return hit.length >= min ? hit : []
}

/**
 * 聚页：把条目分成若干主题页。**纯函数**，不碰盘、不碰网、不看时间——
 * 同一批条目永远聚出同一批页（否则判据不可复现）。
 *
 * 三条门槛同时成立才成一页：①同 project（至少有一个项目名交集）；
 * ②两两共享 ≥2 个关键词；③成员数 ≥3。
 *
 * 图里连通那一栏（`TOPIC_MIN_GRAPH_LINKS`）不在这里判：这里没有星图。
 * 它是**加分项**不是必要条件——真按「必须图里连通」筛，没建图的新库里一页都出不来，
 * 那等于功能默认不可用。调用方拿到 note 后用 `graphAdj` 再筛一遍。
 *
 * @param {{row: object, level: string, keywords: string[]}[]} rows
 * @returns {{pages: object[], orphans: number}}
 */
export function buildTopicPages(rows, opts = {}) {
  const minShared = Number.isFinite(opts.minShared) ? opts.minShared : TOPIC_MIN_SHARED_KEYWORDS
  const minMembers = Number.isFinite(opts.minMembers) ? opts.minMembers : TOPIC_MIN_MEMBERS
  const list = Array.isArray(rows) ? rows : []

  // ① 先按「项目名」粗分桶：跨项目的记忆不进同一页（一页一主题，项目是主题的天然边界）。
  const buckets = new Map()
  for (const r of list) {
    const projects = projectList(r.row?.project)
    if (projects.length === 0) continue
    for (const p of projects) {
      if (!buckets.has(p)) buckets.set(p, [])
      buckets.get(p).push(r)
    }
  }

  const pages = []
  const used = new Set()
  for (const [project, members] of buckets) {
    if (members.length < minMembers) continue
    // ② 桶内按「共享关键词」连成一组组：贪心成簇，每个新成员都要和组内每位成员过门槛。
    const groups = []
    const taken = new Set()
    for (const seed of members) {
      if (taken.has(seed.row.id)) continue
      const group = [seed]
      // [local-patch 2026-12-20 P699] 未达门槛的临时组不占用成员，后面的种子仍可组成合格页。
      const picked = new Set([seed.row.id])
      const fits = (cand) => group.every((member) => sharedKeywords(cand.keywords, member.keywords, minShared).length >= minShared)
      let grew = true
      while (grew) {
        grew = false
        for (const cand of members) {
          if (taken.has(cand.row.id) || picked.has(cand.row.id)) continue
          if (!fits(cand)) continue
          group.push(cand)
          picked.add(cand.row.id)
          grew = true
        }
      }
      if (group.length >= minMembers) {
        for (const member of group) taken.add(member.row.id)
        groups.push({ project, group })
      }
    }
    for (const g of groups) pages.push(pageOf(g.project, g.group))
  }

  // ③ 页之间去重（同一条记忆出现在两个项目的页里是允许的，但不重复计 orphans）。
  // [local-patch 2026-12-15 P292] 入页成员要用全量 page.all；page.members 只印了前 12 条，
  // 拿它算 used 会把页内没印出来的成员误记成孤儿。
  for (const p of pages) {
    const members = Array.isArray(p.all) && p.all.length > 0 ? p.all : p.members
    for (const m of members) used.add(m.id)
  }
  return { pages, orphans: list.filter((r) => !used.has(r.row.id)).length }
}

/**
 * 一页的成品：名字取「组里出现最多的那个关键词」（并列时取第一个，稳定）。
 * 页里只放 id + 层级 + 一句话，**正文一个字都不抄**——膨胀比靠这个守住。
 */
function pageOf(project, group) {
  const freq = new Map()
  for (const r of group) {
    for (const k of r.keywords) {
      const low = k.toLowerCase()
      const cur = freq.get(low) ?? { key: k, n: 0 }
      cur.n += 1
      freq.set(low, cur)
    }
  }
  let title = project
  let best = 0
  for (const [, v] of freq) {
    if (v.n > best) {
      best = v.n
      title = v.key
    }
  }
  title = clipText(title, TOPIC_TITLE_MAX)

  const all = group
    .slice()
    .sort((a, b) => String(b.row.updated_at ?? '').localeCompare(String(a.row.updated_at ?? '')))
    .map((r) => ({
      id: r.row.id,
      level: r.level,
      head: headOf(r.row.content),
      bytes: Buffer.byteLength(String(r.row.content ?? ''), 'utf8'),
    }))
  // 全量成员留着（导航命中统计要用完整的），印的时候只印前 MAX 条。
  const members = all.slice(0, TOPIC_PAGE_MEMBER_MAX)
  const hidden = Math.max(0, all.length - members.length)
  const keywords = [...new Set(group.flatMap((r) => r.keywords))].slice(0, 8)
  const page = {
    project,
    title,
    keywords,
    members,
    total: all.length,
    hidden,
    all,
    // 页自己的字节：标题 + 关键词 + 每个成员一行（id + 层级 + 一句话）。
    bytes: 0,
  }
  page.bytes = pageBytesOf(page)
  return page
}

/** 一页真正会印出来的那些字，一个不多一个不少（膨胀比就按这个数比）。 */
export function pageBytesOf(page) {
  const total = Number.isFinite(page?.total) ? page.total : page.members.length
  const head = `${page.title}（${total} 条）：${page.keywords.join('、')}`
  const lines = page.members.map((m) => `${m.id} [${m.level}] ${m.head}`)
  // 「还有 N 条」也是真印出去的字，算进膨胀比——不然截断就成了偷偷缩水。
  if (page.hidden > 0 && lines.length > 0) lines.push(`…还有 ${page.hidden} 条`)
  return Buffer.byteLength([head, ...lines].join('\n'), 'utf8')
}

/** 页覆盖的那些条目的字节总和——膨胀比的分母。 */
export function coveredBytesOf(page, rows) {
  const byId = new Map((rows ?? []).map((r) => [r.row.id, r]))
  let sum = 0
  // 分母必须是**这一页覆盖的全部条目**（含没印出来的那些）：只按印出来的算，
  // 截得越狠膨胀比越好看，那就成了自己改判据。
  for (const m of page.all ?? page.members) {
    const r = byId.get(m.id)
    if (r) sum += Buffer.byteLength(String(r.row.content ?? ''), 'utf8')
  }
  return sum
}

/** 膨胀比：页字节 / 被覆盖条目字节。≤1.0 才算真的抽象了。 */
export function inflateRatioOf(page, rows) {
  const covered = coveredBytesOf(page, rows)
  if (covered <= 0) return 0
  return pageBytesOf(page) / covered
}

/**
 * 主题页导航段：给检索回执前面加的那几行。**只报「这几条同属一页」**，
 * 不改排序、不动条目。命中页为 0 时返回空串（一个字都不多花）。
 */
export function topicNavOf(pages, hitIds, opts = {}) {
  const max = Number.isFinite(opts.max) ? opts.max : 3
  const ids = (hitIds ?? []).map(String).filter((one) => one !== '')
  if (ids.length === 0 || !Array.isArray(pages) || pages.length === 0) return ''
  // 回执里印的常常是**最短唯一前缀**（36 字全 id 会把目录撑爆，见 defs/project.js 的注释），
  // 而页里存的是全 id。两边按「一方是另一方的前缀」认，长度不够 8 位的不认——
  // 太短的串谁都像它，认错比不认更糟。
  const hit = (id) => {
    const full = String(id)
    return ids.some((one) => one === full || (one.length >= 8 && full.startsWith(one)) || (full.length >= 8 && one.startsWith(full)))
  }
  const rows = []
  // [local-patch 2026-12-15 P290] 命中统计与总条数都按全量成员算；page.members 只是印出来的前 12 条。
  const allMembersOf = (p) => (Array.isArray(p.all) && p.all.length > 0 ? p.all : p.members)
  for (const p of pages) {
    const n = allMembersOf(p).filter((m) => hit(m.id)).length
    if (n === 0) continue
    rows.push({ page: p, n })
  }
  if (rows.length === 0) return ''
  rows.sort((a, b) => b.n - a.n || a.page.title.localeCompare(b.page.title))
  const shown = rows.slice(0, max)
  const lines = shown.map(({ page, n }) => {
    const total = Number.isFinite(page.total) ? page.total : allMembersOf(page).length
    return `· ${page.title}（${total} 条，本次命中 ${n} 条）`
  })
  const rest = rows.length - shown.length
  const tail = rest > 0 ? `，另有 ${rest} 页也命中` : ''
  return `— 主题页（导航，不改排序）—\n${lines.join('\n')}${tail}`
}
