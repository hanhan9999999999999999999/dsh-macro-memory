import { TEXT_OUT } from '../shared.js'
import { cardTitle } from '../panel.js'
import { readPending } from '../links.js'
import { workspaceOfExec } from '../dreamledger.js'
import { injectBudgetDreamReport } from '../injectbudget.js'
import { applyProjectRepair, projectRepairPlan } from '../project-registry.js'
import { SNAPSHOT_KEEP, takeSnapshot } from '../snapshot.js'
import { runFixDebt } from './link.js'

/**
 * [0.51.11 · W7 / F18] dream 收尾的自动死链二次 pass。
 *
 * 为什么默认关：修队列会改用户的连线，dream 本身已经会写库；两件写操作叠在一起，
 * 出问题时必须能一眼退回「只整理、不修图」。只有配置明确写 `on` 才跑，写别的值
 * 一律当关——与 salienceHint / topicPages 同一条保守规则。
 */
function relinkEnabled(config) {
  return String(config?.relinkPass ?? '').trim().toLowerCase() === 'on'
}

/** 项目名归一默认开：只并「可证明同一项目」的变体；显式写 off 才跳过。 */
function projectRepairEnabled(config) {
  return String(config?.projectRepair ?? 'on').trim().toLowerCase() !== 'off'
}

/**
 * dream 收尾的项目名审计：把「没有自动并」的候选也说给模型听。
 * 只报告，不改库；真正落别名仍要人/模型显式调 memory_admin。
 */
function projectAuditText(plan) {
  const near = Array.isArray(plan?.near) ? plan.near : []
  const paths = Array.isArray(plan?.pathNames) ? plan.pathNames : []
  const lines = []
  if (near.length > 0) {
    const shown = near.slice(0, 6).map((one) => `「${one.from}」→「${one.to}」`).join('；')
    lines.push(`语义近名（只是候选，不自动并）：${shown}${near.length > 6 ? `；另有 ${near.length - 6} 组` : ''}`)
  }
  if (paths.length > 0) {
    const shown = paths.slice(0, 6).map((one) => `「${one.from}」→「${one.to}」`).join('；')
    lines.push(`路径形项目名（像路径，不像项目名）：${shown}${paths.length > 6 ? `；另有 ${paths.length - 6} 组` : ''}`)
  }
  if (lines.length === 0) return ''
  return `${lines.join('\n')}\n确认后用 memory_admin({action:"projects", aliases:[{from:"旧名",to:"目标名"}], apply:true})；近名不会自动并。`
}

export function createDream({ flow, config, meowDir = () => '.dsh-meow' }) {
  return {
    name: 'memory_dream',
    description: '触发一次本窗口的记忆整理（dream）：把本窗口建立/提取过的记忆逐轮封存成跨会话记忆。',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: TEXT_OUT,
    async execute(_args, exec) {
      const r = await flow.call('memory_dream', {}, exec)
      const said = String(r.text ?? '').trim()
      // [macro-fusion 0.2.48] 上游一个字都不给时这里不能沉默：空串会被读成「整理过了，没什么可说」，
      // 而真实是「这次没算成」。同一句缺陷在子插件里修过一次，融合层这层也要自己守。
      if (said.length === 0) {
        return '整理任务这次没有任何回执（既没说启动了，也没说为什么没启动）——这不是「没有需要整理的记忆」，重试一次或看看宿主日志。'
      }
      // [macro-fusion 0.57.1] 梦境是唯一一个「整理完顺手看水位」的固定时机：
      // 预算文件存在才追加；没有文件/没快照时 injectBudgetDreamReport 返回空串，旧回执不变。
      const rawDir = typeof meowDir === 'function' ? meowDir() : meowDir
      const dir = typeof rawDir === 'string' && rawDir.length > 0 ? rawDir : '.dsh-meow'
      const workspace = workspaceOfExec(exec)
      const water = injectBudgetDreamReport({ workspace, dir })
      let withWater = water.length > 0 ? `${said}\n\n${water}` : said
      // 没有工作区就没有项目名可归一：不追加「没改完」，免得把 dream 原文污染成错误。
      if (projectRepairEnabled(config) && workspace !== '') {
        try {
          const plan = projectRepairPlan({
            workspace: workspaceOfExec(exec),
            dir,
            hidden: exec?.visibility?.hidden ?? null,
          })
          if (
            plan.rows.length > 0 ||
            plan.aliasesDirty ||
            plan.invalid === true ||
            plan.dbError !== '' ||
            plan.near.length > 0 ||
            plan.pathNames.length > 0
          ) {
            let snapNote = ''
            if (plan.rows.length > 0) {
              // 同 admin：gap 来的 fresh 不是「现在这份」，dream 批量改 project 前补存一份真的。
              let snap = takeSnapshot({ workspace: workspaceOfExec(exec), dir, keep: SNAPSHOT_KEEP })
              if (snap.status === 'fresh' && snap.skipped === 'gap') snap = takeSnapshot({ workspace: workspaceOfExec(exec), dir, keep: SNAPSHOT_KEEP, force: true })
              if (snap.status !== 'taken' && !(snap.status === 'fresh' && snap.skipped === 'unchanged')) {
                snapNote = snap.status === 'no-db' ? '没有库' : snap.error ?? '快照没存成'
              }
            }
            if (snapNote !== '') {
              withWater = `${withWater}\n\n— 项目名归一 —\n这次没改：先存库快照失败（${snapNote}）。`
            } else {
              const result = applyProjectRepair(plan)
              if (result.error) {
                withWater = `${withWater}\n\n— 项目名归一 —\n这次没改完：${result.error}`
              } else if (result.applied > 0 || plan.aliasesDirty) {
                withWater = `${withWater}\n\n— 项目名归一 —\n已改 ${result.applied} 条记忆的 project（正文与 updated_at 没动）。`
              }
            }
            const audit = projectAuditText(plan)
            if (audit !== '') {
              withWater = `${withWater}\n\n— 项目名审计 —\n${audit}`
            }
          }
        } catch (err) {
          withWater = `${withWater}\n\n— 项目名归一 —\n这次没跑成：${String(err?.message ?? err)}；不影响上面的整理回执。`
        }
      }
      if (!relinkEnabled(config)) return withWater
      try {
        // 读队列也放进 try：坏行能跳过，但 JSON `null` 这类能解析成非对象的行会让
        // valid() 取属性时抛错；附加 pass 的任何失败都不许吞掉 dream 主回执。
        if (readPending().length === 0) return withWater
        const repaired = await runFixDebt(flow, exec)
        return `${withWater}\n\n— 死链二次 pass —\n${repaired}`
      } catch (err) {
        const why = String(err?.message ?? err)
        return `${withWater}\n\n— 死链二次 pass —\n这次没跑成：${why}；队列原样留着，下次再试。`
      }
    },
    presentCall() {
      return { card: 'generic', title: cardTitle('整理本窗口记忆', ''), kind: 'write' }
    },
  }
}
