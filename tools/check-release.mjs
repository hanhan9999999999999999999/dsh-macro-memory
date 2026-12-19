/**
 * 发版体检：tag、Release 资产/正文、formula 哈希、npm dist-tag 四样东西对不对得上。
 *
 * 为什么要有这支：0.37.0 发完出现过「package.json 是 0.37.0、formula 也指向 v0.37.0，
 * 但 tag 从来没推过」——Release 不存在，formula 里的下载地址直接 404，四个 sha256
 * 还是上一版二进制的。这些错没有一个会被本地 verify / doctor 发现：它们全在仓库之外。
 *
 * 用法：
 *   node tools/check-release.mjs                # 本地 + 网络，逐层全查
 *   node tools/check-release.mjs --offline      # 只查本地能查的（tag 在不在、formula 自洽）
 *   node tools/check-release.mjs --tgz <目录>    # 额外比对本地 tgz 的 SHA1 与 registry dist.shasum
 *   node tools/check-release.mjs --skip-tag      # 跳过 tag 判据（CI 的 checkout 不带 tag）
 *   node tools/check-release.mjs --await-publish # tag 触发的 CI：Release/npm 由本工作流与发版后本机产出，先记 SKIP
 *
 * --skip-tag 存在的理由：probe-tools 的烟雾测试会在 CI 里跑这支，而 actions/checkout
 * 默认不取 tag，tag 判据在那里必然红——红得没有信息量，还会把真问题埋掉。
 * 它只跳过 tag，不动别的判据；工程机上仍然默认全查。
 *
 * 判据只读不写：它不改 tag、不改 formula、不发包。
 */
import { execFileSync, execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { root } from './_root.mjs';
import { extractNotes } from './release-notes.mjs';

const argv = process.argv.slice(2);
const offline = argv.includes('--offline');
const skipTag = argv.includes('--skip-tag');
// CI 用：开发期版本号已经往前走、tag 还没打，这时不该把「还没发」判成红。
// 但 tag 一旦真的存在（本地或远端），就照常逐条查——「没 tag」与「查不动」不能混为一谈。
const ifReleased = argv.includes('--if-released');
// 发布前最后一次核对：任何一个 SKIP 都表示「这一面没查过」，不许被当成绿。
// 默认保持开发期安静（SKIP 不判红），显式给 --strict-skips 才按「没核对」收口。
const strictSkips = argv.includes('--strict-skips');
// tag 触发的 CI（release.yml 复用 ci.yml）里，Release 与 npm 都还没产出：
// Release 由本工作流后面的 job 产出，npm 因为环境没有 NPM_TOKEN 由发版后本机 publish。
// 这时把「还没到」判成红，等于让发版永远卡在第一步；但也不能让本机复跑时跟着闭眼，
// 所以只认显式开关（参数或 MACRO_AWAIT_PUBLISH=1），且只跳这两项，其余照查。
const awaitPublish = argv.includes('--await-publish') || process.env.MACRO_AWAIT_PUBLISH === '1';
const tgzDir = argv.includes('--tgz') ? argv[argv.indexOf('--tgz') + 1] : null;

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
// --version 用来复查**已经发出去的历史版本**（0.36.5 的 Release 还在不在、formula 当年那版对不对）；
// 不给就用 package.json 的当前版本。它只改查询目标，不改任何文件。
const version = argv.includes('--version') ? argv[argv.indexOf('--version') + 1] : pkg.version;
const repo = (pkg.repository?.url || '').replace(/^git\+/, '').replace(/\.git$/, '').match(/github\.com[/:]([^/]+)\/(.+)$/)?.[0] ?? '';
const slug = repo.replace(/^github\.com[/:]/, '');

const results = [];
const ok = (name, detail = '') => results.push({ ok: true, name, detail });
const bad = (name, detail = '') => results.push({ ok: false, name, detail });
const skip = (name, why) => results.push({ ok: true, name, detail: `跳过：${why}`, skipped: true });

function git(cmd) {
  try { return execSync(`git ${cmd}`, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
  catch { return ''; }
}

function gitOk(cmd) {
  try { execSync(`git ${cmd}`, { cwd: root, stdio: ['ignore', 'ignore', 'ignore'] }); return true; }
  catch { return false; }
}

const normalize = (text) => String(text ?? '').replace(/\r\n?/g, '\n').trim();

// [local-patch 2026-12-14 P207] 正文核对的期望值要用**tag 时刻**的 CHANGELOG：
// 发版之后当前版本段落还会补记（0.68.0 发完又写了 P205/P206），那是下一版的事。
// 拿工作区里已经长了的段落去比旧 Release，每补记一次就把 main 的发布面体检打红一次。
async function notesAtTag(tagName) {
  let text = '';
  try {
    text = execFileSync('git', ['show', `${tagName}:docs/CHANGELOG.md`], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    text = '';
  }
  // CI 的 checkout 常常不带 tag；退一步按 tag 名从仓库读那一版 CHANGELOG，读的仍是发版当时的原文。
  if (!text && !offline) {
    try {
      const file = await ghJson(`${apiBase}/contents/docs/CHANGELOG.md?ref=${tagName}`, 2);
      if (file?.content) text = Buffer.from(file.content, file.encoding ?? 'base64').toString('utf8');
    } catch {
      text = '';
    }
  }
  if (!text) return '';
  try {
    const file = join(tmpdir(), `mm-changelog-${tagName}.md`);
    writeFileSync(file, text, 'utf8');
    return extractNotes(version, file);
  } catch {
    return '';
  }
}

// L1 版本号只有一个来源（查历史版本时这条不适用：那时的 package.json 早改了）
const libVersion = readFileSync(join(root, 'lib/index.js'), 'utf8').match(/export const version = '([^']+)'/)?.[1];
if (version !== pkg.version) skip('package.json 与 lib/index.js 版本一致', `查的是历史版本 ${version}`);
else if (libVersion === version) ok('package.json 与 lib/index.js 版本一致', version);
else bad('package.json 与 lib/index.js 版本一致', `${version} vs ${libVersion ?? '没找到'}`);

// L1a 九处版本号一起对：中英文 README、docs 总览、formula、baselines、EVAL 健康基线行都可能单独漂移，
// 只比 package.json 与 lib/index.js 会漏。直接复用 bump-version 的同一套规则，别再维护第二份名单。
if (version !== pkg.version) skip('九处版本号一致', `查的是历史版本 ${version}`);
else {
  try {
    execFileSync(process.execPath, [join(root, 'tools/bump-version.mjs'), '--check'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    ok('九处版本号一致', version);
  } catch (err) {
    const failed = String(`${err.stdout ?? ''}${err.stderr ?? ''}`)
      .split('\n')
      .filter((line) => line.startsWith('FAIL'))
      .join('；');
    bad('九处版本号一致', failed || 'bump-version --check 失败');
  }
}

// L1b CHANGELOG 里程碑：Release 正文的唯一来源。缺了它，发版时只能临时手写，
// 0.56.1 的正文就是这样被写成字面问号的。
let localNotes = '';
try {
  localNotes = extractNotes(version);
  ok('CHANGELOG 有当前版本里程碑', `${normalize(localNotes).split('\n').length} 行 / ${[...localNotes].length} 字`);
} catch (err) {
  bad('CHANGELOG 有当前版本里程碑', err.message);
}

// L2 本地 tag
const historical = version !== pkg.version;
const tag = `v${version}`;
const localTag = git('tag -l ' + tag);
if (ifReleased && !skipTag && localTag !== tag) {
  // 本地没有就再问一次远端（CI 可能只 checkout 了单支；本机也可能刚清过 tag）。
  let onRemote = false;
  if (!offline) {
    try {
      await ghJson(`${apiBase}/git/ref/tags/${tag}`, 2);
      onRemote = true;
    } catch {
      onRemote = false;
    }
  }
  if (!onRemote) {
    console.log(`SKIP  这一版还没打 tag（${tag}）：发布面体检只在 tag 存在时做`);
    // 开发期要安静，所以默认 0；带 --strict-skips 时这一趟必须算「没核对过」，给独立退出码 2。
    process.exitCode = strictSkips ? 2 : 0;
    if (!strictSkips) process.exit(0);
  }
}
if (skipTag) skip('本地有 tag', '--skip-tag（CI 的 checkout 不带 tag）');
else if (localTag === tag) ok('本地有 tag', tag);
else bad('本地有 tag', `缺 ${tag}（git tag -a ${tag} -m "…"）`);


// 网络查询统一走 api.github.com：本机到 github.com 的 HTTPS 会间歇性超时，
// 而 `git ls-remote` 与 Release 资产下载都落在 github.com 上——一次抖动就会把
// 「已经推了 tag / 已经发了 Release」误报成缺失。API 稳定，且 refs 与资产摘要
// 是同一份事实；404 才是真的没有，超时则明说是查询失败。
const apiBase = `https://api.github.com/repos/${slug}`;
// 匿名调用每小时只有 60 次，而 CI 的出口 IP 是共用的——本机够用，runner 上可能已经被别人用光。
// 有 GITHUB_TOKEN 就带上（只读查询），没有就照旧匿名：两种都要能跑，区别只在限额。
const ghToken = String(process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '');
const ghHeaders = {
  'User-Agent': 'macro-memory-check-release',
  Accept: 'application/vnd.github+json',
  ...(ghToken ? { Authorization: `Bearer ${ghToken}` } : {}),
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function ghJson(url, tries = 4) {
  let last = null;
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetch(url, { headers: ghHeaders, signal: AbortSignal.timeout(15_000) });
      if (res.status === 404) {
        const err = new Error('not found');
        err.status = 404;
        throw err;
      }
      if (res.ok) return await res.json();
      last = new Error(`HTTP ${res.status}`);
      last.status = res.status;
    } catch (err) {
      if (err.status === 404) throw err;
      last = err;
    }
    await sleep(600 * (i + 1));
  }
  throw last ?? new Error('查询失败');
}

// L2b annotated tag：轻量 tag 没有 tagger / 说明，Release 与 check-release 都按 annotated 解析。
// 坑：CI 上 `actions/checkout` 把 tag 拉成**轻量 ref**（`+<sha>:refs/tags/<tag>`），本地
// `cat-file -t` 只能看到 commit——2026-12-11 的 v0.59.4 就这样被判成 lightweight，发版卡在
// 第一步。真正的 tag 对象只在远端，所以本地说不是，就问一次 API 的 `git/ref/tags/<tag>`：
// 那是 GitHub 判 annotated 用的同一份事实；只有拿不到（离线/没限额）才回落本地结论。
async function tagKind() {
  const local = git(`cat-file -t ${tag}`).trim();
  if (local === 'tag') return 'tag';
  if (offline) return local;
  try {
    const ref = await ghJson(`${apiBase}/git/ref/tags/${tag}`, 2);
    const type = ref?.object?.type;
    if (type === 'tag' || type === 'commit') return type;
  } catch {
    // 远端问不到就按本地那半句判；下面会明说是哪一种
  }
  return local;
}
const kind = skipTag ? '' : await tagKind();
if (skipTag) skip('tag 是 annotated tag', '--skip-tag（CI 的 checkout 不带 tag）');
else if (localTag !== tag) skip('tag 是 annotated tag', `缺 ${tag}`);
else if (kind === 'tag') ok('tag 是 annotated tag', tag);
else
  bad(
    'tag 是 annotated tag',
    `${tag} 是 lightweight（git tag -d ${tag} && git tag -a ${tag} -m "…"）${kind === '' ? '：本地与远端都没解析出类型' : ''}`,
  );

// npm registry 偶发 `fetch failed` / `ECONNRESET`：2026-12-10 一次发版体检就因单次抖动
// 把已经发布的 0.56.1 判红，重跑即过。有限重试 + 15s 超时，别让网络抖动冒充发布缺失。
async function npmJson(url, tries = 4) {
  let last = null;
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'macro-memory-check-release', Accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      });
      if (res.status === 404) {
        const err = new Error('not found');
        err.status = 404;
        throw err;
      }
      if (res.ok) return await res.json();
      last = new Error(`HTTP ${res.status}`);
      last.status = res.status;
    } catch (err) {
      if (err.status === 404) throw err;
      last = err;
    }
    await sleep(600 * (i + 1));
  }
  throw last ?? new Error('查询失败');
}

async function ghText(url, tries = 4) {
  let last = null;
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetch(url, {
        headers: { ...ghHeaders, Accept: 'application/octet-stream' },
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) return await res.text();
      last = new Error(`HTTP ${res.status}`);
    } catch (err) {
      last = err;
    }
    await sleep(600 * (i + 1));
  }
  throw last ?? new Error('下载失败');
}

// L3 远端 tag：本地有、远端没有是最容易漏的一步。远端可能是 annotated（ref 指向
// tag 对象）或 lightweight（ref 直接指向 commit），两种都要折到最终 commit 才能比。
let remoteTagCommit = '';
let remoteTagReason = '';
if (skipTag) skip('远端有 tag', '--skip-tag（CI 的 checkout 不带 tag）');
else if (offline) skip('远端有 tag', '--offline');
else {
  try {
    const ref = await ghJson(`${apiBase}/git/ref/tags/${tag}`);
    ok('远端有 tag', tag);
    try {
      if (ref.object?.type === 'tag') {
        const tagObj = await ghJson(`${apiBase}/git/tags/${ref.object.sha}`);
        remoteTagCommit = tagObj.object?.type === 'commit' ? String(tagObj.object.sha ?? '') : '';
      } else if (ref.object?.type === 'commit') {
        remoteTagCommit = String(ref.object.sha ?? '');
      }
      if (!remoteTagCommit) remoteTagReason = '远端 tag 不是 commit 或解引用为空';
    } catch (err) {
      remoteTagReason = `远端 tag 解引用失败：${err.message}`;
    }
  } catch (err) {
    if (err.status === 404) bad('远端有 tag', `git push origin ${tag}`);
    else bad('远端有 tag', `查询失败：${err.message}`);
  }
}

// L3b 本地/远端 tag 必须是同一个 commit。0.56.1 曾为了 macOS runner 改过 workflow 后
// 移动 tag；若不比对，本地 release 资产与远端 tag 代码可以悄悄指向两棵不同的树。
const localTagCommit = localTag === tag ? git(`rev-list -n 1 ${tag}`) : '';
if (skipTag) skip('本地/远端 tag 指向同一提交', '--skip-tag（CI 的 checkout 不带 tag）');
else if (offline) skip('本地/远端 tag 指向同一提交', '--offline');
else if (!localTagCommit) skip('本地/远端 tag 指向同一提交', `缺本地 ${tag}`);
else if (!remoteTagCommit) bad('本地/远端 tag 指向同一提交', remoteTagReason || '远端 tag 未解析');
else if (localTagCommit === remoteTagCommit) ok('本地/远端 tag 指向同一提交', localTagCommit.slice(0, 12));
else bad('本地/远端 tag 指向同一提交', `本地 ${localTagCommit.slice(0, 12)} vs 远端 ${remoteTagCommit.slice(0, 12)}`);

// L3c tag 必须在 main 历史里：发布 tag 落在一条没合回 main 的提交上，用户按 tag
// 下载的代码与 main / 市场索引指向的代码就不是同一棵树。
const mainRef = ['origin/main', 'main'].find((ref) => git(`rev-parse --verify --quiet ${ref}`));
if (skipTag) skip('tag 在 main 历史里', '--skip-tag（CI 的 checkout 不带 tag）');
else if (!localTagCommit) skip('tag 在 main 历史里', `缺本地 ${tag}`);
else if (!mainRef) skip('tag 在 main 历史里', '本地没有 origin/main 或 main');
else if (gitOk(`merge-base --is-ancestor ${localTagCommit} ${mainRef}`)) ok('tag 在 main 历史里', mainRef);
else bad('tag 在 main 历史里', `${localTagCommit.slice(0, 12)} 不在 ${mainRef}（先合并再发版）`);

// L4 formula：版本与四个平台哈希
const rbPath = join(root, 'packaging/homebrew/macro-memory.rb');
const rb = existsSync(rbPath) ? readFileSync(rbPath, 'utf8') : '';
const rbVersion = rb.match(/version "([^"]+)"/)?.[1];
if (historical) skip('formula 版本一致', `查的是历史版本 ${version}`);
else if (rbVersion === version) ok('formula 版本一致', version);
else bad('formula 版本一致', `${rbVersion ?? '缺 formula'} vs ${version}`);
const rbSums = [...rb.matchAll(/sha256 "([0-9a-f]{64})"/g)].map((m) => m[1]);
if (rbSums.length === 4) ok('formula 四个平台哈希齐', '4/4');
else bad('formula 四个平台哈希齐', `${rbSums.length}/4`);

// L5 Release 与资产（网络）
let release = null;
if (offline) {
  skip('Release 存在且有四份二进制', '--offline');
  skip('Release 已发布（非草稿/预发布）', '--offline');
  skip('Release 的 SHA256SUMS 与 formula 对齐', '--offline');
} else {
  try {
    release = await ghJson(`${apiBase}/releases/tags/${tag}`);
  } catch (err) {
    release = null;
    if (err.status !== 404) bad('Release 存在且有四份二进制', `查询失败：${err.message}`);
  }
  if (!release) {
    if (awaitPublish) {
      skip('Release 存在且有四份二进制', `${tag} 的 Release 由本工作流后面的 job 产出，发完在工程机复跑`);
      skip('Release 已发布（非草稿/预发布）', '同上');
      skip('Release 的 SHA256SUMS 与 formula 对齐', '同上');
    } else {
      if (!results.some((r) => r.name === 'Release 存在且有四份二进制' && !r.ok)) {
        bad('Release 存在且有四份二进制', `没有 ${tag} 的 Release（推了 tag 才会产）`);
      }
      skip('Release 已发布（非草稿/预发布）', `没有 ${tag} 的 Release`);
    }
  } else {
    if (release.draft || release.prerelease) {
      bad('Release 已发布（非草稿/预发布）', release.draft ? '还是 draft' : '标成了 prerelease');
    } else ok('Release 已发布（非草稿/预发布）', 'published');

    const names = release.assets.map((a) => a.name);
    const bins = names.filter((n) => /^macro-memory-(linux|mac)-(x64|arm64)$/.test(n));
    // 名字对上不等于资产可用：上传中断会留下 state=starter / size=0 的同名资产。
    // 0.56.1 的 mac-arm64 是手工交叉构建后补传的，这条专门守“名字在、内容没传完”。
    const expected = [...bins, 'SHA256SUMS.txt'];
    const notReady = expected.filter((n) => {
      const asset = release.assets.find((a) => a.name === n);
      return !asset || asset.state !== 'uploaded' || !(asset.size > 0);
    });
    if (bins.length === 4 && names.includes('SHA256SUMS.txt') && notReady.length === 0) ok('Release 存在且有四份二进制', `${bins.length} 份 + SHA256SUMS（均已上传）`);
    else bad('Release 存在且有四份二进制', `只有 ${bins.length} 份；未就绪/缺失：${notReady.join(', ') || names.join(', ')}`);

    // 正文不能只看“非空”：0.56.1 的 Release 资产全绿、正文却是字面问号。
    // 当前版本要求与 tag 时刻的 CHANGELOG 里程碑逐字一致；历史版本只查有没有正文。
    const expectedNotes = historical ? '' : ((await notesAtTag(tag)) || localNotes);
    if (!release.body?.trim()) bad('Release 有发版说明', '正文是空的');
    else if (!historical && /\?{4,}/.test(release.body)) bad('Release 有发版说明', '正文含连续问号（编码损坏，用 release-notes + gh release edit 重写）');
    else if (!historical && expectedNotes && normalize(release.body) !== normalize(expectedNotes)) bad('Release 有发版说明', `正文与 tag 时刻的 CHANGELOG 不一致（${normalize(release.body).length} vs ${normalize(expectedNotes).length} 字符，gh release edit --notes-file 重写）`);
    else ok('Release 有发版说明', `${release.body.trim().length} 字符`);

    if (historical) skip('Release 的 SHA256SUMS 与 formula 对齐', '查的是历史版本（formula 只记当前版本）');
    else if (bins.length === 4 && names.includes('SHA256SUMS.txt')) {
      // 直接从 API 的资产 digest 取 sha256；不再去 github.com 下载 SHA256SUMS.txt。
      // 老 Release 若没有 digest，才回退到资产下载（并重试）。
      const sumsAsset = release.assets.find((a) => a.name === 'SHA256SUMS.txt');
      let pairs = bins.map((file) => {
        const asset = release.assets.find((a) => a.name === file);
        const digest = String(asset?.digest ?? '');
        return { sha: digest.startsWith('sha256:') ? digest.slice(7) : '', file };
      });
      if (pairs.some((p) => p.sha === '') && sumsAsset) {
        try {
          const text = await ghText(`${apiBase}/releases/assets/${sumsAsset.id}`);
          pairs = [...text.matchAll(/([0-9a-f]{64})\s+(\S+)/g)].map((m) => ({ sha: m[1], file: m[2] }));
        } catch {
          pairs = [];
        }
      }
      const missing = pairs.filter((p) => !rbSums.includes(p.sha)).map((p) => p.file);
      if (pairs.length === 4 && missing.length === 0) ok('Release 的 SHA256SUMS 与 formula 对齐', '4/4');
      else bad('Release 的 SHA256SUMS 与 formula 对齐', missing.length ? `formula 里没有：${missing.join(', ')}` : `SHA256SUMS 只有 ${pairs.length} 行`);
    }
  }
}

// L6 npm：两个包的 latest 都要指到这一版
const NPM_PKGS = ['macro-memory', 'dsh-macro-memory'];
if (offline) skip('npm latest 指到这一版', '--offline');
else if (historical) skip('npm latest 指到这一版', '查的是历史版本（latest 只跟当前版本比）');
else if (awaitPublish) skip('npm latest 指到这一版', `CI 不发 npm（环境没有 NPM_TOKEN），发版后本机 publish 再复跑`);
else {
  for (const name of NPM_PKGS) {
    try {
      // 只问 dist-tags，不拉整份 packument：`/${name}` 会把这个包**历史上所有**版本的
      // 元数据一次读完（本包已过 0.38，整份响应接近 1 MB），而这里只需要一个 latest。
      // 2026-12-04 实测：拉整份时偶发 `ECONNRESET`（`syscall: 'read'`），一次发版体检因此红在
      // 与发版无关的地方；`/-/package/<name>/dist-tags` 是同一台 registry 上的轻端点，几十字节。
      const tags = await npmJson(`https://registry.npmjs.org/-/package/${name}/dist-tags`);
      const latest = tags?.latest;
      if (latest === version) {
        ok(`npm ${name} latest`, latest);
        if (tgzDir) {
          const tgz = join(tgzDir, `${name}-${version}.tgz`);
          if (!existsSync(tgz)) skip(`npm ${name} tarball 哈希`, `本地没有 ${tgz}`);
          else {
            const sha1 = createHash('sha1').update(readFileSync(tgz)).digest('hex');
            // 同理：哈希只在这一版上，取 `/<name>/<version>` 单版本文档即可。
            const vdoc = await npmJson(`https://registry.npmjs.org/${name}/${version}`);
            const dist = vdoc?.dist?.shasum;
            if (sha1 === dist) ok(`npm ${name} tarball 哈希`, sha1.slice(0, 12));
            else bad(`npm ${name} tarball 哈希`, `本地 ${sha1.slice(0, 12)} vs registry ${String(dist).slice(0, 12)}`);
          }
        }
      } else bad(`npm ${name} latest`, `registry 是 ${latest ?? '没有'}，本地打包的是 ${version}（npm.cmd publish）`);
    } catch (err) {
      bad(`npm ${name} latest`, `查询失败：${err.message}`);
    }
  }
}

// 汇总
const failed = results.filter((r) => !r.ok);
const skippedRows = results.filter((r) => r.skipped);
for (const r of results) {
  const tagText = r.skipped ? 'SKIP' : r.ok ? 'PASS' : 'FAIL';
  console.log(`${tagText}  ${r.name}${r.detail ? '  ' + r.detail : ''}`);
}
console.log('');
if (failed.length === 0) {
  console.log(`结果：ALL PASS（${version}${offline ? '，离线' : ''}）`);
  if (skippedRows.length > 0) {
    console.log(`注意：${skippedRows.length} 条 SKIP（这一面没核对过，发布前请先补查）`);
    if (strictSkips) process.exitCode = 2;
  }
  if (tgzDir) console.log(`tarball：${readdirSync(tgzDir).filter((f) => f.endsWith('.tgz')).join(', ')}`);
} else {
  console.log(`结果：${failed.length} 条 FAIL（${version}）`);
  // 用 exitCode 不用 process.exit：Windows 上还有未收的 socket 时硬退会触发 libuv 断言
  process.exitCode = 1;
}
