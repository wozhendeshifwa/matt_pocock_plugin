import { ISSUE_ACTION_COMMON } from './prompts.mjs'
import { mapExecutionRequest } from './map-execution-prompt.mjs'

export function renderIssueActionRequest({ skill, target, goal, missing = [], facts = '' }) {
  if (skill === 'wayfinder' && !missing.length) return goal
  const prefix = missing.length ? '先查证补齐：' + missing.join('、') + '；只能询问无法自行取得的信息，补齐前不执行本补充动作。' : skill ? '$' + skill : ''
  const header = '目标：' + target.title + '\nIssue：' + target.url + '\n标签事实：' + (target.labels.join('、') || '无标签')
  return (prefix ? prefix + '\n\n' : '') + header + (facts ? '\n' + facts : '') + '\n\n' + goal + '\n\n' + ISSUE_ACTION_COMMON
}

export function issueActionRequest(issue, url, options = {}) {
  // Snapshot rows use arrays; native issueDetail preserves GitHub's connection.
  const sourceLabels = issue.labels == null ? [] : Array.isArray(issue.labels) ? issue.labels : issue.labels.nodes
  if (!Array.isArray(sourceLabels)) throw new Error('无法读取最新标签，请刷新后重试')
  const labels = sourceLabels.map(label => typeof label === 'string' ? label : label?.name).filter(Boolean)
  const has = label => labels.includes(label)
  const states = labels.filter(label => ['needs-triage', 'needs-info', 'ready-for-human', 'ready-for-agent', 'wontfix'].includes(label))
  const types = labels.filter(label => ['wayfinder:map', 'wayfinder:task', 'wayfinder:grilling', 'wayfinder:research', 'wayfinder:prototype'].includes(label))
  const roleConflict = has('wayfinder:map') && types.length > 1 || has('wayfinder:task') && types.some(type => ['wayfinder:grilling', 'wayfinder:research', 'wayfinder:prototype'].includes(type))
  const codePreparation = '代码工作（含小改动）统一 $implement-spec，缺规格先 $to-spec，缺实施票先 $to-tickets，只补缺项并复用有效产物；执行单位是明确规格及关联票图，采用集成分支、独立 worktree 子代理、依赖调度和最终审查。'
  let skill = 'triage'
  let kind = 'diagnose'
  let goal = '查证当前工作类型及就绪条件，完成分流；不默认实施。'
  if (roleConflict) {
    skill = 'grilling'
    kind = 'discuss'
    goal = '地图／任务角色或工作类型冲突，先查证，再请用户确认工作层级与实质意图；确认前不实施。'
  } else if (states.length > 1 || types.length > 1) {
    goal = '存在多个状态或具体工作类型。Agent 依据最新现状与证据自主选择主动作及必要阶段并记录依据，不使用固定优先级，不要求用户逐个选标签；实质需求缺口仍先查证，再用 $grilling 澄清。未明确就绪前不实施。'
  } else if (has('wontfix')) {
    skill = null
    goal = '保持不做边界，不默认实施；只有用户明确要求重新评估时才使用 $triage。'
  } else if (has('needs-triage')) {
    goal = '先用 $triage 诊断：复现、核实已有实现与信息缺口并分流，不直接实施。'
  } else if (has('needs-info')) {
    skill = 'grilling'
    kind = 'supplement'
    goal = '先用工具查证可取得的事实，只用 $grilling 询问无法自行取得的信息；补齐前不实施，补齐后回到 $triage。'
  } else {
    if (has('wayfinder:grilling')) {
      skill = 'grill-with-docs'
      kind = 'discuss'
      goal = '围绕目标、范围、约束、取舍与验收讨论；人来定夺，确认后写正文，对齐后提醒 $to-spec；bug 背景不触发自动修复。'
    } else if (has('wayfinder:research')) {
      skill = 'research'
      kind = 'research'
      goal = '围绕明确问题开展研究，提供可信来源、发现、不确定性及决策影响；bug 背景不触发自动修复。'
    } else if (has('wayfinder:prototype')) {
      skill = 'prototype'
      kind = 'prototype'
      goal = '围绕明确设计问题制作抛弃式原型，以用户反馈确认取舍；不当作产品交付，bug 背景不触发自动修复。'
    } else if (has('wayfinder:map')) {
      skill = 'wayfinder'
      kind = 'execute'
      goal = mapExecutionRequest(url, options.mode)
    } else if (has('bug')) {
      skill = 'diagnosing-bugs'
      kind = 'fix'
      goal = '先复现并定位根因，记录证据。仅状态允许且规格及实施票齐备后，才用 $implement-spec 修复。' + codePreparation
    } else if (has('wayfinder:task')) {
      skill = 'triage'
      kind = 'execute'
      goal = '先查证这是代码还是非代码任务，不凭 task 标签猜测。' + codePreparation + '非代码任务使用匹配专项技能，否则明确任务说明；类型不明先 $triage。'
    }
    if (has('ready-for-human')) {
      kind = 'takeover'
      goal += ' 按工作类型选择方法，先查证需要人工处理的具体原因和验证点。优先使用专用工具，必要时使用可用的 computer use 完成已授权的界面操作，并核验操作结果。遇到必须由用户提供的信息、亲自完成的步骤或当次确认要求时，再交接给用户；仅适合交互脚本引导的剩余人工步骤才使用 $wizard。'
    } else if (has('ready-for-agent')) {
      goal += ' 核对前置条件、执行范围及验收标准；ready-for-agent 不等于必须写代码。'
    } else if (has('wayfinder:task') || has('bug')) {
      goal += ' 缺明确就绪状态，先查证分流，不直接代码实施。'
    }
  }
  const request = { kind, skill, roleConflict, target: { title: String(issue.title || ''), url, labels }, goal }
  return { ...request, text: renderIssueActionRequest(request) }
}
