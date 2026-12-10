/**
 * tools/_resolve.mjs —— 「没有 node_modules 的干净 checkout」里的裸说明符落点（0.59.3 · CI P1 收尾）
 *
 * 来路：CI 的 deep job 一开就红了 8 支探针，日志里全是同一条：
 *   Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@deepseek-ai/schemastery' imported from .../lib/index.js
 * lib/index.js 第 16 行是 `import z from '@deepseek-ai/schemastery'`——这在装了 DSH 的机器上由宿主
 * 提供，在 runner（`git archive` 出来的纯源码树）上不存在。verify.mjs 早就为同一件事写过钩子
 * （verify.mjs 的 VENDOR_ALIAS + registerHooks），但探针是子进程，拿不到那份钩子。
 *
 * 做法：check-all 给每一支探针加 `--import <本文件>`，在入口模块解析**之前**注册同步解析钩子。
 *   ① 先让 Node 自己解（装了宿主的机器上仍然用宿主那一份，行为不变）；
 *   ② 解不出来再看仓库里本来就有的实体：vendor 下的完整包、本包 exports 的自引用。
 * 只补「解析落点」，不改任何探针逻辑——所以它不是判据，是判据能跑起来的前提。
 *
 * 注意：钩子失败必须让原来那条错照原样浮上来（throw err），不能吞成一句「找不到模块」。
 */
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
// 根的算法只许有一处（verify 的「根」判据会红）：这里直接借用 _root.mjs 的那一份。
import { root } from './_root.mjs'
const PKG = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

// 仓库里真实存在、但 Node 不认的包（目录里有 package.json 也没用，裸说明符照样 ERR_MODULE_NOT_FOUND）
const VENDOR_ALIAS = {
  '@deepseek-ai/schemastery': join(root, 'vendor', 'schemastery', 'lib', 'index.mjs'),
}

const selfExport = (specifier) => {
  if (specifier === PKG.name) return PKG.main ?? ''
  if (!specifier.startsWith(PKG.name + '/')) return ''
  const hit = PKG.exports?.['./' + specifier.slice(PKG.name.length + 1)]
  return typeof hit === 'string' ? hit : ''
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context)
    } catch (err) {
      const alias = VENDOR_ALIAS[specifier]
      if (alias) return { url: pathToFileURL(alias).href, shortCircuit: true }
      const own = selfExport(specifier)
      if (own) return { url: pathToFileURL(join(root, own)).href, shortCircuit: true }
      throw err
    }
  },
})
