/**
 * 探针：星图邻域的「别将错就错」（0.6.38 · 主人第④条）
 *
 * 为什么要有这一支：`lib/macro/neighbor.js` 每轮把「这一轮的话在星图里连着谁」注入上下文。
 * 星图沿 1 跳扩散时会把「只沾一个词」的节点也带进来（强度 0.2 那种），旧实现照单全收——
 * 每轮塞 4 条噪声，比不注入更糟：模型会把它当本轮相关事实去推理，而且**改不了**：
 * 回执里没有来源 id，模型想断也断不掉，只能将错就错。
 *
 * 0.6.38 两刀：
 *  ① **弱邻居不注入**（`NEIGHBOR_MIN_SCORE = 0.35`，可配）：全弱就一个字都不注入，宁可空着；
 *  ② **注入块尾部给断边指引**：先用 `nebula_link(action="path")` 看这一跳怎么来的，
 *     再用 `action="mute"` 断掉（mute 是即时生效 + 重建不再连，所以注入侧不用再过滤）。
 *     配套：nebula 回执的 `why` 现在带来源 id，否则模型拿不到 a 端。
 *
 * 这一支守的底线：
 *  - 弱邻居过滤不能误杀强邻居，也不能因为过滤把「本轮该带的」清空后还硬凑；
 *  - 尾部指引不能挤掉条目（预算小的时候先保条目）；
 *  - 配置面（`neighborMinScore`）从 schema 到注入器一路接得上，改设置能真的生效。
 */
import { root } from './_root.mjs'
import fs from 'node:fs'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const NB = await import(pathToFileURL(join(root, 'lib', 'macro', 'neighbor.js')).href)
// 0.6.43 起邻域账本会落盘：探针必须把 DSH_HOME 指到临时目录，
// 否则每跑一次就在主人真库里留一堆 `n-0.xxxx.json`（第一版就是这样，还把 `gv-sess` 喂进了下一轮）。
const tmpHome = mkdtempSync(join(tmpdir(), 'macro-probe-neighbor-'))
process.env.DSH_HOME = tmpHome
const macroSrc = readFileSync(join(root, 'lib', 'index.js'), 'utf8')
const recallSrc = readFileSync(join(root, 'vendor', 'dsh-memory-nebula', 'lib', 'host', 'recall.js'), 'utf8')

let pass = 0
let fail = 0
const bad = []
function ok(name, cond, detail) {
  if (cond) {
    pass++
    console.log('PASS ' + name + (detail ? '  ' + detail : ''))
  } else {
    fail++
    bad.push(name + '  ' + (detail ?? ''))
    console.log('FAIL ' + name + '  ' + (detail ?? ''))
  }
}

// ── 夹具：nebula_recall 的真实回执形状（含强邻居 / 弱噪声 / 边界分 / 无 why） ──
const recall = [
  '星图邻域（1 跳，5 条）：',
  '',
  '1. [fact] dsh-macro-memory     强度 0.82 0.2.144 的交付态',
  '  id: ws:0mwq3aa9',
  '  为什么：经由「写入节流」的cooc关联扩散而来',
  '  摘要：交付态摘要',
  '2. [lesson] dsh-macro-memory     强度 0.61 判空别只判 undefined',
  '  id: 0mwq2ncq',
  '  为什么：经由「空值判定」的same-topic关联扩散而来',
  '3. [topic] 其他项目     强度 0.35 恰好卡在门槛上的那条',
  '  id: ws:0mabc123',
  '4. [fact] 无关项目     强度 0.20 只沾了一个词的噪声',
  '  id: ws:0mzzz999',
  '  为什么：经由「随便一个词」的cooc关联扩散而来',
  '5. [lesson] 无关项目     强度 0.08 更弱的一条',
  '  id: ws:0myyy888',
].join('\n')

// ── N0 形状：常量与导出 ────────────────────────────────────────────────────
{
  ok('N0 常量：门槛 0.35 / 尾部预留 130（0.6.61 随尾注一起瘦）/ 原有四条没被挪动',
    NB.NEIGHBOR_MIN_SCORE === 0.35 &&
      NB.NEIGHBOR_TAIL_RESERVE === 130 &&
      NB.NEIGHBOR_DEFAULT_MAX === 4 &&
      NB.NEIGHBOR_DEFAULT_CHARS === 420 &&
      NB.NEIGHBOR_MIN_QUERY === 6,
    `min=${NB.NEIGHBOR_MIN_SCORE} reserve=${NB.NEIGHBOR_TAIL_RESERVE}`)
  ok('N0 渲染器仍在（纯函数，探针直接喂文本）', typeof NB.neighborBlockOf === 'function')
}

// ── N1 弱邻居不注入；强邻居一条不少 ────────────────────────────────────────
{
  const blk = NB.neighborBlockOf(recall, { max: 4, chars: 420 })
  ok('N1 强度 0.20 / 0.08 的噪声不进注入块',
    blk !== null && !blk.ids.includes('0mzzz999') && !blk.ids.includes('0myyy888'),
    blk === null ? 'null' : blk.ids.join(','))
  ok('N1 强邻居（0.82 / 0.61）与卡门槛的 0.35 都留着（判据是「小于」，不是「不大于」）',
    blk !== null && blk.ids.length === 3 && blk.ids[0] === '0mwq3aa9' && blk.ids[2] === '0mabc123',
    blk === null ? 'null' : `${blk.ids.length} 条`)
  ok('N1 被刷掉的条数记在 weak 里（不是静默丢）', blk !== null && blk.weak === 2, String(blk?.weak))
}

// ── N2 全弱：一个字都不注入（宁可空着，也不硬凑） ──────────────────────────
{
  const weakOnly = ['1. [fact] 别的项目     强度 0.12 噪声甲', '  id: ws:0maaa111', '2. [fact] 别的项目     强度 0.30 噪声乙', '  id: 0mbbb222'].join('\n')
  ok('N2 整批都是弱邻居时返回 null（不是空串、不是只有标题）', NB.neighborBlockOf(weakOnly, {}) === null)
  const half = NB.neighborBlockOf(recall, { max: 2, minScore: 0.9 })
  ok('N2 minScore 调高到 0.9 时同一批回执也全灭', half === null, half === null ? 'null' : half.ids.join(','))
}

// ── N3 阴性对照：门槛调成 0 时弱邻居又回来了（证明判据真的会红） ────────────
{
  // 字符上限放到 3000：这一条只验「门槛」，不许被 bodyCap 的排版上限搅进来。
  const loose = NB.neighborBlockOf(recall, { max: 5, chars: 3000, minScore: 0 })
  ok('N3 阴性对照：minScore=0 时 5 条全带（过滤确实由门槛决定，不是解析出了别的问题）',
    loose !== null && loose.ids.length === 5 && loose.weak === 0,
    loose === null ? 'null' : `${loose.ids.length} 条 / weak ${loose.weak}`)
}

// ── N4 尾部：0.6.44 起是「一步式」——直接教 mute，不再要模型先 path ──────────
{
  const blk = NB.neighborBlockOf(recall, { max: 4, chars: 420 })
  const t = blk?.text ?? ''
  const tail = t.split('\n').pop() ?? ''
  ok('N4 尾部直接教 nebula_link(action="mute")，不再绕两步去 path',
    t.includes('nebula_link(action="mute"') && !t.includes('action="path"'), tail.slice(0, 70))
  ok('N4 尾部交代 a/b 两端各填什么（a=why 里的来源 id / b=行首方括号短 id）',
    t.includes('why 里那个来源 id') && t.includes('行首方括号短 id'), tail.slice(0, 90))
  ok('N4 尾部仍保留读全文的办法（原有能力不许因为加指引而丢）',
    t.includes('memory_read("0mwq3aa9")') && t.includes('看全文'))
  ok('N4 尾部把判断标准写清：断的是错边，不是「这轮用不上」',
    t.includes('断的是错边') && t.includes('不用问用户') && t.includes('这轮用不上就别动'), tail.slice(-70))
  ok('N4 不给 query 时没有任何条被打标记（词面闸没开就不该有「未沾词」）',
    blk !== null && blk.flagged === 0 && !t.includes(NB.NEIGHBOR_UNRELATED_MARK), `flagged=${blk?.flagged}`)
  ok('N4 neighborSourceIdOf 能从「经由…(8 位)」抠出 a 端；直接命中档返回空串',
    NB.neighborSourceIdOf('经由「写入节流」 (0mwq3aa9) 的cooc关联扩散而来') === '0mwq3aa9' &&
      NB.neighborSourceIdOf('直接命中查询词（跨工作区/普通）') === '' &&
      NB.neighborSourceIdOf(undefined) === '')
}

// ── N4b 框架瘦身（0.6.61）：头 + 尾不许比条目还长 ────────────────────────────
{
  const blk = NB.neighborBlockOf(recall, { max: 4, chars: 420 })
  const rows = String(blk?.text ?? '').split('\n')
  const head = rows[0] ?? ''
  const tail = rows.length > 1 ? rows[rows.length - 1] : ''
  const body = rows.filter((l) => l.startsWith('- [')).join('\n')
  ok('N4b 头句压到 19 字上下，但「不是用户原话」这条归属护栏不许丢',
    head.length <= 22 && head.includes('不是用户原话'), `${head.length} 字：${head}`)
  ok('N4b 三条目时尾注 ≤ 130 字（0.6.60 是 160 字的长教学）',
    tail.length <= 130 && tail.includes('nebula_link(action="mute"'), `${tail.length} 字`)
  const single = ['1. [fact] dsh-macro-memory     强度 0.82 只有一条强邻居', '  id: ws:0mwq3aa9'].join('\n')
  const one = NB.neighborBlockOf(single, { max: 4, chars: 420 })
  const oneTail = String(one?.text ?? '').split('\n').pop() ?? ''
  ok('N4b 只有一条邻居且无可疑跳时走短尾注（≤ 95 字），命令格式一字不少',
    one !== null &&
      oneTail.length <= 95 &&
      oneTail.includes('nebula_link(action="mute"') &&
      oneTail.includes('不用问用户'),
    `${oneTail.length} 字`)
  ok('N4b 整块不再头重脚轻：头 + 尾 ≤ 条目长度 × 2（三条目这一档）',
    head.length + tail.length <= body.length * 2,
    `头 ${head.length} + 尾 ${tail.length} vs 条目 ${body.length}`)
}


{
  const wide = NB.neighborBlockOf(recall, { max: 4, chars: 420 })
  ok('N5 默认 420 字符内：条目 + 尾部都在，且整块不超限',
    wide !== null && wide.text.length <= 420 && wide.text.includes('action="mute"'),
    wide === null ? 'null' : `${wide.text.length} ≤ 420`)
  const tight = NB.neighborBlockOf(recall, { max: 4, chars: 120 })
  ok('N5 120 字符档：先保条目（至少 1 条）且不超限',
    tight !== null && tight.ids.length === 1 && tight.text.length <= 120,
    tight === null ? 'null' : `${tight.ids.length} 条 / ${tight.text.length} 字`)
  ok('N5 120 档装不下尾部时就不加尾部（不是硬塞到超限，也不是为了尾部清零条目）',
    tight !== null && !tight.text.includes('action="mute"'), tight === null ? 'null' : String(tight.text.length))
  const reserved = NB.neighborBlockOf(recall, { max: 4, chars: 300 })
  ok('N5 300 字符档：尾部在位（预留 150 真的留出了位置）',
    reserved !== null && reserved.text.includes('action="mute"') && reserved.text.length <= 300,
    reserved === null ? 'null' : `${reserved.text.length} ≤ 300`)
}

// ── N6 原有语义一条不动：max=0 / skip / 空回执 ─────────────────────────────
{
  ok('N6 max=0 回 null', NB.neighborBlockOf(recall, { max: 0 }) === null)
  const skipped = NB.neighborBlockOf(recall, { skip: ['0mwq3aa9'] })
  ok('N6 带过的（裸 id）不再带、首条换成新的第一个，尾注跟着换成新首条且仍是一步式',
    skipped !== null &&
      !skipped.ids.includes('0mwq3aa9') &&
      skipped.text.includes('memory_read("0mwq2ncq")') &&
      skipped.text.includes('nebula_link(action="mute"'),
    skipped === null ? 'null' : skipped.ids.join(','))
  ok('N6 空回执 / 解析不出节点 → null',
    NB.neighborBlockOf('', {}) === null && NB.neighborBlockOf('星图里没找到相关记忆', {}) === null)
}

// ── N7 接线：配置面一路接得上（schema / 白名单 / 注入器） ──────────────────
{
  ok('N7 宏记忆层 schema 里有 neighborMinScore（0–1）',
    macroSrc.includes('neighborMinScore: z.number().min(0).max(1).default(MACRO_DEFAULTS.neighborMinScore)'))
  ok('N7 MACRO_KEYS 白名单里也有（不然设置页写了不生效）',
    /MACRO_KEYS\s*=\s*\[[^\]]*'neighborMinScore'/s.test(macroSrc))
  ok('N7 注入器读 config.neighborMinScore 并传给渲染器',
    macroSrc.includes('neighborMinScore: NEIGHBOR_MIN_SCORE') &&
      readFileSync(join(root, 'lib', 'macro', 'neighbor.js'), 'utf8').includes('config.neighborMinScore'))
  ok('N7 星图回执的 why 带来源短 id（不然模型不知道该 mute 哪一端）',
    recallSrc.includes("split(':').pop().slice(0, 8)"))
}

// ── N8 端到端：配置改门槛 → 注入块真的少了那些弱邻居 ──────────────────────
{
  const mkRt = (text) => {
    const calls = []
    return {
      calls,
      bridge: {
        tryCall: async (name, args) => {
          calls.push({ name, args })
          return { text }
        },
      },
    }
  }
  const mkCtx = () => ({ on: () => () => {} })
  const make = ({ content, source }) => ({ content, source })
  const user = { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '写入节流那个窗口后来怎么定的' }] }
  const run = async (config) => {
    const rt = mkRt(recall)
    const inj = NB.createNeighborInjector({
      ctx: mkCtx(), bridge: rt.bridge, config, logger: () => {}, loadLlm: async () => ({ createUserMessage: make }),
    })
    const out = await inj.decide({ agent: { session: { id: 'n-' + Math.random() } } }, { kind: 'enter', messages: [user] })
    return { out, rt, stats: inj.stats() }
  }
  const def = await run({})
  const injected = def.out.messages.length === 2 ? def.out.messages[1].content[0].text : ''
  ok('N8 默认配置：注入 3 条（弱邻居被刷掉），多要 4 条给过滤留余量',
    def.out.messages.length === 2 && def.rt.calls[0].args.limit === NB.NEIGHBOR_DEFAULT_MAX + 4 &&
      !injected.includes('0mzzz999') && def.stats.injected === 1,
    `${injected.split('\n').length - 1} 行 / limit ${def.rt.calls[0]?.args?.limit}`)
  const strict = await run({ neighborMinScore: 0.9 })
  ok('N8 门槛调到 0.9：全弱 → 不注入，记一笔 skipped（不是 failed）',
    strict.out.messages.length === 1 && strict.stats.skipped === 1 && strict.stats.failed === 0,
    JSON.stringify(strict.stats))
  // 字符上限也一起放开：这一条只验「门槛」，排版上限不许掺进来（默认 420 只装得下 3 条）。
  const loose = await run({ neighborMinScore: 0, neighborChars: 3000 })
  const looseText = loose.out.messages.length === 2 ? loose.out.messages[1].content[0].text : ''
  // 0.6.43 起 decide 会带上问句（词面闸），所以「门槛调到 0」不再等于「5 条全带」：
  // 与问句一个二元组都不沾、强度又不到 0.5 的条目由 NEIGHBOR_OFFTOPIC_KEEP 配额管。
  // 这里验的是**强度闸确实被门槛放开**——弱邻居不再记 weak（判据最干净的一处）。
  // 0.6.43 起 decide 会带上问句（词面闸），所以「门槛调到 0」不再等于「5 条全带」：
  // 强度闸放开之后，零重合的弱条目由词面闸接管（NEIGHBOR_OFFTOPIC_KEEP 配额）。
  ok('N8 门槛调到 0：强度闸放开后由词面闸接管——0.08 / 0.20 那两条仍不进（不是没人管）',
    loose.out.messages.length === 2 && !looseText.includes('0myyy888') && !looseText.includes('0mzzz999') &&
      loose.stats.offtopic >= 2,
    JSON.stringify(loose.stats))
  const noQuery = NB.neighborBlockOf(recall, { minScore: 0, max: 5, chars: 3000 })
  ok('N8 阴性对照：不给 query 时渲染器仍按旧口径全带 5 条（词面闸是可选参数，不是硬编码）',
    noQuery !== null && noQuery.ids.length === 5 && noQuery.skipped === 0,
    noQuery === null ? 'null' : `${noQuery.ids.length} 条`)
}

// ── P15 邻域注入把可见性账带下去（2026-12-13） ────────────────────────────
// 邻域是第五条注入路径：nebula_recall 靠 exec.visibility.hidden 过滤私有条目。
// 以前这里传 undefined，等于别人标 private 的标题每轮都跟着进上下文。
{
  const seen = []
  const bridge = {
    tryCall: async (name, args, exec) => {
      seen.push({ name, args, exec })
      return { text: '星图邻域（1 跳，0 条）：\n\n没有连着的东西。' }
    },
  }
  const hidden = new Set(['0mpriv01'])
  const inj = NB.createNeighborInjector({
    ctx: { on: () => () => {} },
    bridge,
    config: {},
    logger: () => {},
    loadLlm: async () => ({ createUserMessage: (m) => m }),
    execOf: (agent) => ({ agent, visibility: { self: 'a', hidden, scopes: new Map() } }),
  })
  const user = { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '写入节流那个窗口后来怎么定的' }] }
  const p15ws = mkdtempSync(join(tmpdir(), 'probe-neighbor-p15-'))
  await inj.decide({ agent: { session: { id: 'p15-' + Math.random(), header: { cwd: p15ws } } } }, { kind: 'enter', messages: [user] })
  ok('P15 邻域调用 nebula_recall 时把 exec 带下去（hidden 与库同源）',
    seen.length === 1 && seen[0].exec?.visibility?.hidden === hidden,
    seen.length === 0 ? '没调用' : `exec=${seen[0].exec ? Object.keys(seen[0].exec).join('/') : 'undefined'}`)
  const nbSrc = readFileSync(join(root, 'lib', 'macro', 'neighbor.js'), 'utf8')
  ok('P15 源码形状：tryCall 的 exec 来自 execOf，不再写死 undefined',
    /typeof execOf === 'function'/.test(nbSrc) &&
      /tryCall\(NEIGHBOR_TOOL, \{[^}]*\}, exec, /.test(nbSrc) &&
      !/hops: 1 \}, undefined,/.test(nbSrc),
    /hops: 1 \}, undefined,/.test(nbSrc) ? '还有一处写死 undefined' : 'ok')
  // 探针自己造的工作区目录：账本会写到 <cwd>/.dsh-meow，用完清掉（别在仓库里留 memory.db）。
  // decide() 里开的库句柄可能还没释放，Windows 下 rm 会 EPERM；清不掉就留给临时目录回收。
  try { rmSync(p15ws, { recursive: true, force: true, maxRetries: 5 }) } catch {}
}

// ── N9 0.6.43 三刀：词面闸 / 跨层去重 / 账本落盘 ──────────────────────────
// 守的底线：三道闸各自「该拦的拦、不该拦的放过」，并且都能在端到端链路上真的生效。
{
  const STORE = await import(pathToFileURL(join(root, 'lib', 'macro', 'store.js')).href)
  const q = NB.neighborTokens('星图 mute 怎么用')
  ok('N9 词面指纹：汉字取二元组、拉丁取整词，单字不参与（否则「的」恒真）',
    q.has('星图') && q.has('怎么') && q.has('mute') && !q.has('的') && !q.has('星'),
    [...q].slice(0, 8).join(' '))

  const one = (score, label, id) => ['星图邻域（1 跳，1 条）：', '', `1. [fact] 别的项目     强度 ${score} ${label}`, `  id: ws:${id}`].join('\n')
  // 强度免检：0.9 但一个词都不沾，仍然要带——换说法不等于无关。
  const strong = NB.neighborBlockOf(one(0.9, '完全另一个话题', '0mstr001'), { max: 2, chars: 700, query: '星图 mute 怎么用' })
  ok('N9 强度 ≥ 0.5 的词面零重合条目照带（免检，不误杀换了说法的强邻居）',
    strong !== null && strong.ids.length === 1 && strong.offtopic === 0,
    strong === null ? 'null' : `${strong.ids.join(',')} offtopic=${strong.offtopic}`)
  // 配额：两条「不沾词 + 强度一般」只留一条，另一条记 offtopic。
  const pair = [
    '星图邻域（1 跳，2 条）：', '',
    '1. [fact] 甲项目     强度 0.40 换个说法的弱条目', '  id: ws:0mweak01',
    '2. [fact] 乙项目     强度 0.42 又一个不沾词的', '  id: ws:0mweak02',
  ].join('\n')
  const quota = NB.neighborBlockOf(pair, { max: 4, chars: 700, query: '星图 mute 怎么用' })
  ok('N9 零重合且强度 < 0.5：只留 1 条（配额），另一条记 offtopic 而不是硬塞',
    quota !== null && quota.ids.length === 1 && quota.offtopic === 1,
    quota === null ? 'null' : `${quota.ids.join(',')} offtopic=${quota.offtopic}`)

  // 跨层去重：meow 的命中注入消息里是**长 id**，星图给 8 位，两边要按前缀认成同一条。
  const hitMsg = {
    role: 'user',
    source: { kind: 'plugin:macro-memory' },
    content: [{ type: 'text', text: '1. [dsh-macro-memory : fact] [0mwq3aa9-429d8a1f2b3c4d5e] 0.2.144 的交付态\n   摘要：…' }],
  }
  const ids = NB.injectedIdsOf([hitMsg])
  ok('N9 从 meow 命中注入里抠出 id（长形式、`[项目 : level]` 头一起认）',
    ids.has('0mwq3aa9-429d8a1f2b3c4d5e') && !NB.injectedIdsOf([{ role: 'user', source: { kind: 'user' }, content: [] }]).size,
    [...ids].join(','))
  ok('N9 普通用户消息里的方括号不算「已注入」（不然随便一句话就把邻域全关了）',
    NB.injectedIdsOf([{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '看 [0mwq3aa9] 这条' }] }]).size === 0)

  // 账本路径：会话 id 可能带冒号/斜杠，直接当文件名在 Windows 上写不进去。
  // 只换下划线的话，中文/纯符号的 id 会退化成同一个键；P632 把目录键从截断的 sha1 换成 64 位 sha256。
  const seenPath = STORE.neighborSeenPath('probe:0643/x y')
  ok('N9 账本路径：非法字符换成下划线、尾部钉 64 位摘要、落在 macroHome()/neighbor-seen/ 下',
    /neighbor-seen[\\/]probe_0643_x_y-[0-9a-f]{16}\.json$/.test(seenPath) && seenPath.includes('macro-memory'),
    seenPath)
  // 非 ASCII 与纯符号 id 不许撞名：旧口径下这两个都会压成 `_`
  ok('N9 非 ASCII 账本名不再互相撞车（中文与纯符号各自拿到不同的文件）',
    STORE.neighborSeenPath('项目:甲') !== STORE.neighborSeenPath('项目:乙')
      && STORE.neighborSeenPath('**') !== STORE.neighborSeenPath('??'),
    `${STORE.neighborSeenPath('项目:甲')} / ${STORE.neighborSeenPath('项目:乙')}`)

  // 端到端：先注入一次 → 账本落盘 → 换一个注入器（模拟宿主重启）同会话不再带同一条。
  const sid = 'probe-0643-' + Math.random().toString(36).slice(2, 8)
  const file = STORE.neighborSeenPath(sid)
  const mkInj = () => {
    const rt = {
      calls: [],
      bridge: {
        tryCall: async (name, args) => {
          rt.calls.push({ name, args })
          return { text: recall }
        },
      },
    }
    const inj = NB.createNeighborInjector({
      ctx: { on: () => () => {} },
      bridge: rt.bridge,
      config: { neighborInject: true },
      logger: () => {},
      loadLlm: async () => ({ createUserMessage: ({ content, source }) => ({ content, source }) }),
    })
    return { rt, inj }
  }
  const user = { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '写入节流那个窗口后来怎么定的' }] }
  const a = mkInj()
  const outA = await a.inj.decide({ agent: { session: { id: sid } } }, { kind: 'enter', messages: [user] })
  const textA = outA.messages.length === 2 ? outA.messages[1].content[0].text : ''
  const onDisk = (() => {
    try {
      return JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      return null
    }
  })()
  ok('N9 注入成功后账本立刻落盘（宿主重启不会把「带过谁」忘掉）',
    onDisk !== null && Array.isArray(onDisk.ids) && onDisk.ids.includes('0mwq3aa9') && textA.includes('0mwq3aa9'),
    onDisk === null ? '没写出文件' : `${onDisk.ids.length} 条`)

  const b = mkInj()
  const outB = await b.inj.decide({ agent: { session: { id: sid } } }, { kind: 'enter', messages: [user] })
  ok('N9 新注入器（= 重启）同会话：上轮带过的全被账本挡住 → 这一轮一个字都不注入',
    outB.messages.length === 1 && b.inj.stats().skipped === 1 && b.inj.stats().injected === 0,
    JSON.stringify(b.inj.stats()))

  // 只带过一部分的对照：账本里先塞一条，剩下两条必须照带，且 deduped 记一笔（不是全军覆没）。
  const sid2 = 'probe-0643-' + Math.random().toString(36).slice(2, 8)
  writeFileSync(STORE.neighborSeenPath(sid2), JSON.stringify({ sid: sid2, ids: ['0mwq3aa9'] }), 'utf8')
  const e = mkInj()
  const outE = await e.inj.decide({ agent: { session: { id: sid2 } } }, { kind: 'enter', messages: [user] })
  const textE = outE.messages.length === 2 ? outE.messages[1].content[0].text : ''
  ok('N9 账本只记了一部分时：记过的不带、没记过的照带，deduped 记一笔',
    textE !== '' && !textE.includes('0mwq3aa9') && textE.includes('0mwq2ncq') && e.inj.stats().deduped === 1,
    JSON.stringify(e.inj.stats()))
  rmSync(STORE.neighborSeenPath(sid2), { force: true })

  const c = mkInj()
  const outC = await c.inj.decide({ agent: { session: { id: sid } } }, { kind: 'enter', messages: [hitMsg, user] })
  const textC = outC.messages.length === 2 ? outC.messages[1].content[0].text : ''
  ok('N9 跨层去重：命中注入当轮已带的条，邻域这一轮不再带第二遍（也不写进邻域账本当新账）',
    !textC.includes('0mwq3aa9'),
    textC === '' ? '（这一轮没注入）' : textC.split('\n').slice(1, 3).join(' | '))

  // 坏账本不能挡路：写一行坏 JSON 进去，注入照常。
  writeFileSync(file, '{坏掉的 json', 'utf8')
  const d = mkInj()
  const outD = await d.inj.decide({ agent: { session: { id: sid } } }, { kind: 'enter', messages: [user] })
  ok('N9 账本坏了不挡这一轮（读不动就当空账，注入照旧）', outD.messages.length === 2, `messages=${outD.messages.length}`)
  rmSync(file, { force: true })
}

// ── N10 纠错闭环：把「这条我自己也没底」标出来，并给出点得动的 mute 命令 ─────
{
  // 三条：第 1 条沾词（备份目录 / 备份），第 2、3 条强度 0.40 / 0.42 但一个词都不沾。
  // 词面闸配额只留 1 条 → 留下的那条打「未沾词」，尾注据此拼出现成的 mute 命令。
  const offRecall = [
    '1. [fact] 备份目录     强度 0.80 硬链接增量备份的落地位置',
    '  id: ws:0mhit001',
    '  为什么：经由「备份策略」 (0mhit000) 的cooc关联扩散而来',
    '2. [fact] 酸菜鱼的火候 强度 0.40 跟本轮毫无关系的厨房话题',
    '  id: ws:0moff002',
    '  为什么：经由「腌制」 (0mzzz999) 的cooc关联扩散而来',
    '3. [fact] 另一条厨房话 强度 0.42 同样不沾词',
    '  id: ws:0moff003',
    '  为什么：经由「炖汤」 (0myyy777) 的cooc关联扩散而来',
  ].join('\n')
  const q = '备份目录放哪了'
  const blk = NB.neighborBlockOf(offRecall, { max: 4, chars: 900, query: q })
  const t = blk?.text ?? ''
  ok('N10 零重合的两条只留 1 条（配额），另一条记在 offtopic 里',
    blk !== null && blk.ids.includes('0moff002') && !blk.ids.includes('0moff003') && blk.offtopic === 1,
    blk === null ? 'null' : `${blk.ids.join(',')} / offtopic=${blk.offtopic}`)
  ok('N10 靠配额留下的那条行尾打「未沾词」，flagged 记一笔（模型才知道这条自己没底）',
    blk !== null && blk.flagged === 1 && t.includes(`- [fact] [0moff002]`) && t.includes(NB.NEIGHBOR_UNRELATED_MARK),
    `flagged=${blk?.flagged}`)
  ok('N10 尾注给出**现成**的 mute 命令：a=它的来源 id、b=它自己的 8 位 id',
    t.includes('nebula_link(action="mute", a="0mzzz999", b="0moff002")'), t.split('\n').pop()?.slice(0, 120))
  ok('N10 沾词的那条不打标记（没被标 = 不是这次要复核的对象）',
    t.includes('- [fact] [0mhit001]') && !/\[0mhit001\][^\n]*未沾词/.test(t))
  // 反向对照：不沾词的那条强度够高（≥0.5）时免检照带、也不打标记 —— 词面零重合 ≠ 无关。
  // （同批里另一条 0.42 仍然零重合，会顶掉配额位置，所以只盯 0moff002 这一条。）
  const strongOff = offRecall.replace('强度 0.40', '强度 0.90')
  const blk2 = NB.neighborBlockOf(strongOff, { max: 4, chars: 900, query: q })
  ok('N10 强度 ≥0.5 的零重合条目免检照带、不打标记（别把换说法当噪声）',
    blk2 !== null && blk2.ids.includes('0moff002') && !/\[0moff002\][^\n]*未沾词/.test(blk2.text),
    `flagged=${blk2?.flagged} ids=${blk2?.ids.join(',')}`)
}

// ── N11 账本治理：只进不出的缓存会长成垃圾场（0.6.44）─────────────────────────
{
  const ST = await import(pathToFileURL(join(root, 'lib', 'macro', 'store.js')).href)
  const seenDir = join(tmpHome, 'macro-memory', 'neighbor-seen')
  rmSync(seenDir, { recursive: true, force: true })

  ok('N11 上限常量在位（单个账本 400 条）', ST.NEIGHBOR_SEEN_MAX_IDS === 400, String(ST.NEIGHBOR_SEEN_MAX_IDS))

  // 目录还不存在时清理是空操作、不抛（新装用户第一次 decide 就会走这里）
  const r0 = ST.pruneNeighborSeen()
  ok('N11 目录还不存在时清理是空操作（新装用户不挨一份错误日志）',
    r0.scanned === 0 && r0.removedByAge === 0 && r0.removedByCount === 0 && r0.error === '',
    JSON.stringify(r0))

  mkdirSync(seenDir, { recursive: true })
  const now = Date.UTC(2026, 10, 25, 4, 0)
  const mk = (name, daysAgo) => {
    const f = join(seenDir, name)
    writeFileSync(f, JSON.stringify({ sid: name, ids: [] }), 'utf8')
    const t = (now - daysAgo * 86400000) / 1000
    utimesSync(f, t, t)
    return f
  }
  const old1 = mk('old-a.json', 45)
  const old2 = mk('old-b.json', 40)
  for (let i = 0; i < 8; i++) mk(`fresh-${i}.json`, i * 0.1)
  writeFileSync(join(seenDir, 'not-a-ledger.txt'), 'leave me', 'utf8')

  const r1 = ST.pruneNeighborSeen({ maxAgeDays: 30, maxFiles: 0, now })
  ok('N11 按天数删：40 天前的两个删掉、最近的不动、非 .json 文件一个都不碰',
    r1.removedByAge === 2 && !existsSync(old1) && !existsSync(old2) && existsSync(join(seenDir, 'fresh-0.json')) &&
      existsSync(join(seenDir, 'not-a-ledger.txt')),
    JSON.stringify(r1))

  const r2 = ST.pruneNeighborSeen({ maxAgeDays: 0, maxFiles: 3, now })
  const left = readdirSync(seenDir).filter((n) => n.endsWith('.json'))
  ok('N11 按文件数删：只留最近 3 个（maxAgeDays 0 表示不按天算）',
    r2.removedByCount === 5 && left.length === 3 && left.includes('fresh-0.json') && left.includes('fresh-1.json') && left.includes('fresh-2.json'),
    `${r2.removedByCount} / 剩 ${left.sort().join(',')}`)

  // 写盘裁剪：账本里超过上限时只留最近的（源码断言——这条路径要造 400 条邻居太重，
  // 而它唯一的失败方式是「忘了裁」，看代码就能断定）。
  const neighborSrc = readFileSync(join(root, 'lib', 'macro', 'neighbor.js'), 'utf8')
  ok('N11 写盘时按上限裁剪（只留最近 400 条，不是把整个 Set 倒出去）',
    neighborSrc.includes('set.size > NEIGHBOR_SEEN_MAX_IDS') &&
      neighborSrc.includes('slice(set.size - NEIGHBOR_SEEN_MAX_IDS)'))
  ok('N11 清理只在进程内第一次 decide 时跑一次（不是每轮都列目录）',
    /if \(!pruned\) \{\s*pruned = true\s*const r = pruneNeighborSeen\(\)/.test(neighborSrc))
}

// ── N12 邻域注入落账：花掉的字要在面板上看得见（0.6.50）──────────────────────
// 病根：0.6.46 给命中注入做了面板，邻域这一层却一行账都不写——同一份上下文里花掉的字，
// 一半来自邻域，面板上却是 0。这一块守四件事：有真会话才写、每个出口都有 reason、
// 成功那行记的是「真正进了上下文的那一块」、面板能把两段分开念。
{
  const IL = await import(pathToFileURL(join(root, 'lib', 'macro', 'injectledger.js')).href)
  const ws = join(tmpHome, 'ws-n12')
  const LOG = join(ws, '.dsh-meow', 'dream-debug.log')
  const RECALL = [
    '星图邻域（1 跳，2 条）：',
    '',
    '1. [fact] dsh-macro-memory     强度 0.82 0.2.144 的交付态',
    '  id: ws:0mwq3aa9',
    '  为什么：经由「写入节流」的cooc关联扩散而来',
    '  摘要：交付态摘要',
    '2. [fact] 别的项目     强度 0.08 噪声一条',
    '  id: 0myyy888',
    '  id: 0myyy888',
  ].join('\n')
  const mkInj = (opts) => NB.createNeighborInjector({
    ctx: { on: () => () => {} },
    bridge: { tryCall: async () => ({ text: RECALL }) },
    config: opts.config ?? {},
    meowDir: () => '.dsh-meow',
    logger: () => {},
    loadLlm: opts.loadLlm ?? (async () => ({ createUserMessage: (o) => o })),
    ...(opts.bridge ? { bridge: opts.bridge } : {}),
  })
  const user = { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '写入节流那个窗口后来怎么定的' }] }
  const shortUser = { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '嗯' }] }
  const enter = (sid, msgs = [user]) => ({ kind: 'enter', messages: msgs })
  const payload = (sid, withCwd) => ({ agent: { session: { id: sid, header: withCwd ? { cwd: ws } : {} } } })
  const logText = () => (existsSync(LOG) ? readFileSync(LOG, 'utf8') : '')
  const lastLine = () => logText().trim().split('\n').slice(-1)[0] ?? ''

  // ① 没有 workspace（探针 / 单测 / 没开会话）就一个字节都不写：账本不能落到别人的库里
  const inj0 = mkInj({})
  await inj0.decide(payload('n12-nows', false), enter('n12-nows'))
  ok('N12 没有 workspace 时不写账（探针跑完磁盘上一个字节都不多）',
    !existsSync(LOG), logText().length + ' B')

  // ② 成功一轮：记的是「真正进了上下文的那一块」+ 三道闸各自的读数
  const inj = mkInj({})
  await inj.decide(payload('n12-a', true), enter('n12-a'))
  const chain = lastLine()
  ok('N12 注入成功写 neighbor-chain：条数 / 字数 / 闸位读数都在（与引擎同一行格式）',
    /\] neighbor-chain pid=\d+ sid=n12-a ids=1 chars=\d+ weak=\d+ offtopic=\d+ flagged=\d+ deduped=\d+ max=4 cap=420 minScore=0\.35 turnCap=0 turnSpent=0 solo=[01]$/.test(chain),
    chain)

  // ③ 同一个会话再问：已经带过的条目由跨层按 id 挡掉，写 reason=empty
  await inj.decide(payload('n12-a', true), enter('n12-a'))
  ok('N12 这一轮没有可带的邻居时写 neighbor-skip reason=empty（不是静默返回）',
    /\] neighbor-skip pid=\d+ reason=empty sid=n12-a$/.test(lastLine()), lastLine())

  // ④ 短问不猜，也要留一笔
  await inj.decide(payload('n12-b', true), enter('n12-b', [shortUser]))
  ok('N12 问句太短写 reason=short（窗口里看得见「为什么这几轮邻域是空的」）',
    /\] neighbor-skip pid=\d+ reason=short$/.test(lastLine()), lastLine())

  // ⑤ 两条失败路径各有各的 reason，不许都糊成一个 failed
  const boom = mkInj({ bridge: { tryCall: async () => { throw new Error('nebula down') } } })
  await boom.decide(payload('n12-c', true), enter('n12-c'))
  const toolLine = lastLine()
  const noLlm = mkInj({ loadLlm: async () => ({}) })
  await noLlm.decide(payload('n12-d', true), enter('n12-d'))
  const llmLine = lastLine()
  ok('N12 工具失败与消息工厂取不到分开记（reason=tool / reason=llm）',
    /reason=tool sid=n12-c$/.test(toolLine) && /reason=llm sid=n12-d$/.test(llmLine), toolLine + ' | ' + llmLine)

  // ⑥ 配置面也记进账：改了 neighborMax / neighborChars，账行要跟着变
  const tight = mkInj({ config: { neighborMax: 2, neighborChars: 300 } })
  await tight.decide(payload('n12-e', true), enter('n12-e'))
  ok('N12 账行带上这一轮生效的 max / cap（调小之后账上还能对回来）',
    /max=2 cap=300/.test(lastLine()), lastLine())

  // ⑦ 面板念得出这一半：邻域段 + 出口名 + 明细，与命中那段分开算
  const body = IL.readInjectPanel({ workspace: ws, dir: '.dsh-meow', limit: 20, config: {} }).body
  ok('N12 memory_admin(inject) 念得出邻域这一段（轮数 / 字数 / 没带的原因 / 明细）',
    /邻域注入：\d+ 轮里/.test(body) && /没带的原因：/.test(body) && /问句太短/.test(body) &&
      /邻域 \d+ 条 · \d+ 字/.test(body) && /星图没查成/.test(body),
    (body.match(/邻域注入：[^\n]*/) ?? [''])[0])
}
// ── N13 错边账：连标三轮先不带、AI 断掉当场销账、不理就放回（0.6.54）──────────
// 病根：模型在注入块尾部拿到了 mute 指引，但「标了未沾词」这件事本身不留痕——同一跳可以
// 连着二十轮被标、每轮都占一份上下文，而图上什么都没有；用户不主动 mute 就永远这样。
// 这一块守四件事：连标够轮数才压住（一次误标不算）、压住时图不动而账留着、
// 真 mute 之后当场销账（下一轮立刻放回）、三轮没再被标自动放回（不搞永久降级）。
{
  const R = [
    '星图邻域（1 跳，1 条）：',
    '',
    '1. [fact] 另一条线     强度 0.42 完全不相干的一条',
    '  id: ws:0msus001',
    '  为什么：经由「另一条线」(0msus001)的cooc关联扩散而来',
    '  摘要：说的是别的行业的排期口径',
  ].join('\n')
  const ws2 = join(tmpHome, 'ws-n13')
  const LOG2 = join(ws2, '.dsh-meow', 'dream-debug.log')
  const mk = (opts = {}) => NB.createNeighborInjector({
    ctx: { on: () => () => {} },
    bridge: { tryCall: async () => ({ text: R }) },
    config: opts.config ?? {},
    meowDir: () => '.dsh-meow',
    logger: () => {},
    loadLlm: async () => ({ createUserMessage: (o) => o }),
  })
  // 问句与那一条一个字面都不沾（不然不会被打「未沾词」标记）。
  const ask = { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '今天这个天气真好啊' }] }
  const pl = (sid) => ({ agent: { session: { id: sid, header: { cwd: ws2 } } } })
  const enter2 = (sid) => ({ kind: 'enter', messages: [ask] })
  const text2 = () => (existsSync(LOG2) ? readFileSync(LOG2, 'utf8') : '')
  const last2 = () => text2().trim().split('\n').slice(-1)[0] ?? ''

  const inj2 = mk()
  await inj2.decide(pl("n13-1"), enter2("n13-1"))
  const one = NB.readSuspectLedger(ws2)
  ok('N13 第一轮被标未沾词：错边账落下一条 n=1（图没动，只是记了一笔）',
    one.edges['0msus001|0msus001']?.n === 1, JSON.stringify(one.edges))
  await inj2.decide(pl("n13-2"), enter2("n13-2"))
  await inj2.decide(pl("n13-3"), enter2("n13-3"))
  const three = NB.readSuspectLedger(ws2)
  ok('N13 连标三轮：n 攒到 3、轮次号跟着工作区走（不是按会话）',
    three.edges['0msus001|0msus001']?.n === 3 && three.round === 3, JSON.stringify(three))

  // 第四轮：连标够轮数了 → 这一跳先不带；这一轮没有别的邻居，于是整轮空着但留一笔账
  await inj2.decide(pl("n13-4"), enter2("n13-4"))
  const supLine = last2()
  ok('N13 连标够轮数后这一轮不带它，出口写 reason=suspect（不是 empty，别让它看起来像图上没东西）',
    /\] neighbor-skip pid=\d+ reason=suspect sid=n13-4 withheld=1 turns=3 ids=0msus001$/.test(supLine), supLine)

  // 销账：走**真的** memory_link(mute) 那条路（不是直接调 clearSuspectEdge）——
  // 闭环要验证的是「模型照着尾注动手之后，账当场就没了、还留了一行痕」，
  // 只测内部函数会把「工具没接上」这种真故障漏过去。
  const LINK = await import(pathToFileURL(join(root, 'lib', 'macro', 'defs', 'link.js')).href)
  const execN13 = { agent: { session: { header: { cwd: ws2 } } } }
  const linkTool = LINK.createLink({
    flow: {
      resolveIdDetail: async (id) => ({ kind: 'ok', id }),
      tryCall: async () => ({ entry: true, text: '已屏蔽这一跳（重建也不会再连）' }),
      flushLinks: async () => {},
    },
    meowDir: () => '.dsh-meow',
  })
  await linkTool.execute({ action: 'mute', a: '0msus001', b: '0msus001' }, execN13)
  ok('N13 真走 memory_link(mute)：错边账当场清掉（不留到过期）',
    Object.keys(NB.readSuspectLedger(ws2).edges).length === 0,
    JSON.stringify(NB.readSuspectLedger(ws2).edges))
  ok('N13 mute 顺手写一行 neighbor-fix（面板才念得出「AI 已断一跳」）',
    /\] neighbor-fix pid=\d+ a=0msus001 b=0msus001 via=mute cleared=1$/.test(text2().trim().split('\n').slice(-1)[0] ?? ''),
    text2().trim().split('\n').slice(-1)[0] ?? '')
  ok('N13 再销一次是 0（幂等：重复 mute 不该报错也不该再写账）', NB.clearSuspectEdge(ws2, '0msus001', '0msus001') === 0)
  ok("N13 销账后账上真的空了（不是留一条 n=0 的骨灰）", Object.keys(NB.readSuspectLedger(ws2).edges).length === 0)
  await inj2.decide(pl("n13-5"), enter2("n13-5"))
  ok('N13 断掉之后立刻恢复：下一轮正常带（不用等重启、不用等轮次）',
    /\] neighbor-chain pid=\d+ sid=n13-5 /.test(last2()), last2())

  // 面板读得出：压住那几跳要能解释「为什么这几轮是空的」，断过的要留痕
  const IL2 = await import(pathToFileURL(join(root, "lib", "macro", "injectledger.js")).href)
  const body2 = IL2.readInjectPanel({ workspace: ws2, dir: '.dsh-meow', limit: 20, config: {} }).body
  ok('N13 面板把错边这一支单独念出来（暂时不带几跳 / AI 已断几跳）',
    /- 错边：暂时不带 \d+ 跳/.test(body2), (body2.match(/- 错边：[^\n]*/) ?? [""])[0])
  ok('N13 明细里「断开一跳」有 a ↔ b 与销账条数（点得回是哪一跳）',
    /断开一跳：0msus001 ↔ 0msus001（mute，销账 1 条）/.test(body2), (body2.match(/- [^\n]*断开一跳[^\n]*/) ?? [''])[0])

  // 0＝整层关：逐位退回 0.6.53 的行为（连标一百轮也照带）
  const ws3 = join(tmpHome, "ws-n13-off")
  const mk3 = () => NB.createNeighborInjector({
    ctx: { on: () => () => {} },
    bridge: { tryCall: async () => ({ text: R }) },
    config: { neighborSuspectTurns: 0 },
    meowDir: () => ".dsh-meow",
    logger: () => {},
    loadLlm: async () => ({ createUserMessage: (o) => o }),
  })
  const inj3 = mk3()
  const pl3 = (sid) => ({ agent: { session: { id: sid, header: { cwd: ws3 } } } })
  for (const sid of ["n13o-1", "n13o-2", "n13o-3", "n13o-4"]) await inj3.decide(pl3(sid), enter2(sid))
  const LOG3 = join(ws3, ".dsh-meow", "dream-debug.log")
  const t3 = existsSync(LOG3) ? readFileSync(LOG3, "utf8") : ""
  ok('N13 neighborSuspectTurns: 0 时整层关（第四轮照带，且一行错边账都不写）',
    /sid=n13o-4 /.test(t3) && !/neighbor-suspect|reason=suspect/.test(t3) &&
      Object.keys(NB.readSuspectLedger(ws3).edges).length === 0, String(t3.length))
}

// ── N14 一轮总上限：命中先花、邻域只花剩下的（0.6.55）──────────────────────────
// 病根：三个上限各管一段（命中 injectMaxChars / 邻域 neighborChars / 会话累计），
// 用户想「每轮最多 600 字」时没有任何一个数对得上；邻域每轮还要另花 200~400 字，
// 于是「每轮几乎都注入」变成了两份账单。这一块守五件事：
// 上限关着时逐位照旧、开了之后邻域只拿余额、余额不够就整块不带（不塞半块）、
// 「这一轮已花」只算本轮（上一轮的注入不算）、面板念得出这笔账。
{
  const R2 = [
    '星图邻域（1 跳，2 条）：',
    '',
    '1. [fact] dsh-macro-memory     强度 0.82 0.2.144 的交付态',
    '  id: ws:0mcap001',
    '  为什么：经由「写入节流」的cooc关联扩散而来',
    '  摘要：交付态摘要',
    '2. [fact] 别的项目     强度 0.70 交付节奏',
    '  id: 0mcap002',
    '  为什么：经由「写入节流」的cooc关联扩散而来',
    '  摘要：另一条摘要',
  ].join('\n')
  const ws4 = join(tmpHome, 'ws-n14')
  const LOG4 = join(ws4, '.dsh-meow', 'dream-debug.log')
  const mk4 = (cfg) => NB.createNeighborInjector({
    ctx: { on: () => () => {} },
    bridge: { tryCall: async () => ({ text: R2 }) },
    config: cfg,
    meowDir: () => '.dsh-meow',
    logger: () => {},
    loadLlm: async () => ({ createUserMessage: (o) => o }),
  })
  const user4 = { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '写入节流那个窗口后来怎么定的' }] }
  // 上一层（meow 命中 / 重放）已经注入的那一块：只认 source.kind，不认内容。
  const carriedMsg = (n) => ({ role: 'user', source: { kind: 'plugin:macro-memory' }, content: [{ type: 'text', text: 'x'.repeat(n) }] })
  const pl4 = (sid) => ({ agent: { session: { id: sid, header: { cwd: ws4 } } } })
  const text4 = () => (existsSync(LOG4) ? readFileSync(LOG4, 'utf8') : '')
  const last4 = () => text4().trim().split('\n').slice(-1)[0] ?? ''

  // ① 上限关着（默认 0）：一个字都不变，账行写 turnCap=0 —— 与 0.6.54 逐位相同
  const off = mk4({})
  await off.decide(pl4('n14-off'), { kind: 'enter', messages: [user4, carriedMsg(5000)] })
  ok('N14 上限默认 0（不限）：照旧注入，账行写 turnCap=0 turnSpent=0（老行为一位不变）',
    /] neighbor-chain pid=\d+ sid=n14-off .*turnCap=0 turnSpent=0 solo=[01]$/.test(last4()), last4())

  // ② 上限很宽：邻域照旧吃满自己的 neighborChars，不被总上限无故削
  const wide = mk4({ injectTurnMaxChars: 900 })
  await wide.decide(pl4('n14-wide'), { kind: 'enter', messages: [user4] })
  ok('N14 上限比单层预算还宽：邻域照旧吃满 cap=420（不因为开了总上限就变小）',
    /chars=\d+ .*cap=420 minScore=0\.35 turnCap=900 turnSpent=0 solo=[01]$/.test(last4()), last4())

  // ③ 上限收紧：邻域只能花余额（600 - 350 = 250），块本身跟着缩
  const tight = mk4({ injectTurnMaxChars: 600 })
  await tight.decide(pl4('n14-tight'), { kind: 'enter', messages: [user4, carriedMsg(350)] })
  const tightLine = last4()
  const tightChars = Number((tightLine.match(/chars=(\d+)/) ?? [])[1] ?? -1)
  ok('N14 命中已花 350 时，邻域这一块只拿剩下的 250（块字数真的缩了，不是只在账上写）',
    tightChars > 0 && tightChars <= 250 && /turnCap=600 turnSpent=350 solo=[01]$/.test(tightLine), tightLine)

  // ④ 余额不够开一块：整块不带，写 reason=turncap，decision 原样返回
  const over = mk4({ injectTurnMaxChars: 400 })
  const res = await over.decide(pl4('n14-over'), { kind: 'enter', messages: [user4, carriedMsg(400)] })
  ok('N14 余额不足（400-400）：这一轮一条邻居都不带，出口写 reason=turncap 并带上账',
    /\] neighbor-skip pid=\d+ reason=turncap sid=n14-over turnSpent=400 turnCap=400 left=0$/.test(last4()), last4())
  ok('N14 被上限挡住时 decision 原样返回（消息一条没多，绝不塞半块进去）',
    Array.isArray(res?.messages) && res.messages.length === 2 && over.stats().capped === 1,
    String(res?.messages?.length) + ' / capped=' + String(over.stats().capped))

  // ⑤ 「这一轮已花」只算本轮：用户消息之前的注入（上一轮）不进账
  ok('N14 已花字数只数最后一条用户消息之后的注入（上一轮的不算，否则第二轮就永远顶满）',
    NB.injectedCharsOf([carriedMsg(100), user4, carriedMsg(30)]) === 30 &&
      NB.injectedCharsOf([user4]) === 0,
    String(NB.injectedCharsOf([carriedMsg(100), user4, carriedMsg(30)])))

  // ⑥ 面板念得出这笔账（最近一轮设了上限的是 ③：命中 350 + 邻域 tightChars）
  const IL3 = await import(pathToFileURL(join(root, 'lib', 'macro', 'injectledger.js')).href)
  const body3 = IL3.readInjectPanel({ workspace: ws4, dir: '.dsh-meow', limit: 30, config: {} }).body
  ok('N14 面板念得出「一轮总上限 N 字：命中 X + 邻域 Y = Z（还剩 R）」',
    /- 一轮总上限 600 字：最近一轮 命中 350 \+ 邻域 \d+ = \d+（还剩 \d+ 字）/.test(body3),
    (body3.match(/- 一轮总上限[^\n]*/) ?? [''])[0])
  ok('N14 撞上限的轮在「没带的原因」里念得出来（不是一句 None）',
    /撞一轮总上限（本轮剩余不够开一块） 1 轮/.test(body3),
    (body3.match(/- 没带的原因[^\n]*/) ?? [''])[0])
}

// ── N15 边缘单条隔轮带：一块只活下来一条、强度又低，就带一轮歇一轮（0.6.62）──────
// 病根（bench37 量出来的）：17 条操作型话术里 11 条只活下来 1 条邻居，强度 0.36–0.54、
// weak=7（recall 给 8 条、7 条被刷）。这种块 193 字，每轮都带，而那条邻居大半轮用不上。
// 这一块守四件事：边缘单条第一轮照带（不砍线索）、下一轮让路并把原因写出来、
// 再下轮照带（隔轮不是关掉）、线以上或一块两条时不降频。
// 注意：邻居 id 按前 8 位认同一跳（sameId），下面每条边的前 8 位都刻意不同，否则会先被
// 「已经带过」挡掉、测不到降频闸。
{
  const ws6 = join(tmpHome, 'ws-n15')
  const LOG6 = join(ws6, '.dsh-meow', 'dream-debug.log')
  /** 造一份「1 跳」回执：id 与强度可换，模拟每轮问到的是别的邻居。 */
  const one = (id, score) => [
    '星图邻域（1 跳，1 条）：',
    '',
    `1. [fact] 一条边缘线     强度 ${score} 沾一点边`,
    `  id: ws:${id}`,
    `  为什么：经由「另一条线」(${id})的cooc关联扩散而来`,
    '  摘要：说的是别的事的排期',
  ].join('\n')
  /** 造一份「2 条」回执。 */
  const two = (a, b, sa, sb) => [
    '星图邻域（1 跳，2 条）：',
    '',
    `1. [fact] 一条边缘线     强度 ${sa} 沾一点边`,
    `  id: ws:${a}`,
    `  为什么：经由「另一条线」(${a})的cooc关联扩散而来`,
    '  摘要：说的是别的事的排期',
    `2. [fact] 另一条     强度 ${sb} 也一般`,
    `  id: ws:${b}`,
    `  为什么：经由「另一条线」(${b})的cooc关联扩散而来`,
    '  摘要：另一条摘要',
  ].join('\n')

  // recall 可变：换轮要换新 id，否则先被「已经带过」的 id 账挡掉，测不到降频闸。
  const mk6 = (box, opts = {}) => NB.createNeighborInjector({
    ctx: { on: () => () => {} },
    bridge: { tryCall: async () => ({ text: box.text }) },
    config: opts.config ?? {},
    meowDir: () => '.dsh-meow',
    logger: () => {},
    loadLlm: async () => ({ createUserMessage: (o) => o }),
  })
  const user6 = { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '那条边缘线后来怎么算的' }] }
  const pl6 = (sid) => ({ agent: { session: { id: sid, header: { cwd: ws6 } } } })
  const enter6 = (sid) => ({ kind: 'enter', messages: [user6] })
  const text6 = () => (existsSync(LOG6) ? readFileSync(LOG6, 'utf8') : '')
  const last6 = () => text6().trim().split('\n').slice(-1)[0] ?? ''

  // ① 第一轮：照带，账行标 solo=1（这一块是边缘单条，下一轮让路）
  const box1 = { text: one('0ma1edge1', '0.38') }
  const s1 = mk6(box1)
  const r1 = await s1.decide(pl6('n15-a'), enter6('n15-a'))
  const l1 = last6()
  ok('N15 边缘单条第一轮照带（不砍线索），账行标 solo=1',
    Array.isArray(r1?.messages) && r1.messages.length === 2 && /ids=1/.test(l1) && /solo=1$/.test(l1), l1)

  // ② 第二轮：又只活下来一条新的边缘邻居 → 让路，出口写 reason=edgeturn（带分数与块字数）
  box1.text = one('0mb2edge2', '0.38')
  const r2 = await s1.decide(pl6('n15-a'), enter6('n15-a'))
  const l2 = last6()
  ok('N15 下一轮让路：写 neighbor-skip reason=edgeturn（带分数与块字数，窗口里看得见为什么空）',
    /\] neighbor-skip pid=\d+ reason=edgeturn sid=n15-a score=0\.38 chars=\d+$/.test(l2), l2)
  ok('N15 让路时 decision 原样返回（一条消息都不多，绝不塞半块）',
    Array.isArray(r2?.messages) && r2.messages.length === 1, String(r2?.messages?.length))
  ok('N15 让路记进 state.edged（自证数得出来，不是只有日志）',
    s1.stats().edged === 1 && s1.stats().injected === 1,
    `edged=${s1.stats().edged} injected=${s1.stats().injected}`)

  // ③ 第三轮：隔轮不是关掉 —— 再来一条边缘单条照带（让过的那一轮不记账）
  box1.text = one('0mc3edge3', '0.38')
  const r3 = await s1.decide(pl6('n15-a'), enter6('n15-a'))
  ok('N15 隔轮只歇一轮：再下一轮照带（同一会话里 带→歇→带）',
    Array.isArray(r3?.messages) && r3.messages.length === 2 && /ids=1/.test(last6()) && /solo=1$/.test(last6()), last6())

  // ④ 线以上不降频：0.68 那种单条是真线索（`suspect 账几天清一次`），每轮都带
  const box4 = { text: one('0ma4str01', '0.68') }
  const s4 = mk6(box4)
  await s4.decide(pl6('n15-b'), enter6('n15-b'))
  const l4a = last6()
  box4.text = one('0mb5str02', '0.68')
  await s4.decide(pl6('n15-b'), enter6('n15-b'))
  const l4b = last6()
  ok('N15 强度在线以上的单条不降频（0.68 每轮照带，账行 solo=0）',
    /ids=1/.test(l4a) && /solo=0$/.test(l4a) && /ids=1/.test(l4b) && !/reason=edgeturn/.test(l4b), l4a + ' | ' + l4b)

  // ⑤ 一块带两条时不降频：多条说明这条线有结构。
  //    （两条都弱的情况本来就会被词面闸压成一条——NEIGHBOR_OFFTOPIC_KEEP=1，所以这里用两条过线的。）
  const box5 = { text: two('0ma6pair1', '0mb7pair2', '0.62', '0.68') }
  const s5 = mk6(box5)
  await s5.decide(pl6('n15-c'), enter6('n15-c'))
  const l5a = last6()
  box5.text = two('0mc8pair3', '0md9pair4', '0.62', '0.68')
  await s5.decide(pl6('n15-c'), enter6('n15-c'))
  const l5b = last6()
  ok('N15 一块带两条时不降频（账行 ids=2 solo=0，下一轮照带）',
    /ids=2/.test(l5a) && /solo=0$/.test(l5a) && /ids=2/.test(l5b) && !/reason=edgeturn/.test(l5b), l5a + ' | ' + l5b)

  // ⑥ 旋钮 0 = 关：边缘单条退回每轮都带（老行为一位不变）
  const box6 = { text: one('0ma1off11', '0.38') }
  const s6 = mk6(box6, { config: { neighborSoloEdge: 0 } })
  await s6.decide(pl6('n15-d'), enter6('n15-d'))
  const l6a = last6()
  box6.text = one('0mb2off22', '0.38')
  await s6.decide(pl6('n15-d'), enter6('n15-d'))
  const l6b = last6()
  ok('N15 neighborSoloEdge: 0 时整层关（边缘单条照旧每轮带，一行 edgeturn 都不写）',
    /ids=1/.test(l6a) && /solo=0$/.test(l6a) && /ids=1/.test(l6b) && !/reason=edgeturn/.test(l6b), l6a + ' | ' + l6b)

  // ⑦ 面板把出口念成人话（不是把 edgeturn 原样吐给主人）
  const IL6 = await import(pathToFileURL(join(root, 'lib', 'macro', 'injectledger.js')).href)
  const body6 = IL6.readInjectPanel({ workspace: ws6, dir: '.dsh-meow', limit: 40, config: {} }).body
  ok('N15 面板把 edgeturn 念成人话（边缘单条歇一轮 · 下轮照带）',
    /边缘单条歇一轮（下轮照带）/.test(body6),
    (body6.match(/- 没带的原因[^\n]*/) ?? [''])[0])

  // ⑧ 源码断言：scores 与 ids 同序（降频闸读「这一块第一条的强度」，错位就误判）
  const src6 = readFileSync(join(root, 'lib', 'macro', 'neighbor.js'), 'utf8')
  const idsAt = src6.indexOf('ids.push(bare)')
  const scAt = src6.indexOf('scores.push(Number.isFinite(node.score) ? node.score : 0)')
  ok('N15 scores 与 ids 同序（在同一处配对 push，读数一一对应）',
    idsAt > 0 && scAt > idsAt && scAt - idsAt < 400, `ids@${idsAt} scores@${scAt}`)
}

// ── N16 [0.6.64] 行首 id 的显示形式：交给上层给（最短唯一前缀），缺省仍是 8 位 ──────
{
  const long = (id) => `${id}LONG`
  const blk = NB.neighborBlockOf(recall, { max: 4, chars: 3000, shorten: long })
  ok('N16 行首 id 用上层给的形式（撞车的 8 位前缀必须能加长）',
    blk !== null && blk.text.includes('[0mwq3aa9LONG]') && !blk.text.includes('[0mwq3aa9] '),
    blk === null ? 'null' : blk.text.split('\n')[1].slice(0, 40))
  ok('N16 尾注里 memory_read / mute 的 id 一起换（命令照抄就能用，不留半截）',
    blk !== null && blk.text.includes('memory_read("0mwq3aa9LONG")') && !/memory_read\("0mwq3aa9"\)/.test(blk.text))
  const plain = NB.neighborBlockOf(recall, { max: 4, chars: 420 })
  ok('N16 不传 shorten 时还是 8 位切法（老调用方与老回执不受影响）',
    plain !== null && plain.text.includes('[0mwq3aa9]'))
}


// ── N17 [0.6.65] 一次摘一批：压住好几跳时给一条批量命令，错边账能自己翻出来 ──────
// 病根：0.6.61 的尾注只给**第一跳**的现成命令，账上攒下的第 2～N 跳谁也没提；
// 模型想清干净得自己拼 id，实际就是不清——错边留在图上继续每轮占上下文。
// 这一块守四件事：压住 ≥2 跳时尾注一次给全（≤3 对，剩下的指路）、
// memory_link(pairs=…) 逐对做且逐对报成败（一成一半也照样把成的那些摘掉）、
// 断掉的那几跳当场销账（不留到过期）、错边账有面板可翻（不是只能从注入块里猜）。
{
  // 一条邻居的召回文本形状（与 nebula_recall 一致：编号行 / id / why 带来源 id）。
  // id 一律 8 位：回执里的 id 本来就是最短唯一前缀（0.6.64 起），超过 8 位会被切，夹具跟着这个口径。
  const node = (n, label, id, src, score) => [
    `${n}. [fact] ${label}     强度 ${score} ${label}的描述`,
    `  id: ws:${id}`,
    `  为什么：经由「${label}」 (${src}) 的cooc关联扩散而来`,
  ]
  const text = [
    '星图邻域（1 跳，5 条）：',
    '',
    ...node(1, '写入节流', '0mwit001', '0mwit000', '0.82'),
    ...[1, 2, 3, 4].map((i) => node(i + 1, '别的线' + i, '0msup00' + i, '0msrc00' + i, '0.40')).flat(),
  ].join('\n')
  const blk = NB.neighborBlockOf(text, {
    max: 6,
    chars: 3000,
    query: '写入节流那个窗口后来怎么定的',
    suspect: new Set(['0msup001', '0msup002', '0msup003', '0msup004']),
    suspectTurns: 3,
  })
  const bt = blk?.text ?? ''
  ok('N17 压住 4 跳时尾注一次给 3 对现成命令（不再只提第一跳）',
    blk !== null && blk.suspect === 4 && bt.includes('另有 4 跳连续 3 轮标了「未沾词」') &&
      bt.includes('pairs=[["0msrc001","0msup001"],["0msrc002","0msup002"],["0msrc003","0msup003"]]'),
    (bt.match(/另有[^\n]*/) ?? [''])[0].slice(0, 200))
  ok('N17 剩下那 1 跳指路到面板（不是静默丢掉，也不是硬塞第 4 对）',
    bt.includes('（还有 1 跳用 memory_admin(action="suspect") 看）') && !bt.includes('0msup004'))
  ok('N17 批量尾注没把 read 命令挤掉（条目 + 命令都还在）',
    blk !== null && blk.ids.length === 1 && bt.includes('memory_read("0mwit001")'),
    bt.split('\n').slice(0, 3).join(' / '))

  // 面板：空账 / 拿不到工作区 / 有压着，三种都要说人话
  const empty = NB.readSuspectPanel({ workspace: join(tmpHome, 'ws-n17-empty') })
  ok('N17 空账念「错边账是空的」并解释什么才算（不是一句 None）',
    /错边账是空的/.test(empty.body) && /账上 0 跳/.test(empty.scope), empty.scope)
  const noWs = NB.readSuspectPanel({ workspace: '' })
  ok('N17 拿不到工作区时明说「不是账空」（别让人以为错边账没了）',
    /拿不到工作区/.test(noWs.body), noWs.body.slice(0, 40))

  // 账上攒两跳（各连标 3 轮）→ 面板把两跳都摆出来，并给一条两对的命令
  const ws7 = join(tmpHome, 'ws-n17')
  const LOG7 = join(ws7, '.dsh-meow', 'dream-debug.log')
  const only = (label, id, src, score) => ['星图邻域（1 跳，1 条）：', '', ...node(1, label, id, src, score)].join('\n')
  let body7 = only('另一条线甲', '0msusa01', '0msusa01', '0.42')
  const inj7 = NB.createNeighborInjector({
    ctx: { on: () => () => {} },
    bridge: { tryCall: async () => ({ text: body7 }) },
    config: {},
    meowDir: () => '.dsh-meow',
    logger: () => {},
    loadLlm: async () => ({ createUserMessage: (o) => o }),
  })
  const ask7 = { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '今天这个天气真好啊' }] }
  const pl7 = (sid) => ({ agent: { session: { id: sid, header: { cwd: ws7 } } } })
  for (const sid of ['n17-a1', 'n17-a2', 'n17-a3']) await inj7.decide(pl7(sid), { kind: 'enter', messages: [ask7] })
  body7 = only('另一条线乙', '0msusb01', '0msusb01', '0.42')
  for (const sid of ['n17-b1', 'n17-b2', 'n17-b3']) await inj7.decide(pl7(sid), { kind: 'enter', messages: [ask7] })
  const panel7 = NB.readSuspectPanel({ workspace: ws7 })
  ok('N17 面板列得出压着的每一跳（不是只报个数）',
    /现在压着 2 跳/.test(panel7.body) && /0msusa01 ↔ 0msusa01/.test(panel7.body) &&
      /0msusb01 ↔ 0msusb01/.test(panel7.body) && /账上 2 跳/.test(panel7.scope),
    panel7.scope)
  ok('N17 面板顺手给一条能整批摘掉的命令（模型不用自己拼 id）',
    /memory_link\(action="mute", pairs=\[\["0ms[a-z0-9]+","0ms[a-z0-9]+"\],\["0ms[a-z0-9]+","0ms[a-z0-9]+"\]\]\)/.test(panel7.body),
    (panel7.body.match(/一次摘掉：[^\n]*/) ?? [''])[0].slice(0, 120))

  // [local-patch 2026-12-13 P130] 命令只许覆盖「上面列出来的」那几跳：limit=1 时列 1 行、命令却摘 2 跳，
  // 另一跳读者一眼没看见；差分也要写出来，不许让人以为一次就摘干净了。
  const panel7b = NB.readSuspectPanel({ workspace: ws7, limit: 1 })
  const cmd7b = (panel7b.body.match(/一次摘掉：[^\n]*/) ?? [''])[0]
  const pairsIn7b = (cmd7b.match(/\["0ms/g) ?? []).length
  ok('N17b limit=1 时命令只带列出来的那一跳', pairsIn7b === 1, `${pairsIn7b} 对 / ${cmd7b.slice(0, 90)}`)
  ok('N17c 还有没列出来的跳时，命令旁边说清「还剩几跳、怎么分批」',
    /只带走列出的 1 跳/.test(panel7b.body) && /还剩 1 跳/.test(panel7b.body) && /limit 调大/.test(panel7b.body),
    panel7b.body.split('\n').filter((l) => /只带走|还剩/.test(l)).join(' | ').slice(0, 160))

  // [local-patch 2026-12-15 P270] limit=0 曾被抬成 1 跳，还给出带这 1 跳的摘除命令。
  const panel7z = NB.readSuspectPanel({ workspace: ws7, limit: 0 })
  ok('N17d limit=0 只报压着几跳，不列 id 也不给摘除命令',
    /现在压着 2 跳/.test(panel7z.body) && /按 limit=0 这次一条错边都不列/.test(panel7z.body) &&
      !/↔/.test(panel7z.body) && !/memory_link\(action="mute"/.test(panel7z.body),
    panel7z.body.split('\n').slice(0, 3).join(' / '))
  ok('N17e limit=0 仍留总量口径（压着 2 跳 / 账上 2 跳）',
    /压着 2 跳 \/ 账上 2 跳/.test(panel7z.scope), panel7z.scope)

  // 真走 memory_link(pairs=…)：一支能断、一支不存在 → 逐对报成败，成的那跳当场销账
  const LINK7 = await import(pathToFileURL(join(root, 'lib', 'macro', 'defs', 'link.js')).href)
  const calls7 = []
  const exec7 = { agent: { session: { header: { cwd: ws7 } } } }
  const link7 = LINK7.createLink({
    flow: {
      resolveIdDetail: async (id) => (/^0msusa/.test(String(id)) ? { kind: 'ok', id } : { kind: 'missing', id }),
      tryCall: async (name, payload) => {
        calls7.push(payload)
        return { entry: true, text: '已屏蔽这一跳（重建也不会再连）' }
      },
      flushLinks: async () => {},
    },
    meowDir: () => '.dsh-meow',
  })
  const out7 = await link7.execute({ action: 'mute', pairs: [['0msusa01', '0msusa01'], ['0msusb01', '0msusb01']] }, exec7)
  ok('N17 批量回执先说清成了几跳、给了几对（一眼看得出有没漏）',
    out7.startsWith('摘掉 1 跳，1 跳没成（一共给了 2 对）：0msusa01 ↔ 0msusa01'), out7.split('\n')[0])
  ok('N17 没成的那跳带星图原话（重试时只给它们就行）',
    /- 0msusb01 ↔ 0msusb01：这个工作区里没有这条记忆：/.test(out7),
    (out7.match(/^- 0msusb01[^\n]*/m) ?? [''])[0].slice(0, 80))
  ok('N17 只对真能断的那跳打星图（查不存在的跳不再白打一次）', calls7.length === 1, String(calls7.length))
  ok('N17 断掉的当场销账、没断的留在账上（不留到过期，也不假装清空）',
    !Object.keys(NB.readSuspectLedger(ws7).edges).some((k) => k.includes('msusa')) &&
      Object.keys(NB.readSuspectLedger(ws7).edges).some((k) => k.includes('msusb')),
    JSON.stringify(Object.keys(NB.readSuspectLedger(ws7).edges)))
  ok('N17 销账那几跳在邻域账里留一行痕（面板念得出「AI 已断」）',
    /a=0msusa01 b=0msusa01 via=mute cleared=1$/.test(readFileSync(LOG7, 'utf8').trim().split('\n').slice(-1)[0] ?? ''),
    readFileSync(LOG7, 'utf8').trim().split('\n').slice(-1)[0] ?? '')

  // 越界与形状：不静默丢（丢掉会被读成「那几对也摘了」）
  const many = Array.from({ length: 21 }, (_, i) => ['0msusa' + String(i).padStart(2, '0'), '0msusa99'])
  const cap7 = await link7.execute({ action: 'mute', pairs: many }, exec7)
  ok('N17 一次 20 跳封顶：超了只做前 20 对并说明剩下怎么再来一次',
    /摘掉 20 跳/.test(cap7) && /一次最多 20 对（给了 21 对）/.test(cap7), cap7.split('\n')[0])
  const badShape = await link7.execute({ action: 'mute', pairs: [['0msusa01'], ['0msusa02', '0msusa02']] }, exec7)
  ok('N17 形状不对的那组单独说出来（能做的照做，不整批作废）',
    /有 1 对形状不对（每组要两个 id，空值也算没给），这几对没动。/.test(badShape) &&
      badShape.includes('已屏蔽这一跳'),
    badShape.replace(/\n/g, ' / ').slice(0, 120))
  const notArray = await link7.execute({ action: 'mute', pairs: '0msusa01|0msusa01' }, exec7)
  ok('N17 pairs 不是数组时也交代清楚（不是一句「缺 a」把人引去补 a/b）',
    /要给成 \[\[a1,b1\],\[a2,b2\]\] 这种「一对一组」的数组（这次给的不是数组），这几对没动/.test(notArray),
    notArray.split('\n')[0].slice(0, 80))

  // [local-patch 2026-12-13 P61] 全都形状不对时，形状问题不能被「缺 a / 缺 b」吞掉。
  const allBadShape = await link7.execute({ action: 'mute', pairs: [['0msusa01'], ['0msusa02', '']] }, exec7)
  ok('N19 pairs 全都没成型时，形状不对必须单独说出来（不许只报缺 a / 缺 b）',
    /有 2 对形状不对/.test(allBadShape) && /缺 a/.test(allBadShape),
    allBadShape.replace(/\n/g, ' / ').slice(0, 140))
  ok('N17 只给一对 pairs 时归一回单对路径（回执里没有批量抬头）',
    await (async () => {
      const t = await link7.execute({ action: 'mute', pairs: [['0msusa01', '0msusa01']] }, exec7)
      return t.includes('已屏蔽这一跳') && !/摘掉 \d+ 跳/.test(t)
    })())
  ok('N17 pairs 用在 mute 以外的动作上时明确说没动（不静默忽略）',
    await (async () => {
      const t = await link7.execute({ action: 'path', a: '0msusa01', b: '0msusa01', pairs: [['0msusa01', '0msusa01']] }, exec7)
      return /pairs 只在 mute 生效（这次是 path），这几对一条都没动。/.test(t)
    })())
  ok('N17 卡片标题念成「一次摘 N 跳」（写操作，不再是单个动作名）',
    /一次摘 2 跳/.test(link7.presentCall({ action: 'mute', pairs: [['a', 'b'], ['c', 'd']] }).title),
    link7.presentCall({ action: 'mute', pairs: [['a', 'b'], ['c', 'd']] }).title)

  // 过期放回：连标轮数调到 9 时账上那跳就不算压着了（「有记录」≠「压住」）
  ok('N17 面板对「有记录但没压住」也解释得清（不把观察记录说成压住）',
    /都没到连标|已经三轮没再被标/.test(NB.readSuspectPanel({ workspace: ws7, turns: 9 }).body),
    NB.readSuspectPanel({ workspace: ws7, turns: 9 }).body.split('\n')[0].slice(0, 60))
}

// ── N18 [0.6.66] 修过账：摘掉的边要留得住「谁/何时/为什么」，面板才念得出修过什么 ──
// 病根：0.6.54 起 mute 成功只清观察账 + 写一行 debug 日志。断完之后本地一个字都不剩，
// 于是 ①面板永远看不出「已经修过几跳」；②下一会话看到同一条边又想摘一遍；
// ③真摘错了没有回头路——unmute 要两端 id，而 id 只存在被清掉的那份账里。
// 这一块守五件事：记一笔 / 重复记累加次数 / 裁剪（60 条、90 天）/ 面板念得出来 /
// 真走 memory_link(mute) 时**账里有没有到门槛都记**（模型常常直接从尾注那条命令动手）。
{
  const STORE = await import(pathToFileURL(join(root, 'lib', 'macro', 'store.js')).href)
  const ws8 = join(tmpHome, 'ws-n18')
  const A8 = '0mfixa01'
  const B8 = '0mfixb02'

  // ① 记一笔、读得回来（形状要对：a/b 8 位、round、cleared、note）
  ok('N18 摘掉后记一笔（a/b 各留 8 位，round/cleared/note 一起落盘）',
    NB.recordNeighborFix(ws8, { a: A8 + 'aaaa', b: B8 + 'bbbb', round: 7, cleared: 2, note: '跟写入节流无关', now: new Date('2026-11-20T10:00:00Z') }) === true)
  const row1 = NB.readNeighborFixes(ws8, 8)[0]
  ok('N18 读回来的那一笔字段齐全（面板不用自己补默认值）',
    row1 !== undefined && row1.a === A8 && row1.b === B8 &&
      row1.round === 7 && row1.cleared === 2 && row1.times === 1 && row1.note === '跟写入节流无关',
    JSON.stringify(row1 ?? null))
  ok('N18 修过账落在自己的工作区文件里（不是塞进观察账里改形状）',
    existsSync(STORE.neighborFixesPath(ws8)) && readFileSync(STORE.neighborFixesPath(ws8), 'utf8').includes(A8),
    STORE.neighborFixesPath(ws8).replace(tmpHome, '<tmp>'))

  // ② 同一条边再摘一次：累加次数，理由沿用旧的（新的一笔没给理由不该把它抹掉）
  NB.recordNeighborFix(ws8, { a: A8 + 'aaaa', b: B8 + 'bbbb', round: 9, cleared: 0, note: '', now: new Date('2026-11-22T10:00:00Z') })
  const row2 = NB.readNeighborFixes(ws8, 8)[0]
  ok('N18 同一条边再摘一次只累加次数（面板念「摘过 N 次」而不是变成两条）',
    NB.readNeighborFixes(ws8, 8).length === 1 && row2.times === 2 && row2.round === 9 &&
      row2.note === '跟写入节流无关', JSON.stringify(row2))

  // ③ id 太短不记（半截 id 认不出是谁；记了反而会让人照着 unmute 到别的边）
  ok('N18 只有半截 id 时不记（半截 id 反悔时指不准是哪一条）',
    NB.recordNeighborFix(ws8, { a: '0mfix', b: B8 + 'bbbb' }) === false &&
      NB.readNeighborFixes(ws8, 40).length === 1)
  ok('N18 拿不到工作区时静默不记（不是崩，也不是写到公共账上）',
    NB.recordNeighborFix('', { a: A8 + 'aaaa', b: B8 + 'bbbb' }) === false)

  // ④ 坏文件当空账（面板少一条历史，不该让整个面板报错）
  const wsBad = join(tmpHome, 'ws-n18-bad')
  mkdirSync(dirname(STORE.neighborFixesPath(wsBad)), { recursive: true })
  writeFileSync(STORE.neighborFixesPath(wsBad), '{ 这不是 json', 'utf8')
  const panelBad = NB.readSuspectPanel({ workspace: wsBad })
  ok('N18 修过账文件坏掉时按空账处理（面板照念错边账，不抛错）',
    /错边账是空的/.test(panelBad.body) && !/修过/.test(panelBad.scope), panelBad.scope)

  // ⑤ 条数封顶：攒 70 跳只留最近 60 跳（回看的意义在最近，不是全部历史）
  const wsCap = join(tmpHome, 'ws-n18-cap')
  const base8 = Date.parse('2026-10-01T00:00:00Z')
  for (let i = 0; i < 70; i += 1) {
    const id = String(i).padStart(3, '0')
    NB.recordNeighborFix(wsCap, {
      a: `0mcap${id}a`,
      b: `0mcap${id}b`,
      round: i,
      now: new Date(base8 + i * 60000),
    })
  }
  const capped = NB.readNeighborFixes(wsCap, 200)
  ok('N18 修过账最多留 60 跳（攒太多就丢最老的那几条）',
    capped.length === 60 && NB.NEIGHBOR_FIX_MAX === 60, String(capped.length))
  ok('N18 裁剪丢的是最老的、留的是最近的（不是把新摘的挤掉）',
    !capped.some((r) => r.round < 10) && capped.some((r) => r.round === 69) && capped[0].round === 69,
    `rounds ${capped[0]?.round}..${capped[capped.length - 1]?.round}`)

  // ⑥ 天数封顶：超过 90 天的账不再进（落盘时就丢，不会攒成一本没人看的旧账）
  const wsOld = join(tmpHome, 'ws-n18-old')
  NB.recordNeighborFix(wsOld, { a: '0mold0001', b: '0mold0002', now: new Date('2026-01-01T00:00:00Z') })
  ok('N18 90 天前的旧账不收了（早过期的记进来第二天也没人看）',
    NB.readNeighborFixes(wsOld, 8).length === 0)
  NB.recordNeighborFix(wsOld, { a: '0mnew0001', b: '0mnew0002', now: new Date('2026-11-25T00:00:00Z') })
  ok('N18 90 天内的照留（规则说 90 天，不是一写就清）',
    NB.readNeighborFixes(wsOld, 8).length === 1 && NB.readNeighborFixes(wsOld, 8)[0].a === '0mnew000',
    JSON.stringify(NB.readNeighborFixes(wsOld, 8).map((r) => r.a)))

  // ⑦ 面板念得出来：条目 + 「摘过 N 次」+ 理由 + 反悔命令（id 照抄）
  const panel8 = NB.readSuspectPanel({ workspace: ws8 })
  ok('N18 面板把修过的那跳念出来（说清星图那边已经断了，重建也不会再连）',
    /最近摘过 1 跳（星图那边已经断了，重建也不会再自动连回来）：/.test(panel8.body) &&
      new RegExp(`- ${A8} ↔ ${B8}（第 9 轮摘的，2026-11-22，摘过 2 次；理由：跟写入节流无关）`).test(panel8.body),
    (panel8.body.match(/最近摘过[^\n]*\n[^\n]*/) ?? [''])[0].replace(/\n/g, ' / '))
  ok('N18 面板顺手给反悔命令（摘错了有回头路，不用去翻日志找 id）',
    new RegExp(`摘错了想反悔：memory_link\\(action="unmute", a="${A8}", b="${B8}"\\)（一次一条，id 照抄）。`).test(panel8.body))
  ok('N18 scope 也带上「修过 N 跳」（列表页不用点开就知道修过几个）',
    /· 修过 1 跳/.test(panel8.scope), panel8.scope)
  ok('N18 没修过的账 scope 保持原样（老断言与老读数不受影响）',
    !/修过/.test(NB.readSuspectPanel({ workspace: join(tmpHome, 'ws-n18-clean') }).scope),
    NB.readSuspectPanel({ workspace: join(tmpHome, 'ws-n18-clean') }).scope)

  // ⑧ 真走 memory_link(mute)：账里**没有**到压住门槛也照样记（模型常直接从尾注那条命令动手）
  // 轮次要真的取到：先让注入器跑一轮，观察账的 round 起来，mute 记的才是「第 N 轮摘的」。
  const linkWs = join(tmpHome, 'ws-n18-live')
  const liveBody = ['星图邻域（1 跳，1 条）：', '', '1. [fact] 另一条线丙     强度 0.42 丙的描述',
    '  id: ws:0mliv001', '  为什么：经由「另一条线丙」 (0mliv002) 的cooc关联扩散而来'].join('\n')
  const inj8 = NB.createNeighborInjector({
    ctx: { on: () => () => {} },
    bridge: { tryCall: async () => ({ text: liveBody }) },
    config: {},
    meowDir: () => '.dsh-meow',
    logger: () => {},
    loadLlm: async () => ({ createUserMessage: (o) => o }),
  })
  await inj8.decide({ agent: { session: { id: 'n18-live1', header: { cwd: linkWs } } } },
    { kind: 'enter', messages: [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '今天这个天气真好啊' }] }] })
  const LINK8 = await import(pathToFileURL(join(root, 'lib', 'macro', 'defs', 'link.js')).href)
  const link8 = LINK8.createLink({
    flow: {
      resolveIdDetail: async (id) => ({ kind: 'ok', id }),
      tryCall: async () => ({ entry: true, text: '已屏蔽这一跳（重建也不会再连）' }),
      flushLinks: async () => {},
    },
    meowDir: () => '.dsh-meow',
  })
  const exec8 = { agent: { session: { header: { cwd: linkWs } } } }
  await link8.execute({ action: 'mute', a: '0mliv001', b: '0mliv002', note: '确认无关' }, exec8)
  const live = NB.readNeighborFixes(linkWs, 8)
  ok('N18 真 mute 成功后落进修过账（哪怕观察账里才标过一轮、根本没到门槛）',
    live.length === 1 && live[0].a === '0mliv001' && live[0].b === '0mliv002' && live[0].cleared === 0 &&
      live[0].note === '确认无关', JSON.stringify(live[0] ?? null))
  ok('N18 这一笔记在当前轮次上（面板能说「第 N 轮摘的」，而不是第 0 轮）',
    live[0]?.round > 0 && new RegExp(`第 ${live[0]?.round} 轮摘的`).test(NB.readSuspectPanel({ workspace: linkWs }).body),
    String(live[0]?.round))

  // ⑨ 反悔：unmute 之后这条边又回到图里，修过账里那笔必须撤（留着就是拿过期账骗下一个会话）
  const un8 = await link8.execute({ action: 'unmute', a: '0mliv001', b: '0mliv002' }, exec8)
  ok('N18 unmute 成功时把修过账里那笔撤掉（账上说「已经断了」而实际连着最坑人）',
    /星图连线/.test(un8) === false && NB.readNeighborFixes(linkWs, 8).length === 0,
    JSON.stringify(NB.readNeighborFixes(linkWs, 8)))
  ok('N18 撤掉之后面板不再念「最近摘过」（scope 也回到原样）',
    !/最近摘过/.test(NB.readSuspectPanel({ workspace: linkWs }).body) &&
      !/修过/.test(NB.readSuspectPanel({ workspace: linkWs }).scope))
  ok('N18 撤一笔不影响别的跳（只动这一对，不整本清空）',
    await (async () => {
      NB.recordNeighborFix(linkWs, { a: '0mkeepa1', b: '0mkeepb2', round: 3 })
      NB.recordNeighborFix(linkWs, { a: '0mkeepc3', b: '0mkeepd4', round: 3 })
      await link8.execute({ action: 'unmute', a: '0mkeepa1', b: '0mkeepb2' }, exec8)
      const left = NB.readNeighborFixes(linkWs, 8)
      return left.length === 1 && left[0].a === '0mkeepc3'
    })())
}

// ── P239 [2026-12-14] 星图失败也带 entry：不能拿它去销错边账 / 记修过账 / 撤修过账 ──
{
  const STORE = await import(pathToFileURL(join(root, 'lib', 'macro', 'store.js')).href)
  const LINK9 = await import(pathToFileURL(join(root, 'lib', 'macro', 'defs', 'link.js')).href)
  const A9 = '0mfa9aa1'
  const B9 = '0mfb9bb2'
  const C9 = '0mfc9cc3'
  const D9 = '0mfd9dd4'
  const seedLedger = (ws) => {
    const file = STORE.neighborSuspectPath(ws)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify({
      v: 1,
      at: new Date().toISOString(),
      round: 3,
      edges: {
        [`${A9}|${B9}`]: { n: 3, first: 1, last: 2 },
        [`${C9}|${D9}`]: { n: 2, first: 1, last: 2 },
      },
    }), 'utf8')
  }
  const makeTool = (text) => LINK9.createLink({
    flow: {
      resolveIdDetail: async (id) => ({ kind: 'ok', id }),
      tryCall: async () => ({ entry: true, text }),
      flushLinks: async () => {},
    },
    meowDir: () => '.dsh-meow',
  })
  const exec9 = (ws) => ({ agent: { session: { header: { cwd: ws } } } })

  const ws9a = join(tmpHome, 'ws-p239-mute')
  seedLedger(ws9a)
  const out9a = await makeTool(`nebula_link 没做成：找不到这两条记忆：${A9}、${B9}`).execute({ action: 'mute', a: A9, b: B9 }, exec9(ws9a))
  const led9a = NB.readSuspectLedger(ws9a)
  ok('P239a mute 失败时错边账原样留着、不记修过账（不再把失败当销账）',
    led9a.edges[`${A9}|${B9}`]?.n === 3 && NB.readNeighborFixes(ws9a, 8).length === 0,
    `${JSON.stringify(led9a.edges)} / ${JSON.stringify(NB.readNeighborFixes(ws9a, 8))}`)

  const ws9b = join(tmpHome, 'ws-p239-batch')
  seedLedger(ws9b)
  const out9b = await makeTool(`nebula_link 没做成：找不到这两条记忆：${A9}、${B9}`).execute({
    action: 'mute', pairs: [[A9, B9], [C9, D9]],
  }, exec9(ws9b))
  const led9b = NB.readSuspectLedger(ws9b)
  ok('P239b 批量 mute 全失败时两条错边都留着、修过账为空、回执说一条都没摘掉',
    led9b.edges[`${A9}|${B9}`]?.n === 3 && led9b.edges[`${C9}|${D9}`]?.n === 2 &&
      NB.readNeighborFixes(ws9b, 8).length === 0 && /一条都没摘掉/.test(out9b),
    `${JSON.stringify(led9b.edges)} / ${out9b.split('\n')[0]}`)

  const ws9c = join(tmpHome, 'ws-p239-unmute')
  NB.recordNeighborFix(ws9c, { a: A9, b: B9, round: 3 })
  await makeTool(`nebula_link 没做成：图炸了：${A9}`).execute({ action: 'unmute', a: A9, b: B9 }, exec9(ws9c))
  ok('P239c unmute 失败时修过账那条还在（不误撤「已断过」的记录）',
    NB.readNeighborFixes(ws9c, 8).length === 1 && NB.readNeighborFixes(ws9c, 8)[0].a === A9,
    JSON.stringify(NB.readNeighborFixes(ws9c, 8)))

  const ws9d = join(tmpHome, 'ws-p239-noop')
  NB.recordNeighborFix(ws9d, { a: A9, b: B9, round: 3 })
  await makeTool('这一对本来就没有被屏蔽。').execute({ action: 'unmute', a: A9, b: B9 }, exec9(ws9d))
  ok('P239d unmute 回「本来就没有被屏蔽」是空操作，不撤历史修过账',
    NB.readNeighborFixes(ws9d, 8).length === 1 && NB.readNeighborFixes(ws9d, 8)[0].a === A9,
    JSON.stringify(NB.readNeighborFixes(ws9d, 8)))

  const ws9e = join(tmpHome, 'ws-p239-generic')
  seedLedger(ws9e)
  await makeTool('nebula_link 没做成：内部错误').execute({ action: 'mute', a: A9, b: B9 }, exec9(ws9e))
  ok('P239e 星图任意 nebula_link 失败（不只「找不到记忆」）都按失败处理，不销账',
    NB.readSuspectLedger(ws9e).edges[`${A9}|${B9}`]?.n === 3 && NB.readNeighborFixes(ws9e, 8).length === 0,
    JSON.stringify(NB.readSuspectLedger(ws9e).edges))
}

// ── P360 [2026-12-16] 错边账的短 id 要能管住星图回执里的完整 id ──────────────
{
  const fullA = '0m360aa1-11111111111111111111111111111111'
  const fullB = '0m360bb2-22222222222222222222222222222222'
  const R360 = [
    '星图邻域（1 跳，2 条）：',
    '',
    '1. [fact] 另一条线     强度 0.82 完全不相干的一条',
    `  id: meow:ws:fact:${fullA}`,
    '  为什么：经由「另一条线」(0m360aa1)的cooc关联扩散而来',
    '  摘要：说的是别的行业的排期口径',
    '2. [fact] 无关项目     强度 0.70 另一条完全不相干的一条',
    `  id: ${fullB}`,
    '  为什么：经由「无关项目」(0m360bb2)的cooc关联扩散而来',
    '  摘要：另一段排期口径',
  ].join('\n')
  const blk = NB.neighborBlockOf(R360, { max: 4, chars: 3000, suspect: new Set(['0m360aa1']), suspectTurns: 3 })
  ok('P360a 错边账的 8 位短 id 能压住完整 raw id 的那一跳，只留下不在账上的那条',
    blk !== null && blk.suspect === 1 && blk.ids.length === 1 && blk.ids[0] === fullB && !blk.text.includes(fullA),
    blk === null ? 'null' : `suspect=${blk.suspect} ids=${blk.ids.join(',')}`)
  const blkNone = NB.neighborBlockOf(R360, { max: 4, chars: 3000, suspect: new Set(['0m360cc3']), suspectTurns: 3 })
  ok('P360b 阴性对照：不在错边账上的 8 位前缀不误伤（两条都留下）',
    blkNone !== null && blkNone.suspect === 0 && blkNone.ids.length === 2,
    blkNone === null ? 'null' : `suspect=${blkNone.suspect} ids=${blkNone.ids.length}`)
}

// ── P363 [2026-12-16] 错边账 / 修过账必须保住唯一前缀，不能一律砍回 8 位 ─────────
{
  const Meow363 = await import(pathToFileURL(join(root, 'vendor/meow-memory/lib/index.js')).href)
  const SID363 = await import(pathToFileURL(join(root, 'lib', 'macro', 'shortid.js')).href)
  const STORE363 = await import(pathToFileURL(join(root, 'lib', 'macro', 'store.js')).href)
  const LINK363 = await import(pathToFileURL(join(root, 'lib', 'macro', 'defs', 'link.js')).href)
  const A1 = '0m363aaa11'
  const A2 = '0m363aaa22'
  const B1 = '0m363bbb11'
  const B2 = '0m363bbb22'
  const mkDb363 = (name, dir) => {
    const ws = join(tmpHome, name)
    mkdirSync(join(ws, dir), { recursive: true })
    const db = Meow363.getDb(ws, dir)
    const ins = db.p('INSERT INTO fact (id, title, content, importance, keywords, status, hit_count, read_count, created_at, updated_at, project) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    for (const id of [A1, A2, B1, B2]) ins.run(id, '', 'P363 夹具正文。', 2, '["p363"]', 'active', 0, 0, 1000, 1000, 'p363')
    db.__mutRev = (db.__mutRev ?? 0) + 1
    return { ws, idx: SID363.shortIdsOf(db) }
  }
  const short363 = (idx) => (id) => SID363.shortenId(idx, id)
  const writeLedger363 = (ws, edges) => {
    const file = STORE363.neighborSuspectPath(ws)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify({ v: 1, at: new Date().toISOString(), round: 5, edges }), 'utf8')
  }

  // ① 真正跑一轮注入器：被标未沾词的边写进错边账时，键上的 a/b 不能丢掉唯一前缀
  const caseA = mkDb363('ws-p363-a', '.dsh-meow-p363a')
  const shortA = short363(caseA.idx)
  const ua1 = shortA(A1)
  const ua2 = shortA(A2)
  const ub1 = shortA(B1)
  const ub2 = shortA(B2)
  const R363A = [
    '星图邻域（1 跳，1 条）：',
    '',
    '1. [fact] 另一条线     强度 0.42 完全不相干的一条',
    `  id: meow:ws:fact:${B1}`,
    `  为什么：经由「另一条线」(${ua1})的cooc关联扩散而来`,
    '  摘要：说的是别的行业的排期口径',
  ].join('\n')
  const inj363 = NB.createNeighborInjector({
    ctx: { on: () => () => {} },
    bridge: { tryCall: async () => ({ text: R363A }) },
    config: { neighborSuspectTurns: 1 },
    meowDir: () => '.dsh-meow-p363a',
    logger: () => {},
    loadLlm: async () => ({ createUserMessage: (o) => o }),
  })
  await inj363.decide(
    { agent: { session: { id: 'p363-a', header: { cwd: caseA.ws } } } },
    { kind: 'enter', messages: [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '今天这个天气真好啊' }] }] },
  )
  const led363 = NB.readSuspectLedger(caseA.ws)
  ok('P363a 注入器写错边账时保住唯一前缀，不把 9 位前缀砍成 8 位撞键',
    led363.edges[`${ua1}|${ub1}`]?.n === 1 && led363.edges['0m363aaa|0m363bbb'] === undefined,
    `keys=${Object.keys(led363.edges).join(',')} 应=${ua1}|${ub1}`)

  // ② 账上的长前缀只压真正那条：同 8 位前缀的另一条不能被连坐
  const R363B = [
    '星图邻域（1 跳，2 条）：',
    '',
    '1. [fact] 第一条     强度 0.82 排期口径',
    `  id: meow:ws:fact:${B1}`,
    `  为什么：经由「来源」(${ua1})的cooc关联扩散而来`,
    '2. [fact] 第二条     强度 0.82 另一段排期口径',
    `  id: ${B2}`,
    `  为什么：经由「来源」(${ua1})的cooc关联扩散而来`,
  ].join('\n')
  const blk363b = NB.neighborBlockOf(R363B, {
    max: 4,
    chars: 3000,
    suspect: new Set([ub1]),
    suspectTurns: 3,
    shorten: shortA,
  })
  ok('P363b 9 位唯一前缀只压住对应的那条，不误伤同 8 位前缀的邻居',
    blk363b !== null && blk363b.suspect === 1 && blk363b.ids.length === 1 && blk363b.ids[0] === B2 &&
      blk363b.text.includes(`[${ub2}]`) && !blk363b.text.includes(`[${ub1}]`),
    blk363b === null ? 'null' : `suspect=${blk363b.suspect} ids=${blk363b.ids.join(',')} text=${blk363b.text.replace(/\n/g, ' / ')}`)

  // ③ 销账只清精确对应的那条：同 8 位前缀的另一条账要留下
  const caseC = mkDb363('ws-p363-c', '.dsh-meow-p363c')
  const shortC = short363(caseC.idx)
  const ca1 = shortC(A1), ca2 = shortC(A2), cb1 = shortC(B1), cb2 = shortC(B2)
  writeLedger363(caseC.ws, {
    [`${ca1}|${cb1}`]: { n: 2, first: 1, last: 5 },
    [`${ca2}|${cb2}`]: { n: 2, first: 1, last: 5 },
  })
  const cleared363 = NB.clearSuspectEdge(caseC.ws, A1, B1)
  const left363 = NB.readSuspectLedger(caseC.ws).edges
  ok('P363c 用完整 id 销账时只清对应那条，同 8 位前缀的另一条不被连坐',
    cleared363 === 1 && left363[`${ca1}|${cb1}`] === undefined && left363[`${ca2}|${cb2}`]?.n === 2,
    `cleared=${cleared363} left=${Object.keys(left363).join(',')}`)

  // ④⑤⑥⑦ 真走 memory_link(mute/unmute)：修过账、面板命令、日志与撤账都认唯一前缀
  const caseD = mkDb363('ws-p363-d', '.dsh-meow-p363d')
  const shortD = short363(caseD.idx)
  const da1 = shortD(A1), da2 = shortD(A2), db1 = shortD(B1), db2 = shortD(B2)
  writeLedger363(caseD.ws, {
    [`${da1}|${db1}`]: { n: 2, first: 1, last: 5 },
    [`${da2}|${db2}`]: { n: 2, first: 1, last: 5 },
  })
  const link363 = LINK363.createLink({
    flow: {
      resolveIdDetail: async (id) => ({ kind: 'ok', id }),
      tryCall: async () => ({ entry: true, text: '已屏蔽这一跳（重建也不会再连）' }),
      flushLinks: async () => {},
    },
    meowDir: () => '.dsh-meow-p363d',
  })
  const execD = { agent: { session: { header: { cwd: caseD.ws } } } }
  await link363.execute({ action: 'mute', a: A1, b: B1, note: 'P363 甲' }, execD)
  await link363.execute({ action: 'mute', a: A2, b: B2, note: 'P363 乙' }, execD)
  const fixesD = NB.readNeighborFixes(caseD.ws, 8)
  const pairsD = fixesD.map((f) => `${f.a}|${f.b}`).sort().join(',')
  ok('P363d 真 mute 后修过账存的是唯一前缀，且同前缀两条各记一笔不合并',
    fixesD.length === 2 && pairsD === [`${da1}|${db1}`, `${da2}|${db2}`].sort().join(','),
    `len=${fixesD.length} pairs=${pairsD}`)
  const panelD = NB.readSuspectPanel({ workspace: caseD.ws })
  ok('P363e 面板列出的修过条目与反悔命令都用唯一前缀，不再印撞车的 8 位',
    panelD.body.includes(`- ${da1} ↔ ${db1}（`) && panelD.body.includes(`- ${da2} ↔ ${db2}（`) &&
      /memory_link\(action="unmute", a="0m363aaa[12]", b="0m363bbb[12]"\)/.test(panelD.body) &&
      !panelD.body.includes('- 0m363aaa ↔ 0m363bbb'),
    panelD.body.replace(/\n/g, ' / '))
  const logD = join(caseD.ws, '.dsh-meow-p363d', 'dream-debug.log')
  const logDText = existsSync(logD) ? readFileSync(logD, 'utf8') : ''
  ok('P363f neighbor-fix 日志也带唯一前缀（注入账的「断开一跳」不会只印 8 位）',
    logDText.includes(`a=${da1} b=${db1} via=mute`) && logDText.includes(`a=${da2} b=${db2} via=mute`) &&
      !logDText.includes('a=0m363aaa b=0m363bbb'),
    logDText.split('\n').filter((l) => l.includes('neighbor-fix')).join(' | '))
  await link363.execute({ action: 'unmute', a: A1, b: B1 }, execD)
  const leftFixesD = NB.readNeighborFixes(caseD.ws, 8)
  ok('P363g unmute 只撤对应那条修过账，同前缀的另一条留下',
    leftFixesD.length === 1 && leftFixesD[0].a === da2 && leftFixesD[0].b === db2,
    JSON.stringify(leftFixesD.map((f) => `${f.a}|${f.b}`)))
}

// ── P372：尾注教模型抄的 b 应是「行首方括号里显示的短 id」，不是固定 8 位 ──────
{
  const A372 = '0mp372aa-' + '1'.repeat(32)
  const B372 = '0mp372aa-' + '2'.repeat(32)
  const short372 = (id) => (id === B372 ? '0mp372aa-2' : '0mp372aa-1')
  const R372 = [
    '星图邻域（1 跳，2 条）：',
    '',
    '1. [fact] 甲 强度 0.82 排期口径',
    `  id: meow:ws:fact:${A372}`,
    '  为什么：经由「来源」的cooc关联扩散而来',
    '2. [fact] 乙 强度 0.82 排期口径',
    `  id: ${B372}`,
    '  为什么：经由「来源」的cooc关联扩散而来',
  ].join('\n')
  const blk372 = NB.neighborBlockOf(R372, { max: 4, chars: 3000, shorten: short372 })
  const t372 = blk372?.text ?? ''
  ok('P372a 多条邻域的尾注教抄「行首方括号短 id」，不再写死 8 位',
    t372.includes('[0mp372aa-1]') && t372.includes('[0mp372aa-2]') &&
      t372.includes('行首方括号短 id') && !t372.includes('行首那 8 位') && !t372.includes('行首 8 位'),
    t372.split('\n').pop()?.slice(0, 120) ?? '')
  const one372 = R372.split('\n').slice(0, 5).join('\n')
  const blk372b = NB.neighborBlockOf(one372, { max: 4, chars: 3000, shorten: short372 })
  const t372b = blk372b?.text ?? ''
  ok('P372b 单条邻域的短尾注也教抄方括号里的短 id，不再写死 8 位',
    t372b.includes('[0mp372aa-1]') && t372b.includes('行首方括号短 id') &&
      !t372b.includes('行首 8 位') && !t372b.includes('行首那 8 位'),
    t372b.split('\n').pop()?.slice(0, 120) ?? '')
}

// ── P435 [2026-12-16] 跳过集合里的唯一短前缀/完整 id 不能拿前 8 位连坐同前缀兄弟 ──
{
  const A435 = '0m435aaa1-' + '1'.repeat(32)
  const B435 = '0m435aaa2-' + '2'.repeat(32)
  const R435 = [
    '星图邻域（1 跳，2 条）：',
    '',
    '1. [fact] 甲 强度 0.82 排期口径',
    `  id: meow:ws:fact:${A435}`,
    '  为什么：经由「来源」的cooc关联扩散而来',
    '2. [fact] 乙 强度 0.82 另一段排期口径',
    `  id: meow:ws:fact:${B435}`,
    '  为什么：经由「来源」的cooc关联扩散而来',
  ].join('\n')
  const short435 = (id) => (String(id).startsWith('0m435aaa1') ? '0m435aaa1' : '0m435aaa2')
  const blk435a = NB.neighborBlockOf(R435, { max: 4, chars: 3000, skip: ['0m435aaa1'], shorten: short435 })
  ok('P435a skip 为 9 位唯一短前缀时只跳过对应条，留下同 8 位前缀的兄弟',
    blk435a !== null && blk435a.skipped === 1 && blk435a.ids.length === 1 && blk435a.ids[0] === B435,
    blk435a === null ? 'null' : `skipped=${blk435a.skipped} ids=${blk435a.ids.join(',')}`)
  const blk435b = NB.neighborBlockOf(R435, { max: 4, chars: 3000, skip: [A435], shorten: short435 })
  ok('P435b skip 为完整 id 时只跳过对应条，留下同 8 位前缀的兄弟',
    blk435b !== null && blk435b.skipped === 1 && blk435b.ids.length === 1 && blk435b.ids[0] === B435,
    blk435b === null ? 'null' : `skipped=${blk435b.skipped} ids=${blk435b.ids.join(',')}`)
}

// ── P642 错边账的读侧也要按 hidden 收窄：别人的 private 编号不进日志 ──────────
{
  const { neighborSuspectPath } = await import(pathToFileURL(join(root, 'lib', 'macro', 'store.js')).href)
  const PRV = 'prv642aa-1111-4222-8333-444444444444'
  const PUB = 'pub642aa-1111-4222-8333-444444444444'
  const NEXT = 'nxt642bb-1111-4222-8333-444444444444'
  const REV = 'rev642cc-1111-4222-8333-444444444444'
  const p642Recall = (id) => [
    '星图邻域（1 跳，1 条）：', '',
    '1. [lesson] 项目甲     强度 0.82 部署排期说明',
    `  id: ws:${id}`,
    '  为什么：经由「部署排期」的cooc关联扩散而来',
  ].join('\n')
  const p642Ask = { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '今天这个天气真好啊' }] }
  const p642Run = async (name, edges, recallId, hidden) => {
    const ws = join(tmpHome, 'p642-' + name)
    const ledgerPath = neighborSuspectPath(ws)
    mkdirSync(dirname(ledgerPath), { recursive: true })
    writeFileSync(ledgerPath, JSON.stringify({ v: 1, round: 10, edges }), 'utf8')
    const inj = NB.createNeighborInjector({
      ctx: { on: () => () => {} },
      bridge: { tryCall: async () => ({ text: p642Recall(recallId) }) },
      config: {},
      meowDir: () => '.dsh-meow',
      logger: () => {},
      loadLlm: async () => ({ createUserMessage: (o) => o }),
      execOf: () => ({ visibility: hidden === null ? {} : { hidden } }),
    })
    const sid = 'p642-' + name
    const out = await inj.decide({ agent: { session: { id: sid, header: { cwd: ws } } } }, { kind: 'enter', messages: [p642Ask] })
    const logPath = join(ws, '.dsh-meow', 'dream-debug.log')
    return { out, log: existsSync(logPath) ? readFileSync(logPath, 'utf8') : '' }
  }
  const edge = { n: 3, first: 8, last: 10 }
  const mixed = { [`${PRV}|${PRV}`]: edge, [`${PUB}|${PUB}`]: edge }

  const a = await p642Run('mixed', mixed, NEXT, new Set([PRV]))
  const aLines = a.log.split('\n').filter((line) => line.includes('neighbor-suspect'))
  ok('P642a 混合账本成功注入：日志只列可见的待压账跳，不带别人的 private 编号',
    a.out.messages.length === 2 && a.out.messages[1].content[0].text.includes('nxt642bb') &&
      aLines.length === 1 && aLines[0].includes('ids=' + PUB) && !a.log.toLowerCase().includes('prv642aa'),
    aLines[0] ?? a.log.slice(-260))

  const b = await p642Run('only-private', { [`${PRV}|${PRV}`]: edge }, NEXT, new Set([PRV]))
  const bLines = b.log.split('\n').filter((line) => line.includes('neighbor-suspect'))
  ok('P642b 账本只有不可见跳时不谎报压住邻域，也不为它另写一条错边日志',
    b.out.messages.length === 2 && b.out.messages[1].content[0].text.includes('nxt642bb') &&
      bLines.length === 0 && !b.log.toLowerCase().includes('prv642aa') &&
      Object.keys(NB.readSuspectLedger(join(tmpHome, 'p642-only-private')).edges).some((key) => key.startsWith(PRV + '|')),
    bLines[0] ?? b.log.slice(-260))

  const c = await p642Run('short-hidden', { [`${PRV}|${PRV}`]: edge }, NEXT, new Set([PRV.slice(0, 8)]))
  const cLines = c.log.split('\n').filter((line) => line.includes('neighbor-suspect'))
  ok('P642c hidden 账只有 8 位短编号时，同样挡住账本里的完整 private 编号',
    c.out.messages.length === 2 && cLines.length === 0 && !c.log.toLowerCase().includes('prv642aa'),
    cLines[0] ?? c.log.slice(-260))

  const d = await p642Run('blocked', { [`${PRV}|${PRV}`]: edge, [`${REV}|${REV}`]: edge }, REV, new Set([PRV]))
  const dSkip = d.log.split('\n').find((line) => line.includes('reason=suspect')) ?? ''
  ok('P642d 可见跳被压住而整块留空：只报可见条数 1 与可见编号，不带 private 编号',
    d.out.messages.length === 1 && /reason=suspect sid=p642-blocked withheld=1 turns=3 ids=rev642cc\b/.test(dSkip) &&
      !d.log.toLowerCase().includes('prv642aa'), dSkip || d.log.slice(-260))

  const e = await p642Run('both-visible', mixed, NEXT, new Set())
  const eLines = e.log.split('\n').filter((line) => line.includes('neighbor-suspect'))
  ok('P642e 阴性对照：没有 hidden 时可见待压账跳原样保留，不误删共享账本',
    eLines.length === 1 && eLines[0].includes('ids=' + PRV + ',' + PUB) &&
      Object.keys(NB.readSuspectLedger(join(tmpHome, 'p642-both-visible')).edges).length === 2,
    eLines[0] ?? e.log.slice(-260))
}

// ── P661 错边账的可见性必须同时检查两个端点，不能只看被压住的邻居 ──────────
{
  const { neighborSuspectPath } = await import(pathToFileURL(join(root, 'lib', 'macro', 'store.js')).href)
  const SRC = 'src661aa-1111-4222-8333-444444444444'
  const MID = 'mid661bb-1111-4222-8333-444444444444'
  const DST = 'dst661cc-1111-4222-8333-444444444444'
  const OTHER = 'oth661dd-1111-4222-8333-444444444444'
  const p661Recall = (id) => [
    '星图邻域（1 跳，1 条）：', '',
    '1. [lesson] 项目甲     强度 0.82 部署排期说明',
    `  id: ws:${id}`,
    '  为什么：经由「部署排期」的cooc关联扩散而来',
  ].join('\n')
  const p661Ask = { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '今天这个天气真好啊' }] }
  const p661Run = async (name, edges, recallId, hidden) => {
    const ws = join(tmpHome, 'p661-' + name)
    const ledgerPath = neighborSuspectPath(ws)
    mkdirSync(dirname(ledgerPath), { recursive: true })
    writeFileSync(ledgerPath, JSON.stringify({ v: 1, round: 10, edges }), 'utf8')
    const inj = NB.createNeighborInjector({
      ctx: { on: () => () => {} },
      bridge: { tryCall: async () => ({ text: p661Recall(recallId) }) },
      config: {}, meowDir: () => '.dsh-meow', logger: () => {},
      loadLlm: async () => ({ createUserMessage: (o) => o }),
      execOf: () => ({ visibility: { hidden } }),
    })
    const sid = 'p661-' + name
    const out = await inj.decide({ agent: { session: { id: sid, header: { cwd: ws } } } }, { kind: 'enter', messages: [p661Ask] })
    const logPath = join(ws, '.dsh-meow', 'dream-debug.log')
    return { out, log: existsSync(logPath) ? readFileSync(logPath, 'utf8') : '', ws }
  }
  const edge = { n: 3, first: 8, last: 10 }
  const cross = { [`${SRC}|${MID}`]: edge }

  const a = await p661Run('private-source', cross, MID, new Set([SRC]))
  const aSuspect = a.log.split('\n').filter((line) => line.includes('neighbor-suspect'))
  ok('P661a 私有起点→可见邻居：起点不可见，整跳不参与压账，可见邻居正常注入且不记待压账日志',
    a.out.messages.length === 2 && a.out.messages[1].content[0].text.includes(MID.slice(0, 8)) &&
      aSuspect.length === 0 && !a.log.includes('reason=suspect') &&
      Object.keys(NB.readSuspectLedger(a.ws).edges).includes(`${SRC}|${MID}`),
    a.out.messages[1]?.content[0]?.text.slice(0, 80) ?? a.log.slice(-260))

  const b = await p661Run('private-neighbor', cross, OTHER, new Set([MID]))
  ok('P661b 私有邻居端点不参与压账：公开的其他邻居照常注入，也不记这条私有跳的日志',
    b.out.messages.length === 2 && b.out.messages[1].content[0].text.includes(OTHER.slice(0, 8)) &&
      !b.log.includes('neighbor-suspect') && !b.log.includes(MID) &&
      Object.keys(NB.readSuspectLedger(b.ws).edges).includes(`${SRC}|${MID}`),
    b.out.messages[1]?.content[0]?.text.slice(0, 80) ?? b.log.slice(-260))

  const c = await p661Run('short-private-source', cross, MID, new Set([SRC.slice(0, 8)]))
  ok('P661c hidden 只有起点的 8 位短编号时，同样不拿别人的边压可见邻居',
    c.out.messages.length === 2 && c.out.messages[1].content[0].text.includes(MID.slice(0, 8)) && !c.log.includes('neighbor-suspect'),
    c.log.slice(-260))

  const d = await p661Run('mixed-cross', { ...cross, [`${OTHER}|${DST}`]: edge }, MID, new Set([SRC]))
  const dLine = d.log.split('\n').find((line) => line.includes('neighbor-suspect')) ?? ''
  ok('P661d 混合跨条账：只数两端可见的那一跳，私有起点整跳排除，正常邻居照样注入',
    d.out.messages.length === 2 && d.out.messages[1].content[0].text.includes(MID.slice(0, 8)) &&
      /withheld=1\b/.test(dLine) && dLine.includes(`ids=${DST}`) && !dLine.includes(OTHER) &&
      !d.log.includes(SRC) && !d.log.includes(MID),
    dLine || d.log.slice(-260))

  const e = await p661Run('both-visible', cross, MID, new Set())
  const eSkip = e.log.split('\n').find((line) => line.includes('reason=suspect')) ?? ''
  ok('P661e 阴性对照：两端没有隐藏时，原来的跨条错边仍压住邻居并保留账本',
    e.out.messages.length === 1 && /withheld=1\b/.test(eSkip) && NB.readSuspectLedger(e.ws).round === 10,
    eSkip || e.log.slice(-260))
}

// ── P677 修过账备注存盘时按完整码点截断，不能把 emoji 劈成孤立代理 ────────────
{
  const STORE = await import(pathToFileURL(join(root, 'lib', 'macro', 'store.js')).href)
  const emoji = String.fromCodePoint(0x1f600)
  const wsUni = join(tmpHome, 'ws-p677-unicode')
  const wsAscii = join(tmpHome, 'ws-p677-ascii')
  const note = `${'甲'.repeat(239)}${emoji}备注尾`
  const want = `${'甲'.repeat(239)}${emoji}`
  const saved = NB.recordNeighborFix(wsUni, { a: '0mp677aa', b: '0mp677bb', round: 2, cleared: 1, note, now: new Date('2026-12-20T02:50:00Z') })
  const row = NB.readNeighborFixes(wsUni, 8)[0]
  const rawDisk = readFileSync(STORE.neighborFixesPath(wsUni), 'utf8')
  const bad = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/
  ok('P677a 备注在 emoji 前按完整码点收尾，写入、磁盘与读回一致', saved && row?.note === want && JSON.parse(rawDisk).fixes[row.a + '|' + row.b]?.note === want && !bad.test(row?.note ?? ''), JSON.stringify({ tail: row?.note?.slice(-4), units: row?.note?.length }))
  ok('P677b 原始 JSON 不夹带半个代理的转义，读回无替换字符', rawDisk.includes(emoji) && !rawDisk.toLowerCase().includes('\\ud83d') && !row?.note?.includes('\uFFFD'), rawDisk.slice(rawDisk.indexOf('"note"'), rawDisk.indexOf('"note"') + 68))
  const asciiSaved = NB.recordNeighborFix(wsAscii, { a: '0mp677cc', b: '0mp677dd', note: 'b'.repeat(260), now: new Date('2026-12-20T02:50:00Z') })
  const asciiRow = NB.readNeighborFixes(wsAscii, 8)[0]
  ok('P677c ASCII 超限备注照旧保留前 240 字符，不增省略号', asciiSaved && asciiRow?.note === 'b'.repeat(240))
}

// ── P730 邻域旁账写盘失败不能回成功；恢复写入后销账与撤销照常生效 ────────────
{
  const STORE730 = await import(pathToFileURL(join(root, 'lib', 'macro', 'store.js')).href)
  const ws730 = join(tmpHome, 'ws-p730-ledger-persistence')
  const aOld = '0mp730aa'
  const bOld = '0mp730bb'
  const aNew = '0mp730cc'
  const bNew = '0mp730dd'
  ok('P730a 前置：修过账旧记录成功落盘', NB.recordNeighborFix(ws730, { a: aOld, b: bOld, round: 1, note: '旧账保留', now: new Date('2026-12-20T01:00:00Z') }) === true)
  const fixes730 = STORE730.neighborFixesPath(ws730)
  const suspect730 = STORE730.neighborSuspectPath(ws730)
  mkdirSync(dirname(suspect730), { recursive: true })
  const beforeFixes730 = readFileSync(fixes730, 'utf8')
  fs.writeFileSync(suspect730, JSON.stringify({ v: 1, at: '2026-12-20T01:00:00Z', round: 3, edges: { [`${aOld}|${bOld}`]: { n: 3, first: 1, last: 3 } } }))
  const beforeSuspect730 = readFileSync(suspect730, 'utf8')
  const realWrite730 = fs.writeFileSync
  let savedNew730
  let droppedOld730
  let cleared730
  fs.writeFileSync = function (file, ...rest) {
    if (file === fixes730 || file === suspect730) {
      const err = new Error('P730 isolated write denied')
      err.code = 'EACCES'
      throw err
    }
    return realWrite730.call(this, file, ...rest)
  }
  syncBuiltinESMExports()
  try {
    savedNew730 = NB.recordNeighborFix(ws730, { a: aNew, b: bNew, round: 9, note: '新账没有写进去', now: new Date('2026-12-20T02:00:00Z') })
    droppedOld730 = NB.dropNeighborFix(ws730, aOld, bOld)
    cleared730 = NB.clearSuspectEdge(ws730, aOld, bOld)
  } finally {
    fs.writeFileSync = realWrite730
    syncBuiltinESMExports()
  }
  const oldFixes730 = NB.readNeighborFixes(ws730, 8).map((row) => row.a)
  const oldSuspect730 = Object.keys(NB.readSuspectLedger(ws730).edges)
  ok('P730b 修过账写入失败：recordNeighborFix 返回 false，不伪报新账已存',
    savedNew730 === false && readFileSync(fixes730, 'utf8') === beforeFixes730 && JSON.stringify(oldFixes730) === JSON.stringify([aOld]) && !oldFixes730.includes(aNew),
    JSON.stringify({ savedNew730, oldFixes730 }))
  ok('P730c 撤销修过账写入失败：dropNeighborFix 返回 false，旧账仍可读',
    droppedOld730 === false && readFileSync(fixes730, 'utf8') === beforeFixes730 && JSON.stringify(oldFixes730) === JSON.stringify([aOld]),
    JSON.stringify({ droppedOld730, oldFixes730 }))
  ok('P730d 销错边账写入失败：clearSuspectEdge 返回 0，旧错边仍在账上',
    cleared730 === 0 && readFileSync(suspect730, 'utf8') === beforeSuspect730 && oldSuspect730.includes(`${aOld}|${bOld}`),
    JSON.stringify({ cleared730, oldSuspect730 }))
  const savedAfter730 = NB.recordNeighborFix(ws730, { a: aNew, b: bNew, round: 9, note: '恢复写入', now: new Date('2026-12-20T02:00:00Z') })
  const droppedAfter730 = NB.dropNeighborFix(ws730, aOld, bOld)
  const clearedAfter730 = NB.clearSuspectEdge(ws730, aOld, bOld)
  const afterFixes730 = NB.readNeighborFixes(ws730, 8).map((row) => row.a)
  ok('P730e 写入恢复：新账落盘且旧账成功撤销，返回成功与磁盘一致',
    savedAfter730 === true && droppedAfter730 === true && JSON.stringify(afterFixes730) === JSON.stringify([aNew]),
    JSON.stringify({ savedAfter730, droppedAfter730, afterFixes730 }))
  ok('P730f 写入恢复：旧错边成功销账并返回 1',
    clearedAfter730 === 1 && Object.keys(NB.readSuspectLedger(ws730).edges).length === 0,
    JSON.stringify({ clearedAfter730, edges: Object.keys(NB.readSuspectLedger(ws730).edges) }))
}

// ── P734 星图屏蔽成功但观察账未清时，单对与批量回执都要如实说明 ──────────────
{
  const STORE734 = await import(pathToFileURL(join(root, 'lib', 'macro', 'store.js')).href)
  const LINK734 = await import(pathToFileURL(join(root, 'lib', 'macro', 'defs', 'link.js')).href)
  const p734 = [
    ['0mp734aa-11111111111111111111111111111111', '0mp734bb-22222222222222222222222222222222'],
    ['0mp734cc-33333333333333333333333333333333', '0mp734dd-44444444444444444444444444444444'],
  ]
  const ws734 = join(tmpHome, 'ws-p734-mute-cleanup')
  const suspect734 = STORE734.neighborSuspectPath(ws734)
  mkdirSync(dirname(suspect734), { recursive: true })
  const edges734 = Object.fromEntries([...p734, ['0mp734ee-55555555555555555555555555555555', '0mp734ff-66666666666666666666666666666666']].map(([a, b]) => [`${a}|${b}`, { n: 3, first: 1, last: 3 }]))
  writeFileSync(suspect734, JSON.stringify({ v: 1, at: '2026-12-20T10:00:00Z', round: 3, edges: edges734 }), 'utf8')
  const before734 = readFileSync(suspect734, 'utf8')
  const tool734 = LINK734.createLink({
    flow: {
      resolveIdDetail: async (id) => ({ kind: 'ok', id }),
      tryCall: async () => ({ entry: true, text: '已屏蔽这一跳（重建也不会再连）' }),
      flushLinks: async () => {},
      linkCallMs: 500,
    },
    meowDir: () => '.dsh-meow',
  })
  const exec734 = { agent: { session: { header: { cwd: ws734 } } } }
  const realWrite734 = fs.writeFileSync
  const denySuspect734 = () => {
    fs.writeFileSync = function (file, ...rest) {
      if (file === suspect734) {
        const err = new Error('P734 isolated suspect write denied')
        err.code = 'EACCES'
        throw err
      }
      return realWrite734.call(this, file, ...rest)
    }
    syncBuiltinESMExports()
  }
  const allowSuspect734 = () => {
    fs.writeFileSync = realWrite734
    syncBuiltinESMExports()
  }
  let out734 = ''
  try {
    denySuspect734()
    out734 = String(await tool734.execute({ action: 'mute', pairs: p734 }, exec734))
  } finally {
    allowSuspect734()
  }
  const left734 = Object.keys(NB.readSuspectLedger(ws734).edges)
  const fixes734 = NB.readNeighborFixes(ws734, 8)
  ok('P734a 批量屏蔽成功但观察账写盘失败：仍计两跳已屏蔽，不说观察记录已销，并点名仍未清掉',
    out734.includes('摘掉 2 跳') && out734.includes('断掉的这些不会再出现在邻域注入里') &&
      !out734.includes('账上的观察记录也一起销了') && out734.includes('2 跳的错边观察记录还在磁盘上，这次没销掉'),
    JSON.stringify(out734))
  ok('P734b 批量清账失败不回滚星图成绩：旧观察账逐字未动，两行修过账都如实记 cleared=0',
    readFileSync(suspect734, 'utf8') === before734 && left734.length === 3 &&
      fixes734.length === 2 && fixes734.every((row) => row.cleared === 0),
    JSON.stringify({ left734, fixes734: fixes734.map((row) => ({ a: row.a, cleared: row.cleared })) }))

  const ws734s = join(tmpHome, 'ws-p734-single-cleanup')
  const suspect734s = STORE734.neighborSuspectPath(ws734s)
  mkdirSync(dirname(suspect734s), { recursive: true })
  const [a734s, b734s] = p734[0]
  writeFileSync(suspect734s, JSON.stringify({ v: 1, at: '2026-12-20T10:00:00Z', round: 3, edges: { [`${a734s}|${b734s}`]: { n: 3, first: 1, last: 3 } } }), 'utf8')
  const before734s = readFileSync(suspect734s, 'utf8')
  const realWrite734s = fs.writeFileSync
  let out734s = ''
  try {
    fs.writeFileSync = function (file, ...rest) {
      if (file === suspect734s) {
        const err = new Error('P734 isolated single suspect write denied')
        err.code = 'EACCES'
        throw err
      }
      return realWrite734s.call(this, file, ...rest)
    }
    syncBuiltinESMExports()
    out734s = String(await tool734.execute({ action: 'mute', a: a734s, b: b734s }, { agent: { session: { header: { cwd: ws734s } } } }))
  } finally {
    fs.writeFileSync = realWrite734s
    syncBuiltinESMExports()
  }
  ok('P734c 单对屏蔽成功但观察账未清：保留星图回执并补警告，旧观察记录仍在磁盘上',
    out734s.startsWith('已屏蔽这一跳（重建也不会再连）') && out734s.includes('这跳的错边观察账这次没销掉') &&
      out734s.includes('旧记录仍在磁盘上，本次没有清掉') &&
      readFileSync(suspect734s, 'utf8') === before734s && NB.readSuspectLedger(ws734s).edges[`${a734s}|${b734s}`]?.n === 3,
    JSON.stringify(out734s))

  const out734r = String(await tool734.execute({ action: 'mute', pairs: p734 }, exec734))
  const left734r = Object.keys(NB.readSuspectLedger(ws734).edges)
  const fixes734r = NB.readNeighborFixes(ws734, 8)
  ok('P734d 写入恢复后重试：只销本次两跳，未涉及的第三跳留着，修过账改记 cleared=1，回执恢复已同步销账的承诺',
    out734r.includes('摘掉 2 跳') && out734r.includes('账上的观察记录也一起销了') &&
      !out734r.includes('这次没销掉') && left734r.length === 1 && left734r[0] === '0mp734ee-55555555555555555555555555555555|0mp734ff-66666666666666666666666666666666' &&
      fixes734r.length === 2 && fixes734r.every((row) => row.cleared === 1),
    JSON.stringify({ out734r, left734r, fixes734r: fixes734r.map((row) => ({ a: row.a, cleared: row.cleared })) }))
}

// 那个句柄在 Windows 上会占住临时工作区，不关就删不掉（EPERM）。收尾前统一关掉。
const MeowMod = await import(pathToFileURL(join(root, 'vendor/meow-memory/lib/index.js')).href)
MeowMod.closeAllDbs()
rmSync(tmpHome, { recursive: true, force: true })

console.log('')
if (fail > 0) {
  console.log(`FAILED  passed ${pass} / failed ${fail}`)
  for (const b of bad) console.log('  ✗ ' + b)
  process.exitCode = 1
} else {
  console.log(`ALL PASS  probe-neighbor：${pass}/${pass}`)
}
