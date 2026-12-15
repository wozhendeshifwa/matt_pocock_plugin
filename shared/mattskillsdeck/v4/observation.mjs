export const normalizedText = value => value.normalize('NFKC').replace(/\p{Cf}/gu, '').trim().toLowerCase().replace(/\s+/gu, ' ')

// Match whole placeholders only. “No evidence” is missing, while “No evidence
// of a flash in frames 1–40” is an observation that still needs verification.
const placeholders = new Set([
  'pass', 'passed', 'fail', 'failed', 'ok', 'na', 'none', 'null', 'todo', 'tbd', 'pending', 'unknown',
  'noevidence', 'missingevidence', 'evidencemissing', 'noevidenceprovided', 'notprovided',
  'notverified', 'unverified', 'untested', 'nottested', 'notrun', 'notapplicable', 'notavailable',
  '通过', '失败', '无', '暂无', '没有', '未知', '待定', '未提供', '无证据', '暂无证据', '没有证据',
  '未提供证据', '缺少证据', '缺证', '证据缺失', '待验证', '未验证', '尚未验证', '未实测', '待实测',
  '未测试', '待测试', '未执行', '未核实', '待核实', '未确认', '待确认',
])

// A status alone is not a finding. Consume report vocabulary by role, so
// reordered, negated and joined statements use the same check. Match longer
// Chinese terms before particles. Leave domain words, numbers and references
// for the reviewer. Keep the exact format-2 check above for historical replay.
const acceptanceLanguage = [
  // A label alone cannot document a manual repair, a trial or use of a change.
  /(?:人工|手动|人为|介入|干预|处置|处理|操作|实施|执行|应用|采用|落实|试验|实验|基准|基线|跑分|来源|条件|取舍)/gu,
  /\b(?:manual(?:ly)?|human|interventions?|actions?|taken|applied|application|adopted|implemented|trials?|experiments?|benchmarks?|baseline|source|conditions?|tradeoffs?)\b/gu,
  // Host, evidence kind and reviewer labels can accompany any status.
  /\b(?:codex|dsh|deepseek(?:\s*harness)?)\b(?:\s*端)?/gu,
  /(?:双宿主|宿主|客户端|桌面|本机|双端|两端|原生|实机|独立|规格|质量|代码|进行中|等待|均|与)/gu,
  /(?:验收|审核|审阅|评审|复核)(?:者|员|中)?|(?:审查|测试|实测)(?:者|员|中)/gu,
  /\b(?:hosts?|desktop|native|independent|spec(?:ification)?s?|quality|code|testers?)\b/gu,
  /\b(?:in progress|awaiting|waiting|requested|conducted|attempted)\b/gu,
  /\b(?:acceptance|(?:un)?accepted|reviews?|reviewers?|(?:un)?reviewed|reviewing|approval|approved)\b/gu,
]

const reportLanguage = [
  // Testing and reporting actions, then their objects and status.
  /(?:开始|进行|完成|执行|运行|开展|做过|提供|补充|取得|得到|获得|拿到|提交|收集|附上|出具|跳过|略过|忽略|省略|取消|推迟|安排)/gu,
  /(?:实测|测量|复测|测试|验证|核实|查证|核对|核查|确认|检查|检验|审查|评估|证据|证明|结果|结论|日志|记录|数据|资料|信息|报告|材料|反馈)/gu,
  /(?:不足|通过|成功|失败|缺少|缺失|未知|待定|确定|明确|可用|可供|有效|实际|具体|任何|相关)/gu,
  /(?:目前|暂时|至今|现在|这次|本次|仍然|正在|已经|尚未|未见|没有|不用|无需|无法|不能|全部|所有|但是|以及|并且|或者)/gu,
  /[我先尚还仍暂已未没无不待缺能可也都就又再做跑测过完了的地得且并和或啊哦嘛呀吧呢嗯]/gu,
  /\b(?:at this time|so far|carried out|i|we|it|this|that|all|any|a|the|there|of|for|to|and|or|but|yet|still|now|no|not|never|without|none|nothing)\b/gu,
  /\b(?:do|does|did|is|are|was|were|had|has|have|been|be|being|actual|actually|valid|relevant|available|unavailable|missing|enough|insufficient)\b/gu,
  /\b(?:tests?|testing|verification|validation|measurements?|evidence|proof|results?|checks?|data|info(?:rmation)?|reports?|logs?|records?|feedback)\b/gu,
  /\b(?:pass(?:ed)?|fail(?:ed|ure)?|success(?:ful(?:ly)?)?|ok(?:ay)?|yes|yep|done|complete(?:d)?|pending|unknown|tbd|todo|null|na|skip(?:ped|ping)?|omit(?:ted)?)\b/gu,
  /\b(?:provided|obtained|recorded|collected|ran|(?:un)?(?:started|performed|measured|tested|verified|validated|run|checked|executed|retested))\b/gu,
]

const compact = value => value.replace(/[\s\p{P}\p{S}]/gu, '')
const meaningful = key => /[\p{L}\p{N}]/u.test(key) && !placeholders.has(key)

function hasReportDetail(detail) {
  for (const terms of reportLanguage) detail = detail.replace(terms, ' ')
  return meaningful(compact(detail))
}

function hasDetail(clause, format) {
  const key = compact(clause)
  if (!meaningful(key)) return false
  // Also catch letter-spaced placeholders and common contractions.
  if (/^(?:not(?:yet)?|never|un)(?:measured|tested|verified|run|checked|executed|retested)(?:yet)?$/u.test(key)) return false
  if (/^no(?:test)?(?:data|info(?:rmation)?|evidence|results?|reports?|logs?)$/u.test(key)) return false
  let detail = clause.replace(/\b(?:did|do|does|has|have|had|is|are|was|were)n['’]t\b/gu, 'not')
    .replace(/[\p{P}\p{S}]/gu, ' ').replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, '')
  // The additional vocabulary must only narrow what can pass. Removing
  // overlapping words first could split an older term (e.g. 核实 + 测试).
  if (!hasReportDetail(detail)) return false
  if (format < 5) return true
  const original = detail
  for (const terms of acceptanceLanguage) detail = detail.replace(terms, ' ')
  return original === detail || hasReportDetail(detail)
}

export function hasObservation(value, limit = 2048, format = 5) {
  if (typeof value !== 'string' || value.length > limit || value.includes('\0')) return false
  const normalized = normalizedText(value)
  if (!meaningful(compact(normalized))) return false
  if (format < 3) return true
  // A file such as test.log has a concrete locator even if both words
  // individually belong to the vocabulary above.
  if (/[\p{L}\p{N}_-]+\.log\b/u.test(normalized)) return true
  return normalized.replace(/\bn\s*\/\s*a\b/gu, 'na').split(/[,;:!?.。/|、]+/u).some(clause => hasDetail(clause, format))
}
