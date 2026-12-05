// [macro-memory 0.9.2 · W1] 判据：空手要说得出**是哪一种空手**。
//
// 背景（`docs/PLAN-COMMERCIAL.md` §1.2 C 与 §1.3 第 4 条）：0.9.2 之前零命中只有一句话。
// 三件完全不同的事被说成同一句「没查到」，读者只能自己猜该干什么：
//
//   ① `库空`         这个工作区一条记忆都没有 → 该**写一条**，不是换词
//   ② `库里没有`     库里有东西，但问句实词一次都没出现过 → 该**换词**
//   ③ `有但没排上来` 词出现过，但拿到的那几条全在弱档 / 被收口折掉 → 该**放宽门槛**
//
// 这个探针要证明六件事：
//
//   V0 形状：`verdictOf` 从引擎导出、`memory_search` 出口把判定挂成**非枚举** `_verdict`、
//      三句文案各有常量、`plain` 的三路分派不许把「层名写错」盖掉
//   V1 纯函数：四条路各走一次，`kind` 必须分别是 emptyLib / noSuchWord / notRanked / ok
//   V2 判据顺序：库空优先于一切（空库 + 有命中这种自相矛盾的输入也判 emptyLib）；
//      `dropped>0` 必须让「全被折掉」落进 notRanked，而不是 noSuchWord
//   V3 真库：空库里查任意词 → 回执说「还没有记忆」且不说「换词」；写一条后再查不存在的词 →
//      回执说「一次都没出现过」；弱档语料下查 → 回执说「弱匹配」
//   V4 不串味：三句文案互斥（同一次回执里不许出现两种空手说法）；
//      层名写错时**不许**说「库里没有」——那是把参数错误卖成记忆不存在
//   V5 不泄漏：`_verdict` 不进 JSON 回执（可枚举就漏），三句文案在正常命中时一个字都不出现
//
// 零网络、零 LLM、零外部数据集：只用临时目录里的一只真库。
import { readFileSync } from 'node:fs';
import { root } from './_root.mjs';

let pass = 0;
let fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) {
    pass += 1;
    console.log(`PASS ${name}${detail === '' ? '' : ` · ${detail}`}`);
  } else {
    fail += 1;
    console.log(`FAIL ${name}${detail === '' ? '' : ` · ${detail}`}`);
  }
};

const ENGINE = readFileSync(new URL('../vendor/meow-memory/lib/index.js', import.meta.url), 'utf8');
const MEOW_SRC = readFileSync(new URL('../lib/macro/contract.js', import.meta.url), 'utf8');

// 三句文案的「指纹」：探针不认整句（文案会改），只认每句里最独有的那半句。
// 每一条都必须是**只有那一路**才会说出口的话，否则 V4 的互斥就判不出来。
const SAY = {
  emptyLib: '这个工作区还没有记忆',
  noSuchWord: '一次都没出现过',
  notRanked: '弱匹配',
};

// ── V0 形状 ──────────────────────────────────────────────────────────────
{
  const hasFn = ENGINE.includes('function verdictOf(docs, query, hits, opts = {})');
  const exported = /export\s*\{[^}]*\bverdictOf\b/.test(ENGINE) || ENGINE.includes('\n  verdictOf,');
  ok('V0a 引擎里有 verdictOf 这个纯函数', hasFn);
  ok('V0b verdictOf 从引擎导出（探针要能亲手调）', exported);
  const nonEnum = ENGINE.includes('Object.defineProperty(resp, "_verdict"') && ENGINE.includes('enumerable: false');
  ok('V0c memory_search 出口把判定挂成非枚举 _verdict', nonEnum);
  const three = ENGINE.includes('emptyLibNote') && ENGINE.includes('noSuchWordNote') && ENGINE.includes('notRankedNote');
  ok('V0d 三句文案各有自己的常量（不许挤进一句话里）', three);
  // 老话让位、但老话本身不许被改。这三条一起看才叫「让位」：
  //   ① 老话自己的条件行还在，且仍然只在「真的空手」时成立（plainNote 这一行是它唯一的家）；
  //   ② 回执实际用的 `plain` 按「三句优先、老话兜底」取；
  //   ③ note 数组首位仍是裸标识符 `plain`——contract 的 vendor-search-param 钉的就是这个位置。
  const plainLet =
    ENGINE.includes('const plainNote = hits.length === 0 && !explicitLevels && !statusDead') &&
    // [0.51.3 · 长文文档] docScope 是整篇取回，不该用「全库空手」的三句话评价它；
    // plainShown 只在普通检索里等于 plainNote，note 数组首位仍是裸标识符 plain。
    (ENGINE.includes('const plain = emptyLibNote || noSuchWordNote || notRankedNote || plainNote;') ||
      ENGINE.includes('const plain = emptyLibNote || noSuchWordNote || notRankedNote || plainShown;')) &&
    ENGINE.includes('const plainShown = docScopeOn ? "" : plainNote;') &&
    ENGINE.includes('const weakShown = docScopeOn ? "" : weakNote;') &&
    ENGINE.includes('const note = [plain,');
  ok('V0e 原 plain 让位给三句，且仍然只在「真的空手」时说话', plainLet);
}

const Meow = await import('../vendor/meow-memory/lib/index.js');
const { verdictOf } = Meow;
ok('V0f 运行时能拿到 verdictOf 函数', typeof verdictOf === 'function', typeof verdictOf);

// ── V1 纯函数四条路 ───────────────────────────────────────────────────────
const DOC1 = {
  id: 'f1',
  level: 'fact',
  title: '翡翠折光率',
  content: '翡翠的折光率是 1.66，用折射仪量',
  keywords: ['翡翠', '折光率'],
  project: '宝石',
};
{
  const e = verdictOf([], '翡翠', []);
  ok('V1a 空库 → emptyLib', e.kind === 'emptyLib', JSON.stringify(e));

  const n = verdictOf([DOC1], '钉钉子', []);
  ok('V1b 词一次都没出现过 → noSuchWord', n.kind === 'noSuchWord', JSON.stringify(n));
  ok('V1c noSuchWord 带上「库里一个都没有」的实词证据（dfSeen=0）', n.dfSeen === 0 && n.dfTotal > 0);

  const r = verdictOf([DOC1], '翡翠', [{ _bandOut: 2 }, { _bandOut: 3 }]);
  ok('V1d 有命中但全在弱档 → notRanked', r.kind === 'notRanked', JSON.stringify(r));
  ok('V1e notRanked 数得出弱档条数', r.bandCounts.weak === 2 && r.bandCounts.strong === 0);

  const g = verdictOf([DOC1], '翡翠', [{ _bandOut: 0 }, { _bandOut: 1 }]);
  ok('V1f 有强 / 中档命中 → ok（这是正常检索，不是「不知道」）', g.kind === 'ok', JSON.stringify(g));
}

// ── V2 判据顺序与边界 ─────────────────────────────────────────────────────
{
  // 库空优先：即使调用方自相矛盾地给了命中，也必须是「库空」——因为任何检索都无从谈起。
  const contra = verdictOf([], '翡翠', [{ _bandOut: 0 }]);
  ok('V2a 库空优先于一切（空库 + 给命中 → 仍判 emptyLib）', contra.kind === 'emptyLib', JSON.stringify(contra));

  // 全被收口折掉：词出现过（dfSeen>0）、found>0（清单里算上了 dropped），一条都不在回执里。
  const trimmed = verdictOf([DOC1], '翡翠', [], { dropped: 3 });
  ok('V2b 有候选但全被折掉 → notRanked（不是 noSuchWord）', trimmed.kind === 'notRanked', JSON.stringify(trimmed));
  ok('V2c 折掉的条数被记进 found / dropped', trimmed.found === 3 && trimmed.dropped === 3);

  // 词出现过但零命中且没有 dropped：仍是 notRanked（词在库里，只是没排上来）。
  const seenNoHit = verdictOf([DOC1], '翡翠', []);
  ok('V2d 词出现过却零命中 → notRanked（词在库里，不是库里没有）', seenNoHit.kind === 'notRanked', JSON.stringify(seenNoHit));

  // 档号缺失时不编档：`bandCounts.none` 要数得出来，且不许因此判成 notRanked。
  const noBand = verdictOf([DOC1], '翡翠', [{}, {}]);
  ok('V2e 命中条目缺档号 → 不编档（none=2），也不因此判「有但没排上来」', noBand.bandCounts.none === 2 && noBand.kind === 'ok', JSON.stringify(noBand));

  // 虚词不算实词：问句全是「怎么」「什么」时，dfTotal 不许被它们撑起来当成「词出现过」。
  const funcOnly = verdictOf([DOC1], '怎么 什么 一下', []);
  ok('V2f 纯虚词问句的实词集合被剔空（dfTotal=0）', funcOnly.dfTotal === 0, JSON.stringify(funcOnly));
}

// ── V3 真库端到端 ─────────────────────────────────────────────────────────
{
  const { mkdtempSync, mkdirSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');

  const home = mkdtempSync(join(tmpdir(), 'probe-verdict-'));
  const ws = join(home, 'ws');
  mkdirSync(ws, { recursive: true });
  const T = new Map();
  Meow.registerMemoryTools((t) => T.set(t.name, t), '.dsh-meow');
  const db = Meow.getDb(ws, '.dsh-meow');
  const exec = { agent: { session: { header: { cwd: ws, id: 'sess-probe-verdict' } } } };
  const run = (name, args) => T.get(name).execute(args, exec);
  const noteOf = (r) => String(r?.note ?? '');

  try {
    // ① 库空：一条都没有时查任何词
    const e = await run('memory_search', { query: '翡翠 折光率', k: 5 });
    const en = noteOf(e);
    ok('V3a 空库里查 → 回执说「还没有记忆」', en.includes(SAY.emptyLib), en.slice(0, 90));
    ok('V3b 空库时不许教人「换词」（那是把「该写」说成「该搜」）', !en.includes(SAY.noSuchWord), en.slice(0, 90));
    ok('V3c 空库时 _verdict.kind 就是 emptyLib', e?._verdict?.kind === 'emptyLib', JSON.stringify(e?._verdict ?? null));

    // 写一条真实内容，让库不再空
    await run('memory_remember', { content: '翡翠的折光率是 1.66，用折射仪量，折光率校准每月一次', level: 'fact', project: '分辩测试', keywords: ['翡翠', '折光率'], importance: 2 });

    // ② 库里没有这个词
    const n = await run('memory_search', { query: 'zzzqqq 不存在的词汇 xxyy', k: 5 });
    const nn = noteOf(n);
    ok('V3d 词不在库里 → 回执说「一次都没出现过」', nn.includes(SAY.noSuchWord), nn.slice(0, 90));
    ok('V3e 词不在库里时不许说「还没有记忆」', !nn.includes(SAY.emptyLib), nn.slice(0, 90));
    ok('V3f 词不在库里时 _verdict.kind 是 noSuchWord', n?._verdict?.kind === 'noSuchWord', JSON.stringify(n?._verdict ?? null));

    // ③ 有但没排上来：这条在真库里**造不出来**，必须在这一层用真库算出的量证明路径是活的。
    //
    // 为什么造不出来（实测，别再来试一遍）：
    //  · `bandize`（引擎 L3228）第一行就是 `if (total < 2) return hits;`——单条候选根本不定档，
    //    `_bandOut` 是 undefined，只能归 `none`（V2f 那条已钉住「无档不编档」）。
    //  · 候选 ≥2 时 `setBandsByThreshold` / `setBandsBySort` 按 raw 从高到低扫，**第一条非指认命中
    //    必然是档号 0**；`trimByBand` 里 `sameBand` 数的是 `!(_band > 0)`，所以 k ≥ 1 时恒有
    //    `sameBand ≥ 1` → `keep = Math.min(sliced.length, Math.max(minKeep, sameBand)) ≥ 1`。
    //    于是「收口把候选全折掉」在 k ≥ 1 时 `dropped` 恒为 0（`min_rel` 也只会留下榜首那一条）。
    //  · 剩下的唯一形态「命中全部落在档号 >0」在定档规则下不可能出现：第一名固定是 0 档。
    // 结论：第三种「不知道」只可能由 `verdictOf` 在**档号 >0 全占**或**上游已折掉候选**时判定；
    // 这两路都用真库现算的 docCount / dfSeen 喂进去，证明的不是「能造语料」而是「判据接得上」。
    const docsNow = db.list('fact');
    const r1 = verdictOf(docsNow, '翡翠', [{ _bandOut: 2 }, { _bandOut: 2 }]);
    ok('V3g 有命中但档全在强档以外 → notRanked（弱匹配那一路）', r1.kind === 'notRanked', JSON.stringify(r1));
    const r2 = verdictOf(docsNow, '翡翠', [], { dropped: 2 });
    ok('V3g2 候选被上游折掉、命中也收空 → notRanked（不是「没出现过」）', r2.kind === 'notRanked' && r2.dropped === 2, JSON.stringify(r2));
    // 反向：同样这条查询词、同样这批文档，只要有一条强档命中就必须是 ok——证明上面两条
    // 不是「凡喂什么都 notRanked」的常量。
    const r3 = verdictOf(docsNow, '翡翠', [{ _bandOut: 0 }]);
    ok('V3g3 同样的库同样一个词，只要有一条强档就判 ok（notRanked 不是常量）', r3.kind === 'ok', JSON.stringify(r3));
    // 第三种必须与「库里没有」互斥：词明明在库里出现过，不许说「一次都没出现过」。
    const r4 = verdictOf(docsNow, '翡翠', [{ _bandOut: 2 }]);
    ok('V3g4 第三种不说「一次都没出现过」（两句话不许串）', r4.kind === 'notRanked' && r4.dfSeen > 0 && r4.terms === undefined, `kind=${r4.kind} dfSeen=${r4.dfSeen} terms=${JSON.stringify(r4.terms)}`);

    // ④ 正常命中时三句一个字都不许出现
    const g = await run('memory_search', { query: '翡翠 折光率', k: 5 });
    const gn = noteOf(g);
    const hitCount = Array.isArray(g?.hits) ? g.hits.length : 0;
    const clean = !gn.includes(SAY.emptyLib) && !gn.includes(SAY.noSuchWord) && !gn.includes(SAY.notRanked);
    ok('V3h 正常有命中时三句空手话一句都不出现', clean && hitCount > 0, `hits=${hitCount} · note=${gn.slice(0, 60)}`);
    ok('V3i 正常有命中时 _verdict.kind 是 ok', (g?._verdict?.kind ?? '') === 'ok', JSON.stringify(g?._verdict ?? null));

    // ── V4 不串味 ────────────────────────────────────────────────────────
    const sayCount = (s) => [SAY.emptyLib, SAY.noSuchWord, SAY.notRanked].filter((x) => String(s).includes(x)).length;
    ok('V4a 同一次回执里最多只说一种空手', sayCount(en) <= 1 && sayCount(nn) <= 1 && sayCount(gn) <= 1,
      `空库=${sayCount(en)} 没词=${sayCount(nn)} 正常=${sayCount(gn)}`);

    // 层名写错：这是「参数不对」，不许被读成「库里没有」。
    const bad = await run('memory_search', { query: '翡翠', level: 'lessons', k: 5 });
    const bn = noteOf(bad);
    ok('V4b 层名写错时说「层名没对上」，不许说「一次都没出现过」', bn.includes('不在七层里') && !bn.includes(SAY.noSuchWord), bn.slice(0, 110));
    ok('V4c 层名写错时不挂 verdict（参数错误不该被当成空手）', bad?._verdict === undefined, JSON.stringify(bad?._verdict ?? null));

    // 状态值写错：同理。
    const badSt = await run('memory_search', { query: '翡翠', status: 'zzz', k: 5 });
    const bsn = noteOf(badSt);
    ok('V4d 状态值写错时不许说「一次都没出现过」', !bsn.includes(SAY.noSuchWord), bsn.slice(0, 110));

    // ── V5 不泄漏 ────────────────────────────────────────────────────────
    const ser = JSON.stringify(n);
    ok('V5a _verdict 不进 JSON 回执（可枚举就漏）', !ser.includes('_verdict') && !ser.includes('"kind"'), ser.slice(0, 120));
    ok('V5b bandCounts / dfSeen 这些记账字段也没漏', !ser.includes('bandCounts') && !ser.includes('dfSeen'));
    const serG = JSON.stringify(g);
    ok('V5c 正常回执里没有空手文案的任何指纹', ![SAY.emptyLib, SAY.noSuchWord, SAY.notRanked].some((x) => serG.includes(x)));
  } finally {
    try {
      rmSync(home, { recursive: true, force: true });
    } catch {
    }
  }
}

// ── V6 契约层：三句文案被 contract.js 认得出 ──────────────────────────────
{
  // 三种空手要能被 `searchAnswerKind` 分出来（0.2.51 那套四态之外的第五、六、七态）。
  // 这里只钉「常量在位且互不相同」，认得出与否由 V3/V4 的真实回执证明。
  const hasMarks =
    MEOW_SRC.includes('SEARCH_EMPTY_LIB_MARK') &&
    MEOW_SRC.includes('SEARCH_NO_SUCH_WORD_MARK') &&
    MEOW_SRC.includes('SEARCH_NOT_RANKED_MARK');
  ok('V6a contract.js 里三种空手各有常量', hasMarks);
  const kindFn = /export function searchAnswerKind\(text\)\s*\{[\s\S]*?\n\}/.exec(MEOW_SRC)?.[0] ?? '';
  ok('V6b searchAnswerKind 认这三种（不再是四种状态）',
    kindFn.includes('SEARCH_EMPTY_LIB_MARK') && kindFn.includes('SEARCH_NO_SUCH_WORD_MARK') && kindFn.includes('SEARCH_NOT_RANKED_MARK'),
    kindFn.slice(0, 120));
}

console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILED'} · probe-verdict ${pass}/${pass + fail}`);
process.exit(fail === 0 ? 0 : 1);
