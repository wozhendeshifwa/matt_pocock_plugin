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

const noMeasurement = /^(?:(?:目前|暂时|暂|尚|还|仍|至今)?(?:未|待|没有)(?:进行|完成|做过)?(?:测|实测|测量|复测|测试|验证|执行|运行|核实|确认|检验)(?:过)?|(?:not(?:yet)?|never|un)(?:measured|tested|verified|run|checked|executed|retested)(?:yet)?)$/u

export function hasObservation(value, limit = 2048, format = 3) {
  if (typeof value !== 'string' || value.length > limit || value.includes('\0')) return false
  const key = normalizedText(value).replace(/[\s\p{P}\p{S}]/gu, '')
  return /[\p{L}\p{N}]/u.test(key) && !placeholders.has(key) && (format < 3 || !noMeasurement.test(key))
}
