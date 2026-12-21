import { hasObservation, normalizedText as normalize } from './observation.mjs'
import { projectDecisions, libraryEntry } from './improvement-library.mjs'

const detail = event => event.op === 'counter' ? event.entry : event

function reportedResult(event) {
  if (event.unverified) return
  const { actual, proof, result } = detail(event)
  if (hasObservation(proof, 4096) && (event.op !== 'counter' || hasObservation(actual, 4096))) return result
}

function improvement(series, t) {
  const { method, goal, definition } = series
  if (definition) {
    const { input, expected } = definition.entry
    return t('将「' + input + '」加入每轮回归，按「' + expected + '」对照修复前后的实测。',
      'Replay “' + input + '” on every repair. Compare both observations against “' + expected + '”.')
  }
  if (method === 'test') return t('给「' + goal + '」补一条能重现失败的回归测试，先确认旧版失败，再按原输入复测。',
    'Add a regression test for “' + goal + '”. Reproduce the failure on the old version and repeat with the same input.')
  if (method === 'codex' || method === 'dsh') {
    const host = method === 'codex' ? 'Codex' : 'DSH'
    return t('在 ' + host + ' 原生验收中固定「' + goal + '」的操作步骤，核对实际加载版本并保留修复前后的同场景录屏。',
      'Repeat “' + goal + '” in native ' + host + ' with fixed steps. Verify the loaded build and record the same scenario before and after.')
  }
  const check = method === 'spec' ? t('规格', 'specification') : t('质量', 'quality')
  return t('将「' + goal + '」的失败证据列入' + check + '审查清单，请独立审查者尝试复现并记录反证。',
    'Add the failure for “' + goal + '” to the ' + check + ' checklist. Have an independent reviewer try to reproduce it and report counterevidence.')
}

// Keep a separate timeline for each criterion revision and method. Reusing an
// ID after a specification change does not carry old findings into a new goal.
function timelines(run, issues) {
  const definitions = new Map()
  const records = new Map(run.records.map(record => [record.revision, record]))
  const current = new Map()
  const all = []
  let criteria
  for (const event of run.events) {
    if (event.op === 'create' || event.op === 'revise') {
      criteria = new Map(event.criteria.map(item => [item.id, item]))
      // Keep V4's segment boundaries for suggestion IDs. A sibling edit
      // expires evidence, but an unchanged check can still use new reports.
      for (const id of event.affected || []) {
        const next = criteria.get(id)
        const methods = current.get(id)
        for (const [method, series] of methods ?? []) {
          const changed = series.definition
            ? event.counterChanges?.some(edit => edit.criterion === id && edit.caseId === series.definition.entry.caseId)
            : !next?.needs.includes(method) && !['spec', 'quality'].includes(method)
          series.end = series.history.length
          series.timeline.expiredAt = event.revision
          if (!next || next.text !== series.goal || changed) {
            series.timeline.retiredBy = event
            methods.delete(method)
          }
        }
        if (!next) definitions.delete(id)
      }
      for (const { criterion, caseId, input, expected } of event.counterChanges ?? []) {
        const { revision, requestId, head, at } = event
        definitions.get(criterion).set('counter:' + caseId, {
          op: 'revise', criterion, revision, requestId, head, at,
          entry: { action: 'revise', caseId, input, expected },
        })
      }
      continue
    }
    if (event.op === 'record' && event.unverified) continue
    let { criterion } = event
    let record = records.get(event.revision)
    let method
    if (event.op === 'evidence') method = event.kind
    else if (record?.op === 'counter') {
      method = 'counter:' + record.entry.caseId
      if (record.entry.action === 'define') {
        if (!definitions.has(criterion)) definitions.set(criterion, new Map())
        definitions.get(criterion).set(method, record)
        continue
      }
    } else if (record?.op === 'record' && record.section === 'correction') {
      const entry = record.entry
      criterion = entry.criterion
      method = entry.method
      const goal = criteria.get(criterion)
      if (!goal || !hasObservation(entry.change) || !hasObservation(entry.proof) ||
          !(goal.needs.includes(method) || ['spec', 'quality'].includes(method) ||
            definitions.get(criterion)?.has(method))) {
        issues.push({ map: run.map, revision: record.revision, reason: 'invalid-correction' })
        continue
      }
      // Record entries accept arbitrary JSON. Only carry validated fields into
      // the view and host draft, never unrelated keys from the same record.
      record = { ...record, entry: { criterion, method, change: entry.change, proof: entry.proof } }
    } else continue
    if (!current.has(criterion)) current.set(criterion, new Map())
    const byMethod = current.get(criterion)
    const previous = byMethod.get(method)
    if (!previous || previous.end !== undefined) {
      const definition = definitions.get(criterion)?.get(method)
      const timeline = previous?.timeline ?? { history: [], expiredAt: 0 }
      const series = { criterion, method, definition, goal: criteria.get(criterion).text,
        timeline, history: timeline.history, start: timeline.history.length, corrections: new Map() }
      all.push(series)
      byMethod.set(method, series)
    }
    const series = byMethod.get(method)
    if (record?.op === 'record' || (!record?.unverified && hasObservation(record?.entry.manualProof, 4096))) {
      const change = record.op === 'record' ? record.entry.change : record.entry.fix
      const key = normalize(change)
      if (!series.corrections.has(key)) series.corrections.set(key, { change, sources: [] })
      series.corrections.get(key).sources.push(record)
    }
    if (event.op !== 'record') series.history.push(record || event)
  }
  for (const series of all) {
    if (!series.timeline.retiredBy) {
      series.item = run.criteria.find(item => item.id === series.criterion)
    }
  }
  return all
}

function currentResult(series, head) {
  const { item, definition, history } = series
  const latest = history.at(-1)
  if (!item || latest.head !== head || latest.revision <= series.timeline.expiredAt) return false
  if (!definition) return item.evidence.some(event => event.requestId === latest.requestId)
  const check = item.counters.find(counter => counter.caseId === definition.entry.caseId)
  const { action, result } = latest.entry
  return check?.status === (action === 'repair' ? 'retest' : result === 'pass' ? 'passed' : 'failed')
}

function failureSummary(history) {
  let state, lastRepair
  let repairs = 0
  const failures = new Set()
  for (const event of history) {
    const { action, proof } = detail(event)
    const result = reportedResult(event)
    if (event.unverified) state = 'missing'
    else if (action === 'repair') {
      state = 'retest'
      repairs++
      lastRepair = event
    } else if (!result) state = 'missing'
    else if (result === 'pass') state = 'recovered'
    else {
      failures.add(event.op === 'counter' ? event.requestId : event.head + '/' + normalize(proof))
      if (state === 'retest') state = 'failedAgain'
      else if (state === 'recovered') state = 'regression'
      else state = failures.size > 1 ? 'repeatedFailure' : 'firstFailure'
    }
  }
  return { state, failures: failures.size, repairs, lastRepair }
}

// A decision is not evidence. Accept a follow-up only for a new report from
// the same timeline, linked explicitly to the then-active adoption.
function followUp(records, series, sources, stale, isolate) {
  const decisions = []
  const checks = []
  const inspected = new Set()
  let decision
  let feedback = 0
  let index = 0
  let latest
  function advance(revision) {
    while (series.history[index]?.revision < revision) {
      const event = series.history[index++]
      const proof = reportedResult(event) && normalize(detail(event).proof)
      latest = proof && !inspected.has(proof) ? event : undefined
      if (proof) inspected.add(proof)
    }
    while (sources[feedback + 1]?.revision < revision) feedback++
    return latest?.revision > sources[feedback].revision ? latest : undefined
  }
  for (const record of records) {
    if (record.revision <= sources[0].revision) continue
    const { type, decisionId, evidenceId, application } = record.entry
    if (type !== 'verify') {
      decision = record
      decisions.push(decision)
    } else if (!['adopt', 'resume'].includes(decision?.entry.type) || decisionId !== decision.requestId) {
      isolate(record, 'missing-decision')
    } else {
      const evidence = advance(record.revision)
      if (!evidence || evidence.requestId !== evidenceId || evidence.head !== record.head ||
          evidence.revision <= decision.revision) {
        isolate(record, 'missing-evidence')
      } else if (checks.at(-1)?.evidence !== evidence) {
        const entry = { type, suggestion: record.entry.suggestion, decisionId, evidenceId, application }
        checks.push({ record: { ...record, entry }, evidence })
      }
    }
  }
  const audit = { decision, decisions, checks }
  if (!decision) return { ...audit, effect: 'unadopted' }
  if (['reject', 'revoke'].includes(decision.entry.type)) return { ...audit, effect: 'rejected' }
  if (decision.entry.type === 'pause') return { ...audit, effect: 'paused' }
  if (decision.entry.type === 'replace') return { ...audit, effect: 'replaced' }
  const checked = checks.at(-1)
  const reviewed = checked?.record.entry.decisionId === decision.requestId
  const report = advance(Infinity)
  if (reviewed && !stale && checked.evidence === report) {
    return { ...audit, effect: detail(report).result === 'pass' ? 'observedPass' : 'observedFail' }
  }
  const candidate = !stale && report?.revision > decision.revision ? report : undefined
  return { ...audit, effect: reviewed ? 'stale' : 'pending', candidate }
}

function reviewProject(snapshot, language) {
  const t = (zh, en) => language === 'en' ? en : zh
  const suggestions = []
  const issues = []
  for (const run of snapshot.runs) {
    for (const series of timelines(run, issues)) {
      const { criterion, method, definition, goal, timeline: { retiredBy, expiredAt } } = series
      const card = (sources, history, action, summary, stale) => {
        const events = definition ? [definition, ...history] : history
        const id = [snapshot.projectId, run.map, sources[0].revision].join('/')
        suggestions.push({
          id, retired: Boolean(retiredBy), retiredBy, source: sources[0], definition,
          map: run.map, title: run.title, criterion, method, goal, history: events,
          action, ...summary, stale, audit: (records, isolate) => followUp(records, series, sources, stale, isolate),
        })
      }
      const segment = series.history.slice(series.start, series.end)
      const first = segment.findIndex(event => reportedResult(event) === 'fail')
      if (first >= 0) {
        const history = series.history.slice(series.start + first)
        card([history[0]], history, improvement(series, t), failureSummary(history), !currentResult(series, snapshot.head))
      }
      for (const { change, sources } of series.corrections.values()) {
        const correction = sources.at(-1)
        const latest = series.history.at(-1)
        const observed = latest?.revision > correction.revision
        const action = t('将人工纠正「' + change + '」加入「' + goal + '」的复测步骤，并核对实际执行记录。',
          'Add the correction “' + change + '” to the retest for “' + goal + '” and verify the execution trace.')
        const result = observed && reportedResult(latest)
        const state = result ? (result === 'pass' ? 'observedPass' : 'observedFail') : 'missing'
        card(sources, observed ? [...sources, latest] : sources, action, { state },
          observed ? !currentResult(series, snapshot.head) : correction.revision <= expiredAt || correction.head !== snapshot.head)
      }
    }
  }
  const decisions = projectDecisions(snapshot, suggestions, issues)
  return { decisions, issues: issues.sort((a, b) => a.revision - b.revision) }
}

export function reviewImprovements(snapshot, language = 'zh') {
  const { decisions } = reviewProject(snapshot, language)
  return Array.from(decisions.values(), ({ card: { audit, ...card }, records, status, review }) => ({
    ...card, status: card.retired ? 'retired' : status, ...(review ?? audit(records)),
  }))
}

// Replay only the verified project snapshot. An active decision is an input to
// future relevance checks. It is neither evidence nor permission to start work.
export function improvementLibrary(snapshot) {
  const { decisions, issues } = reviewProject(snapshot, 'zh')
  const entries = []
  for (const { card, records, status } of decisions.values()) {
    if (status === 'unadopted') continue
    entries.push(libraryEntry(card, records, status))
  }
  return { entries, issues }
}
