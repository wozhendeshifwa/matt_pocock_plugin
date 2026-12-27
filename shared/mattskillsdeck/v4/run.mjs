import { sameConditions } from './acceptance-plan.mjs'
import { hasObservation, normalizedText } from './observation.mjs'
import { measuredCriterion, recognizedInFormat3 } from './experiment.mjs'

const kinds = ['test', 'codex', 'dsh', 'spec', 'quality']
export const currentFormat = 9
export const automaticRepairLimit = 2
const exhausted = counter => counter.status === 'failed' && counter.round >= automaticRepairLimit

function check(ok, reason) {
  if (!ok) throw new Error(reason)
}

function fields(value, allowed) {
  check(value && typeof value === 'object' && !Array.isArray(value), 'Expected an object')
  for (const key of Object.keys(value)) check(allowed.includes(key), 'Unexpected field: ' + key)
}

function text(value, key, limit) {
  check(typeof value === 'string' && value.trim() && value.length <= limit && !value.includes('\0'), 'Invalid ' + key)
}

function slug(value, key, limit = 64) {
  text(value, key, limit)
  check(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/.test(value), 'Invalid ' + key)
}

function validateConditions(conditions) {
  check(Array.isArray(conditions) && conditions.length && conditions.length <= 100, 'Invalid conditions')
  const ids = new Set()
  for (const condition of conditions) {
    fields(condition, ['id','requirement','checks'])
    slug(condition.id, 'condition id')
    check(!ids.has(condition.id), 'Duplicate condition')
    ids.add(condition.id)
    text(condition.requirement, 'requirement', 2000)
    const checks = condition.checks
    check(Array.isArray(checks) && checks.length && checks.length <= 100, 'Invalid checks')
    const seen = new Set()
    for (const entry of checks) {
      const details = ['expected','procedure','role','environment','evidence','version']
      fields(entry, ['id','method',...details])
      slug(entry.id, 'check id')
      check(!seen.has(entry.id), 'Duplicate check')
      seen.add(entry.id)
      const location=condition.id+'.'+entry.id
      check(['automatic','independent','unsupported'].includes(entry.method), 'Invalid method · '+location+' · 请指定验证方法')
      for (const key of details) text(entry[key], key+' · '+location+' · 请补齐逐项验证计划', 2000)
    }
  }
}

function definitions(criteria) {
  check(Array.isArray(criteria) && criteria.length && criteria.length <= 100, 'Expected 1–100 criteria')
  const items = new Map()
  for (const definition of criteria) {
    fields(definition, ['id', 'text', 'needs', 'dependsOn', 'plan'])
    const { id, text: goal, needs, dependsOn } = definition
    slug(id, 'criterion id')
    check(!items.has(id), 'Duplicate criterion ' + id)
    text(goal, 'criterion text', 2000)
    check(Array.isArray(needs) && needs.includes('test') && needs.length <= kinds.length &&
      new Set(needs).size === needs.length && needs.every(k => kinds.includes(k)), 'Invalid needs; test required')
    check(Array.isArray(dependsOn) && dependsOn.length <= 100 && new Set(dependsOn).size === dependsOn.length,
      'Invalid dependsOn')
    const required = kinds.filter(k => needs.includes(k) || k === 'spec' || k === 'quality')
    const { plan } = definition
    if (plan !== undefined) {
      fields(plan, ['source','negative','test','regression','conditions'])
      for (const key of Object.keys(plan)) {
        if (key==='conditions') {
          validateConditions(plan.conditions)
          continue
        }
        check(typeof plan[key] === 'string' && plan[key].length <= 2000 && !plan[key].includes('\0'), 'Invalid plan ' + key)
      }
    }
    items.set(id, { id, text: goal, ...(plan !== undefined && {plan}), needs: required, dependsOn, missing: [...required],
      evidence: [], counters: [], contributors: [], status: 'prepared' })
  }
  const visited = new Set()
  const visit = (id, path) => {
    check(items.has(id), 'Unknown dependency')
    check(!path.has(id), 'Cyclic dependency')
    if (visited.has(id)) return
    path.add(id)
    for (const prior of items.get(id).dependsOn) visit(prior, path)
    path.delete(id)
    visited.add(id)
  }
  for (const id of items.keys()) visit(id, new Set())
  return [...items.values()]
}

function resolveTarget(command, runs) {
  const {map, target = {kind:'map', number:Number(map), parent:null}} = command
  check(target && typeof target === 'object', 'Invalid target')
  fields(target, ['kind','number','parent'])
  const {kind, number, parent} = target
  check(number === Number(map) && ['map','child','standalone'].includes(kind), 'Invalid target identity')
  check(kind === 'child'
    ? Number.isSafeInteger(parent) && parent > 0 && parent !== number
    : parent === null, 'Invalid target parent')
  for (const existing of runs.values()) {
    if (existing.target.number === parent || existing.target.parent === number)
      throw new Error('Conflicting execution, owner #' + existing.map + ' · ' + existing.runId)
  }
  return Object.freeze({kind,number,parent})
}
function prepare(action, head, target) {
  const { map, title, mode, scope, strategy } = action
  text(title, 'title', 300)
  check(['autonomous', 'interactive'].includes(mode), 'Invalid mode')
  check(['stage', 'workflow'].includes(scope), 'Invalid scope')
  check(['standard', 'parallel', 'persistent'].includes(strategy), 'Invalid strategy')
  return {
    target, runId: action.projectId + '/' + action.requestId,
    map, title, mode, scope, strategy, baseline: head, head, status: 'prepared', paused: false,
    criteria: definitions(action.criteria), events: [], records: [],
  }
}

function blockedBy(run, item) {
  if (run.scope === 'stage') return []
  return item.dependsOn.filter(id => run.criteria.find(c => c.id === id).status !== 'accepted')
}

function activeItem(run, command) {
  check(!run.paused, 'Map is paused')
  const item = run.criteria.find(c => c.id === command.criterion)
  check(item, 'Unknown criterion')
  // A workspace edit may expire upstream approvals while a job is running.
  // Keep its stop condition without starting work or clearing the dependency.
  const checkpoint = command.op === 'progress' && ['waiting', 'blocked'].includes(command.state) &&
    ['running', 'waiting', 'blocked'].includes(item.status)
  check(checkpoint || !blockedBy(run, item).length, 'Resolve dependencies first')
  text(command.actor, 'actor', 120)
  check(identity(command.actor), 'Invalid actor')
  return item
}

const identity = actor => normalizedText(actor).replace(/\s+/gu, '')
const review = kind => kind === 'spec' || kind === 'quality'

// Independence protects approvals. A witnessed failure must still reopen the
// branch, and a failed review does not qualify its author as a signatory.
function signedReview(item, actor, except) {
  const who = identity(actor)
  return item.evidence.some(e => e.result === 'pass' && review(e.kind) && e.kind !== except && identity(e.actor) === who)
}

function independent(item, { actor, kind, result }, format = currentFormat) {
  if (result !== 'pass') return true
  if (review(kind)) {
    const who = identity(actor)
    if (item.contributors.some(person => identity(person) === who)) return false
    if (format >= 3 && item.trialActors?.some(person => identity(person) === who)) return false
  }
  return !signedReview(item, actor, kind)
}

function progress(run, command) {
  const item = activeItem(run, command)
  check(!item.counters.some(exhausted), 'Repair budget exhausted; record manual resolution first')
  const { actor, state, note } = command
  text(note, 'note', 4096)
  if(command.task!==undefined)slug(command.task,'task')
  if (command.inputs !== undefined) {
    fields(command.inputs,['modules','dependencies','unrelated'])
    const unrelated=command.inputs.unrelated??[]
    check(Array.isArray(unrelated)&&unrelated.every(p=>typeof p==='string'&&p.trim()),'Invalid unrelated input')
    const {modules,dependencies}=command.inputs
    check((['ready','running'].includes(state) || command.execution && command.workerId && state==='waiting') && Array.isArray(modules) && modules.length &&
      modules.every(name=>typeof name==='string' && name.trim() && !name.includes('\\') &&
        !name.split('/').some(part=>['..','.',''].includes(part))), 'Invalid input modules')
    check(Array.isArray(dependencies) && dependencies.every(id=>id!==item.id && run.criteria.some(i=>i.id===id)),
      'Invalid input dependencies')
  }
  check(['running', 'waiting', 'blocked', 'ready'].includes(state), 'Invalid progress state')
  if (item.evidence.length || item.counters.some(c => c.status === 'passed')) invalidateBranch(run, item)
  if (!item.contributors.includes(actor)) item.contributors.push(actor)
  Object.assign(item, { actor, note, status: state })
}

// Apply each historical gate only when its format starts. An earlier
// rejection could make a previously valid downstream event impossible to read.
function markUnverified(event, format) {
  event.unverified = true
  event.rejectedAtFormat = Math.min(event.rejectedAtFormat ?? format, format)
}

function validateReport(item, event, format, fields) {
  function requireEvidence(valid, reason, gate) {
    if (valid) return
    // Format 3 first rejected invalid reports on write.
    check(format < 3 || format < gate, reason)
    markUnverified(event, gate)
  }
  for (const field of fields) {
    text(event[field], field, 4096)
    const reason = 'Include an observation or evidence reference in ' + field
    if (format < 3) requireEvidence(hasObservation(event[field], 4096, 2), reason, 2)
    if (format < 5) requireEvidence(hasObservation(event[field], 4096, 3), reason, 3)
    requireEvidence(hasObservation(event[field], 4096), reason, 5)
  }
  // Apply trial identity checks to old approvals only at the format-3
  // boundary, after replaying earlier dependent actions.
  requireEvidence(independent(item, event, format),
    'Review must be independent of other reviews, implementation and testing', 2)
}

function evidence(run, event, format) {
  const item = activeItem(run, event)
  const { kind, actor, result } = event
  const supplemental = event.observation && ['codex', 'dsh'].includes(kind) && !item.needs.includes(kind)
  check(supplemental || item.needs.includes(kind), 'Unexpected evidence kind')
  check(['pass', 'fail'].includes(result), 'Invalid evidence result')
  check(result !== 'pass' || !item.counters.some(c => c.status === 'failed'), 'Repair failed counterexamples first')
  check(!['waiting', 'blocked'].includes(item.status), 'Report progress to clear a wait or block first')
  if (review(kind) && result === 'pass') {
    check(!item.missing.includes('test'), 'Report a passing test before review')
    check(item.counters.every(c => c.status === 'passed'), 'Verify counterexamples before approval')
  }
  validateReport(item, event, format, ['proof'])
  if (supplemental) {
    if (!item.contributors.includes(actor)) item.contributors.push(actor)
    return
  }
  check(format < 3 || result === 'fail' || item.counters.length, 'Define a counterexample for this criterion before reporting a pass')
  if (!review(kind) && !item.contributors.includes(actor)) item.contributors.push(actor)
  if (result === 'fail' || (kind === 'test' && item.evidence.some(e => e.kind === kind))) {
    invalidateBranch(run, item)
  }
  item.evidence = [...item.evidence.filter(e => e.kind !== kind), event]
  refreshMissing(item)
  item.status = result === 'fail' ? 'rework' : item.missing.length ? 'ready' : 'accepted'
}

function refreshMissing(item) {
  item.missing = [
    ...item.needs.filter(k => !item.evidence.some(e => e.kind === k && e.result === 'pass')),
    ...item.counters.filter(c => c.status !== 'passed').map(c => 'counter:' + c.caseId),
  ]
}

function validateCounter(input, expected) {
  text(input, 'input', 2000)
  text(expected, 'expected', 2000)
  check(identity(input), 'Invalid input')
  check(identity(expected), 'Invalid expected')
}

function defineCounter(run, event) {
  const { caseId, input, expected, criterion } = event
  check(!run.paused, 'Map is paused')
  const item = run.criteria.find(c => c.id === criterion)
  check(item, 'Unknown criterion')
  check(!item.counters.some(c => c.caseId === caseId), 'Duplicate counterexample')
  validateCounter(input, expected)
  if (item.evidence.length) invalidateBranch(run, item)
  item.counters.push({ caseId, input, expected, status: 'pending', round: 0 })
  refreshMissing(item)
  return { input, expected, round: 0 }
}

function reportCounter(run, event, format) {
  const { actor, caseId, result, actual, proof, revision, diagnosis, fix } = event
  const item = activeItem(run, event)
  const counter = item.counters.find(c => c.caseId === caseId)
  check(counter, 'Unknown counterexample')
  check(!['waiting', 'blocked'].includes(item.status), 'Report progress to clear a wait or block first')
  if (!item.contributors.includes(actor)) item.contributors.push(actor)
  const previous = counter.failureRevision ? { failureRevision: counter.failureRevision } : {}
  if (event.action === 'repair') {
    check(counter.status === 'failed', 'A repair requires a failed counterexample')
    validateReport(item, event, format, ['diagnosis', 'fix'])
    const manual = exhausted(counter)
    if (manual) {
      check(event.manualProof !== undefined, 'Repair budget exhausted; provide manualProof after human intervention')
      validateReport(item, event, format, ['manualProof'])
    } else {
      check(event.manualProof === undefined, 'Unexpected manualProof before budget exhaustion')
      counter.round++
    }
    invalidateBranch(run, item)
    if (event.unverified) counter.missingRepair = { ...previous, proof: counter.proof, format: event.rejectedAtFormat }
    counter.status = 'retest'
    item.status = 'rework'
    return { diagnosis, fix, round: counter.round, ...previous, ...(manual && { manualProof: event.manualProof }) }
  }
  check(counter.status !== 'failed', 'Repair the failed counterexample before retesting')
  check(['pass', 'fail'].includes(result), 'Invalid counterexample result')
  validateReport(item, event, format, ['actual', 'proof'])
  if (counter.missingRepair && result === 'pass') markUnverified(event, counter.missingRepair.format)
  if (format < 5) counter.rejectedAtFormat = event.rejectedAtFormat
  if (result === 'fail') {
    invalidateBranch(run, item)
    delete counter.missingRepair
    Object.assign(counter, { status: 'failed', failureRevision: revision, proof })
    item.status = 'rework'
  } else {
    counter.status = 'passed'
    delete counter.failureRevision
    delete counter.proof
    if (item.status !== 'accepted' && !item.evidence.some(e => e.result === 'fail')) item.status = 'ready'
  }
  refreshMissing(item)
  return { actual, proof, result, round: counter.round, ...previous }
}

function counter(run, event, format) {
  const { action, caseId, op, criterion, actor, revision, requestId, at, head } = event
  slug(caseId, 'caseId')
  const detail = action === 'define' ? defineCounter(run, event) : reportCounter(run, event, format)
  run.records.push({ op, criterion, ...(actor && { actor }), revision, requestId, at, head,
    ...(event.unverified && { unverified: true }), section: 'counter', entry: { action, caseId, ...detail } })
}

function dependents(criteria, changed) {
  const affected = new Set(changed)
  for (const id of affected) {
    for (const item of criteria) if (item.dependsOn.includes(id)) affected.add(item.id)
  }
  return affected
}

function invalidateBranch(run, item) {
  const affected = dependents(run.criteria, [item.id])
  for (const c of run.criteria) if (affected.has(c.id)) invalidate(c)
}

export const criterionDefinition = ({ id, text, needs, dependsOn, plan }) => ({ id, text, needs, dependsOn, ...(plan !== undefined && {plan}) })

// Shared by the preview and commit paths. Include removals in the preview.
export function affectedCriteria(previous, next, counterChanges) {
  return revisionImpact(previous, next.map(criterionDefinition), counterChanges).map(change => change.id)
}

export function revisionImpact(previous, next, counterChanges = []) {
  const before = definitions(previous.map(criterionDefinition))
  const after = definitions(next)
  check(Array.isArray(counterChanges), 'Expected a list of counterexample changes')
  const byCriterion = new Map()
  for (const edit of counterChanges) {
    fields(edit, ['criterion', 'caseId', 'input', 'expected'])
    const { criterion, caseId, input, expected } = edit
    const old = previous.find(item => item.id === criterion)?.counters?.find(c => c.caseId === caseId)
    check(old && after.some(item => item.id === criterion), 'Unknown or removed counterexample')
    validateCounter(input, expected)
    check(old.input !== input || old.expected !== expected, 'Counterexample unchanged')
    const edits = byCriterion.get(criterion) ?? []
    check(!edits.some(item => item.caseId === caseId), 'Duplicate counterexample change')
    edits.push({ caseId, round: old.round, status: old.status,
      before: { input: old.input, expected: old.expected }, after: { input, expected } })
    byCriterion.set(criterion, edits)
  }
  const changed = []
  for (const item of before) {
    const match = after.find(c => c.id === item.id)
    if (byCriterion.has(item.id) || !match || match.text !== item.text || ['source','negative','test','regression'].some(key=>match.plan?.[key] !== item.plan?.[key]) ||
        !sameConditions(match.plan?.conditions,item.plan?.conditions) || match.needs.join() !== item.needs.join() ||
        match.dependsOn.slice().sort().join() !== item.dependsOn.slice().sort().join()) changed.push(item.id)
  }
  for (const item of after) if (!before.some(c => c.id === item.id)) changed.push(item.id)
  return [...dependents(after, changed)].map(id => {
    const old = before.find(c => c.id === id)
    const current = after.find(c => c.id === id)
    return {
      id, direct: changed.includes(id), before: old && criterionDefinition(old), after: current && criterionDefinition(current),
      counters: previous.find(c => c.id === id)?.counters?.map(c => c.caseId) ?? [],
      edits: byCriterion.get(id) ?? [],
    }
  })
}

function revise(run, event) {
  const next = definitions(event.criteria)
  if (event.counterChanges) check(event.confirmed === true, 'Confirm the counterexample changes')
  event.affected = affectedCriteria(run.criteria, next, event.counterChanges)
  check(event.affected.length, 'Criteria unchanged')
  run.criteria = next.map(item => {
    const previous = run.criteria.find(c => c.id === item.id)
    if (!previous) return item
    if (previous.plan?.conditions && !item.plan?.conditions) throw new Error('Retain verification conditions when revising')
    if (previous.plan && !item.plan) throw new Error('Retain the acceptance plan when revising')
    Object.assign(previous, criterionDefinition(item))
    // A changed expectation is not a repair. Preserve failure, budget and
    // original records. Invalidate all previous passes for this target.
    for (const edit of event.counterChanges ?? []) {
      if (edit.criterion !== item.id) continue
      const counter = previous.counters.find(c => c.caseId === edit.caseId)
      Object.assign(counter, { input: edit.input, expected: edit.expected })
    }
    if (event.affected.includes(item.id)) invalidate(previous)
    return previous
  })
}

function invalidate(item) {
  item.evidence = []
  for (const counter of item.counters) if (counter.status === 'passed') counter.status = 'pending'
  refreshMissing(item)
  if (!['waiting', 'blocked', 'running'].includes(item.status)) item.status = 'stale'
}

function describe(run, currentHead, carry) {
  if (run.head !== currentHead) run.criteria.filter(i=>!carry?.has(i.id)).forEach(invalidate)
  run.available = []
  run.next = []
  run.nextEn = []
  for (const item of run.criteria) {
    const next = (zh, en) => {
      run.next.push(item.id + ' · ' + zh)
      run.nextEn.push(item.id + ' · ' + en)
    }
    // Normalize only the live projection. Replay must retain its original transitions.
    if (item.status==='stale' && !item.contributors.length && !run.acceptanceHistory?.has(item.id) &&
        !run.events.some(e=>e.criterion===item.id && (e.op==='evidence' || e.op==='progress' ||
          e.op==='counter' && e.action!=='define'))) {
      item.status='prepared'
      run.impacts?.delete(item.id)
    }
    item.blockedBy = blockedBy(run, item)
    if (run.scope === 'workflow' && !item.counters.length) item.missing.push('counter')
    const failed = item.counters.filter(c => c.status === 'failed')
    const retests = item.counters.filter(c => c.status === 'retest')
    if ((failed.length || retests.length) && !['waiting', 'blocked', 'running'].includes(item.status)) item.status = 'rework'
    if (item.blockedBy.length) {
      if (['waiting', 'blocked'].includes(item.status)) {
        next('保留解除条件 · ' + item.note, 'Keep the condition for resuming · ' + item.note)
      } else item.status = 'blocked'
      const dependencies = item.blockedBy.join(', ')
      next('先验收 ' + dependencies, 'Accept ' + dependencies + ' first')
    } else if (failed.some(exhausted)) {
      item.status = 'blocked'
      for (const c of failed.filter(exhausted)) {
        next('反例 ' + c.caseId + ' 自动返工预算已耗尽，等待人工处置和复测 · ' + c.proof,
          'Counterexample ' + c.caseId + ' reached the repair limit. Await human intervention and a retest · ' + c.proof)
      }
    } else if (item.status === 'waiting' || item.status === 'blocked') {
      next('核查解除条件 ' + item.note, 'Check the condition for resuming · ' + item.note)
    } else if (item.status === 'running') {
      next('先向 ' + item.actor + ' 核对进展，不重复执行 · ' + item.note,
        'Confirm progress with ' + item.actor + ' before proceeding. Avoid duplicate work · ' + item.note)
    } else if (item.status !== 'accepted') {
      run.available.push(item.id)
      for (const c of failed) next('诊断反例 ' + c.caseId + ' 并列出返工步骤 · ' + c.proof,
        'Diagnose counterexample ' + c.caseId + ' and identify repair steps · ' + c.proof)
      for (const c of retests) next('按原输入复测反例 ' + c.caseId, 'Retest counterexample ' + c.caseId + ' with its original input')
      const last = item.evidence.at(-1)
      if (last?.result === 'fail') next('诊断失败并重新测试 · ' + last.proof, 'Diagnose the failure and retest · ' + last.proof)
      if (run.scope === 'stage') {
        next('仅规划目标、反例与重验步骤 · ' + item.text, 'Plan the goal, counterexamples and rechecks only · ' + item.text)
        continue
      }
      if (!item.counters.length) next('实施前先登记反例，审查前实测通过', 'Define a counterexample before implementation and verify it before approval')
      next(item.text + ' · 待验证 ' + item.missing.join(', '), item.text + ' · Missing checks · ' + item.missing.join(', '))
    }
  }
  if (run.paused) {
    run.status = 'paused'
    run.available = []
    run.next = ['已暂停，仅显式 resume 后接续。']
    run.nextEn = ['Paused. Wait for an explicit resume.']
  } else if (run.criteria.some(c => c.status === 'rework')) run.status = 'rework'
  else if (run.head !== currentHead || run.criteria.some(c => c.status === 'stale')) {
    run.status = 'stale'
    run.next.unshift('基线或验收条件已变更，按当前版本复核。')
    run.nextEn.unshift('The baseline or criteria changed. Recheck the current version.')
  } else if (run.criteria.every(c => c.status === 'accepted')) run.status = 'accepted'
  else if (run.criteria.some(c => c.status === 'running')) run.status = 'running'
  else if (run.available.length) run.status = run.criteria.every(c => !c.contributors.length && !c.evidence.length) ? 'prepared' : 'ready'
  else if (run.criteria.some(c => c.status === 'waiting')) run.status = 'waiting'
  else run.status = 'blocked'
  return run
}

const operations = {
  retire: ['runId','confirmed','reason','stopReceipt'],
  create: ['target', 'title', 'mode', 'scope', 'strategy', 'criteria'],
  pause: [],
  resume: [],
  promote: ['confirmed'],
  progress: ['criterion', 'state', 'note', 'inputs','task','workerId','sourceWorker','workerHead','reverify'],
  evidence: ['criterion', 'kind', 'proof', 'result', 'observation'],
  revise: ['criteria', 'counterChanges', 'confirmed'],
  record: ['section', 'entry'],
  counter: ['action', 'criterion', 'caseId'],
}

const counterActions = {
  define: ['input', 'expected'],
  verify: ['actual', 'proof', 'result'],
  repair: ['diagnosis', 'fix', 'manualProof'],
}

function record(run, event, format) {
  const preflight=event.section==='preflight' && format>=9
  check(preflight || ['counter', 'media', 'experiment', 'retro', 'correction'].includes(event.section), 'Invalid record section')
  const entry = event.entry
  check(entry && typeof entry === 'object' && !Array.isArray(entry), 'Expected a record object')
  check(new TextEncoder().encode(JSON.stringify(entry)).length <= 65536, 'Record exceeds 64 KiB')
  if(preflight){
    fields(entry,['criterion','condition','check','available','proof','qualification'])
    const item=run.criteria.find(i=>i.id===entry.criterion)
    const condition=item?.plan?.conditions?.find(c=>c.id===entry.condition)
    const probe=condition?.checks.find(c=>c.id===entry.check)
    check(run.scope==='workflow' && probe && /^(codex|dsh)-[a-f0-9]{64}$/.test(event.actor),'Invalid preflight target or session')
    check(typeof entry.available==='boolean' && hasObservation(entry.proof),'Missing preflight proof')
    if((entry.available && probe.method==='independent') || entry.qualification!==undefined)
      check(hasObservation(entry.qualification),'Missing reviewer qualification')
  }
  // Keep prior participation when replaying older reports. Comparisons
  // always use today's proof gate, independently of the identity check.
  const item = measuredCriterion(run, event, Math.max(3, format))
  if (format >= 5 && !item && measuredCriterion(run, event, 4)) {
    // Keep the trial visible with its missing proof. An older reader would
    // sign this actor up as a witness and reject a subsequent review.
    event.rejectedAtFormat = 5
  }
  if (item) {
    const deferred = format < 4 && !recognizedInFormat3(run, event)
    check(format < 3 || deferred || !signedReview(item, event.actor), 'Trial actor must be independent of signed reviews')
    // Trial records constrain reviewer identity but do not report progress.
    const actors = deferred ? (item.deferredTrialActors ??= []) : (item.trialActors ??= [])
    if (!actors.includes(event.actor)) actors.push(event.actor)
  }
  run.records.push(event)
}

function applyCriterionEvent(run, event, format, carry) {
  const { op, head } = event
  if (['progress', 'evidence', 'counter'].includes(op) && run.head !== head) {
    run.criteria.filter(i=>!carry?.has(i.id)).forEach(invalidate)
    run.head = head
  }
  if (op === 'progress') progress(run, event)
  if (op === 'evidence') evidence(run, event, format)
  if (op === 'counter') counter(run, event, format)
  if (op === 'revise') revise(run, event)
}

// First replay the original sequence so historical repairs retain their
// failure links and round numbers. At the planning boundary, rebuild only
// the live state from authorized events. Never rewrite the original records.
function restorePlan(run) {
  const [creation, ...events] = run.events
  const plan = prepare(creation, creation.head)
  for (const event of events) {
    if (!executionReport(event)) applyCriterionEvent(plan, { ...event }, 1)
  }
  run.head = plan.head
  run.criteria = plan.criteria
}

// Invalidate only live claims and their dependents. Preserve the audit log,
// unrelated approvals, explicit pauses and already-consumed repair budgets.
function reassessLegacy(runs, format = currentFormat) {
  for (const run of runs.values()) {
    if (format >= 3 && run.scope === 'stage' && run.events.some(e => e.op !== 'record' && executionReport(e))) restorePlan(run)
    for (const item of run.criteria) {
      if (format >= 4 && item.deferredTrialActors) {
        item.trialActors = [...new Set([...(item.trialActors ?? []), ...item.deferredTrialActors])]
        delete item.deferredTrialActors
      }
      for (const event of item.evidence) {
        if (!independent(item, event, format)) markUnverified(event, format)
      }
      let invalid = item.evidence.some(e => e.rejectedAtFormat <= format)
      if (format >= 3 && item.status === 'accepted' && !item.counters.length) invalid = true
      for (const counter of item.counters) {
        if (counter.missingRepair?.format <= format) {
          const { failureRevision, proof } = counter.missingRepair
          Object.assign(counter, { failureRevision, proof, status: 'failed' })
          delete counter.missingRepair
          invalid = true
        }
        if (counter.rejectedAtFormat <= format) invalid = true
        if (!counter.rejectedAtFormat || counter.rejectedAtFormat <= format) delete counter.rejectedAtFormat
      }
      if (invalid) invalidateBranch(run, item)
    }
  }
}

function executionReport({ op, action, section, entry }) {
  return op === 'evidence' || (op === 'counter' && action !== 'define') ||
    (op === 'record' && ((section === 'experiment' && entry?.type !== 'plan') ||
      (section === 'retro' && entry?.type === 'verify')))
}

// A paused run accepts no new material. Format 6 permits a narrowly
// shaped project decision, never an adoption or an execution report.
function projectControl({ op, section, entry }) {
  if (op !== 'record' || section !== 'retro' || typeof entry?.suggestion !== 'string') return false
  if (entry.type === 'replace') return typeof entry.replacement === 'string' && Object.keys(entry).length === 3
  return ['pause', 'resume', 'revoke'].includes(entry.type) && Object.keys(entry).length === 2
}

export function runsFrom(log, currentHead, tracker) {
  const runs = new Map()
  let previous = 1
  for (const entry of log) {
    const { command, version, at, format = currentFormat } = entry
    check(Number.isInteger(format) && format >= previous && format <= currentFormat, 'Invalid factory history format or downgrade')
    if (previous < 5 && format > previous) reassessLegacy(runs, format)
    previous = format
    // Format 3 introduced promotion and enforced planning, pause and proof rules.
    const legacy = format < 3
    const { op, map, projectId, ...rest } = command
    check(typeof op === 'string' && Object.hasOwn(operations, op), 'Unsupported operation')
    if (op === 'counter') check(typeof command.action === 'string' && Object.hasOwn(counterActions, command.action), 'Invalid counter action')
    fields(command, ['op', 'projectId', 'revision', 'requestId', 'map', 'head', 'actor', 'execution', 'ticketNode', 'commit', 'integration', 'certification', ...operations[op],
      ...op === 'counter' ? counterActions[command.action] : []])
    check(typeof map === 'string' && /^[1-9][0-9]{0,15}$/.test(map) && Number.isSafeInteger(Number(map)), 'Invalid map')
    slug(command.requestId, 'requestId', 128)
    if (command.actor !== undefined) text(command.actor, 'actor', 120)
    if (command.head !== undefined || op === 'evidence' || op === 'counter') check(command.head === version, 'Missing or stale head; recheck the workspace')
    if (command.inputs !== undefined) check(format>=7 && command.head===version,'Missing or stale input mapping')
    if (command.reverify!==undefined) check(command.reverify===true && command.execution &&
      (command.workerId || command.sourceWorker) && !command.task && !command.inputs,'无效的隔离复验')
    if (op === 'evidence' && command.observation !== undefined) {
      const rows = command.observation?.checks
      check(Array.isArray(rows) && rows.length && rows.every(row => typeof row?.id === 'string'), 'Invalid check observation')
      check(command.result !== 'pass' || rows.every(row => row.result === 'pass'), 'Conflicting observation result')
    }
    if (op === 'create') {
      check(!runs.has(map), 'Map already exists')
      runs.set(map, {...prepare(command, version, resolveTarget(command, runs)), createdAt:at})
    }
    const run = runs.get(map)
    check(run, 'Unknown map')
    if (op === 'retire') {
      const receipt = command.stopReceipt
      if (receipt !== undefined) {
        fields(receipt,['confirmed','actor','proof'])
        text(receipt.actor,'stopping actor',120)
        text(receipt.proof,'stop receipt',1024)
        check(receipt.confirmed === true && hasObservation(receipt.proof),'Invalid retirement receipt')
      }
      check(!run.paused || receipt, 'Map is paused')
      check(command.confirmed === true && command.runId === run.runId && command.head === version &&
        (receipt || !run.criteria.some(item => ['running','waiting','blocked'].includes(item.status))), 'Confirm retirement after stopping work')
      text(command.reason,'reason',500)
      runs.delete(map)
      continue
    }
    if (entry.nodes) run.nodes ??= entry.nodes
    if (op === 'pause' || op === 'resume') {
      check(run.paused === (op === 'resume'), run.paused ? 'Already paused' : 'Map is not paused')
      run.paused = !run.paused
    }
    const event = { ...rest, op, head: version, at, revision: command.revision + 1 }
    if (run.paused && op !== 'pause' && op !== 'revise') {
      if (legacy && op === 'record') markUnverified(event, 3)
      else check(format >= 6 && projectControl(event), 'Map is paused')
    }
    if (op === 'promote') {
      check(run.scope === 'stage' && !legacy, 'Expected a planning stage')
      check(command.head === version && command.confirmed === true, 'Confirm the workflow scope at the current head')
      run.scope = 'workflow'
      for (const item of run.criteria) {
        if (item.status === 'running') item.status = 'ready'
      }
    }
    if (run.scope === 'stage' && executionReport(event)) {
      check(legacy, 'This stage is for planning only')
      markUnverified(event, 3)
    }
    applyCriterionEvent(run, event, format, tracker?.before(run,entry))
    if (op === 'record') {
      record(run, event, format)
      const { entry, ...reference } = event
      run.events.push(reference)
    } else run.events.push(event)
    tracker?.after(run,entry)
  }
  if (previous < 5) reassessLegacy(runs)
  return [...runs.values()].map(run => describe(run, currentHead,tracker?.finish(run,currentHead)))
}
