#!/usr/bin/env node
/**
 * 一条命令验收整个交付物：把十一支自检脚本按固定顺序跑一遍，给一行一个结论 + 一个退出码。
 *
 * 为什么要有它：README 第 4 节列了十一支脚本，发版前得手抄一遍循环；抄漏一支（最常漏的是
 * doctor 与 probe-graph）就会带着「两棵树不同步」或「星图没连上」的状态发出去。顺序也是知识：
 * doctor 必须最后跑，因为它要读两棵树与备份目录；probe-graph 要给真引擎留时间。
 *
 * 两个约束：
 * 1) **只读**。它自己不写产品文件；每支子脚本按自己的约定沙箱 DSH_HOME（verify A8 那条硬约定）。
 * 2) **不用管道收子进程输出**。本机沙箱下 Node 的 `stdio:'pipe'` 会 EPERM（无法开命名管道），
 *    所以这里把子进程的 stdout/stderr 都重定向到临时文件，再用 fd 交给 spawnSync。
 * 3) **断言数要记账**（0.2.18）。只看「绿/红」有个盲区：某支脚本被改坏一半、剩下的断言照样通过，
 *    结果仍然是绿的。所以每支的 `PASS` 行数会和 `tools/baselines.json` 比：掉了就是失败，
 *    多了就提醒你「确认是有意加的，然后 --update-baselines」。基线里没记的脚本只提醒、不判红。
 * 4) **耗时也要记账**（0.2.19）。没有上限时，一支脚本卡死会让整条验收命令停在那里，
 *    分不清「在跑」还是「挂了」。每支带一个 `budgetMs`，超了就直接杀掉并报「超时」，
 *    顺带把「这支变慢了 3 倍」变成一条能读的信号。
 * 5) **变慢要说话，但不用判红**（0.2.20）。预算只挡「卡死」，挡不住「慢慢变成两倍」——
 *    每次验收都慢一点的退化，最后只会表现为「预算被一路调大」。所以每支的耗时和
 *    `ms` 基线比：慢了 SLOW_FACTOR 倍就在那行下面补一句 `~`，汇总里单独列一段，退出码不动。
 *    慢不一定是坏（机器忙、首次跑、杀毒扫描），但「没人说」才是真的要命。
 *
 * 用法：
 *   node tools/check-all.mjs                # 全跑，人读
 *   node tools/check-all.mjs --only=doctor,verify
 *   node tools/check-all.mjs --json         # 机器读（汇总 JSON 到 stdout，进度到 stderr）
 *   node tools/check-all.mjs --verbose      # 每支都打全量输出
 *   node tools/check-all.mjs --update-baselines  # 有意增减断言之后，重记基线（含耗时预算）
 */
import { root } from './_root.mjs'
import { spawn, spawnSync } from 'node:child_process'
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isNativeCrash } from './native-crash.mjs'

// [0.59.3 · 第六病] 干净 checkout（CI runner / 解出来的 zip）没有 node_modules，探针一 import
// `lib/index.js` 就撞 `import z from '@deepseek-ai/schemastery'`，8 支一起红在同一行。
// 钩子只补「裸说明符往哪落」，不改探针逻辑；装了宿主的机器上仍走宿主那一份。
const RESOLVE_HOOK = pathToFileURL(join(root, 'tools', '_resolve.mjs')).href

const version = (() => {
  try {
    return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
  } catch {
    return '?'
  }
})()

/** 顺序是知识，不是字母序：doctor 最后（要读两棵树与备份），probe-graph 前面（要给真引擎时间）。 */
const STEPS = [
  ['verify.mjs', '宿主 + 浏览器装配契约'],
  ['tools/probe-fusion.mjs', '真 vendor 端到端联动（含星图缺席降级 G1–G13）'],
  ['tools/probe-graph.mjs', '真 meow 库 + 真 nebula 引擎：节点/边/生命周期 G1–G11'],
  ['tools/probe-graph-focus.mjs', 'memory_graph 关系地图：可读类型/证据与有界摘要、只读计数、隐私过滤与孤立提示；原会话聚焦卡片、深链编码、缺星图降级、客户端只读名单保持'],
  ['tools/probe-blueprint.mjs', '人造记忆蓝图（草稿 → 发布）：草稿只落 sidecar 不落库、发布按 meow 表结构写真实行、memory_tree 记父子边、重复发布走更新不重复插入、缺项目名的 project 节点发布被拒、删中间节点子节点上提；P675 标题正文在 emoji 边界无损退让、派生标题和摘要共享同一安全截断，导入/更新/恢复/发布/候选/收编全路径保持一致；蓝图树的层数按可见的根到节点最短路径计算，祖先同时带根边与其他父边时不会把子节点多算一层（P718）'],
  ['tools/smoke-blueprint.mjs', '蓝图 HTTP 端到端（独立引擎）：工作区列表不依赖建图、建/加/发布三条路由、发布后工作区库里真有行与树边、/graph 里看得见（只认 label）、详情带 memoryId、蓝图页 200'],
  [
    'tools/probe-blueprint-ui.mjs',
    '蓝图 UI 契约：无原生 prompt/confirm、空态不挡画布、保存队列不丢最后一笔、选中/镜头保留、深链坏 id 有出口',
  ],
  ['tools/probe-blueprint-validity.mjs', '蓝图发布的时间版本账：首次发布不凭空造 validity 行、改正文补 baseline + blueprint 两段、区间首尾相接、as_of 在发布前后各读到各的版本、工具改过之后仍能闭合开放区间、正文没改重发不多记（2026-12-13 P74）'],
  [
    'tools/probe-hull.mjs',
    '星图项目凹包（纯函数）：三点闭合、面积为正、多项目各出一条且 key 不串、空输入不炸、pad 越大面积单调增、静态白名单只放行 star-hull.js',
  ],
  [
    'tools/probe-regions.mjs',
    '手动星图区域：star_regions 表与三条路由、3–64 点边界与坏点/越界/坏 JSON 全拒、按 workspace 取、UPSERT 覆盖、DELETE 幂等、demo 只读、重开库仍在',
  ],
  ['tools/probe-breadcrumb.mjs', '崩溃面包屑与自伤护栏（12-02 取证）：宿主侧日志格式/转义/span 成对/wrap 同步异步原样抛/心跳/start 幂等/轮转/写不进去也不抛、星图侧与宿主写同一文件同一行格式且副本只依赖 node 内置模块、refresh 进出与 finally 记账、轮询节流默认关（NEBULA_WATCH_DEBOUNCE=1 才开，12s 巡检语义不变）、rerank 入口与预加载都包了面包屑、六支探针不许把家目录指针写进生产 DSH_HOME'],
  ['tools/probe-delete.mjs', '删除彻底性（PLAN §3.2 B / P7）：软删之后星图也不许再认它——本地/相似/星图召回三条路都不返回、建图直接跳过归档条目（入度=出度=0）、path 必经已删节点说「路径不存在」且点明归档不等于删除、启动竞态不再抛 nebula.link is not a function'],
  ['tools/probe-export.mjs', '导出/导入无损（PLAN §3.2 A、C / §3.3）：60 条样本导出→回导逐字节相同（含 read_count 与层专属字段）、连线跟着条目走、六类敏感形态全中而 50 条普通中文零误报、Markdown 无替换字符、预览→裸 --apply 被拒→带印真写、重复导入全跳过、坏文件整批不写、CLI 与 API 同一份字；P638 --overwrite 预览区分新增与替换且下一步保留开关；P658 scope/visibility 矛盾整批拒绝，不将私密声明静默公开；P659 坏到期值整批拒绝，不静默变成永不过期；敏感号码先验发卡行 2 系列区间 2221–2720 与真实历法日期，越界号码和假日不误报，带有效校验码也不例外（P725）；P731：导入事务中途失败并回滚时，错误回执的已写入与已替换计数归零，不沿用事务内累计值，实际仍不留下半批数据，故障解除后的成功计数照常'],
  ['tools/probe-hitwords.mjs', 'W5 · F5 命中词：每条回执说得清「凭什么取到它」——词都来自问句且真长在这条记忆上、最长匹配不留「署脚」这类二元组碎片、最多 6 个不重复、对不上就不印、关掉开关（hitWords:false）字段与那行一起消失且命中顺序一条不变'],
  ['tools/probe-evidence.mjs', 'W5 · F14 证据计数：命中行尾的 ` · 证据 N` 是真从星图取回来的度数——孤立印 0、连上一条两头都变 1 且与 memory_link(path) 对得上、一次检索只批量问星图一次（不问每条一发、上限 40）、关掉开关（evidenceCount:false）走热更新重建后整行消失且逐字节与名次都不变、查不到时不印而不是印 0'],
  ['tools/probe-slots.mjs', 'W5 · F1 写入端四槽位：切得出来才落库、落的是宏层自己的 memory_slots（vendor 的 fact 表没被加列）、写入回执与 memory_read 印同一行格式、短句「天是蓝的」整条进 body 一个字不加、删掉那一行就读不出（存量不迁移的实证）、同条重写是替换不是堆两行、短 id 前缀读得回而撞车不猜、neighbors=0 与给 budget 时槽位行都还在；P677 四槽位派生文本按完整 Unicode 码点截断，emoji 不劈成孤立代理，保存、读取与回执一致；旧库没有 memory_slots 时读槽位与 memory_read 不代写入建表，缺表照旧报 not-found（P717）'],
  ['tools/probe-expiry.mjs', 'W6 · F9 新鲜度过期：显式 expires_hint 与只认截止语义的推断、历史日期不误判（0.48.0 的发布日期不是到期日）、宏层旁表 memory_expiry（vendor 表没加列）、读侧只提醒不删除、检索尾部点名过期条、融合榜把过期条压后但不移出、memory_update 改到期/清除到期且只改 project 不抹到期、expiry:false 时开关可关；P651 跨夏令时按本地日历推进，回拨日的明天/一周后/下周日期不提前；P652 清除到期幂等，本来没有提醒时不虚报写失败；P678 用三月时钟验年底/年末不被截成当月月底，下一年、正文推断与普通「到底」也分清；P681 英文 next 星期、in N days 与句尾 tomorrow/today/tonight 的动作承诺过推断闸门，中文星期写法与解析器同源，过去式与普通天气不误记；P682 英语事件名词与过去问句不再误记到期，明确的意愿、义务、情态、进行时和带宾语的祈使句仍可推断；P683 中文完成陈述与「发现／交通／大约」等词内误命中不再推断为到期，具体任务、义务和带开放动作的计划仍可推断；P688 「已经写好的报告」等完成定语不再把「今天要提交」误判成主句已完成，带「把」的完成句和过去复盘仍保持静默；单一与批量到期读取都不替旧库建 memory_expiry（P717）；超出日历可表示范围的相对日期按没认出处理，不再把正常到期旁表误报成写入失败（P722）；还有／已过期天数按本地日历日差计算，昨晚日终到期次日不会显示成已过期 0 天（P724）'],
  ['tools/probe-anchors.mjs', '0.73.0 原文锚点与正文指纹：source_quote/source_ref 落 memory_anchors 旁表、≤200/≤200 截断与超限回执、read 回执并进正文（预算含它）、指纹对/对不上/无锚点三种姿态、update 改写刷新指纹且保留原话、dream 取代与巩固改写同步刷新、as_of 回溯不比指纹、导出/导入/复原/蓝图恢复带旁表、删行后读不到、空 workspace 不建库；P677 长原文锚点与引用按完整 Unicode 码点截到 200 字再退让省略号，保存、回读与回执一致；P716 原文锚点读取改走独立只读连接，旧库缺 memory_anchors 时如实报 no-table 且读取不建表，显式保存仍能建表并回读'],
  ['tools/probe-assurance.mjs', '证据等级（P559）：新事实记自报、新教训记待证候选，升级或反驳必须附依据；正文不变可单独改证据，改正文则旧核验自动失效并明确警告；读回只用与当前正文指纹一致的记录，旧版回溯不拿来作证；旧库不建库不迁移；自动巩固与自动取代的合法正文改写按落库正文同步证据，原核验或反驳降级时明确提示（P587）；合并保留旧正文时不沿用未入库短稿的纠正标记或核验声明，fact 层也不因 corrected 误升级（P588）'],
  ['tools/probe-experience-inbox.mjs', '经验收件箱（P560）：只从真人主会话收明确纠正、长期决定、验证结果，默认待审且不自动写库；强制脱敏、摘录和待审总量有界、去重、拒绝理由也脱敏；CLI 人工接受才写正式记忆，重放不重复，拒绝只结案；P563 排除否定结果、疑问/求助与试探性决定，明确正例仍收；P565 自动采集默认关闭，未配置时普通聊天与高价值句子都不落盘，显式 opt-in 才启用，正式记忆由 AI 用现有工具自行判断；P662 去重指纹取实际保存的脱敏摘录（240 字符），并兼容旧版按全文算指纹的存量条目，同摘录不同尾部不重复占用待审额度'],
  ['tools/probe-project-pages.mjs', '项目专题页（P561）：人工保存有引证的策展摘要，不改写原记忆；立场冲突并存、乐观版本防覆盖、回滚只追加摘要版本；读回重验来源正文指纹、状态和证据等级并标陈旧；隐藏/缺失引证不泄露；CLI 与画像短入口可用且预算受控；多立场的并存争点按争点去重计数，交错排列的主张按首次出现聚组展示且不丢立场（P700）'],
  ['tools/probe-project-filter.mjs', '别名查询过滤（P575）：显式旧别名、规范名与大小写变体都覆盖同一项目的存量旧拼写、安全变体和归一新写入；多项目过滤各留身份、排除无关项目；未登记未知项目硬过滤；list 回执保留调用者原写法；轻量库存项目名清单与星图本地复核同口径；P628 已知项目名单按调用者 hidden 过滤，别人的私密项目名不改写自己的公开画像版本线、不进入可见名单'],
  ['tools/probe-search-versions.mjs', '版本检索（P567/P569–P586）：裸版本号与显式版本优先对应发布记录；口语版本史与当前发布问法按语义版本倒序，稀疏结果可从项目运维记录补充真实发布条目；组合语义识别演进问法，技术属性保持普通检索；点名或显式指定单项目时只在该项目内按语义号排，跨项目（含同时点名多个项目）按记录更新时间排；显式与口语旧别名按注册表归到同一项目身份，原名写法随别名表保存；限定具体项目时排除空或纯全局归属的公告，仅含真实指定项目的多项目记录参与，查询全局仍与中文别名同口径；补充读取尊重显式过滤与隐藏；项目画像只把与发布动作或版本标签绑定的版本号当作发布，外部依赖版本与明确否定的“未发布”不混入版本线、不顶掉真实版本；进一步只认明确交付的发布语义，计划、草稿、待定与旁述依赖或受影响旧版不进入版本线或排序；未交付否定与禁令同样排除，且只判断修饰本次发布动作的当前分句，不误伤前句旁述后真实发生的发布；发布归属还核对记录所属项目与明示主语，别名同身份仍归本项目，别家发布及其续列版本不混入；主语允许时间地点方式修饰并跨逗号继承，明确换成本项目可覆盖，别家作宾语不阻断己方，登记别名同身份正反均按 owner 判定；项目画像与检索共用归属证据，画像排除别家发布并保留同身份别名的真实发布（P577、P582–P586）'],
  ['tools/probe-search-hygiene.mjs', '检索卫生（P568）：过期命中在本地与预算重查后均排后且不删除，全过期时文案如实，截断标注用实际字数，重复写入复用 ID'],
  ['tools/probe-host.mjs', '真 cordis + 真 ToolsService + 真 SystemPrompt'],
  ['tools/probe-ambient.mjs', 'L0.5 现状快照：分层计数/规矩/新鲜待办/上限截断/空库坏库都不抛、库不存在时绝不建库、缓存与活开关、且 section 那份文字仍是静态的（动态内容只走 context，不然每轮打前缀缓存）；P618 用真实 32 位碰撞编号验证不同 hidden 集不共用快照，缓存键改排序去重后带长度边界的 SHA-256；规矩、待办标题与整段快照按码点判断是否超限，emoji 不会让未超限的内容被误加省略号或提前截断（P708）'],
  ['tools/probe-ambient-view.mjs', '注入取数要能按 agent 算 hidden：别人的 private 不进这段，回执写明按谁看'],
  ['tools/probe-update-cli.mjs', '用户自己的两门：update 的 append/patch/restore/status 与 forget 的 archived/stale 两种作废态，退出码＝合同（这次没改 / 找不到 / 没库可改一律退 2，只有真写进库才退 0），未知 id 不许补假安慰，空工作区不建 .dsh-meow'],
  ['tools/probe-stats-cli.mjs', 'stats 说的是库的真话：库账（active/stale/archived 分列、分层、项目、库文件大小）与星图账分成两节，图空但库里有条目必须说「不是记忆丢了」；项目名只差大小写时合并成一项并写出别名账，JSON 不再出现大小写撞键；只读（空工作区不建 .dsh-meow）；布尔开关不许吃命令（--no-nebula stats 仍是 stats）；旧库未知的 status 在概况里并入 active，合计、分层与项目计数一致（P727）'],
  ['tools/probe-cli-flags.mjs', '参数手误不许静默：不存在的长参数（含 --k=v 形式）与 -k 一律退 2、点名并给最近似的写法，且不许吞掉后面的命令；-- 之后以 - 开头的内容照旧当值；合法参数不误伤'],
  ['tools/probe-cli-numbers.mjs', '数字参数不许静默变成默认值：缺值、非数字、非整数、越界都退 1 并点名给范围；负数当值交给范围校验；校验先于加载引擎；remember 缺 project/keywords 给话不抛栈；合法 --k/--chars/--neighbors/--port 不误伤'],
  ['tools/probe-cli-help.mjs', '命令发现不许掉进整页帮助：<命令> --help 只给该命令的用法、相关选项与通用参数（search 42 行、remember 必填项、update --patch、import --apply=、serve --install-agent、snapshot 子命令）；未知命令退 1、点名并在差 ≤2 时给最近命令（serch → search），不再倾泻总帮助；无子命令 --help / -h 仍是完整总帮助，--help search 也认'],
  ['tools/probe-cli-exit.mjs', '读不到不许退 0：read 找不到 / 短 id 撞车 / 没回执一律退 2（--json 同样），project 名字一条都对不上退 2，但 project * 仍退 0、缺参数仍退 1；update/forget 的既有失败口径一并钉住'],
  ['tools/probe-cli-surface.mjs', '参数面自洽（静态扫描，不起引擎）：代码读到的参数都在 KNOWN 里（漏登记会让 `--新参数 值` 被判未知、吞值退 2）、KNOWN 没有死键（只在表里没人接）、HELP 宣传的每个 --x 都认（防帮助先写实现没跟）、cli* 辅助函数都在扫描名单里（防判据被新增辅助绕过）、KNOWN 每个键都在帮助里露面（防能用却查不到）'],
  ['tools/probe-doc-refs.mjs', '文档里「可以照着敲」的脚本引用必须真能敲到：只扫围栏代码块（叙述性提及与「不是 node tools/verify.mjs」这类反例本来就不该存在，一把抓会把 20 处历史叙述判成红）、根脚本（构建脚本与仓根 verify）同判、引用数地板 100（扫描器坏掉不许静默归零）、判别力自测（假围栏块必须报出两条缺失）'],
  ['tools/probe-redact.mjs', '出口脱敏 L1（PLAN-SECURITY §4.2）：15 条规则 + 三档 + 幂等 + 语料零误报 + 名单与 CONTENT_TOOLS 静态同步（R35 防「新增工具忘了登记」静默绕过）；JWT 规则同时识别无签名及短签名，入库提醒不复述凭据（P701）；审计日志轮转最后一步失败时保留两代原文，故障解除后重试仍保留上一代并继续追加（P732）'],
  ['tools/probe-client-ui.mjs', '浏览器侧四类 UI 向 slots 注册'],
  ['tools/coverage-audit.mjs', '17 个原工具 → 9 个统一工具的覆盖审计'],
  ['tools/param-audit.mjs', '参数级覆盖：原参数与必填都没退化'],
  ['tools/probe-toolsize.mjs', '工具清单与体积：17 个原工具一个不少、参数没有膨胀'],
  ['tools/probe-tools.mjs', '工具账本：每个脚本有归属、_root 导出不许白用、只读脚本真跑一遍'],
  ['tools/probe-project.mjs', '项目全景预算账：短回执原样 / 超上限给目录 / budget=0 全量 / group·limit 出口 / 空回答不压；P647 别名表 500 条满额新增整批拒绝，原表与行原样、不假报成功；P684 画像构造器和 memory_project 拼预算说明时的兜底截断不再切出孤立代理，ASCII 收口与预算内 Unicode 保持原样；项目画像的“最近／体检”日期与文档视图的“最近”日期按本机日历日显示，东八区凌晨不再落到前一天（P709）；项目修复计划的分组与近名审计按变体组对同一行只计一次，同一行写两个大小写拼写不再虚增条数（P723）'],
  ['tools/probe-restore-live.mjs', '复原活库前先体检源库、源库指到活库本身要拦住、dry-run 不写盘'],
  ['tools/probe-import-links.mjs', '导入的连线：对端在库里也接上，接不上的要进回执，重复边合并'],
  ['tools/probe-import-coerce.mjs', '导入时被兜底改写的字段与同文件重复的 id 都要逐行说出来；P658 矛盾的可见范围在预览前整批拒绝'],
  ['tools/probe-link-pending.mjs', '断线要撤掉待补队列里那一笔，队列本来就空时不许假称撤过；面板的过期欠账只统计本工作区当前视角可见的条目（P696）；已有旧欠账时若新请求写队列失败，面板同时披露失败并保留旧账，恢复写入后清零告警（P719）；P733 补连轮清队列写盘失败时如实报 cleanupFailed，没落盘的摘除不计入 dropped，恢复后重试与成功计数照常'],
  ['tools/probe-dream-supersedes.mjs', '整理账本那句「一次做完」给的 id 不能被切回 8 位'],
  ['tools/probe-round-args.mjs', 'k / content_max 给小数要说清按几条几条算，整数不多话'],
  ['tools/probe-mute-missing.mjs', '静音时星图还没巡到：要说清等一轮再试，不许报成摘掉 N 跳'],
  ['tools/probe-update-private.mjs', '被别人拒掉的更新不许留底、不许改 last_editor，也不许说「留底了」；P606：版本号变化另存新条时继承原条目的 owner 与可见范围，私密新版仍只对原作者开放，共享新版保留原 owner、记下实际编辑者，显式改范围只作用新版本且旧版边界不动；P607：合并命中别人的条目时，调用者不能借 scope/visibility 收窄或放宽原主人的边界，原作者调整自己的条目仍照常生效；P608：显式 private 的更长增补只可合并进本人拥有的条目，不能借整段包含升级扩写别人的共享正文，自己的私密增补和公开协作合并仍照常生效；P609：带首尾空白的 user/soul 按落库层归一后决定默认私密边界，归属、默认范围与合并守卫不再错当 workspace；P610：显式 private 的逐字同文也只并本人条目，跨所有者另存私有副本，不把私密标签、重要度或文档写进别人公开行'],
  ['tools/probe-link-visibility.mjs', '别人 private 的目标不许连、不许排队——星图是共享的，排进去会被所有者补上'],
  ['tools/probe-project-scope.mjs', '项目全景对别人的 private 项目不许下「库里一条都没有」的结论，只能按可见范围说'],
  ['tools/probe-project-readonly.mjs', '项目全景只读边界（P552）：空工作区查项目、全局组、文档和预算提示都不建库或会话文件；已有库仍正常读内容并记查询'],
  ['tools/probe-lifecycle-times.mjs', '生命周期时间（2026-12-13 P164 · issue #3 F4）：created_at 只在写入时定、updated_at 只随改动前进、dream 封存只许往前推、到期提醒另存旁表不改 status'],
  ['tools/probe-project-alias.mjs', '别名表要记谁写的；旧名在你看不见的范围里时要说明它会改到别人的行'],
  ['tools/probe-foreign-private.mjs', '星图索引所有工作区的库：别处的 private 条目要并进 hidden、带前缀的节点 id 也要认得出，否则 private 从扩散里漏出去'],
  ['tools/probe-fresh-visibility.mjs', '自己的库还没建出来时也要算可见性：新工作区的第一次检索不能把别处的 private 顺着星图扩散印出来'],
  ['tools/probe-timestamps.mjs', '时间戳合同（issue #3 F4）：created_at 不随更新变、updated_at 才是最后一次写、读不改 updated_at；没有 dream_at 列，封存只推进 updated_at；GLOSSARY 写清「更新时间新 ≠ 内容被确认过」'],
  ['tools/probe-cmd-stuck.mjs', '命令连续非零退出要进事故账（宿主不把退出码当工具错误）：按工具配对、成功即断、连续 5 次才报 cmd-stuck；反思摘录预算 12,000 字'],
  ['tools/probe-suspect-visible.mjs', '错边账 / 修过账按视角收窄：别人 private 的跳要略掉并说清几跳，公开跳照旧'],
  ['tools/probe-admin-frac.mjs', '条数类参数给小数：要说清按几算、零头不算'],
  ['tools/probe-doc.mjs', '长文文档账：docId/docTitle 写得进、同篇合并与只给标题的提醒、docScope 按 id/标题取整篇且不被 k/min_rel/band_keep/dedupe 裁剪、无 query 按写入时间、插件层透传、项目 group:"docs" 视图、老库自动补列'],
  ['tools/probe-words.mjs', '口径总账：手册、schema、常量、对外文案说的是不是同一件事'],
  ['tools/probe-audit.mjs', '第九工具 memory_audit：只读诊断预算/连线/星图/快照/已入库密钥，findings 带 suggestedTool/suggestedArgs，零写入'],
  ['tools/probe-recall.mjs', '召回校准：相关度优先、重要度进分数、死条目/层过滤/长句召回'],
  ['tools/probe-merge.mjs', '合并账本：关键词并集、归属不搬、变短默认不换、overwrite 才换'],
  ['tools/probe-dup.mjs', '跨层重复：写时点名另一层、检索折叠逐字级重复、dedupe:false 看全量'],
  ['tools/probe-similar.mjs', '相似检索：基准与候选同一把尺子、本会话刚写的也算候选、端过的不再端'],
  ['tools/probe-similar-hidden.mjs', '相似检索的可见性：别人的 private 不能当基准、也不能出现在候选里（2026-12-13 P31）'],
  ['tools/probe-ruler.mjs', '两把尺子：相似度（cosine）与逐字重复度（词集 Jaccard）并报、与写侧合并判据同源、长文嵌一句要点名'],
  ['tools/probe-gold.mjs', '准确率量尺：40 条真实样张 × 45 条自然问句，hit@1 / hit@3 / MRR 三档 + 阴性对照'],
  ['tools/probe-mq.mjs', '查询分解量尺：20 条双实体问句上 off/conservative 两态（原榜前 3 不动、名次不变差、有增量、阴性对照）'],
  ['tools/probe-consolidate.mjs', '写入端巩固量尺：桩 flow 数调用——off 不发 search / suggest 不写库 / write 恰好多 1 条 / 语义层满只提示并条；建议中的旧条日期优先取检索的 day，缺省时按本机日期转换毫秒时间戳并兼容 ISO 日期（P710）'],
  ['tools/probe-maintenance-unicode.mjs', '自动巩固与取代的派生文字保留完整 Unicode 字符：摘要小标题、超长首行、自动落库、显式取代与读回长标记都不产生孤立代理或替换字符；旧条正文、状态和普通截断保持原样（P689）'],
  ['tools/probe-hygiene.mjs', '写入端通胀量尺：真库数 read_count（检索不冒充读）/ 自证率与层通胀的阳性与阴性对照'],
  ['tools/probe-supersede.mjs', '自动取代量尺：桩 flow 数调用——off 不检索 / suggest 一个字不写库 / apply 才标 stale / 五类判据各有阴性对照'],
  ['tools/probe-stale-reactivate.mjs', '退位旧条生命轨迹（P801）：带取代标记的旧条不能原地改回 active，正文改写不能擦掉谱系句，归档后连线提示也给追加恢复路线；普通条目 stale/archived→active 照旧，恢复须追加新条并 supersedes 当前继任者'],
  ['tools/probe-entity.mjs', '实体层与动态跳数量尺：四类硬事实 / 层不进图 / 软边第二跳按词面收 / 硬边照走 / 缓存往返自愈'],
  ['tools/probe-ppr.mjs', '0.73.1 PPR 多路径关联扩散（借鉴 spatial-memory-engine）：默认零改动 / 多路节点反超单路 / 旧漏召回被捞回 / ppr-only 保留位上限 / dynamicHops 与跨工作区约束 / 500 节点封顶 / NEBULA_PPR 开关 / P664 满额召回为可见的跨工作区候选补位，同时保护 PPR-only 名额且不计隐藏项'],
  ['tools/probe-cooc.mjs', '共现自学习扩词量尺：词源是 keywords 不是切片 / 同条 2 跨文档 1 / 三道门 / 真进召回 / 库越大越准 / 开关与缓存口径位'],
  ['tools/probe-adapt.mjs', '跨领域适应力量尺：5 个陌生领域 × 12 条，换场景换说法 hit@3 / 阴性与消融 / 两遍只补位不翻盘'],
  ['tools/probe-decl.mjs', '声明对端账：同域词面干扰三条（md01 / tw01 / yy07）——平权与字段加成的落差、歧义类名折扣、对照表不吃加成、单字桥只补 OOV 且不参与已有字面证据、八开关归位退回 0.6.38 并归因到 F25 邻近先验、一句话的对照也当桥（F34）'],
  ['tools/probe-cost.mjs', '效率量尺：三档语料（40 / 400 / 1200）的 p50/p95、结果快照、缓存只许省时间'],
  ['tools/probe-idf.mjs', '规模自适应 idf 的开关账：默认关 / 小池不动 / λ=0 等价 / 闸门与旋钮真接上 / 成本 ≤2ms'],
  ['tools/probe-empty.mjs', '空回账：库外词不顶掉能命中的词、不凭空编、老护栏不回退、正常问句两态逐位相同'],
  ['tools/probe-determinism.mjs', '定序账：同一问句同一答案——重复/跨进程/打乱插入顺序都逐位相同，并列按更新时间与 id 自然序'],
  ['tools/probe-literal.mjs', '单字问句账：一个汉字切不出词也不许说「没有」（keywords 也认、停用词不开口、定序不看插入顺序、挖掉兜底即红）'],
  ['tools/probe-dirty.mjs', '脏记忆账：一条缺 keywords / 一条 null 行都不许把整次检索打成异常（逗号串也当词表、坏元素不凭空命中、挖掉归一化或入口闸即红）'],
  ['tools/probe-monotone.mjs', '单调式账：版本 / 支数 / 断言总数 / 耗时预算这类会随时间前进的量，只许写成单调式（地板只抬不降、历史里程碑保留自己那版的数字、扫描器能红）'],
  ['tools/probe-rigor.mjs', '量尺账：连跑 3 次 std=0、语料与问句换顺序读数逐位相同、索引本身换序也逐位相同（df/倒排/tf/avgdl，F35 R7）、独立 scorer 交叉验一致、注入位置偏置必红（这把尺子不许自己先抖）'],
  ['tools/probe-signature.mjs', '签名账：库没变时不许重付签名钱（按条记账、比的是值不是对象身份、就地等长改写与改 keywords 元素都要变、脏形状走直算、记账后快 5 倍以上、只按身份记账的坏实现必红）'],
  ['tools/probe-verbatim.mjs', '原样匹配账：库没变时不许重拼 haystack（懒建+随索引缓存、改正文/project/keywords 都要跟着变、与现拼口径逐位等价、无标识符问句一条不建、只按条数缓存必红）'],
  ['tools/probe-order.mjs', '定序账：只排前 k 不许改任何一名的顺序（与全量排序逐位对拍、截断长度、档位同步、k<=0 退回全序、并列按 id 自然序、指认档恒 -1、换序不变、丢档位筛选必红）'],
  ['tools/probe-hotpath.mjs', '热路账：回执对象不许先挂后摘（不再用 delete、平行数组不跨查询残留、原样补分/层级意图/断言密度只落在该落的那条上、自适应换尺子要清缓存）'],
  ['tools/probe-packtool.mjs', '0.29.0 · K1b 工具层打包：真库文档不带 session 时也要能并（keyOf 显式传键、不碰 docFromRow 也不点亮 F21）；块内正文按 created_at 排成对话顺序；块几何 ids/pack 完整、块分数=块内最高分；pack 默认关、pack:false 与不传逐位相同；render 标「同一段对话的 N 轮并成一块」'],
  ['tools/probe-pack.mjs', '0.29.0 · K1 片段打包：同段轮距 ≤2×窗口的命中并成一块（只改回执形态、不动分数与次序）；默认关（不传 pack 与 pack:false 逐位相同）；块的 id=最高分那条、ids 按对话顺序、content 同序拼接、分数不改原对象；maxN=5 封顶后另起一块而不是丢掉；没有 session 字段的库原样返回'],
  ['tools/probe-cover.mjs', '覆盖度账：顺倒排往回加，不再每条×每个问句词重算（两条路对拍逐位相同、覆盖度语义没变、空手问句不留 NaN、换尺子那趟先重记账）'],
  ['tools/probe-score.mjs', '打分账：顺倒排打分，不再每条×每个问句词查表（倒排记着词频与字段命中位、两条路对拍逐位相同、字段权重仍按每问参数算、换尺子那趟候选先重铺）'],
  ['tools/probe-hydrate.mjs', '水化账：扫描期只铺够定档的瘦回执，入选的 k 条截断后再水化（两条完整路对拍逐字节相同含键序、_di 不泄漏、trimmed 属性在、可选字段照旧省略）'],
  ['tools/probe-cand.mjs', '候选账：倒排下标并集不再用 Set（位图 + 首见序候选表、两处去重、与 Set 算法对拍、倒排开/关两路逐位相同、扩词那条路真的被走到）'],
  ['tools/probe-band.mjs', '定档账：阈值定档不再全量排序（桶计数排序 + 段扫、桶 0 特判、小端退路只排前 n 个、与排序链 500 组逐位相同、同桶比值 ≥ 0.85、复用缓冲不串味）'],
  ['tools/probe-sigrow.mjs', '签名账：条级哈希校验改按数组下标对齐的侧表（只在同一数组第 2 次访问才铺行、与每次新建数组那条路逐位相同、计数口径不变、八种改法必被看见、脏值不合并）'],
  ['tools/probe-docid.mjs', '身份账：检索入口每问现造的文档对象会打掉引擎的签名缓存（行按「id + 十字段指纹」复用文档对象、表按「逐引用相同」还回或就地换格、签名与现造逐字相同、脏行不炸、生产口径含 bumpHit 那轮也要快 5 倍以上）'],
  ['tools/probe-sigseal.mjs', '签章账：每问一次的整表签名校验改成「只认版本章」（稳定数组自己记内容变没变、la/importance 等非签名字段变了不重算、签名字段一变必盖章、换格不比指针、长度变化必盖章、生产口径含 bumpHit 也要快 1.4 倍以上）'],
  ['tools/probe-terms.mjs', '术语对照桥：库里的「口语＝术语」条目既当同义词源又当降权对象（五域五条全判出、18 对全挖到、真库零误伤、问事情时对照表不许抢第一、问术语时免降权、明确声明优先于统计共现、关桥换说法 hit@1 塌一半、同词池一处不动、冷域换说法 hit@1 ≥65% 钉基线）'],
  ['tools/probe-lex.mjs', '词法账：分类不再逐字符跑两条 Unicode 正则（BMP 表由那两条正则自己扫出、惰性建一次、单码点快路 + 星外退路、全 1,112,064 码点与旧正则相同、切段与语料逐串相同）'],
  ['tools/probe-cold.mjs', '冷建账：建索引不再把同一批字段切两遍（切词拆成分段 + 成词两段、字段各分段一遍单趟填 plainToks·bodyLen·titleSets、每条不再配 seen Set、分段与成词都与整串口径逐 token 相同、五张表与老表达式逐条相同）'],
  ['tools/probe-db-index.mjs', '排序索引（0.36.0 · R48–R51）：七张 level 表以前连一把索引都没有，`list()` 发的 `WHERE status=? [AND project=?] ORDER BY created_at DESC` 只能 `SCAN` + `USE TEMP B-TREE`。11 条判据：七表 `(status, created_at DESC)` 与五表 `(status, project, created_at DESC)` 都在位（soul/user 没有 project 列，不许有）/ dream_log(run_at DESC) 与 memory_revisions(memory_id, id DESC) 在位且旧的单列索引已退场 / 10,000 条下三种真查询的 `EXPLAIN QUERY PLAN` 都出现 `USING INDEX idx_…` 且不再有 `TEMP B-TREE` / 老库把索引全删掉再 open 一次就补齐、数据不丢、计划重新走索引 / 有索引与无索引的 `list()` 返回同一串 id（逐字相同）/ 代价有上界：2,000 条写放大 < 1.5×、库体积增幅 < 60%（PLAN 原估 15% 太乐观，实测 10,000 条 +44%，两把复合索引的键约占行体积四成）'],
  ['tools/check-client-bundle.mjs', '组合产物 16 项'],
  ['tools/probe-inject.mjs', 'nebula 常驻注入只剩稳定 RULE'],
  ['tools/check-yaml.mjs', 'profile patch 与 bundles 体检（不记账：条数随本机 profile 变；有 profile 时装配不全就红）'],
  ['tools/check-market.mjs', '市场索引：宿主校验器真读一遍 + commit 是真提交（tag 那趟索引必然落后一版，记 SKIP 等发完补记）'],
  ['tools/probe-load.mjs', 'DSH 自己的加载器判据说能不能加载（含装配后的条目）'],
  ['tools/probe-nebula.mjs', '星图面板层：引力换算、局部图 N 跳、标签淡出与面板接线；P672 磁盘图缓存逐层验行，坏容器退回重建、旧空账本兼容；P674 新来源自举按无向对去重、逐条候选守住 80 条上限'],
  ['tools/probe-nebula-text.mjs', '星图文本截断按 Unicode 字素簇边界收口：完整的肤色/变体选择符 emoji 不再被误退，国旗与组合重音不切半，普通代理对与孤立代理清理保持原样（P676）'],
  ['tools/probe-nebula-link-unicode.mjs', '星图短键、手工连线与屏蔽备注在持久化边界尊重完整字素簇：工作区键与可搬运恢复一致，长备注不落成替换字符，真实建图保留显式边；ASCII 与完整落界的表情保持原样（P690）；真实适配器 slugKey→discoverSources→scanAll→SQLite→buildGraph 同一安全键，共享入口一致且手工边保留（P691）；事件旁表的长载荷按字素簇限长，真实 addLink/addMute 的备注、事件读回与 ZWJ 组合保持完整（P692）；记忆来源归属核对真实窗账的发起会话标识，异会话不冒领、混账选同会话旧式无标识保留近似（P695）'],
  ['tools/probe-nebula-adapter-labels.mjs', '星图外部来源的标题与标签按完整字素簇截断：笔记正文自动取首行、笔记显式标题、外部推送落盘再扫描、外部 SQLite 有标题及无标题回退都保留完整 emoji、肤色修饰符、ZWJ 与国旗；46/42 码元上限、原有省略号、恰好落界与 ASCII 正对照不变（P693）'],
  ['tools/probe-nebula-routes.mjs', '星图前后端路由对齐：面板每个调用在后端都有落点（点了不会 404）'],
  ['tools/probe-nebula-path.mjs', '星图证据链在跳数预算内保留可达状态，面板离线回退与宿主对同一小图给出一致的路径、强度与越界空结果（P650）'],
  ['tools/probe-nebula-diagnostics.mjs', '星图诊断报告脱敏含空格的绝对路径：堆栈与来源错误、Windows/Unix/UNC与撇号目录均不留残片，普通错误说明和原有紧凑路径保持原样（P653）'],
  ['tools/probe-nebula-ledger.mjs', '星图会话账本的保留窗口同时约束注入列表、已见与外部已见，旧 uid 被挤出后可重新触达，冷却表不计作会话（P654）'],
  ['tools/probe-nebula-adapter-sqlite.mjs', '星图 SQLite 适配器尊重单表自定义 levelField 并规范化层名；显式 columns.level 保持优先，空值回落 defaultLevel，自动识别、多表映射和常规字段读取照旧（P663）'],
  ['tools/probe-nebula-adapter-walk.mjs', '星图文件来源的截断账：恰好在文件数上限时不误报，确有下一份符合条件的文件才标截断；忽略项与深度上限不算遗漏，notes 来源与聚合警告口径一致（P665）'],
  ['tools/probe-nebula-ingest.mjs', '星图外部推送：同批重复 uid 按最后出现顺序淘汰且跨批刷新/普通追加保持原样（P666）；中文、含标点或路径字符、超长的来源名各落带摘要的独立文件，旧式英文文件名与 external 继续可读（P667）；无需清洗的短读取键沿用旧值，被截断或清洗的长来源键带稳定摘要，避免同前缀同 uid 节点身份碰撞（P668）'],
  ['tools/probe-nebula-share.mjs', '星图离线快照的关注切片裁剪：低重要度起点仍保留，其余名额按重要度与访问量取；范围或项目/工作区切片仍纯按优先级，未裁剪、隐私隐藏、真实载荷的正文与切片内连边照旧，页面说明如实标注关注节点优先（P669）；P673 离线快照固定匿名标识，去除路径型签名、内部诊断与主目录，告示重建为安全的已知事实，在线诊断照旧'],
  ['tools/probe-nebula-origin.mjs', '星图详情出处：转写未出现时的空结果不缓存，真实转写稍后落盘并刷新索引后，同一引擎能补回最近一句；已有出处仍可缓存复读（P670）；转写稍后增长、更近原话加入或时间窗变化时重新求真，空结果不缓存，命中按转写指纹与时间窗缓存，600 码元摘录按字素边界截断（P694）'],
  ['tools/probe-route-prefix.mjs', '路由前缀围栏：只认 /api/memory-nebula 本身与 PREFIX/ 开头，假前缀与无关路径一律 null（2026-12-13 修 slice 越界命中）'],
  ['tools/probe-ctx-hidden.mjs', '上下文邻居的可见性：memory_search 的 context=N 带出来的前后行也要过 hidden（别人的 private 不许带着 200 字正文进回执）；顺带钉住邻居正文按码点截断（2026-12-13 P71）'],
  ['tools/probe-read-history.mjs', '读记忆也能看时间线：memory_read 带 history:true 时按旧→新列出最近 10 段版本（含 reason/状态/字数/首句与「←当前」），更早的段数要说清；默认读取不多话；别人的 private 连时间线都不给（2026-12-13 P76）'],
  ['tools/probe-bench-source.mjs', '评测读数要出处：写进 hit@N / MRR / recall@N 的数字却没说是哪把尺子量的，回执要提醒（remember 与 update 两条写路径都认）；普通数字、日期、版本号不吵（2026-12-13 P75）'],
  ['tools/probe-private.mjs', 'private 权限账：整条读、短 id 歧义清单、memory_update 写路径三条都要过 hidden——别人的 private 不许读出、不许列进 candidates、不许按 id 改动（2026-12-13 修读路径晚期过滤与写路径零校验）'],
  ['tools/probe-engine-close.mjs', '同进程多引擎：关掉一个引擎不许关掉别人工作区的库（closeAllDbs 是进程级的）；换全局目录只选目录、不许把旧目录搬走——临时 home 与临时库，不碰真库'],
  ['tools/probe-p3-sec.mjs', '外壳与边界（P3 批）：CSP 与 ?api= 收窄、断连结算、UNC 拒绝、快照 key 归一、口令命中文件轮转、注入截断不劈代理对、路径解析、服务卸载幂等、P632 目录键完整摘要与旧路径兼容、P633 首次访问复制旧目录隔离后续写入——纯函数与临时目录，不装引擎不联网'],
  ['tools/probe-reinject.mjs', '压缩后重放账：lean 默认只展开当前项目、其余项目给目录；written 最近 5 条全文 + 旧条目指针；full 逐位回退；injectedIds 记全'],
  ['tools/probe-edge-review.mjs', '轻量连接审查：提示词入口与 dream 首轮注入都在位，不启动 DSH、不碰真实库'],
  ['tools/probe-budget.mjs', '注入预算账：默认不限与旧拼法逐位相同、设上限后九档一律不超、压缩留查询句与首句、条目头不丢、压了必自述、极小上限只给骨架、段级预算保头尾、两档省 55%/65% 钉基线'],
  ['tools/probe-floor.mjs', '命中闸门账：默认 0.35 线下（0.6.45 从 0.45 下调，真库读数逐位相同、gold 召回更好）弱命中被挡而强命中照旧注入、关闸逐字回到 0.6.39、被挡的条目不进 seen 也不加 hit_count（下一轮还能来）、门槛可调且方向单调、非数字回默认/负数夹成 0、回执与日志都看得见 floor 与挡了几条'],
  ['tools/probe-digest.mjs', '条内摘要账：默认 240 只压超长条目、短条目逐字不动、首句必留且与问句重合的中段句能被选出来（中文按 2-gram 切词，不再是「只留首句」）、硬信息句保底、0＝不限时逐位回到 0.6.40 且无指路行、与 injectMaxChars 叠加取较小者、坏值非数字回 240/负数夹成 0'],
  ['tools/probe-abstract.mjs', '长条目摘要账：`memory_search` 对 >400 字条目给 60–100 字摘要并标 `abstracted`、不再冒充全文；`memory_read` 仍给全文；`abstract:false` 回到 300 字截断、短条目逐字不动、`content_max:0` 仍是全文；摘要不会把 `truncated` 一起标出来'],
  ['tools/probe-cost-on-demand.mjs', '成本防线：摘录逐字等于原文且按码点计预算；search/read 默认只给命中附近摘录、短条原样、read 按章节/命中词/全文逐级展开；强/中本地证据不扩散星图，弱命中、过期或显式关系起点才自动升级；重排缺模型按目录只提醒一次；常驻状态只带规则与未收尾待办、内容寻址版本稳定、硬封顶（2026-12-21）'],
  ['tools/probe-vocab.mjs', '词表最近词账：`noSuchWord` 时从真库 active 词表按字面相似度给最多 3 个候选、没词时闭嘴、正常命中/纯噪声/空库不出现候选句；候选随 project/level/status 收窄，不跨项目荐词；`as_of` 回溯不拿今天的词表荐词；archived/stale/hidden 不进词表'],
  ['tools/probe-rhythm.mjs', '注入节奏账：两道闸默认不生效（不传字段＝0.6.43 逐位相同）、会话累计预算到顶整轮不注入且账本不被改坏、同话题只挡「不比上轮明显更相关」的条目（换话题/上轮低分/短句三条阴性对照）、词面与最高分真的写回会话文件、五个配置面与面板字段表一处不漏'],
  ['tools/probe-session-cap.mjs', '会话账本的 searched / accessed 有上限（P73）：长会话里写盘只留最近 600 条、最老的回到候选、没被截掉的仍然不重复给、截断点在 writeSeenFile 而不是某个 mark* 调用点'],
  ['tools/probe-neighbor.mjs', '邻域纠错账：弱邻居（<0.35）不注入也不硬凑、强邻居与卡门槛的一条不少、尾部给出**现成**的 nebula_link(mute) 命令、未沾词的条目打标并点出来、尾部不挤掉条目、minScore 调 0 弱邻居回来（阴性对照）、配置面 schema/白名单/注入器一路接上、账本目录按天/按数清理且写盘按 400 条裁剪；P642 错边账读侧只统计当前执行者可见的边，隐藏端点不进入 withheld 或诊断日志；P661 错边账按双端可见性过滤：私有起点（含 8 位短前缀）不再压住公开邻居，读账和统计一致，原账本保留；P677 修过账备注按完整 Unicode 码点收尾，长备注落盘、读回不含孤立代理，ASCII 限额不变；P730 邻域修过账与错边账写盘失败时如实返回失败或零，不把内存里的新增、撤销或销账报成已落盘，恢复写入后正反对照照常；P734 星图屏蔽成功而错边观察账写盘失败时，单对回执补警告，批量只计已屏蔽的跳数并点名仍未清掉的观察记录，不把星图成绩与本地销账混成一句；恢复写入后只销本次命中的旧账，未涉及的错边保留'],
  ['tools/probe-settings.mjs', '设置面板账：六个注入/邻域旋钮真的进 FIELDS（分组、bool/num、不带 sub）、出厂值与引擎和融合层默认逐个相等、三语文案齐全且 zh 没被双转义、UI_KEYS 一条不少、写根键能被 resolveConfig 读回（旧嵌套段铺底、根键覆盖）'],
  ['tools/probe-injectlog.mjs', '注入账本：memory_admin(action="inject") 念 dream-debug.log——六个闸门读数逐键读到、spent 取除号前那一半、hit 三态（yes/null/缺字段）、四种挡下出口各归位且坏行不算账、两代日志连读、字数合计能验算、「没账/读不出/旧格式不全」三态分开说、limit=0 只关明细、闸门读 config 不写死、面板只读字节不变；P697 真正隔离空账与读取失败，全部或部分日志读不动都明确报出份数与错误，能读到的照算并标缺口；P703 最新会话零字时不计入其他场次或未列余量，有字时本场另列（多场截断余数与实际一致）'],
  ['tools/probe-ledger-route.mjs', '账本路由（0.62.0）：GET /meow-memory/ledger 真起 handler——注入账与成本账同源读出、stats 的轮数/字数/失败/均值和 byReason/byTool 逐格对得上、limit 透传、token 只给区间并明说「不是账单」、降级告警为 0'],
  ['tools/probe-inject-budget.mjs', '运行时注入预算账：没文件逐位回配置、只写显式给的五段（不把默认值顺手写盘）、子段不得大于 replay 且夹取出声、真构建立即生效并落 inject-snapshot、坏 JSON fail-open（注入照跑且 source=runtime-invalid）、dream 只按水位给建议不自动改、reset 只删预算文件不动记忆库、schema 五段齐全、拿不到工作区读写各有独立出口、配置里的 injectMaxChars 从 meow 段进得了面板（0 说成「不按字数截」）、P637 分步覆盖先合并历史值再校验父子关系，降 replay 时收住既有子段并报告；配置或上层上限更小时写回执与面板并列请求覆盖和实际生效值；dream 水位日志读不出来时明报文件名与错误码，不冒充还没有 inject-snapshot 记录（P707）'],
  ['tools/probe-injection-config.mjs', '注入配置真的进入自动命中（P655）：重新候选轮数与长度惩罚、三段式开关及上限四项从 resolveConfig 传到 buildHitInjection；真实 pre-step 钩子下隔 2 轮会放回旧条、写 reinject=2/released=1，设 0 轮仍永久排除，开启三段式按配置上界压缩，关态保留原文；P656 补记未注入轮次，小候选池见底或聊别的话题时空轮也计入经过轮数，到期后依序放回，成功盖章仍按实际注入计'],
  ['tools/probe-revision-warn.mjs', '回滚留底失败要说出来（P151）：正文改动时改前版本没存下（memory_revisions 旧形状、写失败）——回执不许只说「已更新」，要写「没留成底 / 退不回上一版」；留底成功时照旧说「🕘 改之前那一版留底了」，restore 也确实没有可退的版本'],
  ['tools/probe-reflect-settle.mjs', '反思待验卡按窗口/轮次结账（P153 · issue #2 B10）：卡上带 session/turn/plan，别的窗口不替它结、写失败不算跟进、一个字没写、过期不冒充结论。P616：多步已验证的成功轮必须提醒提炼流程，待验卡要求真正成功写入或更新 lesson 正文；只写 fact/project、只改元数据、「无需记忆」和失败回执不算兑现，legacy 无要求卡照旧；P621：轮末只验收回执所指向、真实落库且唯一 active 的 lesson；同轮标 stale/archived、给归档条补正文、先活后归档均不算兑现，原新建/更新正对照保留；P622：PTC 的 tool/ptc-dispatch 按自带 isError/content 作为结算结果，失败写入、已下线正文、PTC 子调用退出码/错误及成功流程计数走同一口径；P624：给已触发的成功流程反思附上有序、限额、脱敏的真实成功动作证据，失败/记忆工具不进卡、改写只留定位参数，不自动写 lesson；P625：同工作区各会话分别保存待验卡，后写不覆盖前一张，结清/过期只处理自己的卡，别会话仍不能代结账，旧版未分会话卡可兼容结清；P626：命名卡结清/过期不误删无主旧卡，无会话结账不冒领有主卡，旧卡与有主卡并存时各按归属结清；P627：成功流程证据卡补齐通用凭据变量赋值、带值的 CLI 凭据开关和 URL userinfo 的脱敏，保留普通定位参数与验收回显'],
  ['tools/probe-dream-unsent.mjs', 'dream「下一组没送出去」要补送（P151 · issue #2 B2）：steer 失败时租约已推进但那一组没送进模型——旧写法等租约过期就封存清计划，材料永远丢；现在记 dreamunsent，下一拍先补送同一组、送成才删标记、不重复推进租约；收尾/释放都清标记，不跨窗口误补送'],
  ['tools/probe-leverage.mjs', '注入增益账（0.58.0）：hit-chain 的 picks 三段/四段/五段都能解析、rc0 是注入当时的基线（读不到记 -1，不进分母）、η = 真被读到的次数 ÷ 千字、白花与「一次读都没发生」两句都出、老格式明说没有基线不编数、库读不出来不冒充零读、开关默认关、窗口按轮截断、日志字节与 mtime 一个不动；P644 同条多轮按相邻基线分段，只归实际增量；P646 先按调用方隐藏范围剔除条次再取窗口，可见轮数、老格式与缺基线条数及增益均不计隐藏记录；P706 两代注入日志全读不出时报读取错误而不冒充没有注入账，部分可读保留真实增益并提示另有未计入日志；P713 真实库成功读数与缺列查询失败后都归还只读句柄，Windows 临时库不再被 EBUSY 占住。'],
  ['tools/probe-lesson-section.mjs', 'lesson 三段式账（0.58.0）：`## 何时用 / ## 步骤 / ## 坑` 重组成短块、markdown 标题消失且更短、老 lesson 与近似标题逐字不变、fact/topic 不重排、超预算按 坑→步骤→何时用 丢弃、含省略号也不超上限、坏值回 240 且夹到 16、条数与 id 头不变、remember 只对 lesson 提写法建议且明说可以忽略'],
  ['tools/probe-length-penalty.mjs', '长度惩罚账（0.58.0）：默认 0 与坏值返回原引用、没超 cap 一个位置不动、同分长条目后移、0.06 分差仍保住而 0.01 被反超、请求值夹到 0.1、一条不少且不回写 h.score、同分同长按原下标、调用点在 margin 之后与第一次渲染之前、capRef 与 zod/resolver 口径一致'],
  ['tools/probe-revision-rotate.mjs', '轮转清理失败不能冒充「一条都没留成底」（issue #2 B3）：留底写成功、DELETE 失败时回执要说「能退 N 版、只是清理没做成」；真写不进去时才算 save-failed；留底与轮转的 emoji 错误也按码点截断并准数总字数（P721）'],
  ['tools/probe-update-guard.mjs', 'lesson 重写闸（0.58.0 · PLAN-GAIN P1-2）：整段替换 lesson 默认退回「这次没改」且正文逐字不动、带 rewrite: true 才写进去、fact 与短 lesson 不受影响、patch 不算重写、CLI 真有 --rewrite 且 update.js 在留底前调 rewriteGuard'],
  ['tools/probe-update-revision.mjs', '更新留底跟随实际落库（P589）：上游版本并存另存新条时未被覆盖的旧条不留假底、新条不继承假退路；数据库拒写或抛错时旧条及旁表保持原样；真正就地改写仍留旧正文一版，留底失败与轮转告警照旧；P590：槽位、指纹、到期与证据跟随成功写入后回读的实际正文，整段或局部改写带首尾空白不再留下旧槽位或误报指纹被改；P591：改写闸门、旧文案比较与留底采用同一份规范化正文，尾随空白不再制造假更新/假旧版或垫长短稿绕过防误删，实际无改动时显式证据仍可只更新旁表；P592：正文相同时保留真正要写的状态、项目、重要性、关键词与证据，关联仍排入待补队列，只重复当前状态或只补证据的对照不回写正文；P593：同文回显搭真实元数据写入时状态/重要性照常更新，但不重算槽位、不刷新指纹时间、不重新推断已明确清除的到期提醒，真实正文改写及显式证据仍照旧；P594：复用上游规范化计算有效元数据，项目/重要性/关键词/目标同值及重复清空不再写库或拨更新时间，混合更新只报告真实字段，显式证据与关联排队保留；P595：版本号变化另存新条时，调用方显式给的状态（含 stale、archived、恢复 active）写到真正的新条，旧条及旁表不被改动；状态与旧条同值也传，省掉同值字段不能省掉新条的状态，缺省仍保持 active；P596：带文档归属的条目改版本号另存时继承原条目的 title/doc_id/doc_title，旧版与新版都能按文档 id 或标题整篇取回，旧行保持原样，普通独立条目不虚构归属；P597：更新真正保存的敏感正文后，入库检测账本记回读落库行的完整 id，版本另存记新条而非旧条，短前缀只用于定位，回执与账本不复述测试凭据；P604：真实导入保留的带首尾空白旧版，回退时按上游落库后的有效正文比较与留底；再次回退到等同于当前正文的旧版不拨更新时间、不新增留底、不重算槽位，且只改真正请求的元数据、不把到期提醒倒回旧快照；第一次真正恢复仍正常留底与更新；P605：正文改写后不再把“删槽位 SQL 成功”当作“本来存在旧槽位”，原本与改后都切不出槽位的短事实不再虚报已清掉旧解读或清除失败，确有旧槽位时仍删除并报告；P611：remember 合并逐字同文只更新元数据时由上游按写前旧正文标记未改正文，不重算槽位、不刷新指纹时间或摘要、不重建已清除的到期提醒、不重复自动记证据或记敏感账；真正改写正文、显式证据及显式原文锚点仍照旧，被拒短稿合并不借旧槽位和指纹出假更新'],
  ['tools/probe-snapshot.mjs', '库快照账：首份是一致副本（拿快照数得出原条数）、库没变/没到间隔两条闸就不写盘、真存时新→旧并按 keep 轮转、面板念份数与 tools\\restore-live-db.mjs 复原命令、没有库/没有工作区各有独立出口、一个字节都不写进 .dsh-meow、守卫透传 decision 且按 cwd 存、坏库只回 error 不抛且旧快照仍能退、admin(snapshot) 出正文、对比念得出「之后新写几条 / 丢了几条会带回来」、坏的最新那份被跳过且复原命令不指向它、空壳快照单独报 snapshot-empty、P623 空壳判定和清空警告按可见口径且不泄露隐藏条；P687 新写示例标题按 Unicode 码点截到 24，emoji 边界不留下孤立高代理；P729 版本档轮转只把实际删除的旧档计入 removed，守卫对没删成的旧档披露错误与仍在磁盘上，故障解除后再归档继续清理'],
  ['tools/probe-snapshot-cli.mjs', '快照四门的 CLI 形态（0.16.0 W2）：真起子进程跑 list/now/diff/restore——空工作区四门各有话说不抛栈、now 只读活库不改它、list 印份数与对比行且 --json 是 count/keep/items/compare 结构、diff 方向不许反（报新写不是报丢了）、restore 不给 --apply 时印完整方案且库 sha+mtime 一个字节不变、裸 --apply 与 --apply --yes 一律拒、抄错一位被拒且报「盘上没有对得上」、--apply=<stamp> 对上也只给方案不覆盖活库、空 stamp 绝不滑进出方案那条路、全路径与纯时间戳两种抄法都认、两份 DSH_HOME 互不串门'],
  ['tools/probe-sessions.mjs', '会话账占地（0.27.0 · W2-6）：库外两个抽屉里的第一个——`.dsh-meow/sessions/` 每会话一本账，只增不减。十八条判据：空目录与空工作区各有话说（不抛、不说「坏了」）、只认 `*.json` 且必须是文件、24 小时保护压过「0 天 0 个」、保留规则取并集（老的但在最近 N 天内不动）、最大文件数之外的老账按最老先收、apply 后源减目标增且字节数对得上、归档重名加 `-1` 后缀、名字含分隔符或 `..` 一律拒、不存在的记 skipped 不算错、空清单不建目录、面板出「会话账 / 规则 / 可收」三行且不说 apply 就一个不动、note 报「挪走 N 个」、分组按前缀（qs/sf/other）、采样保留 3 份、默认 14 天 500 个。移动不是删除——这是主人红线的落点；归档目录建不出来时也按待挪文件逐份记 mkdir 失败，面板报真实失败份数并点名，不把一条系统错误当成只坏了一份（P728）'],
  ['tools/probe-storage-boundary.mjs', '存储边界（P547）：工作区内 .dsh-meow 经符号链接或目录联接指向外部库时，底层 getDb、读、检索、写、注入、蓝图树直读和备份全部拒绝且外部账逐项不变；普通工作区和根本身为链接时仍可正常读写'],
  ['tools/probe-readonly-no-create.mjs', '只读查询不建库（P553）：空工作区的本地/相似/列清单检索、普通读和星图聚焦均保留原生回执且不留文件；已有库的检索、读取计数和会话跟踪照旧'],
  ['tools/probe-spend.mjs', '注入额度账（0.6.70）：admin(budget) 出正文与口径、估算按「注入次数 × 本条字数」降序（次数多 ≠ 贵）、同额再按正文长度、每条给现成命令且 id 就是本条、归档 / 拆条 / 降权三种出路各归各位、两个口子（没读过 / 单条超长）数与占比自洽、纯读（库字节与 mtime、目录文件数都不变）、limit 生效并提示后面还有、全 0/没库/没工作区/坏库各有独立出口、缺一层表不让整份读数作废；P639 有隐藏范围时日志实测只计已记录且可见的条目字数，缺按条归属的旧行不推算；P687 成本榜标题按 Unicode 码点截到 28，emoji 边界与全 emoji 标题保持完整；P705 注入日志存在但读不出来时明确报错，不冒充没有日志或零注入，部分可读时保留已知实测并注明遗漏；P726 正文字数按 Unicode 码点统计，额度合计、逐条估算、排序与超长门槛不把代理对虚增成两个字'],
  ['tools/probe-picks.mjs', '按条流水（0.6.71）：引擎 picks 形状（id / 真正写进去的字数 / 模式）、按条合计不超过本轮正文、紧预算下同一条变短且守住单次上限、renderHitEntries 的 sizes 与 modes 逐格对齐、hook 真把 picks= 写进 hit-chain（按引擎源码核，且一次最多 8 条）、日志三种写法各归各位（有值 / `-` / 字段缺席，缺席 ≠ 空）、坏段不炸、面板按条合计与占比、吃额度最多按字数排、明细行内嵌 picks 且带压过的模式、两种「没进榜」的轮分开数、全老日志指向新版、额度账把日志实测摆在估算旁边并说清以哪边为准、没有日志不编数、两个面板纯读'],
  ['tools/probe-drops.mjs', '落选名单（0.6.72）：四道闸（literal / floor / repeat / cap）各真的记一笔、成功注入的那一轮也点名落选且不在 picks 里、drops 元素形状与「永远是数组」、字数上限挤掉记 cap 而不记 floor、同话题抑制点名被压的条、格式只由 dropsTail 一处定义且 hook 沿用、日志三种写法各归各位（有值 / `-` / 字段缺席，缺席 ≠ 空）、坏段不炸、面板摘要（轮数 / 条次 / 去重 / 原因分布）、按次数排序并报「另有 N 条」、四种原因四种对策各归各位、明细行落选与 picks 分得清、整轮被挡时明细点名、收尾两句（闸只拦注入 + id 只有 8 位）、老日志与「没人落选」分开说、limit=0 统计照算、面板纯读'],
  ['tools/probe-margin.mjs', '陪跑线（0.6.73）：陪跑被砍且记成第五种落选原因 margin、第一名永远保留、并列第一不被误砍、关掉（0）三条照旧全进、开到 1 只留并列第一、被砍的条目不算「已注入」（不 bumpHit、不写 seen，下一轮能当第一名回来）、回执带 budget.margin、八处配置面（常量 / CONFIG_DEFAULTS / DEFAULT_OPTS / zod / reqNum / resolveConfig / 热生效白名单 / pre-step 透传）一处不落、日志 margin= 在位、面板有中文出口名与对策句、分布与点名行里看得见、明细行念得出「陪跑」、面板纯读、设置面出厂值与三语文案齐全'],
  ['tools/probe-platform.mjs', '平台账（0.7.0）：三平台宏目录与 DSH_HOME 优先级（有值用值 / 空白当没设 / 不展开 ~）、pathFor 分隔符、运行面没有盘符字面量与 Windows-only 环境变量、process.platform 只出自 platform.js、设置页 placeholder 无盘符、snapshot 惰性取 node:sqlite 且本机能取到、复原提示按平台给命令、四个自检工具各有平台分支、跨平台复原脚本在位、文档（MAC.md / README / CHANGELOG）与版本三处一致、坏样本必红的好样本必绿'],
  ['tools/probe-mac.mjs', 'mac 适配账（0.19.0 PLAN-MAC）：M1 三平台判定 / 架构 / UDS 字节上限（darwin 104、linux 108）/ NFD→NFC / 打开浏览器 / GUI PATH 去重、平台事实仍只出自 platform.js；M2 建 socket 前量字节且超长只留 TCP 并记 socketSkipped、0600、关闭踢空闲连接、发现文件原子写不留 .tmp、publish=false 不落盘、客户端 7 个回退码先 UDS 后 TCP；M3 NFD 与 NFC 算同一信任键且 Windows 规则不变、引擎 6 处工作区键都先归一；M4 launchd plist（RunAtLoad / KeepAlive / PATH=Homebrew 在前 / 日志进数据目录）、systemd --user（ExecStart 转义 / Restart / append 日志）、schtasks（VBS 隐藏窗口 / ONLOGON）、端口只在显式给出时进命令行、dry-run 零副作用、skipOs 真装不激活、卸载删服务文件且库原样；M5 mac 产物三步顺序（摘签名→注入带 NODE_SEA 段名→ad-hoc 重签）、SEA 引导器 uid 分家 + 先解后 rename + CJS 垫片 + 自报 SEA 路径；五本账各带阴性对照'],
  ['tools/probe-trust.mjs', '信任门（0.65.0-dev · P25）：空工作区自动信任并落盘、第二次认 marker；目录里已有 memory.db 时判 external-db 且不偷写记录（别人提交进仓库的库不许被当成本机新建，对齐 meow 的 if(creating) 口径）；policy=always 仍可显式放行；只有本插件产物仍算新建；外来文件判 external；projectDir 不许 ..；同一目录两种字面只有一份信任；引擎集成在已有库时拒写且不建 -wal'],
  ['tools/probe-core.mjs', 'core 层（0.8.0 全 agent 适配）：不依赖 DSH 也能跑——装配就绪 17 子工具 / remember→search→read 闭环 / 库落在 <ws>/.dsh-meow 与 DSH 同一文件 / 陌生库拒绝写且 trust 后能写 / L0 ≤1,300 字符 / MCP 握手四报文 / CLI --help / dataDir 三分支 / 关掉后不再静默成功 / 裸包（无 node_modules）也能起'],
  ['tools/probe-cost-rotate.mjs', '成本账本轮转（0.65.0-dev · P29）：超过 2 MB 切成 cost.jsonl.1、新账从空文件重来；readCost 把两代一起算（不是把旧账丢了）；没超线不白切；面板正文交代更早的账在哪；P657 语法合法但形状不是对象的损坏值按坏行隔离，不抛错、不计成调用；P714 旧账仍在时也明确警告最近记账失败与部分读取失败，漏记和读不出的条目不混进成功合计；P720 超过上限却轮转失败时，保留仍追加成功的可读记录并明确累计失败次数与错误，成功轮转后清零'],
  ['tools/probe-append-torn.mjs', '追加行不许被半行吃掉（0.65.0-dev · P66）：上一行写到一半就崩，下一次追加先补换行——新账仍读得回来、半行仍算坏行；本来就以换行结尾不插空行、新文件不白加空行；离线队列同样不丢；六个追加点统一走 core/jsonl.js；P680 复计：追加失败返回 ok:false 后，离线入队、转死信、密钥旁表与面包屑计数都要检查结果——入队失败不许回 queued:true，死信写失败保留待补交条目，旁表失败回 null，失败不计入写入数'],
  ['tools/probe-graphfilter.mjs', '星图节点本地条件过滤（0.51.4）：带 project/level/status/days 时不再一刀切掉扩散——节点回本地库核对后保留同项目/全局/多值项目，别的项目、stale、超天数、查不到行全排除；本地零命中仍能单独成榜；库核对不了就退回只给本地结果，绝不贴未过滤的星图原文'],
  ['tools/probe-fence.mjs', '文件围栏（AGENTS.md 注入，PLAN §8.3 / U10）：纯函数一秒跑完——空文件建块、重复写不叠加、三种结尾（无换行/一个/两个空行）摘完逐字节还原、CRLF 文件块也是 CRLF、坏块原样不动只报错、块在中间只碰自己、CLI uninstall 不装引擎也能摘干净、--help 里有这三条命令；P648 孤立示例 begin 不再与后文真块重叠，摘除/刷新保留示例说明和块外正文'],
  ['tools/probe-rrf.mjs', '三段召回 + RRF（PLAN §9 / P1-3）：只有一段时逐字节退回单池、三段齐了顺序真的变了、偏置把本 agent 的 private 从末位抬到首位、关掉偏置就回原位、分数仍是词法量级、别人的 private 不进任何一段、归属表没了退化成单池'],
  ['tools/probe-serve.mjs', '单写者服务（PLAN §5、§6 / P1-1 / U7、U9）：没装服务时一次连接都不建、serve.json 落在数据目录、经服务写真的进库、requestId 重发只算一次、两个独立进程各写 200 条不丢不重、令牌不对一律 401、服务被 kill 后这次写不进库且落待补交队列、服务回来自动补交、正常关闭后发现文件自己消失端口不再接受连接、noServe 的调用不被自己的服务截走、/events 是 SSE；P649 共享拒写与执行失败状态经客户端、引擎透传至 MCP isError，普通成功回执不冒失败'],
  ['tools/probe-offline-queue.mjs', '待补交队列的顺序与去重（0.60.2 · P1）：同一 cwd + 工具 + 参数（键序无关）只排一条并沿用最早 requestId，cwd 或工具不同不合并；服务回来后先补旧账再执行当前写；用户重试的那笔正好在队列里时复用补交回执、不再发第二遍；旧账没清完时新写只排队不抢跑、回执照实说「这次没有执行」，只读检索不被写闸拦住；反复离线调用队列仍只一条'],
  ['tools/probe-ui.mjs', '管理界面（PLAN §10 / P2-1）：只听 127.0.0.1、令牌不对连首页都不给、首屏 ≤200 KB、七页都在、分布账与注入体积一起给出、注入预览与引擎同一份字、界面改一条宿主下次检索立刻读到、自己起的服务不写发现文件、探到现成 serve 就借且关界面不停别人的服务、关掉后端口不再接受连接、空库只报空账不建目录'],
  ['tools/probe-mcp.mjs', 'MCP 面（PLAN §11 / P0-2、P2-3）：握手自报的名字与版本跟根 package.json 同一个号、instructions 就是引擎那份注入正文、9 个工具 schema 与引擎 IR 逐字段一致、MCP 写一条另一个引擎实例当场检索得到、owner 是客户端自报的名字、stdout 只有协议报文、坏报文回 -32700 与未知方法 -32601 与未知工具 -32602 且带可选清单、工具自己出错走 result.isError 不炸协议、ping 与 resources/prompts 明确回空、关 stdin 后进程自己退 0、工作区三条优先级各认一次'],
  ['tools/probe-dual.mjs', '双包（PLAN §11.1、§11.2 / P2-2）：core 面把装配/归属/共享三组都摆到门口、MCP 入口自报的版本与根 package.json 一致、通用包 exports 六条且目标文件都在、dsh 字段只在 DSH 包那一边、两包的 lib/bin/vendor 逐字节同源、版本映射由脚本灌而不是手填、装上去 core/mcp/ui 三个子路径 import 得了解析、两份 tarball 都出得来且不带自检家底、构建产物不许落在仓库里、脚本里没有 publish 调用'],
  ['tools/probe-sea.mjs', '单文件二进制（PLAN §11.4 / P2-4）：构建默认不写盘且三条防呆都在、脚本里没有 publish、真打一个产物（记忆包 → SEA blob → 注入）、记忆包 MMB1 头与 185 个文件逐字节对得上仓库、包里没有 tools 与 docs、SEA 包盖住整个记忆包、config 指向 CJS 引导器、产物自己报得出正确版本、产物当 MCP 服务器握得上手且工具面 8 个、单文件形态下 stdout 零噪声、关 stdin 自己退 0、SHA256SUMS 与产物一致、mac 签名公证四步齐全且凭据不写死、引导器从自身取包并校验包头、引导器抹平 SEA 的 argv、解包按包哈希分目录'],
  ['tools/probe-ci.mjs', 'CI 矩阵（PLAN §16 / P2-6）：两个 workflow 在位、矩阵是三个平台 × Node 主版本且满足 engines、有 steps 的 job 都设了 timeout 且测试 job 有 checkout 与 setup-node、ci.yml 里没有 publish（发版只在 release.yml 且由 tag 触发）、ci.yml 可被复用 workflow_call、没有 continue-on-error 且 mac 上的 SEA 用 runner.os 守卫、publish 依赖 test（全绿才发版）、tag 与 package.json 版本必须同号、凭据只从 secrets 取且没有凭据时明说这次不发、两个 npm 包都发且 Release 附件带 SHA256SUMS、失败时上传日志、旧仓库名仍能解析（301）、ci.yml 的 --only 名单每个名字都能在 check-all 的 STEPS 里找到、YAML 形状没有 tab 与行尾空格且缩进是 2 的倍数'],
  ['tools/probe-regress.mjs', '分类小回归与并发池（0.59.11）：--tag 的分区表每支都有归属且无幽灵支、地基五支必跑、别名只指真组、未知分类与参数混用一律退 2、分类跑必须报跳过支与「这不是验收」、--jobs 真并发（spawn + Promise.all + 每桶 --exact）且报墙钟与串行基线、JSON 同步写 fd 1 不被 process.exit 吞、跑子进程用调用者 cwd 不替被检查者补环境'],
  ['tools/probe-homebrew.mjs', 'Homebrew tap（PLAN §11.4 / P2-5）：formula 在位且 class/desc/homepage/license 齐、四个平台块都有 url 与 sha256、version 就是根 package.json 的版本、正文里没有 depends_on node（装的是单文件产物）、test do 里有 --version 与 --help、formula 的四个平台都被 build-sea 认（build-sea 多出的 Windows 两份 brew 不管）、owner/repo 跟随 package.json、生成器 --apply 才写且不发包且缺产物时保留占位、真喂四个平台的假 SHA256SUMS 四个哈希都进报告、不带 --apply 只读且明说体检模式、README 里有那条 brew 安装命令'],
  ['tools/probe-share.mjs', '归属账与隔离（多 agent 共用一个库，PLAN P1-2 / U6）：A 写的 B 读到带 [agent:A]、自己搜到自己带 [self]、改内容不动主人只换 last_editor、没有归属记录的老条目不乱标、scope 三层默认值、正文里的同形 8 位串不误标、别人的 private 搜不到也读不到（明说「不给你看」而不是「查不到」）、项目全景与 why 也不从侧门带出别人的 private（id、正文、计数、空项目提示都过滤）、星图 recall/bridge/inspect/path/stats/hygiene 同样过滤 private（命中、种子、同题副本、邻居、预渲染正文、路径、枢纽和体检名单都不漏），link 不许跨私事改线、owner 为空的老条目不被误藏、归属表坏掉记忆照旧写入'],
  ['tools/probe-band-switch.mjs', '档位露出的独立回滚面（0.17.0 · W3）：bandExpose 默认开、关掉才回到 0.9.2 之前——关掉后 hits[].band 与头行「· 强/中/弱」全消失、序列化回执里不出现 band 键，但 id 序列与分数逐位不变（开关只动「说不说」不动「怎么排」）、verdict 的 kind 与 bandCounts 逐项不变（档位照算，`_bandOut` 是判据载体，切在「读出」一侧不切「算出」一侧——第一版把 `_bandOut` 也塞进 if(expose) 被 S3c/S3e 当场抓住）、不传 view 与显式开逐字同形、配置写坏一律当开、_band/_bandOut/_bandTmp 都不漏进回执'],
  ['tools/probe-empty-guard.mjs', '空手判定的独立回滚面（0.17.0 · W3）：verdictOf 只认「有档且弱」，噪音命中靠沾一两个常见词挤进来、档位还可能是强，所以叠一道绝对分线硬闸 emptyGuard（默认关）。判据 C＝首条无档 **且** 首分 < 5.5 才判空——三套判据 × 十档线在 40 语料 192 问上全跑过，线 5.0 虽能拦 19/19 负题但要误切 4 道真答案（maskNonCode 2.81 / 基线 3.28 / 快照 4.30 / 写盘 5.73），故取保正题那一侧：正题切 1/38、负题切 9/19。关着等于它不存在（不传/显式关/脏值三者逐字同形）；开着只动回执、分数与 _verdict 一个字不改；「强档噪音」彩虹 3.59 是明码标价放过的代价'],
  ['tools/probe-verdict.mjs', '三种「不知道」（0.9.2 · W1）：空手要分得清是哪一种——库空说「还没有记忆」并教人怎么写、词没出现过说「一次都没出现过」并指换词、词在库里却没排上来的说「找到 N 条弱匹配」并给放宽门槛的出口；三句互斥不串味、参数写错与闸门触发不挂 verdict、_verdict 与记账字段都不进 JSON、真库里第三种只能由纯函数层钉住（bandize 把第一名固定成 0 档，物理上造不出全弱档，理由写在 V3g 注释里）'],
  ['tools/probe-inject-index.mjs', '注入层索引化（0.9.3 · W7 / D10）：超线了要「说全」不是「少说」——两项闸（200 行 / 25,600 字节）在六处接线都到位、60 条超线后仍是 60 条且 id 一个不少、242 行落到 62 行、200 条不再 ×4、0/0 与 1e9/1e9 逐字相同（这是回滚面）、索引版必须真的更短才接管且尺寸是量出来的不是估的、长条目压成一句时阈值/路径/版本号优先保住、有 cap 但没超线时不插手（两种病各记各的账）'],
  ['tools/probe-dream-panel.mjs', '整理面板的 limit / page 被夹值或落回默认时要讲出来，别把「夹完的数」说成「你要的」；P619 对子账短 id 与完整隐藏 id 统一走 shared.hiddenHit 的双向判定，同前缀的其他完整 id 不误藏；P645 空区间覆盖与实时进度也按可见范围收口；P704 梦账按本机时区整天筛选，日末取次日本地零点前一毫秒，夏令时23/25小时边界不漏也不多收'],
  ['tools/probe-dream-slim.mjs', '整理不许涨（0.9.3 · W7 / F17）：dream 收尾要能点数「这一轮把库变重了还是变轻了」——条数与字数两个量纲都在同一刻取、只数 active、差额写进留痕与回执（净增与净减各一句，三语齐），压掉的字能看见'],
  ['tools/probe-dream-empty.mjs', '空窗口不开空梦（0.65.0-dev · P30）：collectDreamRounds 不再无条件塞一个空 topic 轮——零记忆时 startWindowDream 回 noRounds、一条消息都不发、不留半开租约、盖上 last_dream_time；有记忆时照常开工（正对照）；源码形状钉住 topic 轮只在真有 topic 时进清单'],
  ['tools/probe-memory-resume.mjs', '后台记忆任务遇用户插话、运行失败及入队后委派钩子报错后续跑（P598–P603、P620）：dream/reflect 的持久化进展、同组原报文续排、发送失败保留、正常完成清理不多发；真实 session/event 与 turn-stopping 验证取消后新用户轮自动续排；dream 多组运行时 reflect 等待，最后一组正常完成后接力续排且不重投；P600 用户暂停超租约后巡检不误回收、回来续租原组，真失联 running 租约仍释放；P601 已中止信号下的收尾只保存 waiting，不误推进梦境组或误清反思，之后正常用户轮仍续做；P602 运行错误结束时反思立即转 waiting、保留报文并计失败尝试，下个正常用户轮续原任务，迟到错误不会复活已清理任务；P603 宿主接受 followup 后委派模型钩子抛错仍算已入队，保留梦境租约、计划和 queued 状态，真实入队失败才返回未发送且不调用入队后钩子。无库时直接暂停助手不建库，完整会话跟踪的既有事件仍可能初始化空库；P620 用真实第二插件实例、真实 session/event 与 turn-stopping 验证 reflect=false 正常轮静默而记忆工具事故/用户纠正仍触发，硬事故要求 lesson，两项成功命令加一项核验的三步成功流程不被默认七步门槛挡掉，短轮不抢跑、七次普通读取仍走常规节拍；P621 真实 turn-stopping 先由引擎写 lesson 再以 content/status 标 stale，账本必须记 lesson-missing，不能当作已留下活教训'],
  ['tools/probe-goal-yield.mjs', '自动记忆维护在宿主继续权面前让路（issue #6）：running 状态、待处理 inbox、active+armed 目标时不启动或续排自动 dream/反思；异步 resume 后重验，不丢待续报文、目标待办与租约；人工 dream 照常；暂停中 disarmed、目标完成/取消、旧 waiting 任务与缺 status/inbox 的旧宿主仍可恢复'],
  ['tools/probe-debt-fix.mjs', '死链二次 pass（0.9.3 · W7 / F18）：queue 里指向不存在目标的连线要能自己收拾——活着的进「再等」、查不出来的进「没查成」一条都不动（读没读成 ≠ 目标没了）、唯一接手者就改指并留着用户原话、没接手者或两个接手者才摘除；改指与摘除都幂等、落盘返回真条数；fixDebt 是独立动作（不需要 a/b、不进 runLink 的四参签名）、坏动作提示里也教它'],
  ['tools/probe-relink-pass.mjs', 'dream 收尾自动修死链（0.51.11 · W7 / F18）：relinkPass 默认关——队列有死链也不碰、连星图都不问；开启但空队列不白跑；开启后唯一接手者改指并保留用户原话、无接手者摘除；修图抛错时 dream 主回执完整保留、队列原样；空回执仍走原来的提示；只认 on（大小写/空格不敏感），yes 一律当关'],
  ['tools/probe-fixdebt-real-flow.mjs', '死链二次 pass 的真实 async 链路（0.60.2 · P2）：用 createLinkFlow + 假 bridge 而不是同步假 flow——目标在库进「再等」且不再多问接手者、目标不存在才摘除、读库抛错记「没查成」不误摘、读到没有但问接手者抛错也留成没查成、flow 缺席整份不动；exec 真的传进 memory_read'],
  ['tools/probe-negation.mjs', 'W5 · F4 否定识别：命中词前挂着「不/没/别/未/无」或西文 not/never/n\'t 的那条降权 0.6 并打「含否定」，顺序必须真的翻过来（不是标了不降权）、降权不是过滤（双方都还在榜上）、否定在另一个小句里不误伤、`不错` 不误伤、一个命中词都没有就不打标；开关 negationBoost 关掉后标记消失、顺序退回、命中词照旧（子进程真跑一档）；`resolveConfig` 里两个开关必须显式带出来——漏键的开关等于恒开（F5 的 hitWords 就栽在这里）；系数只在一处且等于 0.6'],
  ['tools/probe-context.mjs', 'W5 · F21 会话上下文两段式：金标那一轮字面上没有说话里的词时，靠同 session ±2 邻居拼出来的宽榜补召回，再与原榜按 0.5 融合——关掉时金标进不了前 5、打开后进前 3；融合不是替换（两条都还在榜上）、底榜空就返回空（宽榜不许凑数）、没 session 字段或库小于 20 条时两档逐位相同、`contextWindow:0` 等同关、缓存按窗隔离不串味；开关 `contextExpand`/`contextWindow` 必须在 `resolveConfig` 里显式带出来（漏键=恒开，F5/F4 都栽过），权重绑到共用强度 PRIOR_STRONG_W（0.5 只写一处）；F25 陈述句先验（问句答案不该是另一个问句，×1.1 只乘陈述条）；F26 罕见词/相邻词组只在前 20 条内部重排（0.08/0.30、df≤2、中文整段跳过、池深保底 80）；F28 顺序意图（问「先/后」时正文在陈述顺序的那条 += 0.7×榜首分，加而不乘，无意图整段跳过）；F30 枚举意图（问「哪些/分别」时正文真的枚举了多条的那条 += 0.25×榜首分×强度/4，强度看排版：反引号标识符与顿号分句各 ≥2 才算、封顶 4，无意图整段跳过）；F52 参数绑定（六个先验强度槽位全指向 PRIOR_STRONG_W / PRIOR_WEAK_W，0.5 与 0.25 各只写一处）+ 八道先验各带 `opts.<name> === false` 硬关（statement 是补上的第八道，硬关优先于数值，S4b 钉住这一条）'],
  ['tools/probe-local-bench.mjs', '本地中文题库（0.19.0 · F27）的闸：LoCoMo 量不到的四件事——版本历史并存（0.18 那版改了什么 vs F25 那时候池保底多少）、项目隔离（宏记忆的备份 vs DSH 大改动的备份）、偏好层（soul 与 rules 两条同名不同域）、标识符/数值更新（0mx0piqob 是什么、probe-context 现在几条）——写进 bench/zh-local.json（v14：25 组 72 题 + 24 条全局噪声）本地跑分，不花 key。二十六条判据：数据集头与规模（25 组 72 题、known 2 组、noise ≥ 20）/ id 全局唯一且每个 gold 在自己组（含 noise）里可达（题写错时永远满分、什么都没量到）/ 读数地板（核心 hit@1 ≥ 0.80、每组 hit@5 全中；钉地板不钉逐位，题库会长）/ known 段不计分且每组都写了 note / bench-local.mjs 真的混了 noise（只一处）且 k 默认 5 / check-all 挂上这一步 / 组内可答（摘掉噪声后每题金标仍是 #1——题或金标含糊就红，先怀疑题不要先改引擎；F29 靠它发现 ORDER_W 在两文档小库上翻不过来）/ 文档在位（bench/README.md 有跑法与读数、EVAL-CLAIMS 与 CHANGELOG 都提到 zh-local）/ 相对时间三档（F47）：N 周前 / N 个月前 / N 年前 / N 天前各命中自己那条、「两个星期前」与「2 周前」同一条、关掉 relTime 后回落 / 留一审计的行口（F53）：`bench-local --rows=` 吐 72 条计分题、字段与 bench-fold 同形、params 十项 / 审计接线（F53）：十档开关都在 bench-local 上，`tools/audit-priors.mjs` 复用 compareRows 且被 manual-tools 登记 / 0.24.1 L10b：`最近一次` 只抬时间戳最新的那批，且按 `(该条分/榜首分)²` 缩放——同一时间戳的弱命中不许拿满额（夹具要与 `SEARCH` 里冻结的 `now` 同尺）'],
  ['tools/probe-zh-sem.mjs', '语义能力尺（0.24.8）：`bench/zh-local.json` 已经 72 题全绿（hit@1 1.0000），挡得住「改坏了」却量不出「换个说法还能不能找到」——中文侧的任何改动在那把尺子上都是隐形的。这里另开 `bench/zh-sem.json`（3 组 16 题 + 24 条噪声）：`para-decoy` 把问句的字面词全放在诱饵条目上、金标那条一个都不提，`syn-swap` 整句同义改写、与金标无实词重叠，`num-trap` 几条都带数字而问句只给操作。六条判据（S1–S6）：数据集头与规模（3 组 16 题、known 空、noise ≥ 20）/ id 全局唯一且每个 gold 在自己组（含 noise）里可达、每组都写了 note / **词法上界** hit@1 ≤ 0.60、hit@5 ≤ 0.70（题被改软就红，实测 0.5000 / 0.6250）/ 分组硬度至少两组各 ≥2 题词法拿不到第一名（实测 para 3/6、syn 4/6、num 1/4，不许一组撑全场）/ 文档在位（bench/README.md 有跑法与读数、EVAL-CLAIMS 与 CHANGELOG 都提到它）/ check-all 挂上这一步。稠密读数（0.5625 / 0.9375 / MRR 0.7188）不进闸：稠密要模型，换台机器就是假红，读数记在 EVAL-CLAIMS'],
  ['tools/probe-hop.mjs', '第二跳发起器（0.19.0 · F48）的闸：首跳前 3 条的正文里挑出「问句没有、库里稀有」的词拼回去再搜一遍，只给两跳都命中的条目加分、再把首跳榜首钉回 0 位。八条判据：词源必须来自首跳正文且不在问句里（问句回声不算词源）/ 两跳都命中的分数涨而回执集合不变（第二跳独有的条目一律不进榜）/ 加成之后第一名仍是首跳第一名（第二跳只换位不换谁是第一）/ `hop2:false` 与 `hop2W:0` 逐位相同且关掉后目标条目名次严格更差（能退回去、也确实抬了）/ 候选不足 3 条一分不加（没证据不猜）/ 同一条问句连跑两次逐位相同（命中对象复用不留记号）/ 池按 20 放宽而回执长度仍等于 k'],
  ['tools/probe-fold.mjs', '配对检验尺子（0.19.0 · F49）的闸：`bench-fold.mjs` 用来**否决**改动，它判错一次比引擎改错代价更大（会拦掉真提升、或放过噪声——F49 这一轮就差点被「hit@10 +0.07pp」说服）。八条判据：McNemar 双尾 p 的解析值（0/7 = 0.015625、3/3 = 1、0/0 = 1）/ 折切分 `fold = s % 5` 落成每折 60 题 / 同一份行不采纳（没变化不算赢）/ 全局前进 1 名必须采纳 / 只有 3 折改善必须拒收 / 主指标涨但 hit@20 全灭必须拒收（护栏一票否决）/ 一致退化必须拒收 / F52 门槛本身就是那条线：10 赢 1 输（p=0.0117）在 α=0.01 下必须拒、α=0.05 下才放'],
  ['tools/probe-salience.mjs', '写入端 salience 自检（0.9.3 · W7 / F19）：长条才问「结论还是过程」——199 字一个字都不加、200 字恰好在门槛上就出声、40 字不打扰；提示排在回执最后一段、上游没回执时不贴（不催人给没落库的东西下判断）；开关 on/off 三处同值且写错退 off；文案里不许出现「只记失败」这类硬规则（Anthropic 实测会把记忆增益打成负值）'],
  ['tools/probe-topic-pages.mjs', '主题页 wiki-lite（0.15.0 · W8 / F20）：同一个大主题下的三十条记忆要能聚成一页，且这页必须比它覆盖的原文更短——三条门槛（共享 ≥2 关键词、成员 ≥3、同 project）逐条钉住；页只做导航（命中页排在条目前面、零命中一个字不出现、短前缀认全 id 但 4 位不认）；分组不设上限（30 条切三页就是把一个主题拆成三张互不认识的页）、印的时候才截 12 条且「还有 N 条」也算进膨胀比；门槛放宽到 1 条/页时膨胀比必须越过 1.0（证明判据不是摆设）；开关默认关、关着时不读库、聚页失败一律静默；未达门槛的临时组不占用成员，先失败的一对不会拆散之后两两达标、可成页的三条或四条（P699）'],
  ['tools/probe-precomputed.mjs', '高频问句预计算（0.51.12 · W6 / F15）：同一问句 30 天内问满 3 次才缓存回执，第 4 次直接返回并带 cached；参数不同不串缓存；任一命中条目更新/归档、或 dream 封存后立即失效并重查；空命中不缓存；命中超过 24 条时整条不缓存，避免只校验前 N 个 id；开关默认关，关着时一次都不碰缓存文件；P660 合法 JSON 内的 stats/entries 为 null 或数组时丢弃坏缓存并恢复检索与缓存写入，不再抛异常或静默吞写；P686 统计与条目的审计问句在完整码点边界截到 200，emoji 不再被截成孤立代理，正文与缓存行为不变'],
  ['tools/probe-clip.mjs', '截断口径（0.65.0 · P69）：标题、首句、正文预览一律按码点切——emoji 与生僻字在切点上不许留孤立代理；clipText/cutHead/cutTail 短于上限时原样返回，charCount 数码点不数码元；静态扫描钉住旧的 slice(0, …) 写法不许回来；防误删闸按码点计算缩减比例并报真实字数，emoji 不被算成两个字（P698）；补丁失败回执也按码点回显定位句并报真实字数，不留半个 emoji（P715）'],
  ['tools/probe-list.mjs', '条件列表（0.52.0 · F21）：`mode="list"` 只读当前状态，按 project/level/status/days 硬过滤，recent/created/importance 三种排序稳定，offset+k 不重不漏；空结果、越界 offset、非法 sort/status 都要说清；list 不调用本地检索、不读写预计算缓存，query/docScope/as_of 与列表互斥；k 超过 50 按上限收口；列表行的日期按本机日历日显示，东八区凌晨不再落到前一天（P709）'],
  ['tools/probe-rerank.mjs', '可选重排通道（0.21.0 · F56）的闸：引擎只认「拿到分数」这一件事，模型/运行时/缓存全在插件侧，引擎一个字节的模型都不读。50 条判据：`rerank:false` 与默认逐位相同（默认关是硬承诺）/ 没给分数空转 / 全同分零加成（hi==lo）/ 权重 0 空转 / 有分数时按 CE 改序（w=1 的机制断言）/ 只加不减 / 默认 w=0.15 的公式精确（`分 = 原分 + 0.15·top·minmax(logit)`，误差 <1e-6）/ 函数式与 Map 等价 / 部分覆盖不改未命中分数 / NaN 分不抛且分数有限 / 上下文路同判据且真生效 / 幂等 / 引擎默认 w=0.15 与插件 MACRO_DEFAULTS、schema 上下限三处一致 / 引擎重排块不加载模型（无 onnx、无 fs）/ 模型缺失时 createRerank 不抛且 modelReady=false / 模型目录优先级（env > memoryHome > tmpdir）/ encodePair 的 `[CLS] q [SEP] d [SEP]` 形状与只从文档侧截断。P679（73 条）：模型缺失/下载中时预加载先点亮本插件解析到的 ORT 绑定且不创建会话；关闭重排时不加载；缺少可选依赖仍安静降级，实际检索再解释原因'],
  ['tools/probe-date-anchor.mjs', '绝对日期锚（0.20.0 · F55）的闸：问句点名某天/某月时只有时间戳落在那天/那月的条目加分，加的量恰好 `权重 × 加分前的榜首分`；无日期、无时间戳、`dateAnchor:false` 三种情况逐位等于老行为。20 条判据（D1–D20；0.24.1 起补中文四档日期）：无日期问句开/关逐位相同 / 无日期问句不留标记 / 日精度当天两条都加分 / 加的量 = 0.6 × 加分前榜首分 / 同月不同日不加 / 无时间戳不加 / 关掉后一条都不加 / 三种日期写法同解 / 月精度 = 0.3 × 加分前榜首分 / 月精度无时间戳不加 / 裸 `in May` 不认（没有年份就没有锚）/ 权重 0 逐位等于关掉 / 幂等 / 中文四档日期（0.24.1）：`2023年5月8日` 与 `8 May, 2023` 抬的条一模一样、四种写法同解、只有月日时年份未知只比月日（跨年同月日也命中）、带年带月时 2022 那条不抬、没有「日 / 号」不认'],
  ['tools/probe-dense.mjs', '门控并票（0.22.5 · W3）+ 稠密降级可见（0.22.6）：稠密只在词法自己没把握时才插话，而「没插话」也要有名字。51 条判据。前 14 条量并票与回退：空命中就并票 / cover 0.8 拦住 / cover 0.3 并票 / cover 恰好 0.6 拦住（判据是严格小于，不是 ≤）/ `denseFuseCover:0` 一律不并 / 阈值收到 0.2 时不并 / 放开到 0.9 时并 / cover 是 NaN 不猜 / 没有 cover 字段也不猜 / 稠密不可用时逐字等于词法 / 英文问句与中文同一道覆盖度闸门（0.40.0），但 CE 在场时稠密让位、两个显式放行口仍有效（0.40.1） / 默认不触发补位（`rescueAdded` 未定义）/ 默认不折尾（`trimmed` 未定义）/ `denseRescue:true` 仍可显式打开。后 10 条（D14–D23）量 0.22.6 的 `denseCallInfo()`：`not-ready` 带 `err` 与不带 `err` 两种措辞 / 用户自己关掉（`dense:false`、`MEOW_DENSE=0`）时回执一个字不说 / 真并票或有把握时也不说 / arm 记的 query 跟这一条问句对不上就沉默（并发防张冠李戴）/ 没接线（`denseState` 默认 null）时沉默 / `dense:false → arm=off`、英文 → arm 落在「参与过」的四种、中文 → arm 落在「参与过」的四种、arm 把问句原样记下。0.22.7 的 D24–D27 量「模型装一次全机可用」：候选目录按序（显式配置 > `<DSH_HOME>` > `%LOCALAPPDATA%` > 老位置）、`denseFuseDepth` 默认 100 且能由 `denseTop` 改。0.22.9 的 D28–D31 量非对称检索的 query 指令：中文 bge 默认加、英文一个字符都不加、`off` 与 `MEOW_DENSE_QPREFIX` 两条路都能关、能整条替换。只测判据与回退，不起推理——真跑一次要 250ms 加 30MB 模型，不适合进这一趟'],
  ['tools/probe-dense-provision.mjs', '中文稠密模型按需下载（0.30.0）：引擎 `denseLoad` 只找不下载、一次失败就 `off`，所以「中文语义召回」以前只在人工放了模型的机器上有。15 条判据（全部假 `fetch`、不联网）：空目录不算装好 / 候选优先 `bge-small-zh-v1.5` / 无同名退第一条 / 无候选给 `no-dense-dir` / 五件套落地且不留 `.part` / `onnx/` 子目录 / 二次调用零请求 / 半截正文报「太小」/ 404 带状态码 / 可重入只补缺的那一件 / 引擎导出 `denseReset` / 只有 `off` 才允许回到 `unloaded` / 候选清单可读'],
  ['tools/probe-recall-fold.mjs', '同题折叠（0.34.0）：同一句话在库里存成多份时，读路径只许它占一个名额。8 条判据：同题三条只留一条、其余 id 进 also 一个不丢 / folded 计数恰好等于被折掉的条数 / foldSameTitle:false 逐位回到折叠前（无 also、条数不少）/ 跨层跨工作区也折（同一句话存成 fact+topic+lesson）/ 短标题不足 8 字永不折叠（不许把不相干的两条折一起）/ 折叠不改保留条目的分数与名次 / 文本抬头写「同题的另外 N 条已折进首条」、每条底下列出被折的 id，没有折叠时这两句一个字都不出现 / also 只有 8 条上限，折得更多时要写清「只列前 N 条 id」'],
  ['tools/probe-cache.mjs', '读缓存（0.22.4 · W2-2b）：少加载的前提是别重复加载。9 条判据围绕两把锁——`PRAGMA data_version` 管别的连接写（SQLite 明文规定本连接自己的写不改变它），`__mutRev` 管本连接的结构性写（insert / update / 重连）；`bumpHit`/`bumpRead` 走 `__syncCounter` 就地同步而不整体失效（它们每问写十次，整体失效等于缓存永不命中）；返回副本不被外部 push 污染；与裸 SQL 逐条一致'],
  ['tools/probe-diskindex.mjs', '索引落盘（0.23.0 冷启动 · W2-3）：真库首次检索 163.9s，进程一换就得重切一遍。8 条判据——读盘表与现建表命中逐位相同（id 与分数都不许飘）、盘上真落了文件、坏文件当没命中（重建 + 覆盖，绝不参与排序）、代码指纹不符就作废（改过建表逻辑的旧表不许答新问题）、库变了换键（新条目查得到）、`diskCache:false` 一张不写、内存命中不再碰盘、默认不落盘（`MEOW_INDEX_DISK=on` 才开、`=off` 硬关——0.24.0 建库压到 0.4s 后落盘默认退休）'],
  ['tools/probe-tx.mjs', '写入事务（0.22.4 · W2-2）：批量写不进事务就是 N 趟 fsync。9 条判据：2,000 条 `insertMany` 在预算内（实测 29ms，逐条 67,260ms）/ 中途抛错整批回滚 0 条 / 嵌套事务内层不重复 BEGIN（`__txDepth` = 2）/ 空数组不开事务 / `integrity_check=ok` / 单条 `remember` 不包事务（多两趟往返不值得）/ 500 条批量 6ms vs 逐条 392ms'],
  ['tools/probe-degrade.mjs', '降级面（0.22.x）：每一条可选能力消失时都得安静退回词法，而不是抛。25 条判据覆盖稠密 / 重排 / 星图 / 主题页 / 日期锚 / 无上下文 / 坏库 / 无模型 / 无 node_modules 等失件路径，要求「关掉与不装同解」「返回结构与正常时同形」「不写盘、不抛、不留半截状态」'],
  ['tools/probe-count-account.mjs', '断言账本普查（0.35.0）：账本自己也会漏账——`countPass` 只数行首 `PASS|WARN`，而 `check-client-bundle` 打印时缩进两格（11 条断言记成 0）、`probe-empty-guard` 只在结尾打一行汇总（100 条记成 0），两支的断言删掉一半都不会有人报红。38 条判据：口径只有一条正则且只此一处 / 两支漏过账的脚本现在数得出真数且等于 `tools/baselines.json` / `check-yaml` 仍是 0 条但源码写明「不计入断言账本」且装配不全时真的 exit 1 / 凡是 counts 记 0 的 STEP 描述必须写「不记账」（否则下一个 0 又会被当成正常）/ 四种阴性阳性对照（行首缩进数不到、只有汇总行数不到、裸 ALL PASS 数不到、行首 PASS/WARN 数得到而 FAIL 不算判定 / 汇总口在断言增长时不再冒充「一致」，且同时报实测与基线合计 / 0.59.4 的跳过语义：判据三条同时成立（退 0 + 行首 SKIP + 一行 FAIL 都没有）、跳过的支不进账不进比对也不进收敛、汇总里点名几句跳过、有宿主的机器上一支都不许跳）'],
  ['tools/probe-question-strip.mjs', '中文疑问框架剥离（0.36.2）：回执说「剥掉了什么」就必须真的剥掉什么——`matched`（报剥了哪些词）用宽表、真正执行 `replace` 的 `QUESTION_FRAME` 用窄表，宽表多出 9 个模式（什么时间 / 多长时间 / 怎么样 / 要不要 / 可不可以 / 需不需要 / 哪一 / 什么叫 / 什么是），于是问句里出现这些词时回执报「疑问框架按虚词处理了」而 `text` 一个字都没动、bigram 照原样进打分；`哪一` 尤其要紧（中文时间题大量用「哪一天 / 哪一个」，窄表只挡「哪个 / 哪些」，`CJK_FUNC_WORDS` 里也没有「哪一」）。6 条判据：26 个框架词逐个灌进问句，`stripped` 报了它 `text` 里就必须真的没有它 / 反过来 26 个一个不漏进 `stripped` / 不含框架词的问句 `text` 逐字不变且 `stripped` 为空 / 剥完不足 4 字符整体回退（`text` 原样、`stripped` 清空）/ 一句多个框架词全部剥掉且 `text` 一个不剩 / 二次剥离幂等。读数（中文纯词法）：hit@1 0.3605→0.3619、MRR 0.4876→0.4885、cat2 时间题 0.4688→0.4719，英文逐位不变（阴性对照）'],
  ['tools/probe-wait.mjs', '等不到的能力（0.39.0）：「没装星图」不等于「每次检索都该等 30 秒」。融合层的 `awaitTool` 轮询等子插件挂工具，星图那一路在非 DSH 宿主里永远挂不上，于是每次 `memory_search`（默认 expand）都白等满 30,000ms——实测 30,072ms，而 `expand:false` 只要 4–8ms。修法是记住「这一次没人挂」（`missing` 集合），有人注册同名工具就当场作废，而不是把上限调小（那会把「晚几百毫秒挂上」误判成没有）。5 条判据：默认上限仍是 30s / 等满一次后第二次 < 50ms 返回 undefined / 注册同名工具后立刻拿得到 / 端到端没有星图时检索 < 5s 且回执说「星图这次没接上」/ 连跑两次第二次 < 1s'],
  ['tools/probe-validity.mjs', '时间有效版本与来源解释（0.44.0）：正文改动才开新版本、读计数不制造版本、as_of 回溯取旧正文且默认行为逐位不变、老库无版本账按 created_at 降级、memory_admin(why) 点名来源/版本链/同题冲突、P634 只为可见候选分配解释扫描配额、P635 主题聚页要求每位成员两两达到关键词门槛、P711 why 先筛同层同项目再使用冲突扫描配额，其他项目的新记录不挤掉本项目旧冲突'],
  ['tools/doctor.mjs', '体检：两棵树同步 + 加载面 + 注入长度 + 队列 + 备份'],
  ['tools/probe-private-arg.mjs', 'private 不是调用参数（2026-12-13 P99）：memory_remember({private:true}) / async 的 visibility 落在 schema 外时，回执必须说清「可见性由宿主按 agent 与层配置算」，不许默不作声把条目写进共享库'],
  ['tools/probe-bool-args.mjs', '布尔参数收到字符串（2026-12-13 P105）：expand: "no" 这类写法不许一处当 false、一处当「没写」——统一按默认值并在尾注点名「不是 true/false」；真布尔时一句不多'],
  ['tools/probe-docscope-budget.mjs', 'docScope 的成本建议（2026-12-13 P103）：整篇取回时不许再劝「加 budget=400」（压不下去，只会回「装不下」），要改劝 content_max=60 / memory_read；普通检索照旧'],
  ['tools/probe-db-corrupt.mjs', '库文件损坏（2026-12-13 P101）：工作区 memory.db 被写坏时，搜索/读取/写入都要回「记忆库打不开 + 路径 + 恢复办法」并标 refused，不许把 node:sqlite 的原文抛出来，也不许说成「还没有记忆」'],
  ['tools/probe-arg-owners.mjs', '参数归属（2026-12-13 P100）：restore 只属于 memory_update、context 只属于 memory_search、neighbors 只属于 memory_read；跑到别的工具上必须说清它属于谁，不许静默忽略'],
  ['tools/probe-arg-shape.mjs', '参数形状（2026-12-13 P149）：id / project 收到数组、数字、对象时要说清形状不对，不许说成「不能为空」；诊断引用、错误计数与 dream 项目名的 80 字上限也按码点计算（P721）'],
  ['tools/probe-scope-change.mjs', '可见范围能改（2026-12-14 P175）：写它的 agent 能把 private 改成 workspace、也能改回去；别人改不了；同值不假装改过；非法取值与错形状要说清'],
  ['tools/probe-expiry-only.mjs', '只给到期提示（--expires / expires_hint）时不许说成「什么都没改」：到期账是另存的，确实写了，CLI 要退 0'],
  ['tools/probe-library-count.mjs', '零命中的「库里有 N 条」（2026-12-14 P194）：只数调用者看得见的行，别人 private 的行不许算进这个数，也不许把原因推给 status/project'],
  ['tools/probe-consolidate-scope.mjs', '巩固摘要的可见范围（2026-12-14 P195）：材料里有一条 private，摘要就只能落 private——不许把私密正文的小标题带进工作区；公开材料照常跨 agent 可见；P612 私密摘要直走上游时也只另存新条，不覆盖自己或他人的公开 topic；P613：自动巩固句与取代句引用别的版本号时仍就地追加在原条目，不改出 detached stale 副本，不改 active 旧条，正文指纹与实际落库一致；对外显式更新正文换版本号仍另存并存'],
  ['tools/probe-audit-hidden.mjs', '待补队列里别人 private 的那一对，id 不许出现在别人的审计里；P617 密钥扫描的额度、未扫数与热点也只按调用者可见行统计；P629 整理归属读账本时不选中含他人私密 id 的旧账，仍有可见来源时取过滤后最早一条'],
  ['tools/probe-nebula-hidden.mjs', '星图命中被 private 滤掉时，正文要说清有几条没给你看，不许说成图里没有'],
  ['tools/probe-inject-hidden.mjs', '注入账本里别人 private 的 id8 要遮掉并说明，自己那条照旧列出；P640 带隐藏范围的聚合也只计可按条确认可见的记录，不推算隐藏、整轮或旧账'],
  ['tools/probe-update-revision.mjs', '改后正文与版本留底：P641 回溯读只展示旧正文，不附由当前正文切出的槽位；当前读仍展示当前槽位'],
  ['tools/probe-asof-scope.mjs', 'as_of 的适用面（2026-12-13 P98）：只有 memory_search / memory_read 认 as_of；memory_remember / update / project / link / admin / audit 收到它时必须在回执里明说「不生效」，不许装作照办了'],
  ['tools/probe-chain-asof.mjs', '取代链的时间口径（2026-12-13 P85）：memory_read 带 as_of 回溯到取代发生之前，链行不许说「已被人接手」；到取代之后必须回来——链是按那一刻的库算，不是按现在；P643 关系证据也按版本读取：接手条改首行不抹已建立的链，后来的合并与归档不倒灌到 as_of 回溯'],
  ['tools/probe-chain-hidden.mjs', '取代链的可见性（2026-12-13 P18）：接手者藏在别人的 private 里时，链要说「不在你能看到的范围」，不许说成「被删了或搬走了」——两种原因给出的建议相反，混成一句就是假话；同前缀公开条目不再冒充私密接手者，开头也不足以消歧时如实说认不出（P685）；不足 8 位的短标记猜测只按可见候选计数与归因，不让隐藏同头透出存在性或干扰公开接手者（P712）'],
]

/**
 * 分类标签（0.59.12）——「改一点点」不该等一整趟全量。
 *
 * 支数 150、全量 9–10 分钟，但最慢的 10 支就占 62%。按「测的是什么」分组之后，
 * 改召回只跑 recall+perf（≈60 支），改星图只跑 nebula（≈11 支），几十秒就能收工。
 *
 * 三条纪律，缺一条这套东西就会变成「静默漏跑」：
 *   1. 这是**本地加速器**，不是验收：CI 与里程碑仍然全量。
 *   2. 每次分类跑都打印跳过的支与一句 `--full` 提示，不许静默。
 *   3. ALWAYS 里的地基支（清单 / 账本 / 文档数字 / 装配契约）任何分类都跑——
 *      它们抓的是全局一致性，少跑一支就可能放过一次「局部全绿、整体崩」。
 * 同一支可以出现在多组（`probe-delete` 既测删除又测星图），求并集。
 */
const GROUPS = {
  "assemble": [
    "verify.mjs"
  ],
  "core": [
    "tools/probe-breadcrumb.mjs",
    "tools/probe-host.mjs",
    "tools/probe-redact.mjs",
    "tools/probe-client-ui.mjs",
    "tools/probe-audit.mjs",
    "tools/probe-load.mjs",
    "tools/probe-settings.mjs",
    "tools/probe-sessions.mjs",
    "tools/probe-storage-boundary.mjs",
    "tools/probe-readonly-no-create.mjs",
    "tools/probe-platform.mjs",
    "tools/probe-mac.mjs",
    "tools/probe-core.mjs",
    "tools/probe-cost-rotate.mjs",
    "tools/probe-append-torn.mjs",
    "tools/probe-trust.mjs",
    "tools/probe-fence.mjs",
    "tools/probe-serve.mjs",
    "tools/probe-offline-queue.mjs",
    "tools/probe-ui.mjs",
    "tools/probe-mcp.mjs",
    "tools/probe-share.mjs",
    "tools/probe-p3-sec.mjs",
    "tools/probe-route-prefix.mjs",
    "tools/probe-ctx-hidden.mjs",
    "tools/probe-read-history.mjs",
  "tools/probe-bench-source.mjs",
    "tools/probe-private.mjs",
    "tools/probe-engine-close.mjs",
    "tools/probe-fusion.mjs"
  ],
  "recall": [
    "tools/probe-recall.mjs",
    "tools/probe-hitwords.mjs",
    "tools/probe-terms.mjs",
    "tools/probe-entity.mjs",
    "tools/probe-ppr.mjs",
    "tools/probe-cooc.mjs",
    "tools/probe-adapt.mjs",
    "tools/probe-decl.mjs",
    "tools/probe-negation.mjs",
    "tools/probe-context.mjs",
    "tools/probe-hop.mjs",
    "tools/probe-question-strip.mjs",
    "tools/probe-literal.mjs",
    "tools/probe-empty.mjs",
    "tools/probe-dirty.mjs",
    "tools/probe-determinism.mjs",
    "tools/probe-date-anchor.mjs",
    "tools/probe-rrf.mjs",
    "tools/probe-rerank.mjs",
    "tools/probe-dense.mjs",
    "tools/probe-dense-provision.mjs",
    "tools/probe-degrade.mjs",
    "tools/probe-gold.mjs",
    "tools/probe-mq.mjs",
    "tools/probe-fold.mjs",
    "tools/probe-local-bench.mjs",
    "tools/probe-zh-sem.mjs",
    "tools/probe-topic-pages.mjs",
    "tools/probe-precomputed.mjs",
    "tools/probe-clip.mjs",
    "tools/probe-list.mjs",
    "tools/probe-similar.mjs",
    "tools/probe-similar-hidden.mjs",
    "tools/probe-dup.mjs",
    "tools/probe-ruler.mjs",
    "tools/probe-wait.mjs",
    "tools/probe-band-switch.mjs",
    "tools/probe-empty-guard.mjs",
    "tools/probe-verdict.mjs",
    "tools/probe-abstract.mjs",
    "tools/probe-cost-on-demand.mjs",
    "tools/probe-vocab.mjs",
    "tools/probe-recall-fold.mjs",
    "tools/probe-floor.mjs",
    "tools/probe-idf.mjs"
  ],
  "perf": [
    "tools/probe-signature.mjs",
    "tools/probe-verbatim.mjs",
    "tools/probe-order.mjs",
    "tools/probe-hotpath.mjs",
    "tools/probe-pack.mjs",
    "tools/probe-packtool.mjs",
    "tools/probe-cover.mjs",
    "tools/probe-score.mjs",
    "tools/probe-hydrate.mjs",
    "tools/probe-cand.mjs",
    "tools/probe-band.mjs",
    "tools/probe-sigrow.mjs",
    "tools/probe-docid.mjs",
    "tools/probe-sigseal.mjs",
    "tools/probe-lex.mjs",
    "tools/probe-cold.mjs",
    "tools/probe-cache.mjs",
    "tools/probe-diskindex.mjs",
    "tools/probe-cost.mjs",
    "tools/probe-rigor.mjs",
    "tools/probe-db-index.mjs"
  ],
  "write": [
    "tools/probe-slots.mjs",
    "tools/probe-anchors.mjs",
    "tools/probe-assurance.mjs",
    "tools/probe-experience-inbox.mjs",
    "tools/probe-project-pages.mjs",
    "tools/probe-project-filter.mjs",
    "tools/probe-search-versions.mjs",
    "tools/probe-search-hygiene.mjs",
    "tools/probe-expiry.mjs",
    "tools/probe-merge.mjs",
    "tools/probe-supersede.mjs",
    "tools/probe-stale-reactivate.mjs",
    "tools/probe-consolidate.mjs",
    "tools/probe-maintenance-unicode.mjs",
    "tools/probe-hygiene.mjs",
    "tools/probe-salience.mjs",
    "tools/probe-snapshot.mjs",
    "tools/probe-tx.mjs",
    "tools/probe-validity.mjs",
    "tools/probe-chain-asof.mjs",
  "tools/probe-audit-hidden.mjs",
  "tools/probe-nebula-hidden.mjs",
  "tools/probe-inject-hidden.mjs",
  "tools/probe-asof-scope.mjs",
  "tools/probe-private-arg.mjs",
  "tools/probe-arg-owners.mjs",
  "tools/probe-arg-shape.mjs",
  "tools/probe-scope-change.mjs",
  "tools/probe-expiry-only.mjs",
  "tools/probe-library-count.mjs",
  "tools/probe-consolidate-scope.mjs",
  "tools/probe-db-corrupt.mjs",
  "tools/probe-docscope-budget.mjs",
  "tools/probe-bool-args.mjs",
    "tools/probe-chain-hidden.mjs",
    "tools/probe-lesson-section.mjs",
    "tools/probe-length-penalty.mjs",
    "tools/probe-delete.mjs",
    "tools/probe-export.mjs",
    "tools/probe-update-guard.mjs",
    "tools/probe-update-revision.mjs",
    "tools/probe-update-cli.mjs",
    "tools/probe-stats-cli.mjs",
    "tools/probe-snapshot-cli.mjs"
  ],
  "inject": [
    "tools/probe-ambient.mjs",
  "tools/probe-ambient-view.mjs",
    "tools/probe-inject.mjs",
    "tools/probe-reinject.mjs",
    "tools/probe-edge-review.mjs",
    "tools/probe-budget.mjs",
    "tools/probe-digest.mjs",
    "tools/probe-rhythm.mjs",
    "tools/probe-session-cap.mjs",
    "tools/probe-neighbor.mjs",
    "tools/probe-injectlog.mjs",
    "tools/probe-ledger-route.mjs",
    "tools/probe-inject-budget.mjs",
    "tools/probe-injection-config.mjs",
    "tools/probe-revision-warn.mjs",
    "tools/probe-revision-rotate.mjs",
    "tools/probe-dream-unsent.mjs",
    "tools/probe-reflect-settle.mjs",
    "tools/probe-leverage.mjs",
    "tools/probe-spend.mjs",
    "tools/probe-picks.mjs",
    "tools/probe-drops.mjs",
    "tools/probe-margin.mjs",
    "tools/probe-project.mjs",
  "tools/probe-restore-live.mjs",
  "tools/probe-import-links.mjs",
  "tools/probe-import-coerce.mjs",
  "tools/probe-link-pending.mjs",
  "tools/probe-dream-supersedes.mjs",
  "tools/probe-round-args.mjs",
  "tools/probe-mute-missing.mjs",
  "tools/probe-suspect-visible.mjs",
  "tools/probe-update-private.mjs",
  "tools/probe-link-visibility.mjs",
  "tools/probe-project-scope.mjs",
  "tools/probe-project-readonly.mjs",
  "tools/probe-lifecycle-times.mjs",
  "tools/probe-project-alias.mjs",
  "tools/probe-foreign-private.mjs",
  "tools/probe-fresh-visibility.mjs",
  "tools/probe-timestamps.mjs",
  "tools/probe-cmd-stuck.mjs",
  "tools/probe-admin-frac.mjs",
    "tools/probe-inject-index.mjs",
    "tools/probe-dream-panel.mjs",
  "tools/probe-dream-slim.mjs",
    "tools/probe-dream-empty.mjs",
    "tools/probe-memory-resume.mjs",
    "tools/probe-goal-yield.mjs",
    "tools/probe-debt-fix.mjs",
    "tools/probe-relink-pass.mjs",
    "tools/probe-fixdebt-real-flow.mjs"
  ],
  "nebula": [
    "tools/probe-graph.mjs",
    "tools/probe-graph-focus.mjs",
    "tools/probe-blueprint.mjs",
    "tools/smoke-blueprint.mjs",
    "tools/probe-blueprint-ui.mjs",
    "tools/probe-blueprint-validity.mjs",
    "tools/probe-hull.mjs",
    "tools/probe-regions.mjs",
    "tools/probe-nebula.mjs",
    "tools/probe-nebula-text.mjs",
    "tools/probe-nebula-link-unicode.mjs",
    "tools/probe-nebula-routes.mjs",
    "tools/probe-nebula-path.mjs",
    "tools/probe-nebula-diagnostics.mjs",
    "tools/probe-nebula-ledger.mjs",
    "tools/probe-nebula-adapter-sqlite.mjs",
    "tools/probe-nebula-adapter-walk.mjs",
    "tools/probe-nebula-adapter-labels.mjs",
    "tools/probe-nebula-ingest.mjs",
    "tools/probe-nebula-share.mjs",
    "tools/probe-nebula-origin.mjs",
    "tools/probe-route-prefix.mjs",
    "tools/probe-graphfilter.mjs",
    "tools/probe-evidence.mjs",
    "tools/probe-delete.mjs"
  ],
  "cli": [
    "tools/probe-cli-flags.mjs",
    "tools/probe-cli-numbers.mjs",
    "tools/probe-cli-help.mjs",
    "tools/probe-cli-exit.mjs",
    "tools/probe-cli-surface.mjs",
    "tools/probe-update-cli.mjs",
    "tools/probe-stats-cli.mjs"
  ],
  "docs": [
    "tools/probe-doc-refs.mjs",
    "tools/probe-doc.mjs",
    "tools/probe-words.mjs",
    "tools/probe-monotone.mjs",
    "tools/probe-count-account.mjs",
    "tools/probe-tools.mjs",
    "tools/coverage-audit.mjs",
    "tools/param-audit.mjs",
    "tools/probe-toolsize.mjs",
    "tools/doctor.mjs"
  ],
  "release": [
    "tools/check-client-bundle.mjs",
    "tools/check-yaml.mjs",
    "tools/check-market.mjs",
    "tools/probe-ci.mjs",
    "tools/probe-regress.mjs",
    "tools/probe-dual.mjs",
    "tools/probe-sea.mjs",
    "tools/probe-homebrew.mjs"
  ]
}

/** 任何 `--tag` 都带上的地基支：全局一致性，不属于任何一组。 */
const ALWAYS = [
  'tools/probe-tools.mjs',
  'tools/probe-count-account.mjs',
  'tools/probe-monotone.mjs',
  'tools/probe-doc-refs.mjs',
  'verify.mjs',
]

/** 组合名：`--tag=search` = recall + perf（改引擎的人不该记两个名字）。 */
const TAG_ALIAS = { search: ['recall', 'perf'], all: Object.keys(GROUPS) }

const argv = process.argv.slice(2)
const flag = (name) => argv.includes(`--${name}`)
const opt = (name) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`))
  return hit === undefined ? undefined : hit.slice(name.length + 3)
}

const json = flag('json')
const verbose = flag('verbose')
const updateBaselines = flag('update-baselines')
const only = (opt('only') ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)
const tagArg = (opt('tag') ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)
// `--exact=` 是并发池内部用的精确挑选：`--only` 是子串匹配，`verify.mjs` 会连
// `probe-verify.mjs` 一起选中，分桶时多跑一支就等于两个桶抢同一支。
const exact = (opt('exact') ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

// 分类名（含别名）→ 具体组；写错的分类名直接退 2，不静默当成全量。
const tags = [...new Set(tagArg.flatMap((t) => TAG_ALIAS[t] ?? [t]))]
const unknownTags = tags.filter((t) => !(t in GROUPS))
if (unknownTags.length > 0) {
  console.error(`没有这个名字的分类：${unknownTags.join(', ')}；可选：${Object.keys(GROUPS).join(', ')}（别名 ${Object.keys(TAG_ALIAS).join(', ')}）`)
  process.exit(2)
}
if (tags.length > 0 && only.length > 0) {
  console.error('--tag 与 --only 选的是两件事，别同时给：要分类用 --tag，要手挑几支用 --only。')
  process.exit(2)
}
if (exact.length > 0 && (tags.length > 0 || only.length > 0)) {
  console.error('--exact 是并发池内部参数，不与人挑的 --tag / --only 混用。')
  process.exit(2)
}

// 分类跑 = 组内并集 + ALWAYS；不传 --tag 就是全量（默认行为一个字没改）。
const tagPick =
  tags.length === 0
    ? null
    : (() => {
        const want = new Set(tags.flatMap((t) => GROUPS[t]))
        for (const a of ALWAYS) want.add(a)
        return want
      })()

const steps =
  exact.length > 0
    ? STEPS.filter(([file]) => exact.includes(file))
    : tagPick !== null
      ? STEPS.filter(([file]) => tagPick.has(file))
      : only.length === 0
        ? STEPS
        : STEPS.filter(([file]) => only.some((k) => file.includes(k)))
if (steps.length === 0) {
  const hint = exact.length > 0 ? `--exact=${exact.join(',')}` : `--only=${only.join(',')}`
  console.error(`没有匹配 ${hint} 的脚本；可选：${STEPS.map(([f]) => f).join(', ')}`)
  process.exit(2)
}

const say = (line) => (json ? process.stderr.write(`${line}\n`) : console.log(line))

// 分类跑必须出声：跑了哪几类、几支、跳过几支、怎么跑全量。
// 静默地少跑一批，是这套机制唯一能造成的事故——所以这几行写在每条回执的最前面。
if (tagPick !== null) {
  const skipped = STEPS.filter(([f]) => !tagPick.has(f)).map(([f]) => f.replace(/^tools\//, ''))
  say('')
  say(
    `分类跑：--tag=${tags.join(',')} → ${steps.length} 支（地基 ${ALWAYS.length} 支：${ALWAYS.map((f) => f.replace(/^tools\//, '')).join(' ')}）`,
  )
  say(
    `跳过 ${skipped.length} 支：${skipped.slice(0, 12).join(' ')}${skipped.length > 12 ? ` …（其余 ${skipped.length - 12} 支，--tag=all 可全看）` : ''}`,
  )
  say('这不是验收：CI 与里程碑仍跑全量（去掉 --tag）。')
  say('')
}

/**
 * 崩了也要留下结构化证据（0.59.3 · CI 第三轮）。
 *
 * 病：CI 上这一趟跑了五分钟、stdout 一个字节都没有——`--json` 只在最后一行写汇总，
 * 中间任何一处 throw 都会让「机器读的那份」彻底不存在，于是仓库外能看到的只有
 * 「deep 红了」，连崩在哪都不知道（日志要凭据）。本地看不到 Linux，这么修等于猜。
 *
 * 处方：抓未捕获异常与未处理的 rejection，把栈的前几帧按同一份 schema 写出去
 * （`ok:false`、`steps:[]`、`crash`），再退 1。代价是 30 行，换来的是
 * 「每一趟红都有一条匿名可读的 firstFail / crash」。
 * 注意：只在 JSON 还没写出去时补写；正常收尾走的是下面 `if (json)` 那一段。
 */
let jsonWritten = false
const crashReport = (e) => {
  const frames = String(e?.stack ?? e ?? '不知道').split('\n').slice(0, 6).join(' ⏎ ')
  process.stderr.write(`${e?.stack ?? e}\n`)
  if (json && !jsonWritten) {
    jsonWritten = true
    process.stdout.write(
      `${JSON.stringify({ version, ok: false, total: steps.length, steps: [], failed: ['（check-all 自己崩了）'], crash: frames })}\n`,
    )
  }
  process.exit(1)
}
process.on('uncaughtException', crashReport)
process.on('unhandledRejection', crashReport)

/**
 * 数一支脚本的断言条数：统一数行首 `PASS` 与 `WARN`（十支里有八支这么打，另两支只打 ALL PASS）。
 *
 * 为什么 `WARN` 也算一条（0.17.0 · W3 收口）：
 * 以前只数 `PASS`，于是**同一份代码换一棵树就数出不同条数**——`tools/doctor.mjs` 的「假现场①」
 * 在带记忆的树上打 `PASS … 2410 条`、在仓库自带的空库上打 `WARN … 库在但 0 条`，
 * 基线记哪个数都得让另一棵树报「断言数回退」。`WARN` 本来就是一条**跑过并且给出了判定**的断言
 * （判据执行了，只是结果值得看一眼），把它排掉等于让「库里有几条」这种运行时状态参与断言记账，
 * 而记账必须只反映代码。数 `PASS|WARN` 之后两棵树都数出同一个数，基线才有意义。
 */
const countPass = (text) => (text.match(/^(?:PASS|WARN)/gm) ?? []).length

const BASELINES = join(root, 'tools', 'baselines.json')
const baselines = existsSync(BASELINES) ? JSON.parse(readFileSync(BASELINES, 'utf8')) : { counts: {} }

/** 耗时预算：基线里记的数乘以宽裕系数（同一台机器不同负载会晃，卡太紧等于制造假红）。 */
const BUDGET_FACTOR = 4
/** 记账时的下限：再快的脚本也给 30s，因为一次冷启动 + 杀毒软件扫盘就可能慢十倍。 */
const MIN_BUDGET_MS = 30_000
/**
 * 个别脚本的预算地板（不信 4× 那条公式的，就在这里写死）。
 *
 * `tools/probe-tools.mjs` 是唯一一支**自己把库里每个只读脚本再跑一遍**的账本（`check-all` 的
 * 每一支 + 手动账本里那些只读的），成本随套件数线性长：13.7s 是空载，套件涨到 93 支、又赶上
 * 并行负载时实测 **52.1s**——正好 4×13.7 撞在自己那条线上，被杀掉之后它报「18 条」，
 * 于是一次超时被记成「断言数回退」。给它一个 90s 的地板：这条线量的是「账本对不对」，
 * 不是「115 个脚本多久跑完」，用耗时漂移去卡它没有意义。
 */
/**
 * 全量跑时的地板：这两支在单独跑是 15s 上下（10s 里 8s 是插件冷启动 + 建库），
 * 但排在 100 支后面跑时，磁盘与杀软对新临时库的压力会把它们推到 60s 以上——
 * 连续两轮全量都正好卡在 4× 预算上被杀，而 --only 单跑 3 轮全是 15s。
 * 4× 那条公式是按「同一台机器同一负载」写的，这里负载差得太多，写死地板。
 */
const BUDGET_FLOOR = { 'tools/probe-tools.mjs': 90_000, 'tools/probe-delete.mjs': 180_000, 'tools/probe-evidence.mjs': 180_000 }
/**
 * 完全没有预算记录的脚本（新加的、或第一次跑）给 3 分钟。
 * 这里踩过：第一版用 20s 下限，直接把自己两支慢脚本（probe-graph 49.7s、param-audit 20.6s）杀了——
 * 「不知道它多慢」的时候必须给足余量，否则第一跑就制造两条假红。
 */
const FIRST_RUN_BUDGET_MS = 180_000
/**
 * 耗时漂移的容忍倍数（0.2.20）：比基线慢到这么多就提醒。
 * 取 1.5 而不是 2：2 倍时已经吃掉一半预算余量，等到那时才说话太晚；
 * 1.5 倍在正常负载波动里偶尔会响，但响了只是 `~` 一行，成本低于漏掉一次真退化。
 */
const SLOW_FACTOR = 1.5
/** 不到 1s 的脚本不参与漂移判定：0.1s→0.2s 也是 2 倍，纯噪声。 */
const SLOW_FLOOR_MS = 1_000
const budgetFor = (base, file) => {
  const floor = BUDGET_FLOOR[file] ?? 0
  const saved = base.budgetMs?.[file]
  // 写得更小也按 30s 跑：预算的意义是「别卡死」，不是「卡得越紧越好」
  if (Number.isInteger(saved) && saved > 0) return Math.max(saved, MIN_BUDGET_MS, floor)
  const last = base.ms?.[file]
  if (Number.isInteger(last) && last > 0) return Math.max(MIN_BUDGET_MS, floor, Math.ceil((last * BUDGET_FACTOR) / 1000) * 1000)
  return Math.max(FIRST_RUN_BUDGET_MS, floor)
}

const home = mkdtempSync(join(tmpdir(), 'macro-check-all-'))
/**
 * 本轮所有探针的临时家都落在这个根下，跑完整棵删掉（0.22.6）。
 *
 * 病：`tools/` 里 121 处 `mkdtempSync(join(tmpdir(), …))`，绝大多数探针建完就走、
 * 从不清理。实测 `E:\Temp` 下攒了 **77,867 个 `macro-*` 目录、25.1 GB**——
 * 多到全盘搜索 `memory.db` 扫三分钟都收不了尾（一次教训就是这么来的）。
 *
 * 治法不打算去改那 121 行：`os.tmpdir()` 认的是 `TEMP` / `TMP` 环境变量，
 * 把子进程的这两个变量指到这里，探针一个字节都不用动就自动落进来。
 * 单跑某个探针时仍会留在系统临时目录——那是人在调试，本来就该留着看现场。
 */
const runTmp = mkdtempSync(join(tmpdir(), 'macro-run-'))
/**
 * 每一支都在这个「与自己无关的目录」里跑（0.2.27）。
 *
 * 以前这里写 `cwd: root`：看起来贴心，实际上把「脚本偷偷依赖 cwd」这件事盖住了——
 * param-audit 用 `process.cwd()` 当项目根，在 check-all 里永远是绿的，
 * 单独从别的目录跑就 ERR_MODULE_NOT_FOUND。检查器不该替被检查者补环境。
 * 现在根只有 tools/_root.mjs 一个出处，cwd 故意给一个无关的空目录：
 * 谁再偷用 cwd，这一支立刻红。
 */
/**
 * 每一支单独一个 cwd（0.22.4）。
 *
 * 上面那条「无关目录」只解决了一半：目录无关，但**所有支共用同一个**。
 * 结果 probe-delete 会在里面留下东西，紧接着跑的 probe-evidence 就从 16s 变 180s 超时——
 * 全量跑连续两轮都正好卡这两支，而 `--only=probe-evidence` 单跑三轮都是 15s。
 * 实测对照：同 cwd 先跑 delete 再跑 evidence → evidence 卡死；
 * 两个各自的空 cwd → delete 13.8s、evidence 16s 全绿。
 * 每支一个新目录，「不依赖 cwd」这条判据一点没松，跨支的污染没有了。
 */
const newCwd = () => mkdtempSync(join(tmpdir(), 'macro-cwd-'))
const t0 = Date.now()

/**
 * 跑一支：预算、超时、断言条数、耗时都按传入的基线算（收敛轮会传刚写盘的新基线）。
 *
 * 0.26.9 起：原生崩溃重跑一次。
 * 病根不在代码——同一支单跑连做两次都全绿，全批跑时偶发 0xC0000005（node:sqlite /
 * WASM 在机器忙的时候死一次）。以前这一死就记一支假红，`--update-baselines` 还会跳过它、
 * 保留旧账，发版验收先花半小时怀疑自己。现在只对崩溃码重跑一次（见 tools/native-crash.mjs），
 * 第二次的日志单独存一份（`*.try2.log`），第一次的码写进输出——**重试不是修复**，
 * 所以它必须留名，不能悄悄变绿。
 */
const measure = (file, what, bl) => {
  const once = (attempt) => {
    const suffix = attempt > 1 ? `.try${attempt}` : ''
    const outFile = join(home, `${file.replace(/[\\/]/g, '_')}${suffix}.log`)
    const errFile = join(home, `${file.replace(/[\\/]/g, '_')}${suffix}.err.log`)
    const fd = openSync(outFile, 'w')
    const fdErr = openSync(errFile, 'w')
    const stepCwd = newCwd()
    const budget = budgetFor(bl, file)
    const started = Date.now()
    const run = spawnSync(process.execPath, ['--import', RESOLVE_HOOK, join(root, file)], {
      cwd: stepCwd,
      // 关键：不用 'pipe'（沙箱下 EPERM）；stdout 与 stderr 各一个文件 fd。
      // 0.6.68 修：两者共用同一个 fd 时，子进程的 stderr（引擎告警、`[macro-memory]` 日志）
      // 会把 stdout 的断言行从中间撕开，`countPass` 收尾数出来就少几条——每跑一次少 3~4 条，
      // 于是「断言数回退」这支钟一直在晃，`--update-baselines` 记进去的还是个抖动的数。
      stdio: ['ignore', fd, fdErr],
      // TEMP / TMP 指到本轮专属的根：探针各自 mkdtemp 出来的目录就全落在那儿（见 runTmp）
      // [0.30.0] 自检一律不下中文稠密模型：24MB × 111 支会把整轮拖成网络测试，
      // 而下了也不影响断言（探针自己造夹具）。真下载由 probe-dense 用假 fetch 覆盖。
      env: { ...process.env, TEMP: runTmp, TMP: runTmp, DSH_MACRO_DENSE_PROVISION: '0' },
      windowsHide: true,
      // 超过预算直接杀掉：宁可给一条「超时」的红，也不要让整条验收命令停在那里
      timeout: budget,
      killSignal: 'SIGKILL',
    })
    closeSync(fdErr)
    closeSync(fd)
    // 这一支的 cwd 用完就删：留下东西就是下一支的污染源（见 newCwd 上面那段）。
    try { rmSync(stepCwd, { recursive: true, force: true, maxRetries: 1, retryDelay: 10 }) } catch {}
    const ms = Date.now() - started
    const output = readFileSync(outFile, 'utf8')
    const errText = readFileSync(errFile, 'utf8')
    // spawnSync 被 timeout 杀掉时 status 为 null、error.code 为 ETIMEDOUT
    const timedOut = run.error?.code === 'ETIMEDOUT' || (run.signal !== null && run.signal !== undefined)
    const failed = run.status !== 0 && !timedOut
    const pass = countPass(output)
    // [0.59.4] 缺宿主的那几支（probe-load / doctor）在没装 DSH 的机器上跑不了：它们打印
    // `SKIP …` 并退 0。这既不是「通过」（假装绿）也不是「失败」（拿一条必然红当信号灯——红绿灯
    // 常亮就等于没有灯），而是一条**明说的跳过**：条数不进基线比对（否则会读成「断言数回退」），
    // 但在汇总里单独点名，让「这一台少查了什么」看得见。
    // 判据三条：退 0、有一行以 SKIP 开头、一行 FAIL 都没有——留着 FAIL 还想跳就是掩耳盗铃。
    const skip = run.status === 0 && /^SKIP\b/m.test(output) && !/^FAIL\b/m.test(output)
    const base = bl.counts?.[file]
    const lastMs = bl.ms?.[file]
    // 被杀掉的那次耗时不参与漂移判定：它只是「至少这么久」，不是真实用时
    const slow =
      !timedOut && Number.isInteger(lastMs) && lastMs > 0 && ms >= SLOW_FLOOR_MS && ms > lastMs * SLOW_FACTOR
    return { file, what, ok: !failed && !timedOut, code: run.status, ms, pass, base, budget, timedOut, lastMs, slow, skip, output, errText }
  }
  const first = once(1)
  // 超时不重跑（预算是墙，重跑只会再撞一次）；普通 FAIL 也不重跑（那是代码真红）
  if (first.ok || first.timedOut || !isNativeCrash(first.code)) return first
  const second = once(2)
  return { ...second, retried: true, firstCode: first.code, firstMs: first.ms, retryPassed: second.ok }
}

/**
 * 打一支的结果行（超时、变慢、失败尾巴都在这里）。
 * 抽成函数是因为收敛轮要把刚重跑的那几支再打一遍——同一份格式，两处不许各写一套。
 */
const showStep = (r) => {
  const { file, what, ms, pass, base, budget, timedOut, lastMs, slow, output, errText, retried, firstCode, firstMs } = r
  const failed = !r.ok && !timedOut
  const mark = r.skip ? '–' : timedOut ? '⏱' : failed ? '✗' : '✓'
  const secs = (ms / 1000).toFixed(1)
  // 断言数变化用单独符号，避免和「这支跑挂了」混成一种红；跳过的那支不比条数（它这一台根本没跑）
  const drift = r.skip
    ? ' ⤵'
    : base === undefined
      ? pass > 0
        ? ' !'
        : '  '
      : pass === base
        ? '  '
        : pass < base
          ? ' ↓'
          : ' ↑'
  say(
    `${mark} ${file.padEnd(30)} ${secs.padStart(5)}s/${String(Math.round(budget / 1000)).padStart(3)}s ${String(pass).padStart(4)} 条${drift}  ${what}`,
  )
  // 跳过要念出来它跳的是什么：一行 `SKIP …` 是这支自己写的原因，不另造一份说法
  if (r.skip) for (const line of output.split('\n').filter((l) => /^SKIP\b/.test(l))) say(`    ${line}`)
  if (timedOut)
    say(
      `    ⏱ 超过 ${Math.round(budget / 1000)}s 预算，已杀掉${
        Number.isInteger(lastMs) ? `（上次实测 ${(lastMs / 1000).toFixed(1)}s）` : '（没有上次实测，用的是首次预算）'
      }`,
    )
  if (slow)
    say(
      `    ~ 比基线慢 ${(ms / lastMs).toFixed(1)} 倍（上次 ${(lastMs / 1000).toFixed(1)}s，这次 ${secs}s）——不判红，先看是不是机器忙`,
    )
  // 重试不是修复：第一次怎么死的、重跑后是否活过来，都得写出来，否则「重试」就成了掩盖
  if (retried)
    say(
      `    ↻ 第一次死于原生崩溃（exit ${firstCode}，${(firstMs / 1000).toFixed(1)}s），重跑一次${
        r.ok ? '后通过' : '仍崩'
      }——第一次的日志留在 *.log，重跑的留在 *.try2.log`,
    )
  if (failed || (timedOut && verbose) || verbose) {
    const lines = output.trimEnd().split('\n')
    const shown = failed && !verbose ? lines.slice(-16) : lines
    for (const line of shown) say(`    ${line}`)
    // stderr 另走一段：它不进断言计数，但红的时候要看——真正的报错常在这一半里
    if (failed && String(errText).trim()) {
      for (const line of String(errText).trimEnd().split('\n').slice(-8)) say(`    ! ${line}`)
    }
  }
}

/*
 * [0.59.11] `--jobs=N`：外部进程池。
 *
 * 为什么是「再起 N 个 check-all」而不是内部 async 并发：`measure()` 是 spawnSync，
 * 140 多支子进程一支支排队等；拆成 N 个桶以后桶内仍走原来那条路——超时、重跑、
 * 计数、记账语义一个字都没改，改了就要重新证明一遍「红的支不会被记成新尺子」。
 *
 * 分桶按 `baselines.ms` 降序贪心（最长的先落，桶内按预估耗时挑最空的桶），
 * 这样 150s 的 probe-update-guard 与 67s 的 probe-stats-cli 不会挤在同一桶尾巴上。
 *
 * 三条硬约束：
 *   ① `--update-baselines` 不许并发——几个进程同时写 baselines.json 会互相覆盖；
 *   ② `--json` 不许并发——stdout 只有一份，各桶的 JSON 会拼成不是 JSON 的东西；
 *   ③ 不隔离 `DSH_HOME`：`verify.mjs` / `doctor.mjs` 靠它判断宿主装配，换目录会少条数
 *      （实测 2037→2035，变成一次假回退）。并发安全靠探针自己 mkdtemp 的临时库与随机端口。
 */
const jobs = Math.max(1, Number(opt('jobs') ?? '1') || 1)
if (jobs > 1 && updateBaselines) {
  console.error('--jobs 与 --update-baselines 不能同时用：并发记账会互相覆盖。要重记基线就串行跑一次。')
  process.exit(2)
}
if (jobs > 1 && json) {
  console.error('--jobs 与 --json 不能同时用：stdout 只有一份，各桶 JSON 会拼坏。要 JSON 就串行跑（CI 正是）。')
  process.exit(2)
}

/**
 * 把 `list` 分进 `n` 个桶，逐桶起一个 check-all 子进程，回来按原顺序拼成 results。
 *
 * 桶间不交错输出：每个子进程的 stderr 先收进字符串，整桶跑完再一次性写出去
 * （桶内本来就有序）。这样并发跑的日志仍按「桶 1 的若干行、桶 2 的若干行」成段，
 * 而不是每行前面挂着不同支的进度互相插队。
 */
const runPool = async (list, n) => {
  const per = (f) => baselines.ms?.[f] ?? 1000
  const buckets = Array.from({ length: Math.min(n, list.length) }, () => ({ items: [], ms: 0 }))
  for (const st of [...list].sort((a, b) => per(b[0]) - per(a[0]))) {
    buckets.sort((a, b) => a.ms - b.ms)
    buckets[0].items.push(st)
    buckets[0].ms += per(st[0])
  }
  const self = fileURLToPath(import.meta.url)
  say(`并发跑：--jobs=${jobs} → ${buckets.length} 桶（按上次耗时贪心分桶；共用环境，探针各自的临时库互不相干）`)
  buckets.forEach((b, i) =>
    say(`  桶 ${i + 1}：${String(b.items.length).padStart(3)} 支 · 约 ${String(Math.round(b.ms / 1000)).padStart(4)}s · ${b.items.map(([f]) => f.replace(/^tools\//, '')).join(' ')}`),
  )

  const startedAt = Date.now()
  const outs = await Promise.all(
    buckets.map(
      (b, i) =>
        new Promise((resolve) => {
          // 不给 `cwd: root`：verify 的判据要求 check-all 跑每支都用调用者的 cwd（不替被检查者补环境）。
          // 父进程本来就在仓库根跑，继承同一个 cwd 与串行路径完全等价。
          const child = spawn(process.execPath, [self, '--json', `--exact=${b.items.map(([f]) => f).join(',')}`], {
            cwd: process.cwd(),
            env: { ...process.env, MACRO_PAR_CHILD: '1' },
            stdio: ['ignore', 'pipe', 'pipe'],
          })
          let out = ''
          let err = ''
          // 桶内各支预算之和 + 60s 余量：串行路径每支都有墙（measure 里 `timeout: budget`），
          // 并发路径不能没有——否则哪一支卡死（等网络、死循环）就把整条命令永远挂在那儿，
          // 而「没返回的支当红」那条判据永远等不到 close，等于没有保护。
          let killed = false
          const budgetOf = (b) => b.items.reduce((s, [f]) => s + budgetFor(baselines, f), 0) + 60_000
          const timer = setTimeout(() => {
            killed = true
            child.kill('SIGKILL')
          }, budgetOf(b))
          child.stdout.on('data', (d) => (out += d))
          child.stderr.on('data', (d) => (err += d))
          child.on('close', (code) => {
            clearTimeout(timer)
            resolve({ i, code: killed ? -1 : code, out, err: killed ? `${err}\n[超时] 桶 ${i + 1} 超过预算 ${Math.round(budgetOf(b) / 1000)}s，已被杀掉（桶内各支按「没返回」记红）\n` : err })
          })
        }),
    ),
  )
  const wall = ((Date.now() - startedAt) / 1000).toFixed(1)

  const byFile = new Map()
  const skipReason = new Map()
  const timedOut = new Set()
  for (const o of [...outs].sort((a, b) => a.i - b.i)) {
    if (o.err.trim() !== '') {
      say(`──── 桶 ${o.i + 1}（${((o.err.match(/^[✓✗⏱–] /gm) ?? []).length)} 行）────`)
      process.stderr.write(o.err.endsWith('\n') ? o.err : `${o.err}\n`)
    }
    // stdout 里只有这一份 JSON（`--json` 的 showStep 全走 stderr），缩进是 2 空格多行，
    // 所以整份 parse，不按行找——按行找会得到「什么都没交」。
    let parsed
    try {
      parsed = JSON.parse(o.out)
    } catch (e) {
      say(`  ⚠ 桶 ${o.i + 1} 没交出可解析的 JSON（exit=${o.code}）：${e.message}`)
      continue
    }
    for (const st of parsed.steps) byFile.set(st.file, st)
    for (const s of parsed.skipped ?? []) skipReason.set(s.file, s.reason)
    for (const t of parsed.timedOut ?? []) timedOut.add(t.file)
  }

  const merged = []
  for (const [file, what] of list) {
    const r = byFile.get(file)
    if (r === undefined) {
      // 没回来 = 这一桶自己挂了：当成红，不许悄悄消失
      merged.push({ file, what, ok: false, skip: false, code: 1, ms: 0, budget: baselines.budgetMs?.[file] ?? 30000, pass: 0, base: baselines.counts?.[file], timedOut: false, retried: false, output: '', errText: '并发池：这一支没有返回（所在桶挂了）' })
      continue
    }
    const to = timedOut.has(file)
    merged.push({
      file,
      what,
      ok: r.ok,
      skip: r.skip,
      code: r.code,
      ms: r.ms,
      budget: r.budgetMs,
      lastMs: r.lastMs ?? undefined,
      slow: r.slow,
      pass: r.pass,
      base: r.baseline ?? undefined,
      timedOut: to,
      retried: r.retried,
      firstCode: r.firstCode ?? undefined,
      firstMs: undefined,
      output: r.skip ? `SKIP ${skipReason.get(file) ?? ''}` : '',
      errText: '',
    })
  }
  say(`并发跑完：${list.length} 支 · 墙钟 ${wall}s（串行基线约 ${Math.round([...list].reduce((a, [f]) => a + per(f), 0) / 1000)}s）`)
  return merged
}

const results = []
if (jobs > 1) {
  results.push(...(await runPool(steps, jobs)))
} else {
  for (const [file, what] of steps) {
    const r = measure(file, what, baselines)
    results.push(r)
    showStep(r)
  }
}

let bad = results.filter((r) => !r.ok)
// 跳过的支不参与条数比对：它这一台没跑，条数天然是 0，拿 0 去比基线只会造出假回退
let regressed = results.filter((r) => !r.skip && r.base !== undefined && r.pass < r.base)
let grown = results.filter((r) => !r.skip && r.base !== undefined && r.pass > r.base)
let unreported = results.filter((r) => !r.skip && r.base === undefined && r.pass > 0)
let skipSteps = results.filter((r) => r.skip)
const timedOutSteps = results.filter((r) => r.timedOut)
const slowSteps = results.filter((r) => r.slow)
const retriedSteps = results.filter((r) => r.retried)

const versionBefore = baselines.version

/** 记账：把这一轮（或收敛轮里重跑的那几支）的断言数与耗时写进基线。--only 时保留没跑到的那几支。 */
const record = (rs) => {
  const onDisk = existsSync(BASELINES) ? JSON.parse(readFileSync(BASELINES, 'utf8')) : {}
  const counts = { ...(onDisk.counts ?? {}) }
  const ms = { ...(onDisk.ms ?? {}) }
  const budgetMs = { ...(onDisk.budgetMs ?? {}) }
  const skipped = []
  for (const r of rs) {
    // 红的那一支不记账：它 FAIL 那一路会少走一段，条数比它正常时少，
    // 记进去等于把「坏状态」当新尺子（doctor 因为三棵树不同步而 FAIL 时正是这样少 1 条）。
    // 跳过的更不记：这一台根本没跑，0 条不是「这支只有 0 条断言」（旧账原样留着，回来还能比）。
    if (!r.ok || r.skip) {
      skipped.push(r.skip ? `${r.file}（跳过）` : r.file)
      continue
    }
    counts[r.file] = r.pass
    // 超时那次不记耗时：被杀掉的进程跑的时间只是「至少这么久」，拿来算预算会越滚越大
    if (!r.timedOut) {
      ms[r.file] = r.ms
      budgetMs[r.file] = Math.max(BUDGET_FLOOR[r.file] ?? 0, MIN_BUDGET_MS, Math.ceil((r.ms * BUDGET_FACTOR) / 1000) * 1000)
    }
  }
  writeFileSync(
    BASELINES,
    JSON.stringify(
      {
        note: '断言数与耗时基线：counts=每支自检脚本的 PASS 条数，ms=上次实测耗时，budgetMs=超时就杀的上限（约 4×ms，最低 30s），实际耗时超过 ms 的 1.5 倍只提醒不判红。故意增减断言、或确认某支本来就该这么慢之后，跑 node tools/check-all.mjs --update-baselines 重记。',
        generatedBy: 'tools/check-all.mjs --update-baselines',
        version,
        counts,
        ms,
        budgetMs,
      },
      null,
      2,
    ) + '\n',
    'utf8',
  )
  return { counts, ms, budgetMs, skipped }
}

/** 这一轮「数出来与手里那份基线不同」的那几支：最可能自己被基线影响（版本对不上时少走一段）。 */
const unstable = () => results.filter((r) => r.ok && !r.skip && r.base !== undefined && r.pass !== r.base)

if (updateBaselines) {
  const written = record(results)
  say(`基线已更新：${Object.keys(written.counts).length} 支（断言数 + 耗时预算）→ tools/baselines.json（macro-memory ${version}）`)
  if (written.skipped.length > 0)
    say(`  跳过 ${written.skipped.length} 支（这一趟是红的，条数不可信，保留旧账）：${written.skipped.join('，')}`)
  // 慢的时候记账等于把尺子改短：先把话说明白，别让它顺手发生
  if (slowSteps.length > 0)
    say(
      `  ⚠ 你正在把 ${slowSteps.length} 支「变慢了」的耗时记成新基线：${slowSteps.map((r) => r.file).join('，')}——确认是环境噪声，不是退化。`,
    )

  /*
   * 收敛轮（0.6.1 补，同一件事踩过两次：0.6.0 与 0.6.1 各多花了三趟 210s 才稳）。
   *
   * 病根：有几条断言是**基线自己先对上才会出现**的——`verify.mjs` 与 `tools/doctor.mjs` 里的
   * 「基线版本与 package.json 一致」。版本号刚升时它是 FAIL，FAIL 那一路少走一段，于是这轮数出来
   * 比绿态少 1 条；把它记进基线后版本对上了、那条断言回来了，又变成多 1。人不重跑就只看到
   * 「断言数回退 3 支」，误以为代码坏了——这正是「记账记在红态」的老坑。
   *
   * 现在：凡本次「数与基线不一致」的那几支，记完账**就地用新基线重跑**（不重跑全套），
   * 每轮记账，最多 3 轮；还晃就如实说，不假装稳定。
   */
  let rounds = 0
  for (;;) {
    const shakey = unstable()
    if (shakey.length === 0 || rounds >= 3) break
    rounds += 1
    say(`  收敛第 ${rounds} 轮：${shakey.map((r) => r.file).join('，')} 的数与基线不同，按新基线重跑这几支（有些断言要基线先对上才出现）`)
    const onDisk = existsSync(BASELINES) ? JSON.parse(readFileSync(BASELINES, 'utf8')) : {}
    const fresh = []
    for (const r of shakey) {
      const again = measure(r.file, r.what, onDisk)
      showStep(again)
      fresh.push(again)
      const i = results.findIndex((x) => x.file === again.file)
      if (i >= 0) results[i] = again
    }
    record(fresh)
  }
  const left = unstable()
  if (rounds > 0)
    say(
      left.length === 0
        ? `  已收敛（${rounds} 轮重跑）：基线与本轮实测逐支一致`
        : `  ⚠ 重跑了 ${rounds} 轮仍有 ${left.length} 支在晃（${left.map((r) => r.file).join('，')}）——先查这几支为什么时多时少`,
    )
  // record() 只改盘，不回填内存里的 results[].base；新加脚本会因此在汇总里
  // 被误报成「基线里还没记」。记账完成后按最终落盘值回填，后面的账才算真账。
  const finalCounts = existsSync(BASELINES) ? JSON.parse(readFileSync(BASELINES, 'utf8')).counts ?? {} : {}
  for (const r of results) if (finalCounts[r.file] !== undefined) r.base = finalCounts[r.file]
}

// 收敛轮会换掉个别条目，报表与判决都按最终结果重算一遍（用收敛前的数去下结论是另一种假绿）
bad = results.filter((r) => !r.ok)
regressed = results.filter((r) => !r.skip && r.base !== undefined && r.pass < r.base)
grown = results.filter((r) => !r.skip && r.base !== undefined && r.pass > r.base)
skipSteps = results.filter((r) => r.skip)
// 「基线里还没记」也按回填后的 base 重算：这一趟是 --update-baselines 时，刚记进去的支
// 在 showStep 那一刻还没有 base（旧账里没有它），不重算就会在「基线已更新：151 支」之后
// 紧跟着喊「基线里还没记：probe-regress」——自相矛盾，也会让人以为记账没成功。
unreported = results.filter((r) => !r.skip && r.base === undefined && r.pass > 0)

// 日志目录的处置挪到末尾（跟着 verdict 走）：原来这里无条件删，红了也说「留着排查」但目录早没了

const secs = ((Date.now() - t0) / 1000).toFixed(1)

// [2026-12-12 P2-17] 一支「跑了但一条断言都没过」的支不算绿；新支没基线（unreported）
// 也不算绿——否则新探针不记账、或整支永久 SKIP，账本会越跑越少而灯一直绿。
// `check-*` 是「退码即结论」的闸门（装配体检、发版面、产物 md5），本来就不打 PASS 行，
// 断言数为 0 不该判红；逐条打 PASS 的只有 `probe-*`。
const zeroPass = results.filter((r) => !r.skip && !r.timedOut && (r.pass ?? 0) === 0 && /\/probe-[^/]+$/.test(r.file))
const verdict = bad.length === 0 && regressed.length === 0 && unreported.length === 0 && zeroPass.length === 0

/**
 * [0.59.3] 一支探针「退了非零却一条 FAIL 行都没有」时，别让它沉默地红。
 * 这种情况通常是收尾/加载阶段抛的（栈打在末行），而匿名通道只读得到 FAIL 行——
 * 于是 CI 上永远只看到「exit=1」，看不出是断言红了还是它自己崩了。
 * @param {string} output 探针的原始输出
 * @param {boolean} pass 这一支算不算过
 * @param {string} [errText] 这一支的 stderr（断言不进这一半，但崩的栈在这里）
 * @returns {string[]} 最多 8 条 FAIL 行原文
 */
function failLinesOf(output, pass, errText) {
  const lines = (output.match(/^FAIL\b.*$/gm) ?? []).slice(0, 8).map((l) => l.replace(/^FAIL\s*/, ''))
  if (!pass && lines.length === 0) {
    const last = output.split(/\r?\n/).filter((l) => l.trim() !== '').pop() ?? '（输出是空的）'
    lines.push(`没有任何 FAIL 行却退了非零：末行「${last}」`)
  }
  if (!pass && String(errText ?? '').trim()) {
    const tailErr = String(errText).trimEnd().split(/\r?\n/).filter((l) => l.trim() !== '').slice(-3)
    if (tailErr.length > 0) lines.push(`stderr：${tailErr.join(' ⏎ ')}`)
  }
  return lines
}

if (json) {
  jsonWritten = true
  // 管道是异步的，紧跟其后的 process.exit() 会把还没 flush 的 JSON 整份丢掉；
  // 并发池（--jobs）正是拿管道读它，所以这里同步写 fd 1。（重定向到文件时行为不变）
  writeFileSync(
    1,
    JSON.stringify(
      {
        version,
        ok: verdict,
        total: results.length,
        failed: bad.map((r) => r.file),
        skipped: skipSteps.map((r) => ({ file: r.file, reason: (r.output.match(/^SKIP\b.*$/m) ?? [''])[0].replace(/^SKIP\s*/, '') })),
        regressed: regressed.map((r) => ({ file: r.file, from: r.base, to: r.pass })),
        grown: grown.map((r) => ({ file: r.file, from: r.base, to: r.pass })),
        timedOut: timedOutSteps.map((r) => ({ file: r.file, budgetMs: r.budget, ms: r.ms })),
        retried: retriedSteps.map((r) => ({ file: r.file, firstCode: r.firstCode, ok: r.ok, pass: r.pass })),
        slow: slowSteps.map((r) => ({ file: r.file, lastMs: r.lastMs, ms: r.ms, ratio: Number((r.ms / r.lastMs).toFixed(2)) })),
        seconds: Number(secs),
        steps: results.map((r) => ({
          file: r.file,
          ok: r.ok,
          skip: r.skip,
          code: r.code,
          ms: r.ms,
          budgetMs: r.budget,
          lastMs: r.lastMs ?? null,
          slow: r.slow,
          pass: r.pass,
          baseline: r.base ?? null,
          retried: r.retried ?? false,
          firstCode: r.firstCode ?? null,
          // 红的那一支到底红了哪一句：CI 上日志要凭据才读得到，只有这条能匿名带出来
          firstFail: (r.output.match(/^FAIL\b.*$/m) ?? [''])[0].replace(/^FAIL\s*/, '') || null,
          failCount: (r.output.match(/^FAIL\b/gm) ?? []).length,
          // [0.59.3] 一条 firstFail 常常只剩半句（明细另起一行），匿名通道里等于又瞎一半：
          // 把这一支的 FAIL 行原文（最多 8 条）与末尾 3 行一起带出去，供 deep-status 分条写 status。
          failLines: failLinesOf(r.output, r.pass, r.errText),
          tail: r.output.split(/\r?\n/).filter((l) => l.trim() !== '').slice(-3),
        })),

      },
      null,
      2,
    ) + '\n',
  )
} else {
  console.log('')
  // 通过率只在「真的跑过」的那几支里算：跳过的支既不算过也不算失败，另起一句说清楚总共有几支
  const ran = results.length - skipSteps.length
  const skipNote = skipSteps.length > 0 ? `，${skipSteps.length} 支跳过（这一台缺宿主；共 ${results.length} 支）` : ''
  if (bad.length === 0) {
    console.log(`汇总：${ran}/${ran} 通过${skipNote}（macro-memory ${version}，用时 ${secs}s）`)
  } else {
    console.log(`汇总：${ran - bad.length}/${ran} 通过，${bad.length} 支失败${skipNote}（用时 ${secs}s）`)
    for (const r of bad) console.log(`  ${r.timedOut ? '⏱' : '✗'} ${r.file}${r.timedOut ? '（超时被杀）' : `（exit=${r.code}）`}`)
  }
  // 跳过的那几支要念出来：它们在这一台查不了什么，是覆盖面的真实缺口，不是「都绿了」
  if (skipSteps.length > 0) {
    console.log(`跳过 ${skipSteps.length} 支（判据没有对象可查，条数不进基线比对）：`)
    for (const r of skipSteps) console.log(`  – ${r.file}  ${(r.output.match(/^SKIP\b.*$/m) ?? [''])[0].replace(/^SKIP\s*/, '')}`)
    console.log('  说明：跳过既不是通过也不是失败——装着 DSH 的机器上照旧全跑；干净 checkout / CI 上它们没有宿主可查，')
    console.log('        所以不许报红（红绿灯常亮等于没灯）也不许报绿（那就是假装查过了）。')
  }
  const counted = results.filter((r) => !r.skip && r.base !== undefined).length
  const actualTotal = results.reduce((n, r) => (r.skip ? n : n + (r.pass ?? 0)), 0)
  const baseTotal = results.reduce((n, r) => (r.skip ? n : n + (r.base ?? 0)), 0)
  if (regressed.length > 0) {
    console.log(`断言数回退 ${regressed.length} 支（基线 ${counted} 支）：`)
    for (const r of regressed) console.log(`  ↓ ${r.file}  ${r.base} → ${r.pass}（少 ${r.base - r.pass} 条）`)
    console.log('  说明：脚本仍是绿的，但断言少了——多半是某段被删/提前 return。确认是有意的再 --update-baselines。')
  } else if (counted > 0 && grown.length === 0 && unreported.length === 0) {
    console.log(`断言数与基线一致（${counted} 支，合计 ${baseTotal} 条）`)
  }
  if (grown.length > 0) {
    console.log(
      `断言数增加 ${grown.length} 支：${grown.map((r) => `${r.file} ${r.base}→${r.pass}`).join('，')}（实测合计 ${actualTotal} 条，基线合计 ${baseTotal} 条；确认后 --update-baselines）`,
    )
  }
  if (unreported.length > 0) {
    console.log(`基线里还没记：${unreported.map((r) => r.file).join('，')}（跑 --update-baselines 记账）`)
  }
  if (zeroPass.length > 0) {
    console.log(`跑了但一条断言都没过 ${zeroPass.length} 支（判红）：${zeroPass.map((r) => r.file).join('，')}`)
    console.log('  说明：正常探针至少有一条 PASS；0 条通常是脚本提前 return / 断言被整段注释掉，别拿「没 FAIL 行」当绿。')
  }
  if (retriedSteps.length > 0) {
    console.log(`原生崩溃重跑 ${retriedSteps.length} 支：`)
    for (const r of retriedSteps)
      console.log(`  ↻ ${r.file}  exit ${r.firstCode} → ${r.ok ? `重跑通过（${r.pass} 条）` : '重跑仍崩'}`)
    console.log('  说明：这是环境性的偶发崩溃（同机单跑通常绿），重试只把假红挡掉；要查真因就按 *.log 那一份看死在哪一行。')
  }
  if (timedOutSteps.length > 0) {
    console.log(`超时被杀 ${timedOutSteps.length} 支：${timedOutSteps.map((r) => `${r.file}（>${Math.round(r.budget / 1000)}s）`).join('，')}`)
    console.log('  说明：被杀掉的那支要单独跑一次看它卡在哪；确认它本来就该这么慢，再 --update-baselines 调大预算。')
  }
  if (slowSteps.length > 0) {
    console.log(
      `耗时变慢 ${slowSteps.length} 支：${slowSteps
        .map((r) => `${r.file} ${(r.lastMs / 1000).toFixed(1)}s→${(r.ms / 1000).toFixed(1)}s（${(r.ms / r.lastMs).toFixed(1)}×）`)
        .join('，')}`,
    )
    console.log('  说明：这一条不判红，退出码不受影响。先看是不是机器忙/首次跑/杀毒在扫；真的每次都慢就去查是哪一段退化，')
    console.log('        别直接 --update-baselines 把「慢」记成「正常」——那等于把尺子改短。')
  }
}

// 本轮探针的临时家整棵删掉（见 runTmp 上头那段）。
try { rmSync(runTmp, { recursive: true, force: true, maxRetries: 2, retryDelay: 50 }) } catch {}
// 日志目录：绿了就一起收（否则每跑一轮 `E:\Temp` 就多一个）；红了留着——有人要按路径去看哪一条断。
if (verdict) {
  try { rmSync(home, { recursive: true, force: true, maxRetries: 2, retryDelay: 50 }) } catch {}
} else {
  // 这一行走 say 而不是 console.log：--json 模式下 stdout 只能有那一个 JSON，
  // 多一行正文就整份解析失败（CI 上表现成「check-all 没有产出 JSON」，查了两轮才看见）。
  say(`\n日志目录（这一趟红了，留着排查）：${home}`)
}

process.exit(verdict ? 0 : 1)
