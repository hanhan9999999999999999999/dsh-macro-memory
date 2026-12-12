/**
 * 构建期补丁：把「注入与星图邻域」的旋钮搬进设置面板（0.6.42）。
 *
 * 为什么要有这一支：0.6.39 / 0.6.41 给引擎加了两个闸门（`injectFloor` 相关度闸、
 * `injectBodyMax` 单条正文上限），融合层本来就有四个邻域旋钮（`neighborInject` /
 * `neighborMax` / `neighborChars` / `neighborMinScore`）——六个都能改配置文件，
 * **但设置面板里一个都没有**：主人 2026-11-25 的原话是「长期记忆长度应该在设置里面
 * 加一个 user 可以自己调配的限制」。能力已经在了，用户却摸不到，等于没做。
 *
 * 为什么不手改 `vendor/meow-memory/lib/client.js`：那是 vendored 产物，上游一升级就
 * 被覆盖，而且 `vendor/VENDOR.json` 记着它的哈希。所以补丁写在构建里：`build.mjs`
 * 读进来 → 这份补丁按「确定的锚点、确定的次数」插进去 → 产出 `lib/client.js`。
 * 锚点少一处、多一处都直接抛错（`replaceN` 的做法），不静默放过。
 *
 * 补的是什么（三语 + 出厂值 + 字段表 + i18n 键清单）：
 *   1. 三份词典（en / zh / pt-br）各加 17 条：1 个分组标题 + 8 组 label/hint；
 *   2. `CONFIG_DEFAULTS` 加八个出厂值——设置页「恢复默认」写回的就是它们，
 *      所以它们必须与引擎 / 融合层的默认值逐个相等（`tools/probe-settings.mjs` 盯着）；
 *   3. `FIELDS` 的注入组补 `injectFloor` / `injectBodyMax` / `injectSessionBudget` /
 *      `injectRepeatSim`，并新开一组「星图邻域」；
 *   4. `UI_KEYS`（面板文案键清单）补齐，缺键的界面会显示成 raw key。
 *
 * [0.6.44] 注入组多了两个节奏旋钮：会话累计预算（默认 0 = 不限）与同话题抑制（默认 0.25）。
 * 前者就是主人 2026-11-25 说的那句「每次长期记忆注入要有限制，默认可以是没有限制」的
 * **整会话版本**——injectMaxChars 管单次，这个管一次会话一共花多少。
 */

/** 面板新增的字段（顺序即界面顺序）：key / type / 属于哪个分组。 */
export const NEW_FIELDS = [
  { key: 'injectFloor', type: 'num', group: 'inject' },
  // 0.6.60：问句降档——真问句分数系统性低于祈使句，按闸门 × 本系数判。
  { key: 'injectQuestionFloor', type: 'num', group: 'inject' },
  { key: 'injectBodyMax', type: 'num', group: 'inject' },
  // 0.6.44：注入节奏两个旋钮——「一次会话一共允许多少字」与「同话题延续怎么判」。
  { key: 'injectSessionBudget', type: 'num', group: 'inject' },
  { key: 'injectRepeatSim', type: 'num', group: 'inject' },
  // 0.6.73：陪跑线——第一名够强时，第二三名只沾同一个泛词的就不占额度。
  { key: 'injectMarginRatio', type: 'num', group: 'inject' },
  // 0.6.49：本会话给过的条目隔多少轮又能重新进候选。
  { key: 'injectReinjectTurns', type: 'num', group: 'inject' },
  // 0.6.55：一轮总上限——命中 + 邻域一起算的「每次注入一共多少字」。
  { key: 'injectTurnMaxChars', type: 'num', group: 'inject' },
  { key: 'neighborInject', type: 'bool', group: 'neighbor' },
  { key: 'neighborMax', type: 'num', group: 'neighbor' },
  { key: 'neighborChars', type: 'num', group: 'neighbor' },
  { key: 'neighborMinScore', type: 'num', group: 'neighbor' },
  { key: 'neighborSuspectTurns', type: 'num', group: 'neighbor' },
  // 0.6.62：边缘单条隔轮带——一块里只剩一条弱邻居时带一轮、休一轮。
  { key: 'neighborSoloEdge', type: 'num', group: 'neighbor' },
  // 0.6.63：项目全景的目录上限——memory_project 一次能吐多少字。
  { key: 'projectMaxChars', type: 'num', group: 'reply' },
  // 0.6.74：检索/精排/记忆整理的新旋钮（PLAN-SETTINGS §5.2）——类型照引擎真实取值。
  { key: 'compatAliases', type: 'bool', group: 'base' },
  { key: 'topicPages', type: 'select', group: 'base' },
  // 0.48.x：新鲜度过期——写入带 expires_hint，读取时提醒「这条何时到期 / 已过期几天」。
  // 同样是先只改了产物、补丁源码里缺这一行，build 一跑就丢；这里补回（引擎默认 true）。
  { key: 'expiry', type: 'bool', group: 'base' },
  { key: 'multiQuery', type: 'select', group: 'inject' },
  { key: 'rerank', type: 'bool', group: 'rerank' },
  { key: 'rerankWeight', type: 'num', group: 'rerank' },
  { key: 'rerankPool', type: 'num', group: 'rerank' },
  { key: 'rerankCjkWeight', type: 'str', group: 'rerank' },
  { key: 'rerankCjkPool', type: 'num', group: 'rerank' },
  { key: 'rerankCjkModelDir', type: 'str', group: 'rerank' },
  { key: 'consolidate', type: 'select', group: 'reflect' },
  { key: 'autoSupersede', type: 'select', group: 'reflect' },
  { key: 'guideMaxChars', type: 'num', group: 'reply' },
  // 0.37.0（PLAN-SECURITY §4.2 / L1）：读取出口脱敏三档。默认 off，开了才动回执里的密钥形态。
  { key: 'redactMode', type: 'select', group: 'base' },
  // 0.53.0（L0.5）：现状快照——每轮缀在消息尾部的那段账，开关与字数上限。
  // 上一轮只改了产物 lib/client.js，补丁源码里没有这两行，build 一跑整组就静默消失；
  // 这里补上，并由 probe-client-bundle 钉住「补丁源码里必须有 ambient 组」。
  { key: 'ambient', type: 'bool', group: 'ambient' },
  { key: 'ambientMaxChars', type: 'num', group: 'ambient' },
]

/** 三份词典要插的 13 条文案。zh 的写法在插进去时转成 \uXXXX（与包内既有风格一致）。 */
const TEXT = {
  en: [
    ['settings.group.neighbor', 'Graph neighbourhood'],
    ['settings.field.injectFloor.label', 'Hit relevance gate'],
    [
      'settings.field.injectFloor.hint',
      'Keyword hits scoring below this are not injected (0–1; 0 = gate off). 0.35 is the measured default: strong hits still come through, fragments that only share one word stay out.',
    ],
    ['settings.field.injectQuestionFloor.label', 'Question-mode gate'],
    [
      'settings.field.injectQuestionFloor.hint',
      'Questions (怎么 / 为什么 / 哪里 / how / why…) are judged by the gate above × this ratio (0–1; 1 = off). Measured default 0.6: a real question such as “git push 在 pwsh 里卡住怎么办” scores 0.26–0.29 and the plain 0.35 gate keeps it out, while an imperative of the same score (提交并推送) still stays out.',
    ],
    ['settings.field.injectBodyMax.label', 'Per-entry body baseline'],
    [
      'settings.field.injectBodyMax.hint',
      'Baseline body characters per entry (0 = the whole entry). Rank decides the actual share each round: the most relevant hit gets twice the baseline, every later hit 60% of it. An over-long entry keeps its first sentence plus the one most relevant to the question and says how much was folded away — memory_read returns the full text.',
    ],
    ['settings.field.injectSessionBudget.label', 'Session injection budget'],
    [
      'settings.field.injectSessionBudget.hint',
      'Total characters of keyword-hit injection allowed across one session (0 = no limit). Once spent, no more hits are injected — the model can still memory_search what it needs.',
    ],
    ['settings.field.injectRepeatSim.label', 'Same-topic suppression'],
    [
      'settings.field.injectRepeatSim.hint',
      'When this turn’s wording overlaps the previous injection’s question this much (0–1; 1 = off, default 0.25), only hits clearly more relevant than last turn’s best are injected — follow-ups stop re-reading the same neighbourhood.',
    ],
    ['settings.field.injectMarginRatio.label', 'Runner-up gate'],
    [
      'settings.field.injectMarginRatio.hint',
      'When the second hit scores below this fraction of the best one (0–1; 0 = off, default 0.2), it is not injected: it only shared one generic word, and its 200–400 characters would then be re-billed every turn. The best hit always stays, and the dropped entry is not marked as given — it comes back the moment it is the best match. Measured on 15 real questions: rounds with two candidates split into 0.04–0.08 (runner-up) and 0.71 (both genuinely relevant), so 0.2 sits in the empty band.',
    ],
    ['settings.field.injectReinjectTurns.label', 'Re-offer after turns'],
    [
      'settings.field.injectReinjectTurns.hint',
      'Entries already given in this session stay out of the candidates for this many turns (0 = never re-offer). Past that, a memory you were shown earlier can come back when it is again the best match — long sessions where the topic returns stop coming up empty. Default 12.',
    ],
    ['settings.field.injectTurnMaxChars.label', 'Per-turn injection cap'],
    [
      'settings.field.injectTurnMaxChars.hint',
      'Total characters of long-term memory injected into one turn (0 = no limit). Keyword hits spend first and the graph neighbourhood uses what is left; if the remainder cannot fit a useful block, no neighbours are injected that turn. This is a third account on top of the per-hit and per-session caps above.',
    ],
    ['settings.field.neighborInject.label', 'Inject graph neighbourhood'],    [
      'settings.field.neighborInject.hint',
      "Each turn, append what this message is connected to in the graph. Off falls back to “no lookup unless the model asks”.",
    ],
    ['settings.field.neighborMax.label', 'Neighbours per turn'],
    ['settings.field.neighborMax.hint', 'Upper bound on neighbours appended per turn (0 = none).'],
    ['settings.field.neighborChars.label', 'Neighbourhood block characters'],
    [
      'settings.field.neighborChars.hint',
      'Character budget for the neighbourhood block, header and the path/mute guidance included.',
    ],
    ['settings.field.neighborMinScore.label', 'Neighbour strength floor'],
    ['settings.field.neighborSuspectTurns.label', 'Hold mis-edged neighbours'],
    [
      'settings.field.neighborSuspectTurns.hint',
      'An edge flagged as unrelated for this many turns in a row is left out of the neighbourhood block (0 = off, default 3). The graph is not touched and the ledger is kept: mute it with the nebula_link tool and the edge is cleared on the spot; if nothing is done, it comes back after three quiet turns.',
    ],
    ['settings.field.neighborSoloEdge.label', 'Alternate weak lone neighbours'],
    [
      'settings.field.neighborSoloEdge.hint',
      'A block holding a single neighbour below this strength (0–1, default 0.55, 0 = off) is treated as a faint side hint and injected every other turn. Measured on the real library: lone neighbours between 0.35 and 0.55 turn up on most operational turns — about 190 characters for one loosely related link — while a lone neighbour at 0.68+ is a real lead and keeps coming every turn. The same neighbour never repeats anyway (per-session ledger), so what is saved is the fresh weak one.',
    ],
    [
      'settings.field.neighborMinScore.hint',
      'Neighbours weaker than this are dropped (0–1; measured default 0.35). A turn whose neighbours are all weak injects nothing rather than padding with noise.',
    ],
    ['settings.group.reply', 'Tool replies'],
    ['settings.field.expiry.label', 'Freshness expiry'],
    [
      'settings.field.expiry.hint',
      'Accept an expires_hint on write/update and remind readers when an entry is past its date. Expired entries stay in the results and are only pushed down — never deleted or archived. Off restores 0.48 replies byte for byte.',
    ],
    ['settings.group.ambient', 'Live snapshot'],
    [
      'settings.group.ambient.blurb',
      'A short status block appended to every turn: how much is remembered, your standing rules, open todos and active projects.',
    ],
    ['settings.field.ambient.label', 'Live snapshot each turn'],
    [
      'settings.field.ambient.hint',
      'Appended to the runtime context (never the prompt prefix), so it may change every turn without breaking the prefix cache. Turn it off and the assistant only sees what it thinks to look up.',
    ],
    ['settings.field.ambientMaxChars.label', 'Snapshot budget'],
    [
      'settings.field.ambientMaxChars.hint',
      'Characters. Over budget it is cut line by line; from 900 up it also lists more rules and projects. 0 turns it off even when the switch is on.',
    ],
    ['settings.field.projectMaxChars.label', 'Project overview cap'],
    [
      'settings.field.projectMaxChars.hint',
      'How many characters memory_project may return (0 = no cap). Past the cap it answers with an index instead of the full text: group headings, one line per entry with its full id, level and first sentence, then how many entries were left out. Measured on the real library: median 7,554 characters, largest 27,319, and 96% of the spend sat in calls over 3,000 — the index keeps the same entries reachable through memory_read. memory_project budget=<n> overrides it for one call, budget=0 returns everything.',
    ],
  ],
  zh: [
    ['settings.group.neighbor', '星图邻域'],
    ['settings.field.injectFloor.label', '命中相关度闸'],
    [
      'settings.field.injectFloor.hint',
      '关键词命中分数低于它的不注入（0–1，0＝关闸）。0.35 是实测默认值：强命中照旧进来，只沾一个词的碎片被挡在外面。',
    ],
    ['settings.field.injectQuestionFloor.label', '问句降档系数'],
    [
      'settings.field.injectQuestionFloor.hint',
      '带「怎么／为什么／哪里／如何」这类疑问词的问句，按上一项闸门 × 本系数 判（0–1，1＝关）。默认 0.6：实测「git push 在 pwsh 里卡住怎么办」这类真问句分数 0.26–0.29，被 0.35 挡在门外；同样分数的祈使句（提交并推送）照旧挡住。',
    ],
    ['settings.field.injectBodyMax.label', '单条正文基准上限'],
    [
      'settings.field.injectBodyMax.hint',
      '单条记忆最多注入多少字的正文（0＝整条）。每轮按名次分配：最贴问的那条给两倍基准，其余各给六成。超长条目保留首句与最贴问的那一句，并自述折叠了多少字；要全文用 memory_read。',
    ],
    ['settings.field.injectSessionBudget.label', '会话注入预算'],
    [
      'settings.field.injectSessionBudget.hint',
      '一次会话里关键词命中注入一共允许多少字（0＝不限）。花完就不再注入，模型要什么可以自己 memory_search。',
    ],
    ['settings.field.injectRepeatSim.label', '同话题抑制'],
    [
      'settings.field.injectRepeatSim.hint',
      '这一轮的问句与上一次注入时的问句重合到这个程度（0–1，1＝关，默认 0.25），就只注入比上一轮最好那条明显更相关的条目——追问不再重复看同一批邻居。',
    ],
    ['settings.field.injectMarginRatio.label', '陪跑线'],
    [
      'settings.field.injectMarginRatio.hint',
      '第二名分数不到第一名这个比例（0–1，0＝关，默认 0.2）就不注入：它多半只是沾了同一个泛词，而那 200–400 字进了上下文还要每轮重新计费。第一名永远保留；被砍的条目不算「已给过」，下一轮它成了第一名照常进来。实测 15 句真实问句：两候选的轮次落在 0.04–0.08（陪跑）与 0.71（两条都真相关）两处，0.2 正好在空带里。',
    ],
    ['settings.field.injectReinjectTurns.label', '会话内重新进候选'],
    [
      'settings.field.injectReinjectTurns.hint',
      '本会话已经给过的条目，隔多少轮之后可以重新进候选（0＝永不放回，默认 12）。超过这个轮数，以前给过的条目如果又是最贴问的，会再给一遍——长会话里话题绕回来时不至于空着；旧条目本来就在上下文里，多给一遍只是多花字，不给是直接丢能力。',
    ],
    ['settings.field.injectTurnMaxChars.label', '每轮注入总上限'],
    [
      'settings.field.injectTurnMaxChars.hint',
      '一轮里长期记忆一共允许多少字（0＝不限）。命中注入先花，星图邻域只能花剩下的；剩下的不够开一块，这轮就一条邻居都不带。这是压在「单次命中上限」「会话预算」之上的第三层总账。',
    ],
    ['settings.field.neighborInject.label', '每轮带星图邻域'],
    [
      'settings.field.neighborInject.hint',
      '每轮把「这句话在星图里连着谁」追加进上下文。关掉就退回「模型不查就没有」。',
    ],
    ['settings.field.neighborMax.label', '每轮邻居条数'],
    ['settings.field.neighborMax.hint', '每轮最多带几条邻居（0＝一条都不带）。'],
    ['settings.field.neighborChars.label', '邻域块字符上限'],
    ['settings.field.neighborChars.hint', '邻域那一块（含标题与「看路径 / 断边」指引）最多多少字符。'],
    ['settings.field.neighborMinScore.label', '邻居强度下限'],
    ['settings.field.neighborSuspectTurns.label', '错边先不带'],
    [
      'settings.field.neighborSuspectTurns.hint',
      '一跳连着这么多轮被标「未沾词」就先不带（0＝关，默认 3）。图不动、账留着：确认无关就用 nebula_link 的 mute 断掉（a、b 写两端 id），当场销账；不理它则三轮后自动放回。',
    ],
    ['settings.field.neighborSoloEdge.label', '边缘单条隔轮带'],
    [
      'settings.field.neighborSoloEdge.hint',
      '一块里只剩一条邻居、强度又低于这个值（0–1，默认 0.55，0＝关），就按边缘线索处理：带一轮、休一轮。实测真库上 0.35–0.55 的单条占操作型轮次的一大半，每块约 190 字只换来一句「沾一个词」的横向线索；0.68 以上那种单条是真线索，照旧每轮带。同一条邻居本来就不会重复带（会话账），这里省的只是新来的弱邻居。',
    ],
    [
      'settings.field.neighborMinScore.hint',
      '强度低于它的邻居不注入（0–1，实测默认 0.35）；整批都弱就一条都不带，不拿噪声凑数。',
    ],
    ['settings.group.reply', '工具回执'],
    ['settings.field.expiry.label', '新鲜度过期'],
    [
      'settings.field.expiry.hint',
      '写入/更新时接受 expires_hint，读取时提醒「这条写着何时到期 / 已过期几天」；过期条只在排序里往后压，不删除、不归档。关掉后回执逐字退回 0.48。',
    ],
    ['settings.group.ambient', '现状快照'],
    [
      'settings.group.ambient.blurb',
      '每轮附在消息尾部的一小段现状：记了多少、你的规矩、没来得及收尾的事、在跑的项目。',
    ],
    ['settings.field.ambient.label', '每轮附一段现状'],
    [
      'settings.field.ambient.hint',
      '追加在运行时上下文尾部，不进提示词前缀——所以每轮变也不会打穿缓存。关掉它，助手就只能靠你开口叫它去查。',
    ],
    ['settings.field.ambientMaxChars.label', '快照字数上限'],
    [
      'settings.field.ambientMaxChars.hint',
      '超过上限按行截断；调到 900 以上会多列几条规矩和项目。设 0 等于关掉，开关还亮着也不出。',
    ],
    ['settings.field.projectMaxChars.label', '项目全景上限'],
    [
      'settings.field.projectMaxChars.hint',
      'memory_project 一次最多回多少字（0＝不限）。超了就改给目录：按组列标题、每条一行（完整 id、层级、首句），末尾自报还有几条没列；原文一条不丢，要用全文按 id 调 memory_read。实测真库中位数 7,554 字、最大 27,319 字，96% 的花费集中在超过 3,000 字的那几次调用上。单次可用 memory_project budget=<n> 覆盖，budget=0 给全量。',
    ],
  ],
  'pt-br': [
    ['settings.group.neighbor', 'Vizinhança do grafo'],
    ['settings.field.injectFloor.label', 'Limiar de relevância dos acertos'],
    [
      'settings.field.injectFloor.hint',
      'Acertos por palavra-chave abaixo deste valor não são injetados (0–1; 0 = desligado). 0,35 é o padrão medido: acertos fortes continuam passando, fragmentos que só compartilham uma palavra ficam de fora.',
    ],
    ['settings.field.injectQuestionFloor.label', 'Fator do limiar para perguntas'],
    [
      'settings.field.injectQuestionFloor.hint',
      'Perguntas (怎么 / 为什么 / 哪里 / how / why…) são julgadas por limiar × este fator (0–1; 1 = desligado). Padrão medido 0,6: uma pergunta real como “git push 在 pwsh 里卡住怎么办” fica em 0,26–0,29 e o limiar 0,35 a barra, enquanto um imperativo de mesma pontuação (提交并推送) continua barrado.',
    ],
    ['settings.field.injectBodyMax.label', 'Base de corpo por entrada'],
    [
      'settings.field.injectBodyMax.hint',
      'Base de caracteres de corpo por entrada (0 = a entrada inteira). A divisão por posição define a cota de cada rodada: a entrada mais relevante recebe o dobro da base, as demais 60% dela. Uma entrada longa mantém a primeira frase e a mais relevante para a pergunta, e informa quanto foi omitido — memory_read traz o texto completo.',
    ],
    ['settings.field.injectSessionBudget.label', 'Orçamento de injeção por sessão'],
    [
      'settings.field.injectSessionBudget.hint',
      'Total de caracteres de injeção por acerto de palavra-chave permitido em uma sessão (0 = sem limite). Esgotado, nada mais é injetado — o modelo ainda pode usar memory_search.',
    ],
    ['settings.field.injectRepeatSim.label', 'Supressão de mesmo assunto'],
    [
      'settings.field.injectRepeatSim.hint',
      'Quando a frase deste turno se sobrepõe à pergunta da injeção anterior neste grau (0–1; 1 = desligado, padrão 0,25), só entram acertos claramente mais relevantes que o melhor do turno anterior.',
    ],
    ['settings.field.injectMarginRatio.label', 'Fator de acompanhante'],
    [
      'settings.field.injectMarginRatio.hint',
      'Quando o segundo acerto fica abaixo desta fração do melhor (0–1; 0 = desligado, padrão 0,2), ele não é injetado: só compartilhou uma palavra genérica e seus 200–400 caracteres seriam cobrados a cada turno. O melhor acerto fica sempre, e a entrada descartada não é marcada como dada — volta assim que for a melhor. Medido em 15 perguntas reais: rodadas com dois candidatos ficam em 0,04–0,08 e 0,71.',
    ],
    ['settings.field.injectReinjectTurns.label', 'Reoferecer após turnos'],
    [
      'settings.field.injectReinjectTurns.hint',
      'Entradas já dadas nesta sessão ficam fora dos candidatos por este número de turnos (0 = nunca reoferecer, padrão 12). Passado isso, uma memória mostrada antes volta quando é de novo a mais relevante — sessões longas em que o assunto retorna deixam de ficar vazias.',
    ],
    ['settings.field.injectTurnMaxChars.label', 'Teto de injeção por turno'],
    [
      'settings.field.injectTurnMaxChars.hint',
      'Total de caracteres de memória de longo prazo injetados em um turno (0 = sem limite). Os acertos por palavra-chave gastam primeiro e a vizinhança do grafo usa o que sobra; se o resto não couber um bloco útil, nenhum vizinho entra neste turno. É a terceira conta, acima dos tetos por acerto e por sessão.',
    ],
    ['settings.field.neighborInject.label', 'Injetar vizinhança do grafo'],
    [
      'settings.field.neighborInject.hint',
      'A cada turno, anexa o que esta mensagem conecta no grafo. Desligado volta a “sem consulta, a menos que o modelo peça”.',
    ],
    ['settings.field.neighborMax.label', 'Vizinhos por turno'],
    ['settings.field.neighborMax.hint', 'Máximo de vizinhos anexados por turno (0 = nenhum).'],
    ['settings.field.neighborChars.label', 'Caracteres do bloco de vizinhança'],
    [
      'settings.field.neighborChars.hint',
      'Orçamento de caracteres do bloco de vizinhança, incluindo cabeçalho e a orientação de path/mute.',
    ],
    ['settings.field.neighborMinScore.label', 'Piso de força do vizinho'],
    ['settings.field.neighborSuspectTurns.label', 'Reter arestas suspeitas'],
    [
      'settings.field.neighborSuspectTurns.hint',
      'Uma aresta marcada como sem termo em comum por este número de turnos seguidos fica fora do bloco de vizinhança (0 = desligado, padrão 3). O grafo não muda e o registro fica: use o mute do nebula_link e a aresta é removida na hora; sem ação, ela volta depois de três turnos calmos.',
    ],
    ['settings.field.neighborSoloEdge.label', 'Alternar vizinho fraco isolado'],
    [
      'settings.field.neighborSoloEdge.hint',
      'Um bloco com um único vizinho abaixo desta força (0–1, padrão 0,55, 0 = desligado) conta como pista lateral fraca e entra a cada dois turnos. Medido na biblioteca real: vizinhos isolados entre 0,35 e 0,55 aparecem na maioria dos turnos operacionais — cerca de 190 caracteres por um elo frouxo — enquanto um vizinho isolado de 0,68+ é pista de verdade e continua entrando sempre. O mesmo vizinho nunca se repete (registro da sessão), então o que se economiza é o vizinho fraco novo.',
    ],
    [
      'settings.field.neighborMinScore.hint',
      'Vizinhos mais fracos que isto são descartados (0–1; padrão medido 0,35). Turnos só com vizinhos fracos não injetam nada em vez de encher com ruído.',
    ],
    ['settings.group.reply', 'Respostas de ferramentas'],
    ['settings.field.expiry.label', 'Validade da informação'],
    [
      'settings.field.expiry.hint',
      'Aceita expires_hint ao escrever/atualizar e avisa quando a entrada passou da data. Entradas vencidas continuam nos resultados e só descem de posição — nunca são apagadas nem arquivadas. Desligado, as respostas voltam a ser idênticas às de 0.48.',
    ],
    ['settings.group.ambient', 'Retrato ao vivo'],
    [
      'settings.group.ambient.blurb',
      'Um bloco curto anexado a cada turno: quanto já está guardado, suas regras, pendências e projetos ativos.',
    ],
    ['settings.field.ambient.label', 'Retrato ao vivo a cada turno'],
    [
      'settings.field.ambient.hint',
      'Anexado ao contexto de execução, nunca ao prefixo do prompt — pode mudar a cada turno sem quebrar o cache. Desligado, o assistente só vê o que ele mesmo lembrar de consultar.',
    ],
    ['settings.field.ambientMaxChars.label', 'Orçamento do retrato'],
    [
      'settings.field.ambientMaxChars.hint',
      'Caracteres. Acima do orçamento corta linha a linha; a partir de 900 lista mais regras e projetos. 0 desliga mesmo com o interruptor ligado.',
    ],
    ['settings.field.projectMaxChars.label', 'Teto do panorama do projeto'],
    [
      'settings.field.projectMaxChars.hint',
      'Quantos caracteres o memory_project pode devolver (0 = sem teto). Acima do teto ele responde com um índice em vez do texto inteiro: títulos de grupo, uma linha por entrada com id completo, nível e primeira frase, e quantas ficaram de fora. Medido na biblioteca real: mediana 7.554 caracteres, máximo 27.319, e 96% do gasto estava em chamadas acima de 3.000 — o índice mantém as mesmas entradas alcançáveis por memory_read. memory_project budget=<n> substitui o teto numa chamada; budget=0 devolve tudo.',
    ],
  ],
}

/**
 * 0.6.74 的文案：12 个新字段 + macOS 设置页要用的壳层文案（导航、搜索、保存条、只读运行时）。
 * 结构与 TEXT 完全一致，插进去时同样走 escZh。
 */
const TEXT_MACOS = {
  en: [
    ['settings.field.compatAliases.label', 'Legacy tool aliases'],
    ['settings.field.compatAliases.hint', 'Also exposes the old names (memory_remember, nebula_link…) so other prompts keep working. Off keeps only the unified tools and costs fewer schema tokens.'],
    ['settings.field.topicPages.label', 'Topic page index'],
    ['settings.field.topicPages.hint', 'Builds one index page per project so retrieval hits the page first, then the entries. Off by default.'],
    ['settings.field.multiQuery.label', 'Multi-query expansion'],
    ['settings.field.multiQuery.hint', 'conservative adds one synonym pass; off restores single-query behaviour bit for bit.'],
    ['settings.field.rerank.label', 'Cross-encoder rerank'],
    ['settings.field.rerank.hint', 'Re-scores every candidate before ordering. Off saves one model call, but long-tail recall drops.'],
    ['settings.field.rerankWeight.label', 'Rerank fusion weight'],
    ['settings.field.rerankWeight.hint', 'How much the rerank score counts against the vector score. Higher trusts the reranker more.'],
    ['settings.field.rerankPool.label', 'Rerank candidate pool'],
    ['settings.field.rerankPool.hint', 'How many candidates enter the reranker; 0 follows the built-in default.'],
    ['settings.field.rerankCjkWeight.label', 'CJK fusion weight'],
    ['settings.field.rerankCjkWeight.hint', 'Weight for Chinese queries. Empty follows the general weight above; invalid values fall back too.'],
    ['settings.field.rerankCjkPool.label', 'CJK candidate pool'],
    ['settings.field.rerankCjkPool.hint', 'Candidate pool size used for Chinese queries.'],
    ['settings.field.rerankCjkModelDir.label', 'CJK rerank model dir'],
    ['settings.field.rerankCjkModelDir.hint', 'Empty reads DSH_RERANK_CJK_MODEL_DIR. A value here takes precedence.'],
    ['settings.field.consolidate.label', 'Consolidate mode'],
    ['settings.field.consolidate.hint', 'Merges several entries on one topic. suggest only lists candidates and touches nothing.'],
    ['settings.field.autoSupersede.label', 'Auto-supersede'],
    ['settings.field.autoSupersede.hint', 'When a new entry conflicts with an old one, marks the old one stale. Nothing is deleted.'],
    ['settings.field.guideMaxChars.label', 'Guide text budget'],
    ['settings.field.redactMode.label', 'Read-path redaction'],
    ['settings.field.redactMode.hint', 'Replace recognised API keys and tokens in memory read replies with [redacted:kind]. Writing, export and CLI never pass through here.'],
    ['settings.opt.mark', 'mark (keep prefix)'],
    ['settings.opt.mask', 'mask (hide prefix)'],
    ['settings.field.guideMaxChars.hint', 'Characters for the first-turn guide injection. Over the budget it is cut on paragraph boundaries.'],
    ['settings.group.rerank', 'Reranking'],
    ['settings.group.runtime', 'Runtime'],
    ['settings.group.base.blurb', 'The master switch and the retrieval dialect this project speaks.'],
    ['settings.group.inject.blurb', 'What gets pushed into the prompt, how much of it, and how often.'],
    ['settings.group.neighbor.blurb', 'One hop out along the star map, for context a single hit cannot carry.'],
    ['settings.group.rerank.blurb', 'A second pass that reorders candidates before they reach the prompt.'],
    ['settings.group.reflect.blurb', 'Turning finished turns into durable memories.'],
    ['settings.group.delegate.blurb', 'Which model the background workers run on.'],
    ['settings.group.dream.blurb', 'The nightly sweep that merges, dedupes and retires entries.'],
    ['settings.group.reply.blurb', 'How much text tool replies are allowed to return.'],
    ['settings.group.language.blurb', 'Which language the injected prompts are written in.'],
    ['settings.group.storage.blurb', 'Where the library lives on disk.'],
    ['settings.group.runtime.blurb', 'Read-only facts about this running process.'],
    ['settings.search.placeholder', 'Search settings'],
    ['settings.notes.title', 'Notes'],
    ['settings.notes.body', 'Every change is written the moment you leave a field; nothing is staged.'],
    ['settings.ledger.title', 'Ledgers (read-only)'],
    ['settings.ledger.blurb', 'Injection and token usage read straight from the local logs; this card never writes.'],
    ['settings.ledger.refresh', 'Refresh'],
    ['settings.ledger.loading', 'Reading…'],
    ['settings.ledger.token', 'Token estimate'],
    ['settings.ledger.estimate', '~{low}–{high} tokens from {chars} characters; an order of magnitude, not a bill.'],
    ['settings.ledger.inject', 'Injection ledger'],
    ['settings.ledger.cost', 'Tool-call cost ledger'],
    ['settings.ledger.empty', 'No entries yet.'],
    ['settings.ledger.error', 'Ledger route failed: {error}'],
    ['settings.ledger.rounds', 'Injection rounds'],
    ['settings.ledger.hitRate', 'Hit rate'],
    ['settings.ledger.chars', 'Injected chars'],
    ['settings.ledger.calls', 'Tool calls'],
    ['settings.ledger.success', 'Success rate'],
    ['settings.ledger.flow', 'Flow chars'],
    ['settings.ledger.injectMix', 'Injection mix'],
    ['settings.ledger.costMix', 'Cost mix'],
    ['settings.ledger.blocked', 'Blocked'],
    ['settings.ledger.noBlocked', 'Nothing blocked.'],
    ['settings.ledger.noTools', 'No tool calls yet.'],
    ['settings.ledger.raw', 'Raw detail (injection · cost)'],
    ['settings.ledger.roundsHint', '{n} rounds with memory'],
    ['settings.ledger.hitHint', '{hit} hit / {blocked} blocked'],
    ['settings.ledger.charsHint', '{n} chars per round'],
    ['settings.ledger.callsHint', '{n} failed'],
    ['settings.ledger.okHint', '{n} ms average'],
    ['settings.ledger.flowHint', '{n} chars per call'],
    ['settings.ledger.turns', '{n} rounds'],
    ['settings.ledger.times', '{n} calls'],
    ['settings.ledger.charsUnit', '{n} chars'],
    ['settings.ledger.neighbor', 'Neighborhood {a}/{b} rounds'],
    ['settings.ledger.sessions', '{n} sessions'],
    ['settings.ledger.bodyCut', '{n} truncated'],
    ['settings.ledger.reason.empty', 'No match'],
    ['settings.ledger.reason.floor', 'Below floor'],
    ['settings.ledger.reason.literal', 'Literal only'],
    ['settings.ledger.reason.budget', 'Budget spent'],
    ['settings.ledger.reason.repeat', 'Same topic'],
    ['settings.ledger.reason.margin', 'Too far behind'],
    ['settings.runtime.ns', 'Namespace'],
    ['settings.runtime.mode', 'Scope mode'],
    ['settings.runtime.writable', 'Writable'],
    ['settings.runtime.status', 'Scope status'],
    ['settings.dirty', '{n} changed'],
    ['settings.livehint', 'Changes apply immediately'],
    ['settings.noMatch', 'No setting matches'],
    ['settings.opt.off', 'Off'],
    ['settings.opt.on', 'On'],
    ['settings.opt.auto', 'Auto'],
    ['settings.opt.suggest', 'Suggest only'],
    ['settings.opt.conservative', 'Conservative'],
  ],
  zh: [
    ['settings.field.compatAliases.label', '兼容旧工具名'],
    ['settings.field.compatAliases.hint', '额外暴露 memory_remember、nebula_link 等旧名给别的提示词用；关闭时只留统一工具，schema 更省 token。'],
    ['settings.field.topicPages.label', '主题页面索引'],
    ['settings.field.topicPages.hint', '为每个项目生成一页主题索引，检索先命中页面再取条目。默认关闭。'],
    ['settings.field.multiQuery.label', '多查询扩展'],
    ['settings.field.multiQuery.hint', 'conservative 只补一路同义检索；off 逐位回到单查询旧行为。'],
    ['settings.field.rerank.label', '启用交叉精排'],
    ['settings.field.rerank.hint', '对候选池逐条打分再排序。关闭省一次模型调用，但长尾召回会掉。'],
    ['settings.field.rerankWeight.label', '精排融合权重'],
    ['settings.field.rerankWeight.hint', '精排分数与向量分数的融合权重，越高越信精排。'],
    ['settings.field.rerankPool.label', '精排候选池'],
    ['settings.field.rerankPool.hint', '送进精排的候选条数；0 = 跟随内置默认。'],
    ['settings.field.rerankCjkWeight.label', '中文融合权重'],
    ['settings.field.rerankCjkWeight.hint', '中文问句专用权重；留空 = 跟随上面的通用权重（非法值也按跟随处理）。'],
    ['settings.field.rerankCjkPool.label', '中文候选池'],
    ['settings.field.rerankCjkPool.hint', '中文问句的候选池大小。'],
    ['settings.field.rerankCjkModelDir.label', '中文精排模型目录'],
    ['settings.field.rerankCjkModelDir.hint', '留空则读环境变量 DSH_RERANK_CJK_MODEL_DIR；填了就以这里为准。'],
    ['settings.field.consolidate.label', '合并任务模型'],
    ['settings.field.consolidate.hint', '把同一主题的多条记忆并成一条；suggest 只列候选不动手。'],
    ['settings.field.autoSupersede.label', '冲突自动取代'],
    ['settings.field.autoSupersede.hint', '新条目与旧条目冲突时是否自动把旧的标成 stale；旧条目不会被删除。'],
    ['settings.field.guideMaxChars.label', '指南文本预算'],
    ['settings.field.redactMode.label', '读取出口脱敏'],
    ['settings.field.redactMode.hint', '把读取回执里认得出的密钥换成 [redacted:类型]。写库、导出、CLI 都不经这里，也挡不住被截断的 key。'],
    ['settings.opt.mark', '打码·留前缀'],
    ['settings.opt.mask', '打码·全遮'],
    ['settings.field.guideMaxChars.hint', '首轮注入的指南文本预算，超过按段落截断。'],
    ['settings.group.rerank', '精排'],
    ['settings.group.runtime', '运行时'],
    ['settings.group.base.blurb', '总开关，以及这个项目说的那套检索口径。'],
    ['settings.group.inject.blurb', '往提示词里推什么、推多少、多久推一次。'],
    ['settings.group.neighbor.blurb', '沿星图往外走一跳，补上单条命中带不动的上下文。'],
    ['settings.group.rerank.blurb', '进提示词之前再过一遍，把候选重新排队。'],
    ['settings.group.reflect.blurb', '把跑完的回合沉淀成能长期用的记忆。'],
    ['settings.group.delegate.blurb', '后台那些活儿交给哪个模型跑。'],
    ['settings.group.dream.blurb', '夜里的整理：合并、去重、退休旧账。'],
    ['settings.group.reply.blurb', '工具回执一次能吐多少字。'],
    ['settings.group.language.blurb', '注入的提示词用哪种语言写。'],
    ['settings.group.storage.blurb', '记忆库在硬盘上的位置。'],
    ['settings.group.runtime.blurb', '这个进程的只读事实。'],
    ['settings.search.placeholder', '搜索设置项'],
    ['settings.notes.title', '说明'],
    ['settings.notes.body', '离开输入框即写盘，没有暂存这一步。'],
    ['settings.ledger.title', '账本（只读）'],
    ['settings.ledger.blurb', '注入账与 Token 用量，直接从本机日志读；这张卡片不写入任何东西。'],
    ['settings.ledger.refresh', '刷新'],
    ['settings.ledger.loading', '读取中…'],
    ['settings.ledger.token', 'Token 粗估'],
    ['settings.ledger.estimate', '约 {low}–{high} tokens（{chars} 字符）；是量级，不是账单。'],
    ['settings.ledger.inject', '注入账'],
    ['settings.ledger.cost', '工具调用账'],
    ['settings.ledger.empty', '还没有记录。'],
    ['settings.ledger.error', '账本路由读取失败：{error}'],
    ['settings.ledger.rounds', '注入轮次'],
    ['settings.ledger.hitRate', '命中率'],
    ['settings.ledger.chars', '注入字数'],
    ['settings.ledger.calls', '工具调用'],
    ['settings.ledger.success', '成功率'],
    ['settings.ledger.flow', '流水字符'],
    ['settings.ledger.injectMix', '注入构成'],
    ['settings.ledger.costMix', '成本构成'],
    ['settings.ledger.blocked', '挡下'],
    ['settings.ledger.noBlocked', '没有挡下记录。'],
    ['settings.ledger.noTools', '还没有工具调用记录。'],
    ['settings.ledger.raw', '原始明细（注入账 · 成本账）'],
    ['settings.ledger.roundsHint', '{n} 轮带记忆'],
    ['settings.ledger.hitHint', '{hit} 命中 / {blocked} 挡下'],
    ['settings.ledger.charsHint', '单轮均值 {n} 字'],
    ['settings.ledger.callsHint', '失败 {n} 次'],
    ['settings.ledger.okHint', '均耗时 {n} ms'],
    ['settings.ledger.flowHint', '每次均值 {n} 字符'],
    ['settings.ledger.turns', '{n} 轮'],
    ['settings.ledger.times', '{n} 次'],
    ['settings.ledger.charsUnit', '{n} 字'],
    ['settings.ledger.neighbor', '邻域 {a}/{b} 轮'],
    ['settings.ledger.sessions', '{n} 个场次'],
    ['settings.ledger.bodyCut', '截断 {n}'],
    ['settings.ledger.reason.empty', '未命中'],
    ['settings.ledger.reason.floor', '命中闸门'],
    ['settings.ledger.reason.literal', '仅单字'],
    ['settings.ledger.reason.budget', '预算用尽'],
    ['settings.ledger.reason.repeat', '同话题抑制'],
    ['settings.ledger.reason.margin', '陪跑'],
    ['settings.runtime.ns', '命名空间'],
    ['settings.runtime.mode', '作用域模式'],
    ['settings.runtime.writable', '可写'],
    ['settings.runtime.status', '作用域状态'],
    ['settings.dirty', '已改 {n} 项'],
    ['settings.livehint', '改动即时生效'],
    ['settings.noMatch', '没有匹配的设置项'],
    ['settings.opt.off', '关闭'],
    ['settings.opt.on', '开启'],
    ['settings.opt.auto', '自动'],
    ['settings.opt.suggest', '只给建议'],
    ['settings.opt.conservative', '保守'],
  ],
  'pt-br': [
    ['settings.field.compatAliases.label', 'Aliases antigos'],
    ['settings.field.compatAliases.hint', 'Também expõe os nomes antigos (memory_remember, nebula_link…) para outros prompts continuarem funcionando. Desligado, só ficam as ferramentas unificadas e o schema gasta menos token.'],
    ['settings.field.topicPages.label', 'Índice de páginas'],
    ['settings.field.topicPages.hint', 'Gera uma página de índice por projeto: a busca acerta a página primeiro e depois as entradas. Desligado por padrão.'],
    ['settings.field.multiQuery.label', 'Expansão multi-consulta'],
    ['settings.field.multiQuery.hint', 'conservative acrescenta uma passada por sinônimos; off volta bit a bit ao comportamento de consulta única.'],
    ['settings.field.rerank.label', 'Reordenação cruzada'],
    ['settings.field.rerank.hint', 'Reavalia cada candidato antes de ordenar. Desligado economiza uma chamada de modelo, mas a cauda longa piora.'],
    ['settings.field.rerankWeight.label', 'Peso da reordenação'],
    ['settings.field.rerankWeight.hint', 'Quanto a nota da reordenação pesa contra a do vetor. Mais alto confia mais no reranker.'],
    ['settings.field.rerankPool.label', 'Pool da reordenação'],
    ['settings.field.rerankPool.hint', 'Quantos candidatos entram no reranker; 0 segue o padrão interno.'],
    ['settings.field.rerankCjkWeight.label', 'Peso para chinês'],
    ['settings.field.rerankCjkWeight.hint', 'Peso para perguntas em chinês. Vazio segue o peso geral acima; valor inválido também volta ao geral.'],
    ['settings.field.rerankCjkPool.label', 'Pool para chinês'],
    ['settings.field.rerankCjkPool.hint', 'Tamanho do pool usado em perguntas chinesas.'],
    ['settings.field.rerankCjkModelDir.label', 'Pasta do modelo CJK'],
    ['settings.field.rerankCjkModelDir.hint', 'Vazio lê DSH_RERANK_CJK_MODEL_DIR. Um valor aqui tem precedência.'],
    ['settings.field.consolidate.label', 'Modo de consolidação'],
    ['settings.field.consolidate.hint', 'Junta várias entradas de um mesmo tema. suggest só lista candidatos e não toca em nada.'],
    ['settings.field.autoSupersede.label', 'Substituição automática'],
    ['settings.field.autoSupersede.hint', 'Quando uma entrada nova conflita com uma antiga, marca a antiga como stale. Nada é apagado.'],
    ['settings.field.guideMaxChars.label', 'Orçamento do guia'],
    ['settings.field.redactMode.label', 'Mascaramento na leitura'],
    ['settings.field.redactMode.hint', 'Troca chaves e tokens reconhecidos nas respostas de leitura por [redacted:tipo]. Gravação, exportação e CLI não passam por aqui.'],
    ['settings.opt.mark', 'mascarar (mantém prefixo)'],
    ['settings.opt.mask', 'mascarar (tudo)'],
    ['settings.field.guideMaxChars.hint', 'Caracteres da injeção do guia no primeiro turno. Acima do orçamento, corta por parágrafo.'],
    ['settings.group.rerank', 'Reordenação'],
    ['settings.group.runtime', 'Execução'],
    ['settings.group.base.blurb', 'O interruptor geral e o dialeto de busca deste projeto.'],
    ['settings.group.inject.blurb', 'O que entra no prompt, quanto entra e com que frequência.'],
    ['settings.group.neighbor.blurb', 'Um salto pelo mapa estelar, para o contexto que um acerto sozinho não carrega.'],
    ['settings.group.rerank.blurb', 'Uma segunda passada que reordena os candidatos antes do prompt.'],
    ['settings.group.reflect.blurb', 'Transformar turnos concluídos em memória durável.'],
    ['settings.group.delegate.blurb', 'Em qual modelo os trabalhos de fundo rodam.'],
    ['settings.group.dream.blurb', 'A varredura noturna que junta, deduplica e aposenta entradas.'],
    ['settings.group.reply.blurb', 'Quanto texto as respostas de ferramenta podem devolver.'],
    ['settings.group.language.blurb', 'Em que idioma os prompts injetados são escritos.'],
    ['settings.group.storage.blurb', 'Onde a biblioteca vive no disco.'],
    ['settings.group.runtime.blurb', 'Fatos somente leitura deste processo.'],
    ['settings.search.placeholder', 'Buscar ajustes'],
    ['settings.notes.title', 'Notas'],
    ['settings.notes.body', 'Cada mudança é gravada ao sair do campo; nada fica em espera.'],
    ['settings.ledger.title', 'Livros (somente leitura)'],
    ['settings.ledger.blurb', 'Injeção e uso de tokens lidos dos logs locais; este cartão não grava nada.'],
    ['settings.ledger.refresh', 'Atualizar'],
    ['settings.ledger.loading', 'Lendo…'],
    ['settings.ledger.token', 'Estimativa de tokens'],
    ['settings.ledger.estimate', '~{low}–{high} tokens a partir de {chars} caracteres; ordem de grandeza, não fatura.'],
    ['settings.ledger.inject', 'Livro de injeção'],
    ['settings.ledger.cost', 'Livro de custo das ferramentas'],
    ['settings.ledger.empty', 'Ainda não há registros.'],
    ['settings.ledger.error', 'Falha na rota do livro: {error}'],
    ['settings.ledger.rounds', 'Rodadas de injeção'],
    ['settings.ledger.hitRate', 'Taxa de acerto'],
    ['settings.ledger.chars', 'Caracteres injetados'],
    ['settings.ledger.calls', 'Chamadas de ferramenta'],
    ['settings.ledger.success', 'Taxa de sucesso'],
    ['settings.ledger.flow', 'Caracteres de fluxo'],
    ['settings.ledger.injectMix', 'Composição da injeção'],
    ['settings.ledger.costMix', 'Composição do custo'],
    ['settings.ledger.blocked', 'Bloqueadas'],
    ['settings.ledger.noBlocked', 'Nada bloqueado.'],
    ['settings.ledger.noTools', 'Ainda sem chamadas de ferramenta.'],
    ['settings.ledger.raw', 'Detalhe bruto (injeção · custo)'],
    ['settings.ledger.roundsHint', '{n} rodadas com memória'],
    ['settings.ledger.hitHint', '{hit} acertos / {blocked} bloqueadas'],
    ['settings.ledger.charsHint', '{n} caracteres por rodada'],
    ['settings.ledger.callsHint', '{n} falhas'],
    ['settings.ledger.okHint', '{n} ms em média'],
    ['settings.ledger.flowHint', '{n} caracteres por chamada'],
    ['settings.ledger.turns', '{n} rodadas'],
    ['settings.ledger.times', '{n} chamadas'],
    ['settings.ledger.charsUnit', '{n} caracteres'],
    ['settings.ledger.neighbor', 'Vizinhança {a}/{b} rodadas'],
    ['settings.ledger.sessions', '{n} sessões'],
    ['settings.ledger.bodyCut', '{n} truncados'],
    ['settings.ledger.reason.empty', 'Sem acerto'],
    ['settings.ledger.reason.floor', 'Abaixo do piso'],
    ['settings.ledger.reason.literal', 'Só literal'],
    ['settings.ledger.reason.budget', 'Orçamento esgotado'],
    ['settings.ledger.reason.repeat', 'Mesmo tema'],
    ['settings.ledger.reason.margin', 'Muito atrás'],
    ['settings.runtime.ns', 'Namespace'],
    ['settings.runtime.mode', 'Modo do escopo'],
    ['settings.runtime.writable', 'Gravável'],
    ['settings.runtime.status', 'Estado do escopo'],
    ['settings.dirty', '{n} alterados'],
    ['settings.livehint', 'As mudanças valem na hora'],
    ['settings.noMatch', 'Nenhum ajuste corresponde'],
    ['settings.opt.off', 'Desligado'],
    ['settings.opt.on', 'Ligado'],
    ['settings.opt.auto', 'Automático'],
    ['settings.opt.suggest', 'Só sugerir'],
    ['settings.opt.conservative', 'Conservador'],
  ],
}

/** 出厂值：必须与引擎 / 融合层的默认值逐个相等（探针盯着）。 */
const DEFAULTS_BLOCK = `  /** 0.6.42：两个注入闸门的出厂值＝引擎默认（0.35 / 240 字），「恢复默认」写回它们（0.6.45 把闸门从 0.45 降到 0.35）。 */
  injectFloor: 0.35,
  /** 0.6.60：问句降档系数＝引擎默认 INJECT_QUESTION_FLOOR_RATIO（真问句 0.26–0.29 才进得来）。 */
  injectQuestionFloor: 0.6,
  injectBodyMax: 240,
  /** 0.6.44：注入节奏两个旋钮的出厂值＝引擎默认（0＝会话累计不限；0.25＝同话题抑制生效）。 */
  injectSessionBudget: 0,
  injectRepeatSim: 0.25,
  /** 0.6.73：陪跑线的出厂值＝引擎默认 INJECT_MARGIN_RATIO_DEF（第二名不到第一名的 20% 不注入）。 */
  injectMarginRatio: 0.2,
  /** 0.6.49：本会话给过的条目隔 12 轮又能重新进候选（＝引擎默认 INJECT_REINJECT_TURNS_DEF）。 */
  injectReinjectTurns: 12,
  /** 0.6.55：一轮总上限的出厂值＝融合层默认 NEIGHBOR_TURN_MAX_CHARS（0＝不限）。 */
  injectTurnMaxChars: 0,
  /** 0.6.42：星图邻域四个旋钮的出厂值＝融合层默认（lib/macro/neighbor.js）。 */
  neighborInject: true,
  neighborMax: 4,
  neighborChars: 420,
  neighborMinScore: 0.35,
  /** 0.6.54：错边连标 3 轮先不带（＝融合层默认 NEIGHBOR_SUSPECT_TURNS）。 */
  neighborSuspectTurns: 3,
  /** 0.6.62：边缘单条隔轮带（＝融合层默认 NEIGHBOR_SOLO_EDGE_SCORE；0＝关）。 */
  neighborSoloEdge: 0.55,
  /** 0.6.63：项目全景目录上限（＝defs/project.js 的 PROJECT_MAX_CHARS，0＝不限）。 */
  projectMaxChars: 3000,
  /** 0.6.74：检索/精排/整理的新旋钮，默认值逐个照 lib/index.js 的 MACRO_DEFAULTS。 */
  compatAliases: false,
  topicPages: 'off',
  /** 0.48.x：新鲜度过期开关＝lib/index.js 的 MACRO_DEFAULTS.expiry（true）。 */
  expiry: true,
  multiQuery: 'conservative',
  rerank: true,
  rerankWeight: 0.8,
  rerankPool: 40,
  rerankCjkWeight: '1.3',
  rerankCjkPool: 40,
  rerankCjkModelDir: '',
  consolidate: 'suggest',
  autoSupersede: 'suggest',
  /** guideMaxChars 的默认值＝lib/macro/prompt.js 的 GUIDE_MAX_CHARS。 */
  guideMaxChars: 1400,
  /** 0.37.0：「读取出口脱敏」出厂关——它会改用户原文在回执里的样子，不替所有人决定。 */
  redactMode: 'off',
  /** 0.53.0（L0.5）：现状快照默认开——它就是「助手知不知道自己记得什么」的那句话；
   *  上限＝lib/macro/ambient.js 的 AMBIENT_MAX_CHARS（420），0 等于关。 */
  ambient: true,
  ambientMaxChars: 420,`

const FIELDS_BLOCK = `,
      { key: "injectFloor", label: "settings.field.injectFloor.label", type: "num", hint: "settings.field.injectFloor.hint" },
      { key: "injectQuestionFloor", label: "settings.field.injectQuestionFloor.label", type: "num", hint: "settings.field.injectQuestionFloor.hint" },
      { key: "injectBodyMax", label: "settings.field.injectBodyMax.label", type: "num", hint: "settings.field.injectBodyMax.hint" },
      { key: "injectSessionBudget", label: "settings.field.injectSessionBudget.label", type: "num", hint: "settings.field.injectSessionBudget.hint" },
      { key: "injectRepeatSim", label: "settings.field.injectRepeatSim.label", type: "num", hint: "settings.field.injectRepeatSim.hint" },
      { key: "injectMarginRatio", label: "settings.field.injectMarginRatio.label", type: "num", hint: "settings.field.injectMarginRatio.hint" },
      { key: "injectReinjectTurns", label: "settings.field.injectReinjectTurns.label", type: "num", hint: "settings.field.injectReinjectTurns.hint" },
      { key: "injectTurnMaxChars", label: "settings.field.injectTurnMaxChars.label", type: "num", hint: "settings.field.injectTurnMaxChars.hint" },
      { key: "multiQuery", label: "settings.field.multiQuery.label", type: "select", hint: "settings.field.multiQuery.hint", options: [["conservative", "settings.opt.conservative"], ["off", "settings.opt.off"]] }`

/** 0.6.74：base 组补两行（总开关之后）。0.37.0 再补一行：读取出口脱敏三档。 */
const BASE_BLOCK = `,
      { key: "compatAliases", label: "settings.field.compatAliases.label", type: "bool", hint: "settings.field.compatAliases.hint" },
      { key: "topicPages", label: "settings.field.topicPages.label", type: "select", hint: "settings.field.topicPages.hint", options: [["off", "settings.opt.off"], ["on", "settings.opt.on"]] },
      { key: "expiry", label: "settings.field.expiry.label", type: "bool", hint: "settings.field.expiry.hint" },
      { key: "redactMode", label: "settings.field.redactMode.label", type: "select", hint: "settings.field.redactMode.hint", options: [["off", "settings.opt.off"], ["mark", "settings.opt.mark"], ["mask", "settings.opt.mask"]] }`

/** 0.6.74：反思组补两行（旧账收口：合并与冲突取代）。 */
const REFLECT_BLOCK = `,
      { key: "consolidate", label: "settings.field.consolidate.label", type: "select", hint: "settings.field.consolidate.hint", options: [["suggest", "settings.opt.suggest"], ["auto", "settings.opt.auto"], ["off", "settings.opt.off"]] },
      { key: "autoSupersede", label: "settings.field.autoSupersede.label", type: "select", hint: "settings.field.autoSupersede.hint", options: [["suggest", "settings.opt.suggest"], ["auto", "settings.opt.auto"], ["off", "settings.opt.off"]] }`

/** 0.6.74：新开「精排」一组，插在邻域之后、反思之前。 */
const RERANK_GROUP_BLOCK = `  {
    title: "settings.group.rerank",
    fields: [
      { key: "rerank", label: "settings.field.rerank.label", type: "bool", hint: "settings.field.rerank.hint" },
      { key: "rerankWeight", label: "settings.field.rerankWeight.label", type: "num", hint: "settings.field.rerankWeight.hint", min: 0, max: 4, step: 0.05 },
      { key: "rerankPool", label: "settings.field.rerankPool.label", type: "num", hint: "settings.field.rerankPool.hint", min: 0, max: 100, step: 1 },
      { key: "rerankCjkWeight", label: "settings.field.rerankCjkWeight.label", type: "str", hint: "settings.field.rerankCjkWeight.hint" },
      { key: "rerankCjkPool", label: "settings.field.rerankCjkPool.label", type: "num", hint: "settings.field.rerankCjkPool.hint", min: 0, max: 100, step: 1 },
      { key: "rerankCjkModelDir", label: "settings.field.rerankCjkModelDir.label", type: "str", hint: "settings.field.rerankCjkModelDir.hint" }
    ]
  },
`

/**
 * 0.53.0（L0.5）：新开「现状快照」一组，插在工具回执之后、语言之前。
 * 0.53.1：上限加 `max: 4000`（＝引擎侧 `AMBIENT_MAX_CHARS_HARD`）——这一格是每轮都付的钱，
 * 输入框不给上沿，手滑多打两个零就是每轮十万字，而且不会有任何报错。
 */
const AMBIENT_GROUP_BLOCK = `  {
    title: "settings.group.ambient",
    fields: [
      { key: "ambient", label: "settings.field.ambient.label", type: "bool", hint: "settings.field.ambient.hint" },
      { key: "ambientMaxChars", label: "settings.field.ambientMaxChars.label", type: "num", hint: "settings.field.ambientMaxChars.hint", min: 0, max: 4000, step: 20 }
    ]
  },
`

const GROUP_BLOCK = `  {
    title: "settings.group.neighbor",
    fields: [
      { key: "neighborInject", label: "settings.field.neighborInject.label", type: "bool", hint: "settings.field.neighborInject.hint" },
      { key: "neighborMax", label: "settings.field.neighborMax.label", type: "num", hint: "settings.field.neighborMax.hint" },
      { key: "neighborChars", label: "settings.field.neighborChars.label", type: "num", hint: "settings.field.neighborChars.hint" },
      { key: "neighborMinScore", label: "settings.field.neighborMinScore.label", type: "num", hint: "settings.field.neighborMinScore.hint" },
      { key: "neighborSuspectTurns", label: "settings.field.neighborSuspectTurns.label", type: "num", hint: "settings.field.neighborSuspectTurns.hint" },
      { key: "neighborSoloEdge", label: "settings.field.neighborSoloEdge.label", type: "num", hint: "settings.field.neighborSoloEdge.hint" }
    ]
  },
`

/** 0.6.63 新开「工具回执」一组（顺序：注入 → 邻域 → 回执 → 反思）。 */
const REPLY_GROUP_BLOCK = `  {
    title: "settings.group.reply",
    fields: [
      { key: "projectMaxChars", label: "settings.field.projectMaxChars.label", type: "num", hint: "settings.field.projectMaxChars.hint" },
      { key: "guideMaxChars", label: "settings.field.guideMaxChars.label", type: "num", hint: "settings.field.guideMaxChars.hint", min: 0, step: 100 }
    ]
  },
`

/**
 * 0.6.74：macOS 版设置页的整段 CSS。token 全部挂 `.meowmm_set_page`（注入宿主页面，挂 :root 会污染整个 DSH），
 * 变量前缀 --mm-，避开宿主与星图已占用的 --bg/--panel/--line。深色两触发都覆盖。
 */
const MACOS_CSS = `
.meowmm_set_page{
  --mm-s1:4px;--mm-s2:8px;--mm-s3:12px;--mm-s4:16px;--mm-s5:20px;--mm-s6:24px;--mm-s7:32px;--mm-s8:40px;
  --mm-r-sm:8px;--mm-r-md:12px;--mm-r-lg:12px;--mm-r-xl:16px;--mm-r-pill:999px;
  --mm-fs-11:11px;--mm-fs-12:12px;--mm-fs-13:13px;--mm-fs-15:15px;--mm-fs-20:20px;--mm-lh:1.55;
  --mm-dur-1:120ms;--mm-dur-2:180ms;--mm-dur-3:220ms;--mm-dur-4:260ms;
  --mm-ease-out:cubic-bezier(.22,.61,.36,1);--mm-ease-io:cubic-bezier(.4,0,.2,1);--mm-spring:cubic-bezier(.34,1.56,.64,1);
  --mm-side-w:236px;--mm-max-w:820px;--mm-bar-h:38px;
  --mm-font:-apple-system,BlinkMacSystemFont,"SF Pro Text","San Francisco","Helvetica Neue","Segoe UI","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",sans-serif;
  --mm-mono:ui-monospace,SFMono-Regular,"SF Mono","Cascadia Mono",Consolas,"Liberation Mono",monospace;
  --mm-bg:#ffffff;--mm-bg-2:#f2f2f7;--mm-side-bg:rgba(242,242,247,.78);--mm-head-bg:rgba(255,255,255,.78);--mm-titlebar:rgba(246,246,248,.9);
  --mm-panel:#ffffff;--mm-panel-2:#f7f7fa;--mm-panel-3:#e5e5ea;--mm-control-bg:#ffffff;
  --mm-line:rgba(60,60,67,.1);--mm-line-2:rgba(60,60,67,.18);
  --mm-tx:#1c1c1e;--mm-tx-2:#3a3a3c;--mm-tx-3:#8e8e93;
  --mm-accent:#007aff;--mm-accent-2:#0063ce;--mm-accent-weak:rgba(0,122,255,.1);--mm-accent-line:rgba(0,122,255,.35);--mm-on-accent:#ffffff;
  --mm-warn:#b45309;--mm-warn-weak:rgba(255,149,0,.12);--mm-warn-line:rgba(255,149,0,.32);
  --mm-danger:#d70015;--mm-danger-weak:rgba(255,59,48,.08);--mm-danger-line:rgba(255,59,48,.26);
  --mm-ok:#248a3d;--mm-ok-weak:rgba(52,199,89,.12);--mm-ring:rgba(0,122,255,.28);
  --mm-shadow-1:0 1px 2px rgba(0,0,0,.05);--mm-shadow-2:0 18px 40px -18px rgba(0,0,0,.28);
  --mm-knob:#ffffff;--mm-seg-bg:rgba(120,120,128,.12);--mm-seg-thumb:#ffffff;--mm-row-hover:rgba(0,0,0,.025);
  --mm-window-line:rgba(0,0,0,.1);--mm-tl-close:#ff5f57;--mm-tl-min:#febc2e;--mm-tl-max:#28c840;--mm-tl-line:rgba(0,0,0,.12);
  background:var(--mm-bg);border:1px solid var(--mm-window-line);border-radius:var(--mm-r-xl);
  color:var(--mm-tx);color-scheme:light;display:flex;flex-direction:column;
  font-family:var(--mm-font);font-size:var(--mm-fs-13);line-height:var(--mm-lh);
  /* DSH 设置弹窗里宿主只给 ~285px，媒体查询量的是视口（屏幕 1568px）永远不触发，
     所以整页自成一个容器，窄宽折叠走 @container（见文件末尾）。 */
  container-name:mm;container-type:inline-size;
  max-width:100%;overflow:hidden;position:relative;-webkit-font-smoothing:antialiased;
}
html[data-theme="dark"] .meowmm_set_page{
  color-scheme:dark;
  --mm-bg:#1c1c1e;--mm-bg-2:#2c2c2e;--mm-side-bg:rgba(44,44,46,.72);--mm-head-bg:rgba(28,28,30,.72);--mm-titlebar:rgba(44,44,46,.86);
  --mm-panel:#2c2c2e;--mm-panel-2:#3a3a3c;--mm-panel-3:#48484a;--mm-control-bg:rgba(255,255,255,.06);
  --mm-line:rgba(255,255,255,.09);--mm-line-2:rgba(255,255,255,.18);
  --mm-tx:#f2f2f7;--mm-tx-2:#c7c7cc;--mm-tx-3:#8e8e93;
  --mm-accent:#0a84ff;--mm-accent-2:#409cff;--mm-accent-weak:rgba(10,132,255,.16);--mm-accent-line:rgba(10,132,255,.45);
  --mm-warn:#ff9f0a;--mm-warn-weak:rgba(255,159,10,.15);--mm-warn-line:rgba(255,159,10,.34);
  --mm-danger:#ff453a;--mm-danger-weak:rgba(255,69,58,.14);--mm-danger-line:rgba(255,69,58,.34);
  --mm-ok:#30d158;--mm-ok-weak:rgba(48,209,88,.15);--mm-ring:rgba(10,132,255,.35);
  --mm-shadow-1:0 1px 2px rgba(0,0,0,.35);--mm-shadow-2:0 18px 44px -16px rgba(0,0,0,.72);
  --mm-knob:#ffffff;--mm-seg-bg:rgba(255,255,255,.08);--mm-seg-thumb:#636366;--mm-row-hover:rgba(255,255,255,.035);
  --mm-window-line:rgba(255,255,255,.1);
}
@media (prefers-color-scheme:dark){
  html:not([data-theme="light"]) .meowmm_set_page{
    color-scheme:dark;
    --mm-bg:#1c1c1e;--mm-bg-2:#2c2c2e;--mm-side-bg:rgba(44,44,46,.72);--mm-head-bg:rgba(28,28,30,.72);--mm-titlebar:rgba(44,44,46,.86);
    --mm-panel:#2c2c2e;--mm-panel-2:#3a3a3c;--mm-panel-3:#48484a;--mm-control-bg:rgba(255,255,255,.06);
    --mm-line:rgba(255,255,255,.09);--mm-line-2:rgba(255,255,255,.18);
    --mm-tx:#f2f2f7;--mm-tx-2:#c7c7cc;--mm-tx-3:#8e8e93;
    --mm-accent:#0a84ff;--mm-accent-2:#409cff;--mm-accent-weak:rgba(10,132,255,.16);--mm-accent-line:rgba(10,132,255,.45);
    --mm-warn:#ff9f0a;--mm-warn-weak:rgba(255,159,10,.15);--mm-warn-line:rgba(255,159,10,.34);
    --mm-danger:#ff453a;--mm-danger-weak:rgba(255,69,58,.14);--mm-danger-line:rgba(255,69,58,.34);
    --mm-ok:#30d158;--mm-ok-weak:rgba(48,209,88,.15);--mm-ring:rgba(10,132,255,.35);
    --mm-shadow-1:0 1px 2px rgba(0,0,0,.35);--mm-shadow-2:0 18px 44px -16px rgba(0,0,0,.72);
    --mm-knob:#ffffff;--mm-seg-bg:rgba(255,255,255,.08);--mm-seg-thumb:#636366;--mm-row-hover:rgba(255,255,255,.035);
    --mm-window-line:rgba(255,255,255,.1);--mm-tl-line:rgba(255,255,255,.06);
  }
}
.mm_titlebar{align-items:center;background:var(--mm-titlebar);border-bottom:1px solid var(--mm-line);display:flex;flex:none;gap:8px;height:var(--mm-bar-h);padding:0 14px;position:relative;user-select:none;-webkit-backdrop-filter:saturate(180%) blur(20px);backdrop-filter:saturate(180%) blur(20px)}
.mm_lights{display:flex;flex:none;gap:6px;opacity:.62;transition:opacity var(--mm-dur-2) var(--mm-ease-out)}
.mm_titlebar:hover .mm_lights,.mm_titlebar:focus-within .mm_lights{opacity:1}
.mm_tl{border-radius:50%;box-shadow:inset 0 0 0 .5px var(--mm-tl-line);display:block;flex:none;height:10px;width:10px;transition:opacity var(--mm-dur-2) var(--mm-ease-out)}
.mm_tl_c{background:var(--mm-tl-close)}
.mm_tl_m{background:var(--mm-tl-min)}
.mm_tl_x{background:var(--mm-tl-max)}
.mm_tb_title{color:var(--mm-tx-2);font-size:var(--mm-fs-12);font-weight:600;left:50%;letter-spacing:-.01em;position:absolute;transform:translateX(-50%)}
.mm_tb_meta{color:var(--mm-tx-3);font-family:var(--mm-mono);font-size:var(--mm-fs-11);margin-left:auto}
.mm_body{display:grid;grid-template-columns:var(--mm-side-w) minmax(0,1fr);height:min(72vh,700px);min-height:420px}
.mm_side{background:var(--mm-side-bg);border-right:1px solid var(--mm-line);display:flex;flex-direction:column;gap:var(--mm-s3);min-height:0;padding:var(--mm-s4) var(--mm-s3) var(--mm-s3);position:relative;-webkit-backdrop-filter:saturate(180%) blur(20px);backdrop-filter:saturate(180%) blur(20px)}
.mm_side_head{display:flex;align-items:center;padding:0 var(--mm-s2) var(--mm-s2)}
.mm_search{display:flex;padding:0 var(--mm-s2);position:relative;width:100%}
.mm_search_in{background:var(--mm-control-bg);border:1px solid var(--mm-line);border-radius:7px;color:var(--mm-tx);font-family:inherit;font-size:var(--mm-fs-12);height:26px;padding:0 8px;transition:border-color var(--mm-dur-1) var(--mm-ease-out),box-shadow var(--mm-dur-1) var(--mm-ease-out),background var(--mm-dur-1) var(--mm-ease-out);width:100%}
.mm_search_in::placeholder{color:var(--mm-tx-3)}
.mm_search_in:hover{border-color:var(--mm-line-2)}
.mm_search_in:focus{background:var(--mm-bg);border-color:var(--mm-accent-line);box-shadow:0 0 0 3px var(--mm-ring);outline:none}
.mm_nav{display:flex;flex:1;flex-direction:column;gap:1px;min-height:0;overflow:auto;padding:0 var(--mm-s2) var(--mm-s2)}
.mm_nav::-webkit-scrollbar,.mm_main::-webkit-scrollbar{height:11px;width:11px}
.mm_nav::-webkit-scrollbar-thumb,.mm_main::-webkit-scrollbar-thumb{background:var(--mm-line-2);background-clip:content-box;border:3px solid transparent;border-radius:6px}
.mm_nav::-webkit-scrollbar-track,.mm_main::-webkit-scrollbar-track{background:transparent}
.mm_nav_b{align-items:center;background:none;border:0;border-radius:7px;color:var(--mm-tx-2);cursor:pointer;display:flex;flex:none;font-family:inherit;font-size:var(--mm-fs-12);gap:8px;height:28px;padding:0 8px;text-align:left;transition:background var(--mm-dur-1) var(--mm-ease-out),color var(--mm-dur-1) var(--mm-ease-out);width:100%}
.mm_nav_b:hover{background:var(--mm-panel-2);color:var(--mm-tx)}
.mm_nav_b[aria-current="true"]{background:var(--mm-accent);color:var(--mm-on-accent);font-weight:500}
.mm_nav_b[aria-current="true"] .mm_nav_ico{opacity:1}
.mm_nav_b[aria-current="true"] .mm_nav_n{background:rgba(255,255,255,.22);color:#fff}
.mm_nav_ico{flex:none;height:14px;opacity:.7;transition:transform var(--mm-dur-2) var(--mm-ease-out);width:14px}
.mm_nav_b:hover .mm_nav_ico{transform:translateY(-1px)}
.mm_nav_t{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mm_nav_n{background:var(--mm-warn-weak);border-radius:var(--mm-r-pill);color:var(--mm-warn);flex:none;font-family:var(--mm-mono);font-size:10px;line-height:14px;margin-left:auto;padding:1px 6px}
.mm_side_foot{border-top:1px solid var(--mm-line);color:var(--mm-tx-3);font-size:10px;padding:var(--mm-s2)}
.mm_main{height:100%;min-width:0;overflow:auto;padding:0 var(--mm-s6) var(--mm-s7);position:relative;scroll-behavior:smooth;-webkit-mask-image:linear-gradient(to bottom,transparent 0,#000 14px,#000 calc(100% - 16px),transparent 100%);mask-image:linear-gradient(to bottom,transparent 0,#000 14px,#000 calc(100% - 16px),transparent 100%)}
.mm_main > *{margin-inline:auto;max-width:var(--mm-max-w)}
.mm_head{background:var(--mm-head-bg);display:flex;gap:var(--mm-s5);justify-content:space-between;margin:0 calc(var(--mm-s6) * -1);padding:var(--mm-s5) var(--mm-s6) var(--mm-s3);position:sticky;top:0;z-index:30;-webkit-backdrop-filter:saturate(180%) blur(20px);backdrop-filter:saturate(180%) blur(20px)}
.mm_head::after{background:var(--mm-line);bottom:0;content:"";height:1px;left:0;position:absolute;right:0}
.mm_head_l{max-width:600px}
.mm_h{font-size:var(--mm-fs-20);font-weight:600;letter-spacing:-.02em;margin:0}
.mm_sub{color:var(--mm-tx-2);font-size:var(--mm-fs-12);margin-top:4px}
.mm_head_r{align-items:center;display:flex;flex:none;gap:var(--mm-s3);padding-top:2px}
.mm_dirty{border:1px solid var(--mm-warn-line);border-radius:var(--mm-r-pill);color:var(--mm-warn);font-size:var(--mm-fs-11);padding:4px 9px;white-space:nowrap}
.mm_mirror{background:var(--mm-warn-weak);border:1px solid var(--mm-warn-line);border-radius:var(--mm-r-sm);color:var(--mm-tx-2);font-size:var(--mm-fs-12);line-height:1.6;margin:var(--mm-s3) 0;padding:8px 12px}
.mm_muted{color:var(--mm-tx-3);font-size:var(--mm-fs-12);display:block;margin-top:var(--mm-s2)}
.mm_err{color:var(--mm-danger);font-size:var(--mm-fs-12);line-height:1.5;margin:var(--mm-s2) 0 0}
.mm_group{background:var(--mm-panel);border:1px solid var(--mm-line);border-radius:var(--mm-r-md);margin-top:var(--mm-s4);overflow:hidden;scroll-margin-top:96px}
.mm_group_flash{animation:mm_group_in var(--mm-dur-2) var(--mm-ease-out) both}
.mm_group_head{display:flex;gap:10px;padding:var(--mm-s3) var(--mm-s4) var(--mm-s2)}
.mm_gico{background:var(--mm-panel-2);border-radius:6px;color:var(--mm-tx-2);display:grid;flex:none;height:24px;place-items:center;width:24px}
.mm_gico svg{height:14px;width:14px}
.mm_gt{flex:1;min-width:0}
.mm_gtitle{align-items:center;display:flex;font-size:var(--mm-fs-13);font-weight:600;gap:7px;letter-spacing:-.01em}
.mm_gblurb{color:var(--mm-tx-3);font-size:var(--mm-fs-12);margin-top:1px}
.mm_gcount{background:var(--mm-warn-weak);border-radius:var(--mm-r-pill);color:var(--mm-warn);flex:none;font-family:var(--mm-mono);font-size:10px;padding:1px 6px}
.mm_rows{display:flex;flex-direction:column}
.mm_row{display:grid;gap:var(--mm-s4);grid-template-columns:minmax(0,1fr) auto;padding:10px var(--mm-s4);position:relative;transition:background var(--mm-dur-1) linear}
.mm_row + .mm_row::before{background:var(--mm-line);content:"";height:1px;left:var(--mm-s4);position:absolute;right:var(--mm-s4);top:0;transition:opacity var(--mm-dur-2) var(--mm-ease-out)}
.mm_row:hover{background:var(--mm-row-hover)}
.mm_row:hover + .mm_row::before,.mm_row:hover::before{opacity:.5}
.mm_row_wide{display:flex;flex-direction:column;gap:var(--mm-s3)}
.mm_rowtext{display:flex;flex-direction:column;gap:2px;min-width:0}
.mm_lbl{align-items:center;display:flex;font-size:var(--mm-fs-13);font-weight:500;gap:8px}
.mm_hint{color:var(--mm-tx-3);font-size:var(--mm-fs-12);line-height:1.5}
.mm_ledger_pre{background:var(--mm-panel-2);border:1px solid var(--mm-line);border-radius:7px;color:var(--mm-tx-2);font-family:ui-monospace,monospace;font-size:11px;line-height:1.55;margin:0;max-height:220px;overflow:auto;padding:8px 10px;white-space:pre-wrap;word-break:break-word}
.mm_ledger_btn{margin-left:auto}
.mm_ledger_dash{display:flex;flex-direction:column;gap:var(--mm-s3);padding:0 var(--mm-s4) var(--mm-s4)}
.mm_ledger_meta{align-items:baseline;color:var(--mm-tx-3);display:flex;flex-wrap:wrap;font-size:var(--mm-fs-11);gap:4px 12px;justify-content:space-between}
.mm_ledger_stamp{font-variant-numeric:tabular-nums;white-space:nowrap}
.mm_ledger_kpis{display:grid;gap:var(--mm-s2);grid-template-columns:repeat(3,minmax(0,1fr))}
.mm_ledger_kpi{background:var(--mm-panel-2);border:1px solid var(--mm-line);border-radius:var(--mm-r-sm);display:flex;flex-direction:column;gap:2px;min-width:0;padding:9px 10px}
.mm_ledger_kpi_label{color:var(--mm-tx-3);font-size:var(--mm-fs-11);line-height:1.4}
.mm_ledger_kpi_value{font-size:20px;font-variant-numeric:tabular-nums;font-weight:600;letter-spacing:-.01em;line-height:1.2}
.mm_ledger_kpi_hint{color:var(--mm-tx-3);font-size:10px;line-height:1.4;overflow-wrap:anywhere}
.mm_ledger_split{display:grid;gap:var(--mm-s2);grid-template-columns:repeat(2,minmax(0,1fr))}
.mm_ledger_panel{border:1px solid var(--mm-line);border-radius:var(--mm-r-sm);display:flex;flex-direction:column;gap:var(--mm-s2);min-width:0;padding:10px}
.mm_ledger_panel_head{align-items:baseline;display:flex;gap:8px;justify-content:space-between}
.mm_ledger_panel_title{font-size:var(--mm-fs-12);font-weight:600}
.mm_ledger_panel_meta{color:var(--mm-tx-3);font-size:var(--mm-fs-11);font-variant-numeric:tabular-nums;white-space:nowrap}
.mm_ledger_stack{background:var(--mm-seg-bg);border-radius:var(--mm-r-pill);display:flex;height:8px;overflow:hidden}
.mm_ledger_stack_in{background:var(--mm-accent)}
.mm_ledger_stack_block{background:var(--mm-warn)}
.mm_ledger_stack_ok{background:var(--mm-ok)}
.mm_ledger_stack_err{background:var(--mm-danger)}
.mm_ledger_legend{color:var(--mm-tx-3);display:flex;flex-wrap:wrap;font-size:var(--mm-fs-11);gap:4px 12px}
.mm_ledger_dot{border-radius:50%;display:inline-block;height:6px;margin-right:4px;vertical-align:1px;width:6px}
.mm_ledger_rows{display:flex;flex-direction:column;gap:6px}
.mm_ledger_row{align-items:center;display:grid;gap:2px 8px;grid-template-columns:minmax(0,1fr) auto}
.mm_ledger_row_label{color:var(--mm-tx-2);font-size:var(--mm-fs-11);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mm_ledger_row_num{color:var(--mm-tx-3);font-size:var(--mm-fs-11);font-variant-numeric:tabular-nums;white-space:nowrap}
.mm_ledger_track{background:var(--mm-seg-bg);border-radius:var(--mm-r-pill);grid-column:1/-1;height:5px;overflow:hidden}
.mm_ledger_fill{background:var(--mm-accent);border-radius:var(--mm-r-pill);height:100%;transition:width var(--mm-dur-2) var(--mm-ease-out)}
.mm_ledger_fill_warn{background:var(--mm-warn)}
.mm_ledger_chips{display:flex;flex-wrap:wrap;gap:6px}
.mm_ledger_chip{border:1px solid var(--mm-line);border-radius:var(--mm-r-pill);color:var(--mm-tx-3);font-size:10px;line-height:18px;padding:0 7px;white-space:nowrap}
.mm_ledger_details{border-top:1px solid var(--mm-line);padding-top:var(--mm-s2)}
.mm_ledger_details summary{color:var(--mm-tx-2);cursor:pointer;font-size:var(--mm-fs-12);line-height:1.6}
.mm_ledger_details summary:focus-visible{outline:2px solid var(--mm-accent);outline-offset:2px}
.mm_ledger_details[open] summary{margin-bottom:var(--mm-s2)}
@media (max-width:720px){.mm_ledger_kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.mm_ledger_split{grid-template-columns:1fr}}
@media (prefers-reduced-motion:reduce){.mm_ledger_fill{transition:none}}
.mm_ctrl{align-items:center;display:flex;flex:none;gap:8px;padding-top:1px}
.mm_inp{background:var(--mm-control-bg);border:1px solid var(--mm-line-2);border-radius:7px;color:var(--mm-tx);font-family:inherit;font-size:var(--mm-fs-12);height:26px;padding:0 8px;transition:border-color var(--mm-dur-1) var(--mm-ease-out),box-shadow var(--mm-dur-1) var(--mm-ease-out),background var(--mm-dur-1) var(--mm-ease-out)}
.mm_inp:hover:not([disabled]){border-color:var(--mm-tx-3)}
.mm_inp:focus{background:var(--mm-bg);border-color:var(--mm-accent);box-shadow:0 0 0 3px var(--mm-ring);outline:none}
.mm_inp[disabled]{background:transparent;cursor:not-allowed;opacity:.55}
.mm_inp_num{font-family:var(--mm-mono);font-variant-numeric:tabular-nums;text-align:right;width:86px}
.mm_inp_txt{width:220px}
.mm_inp_time{font-family:var(--mm-mono);width:230px}
.mm_inp_err{border-color:var(--mm-danger);background:var(--mm-danger-weak)}
.mm_inp_err:focus{box-shadow:0 0 0 3px var(--mm-danger-weak)}
.mm_sel{appearance:none;background:var(--mm-control-bg);border:1px solid var(--mm-line-2);border-radius:7px;color:var(--mm-tx);font-family:inherit;font-size:var(--mm-fs-12);height:26px;min-width:132px;padding:0 24px 0 8px;transition:border-color var(--mm-dur-1) var(--mm-ease-out),box-shadow var(--mm-dur-1) var(--mm-ease-out)}
.mm_sel:hover:not([disabled]){border-color:var(--mm-tx-3)}
.mm_sel:focus{border-color:var(--mm-accent);box-shadow:0 0 0 3px var(--mm-ring);outline:none}
.mm_sel[disabled]{cursor:not-allowed;opacity:.55}
.mm_selwrap{display:inline-flex;position:relative}
.mm_selwrap::after{border-bottom:1.5px solid var(--mm-tx-3);border-right:1.5px solid var(--mm-tx-3);content:"";height:5px;pointer-events:none;position:absolute;right:9px;top:9px;transform:rotate(45deg);width:5px}
.mm_switch{cursor:pointer;display:inline-flex;position:relative}
.mm_switch_in{height:1px;margin:0;opacity:0;pointer-events:none;position:absolute;width:1px}
.mm_sw_track{background:var(--mm-panel-3);border:1px solid var(--mm-line-2);border-radius:var(--mm-r-pill);display:block;height:21px;position:relative;transition:background var(--mm-dur-3) var(--mm-ease-io),border-color var(--mm-dur-3) var(--mm-ease-io);width:34px}
.mm_sw_knob{background:var(--mm-knob);border-radius:50%;box-shadow:var(--mm-shadow-1);height:17px;left:2px;position:absolute;top:1px;transition:transform var(--mm-dur-3) var(--mm-spring);width:17px}
.mm_switch_in:checked + .mm_sw_track{background:var(--mm-accent);border-color:var(--mm-accent)}
.mm_switch_in:checked + .mm_sw_track .mm_sw_knob{transform:translateX(13px)}
.mm_switch_in:focus-visible + .mm_sw_track{box-shadow:0 0 0 3px var(--mm-ring)}
.mm_switch_in:disabled + .mm_sw_track{cursor:not-allowed;opacity:.5}
.mm_badge{border-radius:var(--mm-r-pill);flex:none;font-size:10px;font-weight:500;line-height:15px;padding:0 6px;white-space:nowrap}
.mm_badge_chg{background:var(--mm-warn-weak);color:var(--mm-warn)}
.mm_badge_ro{background:var(--mm-panel-2);color:var(--mm-tx-3)}
.mm_reset{background:transparent;border:1px solid var(--mm-line-2);border-radius:var(--mm-r-sm);color:var(--mm-tx-2);cursor:pointer;font-family:inherit;font-size:var(--mm-fs-11);height:22px;padding:0 8px;transition:background var(--mm-dur-1) var(--mm-ease-out),color var(--mm-dur-1) var(--mm-ease-out),transform var(--mm-dur-3) var(--mm-spring)}
.mm_reset:hover{background:var(--mm-panel-2);color:var(--mm-tx)}
.mm_reset:active{transform:scale(.97)}
.mm_hd{display:flex;flex-direction:column;gap:var(--mm-s2);min-width:0}
.mm_hd_opt{cursor:pointer;display:flex;flex-direction:column;gap:3px;padding-left:2px}
.mm_hd_row{align-items:center;display:flex;gap:8px}
.mm_hd_name{color:var(--mm-tx-2);font-size:var(--mm-fs-13)}
.mm_hd_on .mm_hd_name{color:var(--mm-tx);font-weight:500}
.mm_hd_path{color:var(--mm-tx-3);font-family:var(--mm-mono);font-size:var(--mm-fs-11);padding-left:27px;word-break:break-all}
.mm_hd_inp{margin-left:27px;width:320px}
.mm_notes{margin-top:var(--mm-s4)}
.mm_notes_sum{align-items:center;border:1px solid var(--mm-line);border-radius:var(--mm-r-md);color:var(--mm-tx-2);cursor:pointer;display:flex;font-size:var(--mm-fs-12);gap:8px;list-style:none;padding:9px var(--mm-s4);transition:background var(--mm-dur-1) linear}
.mm_notes_sum::-webkit-details-marker{display:none}
.mm_notes_sum:hover{background:var(--mm-row-hover)}
.mm_notes_sum::before{border-bottom:1.5px solid var(--mm-tx-3);border-right:1.5px solid var(--mm-tx-3);content:"";flex:none;height:5px;transform:rotate(-45deg);transition:transform var(--mm-dur-3) var(--mm-spring);width:5px}
.mm_notes[open] .mm_notes_sum::before{transform:rotate(45deg)}
.mm_notes[open] .mm_notes_sum{border-bottom-left-radius:0;border-bottom-right-radius:0}
.mm_notes_body{background:var(--mm-panel-2);border:1px solid var(--mm-line);border-top:0;border-radius:0 0 var(--mm-r-md) var(--mm-r-md);color:var(--mm-tx-2);font-size:var(--mm-fs-12);line-height:1.7;padding:var(--mm-s3) var(--mm-s4)}
.mm_notes_body p{margin:0 0 6px}
.mm_notes_body p:last-child{margin-bottom:0}
.mm_savebar{align-items:center;background:var(--mm-panel);border:1px solid var(--mm-window-line);border-radius:var(--mm-r-pill);bottom:18px;box-shadow:var(--mm-shadow-2);color:var(--mm-tx);display:flex;font-size:var(--mm-fs-12);gap:7px;left:50%;max-width:calc(100% - 40px);opacity:0;padding:7px 13px;pointer-events:none;position:absolute;transform:translate(-50%,10px) scale(.98);transition:opacity var(--mm-dur-2) var(--mm-ease-out),transform var(--mm-dur-3) var(--mm-spring);z-index:120}
.mm_savebar_on{opacity:1;transform:translate(-50%,0) scale(1)}
.mm_dot{background:var(--mm-ok);border-radius:50%;box-shadow:0 0 0 3px var(--mm-ok-weak);flex:none;height:6px;width:6px}
.mm_savebar_warn .mm_dot{background:var(--mm-warn);box-shadow:0 0 0 3px var(--mm-warn-weak)}
.mm_savebar_err .mm_dot{background:var(--mm-danger);box-shadow:0 0 0 3px var(--mm-danger-weak)}
.mm_empty{color:var(--mm-tx-3);font-size:var(--mm-fs-12);padding:var(--mm-s6) var(--mm-s4);text-align:center}
@keyframes mm_group_in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@media (max-width:760px){
  .mm_body{grid-template-columns:1fr;height:auto;min-height:0}
  .mm_side{border-bottom:1px solid var(--mm-line);border-right:0;flex-direction:row;gap:var(--mm-s2);overflow-x:auto;padding:6px var(--mm-s2)}
  .mm_side_head,.mm_side_foot{display:none}
  .mm_nav{flex-direction:row;overflow-x:auto;padding:0;gap:1px}
  .mm_nav_b{flex:none;width:auto}
  .mm_main{height:auto;max-height:none;overflow:visible;padding-bottom:var(--mm-s6);-webkit-mask-image:none;mask-image:none}
  .mm_head{margin-inline:0;padding-inline:0;position:static}
  .mm_hd_inp{width:100%}
}
/* 0.6.75：容器查询（上面那条 @media 只在整窗 <760px 时才生效，DSH 弹窗里视口是 1568px，
   永远轮不到它）。这里按「设置页自己有多宽」折叠——DSH 默认弹窗内容区实测 ~285px。 */
@container mm (max-width:720px){
  .mm_body{grid-template-columns:minmax(0,1fr);height:auto;min-height:0}
  .mm_side{border-bottom:1px solid var(--mm-line);border-right:0;flex-direction:row;gap:var(--mm-s1);overflow-x:auto;padding:6px var(--mm-s2)}
  .mm_side_head,.mm_side_foot,.mm_search{display:none}
  .mm_nav{flex-direction:row;gap:1px;overflow-x:auto;padding:0}
  .mm_nav_b{flex:none;padding:0 7px;width:auto}
  .mm_nav_n{display:none}
  .mm_main{height:auto;max-height:none;overflow:visible;padding:0 var(--mm-s4) var(--mm-s6);-webkit-mask-image:none;mask-image:none}
  .mm_head{margin:0 calc(var(--mm-s4) * -1);padding:var(--mm-s4) var(--mm-s4) var(--mm-s2)}
  .mm_group{scroll-margin-top:64px}
  .mm_main > *{max-width:none}
}
@container mm (max-width:560px){
  .mm_titlebar{gap:6px;padding:0 10px}
  .mm_nav_b{justify-content:center;min-width:28px;padding:0 6px}
  .mm_nav_t{display:none}
  .mm_h{font-size:var(--mm-fs-15)}
  .mm_head{gap:var(--mm-s3);padding:var(--mm-s4) var(--mm-s3) var(--mm-s2);margin:0 calc(var(--mm-s3) * -1)}
  .mm_head_l{max-width:none}
  .mm_group_head{gap:8px;padding:var(--mm-s3) var(--mm-s3) var(--mm-s2)}
  /* 字段行改成两行：标签在上（一行放得下中文），控件在下且铺满。 */
  .mm_row{gap:6px;grid-template-columns:minmax(0,1fr);padding:9px var(--mm-s3)}
  .mm_row + .mm_row::before{left:var(--mm-s3);right:var(--mm-s3)}
  .mm_row_wide{gap:6px}
  .mm_ctrl{gap:6px;justify-content:flex-end;padding-top:0;width:100%}
  .mm_inp_num,.mm_inp_txt,.mm_inp_time{max-width:none;text-align:left;width:100%}
  .mm_selwrap{display:flex;width:100%}
  .mm_sel{min-width:0;width:100%}
  .mm_savebar{max-width:calc(100% - 24px)}
  .mm_notes_body{padding:var(--mm-s3)}
}
@media (prefers-reduced-motion:reduce){
  .meowmm_set_page *,.meowmm_set_page *::before,.meowmm_set_page *::after{animation:none!important;transition:none!important}
  .mm_sw_knob{transition:background var(--mm-dur-3) linear!important}
  .mm_main{-webkit-mask-image:none;mask-image:none}
}
`

/** 组件新增的四个 hook（必须落在其它 hook 之前，React 的调用顺序才稳定）。 */
const MACOS_HOOKS = `  const [query, setQuery] = React.useState("");
  const [activeNav, setActiveNav] = React.useState("");
  const [flashNav, setFlashNav] = React.useState("");
  const mainRef = React.useRef(null);
`

/** 导航图标：16×16 线性 SVG，颜色跟 currentColor。 */
const MACOS_ICONS = `var MM_ICONS = {
  "settings.group.base": '<path d="M2.5 8 8 2.5 13.5 8 8 13.5Z"/><circle cx="8" cy="8" r="1.6" fill="currentColor" stroke="none"/>',
  "settings.group.inject": '<path d="M8 1.8 9.5 6.1 13.8 7.6 9.5 9.1 8 13.4 6.5 9.1 2.2 7.6 6.5 6.1Z"/>',
  "settings.group.neighbor": '<circle cx="8" cy="8" r="2"/><circle cx="3.2" cy="3.8" r="1.2"/><circle cx="12.8" cy="3.8" r="1.2"/><circle cx="8" cy="13.2" r="1.2"/><path d="M4.2 4.6 6.2 6.4M11.8 4.6 9.8 6.4M8 10v1.9"/>',
  "settings.group.rerank": '<path d="M3 4.4h6.4M3 8h9.4M3 11.6h5.2"/><path d="M11 2.6l2.2 1.8L11 6.2"/>',
  "settings.group.reflect": '<path d="M8 2.2a5.8 5.8 0 1 1-5.6 7.3"/><path d="M2.2 3.2v3.4h3.4"/>',
  "settings.group.delegate": '<circle cx="8" cy="3.6" r="1.8"/><circle cx="3.4" cy="12" r="1.8"/><circle cx="12.6" cy="12" r="1.8"/><path d="M8 5.4v2.2M8 7.6 4.5 10.4M8 7.6l3.5 2.8"/>',
  "settings.group.dream": '<path d="M12.6 9.4a5.2 5.2 0 0 1-6-6 5.6 5.6 0 1 0 6 6Z"/>',
  "settings.group.reply": '<path d="M13 7.8c0 2.6-2.2 4.6-5 4.6-.7 0-1.4-.1-2-.4L3 13.4l1-2.6A4.4 4.4 0 0 1 3 7.8C3 5.2 5.2 3.2 8 3.2s5 2 5 4.6Z"/>',
  "settings.group.ambient": '<path d="M2.4 8h2.2l1.5-4.2L8.6 12l1.4-4h3.6"/>',
  "settings.group.language": '<circle cx="8" cy="8" r="6"/><path d="M2.4 8h11.2M8 2.1c1.8 1.7 2.7 3.7 2.7 5.9S9.8 12.2 8 13.9M8 2.1C6.2 3.8 5.3 5.8 5.3 8s.9 4.2 2.7 5.9"/>',
  "settings.group.storage": '<path d="M2.6 5.2c0-1 2.4-1.8 5.4-1.8s5.4.8 5.4 1.8v5.6c0 1-2.4 1.8-5.4 1.8s-5.4-.8-5.4-1.8Z"/><path d="M2.6 5.2c0 1 2.4 1.8 5.4 1.8s5.4-.8 5.4-1.8"/>',
  "settings.group.runtime": '<path d="M3 12.6V8.4M6.4 12.6V4.2M9.8 12.6V6.8M13.2 12.6V2.8"/>',
};
function mmIco(title) {
  const path = MM_ICONS[title] ?? MM_ICONS["settings.group.base"];
  return el(
    "svg",
    {
      viewBox: "0 0 16 16",
      width: "14",
      height: "14",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: "1.3",
      strokeLinecap: "round",
      strokeLinejoin: "round",
      "aria-hidden": "true",
      dangerouslySetInnerHTML: { __html: path },
    },
  );
}
`

/** 渲染段全文：把原来的 renderField + 返回树换成 mm_ 版的壳层（标题栏 / 侧栏 / 分组卡 / 保存条）。 */
const MACOS_RENDER = `  if (snap.status === "loading") {
    return el("div", { className: "meowmm_set_page" }, el("span", { className: "mm_muted" }, t("settings.loading")));
  }
  if (snap.status === "unavailable") {
    return el("div", { className: "meowmm_set_page" }, el("span", { className: "mm_muted" }, t("settings.unavailable")));
  }
  const isChanged = (spec) => {
    if (snap.value === void 0) return false;
    const raw0 = fieldValue(snap.value, spec);
    const def0 = factoryDefaultOf(spec);
    return def0 === void 0 ? inUserLayer(snap.user, spec) : !jsonEqual(raw0, def0);
  };
  const renderField = (spec) => {
    const raw = fieldValue(snap.value, spec);
    const def = factoryDefaultOf(spec);
    const overridden = isChanged(spec);
    const isSuppress = spec.sub === "dream" && spec.key === "suppressWindows";
    const editingSuppress = isSuppress && suppressText !== null;
    const mirrorText = typeof raw === "string" ? raw : spec.type === "num" && typeof raw === "number" ? String(raw) : "";
    const draft = drafts[draftKey(spec)];
    let control = null;
    if (spec.type === "homeDir") {
      const presets = snap.base?.homeDirPresets;
      const saved = typeof raw === "string" && raw !== "" ? raw : "default";
      const isCustomSaved = saved !== "default" && saved !== "dsh-storage" && saved !== "plugin-root";
      const draftText = typeof draft === "string" ? draft : void 0;
      const radio = (value, labelKey, realPath) => el(
        "label",
        { key: value, className: "mm_hd_opt" + (!isCustomSaved && saved === value ? " mm_hd_on" : "") },
        el(
          "span",
          { className: "mm_hd_row" },
          el("input", {
            type: "radio",
            name: draftKey(spec),
            checked: !isCustomSaved && saved === value,
            disabled: !snap.writable,
            onChange: () => {
              void apply2(spec, value);
            }
          }),
          el("span", { className: "mm_hd_name" }, t(labelKey))
        ),
        realPath !== void 0 ? el("span", { className: "mm_hd_path" }, realPath) : null
      );
      control = el(
        "div",
        { className: "mm_hd" },
        radio("default", "settings.field.homeDir.preset.default", presets?.default),
        radio("dsh-storage", "settings.field.homeDir.preset.dshStorage", presets?.["dsh-storage"]),
        radio("plugin-root", "settings.field.homeDir.preset.pluginRoot", presets?.["plugin-root"]),
        el(
          "div",
          { key: "custom", className: "mm_hd_opt" + (isCustomSaved ? " mm_hd_on" : "") },
          el(
            "span",
            { className: "mm_hd_row" },
            el("input", {
              type: "radio",
              name: draftKey(spec),
              checked: isCustomSaved,
              disabled: !snap.writable,
              onChange: () => {
              }
            }),
            el("span", { className: "mm_hd_name" }, t("settings.field.homeDir.preset.custom"))
          ),
          el("input", {
            key: "custom-path",
            className: "mm_inp mm_hd_inp",
            type: "text",
            value: draftText !== void 0 ? draftText : isCustomSaved ? saved : "",
            placeholder: placeholderOf(spec),
            disabled: !snap.writable,
            onClick: (e) => e.stopPropagation(),
            onChange: (e) => setDrafts((prev) => ({ ...prev, [draftKey(spec)]: e.target.value })),
            onBlur: (e) => {
              const next = e.target.value.trim();
              if (next === saved || next === "") {
                clearDraft(spec);
                return;
              }
              void apply2(spec, next);
            }
          })
        )
      );
    } else if (spec.type === "bool") {
      const checked = typeof draft === "boolean" ? draft : raw === true;
      control = el(
        "label",
        { className: "mm_switch" },
        el("input", {
          className: "mm_switch_in",
          type: "checkbox",
          role: "switch",
          checked,
          disabled: !snap.writable,
          onChange: (e) => {
            const next = e.target.checked;
            void apply2(spec, next);
          }
        }),
        el("span", { className: "mm_sw_track" }, el("span", { className: "mm_sw_knob" }))
      );
    } else if (spec.type === "select") {
      const current = typeof raw === "string" ? raw : "";
      control = el(
        "span",
        { className: "mm_selwrap" },
        el(
          "select",
          {
            className: "mm_sel",
            value: current,
            disabled: !snap.writable,
            onChange: (e) => {
              void apply2(spec, e.target.value);
            }
          },
          (spec.options ?? []).map((opt) => el("option", { key: opt[0], value: opt[0] }, t(opt[1])))
        )
      );
    } else if (spec.type === "num") {
      const text = typeof draft === "string" ? draft : mirrorText;
      control = el("input", {
        className: "mm_inp mm_inp_num",
        type: "number",
        value: text,
        min: spec.min,
        max: spec.max,
        step: spec.step,
        disabled: !snap.writable,
        onChange: (e) => setDrafts((prev) => ({ ...prev, [draftKey(spec)]: e.target.value })),
        onBlur: (e) => {
          const v = e.target.value;
          const num = Number(v);
          if (v.trim() === "" || !Number.isFinite(num) || num === raw) {
            clearDraft(spec);
            return;
          }
          void apply2(spec, num);
        }
      });
    } else if (isSuppress) {
      const text = editingSuppress ? suppressText : serializeSuppressWindows(raw);
      const parsed = parseSuppressWindows(text);
      control = el("input", {
        className: "mm_inp mm_inp_time" + (editingSuppress && parsed.error ? " mm_inp_err" : ""),
        value: text,
        disabled: !snap.writable,
        placeholder: "09:00-12:00, 14:00-18:00",
        onChange: (e) => setSuppressText(e.target.value),
        onBlur: () => {
          if (!editingSuppress) return;
          const res = parseSuppressWindows(suppressText);
          setSuppressText(null);
          if (res.error !== void 0 || res.value === void 0) return;
          void apply2(spec, res.value);
        }
      });
    } else {
      const text = typeof draft === "string" ? draft : mirrorText;
      control = el("input", {
        className: "mm_inp mm_inp_txt",
        type: "text",
        value: text,
        placeholder: placeholderOf(spec),
        disabled: !snap.writable,
        onChange: (e) => setDrafts((prev) => ({ ...prev, [draftKey(spec)]: e.target.value })),
        onBlur: (e) => {
          const next = e.target.value;
          if (next === mirrorText) {
            clearDraft(spec);
            return;
          }
          void apply2(spec, next);
        }
      });
    }
    const badge = el("span", { className: "mm_badge " + (overridden ? "mm_badge_chg" : "mm_badge_ro") }, t(overridden ? "settings.badge.override" : "settings.badge.default"));
    const resetBtn = overridden && snap.writable ? el("button", {
      className: "mm_reset",
      type: "button",
      onClick: () => {
        clearDraft(spec);
        setSuppressText(null);
        void reset(spec);
      }
    }, t("settings.reset")) : null;
    const hint = spec.hint !== void 0 ? el("span", { className: "mm_hint" }, t(spec.hint)) : null;
    if (spec.type === "homeDir") {
      return el(
        "div",
        { key: draftKey(spec), className: "mm_row mm_row_wide" },
        el(
          "div",
          { className: "mm_rowtext" },
          el("span", { className: "mm_lbl" }, t(spec.label), badge, resetBtn),
          hint
        ),
        control
      );
    }
    return el(
      "div",
      { key: draftKey(spec), className: "mm_row" },
      el(
        "div",
        { className: "mm_rowtext" },
        el("span", { className: "mm_lbl" }, t(spec.label)),
        hint,
        editingSuppress && parseSuppressWindows(suppressText).error !== void 0 ? el("span", { className: "mm_err" }, parseSuppressWindows(suppressText).error) : null
      ),
      el("div", { className: "mm_ctrl" }, control, badge, resetBtn)
    );
  };
  const q = query.trim().toLowerCase();
  const has = (s) => q === "" || String(s).toLowerCase().includes(q);
  const blurbOf = (title) => {
    const key = title + ".blurb";
    const text = t(key);
    return text === key ? null : text;
  };
  const groups = FIELDS.map((group) => {
    const title = t(group.title);
    const titleHit = has(title);
    const shown = group.fields.filter((spec) => titleHit || has(t(spec.label)) || has(spec.hint === void 0 ? "" : t(spec.hint)));
    return { group, title, shown, changed: group.fields.filter(isChanged).length };
  });
  const visible = groups.filter((row) => row.shown.length > 0);
  const totalChanged = groups.reduce((n, row) => n + row.changed, 0);
  const runtimeRows = [
    { key: "settings.runtime.ns", value: SETTINGS_NS },
    { key: "settings.runtime.mode", value: snap.mode === void 0 ? "\\u2014" : String(snap.mode) },
    { key: "settings.runtime.writable", value: String(snap.writable) },
    { key: "settings.runtime.status", value: snap.status === void 0 ? "\\u2014" : String(snap.status) }
  ];
  const runtimeHit = has(t("settings.group.runtime"));
  const navItems = visible.map((row) => ({ id: row.group.title, title: row.title, changed: row.changed }));
  const activeId = activeNav !== "" && navItems.some((it) => it.id === activeNav) ? activeNav : (navItems[0]?.id ?? "");
  const goto = (id) => {
    setActiveNav(id);
    setFlashNav(id);
    const box = mainRef.current;
    if (box !== null) {
      const node = box.querySelector('[data-mm="' + id + '"]');
      if (node !== null) node.scrollIntoView({ block: "start" });
    }
    window.setTimeout(() => setFlashNav((cur) => cur === id ? "" : cur), 260);
  };
  const saveState = error !== null ? "mm_savebar_on mm_savebar_err" : savedAt > 0 ? "mm_savebar_on" : totalChanged > 0 ? "mm_savebar_on mm_savebar_warn" : "";
  const saveText = error !== null ? error : savedAt > 0 ? t("settings.saved") : totalChanged > 0 ? t("settings.dirty", { n: totalChanged }) : t("settings.livehint");
  const ledgerActive = ledger.status === "ready" ? ledger.data?.inject?.active ?? null : null;
  const ledgerCost = ledger.status === "ready" ? ledger.data?.cost ?? null : null;
  const ledgerToken = ledger.status === "ready" ? ledger.data?.token ?? null : null;
  const ledgerGenerated = ledger.status === "ready" ? ledger.data?.generatedAt ?? null : null;
  const ledgerInject = ledgerActive?.stats ?? null;
  const ledgerCostStats = ledgerCost?.stats ?? null;
  const ledgerRounds = Number(ledgerInject?.rounds ?? ledgerActive?.rounds ?? 0);
  const ledgerInjected = Number(ledgerInject?.injected ?? NaN);
  const ledgerBlocked = Number(ledgerInject?.blocked ?? NaN);
  const ledgerCalls = Number(ledgerCostStats?.calls ?? ledgerCost?.totals?.calls ?? 0);
  const ledgerFailed = Number(ledgerCostStats?.failed ?? ledgerCost?.totals?.failed ?? NaN);
  const ledgerNum = (value) => typeof value === "number" && Number.isFinite(value) ? value.toLocaleString() : "\\u2014";
  const ledgerPct = (value) => typeof value === "number" && Number.isFinite(value) ? ledgerNum(value) + "%" : "\\u2014";
  const ledgerWhen = typeof ledgerGenerated === "number" && ledgerGenerated > 0
    ? new Date(ledgerGenerated).toLocaleString(undefined, { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })
    : "";
  const ledgerReason = (reason) => {
    const key = "settings.ledger.reason." + String(reason ?? "");
    const text = t(key);
    return text === key ? String(reason ?? "") : text;
  };
  const ledgerReasons = Array.isArray(ledgerInject?.byReason)
    ? ledgerInject.byReason.filter((row) => Number(row?.count) > 0).slice(0, 6)
    : [];
  const ledgerReasonMax = Math.max(1, ...ledgerReasons.map((row) => Number(row.count) || 0));
  const ledgerTools = Array.isArray(ledgerCostStats?.byTool)
    ? [...ledgerCostStats.byTool].filter((row) => Number(row?.chars) > 0).sort((a, b) => Number(b.chars) - Number(a.chars)).slice(0, 6)
    : [];
  const ledgerToolMax = Math.max(1, ...ledgerTools.map((row) => Number(row.chars) || 0));
  const ledgerInjectTotal = Number.isFinite(ledgerInjected) && Number.isFinite(ledgerBlocked) ? ledgerInjected + ledgerBlocked : 0;
  const ledgerInjectShare = ledgerInjectTotal > 0 ? Math.round((ledgerInjected / ledgerInjectTotal) * 100) : 0;
  const ledgerOk = Number.isFinite(ledgerFailed) ? ledgerCalls - ledgerFailed : NaN;
  const ledgerCostShare = ledgerCalls > 0 && Number.isFinite(ledgerFailed) ? Math.round((ledgerOk / ledgerCalls) * 100) : 0;
  const ledgerChips = [];
  if (ledgerInject?.neighbor && Number(ledgerInject.neighbor.rounds) > 0) {
    ledgerChips.push(t("settings.ledger.neighbor", { a: ledgerNum(ledgerInject.neighbor.injectedRounds), b: ledgerNum(ledgerInject.neighbor.rounds) }));
    ledgerChips.push(t("settings.ledger.charsUnit", { n: ledgerNum(ledgerInject.neighbor.chars) }));
    if (Number(ledgerInject.neighbor.withheld) > 0) ledgerChips.push(t("settings.ledger.blocked") + " " + ledgerNum(ledgerInject.neighbor.withheld));
  }
  if (Number(ledgerInject?.sessions) > 1) ledgerChips.push(t("settings.ledger.sessions", { n: ledgerNum(ledgerInject.sessions) }));
  if (Number(ledgerInject?.bodyCut) > 0) ledgerChips.push(t("settings.ledger.bodyCut", { n: ledgerNum(ledgerInject.bodyCut) }));
  const ledgerKpi = (key, label, value, hint) => el(
    "div",
    { key, className: "mm_ledger_kpi" },
    el("span", { className: "mm_ledger_kpi_label" }, label),
    el("span", { className: "mm_ledger_kpi_value" }, value),
    el("span", { className: "mm_ledger_kpi_hint" }, hint)
  );
  const ledgerCard = el(
    "section",
    { className: "mm_group", "aria-label": t("settings.ledger.title") },
    el(
      "div",
      { className: "mm_group_head" },
      el("span", { className: "mm_gico" }, mmIco("settings.group.runtime")),
      el(
        "div",
        { className: "mm_gt" },
        el("div", { className: "mm_gtitle" }, t("settings.ledger.title")),
        el("div", { className: "mm_gblurb" }, t("settings.ledger.blurb"))
      ),
      el(
        "button",
        {
          className: "mm_reset mm_ledger_btn",
          type: "button",
          disabled: ledger.status === "loading",
          onClick: () => {
            void loadLedger();
          }
        },
        ledger.status === "loading" ? t("settings.ledger.loading") : t("settings.ledger.refresh")
      )
    ),
    el(
      "div",
      { className: "mm_rows" },
      ledger.status === "loading"
        ? el("div", { className: "mm_row" }, el("span", { className: "mm_hint" }, t("settings.ledger.loading")))
        : null,
      ledger.status === "error"
        ? el(
            "div",
            { className: "mm_row mm_row_wide" },
            el("div", { className: "mm_rowtext" }, el("span", { className: "mm_err" }, t("settings.ledger.error", { error: ledger.error ?? "" })))
          )
        : null,
      ledger.status === "ready"
        ? el(
            "div",
            { className: "mm_ledger_dash" },
            el(
              "div",
              { className: "mm_ledger_meta" },
              el("span", null, ledgerActive?.workspace ? t("settings.ledger.inject") + " · " + ledgerActive.workspace : t("settings.ledger.empty")),
              ledgerWhen !== "" ? el("span", { className: "mm_ledger_stamp" }, ledgerWhen) : null
            ),
            Number(ledgerToken?.chars) > 0
              ? el(
                  "span",
                  { className: "mm_hint" },
                  t("settings.ledger.estimate", {
                    low: Number(ledgerToken?.low ?? 0).toLocaleString(),
                    high: Number(ledgerToken?.high ?? 0).toLocaleString(),
                    chars: Number(ledgerToken?.chars ?? 0).toLocaleString()
                  })
                )
              : null,
            el(
              "div",
              { className: "mm_ledger_kpis" },
              ledgerKpi("rounds", t("settings.ledger.rounds"), ledgerNum(ledgerRounds), t("settings.ledger.roundsHint", { n: ledgerNum(ledgerInjected) })),
              ledgerKpi("hit", t("settings.ledger.hitRate"), ledgerPct(ledgerInject?.hitRate), t("settings.ledger.hitHint", { hit: ledgerNum(ledgerInjected), blocked: ledgerNum(ledgerBlocked) })),
              ledgerKpi("chars", t("settings.ledger.chars"), ledgerNum(ledgerInject?.chars), t("settings.ledger.charsHint", { n: ledgerNum(ledgerInject?.avgChars) })),
              ledgerKpi("calls", t("settings.ledger.calls"), ledgerNum(ledgerCalls), t("settings.ledger.callsHint", { n: ledgerNum(ledgerFailed) })),
              ledgerKpi("ok", t("settings.ledger.success"), ledgerPct(ledgerCostStats?.successRate), t("settings.ledger.okHint", { n: ledgerNum(ledgerCostStats?.avgMs) })),
              ledgerKpi("flow", t("settings.ledger.flow"), ledgerNum(ledgerCostStats?.chars), t("settings.ledger.flowHint", { n: ledgerNum(ledgerCostStats?.avgChars) }))
            ),
            el(
              "div",
              { className: "mm_ledger_split" },
              el(
                "div",
                { className: "mm_ledger_panel" },
                el(
                  "div",
                  { className: "mm_ledger_panel_head" },
                  el("span", { className: "mm_ledger_panel_title" }, t("settings.ledger.injectMix")),
                  el("span", { className: "mm_ledger_panel_meta" }, t("settings.ledger.turns", { n: ledgerNum(ledgerRounds) }))
                ),
                ledgerInjectTotal > 0 ? el(
                  "div",
                  { className: "mm_ledger_stack", role: "img", "aria-label": t("settings.ledger.hitHint", { hit: ledgerNum(ledgerInjected), blocked: ledgerNum(ledgerBlocked) }) },
                  ledgerInjected > 0 ? el("span", { className: "mm_ledger_stack_in", style: { width: ledgerInjectShare + "%" } }) : null,
                  ledgerBlocked > 0 ? el("span", { className: "mm_ledger_stack_block", style: { width: (100 - ledgerInjectShare) + "%" } }) : null
                ) : null,
                el(
                  "div",
                  { className: "mm_ledger_legend" },
                  el("span", null, el("span", { className: "mm_ledger_dot", style: { background: "var(--mm-accent)" } }), t("settings.ledger.inject") + " " + ledgerNum(ledgerInjected)),
                  el("span", null, el("span", { className: "mm_ledger_dot", style: { background: "var(--mm-warn)" } }), t("settings.ledger.blocked") + " " + ledgerNum(ledgerBlocked))
                ),
                ledgerReasons.length > 0
                  ? el(
                      "div",
                      { className: "mm_ledger_rows" },
                      ...ledgerReasons.map((row) => el(
                        "div",
                        { key: row.reason, className: "mm_ledger_row" },
                        el("span", { className: "mm_ledger_row_label", title: ledgerReason(row.reason) }, ledgerReason(row.reason)),
                        el("span", { className: "mm_ledger_row_num" }, t("settings.ledger.turns", { n: ledgerNum(row.count) })),
                        el(
                          "span",
                          { className: "mm_ledger_track" },
                          el("span", { className: "mm_ledger_fill mm_ledger_fill_warn", style: { width: Math.max(4, Math.round((Number(row.count) / ledgerReasonMax) * 100)) + "%" } })
                        )
                      ))
                    )
                  : el("span", { className: "mm_hint" }, t("settings.ledger.noBlocked")),
                ledgerChips.length > 0
                  ? el("div", { className: "mm_ledger_chips" }, ...ledgerChips.slice(0, 5).map((chip) => el("span", { key: chip, className: "mm_ledger_chip" }, chip)))
                  : null
              ),
              el(
                "div",
                { className: "mm_ledger_panel" },
                el(
                  "div",
                  { className: "mm_ledger_panel_head" },
                  el("span", { className: "mm_ledger_panel_title" }, t("settings.ledger.costMix")),
                  el("span", { className: "mm_ledger_panel_meta" }, t("settings.ledger.times", { n: ledgerNum(ledgerCalls) }))
                ),
                ledgerCalls > 0 ? el(
                  "div",
                  { className: "mm_ledger_stack", role: "img", "aria-label": t("settings.ledger.okHint", { n: ledgerNum(ledgerOk) }) + " / " + t("settings.ledger.callsHint", { n: ledgerNum(ledgerFailed) }) },
                  ledgerOk > 0 ? el("span", { className: "mm_ledger_stack_ok", style: { width: ledgerCostShare + "%" } }) : null,
                  ledgerFailed > 0 ? el("span", { className: "mm_ledger_stack_err", style: { width: (100 - ledgerCostShare) + "%" } }) : null
                ) : null,
                el(
                  "div",
                  { className: "mm_ledger_legend" },
                  el("span", null, el("span", { className: "mm_ledger_dot", style: { background: "var(--mm-ok)" } }), t("settings.ledger.success") + " " + ledgerNum(ledgerOk)),
                  el("span", null, el("span", { className: "mm_ledger_dot", style: { background: "var(--mm-danger)" } }), t("settings.ledger.callsHint", { n: ledgerNum(ledgerFailed) }))
                ),
                ledgerTools.length > 0
                  ? el(
                      "div",
                      { className: "mm_ledger_rows" },
                      ...ledgerTools.map((row) => el(
                        "div",
                        { key: row.name, className: "mm_ledger_row" },
                        el("span", { className: "mm_ledger_row_label", title: row.name }, row.name),
                        el("span", { className: "mm_ledger_row_num" }, t("settings.ledger.charsUnit", { n: ledgerNum(row.chars) })),
                        el(
                          "span",
                          { className: "mm_ledger_track" },
                          el("span", { className: "mm_ledger_fill", style: { width: Math.max(4, Math.round((Number(row.chars) / ledgerToolMax) * 100)) + "%" } })
                        )
                      ))
                    )
                  : el("span", { className: "mm_hint" }, t("settings.ledger.noTools"))
              )
            ),
            ledgerActive?.body || ledgerCost?.body
              ? el(
                  "details",
                  { className: "mm_ledger_details" },
                  el("summary", null, t("settings.ledger.raw")),
                  ledgerActive?.body ? el("pre", { className: "mm_ledger_pre" }, ledgerActive.body) : null,
                  ledgerCost?.body ? el("pre", { className: "mm_ledger_pre" }, ledgerCost.body) : null
                )
              : null
          )
        : null
    )
  );
  return el(
    "div",
    { className: "meowmm_set_page" },
    el(
      "div",
      { className: "mm_titlebar" },
      el(
        "span",
        { className: "mm_lights", "aria-hidden": "true" },
        el("span", { className: "mm_tl mm_tl_c" }),
        el("span", { className: "mm_tl mm_tl_m" }),
        el("span", { className: "mm_tl mm_tl_x" })
      ),
      el("span", { className: "mm_tb_title" }, t("settings.title")),
      el("span", { className: "mm_tb_meta" }, totalChanged > 0 ? t("settings.dirty", { n: totalChanged }) : "")
    ),
    el(
      "div",
      { className: "mm_body" },
      el(
        "aside",
        { className: "mm_side" },
        el(
          "div",
          { className: "mm_side_head" },
          el(
            "span",
            { className: "mm_search" },
            el("input", {
              className: "mm_search_in",
              type: "search",
              value: query,
              placeholder: t("settings.search.placeholder"),
              onChange: (e) => setQuery(e.target.value)
            })
          )
        ),
        el(
          "nav",
          { className: "mm_nav", "aria-label": t("settings.title") },
          navItems.map((it) => el(
            "button",
            {
              key: it.id,
              type: "button",
              className: "mm_nav_b",
              "aria-current": it.id === activeId ? "true" : "false",
              title: it.title,
              "aria-label": it.title,
              onClick: () => goto(it.id)
            },
            el("span", { className: "mm_nav_ico" }, mmIco(it.id)),
            el("span", { className: "mm_nav_t" }, it.title),
            it.changed > 0 ? el("span", { className: "mm_nav_n" }, String(it.changed)) : null
          )),
          runtimeHit ? el(
            "button",
            {
              key: "settings.group.runtime",
              type: "button",
              className: "mm_nav_b",
              "aria-current": activeNav === "settings.group.runtime" ? "true" : "false",
              title: t("settings.group.runtime"),
              "aria-label": t("settings.group.runtime"),
              onClick: () => goto("settings.group.runtime")
            },
            el("span", { className: "mm_nav_ico" }, mmIco("settings.group.runtime")),
            el("span", { className: "mm_nav_t" }, t("settings.group.runtime"))
          ) : null
        ),
        el("div", { className: "mm_side_foot" }, SETTINGS_NS)
      ),
      el(
        "main",
        { className: "mm_main", ref: mainRef },
        el(
          "div",
          { className: "mm_head" },
          el(
            "div",
            { className: "mm_head_l" },
            el("h2", { className: "mm_h" }, t("settings.title")),
            el("p", { className: "mm_sub" }, t("settings.summary"))
          ),
          el(
            "div",
            { className: "mm_head_r" },
            totalChanged > 0 ? el("span", { className: "mm_dirty" }, t("settings.dirty", { n: totalChanged })) : null,
            !snap.writable ? el("span", { className: "mm_muted" }, t("settings.readonly")) : null
          )
        ),
        snap.mode === "memory" ? el("div", { className: "mm_mirror" }, t("settings.mirrorReadonly")) : null,
        error !== null ? el("div", { className: "mm_err" }, error) : null,
        ledgerCard,
        visible.length === 0 && !runtimeHit ? el("div", { className: "mm_empty" }, t("settings.noMatch")) : null,
        visible.map((row) => el(
          "section",
          {
            key: row.group.title,
            className: "mm_group" + (flashNav === row.group.title ? " mm_group_flash" : ""),
            "data-mm": row.group.title,
            "aria-label": row.title
          },
          el(
            "div",
            { className: "mm_group_head" },
            el("span", { className: "mm_gico" }, mmIco(row.group.title)),
            el(
              "div",
              { className: "mm_gt" },
              el(
                "div",
                { className: "mm_gtitle" },
                row.title,
                row.changed > 0 ? el("span", { className: "mm_gcount" }, String(row.changed)) : null
              ),
              blurbOf(row.group.title) === null ? null : el("div", { className: "mm_gblurb" }, blurbOf(row.group.title))
            )
          ),
          el("div", { className: "mm_rows" }, row.shown.map(renderField))
        )),
        runtimeHit ? el(
          "section",
          { className: "mm_group" + (flashNav === "settings.group.runtime" ? " mm_group_flash" : ""), "data-mm": "settings.group.runtime", "aria-label": t("settings.group.runtime") },
          el(
            "div",
            { className: "mm_group_head" },
            el("span", { className: "mm_gico" }, mmIco("settings.group.runtime")),
            el("div", { className: "mm_gt" }, el("div", { className: "mm_gtitle" }, t("settings.group.runtime")))
          ),
          el("div", { className: "mm_rows" }, runtimeRows.map((item) => el(
            "div",
            { key: item.key, className: "mm_row" },
            el("div", { className: "mm_rowtext" }, el("span", { className: "mm_lbl" }, t(item.key))),
            el("div", { className: "mm_ctrl" }, el("span", { className: "mm_badge mm_badge_ro" }, item.value))
          )))
        ) : null,
        el(
          "details",
          { className: "mm_notes" },
          el("summary", { className: "mm_notes_sum" }, t("settings.notes.title")),
          el(
            "div",
            { className: "mm_notes_body" },
            el("p", null, t("settings.notes.body")),
            el("p", null, t("settings.summary"))
          )
        )
      )
    ),
    el(
      "div",
      { className: "mm_savebar " + saveState, role: "status", "aria-live": "polite" },
      el("span", { className: "mm_dot" }),
      el("span", null, saveText)
    )
  );
}`

/** 把一段中文转成包内既有的 \uXXXX 转义写法（ASCII 原样保留）。 */
export function escZh(text) {
  let out = ''
  for (const ch of text) {
    const code = ch.codePointAt(0)
    if (code > 0x7e) out += '\\u' + code.toString(16).toUpperCase().padStart(4, '0')
    else out += ch
  }
  return out
}

/** 数一数锚点出现几次：既不是 1 也不是期望值就抛错（宁可构建失败，也不要静默少插一段）。 */
function expect(hay, needle, count) {
  let n = 0
  let at = hay.indexOf(needle)
  while (at >= 0) {
    n += 1
    at = hay.indexOf(needle, at + needle.length)
  }
  if (n !== count) throw new Error(`build: 锚点出现 ${n} 次（期望 ${count}）：${JSON.stringify(needle.slice(0, 80))}`)
}

/**
 * 按语言把 13 条文案插进对应的词典：锚点是三份词典里都有的
 * `"settings.field.injectMaxChars.hint": ` 那一行，出现顺序就是 en / zh / pt-br。
 *
 * @param {string} text meow 子层 bundle 全文。
 * @returns {string}
 */
function patchDicts(text) {
  const anchor = '"settings.field.injectMaxChars.hint": '
  expect(text, anchor, 3)
  const lines = text.split('\n')
  const ins = []
  let seen = 0
  for (let i = 0; i < lines.length; i += 1) {
    if (!lines[i].startsWith('  ' + anchor)) continue
    const lang = ['en', 'zh', 'pt-br'][seen]
    seen += 1
    if (lang === undefined) throw new Error('build: 词典锚点超过三处')
    const body = [...TEXT[lang], ...TEXT_MACOS[lang]]
      .map(([key, value]) =>
        // zh 走 \uXXXX 转义时**不能**再过一遍 JSON.stringify：那会把反斜杠自己转义成
        // `\\u661F`，浏览器拿到的是六个字符而不是一个字。所以这里手拼引号。
        lang === 'zh'
          ? `  ${JSON.stringify(key)}: "${escZh(value)}",`
          : `  ${JSON.stringify(key)}: ${JSON.stringify(value)},`,
      )
      .join('\n')
    ins.push({ at: i + 1, body })
  }
  if (seen !== 3) throw new Error(`build: 只认到 ${seen} 份词典`)
  for (const { at, body } of ins.reverse()) lines.splice(at, 0, body)
  return lines.join('\n')
}

/**
 * 给 meow 子层 bundle 打上 0.6.42 的四个补丁。
 *
 * @param {string} text meow 子层 bundle 全文。
 * @returns {string}
 */
export function applySettingsFields(text) {
  let out = text

  // 1) 三份词典（先做：它按行号插入，越早越不容易被后续替换打乱）。
  out = patchDicts(out)

  // 2) 出厂值。
  const defaultsAnchor = '  injectMaxChars: 0,'
  expect(out, defaultsAnchor, 1)
  out = out.replace(defaultsAnchor, defaultsAnchor + '\n' + DEFAULTS_BLOCK)

  // 3) 注入组补两个字段。
  const fieldAnchor =
    '      { key: "injectMaxChars", label: "settings.field.injectMaxChars.label", type: "num", hint: "settings.field.injectMaxChars.hint" }'
  expect(out, fieldAnchor, 1)
  out = out.replace(fieldAnchor, fieldAnchor + FIELDS_BLOCK)

  // 3b) base 组补两行（总开关之后）。
  const baseAnchor =
    '      { key: "enabled", label: "settings.field.enabled.label", type: "bool", hint: "settings.field.enabled.hint" }'
  expect(out, baseAnchor, 1)
  out = out.replace(baseAnchor, baseAnchor + BASE_BLOCK)

  // 3c) 反思组补两行（reflectTurns 之后）。
  const reflectAnchor =
    '      { key: "reflectTurns", label: "settings.field.reflectTurns.label", type: "num", hint: "settings.field.reflectTurns.hint" }'
  expect(out, reflectAnchor, 1)
  out = out.replace(reflectAnchor, reflectAnchor + REFLECT_BLOCK)

  // 4) 新开「星图邻域」一组，插在「反思」组**前面**（顺序：注入 → 邻域 → 反思）。
  //    锚点必须带上前一行那个 `{`：只锚 `title:` 会把新组插进旧组的对象体里，
  //    产出一段语法错误的 bundle（0.6.42 首跑就这么炸过一次，check-client-bundle 没抓到，
  //    probe-client-ui 一执行 bundle 就报 Unexpected token '{'）。
  const groupAnchor = '  {\n    title: "settings.group.reflect",'
  expect(out, groupAnchor, 1)
  out = out.replace(groupAnchor, GROUP_BLOCK + RERANK_GROUP_BLOCK + groupAnchor)

  // 4b) 「工具回执」组挪到「语言」组前面（顺序：反思 → 整理 → 回执 → 语言）。
  const replyAnchor = '  {\n    title: "settings.group.language",'
  expect(out, replyAnchor, 1)
  // 0.53.0（L0.5）：现状快照一组插在工具回执之后、语言之前（顺序与界面阅读顺序一致）。
  out = out.replace(replyAnchor, REPLY_GROUP_BLOCK + AMBIENT_GROUP_BLOCK + replyAnchor)

  // 5) 面板文案键清单。
  const keyAnchor = '  "settings.field.injectMaxChars.hint",'
  expect(out, keyAnchor, 1)
  const keys = [
    ...new Set([
      'settings.group.neighbor',
      'settings.group.reply',
      // 0.6.74：新分组与 macOS 壳层文案。
      'settings.group.rerank',
      'settings.group.runtime',
      'settings.search.placeholder',
      'settings.notes.title',
      'settings.notes.body',
      'settings.ledger.title',
      'settings.ledger.blurb',
      'settings.ledger.refresh',
      'settings.ledger.loading',
      'settings.ledger.token',
      'settings.ledger.estimate',
      'settings.ledger.inject',
      'settings.ledger.cost',
      'settings.ledger.empty',
      'settings.ledger.error',
      'settings.runtime.ns',
      'settings.runtime.mode',
      'settings.runtime.writable',
      'settings.runtime.status',
      'settings.dirty',
      'settings.livehint',
      'settings.noMatch',
      'settings.opt.off',
      'settings.opt.on',
      'settings.opt.auto',
      'settings.opt.suggest',
      'settings.opt.conservative',
      // 0.37.0：脱敏档位的两个新选项文案。
      'settings.opt.mark',
      'settings.opt.mask',
      ...['base', 'inject', 'neighbor', 'rerank', 'reflect', 'delegate', 'dream', 'reply', 'ambient', 'language', 'storage', 'runtime'].map(
        (g) => `settings.group.${g}.blurb`,
      ),
      ...NEW_FIELDS.flatMap((f) => [`settings.field.${f.key}.label`, `settings.field.${f.key}.hint`]),
    ]),
  ]
    .map((k) => `  ${JSON.stringify(k)},`)
    .join('\n')
  out = out.replace(keyAnchor, keyAnchor + '\n' + keys)


  // 6) 0.6.74：整页 CSS 换成 macOS 版。token 挂 .meowmm_set_page，绝不碰 :root。
  const cssIdAnchor = 'var CSS_ID2 = "meow-memory-settings-css";'
  expect(out, cssIdAnchor, 1)
  out = out.replace(cssIdAnchor, cssIdAnchor + '\nvar CSS_ID3 = "meow-memory-settings-css-macos";')

  expect(out, 'var CSS2 = `', 1)
  const cssStart = out.indexOf('var CSS2 = `')
  const cssEnd = out.indexOf('\n`;', cssStart)
  if (cssEnd < 0) throw new Error('build: 找不到 CSS2 的结尾')
  out = out.slice(0, cssStart) + 'var CSS3 = `\n' + MACOS_CSS + '\n`;' + out.slice(cssEnd + 4)

  // 7) 注入函数：先摘掉旧 id 的 style 节点，再挂 CSS3（两套规则不叠加）。
  const injectAnchor = '  let tag = document.querySelector(`style[data-plugin-css="${CSS_ID2}"]`);'
  expect(out, injectAnchor, 1)
  out = out.replace(
    injectAnchor,
    '  const stale = document.querySelectorAll(`style[data-plugin-css="${CSS_ID2}"]`);\n' +
      '  for (let i = 0; i < stale.length; i += 1) stale[i].remove();\n' +
      '  let tag = document.querySelector(`style[data-plugin-css="${CSS_ID3}"]`);',
  )
  expect(out, 'tag.dataset.pluginCss = CSS_ID2;', 1)
  out = out.replace('tag.dataset.pluginCss = CSS_ID2;', 'tag.dataset.pluginCss = CSS_ID3;\n    tag.dataset.mmTheme = "macos";')
  expect(out, 'tag.textContent = CSS2;', 1)
  out = out.replace('tag.textContent = CSS2;', 'tag.textContent = CSS3;')

  // 8) 组件：补四个 hook + 图标表，再把整段渲染换成 macOS 版 DOM。
  const hookAnchor = '  const [savedAt, setSavedAt] = React.useState(0);\n'
  expect(out, hookAnchor, 1)
  out = out.replace(hookAnchor, hookAnchor + MACOS_HOOKS)

  const fnAnchor = 'function MemorySettingsSection(props) {'
  expect(out, fnAnchor, 1)
  out = out.replace(fnAnchor, MACOS_ICONS + fnAnchor)

  const renderAnchor = '  if (snap.status === "loading") {'
  expect(out, renderAnchor, 1)
  const rStart = out.indexOf(renderAnchor)
  const rEnd = out.indexOf('\nfunction ', rStart)
  if (rEnd < 0) throw new Error('build: 找不到渲染段结尾')
  out = out.slice(0, rStart) + MACOS_RENDER + out.slice(rEnd)

  return out
}
