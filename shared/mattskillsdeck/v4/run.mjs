import { hasObservation, normalizedText } from './observation.mjs'

const kinds = ['test', 'codex', 'dsh', 'spec', 'quality']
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

function definitions(criteria) {
  check(Array.isArray(criteria) && criteria.length && criteria.length <= 100, 'Expected 1–100 criteria')
  const items = new Map()
  for (const definition of criteria) {
    fields(definition, ['id', 'text', 'needs', 'dependsOn'])
    const { id, text: goal, needs, dependsOn } = definition
    slug(id, 'criterion id')
    check(!items.has(id), 'Duplicate criterion ' + id)
    text(goal, 'criterion text', 2000)
    check(Array.isArray(needs) && needs.includes('test') && needs.length <= kinds.length &&
      new Set(needs).size === needs.length && needs.every(k => kinds.includes(k)), 'Invalid needs; test required')
    check(Array.isArray(dependsOn) && dependsOn.length <= 100 && new Set(dependsOn).size === dependsOn.length,
      'Invalid dependsOn')
    const required = kinds.filter(k => needs.includes(k) || k === 'spec' || k === 'quality')
    items.set(id, { id, text: goal, needs: required, dependsOn, missing: [...required],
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

function prepare(action, head) {
  const { map, title, mode, scope, strategy } = action
  text(title, 'title', 300)
  check(['autonomous', 'interactive'].includes(mode), 'Invalid mode')
  check(['stage', 'workflow'].includes(scope), 'Invalid scope')
  check(['standard', 'parallel', 'persistent'].includes(strategy), 'Invalid strategy')
  return {
    map, title, mode, scope, strategy, baseline: head, head, status: 'prepared', paused: false,
    criteria: definitions(action.criteria), events: [], records: [],
  }
}

function blockedBy(run, item) {
  return item.dependsOn.filter(id => run.criteria.find(c => c.id === id).status !== 'accepted')
}

function activeItem(run, command) {
  check(!run.paused, 'Map is paused')
  const item = run.criteria.find(c => c.id === command.criterion)
  check(item, 'Unknown criterion')
  check(!blockedBy(run, item).length, 'Resolve dependencies first')
  text(command.actor, 'actor', 120)
  check(identity(command.actor), 'Invalid actor')
  return item
}

const identity = actor => normalizedText(actor).replace(/\s+/gu, '')
const review = kind => kind === 'spec' || kind === 'quality'

function independent(item, { actor, kind }) {
  const who = identity(actor)
  if (review(kind) && item.contributors.some(person => identity(person) === who)) return false
  return !item.evidence.some(e => review(e.kind) && e.kind !== kind && identity(e.actor) === who)
}

function progress(run, command) {
  const item = activeItem(run, command)
  check(!item.counters.some(exhausted), 'Repair budget exhausted; record manual resolution first')
  const { actor, state, note } = command
  text(note, 'note', 4096)
  check(['running', 'waiting', 'blocked', 'ready'].includes(state), 'Invalid progress state')
  if (item.evidence.length || item.counters.some(c => c.status === 'passed')) invalidateBranch(run, item)
  if (!item.contributors.includes(actor)) item.contributors.push(actor)
  Object.assign(item, { actor, note, status: state })
}

// Keep the original sequence replayable, including dependencies that were
// satisfied under format 1. Never admit new reports under those rules.
function validateReport(item, event, legacy, fields) {
  function requireEvidence(valid, reason) {
    if (valid) return
    check(legacy, reason)
    event.unverified = true
  }
  for (const field of fields) {
    text(event[field], field, 4096)
    requireEvidence(hasObservation(event[field], 4096), 'Include an observation or evidence reference in ' + field)
  }
  if (event.op === 'evidence' || event.result === 'pass') {
    requireEvidence(independent(item, event), 'Review must be independent of other reviews, implementation and testing')
  }
}

function evidence(run, event, legacy) {
  const item = activeItem(run, event)
  const { kind, actor, result } = event
  check(item.needs.includes(kind), 'Unexpected evidence kind')
  check(['pass', 'fail'].includes(result), 'Invalid evidence result')
  check(result !== 'pass' || !item.counters.some(c => c.status === 'failed'), 'Repair failed counterexamples first')
  check(!['waiting', 'blocked'].includes(item.status), 'Report progress to clear a wait or block first')
  if (review(kind)) {
    check(!item.missing.includes('test'), 'Report a passing test before review')
    check(result !== 'pass' || item.counters.every(c => c.status === 'passed'), 'Verify counterexamples before approval')
  }
  validateReport(item, event, legacy, ['proof'])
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

function defineCounter(run, event) {
  const { caseId, input, expected, criterion } = event
  check(!run.paused, 'Map is paused')
  const item = run.criteria.find(c => c.id === criterion)
  check(item, 'Unknown criterion')
  check(!item.counters.some(c => c.caseId === caseId), 'Duplicate counterexample')
  text(input, 'input', 2000)
  text(expected, 'expected', 2000)
  check(identity(input), 'Invalid input')
  check(identity(expected), 'Invalid expected')
  if (item.evidence.length) invalidateBranch(run, item)
  item.counters.push({ caseId, input, expected, status: 'pending', round: 0 })
  refreshMissing(item)
  return { input, expected, round: 0 }
}

function reportCounter(run, event, legacy) {
  const { actor, caseId, result, actual, proof, revision, diagnosis, fix } = event
  const item = activeItem(run, event)
  const counter = item.counters.find(c => c.caseId === caseId)
  check(counter, 'Unknown counterexample')
  check(!['waiting', 'blocked'].includes(item.status), 'Report progress to clear a wait or block first')
  if (!item.contributors.includes(actor)) item.contributors.push(actor)
  const previous = counter.failureRevision ? { failureRevision: counter.failureRevision } : {}
  if (event.action === 'repair') {
    check(counter.status === 'failed', 'A repair requires a failed counterexample')
    validateReport(item, event, legacy, ['diagnosis', 'fix'])
    const manual = exhausted(counter)
    if (manual) {
      check(event.manualProof !== undefined, 'Repair budget exhausted; provide manualProof after human intervention')
      validateReport(item, event, legacy, ['manualProof'])
    } else {
      check(event.manualProof === undefined, 'Unexpected manualProof before budget exhaustion')
      counter.round++
    }
    invalidateBranch(run, item)
    if (event.unverified) counter.missingRepair = { ...previous, proof: counter.proof }
    counter.status = 'retest'
    item.status = 'rework'
    return { diagnosis, fix, round: counter.round, ...previous, ...(manual && { manualProof: event.manualProof }) }
  }
  check(counter.status !== 'failed', 'Repair the failed counterexample before retesting')
  check(['pass', 'fail'].includes(result), 'Invalid counterexample result')
  validateReport(item, event, legacy, ['actual', 'proof'])
  if (legacy && counter.missingRepair && result === 'pass') event.unverified = true
  if (legacy) counter.unverified = event.unverified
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

function counter(run, event, legacy) {
  const { action, caseId, op, criterion, actor, revision, requestId, at, head } = event
  slug(caseId, 'caseId')
  const detail = action === 'define' ? defineCounter(run, event) : reportCounter(run, event, legacy)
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

const schema = ({ id, text, needs, dependsOn }) => ({ id, text, needs, dependsOn })

// Shared by the preview and commit paths. Include removals in the preview.
export function affectedCriteria(previous, next) {
  return revisionImpact(previous, next.map(schema)).map(change => change.id)
}

export function revisionImpact(previous, next) {
  const before = definitions(previous.map(schema))
  const after = definitions(next)
  const changed = []
  for (const item of before) {
    const match = after.find(c => c.id === item.id)
    if (!match || match.text !== item.text || match.needs.join() !== item.needs.join() ||
        match.dependsOn.slice().sort().join() !== item.dependsOn.slice().sort().join()) changed.push(item.id)
  }
  for (const item of after) if (!before.some(c => c.id === item.id)) changed.push(item.id)
  return [...dependents(after, changed)].map(id => {
    const old = before.find(c => c.id === id)
    const current = after.find(c => c.id === id)
    return {
      id, direct: changed.includes(id), before: old && schema(old), after: current && schema(current),
      counters: previous.find(c => c.id === id)?.counters?.map(c => c.caseId) ?? [],
    }
  })
}

function revise(run, event) {
  const next = definitions(event.criteria)
  event.affected = affectedCriteria(run.criteria, next)
  check(event.affected.length, 'Criteria unchanged')
  run.criteria = next.map(item => {
    const previous = run.criteria.find(c => c.id === item.id)
    if (!previous) return item
    Object.assign(previous, schema(item))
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

function describe(run, currentHead) {
  if (run.head !== currentHead) run.criteria.forEach(invalidate)
  run.available = []
  run.next = []
  run.nextEn = []
  for (const item of run.criteria) {
    const next = (zh, en) => {
      run.next.push(item.id + ' · ' + zh)
      run.nextEn.push(item.id + ' · ' + en)
    }
    item.blockedBy = blockedBy(run, item)
    const failed = item.counters.filter(c => c.status === 'failed')
    const retests = item.counters.filter(c => c.status === 'retest')
    if ((failed.length || retests.length) && !['waiting', 'blocked', 'running'].includes(item.status)) item.status = 'rework'
    if (item.blockedBy.length) {
      item.status = 'blocked'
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
  create: ['title', 'mode', 'scope', 'strategy', 'criteria'],
  pause: [],
  resume: [],
  progress: ['criterion', 'state', 'note'],
  evidence: ['criterion', 'kind', 'proof', 'result'],
  revise: ['criteria', 'confirmed'],
  record: ['section', 'entry'],
  counter: ['action', 'criterion', 'caseId'],
}

const counterActions = {
  define: ['input', 'expected'],
  verify: ['actual', 'proof', 'result'],
  repair: ['diagnosis', 'fix', 'manualProof'],
}

function record(run, event) {
  check(['counter', 'media', 'experiment', 'retro', 'correction'].includes(event.section), 'Invalid record section')
  const entry = event.entry
  check(entry && typeof entry === 'object' && !Array.isArray(entry), 'Expected a record object')
  check(new TextEncoder().encode(JSON.stringify(entry)).length <= 65536, 'Record exceeds 64 KiB')
  run.records.push(event)
}

// Invalidate only live claims and their dependents. Preserve the audit log,
// unrelated approvals, explicit pauses and already-consumed repair budgets.
function reassessLegacy(runs) {
  for (const run of runs.values()) {
    for (const item of run.criteria) {
      for (const event of item.evidence) {
        if (!independent(item, event)) event.unverified = true
      }
      let invalid = item.evidence.some(e => e.unverified)
      for (const counter of item.counters) {
        if (counter.missingRepair) Object.assign(counter, counter.missingRepair, { status: 'failed' })
        if (counter.missingRepair || counter.unverified) invalid = true
        delete counter.missingRepair
        delete counter.unverified
      }
      if (invalid) invalidateBranch(run, item)
    }
  }
}

export function runsFrom(log, currentHead) {
  const runs = new Map()
  let legacy = true
  for (const { command, version, at, format = 2 } of log) {
    check(format === 2 || (legacy && format === 1), 'Invalid factory history format or downgrade')
    if (legacy && format === 2) {
      reassessLegacy(runs)
      legacy = false
    }
    const { op, map, projectId, ...rest } = command
    check(typeof op === 'string' && Object.hasOwn(operations, op), 'Unsupported operation')
    if (op === 'counter') check(typeof command.action === 'string' && Object.hasOwn(counterActions, command.action), 'Invalid counter action')
    fields(command, ['op', 'projectId', 'revision', 'requestId', 'map', 'head', 'actor', ...operations[op],
      ...op === 'counter' ? counterActions[command.action] : []])
    check(typeof map === 'string' && /^[1-9][0-9]{0,15}$/.test(map) && Number.isSafeInteger(Number(map)), 'Invalid map')
    slug(command.requestId, 'requestId', 128)
    if (command.actor !== undefined) text(command.actor, 'actor', 120)
    if (command.head !== undefined || op === 'evidence' || op === 'counter') check(command.head === version, 'Missing or stale head; recheck the workspace')
    if (op === 'create') {
      check(!runs.has(map), 'Map already exists')
      runs.set(map, prepare(command, version))
    }
    const run = runs.get(map)
    check(run, 'Unknown map')
    if (op === 'pause' || op === 'resume') {
      check(run.paused === (op === 'resume'), run.paused ? 'Already paused' : 'Map is not paused')
      run.paused = !run.paused
    }
    const event = { ...rest, op, head: version, at, revision: command.revision + 1 }
    if (['progress', 'evidence', 'counter'].includes(op) && run.head !== version) {
      run.criteria.forEach(invalidate)
      run.head = version
    }
    if (op === 'progress') progress(run, command)
    if (op === 'evidence') evidence(run, event, legacy)
    if (op === 'counter') counter(run, event, legacy)
    if (op === 'revise') revise(run, event)
    if (op === 'record') {
      record(run, event)
      const { entry, ...reference } = event
      run.events.push(reference)
    } else run.events.push(event)
  }
  if (legacy) reassessLegacy(runs)
  return [...runs.values()].map(run => describe(run, currentHead))
}
