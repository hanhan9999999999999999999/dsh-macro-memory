# 2026-12-24 设计优化：自动取代方向闸与退位旧条生命轨迹

## 结论

P800 修复了 `memory_remember` 自动 supersede 缺少方向判断的问题。以前 `supersedeMode` 默认 `apply`，新写入只要撞上同主题候选，就可能把当前有效的旧记忆标成 stale；它分不清补写历史、提了一句新数字、存旧路径和真正的新结论。现在自动处置先过 `partitionAutoSupersede`：有正向的当前性证据才退位旧条，其余降回建议并保持旧条 active。

## 规则

| 候选 | 自动退位的条件 | 只建议的例子 |
| --- | --- | --- |
| 版本 | 新版本更高；或明确写了回滚/回退/恢复动作 | 补写历史版本、无回退却降版本 |
| 日期 | 新记录日期更晚 | 新写一个更早日期，可能是补录或更正 |
| 状态 | 从待办推进到完成；或明确回退/撤销 | 只写未完成/禁用，没说是刚刚退回 |
| 数值、路径 | 有当前、现在、已改成、已迁回等表述 | 只报另一个数字、只写旧路径 |
| 其他、近似重复 | 不自动退位 | 近似重复由人决定合并还是退位 |

两种绕过方向闸的通道是有意的：调用方显式传入 `supersedes` 是明确指定目标；`supersedeMode: suggest` 只建议、`off` 连检索都不做，语义都不变。被拦下的候选会在回执里列出 id、类型、原因，并说明旧条仍是 active；没有列完的候选仍保留原额度账。

## 取舍

- 高精确率优先：误退位会抹掉当前事实，误保留只是多一次人工确认，所以拿不准就保留。
- 方向闸读正文措辞，不是完整时态推理。混合叙述（例如同时讲历史和现状）偏保守；明确动作如“已回滚到旧版本”“已迁回旧路径”可以越过历史词提示。
- 更彻底的方案是结构化有效时间、来源与版本，由写入协议判断权威性；那要改 schema、迁移和读取出口，不塞进这次局部修复。D-23 已记录后续方向。

## 改动面

- 生产代码：`lib/macro/supersede.js`、`lib/macro/defs/remember.js`。
- 判据：`tools/probe-supersede.mjs` 新增 P800a–h，覆盖旧条误退位、方向不明、回滚正对照、日期、状态、数值、路径、近似重复；并覆盖“旧版本”“迁回旧路径”这类带旧字的恢复说法。
- 文档与基线：`docs/ARCHITECTURE.md`、`docs/DECISIONS.md` D-23、`docs/CHANGELOG.md`、重新生成的 `docs/SKELETON.md`、`tools/baselines.json`。
- 未改数据库文件、DSH 进程、实装目录或 vendor；没有提交、发版、同步、重启。

## 验证

- `node tools/probe-supersede.mjs`：旧实现 49 过 7 败；修后 56/56。
- `node tools/skeleton.mjs --check`：通过。
- 相邻探针全过：settings 38、assurance 31、anchors 31、dream-supersedes 6、consolidate 34、merge 71、revision-warn 9、evidence 32、tools 31、update-revision 98。
- 改动未跑全量 `check-all`，不符合里程碑才跑全量的约定；没有实测生产数据库上的大规模历史冲突分布。

## 还原

原地备份在 `D:\备份\20261224-224309-supersede-direction\`，按相对路径保留改动前文件，含 `reports/` 父目录但本报告是新增故无需备份。要整体回退，先确认工作树没有其他人的新改动，再按备份覆盖对应八个文件并删除本报告与骨架差异；只回退生产代码也至少恢复两个 `lib/macro` 文件、探针、基线与文档，避免文档描述先于代码生效。

---

## P801 追加：退位旧条不能原地复活

### 缺陷与决定

- P800 只决定“新写入能不能让旧条退位”，没有守住退位后的生命轨迹：旧条正文带「（已被取代：…）」仍可 `memory_update(status:"active")`，旧条与继任者同时 active 且都进当前检索；先改正文擦掉标记也能绕过。
- 现在带取代标记的旧条拒绝改回 active，也拒绝通过正文改写擦除标记；历史注记和元数据整理保留。恢复旧说法用 `memory_remember` 追加当前条并 `supersedes` 仍在用的继任者，让继任者正常退位。无标记的普通条目保留 stale/archived→active 开关。
- 相邻入口也统一口径：已归档的退位旧条被 `memory_link` 问到时，提示追加恢复，不再错误地叫用户改回 active；普通归档条目仍保留原指引。`memory_remember`、`memory_update`、自动取代/巩固、dream 与 doctor 的回执同步新规则。

### 改动面与验证

- 生产代码：`lib/macro/defs/update.js`、`lib/macro/defs/remember.js`、`lib/macro/defs/link.js`、`lib/macro/linkflow.js`、`lib/macro/supersede.js`、`lib/macro/dreamledger.js`。
- 判据：新增 `tools/probe-stale-reactivate.mjs`（已登记 `tools/check-all.mjs` 与基线），19 条覆盖退位旧条改状态/擦标记/归档后改状态、正常注记与元数据、追加恢复、继任者已退位、普通条目状态开关、归档连线两类文案。归档连线部分修前 2 败、修后 19/19。
- 相邻验证：`probe-fusion`、`probe-supersede` 56、`probe-arg-shape` 381、`probe-delete`、`probe-tools` 与 `skeleton --check` 通过；正式入口单跑该支 19/19 并与基线一致。
- 文档：`docs/ARCHITECTURE.md` 第 7 条、`docs/DECISIONS.md` D-24、`docs/CHANGELOG.md`、重新生成的 `docs/SKELETON.md`。只跑局部、相邻与静态检查，未全量、未提交/推送/同步/重启；未实测生产库。

### 还原

跟进阶段的改动前快照在 `D:\备份\20261224-225853-stale-reactivate-lineage\`，按相对路径保存当时工作树里的 P801 改动文件与连线两文件修改前版本。P800 的改动前备份在 `D:\备份\20261224-224309-supersede-direction\`。两轮改动均未提交也未同步实装目录，可按两个目录的对应文件回到改动前状态；不要把 P800 旧备份直接覆盖到含 P801 的混合状态上，先核对工作树改动。
