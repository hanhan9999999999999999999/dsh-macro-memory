# PLAN-SECURITY — 宏记忆的敏感信息防护

> 研究稿。**本文件不改任何代码**，只回答一件事：记忆库里躺着的 API key，到底该不该防、能不能防住。
> 结论集中在 §0，证据在 §1–§3，可执行方案在 §4，验收在 §6，划界在 §7。
> 日期：2026-12-04 ｜ 适用版本：0.9 立项前 ｜ 所有「文件:行号」都在本机仓库里逐行读过。

---

## 0. 一页结论

**一句话**：这个威胁模型里真正有效的只有两层——**读取出口脱敏（L1）** 和 **文件 ACL（L3）**。「加密存储」对「同机同用户的 agent」基本无效，是心理安慰；「写库拦截」在真库敏感数为 0 的现状下是负收益。

### 0.1 哪些是真防护，哪些是安慰剂

| 层 | 实际挡住谁 | 挡不住谁 | 判断 |
|---|---|---|---|
| L1 读取脱敏 | 记忆正文经 `memory_read` / `memory_search` / 星图邻域进入**模型上下文**这条链 | 直接读 `memory.db` 的进程；`memory_admin` 面板/CLI 导出 | **真有效，且是唯一能挡住模型出口的一层** |
| L3 文件 ACL | 别的 Windows 账户（本机就有 `CodexSandboxOnline/Offline`）、Guest、非 Administrator 进程；agent 改/删记忆库 | 同账户的 DSH 宿主、同账户的 `danger-full-access` shell、沙箱内**读**操作 | **真有效，但只对「换账户」有效，不对「同用户」有效** |
| L2 导出脱敏 | 导出文件被拷走后被读 | 直接拷 `memory.db` / 快照 | 有效但窄；且与既有 claim 冲突，建议默认关 |
| L0 入库拦截 | 用户把密钥粘进 `memory_remember` 这一种情况 | 所有其它写入路径（update / 版本分裂 / dream / 回导） | 有价值的部分只是「回执提示」，拦截本身是负收益 |
| L4 存储加密 | **只挡「副本离开本机」**（换机器、别的用户账户、被拷到 U 盘） | 同机同用户的任何进程——因为它有解密所需的同一个 DPAPI 主密钥 / 同一个配置文件 | **心理安慰**，对本威胁模型几乎零收益 |
| L5 读审计 | 事后发现「谁读过」 | 泄露本身；而且审计文件自己是新的明文落点 | 这一轮不做 |

### 0.2 泄露路径按现实概率排序

1. **记忆正文随工具回执进上下文，再随请求发给模型 API。** 这是每天都发生的一条，不是可能性。`memory_read` 把正文原样拼进回执（`lib/macro/defs/read.js:58-62`），`memory_search` 原样透传（`lib/macro/defs/search.js:628`），星图邻域注入也原样拼（`lib/macro/neighbor.js:939-961`）。全链路没有任何脱敏点。
2. **同用户进程直接读明文库。** `memory.db` 是明文 SQLite（`vendor/meow-memory/lib/index.js:452-465`，`content TEXT NOT NULL`，无加密列），落在 `<workspace>/.dsh-meow/memory.db`（`lib/macro/portability.js:78-86`）。DSH 的沙箱是 `CreateRestrictedToken` + `WRITE_RESTRICTED`，**只限制写**（见 §1.1），读侧不设防。
3. **导出文件 / 快照 / 备份被搬走。** 导出写的是扫描前的原文（`lib/macro/portability.js:721-729`，`bin/macro-memory.mjs:758` 传 `r.text`）；快照是整库明文副本（`lib/macro/snapshot.js:113-117`、`:210-211`）。
4. agent 把 secret 写进日志 / git。本仓库 `.gitignore` 有 `.dsh-*`，`.dsh-meow/` 默认不入库；但换一个没有这行的 workspace 就会入库。

### 0.3 最值得做的三件（按性价比排序）

1. **L1 读取脱敏**：一个函数 + 一个收口，`lib/macro/bridge.js:117-129` 是 8 个工具 + 星图工具的唯一公共出口。约 4 小时（含探针）。挡住的是**概率最高的那条**。
2. **L3 ACL 硬化**：`icacls` 两条命令，顺序错了会把子文件 DACL 清空（实测，见 §4.3），所以必须按文档顺序执行并验证。约 1 小时。挡住的是**本机真实存在的另一批账户**。
3. **L0 只回执提示、不落库**（可选）：复用现有 `scanSensitive`，在 `remember` 回执里加一句「命中 N 处，已照原样保存」。约 3 小时。它不减少泄露，只减少「用户不知道」。

### 0.4 明确不要做的三件

1. **DPAPI / SQLCipher / 字段级加密**。解密密钥必须和密文在同一台机器上、同一个用户下；同用户进程能走同一套 API 解密。这不是理论——Chrome 团队当年就是因为这个把 cookie 加密换成了 App-Bound Encryption（§3）。工时 16–40 小时，收益接近 0。
2. **默认开启的写库脱敏**。记忆系统的立身之本是「原话立档」；默认脱敏会让 `probe-verbatim` 变红，并直接打掉 `docs/CLAIMS-MATRIX.md:34` 承诺的「只提示、不改、不拦」以及 `probe-export` 的 E2/E6。
3. **读审计日志**。没有阻止力，还会在 `D:\dsh-home` 里新增一个明文文件记录「哪条记忆被谁读过」——这本身就是情报。要做也要等有多人共用同一 Windows 账户时再说。

### 0.5 三个可核对的数字

- **真库**：2,417 条 / 2,898,955 B，敏感命中 **0 处**（`docs/CHANGELOG.md:1430`、`docs/INTERNAL.md:15838`）。→ 今天上线 L0 检测，拦到的是 0 条，风险全是误报。
- **20 条样本**：现行 4 条规则 TP 5 / FN 7 / FP 0；候选 13 条规则 TP 12 / FN 0 / FP 0（明细见附录 A）。
- **213 个源文件 / 3,185,362 字符**：现行 4 条规则各命中 1 处（全是探针里的假样本），新增 9 条规则 **0 命中**。→ 加规则不会在自家代码里制造噪声。

---

## 1. 威胁模型

先定义资产：**记忆正文**（`memory.db` 的 `content` 列，七层共 2,417 条）、**星图 note**（`nebula.db` 的 `links.note`，自由文本）、**导出文件与快照**、**dream 摘要**（`dream_log.summary`，模型生成，可能引用正文）。

### 1.1 本机环境事实（实测，不是假设）

| 事实 | 证据 |
|---|---|
| 当前会话用户 = `寒木逸冬\administrator`，`BUILTIN\Administrators` 处于 **deny-only**（UAC 过滤令牌） | `whoami /groups` |
| 本机存在组 `CodexSandboxUsers`，成员 `CodexSandboxOffline`、`CodexSandboxOnline`，两者都**不是**管理员 | `Get-LocalGroupMember CodexSandboxUsers` |
| `D:\dsh-home` 与仓库目录的 ACL 都含 `Authenticated Users:(I)(M)`、`Users:(I)(RX)` | `icacls` |
| DSH 沙箱用受限令牌，不用换账户 | asar 里 `CreateRestrictedToken` 命中，`CodexSandbox*` 全 miss |
| 沙箱只限制**写** | 沙箱包 `README.md`：「confines child-process writes and deletes…」「WRITE_RESTRICTED intersects write accesses only, so pair this backend with a read-side policy or an AppContainer capability token for stronger confinement」；`src/token.ts:182-215` 的降权注释同义 |
| 宏记忆 DB 路径 | `lib/macro/portability.js:78-86` → `<workspace>/.dsh-meow/memory.db`；`vendor/meow-memory/lib/index.js:469-470` 同 |
| 星图 DB 路径 | `lib/macro/portability.js:89-92` → `<DSH_HOME>/memory-nebula/nebula.db` |

**这句话要单独说清楚**：因为 `WRITE_RESTRICTED` 只对写访问做「限制 SID 二次检查」，读访问仍然用普通令牌（含用户 SID）。所以**把 `memory.db` 的 ACL 收紧到只剩 `Administrator`，对本机 DSH agent 的读操作没有任何影响**——沙箱里的 `type memory.db`、`grep`、node 读文件，照样出明文。ACL 挡的是别的账户，不是自己。

### 1.2 攻击面清单（狠版，不礼貌）

| # | 攻击面 | 谁能做到 | 需要什么 | 现实吗 | 今天挡不挡 |
|---|---|---|---|---|---|
| A1 | 同用户 agent 的 shell 扫盘 | 任何能跑工具调用的 agent（含本插件自己） | 一次 `Get-Content` / `grep`；沙箱不限读 | **现实，且今天就能做** | **不挡**（ACL 对同用户读无效） |
| A2 | `danger-full-access` 会话 | 同上，无沙箱 | 同上 | **现实** | **不挡** |
| A3 | 同用户任意原生进程（别的 CLI、脚本、插件外挂） | 本机任何以 Administrator 跑的进程 | 无 | **现实** | **不挡** |
| A4 | 别的 Windows 账户（`CodexSandboxOnline/Offline`、Guest） | 本机其他账户；这俩账户是 Codex CLI 的沙箱身份 | 当前 ACL 授了 `Authenticated Users:(I)(M)`，**读+写都行** | **现实**（Codex 在这台机上跑过） | **不挡，但 L3 能挡** |
| A5 | DSH 宿主自身 / 插件之间 | 插件与宿主同进程 | 无隔离 | 现实 | **不挡**，也不打算挡（见 §7） |
| A6 | 模型 API 出口 | 每轮对话 | 记忆被检索进上下文 | **每天发生** | **不挡**（L1 能挡） |
| A7 | 日志文件 | 读日志的人/进程 | DSH 宿主日志未逐行核（待确认）；本插件 `macroHome()` 下 `cost.jsonl` / `pending-links.jsonl` 不含正文（`lib/macro/store.js:34-41`） | 中 | 部分 |
| A8 | git 提交 | 任何 `git add .` | 本仓库 `.gitignore` 有 `.dsh-*`；别的 workspace 未必 | 中 | 靠约定 |
| A9 | 导出 / 快照 / 备份 | 拿到文件的人 | 导出原文（`portability.js:721-729`）、快照整库（`snapshot.js:210-211`） | **现实** | **不挡**（L2 只挡导出那一半） |
| A10 | 星图 note | 任何读 `nebula.db` 的人 | `SELECT note FROM links`（`portability.js:152-181`） | 中 | 不挡 |
| A11 | dream 摘要 | 任何读 `dream_log` 的人 | `INSERT INTO dream_log (run_at, summary, changes, note)`（`vendor/meow-memory/lib/index.js:946`），`summary` 由模型写 | 低–中 | 不挡 |
| A12 | 记忆进上下文后被 agent **转发**出去（发到外部 API、写进 ticket、贴进 commit message） | 拥有「读记忆 + 联网」两种能力的 agent | 一次工具调用 | **现实**（lethal trifecta） | 不挡；L1 能减少原料 |

### 1.3 三条最该被正视的

**A6（模型出口）比 A1（扫盘）更值得做。** 扫盘需要 agent 主动去读一个它平时不读的文件；而记忆正文是**每轮自动**进上下文的：`memory_read` 全量拼（`read.js:58-62`）、`memory_search` 按 `content_max` 截 300 字（`vendor/meow-memory/lib/index.js:10482`）、注入块按预算拼（`neighbor.js:939-961` → `nebula_recall`）。一条 300 字的记忆里如果 key 在第 50 字，它每次都出境。

**A4 是这台机器上唯一「换个账户就能读」的真实洞。** `CodexSandboxOnline/Offline` 不是管理员，但当前 `D:\dsh-home` 授了 `Authenticated Users:(I)(M)`——它们能读也能改。这不是假想：这两个账户就是 Codex CLI 的沙箱身份，本机装过、用过。

**A5 无解，别装样子。** 插件跑在宿主进程里，任何插件都能 `Meow.getDb()` 拿句柄。所谓「插件间隔离」在当前架构下不存在；写进方案只会变成一句空话。

---

## 2. 现状盘点

### 2.1 现有能力（全部已读）

| 位置 | 内容 |
|---|---|
| `lib/macro/portability.js:56-61` | `SECRET_PATTERNS`：`openai-key` `/\bsk-[A-Za-z0-9_-]{20,}\b/g`、`aws-key-id` `/\bAKIA[0-9A-Z]{16}\b/g`、`github-token` `/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g`、`private-key` `/-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/g` |
| `lib/macro/portability.js:62-63` | `CARD_RE` 15–18 位 + `luhnOk`（`:355-370`）+ `cardIinOk`（`:340-352`）；`CN_ID_RE` 18 位 + `cnIdOk`（`:373-385`，GB 11643 校验位 + 生日 1900–2099） |
| `lib/macro/portability.js:398-425` | `scanSensitive(text)`：逐行、逐 pattern、命中返回 `{line, kind, sample}`，`mask()`（`:388-392`）留前 6 后 2 |
| `lib/macro/portability.js:428-436` | `sensitiveReport(hits, totalLines)`：最多列 12 处，口径「只提示，不改内容」 |
| 唯一调用点 | `exportMemories()` `:693-718` → `:703 const hits = scanSensitive(text)`；`writeExportFile()` `:721-729` 写 **未脱敏** 原文 |
| CLI | `bin/macro-memory.mjs:724` 注释「③ 敏感信息只提示，不改正文、不阻断导出」；`:758` 写文件；`:766` 打报告；`:769-782` `--json` 把命中数组整段吐出 |
| 导入 | `importJsonl()` `:546`、`parseJsonl()` `:450-510`、`store.insert(insertRowOf(e))` `:606`——**完全不扫描** |

也就是说：**这套东西是「出口提示器」，不是防线。** 它只在「用户手动导出」这一个动作上说一句话，而且说完还是把原文写进文件。

### 2.2 抓得到 / 抓不到

| 形态 | 示例（假值） | 现在 | 说明 |
|---|---|---|---|
| OpenAI | `sk-proj-AbCdEf0123456789AbCdEf0123456789` | ✅ | 现行规则 |
| OpenAI 新版前缀 | `sk-ant-api03-xxxxxxxxxxxxxxxxxxxxxxxx` | ⚠️ | 被 `sk-` 抓到，但**报成 `openai-key`**，类型错 |
| Anthropic | `sk-ant-api03-…` | ✅（名义） | 同上，实际靠 `sk-` 兜底 |
| AWS AK | `AKIAIOSFODNN7EXAMPLE` | ✅ | 现行规则 |
| AWS Secret | `wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY` | ❌ | 40 位 base64，无前缀 |
| GitHub | `ghp_16C7e42F292c6912E7710c838347Ae178B4a` | ✅ | 现行规则 |
| Stripe | `sk_live_<24 位字母数字>` | ❌ | `sk_live_` 不匹配 `sk-` |
| Slack | `xoxb-<数字>-<数字>-<24 位字母数字>` | ❌ | 无规则 |
| Google API | `AIzaSyD-1a2B3c4D5e6F7g8H9i0J1k2L3m4N5o6P` | ❌ | 无规则 |
| HuggingFace | `hf_AbCdEfGhIjKlMnOpQrStUvWxYz012345` | ❌ | 无规则 |
| Azure SAS / AccountKey | `AccountKey=AbCd…==`、`sig=…%3D` | ❌ | 无规则 |
| JWT | `eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc123` | ❌ | 无规则 |
| Bearer 头 | `Authorization: Bearer AbCdEf…` | ❌ | 无规则 |
| DB 连接串 | `postgres://user:p4ssw0rd@db:5432/app` | ❌ | 无规则 |
| 私钥块 | `-----BEGIN RSA PRIVATE KEY-----` | ✅ | 现行规则 |
| 通用高熵串 | 32 位随机 hex/base64 | ❌ | 没有熵检测 |
| 卡号 / 身份证 | `4111 1111 1111 1111` / 18 位 | ✅ | 现行规则（过校验位） |

**为什么加规则是安全的**：本机 213 个源文件、3,185,362 字符里，新增 9 条规则命中 0 次；现有 4 条各命中 1 次，全是 `tools/probe-export.mjs` 里的假样本。加规则的真实成本不在召回，在**误报**——而误报的历史已经有过一次：`docs/CHANGELOG.md:1430` 记着「曾因时间戳串过 Luhn 报 1 处假阳，修法是卡号必须同时过 Luhn + IIN 前缀…修后真库 0 处」。`docs/INTERNAL.md:15815` 说得更直白：「敏感扫描的难点是『不乱报』，不是『能报』」。

### 2.3 缺口

1. 类型覆盖不全（上表 9 类）。
2. **没有读取侧**：`read` / `search` / `nebula_recall` / 注入四条出口全裸。
3. 导入不扫描（`portability.js:546-634`），回导可以带入任意内容。
4. 没有熵兜底，也没有「形态不确定但可疑」的中间态（只能二值：命中/不命中）。
5. 报告里 `sample` 是掩码（`mask()` 留前 6 后 2），但 `--json` 会把它整段吐给调用方——这不是错，但意味着「报告本身携带密钥前缀」。

---

## 3. 业界对照表

| 来源 | 它解决什么 | 它防的是谁 | 搬到我们这里行不行 | 为什么 |
|---|---|---|---|---|
| Windows DPAPI（[MSDN](https://learn.microsoft.com/en-us/windows/win32/seccrypto/example-c-program-using-cryptprotectdata)） | 用用户/机器主密钥加密小块数据 | **别的用户**、冷启动、偷硬盘 | ❌ | 同用户任何进程都能调 `CryptUnprotectData` 解密 |
| Chrome App-Bound Encryption（[研究](https://github.com/rviach/Chrome-App-Bound-Encryption-Decryption/blob/main/docs/RESEARCH.md)） | 把 cookie 密钥绑到「哪个应用」而不是「哪个用户」 | **同用户的恶意程序** | ❌（成本） | 需要 OS 级 app identity/COM 校验；DSH 没有，且 Chrome 团队自己承认 DPAPI 防不住同用户 |
| DPAPI 的边界（[The Hacker News](https://thehackernews.com/2024/08/google-chrome-adds-app-bound-encryption.html)、[Devoteam](https://www.devoteam.com/expert-view/contournement-du-chiffrement-app-bound-sur-google-chrome-sans-droits-administrateurs/)） | 明确「DPAPI protects between users, not between processes of the same user」 | —— | 作为**否定证据** | 这句就是我们不做 L4 的直接依据 |
| macOS Keychain（[Apple](https://support.apple.com/guide/security/secb0694df1a/web)） | 按 app 的 access-group / entitlement 授权 | 别的 app（**前提是调用方声明了 ACL**） | ❌ | 我们没有 entitlement 概念 |
| **反面案例**：Claude Code 用 `security add-generic-password` 未设 `-T`（[issue #103019](https://github.com/anthropics/claude-code/issues/103019)） | 号称存进 keychain | 实际：任何同用户进程 `security find-generic-password -w` 就读出 | ❌ | 「用了系统密钥库」≠「设了访问控制」；默认参数就是全开 |
| Linux Secret Service / gnome-keyring（[Arch Wiki](https://wiki.archlinux.org/title/GNOME/Keyring)） | 会话内密钥服务 | 锁屏前任何同会话应用 | ❌ | Arch Wiki 原话：Any application can easily read any secret if the keyring is unlocked |
| AI 编码助手明文落盘（[Netwrix](https://netwrix.com/en/resources/blog/ai-coding-assistant-credential-storage-risks/)） | —— | —— | 作为**警示** | 多款工具把凭据以明文 JSON 存在 home 下可预测路径；WSL 下继承 0777 |
| Gitleaks（[config](https://pkg.go.dev/github.com/zricethezav/gitleaks/v8/config)） | 正则 + allowlist + stopwords | 已提交/待提交的 secret | ✅（规则形态） | allowlist 与「example/dummy」白名单是我们最该抄的部分 |
| 边界变异研究（[arXiv 2609.02983](https://arxiv.org/abs/2609.02983)） | 正则扫描器的系统性漏检 | —— | ✅（方法论） | 主对象十种上下文检出率 ≥0.9976，但**凭据以连字符结尾时崩到 0.5233**；Gitleaks 有硬编码终止符白名单导致整类漏检 |
| TruffleHog（[验证](https://trufflesecurity.com/blog/how-trufflehog-verifies-secrets)） | 真发请求验证凭据是否有效 | 降低误报 | ⚠️ 部分 | 它能把「疑似」变「确认」，但要把 secret 发给出题方 API——对本地记忆库不可接受 |
| detect-secrets（[FAQ](https://raw.githubusercontent.com/IBM/detect-secrets/master/docs/developer-tool-faq.md)） | 多插件 + baseline | 误报治理 | ✅（baseline 思路） | 熵插件对 UUID/hash 误报，靠 baseline 人工审计收敛 |
| GitHub push protection（[docs](https://docs.github.com/zh/code-security/concepts/secret-security/push-protection)） | 推送前拦截 | **provider 可识别的结构化机密** | ✅（分层思路） | 只拦有格式的；普通密码、内部格式拦不住 |
| GitGuardian / Snyk 数据（[2025](https://blog.gitguardian.com/the-state-of-secrets-sprawl-2025/)、[2026](https://snyk.io/articles/state-of-secrets/)） | 规模 | —— | 参考 | 2024 年 2,377 万条新泄露（+25%），2025 年 2,865 万条（+34%）；4.6% 公开仓库含 secret |
| OWASP LLM Top 10（[LLM02](https://genai.owasp.org/llmrisk2023-24/llm06-sensitive-information-disclosure/)） | 敏感信息泄露从 LLM06 升到 **LLM02** | —— | 参考 | 「模型上下文里的敏感信息」被列为最常见真实事件类型之一 |
| Lethal trifecta（[Willison](https://simonwillison.net/2025/Jun/16/the-lethal-trifecta/)） | 私有数据 + 不可信内容 + 对外通信 = 可 exfil | —— | ✅（设计原则） | 唯一稳的解法是砍掉一条腿；我们能砍的是「私有数据裸奔」这条 |
| mem0（[安全实践](https://mem0.ai/blog/ai-memory-security-best-practices)） | 抽取阶段 `excludes` + 按 user_id 分区 | 跨用户串数据 | ⚠️ 部分 | 我们是单用户，分区无意义；`excludes` 的思路可用（入库前过滤） |
| Zep（[content policies](https://help.getzep.com/content-policies)） | 入库前按类别 drop | —— | ✅（思路） | 并且明确「记忆是不可信用户数据」——这条我们该写进注入指南 |
| Letta / MemGPT（[invisible blocks](https://theneuralbase.com/letta/learn/beginner/block-visibility-in-context-window/)） | 模型看不见的块 | 模型 | ⚠️ | 「模型看不见 ≠ 读不到」：仍可通过 API 读写，官方建议敏感内容仍需静态加密 |
| OpenAI（[数据控制](https://developers.openai.com/zh-Hans/api/docs/guides/your-data)） | 滥用监测日志最长 30 天；可申请 ZDR | —— | 参考 | 出口侧的保留策略在供应商手里，我们只能减少送出去的量 |
| Anthropic（[保留策略](https://platform.claude.com/docs/zh-CN/manage-claude/api-and-data-retention)） | 默认不训练；提供 ZDR 变体 | —— | 参考 | 同上 |

---

## 4. 方案分层

每层都写四件事：**改哪里 / 加什么 / 怎么验证 / 挡不住什么**，末尾给工时与建议。

### 4.0 通用件：一个检测器（L0/L1/L2 共用）

- **落点**：新文件 `lib/macro/redact.js`（本轮不建，只写方案）。不改 `portability.js` 的现有 `SECRET_PATTERNS`，因为 `probe-export` 的 E2 断言「命中条数就是 6 条敏感样本」——往同一数组里加规则会让 60 条样本的命中数变化，直接打红。**新规则放新数组，两条路各自演进。**
- **加什么**：13 条规则 + 一个「只在确认形态上打码」的 `redactText()`（PoC 见附录 B）。9 条新增规则已在 213 文件语料上验证 0 命中。
- **验证**：附录 A 的 20 条样本 → TP 12 / FN 0 / FP 0；语料误报 ≤ 2 处/3.18M 字符。
- **挡不住**：无前缀的高熵串（40 位 AWS secret）、被截断的 key、非英文编码（base64 后的 key）。

### 4.1 L0 入库检测

**落点（必须全覆盖，只挂一处等于没挂）**：

| 路径 | 位置 | 现状 |
|---|---|---|
| `memory_remember` | `lib/macro/defs/remember.js`（拿到新 id 之后、取代处理之前） | **已接（0.38.0）** |
| `memory_update` 改正文 | `lib/macro/defs/update.js`（最终拼回执之前） | **已接（0.38.0）** |
| 版本分裂另插一条 | `vendor/meow-memory/lib/index.js:9868`（`versionSplitUpdate` → `db.insert`） | **已覆盖**：只在 `updateTool` 里被调用，`memory_update` 那条已接；R43 钉住「一处定义 + 一处调用」 |
| dream / migration 批量 | `vendor/meow-memory/lib/index.js:13312`（`insertMany`） | **已覆盖**：唯一调用方是 `migrateLegacy`（搬本机既有 `PROJECT.md`，内容本就在盘上）；R43 同钉 |
| 导出回导 | `lib/macro/portability.js`（`importJsonl` → `store.insert`） | **已接（0.38.1）**：事务提交后用 `importSecretNote` 扫「真写进去的那批」 |

**三种策略的代价**：

| 策略 | 做法 | 代价 | 适用 |
|---|---|---|---|
| 拒绝 | 命中就不写，回执说「第 2 行像 `sk-` 密钥，没存」 | 用户粘日志/配置片段时记忆直接失效；`memory_remember` 的「原话」价值被砍 | 只适合 strict 模式，默认不开 |
| 脱敏后存 | 把 `sk-proj-AbCd…wxyz` 存成 `sk-…[redacted:openai]` | `probe-verbatim`（逐字原话）会红；打码后**永远无法还原**；用户以后 recall 不到原值 | 只对 4 类形态确定的高危（私钥块、`sk-ant-`、`ghp_`、`AKIA`），且用户显式选择 |
| 原样存 + 打标 | content 不动，回执加一句 + 记 `macroHome()/secret-hits.jsonl`（只记 `{ts, id, kind, line}`，**不记正文**） | 无 | **推荐** |

**为什么不把标记落进表里**：七层表结构（`vendor/meow-memory/lib/index.js:452-465`）没有 `flags` 列，加列要迁移 2,417 条 + 改 `COMMON_COLS` + 改所有 SELECT——为一个「提示」付这个代价不值。写 sidecar jsonl 就够。

**已落地（0.38.0 → 0.38.1 补齐）**：`memory_remember` 与 `memory_update` 在 0.38.0 接上（`lib/macro/secret.js` + `scanSecrets`，正文原样、回执一句、账本一行），`importJsonl` 在 0.38.1 接上（`importSecretNote`，整批一行汇总、逐条写账）。`vendor` 的版本分裂与 `insertMany` 两条**不在 vendor 里再挂一次**：前者只经 `updateTool`（已被 `memory_update` 覆盖），后者只被 `migrateLegacy` 调用（搬的是本机既有文件）；另抄一张规则表等于养第二份会漂的名单，且热载副本里跨包相对路径 404。`probe-redact` 的 R43 把「这两条只有一处定义 + 一处调用」钉成判据，多一个调用方就红。账本落在**工作区**的 `.dsh-meow/secret-hits.jsonl`（与 `memory.db` 同处，没有库就不建文件），不是本节原先写的 `macroHome()`：账要跟着数据走，否则一个工作区的命中会被另一个工作区的体检当成自己的。
**验证**：S1（20 条样本）+ 真库回归（`bin/macro-memory.mjs stats` 前后条数不变）。
**挡不住**：agent 明知故犯地写；直接 INSERT；以及**已经存在的**历史条目。
**工时**：只做回执提示 3h；打标落库 10h；脱敏存储 6h + 改 3 处 probe/claim。
**建议**：本轮只做「回执提示」。

### 4.2 L1 读取脱敏（核心）

**改哪里**：`lib/macro/bridge.js:117-129` 的 `call()` 是 8 个宏工具 + 星图工具的唯一公共出口：

```js
// lib/macro/bridge.js:117-129（现状）
const value = await entry.def.execute(args, exec)
const rendered = renderToolText(entry.def, args, value)   // lib/macro/render.js:15-34
const decorate = CONTENT_TOOLS.has(name) ? (t) => hints(t, ...) : (t) => brandText(t, ...)
return { entry, def, value, text: decorate(rendered) }
```

**加什么**：在 `decorate(rendered)` 之后套一层 `maybeRedact(name, text)`，生效名单 = `CONTENT_TOOLS`（`bridge.js:35-45`，含 `memory_search`/`memory_read`）+ `nebula_recall`（`lib/macro/neighbor.js:457`，注入走的就是它）+ `nebula_bridge`。配置三档：`off`（默认）/ `mark`（只换成 `sk-…abcd`）/ `mask`（连前缀都去）。

打码形态（要保留「这是哪一类、末尾 4 位是谁」）：

```
sk-proj-AbCdEf0123456789AbCdEf0123456789  →  sk-…[redacted:openai:6789]
ghp_16C7e42F292c6912E7710c838347Ae178B4a  →  ghp_…[redacted:github:a78B4a]   ← 只留 6 位
postgres://user:p4ssw0rd@db:5432/app       →  postgres://user:[redacted:password]@db:5432/app
Authorization: Bearer eyJhbGciOi…          →  Authorization: Bearer [redacted:bearer]
```

**为什么这一层最值**：`memory_read` 把正文全量拼进回执（`read.js:58-62`），`memory_search` 按 300 字截断透传（`search.js:628` + `vendor:10482`），注入块由 `nebula_recall` 的文本再切（`neighbor.js:939-961`）——三条路都在 `bridge.call` 上过。**一个函数覆盖三条出口**，这是整个仓库里唯一这样的收口。

**怎么验证**：S2——12 条含密样本分别走 `memory_read` / `memory_search` / 注入，检查回执里**完整密钥串**出现次数 = 0；同时检查 8 条不含密样本的回执与改动前**逐字节相同**（否则 `probe-recall` / `probe-tools` 会红）。

**挡不住什么**：

- 直接 `SELECT content FROM memory` 的进程（`bridge` 之外）。
- `memory_admin` 的导出条目：它走 `bin/macro-memory.mjs` 的 `cmdExport`，不过 `bridge`。
- 用户自己把 key 贴进 prompt——那是输入侧，不归这层管。
- 已经进过上下文的 key：脱敏只影响**下一次**读取。

**工时**：4h（含 `maybeRedact` + 3 条探针 + 注入指南一句「记忆正文可能已脱敏，不要尝试还原」写进 `lib/macro/prompt.js:26-36` 的 `GUIDE_TEXT`）。
**风险**：中低。唯一会红的是文本级断言；默认 `off` 就没有回归。

### 4.3 L3 文件层 ACL

**目标**：`memory.db`、`memory.db-wal`、`memory.db-shm`、`snapshots/`、`nebula.db` —— 只授 `Administrator` 与 `SYSTEM`，去掉 `Authenticated Users` / `Users` / `Everyone` 的继承。

**命令（顺序敏感，实测过）**：

```powershell
# 1) 先给「整棵树」显式授权（/T 会写到每个子对象上）
icacls "D:\dsh-home\memory-nebula" /grant:r "Administrator:(OI)(CI)F" "SYSTEM:(OI)(CI)F" /T

# 2) 再在根上去掉继承（只作用于根，子对象保留上一步的显式 ACE）
icacls "D:\dsh-home\memory-nebula" /inheritance:r
```

**反例（实测，必须写进 runbook）**：把两步写进一条命令、且 `/inheritance:r` 在前——

```powershell
icacls <dir> /inheritance:r /grant:r "Administrator:(OI)(CI)F" /T   # ✗
```

结果是子文件 DACL 变成**空**：`icacls` 只打印路径、看不到任何 ACE，连 Administrator 自己写入都报「访问被拒绝」。我在这台机器上用临时目录复现过两次（A 变体失败、B 变体成功），不是理论风险。**执行前先 `icacls "<dir>" /save acl-backup.txt /T`。**

**验证**：

```powershell
icacls "D:\dsh-home\memory-nebula" /T | Select-String -Pattern 'Authenticated Users|Everyone|BUILTIN\\Users'   # 必须无输出
node bin/macro-memory.mjs stats        # 宿主仍能读
# 触发一次写入，确认新建的 memory.db-wal 也继承到同样的两条 ACE
```

**挡不住什么（关键）**：

- **同用户读**：`WRITE_RESTRICTED` 只检查写，读用普通令牌 → 沙箱里的 agent 照样 `type memory.db`。这一层**不减 A1/A2/A3 的风险**。
- 宿主自己（它就是 `Administrator`）。
- 已导出/已拷贝出去的文件。

**挡住什么**：`CodexSandboxOnline/Offline`（另一个账户，今天能读能写，因为 `D:\dsh-home` 授了 `Authenticated Users:(I)(M)`）、Guest、以及任何非 Administrator 的本地进程。这是本机唯一真实存在的「换账户」洞。
**工时**：0.5h/目录 + 0.5h 验收；风险低（有 `/save` 备份）；**建议本轮做**。

### 4.4 L4 存储加密（诚实评估）

| 做法 | 密钥在哪 | 挡住谁 | 对本威胁模型 |
|---|---|---|---|
| DPAPI 字段级（`CryptProtectData` user scope） | 用户主密钥（Windows 管理） | 别的用户、冷启动、硬盘被拔 | **0 收益**：同用户进程调同一 API 解密；而且它挡的「别的用户」L3 已经用 1/80 的成本挡了 |
| SQLCipher 整库 | 配置文件里的 passphrase（或 DPAPI 包一层） | 离线取证 | **负收益**：`node:sqlite` 不支持 SQLCipher，要换 `better-sqlite3`（原生模块）→ 打包、CI、三平台全变；工时 40h+ |
| 字段级 AES + 宿主内存持钥 | 只在进程内存 | 重启前的同用户进程（**如果**它没有 `SeDebugPrivilege`） | 重启后必须落盘取钥 → 回到 DPAPI 可解。且加密后 `memory_search` 要在 JS 侧对每条解密（检索是 `vendor:6328 function search(query, docs, opts)` 对 `content` 做 NFKC 子串打分，`vendor:5165` 拼 haystack），2,417 条每次查询全解 |

**结论**：**不建议这一轮做，也不建议以后在没有新前提时做。** 唯一会让它变得有意义的场景：记忆库要跨机器同步/上云，或者 DSH 改成「服务账户跑宿主、管理员日常账户读不到」的多用户部署。那时候要做的也不是 DPAPI，而是「密钥不进同一台机器」（例如用户口令派生 + 只在会话内驻留）。
**工时**：DPAPI 16h / SQLCipher 40h+；**风险**：高（打碎检索、打包、探针）。

### 4.5 L5 读审计

**记在哪**：`macroHome()/audit.jsonl`（`lib/macro/store.js:29-41` 已有同类 sidecar 的模式：`cost.jsonl`、`pending-links.jsonl`）。
**记什么**：只记 `{ts, tool, id, kinds, count}`，**绝不记正文、不记 sample**。
**为什么不做**：无阻止力；它自己就是 `D:\dsh-home` 下一个明文文件，记录「哪条记忆含密钥、id 是多少」——对扫盘的 agent 来说等于给了一张藏宝图。要做也得先把 L3 做完。
**工时**：6h；**建议**：不做。

---

## 5. 与现有约束的冲突

| 冲突 | 具体表现 | 取舍建议 |
|---|---|---|
| 记忆靠「原话」立身 vs 入库脱敏 | `probe-verbatim` 断言逐字一致；`memory_remember` 的卖点是「用户的措辞要保留」 | **存储保持原样**，只在读取/导出时脱敏。用户要的是「能 recall 到原话」，不是「库里没有 key」 |
| 导出「只提示不改」是已承诺 claim | `docs/CLAIMS-MATRIX.md:34`、`probe-export` E2（`/只提示/`）与 E6（回导逐字节相同）、`bin/macro-memory.mjs:724` 注释 | L2 做成**参数**（默认 false），并新增 E10 覆盖 `--redact`；**不改默认行为**，否则要同时改 claim、CHANGELOG、INTERNAL 三处叙事 |
| 检索靠明文 content | `vendor:6328 search()` 对 `content` 做 NFKC 子串打分，没有 FTS5 虚表；加密后每次查询要全量解密 | 不要加密 content。要降低暴露就做 L1（出口），不要动存储形态 |
| 注入块有字符预算 | `neighbor.js:922-931` 按 `turnMax` 切块；打码后长度变化会改变预算分布 | 打码用**等长替换**（`sk-…[redacted]` 长度接近原串）或先打码后计费；用 S6 验证注入字符数漂移 <5% |
| 「记住用户说的一切」 vs 「别记密钥」 | 用户可能就是想记一条 `export OPENAI_API_KEY=...` 的笔记 | 默认只提示不拦；给 `strict` 开关，让用户自己选。**默认值必须是「不破坏记忆」那一侧** |
| 探针文本级断言 | `probe-recall` / `probe-tools` 对回执做包含/相等断言 | L1 默认 `off`；开启时用独立 fixture 走 `mark` 档，跑 S2 而不是改老探针 |

---

## 6. 判据与验收

### 6.1 检测器（S1）

| 指标 | 基线（实测） | 目标 |
|---|---|---|
| 20 条样本召回 | 现行 5/12（41.7%） | 候选规则 **12/12** |
| 20 条样本误报 | 0/8 | **0/8**（不许为了召回牺牲这条） |
| 213 文件语料误报 | 4 处（全是探针假样本） | **≤ 2 处**，且必须人工确认都是假样本 |
| 真库回归 | 0 处（`docs/CHANGELOG.md:1430`） | **仍为 0 处**；出现任何一处必须先证明不是误报 |

样本集固定为附录 A 那 20 条，落成一个 fixture（未来 `tools/probe-security.mjs`，本轮不建）。

### 6.2 读取侧暴露率（S2）

- 定义：**完整密钥串**在回执里出现的条数 / 含密样本条数。
- 基线：按代码路径推断 `memory_read` = 12/12（不截断，`read.js:58-62`），`memory_search` ≤ 12/12（`content_max=300` 会挡住深埋的 key），注入 ≈ 12/12。**这三条基线尚未端到端实测**，S2 的第一步就是把它量出来并写进探针输出。
- 目标：`mark` 档下三条路径均 **0/12**；`off` 档与改动前逐字节相同。

### 6.3 导出（S3）

- 默认路径：`tools/probe-export.mjs` **31/31 保持绿**（`docs/CHANGELOG.md:1438` 的记录值），E6 仍然「回导逐字节相同」。
- 可选路径：`--redact` 下新增 E10——导出文件里不含完整密钥串、报告首行含「已脱敏」、`--json` 的 `sensitive` 数组仍可读。

### 6.4 文件层（S4）

1. `icacls /T` 输出里没有 `Authenticated Users|Everyone|BUILTIN\Users`。
2. `node bin/macro-memory.mjs stats` 仍能读（宿主不受影响）。
3. 新建的 `-wal` / `-shm` 继承到同样两条 ACE。
4. **反向验证（人工）**：以 `CodexSandboxOnline` 身份读 `memory.db` 应被拒。这台机器上该账户没有可用密码，脚本化验证要么请主人提供凭据，要么用一次性计划任务；**做不到就如实记为「未验证」**，不要拿 `runas /trustlevel` 冒充（那不是换账户）。

### 6.5 必须继续绿的现有探针

- `tools/probe-export.mjs`（导出/导入/敏感扫描，31/31）
- `tools/probe-recall.mjs`（检索回执）
- `tools/probe-verbatim.mjs`（原话逐字）
- `tools/probe-injectlog.mjs`（注入账）
- `tools/probe-tools.mjs`（工具装配与回执文本）
- `tools/probe-supersede.mjs`（取代链）

任何一条变红都说明改动越界了——尤其是 L0 若默认开启，`probe-verbatim` 必红。

---

## 7. 不做什么

| 不做 | 理由 | 什么条件下它会变得有意义 |
|---|---|---|
| DPAPI / SQLCipher / 字段级加密 | 密钥与密文同机同用户；同用户进程可解。见 §4.4 | 记忆库要跨机器同步/上云；或 DSH 改成多用户 + 服务账户部署 |
| 默认开启的写库脱敏 | 破坏「原话立档」，打红 `probe-verbatim` 与 `CLAIMS-MATRIX.md:34` | 真库检测到 ≥1 条**真实**密钥，且用户明确选择 `strict` |
| 读审计日志 | 无阻止力，且自己变成新的明文落点（藏宝图） | 多人共用同一 Windows 账户；或需要事后取证且已有 L3 |
| 插件间隔离 / 宿主内沙箱 | 插件即宿主进程，`Meow.getDb()` 人人可用 | DSH 提供插件进程隔离 + 读侧策略（那时 ACL 才有意义） |
| TruffleHog 式「真实验证」 | 要把密钥发给出题方 API——把泄露面从本机扩大到网络 | 只对**用户显式提供**的候选 key 做一次性校验，且不回写记忆 |
| 把 `memory.db` 从 workspace 挪到 `DSH_HOME` | 会改导出/导入语义与现有探针路径，收益只是「少一个 workspace 副本」 | 单独立项，和本方案解耦 |

**一句话总结**：这个功能不是「不太必要」，是**大部分没必要**。真正必要的只有两件——读取出口别把 key 原样递给模型，文件 ACL 别让另一个账户随便读。剩下的（加密、写库拦截、审计）在这个威胁模型里要么是安慰剂，要么是负收益。

---

## 附录 A：20 条样本（12 含密 / 8 对照）

| # | 文本（假值） | 期望 | 现行 | 候选 |
|---|---|---|---|---|
| 1 | `key 是 sk-proj-AbCdEf0123456789AbCdEf0123456789` | openai | ✅ | ✅ |
| 2 | `ANTHROPIC_API_KEY=sk-ant-api03-XyZ0123456789AbCdEfGh` | anthropic | ⚠️（报成 openai） | ✅ |
| 3 | `AKIAIOSFODNN7EXAMPLE` | aws | ✅ | ✅ |
| 4 | `aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY` | aws-secret | ❌ | ⚠️（靠 40 位 base64 规则，易误报，默认关） |
| 5 | `token: ghp_16C7e42F292c6912E7710c838347Ae178B4a` | github | ✅ | ✅ |
| 6 | `STRIPE=sk_live_<24 位字母数字>` | stripe | ❌ | ✅ |
| 7 | `SLACK=xoxb-<数字>-<数字>-<24 位字母数字>` | slack | ❌ | ✅ |
| 8 | `AIzaSyD-1a2B3c4D5e6F7g8H9i0J1k2L3m4N5o6P` | google | ❌ | ✅ |
| 9 | `HF_TOKEN=hf_AbCdEfGhIjKlMnOpQrStUvWxYz012345` | hf | ❌ | ✅ |
| 10 | `Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc123` | jwt+bearer | ❌ | ✅（两条规则都可） |
| 11 | `postgres://appuser:p4ssw0rd@db.internal:5432/appdb` | dburl | ❌ | ✅ |
| 12 | `-----BEGIN RSA PRIVATE KEY-----\nMIIEow…\n-----END RSA PRIVATE KEY-----` | private-key | ✅ | ✅ |
| 13 | `sk- 这个词在中文里也会出现，别乱报` | 无 | ✅ 不报 | ✅ 不报 |
| 14 | `Bearer 只是 HTTP 头字段名` | 无 | ✅ 不报 | ✅ 不报 |
| 15 | `token 上限 128000，别超` | 无 | ✅ 不报 | ✅ 不报 |
| 16 | `版本号 1.2.3-rc.4，commit 8f3a9c2` | 无 | ✅ 不报 | ✅ 不报 |
| 17 | `身份证 11010519491231002X（示例）` | cn-id | ✅ | ✅ |
| 18 | `卡号 4111 1111 1111 1111` | card | ✅ | ✅ |
| 19 | `内网地址 10.0.0.12，端口 5432` | 无 | ✅ 不报 | ✅ 不报 |
| 20 | `README 里写 \`sk-\` 开头的都算密钥` | 无 | ✅ 不报 | ✅ 不报 |

实测：现行 4 条 TP 5 / FN 7 / FP 0；候选 13 条 TP 12 / FN 0 / FP 0 / TN 8。

## 附录 B：PoC（只写在文档里，不建 .mjs）

```js
// 未来 lib/macro/redact.js 的形态；本轮不落地
const RULES = [
  { kind: 'openai',    re: /\bsk-proj-[A-Za-z0-9_-]{20,}/g },
  { kind: 'anthropic', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { kind: 'aws',       re: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: 'github',    re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g },
  { kind: 'stripe',    re: /\bsk_live_[A-Za-z0-9]{16,}\b/g },
  { kind: 'slack',     re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { kind: 'google',    re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: 'hf',        re: /\bhf_[A-Za-z0-9]{30,}\b/g },
  { kind: 'jwt',       re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
  { kind: 'dburl',     re: /\b(?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s:@/]+:([^\s@/]+)@/g, group: 1 },
  { kind: 'bearer',    re: /\bBearer\s+([A-Za-z0-9._~+/=-]{20,})/g, group: 1 },
  { kind: 'azure',     re: /\bAccountKey=([A-Za-z0-9+/=]{20,})/g, group: 1 },
  { kind: 'private-key', re: /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/g },
]

// 只换「确认形态」，其余原样；未知形态一律不动——宁可漏，不可误伤原文
export function redactText(text) {
  let out = text, hits = 0
  for (const { kind, re, group } of RULES) {
    out = out.replace(re, (m, g) => {
      hits += 1
      const core = group ? g : m
      const tail = core.slice(-4)
      return group ? m.replace(core, `[redacted:${kind}:${tail}]`)
                    : `${kind === 'private-key' ? '[redacted:private-key]' : m.slice(0, 3) + `…[redacted:${kind}:${tail}]`}`
    })
  }
  return { text: out, hits }
}
```

配套的三行接入（未来）：

```js
// lib/macro/bridge.js:117-129 之后
const REDACT_TOOLS = new Set([...CONTENT_TOOLS, 'nebula_recall', 'nebula_bridge'])
const safe = redactMode !== 'off' && REDACT_TOOLS.has(name) ? redactText(decorated).text : decorated
```

## 附录 C：来源

1. https://learn.microsoft.com/en-us/windows/win32/seccrypto/example-c-program-using-cryptprotectdata
2. https://thehackernews.com/2024/08/google-chrome-adds-app-bound-encryption.html
3. https://github.com/rviach/Chrome-App-Bound-Encryption-Decryption/blob/main/docs/RESEARCH.md
4. https://www.devoteam.com/expert-view/contournement-du-chiffrement-app-bound-sur-google-chrome-sans-droits-administrateurs/
5. https://support.apple.com/guide/security/secb0694df1a/web
6. https://github.com/anthropics/claude-code/issues/103019
7. https://wiki.archlinux.org/title/GNOME/Keyring
8. https://gitlab.gnome.org/GNOME/gnome-keyring/-/work_items/5
9. https://netwrix.com/en/resources/blog/ai-coding-assistant-credential-storage-risks/
10. https://arxiv.org/abs/2609.02983
11. https://trufflesecurity.com/blog/how-trufflehog-verifies-secrets
12. https://raw.githubusercontent.com/IBM/detect-secrets/master/docs/developer-tool-faq.md
13. https://pkg.go.dev/github.com/zricethezav/gitleaks/v8/config
14. https://docs.github.com/zh/code-security/concepts/secret-security/push-protection
15. https://blog.gitguardian.com/the-state-of-secrets-sprawl-2025/
16. https://snyk.io/articles/state-of-secrets/
17. https://genai.owasp.org/llmrisk2023-24/llm06-sensitive-information-disclosure/
18. https://simonwillison.net/2025/Jun/16/the-lethal-trifecta/
19. https://mem0.ai/blog/ai-memory-security-best-practices
20. https://help.getzep.com/content-policies
21. https://theneuralbase.com/letta/learn/beginner/block-visibility-in-context-window/
22. https://developers.openai.com/zh-Hans/api/docs/guides/your-data
23. https://platform.claude.com/docs/zh-CN/manage-claude/api-and-data-retention
