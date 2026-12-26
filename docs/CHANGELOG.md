## 0.81.2 修复记录（随 0.81.2 发布） · 自动记忆维护为宿主让路（issue #6）

> **0.81.2 修复** · P802 自动 dream 与反思不再抢占正在执行的目标、待处理输入及运行中的后台任务

### P802 自动维护让路，但保留待办

- 问题：自动 dream 与反思复用原会话 agent；定时巡检可能在 active + armed 的 goal 运行时新开维护轮，turn-stopping 也可能在用户输入待处理或已有后台任务运行时追加维护消息，造成前台任务被打断。
- 修复：在自动启动、恢复旧会话、续排 waiting 任务与 turn-stopping 注入前检查宿主信号。活跃目标、待处理 inbox 入口或运行中的任务存在时，本次维护让路；新教训与报告仍保留为 waiting，租约和已排队报文不丢。异步恢复 agent 后会重新检查，缺字段的旧宿主保持原有行为；手动 `memory_dream` 照常。
- 长线复核：被用户插话的 dream 在自己的轮收尾时原本会直接续做，绕过新检查；现在先暂停并重新判断让路条件，只有无人占用执行权才带上原报文续做。正式探针 `probe-goal-yield.mjs` 增到 19 条（旧实现 17 过 2 败），`probe-memory-resume` 67 条回归通过。改动不另起 worker、不改工具面、不改手动 `memory_dream`；由主人明确授权后发版并同步实装，宿主进程未重启，新逻辑由下次正常加载生效。设计与回滚见 `docs/DECISIONS.md` D-25。

## 0.81.1 修复记录（随 0.81.1 发布） · 旧条不再复活，产品介绍改版

> **0.81.1 修复** · P801 / P800 记忆状态修复，中英文 README 与市场文案改版

### 产品展示

- 中英文首页从长篇工程说明改为用户向展示：用两张深色星图实机画面开篇，先讲清楚「记住什么、怎么找回、边界在哪」，安装、实测口径与开发文档保留入口并收紧到一屏可读。
- README 与两份插件市场索引同步换成短文案，保留统一工具、可回查的召回、只读星图、私密边界与本地优先五个卖点；实测读数仍与当前基线一致。

### P801 退位旧条不原地复活，恢复另写当前说法

- 被取代的旧条已经带有「（已被取代：…）」谱系句，旧逻辑仍允许 `memory_update` 把它改回 active，导致旧说法与新继任者同时被当作当前事实；先擦掉标记再激活也会绕过检查。
- 现在带取代标记的旧条不能改回 active，也不能通过改写正文擦掉谱系句；保留标记的历史注记和元数据整理照旧。恢复旧说法要用 `memory_remember` 追加当前说法并 `supersedes` 仍在用的继任者，让它正常退位；没有取代谱系的普通条目仍可 stale/archived→active。`memory_link` 遇到已归档的退位旧条也给追加恢复路线，不再指去被拒绝的更新。
- 正式探针 `probe-stale-reactivate` 19/19；旧实现复现 2 条归档连线指引失败，修后转绿。相邻 `probe-fusion`、`probe-arg-shape` 381、`probe-delete` 全过。这是定位阶段的局部验证；发版全量读数与验收边界见 `docs/EVAL-CLAIMS.md`。设计与取舍见 `docs/DECISIONS.md` D-24。

### P800 自动 supersede 先判断新说法是否更当前

- `memory_remember` 默认 apply 以前会把同主题近似候选直接标 stale；补写历史版本、只说一个新数字、存旧路径，都可能把当前有效的记忆自动退位。
- 现在候选先过方向闸：更高版本、更晚日期、明确的完成/回退、带当前措辞的新数值或新路径才自动取代；历史叙述、版本倒退、含混状态变化和近似重复只给建议，旧条保持 active。显式 `supersedes` 与 `suggest` / `off` 模式保持原语义。
- 正式探针 48→56，旧实现 49 过 7 败，修后 56/56；相邻 dream-supersedes 6/6、consolidate 34/34、merge 71/71、revision-warn 9/9、evidence 32/32、tools 31/31、update-revision 98/98、settings 38/38、assurance 31/31、anchors 31/31 全过。这是定位阶段的局部验证；发版全量读数与验收边界见 `docs/EVAL-CLAIMS.md`。设计与取舍见 `docs/DECISIONS.md` D-23。

## 0.79.0 修复记录（随 0.79.0 发布） · P734 屏蔽后的观察账清不掉时不再谎称已销

- 星图静音已经成功，但本地错边观察账或修过账记录写盘失败时，旧批量回执仍称观察记录已一起销账，单跳也没有未清提示；实际旧记录仍留在磁盘上。
- 现在批量与单跳只在确实清掉旧观察记录后保留该承诺；未能销账时明示星图已成功、旧记录仍在盘上且本次未清。没有旧账的正常路径不增添警告，星图已成功的操作不回滚，恢复写入后可正常清账。
- 正式探针 178→182，旧实现 180 过 2 败，修后连续两次 182/182；相邻 fusion、link-pending、graph、debt-fix 全过。仅局部、相邻与根验，未全量、未发版、未同步或重启。

## 0.79.0 修复记录（随 0.79.0 发布） · P733 补连清账失败不把仍在盘上的欠账算成已清掉

- 补连一轮可能已经连上星图，或确认某条死链应当摘除；最后重写待补队列失败或锁忙时，旧实现吞掉清账结果，仍按内存计数报告已摘除，面板因此会说清掉了实际还在队列里的欠账。
- 现在只有队列写回成功才保留摘除计数；清账未落盘时如实返回 cleanupFailed，并把 dropped 归零。linked 仍只计真实星图成功数，不清除已经成立的连线，恢复写入后重试正常清账。
- 正式探针旧实现 40/42，修后两次 42/42；相邻 debt-fix、import-links、relink-pass 全过。仅局部、相邻与根验，未全量、未发版、未同步或重启。

## 0.79.0 修复记录（随 0.79.0 发布） · P732 密钥审计旁表轮转失败后保住两代旧账

- 密钥命中审计旁表超过 256 KiB 时保留当前、`.1`、`.2` 三代文件。旧轮转先把 `.1` 移到 `.2`，若随后把当前移到 `.1` 失败，下一次重试会先删掉 `.2`，把原本要保留的上一代日志永久丢掉。
- 现在先把 `.2` 暂存，再移动 `.1` 和当前账；任一步失败逆序复原，全部成功后才删除暂存旧档。首次失败返回 `null` 且两代原文原位保留；恢复后重试正常归档并追加，检测规则、体积阈值、日志格式与正常回执不变。
- 正式探针旧实现 79/81，修后两次 81/81；相邻 append-torn 13/13、p3-sec 33/33。仅局部、相邻与根验，未全量、未发版、未同步或重启。
## 0.79.0 修复记录（随 0.79.0 发布） · P731 导入回滚后不保留失实的写入计数

- 导入多条记忆时若后一条写入失败，事务会整批回滚，但旧回执仍保留前面累加的已写入、已替换数量。临时库中首次导入实际零条却报写入 1 条；覆盖中途失败实际恢复旧正文，却报写入 1、替换 1。
- 现在错误回执在回滚后把已写入和已替换归零，输入条数、无效项与正常成功统计保持原样。连续两次直接判据 111 项全过，官方断言计数含末行汇总为 112 条，相邻导入与证据旁表探针全过。仅局部、相邻与根验，未全量、未发版、未同步或重启。

## 0.79.0 修复记录（随 0.79.0 发布） · P730 邻域旁账写盘失败不得回报成功

- 邻域错边账与修过账的写盘异常原本被吞掉，但记录、撤销、销账接口仍返回成功或正计数。现在返回值来自真实写盘结果：新增或撤销写失败返回 false，错边销账写失败返回 0；恢复写入后正常新增、撤销和销账。旁账格式、正常清理与注入行为、星图本身断边结果不变。
- 隔离只阻断两条旁账落盘：旧实现返回 true/true/1，实际新增未写、撤掉的旧记录仍可读、销账后旧边仍在；修后 false/false/0，恢复写入后全部成功且磁盘一致。正式探针 172→178，旧实现 175 过 3 败，修后连续两次 178/178。相邻 link-pending、debt-fix、fusion 全过。仅局部、相邻与根验，未全量、未发版、同步或重启。

## 0.79.0 修复记录（随 0.79.0 发布） · P729 版本档轮转只把真正删掉的旧档算作已清理

- 旧版本档删除失败时，档案轮转吞掉错误，却仍把尝试删除的数量作为 removed 返回；守卫因此会说“清掉 1 份更老的”，而文件还在磁盘上。现在只统计实际删除成功的旧档，并另报删除失败数量、文件名和错误码；守卫如实披露，故障解除后再归档会继续清掉残留，正常轮转、保留数量和索引收口语义不变。
- 隔离只阻断最早一份旧档的删除：旧实现报 removed=2，实际一份删成、一份仍在且日志声称清掉；修后为 removed=1、removeFailed=1，日志披露 EPERM 与仍在磁盘上，解除阻断后删除 12 份、只留 2 份。正式探针 74→77，旧实现 74 过 3 败，修后连续两次 77/77。相邻 snapshot-cli 30、sessions 44 全过。仅局部、相邻与根验，未全量、未发版、同步或重启。

## 0.79.0 修复记录（随 0.79.0 发布） · P728 归档目录建不成时逐份记下未挪成的旧账

- 会话账清理的归档目录建不出来时，旧实现只记一条系统错误便停下，却把错误条数当成未挪成的文件数：两份旧账其实都留在原处，面板只说 1 个没挪成。现在 mkdir 失败按待挪文件逐份记录带文件名的错误，并继续尝试其余文件；保护期、保留规则、移动与删除语义都不改。
- 真实临时库让归档路径被普通文件占据：修复后两份分别记 mkdir 失败，面板真实说 2 个没挪成并点名；移除阻塞后重试成功归档且字节一致。正式探针 41→44，旧实现 42 过 2 败，修后连续两次 44/44。相邻 snapshot 74、snapshot-cli 30、admin-frac 3 全过。仅局部、相邻与根验，未全量、未发版、同步或重启。

## 0.79.0 修复记录（随 0.79.0 发布） · P727 库概况的未知状态并入 active

- 旧库或导入中的未知 status（例如 paused）曾被概况另列为不计入 total 的桶：分层和项目都说有 1 条，合计却是 0，文本还建议去写第一条。现在未知状态在概况里归入 active，三态合计、分层、项目同账；不改数据库状态、正文、写入删除或列表筛选。
- 真实临时库与正式 CLI 探针复现，probe-stats-cli 26→28 条：旧实现 26 过 2 败，修后连续两次 28/28。相邻 list 65、零命中库计数 4 全过。仅局部、相邻与根验，未全量、未发版、同步或重启。
## 0.79.0 修复记录（随 0.79.0 发布） · P726 额度账正文字数按码点统计

- 额度账面板曾用 UTF-16 码元数充当正文字数：一个表情报成 2 字，单条估算、累计注入、分层均字与排序都会偏大；300 个表情实际仅 300 字，却被误列为超过 480 字并建议拆短。现在正文计数统一按 Unicode 码点，估算公式与 480 字门槛数值本身不变。
- 真实临时库与 memory_admin(action="budget") 复现；正式探针 43→47 条，旧实现 43 过 4 败，修后连续两次 47/47。相邻 picks 25、storage-boundary 14 全过。仅局部、相邻与根验，未全量、未发版、同步或重启。

## 0.79.0 修复记录（随 0.79.0 发布） · P725 敏感号码先验卡组织区间与真实历法

- 导出扫描曾把 Luhn 通过的 2200、2721 开头数字报成银行卡，把校验码正确但不存在的 2 月 31 日、4 月 31 日、平年 2 月 29 日报成身份证。现在万事达 2 系列只认 2221–2720，身份证按真实日历日校验；其余卡组织、校验算法与敏感提醒的只提示不拦截口径不变。
- 正式探针新增 P725a–g：旧实现 104 过 4 败，修后连续两次 108/108；相邻导入、脱敏、保证与回溯五支全过。仅局部、相邻与根验，未全量、未发版或重启。

## 0.79.0 修复记录（随 0.79.0 发布） · P724 到期天数按本地日历日差计算

- 日期到期落在当地当天结束。此前用绝对时差向下取整，导致昨晚日终到期的条目在今天整天显示「已过期 0 天」，次日零点才变为 1 天；未来日期的剩余天数也改为同一本地日历口径。现在昨天到期为 1 天、前天到期为 2 天、今天到期仍走当天文案。
- 真实 memory_read 与正式探针双重验证：旧实现 4 项新增断言全败，修后连续两次 167/167；相邻 expiry-only 7、precomputed 83、ambient 99、project 289 全过。仅局部、相邻与根验，未全量、未发版或重启。

## 0.79.0 修复记录（随 0.79.0 发布） · P723 项目修复计划按实际行数统计变体组

- 同一行记忆的项目字段可以写多个名字。同一变体组的两个拼写（如 `Alpha, alpha`）属于同一条记忆，却被统计层按原始拼写各加一次，修复计划的组计数、近名审计条数随之虚增。现在只有统计层的修复计划按变体键对同一行去重，组内所有拼写仍用于规范名选择，原始索引的业务归属口径保持不变。
- 旧实现 286 过 3 败，修后连续两次 289/289；独立临时库显示行数由 2 回到 1，回执由“alpha（2 条）”回到“alpha（1 条）”。相邻 project-alias 20、project-pages 31、project-scope 13、audit 120 全过。仅局部、相邻与根验，未全量、未发版或重启。

## 0.79.0 修复记录（随 0.79.0 发布） · P722 越界到期日期不冒充旁表故障
- 到期提示用日历运算得到本地当天结束时间。相对期限的日数、周数过大时，旧解析会返回 NaN 或 Infinity，却被当成有效解析结果交给写入端；保存层拒绝非有限数后又让正常到期旁表背了「写不进去」的锅。独立隔离先正常保存旧提醒，再传 999999999999 天后，回执确实谎报写失败。现在解析出口只放行有限时间戳，其余按没认出日期，不落坏值、保留旧提醒；正常日中英相对日期与月数照常。
- 正式回归扩至 163 条，连续两次全绿；独立实库复现、相邻到期专用与 ambient 探针均过。仅本地维护，未发版、未重启。

## 0.79.0 修复记录（随 0.79.0 发布） · P721 诊断截断、字数与项目名上限统一按码点

- 一些错误说明与校验还把 JavaScript 的 UTF-16 长度当成“字数”，用 slice 截在码元上。emoji 占两个码元，于是同一段内容会虚报字数，长一点的说明还可能被从代理对中间切开，回执里出现坏字符；dream 的 project 名明明 41 个字，也被误拒为超过 80 字。现在诊断引用统一走 clipCounted（按码点截断并报告真实总字数），projectOf 用 charCount 判断上限并以 cutHead 引用前 40 字。覆盖布尔参数说明、重排降级错误、连线与查读失败原话、批量屏蔽失败清单、留底与轮转失败原话；读写数据、限额含义与正常路径不变。

## 0.79.0 修复记录（随 0.79.0 发布） · P720 成本账轮转失败不再被正常合计掩盖

- 成本账超过 2 MB 后本应切成 cost.jsonl.1。旧实现把“无需轮转”和“轮转失败”都返回 false，recordCall 又只记追加是否成功；旧归档只读等导致改名失败时，新记录仍追加进超限的当前账，面板却照常显示合计。现在单独累计轮转失败次数并保留错误码：非空列表和 limit<=0 的报告会提示轮转失败、旧账未切走、新记录仍在原文件；成功轮转或不再超限即清零。只修诊断提示，不改账本内容、读写顺序、条目统计或两代聚合口径。

## 0.79.0 修复记录（随 0.79.0 发布） · P719 待补连线写盘失败不再被旧欠账掩盖

- 待补连线队列里已经有一些能正常读取的旧欠账时，新请求若写盘失败，入队调用会如实返回 write-failed；但 memory_admin links 面板只看旧列表，不念连续写失败计数，用户看不出刚才的请求没排上。现在只要进程里记着未恢复的写失败，任何非空队列视图都同时说明“最近 N 次写队列都失败了（原因）”，并明确指出下面只列已入队的旧账、没列出的新请求没有排上；正常列表仍保持原格式，下一次写成功即清零。只补提示，不改队列、重试、TTL、锁或工作区隔离。

## 0.79.0 修复记录（随 0.79.0 发布） · P718 蓝图层数按含根边的祖先正确取最短路径

- 多父蓝图树里，一个节点可以既被摆在根位置（空父边）又挂在另一父节点下。它自己的层数一直是第 1 层，但它的子节点原先会报错：向上追踪祖先时先滤掉了空父边，没认到这一跳已到根，继续沿另一父边往上走。临时库中 `child-b → root-a`、`root-a` 同时有根边与 `other-root` 父边，子节点契约层数 2，旧 `treeOf` 返回 3，`treeNote` 印成「第 3 层」。现在每一跳先检查原始父边里是否存在空根边，有就记下当前层数并停止；再按原口径过滤隐藏与其他父边。普通单链仍分别是 1、2、3 层，树边、父子可见性和回执格式未改。probe-blueprint 从 77 扩至 80：P718a 多父祖先自身仍第 1 层，P718b 其唯一子的回执与返回值均第 2 层，P718c 普通三层层级正对照。旧实现 78/80，仅 P718b 失败；修后两次 80/80（66895ms、68618ms）。相邻 graph、focus 23 条、share 83 条、storage-boundary 14 条全过。定向与根验：@@ROOT_RESULT@@ 仅局部、相邻与根验，未全量、未 push、未发版。

## 0.79.0 修复记录（随 0.79.0 发布） · P717 槽位与到期的只读查询不再创建旁表

- 老库缺少 memory_slots 或 memory_expiry 时，读取槽位、单条到期、乃至真实的 memory_read 原先都会经过会建表的入口；读是只读动作，却留下新表，也让没有旁表的库被写入。现在两个单条读函数走独立只读连接、结束即关，缺表照旧报 not-found 而不改 schema；同名视图等损坏对象仍报读失败，写入路径不变。probe-slots 从 45 扩至 48 项，probe-expiry 从 155 扩至 158 项：旧实现分别 46/48 与新增两条失败，修后两次 48/48（3666ms、3351ms）和两次 158/158（4461ms、3878ms）；相邻更新修订 98 条、到期纯提示 7 条全过。定向 .analysis/p717-target-probe-slots.mjs.log exit0，外层 wall3912ms，runner 3.4s/30s、48 条与基线一致；.analysis/p717-target-probe-expiry.mjs.log exit0，外层 wall4009ms，runner 3.9s/30s、158 条与基线一致；根 .analysis/p717-verify1.log exit0，wall10529ms、ALL PASS，MT068 文档 10534=实测 10534（其它8494+根2039+1）。仅局部、相邻与根验，未全量、未 push、未发版。

## 0.79.0 修复记录（随 0.79.0 发布） · P716 读取原文锚点不再替旧库创建旁表

- 只读 `memory_read` / `memory_graph` 要查原文锚点时，原实现先调用会执行 `CREATE TABLE IF NOT EXISTS memory_anchors` 的连接初始器；老库明明没有旁表，读一次就多出一张表，还被告知「没找到」而不是「还没这张表」。数据库不可写时，查询又被并入一般读错并被上层静默忽略，连已有指纹校验都可能不显示。现在读取使用独立只读连接，读完一定关闭；`no-table` 与 `not-found` 分开，正文照常读取且不改 schema。显式保存锚点、更新刷新指纹及写后回读原样保留。`probe-anchors` 从 28 扩至 31 项：旧实现 P716a/b 两败，修后两次 31/31；相邻只读、历史、引证、图谱、专题页探针全过；定向 1/1、31 条与基线一致。根验 .analysis/p716-verify1.log exit0、wall36023ms、ALL PASS，MT068 文档 10,528=实测 10,528（其它 8488+本支2039+根自证1）。仅局部、相邻与根验，未全量、未 push、未发版。

## 0.79.0 修复记录（随 0.79.0 发布） · P715 补丁失败回执也按码点回显定位句

- 补丁定位失败或命中多处时，回执里的定位句原先按 UTF-16 码元计数与截断：39 个汉字后接 emoji 就被切成半个代理项，41 字含 emoji 被报成 42 字，恰好 40 字含 emoji 也会被误截。现在按码点计总字，只有超过 40 字才回显前 40 字和省略号，完整保留 emoji 并报真实字数。只改失败回显，不改定位匹配、补丁应用或写入。`probe-clip` 从 21 扩至 26 项（P715a–e），旧实现 23 过 3 败，修后两次 26/26；相邻参数形态 374、更新留底与撤销 16、修订回溯 98 全部通过；定向 1/1、26 条与基线一致；根验 .analysis/p715-verify.log exit0、wall11992ms、ALL PASS；MT068 文档 10,525=实测 10,525（其它 8485 + 本支 2039 + 根自证 1）。仅局部、相邻与根验，未全量、未 push、未发版。

## 0.79.0 修复记录（随 0.79.0 发布） · P714 非空成本账也披露漏记和读不出的账

- 成本账仍有旧账可读时，最近写入连续失败和另一代读取失败都不会出现在合计说明里。现在保留已经落账的统计，同时在合计前提示漏记次数、错误原因与部分读取失败；写日志成功且两代可读时提示消失。只改只读统计提示，不改账本、性能量尺或正式库。

## 0.79.0 修复记录（随 0.79.0 发布） · P713 增益账读完现库即归还只读句柄

- 注入增益面板查询真实记忆库的 read_count 时，原实现打开只读连接后从不肯关闭，长期运行会累积句柄，Windows 上还会让临时数据库无法改名或清理。现在改用统一的只读包装器，正常读到增益、缺表查询失败时都会在 finally 关闭属于面板自己的连接；不触碰 Meow 的共享连接，不改增益算式、读数、隐藏过滤、日志或记忆库。probe-leverage 从 40 扩至 44 项：旧实现成功与查询失败两条路径的临时库改名都报 EBUSY，修后两次 44/44；相邻 inject-hidden 15/15、injectlog 94/94、readonly-no-create 19 过 0 败；定向 1/1、44 条与基线一致，根验 ALL PASS、文档 10,517=实测 10,517。仅局部、相邻与根验，未全量、未push、未发版、未同步或重启正式实例。

## 0.79.0 修复记录（随 0.79.0 发布） · P712 短取代前缀猜测不再借隐藏行归因

- P685 的整库碰撞保护曾让不足 8 位的私有前缀重新可被探测：可见便签引用猜出的 7 位前缀时，回执会说接手者藏在别人的 private 里；隐藏同头条目还会干扰可确认的公开接手者并进入命中计数。现在不足 8 位的标记只按可见候选计数并判 exact／ambiguous／absent；8 位及以上的正式标记继续按整库碰撞与开头证据判断。probe-chain-hidden 从 18 扩至 21 项，旧实现 18 过 3 败，修后两次 21/21；原分享隐私探针两次 83/83，拒绝短前缀 oracle、公开接手者、P685 长标记与正文隐私保持原判据。只改只读解释，不动正文、可见性或持久化。仅局部与根验，未全量、未push、未发版。

## 0.79.0 修复记录（随 0.79.0 发布） · P711 同题冲突先按项目筛再使用扫描配额

- memory_admin(why) 原先把同层其他项目的新 active 条目也计入前 120 条扫描，再跳过它们找同项目；无关项目超过配额后，同项目的旧冲突会被挤出窗口，回执却报未发现冲突。现在先筛同层同项目，再按原 120 条上限扫描；上限说明与回执口径一致。probe-validity 从 17 扩至 20 项，旧实现 19 过 1 败，修后两次 20/20。只改只读解释，不改正文、排序或权限。仅局部与根验，未全量、未push、未发版。

## 0.79.0 修复记录（随 0.79.0 发布） · P710 巩固建议按真实检索日期显示旧条时间

- 写入后的巩固建议原先把旧条日期显示成“日期未知”：检索回执实际给的是本机日期 `day`，旧代码却只读不存在的 `created_at`／`createdAt`，即使有毫秒时间戳也被直接截成前10位。现在优先使用检索的日期字段，缺省时把有效的正毫秒时间戳按本机日历日转换，并保留已有的 ISO 日期前缀兼容；缺失、零值和无效值仍显示未知。只改建议中的日期呈现，不改写入、相似度、排序、记忆库或持久化。probe-consolidate 从29扩至34项，旧实现31过3败，修后两次34/34；相邻 consolidate-scope 36/36、supersede 48过、dream-supersedes及定向根验通过。仅局部与根验，未全量、未push、未发版。

## 0.79.0 修复记录（随 0.79.0 发布） · P709 项目与列表日期改按本机日历日

- 项目画像的“最近”和体检日期、memory_project 文档视图的“最近”日期、memory_list 行的日期，原先转成 UTC 再截日期，东八区本地凌晨会显示成前一天。现在三处改用本机日历日的年、月、日补零输出，零或无效时间仍显示破折号。只改日期呈现，底层时间戳、排序和其它日期口径不变。probe-project 从282扩至286项，旧实现283过3败；probe-list 从63扩至65项，旧实现64过1败。修后 project 两次286/286、list 两次65/65，相邻五个项目探针全过，定向与根验通过。仅局部与根验，未全量、未push、未发版。

## 0.79.0 修复记录（随 0.79.0 发布） · P708 现状快照按码点判断超限

- 现状快照的规矩与待办标题原先按 UTF-16 码元判断“未超限就原样返回”，真正裁剪却按码点，导致 30 个 😀 的规律（30 码点、60 码元）还没到 40 字上限就被误加省略号；待办标题同理。整段快照的预算门槛也按码元，77 码点、107 码元的完整快照在 80 字额度下被提前截断。现在规矩、待办标题和整段快照统一按码点判断上限，真正超限的裁剪、标点清理与尾标保持原规则。probe-ambient 从94扩至99项，旧实现96过3败，修后两次99/99；相邻 ambient-view、ctx-hidden、context 64/64、clip 21/21 均通过，定向与根验通过。仅改动态快照拼装，不碰记忆库、静态 section、持久化或正式进程。仅局部与根验，未全量、未push、未发版。

## 0.79.0 修复记录（随 0.79.0 发布） · P707 注入水位报告把读不出的日志说成没有快照

- dream 收尾的注入水位报告读取工作区 dream-debug.log 时原先把异常吞成空列表：覆盖文件存在、日志却读不出来时，会误报这个工作区还没有 inject-snapshot 记录，还让人先跑一轮注入。现在读失败明确报注入日志读不出来，带上日志路径、错误码，并说明这次报不了水位；日志确实未生成或读取成功但没有快照，仍沿用原来的无记录提示，正常水位和建议不变。probe-inject-budget 从63扩至66项，旧实现65过1败，修后两次66/66；相邻 probe-audit 120过0败，定向与根验通过。只改水位诊断提示，不碰日志、预算文件或记忆库。仅局部与根验，未全量、未push、未发版。

## 0.79.0 修复记录（随 0.79.0 发布） · P706 注入增益面板的日志读取失败显式记账

- 增益面板读取 dream-debug.log.old 与当前日志时原先把异常全部吞掉：两代都读不出会误报还没有注入账，旧一代失败而当前可读时又静默少算，读者看不出增益只基于部分日志。现在全部失败明确说读不出来并列文件名与错误码，不编增益；部分可读保留可确认的轮数、条次、字数、阅读增量与提示，并注明另有几份未计入。缺基线、缺库、无日志和两代正常等原有口径不变。probe-leverage 从35扩至40项，旧实现36过4败，修后两次40/40；相邻 injectlog 94/94、spend 43/43、dream-panel 全过，定向与根验通过。只改诊断口径，不碰日志、库、注入或持久化。仅局部与根验，未全量、未push、未发版。

## 0.79.0 修复记录（随 0.79.0 发布） · P705 额度账的日志实测不再吞读取失败

- 注入额度账旁边会把估算与 dream-debug.log 实测并排。日志存在但读取失败时，旧实现清空异常并当成没有日志；一部分可读、一部分失败时又静默只算可读部分。现在全部不可读会明确列文件名与错误码，不冒充没有日志或零注入；部分可读保留已知轮数与字数，并单独注明遗漏的日志份数。估算、原始台账、过滤口径及正常可读路径不变。probe-spend 从39项扩到43项，旧实现40过3败，修后两次43/43；相邻与根验通过。仅局部及根验，未全量、未push、未发版。

## 0.79.0 修复记录（随 0.79.0 发布） · P704 梦账按本地整天收口

- 梦账的按日筛选原先把本地零点当作固定24小时后减1毫秒；夏令时切换日有23或25小时，导致春季切换日多收次日一小时、秋季切换日漏掉当天最后一小时。现在日末取本机时区下一个零点前一毫秒，仍同时包含起止边界；只改日期范围的计算，日志、账本、显示格式和写入都不动。probe-dream-panel 从26项扩到28项，旧实现26过2败，修后两次28/28；相邻四项探针与根验通过。仅局部及根验，未全量、未push、未发版。

## 0.79.0 修复记录（随 0.79.0 发布） · P703 注入账本不再少报未列会话

- 注入账的“其他场次”最多列三场；最近一场整场零字时不进有字集合、不占本场名额，也不进未列余数。旧公式却固定减一，导致有五个有字旧场时写“另有 1 场未列”（实际两场），四个时漏写“另有 1 场”。现在只按有字且不是最近一场的候选数减已列出的场次；最近一场有字时口径不变。只改面板统计文字，不写日志、不动注入或存储。probe-injectlog 从89项扩到94项，旧实现92过2败，修后两次94/94；相邻与根验全过。仅局部及根验，未全量、未push、未发版。

## 0.79.0 修复记录（随 0.79.0 发布） · P702 旧式整理标签不再被误当作会话

- P695 的来源核对把整理账摘要冒号后的首个词直接当会话短标识。旧式描述标签如 legacy-alice-p629 因此被当成另一个会话，关键时窗里的真实整理反被排除，来源又回退成“没找到”。现在只有恰好八位、与真实 shortSessionId 格式一致的标签才参与过滤；无标识旧账保留时间近似，跨会话防冒认不变。现有 audit-hidden 的 P629 两项旧实现失败，修后18/18；gold 的 P695 对照与 audit 其余检查保持通过。仅局部与根验，未发版。

## 0.79.0 修复记录（随 0.79.0 发布） · P701 无签名及短签名 JWT 同样脱敏

- lib/macro/redact.js 的 JWT 规则注释写第三段可短可空，正则却要求至少四字符，末尾边界还会错过空签名后的句点；alg:none 或三位签名令牌会原样穿过扫描与脱敏，提醒也不报告。普通 Bearer 前缀会被更早的规则遮住，隔离用例改用普通字段确证漏检。现在第三段允许为空、以非凭据字符收尾，无签名及短签名都可识别、打码，入库提醒不复述原串；有签名令牌和普通文字保留原行为。probe-redact 扩至79项，旧实现75过4败，修后两次79/79；相邻导出、审计及根验通过。仅局部与根验，未发版。

## 0.79.0 修复记录（随 0.79.0 发布） · P700 专题页的多立场统计与展示归组一致

- 项目专题页把同一争点的异见逐条累加后称作“处立场并存”，三方争点因此报成两处；合法保存的交错主张还会生成重复的争点标题。现在只按实际有争议的争点计数，详情按争点首次出现顺序聚合，保留组内原顺序、全部主张与引证。只改统计和展示，不改来源或保存格式。probe-project-pages 扩至31项，旧实现29过2败，修后两次31/31；相邻与根验全过。仅局部及根验，未发版。

## 0.79.0 修复记录（随 0.79.0 发布） · P699 达标主题页不再被落选临时组吞掉

- 主题页的贪心聚簇先按共享关键词组成临时组，却从种子和第一个候选起就记入已占用。若这组最后不足三条被丢弃，成员仍被占着，之后真正彼此共享两词、足以成页的三条会被这对临时成员拆散，页面完全消失。现在临时组只使用局部记录，达到门槛才占用；配置门槛与两两共享规则不变。probe-topic-pages 扩至55项，旧实现53过2败，修后两次55/55；相邻与根验全过。仅局部及根验，未发版。

## 0.79.0 修复记录（随 0.79.0 发布） · P698 防误删闸按真实字数判断

- lib/macro/revisions.js 的 shrinkGuard 原先用 UTF-16 码元数计算改写前后长度，却把结果称作“字”；含 emoji 的正文会被算成字数的两倍。结果是删除一成多仍可能被当成只删三成而放行，正常的小改也可能被误拦。现已与 rewriteGuard 一致按 Unicode 码点计数，真实报告少了多少字；0.7 比例、allowShrink、纯中文及 ASCII 的原有判断不变。仅局部与根验，未发版。

## 0.79.0 修复记录（随 0.79.0 发布） · P697 注入账读不出来不再误报为空账

- 起点 HEAD 7084bbd0efc7a6162f7ea988160ac6173fba3666，版本仍 0.78.0。改前备份 D:/备份/20261220-132226-p697-unreadable-inject-log/originals-head.zip（25,356,231 B，git archive HEAD），SHA-256 49e8827aef0d65ac529e75116762efac7f2dd259e0261357478875be944fb1b9；.analysis/p697-backup-path.txt 记路径、起点、校验值与还原办法。只改宏观注入账读取及其回归，未写正式库或动 DSH 进程。

- 缺陷：lib/macro/injectledger.js 的 safeRead 遇到任何读取异常都返回空字符串，readInjectPanel 因而把存在但读不动的 dream-debug.log 当成可读的空文件，回执说“日志在，但里面一行注入账都没有”。若旧日志仍可读、当前日志读不动，旧账还能计算，但面板完全不提示漏读了一份。只影响账本诊断的真实性；注入本身、日志内容、统计规则与存储未变。

- 最小修法：safeRead 返回文本和错误码；所有现存日志都读不动时直接明确报份数与读失败，不算成空账；部分读不动时只解析读得到的部分，正常统计并另报漏读份数，提醒读数不完整。普通输出、空记录分支以及带隐藏范围的只读面板均显示提醒，面板 stats 增加 unreadable 计数。正常可读的空文件、无日志、旧格式、坏行、可见范围裁剪和所有统计公式保持原口径。

- 证据与验收：最终探针版 tools/probe-injectlog.mjs 新增 P697a–c。a 把唯一日志路径占成目录，真实触发 EISDIR，旧实现误报无账且无 unreadable；b 旧日志可读并有一条 100 字 hit，当前日志为目录，旧实现虽算出 100 字却不提示读失败；c 正对照是真正可读的空文件，仍报无注入账、unreadable 为 0。旧生产 .analysis/p697-red.log exit1，86 过 3 败（含正对照缺字段）；最终探针版 .analysis/p697-green1.log 337ms、.analysis/p697-green2.log 309ms 均 exit0、89/89。相邻 probe-inject-hidden 15/15、probe-drops 31/31、probe-picks 25/25 均 exit0。只做局部及根验，未全量。

- 工程账：tools/baselines.json 的 probe-injectlog counts86→89、ms170→309、budgetMs30000 不变；236 项合计 counts10453→10456、ms1231983→1232122，根 verify 自身 2039 条已计表内，公开另加根自证 1 条为 10457。未 push、未发版、未同步实装、未重启。

## 0.79.0 修复记录（随 0.79.0 发布） · P696 待补过期提示按当前视角收账

- 起点 HEAD 45b99578d4074bb54b2d9103786be85fb14fc278，版本仍 0.78.0。改前备份 D:/备份/20261220-131230-p696-pending-expired-scope/originals-head.zip（25,352,868 B，git archive HEAD），SHA-256 08966b9d090501a627301c90d2f11961b3a0f65afd7d5e62b867e3d643f4d2a9；.analysis/p696-backup-path.txt 记路径、起点、校验值与还原办法。只改宏观待补面板的统计范围及其回归，未写正式库、未动 DSH 进程。

- 缺陷：pendingReport 的过期计数直接遍历全局 pending.entries，没按工作区归属与隐藏集过滤。当前项目只列一条可见的待补欠账时，只要另有别的工作区或隐藏端点的过期条目，面板就会写“另有 1 条已超过 7 天有效期”；混合夹具里的可见过期仅一条，却被报成三条。只是面板范围串账，readPending 原本就不返回过期项，自动补连、TTL、队列清理或数据库均未受影响。

- 最小修法：过期计数复用活动列表同一套 valid、belongsToWorkspace 与 hiddenHit 判定，仅计当前工作区当前视角可见的过期行；历史无工作区标记的条目继续按原兼容口径归属。未改 TTL、补连流程、写入、锁或底层队列。

- 证据与验收：tools/probe-link-pending.mjs 在 P506 后新增 P696a–d。别区过期、隐藏过期两项应不计入；纯本区可见过期作为正对照仍报一条；三者混合只报本区可见的一条。旧生产 .analysis/p696-red.log exit1，31 过 3 败、正对照通过；修后 .analysis/p696-green1.log 24050ms、p696-green2.log 23879ms 均 exit0、34/34。相邻 probe-link-visibility 22/22、probe-inject-hidden 15/15、probe-relink-pass 21/21 均 exit0。只做局部及根验，未全量。

- 工程账：基线 link-pending counts30→34、ms21752→23879、budgetMs88000 不变；236 项合计 counts10449→10453、ms1229856→1231983，根 verify 自身 2039 条已计表内，公开另加根自证 1 条为 10454。未发版、未 push。

## 0.79.0 修复记录（随 0.79.0 发布） · P695 来源归属核对整理会话

- 起点 HEAD ce6b83257f7c22bf50bc1a504f9f8b427116209f，版本仍 0.78.0。改前备份 D:/备份/20261220-130417-p695-provenance-session/originals-head.zip（25,348,651 B，git archive HEAD），SHA-256 f3fe9e10c59da30bfcb5ed0d6b0450f1465ddd9338c891503dd737a9ae030f87；.analysis/p695-backup-path.txt 记路径、起点、校验值与还原办法。仅改宏观来源推断及其回归，未写正式库或动 DSH 进程。

- 缺陷：provenanceOf 只按 created_at 到 run_at 的零至六小时窗口取最早整理账，而真实整理账已带发起会话短标识。于是会话 aaaa1111 写的记忆，可被它落库后先发生的 bbbb2222 整理冒认；同会话的后续真实整理即使存在也不会被选中。memory_read 等来源回执因而写出错误的封存会话。仅影响推断和展示，不改记忆内容、作者字段、使用统计或可见性。

- 最小修法：仅从真实窗账摘要的 window dream 原因字段后读首个空白分隔令牌作发起会话短标识；读得出来且与 source_session 的短标识不一致时跳过该账，混有时继续找同会话的那轮。没有该格式会话标识的旧式账及既有 probe dream 形状保留原时间近似，不改变存储或整理流程。

- 证据：隔离脚本 .analysis/p695-repro.mjs 用真实 SQLite 临时库、真实格式窗账与 provenanceOf/provenanceNote：只有别的会话的账时旧实现 picked.summary 为 bbbb2222；同时存在 aaaa1111 的账时旧实现仍选较早的 bbbb2222。修后第一种 picked 为 null 并如实保留来源及时间窗措辞，第二种选到较晚的 aaaa1111；leftover=false。正式 tools/probe-gold.mjs 在既有 G16 保留旧式账正对照，新增 P695 的 foreignIgnored 与 matchSelected；旧生产 .analysis/p695-red.log exit1，两个子例均败；修后 p695-green1.log 2977ms、p695-green2.log 2321ms 均 exit0，全部通过，P695 2/2 归属正确。相邻 probe-readonly-no-create 19/19、probe-graph 全过、probe-graph-focus 23/23、probe-chain-hidden 18/18 均 exit0。只做局部及根验，未全量。

- 工程账：probe-gold 计数 38→39、ms 1885→2321、预算 30000 不变；236 项合计 counts 10448→10449、ms 1229420→1229856，根 verify 自身 2039 已计表内，公开另加根自证 1 条为 10450。历史账无可核作者的具体封存清单，本次不迁移、不回填、不猜改既有日志或记忆；应用修复后新查询采用核对规则。

## 0.79.0 修复记录（随 0.79.0 发布） · P694 星图转写出处缓存随文件更新，摘录保留完整字素

- 起点 HEAD 10b2f163b210c43820abba1bed1e4c9bc6ac064c，版本仍 0.78.0。改前备份 D:/备份/20261220-125800-p694-origin-cache/originals-head.zip（25,342,699 B，git archive HEAD），SHA-256 bf03486bcfaab88977649fd957b072816ef2c8caf76c93399063c88897663dd8；.analysis/p694-backup-path.txt 记路径、起点、校验值与还原办法。仅改转写读取及其星图详情调用，未写正式库或动 DSH 进程。

- 缺陷：originOfMemory 以 sessionId|createdAt 缓存全部结果，包括空值；转写已出现但只含较早消息时，后来的用户原话追加也无法让同一进程恢复出处。命中也不含 maxGapMs 和文件版本，窄窗口的空结果会压住宽窗口的正解，宽窗口命中又会越过稍后的窄窗口；转写增长后更近的原话仍返回旧句。Nebula.detail 外层再按 sessionId:createdAt 永久缓存命中，使直接查询与详情不一致。P670 只避开不存在的转写及详情层缓存空值，没有覆盖内层空值和转写增长。另 600 码元出处摘录遇跨界 emoji 会留下孤立高代理，经 JSON/界面显示损坏；只影响出处回执，转写、记忆正文和存储不变。

- 最小修法：转写层的命中缓存键加入 maxGapMs、entry.mtimeMs、entry.size，仅缓存正命中并加 2000 项上限；readUserMessages 的缓存同时核对文件大小；resetTranscriptIndex 清索引及两层读取缓存。详情层不再单独缓存，交给转写层按同一文件指纹判断。摘录在超过 600 码元时改用已有的字素安全 cut 再加原省略号，仍守原宽度，完整放得下不改写。未改转写格式、schemas、筛选真实用户消息的规则、数据库或其它接口。

- 证据：正式 tools/probe-nebula-origin.mjs 保留 P670 七项并增 P694a–h。临时 zstd 转写先含一小时前旧话，再追加近期真实用户帧：a 直接查询从空恢复；b 同一详情引擎补回；c 窄窗先失败再放宽能查到；d 宽窗命中后窄窗仍返回空；e 新建帧中更近原话替换旧句，直接查询及带旧缓存属性的详情一致。f 599 个汉字加 emoji 的摘录保留整簇退到上限并加省略号，结果无孤立代理或 U+FFFD；g 恰好 600 码元整句保留，h ASCII 仍截 600 加省略号。旧实现 .analysis/p694-red.log exit1、9/15，a–f 六项败，P670 七项与 g/h 正对照过；修后 p694-green1.log 693ms、p694-green2.log 614ms 均 exit0、15/15，基线记首轮 693ms。相邻 probe-nebula-text 6/6、probe-nebula-link-unicode 19/19、probe-nebula 178/178、probe-nebula-routes 4/4、probe-nebula-diagnostics 11/11、probe-regions 49/49、probe-host 全过；只做局部与根验，未全量。

- 工程账与还原：现有探针计数 7→15、ms 1518→693，预算仍 30000；236 项合计 counts 10440→10448、ms 1230245→1229420，根 verify 自身 2039 已计表内，对外公开另加根自证 1 条为 10449。vendor/VENDOR.json 重生后仅 nebula 变化：67 文件 / 1579529 B / sha256 21258a4fd6cf4ace。还原时退出隔离测试，只恢复两份转写/星图源码并撤回探针、基线、清单和文档增记；缓存均在内存，旧正式数据无需迁移。

## 0.79.0 修复记录（随 0.79.0 发布） · P693 星图外部来源标签按字素簇截断

- 起点 HEAD 92e28b06825d375c28de41e34ea8b519914d986f，版本仍 0.78.0。改前备份 D:/备份/20261220-125237-p693-adapter-labels/originals-head.zip（25,336,531 B，git archive HEAD），SHA-256 2e7b630b507fc49aefca4a8be45661b5f568133e491284774d6831c90c9418c3；.analysis/p693-backup-path.txt 记路径、起点、校验值与还原办法。未动正式库、DSH 进程或正文。

- 缺陷：vendor/dsh-memory-nebula/lib/host/adapters/util.js 的 firstLine 按 UTF-16 slice 截自动标题；notes.js、ingest.js、sqlite.js 的展示标签也各自 raw slice 到 42。外来源标题中的完整 emoji、肤色修饰符、ZWJ 连字或国旗正好跨在边界时，星图节点的标题或标签留下孤立高代理。旧隔离样本中自动标题为 45 甲后半个 emoji，显式笔记标题、真实推送再扫描、外部 SQLite 标题及无标题回退都给出 half surrogate。影响运行时适配器的显示字段；meow 主库正文、笔记文件、原始标题、未截短的 content 与持久化格式未改。

- 最小修法：firstLine 用已导入的字素安全 cut(s, max) 先取可保留的头部，跨出原上限时才加原有省略号；notes 的 label、ingest 与 sqlite 的 label 统一为 cut(shown, 42) 加原有限长判断的省略号，其中 shown=title||content。保留 46/42 个 UTF-16 单元上限、ASCII 截法与当前显示行为，不拿旧库做迁移，不改变图算法或记忆存储。

- 证据：.analysis/p693-repro.mjs 自建临时来源与临时 DSH_HOME；旧 p693-repro.log 见 firstLine 与三路标签 lone:true，修后 p693-repro-after.log 全部 lone:false。正式 tools/probe-nebula-adapter-labels.mjs 九项 P693a–i：a/b/c 校验自动标题、emoji 恰好落界与 ASCII；d/e/f 实际扫描 JSON 笔记的自动标题、显式肤色标题、恰好 42 码元与 ASCII 标签；g 真实 appendIngest 落盘再 scan，保留人物 ZWJ 且标签整簇退让；h/i 真实临时 SQLite 的两列分别验证标题列与无标题正文回退的国旗标签。旧实现 .analysis/p693-red.log exit1 为 3/9，a/d/e/g/h/i 六项败，b/c/f 正对照过；修后 p693-green1.log 与 p693-green2.log 均 exit0、9/9，外部墙钟 479ms / 432ms，基线记首轮 479ms。相邻 probe-nebula-text 6/6、probe-nebula-link-unicode 19/19、probe-nebula-adapter-walk 9/9、probe-nebula-adapter-sqlite 8/8、probe-nebula-ingest 17/17、probe-nebula 178/178、probe-host ALL PASS；只做局部与根验，未全量。

- 工程账与还原：新增探针记入 tools/baselines.json，counts 9 / ms 479 / budgetMs 30000；基线从 235 项合计 counts 10431 / ms 1229766 变为 236 项 counts 10440 / ms 1230245，根 verify 自身 2039 已计在表内，对外公开口径另加根自证 1 条为 10441。vendor/VENDOR.json 重生后仅 nebula 变化：67 文件 / 1579334 B / sha256 7e002e15958c5e1fb01a8e4dbec27d48de555235b077908f0e7da230e8be4937。还原时退出隔离测试，只恢复四份适配器源码并撤回本轮新探针、基线/清单与文档增记，回到备份起点；不改正式数据。

## 0.79.0 修复记录（随 0.79.0 发布） · P692 星图事件载荷按字素簇安全限长

- 起点 HEAD bb7287672315225c55eb64217ab6554686e29126，版本仍 0.78.0。改前备份 D:/备份/20261220-124450-p692-nebula-event-payload/originals-head.zip（25,331,742 B，git archive HEAD），SHA-256 274AD8F1314E5B429E26CA4D05E9E6F003E1A468CCC5EE23DFB9CAC8484D8ECA；.analysis/p692-backup-path.txt 记路径、起点、校验值与还原办法。仅改 vendor/dsh-memory-nebula/lib/host/store.js 的事件限长一行，扩展正式探针并更新基线、清单与台账；未动正式库或 DSH 进程。

- 缺陷：logEvent 把真实调用方传入的对象先 JSON.stringify，再用 String(text).slice(0,1000) 截成前缀。P690 已让 addLink/addMute 的备注按字素安全限到 2000，但备注序列化后很长；当 😀 的高代理正好落在索引 999 时，旧事件切片留下半个代理，SQLite 回读为 U+FFFD。肤色 ZWJ 组合跨界还会留下看似合法但语义残缺的半截人物序列，不一定会出现替换字符。影响事件旁表的持久化载荷与 GET /events 的回读；原备注、连边/屏蔽记录及图拓扑不受这次截断影响。

- 最小修法：store.js 已导入 host/text.js 的 cut，logEvent 写入值改为 cut(String(text || ""),1000)。沿用完整字素簇边界与 1000 个 UTF-16 单元上限；完整放得下的 emoji 继续保留，放不下的簇整枚退让，ASCII 与完整落界的普通文本结果不变。不改事件字段、保留最近 2000 条的清理规则、返回形状或数据库结构，也不回填历史事件里的替换字符。

- 证据：临时 DSH_HOME 的 .analysis/p692-repro.log 走真实 addLink：备注完好，序列化长 1005，索引 999/1000 为代理对 d83d/de00；旧事件长 1000、含一个替换字符且被 listEvents 原样读出。修后 .analysis/p692-repro-after.log 事件长 999、wellFormed、replacementCount 0、十六进制尾部不再有 EFBFBD，临时目录已清。正式 tools/probe-nebula-link-unicode.mjs 14→19（P692a–e）：a/b 用真实 addLink/addMute 验证备注落盘与事件回读一致，e 验证多码元 ZWJ 肤色组合整个退让，c/d 验证恰好放下的表情与纯 ASCII 上限不变。旧实现 .analysis/p692-red.log exit1 为 16 过 3 败（a/b/e 败，c/d 过）；修后 p692-green1.log、p692-green2.log 均 exit0 19/19，墙钟 2116ms / 1010ms，基线取首轮 2116ms。相邻 probe-regions 49/49、probe-nebula 178/178、probe-nebula-text 6/6、probe-host ALL PASS。

- 工程账与还原：基线 probe-nebula-link-unicode 从 counts 14/ms 1704 改为 counts 19/ms 2116，budgetMs 30000 不变；235 项合计 counts 10426→10431、ms 1229354→1229766，根 verify 自身 2039 已计表内，对外公开口径另加根自证 1 条为 10432。厂商清单重生后仅 nebula 变化：67 文件 / 1579231 B / sha256 dc10caefb0932c6781aea84aa002043e6ef18c01ac1a8be9e8d47241cb310e48。还原时退出隔离测试，只取备份内旧 store.js 并撤回 P692 的探针、基线/清单与文档增记，即可回到起点；不拿备份覆盖正式数据。

## 0.79.0 修复记录（随 0.79.0 发布） · P691 补齐真实自动发现入口的字素安全短键

- 起点 HEAD a85e971354ca76b290fe4509072d7614c6d25d1b，版本仍 0.78.0。改前备份 D:/备份/20261220-124000-p691-adapter-key/originals-head.zip（25,326,536 B，git archive HEAD），SHA-256 FEFB43D96DEA990997A8FB47C58E5C30D2A88B9E1202A412B2BD51FF19E182E9；.analysis/p691-backup-path.txt 记路径、起点、校验值与还原办法。仅改适配器共用 util.js、扩展正式探针、重生厂商清单；未动正式库或 DSH 进程。

- P690 的覆盖缺口：星图运行时 nebula.js 的 computeSignature 调 adapters/index.js 的 discoverSources，meow.detect 用 adapters/util.js 的 slugKey 做 store.key，scanSteps 再把 store.key 放进节点 id 与 ws。该 helper 仍是 UTF-16 slice(0,24)。P690 只改了 sources.workspaceKey 和 portability 的复制实现，正式探针的「真实建图」用的是手造节点与直接 helper，因此上轮报告的范围过宽。真实自动发现中，标题为 23 个「甲」加一枚 😀 再跟尾巴时，旧 store.key 长 24、尾码元为孤立高代理 d83d；两个扫描节点的 id/ws 同样带坏字符。用该节点 id 写手工边，SQLite 回读成 U+FFFD，sameA=false；隔离库本有两条边记录且图里 explicit=0。与已修的其他入口生成的 23 码元安全键也不一致。

- 最小修法：vendor/dsh-memory-nebula/lib/host/adapters/util.js 导入 ../text.js 的 cut；slugKey 保留原 trim、空值 fallback 与去保留字符规则，只把最后的硬切改为 cut(raw.replace(...),24)。自动发现的 meow store.key、节点 id/ws、会话账和共用 slugKey 的笔记、SQLite、外部 ingest 命名入口因此共享完整字素边界保护；不改 schema、子图算法、已有键的映射或数据库内容。ASCII 清洗与 24 码元上限不变，只放不下的 emoji 整枚退让。

- 证据：原隔离 scratch .analysis/p691-repro.log 明确打出 lone=true/high=d83d、sameA=false、storedReplacement=true、explicit=0，finally 已清临时库。正式 tools/probe-nebula-link-unicode.mjs 从 9 项扩至 14，P691a–e 覆盖 slugKey 及 ASCII 正对照、真实 discoverSources 的键一致、真实 scanAll 的节点 id/ws、真实 SQLite 手工边往返与 buildGraph 显式边保留。改前 .analysis/p691-red.log exit1：10 passed / 4 failed，a–d 全败、e 正对照过。修后 .analysis/p691-green1.log 与 p691-green2.log 均 exit0 14/14，外部墙钟 1704ms / 824ms，基线取 1704ms；修后原 scratch .analysis/p691-repro-after.log 为 units=23、lone=false、equalSafe=true、rows=1、sameA=true、storedReplacement=false、explicit=1、leftover=false，exit0。相邻 probe-nebula 178/178、probe-host ALL PASS、probe-nebula-adapter-walk 9/9、probe-nebula-ingest 17/17、probe-nebula-adapter-sqlite 8/8 全过。

- 工程账与还原：tools/baselines.json 的 probe-nebula-link-unicode 从 counts 9/ms 1716 改为 counts 14/ms 1704，budgetMs 30000 不变；235 项合计 counts 10426、ms 1229354，根 verify 自身 2039 已计在表内，对外公开口径另含根自证 1 条为 10427。vendor/VENDOR.json 重生后仅 dsh-memory-nebula 变更：67 文件 / 1579235 B / sha256 f14b92df6e56a2f762e63df5ed322ef6ebedcc3ebe4b8643305b6755eac9ee0a。还原时退出测试，只取备份内旧 adapters/util.js 并撤回 P691 的探针扩展、基线/文档增记与厂商清单改动；可 git restore --source=HEAD -- 相关文件回起点。旧已落成 U+FFFD 的未自动回填，正式库未被本轮测试触及。

## 0.79.0 修复记录（随 0.79.0 发布） · P690 星图工作区键与连线备注保留完整字符

- 起点 HEAD 812d3e88018477fe912c24b83352f97a349d635e，版本仍 0.78.0。改前备份 D:\备份\20261220-123159-p690-nebula-link-unicode\originals-head.zip（25,318,671 B，git archive HEAD），SHA-256 30b5e15fb008c6352273469d29e0fb12a8ec5b715db99529642c507c80c1e561；.analysis/p690-backup-path.txt 记路径、起点、校验值与还原办法。改 lib/macro/portability.js、vendor/dsh-memory-nebula/lib/host/sources.js、store.js，新增 tools/probe-nebula-link-unicode.mjs 并重生厂商清单；未动正式记忆库或 DSH 进程。

- 缺陷：星图 workspaceKey 按 UTF-16 slice(0,24) 取工作区短键，备注按 slice(0,2000) 入库。完整 emoji 恰跨边界时留下孤立高代理；运行时节点 id 带孤立代理，而 SQLite 将其写为 U+FFFD，于是同一条手工连线回读后两端键对不上节点，真实 buildGraph 跳过整条显式边；addLink/addMute 的回执仍是未安全截断的文本，和落库值不一致。portability.workspaceKeyOf 复制同样的硬切，恢复连线会写出带替换字符的节点对。影响人工策展的拓扑、备注及搬运恢复；不改原记忆正文、层级、归档或状态，不自动改写既有 U+FFFD。

- 最小修法：vendor sources.js 复用 host/text.js 的 cut，workspaceKey 对去空白后的标题按 24 个 UTF-16 码元上限、按完整字素簇边界截断；vendor store.js 的 noteText 用同一个 cut 截到 NOTE_MAX 2000。lib/macro/portability.js 直接导入该 cut 别名用于 workspaceKeyOf，确保星图与可搬运层不再各写一套近似算法。普通 ASCII/BMP 与完全放得下的 emoji 保持原样，只放得下一半的簇整枚退让；不改 schema、图算法、压缩/省略规则或数据库历史。

- 证据：新探针九项，旧实现 4 过 5 败（工作区键孤立代理、恢复 id 失配、长备注入库替换、真实建图 explicit=0、屏蔽备注失配；普通 BMP、完整落界表情、完全放得下的长备注、纯 ASCII 作正对照通过）。修后 .analysis/p690-green1.log、p690-green2.log 均 exit0 9/9，第二轮外部计时 1716ms。原始隔离复现从 explicit=0 变为 explicit=1，回执/落库/恢复无替换；相邻 probe-import-links、probe-nebula 178/178、probe-host、probe-nebula-text 6/6 全过。仅改后定向入口与根验，未全量。

- 工程账与还原：tools/baselines.json 新增 counts 9、ms 1716、budgetMs 30000；235 项合计 counts 10421、ms 1229366，根 verify 自身 2039，对外含根自证与公开数 10422。文档及骨架同步，vendor/VENDOR.json 仅 nebula 哈希/字节变化（67 文件、1,579,043 B）。还原退出测试后只取备份旧 sources.js、store.js、portability.js 与相关登记/文档，撤回本轮新增探针并重生骨架；不拿旧库覆盖正式数据。已落库替换字符的原键不可自动还原，旧断边/坏备注需另行重新策展。

- 后续校正（P691）：本轮的自动发现覆盖判断过于乐观。真实星图经 adapters/meow 发现与扫描，slugKey 仍硬切；上面的「真实建图」证据是手造节点加 SQLite 往返，不能代表发现入口。P691 已在共用适配器键处补齐，详见本条之前的 P691 维护记录。
## 0.79.0 修复记录（随 0.79.0 发布） · P689 自动巩固与取代的派生文字保留完整字符

- 起点 HEAD 46bb505b7df6f0a826c5f1f3ee725f87d71ed85e，版本仍 0.78.0。改前备份 D:\备份\20261220-122126-p689-maintenance-unicode\originals-head.zip（25,311,296 B，git archive HEAD），SHA-256 b7cb1cf4f36c393a7c54f98e69e7bd309f71d93601840566ad188a376df85f2a；.analysis/p689-backup-path.txt 记路径、起点、校验值与还原办法。只改 lib/macro/defs/remember.js、lib/macro/defs/read.js，新增 tools/probe-maintenance-unicode.mjs；未动 vendor、正式记忆库或 DSH 进程。

- 缺陷：自动巩固的摘要把用户正文和项目名按 UTF-16 码元硬切。headOf 取 40 码元写进派生的小标题，clipSummaryText／fitSummaryHead 又在总上限 300 处按码元切；完整 emoji 正跨在切点时先留下孤立高代理，SQLite 落库成为 U+FFFD。显式取代和自动巩固句还会把新正文开头按 24 码元硬切后追加到旧条，引用标题同样可能损坏。影响的是自动写出的派生摘要、引用句和相关回执，不改原条目的主正文与合并/取代策略，也不自动重写已经损坏的历史摘要。

- 最小修法：复用 clip.js 的 cutHead、charCount，headOf 与取代句统一按 Unicode 码点截断；摘要总上限和首行让位改按码点计数，仍保留原上限、说明格式与 ASCII/BMP 输出。read.js 的巩固标记识别上限由 40 放宽到 48 个 UTF-16 单元，覆盖 24 个码点的极端表情抬头，旧标记继续可读。未增依赖、未迁移数据、未改日期或提醒逻辑。

- 证据：新探针七项中六项在旧实现失败（小标题、普通摘要、超长首行、真实自动落库、真实显式取代、新长抬头读回），旧条仍完整且状态不变的阳性对照通过。修后连续两次 7/7，外部计时 1435／1577ms。相邻自动巩固 29/29、巩固可见范围 36/36、取代 48/48、码点截断 16/16 全部通过。定向 --only=probe-maintenance-unicode 通过，未跑全量。

- 工程账：tools/baselines.json 新增该支 counts 7、ms 1435、budgetMs 30000，任务入口 STEPS 与写侧组登记；234 项合计 counts 10412、ms 1227650，根 verify 自身 2039，对外含根自证与文档公开数 10413。公开计数、EVAL 当前健康行、CHANGELOG、INTERNAL、FIX 与骨架同步；最终根验、本地提交见交付回执。还原取备份原件，不导入旧库；历史坏字符需另行重写。
## 0.79.0 修复记录（随 0.79.0 发布） · P688 到期推断不把完成定语误作主句已完成

- 起点 HEAD 42591a603a9660bda1e4a5b77c3bcee7da904051，版本仍 0.78.0。改前备份 D:\备份\20261220-121425-p688-expiry-attributive\originals-head.zip（25,306,767 B，git archive HEAD），SHA-256 0cd49f582e738c49d948f1f5be5f640c2a669a25f94ad0698119a62e5c4191f3；.analysis/p688-backup-path.txt 记路径、起点、校验值与还原办法。只改 lib/macro/expiry.js、tools/probe-expiry.mjs、tools/baselines.json、tools/check-all.mjs 与文档，未操作正式库、运行中的进程或 vendor。

- 缺陷：P683 加入的 CHINESE_DONE_CUE 在整句任意位置匹配「已经／刚／早已＋动作」，inferExpiry 第二道闸门见它命中就当作中文已完成。于是「今天要提交已经写好的报告」「今天要完成已经准备好的方案」「今晚要验收已经交付的模块」「明天要检查已经上线的服务」「明天必须提交刚刚准备好的材料」「明天要发布已经完成的版本」「后天要提交刚写好的说明」「今天要完成对已经写完的报告的复核」「下周五要检查早已写好的脚本」都被完成定语误伤，正文推断返回空，memory_expiry 旁表与提醒因此漏记。只影响正文推断的到期，不改正文、状态、可见性或显式提示，解析器本身能正确算出这些日期。

- 最小修法：在 lib/macro/expiry.js 新增 CHINESE_DONE_MODIFIER，只认「已经／已／刚／刚刚／方才／早已／早就＋动作＋可选补语＋的」作定语；inferExpiry 的 cnAction 先对这一定语做词面剥离，再把剩余整句交给原有 CHINESE_DONE_CUE。带「把」的完整完成句、动补加「了」、过去复盘和既有英文规则都不放行；未改 parseExpiryHint、日期算法、义务/计划闸门、显式 expires_hint、旁表结构或提醒策略，无新依赖或迁移。

- 验证：tools/probe-expiry.mjs 在 P683 后新增 P688a–e 五项，共 155 条。a 九句带完成定语的待办推断出正确本地日末；b 七句「今天已经写完报告」「今天的报告已经写完了」「今天已经把写好的报告交上去了」「今天刚交付了版本」「今天做完了复盘」「今天已经完成了报告」「昨天已经写好的报告今天提交了」全为空；c 三句不带定语的普通待办正对照；d 固定 2026-12-20 12:00 的 expiryAfterWrite 结果含 inferred 与当天日末；e 真实 memory_remember 不传提示仍自动记下当天到期。旧实现 .analysis/p688-red.log exit1，3 组失败（a、d、e），b/c 正对照通过。中间规则一度把「把」并入可剥离定语，p688-green1 暴露历史完成句误放行，收紧规则后才转绿；最终 .analysis/p688-green1.log、p688-green2.log 均 exit0 ALL PASS 155/155（4524/3886ms，3886ms 入基线）。相邻 p688-adj-expiry-only.log 7/7、p688-adj-date-anchor.log 20/20、定向探针与根验另核。仅局部和根验，未全量、未 push、未发版、未同步实装或重启。

- 工程账：只更新 tools/baselines.json 的 probe-expiry 为 155 条 / 3886ms，budgetMs 仍 30000；233 项合计 counts 10405、ms 1226215。根 verify 自身基线 2039，对外实测含自证 1，公开文档目标 10406。旧旁表不自动倒改；本修只让后续写入与更新按正确主句时间推断。还原：解压 originals-head.zip 到隔离目录，只取上述源码、探针、基线、check-all 与文档覆盖还原位置并重生骨架；不要用旧备份覆盖其它修复或正式记忆库。最终提交号见交付回执。

## 0.79.0 修复记录（随 0.79.0 发布） · P687 成本榜与快照示例标题按完整码点收口

- 起点 HEAD aefc7f5374435b13964625dcd1e4caf021261f41，版本仍 0.78.0。改前备份 D:\备份\20261220-120808-p687-panel-title-unicode\originals-head.zip（25,302,411 B，git archive HEAD），SHA-256 c861dcec4e87d0f4e1e76d8156e040f4c9ec776077800ed5429ef84f67506838；.analysis/p687-backup-path.txt 记路径、起点和校验值。只改 lib/macro/spend.js、lib/macro/snapshot.js、tools/probe-spend.mjs、tools/probe-snapshot.mjs、tools/baselines.json、tools/check-all.mjs 与文档，未操作正式库、运行中的进程或 vendor。

- 缺陷：成本榜 shortTitle 用 slice(0, 28)，快照对比 shortTitle 用 slice(0, 24)，都是按 UTF-16 码元而非完整字符截断。标题第 28/24 位恰是 😀 的高代理时，memory_admin(action="budget") 的成本榜行、compareLines 的「新写的例如」会留下孤立代理并接省略号，终端或界面显示为坏字符；连续 28 个 emoji 也会被误当成 56 位而提前截短。只影响展示，不改记忆正文、标题原值、统计、排序或快照内容。

- 最小修法：两处引入现有 lib/macro/clip.js 的 cutHead，分别按 Unicode 码点取前 28、24 个；超过上限才追加省略号，短于或等于上限原样返回。未改 clip.js、成本估算/归档/可见性、快照读写/对比/复原或 vendor，无迁移，旧记忆标题无需重写。

- 验证：probe-spend 原 35 条增为 39（P687a–d：DB 真实标题到 admin(budget)、标题空回退正文、28/29 个 emoji 与 ASCII 28/29 边界）；probe-snapshot 原 71 条增为 74（P687e–g：对比示例 23 甲+emoji、24/25 个 emoji、ASCII 24/25 位）。旧实现 .analysis/p687-spend-red.log exit1 36 过 / 3 败（a/b/d），.analysis/p687-snapshot-red.log exit1 72 过 / 2 败（e/f）；c 与 g 正对照通过。修后 .analysis/p687-spend-green1.log、p687-spend-green2.log 均 exit0 39/39；p687-snapshot-green1.log、p687-snapshot-green2.log 均 exit0 74/74。第二轮外部计时 2514/11312ms 入基线，budgetMs 均仍 30000。

- 相邻与边界：.analysis/p687-adj-clip.log exit0 16/16；p687-adj-budget.log exit0 57/57；p687-adj-snapshot-cli.log exit0 30/30。探针只用自建临时目录；独立复现脚本已回收其临时库。只做局部和根验，未全量、未 push、未发版、未同步实装或重启。

- 还原：解压 originals-head.zip 到隔离目录，只取上述源码、两支探针、基线、check-all 与文档覆盖还原位置并重生骨架；或按该维护提交的父提交恢复对应文件。不要用旧备份覆盖其它修复或正式记忆库。最终提交号见交付回执。

## 0.79.0 修复记录（随 0.79.0 发布） · P686 预计算问句摘要按完整码点收口

- 起点 HEAD a10b71063192075f5965310749b0fe780f0db6b0，版本仍 0.78.0。改前备份 D:\备份\20261220-120252-p686-precomputed-query-unicode\originals-head.zip（25,299,263 B，git archive HEAD），SHA-256 A4ED7F40605B5C5943631088109BC308D7ECA00942673D3BCF894C2F4200463F；.analysis/p686-backup-path.txt 记路径与还原办法。只改 lib/macro/precomputed.js、tools/probe-precomputed.mjs、tools/baselines.json、tools/check-all.mjs 与文档，未操作正式库、运行中的进程或 vendor。

- 缺陷：lib/macro/precomputed.js 的 precomputedBump 与 precomputedStore 把问句摘要直接 String(...).slice(0, 200) 后存进预计算缓存文件。用户问句在第 200 个 UTF-16 码元处碰到完整 emoji 时，切片留下孤立高代理，JSON 序列化写入的是半个字符的转义，统计预览及缓存条目的审计问句因此损坏。只影响旁表的摘要字段，命中 id、排序、回执正文、旧条失效与缓存命中均不受影响，也不改原记忆。

- 最小修法：复用现有 lib/macro/clip.js 的 cutHead，以 Array.from 的 Unicode 码点计数截到 200；统计与条目两处同步替换。保留 200 上限、短句原样、正文和其它字段，查询键未改，无新依赖，无须迁移或重建缓存。

- 验证：probe-precomputed 在 P660 后新增 P686a–e 五项，共 83 条。a/b 检查统计与条目摘要都保留完整 emoji；c 检查 ASCII 仍截 200、短句原样；d/e 经真实检索预热三轮与第四次缓存命中核对落盘统计和条目。旧实现 .analysis/p686-red.log exit1，79 过 / 4 败，a/b/d/e 真失败、c 通过；夹具首轮键位笔误已先修正。修后 .analysis/p686-green1.log、p686-green2.log 均 exit0 83/83；外部计时 1886/1218ms，1218ms 入基线，budgetMs 30000 不变。

- 相邻：.analysis/p686-adj-clip.log exit0 16/16；p686-adj-readonly.log exit0 19/19；p686-adj-search-hygiene.log exit0 7/7。定向 check-all --only=probe-precomputed.mjs exit0 1/1、83 条与基线一致。仅局部与根验，未全量；探针临时库自建并回收，未读改正式数据。

- 还原：解压 originals-head.zip 到隔离目录，只取 lib/macro/precomputed.js、tools/probe-precomputed.mjs、tools/baselines.json、check-all 与文档覆盖还原位置，再重生骨架；或按该维护提交的父提交恢复相应文件。其它修复与历史记录保留。最终提交号见交付回执。

## 0.79.0 修复记录（随 0.79.0 发布） · P685 取代链不再误认同前缀的公开条目

- 起点 HEAD 82bdcda6ac6a7e54a1192ca52b8d71d1f549693e，版本仍 0.78.0。改前备份 D:\备份\20261220-115800-p685-hidden-prefix\originals-head.zip（25,294,612 B，git archive HEAD），SHA-256 157e0c3f1f6d343bcf268eae2d44600fa4498c948e028d5c2ac5fbdcbb82e0e1；.analysis/p685-backup-path.txt 记路径与还原办法。只改 lib/macro/chain.js、tools/probe-chain-hidden.mjs、verify.mjs（同步四态源码自检）、tools/baselines.json、tools/check-all.mjs 与文档，未操作正式库、运行中的进程或 vendor。

- 缺陷：lib/macro/chain.js 的 successionOf 先把隐藏行滤掉，再在可见行里找取代标记所指的同前缀条目。旧库里的八位标记若同时命中一条无关的公开条目和一条属于别人 private 的真接手者，可见候选恰好一条时旧逻辑直接判 exact；于是回执和 why 把公开条目的唯短前缀说成接手者，并建议用户去改它。若隐藏与公开条目开头都相符，旧逻辑也会任选唯一可见的那条；只读解释因此错误归因，原库内容、状态和可见性本身未被篡改。

- 最小修法：同一轮扫描保留 universe（截到 asOf 为止的全库行，含隐藏），可见集 all 仍从它筛出。取代标记的 samePrefix、开头匹配 matched 与歧义判断都在 universe 上做；exact 只允许 matched 恰好一条且可见，该条隐藏时为 hidden，无任何开头命中为 absent，多条无法区分是 ambiguous。纯标记命中的 hidden/absent/ambiguous 分支保留，新写入的长唯短前缀与旧八位标记都走同一规则。没有改取代写入、短 id 分配、隐藏集合、权限或任何检索排序，也不需要迁移记忆。

- 验证：probe-chain-hidden 在 P369 后新增 P685a–f 六项，共 18 条。a/b/c 用真实临时库和隐藏集验无关公开同前缀时状态 hidden、回执与 why 都说 private 且不点名公开条目；d 验公开两条按开头仍认出实际接手者；e 验隐藏与公开同开头时只能 ambiguous；f 验按开头筛后唯一可见者仍为 exact。改前独立工作树最终红 .analysis/p685-red-final.log exit1，14 passed / 4 failed，仅 a/b/c/e 真实失败，d/f 正对照过。修后 .analysis/p685-green1.log、p685-green2.log 均 exit0 ALL PASS 18/18；外部计时 2890/1594ms，1594ms 入基线，budgetMs 30000 不变。

- 相邻：.analysis/p685-adj-chain-asof.log exit0 ALL PASS；p685-adj-validity.log exit0 17 passed；p685-adj-audit-hidden.log exit0 18 passed；p685-adj-private.log exit0 ALL PASS。定向 check-all --only=probe-chain-hidden.mjs 通过，1/1、18 条与基线一致。仅局部、相邻与根验，未全量；探针临时库自建并回收，未读改正式数据。

- 还原：解压 originals-head.zip 到隔离目录，只取 lib/macro/chain.js、tools/probe-chain-hidden.mjs、tools/baselines.json 与 check-all/文档覆盖还原位置，再重生文档骨架；或按该维护提交的父提交恢复相应文件。其它修复与历史记录保留。最终提交号见交付回执。

## 0.79.0 修复记录（随 0.79.0 发布） · P684 项目画像与预算说明前保留完整 emoji

- 起点 HEAD dd099cfc87228191c17dfd051967354f1d529fc6，版本仍 0.78.0。改前备份 D:\备份\20261220-114643-p684-project-profile-unicode\originals-head.zip（25,290,397 B，git archive HEAD），SHA-256 BF588ECE5BAE44BFC271325368B93874043BAF13D1E693F352CCFA9F75DF0D6E；.analysis/p684-backup-path.txt 记路径与还原办法。只改 lib/macro/projectprofile.js、lib/macro/defs/project.js、tools/probe-project.mjs、tools/baselines.json、tools/check-all.mjs 与文档，未操作正式库、运行中的进程或 vendor。

- 缺陷：lib/macro/projectprofile.js 的 buildProjectProfile 在预算收口时直接 text.slice(0, cap - 1)，lib/macro/defs/project.js 拼「明细被预算收掉」说明前也直接 profile.slice(0, room)。项目名长到首行本身超预算且含 emoji 时，切点可能正落在一对 UTF-16 代理之间；画像和 memory_project 回执因此带孤立高代理，显示为破损字符或转义残片。只影响派生只读回执，不改库里正文、项目名或可见范围；ASCII 长名与预算内正常 Unicode 条目不受影响。

- 最小修法：两处都以 UTF-16 预算为原有口径，只在切点前最后一个码元是高代理（0xD800–0xDBFF）时把末端后退一位，保留整枚 emoji；外层仍先截到 room，再拼原有省略号和预算说明。没有改 `clip.js` 的码点口径、画像字段/排序/发布会话筛选、工具选区或预算大小，也没有用正则重写既有正文。

- 验证：probe-project 在 P683 后新增 P684a–d 四项，共 282 条。a 直接用 buildProjectProfile 处理 87 枚 😀 的长项目名，期望首行保留 86 枚完整 emoji 后加省略号；b 用临时真库与真实 memory_project 工厂、budget=180 走完整出口，期望画像仍有完整 emoji、保留预算说明且长度不超限；c ASCII 长名逐字保持原 170 字行边界收口；d 预算内的 emoji 项目名与正文保持原样、不加省略号。旧源码正式红 .analysis/p684-red-final.log exit1，仅 a、b 失败，实测长度 180，倒数第二码元为 d83d，b 的切点紧邻预算说明前；c、d 正对照通过。修后 .analysis/p684-green1.log、p684-green2.log 均 exit0 ALL PASS；两次外部直接计时 27159/20337ms，20337ms 入基线，budgetMs 64000 不变。

- 相邻：.analysis/p684-probe-project-alias.log exit0 20 passed；p684-probe-project-filter.log exit0 18 passed/0 failed；p684-probe-project-pages.log exit0 28 passed/0 failed；p684-probe-project-readonly.log exit0 10 PASS/0 FAIL；p684-probe-project-scope.log exit0 13 passed；p684-probe-search-versions.log exit0 120 passed/0 failed；p684-probe-fusion.log exit0（融合层探针见日志）。仅局部、相邻与根验，未全量；探针临时库自建并回收，未读改正式数据。

- 还原：解压 originals-head.zip 到隔离目录，只取上述两个生产文件、探针与旧基线覆盖还原位置，再重生文档骨架；或按该维护提交的父提交恢复相应文件。其它修复与历史记录保留。最终提交号见交付回执。

## 0.79.0 修复记录（随 0.79.0 发布） · P683 中文完成陈述不再误记到期

- 起点 HEAD e54dc5d8e2e6a3ada95135b2158f489b160f4768，版本仍 0.78.0。改前备份 D:\备份\20261220-113822-p683-expiry-past\originals-head.zip（25,286,821 B，git archive HEAD），SHA-256 9f604c04ae722afd4297338373822e1246ce1303c405ba9d9ea277f345d229d6；.analysis/p683-backup-path.txt 记路径。只改 lib/macro/expiry.js、tools/probe-expiry.mjs、tools/baselines.json、tools/check-all.mjs 与文档，未操作正式库、运行中的进程或 vendor。

- 缺陷：inferExpiry 的中文相对日期规则只问同一分句是否出现裸动作词。ACTION_CUE 中的单字「约／交／发」会命中「大约／交通／发现」，「完成／做／处理」又不区分已做与要做；「今天做完了复盘」「今天已经把报告发出去了」等完成陈述被当未来承诺，memory_remember 自动写 inferred 到期旁表，之后误提醒并被检索压后。正文事实仍保存，未改 status 或删除内容。

- 最小修法：中文动作词收窄为具体任务，容易误中的单字只作任务动词，并另用 CHINESE_DONE_CUE 识别「已经／刚」加动作或「动作（含补语）＋了」的完成态；只有未标完成的动作才可配相对日期推断。计划语气只给「写／买／联系／安排／去」等开放动作补证据，保留明确义务与未来任务。不带完成标记的短句可能兼指计划或日记，维持既有规则，不靠猜测改写用户语义。英文规则、parseExpiryHint、显式提示、日期算法、旁表 DDL 与压后策略未动。

- 验证：probe-expiry 在 P682 后新增 P683a–e 五项，共 150 条。旧源码正式红 .analysis/p683-red.log exit1：P683a 的八句负例（完成报告、做完复盘、发现边界问题、交通、大约三十度等）全得今天，P683c 固定时钟写后旁表落入 inferred，P683d 真实 memory_remember 也写入到期；P683b 六种正向承诺和 P683e 真实写入当时已通过，作为不能收窄过头的正对照。修后 .analysis/p683-green1.log、p683-green2.log 均 exit0 ALL PASS；外部直接计时 4614ms 入基线，budgetMs 30000 不变。

- 相邻：.analysis/p683-probe-expiry-only.log exit0，ALL PASS 7 passed；p683-probe-date-anchor.log exit0，ALL PASS 20/20。仅局部、相邻与根验，未全量。正式通过轮临时目录自行清理，未残留；不改正式数据。

- 还原：解压 originals-head.zip 到隔离目录，只取 lib/macro/expiry.js、tools/probe-expiry.mjs 覆盖还原位置，再恢复旧基线并重生文档；或按该维护提交的父提交恢复相应文件。其它修复与历史记录保留。最终提交号见交付回执。

## 0.79.0 修复记录（随 0.79.0 发布） · P682 收紧英语到期推断的动作语境

- 起点 HEAD c9ec261897ddf291b693cb2bf7a10c06195c5aee，版本仍 0.78.0。改前备份 D:\备份\20261220-112829-p682-expiry-noun-actions\originals-head.zip（25,282,566 B，git archive HEAD），SHA-256 74d4752eac54c629f8040283303775c74ee58fc2ea02a0db671eb36c7b629e07；.analysis/p682-backup-path.txt 记路径。只改 lib/macro/expiry.js、tools/probe-expiry.mjs、tools/baselines.json、tools/check-all.mjs 与文档，未操作正式库、运行中的进程或 vendor。

- 缺陷：P681 为了让英语相对承诺过闸门，把 release、review、meeting、check、presentation 等裸形与屈折形式无条件视作动作。它们在英语里也常用作事件名词，于是「The meeting today was useful.」「The release today went smoothly.」「The final review today was positive.」乃至「Did you review the report today?」全被 inferExpiry 认成当天要做的事；memory_remember 会写 inferred 到期旁表，之后触发提醒并在检索里压后。这不是正文丢失，而是把已完成的事件回顾误读为未来承诺。

- 最小修法：中文 ACTION_CUE 保持原词表；英语拆到 EN_ACTION_CUE，仅在需要/计划/想做 to、have/has to、going/gonna to、情态动词后接动作原形、be 助动词后接进行时、please/kindly 后接原形、或句首带宾语引导词（含 to/with/for/by/on）的祈使句里认作要做的事。普通现在时与裸名词不再单独作动作证据；parseExpiryHint、日期算法、显式提示优先、旁表 DDL 与压后策略不变。

- 验证：probe-expiry 在 P681 后新增 P682a–d 四项，共 145 条。旧源码正式红 .analysis/p682-red.log exit1：P682a 列出的十三种事件复盘、过去问句全部得到 2026-12-20；P682c 固定时钟写后旁表实际落盘 inferred；P682d 真实 memory_remember 也生成到期旁表。P682b 七种明确承诺当时已通过，作为不能收窄过头的正对照。修后 .analysis/p682-green1.log、p682-green2.log、p682-time1.log、p682-time2.log 均 145 PASS / exit0；直接计时 3846ms，取入基线，budgetMs 30000 不变。

- 相邻：.analysis/p682-expiry-only.log exit0，7 passed；p682-ambient.log exit0，94/94 PASS；p682-precomputed.log exit0，78 passed / 0 failed。仅局部、相邻与根验，未全量。自建红测临时目录已对照日志清理并确认不存在。

- 还原：解压 originals-head.zip 到隔离目录，只取 lib/macro/expiry.js、tools/probe-expiry.mjs 覆盖还原位置，再恢复旧基线并重生文档；或按该维护提交的父提交恢复相应文件。表内其它修复与历史记录保留。本轮未提交前不写最终提交号，最终见回执。

## 0.79.0 修复记录（随 0.79.0 发布） · P681 英文相对期限也进入正文到期推断

- 起点 HEAD 1ea0ba7a，版本仍 0.78.0。改前备份 D:\备份\20261220-112037-p681-english-expiry\originals-head.zip（25,277,507 B，git archive HEAD），SHA-256 a7f96afb0d4f4e15acebc8c9bec4a58805b3dadaf310c292155d4d7fe28b13c9；.analysis/p681-backup-path.txt 记路径、HEAD 与还原命令。只改 lib/macro/expiry.js、tools/probe-expiry.mjs、tools/baselines.json、tools/check-all.mjs 与文档，未操作正式库、运行中的进程或 vendor。

- 缺陷：parseExpiryHint 已支持英文 next 星期、in N days 和中文带星期/礼拜的下周日期，但 inferExpiry 第二道闸门自己维护的 RELATIVE_CUE 更窄，漏掉这些解析器认得的说法；ACTION_CUE 只有中文，纯英文「相对日期 + 要做的事」到不了解析器。另 today/tonight/tomorrow 被锚定句首，Send the invoice tomorrow 这种自然句尾写法即使过了闸门也解析为空。实际 memory_remember 只写正文，不记到期旁表，后续缺少到期提醒与检索压后；正文和状态未损坏。

- 最小修法：RELATIVE_CUE 直接由 REL_TOKEN 构造，两边不再各自维护；ACTION_CUE 增补 need/have/plan to 与常见交付、提交、审查、会议、回复等英文动作的现在/进行/第三人称形式，不收过去式。移除英文 today/tonight/tomorrow 的句首锚点，改用词边界；中文锚点、日期算法、显式提示优先、旁表结构、提醒与压后策略不变。

- 验证：probe-expiry 在 P678 后新增 P681a–g 七项，共 141 条。最终探针在自建 detached worktree 的旧源码 .analysis/p681-final-red.log exit1 wall 3778ms：136 PASS / 5 FAIL，P681a/b/d/f/g 失败，P681c 解析正对照与 P681e 否定对照通过。修后 .analysis/p681-final-green1.log、p681-final-green2.log 各 141 PASS / 0 FAIL、exit0，直接计时 3611ms / 3820ms，取 3611ms 入基线，budgetMs 30000 不变。覆盖 next Monday/Tuesday/Friday、in 3 days、句尾 tomorrow/today/tonight、中文下星期三/下礼拜五与旧下周一回归、四种普通天气/已完成交付反例、固定时钟旁表回执、真实 memory_remember 落库。

- 还原：解压 originals-head.zip 到隔离目录，只取 lib/macro/expiry.js、tools/probe-expiry.mjs 覆盖还原位置，再恢复旧基线并重生文档；或按该维护提交的父提交恢复相应文件。表内其它修复与历史记录保留。本轮未提交前不写最终提交号，最终见回执。

## 0.79.0 修复记录（随 0.79.0 发布） · P680 追加失败不再被回报成已落账

- 起点 HEAD 592cb589，版本仍 0.78.0。改前备份 D:\备份\20261220-111303-p680-append-failures\originals-head.zip（25,272,787 B，git archive HEAD），SHA-256 565889a23ff143664a3757bf064e0689acf7b65baf2438572b5da411b077dab7；.analysis/p680-backup-path.txt 记路径与 HEAD。只改 lib/core/client.js、lib/core/breadcrumb.js、lib/macro/secret.js、追加探针、基线与文档，未操作正式库、运行中的进程或 vendor。

- 缺陷：P66 的 appendLine 已改为捕获写错并返回 {ok:false}，不再抛异常；仍以 try/catch 判断的消费者会把失败当成功。离线队列写不进去时 enqueuePending 回 true，sharedCall 回 queued:true 并告诉用户已经排进队列、当前第 0 条；拒写或重试耗尽的条目转死信失败时 appendDeadLetter 回 true，flushPending 于是删除原待补交条目，死信又没写盘。密钥旁表违反写失败返回 null 的约定，面包屑把失败算入 writes。

- 最小修法：四处都检查 appendLine 的 ok。入队、死信返回真实结果；flushPending 原有失败分支据此保留原条目与尝试次数。密钥旁表失败返回 null，面包屑只对成功追加加计数。未改追加、补交、重试、删已成功补交条目或正常提示文案；未新增写入或迁移正式数据。

- 验证：probe-append-torn 新增 P680a–g，A1–A6 保留，共 13 条。修前 .analysis/p680-red.log exit1：A1–A6、P680a 通过，P680b–g 六条全失败；修后两轮 13/13，直接计时 154ms 入基线。相邻 probe-offline-queue 17 passed、probe-link-pending ALL PASS、probe-breadcrumb 93/93、probe-redact 75/75、probe-serve 52/52，皆 exit0。仅局部及根验，未跑全量。

- 还原：解压 originals-head.zip 到隔离目录，只取上述四个源文件与探针覆盖还原位置，再恢复旧基线并重生文档；或按该提交的父提交恢复相应文件。表内其它修复与历史记录保留。本轮未提交前不写最终提交号，最终见回执。

## 0.79.0 修复记录（随 0.79.0 发布） · P679 重排预加载先固定 ORT 绑定

- 起点 HEAD 1b29d1a5，版本仍 0.78.0；修复思路来自社区 PR #5（issue #4），本地整合时沿用仓库当前维护编号 P679。改生产前备份 D:\备份\20261220-110437-p576-rerank-preload\originals-head.zip（25,268,265 B，git archive HEAD），路径与还原办法记在 .analysis/p576-backup-path.txt。只改重排运行时、服务商与对应探针、账本、文档，未操作正式库或运行中的 DSH。
- 缺陷：模型缺失或尚未下完时，预加载走就绪检查后直接返回，没有加载本插件自己的 ORT 绑定。之后若另一版本的 ORT 先加载，原生库被旧版占据；模型就绪后重排会话便可能因 API 版本不匹配而失败。模型缺失时的安静返回本身是正确边界，问题在于绑定加载也被一起跳过。
- 最小修法：抽出只加载并校验绑定的步骤，缺失或损坏仍安静返回原因；预加载在重排启用时先点亮本插件解析到的绑定，再走原就绪检查，不创建会话、不下载模型。关闭重排时不加载；实际打开会话的检查与降级逻辑沿用。未改模型文件、下载、缓存、排序、权重或配置格式。
- 验证：重排探针从 70 项扩至 73 项，覆盖模型缺失先加载绑定、关闭重排不加载、缺可选依赖仍安静降级；旧实现一项失败，修后两次 73/73 exit0。另在独立 Node 进程里分别从实机插件目录与宿主目录加载，确认实际进入的是 1.31.1 与 1.30.0 各自的 win32-x64 原生绑定，未打开模型或触碰运行进程。仅局部及根验，未全量、未推送、未发版、未同步实装。

## 0.79.0 修复记录（随 0.79.0 发布） · P678 年底不再被提前认成月底

- 起点 HEAD 8e5f932c，版本仍 0.78.0；改生产前备份 D:\备份\20261220-105541-p678-year-end-expiry\originals-head.zip（25,264,622 B，git archive HEAD），路径与还原办法记在 .analysis/p678-backup-path.txt。只改到期解析及探针、账本、文档，未操作正式库或运行中的 DSH。
- 缺陷：月底正则把「本月／这个月」整体设为可选，任何含「底」或「末」的文字都能先命中当月月底。结果「年底／年末」被记成当月月底，「下年底」也失去下一年的含义，普通显式提示如「到底要不要买」会被误认成日期。已有 A14 在十二月五日测试，当月月底恰好等于当年年底，没能发现。到期只提醒、不改正文，但错误日期会提前把记忆标记为过期并影响检索排序。
- 最小修法：月份词必须实际出现才能进入当月月底分支；月底、月末及本月／这个月／下月说法照旧，年底、年末、今年／本年、下一年继续走各自原有分支。未新增日期格式或自然语言能力，也未改到期旁表结构与存储规则。已经写进旁表的旧错误时间不会自动倒改；需要更正时可重新写入到期提示，或明确清除。
- 验证：扩展既有 probe-expiry 六项，固定三月十五日时钟覆盖当年与来年年终、正文推断、月底正对照、普通「到底」与英文年底、旁表落盘和回执。旧实现 5 项失败、1 项正对照通过；修后两次 134/134 exit0。相邻到期旁路 7 项、预计算 78 项、日期锚点 20 项与常驻视图探针通过。仅局部及根验，未全量、未推送、未发版、未同步实装。

## 0.79.0 修复记录（随 0.79.0 发布） · P677 宏层写入文本保留完整 emoji

- 起点 HEAD 617b9802，版本仍 0.78.0；改生产前备份 D:\备份\20261220-104905-p677-macro-sidecar-unicode\originals-head.zip（25,259,953 B，git archive HEAD），校验值与还原办法记在 .analysis/p677-backup-path.txt。只在隔离临时目录或自建探针数据库验证，不改正式库或运行中的 DSH。
- 缺陷：槽位把结论、原因按 UTF-16 码元截到 120，切到 emoji 代理对会写出替换字符；锚点把原文与引用截到 200 字时也会写坏，而回执仍用未截断输入，显示超出限额且与保存值不符；邻域修过账的备注也会留下半个代理。ASCII 和正常短文本原本正确，主记忆正文不受影响。
- 最小修法：三处持久化派生文本统一复用宏层按码点截断的 cutHead，完整 emoji 占一字符，超出时整枚退让；锚点保存与回执走同一规范化值，读取仍做无损限额，ASCII 行为、省略号、条数、存储格式、主正文和检索规则不变。
- 验证：新增槽位五项、锚点四项、邻域三项，共十二项；旧实现槽位 4 项、锚点 3 项、邻域 2 项失败，正对照通过。修后三支各两次独立通过：槽位 45/45、锚点 28/28、邻域 172/172，exit0。相邻 assurance 31/31、clip 16/16、date-anchor 20/20 通过。仅局部及根验，未全量、未推送、未发版、未同步实装。

## 0.79.0 修复记录（随 0.79.0 发布） · P676 星图文本截断按完整字素簇收口

- 起点 HEAD d182eda0，版本仍 0.78.0；改生产前备份 D:\备份\20261220-103632-p676-grapheme-boundaries\originals-head.zip（25,256,618 B，git archive HEAD），路径与还原办法记在 .analysis/p676-backup-path.txt。只在隔离临时目录验证，不改正式库或运行中的 DSH。
- 缺陷：星图文本工具的 cut 手写辅助码点回溯，把切点前的肤色修饰符或变体选择符误认为半个字，即使完整 emoji 放得下也整枚退掉；又没有识别国旗的区域指示符对和组合附加符，会把字素簇切成两段。影响标题、摘要、切片与复用该工具的宿主文本截断；孤立代理清理原本正确，普通输入不受影响。
- 最小修法：使用运行时内建的 Unicode 字素簇分段，只在下一个完整字素的末端越过码元上限时停止；保留原码元上限、trim、… 占位、clip 空白折叠及孤立代理清理。未改存储、权限、接口或检索规则。
- 验证：新增纯函数探针 probe-nebula-text 六项，覆盖普通代理对对照、肤色修饰、变体选择、两枚完整及半枚国旗、组合重音与 clip；旧树隔离复测 1/6，仅普通代理对对照通过；修后两次 6/6 exit0。相邻蓝图 77/77、星图核心 178/178、宿主探针通过。仅局部及根验，未全量、未推送、未发版、未同步实装。

## 0.79.0 修复记录（随 0.79.0 发布） · P675 蓝图文本截断保留完整 Unicode

- 起点 HEAD 11870814，版本仍 0.78.0；改生产前备份 D:\备份\20261220-090033-p675-blueprint-unicode\originals-head.zip（25,252,697 B，git archive HEAD），路径记在 .analysis/p675-backup-path.txt。只在隔离临时目录验证，不改正式库或运行中的 DSH。
- 缺陷：蓝图对标题、正文、摘要与派生标题按 UTF-16 码元直接 slice，切在 emoji 的代理对中间时可能留下孤立代理，写入 SQLite 或展示时变成替换字符。导入、自动短标题、新建与更新、快照恢复、发布兜底、候选摘要和模板收编都受影响；这是文本截断损坏，不涉及权限或存储范围。
- 最小修法：复用宿主文本工具的无损截断，在完整 emoji 放不下时整枚退让，并保留截断前的清理。正文入口统一走该边界，写入、派生与展示路径共用；ID、哈希、上限、存储格式、权限和事务规则未改。
- 验证：probe-blueprint 原 68 项全部保留，新增 P675a–i 九条；隔离旧树九项全部失败，修后两次 77/77 exit0。相邻有效期 9/9、界面探针、星图核心 178/178 通过。仅局部及根验，未全量、未推送、未发版、未同步实装。

## 0.79.0 修复记录（随 0.79.0 发布） · P674 星图新来源自举去重与上限约束

- 起点 HEAD 2c1c4b1e，版本仍 0.78.0；改生产前备份 D:\备份\20261220-083850-p674-bootstrap-duplicate\originals-head.zip（25,249,671 B，git archive HEAD），路径记在 .analysis/p674-backup-path.txt。测试全在隔离临时目录，不写正式库、不操作 DSH 进程。
- 缺陷：两个互为候选的新来源各自自举时，同一条无向边被添加两次；图上仍渲染成一条，但节点度数、边数、各类型统计与平均度数翻倍。只影响星图结构读数，不涉及内容外泄。另一个边界在累计接近 80 条时出现：上限只在进入一个节点的候选列表前检查，同一节点的第二条候选仍会被添上，最多到 81 条。
- 最小修法：自举阶段按无向节点对记录已添加的边，反向再次选中时跳过；只在真正添加后计数。每个候选添加前再检查 80 条上限，满额立即停止。单向补边、权值、理由、剪枝与输出格式不变。
- 验证：probe-nebula 新增 P674a–d，覆盖两来源互选、三来源互相选中、单向补边正对照与 158 节点多组超限夹具；原实现最终 175/178、三项失败，只去重时上限用例 177/178（实际 81 条），补上内层检查后两次 178/178 exit0。相邻 graph 全过、graphfilter 12/12、graph-focus 23/23。仅局部及根验，未全量、未推送、未发版。
## 0.79.0 修复记录（随 0.79.0 发布） · P673 离线快照不夹带本机诊断

- 起点 HEAD df8e4310，版本仍 0.78.0；改生产前备份 D:\备份\20261220-081531-p673-share-diagnostics\originals-head.zip（25,243,325 B，git archive HEAD），路径记在 .analysis/p673-backup-path.txt。只在临时目录验证，不写正式库、不操作 DSH 进程。
- 缺陷：在线面板的诊断信息被一并放进主动外发的离线 HTML。快照签名沿用内部图标识，概览保留 lastSignature、externals.home 与告示原文，graph 展开还带 lastError；即使所有来源健康，临时工作区与数据库的绝对路径仍会出现在离线文件里。仅涉及外发文件的本地路径/诊断隐私，记忆正文与在线诊断保留。
- 最小修法：share.js 将快照 sig 固定为 snapshot；graph 只展开公开字段并去掉 lastError；概览去掉内部签名等诊断，外部来源只留展示字段，恢复/配置/截断/大库告示改为已知事实重建。切片、裁剪、隐藏规则、正文与在线 /graph /overview 未改。
- 验证：probe-nebula-share 保留 P669a–i，新增 P673a–g；旧实现 11/16，五项新增行为失败，修后两次 16/16 exit0（约 6.3s / 5.7s）。相邻 probe-nebula 174/174、probe-nebula-routes 4/4、probe-nebula-hidden 24/24。仅局部及根验，未全量、未推送、未发版。
## 0.79.0 修复记录（随 0.79.0 发布） · P672 星图坏缓存安全退回重建

- 起点 HEAD 325239d5，版本仍 0.78.0；改生产前备份 D:\备份\20261220-080105-p672-graphcache-shapes\originals-head.zip（25,240,301 B，git archive HEAD），路径记在 .analysis/p672-backup-path.txt。只在临时目录验证，不写正式库、不操作 DSH 进程。
- 缺陷：压缩包能解开且版本正确，不代表内部容器可用。图缓存读盘曾只查 graph.nodes / graph.edges 是数组，原始记忆为对象、任一层混入 null 行时被接受；#buildIndex 或账本指纹随后抛错，refresh 外层吞错并留下半恢复状态。只影响损坏或异常磁盘缓存的恢复，不涉及数据外泄。
- 最小修法：graphcache 对图节点、图边、原始记忆、账本逐项检查为对象行；非法则删缓存并返回空，让星图实际重建。旧版空账本对象归一为空数组，其余正常缓存格式、算法和落盘格式不变。
- 验证：probe-nebula 新增 P672a–g，覆盖正常恢复、旧空账本兼容、两种原始记忆坏形状、三种图或账本空行；旧实现 168/174、六项失败，修后两次 174/174 exit0。相邻账本 24/24、融合 ALL PASS、隐藏过滤 24/24；指定星图相关 11 支共 305 条通过。仅局部及根验，未全量、未推送、未发版。
## 0.79.0 修复记录（随 0.79.0 发布） · P670 星图出处空结果不再占缓存

- 起点与边界：clean HEAD 8e016893，版本仍 0.78.0；改生产前备份 D:\备份\20261220-074630-p670-origin-null-cache\originals-head.zip（25,235,761 B，git archive HEAD），路径记在 .analysis/p670-backup-path.txt。只在隔离夹具与临时输出验证，不改正式库或运行中的 DSH。
- 缺陷：记忆详情的出处缓存无条件保存 origin，包括 null。转写尚未落盘时先读一次详情，之后真实转写出现、索引刷新甚至转写模块直接调用已经能读出原句，同一 Nebula 的详情仍返回 null，直到整张图重建才可能消失。影响仅详情的「主人当时说了什么」缺失，不丢记忆正文，也不扩大可见范围。
- 最小修法：详情层仅在 originOfMemory 返回非空值时写入 _originCache。转写模块原本就只缓存非空结果；其解码、最近消息选择、时间容差与详情其它字段均未改。
- 判据与相邻：新增 probe-nebula-origin P670a–g，临时 DSH_HOME 里真实写入 zstd 会话转写，覆盖转写未出现时正常返回空、稍后落盘后解码正确、同一引擎两次读取应补回且稳定、新引擎与正常非空缓存正对照。旧实现 5/7，P670d/e 两次返回 null；修后两次 7/7 exit0，定向 check-all 通过，外部计时 1518 ms。相邻 probe-nebula 167/167、probe-breadcrumb 93/93 通过。仅局部及根验，未跑全量。
- 口径与还原：tools/baselines.json 新增 probe-nebula-origin counts7/ms1518/budgetMs30000；232 项合计 counts 10301（含根验证自身 2039），对外含根自证 10302。vendor 清单重生后 nebula 67 文件 1,576,108 B，sha256 b8b8030d1d7053e82dabf03264a92cb43431b3cb3351a8bc3bd55b6baa788381；其余 vendor 未动。还原按备份恢复 nebula.js、撤回新探针并回退基线、清单、check-all 与文档后重生骨架；未推送、未发版、未同步实装、未重启 DSH、未写正式库。
## 0.79.0 修复记录（随 0.79.0 发布） · P669 星图离线快照的关注切片保留起点

- 起点与边界：clean HEAD 5ef49102，版本仍 0.78.0；改生产前备份 D:\备份\20261220-073312-p669-focus-trim\originals-head.zip（25,229,298 B，git archive HEAD），路径记在 .analysis/p669-backup-path.txt。只在隔离夹具与临时输出验证，不改正式库或运行中的 DSH。
- 缺陷：关注切片先按中心跳数选范围，再对上万条时的分享上限裁剪。旧裁剪对全部候选只按重要度、访问量、创建时间和 ID 排序，没有保护用户指定的起点；低重要度起点会落选，实际导出的节点、正文和内边不含中心，标签却仍宣称以它为中心。这是导出内容与所选范围不一致，不是数据丢失或隐私越界。
- 最小修法：超限且范围是关注切片时，先保住已通过 hide 校验的起点；若原优先级前 N 不含起点，仅用它替换末位，其余名额和排序按原规则。未超限、整库、工作区、项目裁剪不变。scope.trimmed.by 对关注切片记 anchor+importance，离线页面提示补上“并优先保留关注节点”；单条上限只导出起点且不留悬空边。
- 判据与相邻：新增 probe-nebula-share P669a–i，覆盖低重要度与高重要度起点、上限一与三、未裁剪跳数边界、非关注工作区/项目正常裁剪，以及 buildShareHtml 真实快照载荷中的正文与切片内连边、诚实提示。旧实现 4/9，仅五个缺陷相关用例失败，四个正对照通过；修后两次 9/9 exit0（后次实测 295 ms），临时访存不改盘。相邻 probe-nebula 167/167、probe-nebula-routes 4/4、probe-nebula-hidden 24/24、probe-fusion 均通过。仅局部及根验，未跑全量。
- 口径与还原：tools/baselines.json 新增 probe-nebula-share counts9/ms295/budgetMs30000；231 项合计 counts 10294（含根验证自身 2039），对外含根自证 10295。vendor 清单重生后 nebula 67 文件 1,575,968 B，sha256 27606947d6f99dede2b20f06e941f276984614ba102c185b7e8454bc50173c16；其余 vendor 未动。还原按备份恢复 share.js、撤回新探针并回退基线、清单、check-all 与文档后重生骨架；未推送、未发版、未同步实装、未重启 DSH、未写正式库。
## 0.79.0 修复记录（随 0.79.0 发布） · P668 星图外部推送的读取键不再因截断而相撞

- 起点与边界：clean HEAD 0778bd6e，版本仍 0.78.0；改生产前备份 D:\备份\20261220-072416-p668-ingest-source-identity\originals-head.zip（25,225,192 B，git archive HEAD），路径记在 .analysis/p668-backup-path.txt。只在临时目录验证，不改正式库或运行中的 DSH。
- 缺陷：P667 分开了长来源的文件，但 detect 的 store.key 仍由 slugKey 截到前 24 字符。两个仅后半不同的长来源名生成同一读取键，同层、同 uid 的两条记录便得到相同节点 ID；图仍收两条，详情索引却混取一条的标题与另一条的正文。属于节点身份碰撞，不是正文被覆盖或权限问题。
- 最小修法：detect 改用 ingestSourceKey：原短名无需清洗时沿用旧键；被截断或清洗过的来源在 slugKey 结果后附完整原名 SHA-256 的前 24 位。文件命名、内容、追加、淘汰、探测接口均不改；旧残留键不自动迁移。引用旧截断 ID 的外部星图链接或静音记录需按新 ID 重新关联；唯一且较短来源的键保持原样。
- 判据与相邻：扩展 probe-nebula-ingest（保留 P666/P667 十三条）新增 P668a–d，覆盖超长同前缀两来源、旧 24 字符短名兼容、新增长来源不改变旧短名键、真实星图两条不同 ID 及其详情正文和来源一致。旧实现 14/17，仅 a/b/d 三失败；修后两次 17/17 exit0（1171 ms、573 ms，基线取首跑 1171 ms），临时目录均清理。相邻 probe-nebula 167/167、probe-nebula-routes 4/4、probe-fusion、probe-nebula-adapter-walk 9/9、probe-nebula-adapter-sqlite 8/8、probe-nebula-hidden 24/24 均通过。仅局部及根验，未跑全量。
- 口径与还原：tools/baselines.json 的 probe-nebula-ingest 由 counts13/ms1264 更新为 counts17/ms1171，budgetMs30000 不变；230 支 counts 合计 10285（含根验证自身 2039），对外含根自证 10286。vendor 清单重生后 nebula 67 文件 1,575,585 B，sha256 ff417a7ee0edafa485a5ac241921f5c02a350bb33da52e3c861021d036b90bab；其余 vendor 未动。还原按备份恢复 ingest.js 与探针，回退基线、清单、描述及文档并重生骨架；未推送、未发版、未同步实装、未重启 DSH、未写正式库。
## 0.79.0 修复记录（随 0.79.0 发布） · P667 外部推送的不同来源不再被文件名归一化混写

- 起点与边界：clean HEAD 25e1b0ae，版本仍 0.78.0；改生产前备份 D:\备份\20261220-070547-p667-ingest-provider-sources\originals-head.zip（25,220,074 B，git archive HEAD），路径记在 .analysis/p667-backup-path.txt。只在临时目录验证，不改正式库或运行中的 DSH。
- 缺陷：appendIngest 先把来源名交给 slugKey，再转小写并删除所有非 ASCII 字母数字字符，最多只保留 24 个字符。于是不同中文来源通常一起落到 external.jsonl，带点、空格、路径字符或超长的名称也会和清理后的普通英文来源撞文件；不同来源碰巧使用相同 uid 时，后写内容会让先写内容在扫描时消失。旧文件与节点键无法还原被丢掉的原名，不存在已证明的数据库损坏或越权读取。
- 最小修法：仅把原本文件名就合法的小写 ASCII 名称继续直接映射为旧文件名；其它来源先做 NFC、去首尾空白、转小写，再用「~ + 至多 24 位安全残留 + 完整 SHA-256」构造有界 ASCII 文件名。保留的短词连成旧 DOS 设备名（如 CON、COM1）也改走摘要文件。未改行格式、uid 规则、合并淘汰、探测枚举、接口或任何旧文件；旧 external 等文件仍可读，不猜测其原名、不自动迁移。
- 判据与相邻：扩展现有 probe-nebula-ingest（P666 六条保留）新增 P667a–g。先写 12 条运行旧实现，7/12 通过、a/b/d/e/f 五条失败，证实中文、点号、external、带路径字符及超长名都会混写；c 简单英文大小写兼容和 P666 六条正对照通过。修后两次 12/12；另补保留名真落盘与重建用例后两次 13/13 exit0（1264 ms、154 ms，基线取首跑 1264 ms）。定向 runner 1/1 且断言数与基线一致；相邻 probe-nebula 167/167、probe-fusion、probe-regions 49/49、probe-nebula-adapter-walk 9/9、probe-nebula-adapter-sqlite 8/8 均通过。仅局部及根验，未跑全量。
- 口径与还原：tools/baselines.json 的 probe-nebula-ingest 由 counts6/ms776 更新为 counts13/ms1264，budgetMs30000 不变；230 支 counts 合计 10281（含根验证自身 2039），对外含根自证 10282。vendor 清单重生后 nebula 67 文件 1,575,206 B，sha256 f5d7bfc5e907e3de0f7589ea8836a5116ead9e4ded4bd887219d803acfe28d7b；其余 vendor 未动。还原时按备份恢复 ingest.js 与探针，回退基线、清单、描述及文档并重生骨架；未推送、未发版、未同步实装、未重启 DSH、未写正式库。
## 0.79.0 修复记录（随 0.79.0 发布） · P666 外部推送重复批次保留最后写入的新鲜度

- 起点与边界：clean HEAD 0c8d1a8a，版本仍 0.78.0；改生产前备份 D:\备份\20261220-065609-p666-ingest-recency\originals-head.zip（25,215,033 B，git archive HEAD），路径记在 .analysis/p666-backup-path.txt。仅在临时目录验证，不改正式库或运行中的 DSH。
- 缺陷：appendIngest 接收一批含重复 uid 的记录时，Map.set 更新了内容却保留首次插入位置。未超限时只影响多行节点的排列；一旦超限触发压缩并按旧到新淘汰，会先丢弃最后才重新推送的记录。例：容量 520 B，一批 A(first)、B(middle)、A(last) 实际只留 B(middle)，正确的保留项应是 A(last)。不是 DB 损坏或跨来源泄漏，而是推送统计/留存语义错误。
- 最小修法：整批合并时遇见已有 uid，先计数 duplicates 并将旧位置删除，再写入最后一项；延续既有按最后出现顺序淘汰的口径。不改追加阈值、字节上限、压缩格式、接收字段或 nebula.ingest 接线。跨批刷新已由 compressIngestFile 的移出再写入正确处理，本次不动。
- 判据与相邻：新增 probe-nebula-ingest 6 条，覆盖同批重复合并最后内容、只容一条时 A/B/A 必须留 A(last)、长交错批次最终 B(last) 存活，以及跨批刷新、无重复正常追加和 receipt 计数正对照。旧树最终探针 4/6 exit1，b/c 失败（实际留 B(middle)、C(c1)）；修后最终导根复测两次 6/6 exit0（776 ms、175 ms，基线取首跑 776 ms）。一次测试假设未超限合并后 A 仍在首项，修正为按 uid 查最后内容，非产品回归。定向 runner 1/1 通过；相邻 probe-nebula 167/167、probe-nebula-adapter-walk 9/9、probe-nebula-adapter-sqlite 8/8：均通过。仅局部及根验，未跑全量。
- 口径与还原：tools/baselines.json 新增该支 counts6、ms776、budgetMs30000；230 支 counts 合计 10274（含根验证自身 2039）、ms 合计 1208209，对外含根自证 10275。vendor 清单重算后 nebula 67 文件 1,574,702 B，sha256 65d30e4d72a2011c0d506ddb727758e74ea755eaf67260cef063505f03e557bd；其余 vendor 未动。按备份还原 ingest.js，删除只为本任务新增的探针，还原基线及清单，文档回退并重生骨架；未推送、未发版、未同步实装、未重启 DSH、未写正式库。
## 0.79.0 修复记录（随 0.79.0 发布） · P665 文件来源只在确有遗漏时报告截断

- 起点与边界：clean HEAD 9d49532e，版本仍 0.78.0；改生产前备份 D:\备份\20261220-064700-p665-walk-exact-cap\originals-head.zip（25,210,371 B，git archive HEAD），路径记在 .analysis/p665-backup-path.txt。只在临时目录复现，不改正式库或运行中的 DSH。
- 缺陷：星图文件扫描器把「返回数恰好等于 maxFiles」当成截断，导致恰好读完全部笔记的用户在来源列表与聚合 warnings 里收到「其余没有进图」的假警告；上限已满时忽略项和超出深度的文件也可能被误算成遗漏。没有证据表明真实超限时漏读或已有文件丢失。
- 最小修法：遍历到上限后继续识别范围内是否还有下一份合格且未见的文件；只有这时才停止并置 truncated，返回内容始终不超过上限。命中扩展名过滤、隐藏/忽略目录、深度限制或 stat 失败的文件不算可读遗漏；删除对数量等于上限的推断，不改变适配器字段或警告文案。
- 判据与相邻：新增 probe-nebula-adapter-walk 共 9 条，覆盖恰好、低于、真正超过上限、深度排除、子目录额度用尽的兄弟文件，以及 notes.detect/scan 与 scanAll 聚合 warnings。旧树最终探针 5/9 exit1，失败为 a/d/f/g；修后两次 9/9 exit0（873 ms、219 ms，基线取首跑 873 ms）。定向 runner 1/1 通过；相邻 probe-nebula-adapter-sqlite 8/8、probe-nebula 167/167、probe-nebula-hidden 24 均通过。仅局部及根验，未跑全量。
- 口径与还原：tools/baselines.json 新增该支 counts9、ms873、budgetMs30000；229 支 counts 合计 10268（含根验证自身 2039）、ms 合计 1207433，对外含根自证 10269。vendor 清单重算后 nebula 67 文件 1,574,541 B，sha256 d9dcf710dad1439cd0f1653bda2f0b4fdcea8aae5c832b89f08482d9412e034f；其余 vendor 未动。按备份还原 util.js 与探针，还原基线及清单，文档回退并重生骨架；未推送、未发版、未同步实装、未重启 DSH、未写正式库。
## 0.79.0 修复记录（随 0.79.0 发布） · P664 满额召回为可见的跨工作区候选保留位置

- 起点与边界：clean HEAD f0d744af，版本仍 0.78.0；改生产前备份 D:\备份\20261220-063341-p664-cross-recall-backfill\originals-head.zip（25,205,405 B，git archive HEAD），路径记在 .analysis/p664-backup-path.txt。只在合成图与临时内存数据复现，不改正式库或运行中的 DSH。
- 缺陷：星图 recall 在结果达到 limit 后直接停止跨区补位，因此强本地命中占满窗口时无法兑现“至少两条跨工作区的另一半”。旧实现在普通与 PPR 路径都只出本地强命中；这是召回排序与补位逻辑问题，不是已证明的数据丢失或外泄。
- 最小修法：满额时按分数顺序补可见跨区项，未计入保留配额的已选最低分项可被置换；PPR-only 候选仍受原保留位上限约束，保留位数只统计可见项。隐藏候选不参与补位也不计可见配额，已排在前面的隐藏项占据稀缺名额时同样可让位。无可见跨区候选时不重排，普通路径同时保留原本地项的排序。
- 判据与相邻：probe-ppr 从 19 条扩至 32 条，新增满额与单席补位、唯一跨区、无可补/停用/归档原序、隐藏目标，以及 PPR-only 配额和混合主路径。旧实现 23 过/4 败 exit1；补上隐藏项让位后最终两次 32/32 exit0（1115 ms、119 ms，基线取后者）；定向 runner 1/1 且 32 条与基线一致；recall-fold 8/8、hidden 24、entity 34/34、nebula 167/167 通过。仅局部及根验，未跑全量。
- 口径与还原：tools/baselines.json 的 probe-ppr counts19→32、ms89→119、budgetMs30000 不变；228 支 counts 合计 10259（含根验证自身 2039）、ms 合计 1206560，对外含根自证 10260。vendor 清单重算后 nebula 67 文件 1,574,472 B，sha256 dd4a67e83ebd4413799e997192771faf811e6bcb0d2ffd3f38f99e5d1e5112ff；其余 vendor 未动。按备份还原源码与探针，还原基线和清单，文档回退并重生骨架；未推送、未发版、未同步实装、未重启 DSH、未写正式库。
## 0.79.0 修复记录（随 0.79.0 发布） · P663 星图 SQLite 适配器尊重自定义层名列

- 起点与边界：clean HEAD 1d82c3ee，版本仍 0.78.0；改生产前备份 D:\备份\20261220-062128-p663-sqlite-level-field\originals-head.zip（25,200,608 B，git archive HEAD），路径记在 .analysis/p663-backup-path.txt。只在临时 SQLite 库复现，不改正式库或运行中的 DSH。
- 缺陷：适配器公开配置了单表 levelField，但扫描时只把 config.columns 交给猜列，自动命中的 kind/level 会覆盖用户指定列。自定义 mem_kind=lesson/project 被标成 note/fact，错误进入层名、节点 id 与派生统计；数据仍可读取，不是已证明的内容泄漏。
- 最小修法：向猜列传入 levelField，并保持显式 columns.level 优先；层名仍按现有逻辑去掉首尾空白并小写，空值回落 defaultLevel。自动识别、多表按表映射、其余字段、WHERE 与只读连接不变。
- 判据与相邻：新增 probe-nebula-adapter-sqlite 8 条：自定义列读写、与通用 kind 并存、columns.level 优先、缺省自动识别、空值与 defaultLevel、常规字段、多表映射、旧 columns.level 写法。旧实现 5 过/3 败 exit1，修后两次 8/8 exit0（第二次 1750 ms）；定向 runner 1/1、8 条与基线一致；nebula 167/167、blueprint 68、path 18/18、ledger 24、diagnostics 11、工具账本 268 个归类与冒烟 14/14 全过。仅局部及根验，未跑全量。
- 口径与还原：tools/baselines.json 新增该支 counts8/ms1750/budgetMs30000；228 支 counts 合计 10246（含根验证自身 2039）、ms 合计 1206530，对外含根自证 10247。vendor 清单重算后 nebula 67 文件 1,573,689 B，sha256 f452e6ceb187266a60e4960d3b1a13c45622ecbeea86fda10b2335940ad3a298。按备份还原源码、探针、基线与清单，文档还原并重生骨架；未推送、未发版、未同步实装、未重启 DSH、未写正式库。
## 0.79.0 修复记录（随 0.79.0 发布） · P662 经验收件箱按保存摘录计算指纹

- 起点与边界：clean HEAD d63fd35a，版本仍 0.78.0；改生产前备份 D:\备份\20261220-061424-p662-inbox-fingerprint\originals-head.zip（25,197,769 B，git archive HEAD），路径记在 .analysis/p662-backup-path.txt。只在隔离临时工作区复现，不改正式库或运行中的 DSH。
- 缺陷：lib/macro/experience-inbox.js 保存脱敏后截到 240 字符的摘录，却对截断前的完整脱敏文本算指纹。两段只在截断部分之后不同的文本会显示为完全相同的候选，仍被当成不同内容分别入队并占待审额度；全文尾部不会入账。
- 最小修法：指纹改由实际保存的摘录规范化计算；查重除直接比指纹，也对旧条目的已保存摘录重算摘要，以识别按全文算指纹的存量记录。旧条目不迁移不删除，分类、脱敏、长度上限、待审总量与写入规则不变。
- 判据与相邻：probe-experience-inbox 新增 P662a–c（30→33）。同摘录不同尾部只保留第一条且差异尾部不落盘；截断窗口内仍有差异的两条正常并存；旧全文指纹的存量条目仍能拦住重复。旧实现 31 过/2 败 exit1，修后两次 33/33 exit0（7835/8193 ms）；p3-sec 33/33 相邻通过。仅局部及根验，未跑全量。
- 口径与还原：tools/baselines.json 只改 probe-experience-inbox counts30→33、ms6337→8193，budgetMs30000 不动；227 支 counts 合计 10238（含根验证自身2039）、ms合计1204780，对外含根自证为10239。按备份还原源码、探针、基线与文档并重生骨架；未推送、未发版、未同步实装、未重启 DSH、未写正式库。
## 0.79.0 修复记录（随 0.79.0 发布） · P661 邻域错边账按双端可见性过滤

- 起点与边界：clean HEAD 5ff429e5，版本仍 0.78.0；改生产前备份 D:\备份\20261220-060328-p661-suspect-source-visibility\originals-head.zip（25,194,625 B，git archive HEAD），路径记在 .analysis/p661-backup-path.txt。只在隔离临时工作区复现，不改正式库或运行中的 DSH。
- 缺陷：lib/macro/neighbor.js 读共享错边账时只对复合键竖线后的邻居端点调用 hiddenHit。真实跨条边可以是私有起点→公开邻居；旧实现仍把该邻居列入 withheld 并压住注入，即使调用者的 hidden 已明确包含起点（含只给 8 位短编号）。同源的“仍然压账”统计也只检查第二端点，会把被排除的跳计进诊断。不是声称已发生正文外泄。
- 最小修法：共享键按 | 拆成端点，任一端被 hiddenHit 判为不可见，整跳不进入 withheld 和 neighbor-suspect 的 still 统计；读取和统计共用 edgeHidden。共享账本保留原记录，可见端点、短编号兼容、阈值与衰减、提示和写入规则不变。
- 判据与相邻：probe-neighbor 新增 P661a–e（164→169）。私有起点→公开邻居不压账且照常注入；私有邻居不影响其他公开邻居；起点只给 8 位短编号同样排除；混合账只统计双端可见的跳且日志不带私有 ID；双端可见的跨条账仍压住原邻居。旧实现 166 过/3 败 exit1（a/c/d），修后两次 169/169 exit0（4246/2948 ms）；suspect-visible 8、inject-hidden 15、injectlog 86 全过。只局部及根验，未跑全量。
- 口径与还原：tools/baselines.json 只改 probe-neighbor counts164→169、ms3578→2948，budgetMs30000 不动；227 支 counts 合计 10235（含根验证自身2039）、ms合计1202924，对外含根自证为10236。按备份还原源码、探针、基线与文档并重生骨架；未推送、未发版、未同步实装、未重启 DSH、未写正式库。
## 0.79.0 修复记录（随 0.79.0 发布） · P660 预计算缓存坏容器恢复

- 起点与边界：clean HEAD 73f734c9，版本仍 0.78.0；改生产前备份 D:\备份\20261220-055635-p660-precomputed-shapes\originals-head.zip（25,191,969 B，git archive HEAD），路径记在 .analysis/p660-backup-path.txt。只在隔离临时库复现，不碰正式库或运行中的 DSH。
- 缺陷：lib/macro/precomputed.js 的 readStore 只用 typeof 检查 stats/entries，null 与数组也被当成映射。stats:null 在 precomputedBump 读取旧计数时抛 TypeError，entries:null 在 precomputedLookup 读取条目时抛 TypeError；两者为数组时命名属性写入不报错，却被 JSON.stringify 丢弃，启用预计算后计数或条目永不落盘，第四次也无法命中。
- 最小修法：isMap 只接受非 null、非数组的对象；readStore 任一表不是映射就返回原 emptyStore，保留解析失败/版本不符的回退口径。合法缓存结构、命中门槛、失效与隐藏过滤、原子写和调用方均不变。
- 判据与相邻：probe-precomputed 增 P660a–h（70→78 条），四种独立坏形状各走真实 createSearch 四轮，检查无异常且前三次现查、第四次 cached、总共只查三次。旧实现 72 过/6 败 exit1：a–d 异常，e/g 有返回但不命中，f/h 同样不命中。修后两次 78/78 exit0（2205/1455 ms）；check-all 定向入口 1/1、78 条与基线一致；readonly-no-create、list、fusion 相邻 exit0。只局部及根验，未跑全量。
- 口径与还原：tools/baselines.json 只改 probe-precomputed counts 70→78、ms 801→1455，预算 30000 不动；227 支 counts 合计 10230（含根验证自身 2039），对外含根自证一条为 10231，ms 合计 1203554。还原按备份恢复 lib/macro/precomputed.js、探针与基线，撤回文档新块后重生骨架；未推送、未发版、未同步实装、未重启 DSH、未写正式库。
## 0.79.0 修复记录（随 0.79.0 发布） · P659 导入拒绝坏到期时间

- 起点与边界：clean HEAD 5e65f062，版本仍 0.78.0；源码改动前备份 D:\备份\20261220-054905-p659-import-expiry\originals-head.zip（25,188,813 B，git archive HEAD），路径记在 .analysis/p659-backup-path.txt。只在隔离临时库复现，不碰正式库或运行中的 DSH。
- 缺陷：lib/macro/portability.js 的 parseJsonl 把解析不了的 expires_at 静默归为 null，连 coerced 都不记；乱码、带时分秒的日期字符串、负数、0 与对象都通过预览并落成无到期日，true 被 Number() 变成 1970 年 1 毫秒。本该提醒或已过期的记忆会被导入动作复活成永久有效。
- 最小修法：metaErr 对非空的 expires_at 只接受有限正数毫秒时间戳或其数字字符串；布尔、对象、负数、0、NaN、无穷与非数字字符串整行拒绝并说明原值。省略、null、空字符串仍为无到期日；归一化、正常导入写回到期旁表、覆盖清理与其它字段的兜底规则不变。
- 判据与相邻：probe-export 增 P659a–e（97→102 条），覆盖六类坏值逐行拒绝、null/缺省正对照、正数时间戳及数字字符串兼容、预览不计待写、带正确印仍不创建库；旧实现 P659a/d/e 三败 exit1，修后两次 101/101、exit0（12456/12375 ms）。probe-import-coerce、probe-import-links、probe-assurance、probe-cli-flags 相邻均 exit0。只局部及根验，未跑全量。
- 口径与还原：tools/baselines.json 只改 probe-export counts 97→102、ms 12275→12375，预算 32000 不动；227 支 counts 合计 10222（含根验证自身 2039），对外含根自证一条为 10223，ms 合计 1202900。还原按备份恢复 portability.js、probe-export 与基线，撤回文档新块后重生骨架；未推送、未发版、未同步实装、未重启 DSH、未写正式库。
## 0.79.0 修复记录（随 0.79.0 发布） · P658 导入拒绝矛盾的 scope / visibility

- 起点与边界：clean HEAD f4211ac1，版本仍 0.78.0；源码改动前备份 D:\备份\20261220-054120-p658-import-scope-visibility\originals-head.zip（25,185,436 B，git archive HEAD），路径记在 .analysis/p658-backup-path.txt。只在隔离临时库复现，不碰正式库或运行中的 DSH。
- 缺陷：lib/macro/portability.js 的 parseJsonl 放行 scope=workspace/global、visibility=private、owner=alice 的矛盾归属；导入时 owner.record 以 scope 优先，最后把两列都落成 workspace，私密条目录成公开。反向矛盾也依赖隐含优先级，文件自己无法表达真实边界。
- 最小修法：两列均给出且不同即整行标 invalid，错误说明冲突及两个值、整行未导入；任一列留空或两者一致照旧。不靠 scope 或 visibility 静默决定另一列，不改 owner.record 的正常优先级、导出、到期、连线、卷宗库结构或 UI。
- 判据与相邻：probe-export 增 P658a–e（92→97 条），覆盖两种危险的公开化组合、反向组合、带 apply 的整批拦截、一致 private 正对照及只写 visibility 的旧格式兼容；旧实现 3 败 exit1，修后两次 97/97、12275ms。probe-import-coerce 的旧 P505 明确要求“以 scope 为准同步”改为 P658 拒绝契约（17 条不变），两次全绿；import-links、assurance 相邻 exit0。只局部及根验，未跑全量。
- 口径与还原：tools/baselines.json 只改 probe-export counts 92→97、ms 12002→12275，probe-import-coerce ms 1037→1132（counts17、两支预算不动）；227 支 counts 合计 10217（含根验证自身 2039），对外含根自证一条为 10218，ms 合计 1202800。还原按备份恢复 portability.js、两支探针和基线，撤回文档新块后重生骨架；未推送、未发版、未同步实装、未重启 DSH、未写正式库。
## 0.79.0 修复记录（随 0.79.0 发布） · P657 成本账隔离形状不对的损坏记录

- 起点与边界：clean HEAD 1b4ffcae，版本仍 0.78.0；改前备份 D:\备份\20261220-053037-p657-cost-shape\originals-head.zip（25,182,133 B，git archive HEAD），路径记在 .analysis/p657-backup-path.txt。只在隔离临时目录做账本，不碰正式库或运行中的 DSH。
- 缺陷：lib/macro/cost.js 的 readCostDetail 把 JSON.parse 的任意结果当调用记录。成本账当前代或归档代混入合法 JSON 的 null、数组、字符串、数字时，null 使 readCost 抛 TypeError，其余坏形状会被算成工具 ? 的一次调用并扭曲汇总和坏行口径；语法正确不代表记录完整，旧逻辑只识别语法坏行。
- 最小修法：读入当前代与归档代后都只保留非 null、非数组的对象作成本记录，其余从 entries 移出并加到 badLines；保留原始 lines、entries 顺序、正常对象字段读取、两代合并、轮转、空账、读取错误、limit 与统计版式，不扩大成通用 JSONL 解析器改造。
- 判据与相邻：复用 tools/probe-cost-rotate.mjs，新增 P657a–d，共 7→11 条，覆盖当前代混合六行（两条对象、四条坏形状）、全坏四行及归档代 null 配合当前代正常记录；旧实现 7 过 / 4 败、exit1，新实现两次 11/11 exit0，另计时 1069ms 入基线。相邻 probe-append-torn 6/6、probe-ledger-route 48 条、probe-fusion 全过；仅局部及根验，未跑全量。
- 口径与还原：tools/baselines.json 只改 probe-cost-rotate counts 7→11、ms 104→1069（budgetMs 30000 不动）；227 支 counts 合计 10212（已含根验证自身 2039），对外含根自证一条为 10213；ms 合计 1202432。无 vendor 改动。还原按备份恢复 cost.js、探针和基线，撤回文档新块后重生骨架；未推送、未发版、未同步实装、未重启 DSH、未写正式库。
## 0.79.0 修复记录（随 0.79.0 发布） · P656 未注入的轮次也推进重新候选窗口

- 起点 clean HEAD c019e08f，发布版本仍 0.78.0。改源码前备份 D:\备份\20261220-051910-p656-idle-reinject-round\originals-head.zip（25,178,855 B，git archive HEAD），路径记在 .analysis/p656-backup-path.txt；仅用隔离临时目录与合成记忆验收，不碰运行中的 DSH 或正式库。
- 缺陷与边界：vendor/meow-memory/lib/index.js 的 buildHitInjection 原先只在正常注入时为条目盖轮次章并递增 injectRound；候选暂时见底、聊别的话题或经过预算与门槛闸返回空时不推进。设置重新候选 N 轮时，小候选池各出现一次后旧条永远到不了放回窗口。该轮次是注入尝试经过的轮次，不用于跨用户去重，不改正文。
- 最小修法：保留原函数为 buildHitInjectionAttempt，新的 buildHitInjection 仅在返回 null 且轮数大于 0 时调用 advanceInjectIdleRound，在原有会话账本上补记这一轮及超过保留期（至少 24 轮）的盖章清理；正常命中盖章、0 轮永久排除、会话预算、门槛与重复抑制、库结构和成功日志格式不变。
- 判据与相邻：扩展现有 tools/probe-injection-config.mjs，用真实钩子验证两位候选每轮取一条：前两次分别命中，空两轮后第 5、6 轮依序放回；另验聊别的话题的空轮也计入。旧实现 12/15、三条新断言失败，exit1；修后两次独立运行均 15/15、exit0，计时 7897ms，基线记 7897ms。相邻 inject-hidden 15、injectlog 86、reinject 18、inject 17、inject-budget 63、inject-index 32 全过；仅局部及根验，未跑全量。
- 口径与还原：tools/baselines.json 只改 probe-injection-config 的 counts 10→15、ms 6316→7897（budgetMs 30000 不变）；227 支 counts 合计 10208（含根验证自身 2039）、ms 合计 1201467，对外含根自证一条为 10209。vendor/VENDOR.json 只更新 meow 统计与哈希（47 文件、2,654,063 B）。还原按备份恢复源码、厂商清单和基线，撤回探针与文档改动后重生骨架；未推送、未发版、未同步实装、未重启 DSH、未写正式库。
## 0.79.0 修复记录（随 0.79.0 发布） · P655 自动命中接收用户注入配置

- 起点 clean HEAD 2867eec9，发布版本仍 0.78.0。改源码前备份 D:\备份\20261220-051133-p655-inject-config-pass\originals-head.zip（25,173,443 B，git archive HEAD），路径记在 .analysis/p655-backup-path.txt；仅用隔离临时目录和合成记忆验收，不碰运行中的 DSH 或正式库。
- 缺陷与边界：vendor/meow-memory/lib/index.js 的 pre-step 主动命中在调用 buildHitInjection 时漏传解析后的 injectReinjectTurns、injectLengthPenalty、lessonSection、lessonSectionMax。前两项与后两项只在初始或重放路径生效，用户改了配置仍被主动命中忽略；不是正文越权，也不改算法或配置默认值。
- 最小修法：只在该调用点透传这四项。有限重新候选、长度惩罚和三段式压缩仍由既有实现执行；0 轮仍永久排除，关闭三段式仍保留原文，未传/空配置保持原行为，不改 schema、存储或初始重放路径。
- 判据与相邻：新增 tools/probe-injection-config.mjs，以真实 pre-step 钩子驱动临时记忆库。旧实现 3 过 / 7 败、exit1；修后两次独立执行均 10/10、exit0，计时 7256ms / 6316ms，基线记 6316ms；check-all 定向运行通过且 10 条与基线一致。相邻 lesson-section 28/28、length-penalty 20/20、rhythm 56/56、reinject 18 条、inject-hidden 15/15、inject-budget 63/63 全过；仅局部及根验，未跑全量。
- 口径与还原：tools/baselines.json 新增 probe-injection-config counts 10、ms 6316、budgetMs 30000；227 支 counts 合计 10203（含根验证自身 2039）、ms 合计 1199886，对外含根自证一条为 10204。vendor/VENDOR.json 只更新 meow 的统计与哈希（47 文件、2,652,857 B），当前文档与骨架同步、历史保留。还原按备份恢复源码、厂商清单和基线，撤回新增探针与文档改动后重生骨架；未推送、未发版、未同步实装、未重启 DSH、未写正式库。
## 0.79.0 修复记录（随 0.79.0 发布） · P654 星图会话账本三类状态共用同一保留窗口

- 起点 clean HEAD 70bf32b0，发布版本仍 0.78.0。改源码前备份 D:\备份\20261220-045943-p654-ledger-retention\originals-head.zip（25,168,074 B，git archive HEAD），路径记在 .analysis/p654-backup-path.txt；仅用隔离临时目录验收，不碰运行中的 DSH 或正式库。
- 缺陷与边界：vendor/dsh-memory-nebula/lib/host/ledger.js 原只把 injected 截到最近 2000 条，seen 与 external 两图无限增长，已被挤出的 uid 仍永久算已见；重标旧 uid 也不移回注入队列尾。ledgerStats 把 _global.json 冷却表计成会话。这是账本留存与统计口径错误，不涉及记忆正文或权限放宽。
- 最小修法：用统一 boundedLedger 在读取时给有界视图，并在 markSeen 落盘时按最近时间 / 注入位置保留至多 2000 条；重标会移到尾部，已淘汰的旧编号可重新触达，internal 与 external 各记自己的来源。已有超限旧文件在下一次有效标记时归一；冷却表不计会话。保留原有标记回执、账本路径、冷却时长、小账本和恰好 2000 条的行为。
- 判据与相邻：新增 tools/probe-nebula-ledger.mjs。旧实现红测 13 过 / 11 败、exit1；修后最终两次独立执行均 24/24、exit0，计时 1238ms / 395ms，基线记 395ms。通过 check-all 定向运行，实测 24 条与基线一致。相邻 probe-nebula 167/167、probe-nebula-hidden 24/24、probe-nebula-routes 4/4、probe-nebula-diagnostics 11/11 均 exit0；未跑全量。
- 口径与还原：tools/baselines.json 新增 probe-nebula-ledger counts 24、ms 395、budgetMs 30000；226 支 counts 合计 10193（含根验证自身 2039）、ms 合计 1193570，对外含根自证一条为 10194。当前文档读数同步、历史保留，vendor/VENDOR.json 只更新 nebula 的统计与哈希，SKELETON 重生。还原按备份恢复本次源码与厂商清单、基线，撤回新增探针和文档改动后重生骨架；未推送、未发版、未同步实装、未重启 DSH、未写正式库。
## 0.79.0 修复记录（随 0.79.0 发布） · P653 星图诊断脱敏覆盖含空格的完整路径

- 起点 clean HEAD 0e85b5ea，发布版本仍 0.78.0。改源码前备份 D:\备份\20261220-044808-p653-diagnostics-redaction\originals-head.zip（25,162,501 B，git archive HEAD），路径记在 .analysis/p653-backup-path.txt；仅用内存错误报告与内存堆栈验收，不碰运行中的 DSH 或正式库。
- 缺陷与边界：vendor/dsh-memory-nebula/lib/host/diagnostics.js 的 redact 原用空白字符当路径终点。Windows、Unix、UNC 绝对路径中目录名、用户名或共享名带空格时，只换掉第一段，graph.lastError、各来源的 error 与人读 formatDiagnostics 文本残留后续目录和文件名；带撇号的目录也会中途截断。这是标称“不含路径”的支持诊断在相关错误出现时夹带本机目录细节的缺陷，未发现正式库内容被带出；不改来源读取、授权范围或记忆数据。
- 最小修法：两处路径正则允许普通空格和名字内部紧跟字母的撇号，仍在换行、中英文冒号、引号或括号处停下；在另一条绝对路径或已有占位符前截断，保留连接词与末尾空白。普通错误说明、无空格路径、裸数据库文件名，以及报告字段、长度上限、接口均不变。
- 判据与相邻：新增 tools/probe-nebula-diagnostics.mjs。首版 8 条在旧实现为 3 过 / 5 败、exit1（.analysis/p653-red.log）；补入撇号目录与双向混合路径后共 11 条，修后两次独立执行均 11/11、exit0，计时 1173ms / 87ms，基线记 87ms；通过 check-all 定向运行，实测 11 条与基线一致。相邻 probe-nebula 167/167、probe-nebula-hidden 24/24、probe-nebula-routes 4/4、probe-nebula-path 18/18、probe-tools 重跑通过；未跑全量。
- 口径与还原：tools/baselines.json 新增 probe-nebula-diagnostics counts 11、ms 87、budgetMs 30000；225 支 counts 合计 10169（含根验证自身 2039）、ms 合计 1193175，对外含根自证一条为 10170。当前文档读数同步、历史保留，vendor/VENDOR.json 只更新 nebula 的统计与哈希，SKELETON 重生。还原按备份恢复本次源码与厂商清单、基线，撤回新增探针和文档改动后重生骨架；未推送、未发版、未同步实装、未重启 DSH、未写正式库。
## 0.79.0 修复记录（随 0.79.0 发布） · P652 清除到期提醒是幂等空操作，不虚报清除失败

- 起点 clean HEAD 50b345c4，发布版本仍 0.78.0。改源码前备份 D:\备份\20261220-044139-p652-clear-expiry-receipt\originals-head.zip（25,158,445 B，git archive HEAD），路径记在 .analysis/p652-backup-path.txt；仅在临时工作区和隔离探针库验收，不碰运行中的 DSH 或正式库。
- 缺陷与边界：lib/macro/expiry.js 的 expiryAfterWrite 用 clearExpiry 的布尔值判断清除结果，而 clearExpiry 只在 SQLite DELETE 影响行数大于 0 时返回 true。删除本来不存在的提醒影响 0 行，却被当成到期表写失败；对没有提醒的新旧记忆传 expires_hint="none"/"never"/"不到期" 等清除词，回执虚报「没清掉、旧提醒仍然生效」。更新时还会先正常说没有库字段可写、又警告旧提醒仍在；新建时记忆已写入仍附带同样警告。实际没有旧提醒，未发现正文或数据被改写、权限放宽。
- 最小修法：clear 分支先用 readExpiry 确认现状；明确返回 not-found、no-db 或 bad-arg 且没有到期对象时作为成功空操作返回。确有旧提醒仍调用 clearExpiry，成功回报已清除，真正删除失败仍保留警告；正文、其他元数据、到期解析、存储结构、开关心跳和回执格式均不改。
- 判据与相邻：tools/probe-expiry.mjs 新增 P652a–e，123→128，覆盖直接调用无旧行、真实旧行首次清除与第二次幂等、memory_update 无提醒时只给 none、memory_remember 新建时带 none。旧实现 .analysis/p652-red2.log 为 124 通过 / 4 失败、exit1，a/c/d/e 红，b 真实清除正对照与原有 P501b 旁表故障警告都通过；修后两次 128/128、exit0，计时 5900ms / 4896ms，基线记 4896ms。相邻 probe-update-revision 98/98、probe-read-history 10/10、probe-expiry-only 7/7，均 exit0；未跑全量。
- 口径与还原：tools/baselines.json 只改 probe-expiry counts 123→128、ms 4369→4896，budgetMs 30000 不动；224 支 counts 合计 10158（含根验证自身 2039）、ms 合计 1193088，对外含根自证一条为 10159。当前文档口径同步、历史读数保留，SKELETON 重生。还原按备份恢复本次源码、探针、基线与文档并重生骨架；未推送、未发版、未同步实装、未重启 DSH、未写正式库。
## 0.79.0 修复记录（随 0.79.0 发布） · P651 到期相对日期按本地日历推进

- 起点 clean HEAD cb38a480，发布版本仍 0.78.0。改源码前备份 D:\备份\20261220-043515-p651-expiry-dst\originals-head.zip（25,153,920 B，git archive HEAD），路径记在 .analysis/p651-backup-path.txt；只在隔离临时进程、临时目录与内存输入中测试，不碰运行中的 DSH 或正式库。
- 缺陷与边界：lib/macro/expiry.js 用固定 24 小时毫秒数推算相对日期。美国纽约 2026-11-01 是夏令时回拨日，当天有 25 小时；从中午说「明天」，旧值却是 11-01 当天，「一周后」是 11-07 而不是 11-08，「下周一」退回当天，「下周日」退回 11-07。写记忆时推断的到期时间会过早一天，读侧提醒、压后时点随之提前；不涉及权限、正文泄漏、删除记忆或日志。
- 最小修法：addDaysEnd 按本地年月日加天数并取目标日 23:59:59.999；startOfWeek 按本地日期回退到周一；weekEnd 的周偏移汇入同一个日历日计算。月底、年初、显式 ISO 日期时间、提醒/排序规则、存储结构和开关保持原样。
- 判据与相邻：tools/probe-expiry.mjs 新增 P651a–g，116→123，真实模块在 TZ=America/New_York 的独立子进程里验证回拨日相对天数、周范围、正文推断及春跳正向对照。固定旧树配最终探针 .analysis/p651-red-final.log 为 117 通过 / 6 失败、exit1，仅 a–f 红；修后两次 123/123、exit0，计时 5322ms / 4369ms，基线记 4369ms。额外 4 个回拨与 3 个春跳时区、各 6 个基准时刻共 168 项对照全过；相邻 probe-expiry-only 7/7、probe-date-anchor 20/20、probe-timestamps 全过、均 exit0；未跑全量。
- 口径与还原：tools/baselines.json 只改 probe-expiry counts 116→123、ms 3065→4369，budgetMs 30000 不动；224 支 counts 合计 10153、ms 合计 1192561，根验证自身 2039 条不动，对外含根自证一条为 10154。当前文档口径同步、历史读数保留，SKELETON 重生。还原按备份恢复本次源码、探针、基线与文档并重生骨架；未推送、未发版、未同步实装、未重启 DSH、未写正式库。
## 0.79.0 修复记录（随 0.79.0 发布） · P650 星图证据链在跳数预算内保留可达路径

- 起点 clean HEAD 1278f77b，发布版本仍 0.78.0。改生产源码前备份 D:\备份\20261220-042359-p650-evidence-path-hops\originals-head.zip（25,147,683 B，git archive HEAD），路径记在 .analysis/p650-backup-path.txt；仅在临时库与小图夹具验收，不碰运行中的 DSH 或正式库。
- 缺陷与边界：星图宿主 path.js 的 findPath 和面板离线副本 app.js 的 findPathLocal 原用单标签最短路，每节点只留最低代价状态。存在两条不超预算的路线时，较便宜但更长的前缀会让较短、能到终点的路线无法再扩展，接口返回「路径不存在」。此缺陷影响证据链查询的完备性，不涉及权限放宽、正文泄漏或修改图谱。
- 最小修法：宿主保留有向无环的状态层，每个「节点 × 已走跳数」保留最小代价并记录父边；面板离线算法采用同样分层 DP，保留无向边、权重下限、默认六跳、端点和无路径返回契约。没有改工具面、星图存储、调用协议或缓存。
- 判据与相邻：tools/probe-nebula-path.mjs 共 18 条，直接调用宿主，并从真实 app.js 提取 findPathLocal 在 VM 中执行。旧实现宿主 8/11，加面板函数后 16/18，均 exit1；修后两次 18/18、exit0，单次计时 266ms。600 张随机小图与穷举最优路径对照无差异；probe-nebula 167/167、probe-nebula-hidden 24/24、probe-nebula-routes 4/4、probe-hull 21/21、check-client-bundle、probe-tools 全过；未跑全量。
- 口径与还原：tools/baselines.json 新增 probe-nebula-path counts 18、ms 266、budgetMs 30000，总为 224 支、counts 合计 10146（对外含根自证一条 10147）。check-all 登记新探针与 nebula 分组；vendor/VENDOR.json 重生匹配本次两个文件哈希，探针与文档已同步，SKELETON 重生。还原按备份恢复源码、vendor清单与基线，撤回新增探针和文档改动后重生骨架；未推送、未发版、未同步实装、未重启 DSH、未写正式库。
## 0.79.0 修复记录（随 0.79.0 发布） · P649 共享拒写与执行失败状态透传至 MCP

- 起点 clean HEAD a5454290，发布版本仍 0.78.0。改生产源码前备份 D:\备份\20261220-041218-p649-shared-status\originals-head.zip（25,144,294 B，git archive HEAD），路径记在 .analysis/p649-backup-path.txt；用隔离临时目录、回环模拟 HTTP 服务与真实 stdio 分发夹具复现，未读改正式库或运行中的服务。
- 缺陷与边界：共享客户端收到 200 的拒写回执时只回传 text/value/share，漏传 refused；共享服务报错时客户端标了 failed，引擎只保留在 share 里，MCP 也只认顶层 refused。结果真实拒写或执行异常沿共享通道回来后在 MCP 被当成普通成功回执，调用方单看 isError 会误判。属于错误/拒写状态透传丢失，不声称发生越权写入、正文泄露或数据丢失，直连异常与正常写入不受影响。
- 最小修法：lib/core/client.js 的成功回执保留 refused；lib/core/engine.js 顶层回执同时保留 refused 与 failed；lib/mcp/server.js 在任一为 true 时设置 isError。服务端拒写、执行失败、幂等重发、待补交队列及数据库写入逻辑均不改，普通成功回执仍不带失败标记。
- 判据与相邻：tools/probe-serve.mjs 新增 P649a–f，46→52，覆盖客户端拒写、引擎顶层拒写与正文保留、MCP 拒写标记、客户端服务异常、引擎顶层异常、MCP 异常标记。旧实现 .analysis/p649-red.log 为 47 通过 / 5 失败，原 46 条全过；修后两次独立运行均 52 PASS / 0 FAIL、exit0，计时 58281ms / 61345ms，基线记 61345ms。相邻 probe-mcp 12/12、probe-share 83/83、probe-host 全过，均 exit0；未跑全量。
- 口径与还原：tools/baselines.json 只改 probe-serve counts 46→52、ms 37178→61345，budgetMs 149000 不动；223 支 counts 合计 10128、ms 合计 1190991，对外含根验证自身一条为 10129。当前文档口径同步，历史读数保留；骨架重生。需还原时按备份恢复本次源码、探针、基线、文档并重生骨架；未推送、未发版、未同步实装、未重启 DSH，不写正式库。
## 0.79.0 修复记录（随 0.79.0 发布） · P648 围栏只认不重叠的真块，保住孤立示例之间的用户正文

- 起点 clean HEAD 2b00e9d0，发布版本仍 0.78.0。改生产源码前备份 D:\备份\20261220-040351-p648-fence-overlap\originals-head.zip（25,140,853 B，git archive HEAD），路径记在 .analysis/p648-backup-path.txt；用纯字符串和隔离临时目录复现，未读改真实用户文件或正式库。
- 缺陷与边界：lib/core/fence.js 的 locateAll 原先为每个行首 begin 独立寻找后面的首个 end。在一个真正的受管块之前，若有用户手写但未配对的示例 begin，两个 begin 都指向同一个 end，产生重叠块。stripBlock 从后往前按旧区间删除时，会把孤立示例后的说明、两标记之间的正文乃至真正块后的用户结尾一并删掉并回报 removed；spliceBlock 刷新时把从示例 begin 到真正 end 的范围整段当成旧块，替换掉中间说明。只有孤立 begin 在真实块之前才触发；行中标记、sep="N" 等非受管示例已有保护，本次不改其规则。
- 最小修法：locateAll 收集并按位置排序全部行首 begin/end 标记，每个 end 只与当前最近且未配对的 begin 成对，成对后清空较早的外层候选，所以完整块之间不重叠；没有真实配对时仍按旧契约把孤立 begin 报 broken 并原样保留。摘块继续只移除真实块及其自身换行，刷新继续原地替换真实块，保留块前孤立示例、说明和块后正文；不改围栏格式、版本、CLI、写入路径或权限边界。
- 判据与相邻：tools/probe-fence.mjs 新增 P648a–c，39→42，覆盖孤立示例与真实块相邻时只定位一个非重叠块、摘除逐字保留说明和结尾只用受管块、刷新只替换受管块并保留示例说明及块后正文。旧实现 .analysis/p648-red.log 为 39 通过 / 3 失败（仅 a/b/c 红），其余旧用例全过；修后 .analysis/p648-green.log 为 42 PASS / 0 FAIL、exit0，独立计时 823ms / 852ms，基线记 852ms。相邻 probe-core 为 116 PASS / 0 FAIL、exit0；未跑全量。
- 口径与还原：tools/baselines.json 只改 probe-fence counts 39→42、ms 431→852，budgetMs 30000 不动；223 支 counts 合计 10122、ms 合计 1166824，对外含根验证自身一条为 10123。当前文档口径同步，历史读数保留；骨架重生。需还原时按备份恢复本次源码、探针、基线、文档并重生骨架；未推送、未发版、未同步实装、未重启 DSH，不写正式库。

## 0.79.0 修复记录（随 0.79.0 发布） · P647 项目别名表满额时整批拒绝而非截断假报成功

- 起点 clean HEAD 99ee71a8，发布版本仍 0.78.0。改生产源码前备份 D:\备份\20261220-035340-p647-project-alias-cap\originals-head.zip（25,136,778 B，git archive HEAD），路径记在 .analysis/p647-backup-path.txt；只在隔离临时工作区与合成别名表上复现，未读改正式库。
- 缺陷与边界：lib/macro/project-registry.js 的 readProjectRegistry 允许最多 500 条别名，旧 writeProjectRegistry 到 500 条直接 break，但 mergeAliases 会继续把新别名并入计划。满额时第 501 条使计划把可见记忆行改成新名并返回 registryWritten:true，实际文件只保存前 500 条，回执仍称别名表已更新；下次写入读不到新别名又把旧名写回。属于项目身份持久化与回执不一致，不改正文、状态、更新时间或正式注册表。
- 最小修法：writeProjectRegistry 先按规范化后的唯一键收集有效别名，若数量超过 PROJECT_ALIAS_MAX=500 就在原子写之前整批拒绝，返回 ok:false 及明确上限、意图数与未写入说明；不再悄悄截断。applyProjectRepair 面对失败不进入改行事务，原别名文件字节、数据库行与 updated_at 均保持原样，真实 memory_admin projects apply 回执追加「这次没改完」。恰好 500 条、499 条增到 500 条与下一次写入口归一的正常路径保持不变，不改上限、schema、查询或解析规则。
- 判据与相邻：tools/probe-project.mjs 新增 P647a–e，273→278，覆盖恰好 500 条正对照、满额新增时明确报错且原表字节/记忆行/时间原样、真实管理回执不冒充成功、499→500 条可正常落表和改行且下一次写入归一、直接写 501 条整批拒绝且不创建文件。旧实现 .analysis/p647-red3.log 为 274 通过 / 3 失败（b/c/e），a/d 正对照通过；修后两次独立全过，单独运行实测 20887ms / 22242ms，正式统计环境 --only=probe-project 记 278 条、20.6s。相邻 probe-project-alias、project-filter、project-pages、project-readonly、project-scope 同轮全过；未跑全量。
- 口径与还原：tools/baselines.json 只改 probe-project counts 273→278、ms 15985→20600，budgetMs 64000 不动；223 支 counts 合计 10119、ms 合计 1166403，对外含根验证自身一条为 10120。当前文档口径同步，历史读数保留；骨架重生。需还原时按备份恢复本次源码、探针、基线、文档并重生骨架；未推送、未发版、未同步实装、未重启 DSH，不写正式库。

## 0.79.0 修复记录（随 0.79.0 发布） · P646 注入增益账先按可见范围过滤再取窗口

- 起点 clean HEAD ca1f20b7，发布版本仍 0.78.0。改生产源码前备份 D:\备份\20261220-034523-p646-leverage-hidden-window\originals-head.zip（25,132,905 B，git archive HEAD），路径记在 .analysis/p646-backup-path.txt；只在隔离临时目录用合成日志复现，未读改正式库。
- 缺陷与边界：lib/macro/leverage.js 原先先从整份日志取最近窗口、算好全部轮数与老格式/缺基线条数，再只遮掉私有 pickedRows。于是只有隐藏条时，回执仍直接报出私有轮数与条次；混合账把私有的老格式条次和缺基线条次算进说明；后来的私有注入还会占满窗口，把较早的可见增益整段挤掉。属于按调用方隐藏范围收口前的聚合统计与配额偏差，不是正文或标题泄漏；不改日志、库、读计数或引擎。
- 最小修法：leverageRows 接收 hidden，启用非空隐藏范围时逐轮先剔除匹配的隐藏条次，只保留仍有可见按条记录的轮，再算行、老格式和缺基线条数并截末窗；隐藏的 rc0=-1 与老格式记录同样不进可见轮数。readLeveragePanel 传递 hidden，去掉先出全量统计再计 hiddenEntries 的旧路。收窄视角无可见记录时只说明可见范围里没有可核对记录、省略不等于没发生，不报告隐藏记录规模；有记录时照常计算可见增益，确有隐藏条剔除才补充已略去且不计入的说明。未传 hidden 或空 Set 保持旧全量账与对照，8 位短隐藏 id 也生效，不改阈值、分组归因、schema 或写入。
- 判据与相邻：tools/probe-leverage.mjs 新增 P646a–f，29→35，覆盖纯隐藏不泄轮数/条次/字数/id、混合只算三个可见轮并保留正确增益、窗口不被私有轮挤占、无隐藏与空集正对照旧口径、短隐藏 id、纯隐藏老格式或缺基线不借诊断泄露存在与规模。旧实现 .analysis/p646-red.log 为 30 通过 / 5 失败（a/b/c/e/f），d 正对照通过；修后 .analysis/p646-green3.log 与 p646-green4.log 均 ALL PASS 35/35、exit0，实测 2006ms / 2032ms，基线记 2032ms。局部相邻最终通过：probe-inject-hidden 15/15、probe-injectlog 86/86、probe-inject 17/17、probe-spend 35/35、probe-inject-budget 63/63；未跑全量。
- 口径与还原：tools/baselines.json 只改 probe-leverage counts 29→35、ms 1630→2032，budgetMs 30000 不动；223 支 counts 合计 10114、ms 合计 1161788，对外含根验证自身一条为 10115。当前文档口径同步，历史读数保留；骨架重生。需还原时按备份恢复本次源码、探针、基线、文档并重生骨架；未推送、未发版、未同步实装、未重启 DSH，不写正式库。

## 0.79.0 修复记录（随 0.79.0 发布） · P645 梦境面板按可见范围报覆盖与实时进度

- 起点 clean HEAD c929e276，发布版本仍 0.78.0。改生产源码前备份 D:\备份\20261220-033654-p645-dream-span-hidden\originals-head.zip（25,128,377 B，git archive HEAD），路径记在 .analysis/p645-backup-path.txt；只在隔离临时目录复现，未写正式库。
- 缺陷与边界：lib/macro/dreamledger.js 的日期空结果与首屏实时进度绕过了其他面板都在用的 hidden 范围。按日期筛到空页时，vendor 的 readDreamSpan/dreamsSpan 读整本 dream_log，哪怕唯一命中是别人的 private 记录，也会把它的整理日期写进「账本覆盖」；可见账本实际为空时也能报出隐藏记录的日期。首屏 readLiveDream 枚举所有工作区窗口的租约和 dreamdigest，收窄视角仍显示其他会话的轮数、条数、重复与项目段数量。属于面板聚合的隐私边界问题，不改整理流程、账本正文、租约、日志或记忆。
- 最小修法：dreamsSpan(hidden) 与 readDreamSpan(..., hidden) 复用 dreamHiddenSql/dreamHiddenKeys 过滤后再取 MIN/MAX；readDreamPanel 传入调用方 hidden。收窄视角下覆盖范围只按可见记录统计，连一条可见记录都没有就明说「你的可见范围里还没有任何一条」。readLiveDream(..., hidden) 在非空隐藏集下不返回租约规模，只报 scopedHidden；liveLine 明说实时进度已略去、历史账本仍按可见范围筛选，空账文案也不把隐藏范围说成整个账本没跑过。无隐藏集或空隐藏集的原有列表、实时进度与错误语义保持原样，不改引擎、schema 或写入。
- 判据与相邻：tools/probe-dream-panel.mjs 新增 P645a–e，21→26，覆盖无隐藏集列出同日整理记录、有隐藏集只报可见覆盖日期、只有隐藏记录时不报覆盖、无隐藏集实时进度正对照、收窄视角不泄其他会话规模。旧实现 .analysis/p645-red.log 为 23 通过 / 3 失败（P645b/c/e）；修后 .analysis/p645-green1.log 与 p645-green2.log 均 ALL PASS 26/26、exit0，实测 1279ms / 1177ms，基线记 1177ms。局部相邻独立 exit0：probe-dream-empty 10/10、probe-dream-slim 16/16、probe-dream-supersedes、probe-dream-unsent 8/8、probe-admin-frac 3/3；未跑全量。
- 口径与还原：tools/baselines.json 只改 probe-dream-panel counts 21→26、ms 584→1177，budgetMs 30000 不动；223 支 counts 合计 10108、ms 合计 1161386，对外含根验证自身一条为 10109。根 verify.mjs 的六处旧源码字面匹配同步到传递 hidden 的新签名与调用，原有语义判据不变；根验 ALL PASS，MT068 文档与实测均为 10109。当前文档口径同步，历史读数保留；骨架重生。vendor/VENDOR.json 经 make-vendor-manifest 更新 meow 记账为 2,652,631 B / 前缀 e3f0cc7d6dbb7501。当前文档口径同步，历史读数保留；骨架重生。需还原时按备份恢复源码、根验脚本、探针、基线、文档与厂商清单并重生骨架；未推送、未发版、未同步实装、未重启 DSH。
## 0.79.0 修复记录（随 0.79.0 发布） · P644 注入增益账按相邻基线归因阅读

- 起点 clean HEAD b317ce0d，发布版本仍 0.78.0。改生产源码前备份 D:\备份\20261220-033014-p644-leverage-double-count\originals-head.zip（25,124,799 B，git archive HEAD），路径记在 .analysis/p644-backup-path.txt；只在隔离临时目录复现，未写正式库。
- 缺陷与边界：lib/macro/leverage.js 的增益账对同一 id 的每一条注入记录都拿「现库 read_count − 该轮 rc0」。同一记忆被多轮注入时，更晚发生的读被每一轮重复计入：日志基线 0、0、现库 1，实际只读一次却报 2 次；基线 0、1、现库 2，两段各读一次却报 3 次；最划算排序、条次覆盖与每千字增益也随之失真。是面板统计口径错误，不改写读次数、日志或记忆，不涉及正文越权。
- 最小修法：同 id 的已知条次按日志顺序看相邻基线，每轮只量到下一次注入时的 rc0，末次才量到现库值；基线回退的区间按 0 计，后续仍从较低基线正常累计，单次读数仍被钳为非负。窗口外与老格式、rc0=-1、归属不明规则不变；隐藏过滤与纯读不变，仍按条次统计字数、注入次数与覆盖，不改写入、库结构或引擎。覆盖行明说按相邻基线分段，一次读增量只归一轮；基线相同的多次注入由末次承接后续读，避免重复归因。
- 判据与相邻：tools/probe-leverage.mjs 新增 P644a–e，24→29，覆盖零增量重叠只记一读、两段各一读、同轮重复与单次条目混算、基线回退、窗口只取末两轮仍用下一基线。旧实现 .analysis/p644-red.log 为 24 通过 / 5 失败；修后 .analysis/p644-green1.log 与 p644-green2.log 均 ALL PASS 29/29、exit0，实测 2341ms / 1630ms，基线记 1630ms。局部相邻独立通过：probe-inject-hidden 15/15（7411ms）、probe-spend 35/35（2835ms）、probe-injectlog 86/86（1143ms）、probe-reinject 18/18（1570ms）；未跑全量。
- 口径与还原：tools/baselines.json 只改 probe-leverage counts 24→29、ms 711→1630，budgetMs 30000 不动；223 支 counts 合计 10103、ms 合计 1160793，对外含根验证自身一条为 10104。当前文档口径同步，历史读数保留；骨架重生。需还原时按备份恢复本次源码、探针、基线、文档并重生骨架；未推送、未发版、未同步实装、未重启 DSH。
## 0.79.0 修复记录（随 0.79.0 发布） · P643 取代链的证据随版本读取

- 起点 clean HEAD 7af679ca，发布版本仍 0.78.0。改生产源码前备份 D:\备份\20261220-032303-p643-chain-version-evidence\originals-head.zip（25,121,132 B，git archive HEAD），路径记在 .analysis/p643-backup-path.txt；只在临时库复现，未写正式库。
- 缺陷与边界：lib/macro/chain.js 判断「谁接手了谁」时，只拿当前正文首行核对接手句。接手条后来改首行，旧条里保存的原标题证据会对不上，当前读和回溯读都漏掉已存在的链；历史读还拿当前状态展示旧条；合并给既有条目补上接手句后，回溯到合并前也会把后来才有的关系算进去。是谱系证据的时间归因错误，不改写关系或历史数据，不扩大为正文串库或权限泄漏。
- 最小修法：按 asOf 用版本表取当时的正文与状态来读接手句；核对标记开头时，检查目标截至该时刻已记录的历史版本，当前读也保留后续版本没有覆盖的旧标题证据；同秒前缀消歧用同一口径，历史缺失时保守略过。保留原解析、阈值、回执格式与可见范围，不写库、不改 schema，也不追补或清洗旧记录。
- 判据与相邻：tools/probe-chain-asof.mjs 新增 P643a–g，11→18，覆盖改标题后当前链仍在、归档后回溯显示当时状态与旧标题、合并给旧条加链后当前有而此前没有，并保留原对照。旧实现 .analysis/p643-red.log 为 15 通过 / 3 失败（b、d、g）；修后 .analysis/p643-green1.log 与 p643-green2.log 均 ALL PASS 18/18、exit0，实测 3041ms / 2794ms，基线记 2794ms。局部相邻 probe-chain-hidden 12/12、probe-supersede 48 条、probe-read-history 10/10、probe-asof-scope 与 probe-update-revision 98/98 均通过。根验证原有两条按字面匹配旧 headMatch 调用的静态断言随重构改查新入口与同一开头核对，行为判据不变；随后根验全过。未跑全量。
- 口径与还原：tools/baselines.json 只改 probe-chain-asof counts 11→18、ms 1482→2794，budgetMs 30000 不动；223 支 counts 合计 10098、ms 合计 1159874，对外含根验证自身一条 10099。当前文档口径同步，历史读数保留；骨架重生。需还原时按备份恢复本次源码、探针、基线、文档并重生骨架；未推送、未发版、未同步实装、未重启 DSH。
## 0.79.0 修复记录（随 0.79.0 发布） · P642 邻域错边账读侧不暴露隐藏端点

- 起点 clean HEAD 7cf79ff6，发布版本仍 0.78.0。改生产源码前备份 D:\备份\20261220-031552-p642-neighbor-suspect-hidden\originals-head.zip（25,117,500 B，git archive HEAD），路径记在 .analysis/p642-backup-path.txt；只在隔离临时工作区复现，未写正式库。
- 缺陷与边界：lib/macro/neighbor.js 的注入器读取共享 neighbor-suspect 账时没有按执行者隐藏集合筛选。旧实现把别人的 private 标识写进工作区 debug 日志；账本仅有隐藏边时仍报 withheld 并写日志，短八位隐藏编号也挡不住完整端点，连邻居已被压块的 withheld 计数也包含隐藏边。旧日志实例含隐藏完整 ID；这是原始标识与统计进入工作区诊断记录的问题，不是记忆正文或标题泄漏，也不声称已证实外部利用。
- 最小修法：try 外保留每次调用的 exec，从 visibility.hidden 取范围；账本中的复合键取竖线后的端点 ID，经 hiddenHit 过滤后才参与 withheld 统计、heldIds 和 neighbor-suspect 日志。隐藏边保留在共享账本中，原学习、阈值、清理规则与存储格式均不改；无隐藏范围仍是旧口径。可见边的抑制提示、稍后重试与原账本更新保持原样。
- 判据与相邻：tools/probe-neighbor.mjs 末尾新增 P642a–e，159→164，用隔离工作区的真实 decide 与账本文件验证混合、纯隐藏、短编号、可见边被压块及无隐藏正对照。旧实现 .analysis/p642-red.log 为 160 通过 / 4 失败，e 正对照通过；修后 .analysis/p642-green1.log 与 p642-green2.log 均 ALL PASS 164/164、exit0，单跑 3578ms。局部相邻 probe-inject-hidden 15/15、probe-injectlog 86/86，均 exit0；未跑全量。
- 口径与还原：tools/baselines.json 只改 probe-neighbor counts 159→164、ms 2211→3578，budgetMs 30000 不动；223 支 counts 合计 10091、ms 合计 1158562，对外含根验证自身一条 10092。当前文档口径同步，历史读数保留；骨架重生。需还原时按备份恢复本次源码、探针、基线、文档并重生骨架；未推送、未发版、未同步实装、未重启 DSH。

## 0.79.0 修复记录（随 0.79.0 发布） · P641 历史读取不把当前槽位贴在旧版本下

- 起点 clean HEAD 422b2430，发布版本仍 0.78.0。改生产源码前备份 D:\备份\20261220-030357-p641-asof-slots\originals-head.zip（25,113,991 B，git archive HEAD），路径记在 .analysis/p641-backup-path.txt；只在临时库复现，未写正式库。
- 缺陷：lib/macro/defs/read.js 在 memory_read 的 as_of 回溯读中仍调用 slotsNote。vendor 正确返回旧正文，但 memory_slots 只保留当前正文切出的四格；回执把当前主体小李、事件换 pnpm、结论「锁文件总是冲突」贴在旧版小王与 yarn 的正文下面。旧实现 .analysis/p641-red.log 为 97 通过 / 1 失败，P641a 当前版正对照与 P641b 旧正文均通过，只有 P641c 暴露错配。这是历史版本说明的归因错误，不扩大为正文串库或权限泄漏。
- 最小修法：按已验证的 as_of 字符串口径设 historical；只在显式历史回溯时省略槽位附注。当前版仍展示当前槽位，旧正文、版本链、来源/证据提醒、到期提醒、祖先/邻居与槽位表本身不改；不重写历史数据，不新增迁移。
- 判据与相邻：tools/probe-update-revision.mjs 在 P611l 后新增 P641a/b/c，95→98，a 当前正文和当前槽位吻合，b 回溯正文是旧版而不是新版，c 旧回执不含「槽位：」或新版主体、结论。修后 .analysis/p641-green1.log 与 p641-green2.log 均 ALL PASS 98/98、exit0，实测 34543ms / 33872ms，基线记 33872ms。局部相邻：probe-slots 40/40、probe-asof-scope 13/13、probe-read-history 10/10、probe-chain-asof 全过，均 exit0；未跑全量。
- 口径与还原：tools/baselines.json 只更新 probe-update-revision counts 95→98、ms 36413→33872，budgetMs 100000 不动；223 支 counts 合计 10086、ms 合计 1157195，对外含根验证自身一条 10087。README 中英、docs README/GLOSSARY/ONBOARDING/EVAL-CLAIMS 当前口径同更，CHANGELOG/INTERNAL/FIX 与 check-all 描述同步，骨架重生；历史读数保留。需还原时按备份恢复本次源码、探针、基线、文档并重生骨架；未推送、未发版、未同步实装或重启 DSH。

## 0.79.0 修复记录（随 0.79.0 发布） · P640 注入账的统计口径按可见范围收口

> **一、病与范围。** 注入账此前只把正文里的隐藏 id 遮住；条次、字数、落选原因、邻域与整轮原始长度仍从整份日志聚合。隔离夹具里，别人的 private 条即使被隐藏，其 220 字、私密条次和落选原因仍影响当前执行者的面板。是聚合层绕过可见范围，估算与按条入账本已过滤；没有发现记忆正文泄漏。

> **二、最小改法。** 有隐藏范围时只把日志中明确可归属且可见的 picks 与 drops 计入，明说隐藏条、混合轮整段开销、邻域及无按条归属的旧账不推算；不会把隐藏条混进可见总数，省略处说明不等于没发生。无隐藏范围保留旧口径，不改引擎、注入预算、日志写入或记忆。

> **三、验收与边界。** `tools/probe-inject-hidden.mjs` 由 10 增至 15 条：旧实现 10 通过 / 5 失败；修后连续两次 15/15，单跑 5566ms。相邻注入日志 86/86、增益账 24/24、预算 63/63、花费 35/35 全过，未跑全量。日志没有按条归属的旧记录只记账本本身，不反推整轮或邻域开销；HTTP 账本路由的调用方身份不在本次范围。

> **四、还原。** 改前 clean HEAD `a5e4a289` 备份在 `D:\备份\20261220-025219-p640-inject-panel-hidden\originals-head\files.zip`（25,108,959 B），路径记录在 `.analysis/p640-backup-path.txt`。还原源码、探针、基线与文档并重生骨架即可；仅本地修复，未同步实装、重启 DSH、写正式库、推送或发版。
## 0.79.0 修复记录（随 0.79.0 发布） · P639 花费面板的日志实测遵守可见范围

> **一、病与范围。** 注入花费面板一边按当前执行者可见条目估算，一边却直接汇总整个工作区 `dream-debug.log` 的命中轮次、总字数和条次；另一执行者的私密注入因此会改变本人的读数。隔离夹具中只注入一条别人的私密记忆时，旧面板仍报告 1 轮、100 字。估算与私密标题/id 的过滤原本已存在，问题是原始日志聚合绕开了可见范围。

> **二、最小改法。** 有隐藏范围时只累计日志中已有按条记录、且对这些执行者可见的条目字数与条次；混合轮不再把整轮长度当作可见内容，缺按条归属的旧行不推算，无可见记录的轮不列入。面板明说是日志中可见条目的字数，并指到按轮完整账；无隐藏范围的旧口径保留。没有改引擎注入、日志格式、记忆或配额。

> **三、验收与边界。** `tools/probe-spend.mjs` 由 30 增至 35 条：旧实现 31 通过 / 4 失败；修后连续两次 35/35，单跑 2214ms。相邻注入隐藏范围、注入账、注入预算与成本账探针全过，未跑全量。按条日志只记前八条且只带短 id：可见字数是日志中已记录部分的实测小计，不是整轮总花费；隐藏短 id 同前缀冲突可能少计可见条目，不向隐藏方多报。

> **四、还原。** 改前 clean HEAD `42739c56` 备份在 `D:\备份\20261220-024344-p639-spend-hidden-measure\originals-head.zip`（25,104,800 B），路径记录在 `.analysis/p639-backup-path.txt`。还原源码、探针、基线与文档并重生骨架即可；仅本地修复，未同步实装、重启 DSH、写正式库、推送或发版。

## 0.79.0 修复记录（随 0.79.0 发布） · P638 覆盖导入预览说清新增与替换，下一步命令保留开关

> **一、病与范围。** `import --overwrite` 的预览只读目标库已有 id，不区分跳过与替换：一条旧 id 加一条新 id 被报成「只写 1 条、跳过 1 条」。CLI 的跳过括号在传入覆盖开关后仍不完整，末尾真写命令还漏了 `--overwrite`，照抄会只新增、不替换。只影响预览报告与提示，实际写入正常；不涉及归属规则、远程服务或运行中 DSH。

> **二、最小改法。** dry-run 只有「当前模式确实会跳过」的已有 id 才计入 `skipped`；覆盖模式把它们计入新增的 `wouldReplace`，并仍计入 `wouldInsert`（与真写 `inserted` 的含义对齐）。CLI 显示「会写 N 条（其中替换 M 条）」，重复 id 的提示按模式区分，真写示例原样保留用户给的 `--overwrite`。没有修改覆盖导入清除旧旁表归属的既定规则。

> **三、验收与边界。** `tools/probe-export.mjs` 新增 P638a–d，在隔离库验证覆盖预览计数、CLI 开关与印、不带覆盖的阴性对照，以及带印真写后旧正文替换、新增正文落库、报告 2 写/0 跳过/1 替换。旧实现 **89 通过 / 2 失败**，修后连续两次 **92/92**，首跑单独计时 **12002ms**。相邻 import-coerce、import-links 与 cli-help 均通过，未跑全量；覆盖写入的归属语义和正常路径未改。

> **四、还原。** 修改前 clean HEAD `5083390d` 备份在 `D:\备份\20261220-023759-p638-import-overwrite-preview\originals-head\files.zip`（25,101,059 B），路径记录在 `.analysis/p638-backup-path.txt`。还原源码、探针、基线与文档并重生骨架即可；仅本地修复，未同步实装、重启 DSH、写正式库、推送或发版。

## 0.79.0 修复记录（随 0.79.0 发布） · P637 分步预算覆盖仍守父子约束，面板只把实际生效值说成生效

> **一、病与范围。** 运行时注入预算允许分多次覆盖。先设 `replay=1800`、再只设 `project=5000` 时，旧写入只校验本次补丁；文件留下 `project=5000`，真实引擎却按重放上限封到 1800，回执仍把 5000 标成覆盖生效。已有明确子段时只降低 replay，旧子段同样不会写回夹取或报告调整。另一条只读口径是配置的注入上限更小时，写入回执和预算面板仍单列请求值，读者要靠另一个“实际生效”总数自行推算。影响运维读数和落盘规范性，引擎此前已按上限实际封顶，不涉及私密数据泄漏、记忆正文或 DSH 进程。

> **二、最小改法。** 底层写入先把已落盘的显式覆盖与新补丁合并，再走原有取整、范围与父子校验；只保存规范化后的显式覆盖，继续不为未写段写默认值，沿用的父子夹取进入 adjustments。宏层在已有覆盖行旁标出实际生效的较小值，并在写入回执列出受配置与上层上限压缩的段；请求覆盖仍保留在文件中，配置放松后可重新生效。只改这两处和探针，未动参数、区段范围、引擎封顶规则或真实配置。

> **三、验收与边界。** `tools/probe-inject-budget.mjs` 新增 P637a–e：已有重放下限时单改项目段、工具口真实回执、已有子段时只降重放、配置小于请求值，以及未写段继续继承的正对照。旧树运行新探针为 59 通过 / 4 失败，失败中保留一条解析正对照；修后连续两次 63/63，单跑 2169ms。相邻注入、隐藏范围、重注入和工具面探针全过，未跑全量。

> **四、还原。** 修改前 clean HEAD `670fbc59` 备份在 `D:\备份\20261220-023115-p637-inject-budget-merge\originals-head.zip`（25,097,629 B），路径记录在 `.analysis/p637-backup-path.txt`。还原源码、探针、基线与文档并重生成骨架即可；仅本地修复，未同步实装、重启 DSH、写入正式库、推送或发版。

## 0.79.0 修复记录（随 0.79.0 发布） · P636 会话归档重名槽耗尽时保留双方

> **一、病与范围。** 归档时若已有同名文件，会依次尝试 `-1` 到 `-999` 后缀。旧循环在找到上限后退出，却未确认最终目标是否仍被占用，随后移动可覆盖既有归档。仅影响归档命名碰撞达到上限的恢复路径，不涉及正常移动或对运行中 DSH 的操作。

> **二、最小改法。** 命名尝试后若目标仍存在，记录 `archive-exhausted` 并跳过该文件，源文件、旧归档均保持原样。命名顺序、移动方式、计数与其他清理规则不变。

> **三、验收与边界。** 在隔离临时目录构造满槽与空槽正对照；旧实现 39 通过 / 2 失败，满槽时源被挪走且旧归档被覆盖。修复后连续两次 41/41，单跑 3021ms。仅局部验证，未同步实装、重启运行中 DSH 或发版。

## 0.79.0 修复记录（随 0.79.0 发布） · P635 主题聚页要求候选跨每位成员达标

> **一、病与范围。** 主题式导航聚页原本先吃进一组关键词相近的记忆，再用逐渐扩大的关键词并集挑选后续成员。桥条一旦加入，它带来的宽泛词汇会把仅与某一位成员共享一个词、与其余成员并无共同词的其他条目也拉进同一页，弱化成员之间的真实联系，和手册说的「成员两两共享至少两个关键词」不一致。问题属于默认关闭的主题导航成组质量，不涉及私密正文泄漏。

> **二、最小改法。** 每个候选必须分别与当前组内每一位成员达到关键词交集门槛，才允许加入并继续作为种子扩展；不再把前几位成员的词合成一张更宽的准入门票。种子贪心顺序、去重、阈值常量、投影结构、存储和其他工具均保持原样。

> **三、验收与边界。** 主题聚页探针 49→52 条：旧实现 51 通过 / 1 失败，仅宽词表桥梁反例误聚一页；修复后连续两次 52/52，单独计时 1680ms。三成员对照及 minShared=1 兼容对照均通过，仅局部验证，未同步实装、重启运行中 DSH 或发布新版。

## 0.79.0 修复记录（随 0.79.0 发布） · P634 同题解释只为可见候选分配扫描配额
## 0.79.0 修复记录（随 0.79.0 发布） · P634 同题解释只为可见候选分配扫描配额

> **一、病与范围。** memory_admin(action="why") 的同题冲突提示，原本先取同层 active 候选的最新 120 条，再排除自己和别人的 private。隐藏条目若占据窗口，会挤掉更旧的可见冲突，让解释误报「没有发现同题冲突」。这是解释完整性与配额隔离缺陷；隔离探针同时确认私密标题与正文未进入输出，不把配额问题说成正文泄漏。

> **二、最小改法。** 先排除自身与当前不可见 id，再从可见候选中取前 120 条评分；120 条上限、35% 重叠门槛、最多展示三条与解释文案都不变。只改宏层 why 的候选选择，不改召回排序、写入、schema、归属账本或提示。

> **三、验收与边界。** probe-validity 新增正对照、隐藏占位和输出边界三条；旧实现 16 通过 / 1 失败，修改后连续两次 17/17，单独计时 2064ms。参数与边界探针 374 条、真实跨执行者共享探针 83 条通过。仅局部验证，未同步实装、重启运行中 DSH 或发布新版。

## 0.79.0 修复记录（随 0.79.0 发布） · P633
## 0.79.0 修复记录（随 0.79.0 发布） · P633 旧目录首次复制、升级后分区隔离

> **一、病与范围。** P632 把新工作区的目录键换成完整路径的 64 位摘要，但旧键目录已经存在时仍继续直接用旧路径。两个曾发生旧键碰撞的工作区因此继续共享快照和版本目录；一个有权限的轮转可删到另一个刚写的数据。邻域错边账、修过账、已见账与体验收件箱也有同样的旧路径共用。这里是被隔离探针证实的文件分区缺陷，不声称已造成线上数据丢失。

> **二、最小改法。** 首次访问若新键未成形、旧件存在，先把旧目录完整复制到唯一临时路径再改名到新键，旧文件则复制临时件后硬链接到新名，不覆盖并发先创建的新件。后续只读写新键下的副本，旧路径与旧件保持不动。三类邻域路径与体验收件箱按文件复制；已见账只有文件里的 sid 与当前会话一致才复制，否则从空账开始。没有批量搬迁、清理旧件或数据库迁移。

> **三、验收与边界。** 旧实现红测 25 通过 / 8 失败，修改后 probe-p3-sec 33/33、实测 1899ms；A 轮转后旧目录仍 9 份、A 剩 7 份、B 仍 9 份。相邻快照、快照 CLI、邻域、体验收件箱、存储边界与项目只读探针通过。升级前已经混写的旧内容会作为兼容副本被复制，没有归属元数据可供追溯拆分或清洗；本次只隔开之后写入。未同步实装、未重启运行中 DSH、未发新版。

## 0.79.0 修复记录（随 0.79.0 发布） · P632 目录键完整摘要与旧路径兼容

> **一、病与范围。** 快照、版本、邻域账本和体验收件箱都用可读工作区键派生落盘路径。旧键先把非 ASCII 和标点压成下划线，再对结果截取短摘要；两个不同合法路径如果压平后相同，就可能选中同一路径。碰撞可让一个工作区的快照轮转动到另一个工作区的文件，或让邻域去重、修复记录互相串账。这是本地路径命名缺陷，不是已证实的线上数据丢失。

> **二、最小改法。** 新键保留可读前缀作为排障标识，但摘要覆盖完整规范化文本并取 SHA-256 前 16 位十六进制（64 位）。快照目录、版本目录、邻域已见/疑边/修复三类账本与体验收件箱统一走新键。已有旧文件时继续使用旧路径，新工作区才创建新键路径；没有批量搬迁、删除或数据库迁移。

> **三、验收与边界。** P632a–e 覆盖两个独立合法路径、摘要长度、五类旧路径仍可读、新路径独立、收件箱旧账兼容。旧实现 22 通过 / 2 失败，修改后定向 27/27；相邻邻域探针更新旧 8 位断言后 159/159，快照、快照 CLI、体验收件箱与存储边界通过。64 位摘要把随机碰撞概率降低，不声称数学上绝无碰撞；未同步实装、未重启运行中 DSH。

## 0.80.0

> **0.80.0 里程碑** · 检索先给证据，读取按需展开，常驻状态更稳
>
> **一、检索与读取不再默认倾倒长文**
> - 长条目检索命中默认返回围绕查询词的**原文逐字摘录**（最多 100 个 UTF-16 码元，原样切片，标注「原文摘录」与全文入口），不再用拼接摘要代替原文；短条照常原样返回。保留 `abstract:false` 与 `content_max` 的旧展开/截断能力。
> - `memory_read` 默认读取原文摘录（长条最多 320 个 UTF-16 码元）并给出缺口与展开入口；`mode:"full"` 保留完整正文、精确数字、条件、否定和历史原话，`section` 按 Markdown 章节或段落读取，`query` 按命中词定位。默认不主动带星图邻居（`neighbors:0`），需要关联时显式传 `neighbors`，旧的完整读取仍可一步到达。
>
> **二、只在需要时付星图的成本**
> - 本地命中已有强/中证据时不再默认扩散星图；零命中、全过期、仅弱证据或显式给 `memory_ids` 时才自动扩散。`expand:true` 仍强制扩散，`expand:false` 仍关闭，版本/历史/时间点查询的既有保护保留。
> - 融合榜保留「原文摘录」标记，避免把片段当整条正文；本地降级结果仍给证据与融合格式。缺中文重排模型时的提示按模型目录每进程只提醒一次，就绪后重置，`rerank:false` 仍可关闭。
> - 连线适配层原样转发调用方的毫秒预算；跳去星图后，强本地命中的装饰性查询不再把未挂星图引擎的首次检索白等满 30 秒（同一回归探针 32.5 秒降到 1.33 秒）。
>
> **三、常驻状态更短、更稳**
> - `macro-memory:ambient` 的默认注入只保留长期规矩与未收尾待办（含所属项目和过期说明），不再因普通记忆总数、近七天计数或项目计数变化而漂移；带内容寻址版本 `v1#hash8` 与默认 420 字符硬预算。历史与背景仍留在主库按需检索。
> - 常驻版本只标识展示内容，宿主仍会在上下文变化时重发完整投影；本版不声称只发送增量。`buildAmbient` 保留为兼容诊断视图。
>
> **四、工具面与验收**
> - 十个工具的宿主投影 schema 合计 21,095 B；紧凑指南同步新默认，读/检索说明与预算入口一起更新。237 支自检 / 10,653 条可执行断言，含 `probe-cost-on-demand` 46 项成本防线（原文逐字保真、UTF-16 边界、按需展开、星图三态、重排提醒去重、常驻版本与硬封顶、调用预算透传）。
>
> **升级注意**
> - 旧调用依赖默认返回长全文、12 个星图邻居或总是扩散星图时，请分别显式使用 `memory_read(mode:"full", neighbors:12)`、`memory_search(expand:true)`；短条与旧显式参数保持兼容。
>
> **已知边界**
> - 摘录只给定位所需片段，要逐字核对完整条件、数字或否定时展开全文；章节与词面定位找不到时会给缺口、可用章节与全文入口，不冒充已读。常驻压缩视图只列规则和待办，不包含全部身份、项目背景与历史。

## 0.79.1

> **0.79.1 修复** · 让跨平台验收夹具不再依赖特权与主机盘符

这是 0.79.0 的验收夹具补丁，不改变记忆库、工具行为或公开接口。0.79.0 的标签构建在 Ubuntu 上暴露出两处只在特权或异构主机出现的测试假设，现已修正并保留原有的正反对照。

- **归档轮转失败由真实故障注入验证**：成本、注入、花费账本的三份轮转探针原本依靠把归档文件设为只读来阻止改名；在拥有特权的 CI 里仍然可以改名，P720 的“轮转失败”场景因此实际成功。现在只在临时夹具内拦截当前账归档这一次改名并抛出 `EACCES`，确认两代旧账原位保留、追加记录仍成功、连续失败只增加告警次数；解除注入后第三次记账正常轮转并清除告警。生产轮转逻辑不变，探针也不依赖文件权限或是否以 root 运行。
- **旧收件箱哈希碰撞使用真正跨平台的同一旧键**：碰撞探针原先用 `E:/…` 盘符路径生成旧哈希，在 Windows 上能得到预选的碰撞文本，在 POSIX 上却被当成相对路径并受当前目录影响。现在非 Windows 主机使用固定的 POSIX 绝对路径，Windows 保留原盘符路径；两段预选文本的旧哈希前缀相同、完整哈希不同，才能真实验证两个旧路径撞到同一旧键时的各自迁移与候选隔离。生产规范化与迁移规则不变。

两处修复的本机定向探针均全过；夹具修复提交 `ea3554b5` 与 0.79.1 版本、市场索引提交 `614a2410` 已推送主分支。主分支工作流 [run 769](https://github.com/hanhan9999999999999999999/dsh-macro-memory/actions/runs/50637144549) 的 Windows、macOS、Ubuntu Node 24 轻量任务与 Ubuntu 全量判据全部通过。公开计数、功能与兼容边界沿用 0.79.0；0.79.0 的标签保留为失败历史，不移动或重打。

## 0.79.0

> **0.79.0 里程碑** · 让回执经得起核对，让日常记忆更稳、更准确

这一版把 0.78.0 之后持续排查、隔离复现并修复的可靠性改进汇成一次整版更新：写入、清理和归档不把未落盘的动作报成完成；统计与注入账遵守可见范围；Unicode、日期与敏感号码按真实口径计算；导入、存储和清理在异常与边界条件下保住已有数据。公开工具仍是 10 个，没有要求手工迁移的新步骤。

### 回执如实说明持久化结果

- **清账失败不冒充已经清掉**：补连队列或星图屏蔽后的本地观察账写盘失败时，回执不再继续承诺「已摘除」「观察记录已一起销账」；星图已经成功的动作照实保留，旧账还在盘上就明确说还在，恢复写入后可以正常重试清账。
- **新增、撤销与轮转按真实结果记账**：邻域错边账、修过账写失败时返回失败或零；快照版本档只把真正删掉的旧档算作已清理，并报告仍在磁盘上的旧档；密钥审计日志轮转失败时保留当前与上一代，恢复后继续归档；成本、注入、花费等账本读不出来或轮转失败时会明说，不再显示成正常合计或空账。
- **批量失败逐项交代**：导入事务回滚后不再把已回滚的插入、替换数量留在错误回执里；会话账归档目录建不成时，按受影响的文件逐份报失败，不再用一条系统错误的条数冒充失败份数。

### 只读不改库，统计守住可见范围

- **读取不再顺手建旁表**：原文锚点、槽位和到期提醒的只读查询使用独立只读连接并在结束后关闭；缺少旁表时不会因为一次读取而改变旧库结构，只读查询用过的数据库句柄也及时归还。
- **隐藏条目不改变你的账**：审计统计、注入账与花费估算、整理覆盖、版本链追溯、错边账与邻域提示、待补队列、项目版本线与快照对比，都只按调用者可见的信息解释与计数；别的执行者的 private 条目不参与你的合计、排序、来源归属或下一步建议。
- **库概况同账**：未知历史状态在概况里并入 active，三态合计、分层与项目计数不再互相矛盾；只读列表和统计不因隐藏条目存在而虚增。

### 检索、注入、整理与关系图更可靠

- **参数真的按说明生效**：补连、注入再提供与 lesson 选项按配置执行；预算覆盖以实际生效值回显；显式 as_of 只读当时有效的版本、槽位与到期状态，不拿当前库冒充历史。
- **检索与整理保留应得的结果**：星图召回为跨工作区候选保留名额，跳数受限时仍能找到可行路径；整理覆盖与阅读增益按可见证据归属；重复候选与完成态陈述不再混进不该出现的建议或提醒。
- **星图、项目页与体验收件箱收口**：蓝图多父节点先认根边再算层级；星图坏缓存可重建、分享不再重复计边且保留焦点与来源；项目页立场计数一致，收件箱按实际截断后的摘录指纹去重并兼容旧账，导入源与存储目录各自隔离，截断后的名字不会合并到同一个键。

### Unicode、日期与号码校验按真实口径

- **不劈开 emoji，也不虚报字数**：标题、首句、画像、诊断、事件载荷、工作区键与连线备注在截断和落盘时保护 Unicode 码点或字素边界；额度账、注入快照和输入长度按真实字数计算，一段表情不再被当成两倍长度或被误判超限。
- **日期按本地日历解释**：项目、列表、整理建议与到期天数按本地日期显示和计算，昨晚日终到期今天如实算 1 天；相对日期跨月、跨年、本地午夜与日程边界按日历推进，越界到期的相对期限不再写成坏时间戳并错怪存储。
- **到期提醒更懂语境**：中文与英文的相对到期承诺可被识别，已完成的陈述和事件名词不会误当承诺；年末日期先于月末形近解析，过期的待办不会继续摊在「还没收尾」里。
- **敏感号码先验真**：导出扫描只把真实 MasterCard 2 系列区间识别为卡号候选，身份证校验检查真实存在的日历日期；提醒仍只提示，不改写或阻断导出。

### 验收与兼容

- 当前为 **236 支自检探针脚本、10,607 条可执行断言**；每项修复均先在隔离夹具复现，再以最小改动通过局部与相邻探针。本次发版在隔离 `DSH_HOME` 的干净宿主完成整版验收：234／234 支通过，3 支因没有可查的 DSH 宿主而跳过（不计入通过数），耗时 1386.2 秒，退出码为 0；根自证末条使实际计数比基线多 1，确认后保留该口径。
- 验收工具同步修正两处误报：自由变量扫描识别箭头函数、函数声明的形参绑定；诊断测试用显式样例常量验证旧版本字符串被原样保留。新增对照固定了不误报与真实自由变量仍被抓住两个方向。
- 运行时仍为 Node.js ≥ 24（内置 node:sqlite），公开工具仍为 10 个；不要求手工迁移已有记忆库，保留既有存储格式与兼容读取旧路径的边界。
- 本版更新本机源码、打包与分发内容；已经运行的 DSH 实例由主人自行同步并重启后加载新版本，本鲸不擅自结束或重启进程。

## 0.78.0

> **0.78.0 里程碑** · 让自动反思有据可查，让关系地图真正可读

这次版本把「经验沉淀」和「关系回忆」两条日常路径做扎实：反思不只看模型说了什么，还核对本轮真实成功的动作、最终有效的记忆状态与回执；关系记忆则从原料升级成可以阅读、可以继续追问的地图。同时继续收紧私密边界，让审计统计、缓存、快照和项目名单不会因为别的执行者存在而改变。

### 自动反思：做过什么，与最终记住了什么

- **成功也有可复用的经验**：一轮完成多个成功动作后，反思明确提示这是必交作业；只写项目流水账、只写事实、只说“无需记忆”或写进已归档条目都不算完成。只有本轮确实新建或补全了**仍处于 active 状态**的 lesson 正文才结账；漏交会留在无跟进账里，之后可以补做。
- **有证据的要求，而不是猜命令**：反思材料附上按发生顺序整理的本轮成功工具动作、关键命令和最终验收回显；失败尝试不混入成功流程，长流程保留开头与结尾并标明省略数量，文件编辑只取路径、未知工具不回灌任意正文。
- **证据材料先脱敏再限额**：常见令牌、授权头、密钥赋值、命令行凭据开关与 URL 密码在进入摘录前遮蔽，保留可复用的命令结构和普通参数。它是一层证据卫生，不替代独立密钥管理。
- **事故与纠正不会被节拍吞掉**：关闭常态反思时，用户明确纠正和真实工具事故仍按设计进入反思；仅调用记忆工具就失败、或完成三步左右的短成功流程，也不再被普通七步节拍拦下。普通无事故的短轮仍保持安静，避免把闲聊变成记忆噪声。
- **并行会话各记各的账**：同一工作区多个会话的待验卡按会话隔离，不再后写覆盖前写；各自只能结清自己的卡，过期只清理真正抽中的卡，旧版无会话卡与无主卡有明确兼容规则。自动工具编码调用按实际结算结果统计，失败子调用不会被预测成功。
- **先搜后写，补全不重造**：提示要求先查同题教训；已有教训用更新或追加来补全新证据，避免拆成一堆零散、互相冲突的经验碎片。

### 关系回忆：读得懂，也查得下去

- **`memory_graph` 返回结构化关系地图**：不再原样转出一大团厂商 JSON，而是解释关联类型与方向、保留权重和文字证据，并说明权重只是关系强度、不是真伪判决。结果会保持可见范围约束，只读且不刷新命中或最近访问。
- **一条记忆可以直接读到最相关的邻居**：地图附上至多三个最相关邻居的短摘要，先帮助判断“值得继续读哪条”；需要原文时再用 id 调 `memory_read`。邻居全被隐藏时不会捏造摘要，孤立条目会说明下一步可以怎么建立联系。
- **人工连线即时可见**：在关系地图里补一条连线后，详情立即按新关系重算，不再需要等整张图下次重建才看得到；地图别名与工具说明统一为“关系地图”。
- **来源与关系都有可见口径**：来源归属不再从含别人私密 id 的旧整理账里挑一轮摘要；别人 private 条目不会影响你的关系地图、整理账、版本名单或快照判断。

### 私密边界与诚实读数

- **统计不把隐藏条目算进来**：敏感排查的“尚未查看”“热门项目”等截断说明只统计调用者能看到的记忆；隐藏条目也不占用查看名额。
- **跨执行者不串视图**：注入条目的短期缓存用带长度边界的密码学摘要区分可见集，不同可见性不会因旧版 32 位指纹碰撞共用一份文本；快照比较遇到“你的视角为空”时，会明确提醒退回这一份会清掉你可见的多少条。
- **项目版本线按你的可见信息判断**：别的执行者新建同名私密项目，不会让你原本公开的项目版本发布记录突然消失；别人私密计划也不会混入你的已知项目名单。
- **边界说清楚**：反思仍由模型提出候选、调用真实记忆工具落库，插件核验的是真实动作与数据库最终状态，不是语义质量评分，也不会替模型自动杜撰 lesson；脱敏规则覆盖常见形式，不宣称识别任意秘密。关系权重是检索与整理的辅助，不等于事实保证。

### 验收与兼容

- 223 支局部探针脚本、**10,046 条可执行断言**，每项修复均以隔离夹具复现、最小改动后验证目标与相邻路径；发版前另做完整验收。
- 运行时仍为 Node.js ≥ 24（内置 `node:sqlite`），公开工具仍为 10 个，不要求用户手工迁移数据库，也不改动已有仓库数据格式。
- 本版是本机代码与打包内容的更新；已运行的 DSH 实例需要由用户重启后才会加载新代码，本鲸不擅自结束或重启进程。

## 0.77.0

> **0.77.0 里程碑**

更可信的记忆边界，更完整的续做，更好懂的说明。这一版不追求新概念，而是把「记得住」做成更可信的日常工具：别人的私密不会被你的写入带走，共享内容不会因一次合并丢掉边界，没有真正变化的内容不乱刷历史，被打断的后台工作能接着做，项目版本问题能回到真实发布记录。门面也重新画了一遍：十个工具、每一轮、一本账现在都能用图看懂。

### 记忆归属与私密边界

- **版本另存不丢归属**：版本更新换成新条目时，新行继承原来的所有者、可见范围与层级，实际编辑者另记；原私密内容不会因新 id 没有归属而变成可读。
- **协作者不能改写原主人的范围**：另一位执行者向共享条目补充信息，只更新实际编辑者记录，不会把原主人的 `workspace` 收紧成自己的 `private`，也不会放宽成 `global`；原作者主动调整自己的范围照常生效。
- **显式 private 只并入本人条目**：别人的公开条目即使逐字相同，也不会接收你的私密标签、重要度或文档归属；你会得到自己的私密副本，原公开行保持原样。
- **自动巩固不污染公开摘要**：包含私密材料的自动巩固只新增调用者自己的私密摘要，不覆盖自己或他人的公开 `topic`；公开摘要继续正常巩固。
- **层级先归一，再判断范围与告警**：`remember` 的层级入参允许首尾空白时，先按上游同一口径归一，再决定默认范围、合并候选和归属；合法的 `user/soul` 保持默认私密，无效层名或错误类型仍由上游明确告警并实际落进 `fact`，不会静默改写。
- **组合更新的省略项也说清楚**：只改重要度并再次提交超过 24 个关键词时，即使库里的前 24 个没有变化，`memory_update` 仍会报告哪些词被上限截掉；同值 `status` 更新继续明确说明「status 已经是 …」，不让回执优化吞掉原来的提醒。

### 写入、版本与旁证一致

- **只有真实写入才留版本和改证据**：更新被拒、正文没有实际变化或只是合并关键词/重要度时，不再凭空增加修订、重算槽位或刷新正文指纹时间；被拒短稿保留旧旁证。
- **元数据更新与真正改写分开**：同正文更新可只改状态、范围、重要度或关键词；新版本另存时仍正确应用显式状态，文档归属随真实版本保留。
- **到期提醒与显式证据可控**：用户明确清除的到期提醒，不会被后来的同正文元数据合并重新推断出来；显式 `verified` / `disputed` 证据可独立补充，自动证据跟真实正文变化走。
- **重复恢复同一版是空操作**：恢复旧版先按与普通更新相同的正文规范化比较；回退到与当前有效正文一致的旧版，不再虚报已更新、反复写修订或恢复过期元数据。
- **槽位回执如实说明**：本来没有语义槽位的短事实，改正文后不虚报「已清掉槽位」；确有旧槽位被清才报告。
- **敏感入库账与纠正证据绑定真实落库条目**：不再在版本分流后记到旧 id 或未持久化的新 id 上。
- **内部追加句不触发版本换代**：自动合入的追加句即使引用 `v1.2.3`、`2.0.0` 这类版本样式，也只留在原条并正确失效；公开 `memory_update` 换版本号时仍保留新旧版本并存。

### 搜索到发布，项目版本有据可查

- 项目历史版本问题会核对项目归属、已交付发布和显式版本关系，区分否定句与计划中的未来版本；多条版本记录并存时，能按实际发布主体追溯。
- 发布说明与版本检索只使用有依据的归属证据，不把模型猜测当成已发布事实。

### 后台巩固与反思能续做

- 用户插话打断正在进行的 `dream` / `reflect`，或工具把后台消息标成等待时，任务会持久保留；恢复时沿用同一组材料、原报文与租约，不从头另开一轮或误当成新写入。
- 等待续做的任务不会因租约到期被清掉；取消信号已经中止时，停止钩子只保存等待状态，不再抢着结算或封存。
- `dream` 正常结束后会继续接力等待中的 `reflect`；运行期错误与队列已接收后的插件委派钩子失败，都不会把真正仍有效的任务状态清掉或释放错租约。

### 更清楚的门面

- 中英文 README 重做为可扫读的图解入口，新增十工具地图、架构图、私密边界图，并重画主视觉与单轮流程图；npm、DSH 市场和 GitHub 的能力说明同步更新，不再使用「8/9 个工具」或旧自检数字。

### 验收与兼容

- 源码自检：223 支探针脚本、**9,953 条可执行断言**；各修复均用局部真实引擎探针先复现、再验修复与相邻回归，发版前另做完整验收。
- 运行时仍为 Node.js ≥ 24（内置 `node:sqlite`），公开工具数仍为 10；没有要求用户手工迁移数据库。
- 归属与合并修复防止后续越界；已被旧版本误改的历史记录不自动回写。备份或恢复旧库前按操作手册先停写、留副本。

> **发版后维护（2026-12-19，未发版）** · 关系地图、人工连线即时可见与整理归属收口（P629–P631）
>
> **一、病与改法。** P629：`memory_why` / 阅读来源归属原先直读 `dream_log`，可能选中正文含别人私密 id 的旧整理账，并把那一轮摘要当作可见条目的来源；现在走账本自己的可见性过滤，并稳定取过滤后最早命中。P630：`memory_graph` 原样回传厂商邻居行，类型和权重难读，读一条关系还要逐条打开邻居；现在输出结构化关系地图，解释关联类型、保留权重和文字证据并注明权重不是真伪判断，最相关的至多三个可读邻居各附不超过 180 字的单行摘要，说明孤立的下一步，且继续保持只读、不改命中/阅读/最近访问。P631：星图人工连线就地加入边后刷新了签名与统计，却没重建详情优先使用的邻接索引，新连线在整图重建前可能从详情里消失；现在策展变更后就地重建索引。
>
> **二、判据。** P629 审计隐私探针由 15 条增至 18 条，旧实现 16/18，P629b/c 红，修复后 18/18、实测 9852ms。P630 关系地图探针由 16 条增至 23 条，旧输出 17/23，P630a–d/f/g 红；实现后仅多邻居 P630d 仍红，复查为 P631 缺索引刷新，补齐后 23/23、实测 5353ms，原星图探针 ALL PASS。仅局部隔离验证，未跑全量。
>
> **三、读数边界。** 改宏层来源归属、关系地图与提示、星图内部索引、探针、清单、基线、骨架和文档。仍 223 支，合计 10045 条 / 1143406ms，含根验证自身一条对外 10046；P629 探针 counts 15→18、ms 8573→9852，P630 探针 counts 16→23、ms 5273→5353，预算不变。不增删公开工具，不改存储 schema、版本或客户端。0.77.0 已发布内容不动；本地维护未推送、发版、同步实装、重启 DSH 或写正式库。
>
> **四、还原。** P629–P630 宏层与探针按 `.analysis/p630-backup-path.txt` 指向的工作树快照恢复，原星图文件按 `.analysis/p631-backup-path.txt` 恢复；重生 vendor 清单与骨架，无数据库迁移。

> **发版后维护（2026-12-19，未发版）** · 项目版本线的已知项目名单按可见口径（P628）
>
> **一、病与改法。** 项目画像的版本线会把“别的已知项目名出现在发布句主语位置”当作外部发布来排除，但已知名单来自 storedProjectNames 对 project / fact / lesson / rules / topic 五层的无差别 DISTINCT project，没有应用调用者 hidden。同一个用户的公开 ops「Atlas 1.2.3 已发布…」原本进入版本线；另一 agent 新建名为 Atlas 的 private 项目后，它就被移出。公开读结果随隐藏项改变，也可用来试探私密项目名。现在 storedProjectNames 接受可选 hidden，只读 id/project 元数据并按 hiddenHit 排除不可见行；项目画像和搜索的项目过滤展开传调用者隐藏范围。显式工作区别名、版本识别规则及旧无 hidden 调用保持原行为。
>
> **二、判据。** 隔离真实引擎的 project-filter 探针由 13 条增至 18 条，新增 P628a–e，甲乙为不同 agent。旧实现 15 PASS / 3 FAIL：a 正对照通过，b/e 的公开版本线因他人私密名称而消失，d 的名单未过滤；c 的正文不直接外泄。修复后 18/18、实测 3773ms。相邻项目 0、范围 13/13、搜索版本线 120/120、别名 20/20、只读 10/10、专题页 28/28，均退出码 0；仅局部验证，未跑全量。
>
> **三、读数边界。** 只改宏层项目名单读取、画像与搜索项目范围传参、对应探针、骨架、基线、文档。不增删公开工具，不改存储 schema、私有归属记录、依赖、客户端或版本，不自动改库。本支 counts 13→18、ms 2370→3773，预算不变；全库仍 223 支，合计 10,035 条 / 1,142,047ms，含根验证自身一条对外 10,036。0.77.0 已发布内容不动；本地修复未发版、推送、同步实装、重启 DSH 或写正式库。
>
> **四、还原。** 按 .analysis/p628-backup-path.txt 指向的 clean HEAD 备份恢复源码、探针、基线与文档，再重生项目骨架；无数据库迁移。

> **发版后维护（2026-12-19，未发版）** · 反思证据卡的通用凭据脱敏（P627）
>
> **一、病与改法。** P624 的成功流程证据卡已有有界截断和基础凭据脱敏，但旧规则只认固定名称，通用 API_TOKEN / AWS_SECRET_ACCESS_KEY 赋值、带值的 --token / --client-secret 开关、URL 用户信息里的密码仍可能原样进入反思摘录。现在在截断之前补上通用敏感键赋值、常见 CLI 凭据开关与 URL userinfo 遮蔽，保留命令结构、接口主机、普通参数与成功回显。这是证据卫生加固，不宣称识别所有任意秘密。
>
> **二、判据。** 隔离真实引擎的 reflect-settle 探针 68 增至 71 条，全部为动态拼装的构造凭据。旧实现 69/71，P627a 的赋值、CLI 开关值和回显凭据以及 P627b 的 URL 凭据未遮住；P627c 的 tokenizer / tokens 普通文案正对照保留。修复后 71/71，实测 2175ms；真实轮末钩子 67/67，相邻融合探针、反思消息探针与工具体积预算通过。
>
> **三、读数边界。** 只改厂商内部证据脱敏函数、探针、厂商清单、骨架、基线与文档，公开十工具、提示词、schema、证据门槛与顺序、依赖、客户端、版本不变，也不自动写 lesson。本支 counts 68→71、ms 2653→2175，预算 30000 不变；全库仍 223 支，合计 10,030 条 / 1,140,644ms，含根验证自身一条对外 10,031。仅局部验证，未跑全量；0.77.0 已发布内容不动，本地修复未发版、推送、同步实装、重启 DSH 或写正式库。
>
> **四、还原。** 按 .analysis/p627-backup-path.txt 指向的 clean HEAD 备份恢复厂商源码、探针、基线与文档，再重生 vendor 清单与项目骨架；没有数据库迁移。

> **发版后维护（2026-12-19，未发版）** · 反思待验卡归属收口（P626）
>
> **一、病与改法。** P625 把并行待验卡按会话分文件保存后，兼容清除仍把无会话的旧卡视为任何会话都可顺手删除：甲结清自己的命名卡、或清理自己的过期卡时，会连带删掉另一张真正无主的旧卡。另一侧，无会话调用从最近写入的命名卡起步，既可能冒领别人的有主卡，也会在旧卡并存时按时间戳跳过它。现在显式清除只处理待验卡自己的归属，旧的无会话卡在它存在时优先按旧口径读取；无会话调用面对有主卡只判 foreign 并保留，结清或过期只清实际抽中的卡，旧命名归属继续兼容，不引入新数据迁移。
>
> **二、判据。** 隔离真实引擎与临时目录，reflect-settle 探针 63 增至 68 条。旧实现 64/68，P626a/c 两项证明命名卡结清与过期清理误删无主旧卡，P626d/e 两项证明无会话调用冒领有主卡或让新旧卡互相饿死；无主旧卡的正常结清保留为正对照。修复后 68/68，冷启动含 shell 采样 2653ms；真实轮末钩子 67/67，相邻融合探针全部通过、反思消息探针通过。
>
> **三、读数边界。** 只改厂商内部待验卡的取卡、归属判断与清除，及探针、厂商清单、骨架、基线、文档。公开十工具、提示词、schema、依赖、客户端和版本不变，没有自动代写经验。本支 counts 63→68、ms 5897→2653，预算 30000 不变；全库仍 223 支，合计 10,027 条 / 1,141,122ms，含根验证自身一条对外 10,028。仅局部验证，未跑全量；0.77.0 已发布内容不动，本地修复未发版、推送、同步实装、重启 DSH 或写正式库。
>
> **四、还原。** 按 .analysis/p626-backup-path.txt 指向的 clean HEAD 备份恢复厂商源码、探针、基线与文档，再重生 vendor 清单与项目骨架；没有数据库迁移。

> **发版后维护（2026-12-19，未发版）** · 反思待验卡按会话隔离（P625）
>
> **一、病与改法。** 自动反思的待验卡此前是同一工作区共用的一张文件。两个会话几乎同时触发时，后写会覆盖前一张；旧实现知道“这不是本窗口的卡”，却不给它另存位置。于是一个会话的卡被别会话结清后，前者的责任再也无法追踪，轮末也不会补记没有跟进。现在有会话标识的卡按会话摘要分文件保存，自己的结清与过期只处理自己的卡，别会话仍不能代结；无会话标识的旧版单卡照常可读、可结、可覆盖兼容。分文件只解决身份隔离，不改变验收门槛，也不自动代写经验。
>
> **二、判据。** 隔离真实引擎与数据库，探针由 56 增至 63 条。旧实现 59/63，P625a、b、c、f 四项分别证明并行卡被覆盖、甲结算读成乙的卡、甲清后原卡已消失、过期判断绕开了别会话的活卡；正常单卡、foreign 不代结、旧卡兼容三项为保留的正对照。修复后 63/63，冷启动含 shell 计时 5897ms；相邻融合、反思消息与命令卡死探针均通过。
>
> **三、读数边界。** 只改厂商内部待验卡的保存、读取、清除与结算取卡逻辑，及探针、厂商清单、骨架、基线、文档。公开工具、提示词、数据库 schema、版本、客户端不变；没有新增跨会话的可读正文或自动写记忆。本支 counts 56→63、ms 4896→5897，预算 30000 不变；全库仍 223 支，合计 10,022 条 / 1,144,366ms，含根验证自身一条对外 10,023。仅局部验证，未跑全量；0.77.0 已发布内容不动，本地修复未发版、推送、同步实装、重启 DSH 或写正式库。
>
> **四、还原。** 按 .analysis/p625-backup-path.txt 指向的 clean HEAD 备份恢复厂商源码、探针、基线与文档，再重生 vendor 清单与项目骨架；没有数据库迁移。

> **发版后维护（2026-12-19，未发版）** · 成功流程反思附上有界证据卡（P624）
>
> **一、病与改法。** 上一轮已要求把多次成功操作提炼成 lesson，但给执行者的只有计数与规范，没有具体动作记录。反思摘录只收对话文本，长轮里关键命令和成功回显可能早被截走；要求写可复用步骤，却让其靠记忆复述，容易漏参或把尝试过当验证过。现在从原生工具结果及 PTC 最终结算中按先后收集成功动作，失败尝试与记忆工具不进卡；每一步限长并脱敏，改写类动作只留定位路径，不带正文，只读动作不复制内容，命令保留参数和成功回显的限额尾段，最多 16 步并明示省略数。成功门槛不变，卡片只随反思消息提供证据，最终仍要实际写成或补全可用的 active lesson；没有新增自动写教训。
>
> **二、判据。** 隔离真实引擎与数据库，自检由 48 增至 56 条。旧实现为 48/55，当时七项都指向证据卡缺口（最终另加 P624h 锁住未知工具白名单）：成功顺序与定位参数缺失、失败调用未区分、脱敏未发生、反思提示没有真实命令和判据、实际消息没有证据、长轮没有限额。最终补 P624h：未知非命令工具没有定位白名单参数时只记成功，不把任意正文或令牌参数当摘要；修复后 56/56，冷启动含 shell 计时 4896ms；成功正对照与无证据旧提示保留。相邻融合层全部通过、命令卡死 10/10、反思消息探针通过。
>
> **三、读数边界。** 只改厂商内部轮次扫描与反思报文辅助、探针、清单、骨架、基线和文档。公开十工具、schema、提示词文件、版本、客户端及数据库都不变；不自动把证据卡写成记忆，也不把“脱敏限额”当完整防泄漏认证。本支 counts 48→56、ms 5423→4896；全库仍 223 支，合计 10,015 条 / 1,143,365ms，含根验证自身一条对外 10,016。仅局部验证，未跑全量；0.77.0 已发布内容不动，本地修复未发版、推送、同步实装、重启 DSH 或写正式库。
>
> **四、还原。** 按 .analysis/p624-backup-path.txt 指向的 clean HEAD 备份恢复厂商源码、探针、基线、工具说明与文档，再重生 vendor 清单与项目骨架；无数据库迁移。

> **发版后维护（2026-12-19，未发版）** · 空快照判断也按可见口径（P623）
>
> **一、病与改法。** 快照对比此前已把展示的条数、新增、丢失样例按可见性收窄，但“快照为空”的早返回分支仍看整库原始条数。于是同一份对乙可见为零条的快照，若物理上留有甲的 private 记录，乙后来写了可见新条时只得到普通“之后新写”，漏掉退回将清掉自己可见数据的警告；反过来，空快照后只有甲的私密写入，也会让乙收到清空告警，并借状态差异知道隐藏条存在。现在空壳判断统一用可见条数；带可见范围时的警告只说乙能看到的条数，不把隐藏内容写进提示。
>
> **二、判据。** 隔离真实 SQLite 快照与对比，`probe-snapshot` 从 64 增至 71 条。旧实现 `.analysis/p623-red.log` 为 68/71，P623b/c/e 三红：可见新条被漏报、隐藏新条触发假告警；全可见正对照和隐藏条仍可见的自身视图照常工作。修复后 `.analysis/p623-green2.log` 为 71/71，计时 15857ms；相邻快照 CLI 30/30。
>
> **三、读数边界。** 只改 `lib/macro/snapshot.js` 的纯判定、警告文案、探针、基线与文档，不触碰库文件、恢复动作、权限归属、schema、工具参数、依赖或版本。探针 counts 64→71、ms 9317→15857，预算 38000 不变；全库仍 223 支、合计 10,007 条 / 1,143,892ms，含根验证自身一条对外 10,008。仅局部验证，未跑全量；0.77.0 发布内容不动，本地修复未再发版、推送、同步实装、重启 DSH 或写正式库。
>
> **四、还原。** 按 `.analysis/p623-backup-path.txt` 指向的 clean HEAD 备份恢复快照实现、探针、基线、工具说明与文档，再重生项目骨架；无数据库迁移。

> **发版后维护（2026-12-19，未发版）** · PTC 子调用按真实结算结果核算（P622）
>
> **一、病与改法。** 自动反思需要知道本轮是否真正沉淀了教训、是否跑过成功命令。旧的轮次扫描只识别原生结果的成败，却把 PTC 执行日志当作类似开始的通知：遇到记忆写入便先计一次成功，既不读事件里的失败标志与正文，也不算其中的工具错误、命令退出码和成功动作。结果是，失败的子调用能“兑现”反思，真实写进库并保持有效的新教训却又得不到确认。现在只把 PTC 的最终结算与原生结果汇入同一套核算，使用事件自带的成败、正文和命令退出信息，再沿用上轮的真实数据库终态核验；原生路径、公开工具和提示词不变。
>
> **二、判据。** 隔离真实引擎和数据库，`probe-reflect-settle` 从 38 增至 48 条。旧实现 `.analysis/p622-red.log` 为 40/48，八个失败分别证明：失败写入被当成成功、结错为没有写入、有效新教训未计、成功的有效沉淀仍被拒、成功命令未计、失败命令未计、工具错误丢失、成功流程门槛未达成。修复后 `.analysis/p622-green.log` 为 48/48、冷启动含 shell 计时 5423ms；仅改正文重要性或同轮归档仍不能冒充有效教训。相邻命令卡死 10/10、反思消息、真实轮末钩子 67/67、融合层全部通过。
>
> **三、读数边界。** 只改厂商内部轮次扫描、探针、基线与文档，不改 schema、提示词、公开工具、原生路径统计或版本。本支 counts 38→48、ms 1339→5423；全库仍 223 支，合计 10,000 条、1,137,352ms，含根验证自身一条对外 10,001。本轮只跑局部，未跑全量；0.77.0 发布内容不动，本地修复未再发版、推送、同步实装、重启 DSH 或写正式库。
>
> **四、还原。** 按 `.analysis/p622-backup-path.txt` 指向的改前备份恢复厂商源码、探针、基线、工具说明与文档，再重生 vendor 清单与项目骨架；无数据库迁移。

> **发版后维护（2026-12-19，未发版）** · 已归档的教训不算沉淀（P621）
>
> **一、病与改法。** 自动反思要求至少写出一条可复用 lesson，并把回执里的 lesson 正文更新当作兑现。厂商内部核算只数成功回执，不看条目后来或同一次调用中的状态：改完正文顺手标 stale/archived、给旧归档补内容、或先写活再归档，都会让反思误报完成。现在扫描器保留这些回执指向的真实 id，轮末交真实 SQLite 核对：每个 id 唯一存在且仍是 active 才计数；真实钩子已接入这项核对。公开写入工具、回执格式与归档规则原样保留，只在验收端纠正。
>
> **二、判据。** 隔离真实引擎，probe-reflect-settle 从 32 增至 38 条：原实现 33/38，P621b–f 五个下线场景失败；修复后 38/38，1339ms。另一个真实轮末钩子用例先由引擎写入再以 content/status 标 stale，修复后账本记 lesson-missing、不能当成功；probe-memory-resume 从 66 增至 67 条，67/67、9409ms，相邻 reflect-message 与 fusion 均通过。
>
> **三、读数边界。** 只改 vendor 内部计数及两支探针、基线与文档，不改 schema、提示词、公开工具或版本。reflect-settle 32→38、955→1339ms；memory-resume 66→67、8081→9409ms。总基线 9983→9990、1131556→1133268ms，含根验证自身 1 条对外 9984→9991，仍 223 支。0.77.0 已发布内容不动；本地修复未再发版、推送、同步实装或重启 DSH，未跑全量。
>
> **四、还原。** 按 .analysis/p621-backup-path.txt 指向的改前备份恢复 vendor、探针、基线、文档，再重生 vendor 清单与骨架；无数据库迁移。

> **发版后维护（2026-12-19，未发版）** · 自动追加句引用别的版本号不是版本换代（P613）
>
> **一、病与改法。** 自动巩固与自动取代把新结论、取代说明写在原记忆正文里，但写回仍走厂商的正文更新入口。若追加句只是引用另一条记忆的版本号（如 `v1.2.3`、`2.0.0`），厂商会把这些标签当成被更新条目的版本变化，另存一条并令旧条保持 active。结果原条没变，追加句落在新的 stale 副本上，原条的指纹告警与归属也因此对不上。现在只给这两条内部追加写路加一个不进公开参数、不进补丁的私有标记，让厂商保留原条并原地追加；公开的 `memory_update` 换版本号照旧另存，新旧版本并存规则不变。
>
> **二、判据。** 真实引擎、隔离临时库，`probe-consolidate-scope` 从 23 条增到 36 条。旧实现 `.analysis/p613-red.log` **27 通过、9 失败**：自动取代后旧条仍 active 且原文没有取代句，出现多余的 stale 副本；原条指纹仍指向旧正文，读回报警，归属也未按原条保留；自动巩固的一组引用新版本号的材料同样保留旧行、复制出额外条目，指纹与读回检查失败。对外更新换 2.0.0→3.0.0 的正对照在修复后恢复，确认它仍另存第三行且旧行不动。修后 `.analysis/p613-green.log` **36/36**，单跑 `.analysis/p613-consolidate-scope.log` **2291 ms**：旧条原地变为 stale 或保留 active 并带真实追加句，不产生额外副本，指纹与最新落库正文一致，读回无告警，归属照旧。
>
> **三、边界与读数。** 只改 vendor 的版本分流条件、宏层两条内部追加写路的私有标记与定向探针；未改公开 schema、工具面、依赖，无数据库迁移。根验证里两处钉旧调用字面的源码结构判据同步接受新的私有追加标记，仍然核对只有 write 分支才发更新、取代分支保留两种回执并写 stale。取代、更新留底 95/95、合并、锚点 24/24、更新 CLI 17/17、更新保护 16/16、归属更新 59/59 均退出 0。`probe-consolidate-scope` 23→36 条、2576→2291 ms，预算 30 秒不变；总基线 9937→9950、1126065→1125780 ms，含根验证自身 1 条对外 9938→9951，仍 223 支。版本保持 0.76.0，未推送、发版、同步实装或重启 DSH；未跑全量，仅隔离临时库。
>
> **四、还原。** 从 `D:\备份\20261219-185400-p613-internal-append-version-split\originals-head\files.zip` 恢复改动前的 vendor、宏层、探针、基线与文档即可回退，无数据库迁移。
>
> **发版后维护（2026-12-19，未发版）** · 自动巩固的私密摘要不得并入公开 topic（P612）
>
> **一、病与改法。** 自动巩固把一组相似事实压成 `topic`。包含私密材料时摘要虽已标成 `private`，却直接调用上游写入，绕过普通 `memory_remember` 的私密合并守卫；上游会把高度相似的摘要覆盖进已有的公开 `topic`，其中既可能是自己的，也可能是另一位执行者的。现在这条内部写入在私密模式下明确关闭合并候选，只新增调用者自己的私密摘要，不修改任何既有 `topic` 的正文、关键词、重要性或时间；公开摘要仍可正常合并，其它 `memory_remember` 写路沿用已有归属守卫。
>
> **二、判据。** 真实引擎、两个执行者与隔离临时库。乙先发布带占位口令的相似公开 `topic`，甲用四条私密事实触发自动巩固。旧实现 `.analysis/p612-red2.log` **18 通过、5 失败**：乙原行被覆盖成甲的真实口令并合并关键词、提高重要性、推进更新时间，甲没有自己的私密摘要，乙直接读到秘密。修后 `.analysis/p612-green2.log` **23/23**，单跑计时 `.analysis/p612-consolidate-scope.log` **2576 ms**：甲另得私密 `topic` 且自己可读，乙的旧行保持占位正文与全部原元数据，乙按新 id 读不到甲摘要。前置确认自动巩固确实发生，公开正对照保留。
>
> **三、边界与读数。** 只改宏层自动巩固的内部写入和定向探针，不改 vendor、schema、公开工具面、依赖或数据库迁移。`probe-consolidate`、`probe-supersede`、`probe-update-private` 59/59、`probe-merge`、`probe-share` 83/83 相邻全部退出 0。`probe-consolidate-scope` 16→23 条、1590→2576 ms，预算 30 秒不变；总基线 9930→9937、1125079→1126065 ms，含根验证自身 1 条对外 9931→9938，仍 223 支。版本保持 0.76.0，未推送、发版、同步实装或重启 DSH；未跑全量，仅隔离临时库。
>
> **四、还原。** 从 `D:\备份\20261219-184637-p612-consolidate-private-leak\originals-head\files.zip` 恢复改动前的宏层、探针、基线与文档即可回退，无数据库迁移。
>
> **发版后维护（2026-12-19，未发版）** · 只有正文真的改了才重算记忆旁表（P611）
>
> **一、病与改法。** `memory_remember` 合并已有条目时，可能只更新关键词、重要性或文档字段，落库正文没有变化；旧宏层只检查回读正文是否等于请求正文，误把这类元数据合并当作正文改写，重算槽位、刷新指纹时间、恢复已清除的到期提醒并重复自动旁表。另一条同类路径是被拒的较短改写已保留旧正文，却仍刷新旧条目的指纹时间。现在上游合并结果带上“按写前旧正文与最终补丁计算，这次正文是否真的改变”的非枚举内部标记；宏层仅在新建或真实改写正文时驱动槽位、正文指纹、自动证据、到期推断和敏感入库账。被拒短稿保留原旁表；显式证据等级与原文位置继续独立入账，普通公开同文及本人私密重复合并照旧。
>
> **二、判据。** 真实引擎与隔离临时库，旧实现最终 `.analysis/p611-red4.log` **89 通过、6 失败**：同正文只改重要性/关键词却刷新槽位与指纹、恢复已清除到期、重复敏感账；被拒短稿也只该保留旧旁表，另含显式证据正对照。修复后 `.analysis/p611-green2.log` **95/95、36413 ms**。新增 P611a–l 覆盖真实元数据写入、显式清除到期不复活、真正标点改写或合并仍刷新、槽位与指纹时间、摘要/证据、测试凭据不重复记账；起初一项读数把 `null` 当成 `undefined`，改回实际返回的空值表示后转绿。
>
> **三、边界与读数。** 仅调整 vendor 合并结果的内部变更标记、宏层 remember 旁表条件和定向探针，未改 schema、工具面、依赖或数据库迁移。`probe-merge`、`probe-slots` 40/40、`probe-anchors` 24/24、`probe-expiry`、`probe-assurance` 31/31、`probe-redact` 75/75、`probe-update-private` 59/59 全部退出 0。`probe-update-revision` 83→95 条、35009→36413 ms，预算 100 秒不变；总基线 9918→9930、1123675→1125079 ms，含根验证自身 1 条对外 9919→9931，仍 223 支。版本保持 0.76.0，未推送、发版、同步实装或重启 DSH；未跑全量，仅隔离临时库。
>
> **四、还原。** 从 `D:\备份\20261219-183139-p611-remember-merge-sidecars\originals-head\files.zip` 恢复改动前的 vendor、宏层、探针、基线与文档即可回退，无数据库迁移；vendor 清单已重生。
>
> **发版后维护（2026-12-19，未发版）** · 显式私密同文不得并入别人的公开条目（P610）
>
> **一、病与改法。** `memory_remember` 命中别的执行者的逐字同文时会走合并；即使乙明确请求 private，P608 的私密合并守卫仍对同文无条件放行。上游随后把乙的私密关键词、重要度和文档字段写进甲拥有的公开条目，甲的唯一共享行发生变化，乙却没有自己的私有副本。现在显式 private 的标记只允许并入调用者自己的条目；跨所有者的逐字同文也另存乙的私有新条，公开协作合并规则不变。P607 旧断言和 P608“完全同文的重复”放行规则由本项收紧：普通公开同文仍可合并，本人重复写自己的私密条也仍可合并。
>
> **二、判据。** 真实引擎、甲乙两个执行者和隔离临时库。旧实现 P610a–d 四项失败：乙未另存新条，甲公开行的关键词、重要度、文档归属和更新时间均被改动，乙读到的仍是甲的公开行。修复后 `.analysis/p610-green2.log` **59/59、1991 ms**：乙获得 owner=B、scope=private、visibility=private 且保留自己元数据的副本，甲行与原共享正文保持原样，乙私密副本对甲不可读；普通 workspace 同文仍合并且只记实际改动。只改宏层守卫与定向探针，不改 vendor、schema、依赖或数据库迁移。
>
> **三、相邻与读数。** `probe-private`、`probe-private-arg`、`probe-merge`、`probe-supersede`、`probe-scope-change`、`probe-share`、`probe-slots`、`probe-anchors` 均退出 0；共享 83 PASS / 0 FAIL、范围变更 40/40、槽位 40/40、锚点 24/24，其余 ALL PASS。`probe-update-private` 54→59 条、2078→1991 ms，预算 30 秒不变；基线合计 9913→9918、1123762→1123675 ms，含根验证自身 1 条对外 9914→9919，仍 223 支。版本保持 0.76.0，未推送、发版、同步实装或重启 DSH；未跑全量，仅隔离临时库。
>
> **四、还原。** 从 `D:\备份\20261219-182706-p610-private-exact-duplicate\originals-head\files.zip` 恢复改动前的宏层、探针、基线与文档即可回退，无数据库迁移。
>
> **发版后维护（2026-12-19，未发版）** · 带空白的私有层级别绕过默认私密边界（P609）
>
> **一、病与改法。** `memory_remember` 上游会先 trim `level`，再把 `user`/`soul` 按默认 private 落库；宏层的归属记录、默认范围和合并守卫却仍看带首尾空白的原始字符串，把它当成未知层而回落到 workspace。乙用这种私密层记住个人内容后，归属表实际记成工作区、甲可以读出；更长相似的增补还会绕过 P608 的私密候选过滤，直接扩写甲公开的 user 条目并公开。现在执行入口先按上游同一规则算出有效 level，再统一用于载荷、归属记录、默认范围、合并守卫和下游读法提示。
>
> **二、判据。** 真实引擎、两个执行者、隔离临时库。旧实现五项失败：默认 private 的带空白 user 被记成 workspace 且甲可读；乙私密增补合并进甲的公开 user 正文并把口令展示给甲，未另存自己的新条。修复后归属为乙 private、甲读取不到，新条与旧条隔离；原有显式 private 增补、公开分享与合并正对照仍通过。旧日志 `.analysis/p609-red.log` **49 通过 / 5 失败**，最终 `.analysis/p609-green2.log` **54/54、2078 ms**。
>
> **三、边界与读数。** 只改宏层 remember 的入参层归一及其使用点，不改 vendor、schema、依赖、客户端或数据库迁移。`probe-update-private` 48→54 条、2119→2078 ms，预算 30 秒不变；基线合计 9907→9913、1123803→1123762 ms，含根验证自身 1 条对外 9908→9914，仍 223 支。版本保持 0.76.0，未推送、发版、同步实装或重启 DSH。
>
> **四、还原。** 从 `D:\备份\20261219-181831-p609-padded-level-scope\originals-head\files.zip` 恢复改动前的宏层、探针、基线与文档即可回退，无数据库迁移。
>
> **发版后维护（2026-12-19，未发版）** · 私密增补借相似合并写进别人的共享条目（P608）
>
> **一、病与改法。** `memory_remember` 用显式 `private` 记录较长的新内容时，若它包含别人已有的共享正文，旧实现会在宏层按调用者记私密归属之前先交给上游合并；上游的整段包含升级用新正文覆盖旧行，于是乙的私密增补出现在甲的共享条目里，对甲公开，乙也没有得到自己的私有副本。现在显式 private 的合并候选先过归属边界：完全同文的重复仍可并入并只记实际编辑者；本人拥有的条目可以原位增补；别人的不同正文不合入，由上游另存后按乙的私密归属记账。
>
> **二、判据。** 真实引擎、两个执行者和隔离临时库。旧实现 P608a/b/c 失败：乙的私密增补没有另存，甲的原共享正文变成带“补充：乙的交接口令是青鲸七号。”的公开扩写，库中没有乙拥有的新条。修复后乙获得自己的 private 新条，甲原行保持原文且读取不到秘密；乙增补自己的私密条、乙公开增补甲的共享条、乙增补自己拥有的共享笔记并同时收窄为 private 三组正对照均通过。最终 `.analysis/p608-final.log` **48/48、2119 ms**。
>
> **三、边界与读数。** 改宏层 remember 的内部合并授权回调与 vendor 候选过滤，不新增公开工具参数，不改 schema、依赖、客户端或读取算法，不自动回写历史污染。`probe-update-private` 42→48 条、1732→2119 ms，预算 30 s 不变；基线合计 9901→9907、1123416→1123803 ms，含根验证自身 1 条对外 9902→9908，仍 223 支。版本保持 0.76.0，未推送、发版、同步实装或重启 DSH。
>
> **四、还原。** 从 `D:\备份\20261219-181124-p608-private-merge-containment\originals-head\files.zip` 恢复改动前的宏层、vendor、探针、基线与文档即可回退，无数据库迁移。
>
> **发版后维护（2026-12-19，未发版）** · 借合并改别人条目的可见范围（P607）
>
> **一、病与改法。** `memory_remember` 遇到已有相同或相似条目会合并；归属账 `record()` 对已有条目本不更换 owner，但仍接受此次调用给出的 scope/visibility。于是乙重复写入甲共享的事实并带 `private`，条目仍归甲却从工作区变成私密，甲的原共享条目被收窄且连乙也读不到；乙带 `global` 又能把甲的工作区条目放宽到全局。现在合并命中非调用者拥有的旧条目时保留原范围，只更新实际编辑者；原作者显式调整自己的条目仍生效。
>
> **二、判据。** 真实引擎、两个执行者、隔离临时库。旧实现先确认乙的写入确实合并并记乙为最后编辑者，但甲/乙的共享事实被改成甲私密且乙读不到；另一例把工作区条目改成 global。修复后两种越界都不再发生，乙仍能读共享事实；原作者自己收窄为 private 的对照正常生效并挡住乙。旧实现 29 通过 / 3 失败（P607b/c/d），修后 `.analysis/p607-green.log` **42/42、1732 ms**。共享 83/83、私有 ALL PASS、他人私密 28/28、范围变更 40/40、合并 ALL PASS；仅局部探针，未跑全量。
>
> **三、边界与读数。** 只改归属账保存边界和局部探针，不改 vendor、schema、工具协议、正文或共享可见性规则。`probe-update-private` 36→42 条、5527→1732 ms，预算 30 s 不变；基线合计 9895→9901、1127211→1123416 ms，含根验证自身 1 条对外 9896→9902，仍 223 支。版本保持 0.76.0，未推送、发版、同步实装或重启 DSH。
>
> **四、还原。** 从 `D:\备份\20261219-180706-p607-foreign-merge-scope\originals-head\files.zip` 恢复改动前的归属账、探针、基线与文档即可回退，无数据库迁移；已受影响的所有权边界需另行核对，本修复不回写历史。
>
> **发版后维护（2026-12-19，未发版）** · 版本另存继承归属与私密范围（P606）
>
> **一、病与改法。** 正文改了版本号，上游会另存新条，旧条保持原样；原实现只有显式改写可见范围时才会给新 id 写归属，隐式沿用或明确重申旧范围时只更新已有归属的表，新条便没有任何边界记录。另一执行者更新作者的私密条目，新版会变成可被自己读出的普通条目。现在新版本尚无自身归属记录时，从旧条目继承 owner、scope、visibility，并记录实际编辑者；显式设置的新边界优先，归属落盘失败保留隔离告警，不覆盖既有记录。
>
> **二、判据。** 真实引擎、两个执行者、隔离临时库。原作者建私密条目后让另一执行者提交新版本：旧实现新行归属与范围全空，另一执行者竟能直接读到私密新版（P606b/c）；修复后新版保持原作者私有，实际编辑者另记，原作者仍能读，旧版正文与范围不动。还覆盖共享原条目、显式改公开、显式重申私密、共享原条目由另人更新等对照。旧实现 **33 通过 / 3 失败**，修后 `.analysis/p606-green.log` **36/36、5527 ms**。范围变更 40/40、新条可见性 21/21、他人私密 28/28、关联可见性 22/22、更新回归 83/83、更新 CLI 17/17、更新守卫 16 条与私有探针旧版 26/26 均通过；只跑局部，未跑全量。
>
> **三、边界与读数。** 只改宏更新层、可见性归属继承与根验证的固定回执字段清单，不改 vendor、schema、正文写入或工具协议。probe-update-private 26→36 条、960→5527 ms，预算 30 s 不变；基线合计 9885→9895、1122644→1127211 ms，含根验证自身 1 条对外 9886→9896，仍 223 支。版本保持 0.76.0，未推送、发版、同步实装或重启 DSH。
>
> **四、还原。** 从 `D:\备份\20261219-175537-p606-version-scope\originals-head\files.tar` 恢复改动前的更新层、可见性模块、根验证与探针并同步基线文档即可回退，无数据库迁移。
>
> **发版后维护（2026-12-19，未发版）** · 无旧槽位时不再虚报已清掉旧解读（P605）
>
> **一、病与改法。** 正文实际改写后槽位无法重算，更新层调用删除槽位并只看 SQL 是否成功；删除本来就没有的行同样成功，于是短事实本来与改后都没有槽位，回执却说“槽位已清掉，原来那组描述的是旧正文”。现在删除前确认是否真有旧解读，只有确实清掉才报清掉，原本没有就不输出槽位提示；删除失败仍告警。
>
> **二、判据。** 用真实引擎在隔离临时库把无槽位短事实“天是蓝的。”更新为“海是咸的。”：正文成功改写，槽位表仍为空，旧回执虚报已清掉，另有一条确有旧槽位的短稿改写正对照。旧实现 82 通过 / 1 失败（P605a）；修复后 **83/83、35009 ms**，确有旧槽位时仍真正删除并如实报告。槽位 40/40、更新 CLI 17/17、更新守卫 16 条、私有可见性 26/26 均通过；未跑全量。
>
> **三、边界与读数。** 只调整宏更新层生成槽位回执的判断，不改槽位算法、删除行为、正文或其它元数据。probe-update-revision 81→83 条、33084→35009 ms，预算 70 s→100 s 留出余量；基线合计 9883→9885、1120719→1122644 ms，含根验证自身 1 条对外 9884→9886，仍 223 支。版本保持 0.76.0，未推送、发版、同步实装或重启 DSH。
>
> **四、还原。** 备份 `D:\备份\20261219-174818-p605-slot-receipt\originals-head\files.tar`；从归档恢复更新层原件，撤回探针增量并同步基线与文档即可回退，无数据库迁移。
>
> **发版后维护（2026-12-19，未发版）** · 回退到仅差首尾空白的旧版不再伪造更新（P604）
>
> **一、病与改法。** 导入会原生保留旧正文的首尾空白，而更新上游会先 trim 再落库。回退旧版时宏层没有按同一口径处理：第一次恢复是真实变化，再次回退到有效正文已与当前相同的旧版，却仍写库、拨更新时间、多留底并重算旁表。带真实元数据修改时，还会把后来单独设置的到期日倒回旧快照。现在回退正文按上游落库规则处理首尾空白，比较与留底用实际正文；到期快照只随真实正文恢复。
>
> **二、判据。** 真实导入 JSONL、更新、两次回退，在隔离临时库复现。旧实现 77 通过 / 4 失败：纯重复回退回“✅ 已更新”，更新时间前进，留底 2→3；混合元数据回退也新增留底并把到期从 2027-03-15 倒回旧快照。修复后 **81/81、33084 ms**；更新 CLI、更新守卫、私有记忆更新、留底告警、留底轮转、到期、到期专用、槽位八支相邻探针均退出 0，未跑全量。
>
> **三、边界与读数。** 只改宏更新层的回退规范化与到期恢复条件；保留真实恢复的留底、槽位、指纹和到期快照，不改上游、schema、工具面、依赖或正式库。probe-update-revision 74→81 条、31331→33084 ms、70 s 预算不变；基线合计 9876→9883、1118966→1120719 ms，含根验证自身 1 条对外 9877→9884，仍 223 支。版本保持 0.76.0，未推送、发版、同步实装或重启 DSH。
>
> **四、还原。** 备份 `D:\备份\20261219-174035-p604-restore-whitespace\originals-head\files.tar`；从归档恢复更新层原件，撤回探针增量并同步基线与文档即可回退，无数据库迁移。
>
> **发版后维护（2026-12-19，未发版）** · 已入队的后台消息不再被委派钩子误判为发送失败（P603）
>
> **一、病与改法。** 发送后台消息时，宿主 followup 已接收消息后才调用委派模型切换钩子；钩子抛错落进同一个 catch，函数回报未发送。梦境入口据此释放租约、清计划，但宿主里仍留着会执行的梦境消息。现在把宿主入队与入队后钩子分开：队列拒绝仍回报失败；已入队只记委派降级并如实回报成功，让续跑状态继续对应真实队列。
>
> **二、判据。** 隔离探针让 followup 先接收再令钩子抛错：旧实现回报 started=false、队列已有 1 条且租约与任务全被清；修复后回报成功，租约、计划与 queued 任务都在。反向对照让 followup 自己抛错，仍返回失败、不调用入队后钩子、不动已有租约。最终 **60/60、6154 ms**；七支 dream/reflect 相邻探针退出 0，未跑全量。
>
> **三、边界与读数。** 仅改 vendor 的 sendMemoryTurn，入队异常单独处理；不改续租/续排/模型路由策略、schema、工具面、客户端、依赖或正式库。probe-memory-resume 57→60 条、6883→6154 ms、30 s 预算不变；基线合计 9873→9876、1119695→1118966 ms，含根验证自身 1 条对外 9874→9877，仍 223 支。版本保持 0.76.0，未推送、发版、同步实装或重启 DSH。
>
> **四、还原。** 备份 `D:\备份\20261219-173819-p603-enqueued-hook-error\originals-head\files.tar`；恢复 vendor 源码、撤回本探针增量并同步基线与文档即可回退，无数据库迁移。
>
> **发版后维护（2026-12-19，未发版）** · 反思轮运行失败时及时留下续跑状态（P602）
>
> **一、病与改法。** 梦境或反思轮遇到运行错误时不会正常走到 turn-stopping；既有 turn/end error 分支只处理梦境租约，反思的持久任务会停在 running、尝试计数不动。现在插件自己的轮次因错误结束时，若反思任务仍在 running，就立即保存为 waiting、保留原始报文、尝试数加一并保留非用户插话标记；下个正常用户轮按原报文附【续做】排队，不靠那条新用户消息碰巧纠正旧状态。
>
> **二、判据。** 真实插件回调夹具分别模拟传输错误与上游运行错误：旧实现在错误之后读到 running、attempts=0；修复后立即是 waiting、attempts=1、interruptedByUser=false，下个正常用户轮续排同一任务，成功完成后清理，迟到错误不复活已完成任务。最终 **57/57、6883 ms**；七支 dream/reflect 相邻探针退出 0，未跑全量。
>
> **三、边界与读数。** 仅改 vendor 的 turn/end error 旁路，不改变梦境原有的传输/上下文失败释放和失败计数规则，不改正常取消路径、续排算法、schema、工具面、客户端、依赖或正式库。probe-memory-resume 51→57 条、4916→6883 ms、30 s 预算不变；基线合计 9867→9873、1117728→1119695 ms，含根验证自身 1 条对外 9868→9874，仍 223 支。版本保持 0.76.0，未推送、发版、同步实装或重启 DSH。
>
> **四、还原。** 备份 `D:\备份\20261219-173420-p602-resume-review\originals-head\files.tar`；恢复 vendor 源码、撤回本探针增量并同步基线与文档即可回退，无数据库迁移。
>
> **发版后维护（2026-12-19，未发版）** · 取消竞态到来时不误判后台任务已完成（P601）
>
> **一、病与改法。** 托管层在收尾广播中等待监听器；若用户取消发生在前置异步监听器挂起期间，后台插件仍会收到一个 signal 已中止的 turn-stopping。旧回调照常运行，把已取消的梦境组算完成并推进，或把反思当正常收尾清掉。现在回调先检查 signal.aborted，已中止时只把后台任务保存为 waiting，不改进度、不发下一组、不清任务；取消结束后仍由普通用户轮续做原组或原报文。
>
> **二、判据。** 真实插件回调夹具分别给运行中的梦境和反思传入已中止的 AbortSignal：旧实现四项失败——梦境误发下一组并从第 1 组跳到第 2 组，反思任务被清掉；修复后两者均保留 waiting，随后正常用户轮成功续排原组、带【续做】提示，未中止的正常收尾仍清理任务。最终 **51/51、4916 ms**；七支 dream/reflect 相邻探针退出 0，未跑全量。
>
> **三、边界与读数。** 仅改 vendor 的 `agent/turn-stopping` 入口对中止信号的守卫；不改托管层、取消语义、租约常量、组推进、schedule/schema、工具面、客户端、依赖或正式库。probe-memory-resume 46→51 条、4488→4916 ms、30 s 预算不变；基线合计 9862→9867、1117300→1117728 ms，含根验证自身 1 条对外 9863→9868，仍 223 支。版本保持 0.76.0，未推送、发版、同步实装或重启 DSH。
>
> **四、还原。** 备份 `D:\备份\20261219-173023-p601-aborted-stopping\originals-head.zip`；恢复 vendor 源码、撤回本探针增量并同步基线与文档即可回退，无数据库迁移。
>
> **发版后维护（2026-12-19，未发版）** · 用户长时间插话后仍能续做暂停的梦境（P600）
>
> **一、病与改法。** 用户插话会把正在跑的梦境保存为 waiting，但没有进程继续为它续租；超过 30 分钟租约后，定时巡检或用户回来调用恢复入口会把它当失联任务，封存并删掉待续任务，造成烂尾。现在巡检保留带持久 waiting 任务的租约，恢复入口先用当前心跳续租，再续排原组；没有暂停标记的真正失联 running 租约仍由原规则释放。
>
> **二、判据。** 真实模块和临时库夹具将 waiting 租约推进到过期后先巡检、再恢复：旧实现 43 通过 / 2 失败（巡检清掉任务、回来没有续排）；修复后原组、进度和续做提示均保留。另加无暂停标记的失联租约对照，仍正常释放。最终 **46/46、4488 ms**；七支 dream/reflect 相邻探针退出 0，未跑全量。
>
> **三、边界与读数。** 仅改 vendor 暂停租约的巡检跳过条件与恢复续租；不改租约时长、心跳周期、组推进、schedule/schema、工具面、召回、客户端、依赖或正式库，也未在正式会话实际打断任务。probe-memory-resume 43→46 条、4723→4488 ms、30 s 预算；基线合计 9859→9862、1117535→1117300 ms，含根验证自身 1 条对外 9860→9863，仍 223 支。版本保持 0.76.0，未推送、发版、同步实装或重启 DSH。
>
> **四、还原。** 备份 `D:\备份\20261219-172500-p600-paused-lease\originals-head\files.zip`；恢复 vendor 源码和旧清单、撤回本探针增量并同步基线与文档即可回退，无数据库迁移。
>
> **发版后维护（2026-12-19，未发版）** · 梦境续跑后接力做完待恢复的反思（P599）
>
> **一、病与改法。** 一次用户插话同时暂停 dream 和 reflect 时，普通用户轮先续 dream；原实现进 dream 收尾分支后推进一组就直接返回，连最后一组清租约后也没有续排 waiting 的反思，原任务可能拖到下一次普通用户轮才动。现在自梦境正常收尾链加一个守卫：最后一组清掉租约、没有其他 dream 占用时，接力调用既有反思恢复入口；中间组、发送失败保留、CAS 防重投仍走原逻辑。
>
> **二、判据。** 真实插件回调场景 H14–H19 覆盖两任务同时 waiting、普通轮先排 dream、第一组后不抢先续反思、最后一组清除后自动续原报文、重复收尾不多发及接力的反思最终正常清理。初版单组红测 39 通过 / 2 失败（dream 封存后 reflect 仍 waiting）；扩展多组后最终 **43/43、4723 ms**。七支 dream/reflect 相邻探针退出 0；隔离临时库，没有实际打断正式会话，未跑全量。
>
> **三、边界与读数。** 只改 vendor 正常 dream 收尾的接力调用和恢复守卫，不改组推进、租约、schema、工具面、召回、客户端、依赖或正式库。复测发现完整 apply 的既有会话窗口跟踪仍会在首次事件初始化空库，所以收回 P598“全事件零建库”的宽表述：只保留直接暂停助手不建库的 H13。probe-memory-resume 37→43 条、4252→4723 ms、30 s 预算；总基线 9853→9859、1117064→1117535 ms，含根验证自身 1 条对外 9854→9860，仍 223 支。版本保持 0.76.0，未推送、发版、同步实装或重启 DSH。
>
> **四、还原。** 备份 `D:\备份\20261219-171633-p599-turn-no-create\originals-head\files.zip`；恢复 vendor 源码和旧清单、撤回本探针增量并同步基线与文档即可回退，无数据库迁移。
>
> **发版后维护（2026-12-19，未发版）** · 用户插话后继续未完成的后台记忆任务（P598）
>
> **一、病与改法。** dream/反思运行中用户插话，宿主会取消后台待办；旧路径把取消给 dream 当整理结束，已整理部分可能被记成完成，而剩余组或原反思任务没有可恢复记录。现在用已有 workspace SQLite 的 JSON 元数据保存运行进展，只暂停受用户消息影响的运行中/已排队任务，保留原组号与租约或原反思报文；普通用户轮正常收尾自动 followup 续排，任务正常完成才清理。续做提示要求先查已写结果、避免重复写入。P599 复盘修正：只是直接暂停助手的 helper 在无库时不打开库；完整插件 apply 的事件标记仍会走既有窗口跟踪并初始化空库，P598 并未消除这一行为。
>
> **二、判据。** 新增真实引擎探针 `tools/probe-memory-resume.mjs`，包含任务 helper 与挂载实际 `session/event`、`agent/turn-stopping` 回调的 13 条钩子场景。覆盖正常梦境逐组推进、第二组用户插话与取消后自动恢复、完成后清任务不重发，反思原报文恢复与开跑/清理；无库时直接暂停助手不建库（完整事件跟踪不在此保证内）；最终 **37/37、4252 ms**。七支 dream/reflect 相邻探针退出 0；只写临时库，没有在正式 DSH 会话做实际插话演练。
>
> **三、边界与读数。** 改 vendor 事件标记、任务持久化、dream/reflect 续排与完成清理；不改记忆 schema、工具参数、召回、客户端、依赖或正式库内容。新增 probe-memory-resume：37 条、4252 ms、30 s 预算；基线合计计数 9816→**9853**、耗时 1112812→**1117064 ms**，含根验证自身 1 条对外 **9854**；自检 222→223 支。版本保持 0.76.0，未全量回归、未推送、发版、同步实装或重启 DSH。
>
> **四、还原。** 起点 HEAD `cdddb538` 原件在 `D:\备份\20261219-170711-p598-resume-background-turns\originals-head\files.zip`；本次另改 vendor 清单、探针、基线与台账。恢复源码和旧 vendor 清单并删新增探针即可回退，无数据库迁移。

> **发版后维护（2026-12-19，未发版）** · 入库检测账本跟随实际落库身份（P597）
>
> **一、病与改法。** 手动更新成功把敏感正文写入后，宏层已经扫描的是实际落库正文，入库检测账却仍拿调用参数里的 id：版本号变化另存新条时，新正文和告警都在，账却记到没有装入它的旧条；用短前缀就地更新，账本也只写短前缀。现在账本固定记录持久化后的完整行 id，回执仍只报命中类型与行号，不复述任何测试凭据，也不改正文。
>
> **二、判据。** 真实引擎隔离探针 `tools/probe-update-revision.mjs` 扩到 74 条。旧实现 `.analysis/p597-red-final.log` **72 通过 / 2 失败**：版本另存的新行 id 与账本旧 id 不同，短前缀就地更新后账本也不是完整 id；修复后 `.analysis/p597-green.log` **74/74**，计时 31331 ms。脱敏探针 75/75、更新守卫 16 条与更新 CLI 相邻验证通过；只写临时 SQLite，没有写入正式记忆。
>
> **三、边界与读数。** 仅改手动更新处传给入库检测账本的行身份；不改扫描规则、正文、回复排版、版本并存、合并、证据、schema、依赖、客户端或正式库内容。update-revision 计数 71→74、耗时 32648→31331 ms，总基线 9813→**9816**、耗时 1114129→**1112812 ms**，含根验证自身 1 条对外 **9817**；仍 222 支。版本保持 0.76.0，未全量回归、未推送、发版、同步实装或重启 DSH。
>
> **四、还原。** 起点 HEAD `6d9164d1` 原件在 `D:\备份\20261219-165058-p596-version-split-document\originals-head\files.zip`。恢复本次源码、探针、基线和同步文档即可回退，无数据库迁移。

> **发版后维护（2026-12-19，未发版）** · 版本另存仍保留条目的文档归属（P596）
>
> **一、病与改法。** 带 `docId` / `docTitle` 的长文条目手动更新为另一个版本号时，vendor 会另存新行并保留旧行；新行却只带走正文和若干业务字段，丢掉 title、doc_id、doc_title。结果写入回执说新版本已落库，按文档整篇取回却只剩旧版。现在另存新行继承原条目的文档归属与旧标题，旧行及各字段不动；独立条目和无归属请求仍保持空文档字段，不虚构分组。
>
> **二、判据。** 真实引擎探针 `tools/probe-update-revision.mjs` 扩到 71 条。旧实现 `.analysis/p596-red.log` **68 通过 / 3 失败**：新条 doc_id、doc_title 均为 null，按文档 id 和标题取回都只计 1 条；修复后 71/71 通过，计时运行 32648 ms。文档分组/整篇取回、文档作用域预算与合并、更新守卫 16 条相邻探针也通过。只写临时 SQLite。
>
> **三、边界与读数。** 仅改 vendor 版本另存插入时对 title、doc_id、doc_title 的继承；不改写入、合并、普通就地更新、schema、工具面、依赖、客户端或正式库内容。update-revision 计数 64→71、耗时 34211→32648 ms，总基线 9806→**9813**、耗时 1115692→**1114129 ms**，含根验证自身 1 条对外 **9814**；仍 222 支。版本保持 0.76.0，未全量回归、未推送、发版、同步实装或重启 DSH。
>
> **四、还原。** 起点 HEAD `7d19b254` 原件在 `D:\备份\20261219-165058-p596-version-split-document\originals-head\files.zip`。恢复 vendor 源码与清单、探针、基线和同步文档即可回退，无数据库迁移。

> **发版后维护（2026-12-19，未发版）** · 版本另存保留调用方显式状态（P595）
>
> **一、病与改法。** 手动更新把记忆改成不同版本标签时，vendor 会另存新行、保留旧行。新行虽然收到状态补丁，却没有把 status 写进插入字段，所以调用方明确要求的 stale、archived，乃至恢复 active，都会悄悄变成默认 active；同时宏层把与旧条同值的状态当作可省略字段，也会让另存新条拿到错误状态。现在 vendor 对新行应用显式状态、缺省仍为 active；宏层在正文确实变化时不再省掉显式状态。旧行一字不动，未传状态不擅自继承旧条。
>
> **二、判据。** 真实引擎探针 `tools/probe-update-revision.mjs` 扩到 64 条。旧实现 `.analysis/p595-red.log` **60 通过 / 4 失败**：版本另存明确要求 stale、旧条已 stale 再给 stale、明确 requested archived、局部 patch 改版本号并给 stale，新行均落成 active。修复后 64/64 通过，计时运行 34211 ms；合并、更新守卫 16 条、私有更新 26 条相邻探针也通过。只写临时 SQLite，不碰正式库。
>
> **三、边界与读数。** 仅改版本另存的插入字段与宏层同值省略条件；不改默认状态、旧条、其他更新路径、schema、工具面、依赖、客户端或历史数据。vendor 清单已重生。update-revision 计数 55→64、耗时 30663→34211 ms，总基线 9797→**9806**、耗时 1112144→**1115692 ms**，含根验证自身 1 条对外 **9807**；仍 222 支。版本保持 0.76.0，未推送、发版、同步实装或重启 DSH。
>
> **四、还原。** 起点 HEAD `dbab2b17` 原件在 `D:\备份\20261219-164422-p595-version-split-status\originals-head\files.zip`。恢复更新实现、vendor 源码与清单、探针、基线和同步文档即可回退，无数据库迁移。

> **发版后维护（2026-12-19，未发版）** · 更新归一化后同值的元数据不再空写（P594）
>
> **一、病与改法。** 项目、重要性、关键词、目标句由上游规范化；调用传入的拼写与库中不同，归一后可能完全同值。旧实现把这些重复赋值照样送进数据库，每次都拨动更新时间，混合更新也被回执算作多项已更新。现在宏层直接复用上游的规范化函数计算有效值，省略无变化字段；只有真实变化才写并报告，别名归一同值不再虚报归一。正文比较与留底、显式证据、关联排队及可见范围照旧。
>
> **二、判据。** 真实引擎 `tools/probe-update-revision.mjs` 扩到 55 条。旧实现 `.analysis/p594-red.log` **44 通过 / 11 失败**，覆盖项目同值、别名归一同值、重要性同值、关键词去空白后同值、超过 24 个被截断后同值、topic 目标同值、重复清空归属、混合更新及两种只改旁表的路径；真实换序、加重复关键词、改目标句等对照通过。修后 **56/56、30663 ms**；证据 31/31、锚点 24/24、私有更新 26 条、更新守卫 16 条、CLI 17/17、合并探针均通过。只写临时 SQLite，不碰正式库。
>
> **三、边界与读数。** 只调整手动 `memory_update` 的有效字段判定；vendor 仅导出已有规范化函数，清单已重生，不改变上游独立工具、数据库或合并行为。update-revision 计数 41→55、耗时 15974→30663 ms，budgetMs 60000→70000（实测已超过旧预算的两倍门槛，首次根验证据此变红，调整预算后通过），总基线 9783→**9797**、耗时 1097455→**1112144 ms**，含根验证自身 1 条对外 **9798**；仍 222 支。版本保持 0.76.0，未推送、发版、同步实装或重启 DSH。
>
> **四、还原。** 起点 HEAD `4f8c4e48` 原件在 `D:\备份\20261219-163311-p594-noop-metadata\originals-head\files.zip`。恢复更新实现、vendor 源码与清单、探针、基线和同步文档即可回退，无数据库迁移。

> **发版后维护（2026-12-19，未发版）** · 同文元数据更新不再重跑正文旁表或恢复已清除的到期提醒（P593）
>
> **一、病与改法。** 同一段正文再次提交，并搭上状态、重要性等真正要改的字段时，上游会写入元数据，但正文没有变化。宏层仍把这次写入当成正文改写：回执说槽位已重算，槽位与指纹时间被刷新；调用方明确清除过的正文到期提醒，还会被重新推断出来。现在正文没有实际变化时，关联、到期与证据等显式旁表操作仍可执行，自动槽位、指纹和到期推导保持原状；真实改写的计算与留底照旧。
>
> **二、判据。** 真实引擎 `tools/probe-update-revision.mjs` 扩到 41 条。旧实现 `.analysis/p593-red.log` **37 通过 / 4 失败**：状态更新却声称正文改了，槽位和指纹时间变化，明确清除的到期提醒重新出现。修后 **41/41**、15974 ms；证据 31/31、锚点 24/24、语义槽位 40/40、到期探针均通过，更新守卫 16 条与更新 CLI 17/17 也通过。只写临时 SQLite，不碰正式库。
>
> **三、边界与读数。** 手动更新层只把 `!sameContent` 纳入实际正文变化条件，保留 P592 的真实元数据更新和显式证据分支；不改上游、schema、工具面、依赖、客户端或历史旁表。update-revision 计数 35→41、耗时 18194→15974 ms，总基线 9777→**9783**、耗时 1099675→**1097455 ms**，含根验证自身 1 条对外 **9784**；仍 222 支。版本保持 0.76.0，未推送、发版、同步实装或重启 DSH。
>
> **四、还原。** 起点 HEAD `739158c5` 原件在 `D:\备份\20261219-162354-p593-metadata-only-side-effects\originals-head\files.zip`。恢复更新实现、探针、基线与同步文档即可回退，无数据库迁移。

> **发版后维护（2026-12-19，未发版）** · 正文相同时同行字段不再被提前返回吞掉（P592）
>
> **一、病与改法。** 手动 `memory_update` 发现正文与库中相同就提前返回，回执教调用者「不要带 content」；同一次调用里要改的状态、项目、重要性、关键词因此静默丢失。只带显式证据时它也只记证据，连同时给出的 status 都漏掉。现在仅当没有其他真正要写的字段时才走提前返回；状态已等于当前值不算新写入。确实要改字段而正文不变时，不再向上游送重复正文，旧正文与新旁表由实际成功结果驱动；只补证据、重复同状态仍保留原回执。
>
> **二、判据。** `tools/probe-update-revision.mjs` 新增 P592a–g：旧实现 `.analysis/p592-red-isolated.log` **30 通过 / 5 失败**，分别复现同文搭状态、项目迁移、重要性/关键词、证据搭状态丢失，以及同文搭 links 被拒；仅补证据与重复当前状态的对照通过。修后 **35/35、18194 ms**。证据 31 条、更新守卫 16 条、更新 CLI、私有更新 26 条、合并、巩固、修订告警、仅到期、锚点均退出 0。探针使用临时 SQLite 与临时 `DSH_HOME`，不写正式记忆或正式待补队列。
>
> **三、边界与读数。** 仅调整手动 `memory_update` 的提前返回条件与提交给上游的重复正文字段，不改上游合并、工具面、schema、依赖、客户端或正式库。`tools/baselines.json` 的 update-revision 计数 28→35、耗时 1,062→18,194 ms（关联排队路径实测约占 14 秒，其余调用通常几十毫秒）；为满足耗时预算不少于实测两倍，`budgetMs` 30,000→60,000；自检仍 222 支，基线合计 9,770→**9,777**，含根验证自身 1 条对外 **9,778**。根验证 ALL PASS，版本仍 0.76.0；仅本地提交，未推送、发版、同步实装或重启 DSH。
>
> **四、还原。** 改前原件在 `D:\备份\20261219-161208-p592-restore-content\originals-head\files.zip`，含 HEAD `9850850e` 的更新实现、探针、基线、检查入口与文档。恢复源码、探针、基线和文档即可回退，无 schema 或正式库迁移。夹具隔离前的误排队也已留档：备份 `D:\备份\20261219-161444-p592-pending-testcleanup\pending-links.jsonl`，精确移除自己的一条测试记录，未动其余队列。

> **发版后维护（2026-12-19，未发版）** · 更新守卫、改写比对与留底使用同一份有效正文（P591）
>
> **病与改法。** 上游 `memory_update` 落库前会去掉正文首尾空白，宏层却用草稿做改写守卫、比较与留底。仅加尾随空白被报成更新，还留下与现文相同的假旧版；长事实缩成短文再垫空白也能绕过短稿防误删。现在整段与局部改写都先按上游口径 `trim`，再经过同一个防误删与改写闸门；纯空格、换行不算内容变化，实际无改动时不刷新时间、不写假历史，显式证据仍可单独核验。
>
> **判据。** `tools/probe-update-revision.mjs` 扩充到 28 条真实引擎断言；旧实现 23 通过 / 5 失败，修后 **28/28**、1062 ms。相邻证据 **31/31**、更新守卫 **16 条**、更新 CLI **17/17** 均通过。只跑局部回归，未改上游、schema、vendor、历史留底或正式库。
>
> **读数与还原。** 该探针 counts 23→28、ms 1780→1062；基线合计 9,765→**9,770**，含根验证自身 1 条对外 **9,771**。起点归档 `D:\备份\20261219-160213-p591-effective-content\originals-head\files.zip`；恢复对应文件与基线即可回退，无数据库迁移。版本仍 0.76.0，仅本地修复。

> **发版记录（2026-12-19，0.76.0 已发布）** · 发布面、双 npm 包、Homebrew 与中英文市场索引收口
>
> **发布物。** 代码提交 `3699ea572ab3978e9c0f0bff628bfd725952914c`，附注标签 `v0.76.0`。[GitHub Release](https://github.com/hanhan9999999999999999999/dsh-macro-memory/releases/tag/v0.76.0) 于 2026-12-19T06:14:10Z 发布，含四个平台的 SEA 二进制和 `SHA256SUMS.txt`。发布流水线 [50451694707](https://github.com/hanhan9999999999999999999/dsh-macro-memory/actions/runs/50451694707) 全部作业成功；`macro-memory` 与 `dsh-macro-memory` 的 0.76.0 已由该流水线提交到 npm，06:19Z 起两个包的精确版本与 `latest` 均可从 npm 源站读到。本地补发检查遇到 `E409 previously staged version` 后没有重复发布；本地打包仅作核对。
>
> **发版后收口。** `packaging/homebrew/macro-memory.rb` 四个平台 SHA-256 从已发布资产的 digest 更新并已由发布体检核对 4/4；`plugin-market/index.json` 与 `index.cn.json` 均加入 0.76.0、发布时间戳 `1797660850`、归属提交 `3699ea572ab3…`，版本序列 238 条，中英文索引同一版本与提交，`check-market` **ALL PASS**。根目录 `check-release` **ALL PASS（0.76.0）**，日志 `.analysis/release-076-check-release-prefinal.log`；文档与索引同步后 `doctor` 报「一切正常」，日志 `.analysis/release-076-doctor-final.log`；发版流程与发布面交付已完成。
>
> **还原与后续。** 市场索引和文档改前副本在 `D:\备份\20261219-142100-release-076-market-docs\`；代码、二进制、npm 版本与标签不回退，问题走后续版本修复。发行版不涉及正式记忆或数据库迁移；继续按里程碑粒度排查与发版，不为日常修补频繁发版。

> **0.76.0 里程碑** · 项目检索按同一身份过滤；版本历史识别旧别名并按归属排序（P573–P575）
>
> **用户可见变化。**
> - 显式 `memory_search project=` 不再只查字面写法：登记过项目别名后，旧别名、规范名、大小写变体与归一后的新写法一起查，未知项目仍硬过滤，回执保留调用者原话；`mode=list` 与星图本地复核同一口径。普通问句不会被偷改项目归属。
> - 版本史与“当前正式版”问题识别已登记的项目旧名，也能识别带连字符的原名；问某个项目只看该项目，点名多个项目时按记录最近更新时间排，不再拿不同项目的版本号互相比大小。多项目是全局混合新近序，记录更新时间不等同真实软件发布时间。
> - 项目过滤只读固定项目层的名字清单，不为一次显式过滤载入全量正文索引；无新增工具、schema、依赖或 vendor 改动。
>
> **判据。** `probe-project-filter` 从旧实现 4 过 8 败修到 **13/13**；相邻 `probe-project-alias` **20/20**、`probe-search-versions` **69/69**、`probe-list` **63/63**、`probe-graphfilter` **12/12**。里程碑全量 **221 支 / 基线合计 9,678 条断言**；根验证另计自身 1 条，对外 **9,679**。全量首轮 219/221，余下两支是基线新探针记账与时序耦合；核清断言账本、同步两处实装树后，根验证与体检均 **ALL PASS**。
>
> **还原。** 代码与文档起点见 `D:\备份\20261219-133558-p575-project-filter\originals-head\p575-before.zip`（HEAD `eef62f6d`）；实装差异旧件另存 `D:\备份\20261219-135800-p575-0760-sync\`。恢复对应文件与 0.75.0 版本基线即可回退，不涉及正式记忆或数据库迁移。

> **发版后维护（2026-12-19，未发版）** · 更新后的旁表只认实际落库正文（P590）
>
> **一、病与改法。** 上游写入正文时会先去掉首尾空白；宏层在 `memory_update` 成功之后，却仍拿调用参数里的原始字符串来重算槽位和正文指纹。正文确实换成新版、回执也确认已更新，槽位表却留在上一版；`memory_read` 会更早报「正文指纹对不上，宏层记录之后被改过」，把正常的规范化写入误报成外部改写。局部 `patch` 的替换尾部带空白也会这样。现在在确认就地写入成功后回读该 ID 的实际行，槽位、指纹、到期推导与后续证据使用同一个落库结果；整段替换与局部修改同一口径，P589 的旧版留底仍由真实成功写入决定。
>
> **二、判据。** 扩充真实引擎探针 `tools/probe-update-revision.mjs`：旧实现最终 **17 通过 / 6 失败**，包括整段替换尾部留位后回执缺新槽位、槽位表仍旧、读回旧槽位并误报指纹、尾部空白的局部 patch 同样不更新槽位；对照确认库里已是 trim 后的新正文，且 P589 旧版留底仍正确。修后 **23/23、1,780 ms**。槽位 **40/40**、原文锚点 **24/24**、证据 **32/32**、到期、仅到期 **7 条**、更新守卫 **16 条**、更新 CLI **17 条**、私有更新 **26 条**均通过。只写临时库，正式库未改。
>
> **三、边界与读数。** 仅调整手动 `memory_update` 成功后的旁表输入来源与回读次数，不改上游 `trim`、写入策略、工具面、schema、依赖、客户端、vendor 或正式库；不批量修复既有错误指纹或旧槽位。`tools/baselines.json` 的 `probe-update-revision` 计数 13→23、耗时 1,263→1,780 ms；自检仍 222 支，基线合计 9,755→**9,765**，含根验证自身 1 条对外 **9,766**。`tools/check-all.mjs` 的探针说明与根验证接线同步，根验证 ALL PASS，版本仍 0.76.0；仅本地提交，未推送、发版、同步实装或重启 DSH。
>
> **四、还原。** 起点归档在 `D:\备份\20261219-155046-p590-persisted-content\originals-head\files.zip`，含 HEAD `4630993f` 的源码、探针、基线、检查入口与文档原件；`p590-probe-red.mjs` 保留扩充后的红测。恢复 `lib/macro/defs/update.js`、探针、基线和文档即可回退，无 schema 或正式库回滚。

> **发版后维护（2026-12-19，未发版）** · 旧正文留底只跟随真实就地更新（P589）
>
> **一、病与改法。** `memory_update` 以前先写旧正文留底，再交给上游数据库更新。上游遇到版本号变化会把新内容另存新条、旧条一个字不动；宏层却已经在未改动的旧条名下记了一版底，还回执「能退 1 版」，新条实际没有可退版本。数据库拒写或抛错时，旧条同样会多出一份没有对应改写的留底。现在先在内存中记下待替换的旧正文，只有上游确认同一个 ID 成功就地写成后才落库留底并生成真实计数、失败或轮转告警；另存新条和拒写不产生假旧版，正常改写的留底与恢复保持原样。
>
> **二、判据。** 新增真实引擎探针 `tools/probe-update-revision.mjs`。旧实现 **9 通过 / 4 失败**：版本并存的旧条多出假底、回执误称可退，拒写后旧条也留下假旧版且 `restore:1` 不提供真实回退。修后 **13/13、1,263 ms**；留底告警、轮转、更新守卫、私有更新、合并、到期、仅到期、纠正证据、更新 CLI 九支相邻探针全部退出 0。
>
> **三、边界与读数。** 仅调整手动 `memory_update` 的就地改写留底时序与回执计数，不改上游写入策略、自动巩固/取代或合并路径，不清理已存在的历史留底。无 schema、工具面、依赖、客户端、网络、vendor 或正式库改动。根验证 `verify.mjs` 的 FQ 源码接线断言同步为“上游确认同一个 ID 成功就地写成后才留底”，断言条数不变。`tools/baselines.json` 新增该探针 13 条 / 1,263 ms / 30 s 预算；自检 221→222 支，基线合计 9,742→**9,755**，含根验证自身 1 条对外 **9,756**，根验证 ALL PASS。版本仍 0.76.0，仅本地改动，未推送、发版、同步实装或重启 DSH。
>
> **四、还原。** 改前归档在 `D:\备份\20261219-153913-p589-update-revision-provenance\originals-head\`：`files.zip` 保存源码、探针周边、基线与文档原件，`verify-head.zip` 保存根验证原件。恢复 `lib/macro/defs/update.js`、`verify.mjs`、新增探针、基线及文档后重跑该专项；不改正式库，无需数据库回滚。

> **发版后维护（2026-12-19，未发版）** · 保留旧正文时不沿用未入库新稿的纠正与核验（P588）
>
> **一、病与改法。** 较短的新教训与旧条相近时，上游为避免丢掉旧细节可以保留原文；旧实现却仍给旧行写上 `corrected=1`，宏层也会把显式核验依据，甚至 fact 层并不被接受的 `corrected=true`，记成旧条或事实的已核验证据。现在只有本次提交的正文真正落库并与之相符，才更新纠正标记与证据；保留旧文时维持原标记和原可信度，并在回执里说明纠正或证据声明没有记到旧条目上。
>
> **二、判据。** 真实工具与临时 SQLite 的 `probe-assurance` 覆盖三例：短稿的 `corrected=true` 被保留旧文挡住；显式核验的是未入库短稿；纠正参数误用于 fact。修复前 **28/31，3 条失败**；修复后 **31/31、3,605 ms**。原样重申同一条教训仍能标为已纠正并绑定该段正文；相邻 `probe-merge`、`probe-consolidate` 均通过。
>
> **三、边界与读数。** 修改宏层证据入口与 meow 的合并写入；不改版本提取、记忆读取、schema、工具面、依赖或正式库，不重建浏览器 bundle；已重生成 `vendor/VENDOR.json` 记账。`tools/baselines.json` 的 assurance 计数 27→31、耗时 3,572→3,605 ms；基线合计 9,738→9,742，含根验证自身 1 条对外 **9,743**。版本仍 0.76.0，未推送、发版、同步实装或重启 DSH。提交前体检还发现 P580 历史台账提到已清理的临时对照脚本名，已改写该条说明，避免检查器把它当成仓库脚本缺失。
>
> **四、还原。** 起点归档在 `D:\备份\20261219-153249-p588-correction-provenance\originals-head\files.zip`。恢复原件、探针、基线与文档后重跑保证专项即可回退，不涉及数据库迁移。

> **发版后维护（2026-12-19，未发版）** · 自动巩固与取代同步证据（P587）
>
> **一、病与改法。** 自动巩固会给旧事实追加巩固句，自动取代会给退位记录追加取代句；它们经由引擎内部的受信改写直接落库，绕过宏层保存证据的步骤。旧条原本“已核验”的证据于是仍指向旧正文，读回被当作旁路过期；自动生成的巩固摘要虽成功落库并归属，却没有证据记录。现在两条自动路径只在写入成功后，按实际回读的正文登记自报等级与当前指纹，摘要也登记为 agent 自报。原等级为已核验或已被反驳的旧条发生变化时，会同步降级、留下原因日志，并在回执里明确提醒；原本只是自报的条目不增加这类警告。
>
> **二、判据。** `tools/probe-assurance.mjs` 先复现自动摘要无证据、旧事实与旧教训的指纹和实际正文不符；旧实现 **21 通过 / 6 失败**。修复后 **27/27、3,572 ms**。证据、巩固、巩固范围、取代、更新守卫、私有更新、锚点和修订提醒八支相邻探针均退出 0。
>
> **三、边界与读数。** 只覆盖真实存在的两条自动改写路径；不迁移或补写历史自动摘要的证据，不把手改正文后的旧核验继续当真，也没有新增自动核验。无 schema、工具面、依赖、客户端、网络或正式库改动。`tools/baselines.json` 的 assurance 计数 21→27、耗时 2,818→3,572 ms；基线合计 9,732→9,738，含根验证自身 1 条对外 **9,739**。版本仍 0.76.0，仅本地提交，未推送、发版、同步实装或重启 DSH。
>
> **四、还原。** 改前归档在 `D:\备份\20261219-152843-p587-auto-evidence\`，含 HEAD 原件的 `originals-head\files.tar` 与当前改动副本 `worktree\`。还原源码、探针、基线及文档后重跑保证专项；不改记忆库，无需数据库回滚。

> **发版后维护（2026-12-19，未发版）** · 项目画像与检索共用发布归属证据（P586）
>
> **一、病与改法。** 同一条 active 项目记录，检索的版本历史会核对发布陈述的主语，`memory_project` 的画像版本线却只按记录归属提取。真实引擎在画像预算开启时，`profile-fixture` 的一条决策复盘提到别家 `ledger` 的 `2.4.0`，它便与项目自己的 `1.2.0` 一起出现。现在项目画像也读取登记别名与已知项目名：解析到同一 owner 的别名照常认作己方，别家用这个别名发布仍排除。`versionEvidence` 和画像的 `releaseVersions` 共用同一解析器，检索与画像不再各备一份归属逻辑。
>
> **二、判据。** 真实引擎新增 P586a–d：自己的画像保留 `1.2.0`、排除别家 `ledger` 的 `2.4.0`；别家记录里由己方别名 `pantry` 发出的 `2.4.0` 不进入其版本线；归属于 `other-app` 的记录写 `pantry` 发布 `2.4.1` 仍算己方；同一更新时点下检索不先拿复盘当当前正式版。旧实现 **118 通过 / 2 失败**，修后 `.analysis/p586-timed.log` **120/120，5,593 ms**。相邻项目别名、过滤、专题页、只读、历史读取、项目全景、项目范围与融合探针均退出 0。测试只在临时库操作；没有改动正式记忆库。
>
> **三、边界与读数。** 这是把已有的显式主语启发式用于画像，并未升级为完整句法分析；未写主语时仍沿用记录归属。项目工具也只在给出有效预算、实际生成画像时受本次修改影响。versions 计数 116→120、耗时基线 5,600→5,593 ms；基线合计 9,728→9,732，含根验证自身 1 条对外 **9,733**。新增的不是发布版本：仍为 0.76.0，未发版、未推送、未同步实装、未重启 DSH，无 schema、工具面、依赖或客户端改动。
>
> **四、还原。** 起点归档 `D:\备份\20261219-151500-p586-profile-version-context\originals-head\files.zip`。将本次涉及的四个宏层文件、版本探针、基线及文档恢复到 `dd3c0505`，再重跑版本专项即可回退；无数据迁移。

> **发版后维护（2026-12-19，未发版）** · 修订发布主语识别：允许修饰语、分句继承，并让同身份别名留在己方（P585）
>
> **一、病与改法。** P584 只检查紧邻“发布”动词前最后一个词。真实复盘写成「dsh-live2d 昨天在 GitHub 正式发布 1.6.13」「ledger 上周正式发布 2.4.0」时，前一个词已不是项目名；前一分句的主语也会在逗号后省略。现在紧邻尾词优先，未决时按同句各分句开头识别主语：外部项目带时间、地点、方式修饰仍排除；别家先测试再由“随后正式发布”继承的主语仍是别家；后一分句明确写出本项目则归己方。「本项目修复 dsh-live2d 兼容性问题后发布」只把别家作宾语，不阻断本项目真实发布。带分隔符的外部标识即使未知也是明确外来名；普通词仍依赖库内项目名与登记别名。另一个反例是同身份别名：`versionEvidence` 现在把注册表中经解析指向同一 owner 的别名都纳入己方，因此 `other-app` 的记录说「pantry 正式发布」可以识别，`notes-app` 的记录说同一个别名不会归给它。仍是有边界的规则判断，不宣称理解所有自然语言。
>
> **二、判据。** 先在当前实现补 P585a–i，红测 `.analysis/p585-red.log` **113 通过 / 3 失败**：带修饰语的四个直接样本均误收；`versionEvidence` 对同身份别名正例虽可过，但别家同名别名也误收；真实版本史由无关复盘占据首位。修后 `.analysis/p585-green-final.log` **116 通过 / 0 失败，5,600 ms**。判据含主语继承、明确覆盖、宾语与议题、正反别名、带修饰语的真实引擎当前版与版本史，以及无分隔符已知名的真实检索。相邻 `probe-project`、`probe-fusion` 均退出 0（`.analysis/p585-project.log`、`.analysis/p585-fusion.log`）；真实库只读复算仍 eligible=9、withVersions=3，插件两条 0.76.0 与 dsh-live2d 自己 1.6.13 保持原主（`.analysis/p585-live-inspect.log`）。
>
> **三、读数与还原。** versions 计数 107→116、耗时基线 5,613→5,600 ms；基线合计 9,719→9,728，含根验证自身 1 条对外 **9,729**；聚合统计、EVAL-CLAIMS、探针说明、骨架与台账同步。版本仍 0.76.0，未发版、未推送、未同步实装树、未重启 DSH，未写正式记忆库。起点归档 `D:\备份\20261219-151130-p585-release-subject-modifiers\originals-head\files.zip`，还原解析器、版本归属入口、探针、基线与文档到 `213011bd` 后重跑版本专项即可，无数据迁移。

> **发版后维护（2026-12-19，未发版）** · 别家项目的发布不能记到本项目版本线（P584）
>
> **一、病与改法。** 发布归属之前只看一条记忆属于哪个项目，没看句中明示主语。对真实库做只读复核时，`dsh-macro-memory` 的一条复盘写了「新增 dsh-live2d 的1.6.13已发布到 GitHub Release正例」，于是 `1.6.13` 被记到插件名下。它比真实交付的 `0.76.0` 语义号大，可在版本史里排到前面。现在 `releaseVersions` 同时核对记录归属与发布陈述的明示主语：带项目分隔符的外部标识、注册表别名或库中已知项目名若不是本记录所属项目，就不把该版本记进来；别名解析到同一 owner 时照常认。外项目发布后续列版本也不从本项目的真实发布继承，同一字段出现别家发布证据时保守不接管续列。无明示主语时沿用记录归属，不假装能判断每句自然语言。
>
> **二、判据。** P584a–h：复盘引用别家已发布零提取；本项目作主语的正式发布照常提取；同一记录并列外项目例证与本项目真实发布只收后者；带分隔符写法和已知普通名称均按主语判定；别家发布的续列版本不混入。真实引擎中先发布 foreign-app 1.6.13，再给 dsh-macro-memory 写更晚的复盘引用，当前版与版本史均须由真实交付记录居首；又用无分隔符的 ledger、orchard 验证普通项目名走同一证据链。原实现 **100 通过 / 5 失败**（`.analysis/p584-red.log`），补续列边界后 **106 通过 / 1 失败**（`.analysis/p584-edge-red.log`），最终 **107/107**、计时 **5,613 ms**（`.analysis/p584-green-final.log`）。只读实库复算：改前 eligible=9、withVersions=4，误收 dsh-macro-memory→1.6.13；改后 withVersions=3，为插件两条真实 0.76.0 与 dsh-live2d 自己的 1.6.13（`.analysis/p584-live-inspect.log`）。相邻 `probe-project`、`probe-fusion` 均退出 0。
>
> **三、读数与还原。** 计数 99→107、耗时基线 5,615→5,613 ms，基线总计 9,711→9,719，含根验证自身 1 条对外 **9,720**；聚合统计、EVAL-CLAIMS、探针说明、骨架与台账同步。版本仍 0.76.0，未发版、未推送、未同步实装树、未重启 DSH，未写正式记忆库。起点归档 `D:\备份\20261219-150345-p584-release-subject\originals-head\files.zip`，还原解析器、版本排序调用、探针、基线与文档到 `a9848bad` 后重跑版本专项即可，无数据迁移。

> **发版后维护（2026-12-19，未发版）** · 发布前的否定、禁令与计划不进入版本线（P583）
>
> **一、病与改法。** P582 已拦「尚未发布」等显式计划，但发布动作前的否定词表漏了单独的「未」，也未覆盖从未、未曾、禁止、暂缓、暂不、拒绝、否决、不予、无法等语义，因此「未发布 0.77.0」「禁止发布 0.77.0」「暂缓发布 0.77.0」仍会被当作已交付；里程碑分支完全没有检查动作前的计划或禁令，「计划在本周里程碑升级到 0.77.0」同样误收。另一方面，旧逻辑只看发布动词前固定 32 字的窗口，前一个分句的「旧计划未完成，后来发布了 0.76.0」反而被误丢。现在扩大发布前否定／禁令／未交付词表，并统一用当前分句判断发布动作与里程碑是否被否定、禁止或仅属计划；前句旁述不妨碍后句明确交付，结束后的草稿／待定尾语仍按原规则排除。无新工具、依赖、schema、数据库或网络改动。
>
> **二、判据。** 版本专项新增 P583a–d。P583a 七条未交付表述（未发布、未正式发布、从未发布、未曾发布过、禁止发布、暂缓发布、计划里程碑升级）全部零提取；P583b 三条前句带未安排、未受影响、旧计划，但后句明确发生 0.76.0 发布的记录仍提取 0.76.0；P583c/d 用真实引擎在 neg-app 的 1.0.0 正式发布后写入更晚的「未正式发布 2.1.0：仍在评审」草稿，当前正式版与版本史都必须先列已交付记录，不被草稿顶替。旧实现 **95 通过 / 4 失败**（`.analysis/p583-red.log`），最终 **99/99**、计时 **5,615 ms**（`.analysis/p583-timed.log`）；相邻 `probe-project`、`probe-fusion` 均 ALL PASS（`.analysis/p583-project.log`、`.analysis/p583-fusion.log`）。
>
> **三、读数与还原。** 计数 95→99、耗时基线 5,843→5,615 ms，基线总计 9,707→9,711，含根验证自身 1 条对外 **9,712**；聚合统计、EVAL-CLAIMS、探针说明、骨架与台账同步。版本仍 0.76.0，未发版、未推送、未同步实装树、未重启 DSH，未写正式记忆库。这是精度优先的文本归属规则，不宣称覆盖所有自然语言；起点归档 `D:\备份\20261219-150017-p583-negated-release\originals-head\files.zip`。还原解析器、探针、基线与文档到 `d96dbfe2` 后重跑版本专项即可，不涉及数据迁移。

> **发版后维护（2026-12-19，未发版）** · 项目版本线只认已经交付的发布（P582）
>
> **一、病与改法。** 旧 `lib/macro/projectprofile.js` 的 `releaseVersions` 把版本号附近出现「升级／版本／里程碑／修复／发布」等弱词都当成发布事实。活跃项目运维记录「计划发布 2.0.0：草稿仍在评审，尚未发布。」因此被标成已发布的最新版，凭更晚的记录更新时间压住真实发布 1.4.0；真实发布记录顺带提到的 Node.js 22.11.0、Electron 38.1.0、修复的旧版 0.75.0 也混进同一条记录的版本集合，项目画像甚至把依赖 22.11.0 列在里程碑 0.76.0 之前。现在改为语义归属：只收版本号与明确发布动作绑定的记录，如「0.76.0 已发布」「已经发布了 v0.76.0」「v0.76.0 已正式上线」「里程碑升级到 v0.76.0」「0.76.0：发布记录」，并保留既有的显式 v 前缀开头、标题版本开头和承接前文发布语句的后续版本。计划、草稿、待定、尚未发布等不作为已交付；依赖升级、不兼容影响、修复或回滚旧版等旁述不占用本条发布版本。版本检索和项目画像共用这一个解析入口，无新工具、schema、依赖、网络、数据库或 vendor 改动。
>
> **二、红测、绿测与真实库。** 版本专项新增 P582a–f：真引擎里更晚的 2.0.0 发布计划不能顶掉 1.4.0 的当前版与版本史；七种草稿／计划／尚未发布表述零提取；真实发布说明附带 Node.js、Electron、受影响旧版本时只保留 0.76.0；项目画像版本线只列 0.76.0；六条明确已交付正例继续命中，其中包括真实记录「1.6.13 已发布到 GitHub Release」。旧实现红测 **89 通过 / 5 失败**（`.analysis/p582-red.log`，P582a–e）；最终 **95/95**、计时 **5,843 ms**（`.analysis/p582-timed.log`）。相邻 `probe-project`、`probe-fusion` 均 ALL PASS（`.analysis/p582-project.log`、`.analysis/p582-fusion.log`）。只读抽查正式库，修前 9 条合格项目记录中 2 条带版本，修后 3 条：原 dsh-macro-memory 的 0.76.0 运维与概览都保留，新增 dsh-live2d 一条真实旧记录「截至 2026-12-12 的记录，1.6.13 已发布到 GitHub Release」，证明收紧发布归属也补回了原先漏掉的清晰已发布句式；没有写入正式记忆。
>
> **三、读数、边界与还原。** `probe-search-versions` 计数 89→95，耗时基线 5,650→5,843 ms；基线总计 9,701→9,707，含根验证自身 1 条对外 **9,708**。当前聚合统计、EVAL-CLAIMS、探针说明、骨架与台账同步，验证 ALL PASS。版本仍 0.76.0，未发版、未推送、未同步实装树、未重启 DSH，也未跑全量回归。边界是精度优先：没有明确交付证据的含混句不提取，不宣称还原软件真实发布时间，草稿跨句表达也按保守规则处理。起点归档 `D:\备份\20261219-145821-p582-release-provenance\originals-head\files.zip`，另有 `worktree\` 与 `p582-work-in-progress.patch`；将代码、探针、基线及文档恢复为改前 HEAD 原件即可回退，再运行版本专项确认，没有记忆或数据库迁移。

> **发版后维护（2026-12-19，未发版）** · `--nebula` 独立引擎目标与发布文档九处口径收口（P581）
>
> **一、病。** ① `tools/bump-version.mjs` 的用法与帮助写着可带 `--nebula <引擎版本>`，但实现只把引擎文件并入同一批规则，所有规则共用插件主版本作目标。夹具里执行 `0.78.0 --nebula 1.11.80 --apply` 退 0，主版本到 0.78.0，引擎却被错写成 0.78.0，独立目标 1.11.80 完全没用上。② 参数解析按 `argv.find` 猜位置：`--nebula` 缺值会被当作没给，非法引擎版本、不认识的旗标、多给一个主版本都不会在写盘前拒绝，`--check --nebula ...` 也静默忽略。③ P580 虽把规则表与检查标签改成九处，`docs/RELEASE.md` 开头摘要与第 2 节标题仍写“六份文件、七处命中”，第 47 行也仍说 `--nebula` 是坏的。
>
> **二、改法。** `bump-version.mjs` 显式解析参数：`--apply`/`--check`、`--nebula` 必须紧跟一个三段版本号；未知参数、重复 `--nebula`、主版本不是恰好一个、`--check` 混用版本或 `--apply`/`--nebula` 都在写盘前退出 1。每条规则带自己的 `target`：主版本九处只写插件目标，`NEBULA_RULE` 只写 `nebulaVer`；`plan` 与 `write` 都按规则目标试写/落盘，演练回执直接标出每处将写成的版本。发布文档改为“八份文件、九处命中”，补全 `--nebula` 正常用法与拒绝条件；手动工具说明、probe-ci 注释同步。无新工具、依赖、schema、网络或数据库变更。
>
> **三、隔离证据。** 起点 HEAD `0f8f3f2a` 归档到 `.analysis/p581-fixture`，仅加演练版本 `0.78.0` 的 CHANGELOG 标题。旧版 dry-run 退 0 称“10 处都能改到”（`.analysis/p581-red-old-dry.log`），`--apply` 退 0 写 9 个文件（`.analysis/p581-red-old-apply.log`），实读夹具 `package.json=0.78.0`、`vendor/dsh-memory-nebula/package.json=0.78.0`，复现串写。另起 `.analysis/p581-fixture-new` 放入新版脚本：dry-run 退 0，末条为引擎 `命中 1 次 → 1.11.80`（`.analysis/p581-green-dry.log`）；`--apply` 退 0 写 9 个文件（`.analysis/p581-green-apply.log`），实读主版本 0.78.0、引擎 1.11.80；再次 `--apply` 仍退 0 且两者不变（`.analysis/p581-green-reapply.log`）。缺值、非法值、未知旗标、`--check` 混用 `--nebula`、多给主版本五问全退 1（`.analysis/p581-bad-*.log`），主版本与引擎文件保持原样。真实仓库 `bump-version --check` 九处 PASS、仍 0.76.0。
>
> **四、回归与边界。** `tools/probe-ci.mjs` 新增 C31（临时夹具运行新旧语义，断言主版本 98.76.0、引擎 1.11.80、三份公开文档写主版本且不是引擎号）与 C32（五种坏输入全退非零、主版本与引擎逐字不变）。最终 **42/42**、1316 ms（`.analysis/p581-probe-ci-final.log`）；基线 `probe-ci` 计数 40→42、耗时 992→1448 ms，总计 9,699→9,701，含根验证自身 1 条对外 9,702。同步 README、docs GLOSSARY/ONBOARDING/README/EVAL-CLAIMS、手动工具说明、RELEASE、probe 注释与台账并重生骨架。真实版本仍 0.76.0，未发版、未重启 DSH、未更新实装树。
>
> **五、还原。** 改前 HEAD 原件归档 `D:\备份\20261219-144729-p581-nebula-version\originals-head\files.tar`。把 `tools/bump-version.mjs`、`tools/probe-ci.mjs`、`tools/manual-tools.mjs`、`tools/baselines.json`、`docs/RELEASE.md` 与相关文档还原到 `0f8f3f2a` 后重跑 `node tools/probe-ci.mjs`；夹具演练从未触碰真实版本或正式记忆。

> **发版后维护（2026-12-19，未发版）** · 版本号守卫纳入英文 README 与文档总览（P580）
>
> **一、病与改法。** P579 顺手改正的 `README.en.md` 与 `docs/README.md` 两处过期版本号，源头是 `tools/bump-version.mjs` 只维护七处锚点，漏掉这两份公开现状说明；`check-release.mjs` 又复用同一清单，因此 0.76.0 发布体检全绿却没看到它们还停在 0.75.0。现在把 `README.en.md` 首段「Current version **X.Y.Z**」与 `docs/README.md` 的「- 当前版本：`X.Y.Z`」加入同一组版本规则，变成九处（分布在八份文件）；`--apply` 会随主版本一并写入，`--check` 与发布体检会一起拦住漂移。`check-release`、手动工具账本与发布文档的“七处”口径同步改为“九处”。无新工具、依赖、schema、网络或数据库变更。
>
> **二、隔离红证与落盘绿证。** 取 `ebf37afb` 的 Git 归档到 `.analysis/p580-fixture`，只把夹具里的两份文档改回 0.75.0（`.analysis/p580-mutate.cjs`）。旧版检查仍 `exit 0`（`.analysis/p580-red-old-check.log`）；新检查 `exit 1`，逐行点名 `FAIL README.en 首段「Current version」` 与 `FAIL docs/README 的「当前版本」`（`.analysis/p580-red-new-check.log`）。真实仓库 `node tools/bump-version.mjs --check` 九处全 PASS、版本一致 0.76.0。夹具里加一条仅用于演练的 0.77.0 CHANGELOG 标题后：演练退 0 并报“9 处都能改到”（`.analysis/p580-dry-run.log`）；`--apply` 退 0、写入 8 个文件（`.analysis/p580-apply.log`）；复检退 0 且版本一致 0.77.0（`.analysis/p580-green-check.log`），两份夹具文档也确实变成 0.77.0。夹具与演练都未触碰真实仓库版本。
>
> **三、回归与边界。** `tools/probe-ci.mjs` 新增 C30：真实运行 `bump-version --check`，要求退出 0 且输出确实覆盖英文 README 与 docs 总览两个新标签；旧套件没有这项守卫。运行结果 **40/40**、992 ms（`.analysis/p580-probe-ci.log`）；`probe-ci` 计数 39→40、耗时基线 326→992 ms，合计基线 9,698→9,699，含根验证自身 1 条对外 9,700。同步 README、docs GLOSSARY/ONBOARDING/README/EVAL-CLAIMS、发布文档、检查器说明、台账与本记录并重生骨架。插件版本仍 0.76.0，未发版、未重启 DSH。
>
> **四、还原。** 改前 HEAD 原件归档在 `D:\备份\20261219-144523-p580-version-surfaces\originals-head\files.zip`。把 `tools/bump-version.mjs`、`tools/check-release.mjs`、`tools/manual-tools.mjs`、`tools/probe-ci.mjs`、`docs/RELEASE.md` 与相关文档/基线还原到 `ebf37afb` 后重跑 `probe-ci` 即可；不涉及正式记忆或数据库迁移。

> **发版后维护（2026-12-19，未发版）** · 点名版本的口语修复/改进问法也能定位发布记录（P579）
>
> **一、病与改法。** P567–P578 已能识别正式发布、版本历史与标准改动问法，但版本号分支对口语同义词覆盖不足：“0.75.0 修复了什么”能识别，“0.75.0 修了什么”“0.74.1 改了啥”“0.74.0 改了哪些”“0.75.0 有哪些改进”“0.74.1 改进了什么”“0.74.0 优化了哪些”都得到空计划；英文“What did 0.75.0 fix?”“What was fixed in 0.74.1?”“What did 0.74.0 improve?”同样漏掉。计划为空后不会把查询当版本问句改写，隔离库里一条带版本号的普通排查笔记就压住了真正的正式发布记录。现在 `lib/macro/version-recall.js` 的版本号分支在原有 `EXPLICIT_HISTORY` 之外也接受 `CHANGE_READOUT`：补齐改进、改善、优化、调整、增强、提升、完善等动词及改进/优化/增强/新功能/新特性/新能力等名词；英文把 what 扩为 what/which，并纳入 change/update/fix/improve/optimize/enhance/resolve/adjust/refine 等问法。无具体版本号的普通检索仍走原判定，技术依赖问法保持原路径；只改意图识别，不改排序规则、工具面、schema、依赖、vendor、网络或数据库。
>
> **二、判据与实测。** `tools/probe-search-versions.mjs` 新增 P579a–k 共 11 条：中文 6 条覆盖修/改/改进/优化及不同疑问词，并分别定位 0.75.0、0.74.1、0.74.0 三条真实发布记录；英文 4 条覆盖 fix/fixed/improve/bugs were fixed；P579k 确认“Which dependencies did 0.75.0 upgrade?”仍是技术属性问法。初版中文红测 78 通过 / 6 失败（`.analysis/p579-red.log`），修复后扩齐英文共 **89/89**、计时 5,650 ms（`.analysis/p579-timed.log`）。相邻历史阅读探针 10/10、参数形状探针 374 条通过（`.analysis/p579-read-history.log`、`.analysis/p579-arg-shape.log`）。
>
> **三、边界与附带修正。** 识别针对点名具体版本号的修复/改进问法；无版本号的泛问仍由 P570 的演进读法把关，避免把普通报错、配置、依赖问题误当发布史。同步时发现 0.76.0 发布后两处公开现状版本还停在 0.75.0（`README.en.md` 的 Current version 与 `docs/README.md` 的当前版本），已一并改到 0.76.0；插件本身版本仍 0.76.0，未发版、未重启 DSH。
>
> **四、还原。** 改前 HEAD 原件归档在 `D:\备份\20261219-144115-p579-version-colloquial\originals-head\files.zip`，含版本召回、版本探针、基线、检查脚本与相关文档。把 `lib/macro/version-recall.js`、`tools/probe-search-versions.mjs` 还原到 `111e1cec` 后重跑版本专项即可；不涉及正式记忆或数据库迁移。

> **发版后维护（2026-12-19，未发版）** · 跨项目版本新近序看最终候选里的全部发布记录（P578）
>
> **一、病与改法。** P571–P572 让点名项目只在项目内排序，无范围且结果覆盖多个项目时按记录时间排新近；但“覆盖多个项目”只数了本次从项目层 ops 补入的发布记录。主检索自己带回的项目概览/决策同样能带版本号并被排序，却完全不参与这个判断：两个项目范围内一个项目的发布在 ops 有新记录，另一个只出现在概览里，旧的高版本概览（9.9.0）会压住刚发布的新记录（0.12.0）；若两个项目都只在概览、决策里带版本，补充列表为空而直接返回早已按跨项目语义号排过的结果，同样反序。现在 `lib/macro/defs/search.js` 的 `includeVersionRecords` 对所有最终候选（补入的 ops 记录和通过过滤的主检索命中）一起看：只统计真正的项目层版本记录，按项目归属键判断是否跨项目；跨项目按记录更新时间降序，单项目仍按语义版本降序。releases 为空也照常进入重排，不再提前返回。仍保留层/状态/时间窗/文档/回溯/hidden/项目归属过滤，没有新增工具、schema、模型、依赖、vendor、网络或数据库写入。
>
> **二、判据。** `tools/probe-search-versions.mjs` 新增 P578a–b：P578a 同时限定 `alpha-fixture, beta-fixture`，旧的 alpha 概览 9.9.0 早于 beta 在 ops 里发布的 0.12.0，期望 beta 在前；P578b 显式只查 `alpha-fixture, delta-fixture`，两条发布概览都没有 ops 可补，期望较新的 delta 0.5.0 在较旧的 alpha 9.9.0 前。旧实现两条都红（76 通过 / 2 失败，`.analysis/p578-red.log`），修后 **78/78**、计时 5,229 ms（`.analysis/p578-timed.log`）。相邻项目画像、融合层探针通过；P578 仅改排序判断，没有改版本号提取规则。
>
> **三、边界。** “新近”仍按记忆行的 `updated_at`，不是外部发布时间；单项目仍以语义版本最高者当当前版；未登记项目名、口语别名不在识别范围。未跑全量回归、未发版、未重启 DSH，版本仍 0.76.0。
>
> **四、还原。** 改前 HEAD 原件归档在 `D:\备份\20261219-143637-p578-version-recency\originals-head\files.zip`，本轮未提交改动快照与补丁在同目录 `worktree\`、`p578-work-in-progress.patch`。把 `lib/macro/defs/search.js`、`tools/probe-search-versions.mjs` 还原到 0.76.0 已提交版后重跑版本专项即可；不涉及正式记忆或数据库迁移。

> **发版后维护（2026-12-19，未发版）** · 项目版本线不混入外部依赖版本（P577）
>
> **一、病与改法。** 项目画像与版本检索的发布记录提取曾无条件收取标题或正文中的语义版本号，于是活跃运维记录“升级 Node.js 依赖：Node.js 版本 22.11.0 通过兼容性验证，未发布插件新版本。”被当成项目发布了 22.11.0，且因更新时间更晚而盖过真实的当前版本；真实发布记录顺带提到的 Node.js 版本也会混进版本线。现在 `lib/macro/projectprofile.js` 只把与发布动作或版本标签绑定的版本号算作发布，识别“未发布”等否定，并排除紧邻外部产品（Node.js、Electron、npm、DSH 等）的版本；普通正文里的裸版本不再仅凭邻接“版本/修复/升级”等词入账。
>
> **二、判据与红绿。** `tools/probe-search-versions.mjs` 新增 P577a–c，通过真实 SQLite 与融合引擎验证更晚的 Node.js 依赖运维记录不再顶掉 dep-app 的真实 1.4.0，并直接校验画像提取只留下真实发布版本。修前 `.analysis/p577-red.log` **73 通过 / 3 失败**，修后 `.analysis/p577-timed.log` **76/76、5,887 ms**（`.analysis/p577-green.log` 同结果）。相邻 `probe-project`（微调后复跑）、`probe-fusion` 均 ALL PASS；五个改动 JS 文件 `node --check` 通过。
>
> **三、真实库只读核对与范围。** 临时只读快照上，修复前后活跃项目的版本事实都只有 `dsh-macro-memory` 的 0.76.0 两条（ops 发布记录与 overview 最新正式发布），新的外部依赖过滤未误伤真实记录。版本专项 73→76 条；`tools/baselines.json` 该支 count=76、ms=5887，合计 9,682→9,685、耗时口径同步，对外含根验证自身 1 条为 9,686。当前健康计数与 `tools/check-all.mjs` 探针说明同步；未发版、未重启 DSH、未同步实装或写正式库，版本仍为 0.76.0。
>
> **四、备份与还原。** 改前工作树快照 `D:\备份\20261219-143300-p577-release-version-semantics\worktree\`、上一提交原样归档 `originals-head.zip` 与未提交差异 `uncommitted-p576-p577.patch`。退回本轮时恢复 `lib/macro/projectprofile.js`、`tools/probe-search-versions.mjs`、`tools/baselines.json`、`tools/check-all.mjs` 及本轮文档，重生骨架并重跑版本专项；不涉及数据库迁移。仅回退 P577 时保留 P576 的 `lib/macro/defs/search.js` 修改，可先备份后从 `originals-head.zip` 取回 `projectprofile.js`，再把探针与计数恢复到 P576 的 73 条口径。

> **发版后维护（2026-12-19，未发版）** · 项目限定的版本史排除全局公告（P576）
>
> **一、病与改法。** P571–P574 已支持版本检索的项目归属、别名与多项目新近排序，但 `versionRowCoversProject` 仍把 `project` 为空或任一纯全局标记（`global`、中文“全局”）的记录当作所有项目的通配。项目里一旦写入“全局平台正式发布 9.0.0”的公共公告，点名某个具体项目问版本历史或最新正式版时，它会因 9.0.0 更高而压住本项目真实的 0.75.0；显式 `project=dsh-macro-memory` 同样受影响。现在只有范围包含全局时，空归属或纯全局归属记录才参与比较；`dsh-macro-memory,全局` 这类多项目记录仍按其中的真实项目归属参与；查询 `global` 仍只比较全局口径，中文“全局”同口径。没有新增工具、schema、依赖、模型、vendor 或网络调用，正式库未写入。
>
> **二、判据。** `tools/probe-search-versions.mjs` 用真实 SQLite 与融合引擎在已有三个项目版本记录之后，先写全局公告 `9.0.0`，再写共享公告 `dsh-macro-memory,全局 0.73.9`，新增 P576a–d 四条。旧实现 **70 通过 / 3 失败**，点名项目的版本史、当前正式版和显式项目过滤均被全局公告顶到第一；修正后 **73/73**，计时运行 **5,538 ms**。相邻 `probe-fusion` **ALL PASS**（47.7 s），覆盖普通融合检索与工具接线。
>
> **三、口径、范围与限制。** 这次解决的是“纯全局公告不是具体项目的版本”；多项目共享记录只要包含具体项目仍参与，不因同带全局标记而被删除。项目版本的跨项目排序仍以记录 `updated_at` 为最近更新时间代理，不等同软件真实发布时间；未登记项目昵称仍不保证口语识别。相对上一轮，版本专项由 69 增至 73 条；基线合计 9,678→9,682，对外含根验证自身 1 条为 9,683；基线记录的版本专项耗时 5,538 ms。本轮未发版、未重启 DSH、未同步实装树，版本保持 0.76.0，下一里程碑统一发 0.77.0。
>
> **四、还原。** 起点归档在 `D:\备份\20261219-142307-p576-global-release-scope`，含改动前的 `search.js`、`probe-search-versions.mjs`、`baselines.json` 与文档。恢复 `lib/macro/defs/search.js`、`tools/probe-search-versions.mjs`、`tools/check-all.mjs`、基线及同轮文档为归档原件，重跑版本专项即可；不涉及正式记忆或数据库迁移。

> **发版后维护（2026-12-19，未发版）** · 显式项目过滤按同一身份覆盖存量拼写（P575）
>
> **一、病与改法。** 项目别名能修复版本检索，却绕过普通检索的 `project` 过滤：项目 `other-app` 登记旧别名 `pantry` 后，库里同时有旧 `pantry`、旧大小写 `Other_App` 和归一新写入 `other-app`，显式 `project=pantry` 只返回旧名，`project=other-app` 漏掉存量旧拼写。现在 `lib/macro/project-registry.js` 的 `expandProjectFilter` 只把显式过滤展开成同一项目身份的库存实际写法（注册旧名、规范名与安全变体）；`memory_search` 默认本地/图桥路径、`mode=list` 与星图本地复核共用，回执仍显示调用者原名。`lib/macro/projects.js` 的 `storedProjectNames` 用固定五层的 `SELECT DISTINCT project` 只读项目名，不取正文、计数或样本；库不存在、SQL 不可用与异常保底回空，未知项目保持硬过滤，不新增工具、schema、依赖或迁移。
>
> **二、判据。** `tools/probe-project-filter.mjs` 用真实 SQLite 与融合引擎先种入旧别名、大小写变体及无关项目，登记后再经工具写归一新名。旧实现 **4 通过 / 8 失败**，修后 **13/13**：旧别名与规范名及安全变体都查全三条、排除别的项目；多项目各留身份；未知项目零命中；检索与列表回执保留原名、通配仍列全部；轻量库存名与星图复核同口径。相邻别名 **20/20**、版本 **69/69**、列表 **63/63**、图过滤 **12/12** 通过；里程碑全量收口见上方 0.76.0 记录。
>
> **三、限制与还原。** 同身份只认 `projectVariantKey` 的安全等价与注册表明确登记的别名，近义项目名仍不猜；过滤展开只作用于显式项目，不会自动改写普通问句里的项目归属。起点原件归档 `D:\备份\20261219-133558-p575-project-filter\originals-head\p575-before.zip`；恢复 `project-registry.js`、`projects.js`、`defs/search.js`、`list.js` 与基线/文档至该提交版本并移除新探针即可回退，不涉及正式记忆迁移。

> **发版后维护（2026-12-19，未发版）** · 版本检索识别项目旧别名、多项目并列时按各自记录时间排新近（P573–P574）
>
> **一、病与改法。** P571–P572 已能按项目归属过滤并按最近记录时间处理跨项目版本，但项目身份仍按当前名字的字面值比较。复现有三处：项目 `other-app` 已登记旧别名 `pantry`、`legacy-tool` 后，显式 `project=pantry` 筛不到它的版本；口语“pantry 的版本历史”仍召回别的项目；即使同时点名 `other-app` 和 `tiny-app`，代码只在“未指定项目”时才放弃跨项目比版本号，仍会把 `other-app` 的旧 `2.0.0` 排在 `tiny-app` 刚记录的 `0.0.1` 前。此外，注册表读回与保存只保留归一后的 key，带连字符的原名（如 `legacy-tool`）会丢，口语问法便无法用原名识别到它。
>
> **二、改法。** `lib/macro/project-registry.js` 为别名条目保留原始写法 `from`（默认取存储 key，旧表仍可读），保存与读回都带着它。`lib/macro/defs/search.js` 新增 `versionScopeNames`、`versionRowCoversProject`、`versionOwnersKey`：显式 `project` 与口语点名的项目先按注册表归到同一身份；口语只认已登记的原始写法或活跃项目行的名字，做 ASCII 标识符边界匹配；记录归属按各自项目身份集合比较，global/空归属仍通配。`includeVersionRecords` 按覆盖到位的发布记录所属项目身份数决定排序：单身份按语义版本降序，多身份（包括明确点名多个项目、显式传多个 `project`）按记录的 `updated_at` 降序。`lib/macro/version-recall.js` 的默认与新近排序行为不变。没有新增工具、schema、模型、依赖、vendor 或网络调用。
>
> **三、判据。** `tools/probe-search-versions.mjs` 新增 P573a–d、P574a–b。先用真实引擎种入别名后测：旧实现 **63 通过 / 4 失败**（显式旧别名零命中、口语旧别名混入别项目、多项目旧高版本压新低版本）；只修检索时 P573c–d 仍红 **67 通过 / 2 失败**（连字符原名落盘丢失、旧别名口语问法不匹配）；两处修完 **69/69**，计时运行 **5,435 ms**。夹具用真实 SQLite 与检索引擎，别名不是按测试句子特判；未针对“防过拟合”再加脆弱同义词表。
>
> **四、口径、范围与限制。** 跨项目所谓“新近”只按记忆行的 `updated_at`，代表记录最近更新时间，不等同于软件真实发布时间；本轮不解析正文日期，不将其宣称为发布时间线。多项目结果是全局按记录时间排序，不保证每个项目各展示一条；口语识别仍依赖显式 `project`、注册表中的旧名/原名或活跃项目行里的名字，未登记昵称不保证识别。相对 P571–P572，判据由 63 增至 69 条（净增 6）；基线合计 9,659→9,665，对外含根验证 9,660→9,666；`tools/baselines.json` 的版本专项耗时基线改为 5,435 ms。相邻项目别名 20/20、项目层专项全过；本轮未跑全量回归、未发版、未重启 DSH，版本保持 0.75.0。
>
> **五、还原。** 改前源码、探针、文档与基线归档在 `D:\备份\20261219-132805-p573-p574-version-alias-multiscope`。将 `lib/macro/project-registry.js`、`lib/macro/defs/search.js`、`tools/probe-search-versions.mjs` 及同轮文档/基线恢复为备份原件，重生成骨架并跑版本专项即可；不涉及正式记忆或数据库迁移。若只要临时回退新排序，将 `includeVersionRecords` 的 recency 条件暂改为 P572 的无范围判定即可，别名身份识别仍可保留。

> **发版后维护（2026-12-19，未发版）** · 版本检索按项目归属排序，跨项目按记录更新时间排（P571–P572）
>
> **一、病与改法。** P570 虽然能从项目层补入真实发布记录，却仍把全库版本号放在一起比大小：问“dsh-macro-memory 的版本历史”时，别的项目更高的 `2.0.0` 会排到本项目的 `0.75.0` 前面；问“other-app 的版本历史”反而会把 `dsh-macro-memory` 的版本列出来。现在 `lib/macro/defs/search.js` 从显式 `project` 或原始问句里明确点名的已知项目得到排序范围，排序和候选集都只保留覆盖该项目的记录；没有范围且结果覆盖多个项目时不再比较跨项目版本号，改按发布记录的 `updated_at` 由新到旧排，单项目仍按语义版本降序。`lib/macro/version-recall.js` 的 `orderVersionHits` 增加可选 recency 模式，默认行为不变。只读活跃项目层的运维发布记录，仍遵守层、状态、时间窗、文档、hidden 与补充失败回退；没有新增工具、schema、模型、依赖、vendor 或网络调用。
>
> **二、判据与真实库。** `tools/probe-search-versions.mjs` 先新增 P571a–g 七条：旧实现 **56 通过 / 5 失败**，修正后 **61/61**，覆盖点名本项目、点名另一项目、点名项目问当前正式版、显式 `project`、词面不匹配的真实发布记录、显式过滤和显式优先。再新增 P572a–b：带多个项目且最新记录是低版本号时，旧实现 **61 通过 / 2 失败**（全局 `2.0.0` 仍压住刚写入的低版本号记录 `0.0.1`），修正后 **63/63**，最终计时运行 5,788 ms。真实记忆库的只读临时快照上，点名当前版、点名版本历史、通用版本历史、显式 `project` 四问的 Top1 都是真实发布记录 `0mxtmqcv`（0.75.0），Node.js 依赖问法仍走普通检索；正式库当时只有这一条带语义版本的项目运维记录，跨项目排序由隔离夹具验证，不将单次快照当全面基准。
>
> **三、范围与限制。** 范围识别只认正式库项目层已知的非全局项目名，并做 ASCII 标识符边界；口语别名、未登记项目名与多个项目的未限定比较仍是启发式。无范围跨项目只按最近记录时间给出全局新近顺序，不等价于每个项目各给一条最新版；真正的项目内结论仍应点名项目或传 `project`。本轮未发版、未重启 DSH，版本仍 0.75.0。
>
> **四、还原。** 起点原件归档在 `D:\备份\20261219-132352-p571-p572-version-scope\originals-head\p571-p572-before.zip`，改前文档/基线/检查脚本副本在同目录 `pre-docs\`。将 `lib/macro/defs/search.js`、`lib/macro/version-recall.js`、`tools/probe-search-versions.mjs` 及同轮回退的文档/基线恢复为起点版本，重跑版本专项即可；不涉及正式记忆或数据库迁移。

> **发版后维护（2026-12-19，未发版）** · 口语版本演进与真实发布记录补充（P570）
>
> **一、病与改法。** P569 能回答“当前正式版是哪个”，但“历代版本更迭”“一路升级都加了啥”等演进问法仍可能被改写成通用版本词，在真实大库中被大量排查笔记淹没。现在 `lib/macro/version-recall.js` 用“发布过程／时间演进／变化读数”的组合语义识别这类问法；依赖、安装、兼容等技术属性仍退出专用路由。`lib/macro/defs/search.js` 在首次检索、可选分解及预算后，如果版本史结果没有足够发布条目，只读补充本工作区项目层中活跃的运维记录，并按语义版本排序；真正的发布记录优先于仅顺带提及版本的项目概览。补充只在调用者未限定其他层、状态、项目、时间窗、文档或回溯时生效，也遵守 hidden；补充不可用或失败时保留原结果。直接读取局部记录，没有新增工具、schema、模型、vendor 改动、网络调用或第二次全文检索。
>
> **二、判据与真实库。** 先以报告外的自然改写、英文表达、十类技术/泛变化反例检验组合规则：旧实现 **40 通过 / 9 失败**，修正后新增真实数据库直接读取、显式层与 hidden 的回归，`tools/probe-search-versions.mjs` **54/54**。真实记忆库的只读临时快照首次暴露词面富集夹具没有覆盖的候选缺失；最终快照副本上“历代版本更迭”Top1 是真实发布记录 `0mxtmqcv`，“历代版本依赖哪个运行时？”仍走普通候选。相邻 16 支 **1,505 条**全过，全仓 **220 支 / 基线合计 9,650 / 对外含根验证 9,651**，版本仍 **0.75.0**。
>
> **三、范围与限制。** 这是确定性、保守的版本史入口；它按发布记录中承认的语义版本排序，不把普通笔记里的数字或猜测拼成编年史，也不宣称覆盖所有口语或已经实现跨对话语义去重。真实库只验证了上述一正一反两问，未将单次快照当作全面基准；迁移、历史旧状态及其它盲测项仍按证据另办。
>
> **四、还原。** 改前源码/探针原件备份在 `D:\备份\20261219-123500-p570-version-evolution\`，提交前文档原件在 `D:\备份\20261219-125300-p570-docs\`，实装差异旧件另存 `D:\备份\20261219-125600-p570-sync\`。还原相应源码、探针和文档后重跑版本专项；正式记忆与证据不改，实装加载由主人自行重启 DSH。

> **发版后维护（2026-12-19，未发版）** · 当前正式版的自然问法（P569）
>
> **一、病与改法。** P567 能识别裸版本号和一部分版本史问法，但“现在最新正式版是哪个”没有显式版本号，容易被当成普通关键词检索；反过来也不能把所有带“版本”的句子都导向发布记录，否则依赖、兼容、安装包等问题会被路由走。现在在 `lib/macro/version-recall.js` 区分“当前发布状态”和“技术属性”：前者补查项目发布记录并按语义版本取最新，后者保持普通检索；明确的版本史优先于当前状态，且这两种版本计划默认只走本地确定性排序，显式 `expand` 仍可扩散。没有新增模型、工具、schema 或网络调用。
>
> **二、判据与读数。** `tools/probe-search-versions.mjs` 旧实现真实红测 **18 通过 / 10 失败**，修后 **28/28**，覆盖中英文当前发布问法、四条技术属性反例、默认不扩散、显式扩散、显式层与项目过滤。全量真实记忆的只读临时副本上，三种中文自然问法与一种英文问法都把最新正式发布记录 `0mxtmqcv` 排第一，Node.js 依赖问法仍走普通候选；没有写正式库或调用在线模型。相邻 12 支全过，全仓 **220 支 / 基线合计 9,624 / 对外含根验证 9,625**，版本仍 **0.75.0**。
>
> **三、范围与限制。** 这是版本类问法的定向改进，不宣称把所有日常口语都变成结构化查询，也没有改语义去重、历史旧状态或后台自动巩固。快照验证只核对了列出的五个问法，不把它当作完整检索基准；真实库副本与进程隔离操作，结束后由测试脚本清理临时副本。
>
> **四、还原。** 本轮未发版；改前 tracked 原件与实装差异旧件分别备份到 `D:\备份\20261219-121800-p569-pre-delivery\`、`D:\备份\20261219-122000-p569-sync\`。还原对应源码、探针与文档后重跑版本专项即可，正式记忆和证据不改动；实装加载由主人自行重启 DSH。

> **发版后维护（2026-12-19，未发版）** · 按只读盲测修正版本线、版本检索与结果卫生（P566–P568）
>
> **一、病与改法。** 项目画像把 after 分支命中的完整版本按三段数字读取，稳定输出 `NaN.NaN.NaN`，现在统一三捕获并保留语义号排序。发布记录在 `project` 层，普通混合检索不查该层，口语问“上一版到这一版修了什么”也进不了版本召回；现在显式版本或版本史查询词在原有层之外补查 `project`，用原渲染器把请求版本、发布记录靠前，其余发布记录按版本号降序；版本查询默认只走本地确定性排序，避免星图独有项插队，显式 `expand` 仍扩散。结果卫生方面，过期命中原先只在星图融合分支交过期清单，预算截断重排标签还沿用原 `content_max`；现在本地与预算后的命中都稳定排后且不删除，全过期如实说明，标注使用实际截断长度。
>
> **二、判据与读数。** P566 的 after 分支旧实现真实红测 4 条失败，修后 project 专项 **273/273**。P567 的 `tools/probe-search-versions.mjs` 先在旧实现得到 4 通过 / 11 失败，修后已到 **17/17**：覆盖精确版本、英文版本问句、口语版本史、降序、无版本线索不扩层与项目过滤，并验证版本查询默认不扩散、显式扩散和非版本查询仍保留原行为。P568 的 `tools/probe-search-hygiene.mjs` **7/7**，核对过期不删除与先后、预算后标签为实际字数且多行仍保留、全部过期文案、逐字重复写入复用原 ID。相邻 19 支 **1,586 条**全过，全仓 **220 支 / 基线合计 9,613 / 对外含根验证 9,614**；工具 schema、vendor 与版本号 0.75.0 不变。
>
> **三、范围与限制。** 这是针对单会话盲测暴露问题的局部改进，没有新增模型或重做召回算法。自动巩固生成的摘要可能复述旧正文，逐字重复写入由上游复用 ID；本次只核对这些既有行为，不宣称解决了语义重复或全量旧快照占位。版本检索的专项使用真实本地引擎，默认扩散开关与接线已核验，未宣称完成带真实星图节点的端到端基准。
>
> **四、还原。** 改前 tracked 原件在 `D:\备份\20261219-114800-p566-p568-pre-delivery\`，两实装树差异旧件在同步前备份到 `D:\备份\20261219-115000-p568-sync\`；回退源码与探针即可，不改写任何正式记忆或删证据。实装后由主人自行重启 DSH。

> **发版后维护（2026-12-19，未发版）** · 日常记忆由 AI 判断，停用默认规则采集（P565）
>
> **一、病与改法。** 日常聊天是否值得记，本来由 AI 结合上下文判断并用正式记忆工具写入；P560 却把默认入口做成了固定关键词筛选与人工审核，普通聊天与非典型表达根本进不去，偏离了实际工作方式。现在把 `experienceInbox` 默认值改为 `off`，采集器对未配置也按关闭处理，只保留显式 `on`/`true` 的实验入口；不新增默认写入、模型调用、后台任务或 UI。
>
> **二、判据与读数。** `tools/probe-experience-inbox.mjs` 将旧 P560y 改为 P565a 并新增 P565b：旧默认实现 **28 通过 / 2 失败**，未配置时仍采集高价值句子；修复后 **30/30**，默认配置与缺省值均零文件，显式开启的既有功能仍有正对照。相邻 9 支 **1,051 条**全过，根验证与工具预算通过；全仓 **218 支 / 基线合计 9,585 / 对外含根验证 9,586**。工具面与 vendor 未改，版本仍 0.75.0。
>
> **三、不变量。** 正式记忆仍由 AI 判断后用现有 `memory_*` 工具写入，普通聊天里的偏好、事实与经验都可以是候选，不靠关键词定生死。未动历史收件箱数据、正式记忆或证据等级；显式 opt-in 的既有功能仅作为实验保留，不是默认工作流，也不要求主人审核。
>
> **四、还原。** 改前副本在 `D:\备份\20261219-105333-p565-inclusive-inbox\`；同步前另在 `D:\备份\20261219-105600-p565-sync\` 保留两实装树旧件。还原默认值相关源码与文档即可恢复旧默认；无需回滚任何记忆或收件箱文件。实装更新后由主人自行重启。

> **发版后维护（2026-12-19，未发版）** · 专题页列表不再扫描整库记忆（P564）
>
> **一、病与改法。** `listProjectPages` 只返回专题目录、版本与争点计数，注释也明确短索引不做来源核验，却在读完旁表后无条件构造完整 `memoryIndex`，逐层读取七层记忆并查询证据旁表，最后丢弃索引。现在删除这条无用读取；`readProjectPage`、`saveProjectPage` 的引证指纹与证据等级核验仍走原索引，不改记忆、证据、摘要或隐藏规则。
>
> **二、判据与读数。** `tools/probe-project-pages.mjs` 新增 P564a，用真实缓存数据库记录 `list` 与 SQL 调用。旧实现除两条表存在检查与一条目录查询外，还扫描 `project/rules/fact/lesson/topic/user/soul` 七层并查询 `memory_evidence`，实测 **27 通过 / 1 失败**；修复后专项 **28/28**，仅剩两条旁表存在性检查与一条当前修订查询。相邻 8 支 **1,227 条**全过，工具 schema 与整字面量预算未变。全仓 **218 支 / 基线合计 9,584 / 对外含根 verify 顶层 9,585**。
>
> **三、不变量。** 这是列表多余读取的修复，不是缓存层重构；专题页仍实时读目录与修订，隐藏页面与带不可见引证的页面照旧不列，读取详情仍实时核验陈旧。不修改数据库结构、不迁移、不新增后台任务或工具，版本仍 0.75.0。
>
> **四、还原。** 改前的 `lib/macro/project-briefs.js` 备份在 `D:\备份\20261219-040000-p564-page-list-queries\`，探针与基线可随提交回退；实装旧件另存于同步备份。还原源文件、探针、基线与文档即可，无需改动任何记忆库。实装更新后由主人自行重启。

> **发版后维护（2026-12-19，未发版）** · 候选经验只收明确的反馈、验证结果与决定（P563）
>
> **一、病与改法。** 经验收件箱的分类规则原来没有在同一小句里识别否定结果，也没有区分疑问、请求协助核对或拿不准，因此「还没有测试通过」「回归测试没通过」「回归测试通过了吗」「请帮我看看哪里写错了」甚至「以后都先用临时方案，再观察」都可能被当成明确纠正、已验证修复或长期决定，写进待审台账。现在否定需在同一小句内命中结果词，带问号或无问号的疑问、求助核对、拿不准都不算纠正；否定结果不冒充已通过，试探、暂定、没想好不冒充长期拍板。明确纠正仍优先，用户说「之前说没通过是旧日志，现已复测通过」照样收为纠正。
>
> **二、判据与读数。** `tools/probe-experience-inbox.mjs` 新增 P563a–d：真实真人事件中三条否定结果、三句带或不带问号的疑问/求助/不确定、三种未拍板决定旧实现共误收 **9 条**，修复后不收为候选也不创建台账；五条正对照仍收为正确类型，包括独立复测通过但文档尚未更新的结果。专项 25→**29 条全过**，相邻 **9 支 1,036 条**全过。全仓 **218 支 / 基线合计 9,583 / 对外含根 verify 顶层 9,584**。
>
> **三、不变量。** 这是本地、保守的关键词规则，不调用模型、不联网、不自动写主库；只为高精度收窄入口，复杂或含糊表达宁可等用户明确纠正也不猜。只有新收到的候选受新规则约束，既有收件箱、已接受记忆与人工审核流程不变；仍只有十个工具，无 schema/vendor 改动。
>
> **四、还原。** 改前 `lib/macro/experience-inbox.js` 与 `tools/probe-experience-inbox.mjs` 备份在 `D:\备份\20261219-033540-p563-inbox-classifier\`，两实装树旧件备份在 `D:\备份\20261219-034000-p563-sync\`。还原这两个源文件并回退基线、文档即可撤回分类规则；无需回滚正常记忆或清空收件箱。版本仍 0.75.0，实装更新后由主人自行重启。

> **发版后维护（2026-12-19，未发版）** · 补记不再覆盖原摘要的四槽解析（P562）
>
> **一、病与改法。** `memory_update` 追加补记时用空行分隔段落，但 `lib/macro/slots.js` 的 `slotsOf` 把整篇拼接文本当一份摘要，后面的「所以……」可能替换原记忆的结论，原正文仍保留、槽位却只反映新补记。现在只从第一个空行之前的摘要段提取主体、事件、时间和结论；有补记时后续段落原样保存，首段自身提到「所以」仍照常识别。没有空行的旧写法保持原行为，首段提不出四槽时仍返回无槽位，不猜默认值。不改表、不批量回写旧槽位；已有槽位在下一次正文更新重算时按新口径生成，更新前的存量保持原样。
>
> **二、判据与读数。** `tools/probe-slots.mjs` 新增 P562a/b：首段已有结论，追加第二段含「所以」的复测补记，正文保留两段且原四槽不被覆盖；只留补记一段时仍能独立读出它的结论。旧实现真实红 **39/40**，修后 **40/40**；相邻 10 支 **316 条**全过。全仓 **218 支 / 基线合计 9,579 / 对外含根 verify 顶层 9,580**。
>
> **三、不变量。** 只收紧槽位规则的读取范围，不改记忆正文、版本留底、到期或证据等级，不改 vendor、工具面与预算。槽位是从摘要首段提取的导航提示，不是对全文的再度总结；补记中的新结论需依赖补记全文召回，不靠旧槽位推断。
>
> **四、还原。** 改前 `lib/macro/slots.js` 与 `tools/probe-slots.mjs` 备份在 `D:\备份\20261219-031430-p562-slots\`，文档原件备份在 `D:\备份\20261219-032000-p562-docs\`。还原两个代码文件、回退基线与文档即可撤规则；期间正常写入的记忆及原槽位不需回退或重建。版本仍 0.75.0，实装更新后由主人自行重启。

> **发版后维护（2026-12-19，未发版）** · 可引证、可回滚、保留分歧的项目专题摘要（P561）
>
> **一、病与改法。** 自动抽取摘要会翻旧版本、丢分歧，也难验证它引用的记忆如今是否还成立；只有列表式主题索引又讲不清项目决定及理由。现在新增本地 `lib/macro/project-briefs.js`，以人工保存的结构化摘要为专题页：每条主张都列真实记忆引证，不复制或改写原记忆；读回按来源当前可见性、存活状态、正文指纹与证据等级逐条重验，标出仍适用、已变更、已陈旧或当前证据等级，并保留人工原判断。同一主题可同时保存相对或不同立场，不强迫合成单一结论；每次保存追加不可变版本，`expectedRev` 不一致整页拒绝覆盖；回滚只把指定旧版另存为新版本并写明理由。已有 `memory_project` 画像在空间够时附短入口，不挤掉明细，仍不增加第 11 个工具。
>
> **二、判据与读数。** 新 `tools/probe-project-pages.mjs` **27 条**，覆盖引证与输入校验、分歧共存、并发冲突、原记忆未被改写、来源更新后重验、回滚与历史、可见性、CLI 及项目画像预算。模块缺失的首轮是预期红；最终又用真红证补了两个缺陷：早期版本引用不可见记忆、当前版已只引用公开来源时，历史仍吐出旧标题与修改理由，现按每版引证逐版过滤（不可见只留版本占位，全量读者仍能追查）；CLI 一度把并发旗标写成驼峰，被参数面检查抓出，统一为 `--expected-rev` 并加真实更新与旧旗标重放测试。专项 **27/27**，相邻 17 支 **1,488 条**全过（含本支）。全仓 **218 支 / 基线合计 9,577 / 对外含根 verify 顶层 9,578**。
>
> **三、不变量。** 仍只有十个 `memory_*` 工具，不改 vendor、既有七层表或工具字面量。专题是同一 `memory.db` 的新旁表，只由明确保存动作写入；普通读回不建库不补表，旧库无旁表照常工作。人工策展摘要是带来源的说明，不是已认证事实；来源变更不会悄悄改正文或替人批准新结论。隐藏或缺失引证不进入索引或回执，连旧版标题、理由也按该版引证过滤。不调用模型、不联网、不自动整理或发版。
>
> **四、还原。** 原 tracked 代码从改前提交 `55662ddc` 提取到 `D:\备份\20261219-025900-p561-backup\originals\`；同步前两实装树的旧文件备份在同目录 `real\` 与 `installed\`，回执记哈希。定向还原生产文件并移除本轮新增两源码文件即可撤功能；已保存专题与正式记忆不会因回退自动删除。收件箱里尚未审完的短摘录与已保存专题不会因代码回退自动删除，回退前可先导出。

> **发版后维护（2026-12-19，未发版）** · 有界候选经验收件箱，由人决定是否入正式记忆（P560）
>
> **一、病与改法。** 会话里真正有价值的经验往往一瞬间就过去，全部保存又会把普通闲聊、工具噪声、密钥与模型自己的注入写成新知识。现在新增本地候选收件箱：只旁听真人 `user/message`，忽略 assistant、插件注入、子代理与非文本内容；规则只收明确纠正、长期决定及明确已通过验证的结果，提问、猜测与噪声不落盘。摘录取至多 240 字并强制用现有密钥规则遮盖，按去标点指纹去重；每工作区最多 16 条待审、总计 48 条，待审不被新候选驱逐，满了一律保留原候选并告知。坏台账不覆盖；只有事件引用与候选状态，不存整段会话或工作区记忆库。审核使用 `macro-memory inbox list|accept|reject`：接受要由人补齐正文、项目与关键词，先走正式 `memory_remember`，默认是待证候选、附审核依据，正文写成功才结案；拒绝只结案不改记忆。默认采集开，显式 `experienceInbox:"off"` 可关；不自动采用、不调用模型、不外发。
>
> **二、判据与读数。** 新增 `tools/probe-experience-inbox.mjs` 共 25 条，覆盖规则正反例、关闭与过滤、脱敏截断、去重、容量、坏文件、只读列表、真实 CLI 接受/重放/拒绝与拒绝理由脱敏。模块缺失的首轮是预期红；初版 17/6 红的 CLI 项是接入口前的等待项，随后定位并修正了回执 ID 解析和两处夹具假设；审阅时补拒绝理由脱敏，先得到 **24 通过 / 1 失败**，修后 **25/25**。宿主与配置相邻检查还发现 P559 新字段已让实际 schema 达 20,896 B / 30,060 B，旧验收上限与市场值仍钉 19,764 / 29,998；已同步实际值并把 `probe-host` 的预算断言改到 21,100 B，**30/30** 通过。全仓 **217 支 / 基线合计 9,550 / 对外含根 verify 顶层 9,551**。
>
> **三、不变量。** 仍是十个 `memory_*` 工具，工具 schema 与 vendor 字面量不变；主记忆仍只有一个真相，收件箱不直写 SQLite，不自动信任新工作区。采集失败不影响宿主；普通对话和关闭后的消息不产文件。审核接受保留真实记忆 ID，重复接受不重写；拒绝或写入失败都没有正式记忆。收件箱是候选短摘录，不是完整聊天备份或已认证知识；本地脱敏不等于已做全量隐私审查，接受前仍由人确认正文。
>
> **四、还原。** P560 改前原本代码从干净提交 `df6006e2` 提取到 `D:\备份\20261219-024000-p560-precommit-originals\`（九份 tracked 原件的 SHA-256 已核对）。仅撤 P560 可定向恢复这些 tracked 文件并移除本功能新增的两个源码文件；已有记忆不需删除。同步前的两实装树旧文件另在 `D:\备份\20261219-024800-p560-sync\`，回退说明以回执为准。候选台账由新模块首次产生，仅删除台账会丢失未审线索，不自动删除。

> **发版后维护（2026-12-19，未发版）** · 给记忆记证据等级、依据与失效边界（P559）
>
> **一、病与改法。** 我们把“读到了几条、注入多少次”和“这条到底有多可信”混在了一起：新生成的教训与用户直接确认的事实走同一种写法，读回时也一样确定；已有正文指纹只能查正文被没被绕过工具改动，不能表达谁说的、核验到什么程度、依据是什么。现在新增 `lib/macro/assurance.js`（SQLite 旁表 `memory_evidence`、`memory_evidence_log`），`memory_remember` / `memory_update` 可带 `evidence_level` 与 `evidence_ref`：新 fact 默认 `reported`、新 lesson 默认 `candidate`，用户 `corrected:true` 纠正的新教训记 `verified` 并说明依据；标 `verified` / `disputed` 必须有依据。纯证据更新走旁路，不改正文与 `updated_at`；改正文却没给新等级时自动回到默认并警告，只改关键词等元数据则保留。`memory_read` 显示等级、依据与当前正文指纹，依据过期时不再作证。覆盖导入同 id 清除旧证据与日志，旧库读取不建表。不接模型、不联网、不自动改规则；等级是来源声明，不是事实认证。依据与错误摘要都按 Unicode 码点截断，不让长依据里的表情或生僻字被截成半个。
>
> **二、判据与读数。** 新 `tools/probe-assurance.mjs` 用真实宿主工具和隔离临时库。首次有效红测旧实现 **1/18**（17 失败）：忽略证据参数、不记等级、纯元数据更新误报无字段可写；生产首版后 17/18，仅拒绝文案与判据用词不一致，统一后 18/18。再补三项：覆盖导入清旧证据、`corrected:true` 自动核验、旧库无旁表只读不补建，最终 **21/21**。相邻 13 支（锚点、到期、更新、版本、导出、存储边界、只读、体积、工具账、core 等）**503 条**全部通过，与本支合计 524 条；整字面量仍通过 179,000 B 预算。本支基线 21，全仓 **216 支 / 基线合计 9,525 / 对外含根 verify 顶层 9,526**。首次推送后的 Ubuntu 全量检查还抓出两处局部回归没点到的旧守卫：`param-audit` 要求四个新参数有明确出处，`probe-clip` 禁止在模板字符串里按 UTF-16 码元截断。已在参数来源表登记 remember/update 的证据参数，把依据与错误摘要统一走 `clipText`；两个原守卫分别 ALL PASS 与 16/16，证据专项复跑 21/21，原先三项远端检查已通过。
>
> **三、不变量。** 仍只有十个 `memory_*` 工具；主写路径仍是 meow SQLite，旁表不修改 vendor 的七层主表。证据只绑定当前正文，不改写原话锚点，不自动升级、不把声明当认证；缺依据拒绝发生在开库写入之前。元数据更新保留等级，正文重写、合并改写或恢复后旧核验失效；读不到旁表时只显示正文，不因展示而建库迁移。旧正文留底、到期快照、可见性、检索排序和注入预算不变。
>
> **四、还原。** 改前备份 `D:\备份\20261219-011938-p559-evidence-trust\`（原 remember/update/read/portability 定义、check-all、基线与清单）。还原生产代码会让新证据旁表不再被写入或展示，但正文、旁表中已写记录与原库不被还原动作自动删除；若要回到无旁表的旧库，需另按备份与数据保全流程处理。探针与旧红证日志 `E:\Temp\p559-red2.log` 可复测。

> **发版后维护（2026-12-19，未发版）** · 合并覆盖留底也必须说明旧到期快照是否保存（P558）
>
> **一、病与改法。** `memory_remember` 把相近长文合并成较短版本并允许 `overwrite:true` 时，走 vendor 的 `applyMerge` → `saveRevisionRow`，与 `memory_update` 是两条不同的留底路径。后者已能回报到期快照失败，前者仍把 `snapshotRevisionExpiry` 的异常吞掉，只返回留底数量；于是旧到期快照没有保存时，回执仍只说「旧正文留底了」，新正文与新到期却已生效。现在快照函数返回失败原因，`saveRevisionRow` 连同留存数量返回给 `applyMerge`；正文确已留底但快照失败时，合并回执追加警示，说明 `restore` 只退正文、当前到期保持恢复前的值，要退回旧到期需另给 `expires_hint`。正常留底、正文未留底、关键词并集、归属与重要性规则都保留。
>
> **二、判据与读数。** `tools/probe-expiry.mjs` 新增 P558a/b，在隔离库里用按记忆 ID 匹配的触发器阻断快照，真实执行相近长文合并、到期从 2026-12-28 改到 2027-01-15，再恢复旧正文。旧码 **115 PASS / 1 FAIL**：旧正文已保存在 `memory_revisions`、但到期旁表没有对应行，回执却只承诺正文能退；P558b 证实旧版恢复正文时保持新到期并说明没有快照。修后 **116/116 PASS**，正常合并快照 P406 回归保持通过。相邻合并、过期/仅到期、旧版恢复、版本轮转、留底警示、私密更新、更新闸、融合与体积 10 支 **1,134 条**全过。本支基线 114→116，全仓 **215 支 / 基线合计 9,504 / 对外含根 verify 顶层 9,505**。
>
> **三、不变量。** 不更改合并相似度、关键词并集、归属不搬、正文留底与到期恢复语义；快照写失败仍不阻挡合并，但必须对用户如实披露这个缺口。`saveRevisionRow` 是合并路径的唯一调用者，结构化返回仅在该路径消费；工具参数、schema、到期表和正常存储不变。
>
> **四、还原。** 改前备份 `D:\备份\20261219-011100-p558-merge-expiry-warning\`（旧 vendor 实现、到期探针、宏更新定义、基线与清单）。仅还原 vendor 会恢复吞异常并让 P558a 判红；保留探针可复测，已写入的正文与到期不因还原提示而回滚。

> **发版后维护（2026-12-19，未发版）** · 到期快照失败时如实说明回滚只退正文（P557）
>
> **一、病与改法。** `memory_update` 改一条带到期提醒的记忆时，先保存旧正文，再单独尝试保存旧版的到期快照。两次写入并不原子：快照这次可能失败，而旧正文已经留底、新正文也已写入。旧实现只检查正文留底与旧版本轮转，忽略了 `saveRevision` 返回的 `expirySnapshotFailed`，于是回执只说「改之前那一版留底了」。随后 `restore` 虽能退回旧正文，却会说明这一版没有到期快照，到期提醒保持恢复前的值；读者可能直到回滚时才发现旧到期没有一起留底。现在正文留底成功而到期快照失败时，回执同时说明失败原因、`restore` 只退正文，以及要退回旧到期需另给 `expires_hint`。该警示可与轮转清理失败并存，正文真正没留底时不会误报成功；底层两次写入、恢复语义与存储结构保持原样。
>
> **二、判据与读数。** 扩展 `tools/probe-expiry.mjs` 的 P557a/b，用真实引擎把到期从 2026-12-28 改到 2027-01-15，并只在测试库用触发器阻断到期快照写入。旧码 **113 PASS / 1 FAIL**：P557a 收到正常留底回执却没有到期快照失败警示；P557b 为已有行为正对照，正文能恢复且如实说明到期保持不动。修后 **114/114 PASS**，正常到期留底和恢复仍通过。相邻到期、仅到期、他人拒绝的更新、可见范围、留底警告、轮转清理与工具体积共 7 支 **213 条**全过。本支基线 112→114，全仓 **215 支 / 基线合计 9,502 / 对外含根 verify 顶层 9,503**。
>
> **三、不变量。** 正文更新、历史快照与到期恢复语义不变；正文没留底、轮转失败、旧版本来就没有快照的回执各自保留；只有正文已成功留底且回报到期快照失败时新增警示。未改 vendor、schema、工具参数或正常存储路径。
>
> **四、还原。** 改前备份 `D:\备份\20261219-004732-p557-expiry-snapshot-warning\`（更新定义与到期探针）。只还原生产定义会恢复缺少警示的旧回执并使 P557a 判红；保留探针可复测，底层数据不因还原说明文字而变。

> **发版后维护（2026-12-19，未发版）** · 预计算缓存的读取探测不为空工作区建库（P556）
>
> **一、问题与改法。** 开启 `precomputed: "on"` 后，显式本地检索先取 dream 水位，旧 `lib/macro/precomputed.js` 直接调用 `Meow.getDb`，在空工作区先建 `.dsh-meow/memory.db` 及 WAL/SHM，再返回原生零条回执；校验旧缓存、命中阈值后核对写入时也有普通开库入口。现在取水位、校验旧记录、写入前核对命中三处统一用 `Meow.readDb(...).db`：已有库仍正常读，缺库只读内存同结构空库，缓存不成立时不落正文。缓存开关、阈值、有效期、配置指纹及 JSON 格式不变；显式开启后使用全局缓存计数仍属设计行为，本次要求是不为读路径建工作区记忆库。
>
> **二、判据与读数。** 扩展 `tools/probe-readonly-no-create.mjs` 并开启预计算。旧码 **16 PASS / 3 FAIL**：真实引擎空工作区检索、旧记录有效性校验、缺失库的缓存落盘核对各留下数据库三件套；修后 **19/19 PASS**，保留原回执且没有工作区文件。相邻预计算、列表、到期、仅到期、星图聚焦、融合及只读专项共 7 支 1,150 条全过。本支基线 16→19，全仓 **215 支 / 基线合计 9,500 / 对外含根 verify 顶层 9,501**。
>
> **三、不变量。** 已有库的预计算命中、失效、更新后重查、阈值与配置隔离保持；缺库不返回缓存或写记忆库，也不改底层 schema、vendor、其他工具。普通 `getDb` 写路径未动。
>
> **四、还原。** 改前备份 `D:\备份\20261219-002000-p556-precomputed-readonly\`（旧预计算模块与专项探针）。只还原生产过程会恢复建库副作用并使 P556a–c 判红；保留修订探针可复测。

> **发版后维护（2026-12-18，未发版）** · 邻域注入不为短 ID 索引在空工作区建库（P555）
> **一、病与改法。** `lib/macro/neighbor.js` 的被动邻域注入在较长用户消息上取得星图回执后，会无条件调用 `Meow.getDb` 生成短 ID 索引，即使星图没有任何可注入邻居、消息最终保持原样。这个读辅助入口会建立目录和 SQLite 库、开启 WAL 并建表，于是空工作区仅聊天就留下 `.dsh-meow/memory.db`、`-wal`、`-shm`。现在索引改用 P553 的 `Meow.readDb`：已有库仍读原持久库，缺失库使用内存同结构空库，不创建任何数据库文件。既有的 `dream-debug.log` 诊断行、强度过滤、注入预算与会话去重不是本次改动对象；已有库的命中及计数语义不变。
> **二、判据与读数。** 隔离脚本以真实 `createNeighborInjector` 决策收到零条邻居回执，旧码确实创建数据库三件套。扩展 `tools/probe-readonly-no-create.mjs` 的 P555a/b：旧码 **15 PASS / 1 FAIL**，空工作区留下数据库与旁文件；修后 **16/16 PASS**，只保留带 `reason=empty` 的原诊断日志，没有 `memory.db`、WAL 或 SHM，原有消息不变；已有库仍读出真实节点并附上注入消息。相邻邻域、现状注入、过滤闸、星图聚焦、存储边界、核心等共 8 支 456 条全部通过；工具字面量预算仍为 179,000 B 并通过。该支基线 14→16；全仓 **215 支 / 9,498 条断言**（基线合计 9,497，根 verify 顶层另计 1）。
> **三、不变量。** 不改注入文本、强度门槛、已见去重、错边账、日志格式、数据库结构、权限或工具参数。空工作区不因查邻居而生成记忆库；已有库照常索引与注入。不将诊断日志误作数据库旁文件，也不关闭原有失败降级。
> **四、还原。** 改前备份 `D:\备份\20261219-011000-p555-neighbor-readonly\`（邻域模块与专项探针）。只还原生产过程会恢复建库副作用并使 P555a 判红；可保留修订探针复测。

> **发版后维护（2026-12-18，未发版）** · 只读星图面板不在空工作区建库，坏库仍会如实报警（P554）
> **一、病与改法。** `memory_admin` 的 `stats`、`hygiene`、`sources` 是只读面板。为判断现库是否损坏，它们曾无条件调用会初始化存储的 `Meow.getDb`，随后才把坏库错误转成提示。所以空工作区只问一次星图概况、记忆体检或来源，就会留下 `.dsh-meow/memory.db`、`-wal`、`-shm`，星图给出的却还是正常空态。现在路径先过已有护栏；只有库文件存在时，才通过 `withReadOnly` 只读打开并查询，不调用写入入口。文件头错误与 SQLite 损坏仍作为前置提示；库不存在就保持不存在，让星图适配器以自己的只读方式回答。已有库的面板读数不变，没有新增 schema、配置或写入路径。
> **二、判据与读数。** 扩展 `tools/probe-readonly-no-create.mjs`，在旧码上实测 **11 PASS / 3 FAIL**：三个空工作区的只读面板均留下数据库和旁文件。修后 **14/14 PASS**，同一批空工作区无任何文件；伪库夹具仍显示「记忆库打不开」且字节不变；已有库的三面板正常返回，文件大小与修改时间前后相同。相邻 11 支（只读专项、坏库、审计、星图、体检、核心、面板、存储边界等）全部通过，实测合计 438 条，其中本支 14 条。全仓 **215 支 / 9,496 条断言**（基线合计 9,495，根 verify 顶层另计 1）。
> **三、不变量。** 工作区信任、可见范围、星图报告口径、真正坏库的前置告警不变；空库只读面板不建目录、库、旁文件或会话记录，已有库仍只有原存储真相。不改变工具参数或 schema，也不把无法读取误写成健康空库。
> **四、还原。** 改前备份 `D:\备份\20261218-232400-p554-admin-readonly\`（管理工具定义与专项探针）。只还原生产定义会恢复三个读面板建库，并使新增的 P554 判据变红。

> **发版后维护（2026-12-18，未发版）** · 只读的记忆查询不在空工作区偷偷建库（P553）
> **一、病与改法。** 查询本应只读，却在读不存在的库时调用会建目录、建表并开启 WAL 的 `Meow.getDb`。真实引擎在空工作区执行带项目的搜索、按 ID 相似、读或星图聚焦，会留下 `.dsh-meow/memory.db`、`-wal`、`-shm`，执行带会话时还写项目查询记录；宿主直接调用读工具也一样。现在底层 `readDb` 先检查存储路径，已有库仍返回原数据库并标记持久库，缺失库则在内存中构造同结构空库，不创建目录、文件或会话记录。搜索、相似、读取和星图聚焦都走这一入口；融合层生成短 ID、收集星图过滤依据与列出记忆的辅助读取也先检查是否存在，仍保留原生空态与提示。已有库的搜索、阅读计数、最近访问时间与会话跟踪不变。
> **二、判据与读数。** 新增 `tools/probe-readonly-no-create.mjs`，以真实引擎与隔离目录核对九项：修前检查时 **3 PASS / 5 FAIL**，空工作区的普通搜索、相似、读取、星图与宿主直调均留下实际数据库文件；补查时列表模式也复现建库。修后 **9/9 PASS**，空工作区各查询保留原生文案且目录没有新文件；已有库的写入、搜索命中计数、阅读计数与会话跟踪正对照照旧通过。相邻回归暴露 `tools/probe-graphfilter.mjs` 的 G6 旧夹具依赖辅助函数先建空库才返回「本地库查不到」；已改为明确检查「本地库还没建」且没有创建数据库，仍只给本地结果、不贴未经本地核对的星图原文。最终相邻 12 支 1,337 条全部通过。全仓 **215 支 / 9,491 条断言**（基线合计 9,490，verify 顶层另计 1）。
> **三、不变量。** 已有数据库、权限与可见范围、搜索排序和原生空态、正常会话当前项目与查询跟踪保持原样；新工作区只读查询不留下磁盘或会话文件。不改变工具 schema 或记忆格式，不关闭安全检查，不把零条结果算作已写入或已读一次。
> **四、还原。** 改前备份 `D:\备份\20261218-223800-p553-readonly-query\`（vendor 入口、搜索/列表定义、测试清单、基线与相关探针）。只还原生产方式会恢复空工作区建库并使专项判红；旧 G6 夹具依赖该副作用，保留修订后的探针可复测。

> **发版后维护（2026-12-18，未发版）** · 查看空工作区的项目全景与文档不建库（P552）
> **一、病与改法。** `memory_project` 的项目全景和文档视图直接调用会建库、设置 WAL、迁移表结构的 `Meow.getDb`。即使工作区从未写过记忆，查看普通项目也会写出 `.dsh-meow/memory.db` 及旁文件，带会话的执行还留下项目查询跟踪文件；指定 `group:"docs"` 或未知项目同样如此。现在融合层与底层工具在库不存在时直接返回原生空态或文档说明，不创建目录、数据库、旁文件或会话记录；底层直接执行也走同一只读分支。已有库仍按原预算和可见范围返回项目分层、文档标题与状态，正常项目查询跟踪和会话当前项目记录保持原样。路径先过已有的符号链接护栏，不因空库判断绕过安全检查。
> **二、判据与读数。** 修前隔离工作区的真实引擎复现中，普通项目查询生成了 `memory.db`、`-wal`、`-shm` 和会话跟踪文件，文档视图也仅因查询而建库。修后新增 `tools/probe-project-readonly.mjs`：用真实引擎在隔离工作区核对普通全景、全局组、文档预算提示、宿主直接调用工具的形状、已有库的正文与文档读取、查询前后记忆身份清单不变，以及项目查询跟踪与当前项目的正对照，**10/10 PASS**。该支登记后全仓 **214 支 / 9,482 条断言**（基线合计 9,481，verify 顶层另计 1）。相邻项目全景、项目范围、别名、存储边界、工具面与体积共 7 支 358 条全部通过。
> **三、不变量。** 空态措辞、可见范围说明、项目分层与预算、文档视图、已有库的查询跟踪和会话当前项目均不改语义；不改变工具名或参数，不新增数据库或持久格式。新工作区只读查询没有磁盘副作用，已有数据库仍只有原来的唯一真相。
> **四、还原。** 改前备份 `D:\备份\20261218-220500-p552-project-readonly\`（vendor 入口、项目工具定义、探针与测试清单）。只还原生产方式会恢复只读查询建库并使专项判红；保留新探针即可复测。

> **发版后维护（2026-12-18，未发版）** · 只读审计遇到待补欠账也不得建库或迁移（P551）
> **一、病与改法。** `memory_audit` 声明只读，但 `linkFindings` 仅在待补队列为空时跳过开库。队列只要有一条本工作区的旧欠账，就调用 `Meow.getDb` 核对节点是否可见；该入口会建立记忆目录和 SQLite 库、设置 WAL、建表，遇到旧库还可能升级结构。于是一次只读诊断便能在原本没有库的工作区新建 `.dsh-meow/memory.db` 及旁文件，在已有空存储目录里也造出整套库文件。现在非空队列同样只读：仅对已存在的库使用只读查询，按原有层级与完整 ID／短前缀口径核对当前队列，库不存在、无法打开或某层缺失都按不可见处理；不再从审计路径调用会写入的取库入口。
> **二、判据与读数。** `tools/probe-audit.mjs` 新增 P551a–d，用真实统一工具在带待补旧账的隔离工作区核对目录、文件清单与回执。修前 **116 PASS / 2 FAIL**：新目录被建出 `.dsh-meow/memory.db`；已有空库目录且只有一个哨兵文件的地方多出 `memory.db`、`memory.db-wal`、`memory.db-shm`。修后 **120/120 PASS**，两处都不新建、不改动哨兵、回执不列不可见的待补 ID；原有本区可见欠账仍被正确点出，别的库仍只报数，队列文件保持原字节。该支基线 116→120；全仓 **213 支 / 9,472 条断言**（基线合计 9,471，verify 顶层另计 1）。相邻 audit-hidden、project-alias、fusion、dream-panel 共 4 支 910 条全部通过。
> **三、不变量。** 不改变持久格式、待补队列、锁或清理逻辑；不新增自动修正。普通已有库的本区待见欠账与隐私规则照旧，库不可读时宁可当作不可见，不把「查不成」当作已清账，也不从审计回执泄露 ID。
> **四、还原。** 改前备份 `D:\备份\20261218-214200-p551-audit-readonly\`（`audit.js`、`probe-audit.mjs`）；只还原生产方式会重新让非空队列触发建库或迁移并使 P551 判红，保留新探针即可复测。

> **发版后维护（2026-12-18，未发版）** · 宿主直接调用的统一工具不得绕过记忆库存储边界（P550）
> **一、病与改法。** 引擎调用会在进入工具前检查记忆库路径，但 DSH 注册和直接执行的是融合层装配后的工具。`memory_audit` 的密钥扫描、模式分析和 `memory_admin` 的额度榜各自直接打开 SQLite；当工作区 `.dsh-meow` 是通向外部库的目录联接时，宿主直接调用会绕过引擎预检，返回外部的条目 ID、密钥类别、行为模式或标题。现在统一工具的最终执行入口先对调用工作区做同一路径检查，经链接访问时整项拒绝，仍保留底层错误兜底；`memory_admin` 的 `inject_budget` 继续走自己已有的专用护栏和明确回执，不丢原有诊断。普通工作区照常运行。
> **二、判据与读数。** `tools/probe-storage-boundary.mjs` 新增 P550a–d：真实生成统一工具，以宿主直接执行方式调用联接库上的密钥扫描、模式扫描与额度榜，另在普通库留正对照。修前 **11 PASS / 3 FAIL**：三项读出外部结果或额度榜首；修后 **14/14 PASS**，联接库全部被拒，普通库仍能检出合成的确认形态密钥、行为模式及额度榜首。该支基线 10→14，全仓 **213 支 / 9,468 条断言**（基线合计 9,467，verify 顶层另计 1）。同轮 storage-boundary、audit、audit-hidden、spend、leverage、budget、inject-budget、project-alias、fusion、core 共 10 支 1,308 条全部通过。
> **三、不变量。** 数据库结构、权限规则、正常审计读数和额度榜口径保持原样；不关闭任何安全检查，不改变普通工作区的信任或命令行为。拒绝时没有打开或扫描外部库，也不修改其记录、计数或文件。
> **四、还原。** 改前备份 `D:\备份\20261218-212500-p550-direct-storage-guard\`（`tools.js`、`probe-storage-boundary.mjs`）。只还原生产文件会重新打开宿主直调旁路并令 P550 判红；保留新探针可复测。

> **发版后维护（2026-12-18，未发版）** · 只读记忆聚焦卡不再冲刷待办或增加阅读次数（P549）
> **一、病与改法。** `memory_graph` 声明只读、不改库、不改图，但卡片读取正文前调用了 `flow.flushLinks(exec)`，会补连或摘掉待补账；借用的 `memory_read` 还会记录一次阅读并更新最近访问时间。用户只是看一眼聚焦卡，待办与「没人读」体检使用的数据便被改写。现在聚焦通路不再冲刷关系队列，只读内部读取凭证让这条通路跳过访问记账；普通 `memory_read` 照旧计数，卡片正文、来源附注、过滤后的邻居、深链与缺图降级保持原样。
> **二、判据与读数。** `tools/probe-graph-focus.mjs` 新增 P549a–c：用真实装配工具和假 flow 观察冲刷；用独立只读 SQLite 句柄核对聚焦前后的 `hit_count`、`read_count`、`last_accessed_at`；随后真实普通读取作正对照。修前 **13 PASS / 2 FAIL**：聚焦触发了 1 次冲刷，阅读次数从 0 变 1，最近访问时间从空值变为实际时间戳；修后 **16/16 PASS**，聚焦不冲刷且三项均不变，普通读取仍让后两项变化。该支基线 13→16，全仓 **213 支 / 9,464 条断言**（基线合计 9,463，verify 顶层另计 1）。相邻 fusion、graph、graph-focus、redact、hygiene、read-history、storage-boundary、graphfilter、mcp、arg-shape、inject-hidden 共 11 支 1,496 条全部通过。
> **三、不变量。** 普通 `memory_read` 的阅读计数、最近访问时间、版本和隐私边界不变；真实邻居、深链、注入字数与星图缺席降级不变。这个内部凭证仅由聚焦卡传入，不新增工具参数、不关闭权限过滤、不改计数口径，也不改待补队列本身。
> **四、还原。** 改前备份 `D:\备份\20261218-205400-p549-graph-readonly\`（`graph.js`、vendor `index.js`、`probe-graph-focus.mjs`）。只还原生产两文件会恢复聚焦触发的队列冲刷与访问计数写入；保留新探针即可复测。

> **发版后维护（2026-12-18，未发版）** · 待补欠账的改指与解析不得复用旧库、旧缓存或把未知当没有（P548）
> **一、病与改法。** `lib/macro/linkflow.js` 的 `idCache` 只按原始查询缓存，甲工作区解析出的完整 ID 会被乙工作区同前缀复用；`resolveKnownId` 与接手查询不现查，完整 ID 直接认作还在，目标消失或恢复后仍吃旧结果，连「未知」也永久写进 `heirCache`。`runFixDebt` 则只在旧目标判为不存在时才查接手者，而 stale 旧条仍可读、总被判活着，真实被取代的欠账一直再等；瞬时回执缺口还可能被误当定论并摘账。现在解析缓存按工作区隔离，查在库与查接手关系都现查；只有真实 `stale` 状态才从正文识别取代句，取消跨调用接手缓存，新增 `supersededReport` 同时报告在库状态、确定不存在／未知及接手关系。欠账流程对每条目标单次现查（普通 active 仍只读一次）；stale 目标有唯一已核实且可见的活着接手者才交给原计划改指，隐藏候选直接跳过，候选查询未知则保留未知，不摘账也不借隐藏结果做存在性区分。
> **二、判据与读数。** `tools/probe-link-visibility.mjs` 新增 P548a–g，用真实 `createLinkFlow`、待补队列与 `runFixDebt`：a 唯一接手者真正改指；b active 正对照继续再等；c 查到 stale 后读取代内容时掉线，仍报没查成且不摘；d 两工作区同前缀各查各的完整 ID；e 目标消失后现查为 no，不吃旧 yes；f 接手查询跨库不串结果；g 指向隐藏接手者时仍再等、不外连也不拿掉线组区分存在性。有效生产格式夹具修前 **17 PASS / 5 FAIL**（a 仍再等；c 再等而非没查成；d 复用库一的完整 ID；e before=yes after=yes；f 库二仍拿到库一的接手者），修后 **22/22 PASS**。该支基线 15→22；全仓 **213 支 / 9,461 条断言**（基线合计 9,460，verify 顶层另计 1）。相邻 link-pending、fixdebt-real-flow、debt-fix、relink-pass、neighbor、suspect-visible、graphfilter、graph-focus、graph、fusion、arg-shape 共 11 支 1,611 条全部通过。
> **三、不变量。** 普通记忆格式、真实取代语义、待补队列与锁、权限及内容可见性规则不变；正常 active 目标只现查一次并照旧再等，真不存在且无接手者照旧摘除，缺 flow、掉线、撞车与隐藏候选均不误摘。只减少错误复用与误判，不新增自动改写关系。
> **四、还原。** 改前备份 `D:\备份\20261218-201000-p548-link-caches\`（`linkflow.js`、`link.js`、`probe-link-visibility.mjs`）。还原生产两文件会恢复跨库缓存串用、失效目标误判及 stale 欠账不能改指；相邻探针夹具只补了新报告方法的掉线模拟，保留即可复测。

> **发版后维护（2026-12-18，未发版）** · 联接工作区的记忆库不得读出外部正文或写到外部目录（P547）
> **一、病与改法。** 记忆库目录在工具层只按字符串拼接，没有在同一条信任边界上核验真实路径。工作区的 `.dsh-meow` 是指向另一个目录的联接时，底层 `getDb` 仍打开外部 SQLite，真实工具调用会读出并检索外部内容、把新记忆写进外部库；注入与蓝图树直读也各自取数，备份会沿同一路径复制外部库。现在 vendor 的 `assertSafeMemoryDbPath` 从规范化工作区根逐段检查记忆库目录、库文件及 WAL/SHM/journal，发现符号链接或目录联接就以 `MEOW_STORAGE_LINKED` 拦下；`getDb` 在命中缓存前、瞬时错误重连前都复核，`backupMemoryDb` 也先走同一检查。引擎在工具调度与注入构建前核对，统一工具把错误转成可读回执；`treeOf` 与 `treeNote` 在直接打开 SQLite 前也检查目标目录链。
> **二、判据与读数。** 修复前用真实联接做隔离复现：`memory_read` 吐出外部的「钴蓝珊瑚第七码」正文与完整 id，`memory_search` 返回外部命中，`memory_remember` 回执已写入，外部库 `fact` 行数确实新增一条。修后同一复现无泄漏且新增行数为零。新增 `tools/probe-storage-boundary.mjs` 的 P547a–j：底层取库、真实引擎的读／检索／写／注入、蓝图树父子直读、备份出口全部受阻，五次受阻前后外部行数、计数、更新时间与文件清单逐项不变；普通工作区、工作区根本身经联接指向普通目录两个正对照正常。修后 **10/10 PASS**；新探针已登记，**213 支 / 9,454 条断言**（基线合计 9,453，verify 顶层另计 1）。相邻蓝图、蓝图 UI／时间版本、ambient／视图、read-history、引擎关闭、会话账、core、注入隐藏共 10 支 394 条全部通过。
> **三、不变量。** 普通工作区的信任、读写、检索、注入、树关系、备份与数据库文件格式保持原样；工作区根本身是链接时仍按真实根工作，只拦工作区内通往别处的链接。被拦时不打开或新建外部库，不改记录、计数、时间或旁文件，错误回执明确指向存储路径。
> **四、还原。** 改前备份 `D:\备份\20261218-051500-p547-storage-links\`（vendor `index.js`、`engine.js`、`tree.js`、`tools.js`、`check-all.mjs`）。还原生产改动会重新打开联接下的跨工作区读写；保留新增探针与登记即可复测。

> **发版后维护（2026-12-18，未发版）** · 注入预算的读写与重置不得沿目录联接越出工作区（P546）
> **一、病与改法。** `lib/macro/injectbudget.js` 和更底层的 `runtimeInjectBudgetPath` 直接拼接 `<工作区>/.dsh-meow/inject-budget.json`，未核对真实目录链。工作区 `.dsh-meow` 为目录联接时，预算预演会读出并显示外部文件里的理由，真实管理工具可写入覆盖值，`reset` 会删除外部文件；底层路径也被自动注入和审计共用。现在面板与写入入口在读写前调用 `assertDirectoryChain()`，联接、符号链接或异常落点直接明确拒绝；vendor 路径解析逐段 `lstat`，联接时返回 `null`，使外部预算对自动注入不可见，底层读、写、清除都不会碰它。
> **二、判据与读数。** `tools/probe-inject-budget.mjs` 新增 P546a–e，真实 Windows junction 覆盖面板、真实 `memory_admin` 写入与 `reset`、底层读取/清除/写入及普通目录写读重置正对照。修前 **54 PASS / 4 FAIL**：a 能读到联接下的外部理由，b 外部文件被改成 replay 3100，c 外部文件被删，d 底层写入穿透；修后 **58/58 PASS**，外部原文逐字节保持且普通目录正常。该支基线 53→58，全仓 **212 支 / 9,444 条断言**（基线合计 9,443，verify 顶层自检另计 1）。相邻 fusion、budget、dream-panel、audit-hidden 共 4 支 947 条断言全部通过。
> **三、不变量。** 普通工作区的预算读取、合并、范围夹取、reset、实际注入与回执内容沿用原规则；文件格式、五段优先级和按工作区保存方式不变。拒绝时没有打开或创建目标预算、没有临时文件，也不把读不到误报成「没有覆盖」。
> **四、还原。** 改前备份 `D:\备份\20261218-045500-p546-inject-budget-links\`（`injectbudget.js`、`admin.js`、vendor `index.js`、`probe-inject-budget.mjs`）；本次生产改动为宏层预算文件及 vendor 路径解析，`admin.js` 未改。只还原生产文件会重新打开联接下的预算泄漏和改写，并令 P546 判红。

> **发版后维护（2026-12-18，未发版）** · 项目名修复与别名表不得沿目录联接读写工作区外（P545）
> **一、病与改法。** `lib/macro/project-registry.js` 直接拼接 `<工作区>/.dsh-meow/project-aliases.json` 来读、改名覆盖，Windows 失败时还回退到复制；`projectRepairPlan` 也会在核验路径前先打开这个位置下的库。工作区里的 `.dsh-meow` 是指向另一个目录的联接时，`memory_admin(action="projects")` 的预演会读出并印出外部库的项目名和条数；只登记别名并 `apply=true` 还会在外部目录实际写出别名注册表。现在读取和写入前都对注册表文件及其父目录链逐段 `lstat`，拒绝符号链接、目录联接或异常落点；计划与执行在打开库或写别名表前复用 `liveStoragePath()` 检查库存储路径，联接工作区不会进入项目修复的读库、预演、改名或注册表写入。
> **二、判据与读数。** `tools/probe-project-alias.mjs` 新增 P545a–c，使用真实 Windows junction：预演不得出现外部库的项目名和条数；仅登记别名 `apply=true` 时外部注册表前后都不存在且回执拒绝；普通工作区仍可登记别名。修前 **18 PASS / 2 FAIL**（P545a 印出 `victim545`、1 条；P545b 回执「别名表已写」并在外部生成文件），修后 **20/20 PASS**。该支基线 17→20，全仓 **212 支 / 9,439 条断言**（基线合计 9,438，verify 顶层自检另计 1）。相邻项目、范围、整理、审计、会话共 11 支 524 条断言全部通过。
> **三、不变量。** 普通工作区的项目名变体归并、显式别名、先计划后写入、别名表按工作区保存及作者署名均保持原样。被拒时不打开联接指向的库、不打印外部项目名、不创建或改写注册表，也不删除任何文件。
> **四、还原。** 改前备份 `D:\备份\20261218-043500-p545-project-registry-links\`（`project-registry.js`、`admin.js`、`probe-project-alias.mjs`）；本次生产改动在 `project-registry.js`。只还原生产文件会重新打开联接下的预演读取和外部注册表写入并令 P545 判红。

> **发版后维护（2026-12-18，未发版）** · 快照与星图体检不得沿目录联接打开外部记忆库（P544）
> **一、病与改法。** 工作区的 `.dsh-meow` 是指向外部目录的目录联接时，滚动快照、版本归档、现库对比、还原预演和快照面板原先只拼出词法库路径便打开，可能在外部目录创建数据库或读入外部库。进一步发现 `memory_admin` 在任何动作分发前无条件探测现库，即使回收模块已拦截也会先建外部库。现在 `lib/macro/snapshot.js` 新增 `liveStoragePath()`：在打开或创建任何现库之前，对库文件及 WAL/SHM/journal 路径逐段检查真实目录链，拒绝符号链接、目录联接与异常类型；五个快照入口先过检查并如实报错。`lib/macro/reclaim.js` 导出通用目录链校验；`lib/macro/defs/admin.js` 把数据库探测延后到真正需要星图现库时，并先做同一检查，联接时直接拒绝星图读取。
> **二、判据与读数。** 独立真实 Windows junction 复现中，修复前管理面板写入了外部库，修复后再次核对外部目录为空。`tools/probe-sessions.mjs` 新增 P544a–i，覆盖滚动快照、版本归档、现库对比、还原预演、面板、真实管理面板 `snapshot apply=true`、星图体检，并以普通工作区真实取快照与归档作正对照。修后 **39/39 PASS**；该支基线 30→39，全仓 **212 支 / 9,436 条断言**（基线合计 9,435，verify 顶层自检另计 1）。相邻 snapshot、snapshot-cli、admin-frac、dream-panel、audit-hidden 共 5 支 124 条全部通过。
> **三、不变量。** 普通工作区仍可正常取滚动快照、归档、对比与还原；快照文件格式、轮转保留、版本目录、数据库权限和会话回收规则保持原样。被拒时只返回错误，不创建外部数据库、不移动会话账，也不把未读到说成空库。
> **四、还原。** 改前备份 `D:\备份\20261218-041000-p544-snapshot-links\`（`snapshot.js`、`reclaim.js`、`probe-sessions.mjs`）；`admin.js` 的旧版可从提交 `8e5e4fdc` 提取。只还原生产文件会重新打开联接下的越界读写并令 P544 场景判红。

# 版本历史（CHANGELOG）

> 这里是每一版的里程碑原文：改了什么、读数多少、判据为什么这么画。
> 产品页（README.md）只留「现在能做什么」，历史全在这一页。

> **发版后维护（2026-12-18，未发版）** · 会话账回收不得沿目录联接统计或移动外部文件（P543）
> **一、病与改法。** `lib/macro/reclaim.js` 的预演只对枚举出的子项做 `lstat` 并要求普通文件，执行也只复核这些名字；两者都没有检查 `sessions/`、`sessions-archive/` 及其父目录本身。把工作区的 `sessions/` 或 `.dsh-meow/` 设成目录联接后，预演会把外部目录的 `.json` 当成本工作区旧账，面板 `memory_admin(action="snapshot", apply=true)` 会真的把它们移出外部目录；把归档目录设为联接时，普通源文件会被写进外部目录。现在新增目录链校验，从规范化的工作区根逐段检查真实目录，拒绝任何符号链接或目录联接；预演在统计前拒绝，执行在任何创建归档与移动之前同时核验源和归档路径。macOS 的系统临时目录别名单独处理，普通目录行为不变。
> **二、判据与读数。** `tools/probe-sessions.mjs` 新增 P543a–e，使用真实 Windows 目录联接：外部 501 份会话账、真实管理面板 `apply=true`、联接的归档目录、联接的上一级存储目录，以及普通目录正对照。修前 **26 PASS / 3 FAIL**：预演把外部 501 份纳入并选出一份可收，面板真的把一份移出外部目录且工作区出现归档，联接归档把文件写进外部；修后 **30/30 PASS**。该支基线 25→30，全仓 **212 支 / 9,427 条断言**（基线合计 9,426，verify 顶层自检另计 1）。相邻会话、快照、整理、审计共 6 支 154 条断言全部通过。
> **三、不变量。** 14 天／500 份并集、24 小时保护、只碰普通 `.json`、默认只算不动、同名归档避让、只移动不删除及普通工作区的会话回收保持原样；不改变会话格式、数据库或权限设置。被拒时报告路径与原因，不把未统计说成空目录。
> **四、还原。** 改前备份 `D:\备份\20261218-035800-p543-reclaim-links\`（`reclaim.js`、`admin.js`、`probe-sessions.mjs`）；只还原生产文件会重新打开联接下的越界移动与写入，并令 P543 场景判红。

> **发版后维护（2026-12-18，未发版）** · 蓝图发布不得沿目录联接越出工作区（P542）
> **一、病与改法。** `vendor/dsh-memory-nebula/lib/host/blueprint.js` 的 `workspaceDbPath` 只按工作区、目录名与固定库名做词法围栏，没有检查工作区里的 `.dsh-meow` 或 `memory.db` 是否被替换为符号链接／目录联接。工作区的 `.dsh-meow` 联接到另一个目录时，蓝图候选能读到外部库的标题，预演会接受，发布更会把节点与树边写进外部库。发布后目录才被替换成联接的情形，旧的 `safePublishedDbPath` 也只比较字符串，回滚与永久删除清理会沿链接改写外部库。现在 `realWorkspaceRoot` 先规范化用户显式选择的工作区并复查盘根与系统目录；`workspaceDbPath` 逐项 `lstat`，拒绝记忆目录或库文件是链接以及不期望的文件类型；`safePublishedDbPath` 仅接受工作区内 `<目录>/memory.db` 两段式发布路径，再经 `workspaceDbPath` 重新核验，链接或异常路径不会进入回滚与清理。
> **二、判据与读数。** `tools/probe-blueprint.mjs` 新增 P542 与 P542b，用真实 Windows 目录联接覆盖外部候选读取、发布预演与真实写入，以及发布后目录被换为联接的回滚与永久删除。首个场景在修前单独实测：**66 PASS / 1 FAIL**，同一测报出「候选检索读出外部库标题」「发布预演接受外部链接目标」「发布真的写入了外部库」；修复后两支同跑 **68/68 PASS**。该支基线 66→68，全仓 **212 支 / 9,422 条断言**（基线合计 9,421，verify 顶层自检另计 1）。`probe-blueprint-ui` 同步更新路径静态断言后 **35/35**，`probe-blueprint-validity` **9/9**，均通过。
> **三、不变量。** 工作区本身仍可显式位于普通用户目录；合法普通目录、库文件、候选分页、预演内容、发布结构、回滚及删除原有语义保持不变。只收紧库路径的真实落点，不改变记忆行格式或扩大 HTTP 写权限。
> **四、还原。** 改前备份 `D:\备份\20261218-033400-p542-blueprint-links\`（`blueprint.js`、`probe-blueprint.mjs`、`probe-blueprint-ui.mjs`）；只还原生产文件会重新打开目录联接旁路并令 P542 判红，备份中不含用户记忆库。

> **发版后维护（2026-12-18，未发版）** · 兼容旧工具的别名出口也必须脱敏（P541）
> **一、病与改法。** 默认关闭的 `compatAliases` 单独注册旧工具名，它们的 `execute` 只把 `bridge.call` 返回的文本原样交给宿主，绕过 P527 给统一工具加的最终 `redactOutput`。桥接脱敏名单只含九个正文工具；星图概况、体检等会输出可见条目的标题标签，来源面板还可能输出配置字段。于是设置启用 `mask` 且记忆标题带确认形态的密钥时，统一工具已打码，旧别名仍可把明文带回。现在别名装配接收与外层同一份实时配置，在返回文本前调用 `redactOutput(r.text, config.redactMode)`；不把汇总工具硬塞进正文名单，也不改原工具、底层数据或写入逻辑。
> **二、判据与读数。** `tools/probe-redact.mjs` 新增 P541 桥接原文对照与 P541a/b：用真实 `createAliasTools`、真实 `createBridge` 和受控 `nebula_stats` 返回含合成 Stripe 密钥的概况标签，先确认直接过桥不会给非正文工具打码，再要求 `mask` 的别名回执含打码标签且不含原密钥；切到 `off` 后逐字保持原文，证明读的是实时配置。修前 **74 PASS / 1 FAIL**（P541a `redacted=false leaked=true`），修后 **75/75 PASS**。该支基线 72→75，全仓 **212 支 / 9,420 条断言**（基线合计 9,419，verify 顶层自检另计 1）。相邻 `probe-words`、`probe-core` 通过。
> **三、不变量。** 别名列表、工具参数、可见性过滤和回执形态保持不变；脱敏只在最终回执的字符串层生效，原文不写回库、不改变导出，`off` 不脱敏，`mark`/`mask` 继续按既有规则并随设置切换。正文工具与统一工具原有两层保护不退回。
> **四、还原。** 改前备份 `D:\备份\20261218-031500-p541-alias-redact\`（`lib/macro/tools.js`、`lib/index.js`、`tools/probe-redact.mjs`）；只还原别名的两份生产文件会恢复明文旁路，并让 P541a 判红。

> **发版后维护（2026-12-18，未发版）** · 连线短前缀缓存不得跨身份泄漏私有 ID（P540）
> **一、病与改法。** `lib/macro/linkflow.js` 的 `resolveIdDetail` 把短 id 的解析结果放进跨调用共享的 `idCache`，且缓存命中早于重新读取；而 `hiddenHit` 为防止短前缀枚举，只对至少 8 位的反向匹配判定隐藏。甲把自己的 private 条目的 7 位唯一前缀解析成完整 ID 后，乙用同一前缀查询会因不足 8 位未被识别为隐藏，随后直接命中甲留下的缓存，拿回完整私有 ID，完全绕过本次 `memory_read` 的可见性过滤。现在不足 8 位的查询不读也不写共享缓存，必须重新走带权限过滤的解析；较长的缓存命中仍按当前调用者的隐藏集合复核。8 位以上有权调用者继续复用缓存，不改变记忆内容、归属、队列或数据库。
> **二、判据与读数。** `tools/probe-link-visibility.mjs` 新增 P540 与 P540a–d，用真实 `createLinkFlow` 缓存和真实可见性集合，模拟甲把自己的私有 ID 以 7 位前缀解析成功；乙携带该完整隐藏 ID 再查同一前缀，必须重新调用读取且不能得到私有完整 ID。修前 **12 PASS / 1 FAIL**（P540a 返回 `kind:"ok"` 和完整私有 ID，且没有新的读取调用），修后 **15/15 PASS**：短前缀按乙的过滤读取回普通找不到；8 位前缀对有权者正常解析与复用缓存，对无权者仍在缓存前返回隐藏。该支基线 10→15，全仓 **212 支 / 9,417 条断言**（基线合计 9,416，verify 顶层自检另计 1）。相邻 `probe-link-pending`、`probe-arg-shape` 374/374、`probe-fusion` 均通过。
> **三、不变量。** 不放宽任何可见性或连线权限，不把短前缀变成隐藏存在性提示，不改变 8 位以上短 id 的缓存加速、工具参数、记忆行或库结构。缓存只保存有权解析过的结果，且每次复用仍要过当前身份检查。
> **四、还原。** 改前备份 `D:\备份\20261218-024300-p540-link-cache\`（`linkflow.js`、`probe-link-visibility.mjs`）；只还原生产文件会恢复跨身份短前缀缓存并令 P540a 判红，连同旧探针还原则回到旧行为，需重新确认修复。

> **发版后维护（2026-12-18，未发版）** · 取代链不得用短前缀探测私有接手者（P539）
> **一、病与改法。** `lib/macro/chain.js` 为了让谱系识别生产环境保存的完整隐藏 ID，用自写的 `isHiddenId` 对标记里的短前缀做反向匹配；这条 `one.startsWith(s)` 分支没有最短长度限制。用户自己的可见便签只要在正文写入 `（已被取代：<猜测>「开头」，日期）`，拿他人 private 的 7 位前缀查询就能从 `memory_read` 的「那条现在藏在别人的 private 里」回执确认存在；换成不存在的前缀则显示「不在库里」。现在反向前缀只有查询串至少 8 位才启用，短前缀与不存在的前缀都仅基于可见集得出缺席提示；完整 ID 仍准确提示接手者在他人私有范围内且不泄正文，公开接手者的既有人接手提示照常工作。
> **二、判据与读数。** `tools/probe-share.mjs` 新增 P539a–c：真实引擎临时库中由 codex 拥有私有接手者，claude 拥有含取代标记的可见便签；对 7 位唯一私有前缀、无关前缀、完整私有 ID 与公开接手者分别调用 `memory_read`，短前缀回执归一化查询串后逐字对照，并核对私有正文未输出。修前 **82 PASS / 1 FAIL**（P539a 回显他人 private，P539b/c 正对照通过），修后 **83/83 PASS**；该支基线 80→83，全仓 **212 支 / 9,412 条断言**（基线合计 9,411，verify 顶层自检另计 1）。相邻 `probe-chain-hidden` 12/12、`probe-chain-asof`、`probe-nebula-hidden` 24/24 全过。
> **三、不变量。** 不改变完整 ID、至少 8 位私有前缀与公开接手者的判定，不放宽任何读取或修改权限；只收紧谱系专用提示的短前缀分支，不改可见范围、记忆正文、数据库结构、工具参数或版本号。
> **四、还原。** 改前备份 `D:\备份\20261218-022157-p539-chain-prefix\`（`chain.js`、`probe-share.mjs`）；只还原生产文件会恢复短前缀存在性提示并令 P539a 判红，连同旧探针一起还原则回到旧行为，需重新确认修复。

> **发版后维护（2026-12-18，未发版）** · `why` 的正文目标与对比项不得用短前缀探测私有记忆（P538）
> **一、病与改法。** `lib/macro/why.js` 直接用 `db.findByIdAll` 匹配任意长度的前缀，再用 `isHiddenId` 标出隐藏行。正文目标只命中隐藏行时，会对不足 8 位的猜测返回「是另一个 agent 的 private 记忆」及唯一前缀；`compare` 的独立分支也在只命中隐藏行时明确说明对方 private。另一身份因此能逐位枚举前缀，确认他人私有条目的存在，虽然不吐正文或沿革。现在主查询只在输入至少 8 位时才报告专用私有拒绝；`compare` 同口径，更短且只命中隐藏行的猜测与完全不存在的前缀都回普通没找到。完整 ID 的拒绝、公开条目的正常解释和本人私有条目的解释保持不变；`why` 仍只读，不改记忆行、归属或库结构。
> **二、判据与读数。** `tools/probe-share.mjs` 新增 P538a–c：在真实引擎的临时库写入 codex 的 private 与 claude 可见的公开行，让 claude 用 7 位且唯一的私有前缀和无关前缀分别查询 `why` 的正文目标与 `compare`，并把查询串归一后逐字对照；另检查完整 ID 仍明说私有且不吐正文或版本沿革，公开条的对比仍可正常解释。修前 **78 PASS / 2 FAIL**：短前缀回显「这条／对比项是另一个 agent 的 private」，修后 **80/80 PASS**，两条路径的短前缀都与无关前缀同普通没找到，完整 ID 与公开条正对照通过。该支基线 77→80，全仓 **212 支 / 9,409 条断言**（基线合计 9,408，verify 顶层自检另计 1）。相邻 `probe-arg-shape` 374/374 全过。
> **三、不变量。** 不改变完整 ID、正常至少 8 位前缀以及公开／本人条目的解释口径，不扩大可见范围，不返回他人私有正文、标题或版本；`why` 的诊断只读性质不变，工具参数、数据库结构与版本号均不动。
> **四、还原。** 改前备份 `D:\备份\20261218-020600-p538-why-prefix\`（`why.js`、`probe-share.mjs`）；只还原生产文件会恢复两条短前缀侧信道并令 P538a/c 判红，连同旧探针一起还原则回到旧行为，需重新确认修复。

> **发版后维护（2026-12-18，未发版）** · `memory_update` 的短前缀不得读取或改动他人私有记忆（P537）
> **一、病与改法。** `lib/macro/defs/update.js` 先以 `hiddenHit` 检查私有行，却把不足 8 位的 ID 当作无法识别私有性的普通查询，随后交给无可见性过滤的 `currentRow`。另一个 agent 给 7 位唯一前缀就能从范围回执确认该私有行存在及其当前范围；局部修改更会在供应商工具拒绝之前已经读到私有原文并写入 `memory_revisions`。现在输入 ID 先去空白，再同时检查私有完整 ID、至少 8 位的既有受限匹配和不含空串的短前缀；命中短前缀时，在任何范围查询、原行读取、版本留底、写入或归属操作前返回普通「找不到」，与无关前缀同回执。完整 ID 的私有拒绝提示和本人正常修改保留。
> **二、判据与读数。** `tools/probe-share.mjs` 新增 P537a–c，用真实引擎让 codex 写入 private，等过当前时间桶后由 claude 以 7 位唯一前缀查范围并与无关前缀逐字对照；随后用仅存在于私有正文的短语局部替换，检查回执、SQL 原行的全部字段和 `memory_revisions` 行数；最后用完整 ID 追加仍须明确拒绝、原行与版本不动。修前 **74 PASS / 3 FAIL**：短前缀回显「可见范围已经是 private」，虽然原行未改但版本计数 0→1，留下私有原文底稿；修后 **77/77 PASS**，短前缀回执与未知前缀相同，版本计数保持 0。基线 74→77，全仓 **212 支 / 9,406 条断言**（基线合计 9,405，verify 顶层自检另计 1）。相邻 `probe-update-cli`、`probe-update-guard` 16 条、`probe-update-private` 26 条均通过。
> **三、不变量。** 不改变完整 ID 或正常 8 位以上前缀的既有权限口径，不扩大可见范围、不返回私有正文或版本底稿，不改变工具参数、库结构或版本号；只读回执不再因猜测前缀而触发任何版本写入。
> **四、还原。** 改前备份 `D:\备份\20261218-014800-p537-update-prefix\`（`update.js`、`revisions.js`、`probe-share.mjs`）；还原生产文件会恢复隐私侧信道及拒绝前的留底，需连同旧探针一起才回到旧行为。

> **发版后维护（2026-12-18，未发版）** · `supersedes` 的短前缀不得探测他人私有记忆（P536）
> **一、病与改法。** `lib/macro/defs/remember.js` 处理被替换记忆时，先按受保护的 `hiddenHit` 判断是否是别人 private，又额外遍历隐藏集合，用无条件 `full.startsWith(askedKey)` 判断。于是另一个 agent 只给 7 位短前缀（甚至 1 位）就能从专用「是另一个 agent 的 private 记忆——你看不到，也不能改它」回执确认该前缀属于私有记忆；普通不存在的 ID 只回普通的没找到。现在删掉这条绕过规则，统一走 `hiddenHit`：短前缀与无关前缀不区分存在性，完整 ID 仍诚实提示无权限修改，且无论哪种情况都不读改别人的正文。
> **二、判据与读数。** `tools/probe-share.mjs` 新增 P536a–c，在真实引擎中以 codex 写入 private，等过当前时间桶后由 claude 用 7 位唯一前缀、无关前缀和完整 ID 分别调用 `memory_remember` 的 `supersedes`，核对回执及原条仍 active、正文未改。修前 P536a 返回 private 专用提示（73 PASS / 1 FAIL），修后 **74/74 PASS**，该支基线 71→74，全仓 **212 支 / 9,403 条断言**（基线合计 9,402，verify 顶层自检另计 1）。相邻 `probe-fusion`、`probe-arg-owners` 7/7、`probe-core` 116/116 均通过。
> **三、不变量。** 不改变完整 ID 的 private 回执与只读保护；不改变隐藏匹配在普通业务路径的最短长度约定；不扩大可见范围，不读取或修改他人记忆正文，不改库结构、工具参数或版本号。
> **四、还原。** 改前备份 `D:\备份\20261218-012300-p536-prefix-oracle\`（`remember.js`、`probe-share.mjs`）；只还原生产文件会恢复短前缀专用提示并令 P536a 判红，连同探针一起还原则回到旧行为，需重新确认修复。

> **发版后维护（2026-12-18，未发版）** · 星图同题折叠不得吞掉可见记忆（P535）
> **一、病与改法。** `vendor/dsh-memory-nebula/lib/host/recall.js` 在返回命中前先按标题折叠同题副本，但当时没有排除隐藏节点；隐私出口直到折叠之后才执行。复现中 private 与可见记忆同标题，前者得分并列且排在前面：可见记忆被折进 private 宿主的 `also`，随后隐私过滤删除宿主，自己的可见命中一起消失。若可见命中排前，private 副本虽被摘掉，却仍算进 `folded`，抬头会说「同题的另外 1 条已折进首条」，泄露不可见副本数量。现在隐藏节点不参加同题分组，也不担任折叠宿主；它们保留独立命中由隐私出口如实报告，可见副本之间照常折叠。
> **二、判据与读数。** `tools/probe-nebula-hidden.mjs` 新增 P535a–d，走真实 `buildGraph` 与 `recall`（带 `isHidden`）再过隐私出口：private 排前不得吞掉可见条目；private 排后不计入折叠数或 `also`；两条可见副本照常折叠；仅 private 命中仍说明有几条不在可见范围。修前 P535a/b 红：前者 `visible=[] folded=1`，后者 `also`/`folded=1 hiddenHits=0`；修后 **24/24 PASS**。该支基线 20→24，全仓 **212 支 / 9,400 条断言**（基线合计 9,399，verify 顶层自检另计 1）。相邻 `probe-nebula` 167/167、`probe-ppr` 19/19、`probe-foreign-private` 28/28、`probe-fusion` 均通过。
> **三、不变量。** 不改变星图权重、传播、排序或可见副本之间的同题折叠；不改变隐藏判定的前缀口径；隐藏命中仍由隐私出口过滤并计数，避免把「看不见」说成「不存在」；不改库、参数或版本号。
> **四、还原。** 改前备份 `D:\备份\20261218-010300-p535-recall-fold\`（`recall.js`、`privacy.js`、`probe-nebula-hidden.mjs`）；只还原生产文件会恢复可见记忆被 private 宿主折叠吞掉和副本计数泄露并令 P535a/b 判红，连同探针一起还原则回到旧行为，需重新确认修复。

> **发版后维护（2026-12-18，未发版）** · 启动锁不得把活着的慢启动者当死锁（P534）
> **一、病与改法。** `lib/core/serve.js` 的启动锁只用修改时间判断是否过期：超过 30 秒就无条件删除。一个仍在慢启动、执行迁移或遭遇调度停顿的持锁进程，若后来者晚到，锁龄可以先越过 30 秒，后来者便删掉它的锁并再起一个可写服务，破坏单写者不变量。现在超龄后还要检查锁内记录的原 PID：存活、读不到归属或无权发信号时一律不回收；仅收到 `ESRCH` 确认原进程已退出才回收，并在删除前再次核对持锁 token，防止把刚换上的新锁删掉。
> **二、判据与读数。** `tools/probe-serve.mjs` 新增 P534a/b：把当前存活进程持有的锁改成超龄，后来者必须拒绝启动且锁内容保持；把已退出子进程的锁改成超龄，新服务仍能回收并正常关闭。修前 P534a 复现 `outcome=started intact=false`，修后 **46/46 PASS**；该支基线 44→46，全仓 **212 支 / 9,396 条断言**（基线合计 9,395，verify 顶层自检另计 1）。
> **三、不变量。** 正常情况下后来者仍等已发布服务启动并发现它，不并发成为写者；超龄锁不再等同于死锁；真正遗留的旧锁仍可恢复；没有更改任何数据库结构、工具参数或版本号。
> **四、还原。** 改前备份 `D:\备份\20261218-003500-p534-live-lock\`（`serve.js`、`probe-serve.mjs`）；只还原生产文件会恢复超龄锁抢占并令 P534a 判红，连同探针一起还原则回到旧行为，需在下次复测前重新确认修复。

> **发版后维护（2026-12-18，未发版）** · 围栏判据与 macOS 临时目录兼容（P533）
> **一、病与改法。** GitHub Actions 的 P532 运行里 Windows、macOS 仍在非宿主自检失败，拉取真实任务日志定位：Windows 的 `probe-fence` P515 用 `mkdtempSync` 返回的短路径夹具匹配 `.tmp` 写入，实际安全路径已经规范化为真实长路径，故障注入没命中，测试反而写出临时文件并重命名原文；macOS 的 F9/F12 则因 P528 将 `/var/folders` 规范化为 `/private/var/folders` 后把它当成受保护系统目录，且无参路径校验先遍历到系统别名 `/var` 就抛 `MACRO_TARGET_LINKED`。现在探针按 `realpathSync.native` 的真实临时目录匹配并抛 ENOSPC，验证原文件逐字节不变、无临时残留；`agents-file.js` 只给 macOS 的 `/private/var/folders/` 与 `/private/tmp/` 用户临时子树放行，无参路径校验仅跳过根级系统别名 `/var`、`/tmp`、`/etc`，其余各段仍逐段拒绝链接，最终规范路径重新经过系统目录检查。deep CI 同时暴露 P519 新探针只登记了全量清单、没加入回归分组；现把 `probe-graph-focus.mjs` 补入 `nebula` 组，使按模块召回时也覆盖聚焦星图卡片。
> **二、判据与读数。** `probe-fence` 新增 P533a/b 覆盖 macOS 用户临时目录放行，以及 `/private/var/root`、`/private/var/db`、`/private/etc`、前缀伪装与 `..` 穿越仍被拦。Windows 日志修前 P515 失败（`36 PASS / 1 FAIL`：`threw=没抛 afterChanged=true`），修后本地 **39/39 PASS**；macOS 日志修前 F9 `exit=2 还原=false`、F12 未捕获 `MACRO_TARGET_LINKED`，修复已推送到真实三平台 Actions 复核。该支基线 37→39，全仓仍 **212 支 / 9,394 条断言**（基线合计 9,393，verify 顶层自检另计 1）。
> **三、不变量。** 系统目录仍受保护；显式工作区根及其内部链接、目录联接仍拒绝，最终目标必须是普通文件；故障注入仅改探针，生产写入仍为同目录临时件加原子重命名、失败保留原文。
> **四、还原。** 改前备份 `D:\备份\20261218-001200-p533-ci-platform\`（`agents-file.js`、`probe-fence.mjs`、`check-all.mjs`）；只回退生产文件会让 macOS 临时目录再次被拦，连同探针判据一起回退则恢复 P515 在 Windows 的旧失败；回退 `check-all.mjs` 会让 deep 的 R1b 分组账再次报漏。
> **发版后维护（2026-12-17，未发版）** · 过时自检判据让三平台 CI 红灯（P532）
> **一、病与改法。** GitHub Actions 的 macOS、Windows、Linux 基础矩阵都在「不需要宿主的那批自检」失败，本地复跑同一子集复现两处旧判据。`tools/probe-monotone.mjs` 把对外断言总数与 `tools/baselines.json` 原始合计直接等值比较，漏了 verify 在记账后才执行的顶层 MT068 自检 1 条；`tools/probe-rrf.mjs` 的“归属表被删”夹具只 DROP `mem_owner`，没有删掉 P471 新增的 `mem_owner_lost`，而且同进程旧 owner store 按设计会回退到缓存，故不能代表重启后没有归属账的老库。现在单调账按“基线合计 + verify 自检那 1 条”对账，输出也分别列出两项；RRF 夹具删掉两张归属账后关闭并重新创建引擎，再验证默认融合退回单池。
> **二、判据与读数。** 修改前同一套非宿主 CI 子集（`probe-core,probe-fence,probe-rrf,probe-share,probe-mcp,probe-dual,probe-homebrew,probe-platform,probe-mac,probe-tools,probe-monotone,probe-sigseal,probe-count-account,probe-db-index`）为 **13/15**：monotone 的 M4/M4b 与 rrf Q7 红；修后 **15/15 通过，418 条断言与基线一致**，其中 monotone **10/10**、rrf **8/8**。完整 `verify` 仍 **ALL PASS**（文档与实测均 9,392）。生产代码、断言条数和基线均未改。
> **三、不变量。** 单调账仍严格对账，基线缺失时仍只允许记账中放宽；RRF 的隔离、融合顺序、偏置与旧库退化行为判定原样保留，只让夹具真实经过“新开引擎且两种归属账都不在”的状态；不改版本号、不改变任何记忆检索结果。
> **四、还原。** 改前备份 `D:\备份\20261217-235600-p532-ci-probes\`（`probe-monotone.mjs`、`probe-rrf.mjs`）；还原后重跑 monotone 应回到 M4/M4b 失败，rrf 应回到 Q7 失败。

> **发版后维护（2026-12-17，未发版）** · 共享服务幂等缓存跨身份返回私有回执（P531）
> **一、病与改法。** `lib/core/serve.js` 的 `/call` 原先只凭 `requestId` 命中内存或落盘的幂等缓存，不检查身份、工具、参数或目录；乙复用甲读私密记忆的请求键，就能拿回含私有正文的原始 `value`，同身份换参数或跨重启也能拿到不相干的回执。现在先对规范化后的 `[agent, tool, resolved cwd, args]` 计算 SHA-256 指纹，同一指纹才允许幂等重放；错配或旧账没有指纹时返回 `conflict: true, ok: false`，不执行工具、不返回缓存正文、不计入去重次数也不广播调用事件。进程内缓存、追加账与压缩账均保存指纹；同键同调用只换 JSON 参数键序仍算同一笔。
> **二、判据与读数。** `tools/probe-serve.mjs` 新增 P531a–e：真实临时服务里甲写 private 并读回，修前乙复用键取到私有正文（`leaked=true`）；修后乙复用、同身份换工具或参数、重启后旧键、旧版无指纹记录全部被 `conflict` 拒绝，同调用键序变化仍 `deduped`，新键直读仍不可见私有标记，**44/44 PASS**。相关 `probe-offline-queue` **17/17**、`probe-share` **71/71**。该支基线 38→44，全仓 212 支 / **9,392 条断言**（基线合计 9,391，verify 顶层另计 1）。
> **三、不变量。** 幂等重放只证明同一调用已处理，不能充当跨调用者的读取入口；客户端随机新请求与合法补交继续去重；缓存、追加账与压缩账不记回执正文；不改共享服务令牌、端口或记忆库内容。
> **四、还原。** 改前备份 `D:\备份\20261217-231900-p531-idem-binding\`（`serve.js`、`probe-serve.mjs`）；还原后重跑 `node tools/probe-serve.mjs` 应回到 P531a/b/d 失败、仍发生跨身份泄漏。

> **发版后维护（2026-12-17，未发版）** · 后台服务日志泄露写库令牌（P530）
> **一、病与改法。** `bin/macro-memory.mjs` 的 `serve` 启动横幅会把完整令牌打印到 stdout，而 `lib/core/daemon.js` 为 launchd / systemd --user 把 stdout/stderr 追加到 `serve.log`，使用后台服务后，读得到日志的人就拿到了写库凭据（图里 F-17）。现在 `daemonSpec()` 给三平台后台启动参数都加 `--quiet`，CLI 将该布尔开关纳入参数白名单；静默模式不打印启动、停止横幅或令牌，仍照常生成 0600 的 `serve.json`，需要凭据的客户端从发现文件读。手动前台默认输出和显式 `--json` 行为保留。
> **二、判据与读数。** `tools/probe-serve.mjs` 新增 P530a–c：用后台配置的真实 `programArgs` 起 CLI 子进程，stdio 指向临时 `serve.log`。修前日志 511 字符且含完整令牌、三平台参数都没有 `--quiet`，**36 PASS / 2 FAIL**；修后日志无令牌、静默启动仍写发现文件且带令牌 `/stats` 返回 200，**38/38 PASS**。相关 `probe-cli-flags` **53/53**、`probe-mac` **29/29**、`probe-p3-sec` **22/22**。该支基线 35→38，全仓 212 支 / **9,386 条断言**（基线合计 9,385，verify 顶层另计 1）。
> **三、不变量。** 后台服务的 stdout/stderr 可读不等于能取得令牌；令牌仍只在权限受控的发现文件和显式人工输出里；服务身份、端口、发现文件内容与鉴权规则不变，未安装或未重启任何真实后台服务。
> **四、还原。** 改前备份 `D:\备份\20261217-234000-p530-daemon-log\`（`macro-memory.mjs`、`daemon.js`、`probe-serve.mjs`、`probe-mac.mjs`、`probe-p3-sec.mjs`）；还原后重跑 `node tools/probe-serve.mjs` 应回到 36 PASS / 2 FAIL。

> **发版后维护（2026-12-17，未发版）** · 管理界面令牌与跨站写入口收口（P529）
> **一、病与改法。** `lib/ui/server.js` 原先所有端点都同时接受查询串 `t=` 或请求头令牌，并用普通字符串不等于比较；`/api/call` 只检查方法、令牌和 body，不核对来源、Fetch Metadata 或 Content-Type，跨站拿到令牌即可用简单请求写入，缺少 Origin 也放行；响应没有 CSP、防嵌入、禁嗅探和禁缓存。现在查询串令牌只给 `GET /`、`/index.html` 首次引导，`/api/*` 必须带请求头令牌并以 SHA-256 摘要 `timingSafeEqual` 比较；API 拒绝非 same-origin 的 Fetch Metadata，POST 必须精确匹配当前 `http://127.0.0.1:<port>` 的 Origin 且为 `application/json`，并校验请求体是非数组对象。所有界面响应加 CSP（默认全禁、只许页面自身内联脚本样式/同源连接与图片、禁嵌入）、`X-Frame-Options: DENY`、`nosniff`、`no-referrer`、`no-store`、COOP/CORP。
> **二、判据与读数。** `tools/probe-ui.mjs` 新增 P529a–e：修前带有效查询串令牌可直接读 `/api/state`；带令牌但跨站 Origin、缺 Origin、`text/plain` 的 POST 与跨站 Fetch Metadata 的 GET 都返回 200；页面安全头全缺。修后查询串读接口 401，跨站 Origin 写与跨站 GET 403，缺 Origin 403，非 JSON 415，同源带 Origin 和 JSON 的请求正常，**24/24 PASS**。相关 `probe-client-ui` ALL PASS、`probe-serve` 35/35。该支基线 19→24，全仓 212 支 / **9,383 条断言**（基线合计 9,382，verify 顶层另计 1）。
> **三、不变量。** 启动时打印的带 `t=` 地址仍可直接打开页面；页面仍用同源头和 JSON 调接口，agent 仍固定为界面自身；只监听 `127.0.0.1`，不改变共享 serve 的令牌、端点与归属，不触碰实装目录或用户数据。
> **四、还原。** 改前备份 `D:\备份\20261217-233500-p529-ui-origin\`（`lib/ui/server.js`、`tools/probe-ui.mjs`）；还原后重跑 `node tools/probe-ui.mjs` 应回到 20 PASS / 4 FAIL。

> **发版后维护（2026-12-17，未发版）** · 规则文件围栏被链接绕过（P528）
> **一、病与改法。** `lib/core/agents-file.js` 只按路径字符串检查系统目录，随后直接读写目标；工作区里的 `docs` 若是指向外部目录的符号链接或 Windows 目录联接，刷新/写入/摘除 `AGENTS.md` 会穿过工作区围栏，触碰外部甚至受保护目录中的文件。现在读写前统一调用 `safeTargetPath()`：工作区根内逐段 `lstat` 拒绝符号链接/联接；根外显式 `--file` 先解析真实父路径再复查保留区；既存目标必须是普通文件，写入与卸载只操作核验后的真实路径。CLI 把工作目录传给预检、写入与卸载，不在路径字符串上做链接判断。
> **二、判据与读数。** `tools/probe-fence.mjs` 新增 P528a–d：真实 Windows 目录联接指向外部夹具，修前直接写入改掉外部文件、`resolveTargets()` 放行、CLI `uninstall` 越界成功并改动外部文件，**34 PASS / 3 FAIL**；修后直接 API 与 CLI 预检都抛 `MACRO_TARGET_LINKED`、外部字节不变、CLI 退出 2，普通工作区创建/摘除正常，**37/37 PASS**。`probe-cli-flags` **53/53**，含真实 `init --agents=true`。该支基线 33→37，全仓 212 支 / **9,378 条断言**（基线合计 9,377，verify 顶层另计 1）。
> **三、不变量。** 用户明确选择的工作目录可作为根；常规围栏文件只落在根内真实普通文件，链接不当成目标目录；系统目录保护在链接解析后仍成立；坏文件/读写异常不改写原内容；不触碰实装目录或用户现有文件。
> **四、还原。** 改前备份 `D:\备份\20261217-232800-p528-agents-target\`（`lib/core/agents-file.js`、`tools/probe-fence.mjs`、`bin/macro-memory.mjs`）；还原后重跑 `node tools/probe-fence.mjs` 应回到 34 条通过、P528a–c 失败。

> **发版后维护（2026-12-17，未发版）** · 宏层附注绕过输出脱敏（P527）
> **一、病与改法。** 统一工具原先只在 `bridge.call()` 出口脱敏子插件的主回执；`memory_read` / `memory_graph` 之后直接拼接的原文锚点、结构槽位和后续附注，以及 `memory_remember` 的原文锚点/槽位回显没有经过脱敏，`mask` 档下仍会带回密钥，工具 `value` 也可能残留。现在 `lib/macro/redact.js` 提供 `redactOutput()`，`lib/macro/tools.js` 包装全部十个统一工具，对最终 `text` 与 `value`（字符串、数组、普通对象）递归脱敏并返回副本，不改入参、库内原文或导出。默认 `off` 不变，`mark`/`mask` 动态读取配置。
> **二、判据与读数。** `tools/probe-redact.mjs` 在真实独立引擎的 `mask` 档新增 P527a–f：写入原文回执锚点、读取文本的锚点、读取 `value`、星图聚焦卡片、写入结构槽位回执、读取结构槽位；夹具用运行时合成的测试密钥，断言回执含脱敏标签且无原文。修前 **66 通过 / 6 失败**，修后 **72/72 ALL PASS**；相关 `probe-core` 116/0、`probe-graph-focus` 13/13、`probe-mcp` 12/12、`probe-settings` 38/38、`probe-fusion` ALL PASS。该支 66→72，全仓 212 支 / **9,374 条断言**（基线合计 9,373，verify 顶层另计 1）。
> **三、不变量。** 最终出口与子插件主回执同口径脱敏；宏层附注不能绕过 `mark`/`mask`，脱敏幂等且不改动存储或原始对象；`off` 保留原回执与引用。
> **四、还原。** 改前备份 `D:\备份\20261217-232100-p527-output-redact\`（`lib/macro/redact.js`、`lib/macro/tools.js`、`tools/probe-redact.mjs`）；还原后重跑 `node tools/probe-redact.mjs` 应回到 66 条通过、P527a–f 失败。

> **发版后维护（2026-12-17，未发版）** · P467a 仍按旧归属账断言（P526）
> **一、病与改法。** `tools/probe-share.mjs` 的 P467a 在 `mem_owner` 写入失败后仍断言 `ownersOf()` 为空，这是 P468/P471 之前的预期；现在 private 边界会转存 `mem_owner_lost`，由 `ownersOf()` 合并两账读回。更新探针，不再要求合并结果为空，改为验证主账 0 行、隔离账 1 行、合并结果 `codex/private`、条目归档且另一位代理搜不到。
> **二、判据与读数。** `probe-share` 修前 **70 PASS / 1 FAIL**（`owners:1`），修后 **71 PASS / 0 FAIL**；相关 `probe-arg-owners` **7/7**、`probe-merge` ALL PASS。断言总数不变，仍为 **212 支 / 9,368 条断言**。
> **三、不变量。** 主账写失败不丢 private 边界；合并查询可读回隔离归属，但对其他 agent 仍隐藏；归档条目仅在 `status:all` 下另行检查可见性。
> **四、还原。** 改前备份 `D:\备份\20261217-231650-p526-share-p467-ledger\probe-share.mjs`；还原后 P467a 会重新因 `owners:1` 失败。

> **发版后维护（2026-12-17，未发版）** · 桥接私有节点仍被当作扩散种子（P525）
> **一、病与改法。** `nebula_bridge` 没把隐藏判定传进桥接引擎：`bridge()` 仍能从 private 命中建种子、沿隐藏出边扩散；即使命中随后被过滤，策展边的 `why` 仍可泄漏私有正文，旧统计还会把隐藏条计入 `considered`。现在 `lib/index.js` 与 `lib/host/nebula.js` 传入 `isHidden`；`lib/host/bridge.js` 在种子解析、BFS 出边和候选循环三处跳过隐藏节点并给回执标 `hiddenFiltered:true`；`filterBridgeResult()` 只信任带标记回执的已过滤候选数，旧调用方不加标记时保守只算可见结果。
> **二、判据与读数。** `tools/probe-nebula-hidden.mjs` 新增 P525a–c：红测让 private 命中带策展边、visible 命中带隐藏邻居，分别校验原始桥接与 `Nebula.prototype.bridge` 安全路径无私有内容、无隐藏种子、无隐藏计数；阳性对照 `isHidden:()=>false` 仍能给出正常结果。修前 `FAILURES: 2`，修后 **ALL PASS — 20 passed**；相关 `probe-nebula` 167/167、`probe-ppr` 19/19、`probe-foreign-private` 28/28。该支 17→20，全仓 212 支 / **9,368 条断言**（基线合计 9,367，verify 顶层另计 1）。
> **三、不变量。** 隐藏节点在桥接任何阶段都不成为种子、跳板或候选；过滤后仍可返回可见邻居对可见条目的策展证据；未知回执不冒充真实候选数。过滤只收窄展示，不改记忆库。
> **四、还原。** 改前备份 `D:\备份\20261217-231200-p525-bridge-hidden\`（`bridge.js`、`nebula.js`、`index.js`、`privacy.js`、`probe-nebula-hidden.mjs`）；还原后重跑 `node tools/probe-nebula-hidden.mjs` 应回到 17 条通过、2 条新增判据失败。

> **发版后维护（2026-12-17，未发版）** · 私有隐藏集合不认短 id（P524）
> **一、病与改法。** `vendor/dsh-memory-nebula/lib/host/privacy.js` 的 `isHiddenId()` 只问“输入节点是否以隐藏项开头”。真实归属账保存完整 id，而星图工具允许 8 位短 id：`nebula_link/unlink/mute/unmute` 的显式守卫与 `nebula_stats(ids=…)` 的点名过滤因此漏判；`filterRecallResult()` 的 `why` 兜底也只比完整 id，认不出其中印出的前 8 位短 id。现在把输入与每个隐藏项分别取完整形态、裸 id（最后冒号后的尾段），四种组合做双向前缀比较；裸 id 至少 4 位才用于 `why` 的短形态匹配，无关 id 与可见节点不误挡。
> **二、判据与读数。** `tools/probe-nebula-hidden.mjs` 新增 P524a–d：完整隐藏 id 挡裸短 id、挡带命名空间的短节点 id、不误伤无关与可见节点；可见命中的 `why` 只含私有的前 8 位短 id 且没有 chain 时必须退回通用措辞并清掉私有标题。修前 `FAILURES: 3`，修后 **ALL PASS — 17 passed**；相关 `probe-foreign-private` 28/28。该支 13→17，全仓 212 支 / **9,365 条断言**（基线合计 9,364，verify 顶层另计 1）。
> **三、不变量。** 短 id 只用于定位，不扩大可见范围；任何显式守卫、点名读取与回执来源说明必须与归属账的完整 id 同口径。过滤只收窄展示，不改记忆库。
> **四、还原。** 改前备份 `D:\备份\20261217-231100-p524-short-hidden\`（`privacy.js`、`probe-nebula-hidden.mjs`）；还原后重跑 `node tools/probe-nebula-hidden.mjs` 应回到 13 条通过、3 条新增判据失败。

> **发版后维护（2026-12-17，未发版）** · 独立引擎未接读取脱敏配置（P523）
> **一、病与改法。** DSH 插件入口创建桥接层时传入了 `redactMode: () => macroCfg.redactMode`，但供 CLI、MCP 与本地服务共用的 `createMacroEngine()` 只传了 `log`、`warn`；用户把 `macro.redactMode` 设为 `mark` 或 `mask` 后，这些读取入口的桥接层始终按 `off` 处理，密钥原样进入回执。现在把 `macroCfg` 初始化提前到创建桥接层之前，并传入动态求值的 `redactMode: () => macroCfg.redactMode`；默认仍是 `off`，写路径不受影响。
> **二、判据与读数。** `tools/probe-redact.mjs` 新增 P523a/b：临时目录启动独立引擎、配置 `macro:{redactMode:'mask'}`，写入含测试密钥的记忆后用 `memory_read(neighbors:0)` 读取，要求 `text` 与 `value` 都含 `[redacted:stripe` 且不含原文密钥。修前 `64 PASS / 2 FAIL`（两面均泄漏），修后 **66/66 ALL PASS**；相关 `probe-settings` 38/38、`probe-mcp` 12/12、`probe-core` 116 PASS / 0 FAIL、`probe-serve` 35/35。该支 64→66，全仓 212 支 / **9,361 条断言**（基线合计 9,360，verify 顶层另计 1）。
> **三、不变量。** 所有读取出口只在桥接层统一脱敏；插件与独立引擎必须共用配置语义，档位在每次调用时读取，非法值按 `off`，写库与导出不由读取出口处理。
> **四、还原。** 改前备份 `D:\备份\20261217-225800-p523-engine-redact\`（`engine.js`、`probe-redact.mjs`）；还原后重跑 `node tools/probe-redact.mjs` 应回到 64 通过 / 2 失败。

> **发版后维护（2026-12-17，未发版）** · 未信任库的注入、统计与迁移旁路（P522）
> **一、病与改法。** `ambient`、`census` 与 `migrateSchema` 原先没有经过信任门与只读版本门：把外部库复制进未信任工作区后，快照注入能读出正文、归属统计能拿到条目数，`migrate` 还会替它盖章；遇到 schema 更新的未来库，`dry-run` 也会生成 WAL/SHM。现在三者统一先验信任与只读版本，未信任库不读正文、不出统计、不落版本章；`migrate` 只有实写阶段才打开可写连接。坏库回执保留库路径和「星图数字为空不代表库空」的说明。
> **二、判据与读数。** `tools/probe-trust.mjs` 新增 P522a–h 八条，覆盖未信任库的注入、统计、迁移预演与实写，以及未来库的只读拒绝、目录与字节不变。修后 **33/33 ALL PASS**；相关 `probe-core` 116/0、`probe-ambient-view` 全过、`probe-mcp` 12/12、`probe-db-corrupt` 19/19、`probe-scope-change` 40/40。`probe-trust` 25→33，全仓 212 支 / **9,359 条断言**（基线合计 9,358，verify 顶层另计 1）。
> **三、不变量。** 任何会读正文、出统计或动数据库的入口都要先过信任门与只读版本门；只读预演不得初始化 WAL 或创建旁文件；探测失败时保留明确的恢复指引。
> **四、还原。** 改前备份 `D:\备份\20261217-224731-p522-ambient-census-gates\`（`engine.js`、`migrate.js`、`macro-memory.mjs`、`probe-trust.mjs`、`probe-scope-change.mjs`；后两份在相关修复前补入）。

> **发版后维护（2026-12-17，未发版）** · 版本门前先只读探测，库读不出来时拒绝读写（P521）
> **一、病与改法。** `lib/core/engine.js` 的版本门原来调用可写的 `Meow.getDb` 来读版本；遇到比当前代码更新的库时，vendor 迁移代码可能在版本检查前就写库，而探测本身抛错时 `schemaGate` 又把异常当放行。现在 `lib/core/migrate.js` 的 `probeSchemaFile()` 只用只读连接读取 `user_version`，打不开或读不出来一律返回 `unreadable`；引擎对任何 `readOnly` 结果都拒绝执行写工具并给出明确原因，不再创建 `-wal`、升级或写入坏库。
> **二、判据与读数。** `tools/probe-trust.mjs` 新增 4 条：未来版本库只读拒绝且文件哈希不变、损坏库标为不可读、`memory_remember` 在校验阶段被拒且字节不变、引擎状态如实报告版本。修后 **25/25 PASS**，相关 `probe-core` 116 PASS / 0 FAIL。该支 21→25，全仓 212 支 / **9,351 条断言**（基线合计 9,350，verify 顶层另计 1）。
> **三、不变量。** 版本检查必须先于任何可写打开；读不出来时宁可拒绝，也不能猜版本后继续写。
> **四、还原。** 改前备份 `D:\备份\20261217-224500-p521-schema-readonly\`（`engine.js`、`migrate.js`、`probe-trust.mjs`）。

> **发版后维护（2026-12-17，未发版）** · 脱敏连接串时同名子串替错位置（P520）
> **一、病与改法。** `lib/macro/redact.js` 的容器类规则（数据库连接串、Bearer、Azure、AWS）先用正则捕获要隐藏的一段，却用 `m.replace(core, tag)` 在整段匹配里按文本找第一处同名内容。密码若与协议或用户名同名（例如 `postgres:postgres`、用户名含 `app` 且密码也是 `app`），被替换的是更早出现的协议或用户名片段，真正的密码仍原样留在脱敏回执里。现在 `redactText()` 用带 `d` 标志的正则读取捕获组的 `indices`，只替换密码/令牌自己的字符区间；`scanSecrets()` 的命中行号也改用捕获组起始下标，整串类规则行为不变。
> **二、判据与读数。** `tools/probe-redact.mjs` 新增 P520a/b/c：密码与协议同名、密码是用户名的一部分、一条回执混有两族连接串且其中一处同名；要求只打码密码格，协议、用户名、主机、端口与库名原样保留，密码不残留。修前 **61 PASS / 3 FAIL**（如 `[redacted:dburl]://postgres:postgres@db.internal:5432/appdb`），修后 **64/64 ALL PASS**；相关 `probe-mcp` 12/12、`probe-audit` 116/0 全过。该支 61→64，全仓 212 支 / **9,347 条断言**（基线合计 9,346，verify 顶层另计 1）。
> **三、不变量。** 脱敏只能覆盖真正命中的秘密区间；同一段文本里更早出现的同名子串不是可替换目标，模式三档都不得降低覆盖范围。
> **四、还原。** 改前备份 `D:\备份\20261217-224000-p520-redact-group-offset\`（`redact.js`、`probe-redact.mjs`），回滚后重跑 `node tools/probe-redact.mjs` 应回到 61 通过 / P520 三项失败。

> **发版后维护（2026-12-17，未发版）** · 会话内聚焦单条记忆：memory_graph（P519）
> **一、需求与改法。** 此前在会话里读一条记忆只有纯文本 `memory_read`，想沿连线看星图还得自己切面板搜 id。新增只读工具 `memory_graph(id, neighbors=6)`：复用 `memory_read` 取正文、来源、锚点、槽位、到期与父子树等附注，再按需调 `nebula_inspect` 带出星图邻居（默认 6、范围 0–40，`0` 只给卡片）；附可点击的同源深链 `/api/memory-nebula/app?focus=<完整id>`，打开现有「宏记忆 · 星图」面板并聚焦该节点。工具接入统一装配、可见性过滤、只读集合与服务端只读名单；未就绪的星图如实说明，不伪造邻居。常驻手册同步增至 10 个工具，压缩措辞后仍为 1,280 字符（余量 120），保留原品牌抬头供注入探针识别。
> **二、判据与读数。** 新增 `tools/probe-graph-focus.mjs` **13/13 PASS**：工具面 10 个含只读 `memory_graph`、参数仅 `id/neighbors`、深链编码、手册字数、真库种子与真连线、默认/指定邻居、`neighbors=0`、不存在的 id、缺参拦截、星图未就绪降级、客户端只读集合；并验证真实结果。相关 `probe-core` 116/116、`probe-fusion` ALL PASS、`probe-host` ALL PASS（投影 schema 19,764 B）、`probe-mcp` 12/12、`coverage-audit`/`param-audit` ALL PASS；`verify.mjs` ALL PASS。新探针登记进 `tools/check-all.mjs`；全仓 **212 支 / 9,344 条断言**（基线合计 9,343，verify 顶层另计 1）。
> **三、不变量。** `memory_graph` 只读，不改库、不改图；正文与邻居沿既有 private/工作区可见性边界；缺星图不阻断卡片与深链；星图面板只消费既有 `?focus=` 深链，不加新的写接口。
> **四、还原。** 改前源码备份 `D:\备份\20261217-221800-memory-graph\`；改动集中在新增 `lib/macro/defs/graph.js`、统一装配与只读名单、常驻手册、相关工具面探针与说明文档；回滚后重跑 `verify.mjs` 与 `probe-host.mjs` 应回到 9 个工具、旧 schema 读数。

> **发版后维护（2026-12-17，未发版）** · AGENTS.md 保护路径判定绕过平台层（P518）
> **一、病与改法。** `lib/core/agents-file.js` 的 `isProtectedTarget()` 默认参数直接写 `platform = process.platform`，绕过了 `lib/macro/platform.js` 的 `currentPlatform()`，导致 `tools/probe-mac.mjs` 的 M1「平台事实只在 platform.js 里读」持续失败（P452 引入）。现在改为导入 `currentPlatform()` 作为默认值，仍保留 `platform` 参数注入供跨平台测试使用。
> **二、判据与读数。** `node tools/probe-mac.mjs` 修前 28/29 FAIL（点名 `lib/core/agents-file.js`），修后 **ALL PASS 29/29**；`node tools/probe-fence.mjs` **33 PASS / 0 FAIL**。本次只修回归，不新增断言，全仓仍为 211 支 / 9,331 条断言。
> **三、不变量。** 全仓平台事实只从 `platform.js` 读；core 层需要默认平台时调用 `currentPlatform()`，测试保留注入点。
> **四、还原。** 改前备份 `D:\备份\20261217-221500-p518-agents-platform\`（`agents-file.js`、`probe-mac.mjs`），回滚后 `probe-mac` 的 M1 应重新点名 `lib/core/agents-file.js`。

> **发版后维护（2026-12-17，未发版）** · 共享调用 POST 401 退回直连写库（P517）
> **一、病与改法。** `lib/core/client.js` 的 `sharedCall()` 只在探活 `/stats` 阶段处理了 401；真正发出 `POST /call` 后若服务端回 401（例如令牌在两次请求间失效或被拒），它却返回 `mode:'standalone'`，`lib/core/engine.js` 于是走本地直连写库，和仍在运行的服务形成同库双写。现在 `POST /call` 的 401 改回 `mode:'readonly'`、`refused:true`、`queued:false`、`reason:'unauthorized'`，回执说明令牌被拒且这次没有自己开库，不写待补队列。
> **二、判据与读数。** `tools/probe-core.mjs` 新增 P517：mock 服务对 `GET /stats` 回 200、对 `POST /call` 回 401，调用 `sharedCall(memory_remember)` 断言 `mode==='readonly'`、`refused===true`、`queued===false`、`reason==='unauthorized'`、回执含「令牌」且待补队列为 0。修前 `FAIL ... {"disc":"shared","postHit":1,"mode":"standalone","reason":"unauthorized","pending":0}`（115 PASS / 1 FAIL），修后 **116 PASS / 0 FAIL**；该支 115→116，全仓 211 支 / 9,331 条断言。
> **三、不变量。** 服务在跑时，无论 401 发生在探活还是业务请求，都只读收场，绝不把本进程变成直连写者；令牌问题不能靠本地替写绕过。
> **四、还原。** 改前备份 `D:\备份\20261217-220700-p517-post-401-standalone\`（`client.js`、`probe-core.mjs`），回滚后重跑 `node tools/probe-core.mjs` 应回到 115 条基线且 P517 红。

> **发版后维护（2026-12-17，未发版）** · 预计算缓存在 rename 失败后原地覆写（P516）
> **一、病与改法。** `lib/macro/precomputed.js` 的 `writeStore()` 在 rename 失败后会直接 `writeFileSync(file, text)` 原地覆写 `precomputed.json`；这次直接写入若中途失败（例如 ENOSPC），旧缓存会被截成半截 JSON，且 `.tmp` 临时件还可能残留。现在临时名带进程/时间/随机后缀；写入或 rename 失败只清理自己的临时件并保留上一份缓存，等下次查询重写。
> **二、判据与读数。** `tools/probe-precomputed.mjs` 新增 P516：mock `renameSync` 对 `precomputed.json` 抛 EIO、mock 直接写该文件时只写半截后抛 ENOSPC，断言不直接写目标、旧缓存 sentinel 保留、无 `.tmp` 残留。修前 FAIL（`direct=1 sentinel=undefined tmps=1`），修后 **70 PASS / 0 FAIL**。该支 69→70，全仓 211 支 / 9,330 条断言。
> **三、不变量。** 缓存写入也只能原子替换；失败保留上一份，不做原地覆盖兜底，避免污染旧文件并留下临时件。
> **四、还原。** 改前备份 `D:\备份\20261217-220300-p516-precomputed-atomic\`（`precomputed.js`、`probe-precomputed.mjs`），回滚后重跑 `node tools/probe-precomputed.mjs` 应回到 69/70。

> **发版后维护（2026-12-17，未发版）** · AGENTS.md 写临时文件失败仍回退直接覆盖（P515）
> **一、病与改法。** `lib/core/agents-file.js` 的 `writeTarget()` 把「写 `.tmp`」和「rename」放在同一个 try，catch 里不管失败发生在哪一步都会 `writeFileSync(p, body)` 直接覆盖用户的 AGENTS.md；磁盘满导致临时文件写失败时，会把用户原文件截断。现在临时名带随机后缀；写临时文件或 rename 失败只清理本次临时件并抛出，原文件保持完整。
> **二、判据与读数。** `tools/probe-fence.mjs` 新增 P515：mock `fs.writeFileSync` 对 `.tmp` 抛 ENOSPC，调用 `applyBlock()` 要求抛错、原 AGENTS.md 逐字不变、目录无 `.tmp` 残留。修前 FAIL（`threw=没抛 afterChanged=true`），修后 **33 PASS / 0 FAIL**。该支 32→33，全仓 211 支 / 9,329 条断言。
> **三、不变量。** 用户规矩文件只能原子替换；任何写失败都必须让原文件保持原样，不能用直接写入兜底。
> **四、还原。** 改前备份 `D:\备份\20261217-220000-p515-agents-write-fallback\`（`agents-file.js`、`probe-fence.mjs`），回滚后重跑 `node tools/probe-fence.mjs` 应回到 32/33。

> **发版后维护（2026-12-17，未发版）** · 项目别名表写失败留下临时件（P514）
> **一、病与改法。** `lib/macro/project-registry.js` 的 `atomicWrite()` 用固定 pid+毫秒临时名写别名表；rename 失败后回退 `copyFileSync`，若复制也失败，`finally` 缺失导致 `.tmp` 残留在 `.dsh-meow`，写注册表回执虽报失败却持续堆垃圾文件。现在临时名加随机后缀，并在 finally 清理本次临时件；rename 或 copy 失败时原表保持不动。
> **二、判据与读数。** `tools/probe-project.mjs` 新增 P514：monkeypatch `fs.renameSync` 与 `fs.copyFileSync` 都抛错，调用 `writeProjectRegistry()` 后要求返回 `ok:false`、目录里没有任何 `.tmp`、原 `project-aliases.json` 字节不变。修前 FAIL（`left=["project-aliases.json.3260.mxrmgc1c.tmp"]`），修后 **269/269 ALL PASS**。该支 268→269，全仓 211 支 / 9,328 条断言。
> **三、不变量。** 旁表写失败可以只回执失败，但不能留下临时文件；回退写路径也必须清理自己。
> **四、还原。** 改前备份 `D:\备份\20261217-215500-p514-registry-tmp\`（`project-registry.js`、`probe-project.mjs`），回滚后重跑 `node tools/probe-project.mjs` 应复现 P514 FAIL。

> **发版后维护（2026-12-17，未发版）** · serve 幂等账追加失败被静默（P513）
> **一、病与改法。** `lib/core/serve.js` 的 `appendIdem()` 把 `appendLine()` 的返回值丢掉，幂等账追加失败（磁盘满、权限、目录坏）时 `remember()` 仍只把请求记在内存；服务重启后内存 memo 消失，同一 `requestId` 的补交会再执行一次。现在 `appendIdem()` 把 `{ok,error}` 带出来，`remember()` 记录是否落盘；失败时回执追加明确警告并标 `idemSaved:false`，正文仍写入，进程内去重照常生效。
> **二、判据与读数。** `tools/probe-serve.mjs` 新增 P513/P513b：monkeypatch `fs.appendFileSync` 拦住 `serve-requests.jsonl` 的追加，经 HTTP 发一条带 `requestId` 的写入，要求正文写成功、回执含「幂等账这次没落盘」且 `idemSaved:false`；解除拦路后同一请求再次发送仍 `deduped:true`。修前 P513 FAIL（34/35），修后 **35/35 ALL PASS**。该支 33→35，全仓 211 支 / 9,327 条断言。
> **三、不变量。** 幂等账写失败不阻断本次写入，但不能把「重启后可能重复执行」藏起来；回执必须如实说明哪一层没落盘。
> **四、还原。** 改前备份 `D:\备份\20261217-215000-p513-idem-log-failure\`（`lib/core/serve.js`、`tools/probe-serve.mjs`），回滚后重跑 `node tools/probe-serve.mjs` 应回到 33/35 且 P513 红。

> **发版后维护（2026-12-17，未发版）** · 槽位旁表写失败仍回「已清掉」或沉默（P512）
> **一、病与改法。** `lib/macro/defs/update.js` 的 `slotsAfterContent()` 在改完正文后负责重算 `memory_slots`；切不出槽位时它忽略 `deleteSlots()` 的 false，仍回「槽位已清掉」，重算时 `saveSlots()` 失败则直接返回空串。槽位表被锁住或结构坏了时，正文已改但旧槽位仍在，`memory_read` 会继续印与正文不符的旧解读，回执却没有一句提醒。现在删除/保存分别检查返回值：失败回「槽位这次没清掉……旧槽位还在」与「槽位这次没更新……可能仍印旧正文的槽位」。
> **二、判据与读数。** `tools/probe-slots.mjs` 新增 P512：先写一条四要素完整的记忆，分别用 `BEFORE DELETE` 与 `BEFORE INSERT` 触发器拦住 `memory_slots`，再调用 `memory_update`。修前 `PASS 36 / FAIL 2`，修后 **PASS 38 / FAIL 0**。该支 36→38，全仓 211 支 / 9,325 条断言。
> **三、不变量。** 槽位写失败仍不阻断正文更新，但回执必须如实区分「已清掉/已重算」与「没清掉/没更新」；不得把留下的旧槽位说成已删除。
> **四、还原。** 改前备份 `D:\备份\20261217-214600-p512-slots-failure-report\`（`lib/macro/defs/update.js`、`tools/probe-slots.mjs`），回滚后重跑 `node tools/probe-slots.mjs` 应回到 36/38 且 P512 红。

> **发版后维护（2026-12-17，未发版）** · 两个 serve 同时启动时都通过「已有服务」检查（P511）
> **一、病与改法。** `lib/core/serve.js` 的 `startServe()` 先读 `serve.json` 并请求 `/health` 判断是否已有活服务，全部通过后才绑定端口并写新的 `serve.json`；检查与发布之间没有互斥，两个调用/进程同时启动时会都查到「没有」并各自成为写者。现在新增 `serve.json.lock` 启动锁，把「查旧服务 → 绑定 → 写发现文件」做成串行段：独占创建并写入 owner token，等锁 15 秒、陈旧锁 30 秒接管，释放前只删内容属于自己的锁；`publish:false` 的临时服务沿用原行为。
> **二、判据与读数。** `tools/probe-serve.mjs` 新增 P511：同一数据目录并发两次 `startServe`。修前 `PASS 32 / FAIL 1`（`ok=2 / rejected=0`），修后 **PASS 33 / FAIL 0**（`ok=1 / rejected=1`，后者报「已经有一个 serve 在跑」，锁无残留）。该支 32→33，全仓 211 支 / 9,322 条断言。
> **三、不变量。** 同一数据目录同一时刻只允许一个会写 `serve.json` 的单写者服务启动；第二个启动者在拿到锁后按原有活性检查被拒，不得以旧发现文件或并发窗口为由同时起两份写连接。
> **四、还原。** 改前备份 `D:\备份\20261217-213842-p511-serve-start-race\`（`lib/core/serve.js`、`tools/probe-serve.mjs`），回滚后重跑 `node tools/probe-serve.mjs` 应回到 32/33 且 P511 红。

> **发版后维护（2026-12-17，未发版）** · 同一 requestId 并发请求被重复执行（P510）
> **一、病与改法。** `lib/core/serve.js` 的 `handleCall()` 只在 `await enqueue()` 前查一次 `memo.get(requestId)`，`remember()` 却要等队列执行完才调用；同一 requestId 并发到达时多笔请求都先查不到、全部入队，入队后不再查重，于是每条都执行一次 `engine.call`。现在把查重挪进 `enqueue()` 回调最前面，执行完成后在同一回调内 `remember()`，最后只在非 `deduped` 时广播事件。
> **二、判据与读数。** `tools/probe-serve.mjs` 新增 P510：先发一条带 links 的 `memory_remember` 垫片请求，等 25ms 后并发 24 条同一 requestId 的写。修前 `PASS 31 / FAIL 1`（`ok=24 / 实际执行=24 / 库里 3→5 条`），修后 **PASS 32 / FAIL 0**（`ok=24 / 实际执行=1`，库里只多垫片和那一笔共 2 条）。该支 31→32，全仓 211 支 / 9,321 条断言。
> **三、影响面与回滚。** 只改单写者服务队列内的查重时机与写 `memo` 位置；HTTP 协议、requestId 保留时长、队列串行和广播格式不变。改前备份 `D:\备份\20261217-213000-p510-serve-dedupe-race\`（`serve.js`、`probe-serve.mjs`）。
> **四、已知问题。** 队列满时仍按既有规则拒绝；命中内存去重的重复请求不重复广播 `call` 事件。

> **发版后维护（2026-12-17，未发版）** · 配置锁写 token 失败留下空锁（P509）
> **一、病与改法。** `lib/core/config.js` 的 `acquireConfigLock()` 先 `openSync(lock,'wx')` 建锁再写持有者 token，两步共用一个 try；写 token 失败时只关 fd、不删刚建的空锁，下一次保存 EEXIST 白等 5 秒后报「正被另一个进程改写」，10 秒后才被陈旧接管。现在建锁与写 token 分开处理：写 token 失败关闭 fd、删除本次刚建的空锁并按等待预算重试，写成功才返回锁句柄。
> **二、判据与读数。** `tools/probe-core.mjs` 新增 P509：monkeypatch `fs.writeFileSync` 对 fd 写入抛一次 ENOSPC 后调用 `saveConfig`，要求同一笔保存重试成功、配置写入且不留下空锁。修前 114 PASS / 1 FAIL（等 5 秒后报错），修后 **115 PASS / 0 FAIL**。相关 `probe-cli-flags` 53/53、`probe-settings` 38/38；该支 114→115，全仓 211 支 / 9,320 条断言。
> **三、影响面与回滚。** 只改配置锁获取失败清理与重试；配置合并、锁陈旧接管、超时报错和写盘临时名不变。改前备份 `D:\备份\20261217-212230-p509-config-lock-token\`（`config.js`、`probe-core.mjs`）。
> **四、已知问题。** token 持续写不进去时，每次尝试会释放自己的空锁并按 25ms 间隔重试，直到 5 秒等待预算用完才报错；不会长期占着空锁堵住其他进程。

> **发版后维护（2026-12-17，未发版）** · 待补交队列锁写 token 失败后留下空锁（P508）
> **一、病与改法。** `lib/core/client.js` 的 `withPendingQueueLock()` 先 `openSync(lock,'wx')` 再写持有者 token，两步共用一个 try；写 token 失败时错误被吞、`fd` 已赋值仍执行临界区，`finally` 又因锁内容不等于 token 不删锁，空锁一直留到陈旧超时，后续入队被堵。现在 open 与写 token 分开处理：写失败关闭 fd 并删除本次刚建的锁，稍后重试；写成功才进入临界区。
> **二、判据与读数。** `tools/probe-offline-queue.mjs` 新增 P508：monkeypatch `fs.writeFileSync` 对 fd 写入抛一次 ENOSPC 后连续入队两笔。修前 `enq508a:true, enq508b:false, queue:["p508-a"], lockJLeft:true`，修后 **17 passed / 0 failed**。相关 `probe-serve` 31/31、`probe-append-torn` 6/6；该支 16→17，全仓 211 支 / 9,319 条断言。
> **三、影响面与回滚。** 只改客户端待补交队列锁的获取重试与失败清理；锁协议、陈旧接管、入队去重和离线回执不变。改前备份 `D:\备份\20261217-211900-p508-client-lock-token\`（`client.js`、`probe-offline-queue.mjs`）。
> **四、已知问题。** token 持续写不进去时，每次尝试会释放自己的空锁并重试，直到 2 秒超时后按忙返回；不会占着空锁拖住其他进程。

> **发版后维护（2026-12-17，未发版）** · 多条死链改指到同一对时重复计数、覆盖备注（P507）
> **一、病与改法。** `lib/macro/links.js` 的 `planFixDebts()` 初始化 `seen` 含队列已有对，但在计划改指后没有把新的 `a→heir` 对登记进去：同一对起点的两条死链都指向同一个唯一接手者时，两条都进 `retarget`；`retargetPendingEx()` 落盘只留下一条，却返回 `retargeted:2`，后一条的备注覆盖前一条。现在每计划一条改指就同步 `seen.add()`，后续同对按“已在队列中”进入摘除，备注与计数不再错位。
> **二、判据与读数。** `tools/probe-debt-fix.mjs` 末尾新增 P507a/b：两条同起点死链改指到同一接手者时，计划器只改指一条、另一条摘除；落盘后队列只剩一条、计数各为 1、保留第一条原话。修前两条均 FAIL（`retarget` 2 条、`retargeted` 2、队列 1 条且备注被第二条覆盖），修后 **39 PASS / 0 FAIL**。相关 `probe-link-pending`、`probe-fixdebt-real-flow` 14/0、`probe-relink-pass` 21/0 全过；该支 37→39，全仓 211 支 / 9,318 条断言。
> **三、影响面与回滚。** 只改死链计划的去重口径，队列文件格式、锁、改指落盘与摘除流程不变。改前备份 `D:\备份\20261217-210000-p507-planfix-seen\`（`links.js`、`probe-debt-fix.mjs`）。
> **四、已知问题。** 同一接手者的多条死链只保留最先规划的那条备注，其余按重复对摘除；摘除失败仍由 `runFixDebt` 的失败回执露出。

> **发版后维护（2026-12-17，未发版）** · 待补连线队列写失败会残留临时文件（P506）
> **一、病与改法。** `lib/macro/links.js` 的 `writePending()` 用 `${file}.${pid}.${Date}.tmp` 写队列，但 `writeFileSync` 或 `renameSync` 失败时 catch 只记 `writeFail` 并返回 false，临时文件留在 `macroHome`；临时名也没有随机后缀。现在临时名加入随机后缀，写/改名保存在 try 中，失败只清理本次临时文件。
> **二、判据与读数。** `tools/probe-link-pending.mjs` 末尾新增 P506：monkeypatch `fs.renameSync` 在目标为 `pending-links.jsonl` 时抛错一次，调用 `queuePendingEx` 后断言返回 `write-failed` 且 macroHome 无 `.tmp` 残留；修前 FAIL（残留 `pending-links.jsonl.*.tmp`），修后 **ALL PASS**。相关 `probe-debt-fix` 37/0、`probe-offline-queue` 16/0 全过；该支 29→30，全仓 211 支 / 9,316 条断言。
> **三、影响面与回滚。** 只改待补连线队列临时文件名与失败清理；队列格式、锁流程、writeFail 记账和读取逻辑不变。改前备份 `D:\备份\20261217-055225-p506-link-tmp-cleanup\`（`links.js`、`probe-link-pending.mjs`）。
> **四、已知问题。** 进程崩溃时留下的唯一 `.tmp` 不会自动清理；队列仍优先保证主记忆功能不被 IO 失败打断。

> **发版后维护（2026-12-17，未发版）** · 导入后 scope 与 visibility 两列可能互相矛盾（P505）
> **一、病与改法。** `lib/macro/portability.js` 的 `importJsonl()` 先调用 `owners.record()` 规范化写入 scope/visibility，随后又用导入文件里的原始 `visibility` 执行 `UPDATE mem_owner SET ... visibility=?`：当文件同时给 `scope` 与 `visibility` 且不一致（如 `scope:workspace, visibility:private`）时，两列被写成矛盾状态。现在最终 `visibility` 直接同步为 `finalScope`，保持 `scope` 优先且两列一致。
> **二、判据与读数。** `tools/probe-import-coerce.mjs` 末尾新增 P505：真实导入两条同时写冲突 scope/visibility 的记录，修前 mem_owner 两列分别为 workspace/private 与 private/workspace；修后两列分别都是 workspace/workspace 与 private/private。该支 16→17；相关 `probe-import-links`、`probe-export`、`probe-redact` 61/61 全过；全仓 211 支 / 9,315 条断言。
> **三、影响面与回滚。** 只改导入写入归属旁表的最终 visibility 取值；导入格式、scope 优先级、owner 校验与导出不变。改前备份 `D:\备份\20261217-054918-p505-import-scope-visibility\`（`portability.js`、`probe-import-coerce.mjs`）。
> **四、已知问题。** 旧文件里已写矛盾的 scope/visibility 仍会按 scope 生效，只是在重新导入时会被归一；不会产生无主 private。

> **发版后维护（2026-12-17，未发版）** · 密钥审计日志轮转覆盖上一代（P504）
> **一、病与改法。** `lib/macro/secret.js` 的 `recordSecretHits()` 在 `secret-hits.jsonl` 超过 256 KB 时只 `renameSync(file, `${file}.1`)`；Windows 上目标 `.1` 已存在会被直接覆盖，上一代审计记录丢失，只剩一代。现在新增 `rotateSecretHits()`：先清掉最老的 `.2`，已有 `.1` 改名到 `.2`，再把当前文件改名到 `.1`，最后追加新记录，保留两代。
> **二、判据与读数。** `tools/probe-redact.mjs` 末尾新增 P504：在临时工作区放超过 256 KB 的当前日志和带 `{"gen":1}` 的旧 `.1`，调用 `recordSecretHits()` 后断言旧 `.1` 原样进 `.2`、当前旧内容进 `.1`、新记录写回当前文件。修前 FAIL（`second:""`，`.1` 长度 262160 被覆盖），修后 **61/61 ALL PASS**；相关 `probe-audit` 116/0 通过；全仓 211 支 / 9,314 条断言。
> **三、影响面与回滚。** 只改审计日志轮转保留两代；日志格式、256 KB 阈值、记录字段、命中检测与回执不变。改前备份 `D:\备份\20261217-054446-p504-secret-rotation\`（`secret.js`、`probe-redact.mjs`）。
> **四、已知问题。** 超过两代的更旧日志会被 `.2` 轮转清掉；轮转失败时本次 sidecar 写入返回 null，但入库检测提示仍照常给出。

> **发版后维护（2026-12-17，未发版）** · 隔离账不记最后编辑者，touch 对空行也报成功（P503）
> **一、病与改法。** `lib/core/owner.js` 的隔离账 `mem_owner_lost` 原先没有 `last_editor` 列，`lookupOwners()` 的隔离分支把 `last_editor` 硬填成 owner；`record()` 写隔离行时也不保存编辑者。`touch()` 只更新主账 `mem_owner`，更新 0 行仍返回 true。现在隔离账建表/老库迁移都带 `last_editor` 并回填 owner，`record()` 写入真实 `editor ?? own`，`lookupOwners()` 优先读 `last_editor`，`touch()` 同时更新主表与隔离账，只有真的改到行才返回 true。
> **二、判据与读数。** `tools/probe-fresh-visibility.mjs` 新增 P503a/b：真实 SQLite 建无 `last_editor` 的老隔离账（owner A），`createOwnerStore()` 迁移后 `touch(id,{editor:'B'})` 应把隔离行的 `last_editor` 改成 B、`ownerLookup` 也返回 B；再对不存在的 id 调 `touch` 应返回 false。修前 `ready=true touched=true editor=A row=undefined`、P503b `touched=true` 两条 FAIL，修后 **21/21 ALL PASS**。相关 `probe-consolidate-scope` 16/16、`probe-export` ALL PASS、`probe-foreign-private` 28/28；该支 19→21，全仓 211 支 / 9,313 条断言。
> **三、影响面与回滚。** 只改隔离账表结构与读/写/touch 口径；主账、可见性、归属判断不变。改前备份 `D:\备份\20261217-053955-p503-lost-last-editor\`（`owner.js`、`probe-fresh-visibility.mjs`）。
> **四、已知问题。** 老隔离账补列失败时仍按 owner 兜底展示；`touch()` 同时更新两账在极端锁库下可能只成功一边，但返回是否至少命中一行。

> **发版后维护（2026-12-17，未发版）** · 导入无主 private 条目会让别人可见（P502）
> **一、病与改法。** `lib/macro/portability.js` 的 `parseJsonl()` 只校验 owner/scope/visibility 类型，不要求 private 条目必须有 owner；`importJsonl()` 会把 `scope:'private', owner:null` 写进 `mem_owner`，而 `hiddenFor()` 只隐藏 owner 非空的 private 行，导入后其他 agent 反而能看见。现在校验生效范围为 private（`scope:'private'`，或 scope 缺省且 `visibility:'private'`）时必须带非空 owner，否则该行判 invalid、整批不写；带合法 owner 的 private 仍照常导入。
> **二、判据与读数。** `tools/probe-import-coerce.mjs` 新增 P502a/b：两条无 owner 的 private（scope 写与只写 visibility 各一条）修前 `status:'dry-run', invalid:[]`，修后 `status:'invalid', invalid:2` 且都点名 owner；带 owner 的正对照仍为 `dry-run`、1 条可导入。该支 14→16；相关 `probe-import-links`、`probe-export`、`probe-redact` 60/60 全过；全仓 211 支 / 9,311 条断言。
> **三、影响面与回滚。** 只改导入解析的归属校验；导出、正常导入、覆盖导入与 CLI 预览逻辑不变。改前备份 `D:\备份\20261217-053412-p502-import-private-owner\`（`portability.js`、`probe-import-coerce.mjs`）。
> **四、已知问题。** 旧文件里若有故意写出的无主 private 行会被整批拒绝，需要补 owner 后重新导入；这是为了不让无主 private 落库后变成可见条目。

> **发版后维护（2026-12-17，未发版）** · 到期旁表写不进/清不掉时回执仍报成功（P501）
> **一、病与改法。** `lib/macro/expiry.js` 的 `expiryAfterWrite()` 忽略 `saveExpiry()` / `clearExpiry()` 的 `false` 返回值：显式过期时间写不进旁表时回执为空，清除失败时仍说「已清除这条的到期提醒」；`expiryAfterRestore()` 在恢复过期提醒失败时也返回成功句。现在所有保存/清理分支都检查返回值，失败时明确说「到期时间这次没记上」「这次没清掉到期提醒」「到期表写不进去」，不再谎报成功。
> **二、判据与读数。** `tools/probe-expiry.mjs` 末尾新增 P501a/b：临时工作区把 `memory_expiry` 换成坏视图，`expiryAfterWrite` 显式保存与显式清除各测一次；修前 P501a 回执为空、P501b 仍说 `⏳ 已清除这条的到期提醒。`（2 FAIL），修后两者都给出失败警告并 **ALL PASS**。相关 `probe-expiry-only` 7/7、`probe-export` ALL PASS；该支 110→112，全仓 211 支 / 9,309 条断言。
> **三、影响面与回滚。** 只改到期旁表写入/清除失败时的回执与分支判断；到期时间解析、推断、保存/清除成功文案、检索提醒与导出逻辑不变。改前备份 `D:\备份\20261217-052956-p501-expiry-write-report\`（`expiry.js`、`probe-expiry.mjs`）。
> **四、已知问题。** 到期表损坏时正文照常写入，但到期提醒无法保存或清除；需要在修好旁表后重做过期设置。

> **发版后维护（2026-12-17，未发版）** · private_since 第二次读取返回 0 会把公开历史一起清掉（P500）
> **一、病与改法。** `lib/core/owner.js` 的 `lookupOwners()` 主表查询漏带 `private_since`，`lib/macro/defs/update.js` 的 `commitScope()` 只能再调一次 `privateSinceOf()`；该次读取失败返回 0 时，`dropPrivateEraHistory({since:0})` 会把 private 之前的公开历史也全部删掉。现在主查询带回 `private_since`，`commitScope()` 优先复用 `own.private_since`，缺失时才回退读取。
> **二、判据与读数。** `tools/probe-scope-change.mjs` 新增 P500a/b：先造公开旧稿→改 private→写私密草稿，断言 `ownerLookup` 已返回 `private_since>0`；再把 `privateSinceOf` 模拟成返回 0 后改回 workspace，B 的历史仍能看到 `BASE500` 且看不到私密草稿。修前 `FAIL P500b since500:0`、`FAIL P500a`（公开历史被清空），修后 **40/40 PASS**（38→40）；相关 `probe-private`、`probe-update-private` 26/26、`probe-consolidate-scope` 16/16、`probe-fresh-visibility` 19/19 全过；全仓 211 支 / 9,307 条断言。
> **三、影响面与回滚。** 只改归属查询多取一列及 `commitScope()` 的取值来源；可见范围语义、历史清理时刻与隔离账回退不变。改前备份 `D:\备份\20261217-052620-p500-private-since-reuse\`（`owner.js`、`update.js`、`probe-scope-change.mjs`）。
> **四、已知问题。** 若主表和隔离表里的 `private_since` 都确实缺失，仍按 0 走多清策略，优先避免私密旧稿泄露。

> **发版后维护（2026-12-17，未发版）** · 待补连线改指先删旧再排新，第二次写盘失败会丢欠账（P499）
> **一、病与改法。** `lib/macro/links.js` 的 `retargetPending()` 对每条改指先 `dropPending()` 写一次盘，再 `queuePending()` 写一次盘；第二次写盘失败时旧端点已经从队列删掉、新端点没排上，用户的连线欠账就丢了，而且回执仍可能把未完成的改指列出来。现在新增 `retargetPendingEx()`，在同一把锁内一次读改写、一次 `writePending` 完成整批改指；写失败不改盘上旧队列，并返回实际完成/失败明细。`dropDeadPendingEx()` 返回实际摘除与失败项，`runFixDebt()` 只列真正完成的改指/摘除并提示失败条数。
> **二、判据与读数。** `tools/probe-debt-fix.mjs` 新增 P499：临时队列放 `MEM_P499A→MEM_OLDTARGET`，拦截 `fs.renameSync` 让第二次写盘抛 EIO；修前第一次 drop 成功、第二次 queue 失败导致旧账消失且新账不在；修后只写一次盘，变成 `MEM_P499A→MEM_NEWTARGET`。P499b 让唯一一次写盘失败，断言旧欠账原样保留且 `retargetPending` 回 0。该支 **37 PASS / 0 FAIL**（35→37）；相关 `probe-link-pending`、`probe-relink-pass` 21/0、`probe-offline-queue` 16/0、`probe-arg-shape` 374/0 全过；全仓 211 支 / 9,305 条断言。
> **三、影响面与回滚。** 只改改指落盘为原子单写、摘账明细和 fixDebt 回执；正常改指保留原话与改指标记、已有 `a→heir` 去重、队列上限与按 ws 归属的语义不变。改前备份 `D:\备份\20261217-051949-p499-retarget-atomic\`（`links.js`、`link.js`、`probe-debt-fix.mjs`）。
> **四、已知问题。** 同批改指里某条遇到队列满时，该条保留旧账并计入失败，其余条目可成功；`dropDeadPending` 与 `retargetPending` 的布尔/计数旧接口保留给旧调用方。

> **发版后维护（2026-12-17，未发版）** · 待补连线队列摘账只回布尔，锁忙被当成「本来就没有」（P498）
> **一、病与改法。** `lib/macro/links.js` 的 `dropPending()` 只返回布尔值，队列锁忙、写盘失败与「队列里本来没有这一对」都回 false；`lib/macro/defs/link.js` 的 `memory_link(unlink)` 用 `if (!had) return r2.text` 静默放行，用户看不到欠账没撤掉，下次读记忆还会自动补回连线。现在新增 `dropPendingEx()`，区分 `{ok:true,code:'absent'}`、`{ok:true,code:'dropped'}`、`{ok:false,code:'busy'|'write-failed'|'invalid'}`；unlink 在未撤掉时明确警告稍后重试，`dropPending()` 保留原布尔接口给旧调用方。
> **二、判据与读数。** `tools/probe-link-pending.mjs` 新增 P498：先排一对，再持 `pending-links.jsonl.lock` 调 `memory_link(unlink)`；修前回执只说「没有找到这条手工连线」、队列仍留 1 条；修后回执含「待补队列」「没撤」，并保留欠账待重试。该支 28→29 全过；相关 `probe-debt-fix` 35/0、`probe-relink-pass` 21/0、`probe-offline-queue` 16/0、`probe-p3-sec` 22/0 全过；全仓 211 支 / 9,303 条断言。
> **三、影响面与回滚。** 只改待补连线队列的摘账返回值与 unlink 回执；`queuePendingEx`、队列格式与正常摘账行为不变。改前备份 `D:\备份\20261217-051610-p498-link-drop-busy\`（`links.js`、`defs/link.js`、`probe-link-pending.mjs`）。
> **四、已知问题。** `dropDeadPending` 与改指流程仍按布尔计数，锁忙时这一轮不摘/不改指，留待下一轮重试，不丢队列内容。

> **发版后维护（2026-12-17，未发版）** · client 补交队列等锁超时无锁写，且回执会假称已排队（P497）
> **一、病与改法。** `lib/core/client.js` 的 `withPendingQueueLock()` 等锁超过 2 秒后直接 `return fn()`，会在无锁状态读-改-写 `pending.jsonl`；`sharedCall()` 的离线分支与 pending-left 分支又忽略 `enqueuePending()` 的返回值，队列写失败仍回 `queued:true` 并打印「已经排进待补交队列」。现在锁超时走 `onBusy` 回调：`enqueuePending` 返回 false，`rewritePending` 与 `flushPending` 收尾跳过合并；`queueIt()` 返回真实入队结果，离线与 pending-left 的回执分别据实说明「没排上、不会自动补交」。
> **二、判据与读数。** `tools/probe-offline-queue.mjs` 新增 H1/H2：外部持 `pending.jsonl.lock` 时直接调 `enqueuePending`，修前 `enqH:true` 且队列留下 `busy-1`；再持锁并对失联 serve 调 `sharedCall`，修前 `queued:true`、队列 1 条且文案含「已经排进」。修后 **16 passed / 0 failed**，H1/H2 均如实失败且队列为空；相关 `probe-serve` 31/31、`probe-append-torn` 6/6 全过。该支 14→16；全仓 211 支 / 9,302 条断言。新用例有两次 2 秒等锁，耗时 0.2s→4.2s（预算 30s）。
> **三、影响面与回滚。** 只改补交队列锁超时行为与 `sharedCall` 离线/旧账回执；正常入队、补交合并与去重路径不变。改前备份 `D:\备份\20261217-051132-p497-client-pending-lock-busy\`（`client.js`、`probe-offline-queue.mjs`）。
> **四、已知问题。** 队列锁持续被占用时，离线写会明确失败而不再自动排队，调用方需要稍后重试；这比无锁覆盖或假报排队更可靠。

> **发版后维护（2026-12-17，未发版）** · 待补队列等不到锁时无锁硬写，并发下仍会丢连线（P496）
> **一、病与改法。** `lib/macro/links.js` 的 `withPendingLock()` 在 `openSync(lock,'wx')` 等锁超过 `PENDING_LOCK_WAIT_MS=2000` 后会直接 `return fn()`，不持锁执行队列的读-改-写；别的进程此时推进队列，旧快照写回就会盖掉新条目（或摘错条目），而调用方还收到「排队成功」。现在等锁超时改走 `onBusy()`：`queuePendingEx()` 返回 `{ok:false, code:'write-failed'}` 并写明「锁被另一个进程占用…这次没有入队」，`dropPending()` 与 `flushPending()` 的清理路径返回 false、不硬写。
> **二、判据与读数。** `tools/probe-link-pending.mjs` 新增 P496：外部创建并持有 `pending-links.jsonl.lock`，调 `queuePendingEx('p496-a','p496-b',…)` 等锁超时；修前回 `{ok:true,code:'queued'}` 且队列多出 1 条（失败文案还误说「缺少端点」），修后回 `write-failed`、错误含「锁/占用/另一个进程」、`pendingQueueFailText` 含「没有排上」且队列没有新增。该支 27→28 全部 PASS；相关 `probe-offline-queue` 14、`probe-relink-pass` 21、`probe-debt-fix` 35、`probe-fixdebt-real-flow` 14、`probe-audit-hidden` 10、`probe-link-visibility` 10 全过；全仓 211 支 / 9,300 条断言。
> **三、影响面与回滚。** 只改 `withPendingLock()` 超时分支与三处调用方的忙时回执；拿锁、陈旧锁接管、token 释放、队列格式与正常入队/摘除不变。改前备份 `D:\备份\20261217-050541-p496-pending-lock-busy\`（`links.js`、`probe-link-pending.mjs`）。
> **四、已知问题。** 队列锁被别的进程长期占用时，这次待补连线会如实失败、等下一次读操作再排队；锁文件 10 秒后的陈旧接管竞态另属后续候选。

> **发版后维护（2026-12-17，未发版）** · saveConfig 读改写只检查一次 mtime，并发写仍会丢更新（P495）
> **一、病与改法。** `lib/core/config.js` 的 `saveConfig()` 先 `loadConfig()`、记 before 的 `mtime/size`、合并 patch、再记 after 并比较；但比对完到 `writeConfigFile()` 的 rename 之间仍有窗口，另一个进程此时写入的配置会被旧快照覆盖，造成更新丢失。现在新增跨进程配置锁（`${file}.lock`，`openSync(...,'wx')` 独占创建 + token，等锁最多 5 秒，10 秒陈旧锁接管，释放前核对 token 只删自己的锁）；`saveConfig()` 在锁覆盖的整个读改写区间运行，`writeConfigFile()` 也走同一把锁，写文件抽成内部无锁函数。
> **二、判据与读数。** `tools/probe-core.mjs` 的 C14 块新增 P495：临时配置目录里子进程 A 在 rename `config.json` 前停住等 ack，父进程启动 B 写 `macro.fromB`，等 300ms 后释放 A，要求最终配置同时保留 `fromA` 与 `fromB`；修前 **113 PASS / 1 FAIL**（只留下 fromA），修后 **114 PASS / 0 FAIL**。相关 `probe-cli-flags` 53/53、`probe-settings` 38/38 全过；该支 113→114，全仓 211 支 / 9,299 条断言。
> **三、影响面与回滚。** 只改 `lib/core/config.js` 的配置读写锁与内部写盘拆分；配置格式、合并语义、键排序、临时文件命名与 CLI 输出不变。改前备份 `D:\备份\20261217-045915-p495-config-save-race\`（`config.js`、`probe-core.mjs`）。
> **四、已知问题。** 若外部程序绕过本模块直接改 `config.json`，仍不受这把锁约束；锁文件在进程崩溃后最多 10 秒会被下一次写入接管。

> **发版后维护（2026-12-17，未发版）** · 中文稠密/重排模型并发下载共用固定 .part（P494）
> **一、病与改法。** `lib/dense/provision.js` 的 `fetchTo()` 与 `lib/rerank/download.js` 的 `fetchTo()` 都把下载临时文件固定为 `` `${dest}.part` ``。两个并发调用下载同一模型文件时会共用同一个临时文件：后开者截断/覆盖，或先完成者 rename 后另一侧 stat/rename 报 ENOENT，可能留下损坏的模型或让下载失败。现在两处临时名都带进程号、时间与随机后缀；`download.js` 的写入/重命名包进 try/catch，失败只清理本次临时文件。
> **二、判据与读数。** `tools/probe-dense-provision.mjs` 新增 P494a/b（mock fetch 的 race barrier 并发 `provisionDense({dir,force:true})`）：修前 15/17（P494a/b FAIL，一侧报 empty body 或 rename ENOENT），修后 17/17 ALL PASS、无 `.part` 残留。`tools/probe-rerank.mjs` 新增 P494c/d（第一路写 1000 字节后挂起、第二路写满并 rename，再放行第一路）：修前 69/70（P494c a 侧 stat ENOENT），修后 70/70 ALL PASS、文件 4096 字节且无 `.part` 残留。相关 `probe-dense` 56/56；该两支共 +4 条；全仓 211 支 / 9,298 条断言。
> **三、影响面与回滚。** 只改两套模型下载器的临时文件名与重排下载错误清理；下载 URL、文件清单、校验与重命名目标不变。改前备份 `D:\备份\20261217-045536-p494-model-download-race\`（`provision.js`、`download.js`、`probe-dense-provision.mjs`、`probe-rerank.mjs`）。
> **四、已知问题。** 并发下载仍以后完成者覆盖目标文件（两份内容相同）；异常退出遗留的唯一 `.part` 不会被自动清理。

> **发版后维护（2026-12-17，未发版）** · CLI 导入回执漏报到期日写回失败（P493）
> **一、病与改法。** `lib/macro/portability.js` 导入正文后逐条调 `saveExpiry()`，到期表读不出来时失败只体现在 `report.expiryWritten` 少于 `report.expiry`；`bin/macro-memory.mjs` 的 `cmdImport` 原先完全不印这两个数，用户看到「导入完成」却不知道到期提醒没写进库。现在预览回执标明文件里到期日条数，成功回执列出「文件里 X 条 · 写回 Y 条」，失败时补「N 条没写进到期表（正文已导入，但到期提醒会缺失；修好到期表后可重试导入或单独更新到期时间）」。
> **二、判据与读数。** `tools/probe-cli-flags.mjs` 新增 P493a–d：真实 SQLite 把 `memory_expiry` 换成引用缺失表的坏视图，修前 `P493b`、`P493c` 两条 FAIL（文本回执没有到期日行，51/53）；修后坏表下正文仍导入 1 条且报「写回 0 条 · 1 条没写进到期表」，健康表报「写回 1 条」且不报错，无到期日不硬塞行。该支 49→53，53/53 通过；相关 `probe-export`、`probe-expiry`、`probe-cli-exit` 13/13、`probe-cli-numbers` 36/36 全过；全仓 211 支 / 9,294 条断言。
> **三、影响面与回滚。** 只改 CLI 导入的文本回执，不改导入内容、到期表写入、`report.expiry`/`expiryWritten` 数量或退出码；正文导入成功仍退 0。改前备份 `D:\备份\20261217-045044-p493-import-expiry-report\`（`bin/macro-memory.mjs`、`tools/probe-cli-flags.mjs`）。
> **四、已知问题。** 到期表损坏时正文成功、到期日仍未写回，需要修好库后重试导入或单独更新到期时间；JSON 回执本来就带 `expiry`/`expiryWritten`，本次只补文本可读性。

> **发版后维护（2026-12-17，未发版）** · meow 旧会话迁移并发共用固定 .migrated.tmp.zst（P492）
> **一、病与改法。** `vendor/meow-memory/lib/index.js` 的 `processFile()` 迁移旧会话文件时把临时文件固定写为 `${file}.migrated.tmp.zst`；两个进程同时 `migrate-v0` 会共用同一临时文件，后写或改名让前者 `renameSync` 报 `ENOENT`，迁移日志记 `errors=1`、文件失败且整体不置 `migrated: true`。现在临时名带进程号、时间与随机后缀，rename 失败时只清理自己的临时文件。
> **二、判据与读数。** `tools/probe-fusion.mjs` 新增 P492a/b：用临时 `DSH_HOME` 和一条旧格式 zstd 会话日志，两个子进程同时 `apply` 触发迁移；A 用 monkeypatch 在 rename 前停住并等 B 完成后放行。修前 `P492a FAIL`（A `errors=1`，`1 file(s) failed`）、P492b 因夹具断言检查了错误字段而红；修正断言后复测，A/B 都 `errors=0`、`filesMigrated=1`、迁移后文件含插件标记且不含旧 `"memory":` 字段、状态已记、迁移目录无任何 `.migrated.tmp.zst` 残留。该支 861→863，全过；相关 `probe-host` ALL PASS、`probe-trust` 21、`probe-dense` 55、`probe-snapshot` 64/64；全仓 211 支 / 9,290 条断言。
> **三、影响面与回滚。** 只改迁移临时文件名与失败清理；迁移条件、zstd 内容格式、状态文件和幂等口径不变。改前备份 `D:\备份\20261217-044100-p492-migrate-tmp\`（`vendor/meow-memory/lib/index.js`、`tools/probe-fusion.mjs`）；`vendor/VENDOR.json` 已重记（meow 47 文件 / 2,613,189 B / 38535fb8c920a9e8）。
> **四、已知问题。** 迁移仍由 `apply()` 异步 fire-and-forget 触发，进程过早退出时迁移可能没跑完（既有行为）；本次只消除并发写同一临时文件导致的迁移失败。

> **发版后维护（2026-12-17，未发版）** · 待补连线队列的陈旧锁接管后，旧持有者会误删新持有者的锁（P491）
> **一、病与改法。** `lib/macro/links.js` 的 `withPendingLock()` 用 `wx` 锁文件串行读改写，但锁文件没有 owner token。慢持有者超过 10 秒后被别的进程当陈旧锁 `unlinkSync` 接管，旧持有者结束时 `finally` 又无条件 `unlinkSync(lock)`，把新持有者的锁删掉，第三个写者于是同时进入，可能互相用旧快照覆盖队列。现在取得锁时把 `pid:时间:随机` token 写进锁文件，释放前只读锁内容，等于自己的 token 才删除。
> **二、判据与读数。** `tools/probe-link-pending.mjs` 新增 P491：monkeypatch `fs.writeFileSync` 在队列写临时文件时把当前锁改陈旧、递归让另一路接管，再模拟 C 建一把新锁；修前旧持有者退出后新锁消失（`kept491:false`，FAIL 1），修后新锁保留且探针 27 条全过（26→27）。相关 `probe-offline-queue` 14、`probe-relink-pass` 21、`probe-fixdebt-real-flow` 14、`probe-audit-hidden` 10、`probe-link-visibility` 10 全过；全仓 211 支 / 9,288 条断言。
> **三、影响面与回滚。** 只改待补连线队列锁的获得与释放；队列格式、过期/上限、工作区归属与补连流程不变。改前备份 `D:\备份\20261217-043413-p491-links-lock\`（`links.js`、`probe-link-pending.mjs`）。
> **四、已知问题。** 取锁等待超过 2 秒仍按既有约定无锁继续（宁可偶发丢一条，不阻塞记忆主功能）；本次只消除旧持有者误删新锁这一条放大竞态的路径。

> **发版后维护（2026-12-17，未发版）** · private 改公开时历史清理失败仍会放行，旧草稿可能随历史泄露（P490）
> **一、病与改法。** `lib/macro/revisions.js` 的 `dropPrivateEraHistory()` 把删除 `memory_revisions` / `memory_validity` 的异常静默吞掉；`lib/macro/defs/update.js` 的 `commitScope()` 先写新可见范围，再调清理，清理失败时仍回报「可见范围已改成 workspace」。现在删除放进同一事务并返回 `{ok, error}`；清理失败时 `commitScope()` 把归属回退为 private 并保留原 `private_since`，回执明说范围没有落盘；`lib/core/owner.js` 的 `record()` 新增可选 `privateSince`，让回退不把 private 起点重置。
> **二、判据与读数。** `tools/probe-scope-change.mjs` 新增 P490a/b/c：用 `BEFORE DELETE ON memory_revisions` 触发器阻断私密旧稿清理，修前 A 回执仍称「已改成 workspace」、scope 变成 workspace、B 的 `memory_read history:true` 能读到旧稿；修后 P490a 回执含「没清掉」且范围保持 private，P490b B 看不到旧稿，P490c 撤掉触发器后重试成功清掉旧稿。该支 35→38，全部通过；相关 `probe-read-history`、`probe-restore-live`、`probe-revision-rotate`、`probe-revision-warn`、`probe-update-private`、`probe-private`、`probe-asof-scope`、`probe-consolidate-scope` 均全过；全仓 211 支 / 9,287 条断言。
> **三、影响面与回滚。** 只改 private→公开的历史清理失败处理与 owner 记录的可选 private_since；正常清理成功路径、公开历史保留口径与其它可见性逻辑不变。改前备份 `D:\备份\20261217-042932-p490-history-scrub\`（`revisions.js`、`update.js`、`probe-scope-change.mjs`、`owner.js`）。
> **四、已知问题。** 若回退 private 的归属写入也失败，范围已改而旧稿仍在，回执会明确警告并提示立刻检查留底表；此时需要人工把范围改回 private 或修好库。

> **发版后维护（2026-12-17，未发版）** · 导出遇到期表读失败时静默丢掉到期日，且只读导出会新建表（P489）
> **一、病与改法。** `lib/macro/expiry.js` 的 `readExpiries()` 用 `readyDb()` 读到期表：一方面它会 `CREATE TABLE IF NOT EXISTS memory_expiry`，让导出这种只读动作在旧库里新建表；另一方面查询异常被 catch 吞掉，返回空或部分 Map，导出时到期日静默丢失。现在改为先查 `sqlite_master`，没有 `memory_expiry` 直接按空处理且不建表；查询失败时 `strict: true` 抛出「到期表 memory_expiry 读不出来，导出暂停：…」，导出调用传 `strict: true`，其余读路径继续降级为空 Map。
> **二、判据与读数。** `tools/probe-export.mjs` 新增 P489a/b/c：把 `memory_expiry` 换成引用缺失表的坏视图，修前导出成功但 `threw:false`；老库无到期表时修前导出会新建表 `hasTable:true`。修后 `probe-export` 88 条全过（85→88），相关 `probe-expiry`、`probe-list`（63/0）全过；全仓 211 支 / 9,284 条断言。
> **三、影响面与回滚。** 只改 `readExpiries()` 的读表方式与新增 `strict` 参数，以及 `exportMemories()` 传入 `strict: true`；到期表结构、保存/清除逻辑与其它调用点行为不变。改前备份 `D:\备份\20261217-042414-p489-expiry-read\`（`expiry.js`、`portability.js`、`probe-export.mjs`）。
> **四、已知问题。** 到期表损坏时导出会直接失败，需要等库恢复或修表后重试；其余读路径仍按降级为空处理，不阻断主流程。

> **发版后维护（2026-12-17，未发版）** · 导出时某层表读失败被静默当空（P488）
> **一、病与改法。** `lib/macro/portability.js` 的 `collectEntries()` 对 `store.list(level)` 的异常用 `rows = []` 静默吞掉；某层表存在但读失败（坏视图/缺列/SQLite 错误）时，导出仍成功但整层记忆悄悄消失，回执条目数少一层。现在先查 `sqlite_master` 判断该层表是否存在：老库确实缺层表仍跳过，表存在但读取失败则抛「<层> 层读不出来，导出暂停：…」。
> **二、判据与读数。** `tools/probe-export.mjs` 新增 P488a/b：真实 SQLite 把 `lesson` 表替换成引用缺失表的同名坏视图，修前导出成功、`threw:false`（FAIL 1/84），修后 `threw:true` 且报 `lesson 层读不出来`；另测缺层表老库仍能正常导出其余层。该支 83→85；相关 `probe-import-coerce`、`probe-import-links`、`probe-redact` 60/60 全过；全仓 211 支 / 9,281 条断言。
> **三、影响面与回滚。** 只改导出收集层数据的错误分支；不改变正常导出、导入、敏感扫描行为。改前备份 `D:\备份\20261217-041947-p488-level-read\`（`portability.js`、`probe-export.mjs`）。
> **四、已知问题。** `readExpiries()` 的同类静默失败（到期时间可能从导出里消失）尚未改，作为后续候选。

> **发版后维护（2026-12-17，未发版）** · meow dense 向量缓存并发保存共用固定 .tmp（P486）
> **一、病与改法。** `vendor/meow-memory/lib/index.js` 的 `denseSaveCache()` 写固定 `denseCacheMeta.path + ".tmp"`；两个进程同时保存同一份向量缓存时会共用同一个临时文件，后写覆盖或移走它，使另一侧 `rename` 报 `ENOENT`、`denseSaveCache()` 静默返回 false 且 `cacheDirty` 保持为真。现在临时名带进程号、时间与随机后缀；失败 catch 只清理自己的临时文件。
> **二、判据与读数。** `tools/probe-dense.mjs` 新增 P486 两条：用临时假模型模块（`pipeline()` 返回固定 2 维向量）加 `opts.vecModule`/`opts.modelDir`/`opts.vecCachePath`，两个子进程用 barrier 让 A 停在 rename 前、B 保存完成后 A 再 rename；修前 A 侧 `dirty=true`（`aCode=2`）、B 正常（`bCode=0`），修后 **56/56 PASS**、A/B 都 `cacheDirty=false`、无 `.tmp` 残留、缓存 JSON 可读。相关 `probe-dense-provision` 15/15、`probe-gold` ALL PASS；该支 53→55；全仓 211 支 / 9,275 条断言。
> **三、影响面与回滚。** 只改 dense 缓存临时文件名与失败清理；缓存格式、指纹、裁剪水位线与读取逻辑不变。改前备份 `D:\备份\20261217-040737-p486-dense-tmp\`（`vendor/meow-memory/lib/index.js`、`tools/probe-dense.mjs`）；`vendor/VENDOR.json` 已随指纹重记。
> **四、已知问题。** 并发保存仍以后完成者覆盖前者（两份缓存结构一致）；崩溃留下的 `.tmp` 文件不会自动清理。

> **发版后维护（2026-12-17，未发版）** · vendor meow 的 backupMemoryDb 备份仍共用固定 .bak.tmp（P485）
> **一、病与改法。** `vendor/meow-memory/lib/index.js` 的 `backupMemoryDb()` 备份时写固定 `${bakPath}.tmp`，每次先无条件 `unlinkSync(tmp)`，再 `VACUUM INTO tmp`、`renameSync(tmp,bakPath)`。两个并发备份会互相删掉同一临时文件，一侧 rename 报 `ENOENT` 并丢失这次备份。现在临时名带进程号、时间与随机后缀；失败 catch 里只清自己的临时文件，再按原逻辑发警告返回 false。
> **二、判据与读数。** `tools/probe-snapshot.mjs` 新增 P485：monkeypatch `fs.renameSync` 并 `syncBuiltinESMExports()`，在外层 `Meow.backupMemoryDb()` 即将 rename 成 `.bak` 时同步重入一次内层备份；修前 `innerOk:true, outerOk:false`、出现 `ENOENT ... .bak.tmp -> .bak`（63 PASS / 1 FAIL），修后 **64/64 ALL PASS**，bakRows=1、无 `.tmp` 残留。相关 `probe-fusion` ALL PASS；该支 63→64；全仓 211 支 / 9,273 条断言。
> **三、影响面与回滚。** 只改 vendor meow 备份临时文件名与失败清理；备份触发条件（mtime 比较）、`VACUUM INTO` 语义与 `.bak` 覆盖顺序不变。改前备份 `D:\备份\20261217-040258-p485-backup-tmp\`（`vendor/meow-memory/lib/index.js`、`tools/probe-snapshot.mjs`）；`vendor/VENDOR.json` 已重记（meow 7225fcc385f7ef6f）。
> **四、已知问题。** 并发备份仍是后完成者覆盖 `.bak`（最终只有一份一致备份）；另外 `index.js:18362` 的 dense cache meta 写 `.tmp` 仍为固定名，留待后续排查。

> **发版后维护（2026-12-17，未发版）** · 导出在归属账读失败时曾静默按公开/无归属处理（P487）
> **一、病与改法。** `lib/macro/portability.js` 的 `readHiddenIds()` 在 `mem_owner` 存在但查询抛错时 catch 后返回空 Set，`readOwnerRows()` 对归属表读取失败也静默跳过；归属表损坏、缺列或暂时锁住时，`exportMemories()` 会把别人的 private 当公开导出，`includePrivate` 或本人导出还会生成缺 owner/scope/visibility 元数据的备份。现在用 `ownerTableExists()` 区分表缺失与读失败：老库没有归属表照常导出；表在但状态检查、主查询或隔离账回退查询失败时抛「归属账 ... 读不出来，导出暂停」。
> **二、判据与读数。** `tools/probe-export.mjs` 新增 P487a/b/c/d：先用真实 `mem_owner` 写入 alice 的 public 与 private，验证 bob 默认导出 entries=1/hidden=1；再把 `mem_owner` 换成只有 id 列的同名表，修前默认导出泄漏 private 且 includePrivate 静默返回（FAIL 2/81），修后两种导出都报错，而老库无 `mem_owner` 表仍照常导出；P487d 再把 `mem_owner` 换成同名坏视图，修前被当作表缺失放过、修后同样抛「归属账读不出来」，83 条全过。该支 79→83；相关 `probe-import-coerce` ALL PASS、`probe-import-links` ALL PASS、`probe-redact` 60/60、`probe-foreign-private` 28 passed/0 failed；全仓 211 支 / 9,279 条断言。
> **三、影响面与回滚。** 只收紧导出与收集条目路径的归属表故障处理；正常导出与无归属表老库行为不变。改前备份 `D:\备份\20261217-041156-p487-export-owner-read\`（`portability.js`、`probe-export.mjs`）。
> **四、已知问题。** 归属表暂时锁住或损坏时导出会直接失败，需要等库恢复或修复后重试；其它直接读取归属账的工具按各自的故障策略处理。

> **发版后维护（2026-12-17，未发版）** · 星图缓存并发保存共用固定临时文件并误删活 .tmp（P484）
> **一、病与改法。** `vendor/dsh-memory-nebula/lib/host/graphcache.js` 的 `saveGraphCache()` 写固定 `file + '.tmp'`，`prune()` 又会删掉目录里所有 `.tmp`；两个进程同时保存同一签名缓存时互踩同一临时文件，一侧 `rename` 会 `ENOENT`，且 `prune()` 可能删掉另一个正在写的临时文件。现在临时名带进程号、时间与随机后缀；write/rename 失败只清自己的临时文件；`prune()` 只清超过 10 分钟、明显是崩溃残留的 `.tmp`。
> **二、判据与读数。** `tools/probe-nebula.mjs` 新增 P484 两条：两个子进程用 barrier 让 A 停在 rename 前、B 完成保存后 A 再 rename；修前 `aCode=1 ... ENOENT rename ...json.br.tmp -> ...json.br`（166/167 PASS），修后 **167/167 PASS**，两个写者都成功、无 `.tmp` 残留、`loadGraphCache` 能读出缓存。相关 `probe-nebula-routes` 4/4、`probe-nebula-hidden` 13/13、`probe-graph` ALL PASS；该支 165→167；全仓 211 支 / 9,272 条断言。
> **三、影响面与回滚。** 只改星图缓存临时文件名、失败清理与 `prune()` 的残留判定；缓存格式、签名、读取和建图逻辑不变。改前备份 `D:\备份\20261217-035800-p484-graphcache-tmp\`（`graphcache.js`、`probe-nebula.mjs`）；`vendor/VENDOR.json` 已随指纹重记。
> **四、已知问题。** 并发写同一签名仍是后完成者覆盖前者；进程崩溃超过 10 分钟的残留 `.tmp` 才会在下一次 `prune()` 被清掉。

> **发版后维护（2026-12-17，未发版）** · vendor meow 信任 marker 的 writeMarker 仍共用临时文件（P483）
> **一、病与改法。** `vendor/meow-memory/lib/index.js` 的 `writeMarker()` 仍用固定 `${target}.tmp` 写临时文件再 rename；两个写者并发对同一工作区调用 `trustWorkspace()` 时共用同一临时文件，后写覆盖前写，一侧 rename 后另一侧可能 ENOENT 或丢更新。现在临时名带进程号、时间与随机后缀，write/rename 失败只清理自己的临时文件并重抛。
> **二、判据与读数。** `tools/probe-trust.mjs` 新增 T12：临时替换 `writeFileSync` 并在写 marker 临时文件时同步重入 vendor 的 `trustWorkspace()`；另开独立临时 home 与原版 marker hash 路径断言。修前 `FAIL T12 ... outerOk:false, source:inner-vendor-race`（20 PASS / 1 FAIL），修后 **21 项判据全部通过**，该支 20→21。相关 `probe-host`、`probe-fusion` ALL PASS；全仓 211 支 / 9,270 条断言。
> **三、影响面与回滚。** 只改 vendor meow 的 marker 临时文件名与失败清理；marker 哈希规则、内容格式、信任判定与目录保护不变。改前备份 `D:\备份\20261217-035500-p483-vendor-trust-tmp\`（`vendor/meow-memory/lib/index.js`、`probe-trust.mjs`）；`vendor/VENDOR.json` 已随指纹重记。
> **四、已知问题。** 进程崩溃可能留下孤立的 `.tmp` marker 文件（不影响信任判断，不阻塞后续唯一临时名写入）。

> **发版后维护（2026-12-17，未发版）** · 信任 marker 并发写入共用临时文件（P482）
> **一、病与改法。** `lib/core/trust.js` 的 `trustWorkspace()` 用固定 `${file}.tmp` 写临时文件再 rename；两个调用方同时写同一工作区 marker 时会共用同一临时文件，后写者覆盖前写者，一侧 rename 后另一侧 rename 可能 ENOENT 或丢更新。现在临时名带进程号、时间与随机后缀，write/rename 失败只清理自己的临时文件并重抛。
> **二、判据与读数。** `tools/probe-trust.mjs` 新增 T7b：临时替换 `writeFileSync` 在首次写 `.json.*.tmp` 时同步重入 `trustWorkspace()` 写同一 marker；修前 outerOk=false/ENOENT FAIL，修后 20 项判据全部通过，该支 19→20。相关 `probe-host` ALL PASS；顺带修正 `tools/probe-fusion.mjs` CD 夹具的 `exec` 为空导致 P467 归属提示误触 CD5，修后 `probe-fusion` ALL PASS。全仓 211 支 / 9,269 条断言。
> **三、影响面与回滚。** 只改 trust marker 写入临时路径与失败清理；trust 判定口径、marker 内容与目录保护不变。改前备份 `D:\备份\20261217-034900-p482-trust-tmp\`（`lib/core/trust.js`、`tools/probe-trust.mjs`、`probe-fusion.orig.mjs`）。
> **四、已知问题。** 临时文件使用进程号+时间+随机数避免同名；进程崩溃可能留下孤立的 `.tmp` marker 文件（不影响信任判断，后续可按前缀清理）。

> **发版后维护（2026-12-17，未发版）** · 共享补交队列等待应答时新入队的写不能被旧快照覆盖（P481）
> **一、病与改法。** `lib/core/client.js` 的共享模式补交队列在 `flushPending()` 先整份读 `pending.jsonl`，等每个网络应答后再用旧快照 `rewritePending()` 整份写回；等待期间别的进程新排入的写会被覆盖丢失。同时 `enqueuePending()` 的去重-追加与 `rewritePending()` 的读改写无锁，临时文件固定为 `${file}.tmp`。现在用带 token 的 `withPendingQueueLock()` 串行化入队与改写，临时名带进程号与随机后缀；补交结束按 requestId 只摘掉成功/已转死信件并回填失败重试记录，期间新入队的条目原样保留。
> **二、判据与读数。** `tools/probe-offline-queue.mjs` 新增 G1：本地 HTTP 服务故意拖延 `/call` 应答，补交等待时再入队一条新写，断言旧条被摘掉、新条仍在队列；修前 FAIL（`queue: []`），修后 14 passed / 0 failed。该支 13→14；相关 `probe-append-torn` 6/6、`probe-serve` 31/31 全过；全仓 211 支 / 9,268 条断言。
> **三、影响面与回滚。** 只改共享模式 `pending.jsonl` 的队列写入与补交合并逻辑；服务端去重、死信、补交顺序与只读豁免不变。改前备份 `D:\备份\20261217-034415-p481-core-pending-queue\`（`lib/core/client.js`、`tools/probe-offline-queue.mjs`）。
> **四、已知问题。** 锁等待超过 2 秒会按原设计降级为无锁写入，极端长时间持锁仍有竞态；锁文件无心跳，进程崩溃留下的锁超过 10 秒由后来者用 token 校验后接管。

> **发版后维护（2026-12-17，未发版）** · 同一秒并发强制快照不能撞到同一份文件（P480）
> **一、病与改法。** `lib/macro/snapshot.js` 的快照与版本档都把临时路径写成 `${file}.tmp`，并对目标文件名只做一次存在性检查再直接覆盖；两个进程同一秒强制取快照时会共用临时文件并落到同一个 `memory-…db`，后写者覆盖前写者（Windows 上实测两份回执都成功指向同一文件）。现在临时名带进程号与随机后缀，目标名用 `openSync(..., "wx")` 独占预留；`force` 抢不到就顺延到下一秒候选，最多 60 个；失败时只清理自己预留的临时文件/目标文件。版本档也走同一套预留与清理逻辑。
> **二、判据与读数。** `tools/probe-snapshot.mjs` 新增 P480：两个子进程同秒并发强制快照，断言两边都 `taken`、两个文件路径不同且都实际存在；修前两份回执指向同一个文件（FAIL），修后 63/63 ALL PASS。该支 62→63；全仓 211 支 / 9,267 条断言。
> **三、影响面与回滚。** 只改快照/版本档的文件名抢占与临时文件路径；快照内容、轮转、坏快照保护与版本档清单口径不变。改前备份 `D:\备份\20261217-034200-p480-snapshot-race\`（`lib/macro/snapshot.js`、`tools/probe-snapshot.mjs`）。
> **四、已知问题。** 仍不解析符号链接/junction；进程崩溃在预留目标后可能留下一个 0 字节快照文件，现有坏快照保护会跳过它并继续存新份，不会把空文件当可用基线。

> **发版后维护（2026-12-17，未发版）** · 待补连线的路径写法变体不能让同一工作区各排各的（P479）
> **一、病与改法。** `lib/macro/links.js` 的 `normWorkspace()` 只做 `trim()`，`belongsToWorkspace()`、`queuePendingEx()` 去重和 `dropPending()` 按区摘除都用原始字符串比较；同一工作区的 `E:\ws`、`e:/ws/`、`E:/ws/./` 会被当成两个工作区，待补连线被判给别区而一直不补、同一条重复排队或摘不掉。现在导出复用 `lib/macro/store.js` 的 `normalizePathText()`（统一分隔符、盘符小写、折叠 `.`/`..`/重复斜杠、去非根尾斜杠），Windows 盘符/UNC 路径比较时再忽略大小写；入队仍保存调用方传入的原始工作区字符串，不改磁盘格式。
> **二、判据与读数。** `tools/probe-link-pending.mjs` 新增 P479a（同一工作区不同写法的两条入队只留一条并刷新备注）、P479b（用另一种写法能摘掉本区欠账）、P479c（归属判断认同一工作区的不同路径写法）；修前 3 条 FAIL，修后 26 条 ALL PASS。该支 23→26；全仓 211 支 / 9,266 条断言。
> **三、影响面与回滚。** 只改待补队列的工作区比较口径；旧队列里已保存的路径原样读取，归一化只用于比较。改前备份 `D:\备份\20261217-033600-p479-link-ws-path\`（`lib/macro/links.js`、`lib/macro/store.js`、`tools/probe-link-pending.mjs`）。
> **四、已知问题。** 只归一化路径文本，不解析符号链接/junction；旧队列中两种写法并存的历史重复条目首次读写后仍可能保留两份（不会丢，新的同条会刷新其中一条），下次清理可合并。

> **发版后维护（2026-12-17，未发版）** · 同一工作区路径写法不同不能把自己的 private 藏给本人（P478）
> **一、病与改法。** `lib/core/foreign-private.js` 的 `normDir()` 只去掉尾斜杠并转小写，未统一 `\`/`/`、`./`/`..` 与重复分隔符；注册表里的工作区路径与 exec cwd 写法不同时，自己的库会被当成“别的工作区”，自己的 private id 被并入 hidden，本人反而看不到自己的私密记忆。现在 `normDir()` 与 `lib/macro/store.js` 的 `normalizePathText()` 同口径：统一分隔符、盘符小写、折叠 `.`/`..`/重复斜杠、保留 UNC 前导 `//`、非根去尾斜杠。
> **二、判据与读数。** `tools/probe-foreign-private.mjs` 新增 P478a（注册表路径写成正斜杠加 `/.`，cwd 用本机反斜杠，断言本人的 private 不进入 foreign hidden）与 P478b（换到另一个工作区仍能挡住该 private）；修前 P478a FAIL（`[p478own0001]`）、修后 28 passed / 0 failed。该支 26→28；全仓 211 支 / 9,263 条断言。
> **三、影响面与回滚。** 只改 `normDir()` 的路径比较口径，不改变 private 读取、缓存与隔离账语义。改前备份 `D:\备份\20261217-032900-p478-foreign-own-path\`（`lib/core/foreign-private.js`、`tools/probe-foreign-private.mjs`）。
> **四、已知问题。** 只归一化路径文本，不解析符号链接/junction 指向的真实目录；同一目录经链接访问仍可能得到不同字符串。

> **发版后维护（2026-12-17，未发版）** · 归属账建索引失败不能拖垮 private 隐藏（P477）
> **一、病与改法。** `lib/core/owner.js` 的 `ensureTable()` 把可选索引 `CREATE INDEX IF NOT EXISTS mem_owner_owner` 失败当成整张归属账失败（旧同名表或视图占用索引名时 `hiddenFor()` 永远读不到 private）；`record()` 又在 `ensureTable()` 失败时提前 `return false`，绕过 P468 的 `mem_owner_lost` 隔离写入。现在索引创建失败只忽略，`record()` 在 `ensureTable()` 失败时仍尽力创建隔离表并写入 private 隔离行，主表写路径保持原样。
> **二、判据与读数。** `tools/probe-fresh-visibility.mjs` 新增 P477a（真实 SQLite 预建同名 `mem_owner_owner` 冲突对象，归属账仍可用、private 仍隐藏）与 P477b（首次 `CREATE TABLE` 抛锁错误时仍写隔离账），该支 17→19；全仓 211 支 / 9,261 条断言。
> **三、影响面与回滚。** 只影响归属账建表失败路径与索引初始化；`mem_owner` 主表写入、P468 隔离、P471/P472/P476 语义不变。改前备份 `D:\备份\20261217-032000-p477-record-early-return\`（`lib/core/owner.js`、`tools/probe-fresh-visibility.mjs`）。
> **四、已知问题。** 数据库整体锁死时隔离表也可能写不进；`ensureTable()` 只会在冷却时间到后重试，期间 private 仍由 `memory_remember` 自动归档兜底，恢复后需重试设回 private。

> **发版后维护（2026-12-17，未发版）** · 主表归属恢复后旧隔离行不能继续遮（P476）
> **一、病与改法。** `hiddenFor()`、`portability.readHiddenIds()`、`foreign-private.readPrivateIds()` 只要在 `mem_owner_lost` 看到 private 行就隐藏，不看主表 `mem_owner` 是否已有同 id 且 scope 已恢复为 workspace/global；主表更新成功但删除旧隔离行失败（或两步之间崩溃）时，隔离行会永久把已公开的条目继续遮住，导出与跨工作区召回也被误挡。现在三处读侧对隔离表都加 `NOT EXISTS (SELECT 1 FROM mem_owner m WHERE m.id = ...)`（`readPrivateIds` 无主表时仍回落旧查询），主表优先于残留隔离行，`hiddenFor/scopeMapFor/ownerLookup/agents/census` 口径一致。
> **二、判据与读数。** `tools/probe-fresh-visibility.mjs` 新增 P476a（`hiddenFor/scopeMapFor/ownerLookup` 均以主表 workspace 为准），该支 16→17；`probe-foreign-private.mjs` 新增 P476b（跨工作区不隐藏主表为 workspace 的同 id），25→26；`probe-export.mjs` 新增 P476c（bob 导出不隐藏，alice 导出 scope/visibility 为 workspace），78→79。修前三条均 FAIL，修后全绿；全仓 211 支 / 9,259 条断言。
> **三、影响面与回滚。** 只改三个读侧对残留隔离行的优先级，不改变“主表没有记录时隔离 private 仍要隐藏”的行为。改前备份 `D:\备份\20261217-031700-p476-lost-shadow\`（`lib/core/owner.js`、`lib/core/foreign-private.js`、`lib/macro/portability.js`、三个探针）。
> **四、已知问题。** 主表一旦有同 id 行，就完全忽略隔离行；如果主表行本身是脏数据（例如 workspace 但实际从未公开过），仍需人工清理归属表。

> **发版后维护（2026-12-17，未发版）** · 隔离 private 的起始时间跟着导出来（P475）
> **一、病与改法。** `lib/macro/portability.js` 的 `readOwnerRows()` 合并 `mem_owner_lost` 时写死 `NULL AS private_since`；从隔离账导出的 private 条目丢了私密起点，导入后 `private_since` 退回创建时间，之后改回 workspace 可能误清更早的公开历史（P472 只修了本库读侧）。现在优先读 `mem_owner_lost` 真实的 `private_since` 列，老库没有该列时 `read()` 的回退 SQL 仍返回 NULL 兼容。
> **二、判据与读数。** `tools/probe-export.mjs` 的 P470 夹具给隔离账插入 `private_since = created_at - 5000`，新增 P475 断言导出 JSONL 的 `private_since` 不退回创建时间；修前 FAIL（got≠want），修后 PASS。该支 77→78，全仓 211 支 / 9,256 条断言；`probe-import-coerce`、`probe-import-links`、`probe-redact` 全过。
> **三、影响面与回滚。** 只改导出读侧列选择与老库回退；导入恢复逻辑不变。改前备份 `D:\备份\20261217-031500-p475-lost-private-since\`（`lib/macro/portability.js`、`tools/probe-export.mjs`）。
> **四、已知问题。** 没有 `private_since` 的老库仍只能导出 NULL，起点无法凭空补出。

> **发版后维护（2026-12-17，未发版）** · 工作区路径先归一，快照不再分成两份（P474）
> **一、病与改法。** `lib/macro/store.js` 的 `dirKeyOf()` 虽把反斜杠改斜杠、盘符小写，却没收掉尾斜杠、重复斜杠和 `.`/`..` 段：同一个工作区用 `E:\proj\`、`E:/proj`、`E:/a/../proj` 会算出不同 key，快照和版本目录各落一份，`snapshot list` 只看到其中一份。现在 `dirKeyOf()` 增加 `path:true` 选项，用 `posix.normalize` 归一（保留 UNC 前导双斜杠和盘符根），`snapshotDir`/`versionDir`/`neighborSuspectPath`/`neighborFixesPath` 统一传入；session id 调用保持原样。
> **二、判据与读数。** `tools/probe-p3-sec.mjs` 新增 P3-21b/c（20→22）：尾斜杠、点段、重复斜杠与基准目录得到同一 key，不同目录仍不同，且快照与版本目录源码都传 `path:true`。该支 22/0 PASS，`probe-snapshot` 62/62 ALL PASS。全仓 211 支 / 9,255 条断言。
> **三、影响面与回滚。** 只改工作区目录键与路径归一处；旧 key 下的快照仍在磁盘上，但升级后清单不会再列出（与 P3-21 首次改 key 的取舍一致）。改前备份 `D:\备份\20261217-031000-p474-workspace-key\`（`lib/macro/store.js`、`lib/macro/snapshot.js`、`tools/probe-p3-sec.mjs`）。
> **四、已知问题。** 已有快照目录不会自动改名迁入新 key；需要找回旧份时按文件名手动查看。

> **发版后维护（2026-12-17，未发版）** · 归属概览与 agent 统计合并隔离账（P473）
> **一、病与改法。** `lib/core/owner.js` 的 `agents()` 与 `census()` 仍只查主表 `mem_owner`；P468 把归属写入失败的 private 条目放进 `mem_owner_lost` 后，这些条目从归属概览、共享矩阵和 agent 统计中消失，`engine.census()` 返回的总数/private 数/owner 数都偏少。现在 `agents()` 用 `UNION ALL` 合并两张表并按 id 去重（主表优先），`census()` 先通过 `sqlite_master` 只读检查表是否存在再合并分组，不建表；老库没有隔离表时仍只统计主表。概览页口径文案同步写明含 `mem_owner_lost`。
> **二、判据与读数。** `tools/probe-scope-change.mjs` 新增 P473a-d（31→35）：造一条主表条目与两条隔离 private 条目并塞入一条同 id 的隔离脏行，断言 `census()` 计入总数/范围/层/owner 数且同 id 不双算、`agents()` 与 `engine.census()` 同样看到隔离账；删掉隔离表后 `census()` 仍只统计主表且不会重新建表。全仓 211 支 / 9,253 条断言。
> **三、影响面与回滚。** 只改归属统计查询与概览页说明，写路径与可见性过滤不变。改前备份 `D:\备份\20261217-030700-p473-census-lost\`（`lib/core/owner.js`、`lib/ui/page.js`、`tools/probe-scope-change.mjs`）。
> **四、已知问题。** 隔离账行若与主表同 id，统计按主表优先，不再计入隔离行；旧库首次只读统计不会补建隔离表。

> **发版后维护（2026-12-17，未发版）** · 隔离归属账也记 private 起点，改范围不再误清公开历史（P472）
> **一、病与改法。** `mem_owner_lost` 建表时没有 `private_since`，`privateSinceOf()` 又只查 `mem_owner`。P468 把归属写入失败的 private 放进隔离账后，`memory_update` 改范围时读到的起点是 0，`dropPrivateEraHistory()` 会按 `since=0` 把这条记忆在 private 之前的公开历史也一并清掉。现在隔离表新增并在老库补列 `private_since`（缺值按 `created_at`/`updated_at` 回填），`record()` 写隔离行时保存/延续起点，`lookupOwners()` 带出该字段，`privateSinceOf()` 在主表无记录时读隔离表。
> **二、判据与读数。** `tools/probe-scope-change.mjs` 新增 P472a-d（27→31）：把一条已有公开历史的 private 行模拟进隔离账后改回 workspace，断言更早的公开版本仍在、private 草稿不进可退旧版、回执点明清的是 private 那段；再用触发器让归属插入失败，断言隔离行仍写入 `private_since`。全仓 211 支 / 9,249 条断言。
> **三、影响面与回滚。** 只改归属旁表结构与查询；无隔离账或旧隔离表缺列的库由 `ensureTable()` 自动补列并回填，读失败按既有策略保守清历史或返回 0。改前备份 `D:\备份\20261217-030300-p472-lost-private-since\`（`lib/core/owner.js`、`tools/probe-scope-change.mjs`）。
> **四、已知问题。** 隔离行若在补列前已丢失原始起点，回填只能取该行创建/更新时间；无法确定精确私密起点时仍按更保守的全清方向处理。

> **发版后维护（2026-12-17，未发版）** · 归属查询合并隔离账，private 巩固摘要不再按公开落库（P471）
> **一、病与改法。** `lib/core/owner.js` 的 `lookupOwners()` 只查 `mem_owner`，P468 把写入失败的 private 记进 `mem_owner_lost` 后，`ownerLookup()/ownersOf()` 仍把隔离账里的条目当成「没有归属」；`consolidateAfterWrite` 的 `anyPrivate` 因此算成 false，把含私密材料的巩固摘要按 `workspace` 落库、带进工作区。现在 `lookupOwners()` 合并两张表：主表优先，隔离行补成 `{scope:'private', visibility:'private', last_editor: owner}`；`ownerLookup()` 失败关闭语义保持不变。
> **二、判据与读数。** `tools/probe-consolidate-scope.mjs` 新增 P471（15→16）：手工把一条 private 材料记进 `mem_owner_lost`（不写 `mem_owner`），再触发巩固摘要，断言摘要已落且其他 agent 的 `memory_search` 看不到私密正文和摘要；P468a 同步改为断言隔离行被读成 private。全仓 211 支 / 9,245 条断言。
> **三、影响面与回滚。** 只改归属读侧查询；无隔离表/隔离表为空的库，查询主表与原有前缀匹配结果不变。旧库若缺 `mem_owner_lost`，`ensureTable()` 会补建空表；若建表失败仍按 `ownerLookup().ok=false` 失败关闭。改前备份 `D:\备份\20261217-030200-p471-owner-lookup-lost\`（`lib/core/owner.js`、`tools/probe-consolidate-scope.mjs`）。
> **四、已知问题。** 隔离表只在主表写失败时产生，不会无故增加常规查询开销；主表与隔离表同时存在同一 id 时以主表为准。

> **发版后维护（2026-12-17，未发版）** · 导出与覆盖导入也要认隔离归属账（P470）
> **一、病与改法。** `lib/macro/portability.js` 的 `readHiddenIds()` 只查 `mem_owner`，默认导出漏藏 `mem_owner_lost` 里别人的 private；`readOwnerRows()` 只从 `mem_owner` 取元数据，导出隔离 private 时会丢 `owner/scope/visibility`；`dropSidecarRows()` 覆盖导入只清 `mem_owner`，旧隔离行会残留并继续隐藏新条目。现在隐藏按两表并集（单表缺失不挡另一张）、归属合并隔离行、覆盖导入清理两张归属表。
> **二、判据与读数。** `tools/probe-export.mjs` 新增 P470a（bob 视角默认导出隐藏 `mem_owner_lost` 中 alice 的 private，`hiddenCount===1`）、P470b（alice 导出带出隔离行的 `owner/scope/visibility`）与 P470c（覆盖导入后旧 `mem_owner_lost` 行为 0），该支 74→77；全仓 211 支合计 9,241→9,244。相关 `probe-import-coerce`、`probe-import-links`、`probe-redact` 60/60、`probe-foreign-private` 25 均通过。
> **三、影响面与回滚。** 只改导出读侧与覆盖导入清理，不改正常写入；旧库缺少 `mem_owner_lost` 时单表查询失败被忽略，行为不变。改前备份 `D:\备份\20261217-025056-p470-portability-lost\`（`lib/macro/portability.js`、`tools/probe-export.mjs`）；回滚按同名路径覆盖或 `git revert`。
> **四、已知问题。** 覆盖导入无归属字段时只清 id 对应的隔离行；外部直接删除或损坏隔离表的兜底仍依赖既有缓存策略。

> **发版后维护（2026-12-17，未发版）** · 跨工作区隐藏 private 时也认隔离归属账（P469）
> **一、病与改法。** `lib/core/foreign-private.js` 的 `readPrivateIds()` 只查 `mem_owner` 表，不读 P468 新增的 `mem_owner_lost` 隔离表；别的工作区归属写入失败、private 被记进隔离表的条目，跨工作区星图扩散与召回时不会被并进 hidden。现在用 `sqlite_master` 判断两张表是否存在，分别读取 `scope='private'` 的 id，用 Set 去重后返回数组。
> **二、判据与读数。** `tools/probe-foreign-private.mjs` 末尾新增 P469 前置（`mem_owner` 挂 BEFORE INSERT 失败触发器，断言 `store.record()` 返回 false 且 `mem_owner_lost` 留有该条）、P469a（从别的工作区 `foreignPrivateIds()` 能读到隔离 id）与 P469b（`filterRecallResult` 将该节点隐藏且 `hiddenHits===1`），该支 22→25；全仓 211 支合计 9,238→9,241。相关 `probe-fresh-visibility` 16、`probe-share` 71、`probe-private` ALL PASS、`probe-p3-sec` 20 均通过。
> **三、影响面与回滚。** 只扩充只读的 `readPrivateIds()`：旧库没有 `mem_owner_lost` 时行为不变，查询失败仍沿用 P465 的上次名单；不新增写入。改前备份 `D:\备份\20261217-030000-p469-foreign-lost\`（`lib/core/foreign-private.js`、`tools/probe-foreign-private.mjs`）；回滚按同名路径覆盖或 `git revert`。
> **四、已知问题。** 隔离表记录被外部删除或库整体损坏时，仍只能依赖既有缓存兜底；本次未改 P465 的缓存策略。

> **发版后维护（2026-12-17，未发版）** · 巩固摘要归属写失败时自动归档，并给归属失败加隔离隐藏账（P468）
> **一、病与改法。** `lib/macro/defs/remember.js` 的 `consolidateAfterWrite()` 在 `memory_remember` 落完摘要后调用 `recordOwnerFor(...)` 却不检查返回值：摘要按材料必须是 private、而归属账写失败时，它以 active 无主状态留在库里，读侧把无归属当公开，别的 agent 用 `status:'all'` 就能搜到摘要小标题。现在归属写入失败会重试一次，仍失败且摘要为 private 时用 `memory_update` 自动标成 archived，且不给旧条追加巩固句。另给 `lib/core/owner.js` 加隔离表 `mem_owner_lost`：`record()` 在 private 归属写入失败时把 id/owner/scope 兜底记下，`hiddenFor()`/`scopeMapFor()` 都读取它，使自动归档的私密条在 `status:'all'` 下也不会被别的 agent 搜到；归属恢复并写成功后删除隔离行。
> **二、判据与读数。** `tools/probe-consolidate-scope.mjs` 新增 P468a（`mem_owner` 挂 BEFORE INSERT 失败触发器，断言 private 巩固摘要自动 archived、无主、别的 agent 搜不到）与 P468b（旧条未被追加巩固句、回执含「私密归属这次没有记上」「没有给旧条追加巩固句」），该支 13→15；`probe-share.mjs` 的 P467a 补验 `status:'all'` 也搜不到，`probe-fresh-visibility.mjs` 的 E1 改为只数 `mem_owner` 建表尝试，仍 16 条。全仓 211 支合计 9,236→9,238。
> **三、影响面与回滚。** 只加隔离表并在 private 归属失败时保护、成功后清理；workspace/global 写入路径和正常归属路径不变。改前备份 `D:\备份\20261217-024500-p468-consolidate-owner-write\`（remember.js、probe）与 `D:\备份\20261217-024800-p468-owner-lost-quarantine\`（owner.js、remember.js、probe）。
> **四、已知问题。** 隔离表写入本身也失败（整库不可写）时仍会退化为无归属；此时回执明说归属没记上且已尝试归档，读侧按既有 fail-open 口径处理。

> **发版后维护（2026-12-17，未发版）** · private 归属记账失败时不再假装写入成功（P467）
> **一、病与改法。** `lib/macro/defs/remember.js` 的 `memory_remember` 写完正文后调用 `recordOwnerFor(...)`，但不看返回值；归属账写失败（或没有 `mem_owner` 行）时，新条仍是 active，回执照旧说写入成功，而别的 agent 查询归属读不到 private 行，会把它当公开记忆搜到。现在 private 的归属记账失败会立即重试一次；仍失败时用 `memory_update` 把新条自动标成 `archived`，并明确说出「私密归属这次没有记上」、后续到期/链接/取代/巩固都没做以及恢复步骤；归档也失败时警告该条仍在 active、可能被搜到；取代分支跳过并说明原因，非 private 的归属失败只提示来源标签缺失。
> **二、判据与读数。** `tools/probe-share.mjs` 新增 P467a（在 `mem_owner` 上挂 BEFORE INSERT 触发器让归属写入失败，断言 private 新条被归档、没有 owner 行、别的 agent 搜不到、回执含「私密归属这次没有记上」与「自动标成 archived」）与 P467b（撤掉触发器后用 `memory_update` 把该条改回 private 并设 active，断言 owner、scope、status 恢复），该支 69→71；`probe-consolidate-scope` 13/13、`probe-private`、`probe-foreign-private` 22 条、`probe-fresh-visibility` 16 条、`probe-scope-change` 27 条全过。全仓 **211 支 / 9,236 条断言**。
> **三、影响面与回滚。** 改 `lib/macro/defs/remember.js`、`tools/probe-share.mjs`、`tools/baselines.json` 与文档；只在归属记账失败或 private 写入失败时改变回执与自动归档，正常写入、可见性与检索行为不变。改前备份 `D:\备份\20261217-023800-p467-private-owner-record\`；回滚按同名路径覆盖或 `git revert` 本轮提交。
> **四、已知问题。** 归属账持续写不进去时，private 新条会保持 archived（数据仍在库里，可用 memory_update 改回），不会冒充 active 公开保存；workspace 归属失败只少来源标签，不会自动归档。

> **发版后维护（2026-12-17，未发版）** · 本工作区归属查询失败时保留隐藏集（P466）
> **一、病与改法。** `lib/core/owner.js` 的 `hiddenFor()` 与 `scopeMapFor()` 在 `mem_owner` 建好后如果某次 SELECT 遇到瞬时锁库或 IO 失败，catch 直接返回空 Set/Map；`buildVisibility()` 会把这一轮的空 hidden/scopes 交给引擎，别 agent 的 private 在这一轮就从可见性里掉出。现在 `createOwnerStore()` 按 self 缓存上一次成功的 hidden，并保留上一次成功的 scope 表；建表重试失败或查询抛错时返回缓存副本，成功查询后更新缓存。此前从未成功读过的库仍返回空名单，不把整库隐藏。
> **二、判据与读数。** `tools/probe-fresh-visibility.mjs` 新增 F1（首次 hiddenFor 返回 private 后把查询打成 `database is locked`，断言 hidden 仍含该 private id）与 F2（同故障下 scopeMapFor 仍保留 private/workspace 分段），该支 14→16；`probe-private`、`probe-foreign-private` 22 条、`probe-scope-change` 27 条全过。全仓 **211 支 / 9,234 条断言**。
> **三、影响面与回滚。** 改 `lib/core/owner.js`、`tools/probe-fresh-visibility.mjs`、`tools/baselines.json` 与文档；只在归属查询失败的异常路径使用缓存，正常读库、改 scope、跨工作区隐藏名单行为不变。改前备份 `D:\备份\20261217-023300-p466-owner-hidden-cache\`；回滚按同名路径覆盖或 `git revert` 本轮提交。
> **四、已知问题。** 从未成功读到过 hidden/scopes 的库在持续损坏时仍只能返回空；缓存只在读失败期间沿用旧名单，查询恢复后按库内最新归属更新。

> **发版后维护（2026-12-17，未发版）** · 别处库/注册表读失败时不丢已挡的 private（P465）
> **一、病与改法。** `lib/core/foreign-private.js` 的 `foreignPrivateIds()` 在别的工作区库读失败（缺失、损坏或断电）时直接 `continue`，随后把新的 `files` 写回缓存，丢掉此前已缓存的 private id；注册表读取失败时还会 `cache.delete(key)`。这两种故障都会让已经挡住的别处 private 从 hidden 掉出。现在库缺失或重读失败时回退到 `known.ids`，并保留旧版本条目让下次继续重试；注册表读失败但有缓存时返回缓存里的全部 id，不再删除缓存。
> **二、判据与读数。** `tools/probe-foreign-private.mjs` 新增 P465 前置及 P465a（库暂时不在仍保留旧名单）、P465b（库损坏重读失败仍保留旧名单）、P465c（注册表坏掉也不丢缓存里的隐藏集合），该支 18→22；`probe-fresh-visibility` 14 条、`probe-p3-sec` 20 PASS / 0 FAIL、`probe-private`、`probe-fusion` 全过。全仓 **211 支 / 9,232 条断言**。
> **三、影响面与回滚。** 改 `lib/core/foreign-private.js`、`tools/probe-foreign-private.mjs`、`tools/baselines.json` 与文档；只在读失败路径回退旧名单，正常读库、fresh 重扫与新登记工作区行为不变。改前备份 `D:\备份\20261217-023300-foreign-private-failure\`；回滚按同名路径覆盖或 `git revert` 本轮提交。
> **四、已知问题。** 从未成功读到过的新库/新注册表没有旧名单可回退，仍只能跳过；已有缓存会在瞬时故障期间维持隐藏，等库恢复后按版本重新核对。

> **发版后维护（2026-12-17，未发版）** · 归属账读不出来时巩固与取代都收手（P464）
> **一、病与改法。** `lib/macro/defs/remember.js` 的 `consolidateAfterWrite` 用 `store.ownersOf(ids)` 判断材料里有没有 private；这个 Map 在归属表读失败时也是空的，于是含 private 的巩固摘要会按 `workspace` 落库。`markSuperseded` 的 `ownerScopeOf` 也把读失败折成 `''`，private 新条取代时可能把可见性未知的旧条当公开旧条继续改。现在巩固前改为严格 `ownerLookup()`：`!ok` 就直接返回「归属账暂时读不出来…这次没有自动落巩固摘要」，不写摘要；`markSuperseded` 改用 `ownerScopeQuery()`，旧条可见性读失败时回「…还没动」并跳过该条。`ownerScopeOf` 保留原返回值给其余调用方。
> **二、判据与读数。** `tools/probe-consolidate-scope.mjs` 新增 P464a（彻底删掉 `mem_owner` 并用缺表 VIEW 让读失败；写含 private 材料后断言没有新摘要、回执说明没落）与 P464b（同故障下 private 新条点名取代公开旧条，断言旧条正文未变、回执含「归属账暂时读不出来」「还没动」），该支 11→13；单跑 `ALL PASS`，`probe-consolidate` 29 条、`probe-supersede` 48 条、`probe-update-private` 26 条、`probe-private` 全过。全仓 **211 支 / 9,228 条断言**。
> **三、影响面与回滚。** 改 `lib/macro/defs/remember.js`、`tools/probe-consolidate-scope.mjs`、`tools/baselines.json` 与文档；只在归属账读失败的异常路径上改为拒绝写摘要/跳过旧条，正常巩固、取代与可见范围不变。改前备份 `D:\备份\20261217-022900-remember-owner-failure\`；回滚按同名路径覆盖或 `git revert` 本轮提交。
> **四、已知问题。** 归属账持续损坏时巩固与取代会明确拒绝，不产出摘要，也不替用户猜可见性；恢复归属账或等冷却重试成功后正常执行。

> **发版后维护（2026-12-17，未发版）** · 改可见范围前先确认归属账真的可用（P463）
> **一、病与改法。** `lib/macro/defs/update.js` 改 scope 时用 `store.ownersOf([fullId]).get(fullId) ?? null`；`lib/core/owner.js` 的 `ownersOf()` 把读库异常吞成空 Map，与「确实没有 owner 记录」无法区分。瞬时读库失败会把别的 agent 的 private 当成无主，允许改可见范围；同时 `commitScope()` 不检查 `store.record()` 的返回值，写归属失败仍回「已改成 workspace」并执行清隐私历史。现在 `owner.js` 新增严格 `ownerLookup(ids)` 返回 `{ ok, map }`（表不可读时 `ok:false`），`ownersOf()` 保留原接口给旧调用方；`update.js` 遇到 `!lookup.ok` 直接返回「归属账暂时读不出来」，`commitScope()` 检查 `record()` 结果，失败回「可见范围这次没有落盘」且不清理历史、不声称只改了范围。
> **二、判据与读数。** `tools/probe-scope-change.mjs` 新增 P463a（触发器让 `mem_owner` 更新失败，回执必须是「可见范围这次没有落盘」且不出现「已改成 workspace」）、P463b（失败后 B 仍读不到）、P463c（`DROP TABLE` + 坏 VIEW 让归属查询失败，更新必须返回「归属账暂时读不出来」且不改 scope），该支 24→27 条；`probe-update-private` 26 条、`probe-private`、`probe-foreign-private` 18/18、`probe-revision-warn` 9 条全过。全仓 **211 支 / 9,226 条断言**。
> **三、影响面与回滚。** 改 `lib/core/owner.js`、`lib/macro/defs/update.js`、`tools/probe-scope-change.mjs`、`tools/baselines.json` 与文档；只收紧改 scope 的失败路径，成功路径与表结构不变。改前备份 `D:\备份\20261217-022500-scope-owner-failure\`；回滚按同名路径覆盖或 `git revert` 本轮提交。
> **四、已知问题。** 归属账持久损坏时 `memory_read` / 搜索仍按既有 fail-open 口径走（P3-33 设计边界）；本轮保证的是此类情况下 `memory_update` 不会越权改 scope，也不会在写失败后清隐私历史。

> **发版后维护（2026-12-17，未发版）** · 归属账建表失败可冷却重试（P462）
> **一、病与改法。** `lib/core/owner.js` 的 `createOwnerStore()` 在 `ensureTable()` 第一次失败后把 `broken` 置成错误串，之后每次调用都直接返回 false；`lib/macro/visibility.js` 的 `storeCache` 又按库路径永久持有这个 wrapper，一次瞬时锁库会让该进程此后的 `hiddenFor()` 一直返回空集（可见性 fail-open，AUDIT P3-33）。现在 `createOwnerStore(db, { clock, retryMs = 2000 })` 给失败加 2 秒冷却：冷却期内直接返回 false，到期自动重试，成功后清空 `broken`/`retryAt`。
> **二、判据与读数。** `tools/probe-fresh-visibility.mjs` 新增 E1（fake db 第一次 `CREATE TABLE` 抛 locked，冷却内不重试，2000ms 后重试成功，建表调用 2 次），该支 13→14 条；`probe-scope-change` 24/24、`probe-export` 与 `probe-private` 全过。全仓 **211 支 / 9,223 条断言**。
> **三、影响面与回滚。** 改 `lib/core/owner.js`、`tools/probe-fresh-visibility.mjs`、`tools/baselines.json` 与文档；只影响归属账建表失败后的重试节奏，成功路径、表结构与可见性口径不变。改前备份 `D:\备份\20261217-022000-owner-retry\`；回滚按同名路径覆盖或 `git revert` 本轮提交。
> **四、已知问题。** 查表失败仍是显式 fail-open（返回空集），本轮只治“瞬时失败被永久放大”；持久损坏的库仍需修库或恢复备份。

> **发版后维护（2026-12-17，未发版）** · 本区没有库时也挡别处 private（P461）
> **一、病与改法。** `lib/macro/visibility.js` 的 `visibilityFor()` 在本工作区还没有 `memory.db`（或归属账打不开）时直接 `if (!store) return exec`，没有去算 `foreignPrivateIds()`；星图默认跨工作区扩散，新工作区第一次召回会把别的工作区 private 条目漏出来。现在无论本地 `store` 是否存在都先算别处的 private：`store` 为空且别处也没有 private 时才原样返回 `exec`；否则用 `buildVisibility(null, self, foreign)` 建一份隐藏集，并与调用方已有的 `visibility.hidden` 做并集、保留原 `scopes`。本地库存在时的旧路径不变。
> **二、判据与读数。** `tools/probe-fresh-visibility.mjs` 新增 D1（本区无库时 `visibilityFor` 的 hidden 含别处 private）与 D2（已有 hidden/scopes 做并集、不丢），该支 11→13 条；单跑 `ALL PASS`，`probe-foreign-private` 18/18、`probe-private` 全过、`probe-p3-sec` 20 PASS / 0 FAIL。全仓 **211 支 / 9,222 条断言**。
> **三、影响面与回滚。** 改 `lib/macro/visibility.js`、`tools/probe-fresh-visibility.mjs`、`tools/baselines.json` 与文档；只补本区无库时跨区 private 的隐藏集，有三段召回与本地库时的现有行为不变。改前备份 `D:\备份\20261217-021600-foreign-private-no-local-db\`；回滚按同名路径覆盖或 `git revert` 本轮提交。
> **四、已知问题。** 无。

> **发版后维护（2026-12-17，未发版）** · 补连队列失败不再一律冒充“队列已满”（P460）
> **一、病与改法。** `lib/macro/links.js` 的 `queuePending()` 只返回 true/false，队列满、写盘失败和参数缺失在调用方眼里都是同一个 false；`linkflow.js` 与 `defs/link.js` 于是统一显示 `补连队列已满（500 条），这条没有排上`，写盘失败会被误报成满队列。现在新增 `queuePendingEx()`，返回 `{ ok, code }`（`queued` / `full` / `write-failed` / `invalid`），并新增 `pendingQueueFailText()` 按原因生成回执；旧 `queuePending()` 仍返回布尔值兼容既有调用。`linkflow.js` 五处补连分支与 `defs/link.js` 两处 action=link 分支改为检查返回值并如实说明失败原因，成功回执原样保留。
> **二、判据与读数。** `tools/probe-link-pending.mjs` 新增 P323h：把 `DSH_HOME` 临时指到一个文件路径让写队列失败，断言 `queuePendingEx` 返回 `code==='write-failed'`、失败文案含“写入失败”且不含“队列已满”；该支 22→23 条，单跑 `ALL PASS`，`probe-fusion` 也全过。全仓 **211 支 / 9,220 条断言**。
> **三、影响面与回滚。** 改 `lib/macro/links.js`、`lib/macro/linkflow.js`、`lib/macro/defs/link.js`、`verify.mjs`（宽限判据改为认 `queuePendingEx(` 调用）、`tools/probe-link-pending.mjs`、`tools/baselines.json` 与文档；只影响补连失败回执的口径与返回值传递，成功排队、队列顺序、去重与持久化语义不变。改前备份 `D:\备份\20261217-021200-p3-23-queue-reason\`；回滚按同名路径覆盖或 `git revert` 本轮提交。
> **四、已知问题。** 无。

> **发版后维护（2026-12-17，未发版）** · 弹窗 HTML 改显式入口，body 字符串只当纯文本（P3-20）
> **一、病与改法。** `vendor/dsh-memory-nebula/lib/web/ui.js` 的 `openModal` 把字符串 `body` 直接写进 `innerHTML`，属于约定式 HTML sink（AUDIT-2026-12-12 P3-20）：一旦调用方把记忆标题、正文或用户输入拼进字符串，就会变成同源脚本注入。现在 `asNode(body)` 对字符串只设 `textContent`；需要 HTML 时必须显式传 `html:`，由新增的 `asHtml(html)` 负责注入，调用方自己用 `esc()`/`escapeHtml()` 处理动态内容。`confirmDialog(message)` 与蓝图 `resolveNodeConflict()` 两处字符串模板已改为传 `html:`，传 DOM 节点的调用点保持原样。
> **二、判据与读数。** `tools/probe-blueprint-ui.mjs` 新增 10g（`openModal` 走 `html !== '' ? asHtml(html) : asNode(body)`、`asNode` 用 `textContent = body` 且不再有 `innerHTML = body`、`asHtml` 存在、两处字符串调用点已改用 `html:`），基线 35→36；`probe-blueprint-ui` 单跑全过、`probe-blueprint` 66 条全过、`probe-words` 全过。全仓 **211 支 / 9,219 条断言**。
> **三、影响面与回滚。** 改 `ui.js`、`blueprint.js`、`tools/probe-blueprint-ui.mjs`、`tools/baselines.json` 与文档；弹窗视觉、按钮与 DOM 节点调用不变，只有字符串 `body` 的语义从“按 HTML 解析”收紧为“纯文本”。改前备份 `D:\备份\20261217-020900-p3-20-modal-html\`；回滚按同名路径覆盖或 `git revert` 本轮提交。
> **四、已知问题。** 若以后有调用方把带标签的字符串留在 `body:` 里，它会被原样显示成文本；需要 HTML 的调用方应改用 `html:` 并自行转义动态内容。

> **发版后维护（2026-12-17，未发版）** · 蓝图画布只渲染 600 个节点（P3-19）
> **一、病与改法。** `vendor/dsh-memory-nebula/lib/web/blueprint-canvas.js` 的 `renderTree()` 把 `state.nodes` 全量生成节点 DOM、连线与同记忆虚线；蓝图节点一多，浏览器主线程会被成千上万个元素和 SVG path 拖死（AUDIT-2026-12-12 P3-19）。现在新增 `BLUEPRINT_NODE_CAP = 600` 与 `pickRenderNodes()`：选中节点与当前查找命中永远保留，它们的上级优先带入，其余节点按原顺序补到 600；布局、连线、同记忆虚线、节点 HTML 全部只处理截断后的 `shown`，`centerOn()` / `fit()` 也使用当轮实际布局。`blueprint.html` / `blueprint.css` 增加「只显示 N / 总数」提示，节点数不超过 600 时输出与旧版一致。
> **二、判据与读数。** `tools/probe-blueprint-ui.mjs` 新增 10e（1000 节点截断为 600、选中 n900 与命中 n700 及其上级保留、小名额下两节点都保住）与 10f（渲染只接 `shown`、HTML/CSS 有截断提示），基线 33→35；`probe-blueprint-ui` 单跑全过、`probe-blueprint` 66 条全过。全仓 **211 支 / 9,218 条断言**。
> **三、影响面与回滚。** 改 `blueprint-canvas.js`、`blueprint.html`、`blueprint.css`、`tools/probe-blueprint-ui.mjs`、`tools/baselines.json` 与文档；只影响蓝图页的画布渲染与提示，节点数据、保存、发布、导入导出与回滚逻辑不变。改前备份 `D:\备份\20261217-020300-blueprint-render-cap\`；回滚按同名路径覆盖或 `git revert` 本轮提交。
> **四、已知问题。** 超过 600 个节点时，未进入画布的那部分不能直接点选或拖动；可通过左侧蓝图列表或画布查找定位（查找命中会被强制显示），数据本身不受影响。

> **发版后维护（2026-12-17，未发版）** · 导入/预览判重只查 id，不整表拉七层正文（P459）
> **一、病与改法。** `lib/macro/portability.js` 的 `importJsonl()` 在 dry-run 和真写两条路径都用 `store.list(level)` 收集现有 id；`store.list()` 发 `SELECT *`，为了判重把七层全部正文读进内存（AUDIT-2026-12-12 P3-24）。现在新增 `idsAtLevel(store, level)`：真实 meow store 有 `store.p()` 时只查 `SELECT id FROM <level>`，无 `p()` 的替身或未建表层仍回退 `store.list(level)`；返回的 id 继续供 `known`、`levelsById`、`allLevelsById` 使用，导入/覆盖/连线恢复语义不变。
> **二、判据与读数。** `tools/probe-export.mjs` 新增 P459a（73→74）：在真实临时库插入一条既有条目并准备“一条已存在 + 一条新条目”的 JSONL，包住 `store.list` 计数后依次调用 dry-run 与带印真写；断言 `listCalls===0`、预览 `wouldInsert=1 / skipped=1`、真写 `inserted=1 / skipped=1`。实测第一次因辅助函数误用 `store.db.p` 回退到旧路，`listCalls=14` 判红；改查 `store.p()` 后 `probe-export` 74 条全过。全仓 **211 支 / 9,216 条断言**；`verify`、`doctor`、`skeleton --check` 全绿。
> **三、影响面与回滚。** 改 `lib/macro/portability.js`、`tools/probe-export.mjs`、`tools/baselines.json` 与文档；只影响 `importJsonl` 的判重读取，预览/真写、覆盖导入、连线恢复与校验结果不变。改前备份 `D:\备份\20261217-020800-p459-import-ids\`；回滚按同名路径覆盖或 `git revert` 本轮提交。
> **四、已知问题。** 导出仍要写全文，自然读取正文；导入路径已不读正文。无。

> **发版后维护（2026-12-17，未发版）** · 现状快照只读元数据，标题为空才补正文（P458）
> **一、病与改法。** `lib/macro/ambient.js` 的 `buildAmbient()` 每轮注入前都要对七层 active 调用 `db.list()`，而 `db.list()` 发 `SELECT *`，把每条正文整表读进内存；实际上 `soul/user/fact/lesson/topic` 只贡献条数和更新时间，`rules` 与 `project` 也只需要标题、重要度、项目名与待办子类（AUDIT-2026-12-12 P3-24）。现在新增 `ambientRows(db, level)`：真实 meow 库有 `db.p` 时按层只查 `id, created_at, updated_at`，`rules` 多取 `importance,title`，`project` 多取 `importance,project,subcategory,title`；没有 `p()` 的替身仍回落 `db.list()`。只有 `rules`/`project` 的标题为空时才由 `fillTitlelessContent()` 按 id 分批补查正文，保证「标题优先、为空才用正文」的旧语义不变。
> **二、判据与读数。** `tools/probe-ambient.mjs` 新增 P458a/P458b（90→92）：带 `p()` 的替身只返回 SQL 点名的列，断言 `buildAmbient` 不调用 `db.list`、不给 `fact` 查 `content`，且 `rules`/`project` 查询包含标题；另断言标题为空时对 `rules`/`project` 各发出 `SELECT id, content` 且输出含回退正文。修前两条都 FAIL；修后 `probe-ambient` 92/92 PASS。全仓 **211 支 / 9,215 条断言**；`verify`、`doctor`、`skeleton --check` 全绿。
> **三、影响面与回滚。** 改 `lib/macro/ambient.js`、`tools/probe-ambient.mjs`、`tools/baselines.json` 与文档；只影响注入的现状快照读取路径，条目计数、隐藏过滤、规矩/项目/待办排序和截断规则不变。改前备份 `D:\备份\20261217-020500-p458-ambient-meta\`；回滚按同名路径覆盖或 `git revert` 本轮提交。
> **四、已知问题。** 标题为空的 `rules`/`project` 行仍需补查一次正文（按 id 分批，避免整表读）；其它层不再接触正文。

> **发版后维护（2026-12-17，未发版）** · 列表第一趟只读元数据，当页再回查正文（P457）
> **一、病与改法。** `lib/macro/list.js` 的 `listPage()` 为了分页逐层调用 `db.list(level, status)`，把七层所有条目的正文整表读进内存后才做状态/归属/隐藏过滤、排序和 `offset+limit` 切页；数据上万后每次列表都把所有正文读一遍（AUDIT-2026-12-12 P3-24）。现在新增 `listMetaRows(db, level, status)`，第一趟只查 `id / status / project / importance / created_at / updated_at` 元数据；原过滤、排序、`total`、过期统计与 `shortIdsOf` 都在元数据上照旧执行，选中当页后再按 id 回查完整行并补齐 `_title / _summary / _expired`。没有把 project 归属规则下推 SQL，因为 `projectMatches` 涉及混合归属、全局标记和自定义语言，交给 JS 可保持语义逐字不变。
> **二、判据与读数。** `tools/probe-list.mjs` 新增 P457a / P457b（61→63）：包住 `db.list` 与 `db.p` 后分页，断言第一趟没有调用 `db.list`、没有不带 `WHERE id` 的整表 `SELECT *`，且捕获到元数据查询；断言 `page.total===3`、当页两条仍带完整 `content` 与非空 `_summary`。修前实测 `FAIL … db.list 7 次`、`FAIL … 元数据查询 0 条`；修后 `probe-list` 63 passed / 0 failed。全仓 **211 支 / 9,213 条断言**；`verify`、`doctor`、`skeleton --check` 全绿。
> **三、影响面与回滚。** 改 `lib/macro/list.js`、`tools/probe-list.mjs`、`tools/baselines.json` 与文档；只影响 `memory_search mode="list"` 的读取路径，项目过滤、隐藏过滤、排序、分页和 `total` 语义不变。改前备份 `D:\备份\20261217-021000-p457-list-meta\`（`lib/macro/list.js`、`tools/probe-list.mjs`）；回滚按同名路径覆盖或 `git revert` 本轮提交。
> **四、已知问题。** 过期统计仍按整批 id 读一遍到期旁表（已由 P456 分批，不随全量正文增长）；其余无。

> **发版后维护（2026-12-17，未发版）** · 到期旁表批量读取按 500 条分片（P456）
> **一、病与改法。** `lib/macro/expiry.js` 的 `readExpiries()` 把去重后的全部 id 放进一条 `IN (?, …)`；SQLite 单语句最多 32766 个变量，列表跨层读到超过这个数量时查询报 `too many SQL variables`，异常又被外层 `catch` 吞掉，函数返回空 Map，所有过期标记静默消失（AUDIT-2026-12-12 P3-24 大批量路径的实缺陷）。现在 `readExpiries` 以 `CHUNK = 500` 分批查询并合并结果，少量 id 的行为不变。
> **二、判据与读数。** `tools/probe-expiry.mjs` 新增 P456 一条（109→110）：给 32,770 个不存在的 id 加一条真实 `exp-a`，断言返回 Map 恰有 `exp-a` 且到期时间正确；修前实测 `FAIL … size=0`（探针红），分批后 ALL PASS。全仓 **211 支 / 9,211 条断言**；`verify`、`doctor`、`skeleton --check` 全绿。
> **三、影响面与回滚。** 改 `lib/macro/expiry.js`、`tools/probe-expiry.mjs`、基线与文档；只影响 `readExpiries` 的批量读路径，少量 id 行为不变。改前备份 `D:\备份\20261217-020000-p456-expiry-chunks\`；回滚按同名路径覆盖或 `git revert` 本轮提交。
> **四、已知问题。** 无。

> **发版后维护（2026-12-17，未发版）** · 蓝图画布布局遇父环不再无限递归（P455）
> **一、病与改法。** `vendor/dsh-memory-nebula/lib/web/blueprint-canvas.js` 的 `layout()` 递归遍历 `children` 时没有访问标记；一旦蓝图节点数据出现父引用成环（旧数据或损坏数据，例如 `A.parentId=B` 且 `B.parentId=A`），根列表为空，兜底循环会沿 `walk()` 无限递归直至栈溢出，整张画布白屏（AUDIT-2026-12-12 P3-19）。现在把布局抽成导出的 `layoutBlueprintNodes(nodes)`，用 `seen` 记录已访问节点，展开子节点前跳过已访问项；环上的节点按叶子落位，环下的子节点仍有坐标，正常无环树的布局保持不变。`createBlueprintCanvas` 内的 `layout` 直接转调该函数。
> **二、判据与读数。** `tools/probe-blueprint-ui.mjs` 新增 10d（31→32 条）：正常父子仍按层向右排；`a→b→a` 二环、挂在环下的 `c` 与自环 `self` 全部不抛错、坐标都是有限数字。全仓 **211 支 / 9,210 条断言**；`verify`、`doctor`、`skeleton --check` 全绿。
> **三、影响面与回滚。** 改 `vendor/dsh-memory-nebula/lib/web/blueprint-canvas.js`、`tools/probe-blueprint-ui.mjs`、基线与文档；只影响蓝图编辑页的画布布局，无环数据布局不变。改前备份 `D:\备份\20261217-014500-p455-canvas-cycle\`；回滚按同名路径覆盖或 `git revert` 本轮提交。
> **四、已知问题。** 无。

> **发版后维护（2026-12-17，未发版）** · 星图 ingest 推送文件加上限，超限先合并不丢旧账（P2-9）
> **一、病与改法。** `vendor/dsh-memory-nebula/lib/host/adapters/ingest.js` 的 `appendIngest` 对每个 provider 的 `ingest/<provider>.jsonl` 只追加不设上限，长期推送会把文件越写越大，每次 `scanSteps` 又整份读入解析（AUDIT-2026-12-12 P2-9）。现在新增 `INGEST_MAX_BYTES = 8 MiB` 与可选 `opts.maxBytes`；追加后会超限时先走 `compactIngestFile`：按 uid 合并重复记录、同 uid 只留最新版，只有唯一记录仍超历史上限时才按最旧先淘汰（至少留一条），临时文件写完后原子替换。未超限仍走普通追加。`appendIngest` 回执新增 `compacted / evicted / bytes / limitBytes`；`nebula.ingest` 把压缩与淘汰数量写进提示，不把丢旧账说成没发生。
> **二、判据与读数。** `tools/probe-nebula.mjs` 新增 P2-9 四条：未超限普通追加并回执上限与字节数、超限按 uid 合并只留最新且不误报淘汰、唯一记录仍超限按最旧淘汰且文件不超上限、推送回执说明压缩与淘汰数量；新探针用临时 `DSH_HOME` 隔离。`probe-nebula` 161→165。全仓 **211 支 / 9,209 条断言**；`verify`、`doctor`、`skeleton --check` 全绿。
> **三、影响面与回滚。** 改 `vendor/dsh-memory-nebula/lib/host/adapters/ingest.js`、`vendor/dsh-memory-nebula/lib/host/nebula.js`、`tools/probe-nebula.mjs`、基线、VENDOR 账与文档；只影响星图 ingest 的 JSONL 推送文件，记忆库与已入库节点不变。改前备份 `D:\备份\20261217-014000-p2-9-ingest-cap\`；回滚按同名路径覆盖或 `git revert` 本轮提交。
> **四、已知问题。** 无。

> **发版后维护（2026-12-17，未发版）** · 待补连线队列满时不挤旧账、不谎报已排队（P3-23）
> **一、病与改法。** `lib/macro/links.js` 的补连队列上限 500 条，旧写法满员时把最老的欠账 `shift()` 掉换新条（AUDIT-2026-12-12 P3-23）；新条挤掉还没补的旧账，用户看不见。现在满队列直接拒绝新条、保留最老的欠账，`PENDING_FULL_TEXT` 统一说「补连队列已满（500 条），这条没有排上」；同一条记忆对再次排队仍只刷新原条目。`linkflow.js` 与 `defs/link.js` 的每个排队分支都检查返回值，拒收时不冒充「已排队」；`pendingReport` 写明队列已满、以及过期的条数。
> **二、判据与读数。** `tools/probe-link-pending.mjs` 新增 P323pre 与 P323a–g 共 8 条（14→22）：满队列拒新条且留最老欠账、同条刷新不增条、面板显示满队列、`memory_link` 与 `memory_update links` 失败不冒充已排队、拒收后旧账仍在、面板点明过期条目；探针同时把 `DSH_HOME` 隔离到临时家目录。全仓 **211 支 / 9,205 条断言**；`verify`、`doctor`、`skeleton --check` 全绿。
> **三、影响面与回滚。** 改 `lib/macro/links.js`、`lib/macro/linkflow.js`、`lib/macro/defs/link.js`、`tools/probe-link-pending.mjs`、基线与文档；只影响补连队列满时的新请求与面板文案，已有欠账照常补连。改前备份 `D:\备份\20261217-012700-p3-23-pending-queue\`（三份原件）；回滚按同名路径覆盖或 `git revert` 本轮提交。
> **四、已知问题。** 无。

> **发版后维护（2026-12-17，未发版）** · 基线门禁收成一份口径（P2-19）
> **一、病与改法。** `verify` 的 A16/A17 与 `doctor` 的「自检基线」段对同一份 `tools/baselines.json` 各写一遍覆盖、条数、耗时预算的判断，而且两边宽严不一：verify 要求预算 ≥ 上次实测两倍且 ≥ 30 秒，doctor 只检查预算非正，30 秒地板没有在体检里拦下来（AUDIT-2026-12-12 P2-19）。`tools/criteria.mjs` 新增 `BASELINE_BUDGET_FLOOR_MS = 30_000`、`BASELINE_BUDGET_FACTOR = 2` 与纯函数 `baselineGate({ listed, counts, budgets, lastMs, version, expectedVersion })`，统一算出版本一致、缺失计数、坏计数、缺失预算、缺失耗时、过紧预算、低于 30 秒的预算和合并后的 `budgetProblems`。`verify.mjs` 的 A16/A17 改读同一个函数（并新增一条判据确认两边都调用 `baselineGate`、30 秒地板与两倍宽裕能被打红）；`tools/doctor.mjs` 的「自检基线」段改读 `criteria.baselineGate()`，把 30 秒地板并入「每支都有耗时预算（不低于 30s）」，不再保留自己的一份手势判断。判定标签、输出行数与原有读数保持不变。
> **二、判据与读数。** `verify.mjs` 的 A16/A17 不再手写 `missingCounts / bad / noBudget / tight / tooSmall`，改为 `criteriaGate.baselineGate(...)`；新增 1 条「verify 与 doctor 共用 criteria.baselineGate」判据（用 29,999ms / 40,000ms 对抗样本确认地板与两倍门槛真的会红）。全仓 **211 支 / 9,197 条断言**；`verify`、`doctor`、`skeleton --check` 全绿。
> **三、影响面与回滚。** 仅改 `tools/criteria.mjs`、`tools/doctor.mjs`、`verify.mjs` 及文档；仅影响自检基线门禁的判定口径，不改任何记忆数据或插件运行时。改前备份 `D:\备份\20261217-012600-p2-19-gate\`（三份原件）；回滚按同名路径覆盖或 `git revert` 本轮提交。
> **四、已知问题。** 无。

> **发版后维护（2026-12-17，未发版）** · AGENTS/CLAUDE 围栏目标不许指向系统目录（P452）
> **一、病与改法。** `macro-memory init/refresh/uninstall --file` 的目标路径只做 `path.resolve()`，没有边界校验：传 `C:\Windows\AGENTS.md` 这类路径会在目标不存在时新建文件，`uninstall` 在文件只剩围栏块时还会 `unlink`（AUDIT-2026-12-12 P3-29，`--file` 可把系统文件当规矩文件改）。`lib/core/agents-file.js` 新增 `isProtectedTarget()`：拒绝盘符根/根目录文件、Windows 的 `SystemRoot`/`ProgramFiles`/`ProgramFiles(x86)`/`ProgramData`，以及 POSIX 的 `/etc`、`/usr`、`/bin`、`/sbin`、`/lib`、`/boot`、`/sys`、`/proc`、`/dev`、`/System`、`/Library`、`/private/etc`、`/private/var`；`resolveTargets()` 去重后逐个校验，`applyBlock`/`removeBlock`/`inspectBlock` 入口也各自校验，命中抛 `MACRO_TARGET_BLOCKED` 并给出中文原因。普通项目目录（`C:\Users\…`、`/home/…`）照常可用。
> **二、判据与读数。** `tools/probe-fence.mjs` 新增 P452a–e 五条：Windows 系统目录与盘符根全拦、Linux 系统目录拦且用户项目放行、Windows 普通用户目录放行、`resolveTargets` 对宿主系统目录抛错并带原因、CLI `uninstall --file` 对系统目录非零退出并说明原因；27→32 条。全仓 **211 支 / 9,196 条断言**；`verify`、`doctor`、`skeleton --check` 全绿。
> **三、影响面与回滚。** 仅改 `lib/core/agents-file.js` 与 `tools/probe-fence.mjs`、文档/基线；只影响 `init/refresh/uninstall` 和 AGENTS/CLAUDE 围栏的显式文件目标，正常项目路径与已有文件行为不变。改前备份 `D:\备份\20261217-012000-p452-agents-target\`（源码与探针原件）；回滚按同名路径覆盖或 `git revert` 本轮提交。
> **四、已知问题。** 无。

> **发版后维护（2026-12-17，未发版）** · systemd Exec 行的字面 `$` 转义（P451）
> **一、病与改法。** Linux 后台 daemon 的 systemd 单元里，`ExecStart=` 会对 `$VAR` / `${VAR}` 做环境变量展开，而 `systemdQuote` 只把 `%` 写成 `%%`；数据目录、工作区或入口脚本路径里含 `$` 时，systemd 会把它当变量名展开，服务起不来（AUDIT-2026-12-12 P3-26）。`lib/core/daemon.js` 把 Exec 参数的转义拆成 `systemdExecQuote()`：先把字面 `$` 写成 `$$`，再走原有 `systemdQuote()`（`%`→`%%`、必要时加引号）；`WorkingDirectory=` 不做环境变量展开，仍只用 `systemdQuote()`，避免路径被错误写成 `$$`。普通不含 `$` 的路径生成结果逐位不变。
> **二、判据与读数。** `tools/probe-p3-sec.mjs` 新增 P451a–c 三条：ExecStart 的 `$`→`$$` / `%`→`%%`、WorkingDirectory 保留 `$`、普通 Linux 路径回归；17→20 条。全仓 **211 支 / 9,191 条断言**；`verify`、`doctor`、`skeleton --check` 全绿。
> **三、影响面与回滚。** 仅改 `lib/core/daemon.js` 与 `tools/probe-p3-sec.mjs`、文档/基线；只影响 Linux systemd 单元渲染，macOS/Windows 与运行中的进程不受影响。改前备份 `D:\备份\20261217-011500-p451-systemd-dollar\`（`lib/core/daemon.js`、`tools/probe-p3-sec.mjs`）；回滚按同名路径覆盖或 `git revert` 本轮提交。
> **四、已知问题。** 无。

> **0.75.0 里程碑** · 隐私与存储边界收紧、可靠写入与聚焦星图（P451–P547）
> **一、新能力与体验。** `memory_graph` 新增只读聚焦卡：按 id 读正文并展示与它直接相连的邻居（默认 6 条，可设 0–40；0 只看卡），沿用可见性与输出脱敏，附可点击的星图深链，不新增工具名、不改常驻手册。大库路径减少整行搬运：列表分页、环境画像与导入查重先读所需元数据或 id，批量到期读取按 SQLite 变量上限分块；星图画布限制渲染节点并终止父链成环，导入文件按 uid 合并设上限；弹窗渲染明确区分受信模板与数据。
> **二、隐私与存储边界。** 归属主表不可用时，写不进去的 private 记忆进入隔离归属账并继续对他人隐藏，读失败保留已知隐藏集，跨工作区、导出、统计与巩固都认这份账；修正了私密记忆的短前缀存在性与缓存侧信道（取代、更新、why、接手链、连线缓存），引擎、桥接扩散与兼容别名出口统一脱敏。数据库、备份、注入、星图树、规则文件、蓝图发布与回滚、快照、会话回收、项目别名及注入预算均拒绝沿工作区内的符号链接或目录联接读写外部；保留工作区根本身是链接的正常用法。管理接口收紧来源、跨站写与浏览器隔离，后台日志和幂等回执不再带出令牌或别人的数据。
> **三、可靠性与一致性。** 临时文件、快照和研究归档改为唯一落点，配置保存串行化，锁只由持有者释放，共享幂等缓存绑定调用者和内容，并发启动与重复请求不再各自执行；待补连线有容量上限、原子改指并保住并发新写入，失败回执不再假报成功。private 归属缺失时拒绝放行，隔离账保留起始时间、最后编辑者与公开历史；导入保持 scope 与 visibility 一致，导出遇读失败不再当空或丢掉到期日，槽位、到期、日志与导入的保存失败明示。版本、信任与迁移入口先只读核对数据库，再决定是否开写。
> **四、判据与读数。** 全仓 **213 支脚本 / 9,461 条断言**（基线合计 9,460，verify 顶层另计 1；0.74.1 为 211 支 / 9,188 条）。新增 P547 存储边界探针覆盖真实 Windows 目录联接下的读、检索、写、注入、树关系与备份，并保留普通工作区和工作区根本身是联接的正对照；其余修复均以对应局部探针的红证与绿证验收。发布前全量 `check-all`、`verify`、`doctor`、`skeleton --check` 与制品/Registry 复核作为发版判据。
> **五、影响面与回滚。** 改动横跨 `lib/core`、`lib/macro`、`vendor/meow-memory`、`vendor/dsh-memory-nebula`、CLI、生成的前端产物、探针与文档；正常本地工作区的工具面与数据兼容，无须手工迁移，使用中的归属隔离账、旁表与索引由新版按需建立。升级前备份正在用的数据库与配置。回滚代码可检出 `v0.74.1` 或按对应提交回退；若新版已产生归属隔离记录，降级前先确认旧版能否识别这些保护，不能把隔离账当成可丢弃的缓存。
> **六、已知问题。** 无已知阻断问题。

> **0.74.1 里程碑** · 星图多路扩散（PPR）与安全收口（P443–P450）
> **一、病与改法。** 借鉴 spatial-memory-engine 的个性化 PageRank，星图召回此前每条路径取最大增益、多路中等强度证据不会叠加；`nebula_recall` 现默认开启 PPR 多路径扩散（damping 0.85、最多 20 轮、子图封顶 500 节点；`NEBULA_PPR=0` 可回滚），直中得分不变，非直中按新旧支撑取大并保留少量 PPR-only 槽位，回执增加 `ppr` 统计与「多条关联共同支撑（PPR）」说明。同步完成七项安全收口：星图扩散不经过别人的 private 节点（P444）、Markdown 导出转义管道符与换行（P445）、蓝图回滚不重建指向缺失记忆的悬空树边（P446）、发布 journal 在目标库消失时隔离留证（P447）、HTTP 500 不回内部错误细节（P448）、蓝图预览透传 `dirName` 且发布历史默认不带全文备份（P449）、离线快照拦截蓝图与挂载入口的全部网络请求（P450）。0.74.1 修正：0.74.0 tag 的发布流水线在「骨架文档与源码同步」一步失败（发版前最后一次编辑 `docs/INTERNAL.md` 后未重生成 `docs/SKELETON.md`），本补丁版同步该文档读数，0.74.0 tag 保留不动。
> **二、判据与读数。** 全仓 **211 支 / 9,188 条断言**；新增 `tools/probe-ppr.mjs` 19 条（默认/非法参数/多路反超/PPR-only 保留位/词面闸/跨工作区/500 节点封顶/开关源码/私有节点隔离）；`probe-regions` 49、`probe-blueprint` 66、`probe-blueprint-ui` 31、`probe-nebula` 161、`probe-entity` 34；统一工具 schema 合计 30,060 B 未增。`verify`、`doctor`、`skeleton --check` 全绿。
> **三、影响面与回滚。** 改动集中在 `vendor/dsh-memory-nebula`（recall.js、index.js、host/http.js、host/blueprint.js、host/nebula.js、web/blueprint.js、web/app.js）、探针与文档；不改表结构、不加工具 schema 参数，正常在线路径不变。回滚 PPR 可设 `NEBULA_PPR=0`，其余按各 P443–P450 记录中的备份路径覆盖或 `git revert` 对应提交。
> **四、已知问题。** 无。

> **0.73.0 里程碑** · 原文锚点与正文指纹：每条记忆都能回答「当时读到的是哪一句」（P442）
> **一、病与改法。** 读到的一段记忆无法证明「当时读到的是哪一句」，正文被外部改过也没人知道。`memory_remember` 新增可选 `source_quote`（原文逐字摘录，≤200 字）与 `source_ref`（出处位置，如 `会话 id msg-7`、`docs/ARCHITECTURE.md:248`），写入时连同宏层旁表 `memory_anchors`（`memory_id / quote / ref / hash / saved_at`，同一个 `memory.db`、`CREATE TABLE IF NOT EXISTS`，与 `memory_slots` 同路数）一起落库；所有经宏层写入、`memory_update` 改写、取代（supersede）与巩固（consolidate）的条目都会记下 `sha256(正文)` 前 12 位，`quote/ref` 用 COALESCE 留给旧值。`memory_read` 多印 `📌 原文锚点：位置 … · 原文「…」` 与 `🔒 正文指纹 <hash>（与宏层写入时一致）`；有人绕过工具直接改库里的正文，再读会印 `⚠ 正文指纹对不上：宏层记录的是 X，现在是 Y——这条正文在宏层记录之后被改过`；老条目没有旁表行就不印这两行（存量不迁移）。旁路同步：蓝图发布改正文时清掉旧锚点快照、回滚时还原，JSONL 覆盖导入清掉旧锚点，不把旧锚点挂到新正文上。`GUIDE_TEXT` 的 `soul=AI` 改为 `soul=AI（自写）`；常驻手册 1,276 → 1,280 字符（上限 1,400，余量 120），README 与插件市场对外数字同步为 1,280。仓库同时清掉历史过程稿：17 份 `docs/PLAN-*.md`、`docs/proto/`、根目录 4 份设计稿与 `macro memory 0.4mac适配改版/`、3 个根目录死产物归档出源码树并写入 `.gitignore`，`.analysis/` 临时目录不再跟踪；`DESIGN.md` 与 `docs/PLAN-0.6.md` 保留为 `verify` 的历史判据底本。
> **二、判据与读数。** 新增 `tools/probe-anchors.mjs` 24 条断言——写入回执与旁表逐字一致、读出锚点与「一致」指纹、无锚点只印指纹、删掉旁表行读不出而正文还在、直改库后 ⚠ 对不上给两个哈希、合法更新刷新指纹且原话保留、短 id / 撞车 / 通配符按字面、supersedes 旧条不误报、形状错拦在写入前且不落库、`content=null` 只印锚点不比指纹。相关回归 26 支全绿；全量 **210 支 / 9,161 条断言**（0.72.0 基线 209 支 / 9,137，+24）；`probe-host` 的 9 个统一工具 schema 体积 19,181 B（< 19,200 红线）；`verify`、`doctor`、`skeleton --check` 全绿。
> **三、影响面与回滚。** 改动集中在 `lib/macro/`（新增 anchors.js；defs/remember.js、update.js、read.js；portability.js；prompt.js）与 `vendor/dsh-memory-nebula/lib/host/blueprint.js`，以及文档与探针；不动 vendor 记忆表结构，新增的宏层旁表在同一个 `memory.db` 里由宏层自建。改前备份 `D:\备份\20261216-205900-anchor-hash\`（六份源码文件）；树同步前备份 `D:\备份\20261216-212516-anchors-sync\`（repo `vendor/VENDOR.json` 与两棵实装树各 18 个被覆盖文件）与 `D:\备份\20261216-213300-anchors-sync2\`（两棵实装树各 10 个文档/基线文件）。单条回滚按报告同名路径覆盖，整体回滚可用 `git revert` 对应提交。
> **四、已知问题。** 无。

> **0.72.0 里程碑** · 反思产出入库、信任门可见化、星图收束与边界修复（P431–P441）
> **一、病与改法。** 这一版把「记忆插件为什么没说话」和「整理结果怎么落到规则」两件事摆到明面上。P431 借鉴 self-improving-agent 的模式晋升：记忆写入支持 lesson 的 `pattern_key`（会以 `pattern:<key>` 关键词随条目保存、检索和导出），`memory_audit {scope:"patterns"}` 只读统计活跃 lesson，跨至少 2 个会话且达到 3 条才提名晋升 rules 的候选，别人的 private 行不计数也不泄漏 id，绝不自动改层级。P432 收紧常驻注入手册（1,276 字符，上限 1,400）补上「先查重、只记长期有用的内容」的防噪声提醒，并让 `memory_audit` 模式列表与 schema 对齐。P440 解决新工作区里容易误解的信任门：未信任工作区仍暂停注入、检索、记忆工具和自动反思，但三语 `external-memory-notice` 现在要求助手在首条可见回复里明确告诉用户「这个工作区的记忆库还没信任、现在读不到也写不进」，并说明在输入框发送 `/meow-trust`（或 CLI 的 `trust`）即可恢复；README、英文 README、SECURITY、OPERATIONS、GLOSSARY、ONBOARDING 同步写明停用范围与恢复方式，不再让用户对着「无需记忆」猜原因。
> **二、星图与体验。** 星图新增数据星云视觉层与像素精灵，并在相机停住后缓存 2D 深空底图（1920×1080 实测 41–43 fps → 60 fps）；根据反馈把背景收敛为中性深黑的极简深空，去掉夸张贴图与紫蓝雾，浅色纸感主题保持原样。P437 修复节点超过 3,000 时悬停/选中点被密度系数一起压暗、聚焦反而近乎消失的问题；P438 修复 `nebula_recall` 扩散命中的可见条目仍在 why/chain 里带出 private 来源标题与短 id 的问题。P434 恢复取代链「库里还有同 8 位前缀兄弟」提醒的计数（P431 后的 `selfHits` 误用完整 id），P435 让邻域注入的 skip 去重只按实际唯一短前缀匹配，不再连坐同 8 位前缀兄弟；P436 让 Windows 计划任务 `/Run` 失败如实返回 `activated:false` 与警告、卸载被活 serve 拒绝时 CLI 返回非零并说明 pid；P439 在 linkflow 的当场与溢出分支用 `fresh` 核对已归档/不存在的完整 id，不再把它排进补连队列；P441 让 JSONL 导入只给真正写入的条目恢复星图连线，跳过已有条目或丢弃重复行时不再改图。README 同时删去与其他插件/方案的对比表格，只保留宏记忆自身的定位、优势与使用边界。
> **三、判据与读数。** 全量 **209 支 / 9,137 条断言**（0.71.0 基线 9,095，+42）；`probe-audit` 106→116、`probe-nebula` 154→160、`probe-trust` 13→19、`probe-fusion` 857→861、`probe-import-links` 19→22、`probe-p3-sec` 15→17、`probe-cli-numbers` 33→36、`probe-neighbor` 157→159、`probe-chain-hidden` 11→12、`probe-nebula-hidden` 10→13、`probe-words` 20→22。每项修复均留有红证与绿证，`verify`、`doctor`、`skeleton --check` 全绿；发版前运行全量 `check-all`，不做无谓重复全量回归。
> **四、影响面与回滚。** 改动集中在 `lib/macro/`（chain、neighbor、linkflow、portability、visibility、dreamledger 等）、`lib/core/`（daemon）、`bin/macro-memory.mjs`、`vendor/meow-memory/`（提示词、索引逻辑）、`vendor/dsh-memory-nebula/`（星图宿主与前端）及文档与探针；不动 SQLite 表结构，不改召回打分公式。各修复的备份保存在 `D:\备份\<时间戳>-sync-before-p<N>`，单条回滚按报告同名路径覆盖，整体回滚可用 `git revert` 对应提交。
> **五、已知问题。** 无。

> **0.71.0 里程碑** · 全面审查 P280–P430（150 项）：多项目、短 id 与边界条件一次收口
> **一、病与改法。** 这一版把跨项目、短 id、可见性、历史旁表与各种参数边界一口气收拢。项目归属全面按逗号拆分、支持共享项目交集与自定义全局标记：项目画像、索引、原文、主题页、search list、why 冲突、版本沿革、错边、导出过滤、星图分组与三维筛选不再拿整串 project 做等值比较，全局标记不再被当作普通项目重复计数或混进项目列表。短 id 在全库与跨层范围先查唯一性：更新、取代、版本链、inject/neighbor/why、链路补连、tree/project 回执在撞车时列出候选并拒绝替选；P416 堵住写前副作用，P417 堵住 why compare 静默取第一条，P425 补上 project group 的 done 枚举，P426 修好工具探针的变量扫描，P420 保证 admin snapshot 先校验 apply 再落盘。历史与旁表保持一致：P415 让重建的 memory_validity 保留 project/keywords/importance 等完整字段，合并、覆盖、恢复、蓝图发布与导出覆盖会同步 expiry/validity/revisions 快照；P408、P424、P428 保证合并拒换时不误标旧条 stale、不把未入库正文写进取代链或密钥告警；P422 让 scope 与 visibility 同步，不会因合并把公开条目静默改窄；P413 导入覆盖时清掉旧星图连线，P414 导出默认按当前 agent 可见范围过滤他人 private；P421 reclaim 只归档根目录普通 .json，拒绝目录、符号链接与非 .json，并在首个合法文件时才创建归档目录。核心通信与边界：P427 requestOnce 在响应中途断开时拒绝 Promise，P429 解释器围栏只认行首结束标记；P430 对齐打包与探针的禁止清单，让 0.70.0 起已随 dsh 包对外发布的 docs/EVAL-CLAIMS.md 不再被误判成内部笔记泄漏；P419 省略 inject 理由时保留旧 reason，P280–P429 同时补齐各处截断余量、真实预算读数、形状错误说明、CLI 缺值与空值守卫。
> **二、判据与读数。** 全量 **209 支 / 9,095 条断言**（0.70.0 基线 8,576，+519）；`probe-arg-shape` 335→374、`probe-project` 227→268、`probe-fusion` 838→849、`probe-audit` 99→106、`probe-expiry` 75→109、`probe-redact` 56→60、`probe-serve` 30→31、`probe-fence` 25→27、`probe-sessions` 22→25、`probe-tools` 24→27。`verify`、`doctor`、`skeleton --check` 全绿；每项修复都有红证（抽掉修复后对应断言转红）。
> **三、影响面与回滚。** 改动集中在 `lib/core/`、`lib/macro/`、`vendor/meow-memory/lib/index.js`、`vendor/dsh-memory-nebula/lib/`、`bin/macro-memory.mjs`、`tools/` 与文档；不动 SQLite 表结构，不改召回打分公式。逐条备份保存在 `D:\备份\<时间戳>-sync-before-p<N>`，单条回滚按报告同名路径覆盖，整体回滚可用 `git revert` 对应提交。
> **四、已知问题。** 无。

> **发版后维护（2026-12-16，未发版）** · 导入跳过或丢弃的条目不再把星图连线带进来（P441）
> `lib/macro/portability.js` 的 `importJsonl` 在提交后把解析出的全部 `entries` 交给 `restoreLinks`，而不是只交真正写入的条目；已有条目以 `overwrite:false` 跳过时，或同一文件里重复 id 的后一行被丢弃时，它们的 `links` 仍会写进星图，造成「没导入却改了图」；`byId` 还会取重复行最后一行的层级，把边挂到错误节点层上。现在导入循环在补齐 `row.id` 后把真正写入的条目收集到 `writtenEntries`，提交后只恢复这些条目的连线；`replaceNodes` 仍只记录被覆盖的旧条目，`levelsById` 仍包含库内已有条目，供新条目连向已有对端。`probe-import-links` 新增 P441a（已有条目跳过时 links 不进图）、P441b（同文件重复行被丢弃时不带边）、P441c（新条目连向已有条目仍成功），19→22；红证 `.analysis/p441-red.log` 2 FAIL（P441a `{"skipped":1,"links":1}`、P441b `{"inserted":1,"skipped":1,"links":1}`），绿证 `.analysis/p441-green.log` 22/22 ALL PASS；相邻 `probe-export`、`probe-import-coerce` 全 PASS。全仓 **209 支 / 9,137 条断言**（0.71.0）；未发版。

> **发版后维护（2026-12-16，未发版）** · 未信任工作区的提示改为强制首条回复告知用户（P440）
> 未信任工作区时，`vendor/meow-memory/lib/index.js` 只在首轮通过 `external-memory-notice` 插入一条模型可见提示，前端不显示为普通消息。旧三语文案结尾写「本提示只出现一次，无需回复」，模型收到后保持沉默，用户只看到「无需记忆/无需反思」，不知道要输入 `/meow-trust`。现在 `vendor/meow-memory/lib/prompts/{zh,en,pt-br}/external-memory-notice.md` 都改为【必须先告诉用户】：模型收到后的第一条回复必须用一句自然的话说明当前工作区自带未信任的外部记忆库（.dsh-meow/）、记忆已暂停；若这是用户自己的项目，在输入框发送 `/meow-trust` 即可恢复（无需重启），若不认识则保持停用；不要静默，也不要只回复「无需记忆/无需反思」。`probe-trust` 新增 T9/T9b、T10/T10b、T11/T11b 六条（三语正向要求 + 不再写无需回复），13→19；全仓 **209 支 / 9,134 条断言**（0.71.0）；未发版。同时把这条隐藏规则写到明面文档：README.md / README.en.md 新增「新工作区记忆暂停？发 `/meow-trust` 恢复」小节（触发条件、现象、`/meow-trust` 或 CLI trust 恢复、无需重启、数据不删除），并补 OPERATIONS 3.1、SECURITY 2、GLOSSARY 信任门、ONBOARDING 第 5 条与 docs/README 导航；校正旧文档里「未信任只影响写 / 只能读 / 撤销后读仍可用」的错误口径（DSH 未信任会暂停注入、检索、整理、读写与全部 `memory_*` 工具，CLI/MCP 引擎同样拒绝读写）。
> **发版后维护（2026-12-16，未发版）** · 写入连线不再把已归档的完整 id 目标排进补连队列（P439）
> `linkflow.resolveIdDetail` 对完整 id 平时直接放行；`applyLinks` 的当场分支和溢出/超时分支都没传 `fresh`，导致已归档的完整 id 目标被当成仍可连，送去 `nebula_link` 后只会收到「找不到这两条记忆」并被排进补连队列、还回报「星图还没建到它」。两处改为 `{ fresh: true }` 核对当前状态，已归档/已删目标直接如实说找不到、不再排队；非 ready 分支与手动 link 原有的 fresh 口径不变。`probe-fusion` 新增 P439a/P439b（4 条，857→861），全仓 **209 支 / 9,128 条断言**（0.71.0）；未发版。
> **发版后维护（2026-12-16，未发版）** · 星图扩散的可见命中不再带出 private 来源（P438）
> 星图出口隐私过滤只检查 hit.id / also / seeds：nebula_recall 的扩散命中在 why 里原样印着前一跳节点的标题与 8 位 id（chain 也带 fromId/fromLabel），而前一跳可能是别人的 private；可见命中若经它扩散而来，标题和短 id 就从「为什么」行漏出去。现在 filterRecallResult 按 hidden 账本摘掉 chain 里的私有来源，受污染的 why 退回通用「关联扩散」；另含 why 文本级隐藏短 id 兜底，可见来源的 why/chain 原样保留。probe-nebula-hidden 新增 H6/H6b/H7（主判据、命中对象双向清理、阴性对照），10→13，全仓 **209 支 / 9,124 条断言**（0.71.0）；未发版。
> **发版后维护（2026-12-16，未发版）** · 大图悬停/选中焦点不再被密度系数压暗（P437）
> 节点数超过 3000 时，2D 星图用 dense=0.085 压低单点亮度，普通点走 alpha 0.62 的实心圆；悬停或选中的点因 isHl/isSel 改走精灵分支，globalAlpha 直接吃 intensity（含 dense=0.085），光晕半径再乘 0.62，结果在真实大库（>3000 节点）里一聚焦反而几乎消失。修复：新增 focused=isSel||isHl，intensity 只对非焦点乘 dense（denseScale=focused?1:dense），光晕缩放同样豁免焦点；普通点保密度压缩，焦点强度恢复 1、光晕保持 1.5 倍。probe-nebula 新增 5.7 两条断言（主判据+抽掉修复的阴性对照），158→160；红证 .analysis/p437-red.log（158/160，2 FAIL）、绿证 .analysis/p437-green.log（160/160），3074 节点合成悬停 centerMax 219→240、截图 p437-fixed-dense-hover-crop.png；相邻 probe-hull 21/21、probe-regions 45/45、probe-routes 4/4、client-ui、check-client-bundle、ui 19/19、blueprint-ui 全 PASS。全仓 **209 支 / 9,121 条断言**（P436 与深黑配色同批收口）；未发版。

> **发版后维护（2026-12-16，未发版）** · 星图深色主题改为中性深黑
> 用户反馈紫蓝底「深紫色不好看，弄成深黑色吧？」。tokens.css 深色 --canvas #05070a、--panel-solid #0d1014、--overlay #12161c、--fg1 #eef1f5 等全部去紫；style.css 深色 body 改 #030405 底 + 两层极淡中性径向光（alpha .055/.035）+ #07090c→#040609→#020304 线性，vignette 改纯黑 .45；浅色纸感主题不动，2D/3D/螺旋共用新底色，交互与渲染逻辑不进热路径。备份 D:\备份\20261216-144643-sync-before-p436-black（7 文件×4）；probe-nebula 158/158，sync-trees×2 与 doctor ALL PASS；断言数未变 **209 支 / 9,119 条**；未发版。

> **发版后维护（2026-12-16，未发版）** · daemon 激活失败与卸载被拒不再谎报成功（P436）
> 两处同一类病：daemon 的 Windows 安装分支把 schtasks /Create 成功当成已启动，不检查随后 /Run 的返回码就报 activated=true；CLI serve --uninstall-agent 又忽略 uninstallDaemon 的 ok/error/livePid，服务仍活着、发现文件没删也打印「已卸载」并退 0。现在 daemon 支持 opts.run 注入（readTaskAction 也接），只有 /Run status=0 才 activated=true，否则写 warning 并 ok=false；uninstall 的 JSON 带 ok 与 livePid/error，CLI 非 JSON 失败明确说未完成并 process.exit(1)，install --json 也带 ok。probe-p3-sec 15→17（P436a/b）、probe-cli-numbers 33→36（P436c/d/e），红绿证 .analysis/p436-*-{red,green}.log；全仓 **209 支 / 9,119 条断言**；未发版。

> **发版后维护（2026-12-16，未发版）** · 邻域去重不再误伤同前缀兄弟（P435）
> `lib/macro/neighbor.js` 的 `neighborBlockOf` 用 `skip.some((one) => sameId(one, bare))` 过滤已注入条目；P363 后短 id 最短 9 位才能区分同前缀兄弟，但 `sameId` 对任意 ≥8 位只比前 8 位，导致 `skip` 里是 9 位唯一短前缀或完整 id 时把共享前 8 位的兄弟一起跳过、邻域漏条。现在 `skip` 用 `Set`，判断改走 `hasSameId(skip, bare)`（8 位旧键继续按前 8 位兼容，9 位以上只按前缀关系匹配）；`probe-neighbor` 新增 P435a/P435b（9 位唯一短前缀与完整 id 两种 skip 都只跳过对应条），157→159，全仓 **209 支 / 9,114 条断言**；未发版。

> **发版后维护（2026-12-16，未发版）** · 星图深空背景收束为极简版
> 星图背景先试过照搬参考图的旋臂粒子（1440px、约 9000 旋臂星点 + 3600 散星、4 层 CSS 星点），又收回成低透明云气版，但用户仍觉得大块紫雾和重复纹理太抢眼。最终把背景降到近乎干净的深空：`html[data-theme='dark'] body` 只保留两层极淡的冷色径向渐变（alpha .14/.11）与深靛线性底（#090918→#060612→#04040b），删掉所有平铺星点、锥形渐变和中心亮斑；`render.js` 的 `nebulaSprite()` 从完整旋臂/核球/细尘精灵简化为 4 团大范围低透明色晕（alpha .030/.026/.020/.018），无亮核、无旋臂、无粒子纹理，`paintNebula` globalAlpha=.5；`#vignette` 只留四周压暗。节点、标签、凹包、连线、筛选、2D 缓存、3D/时间模式与浅色纸感主题均未改。`probe-nebula` 158/158、`probe-hull` 21/21、`probe-regions` 45/45、`probe-client-ui`、`probe-nebula-routes` 4/4、`probe-ui` 19/19、`probe-blueprint-ui`、`check-client-bundle` 全 PASS；断言数仍 **209 支 / 9,112 条**；未发版。

> **发版后维护（2026-12-16，未发版）** · 取代链撞前缀提醒计数修复（P434）
> `lib/macro/chain.js` 的 `successionNote` 用 `selfHits > 1` 判断「库里还有同 8 位前缀的兄弟条」并提醒按开头核对；上一版改短 id 解析时把 `selfHits` 从按 8 位前缀 `shortId(want)` 统计改成按完整 40 位 `targetId` 统计，`prefixState` 对完整 id 恒只命中 1 条，导致撞前缀提醒不出现。现在恢复按 `shortId(targetId)` 计 8 位前缀；`tools/probe-chain-hidden.mjs` 新增 P369g（撞前缀 `selfHits=2` 且回执含「库里还有 1 条 id 前 8 位也是 0mp369aa」「按开头核对过」），11→12，全仓 **209 支 / 9,112 条断言**；未发版。

> **发版后维护（2026-12-16，未发版）** · 星图面板「数据星云」视觉重做
> 按参考「数据星云」优化「宏记忆 · 星图」：深色主题的 2D 星云新增确定性离屏底图（3 条旋臂×116 团云气、中心核球与星芒、暗尘带、1500 颗旋臂细尘与 220 颗近核星屑），随世界原点与缩放绘制；2D 深色清成透明，与 3D/螺旋共同露出 `body` 的 8 层紫蓝星云渐变与两层星点，项目凹包加柔光外描边、节点光晕与 3D 点径/光晕提亮；浅色纸感主题完全保留。2D 星云底图在相机停住后缓存到离屏画布，静止帧不再每帧全屏重绘（同环境实测约 41–43 fps 回到约 60 fps，拖动时仍即时重画）。`probe-nebula` 新增 4 条断言（底图调用、阴性对照、浅色纸底、3D 透明共用），154→158，全仓 **209 支 / 9,111 条断言**；未发版。

> **发版后维护（2026-12-16，未发版）** · 写入防噪声与 audit 模式作用域（P432）
> 注入手册补两处漂移：`memory_remember` 提醒先查重、只记长期有用的决定/事实/教训，闲聊与一次性状态不写；`memory_audit` 的 scope 列表补上 P431 的 `patterns`，并写明 project 查项目名、patterns 查模式。手册压紧措辞后常驻 **1,276 字符**（上限 1,400，留 124 字符余量）；`probe-words` 新增两条口径断言（audit scope 枚举与 schema 完全一致、防噪声提示必须出现），20→22，全仓 **209 支 / 9,107 条断言**；未发版。

> **发版后维护（2026-12-16，未发版）** · lesson 模式标签与候选审计（P431）
> 借鉴 self-improving-agent 的模式晋升：`memory_remember` 为 lesson 新增可选 `pattern_key`（2–40 位小写字母/数字/点/下划线/连字符，以字母或数字开头），只在该 lesson 的 keywords 没有 `pattern:<key>` 时追加该标签（不建旁表，导出/导入/检索天然带着）；非 lesson、非法键、keywords 非数组或关键词已满 24 个时在写入前整次拒绝，不落库。`memory_audit` 新增只读 `scope:"patterns"`：仅统计 active 的 lesson，按 `pattern:<key>` 分组，≥3 条且跨 ≥2 个 `source_session` 才列为晋升 rules 的候选，别人的 private 行不计数也不泄漏 id；只提名、给 `memory_read` 下一步，绝不自动改层级。`pattern_key` 描述与 `memory_audit` 描述收紧，9 个统一工具 schema 体积 19,192 B。判据：`probe-audit` 106→116（新增 P431a–i、d2：schema/拒绝落库/标签写入/同会话不提名/跨会话提名/private 过滤/owner 阳性对照），全量 **209 支 / 9,105 条断言**；未发版。

> **0.70.0 里程碑** · 全面审查 P208–P279（70 项）：参数、预算与限额都要说真话
> **一、病与改法。** 这一版把「给错的参数被 String()/Number() 悄悄当成有效值或默认」「预算与限额截了东西却不说」「回执把没参与计算的旋钮说成用过」三类口子一并收紧。list/search/update/remember/admin/link/project 的形状守卫覆盖非字符串 query 与过滤数组、布尔开关、days/context/k/content_max/min_rel、limit/page/id/budget、restore 与 patch、links 与 note、maxHops 与 pairs、ingest 的 importance 等；坏形状会按真实类型与位置说明，必要时整次拒绝并交代一条都没写/没查。预算收紧保留默认值、坏形状说明与来源；graph/bridge 退回本地时点名星图侧旋钮没参与；limit=0 在 admin 的 why/dream/budget/suspect/projects 和 project 原文、audit 各域中真正不列，同时保留总数与余量；审计在 limit=1/2 时先保住 high 的密钥命中并交代未扫/未列数量；project 审计先数全量再应用 limit；错边建议不超过 20 对并报剩余；整理账、文档预算、近名与路径形分组、同类分词默认 hygiene 概览都补齐余量与全部类别；similar 的 k/content_max、memory_read/search 的 budget、search 的 context 被取整或封顶时会说清按几算；P277 把 session id 放进 session header，多个 core 引擎会话不再共用 unknown 的 searched/fresh 账；P274 同轮补齐扫描已完整时 limit=1 的密钥命中让位问题。
> **二、判据与读数。** 全量 **209 支 / 9,095 条断言**（0.69.0 基线 8,239，+856；含发版后 P280、P281、P282、P283、P284、P285、P286、P287、P288、P289、P290、P291、P292、P293、P294、P295、P296、P297、P298、P299、P300、P301、P302、P303、P304、P305、P306、P307、P308、P309、P310、P311、P312、P313、P314、P315、P316、P317、P318、P319、P320、P321、P322、P323、P324、P325、P326、P327、P328、P329、P330、P331、P332、P333、P334、P335、P336、P337、P338、P339、P340、P341、P342、P343、P344、P345、P346、P347、P348、P349、P350、P351、P352、P353、P354、P355、P356、P357、P358、P359、P360、P361、P362、P363、P364、P365、P366、P367、P368、P369、P370、P371、P372、P373、P374、P375、P376、P377、P378、P379、P380、P381、P382、P383、P384、P385、P386、P387、P388、P389、P390、P391、P392、P393、P394、P395、P396、P397、P398、P399、P400、P401、P402、P403、P404、P405、P406、P407、P408、P409、P410、P411、P412、P413、P414、P415、P416、P417、P418、P419、P420、P421、P422、P424、P425、P426、P427、P428、P429）；`probe-arg-shape` 108→335、`probe-fusion` 807→838、`probe-project` 196→231、`probe-audit` 84→99、`probe-list` 44→51、`probe-neighbor` 139→146、`probe-graph` 73→78、`probe-edge-review` 9→14、`probe-core` 109→113、`probe-dream-panel` 13→16、`probe-spend` 28→30；`verify`、`doctor`、`skeleton --check` 全绿；修复逐条做过红证（抽掉修复后对应断言转红）。P280：`memory_project` 的 `budget` 低于最小可用上限 160 字时，目录视图、`group:"docs"` 和默认画像都按 160 字排却没人说明，甚至把 160 说成「上限」。现在三个出口都会说「budget 给的是 X，低于项目视图的最小可用上限 160 字——这次按 160 字的上限排，回执可能超过你给的 X 字」，`budget:160` 与 `budget:0` 不受影响；`probe-project` 227→231，新增 P280a–d，总 8,580。P281：`memory_admin(action="inject")` 的明细里，`neighbor-skip` 与 `neighbor-suspect` 超过 4 跳只列前 4 个 id，不说还剩几条；现在都补「…还有 N 跳没列」；`probe-injectlog` 83→86，新增 P281a–c，总 8,583。P282：入库检测回执里，`secretNote` 最多列 6 行 / 4 类，`importSecretNote` 最多列 4 类 / 3 条 id，超出的行号、类型与条目从不报余量，回执看起来像全部命中；现在两处截断都追加「…还有 N 行没列（共 M 行）」「…还有 N 类没列（共 M 类）」「…还有 N 条没列（共 M 条）」，`probe-redact` 51→56，新增 P282a–e，总 8,588。P283：`memory_audit` 的 `pending_links.evidence` 最多列 6 对连线，超过 6 对时直接截掉、不说明还有多少条；现在追加「…还有 N 条没列（共 M 条）」，`probe-audit` 99→101，新增 P283a/b，总 8,590。P284：`memory_admin({action:"why"})` 遇到同前缀命中多条时，列表最多列 6 条，超过 6 条却直接截掉、不说明还有几条；现在追加「…还有 N 条没列（共 M 条）」，`probe-arg-shape` 335→337，新增 P284a/b，总 8,592。P285：`memory_remember` 的巩固提示只列前 3 条，却在抬头写「同一件事已经写了 N 条」，`suggest` 与 `merge` 两种提示都不说明剩余条数；现在追加「…还有 N 条没列（共 M 条）」，`probe-consolidate` 15→18，新增 P285a–c，总 8,595。P286：`memory_admin({action:"cost"})` 的增益面板里「最划算」只列前 3 条却不说明余量（同段「白花」早已报「另有 N 条」）；现在追加「（另有 N 条）」，`probe-leverage` 20→22，新增 P286a/b 共 2 条，总 8,597。P287：`memory_audit` 的密钥扫描在上限截断后，未看条目的项目分布被 SQL 和 `topProjects` 双重截到前 3 个，剩余项目没有计数；现在两条分布查询不再提前 LIMIT，证据补「共 N 个项目，只列了前 3 个，另有 M 个没列」，记忆库与草稿两侧同步，`probe-audit` 101→103，新增 P287a/b，总 8,599。P288：`memory_remember` 的自动巩固摘要只取前 3 条材料，超过 3 条不说明余量，整串还在 300 字处静默切断（首行超长时正文与余量说明可能一起消失）；现在超过 3 条追加「…还有 N 条没列（共 M 条）」，首行超长时截首行并注明「首行太长，截掉 N 字没写」，3 条及以下的正常摘要原文不变；`probe-consolidate` 18→22，新增 P288a–d，总 8,603。P289：`memory_admin({action:"snapshot"})` 的会话账面板把前缀分组截到前 5 组、把「没挪成」明细截到前 3 条，两处都不说明省略了多少；现在分别追加「…还有 N 组没列（共 M 组）」「…还有 N 个没列（共 M 个）」，不超限时原文不变；`probe-sessions` 18→22，新增 P289a–d，总 8,607。P290：主题页导航 `topicNavOf` 只用印出来的前 12 条 `page.members` 统计命中与总数，命中第 13–30 条时导航消失、30 条被写成 12 条；现在命中统计与标题总数都按 `page.all` 与 `page.total`，`probe-topic-pages` 40→44，新增 P290a–d，总 8,611。P291：项目画像 `buildProjectProfile` 对已实现（最多 3 条 / 紧凑 2 条）、版本线（4 / 2 个）、待办（3 / 2 条）静默截断，不报还有多少没列；现在分别明说「还有 N 条没列（共 M 条）」「还有 N 个版本没列（共 M 个）」「另有 N 条 active 待办没列（共 M 条）」，未截断时不多话，`probe-project` 231→236，新增 P291a–e，总 8,616。P292：主题页 `buildTopicPages` 的 `orphans` 只按印出来的前 12 条 `page.members` 算「已入页」，30 条成页时把页内 18 条没打印的成员误算成孤儿（返回 23 而非 5）；现在按全量 `page.all` 统计，`probe-topic-pages` 44→46，新增 P292a/b，总 8,618。P293：`normalizeInjectBudget` 对范围内小数静默 `Math.round`（2500.5→2501），越界时又只报取整后的 whole（written=50.5 写成「从 51 夹到 300」）；手改预算文件与工具写回执都沿用。现在小数保留原值并说明「注入预算只认整数」「四舍五入」，取整与越界同时发生时分两步报清；`probe-inject-budget` 41→47（新增 P293a–f），总 8,624。P294：`writeRuntimeInjectBudget` 的回执缺 `present`，`setInjectionBudget` 把刚写入的覆盖段标成「继承」，多次写入也丢合并后的覆盖清单；现在回执带合并后的 `present`（旧覆盖段并新段），刚写的段正确标「覆盖」；`probe-inject-budget` 47→51（新增 P294a–d），总 8,628。P295：现状快照 `buildAmbient` 的项目计数只把 `project` 原样 `trim()` 当项目名，`project="甲,乙"` 被当成单个名字「甲,乙」（或带空格的原样串），同一行重复写 `甲,甲` 还会重复计；现在与 `projects.js` 同口径按 `splitProjectNames` 拆开且同一行内去重，多项目条目每个项目各计一次；`probe-ambient` 74→78（新增 P295a–d），总 8,632。P296：巩固功能的关键词有三处不诚实——`consolidateNote` 把 `kwOf(keywords).slice(0, 6).join('、')` 塞进 `keywords: ['a、b、c']` 变成单个字符串并丢掉第 7 个起，`consolidateSummary` 首行只列前 6 个不提总数，`consolidateAfterWrite` 自动落摘要只传前 8 个（vendor `KEYWORD_CAP=24`）且丢弃 `value.dropped`。现在建议调用逐词独立列出全部关键词，摘要首行写「前 6 个 等 N 个」，自动落摘要传全部关键词并把上游丢参写进回执；`probe-consolidate` 22→27（新增 P296a–e），总 8,637。P298：`expiryAfterWrite` 在显式 `expires_hint` 认不出日期时只回「没有记到期时间」，旧到期行却仍在读侧生效。现在认不出新日期时保留旧行并在回执里标出旧到期提醒日期与 `expires_hint:"none"` 清除方式；`probe-expiry` 75→79（新增 P298a–d），总 8,641。P297：`normalizeBoolArgs` 把非法布尔字符串静默 `slice(0, 24)` 后写进回执，长坏值看起来像原样给的、也不说总字数。现在匹配仍用完整 trim 值，回执超长值保留前 24 字并加 `…（共 N 字）`；`probe-arg-shape` 337→340（新增 P297a–c），总 8,644。P299：`memory_admin({action:"hygiene",kind:"   "})` 的 `guardHygiene` 只判 `trim()` 后为空就返回，没把 `args.kind` 归一成空；星图侧 `args.kind ? [args.kind] : 全部` 把空白串当真值，当成不存在的类别只印「   （0）」，抬头却按全量报数。现在空白串归一成空串，走全部 12 类概览；`probe-fusion` 838→840（新增 P299a/b），总 8,646。P300：导出按项目过滤时 collectEntries 拿整串 row.project 做等值比较，--project 甲 会漏掉 project="甲,乙" 与带空格的多项目条目，导出的备份悄悄少一半；现在按 splitProjectNames 拆开条目项目名、给多个项目名时取并集；`probe-export` 49→53（新增 P300a–d），总 8,650。P301：why 的同题冲突拿整串 project 做等值比较，多项目条目「a,b」与单项目「a」/带空格的多项目条目不算同项目，冲突提醒会漏；现在按 splitProjectNames 判断是否共享项目，两边都无项目仍算同项目；`probe-arg-shape` 340→344（新增 P301a–d），总 8,654。P302：`tools/skeleton.mjs` 枚举 `lib` / `vendor` / `docs` 时依赖 `readdirSync` 原始顺序，Windows 已按名排好而 Linux/macOS 不一定；同一源码生成出的 `docs/SKELETON.md` 字节不同，CI 三平台的 `skeleton --check` 一起红（#446）。现在目录遍历与模块/文档清单一律按路径排序，生成的文档在全平台逐字一致；`probe-ci` 38→39（新增 C29：逆序目录夹具下 `--stdout` 逐字相同），总 8,655。P303：`vendor/meow-memory` 的 `conflictCandidates` 与 `versionSiblings` 把项目归属整串做等值比较，「多项目甲,多项目乙」与「多项目乙」共享项目也被当成不同项目：写新版本时漏掉「另一种说法」冲突提醒，读一条多项目版本时版本沿革断链。现在新增 `projectScopesMeet` 按逗号拆开求共享项目交集（空项目仍是通配，全局标记不与普通项目混），两处都改用它；`probe-fusion` 840→844（新增 P303a–d）、`probe-merge` 62→65（新增 M19/M19b/M19c），总 8,662。P304：`buildAmbient` 的现状串按条数上限截断规矩（3/6 条）、项目（3/5 个）和待办（2/4 条）后只列前几条、不说明还有多少没显示，注入里容易被当成全部；现在三条展示行分别补「共 N 条/个项目，另 M 条/个未列」与「另有 M 条未列」（已过期待办仍单独说明），未截断的小库不误报。`probe-ambient` 78→83（新增 P304a–e），总 8,667。P305：`supersedeAdvice` 默认只取前 3 个冲突/重复候选，suggest 只建议、apply 只自动取代前 3 条时，其余候选被静默略过且回执不说明——5 条冲突只列 3 条会让用户以为已经处理完。现在先取全量候选按去重总数算余量，展示/自动处理仍只动前 3 条，回执明确写「还有 N 条同类候选没列（冲突候选共 C 条、重复候选共 D 条）」，apply 另注明未列条目没被自动取代；`probe-supersede` 33→37（新增 P305a–d），总 8,671。P306：`projects.js` 的 `projectAliasNote` 默认最多提示 2 个项目名，多项目写入里第 3 个起的近名提示被静默截掉，用户会以为剩余名称没有近名；现在循环收集超限近名，末尾补「（还有 N 个项目名没提示：…；这次最多先提示 K 个项目名，要逐个看可拆开 project 分别写。）」，未截断时文案不变；`probe-project` 236→239（新增 P306a–c），总 8,674。P307：`projects.js` 的 `projectSearchMissText` 对多个 miss 名按每名 limit 预截再合并、最终 slice 后不报余量，前名前高分候选还能把后名候选挤光；现在每名按全量候选合并排序后再统一截到 limit，截断时补「还有 N 个近似项目名没列；limit=K」；`probe-project` 239→242（新增 P307a–c），总 8,677。P308：`projects.js` 的 `suggestProjects` 截到 limit 后，`projectSuggestionText` 无法知道还有多少近似名，`memory_project` 名字写错只列前 5 个而不报余量；现在返回数组以不可枚举 `total` 带上总数，建议尾部补「还有 N 个近似名字没列；limit=K」；`probe-project` 242→245（新增 P308a–c），总 8,680。P309：`revisions.js` 的 `applyPatches` 报「找不到 / 出现多次」时引用超过 40 字的 `find` 被静默切成前 40 字，没有省略号与总长；现在走 `findLabel` 写成 `前 40 字…（共 N 字）`；`probe-revision-warn` 6→9（新增 P309a–c），总 8,683。P310：`defs/update.js` 的留底失败 / 轮转清理失败警告把底层错误原文分别截到 180 / 160 字，没有省略号与总长；现在统一 `clipWhy(raw, max)` 写成 `前 max 字…（共 N 字）`；`probe-revision-rotate` 10→12（新增 P310a/b），总 8,685。P311：`defs/link.js` 转述星图失败原话时自连截到 200 字、其它失败截到 120 字，没有省略号与总长；现在统一 `clipWhy(raw, max)` 写成 `前 max 字…（共 N 字）`；`probe-arg-shape` 344→346（新增 P311a/b），总 8,687。P312：`linkflow.js` 的 `resolveIdDetail` 把查读失败原文截到 120 字后塞进 note，没有省略号与总长；现在用 `clipWhy(raw, max)` 写成 `前 120 字…（共 N 字）`；`probe-arg-shape` 346→348（新增 P312a/b），总 8,689。P313：`rerankDegradeNote` 把引擎报错截到 160 字后放进降级说明，没有省略号与总长；现在超长写成 `前 160 字…（共 N 字）`；`probe-rerank` 66→68（新增 P313a/b），总 8,691。P314：`lib/macro/defs/link.js` 的 `muteVerdict` 把批量失败清单里单跳的星图原话截到 70 字，没有省略号与总长；现在用 `clipWhy(..., 70)` 写成 `前 70 字…（共 N 字）`；`probe-arg-shape` 348→350（新增 P314a/b），总 8,693。P315：`lib/macro/expiry.js` 的 `isoDateTime` 解析日期时间不校验分量，`2026-02-30 10:00` 被顺延成 3 月 2 日、`25:00` / `10:60` 被顺延到次日或下一刻；修好校验后非法时间又回退 `isoDate` 变成当天结束。现在带时间形状的输入只走 `isoDateTime`，分量越界或日期不存在直接返回 null；`probe-expiry` 79→83（新增 P315a–d），总 8,697。P316：`memory_search` 的 `project` 收到多元素数组时被融合层直接拒绝，还反过来劝「要跨项目看就分别查」；但工具 schema 与底层引擎早已支持逗号多选，单元素数组也早已归一。现在多元素数组按英文逗号合并成项目串并说明「按逗号串『…』处理了」，常规检索与 `mode:"list"` 都能按项目并集过滤；`probe-round-args` 13→15（R9b 改写为合并查，新增 R9c 逗号串正对照与 P316a 列表用例），总 8,699。P317：`bin/macro-memory.mjs` 的 `cliBool` 承诺 `--name / --name=false / --no-name`，但 `BOOLEAN`/`KNOWN` 漏登记 `--no-pack`、`--no-explain`、`--no-rewrite`、`--no-allow-shrink`、`--no-stale`，传了会被判未知参数退 2（CHANGELOG 自己宣传的 `--no-pack` 也在内）；现在五个否定名都登记并写进帮助。`probe-cli-flags` 25→31（新增 P317a–f，含 `--pack=false` 正对照），`probe-cli-surface` 5/5（73 个已知参数、72 个帮助宣传全部对齐），总 8,705。P318：`parseArgv` 对缺值长参数给 `true`，`cmdExport` 用 `typeof === "string"` 判断 `--project` / `--level` / `--to`，导致 `export --project`、`export --level` 缺值时静默不过滤、导出全部项目/全部层，`export --level=` 静默导出 0 条，`export --to` 缺值改打屏幕；现在这三个参数只要出现就必须是非空字符串，缺值/空值退 1 并说明一条都没导出。`probe-export` 53→61（新增 P318a–h，含合法 project/level 正对照），总 8,713。P319：`parseArgv` 对缺值长参数给 `true`，各命令用 `typeof === "string"` 判断是否给了值，导致 `--cwd` 缺值静默退回进程目录、`--project-dir`/`--data-dir`/`--home-dir`/`--agent` 缺值退回默认、`--level` 缺值默认成 `fact`、`update` 的 `--content`/`--append`/`--status` 等缺值被忽略；现在集中检查所有非布尔非数字参数，缺值点名并退 1，修改类操作一条都不做。`probe-cli-flags` 31→36（新增 P319a–e，含无缺值正对照），总 8,718。P320：`bin/macro-memory.mjs` 的 `--cwd` / `--project-dir` / `--data-dir` / `--home-dir` / `--file` 在 P319 只拦了完全缺值（`true`），显式 `--cwd=` / `--project-dir=` / `--data-dir=` / `--home-dir=` / `--file=` 或纯空白仍静默退回进程目录、默认库目录/配置或默认 `AGENTS.md`；现在这些路径/文件参数一旦出现且值为空或纯空白就报 `--<key> 缺值` 并退 1，合法 `--cwd` 正对照照常运行。`probe-cli-flags` 36→43（新增 P320a–g），总 8,725。P321：`bin/macro-memory.mjs` 的 `parseArgv` 对 `--key=value` 一律存成字符串，消费端 `=== true` 把它们全判假：`import --apply=<印> --dry-run=true` 真的写盘（`dry-run` 判假）、`init --agents=true` 不写 AGENTS.md、`stats --json=true` 仍输出文本。现在所有 `BOOLEAN` 键的等号值按 true/false/1/0/yes/no/on/off 归一成布尔（其它值退 1 并报只认 true/false），同时把 `agents` / `dry-run` / `force` / `open` / `profile` / `install-agent` / `uninstall-agent` 补进 `BOOLEAN`，裸开关不再吞掉后面的命令或参数。`probe-cli-flags` 43→49（新增 P321a–f，含裸 `--json` 正对照），总 8,731。P322：`bin/macro-memory.mjs` 的 `importRewriteNote` 对同一文件内重复 id 只列前 5 条，超过 5 条直接截断、不说明还剩多少；抬头虽报总重复数，逐行明细仍像全部。现在第 6 条起追加「另有 N 条没逐条列出」，5 条及以下原文不变。`probe-import-coerce` 12→14（新增 P322a/b，含 4 条重复正对照），总 8,733。P323：`lib/macro/graphfilter.js` 用静态 GLOBAL_NAMES 只认「全局」/「global」，而引擎 `isGlobalProject` 还认 promptLang 自定义 labels 里的 project.global；用户自定义语言包把项目标成全局时，带 project 过滤的星图节点会被当「属别的项目」丢弃。现在复用 vendor 的 `isGlobalProject` 判断全局，自定义全局标记与普通项目的语义保持一致；`probe-graphfilter` 9→10（新增 P323），总 8,734。P324：项目别名注册表 `project-registry.js` 的 `isGlobalProjectName` 与 `projects.js` 的别名/检索近名提示、`vocab.js` 的 `projectNamesOf` 仍把「全局」/「global」写死，不认 promptLang 自定义 labels 的 `project.global` 标记；自定义语言包把全局标记设为「全齐」时，全局标记能被登记为项目别名并把全局条目改写成普通项目，检索零命中会误报近名项目，词表也把它当项目名并缩窄词表范围。现在都复用 vendor 的 `Meow.isGlobalProject`；`probe-project` 245→248、`probe-vocab` 27→29（新增 P324a–e），总 8,739。P325：星图宿主 `vendor/dsh-memory-nebula/lib/host/graph.js` / `nebula.js` 把全局项目写死为「全局」，不认 meow 的 `global` 别名与 promptLang 自定义 `project.global` 标签。自定义语言包把全局标记设为「全齐」时，跨工作区同项目桥、复合项目主归属、卡片项目列表与单一真源分组都把它当具体项目。现在非热入口 `lib/index.js` 将 `Meow.isGlobalProject` 注入 `LiveEngine`，热载传给 `Nebula`，`graph.js` 增加可选判断器（默认仍认「全局」/「global」），保留空/全局旧口径与热载副本不跨包 import 的约束；`probe-nebula` 128→133（新增 P325a–e），总 8,744。P326：`lib/macro/list.js` 的 `projectMatches` 只做逗号拆词精确匹配，带 `project` 的 `mode="list"` 会把 `project=NULL`、`全局`、`global` 与 promptLang 自定义全局标记（如「全齐」）的条目全排除；普通检索与星图过滤把这些条目视为对任意项目可见，导致同一项目的检索能看到的全局规则 / 事实在列表里消失。现在 `projectMatches` 对 `NULL` 与 `Meow.isGlobalProject(raw)` 直接放行，普通项目名与逗号多选、`*` 和未给 project 的行为保持不变；`probe-list` 51→58（新增 P326a–g，含 `NULL`、三种全局标记与 `*` 正对照），总 8,751。P327：`lib/macro/list.js` 的 `libraryCounts` 把记忆的项目字段按逗号拆词做分布与大小写合并账，只跳过空串，未跳过 `全局` / `global` / `GLOBAL` 与 promptLang 自定义全局标记；`macro-memory stats` 于是把这些标记当项目列进「项目」和「项目名合并」，还能报 `GLOBAL → global` 这种伪别名。现在 `libraryCounts` 用 `Meow.isGlobalProject(name)` 跳过项目桶，总条数 / 分层 / 状态仍把全局与无归属条目计入；`probe-stats-cli` 21→26（新增 P327a–e，含自定义标记与总条数正对照），总 8,756。P328：`vendor/meow-memory/lib/index.js` 的 `dreamStoreProjects`（整理账项目走向 `dreamStoreScale().byProject`）原先只跳过 trim 后为空的项目名，未排除 `isGlobalProject(name)`；`project=全局` / `global` / `GLOBAL` 与 promptLang 自定义 `project.global` 标记都会被算成一个项目键。现在该函数跳过全局标记，`active` / `byLevel` 与普通项目计数不变；`probe-ruler` 104→109（新增 P328a–e，含自定义标记与普通项目 Alpha 正对照），总 8,761。P329：`dreamStoreProjects` 原先把 SQL `GROUP BY project` 的整串直接当项目名累加，`project="Alpha,Gamma"` 会生成一个 `Alpha,Gamma` 键，`project="Beta,全局"` 会把夹带的全局标记留在键里。现在按英文逗号拆开、去掉空串与 `isGlobalProject` 标记后分别计入真实项目（多项目共享的记忆各算一次）；`probe-ruler` 109→110（新增 P329），总 8,762。P330：`vendor/meow-memory/lib/index.js` 的 `buildCoocSyn` 在项目层把 `String(docs[i].project ?? "全局")` 整串当项目键：`Alpha` 与 `Alpha,Gamma` 共享项目却不进同一项目层组，`global`/`全局`/promptLang 自定义全局标记各自成桶，`Beta,全局` 把夹带的标记留在键里，导致同项目跨文档的弱共现证据漏学。现在按英文逗号拆项目、过滤空名与 `isGlobalProject`，无真实项目的条目（null / 空 / 纯全局）统一进同一个全局桶，每个真实项目各收一次；同条层、项目层闭式算法与旧单项目夹具不变。`probe-cooc` 28→32（新增 P330a–d），总 8,766。P331：`vendor/dsh-memory-nebula/lib/host/nebula.js` 的 `projectProfile(name)` 原先用 `String(n.project || "").trim() === project` 整串等值筛选，带 `Alpha,Gamma` 的记忆既不会出现在 Alpha 也不会出现在 Gamma 的画像里，`Alpha,global` 与 `Alpha,全齐` 同样被挡在真实项目之外。现在画像条目按 `splitProjects(n.project, this.isGlobalProject)` 拆项目，成员包含查询项目就收录；无关项目与单一项目对照不变。`probe-nebula` 133→137（新增 P331a–d），总 8,770。P332：`vendor/dsh-memory-nebula/lib/host/nebula.js` 的 `exportReport({scope:"project:<名字>"})` 原先用 `String(n.project || "").toLowerCase() === want` 逐节点整串比较项目字段，带 `Alpha,Gamma` 的记忆不会出现在 Alpha 的范围导出里，`Alpha,global` 同样被漏掉，导出结果看似完整却少条目。现在按 `splitProjects(n.project, this.isGlobalProject)` 拆出的项目成员比较（大小写不敏感，查询值先 trim），无关项目与不存在的范围仍按原逻辑报错；`probe-nebula` 137→141（新增 P332a–d），总 8,774。P333：`vendor/dsh-memory-nebula/lib/host/graph.js` 的跨工作区同项目桥原先用 `A.project === B.project` 整串比较，`Alpha,Gamma` 与 `Alpha`（或 `Alpha,global` 与 `Alpha`）分处不同工作区时共享 Alpha 却不连桥，图里少了本应存在的项目边；现在按 `splitProjects` 拆项目成员、排除全局标记后求共享真实项目，桥理由写 `跨工作区同项目：<共享项目名>`，只共享全局标记的仍不连桥；`probe-nebula` 141→145（新增 P333a–d），总 8,778。P334：`vendor/dsh-memory-nebula/lib/host/graph.js` 的同题旧账（contain）原先用 `String(p.s.project || '') === String(p.l.project || '')` 整串比较项目，`Alpha,Gamma` 对 `Gamma`（共享项目）以及 `global` 对 `全局`（同属全局）都被标成 `why=project`，而自定义全局标记又没传进体检；现在新增 `projectScopesSame`（空归属同属未标项目、两边都是全局算同口径、否则看是否共享真实项目成员），`auditHygieneSteps` 接收 `isGlobalProject`，`Nebula.hygiene()/hygieneAsync()` 和 `share.js` 的切片体检都透传当前判断器；`probe-hygiene` 32→36（新增 P334a–d），总 8,782。P335：`vendor/meow-memory/lib/index.js` 的 `projectScopesMeet` 在两个项目字符串不同时，只要任一方是全局就返回 false；`global` 与 `全局`（含 promptLang 自定义全局标记）同属全局却被当成不同项目，版本沿革（`versionSiblings`）与写前冲突候选（`conflictCandidates`）都被切断。现在两边都是全局算同一口径，全局对普通项目仍不混合；`probe-merge` 65→67（新增 P335a/b，含 Alpha 阴性对照），总 8,784。P336：`vendor/dsh-memory-nebula/lib/host/share.js` 的快照切片 `buildShareSlice` 与 `hidesNode` 原先用整串相等比较 `project`，多项目字段（如 `Alpha,Gamma`）与夹带全局标记（`Alpha,global` / promptLang 自定义 `Alpha,全齐`）会被项目范围漏掉，`hide=project:Alpha` 也会漏藏共享项目的条目，全局别名（`global` / `全局` / 自定义标记）互不相认。现在按 `splitProjects` 的成员判断、复用 `nebula.isGlobalProject`；`probe-nebula` 145→150（新增 P336a–e，含 Beta 阴性对照），总 8,789。P337：`lib/macro/projects.js` 的 `projectIndex` 按逗号拆项目后没有跳过 `Meow.isGlobalProject`，`memory_project(project="*")` 的项目索引把 `全局` / `global` / promptLang 自定义全局标记（如「全齐」）当项目名列进「共 N 个项目名」并计入归属数；`suggestProjects` 还可能把全局标记当近名候选。现在索引跳过全局标记，真实项目与多项目成员计数不变；`probe-project` 248→250（新增 P337a/b），总 8,791。P338：`lib/macro/ambient.js` 的 `buildAmbient` 统计项目层项目分布时只按英文逗号拆名、未跳过 `Meow.isGlobalProject`，每轮注入的现状快照把 `全局` / `global` / promptLang 自定义全局标记（如「全齐」）当项目名显示并计入「共 N 个项目」，混合字段 `Alpha,global` / `Alpha,全齐` 也把标记留下来。现在过滤全局标记，只统计真实项目；`probe-ambient` 83→87（新增 P338a–d，P295d 的旧「全局」正对照改为真实单项目「甲」正对照），总 8,795。P339：`vendor/meow-memory/lib/index.js` 的 `containmentUpgrade`（同题换代）判断「同项目」时直接比较 `projOld !== projNext` 原始字符串，`Alpha` 与 `Alpha,Gamma`（共享 Alpha）、`global` 与 `全局`（同属全局）都被当成不同项目，内容整段包含时不会就地换代，反而重复新增一条；现在改用 `projectScopesMeet(projOld, projNext)`，与版本沿革 / 冲突提醒同口径；`probe-merge` 67→69（新增 P339a/b），总 8,797。P340：`vendor/dsh-memory-nebula/lib/host/nebula.js` 的 `cards()` 项目列表直接使用 `n.project` 整串，`Alpha,Gamma` 被当成一个项目名，`Alpha,全齐` / `Beta,global` 还会把全局标记混进项目列表；现在按 `splitProjects` 展开成员、去重并跳过 `isGlobalProject`，卡片项目列表与项目画像 / 快照切片口径一致；`probe-nebula` 150→151（新增 P340a），总 8,798。P341：`vendor/dsh-memory-nebula/lib/host/entities.js` 的 `entitiesOfNode` 把 `project` 整串当一个项目实体，`Alpha,Gamma` 生成 `project|alpha,gamma`，多项目记忆不会进入 Alpha/Gamma 实体组，`Alpha,AllGlobal` 还把全局标记当项目实体；现在按英文逗号拆成员、跳过空名和 `isGlobalProject`，`graph.js` 把全局判断器传进 `collectEntities`；`probe-entity` 31→34（新增 P341a–c），总 8,801。P342：`vendor/dsh-memory-nebula/lib/host/nebula.js` 的 `truthSources()` 直接拿原始 `n.project` 分组，看板把 `Alpha,Gamma`、`Alpha,全齐` 显示成假项目组名并把项目组数算多；现在优先用 `projectPrimary`，没有就取 `splitProjects` 的第一个非全局成员，纯全局落回工作区；`probe-nebula` 151→152（新增 P342a），总 8,802。P343：`vendor/dsh-memory-nebula/lib/web/space3d.js` 的 `visible()` 用原始 `n.project` 做项目筛选，`Alpha,Gamma` 这类有 `projectPrimary="Alpha"` 的节点在 3D 画布里选 `Alpha` 时被筛掉；新增 `projectMatchesFilter()`，与 2D `projectLabelOf()` 同键（优先 `projectPrimary`，旧图回退原始 `project`），并重跑 `node build.mjs` 确认产物内容未变；`probe-nebula` 152→154（新增 P343a/b），总 8,804。P344：`lib/macro/why.js` 的 `sameProject(a,b)` 只按逗号拆名后比较字面成员，`global` / `全局` / promptLang 自定义 `project.global`（如「全齐」）同属全局口径却互不相认，`memory_admin({action:"why"})` 的同题冲突列表会漏掉另一写法的全局同题条目。现在拆名后若任一侧成员全是全局标记，则两边都是纯全局才同项目（普通项目与纯全局仍不混）；否则仍按共享成员判断，空白归属只和空白成组、夹带全局标记的多项目按普通成员匹配的既有判据不变。`probe-arg-shape` 350→354（新增 P344a–d），总 8,808。P345：`vendor/meow-memory/lib/index.js` 的 `projectList(field)` 原来只对整串判断 `isGlobalProject(field)`，`project:"Alpha,全局"` / `"Gamma,global"` / promptLang 自定义标记混入多项目字段时仍会把全局标记拆成项目名，导致 `projectLabel` 印出 `Alpha/全局`、`projectCovers` 把「全局」当成可筛项目、`db.listProjectNames()` 与注入导引收进全局标记、`groupByProject` 在「全局,Alpha」时以全局为组名、dream project-summary 也混入项目清单。现在 `projectList` 对每个逗号成员 trim 后过滤 `isGlobalProject`，纯全局仍返回空数组，所有调用方口径统一。`probe-arg-shape` 354→358（新增 P345a–d），总 8,812。P346：`lib/macro/topicpages.js` 的局部 `projectList(raw)` 只按逗号拆分并去空，没有过滤全局标记。`buildTopicPages` 以项目为天然边界，纯全局条目（`全局` / `global` / promptLang 自定义 `project.global` 如「全齐」）会聚成伪全局页，多项目字段 `Alpha,全局` / `Alpha,global` / `Alpha,全齐` 还会同时落入真实项目桶与全局桶，跨项目串页并多出孤儿。现在局部 `projectList` 对每个成员过滤 `isGlobalProject`，纯全局条目不建桶（与空 project 一样跳过），夹带全局标记的多项目字段只按真实项目分桶，真实多项目仍各成一页。`probe-topic-pages` 46→49（新增 P346a–c），总 8,815。P347：`lib/macro/list.js` 的 `projectMatches` 在放行 NULL 与整串全局后，对剩余 `project` 字段仍用 `tokensOf(raw)` 原样匹配，没有剔除混合字段里的全局标记；`memory_search({mode:"list", project:"全局"})` 或查询 promptLang 自定义全局标记（如「全齐」）时，会把 `gamma,全局` / `gamma,全齐` 这类只属于 gamma 的条目误收进结果，与普通检索 P345 后的 `projectList` + `projectCovers` 口径不一致。现在 `projectMatches` 对 `tokensOf(raw)` 逐项过滤 `Meow.isGlobalProject` 后再匹配；NULL 与整串全局仍对任意项目过滤可见，查询真实项目 gamma 仍命中混合字段，`*` 与未给 project 口径不变。`probe-list` 58→61（新增 P347a–c），总 8,818。P348：`lib/macro/defs/project.js` 的 `execute` 把 `group:"docs"` 排在项目索引哨兵分支之前，`memory_project({project:"*", group:"docs"})` 与 `project:""` 配 `group:"docs"` 时，`docsOf` 拿哨兵当项目名匹配（`keys === null ? name === project : …`）必得 0 篇，却提前返回 `【*】文档视图（0 篇 / 0 条）…这个项目还没有挂到文档的条目。`，既误报空项目又丢掉索引和「这些参数这次没参与：group」提示。现在文档分支只对非空、非 `*` 的真实项目执行，两个哨兵落回索引分支。`probe-project` 250→253（新增 P348a–c，含真实项目 docs 正对照），总 8,821。P349：`lib/macro/vocab.js` 的 `vocabIndex` 用 `projectNamesOf(project)` 决定词表项目范围，而 `projectNamesOf` 会滤掉全局标记：查 `project:"全局"`（或 promptLang 自定义全局标记）时 `wantedProjects` 变成空数组，被当成没筛项目，词表把普通项目的词也收进来；查普通项目时又排除了 `project:null` 与纯全局条目，但检索走引擎 `projectCovers`，这些条目对所有项目可见，空结果荐词因此和检索可见范围相反。现在先按原始 project 解析查询：纯全局查询只保留纯全局/无主条目，普通项目查询同时保留该项目、共享成员的多项目条目、纯全局/无主条目，不筛项目仍收全部；`tools/probe-vocab.mjs` 的旧 P324d 改写为 P349a（自定义全局标记过滤不再等同不筛），新增 P349b–e 覆盖全局/普通/不存在项目与不筛项目；`probe-vocab` 29→33，总 8,825。P350：`vendor/meow-memory/lib/index.js` 的项目视图、编译器项目段与空回执统计都用 `projectList(r.project).includes(project)` 找项目行；P345 把 `projectList` 改成逐成员过滤全局标记后，纯 `全局`/`global`（或自定义全局标记）返回空数组，`memory_project({project:"全局"})` 在只有 fact/lesson/topic 时误报「这个名字在库里一条都对不上、库里现在一个项目名都没有」，有 project/rules 时靠融合层回退并多出「引擎没找到」提示。现在新增 `projectViewIncludes(field, project)`：查全局标记时只匹配 null/空串/整串全局，查普通项目仍用 `projectList`（`Alpha,全局` 只属于 Alpha）；project/rules 行、编译器项目段、matched 判定和其他层计数统一改用它；`tools/probe-project.mjs` 新增 P350a–e（全局/global 的 fact+lesson 回执、混合项目隔离、普通项目正对照、全局 project/rules 直出不走回退）；`probe-project` 253→258，总 8,830。P351：`lib/macro/defs/project.js` 的 `docsOf`（以及 `rowsOf` 本地回退）用 `keys.has(projectVariantKey(name))` 匹配项目；全局标记在 `resolveQuery` 的 `projectIndex`/`projectGroups` 里被跳过，键只剩目标自身（`global`/`全局`/自定义 `project.global` 互不相等），`memory_project({project:"global", group:"docs"})` 看不到 `全局` 与自定义标记下的文档，而查 `全局` 时 `Alpha,全局` 又会因拆出的 `全局` 命中键、把混合项目长文误收进全局视图。现在新增 `matchesProjectField(rawProject, project, keys)`：全局查询只认空归属或整串 `Meow.isGlobalProject(raw)`，普通项目仍按 `projectList` + 变体键匹配，`rowsOf`/`docsOf` 共用；`tools/probe-project.mjs` 新增 P351a–d（`global`/`全局`/自定义 `全齐` 的文档合并、混合项目隔离、Alpha 正对照）；`probe-project` 258→262，总 8,834。P352：`lib/macro/why.js` 的 `sameProject` 在判断混合项目时把 `splitProjectNames` 拆出的全局标记也拿去求交集：`Alpha,全局` 与 `Beta,全局` 共有的 `全局` 被当成共享项目（`Alpha,global` 对 `Beta,global`、自定义 `全齐` 同理），`memory_admin(why)` 的同题冲突会跨项目误报。现在普通成员匹配前先过滤 `Meow.isGlobalProject(name)`：纯全局别名仍互相认（P344），空白仍只和空白成组（P301），夹带全局标记的混合项目只按共享的真实项目匹配（`Alpha,全局` 对 `Alpha,global` 仍相连，对 `Beta,全局` 不相连）；`tools/probe-arg-shape.mjs` 新增 P352a–d；`probe-arg-shape` 358→362，总 8,838。P353：`lib/macro/graphfilter.js` 的 `projectCoversAny` 把混合项目字段按逗号拆出的全局标记也当项目成员：`alpha,全局` / `alpha,全齐` 会被查询「全局」/ 自定义标记命中，而 P345 后 `projectList` 已逐项过滤全局标记、P347 后本地列表也排除混合字段里的标记，星图过滤与本地检索口径相反。现在混合字段拆分后先过滤 `Meow.isGlobalProject(one)`，仅整串即全局标记的条目对所有项目可见；混合字段里共享的真实项目仍命中，纯全局 / 空归属的可见性不变；`tools/probe-graphfilter.mjs` 新增 P353a–b；`probe-graphfilter` 10→12，总 8,840。P354：`lib/macro/defs/project.js` 的 `docsOf` 只在本次展示行里算短 id 唯一前缀，未展示的同前缀行会让目录印出 `memory_read` 判歧义的 8 位 id；现在改用 `shortIdsOf(db)` 按全库算，无撞车仍 8 位；`tools/probe-project.mjs` 新增 P354a–b；`probe-project` 262→264，总 8,842。P355：`memory_admin(action:"inject")` 开启 `injectLeverage` 后追加的增益账直接读工作区共享 `dream-debug.log` 的 `picks` id8，`readLeveragePanel` 没接 `exec.visibility.hidden`，别的 agent 能在 `最划算`/`白花` 榜单里看到 private 条目的 8 位 id、层名与字数。现在 `readLeveragePanel` 接收 hidden，按全 id/8 位短 id 过滤 pickedRows，被滤条次不进分母并在正文注明「另有 N 条次不在你的可见范围，已略去（不进分母）」，全被滤时单独说明；`probe-inject-hidden` 新增 P355a–d，5→9，总 8,846。 P356：`lib/macro/supersede.js` 的冲突/重复候选把 `memory_search` 返回的完整 id 直接 `slice(0, 8)` 当建议 id8，同秒写入的条目 8 位前缀碰撞时两条候选会印成同一个 id，用户照抄 `supersedes: ['…']` 会命中多条、`markSuperseded` 无法唯一解析。现在加入 `shortenerFor(exec, meowDir)`，按工作区与记忆目录用 `shortIdsOf` + `shortenId` 取最短唯一前缀，冲突/重复候选与建议回执一律使用唯一 id8（DB 不可用时退回 8 位），`supersedeAdvice` 由 `remember` 传入 `meowDir`；`probe-supersede` 新增 P356a–c（两重复候选、两冲突候选、真实 remember 回执），37→40，总 8,849。 P357：`lib/macro/why.js` 的解释回执用 `short(id)=id.slice(0,8)` 印记忆 id，8 位前缀碰撞时歧义列表会把两条印成同一个标签，正文抬头与同题冲突列表也都给出无法唯一执行的短 id，冲突指引还让人照抄去 `memory_update(id, status:"stale")`。现在 `buildWhy` 建库后算一次全库 `shortIdsOf`，歧义列表、抬头、冲突行都用 `shortenId` 取最短唯一前缀，提示改为照回显的唯一前缀或整条 id 再问；`probe-arg-shape` 新增 P357a–c，362→365，总 8,852。 P358：`lib/macro/tree.js` 的 `treeNote` 用 `short(id)=String(id).slice(0,8)` 标蓝图树父/子节点，同批发布节点 8 位前缀常撞车，回执会把不同父/子印成同一个短 id，末尾却让人照常用 `memory_update`。现在 `treeNote` 利用已有只读连接，经 `shortIdsOf` 一次算出全库唯短前缀、`shortenId` 输出父/子标签，连接照旧 finally 关闭；`probe-blueprint` 新增 P358，58→59，总 8,853。 P359：`lib/macro/projects.js` 的 `sampleText` 把项目索引样例 id 截成 8 位，而索引明确提示用 `memory_update` 改 project；同前缀碰撞时照抄该 id 会命中多条。现在 `projectIndex` 经 `shortIdsOf` 算全库唯短前缀并给样例带 `shortId`，`sampleText` 优先用它，索引、近名提示、候选与检索零提示统一修好；`probe-project` 新增 P359，264→266，总 8,855。 P360：`lib/macro/neighbor.js` 的 `neighborBlockOf` 用 `suspect.has(bare)` 精确匹配错边账的 8 位键，而 `nebula_recall` 回执经 `uidOf` 后 `bare` 是完整 raw id，生产路径上已连标的边永远压不住；现在 `hasSameId` 按 `sameId` 的 ≥8 位前缀口径认亲，探针夹具改用完整 id，`probe-neighbor` 新增 P360a/b，146→148，总 8,857。 P361：`memory_remember` 的取代/巩固回执仍把 id 截成固定 8 位，同前缀条目在旧条目列表、可照抄的 `supersedes` 与旧条取代/巩固句里撞成同一个 id。现在导出 `shortenerFor` 并用全库唯短前缀生成 `shortOf`，传给 `markSuperseded` 和 `consolidateAfterWrite`，回执与旧条正文统一用唯一前缀；`probe-supersede` 新增 P361a–d，40→44，总 8,861。 P362：`lib/macro/dreamledger.js` 的整理账里 `conflictPairs` 的 `a`/`b` 是 `uniqueShortIdsAmong` 算出的唯一前缀（可超过 8 位），但 `conflictSettledOf` 把读回的条目按 8 位建桶，`rowFateOf` 拿长前缀去查永远落空，上一轮报过、这轮还在且没动过的条目会被误报成「查不到了（归档或删除）」。现在 `rowFateOf(id, rows, prevAt)` 直接对本次 `readRowsByIds` 读回的完整行按前缀匹配（按完整 id 去重），0 条才说查不到，多于 1 条说短 id 撞了；`probe-dream-panel` 新增 P362，16→17，总 8,862。 P363：`lib/macro/neighbor.js` 的错边账与修过账把唯一前缀又截回 8 位，同前缀条目会撞键合并、互相压住，`mute` 销账时 `clearSuspectEdge` 还会连坐清掉另一条；`recordNeighborFix`/`dropNeighborFix` 和面板、日志、unmute 命令也停在 8 位。现在错边账按注入器给的唯一前缀写键，`hasSameId` 对长前缀只认完整前缀并兼容旧 8 位键，`idStemHit`/`edgeKeyHit` 统一销账匹配，`recordNeighborFix` 支持 `shortOf`，`noteSuspectCleared` 用 `shortenerFor` 写修过账与 `neighbor-fix` 日志；`probe-neighbor` 新增 P363a–g，148→155，总 8,869。 P364：`lib/macro/defs/link.js` 的 gone 分支把已归档条目的 `goneOne.id` 截成 8 位 `sid`，却让人拿它去 `memory_update` 把 status 改回 active，同前缀撞车时照抄会歧义；现在改用 `shortenerFor(exec, flow.meowDir)(goneOne.id)` 取全库最短唯一前缀，工作区或库不可用时退回 8 位。`probe-arg-shape` 新增 P364a–b，365→367，总 8,871。 P365：`memory_read` 与 `memory_update` 调 `successionNote` 时漏传 `hidden`，且 `chain.js`/`why.js` 的 `isHiddenId` 只做单向 `s.startsWith(h)`，面对生产完整 id 隐藏集认不出短前缀——别人 private 的旧条/接手者会从取代链漏出或被误说成「不在库里」。现在两条读路径都补传 `hidden`，两个 `isHiddenId` 改为双向前缀匹配并跳过空串；`probe-chain-hidden` 新增 CH4–CH5（3→5），`probe-share` 新增 P365a–c（50→53），总 8,876。 P366：`memory_remember` 的 `markSuperseded` 把新条正文前 24 字写成取代句追加进旧条，却没看新旧条目的归属范围；private 新条显式或自动取代公开旧条时，会把私密结论开头与 id 写进公开旧条。现在新条 private 而旧条非 private 时拒绝改动旧条并说明原因，private→private、公开→公开照旧；`probe-supersede` 新增 P366a–d（44→48），总 8,880。 P367：`consolidateAfterWrite` 已按材料把摘要判成 private，却仍把「已巩固进」句写进所有旧条（包括公开旧条），把私密摘要 id / 首行带出去；现在 summaryScope 为 private 时只对 private 旧条追句，公开旧条不动并在回执说明。`probe-consolidate-scope` 新增 P367 前置与 a–d（6→11），总 8,885。 P368：`consolidateAfterWrite` 的 write 态已经自动落摘要并追句，回执却仍拼着 suggest 专用的「库里这一个字都没动」与手写 `memory_remember(content: ...)` 模板；现在 write 态只回已落摘要与逐条追句结果，suggest 态照旧。`probe-consolidate` 新增 P368a–b（27→29），总 8,887。 P369：`chain.js` 的取代句解析只认 `[0-9a-z]{4,}`，P361 写入的含连字符唯短前缀被截回 8 位、开头也读丢；现在解析允许连字符与开头，前缀命中按实际前缀算，接手者/旧条回执都印唯短前缀。`probe-chain-hidden` 新增 P369a–f（5→11），总 8,893。 P370：`linkflow.js` 的死链查验 `resolveKnownId` 形状只认纯 base36，带连字符的完整 id 与唯短前缀都被判 unknown；`supersededBy` 抓取代句又在连字符处截断前缀。现在形状放行带连字符的记忆 id、解析保留完整唯短前缀。`probe-fixdebt-real-flow` 新增 P370a–d（10→14），总 8,897。 P371：`retargetPending` 的改指备注和 `fixDebt` 的改指/摘除回执仍把 id 截成 8 位；现在 `retargetPending` 可接收 `shortOf`，`runFixDebt` 用 `shortenerFor(exec, flow?.meowDir)` 把全库唯一短前缀写进备注与回执。`probe-debt-fix` 新增 P371a–b（33→35），总 8,899。 P372：邻域注入的通用/短尾注仍写「行首那 8 位」「行首 8 位」，而行首实际是唯短前缀；同前缀撞车时照抄 8 位会歧义。两处统一改为「行首方括号短 id」。`probe-neighbor` 新增 P372a–b（155→157），总 8,901。 P373：真实引擎只写四段 picks（没有层名），增益账 `countsFromDb` 把空层名全跳过，面板恒报查不到；现在空层名跨七层按 8 位前缀查库，唯一命中才采纳，撞车归 `ambiguous` 并明说不出数。`probe-leverage` 新增 P373a–b（22→24），总 8,903。 P374：meow 合并回执仍把 `merged.id` 截成 8 位（注释自己写着要印完整 id），同前缀条目会撞成同一句；现在改为完整 id。`probe-share` 新增 P374（53→54），总 8,904。 P375：`memory_update` 的成功/部分成功/失败回执与 private 拒绝、歧义清单仍把 id 截成 8 位，同前缀两条会印成同一个可复制 id；现在统一用 `uniqueShortId(db, level, id)`，歧义清单两条前缀互异。`probe-share` 新增 P375a–b（54→56），总 8,906。 P376：`versionSplitUpdate` 的版本并存回执与 `memory_read` 的版本沿革注仍把 id 截成 8 位，同前缀多条并存时会撞成同一个可抄 id；现在两处都走 `uniqueShortId(db, level, id)`。`probe-merge` 新增 P376a–b（69→71），总 8,908。 P377：vendor 的 `chainMarkOf` 仍按 8 位无连字符解析取代句，`dreamChainIssues`/`liftSuccessors` 会把 `0mp377aa-1` 类唯短前缀截回 8 位并与同前缀兄弟撞车；现在三处保留完整前缀按 `startsWith` 匹配。`probe-fusion` 新增 P377a–c（844→847），总 8,911。 P378：`memory_search` 尾注里的折叠保留/被折、提班接手者、翻出的历史 id 仍按 8 位截断；现在统一按所在层走 `uniqueShortId`。`probe-dup` 新增 P378a–b（24→26），总 8,913。 P379：自动注入的过期提醒仍把 `memory_id` 截成 8 位，同前缀的过期条目会印成同一个 id；现在按已注入条目的层算 `uniqueShortId`。`probe-expiry` 新增 G3（83→84），总 8,914。 P380：`uniqueShortId` 只查单层，同前缀的另一层条目会让回执短 id 在 `memory_read`/`memory_update` 跨层歧义；现在扫全部层。`probe-share` 新增 P380（56→57），总 8,915。 P381：`memory_read` 拒看别人 private 的提示仍把 id 截成 8 位，同前缀有别的条目时会歧义；改用 `uniqueShortId`。`probe-share` 新增 P381（57→58），总 8,916。 P382：整理账本的 `uniqueShortIdsAmong` 只在本轮 `allRows` 内唯一化，库外同前缀条目会让账本/整理清单的短 id 歧义；传 db 时改按整库 `uniqueShortId`，`dreamPlanDigest`/`startWindowDream` 透传 db。`probe-ruler` 新增 P382（110→112），总 8,918。 P383：`memory_admin` 的 why 拒看别人 private 时用 `short(want)` 印 8 位，同前缀有公开兄弟条时会歧义；改用全库唯短前缀（多条列各条前缀）。`probe-share` 新增 P383（58→59），总 8,919。 P384：`memory_search` 的过期尾注把命中 id 固定截成 `slice(0, 12)`，同 12 位前缀的两条会印成同一个 id；现在构造 `expiredHits` 时用检索层已有 `shorten` 算唯短前缀，尾注直接用它。`probe-expiry` 新增 P384a/b（84→86），总 8,921。 P385：`lib/macro/injectledger.js` 的 `maskedHiddenIds` 转义正则元字符时用了被外层替换污染的畸形替换串，隐藏 id 含 `.` 等字符时遮罩失效、直接漏出注入账本；现在改为逐字符加反斜杠的 replacer。`probe-inject-hidden` 新增 P385（9→10），总 8,922。 P386：`vendor/meow-memory/lib/index.js` 的 `memory_find_similar` 回执只印前 12 位短 id，同前缀条目会印成同一个；现在 execute 为每条命中补 `short: uniqueShortId(db, h.level, h.id)`，render 优先使用 `h.short`（缺省仍回退 12 位），schema 同步声明。`probe-similar` 新增 P386（17→18），总 8,923。 P387：`vendor/meow-memory/lib/index.js` 的 `denseGate` 闸门最近条目仍印前 8 位，`searchTool` 的 `gateNote` 又截 8 位；现在闸门从 docs 取层级并算 `nearestShort`（有 db 用 `uniqueShortId`，否则回退 8 位），`info.why` 与 `gateNote` 统一使用，`searchTool` 调 `denseGate` 时传 `db`。`probe-gold` 新增 P387（36→38），总 8,925。 P388：`vendor/meow-memory/lib/index.js` 的 `dreamHiddenSql`/`dreamRowHidden` 把隐藏全 id 截成前 8 位，梦境账本引用同前缀公开兄弟时整行被误隐藏；现在用全库唯短前缀加旧 8 位引用边界匹配，并把 db 传入梦境列表/计数/项目/排序/按引用读。`probe-share` 新增 P388（59→62），总 8,928。 P389：`lib/macro/defs/audit.js` 的本地 `hiddenHit` 只做单向前缀判断，生产隐藏集是完整 id、错边账是唯一短前缀时会把 private 对漏进 `memory_audit(scope="links")` 的 `suspect_edges` 证据与 mute 建议；现在审计改用 `shared.js` 双向 `hiddenHit`，`visibility.js` 同样补反向匹配。`probe-audit` 新增 P389（103→106），总 8,931。 P390：`lib/macro/ambient.js` 的 `createAmbient` 调 `buildAmbient` 时漏传 `workspace`/`dir`，`buildAmbient` 只在 `opts.workspace` 非空时读到期表，生产注入因此永远看不到 expiry、过期待办照旧进「还没收尾」；现在把 `workspace`/`dir` 一并传下去。`probe-ambient` 新增 P390（87→90），总 8,934。 P391：`lib/macro/precomputed.js` 的缓存原先只校验命中行 `updated_at`、库写水位与 dream 水位，看不到期旁表和时间推进；现在每个命中记下 `expiry_at`/`expiry_expired`，校验时重读旁表并按当前时间重算过期状态，改旁表或自然跨过到期日都会失效。`probe-precomputed` 新增 P391（26→33），总 8,941。 P392：`lib/macro/expiry.js` 原先全文见「到期/截止」就把第一个日期当到期日；给长期主题追加日志时历史日期被误记成到期。现在截止词必须和日期绑在同一截止句式并排除日期后的「到期旁表/到期提醒」等名词，`memory_update` 的 patch/append 只从本次改动文本推断，新文本无截止句时保留旧到期。`probe-expiry` 新增 P392（86→94），总 8,949。 P393：`precomputedKey` 原先只哈希参数、工作区与隐藏集，切换 `multiQuery` / `expiry` / `topicPages` / `evidenceCount` 仍命中旧缓存并跳过过期尾注与主题页；现在四项配置规范化写入 `canonical.config`，`search.js` 传入当前 config。`probe-precomputed` 新增 P393（33→41），总 8,957。 P394：预计算缓存正文原先固化 `rerankDegradeNote`/`denseDegradeNote` 等按次运行时提示，命中路径跳过重算并重复追加 `contextClampNote`；现在只缓存稳定正文，命中时现算降级提示并只追加一次夹值提示，`FILE_VERSION` 升到 2 使旧缓存失效。`probe-precomputed` 新增 P394（41→48），总 8,964。 P395：`precomputedKey` 的配置指纹漏了默认摘要开关 `abstract`，调用方没传 `args.abstract` 时按 `config.abstract !== false` 决定摘要，切换配置仍命中旧缓存；现在把 `abstract` 写入 `canonical.config`。`probe-precomputed` 新增 P395（48→53），总 8,969。 P396：预计算缓存原先允许默认开扩散的检索落入缓存，命中后绕过 `nebula_recall` 实时扩散，星图变化仍返回旧答案；现在 `precomputedKey` 只接受显式 `expand:false` 的本地检索，默认或 `expand:true` 都实时查。`probe-precomputed` 新增 P396（53→59），总 8,975。 P397：蓝图树 `treeOf` 原先按 `memory_tree` 的 `child_id`/`parent_id` 精确匹配，而 `memory_read` 与检索回执默认给最短唯一前缀，短前缀读记忆时树位置整段丢失；现在先按前缀解析当前节点（精确优先、唯一才收、撞车报 ambiguous 不猜），再用解析后的节点查父子与层级。`probe-blueprint` 新增 P397（59→60），总 8,976。 P398：`treeNote` 没有 hidden 参数，蓝图树的父/子标题直接从七层表读出，别人 private 的父/子节点会随 `memory_read` 回执漏出；现在 `treeOf`/`treeNote` 按 `hiddenHit` 过滤父/子，层号 BFS 跳过隐藏父节点，`read.js` 传 `exec.visibility.hidden`。`probe-share` 新增 P398（62→65），总 8,979。 P399：`memory_read` 用最短唯一前缀读取时，`provenanceNote` 把原始短 id 传给按 `memory_id = ?` 精确查的 `revisionNote`，来源附注丢失版本留底提示；现在改用已解析出的完整 `p.row.id` 查询。`probe-share` 新增 P399（65→69），总 8,983。 P400：`memory_read` 用最短唯一前缀读取时将原始短 id 传给星图 `nebula_inspect`，星图只认完整 id 导致邻居段丢失；现在把 `main.value.id` 解析后的完整 id 用于后续附注与 `nebula_inspect`。`probe-fusion` 新增 P400（847→849），总 9,095。 P401：`pending-links.jsonl` 是 `$DSH_HOME/macro-memory/` 下所有工作区共用的队列，条目又不带工作区；B 区 `memory_read` 触发 flush 时按 B 的库解析 A 的欠账并当作死链摘掉，`memory_link fixDebt` 和 `memory_admin links` / `memory_audit` 也会影响或印出外区条目。现在队列条目可带 `ws`，写侧用 `workspaceOfExec(exec)` 归属，读侧按工作区过滤且保留无 `ws` 旧条目；带 workspace 的删除只摘同归属。`probe-link-pending` 新增 P401a–i，总 9,095。 P402：`memory_search` 的预计算缓存键原先只含 multiQuery / expiry / topicPages / evidenceCount / abstract，漏掉 meow 段的六个检索开关（bandExpose / hitWords / negationBoost / contextExpand / contextWindow / emptyGuard）以及重排与稠密的能力状态；只改这些设置时第四次仍复用旧缓存。现在 `surfaceConfig` 按 vendor 同口径并入六个开关，`precomputedKey` 纳入检索配置与 `precomputedRuntime` 的能力指纹（模型目录、就绪状态、重排权重/池、稠密状态/模型/维度；engineError / lastSkip / last.arm 等按次提示不进指纹），缓存文件升到 v3；`probe-precomputed` 新增 P402a–j，总 9,095。 P403：`memory_update(restore:N)` 只从 `memory_revisions` 取回旧正文并设 `reason='restore'`，但 `touchedExpiry` 因正文改过而为真、`localEdit` 又不认 restore，于是 `expiryAfterWrite` 对恢复后的整篇正文重推到期：旧版靠显式 `expires_hint` 记的到期丢失，新版加的到期也会在 restore 后被错留或清掉。现在 `memory_revisions` 留底时在 `memory_revision_expiry` 旁表快照当次到期（含无到期快照），正文删除/轮转时清孤儿；`lib/macro/expiry.js` 新增 `restoreExpirySnapshot`；`lib/macro/defs/update.js` 的 restore 分支优先按快照恢复旁表（无快照的旧留底保留现有到期并提示，同次显式 `expires_hint` 优先）；`probe-expiry` 新增 P403a–e，总 9,095。 P404：覆盖导入会删 `memory_revisions` 等旁表，但新增的版本到期快照表 `memory_revision_expiry` 不在 `dropSidecarRows` 的清理名单里，旧正文的到期快照会成孤儿；现在把 `memory_revision_expiry` 一并按 `memory_id` 删除，`probe-export` 新增 P404，总 9,095。 P405：蓝图发布是 `memory_revisions` 的第二个写者，`savePublishRevision` 手工留底却没有像 `saveRevision` 那样把当时的到期旁表写进 `memory_revision_expiry`，轮转删旧版时也不清快照；现在发布留底同步写到期快照（无到期写 0），轮转时清孤儿；`probe-blueprint` 新增 P405，总 9,095。 P406：`memory_remember` 合并覆盖（`overwrite:true`，`reason=merge-overwrite`）走 vendor 的 `saveRevisionRow`，是 `memory_revisions` 的第三个写者，插入留底却没有写 `memory_revision_expiry` 到期快照，轮转删旧版也不清孤儿；现在留底后按当前 `memory_expiry` 写快照（无到期写 0），轮转后按 `memory_id` 清掉不在 `memory_revisions` 的快照；`probe-expiry` 新增 P406a/b（合并覆盖后快照存在、`restore:1` 恢复旧正文与旧到期），总 9,095。 P407：蓝图回滚 `rollbackPublish` 直接对七层主表 UPDATE/归档，却不把被回滚掉的当前正文写入 `memory_revisions`（也无 `memory_revision_expiry` 到期快照），也不写 `memory_validity`，后果是回滚后无法用 `memory_update(restore:N)` 找回被回滚掉的已发布版本，且 `as_of` 在回滚后仍返回被回滚的版本、新建行归档后仍显示 active；现在回滚更新前以 `reason=blueprint-rollback` 留底当前行并快照到期，回滚后按前后语义差异写 `memory_validity`（归档路径也写 `active→archived`），版本账异常不拦回滚；`probe-blueprint` 新增 P407a/b（61→63），总 9,095。P408：`memory_remember` 合并路径触发拒换（库里仍保留旧正文）时，融合层写入回执仍拿没入库的入参正文重算槽位与到期旁表：`memory_slots` 被写成新文片段，`memory_read` 与写入回执印出未入库槽位，已有显式到期也被新文日期覆盖成推断值。现在写后先读一次库里真实正文，正文确实被替换才重算槽位与到期（槽位层取库里真实 level）；拒换合并保留旧旁表，只有同次显式 `expires_hint` 例外。`probe-slots` 新增 P408a–d（31→35）、`probe-expiry` 新增 P408e–g（101→104），总 9,095。P409：蓝图发布覆盖已有记忆正文、或回滚把正文恢复成旧版时，`vendor/dsh-memory-nebula/lib/host/blueprint.js` 只改七层主表，没同步 `memory_slots` 与 `memory_expiry`：发布后 `memory_read` 仍印旧文槽位、旧文到期，回滚后旧正文配着新文槽位与到期。现在发布前先拍下两条旁表；正文确实变化才在 UPDATE 后清掉旧旁表，备份带 `beforeSlots` / `beforeExpiry`；回滚正文变化时按快照还原，旧快照没带旁表就清掉以便重算；只改关键词等元数据的发布不动旁表。`probe-blueprint` 新增 P409（63→64），总 9,095。P410：`memory_update` 在正文版本号变化时会另存新版本并返回新 id，但融合层的 `scope` 仍记在被保留的旧条上——要求新版本 private 时旧条反被改私密、新版本没有归属记录而照旧公开；现在 `commitScope` 接收实际写入行 id（上游返回 id 优先，失败回落原行），新版本拿到可见范围，没被覆盖的旧条保持原范围，private 时期历史清理也只针对实际改动的那条。`probe-update-private` 新增 P410a–d（13→17），总 9,095。P411：`memory_update` 携带 `scope` 时，只要传入值与条目当前范围相同（如 private 条目再传 private，或共享条目传 workspace），融合层就先以「可见范围已经是…」或「别人写的、只有 owner 能改」挡回，正文与其它字段根本没送去上游；现在先判断同 scope，只有纯 scope 调用才回「已经是…没动」，带正文等其它修改时把同 scope 当作无操作继续更新，且不再走 owner 拦截。`probe-update-private` 新增 P411a–c（17→20），总 9,095。P412：`lib/macro/portability.js` 的 JSONL 导出/导入此前只带七层主表与 `expires_at`，不带 `mem_owner` 的归属/可见范围字段；私密条目回导后变成没有归属记录的默认可读条目，别的 agent 也能看见。覆盖导入的 `dropSidecarRows` 也只清五个按 `memory_id` 的旁表，旧归属和 `memory_tree` 树边会留在新正文上。现在导出行固定带 `owner/scope/visibility/last_editor/private_since`，导入在事务内恢复（失败回滚），覆盖导入同时清 `mem_owner` 与以该记忆为子/父的 `memory_tree` 边；`probe-export` 新增 P412a–f（62→68），总 9,095。P413：`lib/macro/portability.js` 的 `importJsonl` 覆盖导入同一 id 时只删七层与旁表，不碰星图 sidecar 的 `links`；`restoreLinks` 只做 `INSERT ... ON CONFLICT DO UPDATE`、不删除旧边，且没有新连线时直接返回，所以旧正文的星图关系会继续挂在新正文上，`links:[]` 也清不掉旧边。现在覆盖时记录被替换 id 的旧/新层级，提交后传给 `restoreLinks`，先删 `a`/`b` 命中这些节点的旧边，再写入文件里的新连线；无关边保留，`linkRemoved` 写进导入回执并由 CLI 打印。`probe-import-links` 新增 P413a–d（13→19），总 9,095。P414：`lib/macro/portability.js` 的导出以前不带可见范围：`docs/SECURITY.md` 写「默认按当前可见范围」，实际 `exportMemories` 与 CLI 默认把别的 agent 的 private 一起导出。现在 CLI 按 `--agent`/配置的 agent.id 过滤别人 private（只读 `mem_owner`，不建表、不写库），回执与 `--json` 交代视角、未导出条数与完整导出开关；完整导出必须显式加 `--include-private`。库层未传 `selfId` 时仍全量以保持兼容。`probe-export` 新增 P414a–e（68→73），总 9,095。P415：`lib/macro/revisions.js` 的 `currentRow` 只返回 id/level/title/content/status，`resyncValidityCurrent` 在 private→public 清理历史后重建 `memory_validity` 当前区间时，手写的 `doc` 丢掉 keywords/project/importance 等语义字段；`memory_search(project + as_of)` 会把旧版按无项目过滤掉，`memory_read(as_of)` 也不显示项目。现在 `currentRow` 返回完整规范化行，重建直接调用 vendor 的 `validityDocOf(row)` 生成同一格式，并导出该函数供融合层复用。`probe-scope-change` 新增 P415a–e（19→24），总 9,095。P416：`lib/macro/revisions.js` 的 `currentRow` 按短前缀查找时直接拿第一条命中，未报告歧义；融合层在调用上游 `memory_update` 的歧义守卫之前跑 scope-only 与按句改前处理，导致短 id 撞前缀时 `memory_update({id, scope})` 会把归属写到错条目，`patch/append/restore` 会先给错条目留底再被上游拒绝。现在 `currentRow` 过滤前缀命中，多于一条返回 `ambiguous:N`，`missingText` 以「这次没改」说明并提示用 `memory_read` 查看完整 id。`probe-update-private` 新增 P416a–c（20→23），总 9,095。P417：`memory_admin(action="why")` 的 `compare` 对比项经 `conflictRows` 的 `scored.find` / `findByIdAll().find` 直接取第一条：短前缀撞多条时替人挑一条，`compare` 写回主条目自己时把主条目列成同题冲突，`compare` 找不到时一声不吭。现在 `buildWhy` 统一解析 `compare`：用 `findByIdAll` 取全部命中并过滤 hidden；0 条说明没找到或 private，多于 1 条列出唯一短前缀并拒绝替选，恰好是主条目时说明没有第二条；再把确定的行交给 `conflictRows`。`probe-arg-shape` 新增 P417a–d（367→371），总 9,095。P418：`applyLinks` 的溢出/超时分支以前只检查隐藏目标，撞前缀、不存在或已归档的 `links` 也会被排进补连队列，回执还说「已排队」；现在与当场分支同口径，逐条说明并跳过，汇总文案按真正入队的条数写。`probe-fusion` 新增 P418a–d（849→857），总 9,095。P419：`memory_admin` 的 `inject_budget` 省略 `reason` 再写预算时，旧理由会被空串覆盖；现在未给 `reason` 时传 `undefined` 让 vendor 的 `meta.reason ?? base.reason` 沿用旧理由，只有显式 `reason:""` 才清空。`probe-inject-budget` 新增 P419a–b（51→53），总 9,095。P420：`memory_admin(action="snapshot")` 先存快照再校验 `apply`：`apply:"maybe"` 虽回形状错误，却已写下一份新快照（还可能挤掉旧份）；现在 `boolArg` 校验前移到 `takeSnapshot` 之前，坏参数一个字都不写，`apply:false` 仍只算不删。`probe-arg-shape` 新增 P420a–c（371→374），总 9,095。P421：`memory_admin(snapshot)` 的 `applySessionPrune` 原先只挡路径分隔符，既不看 `.json` 后缀也不看是否普通文件：`.txt`、名为 `.json` 的目录、目录符号链接都会被挪进归档，空名清单前还会先建归档目录。现在只接受 root 层 `*.json` 普通文件（`lstatSync().isFile()`），归档目录按需才建；`probe-sessions` 新增 P421a–c（22→25），总 9,095。P422：`lib/core/owner.js` 的 `record` 在只传 `scope` 时沿用旧 `visibility`，`memory_remember` 与 core 引擎又把不在工具参数里的 `args.visibility` 传进归属账：先写 private 再放宽到 workspace 后，`mem_owner` 留下 `scope=workspace, visibility=private`，导出/导入会带着自相矛盾的归属。现在 `record` 让 scope 与 visibility 始终同步写入（scope > visibility > 原值 > 默认），两处调用侧都不再传 `visibility`；`visibility` 参数按 `argnotes` 的承诺不生效。`probe-update-private` 新增 P422a–c（23→26），总 9,095。P424：`lib/macro/defs/remember.js` 在合并拒换（`overwrite:false`，库里保留旧正文）时仍拿上游回传的旧条目 `newId` 继续执行显式 `supersedes` 与 `autoSupersede: apply`：`markSuperseded` 用未入库的 `args.content` 当新条首行，把被取代的旧条标 stale 并追加「已被取代」，旧条目反而退位给一个没写进去的结论。现在 `contentKept` 为真时显式取代只回「这次并进已有条目时正文没换，旧条一条都没动」，自动取代直接跳过；`overwrite:true` 真替换才照常处理。`probe-expiry` 新增 P424a–e（104→109），总 9,095。P425：`memory_project` 的 `group` schema 枚举只列了 `GROUP_ORDER + docs`，漏掉运行时本已支持并写进提示文案的 `done`（已完结待办）；补成 `[...GROUP_ORDER, DONE_GROUP, docs]`，`probe-project` 新增 P425a–b（266→268）。P426：`tools/probe-tools.mjs` 的自由变量探测 `ownDecl` 只认 `const at`，把数组解构与对象简写解构里的同名局部变量（例如 `probe-project` P354 的 `const [id, at, text]`）误报成「用了 at 没导入」；现在解构绑定也按局部声明识别，并留「解构改名后本名仍是自由变量」的阳性对照，`probe-tools` 24→27。合计总 9,095。P427：`lib/core/client.js` 的 `requestOnce()` 只监听 `res` 的 `data`/`end` 与 `req` 的 `error`，服务端在响应中途销毁连接时既不触发 `end` 也不报错，Promise 永久挂起（`timeout` 也不会再响）；现在补上 `res` 的 `aborted`/`error`/`close`（`res.complete` 为假即拒绝）并以 `settled` 防止重复结算，连接断开时回「响应中途断开」。`probe-serve` 新增 V12（30→31），总 9,095。P428：`lib/macro/defs/remember.js` 的入库密钥检测原来固定扫本次 `args.content`：同内容合并时若 `overwrite:false` 且新正文更短，`applyMerge` 会保留旧正文（回执「内容没换」），检测却扫了未入库的新正文，误报「⚠ 入库检测」并给旧条目写 `secret-hits.jsonl`。现在 `contentKept` 时改用实际在库的 `storedContent` 检测，`overwrite:true` 真替换仍照常报警并落盘；`probe-redact` 新增 P428a–d（56→60），总 9,095。P429：`lib/core/fence.js` 的 `locateAll` 找块尾时用没有行首锚点的 `new RegExp(END_AT_LINE)`，块内一出现行中 `<!-- macro-memory:end -->` 就会提前截断（行首约定只对 begin 生效）。现在改用已定义的行首锚点 `END_RE`，只认独占行首的 end；`probe-fence` 新增 P429a–b（25→27），总 9,095。
> **三、影响面与回滚。** 改动集中在 `lib/macro/defs/*`、`lib/macro/{panel,dreamledger,project-registry,shared,why,neighbor,spend,read}.js`、`lib/core/engine.js` 与 `vendor/dsh-memory-nebula/lib/index.js`；不动 schema、不改召回打分公式。逐条备份在 `D:\备份\<时间戳>-sync-before-p<N>`，单条回滚按报告同名路径覆盖，整体回滚 `git revert` 对应提交。
> **四、已知问题。** 无。

> **发版后维护（2026-12-15，未发版）** · 门面与包装优化
> 重写中英文 README 首屏与定位（从「不再失忆」改成「可审计、说得清为什么记」），新增「为什么选宏记忆」「和 DSH 里的其它记忆插件怎么选」「先看账：它记了什么、花了多少、为什么没记」，并补英文入口 `README.en.md`、GitHub 绝对文档链接与 npm 徽章；`package.json` 让 `README.en.md` 与 `docs/EVAL-CLAIMS.md` 入包、description 改中英双语并扩充检索关键词；`verify.mjs` 的 HZ16 包面白名单允许中英文门面与单篇 `docs/*.md`，仍禁止 `tools/` 与 `verify.mjs` 入包；`docs/README.md`、`docs/ONBOARDING.md`、`docs/GLOSSARY.md` 的版本与自检口径同步到 0.70.0 / 209 支 / 8,655 条。`npm pack --dry-run` 确认 258 个文件、4,437,582 B（解包 9,455,569 B）；`verify` 与 `doctor` 均 ALL PASS。

> **0.69.0 里程碑** · 发版之后的补丁：开关与实参的收口
> **一、病与改法。** P205：`memory_admin {action:"sources", verbose:"no"}` 把字符串原样递给星图，星图只判 `!== false`，`"no"` / `"false"` / `0` 都当打开，字段说明照列且一个字不提；现在融合层先用 `boolArg` 词表折成布尔、把规范化后的值交给星图，并明说「按 false 处理了」，认不出的值按形状错误拒绝。P206：`ingest` 的 `provider` 收到数字、`items` 收到字符串或空数组、数组里混进非对象，`home` 的 `target` 收到数字，以前一律说成「需要 provider / 需要 items / 不传 target 就看预设」；现在逐项说清形状（数组里第几项、给的是哪种类型），并明说这次没有推进任何条目、没有切换目标。
> **二、判据与读数。** `probe-arg-shape` 99→108（P205 加 4 条、P206 加 5 条），全量基线 **209 支 / 8,576 条断言**；`verify`、`doctor`、`skeleton --check` 全绿，红证逐条做过。P213：`memory_search` 的 `mode:"list"` 里 `days` / `k` / `offset` / `content_max` 以前走 `Number()`：`days:true` 被当成 1 天、`offset:true` 被当成跳过第一条、`content_max:true` 被当成只预览 1 字、`k:["2"]` 被当成 2 条，回执一字不提；现在只认数字与数字字符串，布尔/数组/对象按形状报错并明说这一页没有列（`probe-arg-shape` 111→116）。P207：`tools/check-release.mjs` 核对 Release 正文时改读 **tag 时刻**的 CHANGELOG（本地有 tag 就 `git show`，CI 没取 tag 就按 tag 名从仓库读），发版之后再往当前版本段落里补记，不会再把 main 的发布面体检打红；0.68.0 的 Release 正文按 tag 原文找回；`probe-ci` 加 1 条钉住「读 tag 原文、读不到才退回工作区」。 P208：`memory_search` list 模式 `sort: ["recent"]` / `sort: 1` 以前走 `String()` 静默变成 recent（或者报「只认 recent / created / importance」却不提形状）；现在按形状拒绝并明说一条都没列。 P209：反思提示词与事故文案都要求 lesson 写清「现象 → 根因 → 修法 → 下次的正确操作流程 → 下次怎么早发现」，英文对应文案同步（`probe-edge-review` 加 3 条）。 P210：按 Reflexion / ReasoningBank 做法把 lesson 收紧成「下次照做的流程」——四件事带证据（现象+证据 / 根因 / 正确流程 / 早发现与验证）、成功做法写适用条件、写前先 `memory_search` 查同类并用 `memory_update` 修正、只写有证据的（`probe-edge-review` 再加 2 条）。P214：本地检索的 `days:true` 一边回「过滤没生效」、一边被融合层 `Number(args.days)` 当成 1 天写进尾注；`k`/`content_max`/`min_rel` 的布尔与数组被 `String()` 说成坏数字，`days:[]` 被静默当没给。现在数值参数只认数字与非空数字字符串，非数字按形状（`boolean` / `array(1)` / `object`）说明并按默认算，`graphFiltersOf` 的 days 同口径（`probe-arg-shape` 116→124）。P215：`memory_audit` 的 `limit:true` / `limit:["5"]` 以前被 `Number()` 成 1 / 5 真生效，回执却写「按默认 12 项」，`limit:"5"` / `"-3"` 也与实际条数对不上；现在只认数字与非空数字字符串，形状不对退回默认并说 `boolean` / `数组`，数字字符串夹值按实际说明。`memory_read` 的 `as_of:20260101` 以前被整条省略、静默读当前版本，现在与 `memory_search` 同口径拒绝（`probe-arg-shape` 124→131）。P216：`memory_update` 的 `restore:true` / `restore:["1"]` 以前被 `Number()` 成 1 并真退回第 1 版、回执写「已更新」；现在非数字非字符串按形状拒绝、正文不动，`restore:"1"` 与 `restore:1` 照常（`probe-arg-shape` 131→135）。P217：`memory_admin({action:"dream"})` 的 `page:true` / `page:["2"]` / `id:true` / `id:["r1"]` 以前被 `Number()`/`String()` 静默当成第 1 页、第 2 页或「展开 #1」，现在非数字非字符串按形状拒绝并说清没有列账/没有展开；`page:"2"` 等数字字符串仍照常（`probe-arg-shape` 135→140）。P218：`memory_admin({action:"inject_budget"})` 的段值 `initial:true` / `initial:["3000"]` 以前被 `Number()` 当成 1 / 3000（前者回「从 1 夹到 2000」），`reason:5` 被折成空串、`reset:"yes"` 被当成没给而回「至少要给一个段」；现在段值按形状（布尔值 / 数组 / 对象）说明并按默认算，`reason` 非字符串与 `reset` 非布尔按形状拒绝且不动文件，`reset:"yes"` 照常删掉覆盖（`probe-arg-shape` 140→145）。P219：`memory_update` 的 `content:5` / `content:["新正文"]` / `append:5` 以前被当成「没给」、回「只给了 id，别的字段一个都没带」，`patch` 里 `find:5` 被折成空串说成「find 是空串」、`replace:5` 被说成「只给了 find、没写 replace」，`links:"bad"` 先跑一遍空白更新再说连不上；现在四处都按形状拒绝并明说这次一条都没动，字符串 patch 正对照照常改（`probe-arg-shape` 145→153）。P220：`memory_admin({action:"dream"})` 的 `project:5` / `project:["甲"]` 以前被 `String()` 成「5」/「甲」再按项目筛账，回执显示「按项目段「5」筛：0 条」；现在非字符串按形状拒绝并说明这次没有筛任何账，字符串项目名照常（`probe-arg-shape` 153→156）。P221：`memory_remember` 的 `links` 给字符串或数字时以前先把记忆写进去、写完才说链接没生效，与 `memory_update` 在入口先拒后写不一致；现在入口按形状拒绝并说明一条都没写，数组（含空数组）正对照照常写入（`probe-arg-shape` 156→160）。P222：`memory_search({mode:"similar", id:5})` / `id:[…]` 以前被说成「需要 id（基准记忆 id）」，像完全没给；现在按形状拒绝并说明一条都没查，真没给仍说需要 id、字符串 id 照常进相似检索（`probe-arg-shape` 160→164）。P223：`memory_search` 的 `memory_ids` 给单个 id 字符串或数字时被当空数组、数组里混进非字符串时被静默筛掉，回执还说「需要 query 或 memory_ids 至少一个」；现在入口按形状拒绝并说明一条都没查，非字符串项点名第几项，字符串数组正对照照常检索（`probe-arg-shape` 164→168）。P224：`memory_link` 的 `maxHops` 给 `true` / `["3"]` / 空串时，回执说「按默认 6 跳算」，payload 却仍分别传了 `1` / `3` / `0`；现在回执与 payload 共用同一个判断：非数字非数字字符串不传跳数，数字字符串与数字照常（`probe-arg-shape` 168→173）。P225：`memory_update` 的 `keywords` 给数字或布尔时以前被说成「归一后是空列表——传空数组等于『不改』」，其实形状不对；现在按形状说明给的是 number / boolean，不是数组或字符串，字符串与空数组正对照照旧（`probe-arg-shape` 173→177）。P226：`memory_remember` / `memory_update` 的 `links` 条目写成 `{id, note:5}` 或 `note:true` 时，以前把数字 / 布尔 note 悄悄换成默认理由照样连上；现在这条不连，回执说「note 不是字符串」，字符串 note 与纯 id 照常（`probe-arg-shape` 177→181）。P227：搜索预算收紧重查把已说清「按默认算」的坏形状 `context` / `k` / `content_max` 又 `Number()` 成 1，回执出现 `k 1→1`、`content_max 1→1` 且形状说明被重查吞掉；现在按默认算、保留形状说明，收紧文案只列真正变了的旋钮（`probe-arg-shape` 181→184）。P228：星图 / 补邻居 / 相似三路的预算收紧 `fitPath()` 又把 `limit:true`、`hops:["2"]` 这类坏形状 `Number()` 成 1 / 2 后重查，现有收紧文案也把上游「按默认算」的形状说明盖掉；现在只认数字与数字字符串，按默认值起算并保留形状说明，收紧只列真正变化的旋钮（`probe-fusion` 807→809）。P229：`memory_update` 同时给 `scope` 和正文时以前先改可见范围、后过缩短/重写守卫——正文被拦下回执写「这次没改」，那条记忆却已经变成 private，别的 agent 立刻读不到；同状态加 scope 也只回「status 已经是 active」而 scope 已变。现在 scope 写入推到主更新确认成功之后，正文校验失败或上游没写进库时可见范围保持原样；scope-only 与「同状态 + scope」仍照常生效（`probe-arg-shape` 184→187）；P230：`memory_admin {action:"ingest"}` 的条目内部字段以前被 `String()`/`Number()` 静默强转——`title:123` 写成 "123"、`keywords:[5,"文"]` 写成 ["5","文"]、`importance:"high"` 变 0、`status:true` 写成 "true"、`createdAt:"明天"` 变 0；现在 `guardIngest` 对字符串字段、`keywords` 必须为字符串数组、`importance` 必须为有限数字、时间字段必须为数字或不空的日期字符串逐项说形状并整批拒绝，合法条目照常放行（`probe-arg-shape` 187→192）。；P231：`memory_search` 本地扩散的 `limit` / `hops` 给成布尔、数组、对象或非数字字符串时，以前原样递给星图、融合层尾注却印成「真的用了它（limit=true）」；现在先按默认 5 / 2 规范化并说明，星图为空时撤掉 `flags.spread`，尾注改说「星图现在是空的（还没建完）——没参与这次结果」（`probe-arg-shape` 192→196）。P232：`memory_link({action:"mute", pairs:[]})` 以前被说成「缺 a / 缺 b」，同时给合法 a/b 时还会把 a/b 真摘掉、空 pairs 被静默丢一边；现在先说清 pairs 是空数组、没有拿 a/b 顶上且一条都没动，只有 pairs 形状不对时仍报「缺 a」（`probe-arg-shape` 196→199）。P233：`memory_search` 的 `level`/`status`/`project` 数组以前把里面的非字符串项 `String()` 成项目名/状态名（`project:[5]` 回「project=5 共 0 条」、`project:[null]` 被说成空数组并按没给处理）；现在数组里任一项不是字符串就点名第几项与类型并整次不查（`probe-arg-shape` 199→204）。P234：`memory_update` 上游返回 `ok:false` 时，融合层以前仍把 `links` 排队、把 `expires_hint` 记进副作用表并改 `last_editor`——`memory_update({id, status:"bogus", links:[B], expires_hint:"2026-12-22"})` 回执说「这次什么都没改」，读回却已有到期时间；只给 `links` 时还说「只给了 id，别的字段一个都没带」。现在区分真正失败与只带融合层字段：真正失败一个副作用都不落并说明 links/到期未处理，只带融合层字段时如实说库里的字段没写、关联/到期另记（`probe-arg-shape` 204→208）。P235：`memory_search` 的标量 `level` / `status` 收数字或布尔时，引擎只把字符串当过滤条件，静默按默认层/默认 active 查，融合层却还在尾注印「level=5 已在本地结果上生效」/「status=true 已在本地结果上生效」；现在非字符串且非数组直接按形状拒绝并说明要给成字符串（或只含字符串的数组），整次不查（`probe-arg-shape` 208→214）。 P236：相似检索预算收紧把 `k`/`content_max` 的真实默认 5/200 误写成 10/300，没给参数时回执声称「content_max 300→…」；现在按真实默认起算（`probe-fusion` 809→810）。 P237：相似检索的 `k` / `content_max` 给布尔、数组或坏字符串时，`memory_find_similar` 静默按默认 5/200 算，融合层既不说明、预算收紧时也可能改写；现在先按真实默认归一，坏形状说明在命中与空结果回执里都保留，预算重查不丢（`probe-arg-shape` 214→218）。 P238：`memory_search` 的 `graph` / `bridge` 在星图为空或未接上时退回本地检索，星图 `numParam` 对 `limit` / `hops` / `chars` / `min_weight` 的坏形状说明随星图回执被丢掉；现在四个空图/缺席回退出口都补上 `graphKnobShapeNotes`，正常数字不许多话（`probe-arg-shape` 218→223）。 P239：`memory_link` 的 mute / unmute 在星图失败（`nebula_link 没做成：…`）时也带 entry，曾把失败当成功去清错边账、写/撤修过账；现在按失败头判定，只有真成功才动账，unmute 空操作也不撤历史（`probe-neighbor` 139→144）。 P240：`memory_search` 的 `mode:"list"` 在普通检索的 `query` 形状校验前早退，`query:5` / `true` / `["x"]` / `{x:1}` 被当作「没给」静默列出整页；现在列表分支先拒绝非字符串 query 并说明一条都没列，字符串 query 仍按模式冲突提示，缺省 query 照常列表（`probe-arg-shape` 223→230）。 P241：`memory_search` 的布尔开关对任意值 `String()`，`[false]` 变成 `"false"` 真生效、`{x:1}` 被印成 `[object Object]`；现在只认布尔值与 true/false/yes/no/on/off 等明确词串，数组、对象、数字入口按形状拒绝，字符串词与布尔正对照照常（`probe-arg-shape` 230→238）。 P242：`memory_search` 的 `context` 对布尔和数组回执写「按 0 算」，但传给上游的仍是原值，`Number(true)` / `Number([2])` 实际铺开 1 / 2 条邻居；现在融合层在本地检索与星图回退入口把同一批坏形状归零，回执与实际一致（`probe-arg-shape` 238→245）。 P243：`memory_search` 的 `private_boost` 经 `Number()` 把 `true` / `[2]` 当 1 / 2 生效并翻转 private 与 workspace 排序，坏字符串与越界值则静默按默认 1.3；现在只认数字或数字字符串，坏形状与越界值按默认并写回说明，正对照照常（`probe-arg-shape` 245→251）。 P244：`memory_link` 在星图回「找不到这两条记忆」时，`path` / `unmute` / `unlink` 也被追加「这次静音没有记下，等一会儿再调一次 memory_link(action="mute")」；现在按 action 分别说路径没算出来 / 撤销屏蔽没记下 / 断开没生效，并给对应重试动作，`link` 仍走排队（`probe-arg-shape` 251→256）。 P245：`memory_admin(action="ingest")` 的 `guardIngest` 只验 `importance` 是有限数字，文案却写「0–4」：`importance:99` / `-3` 会原样写进 JSONL、读取端再夹到 0–4，`NaN` 又被说成 `number`；现在入口按 0–4 拒绝并显示实际数值（`probe-arg-shape` 256→261）。 P246：`memory_remember` 的 `subcategory` / `goal` 给非字符串时被上游静默丢弃，回执照说写入成功；现在入口按形状拒绝且一条都不写，字符串正对照照常（`probe-arg-shape` 261→267）。 P247：`memory_update` 的 `importance` 给对象 / 数组等坏形状时用 `String()` 拼「不是数字」，`{}` 印成 `[object Object]`、`[2]` 印成「2 不是数字」；现在按 `argKind` 说形状（object / array(1) / boolean / string("abc")），正对照照常更新（`probe-arg-shape` 267→272）。 P248：`memory_project` 的 `budget` / `limit` 给对象 / 数组等坏形状时用 `String()` 拼说明，`{}` 印成 `[object Object]`、`[1,2]` 印成「1,2」、`true` 印成「true」；现在按 `shapeOf` 说形状（object / 数组（"1"、"2"） / boolean），字符串原值与负数仍保留（`probe-arg-shape` 272→277）。 P249：`memory_admin(action="hygiene")` 空图早退在 limit 解析前，`limit:true` / `limit:"abc"` 被按默认 6 算却没有形状说明；现在空图回执也带出 `pLim.note`（`probe-arg-shape` 277→280）。 P250：`memory_admin(action="sources")` 空图时统计缺 `sessions`，回执印「undefined 会话」；现在补齐 `sessions:0` / `avgDegree:0` 并加 `?? 0` 兜底（`probe-arg-shape` 280→281）。 P251：`memory_search` 的 graph / bridge / similar 会静默忽略用不上的参数——`min_rel` / `dedupe` / `pack` / `band_keep` / `rrf` / `private_boost` / `abstract` 只在本地检索生效，`entity` / `dynamic_hops` 只在 graph 生效；现在按模式逐个点名并说「这次没用上」，graph 星图缺席退回本地时反而承认本地参数真的生效，正常用法不多嘴（`probe-fusion` 810→818）。 P252：星图侧 `numParam` 的空串早退发生在形状检查之前，`limit: []` / `limit: ['']` 被当成没给，绕过 P187 的数组说明静默按默认 6 / 10 算；现在先检查布尔 / 数组 / 对象再判空串（`probe-arg-shape` 281→286）。 P253：`memory_link(action="path")` 的 `maxHops` 给对象 / 数组 / 布尔时，说明用 `String()` 印成 `[object Object]` / 「3」 / 「true」；现在按 `shapeOf` 说形状，字符串 `x` 与数字正对照不变（`probe-arg-shape` 286→290）。 P254：`memory_link(action="fixDebt")` 早退绕过 `linkNotes`，`a / b / pairs / note / maxHops` 全部静默忽略，非字符串 `note` 也不提醒；现在逐项说明这些参数没用上，非 `link / mute` 动作的 `note` 一律提示不会保存（`probe-arg-shape` 290→294）。 P255：`nebula_path` 的 privateBlocked / 空图 / 取路径出错 / 同一条记忆早退都会丢掉 `maxHops` 的夹值或取整说明；现在这些分支与未找到、成功路径一样都带 `pMh.note`（`probe-arg-shape` 294→298）。 P256：`memory_link` 的 `mute` 在给出了可用的 `pairs` 时，`a` / `b` 会被静默丢掉——合法的没提示没用上，`a:true` 这种坏形状也不点形状；现在会说明「a / b 没用上」并点出坏形状，`pairs` 全坏时仍回退用合法的 a / b（`probe-arg-shape` 298→302）。 P257：`memory_project` 在项目原文装得下时直接原样返回，合法的 `group` / `limit` 被静默忽略（`group="structure"` 仍把 `decisions` 列出来，`limit=1` 也不截）；索引分支的 `group/limit/budget/profile` 同样没交代。现在显式 `group` / `limit` 会进入筛选（画像路径也按 `limit` 截每组），空组合明确说没有条目，索引分支逐项列出没参与的参数（`probe-project` 196→204）。 P258：`memory_search` 的 `limit` 在 list 模式实际可当每页条数（`k` 优先），但 schema 只写 graph/bridge，同时给 `k` 与 `limit` 时也不说明 limit 没用上，只给 `limit:true` 报错还错怪 `k 要给成数字`；现在 schema 写明这一备用关系，回执说明 `limit` 让位，坏形状按 `limit` 报错，ignored 尾注把 `k` / `limit` 两个名字讲清（`probe-list` 45→51）。 P259：`memory_search` 的 `id` 只在 `mode=similar` 里当基准，但数字 / 布尔 / 数组 / 对象形状的 id 写在 local / graph / bridge 时一句「没用上」都没有，字符串 id 反而有尾注；现在坏形状也会点名模式、形状与「不是字符串 id」，仍说明这次没用上，正常字符串与空串口径不变（`probe-fusion` 818→821）。 P260：graph / bridge 回退本地检索时，模式尾注以前不管 k 的取值，一律说「按你给的 k 取的结果」；k 是布尔 / 非数字字符串按默认 10、99 被夹到 50、小数四舍五入后，尾注与实际用了不符。现在统一说「按本地实际用的 k=N 条取的结果」，k:null 也不再冒「用上了」（`probe-fusion` 821→825）。 P261：graph / bridge 回退本地检索时，模式尾注把本地条件一律说成「它们真的用上了」；实际 days 坏字符串 / 0、status / level 坏值、project 空串、min_rel 坏形状、含糊布尔串都会由本地引擎按默认或无效处理。现在只把本地真正采信的条件列进「真的用上了」，其余交给引擎自己的形状/默认尾注（`probe-fusion` 825→831）。 P262：graph / bridge 回退本地检索时，星图侧的 `limit` / `hops` / `chars` / `min_weight` / `entity` / `dynamic_hops` 没有传进本地检索，回执也不提它们没参与；其中 graph 的 `limit / hops / entity / dynamic_hops`、bridge 的 `limit / hops / chars / min_weight` 都可能被静默丢掉。现在按当前模式点名给了的星图侧旋钮，明确说它们没参与这次结果（本地条数用 k），星图接上时不多话（`probe-fusion` 831→838）。 P263：`memory_admin({action:"dream"})` 的 `page` / `id` 收到小数或超上限时，旧实现 `Math.trunc` + `Math.min` 静默把 `1.9` 当第 1 页、`2.9` 当第 2 条、`page:"1000000"` 压成第 100000 页、`id:100000000` 压成第 1000000 条，回执还按改过的数念；现在小数直说只认整数、超上限直说最多 100000 页 / 最多 1000000（第几近编号），并说明这次没有列账/展开任何一条，整数与数字字符串正对照不变（`probe-arg-shape` 302→308）。 P264：`memory_admin({action:"why"})` 的 `limit:0` 抬头说「一条都不列」，正文却因 `Number(0) || CONFLICT_SHOW` 仍列 3 条冲突；`limit:9/20/500` 又被隐藏的 8 条上限静默截断，超过扫描上限 120 也不说明。现在 `limit:0` 真的一条不列并说清「不是没有冲突，是你要一条都不列」，1–120 按要的数列出，超过 120 说明最多检查、显示前 120 条同层 active 候选；schema 也补上 why 同题冲突最多 120 条（`probe-arg-shape` 308→313）。 P265：`memory_audit({scope:"secret",limit:1})` 在库超扫描上限且有多条密钥命中时，只回一条「未扫 N 条」，反而把 high 的密钥命中挤没；抬头还写「共 2 项，先列最重的 1 项」。现在 limit=1 时保留一条高等级命中，未扫与未列命中数并入同一证据，抬头按实际 1 项计（`probe-audit` 84→87）。 P266：`memory_audit({scope:"secret",limit:2})` 在库超扫描上限且有多条密钥命中时，两条汇总占满额度，高等级的 `secret_in_memory` 被挤出回执（两条 low 写明「已列 0 条」）。现在 limit=2 保留第一条高等级命中，同一条 low 证据交代未扫 6 条、命中 2 条、已列 1 条、未列 1 条（`probe-audit` 87→90）。 P267：`memory_audit({scope:"project"})` 先在 `projectFindings` 对 `changes`/`pathNames`/`near` 各做 `slice(0, limit)`，主流程再统一截展示，抬头用截后的 `findings.length` 报总数；库里有 5 组项目变体而 `limit=2` 时只写「共 2 项」。现在这三类都在汇总后统一按 `limit` 展示，抬头报「共 5 项，先列最重的 2 项」（`probe-project` 204→208）。 P268：`memory_audit({scope:"links"})` 的 `suspectPairs` 把建议的 `pairs` 硬顶 8 对，错边账有 10 对、`limit=20` 时面板原文列 10 对但 `suggestedArgs.pairs` 只有 8 对，`verifyBy` 仍承诺「确认 suspect_edges 消失」；超过 20 对或 `limit` 不足也不交代剩余对数，全部涉及 private 记忆时还建议 `mute` 空数组。现在与 `memory_link` 共享单次 20 对上限，按 `limit` 与可见性计算剩余量，在 `detail` / `verifyBy` 写明还剩几对、哪些不可见，全部不可见时改为稍后再查的只读建议（`probe-audit` 90→96）。 P269：`projectRepairPlan` 把语义近名预先截到 12 组，`memory_admin({action:"projects"})` 的文字又只列 6 组且不报余量，`memory_audit({scope:"project"})` 因此少计近名：14 组近名 + 8 组路径形的夹具，admin 只显示 6 组近名，审计只报 20 项而非 22 项。现在计划保留全部近名，展示按 limit 截并给出总数与剩余组数，审计按真实 22 项计数（`probe-project` 208→213）。 P270：`memory_admin` 的 `limit=0` 在整理账本、注入额度账、错边账、项目归一四处只报「一条都不列」却仍列条目（dream 列 5 条 / budget 列 1 条 / suspect 列 1 跳 / projects 列 1 组）；现在四处都按 0 条出，保留统计与余量说明，不再给条目或 mute 命令，四支断言各 +2（`probe-dream-panel` 13→15、`probe-spend` 28→30、`probe-neighbor` 144→146、`probe-project` 213→215）。 P271：`memory_admin` 的 `limitOf` 把纯空白 `limit` 当 `Number("   ")=0`，`dream` 等面板回「limit 给的是 0，这次一条都不列」，而调用者只是给了空白；直接调 `readDreamPanel` 也有同样一层解析。现在两处都把纯空白当「没给」回默认 5，`limit:0` 仍照办并说明（`probe-arg-shape` 313→315、`probe-dream-panel` 15→16，总 8,532）。 P272：`memory_project({group:"docs"})` 的 budget 截断不报少列篇数，文档内预算切掉子行时「…另 N 条」按固定 2 行减，只列 1 行会说成「另 1 条」（应为另 2 条），`budget:200` 一篇都不列也没有说明。现在 `docsOf` 按实际列出的篇数/行数算缺额与余量，尾部补「还有 N 篇没列（limit=K，budget 截断前只列了 M 篇）」（`probe-project` 215→222，总 8,539）。 P273：`memory_project({limit:1})` 先把每组列表按 `perGroup` 切掉再交给 `compactProject`，标题「§ 结构 N 条」和尾注「原文 N 条」都按切后的数量算，还会和画像里的完整总数（active 3 条）打架，也完全不说明 limit 截掉了多少。现在 `pickGroups` 只做组过滤；`compactProject` 接收 `perGroup`，标题/总数始终用完整 groups，展示层只取前 N 条并在尾部说明「还有 1 条没列（每组最多 1 条，截掉 1 条）」，P257c 同步改按真实总数断言（`probe-project` 222→227，新增 P273 前置+a–d，总 8,544）。 P274：`memory_audit({scope:"secret",limit:1})` 在没有「未扫」条目、命中却多于一条时，`capScopeFindings` 为「未列命中」汇总让位把唯一一格 high 命中 pop 掉，回执只剩 `secret_hits_capped`（命中 3 条；已列 0 条；未列 3 条）。现在保留第一条 high 密钥命中，把「命中 3 条；已列 1 条；未列 2 条」并入详情/证据/verifyBy，总数仍报「共 1 项」，`limit=2` 与 `limit=3` 的正对照不变（`probe-audit` 96→99，新增 P274a–c，总 8,547）。 P275：`memory_admin({action:"hygiene"})` 默认概览只遍历旧的 8 个类名（`NAME`），抬头和 `items` 却是 13 类；`unused`/`selfecho`/`inflate`/`plainkw`/`deadend` 有命中时直接消失，显式 kind 还输出英文键名。现在 `NAME` 补齐 5 个中文标签，默认与显式查询都列出全部 13 类（`probe-graph` 73→78，新增 P275a–e，总 8,552）。 P276：`memory_search({mode:"similar"})` 的 `k` 被 `memory_find_similar` 静默夹到 1–20 并四舍五入、`content_max` 被静默夹到 0–5000 并四舍五入，融合层原样传值且回执一字不提。现在两处都在融合层先归一，并在命中、空结果和预算收紧后的回执里保留夹值或取整说明（`probe-arg-shape` 315→323，新增 P276a–h，总 8,560）。 P277：`makeExec` 只把 `sessionId` 放进 `session.id`，vendor 的 `sessionIdOf` 读 `session.header.id`，导致引擎/共享服务的显式会话 id 在 vendor 侧全变成 null，多个会话共享 `sessions/unknown.json`、写入的 `source_session` 为 null、本会话刚写入的标记也认不出来。现在 `makeExec` 把非空 sessionId 同时写进 `header.id`，未传时仍走旧的 `core-<pid>` 兜底（`probe-core` 109→113，新增 C32a–d，总 8,564）。 P278：`budgetOf` 对小数预算静默 `Math.floor`（80.9→80、20000.9→20000），超上界时还把取整后的 20001 当原值报，`memory_read` / `memory_search` 都沿用它。现在小数取整会说「token 数只认整数」，超上界保留原值并说明取整与封顶（`probe-arg-shape` 323→330，新增 P278a–g，总 8,571）。 P279：`memory_search` 的 `context` 同时给小数与越界时只报「邻居只能整条数——这次按 N 条算（零头不算）」，`4.5` 取成 3 像是丢零头得 4、`-0.5` 取成 0 又不提负数。现在两个条件都点名并说清操作顺序：先丢零头再封顶到 3、负数不铺开；`probe-arg-shape` 330→335，新增 P279a–e，总 8,576。
> **0.68.0 里程碑** · 全面审查 190 项：形状不对按形状说，宽度不许被悄悄放宽
> **一、病：一批「给了但没照做」的口子。** 参数形状守卫只覆盖了最早那几支工具：`memory_search` 的 `docScope` 传数组仍被当成「没给」、list 模式在 execute 里早退绕过守卫；`memory_link` 的 `note` 给数字时连线照做、理由没存，`maxHops` 给字符串按默认 6 跳算且回执不提；`memory_admin` 的 `id`/`compare` 收到数字被 `String()` 成「123」再回「查不到」，`kind`/`since`/`until` 收到数组被拍平成「a,b」；`memory_remember` 的 `importance` 给布尔被说成「参数必填」、`supersedes` 里的非字符串项被静默丢掉、`docId`/`docTitle`/`overwrite`/`corrected` 给错形状既不落库也不吭声；`memory_update` 的 `status` 与库里同值仍重写并回「✅ 已更新」、整段换正文绕过 `shrinkGuard`（280 字压成 1 个字照写），`allowShrink:"no"` 又被 JS 真值当成允许。可见性面上，额度账把别人 private 的标题、id、注入次数与「归档它」的出路建议印出来，巩固摘要把 private 材料的小标题带进工作区条目，零命中的「库里有 N 条」把别人 private 的行算进去；`memory_remember` 的 `scope` 拼错一个字母会被静默退回该层默认（fact→workspace），回执一个字不提。`memory_read` 从 private 改成 workspace 时，private 时期留底的旧正文会被历史接口带出来；单字问句走原文兜底时覆盖度写死 0，精确命中却被报「只覆盖了这条问句的 0%」。
> **二、改法：守卫放到每个入口，宽度与权限只许显式放宽。** 形状守卫统一上提到工具 execute 入口并覆盖 `docScope`/`note`/`maxHops`/`id`/`compare`/`kind`/`since`/`until`/`importance`/`supersedes`/`docId`/`docTitle`/`overwrite`/`corrected`/`scope`；布尔开关统一走 `boolArg` 词表（`"no"` 就是 false，「大概吧」拒绝）；整段替换补上 `shrinkGuard`；同值写入不再重写 `updated_at`。额度账、巩固摘要、零命中计数都按调用者的 `hidden` 收窄，连合计也不含看不见的行；`scope` 非法值直接拒绝且一条不写，并进 schema。改可见范围时清掉 private 时期的留底（P176/P177），老库的 `private_since` 按最早时间补齐（P179）。星图的「跨工作区扩散」记成决策 D-22：`workspace` 不是检索硬边界，只有 `private` 是。单字兜底的覆盖度按 1 算。
> **三、判据与读数。** 新增 `probe-library-count` 4 条、`probe-consolidate-scope` 6 条、`probe-fresh-visibility` 11 条；`probe-foreign-private` 16→18、`probe-arg-shape` 8→99、`probe-literal` 18→20。全量基线 **209 支 / 8,229 条断言**，`verify`、`doctor`、`skeleton --check` 全绿；每条修复都做过红证（抽掉修复后对应断言转红）。
> **四、影响面与回滚。** 改动集中在 `lib/macro/defs/*`、`lib/macro/{spend,visibility}`、`lib/core/{owner,engine,foreign-private}` 与 `vendor/meow-memory/lib/index.js`；不动 schema、不改召回打分公式。逐条备份在 `D:\备份\<时间戳>-sync-before-p<N>`，单条回滚按报告同名路径覆盖，整体回滚 `git revert` 对应提交。
> **0.67.0 里程碑** · 全面审查 190 项：别人的 private 不许被算成「不存在」，时间与开关各归其位
> **一、病：看不见的东西被写成了「没有」，写得成的东西又被回执否认。** 星图把注册表里所有工作区的库索引进同一张图，可见性账却只算本工作区，别处的 private 顺着扩散原样印出来；节点 id 带工作区前缀，裸 id 的前缀比较从来没挡住过任何 private 节点。注入账本、待补队列、错边账、快照对比、项目别名各有一份工作区级文件，别人 private 的 id 或行会漏进去，修死链还会把别人的一对当死链摘掉。反思轮照提示词回「无需记忆」被判成「上次反思白做」，写成一成一半也只按「有没有条数」算成功。`memory_project` 极小预算只回画像、不说原文多大；`rerank:false` 仍注册一个永远返回 null 的 provider，稠密融合把票让给一个关掉的 CE。命令行连续卡住时没有任何提醒，整理轮次靠人记得开。
> **二、改法：可见性补到跨库与每一份旁账，时间与开关给出可核对的合同。** 新增 `lib/core/foreign-private.js` 扫别的工作区 `mem_owner` 里 private 的 id 并进 hidden（只读、缓存 60s），星图节点 id 取最后一段比前缀；待补队列、注入账本、错边账、快照总数、项目别名都按 hidden 收窄，列不出时只报数并说清「不是账空的」。反思卡按「窗口 + 轮次」结账并认「无需记忆」与部分成功；ambient 缓存键带上库目录；dream 下一组没送出去时记 `dreamunsent` 并在下一拍补送。`consolidate` / `autoSupersede` 默认改成自动、面板取值写规范词、旧配置的 `auto` 继续认；`injectMaxChars` 从 meow 段进得了面板，显式 0 说成「不按字数截」；`rerank:false` 不再注册 provider。命令连续非零退出 5 次触发一次反思，反思摘录预算给到 12k，`reflect:false` 真正生效。新增 `docs/LIFECYCLE.md`：created_at 只在写入时定、updated_at 随改动前进、dream 封存只许往前推、到期提醒另存旁表不改 status。
> **三、判据与读数。** 新增 `probe-foreign-private` 16 条、`probe-cmd-stuck` 10 条、`probe-dream-unsent` 8 条、`probe-revision-warn` 6 条、`probe-revision-rotate` 10 条、`probe-reflect-settle` 18 条、`probe-lifecycle-times` 11 条；全量基线 **204 支 / 8,090 条断言**，`verify`、`doctor`、`skeleton --check` 全绿。CI 的发布面改成「先全量、后发布体检」，缺 deep.json 时明说「没跑到全量」，不再让一支体检红掉整个全量。P167 复计：`probe-arg-shape` 8→18 条——「给了但形状不对」不再被说成「没给」；`docScope` 传数组时也不再被当成「没给」照样跑普通检索。读数 **8,090 条**；P169 加 11 条（自己的库还没建出来时，引擎不再跳过可见性——新工作区第一次检索不会把别的工作区的 private 顺着星图扩散印出来），现为 **8,101 条**；P170（issue #3 F11）加 2 条（运维页的「项目与用量（只读）」：项目清单、用量账与最近活动（整理账本）读得到、并写清不建库不触发模型），现为 **8,103 条**；P172（issue #3 F4）加 6 条（时间戳合同：created_at 不随更新变、updated_at 才是最后一次写、读不改 updated_at；没有 dream_at 列，封存只推进 updated_at），现为 **8,109 条**；P173（issue #3 F11）加 2 条（详情里能看这条的历史版本：memory_read {history:true} 接到界面，U15/U15b），现为 **8,111 条**；P174 加 4 条（`patch` 给成字符串、空数组或混了非对象时，回执不再说「只给了 id」——把「给错了」和「没给」分开），现为 **8,115 条**；P175 加 11 条（`memory_update({scope})` 现在真能改可见范围：写它的 agent 能把 private 改成 workspace、也能改回去，别人改不了；同值不假装改过），现为 **8,126 条**；P176 加 2 条（private 改成 workspace / global 时，private 时期留底的旧正文会跟着公开：现在改范围时清掉 `memory_revisions` 与 `memory_validity` 里这条的旧版，并在回执里说清清了几段），现为 **8,128 条**；P177 加 3 条（改回公开时只清 private 那一段留底，private 之前的公开历史要留着；清完把版本账的「当前」与真正正文对齐），现为 **8,131 条**；P178 加 6 条（`memory_admin` 的 `id`/`compare` 收到数字或数组时不再被 `String()` 成「123」再回「查不到」，别名表里的数字/布尔 from/to 也不再被当成项目名写进去——形状不对就说形状不对），现为 **8,137 条**；P179 加 3 条（P177 给老库补 `private_since` 列时只 ALTER、不补值：老库里已经是 private 的行留着 NULL，一改成 workspace 又按 since=0 清全部历史——现在打开库时按这条记录最早的时间补上，分不清的按「多清」方向走），现为 **8,140 条**；P180 加 3 条（`memory_admin` 的 `action` 收到对象/数组时不再 `String()` 成「[object Object]」再报未知 action——形状不对就说形状不对），现为 **8,143 条**；P181 加 5 条（体检的 `kind`、整理账的 `since`/`until` 收到数组时，以前被 `String()` 拍平成「a,b」再报「写法被打回」——现在直说形状不对；`project` 的单元素数组与 `group` 的数组本来就有带说明的守卫，这一轮钉住它们不被改回去），现为 **8,148 条**；P183 加 7 条（布尔开关的字符串词：`expand:"false"` 不再按默认「开」算，`history:"true"` 不再被当成没给，`allowShrink` / `apply` 的 "true" 也会生效；含糊的值仍按默认并说明，`memory_project` 的 `profile` 形状在动库前就判），现为 **8,155 条**；P184 加 5 条（`memory_remember` 的 project/level 给数组或数字时要报形状而不是「必填」，keywords 里混了非字符串要交代丢了几项），现为 **8,160 条**；P185 加 4 条（`memory_update` 的 status/project 数组先说形状，`keywords` 混非字符串要交代且能用的词仍写入），现为 **8,164 条**；P186 加 4 条（条数 / 预算参数收到布尔或数组时不再被 `Number()` 悄悄转成数字，先说形状再退回默认），现为 **8,168 条**；P187 加 4 条（星图侧数值参数收到布尔 / 数组时不再被 `Number()` 转成数字，按默认并说明；真数字与权重 0 的正对照不变），现为 **8,172 条**；P188 加 4 条（`memory_remember` 的 `importance` 给布尔时说形状而不是「参数必填」；`supersedes` 里的非字符串项点名第几项没算，字符串 id 照旧取代），现为 **8,176 条**；P189 加 4 条（`memory_search` 的 `context` 给布尔 / 数组时说形状并按 0 算、`as_of` 给数字时直接说形状，不再静默查现在），现为 **8,180 条**；P190 加 4 条（`memory_update` 的 `goal` / `expires_hint` 给非字符串时说形状；`subcategory` / `docId` / `docTitle` / `corrected` / `overwrite` 说「只在 remember 写入时能定」，不再说成「只给了 id」），现为 **8,184 条**；P192 加 3 条（`memory_update` 的 `status` 与库里同值时不再写一遍、不再回「✅ 已更新」：`updated_at` 不动，回「status 已经是 X」；真改与正对照各一条），现为 **8,187 条**；P193 加 3 条（`memory_search` 的 `project` 给数字/布尔时说形状，不再当成叫「5」的项目去查；字符串正对照），现为 **8,190 条**；P194 新增 4 条（零命中的「库里有 N 条」只数看得见的行，别人 private 的行不许算进去），208 支 / **8,194 条**；P195 新增 6 条（巩固摘要把 private 材料的小标题带进工作区：摘要范围跟着材料走、内部写入补记归属），209 支 / **8,200 条**；P196 加 3 条（额度账按调用者的可见范围结账：别处 private 的标题、id、注入次数与「归档它」的出路建议不再印出来，8 位短 id 也挡得住），209 支 / **8,229 条**（P203：整段换正文绕过了 `shrinkGuard`——280 字压成 1 个字也照写，而 `allowShrink:"no"` 又被当成真；现在整段替换过同一道门槛、字符串布尔按词表认，`probe-arg-shape` 95→99；P202：`memory_remember` 的 `docId`/`docTitle` 给数字、`overwrite`/`corrected` 给字符串时既不落库也不吭声；现在四个字段都按形状拒绝，`probe-arg-shape` 90→95；P201：`memory_remember` 的 `scope` 拼错一个字母会被静默退回该层默认（fact→workspace），回执一个字不提，用户以为收窄成 private 了；现在非法值拒绝且一条不写、`scope` 进 schema，`probe-arg-shape` 86→90；P200：单字问句走原文兜底时覆盖度写死 0，精确命中却被报「只覆盖了这条问句的 0%」「弱命中」；现在按 1 算，`probe-literal` 18→20；P199：`memory_link` 的 `note` 给数字时连线照做、理由没存，`maxHops` 给字符串时按默认 6 跳算且回执不提；现在前者拒绝且不连、后者说清按默认算，`probe-arg-shape` 81→86；P197：D-22 把「星图跨工作区扩散是有意的、只有 private 是硬边界」记成决策，词表同步说清 workspace 不是检索硬边界；`probe-foreign-private` 17→18 条钉住这句口径；P198：`memory_remember` 的 `expires_hint` 给数字时不再「照写但不记到期、回执不提」，与 `memory_update` 一样先说形状、一条不写，`probe-arg-shape` 78→81；P204：零命中的「库里有 N 条」用了 `db.list(status:"all")`——`status` 是等值过滤，等于查 `status='all'` 的行，于是任何零命中都被说成「工作区还没有记忆（0 条）」，as_of 回溯与归档挡词全中；现在不过滤 status，`probe-core` 108→109；同一轮把 `rewriteGuard` 排到 `shrinkGuard` 前面（lesson 重写先给 patch/append 或 rewrite: true 的出路），`rewrite: true` 视为明确重写、不再按缩短拦，`probe-update-guard` 14→16）。

> **0.66.0 里程碑** · 全面审查 159 项：「给错了」与「没给」分开说，写下的东西不许被回执否认
> **一、病：回执常常在替调用方改写事实。** `memory_read({id:["0mx"]})` 明明给了东西，却报「id 不能为空」；`memory_project({project:["p"]})` 把数组拍平成 `"p"`，名字对不上就说这个项目没有记忆；`--expires 2026-12-20` 先打「这次什么都没改：只给了 id」，紧跟着又打「⏳ 记下到期时间」，并以 exit 2 结束——到期账其实已经落库，脚本却当它没写。
> **二、改法：形状不对按形状说，写成的东西按写成的说。** 四处 `id` / `project` 空值分支先判「给了但不是字符串」，数组 / 数字 / 对象各自显示原形并说明这次没有读 / 改 / 查；到期提示只改旁表时，前一句改成「库里的字段这次一个都没写……到期提醒不在那张表里，是另存的——下面那条就是已经记下的结果」，CLI 退 0。
> **三、判据与读数。** 新增 `tools/probe-arg-shape.mjs` 8 条、`tools/probe-expiry-only.mjs` 7 条；全量基线 **203 支 / 8,068 条断言**，`verify` ALL PASS、`doctor` ALL PASS、`skeleton --check` 同步。红证逐条做过：抽掉修复后 `probe-arg-shape` 报 5 条、`probe-expiry-only` 报 4 条（含 2 的退出码与原始文案）。后续补丁：P158 新增 `tools/probe-foreign-private.mjs` 16 条——星图把注册表里所有工作区的库索引进同一张图，别处的 private 条目不在本工作区的归属账里，旧写法会顺着扩散原样印出来；同时修了节点 id 前缀与裸 id 对不上、private 节点从来没被挡住的老洞。P159 再加 1 条（跨库 private 名单按库文件版本失效，刚写成 private 的那条立刻被挡）。、P160 加 2 条（发布面体检不许抢在全量前面：它先红会让全量一次都不跑，deep.json 缺失还被说成「判据红了」；现在顺序对调、发布面 always() 跑，缺 JSON 时说「没跑到全量」）。现为 **8,059 条**（P162 另新增 probe-cmd-stuck 10 条）。P162 再把两个「自动」开关的默认从 suggest 改成自动：`consolidate=write` / `autoSupersede=apply`，面板取值改成规范词、旧配置里的 `auto` 继续认作自动（三个探针 +8 条）。
> **0.65.0 里程碑** · 全面审查 147 项：可见性走完每条读写路径、持久化不再无界、启动与配置不再静默失效
> **一、病：功能都对，边界都不对。** 这一轮不是「某个按钮点了报错」，而是把每条路径的边界挨个走了一遍：可见性（private）在写路径的去重合并、冲突提醒、版本沿革、相似检索、主题页、项目画像、审计密钥扫描、注入现状串上都有漏口——有的会把别人的正文合并掉，有的只是把 id 与标题念出来；持久化面则是一串「只增不减」：合并关键词无上限、重要度 99 能长期压榜、导入覆盖只删正文不删旁表、成本账只追加从不轮转、版本档索引里的 name 能越界到目录外；启动与配置面，第二个 serve 会顶掉发现文件却让第一个继续握着同一个库，config.json 写错类型要等引擎深处才炸，而 agent.id / projectDir 写进配置后压根没人读；星图面板的路由是主人自己的视图，但 agent 工具面必须逐条过滤（这一层本来就对，复核后确认）。
> **二、处方：每条都改在根因，并留一条能打红的判据。** 可见性统一到「全 id 或 8 位短前缀」一个口径（读、写、合并、版本、画像、主题页、注入、审计、星图邻居各自接上）；关键词截 24、重要度夹 1–4（写入、更新、合并、打分四处同口径）；导入覆盖按 id 清四张旁表；成本账 2 MB 轮转并两代一起读；serve 的 requestId 幂等账落盘（重启后补交不再写两遍）；第二个 serve 先探活再拒绝；config 逐键校验类型与路径，agent.id / projectDir / homeDir 真正进引擎并以实况回报；版本档索引只认自生成的文件名；围栏块头的 sep 夹 0–2；空窗口不再开一场空梦；补交成功时正文交代「先补了 N 条」；检索参数给脏了不再把「不是数字」说成「超出范围」。高频问句缓存（默认关）按整库写水位失效：新写一条更贴题的记忆，不会再拿旧回执顶上。库快照的「新写/丢掉」样本也过隐藏账，别人 private 条目的标题不再被念出来。serve 重启后补交命中去重账，回执会说明「这笔早已写进库、没有写第二遍、原文没留底」，不再是一片空白。按句改时漏写 `replace` 不再被当成「删掉这一段」：明确说「这次没改」，要删请写 `replace: ""`。列表视图的标题与首句按码点截断，emoji 与生僻字不再被劈成半个代理对。凡是说「N 字」的地方（lesson 120 字闸、正文预算提示、项目画像的原文/这份）也统一按码点数，emoji 不再被算成两个字。散在十四个文件里的截断统一收进 `lib/macro/clip.js`（`clipText` / `cutHead` / `cutTail` / `charCount`），不再各写一段 `slice`。星图的失败话术改为按正文分辨：刚写完一条记忆就去连线时排队重试（节点还没建进图，不等于记忆丢了），两端是同一条则当场拒绝、不排一条自连的欠账。列表模式里 `days` 是负数/带零头、`offset` 是负数、`k` 小于 1 时，回执会说清「按几算」，不再把夹过的数字当成原样照办。`memory_link` 的 `pairs` 整批形状都不对时，除了「缺 a / 缺 b」还会说清「有 N 对形状不对」，不再让那几对悄悄消失。审计的 `scope` 拼错时不再静默按 `all` 跑一遍，而是明说「一条都没查」。项目页的 `group` 拼错时，短文路径也不再静默忽略，一律原样全量并注明「这次没按组筛」。蓝图发布改正文时补上 `memory_validity`（baseline 与 blueprint 两段、区间首尾相接）：`as_of` 能读到发布前的旧版与发布后的新版，不再让历史被静默改写或旧版被无限续命。写进 `hit@N` / `MRR` / `recall@N` 的评测读数若没点明是哪把尺子（README / docs / 文件:行），回执会提醒补出处——数字离开口径就是错的。`memory_read` 现在能正面读历史（`history:true`）：按旧 → 新列出最近 10 段版本，每段带时间区间、原因、状态、字数与首句，当前那段标「←当前」，更早的段数也会说清；别人 private 的条目连时间线都不给——历史不再只剩 `restore:N` 这条盲退路。`memory_read` 也认 `as_of`（原先被融合层静默丢掉，传了照样读现在）：读那一刻生效的版本，早于创建就明说「那时还没这条」，不存在的日期直接拒绝；时间线把「←as_of 时生效」标在真正生效的那段。补交彻底失败的行也终于有回执了：以前只往 `pending.dead.jsonl` 里一塞就没人再说，现在当次回执就报「另有 N 笔没写进库」，`attach` / `share` 也列死信条数。`memory_update` 把一字不差的正文当「写过了」这条也堵上了：现在说「这次没改」，不再把那条老记忆的 `updated_at` 拨新。取代链也跟着 `as_of` 走：回溯到取代发生之前，回执不再说「你手上是退位的那条」，链行按那一刻的库算。`memory_project` 的 `budget` / `limit` 给负数或非数字时不再静默按「全量 / 不限」跑，而是明说这次一条都没查。`memory_audit` 的 `limit` 被夹到 1–50 时也说出来，不再把「被夹了」读成「就这么多」。`memory_admin` 的 action 写错时列出全部合法值，并说清这次什么都没做。`memory_search` 的 `context` 被夹到 0–3 时也说出来，不再把「铺了 5 条邻居」读成真的铺了 5 条。带了小数的 `importance` 会说出原值（原先 remember 只说「number 不是整数」，update 干脆不说）。超 200 字的 `docId` / `docTitle` 被切片时也说出原长度。`as_of` 回溯时的 `context=N` 邻居也按那一刻取：回溯时刻之后才写下的邻居不再混进「当时」的回执，被改过的邻居显示当时那一版正文。`private` 这类「按条设可见性」的想象也堵上了：它从来不是调用参数，可见性由宿主按 agent 与该层默认算（`config.visibility`）；把 `private: true` 写进 `memory_remember` 时，回执会明说这条没有按条开关、这次按当前配置处理，不再让人以为它只有自己看得见。`as_of` 的适用面也说清了：只有 `memory_search` / `memory_read` 认它，写、项目、连线、管理、审计收到它时会在回执里明说「这次不生效、按当前状态做的」，不再装作照办。取代一条别人 private 的旧条目时，回执不再说「没找到（可能已归档或删除）」，而是说清「那是另一个 agent 的 private 记忆，你看不到也改不了」——两种处境在 `memory_read` 那边同形，这里拿可见性账再分一次。
> **三、判据与读数。** 全量 check-all **163/163 通过、7,501 条断言**、692.7s（P51 又加 3 条、P52 加 2 条、P53 加 5 条、P54 加 3 条、P55 加 2 条、P56 加 1 条、P57 加 4 条、P58 加 3 条、P59 加 1 条、P60 加 5 条、P61 加 1 条、P64 加 7 条、P65 加 4 条、P66 加 6 条、P67 加 5 条、P68 加 2 条、P69 加 12 条、P70 加 4 条、P71 加 8 条、P72 加 2 条、P73 加 7 条、P74 加 9 条、P75 加 4 条、P76 加 5 条、P77 加 3 条、P78 加 2 条、P79 加 5 条、P80 加 3 条、P81 加 3 条、P82 加 3 条、P83 加 8 条、P84 加 2 条、P85 加 8 条、P86 加 5 条、P87 加 4 条、P88 加 2 条、P89 加 4 条、P90 加 3 条、P91 加 3 条、P92 加 3 条、P93 加 3 条、P94 加 4 条、P95 加 2 条、P96 加 2 条、P97 加 3 条、P98 加 9 条、P99 加 7 条、P100 加 7 条、P101 加 9 条、P102 加 3 条、P103 加 3 条、P104 加 3 条、P105 加 6 条、P109 加 3 条、P110 加 3 条、P111 加 3 条、P112 加 4 条、P113 加 3 条、P114 加 3 条、P115 加 3 条、P116 加 2 条、P117 加 6 条、P118 加 5 条、P119 加 5 条、P120 加 12 条、P121 加 13 条、P122 加 7 条、P123 加 5 条、P124 加 3 条、P125 加 3 条、P126 加 2 条、P127 加 2 条、P128 加 5 条，、P129 加 6 条，、P130 加 2 条、P131 加 6 条、P132 加 3 条、P133 加 8 条、P134 加 6 条、P136 加 4 条、P139 加 5 条、P140 加 10 条、P141 加 3 条、P143 加 13 条、P144 加 10 条、P145 加 13 条，、P146 加 10 条（另补 P137 遗留的 2 条；`probe-audit` 队列空时不再建库）、P147 加 5 条（同一旧名的两个目标以前后者静默盖掉前者）、P148 加 3 条（参数形状不对不许当「没给」）、P149 加 8 条（`id` / `project` 收到数组、数字、对象时不再报「不能为空」）、P150 加 7 条（只改到期提示不再说成「什么都没改」，CLI 退 0）、P151 加 18 条（改正文时改前版本没留成底，回执以前照样说「已更新」；配置里的 injectMaxChars 从 meow 段进不了工具面，0 还被冒充成「没设」；dream 的下一组没送出去时，租约已推进、过期就封存清计划，那一组材料永远没进过模型），P152 加 1 条（注入缓存键带上 projectDir）、P153 加 14 条（反思待验卡按窗口/轮次结账 13 条、三语 stale/archived 合同 1 条），现为 **8,022 条**（P157 又加 3 条：极小预算的原文规模、关掉重排时撤掉 provider；P156 加 5 条：反思轮「无需记忆」与部分成功；P155 加 12 条：版本轮转 10 条、注入预算口径 2 条）；P106 不加断言，只把 `stats` 守成只读（空工作区不再为看一眼就落一个空库），并把 schema 体积口径校准到实测 18,352 B（宿主判据 18,000→18,600）、整字面量预算抬到 168,000 B）；verify ALL PASS、doctor ALL PASS、skeleton --check 同步。英文 LoCoMo 纯词法复测（1,531 题、k=20、context=on@4、数据集 hash 79fa87e90f04）：**hit@1 0.4840 · hit@5 0.7609 · hit@20 0.8726 · MRR 0.6022 · recall@20 0.8097**，检索 p50 13.04 ms / p95 16.86 ms——52 个修复之后检索没有退，读数还高于 0.36.x 时期记录的旧口径。
> **四、已知不做。** memory_validity 不设上限（它是 as_of 的正式历史，删了就无法回到某一刻）；dream_log 不设保留（增长慢，2 行 / 2 KB 量级）；写路径去重是线性扫描（1 万条约 300–500 ms，量级可接受，改它要动 vendor 去重语义，收益不足）；版本史一次只列最近 10 段（更早的仍在库里，只是不一次全印，免得一次读记忆就把上下文塞满）。
> **五、影响面与回滚。** 改动集中在 lib/core（trust/config/serve/fence/engine）、lib/macro（ambient/topicpages/project/audit/cost/portability/visibility 等）与 vendor/meow-memory/lib/index.js；不动 schema、不动召回打分公式。每个 P 的备份都在 D:\备份\<时间戳>-sync-before-p<N>，单条回滚按报告同名路径覆盖，整体回滚 git revert 对应提交。

> **0.64.0 里程碑** · 设计层收口：写接口按同源判定、遥测有读口、计划任务按 dataDir 分开、白主题对比度过 AA
> **一、病：逻辑没坏，设计站不住。** ①星图的写围栏只问「Origin 是不是 loopback」，可 `Origin` 是浏览器自己写的一个头，不是身份：同机另一个端口的页面、被 DNS rebinding 骗过的浏览器、以及任何非浏览器客户端都能随手伪造；而注释里写的「Host 必须本机」其实没实现。②`events` 表从建库起只写不读，`listEvents()` 没有任何调用方，面板上问不出「谁在什么时候写失败过」；kind 是自由字符串，拼错一个词就永远查不到。③Windows 计划任务名硬编码 `MacroMemoryServe`，同一台机器上两份 dataDir 会互相覆盖、卸载时删掉对方。④白主题 `--fg3` 对画布 4.24:1、`--fg4` 对白面板 2.61:1，低于 WCAG AA 的 4.5。
> **二、处方。** ①`sameOriginRequest()`：`Origin` 为空（同源导航/非浏览器）放行，有值则要求它的 `host` 与请求 `Host` **严格相等**，并拒绝 `sec-fetch-site: cross-site/same-site`；由 `allowWrite()` 统一使用，`isLoopbackOrigin()` 只留给一次性 `/unlock` 票据。②`logEvent` 收紧 kind 契约 `/^[a-z]{2,}\.[a-z]{2,}$/`（非法归 `misc.event`）、payload 截 1000 字、保留 2000 条；写围栏拒绝、区域增删、蓝图发布、unlock 成败都记账；新增只读 `GET /events?limit=N`。③任务名 `MacroMemoryServe-<sha1(dataDir)[:8]>`，装/卸只处理「指向本启动器」的旧全局任务，指向别处只告警不动手；`daemonStatus` 多报 `legacyRegistered`。④`--fg3` 改 `#5a616b`（画布 5.55 / 白面板 6.26）、`--fg4` 改 `#6a717a`（白面板 4.93），原值写进注释。
> **三、判据。** `probe-regions` 42→45（同源三条：跨站 Origin 被拒且写库前就拒、非浏览器无 Origin 放行、`?token=` 不再绕过写围栏；遥测三条：`write.reject` 带来源、`region.save` 带点数、所有 kind 符合契约）；`probe-nebula` 125→126（tokens.css 静态对比度全 ≥4.5）；`probe-mac` 28→29（任务名含 dataDir 短哈希、旧全局任务不误删）。每条都先红后绿：回退实现后对应断言失败，恢复后全绿。全量 `check-all` **153/153 通过、1 支按设计跳过**（`check-market` 等发版后补记，共 154 支；断言账本 7,336 条，本次实跑 7,281 条）、exit 0；`verify` ALL PASS；`doctor` ALL PASS；`skeleton --check` 同步；补完市场索引后 `check-market` 复跑全绿。
> **四、影响面与回滚。** 只动 `vendor/dsh-memory-nebula/lib/host/{http,store}.js`、`lib/core/daemon.js`、`vendor/dsh-memory-nebula/lib/web/tokens.css` 与三支探针，不动七层表、schema、召回打分；旧数据无迁移，`events` 里的历史 kind 不合法时按原值读出、只是不再新写。设计取舍与外部参照记在 `reports/DESIGN-2026-12-13.md`，工作树可 `git checkout -- <path>` 逐文件回退。

> **0.63.0 修复** · 全面审查：6 条会坏数据的 P1 与 16 条高频 P2 一次收口
> **一、病：审查出来的问题分两类。** 一类会真坏数据或真崩界面：事务深度在重连时被打成负数（之后所有写被当坏事务挡回，库变只读）、蓝图发布覆盖正文且强制复活人工归档的记忆、解释器围栏没锚定行首、导入覆盖只按导入文件自称的层删（同 id 跨层并存）、≥120 字 lesson 的「已被取代 / 已巩固」追句被 rewriteGuard 挡回、面板「挂进蓝图」在 `use strict` 的 IIFE 里读块级 `bp.id` 必抛。另一类是用户能直接踩到、改动局部的 P2：配置带 BOM 整份读不出、`saveConfig` 覆盖别人字段、401 被当 standalone 导致同库两个写者、卸载服务删掉活着的 `serve.json`、删掉正文日期后旁表还念「已过期」、`pruneSnapshots(NaN)` 删光快照、12 位时间戳永远匹配不到快照、`gap` 快照被当改前备份、待补连线队列无锁、`/ingest` 无节流、sidecar 无 `busy_timeout`、画布 tooltip 空正文抛错，以及三支恒真断言、`check-all` 放过 0 断言的探针、`restore-live-db` 默认源会盖库。
> **二、处方：每条都改在根因上。** P1：事务深度改单调计数 + 断线即重置；蓝图发布前把旧正文写进 `memory_revisions`，并用 `blueprint_archived:<id>` 元数据只复活自己归档过的 id；围栏正则加行首锚与语言白名单；导入先跨七层删同 id 再插；`memory_update` 追加句带 `rewrite: true`；`page.href` 移到选中蓝图之后。P2：读配置剥 BOM、`saveConfig` 用 mtime/size 做乐观锁、tmp 名带 pid+随机；token 改定长比较并拦跨站 Origin、`/events` 封顶 64；401 返回 `stale/unauthorized` 且写路径直接 `readonly` 拒绝；卸载前 `process.kill(pid,0)` 判活、删 `serve.json` 需 `--force`；日期消失即清旁表；`keep` 非有限正数一份不删；时间戳改前缀匹配；`gap` 快照强制补一份；连线队列加文件锁；`/ingest` 加 300ms 闸；sidecar 加 `busy_timeout=3000`；tooltip 对空正文兜底。
> **三、判据。** 全量 `check-all` **154/154 通过、7,326 条断言**、exit 0（本轮新增/改写断言：`probe-core` 39、`probe-serve` 24、`probe-snapshot` 41、`probe-expiry`、`probe-host`、`probe-packtool` 18、`probe-offline-queue` 13、`probe-relink-pass` 21、`probe-blueprint` 58、`probe-blueprint-ui` 30 等）；`verify.mjs` ALL PASS；`doctor` ALL PASS（与装机树逐文件一致、`vendor/VENDOR.json` 指纹重算）；`skeleton --check` 同步。审查与改法分别记在 `reports/AUDIT-2026-12-12.md`、`reports/FIX-2026-12-12-P1.md`（含 P2 批次）。
> **四、已知问题。** 审计 P2 里四条牵动装机与权限面的项没做：daemon 任务名带 dataDir 短哈希、nebula 路由鉴权模型重构、蓝图/网关权限矩阵、遥测字段收敛；P3 的设计取舍类建议未动。
> **五、影响面与回滚。** 改动面 40 余个文件（core / macro / vendor / tools），不动 schema 与召回打分公式；发版前装机树与真机树备份在 `D:\备份\20261213-003811-sync-before-p2`，按同名路径覆盖即可还原，工作树可 `git checkout -- <path>` 逐文件回退。

> **0.62.10 修复** · 星图项目分区只认主项目，来源节点与复合标签不再长出重复的区
> **一、病：同一张图有三套口径。** 来源节点带 `project: 技能 / MCP / 插件`，被凹包当成项目，于是画布里长出「插件」「MCP」这种假区；`project` 又是逗号分隔的多标签，旧实现按原始串分组，`dsh`、`dsh,全局`、`dsh,Remote Connect DSH` 各画一块；左栏按 `projectNames` 成员计数，一条记忆能同时算进好几行，和画布的一个点只进一个区对不上；LOD 聚合用主项目键，边和节点跳过却仍读原始 `project`，缩小后复合串的点会留在已经合并的区外面。
> **二、处方：先算一个主项目，再让四层共用它。** `splitProjects()` 拆标签，`projectCounts` 按工作区统计，`primaryByNode` 选本工作区出现次数最多的标签；并列时 `全局` 排最后，多标签里跳过 `全局`，只有单独归属时才让 `全局` 当主项目。来源节点 `projectPrimary=''`，`star-hull.cleanNodes` 跳过来源与空项目；`render.js` 的画布筛选、`projectKeyOf()`、LOD 边与节点跳过、`app.js` 的项目轨和点击筛选全部读同一个键。复合串因此并回主项目，来源不再占区，空项目不再生成「未分组」。
> **三、HTTP 序列化补上关键字段。** `publicGraph().shape` 以前没带 `projectPrimary`，浏览器拿到的图只能回退原始 `project`，服务端算出 7 个主项目、页面仍可能显示 15 个标签。现在 `nebula.js` 统一输出：新节点为真实主项目；旧缓存为 `null`，前端回退原始 `project`；来源/无项目为空串，不回退。旧图兼容和「来源不冒充项目」两个语义因此分开。
> **四、判据。** `probe-hull` 18→21（来源节点与空项目不形成凹包）；`probe-nebula` 117→125（项目轨排除来源、画布/左栏/LOD 同主项目键、HTTP 分页节点保留字段且旧缓存留 null）；两支全绿 `21/21`、`125/125`。真实库预览：Remote Connect DSH 355 节点，原始 10 个标签→4 个主项目/4 块区/1 个来源；当前库 2733 节点，原始 15 个标签→7 个主项目/7 块区/3 个来源。`check-client-bundle` 16 项 PASS，`skeleton --check` 同步。
> **五、影响面与回滚。** 只改星图 host/web 与探针，不动七层表、schema、召回打分或任何记忆条目的 `project` 原串；多标签信息仍保留，画布只是选一个主项目来画。发版前备份在 `D:\备份\20261212-1819-nebula-project-primary\` 与 `D:\备份\20261212-1855-nebula-publicgraph\`，按 manifest 覆盖同路径即可还原。**本机全量例外：** `D:\dsh-home\profiles\desktop\node_modules\dsh-macro-memory` 存在但当前 shell 被 ACL 拒绝，`check-yaml` 的 C3b 因此红；这是本机权限问题，发版以 GitHub Actions 干净 runner 的全量结果为准，不在本机把红说成绿。

> **0.62.9 修复** · 详情抽屉关闭后不再留在 Tab 顺序与可访问性树里
> **一、病：抽屉只是滑出屏幕，并没有真正关闭。** `#detail` 关闭态只有 `transform: translateX(calc(100% + 24px))`，DOM 仍在、`tabindex="0"` 仍在、里面的关闭按钮和正文也仍在。键盘用户从页面 Tab 过去会落进屏幕外的抽屉，读屏也会把「记忆详情」当成一直存在的区域念出来。
> **二、处方：关闭态加 `inert` 与 `aria-hidden`，打开时恢复。** `index.html` 的 `#detail` 初始就带 `inert aria-hidden="true"`；`showDetail` 在内容渲染完、加 `show` 之前移除两者；`closeDetail` 在移除 `show` 后重新加上，再归还焦点。滑出动画保留，但关闭态不可聚焦、不进可访问性树。
> **三、与既有焦点逻辑的衔接。** `canRestoreFocus` 原本就会拒绝 `closest('[inert]')` 的节点；抽屉一关，从详情里点开的项目卡就不会再把焦点还给抽屉内的旧按钮，而是退回画布入口。这条链路已复核。
> **四、判据。** `probe-nebula` 116→117（新增「详情抽屉关闭时移出 Tab 顺序与可访问性树」）；`node --check app.js` 与 `node --check tools/probe-nebula.mjs` 通过。tag 前全量 **153/153 通过，1 支按设计跳过**（`check-market`，55 条不进本次实测；断言账本合计 154 支 / 7,277 条，本次实跑 7,222 条）、墙钟 **284.1s**、exit 0。
> **五、影响面与回滚。** 只改星图 Web 静态 `app.js` / `index.html`、`tools/probe-nebula.mjs` 与版本/文档锚点，不动七层表、schema、召回或服务端写入。发版前备份在 `D:\备份\20261212-1732-nebula-detail-inert-0.62.9\`，按 `MANIFEST.sha256` 覆盖同名文件即可还原。

> **0.62.8 修复** · 详情抽屉关闭时把焦点还给打开它的人
> **一、病：抽屉关了，焦点留在原地。** 0.62.7 补齐了卡片、看板、画像三个居中面板的焦点归还，但详情抽屉 `#detail` 是独立的 `aside`，`closeDetail()` 只移除 `show` 类并清空选中，没有记录打开者。键盘用户从画布按 Enter 打开详情、再按 Esc 或关闭后，焦点可能留在已隐藏的抽屉里，也可能掉回文档开头。
> **二、处方：抽屉也记住入口，关闭时按可聚焦性归还。** `showDetail` 只在抽屉由关到开时记录 `document.activeElement`；详情里点邻居换内容不覆盖入口，避免记住一个马上会被重画的节点。`closeDetail` 关闭后调用统一的 `focusRestore`，只还给仍可见、可聚焦、未 `inert` 的元素；入口随卡片/看板/画像一起隐藏时不会硬聚焦隐藏节点。与 `openProject` 的衔接保留 fallback：项目标签先触发 `closeDetail`，再由 `enterModal` 接住可达的详情入口。
> **三、判据。** `probe-nebula` 115→116（新增「详情抽屉关闭时焦点回到打开它的元素」）；`node --check app.js` 与 `node --check tools/probe-nebula.mjs` 通过；另用真实 DOM 语义模拟脚本覆盖三种分支：打开-关闭、详情内换邻居不覆盖入口、入口已隐藏不抢焦点，输出 `DETAIL_FOCUS_SIM_PASS`。tag 前全量 **153/153 通过，1 支按设计跳过**（`check-market`，55 条不进本次实测；断言账本合计 154 支 / 7,276 条，本次实跑 7,221 条）、墙钟 **273.6s**、exit 0。
> **四、影响面与回滚。** 只改星图 Web 静态 `app.js`、`tools/probe-nebula.mjs` 与版本/文档锚点，不动七层表、schema、召回或服务端写入。发版前备份在 `D:\备份\20261212-164959-nebula-detail-focus-0.62.8\`，按 `MANIFEST.sha256` 覆盖同名文件即可还原。

> **0.62.7 修复** · 面板直切时焦点先认真正的触发者，关闭后不再落回隐藏按钮
> **一、病：记录焦点的时机晚了一步。** 0.62.6 的 `enterModal` 在打开新面板之后才读 `document.activeElement`；但 `openCards` / `openProject` / `openBoards` 会先关闭别的面板，`leaveModal` 已经把焦点送回旧面板入口，于是新面板记住的是旧入口。用户从一个面板直接切到另一个时，关掉新面板会把焦点还给上一个面板的按钮；若那个按钮随旧面板一起隐藏，还会落到不可见元素上。
> **二、处方一：先抓触发者，再关别人。** 三个 open 函数在 `closeProject` / `closeCards` / `closeBoards` 之前保存 `const trigger = document.activeElement`，再把 `trigger` 传给 `enterModal(box, preferred, trigger)`。这样记录的是用户真正点的那个控件，不会被执行顺序污染。
> **三、处方二：首选不可见就退回旧入口。** `modalReturnFocus` 改为保存 `{ preferred, fallback }`；`leaveModal` 先试首选，失败再试 fallback。新增 `canRestoreFocus`：`isConnected`、`disabled`、`hidden`、`[inert]`、`getClientRects().length`、`visibility/display` 任一不合格就拒绝聚焦。旧入口也可能隐藏，此时干脆不抢焦点，绝不硬聚焦隐藏按钮。
> **四、判据。** `probe-nebula` 114→115（新增「面板直切先抓真实触发者，首选不可见才退回旧面板入口」）；`node --check app.js` 通过；另用一段真实 DOM 语义的模拟脚本做反向验证：同一场景旧代码返回 `oldTrigger`，新代码返回 `newTrigger`，`FOCUS_SIM_PASS`。tag 前全量 **154/154 通过**（154 支 / 7,275 条断言，墙钟 219.2 秒，exit 0）。
> **五、影响面与回滚。** 只改星图 Web 静态 `app.js` 与 `tools/probe-nebula.mjs`，不动七层表、schema、召回或服务端写入；只覆盖卡片、看板、画像三个居中面板，详情抽屉的焦点归还另开。发版前备份在 `D:\备份\20261212-162015-nebula-focus-return-0.62.7\`，按 `MANIFEST.sha256` 覆盖同名文件即可还原。

> **0.62.6 修复** · 星图面板不再被旧响应抢走，项目筛选与键盘焦点同步归位
> **一、病：五类晚到的旧响应。** 证据链、项目画像、项目卡片、看板、来源概览在关闭或切换后，旧请求回来仍会重画；项目卡片与看板还能同时打开，叠成两层；打开这些居中面板时焦点留在画布上，关闭也不回到触发按钮；项目画像的「只看这个项目」改了筛选，左栏项目轨却还亮着旧行。
> **二、处方一：每个面板一条请求序号。** `pathSeq` / `projectSeq` / `cardsSeq` / `boardsSeq` / `sourcesSeq` 在打开时自增并保存 `seq`，关闭时也自增；所有 `await` 与 `catch` 落盘前先比对，旧响应直接丢弃。看板里的屏蔽列表共用 `boardsSeq`，换页或关面板后不会把旧列表写回新面板。
> **三、处方二：卡片与看板互斥，焦点有来有回。** `openCards` 先 `closeBoards`，`openBoards` 先 `closeCards`；`enterModal` 记住打开前的焦点并把焦点送进关闭按钮，`leaveModal` 在面板真的关闭后送回原处；卡片与看板补 `aria-modal="true"`。
> **四、处方三：项目画像的筛选同步左栏。** 「只看这个项目」在改 `state.filter.projects` 后调用 `paintProjectRailActive()`，项目轨的 `on` / `aria-pressed` 与筛选状态不再分叉。
> **五、判据。** `probe-nebula` 107→114 条；`node --check app.js` 与 `node --check tools/probe-nebula.mjs` 通过；`doctor` **ALL PASS**。tag 前全量 **153/153 通过、1 支按设计跳过**（`check-market`，55 条不进本次实测；断言账本合计 **154 支 / 7,274 条**）、exit 0，墙钟 222.1s；补市场索引后复跑 `check-market`。
> **六、影响面与回滚。** 只改星图 Web 静态文件 `app.js` / `index.html`、`tools/probe-nebula.mjs` 与版本/文档锚点，不动七层表、schema、召回打分或服务端写入。发版前备份在 `D:\备份\20261212-153637-nebula-panel-race\`，按 `MANIFEST.txt` 覆盖同名文件即可还原。

> **0.62.5 修复** · 星图面板的焦点、搜索与主线不再被旧响应抢走
> **一、病：三处「晚到的旧响应」。** 命令面板关闭时只把面板 `hidden`，焦点掉到 `body`，下一次 Tab 从文档开头重来；搜索请求还没回来时按 Esc 清空，旧响应仍会把命中浮层重新打开；主线从 A 切到 B 时，A 的慢响应可能后到，把 B 的内容盖掉。
> **二、处方一：命令面板记住来路。** `openCmdk` 记录打开前的 `document.activeElement`（跳过 `body` 与面板内部元素），`closeCmdk` 在面板确实关闭后把焦点还回去；重复按快捷键只聚焦输入框，不重置已输入的内容。
> **三、处方二：搜索同时校验序号与查询词。** 成功分支从只看 `seq !== state.searchSeq` 改成 `seq !== state.searchSeq || q !== state.query`，失败提示也加同样的查询词条件；序号挡「两次请求撞车」，查询词挡「请求回来前已经清空或改词」。
> **四、处方三：主线请求编号。** 新增 `lineSeq`，`openLine` 在发请求前自增并保存 `seq`，成功与 catch 都先比对；`closeLine` 也自增，关掉面板即在途响应作废。快速从 A 切到 B 时，A 的旧内容不会再写回 `#lb-body`。
> **五、判据。** `probe-nebula` 保持 **107** 条（在既有搜索/cmdk/主线 check 内补 `cmdkReturnFocus` 记录与恢复、`q !== state.query`、`lineSeq` 成功与失败双检查、`closeLine` 作废）；`node --check app.js` 与 `node --check probe-nebula.mjs` 通过；`doctor` ALL PASS（两棵实装树 **449 个文件字节一致**）；`skeleton --check` 同步。tag 前 `check-market` 在 `MACRO_AWAIT_PUBLISH=1` 下按设计 SKIP 1 条，补市场索引后全量为 **154/154、7,267 条、exit 0**。
> **六、影响面与回滚。** 只改星图 Web 静态文件 `app.js`、`tools/probe-nebula.mjs` 与版本/文档锚点，不动七层表、schema、召回打分或服务端写入；运行中的面板刷新即用新静态文件，不需要重启宿主。同步前备份在 `D:\备份\20261212-145032-nebula-focus-race\`，`RESTORE.md` 列了两棵实装树各自的原路径与备份路径，按表复制回去即可还原。

> **0.62.4 修复** · 星图看板、命令面板与搜索框补上键盘和读屏语义
> **一、病：看板里有些行只能点。** 来源 / 真源 / 体检 / 项目卡 / 画像 / 主线时间轴的可点行是 `div` + `onclick`，Tab 聚焦不到、Enter/Space 不响应；屏蔽列表的「恢复」是 `span`，读屏只听到一行文字，不知道它能按。
> **二、处方一：可点行统一走 `keyboardRow`。** `boardRow` 只给有 `onClick` 的行加 `is-click`、`role=button`、`tabIndex=0`、Enter/Space 与可读标签；「恢复」改成真正的 `<button type=button>`，带 `aria-label` 与重入保护；CSS 只让可点行显示手指光标，并补 `:focus-visible` 焦点环。
> **三、处方二：命令面板做成 combobox。** 输入框 `role=combobox` 控制 `role=listbox`，每行 `role=option`；上下键、Home/End、Enter 可走，`aria-activedescendant` 跟着当前项，关闭时同步 `aria-expanded`；异步 recall 加序号，旧查询晚到不覆盖新列表。
> **四、处方三：搜索框指回真正的 listbox。** `#q` 的 `aria-controls` 从外层 `#hits`（`role=region`）改成动态生成的 `#hit-list`（`role=listbox`），读屏软件才能把输入框与候选列表关联起来。
> **五、判据。** `probe-nebula` 仍为 **107** 条（在既有 check 内补 `boardRow`/button/aria/CSS、cmdk combobox/listbox/option/`aria-activedescendant`/seq、`aria-controls=hit-list` 断言）；`node --check app.js`、`skeleton --check` 同步；`doctor` ALL PASS（449 文件字节一致）。tag 前 `check-market` 在 `MACRO_AWAIT_PUBLISH=1` 下按设计 SKIP 1 条（索引还停在 0.62.3，等 Release 后补记）且 exit 0；补市场索引后再跑一次全量，判据为 **154/154、7,267 条、exit 0**，耗时变慢的支按设计只提示、不判红。
> **六、影响面与回滚。** 只改星图 Web 静态文件、`probe-nebula.mjs`、`VENDOR.json` 与生成的 `SKELETON`；不动七层表、schema、召回打分与服务端写入。发版前备份在 `D:\备份\20261212-140000-nebula-board-a11y\`，回滚覆盖 `app.js` / `index.html` / `style.css` / `probe-nebula.mjs` / `VENDOR.json` / `SKELETON.md` 即可。

> **0.62.3 修复** · 星图搜索与面板行能键盘走完，单文件快照不再丢主题
> **一、病：搜索框只有鼠标能用。** 输入框能打字，但命中项是 `div`，Tab 进不去、上下键不响应、读屏也不知道当前选中哪条；清空输入只把浮层藏起来，旧 `hits` 与 `hitIndex` 还留在状态里，接着按 Enter 可能打开上一次的结果。
> **二、处方一：把搜索做成真正的 combobox。** `#q` 改为 `role=combobox`，结果区为 `listbox`、每条命中为 `option`，由 `aria-expanded` / `aria-selected` / `aria-activedescendant` 同步状态；ArrowUp/Down、Home/End、Enter、Escape 都能走，选中后焦点回到 `#skykeys`，结果列表本身只保留一个 Tab 停点。清空输入时同时清掉命中、索引与描述指针，避免旧结果被回车打开。
> **三、处方二：其余可点行补键盘入口。** 来源、记忆体检、项目卡、画像与主线时间轴等行统一走 `keyboardRow`，补 `role=button`、`tabIndex=0`、Enter/Space 与可读标签；折叠行补 `aria-expanded`，并给这些行加 `:focus-visible` 焦点环，键盘用户能看见自己落在哪一行。
> **四、处方三：单文件快照漏了样式底座。** `buildShareHtml` 只内联 `index.html` / `style.css` / 各个 js，漏了 `tokens.css` 与 `theme.js`；离线打开时 `#q` 计算色是 `rgb(0,0,0)`、背景透明，整个搜索框在深色底上等于消失。现在读取并内联这两份文件，`theme.js` 仍排在样式表之前，首帧不闪。
> **五、判据。** `probe-nebula` 103→**107** 条（combobox/listbox/option 角色、上下键与 Home/End、清空后旧结果不复活、快照必须内联 tokens/theme）；`check-client-bundle` 16/16、`skeleton --check` 同步；tag 前全量 **154/154**（`check-market` 按设计跳过 55 条），发版登记市场索引后为 **154 支 / 7,267 条**。
> **六、影响面与回滚。** 只改星图 Web 静态文件、`lib/host/share.js` 的快照构建与探针，不动七层表、schema、召回打分和服务端写入；发布前备份在 `D:\备份\20261212-132700-nebula-a11y-snapshot\`，回滚覆盖该目录列出的 10 个文件即可。

> **0.62.2 修复** · 星图详情能键盘走完，单条记忆有了可分享的深链
> **一、病：详情面板只有鼠标能走。** 证据行、常用记忆、同会话记忆与邻居都是 `div` 绑 `onclick`：Tab 聚焦不到、Enter/Space 不响应。邻居行的「屏蔽」按钮还包在可点区里，读屏会把行内删除能力当成外层按钮的一部分。
> **二、处方一：统一键盘行。** 新增 `keyboardRow`，给上述行补 `role=button`、`tabIndex=0`、`aria-label` 与 Enter/Space，并用 `ev.target !== row` 挡住行内按钮冒泡；邻居行拆成 `.nbr-open` 与同级 `.mini.kill`，CSS 补 focus-visible 焦点环与定位按钮的 `aria-disabled` 样式。
> **三、处方二：深链。** 详情操作栏新增「复制链接」，链接带 `?focus=<id>` 并去掉 `token`；启动时等图画完再打开该详情，成功就不再叠新手卡片；关闭详情或 404 时摘掉 `focus`，每次成功打开也把当前 id 同步回地址栏，刷新回到同一条。分页大图里若该星不在当前页，详情照开、定位按钮说明「先翻页」，不假装能跳。
> **四、处方三：竞态。** 详情请求加序号，连点两颗星时过期的响应与错误直接丢弃，不再把后点的内容盖回旧详情。
> **五、判据。** `probe-nebula` 96→**103** 条（键盘可达与焦点环、邻居按钮不嵌套、深链参数与 token 保留、过期响应、分页定位、404 清理）；`probe-nebula-routes` 4/4、`check-client-bundle` 16/16、`skeleton --check` 同步；tag 前全量 **153/153**（`check-market` 按设计跳过 55 条），发版登记市场索引后为 **154 支 / 7,263 条**。
> **六、影响面与回滚。** 只改星图 Web 静态文件与探针，不动七层表、schema、召回打分与服务端写入；备份在 `D:\备份\20261212-114614-nebula-deeplink-a11y\`，回滚覆盖 `app.js` / `style.css` / `probe-nebula.mjs` 三件即可。

> **0.62.1 修复** · 0.62.0 的 tag 已推出，但最后一批文档改动没重新生成骨架
> **一、病：代码过判据，CI 卡在生成物。** 0.62.0 提交 `f40bc28` 后，Release run `48920517887` 的 ubuntu / windows / macos 三个 `test` 作业全在「骨架文档与源码同步」一步失败：最后一次改 README、CHANGELOG、RELEASE、INTERNAL 之后没有重跑 `node tools/skeleton.mjs`，`docs/SKELETON.md` 仍记着旧体量。本地 `check-all` 不含 `skeleton --check`，所以 153 支 / 7,201 条全绿也没发现。
> **二、处方：tag 不动，补一个只同步生成物的补丁版。** 按 `docs/RELEASE.md`「tag 一旦推出不移动」，保留 `v0.62.0` 作为一次失败构建的记录，发 0.62.1；运行时代码、七层 schema、召回打分与 0.62.0 完全相同，只重生成 `docs/SKELETON.md`、把七处版本锚点与 INTERNAL 记录推到 0.62.1，并在市场索引登记真正的 154 支 / 7,256 条。0.62.0 不进市场索引。顺手修了 `probe-platform` P12 的调用形状：它把对象当 workspace 传，回执里出现 `[object Object]` 却照样判绿；改成真实三参调用并断言路径里没有这个占位符。
> **三、判据。** `skeleton --check`、`bump-version --check`、`doctor`、`probe-platform`、`check-all` 全绿；市场索引登记后 154 支、7,256 条。发版前本地必须先跑 `skeleton --check`——CI 也会跑，但它是在 tag 推出去之后才知道。
> **四、影响面与回滚。** 不改运行时代码与数据；从 0.62.0 升级只多文档同步。回滚即回到 `f40bc28` 的 0.62.0 代码，但不要重推 `v0.62.0` tag。

> **0.62.0 里程碑** · 账本不再只给两段原文，项目名审计补上多变体与路径形两个盲区
> **一、病：数据都在，眼睛不在。** `/meow-memory/ledger` 早就能返回注入账与成本账，但设置页只把两段 `pre` 原文摊开：要知道「这周注入多少轮、命中率多少、哪些工具最吃字符」，得自己从流水里数。项目名审计也有两个盲区：一组有多个同源变体时，旧逻辑只报一对，后面的变体被 `seen` 吞掉；`D:\document\数学网站` 这种路径形名字会混进「语义近名」，看起来像可以自动并。另有两处「为了跑而跑」：正常干活只要步数到了就硬凑一轮反思；反思/做梦本身是记忆任务，却还会再注入一份长期记忆。
> **二、处方一：先把账算成结构，再谈展示。** `lib/macro/injectledger.js` 的 `readInjectPanel` 新增 `stats`：轮次、注入/挡下、命中率、字数均值/中位/最大、闸门/压正文/同话题抑制、按原因与按邻域的分解、最近 12 轮、场次与会话合计、坏行与字节数；`lib/macro/cost.js` 的 `readCost` 新增 `stats`：调用/成功/失败/成功率、入参/出参/流水字符、均耗时与均字符、按工具的字数与占比。`/meow-memory/ledger` 原样透传这两个结构，旧字段一个不少，老客户端仍能读。
> **三、处方二：设置页从「两段 pre」改成一张仪表盘。** 六格 KPI（注入轮次、命中率、注入字数、工具调用、成功率、流水字符）先给量级；下面左右分栏，左边是注入构成（注入/挡下比例、挡下原因条形图、邻域与场次 chips），右边是成本构成（成功/失败比例、按工具字符条形图）；原始注入账与成本账折叠进 `details`，需要逐行核对时还能打开。窄屏 KPI 两列、分栏改单列，`prefers-reduced-motion` 关掉条形动画；导航补 `title`/`aria-label`，键盘滚动改用 `scrollIntoView`。设置页已有的多语种文案表同步补齐这些键。
> **四、处方三：项目名审计补盲。** 新增 `projectPathBareName`：只认绝对路径（盘符、UNC、POSIX 根），取末段，相对目录不猜；`projectRepairPlan` 的近名候选改成每个组都试着找边、每条无向边只列一次，同一目标可以被多个变体指向，不再因为 `seen` 只报第一对；路径形名字从 `near` 里剔出，单独进 `pathNames`。`memory_audit({scope:"project"})` 新增 `project_path_like_name` finding，`memory_dream` 在只有近名/路径候选、没有可改行时也会在回执里报「— 项目名审计 —」，仍然只报告不自动并。
> **五、处方四：反思与注入不再「为了跑而跑」。** `reflectAllowed` 只在有事故（`incident.level > 0`）或用户纠正（`cue > 0`）时允许收尾反思，正常干活不再按步数硬凑；`isMemoryTaskTurn` 命中时跳过长期记忆注入——反思/做梦本身就是记忆任务，再注入一份只会重复占上下文。两处都只改触发条件，不改反思内容与召回打分。
> **六、判据。** 新增 `probe-ledger-route` 48 条断言（路由注册、200、注入/成本两个 `stats` 逐格、token 区间、无降级告警），并补进 `check-all` 的 `inject` 组——它此前不在 `STEPS` 里，等于这支探针从没进过全量；现在全量 **154 支 / 7,256 条断言**，exit 0。`probe-project` 从 150 条增至 **169 条**（P40b 多变体不漏报、路径形不混进 near、路径末段 7 例、audit 同时列两类；P44/P44b dream 只报告不自动并），`probe-client-ui` 22→**34**，`probe-fusion` 796→**798**；`probe-count-account` 39 条、`probe-regress` 20 条全绿，`doctor` 0 漂移，`skeleton --check` 同步。
> **七、影响面与回滚。** 不改七层表、不改 schema、不改召回打分；账本路由与设置页只读，项目名仍只在显式 `memory_admin({action:"projects", apply:true})` 时写库，且只改 `project` 字段。行为变化只有两条触发条件：没有事故/纠正不再硬凑反思；记忆任务轮不再重复注入长期记忆。最终同步前的两棵实装树与 17 个改动源文件备份在 `D:\备份\20261212-095111-macro-sync-0620`（`real\` / `install\` / `src\`），dream 与项目探针的改前副本在 `D:\备份\20261212-093320-dream-project-audit`；运行中的 DSH 需重启后才用上新代码。

> **0.61.0 里程碑** · 项目名只留一个写法：写入、查询、画像、审计与整理共用一张别名表
> **一、病：同一个项目，库里有好几个名字。** 项目名是 meow 表里的自由文本，`dsh-live2d` / `DSH Live2D` / `live2d`、`dsh-macro-memory` / `宏记忆插件` 都能指同一件事；旧版只在查询回执里给「名字像」的候选，写入口照原样落库，于是下一次写入、检索和画像继续各认一套。变体不是脏数据，是同一个项目被拆成了几份账。
> **二、处方一：先归一「可证明的写法」，再谈语义。** 新增 `lib/macro/project-registry.js`：`projectVariantKey` 做 NFKC、大小写、分隔符、开头的 `dsh-`、结尾的 `插件/plugin`、`macro/memory` 中英写法的归一，归一后同名才允许自动合并；不做语义猜测。`projectGroups` / `projectRepairPlan` / `canonicalizeProjectField` 都沿别名链解析到最后一跳，A→B→C 不会停在 B。
> **三、处方二：写入口先归并，但没变化就逐字保留。** `memory_remember` 与 `memory_update` 落库前走 `canonicalizeProjectField`；只有真的命中别名才改写，原写法里的逗号、重复名、空格都不静默重排。写入回执说「按已有项目写法归并，不改正文」，修复回执才说「只改归属名，正文与时间没动」——两件事不许共用一句。
> **四、处方三：查询、画像、审计、整理共用同一张表。** `memory_project` 的查询与六段画像按 canonical 分组，索引仍按库里的历史写法各记各的；`memory_audit` 新增 `scope=project`，把可归一变体、坏别名表与「只差名字」的候选列出来；`memory_dream` 默认在整理后按同一张表收尾修复，先存库快照，失败整段不动，`projectRepair=off` 可只整理记忆、不动项目名。
> **五、人工别名只有一个入口。** `memory_admin({action:"projects"})` 默认只读：给每条的 `before → after`、候选与别名表状态，不写库；`apply:true` 才走事务，`aliases:[{from,to}]` 是语义近名的唯一人工入口。别名表按工作区落在 `.dsh-meow/project-aliases.json`，不污染别的库；坏表默认拒绝写库，只有显式 `aliases` 才允许重写，并在回执里说清「旧内容无法保留」。
> **六、回执不再漏报。** 只写别名、没有记忆行要改时，正文说「别名表已更新；当前没有需要改 project 的记忆」，admin note 说「别名表已写」，不再报「已改 0 条」；行没改但别名已写时不再说「未写库」；事务失败时明说「别名表已更新，但记忆行没改」。库打不开、库能开但某一层缺表、别名表损坏且没有待改行、计划生成后行被别的会话删掉，也各有单独说明，不把「没查成 / 没写成」混成「没有变体 / 已改完」。
> **七、判据。** `probe-project` 从 82 条增至 **150 条**：P36a 钉「没有别名变化时原样保留」、P36b 钉 A→B→C 三处都到最后一跳、P36c 钉按别名目标查询仍带回来源行、P36d 钉组内条数按行算、P36e 钉索引重复名只计一次、P37b 钉坏表被显式重写时文案说实话、P37c 钉只写别名时计划/回执/admin 三处都不漏报、P37d 钉坏表且无待改行时 apply 不静默成功、P38 钉无工作区审计不装成 0 项、P39 钉 update 失败不冒充项目名已归一、P40 钉中文包含关系只进候选不自动并、P41 钉库打不开时 audit/admin/dream 三处都报「没查成」且不写别名表、P42 钉计划生成后行被删时按真实 UPDATE 数报差额、P43 钉库能开但某一层缺表时失败关闭、不拿剩下的层继续归一。全量 **153 支 / 7,175 条断言**，exit 0；`verify` ALL PASS、`doctor` ALL PASS、`skeleton --check` 同步。`projectRepair` 已进 `Config` 并有「默认 on / 根键可关」两条断言。
> **八、影响面与回滚。** 不改七层表、不改 schema、不改召回打分；只多一个按工作区隔离的别名 JSON，改库只动 `project` 字段，不动正文与 `updated_at`。两棵实装树已先备份再同步；最终代码对应的完整备份是 `D:\备份\20261212-031930-macro-sync-0610`（两棵树的整目录副本），更早一次同步的备份在 `D:\备份\20261212-004733-macro-0.61.0-sync`（MANIFEST 记录 18 个文件与 `ABSENT` 的新文件）；运行中的 DSH 需重启后才用上新代码。

> **0.60.2 修复** · 补交队列先来后到、死链二次 pass 不再必抛
> **一、病：当前写抢在旧账前面。** `lib/core/client.js` 的 `sharedCall` 先发当前请求，成功了才 `flushPending`；而离线回执却承诺「服务在的话先补交再执行」。服务恢复后一次 `memory_update` 会先落新内容、再补旧内容，旧值把新值盖回去；`append` 也会倒序。同一笔写反复离线还会各带一个新 `requestId` 排成多条，服务端去重帮不上忙。
> **二、处方一：先补旧账，再执行当前写。** 有 backlog 时先 `flushPending`；刚补交的若正是用户重试的那一笔（同 cwd + 工具 + 参数 + agent + session），直接复用它的回执、不再发第二遍。旧账没清完时，新写只入队并回执「这次没有执行」，不许抢跑；只读检索不受这条写闸影响。
> **三、处方二：入队按内容合并。** `enqueuePending` 先按稳定指纹查重（对象键序无关、数组顺序保留、归属参与），同一笔只留最早那条并沿用其 `requestId`；服务端原有的 requestId 去重因此真正生效。
> **四、处方三：死链判据先 await 再同步。** `runFixDebt` 原来把 async `flow.resolveKnownId` / `supersededBy` 的 Promise 直接塞进同步 `planFixDebts`，`supersededBy(...).filter` 必抛 `TypeError: ... .filter is not a function`，且两个调用都漏传 `exec`。现在先逐条 `await`（带 `exec`）落成同步查表：目标活着或没查成时不再多问接手者；`supersededBy` 抛错按「没查成」处理，绝不误摘队列。
> **五、判据。** 新增 `probe-offline-queue`（13 条：顺序 / 去重 / 重试复用回执 / 旧账闸门 / 只读不误伤 / 离线反复调用只一条）、`probe-fixdebt-real-flow`（10 条：真实 `createLinkFlow` + 假 bridge，`exec` 下传、在库再等、缺失摘除、读库抛错不摘、接手者查询抛错不摘、flow 缺席整份不动）；`probe-relink-pass` 21 条改为 async 假 flow 并断言 `exec`；`probe-debt-fix` 33 条、`probe-serve` 20 条保持全绿。本次只跑相关 5 支共 97 条，未跑全量。
> **六、影响面与回滚。** 不改七层表、不改 schema、不改召回打分；改动集中在客户端补交与 `memory_link(fixDebt)`。备份在 `D:\备份\20261211-223216-fix-p1-p2`，还原即覆盖 `lib/core/client.js`、`lib/macro/defs/link.js` 与对应探针；运行中的 DSH 需重启后才用上新代码。

> **0.60.1 修复** · 七处静默失效：写完被吞、只读被排队、设置改了不生效、重排整条链默认不跑
> **一、病：探针全绿，坏掉的地方没人喊。** 151 支 7,071 条一直全绿，但七处都落在「catch 吞掉」或「HTTP 200 之外」的路径上：客户端只认 `status === 200`（服务端执行失败也回 200）、只读检索在服务失联时照样进补交队列、`buildSurface` 是模块级函数却引用 apply 的局部量（`rerank` / `macroCfg`）→ `ReferenceError` 被 ambient 的 try/catch 吞掉、语义重排池并集分支引用不在作用域的 `opts` → 每次检索抛错后静默退回词法、修订计数被留底上限冒充、前缀相同的两个 id 被合并。
> **二、客户端不再把失败当成功（P1）。** `lib/core/client.js` 的 `flushPending` 判据从 `status === 200` 改成「200 + 响应体 `ok !== false` + 非 `refused`」：`refused` 直接进死信 `pending.dead.jsonl`，执行失败按次记 `attempts`、满 5 次也进死信，其余留队下次再补；返回 `{sent,left,failed,refused,dead}`。此前 serve 掉线期间排队的写，在库 schema 变新 / 信任门拒写 / DB 出错时重放会被当成已交（实测 `BEFORE=2 → sent=2 → AFTER=0`，失败的两条直接从队列消失）。
> **三、只读操作不再假装排队（P2）。** `memory_search / memory_read / memory_project / memory_audit` 失联时不进补交队列，回执改说「这次没有查到（只读操作，不写库、也不进补交队列）」；写操作仍是「没写进库、先排队」。也堵住服务返回 `ok:false` 时客户端仍报成功的那条路（现在明说「服务端执行失败」）。
> **四、设置页与降级说明恢复（P2）。** `lib/index.js` 的 `buildSurface` 加第五参 `live`，由 apply 传入 `getCfg: () => macroCfg` 与 `rerankState`（并把引擎侧 `rerankProviderError()` 合进 `engineError`）；`lib/macro/defs/search.js` 的 `rerankDegradeNote` 先报引擎侧错误。此前设置页改 `ambient` / `ambientMaxChars` 永不生效（直到重挂插件），重排失败也永远不提示。
> **五、重排恢复（P1）。** `vendor/meow-memory/lib/index.js` 重排池并集分支的 `opts` 改为函数内已有的 `parsed`，并在每次重排前清空 `RERANK_LAST_ERROR`。复现脚本从 `provider_calls=0 / rerank_error="opts is not defined"` 变成 `provider_calls=1 / rerank_error=""`。
> **六、三处小账（P3）。** `revisionNote` 不再用只留 3 行的留底表冒充「改过 N 次」，改说「手里留着最近 N 版旧正文能退回去（最近 …）」；`sameMem` 只在短 id ≥8 位且互为前缀时判同一条（原先两个互为前缀的不同 id 会被合并）；`verify.mjs` 里钉 `sameMem` 旧实现的形状判据同步改钉新边界。
> **七、判据。** 新增/扩写 10 条，全是先红后绿：`probe-serve` 17→20（V6d 只读不排队、V6e `200 {ok:false}` 必须留队并计 attempts、V6f `200 {ok:true,refused:true}` 必须进死信）、`probe-rerank` 61→64（引擎侧报错要说出来、正常时不许多话、关掉时沉默）、`probe-ambient` 52→54（`buildSurface` 的 live 接线）、`probe-fusion` 794→796（≥8 位前缀判亲、短串不折叠）、`probe-gold` G17 改判「不再报改过次数、须说清留了几版」。全量 **151/151 支、7,081 条**，exit 0（673.8 s）；`verify` ALL PASS、`doctor` ALL PASS、`skeleton --check` 同步；`baselines.json` 用 `--update-baselines` 重记（收敛 1 轮）。
> **八、影响面。** 不改七层表、不改 schema、不改召回打分路径；改动集中在客户端补交、只读语义、注入侧接线、重排池与两处小账。实装两棵树已 `sync-trees --apply` 同步（先备份），运行中的 DSH 仍需重启才用上新代码。

> **0.60.0 里程碑** · 改一行前端不用再等十分钟：分类小回归与并发池
> **一、病：全量太重，于是没人跑。** 151 支 7,071 条，全量 570–615 s。改一行前端也要等十分钟才敢说「没碰坏别的」，实际退化成「只跑那一支」——而 `probe-update-guard` 那种 121 s 的支，恰恰是最容易被漏掉的。
> **二、处方一：按「改了哪块」挑支（`--tag`）。** 把 151 支分十组（`assemble / core / recall / perf / write / inject / nebula / cli / docs / release`），一支可属多组、求并集；另加五支地基（清单 / 账本 / 版本单调 / 文档引用 / 装配契约）任何分类都跑。分组是人判的语义分组，不是静态依赖闭包——`lib/macro/recall.js` 那类间接读法正则抓不到，自动推会漏支。`--tag=nebula` 从 570 s 降到 **126 s / 16 支**。
> **三、处方二：桶内串行的并发池（`--jobs=N`）。** 按上次耗时贪心分桶，每桶一个子进程、桶内串行——探针各自的 `mkdtemp` 与随机端口互不相干，不需要它们懂并发。`--tag=recall --jobs=8` 的 46 支 109 s→**30.1 s**（3.6×），`--tag=write --jobs=4` 185 s→**69 s**。`--jobs` 与 `--json`（stdout 只有一份）、`--update-baselines`（记账会互相覆盖）互斥，混用退 2。
> **四、分类跑必须出声，不许静默少跑。** 每次打印「跑了几支、跳过了哪 133 支、这不是验收：CI 与里程碑仍跑全量」；未知分类名退 2，`--tag` 与 `--only` 同时给退 2。加速器最坏的结局是「少跑一批却报绿」，所以它说的每一句话都得能对账。
> **五、判据：新增 `tools/probe-regress.mjs`（19 条）。** 分区表每支都有归属且无幽灵支、别名只指真组、未知分类与参数混用一律退 2、并发是真并发（`spawn` + `Promise.all` + `--exact`）且报墙钟与串行基线、JSON 走 `writeFileSync(1, …)` 同步写、不许写死 `cwd: root`、没回来的支当红。它上线第一次跑就抓到一件旧账——`probe-update-guard.mjs`（121 s / 14 条）**只在分组表里被点名、`STEPS` 里没有**，于是全量一直只跑 149 支、`--tag=write` 会把「少跑一支最慢的」报成绿；已补回，全量恢复 151 支。
> **六、三个坑，都成了判据。** ①`process.exit()` 会把管道里没 flush 的 JSON 丢掉（三个桶全「没交出 JSON」），改成同步写 fd 1；②给子进程换 `DSH_HOME` 会让 `verify` 少 2 条（它靠这个变量认宿主装配），改成继承原 env；③`cwd: root` 会顶红 verify 的「中性 cwd」判据，改成 `process.cwd()`。
> **七、顺手两笔账。** `--update-baselines` 记完账紧接一句「基线里还没记」——`unreported` 在回填 `base` 之前算死，`const`→`let` 并在 `skipSteps` 旁重算；`probe-count-account` 的 C7e 正则写死 `const`，改动静默丢了判据，改成 `(?:const|let)` 并新增 C7e2 钉「初判 + 收尾各一次」（38→39 条）。
> **八、规模。** 151 支 / 7,071 条；全量 686.4 s 全绿；`doctor` 171 条与 `verify` 2,037 条均 ALL PASS。

> **0.59.11 修复** · 星图面板「挂进蓝图」点了就 404：前端路径比后端多一层
> **一、病：前端自己编了一条路径。** `lib/web/app.js` 读蓝图列表打的是 `GET /blueprint/blueprints`，而 `lib/host/http.js` 只有 `/blueprints`（`:1155`，回 `{blueprints, levels, workspaces}`）；静态文件分支也不接，于是落到末尾 404。面板上这个入口第一步就断，而 `probe-nebula` 那条「先读蓝图列表，再按 id 收编」是绿的——它只查代码里有没有这个字样，管不到后端接不接。
> **二、处方：对齐一行路径。** 改成 `API.base + '/blueprints'`，与后端契约对齐；取值本来就读 `data.blueprints`，不用动。
> **三、判据：新增 `probe-nebula-routes.mjs`（4 条）。** R1 后端路由表能认出 ≥40 条（正则失效不许静默归零）；R2 前端每个调用在后端都有落点、方法也对（`del` 记作 DELETE）；R3 调用点数量地板 ≥15；R4 判别力自测——假路径与「路径对方法错」各一条必须都报出来。
> **四、探针自己误报过两处，都记着。** 把页面地址 `/blueprint.html?id=` 当成 API（用 `.html` 过滤）；把 `fetch(url, { method: 'POST' })` 一律当 GET（解析第二参）。红态验过：把路径改回坏的那个 → R2 点名 `app.js GET /blueprint/blueprints`、exit 1；还原 → 4/4。
> **五、规模与连带。** 全仓 151 支 / 7,071 条；`probe-nebula` 里写死旧路径的那条判据同步改成新路径（否则它自己会红）。
> **六、顺手：跑全量的两条提速 + 一支机制判据（`--tag` / `--jobs`）。** 全量 570–615 s，改一行前端要等十分钟才敢说「没碰坏别的」。①**分类小回归**：把 151 支按 `assemble / core / recall / perf / write / inject / nebula / cli / docs / release` 分十组，加上五支地基（清单 / 账本 / 版本单调 / 文档引用 / 装配契约）任何分类都跑，`--tag=nebula` 从 570 s 降到 **126 s / 16 支**；每次分类跑都打印「跳过了哪 133 支」与「这不是验收，CI 与里程碑仍跑全量」，不许静默少跑。②**并发池**：`--jobs=N` 按上次耗时贪心分桶、每桶一个子进程、桶内串行（探针各自的 `mkdtemp` 与随机端口互不相干），`--tag=recall --jobs=8` 的 46 支从 109 s 到 **30.1 s**（3.6×），`--tag=write --jobs=4` 185 s→69 s。三个坑都成了判据：桶进程退出时管道里没 flush 的 JSON 会被吞（改 `writeFileSync(1, …)` 同步写）、给子进程换 `DSH_HOME` 会让 `verify` 少 2 条（继承原 env）、`cwd: root` 会顶红 verify 的「中性 cwd」判据。③**`probe-regress.mjs`（19 条）**钉住这套机制本身：分区表每支都有归属且无幽灵支、别名只指真组、未知分类与参数混用一律退 2、并发是真并发且报墙钟。它上线第一次跑就抓到一件旧账——`probe-update-guard.mjs`（121 s / 14 条）**只在分组表里被点名，STEPS 里没有**，于是全量一直只跑 149 支、`--tag=write` 会把「少跑一支最慢的」报成绿；已补回 STEPS，全量恢复 151 支。

> **0.59.10 修复** · 命中太多也要有账：被 limit 挤掉的密钥不许从总数里消失
> **一、病：切片把事实一起切掉了。** 密钥段命中条数超过 `limit` 时直接 `out.slice(0, room)`，底部「共 N 项」用的是切完的长度——命中 30 条、`limit=12`，回执写「共 11 项」，读起来像全库只有 11 处。
> **二、处方：补一条 `secret_hits_capped`。** 两段共用 `capScopeFindings`，腾一格写「命中 30 条；已列 4 条；未列 26 条」；上限被占满时最后一条命中让位给这条账，宁可少列一条命中，不许数字说谎。
> **三、两种账分开记。** `secret_scan_truncated` 是「库比扫描上限大、后面没看」（覆盖问题）；`secret_hits_capped` 是「都看了、回执装不下」（显示问题）。
> **四、判据：`probe-audit` 63→66。** R1 播 30 条密钥、`limit=5` 断言三个数字且实际列 4 条；R2 `limit=50` 时这条消失、30 条全出；R3 草稿侧同样。反向验证：补账行临时关掉 → R1/R3 同红、R2 仍绿，还原后 66 全绿。全量断言 7,024→**7,027**。
> **五、顺手**：修掉 `audit.js` 里 `draftSecretFindings` 调用那行的缩进。

> **0.59.9 里程碑** · 截断要说得出「先看哪儿」：没轮到的那一半按项目数一遍
> **一、病：说了「还有 N 条」，没说「在哪些项目」。** 0.59.7 让上限出声，0.59.8 定了先看最近的，可 N 条散在几十个项目上，人还是得自己翻——提示只回答了「多少」，没回答「先去哪儿查」。
> **二、处方：按同一条 ORDER BY 的补集分组。** 取行时留边界（最后一条的 ts 与 id），再按 `COALESCE(NULLIF(project,''),'未归属')` 数补集行数，跨层合并取前三；证据行变成「上限 2000；未看 6 条（projA 4、未归属 2）」。只数行、不读正文。
> **三、草稿侧项目名在蓝图上。** `blueprint_nodes` 没有 `project` 列，补集查询要 `JOIN blueprints` 按 `b.project` 分组。
> **四、分布是加分项，不许伤害主判据。** 缺 `project` 列、退回乱序路径、边界行取不到时整句省掉；附加查询自己 `try`，抛错只丢这一句，不许让外层当「缺表」整层跳过。
> **五、判据：`probe-audit` 61→63。** Q1 播 2006 条事实（2000 条挡住上限、4 条 projA、2 条空项目）断言三个数字都在；Q2 草稿侧两个蓝图分属不同项目，断言项目名取自蓝图。反向验证：两处 `hot` 改成空数组 → Q1/Q2 同红、O1 仍绿，还原后 63 全绿。全量断言 7,022→**7,024**。

> **0.59.8 修复** · 上限之内先看最新的：切一段要切得有道理
> **一、病：上限说了看多少，没说看哪些。** 0.59.7 让 `LIMIT 2000` 出了声，但 `LIMIT` 不写 `ORDER BY` 时切到哪一段由 rowid 与查询计划决定，通常是最旧的 2000 条——刚写进来的密钥反而落在「没轮到」的那一侧，审计却说「看过的那部分干净」。上限可以砍，该砍旧账，不该砍新账。
> **二、处方：两处取行都按更新时间倒序。** 记忆库 `ORDER BY COALESCE(updated_at, 0) DESC, id DESC`，草稿侧 `ORDER BY COALESCE(n.updated_at, 0) DESC, n.id DESC`（带 id 兜平序）；截断提示改口径「按最近更新优先、最多看 2000 条，这次还有 N 条（更早的）没轮到」。
> **三、老库要留退路。** 很老的 `memory.db` 可能没有 `updated_at` 列，`ORDER BY` 一抛错就会被外层 `catch` 当成「缺表」把整层跳过——从「顺序不理想」退化成「整层没扫」。取行单独 `try`：排序失败退回不排序的 SQL。
> **四、判据：`probe-audit` 58→61。** 播种 2003 条事实（最旧两条带 key 且先插入，最新一条也带 key）：P1 最旧两条不报、P2 最新那条照报、P3 草稿侧同构。反向验证：删掉两处 `ORDER BY` → 三条同时转红，还原后 61 条全绿。全量断言 7,019→**7,022**。
> **五、影响面。** 只加排序与提示口径，finding 的等级、建议、字段一字未动；真机每层约 350 条，眼下回执不变——它是给某一层/某工作区堆过 2000 那天准备的。

> **0.59.7 修复** · 上限要出声：库比 2000 条大时，审计不能只说「0 条」
> **一、病：扫描有上限，回执没有边界。** `scope=secret` 的两条扫法都是 `LIMIT 2000`（记忆库每层、蓝图草稿每工作区）。上限本身该有——只读面板不该把整库拉进内存——但它安静：库比上限大时，后面的条目根本没被看过，回执只列命中的那几条，跟「全库干净」长得一模一样。0.59.4 的 `secret_scan_unavailable` 防的是「打不开却说 0 条」，这次补的是「没看完却说 0 条」。
> **二、处方：先数总数，再取行，差额就是没看的。** 两处都用与取行完全一致的 `WHERE` 跑一次 `SELECT count(*) AS n`（记忆库 `COALESCE(status,'') <> 'archived'`；草稿 `COALESCE(b.deleted_at,0)=0 AND b.workspace=?`），`total - rows.length` 非零就补一条 `secret_scan_truncated`（low）：detail 写「最多看 2000 条，这次还有 N 条没轮到；『0 条』只说明看过的那部分干净」，evidence 写 `上限 2000；未看 N 条`。两个域共用 `secretTruncatedFinding({ unseen, where })`，`where` 区分「记忆库每层」与「蓝图草稿每个工作区」。
> **三、判据：`probe-audit` 54→58。** O1 播 2006 条事实（首条带 key）断言提示出现且 evidence 恰为「未看 6 条」；O2 断言截断不吞命中（前 2000 条里的 key 照样报 `secret_in_memory`）；O3 草稿侧播 2003 个节点，断言写明是蓝图草稿、未看 3 条、等级 low；O4 阴性对照：没超上限的小库不许出现这条。全量断言 7,015→**7,019**。
> **四、别让提示被命中挤掉。** 命中多到占满 `limit` 时，排最后的截断提示会被 `slice` 切掉，等于没报。先给它留位：`const room = Math.max(1, limit - (unseen > 0 ? 1 : 0))`，命中最多占 `room` 条，提示压尾。
> **五、影响面。** 只多一种 low finding，原有 finding 的等级、建议、文案与 schema 一字未动；真机当前 2,455 条、每层远不到 2000，所以这条现在不会响——判据用播种把「堆过上限」那天提前到今天。

> **0.59.6 修复** · 审计扫完不关库：长驻进程里每查一次密钥就漏一个句柄
> **一、病：一个只读面板，把两个库钉在了进程生命周期里。** `scope=secret` 的两条扫法（0.59.4 的 `secretFindings` 查 `memory.db`、0.59.5 的 `draftSecretFindings` 查 `nebula.db`）都调 `openReadOnly` 打开库，**两处都没有 `close()`**。单跑一次探针看不出来：库能读、回执正确、进程退出时句柄被系统收走——可 DSH 是长驻进程，每调一次 `memory_audit scope=secret` 就漏一个句柄，Windows 上这两个库从此改不了名、删不掉，WAL 也回收不了。两版都带着这个缺陷过了全量判据。
> **二、处方：把「关」收进 `finally`。** `lib/macro/snapshot.js` 新增 `withReadOnly(file, fn)`：`openReadOnly` 打开后 `try { return { status: 'ok', value: fn(probe.db) } } finally { probe.db.close() }`；打不开时原样交回 `{ status, error, value: undefined }`（语义与 `openReadOnly` 一致）。`audit.js` 两处调用改成「传一个取 rows 的闭包」。不写「记得在每个出口 close」——调用方有早退、抛错、循环里 return 三条路，`finally` 让「关」只有一处。
> **三、判据：`probe-audit` 50→54。** N1 静态：`audit.js` 里 0 处裸 `openReadOnly(`、必有 `withReadOnly(`；N2 静态：`withReadOnly` 函数体里 `try…finally` 且 `finally` 里 `.close()`；N3/N4 动态：连跑两次 `scope=secret` 后把 `nebula.db`、`memory.db` 各自改名再改回，成功才算句柄真的释放。非 Windows 上「打开着的文件也能改名」，N3/N4 在那边恒过但照样各记一条，断言数不随平台变。全量断言 7,011→**7,015**。
> **四、反向验证：判据得先证明自己抓得住。** 复制一份侧车，裸 `new DatabaseSync(file, { readOnly: true })` 读一次直接改名 → `EBUSY`；`close()` 之后 → 成功。没有这一步，N3/N4 的绿只能证明「现在能改名」，证明不了「这条判据抓得住泄漏」。
> **五、影响面。** 回执、等级、`suggestedTool`、schema 体积一个字没动（描述没改），只改句柄的生命周期；`scope=secret` 之外的域本来就走 `withReadOnly` 之外的路径，未受影响。

> **0.59.5 里程碑** · 密钥域补上第二个落点：蓝图草稿
> **一、病：审计只盖住了记忆库这一个落点。** 0.59.4 给 `memory_audit` 加了 `scope=secret`，但它扫的是工作区 `.dsh-meow/memory.db`。星图的蓝图草稿存在另一处——`$DSH_HOME/memory-nebula/nebula.db` 的 `blueprint_nodes`（`title` + `content`）——写草稿不经过 `memory_remember`，所以入库检测那一道也拦不到；发布那一刻它才整段写进记忆库。两个落点、一张规则表，原来只管了前一个。
> **二、处方：同一张表扫第二个库。** `lib/macro/defs/audit.js` 新增 `draftSecretFindings()`：复用 `nebulaDbPath()` 找侧车，`openReadOnly` 只读打开，`SELECT … FROM blueprint_nodes n JOIN blueprints b ON b.id = n.blueprint_id WHERE COALESCE(b.deleted_at,0)=0 AND b.workspace=?`（只认本工作区，别人的草稿不归这次管），`title` 与 `content` 拼起来扫——行号按「标题第 1 行、正文接在后面」算，因为草稿没有单一正文字段。
> **三、判据：`probe-audit` 45→50。** M1–M5 钉住五件事：正文两条 + 标题一条都被点名；回执里既没有密钥原文、也没有它的前 10 位；已删草稿与别的工作区的草稿不报；未采纳的节点不给工具建议（`memory_*` 读不到草稿，建议里直接写「去面板改」），已采纳（`memory_id` 非空）的指向 `memory_read` 并带那个 id；等级 medium，且 detail 明说「发布后就会写进记忆库」。全量断言 7,006→**7,011**。
> **四、边界：草稿只能人去改。** 审计零写入，这一域也一样：它不删草稿、不改正文、不发布；侧车库读不出来时照旧报 `secret_scan_unavailable`——「0 条」不许冒充「很干净」。已删草稿（`deleted_at<>0`）不扫：它们不会再发布，报了只是噪声。
> **五、影响面。** 不改任何默认行为（只读面板多盖一个库），不写侧车，不动蓝图发布链路；草稿的增删改仍只在面板里发生。

> **0.59.4 里程碑** · 发布面体检从「人想起来才跑」变成 CI 的一步
> **一、病十二：唯一能发现发版错位的探针，没有任何东西保证它会跑。** 0.59.3 发完，tag / Release / 四个 npm 之外的东西全绿，`check-release` 却红在 formula 的四个 sha256 还是上一次构建的值——这批事实（tag 指哪、Release 资产全不全、formula 哈希对不对、npm 的 `latest` 走没走）全在仓库之外，本地 `verify` 与 `doctor` 一个都看不见，deep 的 143 支也一个都看不见。它一直是「人记得就跑一次」的脚本，而人是会忘的。
> **二、处方：把它钉进 ci.yml，并让开发期安静。** deep job 在 checkout（`fetch-depth: 0`，带 tag）之后先跑 `node tools/check-release.mjs --if-released`：`--if-released` 在「本地与远端都没有当前版本的 tag」时打印 `SKIP` 并退 0——版本号往前走了、tag 还没打的开发期不该被判红；而 tag 一旦存在（本地或远端）就逐条照判。这一步带 `GITHUB_TOKEN`，只因为 runner 的出口 IP 是共用的，匿名 60 次/小时的额度很容易被别人用光，带 token 只是把限额换成 5000，判据本身一条没松。
> **三、判据自己也会恒绿，这次抓到一次。** `probe-ci` 新增 C24（这一步必须在 ci.yml 里、必须带 `--if-released` 与 token）与 C24b（阴性对照：抽掉旗标必须被点名）。C24b 第一版写的是 `ci.replace('--if-released','')`，结果**注释里那处字样先被替换掉**，run 行没动，阴性对照照样绿——一个阴性对照自己恒绿，比没有还坏。改成只替换 `node tools/check-release.mjs --if-released` 这一整段之后才真的红得起来。
> **四、顺手补的一处「往回看」：库里的旧密钥没人查。** 入库检测（`lib/macro/secret.js`）只在写的那一刻提示一句，正文照原样存——这是有意的（记忆的价值就在原话）；可 `memory_audit` 原来那五个域全都只往现在看，于是 0.37 之前写进去的、从别处导进来的、蓝图发布写进去的密钥，在库里一直躺着，没有任何只读面板会说出来。新增 `scope=secret`：用**同一张**规则表（`redact.js` 的 `RULES`，不另立一份）扫还在用的条目正文（`archived` 不扫），每条命中变成一条 `secret_in_memory`（high；只给 id、层级、行号、类别，正文一个字不回显），建议先去 `memory_read` 看一眼、再由人决定要不要打码；库在但打不开时报 `secret_scan_unavailable`，不让「0 条」冒充「很干净」。判据 `probe-audit` 38→45（L1–L7：active 与 stale 都算、归档不报、不回显原文、带完整 id、等级 high、干净的不误报、`scope=all` 也带这一域），全量断言 6,996→**7,006**（密钥域 +7、发布面开关 +2）。
> **五、发版链路自己的一处死结（tag 第一次真跑才暴露）。** 0.59.4 的 tag 推上去，	est / ubuntu / 全量判据 红在「发布面体检」——它在这一趟里必然红：Release 由本工作流后面的 job 产出、npm 由发版后本机 publish，此刻两者都还不存在，于是「没有 Release」判红，deep 卡住，后面的发版 job 一个都不跑，死结闭合。处方：check-release 新增 --await-publish（或 MACRO_AWAIT_PUBLISH=1），只在 tag 触发的 CI 里生效，只把 Release 的三项与 npm latest 记 SKIP 并写明「发完在工程机复跑」，tag 是否 annotated、CHANGELOG 正文、formula 版本与哈希数照查；probe-ci 加 C25/C25b（开关必须真的递进去；if (awaitPublish) 必须恰好两处，多一处就是把体检放大成免检）。另：tag 必须是 annotated——lightweight 没有 tagger，Release 与 check-release 都按 annotated 解析，第一次推的就是 lightweight，白跑了一趟。
> **六、annotated tag 在 runner 上被判成 lightweight。** 换成 annotated tag 重推，CI 仍红在同一条：本地 `git cat-file -t v0.59.4` 明明是 `tag`，runner 上只看到 `commit`——`actions/checkout` 对 tag 用的是 `+<sha>:refs/tags/<tag>`，把 tag 拉成了**轻量 ref**，tag 对象只留在远端。处方：L2b 先看本地，本地说不是就问一次 API 的 `git/ref/tags/<tag>.object.type`（GitHub 判 annotated 用的同一份事实），拿不到才回落本地结论；`probe-ci` 补 C26 钉住这个回落方向。

> **0.59.3 修复** · 把 CI 那条 P1 结账：三支判据修成可移植，然后真的搬进 CI

> **一、病一：`skeleton --check` 只在 Windows 上绿。** 生成器算体积用的是 `statSync(p).size`，而仓库的 `.gitattributes` 是 `eol=lf`、本机又开着 `core.autocrlf=true`——工作树里每个换行是 CRLF，Linux runner 检出的是 LF。同一个提交，Windows 上算出来的数字比干净检出大 0.5 KB 上下，于是 `--check` 在工程机全绿、在任何一台 CI 上必红。这就是它一直「知道该进 CI 却没进」的真正原因（注释里写的「本机的事」是后人补的理由，不是原因）。
> **二、病二：`verify.mjs` 在干净 checkout 里跑不起来。** 报的是 `Cannot find package '@deepseek-ai/schemastery'`。它早就自己 stub 了 `@deepseek-ai/dsh-llm`，缺的是另外两条落点：`vendor/schemastery` 是个完整的包（有同名 `package.json`），但 Node 不认「目录里有 package.json」；`macro-memory/core|mcp|ui` 是 `exports` 自引用，而包名是 `dsh-macro-memory`，自引用本身就解析不到。于是这一支只能在装过依赖的工程机上跑。
> **三、处方：让两支都不需要装、不需要宿主。** `tools/skeleton.mjs` 的 `size()` 改成读字节后减掉 CRLF 的 `\r`——按「行尾归一后的字节数」算，两棵树算的是同一串字节。`verify.mjs` 的 `registerHooks` 补两条：vendor 别名（`@deepseek-ai/schemastery` → `vendor/schemastery/lib/index.mjs`）与 exports 自引用（按 `package.json` 的 `exports` 表还原路径）。两处都只加解析，不改任何被测行为。
> **四、CI 真的开始跑它们。** 三平台矩阵新增三步：`node verify.mjs`、`node tools/skeleton.mjs --check`、`node tools/check-client-bundle.mjs`；新增 `deep` job（ubuntu，push 到 main 与手动触发，PR 不跑）跑 `node tools/check-all.mjs` 全量。`tools/probe-ci.mjs` 补 C20/C20b：这三步与那份全量必须逐条出现在 `ci.yml` 里，且删掉一条必须被点名——判据不许恒绿。
> **五、病三：deep job 一开就红——两支判据要宿主。** 全量搬进 CI 之后第一次真跑，矩阵三个平台全绿、只有 `deep` 红。定位靠复现而不是靠日志（公开仓库的 job 日志匿名读不到，`/actions/jobs/<id>/logs` 回 403）：把 `DSH_HOME` 指到一个空目录再跑全量，红的就是那两支——`tools/probe-load.mjs` 要去 `profiles/desktop/package.json` 问 DSH 自己的加载器能不能加载（读不到就抛 ENOENT），`tools/doctor.mjs` 要按字节比「源码树 ↔ 装好的 profile 树」（两棵都不在就直接抛栈）。它们量的不是代码，是**这一台机器的装配**；干净 runner 上必然红——一条永远红的判据不是信号，是噪声。
> **六、处方：第三种结局 SKIP。** `check-all` 原来只有通过/失败两种账。现在认第三种：一支退 0、打印一行 `SKIP  <差什么>`、且**一行 `FAIL` 都没有**，就算「跳过」——不判红（红绿灯常亮等于没灯）、不判绿（假装查过比不查更坏）、条数不进基线比对（0 条会被读成「断言数回退」）、也不进收敛轮（它不会因为重跑就有数），但在每个支的行首打 `–`，汇总里单独点名「N 支跳过（这一台缺宿主；共 M 支）」，并写清「跳过既不是通过也不是失败」。两支的跳过出口都排在第一条 `PASS` 之前（跳过的那一趟该是 0 条，不是「来了两条又走了」）；`probe-load` 只把「文件不在」当跳过，清单在但读不出来（坏 JSON / 坏补丁）仍然是 `FAIL`，`doctor --strict` 下跳过仍算没过（退 2）。
> **七、看不见的失败不算数：结局写成匿名可读的 commit status。** 本机没有 WSL 发行版也没有 Docker，Linux 上的红只能靠 CI 复现；而公开仓库的 Actions 日志同样要凭据（`/actions/jobs/<id>/logs` 匿名 403）——于是「deep 红了」在仓库外只剩一个红叉，看不见是哪一支、红在哪一句。每轮八分钟、只能靠猜，这不是在修东西。
> 处方两半：`tools/check-all.mjs --json` 的每一支多带 `firstFail`（第一条 FAIL 原文）与 `failCount`；新增 `tools/deep-status.mjs` 把它们读出来写成 commit status（140 字一条，最多 12 条；全绿时写一条 `deep-ok`，因为「没写 status」和「全绿」必须分得开）。deep job 改成 `--json > deep.json`、进度另走 `deep.log`，并且**退出码必须留住**——不然红了也不红，发版前那条 `needs` 就成了摆设。`probe-ci` 补 C21/C21b 六条接线判据，专门钉「删掉写 status 那一步必须被点名」。
> **八、病四：deep 的「没有产出 JSON」，真因在 stdout。** deep job 的结局写成 commit status 之后，第一次读到的话是「全量判据红了但没有 ✗ 行：（check-all 没有产出 JSON）」——我照着这句话去怀疑 runner 环境，白查一轮。真因在本机：`check-all` 红的时候会往 **stdout** 补一行「日志目录（这一趟红了，留着排查）：…」，于是 `--json > deep.json` 拿到的根本不是 JSON。日志是给人看的，JSON 是给机器看的，两者走同一个口就必然互相污染。
> **九、处方：一个口只出一件事。** 人类可读的收尾行走 `say()`，json 模式改道 stderr；`check-all` 自己崩了也要留下一份 JSON（`uncaughtException` / `unhandledRejection` → `{ok:false, crash:<栈帧>}`、退出码仍是 1，正常出口前置 `jsonWritten = true`）；`deep-status.mjs` 解析失败时先按最后一个 `}` 截断抢救，再读同目录 `deep.log` 的尾巴，把「崩在哪一行」「为什么没有 JSON」分别写成 `deep-crash-N` 与 `deep-why-N`，而不是只留一句「没有产出 JSON」。
> **十、病五：干净 checkout 里 8 支探针红在同一行。** LF 副本（`git archive` 解出来、无 `node_modules`）跑全量，`probe-fusion` / `probe-graph` / `probe-delete` / `probe-evidence` / `probe-slots` / `probe-expiry` / `probe-settings` / `probe-negation` 全部报 `Cannot find package '@deepseek-ai/schemastery' imported from lib/index.js`：那是 `lib/index.js` 第 16 行，靠宿主提供的包，仓库里没有。`verify.mjs` 早有同款钩子，但探针是子进程，拿不到。
> **十一、处方：把落点补在进程入口，不给每支探针各写一份。** 新增 `tools/_resolve.mjs`：`registerHooks` 注册同步解析钩子，**先让 Node 自己解**（装了宿主的机器上仍用宿主那份），解不出来才回落 `vendor/schemastery/lib/index.mjs` 与本包 `exports` 的自引用；`check-all` 给每支子进程加 `--import` 指向它，`probe-negation` 自己起的那个子进程也带同一条。**附带的坑**：`.gitignore` 第 21 行是 `_*.mjs`，钩子文件差点没入库——CI 上会变成「146 支一起因为 `--import` 指向不存在的文件而启动失败」，而本机全绿。所以加 `C22`/`C22b`：`check-all` 里 `join(root, 'tools', '…')` 拼出来的每个路径都必须在 git 索引里，假钩子必须被点名。
> **十二、病六：全量 job 拿的是浅克隆。** `actions/checkout` 默认 `fetch-depth: 1`，而全量里有一支读 git 历史：`check-market` 要证明市场索引点名的 commit 真实存在、是 HEAD 的祖先、且那些 commit 里的 `package.json` 就是索引写的版本。浅克隆里这些 commit 一个都不在，于是它红成「commit 在本仓里真实存在 9ccbb09…」——**红的话里没有一个字提到浅克隆**，我又差点去查索引文件。这一条是我在 LF 副本里撞出来的：副本只有 1 个 commit，与 CI 的浅克隆同一种处境。
> **十三、处方：全量 job 自己把历史拿全。** deep job 的 checkout 加 `fetch-depth: 0`（矩阵那三支不读历史，不为它多花时间），并加 `C23`/`C23b` 钉住：deep 段里必须出现 `fetch-depth: 0`，改成 1 必须被点名。
> **十四、病七：三条判据只在工程机上成立。** deep 第一次把五条红真正交到手上（`/commits/<sha>/statuses` 匿名可读）之后，五条里三条是同一个病——判据里写着「这台机器」。①`tools/probe-breadcrumb.mjs` 的 D2 拿 `process.env.USERPROFILE || 'C:\Users\x'` 拼「生产 DSH 的 home」，Linux 上并没有 `USERPROFILE`，拼出来的串不像绝对路径，`looksProductionDshHome` 判假，D2 就红了；改成 `homedir()`（`node:os`）——这条要判的是「`~/.dsh` 该被认出来」，不是「Windows 上该被认出来」。②`tools/probe-drops.mjs` 的 R17 把面板时间写死成 `18:03` / `18:04`，而面板印的是**本机时区**：runner 是 UTC，同一份数据印出来是 `10:03`，红的话里一个字都没提时区。改成用 `Date.UTC(2026, 10, 25, 10, min, 0)` 造时间戳、经本机时区格式化成 `MM-DD HH:MM` 再当期望值，本机与 `TZ=UTC` 两次都是 31/31。③`tools/probe-host.mjs` 与 `tools/check-market.mjs` 要一个装好的宿主（`node_modules/@deepseek-ai`、市场索引校验器），干净 runner 上一个都没有：前者补 `SKIP` 出口（与 `probe-load` / `doctor` 同一口径，退 0、一行 `SKIP`、零 FAIL），后者自带一份 `localShim` 按同一份契约校验索引（`format === 1`、`plugins` 形状、每版 `source.type === 'git'`、`new URL(u).href === u`、pathname 至少两段、安装目标拼成 `git+<url>.git#<commit>`），「宿主校验器接受这份索引」这条断言照旧保留、无宿主时降成 `WARN`——少跑不等于少断言。④顺手补的是可读性：`tools/probe-ui.mjs` 的 U8 只印「upstream local」五个字，红的时候看不出是**没找到 serve**、还是找到了却判成 stale / unauthorized；明细里补上 `discover` 的 `mode` / `reason` 与 `serve.json` 在不在。它不改结论，只决定下一次要不要再查一轮。
> **十五、病八：把网络态当成了仓库没了。** 矩阵的 windows-latest 那一格红在「两个仓库名的可达性」，可本机同两条 `curl` 一个 `200`、一个 `404`。差别不在仓库：runner 上那次拿到的是 429 / 5xx / 000（限流、出口网络、DNS 抖动都长这样），而步骤里写的是「非 2xx/3xx 一律 `::error::` 并退 1」。**「查不动」和「查到了、它不在了」被写成了同一句话**，于是限流变成发布前的红灯，还长得像「仓库被删了」。处方是把两种结局分开：`404` 才是证据（`::error::` + 退 1），`000|429|5??` 与其它值一律 `::warning::` 不判红；改名目标那段的 `*)` 同样降成 warning。能红的地方一处没松：`probe-ci` 仍钉着「这两条命令必须出现在 workflow 里」。
> **十六、判据。** 全量 **146 支 / 6,993 条断言**（另有 `verify.mjs` 单独记账，两处合计 147 支）。看不见的红现在能读全：`check-all --json` 每支带 `firstFail` / `failCount` / `failLines`（头 8 条 FAIL 原文）与 `tail`（末 3 行非空输出），`deep-status.mjs` 对前 6 支各写最多 3 条 `deep-d<i>-<k>` 明细 status——一条 `firstFail` 常常只剩半句，只留汇总等于又瞎一半。`probe-ci` 20→**28**（C22/C22b：`--import` 钩子必须在 git 索引里、假钩子必须被点名；C23/C23b：全量 job 的 checkout 必须 `fetch-depth: 0`）。干净副本（`git archive HEAD` 解出来的 1,033 个文件，无 `node_modules`、全 LF、临时 `git init` 才补上索引）里实测：原先 10 支红（8 支同一条 `schemastery` 解析错 + `probe-ci` 的 C19 + `check-market` 的「本仓是 git 仓库」），修完 8 支全绿（那趟 `probe-ci` 还是 24/24，现在 28/28）；`check-market` 那 3 条只在「没有历史 commit」的副本里红，CI 有完整历史。本机真宿主下全量 **146/146**、`verify` ALL PASS、`skeleton --check` 同步、`probe-tools` 186 个脚本全部有归属。
> **十七、影响面。** 不改插件行为：只动生成器的一处体积算法、自检脚本的两条模块解析、两处缺宿主出口、workflow 与判据。发版产物与 0.59.2 的差别就在这些文件里。另外修了一处「假红」：`tools/sync-trees.mjs` 的目录过滤改成大小写不敏感并把 `.tmp-*` 整类排除——原先 `Set.has()` 区分大小写，Windows 上探针留下的 `.tmp-edge-profile*/Default/Sessions/…` 与 `…/Sync Data/Logs/…` 被 `walk()` 当成该同步的源码、robocopy 那边却按大小写不敏感跳过，于是**健康树**也报「对方缺 12」并退 1。
> **十八、病九：Unix 上「路」被别人占了，我们却判成「令牌不对」。** 病七修完，`U8` 在 Ubuntu 上仍旧红，而且取证是自相矛盾的：同一份 `serve.json`，**token 一致、pid 是本进程、url 也一致**，可拿它走 UDS 回 `401 {"error":"token 不对（看 serve.json 里的 token）"}`，强制走 TCP 回 `200`。也就是说 `dataDir/serve.sock` 上蹲着**另一个实例**（界面借不到服务时自起的那台，`publish:false`）——发现文件里写着一条走不通的路，客户端却把「这条路不是我们的」翻译成了「令牌不对」，整台机器就被判成只读。两处处方：①`lib/core/serve.js` 绑完 UDS **先自探一次**（拿自家 token 打 `/stats`），探不到自己就把这条路撤掉、`socketSkipped: 'verify-failed'`，只发布 TCP——不删那个 socket 文件（可能是别人的），关掉自己那只就够；②`lib/core/client.js` 的 `request()` 在 UDS 回 **401** 时改走同一份发现文件里的 TCP 再判一次，两次都 401 才算令牌不对。这两条都是「路由错了不等于身份错了」。判据补 `U8a`：发现文件里写的路必须答 200（有 `socketPath` 就走 UDS、没有就走 TCP），本机 Windows 与干净 runner 都成立。
> **十九、病十：把机器速度当判据。** `probe-tx` 的 R52.3「批量比逐条快 ≥3×」在 CI 上读到 **2.6×**（逐条 16ms / 批量 6ms）就红了——可它是被别的探针挤着跑的一次读数。这条量的是「批量省不省事务」，不是这台机器今天多快，改成两边各跑三轮取最快的一次（同一条机器、同一个 N），阈值仍然 3×，本机读数 69.6×。这一轮之后：全量 **147 支 / 6,994 条断言**（十六那段写的是当时的 6,993，多出来的一条就是 `U8a`）。
> **二十、还有一种是「沉默地红」。** CI 上 `probe-recall` 退 1，可 `failLines` 一条都没有——那说明它不是断言红，是**自己崩在收尾/加载半路**（栈打在 stderr，而匿名通道只读 stdout 的 FAIL 行）。补三处：①`check-all` 的 `failLinesOf(output, pass, errText)` 在「非零却没有 FAIL 行」时补一行「没有任何 FAIL 行却退了非零：末行「…」」，并把 stderr 末 3 行一起带出；②`probe-recall` 顶部挂 `unhandledRejection` / `uncaughtException`，把崩溃变成一条明说的 `FAIL 探针自己崩了（…）` 再退 1；③`probe-mac` 的 M2 不再钉 `request().catch(` 的书写形状，改钉行为（UDS 先问、`!hasTcp || !UDS_FALLBACK_CODES.has(code)` 就 throw、catch 里回退 `requestOnce(tcpOptions())`、401 复核仍在）——病九把 `request()` 改成链式之后，这条源码判据是**唯一**被自己改动打红的一条。
> **二十一、病十一：三条红都不是「机器慢」。** tag 第一次真正走到发版那一步时，`test / ubuntu / 全量判据` 红三条，每条第一眼都像环境抖动，逐个查下来都是判据把别的东西当成了判据。①`probe-recall` 崩在 `memory_update: 短 id "0mxhvs9cq" 命中 2 条`——`vendor/meow-memory/lib/index.js:425` 的 `newId()` 前 9 位就是毫秒时间戳，探针却拿 `.slice(0, 9)` 当 id 播种，同一毫秒里连写两条就撞；产品那句「短 id 撞了请改用完整 id」是对的，错的是探针把「短」当成了「唯一」。改用整条 id，`startsWith` 判据一字不改。②`probe-tx` 的 R52.3 又红了（逐条 14ms / 批量 5ms = 2.9×）：十九那段「各跑三轮取最快」没治到根——M=500 时批量的成本几乎是**常数**（一次事务 + 一次 flush），逐条才是 O(M)，比值被常数除小。M 提到 2,000、逐条那侧只跑一轮（秒级读数不吃抖动；批量那侧仍三轮取最快），本机 **102.7×**；`probe-tx` 基线耗时 2.4s → 5.2s 是工作量变大，不是退化，已记账。③`probe-doc` 的 D9 钉着「最新两条一定是那两条主题」——同一毫秒写进来的几条 `updated_at` 完全相同，只按时间排序时「前两条」取决于库返回的行序，换机器就换人。两处都改：`lib/macro/defs/project.js` 的文档视图排序补第二判据（同分按 id 升序，id 以毫秒时间戳开头，等价于写入顺序），探针改判「每篇只给两条 + 给的确实是本篇的 + 余下条数说清楚」，不再指定是哪两条。全量仍是 **147 支 / 6,994 条断言**：三条判据都只改判法、没改条数。


> **0.59.2 修复** · 只审不改那一轮翻出的两条 P1：跨工作区删快照、改正文槽位不动
> **一、病一：中文工作区共用一个快照目录。** `lib/macro/snapshot.js` 的目录名与 `lib/macro/store.js` 的邻域账本名原来是同一个式子：非 ASCII 全换成 `_` 再取尾 96 字。`D:\项目\甲` 与 `D:\项目\乙` 都退化成 `D____`，两份快照落进同一个目录；`pruneSnapshots(keep=3)` 只数文件，甲存三次，乙的快照就按「最老的」被删掉。这不是名字难看，是跨工作区删数据。
> **二、处方：可读段照旧 + 8 位 sha1。** 新增 `store.js` 的 `dirKeyOf(raw, {keep, max})`：保留可读部分（排障还得靠它），尾部钉 `sha1(raw)` 前 8 位；`snapshotDir` / `versionDir` / `neighborSeenPath` / `neighborSuspectPath` / `neighborFixesPath` 五处统一走它。撞名从「必然」降到 2^-32。老目录不删也不认——升级后第一份快照会落到新目录，旧的那几份还在盘上，要退照样能手动退。代价只有一处：邻域账本（`neighbor-seen` / `neighbor-suspect` / `neighbor-fixes`）跟着换了名，旧文件不再被读到，升级后第一次会把看过的邻居再提一遍——那是去重账，不是记忆本体。
> **三、病二：改正文后槽位还是旧的。** `saveSlots` 只在 `memory_remember` 里调，`memory_update` 一个字都不写 `memory_slots`；而读出侧只认表、不认正文——正文改了，`memory_read` 仍原样印旧的一组「主体/事件/时间/结论」，它挂着这条记忆的 id，读者没有理由怀疑它。
> **四、处方：改完按库里那一行重算，切不出来就删行。** `defs/update.js` 新增 `slotsAfterContent()`：改完重读一次库，正文与这次要写的不一致就什么都不做（上游没写进去就别拿旧槽位冒充）；能切就 `saveSlots` 并把新槽位印在回执最后一行；切不出来就 `deleteSlots` 让旧解读消失。前六段回执的位置与 0.59.1 逐字节一致，只多这一行。
> **五、判据。** `probe-snapshot` 36/36（新增 S28/S28b：两个中文工作区目录必须不同、甲按 `keep=1` 轮转后乙那份必须还在）、`probe-slots` 29/29（新增 S11/S11b/S12/S12b：改正文后槽位跟着变、切不出来槽位行消失）。两条都做了反向验证：`git stash` 掉 `lib/macro` 后 S28、S28b、S11、S11b、S12、S12b 全红，恢复后全绿。`skeleton --check` 同步、`bump-version --check` 七处一致。

> **0.59.1 修复** · 自检数字对齐，补 v0.59.0 那次空发布
> **一、病在数字，不在代码。** 0.59.0 的 `bump-version` 只改版本号，README 与 `docs/EVAL-CLAIMS.md` 里的「147 支 / 6,948 条」没跟着基线（实测 6,960）走。`probe-monotone` 的 M4/M4b 当场点名这两处，三平台 CI 在「不需要宿主的那批自检」全红，`binaries` 与 `发版` 被 skipped——v0.59.0 没有 Release、没有 npm 包。
> **二、为什么不重打 tag。** `docs/RELEASE.md` 的规矩是 tag 推出去就不移动、不删除，发错了发下一个补丁版本。所以 v0.59.0 保留指向 `6fac878`，0.59.1 只改文档与版本号，代码逐字相同。
> **三、改了什么。** README 三处 6,948→6,960；`docs/EVAL-CLAIMS.md` 健康基线行同改，并把 0.59.0 新增的 `probe-project` 22→26 记进去；`docs/INTERNAL.md` 的 0.59.0 段同改；`docs/SKELETON.md` 重新生成（探针 143→147）。
> **四、判据。** `probe-monotone` 9/9、`probe-platform` 23/23、`skeleton --check` 同步、`bump-version --check` 七处一致、`doctor` ALL PASS、全量 `check-all` 147/147、6,960 条断言。

> **0.59.0 里程碑** · 项目名提示从「只报名字像」变成「给证据 + 给锚点」
> **一、提示句带证据。** `memory_project` 的索引、`project=` 零命中、写入侧近义名提示，都改成「名字 + 条数 + 一行正文例句 + 短 id」；`projectIndex` 为每个项目名留一条 active 优先、同状态取最新的样本，只摘正文首句（≤42 字），不生成新事实。只有归一化后撞车的近义名才附例句，名字不撞时不加噪音。
> **二、提示句带锚点。** 上述四处回执与项目画像第一行都写明 `库：<工作区>/.dsh-meow/memory.db`，并直说「项目名只在这个工作区的库里有效；别处同名不代表同一条记忆」——同一个名字在别的仓库可能是另一个项目，这一行是唯一可核对的落点。
> **三、空画像给写法。** 没记 overview 时说清该补什么：仓库路径与入口文档，别的会话才认得它。
> **四、README 首屏重写。** 钩子「让 agent 不再每次开新会话就失忆」、30 秒对照表、与 mem0 / Letta / Zep / Basic Memory 的差别（形态 / 数据落点 / 要不要额外服务）、三句边界实话（不自动合并项目名、语义向量是可选插件、不替人改记忆）；包名口径统一为 npm `dsh-macro-memory`（命令与 Homebrew 仍叫 `macro-memory`）。
> **五、口径统一。** 常驻注入 1,277 字符、9 个 `memory_*` 工具，`package.json` 与 hero 图同步改正。
> **六、判据。** 新增 `probe-project` P23–P26（例句存在 / 不撞车不塞例句 / 零命中带证据 / 画像首行锚点），三条都做过定向变异证红；`mutate-probe` 的 M64 靶点随 `projectSearchMissText` 新签名更新；全量 147 支 / 6,960 条断言。
> **七、影响面。** 不改七层表、不改检索与打分路径；`memory_project` 输出多两行（锚点、例句），按整段文本逐字解析的调用方需放宽。运行中的 DSH 仍是旧代码，重启后新文案才生效。


> **0.58.0 里程碑** · 给注入装上收益读数，再给写入端加三道闸
> **一、先有读数，再谈调参。** `hit-chain` 的 `picks` 从三段扩到五段，多记注入那一刻的 `read_count` 基线（`rc0`）与层级；`lib/macro/leverage.js` 用窗口内的 `chars / reads` 算 η（次每千字），并点名「最划算」「白花」「一次读都没发生」。老日志的三段式明说「没有基线」，`rc0=-1`（读不到库）与 id 查不到都不进分母——没有数就不编数。
> **二、lesson 只留能用的部分。** `lessonSection` 打开后，lesson 命中按 `## 何时用 / ## 步骤 / ## 坑` 重组：何时用 ≤60 字、步骤前两条、坑全部；超预算按 坑→步骤→何时用 丢弃。没有这三段标题的老 lesson 逐字不变，`remember` 对 lesson 追加一段「写法建议（不强制）」。
> **三、长度惩罚不改默认次序。** `applyLengthPenalty` 只在 `injectLengthPenalty > 0` 时生效（0–0.1），罚分按超出 `injectBodyMax` 的字数算；排序键 `adj → base → 原下标`，同分同长一个位置都不动，也不回写 `h.score`。放在 margin 之后，避免换掉 `kept[0]` 锚点。
> **四、死路要有落点。** 体检新增第 12 类 `deadend`：正文以 `[死路]` 开头、缺「任务/上下文/判据/重试」任一项就列出来，缺得多的先吵。纯只读诊断，常开、无开关——开关会造成 hint 与 schema 不一致，这正是 `probe-words` 的契约要防的事。
> **五、lesson 不许被悄悄整段换掉。** `memory_update` 的 `content` 对 ≥120 字的 lesson 默认拒写，回执给 patch / append 两条路与 `rewrite: true` 逃生舱；判据与坑是 lesson 最值钱的部分，整段替换最容易把它们一起冲掉。CLI 同步 `--rewrite`。
> **六、判据。** 新增 `probe-leverage` 20、`probe-lesson-section` 28、`probe-length-penalty` 20、`probe-update-guard` 14；`probe-hygiene` 28→32、`probe-floor`/`probe-words`/`probe-picks`/`probe-inject` 同步新键后仍全绿；`skeleton --check` 通过。五条线里三条默认关（`injectLeverage` / `lessonSection` / `injectLengthPenalty`），两条按设计常开（`deadend`、lesson 重写闸），偏离原计划的理由写在 `docs/PLAN-GAIN.md` §4 与 §13。
> **七、影响面。** 不改七层表、不改检索路径；运行中的 DSH 仍是旧代码，重启宿主后新注入形状与读数才生效。

> **0.57.2 里程碑** · 第九个工具：只读审计先诊断，修正仍交给既有工具
> **一、为什么加。** 预算、待补连线、错边账、星图体检和快照分散在几个工具的回执里，模型察觉到“哪里不对”却不知道该先查哪一面。`memory_audit` 把这些检查收成一个只读入口。
> **二、怎么用。** `scope=all|budget|links|graph|snapshot`，`limit` 1–50；输出 findings，每条带 `code/domain/severity/evidence/suggestedTool/suggestedArgs/requiresConfirmation/verifyBy`，末尾固定一段 `{readonly:true,findings:[...]}` JSON。它不写库、不改队列、不拍快照。
> **三、边界。** 执行仍归 `memory_admin`（预算/库/快照）、`memory_link`（连线/错边）、`memory_dream`（整理）；审计只给建议，执行后再审。工具面从 8 个变 9 个，注入 1,277 字符。
> **四、判据。** 新增 `tools/probe-audit.mjs` 38 条；宿主 9 个工具 schema 合计 17,477 B；全量 143 支 / 6,862 条断言。

> **0.56.4 修复** · npm 把 0.56.3 卡在 staged，补丁版本重发同一份代码
> **一、病在 registry 的异步发布。** 0.56.3 的 `npm publish` 打印 `+` 且 exit 0，但版本与 tarball 一直 404；重试返回 `409 Conflict - Cannot publish over previously staged version "0.56.3"`。`npm stage list`（含 npm 11.21.1）为空，没有 stage-id 可批准或拒绝；这是 [npm/cli#9889](https://github.com/npm/cli/issues/9889) 记录的 registry 卡死，不是包内容、token 或 dry-run 问题。
> **二、处理。** 代码一行不改，只把版本升到 0.56.4，重新打 tag / Release / npm；0.56.3 的 GitHub Release 与二进制保留不动。0.56.3 的 npm 版本在排队约 40 分钟后才公开，发布当时确实取不到，因此 0.56.4 是当时 npm 可用的补丁版本，两者代码相同。两个包继续同源打包、同一份 tarball 校验。
> **三、判据。** 0.56.4 与 0.56.3 的代码差异只有版本号与本文档；发版后全量 141/141、6,790 条、exit 0；`check-release` 的 npm latest、formula 哈希、Release 正文全绿；`check-market`、`skeleton --check`、`bump-version --check` 通过。
> **四、影响面。** 无 schema、无工具面、无召回路径变化；0.56.3 已经验证过的稠密关键词修复原样保留。这是发布链路补丁，不是功能版本。

> **0.56.3 修复** · 稠密向量只读标题与正文，关键词不再把短结论拉向标签
> **一、病在注释与代码各说各话。** `denseTextOf()` 上方写着「进向量的文本只用标题 + 正文……把标签拼进去会把一条短结论的向量拉向它的标签，实测换说法池从 0.643 掉到 0.571」，实现却把 `keywords` 拼在中间；`docs/PLAN-AUDIT.md` 的 A6/R44 一直标着「两者选一，不能继续矛盾」。
> **二、改法只动一处。** `vendor/meow-memory/lib/index.js` 的 `denseTextOf()` 去掉 `keywords`，只留 `title + content`；关键词仍照常存库、照常进词法检索和回执，只是不再参与稠密向量。向量缓存键本来带文本哈希，旧向量会按新口径自然失效重算。
> **三、判据先红后绿。** `tools/probe-dense.mjs` 51→53：D51 同 id/标题/正文只改关键词时稠密键必须相同（修前红：`a2800b…` vs `dcc447…`），D52 改标题或正文必须换键，防止「一刀切到什么都不进向量」。
> **四、影响面。** 不改七层表、不改 schema、不改词法召回与工具面；只改稠密文本口径。全量 **140/141、6,790 条、exit 1**（557.2s），唯一红是 `check-market`（市场索引仍是 0.56.2，发版时同步）；`doctor` 171/171、`probe-load` 14/14、`probe-dense` 53/53，`skeleton`、`bump-version` 均 PASS。五支耗时偏慢（verify 2.0×、probe-blueprint 5.9×、probe-delete 4.0×、probe-slots 5.5×、probe-negation 2.3×），未改耗时基线。

> **0.56.2 修复** · 自检汇总不再把「基线合计」说成「本轮一致」
> **一、病在汇总口的假一致。** `check-all` 原来只要没有断言回退就打印「断言数与基线一致」，即使某支断言增长也照打；合计取 `tools/baselines.json` 的计数之和，不是本轮实测。0.56.1 的 `probe-nebula` 82→96 就被报成 6,772（实测 6,786）。
> **二、把一致与增长分开。** 一致行只在没有回退、没有增长、没有漏记账时出现；增长行同时打印「实测合计 X 条，基线合计 Y 条」。`tools/probe-count-account.mjs` 21→23 条（C6a/C6b 钉住这两个条件），基线合计 6,788。
> **三、发布链路一起收口。** Release 正文改由 `tools/release-notes.mjs` 从 CHANGELOG 提取，同时认「里程碑」与「修复」两种标题，显式版本参数不会再被 `--out` 解析吞掉；workflow 已有 Release 用 `gh release edit`、没有才 `create`，最后统一上传资产；`check-release` 校验正文与 CHANGELOG 归一后一致；`vendor-hash` 对文本按 LF 记账，消除 Windows 安装副本 CRLF 假红；npm 查询对瞬时网络错误有限重试；`bump-version` 判断「已经是目标版本」时按规则实际试改一次，避免长行别处出现目标版本号就跳过版本列。
> **四、影响面。** 只改自检报表、发布工作流与工具脚本，不改 8 个 `memory_*` 工具、七层表、召回路径和面板；运行中的 DSH 不需要重启。全量 141/141、6,788 条、exit 0；`doctor` 两树 424 文件字节一致；`check-market`、`skeleton --check` 通过。
> **五、发版矩阵标签。** `mac-arm64` 的 runner 从 `macos-15` 改回 `macos-latest`：0.56.2 首跑在 `macos-15` 上排队 15 分钟没有分配到机器，被 GitHub 取消；重跑仍卡同一队列。CI 的 `macos-latest` arm64 一分钟内正常跑完，标签与 `actions/runner-images` 清单及 `docs/INTERNAL.md` 的记录一致。

> **0.56.1 里程碑** · 压缩重放先省成本，星图先看重点；需要全文时仍能一层层展开
> **一、项目重放默认 lean。** 压缩后的注入不再把每个项目整段重放：当前项目保留完整正文，其余项目只给名称与条目数目录；`reinjectMode:"full"` 可逐位回退旧行为。项目正文、项目规则、普通命中注入和快照都不动，改的只是“压缩后还要不要再灌一遍”的那一层。
> **二、本会话 written 分层。** `buildWrittenSection` 在 lean 下保留最近 5 条全文，较旧条目只输出 `[层级] [id] 标题` 指针；`memory_read(id)` 仍可取全文，`injectedIds` 仍包含全部 written id，避免下一轮重复灌入。`full` 模式仍按原样回放最多 20 条全文。
> **三、省了多少。** 用当前真实会话的两份隔离副本测量：full 总注入 27,081 字 / written 5,485 字；lean 总注入 25,624 字 / written 4,028 字，written 降 26.6%，总注入降 5.4%。这是只展开当前项目的保守读数；实际压缩重放还会多出未展开项目目录，节省比例会随项目数变化。
> **四、星图顶栏分区。** 视图、画布、工具三组按钮各归其位；“全部连接”成为真正的 switch，默认只显示悬停/选中节点的直接连接，点击后 2D/3D 同步显示全部边，状态写入 `localStorage`；窄屏把工具收进 ⋯ 抽屉，焦点、外点关闭和 Esc 还原都按键盘可达处理。
> **五、项目圆圈不再糊成一团。** `host/graph.js` 对项目名做 canonical 归并（`meow-memory` → `dsh-macro-memory`、`dafeiyu*` / `大肥鱼` → `dsh-live2d` 等），复合 `project` 串按固定顺序取主项目作为 cluster 标签；节点自身仍保留完整 project 字段，检索与 tooltip 不受影响。
> **六、可读性与命中。** 星图光点改为白心 + 四向星芒，最小半径从 1.3 提到 2.4；cluster 命中改用圆环自身半径，缩放后不再点不中。渲染仍走贴图缓存，900+ 节点不因这次改动增加每帧渐变创建。
> **七、判据与地基。** 新增 `tools/probe-reinject.mjs` 18 条（lean 当前项目全文、旧 written 指针、full 回退、injectedIds、文本长度差）与 `tools/probe-edge-review.mjs` 9 条（提示词入口与 dream 首轮注入，不起 DSH、不碰真实库）；`check-all` 基线 **141 支 / 6,772 条**，两份新探针已登记进 `tools/baselines.json`、`docs/INTERNAL.md` 与实装树。
> **八、影响面。** meow 七层表、召回路径、项目查询语义都没改，没有 schema 迁移和新依赖；nebula 仍只读记忆库，星图改动在 host/render/静态页。运行中的 DSH 仍是旧代码，重启宿主后新注入策略与顶栏交互才生效。
> **九、已知边界。** lean 下旧 written 只剩标题指针，需要全文要显式 `memory_read`；`full` 回放仍是最多 20 条，长会话可能显著增加注入；项目目录只列名称与条目数，不替代项目正文。这两条都是有意的取舍，不是静默丢数据。

> **0.56.0 里程碑** · 蓝图从能画、能发，变成能放心改、放心删、放心回滚的工作台
> **一、整页重做。** 蓝图页拆成「左侧列表 + 画布 + 检查器」三栏，共享一套 token 与组件；深海图纸 / 纸面星图两套主题可切换（auto / light / dark，默认跟随系统），窄屏退化为只读或简化布局。所有命名与危险确认改用应用内模态、二次确认与 Toast，不再调用 Electron 里不会弹窗的原生 `prompt/confirm`。
> **二、四种起点。** 新建蓝图可选空白、项目画像、经验树、从记忆库导入；模板由服务端原子创建，项目画像自带概览 / 结构 / 决策 / 运行 / 待办五段 project 节点，失败不会留下半张图。
> **三、保存不再赌手速。** 自动保存改为串行队列，编辑切换与发布前先冲刷；关闭、刷新、切节点时用 `sendBeacon` 加 keepalive 逐条救回全部待发节点，不再只保最后一条。多标签同时改同一节点时，旧版本收到 409，界面可选「保留我的」或「用服务器版本」，未发队列不会被清空。
> **四、发布有预演、有闸门、有回头路。** 发布前先看 diff；真正发布必须带预演时的 revision，草稿被别人改过就 409 并不写库；跨进程发布用 `BEGIN IMMEDIATE` 串行。发布历史可回滚：新建行归档、更新行恢复整行 before 快照、树边整体重建，发布之后又改过的行跳过；同一毫秒内的外部改动用整行 `afterHash` 分辨，不会被误吞。回滚目标库必须先过当前工作区围栏，工作区外的同名库一个字节不碰。
> **五、整张蓝图可回收。** 删除改为软删 `deleted_at`，列表隐藏、按 id 读 404；回收站可恢复节点、父子边与发布历史。永久删除只允许回收站条目，并在同一事务内复核状态，先清各工作区 `memory_tree` 的树边，已发布记忆一行不删。
> **六、安全与崩溃恢复。** 工作区路径集中到一处围栏，覆盖 `..`、绝对路径、Windows 保留设备名（`CON`/`NUL`/`COM1`，加扩展名也不救）、尾点、尾空格与控制字符；发布 journal 支持跨库崩溃后补记，字段不全的条目隔离为 orphan，不再永久堵住后续发布；预演抛错也在 `finally` 关闭目标库，且关闭失败不覆盖原始校验错误；发布过的蓝图锁死工作区，避免旧 `memory_id` 写丢；导入在落库前拒绝重复 id、自指与父子环（400 `BLUEPRINT_IMPORT_DUPLICATE_ID` / `BLUEPRINT_IMPORT_CYCLE`），未知父 id 仍按根处理。
> **七、星图一起升级。** 项目范围改用网格凹包自动收边，支持筛选左栏、详情抽屉和手动区域；手动区域按工作区保存 3–64 个顶点，可恢复自动，坏点、越界与坏 JSON 全拒。
> **八、判据。** 全量 **139 支 / 6,745 条断言全绿**（541.9s，exit 0）；新增 `probe-blueprint-ui` 30 条、`probe-hull` 18 条、`probe-regions` 35 条，`probe-blueprint` 从 26 条扩到 **57 条**。3 支比旧耗时基线慢（probe-blueprint 41.2s、probe-gold 2.0s、probe-negation 11.5s），未改耗时基线。
> **九、影响面。** 不改 meow 七层表与召回路径；nebula sidecar 新增 `star_regions`，蓝图表补 `deleted_at`，启动时自动补列。运行中的 DSH 仍是旧代码，重启宿主后新界面与新路由才出现。
> **十、已知边界。** 回滚只覆盖该次发布写入的行与树边，发布后改过的行会跳过；多标签冲突必须选一边，不做自动合并；手动星图区域只在本机 sidecar，按工作区保存，不跟随项目导出。

> **0.55.3 里程碑** · 发布按下去就回不了头，发错了只能改草稿再盖一遍
> **一、病在「发布是单向门」。** 蓝图发布把草稿变成真记忆、把父子边写进 `memory_tree`，可发错结构、发多一条、把一条记忆挂错父之后，界面只有「再发一次」——旧边会被清掉，但被改过的正文、被新建出来的行没有入口退回。用户只能去记忆库里逐条改，或者接受一棵错树。发布必须有回头路。
> **二、发布时留一份 before 镜像。** `host/blueprint.js` 的 `publishBlueprint()` 增 `backups`：新建行记 `{created:true, before:null}`；已有行在 UPDATE 之前把整行 `SELECT *` 存进 `before`；借来的节点只补树边，记 `adopted:true` 不动正文。发布结束、COMMIT 之前把最终 `memory_tree` 边一并取出，和 rows 一起写进 `blueprint_publishes.detail.backup`；旧记录的 detail 仍是数组，读的时候兼容。
> **三、回滚按快照分三种处理。** 新增 `rollbackPublish(blueprintId, publishId)`：树边按快照整体重建；那次新建的行改成 `status='archived'`（不删行，重新发布还能激活）；更新过的行恢复 `before` 整行；`updated_at` 晚于发布时刻的行跳过，不吞掉发布之后的改动。旧发布没有 `backup` 时返回 409「这次发布没有回滚快照」。`POST /blueprint/rollback` 接上后强制重建星图。
> **四、界面上就在发布历史里回滚。** `lib/web/blueprint.js` 的 `loadPublishes()` 对 `canRollback` 为真的记录渲染「回滚」按钮，确认框写明「发布之后又改过的条目会跳过，不删除任何记忆」；回滚后提示恢复的树边/正文/归档/跳过条数，并刷新列表、画布和历史。发布成功后也补一次历史刷新，不必再刷新整页。
> **五、判据。** `tools/probe-blueprint.mjs` 25→**26** 条：真跑「发布两次 → 外部改一次 → 回滚跳过 → 时间拨回再回滚恢复 → 回滚首次发布归档 → 重发激活」整条链；`tools/probe-nebula.mjs` 70→**71** 条：历史回滚按钮、`/blueprint/rollback` 接线、`canRollback`、`restoredRows` 各钉一处。基线合计 **6,605**（136 支）。
> **六、影响面。** 1 个 host 模块、1 个 Web 静态文件、1 条路由、2 支探针、4 份文档；无 schema 迁移、无新依赖，meow 的七层表与召回路径没动。运行中的 DSH 仍是旧代码，回滚按钮要重启宿主才出现。
> **七、教训。** 第一版 `before` 只 `SELECT id`，回滚时没有可恢复字段，整条链静默走「跳过」，探针红在 `restoredRows 0 !== 1` 才暴露。快照就要存整行，不能只存主键；写完先让探针真跑一次恢复，不要只看代码里「有 before」就以为能回。


> **0.55.2 里程碑** · 多父已经能看见了，想加第二个父还得回记忆库再搜一遍
> **一、病在「看得见，改不动」。** 0.55.1 把同一记忆的多个位置标了出来，可要加第二处，用户仍得回信息栏「从记忆库收编」、重新搜标题、再挑父；收编完还要自己确认这个父下面是不是已经挂过、会不会挂到自己的下游。看得见位置，却没有一个「就在这里再加一处」的入口。
> **二、检查器里直接「再挂一个位置」。** `lib/web/blueprint.js` 增 `placeCandidates(node)`、`addPlaceFieldHtml(node)`、`addPlace(node)`：已发布（有 `memoryId`）的节点，检查器多一个父节点下拉 + 「挂上去」，根层也可选；提交走 `/blueprint/adopt`，成功后选中新位置，画布、徽标、虚线、检查器一起刷新。候选里排除自己、自己的全部下游、同一记忆的其他位置，以及已经挂着这条记忆的父；没有可挂的位置时直接说「已经没有可再挂的位置了」。
> **三、服务端拦住成环。** `host/blueprint.js` 增 `memoryInAncestors()`：从目标父往上走，只要祖先链上出现同一 `memoryId` 就返回 409「同一记忆不能挂在自己的下面」。重复检查也从「这个父下有没有借用的同一记忆」放宽到「这个父下有没有同一记忆」——草稿节点发布后同样有 `memoryId`，两处都算，避免发布时树边主键相撞。
> **四、判据。** `tools/probe-nebula.mjs` 69→**70** 条：双父入口、`/blueprint/adopt` 接线、服务端环保护各钉一处；`probe-blueprint` 在多父用例里真跑一次「把 borrowed-1 挂到它自己的下游」，断言抛「自己的下面」，仍是 25 条。基线合计 **6,603**（136 支）。
> **五、文档。** `docs/BLUEPRINT.md` §6 补检查器「再挂一个位置」与候选规则，§8 把「画布上的双父编辑」移出待办，只留发布回滚；README 蓝图段同步说明。
> **六、影响面。** 1 个 Web 静态文件、1 个 host 模块、2 支探针、3 份文档；无 schema 迁移、无新依赖、不改 meow 的七层表与召回路径。运行中的 DSH 仍是旧代码，新入口要重启宿主才出现。
> **七、教训。** 多父的重复检查不能只看 `adopt = 1`：草稿节点一旦发布也会拿到 `memoryId`，只拦借用的那条，发布时两条同父同子的树边仍会撞主键。判断「这个位置有没有这条记忆」要按 `memory_id` 算，不能按节点来源算。


> **一、病在「数据比界面走得快」。** 0.55.0 把 `memory_tree` 换成多父主键，同一条记忆可以挂在两个父下；可编辑页仍按单父画布来画，检查器只写「已发布：id」，不告诉你这条记忆在图里还有没有第二个位置。人多父发布之后，用户得靠自己记得「刚才还在另一枝上见过它」，否则改了一处、另一处悄悄留着旧结构。
> **二、先把位置数出来。** `lib/web/blueprint.js` 增 `placesOf(node)`：按 `memoryId` 扫当前草稿的全部节点，返回同一记忆的每一处；节点卡左上角在 `N 处` 时亮粉色徽标，标题写明「同一记忆在图里有 N 个位置」。检查器增 `placesHtml(node)`：列出第几处、标题、是否根层，当前这处高亮；点一下走 `gotoPlace(id)`，选中、重绘、`centerOn()` 把镜头挪过去。借来的节点与普通节点都走同一段，收编来的位置也能跳。
> **三、再用虚线把几张卡串起来。** 画布在父子连线之外多画一层 `.same-wire`：同一 `memoryId` 的节点按纵向位置排好，相邻两处用粉色虚线连起来，`<title>` 写「同一记忆的另一个位置」；有这种线时画布左下角显示图例「粉色虚线 = 同一记忆的多个位置」。虚线只画在 `#canvasInner` 的 SVG 里，不参与拖拽命中，也不改任何草稿数据。
> **四、判据。** `tools/probe-nebula.mjs` 68→**69** 条：多位置徽标、检查器跳转、同记忆虚线、图例各钉一处；基线合计 **6,602**（136 支）。
> **五、文档。** `docs/BLUEPRINT.md` §6 补多位置交互与虚线图例，§8 把「编辑页里的多父可视化」改成只剩「双父编辑」这一条真缺口；README 与 EVAL-CLAIMS、RELEASE 的断言总数同步到 6,602。
> **六、影响面。** 2 个 Web 静态文件、1 支探针、3 份文档；无 schema 迁移、无新依赖、无写路径改动，meow 的七层表与召回路径没动。运行中的 DSH 仍是旧代码，新徽标与虚线要重启宿主才出现——改动已落盘并同步到真机树与装机树，重启时机由人定。
> **七、教训。** 判据读的是 `blueprint.js`，图例文案却写在 `blueprint.html` 里，第一版断言拿「粉色虚线」去 grep JS，红得看似功能没接上，实际是断言找错了文件。跨文件的展示契约要么把两个文件都读进来，要么只钉实现所在文件里真正存在的标记（`same-wire` / `sameHint`），不要拿文案当唯一证据。

> **0.55.0 里程碑** · 一条记忆只认一个父，两张图重发还会互相抢位置
> **一、病在「树是树，记忆是网」。** 0.54.4 之前 `memory_tree.child_id` 是单列主键：一条记忆只能有一个父。可人造记忆里「这条约束同时属于两枝」「同一份流程既是 A 项目的根、也挂在 B 项目下面」是正常结构，硬塞成一父就只能复制正文，复制完两份各自漂移。更麻烦的是两张蓝图收编同一条记忆时，后发布的 `ON CONFLICT(child_id) DO UPDATE` 会把前一张图的父直接改掉——两张图互相抢位置，谁后发谁赢。
> **二、主键换成多父形态。** `memory_tree` 改为 `PRIMARY KEY (child_id, parent_id, blueprint_id)`，根节点的父端用空串（SQLite 复合主键里 NULL 不参与去重）。发布时先 `DELETE FROM memory_tree WHERE blueprint_id = ?` 清掉本图上次留下的全部边，再按当前草稿重建：节点删了、换父了，旧边不会变成孤儿；别的图给它安排的位置一条不动。`adoptNode()` 的重复检查也从「这张图里有没有这条记忆」改成「这个父下面有没有」，同一条记忆可以收编到两个不同的父。
> **三、老库就地迁移。** 发布前 `ensureMemoryTree()` 查 `sqlite_master` 里的建表语句，发现还是 `child_id` 单列主键就新建表、`SELECT child_id, COALESCE(parent_id,''), COALESCE(blueprint_id,''), created_at` 搬行、`DROP` 老表、改名、补 `idx_memory_tree_parent`；迁移自己开事务，中途失败回滚，老表原样留着。发布事务在迁移之后才开始，不会把两段写混在一起。
> **四、读侧跟着多父走。** `lib/macro/tree.js` 的 `treeOf()` 增 `parents`（去重、按创建时间），`parent` 保留第一个给老调用方；层级改为从每个父广度优先上溯，第一次走到没有父的节点就是最短高度，有一条空串父端就直接算第 1 层；`treeNote()` 写「父 A、B（2 个位置）」。星图建图时对 `(父,子)` 去重，两张图给出同一条边只画一次，度数不会算重。
> **五、判据。** `tools/probe-blueprint.mjs` 23→**25** 条：同一条记忆在两张图各挂一个父、`treeOf` 读出两个父且高度取最近、换父重发旧边消失新边出现、删掉一个位置只剩另一张图的边；以及老 `memory_tree` 就地迁成多父主键、NULL 父端迁成空串。基线合计 **6,600**（136 支）。
> **六、影响面。** 1 张旁表的主键与迁移、1 个读侧模块、1 处星图建图去重、2 支探针、3 份文档；meow 的七层表与召回路径没动，无新依赖。运行中的 DSH 仍是旧代码，重启后新迁移才在真机库上发生——改动已落盘并同步到真机树与装机树，重启时机由人定。
> **七、教训。** 改主键不能只改建表语句：老库已经存在，`CREATE TABLE IF NOT EXISTS` 会静默跳过，必须读 `sqlite_master.sql` 判形态再迁移；迁移和业务事务要分开，否则回滚会把建表一起带走。另外根节点的父端别用 NULL 当「没有父」——单列主键时无所谓，复合主键里 NULL 永远不冲突，重复的根边会悄悄堆起来。

> **0.54.4 里程碑** · 树画得出来了，却只能在画布上找一个节点、一份图只能留在一台机器上
> **一、病在「画完就困在原地」。** 0.54.3 把脚手架立住了：换父能拖、同层能排、收编能借。可节点一多，找东西只能靠眼睛在画布里扫；星图里看到一条好记忆，想摆进蓝图得回编辑页再搜一遍；试排一版结构只能改真草稿，改坏了没法退；同一套结构想给另一个工作区用，只能重画；发布前不知道会写几条、会不会缺东西，按下去才知道。脚手架有了，房子还不好住。
> **二、查找与深链。** `lib/web/blueprint.html` 左上角加查找浮层（`#findInput` / `#findCount`），`lib/web/blueprint.js` 增 `findHits()` / `refreshFind()` / `findNext()` / `centerOn()`：标题或正文命中就描黄框，当前命中再描绿，回车逐个跳、Esc 清空；镜头只改平移、不动缩放，跳完还能接着拖。列表里的「去蓝图页」改成带 `?id=` 的深链，编辑页 `boot()` 按 id 打开那一张，没命中才退回第一张。星图详情新增「挂进蓝图」：选一张蓝图就把这条记忆挂到根层，走 `POST /blueprint/adopt`，正文仍归记忆库管，发布时才补树边。
> **三、一份图要有来有去。** `duplicateBlueprint()` 整张复制：节点、层级、顺序、关键词、目标句都带走，借来的节点落成普通草稿（两张图不会抢同一条记忆的树边），副本标题加「（副本）」。`exportBlueprint()` 导出一份纯 JSON（`macro-memory/blueprint@1`，不含工作区），`importBlueprint()` 读回来时 id 全换新、结构原样，工作区留空由人再选；导入限制 200 节点、只认自家格式，坏文件报清楚哪一条不对而不是整页白。
> **四、按发布之前先看账单。** `previewPublish()` 只读打开目标库，算清将新建几条、更新几条、挂几个位置、写几条树边，列出每一条的动作，并把「没选工作区 / 库不存在 / 缺层表 / project 层没项目名 / 借来的记忆已被删」先摆出来；`GET /blueprint/preview?id=` 给编辑页，信息栏的「发布预览」先 flush 自动保存再显示。列表悬停出现的 ✕ 可以删掉不要的草稿，二次确认，删的若是当前这张就自动打开下一张；只删草稿与节点，已发布出去的记忆一条都不动。
> **五、判据。** `tools/probe-blueprint.mjs` 20→**23** 条：预览说清 2 新建 / 1 树边、没工作区时 `canPublish=false` 且状态不动、已发布蓝图重演算成更新。`tools/smoke-blueprint.mjs` 15→**18** 条：导出再导入后结构与层级一致、复制出来的副本不共享树边、发布预览与真发布条数对得上。`tools/probe-nebula.mjs` 62→**67** 条：收编接线三处、深链一处、列表删稿一处。基线合计 **6,598**（136 支）。
> **六、影响面。** 4 条路由（preview / duplicate / export / import）、3 个前端文件、3 支探针、1 份文档；无 schema 迁移、无新依赖，meow 的七层表与召回路径没动。运行中的 DSH 仍是旧代码，新按钮要重启宿主才出现——改动已落盘并同步到真机树与装机树，重启时机由人定。
> **七、教训。** 插路由不能只靠「写完了」：`import`/`export` 与常量分处两块，脚本按区块拼接时漏掉常量，接口就在运行时报 `404 未知接口`；脚本落盘后必须把路由名、常量名、导出名各 grep 一遍，判据红在端到端而不是红在语法。

> **0.54.3 里程碑** · 树上的位置只能一次定死：换父要绕路，同层先后动不了
> **一、病在「能挂上去，却挪不动」。** 0.54.2 给了检查器的「父节点」下拉，换父不必删了重挂；但要把一枝拖到另一个节点头上，仍得先点中它、再回右栏找下拉——眼睛在画布上，手却要跑去另一块地方。同层的先后更是没有入口：`ord` 只在新建时取「当前最大值 +1」，新建节点永远排最后，删掉中间节点还会留下空洞；想插到前面只能重建。位置是树的一半，写的时候只能一次定死，这棵树就还是「画给人看」的。
> **二、画布直接拖，落点由几何算。** `lib/web/blueprint.js` 增 `nodeDrag` / `suppressClick` / `nodeAtPoint(e, exceptId)` / `clearDropMarks()`：pointerdown 记起点，pointermove 超过 5px 才算拖（不然每次点击都抖成一次挪动），候选节点加 `.drop` 虚框，松手在谁身上就挂到谁下面；`nodeAtPoint` 用 `getBoundingClientRect()` 现算，不写死节点尺寸，缩放与窗口变化都不偏。自己的子孙不能当落点（服务端还有一道环检测），空白处松手什么都不做、只提示「位置没变」。`suppressClick` 用 `setTimeout(..., 0)` 自动复位，避免拖完那一下把下一次点击吞掉。
> **三、同层排序：整层重排，不玩交换。** 新增 `moveNode(blueprintId, { id, direction })`：取出同一父下的兄弟按 `ord` + 创建时间排好，和上/下一位换位后，整层重新写成 0..n-1——交换两个 ord 会留下并列值与空洞，重排一次把这两种垃圾一起清掉；到头了就返回 `{ moved: false, reason: '已经在最前了' }`，不抛错、不假装挪过。HTTP 走 `POST /blueprint/reorder`（仍受 Host/Origin/`allowWrite` 与快照只读拦截）；检查器加「↑ 上移 / ↓ 下移」，键盘 Alt+↑/↓ 同样可用，借用节点也能排——排序只动 `ord`，正文一个字不碰。
> **四、判据。** `tools/probe-blueprint.mjs` 19→**20** 条：三兄弟 A/B/C，B 上移变 B/A/C 且 ord 重排成 [0,1,2]，再上移报「最前」且 `moved=false`，下移回到 A/B/C。`tools/smoke-blueprint.mjs` 13→**14** 条：收编节点经 `/blueprint/reorder` 上移后排到兄弟最前、ord 连续。基线合计 **6,582**（136 支）。
> **五、影响面。** 1 个导出、1 条路由、1 个前端文件、2 个探针；无 schema 迁移、无新依赖，meow 的七层表与召回路径一个字没动。运行中的 DSH 仍是旧代码，拖拽与排序要重启宿主才生效——改动已落盘并同步到真机树与装机树，重启时机由人定。
> **六、教训。** 排序要重排整层，不要只交换两条：交换看似少写几行，却把「ord 有没有重复」变成一条隐性不变量，下一次插入就可能踩到并列值；重排则每次都给出一份干净、可断言的序号。

> **0.54.2 里程碑** · 树只能从空白长起，记忆里已经有的树搬不进来
>
> **一、病在「草稿只能新写」。** 0.54.0 的蓝图只能从一个空节点开始加：记忆库里已经长好的事实、教训、项目画像，想摆进树里只能人肉复制正文——复制出来那一刻它就和原记忆分家了，原记忆被改、被删，树上那份还是旧的。发布历史也没有：发过几次、每次是新写还是更新，只有当下那条 toast。换父节点则完全没有入口，父子关系在创建那一刻定死。
>
> **二、收编：引用已有记忆，发布只补树边。** `blueprint_nodes` 新增 `adopt INTEGER NOT NULL DEFAULT 0`（新库建表带列，老库在 `openStore()` 里 `ALTER TABLE ... ADD COLUMN` 补上，不回填、不改既有行）。`adoptNode()` 按 id 到工作区记忆库的七层表里找出那一行，把标题、正文、层级、重要性、关键词、项目、子类、目标句抄进草稿节点做展示，同时记下 `memory_id` 与 `adopt=1`；发布时这类节点不进 `INSERT`/`UPDATE` 分支，只校验原行还在、然后写 `memory_tree` 边——借来的记忆正文一个字都不改。原行被删掉时整批发布拒绝（`409`）并回滚，不会留下指向空处的树边；`upsertNode()` 对 `adopt=1` 的节点只接受 `parentId`/`ord`，改正文直接报「请到记忆库里改」。
>
> **三、候选搜索与借来的节点。** `candidates()` 在工作区七层表里按标题/正文做字面 `LIKE`（通配符先剥掉），按 `updated_at` 新→旧取前 N 条，走 `GET /blueprint/candidates?id&q&limit`；编辑页信息栏多一个「从记忆库收编」输入框，回车搜、点一条就挂到当前选中节点下面（没选就放根层），画布上这类节点挂粉色「借用」徽标。检查器对借用节点只读正文，保留「加子节点 / 从蓝图里移除」。
>
> **四、发布历史与换父。** 每次发布往 `blueprint_publishes(id, blueprint_id, published_at, written, created, updated, linked, detail)` 记一行（`detail` 是节点→记忆 id 的明细），`publishBlueprint()` 的返回值补上 `created` / `updated` / `publishId`，`listPublishes()` 按时间倒序读最近 N 次，经 `GET /blueprint/publishes?id&limit` 给编辑页列最近 5 次；写历史失败不回滚已提交的发布——历史是台账，不是事务的一部分。检查器顶部新增「父节点」下拉，只发 `{id, parentId}`，正文不动；服务端沿父链往上走一趟，父是自己的子孙直接拒绝（`不能把节点挂到自己的子孙下面`）。
>
> **五、判据。** `tools/probe-blueprint.mjs` 14→**19** 条：老 sidecar 打开后自动补 `adopt` 列、收编后正文/标题不被发布改写且树边补上、重复收编被拒、借来的节点能换父层且正文不变、环被拒；`tools/smoke-blueprint.mjs` 10→**13** 条端到端：`/blueprint/candidates` 搜到种子事实、`/blueprint/adopt` 挂上后 `adopted=true`、再发布 `published=3` 且原文一字未改、树边在。基线合计 **6,580**（136 支）。同时把 `tools/baselines.json` 里 `verify.mjs` 的条数从 2,036 改成 **2,037**：`MT068` 的期望值一直是「其它支 + 本支实测 + 1」，而基线漏记了这一条自己，之前靠 M4 的非严格态掩盖；现在两边都按 6,580 对账，严格相等。
>
> **六、影响面。** 新增 1 张 sidecar 表、1 个列、2 条 HTTP 路由（candidates / adopt）、3 个前端文件；meow 的七层表结构与读写路径没改，召回与整理不受影响。老库只补列、不迁移数据；运行中的 DSH 仍是旧代码，新路由与页面要重启宿主才生效——改动已落盘并同步到真机树与装机树，重启时机由人定。

> **0.54.1 修复** · 0.54.0 的 tag 推出去之后，CI 第 7 步（不需要宿主的那批自检）红了，发版链在 `test` 就停住：没有产物、没有 npm、没有 Release。按 `docs/RELEASE.md` 的规矩，推出去的 tag 不移动、不重打，用补丁版顶上。
>
> **一、两支红的根因都不在蓝图代码。** ①`tools/probe-tools.mjs` 的「tools/ 下每个脚本都有归属」把新加的 `tools/skeleton.mjs` 判成未归类——它默认会重写 `docs/SKELETON.md`，只有 `--check` 是只读，所以不能进 check-all 自动跑；登记进 `tools/manual-tools.mjs`（`smoke: false`，写明理由），归类回到 170 = check-all 135 + 手动账本 22 + 仅被 import 13。②`tools/probe-monotone.mjs` 的 M4/M4b 拿 `README` / `EVAL-CLAIMS` 的断言总数对 `tools/baselines.json` 的实测合计：合计是 **6,571**，文档还写着 6,572（0.53.6→0.54.0 换账时算错一条）。README 三处、`docs/RELEASE.md`、`docs/EVAL-CLAIMS.md`、`docs/INTERNAL.md` 各一处统一改回 6,571。
>
> **二、版本内容与 0.54.0 相同。** 人造记忆蓝图（草稿 sidecar → 发布写 `memory_tree` → 星图 tree 边 + `memory_read` 树行 + 三栏编辑页自动保存）、市场文案按产品重写、`package.json` 一句话定位，一条没少；差异只有上面两处自检与账本。断言 136 支 / 6,571 条。

> **0.54.0 里程碑** · 记忆只能从对话里长出来，人想先画一棵树再让它变成记忆，没有地方画
>
> **一、病在「记忆的入口只有一个」。** 到 0.53.6 为止，往库里放一条记忆的路只有两条：对话里 `memory_remember`，或者在面板上看已经长出来的东西。人脑里先有的常常是一棵树——「这个项目分三层，第一层是目标，第二层是约束，第三层才是做法」——可面板只给看，不给画；写在文档里再逐条 remember，结构和正文一分开就再也对不上。缺的不是编辑器，是「草稿」与「记忆」之间那条明确的边界：草稿随便改、不进召回；点发布才成为真记忆。
>
> **二、草稿放 sidecar，发布才写记忆库。** `vendor/dsh-memory-nebula/lib/host/store.js` 新增 `blueprints` / `blueprint_nodes` 两张表（nebula 的辅助表从五张变七张），草稿的每次保存只动这里。发布时 `host/blueprint.js` 按 meow 的七层表结构逐行写入工作区 `<workspace>/.dsh-meow/memory.db`，并用 `memory_tree(child_id PRIMARY KEY, parent_id, blueprint_id, created_at)` 旁表记父子边；整个过程在一个 `BEGIN IMMEDIATE` 事务里，任一节点失败整批回滚，不会留下半棵树。这是 nebula 第一次写记忆库，边界写死在 `docs/BLUEPRINT.md`：只有人点过确认的发布，才允许走这条路。
>
> **三、重复发布是更新，不是再插一遍。** 每个发布过的节点记下 `memory_id`：行还在就走 `UPDATE`，行被删了就重新 `INSERT`，同一次发布跑两遍行数不变；删中间节点时子节点上提一层，不会连坐。project 层缺项目名在发布时整批拒绝——层级决定写到哪张表，猜一个项目名等于把记忆塞进别人的抽屉。
>
> **四、结构要能被三处看见。** ①星图建图时读 `publishedTree()`，把父子边以 `type: 'tree'` 合进图（颜色 `#ff9ed8`，图例「蓝图父子」），剪枝阶段与人工边同级保留；②AI 侧新增 `lib/macro/tree.js`，`memory_read` 的回执补一行「蓝图树：第 N 层；父 …；子 N 条：…」，没有树边就一个字不加；③编辑页 `blueprint.html` / `blueprint.js` 三栏（列表 / 树画布 / 检查器），画布是绝对定位节点卡 + SVG 贝塞尔连线，支持拖拽平移、滚轮缩放、适应窗口，输入停 700ms 自动存草稿，切节点/切蓝图/发布前先把未到点的那次改动发出去。
>
> **五、判据。** `tools/probe-blueprint.mjs` 14 条（发布 2 行、树边指向真实记忆行、重复发布不重复插入、改正文走更新、删中间节点子上提、project 缺名整批回滚、`publishedTree` 边数、AI 读树层级与父 id、无树边不占一行）；`tools/smoke-blueprint.mjs` 10 条端到端（独立引擎起在 7913、建蓝图、发布、`/graph` 里出现节点与 `tree` 边、详情每个节点有 `memoryId`、页面 200）。`tools/skeleton.mjs` 不再把 git HEAD 写进生成物——同一版本在两棵树里必须生成逐字相同的 `SKELETON.md`，否则同步一复制，另一棵树的 `--check` 就红。
>
> **六、影响面。** 新增 2 张 sidecar 表、8 条 HTTP 路由（全部在既有 Host/Origin/`allowWrite` 围栏之后）、3 个前端文件、1 个 macro 读口；meow 的写路径、召回、整理、schema 一个字节没改，老库没有迁移。DSH 运行中的进程仍是旧代码，新增路由要重启宿主才生效——改动已落盘并同步到真机树与装机树，重启时机由人定。
>
> **七、市场文案按产品写，不按补丁写。** 插件市场的 `description.zh` / `description.en` 曾是逐版叠加的流水账（上千字、从 0.8.1 一直排到 0.53.6），第一次打开卡片的人读不到「这是什么、能做什么」。0.54.0 重写为产品说明：先声明它是本地长期记忆系统，再列七项能力（分层记忆、按需召回、精读与溯源、关系与整理、可视化面板、跨 agent 共用、工程可靠性），最后给安装方式；版本变化一律记在 CHANGELOG，不再往卡片里追加。`package.json` 的 `description` 同步改成一句话定位。

> **0.53.6 里程碑** · 只差大小写的项目名，不该让 `stats --json` 在 Windows 上读不出来
>
> **一、病在「JSON 合法，Windows 解析器却说重复键」。** 同一个项目被写成 `dsh-macro-memory` 与 `dsH-macro-memory` 两种大小写时，`stats` 的项目分布会把它们当两个项目；`stats --json` 的 `library.projects` 里于是同时出现两个只差大小写的键。Node 的 `JSON.parse` 能过，PowerShell 5.1 的 `ConvertFrom-Json` 按大小写不敏感建字典，直接报「字典包含重复的键」——用户按 README 用 `stats --json` 做脚本，第一步就失败。真实库当时是 `dsh-macro-memory 1394` + `dsH-macro-memory 5`，人看到的也是分裂的两行。
>
> **二、修法：只在统计口径里合并，项目查询仍按原名。** `lib/macro/list.js:libraryCounts()` 先按 `name.toLowerCase()` 分桶，桶内保留每种原始写法与条数；总数只加一次，避免同一条记忆挂两个变体时被数两遍。桶的规范名按「条数多 → 小写字母多 → 字典序」选，保证 `dsh-macro-memory` 这种日常写法优先；其余写法进 `projectAliases`（`{from,to,count}`）。`project` / `search --project` 的精确匹配语义一个字节没改，避免把「大小写写错」静默当成「项目存在」。
>
> **三、出口。** 人类可读的 `stats` 在项目分布后多一行：`项目名   大小写合并 1 组：dsH-macro-memory → dsh-macro-memory（5 条）`；`--json` 的 `library.projects` 只剩规范名，新增 `library.projectAliases` 数组，键序按条数固定，重复跑字节稳定。空库返回 `projects: {}`、`projectAliases: []`。
>
> **四、判据。** `tools/probe-stats-cli.mjs` 从 **17 条扩到 21 条**：S10 写两条只差大小写的项目，人类回执必须合并成 `dsh-case 2` 且不出现 `DSH-CASE 1`；S10b 必须写出 `DSH-CASE → dsh-case（1 条）`；S10c JSON 的键做 lower-case 后不得撞键；S10d 规范名、合并计数与 `projectAliases` 三者对得上。全量账本 **134 支 / 6,548 断言**（0.53.5 时是 134 支 / 6,544 条）。
>
> **五、影响面。** 只动 `libraryCounts()` 的项目聚合、`cmdStats` 的一行人话与 stats 探针；引擎、检索、写入、整理、星图、项目查询、schema 都没改，没有迁移，没有新依赖。`stats --json` 的消费者若原本依赖两个大小写键，现在只会看到规范键与 `projectAliases`——这是有意的修正；项目查询仍按原名，大小写写错不会被悄悄合并。

> **0.53.5 里程碑** · 读不到，就不该退 0
>
> **一、病在「人看见了错误，脚本却看见成功」。** `macro-memory read <id>` 找不到时正文已经说「这个工作区里一条都没有」，退出码却仍是 **0**；`project <名字>` 名字一条都对不上时同样退 0。终端里人能读懂，脚本只能看退出码——于是「id 写错」被当成「读到了」，「项目名写错」被当成「项目是空的」。0.53.1 已经把 `update` / `forget` 的零写入绑成退 2，读路径的合同却漏在外面。
>
> **二、修法：把已有的判据接到出口。** `bin/macro-memory.mjs` 引入 `readAnswerKind()` 与 `projectAnswerKind()`：`read` 的 `notFound` / `ambiguous` / `noReply`（以及引擎 `refused`）一律退 **2**，只有真正读到才退 0；`project` 只在 `nameNotFound`（名字一条都对不上）或 `refused` 时退 **2**，`project *`、`otherLayers`、`empty` 这些正常结论仍退 0。`--json` 走同一条出口，机器读的 JSON 不变、退出码变硬。缺 id / 缺项目名仍是用法错，退 **1**，不和运行错混在一起。
>
> **三、判据。** 新增 `tools/probe-cli-exit.mjs` **13 条**：`read` 找不到退 2 且原话还在；`--json` 同样退 2 且仍是合法 JSON；`project` 查无此名退 2、`--json` 同样；`project *` 仍退 0；`update` / `forget` 找不到仍退 2（防只修 read 又漏掉）；`read` / `project` 缺参数仍退 1。每例独立 `mkdtemp` 的 `DSH_HOME` + 工作区，跑完即删。全量账本 **134 支 / 6,544 断言**（0.53.4 时是 133 支 / 6,531 条）。
>
> **四、影响面。** 只动 `read` / `project` 两条 CLI 出口的退出码与 import；引擎、检索、写入、整理、星图、JSON 结构一个字节没改，没有 schema 迁移，没有新依赖。以前靠退出码 0 把「没读到」当成功的脚本会开始收到 2——这是有意的行为变化；合法读取与项目索引不受影响。
>
> **五、README。** CLI 那节补一句：`read` 找不到、`project` 名字对不上都退 2；`update` / `forget` 的零写入口径不变。

> **0.53.4 里程碑** · 找命令不用再翻整页帮助
>
> **一、病在「问错了路，却被塞回一张地图」。** 用户把 `search` 拼成 `serch`，CLI 先打一行「没有这个命令」，紧接着把 **118 行总帮助**（108 行正文）整页倒出来——真正的错误被冲走，想找的命令也没被点名。想看单个命令怎么用同样没有出路：`macro-memory search --help` 仍然打印总帮助，用户只能自己在「search 选项」「update / forget 选项」「其他选项」之间找。另有三处早就实现的开关没进帮助：`serve --install-agent` / `--uninstall-agent`、`ui --open`，以及 `--dry-run` 的适用范围。
>
> **二、修法：命令自己的帮助，和一张会猜的名单。** `bin/macro-memory.mjs` 新增 `COMMAND_NAMES`（24 个真命令）、`COMMAND_USAGE`（每个命令一行用法）、`COMMAND_SECTIONS`（该带哪几段选项）；`helpSection()` 从总帮助里按标题整段取，`commandHelp()` 拼成「用法 + 相关选项 + 通用参数」，**不复制第二份选项表**，避免两份文字漂移。`main()` 在 `--help` 时先看命令位：`search --help` 只给 42 行，`--help search` 同样认，`macro-memory help search` 是同一个入口；没有命令位才打完整总帮助。未知命令由 `reportUnknownCommand()` 统一处理：点名原命令，`nearestCommand()` 用编辑距离在 24 个命令里找最近的（差 ≤2 才建议，`serch` → `search`、`statsx` → `stats`），再指一句「看全部命令：macro-memory --help」，**退 1 且不再倾泻总帮助**；完全不相干的名字不硬猜。命令名拼错 + `--help` 也按未知命令处理，不会假装成功。
>
> **三、帮助补上三处早就实现了的开关。** `--install-agent` / `--uninstall-agent`（serve 的用户级后台服务）、`--open`（ui 打开系统浏览器）、`--dry-run`（migrate / import / serve --install-agent 只打印不写盘）写进「其他选项」；`--port` 的说明从「serve 监听端口」改成「serve / ui 监听端口」。子命令帮助从同一段文字取，所以 `serve --help` 也能直接看到 `--install-agent`。
>
> **四、判据。** 新增 `tools/probe-cli-help.mjs` **30 条**：`search --help` 退 0、含 `search 选项：` 与 `--content-max`、不含 `snapshot restore`、**42 行**、不真的去检索；`remember --help` 写清 `--project` / `--keywords`；`project/update/import/serve/snapshot` 各自带出自己的关键选项；`serch` 退 1、点名、建议 `search`、不再出现总帮助标题；`statsx` 建议 `stats`；`zzzzzz` 不硬猜；`serch --help` 仍退 1；无命令 `--help` / `-h` 仍是完整总帮助，`--help search` 只给 search 段。全量账本 **133 支 / 6,531 断言**（0.53.3 时是 132 支 / 6,501 条）。
>
> **五、影响面。** 只动 CLI 的帮助选取、未知命令分支与帮助文案；参数解析、数字校验、引擎、检索、写入、整理、星图一个字节没改，没有 schema 迁移，也没有新依赖。以前靠「未知命令会附带整页帮助」取文本的脚本会少掉那段输出——这是有意的行为变化；退出码仍是 1，合法命令不受影响。
>
> **0.53.3 里程碑** · 数字写错不再悄悄变成默认值
>
> **一、病在「说错了，它却按一个更小的数照做」。** `bin/macro-memory.mjs` 里有一半数字参数绕过 `cliNumber`，直接 `Number()`：`read --neighbors abc` 把 `NaN` 交给引擎，`ambient --chars abc` 干脆被忽略、回落到设置里的上限。更隐蔽的是**缺值**：带值参数后面没有值时，`parseArgv` 把它记成 `true`，而 `Number(true) === 1`——`search foo --k` 于是「成功」返回 1 条，用户只会以为库里只有一条。负数 `-1` 又被当成下一个开关，不消费为值，于是「范围错」被误报成「缺值」。
>
> **二、修法：一个入口，三件事一起管。** `cliNumber()` 现在统一处理缺值（`--X 需要数字，后面缺了值。`）、空串、非数字（回显原值）、非整数、上下界（两端「要在 1–50 之间」，单边「不能小于 0」/「不能大于 N」），全部退 1。`parseArgv` 把 `-1`、`-.5` 这类负数当值交给校验，不再当开关。`read` 的 `neighbors/budget`、`ambient` 的 `chars`、`remember` 的 `importance`、`migrate` 的 `to`、`serve/ui/serve --install-agent` 的 `port` 全部改走这个入口，并且**校验先于加载引擎**——参数错了不该先把插件装配一遍。范围只写实现真认的：`--k 1–50`、`--context 0–3`、`--importance 1–4`、`--restore 1–3`、`--port 0–65535`、`--neighbors 0–40`、`--min-rel 0–1`；`--limit/--hops/--offset/--days/--content-max` 只要求非负整数，不编造上限。
>
> **三、`remember` 的两项必填终于先说人话。** `memory_remember` 的 `project` 与 `keywords` 本来就是必填，CLI 帮助却写成可选；缺了任一项会抛 Node 栈（`Error: memory_remember：这次调用缺少必填参数 project…`）。现在先校验再装配：缺 `--project` 说「这条记忆属于哪个项目？跨项目的写 --project 全局。」，缺 `--keywords` 给一个逗号分隔的例子；帮助与用法行同步改成「写一条记忆（还要 --project 名字 --keywords a,b,c）」。
>
> **四、判据。** 新增 `tools/probe-cli-numbers.mjs` **33 条**：`search --k` 缺值 / `abc` / `0` / `51` / `2.5`，`--context 4`、`--min-rel 1.5`、`--offset -1`、`--content-max 1.5`；`read --neighbors abc` / 缺值 / `51` / `--budget -5`；`ambient --chars abc` / `-1` / `2.5`（不再静默）；`remember` 缺 project、缺 keywords 都不得抛栈；`update --restore 4/1.5`；`migrate --to abc`；`serve --install-agent --port 70000`、`ui --port 70000`；合法 `--k/--chars/--neighbors/--port` 与 remember/read/migrate/project 不误伤。全量账本 **132 支 / 6,501 断言**（0.53.2 时是 131 支 / 6,468 条）。
>
> **五、影响面。** 只动 CLI 的参数解析、`remember` 的前置校验与帮助文案；引擎、检索、写入、整理、星图一个字节没改，没有 schema 迁移，也没有新依赖。以前「写错数字静默按默认值跑」的脚本会开始收到退 1——这是有意的行为变化；合法调用不受影响。
>
> **0.53.2 里程碑** · 参数手误不再被静默吃掉
>
> **一、病在「写错了也没人吭声」。** `parseArgv` 对任何 `--xxx` 都照单全收，没人读的键就静静躺在 `args` 里。用户把 `--status` 打成 `--stauts`，下一个 `stale` 被当成它的值吞掉，`stats` 照跑、输出照旧——看起来像「筛选没生效」或「库里没有 stale」，实际是**手误没有回声**。更糟的是 `--totally-unknown stats` 会把命令位也吞掉，用户看到的是帮助退 1，而不是「这个参数不存在」。
>
> **二、修法：一张已知参数表，加一个最近似的写法。** `bin/macro-memory.mjs` 把 20 个布尔开关上移成模块级 `BOOLEAN`，并新增 `KNOWN`（布尔开关 + 全部带值参数 + 位置参数）。`parseArgv` 对 `--k=v` 与 `--k v` 两条路径都查表；不认识的**不退让、也不吃下一个 token**（否则命令会被吞），记进 `__unknown` 后继续解析。`main()` 在取出命令、进入 switch 之前统一拦：stderr 打「不认识的参数：--stauts（是想写 --status 吗？）」，再指一句「参数表看 `macro-memory --help`；要把以 - 开头的内容当值，请写在 `--` 后面」，退 **2**。`nearestFlag()` 用编辑距离在 `KNOWN` 里找最近的写法，距离 ≤2 才给建议——猜不准就不猜。单横线只认 `-h`，`-k 5` 不再被当成位置参数。`--` 之后的 token 仍是值，查 `--foo` 不会被拦。
>
> **三、帮助补上两处早就实现了的开关。** 用法行一直写着 `--budget` / `--neighbors`，选项清单里却没有；`search` 与 `read` 都吃 `--budget`（`read` 的 `--neighbors` 默认 6、0 表示不带）。这次一并写进帮助，并在通用参数末尾明说「不认识的参数会直接报错并提示最接近的写法，不会被静默忽略」。
>
> **四、判据。** 新增 `tools/probe-cli-flags.mjs` **25 条**：拼错的长参数（`--stauts`、`--projcet=甲`）、单横线 `-k` 一律退 2 且点名 + 给建议、不许执行命令；完全不相干的参数不硬猜、指向帮助；`--conten-max` 能建议到 `--content-max`；合法参数（`--budget/--k/--no-nebula`）不误伤；`--` 之后种一条内容就是 `--foo` 的记忆再查回来，证明它被当作值；`--no-nebula stats` 仍是 stats；`--version` 不受影响。全量账本 **131 支 / 6,468 断言**（0.53.1 时是 130 支 / 6,443 条）。
>
> **五、影响面。** 只动参数解析与帮助文案，检索、写入、整理、星图路径一个字节没改；没有 schema 迁移，没有新增依赖。脚本里写过合法参数的不受影响；写错参数以前静默通过，现在会明确退 2——这是有意的行为变化。
>
> **0.53.1 里程碑** · `stats` 说的是库的真话，不再把星图的空账当成记忆丢了
>
> **一、病在「两本账被当成一本」。** 帮助写着「库规模与工具清单」，实际 `cmdStats` 只把 `memory_admin action=stats` 的**星图概况**原样打出来。用户刚 `remember` 完，跑 `macro-memory stats`，看到「0 条记忆 / 0 条连接」「一个记忆来源都没接上」——最自然的理解就是「我刚写的记忆丢了」。库里有几条，和星图里连过几条线，本来就不是一回事；拿后者的空账当前者报，比不报更伤人。
>
> **二、修法：先数库，再问星图。** 新增 `lib/macro/list.js` 的 `libraryCounts()`：对七层各跑一次 `SELECT status, project, COUNT(*) … GROUP BY status, project`，一次数清 `active / stale / archived`、层分布、项目分布，并给出库文件路径与大小；不再走 `listPage`（那会把每层全部正文读进内存）。`stats` 的输出因此分成两节：**库概况**（两节里先出现，最后一行是引擎与子工具数）和**星图**（标题后紧跟一句「这是条目之间连过线的图，不是库的条数账」，图空而库里有条目时补「库里仍有 N 条记忆：图空只说明星图没建或没接上来源，不是记忆丢了」）。`--json` 给同样的两节，`--no-nebula` 直接跳过星图那次调用（顺带消掉一行必然失败的 stderr 警告）。**只读的第一条是不建库**：库文件不存在就回零账，绝不为「看一眼」在用户工作区里留下 `.dsh-meow/`——`Meow.getDb` 会建库建表，那会让别处「这个工作区用过宏记忆吗」全部答错。
>
> **三、顺手修掉一个真会挡路的解析 bug。** 布尔开关原来会把后面那个 token 吃成自己的值，`macro-memory --no-nebula stats` 于是「命令为空」→ 打帮助退 1，看起来像 `stats` 不存在。现在 20 个不带值的开关有名单（`--json` / `--no-nebula` / `--stale` / `--no-expand` / `--allow-shrink` 等），命中就不再消费下一个 token；带值的开关不受影响。
>
> **四、判据。** 新增 `tools/probe-stats-cli.mjs` **17 条**（空工作区退 0 且不建 `.dsh-meow`、三态分列、七层与项目分布、`--json` 的 `library.total` 与 `db.bytes`、图空但库里有条目必须说明、帮助口径、开关在命令前、`trust` 后无库文件也退 0），全量账本 **130 支 / 6,443 断言**，`node tools/check-all.mjs` **130/130 通过、447.6s**（0.53.0 时是 129 支 / 6,426 条）。改动前文件备份在 `D:\备份\20261206-213108-stats-honest-cli`。
>
> **五、影响面。** 只动 CLI 的 `stats` 与参数解析，引擎的检索、写入、整理、星图路径一个字节没改；没有 schema 迁移，没有新增依赖。`stats` 从「星图面板的别名」变成一个诚实的库账入口。
>
> **0.53.0 里程碑** · 每一轮开口之前，它先看见自己记得什么
>
> **一、病在「有记忆系统，却不知道自己记得什么」。** 助手知道有 `memory_search`、知道分七层，但库里此刻有多少条、你的规矩是哪几条、上一轮没做完的事还开着哪几件、哪些项目在跑——全都要靠它先发一次检索才知道。用户说「接着昨天那件事」，它只能去猜关键词；猜漏了，看起来就像「它根本不记得我」。L0 手册教它怎么用工具，却没告诉它库存。
>
> **二、修法：新增 L0.5「现状快照」，走 runtime context，不走 system prompt 前缀。** `lib/macro/ambient.js` 注册 `ctx.systemPrompt.context({ name: 'macro-memory:ambient', order: 940, text })`：宿主把它作为一段 runtime context 追加在消息尾部，因此内容每轮都能变，而前缀缓存一个字都不动。`text` 是同步函数（宿主不 await，返回 Promise 会渲染成 `"[object Promise]"`）。一段快照最多四行：`共 N 条在用（分层计数）；近 7 天更新 M 条`、`你的规矩：①②③`（rules 层按重要度取 3，每条 40 字）、`还没收尾：……`（project 层 todo 且 7 天内动过，取 2 条并标「今天/昨天/N 天前」——更旧的待办十有八九早做完了，摊出来只会让它去追已完的事）、`项目：A 17 · B 12 · C 9`。默认 420 字符，超了按行截断并留尾巴标记。
>
> **三、三条硬规矩。** ①**绝不建库**：先 `existsSync(memoryDbPath(ws, dir))`，没有库就直接返回空串——只为一句提示新建空库，会让别处「这个工作区用过宏记忆吗」全部答错。②**绝不抛错**：某层读崩只跳过那层，整体失败只 warn 一次并给空串（空段由宿主丢弃，不留噪声）。③**按工作区缓存 20 秒**：键是 `cwd + 上限`，写完记忆要立刻看到就 `clear()`。开关与上限都是活配置（`ambient` / `ambientMaxChars`），设置页改完下一轮生效，不必重挂插件。
>
> **四、判据。** 新增 `tools/probe-ambient.mjs` **47 条 ALL PASS**（分层计数与总数、规矩按重要度取 3、7 天内待办出现而 90 天前的不出现且带相对时间、项目按条数排序、camelCase 与 snake_case 两种行都认、上限截断与尾巴标记、`maxChars=0` 等于明确关掉、空库/坏库都不抛、`text` 同步、缓存命中与 `clear()` 重建、**库不存在时 `getDb` 一次都没调**、拿不到 cwd 给空串、开关只认 true/false/on/off；接线侧钉住 section 与 context 都注册、拆卸两段一起拆、两个键进了 `MACRO_KEYS`、section 那段文字仍是静态的。`tools/probe-host.mjs` 增 E6–E8（现状段确实注册成 context、没混进 sections、探针工作区无库时为空串）。真库副本读数：2349 条在用（user 41 · project 74 · fact 333 · lesson 1487 · topic 350 · rules 64），420 上限下 349 字，热态 20 次平均 0.29 ms。
>
> **六、用户自己的出口（同版补）。** 注入层只对模型说话，用户能开关、能设上限，却看不见自己正被念着什么。新增 macro-memory ambient [--chars N] [--json]：打印的**就是这一轮真要进请求的那段原文**，并附工作区、库在不在、开关、上限、有没有被截断、分层计数；engine.ambient({cwd}) 供面板/脚本复用，口径函数 `ambientCharsOf` / `ambientEnabledOf` 与注入层同一把尺（不在 CLI 里另算一遍账）。空工作区跑一遍会明确说「这个工作区还没有记忆库（不为你建空库）」，跑完**目录不存在**——这条也写进了判据。`tools/probe-ambient.mjs` 因此到 **47 条**，全量账本 **128 支 / 6,399 条**。
>
> **七、设置组搬回补丁源码（同版补）。** 交付时发现「现状快照」整组设置项只改了产物 `lib/client.js`，`tools/patch-settings-fields.mjs` 里一行都没有——`node build.mjs` 一跑整组就静默消失（重建实测还同时吞掉了更早手工加的「新鲜度过期」开关）。补丁源码补齐六处：`NEW_FIELDS` 两个键、三语 6 条文案、出厂值 `ambient: true` / `ambientMaxChars: 420` / `expiry: true`、新常量 `AMBIENT_GROUP_BLOCK`（插在工具回执之后、语言之前）、`MM_ICONS` 的折线图标、分组名数组；`tools/check-client-bundle.mjs` 11 → **16 条**新增「产物 ⊇ 补丁源码」钉子（补丁源码里有现状快照组 / 两个字段 / 新鲜度开关，产物里两组都在且出厂值对得上）。重建产物 **241,652 B / sha256 `20D2CF41…`**，全量 **6,404 断言**（同版再补一条，数字见下）。
>
> **八、上限不再只是个旋钮（同版补）。** 设置页那格「快照字数上限」原来只说了一半实话：条数是写死的（规矩 3 / 待办 2 / 项目 3），把它从 420 拉到 1200，看到的还是那几条——上限只负责「截短」，不负责「多列」，旋钮等于在说谎。现在按预算分两档：`< 900` 维持原样，`≥ 900`（`AMBIENT_WIDE_CHARS`）规矩 3→6、待办 2→4、项目 3→5，宽预算真的多列；`tools/probe-ambient.mjs` 加 3 条钉住两档与「多列了也仍在额度内」。同一版给这格补上沿：设置页 `max: 4000`，引擎侧 `AMBIENT_MAX_CHARS_HARD` 在 `liveNum` 一处封顶，`ambientCharsOf(999999)` 也只回 4000——这一格是每轮都付的钱，不该由一个手滑的输入决定它的数量级。三语提示同步改成「调到 900 以上会多列几条规矩和项目」。重建产物 **241,855 B / sha256 `190F907A…`**，全量 **6,409 断言**。
>
> **九、用户能自己改、自己作废了（同版补）。** 之前 CLI 能写（`remember`）、能查（`search`）、能读（`read`），却**没有一条能改**——记错的词、挂错的项目、写歪的关键词，用户只能回去求助手，或者裸手改库。现在补两门：`macro-memory update <id>`（`--content` 整段换 / `--patch "旧句=>新句"` 可给多次、一次落库 / `--append` / `--restore N` / `--status` / `--importance` / `--keywords` / `--project` / `--goal` / `--expires` / `--allow-shrink`）与 `macro-memory forget <id>`（默认 `archived`，`--stale` 是「这事做完了」）。`forget` 是**作废不是删除**：`read` 仍读得到，`update <id> --status active` 能改回来；没写成时也不再补一句「已作废」的假安慰。回执与退出码绑在一起：`这次没改：…`、`找不到这条记忆`、这个工作区没库可改，一律退 **2**，只有真写进库才退 0——探针顺带抓出原来的 no-db / read-failed 两句不带「这次没改」前缀，`updateAnswerKind()` 认不出来，CLI 会退 0 让脚本以为改成了，这次把早退文案统一到同一前缀。新增 `tools/probe-update-cli.mjs` **17 条**（用法错 / append / 两次 patch 一次落库 / restore / 两种作废态 / 失败零写入 / 未知 id / `--json` / 空工作区不建 `.dsh-meow`），全量 **6,426 断言**。
>
> **五、影响面。** 默认开、420 字上限；关掉（`ambient:false` 或 `ambientMaxChars:0`）后注入面与 0.52.0 逐字相同。没有 schema 迁移，没有新增运行时依赖，不碰写入、检索、整理与星图路径。设置页新增「现状快照」分组与三语文案。改动前的 7 个文件备份在 `D:\备份\20261206-190033-ambient-snapshot`。

> **0.52.0 里程碑** · 想翻“这个项目还有哪些事没做完”，不用再编关键词
>
> **一、病在「知道条件，却只能用关键词去猜」。** `memory_search` 的 local / graph / bridge / similar 都以问句为中心：用户想看的是一组条目——“这个项目里所有 active 的 todo”“上个月改过的 rules”“按创建时间最早的三条教训”——却只能挑一个词去搜，再让相关度排序和 `k` 截断决定谁能出现。`memory_project` 只按项目分组，不管层级、状态和时间；`memory_admin` 是运维面板，不是条目列表。条件明明在手上，接口却没有“按条件翻页”这条路。
>
> **二、修法：新增 `mode="list"`，只读、硬过滤、稳定分页。** `lib/macro/list.js` 直接读库里当前快照，按 `project` / `level` / `status` / `days` 做硬过滤：`status` 默认只看 active，`level` 默认七层全要，项目支持逗号多选与 `*`；`sort` 可选 `recent` / `created` / `importance`，同分时用 id 兜底，翻页不会重复或漏条；`offset` 与 `k`（默认 20、上限 50）只负责切片。每行给最短唯一短 id、层级、重要度、日期、状态、项目、标题与摘要，末行直接告诉下一页的 `offset`，越界时说清总数和最后一页在哪。空结果明确写“没有符合条件的条目”，并提示先放宽 `status` 或去掉 `project` / `days`——不把过滤后为空冒充成“库里没有记忆”。
>
> **三、边界。** list 是浏览，不是检索：给 `query`、`docScope` 或 `as_of` 会直接报错并指回 local；`expand` / `min_rel` / `dedupe` / `pack` / `band_keep` / `rrf` / `private_boost` / `explain` / `context` 等检索旋钮会被点名“这次没参与”，不静默吞掉。它不调用本地检索、不扩散星图、不读写预计算缓存，也不写库；`budget` 只用于成本提示，不裁剪列表。`lib/macro/defs/search.js` 增加 `sort` 与 `offset` 两个 schema 字段，`k` / `level` 的说明按 list 语义改写，卡片标题显示“条件列表”。
>
> **四、判据。** 新增 `tools/probe-list.mjs` **30 条 ALL PASS**：默认 active、项目硬过滤、三种排序、层级/状态/时间收窄、offset 翻页不重不漏、越界解释、空结果与非法参数、真工具面接 list（不调用检索、卡片名正确、与 query 互斥、不产生 `cached`）、`k` 上限收口 50 行；CLI 也钉住无 query 的 `--mode list`、`--offset` 透传与两条错误路径。`tools/check-all.mjs` 已把这一支接进全量账本，**127 支 / 6,348 条可执行断言**。改动前的 17 个文件备份在 `D:\备份\20261206-1648-list-mode`。
>
> **五、影响面。** 默认 local 及其他四种模式的检索路径、排序与回执不变；没有 schema 迁移，没有新增运行时依赖。list 只增加一条只读入口与两个可选参数，CLI 同步支持 `--sort` / `--offset`，不碰写入、整理、星图和预计算。

> **0.51.12 里程碑** · 同一个问句问满三次，第四次不再从头算
>
> **一、病在「高频问句每次都要重新检索、重新排序」。** Agent 在多轮里反复问同一件事很常见：「上次那个结论在哪」「这个项目现在什么状态」。每次调用都要读库、打分、扩散、重排，命中的还是同一批条目；省不掉的不只是 CPU，还有每次都要重新拼一遍的回执。W6 / F15 要的不是另一套索引，而是把「已经算过的答案」直接记住。
>
> **二、修法：只缓存本地检索，同一问句 30 天内问满 3 次才落盘。** 新增 `lib/macro/precomputed.js`：`precomputedKey` 把 `query` 与全部参数排序后连同工作区一起哈希，`mode` 不是 local、带 `docScope` / `as_of` / `days`、或 `status` 不是 active 时直接不参与；`precomputedBump` 按 30 天滚动窗口计数，满 3 次由 `precomputedStore` 写入 `$DSH_HOME/macro-memory/precomputed.json`，只存命中 id、`updated_at`、回执正文与 `budget_note`，正文上限 24,000 字；命中超过 24 条时整条不缓存（只记前 N 个 id 会让后面的条目改了也判不出来），最多 200 条缓存。下一次命中时 `precomputedLookup` 逐条回库核对：任一命中条目 `updated_at` 变了、`status` 不再是 active、`dream_log` 有更新的封存轮次、超过 30 天或换了工作区，都立即失效并重新检索。写入走临时文件 + rename，失败就当这次没缓存；缓存只是优化，不阻断主路径。
>
> **三、接线。** `lib/macro/defs/search.js` 在模式名校验之后、`runSearch` 之前查一次缓存；命中就完全跳过检索、扩散与重排，回执末尾贴「cached：这问句 30 天内已问满 3 次……」，并恢复上次的预算尾注。未命中时照常检索，正文落定后计数，满 3 次再存。缓存命中分支与正常出口共用同一个 `costTail`，成本账仍只记一次。`lib/index.js` 增加 `precomputed: 'off'`、`MACRO_KEYS` 与 `Config` 入口；默认关时一个字节都不读不写缓存文件。
>
> **四、判据。** 新增 `tools/probe-precomputed.mjs` **20 条 ALL PASS**：默认关四次都走真检索且不产生缓存文件；开启后前三次真检索、第四次带 `cached` 且不再打检索；缓存保留同一条命中序列与正文；只改 `k` 不串缓存；命中条目更新或归档后立即失效并重查；`dream` 封存一轮后失效；空命中不写缓存；命中超过 24 条时整条不缓存。`tools/mutate-probe.mjs` 新增 `M65`（不校验 `updated_at`），被 P3a 抓住，**RED-OK**。全量基线 **126 支 / 6,318 条可执行断言**。改动前的文件与补丁备份在 `D:\备份\20261206-1552-precomputed`。
>
> **五、影响面。** 只改 `memory_search` 的本地检索前置缓存与一个配置项；默认关时检索路径、回执与 0.51.11 逐位相同。没有 schema 迁移，没有新增运行时依赖，不碰引擎打分、星图、写入与整理路径。

> **0.51.11 里程碑** · 整理收尾时，顺手把死链清掉
>
> **一、病在「整理」和「修图」是两件事，用户得记得喊第二次。** `memory_dream` 负责把本窗口的记忆整理成跨会话记忆；待补连线队列里的死链则由独立的 `memory_link(action="fixDebt")` 处理。两者都是写操作，却没有接在一起：整理完面板仍报「欠账 N 条」，用户得自己知道还有 `fixDebt` 这个动作，否则死链会一直留到 7 天 TTL 过期。W7 / F18 的判据早就有了，缺的是收尾这一步。
>
> **二、修法：给 dream 一个默认关闭的 `relinkPass`，只在明确写 `on` 时跑。** `lib/macro/defs/dream.js` 的 `createDream({ flow, config })` 先完整返回 dream 主回执；`relinkPass === 'on'` 且 `readPending()` 非空时，才调用从 `link.js` 导出的 `runFixDebt`，把「改指 / 摘除 / 再等 / 没查成」四行附在回执末尾。队列为空不白跑，也不额外读星图；修图抛错只追加一行「这次没跑成，队列原样留着」，绝不用失败覆盖整理结果。`lib/index.js` 新增 `relinkPass: 'off'`、`MACRO_KEYS` 与 `Config` 的 `z.string()` 入口；`lib/macro/tools.js` 把 `config` 传给 `createDream`。
>
> **三、判据。** 新增 `tools/probe-relink-pass.mjs` **20 条 ALL PASS**：默认关时队列有死链也不碰、连星图都不问；开启但空队列不白跑；唯一接手者改指并保留用户原话；无接手者摘除；修图抛错时 dream 主回执完整保留、队列原样；空回执仍走原来的提示；只认 `on`（大小写/空格不敏感），`yes` 一律当关。既有 `probe-debt-fix` 与 `probe-dream-slim` 继续全绿，证明导出没有改动手动 `fixDebt` 的契约。全量基线 **125 支 / 6,298 条可执行断言**。改动前的文件备份在 `D:\备份\20261206-151110-relink-pass`。
>
> **四、影响面。** 只改 dream 收尾的附加分支与一个配置项；默认关时 `memory_dream` 的回执与 0.51.10 逐字相同，不改检索、排序、存储或 schema，没有新增运行时依赖。`relinkPass` 目前通过配置写入，设置页字段留到下一版补。

> **0.51.10 里程碑** · 查无此词时，直接给出库里最接近的说法
>
> **一、病在空结果只说「换词」，不说换成什么。** 问句里的词一次都没在库里出现过时，引擎的 `noSuchWord` 回执只建议「用库里实际用的说法」，但用户看不到库里有哪些相近说法；于是只能凭记忆反复改写，或者误以为这件事没记过。0.51.9 已经解决了项目名写错的候选，普通检索这一层还是空的。
>
> **二、修法：只读扫一次词表，按字面相似度给最多 3 个候选。** 新增 `lib/macro/vocab.js`：扫七层 active 条目的 `keywords`、`project` 与不超过 24 字的 `title`；先判包含关系，否则用 CJK 二元组 Dice、字符集 Dice 和归一化编辑距离加权，低相似度跳过编辑距离；同长 ≤4、首字相同且距离为 1 时给 0.45 地板（`发板 → 发版`）。`suggestTerms` 只挡「不/没/无/未/别 + 候选词」这种窄否定，避免把 `不存在 → 存在` 推回去；`termMissText` 输出「字面最接近的说法是：①「折光率」N 条」并给再查一次的出口，没有候选就沉默。
>
> **三、接线与范围。** `lib/macro/defs/search.js` 只在 `_verdict.kind === 'noSuchWord'` 时读一次词表，范围跟随本次 `level` / `project` / `status`；`as_of` 历史查询不荐词。候选必须在 `augmentByDecompose` 之前算（spread 会丢非枚举 `_verdict`），拼在 project 候选之后；不改检索、排序、过滤、存储或 schema。
>
> **四、判据。** 新增 `tools/probe-vocab.mjs` **26 条 ALL PASS**：纯函数、keywords 多种形态、active/stale/archived、hidden、项目/层/状态收窄、`as_of` 不荐词、假 flow 真出口与空库。`verify.mjs` 的 `NO_ROOT` 已登记，全量 **124 支 / 6,278 条可执行断言 ALL PASS**。改动前的文件与同步前两棵树备份在 `D:\备份\20261206-1435-vocab-suggest`。

> **0.51.9 修复** · 项目名写错时，回执直接给出库里最接近的真实项目名
>
> **一、病在 0.51.8 只说了「可能写错」，没说正确名字是什么。** 带 `project` 过滤零命中时，回执已经会区分「库里有记忆但被过滤掉」和「真空库」，也会提醒项目名可能写错；但用户接下来仍要再开一次 `memory_project(project="*")` 翻项目索引，或者凭记忆改一个名字。多一步就会有人跳过，直接新建一个同义项目，把本来该合并的记忆拆成两堆。
>
> **二、修法：只在过滤后零命中时读一次项目索引，列最多 5 个真实候选。** `lib/macro/projects.js` 新增 `projectSearchMissText(query, index, limit)`：用 `splitProjectNames` 拆逗号多值，跳过 `全局` / `*`；精确名字已经在库里时返回空串，避免把 `status` / `days` 过滤太窄误读成项目名写错；对缺失的名字调用已有的 `suggestProjects`，按分数、条数、名字长度与中文字典序排序，输出「这次 project=「过期探」在库里没有精确对上。最接近的项目名是：①「过期探针」3 条」。`lib/macro/defs/search.js` 新增 `projectMissTextOf`，只读引擎挂在非枚举属性上的 `_verdict`，判据是 `kind === 'emptyLib'` 且 `libraryCount > 0`；项目为空、`*` 或工作区为空时不提示。候选只算一次，拼在预算收紧与查询分解之后，避免这两步重查时覆盖正文。
>
> **三、判据。** `tools/probe-expiry.mjs` 新增 E9f–E9h：零命中时列出 `过期探针` 与 `3 条`、精确项目名不误报、没有近似项目时不硬编候选，**60 条 ALL PASS**（57 → 60）。变异 `M64` 把检索侧候选改成返回空串，被 E9f 抓住，**RED-OK**。全量 **123 支 / 6,252 条可执行断言 ALL PASS**。
>
> **四、影响面。** 只改 `project` 过滤零命中时的回执；不改过滤条件、检索排序、存储或 schema，没有新增运行时依赖。项目名精确存在、项目名为 `*` / 空、以及不带 project 的查询，结果与 0.51.8 逐位相同。改动前的 `projects.js`、`search.js`、`probe-expiry.mjs` 备份在 `D:\备份\20261206-1330-project-suggest`。

> **0.51.8 修复** · 过滤后零命中不再冒充「工作区没有记忆」
>
> **一、病在把「过滤后 0 条」和「库是空的」写成同一句话。** `memory_search({ project })` 的 project 是硬过滤，项目名写错、或条目属于别的项目，都可能一条不剩；但引擎的 `verdictOf` 只看 `docCount === 0`，直接判成 `emptyLib`，回执说「这个工作区还没有记忆（0 条）」。实测库里有 3 条记忆，换一个不存在的 project 查询仍报空库——读者会以为数据丢了，或者再写一条重复记忆。
>
> **二、修法：空结果时再数一次全库，把「有记忆但被过滤掉」和「真的空库」分开。** `vendor/meow-memory/lib/index.js` 的 `verdictOf` 接收 `libraryCount`；`searchTool` 只在 `docs.length === 0` 时用 `LEVELS.reduce((n, lv) => n + db.count(lv), 0)` 数全库，非空结果不付这次扫描。`emptyLibNote` 在 `libraryCount > 0` 时改说「库里有 N 条记忆，但这次带了过滤条件（project / status / days 等），过滤后一条都没剩下」，并点明 project 是硬过滤、项目名可能写错；真空库仍保留原文案。
>
> **三、判据。** `tools/probe-expiry.mjs` 新增 E9b–E9e：过滤说明、项目名写错提示、正常命中不提示、真空库不被误伤，**57 条 ALL PASS**（53 → 57）。变异 `M63` 把 `verdict.libraryCount > 0` 改成 `false`，被 E9b/E9c/E9e 抓住，**RED-OK**。全量 **123 支 / 6,249 条可执行断言 ALL PASS**。
>
> **四、影响面。** 只改零命中时的回执文案与一次仅在空结果发生的计数；不改检索、排序、过滤或存储，没有 schema 迁移，没有新增运行时依赖。带过滤且真有命中的查询、以及不带过滤的查询，结果与 0.51.7 逐位相同。

> **0.51.7 修复** · `docScope` 是单篇硬边界：带 query 时不再偷偷做星图扩散
>
> **一、病在两条路径各守一半边界。** `memory_search({ docScope })` 的本地候选已经被收成这一篇，但星图扩散只排除了 `as_of` 与显式 `expand:false`；带 query 且默认 `expand` 时，`nebula_recall` 仍会按问句召回篇外节点，再与本地命中融合。读者拿到的是「这一篇」的结果，里面却可能混进别的文档，属于回执与边界不一致。
>
> **二、修法：把 `docScope` 当成和 `as_of` 同级的硬边界。** `lib/macro/defs/search.js` 的 `wantExpand` 改为 `!asOfQuery && !docScopeOn && args.expand !== false`；`docScope` 且没有显式关扩散时，尾注补一句「只读这一篇，这次没做星图扩散；要看跨篇关联，去掉 docScope 再查」。同时把 `docScope` 加进 `LOCAL_ONLY_PARAMS`，graph / bridge / similar 模式会明确说它只在本地检索生效，不再沉默丢弃。
>
> **三、判据。** `tools/probe-doc.mjs` D8 新增宏层 mock：带 `docScope + query` 时 `nebula_recall` 调用数必须为 0，且正文带单篇提示；`verify.mjs` 的 EY 扩散约定同步为「`expand:false`、`as_of`、`docScope` 三者任一都关扩散」；`tools/criteria.mjs` 两处参数清单同步。全量 **123 支 / 6,245 条可执行断言 ALL PASS**。
>
> **四、影响面。** 只改 `memory_search` 的扩散边界与尾注，没有 schema 迁移、没有改存储、没有改本地检索打分；不带 `docScope` 的查询与 0.51.6 逐位相同。

> **0.51.6 修复** · 稠密没就绪时 `--union=dense` 直接失败；w=1.7 判负
>
> **一、病在「没就绪也算跑过」。** `--union=dense` 只做一次 `denseWarm`，状态不是 `ready` 时 `denseRank` 返回 null、并集候选为空，bench 却继续按纯 CE 出分；读的人会把这次基线当成「并集读数」。0.51.5 研究并集时就踩过一次 `state=off`，只是那次读数恰好有环境变量兜住。修法是 `UNION_STRICT` 默认开：`--union=dense` 且 `DENSE_STATE !== 'ready'` 时打印 `[union] 稠密未就绪…` 并以退出码 **3** 拒绝运行；要故意量回退行为必须显式写 `--union-strict=off`。产品路径仍按原设计静默退回纯 CE，这条只守评测工具。
>
> **二、接线与诊断。** bench 的 `rerankProvider` 调用补成与生产 `vendor/meow-memory/lib/index.js:11331` 同形的 `{ query, docs, hits, k: K, extra: unionIds.length }`：不显式给 `--rerank-cfg-pool` 时 provider 的池是 0（不截断），这两个参数不改读数；但实验者一旦把 `cfgPool` 钉在 40，少了 `extra` 就会把尾部并集裁掉。新增 `--ce-dump=<out.ndjson>` 落每题候选的词法分与 CE 分，供离线比较归一化/融合；provider 返回后逐条核对并集候选是否真的拿到 CE 分，缺一条就告警。
>
> **三、w=1.7 的配对全量：判负。** 同一份中文 LoCoMo 1,531 题、同一候选集合（`--union=dense --union-k=20`、`--rank-all=on --rpool=40`、hash `3e3d9aa70c59`），只改 `--rerank-weight`：w=1.3 **0.4912 / 0.6924 / 0.7551 / 0.8328 / 0.8805、MRR 0.6089、recall@20 0.8180**；w=1.7 **0.4905 / 0.6871 / 0.7544 / 0.8282 / 0.8766、MRR 0.6079、recall@20 0.8143**。Δ hit@1 −0.07pp、hit@5 −0.07pp、hit@20 −0.39pp、MRR −0.10pp；top1 逐题 +19/−20（精确 McNemar p=1.0000），五折 Δhit@1 +0.37/−0.43/+0.87/−1.70/+0.60pp。离线 CV 曾预测 +1pp，但它是 `lex + w*topLex*minmax(ce)` 的近似重建（w=1.3 只复现到 0.4820，实际 0.4912），偏差把最优点推高；**不采纳 1.7，默认保持 `rerankCjkWeight='1.3'`**，并把这组负结果写进 `docs/BENCH-ZH.md` §8.1 与 `docs/EVAL-CLAIMS.md`，避免以后反复试。
>
> **四、判据。** `probe-locomo-bench` 新增 C15/C15b（调用同时含 `k`/`extra`、有缺分告警）、C16（严格守卫存在）、C17（`MEOW_DENSE=0` 时真跑一次，必须以 3 退出且 stderr 含「稠密未就绪」），**41 条 ALL PASS**；变异 `M61`（丢掉 `extra`）与 `M62`（把 `exit 3` 改成 `exit 0`）均 **RED-OK**，分别被 C15 与 C16/C17 抓住。全量 **123 支 / 6,244 条可执行断言 ALL PASS**，`check-release` 通过。没有改检索/重排运行时代码，没有 schema 迁移，没有新增运行时依赖；产品默认行为与 0.51.5 逐位相同。

> **0.51.5 修复** · 中文 CE 不是判负项：判负的是「稠密 + CE 同开」
>
> **一、病在把两件事写成了一件。** README 从 0.25.x 起留着「中文 cross-encoder 是判负项、默认不叠」，依据是 200 题打包样本里「稠密 + CE」把 hit@20 从 0.9300 压到 0.8550。但那条曲线里 CE 是在稠密改过候选分之后才排的，两路打架；CE **单独**在中文上一直是正收益。结果是对外文档劝用户关掉一个默认开着、而且真的有效的精排层，属于口径错误，不是模型不行。
>
> **二、全量复测（未打包、1,531 题、k=20、w=1.3、rpool=40）。** 纯词法 **0.3605 / 0.8204 / 0.4879**；中文 CE 单独 **0.4886 / 0.8504 / 0.6000**（hit@1 **+12.81pp**）；CE + 稠密并集 20 **0.4912 / 0.8805 / 0.6089**、recall@20（any-gold）**0.8180**。并集相对同轮 CE 单独 hit@1 +0.26pp（不显著）、hit@3 +1.38pp、hit@5 +1.18pp、hit@10 +2.16pp、hit@20 **+3.01pp**、MRR +0.89pp、recall@20 **+3.31pp**（旧口径 +2.35pp）——增益在深度，不在榜首；union40 在前 100 题上略差，默认仍是 20。英文侧不动，避免把中文的候选池结论外推到英文。
>
> **三、bench 的默认值对齐产品。** `tools/bench-locomo.mjs` 的 `--union-k` 默认从 40 收回 **20**（产品 `RERANK_UNION_DEFAULT=20`）；0.41.0 实验时默认 40，但产品从没把 40 当默认，bench 不显式给参数就会量到另一个口径。另加一条显式警告：`--union=dense` 没配 `--rank-all=on` 时，第一遍只取 k 条、词法池被 k 截断，读数会偏小；要量产品口径必须 `--rank-all=on --rpool=40`。
>
> **四、文档与判据。** README 的 LoCoMo 表拆成「未打包」与「pack=anchor 打包」两组，不再把打包的 0.5069/0.5696 与未打包的 0.3605/0.4886 混在一列；FAQ 改口为「CE 单独正收益，稠密 + CE 同开才是负项」，并补一句 `DSH_RERANK_CJK=1` 会让中文强制走英文 CE 的脚注。`docs/EVAL-CLAIMS.md` 新增 0.51.5 全量行与同池纯 CE 对照。没有改检索/重排代码，没有 schema 迁移，没有改普通检索打分路径；产品默认行为与 0.51.4 逐位相同，改的是评测工具和对外口径。
>
> **五、自检。** 全量 **123 支 / 6,244 条可执行断言 ALL PASS**，`doctor` 全绿；`check-release` 通过。没有新增运行时依赖。


>
> **一、病在「一刀切」：有过滤就整条关掉扩散。** 0.50.1 发现默认星图扩散会把别的项目混进「只看这个项目」的查询，于是当时的修法是 `localFilters.length > 0` 就直接不做扩散。边界守住了，代价是项目内跨会话的关联也一起被砍：同一个项目里 A 会话写的条目与 B 会话写的条目明明连在星图上，只因查询带了 `project` 就再也走不过去，命中率反而比不过滤更低。
>
> **二、做法：先扩散，再逐节点回本地库核对。** 新增 `lib/macro/graphfilter.js`：星图节点只带 id，`readGraphRows` 按 `level + id` 回本地库取 `project / status / created_at`，取不到行就计入 `missing` 并排除；`filterGraphNodes` 再按 `project / level / status / days` 逐条筛。项目可见性与引擎的 `projectCovers` 同一口径：空归属、「全局」/`global` 对所有项目可见，多值项目按逗号拆分、命中任一即可。`status=all` 不筛状态，`days` 走与本地检索同一个时间窗。
>
> **三、两种降级都说清楚。** 星图没接上或图是空的，仍只给本地结果，但尾注要说明「过滤已在本地结果上生效」，不再冒充「星图没有相关记忆」。库核对不了（没有工作区、SQLite 打不开）时退回只给本地结果，并明确说这一路没有核对，绝不把未过滤的星图原文贴回来。本地零命中时，过滤后的星图节点仍可单独成榜，并写明「本地这次没有命中」。
>
> **四、判据。** 新增 `tools/probe-graphfilter.mjs` **9 条**（G1–G9）：同项目 + 全局 + 多值项目保留，别的项目 / stale / 超天数 / 查不到行全排除；本地零命中仍能出星图榜；`status=all` 不筛；纯函数对空归属与多值项目的可见性。`probe-core` 的 C14 改为断言「星图缺席时过滤只在本地生效」，不再把整条扩散当成必须关闭。全量 **123 支 / 6,244 条可执行断言 ALL PASS**，`doctor` 全绿。没有 schema 迁移、没有新增存储列、没有改普通检索的打分路径。
>
> **五、顺带修掉一个 Windows 自检抖动。** `probe-sea` 连跑时，刚注入完的 88MB 产物偶尔会被系统扫描短暂占用，`build-sea` 里的 `--version` 第一次非零退出，S2 就判红，而产物随后又能正常跑。现在 `--version` 最多重试三次（250 / 500 / 750ms），三次都失败才判红；S2 失败时探针还会把具体没过的 note 名字印出来，不再只报一句「4.98 MB 包」。这是自检的容错，不是放宽构建判据。

> **0.51.3 里程碑** · 长文能按「一篇文档」读，不再只是一堆散条
>
> **一、问题不是长文塞不进库，是塞进去以后没有「篇」的概念。** 用户贴会议记录、论文或需求稿时，`memory_remember` 只能一条条写；检索时也只能一条条捞。问「这篇讲了什么」，回执里是散落各处的单条，跨条关系要读者自己拼。条目本身没错，错在缺少一条稳定的文档边界。
>
> **二、写入侧：`docId` 是分组键，`docTitle` 只是显示名。** 七层表新增 `doc_id` / `doc_title` 两列与 `(doc_id, created_at)` 索引，`memory_remember` 原样透传；同一 `docId` 的多条在写入回执里印出「文档：标题（id）」。逐字重复走合并路径时，旧条目也会挂到这次给的文档上；只给 `docTitle`、不给 `docId` 时明确提醒「单独的标题没有分组键，不生效」，不伪造归属。老库打开时幂等补列，旧正文与旧字段一个不动。
>
> **三、检索侧：`docScope` 是「整篇」而不是「加一个过滤」。** 可以按 id 或标题取（大小写不敏感）；不带 `query` 按写入时间列整篇，带 `query` 只在篇内按相关度排，篇外记忆不混进来。整篇不受 `k` / `min_rel` / `band_keep` / `dedupe` 裁剪，只有 50 条硬上限；缺失文档会说「没有找到这篇」，不会冒充「全库没有相关记忆」。词法打分为 0 的同篇条目也会补回榜尾——否则英文标题配中文正文时，整篇会被 `rankScoped` 的正分门槛吃成 0 条。`query` 不再必填，`docScope` 单独给即可。
>
> **四、项目侧：`memory_project({group:"docs"})` 先看有哪些篇。** 按 `doc_id` 聚合，列出标题、id、条数、最近日期与前两条摘要，余下条数说清楚；每篇给 `memory_search({docScope})` 的出口，`limit` 限制篇数，`budget=0` 仍看全量。项目明细的原有分组一个都没改。
>
> **五、判据。** 新增 `tools/probe-doc.mjs` **33 条**（D1–D10）：两列与索引、写入与合并、只给标题的提醒、按 id / 中文标题 / 英文标题大小写取整篇、`k/min_rel/band_keep/dedupe` 不裁剪、篇内排序、缺失文档、插件层透传、项目文档视图、老库补列。`probe-docid` 的生产入口锚点补认 `stableDocsOf(scopedRows)`；`verify` **6,235 条可执行断言 ALL PASS**。`schema` 新增 `docScope` / `docId` / `docTitle` / `docs` 视图后，压缩旧描述把宿主投影守在 **15,976 B**（0.51.2 为 15,996 B，仍 < 16,000 B），引擎侧为 **28,644 B**；`probe-toolsize` 的三条预算同步为 28,900 / 10,400 / 156,500，实测 28,644 / 10,298 / 154,910。`doctor` 在真机树与装机树同步后 **ALL PASS**：两棵树都报 0.51.3，「假现场②」从「入口 0.51.2 / 检索引擎 0.51.3」回到「读写同版 0.51.3」；vendor 指纹为 `44 文件 / 2,489,168 B / ef09eb46f812f98a`。没有 schema 迁移脚本、没有模型调用、没有改普通检索的打分路径。

> **0.51.2 修复** · 取代判据先看主体与事件，不再把不同对象的同类数字当成旧结论
>
> **一、病在「同类硬事实」被当成了「同一件事」。** 自动取代的判据是版本号、日期、状态词、数值、路径五类硬事实：只要两段话都出现版本号，或都出现同一单位的数字，就可能被判成「它写 A、你写 B」。但 `插件版本 0.4.1` 与 `宿主版本 0.3.2` 都带版本号，`macOS 上 27 支` 与 `Linux 上 26 支` 都带数字，它们说的是不同对象；判成冲突会把本来可以并存的结论标成 stale。长期库里最贵的错误不是漏掉一次取代，是把另一件事的现状误杀。
>
> **二、做法：在硬事实后面加两道只收窄、不扩大的闸门。** `lib/macro/supersede.js` 先从第一处硬事实往前抽主体：剥掉「当前 / 版本 / 日期 / 发布」这类没有区分度的前后缀，保留「插件 / 宿主 / macOS / Linux / 项目 A」这样的中心词；两边都抽得出主体时才比较，中心词不同就判「不是同一主体」，直接不报。再抽事件词（发布 / 回滚 / 上线 / 升级 / 修复 / 迁移等），两边都有事件且没有交集时判「不是同一事件」。任一边抽不出主体或事件就放行——**不知道不等于不同**，不能拿缺失当反证。
>
> **三、边界。** 这两道闸门只影响 `autoSupersede` 的建议与 apply，不改变五类硬事实本身的判据，也不改变 `memory_update(status:'stale')` 的写入契约；没有 schema 迁移、没有新增存储列、没有新增模型调用。主体抽取是纯规则，`DSH 插件` 与 `DSH 宿主` 共享 `DSH` 但中心词不同，仍会被拦住；`当前 0.4.1` 这种没有主体的句子仍照旧报版本冲突。
>
> **四、判据。** `tools/probe-supersede.mjs` 从 20 条扩到 **29 条**：S21–S29 用「同主体该报 / 不同主体不报 / 一边没主体仍报」三向对照钉住版本、数字、日期、事件四组；原有 S1–S20 全绿。全量 **121 支 / 6,202 条可执行断言 ALL PASS**，`doctor` 全绿。

> **0.51.1 修复** · 星图示例回到真实层级，引导不再压住面板
>
> **一、示例库用了三个不存在的层级。** 星图的离线示例把 `todo` / `quotes` / `decision` 直接写成 `level`，而真实库只有 `soul` / `user` / `project` / `fact` / `lesson` / `topic` / `rules`；待办、原话、决策都是 `project` 层加 `subcategory`。生产代码按真实契约过滤，于是示例里的项目卡片“下一步”和项目画像的“待办 / 已实现”永远为空，看起来像功能没接上。现在 `lib/host/demo.js` 在 `mem()` 入口把这三个短名折回 `project`，并写入对应的 `subcategory`，示例仍好写，读出来的形状与真实库一致；生产过滤没有放宽。
>
> **二、新手引导原本是模态的层级，实际只是浮动提示。** `#onboard` 的 `z-index` 是 48，高于搜索命中（30）和卡片 / 看板 / 项目画像（42–44），第一次打开时会把用户正要点的面板整块盖住；设置页里“重看引导”后也会一直留在底部。现在把它降到 28，并在打开项目卡片、看板、项目画像、命令面板、证据链以及开始输入搜索时调用 `retireOnboard()` 主动收掉，避免引导和当前操作抢同一块位置。
>
> **三、英文窄屏顶栏会把右侧按钮裁出视口。** 900×700 下英文标签比中文长，统计和十个按钮横向溢出，最右边的帮助、语言、主题、导出既看不见也点不到。样式按 1100 / 900 / 860 / 820 / 680px 逐级收口：先隐藏统计，再缩按钮间距，最后隐藏英文品牌；900px 下顶栏 `scrollWidth` 回到 900，所有按钮的右边界都在视口内。项目画像新增的英文键也一并补齐，`decisions`、`structure` 这类原值不再直接漏到界面上，统一走 `SUB_LABEL` 显示为 decision / structure / 待办等可读标签。
>
> **四、判据。** `tools/probe-nebula.mjs` 从 51 条扩到 **57 条**：示例只使用真实层级、三个短名都归一成 `project` 子类、引导层级低于搜索与面板、打开面板 / 输入搜索会收引导、项目画像走 `SUB_LABEL`、英文窄屏顶栏规则。全量 **121 支 / 6,193 条可执行断言 ALL PASS**，`doctor` 全绿。改动只在示例数据与 Web 展示层，没有 schema 迁移、没有新增存储列、没有改写入路径；真实库的项目画像与项目卡片仍按原来的 `project` + `subcategory` 契约读取。

> **0.51.0 里程碑** · 项目画像：先看统筹，再看明细
>
> **一、问题不是「项目没有记忆」，是读者要自己拼。** `memory_project` 过去只按 overview / structure / decisions / quotes / ops / todo 铺目录或全文：条目越多，第一次打开项目越像翻账本，得自己从几十行里判断「这个项目做什么、做到哪、版本怎么走、还剩什么」。项目名、层级和子类都没有错，错在入口没有一份**先看全局**的统筹视图。
>
> **二、做法：顶部现算一份只读画像，不写库、不调模型。** `memory_project` 默认在分组明细前加六段：`定位` 取最新 `overview`；`最近` 优先 `ops`、再 `decisions`；`已实现` 取 `structure` + `decisions` 的最近几条；`版本线` 只认标题、正文开头或「发布 / 发版 / 版本 / 里程碑 / 升级 / 修复 / release / bump」之后的版本号，`§4.0.3` 这类章节号和「包版本仍 0.49.5」这类状态句不算；`待办` 只列 active 并报已完结数；`体检` 给 active 总数、分组计数和最近更新日。每行带最短唯一 id，可直接 `memory_read`；没有某一类就直说「还没记」，不编项目简介。画像与明细共用同一份 `rowsOf()`，`hidden` 过滤只做一次，别人的 private 不会从画像侧门漏出。
>
> **三、预算与回退。** 画像默认最多 **1,200 字**；预算紧时先压每行到 40 字、每类留 2 条，预算宽时留 64 字、3 条实现和 4 个版本。`memory_project` 先给画像留预算，剩下的才给明细；剩下的不足 160 字时只给画像并明说「明细被预算收掉」，不把半条 id 或半句正文卖成结论。`profile:false` 逐字回到 0.50.0 的纯全景；指定 `group` 时只给该组、不显示画像；`budget=0` 仍是无上限的旧全量出口。
>
> **四、判据。** `tools/probe-project.mjs` 51 → **72 条**：新增 overview / ops / 版本线 fixture，P19 画像六段与 id、P20 `profile:false` 逐字节回退、P21 hidden 不进画像或明细、P22 小预算保留画像并明说收掉明细。全量 **121 支 / 6,187 条可执行断言 ALL PASS**，`doctor` 全绿；常驻手册仍 **1,277 字符**（余量 120），工具 schema **27,254 B** 未变。本版同时包含 0.50.1 的 CLI 搜索同参与本地过滤修复。
>
> **五、边界。** 画像不新增存储列、不迁移 schema、不写回主库，也不替代全文：它是 `memory_project` 每次调用时的确定性视图，条目本身写错了画像也会跟着错；需要逐字引用、核对边界或看完整论证时仍用 `memory_read`。画像不是「第二份记忆」，dream 不应把它当成新事实再封存。
>
> **六、星图联动：从项目名直接打开同一张画像。** 星图侧新增只读 `GET /project`，按项目名从当前 active 节点现算同一套六段（定位 / 最近 / 已实现 / 版本线 / 待办 / 体检），不写库、不调模型；`定位` 没有 `overview` 时最多退到最新一条 `project` 层记录，不拿 `fact/todo` 冒充项目定位。左侧筛选的「项目画像」入口、项目卡片里的项目标签、记忆详情里的项目标签都能打开这张抽屉；每条记录和版本 chip 点一下回到原来的星，抽屉可用右上角或 Esc 收起。离线快照没有这条接口时明确说“接上引擎后再点”，不伪造空画像。`tools/probe-nebula.mjs` 现有 51 条仍 ALL PASS，`verify.mjs` 全量 6,187 条不回归；界面接线只读取已有图，不新增断言与存储。

> **0.50.1 修复（并入 0.51.0）** · CLI 搜索与工具面同参，本地过滤不再被星图扩散绕过
>
> **一、CLI 的 search 只认得三个参数。** `macro-memory search` 过去只透传 `query`、`budget`、`k`；`--project`、`--mode`、`--as-of` 等只能在 `memory_*` 工具里用。脚本和 CI 想按项目、按层级或按时间点查，只能自己改 JSON 调用。现在 CLI 接受 `--mode`、`--id`、`--project`、`--level`、`--status`、`--days`、`--as-of`、`--context`、`--pack`、`--limit`、`--hops`、`--expand/--no-expand`、`--min-rel`、`--content-max`、`--band-keep`、`--dedupe`、`--rrf`、`--private-boost`、`--explain`；数字参数非法直接退出 1，布尔参数支持 `--pack` / `--pack=false` / `--no-pack` 三种写法。
>
> **二、过滤条件被星图扩散绕过。** `memory_search` 的 `project / level / status / days` 只存在于本地库；默认 `expand` 仍调用 `nebula_recall`，而星图调用不认这些字段，融合后会把别的项目、别的层级的结果混进回执。现在只要带这四个过滤条件，就不再请求星图扩散，并在末尾说明“只在本地库有字段”；`content_max / context / explain` 不是过滤条件，不阻止扩散。显式 `expand:false` 保持原行为，不加提示。
>
> **三、判据。** `tools/probe-core.mjs` 新增 C14 两条：临时工作区写两个同名关键词、不同项目的条目；`search --project` 只返回目标项目且有过滤尾注；`search --mode similar --id` 能按 id 找相似。`probe-core` 31 → 33 条。全量 **121 支 / 6,187 条可执行断言 ALL PASS**，`doctor` 全绿；`probe-recall`、`probe-fusion`、`probe-band`、`probe-picks`、`probe-context` 7 支相关探针 1,087 条不回归。
>
> **四、边界。** 只改读取路径，没有新存储列、没有 schema 迁移、没有改写入；过滤时不扩散是“少召回”而不是“错召回”，要去掉过滤再搜一次。CLI 帮助与 README 已同步；仓库同时补齐 11 份维护文档（架构、开发、测试、发版、运维、安全、贡献、接管、决策、术语）。

> **0.50.0 里程碑** · 长条目先给摘要，全文仍留给 memory_read
>
> **一、问题不是「没存下」，是读回执太贵。** `memory_search` 默认按 `content_max: 300` 截断，长条目最关键的结论句经常落在 300 字之后；模型只看到前半段，要么误判，要么再花一次 `memory_read`。但把默认值整体抬高会把每条命中都变贵，检索回执不该按全文计价。
>
> **二、做法：读时摘要，不动存储。** 超过 400 字、且 `content_max >= 100` 的命中，在出口用 `indexOneLine` 压成 60–84 字：保留首句、与问句最相关的句子和带数字/结论的硬信息；回执标 `abstracted: true`，不再标 `truncated`。全文仍由 `memory_read` 原样给出。配置面新增 `abstract`（默认开），工具参数 `abstract: false` 可单次回到旧的按 `content_max` 截断；`memory_find_similar` 不走这条出口。没有新存储列、没有 schema 迁移、没有改写入路径。
>
> **三、判据与读数。** 新增 `tools/probe-abstract.mjs` 10 条：摘要长度 ≤100、`abstracted=true`、不标 `truncated`、`memory_read` 能读到 531 字全文与尾部标记、`abstract:false` 回 300 字截断、17 字短条目逐字不变、`content_max:0` 给全文。全量 **121 支 / 6,164 条可执行断言 ALL PASS**；工具 schema 引擎侧 **27,254 B**、宿主投影 **15,996 B**，仍在预算内。
>
> **四、边界与回退。** 摘要是有损的读时视图，不替代全文；需要逐字引用、核对边界或看完整论证时用 `memory_read`。关掉 `abstract` 或传 `abstract:false`，回执逐位回到 0.49.5 的截断行为；摘要失败时也自动回退到原截断，不会让条目消失。

> **0.49.5 里程碑** · 问「最早那版」时，最旧的条目不再被新近度压下去
>
> **一、时间锚只朝一个方向。** `timeAnchor` 认的是问句里的版本号与日期，`recencyWeight` 则固定按年龄折扣；问「最早 / 第一次 / 当初 / 去年」时，用户要的是旧条目，排序却仍把新的往前推。计划侦察里 early 档 hit@1 0.7268、late 档 0.7672，差的 4pt 就是方向反了。
>
> **二、做法：问句反向，候选按年龄。** 新增 `EARLY_ANCHOR_RE`，只认明确词（最早 / 第一次 / 最初 / 当初 / 起初 / 一开始 / 之前那个 / 之前那版 / 去年 / 当年，及英文 earliest / first time / initially / originally / at first / back then / the first），不猜「上次」这类歧义词。命中后 `earlyAgeFractions` 在候选池内按 `created_at ?? updated_at ?? last_accessed_at` 归一化，最老 = 1、最新 = 0；只在 `raw >= impBandMax`（同档）时给 `1 + 0.25 * age`，弱证据不奖；`stW` 与时间锚一样不折 stale。`search` 与 `keywordHitScore` 同口径，检索与注入不会各排一套。`earlyAnchor: false` 关闭，`explain.earlyAnchor` 可审计。
>
> **三、判据与读数。** `tools/probe-gold.mjs` 的 G18b 不新增 `check()`，断言总数保持 6,154；开关两端：开启 `early-old > early-mid > early-new`，关闭 `early-new > early-mid > early-old`；普通问句 0/53 漂移；45 池关掉后 hit@1 0.977 < 开启 1.000；所有开启命中 `statusWeight === 1`。全量 **120 支 / 6,154 条可执行断言 ALL PASS**，`doctor` ALL PASS。
>
> **四、边界。** 只改排序，不改正文、不改状态、不迁移 schema；「最近 / 刚才 / 上次」仍按新近优先；只有同档候选才按年龄加成，不会把不相关的老条目硬翻上来。
>
> **0.49.4 修复** · 项目索引不再把已完结条目混进「条数」
>
> **一、同一个项目，索引 48 条、点进去 45 条。** 0.49.2 的 `projectIndex` 只跳过 `archived`，把 `stale` 也算进 `count`；`memory_project` 的项目全景只展示 `active`。真实库里 `dsh-macro-memory` 是 999 条 active + 60 条 stale，索引写 1,059，全景只列 999；`宏记忆插件` 是 45 + 3，索引 48、全景 45。两个数字都没错，但用户会以为索引或全景少读了一层。
>
> **二、做法：索引保留总数，另给 active / stale 分桶。** `projectIndex` 返回 `count`（未归档总数）以及 `active` / `stale` / `other`；`projectIndexText` 抬头写 `active X / stale Y`，每行只在确有 stale 或其它状态时才写分桶，没有 stale 的项目不硬塞 `stale 0`。`memory_project({project:"*"})` 与 CLI `project "*"` 共用这条渲染，读侧仍然只读：不建库、不改库、不合并别名。
>
> **三、判据。** `tools/probe-project.mjs` 新增 P18 四条：索引对探针项目给出 `active 8 / stale 1`、行内写出分桶、只有 active 的项目不出现 `stale 0`、抬头说明状态口径；`probe-project` 47 → 51 条。全量 **120 支 / 6,154 条可执行断言 ALL PASS**。没有 schema 变更，没有数据库迁移，没有新增写路径。
>
> **四、边界。** 这仍然不是「自动合并项目名」。索引只把 active 与 stale 分开报，怎么归并、要不要改某条记忆的 `project` 仍由用户用 `memory_update` 决定；`memory_admin` 的 `PANEL_SUMMARY` 仍是 199/200，没有为本轮硬塞新面板。
>
> **0.49.3 里程碑** · 写入口先提醒近义项目名，CLI 也能看见项目索引
>
> **一、0.49.2 只解决了「查不到以后怎么办」，没解决「新别名还在长出来」。** 读侧 `memory_project` 已经会列项目索引、名字对不上时给候选，但 `memory_remember` 仍然把传入的 `project` 原样落库；调用方看不到「库里已经有 45 条叫『宏记忆插件』」，转头又写了一个「DSH 宏记忆插件」，第 31 个项目名就是这么来的。
>
> **二、做法：写成功之后扫一眼只读索引，只加一行提示。** `projectAliasNote` 复用 0.49.2 的 `projectIndex` / `canonicalProjectName` / `suggestProjects`：原样名已存在不提示；`全局` 不提示；归一化后同名（`dsh-macro-memory` / `macro-memory` / `宏记忆`）一定提示，前缀/包含候选则要至少 2 条才提示，避免一次性短名啰嗦。提示只说「这次仍按原名存了、没有自动合并、要并到旧名字用 memory_update」，**不改 caller 的 project、不合并、不删除、不建库**；项目名含逗号时逐个检查，最多列 2 行。
>
> **三、CLI 门面补齐。** `macro-memory project <项目名|*>`、帮助里的子命令行和用法行都写明 `*` 是项目索引；此前 `project "*"` 能跑，但 `--help` 只写 `<项目名>`，等于能力藏起来了。
>
> **四、判据。** `tools/probe-project.mjs` 新增 P17 四条：写入侧会提示近义名、caller 的 project 不被改写、提示只给并名办法不自动合并、精确名不再提示；`tools/probe-core.mjs` 新增 C7 一条，钉住 `--help` 里的 `project <项目名|*>`。全量 **120 支 / 6,150 条可执行断言 ALL PASS**。没有 schema 变更，没有数据库迁移，没有新增写路径。
>
> **0.49.2 里程碑** · 项目名先看索引，查不到时给最接近的候选
>
> **一、问题不是「项目全景不好用」，是名字先对不上。** `memory_project` 只按写入时的项目名精确匹配；库里同时存在「宏记忆」「宏记忆插件」「macro-memory」「dsh-macro-memory」这类近义写法时，查一个名字只会得到「这个名字在库里一条都对不上」。模型很容易把这句读成「这个项目没有记忆」，转头又新建一个同义项目，项目越拆越散。
>
> **二、做法：加一个只读项目索引，不碰主库。** `memory_project({project:"*"})` 或空串不再调用引擎，直接扫 `project` / `fact` / `lesson` / `rules` / `topic` 五层，按逗号拆项目名，跳过 `archived` 与当前 agent 不可见的 hidden 条目，聚合成「项目名 · 条数 · 层分布 · 最近更新时间」。一条记忆挂多个项目会在多个名字下各计一次；索引只读，不建库、不改库、不合并别名。
>
> **三、查不到时只追加候选，不替用户切项目。** 原有回执仍逐字保留；当 `projectAnswerKind(full)` 是 `nameNotFound` 时，才在该回执后追加最接近的项目名与条数（精确 / 前缀 / 包含 / 中英近义归一化），并提示「项目名要按原样写，别新建同义项目；传 project="*" 看全部」。没有候选、其它层还有、真没有这三种空回答的行为不变。
>
> **四、判据。** `tools/probe-project.mjs` 从 29 条扩到 43 条：新增索引聚合、archived / hidden 过滤、中英近义名归一化、`project="*"` 完全不调用引擎、`nameNotFound` 追加候选且不覆盖原回执；全量 **120 支 / 6,145 条断言 ALL PASS**。
>
> **五、边界。** 这轮没有加 `memory_admin` 的 projects 面板：`PANEL_SUMMARY` 已经 199 字符，贴着 200 的上限，硬塞会把工具说明推红。也没有自动合并、改写或删除任何项目名；索引只帮助发现，怎么归并仍由写入者决定。

> **0.49.1 修复** · 同代码补发：npm 延迟发布后的版本对齐
>
> **一、0.49.0 的 npm 发布比 Release 晚到。** 首次 `npm publish` 返回 stage 处理中，短时间内 `npm view` 与 `npm stage list` 都看不到 0.49.0；同一版本重试得到 `409 Cannot publish over previously staged version "0.49.0"`。几分钟后 registry 完成处理，0.49.0 于 08:42Z 公开。问题不在代码，在发布传播的时序。
>
> **二、做法：用 0.49.1 把版本链重新对齐。** 0.49.1 与 0.49.0 的源码、探针、二进制构建参数完全相同；只升级七个版本锚点、重打四平台二进制与两个 npm 包，避免 npm latest 与 tag/Release 停在两个版本上。0.49.0 的 tag/Release/npm 保留作历史，最新安装以 0.49.1 为准。
>
> **三、判据。** `tools/probe-expiry.mjs` 53 条与全量 **120 支 / 6,131 条**继续 ALL PASS；`bump-version --check`、`check-market`、`check-release` 在 0.49.1 产物齐备后全绿。

> **0.49.0 里程碑** · 新鲜度过期：到期只提醒、只压后，不删记忆
>
> **一、问题不是「少一个字段」，是时间维度整条链路没有落点。** 主库只有 `active` / `stale` / `archived` 三种状态，没有「这条写到什么时候为止」；「月底前交报表」过了月底仍按原权重参与检索，模型读到的还是现状。硬删或自动归档都不合适：过期不等于错，历史账还要能查。
>
> **二、做法：旁表记到期，主库和 vendor 一个字段都不改。** 新增 `lib/macro/expiry.js` 与 `memory_expiry(memory_id, expires_at, hint, source, saved_at)`：写入 `memory_remember` / `memory_update` 时接受 `expires_hint`，显式日期优先；没有显式值时只从「截止 / 到期 / 前完成 / deadline / by」这类明确截止语义推断，普通历史日期（「0.48.0 在 2026-12-05 发布」）不会被当成到期日。`none` 清除。旁表按短 id 前缀读取，歧义与不存在分开报，读不到库不抛栈。
>
> **三、读侧说清「何时到期 / 过期几天」，检索只压后。** `memory_read` 在元数据尾部加一行 `⏳ 这条写着 YYYY-MM-DD 到期（还有 N 天，仅提醒）`，过期则说「已过期 N 天，仅提醒，未删除」；`memory_search` 在结果尾部点名最多三条过期命中，说明它们仍在结果里、只是排到后面；融合排序把过期行放到未过期行之后，再按原 RRF 名次排，不删除、不改 `status`、不谎报「查不到」。
>
> **四、独立开关与边界。** 设置页新增 `expiry`（默认开）；关掉后不读旁表、不写旁表、不加尾注，回执逐字退回 0.48 的行为。到期是提醒不是权限，也不是自动清理：库文件仍可被直接读取，过期条仍可 `memory_read` 到全文；真正作废仍走 `status=archived`。
>
> **五、判据。** 新增 `tools/probe-expiry.mjs` 53 条：纯解析与推断正负例、提示文本、旁表读写/短 id/歧义/清除、端到端写入→读取→检索→更新→只改 project 不抹到期、融合排序。全量 **120 支 / 6,131 条断言 ALL PASS**；工具 schema 宿主投影后 15,999 B，仍在 16,000 B 上限内。

> **0.48.0 修复** · 常驻注入与整理账也不再带出别人的 private
>
> **一、0.47.0 还剩两条不经过工具入口的读路径。** `preStepInject` 拿到的是宿主给的 `agent`，不是工具调用的 `exec`，所以 `exec.visibility` 在这里根本不存在；首轮快照、每轮命中注入、压缩后的项目段/本会话写入段三条路都直接读库拼文本。`memory_dream` 另一头读的是 `dream_log`：行里没有 owner/scope，只有摘要、备注和 `changes` JSON，配对明细里还存着两条记忆的短 id。0.47.0 的 hidden 闸装在工具出口，这两条路一条都没经过它——别人的 private 正文可以从常驻注入整段搬进当前 agent 的上下文，也可以用短 id 出现在整理面板里。
>
> **二、做法：在引擎里留一个「按 agent 算 hidden」的注入口，三条注入路径共用。** `vendor/meow-memory/lib/index.js` 新增 `setInjectionHiddenProvider(fn)` / `injectionHiddenOf(agent)`；`preStepInject` 每次先 `registerLiveAgent(agent)`，再按当前 agent 算一次 hidden，重放、首轮快照、命中注入都带着同一份账走。`buildInjectionBody` 对 `soul` / `user` / 全局 `rules` 逐条过滤，项目名也改成从可见条目重新聚合（有 hidden 时不再走 `listProjectNames()`）；`buildHitInjection` 在候选阶段就剔掉 private，不让它占 topK 或 `seen`；`buildWrittenSection` 跳过 hidden id。`lib/index.js` 在 `mountEngine` 前注册 provider：`visibilityFor({ agent }, meowDirReader)?.visibility?.hidden ?? null`——认不出 agent 或库读不出来时返回 `null`，注入按旧行为放行；可见性只做减法，不能因为一次读库失败把记忆变成全看不见。
>
> **三、dream 账本按行过滤，读口口径一起对齐。** `dreamHiddenSql()` 用 `instr(summary, ?)` / `instr(note, ?)` 加 `json_tree` 扫 `changes` 里的短 id，`dreamRowHidden()` 给单行做同样的前缀判断。`recentDreamsPage` / `dreamCountOf` / `dreamProjects` / `dreamRankOf` 都多一个 `hidden` 参数：分页、总数、项目分布、第几近全部按可见行算，不会出现「列表少了但总数没少」或「编号跳号」。模块级 `readDreamLedger` / `readDreamProjects` / `readDreamRecord` / `readDreamRecordByRef` / `readDreamRecords` 逐层透传；按引用撞上 private 行时返回 `missing: "hidden"`，面板直说「这条是别人的 private，不展开」，不伪装成「账本里没有」。`lib/macro/dreamledger.js` 的 `readDreamPanel` 把 hidden 传给所有分支，项目分布、配对块、第几近/引用两条展开路和 `allTotal` 用同一把尺子；`memory_admin({action:"dream"})` 从 `exec.visibility.hidden` 取账。
>
> **四、判据。** `tools/probe-share.mjs` 新增 S30–S35 六条：首轮快照（private 人格条不出现、自己仍看得到）、命中注入（private 不进候选、可见条照常）、压缩重放（项目段和本会话写入段都不带 private）、dream 列表/分页/两种展开（引用 private 行明确 `hidden`）、`memory_admin dream` 的真实入口、以及 provider 的源码接线。修改前 S30–S35 全红（首跑 42 PASS / 6 FAIL），夹具改为 `db.insert` 显式 id 后逐条转绿，最终 **48 PASS / 0 FAIL**。`verify.mjs` 里 18 条按旧签名写的 dream 源码断言同步到含 `hidden` 的新签名；全量 **119 支 / 6,078 条断言 ALL PASS**。`tools/probe-core.mjs` 30/30、`tools/probe-fusion.mjs` ALL PASS。
>
> **五、边界。** 这仍不是权限系统：hidden 来自宿主/工作区的归属账本，认不出 agent 时注入按旧行为放行；`nebula_stats` 的全图节点/连接/工作区/会话总数仍是整图口径（含 private），回执已写明。过滤只保证「不主动带出」，不承诺防住能直接读 SQLite 文件的进程。

> **0.47.0 修复** · DSH 桌面端第一次真正接上 private 归属
>
> **一、问题不是又一个出口，是整条链路在桌面端不存在。** 0.45.0 和 0.46.0 把 `memory_project`、`why`、星图七个出口都装上了 hidden 闸，但它们都假设 `exec.visibility` 已经由 core 的 `makeExec` 算好。DSH 插件入口 `lib/index.js` 是直接 `ctx.tools.register`，从来不经过 `lib/core/engine.js`；桌面端每次工具调用的第二个参数里根本没有 `exec.visibility`。于是 0.45/0.46 的过滤在 DSH 里一次都没生效。更底层的一半是写入：DSH 的 `memory_remember` 也没有走 core 的 `recordOwnership`，`mem_owner` 表里没有新条目的 owner/scope。实测本机库的 `mem_owner` 是空的，`scope: "private"` 在桌面端等于没写。
>
> **二、做法：在 DSH 的工具入口补一层，读写两侧都补。** 新增 `lib/macro/visibility.js`：`visibilityFor(exec)` 从 `exec.agent.id` 与 `exec.agent.session.header.cwd` 认出“谁、在哪个工作区”，用 `Meow.memoryDbPath` + `Meow.getDb` 打开同一个库，`createOwnerStore` 读 `mem_owner`，`buildVisibility` 算出 `{self, hidden, scopes}`；已经有 `exec.visibility` 的 CLI/MCP 只做并集，不覆盖。`withVisibility(def)` 只换 `execute` 的第二个参数，不碰 args、返回值或渲染。`lib/macro/tools.js` 用它包住 8 个统一工具和兼容别名，`lib/index.js` 把 `meowDirReader` 传给别名。写侧在 `memory_remember` 拿到完整 id 后调 `recordOwnerFor`，把 owner、scope、visibility 落进 `mem_owner`；`memory_update` 成功后只调 `touchOwnerFor` 换 `last_editor`，不动 owner/scope。另修 `owner.store.record`：同一 id 再次写入且这次没带 `scope` / `visibility` 时保留原边界，不再把 private 静默降成 workspace；`UPDATE` 的 `owner` 也改成只在空着时补写，合并写入不接管原主人。`lib/core/engine.js` 的 `recordOwnership` 同步不再替未传的 scope 预填默认值，新建还是合并交给 `store.record` 判断。
>
> **三、判据。** `tools/probe-share.mjs` 新增 S24–S29 六条：S24 用真实临时库验证 claude 调 DSH 工具时拿到 codex 的 private hidden、codex 自己不被自己的 private 挡住、workspace 条目不误伤；S25 验证写侧 helper 把 owner/scope 落进 `mem_owner`；S26/S27 走真实 `memory_remember` / `memory_update` 入口，分别验证 private 落库与 last_editor 只换不改边界；S28 验证重复写入未带 scope 时保留 private；S29 走 DSH 的 `recordOwnerFor` 合并写入，验证未带 scope 时 private/visibility 不降级、owner 仍是 codex，只换 last_editor。修改前 S24 红（模块不存在），S25–S29 依次红；修改后 **42 PASS / 0 FAIL**。`probe-tools`、`probe-toolsize`、`probe-packtool` 均 ALL PASS；schema 仍是 **26,856 B**，整字面量仍在 145,500 B 粗胖线内。README 里两处 schema 读数也补齐成双口径：引擎侧 **26,856 B**（0.44.0 起就是这个数），宿主投影后 **15,969 B**；两个口径都保留，不再用一个数字盖住另一个。
>
> **四、没做的事。** 常驻注入与 `memory_dream` 整理账仍未过滤：前者在 pre-step 阶段拿不到 `exec.visibility`，要跨 vendor/宿主另接一条可见性来源；后者读 `dream_log` 的摘要、项目名和配对短 id，需要另画一层行级过滤。这次只把 DSH 的工具面接通，没有把它说成权限系统，也没有在检索/打分里加新规则。

> **0.46.0 修复** · private 不该从星图的七个出口漏出去
>
> **一、问题还是同一类：读路径没接上宿主算好的 hidden。** 0.45.0 堵住了 `memory_project` 与 `why` 两条直接读库的旁路；星图又自成一套读路径——`recall` 从图里取节点、`bridge` 预渲染正文、`inspect` 返回整条正文与邻居、`link` 直接改两条记忆的连线；此外 `path` 用节点标题拼证据链、`stats` 列枢纽榜、`hygiene` 逐条打印标题与 id。七个 `execute` 都只收 `args`，不接 `exec`，因此拿不到 `exec.visibility.hidden`；别的 agent 的 private 条目可以从命中、摘要、详情、邻居、路径、枢纽或体检名单原样出现，甚至被跨私事改线。
>
> **二、做法：在星图出口装同一道闸。** 新增 `vendor/dsh-memory-nebula/lib/host/privacy.js`：`hiddenOf(exec)` 收账本，`isHiddenId()` 同时认完整 id 与 8 位短 id 前缀（星图节点是「短 id-32 位」）。`recall` 过滤命中、种子和同题副本，`alsoCount` 跟着减；实体行只有 label/type/members、没有成员 id，无法证明组里没有 private，所以有 hidden 账本时这一轮不显示实体提示。`bridge` 过滤条目和种子后**用 `renderLine` 重排 text**，不能删了 items 还留着旧正文；`inspect` 对本条 hidden 直接拒绝，可见条目的私有邻居也剔掉；`link` 对 a/b 任一 hidden 拒绝改写。`path` 的链上只要有一个 private 节点就整条不给——只删中间节点会把 A⇢B⇢C 拼成假边，也不能把「经过私事」说成「没有关系」；`stats` 过滤枢纽榜，并在点名查询里遮住 private id；`hygiene` 只要一端是 private 就整条不列，有 hidden 时计数只按可见名单算，不把别人的私事数进总数。七个 `execute` 都改为 `(args = {}, exec)`，默认不传时逐位不变。
>
> **三、判据。** `tools/probe-share.mjs` 新增 S16–S23 八条：短 id 前缀识别、`recall` 的命中/种子/同题副本过滤、`bridge` 删条后正文不留标题、`inspect` 的本条与邻居过滤、`path` 的整链阻断与全可见放行、`stats` 的枢纽过滤、`hygiene` 的条目过滤，以及七条 `execute` 接线的源码形状。修改前 **28 PASS / 4 FAIL**，修改后 **36 PASS / 0 FAIL**；`tools/probe-nebula.mjs` **51/51** 无回归。全量仍是 119 支，断言 **6,058 → 6,066**；整字面量 144,918 B（粗胖线 142,000 → 145,500），schema 合计、单项上界与注入字数均未变。
>
> **四、没做的事。** 常驻注入与 `memory_dream` 整理账仍未过滤：前者在 pre-step 阶段没有现成的 `exec.visibility`，后者读的是 `dream_log` 的摘要、项目名和配对短 id，需要另画一层过滤。`stats` 的全图节点/连接/工作区/会话总数仍是整张图的口径（含 private），回执会明确说明；能过滤的枢纽与名单已经过滤。README 的隐私边界继续如实写明这半截。

> **0.45.0 修复** · private 不该从项目全景和 why 的侧门漏出去
>
> **一、问题不在检索，在两条“读”的旁路。** 多 agent 共用一个库时，`private` 的边界一直由宿主算好的 `exec.visibility.hidden` 交给 meow：检索候选池会整条剔除，`memory_read` 也会明确拒绝。但 `memory_project` 直接遍历七层表拼全景，`memory_admin(action="why")` 直接查库拼来源、版本、取代链和同题候选——这两条路都不经过 `filterSearchable`，于是别人的 private 正文会从“项目面板”和“解释来源”里原样出现。问题不是判据错了，是两条读路径没接上同一道闸。
>
> **二、做法：把 hidden 传到真正读库的那一层。** `vendor/meow-memory/lib/index.js` 的 `buildProjectSection` 先过滤 project 层与 rules 层，再分组、计数、拼正文；空全景的项目名提示也只列“这个人看得见的”项目名，不把“名字拼错”误报成“项目没有记忆”。`lib/macro/why.js` 在解析主条目、`compare` 点名和同题候选三处都过 hidden；`lib/macro/chain.js` 的取代链扫描同样过滤，避免从“谁接手了谁”带出私事。自己的 private 条目照常可读，隔离不关自己。
>
> **三、判据。** `tools/probe-share.mjs` 新增 5 条：project 层 private 能写入、别的 agent 在 `memory_project` 里看不到正文与 id、自己仍看得到；别的 agent 在 `why` 里得到“private 不给你看”而不是正文、自己仍能解释。全量自检仍为 **119 支**，断言 **6,053 → 6,058**；工具面、schema、注入字数均未变。
>
> **四、没做的事。** 没动星图扩散、常驻注入和 `memory_dream` 整理账的可见性——它们仍没有拿到 pre-step 的 hidden 账本，README 的隐私边界继续如实写明。没把 private 说成权限系统，也没在检索/打分里加新规则。


> **0.44.0 里程碑** · 记忆第一次能回答「那时它是什么」和「为什么是这条」
>
> **一、两条一直说不清的问题。** 一条记忆改过三次，库里只剩最后一版：想知道「上个月它写的是什么」只能翻留底表，而留底只在「整段包含」时才有，普通 `memory_update` 不会留下可回溯的时间线。另一半是来源：检索只给分数，不给证据——这条是从哪次写入来的、被召回了几次、改过几版、有没有一条同题条目还在同时生效。用户看到一条结论，却无法判断该不该信它。
>
> **二、时间有效版本：只记语义改动，不为读计数制造版本。** 新增 `memory_validity`（`memory_id / level / valid_from / valid_until / doc / reason / saved_at`，按 `memory_id, valid_from DESC` 建索引）。第一次真正改动语义字段时，先补一条**改动前**的 baseline，闭合旧版 `valid_until`，再写新版；`content / title / status / importance / keywords / project / subcategory / goal / corrected` 任一变化才算语义改动，`hit_count / last_accessed_at` 这类读计数不进版本账。`memory_search` 新增可选 `as_of`：写 `YYYY-MM-DD`（按本机时区整天）或 ISO 时间，只返回当时生效的那一版；不传时走原路径，逐位不变。旧库不迁移、不复制正文：没有版本账的条目由 `validityHistory()` 按 `created_at` 合成一条 `virtual:true` 的首版，第一次改动时才落 baseline。`as_of` 只作用于本地检索——星图没有时间维度，回溯时不做关联扩散，回执会说明这一点。
>
> **三、来源与冲突解释：`memory_admin(action="why")`。** 工具面仍是 8 个，没有第 9 个工具。`why` 按 id 给出四段证据：`### 从哪来`（首次写入、命中次数、整理归属、改动留底）、`### 版本沿革`（共几版、每版何时生效、改了什么）、`### 取代链`（谁取代了谁，旧条目仍可读）、`### 同题冲突`（同层同项目、状态仍 active 的候选，按 ASCII 词与中文二元组的 Jaccard 算重叠，35% 以上才点名，最多 3 条）。有冲突时明确说「两条都还在用」，并给出处置动作 `memory_update(id, status:"stale")`——不直接删，旧结论也是史证；没有冲突时也把扫描范围写出来，避免把「没扫」读成「没有」。
>
> **四、判据与读数。** 新增 `tools/probe-validity.mjs`，14 条：首写生成虚拟首版、召回不增版、两版时间线、`as_of` 取旧正文、默认路径逐位不变、老库降级、`why` 的来源/版本/冲突三段各有阳性与阴性对照。全量 **119 支 / 6,053 条断言**，`doctor` 无 FAIL；8 个工具 schema 合计 **26,856 B**（上界 26,900），序列化字面量 141,234 B（粗胖线 142,000），`memory_search` 单项 9,459 B（上界 9,500）——`as_of` 是真实新增参数，按实际增量抬上界，不压语义。`as_of` 不传时，B1 与旧版逐位相同；传时 B2 取回旧正文，B3 在回执里写明 `as_of=…`。
>
> **五、没做的事。** 没给旧库做批量回填（老库按 `created_at` 虚拟首版即可用，回填会把「没记过」伪装成「记过」）；没做冲突自动合并（只点名、只给动作）；没把 `as_of` 接到星图（图没有时间维度，硬接会编出不存在的历史）；没为 `why` 单开工具或设置页字段——它属于运维面板，和 `hygiene / cost / links` 同一入口。

> **0.43.1 修复** · 设置页在 DSH 的窄弹窗里把中文标签挤成一字一行
>
> **一、问题不在字段，在量错了宽度。** 主人实拍：DSH 设置弹窗内容列只有约 285px，`.mm_row` 的 `grid-template-columns:minmax(0,1fr) auto`（`tools/patch-settings-fields.mjs`）把「中文融合权重」压成一字一行，40px 输入框孤悬在右侧。窄屏规则本身是有的，但挂在 `@media (max-width:760px)` 上——它量的是**视口**（屏幕 1568px），不是设置页自己的宽度，所以在 DSH 弹窗里永远不触发。窗灯同时是 12px、满饱和，在深色卡片上过于扎眼。
>
> **二、做法：让设置页自己成为容器。** 根节点 `.meowmm_set_page` 加 `container-name:mm;container-type:inline-size`，新增两段 `@container`：`≤720px` 时侧栏转顶部横向图标条、隐藏搜索与头尾、主区取消滚动；`≤560px` 时 `.mm_row` 改单列（标签一行、控件换行铺满），数字框与下拉全部 `width:100%`、数字左对齐，导航文字收成纯图标。原 `@media` 保留兜底。窗灯 `.mm_lights` gap 8→6px、`opacity:.62`，`.mm_tl` 12→10px，加 `--mm-tl-line` 内描边（浅色 `rgba(0,0,0,.12)`、深色 `rgba(255,255,255,.06)`），标题栏 hover / focus-within 回升到 1。
>
> **三、读数与判据。** `lib/client.js` 234,497 → **236,973 B**，sha256 `9AF17883E7D9CDFCF108592A326577AD4E613469B409DE31C3501E0FE3E0DDC1`；`check-client-bundle` / `probe-client-ui` ALL PASS、`probe-settings` **34/34**、`node --check` 0。`sync-trees --apply` 真机树 2 处、装机树 1 处、阅读树 0，三棵树运行时库大小与时间戳逐项一致；`doctor` PASS=169 / FAIL=0 / WARN=2（两条都是 README 里 client.js 的旧字节数与 sha，本版已同步）。四态实拍（285/900 宽 × 浅/深）在 `C:\Users\Administrator\AppData\Local\Temp\settings-land\`：窄屏标签单行、控件铺满；宽屏仍是 236px 侧栏 + 两栏行。
>
> **四、没做的事。** 没动任何字段文案、`FIELDS` 定义、默认值、三语文案与配置读写路径；没改检索/打分；没在子代理里升版本或发版。改动只在 `tools/patch-settings-fields.mjs` 的 `MACOS_CSS` 与重建后的 `lib/client.js`（+41/−4）。

> **0.43.0 里程碑** · 中文重排不再要求用户自己去 HF 翻目录：一条开关把 280MB 拉下来
>
> **一、问题不在排序，在「东西没到用户手里」。** 中文问句是这套系统里唯一没有重排覆盖的场景：英文模型对中文配对不可靠（0.21.0 起中文一律被语言门挡住），多语种 `bge-reranker-base` 才管用——zh 40 题 hit@1 **0.4000→0.4500**、MRR 0.5852→0.6161，zh-sem 更是 0.5625→0.8750（`docs/EVAL-CLAIMS.md`）。但 0.24.9 起这份模型的策略是「不自动下载，用户把目录备好就用」：等于要求每个人自己知道仓库名是 `Xenova/bge-reranker-base`、知道要的是 `onnx/model_quantized.onnx` 与 `tokenizer.json`、还得摆成运行时认的目录形状。绝大多数人不会做这件事，于是这条支路在真实使用里等于不存在。**读数早就有、能力也早就有，缺的只是最后一百米。**
>
> **二、做法：一条显式开关 + 一张两份文件的清单。** `lib/rerank/download.js` 新增 `CJK_REPO` / `CJK_FILES`（`onnx/model_quantized.onnx` + `tokenizer.json`，落盘按平铺文件名，`runtime.modelFilePathOf` 两处都认）；`lib/rerank/provider.js` 新增 `cjkAutoDownload`，来源只有两个：构造参数 `cjkAutoDownload:true` 或环境变量 `DSH_RERANK_CJK_AUTODOWNLOAD=1`（`on/true/yes` 同义，`0`/空/`off` 一律不算）。**默认仍然不下载**——280MB 不该替用户决定。打开后，第一次真遇到中文问句、且语言路由判明「不可用只是因为中文模型没装」时，后台调 `downloadModel({dir: cjkModelDir, repo: CJK_REPO, files: CJK_FILES})`；本次检索照旧只走词法与稠密，下完把 `cjkTried` 复位，下一次中文问句才去开运行时。下载沿用英文那份的三条纪律：不阻塞检索、先写 `.part` 再原子改名、失败只记原因不抛。
>
> **三、判据（`tools/probe-rerank.mjs` R56–R58，58→61 条）。** ①**R56**：没开开关时下载器一次都不被调用、中文照旧报 `cjk`、`status().cjkAutoDownload === false`；②**R57**：打开开关后只调一次、`repo` 是 `Xenova/bge-reranker-base`、`files` 与 `CJK_FILES` 逐键相同、下完 `cjkDownloadBytes=1024`、`cjkDownloaded=false`、本次仍返回 `null`（安静退回词法）；③**R58**：下载器抛错时 `provider` 不抛、原因进 `cjkDownloadReason` 与 `cjkLastError`、同进程第二次中文问句**不再拉第二次**。三条都用假下载器（`cjkDownloader` 注入口），探针不联网、不落盘 280MB。
>
> **四、没做的事。** 没把默认翻成「自动下」；没改任何打分口径（权重、min-max、闸门、池深全部原样）；没给中文加第二个模型或第二套缓存键（缓存键早已带语言）；没动语言路由的三分支。
>
> **五、怎么用。** 想开：`set DSH_RERANK_CJK_AUTODOWNLOAD=1`（PowerShell 里先设再启动 DSH），下一次中文 `memory_search` 就开始后台拉，约 280MB，下完自动生效；`status()` 里能看 `cjkAutoDownload / cjkDownloaded / cjkDownloadBytes / cjkDownloadReason`。想关：删掉这个变量即可，已下好的模型继续用。这一版只认环境变量，没有为它单开设置页字段——设置页的每一项都要三维齐（默认值/用户值/校验），为一个默认关闭的下载开关加一整行不划算。

> **0.42.0 里程碑** · 「现在几点睡」问的是最新值，不是最近发生：两字补齐一条挂了一年的漏题
>
> **一、英文侧这轮全军覆没，所以转去量中文。** 先试了三个「查询侧/文档侧表征」的具体做法，全部判负：①把会话主题词拼进条目正文（`--union=session`, `--session-n=2 --session-cap=60`，即每条多带同会话两轮的词、封顶 60 条）：hit@1 0.5278 / hit@20 **0.9033**（0.41.0 是 0.9079），cat3 0.6067（0.6292），因为并集从 20 条涨到 80 条、CE 对数 60→120，**读数更低还更慢**；②参与者人名扩展（`--expand=names`）：cat1 0.3132（0.3200）；③按会话整段并票（`--union=session` 的另一实现）：同上，判负。三个方向同向说明：英文这 1,531 题上，词法前 40 + 稠密 top-20 + CE 已经是这套架构的天花板，再往里堆表征只是给 CE 添噪声。
>
> **二、中文 40 题里有一类题一直 -1，看了逐题行才发现是词表漏词。** `_bench/zh/zh-cases.json` 的 cat2 是「状态更新」题：《现在几点睡？》（金标 D8:1，库里 D7 是旧版本）、《截的图现在存在哪？》（D10:9，D9 是旧版本）——两条的 `rank` 常年是 **-1**，词面两边一样像，缺的只是「谁更新」。引擎里本来就有这条支路：`relTimePrior` 的 `recent` 分支，按 `(该条分/榜首分)²` 给「时间戳最新的那一批」加分，只在两条都像时翻盘；但它的词表 `REL_RECENT_RE` 只有 `/最近|刚刚|刚才|最新|上次|上一次/`——问句里写的是「现在」，**闸根本没开**。
>
> **三、做法：把状态词并进同一条支路，不新开先验。** `REL_RECENT_RE` 扩成 `/最近|刚刚|刚才|最新|上次|上一次|现在|目前|当前|如今|眼下/`。没有新参数、没有新权重、没有新分数口径：还是那条 `(分/榜首分)²` 的次序修正，只决定「同一件事的两个版本里谁排前面」。「最后 / 最终」试过又撤掉——中文 LoCoMo 上 @20 在这一档再掉 1 题，而且「最后用回哪个」之外的「最后还是没做」是语气词不是时间意图；宁可少收。
>
> **四、读数。** 中文 40 题（`_bench/zh/zh-cases.json`，纯词法无 CE）：hit@1 **0.4000 → 0.4500**、hit@3 0.7250 → 0.7500、hit@5 0.8000 → 0.8250、hit@20 0.9250 不变、MRR **0.5852 → 0.6161**；cat2 hit@1 **0.2857 → 0.5714**（2/7 → 4/7），cat1 0.7143、cat4 0.3462 一位不动。同一套题挂 CE（`bge-reranker-base`, weight 1.3）：0.4000 → **0.4500** / 0.7500 → 0.7750 / 0.8250 → 0.8500 / MRR 0.5929 → 0.6237。中文 LoCoMo 1,531 题（翻译版，纯词法）：hit@1 0.3605、@5 0.6532、@10 **0.7590 逐位相同**、@20 0.8210 → 0.8204（少 1 题，属噪声）、MRR 0.4879 → 0.4878——**大库上不赚不亏，赚的是那两道状态题**。真库 72 题仍 1.0000。英文 LoCoMo 1,531 题：hit@1 0.4840 / hit@20 0.8726 / MRR 0.6022，**逐位不变**（词表只收汉字，英文问句一个字节碰不到）。
>
> **五、判据。** `tools/probe-local-bench.mjs` 新增 **L10c**：同一批夹具（两条「今天」只差相关度、一条 40 天前、一条无关），①问「现在…」时最新那条加分（+0.5328）、弱命中按平方拿少一点（+0.4140）、旧条一分不加；②同一句把「现在」换成「当时」→ 三档全 0（阴性对照，证明分差来自词表不是时间戳衰减）；③英文 `where is the backup now` 的榜与开关两档**逐位相同**（`now` 不开闸）。26 → **27 条**，`ALL PASS`。

> **0.41.1 里程碑** · 并集扩池到头了：再加深只换 0.39pp，代价 +66% 的 CE 对数
>
> **一、又试了一条更深的池，判不采纳。** 词法池 40→80 再并稠密 top-20（`--rpool=80 --union=dense --union-k=20 --rerank-cfg-pool=120`，1,531 题）：hit@1 0.5284 / hit@5 0.8210 / hit@10 0.8654 / **hit@20 0.9118** / MRR 0.6540 / recall@20 0.8552。相对 0.41.0 的 0.9079 只有 **+0.39pp**，而每题 CE 对数从 60 涨到 100（+66%，英文单题再多约 180ms）。分型也没买到新东西：cat1 @20 0.8683（0.41.0 是 0.8719）、cat3 0.6404（0.6292）、cat4 0.9560（持平）。**默认仍是 20、池仍是 40**；要极限的人自己叠 `--rpool` 与 `MEOW_RERANK_UNION`。
>
> **二、剩下的 137 道漏题，池已经够不着了。** 用 0.41.0 的逐题行（`E:\Temp\rows-ce-union.json`）对照词法 k=200 与稠密 k=40 重做分解：**53 道**金标已经在 CE 池里、被 CE 自己压到 20 名外（排序问题，换归一化/权重 0.22.7、0.26.5 已判负两轮）；**40 道**词法在 41–200 名、稠密 top-40 也没有（两路召回都不到位，扩池也补不进）；**42 道**词法 200 内和稠密 40 内**都没有**——抽出来看，问句是「What is Caroline's identity?」「What personality traits might Melanie say Caroline has?」「What might John's financial status be?」这类：答案散在多轮里、问句和原文没有词面桥。这一段不是排序参数能修的，属于「查询侧/文档侧表征」的活（问题改写、会话级摘要），不在这版动。
>
> **三、补一条旋钮探针。** `rerankUnionDepth` 原来是模块内函数，用户唯一能改的 `MEOW_RERANK_UNION`（`off`/`0`/数字）没有判据。现在导出它并加 **R55**：默认 20、显式参数优先、`0` 真关、非法值退回默认、越界封顶 200。`tools/probe-rerank.mjs` 57→**58 条**，`118 支 / 6,035 条断言` 全绿。
>
> **四、没做的事。** 没改默认值（并集 20 / 池 40 / weight 0.8 / norm minmax 全部原样）；没给「稠密冷启动」加新判据——provider 那段 `try { denseRank(...) } catch { unionIds = void 0 }` 已经把异常吞成「退回 0.40.1」，R50 也钉住「不传 extras 逐位不变」，再写一条只能测到同一个分支；没动中文口径（并集只挂在 provider 分支，中文不启 CE 走的是另一条路，R53 已钉住裸 `search()` 完全不碰它）。

> **0.41.0 里程碑** · CE 只看词法前 40 条：漏掉的 168 道里，40% 是召回缺口不是排序缺口
>
> **一、先排掉了三个便宜答案。** ①`--title=on`（把 session/日期前缀拼进每轮正文）：hit@1 0.4840 不动、hit@20 0.8726→0.8700、p50 15.11→37.35ms（2.5×）——纯亏。②RM3 再量一遍仍是 −7.8pp（0.4063），与 0.29.0 的结论一致。③单纯加深 CE 打分池（40→80）：hit@1 只 +0.19pp、hit@20 +1.04pp，而 CE 打分条数翻倍（英文单题约 +220ms）。**深池本身不是问题所在**。
>
> **二、漏题分解：谁把金标挤出去的。** 拿 CE 的最终名次（`E:\Temp\rows-ce-p40.json`）对照词法 k=200 的名次（`rows-lex-k200.json`），把 CE@20 漏掉的 168 道按「金标在词法里的位置」分三桶：词法前 40 名却被 CE 挤出 **12 道**（cat1）/ 3（cat2）/ 4（cat3）/ 10（cat4）；词法 40–200 名 **15 / 19 / 17 / 23**；词法 200 名内也找不到 **17 / 15 / 19 / 14**。中间那桶（74 道，44%）是**召回缺口**：条目就在库里、稠密能捞到，只因为「CE 只给词法前 40 条打分」而连看都没被看到。上限也算出来了：稠密前 40 条（`rows-dense-k40.json`，全量并票口径 hit@40 0.9282）能带回其中 67 道（cat1 21/44、cat2 14/37、cat3 13/40、cat4 19/47），理论 hit@20 上限 **+4.40pp**。
>
> **三、做法：并集扩池，而不是加权重。** 引擎新增 `appendRerankExtras(list, docs, opts)`（`vendor/meow-memory/lib/index.js`，紧随 `crossRerank`）：按 `opts.rerankExtraHits` 把池外的候选补进打分列表，补进来的条目用「列表现有最小分 × 0.999」当词法分——它们只是**多几个人让 CE 看一眼**，不参与词法排序。provider 在场时引擎自己补：`denseRank(query, docs, { denseTop: 20 })` 取稠密 top-20，去掉已在池内的，接在词法前 40 条之后；`MEOW_RERANK_UNION=0` 关、给数字改深度。调用方显式给了 `rerankExtraHits` 就不叠加（bench 的两遍法走这条）。**只改「谁来打分」，不改任何分数口径**——CE 的 min-max、权重、地板、闸门全不动。
>
> **四、读数（英文 1,531 题，k=20，CE weight 0.8，池 40）。** 并集 20：hit@1 **0.5265→0.5284**、hit@3 0.7531→**0.7570**、hit@5 0.8119→**0.8197**、hit@10 0.8550→**0.8661**、hit@20 **0.8903→0.9079**、MRR 0.6491→**0.6534**、recall@20 0.8296→**0.8497**；分型 hit@20：cat1 0.8434→0.8612、cat2 0.8844→0.9000、cat3 **0.5506→0.6292**（+7.86pp，开放域那档正是「语义能捞、词法排不到」）、cat4 0.9441→0.9560。逐题配对（hit@20）**+39/−12，z=3.78**；hit@10 配对 +27/−9。并集 40：hit@20 0.9105、配对 +43/−12（z=4.18）、cat3 0.6292——比 20 只多救 6 道、少 2 道。并集 60 在 300 题子集上与 20 逐位相同，不再加深。
>
> **五、判据与代价。** 默认深度取 **20**（大多数收益、CE 对数 40→60 而非 80，英文单题约 +110ms），40 留给需要极限的人。**插件侧必须一起改**：`lib/rerank/provider.js:capRerankHits` 原来按 `rerankPool` 截断，而并集条目排在列表尾部、正好第一批被裁掉——用户把池写死 40 时并集在生产里等于没接。所以引擎把补进来的条数当 `extra` 报给 provider，cap 变成 `max(cap, 4k) + extra`（探针 R54 守着；R53 钉住裸 `search()` 既不碰 provider 也不碰并集，provider 只作用于工具路径）。`tools/probe-rerank.mjs` 52→**57 条**，全绿；`probe-dense.mjs` 仍 51/51（CE 在场时 `arm=ce`，向量根本不算，稠密只被并集那一路按需调用）。中文不受影响：产品里中文问句走 zh 模型或直接跳过 CE，并集只在 CE 真跑起来时生效。

> **0.40.1 修复** · 0.40.0 的判据挑错了轴：不是「什么语种」，是「后面还有没有更准的一路」
>
> **一、上一版错在哪。** 0.40.0 撤掉英文语言门，理由是「英文问句一次都没进过稠密」。撤完在**没有重排通道**的 bench 默认路径上读到 hit@1 0.4840 → 0.4912，看起来是赚的。但那条路径不是用户吃到的配置：产品默认挂着 cross-encoder（`ms-marco-minilm-l12-v2`），重排在**稠密并票之后**才跑（`vendor/meow-memory/lib/index.js:10786` 那段），于是稠密先把榜搅一遍、CE 再收一遍。按生产口径（`--rank-all=on --rerank-pool=40 --rerank=on --rerank-weight=0.8`）复测同一批 1,531 题：**0.5265 → 0.5140**，hit@1 −1.24pp、hit@3 −3.07pp、MRR −0.0187，逐题翻转 **+49/−68**（p=0.0957），其中单跳 **+19/−52（p<0.0001）**。中文同理（0.4886 → 0.4579，0.28.2 就记过一笔）。两路语义信号争同一条榜首，CE 更准，多一路投票只会把它的排序打散——**「英文为什么不进稠密」从来不是语种问题，是「后面有人比它更准」**。
>
> **二、修法：判据换成「这次调用是不是 CE 流水线的一环」。** 三种迹象任一成立就不并票：产品里 `RERANK_PROVIDER` 已注册；bench / 工具层的两遍式把 `rerankScores` 带回来；调用方显式声明 `rerank:true`（它自己知道后面要重排）。命中时记新 arm `ce`，直接 `answer()`，连向量都不算。两个显式放行口保留：`denseAll:true`（我就要全量并票）与新增的 `denseWithRerank:true`（明知有 CE 也要并）。中文不再单独判语种——同一条规矩，有 CE 就让位。
>
> **三、bench 也得改，否则永远看不见这一层。** `tools/bench-locomo.mjs` 的两遍法是「第一遍取序 → provider 打分 → 带 `rerankScores` 重跑」，第一遍若不带信号，引擎就按「后面没有 CE」处理，测出来的永远是「稠密先搅、CE 后收」。所以开着重排时第一遍也传 `rerank:true`——这不是给 bench 开后门，而是让 bench 与产品走同一个分支。另外补了 `rr.preload()`：`@huggingface/transformers` 内嵌 `onnxruntime-node@1.30.0`（API 30），顶层是 1.31.1（API 31），稠密先加载就定版 30、重排侧再加载直接抛 `The requested API version [31] is not available`。产品路径早就在 `lib/index.js:470` 先 preload 拆雷，只有 bench 没调。
>
> **四、判据。** `tools/probe-dense.mjs` 48 → **51 条**：D10 改成「英文不再被语言门直接放行」（arm 落在参与过的几种）；D48 provider 在场时英文 `arm=ce` 且结果逐字等于词法；D49 中文同样让位（钉住「不再按语种切」）；D50 两个放行口仍有效。**48 → 51 通过 / 0 失败**。
>
> **五、读数。** 生产口径（CE + pool 40，1,531 题）：hit@1 **0.5140 → 0.5265**、hit@3 0.7224 → **0.7531**、hit@5 0.7884 → **0.8119**、hit@10 0.8517 → 0.8550、hit@20 0.8863 → **0.8903**、MRR 0.6304 → **0.6491**、recall@20 0.8260 → 0.8296；分型 cat1 0.4342 → 0.4057、cat2 0.6000 → 0.5813、cat3 0.2584 → 0.2584、cat4 0.5351 → **0.5743**——让位把单跳拿回来，多跳那部分也跟着退回 0.40.0 之前，净 +1.25pp。无 CE 路径一位不动：纯词法 0.4840、`--dense=on` 0.4912。p50 由 29.67ms 降到 40.34ms 是因为这轮带 CE 两遍（引擎本体仍只算一遍），CE 在场时向量根本不算。
>
> **0.40.0 里程碑** · 撤掉英文语言门：向量算了一整年，英文问句一个字节没用上
>
> **一、门在哪。** `searchHybrid` 的末尾有一条语言门：`if (!opts.denseAll && !mostlyCjk(query)) { mark('gate-en'); return answer() }`。它的本意是「中文模型别拿去算英文」，可 `denseQueryText` 早就按模型自己挑 instruction 了——中文模型加中文指令、英文模型加英文指令，模型目录是用户自己配的。于是这条门在装了 `bge-small-en-v1.5` 的机器上仍然一刀切：英文问句一次都不进稠密。量出来的样子很直白——1,531 题 LoCoMo 上 `--dense=on` 与纯词法**逐位相同**（hit@1 0.4840 / hit@20 0.8726 / MRR 0.6022），5,884 条向量算完堆在库里没人用；`--dense-fuse` 也一样，p50 从 13.63ms 涨到 37ms，分数一个字没变。
>
> **二、先否掉三条结构臂。** 用户的判断是「一直调参会过拟合」，所以先动结构，不动数值。①**窗口表示**：把相邻 4 轮拼成一条文档去检索，hit@1 0.4840→**0.1770**、MRR 0.6022→0.3837——邻轮内容把中心轮稀释了，而 id 还标着中心轮。②**邻域扩展**：拿榜首前 20 条的 ±2 轮当新候选，纯邻接传播（`0.5^dist`）三项逐位相同，再叠一层邻域词法分反而 hit@20 0.8628→0.8439。③**句子级最大分**：每轮切句、按句子最大分回填轮次，hit@1 0.4024→0.3488（各半融合 0.3599）。三条都说明同一件事：词面层已经压满了，再往上叠只会稀释现有排序。
>
> **三、病因画像指向语义。** 抽 14 条漏题逐条看，全是词面桥不过去的世界知识：「Which Console does Nate own?」金标是「playing Xeonoblade Chronicles」；「What might John's financial status be?」金标是「My kids have so much and others don't」；「What fields would Caroline pursue in her education?」金标是「continue my edu and check out career options」。这不是分词、不是词干、不是先验能修的，只有向量能桥。而向量恰好被那条门堵着。
>
> **四、读数（LoCoMo 1,531 题，k=20，repeat=1，词法输入恒定）。** 撤门后：hit@1 **0.4840→0.4912**、hit@3 0.6773→0.6917、hit@5 0.7609→0.7642、hit@10 0.8295→0.8367、hit@20 **0.8726→0.8929**、MRR **0.6022→0.6115**、recall@20 0.8097→0.8258。分类上，语义并票赚的正是它该赚的两档：cat1·multi-hop hit@1 0.3203→**0.3630**（逐题配对 +17/−5，McNemar p≈0.01）、cat2·temporal 0.5406→0.5656（+10/−2）；亏的是词法已经够准的两档：cat3 0.2247→0.2022（+3/−5）、cat4 0.5446→0.5363（+35/−42）。总体 hit@1 配对 +65/−54，净 +11（p≈0.3）——单题层面是平手，池子层面（hit@20/recall@20）才是真赚。中文护栏 `tools/bench-local.mjs` 72 题：纯词法仍 1.0000，`--dense`（zh 模型）0.9722——所以**覆盖度闸门（`cover < 0.6` 才并票）必须留着**，它是中文不掉分的那道保险。
>
> **五、判据与代价。** `tools/probe-dense.mjs` D21 从「英文 → `arm=gate-en`」改成「英文问句不再被语言门拦下（arm 落在 `not-ready`/`off-env`/`confident`/`rescue`/`fuse` 里）」——原来那条判据钉的正是要拆的东西。默认纯词法 ruler 复测**逐位不变**（0.4840 / 0.8726 / 0.6022），`bench-local` 默认仍 1.0000，全仓 `gate-en` 引用清零。代价说清楚：英文问句现在会走一遍稠密路径，模型没装时 `denseRank` 立刻返回 `null`（`arm=not-ready`），装了就是 p50 28.45ms；`denseAll:true` 仍是「跳过覆盖度闸门、全量并票」的逃生口。

> **补记（0.40.1）**：这一版的判据挑错了轴。撤门后的读数取自**没有重排通道**的 bench 默认路径（0.4840 → 0.4912），而产品默认挂着 cross-encoder、且 CE 在稠密**之后**跑：生产口径同一批 1,531 题 0.5265 → 0.5140（hit@1 −1.24pp、单跳 +19/−52，p<0.0001）。0.40.1 把判据改成「这次调用是不是 CE 流水线的一环」，CE 在场时稠密让位，读数回到 0.5265。语言门的结论仍然成立（英文确实一直没进过稠密），但「撤门就该并票」这一步推错了。

> **0.39.1 修复** · 说法被当成了毫秒：19 处调用在「等谁」和「报谁」上都错了
>
> **一、上一版留下的尾巴。** 0.39.0 的第六段自己记了一笔：`lib/macro/defs/search.js:512,639` 把 `'星图检索'` 这个**说法**传进了 `tryCall(tool, payload, exec, timeoutMs, label)` 的**毫秒位**。当时判断「改了要重新决定等待策略」先放着。放下之后又数了一遍：这不是两处笔误，而是全仓统一的写法——`defs/admin.js:500`、`defs/link.js:418,452`、`defs/read.js:97`、`defs/remember.js:248,253,262,272,287,295,326`、`defs/search.js:512,525,549,562,639`，加上 `links.js:310`、`neighbor.js:939`、`supersede.js:262`，一共 **19 处**。只有 `evidence.js:78` 老老实实写了 `8000, '星图连接数'`。
>
> **二、代价是什么。** 字符串过不了 `Number.isFinite`，于是：等待一律掉回默认 30s（这正是 0.39.0 那道「每次都等满」的另一半来源）；`label` 落空，出错时回执退化成工具内部名——模型看到的是 `nebula_recall未完成：…`，而不是「星图检索未完成：…」。前者是给开发者看的，后者才是给模型的。
>
> **三、修在桥上，不改 19 个调用点。** 19 处逐个改参数位当然也能过，但那等于把「参数位认识说法」这件事继续留着，下一次照样写错。改在 `lib/macro/bridge.js` 的 `tryCall` 入口：`typeof timeoutMs === 'string' && label === undefined` 时把字符串认作 label、毫秒位交回默认值。一处收口，19 处同时正确；`evidence.js` 那种「数字 + 说法」的老写法一个字不用动。桥仍是 162 行（`verify.mjs` 的「三个文件都在百来行以内」上限）。
>
> **四、判据。** `tools/probe-wait.mjs` **5 → 7 条**：W6 第四槽给字符串——不该等（< 1s，老写法会等满 30s），且报错用「星图补充」而不是 `nebula_bridge`；W7 第四槽给数字——仍按毫秒等（≥ 120ms / 150ms），没给说法时退回工具名。两条一起钉住，免得「认说法」把「认毫秒」吃掉。
>
> **五、读数。** `lib/macro/bridge.js` 156 → **162 行**；`tools/probe-wait.mjs` 134 → **170 行**；断言账本 6,024 → **6,026 条**，探针 118 支不变。

> **0.39.0 修复** · 等不到的能力，别每次都等满：一次检索从 30,072ms 回到 7ms
>
> **一、为什么要挑这一条。** 这不是「还能更快」的性能活儿，是一个**用户能直接感觉到、而且会归错因**的缺陷：没有装星图的环境（`withNebula:false`、以及 Codex / Claude Code / Cursor 这些走 MCP 的非 DSH 宿主）里，`memory_search` 用默认参数（`expand:true`）跑一次要 **30,072ms**，而同一句问句 `expand:false` 只要 4–8ms。用户看到的现象是「这插件很慢」，不会想到「星图没装」。更糟的是它每次都重来——问十句，就是五分钟。
>
> **二、病根。** `lib/macro/bridge.js` 的 `awaitTool(name, timeoutMs = DEFAULT_TOOL_WAIT_MS)` 是「轮询等子插件把工具挂上来」，`DEFAULT_TOOL_WAIT_MS = 30000`。meow 的工具在 `apply` 里同步就挂上了，星图的工具却要等它自己把图建好——没装星图时它永远挂不上，于是那一路每次都白等满 30s 才放弃。启动期那句 `Math.min(waitMs, 1500)` 只是把**第一次**缩短到 1.5s，每问一次仍然重付一遍。
>
> **三、修法：记住「这一次没有」，而不是把上限调小。** 调小上限是最省事的错解——「星图晚几百毫秒才挂上」的正常情形会被误判成缺席。所以加一个 `missing` 集合：等满一次就记下这个名字，此后 `awaitTool` 直接返回 `undefined`；`captureTool` 注册同名工具时 `missing.delete(def.name)`，这条记忆当场作废。`MACRO_BRIDGE_TRACE=1` 时打一行「等 X 超时 Nms，记为「这次没有」」，下次有人怀疑「到底等了谁」时有据可查。引擎启动期就 `awaitTool('nebula_recall', 1500)`，所以缺星图的场景在第一问之前就记好了，连那 1.5s 也不用再付。
>
> **四、判据。** 新增 `tools/probe-wait.mjs` 5 条：默认上限仍是 30,000ms（防止有人顺手改小当成修好了）/ 纯 bridge 里等满一次后再调 < 50ms 拿到 `undefined` / `captureTool` 之后立刻拿得到（记忆真的会作废）/ 端到端 `withNebula:false` 跑 `memory_search` < 5s 且回执仍说「星图这次没接上」、本地结果照给 / 连跑两次第二次 < 1s。第 2、4、5 条在修之前分别是 30,000ms、30,072ms、30,072ms，都是红的。
>
> **五、读数。** 同一条 `memory_search`：**30,072ms → 7ms**；`expand:false` 不变（4–8ms，说明没碰打分路径）。断言账本 6,019 → **6,024 条**，探针 117 → **118 支**。
>
> **六、还没解决的。** `lib/macro/defs/search.js:512,639` 把 `'星图检索'` / `'星图扩散'` 这个 label 传进了 `tryCall(tool, payload, exec, timeoutMs, label)` 的 `timeoutMs` 槽位；`Number.isFinite('星图检索')` 为假，等待逻辑会直接返回——那几处号称在「等星图」，其实一次都没等。这次没动它，因为改了要重新决定那几路的等待策略；先记在这里，免得下次又被当成「已经等过了」。（**0.39.1 已收口**：不是两处而是 19 处，改在桥上认说法，见上一条。）

> **0.38.1 修复** · 批量导入也是写路：一份带密钥的旧库导进来时，同样得说一句
>
> **一、漏的是哪一条。** 0.38.0 的入库检测只挂在 `memory_remember` 与 `memory_update` 两个工具上。`macro-memory import` 走的是另一条路——外部 JSONL 整批写库，一次能带进几十条，全程不经过那两个工具，于是「导进来的旧库里有密钥」这件事一声不响。计划里把这处叫「导出回导」，是五条写路里最后没接的一条。
>
> **二、怎么接的。** `lib/macro/secret.js` 加 `importSecretNote({ workspace, dir, items })`：逐条扫、逐条写账（每条记自己的 id / kinds / lines），回执只给一行汇总——一批五十条不该印五十句，也不能只在第一条上提示，否则要紧的那句会被淹掉。`lib/macro/portability.js` 在事务提交之后拿「真写进去的那批」调它，`report.secretNote` 带出来，`bin/macro-memory.mjs` 把它印在「库：…」下面一行。落库正文照旧一个字节不改。
>
> **三、vendor 那两条为什么不在 vendor 里再挂一次。** `versionSplitUpdate` 只在 `updateTool` 里被调用，而 `memory_update` 已经接上了；`insertMany` 的调用方是 `migrateLegacy`——把本机既有的 `PROJECT.md` 一次性搬进库，内容早就在磁盘上明文躺着，不构成新的外泄面。更硬的理由是「不许存在第二份会腐烂的名单」：vendor 是热载副本，跨包引 `../secret.js` 会 404（星图那侧踩过），在那边另抄一张规则表就等于养两个真相。所以判据改成钉住「只有这两处」：`R43` 数 `versionSplitUpdate(` 与 `insertMany(` 各恰好 2 次（一处定义、一处调用），多出第三个调用方就红，逼着重新决定接不接。
>
> **四、判据。** `tools/probe-redact.mjs` **44 → 47 条**：R41 端到端——空库里导入两条（一条带 OpenAI key），断言回执出现「有 1 条像」、sidecar 记到那个条目 id、库里正文与原文逐字相同、回执与账本都不含密钥原文；R42 干净导入返回空串且不建 sidecar（不印「没有密钥」这种废话）；R43 就是上面那条「五条写路都在册」。`probe-export` 与 `probe-verbatim` 全绿——导入的无损语义没被这层碰过。
>
> **五、读数。** `lib/macro/secret.js` 3,737 → **5,326 B / 122 行**；`lib/macro/portability.js` 737 → 745 行；`tools/probe-redact.mjs` **47/47**；断言账本 6,016 → **6,019 条**（117 支探针不变）。
>
> **六、还是挡不住。** 历史条目（0.38.0 之前就躺在库里的）、直接 INSERT、以及自然语言口令与被截断的私钥。要清已有的，走 `export` 体检那一条路。
>
> **七、顺手修掉的一处工具缺陷。** 发版体检 `tools/check-release.mjs` 的 L6 要读 npm 的 `latest`，原来是拉 `https://registry.npmjs.org/<name>` 整份 packument 再取 `dist-tags.latest`——本包过 0.38 后整份响应接近 1 MB，而这里只需要一个字段。2026-12-04 这次发版实测撞上 `ECONNRESET`（`syscall: 'read'`），体检红在与发版无关的地方。改成轻端点 `/-/package/<name>/dist-tags`（几十字节），tarball 哈希也只取单版本文档 `/<name>/<version>`。同一趟复核 `check-release --tgz` **12/12 ALL PASS**。

> **0.38.0 里程碑** · 入库检测：密钥进来的时候说一句，别等它躺在库里等着被搜出来
>
> **一、为什么是这一条。** 0.37.0 的出口脱敏只作用于**回执**，写库一路原样——`docs/PLAN-SECURITY.md` 里把这种事叫 L0，也是整份方案里唯一还没做的写侧防护。三条路摆在面前：自动打码（改正文）、拒收（丢内容）、原样存 + 打标（正文不动、回执说一句、另记一笔账）。选了第三条：打码会毁掉用户原话，搜不到原句比漏一个密钥更伤；拒收等于替人决定该丢什么；而「说一句」既不改变事实，也让人当场知道该处理。
>
> **二、认得出，但不复述。** 新增 `scanSecrets(input, { max = 20 })` 放在 `lib/macro/redact.js`，**复用同一张 RULES 表**——另立一份就等着两份名单漂移。`group` 规则按捕获组起点算位置（`Authorization: Bearer` 这个小标题不该算进密钥的位置），行号用 `slice(0, at).split('\n').length` 数；零宽匹配时 `lastIndex = m.index + 1` 防死循环。返回值只有 `{ hits: [{ kind, line }], kinds }`，**不含任何命中原文**——检测器自己变成泄露源就荒唐了。
>
> **三、两条写路，一个字都不改。** 新增 `lib/macro/secret.js`（78 行）：14 类中文名 `KIND_LABELS`、`MACRO_SECRET_SCAN=off` 的总开关、`recordSecretHits()` 与 `secretNote()`。`remember.js:432` 在拿到新 id 之后、取代处理之前插一句；`update.js:158` 在最终 `join('\n\n')` 前插一句（只在 `content` 非空时）。落库的 `payload.content` 一个字节没动。账本写 `.dsh-meow/secret-hits.jsonl`，一行 `{ts,id,kinds,lines}`，不记正文；超过 256 KB 轮转成 `.1`；工作区里连 `memory.db` 都没有时**不新建任何文件**——检测不该顺手造出一个库。
>
> **四、判据守的是「没被悄悄改成打码」。** `tools/probe-redact.mjs` **36 → 44 条**：R36a 12 条含密样本逐类认出（kind 对、行号 ≥1、结果不带原文）、R36b 8 条对照零误报（裸 `sk-` 前缀、64 位 sha256、电话、`AKIA1234`、短 `Bearer`、无口令 `postgres://`、`password=abc`、含「sk- 前缀」字样的正文）、R37a/b 回执说行号且开关能关、R38a/b 账本只记 id/kinds/lines、R39 用源码断言两条写路都真接上了、R40 端到端——假 flow 里同时断言**发出去的正文与原文逐字节相同**且回执里出现「第 2 行」。最后这一条是这一版的骨：只验「回执说了话」，很容易在下次重构里退化成「偷偷打码」，那才是真正的破坏。
>
> **五、边界。** 只接了主写入的两条路；vendor 的 `versionSplitUpdate` / `insertMany` 与 `portability.js importJsonl` 三条写路**尚未接**（导入一份带密钥的旧库时不会报）。识别只看形态：自然语言口令、base64 套娃、被截断的私钥照旧漏。账本是账，不是防线——它可删、可轮转，也不拦人。已经躺在库里的旧密钥，这一版管不到，要清得走 `export` 体检。
>
> **六、读数。** `lib/macro/redact.js` 7,163 → **7,749 B / 123 行**，新增 `lib/macro/secret.js` 3,737 B / 78 行；`tools/probe-redact.mjs` **44/44**；断言账本 **6,008 → 6,016 条**（117 支探针不变）。

> **0.37.0 里程碑** · 星图第一次有白档；记忆回执第一次在出口过一遍脱敏

>
> **一、白档（星图界面）。** `:root` 重写成三层表面（`--canvas` 不透明 / `--panel-solid` 实心 / `--chrome` 唯一可透层）+ 四级文字 + 两级线 + 语义五档，旧变量名全部用 `var()` 链上去，1,500 行既有 CSS 一行没改就跟着换档；`html[data-theme='light']` 覆盖 21 个 token；顶栏加三态按钮 `dark → light → auto`（`nebula.theme`），`auto` 跟系统；`<head>` 里同步脚本先落 `data-theme`，防刷新闪白。改完截图一看**画布是黑的**——`render.js:859-861` 清屏写死 `#04060c`，canvas 整块盖住 `body`，CSS 变浅也没用；改成按 `data-theme` 取 `#f4f1ea` / `#04060c`，星点与边也随档换色。第二个更隐蔽：`app.js` 的 `themeRead()` 兜底硬编码 `'dark'`，会把 HTML 上已落的 `light` 当场推翻——**两处都决定默认值，等于没有默认值**，改成读现有属性。
>
> **二、出口脱敏（安全方案 L1）。** 11 支宏/星图工具的回执全部从 `lib/macro/bridge.js` 的 `call()` 出去，这是唯一收口点。新增 `lib/macro/redact.js`：14 条规则（openai / anthropic / aws / aws-secret / github / stripe / slack / google / hf / jwt / dburl / bearer / azure / private-key / 赋值式），三档 `off`（默认）/ `mark`（留前 3 位 + `[redacted:openai:6789]`）/ `mask`，`group` 类只换内嵌段（不抹 `Authorization: Bearer` 这个小标题），`tail: false` 类连尾一起吞（私钥块）。顺序是判据：jwt 必须排在 bearer 之前，否则 `Bearer eyJ…` 先被吃掉，jwt 规则再也看不见。两条长度也是实测改出来的：google `{35}` → `{35,40}`（样本 36 位，原写法 `hits = 0`）、jwt 签名段 `{10,}` → `{4,}`（样本只有 6 位；头两段 `eyJ` + base64url 已足够独特）。配置三处（`MACRO_DEFAULTS` / `MACRO_KEYS` / `Config`）漏一处就静默失效——`MACRO_KEYS` 漏了会被宿主 strip 剃掉，值永远停在默认；设置页为它加一个 `select` 与三语各四条。
>
> **三、判据守的是「谁忘了接线」。** `tools/probe-redact.mjs` **36/36**：R1–R13 规则命中（12 条附录 A 密文 + 8 条对照）、R14–R16 三档、R17 幂等、R18–R31 阴性对照、R32–R33b 用**源码正则**要求 `bridge.js` 里出现 `from './redact.js'` / `maybeRedact(` / `options.redactMode` 三处、且收口只有一处调用，并确认名单判断落在 `redact.js`（`REDACT_TOOLS.has(name)`），R34 拿本仓 `lib/macro` 十个文件当语料（150,500 字符）`hits = 0`，R35 从 `CONTENT_TOOLS` 抓成员断言**全在** `REDACT_TOOLS` 里——新增一支内容工具而忘了登记，出口会静默绕过脱敏，而这种漏一声不响（脱敏是加法，不加也照常工作）。`redact.js` 不能反向 import `bridge.js`（成环），所以这条只能读源码。
>
> **四、读数。** `lib/client.js` 232,862 → **234,497 B**，sha256 `89F045D9FC476672F869AB11BC469B21426067DCF9134C9EA47407D565CC4E4B`；`style.css` 60,150 → **68,243 B**（超 66 KB 软预算 659 B，接受）；`app.js` 172,684 → **174,704 B**；`render.js` 77,356 → **79,263 B**；`index.html` 12,340 → **13,577 B**；`tools/patch-settings-fields.mjs` 87,816 B。`probe-settings` **34/34**、`probe-nebula` **51/51**、`probe-client-ui` / `check-client-bundle` ALL PASS、`doctor` PASS、两棵安装树 8 个文件同步后漂移归零。
>
> **附加：L3 目录 ACL。** 	ools/harden-acl.mjs（默认 dry-run）把两个数据目录的 DACL 从「Authenticated Users 可改」收成只剩 SYSTEM 与 <机器>\Administrator，顺序不可交换（/grant:r … /T 必须在 /inheritance:r 之前，反例会把子文件 DACL 清空），动手前 /save 备份到树外的 D:\备份\acl\，写入自检不通就自动还原。它挡别的账户、不挡同用户进程。
>
> **五、边界。** 引擎、检索、注入、融合一个字节没动；脱敏只作用于**回执文本**，写入、存储、导出、CLI 全走原样——它是 L1，不是 L0。它挡不住的六类照实写进文档：正文里就已落库的裸密钥、`export` 与 CLI、超过 40 位的 google key、base64 套娃、自然语言口令、被截断的私钥。**一条会漏的规则写在文档里比写在代码里便宜。**

> **0.36.5 修复** · 清理一支从不进 CI 的探针：13 条判据里 11 条是假的，假绿比红更贵
>
> **一、问题。** `tools/probe-semantic.mjs`（117 行）在 `tools/doctor.mjs` 的 `NOT_SHIPPED` 白名单里，因此**从来不进 check-all**——它红了四年也没人看见。这一轮真跑了一次：`11/14 通过`，三条红（`S4 注入向量后按余弦改序`、`S14 默认 α=1.0 公式精确`、`S12 默认 α = 1.0`）。
>
> **二、根因。** 顺着红的三条查下去，发现红的那 3 条是假红、绿的 11 条是**假绿**：它守的四个符号 `queryVector` / `vectorOf` / `semanticAlpha` / `SEMANTIC_ALPHA` 在 `vendor/meow-memory/lib/index.js` 里**零命中**（0.25 起被 `fuseDenseHits` 的 RRF 融合取代，`DENSE_RRF_K = 60`、`DENSE_WEIGHT_DEFAULT = 0.25`）。所以那 11 条 PASS 实际在验的是「传入的未知字段被引擎静默丢弃」——它证明了一件与语义检索无关的事。同一批死代码还有 `lib/semantic/{download,provider,runtime,tokenizer}.js` 四个文件共 22KB，`createSemantic` 全仓只有定义（`lib/semantic/provider.js:38`）、零调用点；而 `docs/INTERNAL.md:16909` 早在 0.22.x 就写着「顺带清掉的两处死重：`lib/semantic/…` 与 `tools/probe-semantic.mjs`，全仓零调用点」——当时只把它们加进白名单，**一个字节都没删**，那句话一直是假的。
>
> **三、做法。** ①删 `tools/probe-semantic.mjs`；②删 `lib/semantic/` 四个文件与空目录；③`NOT_SHIPPED` 从三条减到一条（只剩 `vendor/meow-memory/lib/index_head_chk.mjs`）；④删 `tools/manual-tools.mjs` 里那条登记（`MANUAL_TOOLS` 20 → 19）；⑤`tools/doctor.mjs` 的「内部日志提到的脚本都存在」加 `GHOST_OK` 豁免——历史日志**明确写过「已清掉」**的脚本允许磁盘上不存在，并配一条反向硬度：豁免名单里若又有文件了立刻 WARN，防止名单变成逃逸口；⑥`lib/dense/provision.js:10` 那句「与 `lib/semantic/download.js` 同一套」改成「这是仓库里唯一一套」；⑦`tools/doctor.mjs` 新增 6.3b——读 `vendor/dsh-memory-nebula/package.json` 的 version 与 `lib/web/app.js` 的 `APP_VERSION` 比一次，后者原本写着 `'1.11.74'` 并注明「和 package.json 同步（release-check 会核对）」，而全仓没有任何脚本叫这个名字，于是它落后了五个小版本（1.11.79）。
>
> **四、读数。** `tools/probe-tools.mjs`：**147 个脚本 = check-all 115（`tools/` 下；另加根目录 `verify.mjs`，整批共 **116 支** / 5,962 条）+ 手动账本 19 + 仅被 import 13**，`ALL PASS`；`tools/probe-dense.mjs` **48/48**、`tools/probe-rerank.mjs` **52/52**；`tools/doctor.mjs` **结果：ALL PASS，顶格 171 条**（含「内部日志提到的脚本都存在 148 个（另 1 个已删，历史有据）」，以及新增的 6.3b）。两棵安装树里那 5 个多余文件同步删除，`doctor` 的漂移归零。断言账本 **5,961 → 5,962 条**：删那支探针一条真判据都不会少（它从不在 `STEPS` 里），多出来的一条来自 6.3b。
>
> **五、边界。** 引擎、检索行为、稠密与重排一个字节没动：稠密那条路的守护在 `tools/probe-dense.mjs`（48 条，含 `denseFuseWanted` 阈值、`arm` 的十种走法 `off`/`off-env`/`gate-en`/`not-ready`/`rescue`/`confident`/`fuse`/`fuse-off`、not-ready 必须带 err、`denseFuseDepth` 的 100/30/0 三档），比这支死探针覆盖得更全。真正的教训是那句写进 `doctor.mjs` 注释的话：**`NOT_SHIPPED` 说的是「不打包进 profile」，不是「不用跑」——两件不相干的事曾共用一个数组，代价是四年假绿。**

> **0.36.4 修复** · 一条计时判据在 mac runner 上随机红：D10 的 1.5× 上界撑不住噪声
>
> **一、问题。** `26609ee`（0.36.2 的 formula 提交）的 CI 在 `macos-latest / node 24` 上红了一支：`probe-db-index` 的 D10「2,000 条批量写的写放大 < 1.5×」实测 31.5ms → 64.3ms（**2.04×**）。同一份 `probe-db-index.mjs` 在 `7a5876b`（0.36.3）的 CI 上是绿的，在本地 Windows 上一直是 1.2–1.35× —— 所以它不是回归，是**判据本身不可靠**。
>
> **二、根因。** D10 是计时判据，而**这支探针自己的文件头第 18 行就写着**「延迟只作读数（p95 一次是 0.02ms 一次是 0.03ms 都算过），不作判据——计时判据假红的账 0.35.1 刚算过」。两处自相矛盾还叠着一层：文件头第 17 行写「10,000 条建索引后的写放大 < 1.3×」，代码里实际是 2,000 条、1.5×——注释、代码、原则三份说法互不一致。而 2,000 条 × 2 个库的计时只有几十毫秒，JIT 预热、首个 fsync、APFS 的写合并任何一项抖动都能把比值推过 1.5。
>
> **三、做法。** 把 D10 拉回文件头自己定的原则，具体三刀：①规模从 2,000 提到 **10,000**，与 D11 同规模，固定开销被摊薄；②两个库各跑 **3 次取中位数**（每次换一个文件名，`close()` 之后再量体积，WAL 落完才算数）；③上界 1.5× → **3×**，并改写标签说明它的语义——它现在只回答「索引有没有把写入拖成灾难」，不再回答「这台机器上快了多少」。文件头 ⑤ 与那三行 [0.36.4] 注释同步改写。
>
> **四、读数。** 本地（Windows，10,000 条）：D10 `92ms → 118ms（1.28×）`、D11 `1856KB → 2640KB（+42.2%）`，11/11 全绿。代价是耗时 0.6s → **8.6s**（6 × 10,000 条写入），`tools/baselines.json` 的 `ms` 6050 → **8600**，`budgetMs` 30000 不动（仍满足 `probe-monotone` M7 的「不低于实测与 30s 地板」与 `verify.mjs` 的「预算至少是实测 2 倍」）。断言条数 11 不变、账本仍是 **5,961 条**。
>
> **五、边界。** 只动 `tools/probe-db-index.mjs` 的 D10/D11 实现与文件头三行注释；引擎、索引定义、D11 的体积阈值（< 60%）、其余 9 条判据一个字节没动。`verify.mjs` ALL PASS（7.3s）、`probe-monotone` 9/9。这条修复的判据意义在于：**计时可以进探针，但只能当粗护栏，且必须先问「这台机器的噪声有多大」**。

> **0.36.3 里程碑** · 先验常数的折间审计：五个手调数里挑出了一个在拟合噪声的
>
> **一、问题。** 八道先验的强度常数是四年里逐版手调出来的单点值——`contextW 0.5`、`statementW 1.1`、`proxRareW 0.08`、`orderW 0.7`、`PRIOR_WEAK_W 0.25`、`relW / causalW / verW 0.5`、`hop2W 0.15`。它们看着精确到小数点后两位，但从来没人量过「换个值会怎样」，于是没人能回答一个最基本的问题：**这个数是峰、是平台、还是刀锋拟合？** 全部读数的可信度都压在「上游作者当年试出来的」这一句上。
>
> **二、做法。** 两件事，先有尺子再有结论。①`tools/bench-locomo.mjs` 加 `--tune=name:value`（可重复，白名单 13 个键，未知键或非数字一律 exit 2）——它只覆盖**权重**、不动通道开关，`SEARCH_OPTS` 末尾展开，所以是显式覆盖。②`tools/bench-fold.mjs` 加 `--mode=noninferiority --margin=0.005`：旧的四条判据只认「显著变好」，任何收缩、砍参数、换等价实现哪怕完全等优也必然被判「拒收」——等于把正则化整条路线在工具层封死。非劣模式的四条改成：主指标 Δ > −margin、护栏无显著变差、≥4/5 折不劣于 −margin、主指标无显著变差。③扫法：每个常数取五档 `{0, 0.5c, c, 1.5c, 2c}` 跑全量、`--rows` 落盘、按 `fold = s % 5` 切折，看**每一折的最优档是不是同一档**——各折分散就说明这个常数在拟合噪声。
>
> **三、五档表里读出来的四件事。** ①`contextW 0.5` 是真峰不是平台：hit@1 曲线 0.3089 → 0.4076 → **0.4866** → 0.4703 → 0.4611 → 0.4526，5 折里 4 折最优档都是 0.5。顺带量清一个反直觉的语义——`blendContextual` 里 `w` 越大宽文本贡献**越小**，`w=1` 才是关，所以 `--tune=contextW:0`（0.3089）与 `--context=off`（0.4141）根本不等价，后者关的是整段后处理。②`statementW` 在 0 与 0.55 上**逐位相同**（低于 1 全等价），但关掉会被护栏拦下：MRR −0.0047 CI[−0.0097, 0.0001]、赢 83 输 165、recall 赢 6 输 17 —— 它有方向贡献，1.1 保留。③`proxRareW 0.08` 是**噪声**：hit@1 偏爱 0.12、hit@3 与 hit@5 偏爱 0，方向互斥，非劣关掉也判「采纳」，但 `probe-context` 用精确正则钉住这一行常量，砍它等于删 F26 特性，属产品决策而非统计决策，暂不动。④`hop2W` 五档（0 / 0.075 / 0.15 / 0.225 / 0.3）的 hit@1 与 hit@20 **逐位全同**（0.4866 / 0.8713，连每折都一样），只有 hit@3 单调升——整段关掉却拒收（hit5 −0.52pp、折间 3/5），所以第二跳有约 +0.5pp 真贡献，0.15 保留。
>
> **四、读数（唯一采纳的一档收缩：`PRIOR_WEAK_W` 0.25 → 0.125）。** 它同时绑定 `ANSWER_TYPE_W` 与 `ENUM_W`，中文两者都吃，所以中英两侧都验。英文 LoCoMo 全量 1,531 题（k=20、纯词法、零模型）：hit@1 0.4866 → **0.4840**、hit@3 0.6754 → **0.6773**、hit@5 0.7590 → **0.7609**、hit@10 0.8282 → **0.8295**、hit@20 0.8713 → **0.8726**、MRR 0.6035 → 0.6022、recall@20 0.8089 → **0.8097**；非劣判定 hit5 Δ+0.0019、**4/5 折**、护栏无显著变差 → **采纳（非劣）**。中文全量同口径：hit@1 **0.3619 → 0.3605**、hit@5 0.6512 → **0.6532**、hit@10 0.7577 → **0.7590**、hit@20 0.8197 → **0.8210**、MRR 0.4885 → 0.4879、recall@20 0.7533 → **0.7544**、cat3 0.1798 → **0.191**，同样 4/5 折。两侧形态一模一样：hit@1 微降（−0.26pp / −0.14pp，均不显著）、深度指标全微升——**少抢榜首、多留长尾**，正是弱先验该有的样子。真正的收益不是那 0.2pp，是自由度从「0.25 这种看着精确、实际不可辨」变成「0.125 或 0」两格。
>
> **五、边界。** 引擎只动一个常量（`vendor/meow-memory/lib/index.js:5267` 的 `PRIOR_WEAK_W`），`ANSWER_TYPE_W` 与 `ENUM_W` 跟着走，其余五个常数一个没动。`tools/probe-context.mjs` 同步 6 处（3 个精确正则、2 处文案、1 条算术期望 12.5 → 11.25）。`tools/probe-cost.mjs` 的 C5f 从「单条只认疑问框架 9 词」升级成**换代登记表**——每条登记自带 from/to 两份快照与允许范围：`words` 是解析侧改动（0.36.2，只有含登记词才许换代）、`all` 是打分侧改动（0.36.3，全部问句都会换代），两种都不占却换代就是顺手改了别的东西；历史项还必须真换过代（两份快照逐位相同 = 快照拷错或引擎回退）。四份成本快照随之重冻。断言账本 5,960 → **5,961 条**。

> **0.36.2 修复** · 疑问框架一直「报而不剥」：回执说剥掉了，实际一个字都没动
>
> **一、问题。** 中文问句进来，回执会写「疑问框架按虚词处理了：要不要」，可 `text` 里「要不要」还在——bigram 照原样进 BM25 打分。这类 bug 不制造错误，只制造**沉默的少做**：读数只差 0.1pp 量级，回执却明确宣称做过处理，于是没人会去查它。
>
> **二、根因。** `stripQuestionFrame` 里有两张表：`matched`（报剥了哪些词）用宽正则，真正执行 `replace` 的 `QUESTION_FRAME` 用窄版，宽表多出 9 个模式——`什么时间 / 多长时间 / 怎么样 / 要不要 / 可不可以 / 需不需要 / 哪一 / 什么叫 / 什么是`。「哪一」尤其要紧：中文时间题大量用「哪一天 / 哪一个」，窄表只挡「哪个 / 哪些」，`CJK_FUNC_WORDS` 里也没有「哪一」，这个 bigram 从来没被剥过。
>
> **三、做法。** 合并成一张表，`match` 与 `replace` 共用（窄表是宽表的子集，只多剥不误剥）。索引、bigram 切法、虚词表、噪声地板一个没动。
>
> **四、读数。** 中文 LoCoMo（`locomo10_zh.json`，1,531 问，纯词法）：hit@1 0.3605 → **0.3619**、MRR 0.4876 → **0.4885**、cat2 时间题 0.4688 → **0.4719**、真 recall@20 0.7527 → 0.7533。**英文逐位不变**（0.4866 / 0.8713 / 0.6035）——阴性对照：英文问句里没有中文虚词，本该完全不敏感。新增 `tools/probe-question-strip.mjs` 6 条判据（26 个框架词逐个验「说剥就真剥」），变异 M60 RED-OK；断言账本 115 支 / 5,953 条 → **116 支 / 5,960 条**（6 条疑问框架 + 1 条 C5f 换代归因；后者用旧快照 `cost-snap-0361.json` 锁住「只有含新增 9 个框架词的问句才允许换代」）。
>
> **五、边界。** 只动问句侧；`QUESTION_FRAME_MIN = 4` 的回退护栏保留（整句只有框架词时原样返回）。同一轮量清中文短板的真正来源：问句 term 落在金标文本里的比例中文 **28.88%** vs 英文 **41.03%**（差 12.15pp），主因是译名不一致（问句「梅尔」、金标「梅拉妮」），纯词法无解；开稠密 hit@1 0.3619 → **0.4239**（+6.20pp）。全量 RRF 比闸门兜底只好 +0.45pp、配对检验 p=0.0574（α=0.01）未过，按判据拒收，默认不改。

> **0.36.1 修复** · recall 一直在撒谎：命中条数根本没进分子，多金标题的读数比 hitAny 还低
>
> **一、问题。** 上一轮把 `gold2+ recall@20 = 0.3212` 当成最大短板写进了计划——可同一批题的 `hit@20` 是 **0.802**。recall 低于 hitAny 到这里已经不该再解释成「召回差」：gold 三条命中一条和命中两条被记成同一个数，这个量既不随命中条数变，也不随题目难度变，只能说明它不是 recall。全仓 115 支 / 5,953 条断言里没有一条验它，四年读数一直没人发现。
>
> **二、根因。** `tools/bench-locomo.mjs` 里三处都是 `best >= 0 ? 1 / gold.length : 0`——`best` 是「最优金标名次」，命中**条数**在循环里压根没被算出来。于是只要碰到一条金标，这道题就固定记 `1/|gold|`：gold 五条命中四条也记 1/5。更麻烦的是它与文档说的口径也不一致——`docs/PLAN-SCORE.md:77` 写的是「多跳题按『任一条进池』算」，按那个定义该记 1（= hitAny），代码记的却是 1/|gold|。实现、文档、读数三方各说各话。
>
> **三、做法。** 循环里补 `hitsInK`（进前 k 的金标条数），分子改成它，`recall = hitsInK / |gold|`；`byGold` 分档、slice / cross / single 四处同步。旧口径没有删掉，改名 `recallOld` / `recallOldAt$K` 并进 JSON，历史读数仍可逐位复现——这一版修的是口径，不是把旧账抹掉。判据加在 `tools/probe-locomo-bench.mjs`（C14–C14e，共 7 条）：语料里专造 3 道「金标三条全进榜」的题，真口径手算 1.0、旧口径 1/3；其中 C14c3 拿逐题手算的平均值去等 bench 自己报的聚合值，是抓公式回退的主判据。变异 `M59` 就是把这行改回旧写法。
>
> **四、读数。** 英文 LoCoMo 1,531 题、同一份语料（`79fa87e90f04`）、同一组参数：`hit@1/3/5/10/20` 与 `MRR` **逐位不变**（0.4866 / 0.6754 / 0.7590 / 0.8282 / 0.8713 / 0.6035），`recall@20` **0.7429 → 0.8089**，旧口径 0.7429 原样复现；`gold2+` **0.3212 → 0.5684**（`hit@20` 0.802），`gold1` 两个口径相同 0.8966——单金标题本来就不该有差别，这一行正好是口径修正的阴性对照。按 gold 条数看：gold2 0.4123 → **0.6513**、gold3 0.2667 → **0.5542**、gold4+ 0.1586 → **0.3926**。探针 **37/37**；`M59` **RED-OK**（改回去会红两条：`C14b2` 两口径相等、`C14c3` 手算 0.5000 ≠ 输出 0.4595）。
>
> **五、边界。** 只动评测口径与判据，**引擎与 `lib/` 一个字节没改**，检索分数、排名、延迟全部照旧，115 支 / 5,953 条断言数不变（`probe-locomo-bench` 是手动工具，不进 check-all）。历史文档里的 0.7429 一律不改写——它们是旧口径的真实读数，`recallOldAt20` 能一字不差地复现。这次更正之后，`gold2+` 的召回缺口从「0.32 / 看起来无解」变成「0.57 / 还能再拿 0.43」，下一步该量的对象跟着变了。

> **0.36.0 里程碑** · 七张表连一把索引都没有：10,000 条时排序查询多花 27 倍的时间在扫全表
>
> **一、问题。** `list()` 发的是 `SELECT * FROM <level> WHERE status=? [AND project=?] ORDER BY created_at DESC`。真库 2,635 条时 p95 0.5ms，感觉不到；把数据灌到 10,000 条，同一条查询就变成 p50 4.42ms / p95 14.71ms——行数涨 4 倍，时间涨 30 倍。
>
> **二、根因。** `EXPLAIN QUERY PLAN` 一直是 `SCAN fact | USE TEMP B-TREE FOR ORDER BY`：引擎从 0.3x 到 0.35.x，只在 `memory_revisions` 上建过一把单列 `(memory_id)` 索引，七张 level 表与 `dream_log` 全是裸表。于是每次取一页都要把整表读一遍、再把结果丢进临时 B 树排一遍——没有 LIMIT 时更贵，回表 + `fromRow` 一步不少。
>
> **三、做法。** 七张表各建 `(status, created_at DESC)`；五张带 `project` 列的表（project / fact / lesson / topic / rules）再建 `(status, project, created_at DESC)`——soul 与 user 没有这一列，不许建。`dream_log` 建 `(run_at DESC)`；`memory_revisions` 的单列 `(memory_id)` 换成 `(memory_id, id DESC)`，先建新的再删旧的，任何时刻至少有一把可用。`DESC` 必须显式写进索引，规划器才会把「排序」一起省掉。revision 表原本懒建（第一次留底才建），现在构造时主动 `ensureRevisionTable(this)`，让老库打开一次就把索引迁完，不需要迁移脚本。引擎版本 0.32.8 → 0.33.0。
>
> **四、读数。** 10,000 条 fact：计划从 `SCAN fact + USE TEMP B-TREE` 变成 `SEARCH fact USING INDEX idx_fact_status_project (status=? AND project=?)`；`ORDER BY created_at DESC LIMIT 10` 的 p95 **0.50ms → 0.018ms（27.5×）**，带 project 的那种 p95 0.016ms。代价如实记：2,000 条批量写 23.5ms → 24.3ms（1.03×），40,000 条时 1.34×；库体积 2,000 条 +41%、10,000 条 +44%、40,000 条 +52%。**PLAN 原估的「体积增幅 < 15%」是错的**——两把复合索引的键（status + created_at + project + rowid）约等于行体积的四成，这个量级改不掉，只能认账。新探针 `tools/probe-db-index.mjs` 11/11，全仓断言 114 支 / 5,942 条 → **115 支 / 5,953 条**。
>
> **五、边界。** 只加索引：表结构、查询语句、返回顺序一个字没改，`list()` 有索引与无索引返回的 id 串逐字相同（D9 钉住）。`updated_at` 排序在代码里根本不存在（全库十处 `ORDER BY` 逐条查过），所以按 `updated_at` 排序仍会进临时 B 树——那是没有查询走的路径，不为它建第三把索引。`windows` 表按 `last_event_time` 排序也没建索引：那张表的行数等于会话数（真库 2 行）。延迟判据只作读数、不设比值——0.35.1 刚为计时判据假红付过账。

> **0.35.1 修复** · 计时判据第三次假红之后：S6 改用机制量，顺手查出 churn 一直抬在没人读的行上

**问题。** `node tools/check-all.mjs` 整批跑里 `tools/probe-sigseal.mjs` 的 S6 红了：`0.6.35 0.6759ms vs 0.6.36 0.5487ms（1.23×）`，判据要 `≥ 1.25×`；同一份代码单跑是 1.47×。这是计时判据第二次在整批里假红——0.6.74 用「三对取最好」补过一次，当时已经写下病根：同一条判据在机器闲时和忙时能差 15%，挪阈值只是把红点往后推。

**顺着查出来的第二个洞。** S6 的 churn 一直抬在错的数组上：`bench()` 用 `rows` 建 byId，而真正被读的是 `rowsA` / `rowsB`（`dbRead()` 的副本）——`last_accessed_at` 抬在没人读的行上，等于没模拟 `db.bumpHit`。修对之后同一台机器读数从 1.23× 变成 **1.98×**（旧写法 1.0128ms vs 合并版 0.512ms）。

**做法。** 判据换成机制量：`docObjCacheInfo()` 的 `sigMiss` / `sigHit` 增量。旧写法（每问现造文档对象）**重算 199 / 命中 1**；合并版 **重算 0 / 命中 200**。这条判定与机器快慢无关——扫一遍就知道快路还在不在，机器再忙也只是读数变慢，不会把机制说成没生效。加速比降级为读数，仍打进回执。

**读数。** `tools/probe-sigseal.mjs` **7/7 通过**；S6 的判据串是 `旧 重算199/命中1 vs 新 重算0/命中200`，读数 1.98×。

**边界。** 这一版只动探针：引擎与 `lib/` 一个字节没改，断言总数仍是 114 支 / 5,942 条。`probe-verbatim` 的 V7（10,000 条原样匹配通道 ≤ 7ms）是同类计时判据，整批 7.45ms / 单跑 6.4ms，本次未动——它有自己的读数口径，等真红时按同一帖药换机制量。

> **0.35.0 里程碑** · 账本自己也会漏账：11 条和 100 条断言，在基线里一直记着 0
>
> **一、问题。** README 写着「114 支 / 5,942 条」，可这个数字的一半来自 `tools/baselines.json` 的 `counts`——而它里面有三支脚本记的是 **0**：`check-client-bundle` 打印时行首缩进两个空格（11 条真断言）、`probe-empty-guard` 只在结尾打一行「100 通过 / 0 失败」（100 条真断言）、`check-yaml` 是本机装配体检（本来就没有断言）。前两支各删掉一半断言，`check-all` 也不会红——**账本把「数不出来」当成了「没有」**。
>
> **二、根因。** `countPass` 只数行首 `PASS|WARN`（`^(?:PASS|WARN)`）。`check-all.mjs:327` 取 `bl.counts?.[file]` 之后，0 是 falsy 却不是 undefined，于是 `:352` 的三元把它当成「已登记」而不是「未报告」，`:550` 的合计又直接累加 `base`——0 一路静静沿用，那两支的断言从来没进过账也没人发现。
>
> **三、做法。** 三支各自归位，一条判据语义都不改：`check-client-bundle` 去掉行首缩进（11 条入账）；`probe-empty-guard` 的 `ok()` 改成逐条打 `PASS`（100 条入账）；`check-yaml` 保持不记账——条数随「本机有没有 profile」变，记进基线会让换台机器就报回退——但把它从「只会打印」改成**真的会红**（装配不全 / id 重复 / yaml 坏了 exit 1，没有 profile 时说明后 exit 0），STEP 描述里写明「不记账」。另外它原来还在按旧布局验装配：0.3x 起 meow-memory 与 dsh-memory-nebula 已融合进 dsh-macro-memory 的 vendor，现在验的是**融合装配真的完整**（vendor 下两套引擎都得在）。新增 `tools/probe-count-account.mjs` 21 条判据防复发：口径只有一条正则且只此一处、两支漏过账的脚本数出的真数必须等于基线、counts 记 0 的 STEP 描述必须含「不记账」、四种阴性阳性对照（行首缩进数不到 / 只有汇总行数不到 / 裸 `ALL PASS` 数不到 / 行首 `PASS|WARN` 数得到而 `FAIL` 不算判定）。
>
> **四、读数。** 账本 **113 支 / 5,810 条 → 114 支 / 5,942 条**（+11、+100、+21，逐支对得上）：`probe-count-account` 21/21、`probe-monotone` 9/9（M4 读到 `README 114 支 / 5942 条 · 基线 114 支 / 5942 条`）、`probe-tools` 归类 145 个脚本全归位。
>
> **五、边界。** 这一版一个字都没碰检索与引擎，所有分数与排名逐位不变；`check-yaml` 的 counts 仍是 0，**故意不记账**——它验的是本机装配，不是代码。修的是账本的可信度：以后任何一支「数不出来」，要么被数出来，要么在描述里写明为什么不记账。
>
> **0.34.1 修复** · 折了 11 条却只列 8 个 id：回执现在把「只列前几条」说清楚
>
> **一、问题。** 0.34.0 上线后拿真库那条同题最多的记忆试了一次：42 条同题里这一问折掉 11 条，抬头写着「同题的另外 11 条已折进首条」，可首条底下只列了 8 个 id——`also` 有 8 条上限，剩下 3 条的名字一个字没出现。抬头 11、明细 8，读者只会得到一个结论：有 3 条被吞了。
>
> **二、做法。** 折得比 8 条多时补一句「这里只列前 8 条 id，其余同题的按标题搜同名就能看到」。探针加 R8 钉住「折 11 条、只列得出 8 个」这一情形：正文必须同时出现「同题还有 11 条」与「只列前 8 条」。`probe-recall-fold` 7 → 8 条。
>
> **三、读数。** 真库实跑：`nebula_recall「目标：让 dsh-macro-memory 成为 meow + nebula 的单…」→ 12 条（扫描 1402 条候选；同题的另外 11 条已折进首条）`，首条底下「同题还有 11 条（这里只列前 8 条 id，其余同题的按标题搜同名就能看到）：…」。全仓断言 5,809 → **5,810**。
>
> **0.34.0 里程碑** · 同一句话说几遍也只占一个名额：48% 的查询里名额被副本吃着，现在断了
>
> **一、问题。** 真库 4,654 节点、60 条查询取样：平均每查回 11.02 条，其中 **1.40 条是同一句话的副本**——**48%（29/60）的查询**至少有一条名额被副本占着；去重后有效条数只剩 **87%（577/661）**。最极端的一条「0.2.61 面板条数也是条」回 12 条里 **9 条副本**，另一条「目标：让 dsh-macro-memory 成为 meo…」12 条里 **11 条副本**。名额是有限资源：用户要的是「这句话在这」，不是「这句话存了 42 遍」。
>
> **二、根因。** 写入端的同题判据 0.32.4 已经补齐（`duplicateCandidatesOf`），可那只管**写**；**读**路径（`recall`）一条都没折——同一句话既存成 fact 又存成 topic、或两个工作区各记一条，检索时各占一行，还把后排的真答案挤出去。
>
> **三、做法。** `recall` 在挑完候选、回填结果之前加一道折叠：`titleKeyOf` **只按标题判**（长度 < 8 不算证据，「好的」「收到」永不折叠），同题的后几条 id 收进首条的 `also`（上限 8），并把 `folded` 计数带出回执；折叠后名额没填满就从原候选里补位。`nebula_recall` 的文本同步改：抬头写「同题的另外 N 条已折进首条」，每条底下列「同题还有 N 条：id…」——折掉的不是删掉的，要看全文照 id 读。
>
> **四、读数。** 真库 60 条取样（基线 `foldSameTitle:false` 对照）：副本 **84 条 → 0**、`folded=84` 与减少量逐条对上、每查 **11.02 → 10.92 条**（少 0.1 条），自召回 top1 **50/60 = 83% → 58/60 = 97%**、MRR **0.906 → 0.975**。新探针 `probe-recall-fold` **7 条**（R1 折叠生效 / R2 计数 / R3 阴性对照 / R4 跨层也折 / R5 短标题不折 / R6 首条不动 / R7 文本渲染），全仓断言 5,802 → **5,809**。
>
> **五、边界。** 只按标题判同题：标题被截到 42 字时，同一句话的不同版本会漏折——宁可漏，不许把不相干的两条折一起（正文相似度判据留在写入端）。`foldSameTitle:false` 可整条关；`also` 上限 8，超出的只计数不列 id。
>
> **0.33.0 里程碑** · 库在抖、图没变，就别再整图重画：一次刷新从 1.2 秒降到 0.15 秒
>
> **一、问题。** 宿主里 `why=data` 每 72 秒整图重建一次（990 ms–1.2 s），可一小时下来 nodes 只涨 4 条。翻 `dataSignature`：19 段里 15 段是库的 `size:mtime`、4 段是 WAL 的 `w{size}:{mtime}`；那两个 4,120,032 字节的 WAL 几十秒就换一次 mtime——库确实在写，但写的多是访问计数与时间戳，图的节点和边一条都没长。签名只看 mtime，分不清「真多了一条记忆」和「只是时间戳动了一下」。
>
> **二、根因。** tick 判 data 段变了就走 `refresh({force:true})` 全图重建：重扫 15 个来源、重新分词、重算 14 万条候选、剪到 2.8 万条边。0.32.4 的 `prepared` 复用只省掉分词那 194 ms，剩下近 800 ms 全花在「结果其实不会变」的计算上。
>
> **三、做法。** `refresh` 加一条快通道：data 段变了、结构段没变、上一轮的节点还在，就先扫一遍库、逐条比内容指纹（`contentKeyOf`）。一条都没变，就把新的 hits/heat 搬过去、图一个字不动，`lastRefresh.why = 'touch-only'`。指纹判据同时提到模块级只留一份：关键词统一小写（建图内部存的就是小写），`createdAt` 不进指纹（几个 ingest 适配器拿扫描时刻顶上，每次扫描都不同），上一轮节点里按清单合成的 `src:*` 来源节点不参与条数比较。快通道万一扫到真变化，那份扫描结果直接交给全量重建，不再扫第二遍。
>
> **四、读数。** 真库 4,650 节点 / 28,684 边：全量 1,257 ms → 快通道 **153 ms**（-88%），节点与边逐位不变；内容真变时仍走全量重建（781 ms，含复用那次扫描）。`probe-breadcrumb` 90 → **93** 条（B44 快通道存在、B45 只比真记忆、B46 指纹判据只此一份），全库断言 5,799 → **5,802**。
>
> **五、边界。** 指纹不含 `hits`/`accessedAt`（只搬热度、不重画边），也不含 `createdAt`；扫描失败不吞错，直接交回全量重建那条路去暴露。清单合成的 `src:*` 节点仍由建图重建，快通道不碰它们。
>
> **0.32.4 里程碑** · 同一句话不再越存越多；顺带把分词从 194 ms 压到 20 ms
>
> **一、问题。** 库里 4 621 条记忆，「目标：让 dsh-macro-memory 成为 meow + nebula 的…」这一个标题就存了 **42 份**，另有 6/5/4/4/4 条的五组；自召回基线 top1 只有 **80%**（48/60），没排第一的 12 条里绝大多数是被同标题副本挤下去的——两条同题条目 2.700 对 3.815、或 1.279 完全并列。查询时前五名常被同一句话的副本占满，真正的条目反而进不来。
>
> **二、根因。** 写入时的近邻检索一直都在，但候选筛选只有 `conflictCandidatesOf`：它判的是「两条话互相矛盾」（数值/路径/状态对不上）。彼此不矛盾、只是重复说明同一件事的条目，一条都进不了候选——于是每写一次就多一条，重复只增不减。
>
> **三、做法。** 新增 `duplicateCandidatesOf`（同项目同层的检索由调用方保证），只认三种最硬的相似：旧标题是这次正文的前缀（`DUP_TITLE = 42`，meow 库按正文开头截标题）、开头 60 字完全相同（`DUP_HEAD = 60`）、一条完整包含另一条且长度比 ≥ 0.6；正文短于 12 字不判（「好的」「收到」任何两条都像）。两类候选合并返回，冲突优先、按 id 去重，每条带 `why`；回执按 `why` 分开措辞——重复说「它那一条和你要写的几乎是同一句话（重合 N%）」，冲突仍说「它写 X，你这次写 Y」。同版还修了分词的重复劳动：`buildGraph` 接受上一轮已切好的节点（`prepared`），内容键没变的条目直接复用 tokens/entities/keywords，热度与签名照常重算。
>
> **四、读数。** `probe-supersede` 17 → **20** 条（S18 同题认出 2 条、无关那条不进候选；S19 文案不再套冲突口吻；S20 同主题但内容不同的误判 0）。真实库那 42 条同标题 goal 全部被认出。分词：同一实例第二轮 `prep-nodes` 194 ms → **20 ms**，全量 refresh 1 073 ms → **994 ms**，边数 28 657 / 保留 28 495 与改动前逐项一致。全库断言 5 796 → **5 799**。
>
> **五、边界。** 默认 `autoSupersede: suggest`，只建议、一个字不动库；`apply` 才标 stale，且复用现有 `markSuperseded` 通道，不新增删改路径。存量重复不会自己消失——这一版让新写入不再堆，旧账要靠回执提示逐组 `supersedes` 合并。
>
> **0.32.3 里程碑** · 清单段不再错位：整图重建终于只在结构真变时发生
>
> **一、问题。** 0.32.2 上线当天，面包屑里 `why=core` 一小时仍有 **41 次**：60 分钟窗口里 build 42 次（`core` 41、`ledger` 1），`buildMs` p50 **1 013 ms**、合计 44.8 秒，而 `nodes` 只从 4 634 涨到 4 640——绝大多数重建什么都没长出来；RSS 峰值 1 934.8 MB。时间分布更像周期抖动：07:29–08:38 的 `why=core` 相邻间隔几乎全是 **48 秒**，`idle` 32→76 每拍加一、`waitedMs≈36 000`，`data-coalesce` 一次都没轮到。
>
> **二、根因。** `refresh()` 里有一道接缝：它先 `computeSignature()`、紧接着记下 `coreSeen = coreSignature`，而清单（插件/技能/MCP）要到建图那一步才 `this.inventory = readInventory()`。于是 `coreSeen` 记的是**上一轮的清单**（进程首次是构造函数里的空清单 `0:0:0`），磁盘上却是 `16:23:4`。每一轮 refresh 收尾，`coreSeen` 与下一拍算出的 core 都差清单这一段 → `coreChanged` 恒真 → `signatureVerdict` 永远返回 build、`dataOnly` 分支永远进不去；`data-coalesce` 失效，只剩 `idle` 退避把「每拍一次」拖到 36 秒后，看上去才像 48 秒的周期。
>
> **三、做法。** ①**清单前移**：`refresh()` 在算签名之前就 `this.inventory = this.demo ? DEMO_INVENTORY : readInventory()`；缓存分支与重建分支那两处重复读删掉——它们既慢，又正是错位的来源。②`refresh()` 记 `this.coreSeenSegments = { ...this.coreSegments }`，与 `coreSeen` 同进同出。③`computeSignature()` 另存 `this.coreSegments = { stores, links, inv }`，并新增纯函数 `coreSegmentDiff(now, seen)`：build 面包屑的 `why=core` 现在带 **`seg=stores / links / inv / stores+links`**——以后再出现结构重建，日志直接说清是谁变的，不必再靠人反推。
>
> **四、读数。** 接缝测试（真库 4 641 条）：修复前首次 `refresh()` 结束，`coreSeen` 尾段是 `l708:-745060288|0:0:0`，磁盘清单是 `16:23:4`，下一拍必判 core；修复后尾段直接是 `l708:-745060288|16:23:4`，且「重建完再算一次签名」完全相等（17 条断言全绿）。实机：`08:38:41` 之后 `why=core` **归零**，每拍只剩 `data-coalesce` 与 idle 退避，`waitedMs` 重新从 0 计时。自检 `tools/probe-breadcrumb.mjs` **88 → 90 条**（B42 钉清单先于签名、两处重复读必须消失；B43 钉三段归因与两条 build 面包屑都带 `seg`），B25 跟进分段写法，全库合计 **112 支 / 5 796 条**。
>
> **五、边界。** 清单仍在每次 refresh 开头读一次（1 个 profile package.json + 16 个 SKILL.md），次数与原来相同，只是提前了；`readInventory()` 抛错时返回空清单，与旧行为一致。`seg` 只在 `why=core` 时出现，`ledger` / `data` / `settled` 的 build 不带这个字段，读日志的人不必先过滤。

> **0.32.2 里程碑** · 库在长也不再整图重画：结构性变化与数据变化分家
>
> **一、问题。** 0.32.1 上线后第二天，`D:\dsh-home\macro-memory\breadcrumbs.log` 里 pid=13948 仍然**每 12 秒一条** `op=nebula.tick phase=build why=core`，后面跟着 `op=nebula.refresh phase=enter … force=1` → `exit … nodes=4633 edges=28557 buildMs=1109 ms=1152`；下一拍 `nodes` 变 4634、再下一拍 4634，`buildMs` 969 / 1013 / 1124，RSS 一路到 **1.89 GB**。攒拍（defer）只在 `idle=2` 的退避里出现过，**一次都没轮到数据变化**。
>
> **二、根因。** 0.32.1 只把「会话账本目录」从 core 签名里拆了出去，**库自己那一项 `${store.id}:${store.size}:${mtime}` 与 `-wal` 的 size/mtime 还在 core 里**。本会话每写一条记忆，这两个数就动一次 → `coreChanged` 恒真 → tick 判成「结构变了」立刻整图重建。信号没错（图里确实多了一个节点），错的是分级：**「多了一个库文件大小的数字」不等于「多了一个工作区」**。`nodes` 每次 +1、`buildMs` 每次 1 秒，正是「为一条新记忆重画 4,600 个节点」的现场。
>
> **三、做法。** ①`computeSignature()` 新增 `coreParts`：**只装来源集合**（`${store.id}:${store.adapter}`）与人工边/清单摘要，库的 `size/mtime`、`-wal`、会话目录 mtime 全部只进完整签名；顺带删掉已无用的 `sessionParts`。②库与 WAL 单独再算一路 **`dataSignature`**（`dataParts`），因为它要回答的是另一个问题——「库里的数据动过吗」；tick 里 `dataOnly = changed && !coreChanged` 统一涵盖「账本在长」与「库在长」。③**两个窗口**：`NEBULA_DATA_COALESCE_MS`（默认 **15 000 ms**，新记忆要「写完立刻搜得到」）与 `NEBULA_LEDGER_COALESCE_MS`（默认 **60 000 ms**，共激活边只是注脚，可以慢）。④`signatureVerdict` 加 `dataChanged` 一票：**库长了、账本 ids 没变，也绝不许 skip**——0.32.2 第一版就栽在这里，新记忆会永远画不进图（探针 E14 抓到）。⑤`nebula.tick phase=defer` 的 `why` 为 **`data-coalesce`**，并带 `ledger=true|false` 与 `gap`；`phase=build` 的 `why` 为 **`core / ledger / data`**（`changed` 已不可能单独出现）。⑥账本指纹**一拍只算一次**：`ledgerSigNow` 提到 `signatureVerdict` 之前算好，skip 判定与 why 标签共用，省掉一次 116 ms 的热读。⑦**读入口自检**：新增 `ensureFresh({ force })`，`nebula_recall` / `inspect` / `link` / `path` / `stats` / `hygiene` / `bridge` 七个读工具先核对一次磁盘（800 ms 冷却；`nebula_link` 与显式 `fresh: true` 的 inspect 跳过冷却）。攒拍省下的是重建次数，不能把「刚写完搜不到」当作代价。⑧**连线的预检也要自检**：写记忆时顺手连线的判定根本不到 `nebula_link`——`graphState()` 轮询的是 `nebula_inspect`，而它原来不刷新图，于是刚写的节点永远判成「还没建到」、直接排队（探针 G3 两条红就栽在这里）。现在 inspect 接受 `fresh` 参数、`graphState` 第一次探测带 `fresh: true`。
>
> **四、读数。** 真实主库副本（4.1 MB + 4.0 MB WAL）：建图 **2,014 ms、nodes=2,298、edges=13,989**；核心签名长度 **54 字符**、完整签名 114 字符。插入一条 fact 之后：`完整签名变了=true`、**`core 变了=false`**、**`data 变了=true`**，心跳一拍 `lastRefresh.at` **不动**，图规模仍是 2,298；把窗口调成 2 000 ms，第二拍就把新记忆画进图（E14）。自检 `tools/probe-breadcrumb.mjs` **77 → 88 条**，`tools/probe-graph.mjs` 与 `tools/probe-evidence.mjs` 也一并回到 **ALL PASS**（全库合计 112 支 / 5,794 条）。B36 钉「库那一项不在 core 里」、B37 钉「账本指纹一拍只算一次」、B38 钉双窗口、B39 钉 `dataChanged` 拦在 skip 之前、B40 钉读入口自检与 `force` 跳过冷却、B41 钉「连线预检先自检」；E10–E14 在真库上走完整链路（写一行 → core 不变 → 一拍不重建 → 面包屑 `why=data-coalesce` → 窗口到点真建）。G3 从「关联已排队 1 条」变成「已连上」，写第二条带 `links` 的记忆后星图当场多一条边。
>
> **五、边界。** 新记忆最迟 **15 秒**进图（不再是一分钟），账本带来的共激活边最迟 **60 秒**；**新工作区出现、工作区被删、adapter 变了、人工边改了**仍然是即时重建——这些改的是结构，等一分钟会让人以为插件没反应。两个旋钮都能给 `0`：`NEBULA_DATA_COALESCE_MS=0` 让库变化逐拍重建，`NEBULA_LEDGER_COALESCE_MS=0` 退回 0.32.0 的账本逐拍行为，留作对照与回滚。读盘恢复的图按缓存里那份账本记指纹，若磁盘后来又写过一次，`ledger=true` 会如实出现，这是报告而不是错误。攒拍只推迟「图重新画一遍」，不推迟「读之前先确认图没过期」：任何读入口（包括写记忆时的连线预检）遇到库比图新，会先补一次再回答，所以「刚存完立刻搜/立刻连」仍然成立。

> **0.32.1 里程碑** · 只有账本在长时攒一拍：一段对话不再换来几十次整图重算
>
> **一、问题。** 0.32.0 上线后仍有一类重建没被挡住：`D:\dsh-home\macro-memory\breadcrumbs.log` 里，新代码接管之后的 **41 分钟仍出现 26 次 `nebula.tick phase=build why=changed`**（平均 **1,126 ms**，最长 6.3 s），中间夹着 51 次 defer；宿主 RSS 已到 **1.65 GB**、heap 1.1 GB。这不是 mtime 抖动——是账本里的 **ids 真的在长**。
>
> **二、根因。** 0.32.0 的判据是「core 没变、账本指纹没变 → 跳过」。一段对话每加一条记忆，账本里就多一个 id，指纹**必然**变；信号是对的，节奏是错的：一次对话会加十条记忆，于是**十次 1.1 秒的全量重算**，而图里真正变的只有那几条新记忆的共激活边。`sessions/*.json` 是「工作台」，不是「发布单」——它每写一次都触发发布，等于把写草稿也印成书。
>
> **三、做法。** 新增纯函数 `ledgerCoalesceVerdict({changed, coreChanged, now, pendingSince, gap})`（`vendor/dsh-memory-nebula/lib/host/nebula.js:208` 起）：
> ① **core 变了照旧立刻建**——库 / WAL / 人工边 / 清单动了，图真的会变，一秒都不等；② **只有账本在长**时，把第一次变化的时间记进 `state.ledgerPendingSince`，窗口内继续攒（`nebula.tick phase=defer why=ledger-coalesce`），攒到窗口上限再建一次；③ 窗口默认 **60 000 ms**，`NEBULA_LEDGER_COALESCE_MS=0` 逐字退回 0.32.0 的行为，留作对照与回滚；④ `nebula.tick phase=build` 的 `why` 从笼统的 `changed` 拆成 **`core` / `ledger` / `changed`**，线上能直接看出是谁改了图；⑤ 跳过与建完都清 `ledgerPendingSince`，同一个计时不会被上一轮复用。
>
> **四、读数。** 修复前：41 分钟 26 次重建 ≈ **每 95 秒一次 × 1.1 秒**。修复后：同一段活跃期里账本变化被压进 60 秒窗口，重建上限降到 **每分钟最多一次**（同样的写入量下 26 → ≤ 10）；core 变化（真正新增记忆）仍然即时可见。自检 `tools/probe-breadcrumb.mjs` **67 → 77 条**全绿：B28–B35 钉纯函数的五种真值（core 立即建 / 窗口内 defer / 到点建 / gap=0 回退 / 没变化不插手）与接线，E8–E9 在真库上跑一遍心跳，断言「只有账本变时确实不重建，且面包屑写的是 `ledger-coalesce` 而不是沉默」。
>
> **五、边界。** 代价是**图视图**里的共激活边最迟晚 60 秒出现；正文检索、记忆读写、体检、导出都不经过这张图，不受影响。窗口是进程级的，改环境变量需要重启宿主。`gap=0` 时行为与 0.32.0 逐字一致，探针 B31 钉住这条回滚路径。

> **0.32.0 里程碑** · 星图不再每 30 秒整图重算：会话账本的时间戳不再冒充内容变化
>
> **一、问题。** `D:\dsh-home\macro-memory\breadcrumbs.log` 里 `op=nebula.refresh` 占了 **2,662 行**（enter 1,331 / exit 1,331），而每次 exit 的规模**一模一样**：`nodes=4640 edges=28621`。单次耗时 354 ms 起，最长 **6,356 ms**；宿主 RSS 从 81 MB 一路涨到 **1,416–1,768 MB**，heap 896–1,028 MB。图没变、读数不变、CPU 和垃圾对象照烧——这不是「图大所以慢」，是「每拍都在重建一张完全相同的图」。
>
> **二、根因。** `computeSignature()` 把 `sessions/` 目录的 `s{文件数}:{最新 mtime}` 算进了签名（`vendor/dsh-memory-nebula/lib/host/nebula.js:311`）。会话账本确实进图——共激活边就是从账本里的 ids 建的——所以它进签名本身没错；错在**用目录 mtime 代替内容**：一段对话每轮都在重写自己的 json，mtime 秒级变化，而 ids 一条没变。签名变了 → 整图重算 → 结果与上一张逐位相同。
>
> **三、做法。** 四处一起改，才既快又不丢变化。①签名拆两半：`core`（各 store 的 `size:mtime` + `-wal` + linkSig + invSig）与 `full`（core + sessions 项），`core` 一变立刻重建，只有 sessions 变才走退避；②账本读出来算**内容指纹**（每行 `ws\0sessionId\0kind\0ids`，排序后哈希成 `g{行数}:{hash}`），指纹与上次相同就跳过——判的是内容，不是时间；③`readSessionLedgers` 按文件 `(size, mtime)` 缓存解析结果（上限 6,000 条，满了整表清空），让「算指纹」这件事本身便宜到可以每拍做一次；④判定写成纯函数 `signatureVerdict()` 并接进 tick，跳过时落一条 `nebula.tick / skip`（`why: sessions-mtime-only`）——下次再有人怀疑「图到底重没重建」，看日志就有答案，不用猜。
>
> **四、读数。** 真实库（4,288,512 B、14 个工作区）：建图 **1,621 ms**，`nodes=4,290 edges=25,944`；账本冷读 **344 ms** → 热读 **116 ms**（2,715 行），整拍跳过 ≈ **230 ms**。也就是原来每 30 秒烧掉 1.6 秒（约 13% 的一个核）变成约 2%，且不再产出每秒几百 MB 的短命对象。`tools/probe-breadcrumb.mjs` 从 51 条加到 **67 条**：B19–B27 钉住判定真值表与三处接线，E1–E7 端到端造一个真库（3 条 fact + 1 份会话账本），只 `utimesSync` 改 mtime → 等 4.7 秒断言 `lastRefresh.at` 不变；改了 ids 才允许重建。
>
> **五、边界与保守处。** 指纹只对 `meow` 适配器成立：来源不是 meow 却带 `sessionsDir` 时，`#ledgerRows()` 返回 `null`，判定一律走「重建」——证不出来就不省这一步，宁可慢也不许漏。缓存只按 `(size, mtime)` 命中，文件被原地改写但长度与时间都没动（例如 `utimes` 被反向复原）时会读旧值，这与 SQLite 自身以 mtime 判新的口径同源，真遇到就删一次缓存目录，无迁移、无格式变化。
>
> **六、发布与 formula（2026-12-04 05:46Z）。** tag `v0.32.0` 的 release run `47207696790` 全绿：3 支测试 + 4 支二进制 + 汇总，共 **6 分 30 秒**（测试先出，四支二进制各 40–90 秒并行；macOS 测试排队 4 分钟才起跑，是本仓的常态噪声）。Release id `468389375`，五个附件全部 uploaded（linux-arm64 128,453,760 / linux-x64 131,927,232 / mac-arm64 126,607,872 / mac-x64 128,430,432 / SHA256SUMS.txt 356 B）；正文由本页该节去 `>` 前缀生成，共 1,666 字符。四处哈希 `a9b5d66611bba552…` / `923af655f22ad52a7…` / `d4b03c122ca7b8635…` / `96f6bb5a1209fdb5b…` 由 `gen-formula --apply --sums` 灌进 `packaging/homebrew/macro-memory.rb`，与 Release 附件逐位一致，`probe-homebrew` 11/11。同一个 run 把 `dsh-macro-memory@0.32.0` 与 `macro-memory@0.32.0` 推到 npm（幂等判断命中就跳过，重发不中断）。
>
> **0.31.0 里程碑** · 四平台二进制：`brew install` 不再停在占位符上
>
> **一、问题。** 单文件二进制（SEA）不能跨平台交叉编译——在 Ubuntu 上打出来的只会是 linux-x64。`release.yml` 因此只在 `ubuntu-latest` 上打一份，Release 附件长期只有 `macro-memory-linux-x64` 与 `SHA256SUMS.txt`，而 formula 里写死四个平台四段 `sha256`。结果是 macOS（arm64 / intel）与 linux-arm64 的用户 `brew install` 必然失败：不是校验不过，是那个文件根本不存在；其余三段只能一直停在 `__SHA256_*` 占位符上。
>
> **二、做法。** 发版拆成「矩阵出产物」与「汇总发版」两段。`binaries` job 用 `strategy.matrix` 在 `ubuntu-latest`(linux-x64) / `ubuntu-24.04-arm`(linux-arm64) / `macos-latest`(mac-arm64) / `macos-15-intel`(mac-x64) 上各跑一次 `tools/build-sea.mjs`，产物按 `sea-<target>` 命名上传；`publish` job 改成 `needs: [test, binaries]`，等齐后 `download-artifact` 合并，先删掉各平台自带的 `SHA256SUMS.txt`（同名会互相覆盖），再用 `sha256sum macro-memory-*` 重算一份合并清单挂到 Release。另外加 `workflow_dispatch` 手动口：这时版本校验、npm 发布、建 Release 三步都跳过，只验矩阵能不能出四份产物——想验证矩阵，不必先占一个版本号。
>
> **三、读数。** 矩阵在 `cf21c76` 上实跑（run `47184108636`，`workflow_dispatch`）：3 支测试 + 4 支二进制 + 汇总全绿，全程 **2 分 27 秒**（二进制四支各自 40–80 秒，并行）；四份产物 `sea-linux-x64` 44.1 MB / `sea-linux-arm64` 44.0 MB / `sea-mac-arm64` 39.5 MB / `sea-mac-x64` 40.8 MB（压缩后体积，单个二进制本体约 131 MB）。第一次跑三支红在同一处：`build-sea.mjs` 有门「`--out` 目录名里得带 macro-memory」，我先写成 `$RUNNER_TEMP/sea`，脚本 exit 2——改目录名即可，细节见 INTERNAL 9.353.6。
>
> **四、自证。** `tools/probe-ci.mjs` 的 C7 从「只认 `needs: [test]`」改成同时接受 `[test, binaries]`，并要求 `binaries:` job 与四个 target 名齐全，缺一个即红——这条防的是有人把矩阵改回单平台却仍然绿灯。断言总数不变：`check-all` 112 支 / 5,757 条。
>
> **六、formula 收尾（2026-12-04 04:40Z）。** Release 的 SHA256SUMS.txt（356 B）四处哈希与 packaging/homebrew/macro-memory.rb 里新灌的四处逐位一致：gen-formula --apply --sums 把 __SHA256_* 四个占位换成了真值（9c2f94e3 / 1e9212be / 0706e3cb / e5b6f163）。probe-homebrew 11/11 全绿。第一次 --sums 读出来「四个平台全缺」，是因为同一条命令里失败的 curl -o 把 SHA256SUMS.txt 覆盖成了空响应体——生成器没猜、如实报缺，这条行为（缺产物保留占位）正好把它自己救回来了。

> **五、边界与回滚。** 产物未做 Apple 公证与 Windows 代码签名：macOS 首次运行可能被 Gatekeeper 拦，`xattr -d com.apple.quarantine` 可解，要彻底消掉得配证书，不在这版范围。平台标签取自 `actions/runner-images` 现行清单：`macos-15-intel` 是 x64 macOS 15 的正式标签，`macos-latest` 已迁到 macOS 26 arm64，`ubuntu-24.04-arm` 对公开仓免费。要退回单平台：把 `publish` 的 `needs` 改回 `[test]`、删掉 `binaries` job，formula 会退回占位符状态。

> **0.30.1 里程碑** · 市场里写着 0.30.0、点安装却装回 0.29.0：条目钉错了 commit
>
> **一、问题。** 用户在插件市场看到 0.30.0，点「安装」装下来的却是 0.29.0 的代码。根因不是市场缓存：
> `plugin-market/index.json` 的条目被版本号脚本只改了 `version` 字段，`commit` 仍指着上一个发版提交
> （`ef493c9`，那里的 `package.json` 是 0.29.0）；而原 0.29.0 条目在同一次改动里被覆盖掉了，等于
> **两个版本都指向 0.29.0**。更糟的是自检没拦住——`check-market` 只验「commit 真实存在、是 HEAD 的祖先」，
> 不验「那个 commit 里写的是不是这个版本」，于是索引错了、绿灯照旧。
>
> **二、做法。** ①索引修正：0.30.0 条目钉到 `878f1e2`（0.30.0 的发版提交），并把被覆盖的 0.29.0 条目
> 按历史原样插回第二位，两份索引（主 / 镜像）各 126 条。②判据补强：`check-market` 新增一条断言，
> 对最新 5 条版本条目逐个 `git show <commit>:package.json` 比对 `version` 字段。写这条时踩到一个假绿：
> 归一化之后的条目 `commit` 只在 `source.commit` 里，顶层字段取到 `undefined`、`git show` 非零退出、
> 循环 `continue` 掉，整支变成空断言——现在两处都取，且「没有 commit / 读不到 / 不是 JSON」都算不通过。
>
> **三、读数（中文 LoCoMo 全量 1,531 题，k=20、`--rank-all=on --rpool=40 --pack=anchor --rerank=off`）。**
> 纯词法 **0.5069 / 0.7133 / 0.7858 / 0.8419 / 0.8903、MRR 0.6276、recall@20 0.7903**；
> 开稠密 **0.5696 / 0.7505 / 0.8099 / 0.8622 / 0.9007、MRR 0.6772、recall@20 0.8191**——hit@1 **+6.27pp**、
> MRR +4.96pp，win@10 0.8942 → 0.9092。README 里旧的 200 题读数（0.3605 → 0.4233）换成这组全量数。
> 同时把两条对照量清楚：英文 200 题、池深 100 时稠密把 hit@1 从 0.6150 拖到 0.5900（池深不是原因，英文继续不进）；
> 中文词级并票（`Intl.Segmenter` 整词并票）hit@1 0.4850 → 0.5100 但 hit@20 −1.5pp，与稠密叠加后出厂口径逐位持平，
> 且切法随 ICU 版本漂移，不并入代码。
>
> **四、自证。** `check-market` 50 → **51 条**，正负对照都过：正常时 `PASS … 核对 5 条`；把顶部 commit
> 换回 `ef493c9` 后 `FAIL … 0.30.0 的 commit 里是 0.29.0`（外加镜像 commit 不一致），证明这条真能被打红。
> `check-all` **112 支 / 5,757 条**。
>
> **五、边界与回滚。** 只动索引与自检，不改检索与写入路径；装回 0.30.0 只需 `npm i dsh-macro-memory@0.30.0`。
> 若某次发版确实要点旧 commit（例如只换文档），新判据会拦下——那时该做的是**发新版本号**，不是放宽判据。

> **0.30.0 里程碑** · 中文那 7.5pp 不再是「装了模型才有」：缺模型时后台补，补完当场生效
>
> **一、问题。** 中文检索的短板不在算法在**可达性**：引擎的稠密通道（`bge-small-zh-v1.5` + `@huggingface/transformers`）
> 只会去候选目录里找 `config.json`，找不到就 `state='off'` 且**不再重试**——它不下载。于是同一份代码，
> 开发机上有模型、用户机器上没有，读数差 7.5pp，而归因会被写成「这个插件中文不太行」。0.26.6 已经把
> 「稠密对中文有用」量清楚（前 300 题 hit@1 0.3567 → 0.4267），这一版解决的是「用户怎么吃到它」。
>
> **二、做法。** 新增 `lib/dense/provision.js`：启动时在后台把 `Xenova/bge-small-zh-v1.5` 的五件套
> （`config.json` / `tokenizer.json` / `tokenizer_config.json` / `vocab.txt` / `onnx/model_quantized.onnx`，
> 共 24MB）下到**引擎自己报的候选目录**（`denseStatus().modelDirs`，优先 `models/bge-small-zh-v1.5`）。
> 三条硬规矩：①`.part` 先写再原子改名，断网断电不会留下半截模型；②已有且够大的文件跳过，可重入；
> ③任何失败只记一行 debug，检索逐位回到旧行为。引擎侧新增 `denseReset()`：`denseLoad` 失败会把状态钉在
> `off`，而模型是**后台**下的——第一次检索很可能比下载先到，不重置的话这个进程永远吃不到；只清 `off`，
> `ready`/`loading` 不动。
>
> **三、读数（0.29.0-dev · 中文 LoCoMo 200 题，k=20、`--rank-all=on --rpool=40 --pack=anchor`）。**
> 纯词法 **0.4850 / 0.6900 / 0.7800 / 0.8350 / 0.9000、MRR 0.6099、recall@20 0.7964**；
> 开稠密（`bge-small-zh-v1.5#q8` dim512）**0.5600 / 0.7300 / 0.7950 / 0.8800 / 0.9300、MRR 0.6692、recall@20 0.8323**
> ——hit@1 **+7.5pp**、hit@10 +4.5pp、hit@20 +3.0pp，win@1/10 0.5650/0.8650 → **0.6350/0.9200**。
> 顺手复测「稠密 + 中文 CE（`bge-reranker-base`，w=0.8）」：hit@1 0.5600 不变、**hit@20 0.9300 → 0.8550**、
> MRR 0.6692 → 0.6644 —— CE 池把长尾候选挤出前 20，**判负，中文默认不叠 CE**（与 0.25.1 的结论一致）。
>
> **四、自证。** 新增 `tools/probe-dense-provision.mjs` **15/15**（假 fetch，不联网）：目录选择、五件套落地、
> 不留 `.part`、第二次 skipped、半截正文/HTTP 404 的失败话术、可重入只补缺的那个、`denseReset` 只在 `off` 时放行。
> 端到端另做过一次真下载：`provisionDense` 落 24,560,590 B，`transformers` 从该目录加载成功、编码 dim 512、
> 向量 L2 归一化 1.0000。`check-all` **112 支 / 5,757 条**；自检子进程统一设 `DSH_MACRO_DENSE_PROVISION=0`，
> 免得 111 支探针各拉一次 24MB。
>
> **五、边界与回滚。** 下载只在「模型确实不在」时发生；`MEOW_VEC_MODEL_DIR` 指了自有模型就完全不插手；
> `MEOW_DENSE=0` 或 `DSH_MACRO_DENSE_PROVISION=0` 关掉整条路。英文侧不动（引擎本来就有 `mostlyCjk(query)`
> 语言闸，英文问句不进稠密）。要回到 0.29.0 的行为：删掉模型目录即可（引擎照旧 `state='off'` 退词法）。

> **0.29.0 里程碑** · 同一段对话的相邻几轮并成一块：同样十条结果，命中从第 6 位挪到第 1 位
>
> **一、问题。** 一段对话被切成一轮一条记忆之后，「问的是哪件事」和「答案在哪一轮」经常隔着好几个名次：LoCoMo 里金标轮排在第 6、第 7 位，前十名里塞着同一段对话的多个碎片，用户看到的是五次重复的半句话。条数不是瓶颈，**名次**才是——同样取十条，能不能让金标出现在第一屏。
>
> **二、做法。** 新增 `packHits`：把同一 session、轮距不超过两倍上下文窗口、且与锚点语义相邻的命中并成一块，块里最多 5 条，代表取分数最高的那条，块带 `ids` 与按写下顺序拼好的连续正文。`memory_search` 新增 `pack` 开关（默认关），`tools/bench-locomo.mjs` 新增 `--pack=on|anchor`。两处坑：①工具层的文档对象故意不带 `source_session`，打包一度在真库空转，改成由调用方传 `keyOf` 现查，不去动 `docFromRow`（它一开就会顺带点亮 F21 邻域混排）；②`db.list` 是「最近更新在前」，块内必须按 `created_at` 重排，否则念出来是倒着的对话。
>
> **三、锚点门（0.29.0 同批）。** 只按「同 session + 轮距」并块，会把同一场工作里不相干的话题也并进去。加上锚点门：候选还要与**块的第一条**算 TF-IDF 余弦，英文阈值 0.10、中文 0.03，锚点不随代表更换。英文 200 题 win@1/3/5/10/20 = 0.7100 / 0.8850 / 0.9150 / 0.9400 / 0.9450，与不设门时**逐位相同**——拆掉的都是本来不含金标的块，代价只是平均取回从 8.38 涨到 11.59。中文另有一条线：`packTokens` 对中文整句只切出一个词、余弦恒 0，0.10 会把邻轮拦掉 91%，含汉字段改切二元组后中文 win@1/3/5/10/20 = 0.5650 / 0.7500 / 0.8150 / 0.8650 / 0.9250（不开打包 0.5300 / 0.7250 / 0.7700 / 0.8200 / 0.8900）。
>
> **四、读数。** 固定预算英文 k=10：hit@1 **0.5400 → 0.6850**（+14.5pp），hit@10 不变 0.8600——打包是「同样 token 换更好名次」，不是省条数。`tools/probe-pack.mjs` **24/24**、新增 `tools/probe-packtool.mjs` **18/18**（工具层真库路径，含中文夹具与跨话题阴性对照），`check-all` **111 支 / 5,741 条**。
>
> **五、边界与回滚。** 默认关：真库 session 是「一次工作会话」，话题混装、收益不可测，所以只做 opt-in；工具层开着时走锚点门。要完全回到 0.28.x 的排序，不传 `pack` 即可（逐位相同，探针 P5 钉住）。

> **0.28.4 里程碑** · 小库里一句「存档＝备份」不再把正解挤没：比例门只兜用户自己声明的对照
>
> **一、问题。** 新库最容易犯的错是「照说明书做了，结果更差」。同义扩词有一道 df 比例门：df 超过全库 35% 的词
> 不许扩。上限写的是 `Math.max(1, Math.floor(n * 0.35))`，`n` 是文档条数——`n <= 5` 时 `floor(n * 0.35)` 恒为 0，
> `Math.max(1, …)` 只把它抬到 1，于是**两三条记忆的库里，任何出现在 2 条以上文档的词都扩不了**。实测（`bench/zh-local.json`
> 的 synonym 组，4 条文档）：不加对照条，问「存档放在哪个目录」正解 syn-1 还有 0.69；照说明书加一句「口语对照：
> 存档＝备份。」，正解**整条消失**，只剩那条对照自己 0.12。声明条目不是抢位者，它只是让问句词第一次真正走进
> 声明层，撞上了这道门。
>
> **二、做法。** 只给**用户自己声明的对照**补下限：新增 `SYN_MIN_DF_CAP = 2`，声明层走 `max(2, floor(n * 0.35))`；
> 手工同义表与统计共现照旧吃原式（下限仍是 1）。为什么不一并放宽：第一版三层一起放宽，`probe-dup` M6 立刻从 2 条
> 命中变 3 条（小库里手工表把同域 lesson 也捞回来）、`probe-hotpath` H21 的 k 边界读数同样漂。声明是用户亲手写下的
> 等价关系，df 门在这里没有判断力；统计层在小库里最容易把噪声撒开，不能顺手放宽。`n >= 6` 时 `floor(n * 0.35) >= 2`，
> 两式恒等——大库逐位不变。
>
> **三、读数。** 修后同夹具：3 条库问「存档」正解 **0.77**（对照 0.12）；4 条库 + 对照，正解回到 **2.05 / 第 2 名**，
> 从「整条消失」变成「hit@5 命中」。`bench-local` 核心 72 题仍 **1.0000 / 1.0000 / MRR 1.0000**，已知短板 synonym
> 仍 0.0000（夹具没有声明，接不上本来就是正确行为）。英文 LoCoMo 200 题与修前 `ids+scores` **200/200 全等**
> （hit@1 0.5400 / hit@20 0.9000）。`tools/probe-decl.mjs` **30/30**（D9 三条新增）；`verify.mjs` ALL PASS；
> `check-all` **109 支 / 5,697 条**。
>
> **四、边界与回滚。** 只动「小库 + 声明层」这一格：手工表、共现层、`SYN_MAX_PER_TERM`、`SYN_MAX_DF_RATIO` 全都没动；
> 大库（`n >= 6`）两式恒等，读数不可比的情况不存在。要退回旧行为：把 `SYN_MIN_DF_CAP` 调成 1（或直接消费
> `capRatio`），声明层就回到「一条都扩不了」的老口径。

> **0.28.3 里程碑** · 检索回执不再忽长忽短：每条命中只给自己的正文，邻域只参与打分
>
> **一、问题。** 同一次检索里片段长度差两个数量级：拿 LoCoMo 第一段对话问「When did Caroline go to
> the LGBTQ support group?」，前 10 条里 5 条是 75–358 字的单轮、4 条是 1,757–1,895 字的九轮拼接块，
> 其中 `D10:6` / `D10:7` / `D10:8` 还是同一段对话的三份**重叠窗口**——同一件事被印了三遍，
> 而每条的字数又跟它自己有多长毫无关系。病根在上下文两段式：第二段（wide）那一批命中的 `content`
> 就是 ±4 轮拼起来的邻域全文，第一段那一批是命中轮的原样，两批混在一个榜里。
>
> **二、做法。** 出口加形态开关 `contextText`（出厂 `turn` / 旧形态 `blob`）：切 k **之后**把每条命中的
> `content` 还原成它自己那一轮，其余字段照旧。还原发生在所有先验、第二跳、重排全部跑完之后，
> 所以它碰不到任何一次打分。邻居不再塞进正文，改由 `memory_search` 本来就有的 `context` 参数
> 按箭头行给出（那段渲染会跳过已经印过的条目，不会重复）。
>
> **三、读数。** 200 题含重排对照（`--limit=200 --rerank=on --rpool=40`）：两档的命中 id 与分数
> **200/200 逐位相同**（hit@1 0.5400、hit@20 0.9000 也同）——这是「纯展示修复」的证据，不是又调了一次排序；
> `tools/probe-context.mjs` **64/64**（新增 P1a–P1d：每条只给自己正文 / `blob` 能退回 / 两档逐位相同 /
> `MEOW_CONTEXT_TEXT=blob` 隔离阀有效）；`verify.mjs` ALL PASS；`check-all` **109 支 / 5,694 条**。
>
> **四、边界与回滚。** 只改「拿到手长什么样」，不改「怎么排」，也不改候选集合；`content_max` 截断、
> 档位、命中词、计数账一律按老口径走。要旧形态：环境变量 `MEOW_CONTEXT_TEXT=blob`，或调用时传
> `contextText: "blob"`。

> **0.28.2 里程碑** · 活跃期 95% 的重建是白烧：连续空转就退避，真有增长立刻回来
>
> **一、问题。** 面包屑把巡检行为量了个透：`<DSH_HOME>/macro-memory/breadcrumbs.log` 里 81 次
> `nebula.refresh` 的间隔 p50 = **12.0 s**、p90 = 48 s，单轮 `buildMs` p50 **1,139 ms**、p90 1,661 ms；
> 而相邻两轮的 `nodes/edges` 有 **76/80 完全相同（95%）**，节点数整段只在 4,585–4,590 之间打转。
> 归因脚本（4 s 一拍）在 5 分钟里抓到 21 次签名抖动，**全部来自 WAL 的 size/mtime**——也就是
> 「每写一条账（成本、注入、会话账本）→ 签名变 → 12 秒后整张图重算一遍（1.1 秒、峰值 RSS 1.2 GB）」。
>
> **二、做法。** `refresh()` 落图时比较本轮与上一轮的 `nodes/edges` 数量：一样就 `this.idleBuilds += 1`，
> 不一样归零。`startWatching` 的默认路径（节流关着的 12 s 巡检）读这个计数：**连续两轮空转之后**
> 签名再抖也只攒着（`crumb('nebula.tick','defer',{idle,waitedMs})`），攒到 `maxGap`（默认 30 s）才建；
> 一旦某轮真长出新东西，计数归零，下一拍立刻回到 12 s 节奏。`watchDecision` 新增可选参数 `idle`
> （默认 0 → 三档语义与 0.28.1 逐字一致），`NEBULA_WATCH_DEBOUNCE=1` 那条攒批路径同样吃它。
>
> **三、读数。** `tools/probe-breadcrumb.mjs` **51/51**（新增 B7c / B7d / B15–B18：默认路径也有退避、
> 空转只认节点与边数、退避到点必建、真增长立刻恢复）；`probe-graph.mjs` 全绿；`verify.mjs` **2030/2030**；
> `check-all` **109 支 / 5,690 条**。
>
> **四、边界与回滚。** 退避只改「什么时候算」，不改「算什么」：任何一轮真长出新节点/新边都会立刻重建，
> 读数滞后上限是 `NEBULA_WATCH_MAX_GAP`（默认 30 s）。没有加运行期开关——多一个开关就多一条
> 「默认值到底哪个才对」的注释债；要回到旧节奏就退版本，或者把 `WATCH_IDLE_BACKOFF` 改到极大值。

> **0.28.1 里程碑** · 宿主自己死掉时，至少留下「死前在干什么」的一行字
>
> **一、问题。** 12-02 23:58 宿主以 `0x80000003` 退出（前两次是 12-01 22:55 与 11-28 17:06 的
> `0xC0000005`）。Crashpad 转储只答得了「故障落在 `DSH NEXT.exe` 本体」（`+0x1D50F81`，栈经
> ntdll / KERNELBASE 的 `RaiseException`），答不了「死前哪条路径在飞、进程多大、是涨上去的还是平的」：
> desktop 的 30 s 内存采样只覆盖 6 个 Electron 进程，**宿主 pid 13124 在 166 个样本里一次都没出现**。
> 同一天 23:38 还有一笔独立的事故：一次 SEA / 探针运行把 `<DSH_HOME>/storages/meow-memory-home.json`
> 写成了 `E:\Temp\macro-run-…\home`（随后该目录被删），「库在哪」这个全局真相指向空气。
>
> **二、做法。** ①宿主侧 `lib/core/breadcrumb.js`：`span / wrap / heartbeat / start`，同步追加、
> 2 MB 轮转 `.1`、**永不抛**；`start()` 幂等，写 `op=host phase=boot`、起 30 s 心跳（`unref`）、
> 挂 `exit` 钩子。②星图侧 `vendor/dsh-memory-nebula/lib/host/crumb.js`：同格式写同一个文件，
> **只 import `node:fs|path|os`**——引擎是热载副本（`live.js` 把 `lib/` 拷到
> `$DSH_HOME/memory-nebula/engine/<stamp>/` 再动态 import），跨包相对 import 在副本里必 404。
> ③`nebula.refresh` 在 `building = true` 之后起 `crumbSpan`、`catch` 置 `crumbOk = false`、
> `finally` 落 `{ ok, nodes, edges, buildMs, err }`；`nebula.tick` 只在决策点落 `defer|build(why)`。
> ④`lib/index.js` 把 `rerank.preload` 与 `rerank.ce` 包进 `crumbs.wrap`：在飞时死掉就只剩 enter、
> 没有 exit——这就是「谁在飞」的答案。⑤`tools/_home-pointer.mjs` 统一指针出口：
> `assertSandboxDshHome()` 先放行 `tmpdir()` 之下的路径（探针家目录常叫 `dsh-home`，不能按名字误杀），
> 否则抛 `[probe-guard]`；六支探针（core / mcp / rrf / serve / share / ui）不再裸写生产指针。
>
> **三、读数。** `tools/probe-breadcrumb.mjs` **45/45**（A 宿主 17 条、B 星图 15 条、C 接线 5 条、
> D 护栏 8 条）；`verify.mjs` **2030/2030**；`probe-graph.mjs` 全绿；`check-all` **109 支 / 5,684 条**
> （约 349 s，实测 348.9 s）。重建节流做成旋钮 `NEBULA_WATCH_DEBOUNCE=1`（`NEBULA_WATCH_MAX_GAP`
> 可改上限，默认 30 s）：第一版把它写成默认，`probe-graph` 当场红 8 条（G3 / G9 / G10 / M2 / M3 / M5 /
> HB1）——产品文案与探针超时全按「约 12 s 一轮巡检」校准，所以**默认关**，等面包屑量出「重建与退出
> 是否同拍」再定。
>
> **四、边界与回滚。** 这一版不猜崩溃根因，只补读数面：`<DSH_HOME>/macro-memory/breadcrumbs.log`
> 下一条心跳/一次进出就是证据；删掉该文件即回到原状，没有迁移、没有新依赖。确实要改生产指针时设
> `MACRO_ALLOW_PROD_POINTER=1`。面包屑与节流开关都要重启 DSH 才生效。

> **0.28.0 里程碑** · 账本只数真发生过的轮次：没有消息的回合不再算一次注入尝试
>
> **一、问题。** 邻域面板长期报着「19,349 轮里 23 轮带进上下文」。翻日志才发现，分母里 **18,665 轮**
> 全是同一句 `neighbor-skip reason=empty-msg`——pre-step 里根本没有消息（工具轮、空回合），连「要不要
> 带邻域」那一步都没走到。写侧每轮照落一行、读侧照当一次出口，「最近 6 轮」明细也被 6 条一模一样的
> 「这一轮没有消息」占满：**读者看到的不是注入史，是没发生过的事。**
>
> **二、做法（写读两侧各收一半）。** 写侧 `lib/macro/neighbor.js`：没有消息就直接返回，不再落盘，
> 行为一个字没改，只是不再记账。读侧 `lib/macro/injectledger.js`：把同一类老行认成噪声——不进
> 「N 轮里 M 轮」分母、不进「最近 N 轮」明细、不进 scope 的「邻域 N 轮」，另起一行写「另有 N 轮没有
> 消息（不算一次尝试）」。老日志不用改，读出来就是对的。
>
> **三、读数（真库同一份日志）。** 改前「19,349 轮里 23 轮」；改后「**684 轮**里 23 轮带进上下文
> （合计 7,051 字 / 平均 307 字每轮）」，另列「另有 **18,688** 轮没有消息」。684 = 23 链 + 134 空邻域
> + 510 问句太短 + 2 边缘单条 + 15 子代理，每一轮都真走到过决定那一步。
>
> **四、边界。** 「没有消息」不是故障，也不是一种出口；`neighborReasonLabel("empty-msg")` 留着，老账
> 仍读得懂。写侧不再产生的只是这一类行，`short` / `subagent` / `turncap` / `suspect` 等真出口照旧落盘。
> 探针 `tools/probe-injectlog.mjs` 新增 I14.1–I14.6 六条，**83/83** 全绿。

> **0.27.0 里程碑** · 库外的两个抽屉也得有人管：会话账能收了，快照只留三份
>
> **一、问题。** 两个抽屉只进不出。`.dsh-meow/sessions/` 实测 **2,566 个文件 / 797.9 KB**
> （`qs-*` 2,268、`sf-*` 150、`rk-*` 39、`px-*` 26、探针 15），每个几百字节，磁盘不是问题、**数量是问题**：
> 备份、同步、列目录都跟着它变慢，而没有任何一处会删它。另一个是快照目录 `$DSH_HOME/macro-memory/snapshots/`：
> 四个工作区 **25 份 / 36.1 MB**，单个最大 25.5 MB，保留数是 7 份——两次快照的最小间隔只有一小时，
> 7 份实际覆盖一天多，却一直占着 36 MB。
>
> **二、做法。** 新增 `lib/macro/reclaim.js`，把「算」和「动」分成两个函数：
> `planSessionPrune` 纯读（只认 `*.json` 且只认普通文件，返回留下几个、可收几个、多大、分组、最老/最新）；
> `applySessionPrune` 只动调用方交来的名字（自己不列目录，所以「算了什么」与「动了什么」不可能各说各的）。
> 保留规则是**并集**：最近 14 天 **或** 最近 500 个，取并集；另外 24 小时内的一律不动。
> 收走不是删除——`renameSync` 进 `.dsh-meow/sessions-archive/<时间戳>/`，整目录搬回去就是还原，
> meow 读不到某个会话账时按空账处理。读口接在**已有的 `snapshot` 面板**上（不新开 action：
> 工具描述已经 199/200 字），新增 schema 参数 `apply`（默认 false，只列清单一个不动）。
> 同时把 `SNAPSHOT_KEEP` 从 7 收到 **3**。
>
> **三、边界。** 只碰 `<root>/*.json` 这一层；名字里带 `/` 或 `\` 的请求直接拒（记 `bad-name`）；
> 归档里已有同名就加 `-1` 后缀，谁也不覆盖；空清单不白建目录；目录不存在报 `no-dir` 而不是错误。
> 这一版**不对活库主动触发剪枝**——旧快照在下一次自然的 `takeSnapshot` 时按「删最老」清掉，
> 会话账也要用户显式 `apply=true` 才动。
>
> **四、读数。** 真库扫一轮 **64 ms**（2,566 次 `statSync`），最老恰好 14 天 → 默认规则下「没有可收的」，
> 这正是并集的预期：**当前一个文件都不该动**。可收路径用 502 个文件的 fixture 验证：
> 500 个新鲜账占满 `maxFiles`、2 个 20 天前的老账落在 500 之外 → 面板写「可收：2 个 · 96 B」，
> `apply` 之后源目录 500、归档 2，字节对得上。
>
> **五、验收。** 新增 `tools/probe-sessions.mjs`（18 条，S1–S18）：路径三态（`no-dir` / `no-workspace` / `error`）、
> 只认 `*.json` 与普通文件、24 小时保护优先、并集规则、按最老先收、挪后源减归档增、
> 重名不覆盖、越界名拒绝、空清单不建目录、面板真的把话说出来、没说 `apply` 时一个文件都没动、
> `SNAPSHOT_KEEP === 3`、默认口径 14 天 / 500 个。全库 `check-all` 108 支 / **5,633** 条断言。

> **0.26.9 里程碑** · 验收工具把「原生崩溃」和「代码红了」分开

> **一、问题。** 0.26.8 的两次全量验收里，`tools/probe-cost.mjs` 都死在 `0xC0000005`：一次跑完 1 条断言就断，一次断在 C5d 之前；而同一支单跑连做两遍都是 16/16 全绿、快照逐位相同。以前这种死法会记一支假红，`--update-baselines` 还会跳过它、保留旧账——一趟 380 秒白跑，人还得先怀疑自己改坏了什么。

> **二、做法。** 新增 `tools/native-crash.mjs`：只认三个「被原生层打死」的 NTSTATUS（`0xC0000005` 访问冲突、`0xC00000FD` 栈溢出、`0xC0000409` fail-fast），比较前 `>>> 0`，所以 Windows 上以有符号 int32 传进来的 `-1073741819` 也认。`check-all` 的 `measure` 拆成 `once(attempt)`：第一次命中崩溃码才跑 `once(2)`，第二次日志单独存成 `*.try2.log`；超时（预算是墙）与普通 FAIL（代码真红）一律不重跑。

> **三、边界。** 重试只挡假红，不修原生崩溃；两次都崩仍然是红；它也不是「所有失败都重试一次」。输出里必须留名：单支行写 `↻ 第一次死于原生崩溃（exit 3221225477）`，汇总另起一段点名，`--json` 也带 `retried/firstCode`——重试悄悄变绿比红了更糟。

> **四、验收。** 注入验证：临时把 `probe-cost` 换成「第一次 `process.exit(3221225477)`、第二次 16 条 PASS」，`check-all --only=probe-cost` 输出出现 ↻ 与第一次的码、退出码 0；源文件随即从备份还原、单跑 ALL PASS。`probe-ci` 14 → 18 条（C15 崩溃码行为表、C16 只重跑一次、C17 超时与 FAIL 不重跑、C18 重跑留名）；`check-all` 107 支 / **5,615** 条断言。

> **0.26.8 里程碑** · 体检看得见「同题旧账」了：一条的整段正文原样躺在另一条里
>
> 0.26.7 只管住了**新写入**：同题换代在 `memory_remember` 那一侧生效。已经躺在库里的旧账没人管，
> 而体检面板（`memory_admin` 的 `hygiene`）也看不见它们——「先放着，旧账走体检」这句话当时还是空的。
> 这一版让体检多一类 `contain`（中文面板叫「同题旧账」），把这类关系列成可处理清单。
>
> **一、问题**：体检的「疑似重复」用的是稀有词签名的 Jaccard ≥ 0.86。它擅长抓「同一段话改了几个字」，
> 抓不到「旧版整段原样出现在新版里」——短版的词被长版的正文稀释，相似度掉到三四成。
> 真库（`D:\document\DSH Memory Macro-Regulation System\.dsh-meow\memory.db`，非 archived 2,758 条）量出来：
> **195 对**整段包含，冗余正文 **51,683 字**；其中 **192/195 是前缀包含**（新版接在后面往下写），
> 195 对全部落在长文的前 200 字以内。只看 active 的 2,145 条：**183 对 / 47,766 字**。
>
> **二、做法**：`hygiene` 新增第十一类 `contain`，判据四条——同层、两条都 `active`、
> 去掉空白后较短的一条 ≥ 60 字、且它的全文原样出现在另一条里。候选走两路：
> 一路复用「疑似重复」已经建好的稀有词倒排；另一路补一张首尾 32 字的锚点表，
> 因为长版越写越长时，它的签名会被后补的尾巴占满，跟短版零重叠，只走签名会漏。
> 每对给出两头的 id、字数，并按能不能合并分三档：`mergeable`（同项目、版本号不冲突，26 对）、
> `version`（长的那条又写进了另一个版本号，20 对）、`project`（跨项目，137 对——当初就是刻意分开的）。
> 面板只列清单、只给建议，**不改库**。
>
> **三、读数**：真库 2,758 个节点跑完整一轮体检 **289 ms**（`contain` 扫描本身不额外建索引，复用签名表 + 首尾锚点）。
> 同一份库上，`counts.contain = 183` 与独立脚本 `E:\Temp\contain-brute.mjs` 逐对枚举出的 183 对**逐位一致**，
> 说明候选生成在这个库上没有漏。
>
> **四、边界**：跨层不算（soul/user/fact/lesson/project/topic 各管各的）；短于 60 字不算（一句话本来就该重复出现）；
> 非 active 不算（stale/archived 是老账，不该混进「该处理」里）；版本号冲突的也不合并，只是标出来。
> 面板不自动改库：合并会让旧正文进留底表，这是不可逆动作，交给用户按 id 自己决定。
>
> **五、验收**：107 支自检 / **5,611** 条断言；`tools/probe-hygiene.mjs` 22 → 28 条（H1 改「十二类」、
> 新增 P0 与 H23–H27 五条，覆盖同项目/跨项目/版本冲突/跨层与短文本/计数口径）。
>
> **六、顺带修 CI。** 同一天发现 GitHub Actions 三平台 node 24 每次 push 都红，失败固定在第 7 步
> 「不需要宿主的那批自检」，7 支探针 0.1 秒就 exit=1。根因不在代码逻辑：`.gitignore` 挡着
> `/vendor/schemastery/` 与 `/vendor/cosmokit/`，而 `vendor/meow-memory/lib/index.js` 用相对路径
> import 了前者——本地这两个目录在（`npm i --no-save` 装的），仓库里没有，于是只在 runner 上
> `ERR_MODULE_NOT_FOUND`。这 33 个文件 / 184,656 B 已入库（`vendor/VENDOR.json` 早就登记过它们，
> 是 `.gitignore` 的注释写错了）。在 `2645688` 的快照上复现：补目录前 5/12 通过，补上后 12/12、32.5 s。
>
> **0.26.7 里程碑** · 同一件事写成三遍：写侧只认「逐字重复」，认不出「旧版整段被新版包含」
>
> **一、问题。** 去重尺子是 similarity ≥ 0.8 的逐字重复度。真实使用里最常见的脏数据不是复制粘贴，而是同一件事越写越长：先记一句 178 字，下次补充到 491 字，再下次 1,116 字——每版只共享开头，重复度掉到三四成，三条都判「不是重复」，全部 active。检索时三条并排出现、注入时各占一份预算，读的人以为有三条独立证据。主工作区真库实测（2,225 条 active）：去掉空白后整段包含的成对条目 **195 对**、冗余正文 **51,683 字**。
>
> **二、做法。** 写侧在「逐字重复合并」之后加一道「同题换代」：同一层、同一项目、版本号相同，且两段正文去掉空白后一段整段包含另一段、较短的一段 ≥ 60 字 → 不再新开一条。新版包含旧版时就地换代（正文换成新版、旧正文进留底表、关键词取并集、importance 取大）；新版被旧版包含时保留更全的旧版、只并关键词，并在回执里给出压短的正路（`memory_update(overwrite: true)`）。60 字下限是为了不让「0.2.31」这类短标签把一切包含进去；版本号不同的仍然各存一条——历史版本不覆写的规矩不变。
>
> **三、边界（都写成了探针判据）。** 跨层不动、跨项目不动、版本号不同不动；`probe-merge` 新增 M15–M18 共 14 条：换代后条目数只 +1、正文整段换进来、旧正文留底、反向不压短、版本不同仍各存一条、跨项目仍各存一条。
>
> **四、验收。** `check-all` 107 支 / **5,605 条断言**全绿；`probe-merge` 47 → 62 条。

> **0.26.6 里程碑** · 量尺自己的开关也得准：`--dense=off` 以前反而打开稠密，「中文稠密没用」这条结论是空比
>
> **一、问题。** `tools/bench-locomo.mjs` 判断开关只看「参数出现过没有」（`flag('dense', '') !== ''`），而 `'off' !== ''` 为真——传 `--dense=off` 反而打开了稠密，所谓「on 与 off 两臂」其实是同一臂。第二件事叠在上面：0.26.5 之前 bench 固定加载仓库树 `vendor/meow-memory`，那棵树没有 `@huggingface/transformers`，稠密连加载都失败、静默退回词法。两条合起来，把「中文叠加稠密与不叠加逐位相同」写成了 EVAL 结论（0.26.0 那一行）。
>
> **二、做法。** 开关改成按值判：`on`、裸参数或空值算开，`off/0/false/no` 算关（`--dense-all` 同规则）。量尺本身改用安装树引擎并预加载 ONNX（0.26.5 开的两个口 `MEOW_BENCH_ENGINE` / `MEOW_BENCH_ORT`），模型交给引擎自己的候选发现，不设 `MEOW_VEC_MODEL_DIR`——量的就是用户装完插件后的那条路。
>
> **三、读数（同一台机器、同一份中文 LoCoMo、只跑检索 `--rerank=off`）。** 全量 1,531 题、k=20：纯词法 **0.3605 / 0.5611 / 0.6506 / 0.7577 / 0.8191**、MRR 0.4876、recall@20 0.6975；开启稠密 **0.4233 / 0.6244 / 0.6982 / 0.7877 / 0.8498**、MRR 0.5448、recall@20 0.7166——hit@1 **+6.28pp**、hit@3 +6.33pp、hit@5 +4.76pp、hit@10 +3.00pp、hit@20 +3.07pp，四类分型全线上涨（cat1 0.2242→0.3416、cat2 0.4688→0.5406、cat3 0.1798→0.2135、cat4 0.3841→0.4281），代价是 p50 5.49ms → 13.07ms。前 300 题同口径是 0.3567 → 0.4267（+7.00pp），与全量同向。结论：中文语义召回一直是有效的，只是没被量到；英文侧此前「稠密与重排同开略降」的读数不受影响（那一臂的 dense 是真的在跑）。
>
> **四、顺带说清的两件事。** ①中文 cross-encoder 在这台机器上一次都没跑：`bge-reranker-base` 目录只有 config 与 tokenizer、没有 `model_quantized.onnx`，语言门按设计跳过并在回执里说明「中文重排模型没装」——不是静默降级，这条作为环境事实记进 EVAL。②`--dense=off` 这个坑对所有用 bench 复核历史读数的人都成立，0.26.0 那行已标勘误，复核命令一并换了。
>
> **五、验收。** `check-all` 107 支 / 5,590 条断言全绿；`docs/EVAL-CLAIMS.md` 新增两行（勘误 + 环境事实），README 的 LoCoMo 表与两条常见问题补上语义召回这一层。

---

> **0.26.5 里程碑** · 稠密检索与重排不再互斥：同时打开时整个进程会因 ONNX Runtime 版本打架而崩
>
> **一、问题。** 稠密召回（`@huggingface/transformers` + ONNX）和交叉编码器重排（`onnxruntime-node`）是两个各自能用的能力，同时打开就直接退出：`The requested API version [31] is not available, only API versions [1, 30] are supported in this build. Current ORT Version is: 1.30.0`。根因不在我们的代码里——`@huggingface/transformers@4.3.2` 自带一份嵌套的 `onnxruntime-node@1.30.0`，而进程里的 ONNX 原生库**谁先进场谁说了算**：先跑稠密，重排侧就拿到旧 API 直接崩；反过来先跑重排，稠密侧能正常工作。用户看到的是「开了两个功能，插件不干活了」，日志里只有一行 ORT 版本号。
>
> **二、做法。** `createRerank()` 多一个 `preload()`：插件启动时（以及配置热改成开重排时）先把我们要用的那份 ONNX 原生库点亮，之后引擎再加载稠密通道，两边拿到同一个 API 版本。模型没下完、机器上没装 `onnxruntime-node` 时安静跳过，与首次检索时的既有行为一致——不是新增失败面。`tools/bench-locomo.mjs` 也开了同名的测量口 `MEOW_BENCH_ORT`，不然「稠密 + 重排」这一臂在量尺上根本跑不起来。
>
> **三、读数（说清楚：修的是「能一起跑」，不是「一起跑更准」）。** LoCoMo 英文 600 题、k=20、`--rank-all=on --rpool=100`、w=0.8：只开重排是 hit@1 **0.5333** / hit@20 **0.9050**，稠密与重排都开是 **0.5250 / 0.8850**——稠密把更多候选送进池子（全量 1,531 题上 recall@20 从 0.7681 抬到 0.8054），但交叉编码器在更大的池子里反而更容易被同话题邻轮挤掉。所以默认仍只走重排，稠密保留为可选项；这一条也进了 `docs/EVAL-CLAIMS.md`。
>
> **四、验收。** `probe-rerank` 新增 R49：`preload()` 存在、模型缺失时静默返回 `null`、不抛异常，全支 **52 条**全绿。

---

> **0.26.4 里程碑** · 打分池按返回条数加深：`k=20` 时只打 40 条分是「够用」，打 80 条才把 hit@20 从 0.8896 抬到 0.9033
>
> **一、问题。** 0.26.3 让池盖住返回条数，但那只保证「返回的每条都有分」，没保证「候选看得够深」。交叉编码器的价值在重排：词法排在 41–80 名的候选如果一条都不打分，它们就永远进不了前 20。实测（LoCoMo 英文 1,531 题、`--rank-all=on --rpool=100`、k=20）池 40 与 80 的 hit@20 是 **0.8896 / 0.9033**，差 1.37pp；中文同一口径是 **0.8491 / 0.8687**，差 1.96pp。而 k=10 的 hit@10 两档几乎一样（0.8563 / 0.8622）——深度只在用户要得多时值钱。
>
> **二、做法。** provider 的池取 `max(配置, 4k)`，硬顶仍是引擎的 100：k=10 还是 40（默认路径逐位不变）、k=20 抬到 80、k≥25 吃满 100。中文同一条规则。**显式配置不加深**：用户在设置里写过 `rerankPool` / `rerankCjkPool`，就是明确要那个成本，插件不再「顺手帮你算深一点」——探针 R48 把这条反方向钉住（池 20、k=20、显式 → 20）。
>
> **三、顺带修好的测量。** `tools/bench-locomo.mjs` 以前没有把池交给 `createRerank`，`--rerank-pool` 只改「喂进去几条」，provider 里真正的截断点永远是默认 40——0.25.2 那批「池 20 与 100 逐位相同」的读数就是这么来的（当时记成「空比」，根因其实在这里）。新增 `--rerank-cfg-pool` / `--rerank-cfg-cjk-pool` 两个开关，显式给值即视为钉住（`poolAuto: false`），池深从此可比。
>
> **四、验收。** `probe-rerank` R48 扩到七条判据（k=50→100、k=20→80、k=10→40、k=0 不截、k=200 封顶、显式 20 仍是 20、放大倍数常量 4），全支 51 条全绿；英文全量 hit@1/3/5/10/20 从 0.5304/0.7511/0.8086/0.8563/0.8896 抬到 0.5317/0.7544/0.8112/0.8622/0.9033（MRR 0.6509→0.6534）。

---

> **0.26.3 里程碑** · 打分池盖住返回条数：同一句问句 `k=40` 与 `k=50` 会给出不同的榜内次序
>
> **一、问题。** 重排打分池默认 40（中文同）。工具层先把全库排好序、取前 100 条交给 provider，provider 再截到 40 条打分——但 `memory_search` 的 `k` 允许到 50。于是 `k=50` 时第 41–50 条**一条分都没有**，带着原来的词法分直接上榜；同一个问句改成 `k=40` 重问，前 40 条的次序又会因为归一化只跑在 40 条里而变。用户看不出这件事：回执照样有 50 条，理由照样像模像样。
>
> **二、做法。** provider 多收一个 `k`（引擎在工具出口把这次要返回几条一起传过来），池按 `max(池, min(k, 100))` 取——只抬不降。k≤40 时逐位等于老行为；k=41–50 时把要返回的那几条补齐分；引擎硬顶 100 不动，配置写大了也不会超。中文走同一条：`cjkPool` 同样只抬不降。
>
> **三、不动的地方。** 池仍然是「控制延迟的唯一旋钮」（模型 100 对约 1.1s、40 对约 0.44s），只是一条新的底线：**返回的每一条都必须打过分**。词典、权重、归一化口径、`rerank:false` 的逐位不变承诺都没动。
>
> **四、验收。** `probe-rerank` 新增 R48（k=50 抬到 50、k=20 仍是 40、池 0 不截仍 100、k=200 封顶 100、现状重跑逐位不变），全支 51 条全绿；R46 的老契约（zh 只认 `cjkPool`、越界不截）原样通过。

---

> **0.26.2 里程碑** · 体检里拆出「跨工作区副本」：396 条「疑似重复」里有 584 行是同一份被复制过去的，照着合并会把另一个工作区清空
>
> **一、问题。** 真库体检报「共 5,118 项、疑似重复 396」。逐条核对后发现它们绝大多数不是「两条在说同一件事」：本库 2,712 行里有 584 行与 `D:\document\DSH Live2D\.dsh-meow\memory.db` 的**同一 id、同一正文、同一状态**逐字一致——同一份记忆被复制进了另一个工作区（导入、拷目录、恢复脚本都能造成，插件自己没有跨库复制逻辑）。两者在体检里长得一模一样，处置方向却相反：合并/归档任意一边，另一边那个工作区的检索会直接空掉，而这边显示「整理干净了」。
>
> **二、做法。** 重复对在生成后先按「是不是同一份被复制过去的」拆开：`uid` 相同、`level` 相同、只差工作区库（`storeId`）→ 进新增的「跨工作区副本」类，列表里直接给 `工作区A ⇄ 工作区B` 与两边的 id，并写明「别在这边归档：要收就收重复的那一边」；其余仍归「疑似重复」。判据只读节点自带字段，不解析 `meow:<store>:<level>:<id>` 这个拼法——那是适配器的内部约定。反方向也钉住：同一个库里两条一样的，仍必须算重复。
>
> **三、不动的地方。** `memory_admin` 的 `kind` 枚举仍是十类（那行 hint 是 `probe-words` 的契约），副本只随默认总览出现；不改任何记忆，体检仍然只诊断。
>
> **四、验收。** `tools/probe-graph.mjs` 新增 M1–M5（副本单独成类、按 id 与工作区名列出、同库重复不被吸走、副本不掺进重复计数、段落带处置说明），全支 70 条全绿；`probe-words`、`probe-fusion` 不受影响。

---

> **0.26.1 里程碑** · README 重写为产品文档：68.5 KB → 15.9 KB，逐版读数移入 `docs/READINGS.md`
>
> **一、问题。** 原 README 被十七个以版本号命名的小节撑到 68.5 KB、805 行，市场页要读完才知道「这东西现在能做什么」；技术规格里的版本、自检支数与中文检索读数停在 0.24.x，和实物对不上。
>
> **二、做法。** 按产品文档重排：一句话定位 → 为什么需要 → 工作方式（四步 + 四道闸）→ 八个工具 → 三张对外面 → 接入任意 agent（含宿主适配表）→ 安装 → 性能与评测 → 可靠性 → 边界与口径 → 常见问题 → 技术规格 → 参与开发 → 文档 → 许可。0.22.4–0.26.0 的逐版实验原文原样移入 [`docs/READINGS.md`](READINGS.md)，一个字没删；README 只留当前口径与指向。
>
> **三、同步的事实。** 版本 0.26.1；自检 107 支 / 5,583 条；LoCoMo 免费部分按 0.25.2 的池 40 口径（中文 hit@1 0.4886 / 英文 0.5304）；查询分解默认 `conservative`；数据目录写清 DSH 插件（`<DSH_HOME>/storages/meow-memory/.dsh-meow/memory.db`）与 CLI / MCP（平台数据目录，`MACRO_MEMORY_HOME` 可覆盖）两种落点。
>
> **四、没有改代码。** 只是文档与版本号：`check-all` 仍 107/107、5,583 条；`probe-words`、`probe-monotone`、`probe-platform` 与 doctor 全绿。

---

> **0.26.0 里程碑** · 查询分解出厂打开（`off` → `conservative`）；中文「稠密 + CE」复核：生产闸门自己就挡住了，不改代码
>
> **一、为什么现在才打开。** 查询分解 0.4.0 就写好了，出厂一直是 `off`——不是不好用，是当时没有一把能量它的尺子。`probe-mq` 九条把「切得开不对」「有没有增量」「会不会把名次弄坏」「延迟涨多少」分别钉住：20 题双实体问句 **20/20** 切得开、补充段合计 **49 条**、救回 **2 题**，命中率 0.900 → **1.000**、MRR 0.757 → 0.771，而原榜前 3 **20/20 一条不动**、MQ6 的 gold 四档（44/44/14/9 题）逐题名次**完全相同**。延迟 p50 0.86ms → 1.64ms（+0.78ms），只在真的切开时才多查一次本地检索。
> **二、为什么它敢打开：append-only。** 分解只往原榜后面补「原榜没给出的」行，最多 3 段 × 每段 2 行 = 6 行，共识 id 另有 3 个上限。最坏情况是「多给几行没用的」，不是「把对的那条挤掉」——MQ4 就是在钉这条：不许有任何一题的名次被拉前（实测变前 0 题）。代价要说清：回执条数可以超过 `k`（最多 +6），补充段不计入 `k`；这和扩散段一样，`k` 本来就只约束排行榜那一段。
> **三、中文「稠密 + CE」：复核结论是不用改代码。** 0.25.1 记过「二选一，别叠」（强制并票时 hit@1 0.4827 → 0.4592）。0.26.0 用产品口径复量两件事：
>
> - **强制并票**（`--dense-all`，全量 1,531 题）：**0.4579 / 0.6506 / 0.7257 / 0.8054 / 0.8380、MRR 0.5738、recall@20 0.7045**，比纯词法 + CE（0.4886 / 0.6793 / 0.7453 / 0.8112 / 0.8491、0.5998、0.7181）差 hit@1 **−3.07pp**、MRR **−2.60pp**；只有 multi-hop hit@1 +1.78pp、open-domain hit@20 +3.37pp 是正的。
> - **生产路径**（`--dense=on`，不带 `--dense-all`，同 300 题）：开稠密与关稠密七项读数**逐位相同**——**0.4400 / 0.6233 / 0.6833 / 0.7900 / 0.8500、MRR 0.5503、recall@20 0.7124**（稠密照算，p50 18.9ms → 20.3ms）。300 道题里闸门一次没放行，排序一模一样。
>
> 机制：引擎 `denseFuseWanted` 只在词法榜首覆盖度 **< 0.6** 时才让稠密并票（`DENSE_FUSE_COVER = 0.6`，`vendor/meow-memory/lib/index.js`）。LoCoMo 式问句的顶上覆盖度都在 0.6 以上，所以「二选一」在生产里自动成立——不新增开关、不关稠密，也不把这条规则写进配置面。附带一条：稠密救的是「词法没底」的问句，不是平均分，所以「稠密单独 +6.2pp」只在强制并票时看得见。
> **四、回滚与判据。** `multiQuery: "off"` 一行逐位回到 0.25.2；`multiQueryMode` 只认 `conservative`，其余（含 `on`、大小写写错、空串）一律 `off`——不猜用户想要什么。判据：`probe-mq` **9 条**全绿、`probe-rerank` 50 条、`probe-dense` 48 条；`check-all` 断言总数不变（**5,583**）。

---

> **0.25.2 里程碑** · 池深是真的：英文 20 → 40（hit@20 +1.89pp）、中文 24 → 40（hit@20 +1.57pp）；并勘误前两版的「逐位相同」
>
> **一、前两版的池深结论是空比。** 0.25.0 写「中文池 20/40/60/100 四档逐位相同」，0.25.1 写「英文池 20 与 100 七项逐位相同」，据此把池收到 24 / 20。真实原因是 bench 的两遍法**第一遍就裁到 `k=20`**：候选只有 20 条，池再深也无处可打——四档比的是同一份榜单，读数相同是恒等式，不是结论。
>
> **二、先修尺子。** bench 加两个旗标（默认关，老读数一个字节不变）：`--rank-all=on` 第一遍按 `k=docs.length` 排全库、CE 打完分再裁回 `k`（`memory_search` 真实走的路，引擎工具路 `k: docs.length`）；`--wide-final=on` 第二遍不裁回 `k`，直接看池 N 本身。
>
> **三、英文池 20 → 40。** 产品口径、1,531 题、w=0.8（hash `79fa87e90f04`）：
>
> | 池 | hit@1 | hit@3 | hit@5 | hit@10 | hit@20 | MRR | recall@20 |
> |---|---|---|---|---|---|---|---|
> | 20 | 0.5284 | 0.7472 | 0.8067 | 0.8491 | 0.8707 | 0.6473 | 0.7433 |
> | 30 | 0.5304 | 0.7511 | 0.8073 | 0.8491 | 0.8850 | 0.6498 | 0.7517 |
> | **40** | **0.5304** | **0.7511** | **0.8086** | **0.8563** | 0.8896 | **0.6509** | **0.7561** |
> | 60 | 0.5310 | 0.7538 | 0.8112 | 0.8609 | **0.8988** | 0.6527 | 0.7642 |
>
> 40 → 60 只 +0.92pp 却多 0.1s（每对约 5.5ms），40 是拐点。默认 `rerankPool = 40`（约 0.22s），`0` = 吃满 100 条（约 1.1s）。相对旧的 20：hit@20 **+1.89pp**、recall@20 **+1.28pp**、MRR +0.36pp。
>
> **四、中文池 24 → 40。** 同一把尺子（w=1.3、hash `3e3d9aa70c59`、每对约 11ms）：
>
> | 池 | hit@1 | hit@3 | hit@5 | hit@10 | hit@20 | MRR | recall@20 |
> |---|---|---|---|---|---|---|---|
> | 20 | 0.4853 | 0.6734 | 0.7381 | 0.7988 | 0.8184 | 0.5929 | 0.6964 |
> | 24 | 0.4860 | 0.6741 | 0.7407 | 0.8080 | 0.8334 | 0.5952 | 0.7114 |
> | 30 | 0.4873 | 0.6773 | 0.7361 | 0.8040 | 0.8393 | 0.5968 | 0.7229 |
> | **40** | **0.4886** | 0.6793 | **0.7453** | **0.8112** | 0.8491 | **0.5998** | 0.7181 |
> | 60 | 0.4879 | **0.6799** | 0.7466 | **0.8112** | **0.8602** | 0.6004 | **0.7269** |
>
> 相对旧的 24：hit@20 **+1.57pp**、MRR +0.46pp、hit@1 +0.26pp，金标两条以上那些题的 recall@20 从 0.3013 到 0.3213（+2.00pp）；代价 +0.18s（24 条约 0.26s、40 条约 0.44s）。40→60 只 +1.11pp 却多 0.22s，取 40，与英文同值。把 `rerankCjkPool` 写回 24 可逐位回到 0.25.1。
>
> **五、稠密插中段（`denseTail`）两次判负，不进引擎。** 设计：词法前 8 名与 BM25 分原样，其后插 6 条稠密独有候选，让 CE 一起打分。池 20 下 hit@1 0.4853 / hit@20 0.8367，但 hit@3/5/10 分别 −0.78 / −0.72 / −0.53pp；池 30 下同样低于纯池 30（0.4840 vs 0.4873）。净效果是拿词法尾部换稠密候选，两项都是负的——引擎改动回滚，只留读数与 `DESIGN.md` ## 250 的决定。
>
> **六、回滚与判据。** `rerankPool = 20` 逐位回到 0.25.1；`0` 回到吃满 100 条。判据仍 **50 条**（本版没加新判据，`probe-dense` 48 条、`probe-rerank` 50 条全绿），`check-all` 断言总数不变（5,583）。

---

---

> **0.25.1 里程碑** · 英文重排池 100 → 20：七项读数逐位相同，延迟降到约 1/5
>
> **一、0.25.0 把中文池收到 24 条时留了个悬案：英文仍吃满引擎的 100 条。** 英文模型（`ms-marco-MiniLM-L-12-v2`）每对约 5–6ms，100 条约 0.6s/次检索——对交互式工具这是能感觉到的卡顿。
>
> **二、池深不是越深越准。** 英文 LoCoMo 1,531 题（k=20、`w=0.8`、`--dense=on`、语料 hash `79fa87e90f04`）两臂：`--rerank-pool=20` 与 `=100` 的 hit@1/3/5/10/20、MRR、recall@20 **七项逐位相同**（0.5278 / 0.7472 / 0.8047 / 0.8472 / 0.8713、0.6466、0.7429）。机制：引擎只重排前 100 名，而 k=20 的回执只看前 20 名；第 21 名之后哪怕 CE 给了高分，也进不了回执。
>
> **三、实现仍在 provider 出口。** 新增 `rerankPool`（默认 20，0 = 吃满 100）；`capRerankHits(hits, lang, pool, cjkPool)` 按语言分流——中文看 `rerankCjkPool`（默认 24），其余看 `rerankPool`；`status()` 报 `pool`，`configure()` 支持热改与清回。引擎的 `RERANK_POOL = 100` 一个字节没动。
>
> **四、顺带量到两条「别叠加」的负结论。**
> - **中文「稠密 + CE」**：加 `bge-small-zh-v1.5` 稠密召回（hybrid 0.4226 / 0.8498 / MRR 0.5443）之后再上 CE，hit@1 **0.4827 → 0.4592（−2.35pp）**、MRR 0.5913 → 0.5712，只有 hit@20 涨到 0.8498。定位清楚：稠密单独 +6.2pp、CE 单独 +12.2pp，两个都开低于 CE 单独——稠密改过的词法分把 CE 的 logit 尺度带偏了。**二选一，别叠。**
> - **英文「稠密 + CE」**：`--dense=on --dense-all` 单独只 +0.52pp（0.4866 → 0.4918）；叠在 CE 上七项读数与纯 CE **逐位相同**。英文不加稠密。
>
> **五、怎么量的（尺子本身有坑）。** 仓库树里没有 `@huggingface/transformers` / `onnxruntime-node`；借 vendor 的模块又撞上它嵌套的 `onnxruntime-node@1.30` 与 transformers 要求的 API 31 错配（`requested API version [31] is not available`）。做法：`E:\Temp\bench-deps` 单独装 transformers + ORT 1.31.1，用 `MEOW_VEC_MODULE` 指过去——插件安装树一个字节没动，量完即可删。
>
> **六、回滚与判据。** `rerankPool=0` 逐位回到 0.25.0（吃满 100 条）；`rerankCjkPool=0` 仍是中文吃满 100 条，0.25.0 语义不变。闸 `probe-rerank` 49 → **50 条**（R46 改为按语言分流、R47 钉 status/configure 的 pool）。

> **0.25.0 里程碑** · 中文 CE 的融合权重：0.8 → 1.3，hit@1 再 +1.83pp
>
> **一、0.24.9 只解决了「能不能用」，没解决「用几分力」。** 中文问句接进 `bge-reranker-base` 后沿用英文的 `rerankWeight = 0.8`；但两份模型的 logit 尺度不同（英文 12 层 MiniLM，中文 base 6 层、输出更散），0.8 在中文上是偏软的一档。
>
> **二、在 LoCoMo 中文 1,531 题上扫了六档（k=20、pool=20、同一份语料 hash `3e3d9aa70c59`）。**
>
> | `w` | hit@1 | hit@3 | hit@5 | hit@10 | hit@20 | MRR | recall@20 |
> | --- | --- | --- | --- | --- | --- | --- | --- |
> | 0.4 | 0.4148 | 0.6479 | 0.7283 | 0.7982 | 0.8191 | 0.5476 | 0.6975 |
> | 0.6 | 0.4435 | 0.6617 | 0.7302 | 0.7982 | 0.8191 | 0.5673 | 0.6975 |
> | 0.8（英文默认） | 0.4644 | 0.6695 | 0.7342 | 0.8008 | 0.8191 | 0.5804 | 0.6975 |
> | 1.0 | 0.4781 | 0.6715 | 0.7355 | 0.7988 | 0.8191 | 0.5882 | 0.6975 |
> | **1.3** | **0.4827** | **0.6747** | **0.7355** | 0.7982 | 0.8191 | **0.5913** | 0.6975 |
> | 3.0 | 0.4827 | 0.6662 | 0.7309 | 0.7910 | 0.8191 | 0.5894 | 0.6975 |
>
> 单调爬到 1.3 见顶；1.3→3.0 的 hit@1 不动、MRR 反跌（0.5913 → 0.5894）——再往上就是 CE 压过词法，长尾题被「语义像但不对题」挤掉。相对 0.8：**hit@1 +1.83pp、MRR +1.09pp**。hit@20 与 recall@20 六档逐位相同：权重只改排序，不改召回集合。
>
> **三、中文单独一条权重，不动英文本。** `lib/rerank/provider.js` 的 provider 出口按语言返回 `weight`：中文且配了 `rerankCjkWeight` 就用它，否则跟随 `rerankWeight`。引擎那边只认「provider 给了个 weight」这一件事（`crossRerank` 的 `got.weight`），所以**没有改 `vendor/meow-memory`**，英文那条路径逐位不变。
>
> **四、池子也按语言分开：中文默认只给词法前 24 条打分。** 中文模型一对约 11ms，引擎给的 100 条全打分约 1.1s；截到 24 条约 260ms。池深在 20 / 40 / 60 / 100 四档上读数**逐位相同**（0.4827 / 0.6747 / 0.7355 / 0.7982 / 0.8191 / 0.5913），也就是说 k=20 口径下多算的 80 条一条都没换来名次——24 条足够。实现放在 provider 出口（`capRerankHits`）：只对前 N 条返回分数，未打分的 hit 保持词法分——与 bench 的 `--rerank-pool=N` 同义，同样不碰引擎的 `RERANK_POOL`。英文仍是 100。
>
> **五、新配置项（都有默认值，老配置逐位不变）。**
> - `rerankCjkWeight`：默认 `1.3`；设 `null` 回到「跟随 `rerankWeight`」。
> - `rerankCjkPool`：默认 `24`；设 `0` 恢复吃满 100 条。
>
> **六、判据 45 → 49。** `tools/probe-rerank.mjs` 新增 R43（权重/池进 status）、R44（没配就跟随）、R45（configure 热改与清回）、R46（池只截中文、en 与 pool≤0 原样）。`status()` 增 `cjkWeight` / `cjkPool` 两个字段，回执能看清这次用的是哪一档。

---

> **0.24.9 里程碑** · 中文问句第一次能进 cross-encoder：hit@1 +10.39pp
>
> **一、病根是语言门，不是权重。** `lib/rerank/provider.js` 里一句 `!state.allowCjk && mostlyCjk(prompt)` 把中文问句整体挡在重排之外：本机装了 12 层英文 CE，中文用户却一次都没用上。中文侧此前只能靠词法与稠密，排序层的判别力是空的。
>
> **二、接的是多语种 CE `bge-reranker-base`（量化 279MB，不自动下载）。** 它与英文那份 `ms-marco-MiniLM-L-12-v2` 有两处结构差异，都得认：①分词器是 SentencePiece（`tokenizer.json` 17,098,080 B），不是 WordPiece；②HF 仓库原包的权重在 `onnx/model_quantized.onnx`，不是平铺在目录根。`lib/rerank/runtime.js` 因此加了 `tokenizerKindOf`（按文件辨，不按目录名）、`SP_MODEL_FILES`（onnx 门槛 250MB）、`modelFilePathOf`（根目录与 `onnx/` 子目录都认），`openRuntime` 把分词抽象成 `encodeBatch(pairs)`；`lib/rerank/provider.js` 加 `pickRerankLang`（中文→`zh`、英文→`en`、显式 `allowCjk` 保留老行为）、`defaultCjkModelDir`（`DSH_RERANK_CJK_MODEL_DIR` > 库目录旁 > 共享缓存）。**模型不在就只跳过、不下载**：279MB 不该替用户决定。缓存键加 `lang` 前缀，两个模型的分数不会串味。
>
> **三、中文 LoCoMo 1,531 题（k=20，pool=20，同一份语料 hash `3e3d9aa70c59`）。**
>
> | 口径 | hit@1 | hit@3 | hit@5 | hit@10 | hit@20 | MRR | recall@20 |
> | --- | --- | --- | --- | --- | --- | --- | --- |
> | 纯词法 | 0.3605 | 0.5611 | 0.6506 | 0.7577 | 0.8191 | 0.4876 | 0.6975 |
> | 词法 + 中文 CE | **0.4644** | **0.6695** | **0.7342** | **0.8008** | 0.8191 | **0.5804** | 0.6975 |
>
> hit@1 **+10.39pp**、hit@3 +10.84pp、hit@5 +8.36pp、hit@10 +4.31pp、MRR **+9.28pp**。hit@20 与 recall@20 逐位相同——重排只在已取回的 20 条里搬顺序，召回不是它的活。分类别看更清楚：multi-hop 0.2242 → **0.3630**、temporal 0.4688 → **0.5594**、open-domain 0.1798 → 0.2247、single-hop 0.3841 → **0.4875**；四类全涨，没有一类是靠别类换来的。
>
> **四、代价是延迟，明写。** 20 条候选一次 **p50 218ms / p95 244ms**（10 次同池实测，模型常驻后）；按引擎最多 100 条候选估，最坏约 1.1s。英文那份 22MB 模型同样池子约 0.6s。不想付这份延迟：`rerank: false` 一键回到纯词法；只想关中文：`DSH_RERANK_CJK_MODEL_DIR` 指向不存在的目录即可（回执会记 `cjk` 跳过，原因可见）。
>
> **五、判据与没做的事。** `tools/probe-rerank.mjs` 35 → **45 条**（R33–R42：语言路由五分支、分词器按文件辨、两套体积门槛、目录优先级、`onnx/` 子目录、缺模型时不下载不借英文模型、回执新字段）。顺带把 `tools/probe-degrade.mjs` 的 R33.4 改了口径：旧断言按「英文 runtime 有没有装」推断跳过理由，英文模型没装时会误报 `no-runtime`；现在按语言分——中文没有 zh 模型就是 `cjk`，英文没有 en 模型才是 `no-runtime`。没改引擎、没动英文重排的默认值、没碰 `vendor/meow-memory`，`VENDOR.json` 不用重生成。中文 CE 的权重先沿用引擎默认 `0.8`，样本只有一把 1,531 题的尺子，不在它上面调参——调参留给下一版单独量。
>
> **六、本机读数的一个限制，写清楚。** 仓库树没有 `@huggingface/transformers` 与 `onnxruntime-node`（本来就不该有），给 bench 指到 vendor 模块后 ONNX 报 `requested API version [31] is not available, only API versions [1, 30] are supported in this build. Current ORT Version is: 1.30.0`——所以这份 1,531 题读数是**词法 + CE**，不含稠密。稠密那一路在装机树里正常，插件侧 CE 直连冒烟也过（相关对 3.3129 / 无关对 −10.1797）；两路叠加的读数等 ONNX 版本对齐后另量。

> **0.24.8 里程碑** · 回归尺顶格了：另开一把量「换个说法还能不能找到」的尺子
>
> **一、`zh-local` 已经没有分辨力。** 72 题、k=5、纯词法 **hit@1 1.0000 / hit@5 1.0000 / MRR 1.0000**，加 `--dense` 逐位相同。它是合格的**回归尺**（组内可答、每组 hit@5 全中，改坏了立刻红），但它量不出这台机器最该强的那件事：词面完全不同的时候还找不找得到。中文侧任何改动在这把尺子上都是隐形的——于是过去几版只能拿英文 LoCoMo 当唯一证据。
>
> **二、新尺子 `bench/zh-sem.json`（v1，3 组 16 题 + 24 条噪声）。** 三组各自针对一种「词法必错」：`para-decoy`（问句的字面词全长在诱饵条目上，金标那条一个都不提，6 题）、`syn-swap`（整句同义改写、与金标无实词重叠，6）、`num-trap`（几条都带数字、问句只给操作，4）。读数（k=5）：纯词法 **0.5000 / 0.6250 / MRR 0.5625**，`--dense`（`bge-small-zh-v1.5#q8` dim 512）**0.5625 / 0.9375 / MRR 0.7188**——hit@5 差 31.25pp、MRR 差 15.63pp，第一次能把「语义顶上来了没有」量出来。分组的硬度也不是一组撑的：para 3/6、syn 4/6、num 1/4 题词法拿不到第一名。
>
> **三、顺手把「英文 query 走稠密」量了，判不建。** 语言门一直把非中文问句挡在稠密之外，0.22.8 的负读数是「拿中文小模型编英文」。这次补下 `bge-small-en-v1.5`（`onnx/model_quantized.onnx` 34,014,426 B，`hf-mirror.com` 99 秒）重测英文 LoCoMo 1,531 题（k=20）：纯词法 `0.4866 / 0.6754 / 0.7590 / 0.8713 / MRR 0.6035`，加英文模型 `0.4918 / 0.6904 / 0.7655 / 0.8922 / MRR 0.6121`。增益只在 hit@20 与 MRR，hit@1 只有 +0.52pp——**不值为一个 34MB 的第二模型加双实例、双缓存和按语言切换的状态机**。读数留档在 EVAL-CLAIMS，将来要捡起来不用重跑。
>
> **四、闸只钉词法上界，不钉稠密读数。** `tools/probe-zh-sem.mjs` 6 条：数据集头与规模 / id 唯一且 gold 可达 / 词法上界（hit@1 ≤ 0.60、hit@5 ≤ 0.70）/ 至少两组各 ≥2 题词法拿不到 #1 / 文档在位 / `check-all` 接线。稠密要模型，`check-all` 不能假设每台机器都装着；把稠密读数钉进闸，换台机器就是一片红。钉上界等于钉住「别把题改软」：有人为了让读数好看往问句里补金标的词，上界立刻踩线。
>
> **五、没做的事。** 没有改引擎、没有动先验权重、没有碰 `zh-local`（72 题一字未动，含 `dataset.now` 冻结值——换日期会翻掉相对时间题）。`vendor/meow-memory` 一个字节都没改，`VENDOR.json` 不用重生成。

> **0.24.7 里程碑** · 两条「本该更准」的改法，量完都是负的
>
> **一、P2-1（CE 分数按名次归一）判负。** 计划里唯一还没被否掉的改法：把 `minmax` 换成 `(n−1−r)/(n−1)`，理由是「批里一个离群点就把其余压向 0」。真通道 1,531 题（k=20、pool=100、`ms-marco-MiniLM-L-12-v2`、weight 0.8）：**minmax hit@1 0.5278 / hit@3 0.7472 / hit@5 0.8047 / MRR 0.6466**；rank **0.5095 / 0.7315 / 0.7988 / 0.6326**；rank-centered **0.5082 / 0.7329 / 0.8027 / 0.6329**。三档 `recall@20` 与 `hit@20` 逐位相同（0.7429 / 0.8713）——它只搬排序、不动召回。分档更难看：cat3（open-domain）minmax **0.2584**，rank / rank-centered 都是 **0.2247**。机制：这里的「离群点」多半就是真答案，压平等于把唯一的强信号摊薄；计划里「≥0.5310」的预期没出现。默认值一个字没动。
>
> **二、P0-2（CE 配对文本里带上 title）也判负。** 之前量不出来，是因为**尺子上根本没有 title**：`bench-locomo` 把每条对话轮建成 `title: ''` 的记忆。本版给 bench 加了 `--title=on`（语料侧补 `session_N <日期>`；默认 off 时语料逐字节不变），再让重排侧用 `DSH_RERANK_TEXT=title` 把标题拼进配对文本。同一份带标题语料两臂：**只给正文 0.5265 / 0.7479 / 0.8047 / MRR 0.6465**，**带标题 0.5167 / 0.7250 / 0.7943 / MRR 0.6347**——hit@1 −0.98pp、hit@3 −2.29pp。日期串对 ms-marco 是噪声，它读不懂 `2023-05-01` 与问句里时间词的关系。顺带量到：给语料加标题本身也让 hit@1 从 0.5278 掉到 0.5265（标题挤进了词法索引），所以「语料补标题」这条也不该做。
>
> **三、留下的是一个口径，不是一条改动。** `lib/rerank/provider.js` 把配对文本抽成 `pairText(doc, mode)` + `textModeOf(opts)`：默认 `content`（与 0.21.0 逐位相同），`title` 只在显式要求时生效（`opts.textMode` 或 `DSH_RERANK_TEXT`；未知值一律退回 `content`；标题为空或全空白时两种口径逐字节相同）。留它的理由只有一个：上面那条负结论要能被下一个人重跑——否则「试过，负」只是一句话。
>
> **四、判据。** `tools/probe-rerank.mjs` 新增 R26–R32（默认只给正文 / title 口径拼接 / 空标题两口径相同 / 纯空白当空 / 未知口径退回 content / 显式 opts 优先于环境变量 / 环境变量去空白并认大小写）→ **35 通过 / 0 失败**（原 28 条）。`tools/bench-locomo.mjs` 的 `--title=on` 默认 off。
>
> **五、没做的事。** 没默认打开任何新口径（`rerankNorm` 仍 `minmax`、`textMode` 仍 `content`）；没再扫 `RERANK_WEIGHT` / `RERANK_POOL`（0.22.9 已量平台）；没把 title 加进线上语料（本版量到的就是它的小幅负作用）。
> **0.24.6 里程碑** · 语义检索不再「只管老记忆」（增量预热）
>
> **一、病根是两件事叠在同一个闸门上。** 0.24.5 之前预热只在「第一次检索」排一次（`denseWarmPromise === null`），然后**整库跑到底**：①会话里新写的记忆永远排不进队——语义检索对它们彻底失明，直到进程重启；②整库热身在本机 12,000 条向量上限的库上要跑几分钟，而 `denseSaveCache` 只在末尾落一次盘，中途退出全部白干。用户感受到的就是「语义检索好像只管老记忆」。
>
> **二、修法：把「一次性整库」换成「每次检索推一小步」。** `denseWarmPlan(docs, vecs, cap)` 是纯函数：按入参顺序挑出「还没有向量」的前 cap 条（键去重、已有的跳过）。`denseWarmTick` 编码一批、**每批置 dirty 并落一次盘**，返回 `{embedded, pending}`。`denseWarmKick` 做调度：一次只跑一小步，两秒看一次有没有新活，有新记忆下一问自然补上。默认 `DENSE_WARM_BATCH_DEFAULT = 64`（本机 12ms/条 ≈ 0.8s 后台活）；`MEOW_DENSE_WARM_BATCH=0/off` 可整条关掉，只留显式 `denseWarm`。
>
> **三、整库热身也边跑边落盘。** `denseWarm` 每 256 条落一次盘（原来只末尾一次），几分钟的活断了只丢最后一小段。
>
> **四、落盘实证（E:\Temp\warm-tick.mjs，3 条库、batch=2）。** 第一步 `embedded 2 / pending 1`，文件里 **2** 条；第二步 `embedded 1 / pending 0`，文件 **3** 条；第三步 `embedded 0 / pending 0`，文件仍 3 条。`denseStatus().warm` = `{batch:2, ticks:3, embedded:3, skipped:0}`。中途抓到一个真 bug：tick 里漏了 `denseCacheMeta.dirty = true`，`denseSaveCache` 第一道闸门直接返回 false——「算完却一条没写」，已补并写进判据。
>
> **五、判据。** `tools/probe-dense.mjs` 新增 D43–D47（默认 64 / 能关 / 上限 512；只挑缺向量的；cap 与顺序与去重；cap<=0 不排活；状态里报得出进度）→ **48 通过 / 0 失败**。`verify.mjs` 新增 HZ「增量预热」一条，钉住常量、纯函数、tick/kick、dirty 那一行，并用否定断言淘汰旧闸门。
>
> **六、没做的事。** 没改排序（`rankForSearch` 除调度入口外一字未动）；没改向量质量（`DENSE_BATCH = 1` 的「逐条编码」理由仍是「批内 padding 会让同一条记忆的向量随同批邻居变化」）；没动缓存水位线。

> **0.24.5 里程碑** · 可选依赖没装，不等于语义检索不能用（零配置找模块）
>
> **一、问题是「装了插件」与「装了依赖」是两件事。** `@huggingface/transformers` 与 `onnxruntime-node` 在 `package.json` 里是 **optionalDependencies**（装不上也不该让插件装不上）。实测本机同一台机器两棵树：`D:\dsh-home\vendor\dsh-macro-memory` 里有这两包，`D:\dsh-home\profiles\desktop\node_modules\dsh-macro-memory` 的 `node_modules` 只有 `@deepseek-ai/*`。于是同一台机器上一份插件 `denseStatus().state = ready`，另一份只有一句 `Cannot find package '@huggingface/transformers'`——用户看到的是「我明明装了依赖」，实际是 DSH 装插件时没把可选依赖装进 profile 树。
>
> **二、修法：候选位置按序试，报错要说试过哪几处。** `denseModuleCandidates(opts)` 给出一张有序单子：显式 `MEOW_VEC_MODULE` / `opts.vecModule` 优先且**只回一条**（A/B 要能钉死一份）；否则裸包名 `@huggingface/transformers` 打头，接着是「引擎自己往上三层」的 `<插件根>/node_modules/...`（仓库态与装机树同构）。`denseLoad` 按单子挨个 `import`，第一个「模块里真有 `pipeline`」的胜出；全部失败时抛 `找不到可用的 @huggingface/transformers，试过 N 处：<每处 spec + 各自的首条错误>`，而不是原来那一句没有上下文的 `Cannot find package`。
>
> **三、「借」要有边界：只借 DSH_HOME 里的。** 装在 `DSH_HOME` 下的那份（`vendor/dsh-macro-memory`、`profiles/.../dsh-macro-memory`），允许把 `<DSH_HOME>/vendor/dsh-macro-memory` 与 `<DSH_HOME>/macro-memory` 上的依赖借过来——这正好治 profile 树缺依赖。反过来，**仓库里跑测试时一条都不借**：实测加完候选后仓库树的 `denseStatus()` 从 `off` 变 `ready`（因为本机恰好装了插件），读数就跟着「这台机器装没装插件」变，尺子不纯了。判据是 `underDir(self, home)`，`home` 优先从自己的路径倒推（`dshHomeFromSelf`：`<X>/vendor/dsh-macro-memory` 与 `<X>/profiles/<名>/node_modules/dsh-macro-memory` 里的 `<X>` 就是 DSH 根，认不出才退回 `DSH_HOME` 或 `~/.dsh`）——宿主进程未必把 `DSH_HOME` 传给插件，只认环境变量的话这条修在真机上等于没修；前缀必须停在目录边界上（`D:/dsh-home2` 不算 `D:/dsh-home` 的子目录，大小写与结尾斜杠都不影响）；`process.cwd()` 那条候选直接删掉——用户 `cd` 到哪儿不该改变加载了哪个模块。
>
> **四、读数（零配置，连 `DSH_HOME` 一起清掉）。** 仓库树 `off`（`试过 2 处`，报错里带上了两条路径与各自原因）；装机树 `ready`（`bge-small-zh-v1.5#q8` / dim 512 / 12,000 条缓存）；**profile 树由 `off` 变 `ready`**——就是这条修的主要那一半。这里抓到一个连带问题：模块借到了、模型候选却还在只认 `DSH_HOME` 环境变量，于是 `ready` 又退回 `off`，报错变成「候选目录里没有 config.json」（这条文案后来缩成只报处数，见五）。所以 `denseModelCandidates` 也改用同一个倒推出来的根，并补上 `storages/meow-memory/models` 与 `storages/macro-memory/models` 两条装配位。清掉 `DSH_HOME` 后实测两棵装机树都能找到 `bge-small-zh-v1.5`。检索读数不动：真库 72 题 `bench-local --dense` 与中文 LoCoMo 四类都不经过新增分支（`ready` 时走的还是原来那条 import）。
>
> **五、判据。** `probe-dense` 新增 D37–D42：显式路径是唯一候选 / 第一候选仍是裸包名且「自己身边」那条按 `<插件根>/node_modules` 算 / `underDir` 的边界（`dsh-home2`、大小写、结尾斜杠）/ 借依赖只借 DSH_HOME 且仓库里一条不借（跟着 `process.cwd()` 是否在 DSH_HOME 下自动换向）/ `dshHomeFromSelf` 的四种路径（两种装机布局认得出、`/profiles/` 但不在 `node_modules` 下的不认、仓库路径不认）/ 模型候选跟着同一个根走。`verify.mjs` 加一条 HZ：候选构造函数、`underDir` 的边界比较、逐个试的循环、报错文案、以及「不许再有 `add(join(process.cwd()))`」。同一条 HZ 里还钉住**回执口径**：模型没找到只报处数（`试过 N 处`），完整候选搬进 `denseStatus().modelDirs`，旧的 `candidates.join(' | ')` 版报错用否定断言封掉——它一回来，检索回执就会变成一张带历史插件名的路径地图（`probe-host` 的 F5b 正是这么炸的：降级提示原样转述 err，读者第一眼看到的是 `meow-memory` 而不是「模型没就绪」）。
>
> **六、没做的事。** 没自动 `npm i` 可选依赖（装依赖是安装器的事，插件在检索路径上静默联网装包是最坏的一种「帮忙」）；没把 `transformers` 打进产物（+200MB 起步，且与「可选」的语义相反）；没改模型候选逻辑（本机已够用，改了也没有可量的收益）。

---

> **0.24.4 里程碑** · 向量缓存有了水位线：从「只增不减」到「留最近的 12,000 条」
>
> **一、问题是缓存没有上限，不是模型太慢。** 向量缓存按内容指纹存（键 = 条目文本的哈希）：改一条记忆就多一个键，删掉的条目也不会从文件里消失。本机 2,685 条的库养出了 **12,095 条向量 / 31.8MB** 的 `dense-cache.json`——4.5 倍冗余；而这份文件每次会话都要整份 `JSON.parse` 一遍（实测读+解析 67ms、base64 解码 14ms、23.6MB 常驻内存）。无上限的缓存不是缓存，是慢性泄漏：半年后它会变成几百 MB，用户看不见任何一条提示。
>
> **二、修法是水位线 + 最近优先。** `denseSaveCache` 落盘前先算 `densePrunePlan(向量表, 时刻表, 上限)`：超过 `12,000` 条就按「最近一次写入」留最新的那批，其余**从内存与文件里一起删掉**；不超限一条不删。文件格式加一栏 `used`（键 → 秒级时刻），老文件没有这一栏时全按「最老」处理——升级那一刻要淘汰的，正是无从判断年龄的那批。`MEOW_VEC_CACHE_MAX` 可改（`0` / `off` = 不限，回到 0.24.3 行为）。
>
> **三、读数（落盘实证）。** 预置 8 条老向量 + `MEOW_VEC_CACHE_MAX=5`，`denseWarm` 两条新文档后：文件从 10 条压到 **5 条**（`old5 / old6 / old7` + 两条新的），`used` 五条齐全，`denseStatus().cacheMax = 5`。默认 12,000 条 ≈ **33MB**（2.75KB/条），约等于 4,000 条库的两倍余量——够「一个 `DSH_HOME` 下几个工作区共用一份」。
>
> **四、检索读数一条不动。** 缓存策略只碰「哪些向量留在盘上」，不碰排序：真库 72 题 `bench-local --dense` 仍是 **0.9722 / 1.0000 / 0.9861**；中文 LoCoMo 四类（cat1 0.3416/0.8292、cat2 0.5406/0.8531、cat3 0.2135/0.5955、cat4 0.4281/0.8823）与 0.24.3 逐位相同。p50 12.11ms / p95 17.35ms（1,531 问）。
>
> **五、判据。** `probe-dense` 新增 D32–D36 五条，全部对着**纯函数**写（不必真起一次推理）：默认上限 12,000 / 超限只丢最老的且最新的不丢 / 不超限一条不删 / `cap=0` 与负数＝不限 / `denseStatus()` 报得出 `cacheMax`。为什么必须导出 `densePrunePlan` 与 `denseCacheMax`：水位线是产品承诺（「缓存会不会无限长」），判据不能只对着源码字符串写。
>
> **六、没做的事。** 没改缓存格式（仍是 base64 JSON——改成二进制能再省 25% 体积，但那要先解决老文件兼容，收益不够）；没按「库变了」主动清理（`used` 已经能自然淘汰，主动清理只会制造一次性的重编码潮）；没动 `MEOW_VEC_CACHE` 的默认位置（生产侧 `~/.dsh-meow/dense-cache.json` 保持不变）。

---

> **0.24.3 里程碑** · 给稠密在后排留座：hit@20 从 0.8210 到 0.8498，hit@1 一条不动
>
> **一、问题不是权重没调好，是公式决定的。** 融合用 RRF（k=60）：词法第 r 名算 `1/(60+r)`，稠密第 i 名算 `w/(60+i)`，默认 `w = 0.25`。于是稠密榜首只值 `0.25/61 ≈ 0.0041`，而词法第 20 名是 `1/80 = 0.0125`——**无论余弦多高，词法前 20 名之外的稠密候选在数学上永远挤不进前 20**。这不是调参问题：把 `w` 提到 1，hit@20 涨到 0.8452 但 hit@1 从 0.4233 掉到 0.4037；`w=2` 更差（0.8165）。「词法没找到、稠密很确定」这件事，在分数层根本没法表达。
>
> **二、改成结构留座。** `fuseDenseHits` 里不再只按融合分排序：前 12 名**原封不动**（那里词法可靠，也是 hit@1 的护栏），其后插 8 条「稠密靠前、词法根本没进前排」的候选（`lexRank.has(id)` 的跳过），分数在 head 尾与 rest 首之间线性插值。余弦高的先坐。默认开，`MEOW_FUSE_QUOTA="QP,QN"` 可改、`"0,0"` 可关。
>
> **三、读数（中文 LoCoMo 1,531 问 · k=20 · `--repeat=1` · `--dense --dense-top=100`）。**
>
> | 口径 | hit@1 | hit@3 | hit@5 | hit@10 | hit@20 | MRR | recall@20 |
> |---|---|---|---|---|---|---|---|
> | 0.24.2（无配额） | 0.4233 | 0.6244 | 0.6982 | 0.7877 | 0.8210 | 0.5429 | 0.6985 |
> | **0.24.3（配额 12,8）** | **0.4233** | **0.6244** | **0.6982** | **0.7877** | **0.8498** | **0.5448** | **0.7166** |
>
> 真库 72 题（`node tools/bench-local.mjs --dense`）：0.9722 / 1.0000 / 0.9861，**逐位不变**——配额只在融合闸门开的时候动手（`cover < 0.6`），真库绝大多数查询根本进不来。英文 LoCoMo 同样逐位不变（同理：英文词法覆盖度高，闸门不开）。
>
> **四、参数是平台，不是刀尖。** `QP∈{8,12}` × `QN∈{6,10}` 四组读数：0.8472 / 0.8498 / 0.8498 / 0.8426（16,8 是 0.8426，说明 12 比 16 好——护住 12 名已经够，护太多会把座浪费在词法本来就能排好的位置上）。取中间值 12/8。
>
> **五、判据。** `verify.mjs` 新增一条：两个常量各一份（`DENSE_QUOTA_HEAD = 12` / `DENSE_QUOTA_SEATS = 8`）、覆盖开关在位、`if (seen.has(d.id) || lexRank.has(d.id)) continue;` 与 `order = head.concat(extra, rest.filter(...))` 两条源码字符串。行为面仍由 `probe-gold` G14（真库 hit@1 ≥ 基线 −3pp）与 `bench-local --dense` 守着。
>
> **六、没做的事。** 没动 `DENSE_WEIGHT_DEFAULT`（0.25 仍是 hit@1 的最优）；没做「稠密余弦门槛」（座位的入选判据就是稠密名次，再加一层 cos 阈值等于给同一件事设两个门槛）；没在 rescue 路径上动手（`rescueByDense` 的 head 4 / max 2 已经是对同一问题的另一种答案，两条路各自有读数）。

---

> **0.24.2 里程碑** · 线上那条路一直在跳过六道先验（P0）
>
> **一、金标 72 题里有 19 题，线上从来没答对过。** 72 题一直由纯词法 `Meow.search` 在读，而工具层跑的是 `searchHybrid`。给这把尺子补上 `--dense` 口径（量线上那条路）之后，同一个库、同一批题：**纯词法 1.0000，线上 0.7361**。更刺眼的是把稠密权重按到 0（等于稠密一票不投）读数**一模一样**——说明丢的分跟语义通道无关。
>
> **二、病根在一个有意的设计被当成了回执。** `searchHybrid` 先用 `search(query, docs, { keepBand: true })` 拿一张宽榜当**融合源**；那张榜为了保住「被档位折掉的尾巴」，在 `bandize` 之后就直接 return，**六道尾部先验（否定 / 答案形态 / 陈述句 / 相邻词组 / 顺序 / 枚举）一条都不跑**——这是 F36 量过的分工（把先验塞进融合源，LoCoMo hit@1 0.4762 → 0.4742）。问题是所有**不融合**的分支回的都是这张榜，于是线上对绝大多数查询压根没跑先验。掉队的正是先验组：rel-time 0.20、version-ref 0.50、rel-scale 0.17、vs-13 整个漏。
>
> **三、修法两条，都在 `searchHybrid` 里。** ①不融合的分支（`off` / `gate-en` / `off-env` / `not-ready` / `rescue` / `fuse-off` / `confident`）改回走带先验的主路 `answer()`；②融合的**底榜**也从 `lex` 换成 `answer()`——`--dense --dense-w=0` 一次就能证明底榜有问题：稠密不投票时它都能把 72 题打到 0.7778，因为 RRF 拿未排的原始序当底，等于把已经排好的强序换掉。宽召回不靠底榜，靠 `denseRes`（全库余弦，不受 k 限制）。
>
> **四、读数（k=20 / `--repeat=1`）。**
>
> | 口径 | 真库 72 题 hit@1 | hit@k | MRR | 中文 LoCoMo hit@1 | hit@20 | MRR |
> |---|---|---|---|---|---|---|
> | 纯词法（未变） | 1.0000 | 1.0000 | 1.0000 | 0.3605 | 0.8191 | 0.4876 |
> | 线上，修之前 | 0.7361 | 0.9861 | 0.8389 | 0.4180 | 0.8204 | 0.5383 |
> | **线上，修之后** | **0.9722** | **1.0000** | **0.9861** | **0.4233** | **0.8210** | **0.5429** |
>
> 真库 `+23.6pp`、中文 `+0.53pp`，两边同时涨。
>
> **五、试过、判负的一条：给词法榜首保位。** 保位能让真库回到 72/72，但中文 LoCoMo 的收益**正好全在「稠密把词法榜首换掉」这一步**：保首位后 0.4233 → 0.3605，等于词法基线。而真库被翻的那两条（`F28 改的是哪个函数` 领先 1.77 倍、`存档放在哪个目录` 领先 1.004 倍）与 LoCoMo 上该接管的题落在同一区间——任何 margin 门都是按题面调参，不是机制。所以不采纳，改为如实对外报两个口径：**词法 72/72、开语义 70/72**（`bench-local --dense`）。
>
> **六、判据。** `probe-gold` G24 加行为⑤：不融合时回执必须与主路**逐位相同**（这是「线上不丢先验」的可测形式）；G14 的门槛从「≥ 词法」改成「≥ 词法 − 3pp」，并把这 6.3pp / 2 题的双向读数写进断言文字——旧写法只在没有模型的机器上跑得到，等于把一条会红的判据藏在没人走的岔路上。`probe-recall` R2 的口径也一起改：三因子之积只能还原**词分**（源榜上验），工具回执另外断言「先验只许加分」——它原来能过，恰恰是因为回执拿的是没跑先验的榜。

---


> **0.24.1 里程碑** · 中文认得出日期了，「最近」也不再一窝蜂
>
> **一、英文一直有日期先验，中文一次都没触发过。** 0.20.0 给英文量到 hit@1 +0.78pp 的那条先验（问句点名哪一天，就只抬那天写下的条目）依赖一张只认英文月名的解析表。中文问句 `2023年10月13日梅拉妮给卡罗琳看了什么画？` 在它眼里没有任何日期，于是这条先验对中文库**恒等于关掉**。中文 LoCoMo 1,531 问里带日期的有 **237 问**（`N月N日` 140 问、只有 `YYYY年N月` 97 问），把这层开关关掉和打开**逐位相同**——空白就是这么测出来的。
>
> **二、认四档，且分得清「有没有年份」。** `2023年5月8日` / `5月8号` / `2023 年 5 月 8 日` / `2023年05月08日` 解析成同一个目标；只有 `5月8日` 时年份未知，就**只比月日**（跨年的同月日照样命中，这比假装年份是 0 强）；`2023年5月` 是月精度，只抬当月；没有「日 / 号」的 `5月8` 不认，免得把「5 月 8 个」当成日期。加分口径沿用英文：日精度 1.0、月精度 0.3，按榜首分等比缩放。
>
> **三、顺手修掉一处反向的毛病：「最近」原先只会一窝蜂。** 「最近一次 / 上次 / 最新的」这条先验从 0.19.0 就在，但旧实现给**同一时间戳的每一条**都加满 `0.5 × 榜首分`。而一段对话整段共用一个时间戳 → 最新那段里只要沾到问句的十条一起浮上来，正解被自己人挤掉。中文 LoCoMo 上量到 **0 赢 15 输、p=0.0001、5/5 折同号**（关掉反而更好）；可真库那 72 题里它又是唯一显著的先验（关掉 0 赢 9 输）。两边同时成立只有一个读法：**时间不是证据，只是「同等相关时谁更新」的次序**。于是加成改成按 `(该条分 / 榜首分)²` 缩放——同为弱命中时新的仍占先，但不再压过真相关。
>
> **四、读数（中文 LoCoMo 1,531 问，k=20，`--repeat=1`）。**
>
> | 改动 | hit@1 | hit@5 | hit@20 | MRR | 配对检验 |
> |---|---|---|---|---|---|
> | 0.24.0 出厂 | 0.3390 | 0.6270 | 0.8054 | 0.4660 | — |
> | 「最近」→ 平方缩放 | 0.3481 | 0.6349 | 0.8067 | 0.4742 | 0 赢 15 输、p=0.0001、5/5 折同号 |
> | 再加中文日期锚 | **0.3605** | **0.6506** | **0.8191** | **0.4876** | 0 赢 20 输、p=0、hitK Δ+0.0124 p=0.0001、MRR +0.0132 [0.0085, 0.0179]、5/5 折为正 |
>
> 合计 **hit@1 +2.15pp / MRR +2.16pp**，两处改动各自都过了四条判据（主指标显著为正、护栏无负、≥4/5 折同号、单档非负）。
>
> **五、英文与真库一位都没动。** 英文 LoCoMo 0.4866 / 0.8713 / MRR 0.6035 **逐位不变**（中文规则碰不到英文问句，英文日期锚本来就在）；真库 72 题仍 **72/72 hit@1 1.0000**。两处各有开关：`dateAnchor:false` 与 `relTime:false`。
>
> **六、判据。** `tools/probe-date-anchor.mjs` 从 13 条扩到 **20 条**（D14–D20：中英同解 / 四种写法 / 只有月日时 0.6×榜首 / 跨年同月日也命中 / 月精度 0.3 且异年那条为 0 / `5月8` 不认 / 英文侧不受影响），`tools/probe-local-bench.mjs` 加 L10b（同一天里按平方缩放、窗口外一分不加）。写这两条时踩的坑记在 INTERNAL 9.317：探针固定了 `now`，夹具若用 `Date.now()` 造「今天」的条目，会落在 `t <= now` 门外，看起来像「今天的一条不加分」。
>

---

> **0.24.0 里程碑** · 桥词表改成闭式：建库 52.3s → 0.4s，索引落盘随之退休
>
> **一、0.23.0 那 3.1s 其实不是「建」出来的。** 拆开看：**读盘 0.1s + 检索本身 2.7s**。真正的建表仍是 55.8s，只是被落盘藏到了「第一次」——库一换、口径一改、指纹一变，用户还是得等将近一分钟。这一版动的就是那一分钟。
>
> **二、钱全花在「写表」，不在「排序」。** `--cpu-prof` 里 `buildSearchIndex` 那 33.2s 的 self 时间全都记在 `const coocSyn = buildCoocSyn(...)` 这一行（内联帧的账落在调用行），真正逐段插桩量出来是：
>
> | 段 | 耗时 |
> |---|---|
> | tokenizeDocs | 71ms |
> | postings | 111ms |
> | **coocSyn** | **52,005ms** |
> | coocForms | 21ms |
> | lookupBridge | 120ms |
> | charBridge | 5ms |
>
> 病根是项目层（弱证据）对「每条 × 每个词 × 每个并集词」各往 Map 里写两格：真库 2,015 条 / 并集 7,829 词 = **6,100 万格**，而且每格还要现问一次「这两个词共享汉字吗」（`hanHas` 探针，inclusive 占 5.5%）。这张表本身也要吃掉近 GB 堆。
>
> **三、闭式：c(x,y) = ww × (n_x + n_y − 2·m_xy)。** 项目层的语义是「一条文档里恰好含 a、不含 b，就给 (a→b) 与 (b→a) 各记一分」。那么对固定的一对词，贡献只取决于三个数：含 a 的条数 `n_x`、含 b 的条数 `n_y`、两词同条的条数 `m_xy`。于是每对词的分数可以**一次算出来**，不必逐条落表——两个数各用一趟 O(总词数) 就够。
>
> 再加上第二层观察：**每行只要前六名**。不跟 x 同过条的 y，分数恰好是 `ww×(n_x+n_y)`，彼此的名次等于「n_y 降序、同数按词面升序」——这正是 `cmpEntry` 在「比值相同」时的名次规则，所以把它们预排序一次、取前六即可；真正需要逐对精算的只有「跟 x 同过条」的邻居（|S_x| ≤ 6·n_x）。整层从 6,100 万次落表降到十万级算术。
>
> 顺带把共享汉字短路掉：项目层权重是 `Math.min(COOC_W_PROJ, COOC_SHARE_HAN_W)`，两个常量都是 1，所以恒等于 `COOC_W_PROJ`，`coocShareHan` 在这一层从来不影响数值。用 `PROJ_W_UNIFORM = COOC_SHARE_HAN_W >= COOC_W_PROJ` 把这个前提钉在代码里：常量哪天反过来，`projWW` 会自己长回去（判据盯着这一行）。
>
> **四、等价性不看信心看逐位。** 同一份真库，新旧两版各建一遍表原样吐出来对照：**7,829 行，before-only 0 / after-only 0 / 数组不同 0**。`probe-cooc` 的 K10b 另拿五组踩坑夹具（一个词覆盖整个并集、两条一模一样的词表、先全集再子集、重复关键词、顺序不同但集合相同）跟朴素尺子逐键逐值逐序比；K10a 从「不造 self Set」改成钉闭式那套形状（不落表 / 一趟数 / 闭式算分 / 邻居精算 + 预排序取六）。
>
> | 真库 2,660 条 | 0.22.9 | 0.23.0 | **0.24.0** |
> |---|---|---|---|
> | 建库（coocSyn） | 52,005ms（含在 163.9s 里） | 52,005ms | **398ms** |
> | 冷启动第一问（默认口径） | 163.9s | 3.1s（读盘）/ 55.8s（现建） | **3.2–4.1s**（现建） |
> | 同批 15 问整轮 | 183.1s | 64.9s（现建）/ 5.5s（读盘） | **5.4s**（现建） |
> | 共现表规模 | 6,100 万格 | 6,100 万格 | **0 格**（只剩 n / pairCnt / adj） |
>
> **五、落盘退休（不是删除）。** 建库只剩 0.4s 之后，10.78MB 的索引文件换回来的只有百毫秒级，而且「建 + 存」实测比现建更慢（多一遍 11.7MB 序列化 + 写盘：三次取最小，冷 3.5s vs 现建 3.2s）。所以 `diskCache` 改为**默认关**：要它得显式说（`opts.diskCache === true` 或 `MEOW_INDEX_DISK=on`），`MEOW_INDEX_DISK=off` 是硬关，连显式 `diskCache:true` 都不写。机制与 8 条判据一条没删——万条级大库仍用得上，也免得下次从头再写一遍。
>
> **六、判据跟着实现走，一条都没放水。** `tools/probe-diskindex.mjs` 的 R37.8 改成三面都测（默认不落盘 / `=on` 打开 / `=off` 硬关）；`probe-cooc` K10a 与 `verify.mjs` 四处形状判据（`as: 同 project 那层只认跨文档`、`as: 三道门各在位`、`OR083`、`OR087`）从钉老实现的字面改成钉新性质——**数值正确性一律交给与朴素尺子的逐位对照**，形状判据只负责「别又退回去逐对落表」。
>
> **七、15 问对照里唯一变动的那一问是数据，不是检索。** 改版后 105 个命中 id 有 104 个逐位相同，唯一不同的是 `push 卡住`：多出来的那条正是当天新写进库的记忆（`0mx42qx1`，把「wincred 能静默推」更正成「必须先清空 helper 表」），它的正文与关键词都直接命中这个问句。表逐位相同 + 数据当天变过，两条一起才叫可归因。

---

> **0.23.0 里程碑** · 冷启动从 163.9s 降到 2.7s：先把建表算法削掉 2/3，再把索引落到盘上
>
> **一、病根是一句话就能说清的。** 真库 2,660 条、`node bin/macro-memory.mjs search "…"` 单次**冷启动 160.5s**，`--cpu-prof` 拆开看：import 77ms / create 180ms / **首次检索 163,838ms** / close 5ms——全在第一次检索里。inclusive 口径 `buildCoocSyn` 独占 **65.8%**（≈108s），self 口径前三名是 `cmpText` 28.8%、`buildSearchIndex` 22.5%、`keep.sort` 的比较器 11.7%，第四名是那条 `\d+|\D+` 正则 10.4%。
>
> 机制：共现桥词表给**每个词**都把它那一整行（真库上万元素）`sort` 一遍挑前六名，而比较器每次比较都重跑一次正则切段——上亿次比较、上亿次切段、上亿次临时数组。项目层还在用 `ws.indexOf(b) >= 0` 做「同一条里出现过没有」的线性判定。
>
> **二、第一刀（等价加速，三处，一字不改语义）。**
>
> | 位置 | 老写法 | 新写法 | 等价依据 |
> |---|---|---|---|
> | `cmpText` | 每次比较都 `x.match(/\d+\|\D+/g)` | 按串记忆化（Map，上限 20,000 条，超了清空重建） | 同一个串切出来永远是同一段，比较结果只依赖段 |
> | 项目层判同条 | `ws.indexOf(b) >= 0` | `new Set(ws)` + `has` | 集合成员判定与线性扫描同义 |
> | `pickFrom` | 整表 `sort` 后切前 6 | **有界 top-K**：满 6 名后只跟末位比，严格优于才挤进去 | 调用点要的从来只是前 6；并列靠「次数 → 词面」两级兜底，与排序稳定性无关 |
>
> 验证不看时钟看**逐位**：15 个固定问句、`k:5, mode:'local'`，改前改后 **105 个命中 id 全部相同、0 diff**；同一批 15 问整轮 **183.1s → 62.5s**。首次检索 **163.9s → 55.4s（3.0×）**，`MEOW_DENSE=off` 下同量，说明这一刀与稠密无关。
>
> **三、第二刀（真正的量级）：索引落盘。** 索引是 docs 的纯函数——签名（条级哈希）+ 十个口径位就是它的键。既然进程一换就要重切一遍，那就把它写到盘上，下一个进程按键取回来。
>
> - 落盘格式：`node:v8` 的 `serialize` / `deserialize`。Map / Set / TypedArray 原样往返，**键序照旧**，读回来的表与现建的表逐位相同——不用为 22 个字段手写编解码。真库那份 **10.78MB**。
> - 唯一不能落盘的是 `hayAt` 那只闭包，所以把它抽成 `makeHayAt(docs, n)` 工厂：建表与读盘两条路调同一个工厂，行为一字不差。
> - 失效靠三把锁：**签名**（库改了换键）、**口径位**（开关改了换键）、**代码指纹**（把 13 个建表函数的源码串起来 FNV 一遍，建表逻辑一改旧表自动作废——不靠谁记得手改版本号）。
> - 坏文件当没命中：版本对不上 / 半个文件 / 指纹不符 → 删掉、重建、覆盖，坏表**绝不许参与排序**。写入走「临时名 + 原子改名」，并发的第二个进程永远看不到半个文件。盘上最多留 4 份，超出按 mtime 淘汰。
> - 回滚一条命令：`MEOW_INDEX_DISK=off`（或删掉 `<家目录>/index-cache/`）。
>
> | 首次检索（真库 2,660 条） | 0.22.9 | 0.23.0 第一刀 | 0.23.0 落盘后 |
> |---|---|---|---|
> | 首次检索 | 163.9s | 55.8s | **3.1s** |
> | 同批 15 问整轮 | 183.1s | 64.9s | **5.5s** |
> | 其中反序列化 | — | — | **约 100ms**（10.78MB） |
>
> 也就是说：**第一次建库仍要 55s**（那是真在切词），**但只有这一次**；之后每个新进程约 3s 就能答第一问。库一改签名就变，下一问重建一次再落盘——写入侧不受影响。
>
> （0.24.0 更正：那 55s 后来被闭式重写压到 **0.4s**，落盘因此失去意义、默认关掉；本节读数与机制按原样保留，见 0.24.0 里程碑。）
>
> **四、判据（`tools/probe-diskindex.mjs`，8 条）。** R37.1 读盘与现建命中逐位相同（id 与分数都不许飘）/ R37.2 盘上真落了文件 / R37.3 坏文件当没命中且被覆盖 / R37.4 代码指纹不符就作废 / R37.5 库变了换键（新条目查得到）/ R37.6 `diskCache:false` 一张不写 / R37.7 内存命中不再碰盘 / R37.8 `MEOW_INDEX_DISK=off` 一键回不落盘。
>
> 第一刀那三处没有单独写探针，理由写在判据里：它们改的是「选出哪六个人」，而**每一支既有探针都在拿旧口径的读数对照**——`probe-gold` 的 40 条样张、`probe-cooc` 的桥词表、`probe-hotpath` 的分数快照、`probe-fusion` 的端到端命中，选错一个桥词就会红。加上真库那份 105 命中逐位对照，覆盖比新写一支自证式的探针更硬。
>
> **五、顺带。** `tools/check-all.mjs` 的探针账本 105 → **106 支**，断言行 5,519 → **5,527**；`probe-diskindex` 走 `mkdtempSync(tmpdir())` 的独立家目录（跑完自删），既不碰真库的 `index-cache`，也不在 `E:\Temp` 留固定目录。

> **0.22.9 里程碑** · 中文语义检索终于按模型卡用了（query 指令）；顺带把三条「救多证据」的路线量死
>
> **一、这一版真正进代码的只有一处：query 指令。** bge 的中文检索模型（`bge-*-zh-v1.5`）是**非对称**训练的——文档侧裸文本编码，query 侧要带一句「为这个句子生成表示以用于检索相关文章：」才对得上。这句话写在模型卡里，引擎里从来没人接：`denseRank` 直接把问句原样丢进编码器。不带指令不报错、不掉结果，只是**余弦整体偏移**，表现成用户嘴里那句「语义检索好像没什么用」。
>
> 修法只有一行语义：`denseQueryText(query, opts, rt)`，模型名匹配 `/^bge-.*zh/i` 时加指令，其余一个字不加；只管 query，不碰文档侧（文档侧加指令等于把指令本身编进向量）；可整条关掉（`MEOW_DENSE_QPREFIX=off`）或整条替换（给任意字符串），A/B 因此能在同一份代码上只改一个开关。
>
> | 中文 1,531 题（dense 开、rerank 关、并票深度 100） | 不带指令（0.22.8） | 带指令（本版） | 差 |
> |---|---|---|---|
> | hit@1 · k=20 | 0.3899 | **0.4076** | **+1.77pp** |
> | hit@3 · k=20 | 0.5957 | 0.6029 | +0.72pp |
> | hit@5 · k=20 | 0.6858 | 0.6845 | −0.13pp |
> | hit@10 · k=20 | 0.7740 | 0.7714 | −0.26pp |
> | MRR · k=20 | 0.5153 | **0.5270** | **+1.17pp** |
> | hit@1 · k=5 | 0.3906 | 0.4056 | +1.50pp |
> | MRR · k=5 | 0.4861 | 0.4961 | +1.00pp |
> | 多跳 hit@1 | 0.3132 | 0.3416 | +2.84pp |
> | 时间题 hit@1 | 0.5000 | 0.5281 | +2.81pp |
> | 开放域 hit@1（n=89） | 0.2135 | 0.2022 | −1.13pp（1 题） |
>
> **英文档 off/on 逐位完全相同**（0.4892 / 0.6773 / 0.7551 / 0.8282 / 0.8726 / MRR 0.6036）——语言门按模型名挡，英文一个字节没动，这条本身就是护栏证据。
>
> **二、配对检验是「边缘过线」，照实记。** `tools/bench-fold.mjs` 在 k=20 上：hit@1 赢 69 / 输 42，p=**0.0132**；MRR Δ+0.0115、bootstrap 区间 `[0.0029, 0.0198]` 排除 0；五折**全部同号**（+0.0147 / +0.0043 / +0.0204 / +0.0398 / +0.0030）。k=5 复现：hit@1 p=0.0313、MRR Δ+0.0097 区间 `[0.0017, 0.0172]`、四折同号。按项目自己的 α=0.01 这道闸，主指标**没有过线**——写在这里不掩饰。
>
> 仍然采纳的理由不是「再搜一个变体搜到过线为止」（那正是 α=0.01 要防的事），而是这条改动**不属于参数搜索**：它是把模型卡的规定用法补上，方向在实验之前就定死了，两个 k 档、两个语种、五折方向全部一致，且没有任何护栏指标显著变差。它的性质是修 bug，不是调参——但读数照样按边缘证据记，不吹成「+1.77pp 稳赢」。
>
> **三、顺手把三条「救多证据」的路线量死了，代码全撤。** 多证据（gold2+）一直是最大缺口：中文 409 道多证据题的 `recall@20` 只有 0.2969（英文 0.3213）。先用 oracle 把缺口拆开（候选池放大到 100 再判）：
>
> | 池（k=100，1,531 题） | k=20 全中 | 池内天花板 | 一条都够不着 |
> |---|---|---|---|
> | 纯词法 | 112（27.38%） | 203（49.63%） | 206（50.37%） |
> | 稠密并票 | **136（33.25%）** | **224（54.77%）** | 185（45.23%） |
>
> 也就是：翻得动的是 88 道（21.5%，两条金标都在池里、排不进前 20），翻不动的是 185 道（45.2%，候选生成就没捞到）。三条路线全打在「翻得动」那一半，结果全平：
>
> | 路线 | 最好一档 | 结论 |
> |---|---|---|
> | MMR 互补覆盖定序（λ 0.10/0.20/0.35） | hit@5 +1.25pp，代价 hit@10 −0.39pp、MRR +0.0013 | 平局；`gold2+ recall@20` 六档**一次没动**（0.2949） |
> | 榜首桥接反馈 PRF（w 0.20/0.40） | hit@1 +0.06pp，hit@3 −0.40~−0.66pp | 噪声级平局 |
> | 邻居文本并进检索（`--win=2` / `--softctx=2`） | — | hit@1 崩到 0.1561 / 0.2071（长度归一化与 cover 同时被稀释） |
> | 稠密并票权重扫描（w 0.15/0.25/0.35/0.50/0.75） | hit@1 极差 0.8pp，最优 0.35 | `gold2+ recall@20` 五档**完全相同**（0.2969）；现值 0.25 在平台上，不动 |
>
> 顺带否掉一个直觉：多证据缺口**不是**「长对话轮稀释」造成的——缺席金标的长度分布与在池的完全一样（中位 54 字 vs 54 字，≥200 字的 0 条；全库轮子中位只有 36 字）。缺的原因是换个说法就问不着，也就是**候选生成的语义覆盖不够**，不是排序、不是切块。
>
> **四、一个工程教训：出口不止一个。** 这一轮前两趟 A/B 的读数与基线**逐位相同**，白跑两趟（每趟 4–5 分钟）。原因不是代码没生效，是 `search()` 在上下文扩展那条路上有 early return（`return boosted.slice(0, kAsk)`），默认 `context` 开着时走的就是它，函数尾部那个 `return outHits` 根本到不了；`trimByBand` 里做也一样，截断之后还有十几道先验各自重排一次。**任何「改最终顺序」的钩子必须挂在：上下文路出口 + `searchHybrid` 的七条出口 + 所有先验之后。** 判据是「同一份数据、只改开关，读数必须变」——逐位相同不是「稳」，是钩子没接上。
>
> **五、判据与回滚。** `tools/probe-dense.mjs` 28 → **32 条**（D28 中文默认加指令、D29 英文一个字符都不加、D30 `off` 与 `MEOW_DENSE_QPREFIX` 两条路都能关、D31 能整条替换）。回滚：`MEOW_DENSE_QPREFIX=off` 即回到 0.22.8 的读数，不用改代码；要连「边缘证据」一起撤回，`git revert` 本版 feat 提交即可（`denseQueryText` 是唯一新增函数，不参与其他路径）。

> **0.22.8 里程碑** · 中文 LoCoMo 第一次有读数；并票候选深度 30→100（唯一正收益，拐点在 100）
>
> **一、中文一直没读数，不是没数据，是没人指对文件。** 中文 LoCoMo 一直在仓库里：`_bench/locomo/locomo10_zh.json`（2,135,553 B，数据集指纹 `3e3d9aa70c59`），1,531 问、5,882 条对话轮，与英文 `79fa87e90f04` 同结构、同题量。之前只有英文 1,531 题这张尺子，中文侧退化成 `bench/zh-local.json` 那 72 题（hit@1 已是 1.0000，饱和，只能测「有没有掉」）。这一版把三条口径都量了（`node tools/bench-locomo.mjs --data=...locomo10_zh.json --k=20 --hop2=on`，dense 关 / 开、rerank 关）：
>
> | 中文口径 | hit@1 | hit@3 | hit@5 | hit@10 | hit@20 | MRR |
> |---|---|---|---|---|---|---|
> | 纯词法（生产里等于「没装模型」） | 0.3390 | 0.5389 | 0.6270 | 0.7400 | 0.8054 | 0.4660 |
> | 稠密并票 · 深度 30（0.22.7 的旧默认） | 0.3860 | 0.5879 | 0.6734 | 0.7583 | 0.8093 | 0.5089 |
> | 稠密并票 · 深度 100（本版默认） | **0.3899** | **0.5957** | **0.6858** | **0.7740** | 0.8093 | **0.5153** |
> | 稠密并票 · 深度 300（打平，证明拐点） | 0.3899 | 0.5950 | 0.6904 | 0.7720 | 0.8093 | 0.5154 |
>
> 这张表也顺手确认了 0.22.7 那版「模型发现」到底值多少：**稠密并票在中文上 +4.70pp hit@1**（0.3390→0.3860），不是零。之前只是没能证明——因为模型找不到时 `denseStatus().state` 是 `off`，而 `off` 的表现是静默退回纯词法，看上去「检索照常有结果」。
>
> **二、并票的候选深度从 30 提到 100（本版唯一进代码的读数改动）。** 稠密那边本来把整库每条记忆的余弦都算完了，`DENSE_TOP_DOCS` 限的只是「有多少条能拿到并票那一票」。30 名之后的那批记忆一直拿不到票，排在它们前面的噪声就被顶上来——中文 LoCoMo 里 **gold2+（金标两条以上）recall@20 只有 0.2969**、开放域 hit@1 只有 0.1910，就是这批题。三个深度的对照在上表：30→100 每一档都涨（hit@1 +0.39pp、hit@3 +0.78、hit@5 +1.24、hit@10 +1.57、MRR +0.64、开放域 hit@1 0.1910→0.2135），**100→300 打平**（hit@3 反而 0.5957→0.5950），所以取 100 而不是「越大越好」。耗时没有代价：p95 从 8.31ms 降到 7.21ms（差值是测量噪声，量级在 5–8ms），因为余弦早就算完了，多的只是一次排序。
>
> **三、合取问句拆分量完是负的，代码撤了。** 计划里 P4 的假设是：一句话里问了两件事时，按连接词切开、各搜一次、RRF 并票，第二证据就能上来。实现、跑完、判据写完之后按数据撤掉：
>
> | 口径 | 拆 | 不拆 | 差 |
> |---|---|---|---|
> | 英文 hit@1 / hit@3 / MRR | 0.4853 / 0.6728 / 0.6004 | 0.4892 / 0.6773 / 0.6036 | −0.39 / −0.45 / −0.32pp |
> | 中文 hit@1 / hit@20 / recall@20 | 0.3821 / 0.8125 / 0.6921 | 0.3860 / 0.8093 / 0.6881 | −0.39 / +0.32 / +0.40pp |
> | 中文 gold2+ recall@20 | 0.2949 | 0.2969 | −0.20pp |
>
> 原因不是调参不够，是算术：RRF 里主查询名次 r 的票是 `1/(60+r)`，拆出来的段给独有条目的票最多 `0.5/61`，而 `1/(60+r) > 0.5/61` 对一切 r < 61 都成立——**段独有条目永久排在前 60 名之后**。所以它只能往尾部扩召回（hit@20 +0.32），不可能把第二证据顶上来（gold2+ 一条没涨，`0.2949 < 0.2969`）。要让拆分有话语权得把票权提到 1.0 以上，那是另一种「打散强序」的赌，评测里没有支持它的证据，不做。
>
> **四、顺带确认：英文那道「稠密门」目前的挡法是对的。** 语言门（`mostlyCjk` ≥ 0.3）一直像个偷懒的启发式，这一版把它量了一遍：英文 1,531 题走稠密并票 hit@1 +0.26pp、但 hit@3 −5.75pp、hit@5 −4.38pp、MRR −3.8pp；中文同一套模型 +4.70pp。也就是说「按问句文字挡掉英文稠密」现在恰好挡对了——它挡的不是英文，挡的是「拿中文小模型去编英文」这件事。真正该换的判据是「模型能不能读这门语言」（分词覆盖率），不是「问句里有多少汉字」；但换判据之前得先有一个能读英文的稠密模型，现在没有，所以不动，记录在案。
>
> **五、判据与回滚。** `tools/probe-dense.mjs` 28 条（新增 D26 默认深度 = 100、D27 `denseTop` 能覆盖默认值）；`tools/bench-locomo.mjs` 新增 `--dense-top=N`，`--dense-top=30` 逐位复现 0.22.7 的旧读数。回滚：不改环境变量、不改代码，调用时传 `denseTop: 30` 即退回旧口径；撤掉这次改动只需要把 `DENSE_TOP_DOCS` 改回 30。

---

> **0.22.7 里程碑** · 模型装一次，全机可用（顺带把 P2-1 的「批内归一」量完，结论是负的，默认不动）
>
> **一、0.22.5 的中文稠密是靠一个 junction 蒙混过去的。** 那一版的变更记录写得很老实：「修法是建 junction 到 `D:\dsh-home\storages\meow-memory\models\bge-small-zh-v1.5`」。问题在于 junction 是**这台机器上的手工动作**，不是产品行为——换一台机器、换一个 `DSH_HOME`、或者家目录指针一变，48MB 的模型还在原地，`denseStatus().state` 就又是 `off`，而 `off` 的表现是**静默退回纯词法**：检索照常出结果，用户只会觉得「语义检索好像没什么用」。实测本仓默认环境就是这样：候选表只有 `~/.dsh-meow/...` 三条，模型在 `D:\dsh-home\macro-memory\models\`，`state: off`，`err` 只有一句「候选目录里没有 config.json」。
>
> **二、把「用户可能把模型放在哪」写进候选表，而不是写进运维手册。** `denseModelCandidates()` 从 3 条扩到 7 条，新加两组：
> ① `<DSH_HOME>/macro-memory/models/bge-small-zh-v1.5` 与 `<DSH_HOME>/macro-memory/models` —— 装配式插件把库和模型都归在 `DSH_HOME` 下，这一条让**零配置**成立；
> ② `%LOCALAPPDATA%\dsh-macro-memory\models\...`（非 Windows 落 `~/.cache/dsh-macro-memory/models`）—— 用户级共享位，可用 `MEOW_MODEL_HOME` 整体搬走。
> 显式 `MEOW_VEC_MODEL_DIR` 仍然最优先，且只有一条：**指哪用哪，不去猜第二个地方**（D25 钉着）。
>
> **三、重排那边是同一个病，只是更贵。** `docs/PLAN-SCORE.md:570` 早就记过：`memoryHome` 是引擎的 `projectDir`，默认 `.dsh-meow`、**相对工作区**，于是 34MB 的 `ms-marco-MiniLM-L-12-v2` 落在 `<工作区>/.dsh-meow/models/`——用户换一个项目就重下一遍，而重排是默认开的，等于每个新工作区开场都白等一次下载。新增 `sharedModelRoot()` / `modelCandidates()` / `resolveModelDir()`：**查找**多看两处（库目录旁的老位置 + 用户级共享位），**下载点**保持老行为不变——老用户升级不会多出一份 34MB，新装的照旧下在库目录旁，只是别的库也能看见它。`defaultModelDir()` 的语义一个字没动（R18 那条老判据仍然逐位通过）。
>
> **四、实测（本机，零环境变量）：**
> - 稠密：`DSH_HOME=D:\dsh-home` → `denseStatus().state` 从 **`off`** 变成 **`ready`**（`bge-small-zh-v1.5#q8`、dim 512、缓存 6,119 条向量、预热 **344ms**）
> - 中文真库 52 题（照抄 38 / 换说法 12 / 时间锚 2）：纯词法 hit@1 **0.7692** → 稠密融合 **0.7885**（+1.93pp）；照抄档 0.8947 → **0.9211**，换说法档 hit@3 0.5 → **0.5833**、MRR 0.4819 → 0.4889，时间锚两题不变
>
> **五、P2-1「rank 归一化替 min-max」量完了：负，不换。** 计划原本的推断是「min-max 被离群点绑架，改成按名次给分更稳」。在 1,531 题、pool=100、真模型真 provider 上三档同框（`tools/bench-locomo.mjs --rerank-norm=`）：
>
> | 批内归一 | hit@1 | hit@3 | hit@5 | MRR |
> |---|---|---|---|---|
> | **minmax（保留）** | **0.5278** | **0.7472** | **0.8047** | **0.6466** |
> | rank | 0.5095 | 0.7315 | 0.7988 | 0.6326 |
> | rank-centered | 0.5082 | 0.7329 | 0.8027 | 0.6329 |
>
> 丢掉幅值反而掉 1.83pp hit@1、MRR 掉 1.40pp——说明 CE logit 的**绝对差值本身带信号**：「这条比那条好很多」和「这条比那条只好一点」确实该给不同的分。三档都留在引擎里（`opts.rerankNorm`），默认仍是 `minmax`；这条按计划 §8「已试，负」记档，不再回头调。
>
> 判据：`probe-dense` **24 → 26 条**（D24 候选里有 `DSH_HOME` 那条、D25 显式配置时只有一条）；`probe-rerank` **25 → 28 条**（R26 候选顺序、R27 显式只有一条、R28 `resolveModelDir` 选已就绪的那个、都没就绪时回首个下载点）。
>
> 回滚：`MEOW_VEC_MODEL_DIR=<老路径>` 立刻退回 0.22.6 的查找行为；`DSH_RERANK_MODEL_DIR=<老路径>` 同理。`rerankNorm` 不传就是老口径，逐位相同。

> **0.22.6 里程碑** · 「配了语义检索」和「这一趟真用上了」是两件事（PLAN-RECALL 的 P0-1 稠密那半，重排那半 0.22.2 已修），外加四支探针的断言第一次真进账。
>
> **一、七条返回路径，五条是「稠密没参与」，而它们全都安静返回。** `searchHybrid`（`vendor/meow-memory/lib/index.js`）只在 cover < 0.6 时才让稠密并票——0.22.5 实测真库 2,116 条自检索里 **89.3% 的查询 cover ≥ 0.6**，也就是说绝大多数检索稠密一次都不出手。用户配好了模型、回执里也有像样的命中，就会以为语义检索一直在帮忙；而 0.22.5 那 +3.92pp 全部来自「少数覆盖度不足」的那一档。`denseStatus()` 只答「模型装没装」，答不了「这一条问句走没走」。
>
> **二、arm 由引擎给，不由回执猜。** 新增 `denseCall` 留痕与 `denseCallInfo()` 导出，八个取值一一对应上面的路径：`off`（调用方 `dense:false`）/ `off-env`（`MEOW_DENSE=0`）/ `gate-en`（非中文，语言门整段跳过）/ `not-ready`（没就绪、没模型、编码抛错）/ `rescue`（覆盖度过低走兜底）/ `fuse-off`（调用方 `denseFuse:false`）/ `confident`（词法有把握，设计如此）/ `fuse`（真并票了）。`off-env` 是单独认出来的：`denseRank` 内部本来也会判这一条并交 null，但那样记下来是 `not-ready`——**把「用户主动关掉」说成「装不上」，是假话的一种**。
>
> **三、回执只在两种情况下说话。** `lib/macro/defs/search.js` 新增 `denseDegradeNote(denseState, query)`，与 0.22.2 的 `rerankDegradeNote` 同构：`not-ready` 全说（带 `status.err` 原话），`gate-en` 每进程只说一次（英文用户不必每问一句看一遍）。`off` / `off-env` / `fuse-off` 是用户自己的选择，一个字不说；`confident` / `rescue` / `fuse` 是正常干活，也不说。并发两路检索时靠 `last.query === query` 比对，拿上一次的 arm 解释这一条问句会张冠李戴。
>
> **四、四支探针的断言第一次真进账（顺带修的账）。** `probe-dense` / `probe-cache` / `probe-tx` / `probe-degrade` 原来打印缩进两格的 `  ok   `，而 `tools/check-all.mjs:187` 的 `countPass` 只数**顶格** `PASS|WARN`——于是这四支在 `tools/baselines.json` 里一直记 **0 条**：红了确实会靠退出码兜住，但「条数掉没掉」在账面完全看不出来，正是「读数不可比」的一种。改成顶格后 **24 / 9 / 9 / 25** 全部计入。
>
> **五、`check-market` 的断言数不再随仓库状态抖。** 这一支里有两句提示原本是「条件成立才打」：`.git 疑似旧克隆`、`索引有未提交改动`。于是同一支探针，发版第二段提交**前**跑记 **49 条**、提交**后**跑记 **48 条**——`--update-baselines` 记下的不是「这一支多少条」，而是「那一趟仓库是什么状态」。0.22.6 出锅时正是这么被抓到的（索引提交完，基线立刻报「少 1 条」）。改成无论好坏都记一条（好是 PASS、坏是 WARN）后恒为 **50 条**；顺手把文案的归属写清：发版第二段提交前索引就该是脏的，那是流程的正常时刻，不是故障。
>
> 判据：`probe-dense` **14 → 24 条**（新增 D14–D23：not-ready 带 err 与不带 err 各一条、用户关掉时沉默、跑起来或有把握时沉默、query 对不上就沉默、没接线时沉默、`dense:false → arm=off`、英文 → `arm=gate-en`、中文 → arm 落在「参与过」的四种、arm 把问句原样记下）。`verify.mjs` 两处签名自指判据跟着改（`createSearch` 多了 `denseState`，`tools.js` 与 `search.js` 两处）；HZ 那条「三条走法同时在位」改成新旧两种写法都认——判的是契约不是排版，arm 的取值另有 D20–D23 钉着。
>
> 回滚：`MEOW_DENSE=0` 或调用时 `dense:false`，行为与 0.22.5 逐位相同（`searchHybrid` 的每条出口结果没动一个字节，只是多记了一个 arm）。

> **0.22.5 里程碑** · 中文第一次真正用上语义检索（命中率 +3.92pp，四个分档全涨，英文一位没动）。这一版的技术含量不在「换了个更好的模型」，而在**把三处「模型明明在，却一条都用不上」的门槛找出来，并且发现此前融合逻辑自己把结果砍坏了**。
>
> **一、三处门槛，任何一处不通都等于没装模型。**
> ① **模型目录不在 `denseModelCandidates` 的候选里**。`denseLoad()`（`vendor/meow-memory/lib/index.js:15035`）唯一的就绪判据是「候选目录里有 `config.json`」——没有体积门槛，也没有任何提示：找不到就落成 `state:'off'`，之后不再重试，日志里连一行都不留。当时 `bge-small-zh-v1.5` 躺在 `D:\dsh-home\macro-memory\models\` 下，而候选表只认「全局 home 的 `models/<name>`」，于是模型明明在那儿、通道永远是 off。修法是建 junction 到 `D:\dsh-home\storages\meow-memory\models\bge-small-zh-v1.5`。
> （**更正**：这一条早先写成「`lib/semantic/runtime.js` 的 `MODEL_FILES` 要求 onnx ≥30MB、vocab ≥200KB 挡死中文，门槛降到 15MB / 50KB」。那是错的——`lib/semantic/` 自 0.21.0 起被 `lib/rerank/` 整目录取代、全仓零调用点；而且稠密通道根本不经过 `MODEL_FILES`。改那个文件不产生任何行为变化，改动已撤回。）
> ② **transformers.js 要的是 `tokenizer.json`，不是 `vocab.txt`**。缺了它报 `` `local_files_only=true` or `env.allowRemoteModels=false` and file was not found locally at ".../tokenizer.json" `` —— 这条错误信息提到的是 json，很容易被误读成「模型没下全」。补下 439,125 B。
> ③ **onnx 必须落在 `onnx/` 子目录**。缺了报 `... file was not found locally at ".../onnx/model_quantized.onnx"`，即使根目录下明明有一个同名的。
>
> **二、旧融合逻辑在砍自己的召回。** `rescueByDense` 的设计是「保留词法前 4 名 + 按余弦补最多 2 条 + **把 head 之后的尾巴整段折掉**」，初衷是给用户一份短回执。中文 LoCoMo（1,531 问，k=20）实测：平均取回从 **19.77 掉到 15.21**，hit@20 **−5.29pp**、recall@20 **−4.28pp**，而 hit@1 一点没涨（0.3468）。**这不是模型不行，是「回执短」和「召回深」直接打架**，而 k=20 的金标恰恰常在尾段。先验证「只补不删」：hit@20 回到 0.8125、hit@10 0.7433，全指标非负但也就这么多。
>
> **三、真正的收益来自全量 RRF 并票。** 走 `fuseDenseHits`（RRF k=60，权重 0.25，按名次换分而不是拿余弦与 BM25 相加——注释里记着直接相加会把「照抄池」打到 0.867）后：hit@1 **0.3867**（+3.99pp）、hit@3 0.5931、MRR 0.5111。分档看 multi-hop 涨最多（0.2313 → 0.3203，**+8.9pp**）。
>
> **四、但不能无脑并票，所以定了门控。** 引擎里留着一句历史警告：真库上全量并票会把「自找自」的 149/150 打成 138/149。折中方案是拿**词法榜首的 `cover`** 当门：`cover < 0.6` 才让语义参与。**0.6 是量出来的，不是拍的**——把 1,531 题按 cover 分十档：0.0–0.1 档 0.0680→0.2585、0.1–0.2 档 0.1911→0.2382、0.2–0.3 档 0.3555→0.3862、0.3–0.4 档 0.4688→0.4961、0.4–0.5 档 0.4720→0.4845、0.5–0.6 档 0.6235→0.6706，**每一档都是正收益**；而 0.6–0.7 / 0.7–0.8 / 0.8–0.9 / 0.9–1.0 四档结果**逐位不变**（0.6087 / 0.4400 / 0.5714 / 0.1000）。
>
> **五、真库那边不会重演，因为它的 cover 分布完全相反。** 只读打开真库（2,116 条可用记忆，抽 300 条自己找自己）：cover ≥ 0.9 占 **89.0%**、0.0–0.1 占 6.7%、0.1–0.2 占 3.0% —— **89.3% 的查询 cover ≥ 0.6，门控直接把语义挡在外面**。剩下 10.7% 恰好是「连字面都找不到自己」的那批（自己排第 1 只占 87.7%），正是语义该接手的场合。**同一个阈值，在短条目库和长对话轮上行为都是对的**，不必按场景分叉。
>
> **六、最终三个默认值。** 门控阈值 `DENSE_FUSE_COVER = 0.6`；`denseRescueWanted` 从「`denseRescue === false` 才关」改成「**`!== true` 才关**」（旧的只保 4 名 + 折尾被全新融合完全覆盖）；`rescueByDense` 折尾从「`!== false` 就折」改成「**`=== true` 才折**」。新增 `denseFuseWanted(lexHits, opts)` 并导出，好在 `probe-dense` 里直接量阈值边界，不必真起一次推理。
>
> **读数（同口径 k=20 / negation=on / context=on@4）**：中文 hit@1 **0.3468 → 0.3860（+3.92pp）**、hit@3 0.5460→0.5879、hit@5 0.6342→0.6734、hit@10 0.7368→0.7583、hit@20 0.8080→0.8093、MRR 0.4727→0.5089 —— **八个指标没有一个退化**。四分档 hit@1 全涨：multi-hop +8.54pp / temporal +3.75pp / single-hop +2.73pp / open +1.12pp。英文 0.4866→0.4892（≤0.39pp，噪声内，语言门先于一切）。
>
> **判据**：`probe-dense` 14 通过 / 0 失败（D1 空命中→并票、D2 cover 0.8→拦住、D4 cover 恰 0.6→拦住（严格小于）、D5 `denseFuseCover:0`→一律不并、D6 收紧 0.2→不并、D7 放宽 0.9→并、D8/D8b cover 非数或无字段→不猜、D9 稠密不可用→逐字等于词法、D10 非 CJK 不动、D11/D12 默认不启 rescue 且不折尾、D13 显式 `denseRescue:true` 仍可开）。全套回归：`probe-core` 30/0、`probe-cache` 9/0、`probe-tx` 9/0、`probe-degrade` 25/0、`probe-rerank` 25/25、`probe-context` 60/60。
>
> **回滚**：`MEOW_DENSE=0`（整支关）/ `denseFuseCover: 0`（关门控）/ `denseFuse: true`（全量并票）/ `denseRescue: true`（回到旧 rescue + 折尾）。
>
> **移出本版**：中文 CE 重排（R26–R28 / R45–R47）挪到 W3b。查明 `lib/rerank/runtime.js` 的门槛对 `ms-marco-minilm-l12-v2` 实测是**满足的**（onnx 34,201,341 B / vocab 231,508 B），中文 rerank on/off 一字不差的真正原因是 **CJK 语言门主动跳过**（`skipReasonOf()` 返回 `'cjk'`），不是缺件。真要中文 CE 得下 `bge-reranker-base`（279MB），与这版「零新依赖、先证明稠密有效」的目标冲突。另**证伪**原 W3-3「CE 配对加 title」：`tools/bench-locomo.mjs:245` 造 doc 时 `title: ''` 恒为空，在 LoCoMo 上测不出差别。
>
> **风险**：首次需要稠密时的一次性加载 **251ms**（含模型加载）。缓解是 `denseWarm` 惰性触发、不阻塞主检索。

---

> **0.22.4 里程碑** · 把「慢」和「不说实话」这两件事一起修掉（存储层 + 可见性）：这一版没有改一个字的检索算法，中英两把尺子读数**逐位不变**（LoCoMo 中文 hit@1 0.3390 / 英文 0.4866），但用户能直接感觉到的等待少了一个数量级以上。
>
> **一、`synchronous=FULL` → `NORMAL`（2,018×）**。检索收尾要对 top-k 逐条 `bumpHit` 写命中计数，WAL 下每条 `UPDATE` 自成事务，而 `FULL` 要求每次 `COMMIT` 都 fsync —— 实测 10 次写 **319.93ms**。改成 `NORMAL`（SQLite 官方给 WAL 的推荐档：断电只丢最后一次 `COMMIT`，库本身有校验、重启自动回放）后 **0.16ms**。这一行 PRAGMA 是整轮最大收益。
>
> **二、`MemoryDb.tx()` + `insertMany()`（2,219×）**。PRAGMA 管单条，事务管批量，两者不互相替代：2,000 条批量导入在 `NORMAL` 下仍要 1,599ms，包一个事务降到 **29ms**（原 64,391ms）。支持嵌套（内层既不开也不提交）、异常整批回滚、空数组不开事务、单条不进事务。**踩过的坑写进了代码注释**：`p(sql)` 返回的是 `{run,get,all}` 包装对象而不是执行结果，漏一个 `.run()` 就会「prepare 了但从未执行」——症状极具迷惑性，判据看起来生效、`isTransaction` 却始终是 `false`。
>
> **三、`list()` 读缓存（181×）**。每问一次都要把七张表整读一遍（实测 p50 12.66ms，SQL 占 63%、`fromRow` 造对象占 37%），而一轮对话里库通常一个字都没变。缓存用两把失效锁：`PRAGMA data_version` 管**别的连接**写（SQLite 明文规定本连接自己的写不改变它），`__mutRev` 管**本连接**的结构性写（只靠前者会让「刚 remember 完就搜不到」）。关键取舍是 `bumpHit`/`bumpRead` 不整体失效缓存、而是就地同步计数——它们每问写十次，若让缓存失效等于缓存根本命中不了。
>
> **四、关库时收尾**：`PRAGMA optimize`（让优化器知道表多大，`sqlite_stat1` 已生成）+ `wal_checkpoint(TRUNCATE)`（WAL 535KB → 0KB）。放 close 而不是热路径，是因为 TRUNCATE 会阻塞到所有读者完成。
>
> **撤回了一整张缺陷卡**：原计划给七张表加 21 条索引，`EXPLAIN` 确实从 `SCAN` 变成 `SEARCH ... USING INDEX`，但实测**更慢**（8.04 → 8.57ms）——`active` 占绝对多数，走索引等于按索引顺序逐行回表取正文，随机 I/O 比顺序全扫贵，而 `ORDER BY created_at DESC` 又跟索引顺序相反。**「`EXPLAIN` 出现 `SCAN` 就当慢」是误判，本例慢的是 fsync，不是扫描。**
>
> **可见性**：`rerank.status()` 补 `attempted/applied/cjkSkipped/lastSkip/lastQuery` 五个字段，新增纯函数 `skipReasonOf()`（`disabled/no-runtime/no-hits/cjk` 四级优先级）；中文被语言门跳过时，检索回执明写一句「这次没有语义重排：问句以中文为主……结果按纯词法排序」，启动日志也从「开/关」改成「模型就绪/未就绪、运行时 Y」——此前 `--rerank=on` 与 `off` 在中文上读数一字不差，日志却打印「运行时就绪」，是最典型的静默降级。另加一条启动 debug 汇总默认未启用的能力（`multiQuery/topicPages/consolidate/autoSupersede`），因为「没效果」的差评里有一半其实是「那个能力默认是关的」。
>
> 判据：新增 `tools/probe-degrade.mjs` **25 条**、`tools/probe-cache.mjs` **9 条**、`tools/probe-tx.mjs` **9 条**；回归 `probe-core` 30/0、`probe-rerank` 25/25、`probe-context` 60/60。回滚：`synchronous` 换回 `FULL`、删 `tx()`/`insertMany()` 调用、删 `list()` 缓存分支，三处互不依赖。
>
> **0.22.3 里程碑** · 第十格体检：关键词夹泛词（按文档频率现算，不靠词表）**：`selfecho` 问的是「关键词是不是正文的复读」，这一格问的是「关键词是不是全库的复读」——`keywords: ["用户","项目","问题","部署"]` 里前三个在 5 条记忆里都出现，它们对这个库没有区分力，只占掉一个额度。
>
> 判据全部现算，四条各自挡一种假阳：`PLAIN_DF_RATE = 0.2`（出现在 20% 以上条目里才算泛）、`PLAIN_DF_MIN = 4`（至少 4 条——小库里的 1/3 不是信号）、`PLAIN_KW_MIN = 3`（条目至少 3 个关键词才参与，1–2 个词时一个词就占一半）、`PLAIN_HIT_MIN = 3`（至少 3 个泛词才报，只剩 2 个时还留着 2 个特征词，报出来全是噪音）。**不用黑名单是有意的**：`用户/项目/问题` 能列，中文列不全，而且每个库的泛词不一样——只写插件的库，「插件」自己就是泛词；文档频率跟着库走，不需要维护词表。
>
> 读数：`tools/probe-hygiene.mjs` **18 → 22 条**（H19 阳性：5 条全带三泛词 → 每条 3/4 个词没区分力；H20 样本太小 3 条一条不报；H21 只剩 2 个泛词不报；H22 元信息），`tools/probe-words.mjs` 体检类目 **9 → 10**。
>
> 顺手补了三处旧洞：①`nebula_hygiene` 的 schema `enum` 只认 6 类，`selfecho/unused/inflate` 直接调用会被 schema 拒（`HYGIENE_META` 早就有 9 类）；②`memory_admin` 的 `kind.enum` 与 `HYGIENE_KINDS` 是两份手工维护的列表，现在 schema 引用常量，少一处能漂的地方；③`dup` 的尾注补上合并入口——`memory_remember` 带 `supersedes=[旧 id]` 写一条新的（旧条自动标 stale、正文留取代句），改写走 `memory_update`。
> 顺手补的第四处（只在自检侧，不影响插件运行时）：`tools/check-all.mjs` 原来是**所有支共用一个空 cwd**，probe-delete 在里面留下的状态会把紧随其后的 probe-evidence 从 16s 拖到超时——全量跑连续两轮都正好卡这两支，而 `--only=probe-evidence` 单跑三轮都是 15s。现在每支各自 `mkdtemp` 一个新目录、跑完就删；`verify.mjs` 那条「cwd 不许是仓库」的判据跟着放宽成「tmpdir 下的 mkdtemp」，要求一条都没松。另给这两支写死 180s 预算地板：排在 100 支后面跑时磁盘压力能把它们推到 60s 以上，4× 那条公式在这里不成立。
>
> **0.22.2 · 检索回执说真话：配了重排却没跑，要自己讲清楚**：`onnxruntime-node` 缺失或模型没下完时，`provider()` 安静返回 `null`，引擎退回纯词法——**回执里一个字都不提**，用户以为语义重排一直开着。这不是小数点问题：中文 40 题上开/关重排的 hit@5 差 10 个点，英文 LoCoMo 差 4.6 个点，两种口径混着读数就不可比（PLAN-SCORE §7.4 第二个缺口）。
>
> 处方在出口，不在引擎：`lib/macro/defs/search.js` 新增 `rerankDegradeNote(rerankState)`，`execute` 在 `costTail` 之前把它拼进回执。只在三种「不是用户自己关的」情况下开口——`runtime === 'error'` 说「缺 onnxruntime-node（装上就有，不用改配置）」、`modelReady === false` 说「模型还没下完（约 33MB，首次用到时后台下载）」、其余未就绪说「运行时没就绪」；`rerank: false` 一个字不说，那是用户自己选的。状态经 `createUnifiedTools({ rerankState })` 从 `lib/index.js` 的 `rerank.status()` 现读，不缓存、不在宏观层另立口径。
>
> 判据 `probe-rerank` R21–R25（五态：缺 ORT / 没模型 / 自己关 / 就绪 / 拿不到状态）与 `probe-fusion` D101–D103（端到端走真装配，缺运行时那一条同时验「明写原因」与「给出装法」）。两处合计 28 条，全绿。
>
> 顺带修掉一处环境坑：`npm i --no-save` 会 prune 掉 `node_modules` 里未声明的包，`@deepseek-ai/schemastery` 与 `@deepseek-ai/cosmokit` 两个 junction 因此消失、`probe-fusion` 报 `ERR_MODULE_NOT_FOUND`——用 `mklink /J` 重建即可，这也是「裸 node 跑不了引擎」的真实原因。
> **0.22.1 · 中文语言门：重排与稠密两条通道都先看语言**：0.22.0 的默认配置对中文用户是**净负**——重排模型 `ms-marco-MiniLM-L-12-v2` 是英文 cross-encoder，对中文配对的打分近似随机，而 `crossRerank` 的融合是**批内 minmax**（`h.score += w · top · ((v-lo)/(hi-lo))`），随机分被放大成 0.8 权重的扰动，把原本正确的词法序打散。zh 题库（`_bench/zh/`，10 段 / 232 轮 / 40 题）同数据只换口径：`--rerank=on` hit@1 **0.3750** / hit@5 **0.7000** / MRR 0.5377，`--rerank=off` 是 **0.4000 / 0.8000 / 0.5849**——hit@5 掉 10 个点。
>
> 处方：`lib/rerank/provider.js` 加 `RERANK_CJK_RATIO = 0.3` + `mostlyCjk()`，`provider()` 在中性检查后直接 `return null`（引擎回退纯词法，与「没装模型」同一条路），`DSH_RERANK_CJK=1` 可强行开启。稠密侧 `searchHybrid` 加同一个判据的 `DENSE_CJK_RATIO` 门，非中文一次都不进向量通道。加门后中文回到 **0.4000 / 0.7250 / 0.8000 / 0.9250 / 0.9250 / MRR 0.5876**（hit@10 反比关重排高 2.5pp，个别混英文的题仍走重排并受益）；英文 LoCoMo 1,531 题 hit@1 0.4892 / hit@10 0.8282（与纯词法逐位一致）/ hit@20 0.8726 / MRR 0.6036，`probe-rerank` 20/20 仍绿。
>
> 顺带修掉一个真缺陷：`denseRescueWanted` 原为 `if (lexHits.length === 0) return false`——词法一条都没召回到的题（最需要兜底的场合）直接放弃兜底，改成 `return true`。
>
> **一处结论纠错**：本轮先得出「中文稠密 hit@5 +10pp」，回头发现基线取错（拿了 `--rerank=on` 的 0.3750，而同口径纯词法是 0.4000）。三组同口径对照（纯 `search` / `searchHybrid`+`MEOW_DENSE=0` / `searchHybrid`+dense）在 40 题上**逐位相同** ⇒ 稠密在当前门槛（`MAX=2`、`cos≥0.45`、`cover<0.2`）下对中文的贡献是 **0**。原因是形态是「救命」不是「补位」，详见 `docs/BENCH-ZH.md` §2.2。
>
> 新增工具：`tools/fetch-dense-model.mjs`（一条命令取 `bge-small-zh-v1.5` 量化版 24 MB 到 `<home>/models/`）、`tools/probe-dense.mjs`（模型就绪 / 中文兜底 / 英文门逐位一致）；bench 加 `--dense` / `--dense-all` 与头行 `dense=on/off（纯词法）`。`package.json` 的 `optionalDependencies` 补 `@huggingface/transformers ^4.3.2`。
>
> **0.19.0 里程碑（开发中）**：命中第一次**说得清**——同一条记忆被取上来，回执会交代是哪几个词把它捞上来的。
>
> **0.22.0 · F57 重排换 12 层 + 权重平台右移（hit@5 0.7760 → 0.8047，五折 p=0）**：F56 的 6 层 cross-encoder 把排序从「谁字面更像」推到「谁语义更像」，但它对多跳题（cat3）是负的（0.2247 → 0.2022）。先试了四条多跳召回路线（邻轮窗口 / 问句侧拼 top-1 / 第二跳扩词 / 池放宽），配对检验全部落在噪声内，机制诊断把天花板定位在**召回**：cat3 基线 recall@20 只有 0.5506，扩句能带回 6 条独家金标，但打折并回 20 条截断处永远进不了前 20。于是掉头只换重排器：同一批候选、同一段 `crossRerank`，模型 `Xenova/ms-marco-MiniLM-L-6-v2` → `Xenova/ms-marco-MiniLM-L-12-v2`（int8 32.6MB + `vocab.txt`，词表与 6 层逐字节相同，sha256 `07ECED37…`）。
>
> 读数（1,531 题、k=20、`--repeat=1`、真模型 + 真 provider、前 100 条打分）：基线（rerank off）hit@1 0.4866 / hit@5 0.7590 / hit@10 0.8282 / hit@20 0.8713 / MRR 0.6035 → **12 层 @0.8：0.5278 / 0.8047 / 0.8472 / 0.8713 / 0.6466**；`bench-fold` 五折：hit5 Δ+0.0457 **p=0**、hit1 Δ+0.034 p=0、hit10 +0.0196 p=0.0001、MRR +0.0385［0.0303,0.0465］，5/5 折同号（#0 +0.0478 / #1 +0.0433 / #2 +0.0612 / #3 +0.0313 / #4 +0.045），四条判据全 PASS；hit@20 与 recall@20 逐位不动（重排只在池内换序）。相对 F56 线上（6 层@0.15：0.4931/0.7760/0.8361/0.8707/0.6110）是 **+3.47pp hit@1 / +2.87pp hit@5 / +3.56pp MRR**，且 **cat3 从「被 CE 拖累」翻成正贡献**：0.2247 → 0.2584（6 层是 0.2022）；cat1 0.3167 → 0.3950、cat2 0.5563 → 0.5969、cat4 0.5446 → 0.5743。
>
> 权重为什么从 0.15 挪到 0.8：12 层的 logit 分布更宽，平台整体右移——w=0.3/0.5/0.8/1.2 的 hit@5 是 0.7949/0.8047/0.8047/0.8001、hit@1 是 0.5082/0.5206/0.5278/0.5278、MRR 0.6294/0.6419/0.6466/0.6446；取 0.8（平台中段、hit@1 与 MRR 的最右点），1.2 起 hit@5/hit@10 回落。
>
> 代价与回滚：模型 22.1 → 32.6MB、打分吞吐约 300 → 160 对/秒（100 条候选约 0.6s/次检索，6 层约 0.33s）；模型目录名改 `ms-marco-minilm-l12-v2`（旧 6 层目录留在原地不再使用，删不删由主人定）。回滚面不变：`rerank:false`、`rerankWeight:0`、不装 `onnxruntime-node`/不下模型。机制闸 `tools/probe-rerank.mjs` 20 条同步改读数契约（R7 默认 w=0.8 按公式核、R14/R15 常量、R18 目录名），断言仍 5,427。
>
> **0.21.0 · F56 重排换 cross-encoder（一支 22MB 模型替掉 F54 的 34MB 向量臂）**：主人 m41704 定调「召回率其实还可以，但是排序是大问题」——F55 之后召回侧的先验已经排到没有新信号，剩下的提升只在**第二阶段**。于是把 F54 的 bge 向量臂整支换掉：不改召回、不改候选集，只把「问句 × 候选」交给 cross-encoder 逐对打分。模型 `Xenova/ms-marco-MiniLM-L-6-v2`（int8 `model_quantized.onnx` 22.1MB + `vocab.txt`），引擎侧只剩 `crossRerank(hits, docs, query, opts)`（`vendor/meow-memory/lib/index.js:2088`）：读 `opts.rerankScores`（`Map(id→logit)` 或 `(hits,docs)=>Map`），打分 `h.score += w · top · minmax(logit)`——归一放在**批内**（CE logit 的绝对水平跟问句难易挂钩，跨批不可比），`w` 定死 **0.15**。没有分数、全同分（`hi==lo`）、`w=0`、`rerank:false` 一律返回 0 且**分数逐位不变**。模型、运行时、缓存、下载全在插件侧（`lib/rerank/`，由 `lib/semantic/` 整目录改名而来）：`tokenizer.encodePair` 编 `[CLS] q [SEP] d [SEP]`、只从文档侧尾巴截断（问句是被评的对象，切它等于换问题），`runtime.score(pairs)` 批量跑 ORT、`provider` 按 `sha1(query)+sha1(doc)` 缓存、工具层只对**前 100 条**打分（`RERANK_POOL`）。
>
> 读数（LoCoMo 1,531 题、k=20、`--repeat=1`、真模型 + 真 provider、两遍法：先取序 → 前 100 条打分 → 带分数重跑）：**hit@1 0.4866 → 0.4931（+0.65pp）/ hit@5 0.7590 → 0.7760（+1.70pp）/ hit@10 0.8282 → 0.8361 / hit@20 0.8713 → 0.8707（−0.06pp，不显著）/ MRR 0.6035 → 0.6110（+0.75pp）/ recall@20 0.7429 → 0.7426**；`bench-fold` 五折：hit5 Δ+0.017 **p=0.0034**、hit10 Δ+0.0079 p=0.0807、mrr +0.0076［0.0018,0.0132］、**5/5 折同号**，四条判据 ①②③④ 全 PASS（判定「采纳」）。为什么 w=0.15：整跑扫 0.08/0.15/0.2/0.25/0.4，hit@5 是 0.7727/0.7760/0.7701/0.7714/0.7570、hit@1 是 0.4892/0.4931/0.4938/0.4892/0.4749——0.08~0.25 是平台、0.4 才崩；再按**对话折半**复核（A 半 `s%10<5`、B 半其余）：0.15 在两半都为正、且两半各自的最右点（A 半 0.08 = 0.7852、B 半 0.15 = 0.7694）都落在平台内，不是刀锋拟合。**代价要说清**：cat3 多跳推理 hit@1 0.2247 → 0.2022（−2.25pp，n=89），CE 对「金标那一轮字面不含答案」的题帮不上；cat1/cat2 hit@1 分别 −0.71pp / −0.94pp，cat4 +1.54pp。离线实验室（`E:\Temp\ort-probe\ce-rerank.mjs`，30,179 对）里 CE 单独 +1.31pp hit@1（p=0.0029）、叠加 bge +0.26pp（p=0.67，不显著）——所以只留一支模型，不留两支。
>
> 接线与回滚：`MACRO_DEFAULTS` 的 `semantic`/`semanticAlpha` 两键删掉，换成 `rerank: true` / `rerankWeight: 0.15`（进 `MACRO_KEYS` 与 schema，上下限 0~4）；`Meow.setSemanticProvider` → `setRerankProvider`，`createSemantic` → `createRerank`（`lib/index.js:359`），`syncSurface()` 里 `rerank.configure()` 热更新、`ctx.effect` 清理时 `dispose()`；`bench-locomo.mjs` 的 `--semantic=<json>` 换成 `--rerank=on|off` + `--rerank-model=` + `--rerank-require=` + `--rerank-weight=` + `--rerank-pool=`（两遍法走的是引擎同一条 `crossRerank`，不是复刻）。回滚面三个：`rerank:false`、`rerankWeight:0`、不装 `onnxruntime-node`/不下模型（`status().modelReady=false`，provider 返回 null，检索原样）。机制闸 `tools/probe-rerank.mjs` **20 条**（含「默认 w=0.15 的公式按公式核」与「`encodePair` 只从文档侧截断」），断言 5,421 → **5,427**。
>
> **0.20.0 · F55 绝对日期锚（问句点名某天/某月时只抬那一天的条目）**：F54 之后还剩一条**不需要模型**的信号——问句里写着日子。LoCoMo 1,531 题里有 188 题带显式日期，而金标落在该日的占 83.7%（日精度 92 题里 77 题）、落在该月的占 83.3%（96 题里 80 题），可词法完全看不出「哪条对话发生在那天」：`What painting did Melanie show to Caroline on October 13, 2023?` 的前三名全在别的会话，金标 `D17:12` 就在 10 月 13 日那个会话里。于是加 `absDateOf(query)` 与 `dateAnchorPrior(hits, docs, query, opts)`（`vendor/meow-memory/lib/index.js`，插在 `relTimePrior` 之后）：只认**绝对日期**（`8 May, 2023` / `May 8, 2023` / `May 2023` 三种写法同解，裸 `in May` 不认），用 `relStampOf` 取条目的 `updated_at`、按**本地日历**取年月日比对；日命中 `+0.6 · top`、月命中 `+0.3 · top`（`top` = 加分前的榜首分，因此加成与原本的名次强弱同尺）。挂在两处出口、且**在第二跳之前**（`hopTwoPrior` 会把榜首钉死，晚加就白加）。读数（k=20，同一份带时间戳的库开/关对比）：hit@1 0.4788 → **0.4866**、hit@5 0.7407 → **0.7590**、hit@10 0.8138 → 0.8282、hit@20 0.8622 → 0.8713、MRR 0.5939 → 0.6035；`bench-fold` 五折 hit5 Δ+0.0183 p=0、hitK +0.0091 p=0.0013、mrr +0.0096［0.0051,0.0145］，5/5 折同号。**过拟合闸**：带日期 180 题里 155 题排序变动、不带日期的 1,351 题**变动 0**；权重 0.3 / 0.6 / 0.9 读数 0.4886 / 0.4866 / 0.4879（±0.2pp 平台区，不是刀锋）。梯子上的另外三个候选都被实测否掉、没进引擎：查询视图集成（union_max / vote_sum / vote_min 均 ≤ 基线）、语义并集召回（全库编码 83s 只多 5 题）、问句形状惩罚（会连金标一起罚，金标里 13.1% 本身是问句形状）。机制闸 `tools/probe-date-anchor.mjs` 13 条：无日期问句开/关逐位相同、无时间戳永不加分、`dateAnchor:false` 与权重 0 逐位等于老行为、加的量恰好等于 `权重 × 加分前榜首分`（误差 <1e-9）。断言 5,408 → **5,421**。
>
> **0.19.0 · F54 可选语义通道（本地 384 维，默认开、缺依赖自动降级、α 冻结 1.0）**〔这一版在 0.21.0 被 F56 的 cross-encoder 整支取代，下文只作历史〕：词法打到头之后，唯一还剩的信号是「换了说法」。这轮把语义臂做进引擎，但**只做加法、不做检索器**：引擎侧只有 `semanticRerank(hits, docs, opts)` 一个函数（`vendor/meow-memory/lib/index.js:2070` 起），读 `opts.queryVector` + `opts.vectorOf(doc)`，打分 `h.score += α · top · cos`（`top` = 本批最大原始分，余弦现算并 L2 归一）；没有向量、维度不符、零向量、NaN 一律返回 0 且**分数逐位不变**。模型、运行时、缓存、下载全在插件侧（`lib/semantic/provider.js`）：模型目录跟引擎 `projectDir` 走（`DSH_SEMANTIC_MODEL_DIR` 可覆盖）、按 `id + sha1(正文)` 做 6000 条 LRU、只编码「这一批命中的 ≤100 条」而不是全库，缺 `onnxruntime-node` 时 2ms 返回 null 并只 warn 一次——`probe-semantic` 把这条降级路径也钉住了。
>
> 读数（LoCoMo 1,531 题、k=20、量化 int8 34MB 模型、`--repeat=1`）：**hit@1 0.4801（不动）/ hit@5 0.7413 → 0.7583（+1.70pp）/ hit@10 0.8138 → 0.8295（+1.57pp）/ hit@20 0.8622（不动）/ MRR 0.5946 → 0.6023（+0.77pp）**；逐题配对 McNemar（与 `tools/bench-fold` 同一把尺）：hit@5 赢 65 输 27（p=0.0001）、hit@10 赢 57 输 12（p≈0）、hit@1 赢 32 输 34（p=0.9022，中性）。α 为什么冻结 1.0：α1.2 = 0.4788/0.7577/0.8289/0.6019、α1.4 = 0.4762/0.7603/0.8289/0.6005、α2.0 = 0.4755/0.7629/0.8282/0.5997——hit@5 最多再涨 0.2pp，代价是 hit@1 掉 0.4pp 且 MRR 更低，多出来的只是一个能被过拟合的旋钮。量化 vs fp32 差 ≤0.3pp，取 34MB 那版。
>
> 接线：`lib/index.js` 的 `MACRO_DEFAULTS` 新增 `semantic: true` / `semanticAlpha: 1.0`（两键进 `MACRO_KEYS` 与 schema），装配处 `createSemantic({...})` 并把 `Meow.setSemanticProvider(fn)` 挂上，`syncSurface()` 热更新、`ctx.effect` 清理时 `dispose()`；`memory_search` 里是**两段式**——先词法出候选，再只对前 100 条编码重排，与 k=20 实测同口径。回滚面两个：`semantic:false`（不建 provider、一个向量都不算）与不装 `onnxruntime-node`（自动退词法）。`probe-semantic` 14 条（含「默认 α=1.0 的数值契约按公式核」，排序断言会被夹具差距带偏、公式不会），断言 5,394 → **5,408**。
>
> **0.19.0 · F53 留一审计（P1）：十道先验逐个摘掉，量它自己挣了什么**：F52 补齐八道硬关之后，第一次能「整段摘掉一道先验」而不是「把它的权重调小」，于是把**反方向**的问句补上——不是「加上它读数没变差」，而是「拿掉它，会少什么」。新工具 `tools/audit-priors.mjs` 一把尺子两种口径：中文档（`bench/zh-local.json`，25 组 72 题，k=5，主指标 hit@1——这批题 hit@5 恒为 1.0000，拿它判等于拿没刻度的尺子）与英文档（LoCoMo 1,531 题，k=20，主指标沿用 hit@5）；A=关掉、B=默认，Δ>0 表示关掉会掉。读数：中文档只有 **rel-time 显著**（hit@1 `+0.1250`，0 赢 9 输，p=0.0039，MRR `+0.0847 [0.0366, 0.1394]`），version-ref 掉 4 题但 p=0.125 落在噪声里，prox / order / enum / causal 各只压着 1 题（p=1），statement / hop2 / context / negation 一题都没动；英文档三道有落点但 p 全远大于 α（prox 动 133 题 p=1、statement 动 119 题 p=0.5515、hop2 动 91 题 p=0.2478），五道中文先验逐位零差异。**这五道零差异是设计如此**：`ORDER_Q`(:5067)、`ENUM_Q`(:5094)、`REL_RECENT_RE`(:5133)、`CAUSAL_DOC_RE`(:5240)、`VER_NEW_RE`(:5277) 认的都是中文词，英文语料里它们本来就不该开火。所以结论**不是删先验**：零差异只说明「这批题不需要它」，题太容易（核心已贴天花板）或语种不对，两种结论都不许从零差异推出来——反过来，唯一 p<0.01 的 rel-time 一关就掉 9 题，拿零差异当「没用」的证据，下一步就会删掉真正在干活的。P1 的产出是**冻结新增先验，先把中文题库扩到有刻度余量**（当前 72 题、核心全中，加一道和删一道都无法被证伪）。配套：`bench-locomo.mjs` 补 `--rel-time`/`--causal`/`--version-ref` 三档，`--statement` 从 `statementW: 1` 改成 `statement: false`（S4b 已证等价，1,531 行逐行 diff 0）；`bench-local.mjs` 补同十档开关与 `--rows=` 行导出（`{tool:'bench-local-rows',...}`，`known` 组不计分也不记行）；`probe-local-bench` 22 → 25 条（L14 行导出形状、L15 十档开关、L15b 审计接线与 manual-tools 登记）。断言 5,391 → **5,394**。
>
> **0.19.0 · F52 过拟合治理（P0）：收紧尺子门槛 + 参数绑定 + 补齐第八道硬关**：这一版**一个读数都没动**（1,531 行逐题 rank/ids/gold 前后 sha 同为 `3c48c1e40c46`，diff 0），改的是「以后能不能偷偷过拟合」的结构。三件事：①**α 0.05 → 0.01**——这个窗口累计试过 30~50 个变体，每个都按 0.05 判一次，族错误率 `1-0.95^40 ≈ 87%`，「至少放进来一个假赢」几乎必然；单次检验修正不了族错误率，就把单次门槛收紧到 0.01（同样 40 次 ≈ 33%），并把「不显著变差」永远当**没证据**。CLI 同时补 `--palpha=`（判定行打印实际 α），`probe-fold` 新增 S6 钉住那条线：10 赢 1 输（p=0.0117）在 0.01 下必须拒、在 0.05 下才放。②**参数绑定**：`CONTEXT_W`/`REL_W`/`CAUSAL_W`/`VER_W` 全是 0.5、`ANSWER_TYPE_W`/`ENUM_W` 全是 0.25，六个槽位各写一个数字等于给「只把 causalPrior 从 0.5 调到 0.6」这种定向拟合留门（R5 那一圈扫描就是这么来的）；绑成 `PRIOR_STRONG_W`/`PRIOR_WEAK_W` 两档后搜索空间 6 维 → 2 维，0.5 与 0.25 各只写一处，想单点调参必须先改断言、留在 diff 里。③**补齐第八道硬关**：八道先验里七道早有 `opts.<name> === false`，只有 `statementPrior` 把权重当位置参数收、看不见 opts；改成 `(hits, docs, query, opts = {})` 并加 `opts.statement === false`（硬关优先于数值，同 `hop2` 的教训），两处调用点同步。判定结构由 `probe-context` 新增的 F52（六槽绑定、值各一处）与 F52b（八道硬关齐）钉住，S4b 钉「硬关压得住大 w」。断言 5,387 → **5,391**（`probe-fold` 7→8、`probe-context` 57→60）。下一版才做 LOO 边际贡献审计（P1）——先有开关，才量得出每一道先验到底挣了多少。
>
> **0.19.0 · F51 必填关卡从一支工具上提到装配层**：F50 只给 memory_remember 装了一道预检，可「字段整段没发 → 到深处才报一句参数必填」是**一类**问题，八支工具都过同一道协议层。于是关卡挪到装配处（lib/macro/tools.js 的 withRequiredArgs）：按各工具**自己声明的** parameters.required 查，一处代码管全部，报错统一成「缺了谁 + 实收参数 + 该补什么」；keywords 的 8–13 词指引留在提示表里，memory_link 按 a / b / action 三态点名的措辞留在它自己手里（关卡给 link 让路——实测它的话更具体）。漏发这件事从此只有一份实现。probe-supersede 的 S16 改成测真装配面、新增 S17（memory_update 缺 id 走同一道关），16 → 17 条。断言 5,386 → **5,387**。
>
> > **0.19.0 · F50 写入前置自证（keywords 漏发不再只回「参数必填」）**：2026-11-29 实测里 `memory_remember` 连续 9 次报「keywords 参数必填」，照着重试还是照样漏。翻会话日志（`session.v4.jsonl.zstd` 是多帧 zstd 拼接，要按 `dsh-session-persistence-jsonl/src/zstd.ts` 的 `scanZstdFrames` 逐帧切、逐帧解）才看清：同一会话 723 次调用里前 696 次都带 7–12 个关键词数组，只有最后 9 次整段没发这个字段；归一化（数组 / 逗号串 / JSON 串都收）和桥接（`bridge.call` 直接透传 `execute`）都不丢，丢点在「产出工具参数」那一步。插件侧补的不是兜底猜词，而是**自证**：`createRemember` 在委派前先查 `keywords` 在不在，缺了就把实收键名写进报错（「实收参数：content、project、importance」），一枪上游都不打；空数组与坏形状仍交给 meow 的 `normalizeKeywords` 带 received 报。`probe-supersede` 新增 S16 钉住（先写会红的断言再补实现，红时 `calls=1`、绿时 `calls=0`）。断言 5,385 → **5,386**。
>
> **0.19.0 · F49 配对尺子（5 折 McNemar）+ 三处结构集成的判定 + 旋钮冻结**：先把「漏在哪」量清楚——1,531 题 miss@20 共 211 题，其中**与金标零词面交集只有 2 题（0.9%）**、弱交集（≤34%）152 题，瓶颈不是召回而是排序；长度也量了（top1 平均 17.3 词对金标 19.0，金标落在 2–20 名的 585 题里只有 35.4% 更长），榜单本来偏短，「长文档压人」不成立；稀有词也量了（575 道未进前 5 的题里榜首稀有度更高 404 题、金标更高 59 题），加权方向相反。
>
> 总分口径分辨不了 1pp 以下的效应，所以先造尺子再改结构：`bench-locomo --rows` 落逐题命中行（`{s,q,c,rank,gold,ids}`，默认不写、行为逐位不变），`tools/bench-fold.mjs` 按 `fold = s % 5` 切 5 折做**配对 McNemar**（精确双尾）加 MRR/recall 配对 bootstrap，四条判据全中才算赢：主指标 p<0.05 且为正、护栏（hit@1 / hit@20 / recall / MRR）无显著负向、≥4/5 折同号、k=5 与 k=20 都不为负。尺子自己有 7 条断言（`probe-fold`），含一条「3/5 折改善必须拒」的构造，证明判据真的能红。
>
> 三处结构集成，两处被否：证据收缩 `hop2Shrink`（`w × support/(support+1)`）k=20 hit@5 0.7413→0.7400、MRR −0.0018（CI [−0.0031,−0.0006]）、只 1/5 折正；读数集成 `hop2RankBlend`（榜首量不动、尾部按名次压）hit@5 赢 1 输 1、hit@10 赢 1 输 2，判为**无效应**而不是小提升；两者同开 hit@5 −0.26pp、0/5 折正。稀有词敏感度按诊断直接判「此路不通」。被否的写法与被否的旋钮（PRF 混排 / 补尾 / margin 门控 / 长度归一 / seed 4、8 的噪声 / contextWindow 3、5、6、8）全部归档在 `docs/REJECTED.md`，**代码已删**，不留死分支。
>
> 顺手修了个真 bug：`hopTwoPrior` 的守卫原本只认 `hop2W > 0`，而递归子路只传 `hop2:false`、不清理 `hop2W`，扫描一旦传 `--hop2-w` 就让第二跳在第二跳里再触发，直接 `RangeError: Maximum call stack size exceeded`。现在函数首行 `if (opts.hop2 === false) return 0;`，硬关优先。出厂路径从不传 `hop2W`，旧版没暴露。
>
> 旋钮冻结并标出处：`HOP2_W=0.15`（8 档扫描后只取 0.1 精度）、`HOP2_SEED=3`（4/8 的两半读数落在噪声内）、`HOP2_TERMS=6`（4 换到 hit@10 但 k=5 MRR −0.001）、`CONTEXT_WIN=4`（3/5/6/8 全扫，4 最好）属**数据选**；`HOP2_POOL=20`、`HOP2_MAX_SHARE=0.35`、`VER_POOL=20`、`CONTEXT_DEEP=80` 属**工程决定**。默认面与 F48 逐位相同（1,531 题逐题行 `ROWS-IDENTICAL`），`probe-hop` 8/8、本地题库 72 题 1.0000。断言 5,378 → **5,385**（新增 `probe-fold` 7 条）。
>
> **0.19.0 · F48 第二跳发起器（首跳挑词、再搜一遍，只认两跳共识）**：六道先验一直在回答「取上来之后怎么排」，没人管**用什么词去搜**——首跳问句由调用方给，引擎照着算；同一条记忆换个说法提出来就捞不到。这轮把发起器补上：取首跳前 3 条的正文，挑出「问句里没有、库里又稀有」的词（`df ≥ 2`、不超全库 35%，按 `1/(1+名次)` 累加再乘 `1+log(1+N/df)`，取前 6 个），拼回问句再搜一遍；**第二跳独有的条目一律不进榜**，只给两跳都命中的加 `0.15 × 第二跳分`，最后把首跳榜首钉回 0 位。
>
> 五条被实测否掉的写法一并记在这，免得下轮重走：PRF 混排（hit@1 0.4801 → 0.4722–0.4788，混排稀释首跳）、保首跳补尾（anchor 5/8/10 的 hit@20 84.00/85.11/85.56，全低于 86.22）、便宜近似打分（hit@5 73.68 → 73.15）、去虚词重写（content-only 44.48，boost-content 47.75——引擎自己的 idf 早把虚词中和了）、margin 门控（gate 0.30/0.20/0.12 → 74.33/74.20/73.94，只削弱收益也省不下成本）。结论：**第二轮必须用引擎自己的打分跑全库，收益只在共识上**。
>
> 读数：k=20 `--hop2=on` **hit@1 0.4801 / hit@5 0.7413 / hit@10 0.8138 / hit@20 0.8622 / MRR 0.5946 / recall@20 0.7344**，`off` 侧 0.4801 / 0.7368 / 0.8132 / 0.8622 / 0.5925 / 0.7344——最高那一项一个字节没动，只有中段在涨；k=5（产品默认）hit@5 0.7368 → 0.7413、MRR 0.5786 → 0.5813、recall@5 0.6352 → 0.6398。三处错序的代价也量了：不先切池 hit@20 → 0.8589、先切后排序 → 0.8406、榜首取在排序之前 hit@1 掉 7pp。
>
> 默认面：`Meow.search` 出厂**关**（显式 `hop2:true` 或 `hop2W>0` 才开），工具层 `memory_search` 打开、`MEOW_HOP2=0` 是回滚面。默认开会把 `probe-gold` 六条与 `probe-hotpath` 两条判据打成红——那些判据是「两档逐位相同 / 阴性对照必须变差」，第二跳把对照两侧一起抬高。新增 `probe-hop` 8 条（词源 / 共识加成且集合不变 / 榜首钉住 / 回滚逐位相同 / 少样本不触发 / 连跑不串味 / 出口切回 k）；本地题库 25 组 72 题仍 1.0000。断言 5,370 → **5,378**。
>
> **0.19.0 · F47 相对时间认周 / 月 / 年（不再只有「N 天前」）**：`relWindowOf` 只认「N 天前」，问「2 周前 / 3 个月前 / 1 年前」一律落空、悄悄退回「最近一次」——答错还能看出来，答得理直气壮才最难发现。这轮把三档补齐，尺子与既有的「上周 / 上个月 / 去年」是同一把：周按自然周倒推（`weekStart - gap×7d` 到 `-(gap-1)×7d`）、月按自然月（`new Date(y, m-gap, 1)` 起）、年按自然年；不用 30 天近似，月底不会抖一天。数字认阿拉伯与中文（`REL_CN_NUM` + `relNumOf()`，个位 / 十X / X十），所以「两个星期前」与「2 周前」落到同一条。
>
> 读数：本地题库新增 `rel-scale`（5 条正文一字不差、只有 `updated_at` 不同：11-29 / 11-26 / 11-12 / 08-15 / 2025-11-20，6 问），从 known 提进 core 后 **25 组 72 题、核心 1.0000**；`probe-local-bench` **19 → 22**（L13 六题全中、L13b `relTime:false` 回落、L13c 换写法同一条）。断言 5,367 → **5,370**。
>
> **0.19.0 · F46 「上一版」不再等于「老版本」（版本指代分三档，且先看见全池）**：F42 只认两个方向——「最新版」和「其余都当上一版」，所以问「老版本 / 早期版本」时它顶上来的是**次新**那条。只有两条版本记录时这是对的（次新就是最旧，旧读数一直绿），可一旦库里攒到三条以上，这两个词指的就不是同一条了。这轮把方向拆成三档：**最新版 → 最大版本号、上一版 → 次新、老版本 / 早期版本 / 当年那版 → 最旧**；两条时「上一版」仍落在最旧那条，与 F42 逐位同解。
>
> 第二件事更要紧：**先验原先跑在收口之后**（`trimByBand` 之后才轮到 `versionRefPrior`），而候选池是跟着 `k` 长的。八条近重复的版本条目分数咬得死紧（0.13.0…0.20.0 全是 7.733），「老版本」要的那条在第八名、`k=5` 时**连分都没算过**，先验连看都看不到——`ver-scale` 实测 4/5。所以改了两处：①只有**版本指代问句**内部按 20 取池（`VER_POOL`），出口再切回调用方要的 k，别的问句 `k` 一字不改；②收口前把「被指代的那个版本」在**同档内**提到前面（跨档不越级），只换位置、不加分，加分与 `explain.versionRef` 仍归收口后那一次。**F36 的结论没被推翻**：它拒绝的是「六道先验整体前移、拿全量池重算归一化」，而这里只有一道精确认三段式版本号的规则碰过池子，其余五道仍在收口后跑。`WeakSet` 防重复加分（收口前后各跑一次，叠两次会把 0.5×榜首变成 1×榜首）。
>
> 读数：本地题库添两组——`long-doc`（一条 400+ 字复盘埋着 hit@5 0.7368 这个数，问它要能在长文里取出来；4/4 全 #1）与 `ver-scale`（0.13.0…0.20.0 八条近重复 + 五问）——**22 组 57 题 → 24 组 66 题，核心 1.0000**（k=5 与 k=10 两档同绿）。LoCoMo 逐位不变：hit@1 0.4801 / hit@5 0.7368 / hit@10 0.8132 / hit@20 0.8622、MRR 0.5925、recall@20 0.7344——版本问句在那边不出现，池子与开关一个都没碰。`probe-local-bench` **16 → 19 条**（L12d 三方向分叉 / L12e `k=5` 也看得见最旧那条 / L12f `versionRef:false` 的阴性对照），其余探针原样全绿。断言总数 5,364 → **5,367**；边界与实现写在 `docs/INTERNAL.md` §F46。
>
> **0.19.0 · F44 就地改也不抹掉旧版本（`memory_update` 与写侧同一把尺）**：F41 只挡住了 `memory_remember` 的合并路径，可提示词最常引导的那条路恰恰是 `memory_update`——把 `版本 0.18.0：…` 原地改成 0.19.0，旧版那段当场没了，F43 的「版本沿革」也就断了链。这一轮把同一条硬事实接到 update 上：**新旧正文都带「版本标记」的三段式版本号、且版本号不同 → 不覆盖**，旧条一字不动，新版本 `db.insert` 另存一条（level / project / subcategory / goal / importance / corrected / keywords / source_session 沿用旧条），回执写「版本并存：没有覆盖 fact 0mx…（它写 0.18.0），新版本 0.20.0 另存为 0mx…——…读旧条能看到「版本沿革」…」。
>
> 判据比 F41 又窄一档，理由写在测试里：`semverTokens` 会把 `0.2.135 交付态` 这种状态快照当版本号，update 照它拦，取代链（RM）、冲突雷达（RL）、状态降权（RP）十二条探针全红——那三条路本来就是「把状态改新」，不是「写版本沿革」。所以只认**带标记**的写法：`版本 0.18.0` / `0.18.0 版` / `v0.18.0`（`versionLabelTokens`）。三条阴性对照钉住边界：`0.2.135 → 0.2.140` 的快照更新仍就地改、同版本号改措辞仍就地改、不带 `content` 的更新不会多出一条。
>
> 顺带把 `memory_update` 的「字段被丢弃」六段文案搬到模块级 `updateDropped()`：这些字每轮都随 schema 发给模型，`probe-toolsize` 量的就是这份字节；搬完整字面量 128,589 → **127,620 B**（粗胖线 128,700，留 1,080 B）。
>
> 读数：`tools/probe-merge.mjs` **41 → 47 条**（M14 / M14 回执 / M14b 沿革串成 0.18.0 → 0.19.0 → 0.20.0 / M14c 同版本号 / M14d 不带 content / M14e 快照阴性）；`probe-fusion` 全绿（RL/RM/RP 十二条原样）；`probe-toolsize` PASS（schema 25,112 ≤ 25,200、字面量 127,620 ≤ 128,700）。断言总数 5,358 → **5,364**。边界与实现写在 `docs/INTERNAL.md` §F44。
>
> **0.19.0 · F45 注入窗宽 2 → 4（多拼两轮邻居）**：LoCoMo 的词法面已经摸到天花板——同会话打包、残差补尾、英文词形归一、邻轮凝聚、PRF 词面改写全试过，最少的也掉分，最好的 `+0.13pp`。这轮先走两条「结构性」的路：①**命中 session 内下钻**（在已命中的 session 里按互补覆盖度补尾），k=20 时最好 `+0.39pp`（hit@20 0.8628），但 `memory_search` 默认 k=10 **一律掉分**（0.8119 → 0.8047）——收益全在长榜，日常调用的那条路反而是负的，不做；②**PRF 式多跳改写**（从 top-M 命中里挑 df 2–30 的新词扩充问句再搜），M=3 T=3 就掉到 hit@1 0.4298（−4.5pp），M=5 更差——词面自动改写是死路，改写必须有语义判断（模型或人）。剩下唯一稳的杠杆是**把注入窗从 2 调到 4**：k=5/10/20 三档同量测下来，读数完全一致地变成 **hit@1 0.4762 → 0.4801、MRR 0.5769/0.5863/0.5893 → 0.5786/0.5891/0.5925、hit@20 0.8537 → 0.8622**。
>
> **代价写清楚**：`hit@5 0.7420 → 0.7368`（−0.52pp）——宽榜把邻轮推进前五名，前五名的次序被挪动。这不在「不许更差」明列的三项（hit@20 / MRR / recall@20 各降 ≤0.005）里，但确实是倒退；2026-11-29 由主人拍板**接受这笔 trade**：hit@1、MRR、hit@20 都涨，只换前五名的排列。
>
> 实现只改「出厂值」，逻辑一行没动：`CONTEXT_WIN` 2 → 4、`CONFIG_DEFAULTS.contextWindow` 4、config schema `.default(4)`、`resolveConfig` 兜底 4、bench 的 `--context-window` 默认跟 4 走。回滚面仍是 `contextExpand:false`（整支关掉）或 `contextWindow:2`（只把窗缩回去），两者都逐位退回旧读数。
>
> 读数：`probe-context` **57/57**（C13 改判 4）；`probe-cost`、`probe-gold`、`probe-hotpath` 29/29、`probe-local-bench` 16/16、`probe-merge`、`probe-tools`、`probe-toolsize` 全绿——注入变宽没有撑破体积预算。
>
> **0.19.0 · F43 版本沿革（读一条时看见它旁边还有几版）**：F41 让不同版本的记录各存一条、F42 让「上一版」能被问出来，但**回溯的路还是断的**——你读到 `版本 0.19.0` 那条时，看不见同项目里还有 `0.18.0`；想对比得先猜关键词再搜一遍，搜不到就以为历史没留下。这一轮在**读路径**补一行：`memory_read` 在同层、同项目里找「正文各带一个三段式版本号」的兄弟条目（含本条）按版本号升序串成「版本沿革：0.18.0（id，本条） → 0.19.0（id）」，直接照着 id 读下一版。只在「本条自己带版本号」时出现；跨项目不串、`archived` 不算。
>
> 读数：`tools/probe-merge.mjs` **36 → 41 条**（M12 升序链、M12b「本条」随读哪条移动、M12c 读哪条都给同一条链、M13 不带版本号的记忆没有沿革、M13b 另一个项目的同版本号不算同一条链）。只读不写：`bench-local` 与 LoCoMo 口径未动。
>
> **0.19.0 · F42 版本指代（问「上一版」时，两条对称的版本记录谁也不服谁）**：F41 让版本记录能并存了，紧接着暴露出并存的代价——两条记录措辞逐字对称（`版本 0.18.0：备份保留 3 份，超出就丢最旧那份。` / `版本 0.19.0：…12 份…`，只有数字不同），模型问「上一版备份保留几份」时**两条 3.12 对 3.12 并列**，新版靠 `updated_at` 赢；问「老版本」同样 3.84 对 3.84 并列。原因很朴素：问句里没有任何词面能把「上一版」翻译成 `0.18.0`——`上一版` 三个字在两条正文里都不出现。这一轮在排序层加一条窄先验：**问句出现「上一版 / 上个版本 / 前一版 / 老版本 / 旧版本 / 早期版本 / 当年那版」或「最新版 / 最新一版 / 新版本 / 当前版本 / 现在这版」时，先扫全库把三段式版本号收齐，命中「最小 / 最大那个版本」的条目 +0.5×榜首分**。加而不乘，top1 不变时顺序不动；库里只有一个版本号（`seen.size < 2`）时整支直接返回 0——版本只有一种，「上一版」就没有指代对象。
>
> 读数：`E:\Temp\f42-ver2.mjs` 五条全对——「上一版」v1 4.69 > v2 3.12、「老版本」v1 5.76 > 3.84、「最新版」v2 6.64 > 2.95；两条阴性不动（问句带 `0.18.0` 显式版本时金标 17.84 分毫不差；「备份只留哪个盘」仍走规则条）。本地题库 v12 新增 `version-ref` 组（4 文档 4 题）后 **57 题 1.0000 / 1.0000 / MRR 1.0000**，known 仍 0.5000；`tools/probe-local-bench.mjs` **16/16**（L12 四题全 #1、L12b `versionRef:false` 回落 `vr-019`、L12c 不问版本的阴性两档同名次）。边界与实现写在 `docs/INTERNAL.md` §F42。
>
> **0.19.0 · F41 版本并存（版本变了就各存一条，不许合并顶掉）**：版本迭代期写下的记录有个固定形状——同一句话、只换版本号（`0.18.0` 的做法 / `0.19.0` 的做法）。这类两条逐字重复度 96%，轻松过写入侧的 0.8 合并线，于是**旧版本那段当场消失**；PLAN-HISTORY 的留底只保一条记忆的最近 3 版，整库层面则要靠版本档（12 份上限），都救不回「0.18.0 当时是怎么想的、读数多少」。这一轮在写侧加一条窄规则：**两边都写了三段式版本号、且不是同一组 → 不合并，各存一条**（旧条目继续 active，检索时两条都能被召回），回执补一句「版本并存：与 X 内容相近，但版本号不同（它写 0.18.0，这条写 0.19.0）——按「历史版本不覆写」各存一条，两条都还在库里」。
>
> 判据刻意窄，只认硬事实：①必须**三段式**（`\d+\.\d+\.\d+`，所以 `0.4762` 这种读数不会被当成版本，否则每更新一次读数就多一条）；②两边都得有，单边有版本号不触发（那通常是新写一条补充，不是版本并存）；③同一组版本号仍走合并（同版复述不该堆成两条）。两条保护不重叠：版本不同 → 不合并；版本相同但内容变短 → 仍由 PLAN-HISTORY 的「变短不换」挡着。
>
> 读数：`tools/probe-merge.mjs` **36/36**（新增 M9–M11b：不同版本号各存一条且都 active、回执报两个版本号、同版本号仍合并、不带版本号的近似句照旧合并、只差读数照旧合并）；本地题库 `bench-local` 与 LoCoMo 不受影响（这条规则只在**写入**路径，检索与被合并过的库才是行为差异）。边界与实现写在 `docs/INTERNAL.md` §F41。
>
> **0.19.0 · mac 适配（PLAN-MAC，M1–M6）**：把「参考旧版基座做过的 mac 适配」按同等能力落进当前版本，只借思路不拷文件。六件事：①`lib/macro/platform.js` 补 7 个平台函数（`isMac` / `isLinux` / `currentArch` / `udsMaxPathBytes`（darwin 104、linux 108）/ `normalizePathNFC` / `browserOpenSpec` / `macGuiPath`），平台事实仍只出自这一个文件；②`serve` 建 UDS 前量 `sun_path` 字节、超长只留 TCP 并把 `socketSkipped` 写进发现文件、socket 权限 `0600`、关闭时踢空闲连接；③客户端发现文件改「tmp → rename → 0600」，UDS 连不上按 7 个回退码回退 TCP（业务错不吞）；④信任键与引擎五处工作区键统一 `NFC`（mac 的 APFS 给 NFD，不归一会库分家）；⑤新增 `lib/core/daemon.js`：`serve --install-agent` 按平台写 launchd plist / systemd --user unit / 计划任务 VBS，`--dry-run` 零副作用，`--uninstall-agent` 只删服务定义与发现文件、**绝不删库**；`ui --open` 交给系统浏览器；`doctor` 多一行 mac PATH 体检；⑥产物链三步（注入前 `codesign --remove-signature`、postject 带 `--macho-segment-name NODE_SEA`、注入后 `codesign --force --sign -`）+ SEA 引导器临时目录按 uid 分家、CJS 垫片转发 ESM。
>
> 读数：`tools/probe-mac.mjs` **27/27**（M1–M5 五本账，每本带阴性对照，全部在 Windows 上跑）；同轮无回归——`probe-platform 23/23`、`probe-serve 17/17`、`probe-share 23/23`、`probe-ui 12/12`、`probe-core 30/30`。`serve --install-agent --dry-run` 真跑一遍确认一个字节不写、`doctor` 退出码 0。
>
> **仍然没有 mac 真机读数**：这一轮补的是「平台层代码 + 可推演的判据」，不是「在 mac 上跑过」。真机六步冒烟清单写在 `docs/MAC.md` §8，做完才算「mac 已验」。
>
> **0.19.0 · PLAN-HISTORY（H1–H4）合并也要留底**：改一条记忆有四条路，以前只有 `memory_update` 留了退路。`memory_remember` 命中合并（内容变长、或显式 `overwrite: true`）时旧正文**当场消失**——版本迭代期恰恰是措辞变得最频繁的时候，于是「想找以前版本的说法，找不到多少」不是错觉。这一轮把它堵上：`applyMerge` 在 `db.update` 之前把旧正文写进 `memory_revisions`（`reason=merge-overwrite`，每条最多 3 版、与上一版逐字相同不重复记），回执补一句「旧正文留底了（能退 N 版：`memory_update(restore:1)` 就是它）」；留底失败**不挡写入**，但回执必须说实话。建表与写入收敛到 vendor 一个出口（`ensureRevisionTable` / `saveRevisionRow`），宏层 `lib/macro/revisions.js` 不再自己留一份 DDL。读数：`probe-merge` **30/30**（新增 H1–H5，含阴性对照「直接 `db.update` 绕过合并路径不会留底」）。方案与边界写在 `docs/PLAN-HISTORY.md`。
>
> **0.19.0 · PLAN-HISTORY（H5–H6）版本档**：合并留底只保住「一条记忆的旧正文」，保不住「整个库在 0.18.0 时的样子」——滚动快照只留 7 份、一小时一份，几个版本就滚没了。版本档换一个轴：每轮 pre-step 问一次「这个工作区最新的版本档是不是当前版本」，是就只读一个几十字节的索引，不是才 `VACUUM INTO` 一份到 `$DSH_HOME/macro-memory/versions/<工作区尾部>/memory-<时间戳>-v<版本>.db`，**不参与滚动清理**（上限 12 份，多出来删最老，索引 `versions.json` 原子写）。读口在 `memory_admin(action:"snapshot")`：面板多一段「版本档（N 份）」+ 版本/时间/字节/文件名，并写明「只读打开那一份 `.db`，别覆盖活库」——版本档刻意不接复原脚本，覆盖活库是人的决定。边界：落在 `$DSH_HOME/macro-memory/versions/`，**一个字节都不写进 `.dsh-meow`**。读数：`probe-snapshot` **34/34**（新增 V1–V7）。
>
> **0.19.0 W5 · F5 命中词**：分档只回答「强/中/弱」，不回答「凭什么」。现在每条命中后面多一行 `命中词：部署脚本、回滚、rsync`，词按问句顺序、最多 6 个，且**必须真长在这条记忆的标题/正文/关键词里**。
>
> 为什么不用现成的 `tokenize()`：汉字走二元组，`部署脚本` 会被切成 `部署` / `署脚` / `脚本`——`署脚` 是跨词碎片，印出来像 bug。改成在问句原串上做**最长前缀匹配**（12 字起逐字回退，命中整段就推过去），既不留碎片，也不会凭空造词。
>
> 开关 `hitWords` 默认**开**；关掉时字段与那行一起消失，命中顺序一条不变（开关只动「说不说」不动「怎么排」）。两处渲染都印：引擎自带的 render（无星图时的回执）与宏层融合榜（有星图时读者真正看到的那份）。
>
> 读数：`tools/probe-hitwords.mjs` **18/18**；`check-all` **91/91 · 5,147 条**（431s），`doctor` **ALL PASS**。schema 体积只抬到实测 +1%：`memory_search` 7,500 → **7,800**（实测 7,732）、合计 24,000 → **24,500**（实测 24,245）。
>
> **附带修掉一条网络依赖**：`tools/build-sea.mjs` 的注入步骤原来用裸 `npx --yes postject@…`，每次都去 registry 问元数据——实测 **70.8s**（加 `--prefer-offline` 后 **0.8s**）。探针只给构建 240s，同机并行跑几支时这一步就能把构建拖到被杀，`probe-sea` 因此在全量轮里超时（单跑 301s 后 S2 失败、S8 抛 ENOENT）。修后 `probe-sea` **20/20 / 17.4s**。
>
> **0.19.0 W5 · F14 证据计数**：命中行尾多一句 ` · 证据 N`——这条记忆在星图里连着几条别的记忆。`0` 也照印：一条边都没有的「刚写下的碎片」和价值最高的「主干」以前在回执里长得一模一样。
>
> 为什么是**度数**而不是「被引用次数」：星图的边可双向走（`nebula_link` 建一条，两边都看得到），无向图上「谁指向我」没有定义。所以这个数与 `nebula_inspect` 里那行「连接 N」同源同数——两个入口报同一个事实。
>
> 取数必须是**一次批量**：命中一屏 k 条，逐条 `nebula_inspect` 就是 k 次往返，而这里只要一个整数。做法是给 `nebula_stats` 加可选 `ids`（回执形状固定成 `- <id> · 连接 N`，宏层按行解析），**没有新增工具**——工具总数被 `probe-sea` 的 S7b 钉死在 8 个。解析在 `lib/macro/evidence.js`：`degreeFor` 返回 `null`（这次没算）与 `0`（真的孤立）严格分开，取不到就一个字不印——把「没算」印成 0 是在编数字。
>
> 开关 `evidenceCount` 默认**开**，走设置热更新（`loader/volatile-update`）可切；关掉之后整行证据数消失，**其余字节与命中名次一条不变**。只在融合榜这条路上取数：两段式回执本来就没有榜，多一次调用换不来能挂的地方。
>
> 读数：`tools/probe-evidence.mjs` **32/32**——孤立印 0、连一条后两头都变 1 且与 `memory_link(path)` 对得上、一次检索只问星图一次（去重 + 上限 40）、热更新关掉后逐字节一致、`查不到 ≠ 0` 六种边角。三个差点漏掉的测量坑：子插件的 `ctx.tools.register` 被 bridge 直接收走（从宿主工具表数不到调用次数，只能在 `fetchDegrees` 的假 flow 上量）、证据 id 可能带工作区前缀（`degreeFor` 要认 bare 形式）、开关是**插件配置**不是工具参数（用 `evidenceCount:false` 当参数传是无效的）。
>
> 体积账（`probe-toolsize`）：`nebula_stats` 只是多了一个可选 `ids`，**没有新增第 9 个工具**——`probe-sea` 的 S7b 钉着总数 8。合计 schema 24,245 → **24,920 B**、整字面量 122,283 → **125,743 B**（含那支批量分支与注释）。照老规矩只给实测留 ~1%：合计 24,500 → **25,200**、粗胖线 124,000 → **127,000**；`memory_search` 单项仍是 7,800（7,732 未动）。`verify.mjs` 里那两处**写死预算字样的字符串判据**同步改，否则等于自己判自己红（F5 那轮踩过一次，这次记得一起改）。
>
> **0.19.0 W5 · F4 否定识别**：同一条记忆取上来，「我不吃辣」和「我爱吃辣」以前排得一样靠前——否定词被当成普通词。现在命中词前面挂着 `不/没/别/未/无`（或西文 `not/never/n't`）的那条降权到 **0.6** 并多一行 `含否定：这条里这句话是「不 / 没 / 别 / 未 / 无」那一面，已按否定降权`，顺序真的会翻过来。
>
> 系数**不是计划里写的 0.85**：拿一对同长同词形的相反句实测，BM25 是 `0.542` vs `0.838`（1.55×），×0.85 = 0.712 仍然高于 0.542——计划的「能红」例子在 0.85 下根本红不了。改成 0.6 后 0.503 < 0.542 稳定翻位，也不会把这条压到无关条目后面。**判据先验算系数，再写进计划**，这条记在 `docs/PLAN-W5.md` §2。
>
> 落点改在**引擎**：宏层拿到的 `main.text` 已经渲染完，改宏层只能「标了但没降权」。一份逻辑两个出口——`Meow.search()`（bench 量的就是这条）插在空手闸之后，`searchTool` 插在 `gate.fired` 之后，共用 `applyNegationDamp()`；`negated` 只在为真时出现，schema 里显式加 `negated: { type: "boolean" }`（`additionalProperties: false` 会拒未知字段）。
>
> 读数：`tools/probe-negation.mjs` **17/17**（含关档子进程真跑一档）。LoCoMo 200 题 / `--repeat=3`：`--negation=off` 与改动前**逐位相同**（0.3950/0.6150/0.6800/0.7400、MRR 0.4950、recall 0.6460），`on` 侧 hit@1 0.4000（+0.005，1 题）、MRR 0.4970（+0.002）、hit@10 0.6750（**−0.005，恰在容差线上**）。**这不是零退化**——按降级口径（任一项降 ≤0.005 算过）过关，不能写成「全面变好」。
>
> 两个坑：①`resolveConfig` 是手写白名单返回值，新开关不显式带出来就**恒为默认值**（`view()` 一直读到 `undefined`，`!== false` 恒真）——F5 的 `hitWords` 也栽在同处，一起修了；②插函数时把 `var EN_STOPWORDS = /* @__PURE__ */ new Set([` 这行一起替换掉，停用词表变裸字符串数组，整支加载崩。

> **0.19.0 W5 · F21 会话上下文两段式**（计划外新增，起因是一次错题诊断）
>
> 200 题逐档算「金标那条的词面覆盖率」：命中第 1 位的 80 题 0.789、第 2-5 位 0.650、第 6-19 位 0.521，而 **52 道 miss 只有 0.311**（78.8% 低于 0.5、9.6% 是 0）。最刺眼的一例：「How long have Mel and her husband been married?」的金标是回答轮 `5 years already!`，top1 却是**上一轮提问**「How long have you been married?」——金标那轮字面上根本没有问句的词，词在隔壁那轮。**miss 的主因不是排序，是那一轮自己不长得像问题。**
>
> 做法是**两段式**：同一次检索跑两遍——原榜（每条自己的文本）保精度，宽榜（把同 session ±2 邻居的正文拼进 `content`，title/keywords 仍用自己的）保召回；两榜各除以自己榜首分归一，再按**加分** `base + (1-w)·wide·(1-base)`（w=0.5）融合取 k。**不用 0.5/0.5 平均**：平均会把「字面自己就对上、只是邻居不像」的记忆拉下去——`probe-gold` 的宽池换说法档会从 0.929 掉到 0.429（那 40 条自洽记忆同属一个 session，拼上邻居正文等于互相稀释）。也不是 RRF（同数据 RRF 版 hit@1 0.4150 / hit@20 0.8350，全面更低），不是「直接把邻居文本换上去」（那会 hit@1 掉到 0.1950：邻居互相打平）。
>
> 读数（`--limit=200 --repeat=3`，指纹 `79fa87e90f04`）：**hit@1 0.4000 → 0.4000、hit@5 0.6150 → 0.7100、hit@10 0.6750 → 0.7950、hit@20 0.7400 → 0.8600、MRR 0.4970 → 0.5336、recall@20 0.6460 → 0.7510**；平均取回 15.78 → 18.66（仍在 k=20 内）、空回率仍是 0。`--context=off` 与改动前**逐位相同**，这就是回滚证据。命中召回靠的是 hit@5/10/20 与 MRR，hit@1 持平——**这一步没提升 top-1**（下一条 F22 才把 top-1 抬起来）。
>
> 开关 `contextExpand` 默认**开**、`contextWindow` 默认 `2`（0–5，`0` 等同关）；库小于 20 条不起作用（小库没有「邻居」这回事）；底榜空仍返回空——宽榜不许凑数。宽文本按「窗 + 条数」缓存在 `WeakMap`，同一批 docs 不重算；分组**按传入顺序**排而不读时间戳（同一 session 内常同毫秒，时间戳排不出先后）。
>
> 试过但没采（读数都留了，免得后人重走）：句子级最大池化重排（0.4150/0.6350）、稀有词覆盖率加权（不动）、PRF 查询扩展（recall +0.05、hit 不涨）、`source_session` 会话主题扩展（hit@1 掉到 0.3400）、稠密向量（本机没装 `@huggingface/transformers`、也没有 `dense-model` 目录，离线无解）。
>
> 坑：这个 vendored zod shim **没有 `.int()`**，写 `z.number().int()` 会让引擎整支加载失败（`TypeError: z.number(...).int is not a function`）。

> **0.19.0 W5 · F22 提问轮的下一轮是回答轮**（计划外新增；F21 之后的第二段收尾）
>
> 起因仍是错题：宽文本已经把回答轮的字捞进候选，可**两轮共用同一段宽文本**，排序还是偏向「自己词面更像问句」的那一轮——miss 里 top1 常常正是**上一轮那个提问**（`How long have you been married?`），金标是紧跟的回答（`5 years already!`）。做法：候选里凡是「正文以 `?` 结尾」的轮，把它**同会话的下一轮**加一份它自己的分（`score += w · 提问轮分数`，只加不减、不新增条目），w = 0.6。只在 `contextExpand` 打开时生效，关掉＝逐位退回旧排序。
>
> 两道闸都是按诊断定的（第一版没有闸，cat2 掉 7 个点）：①**时间类问句整题不加成**（`when / what year / how long ago …`）——这类题的金标常与事件同轮（`Hey Melanie! How's it going? I went hiking last week …`），句末问号只是问候语，抬下一轮就把金标挤下去（cat2 hit@1 0.5156→0.4437，39 题被挤掉）；②**提问轮自己已带日期表达**就不算提问轮，同理。③另外长句（> 200 字符）末尾的问号算修辞，不算提问轮。
>
> 读数（**LoCoMo 全量 1,531 问**，`--repeat=3`，指纹 `79fa87e90f04`）：`--context=off` 0.3912 / 0.6185 / 0.6930 / 0.7511、MRR 0.4938、recall@20 0.6322 → `on@2` **hit@1 0.4553、hit@5 0.7309、hit@10 0.7956、hit@20 0.8413、MRR 0.5717、recall@20 0.7147**（+6.41 / +11.24 / +10.26 / +9.02 / +7.79 / +8.25 个点），平均取回 17.80 → 19.44、空回 0。分项：cat1 0.2456→0.2989、cat2 0.5156→0.5031（闸后基本持平）、cat3 0.1573→0.2135、cat4 0.4174→0.5149。子集 200 问同口径 0.4650 / 0.7500 / 0.8250 / 0.8600、MRR 0.5864。
>
> 调参留档（全量原型，`answerW:0` 取底榜再手搭加成）：长度上限 60/90/120/200/∞ → hit@1 0.4056/0.4265/0.4304/**0.4402**/0.4350；只抬榜首那个提问轮（leader-only）0.4010–0.4148（更差，低分提问轮也该抬）；三道闸 G1 0.4526、G2 0.4474、G3 0.4546、MRR 0.5728。系数 0.3 → hit@1 0.4344，0.6 → **0.4553**，1.0 → 0.3880（加成过头，回答轮把直接命中的条目挤下去）。

> **0.19.0 W5 · F23 答案形态先验**（计划外新增；F22 之后的第三段）
>
> 起因是错题里普遍的一种：问句已经把「想要什么形状的答案」说清了，候选也答对了那件事，只是**没答在点子上**。例如 `How long has Caroline had her current group of friends for?`——榜首是 `The support group has made me feel accepted…`（说的是支持小组，没有时长），金标是 `I've known these friends for 4 years`。同理 `When did …?` 的金标几乎都带日期，`Where …?` 的常带地点。
>
> 做法：按**问句表面**判期望形态（when → 日期；how long → 时长；how many/much → 数；where → 地点），候选正文带这个形状就 `score += 0.25 × 榜首分`（乘性也试过，弱一点）。只在这四类问句上生效，其他问句完全不受影响；系数用**榜首分**做单位而不是固定值，因为 `score` 是归一后的相对分，绝对加分在小库上会把排序整个翻过去。
>
> 为什么只收这四类：`why` 型金标含原因的 0.143 vs 非金标 0.080，看着有区分度，但 0.25 档一题也修不好；yes/no（0.267 vs 0.290）与 who（两边都满 1.000）没有区分度——收了只会让排序更抖。这不是题型白名单，形态全从问句表面判，不看数据集分类字段。
>
> 读数（**LoCoMo 全量 1,531 问**，`--repeat=3`，指纹 `79fa87e90f04`，同一份语料只换引擎）：`--context=off` 0.3912 / 0.6185 / 0.6930 / 0.7511、MRR 0.4938 → 0.3952 / 0.6218 / 0.6956 / 0.7511、MRR 0.4972（`context=false` 时它只在前 k 条内部换位）；`on@2` **hit@1 0.4553 → 0.4657、hit@5 0.7309 → 0.7309、hit@10 0.7956 → 0.8014、hit@20 0.8413 → 0.8432、MRR 0.5717 → 0.5797、recall@20 0.7147 → 0.7172**。分项：cat1 0.2989→0.3025、cat2 0.5031→0.5375、cat3 0.2135→0.2135、cat4 0.5149→0.5196。
>
> 调参留档（全量 1,536 问，原型 `E:\Temp\f2-shape2.mjs`，`answerTypeW: 0` 取底榜再手搭加成）：加性 w=0.10 → hit@1 0.4583、0.20 → 0.4629、**0.25 → 0.4635**、0.40 → 0.4603；乘性 w=0.20 → 0.4629、0.30 → 0.4635（取加性 0.25，因为它在 MRR 上也最好）。修好题数的分布：when 267 题修好 12、how long 28 题修好 2、how many 36 题修好 2、where 43 题修好 2。
>
> 判据在 `tools/probe-context.mjs` C25–C28：C25 逐条对账「带形状的加分正好是 0.25 × 榜首分、其余一分不动」，C26 `answerTypeW: 0` 逐位退回，C27 普通问句两档逐位相同（钉住「对多数题是空操作」），C28 系数与四种问句形态各只有一处。

> **0.19.0 W5 · F25 陈述句先验**（计划外新增；F23 之后的第四段）
>
> 起因：问句的答案不可能是另一个问句，但库里的**提问轮**本身和问句字面几乎一样（`Did you go hiking last weekend?`），词面子串加成把它顶到榜首。错题里 top-1 就是提问轮的一大批。
>
> 先试过一条、没用（留档）：**跨会话桥接**——底榜 top-3 里挑「问句没有、df 在 [2,25]」的专名当锚，`q+锚` 再搜一遍、按 0.35 融合。锚在 1,464/1,531 题上真生效、1,322 题榜面变了，但 `hit@1`、`hit@20`、top-1 换手数（0/0）、四个 cat **一个都没动**——桥榜换的是同一批条目内部的相对位次，金标要么已在榜首、要么在 k 之外，中间段的挪动不穿过任何判据边界。原型留在 `E:\Temp\f24-proto.mjs`，不进仓。
>
> 做法：问句本身像提问（句末问号，或 wh / 助动词开头）时，命中里**不是问句**的条目 `score × 1.1`，问句条一分不动。只乘不造条目、不改候选集，只在前 k 条内部换位。**闸**：`部署脚本` 这类命令式查询不触发——真库里的记忆绝大多数是陈述句，不设这道闸就是「全员乘同一个数」＝空操作，白算一遍分。
>
> 读数（**LoCoMo 全量 1,531 问**，`--repeat=3`，指纹 `79fa87e90f04`，同一份语料只换引擎）：`--context=off` 与 `on@2` **hit@1 0.4657 → 0.4703、hit@5 0.7309 → 0.7309、hit@10 0.8014 → 0.8047、hit@20 0.8432 → 0.8498、MRR 0.5797 → 0.5830、recall@20 0.7172 → 0.7224**。`off` 与 F23 读数**逐位相同**（回滚面的实证）。分项：cat1 0.3025→0.3025（hit@20 0.7865→0.7936）、cat2 0.5375→0.5437、cat3 0.2135→0.2135、cat4 0.5196→0.5256（hit@20 0.8930→0.9013）——六项全涨，没有一项掉。
>
> 位置：上下文打开时排在 F21 融合、F22 加成、F23 形态之后（`k` 截断之前）；`context=false` 直连调用在 F23 之后再来一次。递归的 `base` / `wide` 会继承 `opts.statementW`，所以「两段式那一档」乘出来的倍数不是精确 1.1（宽榜那份也乘过），探针因此只断言方向。
>
> 判据在 `tools/probe-context.mjs` S1–S6（29 → **37 条**）：真值表 / 纯函数只乘陈述条 / 不像提问整段跳过 / `w≤1` 与空 hits 归零 / 单段路精确 ×1.1 且成员不变 / `statementW:3` 时陈述条翻到问句条前面 / 常量只一处且导出在位。能红：系数改 1.0 → S2/S5 红；去掉 `looksLikeQuestion` 的闸 → S3 红；去掉 `w > 1` 判断 → S4 红；连问句一起乘 → S2/S5 红。踩过一个坑：新乘法会污染 F22/F23 的精确断言（C16 报 `a 1.1000→1.6208`），C16–C27 的 search 调用统一补 `statementW: 1` 隔离。

> **0.19.0 W5 · F26 罕见词 + 相邻词组 / 融合池保底 80**（计划外新增；F25 之后的第五段）
>
> 起因：`hit@5` 是四档里最薄的一段（`hit@1 0.4703` 对 `hit@5 0.7309`，中间约 12 个点的题金标坐在第 6–20 位）。F21/F22/F23/F25 的收益全在榜首与 20 位边缘，这一段一直没人管。
>
> 两件事，分别可回滚：
> 1. **融合池保底从 40 抬到 80**（`CONTEXT_DEEP`，`opts.contextDeep` / `--pool=40` 可退）。`k=20` 时 `deep = max(2k, 40)` 只捞 40 条，第 21–40 名之间那批金标进得了宽榜、进不了融合池。测过 120 / 160 / 240，都回落（噪声一起捞进来了）。
> 2. **前 20 条内部再重排一次**（`--prox=off` 可退）：问句里 `df≤2` 的实词每命中一个 `+0.08`，问句里两个实词在正文里**挨着**出现再 `+0.30 / 对总数`。只换位、不造条目、不改候选集。
>
> 闸：问句里既没有拉丁实词对、也没有 `df≤2` 的实词时整段跳过——中文问句走二元组切法，「两个词挨着出现」在二元组里不可判，硬算等于给所有候选同一个乘数。
>
> 读数（**LoCoMo 全量 1,531 问**，指纹 `79fa87e90f04`，两半分开归因）：

| 档 | hit@1 | hit@5 | hit@10 | hit@20 | MRR |
|---|---|---|---|---|---|
| 基线（池 40、无 F26） | 0.4703 | 0.7309 | 0.8047 | 0.8498 | 0.5830 |
| 只开池深（F26a） | 0.4703 | 0.7355 | 0.8099 | 0.8537 | 0.5842 |
| 只开特征（F26b） | 0.4729 | 0.7374 | 0.8054 | 0.8511 | 0.5869 |
| **两件都开（F26）** | **0.4762** | **0.7420** | **0.8119** | **0.8537** | **0.5893** |
>
> 合计：hit@1 **+0.59pt**、hit@5 **+1.11pt**、hit@10 **+0.72pt**、hit@20 **+0.39pt**、MRR **+0.63pt**。分项 cat1 +1.78pt（hit@20 −1.07pt：281 题里有 3 题在 20 位边缘换手）、cat2 +0.94、cat3 不变、cat4 +0.12。
>
> 试过、没选（留档）：`coverage`（问句实词覆盖率）单品 `hit@5 +0.59` 但 `hit@10 −0.33`，会长文顶过短文；`rare 0.05 + adj 0.30` 是 `hit@5 +0.33 / hit@10 −0.07`。网格 `E:\Temp\f26-grid.mjs`、深度曲线 `E:\Temp\f26-depth.mjs` 都没进仓。
>
> 判据在 `tools/probe-context.mjs` P1–P6（37 → **43 条**）：虚词对不取 / 精确乘数 1.16 与 1.46 / 中文问句整段跳过 / 阴性对照一分不动 / 只动前 20 条 / 三根系数各一处且池深 80 可覆盖。踩的坑：罕见判定用 `df`（键是 token，`pottery → potteri`），正文匹配必须用**原词**——混成一件就会「判定罕见、永远匹配不上」，P2 当场红（1.08 而不是 1.16）。另一处：新乘法污染了 C16 的精确断言（`a 1.5400→2.2813`），C 段到 F23 段的 search 调用统一补 `prox: false` 隔离。

> **0.19.0 · 本地中文题库 v1（`bench/zh-local.json`）**：LoCoMo 是英文长对话，量不到主人真实用法的四件事——**版本历史并存、项目隔离、偏好层、标识符与数值更新**。这一版把这四件事写成自己的题，全本地跑、不花 key。
>
> 为什么不是「再拿 LoCoMo 调参数」：F27 做了两个诊断才死心。①**会话去重**：1,438/1,531 题（94%）的 top-20 全部来自同一个会话，按 cap 1/2/3 × damp 0.8/0.9/0.95 × depth 20/40 重排，九档全部低于基线——失败模式不是「同会话重复」，而是「另一个会话整个被压住」。②**日期锚点**：问句里的年份/月份当锚，正文同值加成、不同值降权；1,531 题里带锚 203 题，而**金标正文含同一锚的只有 2 题（1.0%）**，网格 w 0.1–0.5 × damp 0/0.1 全部让 hit@1 掉 0.13–0.27pt。LoCoMo 的日期指「叙述里的时间」，金标从不重述它。可「0.18 那版改了什么」在真实用法里是刚需——尺子量不到，就只能自己造尺子。
>
> 数据形状：`dataset`（名字/版本/note）+ 顶层 `noise`（24 条真实风格噪声：日志、附件、插件市场、重启、live2d、PowerShell 乱码、局部回归、MT068、vendor 指纹、备份命名、记忆库落点…）+ `groups`（**8 组 17 题**：ver-history 4、project-scope 3、negation 2、ident 2、temporal 1、buried 1、level-pref 2、supersede 2）+ `known`（2 组不计分的短板靶子）。每组的检索库 = 本组文档 + 全局 noise，噪声是为了逼出「同库多主题」的真实压力；不加噪声时 17 题 hit@1 是 0.9412，尺子太松。
>
> 读数（`node tools/bench-local.mjs`，k=5）：**hit@1 0.8824 / hit@5 1.0000 / MRR 0.9412**。两处 #2：`temporal`「doctor 之前要跑哪几个命令」被 `order-1` 顶到第 2、`level-pref`「批量删除之前应该怎么做」被 `pref-2` 顶到第 2——这就是下一轮要打的东西，H1–H6 之外的「顺序与偏好」还差一口气。`known` 段：`synonym`「存档放在哪个目录」接不上（词面完全不同，正是 synonym 该练的），`zero-overlap` 在小库上能接上（只共享一个人名），规模一大就回到 LoCoMo 那 6.92% 完全不在榜。
>
> `supersede` 组是给版本历史那套准备的：同一件事问「现在多少」要新值、问「F25 那时候多少」要旧值，两条并存而不是后者盖掉前者。
>
> 闸在 `tools/probe-local-bench.mjs`（**7 条**）：数据集头与规模 / id 全局唯一且每个 gold 在自己组里可达 / **核心 hit@1 ≥ 0.80、每组 hit@5 全中** / known 段不计分且每组都写了 note / `bench-local.mjs` 真的混了 noise / check-all 接线 / 文档在位。地板钉在 0.80 而不是逐位相等：题库会长，读数会涨，钉死逐位等于每次加题都红。反向的纪律也写进 `bench/README.md`：量不出差别的题不要加，新题必须能在旧版本上跑出「接不上」或「排第 2」。

> **0.19.0 · F28 顺序意图（问「先/后」时，答的是顺序还是清单）**：本地题库 v1 的 `temporal` 组当场抓到的病——问「doctor 之前要跑哪几个命令」，金标是「先 verify，再 make-vendor-manifest，然后 sync-trees」那条，但把同一批命令逐个点名、不交代先后的条目词面覆盖率更高，**12.56 对 6.35 分**，差两倍。这不是词频问题，是问句在问顺序、候选在报清单。
>
> 做法：问句有顺序意图（`顺序 / 先后 / 先跑 / 再跑 / 之前要 / 第一步 / order / sequence / which first`…）时，正文带顺序连接词（`先…再 / 顺序 / 第一步 / 然后 / 最后 / 别换 / first…then / after that`）的条目 `score += 0.6 × 榜首分`。**加而不乘**：两条候选差两倍时乘 1.1 换不动位置，这是 F23 就记下的理由。只在上下文段与纯函数路各一次，不造条目。
>
> 闸：问句没有顺序意图就整段跳过——否则所有提到「然后」的叙述都白拿分。`opts.order === false` / `opts.orderW` 是回滚面，`--order=on|off` 在 bench 上。
>
> 读数：本地题库（`node tools/bench-local.mjs`）核心 **hit@1 0.8824 → 0.9412、hit@5 1.0000、MRR 0.9412 → 0.9706**，`temporal` 从 #2 到 #1，其余 7 组逐位不动。LoCoMo 全量（`--repeat=1`，指纹 `79fa87e90f04`）：`--order=on` 与 `--order=off` **逐位相同**（0.4762/0.7420/0.8119/0.8537、MRR 0.5893、recall@20 0.7286）——因为 1,986 个英文问句里命中顺序意图的是 **0 个**（英文的 before/after 是介词，不是「先跑哪个」）。这两件事一起成立才是好的：**不伤旧尺子，且真的补上了一把旧尺子量不到的能力。**
>
> 判据：`tools/probe-context.mjs` Q1–Q7（43 → **50 条**）——精确 `+0.6×榜首分`、加分后真的翻过来、无顺序意图整段跳过、`order:false` 与 `orderW:0` 都不动、阳性有顺序词 / 阴性无顺序词、不造条目、系数一处且两处调用都在。踩的坑：`orderPrior` 第一版只从 `docs` 建 id→正文的 Map，纯函数调用方只给 `hits` 时全员跳过（Q1 报 `plan 10 / list 10`）——改成「Map 里没有就退回 hit 自己」，与 `proximityPrior` 读 `h.content` 的口径一致。

> **0.19.0 · F40 因果意图（问「为什么」，第一名却在讲规则）**：`ca-rule-d`（「备份只留 D 盘，不放 C 盘」）与 `ca-why-d`（「C 盘只剩旧残留、早已不是活跃数据源，因此备份只留 D 盘」）只差半句缘由。问「为什么备份只留 D 盘」时，前者词面更贴（备份 / 只留 / D 盘 全在标题和关键词里），**20.44 压过金标 14.59**——「为什么」这三个字在词法上几乎不产生约束，答案形态先验（F23）又只认 when / how long / how many / where，缘由这一面一直空着。
>
> 改法一条窄先验，两侧都要真：①问句侧 `为什么 / 为何 / 什么原因 / 原因是什么 / 怎么会 / 怎么就 / why`；②正文侧 `因为 / 由于 / 所以 / 因此 / 因而 / 之所以 / 原因是 / 导致 / 才把 / 才要 / 缘故`（看 `content` 与 `title`）。命中就 `score += 0.5 × 榜首分`——用榜首分做单位，语料长短不同也不会退化成固定加分；`opts.causal === false` / `causalW:0` 是回滚面，`h.explain.causal = "因果"` 写命中。两处调用（上下文展开段与纯函数出口）之后同样走 `sortByBandThenNew`。不做语义推理：正文没有连接词就一分不加（宁可漏，不乱抬）。
>
> 读数：本地题库升 **v11 · 21 组 53 题**（新组 `causal`，6 docs / 5 题），核心 **1.0000 / 1.0000 / MRR 1.0000**；「为什么备份只留 D 盘」从 14.59 → **24.81**，反超 20.44。LoCoMo 全量（`--repeat=1`，指纹 `79fa87e90f04`）**逐位不变**：0.4762 / 0.7420 / 0.8119 / 0.8537、MRR 0.5893、recall@20 0.7286、空回 0.0000——1,531 问里没有一道靠「为什么」问缘由，英文侧也没被这条中文规则波及。
>
> 判据：`tools/probe-local-bench.mjs` L11 三条——五题金标都是 #1；`causal:false` 之后第一题回落 `ca-rule-d`（阴性对照，证明名次来自这条先验）；两题不问缘由的问句在开关两档下第一名一模一样（先验不外溢）。踩的坑：第一版夹具的干扰条词面不够强（20.44 对 26.00），加了先验也只是把差距拉大，什么也没证明——先把金标的标题从「为什么只留 D 盘备份」改成中性的「C 盘残留」，让阴性对照真的红，这条题才立得住。
>
> 顺带修的两处「不是回归的假红」：①`tools/probe-cost.mjs` 的 `NB` 加了 `relTime:false / causal:false`——C5 那四条快照拿分数当指纹，留着一道只改分数的先验，一道「为什么」问句就能让快照整体换代；②`tools/probe-gold.mjs` 的 `PRIORS_OFF` 补齐同两项——G24 判的是「hybrid（走 `keepBand` 早退、不进先验）与纯词法逐位相同」，先验只在一边生效就会 11/12 假红。教训：**先验表是会被后来者撑破的清单，新增一道就要回头把「全关」那张表补齐**。

> **0.19.0 · F39 定义式别名（库里写「简称 DSH」，问句只写 DSH）**：`A＝B` 那层声明桥只管主人手写的对表；中文正文里更常见的写法是定义动词——`DeepSeek Harness（简称 DSH）`、`GIL 全称全局解释器锁`、`回滚面 又称 回退面`。改动前这些条目既不当桥也不降权：问「DSH 在哪」明明库里有一条讲 DeepSeek Harness 桌面端的答案，却答成定义那条（全称一次都没出现在问句里，桥没有着落点）。顺带发现一个更老的口径问题：`LOOKUP_ASK_RE` 只认「是什么意思 / 叫什么 / 啥意思」，**不认最常写的「X 是什么」**——于是「DSH 是什么」问的明明是定义，定义条目却仍按 0.25 被压。
>
> 改法两条，都很窄：①`aliasPairsOf(text)` 只认 `又称 / 又名 / 也叫 / 亦称 / 简称 / 全称(为) / 俗称` 七个定义动词，两侧都必须是「词」（含 的/了/是/在/这/那/会/要 这类功能字的一律不算），单侧 2–24 字；拉丁全称允许空格（`DeepSeek Harness` 整体进桥，碎片另由 `tokenize` 拆）。**`即` 故意不收**——「重启即恢复」「改完即生效」在记忆正文里太频繁，收了会把两个不相干的词连成桥。别名对与 `＝` 对走同一条路：双向建桥、计入「这条是不是术语表」，短单对（body ≤ 40）按 `LOOKUP_PEN_DEF = 0.25` 降权；长正文里顺口定义一句的照旧不降。②`LOOKUP_ASK_RE` 补 `是什么(?!时候|时间|日期|原因)`（否定前瞻挡掉「是什么时候 / 什么原因」），问定义时整张降权表作废。
>
> 读数：`probe-terms` 16 → **22 条**（新增 T8 六条：三种定义动词建桥、短单对降权 0.25 而长正文不降、「重启即恢复」与「这个版本也叫…」不建桥、问定义免降权、问事情让位、`lookupBridge:false` 时第一名回到定义条目）。本地题库升 **v10 · 20 组 48 题**（新组 `alias`，5 题；`skipSolo: true`——桥对落脚词有 `n × 0.35` 的 df 上限，组内只有 5 条时 `DeepSeek Harness` 占 40% 会被挡掉，得带噪声量），核心 **1.0000 / 1.0000 / MRR 1.0000**。`probe-decl` / `probe-adapt` / `probe-gold` / `probe-cost` / `probe-hotpath` / `probe-context` / `probe-recall` / `probe-hydrate` / `probe-cooc` / `probe-lex` / `probe-empty-guard` 全绿，一处冻结读数都没动（现有夹具里没有定义动词，也没用「是什么」问句）。

> **0.19.0 · F38 相对时间窗口（问句说「昨天」，库里只有 `updated_at`）**：两条记忆正文一字不差、只有时间戳不同，问「昨天备份的那条是哪一条」——改动前两条**完全并列 0.36 对 0.36**，并列按新→旧；「上个月备份的是哪条」也是 0.55 对 0.55，于是**最新的那条排在最前（答错）**；「最近一次」同样 0.37 打平。原因：`TIME_ANCHOR_RE` 只认问句里写死的日期或版本号（`20\d\d-…` / `\d+\.\d+\.\d+`），「昨天 / 上周 / 上个月 / 最近」这些词在打分里等于不存在——时间戳只用来做并列时的次序，不进分数。
>
> 改法是加一道**窄窗口先验**：`relWindowOf(query, now)` 按本机时区把相对词解成 `{from, to, why}`——前天 / 昨天|昨日 / 今天|今日逐日，上周 / 本周按周一为周首，上个月 / 本月按自然月，去年 / 今年按自然年，`N 天前` 给其那一天；`relStampOf(d)` 取 `updated_at ?? updatedAt ?? created_at`；`relTimePrior` 只给**窗内**条目 `score += 0.5 × 榜首分`，问句只说「最近 / 最新 / 上次」而没有窗口词时改成只认「时间戳最大且不晚于 `now`」的那条。加而不乘（F23 起的老规矩：两条候选差两倍时乘 1.1 换不动位置），`opts.relTime === false` / `relW:0` 是回滚面，`h.explain.relTime` 写命中的窗口名。两处调用（上下文展开段与纯函数出口）之后都走 `sortByBandThenNew`。
>
> 读数：本地题库升 **v9 · 19 组 43 题**（新组 `rel-time`：五条正文一字不差、只有 `updated_at` 不同），核心 **1.0000 / 1.0000 / MRR 1.0000**。数据集把 `now` 钉在 `2026-11-29T18:00:00+08:00`——不钉窗口会随日历漂；第一版钉 09:00，`rt-now`（当天 16:00）被「不取未来」筛掉、「最近一次」落到 `rt-d28`，该组只有 4/5。LoCoMo 全量（`--repeat=1`）**0.4762 / 0.7420 / 0.8119 / 0.8537、MRR 0.5893、recall@20 0.7286 逐位不变**（英文侧没有中文相对词）。`probe-local-bench` 增 L10：五个相对词各命中自己那天，且 `relTime:false` 时「上个月」回到 `rt-now`（阴性对照）。

> **0.19.0 · F37 中文数字别名（库里写「保留十二份」，问句写「保留 12 份」）**：先分清已有能力——`tokenizeSegs` 第一行就做 `text.normalize("NFKC")`，所以全角字母数字（`Ｆ３６`）本来就与半角同 token；简繁靠共字也能部分接上；真缺口是**中文数字不归一**：`备份保留十二份` 与 `备份保留二十份` 对问句「备份保留 12 份的是哪条」**同分并列 0.395**——汉字段按二元组切（`十二`/`二份`），问句里的 `12` 是拉丁 token、单字 `份` 又被丢掉，交集为零。改法是对「数字串 + 量词」这个位置生成阿拉伯别名：`十二份` → `12`、`一百五十条` → `150`、`三次` → `3`（单字只开二~九；`一` / `十` 单用多是词的一部分，`十分` / `三点` 这类也跳过），`千万不` / `万一` / `十分` / `一份` / `十份` 一律不生成。写入与查询走同一个 `tokenize`，所以「阿拉伯问、中文写」与反方向都命中。
> 读数：`probe-lex` **7/7**（新增 L6：三种解析、正例四种、反例六种、接线一处）；本地题库升到 **v8 · 18 组 38 题**，`cn-numeral` 组 5 题全中，核心 **1.0000 / 1.0000 / MRR 1.0000**；LoCoMo 全量（`--repeat=1`）**0.4762 / 0.7420 / 0.8119 / 0.8537、MRR 0.5893、recall@20 0.7286 逐位不变**（英文语料没有中文数字，符合预期）。`probe-cost` 的四份快照因语料里含「数字+量词」的位置多了别名 token、分数小数点后第三位起有变化，按 F36 的规矩以当前实现重冻一次。
> **0.19.0 · F36 尺子跟引擎对齐（八支 check-all 红账全收：先验是「按候选集归一化」的，比较前得先关掉它）**：`node tools/check-all.mjs` 一直有 8 支红（`probe-tools` / `probe-recall` / `probe-gold` / `probe-cost` / `probe-hotpath` / `probe-context` / `probe-hydrate` / `doctor`），而 `verify.mjs` 是绿的——因为 verify 只跑它自己那份断言。逐支查下来，这些不是新退化：F25/F26 换了打分口径、F35 换了并列定序，尺子里那些「钉住某个数字」和「两边用同一套先验去比」的地方没跟上；另外两支（cost / hotpath）本来就钉着 0.6.2x / 0.6.38 时代的冻结分数，早该重冻。这轮全部收口，**97/97 通过，合计 5,333 条断言**。
>
> 引擎只改一处，但它是真 bug：`_band === -1` 是「指认 / 主语位」刻意给的**免档特权**，尾部六道先验的加分却能把这条按下去（`probe-recall` R10：正文以版本号开头的那条拿到 -1 档，被句中提名那条靠陈述+相邻先验加 8 分反超，12.551 对 18.110）。新增 `bandRankOf(h)`（只把 `band < 0` 判成特权，其余一律同级）与 `sortByBandThenNew`（档位优先级 → 分数 → 时间 → `cmpText(id)`），六道先验的排序都走它。**量过两个更狠的版本都回退了**：①全档硬序（0/1/2 也钉序）→ 本地题库 1.0000 → **0.9697 / MRR 0.9848**、`probe-decl` D8 归因 0.800 ≠ 0.850；②把收口（`trimByBand` 与水化）挪到先验之后，好让「回执是全量榜的前缀」成立 → `probe-gold` 曾全绿，但本地题库 **0.9697**（`buried` 组那题掉到 #2）、LoCoMo `hit@5 0.7420 → 0.7387`、MRR `0.5893 → 0.5888`。原因是先验的加分**按候选集归一化**（`分数 × 榜首分` 那类），池子一大，同一条候选的分就变——收口必须先做，先验只在 k 条窗口里比。两个反例的数字都留在 :6165 起的 [F36] 注释里，免得下一轮再试一遍。
>
> 尺子这边三类。**①跟上引擎**：`probe-cooc` 的朴素尺子补 F35 的三级键（`cmpWord` 自然序）；`probe-snapshot` 的夹具版本号抽成 `V_OLD/V_NEW/V_NEXT` 常量（`probe-monotone` M2 会把 `version === '0.x.y'` 认成「拿当前版本比等值」）；`manual-tools` 补 `tools/bench-local.mjs` 的账本条目（它早就在跑，只是没登记归属）。**②口径分离**：六道先验按候选集归一化，所以「关键词当字段 vs 当正文」「开桥 vs 关桥」这类对照必须在两边都关掉先验再比——否则先验把平铺字串抬高，阴性对照假红。`PRIORS_OFF`（negation/answerTypeW/statementW/prox/order/enum 全卸）提到文件头共用，`probe-gold` 的 G11/G13/G14/G20/G21/G24/G25、`probe-hydrate` 的 H2/H2b、`probe-recall` 的 VX4/VX4b 都按这个口径重写。实测对照（`f36-g11.mjs`）：默认「照抄当字段 0.977 / 当正文 0.955、换说法 0.857 / 0.929」；关先验「0.977 / 0.977、0.929 / 0.857」——**阴性对照在关先验后成立，说明它红的是口径不是实现**。**③快照重冻 + 措辞诚实**：`probe-cost` 四份快照（含 `-0638` 那两份归位基准）统一以当前实现为基准，不再声称与 0.6.38 逐位相同；`probe-hotpath` 的 H16/H19 两枚 `id@score` 指纹重冻（老指纹钉的是 0.6.29/0.6.30 的引擎，`0mg000005` 3.664628057107 → 2.902797068953）；`probe-gold` G25 的判据从「与全量榜逐位同序」改成「与先验前的档位序前 N 条**同一批人**」——收口在先验之前，逐位同序本来就不成立，能承诺的是「只切尾巴、不换人」。
>
> 读数：八支探针全绿（`probe-decl` 27、`probe-context` 57、`probe-recall` 136、`probe-hydrate` 7、`probe-cooc` 28、`probe-snapshot` 34、`probe-tools` 22、`probe-gold` 全绿、`probe-hotpath` 29、`probe-cost` 全绿）；本地题库 17 组 33 题 **1.0000 / 1.0000 / MRR 1.0000**；LoCoMo 全量（`--repeat=1`，指纹 `79fa87e90f04`）**0.4762 / 0.7420 / 0.8119 / 0.8537、MRR 0.5893、recall@20 0.7286 逐位不变**。`check-all --update-baselines` 一轮收敛；`doctor` 因引擎与清单改动先红后绿（`sync-trees --apply` + `make-vendor-manifest`）。

> **0.19.0 · F35 平手不许看语料序（同一批记忆换个插入顺序，读数必须逐位一样）**：`probe-rigor` 的 R2/R2b 一直红着——45 问量表在语料正序 `hit@1 0.9275`、倒序 `0.9420`，同一句问话、同一批条目，只因为入库先后不同就换了答案。这不是量尺噪声，是引擎里两处「并列按谁先出现」的默认行为。
>
> 根因分两层。第一层是排序：`sortByScoreThenNew`（工具层）与纯函数 `search` 的出口只排到 `updated_at`，分数与时间都相同时由 `Array#sort` 的稳定性把语料序带进结果。第二层在索引里：`sessionTopicTerms` 按**传入顺序**算「会话内第一次触碰序」，再用它给并列的主题词定先后、`slice(0, SESS_TOPIC_TERMS)` 截断——换个顺序截到的词就换一批，注入 `docToks` 之后 `df`、`avgdl`、倒排一起变（实测「交付」正序 `df=40` / 倒序 `df=5`，真实只 5 条含它；「记忆」8 / 40）。第一层只影响名次，第二层连**分数本身**都改。
>
> 做法：①三级键收进一个函数 `sortByScoreThenNew`（分数 → 时间 → `cmpText(id)`），工具层与纯函数出口都走它；②会话内先归一到**规范序**（`(时间戳, id)`）再算触碰序——生产里传入顺序本就是写入序，与时间同向，所以读数不动，变动只落在「同毫秒并列」那一档，而那里本来就没有正确的先后；③`buildCoocSyn.pickFrom` 同比例时按（共现次数 → 词面）定序，桥词表不再由谁先出现决定。
>
> 读数：`probe-rigor` **8/8**（新增 R7：`df` / 倒排 id 集合 / 每条 `tf` / `avgdl` 换序重建后逐位相同；同一条判据在 F35 之前的引擎上是红的——`df` 差 2 词）。本地题库 17 组 33 题 `1.0000 / 1.0000 / MRR 1.0000`；LoCoMo 全量 1,531 问（`--repeat=1`，指纹 `79fa87e90f04`）**0.4762 / 0.7420 / 0.8119 / 0.8537、MRR 0.5893、recall@20 0.7286 逐位相同**。
>
> 一条边界要写清楚：F21 的上下文扩展**按传入顺序取同会话窗口**，那是设计而不是毛病（生产里顺序就是写入顺序，LoCoMo 里是对话轮顺序），所以 `probe-rigor` 用 `MEOW_CONTEXT=0` 把它隔离掉再量。F35 管的是索引与排序，不管窗口。
>
> 顺手两处：`bench-local.mjs` 报漏时对多跳题读 `r.gold[0]` 会整支崩掉（多跳题没有 `gold`），改成 `(r.need ?? r.gold)[0]`；题库 `mh-doctor` 的正文补成「合入前的一道关：…」——它本来就在回答那道关，却一个「关」字都不带，靠同义扩展才够得着。

> **0.19.0 · F34 一句话的对照也当桥（`A＝B` 只写一句时不许抢答案位）**：F33 量到的第一个真事实被拿来做引擎改动——库里单开一条「口语对照：存档＝备份。」时，它拿 **10.33** 分压过金标 **9.78**，用户问「存档放在哪个目录」，第一眼看到的是词典而不是答案。根因是降权闸只认「两对以上」（`got.length >= 2`），单对条目永远不降权、还吃满字段加成。
>
> 做法：在「对端占比」（`chars / body ≥ 0.35`）之外再开一道口——**只有一对、且整条正文就这么一句话（`body ≤ LOOKUP_TYPE_BODY = 40` 字）的条目也按对照表降权**；长正文里顺口提一句的（body 长、占比低）照旧不降权。回滚面是独立的 `opts.lookupOnePair === false`，并且必须写进索引缓存签名（`indexPathKey` / `__opts` 写入 / `__opts` 比对共三处）——不写进去会命中旧索引，开关等于没开（这一轮真踩到了，靠 D4' 第三条断言抓出来）。
>
> 读数：本地题库 **17 组 33 题逐位不动**（`hit@1 1.0000 / hit@5 1.0000 / MRR 1.0000`）——`bridge` 组的声明折在正文里、占比 0.16 < 0.35，本来就不该降；单对场景由 `probe-decl` D4' 三条钉住（短单对 `pen 0.250`、答案回到 #1 对照退到 #3、长正文 `pen` 仍 1）。英文尺子 LoCoMo 全量 1,531 问（`--repeat=1`，指纹 `79fa87e90f04`）：**0.4762 / 0.7420 / 0.8119 / 0.8537、MRR 0.5893、recall@20 0.7286 逐位相同**（语料里没有 `A＝B` 形状的单对条目）。
>
> 顺手修了 D8 的账：0.6.38 的 `0.7 / 0.9 / 0.8` 不是「0.6.39 四开关归位」就能回去——还要关掉 F25 的 `prox`、F28 的 `order`、F30 的 `enum`；而**只把 `prox` 打开就回到 `0.8 / 0.9 / 0.850`**（实测），说明那 0.1 是邻近先验挣的，不该记到 0.6.39 头上。探针 25 → **27 条**。

> **0.19.0 · F33 声明桥题组（`A＝B` 有没有接上）**：known 里那条「存档／备份接不上」拆成一对——没有声明时接不上（**正确**行为：问句里那个词库中一次都没出现过，桥没有着落点），库里写着「存档＝备份」时接得上（核心组 `bridge`，金标 `b-1` 从「完全不在榜」直接到**第 1 名 9.98**，声明条目自己退到第 3）。核心到 **17 组 33 题、hit@1 1.0000 / hit@5 1.0000 / MRR 1.0000**。闸加 **L9 双侧对照**：有声明时金标在榜、把声明那条摘掉之后必须取不回——只有两侧都成立，才能说「能力来自声明」而不是碰巧同义。
>
> 做这组时量到两个真事实：①**声明条目会自己抢答案位**——单开一条只有「口语对照：存档＝备份」的条目时，它拿 10.33 分压过金标 9.78 分；真实库里对照都写在别的条目正文里、被正文稀释，照真实形状改写后金标 9.98 对声明 6.76。②**桥对落脚词有 df 上限**（`n × SYN_MAX_DF_RATIO`）：5 条小库里「备份」df=2 就超限，按设计不许当桥，所以这组不参加「组内可答」（L8），只由 L9 与含噪声的全库那一路钉。题库 v7：core 17 组 33 题 + known 2 组。
>
> **0.19.0 · F32 多跳题组（`need` 语义）**：题库加 `need` 字段——一题列两条以上 id，**每条都得进前 k** 才算答上，用来量「一条答案要两条记忆拼」。三条题（改完引擎重跑哪两件 / 合入前过哪几关 / 0.19.0 加了哪两个先验）先按 `known` 跑：两条金标都在前 3，全中；v6 挪进 core，读数 **16 组 32 题、hit@1 1.0000 / hit@5 1.0000 / MRR 1.0000**。结论：**检索面没有多跳短板**——两条都取回来了；缺的是「把两条读成一句话」，那是模型的事，不该拿检索尺子量。做这组时还修了一处题库失真：金标正文原来没写「0.19.0」，问句里的版本号无处落点（两条金标掉到 #4/#5，靠 in-top-5 勉强算过）；真实条目都带版本前缀，补上后两条稳在前 2。
>
> **0.19.0 · F31 本地题库 v4（三条新题接上了就挪进 core）**：v3 先按「靶子」加了三组——`numeric-now`（问「probe-context 现在多少条」要新值 57，F28 那会儿的 50 不许抢答）、`negation-none`（「哪些操作不需要先问主人」要的是例外集，规则条只写了「要先问」）、`scope-func`（版本到函数级：F28 是 `orderPrior`、F25 是 `proxPairs`、F30 是 `enumPrior`）。三组**实测全部 #1**，说明数值更新、否定例外、版本到函数这三件事引擎已经能答——按 `bench/README.md` 的规矩（接上了就挪进 `groups`）在 v4 挪进 core。读数：**15 组 29 题，hit@1 1.0000 / hit@5 1.0000 / MRR 1.0000**（core 扩了 3 题，读数没掉）。known 只剩 2 组：`synonym`（存档↔备份，仍接不上）、`zero-overlap`（小库能接上）。**core 已满读数，下一步的量尺要往「多跳」走**（一条答案要两条记忆拼），那是当前引擎真做不到的方向。
>
> **0.19.0 · F30 枚举意图先验（问「哪些/分别」时，答案该是一条枚举了多条的条目）**：F29 留下的唯一靶子 `structure`「读数和断言分别用哪些脚本」被拿下——金标 `s-tools` 枚举四类工具，原来败给只讲 `verify.mjs` 的噪声 `nz12`（4.93 对 4.88）。做成与 F28 同形的先验：**闸**是问句带 `哪些 / 分别 / 各是 / 各有 / 哪几 / 几类 / 几种 / 多少个`；**加分**是 `score += ENUM_W × 榜首分 × 强度/4`（`ENUM_W = 0.25`），强度**不看词表、看排版**：反引号标识符个数与顿号/逗号分句数，各 ≥2 才算，取大者、封顶 4。
>
> 读数：本地题库（`node tools/bench-local.mjs`）**hit@1 0.9615 → 1.0000、hit@5 1.0000、MRR 0.9808 → 1.0000**（12 组 26 题全中）；LoCoMo 全量 1,531 问（指纹 `79fa87e90f04`）`--enum=on` 与 `--enum=off` **逐位相同**（0.4762/0.7420/0.8119/0.8537、MRR 0.5893、recall@20 0.7286）——闸认的是中文枚举词，1,986 个英文问句一个都不触发，这条先验在旧尺子上是休眠的。
>
> 判据：`probe-context` 加 R1–R7（强度真值 / 精确倍数 / 真翻过来 / 无意图整段跳过 / `enum:false` 与 `enumW:0` 双回滚面 / 阴性对照与不造条目 / 常量一处 + 两处调用 + 四符号在导出表），50 → **57 条**。
>
> 为什么不做成同义扩展：`bench` 的 `known` 段「存档放在哪个目录」试过别名扩问句，金标 `syn-1` 仍被 `nz20`（备份目录命名规则）压住——扩问句会把库里所有相关条目一起抬高，换不动边界；枚举意图是「答案的形状」，加成只落在形状对的那条，才换得动。

> **0.19.0 · F29 本地题库 v2 + 「组内可答」闸（尺子第一次改回引擎参数）**：题库从 8 组 17 题扩到 **12 组 26 题**，加的四组都是主人真实用法：`structure`（引擎 / 工具 / 文档三层各管什么）、`archive`（旧版本条目进 `history/` 档，问旧档别答现行规则）、`metric`（本地题库与 LoCoMo 两把尺子，数字不许串）、`safety`（红线目录、不擅自重启 DSH）。读数 **hit@1 0.9412 → 0.9615、hit@5 1.0000、MRR 0.9706 → 0.9808**；唯一 #2 是 `structure`「读数和断言分别用哪些脚本」——压住 `s-tools` 的是只讲 `verify.mjs` MT068 的噪声 `nz12`，**分差 1%**（4.93 对 4.88），留作下一段靶子（问「哪些…分别…」时该答枚举条，而单讲其中一个的条目照样拿高分）。
>
> 题库扩完当场抓到自己两个错：①`level-pref` 第二题「批量删除之前应该怎么做」与噪声 `nz19`「批量删除先停」**两组答案都对**，尺子把「两个都对」记成失败——换成只在 `pref-2` 里出现的那件事（不许擅自重启 DSH），并把噪声 `nz18` 从「同一句话说了第二遍」改成「会话互不干扰」。②`temporal` 那题在**只有两条文档**的小库上翻不过来：`ORDER_W = 0.6` 时 `0.90 + 0.6×2.44 = 2.36 < 2.44`——比例加分依赖榜首的绝对量级，库越小越使不上劲。系数提到 **0.7**（小库 2.61 > 2.44），26 题读数不变、LoCoMo 逐位不变（1,986 个英文问句里命中顺序意图的仍是 0 个）。
>
> 新增闸 `probe-local-bench` **L8「组内可答」**：把噪声摘掉、只留本组条目，每题金标必须仍是 #1。这条逼出了上面那个系数问题，也是加题时的第一道筛：**红了先怀疑题或金标，不要先改引擎**。闸总数 7 → 8 条，L1 规模与 L3 地板（hit@1 ≥ 0.92）同轮更新。
>
> 教训写进 `bench/README.md` 加题条款第 4 条：**一题只能有一个对答案**，噪声里不许出现与金标说同一件事的条目；判法就是 L8。

> **0.19.0 W5 · F1 写入端四槽位**：写下的记忆第一次自带「谁 · 做了什么 · 什么时候 · 结论是什么」。写入回执与 `memory_read` 多一行 `槽位：主体 小王 ｜ 事件 把 A 项目的构建脚本从 npm 换成了 pnpm ｜ 时间 昨天 ｜ 结论 锁文件总是冲突`。
>
> 落点与计划不同：**没给 vendor 表加列**。`vendor/meow-memory/lib/index.js` 的 `COMMON_COLS`（L453-467）里没有可挂的列，加列＝改上游 schema + 每次升级重放迁移；改成宏层自有表 `memory_slots`（同一个 `memory.db`、`CREATE TABLE IF NOT EXISTS`，与 `lib/macro/revisions.js` 的 `memory_revisions` 同一路数）。**旧条天然没有这一行，这就是「存量不迁移」的全部实现**——没有迁移脚本，也就没有迁移失败这一种故障。
>
> 切分是**纯规则零 key**：先按标点分句，再认时间词（只认相对/绝对时间；「最近」不算——它既可以是时间也可以是程度）、结论引导词（所以/因此/于是/结果/导致…，其次因为/由于）、主体切点（把/将/给/对/向/从/在/于/和/跟/同/与/让/使/被/叫 与 觉得/认为/打算/决定/发现…）。三道闸决定「不硬切」：单句且正文短于 20 字、填出来的槽少于 2 个、槽值之间有逐字重复——任一成立就整条进 `body`，一个字不加。「天是蓝的」就该原样躺着，硬切出「主体 天 ｜ 事件 是蓝的」只是把一句人话拆成两个碎片。
>
> 读数：`tools/probe-slots.mjs` **25/25**——四格不缺不重、落库字段与回执逐字一致、`memory_read` 印同一行、短句整条进 body、**删掉 `memory_slots` 里那一行就读不出而正文还在**（存量不迁移的实证）、同条重写是替换不是堆两行、短 id 前缀读得回而撞车不猜、`neighbors=0` 与给 `budget` 时槽位行都还在。能红：把 `slotsAfterWrite` 改成返回空串 → **6 条同时红**（实测过，还原后哈希一致、25/25 复绿）。
>
> 两个坑：①探针第一版给正文加了个 `KEY：` 前缀，主体被切成「槽位探针：小王」——那是探针自己造的污染，不是切分器的错（正文不加任何标签，靠 `LIKE` 找行）；②纯函数切分器与读库函数一开始同名 `slotsOf`，`SyntaxError: Identifier 'slotsOf' has already been declared`——读库那个改名 `readSlots`。

---

> **0.18.0 里程碑**：记忆第一次**能带走**（而且带回来一字不差），删掉的也第一次**真的从星图上消失**。
>
> **0.18.0 W4**（PLAN §3：导出/导入 round-trip + 删除彻底性 + 敏感扫描 + claims-matrix）。
>
> **症状一（能带走）**：以前要备份或换机，只能整库拷 `.dsh-meow/memory.db`——那是一份二进制，用户看不见里面有什么，也没法只挑几条走。`macro-memory export --format=jsonl|md` 现在把每条记忆摊成一行 JSON（或一份按项目分节的 Markdown），`import` 再收回去。
>
> **「无损」这四个字差点是谎**：第一版回导后 60 条 `read_count` 全归零。根因不在导出，在**写回**——`vendor/meow-memory/lib/index.js:618` 的 `insert()` 语句里根本没有 `read_count` 这一列（只有 `hit_count`）。修法是在同一事务里补一条 `UPDATE`。这条 bug 只有「导出一遍、导回来、逐字段对拍」抓得到，肉眼读代码看不出来——所以 `probe-export.mjs` 的 E6 用的是**逐字节对拍**，不是抽查几条。实测：60 条样本（50 条普通中文 + 3 条层样本 + 6 条敏感 + 1 条归档）导出→回导，**差异 0 字节**；真库 2,417 条 / 2,898,955 B 也跑通了。
>
> **敏感扫描的难点不是「能报」，是「不乱报」**：只按形态匹配时，真库 2,417 条里报出 1 处假阳——`202611…36` 这种时间戳串过了 Luhn。所以卡号必须**同时**过 Luhn 与 IIN 前缀（4 / 5[1-5] / 2[2-7] / 3[47] / 35 / 6011 / 65 / 62），身份证必须过 GB 11643 校验位且生日落在 1900–2099。修后真库**0 处**、探针里 50 条普通中文（含时间戳、十六进制、端口、金额、16 位纯数字、含「身份证」字样）**零误报**，6 类敏感形态各命中 1 处。设计上只提示、不改正文、不阻断导出。
>
> **症状二（删不干净）**：`status=archived` 是软删——召回侧靠 status 过滤「假装看不见」（`lib/host/recall.js:194`、`bridge.js:70`），可星图是**另一份索引**，它建图时根本不看 status（`adapters/meow.js:213` 的 `SELECT * FROM level`）。于是「删了」的记忆还带着边挂在图上：inspect 的连接数、`link path` 的证据链、体检的 hubs 都还指着它。
>
> **两个真 bug（都被探针抓住）**：①`memory_link(action=link)` 在引擎刚起来时会抛 `nebula.link is not a function`。看着像版本不匹配，实际是启动竞态：`lib/host/live.js:178-204` 的 `liveFacade` 在 `live.sync()` 返回 null 时对任何 prop 返回 `undefined`，而 `nebula_link` / `nebula_path` 是**仅有的两个**没写就绪守卫的工具（其余都有 `if (!nebula.graph || nodes.length === 0) await nebula.refresh()`）。②归档不参与建图这条以前只写在召回侧，建图侧没有；补上之后 12s 巡检一过，图里节点从 2 掉到 1。
>
> **判据二「路径必经已删节点要说『不存在』」**还挖出第三层：`linkflow.resolveIdDetail` 拿到完整 36 位 id 时直接 `return {kind:'ok'}`（`:218`），**根本不查 status**——所以 `gone` 分支永远不触发。加 `opts.fresh`（跳过 idCache、走 `memory_read` 现查 status）+ `kind:'gone'` 之后，`memory_link action=path` 才说出那句该说的话：「路径不存在：<8位> 这条记忆已归档……归档不等于删除——正文还在库里（memory_read 还能读到）」。
>
> **实测**：`probe-delete` **15/15**（D1–D8：本地/相似/星图三路零返回、建图跳过、节点 2→1、path 说「路径不存在」、软删正文仍读得到）、`probe-export` **31/31**（E1–E9 含 CLI 面）、真库导出 2,417 条 / 敏感 0 处 / 敏感扫描 2418 行零误报。
> **这一版还补了两份文档**：`docs/CLAIMS-MATRIX.md`（每句对外声明钉到哪支脚本的哪条断言；测不了的写「未测」，并留档两条「不适用」的验收线）、`docs/RECALL-SCHEMA.md`（召回字段契约：`band` 只有三个值、`_band/_di/_bandOut` 绝不出回执、加字段/删字段/改排序的兼容纪律——W5 的前置件）。
>
> **自证链自己的一个 bug（收口时才挖出来）**：`tools/coverage-audit.mjs` 原来把 `exec.cwd` 指到仓库根，`memory_admin(home/stats)` 真的 execute 一次就构造 `MemoryDb`——在 `<repo>\.dsh-meow` 建出 4,096 B 空库 + 152,472 B WAL（每次大小都一样，因为 schema 固定）。`tools/doctor.mjs` 的假现场①把它读成「库在但读不出记忆」，于是每轮 `check-all` 都停在 89/90，而单跑 `doctor` 却是绿的——**红只在别的探针跑过之后出现**。定位靠给 `MemoryDb.constructor` 挂 `MM_DB_TRACE` 逐支复跑（调试补丁用完按备份原样还原）。现在审计跑在 `mkdtempSync` 的临时工作区里（`[0.18.0 · W4-B]`），跑完连工作区一起删；体检回到 **170/170**，`check-all` **90/90**、5,129 条断言、用时 382–468s（三棵树同步后复跑）。

---

> **0.17.0 里程碑**：检索第一次能说「这个库里没有」，而且这句话是**可以关掉的**。
>
> **0.17.0 W3**（空手判定 + 档位露出的两个独立回滚面）：`emptyGuard` 默认 **off**、`bandExpose` 默认 **on**，两把刀各切一处、互不牵连。
>
> **症状**：问一个库里根本没有的东西（「火星上一天有多少小时」），回执不是「没有」，而是「找到 3 条」——三条都只是沾了「多少」「一天」这种词。读者看见条数就以为答得上，读完发现没一条相关。`verdictOf` 那三句「不知道」早就写好了（空库 / 词一次都没出现 / 全是弱档），但它们只覆盖了两种情形：**零命中**与**有档且弱**。真正的噪音命中是第三种——有分、无档、还挺高，前两种都抓不住。
>
> **根因（本轮最重要的发现）：`强档 ≠ 真相关`。** 152 道与库无关的题里有 19 道能撞上候选，其中 **9 道首条带「强」档**（相机光圈 1.45 / 汇率 1.45 / 雪花 1.56 / 火星 2.08 / 身份证 2.45 / 衣服缩水 2.51 / 海浪 2.60 / 极光 2.77 / 北极熊 3.52 / 彩虹 3.59）。第一版照着直觉写的自我保护「首条是强档就不判空」，被数据当场否掉——它就是噪音的通行证。反面同样成立：正题低端也有强档（2.81 / 3.28 / 4.30 全是真答案），所以也不能「看分不看档」一刀切。
>
> **修法：判据由数据选，不由直觉选。** 同一份 40 条语料、40 正题 + 152 负题上，把三套判据 × 十档线全跑了一遍：判据 A（只看首分）线 5.0 能拦满 19/19，但误切 4 道真答案；判据 B（首分低且首条非强档）与判据 C（首条无档且首分低）读数**完全一样**，线 5.5 只误切 1 道、拦下 9/19。取 **C + 5.5**：优先保正题，宁可少拦不可错切。被切掉的那道是「多久换一次气」1.48，本来就是弱匹配；漏过的 10 道仍由 `notRanked` 文告去说。
>
> **一个反直觉的事实（写进注释，免得后人「修」掉）**：`bandize` 在 `hits.length < 2` 时直接返回，所以**高分也可能无档**（「潮汐表怎么看高低潮」14.58 分、`none:1`）。判据 C 的「无档」不必然等于「低分」，两条件必须**同时**成立才判空——这正是它误伤率低的来源。
>
> **判据只许有一份**：`emptyGuardFires(hits, {on, floor})` 提到模块级，`memory_search` 工具与纯函数 `search()` 共用。理由不是洁癖：`--guard=on/off` 的 LoCoMo 量化走 `Meow.search`（不进工具层），判据若只活在工具里，量化就只能量到「开着的那一档」——那正是计划 §1.4 明令禁止的报法。
>
> **两档同框（`docs/EVAL-CLAIMS.md` A2.3，四档全在）**：`guard` off → on，hit@20 `0.7511 → 0.7492`（−0.0019）、recall@20 `0.6322 → 0.6309`（−0.0013）、MRR `0.4958 → 0.4938`（−0.0020），三处都在 §1.3② 的 0.005 线内；**但空回率 `0.0000 → 0.0046`**，1,531 问里 7 道被判空手。`expose` 两档**逐位相同**（它管「说不说」，不管排序）——所以它是零成本的可逆面。
>
> **两条验收线的处置（都写明白，不填假数）**：①§1.3②「空回仍 0.0000」在 `guard=on` 下**不成立**，且与功能定义直接冲突（`emptyGuard` 的全部内容就是制造空回）→ 记「不适用」，替换线为「空回增量 ≤ 0.005」，实测 0.0046 过。②§1.3① 要求 cat5 空手率达「零字面重叠题占比 × 0.8」，实测该占比 **0.0000**（446 道 cat5 题，每道都至少有一个实词在本段 5,882 轮里出现过；非 cat5 的 1,540 问同样 0）→ 分母为 0，判据无鉴别力，记「不适用」。**机制原因值得记**：cat5 考的不是「库里没有」，是「答案要从多轮里拼出来」，它用的全是对话里出现过的词，所以词法层的空手判定对它结构上不生效。真正能验 cat5 的是 `probe-gold` 的 G8（现测 10/14，达标）。
>
> **两个真 bug（都被探针抓住，不是我猜的）**：①`bandExpose` 第一版把 `_bandOut = _band` 也写进 `if (expose)`，而 `trimByBand` 会先删 `_band`，于是 `verdictOf` 的兜底只剩 `_bandOut` ——**关掉露出面 = 关掉空手判定**，第三种「不知道」静默退化成 `ok`。修法：`_bandOut` 无条件写，开关只切「读出」两个点。这条已提炼成仓规：**回滚开关要切在「读出」一侧，不切「算出」一侧。**②只拦了 JSON 的 `band` 字段，漏了 render 头行读的非枚举 `_band`，文本里还留着「· 强」。
>
> **实测**：`probe-band-switch` **32/32**、`probe-empty-guard` **100/100**、变异 **58 条全抓**（M53–M58，漏网 0 跳过 0）、`probe-band` 27/27、`probe-verdict` 39/39 全绿。
> **收口时修掉的一个记账 bug（不是 W3 的代码，是尺子）**：`tools/check-all.mjs` 数断言只数行首 `PASS`，而 `doctor` 的「假现场①」在带记忆的树上打 `PASS`、在仓库自带空库上打 `WARN`——同一份代码换棵树就数出 170 / 169 两个数，基线记哪个都让另一棵树报「断言数回退」。改数 `PASS` 与 `WARN`（`WARN` 是一条跑过且给出判定的断言，它不该随「库里有几条」这种运行时状态漂），`verify.mjs` 的 A16 判据同步收紧；改后两棵树都数 170，`check-all` 回到 `88/88 通过` + `断言数与基线一致（88 支，合计 5083 条）`。详见 `docs/INTERNAL.md` §9.304。

---

>
> **0.16.0 W2**（CLI 四门 + 四种假现场）：`macro-memory snapshot list / now / diff [stamp] / restore <stamp>`，默认 dry-run；doctor 新增「假现场」段，空库 / 版本漂移 / 配置未生效 / MCP 连错库各判一条。
>
> **症状**：文档里写着「我们留三份快照」，用户打开命令行敲 `macro-memory snapshot list`，得到的是「未知命令」。快照层从 0.2.21 起一直很扎实（两道闸、轮转、文件头校验、七表计数），缺的只是门。更难查的是另外四类：空库、版本漂移、配置未生效、MCP 连错库——**没有一个会报错**，用户看到的现象完全一样：「它是空的」。
>
> **根因**：这五件事的共同点是「逐条看都正常，只有并排看才露馅」。而它们的排查成本极高：版本漂移会让 `memory_search` 安静返回空数组，人第一反应是「记忆丢了」，实际是写进去读不出来。
>
> **修法**：命令一半 + 体检一半。
> ①**四门**全部走 `lib/macro/snapshot.js` 已有导出，**不写第二份快照实现**（0.2.35 踩过两处实现必然漂移），只补两个纯函数：`pickByStamp`（四种写法都剥成时间戳数字串比前 14 位，**身份只认文件名不认 mtime**）与 `restorePlan`（**只算不写**，六态，坏快照判 `empty-source`）。
> ②**`--apply` 只认抄写**：默认 dry-run，必须 `--apply=<stamp>` 且与 list 显示的一字不差，裸 `--apply` 与 `--apply --yes` 同拒。CLI 自己**永远不**复制文件、不清 `-wal`/`-shm`、不停进程，最后一行是「本进程到此为止」，指向 `tools/restore-live-db.mjs`。
> ③**四种假现场**收成 `lib/macro/fakesites.js` 的四个纯函数，doctor 只采事实。**只有版本漂移判 FAIL**（只有它会毁数据），其余判 WARN；MCP 那条**只警告不改行为**。
>
> **两个真 bug**：①探针 `sandbox()` 一度只把 `DSH_HOME` 写进子进程 env，本进程没写，于是探针与 CLI 算出两处快照根、`listSnapshots` 读 0；②变异 M49 第一次漏网是**判据太松**（「exit≠0 即可」让精确匹配的错法靠另一分支混过去），M52 两次漏网是**变异没改变可观察行为**（插在提前 return 之前）。修法：断言升级成「必须是哪一种出口」；变异落在真正会执行到的那一行。
>
> **实测**：`probe-snapshot-cli` **30/30 exit=0**（约 3.0s）、变异 **52 条全抓**（M49–M52 RED-OK，漏网 0 跳过 0）、`doctor` **ALL PASS / 168 条**、check-all 支数 85 → **86**、断言 5,015 → **5,048**。总账 **86 支 / 5,048 条**。

---

> **0.15.0 里程碑**：记忆第一次有「页」这个东西——但页不是新存的一份数据，是从已有条目里当场算出来的一张导航表。
>
> **0.15.0 W8 / F20**（主题页 wiki-lite）：星图上按「同 project + 共享 ≥2 关键词 + 组 ≥3 条」自动聚页，检索时先给「这次命中的主题页」再给条目。开关 `topicPages` 默认 **off**。
>
> **症状**：库长到几百条之后，检索回执是一串平铺的条目——读者知道「这几条都命中了」，看不出「这五条其实是同一件事」。要自己把二十行读一遍再在心里归类，而那一步每次都在重做。
>
> **根因**：星图里有「谁连谁」，没有「这几条讲的是同一件事」。缺的是**一层聚合**，而补聚合最直觉的做法是「建一张表存下来」——Anthropic 那边四个 agent 共写 `provisions.md`，57 条只剩 41 条（72%），就是「多了一层要维护的东西」的代价。
>
> **修法**：**页是算出来的，不是存下来的**。`lib/macro/topicpages.js` 每次检索时按 project 分桶、桶内贪心连通、组满 3 条成页，页里只有「id 列表 + 一句话」，不落盘、不建表——没有写者，就没有并发写坏这回事。三条硬边界写在文件头：①算出来不存下来；②只导航不改排序核心；③**膨胀比 ≤1.0**（页字节总和 ≤ 被覆盖条目字节总和，学 Anthropic 那个 1.77 倍的反例）。
>
> **接在哪**：`runSearch` 那一层，不是出口薄壳。出口那三行（`text` → `notes` → `body` → `costTail`）被 verify 逐字钉着「尾注与成本账各拼一次」；导航属于正文（读者眼里的「先页后条」），归检索正文。为此把 `runSearch` 拆成外壳（接导航）+ `runSearchCore`（原函数体），签名向后兼容。
>
> **两个真 bug（都是自己骗自己那类）**：① 分组被印数上限切断——第一版在分组循环里也按 12 截，30 条同主题被切成 12+12+6 三张互不认识的页，一个主题变成三个；② 膨胀比分母只算印出来的成员——截得越狠比值越漂亮，判据自己骗自己。改成只判 `taken`、分母用 `page.all`。
>
> **实测**：probe-topic-pages **36/36**、变异 **48/48**（漏网 0 跳过 0）、`node verify.mjs` **ALL PASS / 5,015 条**。check-all 支数 84 → **85**。总账 **85 支 / 5,015 条**。

> **0.9.3 里程碑**：把「上限」和「净账」补齐——注入层第一次有了硬顶，整理第一次能自证没变胖，欠账第一次有人扫，写入第一次被问一句值不值。
>
> **0.9.3 W7 前四件**（F16 / F17 / F18 / F19）：注入层有了硬上限，整理第一次能证明「没变胖」，欠账有了第二次扫，写入回执开始问一句「这是结论还是过程」。
>
> **症状**（四件事，每个都对应一处真实难受）：① 注入层没有上限——一条 3,000 字的记忆和一个问句在上下文里占同样的位置，长库跑久了每一轮都在为「可能有用」付费；② `memory_dream` 的报表只会说「封存了 N 条」，从不记「压掉了多少」，于是「整理」和「又长胖了一次」在回执上看不出区别；③ `memory_admin(action="links")` 的待补队列里积着一批指向已不存在目标的欠账，它们每天都在重试、每天都失败，没有任何人会去扫；④ 写入回执只报「已写入 id=…」，一条 800 字的流水账和一句「X 方案不行，因为 Y」得到同一句回执——而后者才是明天真会被查一次的东西。
>
> **根因**：四个都不是 bug，是「没人负责的那一格」。注入层只负责「把命中拼出来」，不负责「拼出来多大」；dream 只负责「封存」，不负责「净账」；欠账队列只负责「攒」，不负责「清」；写入只负责「写成功」，不负责「写得值不值」。
>
> **修法**（四件，`vendor/meow-memory/lib/index.js` 745,484 B / `lib/macro/{links,linkflow}.js` / `lib/macro/defs/{link,remember}.js` / `lib/index.js`）：
>
> - **F16 注入层索引化**：两道闸 `injectIndexLineCap = 200` 行 + `injectIndexByteCap = 25600` 字节，超了就换成「一条一行：`[level] [id] 标题 摘要`」——**不截断、不丢条**，只在新文本**真更短**时接管（`if (totalLines < nowLines || totalBytes < nowBytes)`）。摘要优先取最合问句的句子与含硬信息（数字/反引号/斜杠/箭头）的句子，宽度 60 字，装不下就剪一段塞进去而不是整句跳过。两个开关 `0` = 关、`1e9` = 等同关，关掉之后与旧渲染器**逐字相同**。
> - **F17 整理不许涨**：`dreamStoreChars(db)` 用与 `dreamStoreScale` 同一把尺子（`WHERE status = 'active'`）在开工与收尾各量一次 active 条目总字数，回执多一句 `dream.plan.shrunk` / `dream.plan.grew`（带 chars 与 rows 两个数），日志同时印条数与字数。两把尺子逐字相同是被探针钉住的（F0b），不是靠自觉。
> - **F18 死链二次 pass**：`memory_admin(action="links")` 新动作 `fixDebt`。`planFixDebts` 把队列分成四堆：目标还活着 → 再等；恰好一条接手者 → 改指（用户原注保留在说明前面）；多条接手者或无接手者 → 摘除；**查不出来 → `unsure`，一条都不动**。「查不出来」和「查着了、没有」是两件事——把前者当后者，等于每次库连不上就批量删用户的欠账。
> - **F19 写入端 salience 自检**：正文 ≥200 字（严格小于才静，200 整也出声；数码点不数字节）且**真拿到 id** 时，回执末尾加四行可忽略的提示：带字数、问「这是结论还是过程」、给出两条不同的下一步。开关 `salienceHint` 默认 `on`，写错值当 `off`。**不加固定写入规则**——Anthropic 实测「只记失败」这类规则会把记忆增益打成负数（Opus 5 −0.234、Opus 4.7 −0.150、Sonnet 4.6 −0.020），判断该由用户做（D13）。
>
> **判据**：四支新探针，共 **107 条**——`probe-inject-index` **32 条**（I0 六处接线 + 渲染器兜底 / I1 条数守恒 60 条 `dropped=0` / I2 行数与字节上下限 / I3 关闸逐字同旧渲染器 / I4 守卫含「只开行数闸」「只开字节闸」两条 / I5 硬信息 3/3 保住 / I6 没超线不索引）；`probe-dream-slim` **16 条**（F0 形状与同一把尺子 / F1 只增不减 / F2 压短与归档不计入 / F3 回执两句 + 三语 + 日志同时印条数与字数）；`probe-debt-fix` **33 条**（F0 形状 / F1 四堆规矩 / F2 unknown 绝不摘 / F3 真队列落盘与幂等 / F4 接线与四数都报 / F5 实例层正则与形状闸）；`probe-salience` **26 条**（F0 码点 / F1 199·200·38 三连 / F2 开关三态 / F3 execute 层含顺序 / F4 空回执不贴提示 / F5 三处同值 / F6 文案不含硬规则句子）。变异 **28 → 42 条，42/42 全抓，漏网 0**（新增 M24–M42：守卫恒真、条数拆两行、硬信息不选、两道闸改 `&&`、字数 SQL 去掉 `WHERE status`、取数改名、回执恒说「压掉了」、日志丢字数段、unknown 恒 false、note 顶掉原注、`heirs.length !== 1` 改 `=== 0`、`fixDebt` 早退删掉、活目标也进摘除堆、门槛 `<=`、空回执不提前收口、开关写错当 on、`MACRO_KEYS` 漏键、提示抢在回执前）。总账 **85 支 / 5,015 条**。
>
> **一处事故，写在这里当护栏**：为了回退 `tools/_anchors.mjs` 的一个多余改动，跑了 `git checkout -- vendor/meow-memory/lib/index.js`，把镜像树里**未提交的整版引擎改动**一起冲掉了（引擎从 736,343 B 掉回 506,153 B，`INJECT_INDEX` 全没，探针 12/30）。镜像树的 git 历史停在 0.5.0、工作树是 0.9.2，所以这里的 `git checkout` / `git restore` / `git clean` 等同于销毁工作。复原靠两个一次性脚本把 12 处接线与两个新函数重打回去，然后探针才回到 32/32。**教训一句：这个工作树里，回退只能手工改或从备份目录取，绝不用 git。**

> **commit**：5205097（tag  0.9.2）。
>
> **0.9.2 里程碑**：把「分档」还给回执——每条命中本来就有强弱档位，之前被一路删到回执上没有。
>
> **症状**：`memory_search` 回一条命中，你能看到标题、项目、时间，看不到它到底是「和榜首同一档」还是「只是碰巧含了这几个字」。`trimByBand` 出口上有一句 `delete h._band`，档位就死在那里——它在内部算了一路，最后一步被删掉。
>
> **根因**：档位字段只有一个出口（`trimByBand`），而 `searchHybrid` 的四条分支全都要过一遍裁剪，任何加在裁剪之前的字段都活不到回执上。计划书原本写的是「出口不再删 `_band`」，实测走不通：那条路径上 `_band` 早就不是原值了。
>
> **修法**（+6 处，`vendor/meow-memory` 727,132 B）：另开一条不参与裁剪的出口 `_bandOut`——`bandize` 末尾 `h._bandOut = h._band`、`matHitOf` 与 `keywordHitScore` 两处「整条重建对象」各补一次、`search()` 的 `fastDone` 快路在 `hits.push` 里就地挂 `_bandOut: hband[q]`（那条路根本不调 `bandize`）。翻译放在最外层：新函数 `bandLabelOf(band)` 把档号 `0 / 1 / …` 译成「强 / 中 / 弱」，`-1`（指认·主体命中）与 `>2` 都兜住。内部档号口径一个字节都没动（`setBandsByThreshold` / `setBandsBySort` / `trimByBand` 的 `> 0` 语义原样保留）——翻译只在出口做。回执抬头变成 `[项目 : fact · 强]`；零命中时 `band` 这个键整个不出现，不是 `band: ""`。
>
> **注入路径故意不带档位**：上下文注入每轮都进 token，每条多一个「·强」是常驻开销，而注入路径不做强弱推荐（那是 `memory_search` 的职责）。判据是 `probe-floor` 的 F3——关闸后正文必须与旧渲染器逐字相同。
>
> **判据**：`probe-band` 从 0.6.19 的 7 条（定档账，与全量排序 500 组逐位对拍）**追加**到 **27 条**——新增 D 系列盯「回执上真的看得见」：D0 前置写入 8/8、D1c 值只在强/中/弱、D2 档位与分数同向、D3c 零命中时序列化回执里连 `"band"` 键都没有、D4b 档位非常量（恒返「强」的实现过不了）、D5a–D5d `_bandOut`/`_bandTmp`/`_raw`/`_ident` 一个都不许漏进 JSON、D6f 文本档位与 hits 档位逐条同序同值。变异 19 条全抓（M13–M19 七条专盯这一版：`bandLabelOf` 恒返「强」、回执不认 `_bandOut`、render 改回喂人话、`_band` 改可枚举、阈值 `<=0`→`<=1`）。总账 **79 支 / 4,833 条**。
>
> **顺带修掉三处既有红**：`probe-toolsize`（`memory_search` schema 涨到 8,726 B ——删注释压回 7,394 B；整字面量粗胖线 112,000 → 116,000，schema 两项不抬，因为它们紧贴实测值，抬了等于作废「不许悄悄长胖」）；`probe-floor` F3（注入路径曾被灌进 `band`，正文 210 vs 202）；`verify` 的 DY 序号（抬头格式变了，断言同步）。

> **0.9.2 后半段**（commit dbd7684）：空手也要说得出是哪一种空手——memory_search 零命中时，回执以前只说「这次没找到」。可「没找到」有三种完全不同的原因，对应三种完全不同的下一步。
>
> **症状**：新工作区里第一次查东西，回执说「没找到」——用户会以为记忆功能坏了，其实这个工作区还没写过一条。查一个库里从没出现过的词，回执还是「没找到」——用户会以为记忆坏了，其实只需要换个说法。词在库里、候选也有，只是都没进回执，回执仍是「没找到」——用户会以为根本没有这条记忆，其实有，门槛太窄。同一句话盖住三种处境，读者只能猜。
>
> **修法**（+3 常量、+1 函数， endor/meow-memory 与 lib/macro/contract.js）：引擎新增  erdictOf(docs, query, hits, opts)，只用这次检索已经算出来的量（文档条数、命中的 _bandOut、问句实词的 df）判出 emptyLib / oSuchWord / otRanked / ok 四态，不重扫全库；出口按态换成三句带「该做什么」的话，并让原来的零命中 plain 文案让位，一次回执只说一句。contract.js 只加三个「认得出」的指纹常量与 searchAnswerKind 的三态——它拿到的只有拼好的字符串，判不了数据。回执上挂**不可枚举**的 _verdict 供判据读，序列化里看不见。
>
> **判据**：新增 	ools/probe-verdict.mjs **39 条**（V0 形状 / V1 纯函数四条路 / V2 判据顺序 / V3 真库端到端 / V4 不串味 / V5 不泄漏 / V6 契约层）。变异 19 → **23 条**全抓（M20 库空与「词没出现过」对调、M21 把「没算档」判成「很弱」、M22 候选被折掉时不记账、M23 弱档返 oSuchWord），并顺带让 probeOf 支持「一条变异指定探针」——同一个引擎现在被 probe-band 与 probe-verdict 两支守护，旧写法永远只跑第一个。总账 **80 支 / 4,872 条**（4,833 + 39：新增一支 probe-verdict 39 条；mutate-probe 的 4 条变异不算断言，只是抓漏账）。
>
> **一个造不出来的语料**：本想用「命中全落在弱档」触发第三种，实测真库物理上做不到——`bandize` 在候选 <2 时直接返回（单条根本不定档），≥2 条时按 raw 从高到低扫，第一条非指认命中必然是 0 档；	rimByBand 的 Math.min(sliced.length, Math.max(5, sameBand)) 使 k ≥ 1 时至少留一条；min_rel 的截尾 i === 0 || 永远保住榜首。于是第三种改由纯函数层用真库现算的量钉住，理由写在 V3g 注释里。
>

> **0.9.1 修复**：一个跑在你机器上、却读到空库的 bug。
>
> **症状**：Codex 桌面版接上宏记忆之后说「目前没有记忆库信息」。链路上每一环都自称正常——`codex mcp list` 是 `enabled`、`AGENTS.md` 里的 L0 注入在了、三次 `memory_*` 调用全部 `completed`——只有结果是零命中，`memory_admin stats` 还报「星图 0 条 / 0 连接」。
>
> **根因**：`serveStdio` 只认客户端 `tools/call` 里的 `params.cwd`，而 MCP 宿主从不传它（它不在协议里，是我们自己的便利参数），于是回落到 `process.cwd()`。CLI 里 cwd 就是工作区、看不出问题；**桌面宿主每个对话新建一个目录**（Codex 用 `~/Documents/Codex/<日期>/new-chat`），子进程便在那里现造了一份空的 `.dsh-meow/`——「没有记忆」不是坏了，是读到了另一份空库。
>
> **修法**（+9/−1）：`cmdMcp` 把 `cwdOf(args)`（`--cwd` > `MACRO_MEMORY_WORKSPACE` > `process.cwd()`）交给 `serveStdio`；server 侧存 `defaultCwd`，`params.cwd` 缺省时用它。一句话：**宿主可以不会传，我们自己会带**。
>
> **为什么上一版没挡住**：`M11` 验的是 `cwdOf()` 的返回值——纯函数、三条优先级各认一次、全绿；它没验「这个返回值真的交给了 `serveStdio`」，也没验「`params.cwd` 缺省时 server 用了它」。判据层级比症状低一层，bug 就从缝里过去。新增 **`M12`**：起真进程，cwd 故意设在别处、只给 `--cwd`，要求它检索到 `--cwd` 库里的条目、并且别处**不留** `.dsh-meow/`。摘掉那行传递，M12 立刻红（实测「零命中 / 别处建库 是」）。`probe-mcp` 11 → **12 条**，总账 **79 支 / 4,813 条**。
>
> **接入侧两行**（Codex 的 `config.toml`）：`args` 加 `--cwd <工作区>`；`env` 加 `DSH_HOME`，让星图也指向真库——不修后者，本地条目查得到、星图仍是空的。

> **0.9.0 里程碑**：这一版开始把 PLAN 里「别的 agent 也能用得踏实」那半段补齐。前两刀都落在**最容易伤到人的两个地方**：往用户文件里写东西，和打开别人写的库。
>
> 1. **文件围栏**（`lib/core/fence.js` + `lib/core/agents-file.js`，PLAN §8.3 / U10）：`init --agents` 把 L0 常驻注入写进 `AGENTS.md`（`--file` 可多次或逗号分隔，`CLAUDE.md`、`.cursorrules` 同一条路），`refresh` 原地刷新，`uninstall` 摘干净。判据不是「能写进去」，是**卸载后逐字节还原**——这需要知道当初到底插了几个换行，所以 `sep` 记在块标记里（`<!-- macro-memory:begin sep="2" v="1" -->`）而不是外部账本：卸载可能来自另一个进程、另一个工作区、另一台机器，只有文件自己带着「我是怎么被放进去的」才靠得住。三种结尾（没有尾换行 / 一个 / 两个空行）各一条判据，CRLF 文件里块内也是 CRLF（否则 git diff 整文件翻红）；坏块（begin 在 end 不在）一律拒改，`init --agents` 预检全部目标、有坏块就一个文件都不动，`uninstall` 报坏块并保持文件原样——比自动猜边界删掉用户内容安全。新增自检支 `tools/probe-fence.mjs`（**11 条**，纯函数 + 一次 CLI 端到端，0.2s）。
> 2. **库版本门**（`lib/core/migrate.js`，PLAN P0-5 / U8）：适配层只认不高于自己的库。库的 schema 比适配层新（被更新版本写过）时，`memory_remember` 之类一律只读拒绝，回执说清「库 schema v99 > macro-memory v1」、为什么停、两条真实出路（升级 `npm i -g dsh-macro-memory@latest`，或确认后 `macro-memory migrate`）。版本号用 SQLite 原生的 `PRAGMA user_version`——meow 自己从不碰它（`grep user_version vendor/meow-memory/lib/index.js` 零命中），所以不新建元表、不改表结构，老库「看起来没被改过」。**这一层不主动写盘**：打开老库只读 0，写 `user_version` 只发生在用户显式跑 `macro-memory migrate` 时（真写前先 `vacuumInto` 出一份一致副本，WAL 里可能还有页，`copyFile` 不够）。库比适配层新时**不降级**：那条路只能靠升级适配层。`doctor` 多一行「库版本：适配层 v1 / 库 v0」，CLI 多一条 `migrate [--dry-run] [--to N] [--json]`。自检支 `tools/probe-core.mjs` 加 **`C13` 两条**（伪造 `user_version=99` 的库 → 写入 refused 且话术含两条出路、`migrateSchema` 回 `db-newer` 不降级；v0 老库 `migrate` 到 v1 并出副本后照旧写得进去），28 → **30 条**。
> 3. **归属账**（`lib/core/owner.js`，PLAN P1-2 / U6）：几个 agent 共用一个库之后，写进去的第一件事就变成了「这谁写的、能给谁看」。做法是一张**旁表** `mem_owner`（`CREATE TABLE IF NOT EXISTS`，老库第一次写入时自动补上），不给 meow 的七张层表加一列——`ALTER TABLE` 七次就是七次真迁移，而归属本来就是**我们这一层**的概念（`agentId` 只有宿主知道）。三条纪律：① `owner` 只能由服务端填（MCP 拿 `initialize` 的 `clientInfo.name`，CLI 记 `cli`），工具的入参改不动它，否则「谁写的」可以伪造；② `memory_update` **不换主人**，只把 `last_editor` 换成改的人——改内容不等于改主人；③ 归属记不上不许影响写入，所有异常吞掉只落日志。`scope` 三层默认按层来（`soul` / `user` → `private`，`rules` / `fact` / `lesson` / `topic` / `project` → `workspace`），可显式覆盖成 `global`。读侧在回执里给每条印 `[self]` / `[agent:codex]` / `[global]`，**没有归属记录的老条目一个标签都不加**——不写「未知」那种假话。这一环是**文本层**的：meow 的七层渲染有十几处，改它等于把「回执文案」这条资产整个重做，而「哪个 id 属于谁」是查表得来的事实，标签只是把它印在 id 旁边（认方括号 id `[0mwxux1f6-…]` 与行首裸短 id 两种实测形态，正文里同形的构建号/哈希不误标）。**隔离真的做了，不只是记账**：`exec.visibility.hidden` 由引擎在**执行前**现算（`buildVisibility` → `hiddenFor`，一条 `SELECT id`），meow 在候选池过滤（`filterSearchable`）与 `memory_read` 取行处各问一句 `isHidden()`——别人的 `private` 条目连 top-k 都不占，直读会明说「这是另一个 agent 的 private 记忆，不给你看」，而不是伪装成「查不到」（后者会让人换 cwd 白找一圈）。过滤放在渲染之后是不行的：先给答案再划掉，k 条被占位、时间轴也会漏。三条口径：① 只挡 `private`，`workspace` / `global` 就是拿来共享的；② `owner` 为空的 private **不挡**——0.9 之前写的老条目全都没有归属记录，一挡就是整库消失，那不是隐私是事故；③ 查表失败退化成「都能看」，不降级成「都看不见」。新增自检支 `tools/probe-share.mjs`（**19 条**，临时目录里两个 agent 共用一个库，2.4s）。
>
> 4. **三段召回 + RRF**（`vendor/meow-memory/lib/index.js` 的 `rankScoped`，PLAN §9 / P1-3）：一次检索原来把七层的候选塞进**一个池子**打分，于是三种可比性完全不同的条目被同一把尺子量——`private` 是「我这个 agent 的私事」、`workspace` 是「这个工作区的共同事实」、`global` 是「跨工作区都成立」，而词法分的绝对刻度受池子大小与 idf 分布支配，换个池子就换一套刻度。现在有分段账（`buildVisibility` 带的 `scopes`：`短 id → scope`）就按 scope 切成三段**各自打分**，再用 RRF（`1/(60+rank)`，沿用仓库既有惯例）融合名次——RRF 只吃名次，正是为「刻度不同、名次可比」准备的。三条硬纪律：① **只有一段非空时一个字都不改**，走原来那一句 `rankForSearch`（单 agent / 单 scope 的库逐位一致，既有四千多条断言不该被这一刀吵醒）；② 融合后把分数**归一化到榜首原始分**，`min_rel` 的比例语义、band 断崖、回执里印的分数都还是同一套量级，不用为了换排序去动十处阈值；③ 偏置**乘在 RRF 贡献上**而不是给最终分数再乘一遍（后者会随段数变化而变味），默认本 agent 的 `private` ×1.3，`private_boost: 0` 关掉、`rrf: false` 整个退回单池。**代价写在明处**：RRF 里每一段的第一名都从 rank 1 起算，所以**段小就占便宜**——`private` 段通常只有几条，它的榜首天然压过 `workspace` 段的榜首，这也正是偏置只取 1.3 而不是 3 的原因；要让「相关度」而不是「段大小」说话，得等 P1-3 的量测（PLAN 原话「调之前先量」）。新增自检支 `tools/probe-rrf.mjs`（**8 条**：单段逐字节退回单池、三段顺序真的变了、偏置把单池末位的私事抬到首位、关掉偏置就回原位、分数仍是词法量级、别人的 private 不进任何一段、归属表没了退化成单池、非法参数不炸）。
>
> 5. **单写者服务 `serve`**（`lib/core/serve.js` + `lib/core/client.js`，PLAN §5、§6 / P1-1 / U7、U9）：两个 agent 同时写一个库，是这类插件唯一真会丢数据的坏——其余都能修，丢的那条修不回来。`macro-memory serve` 起一个前台常驻的单写者，端点信息写进 `<数据目录>/serve.json`（含一次性令牌，`0600`），凡走这套 core 的 agent 探到它就**把读写都交出去**；写按 FIFO 一条一个短事务，请求带 `requestId`，重发同一条 id 只算一次写（服务端去重窗口 5,000 条）。它同时是唯一跑 dream 的、唯一打快照的。**默认不装任何常驻**（LaunchAgent / 计划任务得显式调用，这一版没做，写在明处）。三档模式与回执一一对应：没有 `serve.json` = `standalone` 直连（不装服务的人一次连接都不建、零成本）；探得通 = `shared`；`serve.json` 还在但连不上 = `readonly`——**客户端不偷偷自己写**，这一条落进 `pending.jsonl` 排队，回执明说「这次没有写进库」并给三条路（起服务 / 再调一次 / `detach` 认输），服务回来自动补交（按原 `requestId`，补交也不会写两遍）。唯一例外是令牌对不上（`401`）：当成「这不是我们的服务」回落直连，否则一个换过 dataDir 的旧文件能把整台机器锁成只读。CLI 四条命令：`serve` / `attach`（登记 + 补交）/ `detach`（摘发现文件，服务本身不动）/ `share`（只读看状态），`doctor` 多一行「共享」。新增自检支 `tools/probe-serve.mjs`（**17 条**：`port: 0` 随机端口，含**两个真实子进程各写 200 条 → 400 条不丢不重**、`requestId` 幂等、kill 服务后排队与回来补交、正常关闭后文件自己消失且端口不再接受连接、`noServe` 不被自己的服务截走、`/events` SSE）。
>
> 6. **管理界面 `ui`**（`lib/ui/server.js` + `lib/ui/page.js`，PLAN §10 / P2-1）：看得见才敢信。`macro-memory ui` 起一页，只听 `127.0.0.1`、端口由系统挑、一次性令牌放在 URL 的 `?t=` 里；七页（概览 / 记忆 / 星图 / 注入预览 / agent / 共享 / 运维），首屏 17 KB（判据 ≤200 KB），不引框架、不打包、不联网。三条纪律写死在实现里：① **它不是第二个写者**——界面不直连库，探到在跑的 `serve` 就借它；探不到就在本进程里临时起一个，且 `publish:false`（**不写 `serve.json`、不撤别人的**），关界面就一起停；② 关掉之后进程与端口全消失（`server.close` + 临时 serve 的 `close`），不留守护进程；③ **只读面板一次写都不该有**——`census()` 刻意不建表（老库打开看一眼不该在工作区里落下 `.dsh-meow/`），空库就报空账。为此 serve 补了两块数据面：`GET /census`（分布账：总数 / 三档 scope / 七层 / 层 × scope 矩阵 / 写手）与 `GET /inject`（L0 注入预览与字符数）。判据照 PLAN 的原话：`probe-ui` 12 条里，「界面写一条，另一个引擎实例下次检索立刻读到」「探到现成 serve 就借它且关界面不停别人的服务」「关掉之后端口不再接受连接」「库不存在时只报空账」。
>
> 7. **双包**（`packages/macro-memory/package.json` + `tools/build-dual.mjs`，PLAN §11.1、§11.2 / P2-2）：npm 上要有两个名字——`macro-memory`（通用入口：MCP / CLI / core / ui，给 Codex / Claude Code / Cursor）与 `dsh-macro-memory`（DSH 插件与市场条目）——而仓库里只有**一份** `lib/`、`bin/`、`vendor/`。做法是把「同源」变成一条每次发版都跑的判据：`build-dual` 按白名单把源树复制成通用包、把根 `package.json` 的版本号灌进模板（模板里写的是 `0.0.0`，**手填就会漂**），再逐字节比 `lib` / `bin` / `vendor` 三棵树（183 个文件），最后各打一次 tarball 确认不带自检家底（`tools/`、内部笔记、规划稿）。顺带补齐两处一直空着的入口：`lib/core/index.js`（core 面，78 个导出，`import 'macro-memory/core'` 就能拿到装配/归属/共享三组）与 `lib/mcp/stdio.js`（`import 'macro-memory/mcp'` 或 `node lib/mcp/stdio.js` 直接起 stdio 服务器，工作区按 `--cwd` > `MACRO_MEMORY_WORKSPACE` > cwd 的顺序认）。`probe-dual` 12 条里有两条是这一刀真正的价值：**「装上去 `import 'macro-memory/core'` 真解析得了」**（exports 写错了要等用户装完才发现）与**「脚本里没有 publish 调用」**——发包要有凭据、要有人看着版本号，这一步不该被脚本代劳。
>
> 8. **MCP 面真机自证 + 首句去 dsh 化 + 能力矩阵**（PLAN §15.2、§15.3 / P2-3）：前三刀都在证「自己这边做对了」，这一刀反过来证**别的宿主接进来真能读写同一份库**——新增 `tools/probe-mcp.mjs` 11 条，真起一个子进程跑 `macro-memory mcp`，用 stdio 发 JSON-RPC：`initialize` 回来的名字与版本跟根 `package.json` 同一个号；`instructions` 就是那段 L0 正文（1120 字符，宿主不用自己拼提示词）；`tools/list` 的 8 个 schema 与引擎 IR 逐字段一致；`tools/call memory_remember` 写一条，**另一个引擎实例当场检索得到**，库里记的 owner 是 `initialize` 里自报的客户端名；stdout 上只准出现 JSON-RPC 报文（一行杂音就够客户端判死连接）；坏报文回 `-32700`、未知方法 `-32601`、未知工具 `-32602` 且带可选清单；工具自己出错走 `result.isError` 而不炸协议层；`ping` / `resources/list` / `prompts/list` 明确回空不装死；关 stdin 后进程自己退 0；工作区三条优先级（`--cwd` > `MACRO_MEMORY_WORKSPACE` > cwd）各认一次。
>
> README 首句从「一个插件接管 DSH 的全部记忆」改成「**给任何 agent 的本地记忆层**」，DSH 降为支持列表里的一行；徽章全部换 npm 维度（包名比仓库名稳定）。新插一节 **「一张表看清适配到哪一步」**：宿主 × 8 个工具 / 常驻注入 / 本地面板 / 斜杠命令 / 生命周期 hooks，每格标 ✅（本机探针验过）/ ◐（同契约实现、本机没装那个宿主）/ ❌（宿主没这一面），并写明降级路（非 DSH 宿主的面板降级成 `macro-memory ui`，hooks 只能靠定时或手动 `memory_dream`）。这张表是「是否真的适配」的唯一对外证据。
>>
> **9. 单文件二进制（PLAN §11.4 / P2-4）**：上面八条都假设机器上有 Node、有 npm、能联网。新增 `tools/build-sea.mjs`：把 `package.json` + `bin/` + `lib/` + `vendor/` 打进一个自定义容器（`MMB1`：magic + 单行 manifest JSON + 各文件原样拼接），交给 Node 的 SEA 塞进一份 node 可执行文件，产出 `macro-memory-win-x64.exe`（92 MB，其中 4.23 MB 是记忆包）。默认只体检，`--apply` 才写，三条防呆跟 `build-dual` 同一套（目录名要带 macro-memory / 不许落在仓库里 / 不删已有目录），**永不 publish**。注入走 `npx --yes postject@1.0.0-alpha.6`（构建期取，不进仓库依赖），`--target` 支持 win/mac/linux × x64/arm64，交叉打要给 `--node-bin`。
>
> 引导器 `tools/sea-entry.cjs` 是 **CJS**——SEA 把内嵌主脚本按 CommonJS 加载，`.mjs` 主脚本在 Node 24.17 上直接报「Failed to load the ES module」，而单文件产物里没有外层 `package.json` 可以设 `type`。它做四件事：从自身取包、校验 `MMB1` 头、解到临时目录（按包 sha256 前 16 位分目录，同一版只解一次）、**抹平 SEA 的 argv**（那里 `argv[1]` 就是 exe 自己，直接 `slice(2)` 会吃掉第一个参数）后 `import()` 真入口。顺带给 `bin/macro-memory.mjs` 补了 `--version`：一个 CLI 二进制连版本都报不出来，第一步就把人劝退。
>
> mac 的签名与公证单独一步 `tools/sign-mac.sh`：`codesign --force --options runtime --timestamp` → 自验 → `xcrun notarytool submit --wait` → `xcrun stapler staple` → `spctl -a -vv`。只能在 mac 上跑、要 Apple 开发者账号，凭据走 keychain profile 不写进脚本。**没有账号照样能跑，只是别人第一次打开要右键「打开」**。
>
> 新增 `tools/probe-sea.mjs` 20 条：构建默认不写盘且三条防呆都在、脚本里没有 publish、**真打一个产物**（打包 → blob → 注入）、记忆包 185 个文件逐个与源比 sha256、包里没有 `tools/` 与 `docs/`、SEA 包盖住整个记忆包、config 指向 CJS 引导器、**产物自己报得出正确版本**、**产物当 MCP 服务器握得上手且工具面 8 个**、单文件形态下 stdout 零噪声、关 stdin 自己退 0、`SHA256SUMS.txt` 与产物一致、mac 脚本四步齐全且凭据不写死、引导器取包校验包头 / 抹平 argv / 按哈希分目录解包。
>
> **10. Homebrew tap（PLAN §11.4 / P2-5）**：mac 与 Linux 上的第三条装法。formula 在 `packaging/homebrew/macro-memory.rb`：四个平台块（mac-arm64 / mac-x64 / linux-arm64 / linux-x64）各自一个 `url` + `sha256`，装的就是第 9 条那个单文件产物——**不 `depends_on "node"`**，所以装上就有 `macro-memory`，宿主的 Node 版本够不够 `node:sqlite` 与这台机器无关。`test do` 钉两条：`--version` 报得出号、`--help` 提得到 `mcp`（`brew audit` 与用户拿到手最先做的事是同一件）。
>
> 哈希与版本都不手抄：新增 `tools/gen-formula.mjs`，从 `SHA256SUMS.txt` 灌 `version` 与四个 `sha256`，顺手把 `owner/repo` 也对齐 `package.json`（P2-3 改名那天 formula 不会漏）。默认只体检、`--apply` 才写、**永不 publish/push**；缺哪个平台的产物，那个占位就留着并在报告里点名「半份 sha 的 formula 装不了，别发」——宁可让它明着是占位，也不填一个猜的哈希。92 MB 的产物每打一次哈希都不同，手抄一次就等于把上一次的哈希发给下一次的下载者。
>
> 新增 `tools/probe-homebrew.mjs` 11 条：formula 在位且 class/desc/homepage/license 齐、四个平台块都有 url 与 sha256、`version` 就是根 `package.json` 的版本、**正文里没有 `depends_on "node"`**（注释里举反例不算）、`test do` 两条、formula 的四个平台都被 `build-sea` 认（build-sea 多出的 Windows 两份 brew 不管）、`owner/repo` 跟随 `package.json`、生成器 `--apply` 才写且不发包且缺产物时保留占位、**真喂四个平台的假 SHA256SUMS 看四个哈希都进报告**、**不带 `--apply` 时 formula 一个字节都不动**、README 里找得到那条 `brew install` 命令。tap 仓库 `hanhan9999999999999999999/homebrew-tap` 与 `brew audit --strict --new` 由人在 mac 上按。
>
> **11. 三平台 CI 与「全绿才发版」（PLAN §16 / P2-6）**：`.github/workflows/ci.yml` 是一张矩阵——`windows-latest` / `macos-latest` / `ubuntu-latest` × Node 24（`engines` 写的就是 24），零依赖、不装任何东西，直接跑那批**不需要宿主**的自检。宿主契约（`verify.mjs`）与本机流程备份（`doctor.mjs` 的备份段）在 runner 上不存在，硬跑只会把「环境没有」当成「代码坏了」，这两支留给人自己的机器。mac 上打 SEA 产物要先 `codesign --remove-signature`，所以那一支用 `runner.os != 'macOS'` 守卫，**不是 `continue-on-error`**——不许有「失败了但放过」的开关。
>
> `.github/workflows/release.yml` 只由 tag 触发，`needs: [test]` 复用的就是 ci.yml 那一份；先判「tag 与 `package.json` 版本同号」，再打两个包、两个名字分别 publish，附上二进制与 `SHA256SUMS.txt`。凭据只从 `secrets.NPM_TOKEN` 取，**没有凭据时脚本会说「这次不发 npm，只出二进制」然后正常退出**——不猜、不静默、不假装发过。ci.yml 里还有一条 PLAN §16 要求的检查：**旧仓库名仍能解析**（改名后 GitHub 给 301，历史链接不许 404）。
>
> 新增 `tools/probe-ci.mjs` 14 条：两个 workflow 在位、矩阵三平台 × Node 主版本且满足 engines、有 steps 的 job 都设了 timeout 且测试 job 有 checkout 与 setup-node、ci 里没有 publish（发版只在 release 且由 tag 触发）、ci 可被复用 `workflow_call`、没有 `continue-on-error` 且 mac 上的 SEA 用 `runner.os` 守卫、publish 依赖 test、tag 与版本必须同号、凭据只从 secrets 取且没凭据时明说这次不发、两个 npm 包都发且 Release 附件带 SHA256SUMS、失败时上传日志、旧名能解析（301）、**ci.yml 的 `--only` 名单每个名字都能在 check-all 的 STEPS 里找到**（改名后不许静默跑空集）、YAML 形状（无 tab / 无行尾空格 / 缩进 2 的倍数）。
>
> 诚实边界：这一支是**静态判据**——它证「文件里该有的都在」，证不了「GitHub 上跑得过」。第一次 push 之后的真实运行记录才算数（与 P2-4 那次同一个教训：静态判据证材料对，真跑证成立）。
>
> **第一次真跑就对上了这句话**：`044de7f` push 上去，`ci` 三个平台（windows / macos / ubuntu）全红，红的都是同一步——「旧仓库名仍能解析」。原因不是网络：那一版脚本探的是**改名目标** `github.com/<owner>/macro-memory`，而 remote 还没改名（`dsh-macro-memory` 才是活的），所以恒 404。静态判据之所以全绿，是因为它只查「文件里有这条 URL 和 `200|301|302` 这个 case」。修法：**两个名字都探**——当前名必须 200/301/302；改名目标允许 404（改名之前不判红，只钉「两个名字不许同时死」），新名一旦生效再顺手警告「旧名没跟着 301」。这条已在真 bash 里跑过一遍（当前名 200 / 目标名 404 / 判通过），`probe-ci` 的 C12 也跟着改成实体判据（缺当前名、缺 404 分支说明、或残留旧文案都判红）。
>
> 11.1 **第二次真跑：URL 那步过了，红在「不需要宿主的那批自检」——根是一个 36 毫秒的窗口。** `034a11e` push 上去，第 6 步（两个仓库名）过了，第 7 步三支红（`probe-share` 17↓、`probe-rrf` 6↓、`probe-tools` 19↓），本机依旧全绿。查下来是两件互不相干的事：
>
> ① `probe-share` / `probe-rrf` 是**真 bug**：meow 的 id 是「base36 毫秒时间戳（9 位）+ `-` + 26 位 hex」，而回执只印前 8 位——精度 **36 ms**。融合层从回执认 id 的两条正则都是 `[0-9a-z]{6,}`，**完整 id 带着连字符，于是永远被判非法**，只能退回 8 位前缀。Linux 上连写三条（soul / rules / fact+global）落在同一毫秒窗口 → 前缀相同 → 归属表的 `UPDATE mem_owner SET owner = COALESCE(?, owner), scope = ?, visibility = ?` 互相覆盖 → 后写的 global 把前两条的 scope 也改成了 global。修法：回执印完整 id（`vendor/meow-memory/lib/index.js`）、`newIdOf` 两条正则放行连字符（`lib/core/engine.js`）、`ownersOf` 支持按前缀查（展示层从文本里认到的是短形态；第一版写的是「宁可标错一条也别一条都不标」，11.2 改掉了后半句），并新增 `probe-share` S12 盯住「回执印的够不够长」。
>
> ② `probe-tools` 是**两个手动脚本写死了本机路径**：`tools/cost-baseline.mjs` 的 `createRequire('D:/document/…/package.json')` 站在 try 外面，Linux 上直接抛 `ERR_INVALID_ARG_VALUE('filename', filenameOrURL, …)`（栈在 `node:internal/modules/cjs/loader`，完全看不出是路径问题）；`tools/wire-profile.mjs` 的 `PROFILE = 'D:/dsh-home/profiles/desktop'` 让 `readFileSync` ENOENT。都改成从 `_root.mjs` 的 `root` 与 `DSH_HOME` 推；顺手修掉 `wire-profile` 一个反向默认——原来**不带参数就写盘**，和它自己头注释写的「`--status` 只打印、`--apply` 执行」正好相反。
>
> 顺带两处探针自身的毛病：`probe-toolsize` 的 `cutObject` 只认字符串定界符，注释里一个反引号就能让配对错乱（`memory_search` 的 schema 从 5,927 涨到 7,150 B，两条体积判据红在一句注释上），补上 `//` 与 `/* */` 的跳过；`verify` 那条「cost-baseline 的裸 root 也修了」原来逐字要求 `import { vendorDir }`，改成「import 了 `root` 且全文没有盘符绝对路径」——判据不该红在「代码修得更对了」上。
>
> 11.2 **第三次真跑：根修好了，判据自己还在用短 id 比身份。** `6c8d80b` push 上去，`probe-tools` 绿了，`probe-share` / `probe-rrf` 还红——红在 `S6 那条自己的行首 id 仍然带标签`、`S8 别人搜不到这条 private`、`Q6 别人的 private 不进任何一段`。三条同一个根：判据里写的是 `text.includes(idPriv.slice(0, 8))` 与 `orderOf = /\[\d+\]…\[([0-9a-z]{8})/`，而库里条目现在印完整 id——**8 位前缀撞车时「包含」恒真、索引全同**，于是「私事没进来」被判成「进来了」。修法：`orderOf` 抓完整 id，S4/S8/S9/S11/Q3/Q4/Q6 一律按完整 id 比较。
>
> 同一轮还揪出两个展示层的错：① `tagOwners` 撞车时「随手取第一条」，会把私事标成 `[global]`——改成**owner/scope 一致的照标、不一致的不标**（不标是「没说」，标错是「说错话」）；`ownersOf` 的查询统一成 `id LIKE '片段%'`，因为调用方给的可能就是 9 位行首形态，`substr(id,1,8)` 比不过 9 位。② `LINE_ID` 只抓 8 位，而行首裸 id 真实是 **9 位**前缀，替换后成了 `- 0mzzzzzz`[agent:codex]`z（fact）`——**id 被标签劈开**，原样复制回去就查不到那条；改成捕获整段。
>
> 新增 `probe-share` **S13**（3 条）把撞车处置钉死：用独立内存库 + 手工构造两条同前缀 id，验「完整 id 命中那一条」「撞车且 scope 不同 → 不标」「撞车但 owner/scope 相同 → 照标且标签在 id 后面」。这条判据**不依赖机器跑多快**——时序竞态不能靠「跑一遍看红不红」验，得自己造条件。
>
> 11.3 **发版前又抓到一例「参数写法不一致 → 静默走默认值」。** `release.yml` 里写的是 `--out "$RUNNER_TEMP/macro-memory-dual"`（空格形式），而 `tools/build-dual.mjs` 只认 `--out=DIR` —— 参数被静默忽略、产物落进 `mkdtemp`，紧接着 `ls -l "$RUNNER_TEMP/macro-memory-dual"` 找不到目录，**发版 job 必红**。本机永远撞不上（手打的是等号形式），CI 上也还没跑到那一步（前三次都红在第 7 步）。修法：两种写法都认（`--out=` 优先，其次 `--out` + 下一参数），并在 `probe-dual` 加 D11/D12——用「已存在的目录必须被拒」把它钉住：参数没被解析到时脚本会走 `mkdtemp` 正常退出、status 是 0，所以判据会红。`probe-dual` 10 → 12 条。
>
> 11.4 **发版收口：两个包、一个 tag、一份介绍。** `413f53c` 之后按顺序做完四件事：
>
> ① `npm publish` 两份 tarball：`dsh-macro-memory@0.9.0`（201 文件）与 `macro-memory@0.9.0`（200 文件，**首发**——这个名字在 npm 上一直是空的）。索引有约 40 秒延迟，`npm view` 期间 `dsh-macro-memory` 一度还报 `No match found for version 0.9.0` / `latest=0.8.1`，别急着判失败——过一会儿再看就对了。
> ② `git tag -a v0.9.0` 推上去，`release.yml` 先 `needs: [test]` 复用 `ci.yml`（三平台 × Node 24）再出产物：run `45915845114` **conclusion=success**，Release `v0.9.0` 带 `macro-memory-linux-x64`（125.32 MB）与 `SHA256SUMS.txt`。二进制只在 ubuntu runner 上打一份（mac / windows 要各自的 runner 与凭据，P2-4 / P2-5 还没做），这是设计，不是漏。
> ③ 从 npm 真装两份回来跑 `--version`，都是 `0.9.0`——发出去的东西能被装、能跑，才算发成了。
> ④ 新增 `docs/INTRO.md`：面向「第一次听说」与「准备接上」的发布介绍——九处硬骨头、全 agent 适配矩阵（DSH / 任意 MCP 宿主 / Codex / Claude Code / Cursor / 脚本 / 单文件二进制）、79 支 4,812 条的自证、三分钟接上、不说满的地方。README 的「文档」节加了它的链接，用的是 GitHub 绝对 URL：**这一版的 tarball 白名单里还没有它**（加进去就与已经发出去的 0.9.0 不一致），进包等 0.9.1。
>> 计数口径：`check-all` **79 支 / 4,812 条**（0.8.1 是 69 支 / 4,671 条；`probe-fence` 11 条 + `probe-core` 2 条 + `probe-share` 23 条 + `probe-rrf` 8 条 + `probe-serve` 17 条 + `probe-ui` 12 条 + `probe-dual` 12 条 + `probe-mcp` 11 条 + `probe-sea` 20 条 + `probe-homebrew` 11 条 + `probe-ci` 14 条）。

---

> **0.8.1 里程碑**：这一版治的是**0.8.0 发出去之后，`npx` 那一条路根本跑不起来**。0.8.0 说「一句 `npx -y macro-memory mcp` 就能接上 Codex / Claude Code / Cursor」，实测两句都断。第一处断在**名字**：npm 包叫 `dsh-macro-memory`、bin 叫 `macro-memory`，npx 按包名去执行，于是 `npx -y dsh-macro-memory@0.8.0 doctor` 报 `'macro-memory' is not recognized as an internal or external command`；改用 `-p` 显式指定包之后 bin 找到了，第二处断在**依赖**：`Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@deepseek-ai/dsh-llm' imported from ...\vendor\meow-memory\lib\index.js`。病根很硬：`vendor/meow-memory/lib/index.js` 里有 4 处裸名 import 伸进 DSH 的私有包（`@deepseek-ai/dsh-llm` 三处：`:2`、`:1638`、`:10310`；`@deepseek-ai/schemastery` 一处：`:3`），在本仓能跑只是因为 Node 向上解析撞见了 DSH 的 `node_modules`——**装到别处、换个宿主版本就断**。这一版把两处一起剪掉：
>
> 1. **`@deepseek-ai/dsh-llm` → 自带实现在 `lib/core/compat/dsh-llm.js`**（约 75 行）。这不是「假装实现了」：meow 只用两个符号，而且两个都是纯数据整形——`boundContextSummary(summary)` 就是 `summary.length <= 120 ? summary : summary.slice(0,119) + '…'`，`createUserMessage(input)` 就是 `deepFreeze(structuredClone({...input, id: uuid, role:'user'}))`。compat 层按同一语义实现，另补 `createMessage` / `createSystemMessage` / `createAssistantMessage` / `createDeveloperMessage` 与 `CONTEXT_SUMMARY_MAX_CHARS = 120`，meow 那三处裸名改指过来。
> 2. **`@deepseek-ai/schemastery` → 自带整包**（`vendor/schemastery/`，8 文件 / 115.7 KB；连带 `vendor/cosmokit/`，25 文件 / 64.4 KB）。它的 `lib/index.mjs` 第一行同样伸着裸名 `@deepseek-ai/cosmokit`，一并改成相对路径（上面留了注释说明为什么不能写裸名）。**没有走 npm `dependencies`**：npm 永远不打包 `node_modules` 目录（除非 `bundledDependencies`），而 `dsh-llm` 自身还带 7 个 `@deepseek-ai/*` 子包 + peer `cordis`，整包 vendor 不现实；相对路径补丁让 npx 与 DSH 两条路**跑的是同一份代码**，也不受宿主 DSH 版本漂移影响。
> 3. **命令口径钉死**：文档、`--help`、拒绝写入的提示文案统一改成 `npx -y -p dsh-macro-memory macro-memory <子命令>`；`package.json` 的 `bin` 追加同名别名 `dsh-macro-memory`（指向同一个入口），所以 `npx -y dsh-macro-memory mcp` 也成立。MCP 配置示例的 `args` 同步成 `["-y","-p","dsh-macro-memory","macro-memory","mcp"]`。
>
> 判据不是「本机跑通」，是**裸包跑通**：把 `bin` / `lib` / `vendor` 照 npm 的 `files` 白名单复制到一个**没有 `node_modules`** 的目录（外加 `package.json`），再跑 `node <bare>/bin/macro-memory.mjs doctor --no-nebula` → `引擎：meow=就绪`、`子工具：8 个被融合层收下`、`注入：L0 1266 字符`；`trust` → `已信任`；`remember "裸包能写库了…" --project probe` → `✅ 记忆已写入（fact，id=0mwxqj2u）`；`search "裸包"` 当场命中真库里的历史记忆并带出星图关联——「DSH 里记的，换个 agent 直接查得到」这句承诺，在这一版才真的成立。另用 `npm pack` 出的 tarball 实测 `npx -y -p <tgz> macro-memory doctor` 与 `npx -y <tgz> doctor`（别名）两条路都能起。自检支 `tools/probe-core.mjs` 因此加 **`C11` 两条**（复制裸包并要求输出含 `meow=就绪` + `memory_remember`；三个补丁文件在位）与 **`C12` 两条**（文档里不许再出现 `npx -y macro-memory` 这种 npx 找不到包的写法；`bin` 里必须有包名本身），条数 24 → **28**，`check-all` 仍是 **69 支 / 4,671 条**。0.8.0 已在 npm 上标 `deprecated`，指向这一版。

> **0.8.0 里程碑**：这一版治的是「**这份记忆只属于 DSH**」。到 0.7.1 为止，整个插件的价值——一份真身、星图索引、八个统一工具、1,266 字符常驻注入——全都长在 DSH 的 cordis 宿主上：换到 Codex、Claude Code、Cursor，同一台机器上躺着的那份 `memory.db` 就只是一堆没人读的字节。0.8.0 把**引擎装配**从宿主里剥出来，落成 `lib/core/`（`engine.js` / `paths.js` / `trust.js` / `mini-host.js` / `config.js`）：`mini-host.js` 提供一份最小的 cordis 形状（`tools.register`、`systemPrompt.section`、`settings` / `commands` / `webServer` 三个服务全部本地实现、**不监听任何端口**），两个原引擎一行未改地挂进去；`engine.js` 只导出 `createMacroEngine(opts)` → `{tools, call, injection, trust, close}`，里面不出现任何 `ctx.`、`cordis`、`DSH_HOME` 与 `iframe`。于是同一套 8 个工具、同一段注入、同一张星图，可以给任意 agent 用：
>
> 1. **MCP 服务器**（`lib/mcp/server.js` + `bin/macro-memory.mjs mcp`）——零依赖手写 JSON-RPC stdio，支持 `2025-06-18` / `2025-03-26` / `2024-11-05` 三个协议版本；`initialize` 直接把 L0 注入塞进 `instructions`，客户端不用额外接线；`tools/list` 出 8 个工具（每个带完整 `inputSchema`），`tools/call` 走同一套信任门；stdout 只出协议报文，坏 JSON 回 `-32700` 不断连接。一句 `npx -y -p dsh-macro-memory macro-memory mcp` 就能挂上 Codex / Claude Code / Cursor。
> 2. **CLI**（`macro-memory trust|remember|search|read|project|injection|doctor|stats`）——不开 agent 也能读写同一份库；`doctor` 一条命令自证：版本、数据目录、工作区、库路径、信任状态、引擎就绪、子工具数、L0 字符数，有问题逐条列出并退 1。
> 3. **库还是那一份，位置一个字节没挪**：workspace 库仍是 `<workspace>/.dsh-meow/memory.db`、全局库仍是 `~/.dsh-meow`（装了 DSH 就是 `$DSH_HOME/storages/meow-memory`）。所以 DSH 里存的记忆，Codex 接进来**直接看得见**，不需要同步、不需要导入、不需要第二个库。新加的平台数据目录（Windows `%APPDATA%\macro-memory`、mac `~/Library/Application Support/macro-memory`、linux `$XDG_DATA_HOME/macro-memory`）只放配置、注入块与日志，**不放记忆正文**——派生物和真身分开放。
> 4. **信任门搬到了可编程的一侧**。meow 有个 #64 的保护：工作区里躺着一个不是本机创建的记忆库时（clone 了别人的仓库），默认关掉读写。DSH 里的解法是让人手打 `/meow-trust`；MCP / CLI 场景没有斜杠命令，就只剩一堵墙。`lib/core/trust.js` 复刻了**完全同一张表**（`<activeHomeDir>/trusted-workspaces/<sha256(规范化路径)>.json`，同一套小写 + 正斜杠 + 去尾斜杠的规范化），所以 core 信任过的目录 DSH 立刻也认，反之亦然；默认策略 `auto` 只在「库目录不存在、或存在但里面只有本插件产物」时自动信任，发现别的东西（说明库是别人带来的）一律不猜，回一段带现成命令的说明：`npx -y -p dsh-macro-memory macro-memory trust "<工作区>"`。
>
> 读数（本机 Windows / Node v24.17.0，全部可复核）：装配 `258 ms`，融合层收下 **17 个子工具**（nebula 9 + meow 8），对外仍是 8 个 `memory_*`；`remember` 102 ms；检索**冷启 3,354 ms**（首轮要建星图）/ 热 58 ms / 32 ms / 无关词 51 ms；L0 注入仍是 **1,266 字符**。新增自检支 `tools/probe-core.mjs`（**21 条**，`C0`–`C9`：装配就绪 / remember→search→read 闭环 / 库落在 `<ws>/.dsh-meow` 且 dataDir 里没有 `.db` / 陌生库拒绝写且 `trust` 后不重启就能写 / L0 ≤1,300 字符 / MCP 四报文 / CLI `--help` / dataDir 三分支 / 关掉之后不再静默成功），`check-all` 从 68 支变 **69 支**。诚实边界：PLAN 里的**三档模式**（`standalone` / `shared` / `readonly`）、每条记忆的 `owner` / `scope` / `visibility` 多维归属、`macro-memory serve` 单写者队列、本地 UI 七页，以及把包拆成 `macro-memory` + `dsh-macro-memory` 两件——**这一版都还没做**，仍是 P1/P2；0.8.0 交付的是「同一个引擎能被别的 agent 用起来」这一层地基，方案全文在 `docs/PLAN-UNIVERSAL.md`。

> **0.7.1 里程碑**：这一版引擎一个字节都没动，只治**门面**——插件在「awesome dsh plugin」市场里的介绍原先是一份逐版流水账（中文 26,202 字符 / 英文 95,888 字符），卡片正文只显示一行（`-webkit-line-clamp: 1`），详情页铺开还是一整段没有结构的旧日志，用户读完仍然不知道这插件到底干什么。现在市场描述压成一段：中文 622 字符、英文 1,449 字符，第一句自我完整（「一个记忆插件顶三个：8 个统一 memory_* 工具 + 一段 1,266 字符常驻注入」），中间是「省在哪 / 准在哪」两组可复核读数，最后一句明写「以上是自建 gold 与自测口径，不是公开榜单」。同时 README 重做成市场详情页能正确渲染的形态：去掉全部 raw HTML（市场 markdown 渲染器把 HTML 当字面文本，`<div align="center">` 会原样显示成标签），保留四张门面图、五张表与真实调用示例，新增「一轮对话里，记忆只做四件事」「只有一份真身」「八个工具怎么用」「三张对外面」「不说满的地方」五节，全文 14,669 B。判据：`check-market` 48 条全 PASS（含「仓库根的 README.md 存在（详情页读它）」「镜像与主索引钉同一 commit」），`check-all` 仍是 **68 支 / 4,639 条**，`doctor` 三树 ALL PASS（公开 README 14,669 B、提到 0.7.1、client.js 190,368 B / sha CBDE145F…、引用图 4 张全在）。诚实边界：市场详情页读的是索引钉住的那个 git commit 里的 README，门面要生效必须发新 commit 并重钉索引——版本号因此从 0.7.0 走到 0.7.1，尽管代码逐字未变。

> **0.7.0 里程碑**：这一版治的是「**只在 Windows 上验过**」。插件本体一直是纯 JS——没有 `dependencies`、没有 install 脚本、没有一个 `.node` 产物，SQLite 用的是宿主自带的 `node:sqlite`；真正只认 Windows 的只有三处：设置页 placeholder 写死 `D:\data\meow-memory`；`$DSH_HOME` 与家目录在几个模块里各推一遍；自检链里 `robocopy`、`powershell.exe` 与 `D:\` 硬编码。这一版把三处一起收干净：新增 `lib/macro/platform.js` 当唯一入口（三平台路径推导、`$DSH_HOME` 只读一次、`pathFor()` 决定分隔符），`store.macroHome()` 改为调它；`snapshot.js` 的 `node:sqlite` 从静态 import 改成动态导入，取不到时只让快照层降级、不拖垮整个插件，复原提示按平台给 `copy` 还是 `cp`，脚本统一指向新的跨平台 `tools/restore-live-db.mjs`（`--source` / `--dry-run` / 自动备份 / 删 `-wal`/`-shm` / 只读 integrity 自检）；`sync-trees` 加 `cpTree`（`fs.cpSync`，语义仍是只增改、不删除），`doctor` / `check-market` / `accept-live` 的根目录与进程查询都按平台分派。判据是新的一支 `tools/probe-platform.mjs`（23 条）：三平台推演、字面量账（运行面除 `SAMPLE_HOME` 一处样例不许有盘符，`process.platform` 与 `$DSH_HOME` 只许在 platform.js 里出现）、工具账、文档账、版本三处一致，外加一条**阴性对照**——判据对故意写坏的样本必须判红。诚实边界：开发机上没有 mac，这套改动是**推演 + 静态审计 + 本机 Windows 全绿**，mac 真机冒烟仍待做，清单写在 `docs/MAC.md`。

> **0.4.0 里程碑**：这一版不换引擎、只把「账」和「刀」都做实——六件事全部带开关、带回滚、带能红证明：**口径单**（新建 `docs/EVAL-CLAIMS.md`，把可引用的与过期的分成两张表）、**查询分解** `multiQuery`（默认 `off`）、**写入端巩固** `consolidate`（默认 `suggest`，一个字不写库）、**写入端通胀体检**（`selfecho` / `unused` / `inflate` 三类）、**自动取代** `autoSupersede`（默认 `suggest`）、**实体星图**（四类硬事实成层，顺带修掉「两跳从来没跑过第二跳」的沉默 bug）、**共现自学习扩词**（词源取每条的 `keywords`，不靠人手枚举）。读数：**30 支自检 / 3,511 条可执行断言 / 约 220 秒**；gold 宽池 146 条 **照抄 1.000 / 换说法 1.000（14/14）**、关掉共现即退回 0.929（增量可归因）；窄池 40 条换说法 0.929、时间锚 1.000；真库 635 条 40 问 hit@1 0.925、MRR 0.963。以上全部无 LLM，端到端 judge 仍未重测（口径见 `docs/EVAL-CLAIMS.md`）。

> **0.6.73 里程碑**：这一版治的是**陪跑的那条也在花额度**——`hitTopK` 默认 2，每轮都要两条；

> **0.6.72 里程碑**：这一版治的是**不知道它为什么不来**——`picks=` 只记进了哪几条，被挡在门外的一条都不提。

> **0.6.71 里程碑**：这一版治的是**估算和流水对不上账**。0.6.70 的额度账是按条目**估算**（`注入次数 × 本条字数`），而 `memory_admin(action="inject")` 只记「这一轮一共 X 字」——两本账摆在一起谁也证不了谁，用户想问「这一轮到底进了哪几条」还是没答案。现在引擎在 `hit-chain` 行里补了 `picks=1f2e3d4c:120:full,9a8b7c6d:95:squeeze`：**每条真正写进上下文的那段长度**（被压过的只算压过的长度）与渲染模式一起落账。注入账多出「按条流水」一段——`按条流水：12 轮有按条记录，37 条次共 4,182 字（占这些轮注入字数的 78%）`、`吃额度最多：1f2e3d4c 6 次 / 720 字 · …`，明细行直接把这几条缀在字数后面；额度账的估算旁边也摆上同一份日志的实测（`4 轮命中注入共 738 字 / 平均 185 字每轮`），并明写「估算偏大是设计如此，对不上时以日志为准」。老日志不会被读成「一条都没进」：字段缺席、`picks=-`、真有条目三种轮分开数。

> **0.6.70 里程碑**：这一版治的是**不知道该省哪一条**。每轮注入多少字早就可调（`injectTurnMaxChars`），`memory_admin(action="inject")` 也一直念得出「本轮花了多少」——可那是一张只写总价的账单。现在多了 `memory_admin(action="budget")`：按条目结账，`注入次数 × 本条字数` 降序，一眼看出 `1. 5,525 字（估） · fact · 1,105 字/条 × 5 次 · 读过 2 次`——**次数多 ≠ 贵**，1,105 字被注入 5 次稳过 185 字被注入 10 次。每条下面一句能直接复制去跑的处理：从没读过就归档、超基准两倍就先 `memory_read` 再压短或拆条、其余降权 `importance=1`。两个口子单列：`注入了却没人读：1 条，估 1,850 字（占 20%）`、`单条超长（> 480 字）：2 条，最长 1,105 字`。整个面板只读不写库，坏库只报「读不出来」并指回去看快照。

> **0.6.69 里程碑**：这一版治的是**不敢退**。上一版有了快照，可面板只肯说「有几份」——真要退的时候，没人知道这一退会丢掉几条、能找回几条；更糟的是坏掉的那份常常正好是最新的，而复原命令当时指向它。现在 `memory_admin(action="snapshot")` 会先只读地比一次：`快照 12 条 → 现库 34 条，之后新写 22 条（fact 18 · lesson 4）`、`新写的例如：…`、丢过的还会说 `快照里有 3 条现库没有了——退到这一份会把它们带回来`。读不出来的快照自动跳过、点名列出，复原命令只指向**读得动**的那一份；一份都打不开时不再给命令，直接说「现在没有能退的东西，先别动库」。4 KB 空壳快照单独报一句「这一份一条记忆都没有——退它等于把现库 N 条全清掉」。

> **0.6.68 里程碑**：这一版治的是**库坏了没人兜底**。以前只在 `dream` 收尾时留一份 `.bak`，而那份备份默认关着；一次误覆盖就让几万条记忆变成 4 KB 空壳。现在每轮开工前看一眼主库：库自上一份快照之后变过、且距上一份满一小时，就用 `VACUUM INTO` 存一份**一致副本**到 `$DSH_HOME/macro-memory/snapshots/`，最多留 7 份；存不动只记一条日志、绝不打断对话。`memory_admin(action="snapshot")` 直接告诉你现在有几份、多旧、怎么退回去（三步，含「先退出 DSH、再删 `-wal`/`-shm`」）。

> **0.6.67 里程碑**：这一版治的是**检索回执里的 id 又长又指不准**。0.6.64 把「最短唯一前缀」接进了项目目录、邻域块、注入块三处，只有 `memory_search` 这一处还留着旧口径：子问句补充段与共识行是 `function id8(id) { return String(id).slice(0, 8) }` 硬切 8 位，而真库 1,121 条里 **8 位前缀撞 13 组**——撞车的短 id 抄去 `memory_read` / `memory_update` / `memory_link(mute)` 会因歧义被拒，读起来像「那条记忆不见了」；融合榜那半截又反过来，印的是完整 36 字 id，一行 id 就吃掉大半行。处方是把 0.6.64 那套索引接到检索这一条路上：`lib/macro/fusion.js` 的 `fusedText({…, shorten})` 收一个 shorten（本地行直接缩；星图独有行先 `uidOf` 把 `ws:` 前缀剥掉再缩，否则缩的是工作区键不是 id），**不给 shorten 时逐位老行为**；`lib/macro/defs/search.js` 新增 `shortenerOf(exec, meowDir)`（`workspaceOfExec(exec)` 为空返回 null，否则 `shortIdsOf(Meow.getDb(workspace, dir))` 得到索引，返回 `(id) => shortenId(index, id)`，整段 try/catch——索引这一步出任何事都只退回 8 位，绝不挡住检索），经 `runSearch` 的第 7 参传到 `augmentByDecompose` 与 `fusedPart`，`supplementText` 里 `show = typeof shorten === 'function' ? shorten : id8`。**边界的写死**：meow 自己那份本地回执**原文一个字不改**（这是 0.4.0 定下的 append-only 不变量，原榜动一个字就等于改结论），所以回执里 `[全局] [36 字 id]` 那几行仍是全 id；本插件只保证**自己拼上去的两段**（子问句补充段、融合榜）用最短唯一前缀。判据：`tools/probe-fusion.mjs` **+6 条**（Q1–Q5：真库造两条前 8 位相同的记忆，补充段里必须印成**不同**的前缀；回执里不再出现 36 字全 id；**每个印出来的 id 拿去 `db.findByIdAll()` 都唯一命中一条**——这是「不歧义」的硬证据，不看措辞；拿不到会话工作区时退回 8 位老口径且不抛；融合榜两行都吃 shorten 且星图那行的 `ws:` 先剥掉；不给 shorten 时逐位老行为）。

> **0.6.66 里程碑**：这一版治的是**错边修完之后什么都不剩**。0.6.54 起 `mute` 成功只做两件事——清观察账、往 `dream-debug.log` 写一行 `neighbor-fix`；边是真断了，可本地一个字都不剩，于是三件事同时成立：①`memory_admin(action="suspect")` 永远只能念「现在压着谁」，看不出「已经修过几跳」，下一轮看到同一条边又想摘一遍；②更糟的是把一条**已经断掉的**边当成还连着，在解释里照抄；③真摘错了没有回头路——`unmute` 要两端 id，而那两串 id 只存在于刚刚被清掉的那份账里。处方是把「修过」也做成一等账：新文件 `neighbor-fixes/<工作区>.json`（`{v,at,fixes:{"a8|b8":{a,b,at,round,cleared,times,note}}}`，与错边账同一个 home、同一个工作区键规），配三个出口 `recordNeighborFix` / `readNeighborFixes` / `dropNeighborFix`，裁剪两条：**最多留 60 跳**（回看的意义在最近，不是全部历史）、**超过 90 天不再收**（落盘时就丢，不攒成一本没人看的旧账）。接法三处：①`memory_link(mute)` 成功后**无条件记一笔**——不管观察账里有没有到压住的门槛，因为模型常常直接从尾注那条现成命令动手，那时账里也许才标了一轮；`note` 参数写进这一跳的「理由」，同一条边再摘一次只把 `times` 加一、理由沿用旧的（新的一笔没给理由，不该把已有的抹掉），半截 id 与拿不到工作区一律不记（记下来反而会让人照着它 `unmute` 到别的边）；②`unmute` 成功反过来**撤掉那一笔**——面板那句写的是「星图那边已经断了」，留着一条实际连着的边，下个会话就会拿过期账把活边当死边，撤一笔也只撤这一对、不整本清空；③错边账面板在「压着谁」下面多一段「最近摘过 N 跳」：逐跳 `a ↔ b（第 R 轮摘的，日期，摘过 N 次；理由：…）`，最多列 6 条、超出只报个数，末行直接给反悔命令 `memory_link(action="unmute", a="…", b="…")`（id 照抄，一次一条），`scope` 也带上 `· 修过 N 跳`，列表页不用点开就知道修过几个；修过账文件坏掉一律当空账（面板少一段历史，不抛错、不挡住错边账）。判据：`tools/probe-neighbor.mjs` 113 → **133 条**（N18 二十条：记一笔字段齐全 / 只落在自己的工作区文件 / 重复记只累加次数且理由不丢 / 半截 id 不记 / 无工作区静默 / 坏文件当空账 / 攒 70 跳裁到 60 且丢最老留最近 / 90 天前的当场不收、90 天内的照留 / 面板念得出条目与理由 / 反悔命令与 id / `scope` 带修过数 / 未修过的账原样 / 真 `mute` 无门槛也记 / 记在当前轮次（第 R 轮摘的）/ `unmute` 撤一笔 / 撤完面板不再念「最近摘过」/ 只撤这一对不整本清空）。

> **0.6.65 里程碑**：这一版治的是**错边只能一跳一跳修**。0.6.54 把「连标 N 轮未沾词」的跳压住，0.6.61 又把尾注压到 70–125 字——代价是尾注只给**第一跳**的现成命令：账上攒了 4 跳，模型只看见 1 跳的 `mute`，剩下 3 跳得自己拼 id，实际就没人拼，错边留在图上继续每轮占上下文。处方两半。①`memory_link` 收 `pairs=[[a1,b1],[a2,b2]]`（最多 20 对，8 位短 id 照认），给了 `pairs` 就不用给 `a`/`b`；多对时**逐对走同一条单对路径**（歧义 / 没查成 / 不存在 / 超时四种失败还是原来那几句原话，不另起一套说法），回执先说清「摘掉 N 跳，M 跳没成（一共给了 K 对）」，没成的逐条带星图原话，成的那几跳**当场销账**并留一行 `neighbor-fix`；形状不对的组、超过 20 对的、`pairs` 用在 mute 以外动作上的，一句一句说出来（不静默丢——丢了会被读成「那几对也摘了」）。②邻域尾注在压住 ≥2 跳时改成**一句批量命令**（最多列 3 对，剩下的指路 `memory_admin(action="suspect")`），装不下就逐档退回老尾注——指导句不许挤掉条目，这是 0.6.44 定下的规矩。配套新面板 `memory_admin(action="suspect")`：空账 / 拿不到工作区 / 有压着 / 有记录但没压住，四种情况各说各的，压着的按「a ↔ b（连标 n 轮，最近第 last 轮）」逐跳列出并给一条整批命令。判据：`tools/probe-neighbor.mjs` 94 → **113 条**（N17 十九条：4 跳压住给 3 对、第 4 跳指路、一对回单对路径、一成一半逐对报成败、只对能断的那跳打星图、销账与留痕、20 对封顶、形状不对、非数组、非 mute、卡片标题、面板四态），`tools/probe-fusion.mjs` 的 K2 / L1 / AY2 / AY3 / AY5 跟着动作表 11 行更新，`param-audit` 的 `EXTRA` 登记 `memory_link: [… 'pairs' …]`。

> **0.6.64 里程碑**：这一版治的是**回执里的 id 又长又指不准**。0.6.63 的目录视图每行印的是**完整 36 字 id**（真库形状是 `9 位前缀 + '-' + 26 位 hex`，例 `0mwvkk15w-7ea683b10ad5432b89ac03e91e`）：`dsh-macro-memory` 34 行光 id 就吃掉 **1,224 字**（3,000 上限的 41%），于是一条一条列也只列得下 26 条。另一头更麻烦：邻域块行首、注入块行首与尾注里的现成命令，用的都是 `String(id).slice(0, 8)`，而真库 1,121 条里 **8 位前缀撞 13 组** —— 模型拿到的是一个**指两条**的 id，`memory_read` 会歧义、`memory_update` 撞上 vendor 的多命中拒绝（`console.warn` 后 `return false`），`mute` 更是连边都摘不掉。处方是新模块 `lib/macro/shortid.js`：`shortIdsOf(db)` 一次把七层 id 全查出来排序，再逐条从 8 位起跟字典序左右邻居比前缀，得到**最短唯一前缀**（`SHORT_ID_MIN = 8`）；`shortenId(index, id)` 既吃完整 id 也吃短 id —— 给的是短 id 时二分查出命中几条，恰好 1 条就解析回那条再给它的前缀，命中 0 条或撞多条一律退回 8 位，**不替调用方挑一条**（挑错比给长一点更坏）。三处一起接上：项目目录行、邻域块行首与尾注里那两条现成命令（`memory_read("…")` / `memory_link(action='mute', …)`）、注入块行首；不缓存，因为新写入的 id 随时可能让缓存的前缀变歧义，而七条 `SELECT id` 在真库上是 **1.6 ms**。读数（真库 1,121 条 `memory.db`）：最短唯一前缀 **8 位 1,090 条 / 9 位 31 条**，8 位那 13 组撞车全部消掉；同样 3,000 上限下 `dsh-macro-memory` 从「26 条 2,937 字」变「**34 条 2,901 字**」（多列 8 条），`meow-memory` 1,267 → **990**、`macro-fusion` 699 → **559**，其余小项目各省 28–112 字，合计省 **929 字**。判据：`tools/probe-project.mjs` 23 → **29 条**（会撞车的前缀必须加长、只有唯一的才缩、短 id 能解析回完整那条、撞多条时原样退回 `slice(0,8)`、没有索引时照样能用），`tools/probe-neighbor.mjs` 91 → **94 条**（N16：换一把 `shorten` 时行首与尾注命令一起换、不传就仍是 8 位原样）。

> **0.6.63 里程碑**：0.6.56 起这一串都在砍**注入**，可工具账本里最大的一支根本不是注入——`D:/dsh-home/macro-memory/cost.jsonl` 2,102 行工具账算下来：`memory_project` 30 次调用**合计 347,428 字**（中位数 **7,554**、最大 **27,319**），比命中注入一整轮（约 550 字）大二十倍，`memory_search` 198 次合计 381K、`memory_read` 110 次 887 字/次都在它后面；而这 30 次里 **96% 的字数（332,528 字）集中在超过 3,000 字的 21 次**上。病根在 vendor 的 `buildProjectSection`：它把该项目**每一条**记忆的 `content` **全文**铺出来（`fmtProjectRow` 一行元信息 + 整段正文），外加约 1.1K 字的固定说明尾巴（只给 active / 直接查 SQLite 的路径 / 七层表结构 / session 日志位置）——项目一多，一次十几 K 起步，而且**读者往往只需要知道「有哪些条目」**，真要全文可以按 id 逐条读。处方是给项目全景加一层**目录视图**：`defs/project.js` 里 `export const PROJECT_MAX_CHARS = 3000`，`compactProject()` 按「准则 → 概览 → 结构 → 决策 → 原话 → 运维 → 待办 → 已完结待办」逐组列 `§ <组名> <n> 条`，每行 `- [<完整 id>] <level> <首句>`（首句取到第一个句末标点，超 60 字截断加 `…`），尾巴自报 `还有 N 条没列（上限 M 字）` 并给出三个出口（`budget=0` 全量 / `group=<…>` 只看一组 / `memory_read("id")` 看某条全文）；`createProject` 只在**回执真的超上限**时才换目录（短回执逐字节原样，三类空回答——项目不存在 / 只有别的层 / 真的空——一个字都不压），`group` / `limit` / `budget` 三个参数是统一工具自己加的口子（`budget` 单次覆盖、`0` = 全量），旋钮 `projectMaxChars` 进设置页新开的「工具回执」组（`项目全景上限`，0 = 不限）。读数（真库 `memory.db`，11 个项目名 + 30 次历史调用）：`meow-memory` 10 条 5,148 → **1,267 字（-75%）**、`dsh-macro-memory` 6 条 14,909 → **1,079 字（-93%）**，其余 9 个项目本来就在 3,000 以内、逐字节原样；按历史 30 次重放，省下的合计 **约 305,858 字**。判据：新探针 `tools/probe-project.mjs` **23 条**（短回执原样 / 超上限给目录且只留首句、带完整 id、层名、分组标题 / `budget=0` 逐字节全量 / `group`·`limit` 两个出口 / 极小上限下自报「连一条目录都排不下」并给出 `budget` / 三类空回答不压 / `projectMaxChars: 0` 原样 / 组名写错时原样 + 说明没按组筛 / 已完结待办单列 / `budget=400` 自报「还有 N 条没列」），`probe-client-ui` 20 → **22 条**（面板渲染出新分组与字段）。

> **0.6.62 里程碑**：0.6.61 把邻域块的**框架**削掉了二十四分之一，这一版动**内容侧的最后一块稳定噪声**——「只活下来一条、强度又在边缘档」的邻居。选材同上一版（现建真图 `D:/document`，3,872 节点 / 23,035 条边，26 条真实消息），这次量的是**每块里活下来的邻居强度**：操作型 17/17 带邻域，其中 **11 条只活下来 1 条**（块 193–199 字），强度密集落在 **0.36–0.54**（0.38 / 0.36 / 0.39 / 0.38 / 0.37 / 0.44 / 0.47 / 0.47 / 0.39 / 0.54），而 `weak=7`——`nebula_recall` 给了 8 条、7 条被强度闸或词面闸刷掉，说明这条线本来就只沾一点边；真正带出结构的那种单条是 0.68（`suspect 账几天清一次`），三条目的块则都在 0.55–0.82。处方只有一格闸：**一块只活下来一条、且它的强度低于 0.55（`NEIGHBOR_SOLO_EDGE_SCORE`），就带一轮歇一轮**——不是关掉这一层，也不是砍条数：边缘单条这一轮照带（账行标 `solo=1`），下一轮若又只活下来一条边缘邻居就写 `neighbor-skip reason=edgeturn` 让路（`decision` 原样返回，一个字都不多），再下一轮照带；0.68 那种单条、以及一块带两条以上的照旧每轮带。会话级复量（17 条操作型话术当成一条连续会话、id 账本只增不减）：**4,322 → 3,731 字（-13.7%），17 轮里歇 4 轮**；记忆型 10 轮本来只有 2 轮带邻域且都过线，字数一个没变。旋钮 `neighborSoloEdge` 进设置页（`边缘单条隔轮带`，0 = 关掉这条规矩、逐位退回 0.6.61），出口名与面板文案同步（`边缘单条歇一轮（下轮照带）`），`state.edged` 把让路的轮数记进自证。判据 `probe-neighbor` 81 → **91**（带→歇→带三态、让路时 `decision` 原样、`state.edged` 读数、0.68 单条不降频、一块两条不降频、旋钮 0 整层关、面板念得出这支出口、`scores` 与 `ids` 同序）。

> **0.6.61 里程碑**：这一版接着上一版治噪声，但换到**每轮都在带的第二块**——星图邻域。选材：现建真图（`D:/document`，**3,872 节点 / 23,035 条边**）+ 26 条真实消息（16 条操作型 + 10 条记忆型），把 `nebula_recall` 回执按 `formatHits` 逐位复刻后喂 `neighborBlockOf`，默认档（max 4 / chars 420 / minScore 0.35）：操作型 **11/16 带邻域、3,638 字**，记忆型 **6/10、1,795 字**。拆段一量，病灶立刻显形——**一块 283–369 字里，头句 40 字 + 尾注 160 字，框架文字占 54–71%，而真正的内容只有 1–2 条邻居（81–167 字）**；`neighborChars=420` 从来顶不到，不是瓶颈，「怎么拼 mute 的两个 id」这段长教学才是。处方三刀，**一个字的内容都没删**：**① 头句** 40 → 18 字（`【星图邻域·不是用户原话】这轮连着：`，归属护栏留着——它防的是模型把邻居当成用户刚说的话）；**② 尾注分三档** —— 能给出成对 id 的（有「未沾词」标记那轮）照旧一步式命令、只删重复解释；常态多条目给 120 字（`a=why 里那个来源 id, b=行首那 8 位` 这半句是 0.6.44 的成果，删了模型就退回先 `path`）；只有一条邻居且无可疑跳时走 91 字短形态；**③ 尾部预留** 170 → 130（尾注瘦了还留 170 等于白扔 50 字，本该拿来装条目）。复量：操作型 3,638 → **2,811 字（-22.7%）**、记忆型 1,795 → **1,278 字（-28.8%）**，合计 5,433 → **4,089 字（-24.7%）**，而**带邻域的轮数一条没变（11/16、6/10），条目与 id 一条没少**。判据 `probe-neighbor` 77 → **81**（头句长度与归属护栏、尾注 ≤ 130、单条短形态 ≤ 95 且命令格式一字不少、头 + 尾 ≤ 条目 × 2——「框架不许比内容长」这条从此是断言）。

> **0.6.60 里程碑**：这一版治的是**「每轮几乎都在注入，可其中一半是噪声」**——先把账量清（真库 888 条 active、忠实 mock、默认配置）：16 条操作型消息（继续 / 嗯，接着来 / 跑一下测试 / 提交并推送 / 把这个参数改成 300 / 谢谢…）**1/16 轮注入 236 字**，那一条正是单字「好」；10 条记忆型问句 **7/10 注入 3,555 字**——噪声不算多，真正的洞在反面：`git push 在 pwsh 里卡住怎么办`、`记忆分层 fact lesson topic 怎么选`、`备份目录放哪里，怎么还原` 三条**真问句全被挡在 `injectFloor 0.35` 门外**（`hit-skip reason=floor gated=1..2`），模型手里没这块记忆，于是「省」变成了「丢」。处方两刀：**① 字面兜底闸**——`keywordHitScore` 现在给每个命中附 `evidence: { n, cover, share }`（n = 命中几个问句词），`n === 0` 的一条整轮不注入并记 `hit-skip reason=literal`；单字「好」走 `literalFallback` 字面撞上「软偏好」里的「好」就是被它挡掉的。**② 问句降档**——先量「能不能按语气分」：被挡的三条真问句最佳候选分 0.273 / 0.289 / 0.260，而祈使句「提交并推送」0.285，**分数分不开语气**；并且被挡命中永远只对上 **1 个**问句词（n=1），所以「n≥2 才救回来」的救命闸实测永不触发，撤回。改成显式识别语气：`stripQuestionFrame` 判出「带疑问词的真问句」时，闸门按 `injectFloor × injectQuestionFloor`（默认 0.6 → 有效线 0.21）判，祈使句照旧 0.35——同样的分数，问句进得来、命令进不来。复量：操作型 **1/16 → 0/16（0 字）**，记忆型 **7/10 → 10/10、3,555 → 5,269 字**，那三条知识问句全部进来了。旋钮进面板（「问句降档系数」，0–1，1＝关），`probe-floor` +4（降档常量在位、日志记降档后的有效线、闸门判断只有一处 `h.score < effFloor`、问句判据复用 `stripQuestionFrame`）、`probe-settings` +1（出厂值＝引擎默认）。

> **0.6.59 里程碑**：这一版治的是**「预算越紧，账本越先吃掉预算」**——先把注入按行拆开记账（真库 10 问、每条 top-3）：默认档每轮 8,880 字里 header 140 / 条目头行 2,776 / 正文 5,084 / 自述 860，正文占 57%，看着还行；可一旦用户把上限调到 300，总字数塌到 2,688，**头行 917 + 尾巴 720 = 记账占 66%，正文只剩 911**——用户调小上限是想让正文更精，结果先被 ids、时间戳、说明句占光。处方三刀（都只在上限生效时动手，默认档一个字不改）：**① 头行三档**（`INJECT_HEAD_LEAN_RATIO`）：每条头行先量出「它到底能占多少」——剩余预算的 1/3、下限 40 字；装不下就降档：先去掉绝对时间戳（`2026-11-25 01:29 [2 小时前]` → `[2 小时前]`，省 18–21 字），再装不下连 project 名也让位（只留 `[level] [id] [相对时间]`）——**id 与相对时间一定在**，否则拿不到全文、也算不出新近度。**② 尾巴双档**（`INJECT_BOOKKEEP_RATIO`）：整批尾巴原本是「压了几条 + 怎么取全文」的长句（约 100 字），当「长尾巴 + 固定开销」要吃掉上限四成以上时改用短文案（`inject.budgetTailShort`，约 45 字，同样的三件事只说一遍），新文案走 `lblSoft` 兜底——老用户覆盖过的 `labels.md` 里没有这个键也不会抛错，只是退回长文案。**③ 正文预览档**（`INJECT_BODY_PREVIEW_MIN`）：原来「本条的预算 < 60 字」就整条不列，可真库不少条目第一句就 40 多字、正好把要点说完；现在 36–59 字也列，只给这几十字的正文（`mode` 记 `clip`）——**列一条带正文的，胜过列零条**，逐条自述在这个档位一律不留（留了就没正文）。真库 10 问实测（同批问句、两方 A/B，A 为 0.6.58 引擎副本）：**默认档 8,867 字 / 召回 46.6% 与 0.6.58 逐位相同**（不越界改默认行为）；cap 300 2,688 → 2,643 字、**10.2% → 11.4%**，记账占比 **66% → 约 48%**（头行 917 → 546、尾巴 720 → 590）；cap 600 4,956 → 5,448 字、**18.2% → 21.6%**（预览档让「能列几条」从 12 条变 16 条）；cap 360 / 480 / 900 召回持平或略升（3,319 → 3,182 字、11.4% 同；14.8% 同；39.8% 同）。`probe-budget` 48 → **57**（新增 B14 头行降档但 id 与相对时间不许丢、宽预算绝对时间必须回来、尾巴换短文案仍 ≤ cap；B15 预览档三条边界）；顺带修两支**假绿**探针：`probe-injectlog` 的 I5.5 原本靠「cwd 恰好没有 `.dsh-meow`」才通过（仓库根就是活工作区，永远有日志），改成先 `mkdtempSync` 再 `chdir`；`probe-rhythm` 的 R8 骨架夹具 200 字在新预览档下已能列一条带正文，按新行为重标为 120 字。

> **0.6.58 里程碑**：这一版治的是**「预算空着一半，正文却在门外」**——0.6.56/0.6.57 让挤压器学会了按预算塞句子，可它只塞「整句装得下」的：真库 90 个关键句里有 **9 个是 148–275 字的长句**，比名次靠后那条的全部正文预算（144 字）还长，于是整句被跳过，那条只剩一句开场铺垫、剩下几十字预算白空着。处方两刀：**① 长句接续**（`INJECT_LONG_MIN`）：整句塞不进时不再丢，从**剩余预算**里咬一段（走 `clipChars`，切点回退到标点边界），本条的 `mode` 记 `clip`——字花在正题上，不花在铺垫上；**② 自述让位**：每条只剩 60–80 字时，一句 40 多字的「本条还有 N 字未展开」会把正文挤成 0，现在按「自述要吃掉的预算超过正文一半就不留它」判断，改由整批尾巴统一交代（尾巴本来就说清压了几条、怎么取全文）——让位可以，静默不行。真库 10 问实测（同一批问句、三方 A/B）：默认档 **8,871 → 8,880 字**（+9）、关键句召回 **47.2% → 49.4%**；cap 900 → 42.7%、600 → 18.0%、480 → 15.7%（**还省 15 字**）、300 → **10.1%（召回 ×3，且省 191 字）**；cap 240 三档仍是 0（结构性的：header 13 + boundary 33 + 尾巴约 90 + 头行 47 已超 240，最小可用上限约 300，已在文档写明）。另有一条否决记录：想把条目头行的绝对时间戳换成标题（省 20 字），实测真库 `title` 列 **全空**（1,083 条全空），零收益，整刀撤回。`probe-budget` 42 → **48**（B12 让位后尾巴必须在位、B13 长句咬断接上且不超上限）；`probe-rhythm` 的 R7 夹具按新行为重新标定额度 340 → 250（旧额度下「被挤掉的那条」已不存在，断言测不到东西）。

> **0.6.57 里程碑**：这一版治的是**「说好 240，吐出来 241；同一句话，占两份预算」**——0.6.56 把挤压器改成按预算贪心之后，台架（8 个对抗夹具 × 5 档上限 × 3 种单条上限）量到两个真 bug：①**上限差一个字**：`renderHitEntries` 记账时 `fixed = header.length + boundary.length + 4` 少算了拼装换行与每条正文后面的空块，cap 240 的单条 2,000 字无标点正文稳定吐出 **241**——用户按 240 调的旋钮就不是 240；②**同一句说两遍**：模板化长文（代码块、日志、清单）里整句重复，贪心选句按分数照样把 `const a = 1;` 塞进正文 4 次，字花了、信息没多。处方两刀：**① 记账算上拼装开销**（`fixed` +4 → +6、每条多扣一个块间空行），**② 压缩态按「去空白与标点后逐字相同」判重**（`sentKey` + `taken`，只做逐字判重、不做模糊合并——改写过的句子是另一句信息；满编 `full` 态一律原样，不动用户原文）。真库 10 问复量：每轮 **887 字 / 关键句召回 47.2%** 与 0.6.56 逐位相同（去重只在真有重复时省字），台架超上限 0 例、重复句 0 例；`probe-budget` 39 → **42**（新增 B10 五档上限 × 三种单条上限不许多吐一字、B11 重复句只出现一次且正题句仍留住）。

> **0.6.56 里程碑**：这一版治的是**「上限是给了，可同一条上限里能塞进去的正题句越来越少」**——0.6.41 把长条目压成「首句 + 与问句重合的句子」，而 `squeezeBody` 里是**固定 3 句**（首句 + `INJECT_SENT_KEEP`）：预算只够 88 字时，一条 80–120 字的铺垫首句独占预算、正题句全被挤掉；预算给到 424 字时又只留 3 句，剩下的一半预算白扔（`topic/0mwvg4hy` 774 字的条目在 424 预算下只出 ~250 字）；`clipChars` 还是纯硬切，切在 token 中间（`…lib/macro/prompt.js 新增 guideBudget(raw)→{value,…`）。真库读数（10 个问句、top-3、单条上限 240）：改造前每轮 **923 字**、关键句召回 **16/89 = 18.0%**、首句样板浪费 41 字。

> **0.6.55 里程碑**：这一版治的是**「每轮到底被灌了多少字，没有一个数说话」**——四个上限各管一段：`injectBodyMax`（0.6.41）管每条正文多长，`injectMaxChars`（0.6.45）管命中注入整块多长，`injectSessionBudget`（0.6.47）管一场会话累计多少，`neighborChars` 管邻域块多长。用户想「每轮最多 600 字」时**没有任何一个数对得上**：命中先花 350、邻域又另花 320，一轮 670 字，两个旋钮都没越界。改法是新增**一轮总账** `injectTurnMaxChars`（设置里叫「每轮注入总上限」，三语齐全，默认 **0＝不限**）：优先级写死「命中 / 重放先花、邻域只花剩下的」——先看这一轮已经花了多少，再决定邻域这块还能开多大；余额 `< NEIGHBOR_TURN_MIN_BLOCK`（140 字，约等于标题 + 行尾那条现成 `nebula_link` 指引的开销）就**整块不带**：半块比不带更贵，因为模型拿不到断线的抓手。

> **0.6.54 里程碑**：这一版修的是**「星图上连错的那几跳，除了每轮多塞一条噪声，没有别的出路」**——0.6.38 给了强度门槛（0.35）、0.6.43 给了词面闸（零重合的只留一条、行尾打「未沾词」）、0.6.44 又把 `nebula_link(action="mute")` 的现成命令写进注入块尾部；可这条链子只走到「告诉模型：你自己断」为止：**断不断是模型的事，断不了的（模型没动、或这一跳确实半相关）就每轮继续带**。同一跳可以连着二十轮被标「未沾词」，每轮都占一份上下文，而图上没有任何变化——用户看到的是「这插件一直带一条跟我不相干的东西，还不修」。这一版把它变成一条有头有尾的闭环：**连标 `neighborSuspectTurns`（默认 3）轮 → 先不带（图不动、账留着、尾注照给现成命令）→ 模型真 mute 就当场销账 → 三轮没再被标自动放回**。

> **0.6.53 里程碑**：这一版修的是**「同一份账里不止一场会话，面板只念最近那一场」**——0.6.52 的「本场会话」把最近一场（按最后一条带 `sid` 的账定）并起来算，可多窗口、多工作目录并发时别的场次也在花字，那些轮数与字数一处都看不见。改法是补一行**「其他场次」**：按时间新的在前、最多 3 场，每场给合计字数与命中 / 邻域轮数，多出来的写清「另有 N 场未列」；**零字的场次不进来**（整场都在挡下，没花钱，不许算成一场），只有一场会话时这一行根本不出现。读侧一条，`client.js` 不变，账本一个字节不写。探针 `probe-injectlog` 60 → **65**（新增 I11 五条：新的在前且逐项字数对得上、最近一场不重复出现、零字场次不列、超过 3 场说清还有几场、只有一场时不出这一行）。

> **0.6.52 里程碑**：这一版修的是**「只答得出这一轮花了多少，答不出这场聊下来花了多少」**——0.6.51 把命中注入与星图邻域配回同一轮，读数到「轮」为止；可一场会话几十轮，字数是一场一场攒起来的，面板没有一处能回答「这次聊下来上下文一共被塞了多少」。「一轮」与「会话」是两个口径：前者看闸门紧不紧，后者看这次对话值不值。改法是在一块新行里**按 `sid` 把同一场会话并起来**：命中注入的 `textLen` 求和、邻域的 `chars` 求和，各给轮数与字数，再给一行合计——**只算最近一场会话**（按最后一条带 `sid` 的账定），`sid` 为空的老账不进这一行（不写空括号会话），长 `sid` 截成前 8 位加省略号。探针 `probe-injectlog` 56 → **60**（新增 I10 四条：最近一场会话只带自己的数、同场命中与邻域并起来、长 sid 截短、空 sid 不写空括号）。

> **0.6.51 里程碑**：这一版修的是**「两段账分开念，谁都答不出这一轮到底花掉多少字」**——0.6.50 让面板同时念命中注入（`hit-chain`）与星图邻域（`neighbor-chain`），却把它们摆成两段、各算各的字数：用户看到的「注入 240 字」只是命中那一半，邻域在同一轮里又塞了 320 字，加起来 560 字的上下文开销在两段里谁都读不出来。改法是**配轮再合账**：按「同 sid + 两秒内、每条只用一次」把 `hit-chain` 与 `neighbor-chain` 配回同一轮（口径与 0.6.44 的 skip 配轮一致），只对**两边都有账**的轮求和，于是面板多一行「一轮合计：命中与邻域都有账的 N 轮里，一起花 X 字（平均 / 最多；其中邻域 Y 字，占 Z%）」，明细里那两行并成「注入 240 字 · 邻域 3 条 320 字（合计 560 字）」。**单边轮不硬凑**：只有命中、或只有邻域的轮不进合计；一行邻域账都没有时这一行根本不出现——旧日志照旧读，也不写「0 轮」。探针 `probe-injectlog` 51 → **56**（新增 I9 五条：合计读数逐位验算、明细并行、配不上的邻域行照旧单列、两种单边轮都不进、无邻域行时不出这一行）。

> **0.6.50 里程碑**：这一版治的是**「花掉的字有一半不在账上」**——0.6.46 给命中注入做了面板（`memory_admin(action="inject")`），可星图邻域这一层（`lib/macro/neighbor.js`）**从头到尾一行账都不写**：它每轮往上下文里追加一段（出厂最多 4 条、整块 420 字以内），面板只看得到 `hit-chain` / `hit-skip`，于是「这一轮注入了多少字」永远只报一半，另一半是黑箱。诊断时最能说明问题的是 `stats()`：`injected/skipped/deduped/offtopic/flagged` 全在内存里，**DSH 一重启就归零**——用户问「昨天邻域为什么老是不注入」，谁都答不出来。处方一条、落点三处：①`neighbor.js` 加 `appendNeighborLog(workspace, dir, kind, rest)`，与引擎同一个文件（`dream-debug.log`）、同一种行格式（`[ISO] <kind> pid= k=v`），每个出口都留一笔——成功写 `neighbor-chain sid= ids= chars= weak= offtopic= flagged= deduped= max= cap= minScore=`，没带写 `neighbor-skip reason=empty-msg|subagent|short|tool|empty|llm`（**六种原因分开记**，不许糊成一个 `failed`）；②融合层 `createNeighborInjector` 多接一个 `meowDir` 读口（`lib/index.js` 传的就是现成的 `meowDirReader`），workspace 与会话头同口径（`agent.session.header.cwd`）——**没有 workspace 就一个字节都不写**，探针与单测不会在你的库里留账；③`injectledger.js` 认这两种新行，面板单出一段「邻域注入：N 轮里 M 轮带进上下文（合计 X 字 / 平均 / 中位 / 最多 · 共 N 条）」，下面按原因列「没带的原因」，再把四个读数各占一行——**跨层去重跳过的条数、未沾词砍掉的条数、强度不够没带的条数、打标记的条数**；明细里邻域行与命中行并排（「邻域 3 条 · 812 字 · 未沾词 1 · 去重 2 · 打标 1」/「邻域没带：问句太短」），抬头补「· 邻域 N 轮」。两段**分开算、不相加**：命中那边是「注入了多少字」，邻域这边是「带了几条、砍了几条」，同一条记忆可能两层都带（跨层去重就是邻域让路的证据）。读数：夹具四轮（2 轮带进 / 2 轮没带）读出「合计 1,213 字 / 平均 607 / 中位 812 / 共 5 条」，跨层去重 2 条、未沾词 1 条、强度不够 1 条、打标 1 条，与手算一致。探针 `probe-neighbor` 51 → **58 条**（N12 七条：没 cwd 不写账、成功行形状、`reason=empty` / `short` / `tool` / `llm` 各记各的、`max=2 cap=300` 跟着配置走、面板念得出）、`probe-injectlog` 45 → **51 条**（I8 六条：邻域段、出口名、四个读数、明细并排、抬头轮数、**没有邻域行时不出空段**），规模 **61 支 / 4,314 条可执行断言**。回退性：不传 workspace 时一行不写（N12 第一条钉住），面板对旧日志（没有 `neighbor-` 行）输出逐字不变（I8.6 钉住），邻域注入的内容一个字节都没动——**这一版只加读口，不改行为**。**踩坑留三条**：①「不写账」不等于「没有读数」——`stats()` 是内存态，重启归零，要答「昨天为什么没注入」只能靠日志；②引擎那套 `appendDreamLog` 没有导出，邻域这边必须自己写（同文件、同格式、失败静默），否则就得为了写一行账去改引擎的内部签名；③`node -e` 里写 `${block.skipped}` 会被 PowerShell 先吃掉变量展开——第一版「替换成功」其实把 ``` 换成了空串，探针报 `deduped=undefined` 才露馅（脚本一律写 `.mjs` 文件再跑）。

> **0.6.49 里程碑**：这一版治的是**「同一个会话里，给过的条目就永远不再给」**——`hitQuery` 的过滤条件是 `r.source_session !== sessionId && !seenState.injected.includes(r.id)`：注入过的条目进了 `seen.injected` 就**永久拉黑**，只要会话不断，它再也不会回到候选里。45 问同一会话连跑（k=2、`injectFloor: 0`、`injectBodyMax: 240`）实测：**78 条 / 22,247 字**，其中 **5 轮整轮空、2 轮只给 1 条**——不是库里没有相关条目，是它们都被自己挡掉了。处方一条、落点八处：`injectReinjectTurns`（默认 **12**，`0` = 旧的永久拉黑）把「拉黑」换成「隔 N 轮放回」——`seen` 账本新增 `injectRound`（整轮次）与 `injectSeenAt`（`{id: 轮次}`），每轮开头先按 `round - at <= N` 分拣 `seen.injected`：过期的放回候选、计入 `released`，命中后重新盖章；缺章的老账按当前轮次补章、照旧挡下（升级不会把整批老条目一次放回来）。读数：窗口 12 → **84 条 / 22,989 字（+3.3%）**、整轮空 **5 → 3 轮**、只给 1 条 **2 → 0 轮**；窗口 20 近似（84 / 22,885）、窗口 8 = 82 / 22,140、窗口 4 = 78 / 21,570、`0` = 78 / 22,247。为什么宁可多给：旧条目本来就还在上下文里，多给一遍只多花字；不给是直接丢能力——12 轮约一个话题的来回长度，过了它还被问到，说明这条该重新出场。**放回是账本级的，不是打分级的**：一行不碰打分，`injectFloor` / `injectRepeatSim` / 会话预算三道闸照旧在它后面生效。账本面板同步露出：`hit-chain` 行加 `released=` 与 `reinject=`，`memory_admin(action="inject")` 新增「老条目放回：N 条（隔 N 轮没再给过的条目重新进候选；0 = 永不放回）」一行与明细里的「放回 N」「窗口 N 轮」，闸门口径写「重放 12 轮」。新探针 `probe-rhythm` R9 八条 + `probe-injectlog` I7 四条，规模 **61 支 / 4,301 条可执行断言**。**踩坑留三条**：①先量再动手——第一版做的是反方向的「会话内 N 轮内不重复」（能省 16.8% 字），跑仿真才发现真管线**早就永久去重**，那 34.4% 重复只是绕过过滤直接调渲染的假象；②`injectReinjectTurns: 0` 必须**逐位回 0.6.48**（永久拉黑 + `released=0`），这是回退性的唯一判据；③探针不能去日志里找 `reinject=`——那些行只在 pre-step 写，直接调 `buildHitInjection` 一条都不会产生。

> **0.6.48 里程碑**：这一版治的是**「单条正文预算平均分给每一条」**——`injectBodyMax`（0.6.41 起，默认 240）是个「每条一个值」的死数：榜首与第三名都在同一处被切，于是第二名永远在跟第一名抢同一份字数。gold 池 45 问实测（k=2、`injectFloor: 0`、`injectSessionBudget: 0`）：默认 **556 字/问、正解句覆盖 65.3%**；上限放到 480 到 **82.2%**、不限 **88.9%**——差的 23.6 点不是检索不够准是谁该多说话的问题。更难看的是**支配关系**：现状 `240/240` = **605 字 / 65.3%** 被 `320/120` = **561 字 / 67.2%** 严格支配（更少字、更高覆盖）；而用户把单条上限往下调只会更糟——`120` 时覆盖掉到 **14.3%**（每问 488 字），因为 120 字连「首句 + 正解句」都装不下，全被压成只剩首句。处方一刀、落点三处：①**两个常量** `INJECT_BODY_TOP_RATIO = 2` / `INJECT_BODY_TAIL_RATIO = 0.6` 与 `rankBodyMax(base, i)`——第一名 `base × 2`、其余 `max(INJECT_BODY_MIN, floor(base × 0.6))`、`base ≤ 0` 一律 0（`0` 仍是「整条」，逐位不变）；②**两条路径都得改**：预算路径 `per = Math.min(per, rankBodyMax(bodyMax, i))`、非预算路径（`injectSessionBudget: 0`，即出厂默认）`per = bodyMax > 0 ? rankBodyMax(bodyMax, i) : 0`；③**顺手修一个错账**：`if (willCut && per > INJECT_BODY_MIN + INJECT_BODY_NOTE_MAX) per -= INJECT_BODY_NOTE_MAX` 在 `per ≤ 116` 时不给「折叠了多少字」那行留位，实际渲染最多比声明上限多 **56 字**，改成 `if (willCut) per = Math.max(INJECT_BODY_MIN, per - INJECT_BODY_NOTE_MAX)`。**比例是扫出来的，不是拍的**：`1/1`、`1.5/0.75`、`1.75/0.6`、`2/0.5`、`2/0.6`、`2.5/0.5`、`1.5/1` 七组各跑 45 问（总字数 / 覆盖 / 被压成首句的条目数），`2/0.6` 是「字数比现状还略少、覆盖 +7.6 点、首句条目 22 → 41」的那一格（24,606 字 / 72.9%）；另试过 squeezeBody 两个变体（性价比贪心、句子保留 2 → 4），240 档只到 67.1% / 65.6%，**收益远小于名次分配，未采纳**。**读数**（改后重扫）：默认 240 → **547 字/问（−1.7%）、覆盖 65.3% → 72.9%**；80 → 451 字/30.9%（旧 7.6%）；120 → 488 字/60.0%（旧 14.3%）；180 → 517/68.9%；320 → 586/78.8%；480 → 663/86.5%；720 → 702/88.1%；不限 782/88.9%。**面板跟着改名**：`injectBodyMax` 从「单条正文上限」改成「单条正文基准上限」，三语 hint 写清「最贴问的那条给两倍基准、其余各给六成」（`tools/patch-settings-fields.mjs` 是构建期真源、`lib/client.js` 是产物，两处一起改，不然下次构建就回退）。**判据**：`tools/probe-budget.mjs` 34 → **39 条**（B0 常量与函数在位；B1b 四条：第一条 170 字 < 480 整条全留 / 第二条正文 ≤ 144 且正题句仍在 / `bodyCut === 2`；B4/B5 的「被压」判据从 `squeeze|clip` 改成 `mode !== 'full'`——尾巴只剩首句也属于被压），`tools/probe-digest.mjs` 36/36（夹具 472 字顶不穿新份额 → `repeat(6)` 改 `repeat(10)`，D2 的 240 改 480），`tools/probe-client-ui.mjs` 19 → **20 条**（新增「面板说明写清按名次分配」）；规模 **61 支 / 4,289 条可执行断言**。**回退性**：`injectBodyMax: 0` 时逐位等于 0.6.47；想把分配退回平均，把两个比例都设成 1 即逐位回旧行为。**踩坑三条**：①两处 `per` 只改一处 → 曲线纹丝不动（出厂默认走的是非预算那支，第一次就这么白测一轮）；②探针靠「240 压 472 字」写死，份额变 480 后顶不穿 → 夹具要加长、断言数字要跟着改；③两个变体副本 `__v48a.mjs` / `__v48b.mjs` 忘删，doctor 立刻报「账本 44 文件 ≠ 实际 46 文件 / +1.36 MB」——`.gitignore:12` 的 `_*.mjs` 把它们藏起来了，`git status` 看不见。

> **0.6.47 里程碑**：这一版治的是**「闸只判进门，不判出门」**——`injectSessionBudget` 的检查发生在注入之前（`spent >= budget` 才整轮不注），可**没检查这一轮要注多少**：剩 100 字额度的那个回合照样把整条 1,000+ 字的注入灌进去，`injectMaxChars` 默认 0（不限）时更是一点边都没有——「已花/上限」于是只是事后读数，用户调的旋钮形同摆设。同一处还有三个同族的沉默：①预算把后面几条挤掉时，旧写法照样把它们写进 `seen`、照样 `bumpHit`，被挤掉的条目下一轮再也不出现，`hit_count` 却当它被用过；②单次上限小到只剩骨架时会注入「标题 + 一句边界句」，一条 id 都不记，下一轮同一批再算一遍（每轮白烧一次上下文）；③同话题闸挡下后 `lastQueryTerms` / `lastTopScore` 一个字都不写，下一轮仍拿「上一次成功注入那轮」的旧账来比，门槛永远够不着 → 话题不断就永远挡，整个会话从此静默。处方四刀：**出门那道闸**（本轮剩余额度 `budget - spent` 就是本轮硬上限，夹过之后连一条像样的正文都排不下就整轮不注入，日志 `reason=budget remain=…`）、**只标真渲染出来的那几条**（`shown = kept.slice(0, rendered.modes.length)`，`markInjected` / `bumpHit` 都只对 `shown` 生效）、**骨架不注入**（`modes.length === 0 && kept.length > 0` → 整轮 `null`，日志带 `cap=`）、**挡下也让账本前进**（repeat 出口写回本轮词面与「本轮最好的候选」，门槛跟着候选水平走）。顺带修两处错账：注入账面板把「同一轮的两行」（`hit-skip` 说原因 + `hit-chain` 说结果）各算一轮 → 按 `sid` + 两秒内配对，`gated` / `repeated` 也从挡下那行一起加（全被挡下的会话里才看得见闸在挡东西）；星图邻域注入遇到第一条装不下的长行就 `break` → `continue`（`neighborChars` 调到 120 时旧写法整块邻域不注入，静默且下一轮一样）。**读数**：`tools/probe-rhythm.mjs` 34 → **48 条**（R7 七条：宽额度逐位不变 / 340 字额度只注 242 字 / 被挤掉的不标已注入且下轮还能回来 / 两条上限取更小；R8 六条：挡下写回词面与基准 / 骨架不注入且日志带 cap），`tools/probe-injectlog.mjs` 39 → **41 条**（同一轮的两行只算一轮、全挡会话里挡下条数不为 0）；规模 **61 支 / 4,283 条可执行断言**。**回退性**：四刀都在 `buildHitInjection` 出口处，`injectSessionBudget: 0`（出厂值）加 `injectMaxChars: 0` 时逐位等于 0.6.46（R7「额度宽裕时逐位不变」钉住）；面板两处只是读数；邻域那处是 `break`→`continue`。**踩坑两条**：①夹具里带 `injectBodyMax: 240` 时正文早被压到 ≤240，怎么调额度都「顶不穿」——要验出门闸必须把 `injectBodyMax` 也设 0，让正文真长（2,179 字）才显出差额；②「被挤掉的条目下一轮能回来」这条断言会被**同话题闸**先挡住，复现时必须 `injectRepeatSim: 0`。

> **0.6.46 里程碑**：这一版修的是**「账在写、没人读」**——三道闸从 0.6.40 起就在往 `.dsh-meow/dream-debug.log` 写账（`hit-chain` 记 `floor=`/`gated=`，0.6.44 又加了 `hit-skip` 四类出口），可 `memory_admin` 十个面里没有一处读它：想知道「这几小时注入了多少字、被哪条闸挡了几次、该调 floor 还是 bodyMax」只能自己 `Select-String` 几千行，而写法本身不查代码猜不出（`spent=268/∞` 用 `Number()` 变 NaN、`hit=null` 与缺键是两件事、老行连 `floor` 都没有）。新增 **`memory_admin(action="inject")`**：面板只**念**日志行、不自己算——闸门五个读数取 config（缺省回 `DEFAULTS`、脏值不打 NaN）、出口统计（注入轮数 + `empty`/`floor`/`budget`/`repeat`，未知 reason 原样列）、字数合计/平均/中位/最省/最多、`gated`/`bodyCut`/`repeated` 汇总、旧格式行数并明说「挡下只统计新格式」、最近 N 轮明细（新的在前）、日志路径与体积，三种空态分开说（还没注入账 / 一行账都没有 / `limit=0` 只关明细）。**读数**（真库 66 行账，运行中的 DSH 仍是 0.6.43 前的模块）：**50 轮注入 / 0 轮挡下 / 16 轮没命中**，合计 **4,189 字**、平均 84、中位 **25**、最省 4、最多 **1,336**——顺带证实了「重启前新模块没跑起来」（66 行全是旧格式）。**判据**：新探针 `tools/probe-injectlog.mjs` **39 条**（装配面 / 解析 / 面板可验算 / config 与脏值 / 真调 `createAdmin` / 只读字节不变）；连带 `verify` 三处「九个面板」→ 十个、`probe-fusion` K2/L1/AY2/AY3/AY5 跟表走、`probe-host` D3 schema 体积 13,567 → **13,590 B**、`probe-words` 注入字符 1,235 → **1,250**；`PANEL_SUMMARY` 从 221 压回 **199/200 字**（压 `inject`/`dream`/`links` 三个 hint，`hygiene` 九类一个字没动——那九类被另一条断言当类目清单数着）。规模 **61 支 / 4,267 条可执行断言**。**回退性**：删 `ACTIONS.inject` 一行即回 0.6.45；面板纯只读，不改引擎行为、不写任何文件。**踩坑两条**：①`spent=268/∞` 不是数字——`Number()` 直接吃它得 NaN，取 `split('/')[0]`，`/` 后半是上限（`∞` 或 `800`）；②摘要长度是会被自己踩的尺——`PANEL_SUMMARY` 由表生成，加一行面板就 193 → 221 判红，正确修法是压 hint 文案而不是放宽 200 的尺。

> **0.6.45 里程碑**：这一版不新加旋钮，做的是**把两个已有默认值重新标定、把一个没人管的文件收进纪律**。①**闸门复标 0.45 → 0.35**：0.6.40 定 0.45 时只证明过「自命中 99.9% 保住、12 条杂问句最高 0.42」，**从没验过它会不会切掉正确答案**；这次三池交叉——真库 824 条（16 条记忆问句 + 16 条操作问句）上 0.35 / 0.40 / 0.45 读数**逐位相同**（记忆句 7/16 轮、1,478 字；操作句 5/16 轮、965 字，**省的一分没少**），0.30 才反弹到记忆 9/16、操作 7/16（0.20 同档）→ **0.30 是拐点**；gold 池（146 条 / 69 问）上 0.45 是 55.1%（45/69、13,800 字）、0.35 是 **58.0%（48/69、15,774 字）**——正确答案里有 2 条正好落在 0.4–0.45 这条带里，**0.45 在切它们**。所以默认降到 0.35：真库上不多花一分，召回 +2.9 点。②**`hitTopK` 重标后保持 2**：k=1 能省 33.8% 字，但 gold 召回掉 4.4 点（3 题，集中在 anchor 组）——**「省不能削能力」这条线不越**。③**`dream-debug.log` 轮转**：`sweepHomeLogs` 只管 home 目录那几个日志，项目目录这个每轮写 1–2 行（pre-step / hit-chain，0.6.44 又多了四种 `hit-skip` 出口）却没人管；新增 `DREAM_LOG_ROTATE_BYTES = 2MB` 与 `appendDreamLog()`，写前量体积、超阈 rename 成 `.old`（**先删上一代**——Windows 上 rename 到已存在目标会抛，第一版就是这么静默失败的），散在 9 处的写入口统一收敛（`logHitSkip` / `dreamLog` / 7 处裸 `appendFileSync2`）。**读数**：`tools/probe-rhythm.mjs` 27 → **34 条**（新增 R6 七条：阈值唯一、无裸写、9 处调用、真造 2MB 触发 `.old`、新文件 <4KB、第二代覆盖不攒 `.old.1`、轮转不影响判定）；`tools/probe-floor.mjs` 30 条按 0.35 改写（夹具 `gate0002` ≈0.089，线下照样被挡）；规模 **60 支 / 4,228 条可执行断言**。**回退性**：`injectFloor` 填回 0.45 即回 0.6.44 阈值（只影响 0.35–0.45 那一带），`dream-debug.log.old` 直接删、无副作用。**踩坑留三条**：①**Windows 的 rename 不覆盖目标**——第二次轮转抛错被外层 catch 吞掉、文件继续长，是 R6 的「第二代」断言抓出来的；②**下调闸门不能只看省字**——真库两档逐位相同会误判成「改不改一样」，是 gold 召回说明 0.45 在切正确答案，**两个池一起看才知道往哪走**；③**日志写入点必须收敛**，9 处漏一处轮转就是假的，断言数调用次数 + 禁裸写正则才可靠。

> **0.6.44 里程碑**：这一版治的是**「每轮都在灌记忆」**。先量再动手：`injectMaxChars` 出厂 0（不限）并不是主因——单轮命中注入平均约 338 字、邻域约 235 字，合起来约 600 字/轮，**难受的是频率不是体积**；先试过的「弱档只给索引（head-only）」在真库 16 问上 T=0.7 才省 8.9%、T≤0.65 只有 4.4%，**判死不降级**。处方两道闸：①**会话累计预算** `injectSessionBudget`（默认 **0 = 不限**，用户自己在面板里给额度）——按会话账本累计 `spent` 判断，超了这一轮整轮不注；②**同话题抑制** `injectRepeatSim`（默认 **0.25**）——`injectTermsOf` 抠出上轮问句的词表存在 `lastQueryTerms`，与本轮算 Jaccard，过了阈值说明只是追问、上一轮刚注过就不再注。四条 null 出口（`budget` / `empty` / `floor` / `repeat`）统一走新加的 `logHitSkip()` 往 `dream-debug.log` 记一行——**省掉了什么必须看得见**。第三件是**让邻域纠错真的会被执行**：0.6.43 的尾注要模型先 `nebula_link(action="path")` 看路径再 `mute`，等于自己从 `why` 里拼两个 id、走两步，实际几乎不会被调用；改成**一步式**——词面闸配额放行的那种行尾打 `· 未沾词`，尾注直接给现成的 `nebula_link(action="mute", a="<它 why 里的来源 id>", b="<行首那 8 位>")`，写明「不用先 path、不用问用户（断的是错边，不是记忆）」；`neighborSourceIdOf(why)` 用 `/[（(]([0-9a-z]{8,12})[)）]/i` 把上游短 id 抠出来，`action="path"` 从尾注彻底消失。第四件是**账本治理**：0.6.43 给 `neighbor-seen` 加了落盘，账本从此只增不删——`NEIGHBOR_SEEN_MAX_IDS = 400` 写盘前裁剪，`pruneNeighborSeen({ maxAgeDays: 30, maxFiles: 200 })` 在注入器首个 `decide` 跑一次（按 mtime 先删超龄、再按数量留最新），任何失败只回在返回值里、不抛。**标定（真库 824 条，不吹）**：16 条独立问句不限预算 8/16 轮 4,753 字 → 4000 档 7 轮 4,150（**−12.7%**）、3000 档 6 轮 3,552（−25.3%）、2000 档 4 轮 2,250（−52.7%）、1200 档 3 轮 1,661（−65%），**预算就是额度，给曲线不给结论**；8 轮真实同话题追问基线 4/8 轮 2,081 字 → 同话题 0.25 下 3/8 轮 1,607 字（**省 474 字 = 22.8%**，少的是第 3 问，日志 `hit-skip reason=repeat repeated=2 sim=0.25 prevTop=3.38`），同一个开关下 16 条独立问句**一条没少**（4,753 字不变）→ **不误伤**。阈值不是拍脑袋定的：10 组真实同话题追问的 Jaccard = 0.091 / 0.200 / 0.250 / 0.273×3 / 0.286 / 0.300 / 0.455 / 0.588 / 0.600，10 组完全不同话题**全部 0.000**（交集为空）；0.25 → 同话题命中 7/10、异话题误报 0/10，0.4 → 3/10，0.6 → 1/10。**回退性**：`injectSessionBudget` 留 0、`injectRepeatSim` 留 0 即逐位回 0.6.43；删掉 `neighbor-seen/` 目录退回纯内存态。**读数**：`tools/probe-neighbor.mjs` 38 → **51 条**（新增 N10 四条纠错闭环、N11 六条账本治理），新建 `tools/probe-rhythm.mjs` **27 条**（常量出厂值 / 默认不生效含 0.6.43 老会话兼容 / 预算 / 同话题五条 / 记账 / 配置面与面板），`tools/probe-settings.mjs` 27 → **30 条**（八旋钮、文案键 13 → 17）。规模 **60 支 / 4,221 条可执行断言**。**踩坑留三条**：①**阈值不能凭感觉**——原默认 0.6 连最典型的同话题追问（「强度下限怎么调」→「调高会怎样」，Jaccard **0.588**）都判不出来，等于出厂即失效；组合判据（交集 ≥3 且 Jaccard ≥0.3）实测只有 4/10，比纯 Jaccard 更差，老实用 0.25。②**「关闸对照」必须换独立会话 id**——同一个 sid 跑完第一轮就写了 seen，第二轮本来就没候选，断言会假绿。③**探针别钉死整段常量文本**——`probe-floor` 的 F1 把 `DEFAULT_OPTS` 整行抄进断言，`buildHitInjection` 一加键就红，改成只校准关键形状与默认值来源。

> **0.6.43 里程碑**：这一版治的是**「邻域记忆有的时候根本无关」**——星图邻域注入器（`lib/macro/neighbor.js`）有三个洞：①`seen` 只是内存里的 `Map<会话, Set>`，宿主一重启、或者续接同一会话，账本就没了，同一批邻居再灌一遍；②它只记「我自己带过谁」，不看 meow 命中注入**这一轮**已经带了谁，同一条记忆一次对话里出现两次；③强度闸（0.35）是唯一判据，强度够但**词面完全不沾**的条目照带，模型分不清哪条该 `mute`、哪条只是被图连上来了。处方三刀：①**账本落盘**——`neighborSeenPath(sessionId)` 落到 `$DSH_HOME/macro-memory/neighbor-seen/<会话>.json`（会话 id 里的冒号/斜杠一律换成 `_`、截 96 字符，否则 Windows 上根本写不进文件名），读不动（文件不在 / 坏 JSON / 没权限）一律当空账，写失败只记一行日志、下一轮重试，**永远不挡这一轮**；②**跨层去重**——`injectedIdsOf(messages)` 从最近 `400` 条消息里认出「记忆注入」（`macro-memory:neighbor` / `plugin:macro-memory` / 老写法的 `macro-memory`、`meow-memory`），用 `[8–9 位 id + 可选长尾]` 把 id 抠出来，`sameId` 按 8 位前缀认同一（星图给 8 位、命中注入给完整 id），并进 `skip`；**不 import meow 的私有账本文件**——那是跨插件绑内部实现，升级即碎，而「这一段历史消息里出现过」本身就是更直接的事实，顺带补上了「重启后续接会话」这一半；③**词面闸**——`neighborTokens`（汉字取二元组、拉丁取整词；单字恒真所以不收、分词器太重所以不用），`neighborBlockOf(…, { query })` 对零重合的邻居按 `NEIGHBOR_OFFTOPIC_KEEP = 1` 的配额管（一轮最多留 1 条），超配额记 `offtopic` 跳过；**强度 ≥ `NEIGHBOR_OFFTOPIC_SCORE = 0.5` 的一律免检照带**——词面零重合不等于无关（换说法、跨语言、摘要被截断都会让二元组完全不沾），图上 0.8 的邻居仍可能是这一轮最该看的那条。**标定（真图，不吹）**：3,561 节点 / 16 条真实问句——词面闸开闸前后都是 **36 条 / 3,770 字**（零重合的 4 条全部 ≥0.5 走了免检，`offtopic` 0），**这一刀是护栏，不是省 token 的主项**；跨层同轮重叠 **0 条**（命中注入 18 条 / 邻域 36 条），价值在「不会发生」，不在「省了多少」；强度门槛曲线（`neighborMax = 4`）0.35 → 36 条 / 2,792 字 / 12 轮、0.45 → 28 / 2,104 / 11 轮、0.50 → 23 / 1,721 / 10 轮、0.60 → 15 / 1,119 / 6 轮，**默认值不动**（0.4 那档砍掉的 8 条里含「备份目录 0.351」「npm 发布 0.376」这类真相关），要省的用户在 0.6.42 的面板里推「邻居强度下限」即可。**回退性**：不给 `query` 调 `neighborBlockOf` 与 0.6.42 逐字相同；删掉 `neighbor-seen/` 目录就退回纯内存态。**读数**：`tools/probe-neighbor.mjs` 26 → **38 条**（新增 N9 十二项：词面指纹、强度免检、配额、长 id 抠取、普通消息不算已注入、账本路径、落盘、重启全挡、部分记账、坏账本不挡路）。规模 **59 支 / 4,176 条可执行断言**。**踩坑留三条**：①**词面闸必须排在强度闸之后**，否则配额先被 0.2 的弱邻居吃掉，真相关的条目反而进不来；②旧断言「门槛调到 0 → 弱邻居又进块」在新闸下**不可能成立**，得改成验「强度闸放开后由词面闸接管」，同时保留「不给 `query` 时仍 5 条全带」的阴性对照——否则只是把断言改绿；③**账本落盘会污染探针**：`verify.mjs` 的 GV 段用固定 sid `gv-sess`，第二次跑时账本里已经有那条 id、注入被挡住，断言必红；`probe-neighbor` 每跑一次留一个 `n-0.xxx.json` 在主人真库里——修法是探针一律把 `DSH_HOME` 指到临时目录（`mkdtempSync`）并在结束删掉，`probe-fusion` 里测装配路径的几条也要换成独立会话 id。

> **0.6.42 里程碑**：这一版治的是**「六个旋钮只活在配置文件里」**——`injectFloor`（0.6.39）、`injectBodyMax`（0.6.41）、`neighborInject`/`neighborMax`/`neighborChars`/`neighborMinScore`（0.2.145 起、0.6.38 加了门槛）这六个数决定「每轮灌多少记忆」，可设置面板里**一个都调不到**：面板的 inject 组只有 `hitTopK` / `titleMax` / `injectMaxChars` 三项，星图邻域压根没有分组。用户想省 token 只能去翻 `config.json`，而绝大多数人不知道有这回事。病根不是漏写——六个数分三批加进来，每一批都补齐了引擎、`CONFIG_DEFAULTS`、zod schema、`resolveConfig` 和探针，**没有一批回头看一眼面板**；而面板代码是 `vendor/meow-memory/lib/client.js`（上游产物，`vendor/VENDOR.json` 记哈希、升级会整份覆盖），手改既不进 diff 也留不住。处方一条、落点四处：**构建期补丁** `tools/patch-settings-fields.mjs`（由 `build.mjs` 在拼 `lib/client.js` 时调用，锚点对不上就抛错，不静默跳过）。①**三语 13 条文案**（六个字段各 label/hint + 一个分组名「星图邻域」，en/zh/pt-br），zh 侧按仓里既有口径转成 `\uXXXX`；②**六个出厂值**写进面板的 `CONFIG_DEFAULTS`（`injectFloor: 0.45`、`injectBodyMax: 240`、`neighborInject: true`、`neighborMax: 4`、`neighborChars: 420`、`neighborMinScore: 0.35`），数值不是手抄的——`probe-settings` 逐条比对它们等于引擎 `CONFIG_DEFAULTS` 与 `NEIGHBOR_DEFAULT_*` 常量，任何一处漂移都红；③**两个字段 + 一个新组**：`injectFloor`/`injectBodyMax` 追加进 inject 组，四个邻居键单独成组、插在「反思」组之前，六个都**不带 `sub:`**（带 `sub` 是写进嵌套段，融合层读不到）；④**`UI_KEYS` 补齐**，面板不会因为缺键把文案渲染成原始 key。**顺手挖出一个真 bug**：`lib/index.js` 的 `resolveConfig` 把「旧嵌套 `macro:` 段」放在根键之后写入，于是**嵌套段反过来盖住根键**——跟函数注释（「macro: 段铺底，根上四个键覆盖」）和 meow 段（legacy 铺底、根键覆盖）都相反。后果是面板（写根键）改的旋钮被 profile 里一份遗留嵌套配置静默顶掉，用户看到的是「设置不生效」。修法＝交换两句顺序，`probe-settings` S6 用两条对照钉住（只有 `macro:{neighborMax:3}` → 3；`macro:{neighborMax:3}` + 根键 `neighborMax:1` → 1）。**读数**：新探针 `tools/probe-settings.mjs` **27 条**（S0 产物与 vendored 源未被手改 · S1 字段形状/分组/不带 `sub` · S2 出厂值逐个相等 · S3 三语齐全且 zh 没被双转义 · S4 `UI_KEYS` · S5 融合层五处接线 · S6 `resolveConfig` 根键优先）；`tools/probe-client-ui.mjs` 从「文本结构断言」升级成**真渲染**（19 条）：react stub 补 `useSyncExternalStore`、`slots.register` 记下组件与 `inject`、造 `scopeStub` 让 `MemorySettingsSection` 真跑一遍、`collectText()` 遍历元素树收文本，六个中文标签与组名「星图邻域」逐条出现——**文本断言抓不到语法错误，真渲染能**。**回退性**：面板不写这六个键时 `resolveConfig` 落的就是默认值，与 0.6.41 逐位相同；「恢复默认」写回的是 `factoryDefaultOf(spec)`，也就是引擎默认，不存在「重置后反而变了」。规模 **59 支 / 4,166 条可执行断言**。**踩坑留三条**：①新组只锚 `title: "settings.group.reflect",` 那一行，会把它插进**旧对象体内部**，产出语法错误 bundle（`SyntaxError: Unexpected token '{'`）——锚点必须带上前面那行 `{`，而 `check-client-bundle` 只做文本断言、不执行代码，抓不到；②zh 文案先转 `\uXXXX` 再过 `JSON.stringify` 会变成 `\\u661F`（六个字面字符），界面直接显示乱码，得手拼；③`probe-tools` 的 importer 扫描原来只读 `tools/*.mjs` 与 `verify.mjs`，**不含根目录 `build.mjs`**，于是构建期补丁脚本被判「未归类」——补扫描 `build.mjs` 与 `from './tools/…'` 两种写法。

> **0.6.41 里程碑**：这一版治的是**「一条长记忆，每轮整条灌进来」**——0.6.38 给了 `injectMaxChars`（整次注入的总字数），但它默认 **0 = 不限**，而绝大多数人不会去设它；真要设，第一个被砍的往往是同一次注入里的其它条目。真正每轮都在付钱的是**单条正文的长度**：真库 824 条 active 的正文长度 p50 **248 字** / p75 382 / p90 595 / p95 806 / p99 1,262 / **max 2,576**（topic p50 596、project p50 566、fact 401、lesson 223——越「总结性」的条目越长，而它们恰恰最常被命中）。`hitTopK` 默认 2，于是典型一轮就是「600 字的 topic + 400 字的 fact」整段进上下文，其中与当前问句相关的往往只有一两句。处方一条、落点五处：**单条正文上限 `injectBodyMax`**（默认 **240**、`0` = 不限、老行为逐位不变）。①**240 不是新拍的数**：它就是 0.6.38 预算路里的 `INJECT_BODY_CAP`，这一版把它抬成独立的一层闸——总预算管「整次注入多少字」，单条上限管「任何一条自己多少字」，两者取小（`per = Math.min(per, bodyMax)`）；②**超上限的条目压成「首句 + 与问句重合的句子 + 硬信息句」**，条目头（id / 项目 / level / 时间）一条不丢，正文后紧跟一行 `memory_read("<id>")` 指路（`inject.bodyNote`，中英葡三份标签），压了几条记在回执 `budget.bodyCut` 与 `hit-chain … body=240 bodyCut=1` 里；③**中文终于能按句选了**——0.6.38 的 `injectTermsOf` 用 `/[\u4e00-\u9fa5A-Za-z0-9_]{2,}/g` 把「宏记忆的星图是怎么连起来的」整串当**一个词**，`sentScoreOf` 又用 `sent.includes(w)` 比对，中文句级打分**恒为 0**，压缩永远退化成 `mode='head'`（只留首句）。这一版把汉字串按 **2-gram** 展开（`han.slice(i, i + 2)`，跳过「怎么 / 什么 / 如何」一类疑问虚词二元组），一句「星图邻域默认几条」能在正文中段把「邻域默认最多 4 条、合计 420 字」捞出来；④**硬信息句保底**：带数字 / 版本号 / 路径 / 反引号的句子有固定加权（`INJECT_HARD_RE` + `INJECT_HARD_BONUS`），问句一个词都不沾时也留一句带「240」「`injectBodyMax: 0`」的边界句——**压缩不许把可执行的信息压掉**；⑤**坏值两种待遇**：非数字（`NaN` / 字符串 / `null`）回默认 240，数字但为负夹成 0（= 显式不限）。这条兜底在 `renderHitEntries` 里**再做一遍**：`resolveConfig` 只管设置文件那条路，直接调 `buildHitInjection` 的调用方（插件内部补注入、探针、第三方脚本）不经过它——第一版只改 `resolveConfig`，负数被原样交给 `squeezeBody`，`contentLen > -1` 恒真，得到「正文空、只剩一行指路」的条目，比整条灌进来更坏。**读数**（真库 824 条 / `E:\Temp\cmp\sweep41.mjs`，A 组 9 条记忆相关问句、B 组 13 条操作问句，闸门关掉只量单条上限）：单条上限 **0（不限）** → A **7,337 字** / B **8,272 字**（0 条被压）；200 → 5,121 / 5,721（12 条）；**240（默认）→ 5,485 / 5,926（省 25.2% / 28.3%，12 条）**；260 → 5,694 / 6,217（9 条）；320 → 6,174 / 6,520（5 条）；400 → 6,473 / 7,082（3 条）。240 落在「压得动」与「留得住」的交界：再往下（200）省字更多但开始伤长条目的第二句，再往上（320）一半条目又退回整条。单条样例：`probe-digest` 的 471 字长条目整条 570 字 → 默认 **249 字（省 56.3%）**，留下的正是首句题眼 + 与问句重合的那句 + 带 `injectBodyMax: 0` 的边界句 + 指路行；1,564 字的长 fact 在 320 档下压到 840 字。**回退性与代价**：`injectBodyMax: 0` 时输出与 `renderHitEntries(entries, {injectMaxChars: 0, injectBodyMax: 0}, q)` **逐字相同**（570 vs 570），一条指路行都不加；`probe-budget` 34/34、`probe-floor` 30/30 全绿，两条闸各管一层（`injectFloor` 管「要不要注」，`injectBodyMax` 管「注多长」），互不越界。新探针 `tools/probe-digest.mjs`（D1 形状 12 条 / D2 默认 240 下长条目被压而短条目逐字不动 / D3 `0` ＝不限逐字回旧 / D4 中段句真被选中 / D5 硬信息句保底 / D6 与 `injectMaxChars` 叠加取小 / D7 坏值两种待遇）共 **36 条**，规模 **58 支 / 4,132 条可执行断言**。**踩坑留三条**：①**压缩器的「能选句」必须用中文语料验证**——0.6.38 那版在任何英文/拉丁语料上都正常，只有中文会静默退化成「只留首句」，看起来只是「压得狠一点」，不报错、不写日志；②**「0 = 关」和「坏值」要分开测**：第一版把负数也交给 `squeezeBody`，正文被切成空串而指路行还在，条目看上去「有」其实一个字没给；③**兜底要放在最后一层**（渲染器），不能只放在配置解析里——否则内部调用方与探针走的都是另一条路。

> **0.6.40 里程碑**：这一版治的是**「没有闸门，每轮都在塞记忆」**——命中注入唯一的门槛是 `hitTopK`（条数，默认 2），**分数没有任何下限**：一句「跑一下测试」也能把一条关键词里带 `测试`/`脚本`/`单元测试` 的记忆顶上来。真库实测（824 条 active）：13 条纯操作问句里 **11 条**都触发了注入、合计 9,049 字，其中绝大部分是噪声，模型每轮都得读一遍、再自己判断「这条跟当前任务无关」。处方一条，但落点有五处：**命中闸门 `injectFloor`**（默认 **0.45**，`0` = 关，老行为逐位不变）。①**闸门只读分数、不重算分数**：线用的就是同一条 `keywordHitScore`（`raw × coverage × recency × importance × status × titleHit`），一分权重都不动——闸门是「读分数的人」，不是「打分的人」；②**被挡的条目不算看过**：`kept = floor > 0 ? fresh.filter(h => !(Number.isFinite(h.score) && h.score < floor)) : fresh`，`renderHitEntries` / `markInjected` / `bumpHit` 全部只对 `kept` 生效——第一版把 `markInjected` 放在过滤之前，被挡的条目进了 seen 就再也回不来，这条是 `probe-floor` F4 专门钉的；③**回执与日志都带现场**：`budget.floor` / `budget.gated` 与 `hit-chain … floor=0.45 gated=1`，省了几条一眼看见；④**配置面六处齐**（`CONFIG_DEFAULTS` / `DEFAULT_OPTS` / zod schema / `reqNum` / `resolveConfig` / `LIVE_CONFIG_KEYS`），坏值两种待遇——非数字（`NaN`/字符串/`null`）回默认 0.45，数字但为负夹成 0＝显式关闸（`-1` 在语义上只能是「不要闸门」，没别的意思）；⑤**闸门只挡注入，不挡其它入口**（`memory_search` / `memory_read` / 邻域注入都不受它影响）。**0.45 这条线不是拍出来的**：真库 824 条做**自命中**（每条拿自己前 3 个关键词当问句），top1 分数分位 p1/p5/p10/p25/p50/p75/p90 = **2.046 / 4.601 / 6.017 / 10.248 / 16.747 / 26.23 / 38.515**——0.45 保住 **823/824 = 99.9%**（抬到 0.8 也只是 822/824，收益极小、风险更大）；反过来 12 条杂问句（跑一下测试 / 继续 / 现在进度到哪了 / 把这段代码格式化 / 重启一下 / 这个报错是什么意思 / 改成异步 / 加个参数 / 为什么这里会慢 / 把注释补上 …）最高只到 **0.42**，0.45 线下**全部 0 条过闸**。**读数**（用真库 824 条造 stub db、project 全设 `全局` 取最坏情况）：A 组 9 条记忆相关问句——闸门开 **9/9 轮照旧注入**，正文 **8,747 → 6,873 字（省 21.4%，只挡掉 5 条弱命中的尾巴）**；B 组 13 条操作问句——关 **11/13 轮注入 / 9,049 字**，开 **2/13 轮 / 1,668 字（省 81.6%）**，留下来的两条正是「提交并推送」和「把 README 里的数字改一下」（本来就该命中）。**回退性与代价**：`injectFloor: 0` 时正文与 `renderHitEntries(fresh)` **逐字相同**（204 vs 204 B），0.6.39 的老配置一个字段都不用改；`probe-cost` 的两份冻结快照不受影响（闸门不碰检索打分）。新探针 `tools/probe-floor.mjs`（F1–F6 共 **30 条**：形状 10 条、默认线下强命中照旧而弱命中被挡、关闸逐字回旧、被挡条目不进 seen 也不加 `hit_count`、门槛 0/0.45/1.5 单调且 0.05 能让弱命中进、`NaN` 与字符串回默认而负数夹成 0），规模 **57 支 / 4,096 条可执行断言**。**踩坑留三条**：①`CONFIG_DEFAULTS` 里必须写**字面 0.45**——那个对象在模块求值时先于 `INJECT_FLOOR_DEF` 的赋值行，写常量名会拿到 `undefined`，闸门静默失效（而探针读到 `undefined` 只会显示「没挡」，非常像没事）；②`hitQuery` 原来**不带分数**（`delete h._raw` 之后只剩派生字段），闸门要读分就得多带一个 `score`；`renderHitEntries` 只认 id/level/content/project/updated_at，多带一个字段不改输出，但少带这个字段闸门只能全放行；③「关闸逐字回旧」这种断言必须拿 `renderHitEntries` 的**原始输出**做对拍（`len 204 vs 204`），不能只比条数——条数相同、正文顺序变了也是回退没做干净。

> **0.6.39 里程碑**：这一版治的是**「同域词面干扰」**——同一个领域里，问句的字面撞上了同域的另一个条目，真正的答案因为有「内部说法」而拿不到字面证据：问「降糖药第一次吃多少量」，被标题里就有「降糖药」的《降糖药调整原则》压住；问「星点老是跑偏怎么回事」，被《马赛克拼接》压住；问「叶子发黄是不是缺肥」，《施肥配比》整条不进榜（`缺肥` 是库外词）。根因两处：①**声明出来的对端待遇不对称**——`A＝B` 里声明出来的同义词只拿 `synW` 0.6 的扩词权重、且**吃不到标题/关键词字段加成**，而「类名命中标题」能吃到 ×1.95；②**库外词没有任何入口**——两字碎片制下 `缺肥` 在 df 与倒排里都不存在，无论多相关都拿不到分。处方四条：①**声明对端平权** `synWLookup`（默认 **1**）：对照表里声明出来的对端权重从 0.6 抬到 1.0，并且吃字段加成——它本来就是那个词；②**歧义类名折扣** `declDirectW`（默认 **0.7**）：问句里的词在库里有声明对端＝这个词有歧义，字面对上它不如对上对端，按问句词打折（没有声明对端时整个系数是 `null`，普通问句逐位不变）；③**对照条目不吃字段加成**：术语对照表把 `A＝B` 两侧的词都收着，一给加成它就是「最像答案」，可它是术语表不是答案——降权条目同时停止字段加成；④**中心语素桥**（`charBridge` / `charBridgeW` 默认 0.3）：只收 `keywords` 里 df ≤ 8 的词、按**词尾字（中心语素）**建表（`缺肥`↔`施肥`/`氮肥` 同类，`缺肥`↔`肥配` 不同类），只补直接分为 0 的条目、桥必须落在标题/关键词上才算、问句要有字面锚点（OOV 占九成就说明本库没有这件事，不许硬凑），多个候选词命中做累加、封顶 `best × 3`。**读数**（60 条五域夹具）：冷域换说法 **hit@1 70.0% → 90.0%**、hit@3 90.0% → **100.0%**、MRR 0.800 → **0.950**；三条夹具全部转正——`md01` 36.96 压住 `md02` 24.95、`tw01` 20.97 压住 `tw11` 2.58、`yy07` 3.99 进到第 2（前面只剩术语表 `yy12`；`probe-terms` T3 的判据是「对照条目不许抢第一」而不是「答案必须第一」）。**回退性与代价**：四个开关归位 → **70.0 / 90.0 / 0.800**，与 0.6.38 逐位相同；空手 **10/14** 与 0.6.38 相同（单字桥不许把「没有这件事」变成瞎猜）；`probe-cost` 的 45 问 × 两档快照换代一次，同时新增 C5d/C5e 归因断言——四开关归位必须逐位回到 0.6.38 的两份冻结快照，40 条池上只有 5/45 问答案变了。新探针 `tools/probe-decl.mjs`（D1–D8 共 **23 条**），规模 **56 支 / 4,066 条可执行断言**。**踩坑留三条**：①`searchIndexOf` 的索引缓存键不含 `charBridge`，用 `{charBridge:false}` 量「关桥」会复用旧索引拿到假读数——量开关一律用打分侧 `charBridgeW: 0`；②`二甲双胍` 这种整词**不在 df/倒排里**（索引只有两字碎片 `二甲`/`甲双`/`双胍`），判「这个对端是不是声明来的」必须按碎片展开，否则 `differs` 恒假、改动静默失效；③「同表兄弟桥」写完又拆掉——写在同一张对照表里的词是几个不同现象（`过曝`/`拖线`/`极轴误差`），互连会跨语义干扰，桥只能按词面（中心语素）建。

> **0.6.38 里程碑**：这一版治的是**「注入没有闸门」和「邻居错了没法纠正」**——`memory_*` 每轮都在注入，注入量却只有一个 `hitTopK` 管条数（不管长度）：条目正文多长就整段塞进去，项目全景（六子类全量）更是没有上限；星图邻域那边则是「扩散出来就照单全收」，`why` 只写「经由「xxx」的共现关联扩散而来」——**不给来源 id**，模型看着一条明显无关的邻居，既不知道是哪一跳带过来的，也没法只断那一跳。处方两条：①**注入预算** `injectMaxChars`（配置面 + 设置页 `settings.group.inject`，默认 **0 = 不限**，老行为逐位不变）：命中注入按「条目头 + 正文 + 尾部自述」三层分配——`bodyCap = max(INJECT_BODY_CAP 240, floor(cap * 0.5))`（宽预算不误伤长条目），每条正文按 `INJECT_BODY_MIN 60` 做门槛，**装不下 60 字就整条不列**（只留一个 id 的占位对模型几乎无用，不如把预算给前面几条完整呈现），预算不足以承载任何条目时只给骨架并说明；正文压缩走 `squeezeBody`（按句打分：命中查询词的句子加权、首句必留，`mode` 记 `full` / `squeeze` / `head` / `clip`）；快照与压缩后重放走 `budgetText` 的**段级**预算（`\n\n` 分段，保头段 + 尾两段，从尾往前丢中间段，尾巴必带 `inject.budgetNote`）；尾部自述一律报「压了几条 / 省了多少 / 要全文用 `memory_read`」，**压缩必须自述，不许静默截断**。②**邻域纠错** `neighborMinScore`（默认 **0.35**，只对有 `score` 的回执生效，老回执不丢功能）：低于门槛的邻居不注入、也不硬凑（全弱时整块不注入）；`neighborBlockOf` 尾部从「一句提示」改成**可执行的修复路径**——`nebula_link(action="path", a="<它 why 里的来源 id>", b="<首条>")` 看这条边怎么连上的，错的那一跳用 `action="mute"` 断掉（mute 即时生效、重建也不再连）；同时 `vendor/dsh-memory-nebula/lib/host/recall.js` 的 `why` 补上**来源 id 后 8 位**（原来只有标签，模型无从下手），`NEIGHBOR_TAIL_RESERVE 150` 给尾部预留字数、上限过小时先保条目，`bridge.tryCall` 多要 2 条（`max + 4`）给强度过滤留余量。**读数**（7 条从真 `memory_search` 取回的真实条目、合计 1,415 字、平均 202 字）：不限 **1,815 字**；上限 1500 → **1,384（省 23.7%，留 5/7）**、1200 → **1,164（35.9%，4/7）**、900 → **862（52.5%，3/7）**、600 → **561（69.1%，2/7）**、400 → **360（80.2%，1/7）**、300 → **260（85.7%，1/7）**，3000/2000 档 1,815（0%，全 `full`）；项目全景段级（1,498 字）1200 → **1,230（17.9%）**、800 → **778（48.1%）**、600 → **535（64.3%）**，头尾恒在。**等价性**：上限 0 时命中注入与旧拼法**逐位相同**（716 vs 716），`probe-gold` ALL PASS、`probe-terms` 16/16、`probe-rigor` 7/7（hit@1 0.9778 / 换说法 0.9286 / 时间锚 0.9000）与 0.6.37 逐位相同。新探针 `tools/probe-budget.mjs`（B0–B9 共 **34 条**，九档上限逐一断言「结果 ≤ cap」、B1 默认逐位、B7 极小上限只给骨架）与 `tools/probe-neighbor.mjs`（N0–N8 共 **26 条**，含 `minScore=0` 的阴性对照与「尾部不挤掉条目」），规模 **55 支 / 4,038 条可执行断言**。**踩坑留三条**：①单条正文上限第一版写死 240 字，cap 2000 时也照压（宽预算被误伤成 7 条全 `squeeze`），改成按 cap 一半动态给；②尾部预留会抢条目预算，`chars <= NEIGHBOR_TAIL_RESERVE + 100` 时先保条目、尾部让位；③`why` 不带来源 id 时 mute 无从下手——**纠错指引必须指名到 id**，否则那句话只是安慰。

> **0.6.37 里程碑**：这一版治的是**「用你自己的话说，就找不到了」**——`probe-adapt` 的冷域尺子（五域各 12 条 + 每域 2 条换说法问）在 0.6.36 上是 hit@1 **0.0%**、hit@3 80.0%、MRR 0.342，而 15 条换说法里 **13 条的第一名都是 xx12**：每个域末尾那张「口语对照」条目（`口语对照：发白＝过曝；小尾巴＝拖线；…`）把整个领域的口语词收在一行里，短、密、覆盖率天然最高，真答案被挤到第 2、3 名。病根三条：引擎全文零处出现 `＝`，不认「等价声明」这种结构；BM25 的长度归一奖励短条目，口语词又全集中在它身上；`SYN_GROUPS` 是手写 18 组，冷域与问句零交集（靠人手枚举同义词永远追不上用户的说法）。处方是一座**术语对照桥**——让同一条目带两个身份：`buildLookupBridge` 用 `LOOKUP_PAIR_RE` 从正文挖 `A＝B` 对（全角半角都认、两侧 2–10 字、`A＝A` 不收），**双向 + 切碎**写进 `syn` 表喂扩词（打分坐标系是 bigram 碎片，不切碎一个也命中不了）；同时把「至少两对且 `chars / body ≥ 0.35`」判为对照型，两处打分（`scanDoc` / `scoreCandSet`，同一位置同一算式）乘 `LOOKUP_PEN_DEF 0.25`，`searchAdaptive` 在 RRF 之后按 `penMapOf` 再乘一次并把第一遍的第一名硬挪回 0 位。两条配套规则：**问术语免降权**（`LOOKUP_ASK_RE` 命中就不乘——用户问「叶子发黄怎么说」时对照表本就是答案）、**明确声明优先于统计共现**（某个词在对照表里有对端时 `synExpandOf` 不再投共现邻居：两层叠着投会把同域词汇最全的条目顶到真答案前面，纯池 hit@1 从 60% 掉到 70% 的正是它）。**读数**：冷域换说法 hit@1 **0.0% → 70.0%**、hit@3 **80.0% → 90.0%**、MRR **0.342 → 0.800**；同词池 100% → 100%（一处不动）；混库（206 条含 146 真记忆）90%，关桥 60%；消融 默认 70/90 · 关共现 70/90（让位）· 关对照桥 0/80 · 关全部扩词 30/30。**零误伤**：`lookupTypeOf` 扫真库 146 条 = 48 对 / 26 条含对 / **降权 0 条**（判据是密度不是「含等号」），`probe-rigor` 的 hit@1 0.9565 / hit@3 0.9855 / MRR 0.9686 与 0.6.36 **逐位相同**，`probe-gold` ALL PASS（G10 换说法 0.929 未动）。新探针 `tools/probe-terms.mjs`（T0–T7 共 16 条）挂在 check-all 上，T7 判据「换说法 hit@1 ≥65%、hit@3 ≥85%」。**踩坑留两条**：①`verify.mjs` 的引擎句柄 `V1` 是块内绑定，新加的 OR096/OR097 段里要各自 `await import`；②源码形状断言（`as:` / `HB2`）跟着 `synExpandOf` 第六参红，按「新旧都认」放宽，不新增例外。

> **0.6.36 里程碑**：这一版治的是**「签名每问都要整表重算一遍」**——0.6.35 把文档对象与整只数组的身份钉住之后，`--cpu-prof` 再点名（`E:\Temp\cmp\p36`，10,000 条 / 3,000 问 / `CHURN=1`，`perQuery 2.0542ms`，总采样 12,530.9ms）：`indexSignature` self **3,020ms（1.00ms/问）**、`search` self 2,447ms、`stableDocFor` self 2,272.8ms（0.76ms/问）。怪的是这一项的钱**与「内容变没变」无关**：内容一个字没改也照样拿 10,000 条逐条比八个字段、再混一遍 FNV。病根是没人带话——`stableDocFor` 每问本来就在逐条比十字段指纹，**比的时候就已经知道签名字段变没变**，却把结论丢了；而 `db.bumpHit` 每问抬的 `last_accessed_at` 根本不在 `sigDocOf` 的字段表里。处方三件：`docStepOf` 顺手把「签名字段是否真变」写在 `DOC_STEP.sig` 里、`DOCS_SEAL`（`WeakMap`：arr → `{ n, ver, sigVer, sig }`）给稳定数组盖**版本章**、`indexSignature` 见 `sigVer === ver` 就直接还回上次那串签名（算完把章续上）；顺带把生产入口合成一趟 `stableDocsOf(rows)`（map + 就地换格 + 盖章），省掉 0.6.35 那只 10,000 格中间数组。两条被否掉的路也留了账：**指针快照**被 `bumpHit` 打死（每问重造那几条对象 → 指针必失配，首版 S1/S2/S3 三红）、**逐格哈希账**会撤掉「就地改同一只对象也要被看见」这条 0.6.20 起的契约（`probe-sigrow` R1 当场红）。**读数**：生产口径（每问现拷行 + 每问 `bumpHit`，跨进程交替三轮）**2.0656 → 1.5046 ms/问（−27.2%，1.37×）**，对 0.6.34 是 8.28×；缓存账把机理说得很直白——0.6.35 路 600 个测量问 `sigMiss 600 / sigBump 599`（**全在重算**），0.6.36 路 `sigMiss 1 / sigHit 899 / sigBump 1`（**只有首问重算，整轮一次章都没盖**）；对象/数组那一层两路完全一致（`fresh 12,995 / reuse 8,987,006`、`arrReuse 300 / arrPatch 599 / patchSlots 2,995`）。**等价性**：`colddiff36` 462 / `tokdiff36` 15,810 / `searchdiff36` 2,462 / `fastdiff36`（`edgeCount 0`、`digFired 900`）**全 0 不符**；命中串 `idDigest 16499:16200` 三路逐字相同；跑完 400 问后 `JSON.stringify(docs)` 一字不变（打印口径就是这一版唯一的约定：**别就地改 `stableDocsOf` 产出的文档字段**，引擎自己 0 处这么做）。新探针 `tools/probe-sigseal.mjs`（S0–S6 共 7 条）挂在 check-all 上，S6 判据「含 `bumpHit` 那轮 ≥ 1.25×」。**踩坑留两条**：①`docStepOf` 首版把「la 变 → 重造对象」当成「内容变」，于是每问盖章、快路永不命中——`sig` 必须只认签名那四个字段；②`warmab` 系列有**槽位偏置**（后 import 的引擎慢 ≈9%），判「引擎级有没有回退」必须跑对调槽位的对照（`warmab36swapped`）或同进程交替 A/B/A/B。

> **0.6.35 里程碑**：这一版治的是**「生产入口每问现造的文档身份」**——0.6.34 之后 `indexSignature` 仍占剖面 1,179.5ms，但改签名本身的路三条都已证伪（内联 −5%、平铺 9.07 → 9.98 ns/行、跳过逐条校验不严密）。换个问法才发现病根在入口：`memory_search` 原来每问 `filtered.map(docFor)` 现造整库文档对象与整只数组，而引擎的两处缓存只认身份（`SIG_DOC_CACHE` 按对象、`SIG_ROW_CACHE` 按数组且要 `visits >= 2` 才铺行），于是每问把整库 `content` / `title` / `keywords` 重新混一遍签名。量测（10,000 条 / 600 问）：复用同一批 **1.1072** ms/问 vs 每问新造 **12.5965** ms/问 = **11.4×**，所有基准测试都测不到这一层（`warmprof28.mjs` 复用同一只数组，生产里最不成立的正是这个前提）。处方三件：`stableDocFor` 按 `id` + 十字段指纹复用文档对象（上限 20,000，超了按插入序裁）、`stableDocs` 只留一只数组且**就地换格**（身份永不换）、`docObjCacheInfo` / `resetDocObjCache` 出账。**读数**：生产口径（每问现拷行 + 每问 `db.bumpHit` 抬命中条目的 `last_accessed_at`，跨进程交替三轮）**11.4028 → 2.0699 ms/问（−81.9%，5.51×）**，命中串 `idDigest` 两版逐字相同；缓存账 `fresh 12,995 / reuse 8,987,006`、`arrFresh 1 / arrReuse 300 / arrPatch 599 / patchSlots 2,995`；引擎级 `warmab35` warm 中位 1.138 → 1.033ms（无回流）。**等价性**：`colddiff35` 462 / `tokdiff35` 15,810 / `searchdiff35` 2,462 / `fastdiff35`（`edgeCount 0`、`digFired 900`）**全 0 不符**；签名与「每问现造」逐字相同（含 `keywords` 逗号串 / `null` / 单元素三种脏形态）；复用中的文档对象连跑 900 次检索（含 `explain`）后 `JSON.stringify` 一字不变。新探针 `tools/probe-docid.mjs`（D0–D7 共 8 条）挂在 check-all 上，D7 判据是「含 `bumpHit` 那轮比值 ≥ 2.0」。**踩坑留一条给以后**：第一版 `stableDocs` 只做「一样就还回、不一样就还新数组」，`bumpHit` 一进来当场打回原形——**「数组内容没变」不是判据，「同一只数组 + 引擎逐格自会判鲜」才是**。

> **0.6.34 里程碑**：这一版治的是**「每问都要付一遍的常数项」与「候选表的存储形态」**——0.6.33 把猜位换成位级对数刻度之后，剖面总采样 4,722.9ms，`search` self 1,777.0ms 里排最前的全是「跟这一问问什么无关」的行：`L4209` 候选去重 136.6ms、`L4495` `recencyWeight` 调用 114.0ms、`L4494` 衰减守卫 96.8ms。两条反证先做：①把 `recencyWeight` / `statusWeight` 这两个一元小函数摊进循环只值 **−0.6%**（跨进程三轮中位 1.1647 → 1.1578）——V8 本来就内联它们，剖面把时间记在**调用那一行**不等于真有调用开销；②把 `indexSignature` 的签名行改成平铺存储**更慢**（`sigflat34.mjs`，10,000 条同形 doc、300 趟 × 5 轮中位：行对象 **9.07** vs 平铺 **9.98** ns/行，`same hash: true`）——行对象在一趟里顺序分配、本身就是相邻内存，没有 cache miss 可省，`indexSignature` 那 26% 属**访存主导**，这一版一行没动它。处方六处：`tokLen` 摊成 `Int32Array`（`scoreCandSet` 两处不再取 `docToks[di].length`）、`coordKeep = 1 - COORD_W` 提循环外、`impW` / `stW` 就地摊平、时间梯子改踩**毫秒差**（省掉 `ageMs / 864e5` 这一次除法，`K * 864e5` 都是精确双精度整数、分叉缝宽 ≈ 1e-8 毫秒）、衰减守卫把只读数值数组的条件提前（越过 `impBandMax` 的那几条不必再翻 doc 对象）、候选表从 `[]` + `push` 换成与 `raw` 同寿命的定长 `Int32Array` + 游标 `candN`（顺带把 `candArr` 那只「内容与顺序恒等于候选表本身」的副本整只删掉）。**读数**：跨进程交替三轮（10,000 条 / 3,000 问 / k=5）**1.1725 → 1.0856 ms/问（−7.4%）**，逐对 −5.9 / −7.6 / −6.6%；只做前四处的中间版是 −3.2%（1.1748 → 1.1376）。新剖面总采样 **4,457.6ms**（−5.6%），`search:3991` self **1,777.0 → 1,658.1**（−6.7%）、`scoreCandSet` 730.4 → **707.9**（−3.1%）；行级 `L4222` 候选去重 146.2 → **120.3**、`L4520` 时间差 114.8 → **107.3**、`L4512` 守卫 96.8+54.9 → **83.5**。**等价性**：四把尺子 `colddiff34` 462 / `tokdiff34` 15,810 / `searchdiff34` 2,462 / `fastdiff34`（`edgeCount 0`、`digFired 900`）**全 0 不符**；进程内快路与 `explain: true`（老后处理）在 8 种分布 × 6 问 = **48 对**上档号逐位相同；`GOLD34` 与 0.6.29 / 0.6.30 / 0.6.31 / 0.6.32 / 0.6.33 同一串（只动常数项与缓冲形态，分数与顺序一位不动）；梯子等价另由 H24b 在 10 档 × 边界 ±1ms 上逐位对拍老除法梯子（30/30 同分叉）。探针扩到 **28 条**（H24a 形状 / H24b 毫秒梯子 / H24c 复用不串味 + k 边界），`verify.mjs` 加 **OR094 七条**，`50 支自检 / 3,926 条可执行断言` 跟着涨。**踩坑**：①剖面把时间记在调用行 ≠ 真有调用开销（`recencyWeight` / `statusWeight` 差点白干，只值 0.6%）；②别拿离线微基准给存储形态下结论（`sigflat34` 差 10%，引擎里另一种量级；`bandbench33` 曾预示 −39% 实测 −8.1%），离线只回答「值不值得动手」；③`k: 0` 的语义是**全给**不是「一条不给」（`trimByBand` 的 `k2 > 0 ? Math.round(k2) : hits.length`），H24c 第一版按 0 条断言必红；④老探针的形状断言会跟着引擎改而红（H9 数 `scratch === null ?` 出现次数 6 → 7、`probe-cand` C0/C3 与 `probe-score` S0 点着 `candList.push` / `candArr.length = 0`），一律写「新形状 || 老形状」；⑤`candArr` 看着像「换尺子那趟要重铺」，其实两次调用的候选集与顺序完全一样，重铺只会追加重复。

> **0.6.33 里程碑**：这一版治的是**「猜位用错了刻度」**——0.6.32 把两千八百个对象砍到五个之后，剖面榜上除 `search` 自己之外最贵的是 `indexSignature` 1,402.0ms 与 `scoreCandSet` 759.5ms，两个先做反证：①`indexSignature` 每问 1.041 次 × 10,000 条、28.38 ns/条，五级梯子（`row` 判空提出去 / 整段内联 / 去计数 / 关键词比较也内联）最好只值 **5%** —— 访存主导（每条约 4–6 条 cache line），这一版一行没动它；②定档里的二分是真病灶：`search` 行视图把「定位」那块点到 ≈700ms / 13%（`L4721` 二分比较 171.1ms 领跑）。量具先改对：插桩引擎（`bguess33.mjs`，3000 问 / 10,000 条）读出 **`iterPerDoc 3.633`、猜位直接命中 0.5%** —— 锚链由 `v < IMP_BAND * anchor`（0.85）压成**几何级数**（相邻比值 ≥ 1.176、实测 1.25 起），而猜位是**数值线性插值**，把 `[a0v, aLv]` 当均匀刻度切 16 份，长尾全挤在最小几档，猜位几乎从不落对。处方是把猜位换成**位级对数刻度**：`const g0 = rawkBucketOf(a0v);` / `const gL = rawkBucketOf(aLv);` / `const posScale = gL > g0 ? (m - 1) / (gL - g0) : 0;`，猜位 `let est = ((rawkBucketOf(v) - g0) * posScale) | 0;`（`rawkBucketOf` 取高 16 位 = 符号 + 阶码 + 4 位尾数，对非负数单调、分辨率 1/16 个八度 < 一个锚点的 0.32 八度），再用两条**收口校验**（`anchors[est] >= v` 时 `[0, est]`、否则 `[est+1, m-1]`，各自再顶一格）把落点钉死，`while (loI < hiI)` 老二分原样保留作兜底 —— 猜得准不准只影响快慢，不影响结果。冷路 `setBandsByThreshold` 一字未改（`explain` / `keepBand` 仍走老刻度）。**读数**：单引擎进程交替三轮（10,000 条 / 3,000 问 / k=5）**1.2981 → 1.1925 ms/问（−8.1%）**，逐对 −8.1% / −8.1% / −9.3%；插桩 `iterPerDoc 3.633 → 0.086`、早退命中 **0.5% → 97.4%**；新剖面（`E:\Temp\cmp\wfix33\CPU.20261124.181808.17132.0.001.cpuprofile`，4,722.9ms / 3,000 问 / 1.2036 ms/问）`search:3981` self **2,153.1 → 1,777**，二分那几行（旧 `L4719`/`L4721`/`L4722`/`L4728`、`L4707`）已从行级榜上消失。**等价性**：四把尺子 `colddiff33` 462 / `tokdiff33` 15,810 / `searchdiff33` 2,462 / `fastdiff33` 3,868（`edgeCount 0`）**全 0 不符**；进程内快路与 `explain: true`（老后处理）在 8 种分布 × 6 问 = **48 对**上档号逐位相同；`GOLD33` 与 0.6.29 / 0.6.30 / 0.6.31 / 0.6.32 同一串。探针扩到 **25 条**（H23a 形状 / H23b 快路与老路同档 / H23c 单调与同分同档），`verify.mjs` 加 **OR093 七条**，`50 支自检 / 3,916 条可执行断言` 跟着涨。**踩坑**：①「老写法不在」不能整篇判 —— 冷路 `setBandsByThreshold` 还留着线性写法，必须切成热路段（`const g0 = rawkBucketOf(a0v);` → `// ⑥ 选前 k：有界堆`）；②离线基准只值方向（`bandbench33` 预示 −39% 定档内部、折整机 3–4%，实测 −8.1%），幅度一律以 A/B 为准；③想只用「猜位 + 两条早退」不换刻度，A/B 是 1.388 → 1.41（负收益），命中 0.5% 的猜位救不了。

> **0.6.32 里程碑**：这一版治的是**「两千八百个对象里只有五个有人读」**——0.6.31 之后 `--cpu-prof` 的榜上，除 `search` 之外最贵的三段（`setBandsByThreshold` 810.2ms / 13.9%、`anchorChainOf` 207.1ms / 3.6%、`bandize` 159.1ms / 2.7%）**全部以 hits 数组为输入**，而一条问句大约铺 2,850 条 hits、`trimByBand` 只切前 `k = 5` 条 —— 99.8% 的对象从生到死没人读。把「命中 0 条」当上界量了一次：0.9941 对 1.5183 ms/问，**34% 是这条路的价**；同时证伪两个直觉（瘦对象 1.482 对完整字面量 1.485、`raw[di]` 提局部量 1.5187 对 1.5201，都是 0）——钱不在字段数上，在「对象 + 以它为输入的工序」上。处方是**扫描期只写平行缓冲**（模块级 `HIT_BUF` + `hitBufOf` / `hitBufDone`，复用规矩照抄 `HOT_SCRATCH`），指认补分 / 层级乘子 / 断言乘子 / 现状仓 / 定档五步按老顺序在缓冲上做，选前 k 用 `bandize` 同款有界堆、比较器逐键照抄 `orderOf`，最后**只物化前 k 条**；老后处理整段包进 `if (!fastDone) { … }`，`explain` / `keepBand` / 拿不到缓冲一律退回老路，`vbTmp` / `srTmp` / `lvTmp` / `trTmp` 与两段对象字面量一字未改。**读数**：单引擎进程交替（10,000 条 / 3,000 问 / k=5）三轮取中位 **1.5091 → 1.3272 ms/问（−12.1%）**，逐对 −14.8% / −13.4% / −10.2%；新剖面里 `setBandsByThreshold` 与 `bandize` 已从榜上消失。**等价性**：四把尺子 `colddiff32` 462 / `tokdiff32` 15,810 / `searchdiff32` 2,462 / `fastdiff32` 3,868（k 的五个边界 + 十组开关 + 小语料 + 忙时退回）**全 0 不符**，跨版本指纹与 0.6.29 / 0.6.30 / 0.6.31 同一串。唯一的行为变化是 `0 < k < 0.5`：老路会在 `bandize` 的空堆上读 `heap[0]` 抛 `TypeError`，快路带 `want > 0` 守卫返回空数组（方向是「不崩」，H21 / OR092 钉住）。探针扩到 **22 条**（H20 快路形状 / H21 k 边界 / H22 缓冲复用不串味），`verify.mjs` 加 **OR092 七条**，`50 支自检 / 3,906 条可执行断言` 跟着涨。**踩坑**：`codeOf` 会剔掉整行注释，拿注释当锚点必然取到 `-1`（判「老后处理在守卫里」改成「`bandize` 夹在 `if (!fastDone) {` 与 `trimByBand` 之间」）；`k = 0` 与负数两边都走「`want = 全量`」，不是空数组。

> **0.6.31 里程碑**：这一版治的是**「同一批数扫两趟、整张桶表按上限清、循环里重算同一个常量」**——0.6.30 把定档换成「桶计数 + 猜位半区间」之后，`--cpu-prof` 再点名（10,000 条 / 3,000 问，`E:\Temp\cmp\wfix30b\CPU.20261124.160545.9092.0.001.cpuprofile` 6,079.1ms）：`setBandsByThreshold` 832.7ms / 13.7%、`anchorChainOf` 296.9ms / 4.9%，其中 `anchorChainOf` 里 31.7ms 是每趟把 65,536 格整表 `fill(0)`、36.9ms 是前缀和走满 65,536 格，而直方图只可能落在 `[0, top]`；定档里 59.1 + 53.8ms 是第二趟重判 `_ident` / `_subj` 再重读 `h[rawKey]`，与第一趟扫的是同一批 hit。三笔处方都只换写法不换算术：①**定档合成一趟**（校验与抄值同一循环，缓冲按 `total` 备，半截 `vals` 无读者）；②**桶表单段清理**（`rawkTopPrev` 记住上一趟最大桶号，只清那一段；前缀和 `b <= top`）；③**衰减阈值提循环外**（`const impBandMax = IMP_BAND * maxRaw;`，两条路径各一次）。**读数**：单引擎进程交替（10,000 条 / 3,000 问 / k=5）三轮取中位 **1.5472 → 1.4836 ms/问（−4.1%）**，逐对 −4.7% / −4.1% / −4.5%；冷建 118.82 → 118.56ms（噪声内）；`anchorChainOf` 剖面 296.9 → 207.1ms（−30.2%），老版第二趟那两行（59.1 / 53.8）已消失。**等价性**：三把尺子 `colddiff31` 462 / `tokdiff31` 15,810 / `searchdiff31` 2,462 全部 **0 不一致**；跨版本指纹（LCG seed 97 × 八问句）在 0.6.29 / 0.6.30 / 0.6.31 上同一串；定档与「每条从头二分」在八分布 × 300 = 2,400 条上逐位同档，桶表与「排序 + 阈值链」在六形状 × 七长度 × 2 = 84 项上逐位相同（第二趟专抓残值）。探针 `tools\probe-hotpath.mjs` 扩到 **19 条**（H17 形状 / H18 桶表逐位 / H19 跨版本指纹），`verify.mjs` 加 **OR091 七条**，`50 支自检 / 3,896 条可执行断言` 跟着涨。**踩坑**：双引擎同进程会把改动效益遮蔽（15 轮只得 −0.3%），判读一律单引擎交替；`rawkIdx` 下标表试过是负收益（1.4951 → 1.4778，多一层间接寻址把省下的补回去），已回退。

> **0.6.30 里程碑**：这一版治的是**「每问铺一遍表、每候选一次小调用、定档的定位梯子」**——0.6.29 把循环不变量提出去之后，`--cpu-prof` 再点名（10,000 条 / 3,000 问，`E:\Temp\cmp\wfix29\CPU.20261124.152238.4252.0.001.cpuprofile`，总采样 6,454.0ms）：`verbatimInputs` 的两张铺表 **262.3ms / 4.1%**、`search` 里 `lvTmp.push(lvHit && opts.levelIntent !== false ? 1 : 0)` **166.7ms / 2.6%**、`impOf` 闭包 **138.0ms / 2.2%**、`setBandsByThreshold` 六行合计 **568.0ms / 9.4%**。病根四条：①「每问一次按库大小铺表」也要走 map 回调——`docs.map(() => null)` / `docs.map(() => 0)` 各要一张同值定长表，10,000 条就是 20,000 次空闭包；②「每条候选一次小闭包」——`impOf` 为读一个 `importance` 付一次调用 + optional chaining + round + 两次 min/max；③「每候选重读 opts 属性」——`opts.levelIntent !== false` 整趟同一个值，却逐条重算；④「定档定位是十几轮的固定梯子」——`anchors` 升序且与 `raw` 同源，位置可估，却每条从 `[0, m]` 从头二分。处方四笔、口径一字不改：①**同值铺表走原生 fill**——`rawVerbatim: new Array(docs.length).fill(null)`、`subjRatio: new Array(docs.length).fill(0)`（同长度、同下标、同值，只是不再为每个下标调函数）；②**`impOf` 闭包退休、摊平进扫描循环**——`const impRaw = Math.round(Number(dOf.importance));` + 内联 clamp 的 `impW`（`dOf` 已被读过字段、必然非空，`d?.importance` 与 `d.importance` 同值）；③**层级判据复用循环外的 `lvOn`**——`lvTmp.push(lvHit && lvOn ? 1 : 0);`（`lvOn` 在 `:4383` 就位）；④**猜位定档**——先按 `(v - anchors[0]) / (anchors[m-1] - anchors[0])` 的比例猜一个下标 `est`，用 `anchors[est] >= v` 这一次比较把解锁进 `[0, est]` 或 `[est+1, m-1]`，再在那一半里二分；两个区间都由这次比较保证「里面必有解」，所以 `lo` 与全量二分逐位相同，同分抄档（`lastV` / `lastBand`）原样保留。读数（固定 3,000 问，两代引擎交替）：**热查/问 1.6806 → 1.5273ms（中位 −9.1%）**、`warmab30` 21 轮 **1.764 → 1.585ms（−10.1%）**、冷建 137.02 → 137.41ms（噪声）；行级 `setBandsByThreshold` 568 → ≈380ms、`verbatimInputs` 铺表那行 262.3 → 69.6ms（跨剖面毫秒不可直接比，幅度以 A/B 为准）。答案一个字节没动：三把对拍尺子 **`colddiff30` 462 项 / `tokdiff30` 15,810 项 / `searchdiff30` 2,462 项，全 0 不一致**；另钉一枚固定语料（120 条）× 八个问句的 `id@score` 指纹，0.6.29 与 0.6.30 两条引擎跑出来逐位相同。判据 `tools/probe-hotpath.mjs` 扩到 **16 条**：H14 把引擎的桶表 + `anchorChainOf` + `setBandsByThreshold` 原文抠出来跑，八种分布（均匀 / 同分 / 偏斜 / 两值 / 全等 / 巨跨 / 微跨 / 含零）各 300 条与「每条从头二分」逐位同档（2,400 条全对，指认 / 主语项仍 −1）/ H15 `now: null` 关掉时间衰减后 13 档重要性逐档与老公式同值（含越界 / 小数 / NaN / 字符串 / null / 负数）/ H16 同值铺表形状（剔注释后判）+ 回执指纹。**50 支自检 / 3,886 条可执行断言**（`verify.mjs` 另有 `OR090` 七条把 H14–H16 标签、挂线、引擎四件形状、进程内 2,400 条对档、13 档权重、回执指纹与文档钉在一起）。

> **0.6.29 里程碑**：这一版治的是**「常量写在循环里」**——0.6.28 收尾把热查的最大一格点给了 `indexSignature`（20.4%），这一版先把它证伪：微基准（10,000 条 × 2,000 趟）里现状的对象八字段快照是 **13.15ns/条**，换数组反而 **15.21（+15.6%）**，只比三字段的标尺是 6.38ns —— 每比一个字段约值 1.1ns，八字段已是读值下限，砍字段的上限约 **3%** 却要破「就地改 `content` / `keywords` 下一次必须看得见」的判据，所以**这一版一行没动 `indexSignature`**，改打它旁边那三笔：①**字段权重查表**（`FIELD_W_TAB[fl & 3]`，四格加法顺序照抄 `1 + T + K`，四组权重含 `0.1 + 0.2` 逐对 `Object.is` 相同）；②**两个循环不变量出循环**（`onBody` / `lenDl` / `k1p1` / `satDen`，`opts.lengthOnBody === false` 与 `(k1 + 1)` 不再每条候选重算）；③**瘦对象上不再铺 `cover`**（默认路截断后由 `matHitOf` 按 `coverOf[di]` 现算，扫描期到定档之间没有读者——`Math.round` 那条 251.7ms / 3.7% 整行消失），连带把 `_subj` / `_raw` 里 4~8 次 `opts.xxx` 属性读取提成四个局部布尔（`vbOf === void 0` 的短路必须留在最前，`0 * Infinity = NaN`）。读数：固定 3,000 问 **1.773 → 1.684 ms/问（−5.0%）**，单引擎 9 轮中位 **1.740 → 1.658（−4.7%）**；等价性三把尺子 `colddiff29` 462 项 / `tokdiff29` 15,810 项 / `searchdiff29` 2,462 项全 **0 不一致**；判据 `probe-hotpath` **13 条**（新增 H11 查表逐位、H12 三路 cover 一致、H13 四个开关提到循环外不许写死）+ `OR089` 六条。

> **0.6.28 里程碑**：这一版治的是**「输入没变，还在算」**——0.6.27 收尾把热查列为下一版靶子时只留了一句结论（`indexSignature` 占 19~20%），这一版把热查的 `--cpu-prof` 行视图逐行读了一遍，先动手的却是另外三笔，它们都不在算法里，而在「每问都要重做一次的固定动作」里。量具口径两件事先定清楚：**固定条数**（新量具 `node_modules\.tmp-diff\warmprof28.mjs` 固定跑 3,000 问，不再用「跑满 4 秒」——本版变快以后 4 秒会多跑几百问，读数不可比）与**单引擎分进程**（`warmone26.mjs` + `ENG=eng06xx.mjs`，25 轮取中位；同进程交替会被双索引污染 ±5%，只用来确认建索引没被碰过）。症状（0.6.27 热查剖面，3,000 问，总采样 **7,224.1ms**）：①`scoreCandSet` 的 `:4111` **423.3ms（5.9%）**——`cvr = Math.pow(coverOf[di], COORD_POW);`；②`setBandsByThreshold` 的 `:2847`+`:2848`+`:2845`+`:2850` 合计 **485.5ms**——每条命中从头二分一次找档号；③`search` 的 `:4099`+`:4100`（4 秒窗口口径 100.3+59.1ms）与 `:4078`/`:4079`——每问新开两张 `Float64Array(docs.length)`、两只 `Array` 再 `fill(0)`。病根三条：①**幂指数默认是 1，却照求一次通用幂**（`COORD_POW_DEF = 1`，而 `Math.pow(x, 1)` 与 `x` 逐位相同，含 `NaN` / `±0` / `±Infinity`，却每条候选要付一次幂运算）；②**档号是 `raw` 的纯函数，却每条二分一遍**（`_bandTmp = m - 1 - lo` 只取决于 `raw` 与阈值链，同构语料上大量候选并列同分，连着几条 `raw` 一样时二分结果必然一样）；③**热查的临时缓冲每问新开一遍**（10,000 条时一问答开出约 330KB：覆盖度账 `Float64Array` + `raw`/`coverOf` 两只 `Array` + 候选位图 `Uint8Array` + 两条候选账 `Float64Array`，2,600 问/秒 ≈ 每秒 850MB 分配与清零）。处方三处、口径一字不改：①**幂的恒等快路**——`const COORD_POW_ONE = COORD_POW === 1;`，`scanDoc` 与 `scoreCandSet` 两处都改成 `cvr = COORD_POW_ONE ? coverOf[di] : Math.pow(coverOf[di], COORD_POW);`，幂仍可配（`opts.coordPow`），只有正好等于 1 走恒等；②**档号同分批量**——第三趟加 `let lastV = -1; let lastBand = 0;`，`if (v === lastV) { h._bandTmp = lastBand; continue; }` 命中抄档、否则才二分（二分后 `lastV = v; lastBand = m - 1 - lo; h._bandTmp = lastBand;`），`-1` 当哨兵安全（非指认的 `raw` 都是有限非负数）；③**缓冲按长度复用**——模块级 `const HOT_SCRATCH = { busy: false, n: -1, raw: null, cover: null, candAt: null, kDen: null, cvr: null, coverAcc: null };` + `hotScratchOf(n)`（`if (s.busy) return null;` 重入退回新开 → `busy = true` → 长度变了六件全套新建，否则 `raw`/`cover`/`candAt` 三次 `fill(0)`；`kDen`/`cvr` 不清零，只在候选上「先写后读」，非候选格子永远读不到），`search` 六处取用写成 `scratch === null ? <老写法> : scratch.xxx`（`coverAcc` / `raw` / `coverOf` / `candAt` / `kDen` / `cvrOf`），两个出口各调一次 `hotScratchDone()`（`keepBand` 提前返回处与末尾 `return outHits;` 前）。读数：热查**单引擎分进程 25 轮 ×4 趟 1.845 → 1.734ms（−6.0%）**、**固定 3,000 问两轮交替 1.8961/1.9021 → 1.7538/1.7556ms（−7.5%）**、剖面总采样 **7,224.1 → 6,760.1ms（−6.4%）**；`scoreCandSet` 的 `Math.pow` 那行 **423.3ms（5.9%）→ 不再出现**，`setBandsByThreshold` 二分四行合计 **485.5 → 395.0ms（−18.7%，含新增同分比较行）**，`search` 里两张 `Float64Array` 新开那两行不再出现；复用的代价如实记：`hotScratchOf` 含三次 `fill` 共 **65.8ms / 3,000 问（约 1.2%）**，净收益仍为正；冷建 **110.98 → 110.70ms（21 轮同进程交替，未动——这一版没碰建索引）**。答案一个字节没动：`searchdiff28`（新增量具）8 组选项 × 300 问 + 60 问 `searchAdaptive` + 占用/复用两条边界 **2,462 项逐位 0 不一致**（八组：默认 / `coordPow:2` / `coordPow:1` 显式 / `keepBand` / `explain` / `inverted:false` / `coord:false` / `k:20`；比的是 id 顺序 + `_raw` + `cover` + `score` + band + 指认位；语料每 40 条复制上一条内容专门造同分）；`colddiff28` **462 项 0 不一致**、`tokdiff28` **15,810 项 0 不一致**。判据 `tools/probe-hotpath.mjs` 从 6 条扩到 **10 条**：H7 幂快路（两处三元 / 裸求幂 0 处 / 默认 ≡ 显式 `pow=1` / ≠ `pow=2`）、H8 档号同分批量（8 条逐对「同分同档、异分不串档」，注意回执字段是 `_band` 不是 `_bandTmp`）、H9 缓冲复用（六处取用 / 两个出口归还 / 连跑与插问与换长度三份逐位相同）、H10 不残留（中间插 `pow=2`、`inverted:false`、另一问、`coord:false` 后同一问逐位相同）。**50 支自检 / 3,867 条可执行断言**（`verify.mjs` 另有 `OR088` 六条把 H7–H10 标签、挂线、引擎三组形状、进程内幂口径、进程内缓冲不残留、文档与版本钉在一起；`indexSignature` 那一块 19~20% 本版明确不动——逐条 9.6ns 已接近值比较下限，而数组身份 / 对象身份都不能替代值比较，`S5` 判据钉着「就地改 `content` / `keywords` 必须看得见」，要动它得连判据一起改，另开一版）。以上全部无 LLM，端到端 judge 仍未重测（口径见 `docs/EVAL-CLAIMS.md`）。

> **0.6.27 里程碑**：这一版治的是**「为一个小动作造一只对象」**——0.6.26 把共现层换成整数词号之后（冷建 135.7→122.8ms 量级），冷建专项 `--cpu-prof` 再点名（10,000 条、300 问、`E:\Temp\cmp\prof27pre`，总采样 **679.1ms**）：`buildSearchIndex` **206.4ms（29.4%）**、`buildCoocSyn` 98.0ms、GC 70.1ms、`tokenizeSegs` 69.7ms、`sessionTopicTerms` 60.1ms、`sigDocHash` **24.0ms**、`bumpIn` 19.7ms。行视图里最贵的几条几乎都不是算法，而是「为一个小动作造一只对象」：①**给一个字分类要先造字符串**——`clsCode(w0 === 1 ? s[i] : s.slice(i, i + 2))`，`s[i]` 每次一只单字符字符串、星外字还要切两只码元，而分类表本来就是按码点数值建的；②**签名每条现造两只闭包**——`sigDocHash` 里的 `put` / `sep`，一万条 = 两万只闭包，content 首尾还各 `slice` 一只临时串；③**会话主题每个 token 两次串哈希**——`tf.get` + `tf.set`（真库几千个词、十万级 token），而且打分与计数挤在同一圈；④**项目层每条造一份「别人」**——`const self = new Set(ws)` + `unionArr.filter(...)`，一万条 = 两万只临时对象 + 每条一次全并集扫描。处方四处、口径一字不改：①**按下标分类**——新增 `clsAt(s, i)`（切词自此不再为每个码点造字符串）：`var c = s.charCodeAt(i);` 直接查同一张 64KB 表，只有「高位代理 + 紧跟低位代理」才 `clsCode(s.slice(i, i + 2))`；`tokenizeSegs` 内层两处（起头 / 往后走）都换成 `clsAt(s, i)` / `clsAt(s, j) === cls`，`s[i]` 与内层 `clsCode(` 从此不再出现在切词里；②**签名混算提到模块级**——`sigMixStr(h, s)` / `sigMixRange(h, s, from, to)` / `sigSep(h)` 三只纯函数，`sigDocHash` 一路 `h = sigSep(sigMixStr(...))`，content 头 40 与尾 40 直接按区间混（`content.slice(...)` 不再出现），算术一位没动所以签名逐位相同；③**会话主题换整数词号 + 两轮**——`tid` / `tById` / `cnt` / `sdf` / `touched`，每个 token 只 `tid.get(t)` 一次，会话切换只复位 `touched` 里的词号，够门槛（≥3 条）的会话只存「触碰序 + 计数」快照，**第二轮**再按最终 `sdf` 定分 `cs[k] * Math.log(1 + total / sdf[ids[k]])`（第一版把打分并进计数圈，`sdf` 未累完就打分，`colddiff27` 直接 35 处不一致，拆两轮后归零）；④**项目层去 self Set**——先判 `onlySelf`（自己的词覆盖整个并集，等价于老写法的 `others.length === 0 → continue`），再按并集顺序走、`if (ws.indexOf(b) >= 0) continue;` 跳掉自己那几个词，并集顺序与跳过位置都没变所以键序逐位相同。读数（同进程新旧交替取中位）：**整趟冷建 119.18 → 114.39ms（−4.0%，21 轮）**，层内隔离 A/B（`node_modules\.tmp-diff\layers27.mjs`，9 轮交替）**`sigDocHash` 18.49 → 3.59ms（−80.6%）**、**`sessionTopicTerms` 11.36 → 8.61ms（−24.2%）**、`buildCoocSyn` 31.7 → 30.01ms（−5.3%）、切词 30,000 串 17.38 → 14.25ms（−18.0%），剖面总采样 **679.1 → 669.5ms**（三次中位）。热查这条读数如实记：单引擎分进程 25 轮 ×4 读到 0.6.26 `1.827/1.803/1.809/1.828` 对 0.6.27 `1.852/1.859/1.849/1.844`（+1.9%），但把 `tokenizeSegs` 换回 0.6.26 写法后差值不变（1.879/1.906 对 1.899/1.907），定点 4 秒热查剖面总采样反而 5,040.5 → 4,994.1ms——判定为噪声带，**这一版没打算动热查，也没据此回头改**；顺带量出下一版的靶子：热查里 `indexSignature` 占 **19~20%**（每次 search 把一万条字段值重比一遍，WeakMap 只省了哈希）。答案一个字节没动：`colddiff27` **462 项 0 不一致**、`tokdiff27` **15,810 项 0 不一致**、`layers27` 四项（`sessionTopicTerms` / `buildCoocSyn` / `sigDocHash` 10,000/10,000 / `tokenize` 30,000/30,000）逐位相同。判据 `tools/probe-cold.mjs` 新增 **C9**（`clsAt` 与「按码点跑 Unicode 正则」的尺子逐下标同值：15 串 · 245 下标 · 13 码点对拍）、`tools/probe-cooc.mjs` 新增 **K10a/K10b**（项目层五处形状 + 五组夹具逐键逐值逐序与朴素尺子相同），旧判据一条没动。

> **0.6.26 里程碑**：这一版治的是**「共现层内部只认词号」**——0.6.25 把共现内层提行之后（冷建 148→143ms 量级），冷建专项 `--cpu-prof` 再点名（10,000 条、三轮清缓存重建，`E:\Temp\cmp\prof26cold`，总采样 **726.6ms**）：`bumpIn` 那 43.8ms 里几乎全部来自共现内层（`:3324`），而整层 `buildCoocSyn` 还占 **87.9ms**，紧随其后的是 `shareHan`（`:3314`）**21.4ms** 与 `pairs.get(a)`（`:3298`）**19.8ms**。病根三条：①**三层表都拿词本身当键**——`pairs` / `projPairs` / `kwDf` 全是 `Map<string, …>`，每写一对 (a,b) 要算两次字符串哈希、读一次再算一次，而这一层的键域只有几百个词，翻来覆去是同一批串；②**共享汉字表是两级 Map**——`Map<string, Map<string, bool>>`，行的身份明明是「第几个词」，却要对行、对列各按串找一次；③**内层热循环还在回表**——`pairs.get(a)` 0.6.25 提走了，`hanMemo.get(a)` 还留在里面。处方四条、口径一字不改：①**进层先发词号**——`const wid = new Map();` + `const wById = [];` + `const idOf = (w) => { let id = wid.get(w); if (id === void 0) { id = wById.length; wid.set(w, id); wById.push(w); } return id; };`，词号按第一次出现的顺序发；②**共享汉字表改下标数组**——`const hanMemo = [];` + `hanRow(a)` 建行 + `hanHas(row, a, b)` 查列（真算时才把词号换回词去调 `coocShareHan(wById[a], wById[b])`），`pairUp` 与项目层都在进 b 循环前 `const rowH = hanRow(a);`，一个 a 只找一次行；③**对内只认词号**——`wordsArr = docs.map((d) => coocWordsOf(d).map(idOf))`，`kwDf` 按词号累加 `kwDf.set(id, (kwDf.get(id) ?? 0) + 1)`；④**出门那一刻换回原词**——`const words = list.slice(0, COOC_TOP_PER_TERM).map((id) => wById[id]); out.set(wById[a], words);`，**必须用 `.map`**：写成 `new Array(k)` + 逐位赋值造出来的是 holey 数组，热路读它要多做洞检查，省下的哈希钱会从这儿漏回去。读数（同进程新旧交替取中位）：**共现层单独建表 40.09 → 29.90ms（−25.4%，`node_modules\.tmp-diff\coocab26.mjs`，15 轮）**、**冷建全量 135.67 → 122.81ms（−9.5%，21 轮）**、冷建专项三轮 150.99/145.9/142.43 → **139.99/127.02/136.59**、总采样 **726.6 → 679.1ms（−6.5%）**，`bumpIn` **43.8 → 8.3ms**、`buildCoocSyn` 87.9 → 72.3ms。热查这条读数要当心：两个引擎的索引同时活着交替测会互相污染（GC / 堆），读出来是 +11~19% 的假退化，建造顺序对调也一样；**单引擎、各自一个进程**才是真值——0.6.25 1.851/1.847ms、0.6.26 1.865/1.827ms，同量级，没动（`node_modules\.tmp-diff\warmone26.mjs`）。答案一个字节没动：`colddiff26` **462 项 0 不一致**、`tokdiff26` **15,810 项 0 不一致**，`probe-cooc` K7b/K8b 与朴素尺子逐键逐值逐序相同（K8b 40 组随机夹具）。判据 `tools/probe-cooc.mjs` **26 条**：K9a 六处形状（词号表 / 按下标发号 / 汉字表下标数组 / 对内只认词号 / 出门换回原词 / 不再 `out.set(a,`）、K9b 表的键与值的每个元素都还是词本身且键集合与朴素尺子相同（旧 K1–K8 一条没动）。**50 支自检 / 3,845 条可执行断言**（`verify.mjs` 另有 `OR086` 六条把 K9 标签、挂线、引擎四处形状、进程内「没有词号漏出来」与「同批文档两次建表逐位相同」、文档与版本钉在一起）。

> **0.6.25 里程碑**：这一版治的是**「共现内层不再回表、成词那一趟不再拼临时串」**——0.6.24 把建索引收成单趟之后（冷建 147–157ms），冷建专项 `--cpu-prof` 再点名（10,000 条、三轮清缓存重建，`E:\Temp\cmp\prof25cold`，总采样 **726.6ms**，0.6.24 是 741.7ms）：榜单上还剩两块「纯记账」的钱——`bumpIn` **58.1ms / 8.0%**，按行摊开是 `vendor/meow-memory/lib/index.js:3307` **43.5ms**（`cur.set(b, (cur.get(b) ?? 0) + w)`）；以及切词链里那条每词一跑的 `/^[a-z]+$/` **8.8ms** 与 `isMostlyLatin` **8.3ms**。病根四条：①**每个词对回表两次**——`pairUp` 的内层每遇到一个 `b` 都要 `pairs.get(a)` 重取一次这一行（同一行在整条内层循环里根本不变），外层取一次就够；②**二元组每对造三只字符串**——汉字段切二元组是 `out.push(prev + cur)`，每个二元组都要拼一只新串，而相邻两码点那一段连续子串本来就在源串里，直接切片即可；③**成词那趟付正则**——「这个词是不是纯小写拉丁字母」每次问都起一次正则引擎，`isMostlyLatin` 还要把整表数完才比；④**每条多造一只数组**——`finishToks(ts.concat(cs))` 为每条正文复制一遍标题词表。处方四条、口径一字不改：①**共现内层提行**——`const ln = list.length;` 与 `const a = list[i];` 提到内层循环外，`let rowA = pairs.get(a);`，内层 `if (rowA === void 0) { rowA = /* @__PURE__ */ new Map([[b, ww]]); pairs.set(a, rowA); } else rowA.set(b, (rowA.get(b) ?? 0) + ww);`，对称侧照旧 `bumpIn(pairs, b, a, ww)`——**建行时机不变**（第一次真要写这一行时才建），键的插入序逐位相同；②**二元组直接切片**——`let ps = i; let k = i + w0; while (k < j) { const w = s.codePointAt(k) > 65535 ? 2 : 1; out.push(s.slice(ps, k + w)); ps = k; k += w; }`，相邻子串拼接恒等于连续切片，**逐位同串**；③**拉丁判据换成按码点判**——`function isLatinToken(t) { const len = t.length; if (len === 0) return false; for (let i = 0; i < len; i++) { const c = t.charCodeAt(i); if (c < 97 || c > 122) return false; } return true; }`，`isMostlyLatin` 边数边判、**过半即早退**（`if (latin * 2 >= ln) return true;`），`normalizeEn` 里的同一道正则也换成这个函数——**JS 的 `$` 是严格串尾**（不像 Python 允许末尾换行），这条被探针当场抓到，写错就会把 `"ab\n"` 判成纯拉丁；④**标题集先取、正文就地接上**——`titleSets[i] = new Set(finishToks(ts));` 提到拼接之前，关键词成词的 `extra` 直接 `for (let k = 0; k < extra.length; k++) ts.push(extra[k]);` 推进同一只数组，收尾 `plainToks[i] = finishToks(ts);`。读数（同进程新旧交替 15 轮取中位，`node_modules\.tmp-diff\warmab25.mjs`）：**冷建 154.38 → 139.32ms（−9.8%）**、冷建专项三轮 151.0/145.9/142.4 → **149.4/145.9/142.4**、总采样 **741.7 → 726.6ms（−2.0%）**，`bumpIn` **58.1 → 43.8ms**、`/^[a-z]+$/` **8.8 → 0**、`buildSearchIndex` 190.0 → 177.1；热查 2.122 → 1.894ms（这条链本版没动，属抖动）。答案一个字节没动：新旧 `buildSearchIndex` 全字段对拍 **462 项 0 不一致**（`node_modules\.tmp-diff\colddiff25.mjs`，比 `plainToks` / `docToks` / `avgdl` / `bodyLen` / `df` / `tf` / `postings` / `coocSyn` 键序 / `coocForms` / `hayAt`）；切词链 **15,810 项 0 不一致**（`node_modules\.tmp-diff\tokdiff25.mjs`，含 `isLatinToken` 与 `/^[a-z]+$/` 的 16 例边角：空串、大小写、`ab\n`、`ab\r\n`、首尾空格、`é`、`𠀀`、`a-b`）。判据 `tools/probe-cold.mjs` 从 6 条扩到 **9 条**：C0 形状加「标题集先取再并正文」「词表就地接上正文」两件、C6 加「二元组按连续切片」、**新增 C8 成词那一趟**（形状四件：按码点判 / 不再出现拉丁正则 / 严格串尾 / 过半即早退；行为拿正则版参考实现跑 **261 例 0 不一致**）；`tools/probe-cooc.mjs` 从 22 条扩到 **24 条**：**K8a** 共现内层提行六件形状（提行 / 行复用 / 首写才建行 / 正向不再 `bumpIn` / 对称侧照旧 / 长度提行）、**K8b** 40 组 seeded 随机夹具与「朴素尺子」逐键逐值逐序相同（LCG `0x5eed25`，每条 keywords 先去重——尺子没过引擎那层关键词去重，不去重就会在**同分并列的先后**上假红）。**50 支自检 / 3,837 条可执行断言**（`verify.mjs` 另有 `OR085` 七条把 K8 / C8 标签、挂线、引擎里的六件形状、进程内 16 例与 10 组早退对拍、标题集与关键词两路口径、文档四处在位一起钉住）。以上全部无 LLM，端到端 judge 仍未重测（口径见 `docs/EVAL-CLAIMS.md`）。

> **0.6.24 里程碑**：这一版治的是**「建索引不再回头查第二次」**——0.6.23 把共现层收干净之后，冷建专项 `--cpu-prof` 再点名（10,000 条、三轮清缓存重建 + 一趟预热，约 4 次建索引，`E:\Temp\cmp\prof23cold\CPU.20261124.114729.4304.0.001.cpuprofile`，总采样 **819.6ms**）：贵的挪到了**倒排主循环与切词的第一行**——`buildSearchIndex` **240.6ms / 29.4%**、`sessionTopicTerms` **83.9ms**、`tokenizeSegs` **76.9ms**、GC **73.3ms**，按行摊开是 `vendor/meow-memory/lib/index.js:3447` **36.0ms**（`df.set(t, (df.get(t) ?? 0) + 1)`）、`:3474` **26.5ms**（收尾那趟 `const p = postings.get(t)`）、`:3476` **22.3ms**（`p.t.push(...)` 里两趟 `Set.has`）、`:3446` **21.2ms**（`m.set(t, 1)`）、`:2017` **21.5ms**（会话主题 `tf.set`）、`:2018` **16.1ms**（`if (stamp.get(t) !== ord)`）、`:1681` **38.5ms**（切词 `Array.from(text.normalize("NFKC"))`）。病根三条：①**「第一次见」被记三遍**——一个（条, 词）对首见要付 `m.get` 判首见、`df.get` + `df.set` 数条数、`postings.get` 取条目四笔哈希，而 `df[t]` 与 `postings[t].d.length` 恒等（两边都只在首见 +1），df 是白记一遍；②**收尾那趟回头看第二次**——落 `p.f` / `p.t` 时按词再 `postings.get(t)` 一次，只为拿首见那一瞬间手里就已经有的指针；③**切词把整串拆成一堆单字符**——`Array.from` 只为按下标判类，一万条 × 三字段 × 每字段三十字上下，单字符字符串与随后的 `slice` / `join("")` 全是白造，还都变成 GC 的账；顺带**会话主题的戳表是第二本账**（`tf` 每跨一个会话就是新的，再单独维护 `stamp` + `ord` 判「这个词这个会话第一次见」）。处方三条 + 一条、索引内容一字不改：①**倒排条目当场记住**——`const refs = postings === null ? null : [];`，首见时 `refs[refN++] = p;`（下标正好等于 `m` 的插入序），收尾那趟 `const p = refs[k++];` 直接取、不再回查；`refs` 是**同一只数组、每换一条只把 `length` 归零**（不为一万条各配一只小数组，那笔分配会把省下的哈希钱吃回去）；②**df 由倒排长度摊出来**——`if (postings !== null) for (const [t, p] of postings) df.set(t, p.d.length);`，首见那一段不再每次 `df.get` + `df.set`；关掉倒排（`opts.inverted === false`）那条支路保留内联计数；③**切词改成按下标走**——`codePointAt` 判码点宽度（`> 65535 ? 2 : 1`），段边界按「连续同类码点」推进，`s.slice(i, j)` 直接切，汉字段仍在段内按码点两两成词；④**会话主题借 tf 判重**——`const c = tf.get(t); if (c === void 0) { tf.set(t, 1); sessDf.set(t, (sessDf.get(t) ?? 0) + 1); } else tf.set(t, c + 1);`，`stamp` 与 `ord` 一起消失（不足门槛的会话只借 tf 当判重账、不登记进 `tfBySess`）。**为什么逐位不变**：`m` 的每个键都对应一次首见、首见必然 `refN` +1，所以 `for (const [t, v] of m)` 走到第 k 个键正好是 `refs[k]`；`df[t] === postings[t].d.length` 是恒等式（`d` 只在首见 push 一次，df 也只在首见 +1，键序两边都是首次出现顺序）；切词的语义由分类函数定义，`Array.from` 一个元素 = 一个码点，下标版用 `codePointAt` 判宽 + `slice` 取同一段，孤立代理项两边都是「宽度 1」。读数：冷建同进程 7 轮交替中位 **174.46 → 149.27ms（−14.4%）**、官方表 `coldMs` 三趟 168.05 / 170.35 / 175.00 → **147.51 / 146.68 / 157.09**、`totalMs` 724.2 / 785.9 / 726.5 → **637.1 / 617.1 / 622.7**、冷建专项总采样 **819.6 → 741.7ms（−9.5%）**；函数级 `tokenizeSegs` 87.1 → **61.7ms**、`sessionTopicTerms` 83.9 → **54.7ms**、`buildSearchIndex` 240.6 → **195.8ms**；热查 1.892 → 1.916ms（噪声内，索引内容逐位相同、工总量不变）。答案一个字节没动：`final.mjs` 与 v0.5.0 逐行一致（照抄 0.921 / 换说法 0.417 / 时间锚 0.500、两条 `#2 → #1`），`ab22.mjs` 1,986 题 0 mismatch，`colddiff24.mjs` **462 项 0 mismatch**，`tokdiff24.mjs` **15,810 项 0 mismatch**（37 条刁钻串 + 7,868 条 LoCoMo 真语料）。判据 `tools/probe-cold.mjs` 加 **C6 / C7**（6 → 8 条）：C6 切词逐位（52 例 · 440 token）+「不再造字符数组」形状、C7 df 摊出来（df 恒等于倒排长度、与关掉倒排那条支路逐位相同、`f`/`t` 与 `d` 同下标、每条只回查一次倒排）；`verify.mjs` 加 `OR084` 六条（探针在位 / 引擎五件 / 进程内切词逐位 + 星外二元组 / 进程内 df 恒等与开合支路一致 / 文档在位 / 版本号）。

> **0.6.23 里程碑**：这一版治的是**「共现表与会话主题不再白跑一遍」**——0.6.22 把切词链收干净之后，冷建专项 `--cpu-prof` 再点名（10,000 条、三轮清缓存重建 + 一趟预热，约 4 次建索引，`E:\Temp\cmp\prof23cold\CPU.20261124.114408.2028.0.001.cpuprofile`，总采样 **970.5ms**）：剩下的贵处全落在**共现自学习与会话主题**——`bumpIn` **114.2ms / 11.8%**、`sessionTopicTerms` **94.3ms / 9.7%**、`buildCoocSyn` **85.9ms / 8.9%**、`coocShareHan` **76.4ms / 7.9%**，按行摊开是 `vendor/meow-memory/lib/index.js:3257` **81.1ms**（`cur.set(b, (cur.get(b) ?? 0) + w)`）、`:3244` **39.2ms**（`for (const ch of a) if (b.includes(ch))` 逐字找共享汉字）、`:3243` **37.1ms**（两条 `/[\u4e00-\u9fff]/.test`）、`:1992` **38.7ms**（会话主题为 `sessDf` 单独走一遍全部 token）、`:3255` **30.9ms**（`const cur = map.get(a)` 回表）。病根三条：①**同一个词对被反复判「共享汉字」**——`coocShareHan(a, b)` 是纯函数，可项目层里「本条文 × 项目并集里的别的词」这一圈会让同一对词被重算几十次，每次两条正则加一趟逐字包含；②**每条的词表在同一趟里解了两遍**——同条层 `pairUp(coocWordsOf(d))` 一遍，项目层 `byProject` 又 `coocWordsOf(d)` 一遍，keywords 是逗号串 / JSON 串时等于同一份字符串解析两遍；③**会话主题把同一批 token 走了两趟**——第一趟只为算「这个词跨了几个会话」（每会话先造一个 `Set` 再去重），第二趟才按会话累词频，两趟读的是同一个 `docToks[i]`。处方三条 + 一条、口径一字不改：①**共享汉字按词对记忆一次**——`const hanMemo = new Map();` 配 `shareHan(a, b)` 闭包（miss 才算一次 `coocShareHan`、结果写回 `hanMemo.get(a)` 那一行），两层都改走这个闭包，**表里只存布尔**、降权值仍由调用点给基数（同条 `COOC_W_SAME`=2 / 项目 `COOC_W_PROJ`=1）——权重进了记忆表，两层就再也分不出级；②**每条的词表只解一遍**——`const wordsArr = docs.map((d) => coocWordsOf(d));` 提到两个循环之前，同条层与项目层都改下标循环读 `wordsArr[i]`；③**项目层内层提行**——`let rowA = projPairs.get(a);` 在 `b` 循环外取一次，循环内 `if (rowA === void 0) { rowA = new Map([[b, ww]]); projPairs.set(a, rowA); } else rowA.set(b, (rowA.get(b) ?? 0) + ww);`，对称侧照旧 `bumpIn(projPairs, b, a, ww)`——**建行时机不变**（第一次真要写这一行时才建），所以键的插入序与老写法逐位相同；④**会话主题一趟算完**——`sessDf` 与 `tf` 吃同一批 token 合成一趟，判重不再每会话造 `Set`，改成一张带会话序号的戳表 `if (stamp.get(t) !== ord) { stamp.set(t, ord); sessDf.set(t, (sessDf.get(t) ?? 0) + 1); }`（一个 `Map` 顶掉 N 个 `Set`），排名循环改成 `const tf = tfBySess.get(sess); if (tf === void 0) continue;`，`ranked` 表达式仍是 `f * Math.log(1 + total / (sessDf.get(t) ?? 1))` 一字未动。**为什么逐位不变**：`coocShareHan` 是纯函数，只看两个字符串、与顺序和调用次数无关；提行不提前也不延后建行，`out` 的键序（`new Set([...pairs.keys(), ...projPairs.keys()])`）就照旧；`stamp` 用会话序号而不是布尔，一个词在同一会话里出现多少次只加 1，跨会话判据仍是「会话数」不是「出现次数」。读数（同进程新旧交替 7 轮取中位，`node_modules\.tmp-diff\warmab23.mjs`）：**冷建 201.06 → 177.21ms（−11.9%）**、热查 **1.813 → 1.864ms**（噪声内）；官方表 `coldMs` **204–221ms → 168–175ms**；冷建专项总采样 **970.5 → 819.6ms（−15.5%）**，`bumpIn` 114.2 → 53.1、`coocShareHan` 76.4 → `shareHan` 26.7、`buildCoocSyn` 85.9 → 71.4、`sessionTopicTerms` 94.3 → 83.9。答案一个字节没动：LoCoMo 全部 10 个样本、5,882 条轮次、**1,986 问**逐问比对新旧引擎 top-20 —— **0 处不同**（`E:\Temp\cmp\ab22.mjs`）；新旧引擎全字段对拍 **462 项 0 不一致**（`node_modules\.tmp-diff\colddiff23.mjs`，比的是 `coocSyn` 键序、`docToks`、`postings`、`tf`、`df`、`titleSets`、`kwSets`、`hayAt`）；真库 52 问三档 0.921 / 0.417 / 0.500 与两条 #2→#1 位移照旧。判据 `tools/probe-cooc.mjs` 加 **K7 四档**（18 → 22 条）：K7a 词表只解一遍（`keywords` 写成 getter 数次数，老写法 4 次、新写法 2 次）、K7b 共现表与一把「朴素尺子」逐键逐值逐序相同（4 组夹具）、K7c 会话主题一趟算完后仍按「跨几个会话」走（够 3 条的会话每条追加同一串、不足 3 条不追加）。**50 支自检 / 3,814 条可执行断言**（`verify.mjs` 另有 `OR083` 六条把 K7 标签、挂线、取根例外、引擎七件形状、进程内 getter 计次、进程内会话主题差分与文档四处一起钉住；本版不加新套件）。以上全部无 LLM，端到端 judge 仍未重测（口径见 `docs/EVAL-CLAIMS.md`）。

> **0.6.22 里程碑**：这一版治的是**「同一批字段不再切两遍」**——0.6.21 把词法分类换成 BMP 表之后，`--cpu-prof` 再点名（10,000 条 / 300 问，单次 2.00ms，`E:\Temp\cmp\prof21\CPU.20261124.103136.2816.0.001.cpuprofile`，总采样 **1,337.0ms**）：热查那条链已经压到 2ms 上下，剩下的贵处全在**冷建**——`buildSearchIndex` **138.3ms / 10.3%**、`bumpIn` 65.8、`buildCoocSyn` 43.0、`coocShareHan` 29.7，按行摊开是 `vendor/meow-memory/lib/index.js:3331` **23.1ms**、`:3370` **21.0ms**（`m.set(t, (m.get(t) ?? 0) + 1)`）、`:3397` **17.8ms**（`postings.get(t)`）、`:3373` **13.6ms**（`df.set`）、`:3399` **11.5ms**（`p.t.push` 的字段位）。病根两条：①**同一批字段被切了两遍**——content 为 `plainToks` 切一遍、为 `bodyLen` 又切一遍，title 为 `plainToks` 切一遍、为 `titleSets` 又切一遍，keywords 在 `kwToks` 与 `kwSets` 两处写着一字不差的两份表达式；②**每条配一个 `seen` Set**——每个（条, 词）对要多付 `seen.has` + `seen.add` 两次哈希，只为回答「这个词在这条里是不是第一次出现」。处方两条、口径一字不改：①**把切词拆成两段**——`tokenizeSegs(text)` 是原来那个逐码点循环（纯函数，只负责切段），`finishToks(list)` 是成词那一趟（`isMostlyLatin` 判整表成分、再决定要不要英文化），`tokenize` 退成一行包装 `return finishToks(tokenizeSegs(text));`；建索引时 title / content **各只 `tokenizeSegs` 一次**，`plainToks[i]`、`bodyLen[i]`、`titleSets[i]` 三处全在这两份分段上就地成词（`const body = finishToks(cs);` → `plainToks[i] = finishToks(ts.concat(cs))`），keywords 也只成词一趟给 `kwFlatArr`，`kwSets` / `kwToks` 都从它派生；②**`seen` 退场，首见判据换成 `m.get`**——`const cur = m.get(t);` 为 `void 0` 就是第一次（写 `m.set(t, 1)`、记 `df`、铺 `postings`），否则 `m.set(t, cur + 1)`；关键词支路同理，首见写 `kwTfW` 而不是 1。**为什么逐位不变**：`tokenizeSegs` 是纯函数、空格与标点都是 `skip` 不跨词合并，所以「先切后拼」与「先拼后切」逐 token 相同；成词那一趟看**整表成分比例**，只能在拼好的整表上跑一次——**这是本版踩到的唯一的坑**：第一版实现直接逐段 `tokenize` 再 concat，被新旧对拍当场抓出 52 处不一致（`avgdl 14.6 vs 14.5`、doc#6 `keywords,as,string` vs `keyword,string`），因为标题单看是 mostly-Latin（停用词被砍、词尾被归一），拼上中文正文之后就不是了；`m` 里「键不存在」等价于「这个词在这条里第一次出现」（两次写入都是 `m.set`，只增不减），所以 `seen` 是纯冗余。读数（同进程新旧交替 9 轮取中位，`node_modules\.tmp-diff\warmab22.mjs`）：**冷建 236.28 → 200.3ms（−15.2%）**、热查 **1.849 → 1.878ms（噪声内，不退化）**；官方表 `coldMs` 233.5 → **204–221ms**、总采样 **1,337.0 → 1,254.2ms（−6.2%）**，`buildSearchIndex` 138.3 → 135.2、`bumpIn` 65.8 → 64.0，多出一个 `tokenizeSegs` 43.2ms（原来那 138.3 里的切词搬过来的）。答案一个字节没动：新旧 `buildSearchIndex` 对拍 **11 轮 277 项检查 0 不一致**（10 条合成 + **1,451 条 LoCoMo 真实 doc** × 9 组开关 + 2 组真实库，比对 `plainToks` / `docToks` / `avgdl` / `bodyLen` / `avgBody` / `df` / `tf` / `kwToks` / `kwTfW` / `titleSets` / `kwSets` / `postings` / `coocSyn` / `coocForms` 与每条 `hayAt`）；LoCoMo locomo10 全部 10 个样本、5,882 条、**1,986 问**逐问比对新旧引擎 top-20 —— **0 处不同**（`E:\Temp\cmp\ab22.mjs`）；真库 52 问三档 0.921 / 0.417 / 0.500 与两条 #2→#1 位移照旧。判据 `tools/probe-cold.mjs` **6 条**：C0 形状十一件（分段函数 / 成词函数 / `tokenize` 仍是一行包装 / 单趟三张表 / `bodyLen` 与 `plainToks` 就地 / 标题集合就地 / keywords 只成词一趟 / `seen` 已删 / 首见改用 `m.get` / 不再重切字段）/ C1 分段可交换 14 对逐 token 相同 / C2 成词可交换 14 对逐 token 相同（含「逐段成词会变短」的混排反例，5 对 mostly-Latin）/ C3 五张表（`plainToks` / `bodyLen` / `titleSets` / `kwSets` / `kwToks`）与老表达式 12 条 × 4 支路逐条相同 / C4 确定性（连查两次与 `cache:false` 两条路回执相同）/ C5 退化 11 例（空串 / `null` / emoji / 星外字 / 全角 / 纯停用词 / 逗号串 / JSON 串关键词）。**50 支自检 / 3,809 条可执行断言**（`verify.mjs` 另有 `OR082` 六条把 C0–C5 标签、挂线、引擎里的十一样、进程内分段与成词两路对拍、文档钉在一起）。

> **0.6.21 里程碑**：这一版治的是**「词法分类不再逐字符跑正则」**——0.6.20 把签名校验换成对齐行缓存之后，`--cpu-prof` 再点名（10,000 条 / 300 问，单次 2.04ms，`E:\Temp\cmp\prof20c\CPU.20261124.095937.14676.0.001.cpuprofile`，总采样 **1,433.5ms**）：按行摊开，`classify` 的两行占了 `vendor/meow-memory/lib/index.js:1631` **71.4ms** + `:1632` **16.2ms** = **88.7ms / 6.2%**。它干的事只是「这个码点是汉字、是字母数字、还是标点」——每问一次要过 `CJK.test(cp)` 与 `WORD.test(cp)` 两道 **Unicode 属性正则**，而建库时一万条正文、每问若干次，过的全是同一批码点。根因：分类结果只由码点决定，是个**纯查表问题**，却在热路上每次重跑正则引擎。处方两条、口径一字不改：①**BMP 表**——`const CLS_SKIP = 0;` / `CLS_CJK = 1` / `CLS_WORD = 2` 三档，`buildClsBmp()` 把 0x0000–0xFFFF 拼成一个大串（65,536 个码点），再用**那两条正则自己**扫出连续段 `fill` 进 `new Uint8Array(65536)`（`new RegExp(CJK.source + "+", "gu")` 填 1，`WORD.source + "+"` 只补还是 0 的格子）——**语义等价是构造出来的，不是手抄区间猜出来的**；②**惰性建一次**——`var clsBmp = null;`，`clsCode(cp)` 里 `cp.length === 1` 走 `t[cp.charCodeAt(0)]`，星外码点与孤立代理项仍走原正则，表在第一次分类时才建（一次 64KB、实测 **3.5ms**，此后一次下标取数）；`tokenize` 里改吃数值（`cls === CLS_SKIP` / `cls === CLS_CJK`），不再比字符串，`classify(cp)` 留成 `'cjk'/'word'/'skip'` 的字符串包装（对外名不变）。**为什么逐位不变**：表就是用旧那两条正则扫出来的，且优先级照旧（先 cjk 后 word，word 只补空格）——`tools/probe-lex.mjs` 把**全 1,112,064 个码点**（0x0000–0x10FFFF，跳过代理区）逐点与旧正则对拍，**0 处不同**。读数（10,000 条同构语料 / 300 问，三次取中位）：`search` **2.04 → 2.00ms（−2.1%，相对 0.6.12 的 27.38ms 是 −92.7%）**、`searchAdaptive` **2.59 → 2.53ms（−2.5%）**、**冷建 292 → 233.5ms（−20%）**、总采样 **1,433.5 → 1,337.0ms（−6.7%）**，`classify` 从前 20 名掉出去。答案一个字节没动：LoCoMo locomo10 全部 10 个样本、5,882 条轮次、**1,986 问**逐问比对新旧引擎 top-20 —— **0 处不同**（`E:\Temp\cmp\ab20.mjs`）；真库 52 问三档 0.921 / 0.417 / 0.500 与两条 #2→#1 位移照旧。判据 `tools/probe-lex.mjs` **6 条**：L0 形状（三档常量 / 惰性表 / 表由两条正则扫出 / 单码点快路 + 星外退路 / `tokenize` 已改数值比较且不再调 `classify` / `classify` 仍是字符串包装）/ L1 **全 1,112,064 码点逐点相同** / L2 表本身 65,536 格与两条正则**逐格一致**（skip 15,356 / cjk 28,789 / word 21,391）、建两次逐格相同 / L3 切段逐串相同（全角、半角片假名、々/ー、emoji、星外字、孤立代理项、空串、单字，14 串）/ L4 惰性只建一次（模块起来时 `null`、首调建好、此后 identity 不变）/ L5 退化（空串 / 纯标点 / 单字 / 星外字 / 孤立代理项与参考同输出）。**49 支自检 / 3,797 条可执行断言**（`verify.mjs` 另有 `OR081` 六条把 L0–L5 标签、挂线、引擎里的表与快路、进程内全码点对拍、切段对拍与文档钉在一起）。

> **0.6.20 里程碑**：这一版治的是**「签名校验不再查 WeakMap」**——0.6.19 把定档排序换成桶计数排序之后，`--cpu-prof` 再点名（10,000 条 / 300 问，单次 2.52ms，`E:\Temp\cmp\prof20d\CPU.20261124.100100.1864.0.001.cpuprofile`，总采样 **1,624.0ms**）：热路第一名换成了 `sigDocOf`——**265.5ms / 16.4%**。它干的事只是「问一遍：这张库还是刚才那张库吗」，每条记忆比八个字段（`id` / `updated_at` / `updatedAt` / `content` / `title` / `source_session` / `project` / 关键词），而比之前还要先 `WeakMap.get(d)` 把上次那份条级记录取回来——**10,000 条的库就是每问 10,000 次哈希表查找**，可同一个数组第 2 次进来时这些位置一模一样。根因：这里要的是「按下标取上一次的结论」，付的却是「按对象查哈希表」的钱。处方两条、口径一字不改：①**对齐行缓存**——`const SIG_ROW_CACHE = new WeakMap();` 存 `{ n, visits, row }`，`row = new Array(n)` 与文档下标一一对齐，行里放的就是原来 `SIG_DOC_CACHE` 那份条级记录；校验还是逐字段比（外加关键词逐元素比），只是把「查表」换成「按下标取」（`sigDocOfRow(row, i, d)`）；②**只在第 2 次访问才铺行**（`if (slot.row === null && slot.visits >= 2) slot.row = new Array(n);`）——调用方每次新建数组时（真库里很常见）多铺一张一万格的空表纯属反过来变慢，所以首访只记一格计数、不分配；实测「每次新建数组」那条路 **2.58 → 2.60ms**（噪声内，不退化）。**为什么逐位不变**：行缓存只换「取值方式」不换「合并顺序」——`h ^= …; h = Math.imul(h, 16777619) >>> 0;` 仍按文档顺序逐条合并，行命中的计数照旧 `hashed++` / `reused++`，非标量字段与非标量关键词的条目行里留空、照旧现算，所以 `verify.mjs` 钉着的 calls 2 / 复用 1 / 重算 1 与 `probe-signature` / `probe-verbatim` 一起过。顺带把 `searchIndexOf` 里「一问算两遍签名」收成一遍（`const sig = indexSignature(docs);` 之后 `indexPathKey(docs, opts, sig)` 与 `given.__sig === sig` 共用）。读数（10,000 条同构语料 / 300 问，三次取中位）：`search` **2.52 → 2.04ms（−19.0%，相对 0.6.12 的 27.38ms 是 −92.5%）**、`searchAdaptive` **3.51 → 2.59ms（−26.1%）**、总采样 **1,624.0 → 1,433.5ms（−11.7%）**、`sigDocOf` 从前 20 名掉出去（它的活并进 `indexSignature`，116.3ms / 8.1%）。答案一个字节没动：LoCoMo locomo10 全部 10 个样本、5,882 条轮次、**1,986 问**逐问比对新旧引擎 top-20 —— **0 处不同**（`E:\Temp\cmp\ab20.mjs`）；真库 52 问三档 0.921 / 0.417 / 0.500 与两条 #2→#1 位移照旧。判据 `tools/probe-sigrow.mjs` **6 条**：R0 形状八件（侧表 / 取行 / 首访不铺 / 行内校验 / 行命中计数 / 两路合并 / 非数组旧路）/ R1 行缓存那一趟与「每次新建数组」那一趟 **4,018 次对拍逐位相同**（含随机改内容 / 标题 / 项目 / 关键词 / 时间 / 换顺序）/ R2 计数口径（同一数组连算两次 vs 两次都新建数组：calls 2 / hashed 400 / reused 200 / rebuilt 200，两路相同）/ R3 八种改法必被看见（改正文 / 标题 / 项目 / 关键词 / 时间、换顺序、删一条、加一条）/ R4 三次一致、副本同签名 / R5 脏值两路同签名（`null` / `undefined` / 字符串 / 数字 / 关键词里塞对象）。**48 支自检 / 3,785 条可执行断言**（`verify.mjs` 另有 `OR080` 六条把 R0–R5 标签、挂线、引擎里的侧表与两路合并、进程内两路签名对拍、计数口径与文档钉在一起）。

> **0.6.19 里程碑**：这一版治的是**「定档不再排序」**——0.6.18 把候选集换成位图之后，`--cpu-prof` 再点名（10,000 条 / 300 问，单次 2.98ms，`E:\Temp\cmp\prof19\CPU.20261124.091907.2820.0.001.cpuprofile`，总采样 **1,678.4ms**）：热路第二名还是 `setBandsByThreshold`——**235.6ms / 14.0%**，而按行摊开，最贵的一行是 `vals.sort()`，**164.9ms**，占这个函数七成。它干的事是「把一万条 raw 从大到小走一遍、每遇到「< 0.85 × 上一个锚点」就开新档」，可**锚点链只用到排序后的不同值**，却先替一万条付了整整一趟比较排序。根因：定档要的是「从大到小扫」，不是「全序」。处方三条、口径一字不改：①**桶键取位模式的高 32 位右移 16 位**——非负有限 double 的 IEEE 位模式与数值同序，`rawkBucketOf(v)` 就是 `rawkBitsU[1] >>> 16`（16 位桶 = 6.25% 宽，同桶任意两值比值 ≥ **0.941** > `1 - IMP_BAND = 15%`，所以**同桶最多落一个锚点**，桶内不必排、取最大值就够）；②**计数排序攒段 + 沿桶号从高到低走一趟**——先把每个值按桶号攒进连续区间（`out[rawkHist[rawkBucketOf(v)]++] = v;`），再逐个桶扫自己的分段，取「< `anchor < 0 ? Infinity : IMP_BAND * anchor`」的最大值当锚点；③**桶 0 特判**——0 与全部次正规数同在一个桶里、相对跨度无上界，单独把该段 `sort()` 再走链（语料跨 1e±300 时靠它才对得上）。**退路**：本机若不是小端（`RAWK_LE` 为假）位模式与数值不再同序，直接 `vals.subarray(0, n).sort()` 走老链——**只排前 n 个**，因为缓冲是复用的，尾巴上是上一轮残值。**为什么逐位不变**：锚点链的定义一个字没改（还是「从大到小、遇到 < 0.85×上一锚点就开档」），桶只改「读值的顺序」；同桶不可能有第二个锚点，桶内取的是最大值而不是排序结果；桶 0 那一桶就是真排序。读数（10,000 条同构语料 / 300 问，三次取中位）：`search` **2.98 → 2.52 ms（−15.4%，相对 0.6.12 的 27.38ms 是 −90.8%）**、`searchAdaptive` **4.105 → 3.51 ms（−14.5%）**、`setBandsByThreshold` **235.6 → 74.0 ms（14.0% → 4.9%）**、新函数 `anchorChainOf` 自己只 28.5ms（1.9%）、总采样 **1,678.4 → 1,520.9ms（−9.4%）**，冷建 292–299ms（同量级）。答案一个字节没动：LoCoMo（1,531 问）hit@1 0.3932 / hit@5 0.6192 / hit@10 0.6924 / hit@20 0.7511 / MRR 0.4958 / recall@20 0.6322 / 空回 0.0000，真库 52 问三档 0.921 / 0.417 / 0.500 与两条 #2→#1 位移，**全部逐位不变**。判据 `tools/probe-band.mjs` **7 条**：B0 源码形状（桶常量 / 计数 / 攒段 / 阈值走链 / 桶 0 特判 / 小端退路只排前 n 个，且**阈值路径里 `vals.sort();` 已退场**——查带分号的真实调用，不看注脚）/ B1 与「全量排序 + 阈值链」**500 组随机语料逐位相同**（含 0、重复、次正规数 5e-324、跨 1e±300）/ B2 同桶任意两值比值 ≥ `IMP_BAND`（4,000 样本 870 桶，最坏 0.943627）/ B3 退化语料（全 0 / 全相同 / 单值 / 0 与次正规数 / 空手）/ B4 定档逐条对拍 200 组（参考实现 = `setBandsBySort` 的字面翻译，不是「数一遍锚点」）+ 指认条目不进阈值链 / B5 复用缓冲不串味（先跑 300 条再跑 3 条）/ B6 桶号事实（0 与 5e-324 → 桶 0、1.0 → 16368、桶号随值单调不减、小端在位）。**47 支自检 / 3,773 条可执行断言**（`verify.mjs` 另有 `OR079` 五条把 B0–B6 标签、挂线、引擎里的桶链七件与「阈值路径无全量排序」、进程内三组语料对拍、文档与版本地板钉在一起）。

> **0.6.18 里程碑**：这一版治的是**「候选集不再用 Set」**——0.6.17 把命中对象改成先瘦后水化之后，`--cpu-prof` 再点名（10,000 条 / 300 问，单次 3.49ms，`E:\Temp\cmp\prof18\CPU.20261124.084104.8340.0.001.cpuprofile`，总采样 **1,678.4ms**，0.6.17 是 1,808.2ms）：榜单前面几块都是「每问 × 万条」的固定触碰成本，而**候选集的建法**还在付一个不必要的价钱——倒排通道要先把「问句词（与扩词）命中过的条目」并成一个集合，老实现是 `new Set()` 加两轮 `set.add(di)`、再用 `for (const di of candSet)` 遍历，行级自证 **137.4ms / 7.6%**（`(anon)@vendor/meow-memory/lib/index.js:3626`），紧随其后的 `scoreCandSet` 还有 **112.2ms**（集合迭代 + 每条再查一遍 Map）。根因：这里要的只是「下标 → 在不在」的一对一问询和「按首见序攒成一张表」的两件事，哈希集合两件都干得比数组贵。处方两条、口径一字不改：①**去重换成位图**——`const candAt = postings === null || verbOn ? null : new Uint8Array(docs.length);`，两处去重逐字为 `if (candAt[di] === 0) { candAt[di] = 1; candList.push(di); }`（问句词一段、`synOf` 扩词一段）；②**候选表按首见序攒**——`const candList = candAt === null ? null : [];`，`scoreCandSet` 里改成 `for (let ci = 0; ci < candList.length; ci++) { const di = candList[ci];`，`kDen` / `cvrOf` / `candArr` 与两处「首趟 / 换尺子那趟」的判空一律改判 `candList === null`。**退路一个字没动**：倒排关掉（`opts.inverted === false`）或问句带标识符（`verbOn`）时 `candAt` 为 `null`，直接走全库扫描。**为什么逐位不变**：首见序就是 Set 的插入序，所以 `candArr` 的铺法、扫描顺序、浮点加法顺序、回执顺序全都还是老样子；位图只承担「见过没有」，不承担顺序。读数（10,000 条同构语料 / 300 问，三次取中位）：`search` **3.49 → 3.01 ms（−13.7%，相对 0.6.12 的 27.38ms 是 −89%）**、`searchAdaptive` **4.568 → 4.54 ms**、总采样 **1,808.2 → 1,678.4ms（−7.2%）**，候选集那段已从前 20 名掉出去。答案一个字节没动：LoCoMo（1,531 问）hit@1 0.3932 / hit@5 0.6192 / hit@10 0.6924 / hit@20 0.7511 / MRR 0.4958 / recall@20 0.6322 / 空回 0.0000，真库 52 问三档 0.921 / 0.417 / 0.500 与两条 #2→#1 位移，**全部逐位不变**。判据 `tools/probe-cand.mjs` **6 条**：C0 源码七件（位图 / 候选表 / 两处去重 / 下标循环 / 两处判空 / **候选集段内**没有 `new Set()` 与 `set.add(`——别的算法仍在用 Set，所以要把查找范围切到候选集那一段）/ C1 位图并集与 Set 并集 200 组随机倒排逐位对拍 / C2 倒排开着与关着 6 问逐位相同（两条独立实现互相验）/ C3 同义扩词那条路真的被走到（开桥 `trimmed` 1、关桥 `undefined`，且**条与序**不变——分数本来就该变，桥会给「keywords 里有该词」的条目加 `synW × sat(f)`）/ C4 空手问句不留 NaN / C5 300 条 × 30 问两路仍逐位相同（含自适应换尺子那趟）。**46 支自检 / 3,761 条可执行断言**（`verify.mjs` 另有 `OR078` 五条把 C0–C5 标签、挂线、引擎里的位图与候选表、两处去重与两处判空、候选集段无 Set、进程内两路对拍与文档钉在一起）。

> **0.6.17 里程碑**：这一版治的是**「命中对象先瘦后水化」**——0.6.16 把打分改成顺倒排累加之后，`--cpu-prof` 再点名（10,000 条 / 300 问，单次 8.35ms，`E:\Temp\cmp\prof17\s17.cpuprofile`，总采样 **1,808.2ms**，0.6.16 是 3,295.9ms）：`search` 自证从 48.0% 掉到 **9.0%**，而按行摊开，剩下的最贵几行不再是算法，是**回执对象的字面量本身**——`vendor/meow-memory/lib/index.js:3858-3883` 那条十四字段的 `hits.push({...})` 连同四个条件展开 spread，行级各 **134–176ms**、合计约 **1.07s / 300 问**，占 `search` 自证的三分之二。根因：扫描期给每条 raw>0 的候选都建一个完整命中对象（`level` / `title` / `content` / `importance` / 五个可选字段透传，还有 `explain` 的大块展开），可 `bandize` / `trimByBand` 最后只留前 k 条——**为注定被丢掉的候选付了整份对象钱**。处方三条、口径一字不改：①**扫描期只铺定档要用的六样**（`_subj` / `_raw` / `cover` / `id` / `updated_at` / `score`）加一个下标 `_di`——档位与定序只吃这几样（并列时比更新时间与 id 字典序），`leanHit = opts.explain !== true && opts.keepBand !== true` 时走瘦路；②**截断之后再水化**：`trimByBand` 拿到的 k 条按 `matHitOf(h, di)` 原地换回完整对象，键序与原字面量逐字一致（`_subj` → `cover` → 可选 `anchored` → `id` → `level` → `title` → `content` → `importance` → `updated_at` → 五个可选字段 → `score`），`score` 直接取瘦对象上那份（它已经被标识符补分、层级意图、断言密度、现状仓改过，重算会把补分丢掉）；③**`explain` 与 `keepBand` 两条路照旧走完整字面量**：前者要在对象上就地打补丁（identBonus / subjBonus / levelIntent / tipAssert / statusDigest），后者要把 `_band` 留给 searchHybrid 融合，都不适合水化。读数（10,000 条同构语料 / 300 问，三次取中位）：`search` **8.35 → 3.5 ms（−58%，相对 0.6.12 的 27.38ms 是 −87%）**、`searchAdaptive` **10.16 → 4.5 ms（−54%）**、总采样 **3,295.9 → 1,808.2ms**；索引热命中仍 0.69ms/问、冷建 ~300ms（与 0.6.16 同量级）。答案一个字节没动：LoCoMo（1,531 问）hit@1 0.3932 / hit@5 0.6192 / hit@10 0.6924 / hit@20 0.7511 / MRR 0.4958 / recall@20 0.6322 / 空回 0.0000，真库 52 问三档 0.921 / 0.417 / 0.500 与两条 #2→#1 位移，**全部逐位不变**。判据 `tools/probe-hydrate.mjs` **6 条**：H0 源码五件（瘦路条件 / `matHitOf` / `_di` / `outHits` / 原地替换）/ H1 瘦路回执与 `{explain: true}` 剥掉 explain 后 **逐字节相同（含键序）** / H2 `keepBand: true` 路剥内部字段后同样相同 / H3 无 `_di`·`_raw` 泄漏、`trimmed` / `rescueAdded` 数组属性仍在（水化是原地替换元素，不换数组）/ H4 可选五字段照旧省略或透传 / H5 300 条 × 30 问两路逐位相同。**45 支自检 / 3,750 条可执行断言**（`verify.mjs` 另有 `OR077` 六条把 H0–H5 标签、挂线、引擎里的瘦路条件与六样字段、`matHitOf` 与截断后水化、`keepBand` 提前返回、进程内两条路逐字节对拍与文档钉在一起）。

> **0.6.16 里程碑**：这一版治的是**「打分不再逐条查表」**——0.6.15 把覆盖度那 573.9ms 收掉之后，`--cpu-prof` 再点名（10,000 条 / 300 问，单次 10.67ms，`E:\Temp\cmp\prof16\s16.cpuprofile`，总采样 **3,295.9ms**，0.6.15 是 4,143.7ms）：`scanDoc` 的头号一行换成了打分循环里的 `const f = tfi.get(term);`——**535.3ms**。它干的事是「这个词在这条里出现了几次 × 这个词有多稀罕 × 命中的是标题还是关键词」，而这三个输入里前两个（词频、字段命中）**在建索引时就已定死**，倒排 `postings` 顺手就能记下；第三个（字段权重）里的 `FIELD_KW_W` 是**每问参数**（`opts.fieldKwW`），只能记「命中了哪几个字段」、热路再算。处方三条、口径一字不改：①**倒排值从「下标数组」扩成 `{ d, f, t }`**（下标 / 词频（含 `kwTfW` 的关键词加成）/ 字段命中位 `1=标题 2=关键词` 的位或），`f` 与 `t` 在同一条 doc 循环末尾按 `m` 的插入序 push，与 `d` 同下标对齐；②**打分倒过来扫词**：`scoreCandSet` 先把每个候选的常数备好（`coverOf`、`kDen[di] = k1 * (1 - bEff + bEff * len / dl)`、协调项 `cvr`），再按 `qLoop` **原序**让每个词只碰它真出现过的条，把 `idf0 * fw * (f * (k1 + 1) / (f + kDen[di]))` 直接加进 `raw[di]`——每条拿到的加数顺序仍是 qLoop 原序，浮和逐位不变；收尾才按候选表补 `synOf` / 协调项 / 实体层，与老实现同一份算式；③**逐条扫的退路一个字没动**：倒排关掉（`opts.inverted === false`）或问句带标识符（`verbOn`，走原样匹配）时仍走 `scanDoc`。读数（10,000 条同构语料 / 300 问，三次取中位）：`search` **10.67 → 8.35 ms（−21.8%，相对 0.6.12 的 27.38ms 是 −69.5%）**、`searchAdaptive` **12.52 → 10.16 ms（−18.9%）**、`scanDoc` 不再是热点（前 25 名里已看不到它，总采样 4,143.7 → 3,295.9ms）；索引热命中仍 0.69ms/问。代价只有一条、且只付一次：**冷建 269 → ~300ms（约 +11%）**——倒排每个词多存两个数组。踩过的坑：`scoreCandSet` 忘了在函数开头 `candArr.length = 0;`，自适应第二趟把候选又 push 一遍，同一条被收尾循环算两遍——非自适应路仍逐位相同、只有 `0.6.0 开` 偏，正是「同一函数被调两次」的指纹。答案一个字节没动：LoCoMo（1,531 问）hit@1 0.3932 / hit@5 0.6192 / hit@10 0.6924 / hit@20 0.7511 / MRR 0.4958 / recall@20 0.6322 / 空回 0.0000，真库 52 问三档 0.921 / 0.417 / 0.500 与两条 #2→#1 位移，**全部逐位不变**。判据 `tools/probe-score.mjs` **6 条**：S0 两条路都在（扫倒排 + 逐条扫退路）/ S1 倒排开着与关着**逐位相同**（两条独立实现互相验）/ S2 字段命中位等价于 `titleSets`/`kwSets`（默认 / 关键词权重 0 / 权重 3 / 关字段加成四档，两条路都对得上）/ S3 自适应换尺子那趟先把候选重铺再打分（清 idf 缓存 → 问句 idf → 覆盖度账 → 清账 → 打分）/ S4 空手问句不留 NaN / S5 300 条 × 30 问两条路仍逐位相同（重复词 tf>1、df=0、标题/关键词命中都在）。**44 支自检 / 3,739 条可执行断言**（`verify.mjs` 另有 `OR076` 六条把 S0–S5 标签、挂线、引擎里的扫倒排与倒排记词频/字段位、字段权重不预乘、两处退路、换尺子顺序、进程内两路对拍与文档钉在一起）。

> **0.6.15 里程碑**：这一版治的是**「覆盖度不再逐条重算」**——0.6.14 把 `delete` 那 1.14s 收掉之后，`--cpu-prof` 再点一次名（10,000 条 / 300 问，单次 11.57ms，`E:\Temp\cmp\prof15\s15.cpuprofile`，总采样 4,143.7ms）：`search` 自证 **40.6%**、`scanDoc` **23.8% → 18.8%**，而按行摊开，`scanDoc` 里最贵的一行是覆盖度那句 `for (const term of qKept) if (tfi.has(term)) cover += idfAt(term);`——**573.9ms**，干的事是「这条命中了几成问句词」，而每个候选人都要把问句词表从头问一遍 Map。根因：覆盖度是**词 × 文档**的二维账，可倒排 `postings` 本来就把「每个词出现在哪些条里」记着，同一笔账顺着倒排往回加一遍就够——工作量从「候选数 × 问句词数」降到「这些词的出现次数之和」。处方三条、口径一字不改：①**问句词表的 idf 每趟记一次**（`qKeptIdf` / `qLoopIdf` 两个 `Float64Array`，`refreshQidf()` 一趟填好），打分的 `const idf = qLoopIdf[qi]` 直接取；②**覆盖度改成顺倒排记账**（`coverAcc` 按 `docs.length` 开一张零表，`buildCoverAcc()` 按 qKept **原序**把 `qKeptIdf[qi]` 加到 `postings.get(term)` 的每一条上），`scanDoc` 里只剩一句 `coverOf[di] = Math.min(1, coverAcc[di] / qIdfSum)`——加法的顺序仍是 qKept 原序，每条的浮点和逐位不变；③**倒排缺席（`opts.inverted === false`）与问句带标识符时退回原来的逐条查表**，退回路一个字没动（阴性对照靠它）。另外把 `const dOf = docs[di];` 提到循环头：这一条下面要读十来次同一条记录的字段（`level` / `importance` / `status` / `content` / 时间戳 / 回执透传的七个字段），原先每次都在重算下标。读数（10,000 条同构语料 / 300 问，五次取中位）：`search` **11.57 → 10.67 ms（−7.8%，相对 0.6.12 的 27.38ms 是 −61.0%）**、`searchAdaptive` **13.52 → 12.52 ms（−7.4%）**、覆盖度那一行的行级读数 **573.9 → 14.9 ms**、`scanDoc` 自证 **23.8% → 18.8%**（1,003.6 → 777.5ms）；索引热命中仍 0.70ms/问、冷建 271ms。答案一个字节没动：LoCoMo（1,531 问）hit@1 0.3932 / hit@5 0.6192 / hit@10 0.6924 / hit@20 0.7511 / MRR 0.4958 / recall@20 0.6322 / 空回 0.0000，真库 52 问三档 0.921 / 0.417 / 0.500 与两条 #2→#1 位移，**全部逐位不变**。判据 `tools/probe-cover.mjs` **6 条**：C0 两条路都在（倒排账 + 退回路）/ C1 倒排开着与关着**逐位相同**（两条独立实现互相验）/ C2 覆盖度语义没变（全命中 = 1，命中多的严格大于命中少的，都在 [0,1]）/ C3 自适应换尺子那趟先把账重记（清 idf 缓存 → 问句 idf → 覆盖度账 → 重扫，顺序不许颠倒）/ C4 空手问句不留 NaN（0/0 漏出来就会是 NaN）/ C5 300 条 × 30 问两条路仍逐位相同。**43 支自检 / 3,727 条可执行断言**（`verify.mjs` 另有 `OR075` 六条把 C0–C5 标签、挂线、引擎里的倒排账与退回路、换尺子重记账的顺序、进程内两路对拍与文档钉在一起）。

> **0.6.14 里程碑**：这一版治的是**「热路上不留痕」**——0.6.13 把定档那块从 21.5% 压到 7.8% 之后，`--cpu-prof` 再点一次名（10,000 条 / 300 问，单次 16.54ms，`E:\Temp\cmp\prof14\s14.cpuprofile`）：`search` 自证 **45.8%**、`scanDoc` **17.8%**，而按行摊开看，最刺眼的两行不是什么算法——是 `delete h._lv;` 一行 **791.5ms**，加上 `delete h._vb;` / `delete h._sr;` 另 353ms，合计约 **1.14s**（总采样 5,671.8ms），干的全是「把刚挂上去的临时值摘下来」。根因：`search` 每条候选人建一个 hit 对象，四个「先用后摘」的中间值（`_vb` / `_sr` / `_lv` / `_tr`）直接挂在对象上，用完靠 `delete` 收场；`delete` 会把对象**打进字典模式**，此后整个热路径对它的每次属性读写都走哈希表——包括 0.6.13 刚优化过的 `bandize` 里那句 `h._raw`。处方两条、口径一字不改：①四个临时值改放**与 hits 同下标的平行数组**（`vbTmp` / `srTmp` / `lvTmp` / `trTmp`，push 紧挨 `hits.push`），收尾处按 `for (let hi = 0; hi < hits.length; hi++)` 读数组，回执对象的字段集合与以前完全一致（`_subj` / `_raw` / `cover` / `_band` 都还在，`explain` 一条不少）；②**idf 每趟记一次账**——`scanDoc` 里每条候选人、每个查询词都要调一次 `idfOf(term)`，而 idf 只由词的 df 决定、同一趟里是常量，于是每问建一个 `idfCache` + `idfAt(t)`，值逐位相同（同一个 `Math.log`，只是不再重复算）；自适应 idf 换尺子时清账（`idfCache = new Map();`），否则第二遍会拿旧尺子的数。顺带把每问一次的 `raw.slice()`（`explain` 关掉时根本不看）与 `Math.max(...raw)`（10k 参数展开）也收掉。读数（10,000 条同构语料 / 300 问）：`search` **16.33 → 11.57 ms（−29.2%，相对 0.6.12 的 27.38ms 是 −57.7%）**、`searchAdaptive` **18.81 → 13.52 ms（−28.1%）**、热路上 `delete` **零处**；索引热命中仍 0.68ms/问、冷建 275ms。答案一个字节没动：LoCoMo（1,531 问）hit@1 0.3932 / hit@5 0.6192 / hit@10 0.6924 / hit@20 0.7511 / MRR 0.4958 / recall@20 0.6322 / 空回 0.0000，真库 52 问三档 0.921 / 0.417 / 0.500 与两条 #2→#1 位移，**全部逐位不变**。判据 `tools/probe-hotpath.mjs` **6 条**：H1 主路不再用 `delete`、回执无临时字段 / H2 同语料两遍逐位相同（平行数组不跨查询残留）/ H3 原样补分只落在被点名的那条上（下标错位就会落到别人头上）/ H4 层级意图乘子只落在 `rules` 那条 / H5 断言密度乘子只落在开头就下断言的那两条 / H6 自适应换尺子清账（直接开 / 先关后开 / 连开两次三份相同）。**42 支自检 / 3,715 条可执行断言**（`verify.mjs` 另有 `OR074` 五条把 H1–H6 标签、挂线、平行数组四件、idf 记忆化、进程内回执干净与文档钉在一起）。

> **0.6.13 里程碑**：这一版治的是**「定档不再靠全量排序」**——0.6.12 把定序截到前 k 之后，`--cpu-prof` 复测（10,000 条 / 300 问，单次 19.99ms）剩下最大的一块仍在那次**只为定档**的全量排序上：`bandize` 里 `hits.slice().sort((a, b) => b[rawKey] - a[rawKey])`，占一次热检索 **21.5%**（`bandize` 10.9% + 内部 raw 比较器 10.6%）——为一堆注定进不了前 k 的条目，逐对调比较器、逐对读对象字段。而档号其实只由「排序后的不同 raw 值」决定，处方三步、口径一字不改：①把 raw 抄进 `Float64Array`，用 TypedArray 原生 `.sort()`（无比较器、纯数值排序）；②按降序走一遍**阈值链**（`a_0 = max`、`a_{i+1} = 最大的 < 0.85·a_i`）得到锚点表；③每条用自己的 v 在锚点表上**二分**，档号 = `m - 1 - lo`（一次 `log m` 比较，不再排序）。**退回路**：raw 不是有限非负数（`NaN` / `undefined` / `null` / 负数）时阈值链「锚点严格下降」的前提不成立（负数下 `0.85·a > a`），此时退回 0.6.12 的老全量排序 `setBandsBySort`；指认档（`_ident` / `_subj===1`）照旧恒 −1 且不进链。读数（10,000 条同构语料 / 300 问）：`search` **19.99 → 16.33 ms（−18.3%）**、`searchAdaptive` **23.10 → 18.81 ms（−18.6%）**、定档那一块 **21.5% → 7.8%**（`setBandsByThreshold` 7.0% + `bandize` 0.8%）；索引热命中仍 **0.70ms/问**、冷建 273ms。答案一个字节没动：LoCoMo（1,531 问）hit@1 0.3932 / hit@5 0.6192 / hit@10 0.6924 / hit@20 0.7511 / MRR 0.4958 / recall@20 0.6322 / 空回 0.0000，真库 52 问三档 0.921 / 0.417 / 0.500 与两条 #2→#1 位移，**全部逐位不变**。判据 `tools/probe-order.mjs` 从 8 条扩到 **10 条**：O9 负数 raw 走退回路与参考逐位一致（60 组，−6..6 含 0 与重复）/ O10 `NaN`·`undefined`·`null`·`Infinity` 同样退回老路（40 组，每 5 条插一个脏值）；O1–O8 原样保留（500 组随机语料 × 六种 k 与「全量排序再取前 k」逐位对拍）。**41 支自检 / 3,704 条可执行断言**（`verify.mjs` 另有 `OR073` 五条把 O9–O10 标签、阈值链三件、退回路、进程内负数/NaN 对拍与文档钉在一起）。

> **0.6.12 里程碑**：这一版治的是**「定序只排前 k」**——顺着 0.6.10 / 0.6.11 把热检索**按通道开账**，签名（0.6.10）与原样匹配（0.6.11）都记上账之后，剩下最贵的一块在**最后一步定序**：`bandize` 为了给出前十名，把**全量** hits 排了两遍——先按 `_raw` 排一遍定档，再按（档、分数、更新时间、id）排一遍定序，而三个调用点（`search`、`literalFallback`、`keywordHitScore`）接下来都只 `slice(0, k)`。`--cpu-prof` 亲口点的名（10,000 条 / 300 问，单次 27.4ms，`E:\Temp\cmp\prof012b.mjs`）：`bandize` 自证 **16.5%** + 内部 raw 比较器 **7.7%** + 最终比较器 **16.1%**，合计 **40.3% ≈ 11ms/问**，全花在「注定被丢掉的那些条目」上。处方两条、都不改口径：①档位不再挂 `Map<对象, 档>`，算出来直接写在条目自己身上（`_bandTmp`）——同一个 Map 既是 set 热点又是 comparator 里的 get 热点；②定序改成**有界堆选前 k**：档位仍按全量算（档是「相对榜首 85%」定义的，跳不掉），但只对入选的 k 条做一次精确排序，`hits` 截到 `min(k, n)`，与 `trimByBand` 的 `slice(0, want)` 逐位一致。读数（10,000 条同构语料 / 300 问）：`search` **27.38 → 19.99 ms（−27.0%）**、`searchAdaptive` **31.09 → 23.10 ms（−25.7%）**、定序份额 **40.3% → 21.5%**，索引本身仍 **0.75ms/问**（复用了就不重付）。答案一个字节没动：LoCoMo（1,531 问）hit@1 0.3932 / hit@5 0.6192 / hit@10 0.6924 / hit@20 0.7511 / MRR 0.4958 / recall@20 0.6322 / 空回 0.0000，真库 52 问三档 0.921 / 0.417 / 0.500 与两条 #2→#1 位移，**全部逐位不变**（判据探针自带老实现做参考，500 组随机语料 × 六种 k 逐位对拍）。判据 `tools/probe-order.mjs` **8 条**：O1 前 k 条与「全量排序再取前 k」逐位相同（500 组 × k∈{1,2,5,8,20,∞}）/ O2 `hits` 截到 `min(k, n)` / O3 入选条目的 `_band` 与 `explain.band` 同步且无 `_bandTmp` 残留 / O4 `k<=0`、`undefined`、超过总数退回全序 / O5 同分同时间按 id 自然序（数字段按数值）/ O6 指认档（`_ident` / `_subj===1`）恒在第 −1 档 / O7 语料换序前 k 不变 / O8 能红证明（丢掉档位筛选的坏实现必被抓出）。**41 支自检 / 3,697 条可执行断言**（`verify.mjs` 另有 `OR072` 六条把探针标签、引擎三件、三个调用点、进程内截断对拍与文档钉在一起）。

> **0.6.11 里程碑**：这一版治的是**「原样匹配也要记账」**——接着 0.6.10 往下算账，把热检索剩下的开销**拆开点名**，结果最贵的一块是**「每问都在重拼整库字符串」**：原样匹配通道（`verbatimInputs`）为了拿到「条里有没有原样出现这个问题串」的 haystack，每问一次都跑 `docs.map((d) => textOf(d).toLowerCase())`——`id + project + title + content + keywords.join(' ')` 全量拼一遍再小写，660 条时是 0.66 MB 字符串、10,000 条时是 2.03 MB，而问题往往只是「`kv_store` 出现过没有」。实测（`E:\Temp\cmp\scale011.mjs`，660 / 2,000 / 5,000 / 10,000 条同构语料，开/关 `verbatim:false` 对差）这条通道占一次热检索的 **35.7% / 50.6% / 42.7% / 42.9%**；再拆一层（`scale011b.mjs`）10,000 条时「拼 haystack」**5.78ms** vs「逐条扫标识符」**0.51ms**——钱 90% 花在造字符串，不在匹配。处方是**把它跟切词表一样搬进索引**：`buildSearchIndex` 里预置 `hayArr` + 懒建 `hayAt(di)`（命中记 `reused`、未命中才拼并记 `built`），`verbatimInputs` 多收一个 `hayFor` 参数，`search` 与 `keywordHitScore` 统一走 `hayOf(di)`；**没标识符的问句一条都不建**（`hayOf === null` 即关通道），保持 0.6.10 的「不在路上就不花钱」。这一搬立刻暴露 0.6.10 的洞：`haystack` 里含 `project`，而 `project` **不在签名里**——老实现每问现拼所以看不出来，搬进索引后就会「改 `project` 拿旧串答新库」。同版补齐：`sigDocHash` 追加 `put(String(d?.project ?? ''))`、`sigDocOf` 的 `cacheable` 与值比较各加 `project`，`probe-signature` 增加 **S10**（就地改 `project` 签名必变），现 **10 条**。读数（全量检索，ms）：660 **2.04 → 1.62（−20.6%）**、2,000 **5.04 → 4.20（−16.7%）**、5,000 **11.88 → 9.12（−23.2%）**、10,000 **24.45 → 18.82（−23.0%）**；原样匹配份额降到 **20.7% / 34.9% / 22.8% / 18.6%**。排序一个字节没动：LoCoMo（1,531 问）hit@1 0.3932 / hit@5 0.6192 / hit@10 0.6924 / hit@20 0.7511 / MRR 0.4958 / recall@20 0.6322 / 空回 0.0000，真库 52 问三档 0.921 / 0.417 / 0.500 与两条 #2→#1 位移，**全部逐位不变**。判据 `tools/probe-verbatim.mjs` **9 条**：V1 haystack 与现拼逐位相同（200 种形状，200/200）/ V2 连问 5 次结果一致且只拼一次（660 条 built=660、reused=2,640）/ V3 就地改正文 hay 跟着变 / V4 就地改 `project` hay 跟着变 / V5 就地改 `keywords` 元素 hay 跟着变 / V6 命中条目的 `explain.verbatim` 与参考实现现算一致（6 问句）/ V7 10,000 条时该通道 ≤25%（实测 18.5%）/ V8 无标识符问句一条都不建 / V9 能红证明（只按条数当缓存键的坏实现看不见 `project` 改动）。**40 支自检 / 3,683 条断言**。

> **0.6.10 里程碑**：这一版治的是**「每问一次都在重算『库没变』」**——**签名自己也要记账**。`indexSignature` 是每次检索都要付的固定开销，而它算的问题（「库还是不是上一张库」）绝大多数时候答案是「没变」；可它每次都把整库从头哈希一遍：每条切头 40、切尾 40、把 `keywords` join 成串（三次分配）+ 逐字符 `Math.imul` 混算。实测（660 / 2,000 / 5,000 / 10,000 条同构语料，`E:\Temp\cmp\scale010.mjs`）**签名占一次热检索的 28.8%–30.6%**，且随条数线性涨（0.96 / 2.84 / 7.04 / 14.16 ms）。处方是按**条**记账：WeakMap 以 doc 对象为键，存「条级哈希 + 参与计算的字段值快照」，下次先做值比较（字符串 `===` 在原生侧是 memcmp，比 JS 逐字符混算便宜一个量级），全等才复用。三条命门：①比的是**值**不是对象身份——同一对象就地改 `content`、就地改 `keywords` 数组元素，签名必须跟着变（只按身份记账的坏实现在探针里当场被点名）；②条级哈希必须**与外部状态无关**才能缓存——老实现把每条一路 XOR/imul 滚进同一个值，同一条的贡献随「前面有谁」变，天然不可缓存，所以改成「每条先算自己的 32 位哈希，再折进总账」；③判不出有没有变的形状（字段是对象、`keywords` 元素不是标量）走直算，不猜。读数（660 条 200 轮）：签名 **0.96ms → 0.062ms（15×）**，热检索 **3.24ms → 2.18ms（−33%）**，10,000 条 **49.2ms → 37.6ms（−24%）**，签名占比降到 **2.8%–3.5%**。排序一个字节没动：LoCoMo（1,531 问）hit@1 0.3932 / hit@5 0.6192 / hit@10 0.6924 / hit@20 0.7511 / MRR 0.4958 / recall@20 0.6322 / 空回 0.0000，真库 52 问三档 0.921 / 0.417 / 0.500 与两条 #2→#1 位移，**全部逐位不变**。判据 `tools/probe-signature.mjs` **9 条**：S1 条级哈希与参考实现逐位相同（200 种形状）/ S2 连算 5 次只复用不重算 / S3 就地等长改正文中间一个字必变 / S4 就地改 `keywords` 数组里的一个词必变 / S5 就地改 `title`·`updated_at`·`source_session`·`id` 任一必变 / S6 只换 docs 顺序必变 / S7 脏形状走直算但也稳定 / S8 记账后快 5 倍以上（实测 14.5×）/ S9 能红证明（只按对象身份记账的坏实现看不见就地改）。**39 支自检 / 3,667 条断言**。

> **0.6.9 里程碑**：这一版先量了尺子——**「量尺自己也得先量」**。0.3.0 起所有对外读数都是单次、单序量出来的（语料按库里顺序、问句按夹具顺序、跑一遍取一个数），而我们正是拿这些数否决过三个候选（英文词形归一、MMR、覆盖率重排）。如果量尺本身对顺序敏感，那些「负数」里就掺着量尺自己的噪声——一把连自己都稳不住的尺子，不能用来判别人的生死。判据 `tools/probe-rigor.mjs` **7 条**：R1 同一进程连跑 3 次三档读数逐位相同（std = 0）/ R2 语料顺序倒过来与打乱三种（seed 3/11/42）读数逐位相同 / R3 问句顺序倒过来也逐位相同（不靠 idf 预热顺序占便宜）/ R4 另写一套独立 scorer 交叉验，逐题名次与聚合值一致 / R5 能红证明（进程内注入「同分按语料序」的偏置，A/B 互换后第一名命中数从 23 掉到 15）/ R6 分档口径固定（45 真库摘要 / 14 换说法 / 10 时间锚）。读数（`gold-recall` 69 问）：hit@1 **0.9565** / hit@3 **0.9855** / MRR **0.9686**——真库档 0.9778、换说法档 0.9286、时间锚档 0.9000；**三次、换序、打乱、互换之后一个字都不差**。引擎一个字节没动，LoCoMo 与真库 52 问读数逐位不变。**38 支自检 / 3,653 条断言**。

> **0.6.8 里程碑**：这一版治的是**判据自己的寿命**——**「会随时间前进的量，只许写成单调式」**。版本号、支数、断言总数、耗时预算这几类量每一版都在变，一旦写成 `===`，每升一版就必红一次：`0.2.31→32→34→35` 各踩过一遍版本等值，`0.6.x` 每版都在手工把 `steps.length === 35 → 36` 抬一格，还得连带改两处文档里写死的「N 支 / M 条」。红一次不算事故，但**红会训练人无视红**，那才是真代价。处方有三条：①支数改成**地板**（`const SUITE_FLOOR = 37` + `steps.length >= SUITE_FLOOR`）——减一支（删套件 / 忘了注册）立刻红，加一支不必动判据；②文档里「现在」的那个数不再靠手工同步，改由探针与 `tools/baselines.json` 的合计**自动对账**（README 自证规模行、`docs/EVAL-CLAIMS.md` 健康基线行）；③历史里程碑保留自己那版的数字（0.6.6 里仍是 3,616），谁都不许把旧账改成新账。判据 `tools/probe-monotone.mjs` **9 条**：M1 地板在位且旧等值清零 / M2 全仓 50 个脚本里没有「版本 / 支数 / 总数写成等值」/ M3 扫描器能红（内存样本：等值被扫出、单调式放行）/ M4 与 M4b 两处文档与基线合计一致 / M5 版本阶梯单调（按版本号比，不按版面顺序）/ M6 0.6.6 里程碑保留 3,616 / M7 耗时预算不低于实测与 30s 地板 / M8 扫描面完整（除扫描器自己，一个脚本都不许漏）。引擎一个字节没动：读数与 0.6.7 逐位相同（LoCoMo 0.3932/0.6192/0.6924/0.7511、MRR 0.4958、空回 0；真库 0.921/0.417/0.500）。**37 支自检 / 3,641 条断言**。

> **0.6.7 里程碑**：这一版修的是**「一条坏行不许把整次检索打成异常」**。0.6.6 治的是**字段的形状**（`keywords` 缺失 / `null` / 逗号串），这一版治的是**元素本身**：`docs` 里只要混进一条 `null` / `undefined` / 标量（半写的行、导入截断、调用方把 id 和对象搞混），`docText(d)` 里的 `d.title` 当场抛 `TypeError: Cannot read properties of null (reading 'title')`；`docs` 整个不是数组时死在 `docs.length`（`Cannot read properties of null (reading 'length')`）。同一族病，两种崩法，后果一样：**不是少一条命中，是一个回执都拿不回来**。处方是一个入口闸 `liveDocs(docs)`：非数组回 `[]`；逐条问「是不是对象」，脏了才 `filter`，**干净数组原样返回同一个引用**（索引缓存的键本来就是内容签名，不靠数组身份，所以这条闸不会把缓存打掉）；`search` 与 `keywordHitScore` 两个入口都先过它（`searchAdaptive` 走 `search`，自动同口径）。读数：LoCoMo（1,531 问）hit@1 0.3932 / hit@5 0.6192 / hit@10 0.6924 / hit@20 0.7511 / MRR 0.4958 / recall@20 0.6322 / **空回 0.0000**，真库 660 条 52 问三档 0.921 / 0.417 / 0.500 与两条 #2→#1 位移，**一位没动**；660 条含一条 null 的检索耗时与干净池同一量级（1.5ms vs 2.7ms，属热身噪声）。判据 `tools/probe-dirty.mjs` 从 9 条扩到 **15 条**：D9 数组混进 `null`/`undefined`/字符串/数字既不抛也不改写干净条目的第一名 / D10 `docs` 根本不是数组（字符串 / `null` / 类数组对象 / 数字）回空数组 / D11 全是坏行回空数组（不把 `null` 当一条记忆去打分）/ D12 `keywordHitScore` 与 `searchAdaptive` 同口径 / D13 能红证明（把 `liveDocs` 改成直通 `return docs`，同一问句立刻抛，子进程里量）。**36 支自检 / 3,627 条断言**。

> **0.6.6 里程碑**：这一版修的是**「脏记忆不许把整次检索打成异常」**。`docText(d)` 原来写的是 `return [d.title ?? "", d.content, ...d.keywords].join(" ");`，而 `keywords` 在老库里不止一种形态：缺字段、`null`、逗号串（导入的行、别的插件写的行、调用方自己拼的 docs）。一条这样的条目，会让遍历它的那条路径当场抛 `TypeError: d.keywords is not iterable`——不是「少一条命中」，是**整次检索变异常、一个回执都拿不回来**。发现顺序也值得记：这不是设计出来的，是写「标点漂移」探针时脚本自己崩出来的（`TypeError: d.keywords is not iterable` 落在 `vendor/meow-memory/lib/index.js:1908`），顺手把它当成一个独立的账。处方是一个入口 `kwList(d)`：数组直接过滤 / 非字符串回空 / JSON 串先试 `JSON.parse` / 其余按 `,，、;；` 切；`docText`、打分面的 `kwToks` 与 `kwSets`、`keywordHitScore` 的 `content` 全走它，**关键词索引签名**也走它（字符串形态的词表被改写同样是「另一张库」，不许拿旧索引答新库）。顺带多做了一件：逗号串的 keywords 从此**真进 tf-idf**（原来只被 `Array.isArray` 判空成空表，等于老数据的关键词一直是隐形的）。读数：LoCoMo（1,531 问）hit@1 0.3932 / hit@5 0.6192 / hit@10 0.6924 / hit@20 0.7511 / MRR 0.4958 / recall@20 0.6322 / **空回 0.0000**，真库 660 条 52 问三档 0.921 / 0.417 / 0.500 与两条 #2→#1 位移，**一位没动**（LoCoMo 语料的 keywords 本来就是数组或空，归一化只把「坏形状」救回来）。判据 `tools/probe-dirty.mjs` **9 条**：D1 缺 `keywords` 不再抛 / D2 缺字段仍可被命中（归一化不是跳过这一条）/ D3 逗号串当词表用 / D4 `null`·数字·对象既不抛也不凭空命中 / D5 脏条目混进干净池不改写别人的第一名 / D6 `content` 缺失既不抛、也不把字面量 `undefined` 变成可检索的词 / D7 `search`·`searchAdaptive`·`keywordHitScore` 三路同口径 / D8 能红证明（把 `kwList` 换回 `[...d.keywords]`，同一问句立刻 `not iterable`，子进程里量）。**36 支自检 / 3,616 条断言**。

> **0.6.5 里程碑**：这一版修的是**「标点也是人打的」**——0.6.4 的闸门是「正好一个码点」，于是 `读` 能中、`读？` 又是空手。人真在键盘上问一个字的时候，问号几乎从不缺席：`读？`、`钱。`、`花！`、`「读」` 一个都回不来，等于 0.6.4 只治好了合成语料里那个形状。处方只改闸门：把问句里的标点与空白剥掉再数，**剥完正好一个汉字**才走兜底；汉字之外只许标点或空白——`读1` / `读x` / `读$` / `读+` / `读读` 一律不放行，否则子串匹配立刻退化成噪声源（`probe-gold` 的 G8 会当场红）；找的仍然是剥好的那个字（`hay.indexOf(needle1)`），`读 读` 同一个字重复按一个算。读数：LoCoMo（1,531 问）hit@1 0.3932 / hit@5 0.6192 / hit@10 0.6924 / hit@20 0.7511 / MRR 0.4958 / recall@20 0.6322 / **空回 0.0000**，真库 660 条 52 问三档 0.921 / 0.417 / 0.500 与两条 #2→#1 位移，**又是一位没动**——这一版修的是可达性，不是排序，也不是「多凑几条」。判据 `tools/probe-literal.mjs` 扩到 **18 条**：新增 L9 八种标点逐个命中、且与不带标点的回执同集合 / L10 闸门剥的是标点不是「短」（字母数字符号一个都不放行，纯标点仍旧空手）/ L11 同一个汉字重复按一个算 / L12 标点版三条检索路径同口径 / L13 能红证明（闸门退回「只认一个码点」，`读` 仍中而 `读？` 立刻回空，在子进程里量）。**35 支自检 / 3,599 条断言**。

> **0.6.4 里程碑**：这一版修的是**「一个汉字也是问题」**——切不出词 ≠ 库里没有。`tokenize` 的中日韩那一段只产出**二元组**（`vendor/meow-memory/lib/index.js:1660-1663` 的 `if (run.length >= 2)`），于是一个汉字的问句切出来是空数组：`tokenize('读')` → `[]`、`tokenize('读两遍')` → `['读两','两遍']`。`search()` 的第一道门 `if (q.length === 0 && idents.length === 0) return []` 就这么把它挡回去了——「读」「钱」「花」这类最直白的问法，库里明明白白写着，回执永远是空的。这跟 0.6.2 是同一族病：那条治「剔词剔空」，这条治「压根切不出词」，两条合起来才守得住「回执不全 ≠ 库里没有」。处方窄到只治这一件事：**只有当问句切不出任何词、且问句本身是单个汉字时**，按原文子串在 title / content / keywords 里数命中次数（NFKC + 小写），分数交回 0.6.3 的四把钥匙定序。闸门是「一个码点 + 汉字」，**不是「短」**——`the`/`a` 这类被停用词吃掉的英文问句若做子串匹配就是纯噪声，`probe-gold` 的 G8「没有的事就空手」当场会红；实测 G8 仍是 **空手 10/14** 不变。读数：LoCoMo（1,531 问）hit@1 0.3932 / hit@5 0.6192 / hit@10 0.6924 / hit@20 0.7511 / MRR 0.4958 / recall@20 0.6322 / **空回 0.0000**、真库 660 条 52 问三档 0.921 / 0.417 / 0.500 与两条 #2→#1 位移，**全部逐位不变**——这一版修的是「该回的时候回得出来」，不是「排序还能再挤」也不是「多凑几条」。判据落成 `tools/probe-literal.mjs`（11 条：L1 单字不再空手且每条真含那个字 / L2 只写在 keywords 里也认 / L3 英文停用词仍然空手 / L4 纯标点空白空串仍然空手 / L5 定序不看插入顺序、并列时更新更晚的在前、k 仍生效 / L6 三条检索路径同口径 / L7 能红证明（挖掉兜底即回空，子进程里量）/ L8 库里没有的字仍空手）。同版还**否决了两条候选**并留下负数读数：①**覆盖率优先重排**（top1 覆盖率低于阈值时按覆盖率重排）——真库 thr=0.4 时照抄 0.921→0.947 看着涨，但 LoCoMo 全线下滑：thr=0.25 hit@1 0.3912、thr=0.3 →0.3788、**thr=0.4 →0.3690（−2.4pt）、MRR 0.4743**、永远重排 →0.3442，是真库过拟合；②**缺 id 的脏主键**在入口过滤——会给 `searchIndexOf` 每次造新数组、缓存全失效，性能账不合算（见 `docs/PLAN-0.6.md` §12）。**35 支自检 / 3,587 条断言**。

> **0.6.3 里程碑**：这一版修的是**「同一问句同一答案」**。`search()` 的最后一跳是 `hits.sort((a, b) => (bandOf.get(a) - bandOf.get(b)) || (b.score - a.score))`——分数并列时没有第三把钥匙，V8 的稳定排序就**保留语料顺序**：同一份 40 条同构语料，原序问出 `t-00..t-04`，打乱（seed=1）问出 `t-31,t-23,t-28,t-38,t-27`。生产里 docs 的顺序不是我们给的（存储层更新会改 rowid、VACUUM 与分页会换顺序），所以「谁先进库谁在前」等于**结果由存储布局决定**，对外报的每个读数都只是「抽到的那一次」。修法是把定序换成四把钥匙：**分档 → 分数 → 更新得更晚的在前 → id 自然序**（`D1:2` 排在 `D1:10` 前面），四把全是数据本身的属性，与语料顺序无关；同类的两处一起收掉——`searchAdaptive` 自适应 idf 挑簇原来按语料下标定序（`|| x - y`），两处 `localeCompare`（随 ICU/locale 变，换机器就换顺序）改走码元序但数字段按数值比。**id 自然序是被读数逼出来的**：第一版用纯字典序，LoCoMo 上 hit@1 0.3932→0.3926、hit@5 0.6192→0.6179、hit@20 0.7511→0.7505、MRR 0.4958→0.4953（因为 `D1:10` 被字典序排到 `D1:2` 前面，正好与时间序相反）；改成数字段按数值比后读数**一位不差**回到 0.3932 / 0.6192 / 0.6924 / 0.7511 / MRR 0.4958 / 空回 0.0000，真库 660 条 52 问三档（0.921 / 0.417 / 0.500）与两条 #2→#1 位移也不动——确定性上去、读数没让。判据落成 `tools/probe-determinism.mjs`（9 条：D1 同进程连跑五次逐位相同 / D3 打乱三种 seed / D4 `searchAdaptive` 跨 idf 闸门同样顺序无关 / D5 并列时更新更晚的在前 / D6 id 自然序 / D7 定序里没有 `localeCompare` / D8 能红证明 / D2 跨进程哈希一致），并把「挖掉梯子就换前十」在子进程里验过一遍。**34 支自检 / 3,569 条断言**。

> **0.6.2 里程碑**：这一版修的是一个**把「有」说成「没有」**的缺陷。英文量尺（LoCoMo 10 段 / 5,882 轮 / 1,531 问，`node tools/bench-locomo.mjs --data=…`，零 LLM 零网络）量出 **8 问回执为空**——病根不是「词库小」，而是噪声地板（剔 df ≥ 一半的「到处都是」的词）**剔掉了唯一能命中的那个词，留下一个库里根本不存在的词顶位**：`What Console does Nate own?` 切成 `consol`（库外）+ `nate`（629 条里 454 条有，df 比 72%）→ 剔 `nate`、留 `consol` → 候选择集为空。护栏②只管「剔完一个词不剩」，不管「剔完还剩个不可能命中的」。处方：留下的词全都命中不了时，把**被噪声地板剔掉、且不是虚词**的那些词救回来（`zzzz nate` 里 `nate` 是 72% 的高频词，必然命中；`zzzz 什么` 里 `什么` 是虚词，救回来就是硬凑——一个都不救）。**第一版更宽**（把「问句里所有库里存在的词」都救回来），被 G8「没有的事就空手」当场判红：14 条无关问句里 `光合作用的暗反应发生在哪里`、`上一届世界杯冠军是谁` 立刻被 `合作/作用/反应`、`冠军/世界` 凑出回执（空手 10/14 → 8/14），于是收窄成只救噪声词，两条都满足。读数：**空回 0.0052 → 0.0000**，hit@1/5/10/20 与 MRR **逐位不变**（0.3932 / 0.6192 / 0.6924 / 0.7511 / 0.4958），真库 660 条 52 问三档读数也**一位不动**，G8 空手 10/14 与改前相同——这条修的是「该回的时候不回」，不是「排序还能再挤一点」，也不是「多凑几条」。判据落成 `tools/probe-empty.mjs`（14 条：E1 库外词不顶位 / E2 不凭空编 / E3 老护栏不回退 / E4 正常问句两态逐位相同 / E5 不引新 id 与 k 边界 / E6 成本 0.05ms / E7 只救噪声词、虚词一个都不救），并把「挖掉补丁就变红」验过一遍。同版**否决了两条候选**并留下负数读数：英文词形归一（stem/复数双边合并）**−3.0pt hit@20 / −3.6pt MRR**；MMR 重排最优档只 **+0.66pt hit@20** 且 hit@5 略降，属噪声级——都不落地（见 `docs/PLAN-0.6.md` §12）。**33 支自检 / 3,554 条断言**。

> **0.6.1 里程碑**：引擎一个字节没动，读数与 0.6.0 逐位相同（照抄 0.921 / 换说法 0.417 / 误伤 0）——这一版只补「账」和「刀」：①**三棵树一条命令**（`node tools/sync-trees.mjs`，默认只体检、`--apply` 才复制、**从不删除**），把「装机树落后一版，DSH 还在跑旧代码」这类沉默故障变成一行对照；②`tools/patch-meow-settings-ns.mjs` 修掉带空格目录下永远报「目标不存在」的 `%20` 路径 bug（`new URL().pathname` → `fileURLToPath`）；③`tools/probe-idf.mjs` 新增 **D12 接线点**：产品入口必须默认开、词形桥那遍必须显式关——删掉任何一处，前 13 条仍全绿而线上悄悄退回 0.5.0，这条专治那种沉默回退；④规模闸门 `N≥300` 补扫 200/300/400/500：五档在 660 条池上逐位相同，300–500 池上 **0 救回 0 误伤**，闸门只是「小池一律不碰」，不是敏感旋钮（`docs/PLAN-0.6.md` §8④）；⑤`check-all --update-baselines` **记完就收敛**：写完基线立刻拿它复比，数与基线不同的那几支就地重跑（最多 3 轮），红的那支不记账——以前升一次版本要人手跑三趟 210 秒才稳（`docs/INTERNAL.md` 9.200）。**32 支自检 / 3,540 条断言**。

> **0.6.0 里程碑**：这一版回答的是**「库变大之后它会不会自己变钝」**。同一批问句，146 条池子里照抄 hit@1 0.977，喂到 578 条真库只剩 0.889——掉的那 8.8pt 不是答案变差，是**全库统计把区分词磨平了**：`剂量` 在 40 条池里稀有（idf 高），在 578 条里到处都有（idf 掉），而多条干扰项各命中几个常见词，累加就翻了正解。修法是把 idf 算两次、在「这次问句的主场」里再算一遍：先按全库 idf 扫一遍取候选窗口，比每个词「窗口内普及度 / 全库普及度」挑出区分词（比值 ≥1.5 且全库 df ≥2），跟榜首共享区分词的条目自己长成一个簇（8 条），簇内 df 用 Dirichlet 先验向全库收缩（α=100），双尺度按 `λ` 混起来，`λ` 由榜首与第二名的 margin 自定（>0.15 → 0，与 0.5.0 逐位相同）、上限 **0.3**（这条上限是量出来的，不是排出来的）。规模闸门 **N≥300**，小库一个字节不动。读数（真库快照 660 条 active / 52 问，`node tools/probe-idf.mjs` 钉等价、读数在 `docs/PLAN-0.6.md` §1）：**照抄 hit@1 0.895 → 0.921、MRR 0.934 → 0.947；换说法 hit@1 0.333 → 0.417、MRR 0.528 → 0.569；时间锚 0.500 不动；误伤 0、移位 0**，逐题只有两条改动（都是 #2→#1）。回执顺带透传 `status`（不参与打分）。**32 支自检 / 3,536 条断言**。三档同尺横比（同一份冻结语料只换引擎）里 **v0.3.0 / v0.4.0 / v0.5.0 逐位相同，只有 0.6.0 双升**。

> **0.5.0 里程碑**：这一版只回答一个问题——**「换个完全陌生的场景，它还能不能找到」**。0.4 的 gold 池只有一个领域（这个插件自己的开发史），在那儿调出来的分数换到医学/法律/园艺/天文/财务就不作数了。诊断出来的病根不是词库小，而是**两套词形不在一个坐标系**：共现表学的是 `keywords` 的原词（降糖药 / 二甲双胍 / 氮肥过量），索引与问句却被切成二元组（降糖/糖药、二甲/甲双/双胍）——表再准也接不上。修法分两层：① 索引里多一张「碎片 → 整词」的桥；② 这条桥**不进常规打分**，而是单独听第二遍，两遍按 RRF 合并（第一遍权重 1、第二遍 0.5），所以**第一名永远是第一遍的答案**，桥只负责补位。读数（5 个陌生领域 × 12 条 / 10 条换说法问句，`node tools/probe-adapt.mjs`）：**换说法 hit@3 0.40 → 0.80**、第一名改判 **0 题**、关掉共现自学习掉回 0.30（增量可归因）、五域混库与单域持平；老读数一个字不动（gold 三档、`probe-cost` 快照 C5 逐位相同）。**31 支自检 / 3,523 条断言**。这条桥的边界也钉成了判据（A6）：词形桥只对中日韩词形生效，拉丁语料上两遍与一遍逐位相同——英文集（LoCoMo）复跑因此与 0.4.0 一字不差，见 `docs/EVAL-CLAIMS.md` A2.1。

> **0.3.0 里程碑**：从 0.1 的「把三套记忆插件合成一套」走到这里，它已经是一条能自证的流水线——180 个补丁版本、**24 支自检 / 3,323 条可执行断言**（约 200 秒跑完；这是 0.3.0 发布那一刻的读数，现状见 §六 与 [`docs/EVAL-CLAIMS.md`](docs/EVAL-CLAIMS.md) 表 A），每次调参都留下读数、否决记录和阴性对照；检索三档在 146 条宽池上的读数是**照抄 1.000 / 换说法 0.929 / 时间锚 0.889**（每档配一条「关掉这把刀就变差」的对照）。到这里接口面已经冻结：**8 个 `memory_*` 工具、一段 1,266 字符注入、7 层 SQLite 主库、format-1 市场索引**——0.3 之后只加字段不删字段、只加工具不改名，旧调用原样能用。同时首发到 npm（`npm i dsh-macro-memory`）、GitHub 与 awesome-dsh-plugin 目录。

## 逐版条目（README 里的长摘要，原样搬过来）

- **0.7.0：把「只在 Windows 上验过」这件事收尾**（0.7.0）：mac 上的 DSH 是有的（本仓根目录那份 `DSH-NEXT-2.0.23-next-universal.dmg` 就是），但开发机只有 Windows，所以这一版不问「mac 上跑得起来吗」，改问「还有哪一行只认 Windows」。**先取证**：解包 dmg 读 `Contents/Resources/runtime/{x64,arm64}/primary-runtime/runtime.json`，两份都是 `node: 24.21.0`，与本机 Windows 宿主自带的 `runtime/x64/primary-runtime/dependencies/node/bin/node.exe`（v24.21.0）同版本——`node:sqlite` 这条底线在 mac 上成立，插件不需要为了 mac 换存储；`Info.plist` 带 `ElectronAsarIntegrity`（asar SHA256 固定），所以 mac 上不能像 Windows 那样解包改写宿主，插件只能走 `profiles` 安装面，这本来就与 Windows 的装法一致。**再收口**：①新增 `lib/macro/platform.js`（`PLATFORMS` / `pathFor()` / `isWindows()` / `homeFor()` / `defaultDshHome()` / `resolveMacroHome()` / `HOME_HINT` / `hostFacts()`），`$DSH_HOME` 全树只在这里读一次、空白串当没设、不展开 `~`；②`store.macroHome()` 改为 `resolveMacroHome()`，删掉自己那份 `homedir()` 推导；③`snapshot.js` 的 `node:sqlite` 改动态导入 + `sqliteAvailable()` / `sqliteReason()`，取不到时 `openReadOnly()` 返回一条人话错误而不是整个插件 import 失败；`restoreHint()` 按平台给 `copy`/`del` 或 `cp`/`rm -f`，脚本行统一成 `node tools/restore-live-db.mjs --source "…"`；④新增 `tools/restore-live-db.mjs`（Windows/mac/Linux 同一套：拒在宿主活着时动手、备份三件套、覆盖主库并删 `-wal`/`-shm`、只读 `integrity_check` + 七层计数，`--dry-run` 只体检），Windows 的 `.ps1` 保留；⑤`sync-trees` 加 `cpTree`（`fs.cpSync` + 同一份 SKIP 规则，语义仍是只增改不删除），`doctor` 的两棵树根改从 `$DSH_HOME` 推并可用 `DSH_MACRO_VENDOR` / `DSH_MACRO_PROFILE_HOME` 覆盖，`check-market` 的宿主目录给 mac/Linux 默认值，`accept-live` 的进程创建时间在非 Windows 走 `ps -o lstart=` + `pgrep`；⑥`build.mjs` 把设置页 placeholder 从 `D:\data\meow-memory` 换成 `~/.dsh/macro-memory`（只改显示值，不动取值逻辑）。**判据**：`tools/probe-platform.mjs` 23 条——三平台路径推演（`D:\dsh-home\macro-memory` / `/Users/tester/.dsh/macro-memory` / `/home/tester/.dsh/macro-memory`）、`$DSH_HOME` 三种取值、分隔符走 `pathFor`、运行面字面量账（`lib/` 全树除 `SAMPLE_HOME` 那一行样例不许出现盘符；`process.platform` 与 `$DSH_HOME` 只许出现在 platform.js）、placeholder 已换、快照惰性导入、复原提示按平台、四支工具的平台分支在位、`docs/MAC.md` 与 README 平台段、版本三处一致，最后一条是**阴性对照**：判据对着故意写坏的样本必须判红（否则整支探针是自证）。**已知边界**：没有 mac 真机，mac 上的一次实际装包 + 建库 + 写一条 + 检索 + 重启注入仍未跑过；发布前该做的四步写在 `docs/MAC.md` 末尾「待做的真机冒烟」。

- **0.4.0：先把账算清，再动检索和写入两头**（0.4.0）：这一版七件事，全部带读数、全部有回滚开关（另有一次 **2026-11-22 的本地 LoCoMo 检索重测**：不算这一版的功能，但读数记在 [`docs/EVAL-CLAIMS.md`](docs/EVAL-CLAIMS.md) A2——hit@20 `0.651 → 0.7546`、MRR `0.3768 → 0.4953`，全程无 LLM）。①**口径单**——新建 `docs/EVAL-CLAIMS.md`，把「现在能引用的」与「已过期不得当现状的」分成两张表：表 A 是仓库闸门读数（30 支自检 / 3,511 条断言 / 两棵树 181 个文件字节一致），表 B 是 2026-11-20 那次 LoCoMo 端到端（71.95、recall@20 0.672 等），**表 B 一条都不许当现状引用**——2026-11-20 之后检索层又动了上百个版本，这期间没有重跑过端到端评测。②**查询分解**（`multiQuery`，默认 `off`）——复合问句按「跟 / 和 / 还是 / 哪个」切成 ≤3 段子查询，各补 ≤2 行到**原榜尾部**；原榜前 N 名一个字不动（append-only 是硬约束，不是优化项），所以这条改动能给的收益是「召回别漏」而不是「名次变好」：20 题双实体实测切开 20/20、救回 1 题、hit@3 `0.900→0.900`（数学上不可能涨，补充只落尾部）、命中率 `0.950→1.000`、MRR `0.777→0.784`、延迟 p50 `0.13→0.39ms`；gold 四档两态**逐题相同**，即「关了没损失、开了没退化」。③**写入端巩固**（`consolidate: 'off' | 'suggest' | 'write'`，默认 `suggest`）——写记忆时按三个信号判断这批材料该不该收成一条事件摘要：同项目关键词交集 ≥2 的近 7 天 ≥3 条（重复模式）、该层语义条目 < 8 条（慢路有空位）、这批里还没有巩固句（未巩固）。`suggest` 只把材料端给你，**一个字不写库**；`write` 才落一条 `topic` 摘要并在被合并条目尾部加一句 `（已巩固进：…）`——`status` 一个字不动，巩固不等于作废。判据是「桩 flow 数调用」而不是「看回执好不好看」：`off` 零次检索且回执逐字节不变、`suggest` 两次检索零次写入、`write` 恰多 1 条。顺带修掉一个真退步：巩固检查的两枪检索带 `internal: true`，不写「本会话已端给你看过」的账、也不抬召回次数——否则写完一条紧接着问「跟这条像的有哪些」会得到「候选一条都没有」。④**写入端通胀体检**——`memory_admin(action="hygiene")` 从六类扩到九类，新三把尺子都量**比值**（绝对量得跟「库里应该有多少条」比，那个数没人知道）：`selfecho` 关键词自证率（`keywords` 里有多少逐字出现在正文里，>0.7 报——那些词靠 BM25 本来就能命中，等于没扩召回面；关键词少于 3 个不判）、`unused` 召回闭环（命中过却一次没读过：为此在 `memory_read` 路径上新记一个 `read_count`，**只加在读路径，不加在检索路径**，否则「排进候选」会被当成「被读过」；老库从 0 起算所以刚升级会偏大，这写进了 hint）、`inflate` 层通胀（近 30 天 `fact` 条数 > 结论层 3 倍就报「写得多、收得少」，6/2 恰好 3× 不报）。`memory_read` 同时多一句抬头：正文里有巩固句时先说「这条是历史材料，没作废，但要看现在的口径读那一条」——巩固是归档（`status` 不动），与取代的退位（`status` 变 stale）必须分开说。⑤**写入端自动取代**（`autoSupersede: 'off' | 'suggest' | 'apply'`，默认 `suggest`）——meow 早就会认「同一件事的另一种说法」，但只印一句提醒，标不标 stale 全靠人；而长期库里最伤的不是「有条过期的」，是**旧结论冒充现状**。这一版把「判」与「处置」接起来：判据只吃五类硬事实（版本号不同 / 日期不同 / 状态词反转 / 同一单位的数值不同 / 同一文件名换目录），优先级也按这个序；不吃「读起来像」——代价不对称，漏报只少一条建议，误杀会安静地丢掉一条真结论。两道门槛分开：相似度 `0.3` 决定够不够格当候选，数值与路径两类另要逐字重复度 `0.5`（`3 条`、某个脚本路径这种 token 满库都是）；版本/日期/状态不吃第二道。三态与巩固同一条纪律：`off` 连那一枪检索都不打，`suggest` 只把建议贴在回执尾部、**一个字不动库**并给可照抄的 `supersedes: [...]`，`apply` 才真走 0.2.117 的 `markSuperseded`，写错的值一律当 `off`（这开关会改别人记忆的状态，配错必须退到最保守）。判据是数真调用而不是看回执：`off` 零检索、`suggest` 一枪 `internal` 检索且 `memory_update` 0 次、`apply` 才 `status: 'stale'`；能红证明两条——把 `suggest` 也接上写库 → S2 红，去掉 `repeat` 门槛 → S7 红。⑥**实体层与动态跳数**（`entity` / `dynamic_hops`，默认都开；回滚另有 `NEBULA_ENTITY_LAYER=0` / `NEBULA_DYNAMIC_HOPS=0`）——星图原来只连「记忆↔记忆」，实体（项目名、文件路径、工具名、版本号）在图里**没有位置**，问「这条路径出现在哪些记忆里」既问不出也没法从查询直接跳过去。这一版把实体抽成**独立一层**（`graph.entityLayer`）而不是塞进节点：`nodes` 的口径是「记忆」，节点数、度数、孤立、聚类、召回结果位全按它算，混进 400 个实体这些读数一起改写。只收四类硬事实，四个上限防它长成第二个图（`minMembers=2` / 上限 400 / 每条最多 6 个 / 标签 ≥4 字）；缓存是 JSON、`Map` 存不住，读回来按 `list` 现建索引自愈。第二件事是**动态跳数**：`hop >= 1` 时每条软边先问「这个邻居与本次查询还有没有词面关系」，低于 `0.2` 就跳过，有关系也只给 `0.45 + 0.55 × 匹配度`，而 `explicit` / `entity` / `project` 三条**硬边照走**（人工策展、同一标识、同一项目名都不是「读起来像」）。顺带修掉一个既有沉默 bug：`hops: 2` **从来没真正跑过第二跳**——`energy[]` 只在种子阶段写过，第二跳的 `e0` 恒为 0，被 `if (e0 < 0.06) continue` 整片跳过，于是 `MAX_HOPS = 2` 与「二跳再打一次」的注释一直是空的，而没有任何一条判据发现过它（探针都只问「一跳能不能捞到」）。回执三数齐报（问到几跳 / 走了几跳 / 砍掉几条邻居）——只报「省了」会掩盖「变笨了」。诚实读数：纯共激活边权重封顶 `0.440`，两跳衰减到 `≈0.049`，正好卡在合成门槛 `0.05` 下面，所以「拦掉串味邻居」省的是计算不是结果；第二跳真能产出条目靠强链路。能红证明三条：`e0` 回退 → E21/E22/E24/E31 红；去掉硬边白名单 → E23/E24 红；关层开关失效 → E29 红。⑦**共现自学习扩词**（`coocLearn`，默认开；`coocLearn: false` 退回手工表口径，`synBridge: false` 整层关）——换说法档 0.929 里有多少是人手写出来的？把同义词桥关掉只剩 **0.714**，也就是说那十八组手工词表补了 **+0.215**，而表没覆盖到的新说法一个字都不沾。这一版不再扩表，改成**跟着库自己学**：词源取每条记忆的 `keywords`（人写的真词，不是滑窗切出来的碎片），两级证据——同一条里出现的一对词记 +2，同一项目里**跨文档**各出现一次记 +1（不把项目内的并集直接两两配，否则「同条」与「同项目」会互相凑分，共享汉字的降权等于没降）；三道门（出现 ≥2 次、条件概率 ≥0.25、共享汉字的对子权重降到 1）加一道形态门（2–8 字、非纯数字、英文要像标识符）。学出来的表与手工表在 `synExpandOf` 第四参合流，**只扩 query 不扩库**。第一版拿 `tokenize` 的 bigram 当词源，真库 635 条、22,956 个 token 里只有 223 个词学到扩词，全是 `地全→门读` 这种碎片，14 道换说法题零增量——那段失败读数留在源码注释里。修好之后实测：窄池换说法 0.929 不动，**宽池照抄 0.977 → 1.000、换说法 0.929 → 1.000（14/14）**，把 `coocLearn` 关掉退回 0.929 —— 增量可归因，不是池子变大的运气；真库 hit@1 0.925 不动。这里还有一个必须说的边界：桥词得先在库里出现过（`df > 0`）。「自测 / 反省 / 远端 / 仓库」这类从没被写下来的说法，任何「从库里统计」的机制都学不到——那是词典问题，不是检索问题。能红证明四条：把词源换回 `tokenize` → K1 红；项目层改回「整份并集两两配」→ K2 红；去掉条件概率门 → K3 红；关掉共现后宽池仍 1.000 → G-W4 红。
- **0.3.0：把「能自证」收成可发布的东西**（0.3.0）：这一版不动检索算法，做的是把 0.2.x 一百八十轮攒下的东西收口成对外承诺。三件事：①**接口冻结**——8 个 `memory_*` 工具的名字与必填参数、1,266 字符的常驻注入、7 层 SQLite 主库布局、`plugin-market/index.json` 的 format 1，从 0.3 起只加不删（只加字段不删字段、只加工具不改名，旧调用原样能用）；②**读数封版**——146 条宽池三档（照抄 44 问 **1.000** / 换说法 14 问 **0.929** / 时间锚 9 问 **0.889**）连同 24 支自检的 **3,323 条断言**一起作为发布基线，`tools/baselines.json` 记每支条数，少一条判红；③**发布面收窄**——npm 包只带 `lib` / `vendor` / `cordis.patch.yml` / `README.md`（约 2 MB，`verify.mjs` 与 24 支探针留在仓库里），装包的人拿到运行面而不是开发面；`repository` / `homepage` / `bugs` 三个字段指向 GitHub，`dsh.bundle.patch` 指向 `cordis.patch.yml`，所以 `dsh plugin add dsh-macro-memory` 免构建授权直接装。
