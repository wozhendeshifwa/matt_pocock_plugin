// Pure board projection. Hosts supply issue facts and the result of their
// dependency read; an unavailable read must never make a ticket executable.
export function classifyBoardIssue(issue, dependencies) {
  if (issue.state !== 'open') return { ...issue, recommendation: '已完成', executable: false }
  if (!dependencies?.known || !Array.isArray(dependencies.blockedBy)) {
    return { ...issue, dependencies, recommendation: '依赖未核实', executable: false }
  }
  if (dependencies.blockedBy.some(item => item.state !== 'closed')) {
    return { ...issue, dependencies, recommendation: '等待依赖', executable: false }
  }
  const labels = issue.labels ?? []
  for (const [label, recommendation] of [
    ['wontfix', '不处理'],
    ['needs-info', '等待补充信息'],
    ['ready-for-human', '需要真人处理'],
    ['needs-triage', '先分流'],
  ]) {
    if (labels.includes(label)) return { ...issue, dependencies, recommendation, executable: false }
  }
  if (!labels.includes('ready-for-agent')) {
    return { ...issue, dependencies, recommendation: '核对可执行状态', executable: false }
  }
  if (!Array.isArray(issue.assignees)) {
    return { ...issue, dependencies, recommendation: '认领状态未核实', executable: false }
  }
  return { ...issue, dependencies, recommendation: issue.assignees.length ? '继续执行' : '可认领执行', executable: true }
}

export function boardFrontier(issues) {
  return issues.filter(issue => issue.executable).map(issue => issue.number)
}
