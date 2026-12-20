# 文档总览

这套文档写给三类人：第一次接触这个项目的人、要改代码的人、要在出事时接手的人。

它不按“文件越多越完整”来组织，而是按**你此刻要回答的问题**来组织。每份文档只负责一件事，互相链接，不复制同一段事实。

- 当前版本：`0.78.0`
- 代码基线：`main` 分支
- 自检规模：227 支脚本、10,329 条断言
- 适用运行时：Node.js ≥ 24（依赖内置 `node:sqlite`）

## 先读哪一份

### 我是第一次用，只想装起来

1. 仓库根目录的 [README.md](../README.md)：安装、十个工具、三张对外面、常见问题；英文入口见 [README.en.md](../README.en.md)。
2. [MAC.md](MAC.md)：macOS 的路径、签名、后台常驻与真机检查清单。
3. 遇到“记忆像消失了 / 没注入 / 只回无需记忆或无需反思”，先看 [README.md](../README.md) 的「新工作区记忆暂停？发 `/meow-trust` 恢复」一节：常见原因是工作区自带 `.dsh-meow/` 但本机未信任；再按 [OPERATIONS.md](OPERATIONS.md) 3.1 的顺序排查。

### 我要改代码

1. [ARCHITECTURE.md](ARCHITECTURE.md)：分层、模块边界、一次调用的完整路径。
2. [DEVELOPMENT.md](DEVELOPMENT.md)：目录结构、环境、编码约定、双树同步。
3. [TESTING.md](TESTING.md)：测试分层、怎么加一支探针、怎么证明它能红。
4. [CONTRIBUTING.md](CONTRIBUTING.md)：提交前检查、评审口径、禁止事项。

### 我要发版

1. [RELEASE.md](RELEASE.md)：版本号默认七处、随包引擎单独管理、CHANGELOG、tag、四平台产物、formula、市场索引、npm。
2. [TESTING.md](TESTING.md) 的“发版前验收”一节。
3. [OPERATIONS.md](OPERATIONS.md) 的“升级”与“恢复”两节，确认回滚路径。

### 线上出问题了

1. [OPERATIONS.md](OPERATIONS.md)：数据在哪、日志在哪、常见故障、恢复步骤。
2. [SECURITY.md](SECURITY.md)：信任门、敏感信息、脱敏、共享与导出。
3. [DECISIONS.md](DECISIONS.md)：先确认这是不是一次有意的取舍。

### 我刚接手这个项目

1. [ONBOARDING.md](ONBOARDING.md)：两天路线、必须知道的十件事、不能碰的红线。
2. [ARCHITECTURE.md](ARCHITECTURE.md)。
3. [DECISIONS.md](DECISIONS.md) 与 [GLOSSARY.md](GLOSSARY.md)：把历史决策和术语补齐。

## 文档地图

| 文档 | 回答的问题 | 读者 |
| --- | --- | --- |
| [ARCHITECTURE.md](ARCHITECTURE.md) | 系统由哪些层组成，一次调用怎么走，边界在哪 | 开发者、接手者 |
| [DEVELOPMENT.md](DEVELOPMENT.md) | 本地怎么跑，代码放哪，改一处要同步哪几棵树 | 开发者 |
| [TESTING.md](TESTING.md) | 测试分几层，断言怎么记账，新探针怎么写 | 开发者、评审者 |
| [RELEASE.md](RELEASE.md) | 一次发版从 CHANGELOG 到 npm 的完整顺序 | 维护者 |
| [OPERATIONS.md](OPERATIONS.md) | 数据、日志、备份、故障与恢复 | 维护者、值班者 |
| [SECURITY.md](SECURITY.md) | 信任、归属、可见性、脱敏、共享边界 | 维护者、安全评审 |
| [CONTRIBUTING.md](CONTRIBUTING.md) | 什么样的改动会被接受，提交前做什么 | 贡献者 |
| [ONBOARDING.md](ONBOARDING.md) | 新维护者第一周怎么上手 | 接手者 |
| [DECISIONS.md](DECISIONS.md) | 为什么是现在这个设计，替代方案错在哪 | 所有人 |
| [GLOSSARY.md](GLOSSARY.md) | 名词、缩写、内部叫法 | 所有人 |
| [RECALL-SCHEMA.md](RECALL-SCHEMA.md) | 召回回执的字段契约 | 集成方、开发者 |
| [CLAIMS-MATRIX.md](CLAIMS-MATRIX.md) | 对外声明对应哪条证据 | 评审者、发布者 |

## 当前事实与历史账本

这个仓库里有几份很长的文档，它们记录的是**当时**的设计和过程，不是今天的现状。读之前先看顶部的状态提示。

| 文档 | 性质 | 怎么读 |
| --- | --- | --- |
| [ARCHITECTURE.md](ARCHITECTURE.md) | 当前架构 | 以这份为准 |
| [DEVELOPMENT.md](DEVELOPMENT.md) | 当前开发约定 | 以这份为准 |
| [TESTING.md](TESTING.md) | 当前测试体系 | 以这份为准 |
| [RELEASE.md](RELEASE.md) | 当前发版流程 | 以这份为准 |
| [OPERATIONS.md](OPERATIONS.md) | 当前运维口径 | 以这份为准 |
| [SECURITY.md](SECURITY.md) | 当前安全边界 | 以这份为准 |
| [DESIGN.md](../DESIGN.md) | 0.1.x 时期的设计方案（M0–M5，也是 verify 的历史判据底本） | 只看设计动机，不当现状 |
| [INTERNAL.md](INTERNAL.md) | 逐轮开发大账本 | 查“当时为什么这么改”，不当现状 |
| [PLAN-0.6.md](PLAN-0.6.md) | 0.6.x 阶段执行方案（verify 的历史判据底本，必须保留） | 查背景与取舍，不当现状 |
| （已归档）其余 `PLAN-*.md`、`docs/proto/` | 各阶段执行方案与过程记录 | 2026-12-16 起不再随仓库发布，查 git 历史或本地归档 |
| [CHANGELOG.md](CHANGELOG.md) | 按版本的用户可见变化 | 发版与追溯用 |
| [EVAL-CLAIMS.md](EVAL-CLAIMS.md) | 对外评测口径 | 引用数字前必读 |
| [READINGS.md](READINGS.md) | 历史读数档案 | 对比趋势，不当作当前值 |
| [REJECTED.md](REJECTED.md) | 被拒收的方案与原因 | 避免重复踩坑 |

判断一份文档是不是“当前事实”，看三条：

1. 它是否出现在本页的“当前”表里。
2. 它是否在开头写明了适用版本。
3. 它里面的路径、命令、默认值能否在代码里找到对应。

三条缺一条，就按历史材料读。

## 写作约定

- **先结论，后理由**。每节第一段说清楚“是什么/该怎么做”，再解释为什么。
- **数字带口径**。写“6,245 条断言”时，说明是 `node tools/check-all.mjs` 在 0.51.3 基线上的读数；写性能时说明库规模和机器条件。
- **命令可复制**。命令块只放能直接跑的内容，不混入注释性占位符；需要替换的用 `X.Y.Z`、`<workspace>` 这种显式标记。
- **路径写全**。涉及数据目录时写清楚是“数据目录”还是“记忆库目录”，这两者不是一回事。
- **区分事实与判断**。事实写“代码里是”，判断写“建议/默认/我们认为”，不要把建议写成契约。
- **不复制长表**。工具参数、字段契约这类会变的内容，只链接到唯一来源。
- **中文文件只用编辑器或 node 脚本写**。不要用 PowerShell 的 `Get-Content | Set-Content` 或 here-string，容易改编码、加 BOM。

## 维护这份文档

改代码时顺手检查三处：

1. 这次改动是否改变了 [ARCHITECTURE.md](ARCHITECTURE.md) 里的分层或调用路径。
2. 是否新增/删除了命令、开关、默认值；如果是，更新 [DEVELOPMENT.md](DEVELOPMENT.md) 或 [OPERATIONS.md](OPERATIONS.md)。
3. 是否改变了发版步骤；如果是，更新 [RELEASE.md](RELEASE.md)。

文档本身不参与 `check-all` 的断言计数，但发版前应至少确认：

```bash
node tools/check-all.mjs --only=doctor
node tools/check-release.mjs --offline
```

前者会检查两棵树与备份目录的状态，后者会在离线模式下核对版本号、tag 与产物清单。文档里的命令如果和这两条冲突，以代码和脚本输出为准。
