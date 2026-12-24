import { IMPORTANCE_MAX, IMPORTANCE_MIN, KEYWORD_CAP, coerceNumber, normalizeKeywords } from '../../../vendor/meow-memory/lib/index.js'
import { TEXT_OUT, boolArg, pick, hiddenHit, shapeOf } from '../shared.js'
import { SCOPES } from '../../core/owner.js'
import { LINKS_SCHEMA } from '../linkflow.js'
import { cardTitle } from '../panel.js'
import { workspaceOfExec } from '../dreamledger.js'
import { projectIndex } from '../projects.js'
import { canonicalizeProjectField, projectCanonicalNote } from '../project-registry.js'
// [0.38.0 · L0] 入库检测：改正文也走同一句提示，正文一个字不动。
import { secretNote } from '../secret.js'
// [0.47.0] 改内容只换 last_editor，不碰 owner/scope/visibility——与 core 的 recordOwnership 同口径。
import { touchOwnerFor, ownerStoreFor, inheritOwnerFor } from '../visibility.js'
// [macro-fusion 0.2.138] 回执补一行「这条在取代链上的位置」（只在真有链时才出现）。
import { SUPERSEDE_MARK, successionNote, supersededBy } from '../chain.js'
// [0.49.0 · W6 F9] 改正文时可以顺带改到期提示；只落宏层旁表，不碰 vendor 表。
// [local-patch 2026-12-16 P403] restore:N 还要把旧版留底时的到期快照一起恢复。
import { expiryAfterWrite, expiryOn, readExpiry, restoreExpirySnapshot } from '../expiry.js'
// [0.59.2 · P1] 正文改了，槽位必须跟着改；切不出来就把旧槽位删掉（见 slotsAfterContent）。
import { deleteSlots, readSlots, saveSlots, slotsLineOf, slotsOf } from '../slots.js'
import { saveAnchor } from '../anchors.js'
import { EVIDENCE_LEVELS, evidenceSavedNote, normalizeEvidenceLevel, saveEvidence } from '../assurance.js'
// [macro-fusion 0.2.157] 可更新性的两半：按句改（便宜）＋改前留一版（改坏了能退）。
import {
  REVISION_KEEP,
  appendTo,
  applyPatches,
  currentRow,
  dropPrivateEraHistory,
  revisionCount,
  revisionRecord,
  resyncValidityCurrent,
  rewriteGuard,
  saveRevision,
  shrinkGuard,
} from '../revisions.js'

import { clipCounted } from '../clip.js'

const PATCH_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['find'],
    properties: {
      find: { type: 'string', description: '要改掉的那一段原文（必须在正文里唯一出现）。' },
      replace: { type: 'string', description: '换成什么；空串＝删掉这一段。' },
    },
  },
  description: '按句改：只给要改的那一句，不用把整段正文重发一遍（≤10 条，find 必须唯一命中）。',
}

function missingText(missing) {
  // 0.53.1：这两句原来不带「这次没改」前缀，`updateAnswerKind()` 认不出来 → CLI 退 0，
  // 脚本以为改成了。所有「一个字都没写」的早退都必须以这五个字开头。
  if (missing === 'no-db') return '这次没改：这个工作区里还没有记忆库（.dsh-meow/memory.db）——没有可改的东西，这次一个字都没写。'
  if (missing === 'not-found') return '找不到这条记忆（七层表里都没有这个 id）。先用 memory_read 确认 id，别拿猜测去改。'
  if (missing === 'bad-arg') return 'id 是空的，没改。'
  if (missing.startsWith('ambiguous')) {
    const n = missing.includes(':') ? missing.slice('ambiguous:'.length) : ''
    return `这次没改：这个短 id 命中了 ${n || '多'} 条记忆，先用 memory_read 看清完整 id 再改——一个字都没写。`
  }
  if (missing.startsWith('read-failed')) return `这次没改：读不到这条记忆现在的正文（${missing.slice('read-failed:'.length).trim()}），所以没敢动手——一个字都没写。`
  return `读不到这条记忆（${missing}），没改。`
}

/**
 * [0.59.2 · P1] 改完正文重算槽位。
 *
 * 病（2026-12-10 审查）：`saveSlots` 只在 `remember` 里调一次，`memory_update` 改正文时
 * 一个字都不写槽位表。而读出侧（`slots.js` 的 `slotsNote`）只认表、不认正文——于是改完
 * 正文，`memory_read` 仍原样印旧的一组「主体/事件/时间/结论」，读者没有任何理由怀疑它。
 *
 * 三条纪律：
 *  ① 只认**库里现在这一行**：改完重新读一次，`content` 与库里不一致就什么都不做——
 *     上游没写进去（或写了又改），拿旧槽位冒充等于撒谎；
 *  ② 切不出来就删行，不留旧解读（理由见 `slots.deleteSlots` 的注释）；
 *  ③ 失败要说话：槽位是装饰，但「没清掉」「没更新」不能伪装成成功，旧解读还留在表里。
 */
function slotsAfterContent({ workspace, dir, id, content }) {
  if (typeof content !== 'string' || content === '') return ''
  const cur = currentRow({ workspace, dir, id })
  if (cur.missing.length > 0 || cur.row === null) return ''
  if (cur.row.content !== content) return ''
  const slots = slotsOf(cur.row.content)
  if (slots === null) {
    const hadSlots = readSlots({ workspace, dir, id: cur.row.id }).slots !== null
    const removed = deleteSlots({ workspace, dir, id: cur.row.id })
    if (!removed) return '⚠️ 槽位这次没清掉：槽位表写不进去，旧槽位还在，memory_read 仍会印与正文不符的旧解读。'
    // deleteSlots 报的是 SQL 成功；本来就没有解读时不能声称清掉过旧槽位。
    return hadSlots ? '🧩 槽位已清掉：改完的正文切不出「主体/事件/时间/结论」，原来那组描述的是旧正文，留着只会误导。' : ''
  }
  const saved = saveSlots({ workspace, dir, id: cur.row.id, level: cur.row.level, slots })
  return saved
    ? `🧩 正文改了，槽位跟着重算 —— ${slotsLineOf(slots)}`
    : '⚠️ 槽位这次没更新：槽位表写不进去，memory_read 可能仍印旧正文的槽位。'
}

export function createUpdate({ flow, config = {}, meowDir = () => '.dsh-meow' }) {
  return {
    name: 'memory_update',
    description:
      '改一条已有记忆：内容/状态/关键词/归属/重要性。active 在用、stale 完结、archived 作废；已被取代的旧条只能用 memory_remember 追加新条恢复。用 patch（{find,replace}）改一句或用 append 追加一段，不必重发全文；旧正文留底，restore:N 可回退。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: '记忆 id。' },
        content: { type: 'string', description: '新内容（整体替换；与 patch/append/restore 互斥）。' },
        patch: PATCH_SCHEMA,
        append: { type: 'string', description: '在正文末尾追加一段（空行分隔；与 content/patch/restore 互斥）。' },
        restore: {
          type: 'integer',
          description: `退回到留底的第 N 版（1=改之前那一版，最多 ${REVISION_KEEP} 版）。退回前会把现在这版再留一次底。`,
        },
        allowShrink: { type: 'boolean', description: '允许改完比原文短三成以上（默认拦下，防「改一句」变成「整段删」）。' },
        rewrite: { type: 'boolean', description: '整段重写一条 lesson 的正文（lesson 超过 120 字时默认不认整段替换，改用 patch/append；确实要重写才带这个）。' },
        status: { type: 'string', enum: ['active', 'stale', 'archived'], description: '新状态。已被取代的退位旧条不能原地改回 active；恢复旧说法要追加新条并 supersedes 当前继任者。' },
        scope: {
          type: 'string',
          enum: ['private', 'workspace', 'global'],
          description: '改可见范围：private 只给写它的那个 agent，workspace 同一个工作区都能读，global 跨工作区。只有写它的 agent 能改。',
        },
        importance: { type: 'integer', description: '新重要性。' },
        goal: { type: 'string', description: '新的 topic 目标句。' },
        project: { type: 'string', description: '新项目归属；传空字符串清空归属。' },
        keywords: { type: 'array', items: { type: 'string' }, description: '新关键词列表（不传=不改）。' },
        // [0.49.0 · W6 F9] 与 remember 同一套解析；传 none 清除。
        expires_hint: {
          type: 'string',
          description: '到期提示；none 清除',
        },
        links: LINKS_SCHEMA,
        evidence_level: { type: 'string', enum: EVIDENCE_LEVELS, description: '证据等级（只写宏层旁表）：reported=agent自报、candidate=待证候选、verified=已核验、disputed=已被反驳或纠正。后两者必须附 evidence_ref。可单独调用，也可和正文更新一起绑定新正文；改正文却没给新等级时，旧核验自动失效。' },
        evidence_ref: { type: 'string', description: '证据依据（≤240字）：原始输出、独立复测命令与读数、或用户纠正内容。必须配 evidence_level。' },
      },
      required: ['id'],
    },
    output: TEXT_OUT,
    async execute(args, exec) {
      const workspace = workspaceOfExec(exec)
      const dir = typeof meowDir === 'function' ? meowDir() : '.dsh-meow'
      const hasContent = typeof args.content === 'string' && args.content.trim() !== ''
      // [local-patch 2026-12-14 P174] patch 给了但形状不对：以前 filter 直接把它变成空数组，
      // 回执念「只给了 id，别的字段一个都没带」——把「给错了」说成「没给」。
      if (args.patch !== undefined && args.patch !== null) {
        if (!Array.isArray(args.patch)) {
          return `这次没改：patch 要给成数组（[{find: "旧句", replace: "新句"}]），你给的是 ${shapeOf(args.patch)}——这跟「没给」不是一回事。把每条都写成对象再调一次。`
        }
        if (args.patch.length === 0) {
          return '这次没改：patch 是空数组，里面一句要改的都没有。要整段换正文用 content，要在末尾补一段用 append——空数组不等于「改好了」。'
        }
        const shaped = args.patch.filter((one) => one && typeof one === 'object' && !Array.isArray(one)).length
        if (shaped < args.patch.length) {
          return `这次没改：patch 里有 ${args.patch.length - shaped} 条不是「{find: 旧句, replace: 新句}」这样的对象，到了库门口也认不出要改哪一句。把每条都写成对象再调一次。`
        }
        // [local-patch 2026-12-14 P219] find:5 被折成空串后回的是「find 是空串」，replace:5
        // 被说成「没写 replace」——给了但类型不对，要按形状说，不许说成空/漏写。
        for (let i = 0; i < args.patch.length; i += 1) {
          const one = args.patch[i]
          if (typeof one.find !== 'string') {
            return `这次没改：第 ${i + 1} 条 patch 的 find 要给成字符串（要改掉的那段原文），你给的是 ${shapeOf(one.find)}——这跟「没给 find」不是一回事。把每条都写成 {find: "旧句", replace: "新句"} 再调一次。`
          }
          if (one.replace !== undefined && typeof one.replace !== 'string') {
            return `这次没改：第 ${i + 1} 条 patch 的 replace 要给成字符串（要换成什么；删掉这一段请传空串 ""），你给的是 ${shapeOf(one.replace)}——这跟「没写 replace」不是一回事。`
          }
        }
      }
      // [local-patch 2026-12-14 P219] content/append 给数字或数组时，以前被当成「没给」，
      // 回执说「只给了 id，别的字段一个都没带」；links 给非数组也会先走一遍空白 update 再说。
      if (args.content !== undefined && args.content !== null && typeof args.content !== 'string') {
        return `这次没改：content 要给成字符串（整段新正文），你给的是 ${shapeOf(args.content)}——这跟「没给 content」不是一回事，别的字段这次也一条都没动。`
      }
      if (args.append !== undefined && args.append !== null && typeof args.append !== 'string') {
        return `这次没改：append 要给成字符串（要追加到末尾的一段话），你给的是 ${shapeOf(args.append)}——这跟「没给 append」不是一回事，别的字段这次也一条都没动。`
      }
      if (args.links !== undefined && args.links !== null && !Array.isArray(args.links)) {
        return `这次没改：links 要给成数组（邻居 id，或 {id, note} 对象），你给的是 ${shapeOf(args.links)}——这次一条都没连，别的字段也一条都没动。把 links 写成数组再调一次。`
      }
      // [local-patch 2026-12-14 P190] 这几个字段只有 remember 写入时能定；以前跟没给一样被丢掉，
      // 回执还说「只给了 id，别的字段一个都没带」。
      const WRITE_ONLY = { subcategory: '子类', docId: '文档 id', docTitle: '文档标题', corrected: '纠正标记', overwrite: '覆盖开关' }
      for (const [key, label] of Object.entries(WRITE_ONLY)) {
        if (args[key] !== undefined && args[key] !== null) {
          return `这次没改：${label}（${key}）只在 memory_remember 写入时能定，memory_update 改不了它——这跟「没给」不是一回事，别的字段这次也一条没动。`
        }
      }
      if (args.goal !== undefined && args.goal !== null && typeof args.goal !== 'string') {
        return `这次没改：goal 要给成字符串（新的目标句），你给的是 ${shapeOf(args.goal)}——这跟「没给」不是一回事。`
      }
      if (args.expires_hint !== undefined && args.expires_hint !== null && typeof args.expires_hint !== 'string') {
        return `这次没改：expires_hint 要给成字符串（到期提示，none 表示清除），你给的是 ${shapeOf(args.expires_hint)}——这跟「没给」不是一回事。`
      }
      // [P559] 旁表字段也在动库前验形；不让一段无效的依据先触发正文更新或清掉原等级。
      let evidenceAsked = ''
      let evidenceRef = ''
      if (args.evidence_level !== undefined && args.evidence_level !== null) {
        if (typeof args.evidence_level !== 'string') return `这次没改：evidence_level 要给成字符串（${EVIDENCE_LEVELS.join(' / ')}），你给的是 ${shapeOf(args.evidence_level)}。`
        evidenceAsked = normalizeEvidenceLevel(args.evidence_level)
        if (evidenceAsked === '') return `这次没改：evidence_level 只认 ${EVIDENCE_LEVELS.join(' / ')}，收到的是「${String(args.evidence_level)}」。没有动正文、状态或原证据等级。`
      }
      if (args.evidence_ref !== undefined && args.evidence_ref !== null && typeof args.evidence_ref !== 'string') {
        return `这次没改：evidence_ref 要给成字符串（依据摘要），你给的是 ${shapeOf(args.evidence_ref)}。`
      }
      evidenceRef = typeof args.evidence_ref === 'string' ? args.evidence_ref.trim() : ''
      if (evidenceRef !== '' && evidenceAsked === '') return '这次没改：evidence_ref 必须配 evidence_level，单独给依据不猜该升级还是降级。'
      if ((evidenceAsked === 'verified' || evidenceAsked === 'disputed') && evidenceRef === '') {
        return `这次没改：evidence_level=${evidenceAsked} 必须同时给 evidence_ref，说明${evidenceAsked === 'verified' ? '独立复测或原始证据是什么' : '用户纠正了什么或哪份新证据与它冲突'}。原等级、正文都没有动。`
      }
      // [local-patch 2026-12-14 P216] Number(true)=1、Number(["1"])=1 会把 restore 当成退第 1 版，
      // 以前默不作声退掉一版；形状不对要在动库之前说清。
      if (args.restore !== undefined && args.restore !== null && typeof args.restore !== 'number' && typeof args.restore !== 'string') {
        return `这次没改：restore 要给成 1–${REVISION_KEEP} 的整数（1 是改之前那一版），你给的是 ${shapeOf(args.restore)}——这跟「没退版本」不是一回事。`
      }
      // [local-patch 2026-12-14 P203] allowShrink/rewrite 以前直接按真值用：字符串 "no" 也是真，
      // 「不许缩短」被读成「可以缩短」，280 字正文一次被压成 1 个字。P183 起字符串布尔按词表认，
      // 这里走同一把尺子（"yes"/"no"/"true"/"false" 认，「大概吧」拒绝）。
      for (const field of ['allowShrink', 'rewrite']) {
        if (args[field] !== undefined && args[field] !== null) {
          const said = boolArg('memory_update', field, args[field])
          if (said !== args[field]) args = { ...args, [field]: said }
        }
      }
      const patches = Array.isArray(args.patch) ? args.patch.filter((one) => one && typeof one === 'object') : []
      // [local-patch 2026-12-13 P57] 只给 find、漏写 replace：以前按空串处理，等于**静默删掉**
      // 那一段，回执还是「✅ 已更新」。删是合法操作，但要说出口：想删就把 replace 写成 ""。
      const barePatch = patches.findIndex((one) => typeof one.replace !== 'string')
      if (barePatch >= 0) {
        return `这次没改：第 ${barePatch + 1} 条 patch 只给了 find、没写 replace。要删掉这一段就把 replace 写成空串（replace: ""），要改就写清换成什么——少写一个键不等于「删掉」，这里不替你猜。`
      }
      const wantsAppend = typeof args.append === 'string' && args.append.trim() !== ''
      const wantsRestore = args.restore !== undefined && args.restore !== null
      const wantsLocal = patches.length > 0 || wantsAppend || wantsRestore

      // 两种意图不许混：一边给整段新正文、一边给「改哪一句」，模型自己都没想清楚哪个算数。
      // [local-patch 2026-12-13 P113] content 只给空白时 hasContent 为假，payload 里干脆没有 content，
  // 上游只能回「（只给了 id，别的字段一个都没带。）」——明明给了，只是没内容。
  if (typeof args.content === 'string' && !hasContent) {
    const others = ['status', 'importance', 'project', 'keywords', 'goal'].some((k) => args[k] !== void 0 && args[k] !== null)
    if (!others && !wantsLocal) {
      return `这次没改：content 给的是「${args.content}」——只有空白（空格 / 换行）。空白当成没给，正文没有动，updated_at 也没动。真要改正文就把新内容写进来；只想改状态 / 项目 / 关键词 / 重要性就别带 content。`
    }
  }
  if (wantsLocal && hasContent) {
        return '这次没改：content（整段替换）和 patch/append/restore（局部修改）不能同时给——一个说「新版正文长这样」，一个说「改其中一句」，落库时只有一个能算数。挑一种再调一次。'
      }

      // [P591] 上游落库前会 trim；改写闸门、旧文案比较和留底都必须以这份实际正文为准，别让尾随空白绕过守卫或伪造改动。
      let content = hasContent ? args.content.trim() : undefined
      let sameContent = false
      let reason = hasContent ? 'content' : ''
      // [local-patch 2026-12-16 P403] restore 时旧版留底的到期快照；null 表示旧留底没有快照（不是「当时没到期」）。
      let restoreSnapshot = null
      let kept = 0
      // [local-patch 2026-12-13 P151] 留底失败以前只影响 kept（0 就是 0），回执照旧只说「已更新」——
      // 用户以为还能 restore，实际这条已经没退路了。这句会拼进最终回执。
      let revWarn = ''
      // [local-patch 2026-12-13 P155 · issue #2 B3] 留底写成功、只是轮转清理没做成时单独说：
      // 情形和「一条都没留成」相反，别用同一句话。
      let revRotateWarn = ''
      let revSnapshotWarn = ''
      let pendingRevision = null
      // [local-patch 2026-12-13 P143] 看不见的行不能在这里做任何铺垫：以前 currentRow 直读原始行，
      // 于是「别人 private」的整段替换会先留一份底、再把 last_editor 改成调用方，最后才被上游拒掉——
      // 回执还挂着「改之前那一版留底了」。留底与归属都只对能改的行做。
      const askedId = String(args.id ?? '').trim()
      const hidden = exec?.visibility?.hidden ?? null
      const hiddenRow = hiddenHit(hidden, askedId)
      let hiddenShortPrefix = false
      if (!hiddenRow && askedId !== '' && askedId.length < 8 && hidden) {
        for (const one of hidden) {
          if (String(one ?? '').startsWith(askedId)) {
            hiddenShortPrefix = true
            break
          }
        }
      }
      // 不足 8 位的前缀无法区分「私有行」与「不存在」，所以在任何原行读取、留底或归属查询之前就按不存在处理。
      if (hiddenShortPrefix) return missingText('not-found')
      if (hiddenRow && wantsLocal) {
        return `这次没改：这条（${String(args.id ?? '').trim()}）是另一个 agent 的 private 记忆，private 只对写它的那个 agent 开放。按句改 / 回退都要先读旧正文，这里不替你猜——让写它的那个 agent 自己来。`
      }
      // [local-patch 2026-12-14 P175] scope 以前根本改不了：private 写错就永远锁死，而拒绝别人的
      // 回执还在教「让写它的那个 agent 把 scope 改成 workspace」——一条根本走不通的路。
      const scopeRaw = args.scope
      if (scopeRaw !== undefined && scopeRaw !== null && typeof scopeRaw !== 'string') {
        return `这次没改：scope 要给成字符串（private / workspace / global），你给的是 ${shapeOf(scopeRaw)}。`
      }
      const askedScope = typeof scopeRaw === 'string' ? scopeRaw.trim().toLowerCase() : ''
      if (askedScope !== '' && !SCOPES.includes(askedScope)) {
        return `这次没改：scope 只认 private / workspace / global，收到的是「${String(scopeRaw)}」。`
      }
      let scopeLine = ''
      let commitScope = null
      let scopeId = ''
      if (askedScope !== '') {
        if (hiddenRow) return '这次没改：这是另一个 agent 的 private 记忆，可见范围只有写它的那个 agent 能改——先让它自己来。'
        const scopeRow = currentRow({ workspace, dir, id: args.id })
        const scopeKnown = scopeRow.missing.length === 0 && scopeRow.row !== null
        const selfId = String(exec?.visibility?.self ?? exec?.agentId ?? '')
        const otherFields = ['status', 'importance', 'project', 'keywords', 'goal', 'expires_hint', 'links', 'evidence_level'].some((k) => args[k] !== undefined && args[k] !== null)
        const scopeOnly = !hasContent && !wantsLocal && !otherFields
        if (!scopeKnown) {
          if (scopeOnly) return missingText(scopeRow.missing)
        } else {
          const fullId = scopeRow.row.id
          scopeId = fullId
          const store = ownerStoreFor(exec, () => dir)
          if (!store) return '这次没改：当前工作区的归属账不可用，无法确认这条记忆的可见范围，先不改。'
          // [local-patch 2026-12-17 P463] ownersOf() 把「表读不出来」和「确实没有记录」都折成空 Map：
          // 瞬时读失败时会把别人的 private 当成无主，顺手允许改 scope。这里用严格版先挡住。
          const lookup = typeof store.ownerLookup === 'function' ? store.ownerLookup([fullId]) : { ok: true, map: store.ownersOf([fullId]) }
          if (!lookup.ok) return '这次没改：归属账暂时读不出来，无法确认这条记忆的可见范围，先不改。'
          const own = lookup.map.get(fullId) ?? null
          const owner = String(own?.owner ?? '')
          const sameScope = String(own?.scope ?? '') === askedScope
          if (sameScope) {
            if (scopeOnly) return `这次没改：这条的可见范围已经是 ${askedScope}，没有动。`
          } else {
            if (owner !== '' && owner !== selfId) {
              return `这次没改：这条是 ${owner} 写的，可见范围只有写它的那个 agent 能改——${selfId} 改不了别人的边界。`
            }
            const fromLookup = Number(own?.private_since ?? 0) || 0
            const privateSince = fromLookup > 0 ? fromLookup : store.privateSinceOf(fullId)
            // [local-patch 2026-12-14 P229] scope 以前当场就写：后面正文被缩短/重写守卫拦下，
            // 回执说「这次没改」，可见范围却已经变了。现在先备好，等主更新确认成功才落。
            commitScope = (targetId = fullId) => {
              // [local-patch 2026-12-17 P463] record 失败不能还回「已改成」并清隐私历史。
              const wrote = store.record(targetId, { owner: selfId, scope: askedScope, level: scopeRow.row.level, editor: selfId })
              if (!wrote) return '可见范围这次没有落盘：归属账暂时不可用或写入失败，仍是原来的范围；别的字段若已更新会照常保存，稍后重试改范围。'
              // [local-patch 2026-12-14 P176] private 时期的旧正文不能跟着公开；P177 只清 private 之后那一段
              let scrub = ''
              if (String(own?.scope ?? '') === 'private' && askedScope !== 'private') {
                const dropped = dropPrivateEraHistory({ workspace, dir, id: targetId, since: privateSince })
                if (!dropped.ok) {
                  const why = dropped.error || '留底表写入失败'
                  const back = store.record(targetId, { owner: selfId, scope: 'private', level: scopeRow.row.level, editor: selfId, privateSince })
                  if (back) {
                    return `可见范围这次没有落盘：private 时期留下的旧版正文没清掉（${why}），可见范围仍是 private；处理完留底表后再重试改范围。`
                  }
                  return `可见范围已改成 ${askedScope}，但 private 时期留下的旧版正文没清掉（${why}），回退 private 也失败了；请立刻检查留底表，别让其他 agent 读到旧历史。`
                }
                const total = dropped.revisions + dropped.validity
                if (total > 0) {
                  resyncValidityCurrent({ workspace, dir, id: targetId })
                  const span = privateSince > 0 ? '在 private 时期留下的旧版正文已清掉' : '的旧版正文已清掉'
                  scrub = `\n🧹 这条${span}（${dropped.revisions} 段留底、${dropped.validity} 段历史区间）——改成 ${askedScope} 之后别人能看历史，但看不到你私下的草稿。`
                }
              }
              let line = askedScope === 'private'
                ? '🔒 可见范围已改成 private：以后只有你（写它的这个 agent）能读到；别人的检索会当它不存在。'
                : askedScope === 'workspace'
                  ? '🔓 可见范围已改成 workspace：同一个工作区的其他 agent 现在能搜到、读到这条。'
                  : '🌐 可见范围已改成 global：其它工作区的星图 / 检索也能看到这条。'
              if (scrub !== '') line += scrub
              return line
            }
            if (scopeOnly) {
              scopeLine = commitScope()
              if (scopeLine.startsWith('可见范围这次没有落盘')) return scopeLine
              return `${scopeLine}\n（这条正文没动，updated_at 也没动——只改了归属表里的可见范围。）`
            }
          }
        }
      }
      // [P594] 同值元数据不是更新。比较上游真正会写入的规范化值，而不是调用参数的原始拼写。
      const cur = hiddenRow ? { missing: 'hidden', row: null } : currentRow({ workspace, dir, id: args.id })
      const existingRow = cur.missing.length === 0 ? cur.row : null
      // [P801] 取代句是谱系证据，不是可随手清掉的装饰。旧条一旦退位，原地改回 active 会让它和
      // 继任者同时成为「当前事实」；先删标记再激活，连冲突提示也会一起消失。恢复只能追加新条。
      const retiredMarked = existingRow !== null && String(existingRow.content ?? '').includes(SUPERSEDE_MARK)
      const appendRecovery = () => {
        const by = supersededBy(existingRow?.content)
        const who = by?.id8 ? `登记时接手的继任者是 ${by.id8}${by.head ? `「${by.head}」` : ''}；先核对它是否还在用。` : '先核对当前还在用的继任者。'
        return [
          `这次没改：${String(existingRow?.id ?? args.id)} 是已退位的旧说法，正文带着「已被取代」的谱系标记；原地改回当前说法会留下相互矛盾的历史账。`,
          `${who}要恢复旧说法，用 memory_remember 写一条新的当前记忆；继任者还在用，就把它的 id 放进 supersedes（让它正常退位，新条接管），继任者已退位或找不到就不带 supersedes。旧条继续保留作历史，不用删。`,
        ].join('\n')
      }
      if (retiredMarked && args.status === 'active') return appendRecovery()
      let projectArg = args.project
      let projectChanges = []
      if (typeof args.project === 'string' && args.project.trim() !== '') {
        try {
          const normalized = canonicalizeProjectField(args.project, {
            workspace,
            dir,
            index: projectIndex({ workspace, dir, hidden: exec?.visibility?.hidden ?? null }),
          })
          if (normalized.value !== args.project) {
            projectArg = normalized.value
            projectChanges = normalized.changes
          }
        } catch {
          projectArg = args.project
        }
      }
      const requestedProject = typeof args.project === 'string' ? (projectArg.trim() === '' ? null : projectArg.trim()) : undefined
      const storedProject = typeof existingRow?.project === 'string' && existingRow.project !== '' ? existingRow.project : null
      const sameProject = existingRow !== null && requestedProject !== undefined && requestedProject === storedProject
      if (sameProject) projectChanges = []
      const sameStatusBefore = existingRow !== null && typeof args.status === 'string' && args.status !== '' && String(existingRow.status ?? '') === args.status
      const importanceRaw = coerceNumber(args.importance)
      const requestedImportance = importanceRaw === undefined ? undefined : Math.max(IMPORTANCE_MIN, Math.min(IMPORTANCE_MAX, Math.round(importanceRaw)))
      const sameImportance = existingRow !== null && requestedImportance !== undefined && requestedImportance === Number(existingRow.importance)
      const requestedGoal = typeof args.goal === 'string' && args.goal.trim() !== '' ? args.goal.trim() : undefined
      const sameGoal = existingRow !== null && existingRow.level === 'topic' && requestedGoal !== undefined && typeof existingRow.goal === 'string' && existingRow.goal === requestedGoal
      const normalizedGaveKeywords = args.keywords !== undefined && args.keywords !== null ? normalizeKeywords(args.keywords) : null
      const normalizedRequestedKeywords = normalizedGaveKeywords !== null ? normalizedGaveKeywords.slice(0, KEYWORD_CAP) : null
      const effectiveKeywords = normalizedRequestedKeywords !== null && normalizedRequestedKeywords.length > 0 ? normalizedRequestedKeywords : null
      const storedKeywords = Array.isArray(existingRow?.keywords) ? existingRow.keywords : []
      const sameKeywords = existingRow !== null && effectiveKeywords !== null && storedKeywords.length === effectiveKeywords.length
        && storedKeywords.every((word, i) => word === effectiveKeywords[i])
      // [P615] 上层去重时若省掉同值的 keywords，上游看不到原始条数，就无法提示哪些词被 24 条上限截掉。
      const keywordTrimLine = sameKeywords && normalizedGaveKeywords !== null && normalizedGaveKeywords.length > KEYWORD_CAP
        ? `⚠️ keywords（给了 ${normalizedGaveKeywords.length} 个，只留前 ${KEYWORD_CAP} 个；这次库里的关键词本来就等于保留后的前 ${KEYWORD_CAP} 个，其余没有生效）`
        : ''
      if (hasContent || wantsLocal) {
        const known = cur.missing.length === 0 && cur.row !== null
        // 「按句改」没有原文就无从定位，硬改等于猜；整段替换沿用老行为——读不到旧正文也把新正文
        // 交给上游，库里到底有没有这条由上游自己说（别在这里替它下结论）。
        if (!known && wantsLocal) return missingText(cur.missing)
        const before = known ? cur.row.content : ''
        const rowId = known ? cur.row.id : args.id

        if (known && wantsLocal) {
          if (wantsRestore) {
            const n = Number(args.restore)
            if (!Number.isInteger(n) || n < 1 || n > REVISION_KEEP) {
              return `这次没改：restore 只认 1–${REVISION_KEEP}（1 是改之前那一版），收到的是 ${String(args.restore)}。`
            }
            const prevRec = revisionRecord({ workspace, dir, id: rowId, back: n })
            if (prevRec === null) return `这次没改：这条记忆只留了 ${revisionCount({ workspace, dir, id: rowId })} 版底，没有第 ${n} 版可退。`
            // [P604] 回退的旧版同样经上游 trim 后落库；比较和留底必须使用实际正文，不能把仅差首尾空白的旧留底当成改写。
            content = prevRec.content.trim()
            restoreSnapshot = prevRec.expirySnapshot?.has === true ? prevRec.expirySnapshot.expiry : null
            reason = 'restore'
          } else {
            let next = before
            if (patches.length > 0) {
              const r = applyPatches(next, patches)
              if (!r.ok) return `这次没改：${r.why}。一个字都没写——先 memory_read 看一眼这条现在的正文，再照原文改。`
              next = r.content
              reason = 'patch'
            }
            if (wantsAppend) {
              const a = appendTo(next, args.append)
              if (!a.ok) return `这次没改：${a.why}。`
              next = a.content
              reason = reason === 'patch' ? 'patch+append' : 'append'
            }
            next = next.trim()
            const g = shrinkGuard(before, next, boolArg('memory_update', 'allowShrink', args.allowShrink, false))
            if (!g.ok) return `这次没改：${g.why}`
            if (next === before) return '这次没改：改完之后跟原来一个字都不差（patch 或追加去掉首尾空白后没有新内容）。'
            content = next
          }
        }

        // [local-patch 2026-12-14 P204] 顺序反过来：lesson 整段重写先由 rewriteGuard 给理由
        // （patch/append 或 rewrite: true）。以前 shrinkGuard 排在前面，186 字压成 6 字先被
        // 判「少了三成」，回执里根本没有 patch/rewrite 这两条出路。
        if (known && hasContent) {
          const rg = rewriteGuard(before, content, { level: cur.row.level, rewrite: boolArg('memory_update', 'rewrite', args.rewrite, false) })
          if (!rg.ok) return `这次没改：${rg.why}`
        }
        // [local-patch 2026-12-14 P203] 整段换正文（content）以前不经过 shrinkGuard：280 字压成 1 个字
        // 也照写，schema 里「默认拦下」那句话只对 patch/append 生效。同一个门槛挪到这里。
        // [local-patch 2026-12-14 P204] 带 rewrite: true 是明确「我知道在重写」，缩短不再拦。
        if (known && hasContent && content !== before) {
          const shrinkAllowed = boolArg('memory_update', 'allowShrink', args.allowShrink, false)
            || boolArg('memory_update', 'rewrite', args.rewrite, false)
          const g = shrinkGuard(before, content, shrinkAllowed)
          if (!g.ok) return `这次没改：${g.why}`
        }
        // [local-patch 2026-12-13 P79] 整段正文一字不差地再来一次，以前照样 UPDATE：回执报「已更新」，
        // updated_at 被拨到最新——那条老记忆于是在「最近更新」「recency」里装成刚写过的。没改动就不写。
        if (known && typeof content === 'string' && content === before) {
          const otherWrites = (args.status !== undefined && args.status !== null && !sameStatusBefore)
            || (args.project !== undefined && args.project !== null && !sameProject)
            || (args.importance !== undefined && args.importance !== null && !sameImportance)
            || (args.goal !== undefined && args.goal !== null && !sameGoal)
            || (args.keywords !== undefined && args.keywords !== null && !sameKeywords)
            || args.links !== undefined && args.links !== null
            || args.expires_hint !== undefined && args.expires_hint !== null
            || commitScope !== null
          if (!otherWrites) {
            const unchanged = '这次没改：正文和库里那一条一字不差——没有写库，updated_at 没动，版本史也不会多一段。要改状态/项目/关键词/重要性就别带 content；要改正文，先 memory_read 看一眼现在的原文再改。'
            if (evidenceAsked === '') return unchanged
            const sameSaved = saveEvidence({ workspace, dir, id: rowId, content: before, level: cur.row.level, grade: evidenceAsked, ref: evidenceRef, reason: 'update' })
            const sameNote = evidenceSavedNote(sameSaved, { explicit: true })
            if (!sameSaved.ok) return `${unchanged}\n\n${sameNote}`
            return sameSaved.changed
              ? `正文没有重写，updated_at 没动，版本史也没多一段；只更新了宏层证据等级。\n${sameNote}`
              : `${unchanged}\n\n${sameNote}`
          }
          sameContent = true
        }
        // [P801] 即使这次不改状态，也不能把 stale 旧条上的谱系标记擦掉：那会绕开下一次激活检查。
        if (known && typeof content === 'string' && content !== before
            && retiredMarked && !content.includes(SUPERSEDE_MARK)) {
          return appendRecovery()
        }
        if (known && typeof content === 'string' && content !== before) {
          // [0.77.0 · P589] 此时还不知道上游会就地改写、另存新条还是拒写。先记住即将被替换的旧正文，
          // 只在确认同一个 id 真的写成之后才落留底，别让没发生在那条身上的改写生成假退路。
          pendingRevision = { workspace, dir, id: rowId, level: cur.row.level, title: cur.row.title, content: before, reason }
        }
      }

      // [0.77.0 · P595] 版本另存会在新条上应用状态，新条默认 active；显式状态即使等于旧条，也不能在此省掉。
      const sameStatus = sameStatusBefore && !(existingRow !== null && typeof content === 'string' && content !== existingRow.content)
      const writesStatus = args.status !== undefined && args.status !== null && !sameStatus
      const writesProject = args.project !== undefined && args.project !== null && !sameProject
      const writesImportance = args.importance !== undefined && args.importance !== null && !sameImportance
      const writesGoal = args.goal !== undefined && args.goal !== null && !sameGoal
      const writesKeywords = args.keywords !== undefined && args.keywords !== null && !sameKeywords
      const writesContent = typeof content === 'string' && !sameContent
      const anyVendorWrite = writesContent || writesStatus || writesProject || writesImportance || writesGoal || writesKeywords
      const sidecarAsked = (args.links !== undefined && args.links !== null)
        || (args.expires_hint !== undefined && args.expires_hint !== null)
        || evidenceAsked !== ''
      const sameLabels = [
        sameStatus ? `status=${args.status}` : '',
        sameProject ? 'project' : '',
        sameImportance ? 'importance' : '',
        sameGoal ? 'goal' : '',
        sameKeywords ? 'keywords' : '',
      ].filter(Boolean)
      if (!anyVendorWrite && !sidecarAsked) {
        const sameReason = sameLabels.map((label) => label === `status=${args.status}`
          ? `status 已经是 ${args.status}`
          : `${label} 按落库规则规范化后已经是库里的值`).join('；') || '库里的字段按落库规则规范化后已经是请求的值'
        if (commitScope) {
          scopeLine = commitScope()
          if (scopeLine.startsWith('可见范围这次没有落盘')) {
            return `${scopeLine}\n\n这次没改：${sameReason}，没有重复写一遍（updated_at 也没动）。${keywordTrimLine ? `\n${keywordTrimLine}` : ''}`
          }
          return `${scopeLine}\n\n这次没改：${sameReason}，没有重复写一遍（updated_at 也没动）——只改了可见范围。${keywordTrimLine ? `\n${keywordTrimLine}` : ''}`
        }
        if (sameLabels.length > 0) {
          return `这次没改：${sameReason}，没有重复写一遍（updated_at 也没动）。要改别的字段就带上它再调一次。${keywordTrimLine ? `\n${keywordTrimLine}` : ''}`
        }
      }
      const payloadArgs = {
        ...args,
        content: sameContent ? undefined : content,
        status: sameStatus ? undefined : args.status,
        project: sameProject ? undefined : projectArg,
        importance: sameImportance ? undefined : args.importance,
        goal: sameGoal ? undefined : args.goal,
        keywords: sameKeywords ? undefined : args.keywords,
      }
      const payload = pick(payloadArgs, ['id', 'content', 'status', 'importance', 'goal', 'project', 'keywords'])      // [macro-fusion 0.2.138] 链要在**改之前**读：memory_update 换正文会连正文末尾那句
      // 「（已被取代：…）」一起换掉，改完再查就只剩一条看起来普通的记录了。
      const chain = successionNote({
        workspace,
        dir,
        id: args.id,
        // [local-patch 2026-12-16 P365] 取代链也是读：不能把别人 private 的旧条带进回执。
        hidden: exec?.visibility?.hidden ?? null,
      })
      const main = await flow.call('memory_update', payload, exec)
      const said = String(main.text ?? '').trim()
      // [local-patch 2026-12-14 P234] 上游 ok:false 有两种：真正失败（字段全被拒 / 找不到 / 写库没过），
      // 或库里没有可写字段（只带 links / expires_hint / scope 这类融合层字段）。真正失败时融合层的
      // 连线、到期、归属都不能再落盘，否则回执说「什么都没改」，旁表却已经写了。
      const vendorDropped = Array.isArray(main.value?.dropped) && main.value.dropped.length > 0
      const vendorNoFields = main.value?.ok === false && said.startsWith('这次什么都没改') && !vendorDropped
      const updateFailed = main.value?.ok === false && !vendorNoFields
      if (!updateFailed && !vendorNoFields && pendingRevision !== null && main.value?.id === pendingRevision.id) {
        const saved = saveRevision(pendingRevision)
        kept = Number(saved.kept ?? 0)
        if (saved.saved !== true && String(saved.why ?? '').startsWith('save-failed')) {
          revWarn = `⚠️ 这次正文改了，但改之前那一版没留成底（${clipCounted(saved.why, 180)}）——这条现在退不回上一版：memory_update(restore:1) 那里没有可退的版本。改坏了只能靠导出/备份恢复。`
        }
        if (saved.saved === true && typeof saved.rotateFailed === 'string' && saved.rotateFailed !== '') {
          revRotateWarn = `⚠️ 留底成功了（能退 ${kept} 版），但清理旧版没做成（${clipCounted(saved.rotateFailed, 160)}）——这条现在留着的版本超过上限，退版不受影响，只是表会慢慢变大。`
        }
        // [local-patch 2026-12-19 P557] 正文留底和到期快照是两次写入：后一项失败时旧正文仍能退，但不能说成旧到期也能退回。
        if (saved.saved === true && typeof saved.expirySnapshotFailed === 'string' && saved.expirySnapshotFailed !== '') {
          revSnapshotWarn = `⚠️ 改之前的旧正文留底了，但那一版的到期快照没留成（${clipCounted(saved.expirySnapshotFailed, 180)}）。restore 只退正文，到期提醒会保持恢复前的值；要退回旧到期，需另给 expires_hint。`
        }
      }
      // [P590] 上游会先 trim 再落库。正文改写后的槽位、指纹与到期推导只认这次读回的实际正文，
      // 不认调用参数；否则首尾空白会让指纹永久对不上，或把新正文的槽位留在上一版。
      const persistedRow = updateFailed ? null : (currentRow({ workspace, dir, id: main.value?.id ?? args.id }).row ?? null)
      const persistedContent = typeof persistedRow?.content === 'string' ? persistedRow.content : ''
      // [P593] P592 的同文回显只写了元数据，不是正文重写；别再重算槽位、刷新指纹或重建已清除的到期提醒。
      const contentChanged = typeof content === 'string' && !sameContent && !updateFailed && !vendorNoFields && persistedRow !== null
      const linked = updateFailed ? '' : await flow.applyLinks(main.value?.id ?? args.id, args.links, exec, 'update')
      const linksSkipped =
        updateFailed && args.links !== undefined && args.links !== null
          ? '关联这次也没处理：上面的更新本身没成，先把更新弄成，再带 links 重试。'
          : ''
      const expirySkipped =
        updateFailed && typeof args.expires_hint === 'string'
          ? '到期提示这次也没记：上面的更新本身没成，先把更新弄成，再带 expires_hint 重试。'
          : ''
      // [macro-fusion 0.2.49] 子插件那边已经把「改了什么/哪些没生效」说清了，但这一层不能只当
      // 管道：上游回了空串时，render 会退回 JSON.stringify(value)，读起来像「改好了」。
      // 空回执必须自己开口——「没说话」绝不能当「成功」。
      if (said.length === 0) {
        return '更新这次没有任何回执（既没说改成了什么，也没说为什么没改）——这不是「已经更新好了」：先 memory_read 看一眼这条记忆现在是什么样，再决定要不要重试。'
      }
      // [local-patch 2026-12-14 P229/P234] 真正失败就不动可见范围；只带融合层字段（如 scope+links）时
      // 上游没有库字段可写（ok:false），但 scope 仍该生效。
      if (commitScope && !updateFailed && !said.startsWith('这次没改') && !said.includes('但没写进库')) {
        scopeLine = commitScope(main.value?.id ?? scopeId)
      }
      // [0.47.0] 上游有回执才记 last_editor；完整 id 优先，退回调用方给的 id。
      // [local-patch 2026-12-13 P143] 看不见的行连归属都不碰：那种调用必被上游拒，
      // 记一笔 last_editor 等于把「B 改过 A 的 private」写进账，两次拒绝之后账上就认错了人。
      // [local-patch 2026-12-14 P234] 失败或只动了融合层字段（links / 到期）都没改库里的行，别改 last_editor。
      let ownershipLine = ''
      if (!hiddenRow && !updateFailed && !vendorNoFields && persistedRow !== null && existingRow !== null && persistedRow.id !== existingRow.id) {
        // [P606] 另存得到的是同一条记忆的下一版；新 id 没归属就会被当成公开条目，原 owner 与范围要一起延续。
        const inherited = inheritOwnerFor(exec, meowDir, existingRow.id, persistedRow.id, { level: persistedRow.level })
        if (!inherited.ok) ownershipLine = `⚠️ 新版本已经保存，但原条目的归属与可见范围没有完整落盘——先核对 ${persistedRow.id} 的可见范围，原私密内容要确认其他人读不到。`
      }
      if (!hiddenRow && !updateFailed && !vendorNoFields) touchOwnerFor(exec, meowDir, main.value?.id ?? args.id)
      // [macro-fusion 0.2.157] 留底这件事必须说出来：不然「改坏了能退」只是我心里知道。
      const revBase =
        updateFailed || vendorNoFields
          ? ''
          : revRotateWarn !== ''
            ? revRotateWarn
            : kept > 0
              ? `🕘 改之前那一版留底了（这条现在能退 ${kept} 版：memory_update(restore:1) 就是上一版${kept > 1 ? '，restore:2 再往前一版' : ''}）。`
              : revWarn
      const revNote = updateFailed || vendorNoFields ? '' : [revBase, revSnapshotWarn].filter(Boolean).join('\n')
      // [0.77.0 · P597] 版本另存会换新 id，短前缀只是查询入口；账本必须指向真正保存这份正文的行。
      const secretLine =
        contentChanged && persistedContent.length > 0
          ? secretNote({
              content: persistedContent,
              id: persistedRow.id,
              workspace,
              dir,
            })
          : ''
      // [0.49.0 · W6 F9] 只在调用方明确给了 expires_hint，或正文真的改了时才动旁表；
      // 只改 status/project 不许把已有到期提醒静默抹掉。
      const touchedExpiry = typeof args.expires_hint === 'string' || contentChanged
      const localEdit = contentChanged && (reason === 'patch' || reason === 'append' || reason === 'patch+append')
      const inferChunks = []
      if (localEdit) {
        for (const one of patches) if (typeof one.replace === 'string') inferChunks.push(one.replace)
        if (wantsAppend) inferChunks.push(args.append)
      }
      // [local-patch 2026-12-16 P403] restore:N 沿旧版留底的到期快照走，不再拿恢复后的整篇正文重推；
      // 调用方在同一调用里显式给了 expires_hint 时仍以显式值为准。
      let expiryLine = ''
      if (!updateFailed && expiryOn(config)) {
        if (reason === 'restore' && contentChanged && typeof args.expires_hint !== 'string') {
          const restoredId = main.value?.id ?? args.id
          if (restoreSnapshot !== null) {
            expiryLine = restoreExpirySnapshot({ workspace, dir, id: restoredId, snapshot: restoreSnapshot })
          } else if (readExpiry({ workspace, dir, id: restoredId }).expiry !== null) {
            expiryLine = '⏳ 这一版是旧留底，没有到期快照；当前的到期提醒保持不动（要改就带 expires_hint）。'
          }
        } else if (touchedExpiry) {
          expiryLine = expiryAfterWrite({
            workspace,
            dir,
            id: main.value?.id ?? args.id,
            content: contentChanged ? persistedContent : '',
            explicit: typeof args.expires_hint === 'string' ? args.expires_hint : '',
            inferText: localEdit ? inferChunks.join('\n') : null,
            keepWhenNoDate: localEdit,
          })
        }
      }
      // [0.59.2 · P1] 排在最后：前六段的位置与 0.59.1 逐字节一致，只多这一行。
      const slotsLine = contentChanged
        ? slotsAfterContent({ workspace, dir, id: persistedRow.id, content: persistedContent })
        : ''
      // [0.73.0] 正文改了：刷新宏层正文指纹（只传 content，原话锚点 quote/ref 保持不动）。
      if (contentChanged && persistedContent.length > 0) {
        saveAnchor({ workspace, dir, id: persistedRow.id, content: persistedContent })
      }
      // [P559] 只认更新成功后库里的实际行；纯旁表更新不改正文指纹，改正文未声明新等级则自动退回默认。
      let evidenceLine = ''
      let evidenceWrote = false
      if (persistedRow) {
        if (evidenceAsked !== '') {
          const evSaved = saveEvidence({ workspace, dir, id: persistedRow.id, content: persistedRow.content, level: persistedRow.level, grade: evidenceAsked, ref: evidenceRef, reason: 'update' })
          evidenceLine = evidenceSavedNote(evSaved, { explicit: true })
          evidenceWrote = evSaved.ok && evSaved.changed
        } else if (contentChanged) {
          const evSaved = saveEvidence({ workspace, dir, id: persistedRow.id, content: persistedRow.content, level: persistedRow.level, reason: 'content_changed' })
          if (!evSaved.ok) evidenceLine = evidenceSavedNote(evSaved)
          else if (evSaved.changed) {
            evidenceWrote = true
            if (evSaved.demoted && ['verified', 'disputed'].includes(evSaved.previous?.grade)) evidenceLine = evidenceSavedNote(evSaved)
          }
        }
      }
      const evidenceSkipped = updateFailed && evidenceAsked !== '' ? '证据等级这次也没改：上面的更新本身没成，先把更新弄成，再带 evidence_level / evidence_ref 重试。' : ''
      // 上游明确 ok:false 时 project 根本没写进去，别在失败回执后面补“已归一”。
      const projectLine = main.value?.ok === false ? '' : projectCanonicalNote(projectChanges, { repair: false })
      // [local-patch 2026-12-13 P150 / P234] 只给 expires_hint / links 时，上游的「这次什么都没改：一个能写进库的
      // 字段都没有」与下面那行「⏳ 记下到期时间」/「关联已排队」自相矛盾——旁表确实写了。库里字段没动要照说，
      // 但不能说成「什么都没发生」，也不能让 CLI 把它判成 nothing（脚本会当没写）。
      const expiryWrote = expiryLine.startsWith('⏳')
      const linksWrote = linked !== ''
      const sideEffectNote = /这次什么都没改/.test(said) && (expiryWrote || linksWrote || evidenceWrote)
      const sideNames = [expiryWrote ? '到期提醒' : '', linksWrote ? '关联' : '', evidenceWrote ? '证据等级' : ''].filter(Boolean)
      const sideHead =
        evidenceWrote
          ? `库里的字段这次一个都没写（正文 / 状态 / 项目这些保持原样）；${sideNames.join('、')}${sideNames.length > 1 ? '都是' : '是'}宏层另外记的，不在这张表里——下面${sideNames.length > 1 ? `那 ${sideNames.length} 段` : '那条'}就是已经处理的结果。`
          : expiryWrote && linksWrote
            ? '库里的字段这次一个都没写（正文 / 状态 / 项目这些保持原样）；到期提醒和关联都是另外记的，不在这张表里——下面那两段就是已经处理的结果。'
            : expiryWrote
              ? '库里的字段这次一个都没写（正文 / 状态 / 项目这些保持原样）；到期提醒不在这张表里，是另存的——下面那条就是已经记下的结果。'
              : '库里的字段这次一个都没写（正文 / 状态 / 项目这些保持原样）；关联是另外记的，不在这张表里——下面那条就是已经处理的结果。'
      const sideWhat = evidenceWrote ? sideNames.join('、') : expiryWrote && linksWrote ? '到期提示和关联' : expiryWrote ? '到期提示' : '关联'
      const saidFixed = sideEffectNote
        ? said
            .replace('这次什么都没改：一个能写进库的字段都没有。', sideHead)
            .replace('要改就带上', '要改库里的字段就带上')
            .replace('（只给了 id，别的字段一个都没带。）', `（除了${sideWhat}，别的字段确实没给。）`)
            .replace('——这不是「已经更新好了」。', '。')
        : said
      return [saidFixed, keywordTrimLine, scopeLine, ownershipLine, revNote, linked, linksSkipped, expirySkipped, chain, secretLine, projectLine, expiryLine, slotsLine, evidenceLine, evidenceSkipped].filter((one) => typeof one === 'string' && one.length > 0).join('\n\n')
    },
    presentCall(args) {
      return { card: 'generic', title: cardTitle('更新记忆', args.id), kind: 'write' }
    },
  }
}
