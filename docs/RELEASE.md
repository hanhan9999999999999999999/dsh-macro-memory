# 发版

本文是一次完整发版的顺序清单。按它做，不需要凭记忆；漏一步，后面的检查会告诉你，但最好别走到那一步。

先给结论：

- 版本号默认落在**八份文件、九处命中**：`package.json`、`lib/index.js`、`tools/baselines.json`、Homebrew formula、`README.md`（两处）、`README.en.md`、`docs/README.md`、`docs/EVAL-CLAIMS.md`。`vendor/dsh-memory-nebula/package.json` 是随包引擎版本，单独管理，不在默认九处里；需要同批落盘时用 `--nebula <引擎版本>` 指定独立目标。
- 发版由 tag 触发；`release.yml` 先跑 CI 子集，再打四平台二进制，最后发两个 npm 包。
- formula 的四个 sha256 必须从当次构建的 `SHA256SUMS.txt` 灌进去，不能手抄。
- 市场索引要把 `git` 源钉到 40 位 commit；钉错等于把用户指向不存在的代码。
- 发完必须跑 `check-release`；它会把版本、tag、产物、formula、npm 五项一次对完。

## 1. 版本号规则

`X.Y.Z`：

- `X`：架构或契约级变化，升级需要读迁移说明。
- `Y`：用户可见的新能力。
- `Z`：修复、文档、测试、内部重构。

预发布版本不进市场索引，不打正式 tag。市场只认正式版本。

## 2. 八份文件、九处命中

`tools/bump-version.mjs` 的规则：

| 文件 | 位置 | 说明 |
| --- | --- | --- |
| `package.json` | `version` | npm 包版本 |
| `lib/index.js` | `export const version` | 运行时自报版本 |
| `tools/baselines.json` | `version` | 测试基线版本 |
| `packaging/homebrew/macro-memory.rb` | `version "..."` | Homebrew formula |
| `README.md` | 首段「当前版本 **X.Y.Z**」 | 门面 |
| `README.md` | 技术规格表「版本」行 | 门面表格 |
| `README.en.md` | 首段「Current version **X.Y.Z**」 | 英文门面 |
| `docs/README.md` | 「当前版本：`X.Y.Z`」 | 文档总览 |
| `docs/EVAL-CLAIMS.md` | 「健康基线」行的版本列 | 评测口径 |

这九处由 `tools/bump-version.mjs` 维护；`--check` 只核对这九处。

随包星图引擎不在这张表里：

| 文件 | 位置 | 说明 |
| --- | --- | --- |
| `vendor/dsh-memory-nebula/package.json` | `version` | 跟上游引擎版本走，不跟本插件主版本；0.50.0 时为 `1.11.79` |

要动它，可以在同一次落盘里用 `node tools/bump-version.mjs <插件 x.y.z> --apply --nebula <引擎 x.y.z>`：主版本九处只写插件目标，`vendor/dsh-memory-nebula/package.json` 只写 `--nebula` 后的独立引擎目标。`--nebula` 缺值、给的不是三段版本号、参数写错、给两个主版本，或和 `--check` 混用，都会在写盘前被拒。落盘后跑 `node tools/make-vendor-manifest.mjs`，再 `node tools/sync-trees.mjs --apply`；`--check` 仍只核对插件主版本九处。

演练，不写盘：

```bash
node tools/bump-version.mjs X.Y.Z
```

真写盘：

```bash
node tools/bump-version.mjs X.Y.Z --apply
```

只校验当前是否一致：

```bash
node tools/bump-version.mjs --check
```

`bump-version` 不碰 `CHANGELOG.md` 正文。CHANGELOG 是给人读的判断，不是模板能抽出来的；但它会校验新版本段已经存在，标题必须是：

```markdown
**X.Y.Z 里程碑**
```

或：

```markdown
**X.Y.Z 修复**
```

标题格式不对，`probe-platform` 的 P21 会红。

## 3. 发版前

### 3.1 工作区

```bash
git status --short
git log -1 --oneline
```

要求：

- 工作区干净，或只包含本次要提交的改动。
- 当前分支是 `main`，且与远端同步。
- 没有未处理的合并冲突、没有 stash 里的半成品。

### 3.2 CHANGELOG

在 `docs/CHANGELOG.md` 顶部加新版本段。写法：

```markdown
## X.Y.Z

**X.Y.Z 里程碑**

- 用户能感知的变化，一条一句。
- 修复写清楚“之前怎样、现在怎样”。
- 内部重构只在影响行为时写；纯改名不写。
- 迁移/破坏性变化单独一段，放最前面。
```

要求：

- 不写“各种优化”“若干修复”。
- 数字带口径，例如“检索 p50 从 4.1 ms 降到 2.9 ms（1,200 条库）”。
- 已知问题单独列，不藏在段落里。

### 3.3 文档

至少确认：

- `README.md` 的版本、工具表、安装命令没有过期。
- `docs/ARCHITECTURE.md` 的分层与调用路径没有变。
- `docs/OPERATIONS.md` 的路径、命令、故障表仍然成立。
- 新开关/新命令已写进对应文档。

### 3.4 全量验收

```bash
node tools/bump-version.mjs --check
node tools/sync-trees.mjs
node tools/check-all.mjs
```

判定：

- 七处版本号一致（`bump-version --check` 退出码 0；`check-release` 也会再查一遍）；
- 全部支通过（现为 154 支，以 `tools/baselines.json` 为准，别在这里写死）；
- 7,256 条断言（同以 `tools/baselines.json` 为准；数字会随探针增长）；
- 退出码 0；
- 耗时若明显超过基线 1.5 倍，在发版记录里说明原因。

任何红，停。不要“先发再修”。

## 4. 提交与 tag

### 4.1 提交代码

```bash
git add -A
git commit -m "feat: <一句话> (X.Y.Z)"
git push origin main
```

提交信息用 `feat`/`fix`/`docs`/`test`/`chore`/`refactor`，不要混用。

### 4.2 打 annotated tag

```bash
git tag -a vX.Y.Z -m "vX.Y.Z"
git push origin vX.Y.Z
```

必须是 annotated tag，不是 lightweight tag。`check-release` 与 GitHub Release 都按 annotated tag 解析。

tag 一旦推出去，不要移动、不要删除重打。发错了就发下一个补丁版本。

## 5. release.yml 做什么

触发条件：push `v*` tag，或手动 `workflow_dispatch`（手动只验构建，不发 npm、不建 Release）。

顺序：

1. `test`：复用 `.github/workflows/ci.yml`，三平台 × Node 24。
2. `binaries`：四平台矩阵各打一份 SEA：
   - `linux-x64`
   - `linux-arm64`
   - `mac-arm64`
   - `mac-x64`
3. `publish`：
   - 校验 tag 与 `package.json` 版本一致；
   - 打两个 npm 包（同一份代码，两个名字）；
   - 有 `NPM_TOKEN` 就发布，没有就明确说“这次不发 npm”，正常退出；
   - 下载四平台产物，重算合并的 `SHA256SUMS.txt`；
   - 从 `docs/CHANGELOG.md` 提取当前版本里程碑，写入 `$RUNNER_TEMP/release-notes.md`；
   - Release 已存在则 `gh release edit --notes-file`，不存在则 `gh release create --notes-file`，最后统一 `gh release upload --clobber`。

   如果日志显示没有 `NPM_TOKEN`，这一步会按设计正常退出，但 npm 仍是旧版；Release 与二进制不受影响。补发时在本机已登录 npm 的前提下，用同一份 tag 代码跑 `node tools/build-dual.mjs --apply --pack --out <目录>`，再对两个 `.tgz` 执行 `npm publish <tgz> --access public`，最后用 `check-release` 确认两个包的 `latest`。不要为了补发改版本号。

   **tag 触发的这一趟不算「发版体检全过」。** `release.yml` 复用 `ci.yml`，那一步跑的是 `check-release --if-released`，而此刻 Release 还没产出、npm 还没发——所以 `ci.yml` 在 tag 触发时带 `MACRO_AWAIT_PUBLISH=1`，让 Release 三项与 npm latest 记 SKIP（其余照查）。这三个 SKIP 必须在发完之后由工程机补掉：`node tools/check-release.mjs`（不带开关）**ALL PASS** 才算这一版真的结账。

   **formula 的四个 sha256 只能在 Release 出来之后才有真值。** 二进制由 CI 现打，每次 postject 注入都会改变字节，所以发版后要多做一步：`node tools/gen-formula.mjs --apply --from-release`（读 Release 资产的 `digest`，与下载真产物算 sha256 逐字节等价，不必下几百 MB），然后按「改代码不动版本号」的方式提交 `packaging/homebrew/macro-memory.rb`。`check-release` 里那条「Release 的 SHA256SUMS 与 formula 对齐」就是守这一步的——它红的时候不是 CI 坏了，是 formula 还挂着上一个版本的哈希，`brew install` 会装到校验不过的包。

   **顺序：npm 要在 formula 提交之前发完。** main 上每次 push 都会跑 `check-release --if-released`，而此刻 tag 已经在——它会照查 npm 的 `latest`。0.59.6 就是先把 formula 提交推上去、再本机 `npm publish`，于是那次 CI 红在「npm latest 指到这一版」（run 48673298514；本机随后不带开关跑 `check-release` 已 ALL PASS，重跑失败 job 即绿）。所以发版顺序固定为：**tag → 等 Release 出来 → 本机 `npm publish` 两个包、等两个 `latest` 都读到新版本 → `gen-formula --apply --from-release` → 提交 formula → 推 main → `check-release`（不带开关）ALL PASS**。

两个 npm 包：

- `macro-memory`
- `dsh-macro-memory`

它们是同一份代码的两个入口名，不是两个不同实现。`build-dual` 会逐字节校验两份产物，防止“同名不同代码”。

## 6. 产物与 Release

### 6.1 看 workflow

```bash
gh run list --workflow=release.yml --limit 5
gh run watch <run-id>
```

失败时先看是哪一步：

- `test` 失败：代码/测试问题，不发。
- `binaries` 失败：平台构建问题，修构建脚本，重打 tag 或手动 `workflow_dispatch` 验。
- `publish` 失败：npm 凭证/网络/版本已存在问题；按日志处理，不要重复 publish。

### 6.2 Release 说明

workflow 不再写占位句，而是用 `tools/release-notes.mjs` 从 `docs/CHANGELOG.md` 提取当前版本的完整里程碑：

```bash
node tools/release-notes.mjs 0.56.2 --out release-notes.md   # 生成
node tools/release-notes.mjs 0.56.2 --check                  # 只验存在且够长
```

Release 已存在时，workflow 用 `gh release edit --notes-file` 更新正文，不存在才 `gh release create`；两端都走同一份文件，避免“资产传了、正文还是旧的”。

手工补写或修复时，用 release id，不要用 tag 路径：

```bash
gh api repos/<owner>/<repo>/releases/tags/vX.Y.Z --jq '.id'
gh api -X PATCH repos/<owner>/<repo>/releases/<id> -f body="$(cat release-notes.md)"
```

Windows 上不要用 PowerShell 直接把 `Get-Content -Raw` 塞进 `-f body`（会被包成对象、写成 `{"value":...}`）；用 Node 生成合法 JSON 文件，再 `curl.exe --http1.1 -X PATCH ... --data-binary @payload.json`。

注意：`PATCH /releases/tags/vX.Y.Z` 会 404；必须用 `/releases/{id}`。

Release 说明至少包含：

- 这版做了什么（3–6 条）；
- 升级/迁移注意；
- 四平台产物名；
- 校验方式（`SHA256SUMS.txt`）；
- 已知问题。

### 6.3 校验产物

下载 `SHA256SUMS.txt` 后：

```bash
sha256sum -c SHA256SUMS.txt
```

macOS：

```bash
shasum -a 256 -c SHA256SUMS.txt
```

Windows PowerShell：

```powershell
Get-FileHash .\macro-memory-windows-x64.exe -Algorithm SHA256
```

产物名以 Release 实际文件为准；不要在文档里写死一个不存在的平台。

## 7. Homebrew formula

### 7.1 取当次 SHA256SUMS

把 Release 里的 `SHA256SUMS.txt` 下载到一个目录，例如：

```text
%TEMP%\macro-memory-sums-X.Y.Z\SHA256SUMS.txt
```

### 7.2 体检

```bash
node tools/gen-formula.mjs --sums <目录>
```

它会打印四个平台当前值与新值，不写盘。

### 7.3 写入

```bash
node tools/gen-formula.mjs --apply --sums <目录>
```

规则：

- 缺哪个平台的产物，就保留哪个占位符，并在报告里点名。
- 绝不填一个猜的哈希。半份 sha 的 formula 修不了，只能等那个平台打出来。
- 脚本永不 publish、永不 push；tap 仓库由人处理。

### 7.4 校验

```bash
node tools/check-release.mjs --offline
```

离线模式仍会核对 formula 里的四个 sha 与本地 `dist/`/指定目录；没有本地产物时只核对格式与占位符。

## 8. 市场索引

两个文件：

- `plugin-market/index.json`
- `plugin-market/index.cn.json`

每个新版本条目至少要有：

- `version`：`X.Y.Z`，降序、不重复；
- `git`：`https://github.com/<owner>/<repo>`；
- `commit`：40 位小写 commit；
- `publishTimestamp`：Unix 秒；
- `sortKeys.updated`：与发布时间同源；
- `description`：产品能力说明——这个插件是什么、能做什么，中英同步；逐版变化写 `docs/CHANGELOG.md`，不往卡片里追加。

另外两处文案容易漏：`package.json` 的 `description` 是 npm 页面的第一句；社区市场（dshmarket / dshfind）的卡片摘要取自 GitHub 仓库的 **About**，改市场文案时要一起改，官方索引的 `description` 只服务 DSH 自带市场。

注意：

- `commit` 必须是真实存在的 40 位 commit，不能是 40 个 0。
- 相对 `icon` 按索引文件所在位置解析；不确定就用 https。
- 版本必须降序；插入位置错了，市场详情页会读不到最新版。
- 中英文索引要同时更新，字段结构保持一致。

校验：

```bash
node tools/check-market.mjs
```

它直接调用宿主的 `parseMarketIndex`，不是只查 JSON 语法。输出 `ALL PASS` 才算过。

市场索引通常单独提交，提交信息：

```text
chore: refresh X.Y.Z market index
```

## 9. npm

### 9.1 自动路径

`release.yml` 的 `publish` 作业会在有 `NPM_TOKEN` 时自动发两个包。它会先查 registry：

```bash
npm view macro-memory@X.Y.Z version
npm view dsh-macro-memory@X.Y.Z version
```

已存在就跳过，避免 E403。

### 9.2 手动路径

需要手动发时：

```bash
node tools/build-dual.mjs --apply --pack --out "$env:TEMP\macro-memory-dual-X.Y.Z"
npm publish "$env:TEMP\macro-memory-dual-X.Y.Z\macro-memory-X.Y.Z.tgz" --access public
npm publish "$env:TEMP\macro-memory-dual-X.Y.Z\dsh-macro-memory-X.Y.Z.tgz" --access public
```

注意：

- 两个包都要发，不能只发一个。
- `npm publish` 返回 `+ pkg@X.Y.Z` 与 202 只代表“已接收”，版本在 registry 可见通常要等 3–5 分钟。
- 不要因为 `npm view` 暂时看不到就重复 publish；先等，再查。
- 不要把 `NPM_TOKEN` 放进命令行参数或日志；用环境变量或 `.npmrc`。

### 9.3 校验

```bash
npm view macro-memory version
npm view macro-memory dist-tags --json
npm view dsh-macro-memory version
npm view dsh-macro-memory dist-tags --json
```

两个包的 `latest` 都必须是 `X.Y.Z`。

## 10. 发版后总验收

```bash
node tools/check-release.mjs
node bin/macro-memory.mjs doctor
```

`check-release` 检查：

- `package.json` 与 `lib/index.js` 版本一致；
- `CHANGELOG` 有当前版本的里程碑，Release 正文与它一致；
- 本地 tag 存在、是 annotated tag、与远端 tag 指向同一提交，且在 `main` 历史里；
- 远端 tag 与 Release 存在；Release 不是 draft / prerelease；
- 四平台产物与 `SHA256SUMS.txt` 齐全，且都已上传完成（`state=uploaded`、大小非 0）；
- formula 四个 sha 与产物一致；
- npm 两个包的 `latest` 是当前版本。

`doctor` 检查：

- 两棵树/三棵树版本一致；
- 数据目录可读；
- 备份目录状态；
- 没有“入口认 A 版、检索引擎认 B 版”的漂移。

两项都过，发版才算完成。

## 11. 发版记录

在团队记录里写清楚：

```text
版本：X.Y.Z
提交：<sha>
tag：vX.Y.Z
Release：<url>
npm：macro-memory@X.Y.Z / dsh-macro-memory@X.Y.Z
市场索引：<commit>
验收：check-all 123/123 · 6,245 条；check-market ALL PASS；check-release ALL PASS；doctor 全绿
已知问题：<无 / 列表>
```

不要只写“已发”。

## 12. 出问题怎么办

| 问题 | 处理 |
| --- | --- |
| tag 打错版本 | 不发；删除远端 tag 前先确认没人拉过；更稳妥是发下一个补丁版 |
| CI 在某个平台挂 | 修构建脚本，手动 `workflow_dispatch` 验，再重打 tag |
| npm 只发了一个包 | 补发另一个；不要改已发版本号 |
| npm 版本已存在但内容错 | 发补丁版；不要尝试覆盖同版本 |
| formula sha 对不上 | 重新下载当次 `SHA256SUMS.txt`，重跑 `gen-formula --apply`；不要手改 |
| 市场索引 commit 写错 | 改成真实 commit，重跑 `check-market`，单独提交 |
| Release 说明太短 | 用 release id PATCH，不要用 tag 路径 |
| 发完发现严重缺陷 | 先发补丁版；必要时在 README/Release 标注；不要静默 |

## 13. 红线

- 不移动已发布的 tag。
- 不覆盖已发布的 npm 版本。
- 不手抄 sha256。
- 不把 40 个 0 当 commit。
- 不在 `check-all` 红的情况下发版。
- 不在未跑 `check-release` 的情况下说“发完了”。
- 不把 `NPM_TOKEN`、GitHub token 打进日志或命令参数。
