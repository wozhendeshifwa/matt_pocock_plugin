import { refreshObservation } from './native-observation.mjs'
import { createHash } from 'node:crypto'
import { hasObservation, normalizedText } from './observation.mjs'

// Resolve the trusted reporter's own release, never modules from the target project.
export async function expectedHosts() {
  try {
    const { factoryBuildId } = await import('../../../prototypes/upstream-port/build-factory.mjs')
    const build = await factoryBuildId()
    return Object.fromEntries(['codex','dsh'].map(host => [host, { source: host + ':factory-panel', build }]))
  } catch {
    return {}
  }
}

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const identity = actor => typeof actor === 'string' && normalizedText(actor).replace(/\s+/gu, '')
const review = kind => kind === 'spec' || kind === 'quality'

function independent(item, kind, actor) {
  const who = identity(actor)
  const peers = item.evidence.filter(e => e.result === 'pass' && e.kind !== kind)
  if (!who || peers.some(e => identity(e.actor) === who && (review(e.kind) || review(kind)))) return false
  if (!review(kind)) return true
  return peers.some(e => e.kind === 'test') &&
    ![...item.contributors, ...item.trialActors ?? []].some(person => identity(person) === who)
}

function nativeGap(check, row, task) {
  const { host, inputs } = check
  if (row.loaded?.projectId !== task.projectId || row.loaded?.map !== task.map || row.loaded?.head !== task.head ||
      row.host !== host || row.loaded?.source !== host + ':factory-panel' ||
      !/^[a-f0-9]{12}$/.test(row.loaded.build)) return '缺少当前端已加载的工厂面板标识'
  const prefix = '/host:' + host + ':'
  const resources = Object.entries(inputs ?? {}).filter(([key]) => key.includes(prefix))
  if (['source','build'].some(name => !resources.some(([key]) => key.endsWith(prefix + name)))) {
    return '缺少同源构建依据'
  }
  for (const [key, hash] of resources) {
    const observed = row.loaded[key.slice(key.indexOf(prefix) + prefix.length)]
    if (typeof observed !== 'string' || digest(observed) !== hash) return '实际加载资源与本次构建不符'
  }
  if (row.sent !== false || row.draftPreserved !== true) return '未确认保留草稿且未发送'
}

// Only the active executor reports an observation. The panel and read-only
// preview cannot submit evidence. The coordinator owns persistence and retries.
export async function executeNative(request, { snapshot, command }) {
  const { id, projectId, map, head, criterion, check, fingerprint, version } = request
  const native = check.stage === 'native'
  const kind = native ? check.host : check.runner
  const task = { id, projectId, map, head, criterion, fingerprint, version, kind,
    scenario: check.scenario, expected: check.expected, evidence: check.evidence, sources: check.sources }
  const blocked = actual => ({ status:'blocked', task, actual })
  const run = snapshot.runs.find(r => r.map === map)
  const item = run?.criteria.find(c => c.id === criterion)
  if (!item || run.paused || snapshot.head !== head || snapshot.projectId !== projectId ||
      check.host === 'unknown' || (native ? !['codex','dsh'].includes(kind) : check.stage !== 'review' || !review(kind))) {
    return blocked('缺少有效执行范围或当前版本')
  }
  if (command.op !== 'evidence' || command.kind !== kind || command.map !== map || command.criterion !== criterion) {
    return { status:'pending', task }
  }
  const rows = command.observation?.checks
  const own = Array.isArray(rows) ? rows.filter(row => row?.id === id) : []
  if (own.length !== 1) return blocked('缺少唯一的本次实测记录')
  const [row] = own
  if (row.head !== head || row.fingerprint !== fingerprint) return blocked('证据版本已过期')
  if (!hasObservation(row.actual) || !hasObservation(row.proof) || !hasObservation(command.proof, 4096)) {
    return blocked('缺少操作观察或独立审查凭据')
  }
  const observed = normalizedText(row.actual)
  if (observed === normalizedText(check.expected) || observed === normalizedText(row.proof) ||
      /^(?:\S+\.(?:log|txt|md|json)|npm run build|构建(?:成功|通过|完成)|build (?:passed|succeeded|complete))[。.]*$/.test(observed)) {
    return blocked('仍需描述实际行为或审查发现')
  }
  const { actor } = command
  const { result } = row
  if (result !== 'fail' && result !== 'pass') return blocked('缺少结论')
  if (result === 'pass') {
    if (!independent(item, kind, actor)) return blocked('测试未完成或审查身份不独立')
    if (command.result !== 'pass' && !(command.result === 'fail' &&
        rows.some(other => other?.id !== id && other?.result === 'fail'))) return blocked('缺少一致的逐项结论')
    const gap = native && nativeGap(check, row, task)
    if (gap) return blocked(gap)
    // Reconstruct the observation from typed evidence, not from affirmative
    // words in the proof. A refresh alone cannot verify the requested outcome.
    if (row.observed !== check.expected || row.input !== check.scenario) return blocked('未核实本次场景及对应结果')
    const actual = native ? refreshObservation(request,row.loaded).actual :
      kind + ' · ' + row.input + ' → ' + row.observed
    if (row.actual !== actual) return blocked('观察与逐项结论不一致')
  }
  return { status: result === 'pass' ? 'passed' : 'failed', actor, task, actual:row.actual, proof:row.proof, result, input:row.input, observed:row.observed,
    ...(native && { loaded:row.loaded, sent:row.sent, draftPreserved:row.draftPreserved }) }
}
