# PLAN-MAC —— 把当前版本（0.19.0）补成 mac 可用

> 目标：参考 `macro memory 0.4mac适配改版`（旧版基座）那次适配，把**同等能力**落进当前版本。
> 只参考它改了什么，不拷它的文件——当前版本的 `serve`、`client`、`bin`、`snapshot` 都已与当时不同。
>
> 不变量（任何一步都不许破）：
> 1. **Windows 行为逐位不变**：所有新代码只在非 win32 分支或显式注入 `platform:'darwin'` 时生效；
> 2. 既有判据一条不掉：改前 `check-all` 基线 95 支 / 5,250 条；改后只许增不许减（本轮收在 96 支 / 5,277 条）；
> 3. 任何一步可单独回滚：每步只碰一份文件清单，回滚 = `git checkout -- <清单>`；
> 4. 不装、不启、不停任何宿主进程；`--install-agent` 只写文件与调系统命令，默认不调用。

---

## 0. 进度（2026-11-29 本机实测）

| 阶段 | 状态 | 证据 |
| --- | --- | --- |
| M1 平台辅助函数 | ✅ 完成 | `probe-mac` M1 九条全过（含阴性对照） |
| M2 UDS 加固 + 客户端回退 | ✅ 完成 | M2 五条；`probe-serve 17/17`、`probe-share 23/23`、`probe-ui 12/12` 无回归 |
| M3 NFD→NFC | ✅ 完成 | M3 四条；`probe-core 30/30` |
| M4 后台常驻 + CLI | ✅ 完成 | M4 六条；`serve --install-agent --dry-run` 真跑一遍确认零写盘、`doctor` 退出码 0 |
| M5 产物链 | ✅ 代码就绪（真机待验） | M5 三条；`node --check` 三份文件通过 |
| M6 文档与记账 | ✅ 完成（2026-11-29） | CHANGELOG / INTERNAL / README / INTRO / PLAN-UNIVERSAL 已改；baselines 收在 **96 支 / 5,277 条**；`verify` + `doctor` 双 ALL PASS；`MAC1–MAC8` 变异全 RED-OK；CI 的 `--only` 名单已带 `probe-mac` |

`probe-mac` 当前 **27 条判据 / 27 PASS**，覆盖 M1–M5，每本账都带一条阴性对照（判据对着故意写坏的样本必须判红）。

---

## 1. 现状（2026-11-29 实测，非推测）

| 能力 | 当前版本 | 证据 |
| --- | --- | --- |
| 平台路径层 | **已有**：`currentPlatform/pathFor/isWindows/platformName/homeFor/defaultDshHome/resolveMacroHome/resolveMemoryHome/hostFacts` | `lib/macro/platform.js`（134 行） |
| Mac 判定与架构 | **缺** `isMac` / `isLinux` / `currentArch` | 同上，全文无 `darwin` 分支 |
| UDS 路径上限 | **缺** `udsMaxPathBytes`（macOS 104 / Linux 108） | `lib/core/serve.js:307-315` 直接 `listen(socketPath)`，不量字节 |
| UDS 权限 | **缺** `chmod 0o600`；关闭时不清空闲连接 | `lib/core/serve.js:353` 只有 `fs.rmSync` |
| 客户端 UDS 优先 | **缺**：`request()` 只按 `info.url` 走 TCP | `lib/core/client.js` 无 `socketPath` 分支 |
| 发现文件写入 | 直接写、非原子、无 `chmod` | `lib/core/client.js:63` |
| NFD→NFC 归一 | **缺**：信任哈希与工作区键都不归一 | `lib/core/trust.js:62`；`lib/core/engine.js:260,318,329,344,356,401` |
| 后台常驻 | **缺** `lib/core/daemon.js`；CLI 注释自认「这一版还没做」 | `bin/macro-memory.mjs:916` |
| `ui --open` | **缺**：没有跨平台打开浏览器的分支 | `bin/macro-memory.mjs:1067` |
| `doctor` mac PATH 提示 | **缺** | `bin/macro-memory.mjs:856` |
| mac SEA 产物 | **缺**：无 `codesign --remove-signature` / `--macho-segment-name NODE_SEA` / 重签 | `tools/build-sea.mjs` |
| SEA 运行垫片 | 临时目录无 uid 隔离；Node 26 内嵌上下文禁 `import(file://)` | `tools/sea-entry.cjs` |
| CI | 无 macos job | `.github/workflows/ci.yml` |
| Homebrew | 版本/摘要为 0.9.2 占位 | `packaging/homebrew/macro-memory.rb` |
| 文档 | `docs/MAC.md` 只写装法与排障 | 全文 156 行，无「常驻 / UDS / NFC」节 |

参考版对应实现（**只读参考，不拷贝**）：
`platform.js:52-110`（7 个函数）、`serve.js:312-330`、`client.js`（UDS 回退）、`trust.js:60-63`、
`engine.js`（5 处 NFC）、`daemon.js`（331 行）、`bin:516-545`（install-agent）、`bin:710-725`（browserOpenSpec）、
`build-sea.mjs`（mac 签名三步）、`sea-entry.cjs`（uid 临时目录 + ESM 垫片）。

---

## 2. 分阶段（每阶段独立可回滚）

### ✅ M1 · 平台辅助函数（纯加法）
- 改：`lib/macro/platform.js`
- 加：`isMac` / `isLinux` / `currentArch` / `udsMaxPathBytes` / `normalizePathNFC` / `browserOpenSpec` / `macGuiPath`
- 验收：`probe-mac.mjs` 断言 ①三平台判定 ②`udsMaxPathBytes('darwin')===104`、`('linux')===108`
  ③`normalizePathNFC('e\u0301')==='é'`（NFD→NFC）④`browserOpenSpec` 三平台命令与参数
  ⑤`macGuiPath('/custom/bin:/opt/homebrew/bin')` 去重、homebrew 在前 ⑥`hostFacts()` 新增 `isMac/isLinux/arch` 且 win32 值不变
- 回滚：`git checkout -- lib/macro/platform.js`

### ✅ M2 · UDS 加固与客户端回退
- 改：`lib/core/serve.js`、`lib/core/client.js`
- 加：`serve.js` 建 UDS 前量 `Buffer.byteLength(candidateSock,'utf8') < udsMaxPathBytes()`，越界就只留 TCP 并在 `serve.json` 里标 `socketSkipped:'too-long'`；`chmod 0o600`；关闭时 `closeIdleConnections/closeAllConnections`；`client.js` 写发现文件改「tmp + rename + 0600」，`request()` 先 UDS 再回退 TCP（回退码表 `ENOENT/ECONNREFUSED/EACCES/ENOTSOCK/EPERM/EINVAL/ENAMETOOLONG`）
- 验收：`probe-mac.mjs` 断言 ①超长 dataDir 时 `socketPath` 为空且 `socketSkipped==='too-long'`（注入 `platform:'darwin'` 推演，不真建）②发现文件写入后权限位在 Unix 上为 0600（Windows 跳过，断言 `mode` 参数已传）③回退码表覆盖 7 个码 ④`socketPath` 存在时优先 UDS
- 回滚：`git checkout -- lib/core/serve.js lib/core/client.js`

### ✅ M3 · NFD→NFC 路径归一
- 改：`lib/core/trust.js`、`lib/core/engine.js`
- 加：`normalizeWorkspacePath` 先 `.normalize('NFC')`；`engine.js` 五处 `path.resolve(cwd)` 外层套 `normalizePathNFC`
- 验收：`probe-mac.mjs` 断言 ①NFD 与 NFC 两种写法算出**同一信任哈希** ②`fileURL('ws','/tmp/e\u0301')` 与 `'/tmp/é'` 落到同一库 ③Windows 反斜杠小写行为不变（回归断言）
- 回滚：`git checkout -- lib/core/trust.js lib/core/engine.js`

### ✅ M4 · 后台常驻 `daemon.js` + CLI 接线
- 新增：`lib/core/daemon.js`（`daemonSpec/installDaemon/uninstallDaemon/daemonStatus`；纯函数可推演三平台）
- 改：`bin/macro-memory.mjs`（`cmdServe` 加 `--install-agent`/`--uninstall-agent`/`--dry-run`；`cmdUninstall --purge` 调 `uninstallDaemon`；`cmdUi` 加 `--open`；`cmdDoctor` 加 macOS PATH 提示）
- 验收：`probe-mac.mjs` 断言 ①`daemonSpec({platform:'darwin'})` 产 `~/Library/LaunchAgents/io.macro-memory.serve.plist`，含 `RunAtLoad/KeepAlive/PATH=macGuiPath` ②`platform:'linux'` 产 `~/.config/systemd/user/macro-memory-serve.service`，`ExecStart` 引号规则正确 ③`platform:'win32'` 产 `.vbs` + `schtasks ONLOGON` ④`installDaemon({dryRun:true})` **不写盘**（跑前后比对目录 mtime/文件数）⑤`uninstallDaemon` 删服务文件但库文件不动 ⑥`--install-agent` 不带 `--dry-run` 时在 Windows 上会被 `MACRO_MEMORY_DAEMON_SKIP_OS=1` 拦住（探针只跑 dry-run / skipOS）
- 回滚：`rm lib/core/daemon.js` + `git checkout -- bin/macro-memory.mjs`

### ✅ M5 · 产物与发布链（代码就绪，真机待验）
- 改：`tools/build-sea.mjs`（mac 目标：注入前 `codesign --remove-signature`、postject 加 `--macho-segment-name NODE_SEA`、注入后 `codesign --force --sign -`）、`tools/sea-entry.cjs`（临时目录带 uid、`_sea_boot.cjs` ESM 垫片）、`.github/workflows/ci.yml`（macos-14 job 跑 `probe-mac` + `probe-sea` dry-run）
- 验收：Windows 上 `node tools/build-sea.mjs --dry-run` 逐行说明不变；`probe-sea` 断言 mac 目标会走三条签名命令（用 `--print-plan` 或纯函数拆出的 `macSignPlan()`）
- 回滚：`git checkout -- tools/build-sea.mjs tools/sea-entry.cjs .github/workflows/ci.yml`

### 🚧 M6 · 文档与记账（进行中）
- 改：`docs/MAC.md`（补「常驻 / UDS / NFC / PATH / ui --open」一节 + 已知限制）、`docs/CHANGELOG.md`、`docs/INTERNAL.md`、`docs/PLAN-UNIVERSAL.md` 的 D3 行、`README.md` 平台段
- 记账：`tools/baselines.json` 只补新支、`tools/manual-tools.mjs` 登记、`tools/check-all.mjs` STEPS、`tools/mutate-probe.mjs` TARGETS（每条新判据至少一条变异）
- 验收：`doctor` ALL PASS、`verify` ALL PASS（MT068 计数同轮更新）、`check-all` 全量绿

---

## 3. 真机待验（本机 Windows 只能证明「推演成立」）

发布前必须在 mac（Apple Silicon 优先）上做完这六条，结果贴回 CHANGELOG：

1. `node tools/probe-mac.mjs` 全绿；
2. `macro-memory serve --install-agent --dry-run` 打印 plist；去掉 `--dry-run` 后 `launchctl print gui/$UID/io.macro-memory.serve` 能看到服务；
3. `serve` 起后 `serve.json` 里 `socketPath` 非空，`curl --unix-socket <sock> http://localhost/state` 有响应；把 dataDir 改到超长路径时 `socketSkipped==='too-long'` 且 TCP 仍可用；
4. Finder 里拖出的 NFD 路径与 `ls` 的 NFC 路径算同一信任记录（`macro-memory trust` 只认一次）；
5. `macro-memory ui --open` 用系统默认浏览器打开面板；
6. `node tools/build-sea.mjs` 产出 darwin 产物后 `codesign -dv --verbose=2 ./macro-memory-darwin-<arch>` 报 `Signature=adhoc`，`./macro-memory-darwin-<arch> --version` 能跑、`mcp` 能被宿主接上（ad-hoc 产物第一次打开可能要右键「打开」）。

## 4. 不做

- 不做公证（notarization）与 Developer ID 签名：需要 Apple 账号与证书，发布链只做 ad-hoc 签名；
- 不改 `PATH` / shell rc / 系统配置；
- 不把 `serve` 做成默认常驻（默认前台，显式才装）；
- 不为 mac 单独维护一份代码分支：同一份源码，平台差异收在 `platform.js` 与 `daemon.js`。
