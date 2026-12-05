# 运维

本文回答四个问题：数据在哪、出问题先看什么、怎么恢复、怎么升级和卸载。

先给结论：

- 记忆正文只在 `memory.db`；星图、缓存、索引都可重建。
- 配置在 `dataDir`，正文在记忆库；两者不是一个目录。
- 写入只有一个写者；多进程并发时先确认 serve 是否活着。
- 恢复的第一选择是内置快照，不是手工拷贝数据库。
- 任何批量删除、清空目录、结束进程的动作，先停、先问。

## 1. 三类路径

### 1.1 数据目录（dataDir）

放配置、注入块、日志、备份指针，不放正文。

| 平台 | 默认路径 |
| --- | --- |
| Windows | `%APPDATA%\macro-memory` |
| macOS | `~/Library/Application Support/macro-memory` |
| Linux | `$XDG_DATA_HOME/macro-memory`（默认 `~/.local/share/macro-memory`） |

优先级：

```text
显式 --data-dir
  > MACRO_MEMORY_HOME
  > 平台默认路径
```

DSH 插件模式下，宿主会给出自己的数据目录；不要把 CLI 的默认目录和 DSH 的目录混为一谈。

### 1.2 记忆库（memory.db）

工作区库：

```text
<workspace>/<projectDir>/memory.db
```

`projectDir` 默认 `.dsh-meow`。所以最常见的位置是：

```text
<workspace>/.dsh-meow/memory.db
```

全局库：

```text
<DSH_HOME>/storages/meow-memory/...     装了 DSH
~/.dsh-meow/...                         没有 DSH
```

`<DSH_HOME>` 在 Windows 常见为 `D:\dsh-home`。

### 1.3 日志与账本

| 文件 | 位置 | 内容 |
| --- | --- | --- |
| `dream-debug.log` | `<workspace>/<projectDir>/` | dream、命中注入、邻域注入、错误面包屑 |
| `dream-debug.log.old` | 同上 | 轮转后的上一份 |
| `serve.json` | `dataDir` | serve 端口、token、pid、启动时间 |
| `pending.jsonl` | `dataDir` | serve 不在时的待补写请求 |
| 快照 | `dataDir` 下的快照目录 | 可恢复的库副本 |
| 版本档 | `<DSH_HOME>/macro-memory/versions/` | 合并/覆盖前的正文留底，保留 12 份 |

日志可能包含记忆标题、查询词、条目 id。不要把日志直接贴到公开 issue；先脱敏。

## 2. 先跑诊断

```bash
node bin/macro-memory.mjs doctor
```

它会检查：

- Node 版本；
- 数据目录与库路径；
- 库能否打开、schema 版本；
- 信任状态；
- 两棵树/三棵树的版本是否一致；
- 备份目录状态；
- 平台相关项（UDS、计划任务、模型缓存）。

输出每条都有 `PASS`/`FAIL`/`WARN`。先看 `FAIL`，再看 `WARN`；不要从最长的那段开始读。

其他入口：

```bash
node bin/macro-memory.mjs stats
node bin/macro-memory.mjs doctor --json
```

`stats` 看条目数、层分布、库大小、星图节点/边；`doctor --json` 适合脚本化收集。

## 3. 常见故障

### 3.1 工具能调，但总说没有记忆

按顺序查：

1. **工作区对不对**。CLI 默认用当前目录；DSH 用会话工作区。两者不同时，库也不同。
2. **信任状态**。未信任的工作区只能读；如果连读都没有，先看是不是根本没指向这个库。
3. **库是否存在**。`<workspace>/.dsh-meow/memory.db` 是否存在、大小是否正常。
4. **是否只读**。库版本高于代码时会进入只读；写入会被拒绝，但读取应正常。
5. **层/项目过滤**。搜索带了 `project` 或 `level`，可能把目标排除了。

命令：

```bash
node bin/macro-memory.mjs doctor
node bin/macro-memory.mjs stats --cwd <workspace>
node bin/macro-memory.mjs search "关键词" --cwd <workspace>
```

### 3.2 写入报“库版本过高”

原因：库的 `PRAGMA user_version` 比当前适配层支持的版本新。常见于：

- 新版写过这个库，旧版代码又打开了它；
- 两棵树版本不一致，DSH 加载了旧的那棵。

处理：

1. 不要强行写。只读是保护，不是故障。
2. 升级代码到不低于库版本的版本。
3. 确认 `doctor` 里两棵树版本一致。
4. 需要迁移时显式执行：

```bash
node bin/macro-memory.mjs migrate --cwd <workspace>
```

迁移只升不降；降级需要从备份恢复。

### 3.3 两个进程互相覆盖 / 写入丢失

系统设计是单写者。出现覆盖，通常是：

- serve 没起，两个进程各自开了写连接；
- `serve.json` 指向了错误的端口/pid；
- 手动复制了数据库，而 WAL 没跟着。

排查：

```bash
node bin/macro-memory.mjs serve --status
```

看是否有活着的 serve、端口、pid、启动时间。不要直接杀进程；先确认它是不是当前数据目录的写者。

如果 `pending.jsonl` 有积压，说明 serve 不在时有过写请求；恢复 serve 后会按 `requestId` 去重补交。补交前不要手工编辑这个文件。

### 3.4 召回突然变差

按影响面从大到小：

1. **星图索引损坏/丢失**：可重建，先确认节点/边数量是否异常。
2. **稠密模型未下载**：后台补模型失败不阻塞启动，但会影响重排；看模型缓存目录与日志。
3. **配置被改**：`rerank`、`rerankWeight`、`neighborMinScore`、`multiQuery` 是否被显式关掉。
4. **库被大量归档/标 stale**：`stats` 看 active/stale/archived 比例。
5. **查询语言变化**：中文/英文混合、长问句、否定句，命中率本来就不同。

命令：

```bash
node bin/macro-memory.mjs stats --cwd <workspace>
node bin/macro-memory.mjs search "原问句" --cwd <workspace> --json
```

对比“原问句”和“拆词后的问句”，能快速判断是召回问题还是排序问题。

### 3.5 每轮 token 偏高

看注入账：

```text
memory_admin(action="inject")
```

再看成本账：

```text
memory_admin(action="cost")
```

常见原因：

- 邻域注入条数/字数太大（`neighborMax`、`neighborChars`）；
- 每轮总预算没设（`injectTurnMaxChars=0`）；
- 命中条目正文太长（`injectBodyMax` 太大）；
- 同一话题反复注入（`injectRepeatSim` 太低）；
- L0 手册被改长（硬上限 1,400）。

先调小一个，再观察一轮；不要一次改五个参数。

### 3.6 面板打不开

- 面板只监听 `127.0.0.1`，端口随机；不要用公网地址访问。
- token 在 URL 里，一次性；刷新后旧链接可能失效。
- 面板不直连库，会探测现有 serve 或临时起一个；serve 起不来时面板也起不来。
- 关闭面板应释放端口与进程；如果残留，先确认是不是别的会话在用，不要直接杀。

```bash
node bin/macro-memory.mjs ui --open
```

### 3.7 MCP 连不上

- stdout 只能出协议报文；任何 `console.log` 都会破坏协议。
- 检查客户端配置里的命令是否是 `npx -y macro-memory mcp`。
- 检查 Node 版本 ≥ 24。
- 单请求失败应返回 `isError`，不应断开连接；如果断开，看 stderr。

```bash
node bin/macro-memory.mjs mcp
```

手动跑时，stdin 输入一行 JSON-RPC，看 stdout 是否只有一行合法 JSON。

## 4. 备份

### 4.1 内置快照（首选）

```bash
node bin/macro-memory.mjs snapshot --cwd <workspace>
```

快照是库的一致性副本，包含 WAL 已提交内容。恢复时优先用它。

列出快照：

```bash
node bin/macro-memory.mjs snapshot --list --cwd <workspace>
```

### 4.2 导出（跨机器/跨版本）

```bash
node bin/macro-memory.mjs export --cwd <workspace> --out memory-export.json
```

导出是无损的：条目、层专属字段、`read_count`、连线都在。导入：

```bash
node bin/macro-memory.mjs import memory-export.json --cwd <workspace> --apply
```

规则：

- 先预览，再 `--apply`。
- 重复导入会跳过，不会翻倍。
- 坏文件整批不写；不会写一半。
- 导入前先快照；导入不是合并，是覆盖/补齐，按命令提示确认。

### 4.3 手工拷贝（最后手段）

只有在没有快照、没有导出、且能确保没有写入时才做。

必须同时复制：

```text
memory.db
memory.db-wal
memory.db-shm
```

只复制 `memory.db` 会丢掉 WAL 里已提交但未 checkpoint 的数据。复制前确认没有活跃写者；不要在 DSH 正在写的时候拷。

### 4.4 备份保留

- 版本档保留 12 份（`VERSION_KEEP=12`），不参与滚动清理。
- 快照按策略保留；清理前先列出清单。
- 备份目录与库目录分开；不要把备份放进会被同步/打包的目录。

## 5. 恢复

### 5.1 从快照恢复

1. 停掉当前数据目录的写者（只停你自己起的 serve；不要杀 DSH 主进程）。
2. 把当前库改名留档，例如 `memory.db.broken-<时间戳>`。
3. 把快照复制回 `memory.db`。
4. 一起处理 `-wal`/`-shm`：要么一起恢复，要么删掉让 SQLite 重建；不要留半套。
5. 跑 `doctor` 与 `stats`。
6. 抽查三条记忆：一条 fact、一条 project、一条 topic。

### 5.2 从导出恢复

1. 新建空库（换一个临时 `--data-dir` 或 `--cwd`）。
2. `import ... --apply`。
3. 对比条目数、层分布、连线数。
4. 确认无误后替换旧库。

### 5.3 星图重建

星图可重建，不影响正文。重建前先快照；重建期间召回质量会下降，属预期。

### 5.4 恢复后必须确认

- `doctor` 全绿；
- `stats` 条目数与恢复前一致（或与导出文件一致）；
- 搜索原问句能命中；
- 写入一条测试记忆再删除，确认写路径正常；
- 注入账没有异常增长。

## 6. 升级

### 6.1 升级前

```bash
node bin/macro-memory.mjs snapshot --cwd <workspace>
node bin/macro-memory.mjs export --cwd <workspace> --out pre-upgrade.json
node bin/macro-memory.mjs doctor
```

记录当前版本、库 schema 版本、条目数。

### 6.2 升级

- npm/市场安装：按安装方式更新包。
- 源码：更新代码 → `sync-trees --apply` → `doctor`。
- 不要让 DSH 加载的树与源码树版本不一致；`doctor` 会报漂移。

### 6.3 升级后

```bash
node bin/macro-memory.mjs doctor
node bin/macro-memory.mjs stats --cwd <workspace>
```

如果库 schema 升级了，旧代码不能再写这个库。回滚代码前先确认库版本。

## 7. 共享与多会话

### 7.1 同一台机器

- 同一数据目录只能有一个写者；serve 负责串行化。
- 多个 DSH 会话共用一个库时，读可以并行，写排队。
- 不要手工删除 `serve.json`；它可能是另一个活进程的锁。

### 7.2 跨机器

- 用 `export`/`import`，不要直接同步 `memory.db`。
- 星图与稠密缓存不必同步，可重建。
- 导入后检查归属：`private` 条目不应被带到共享工作区。

### 7.3 分享

```bash
node bin/macro-memory.mjs share --cwd <workspace>
```

分享会生成一个只读视图/链接；具体范围由命令输出说明。分享前确认：

- 没有 `private` 条目被包含；
- 没有敏感信息（手机号、token、地址）；
- 接收方能接受的范围。

## 8. 卸载

### 8.1 只卸载插件

- 从 DSH 插件列表移除；
- 或按安装方式卸载 npm 包。

不会自动删除记忆库。这是有意的：卸载插件不等于删除数据。

### 8.2 删除数据（危险）

先列出要删的路径、条数、体积，确认后再动手：

```text
<workspace>/.dsh-meow/
<dataDir>/
<DSH_HOME>/macro-memory/versions/
```

不要使用 `rm -rf`、`del /s`、`Remove-Item -Recurse` 一把梭。先快照/导出，再逐目录确认。

### 8.3 后台常驻

如果曾显式安装过常驻：

```bash
node bin/macro-memory.mjs serve --uninstall-agent
```

它只删服务定义与发现文件，不删库。默认安装从不写常驻。

## 9. 性能观察

| 指标 | 怎么看 | 正常范围（参考） |
| --- | --- | --- |
| 检索 p50 | `probe-cost` / 日志 | 1,200 条库约 2.9 ms |
| 冷启动 | `probe-cold` | 真库 2,660条约 3.2 s |
| 每轮固定开销 | L0 字符数 | 约 0.4K token |
| 注入字数 | `memory_admin(action="inject")` | 按配置上限 |
| 库大小 | `stats` | 随条目增长，突增要查重复 |

数字是参考，不是 SLA。机器、磁盘、杀毒软件都会影响；重要的是趋势，不是单次。

## 10. 红线

- 不杀 DSH 主进程，不结束别的会话。
- 不删 `sessions/`、不清锁、不动别人的日志。
- 不做批量删除；先列清单、问人。
- 不在有写入时手工拷贝数据库。
- 不用旧代码打开新库写。
- 不把真实库、日志、导出文件提交进仓库。
- 不把 token 写进命令参数或日志。

## 11. 一页排查顺序

```text
1. doctor            → 路径/版本/信任/库
2. stats             → 条目/层/大小/星图
3. search 原问句      → 是召回还是排序
4. memory_admin(inject) → 是不是注入问题
5. 看 dream-debug.log → 最后一个错误
6. 快照/导出          → 先保命，再动手
7. 恢复后复查         → doctor + stats + 抽查三条
```

顺序不要倒。先保数据，再修功能。
