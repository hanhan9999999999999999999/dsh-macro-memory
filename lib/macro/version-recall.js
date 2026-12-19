import { releaseVersions } from './projectprofile.js'
import { splitProjectNames } from './projects.js'
import { resolveProjectName } from './project-registry.js'

const VERSION_RE = /(?<![0-9A-Za-z])v?(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![0-9A-Za-z.])/gi
const BARE_VERSION = /^v?(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/i
const WITH_PROJECT = 'fact,lesson,topic,rules,user,project'

const EXPLICIT_HISTORY = /(?:有什么|有何)(?:变化|更新|改动|不同|新增|修复)|(?:更新|变更|改动|新增|修复)(?:了)?(?:什么|哪些|啥)|(?:哪些|什么)(?:变化|更新|改动|新增|修复|新功能|特性)|(?:发布|发版|上线)(?:记录|说明|历史|了吗|过吗|了什么|了哪些)|(?:什么时候|何时)发布|正式发布|已发布|版本线|版本史|版本历史|版本说明|上一版|changelog|release notes|released|what(?:'s| was| is| are)? (?:new|changed)|what changed|what (?:features|fixes)|changes in|release history|version history/i
const VERSION_WORD = /版本|版号|这一版|这一个版|这版|(?:正式|稳定|发行|对外|公开|发布)版(?:本)?|迭代记录|发版记录|\bversions?\b|\breleases?\b|\bchangelog\b/i
const HISTORY_INTENT = /版本(?:历史|记录|线|演进|沿革|史)|(?:哪些|什么|哪个|几个).{0,8}版本|什么(?:时候)?发布|(?:最新|当前|现在)(?:的)?版本|(?:最近|近期|之前|曾经|先后|都|已经).{0,10}(?:发布|发版|发过|发布过|升级|更新|迭代|推出)|(?:发布|发版|发过|更新|迭代).{0,10}(?:哪些|什么|啥|几个|几次|历史|记录)|(?:上一版|上一版本|前版|这一版|这版).{0,24}(?:比|修了|改了|更新|变化|变更|差异|不同|新增|删除|调整)|(?:和|跟|与).{0,12}(?:上一版|上一版本|前版|另外一版).{0,12}(?:比|比较|区别|差异|不同)|(?:修了|改了|更新了|新增了|变更了)(?:什么|哪些|啥)|\b(?:version history|release history|released|releases|what changed|what(?:'s| is)? new|changes|recently|lately|previous)\b/i
const CURRENT_RELEASE = /(?:(?:现在|目前|当前|如今|眼下)(?:的)?(?:最新(?:的)?)?|最新(?:的)?|现行(?:的)?)(?:对外|公开|正式|官方|发行|稳定|生产)*(?:的)?版(?:本)?|(?:(?:现在|目前|当前|如今|眼下)(?:的)?(?:最新(?:的)?)?|最新(?:的)?)(?:对外|公开|正式|官方|发行|稳定|生产)+(?:的)?发布(?:版)?|(?:最新|当前|目前|现在)(?:的)?(?:发布|发版)(?:的)?(?:是|为|到|到哪|什么|哪个|哪一个|多少)|\b(?:what(?:'s| is| are)?|which)\b.{0,36}\b(?:latest|current|newest|official|stable|production)\b.{0,24}\b(?:release|version)\b|\b(?:latest|current|newest|most recent)\s+(?:official\s+|stable\s+|production\s+|public\s+)?(?:release|version)\b/i
const TECHNICAL_ATTRIBUTE = /依赖|要求|兼容|安装包|安装位置|下载|配置|环境|端口|占用|性能|体积|大小|用法|怎么用|如何使用|如何安装|怎么安装|如何升级|怎么升级|已知问题|漏洞|报错|故障|\b(?:depend(?:s|ency|encies)?|require(?:s|d|ment|ments)?|install(?:ation|er)?|compatib(?:le|ility)|environment|config(?:uration)?|size|download|how to (?:install|use|configure|upgrade)|known issues?|bugs?|errors?)\b/i

const VERSION_EVOLUTION = /版本.{0,12}(?:历史|演进|沿革|变迁|变化|更迭|演变|发展|迭代|轨迹|脉络|历程)|(?:历史|演进|沿革|变迁|变化|更迭|演变|发展|历程|轨迹|脉络).{0,6}版本/i
const RELEASE_PROCESS = /升级|更新|迭代|改版|发版|发布|版本|\b(?:upgrad\w*|updat\w*|iterat\w*|releas\w*|versions?)\b/i
const TRAJECTORY = /历代|历次|历年|一路|一直以来|长期以来|多年来|这些年来|这些年|多年|从早(?:期|先)?|从最初|从第一个?版|从头|从开始|从一开始|起初|最初|至今|到(?:现在|如今|今天)|到目前为止|各个阶段|各阶段|每个阶段|每次(?:升级|更新|发布|发版|迭代)|每(?:个|一)?版本|各个?版本|所有版本|全部版本|先后|successive|over time|over the years|through the years|throughout|since the (?:first|beginning)|from the (?:first|earliest|beginning)|across (?:all )?(?:the )?(?:versions|releases)|each (?:version|release)|every (?:version|release)/i
const CHANGE_READOUT = /(?:加|增加|新增|加入|引入|带来|添加|补充|改进|改善|优化|调整|增强|提升|完善|改|改动|修改|改过|修复|修|更新|升级|迭代|发布|发版|推出|上线)(?:了|过)?(?:些)?(?:什么|哪些|啥|何种(?:能力|功能|改进|变化|特性)?)|(?:什么|哪些|啥|何种)(?:重要|主要|实际|关键)?(?:的)?(?:变化|更新|改动|新增|改进|改善|优化|增强|提升|功能|特性|能力|新功能|新特性|新能力|东西|亮点|不同|区别|差异)|变化|更迭|变迁|演进|演变|发展|沿革|脉络|轨迹|历程|主线|(?:演进|发展|升级|迭代|变化|更新)(?:得)?(?:如何|怎么样|怎样)|(?:都|先后|一共|总共|累计|累积|逐步|逐渐).{0,8}(?:干|做|改|加|新增|更新|升级|发布|发版|推|变)(?:了|过)?(?:什么|哪些|啥)|\b(?:what|which)\b.{0,36}\b(?:add|adds|added|ship|shipped|introduce|introduced|change|changes|changed|update|updates|updated|fix|fixes|fixed|improve|improves|improved|improvements?|optimize|optimizes|optimized|enhance|enhances|enhanced|resolve|resolves|resolved|adjust|adjusts|adjusted|refine|refines|refined)\b|\bhow\b.{0,36}\b(?:evolv|chang|grow|develop|progress)(?:e|ed|es|ing|n|th)?\b|\b(?:evolution|history|trajectory|roadmap|timeline)\b/i

function asksVersionEvolution(text) {
  if (VERSION_EVOLUTION.test(text)) return true
  return RELEASE_PROCESS.test(text) && TRAJECTORY.test(text) && CHANGE_READOUT.test(text)
}

const RELEASE_TERMS = '发布 版本 发版 里程碑 release changelog'
const HISTORY_TERMS = '发布 版本 发版 里程碑 版本线 变更 更新 release changelog version history milestone'
const CURRENT_TERMS = '最新 当前 正式发布 版本 发版 里程碑 release'

function versionOf(m) {
  return `${Number(m[1])}.${Number(m[2])}.${Number(m[3])}`
}

export function planVersionRecall(query) {
  if (typeof query !== 'string') return null
  const text = query.trim()
  if (text === '') return null
  const versions = [...text.matchAll(VERSION_RE)].map(versionOf).filter((one, i, all) => all.indexOf(one) === i)
  if (versions.length > 0) {
    const bare = BARE_VERSION.exec(text)
    if (bare !== null) return { kind: 'version', versions, query: versionOf(bare) }
    if (!EXPLICIT_HISTORY.test(text) && !CHANGE_READOUT.test(text)) return null
    return { kind: 'release', versions, query: `${versions.join(' ')} ${RELEASE_TERMS}` }
  }
  if (TECHNICAL_ATTRIBUTE.test(text)) return null
  if (asksVersionEvolution(text) || (VERSION_WORD.test(text) && HISTORY_INTENT.test(text))) {
    return { kind: 'history', versions: [], query: HISTORY_TERMS }
  }
  if (CURRENT_RELEASE.test(text)) {
    return { kind: 'current', versions: [], query: CURRENT_TERMS }
  }
  return null
}

export function versionAllowsExpand(plan, args) {
  if (plan === null) return true
  return args !== null && typeof args === 'object' && args.expand !== undefined && args.expand !== null
}

export function versionSearchArgs(args) {
  if (args === null || typeof args !== 'object' || typeof args.query !== 'string') return args
  if (typeof args.docScope === 'string' && args.docScope.trim() !== '') return args
  if (typeof args.level === 'string' && args.level.trim() !== '') return args
  const plan = planVersionRecall(args.query)
  if (plan === null) return args
  const next = { ...args, query: plan.query, level: WITH_PROJECT }
  if (plan.kind === 'history' || plan.kind === 'current') {
    if (next.band_keep === undefined || next.band_keep === null) next.band_keep = false
    if (next.min_rel === undefined || next.min_rel === null) next.min_rel = 0
  }
  return next
}

export function combineVersionHits(primary, supplemental) {
  const merged = Array.isArray(primary) ? [...primary] : []
  if (!Array.isArray(supplemental)) return merged
  const seen = new Set(merged.map((hit) => String(hit?.id ?? hit?.row?.id ?? '')).filter((id) => id !== ''))
  for (const hit of supplemental) {
    const id = String(hit?.id ?? hit?.row?.id ?? '')
    if (id !== '' && seen.has(id)) continue
    if (id !== '') seen.add(id)
    merged.push(hit)
  }
  return merged
}

// 代词省略仍按记录归属判断；明确写出主语时，登记别名与规范名是同一 owner，别家项目不是。
export function versionEvidence(row, { registry = null, knownProjects = [] } = {}) {
  const resolve = (name) => resolveProjectName(name, registry) || name
  const ownKeys = new Set(splitProjectNames(row?.project).map((name) => resolve(name).normalize('NFKC').trim().toLowerCase().replace(/[\s_.@/\\-]+/g, '')).filter(Boolean))
  const ownerAliases = [...ownKeys]
  if (registry !== null && registry !== undefined) {
    for (const [key, entry] of Object.entries(registry.aliases ?? {})) {
      for (const name of [key, entry?.from, entry?.canonical]) {
        if (typeof name !== 'string' || name.trim() === '') continue
        if (!ownKeys.has(resolve(name).normalize('NFKC').trim().toLowerCase().replace(/[\s_.@/\\-]+/g, ''))) continue
        if (!ownerAliases.includes(name)) ownerAliases.push(name)
      }
    }
  }
  return releaseVersions(row, { knownProjects, ownerAliases })
}

export function orderVersionHits(hits, plan, { recency = false, registry = null, knownProjects = [] } = {}) {
  if (plan === null || !Array.isArray(hits) || hits.length < 2) return hits
  const requested = new Set(plan.versions)
  const releases = []
  const others = []
  hits.forEach((hit, index) => {
    const versions = hit?.level === 'project' ? versionEvidence(hit, { registry, knownProjects }) : []
    if (versions.length === 0) others.push({ hit, index })
    else releases.push({ hit, index, versions })
  })
  if (releases.length === 0) return hits
  const wanted = (one) => one.versions.some((version) => requested.has(version))
  releases.sort((a, b) => {
    if (recency) return (Number(b.hit?.updated_at) || 0) - (Number(a.hit?.updated_at) || 0) || a.index - b.index
    const priority = Number(wanted(b)) - Number(wanted(a))
    if (priority !== 0) return priority
    const av = a.versions.map((v) => v.split('.').map(Number))
    const bv = b.versions.map((v) => v.split('.').map(Number))
    for (let i = 0; i < Math.max(av.length, bv.length); i += 1) {
      for (let j = 0; j < 3; j += 1) {
        const d = (bv[i]?.[j] ?? -1) - (av[i]?.[j] ?? -1)
        if (d !== 0) return d
      }
    }
    return a.index - b.index
  })
  return [...releases.map((one) => one.hit), ...others.map((one) => one.hit)]
}
