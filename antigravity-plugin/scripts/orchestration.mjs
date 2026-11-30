export const TASK_SKILLS = Object.freeze([
  'ask-matt', 'code-review', 'codebase-design', 'diagnosing-bugs',
  'domain-modeling', 'grill-me', 'grill-with-docs', 'grilling', 'handoff',
  'implement', 'implement-spec', 'improve-codebase-architecture', 'pr',
  'prototype', 'research', 'retro', 'setup-matt-pocock-skills', 'tdd',
  'teach', 'to-questionnaire', 'to-spec', 'to-tickets', 'triage', 'wait-what',
  'wayfinder', 'wizard', 'writing-for-agents', 'git-guardrails-claude-code',
  'migrate-to-shoehorn', 'scaffold-exercises', 'setup-pre-commit',
])

export const ORCHESTRATION_PROFILES = Object.freeze([
  'swarm-orchestrator', 'swarm-researcher', 'swarm-implementer',
  'swarm-verifier', 'swarm-standards-reviewer', 'swarm-spec-reviewer',
  'swarm-integrator',
])

const compatible = Object.freeze({
  'swarm-researcher': new Set(['research', 'diagnosing-bugs']),
  'swarm-implementer': new Set(['implement', 'tdd', 'diagnosing-bugs', 'migrate-to-shoehorn', 'scaffold-exercises', 'setup-pre-commit']),
  'swarm-verifier': new Set(['tdd', 'code-review']),
  'swarm-standards-reviewer': new Set(['code-review']),
  'swarm-spec-reviewer': new Set(['code-review']),
  'swarm-integrator': new Set(['implement-spec', 'code-review']),
})

const sha = /^[0-9a-f]{40}$/i
const normalPath = value => String(value || '').replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/$/, '')

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

export function validateSwarmAdmission({ authorized, decided, editingStreams, verifier } = {}) {
  assert(authorized === true, 'Native swarm requires explicit authorization for this run')
  assert(decided === true, 'Requirements must be decided before native swarm')
  assert(Array.isArray(editingStreams) && editingStreams.length >= 2 && editingStreams.length <= 4,
    'Native swarm requires 2–4 independent editing streams')
  assert(verifier === true, 'Native swarm requires an independent verifier')
  const owned = new Set()
  for (const stream of editingStreams) {
    assert(stream && Array.isArray(stream.files) && stream.files.length > 0, 'Every editing stream needs owned files')
    for (const file of stream.files) {
      const path = normalPath(file)
      assert(path && !path.startsWith('../') && !path.startsWith('/'), 'File ownership must be repository relative')
      assert(!owned.has(path), `Editing streams overlap: ${path}`)
      owned.add(path)
    }
  }
  return Object.freeze({ admitted: true, streamCount: editingStreams.length })
}

export function validateWorkerPlan({ name, profile, taskSkills = [], baseSha, workspace, files = [], brief, nested = false } = {}) {
  assert(typeof name === 'string' && /^[a-z][a-z0-9-]{1,39}$/.test(name), 'Worker needs a stable public name')
  assert(profile in compatible, 'Unknown or coordinator-only worker profile')
  assert(Array.isArray(taskSkills) && taskSkills.length <= 2 && new Set(taskSkills).size === taskSkills.length,
    'Worker takes zero to two distinct task skills')
  for (const skill of taskSkills) assert(compatible[profile].has(skill), `Incompatible task skill: ${skill}`)
  assert(sha.test(baseSha || ''), 'Worker needs a full base SHA')
  assert(typeof brief === 'string' && brief.trim().length >= 24, 'Worker needs a complete public brief')
  assert(nested === false, 'Workers cannot create nested agents or swarms')
  const author = profile === 'swarm-implementer'
  assert(author ? ['share', 'branch'].includes(workspace) : workspace === 'inherit',
    'Workspace mode is incompatible with worker role')
  assert(author ? files.length > 0 : files.length === 0, 'Only implementers own editable files')
  return Object.freeze({ name, profile, taskSkills: [...taskSkills], baseSha, workspace, files: [...files] })
}

export function validateWorkerResult({ profile, baseSha, resultSha, evidence, status } = {}) {
  assert(profile in compatible, 'Unknown worker profile')
  assert(sha.test(baseSha || '') && sha.test(resultSha || ''), 'Worker result must name full base and result SHAs')
  assert(['done', 'blocked', 'failed'].includes(status), 'Worker result needs a real status')
  assert(Array.isArray(evidence) && evidence.every(value => typeof value === 'string' && value.trim()),
    'Worker result needs evidence pointers')
  return Object.freeze({ profile, baseSha, resultSha, evidence: [...evidence], status })
}

export function integrationOrder(tickets) {
  assert(Array.isArray(tickets), 'Tickets must be an array')
  const entries = new Map(tickets.map(ticket => [String(ticket.key), ticket]))
  assert(entries.size === tickets.length, 'Ticket keys must be unique')
  const remaining = new Set(entries.keys())
  const order = []
  while (remaining.size) {
    const ready = [...remaining].filter(key => (entries.get(key).blockedBy || []).every(dep => !remaining.has(String(dep))))
    assert(ready.length > 0, 'Ticket dependency cycle')
    ready.sort((a, b) => Number(a) - Number(b) || a.localeCompare(b))
    for (const key of ready) { order.push(key); remaining.delete(key) }
  }
  return order
}
