/**
 * 模型文件按需下载：只拉「量化 onnx + vocab.txt」这两个，合计约 33MB。
 *
 * 规则（对应主人定的口径「22MB 模型按需下载不算太大代价」）：
 *   - 默认不预装、不打包进 npm 包；第一次真正用到重排通道时才在后台下。
 *   - 先写 `.part` 再原子改名：下到一半断电/断网，下次不会把半截文件当模型用。
 *   - 只认 hf-mirror（`HF_ENDPOINT` 可改），一条 URL 失败不再试第二条同义源——
 *     下载失败就是失败，检索退回词法，不阻塞用户。
 *   - 全程不抛：返回 `{ ok, reason }`，由调用方记一条日志。
 */
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'

const HF_BASE = () => (process.env.HF_ENDPOINT || 'https://hf-mirror.com').replace(/\/+$/, '')
const REPO = 'Xenova/ms-marco-MiniLM-L-12-v2'

/** 文件名 → 仓库内相对路径。`model_quantized.onnx` 在 `onnx/` 子目录下。 */
export const FILES = {
  'model_quantized.onnx': 'onnx/model_quantized.onnx',
  'vocab.txt': 'vocab.txt',
}

/** [0.43.0] 中文/多语种 CE（`bge-reranker-base` 的 XLM-R 量化导出）要拉哪两个文件。
 *  为什么同一份下载器写两张清单：XLM-R 的分词器是 SentencePiece，目录里要的是 17MB 的
 *  `tokenizer.json` 而不是 `vocab.txt`；权重也大一个量级（量化后约 280MB）。
 *  落盘按**平铺文件名**（与英文模型一致，`runtime.modelFilePathOf` 两处都认）。 */
export const CJK_REPO = 'Xenova/bge-reranker-base'
export const CJK_FILES = {
  'model_quantized.onnx': 'onnx/model_quantized.onnx',
  'tokenizer.json': 'tokenizer.json',
}

async function fetchTo(url, dest) {
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} ${url}`)
  const part = `${dest}.part`
  await fsp.mkdir(path.dirname(dest), { recursive: true })
  const out = fs.createWriteStream(part)
  try {
    for await (const chunk of res.body) {
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r))
    }
  } finally {
    await new Promise((r) => out.end(r))
  }
  const size = (await fsp.stat(part)).size
  if (size === 0) throw new Error(`empty body ${url}`)
  await fsp.rename(part, dest)
  return size
}

/**
 * @param {{dir: string, repo?: string, files?: Record<string,string>, log?: (m: string) => void, signal?: AbortSignal}} opts
 * @returns {Promise<{ok: true, bytes: number} | {ok: false, reason: string}>}
 */
export async function downloadModel({ dir, repo = REPO, files = FILES, log } = {}) {
  const say = typeof log === 'function' ? log : () => {}
  if (!dir) return { ok: false, reason: 'no-model-dir' }
  let bytes = 0
  try {
    for (const [name, rel] of Object.entries(files)) {
      const dest = path.join(dir, name)
      if (fs.existsSync(dest)) {
        bytes += fs.statSync(dest).size
        continue
      }
      const url = `${HF_BASE()}/${repo}/resolve/main/${rel}`
      say(`[rerank] 下载 ${name} ← ${url}`)
      const size = await fetchTo(url, dest)
      bytes += size
      say(`[rerank] ${name} ${(size / 1048576).toFixed(1)}MB 就绪`)
    }
    return { ok: true, bytes }
  } catch (err) {
    return { ok: false, reason: String(err && err.message ? err.message : err) }
  }
}
