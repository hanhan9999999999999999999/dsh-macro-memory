# 宏记忆 · Macro Memory

[简体中文](README.md) · [English](README.en.md)

**让 coding agent 记得住，也说得清为什么记。**

宏记忆是给 coding agent 的本地优先长期记忆层。值得留下的偏好、事实、决定和教训存进本地 SQLite，下一轮只取这一轮用得上的内容；进了什么、漏了什么、占了多少上下文，都能回查。

**10 个统一工具 · 1,279 字符常驻导航 · 本地检索中位 2.9 ms · 每个工作区一份本地库 · DSH / MCP / CLI 共用同一内核。**

![version](https://img.shields.io/npm/v/dsh-macro-memory?color=3BAEF0) ![downloads](https://img.shields.io/npm/dm/dsh-macro-memory?color=3BAEF0) ![license](https://img.shields.io/npm/l/dsh-macro-memory?color=2BD9C3) ![node](https://img.shields.io/node/v/dsh-macro-memory?color=2BD9C3)

当前版本 **0.81.1** · [变更记录](docs/CHANGELOG.md) · [评测口径](docs/EVAL-CLAIMS.md)

| 版本 | 0.81.1 |
| --- | --- |
| 运行时 | Node.js ≥ 24（DSH 插件或独立 CLI / MCP） |
| 平台 | Windows · macOS · Linux |
| 许可 | MIT |

<p align="center">
  <img src="docs/images/showcase/star-map-overview.webp" alt="宏记忆星图的深色界面：不同项目的记忆各自聚成星座" width="860">
</p>
<p align="center"><sub>星图实机画面 · 深色主题 · 离线示例数据</sub></p>

## 下次开口，不必从零讲起

你会反复交代同一件事：项目为什么选这个方案，哪个坑别再踩，代码风格按谁的来。聊完一轮，这些共识就散了。

宏记忆把值得留下的部分写到本地。下次遇到相关问题，agent 自己找回来，把判断接着往下做。

| 你需要的 | 宏记忆给你的 |
| --- | --- |
| **聊完还记得** | 偏好、事实、决定、教训和项目脉络写进七层 SQLite 主库；只召回应景条目，不把整座库倒进上下文 |
| **换个宿主也认得** | DSH 插件、MCP 宿主和命令行共用一套内核与本地数据，入口不同，记忆是同一份 |
| **看得到为什么** | 每次注入哪些条目、各占多少、谁被过滤及原因都能查账；每条记忆保留来源、版本、取代链与证据 |
| **共享而不失守** | 工作区事实可以协作查看，个人私密仍归个人；他人无法借版本合并或同文合并越过可见范围 |

不需要额外模型或向量库。关键词、重要度、时间与星图邻居就能完成核心召回；向量和重排可作为可选增强。

## 记忆之间，也有关系

零散条目很难回答问题。星图把项目、主题、事实和教训连在一起：你可以看全局有哪些知识群落，也可以从一条记忆出发，沿着关联找到它的上下文。

<p align="center">
  <img src="docs/images/showcase/star-map-relations.webp" alt="星图深色近景：项目与主题的轮廓、星点和关联" width="820">
</p>
<p align="center"><sub>星图实机画面 · 项目、主题与相邻记忆</sub></p>

星图只读，是可随时重建的视图，不存第二份正文。想梳理结构时，蓝图页可以先画草稿；只有明确确认发布，节点才会写进主库。SQLite 始终是唯一事实来源。

## 用得越久，越像一个了解你的搭档

- **项目上下文**：`memory_project` 汇总一个项目的目标、结构、决定、待办与已完成事项，不必每次翻聊天记录。
- **主动整理**：`memory_dream` 凝聚零散记录；`memory_link` 解释两条记忆之间的最短证据链，也能摘掉错误关联。
- **先体检，再动手**：`memory_audit` 只读检查重复、过期、无来源和隐私风险；是否修改始终由你决定。
- **可撤销**：更新留版本，作废不等于销毁。改错了可以回退，也能看到当时实际写了什么。

## 60 秒上手

**DSH 用户**：从插件市场安装 `dsh-macro-memory`，或在项目环境执行 `npm i dsh-macro-memory` 后重新打开 DSH。无需配置，即可开始记录、检索与查账。

**MCP 宿主**（Codex、Claude Code、Cursor 等）：

```bash
npx -y dsh-macro-memory mcp
```

**独立命令行与本地面板**：

```bash
npx -y dsh-macro-memory search "上次为什么选了这个方案"
npx -y dsh-macro-memory ui        # 本地管理面板，只监听 127.0.0.1
```

写进记忆、再问回来，只需两步：

```js
memory_remember({
  content: '发版前先确认代理配置，否则推送会长时间没有输出',
  level: 'lesson',
  project: 'my-plugins',
  keywords: ['发版', '代理', '推送'],
  importance: 3,
})

memory_search({ query: '发版前要检查什么？' })
```

第一次进入带记忆的陌生工作区，插件会先停在信任门。确认目录可信后，在 DSH 里发送 `/meow-trust`，或执行 `npx -y dsh-macro-memory trust "/你的/项目目录"`。详见[操作手册](docs/OPERATIONS.md)。

## 只记在本地，边界说得清

- **默认留在本机**：每个工作区一份 SQLite；星图、版本、注入账、快照和体检都围绕它工作。这是本地单写者工具，不靠云同步。
- **七层各有用途**：`soul` / `user` / `rules` / `fact` / `lesson` / `topic` / `project`，分别承接自我约定、用户画像、规则、事实、教训、主题与项目脉络。
- **敏感内容不进普通记忆**：宏记忆不是密码保险柜，密码、令牌、私钥不要当作知识写入；星图与体检也按这个前提设计。
- **可选的输出脱敏**：设置里的 `redactMode` 支持关闭、标记与遮盖三档，默认关闭；启用后只处理工具回执，库里原文不变，密码和私钥仍不要当作知识写入。
- **有边界，也有退路**：改前留版本，恢复前先停写、备份、只读比对。遇到问题先看[操作手册](docs/OPERATIONS.md)，别急着删库或重启整个 DSH。

## 安装与数据放在哪

| 使用方式 | 安装 | 数据位置 |
| --- | --- | --- |
| **DSH 插件** | 市场安装或 `npm i dsh-macro-memory` | Windows `%DSH_HOME%\macro-memory`；macOS / Linux `~/.dsh/macro-memory` |
| **MCP** | `npx -y dsh-macro-memory mcp` | 独立数据目录或显式指定的工作区 |
| **CLI / 单文件二进制** | Homebrew、Releases 或 npm | Windows `%APPDATA%\macro-memory`；macOS `~/Library/Application Support/macro-memory`；Linux `$XDG_DATA_HOME/macro-memory` |

Homebrew：`brew install hanhan9999999999999999999/tap/macro-memory`。Release 同时提供 Windows、macOS、Linux 单文件二进制与校验和。

Windows、macOS 与 Linux 使用同一套 DSH 安装法：装入 `profiles/<配置名>/node_modules`，由宿主加载。macOS 上 DSH 的 `app.asar` 带完整性校验，宏记忆不改宿主安装包；其他宿主不会自动收到 DSH 的会话钩子，可手动调用 `memory_dream` 或安排定时任务。各宿主细节见[文档地图](docs/README.md)。

## 实测口径与自证

同一台机器、同一份冻结语料，只替换被测对象。完整定义、限制和复算办法见[评测口径](docs/EVAL-CLAIMS.md)。

| 指标 | 当前读数 | 说明 |
| --- | --- | --- |
| 常驻导航 | **1,279 字符** | 每轮固定手册，不含按需召回条目 |
| 本地检索 | **p50 2.9 ms** | 1,200 条规模，冻结语料 |
| 自证规模 | **238 支自检 / 10,676 条可执行断言** | `node tools/check-all.mjs` |

当前源码自检覆盖 238 支探针脚本、10,676 条可执行断言（含根验证自身 1 条）。日常只跑受影响探针，全量入口留给里程碑；发版按[发布手册](docs/RELEASE.md)校验。历史版本成绩留在[变更记录](docs/CHANGELOG.md)，不拿来充当当前读数。

## 继续了解

- **想用得更深** → [操作手册](docs/OPERATIONS.md) · [接入方式](docs/README.md)
- **想确认它怎么工作** → [架构](docs/ARCHITECTURE.md) · [安全边界](docs/SECURITY.md) · [评测口径](docs/EVAL-CLAIMS.md)
- **想参与改进** → [AGENTS.md](AGENTS.md) · [加入开发](docs/CONTRIBUTING.md) · [测试方法](docs/TESTING.md) · [发布流程](docs/RELEASE.md)
- **遇到问题** → 带上版本、宿主、可复现步骤与脱敏回执开 issue；先别删库，也别急着重启整个 DSH

```bash
node verify.mjs                    # 入口、工具面、文档与结构不变量
node tools/check-all.mjs           # 仅里程碑：全部探针与基线对账
node tools/check-release.mjs       # 仅发版：发布面检查
node tools/skeleton.mjs --check    # 生成骨架是否与源码同步
```

## 许可与致谢

宏记忆把 `meow-memory` 的本地记忆引擎与 `dsh-memory-nebula` 的星图、面板融合成一套体验。第三方组件、版本与许可见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) 和 [vendor/VENDOR.json](vendor/VENDOR.json)；项目使用 [MIT 许可](LICENSE)。

如果它替你省下过一次“再讲一遍”，欢迎点个 Star；哪里不顺手，也欢迎直接说场景。
