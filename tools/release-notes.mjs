/**
 * release-notes.mjs —— 从 docs/CHANGELOG.md 提取某个版本的发版说明（0.56.2）。
 *
 * 为什么单独成一支：Release 正文是用户看到的第一段文字，但它是仓库外的状态。
 * 0.56.1 手工建 Release 时正文被写成了字面问号，资产全对、页面却读不了；发布工作流
 * 又只写一句固定说明，Release 已存在时只补资产、不更新正文。把“从哪取、取成什么”
 * 收成一支可测的脚本，工作流和 check-release 共用同一份输出，才不会再各写一套。
 *
 * 用法：
 *   node tools/release-notes.mjs 0.56.1              # 打到 stdout
 *   node tools/release-notes.mjs 0.56.1 --out FILE   # 写 UTF-8 文件（工作流用）
 *   node tools/release-notes.mjs --check             # 只读：当前 package.json 版本有没有发版说明
 *
 * 判据：找不到版本、正文不足 120 字、标题行不是 `> **X.Y.Z 里程碑**` 或
 * `> **X.Y.Z 修复**` 都直接失败；不猜、不拿上一版顶替。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from './_root.mjs';

const VERSION_HEADING = /^> \*\*(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?) (里程碑|修复)\*\*(.*)$/;

/**
 * 提取一个版本的发版说明，返回适合直接作为 GitHub Release body 的 Markdown。
 * 第一条 `> **0.56.1 里程碑** · 摘要` 变成 `## 0.56.1 里程碑` + 摘要；
 * 补丁版写成 `> **0.56.2 修复**` 也认，标题原样变成 `## 0.56.2 修复`；
 * 其余 `> **一、...**` 变成 `- **一、...**`，段落里的引用前缀去掉。
 */
export function extractNotes(version, changelogPath = join(root, 'docs/CHANGELOG.md')) {
  const lines = readFileSync(changelogPath, 'utf8').replace(/\r\n?/g, '\n').split('\n');
  const start = lines.findIndex((line) => {
    const match = line.match(VERSION_HEADING);
    return match && match[1] === version;
  });
  if (start < 0) throw new Error(`CHANGELOG 里找不到 ${version} 的发版说明`);

  let end = start + 1;
  while (end < lines.length && !VERSION_HEADING.test(lines[end])) end++;
  const block = lines.slice(start, end);
  while (block.length && !block[block.length - 1].trim()) block.pop();

  const head = block[0].match(VERSION_HEADING);
  if (!head) throw new Error(`${version} 的发版说明标题格式不对`);

  const kind = head[2];
  const subtitle = head[3].replace(/^\s*·\s*/, '').trim();
  const bodyLines = block.slice(1).map((line) => {
    const stripped = line.replace(/^> ?/, '').trimEnd();
    return /^\*\*[一二三四五六七八九十]+、/.test(stripped) ? `- ${stripped}` : stripped;
  });
  const body = bodyLines.join('\n').trim();
  if ([...body].length < 120) throw new Error(`${version} 的发版说明太短（${[...body].length} 字）`);

  return `## ${version} ${kind}${subtitle ? '\n\n' + subtitle : ''}\n\n${body}\n`;
}

function main() {
  const argv = process.argv.slice(2);
  const check = argv.includes('--check');
  const outIndex = argv.indexOf('--out');
  const out = outIndex >= 0 ? argv[outIndex + 1] : '';
  const positional = argv.filter(
    (arg, index) => !arg.startsWith('--') && (outIndex < 0 || index !== outIndex + 1),
  );
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const version = positional[0] || pkg.version;

  const notes = extractNotes(version);
  if (check) {
    const lines = notes.trim().split('\n').length;
    console.log(`PASS  release notes  ${version}  ${lines} 行 / ${[...notes].length} 字`);
    return;
  }
  if (out) {
    writeFileSync(out, notes, 'utf8');
    console.log(`release notes: ${version} -> ${out}（${[...notes].length} 字）`);
    return;
  }
  process.stdout.write(notes);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
