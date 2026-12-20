import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const { cut, clip } = await import(pathToFileURL(join(root, 'vendor/dsh-memory-nebula/lib/host/text.js')).href)

let passed = 0
let failed = 0
function check(label, ok, detail) {
  if (ok) {
    passed += 1
    console.log(`PASS  ${label}${detail ? ` (${detail})` : ''}`)
  } else {
    failed += 1
    console.log(`FAIL  ${label}${detail ? ` (${detail})` : ''}`)
  }
}
const same = (label, actual, expected) => check(label, actual === expected, `期望 ${JSON.stringify(expected)} 实得 ${JSON.stringify(actual)}`)

// [local-patch 2026-12-20 P676] 截断点落在完整字素簇之后时保住整个簇；落在簇中才退到上一簇边界。
same('P676a 正对照：普通代理对完整放下时保留，放不下才整枚退让', cut('前😀尾', 3) === '前😀' && cut('前😀尾', 2) === '前' ? '前😀' : `${JSON.stringify(cut('前😀尾', 3))}/${JSON.stringify(cut('前😀尾', 2))}`, '前😀')
same('P676b 带肤色修饰符的 emoji 正好放下时不被误退', cut('前👍🏽尾', 5), '前👍🏽')
same('P676c 带变体选择符 16 的 emoji 正好放下时不被误退', cut('前❤️尾', 3), '前❤️')
same('P676d 国旗是两枚区域指示符组成的字素簇：放不下整面就整面退让，完整放下时不留下半面', cut('前🇨🇳尾', 3) === '前' && cut('前🇨🇳尾', 5) === '前🇨🇳' && cut('🇨🇳🇺🇸尾', 5) === '🇨🇳' ? '前🇨🇳' : `${JSON.stringify(cut('前🇨🇳尾', 3))}/${JSON.stringify(cut('前🇨🇳尾', 5))}/${JSON.stringify(cut('🇨🇳🇺🇸尾', 5))}`, '前🇨🇳')
same('P676e 组合附加符不脱离基字母：剩余一位放不下时保住上一完整字素簇', cut('cafe\u0301尾', 4) === 'caf' && cut('cafe\u0301尾', 5) === 'cafe\u0301' ? 'caf' : `${JSON.stringify(cut('cafe\u0301尾', 4))}/${JSON.stringify(cut('cafe\u0301尾', 5))}`, 'caf')
same('P676f clip 在宽度内为省略号留位时仍保留正好放下的完整 emoji', clip('前👍🏽尾巴', 6), '前👍🏽…')

console.log(`\n${passed} passed, ${failed} failed`)
if (failed > 0) process.exit(1)
