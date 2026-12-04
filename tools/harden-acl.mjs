/**
 * L3 ACL 硬化（PLAN-SECURITY §4.3）：把记忆数据目录的写权限收回到
 * `Administrator` + `SYSTEM`，挡住本机其他账户。
 *
 * 默认 **dry-run**：只打印当前 DACL 与将要执行的两条命令，一个字节都不改。
 * 加 `--apply` 才动手，且顺序不可交换（§4.3 的反例：`/inheritance:r` 在前会把子文件
 * DACL 清空，连 Administrator 都写不进去）：
 *
 *   1) icacls "<dir>" /grant:r "Administrator:(OI)(CI)F" "SYSTEM:(OI)(CI)F" /T
 *   2) icacls "<dir>" /inheritance:r
 *
 * 动手前一定先 `/save` 一份 ACL 备份（默认落在 `D:\备份\acl\`，不放被硬化的树里，
 * 否则备份会被同一批命令改掉）。回滚：
 *
 *   icacls "<dir>" /restore "<备份文件>"
 *
 * 它挡不住什么（照抄方案，别误会）：同用户（Administrator）的进程读写照旧——DSH 沙箱用的是
 * 受限令牌，只限制**写**，读访问仍用普通令牌（§1.1）。所以这个脚本挡的是「别的账户」，
 * 不是「本机的 agent」。
 *
 * 用法：
 *   node tools/harden-acl.mjs                 # 两个默认目标，dry-run
 *   node tools/harden-acl.mjs --apply         # 真改（需管理员）
 *   node tools/harden-acl.mjs --dir "D:\x" --apply
 *   node tools/harden-acl.mjs --restore "D:\备份\acl\xxx.txt" --dir "D:\x"
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const argv = process.argv.slice(2)
const has = (f) => argv.includes(f)
const val = (f, d) => {
  const i = argv.indexOf(f)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d
}

const APPLY = has('--apply')
const RESTORE = val('--restore', '')
const ROOT = resolve(val('--dir', '') || '.')
// 两个默认目标：工作区记忆库（正文）/ 星图库（自由文本的 note）
const TARGETS = val('--dir', '')
  ? [ROOT]
  : [join(ROOT, '.dsh-meow'), join(process.env.DSH_HOME || 'D:\\dsh-home', 'memory-nebula')]

const run = (bin, args) => {
  try {
    return { ok: true, out: execFileSync(bin, args, { encoding: 'utf8', windowsHide: true }) }
  } catch (err) {
    return { ok: false, out: `${err.stdout ?? ''}${err.stderr ?? ''}`.trim() || String(err.message) }
  }
}

const aclOf = (dir) => {
  const r = run('icacls', [dir])
  return r.ok ? r.out.trim() : `icacls 失败：${r.out}`
}

const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-')

// 回滚模式
if (RESTORE) {
  for (const dir of TARGETS) {
    if (!existsSync(dir)) { console.log(`跳过（不存在）：${dir}`); continue }
    const r = run('icacls', [dir, '/restore', RESTORE])
    console.log(`${r.ok ? 'OK  ' : 'FAIL'} 还原 ${dir} ← ${RESTORE}\n${r.out}`)
    if (!r.ok) process.exitCode = 1
  }
  process.exit()
}

let failed = 0
for (const dir of TARGETS) {
  console.log(`\n=== ${dir} ===`)
  if (!existsSync(dir)) { console.log('跳过（不存在）'); continue }
  console.log('当前 DACL：\n' + aclOf(dir))

  const cmd1 = [dir, '/grant:r', 'Administrator:(OI)(CI)F', 'SYSTEM:(OI)(CI)F', '/T']
  const cmd2 = [dir, '/inheritance:r']
  console.log(`将执行：icacls ${cmd1.map((a) => (/[\s()]/.test(a) ? `"${a}"` : a)).join(' ')}`)
  console.log(`      → icacls "${dir}" /inheritance:r`)
  if (!APPLY) { console.log('（dry-run，未改动；加 --apply 才动手）'); continue }

  // 1) ACL 备份（放树外）
  const bdir = 'D:\\备份\\acl'
  mkdirSync(bdir, { recursive: true })
  const bfile = join(bdir, `${dir.replace(/[\\/:]/g, '_')}-${stamp}.txt`)
  const save = run('icacls', [dir, '/save', bfile, '/T'])
  if (!save.ok) { console.log(`FAIL 备份 ACL 失败，终止：${save.out}`); failed++; continue }
  console.log(`ACL 备份：${bfile}`)

  // 2) 顺序敏感的两条
  const r1 = run('icacls', cmd1)
  if (!r1.ok) { console.log(`FAIL 步骤 1：${r1.out}`); failed++; continue }
  const r2 = run('icacls', cmd2)
  if (!r2.ok) {
    console.log(`FAIL 步骤 2：${r2.out}（正在用备份还原）`)
    console.log(run('icacls', [dir, '/restore', bfile]).out)
    failed++
    continue
  }

  // 3) 验收：DACL 只剩 Administrator / SYSTEM（以及 SYSTEM 的继承位），写入仍然可用
  const acl = aclOf(dir)
  console.log('硬化后 DACL：\n' + acl)
  // 账户名可能是 `Administrator`、`<机器名>\Administrator`（icacls 原样输出），都算自家人
  const stray = acl.split('\n').slice(1)
    .map((l) => l.trim())
    .filter((l) => l && /:\(/.test(l))
    .filter((l) => !/^(?:[^\\]*\\)?Administrator:(?:\(OI\)\(CI\))?\(F\)$/.test(l))
    .filter((l) => !/^NT AUTHORITY\\SYSTEM:(?:\(OI\)\(CI\))?\(F\)$/.test(l))
  const probeFile = join(dir, `_acl-write-test-${Date.now()}.tmp`)
  let writable = true
  try { writeFileSync(probeFile, 'ok'); rmSync(probeFile) } catch (err) { writable = false; console.log(`写入自检失败：${err.message}`) }
  if (stray.length) console.log(`\n仍有其它 ACE（${stray.length} 条，需人工确认）：\n  ` + stray.join('\n  '))
  console.log(`\n写入自检：${writable ? 'OK' : 'FAIL'}｜多余 ACE：${stray.length}`)
  if (!writable) {
    console.log('写入自检没过，自动还原 ACL')
    console.log(run('icacls', [dir, '/restore', bfile]).out)
    failed++
  }
}

console.log(failed === 0 ? '\nDONE（0 失败）' : `\n${failed} 处失败`)
process.exitCode = failed === 0 ? 0 : 1
