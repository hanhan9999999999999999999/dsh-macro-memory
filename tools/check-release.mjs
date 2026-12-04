/**
 * 发版体检：tag、Release 资产、formula 哈希、npm dist-tag 四样东西对不对得上。
 *
 * 为什么要有这支：0.37.0 发完出现过「package.json 是 0.37.0、formula 也指向 v0.37.0，
 * 但 tag 从来没推过」——Release 不存在，formula 里的下载地址直接 404，四个 sha256
 * 还是上一版二进制的。这些错没有一个会被本地 verify / doctor 发现：它们全在仓库之外。
 *
 * 用法：
 *   node tools/check-release.mjs                # 本地 + 网络，八条全查
 *   node tools/check-release.mjs --offline      # 只查本地能查的（tag 在不在、formula 自洽）
 *   node tools/check-release.mjs --tgz <目录>    # 额外比对本地 tgz 的 SHA1 与 registry dist.shasum
 *   node tools/check-release.mjs --skip-tag      # 跳过 tag 两条（CI 的 checkout 不带 tag）
 *
 * --skip-tag 存在的理由：probe-tools 的烟雾测试会在 CI 里跑这支，而 actions/checkout
 * 默认不取 tag，两条 tag 判据在那里必然红——红得没有信息量，还会把真问题埋掉。
 * 它只跳过 tag，不动别的判据；工程机上仍然默认全查。
 *
 * 判据只读不写：它不改 tag、不改 formula、不发包。
 */
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './_root.mjs';

const argv = process.argv.slice(2);
const offline = argv.includes('--offline');
const skipTag = argv.includes('--skip-tag');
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

// L1 版本号只有一个来源（查历史版本时这条不适用：那时的 package.json 早改了）
const libVersion = readFileSync(join(root, 'lib/index.js'), 'utf8').match(/export const version = '([^']+)'/)?.[1];
if (version !== pkg.version) skip('package.json 与 lib/index.js 版本一致', `查的是历史版本 ${version}`);
else if (libVersion === version) ok('package.json 与 lib/index.js 版本一致', version);
else bad('package.json 与 lib/index.js 版本一致', `${version} vs ${libVersion ?? '没找到'}`);

// L2 本地 tag
const historical = version !== pkg.version;
const tag = `v${version}`;
const localTag = git('tag -l ' + tag);
if (skipTag) skip('本地有 tag', '--skip-tag（CI 的 checkout 不带 tag）');
else if (localTag === tag) ok('本地有 tag', tag);
else bad('本地有 tag', `缺 ${tag}（git tag -a ${tag} -m "…"）`);

// L3 远端 tag：本地有、远端没有是最容易漏的一步
if (skipTag) skip('远端有 tag', '--skip-tag（CI 的 checkout 不带 tag）');
else if (offline) skip('远端有 tag', '--offline');
else {
  const remote = git(`ls-remote --tags origin refs/tags/${tag}`);
  if (remote.includes(`refs/tags/${tag}`)) ok('远端有 tag', tag);
  else bad('远端有 tag', `git push origin ${tag}`);
}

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
const ghHeaders = { 'User-Agent': 'macro-memory-check-release', Accept: 'application/vnd.github+json' };
let release = null;
if (offline) {
  skip('Release 存在且有四份二进制', '--offline');
  skip('Release 的 SHA256SUMS 与 formula 对齐', '--offline');
} else {
  try {
    const res = await fetch(`https://api.github.com/repos/${slug}/releases/tags/${tag}`, { headers: ghHeaders });
    release = res.ok ? await res.json() : null;
  } catch { release = null; }
  if (!release) bad('Release 存在且有四份二进制', `没有 ${tag} 的 Release（推了 tag 才会产）`);
  else {
    const names = release.assets.map((a) => a.name);
    const bins = names.filter((n) => /^macro-memory-(linux|mac)-(x64|arm64)$/.test(n));
    if (bins.length === 4 && names.includes('SHA256SUMS.txt')) ok('Release 存在且有四份二进制', `${bins.length} 份 + SHA256SUMS`);
    else bad('Release 存在且有四份二进制', `只有 ${bins.length} 份：${names.join(', ')}`);

    if (!release.body?.trim()) bad('Release 有发版说明', '正文是空的');
    else ok('Release 有发版说明', `${release.body.trim().length} 字符`);

    if (historical) skip('Release 的 SHA256SUMS 与 formula 对齐', '查的是历史版本（formula 只记当前版本）');
    else if (bins.length === 4 && names.includes('SHA256SUMS.txt')) {
      const sumsAsset = release.assets.find((a) => a.name === 'SHA256SUMS.txt');
      const text = await (await fetch(sumsAsset.browser_download_url, { headers: ghHeaders })).text();
      const pairs = [...text.matchAll(/([0-9a-f]{64})\s+(\S+)/g)].map((m) => ({ sha: m[1], file: m[2] }));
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
else {
  for (const name of NPM_PKGS) {
    try {
      // 只问 dist-tags，不拉整份 packument：`/${name}` 会把这个包**历史上所有**版本的
      // 元数据一次读完（本包已过 0.38，整份响应接近 1 MB），而这里只需要一个 latest。
      // 2026-12-04 实测：拉整份时偶发 `ECONNRESET`（`syscall: 'read'`），一次发版体检因此红在
      // 与发版无关的地方；`/-/package/<name>/dist-tags` 是同一台 registry 上的轻端点，几十字节。
      const tags = await (await fetch(`https://registry.npmjs.org/-/package/${name}/dist-tags`, { headers: { 'User-Agent': 'macro-memory-check-release' } })).json();
      const latest = tags?.latest;
      if (latest === version) {
        ok(`npm ${name} latest`, latest);
        if (tgzDir) {
          const tgz = join(tgzDir, `${name}-${version}.tgz`);
          if (!existsSync(tgz)) skip(`npm ${name} tarball 哈希`, `本地没有 ${tgz}`);
          else {
            const sha1 = createHash('sha1').update(readFileSync(tgz)).digest('hex');
            // 同理：哈希只在这一版上，取 `/<name>/<version>` 单版本文档即可。
            const vdoc = await (await fetch(`https://registry.npmjs.org/${name}/${version}`, { headers: { 'User-Agent': 'macro-memory-check-release' } })).json();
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
for (const r of results) {
  const tagText = r.skipped ? 'SKIP' : r.ok ? 'PASS' : 'FAIL';
  console.log(`${tagText}  ${r.name}${r.detail ? '  ' + r.detail : ''}`);
}
console.log('');
if (failed.length === 0) {
  console.log(`结果：ALL PASS（${version}${offline ? '，离线' : ''}）`);
  if (tgzDir) console.log(`tarball：${readdirSync(tgzDir).filter((f) => f.endsWith('.tgz')).join(', ')}`);
} else {
  console.log(`结果：${failed.length} 条 FAIL（${version}）`);
  // 用 exitCode 不用 process.exit：Windows 上还有未收的 socket 时硬退会触发 libuv 断言
  process.exitCode = 1;
}
