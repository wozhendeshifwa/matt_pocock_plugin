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

// An artifact reference is a locator, not permission to read a supplied path.
// Actual evidence stays in the executor report, attached to its exact check.
function locator(value, kind) {
  if (typeof value !== 'string' || value.length > 512 || value.includes('..')) return false
  const match = /^(?:[\w-]+\/)*([\w-]+)\.(json|md|png|jpg|webp|mp4|webm)#(L|frame)([1-9]\d*)$/.exec(value)
  if (!match || /(?:^|[-_])build(?:[-_]|$)/i.test(match[1])) return false
  const document = ['json','md'].includes(match[2])
  return (document ? 'L' : 'frame') === match[3] && (!review(kind) || document)
}

export function bindObservation(request, row, {actor, location, field, value, before}) {
  const {id, fingerprint, head, check} = request
  const kind = check.stage === 'native' ? check.host : check.runner
  const trace = {id, fingerprint, head, kind, actor, field, value, location, input:check.scenario}
  if (before !== undefined) trace.before = before
  const actual = kind + ' · ' + field + ' = ' + value
  return {...row, trace, proof:location, observed:value, actual, input:check.scenario,
    ...(check.stage === 'native' && {refresh:row.refresh ?? row.actual})}
}

// Only directly comparable measurements can pass. Unsupported predicates
// remain unverified; a free-text assertion is never an evaluator.
function agrees(expected, {field, value, before}) {
  if (typeof value !== 'string') return false
  const precision = /^(金额|汇率|单价|税额|总价|数量|价格)?(?:保留|精确到|精度为)(?:([零一二两三四五六七八九]|\d{1,3})位小数|小数点后([零一二两三四五六七八九]|\d{1,3})位)。?$/.exec(expected)
  if (precision) {
    const key = {金额:'amount',汇率:'rate',单价:'unitPrice',税额:'tax',总价:'total',数量:'quantity',价格:'price'}
    const places = (precision[2] ?? precision[3]).replace('两','二')
    const n = /^\d+$/.test(places) ? Number(places) : '零一二三四五六七八九'.indexOf(places)
    return field === key[precision[1] ?? '金额'] && /^-?\d+(?:\.\d+)?$/.test(value) &&
      (value.split('.')[1]?.length ?? 0) === n
  }
  if (/^(显示|保留)币种。?$/.test(expected)) {
    return field === 'currency' && /^[A-Z]{3}$/.test(value) &&
      Intl.supportedValuesOf('currency').includes(value) && (!expected.startsWith('保留') || before === value)
  }
  if (expected.includes('草稿')) {
    return field === 'draftDigest' && /^[a-f0-9]{64}$/.test(value) && before === value &&
      /(?:保持一致|保留|与构建一致)/.test(expected)
  }
  return false
}
// Only the active executor reports an observation. The panel and read-only
// preview cannot submit evidence. The coordinator owns persistence and retries.
export async function executeNative(request, { snapshot, command, sealed=false }) {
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
    const trace = row.trace
    // The store already checked the map-specific revision, file and line.
    // Keep an adopted review tied to that same sealed document.
    const localReport = sealed &&
      /^\.scratch\/mattskillsdeck-v6\/\d{10}\.rev\/[\w-]+\.md:[1-9]\d*$/.test(command.proof) &&
      locator(command.proof.split('/').at(-1).replace(':','#L'),kind)
    if ((!localReport && !locator(command.proof,kind)) ||
        (!(localReport && !native && command.proof===row.proof) && !locator(row.proof,kind)) || !trace ||
        trace.location !== row.proof || trace.actor !== actor || trace.kind !== kind ||
        trace.id !== id || trace.fingerprint !== fingerprint || trace.head !== head ||
        trace.input !== check.scenario || row.input !== trace.input || row.observed !== trace.value ||
        !agrees(check.expected,trace)) return blocked('缺少可复核的行为或审查实测依据')
    if (native && row.refresh !== refreshObservation(request,row.loaded).actual) return blocked('缺少刷新观察')
    if (row.actual !== bindObservation(request,row,trace).actual) return blocked('观察与逐项结论不一致')
  }
  return { status: result === 'pass' ? 'passed' : 'failed', actor, task, actual:row.actual, proof:row.proof, trace:row.trace, refresh:row.refresh, result, input:row.input, observed:row.observed,
    ...(native && { loaded:row.loaded, sent:row.sent, draftPreserved:row.draftPreserved }) }
}
