/**
 * 手动脚本账本（0.2.83）。
 *
 * tools/ 下的脚本分三类，缺一类就没人管：
 *   1. 进了 check-all 的 STEPS —— 每次自检都跑；
 *   2. 被别的脚本 import —— 借调用方的运行被覆盖；
 *   3. **手动脚本** —— 靠人想起来才跑。这一类从定义上就没人在看，`tools/cost-baseline.mjs`
 *      和 `tools/probe-toolsize.mjs` 就是这样烂掉的（用了没导入的 `root`，两个月没跑过）。
 *
 * 这份账本就是第三类的登记处：登记了才算「有意的手动」，没登记又不在前两类里 →
 * `tools/probe-tools.mjs` 直接判红。`smoke: true` 表示「只读、可随时跑」，
 * 探针会真跑一遍（带 `args`），跑不起来就是红；`smoke: false` 必须写清为什么不能自动跑。
 *
 * 增删脚本时改这里，不要改 probe-tools 里的白名单——账本是数据，判据是代码。
 *
 * [macro-fusion 0.2.83] 新增：手动脚本账本（每条带 smoke 与 why），由 tools/probe-tools.mjs 校验。
 */

export const MANUAL_TOOLS = [
  {
    file: 'tools/check-release.mjs',
    smoke: true,
    args: ['--offline', '--skip-tag'],
    why: '发版体检：tag 在不在（本地 + 远端）、是否 annotated、本地与远端是否同一提交、是否在 main 历史里、Release 四份二进制与 SHA256SUMS 是否都已上传、Release 正文是否与 CHANGELOG 一致、formula 四个哈希是否与之一致、npm 两个包的 latest 是否指到这一版；--offline 只查本地，--version 复查历史版本，--tgz 比对 tarball SHA1 与 registry dist.shasum；--skip-tag 是给 CI 用的（checkout 不带 tag，tag 判据在那里必然红）',
  },
  {
    file: 'tools/release-notes.mjs',
    smoke: true,
    args: ['--check'],
    why: '从 docs/CHANGELOG.md 提取当前版本的发版说明，作为 GitHub Release 正文；--check 只读，缺里程碑或正文太短直接红，--out 才写 UTF-8 文件；工作流与 check-release 共用这一份实现',
  },
  {
    file: 'tools/harden-acl.mjs',
    smoke: true,
    why: 'L3 ACL 硬化（PLAN-SECURITY §4.3）：默认 dry-run，只打印当前 DACL 与将要执行的两条顺序敏感命令；--apply 才动手（先 /save 备份 ACL，两条命令顺序不可交换）',
  },
  {
    file: 'tools/bump-version.mjs',
    smoke: true,
    args: ['--check'],
    why: '发版时把版本号一次落全（七处必改点写死在脚本里）；--check 只读不写盘，适合随时跑',
  },
  {
    file: 'tools/cost-baseline.mjs',
    smoke: true,
    why: '0.1.x 的一次性成本基线：只读两套引擎源码数静态开销，输出是人读报表，没有可断言的判决',
  },
  {
    file: 'tools/wire-profile.mjs',
    smoke: true,
    args: ['--status'],
    why: '把插件接进 profile 的手动工具；--status 只打印不改盘，--apply 才会写',
  },
  {
    file: 'tools/patch-meow-settings-ns.mjs',
    smoke: true,
    why: '给 meow 客户端补「按 entry id 找配置命名空间」的补丁；默认只检锚点不写盘，已打过则跳过（幂等）',
  },
  {
    file: 'tools/patch-nebula-noinject.mjs',
    smoke: false,
    why: '按行号切片的一次性补丁，落盘后锚点行就不存在了，再跑必然报错；保留仅供追溯那次改动',
  },
  {
    file: 'tools/accept-live.mjs',
    smoke: false,
    why: '对着正在运行的 DSH 读运行态（进程、日志、前端产物）；环境依赖，verify 另有判据禁止它进 check-all',
  },
  {
    file: 'tools/make-vendor-manifest.mjs',
    smoke: false,
    why: '会写 vendor/VENDOR.json，只在 vendor 里两个引擎变动时手动跑（跑完 doctor 才认指纹）',
  },
  {
    file: 'tools/sync-trees.mjs',
    smoke: true,
    args: [],
    why: '把本仓同步到阅读树与装机树；默认只体检不写盘（--apply 才 robocopy /E，从不删除），所以随时可跑',
  },
  {
    file: 'tools/rename-brand.mjs',
    smoke: true,
    args: ['--json'],
    why: '仓库改名时的一次性连带改写（package.json 的 repository/homepage/bugs、两份市场索引里的 github 地址、描述里的 npx 写法）；默认只体检不写盘，--apply 才写，写前先 git ls-remote 探新地址，探不到要 --force',
  },
  {
    file: 'tools/audit-priors.mjs',
    smoke: true,
    args: ['--bench=local'],
    why: '留一审计（F53）：把每道先验单独关掉、与默认档做配对 McNemar，中文档跑十档约 10s；它只产表，判定与地板由 probe-local-bench 钉着，没有自己的裁决',
  },
  {
    file: 'tools/bench-locomo.mjs',
    smoke: false,
    why: '英文独立量尺：数据集（LoCoMo locomo10.json）在仓库外，没有 --data 时按设计 exit=2 打用法——自动冒烟必然报「跑不起来」，与脚本好坏无关',
  },
  {
    file: 'tools/bench-local.mjs',
    smoke: false,
    why: '中文自建题库的跑分器：读仓库内 bench/zh-local.json，输出是人读报表（含 known 短板单列），没有自己的判决；它的读数由 tools/probe-local-bench.mjs 在 check-all 里逐条断言，再冒烟一遍只是重复跑同一批题',
  },
  {
    file: 'tools/probe-locomo-bench.mjs',
    smoke: true,
    args: [],
    why: '守尺子的探针：造 3 段假对话（形状同 locomo10.json）喂 bench-locomo，断言九维读数与 recall 口径的内部一致性。零数据集、零网络、零 LLM，约 20s，随时可跑',
  },
  {
    file: 'tools/mutate-probe.mjs',
    smoke: false,
    why: '变异测试驱动器：证明 probe 的判据「改坏了会红」，不是只会绿。要改仓库里的被测文件（改完必还原），串行跑 67 个变异很慢，不进自动冒烟；换探针或改判据后手动跑一次（--only=M1,M59 可只跑几条）',
  },
  {
    file: 'tools/restore-live-db.mjs',
    smoke: false,
    why: '把快照库覆盖回活动库并清掉 -wal/-shm：宿主在跑时会拒绝，真跑一次就改写用户的库，只能主人点名跑（--dry-run 可先看）',
  },
  {
    file: 'tools/analyze-recoverable.mjs',
    smoke: false,
    why: '把「恒失败题里哪些其实救得回来」算成 recoverable.json 的一次性分析（§9 V3）：要读仓库外的 LoCoMo 数据集与 --dump-hard 导出的快照，没有数据就无事可做；引擎一改快照就腐坏，须与 hard-cases 同批重跑，不进自动冒烟',
  },
  {
    file: 'tools/fetch-dense-model.mjs',
    smoke: false,
    why: '要联网从 HF 镜像下 24MB 的 bge-small-zh 量化模型，断网或镜像抽风都会失败，不是代码问题',
  },
  {
    file: 'tools/skeleton.mjs',
    smoke: false,
    why: '默认会重写 docs/SKELETON.md，只有 --check 是只读；check-all 里跑它就变成「测试自己改仓库」，所以手动在提交前跑 --check',
  },
  {
    file: 'tools/analyze-miss.mjs',
    smoke: false,
    why: '吃 --rows 的逐题 JSON 做四维分桶，没有 rows 文件就空转；输出是人读报表，没有可断言的判决',
  },
  {
    file: 'tools/probe-nullreject.mjs',
    smoke: true,
    why: '阴性对照：不存在的 id 一条都命中不了、错配金标后读数必须掉一半；纯本地毫秒级，默认吃 bench/zh-local.json',
  },
  {
    file: 'tools/probe-inject-compiler.mjs',
    smoke: true,
    why: '注入编译器（0.57.0）的 19 条契约探针：临时目录造 soul / user / rules / 项目 / written，断言首轮 6000、重放 4200 上限、摘要与 id、legacy 回退；零真实库，毫秒级，可随时手动跑',
  },
  {
    file: 'tools/probe-inject-compiler-db.mjs',
    smoke: false,
    why: '拿真实 memory.db 的临时副本对拍 legacy / compiler 体积；必须显式给 MEMORY_DB，真实库路径因人而异，不能进自动冒烟',
  },
  {
    file: 'tools/probe-ledger-route.mjs',
    smoke: true,
    why: '账本路由探针（0.61.0）：临时 DSH_HOME/工作区造注入与成本账，断言路由注册、字段与上限；零真实库，毫秒级',
  },
  {
    file: 'tools/probe-reflect-message.mjs',
    smoke: true,
    why: '反思消息拼装探针（0.61.0）：中英切换、超长摘录截断、空轮/空提示词与 builder 标题；只读临时目录，毫秒级',
  },
]
