/**
 * 读取出口脱敏（PLAN-SECURITY §4.2 / L1）。
 *
 * 只做一件事：把「确认形态」的密钥换成 `[redacted:kind:tail4]`，其余一个字不动。
 * 设计取向是**宁可漏，不可误伤**——记忆正文是用户的原文，误打码比漏打码更难发现、
 * 也更难挽回（打码后无法还原）。
 *
 * 三条边界，别越：
 *  1. 规则只收「有强前缀 / 有结构」的形态。裸高熵串、被截断的 key、base64 套娃一律不认。
 *  2. 本文件不 import bridge.js。名单在这里独立维护，由 probe-redact R35 与
 *     `CONTENT_TOOLS` 做静态同步检查（bridge → redact 单向依赖，避免循环）。
 *  3. 只在 `bridge.call()` 的出口调用。写库、导出、CLI 三条路不经这里（见 PLAN §4.2
 *     「挡不住什么」），不要在别处再挂一遍——多一处就多一种「回执与库不一致」。
 */

/** 三档；`off` 是默认，装了但没开等于没装。 */
export const REDACT_MODES = ['off', 'mark', 'mask']

/**
 * 生效名单 = 内容出口。与 `lib/macro/bridge.js` 的 `CONTENT_TOOLS` 逐一对应
 * （probe-redact R35 会比对两处，任何一侧新增而另一侧没跟上都会红）。
 */
export const REDACT_TOOLS = new Set([
  'memory_search',
  'memory_read',
  'memory_remember',
  'memory_update',
  'memory_find_similar',
  'nebula_recall',
  'nebula_inspect',
  'nebula_bridge',
  'nebula_path',
])

/**
 * 规则表。`group` 表示「只替换这一组」——用在「容器本身是正常文本，只有内嵌密码是密」的形态
 * （连接串、Authorization 头、Azure 连接串）。`tail:false` 表示连末 4 位也不留。
 *
 * 第 4 条是方案附录 A 的样本 4：它带 `aws_secret_access_key =` 这个强前缀，不是「40 位 base64
 * 裸串」，所以可以安全收录；裸 40 位 base64 仍然不认（误报率太高，方案里标的就是「默认关」）。
 */
const RULES = [
  { kind: 'openai', re: /\bsk-proj-[A-Za-z0-9_-]{20,}/g },
  { kind: 'anthropic', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { kind: 'aws', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: 'aws-secret', re: /\baws_secret_access_key\s*[=:]\s*([A-Za-z0-9/+=]{40})\b/gi, group: 1, tail: false },
  { kind: 'github', re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g },
  { kind: 'stripe', re: /\bsk_live_[A-Za-z0-9]{16,}\b/g },
  { kind: 'slack', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  // 真 key 是 AIza + 35 位；放宽到 40 是给附录 A 的样本（36 位）留余量，
  // 前缀 `AIza` 本身就足够独特，放宽后区间的误报率没有变化。
  { kind: 'google', re: /\bAIza[0-9A-Za-z_-]{35,40}\b/g },
  { kind: 'hf', re: /\bhf_[A-Za-z0-9]{30,}\b/g },
  // 第三段（签名）可以是短的，甚至是空串（alg:none）；只要头两段是 `eyJ` + base64url，
  // 基本不可能是自然文本，所以第三段放到 {4,}。
  { kind: 'jwt', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{4,}\b/g },
  { kind: 'dburl', re: /\b(?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s:@/]+:([^\s@/]+)@/g, group: 1, tail: false },
  { kind: 'bearer', re: /\bBearer\s+([A-Za-z0-9._~+/=-]{20,})/g, group: 1, tail: false },
  { kind: 'azure', re: /\bAccountKey=([A-Za-z0-9+/=]{20,})/g, group: 1, tail: false },
  // 整块吞掉，含正文：私钥的每一行都是密钥的一部分，只打掉 BEGIN 行没有意义。
  { kind: 'private-key', re: /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----[\s\S]*?-----END (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/g, tail: false, keepPrefix: false },
]

/** 规则条数（文档与探针都引用这个数，别写死两份）。 */
export const REDACT_RULE_COUNT = RULES.length

/**
 * 打码一段文本。
 * @param {unknown} input 任意值；非字符串按空串处理（回执路径上不该因此抛异常）
 * @param {{ mode?: 'mark'|'mask' }} [opts] 默认 mark（保留前 3 位便于辨认是哪家 key）
 * @returns {{ text: string, hits: number, kinds: string[] }}
 */
export function redactText(input, opts = {}) {
  const text = typeof input === 'string' ? input : ''
  if (text.length === 0) return { text: '', hits: 0, kinds: [] }
  const mode = opts.mode === 'mask' ? 'mask' : 'mark'

  let out = text
  let hits = 0
  const kinds = []

  for (const rule of RULES) {
    out = out.replace(rule.re, (...a) => {
      const m = a[0]
      const g = rule.group ? a[rule.group] : undefined
      const core = rule.group ? String(g ?? '') : m
      if (!core) return m
      hits += 1
      if (!kinds.includes(rule.kind)) kinds.push(rule.kind)
      const tag = rule.tail === false ? `[redacted:${rule.kind}]` : `[redacted:${rule.kind}:${core.slice(-4)}]`
      // 容器类（group）：整段只换内嵌的那一段，冒号/主机/端口都留着
      if (rule.group) return m.replace(core, tag)
      // 整串类：mask 连前缀都不留；mark 留前 3 位（sk- / ghp / ABI …）便于人认出来源
      if (rule.keepPrefix === false) return tag
      return mode === 'mask' ? tag : `${m.slice(0, 3)}…${tag}`
    })
  }

  return { text: out, hits, kinds }
}

/**
 * 唯一入口：按「工具名 + 档位」决定要不要脱敏。
 * 三个条件同时成立才动——在名单上、档位不是 off、文本非空。
 *
 * @param {string} name 子插件工具名（`bridge.call` 的 name）
 * @param {unknown} text 已 decorate 过的回执文本
 * @param {string} [mode] 配置值；非法值按 off 处理（宁可不脱敏，也不猜用户意图）
 */
export function maybeRedact(name, text, mode) {
  const plain = typeof text === 'string' ? text : ''
  // 档位允许是函数：配置在每次调用时求值，bridge 只建一次，改设置不必重挂子插件。
  const m = typeof mode === 'function' ? mode() : mode
  if (m !== 'mark' && m !== 'mask') return { text: plain, hits: 0, kinds: [] }
  if (!REDACT_TOOLS.has(name)) return { text: plain, hits: 0, kinds: [] }
  return redactText(plain, { mode: m })
}
