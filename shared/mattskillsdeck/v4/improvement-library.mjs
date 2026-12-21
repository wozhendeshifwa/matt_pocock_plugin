import { hasObservation } from './observation.mjs'

const validReference = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(value)

// Only transitions between known suggestions can change automatic application.
// Replacement points to a separately adopted suggestion. It never grants a new
// adoption or follows a link to decide what to execute.
function nextStatus(current, type) {
  if (current === 'replaced') return
  if (type === 'adopt' && current !== 'paused') return 'active'
  if (type === 'reject') return current === 'unadopted' || current === 'rejected' ? 'rejected' : 'revoked'
  if (type === 'resume' && current === 'paused') return 'active'
  if (type === 'pause' && current === 'active') return 'paused'
  if (current === 'active' || current === 'paused') {
    if (type === 'revoke') return 'revoked'
    if (type === 'replace') return 'replaced'
  }
}

function invalidSource(projectId, map, record, state) {
  if (record.unverified) return 'unverified-record'
  const { suggestion } = record.entry
  if (typeof suggestion !== 'string' || !/^[^/]+\/[1-9]\d*\/[1-9]\d*$/.test(suggestion)) return 'invalid-suggestion'
  const [project, sourceMap] = suggestion.split('/')
  if (project !== projectId) return 'foreign-project'
  if (map !== sourceMap) return 'wrong-map'
  if (!state || record.revision <= state.card.source.revision) return 'missing-source'
  if (state.card.retiredBy?.revision <= record.revision) return 'retired-source'
}

export function projectDecisions(snapshot, suggestions, issues) {
  const states = new Map(suggestions.map(card => [card.id, { card, status: 'unadopted', records: [] }]))
  const log = []
  for (const run of snapshot.runs) {
    for (const record of run.records) {
      if (record.op === 'record' && record.section === 'retro') log.push({ map: run.map, record })
    }
  }
  for (const { map, record } of log.sort((a, b) => a.record.revision - b.record.revision)) {
    const { type, suggestion, replacement } = record.entry
    const state = states.get(suggestion)
    const isolate = reason => issues.push({ map, revision: record.revision, reason })
    const reason = invalidSource(snapshot.projectId, map, record, state)
    if (reason) {
      isolate(reason)
      continue
    }
    if (type === 'verify') {
      const { decisionId, evidenceId, application } = record.entry
      if (!validReference(decisionId) || !validReference(evidenceId) || !hasObservation(application)) {
        isolate('invalid-verification')
        continue
      }
      state.records.push(record)
      continue
    }
    const status = nextStatus(state.status, type)
    if (!status) {
      isolate(['adopt', 'reject', 'pause', 'resume', 'revoke', 'replace'].includes(type)
        ? 'invalid-transition' : 'unknown-decision')
      continue
    }
    if (status === state.status) continue
    if (type === 'replace') {
      const other = states.get(replacement)
      if (other === state || other?.status !== 'active' || other.card.retiredBy?.revision <= record.revision) {
        isolate('invalid-replacement')
        continue
      }
    }
    state.status = status
    const entry = { type, suggestion, ...(type === 'replace' && { replacement }) }
    state.records.push({ ...record, entry })
  }
  // Resolve links against the same historical timeline used by the review.
  // A later report cannot repair an earlier dangling reference.
  for (const state of states.values()) {
    const { card, records } = state
    if (records.some(record => record.entry.type === 'verify')) {
      state.review = card.audit(records, ({ revision }, reason) => issues.push({ map: card.map, revision, reason }))
    }
  }
  return states
}

const reference = ({ revision, requestId, head, at }) => ({ revision, requestId, head, at })

// Failures and subsequent checks stay in the original run, never as new evidence.
export function libraryEntry(card, records, status) {
  const { id, map, title, criterion, goal, method, action, source, definition } = card
  const history = records.filter(record => record.entry.type !== 'verify').map(record => ({
    ...reference(record), type: record.entry.type, ...(record.entry.replacement && { replacement: record.entry.replacement }),
  }))
  if (card.retiredBy) history.push({ ...reference(card.retiredBy), type: 'retire' })
  const correction = source.entry?.change ?? source.entry?.fix
  return {
    id, map, title, criterion, goal, method, action, source: reference(source),
    scope: 'project', scenario: definition?.entry.input ?? goal, expected: correction ?? definition?.entry.expected ?? goal,
    revision: history.at(-1).revision, status: card.retired ? 'retired' : status, history,
  }
}
