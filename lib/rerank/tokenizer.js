/**
 * 最小 BERT WordPiece 分词器（只为 bge-* 这类英文 BertModel 服务）。
 *
 * 为什么自己写：`@huggingface/transformers` 全家桶一次装 376MB / 3000+ 文件，
 * 我们要的只是「一段文字 → input_ids」，tokenizer.json 里那套图灵完备的
 * pipeline 用不上。这里按 HuggingFace `BertTokenizer` 的语义逐条照搬：
 *   basic tokenize（小写、NFC、按空白与标点切、CJK 逐字） → wordpiece（贪心最长匹配，`##` 续接）。
 *
 * 守卫范围要说清（[0.36.5] 更正）：自动化只到形状这一层——`tools/probe-rerank.mjs` 的 R19 钉
 * pair 布局 `[CLS] q [SEP] d [SEP]` 与「只从文档侧截断」，R36 钉「按文件辨分词器类型」
 * （tokenizer.json → SentencePiece / vocab.txt → WordPiece）。**与 Python 侧逐字对齐（余弦 ≥0.999）
 * 没有自动守卫**：这里以前写着「由 tools/probe-semantic-align.mjs 守着」，那个脚本从来没存在过。
 * 改分词规则时得手工拿 Python 对一遍，别以为 CI 会替你挡。
 */

const PAD = '[PAD]'
const UNK = '[UNK]'
const CLS = '[CLS]'
const SEP = '[SEP]'

// HuggingFace 的 `is_whitespace` 看的是 Unicode 空白类，`is_punctuation` 看的是 Unicode 标点类
// （`P*`）——只判 ASCII 会把 `’` `—` `…` 这类符号粘进单词。这个坑是当年手工拿 Python 对拍时
// 发现的（当时余弦掉到 0.992，出在对齐脚本的 `LOW 0|D8:13` 那一行；那个脚本已不存在，见文件头）。
// 这里直接用 Unicode 属性类，和 Python 侧逐字一致。
const RE_WS = /[\s\p{Zs}]/u
const RE_PUNCT = /\p{P}/u

function isWhitespace(ch) {
  return RE_WS.test(ch)
}

function isPunctuation(ch) {
  // 先判 ASCII 区间再判 Unicode 标点类——`+` `=` `$` 这些属于 Symbol 类（`\p{S}`），不是 `\p{P}`，
  // 但 Java 的 isPunctuation 对 ASCII 33-47/58-64/91-96/123-126 一律算标点（`LGBTQ+` 必须切成
  // `lgbt`,`##q`,`+`）。只判 `\p{P}` 会切出 `##+`，200 条里有 4 条踩到。
  const code = ch.codePointAt(0)
  if (code >= 33 && code <= 47) return true
  if (code >= 58 && code <= 64) return true
  if (code >= 91 && code <= 96) return true
  if (code >= 123 && code <= 126) return true
  return RE_PUNCT.test(ch)
}

function isControl(ch) {
  const code = ch.codePointAt(0)
  if (code === 0x09 || code === 0x0a || code === 0x0d) return false
  if (code < 0x20) return true
  if (code >= 0x7f && code <= 0x9f) return true
  return false
}

function isChinese(ch) {
  const c = ch.codePointAt(0)
  return (
    (c >= 0x4e00 && c <= 0x9fff) ||
    (c >= 0x3400 && c <= 0x4dbf) ||
    (c >= 0x20000 && c <= 0x2a6df) ||
    (c >= 0x2a700 && c <= 0x2b73f) ||
    (c >= 0x2b740 && c <= 0x2b81f) ||
    (c >= 0x2b820 && c <= 0x2ceaf) ||
    (c >= 0xf900 && c <= 0xfaff) ||
    (c >= 0x2f800 && c <= 0x2fa1f)
  )
}

/** 归一化：去控制字符 → 小写 → 去重音（NFD 后删 Mn）。这三步对应 BertNormalizer 的
 *  `clean_text` / `lowercase` / `strip_accents`（bert-uncased 里 strip_accents 缺省跟随小写=开）。 */
function normalize(text) {
  let out = ''
  for (const ch of text) {
    if (isWhitespace(ch)) {
      // clean_text 把任何空白换成普通空格，保证后面按空白切分时口径一致。
      out += ' '
      continue
    }
    if (isControl(ch)) continue
    if (ch === '\u0000' || ch === '\ufffd') continue
    out += ch
  }
  return out.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

/** basic tokenize：空白切开，再把标点单独切成一个 token，CJK 每字一个 token。 */
function basicTokenize(text) {
  const pieces = []
  let buf = ''
  const flush = () => {
    if (buf.length > 0) {
      pieces.push(buf)
      buf = ''
    }
  }
  for (const ch of text) {
    if (isWhitespace(ch)) {
      flush()
      continue
    }
    if (isPunctuation(ch) || isChinese(ch)) {
      flush()
      pieces.push(ch)
      continue
    }
    buf += ch
  }
  flush()
  return pieces
}

export class WordPieceTokenizer {
  /**
   * @param {{vocab: string[], maxLen?: number, maxCharsPerWord?: number}} opts
   *   `vocab` 是 vocab.txt 的行序（下标即 id）。
   */
  constructor({ vocab, maxLen = 256, maxCharsPerWord = 100 }) {
    this.ids = new Map()
    vocab.forEach((tok, i) => {
      if (!this.ids.has(tok)) this.ids.set(tok, i)
    })
    this.unkId = this.ids.get(UNK) ?? 100
    this.clsId = this.ids.get(CLS) ?? 101
    this.sepId = this.ids.get(SEP) ?? 102
    this.padId = this.ids.get(PAD) ?? 0
    this.maxLen = maxLen
    this.maxCharsPerWord = maxCharsPerWord
  }

  static fromVocabText(text, opts = {}) {
    // vocab.txt 一行一个 token；末尾可能有空行，统一去掉（去重仍按下标，见构造函数）。
    const vocab = String(text).split(/\r?\n/)
    while (vocab.length > 0 && vocab[vocab.length - 1] === '') vocab.pop()
    return new WordPieceTokenizer({ ...opts, vocab })
  }

  #wordpiece(piece) {
    if (piece.length > this.maxCharsPerWord) return [this.unkId]
    const ids = []
    let start = 0
    while (start < piece.length) {
      let end = piece.length
      let cur = -1
      while (start < end) {
        let sub = piece.slice(start, end)
        if (start > 0) sub = `##${sub}`
        const hit = this.ids.get(sub)
        if (hit !== undefined) {
          cur = hit
          break
        }
        end -= 1
      }
      if (cur < 0) return [this.unkId]
      ids.push(cur)
      start = end
    }
    return ids
  }

  /** @returns {number[]} 不含特殊 token 的正文 id 串。 */
  encode(text) {
    const out = []
    for (const piece of basicTokenize(normalize(text))) {
      for (const id of this.#wordpiece(piece)) out.push(id)
    }
    return out
  }

  /** @returns {{inputIds: number[], attentionMask: number[]}} 含 [CLS]/[SEP]，已按 maxLen 截断。 */
  encodeForModel(text) {
    const body = this.encode(text)
    const room = Math.max(1, this.maxLen - 2)
    const trimmed = body.length > room ? body.slice(0, room) : body
    const inputIds = [this.clsId, ...trimmed, this.sepId]
    return { inputIds, attentionMask: new Array(inputIds.length).fill(1) }
  }

  /** [rerank 0.21.0 · F56] cross-encoder 的成对编码：`[CLS] q [SEP] d [SEP]`。
   *  截断只从**文档侧**尾巴切：问句是被评的对象，切掉它等于换了问题；文档本来就是长文，
   *  尾巴进不了模型也只是少一点上下文（CE 只看前 192 token 够用，见 F56 的 maxLen 读数）。 */
  encodePair(query, doc) {
    const q = this.encode(query)
    const room = Math.max(1, this.maxLen - 3)
    const qTrim = q.length > room ? q.slice(0, room) : q
    const left = Math.max(0, room - qTrim.length)
    const d = this.encode(doc)
    const dTrim = d.length > left ? d.slice(0, left) : d
    const inputIds = [this.clsId, ...qTrim, this.sepId, ...dTrim, this.sepId]
    return { inputIds, attentionMask: new Array(inputIds.length).fill(1) }
  }
}
