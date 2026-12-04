/**
 * 中文稠密模型的按需下载：把 `Xenova/bge-small-zh-v1.5` 的四件套拉到引擎自己的候选目录里。
 *
 * 为什么需要（0.30.0 · 中文检索）：
 *   引擎的稠密通道**零配置只会找目录、不会下载**（`denseLoad` 第一件事是找 `config.json`，
 *   找不到就 state='off' 且不再重试）。实测中文 LoCoMo 200 题，这一路把 hit@1 从 0.4850 抬到
 *   0.5600、win@10 从 0.8650 抬到 0.9200（`docs/EVAL-CLAIMS.md`）——它没生效，中文用户就白丢了
 *   7.5pp，而归因会被写成「这个插件中文不太行」。24MB 的模型按需下，和重排那个 34MB 同一档代价。
 *
 * 规则（[0.36.5] 起这是仓库里唯一一套模型下载实现——`lib/semantic/download.js` 那条死分支已删，
 * 别按旧注释去找第二套）：
 *   - 默认不预装、不进 npm 包；第一次启动时后台下，失败只记一行，检索照旧走词法。
 *   - 先写 `.part` 再原子改名：断网/断电不会把半截文件当模型用。
 *   - 只认一个源（`HF_ENDPOINT`，默认 hf-mirror），一条失败不试同义源。
 *   - 目录从**引擎自己报的候选**里选（`denseStatus().modelDirs`）：不在这里拼 DSH_HOME，
 *     也不会出现「插件下到 A、引擎去 B 找」的两份地图。
 *   - 全程不抛：返回 `{ ok, dir, bytes, reason }`。
 */
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'

const HF_BASE = () => (process.env.HF_ENDPOINT || 'https://hf-mirror.com').replace(/\/+$/, '')
export const DENSE_REPO = 'Xenova/bge-small-zh-v1.5'

/**
 * 仓库内相对路径 → 落地文件名 + 最小字节数。
 * 最小字节数不是「精确大小」，是「半截文件不许当模型」的下限；上传方换量化档也不会误判。
 * `onnx/model_quantized.onnx` 是 transformers.js 的固定约定（`onnx/` 子目录），不是我们发明的。
 */
export const DENSE_FILES = {
  'config.json': { min: 200 },
  'tokenizer.json': { min: 100 * 1024 },
  'tokenizer_config.json': { min: 100 },
  'vocab.txt': { min: 50 * 1024 },
  'onnx/model_quantized.onnx': { min: 20 * 1024 * 1024 },
}

/** 这个目录算不算「已经装好」：五个文件都在且过最小字节数。 */
export function denseModelReady(dir) {
  if (typeof dir !== 'string' || dir.length === 0) return false
  for (const [rel, spec] of Object.entries(DENSE_FILES)) {
    try {
      const st = fs.statSync(path.join(dir, rel))
      if (!st.isFile() || st.size < spec.min) return false
    } catch {
      return false
    }
  }
  return true
}

/**
 * 从引擎的候选清单里选落地目录。
 * 优先 `bge-small-zh-v1.5` 这一条（和用户手工放过模型的位置同名，重复安装会被 `denseModelReady` 挡掉），
 * 没有就退第一条候选——**候选顺序本身是引擎的语义**，这里只做选择，不改变它。
 */
export function pickDenseDir(candidates) {
  const list = Array.isArray(candidates) ? candidates.filter((d) => typeof d === 'string' && d.length > 0) : []
  if (list.length === 0) return ''
  return list.find((d) => /bge-small-zh-v1\.5/.test(d)) ?? list[0]
}

async function fetchTo(url, dest) {
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} ${url}`)
  const part = `${dest}.part`
  await fsp.mkdir(path.dirname(dest), { recursive: true })
  try {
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
  } catch (err) {
    // 半截的 `.part` 不许留在原地：下次启动看见它会以为「已经下过」，而 rename 只在成功时发生。
    try { await fsp.unlink(part) } catch { /* 本来就没写出来 */ }
    throw err
  }
}

/**
 * 把缺的文件补齐。已经有且够大的文件直接跳过（可重入：上次下到一半、这次接着补）。
 *
 * @param {{dir?: string, candidates?: string[], log?: (m: string) => void, force?: boolean}} opts
 * @returns {Promise<{ok: boolean, dir: string, bytes: number, skipped?: boolean, reason?: string}>}
 */
export async function provisionDense({ dir, candidates, log, force = false } = {}) {
  const say = typeof log === 'function' ? log : () => {}
  const target = String(dir ?? '') || pickDenseDir(candidates)
  if (target.length === 0) return { ok: false, dir: '', bytes: 0, reason: 'no-dense-dir' }
  if (!force && denseModelReady(target)) return { ok: true, dir: target, bytes: 0, skipped: true }
  let bytes = 0
  try {
    for (const [rel, spec] of Object.entries(DENSE_FILES)) {
      const dest = path.join(target, rel)
      try {
        const st = fs.statSync(dest)
        if (st.isFile() && st.size >= spec.min) {
          bytes += st.size
          continue
        }
      } catch { /* 缺就下 */ }
      const url = `${HF_BASE()}/${DENSE_REPO}/resolve/main/${rel}`
      say(`[dense] 下载 ${rel} ← ${url}`)
      const size = await fetchTo(url, dest)
      if (size < spec.min) throw new Error(`${rel} 太小（${size} B < ${spec.min} B），当成下载失败`)
      bytes += size
    }
  } catch (err) {
    return { ok: false, dir: target, bytes, reason: String(err?.message ?? err) }
  }
  return { ok: denseModelReady(target), dir: target, bytes }
}
