import { TEXT_OUT, boolArg, countParam, neighborSection, neighborGapNote, shapeArgError } from '../shared.js'
import { cardTitle } from '../panel.js'
// [macro-fusion 0.2.138] 读到一条退位的记忆时，把「该去读哪一条」一起给出来。
import { workspaceOfExec } from '../dreamledger.js'
import { successionNote } from '../chain.js'
// [macro-fusion 0.2.156] 谱系的另一半：这条从哪来、为什么在库里、还有没有人用过。
import { provenanceNote } from '../provenance.js'
// [0.73.0] 原文锚点与正文指纹：引用要能回到原话，正文要能对上写入时的那一版。
import { anchorNote } from '../anchors.js'
import { evidenceNote } from '../assurance.js'
// [macro-fusion 0.2.109] 读一条连带邻居，是单次调用里最容易超预算的一支；够大就报成本。
// [macro-fusion 0.2.112] 这一支也吃 budget：正文一个字都不截，只能砍邻居——砍到底还放不下就只给骨架。
import { readCostTail, budgetOf, estTokens, fmtTokens } from '../tokencost.js'
// [macro-memory 0.19.0 · W5 F1] 写入时切过槽位的，读的时候把那一行带回来。
import { slotsNote } from '../slots.js'
// [0.49.0 · W6 F9] 到期只提醒：读到过期条时说清「别当现状」，但不否定这条记忆、不删除。
import { expiryClockOf, expiryNoteFor, expiryOn } from '../expiry.js'
// [blueprint 0.1.0] 人画的树：这条挂在谁下面、下面挂着谁。
import { treeNote } from '../tree.js'
import { charCount, clipText } from '../clip.js'
import { excerptOriginal } from '../../../vendor/meow-memory/lib/excerpt.js'

/** 骨架只留正文第一行的前这么多字：够认出是哪条，又不会把半截正文卖成全貌。 */
const SKELETON_HEAD = 120

/** 砍邻居的阶梯：先照 caller 要的条数给，再 6 / 3 / 1 / 0，最多实测三次（每次都真取一次）。 */
const NEIGHBOR_LADDER = [6, 3, 1, 0]
const LADDER_TRIES = 3
/** First-layer read cap; callers open the whole body with mode:"full" when precision matters. */
export const READ_EXCERPT_CHARS = 320

function termsOfQuery(query) {
  const out = []
  const seen = new Set()
  const add = (t) => {
    const k = t.toLowerCase()
    if (k.length > 0 && !seen.has(k)) { seen.add(k); out.push(k) }
  }
  const q = String(query ?? '').trim()
  if (q) add(q)
  for (const part of q.split(/[\s,，、;；:：/|]+/)) add(part)
  for (const run of q.match(/[\u3400-\u9fff]{2,}/g) ?? []) {
    for (let i = 0; i + 1 < run.length; i += 1) add(run.slice(i, i + 2))
  }
  return out.slice(0, 24)
}

/** Find a verbatim section: a markdown heading, a named paragraph, or `pN` (1-based). */
function sectionOf(content, selector) {
  const source = String(content ?? '')
  const want = String(selector ?? '').trim().replace(/^#{1,6}\s*/, '').toLowerCase()
  if (!want) return null
  const lines = source.split('\n')
  const headings = []
  let at = 0
  for (const line of lines) {
    const m = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/)
    if (m) headings.push({ level: m[1].length, title: m[2].trim(), start: at, bodyStart: at + line.length + 1 })
    at += line.length + 1
  }
  const orderedHeadings = headings
    .map((h, i) => ({ h, i, exact: h.title.toLowerCase() === want }))
    .filter(({ h, exact }) => exact || h.title.toLowerCase().includes(want))
    .sort((a, b) => Number(b.exact) - Number(a.exact) || a.i - b.i)
  for (const { h, i } of orderedHeadings) {
    let end = source.length
    for (let j = i + 1; j < headings.length; j += 1) {
      if (headings[j].level <= h.level) { end = headings[j].start; break }
    }
    const rawEnd = Math.min(source.length, end)
    let e = rawEnd
    while (e > h.start && /\s/.test(source[e - 1])) e -= 1
    return { title: h.title, start: h.start, end: e, text: source.slice(h.start, e) }
  }
  // Unstructured entries: a selector names a paragraph. pN is a 1-based paragraph index.
  // A paragraph is a run of non-empty lines separated by blank lines. For a
  // single-newline legacy entry that has no blank-line paragraphs, each
  // non-empty line is a selectable paragraph instead of one giant whole-body p1.
  const blocks = []
  let lineAt = 0
  let current = null
  for (const line of source.split('\n')) {
    const blank = line.trim().length === 0
    if (blank) {
      if (current) { blocks.push(current); current = null }
    } else if (current) {
      current.end = lineAt + line.length
      current.text = source.slice(current.start, current.end)
    } else {
      const lead = line.length - line.trimStart().length
      current = { start: lineAt + lead, end: lineAt + line.length, text: source.slice(lineAt + lead, lineAt + line.length) }
    }
    lineAt += line.length + 1
  }
  if (current) blocks.push(current)
  const paras = blocks.length <= 1
    ? source.split('\n').map((line, i, lines) => {
        if (line.trim().length === 0) return null
        let before = 0
        for (let j = 0; j < i; j += 1) before += lines[j].length + 1
        const lead = line.length - line.trimStart().length
        const start = before + lead
        return { start, end: before + line.length, text: source.slice(start, before + line.length) }
      }).filter(Boolean)
    : blocks
  const byIndex = want.match(/^p(\d+)$/)
  if (byIndex) {
    const p = paras[Number(byIndex[1]) - 1]
    if (p) return { title: '第 ' + Number(byIndex[1]) + ' 段', ...p }
  }
  const p = paras.find((one) => one.text.toLowerCase().includes(want))
  return p ? { title: '含「' + selector + '」的段落', ...p } : null
}

function leanRead(main, args, maxChars, hint) {
  const v = main.value ?? {}
  const content = String(v.content ?? '')
  const fullText = String(main.text ?? '').trim()
  const header = [`[${String(v.level ?? '')}] ${String(v.title ?? '')}（${String(v.status ?? '')}）`]
  if (v.project) header.push(`项目：${String(v.project)}`)
  if (v.goal) header.push(`目标：${String(v.goal)}`)
  const noteLines = [v.note, v.asOfNote].filter((x) => typeof x === 'string' && x.trim()).map(String)
  if (!args.section && !args.query && content.length <= maxChars) return fullText

  let title = ''
  let body = ''
  let gap = ''
  if (args.section) {
    const found = sectionOf(content, args.section)
    if (!found) {
      const headings = [...content.matchAll(/^#{1,6}\s+(.+?)\s*#*\s*$/gm)].slice(0, 12).map((m) => m[1])
      return [
        ...header,
        ...noteLines,
        `没有找到章节「${args.section}」：本次只返回定位结果，不把别的章节冒充这一节。`,
        headings.length > 0 ? `可用章节：${headings.join('；')}` : '这条原文没有 Markdown 标题，可改用段落关键词、pN，或 mode:"full"。',
        `原文共 ${content.length} 字符；展开入口：memory_read(id="${v.id}", section="章节名") 或 memory_read(id="${v.id}", mode="full")。`,
      ].join('\n')
    }
    title = `原文章节：${found.title}`
    body = found.text
    gap = `章节位于原文 UTF-16 ${found.start}–${found.end}；其余 ${Math.max(0, content.length - (found.end - found.start))} 字符未带入，需要时 mode:"full" 或再读指定章节。`
  } else {
    const terms = args.query ? termsOfQuery(args.query) : []
    const ex = excerptOriginal(content, terms, { maxChars })
    title = ex.kind === 'full'
      ? '原文全文（整条原样保留）'
      : ex.kind === 'head'
        ? (args.query ? '原文摘录（无词面命中，仅给开头片段）' : '原文摘录（未给定位词，仅给开头片段）')
        : '原文摘录（围绕查询词，逐字保留）'
    body = ex.text
    const ranges = ex.excerpts.map((r) => `${r.start}–${r.end}`).join('、')
    const missing = ex.sourceChars - ex.excerpts.reduce((n, r) => n + r.end - r.start, 0)
    gap = `摘录区间（UTF-16）：${ranges}；原文共 ${ex.sourceChars} 字符，尚有 ${Math.max(0, missing)} 字符未带入。`
  }
  return [
    ...header,
    ...noteLines,
    title,
    body,
    gap,
    `需要精确数字、条件、否定或历史原话时展开全文：memory_read(id="${v.id}", mode:"full")；指定章节：section:"章节名"；按词定位：query:"关键词"。`,
    hint,
  ].filter((s) => s !== '').join('\n')
}

/**
 * [macro-fusion 0.4.0] 正文里带巩固句时，抬头先说清「它是材料，不是现状」。
 *
 * 与 successionNote 的区别是「退位」和「归档」的区别：取代会改 status（读到它基本是走错门），
 * 巩固不改 status（这条还活着，细节只在这里，只是结论已经收到别处去了）。所以两句话不能合并：
 * 把巩固说成「已作废」会让人不敢用这条的细节，把取代说成「已归档」会让人以为结论还在原处。
 */
// [local-patch 2026-12-20 P689] 标题按 24 个码点收口，极端表情组合最多占 48 个 UTF-16 单元。
const CONSOLIDATED_RE = /（已巩固进：([0-9a-z]{8})(?:「([^」]{0,48})」)?，(\d{4}-\d{2}-\d{2})）/i
export function consolidatedNote(content) {
  const m = String(content ?? '').match(CONSOLIDATED_RE)
  if (!m) return ''
  const target = m[2] ? `${m[1]}「${m[2]}」` : m[1]
  return `这条是历史材料（${m[3]} 被收进 ${target}）：它没作废，细节只在这里；但要看现在的口径，读那一条。`
}

export function createRead({ flow, config = {}, meowDir = () => '.dsh-meow' }) {
  return {
    name: 'memory_read',
    description:
      '按需读记忆：默认给元数据、原文摘录和展开入口；mode:"full" 展开完整正文，section 读指定章节，query 定位相关原文。星图邻居默认不带，需要关联时传 neighbors（如 6）；给 budget 按预算收紧邻居，正文不冒充全文。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: '记忆 id。' },
        neighbors: { type: 'integer', description: '星图邻居；默认 0=不带，按需传 1–40。' },
        mode: { type: 'string', enum: ['excerpt', 'full'], description: '默认 excerpt 摘录/章节；full 全文。' },
        section: { type: 'string', description: '读章节：标题（可部分）、段落关键词或 pN。' },
        query: { type: 'string', description: '按词定位摘录；section 优先。' },
        history: {
          type: 'boolean',
          description: '版本历史（各段首句，≤10）。',
        },
        as_of: {
          type: 'string',
          description: '按某刻读：YYYY-MM-DD 或时区 ISO；默认现在。',
        },
        budget: {
          type: 'integer',
          description: '回执 token 上限；不给不限额；装不下给骨架与展开入口。',
        },
      },
      required: ['id'],
    },
    output: TEXT_OUT,
    async execute(args, exec) {
      // [local-patch 2026-12-14 P215] as_of 非字符串时原先整条省略，读成当前版本且一字不说；
      // 与 memory_search 的 P189 同口径：形状不对就拒绝，不装成「没给」。
      if (args.as_of !== undefined && args.as_of !== null && typeof args.as_of !== 'string') {
        throw shapeArgError('memory_read', 'as_of', args.as_of, '一条都没读')
      }
      if (args.mode !== undefined && args.mode !== null && args.mode !== 'excerpt' && args.mode !== 'full') {
        throw new Error(`memory_read：mode 只接受 "excerpt" 或 "full"，你给的是 ${JSON.stringify(args.mode)}——一条都没读。`)
      }
      for (const key of ['section', 'query']) {
        if (args[key] !== undefined && args[key] !== null && typeof args[key] !== 'string') {
          throw shapeArgError('memory_read', key, args[key], '一条都没读')
        }
      }
      // [local-patch 2026-12-13 P77] as_of 原先在融合层被静默丢掉：用户以为读的是那一刻的版本。
      const main = await flow.call(
        'memory_read',
        {
          id: args.id,
          ...(boolArg('memory_read', 'history', args.history, false) ? { history: true } : {}),
          ...(typeof args.as_of === 'string' && args.as_of.trim().length > 0 ? { as_of: args.as_of } : {}),
        },
        exec,
      )
      // [macro-fusion 0.2.52] 上游一个字都不给时，空字符串会被读成「这条记忆是空的」。
      let said = String(main.text ?? '').trim()
      if (said.length === 0) {
        return '读取这次没有任何回执（既没有正文，也没说为什么没有）——这不是「这条记忆是空的」：先用 memory_search 或 memory_project 确认 id，再读一次。'
      }
      if (main.value?.found === false) return said
      const fullHint = said.split('\n').filter((line) => line.includes('如果确实需要更多细节')).join('\n')
      const wantFull = args.mode === 'full' || boolArg('memory_read', 'history', args.history, false)
      if (!wantFull) said = leanRead(main, args, READ_EXCERPT_CHARS, fullHint)
      const historical = typeof args.as_of === 'string' && args.as_of.trim().length > 0
      // [local-patch 2026-12-16 P400] 短前缀在 meow 已解析成完整 id；后续附注与星图查询统一用完整 id。
      const readId = String(main.value?.id ?? args.id)
      await flow.flushLinks(exec)
      // [macro-fusion 0.2.138] 链上那两行并进正文：它属于「这条记忆现在是什么样」，
      // 不是附加说明——预算按含链的长度算，砍邻居时也不会把它砍掉。
      const chain = successionNote({
        workspace: workspaceOfExec(exec),
        dir: typeof meowDir === 'function' ? meowDir() : '.dsh-meow',
        id: readId,
        // [local-patch 2026-12-16 P365] 取代链也是读：不能把别人 private 的旧条带进回执。
        hidden: exec?.visibility?.hidden ?? null,
        // [local-patch 2026-12-13 P85] 回溯读旧版本时，「谁接手了它」按那一刻算
        asOf: expiryClockOf(args.as_of) ?? 0,
      })
      // [macro-fusion 0.2.156] 来源一行同理并进正文：正文回答「它说了什么」，这一行回答
      // 「凭什么信它、它从哪来」。同样按含它的长度算预算，砍邻居时不会被砍掉。
      let prov = provenanceNote({
        workspace: workspaceOfExec(exec),
        dir: typeof meowDir === 'function' ? meowDir() : '.dsh-meow',
        id: readId,
        hidden: exec?.visibility?.hidden ?? null,
      })
      // [0.73.0] 原文锚点 + 正文指纹比对。回溯读旧版（as_of）不比指纹：指纹记的是最新那一版。
      const anchor = anchorNote({
        workspace: workspaceOfExec(exec),
        dir: typeof meowDir === 'function' ? meowDir() : '.dsh-meow',
        id: readId,
        content: typeof args.as_of === 'string' && args.as_of.trim().length > 0 ? null : main.value?.content,
      })
      // [P559] 证据等级只认真正读出的那条：可见性已由上游判过；回溯旧版不拿当前依据替它作证。
      const evidence = evidenceNote({
        workspace: workspaceOfExec(exec),
        dir: typeof meowDir === 'function' ? meowDir() : '.dsh-meow',
        id: readId,
        content: typeof args.as_of === 'string' && args.as_of.trim().length > 0 ? null : main.value?.content,
      })
      prov = [prov, anchor, evidence].filter(Boolean).join('\n')
      // [macro-memory 0.19.0 · W5 F1] 写入时切过槽位的，这里补一行「这条的结构」。
      // 它并进 extras 而不是另起一段：预算按含它的长度算，砍邻居时不会被砍掉——
      // 槽位是这条记忆自己的属性，砍掉它等于把正文削了一半。
      // [local-patch 2026-12-20 P641] memory_slots 只有当前解读；历史正文不附当前槽位。
      const slot = historical ? '' : slotsNote({
        workspace: workspaceOfExec(exec),
        dir: typeof meowDir === 'function' ? meowDir() : '.dsh-meow',
        id: readId,
      })
      // [0.49.0 · W6 F9] 到期提醒是这条记忆自己的时间属性：并进 extras，砍邻居时不会被砍掉。
      const expiry = expiryOn(config)
        ? expiryNoteFor({
            workspace: workspaceOfExec(exec),
            dir: typeof meowDir === 'function' ? meowDir() : '.dsh-meow',
            id: readId,
            // [local-patch 2026-12-13 P83] 读旧版本时，到期也按那一刻算
            now: expiryClockOf(args.as_of) ?? Date.now(),
          })
        : ''
      // [blueprint 0.1.0] 树是这条记忆自己的结构属性：并进正文（在 bodyEst 之前），砍邻居时不会被砍掉。
      const tree = treeNote({
        workspace: workspaceOfExec(exec),
        dir: typeof meowDir === 'function' ? meowDir() : '.dsh-meow',
        id: readId,
        // [local-patch 2026-12-16 P398] 蓝图树的父/子标题同样不能跨 private 边界。
        hidden: exec?.visibility?.hidden ?? null,
      })
      const extras = [consolidatedNote(main.value?.content), prov, chain, slot, expiry].filter(Boolean).join('\n')
      if (extras.length > 0) said = `${said}\n\n${extras}`
      if (tree) said = `${said}\n${tree}`
      // [macro-fusion 0.2.62] 以前这里先把 neighbors 塞进 Number()，再拿「不是有限数、或者
      // 小于等于 0」做一句提前返回：非数字、负数、你自己要 0 三种情况压成同一个结果——
      // 没有邻居段。读的人只会得到「这条记忆没有邻居」这个错结论（DESIGN §72）。
      const nb = countParam('neighbors', args.neighbors, { min: 0, max: 40, def: 0 })
      const budget = budgetOf(args.budget)

      /** 按条数真取一次邻居段；0 条不打扰星图（问它要 0 条本来也问不出东西）。 */
      const withNeighbors = async (count) => {
        if (count <= 0) return { text: said, section: '' }
        const inspect = await flow.tryCall('nebula_inspect', { id: readId, neighbors: count }, exec, '星图邻居')
        const section = neighborSection(inspect.text)
        // [macro-fusion 0.2.77] 没拿到邻居段时以前一声不吭（那句失败说明被拼掉的），
        // 读者会把「没带到」读成「这条记忆没有邻居」。三种情况三种话，见 neighborGapNote。
        const gap = neighborGapNote(section, inspect.def !== undefined, inspect.text)
        return { text: [said, section, gap].filter(Boolean).join('\n\n'), section }
      }

      // 没给预算：老样子，够大就报成本（省 token 的工具自己也要能报账）。
      // budget 给的「不是数字 / 太小」也走这条路——那种 note 必须带出来，不然等于悄悄忽略了他给的数。
      if (budget.value === null) {
        if (nb.value <= 0) return [said, nb.note, budget.note].filter(Boolean).join('\n\n')
        const got = await withNeighbors(nb.value)
        return readCostTail([got.text, nb.note, budget.note].filter(Boolean).join('\n\n'))
      }

      const bodyEst = estTokens(said)
      // 正文是 caller 要的东西，一个字都不能裁：裁一半他会当全文用。装不下就只给骨架。
      if (bodyEst > budget.value) {
        return skeletonOf(said, { budget: budget.value, bodyEst, budgetNote: budget.note, nbNote: nb.note })
      }

      // 正文装得下：从 caller 要的条数往下试，第一次装下就停——每一档都是一次真取、一次实测。
      const ladder = [nb.value, ...NEIGHBOR_LADDER]
        .filter((n, i, arr) => n <= nb.value && arr.indexOf(n) === i)
        .slice(0, LADDER_TRIES)
      let picked = null
      for (const count of ladder) {
        const got = await withNeighbors(count)
        const text = [got.text, nb.note].filter(Boolean).join('\n\n')
        if (estTokens(text) <= budget.value) {
          picked = { count, text, est: estTokens(text) }
          break
        }
      }
      // nb=0 时阶梯只有 [0]，正文已经过了预算，所以这里只是兜底：绝不返回半截正文。
      if (picked === null) picked = { count: 0, text: said, est: bodyEst }

      const cutNote = picked.count === nb.value ? '' : `邻居 ${nb.value}→${picked.count} 条才装下`
      const costNote = `≈${fmtTokens(picked.est)} token／预算 ${budget.value}`
      const withTail = `${picked.text}\n\n（${costNote}${cutNote ? `；${cutNote}` : '，装下了'}）`
      // 砍了邻居就必须说（改过就要交代）；没砍时这句账要装得进预算才加——
      // 正文已经装下，别为一句说明把它挤出去。
      if (cutNote) return withTail
      return estTokens(withTail) <= budget.value ? withTail : picked.text
    },
    presentCall(args) {
      return { card: 'generic', title: cardTitle('读取记忆', args.id), kind: 'read' }
    },
  }
}

/**
 * [macro-fusion 0.2.112] 预算连正文都装不下时的形态：一行标题 + 一句为什么没给全文。
 *
 * 为什么不像别的工具那样「缩到最小再给」：读的正文就是 caller 要的东西，缩了等于给假货——
 * 半截记忆会被当成完整记忆用，这比不给更坏。所以这里给的是**指路**：正文多长、缺口多少、
 * 怎么看到全文（抬预算 / 先搜摘要）。
 */
function skeletonOf(said, { budget, bodyEst, budgetNote, nbNote }) {
  const first = said.split('\n').map((line) => line.trim()).find((line) => line.length > 0) ?? ''
  const head = clipText(first, SKELETON_HEAD)
  const over = estTokens(head) > budget
  return [
    head,
    '',
    `这份回执共 ${charCount(said)} 字（≈${fmtTokens(bodyEst)} token），比你给的预算 ${budget} token 大——这次没有裁出半截正文：摘录已标缺口，全文模式会更长。要看这份回执就把 budget 提到 ≥${bodyEst}；要展开原文用 memory_read({ id, mode:"full" })。`,
    over ? '连上面那一行标题都超过你给的预算了；但不写这句，你就会把骨架当成全文。' : '',
    budgetNote,
    nbNote,
  ]
    .filter(Boolean)
    .join('\n')
}
