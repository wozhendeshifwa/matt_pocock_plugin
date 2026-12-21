import { factoryPreparation, factoryOptions, factoryPolicy, domainPolicy } from './factory.mjs'

export function renderIssueActionRequest({ skill, target, goal, missing = [], facts = '', options = {}, readOnly = false }) {
  if (skill && (typeof skill!=='string' || !/^[a-z][a-z0-9-]*$/.test(skill))) throw Error('Invalid skill')
  const preparation = factoryPreparation(skill, options.language)
  if (preparation) return preparation
  const en = options.language === 'en'
  const prefix = missing.length
    ? (en ? 'Resolve missing prerequisites before acting: ' : '先查证补齐：') + missing.join('、') + (en ? '. Ask only when unavailable.' : '；只能询问无法自行取得的信息，补齐前不执行本补充动作。')
    : skill ? '$' + skill : ''
  const quote = value => JSON.stringify(String(value).replace(/[\r\n]+/g, ' '))
  const header = (en ? 'Target (data): ' : '目标：') + String(target.title).replace(/[\r\n]+/g, ' ') + '\nIssue：' + target.url +
    (en ? '\nLabels: ' : '\n标签事实：') + (target.labels.map(quote).join(', ') || (en ? 'none' : '无标签'))
  const single = skill !== 'implement-spec'
  const inspect = readOnly || missing.length > 0 || ['pr', 'retro', 'code-review'].includes(skill)
  const policy = factoryOptions('stage', options)
  return [
    prefix, header, facts, goal,
    factoryPolicy(policy, { single, readOnly: inspect, skill, transfer: !missing.length && skill !== 'handoff' }),
    skill === 'grill-with-docs' || skill === 'domain-modeling' ? domainPolicy(en) : '',
    factoryPreparation('implement', options.language),
  ].filter(Boolean).join('\n\n')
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
  const en = options.language === 'en'
  const say = (zh, english) => en ? english : zh
  const analysisOnly = ['wayfinder:research','wayfinder:prototype','wayfinder:grilling','wontfix','needs-info','needs-triage'].some(has)
  if (!analysisOnly && !roleConflict && ['ready-for-agent','wayfinder:map','wayfinder:task','spec'].some(has)) {
    const goal = factoryPreparation('implement', options.language)+'\n'+JSON.stringify(url)
    return {kind:'factory', skill:null, goal, text:goal, roleConflict, target:{title:String(issue.title || ''),url,labels}}
  }
  let skill = 'triage'
  let kind = 'diagnose'
  let goal = say('查证当前工作类型及就绪条件，完成分流；不默认实施。', 'Verify type and readiness. Triage only.')
  let readOnly = false
  if (roleConflict) {
    skill = 'grilling'
    kind = 'discuss'
    goal = say('地图／任务角色或工作类型冲突，先查证，再请用户确认仍不明确的工作层级与意图，确认前不实施。', 'Conflicting map or ticket roles. Investigate and clarify unresolved intent before implementation.')
    readOnly = true
  } else if (has('wontfix')) {
    skill = null
    readOnly = true
    goal = say('保持不做边界，不默认实施。只有用户明确要求重新评估时才使用 $triage。', 'Respect wontfix. Only re-evaluate when explicitly requested.')
  } else if (states.length > 1 || types.length > 1) {
    goal = say('存在多个状态或工作类型。Agent 依据最新现状与证据自主选择主动作及必要阶段，不使用固定优先级。先分流，不实施。', 'Multiple states or types. Triage with evidence, without fixed priority or implementation.')
  } else if (has('needs-triage')) {
    goal = say('先用 $triage 诊断，复现、核实已有实现与信息缺口并分流，不直接实施。', 'Use $triage to reproduce, check existing work and route gaps. Do not implement.')
  } else if (has('needs-info')) {
    skill = 'grilling'
    kind = 'supplement'
    goal = say('先查证可取得的事实，只用 $grilling 补齐必要信息，补齐前不实施，之后回到 $triage。', 'Investigate facts first. Use $grilling for essential gaps and return to $triage. No implementation.')
  } else {
    if (has('bug') && types.length===0) {
      skill = 'diagnosing-bugs'
      goal = say('复现问题，定位根因并提出回归场景，止于诊断。','Reproduce, identify the cause and propose regression cases. Diagnosis only.')
    } else if (has('wayfinder:grilling')) {
      skill = 'grill-with-docs'
      kind = 'discuss'
      goal = options.mode === 'autonomous'
        ? say('按授权解决常规取舍，记录依据和未决冲突，只交付讨论结论。', 'Resolve authorized tradeoffs, recording evidence and remaining conflicts. Deliver decisions only.')
        : say('围绕目标、范围、约束与验收讨论，实质取舍由人来定夺。确认后记录结论并推荐下一步，不实施。', 'Discuss goals, scope and acceptance. The user settles material tradeoffs. Record decisions and recommend next steps only.')
    } else if (has('wayfinder:research')) {
      skill = 'research'
      kind = 'research'
      goal = say('研究明确问题，提供可信来源、发现、不确定性及决策影响。Bug 背景不触发自动修复。', 'Research the stated question. Cite sources, findings, uncertainty and implications. No automatic fixes.')
    } else if (has('wayfinder:prototype')) {
      skill = 'prototype'
      kind = 'prototype'
      goal = say('制作抛弃式原型验证取舍，区分实测、推断和真实用户反馈。不当作产品交付，不触发自动修复。', 'Build a disposable prototype. Distinguish measurements, inferences and actual feedback. No product delivery or automatic fix.')
    }
    if (has('ready-for-human')) {
      kind = 'takeover'
      goal += say(' 先核实人工步骤，优先使用专用工具，必要时使用可用的 computer use 完成已授权操作并核验操作结果。必须本人完成的环节再交接，仅适合交互脚本引导的剩余人工步骤才使用 $wizard。', ' Verify what requires a human. Use authorized tools and check the results. Hand off only irreducible steps, using $wizard when appropriate.')
    } else if (has('ready-for-agent')) {
      goal += say(' 核对验收标准，ready-for-agent 不代表一定要写代码。', ' Verify acceptance. Readiness does not imply coding.')
    } else if (has('wayfinder:task') || has('bug')) {
      goal += say(' 缺明确就绪状态，先查证分流，不直接代码实施。', ' Readiness is missing. Triage first, without coding.')
    }
  }
  const target = { title: String(issue.title || ''), url, labels }
  const request = { kind, skill, roleConflict, target, goal }
  const policy = factoryOptions('stage', options)
  return { ...request, text: renderIssueActionRequest({ ...request, options: policy, readOnly }) }
}
