// [macro-memory 0.9.3 · W7] 判据：注入层的**索引化**——超线了要「说全」，不是「少说」。
//
// 背景（`docs/PLAN-COMMERCIAL.md` §5.3 D10 与 §12.7.2）：
// 0.9.2 之前，注入这块常驻开销只有一种治法——`injectMaxChars` 预算压缩。它的手续是
// **丢条**（`dropped = entries.length - i; break`）。Anthropic 那套给的读数是另一条路：
// 注入层只当**索引**（`MEMORY.md` 前 200 行 / 25KB），正文靠 memory_read 回取。
// 于是 0.9.3 加了两道闸 `injectIndexLineCap=200` / `injectIndexByteCap=25600`：
// 超线 → 每条压成**一行**（头行 + 一句摘要，id 照旧在），**dropped 恒 0**。
//
// 这个探针要证明七件事：
//
//   I0 形状：两道闸名在 CONFIG_DEFAULTS / schema / validateConfig / resolveConfig /
//      LIVE_CONFIG_KEYS / 调用点六处都到位（少一处就等于没接上）
//   I1 条数守恒：60 条超线后仍是 60 条，dropped=0，id 一个不少
//   I2 落回线下：超线那一版 242 行 → 索引版 62 行；200 条仍 ≤ 200 行附近
//   I3 关闸逐字同：0/0 与 1e9/1e9 的正文逐字相同（这是回滚面）
//   I4 真正的短：索引版必须比超线那版短（短不了就不许接管）
//   I5 一句里保住硬信息：长条目压成一句后，句子里带数字/路径的那句优先
//   I6 与预算共处：有 cap 但没超线时不动（那是另一种病，别互相抢活）
//
// 零网络、零 LLM、零外部数据集：只用内存里搓的 entries 直接调引擎渲染器。
import { readFileSync } from 'node:fs';
// 根只从 _root.mjs 取（verify「根」那一组钉着：check-all 里要读本仓的每一支都得这么写）
import { root } from './_root.mjs';
import * as M from '../vendor/meow-memory/lib/index.js';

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

// 造条目：正文里**混着**数字/路径/版本号（INJECT_HARD_RE 认的东西），才能验 I5。
const CONTENT = (seed) => {
  const parts = [
    `第${seed}条先给结论：这条路走通了。`,
    '中间的解释性长句，说的是为什么当初这么选。',
    `阈值 LOCATOR${seed} 落在 0.35，路径 vendor/meow-memory/lib/index.js 那一行。`,
    '再补一句背景，不影响判据但会让正文更长一点。',
  ];
  return parts.join('');
};
const mk = (n, chars) =>
  Array.from({ length: n }, (_, i) => {
    let s = '';
    let k = i;
    while (s.length < chars) {
      s += CONTENT(k);
      k += 1;
    }
    return {
      id: `e${String(i + 1).padStart(3, '0')}`,
      level: 'fact',
      project: i % 3 === 0 ? '宏记忆 macro-memory' : '全局',
      content: s.slice(0, chars),
      updated_at: 1_760_000_000_000 - i * 3_600_000,
    };
  });

const render = (entries, opts) => M.renderHitEntries(entries, opts, '注入上限怎么设');
const linesOf = (r) => r.text.split('\n');
const idCount = (r) => (r.text.match(/\[e\d{3}\]/g) || []).length;

// ── I0 形状：六处接线 ────────────────────────────────────────────────────
{
  const inDefaults = /var CONFIG_DEFAULTS = \{[\s\S]*?injectIndexLineCap: 200[\s\S]*?injectIndexByteCap: 25600[\s\S]*?\n\};/.test(ENGINE);
  ok('I0a CONFIG_DEFAULTS 里有这两道闸且默认 200 / 25,600', inDefaults);
  const inSchema = ENGINE.includes('injectIndexLineCap: z.number().min(0).default(INJECT_INDEX_LINE_CAP_DEF)') &&
    ENGINE.includes('injectIndexByteCap: z.number().min(0).default(INJECT_INDEX_BYTE_CAP_DEF)');
  ok('I0b schema 两项都在（min(0) + 默认值）', inSchema);
  const inValidate = ENGINE.includes('reqNum("injectIndexLineCap");') && ENGINE.includes('reqNum("injectIndexByteCap");');
  ok('I0c validateConfig 认这两个键', inValidate);
  const inResolve = ENGINE.includes('injectIndexLineCap: Number.isFinite(c.injectIndexLineCap)') &&
    ENGINE.includes('injectIndexByteCap: Number.isFinite(c.injectIndexByteCap)');
  ok('I0d resolveConfig 有坏值待遇（非数字回默认、负数夹 0）', inResolve);
  const inLive = /var LIVE_CONFIG_KEYS = \[[^\]]*"injectIndexLineCap"[^\]]*"injectIndexByteCap"[^\]]*\]/.test(ENGINE);
  ok('I0e LIVE_CONFIG_KEYS 收这两个键（否则热更新读不到）', inLive);
  const atCall = ENGINE.includes('injectIndexLineCap: resolved.injectIndexLineCap,') &&
    ENGINE.includes('injectIndexByteCap: resolved.injectIndexByteCap,');
  ok('I0f 真正调 buildHitInjection 的那处把两个值传下去了', atCall);
  ok('I0g 渲染器自己也有坏值兜底（第三方/探针直接调用不经过 resolveConfig）',
    ENGINE.includes('const lineCapRaw = Number.isFinite(o.injectIndexLineCap)') &&
    ENGINE.includes('const byteCapRaw = Number.isFinite(o.injectIndexByteCap)'));
}

// ── I1 条数守恒 ──────────────────────────────────────────────────────────
const sixty = mk(60, 400);
{
  const r = render(sixty, { injectBodyMax: 240 });
  ok('I1a 60 条超线后仍是 60 条（dropped 恒 0）', r.dropped === 0 && r.modes.length === 60, `dropped=${r.dropped} modes=${r.modes.length}`);
  ok('I1b id 一个不少（60 个 [eNNN] 全在）', idCount(r) === 60, `ids=${idCount(r)}`);
  ok('I1c 每条的模式都记成 index（日志能按条结账）', r.modes.every((m) => m === 'index'));
  ok('I1d 回执带 index 标记与超线前尺寸', r.index === true && r.indexFrom?.lines > 200,
    `index=${r.index} from=${JSON.stringify(r.indexFrom ?? null)}`);
}

// ── I2 落回线下 ──────────────────────────────────────────────────────────
{
  const r = render(sixty, { injectBodyMax: 240 });
  const n = linesOf(r).length;
  ok('I2a 60 条从 242 行落到 62 行（1 头 + 60 + 1 边界）', n === 62, `lines=${n}`);
  const b = Buffer.byteLength(r.text, 'utf8');
  ok('I2b 字节也落回 25,600 以内', b <= 25600, `bytes=${b}`);
  const big = render(mk(200, 400), { injectBodyMax: 240 });
  const nb = linesOf(big).length;
  ok('I2c 200 条时行数 ≈ 条目数 + 2（不再 ×4）', nb >= 200 && nb <= 205, `lines=${nb}`);
  ok('I2d 200 条仍然是 200 条（大输入也不丢）', big.modes.length === 200 && idCount(big) === 200);
}

// ── I3 关闸逐字同（回滚面） ──────────────────────────────────────────────
{
  const off = render(sixty, { injectBodyMax: 240, injectIndexLineCap: 0, injectIndexByteCap: 0 });
  const wide = render(sixty, { injectBodyMax: 240, injectIndexLineCap: 1e9, injectIndexByteCap: 1e9 });
  ok('I3a 0/0 与 1e9/1e9 正文逐字相同', off.text === wide.text, `off=${off.text.length}B wide=${wide.text.length}B`);
  ok('I3b 关闸时不带 index 标记', off.index === undefined && wide.index === undefined);
  ok('I3c 关闸时行数是老的 241 行（1 + 60×4）', linesOf(off).length === 242 || linesOf(off).length === 241,
    `lines=${linesOf(off).length}`);
}

// ── I4 真的更短才接管 ────────────────────────────────────────────────────
{
  // 把线压到极低：索引版必然更短 → 接管
  const r = render(sixty, { injectBodyMax: 240, injectIndexLineCap: 5, injectIndexByteCap: 1e9 });
  ok('I4a 线极低时仍然接管（且条数不变）', r.index === true && r.modes.length === 60);
  // 线极高：不接管
  const r2 = render(sixty, { injectBodyMax: 240, injectIndexLineCap: 1e9, injectIndexByteCap: 1e9 });
  ok('I4b 线极高时不接管（不为了改而改）', r2.index === undefined);
  // 两道闸各管各的病：只超行数、只超字节，都必须单独能触发。
  // 这条是变异 M28 逼出来的——把 `lineCap > 0 || byteCap > 0` 写成 `&&`，
  // 只超一样时就不动了，两道上限一起形同虚设，而上面 I4a（两样都超）照样绿。
  // 两组线要比「索引版量出来的形状」更紧：182 行 / 8,339 B。
  // 第一版拿 5 行 / 100 B 去测，探针反被 `renderIndexLines` 的宽度上限拦成绿——
  // 线压到不可能达成就只是「恒真」，测不出闸门接线。
  const rl = render(sixty, { injectBodyMax: 240, injectIndexLineCap: 150, injectIndexByteCap: 1e9 });
  ok('I4e 只超行数也能触发（不是「两样都超才动」）',
    rl.index === true && rl.indexFrom.lines > 150 && rl.indexFrom.bytes < 1e9, `from=${JSON.stringify(rl.indexFrom ?? null)}`);
  const rb = render(sixty, { injectBodyMax: 240, injectIndexLineCap: 1e9, injectIndexByteCap: 6000 });
  ok('I4f 只超字节也能触发',
    rb.index === true && rb.indexFrom.bytes > 6000 && rb.indexFrom.lines < 1e9, `from=${JSON.stringify(rb.indexFrom ?? null)}`);
  // 上面 I4e/I4f 里「另一道闸设成 1e9」其实还是**开着**的（1e9 > 0），所以把「任一道」写成
  // 「两道同时开着」也照样绿——变异 M28 第一版就是这么漏的。真能分出对错的写法是
  // **显式关掉另一道**（0 = 关）：这时只剩一道闸在岗，它必须自己扛住。
  const onlyLines = render(sixty, { injectBodyMax: 240, injectIndexLineCap: 150, injectIndexByteCap: 0 });
  ok('I4g 关掉字节闸、只留行数闸，行数超了照样接管',
    onlyLines.index === true && onlyLines.indexFrom.lines > 150, `from=${JSON.stringify(onlyLines.indexFrom ?? null)}`);
  const onlyBytes = render(sixty, { injectBodyMax: 240, injectIndexLineCap: 0, injectIndexByteCap: 6000 });
  ok('I4h 关掉行数闸、只留字节闸，字节超了照样接管',
    onlyBytes.index === true && onlyBytes.indexFrom.bytes > 6000, `from=${JSON.stringify(onlyBytes.indexFrom ?? null)}`);
  // 引擎里必须有「真比过」这一判据：不是「超线就换」
  ok('I4c 接管条件写了「必须真的更短」',
    ENGINE.includes('if (totalLines < nowLines || totalBytes < nowBytes)'));
  ok('I4d 尺寸是量出来的不是估出来的（第一版栽在估 3 行/条）',
    ENGINE.includes("const totalLines = indexText.split('\\n').length"));
}

// ── I5 一句话里保住硬信息 ────────────────────────────────────────────────
{
  const one = [{
    id: 'e999', level: 'fact', project: '全局', updated_at: 1_760_000_000_000,
    content: '开场先说一句不痛不痒的背景话。然后是解释性的中段，同样没什么信息量。阈值 0.35、路径 vendor/meow-memory/lib/index.js、版本 0.9.3 都在这一句里。最后再来一句收尾。',
  }];
  const r = render(one, { injectBodyMax: 240, injectIndexLineCap: 1, injectIndexByteCap: 1e9 });
  const body = linesOf(r).filter((l) => l.includes('e999')).join('\n');
  ok('I5a 硬信息句被保住（数字/路径/版本号还在）',
    body.includes('0.35') || body.includes('vendor/meow-memory'), body.slice(0, 120));
  // 口径：比的是**正文部分**（去掉 [fact] [e999] [时间] 那截头行），不是整行——
  // 整行含头行，条目越短头行占比越大，那种比法在小条目上恒假。索引化的意义是
  // 「正文从 N 句压到一两句」，所以要在正文上量。
  const bodyOnly = body.replace(/^\[[^\]]*\]\s*\[[^\]]*\]\s*\[[^\]]*\]\s*/, '');
  ok('I5b 正文被压过（不再是四句全给）',
    bodyOnly.length < one[0].content.length, `body=${bodyOnly.length} < raw=${one[0].content.length}`);
  ok('I5c 中文标点/空行被抹平（一行一句话）', !body.includes('\n') && !/\s{2,}/.test(body));
  // 压完还得留得下「这四条里至少两句」：既不是只留首句（丢硬信息），也不是整条灌进来。
  const hitCount = ['0.35', 'vendor/meow-memory', '0.9.3'].filter((x) => body.includes(x)).length;
  ok('I5d 三个硬信息至少留两个（压不是删）', hitCount >= 2, `hit=${hitCount}/3`);
}

// ── I6 与预算共处 ────────────────────────────────────────────────────────
{
  const r = render(sixty, { injectMaxChars: 4000, injectBodyMax: 240 });
  const n = linesOf(r).length;
  ok('I6a 有 cap 但没超线 → 不动（保留预算压缩的既有行为）', r.index === undefined && n < 200, `lines=${n} index=${r.index}`);
  ok('I6b 预算压缩自己那条尾巴还在（两种病各记各的账）', r.text.includes('压缩') || r.text.includes('没列出'));
}

console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILED'} · probe-inject-index ${pass}/${pass + fail}`);
process.exit(fail === 0 ? 0 : 1);
