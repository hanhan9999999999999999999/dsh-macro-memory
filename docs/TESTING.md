# 测试

这个项目的测试不是“跑一遍看绿不绿”。它有一套明确的记账方式：每支脚本记断言数，全量记总条数与耗时，少一条就是红。

先给结论：

- 全量入口只有一条：`node tools/check-all.mjs`。
- 0.50.0 基线：121 支脚本、6,164 条断言、299.4 秒。
- 断言数只能增，不能减；有意增减要显式更新基线。
- 每支新探针必须证明“能红”，否则它只是打印，不是测试。
- 测试不碰真实库、不碰真实 DSH 数据；全部在临时目录里做。

## 1. 测试分层

| 层 | 目的 | 典型脚本 | 失败意味着 |
| --- | --- | --- | --- |
| 装配契约 | 插件形状、工具数、注入、客户端 bundle | `verify.mjs`、`probe-host`、`probe-fusion` | 入口装配错了，后面都不用看 |
| 内核 | 无 DSH 时仍能读写、信任、版本门、MCP、CLI | `probe-core`、`probe-fence`、`probe-serve` | 独立运行能力坏了 |
| 工具面 | 10 工具覆盖 17 原工具、参数不缩水、必填校验 | `coverage-audit`、`param-audit`、`probe-toolsize`、`probe-tools` | 模型会调错工具或缺参数 |
| 检索与排序 | 召回、融合、重排、分档、否定、上下文 | `probe-recall`、`probe-gold`、`probe-rrf`、`probe-rerank` | 记忆找不出来或排错 |
| 写入与生命周期 | 合并、重复、取代、过期、删除、有效性 | `probe-merge`、`probe-dup`、`probe-supersede`、`probe-expiry` | 数据会被写坏或删不干净 |
| 注入与成本 | L0、常驻状态、邻域、原文摘录、按需读、节奏、预算、账本 | `probe-inject`、`probe-neighbor`、`probe-abstract`、`probe-spend`、`probe-cost-on-demand` | 每轮 token 失控或注入噪音 |
| 安全与隔离 | 信任、脱敏、共享、导出、快照 | `probe-redact`、`probe-share`、`probe-export`、`probe-snapshot` | 私密内容会泄漏或无法迁移 |
| 交付与平台 | serve/UI/MCP/双包/SEA/CI/Homebrew | `probe-ui`、`probe-mcp`、`probe-dual`、`probe-sea`、`check-market` | 发出去的东西跑不起来 |

分层不是按文件目录，而是按“失败时你先怀疑谁”。排障时从上层往下走：先确认装配，再确认内核，再看具体能力。

## 2. 全量入口

```bash
node tools/check-all.mjs
```

行为：

- 按固定 `STEPS` 顺序跑每支脚本。
- 每支脚本的输出重定向到临时文件，再用 fd 读；**不用管道收子进程输出**（Windows 沙箱下会 EPERM）。
- 每支有 `budgetMs`；超时直接杀掉并报“超时”。
- 每支的 `PASS` 行数与 `tools/baselines.json` 比对：少了失败，多了提示。
- 每支耗时与基线比：慢 1.5 倍只提示，不判红。
- 最后跑 `doctor`；它要读两棵树与备份目录，必须最后跑。
- 退出码：全绿 `0`，任一失败非 `0`。

常用参数：

```bash
node tools/check-all.mjs --only=doctor,verify
node tools/check-all.mjs --json
node tools/check-all.mjs --verbose
node tools/check-all.mjs --update-baselines
node tools/check-all.mjs --tag=nebula            # 分类小回归：10 组任选 + 地基五支
node tools/check-all.mjs --tag=recall --jobs=8   # 全量并发：按上次耗时贪心分桶
```

`--tag` 与 `--jobs` 是**本地加速器**，不是验收（0.59.11 加）：

- 分类来自 `GROUPS` 表，一支可以属于多组（`probe-delete` 既测删除又测星图），求并集；`ALWAYS` 里五支地基任何分类都跑，它们抓的是全局一致性。
- 分类跑必须打印「跳过了哪几支」与「这不是验收：CI 与里程碑仍跑全量」，不许静默少跑。
- 并发池 `--jobs=N` 按上次耗时降序贪心分桶，每桶一个子进程、桶内串行（探针各自的 `mkdtemp` 与随机端口互不相干），跑完报墙钟与串行基线。
- `--jobs` 与 `--json`、`--update-baselines` 互斥（stdout 只有一份；并发记账会互相覆盖）；`--exact` 是并发池内部通道，不与人挑参数混用。
- 这套机制自己由 `tools/probe-regress.mjs`（20 条）钉住：分区表每支都有归属、无幽灵支、别名只指真组、未知分类退 2、并发池每桶有超时墙（R14d）。它上线第一次就抓到 `probe-update-guard` 只在分组表里、`STEPS` 里没有（全量一直少跑一支 121 s 的重支）。

`--json` 把汇总写到 stdout，进度写到 stderr；脚本化时只读 stdout。

`--update-baselines` 不是“修红”。它只该在两种情况下用：

1. 你有意新增了断言，且确认新增的每一条都能失败。
2. 你有意删除了某支探针或某组断言，并在提交信息里写清原因。

其余情况看到红，先修代码，不要改基线。

## 3. 基线账本

`tools/baselines.json` 记录：

- 每支脚本的 `pass` 数；
- 每支的耗时预算 `budgetMs`；
- 全量版本号、总条数、总耗时。

规则：

- **断言数下降即红**。这是硬规则，不是建议。
- 新增脚本未登记：只提示，不判红；登记后纳入对账。
- 耗时变慢：提示，不判红。慢可能是机器忙、首次跑、杀毒扫描；但“没人说”才是问题。
- 版本号变化时，`bump-version` 会同步 `baselines.json` 的 `version` 字段。

看当前基线：

```bash
node -e "const b=require('./tools/baselines.json');console.log(b.version, Object.keys(b.steps||b).length)"
```

字段名以文件为准；不要在新脚本里硬编码总条数。

## 4. 一支探针的最小结构

```js
#!/usr/bin/env node
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let pass = 0
let fail = 0

function check(name, cond, detail = '') {
  if (cond) {
    pass += 1
    console.log(`PASS ${name}`)
  } else {
    fail += 1
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

const dir = mkdtempSync(join(tmpdir(), 'macro-probe-'))
try {
  // 在这里建临时库、跑被测代码
  check('示例：1 + 1 = 2', 1 + 1 === 2)
} finally {
  rmSync(dir, { recursive: true, force: true })
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
```

要求：

1. **临时目录**：所有数据写在 `mkdtempSync` 下，`finally` 清理。
2. **不碰真实库**：不读 `DSH_HOME` 下的真实 `memory.db`；需要模拟时用临时 `DSH_HOME` 指针。
3. **每行一个 `PASS`/`FAIL`**：`check-all` 靠这个计数。
4. **失败带细节**：写清期望值、实际值、输入。
5. **退出码正确**：有失败必须非 0。
6. **可独立运行**：`node tools/probe-xxx.mjs` 直接能跑，不依赖前一支的残留。

## 5. 证明它能红

新增或修改断言后，至少做一次“故意破坏”：

1. 把被测逻辑改错一处（临时）。
2. 跑这支探针，确认它失败，且失败信息指向你改的地方。
3. 还原代码，再跑一次，确认通过。
4. 如果这支探针有开关，关掉开关再跑，确认旧行为不变。

这一步不能省。历史上有过“断言写反了，永远为真”的探针；它让整条链看起来是绿的，实际什么都没测。

## 6. 阴性对照

只证明“该召回的被召回”不够，还要证明“不该召回的不被召回”。

阴性对照的构造：

- 换一种说法问同一个事实；
- 问一个库里完全没有的主题；
- 用同一个泛词问不同项目；
- 把时间、人物、项目名替换成相近但不同的值；
- 把问句截断成只有停用词。

至少每类一条。`probe-gold`、`probe-mq`、`probe-negation`、`probe-empty` 是现成的参考。

## 7. 测试数据卫生

- 不把真实记忆导出进仓库。
- 不在探针里写真实人名、手机号、地址、token。
- 需要敏感样例时用合成串，例如 `13800000000`、`user@example.com`、`ghp_000000000000000000000000000000000000`。
- 快照/导出测试用固定 fixture，不用活库。
- 星图测试用固定节点/边，不依赖真实 embedding。

## 8. 并发与共享测试

涉及 serve 的测试必须：

- 起自己的临时 serve，端口 0；
- 用自己的 `dataDir` 与 token；
- 结束时 `close()`，确认端口释放；
- 不连接主人正在用的 serve；
- 不删别人的 `serve.json`、`pending.jsonl`。

`probe-serve`、`probe-client-ui`、`probe-ui`、`probe-share` 是参考。

## 9. 平台差异

Windows：

- 不用管道收子进程输出；用临时文件 + fd。
- 路径分隔符、盘符、大小写不敏感都要测。
- 计划任务相关测试只做 `--dry-run`，不真的安装。

macOS：

- 路径要做 NFD → NFC 归一化。
- UDS 路径长度有限，测试临时目录不要嵌套太深。
- 签名相关只验证命令拼装，不在 CI 里真签。

Linux：

- UDS 权限与 `/tmp` 清理。
- 没有 DSH 时全局库落 `~/.dsh-meow`。

## 10. CI

`.github/workflows/ci.yml`：

- 三平台矩阵：`windows-latest`、`macos-latest`、`ubuntu-latest`；
- Node 24；
- job 超时 30 分钟；
- 只跑不依赖宿主 DSH 的子集：`probe-core`、`probe-fence`、`probe-rrf`、`probe-share`、`probe-mcp`、`probe-dual`、`probe-homebrew`、`probe-platform`、`probe-mac`、`probe-tools`、`probe-monotone`、`probe-sigseal`、`probe-count-account`、`probe-db-index`；
- macOS 上跳过 SEA；
- 失败上传 `logs/` 与 `tools/baselines.json`。

CI 不跑全量，是因为全量需要宿主 DSH、真库或较长时间；全量由维护者在发版前本地跑。

## 11. 发版前验收

按顺序：

```bash
node tools/sync-trees.mjs
node tools/check-all.mjs
node tools/check-market.mjs
node tools/check-release.mjs
node bin/macro-memory.mjs doctor
```

判定：

- `check-all`：123/123、6,245 条、退出码 0；耗时明显超过 1.5 倍要说明原因。
- `check-market`：`ALL PASS`，最新版本与 `package.json` 一致。
- `check-release`：版本、tag、四平台产物、formula 哈希、npm dist-tags 全过。
- `doctor`：全绿，无“两处不一致”。

任何一条红，不发版。

## 12. 常见测试故障

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `EPERM` / 命名管道错误 | 用了 `stdio: 'pipe'` | 改临时文件 + fd |
| 断言数少了 1 | 删了断言或改了循环边界 | 先补回；确要删就更新基线并说明 |
| 同一测试单独跑过、全量跑挂 | 共享临时目录/端口/全局状态 | 每支用独立 `mkdtemp` 与端口 0 |
| Windows 过、Linux 挂 | 路径大小写/分隔符/权限 | 用 `path.join`，不写死 `\` |
| 中文断言挂 | 文件编码或 BOM | 用 node 读，确认 UTF-8 无 BOM |
| 探针永远绿 | 断言写反/条件恒真 | 做一次故意破坏，确认能红 |
| `check-all` 卡住 | 某支无超时或等待外部服务 | 给 `budgetMs`，不依赖网络 |

## 13. 一条原则

测试的目标不是“证明代码是对的”，而是“在代码错的时候，尽量早、尽量具体地失败”。

所以每加一条断言，先问：

- 它在什么情况下会失败？
- 失败信息能不能让人不看代码就知道问题在哪？
- 它测的是行为，还是实现细节？
- 关掉新开关后，旧行为是否逐字节不变？

四个问题答不上来，这条断言还不该进基线。
