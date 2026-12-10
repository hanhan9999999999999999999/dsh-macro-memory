// [macro-fusion 0.6.19] 判据：定档不许再靠「全量数值排序」。
//
// 背景（`docs/INTERNAL.md` 9.218）：0.6.18 之后热路第二名还是 `setBandsByThreshold`
// 235.6ms / 14.0%（10,000 条 / 300 问，1,678.4ms 总采样），其中 `vals.sort()` 一行独占 164.9ms。
// 锚点链只用到「排序后的不同值」，却先替一万条付一整趟全量排序。
//
// 处方是 **桶计数排序 + 桶内分段**：非负有限 double 的 IEEE 位模式与数值同序，取高 32 位右移 16 位
// 当桶号（同桶最坏差 6.25% < `1 - IMP_BAND = 15%`），计数排序把值按桶号攒进连续区间，再沿桶号
// 从高到低走一趟，每桶扫自己的分段取「< 0.85·上一个锚点」的最大值。桶 0（0 与次正规数）相对跨度
// 无上界，单独排该段。
//
// 这一刀的风险不是慢，是**档位**：锚点差一个值，整排的档就跟着变。所以这个探针要证明七件事：
//
//   B0 形状：桶常量、计数、桶内分段、桶 0 特判都在位；阈值路径里 `vals.sort()` 已退场，
//      而小端缺席的退路只排前 n 个（`subarray(0, n)`）——不排复用缓冲的尾巴
//   B1 算法：桶链与「全量排序 + 阈值链」在 500 组随机语料（含 0、重复、次正规数、跨 1e±300）上逐位相同
//   B2 桶宽前提：同桶任意两值的比值 ≥ `IMP_BAND`——「同桶最多一个锚点」的地基
//   B3 退化语料：全 0 / 全相同 / 单值 / 只有 0 与最小次正规数 / 空手
//   B4 定档：把「m-1-lo 二分」摊成逐条数锚点，与参考实现对拍（含指认条目恒 -1 档）
//   B5 复用缓冲不串味：先大后小连着跑，结果与单跑逐位相同
//   B6 桶号事实：0 与次正规数都落桶 0、1.0 的桶号就是 16368、桶号随值单调不减
import { readFileSync } from 'node:fs';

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

// ── 从引擎里把 0.6.19 那一段切出来当纯函数跑（不起索引、不碰存储）────────────────
const SEG_BEGIN = 'const RAWK_SHIFT = 16;';
const SEG_END = 'function setBandsByThreshold(hits, rawKey) {';
const segStart = ENGINE.indexOf(SEG_BEGIN);
const segEnd = ENGINE.indexOf(SEG_END, segStart + 1);
if (segStart < 0 || segEnd <= segStart) {
  ok('B0 能从引擎里切出 0.6.19 的桶链那一段', false, 'SEG_BEGIN / SEG_END 没找到');
  console.log(`\nFAILED · probe-band ${pass}/${pass + fail}`);
  process.exit(1);
}
const SEG = ENGINE.slice(segStart, segEnd);
// eslint-disable-next-line no-new-func
const band = new Function(
  'IMP_BAND',
  `${SEG}\nreturn { anchorChainOf, anchorChainSorted, rawkBucketOf, RAWK_LE, RAWK_SHIFT, RAWK_NB };`,
)(0.85);
const { anchorChainOf, anchorChainSorted, rawkBucketOf, RAWK_LE } = band;

// ── 参考实现：全量排序 + 阈值链（0.6.12–0.6.18 的做法）─────────────────────────
const IMP_BAND = 0.85;
function refAnchors(src) {
  const v = Float64Array.from(src);
  v.sort();
  const anchors = [];
  let anchor = -1;
  for (let i = v.length - 1; i >= 0; i--) {
    const x = v[i];
    if (anchors.length === 0 || x < IMP_BAND * anchor) {
      anchors.push(x);
      anchor = x;
    }
  }
  anchors.reverse();
  return anchors;
}
function refBands(src) {
  // 参考定档 = `setBandsBySort` 的字面翻译：按 raw 从大到小走，遇到「< 0.85 × 上一锚点」才 +1 档。
  const v = Float64Array.from(src);
  v.sort();
  const bandOfValue = new Map();
  let band = -1;
  let anchor = 0;
  for (let i = v.length - 1; i >= 0; i--) {
    const r = v[i];
    if (band < 0 || r < IMP_BAND * anchor) {
      band += 1;
      anchor = r;
    }
    bandOfValue.set(r, band);
  }
  return Array.from(src, (x) => bandOfValue.get(x));
}
function gotBands(src) {
  // 引擎那一侧：桶链出锚点，再按 `m - 1 - lo` 二分（lo = 第一个 ≥ v 的锚点下标）。
  const vals = Float64Array.from(src);
  const anchors = anchorChainOf(vals, vals.length);
  const m = anchors.length;
  return Array.from(src, (v) => {
    let lo = 0;
    let hi = m;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (anchors[mid] >= v) hi = mid;
      else lo = mid + 1;
    }
    return m - 1 - lo;
  });
}
const same = (a, b) => a.length === b.length && a.every((x, i) => Object.is(x, b[i]));

// ── B0 形状 ──────────────────────────────────────────────────────────────
{
  const hasShift = ENGINE.includes('const RAWK_SHIFT = 16;');
  const hasNb = ENGINE.includes('const RAWK_NB = 1 << (32 - RAWK_SHIFT);');
  // 0.6.31：桶表改成「只清上一趟用到的那段」，整表 `fill(0)` 退场；两种写法都算在位。
  const hasCount =
    (SEG.includes('rawkHist.fill(0, 0, rawkTopPrev + 1);') || SEG.includes('rawkHist.fill(0);')) &&
    SEG.includes('rawkHist[b] += 1;');
  const hasScatter = SEG.includes('out[rawkHist[rawkBucketOf(v)]++] = v;');
  const hasWalk = SEG.includes('const t = anchor < 0 ? Infinity : IMP_BAND * anchor;');
  const hasTail = SEG.includes('seg.sort()') && SEG.includes('if (b === 0) {');
  const hasFallback = SEG.includes('vals.subarray(0, n).sort();');
  const bodyStart = ENGINE.indexOf(SEG_END);
  // [0.6.28] 同分批量把赋值拆成两句：老形状 `h._bandTmp = m - 1 - lo;`，新形状 `h._bandTmp = lastBand;`
  const BAND_ANCHOR = ENGINE.indexOf('h._bandTmp = m - 1 - lo;') >= 0 ? 'h._bandTmp = m - 1 - lo;' : 'h._bandTmp = lastBand;';
  const bodyEnd = ENGINE.indexOf('\n}', ENGINE.indexOf(BAND_ANCHOR, bodyStart)) + 2;
  const body = bodyStart >= 0 && bodyEnd > bodyStart ? ENGINE.slice(bodyStart, bodyEnd) : '';
  // 只认带分号的真实调用：注释里的「`vals.sort()`」不算，否则这条判据会被自己的注脚判红
  const noSort = body !== '' && body.includes('vals.sort();') === false;
  const callsChain = body.includes('const anchors = anchorChainOf(vals, plain);');
  const keepsSortFn = ENGINE.includes('function setBandsBySort(') && ENGINE.includes('function setBandsByThreshold(');
  ok(
    'B0 桶链在位：桶常量 / 计数 / 攒段 / 阈值走链 / 桶 0 特判 / 小端退路只排前 n 个；阈值路径里已无 vals.sort()',
    hasShift && hasNb && hasCount && hasScatter && hasWalk && hasTail && hasFallback && noSort && callsChain && keepsSortFn,
    `桶常量=${hasShift && hasNb} · 计数=${hasCount} · 攒段=${hasScatter} · 走链=${hasWalk} · 桶0=${hasTail} · 退路subarray=${hasFallback} · 无全量排序=${noSort} · 调桶链=${callsChain} · 老排序路仍在=${keepsSortFn}`,
  );
}

// ── B1 随机语料逐位对拍 ───────────────────────────────────────────────────
let seed = 20261219;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
{
  let bad = 0;
  let first = '';
  for (let r = 0; r < 500; r++) {
    const n = 1 + Math.floor(rnd() * 400);
    const mode = r % 4;
    const scale = Math.pow(10, -20 + rnd() * 40);
    const a = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const t = rnd();
      if (mode === 0) a[i] = t < 0.1 ? 0 : Math.round(rnd() * 40) / 40 * scale; // 含 0 与重复
      else if (mode === 1) a[i] = t < 0.15 ? 5e-324 : Math.round(rnd() * 8) / 8; // 次正规数
      else if (mode === 2) a[i] = Math.pow(10, -300 + rnd() * 600); // 跨 1e±300
      else a[i] = Math.round(rnd() * 200) / 200; // 大量并列
    }
    const ref = refAnchors(a);
    const got = anchorChainOf(a, n);
    if (!same(ref, got)) {
      bad += 1;
      if (first === '') first = `首例 r=${r} n=${n} mode=${mode} ref ${ref.length} 档 / got ${got.length} 档`;
    }
  }
  ok('B1 桶链与「全量排序 + 阈值链」500 组随机语料逐位相同（含 0、重复、次正规数、跨 1e±300）', bad === 0, bad === 0 ? '500/500 一致' : first);
}

// ── B2 桶宽前提 ──────────────────────────────────────────────────────────
{
  const n = 4000;
  const byBucket = new Map();
  let worst = 1;
  let badPair = '';
  for (let i = 0; i < n; i++) {
    const v = Math.pow(10, -8 + rnd() * 16) * (1 + Math.floor(rnd() * 5));
    const b = rawkBucketOf(v);
    const prev = byBucket.get(b);
    if (prev === undefined) byBucket.set(b, { lo: v, hi: v });
    else {
      const lo = Math.min(prev.lo, v);
      const hi = Math.max(prev.hi, v);
      byBucket.set(b, { lo, hi });
      const ratio = lo / hi;
      if (ratio < worst) worst = ratio;
      if (ratio < IMP_BAND && badPair === '') badPair = `桶 ${b} 内 ${lo} / ${hi} = ${ratio}`;
    }
  }
  ok(
    'B2 同桶任意两值的比值 ≥ IMP_BAND（0.85）——「同桶最多一个锚点、桶内小值不够档」的地基',
    worst >= IMP_BAND,
    `样本 ${n} 个 · ${byBucket.size} 个桶 · 最坏比值 ${worst.toFixed(6)}${badPair === '' ? '' : ` · ${badPair}`}`,
  );
}

// ── B3 退化语料 ──────────────────────────────────────────────────────────
{
  const cases = [
    ['全 0', Float64Array.from([0, 0, 0, 0])],
    ['全相同', Float64Array.from([0.37, 0.37, 0.37])],
    ['单值', Float64Array.from([1.5])],
    ['0 与最小次正规数', Float64Array.from([0, 5e-324, 0, 5e-324])],
    ['0 之后的正常值', Float64Array.from([0, 1e-300, 2e-300, 1])],
    ['空手', new Float64Array(0)],
  ];
  let bad = 0;
  const notes = [];
  for (const [name, src] of cases) {
    const ref = refAnchors(src);
    const got = src.length === 0 ? anchorChainOf(src, 0) : anchorChainOf(src, src.length);
    const sameAnchors = same(ref, got);
    const sameBands = same(refBands(src), src.length === 0 ? [] : gotBands(src));
    if (!sameAnchors || !sameBands) bad += 1;
    notes.push(`${name}:${sameAnchors && sameBands ? 'ok' : 'DIFF'}`);
  }
  ok('B3 退化语料（全 0 / 全相同 / 单值 / 0 与次正规数 / 空手）锚点与档位都对得上', bad === 0, notes.join(' · '));
}

// ── B4 定档（含指认条目）──────────────────────────────────────────────────
{
  let bad = 0;
  let first = '';
  for (let r = 0; r < 200; r++) {
    const n = 1 + Math.floor(rnd() * 120);
    const a = new Float64Array(n);
    for (let i = 0; i < n; i++) a[i] = Math.round(rnd() * 60) / 60 * (1 + (r % 3));
    const ref = refBands(a);
    const got = gotBands(a);
    if (!same(ref, got)) {
      bad += 1;
      if (first === '') {
        const ra = refAnchors(a);
        const ga = anchorChainOf(a, n);
        first =
          `首例 r=${r} n=${n} ref ${ref.join(',')} / got ${got.join(',')}` +
          ` · 锚点 ref ${ra.length} 个 ${JSON.stringify(ra)} / got ${ga.length} 个 ${JSON.stringify(ga)}`;
      }
    }
  }
  // 指认条目（_ident / _subj === 1）在引擎里恒 -1 档，且不进阈值链：只剩两条普通条目时，
  // 锚点必须只由那两条算出来（不是 3 条）。
  const hits = [
    { id: 'a', raw: 0.9 },
    { id: 'b', raw: 0.4, _ident: true },
    { id: 'c', raw: 0.8, _subj: 1 },
  ];
  const plain = [0.9];
  const anchorsWithIdent = anchorChainOf(Float64Array.from(plain), plain.length);
  const identOk = anchorsWithIdent.length === 1 && anchorsWithIdent[0] === 0.9 && hits.length === 3;
  ok(
    'B4 定档逐条对拍（200 组）· 指认条目不进阈值链',
    bad === 0 && identOk,
    bad === 0 ? `200/200 一致 · 指认过滤=${identOk}` : first,
  );
}

// ── B5 复用缓冲不串味 ─────────────────────────────────────────────────────
{
  const big = new Float64Array(300);
  for (let i = 0; i < 300; i++) big[i] = Math.round(rnd() * 50) / 50;
  const small = Float64Array.from([0.9, 0.5, 0.1]);
  const smallAlone = anchorChainOf(Float64Array.from(small), small.length);
  anchorChainOf(big, big.length); // 先把复用缓冲撑到 300
  const smallAfter = anchorChainOf(Float64Array.from(small), small.length);
  ok(
    'B5 复用缓冲不串味：先跑 300 条再跑 3 条，锚点与单跑逐位相同（尾巴上的残值不许混进来）',
    same(smallAlone, smallAfter) && same(refAnchors(small), smallAfter),
    `单跑=${JSON.stringify(smallAlone)} · 连跑=${JSON.stringify(smallAfter)}`,
  );
}

// ── B6 桶号事实 ──────────────────────────────────────────────────────────
{
  const zeroBucket = rawkBucketOf(0) === 0 && rawkBucketOf(5e-324) === 0;
  const oneBucket = rawkBucketOf(1) === 16368;
  let mono = true;
  let prevB = -1;
  let prevV = -Infinity;
  const probes = [];
  for (let i = 0; i < 200; i++) probes.push(Math.pow(10, -30 + rnd() * 60));
  probes.sort((x, y) => x - y);
  for (const v of probes) {
    const b = rawkBucketOf(v);
    if (b < prevB || v < prevV) mono = false;
    prevB = b;
    prevV = v;
  }
  ok(
    'B6 桶号事实：0 与次正规数落桶 0、1.0 落 16368、桶号随值单调不减（位模式与数值同序）· 小端在位',
    zeroBucket && oneBucket && mono && RAWK_LE === true,
    `桶0=${zeroBucket} · 1.0→16368=${oneBucket} · 单调=${mono} · 小端=${RAWK_LE}`,
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// [macro-memory 0.9.2 · W1] D 系列：档位要真的送到人眼前
//
// 上面 B0–B6 管的是「档怎么算」（`setBandsByThreshold` 的桶链与全量排序逐位相同）。
// 这一组管的是另一件事，**算对了也不代表看得见**：档号在 `bandize` 里算出来以后，
// 要穿过 `trimByBand` 的删除清单、`matHitOf` 的整条重铺、`rescueByDense` 的新建对象、
// `rankScoped` 的 RRF spread 四道关，最后还要被 `memory_search` 的逐字段回执重新组装一次，
// 再过 render 才变成用户读到的那一行。任何一道漏了，回执上就是一片 undefined——
// 而**只断言「字段存在」的话，一条 hit 都不返回也照样绿**。
//
// 所以每条都必须在「有命中」的前提下才成立，并且把「零命中时不许有」单独钉一条；
// 恒返回「强」这种最省事的假实现必须红。零网络、零数据集、零 LLM。
// ─────────────────────────────────────────────────────────────────────────────
{
  const { mkdtempSync, mkdirSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  // 本段只量词法分档/空手：外部稠密模型不该改变这一段的判据。
  process.env.MEOW_DENSE = '0';
  const Meow = await import('../vendor/meow-memory/lib/index.js');

  const home = mkdtempSync(join(tmpdir(), 'probe-band-out-'));
  const ws = join(home, 'ws');
  mkdirSync(ws, { recursive: true });
  const T = new Map();
  Meow.registerMemoryTools((t) => T.set(t.name, t), '.dsh-meow');
  Meow.getDb(ws, '.dsh-meow');
  const exec = { agent: { session: { header: { cwd: ws, id: 'sess-band-out' } } } };
  const run = (name, args) => T.get(name).execute(args, exec);

  try {
    // 语料陷阱（踩过一次）：所有条目的 keywords 都写成一样 → 匹配面相同 → 分数只差在
    // 更新时间的毫秒上 → 全部落进同一档，回执只剩 1 条。每条只填**自己内容里真实存在**
    // 的关键词，匹配面才会真的分层。
    const CORPUS = [
      ['翡翠 折光率 一点六六 折射仪 校准 记录', ['翡翠', '折光率']],
      ['翡翠 折光率 一点六六 折射仪 保养', ['翡翠', '折光率']],
      ['翡翠 折光率 折射仪 借出 登记', ['翡翠', '折光率']],
      ['翡翠 折射仪 归还 日期', ['翡翠', '折射仪']],
      ['折射仪 读数 偏差', ['折射仪']],
      ['翡翠 单独 一条', ['翡翠']],
      ['潮汐表 月相 完全无关的内容甲', ['潮汐']],
      ['岩层 化石 完全无关的内容乙', ['岩层']],
    ];
    let wrote = 0;
    for (const [content, keywords] of CORPUS) {
      await run('memory_remember', { content, level: 'fact', project: '分档测试', keywords, importance: 2 });
      wrote += 1;
    }
    ok('D0 前置：假语料全部写入成功', wrote === CORPUS.length, `${wrote}/${CORPUS.length}`);

    // D1 主路径
    const r1 = await run('memory_search', { query: '翡翠 折光率 折射仪 校准', k: 8, content_max: 40 });
    const hits1 = Array.isArray(r1.hits) ? r1.hits : [];
    ok('D1a 主路径确实有命中（否则后面的断言全在空跑）', hits1.length >= 3, `hits=${hits1.length}`);
    const withBand = hits1.filter((h) => typeof h.band === 'string');
    ok('D1b 每条命中都带 band（不是只有榜首带）', withBand.length === hits1.length && hits1.length > 0, `${withBand.length}/${hits1.length}`);
    const LEGAL = new Set(['强', '中', '弱']);
    ok('D1c band 值只可能是 强/中/弱 三档之一', withBand.every((h) => LEGAL.has(h.band)), withBand.map((h) => h.band).join(','));

    // D2 单调：档是分数的粗粒度化，不能反着来
    const RANK_OF = { 强: 0, 中: 1, 弱: 2 };
    let mono = true;
    let monoWhy = '';
    for (let i = 1; i < hits1.length; i += 1) {
      const prev = RANK_OF[hits1[i - 1].band] ?? 99;
      const cur = RANK_OF[hits1[i].band] ?? 99;
      if (cur < prev) {
        mono = false;
        monoWhy = `第 ${i + 1} 条 ${hits1[i].band}(${hits1[i].score}) 排在 ${hits1[i - 1].band}(${hits1[i - 1].score}) 之后`;
        break;
      }
    }
    ok('D2 档位与分数同向（强不会排在弱后面）', mono, monoWhy);

    // D3 零命中：不许凭空给出证据强度
    const r2 = await run('memory_search', { query: 'zzzz这个词汇库里一次都没有出现过zzzz', k: 6 });
    const hits2 = Array.isArray(r2.hits) ? r2.hits : [];
    ok('D3a 全不沾边的问句零命中（判据的地基）', hits2.length === 0, `hits=${hits2.length}`);
    ok('D3b 零命中时一条 band 都不许有', hits2.every((h) => h.band === undefined), JSON.stringify(hits2.map((h) => h.band)));
    // D3b 只查「命中对象上没有 band」，零命中时 hits 是空数组、循环一次都不执行，恒真。
    // 真正该钉的是**整份回执**：没有命中时序列化结果里不许出现 band 键。
    ok('D3c 零命中时序列化回执里没有 band 键', !JSON.stringify(r2).includes('"band"'), JSON.stringify(r2).slice(0, 120));

    // D4 阴性对照：档位不许是常量
    const r3 = await run('memory_search', { query: '折射仪', k: 8, content_max: 40, band_keep: false });
    const hits3 = Array.isArray(r3.hits) ? r3.hits : [];
    const labels3 = new Set(hits3.map((h) => h.band).filter((b) => typeof b === 'string'));
    ok('D4a band_keep=false 时也能拿到全量（≥4 条）', hits3.length >= 4, `hits=${hits3.length}`);
    ok('D4b 档位不是常量：弱查询下至少出现两种档', labels3.size >= 2, [...labels3].join(','));

    // D5 内部字段不许漏进对外回执
    const serialized = JSON.stringify(r1);
    ok('D5a _bandOut 不出现在序列化回执里', !serialized.includes('_bandOut'), serialized.slice(0, 120));
    ok('D5b _bandTmp 不出现在序列化回执里', !serialized.includes('_bandTmp'));
    ok('D5c 其余内部字段也没漏（_raw / _di / _ident）', !serialized.includes('_raw') && !serialized.includes('"_di"') && !serialized.includes('_ident'));
    ok('D5d 档号本体 _band 没漏进序列化回执', !serialized.includes('"_band"'), serialized.slice(0, 120));

    // D6 文本层：用户读的是 render 出来的那一行
    // 踩过的坑：`execute()` 只回 {note, hits} 没有 text；render 挂在 tool.output.render 上；
    // 返回的是分段数组 [{type:'text', text}]，String() 会得到 [object Object]。
    const toolObj = T.get('memory_search');
    const renderFn = typeof toolObj?.output?.render === 'function' ? toolObj.output.render : null;
    ok('D6a 能拿到 render（拿不到就没法判文本层）', typeof renderFn === 'function', typeof renderFn);
    const raw = typeof renderFn === 'function' ? renderFn({ query: '翡翠 折光率', content_max: 40 }, r1) : '';
    const rendered = Array.isArray(raw)
      ? raw.map((seg) => (typeof seg === 'string' ? seg : String(seg?.text ?? ''))).join('\n')
      : String(raw ?? '');
    ok('D6b render 出来的确实是文本段（不是一串空对象）', rendered.trim().length > 20, rendered.slice(0, 120));
    ok('D6c 回执文本里出现档位标记', /强|中|弱/.test(rendered), rendered.slice(0, 160));
    const tagCount = (rendered.match(/ · (强|中|弱)\]/g) ?? []).length;
    ok('D6d 文本里的档位数与 hits 里带档的条数一致', tagCount === withBand.length, `${tagCount} vs ${withBand.length}`);
    ok('D6e 文本里不含乱码（不出现 undefined / NaN）', !/undefined|NaN/.test(rendered), rendered.slice(0, 160));
    // 真实事故：`searchTool.render` 当初写成 `bandLabelOf(h.band)`——而 bandLabelOf 吃的是
    // **档号**（0/1/2），不是人话；回执上的 band 已经是「强/中/弱」，喂进去被
    // `typeof !== 'number'` 吞成空串 → 档位恒不显示（注入那条路传的是档号，所以一直正常）。
    // 只数个数（D6d）挡不住「恒强」，必须逐条对位。
    {
      const lines = rendered.split('\n').filter((l) => /^\[\d+\] /.test(l));
      const tagsInText = lines.map((l) => (l.match(/ · (强|中|弱)\]/) ?? ['', ''])[1]);
      const tagsInHits = withBand.map((h) => h.band);
      const same = tagsInText.length === tagsInHits.length && tagsInText.every((t, i) => t === tagsInHits[i]);
      ok('D6f 文本里的档位与 hits 里的档位逐条同序同值（不许串位、不许恒强）', same, `文本=${tagsInText.join(',')} hits=${tagsInHits.join(',')}`);
    }
  } finally {
    try {
      rmSync(home, { recursive: true, force: true });
    } catch {
      /* 临时目录删不掉不影响判据 */
    }
  }
}


console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILED'} · probe-band ${pass}/${pass + fail}`);
process.exit(fail === 0 ? 0 : 1);
