// [macro-memory 0.17.0 · W3] 判据：档位露出必须**能单独关掉，且关掉只动回执**。
//
// 背景（`docs/PLAN-COMMERCIAL.md` §1.4）：`bandExpose` 是这一刀的独立回滚面。
// 计划要求「默认关 + 两个开关可独立回滚」——但档位露出（0.9.2 W1）是既有行为，
// 默认必须是**开**，关了才回到 0.9.2 之前的样子。所以这个开关的验收不是
// 「开着有没有效」（那由 probe-band 的 D1–D6 守着），而是：
//
//   **关掉之后，除了「说不说」，什么都不能变。**
//
// 这条比「开着有效」更难守，因为它要求一个**减法**的开关只减不能加：
//
//   S0 形状：开关三处同源（`CONFIG_DEFAULTS` / zod schema / `resolveConfig` 显式透传）；
//      它**不在** `LIVE_CONFIG_KEYS` 里（部署形态，不热更新）；`bandize` 只在出口处写
//      `_bandOut`，且没被 `expose` 影响到排序那一段
//   S1 关掉时字段消失：`hits[].band` 一个都没有、序列化回执里不出现 `"band"`、
//      render 出来的头行不带「· 强/中/弱」
//   S2 关掉时**排序逐位不变**：同一条库、同一句问、k 相同，开与关拿到的 id 序列一模一样，
//      分数也一模一样（这是整个开关的安全地基——它只是不告诉你，不是不这么排）
//   S3 关掉时判定不变：`_verdict.kind` 与 `bandCounts` 与开着时逐项相同
//      （`verdictOf` 吃的 `_bandOut` 还在，因为 bandize 关了露出仍要算档——见 S0）
//   S4 默认态：不传 view（老调用点 / 探针 / 外部集成）必须等价于「开」，
//      与 0.16.0 逐位同形——加参数不许悄悄改变默认行为
//   S5 脏值：`view()` 返回非布尔（字符串 / 数字 / null / undefined）一律当「开」，
//      不许让「配置读坏了」变成「档位悄悄消失」
//   S6 关掉时内部字段也不许漏：`_band` / `_bandOut` / `_bandTmp` 都不进回执
//
// 零网络、零 LLM、零外部数据集：临时目录里一只真库，同一批语料跑两遍。
import { readFileSync } from 'node:fs';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
// 根只从 _root.mjs 取（仓规：verify.mjs 的「根」那条钉着这一条）。
// 以前这里用 `new URL('../vendor/…', import.meta.url)` 自己拼，属于另算一遍根。
import { root as ROOT } from './_root.mjs';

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

const ENGINE = readFileSync(join(ROOT, 'vendor', 'meow-memory', 'lib', 'index.js'), 'utf8');

// ── S0 形状 ──────────────────────────────────────────────────────────────
{
  const inDefaults = /disabledWorkspaces:\s*\[\][^}]*?\bbandExpose:\s*true/s.test(ENGINE) ||
    ENGINE.includes('bandExpose: true');
  ok('S0a 默认值表里有 bandExpose（关掉它才是「回到 0.9.2 之前」）', inDefaults);
  ok('S0b zod schema 里有 bandExpose（配置文件写它不报错）', ENGINE.includes('bandExpose: z.boolean()'));
  ok('S0c resolveConfig 显式透传 bandExpose（逐键返回，不加就不生效）',
    ENGINE.includes('bandExpose: typeof c.bandExpose === "boolean" ? c.bandExpose : true'));
  ok('S0d emptyGuard 与它同源（两刀各自独立，一处漏一处全废）',
    ENGINE.includes('emptyGuard: false') && ENGINE.includes('emptyGuard: z.boolean()') &&
    ENGINE.includes('emptyGuard: typeof c.emptyGuard === "boolean" ? c.emptyGuard : false'));

  // 不热更新是**有意的**：部署形态，不是每轮都要重读的量。
  const liveLine = (ENGINE.match(/var LIVE_CONFIG_KEYS = \[[^\]]*\]/) ?? [''])[0];
  ok('S0e bandExpose 不进 LIVE_CONFIG_KEYS（部署形态，不热读）', liveLine !== '' && !liveLine.includes('bandExpose'), liveLine.slice(0, 90));
  ok('S0f emptyGuard 同样不进 LIVE_CONFIG_KEYS', liveLine !== '' && !liveLine.includes('emptyGuard'));

  // 开关只在**出口**切：bandize 里 `if (expose) h._bandOut = ...`，
  // 而排序键 `_bandTmp` 的赋值不许被 expose 包住（包住了就是「关了档位顺带改了排序」）。
  const bzStart = ENGINE.indexOf('function bandize(');
  const bzEnd = ENGINE.indexOf('\nfunction ', bzStart + 10);
  const BZ = bzStart >= 0 ? ENGINE.slice(bzStart, bzEnd > bzStart ? bzEnd : bzStart + 8000) : '';
  ok('S0g 能切出 bandize 那一段（切不出来后面的形状断言全在空跑）', BZ.length > 400, `${BZ.length} 字符`);
  ok('S0h bandize 里 expose 只出现在写 _bandOut 那一行附近',
    (BZ.match(/expose/g) ?? []).length >= 1 &&
    /if \(expose\) h\._bandOut = h\._band|expose === false \?/.test(BZ),
    (BZ.match(/expose/g) ?? []).length + ' 处');
  {
    // 逐行核：`_bandTmp =` 那几行里不许出现 expose
    const bad = BZ.split('\n').filter((l) => /_bandTmp\s*=/.test(l) && /expose/.test(l));
    ok('S0i 排序键 _bandTmp 的赋值里不许出现 expose（开关不许碰排序）', bad.length === 0, bad.join(' | ').slice(0, 120));
  }
}

const Meow = await import(pathToFileURL(join(ROOT, 'vendor', 'meow-memory', 'lib', 'index.js')).href);

// ── S1–S3 / S6 真库两档对拍 ──────────────────────────────────────────────
const home = mkdtempSync(join(tmpdir(), 'probe-band-switch-'));
const ws = join(home, 'ws');
mkdirSync(ws, { recursive: true });

// ⚠ 踩过的坑（probe-band 的 D0 注释里记着）：所有条目 keywords 写成一样 → 匹配面相同
// → 分数只差在毫秒 → 全部落进同一档，回执只剩 1 条。每条只填**自己内容里真实存在**的词。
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
const QUERY = '翡翠 折光率 折射仪 校准';

// 两档各注册一份工具集：`view` 是「读部署配置」的闭包，探针自己造。
const toolsOf = (view) => {
  const T = new Map();
  Meow.registerMemoryTools((t) => T.set(t.name, t), '.dsh-meow', view);
  return T;
};
const T_OFF = toolsOf(() => ({ bandExpose: false }));
const T_ON = toolsOf(() => ({ bandExpose: true }));
const T_DEF = toolsOf(undefined);

Meow.getDb(ws, '.dsh-meow');
const exec = { agent: { session: { header: { cwd: ws, id: 'sess-probe-band-switch' } } } };
const runOn = (T, name, args) => T.get(name).execute(args, exec);

const renderOf = (T, args, res) => {
  const r = T.get('memory_search')?.output?.render;
  if (typeof r !== 'function') return '';
  const raw = r(args, res);
  return Array.isArray(raw) ? raw.map((s) => (typeof s === 'string' ? s : String(s?.text ?? ''))).join('\n') : String(raw ?? '');
};

try {
  let wrote = 0;
  for (const [content, keywords] of CORPUS) {
    await runOn(T_ON, 'memory_remember', { content, level: 'fact', project: '开关对拍', keywords, importance: 2 });
    wrote += 1;
  }
  ok('S1 前置：假语料全部写入成功（否则两档都在空跑）', wrote === CORPUS.length, `${wrote}/${CORPUS.length}`);

  const args = { query: QUERY, k: 8, content_max: 60, band_keep: false };
  const rOn = await runOn(T_ON, 'memory_search', args);
  const rOff = await runOn(T_OFF, 'memory_search', args);
  const rDef = await runOn(T_DEF, 'memory_search', args);
  const hitsOn = Array.isArray(rOn.hits) ? rOn.hits : [];
  const hitsOff = Array.isArray(rOff.hits) ? rOff.hits : [];
  const hitsDef = Array.isArray(rDef.hits) ? rDef.hits : [];

  ok('S1a 开关开着时每条命中都带 band（前提成立，否则 S1b 无意义）',
    hitsOn.length >= 3 && hitsOn.every((h) => typeof h.band === 'string'),
    `${hitsOn.filter((h) => typeof h.band === 'string').length}/${hitsOn.length}`);

  // S1 关掉时字段消失
  ok('S1b 关掉后一条 band 都没有', hitsOff.length > 0 && hitsOff.every((h) => h.band === undefined),
    JSON.stringify(hitsOff.map((h) => h.band)).slice(0, 90));
  ok('S1c 关掉后序列化回执里不出现 "band" 键', !JSON.stringify(rOff).includes('"band"'), JSON.stringify(rOff).slice(0, 100));
  ok('S1d 开着时序列化回执里确实有 "band" 键（阴性对照：不然 S1c 恒真）', JSON.stringify(rOn).includes('"band"'));

  {
    const txtOn = renderOf(T_ON, args, rOn);
    const txtOff = renderOf(T_OFF, args, rOff);
    ok('S1e 开着时文本里有档位角标', / · (强|中|弱)\]/.test(txtOn), txtOn.slice(0, 120));
    ok('S1f 关掉后文本里一个档位角标都没有', !/ · (强|中|弱)\]/.test(txtOff), txtOff.slice(0, 120));
    ok('S1g 关掉后头行仍然在（只是不带档位，不是整条都没了）',
      (txtOff.match(/^\[\d+\] /gm) ?? []).length === hitsOff.length,
      `${(txtOff.match(/^\[\d+\] /gm) ?? []).length} vs ${hitsOff.length}`);
  }

  // S2 排序逐位不变 —— 这是整个开关的安全地基
  {
    const idsOn = hitsOn.map((h) => h.id);
    const idsOff = hitsOff.map((h) => h.id);
    ok('S2a 关掉档位后命中条数不变', idsOn.length === idsOff.length, `${idsOn.length} vs ${idsOff.length}`);
    ok('S2b 关掉档位后 id 序列逐位相同（开关只动「说不说」，不动「怎么排」）',
      idsOn.length === idsOff.length && idsOn.every((id, i) => id === idsOff[i]),
      `on=${idsOn.join(',')} off=${idsOff.join(',')}`);
    const scoresEqual = hitsOn.length === hitsOff.length && hitsOn.every((h, i) => h.score === hitsOff[i].score);
    ok('S2c 关掉档位后分数逐条相同（连四舍五入后的数都一样）', scoresEqual,
      scoresEqual ? '' : `on=${hitsOn.map((h) => h.score).join(',')} off=${hitsOff.map((h) => h.score).join(',')}`);
  }

  // S3 判定不变
  {
    const vOn = rOn._verdict ?? null;
    const vOff = rOff._verdict ?? null;
    ok('S3a 两档都拿得到 _verdict（判空手的依据不依赖「说不说」）', vOn !== null && vOff !== null,
      `${JSON.stringify(vOn)} / ${JSON.stringify(vOff)}`);
    ok('S3b 两档 verdict.kind 相同', vOn?.kind === vOff?.kind, `${vOn?.kind} vs ${vOff?.kind}`);
    const bc = (v) => JSON.stringify(v?.bandCounts ?? null);
    ok('S3c 两档 bandCounts 逐项相同（档位照算，只是不告诉你）', bc(vOn) === bc(vOff), `${bc(vOn)} vs ${bc(vOff)}`);
    ok('S3d 两档 found / dropped 相同', vOn?.found === vOff?.found && vOn?.dropped === vOff?.dropped,
      `${vOn?.found}/${vOn?.dropped} vs ${vOff?.found}/${vOff?.dropped}`);
    // 关键一条：bandCounts 里不许全是 none —— 那说明关掉开关顺带把「算档」也关了，
    // 于是 S3c 会「两边都是空」而假绿。
    ok('S3e 关掉时 bandCounts 仍数得出真实档位（不是全 none）',
      vOff !== null && Number(vOff.bandCounts?.none ?? 0) < hitsOff.length,
      JSON.stringify(vOff?.bandCounts ?? null));
  }

  // S4 默认态等价于开
  {
    const idsOn = hitsOn.map((h) => h.id);
    const idsDef = hitsDef.map((h) => h.id);
    ok('S4a 不传 view 时档位照旧露出（老调用点不该被这个开关改变）',
      hitsDef.length > 0 && hitsDef.every((h) => typeof h.band === 'string'),
      `${hitsDef.filter((h) => typeof h.band === 'string').length}/${hitsDef.length}`);
    ok('S4b 不传 view 与显式传 {bandExpose:true} 逐位同形',
      idsOn.length === idsDef.length && idsOn.every((id, i) => id === idsDef[i]),
      `on=${idsOn.join(',')} def=${idsDef.join(',')}`);
    ok('S4c 不传 view 时的序列化回执与显式开逐字相同',
      JSON.stringify(rDef) === JSON.stringify(rOn),
      JSON.stringify(rDef) === JSON.stringify(rOn) ? '' : '两份回执有差异');
  }

  // S5 脏值一律当开
  {
    const DIRTY = ['false', 'off', 0, null, 1, {}, []];
    let allOn = true;
    const why = [];
    for (const bad of DIRTY) {
      const T = toolsOf(() => ({ bandExpose: bad }));
      const r = await runOn(T, 'memory_search', args);
      const hits = Array.isArray(r.hits) ? r.hits : [];
      const withBand = hits.filter((h) => typeof h.band === 'string').length;
      if (!(hits.length > 0 && withBand === hits.length)) {
        allOn = false;
        why.push(`${JSON.stringify(bad)} → ${withBand}/${hits.length}`);
      }
    }
    ok('S5a 配置写坏（字符串 / 数字 / null / 对象）一律当「开」，档位照常露出', allOn, why.join(' ').slice(0, 140));
  }

  // S6 内部字段不漏
  {
    const s = JSON.stringify(rOff);
    ok('S6a 关掉时 _bandOut 不进回执', !s.includes('_bandOut'));
    ok('S6b 关掉时 _band / _bandTmp 也不进回执', !s.includes('"_band"') && !s.includes('_bandTmp'));
    ok('S6c 关掉时其余内部字段也没漏（_raw / _ident）', !s.includes('_raw') && !s.includes('_ident'));
  }
} finally {
  try {
    rmSync(home, { recursive: true, force: true });
  } catch {
    /* 临时目录删不掉不影响判据 */
  }
}

console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILED'} · probe-band-switch ${pass}/${pass + fail}`);
process.exit(fail === 0 ? 0 : 1);
