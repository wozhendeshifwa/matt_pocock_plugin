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

// A report must say something beyond the act or status of reporting. Consume
// the vocabulary of a missing report, including combined clauses. Preserve any
// specific finding ("无闪现"), number or reference ("test.log") for inspection.
// Keep the earlier exact checks above for replay at the format-2 boundary.
const reportLanguage = [
  /(?:目前|暂时|至今|仍然|正在|尚|还|仍|暂|已|未见|未|没有|无|待|缺少|缺失|缺|可用|实际|有效|任何|能|可供|可|的|且|并|和|或)/gu,
  /(?:进行|完成|做过|提供|补充|取得|获得|提交|收集|附上|过|实测|测量|复测|测试|验证|执行|运行|核实|查证|核对|确认|检验|测|证据|证明|结果|日志|记录|不足|通过|失败|未知)/gu,
  /\b(?:no|not|yet|never|still|at this time|there|any|actual|the|of|for|is|are|was|were|has|have|been|and|or|none|missing|available|unavailable|valid|pending|unknown|provided|obtained|recorded|collected)\b/gu,
  /\b(?:tests?|testing|verification|measurement|evidence|proof|results?|checks?|pass(?:ed)?|fail(?:ed)?|ok|tbd|todo|null|(?:un)?(?:measured|tested|verified|run|checked|executed|retested))\b/gu,
]

const compact = value => value.replace(/[\s\p{P}\p{S}]/gu, '')
const meaningful = key => /[\p{L}\p{N}]/u.test(key) && !placeholders.has(key)

function hasDetail(clause) {
  const key = compact(clause)
  if (!meaningful(key)) return false
  // Preserve the existing guard against letter-spaced “not yet tested”.
  if (/^(?:not(?:yet)?|never|un)(?:measured|tested|verified|run|checked|executed|retested)(?:yet)?$/u.test(key)) return false
  let detail = clause.replace(/[\p{P}\p{S}]/gu, ' ').replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, '')
  for (const terms of reportLanguage) detail = detail.replace(terms, ' ')
  return meaningful(compact(detail))
}

export function hasObservation(value, limit = 2048, format = 3) {
  if (typeof value !== 'string' || value.length > limit || value.includes('\0')) return false
  const normalized = normalizedText(value)
  if (!meaningful(compact(normalized))) return false
  if (format < 3) return true
  return normalized.replace(/\bn\s*\/\s*a\b/gu, 'na').split(/[,;:!?.。/|、]+/u).some(hasDetail)
}
