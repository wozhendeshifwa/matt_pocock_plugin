import path from 'node:path'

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
  'swarm-researcher': new Set(),
  'swarm-implementer': new Set(['tdd', 'migrate-to-shoehorn', 'scaffold-exercises', 'setup-pre-commit']),
  'swarm-verifier': new Set(),
  'swarm-standards-reviewer': new Set(),
  'swarm-spec-reviewer': new Set(),
  'swarm-integrator': new Set(),
})

const sha = /^[0-9a-f]{40}$/i

function ownedPath(value) {
  assert(typeof value === 'string' && value.length > 0 && !value.includes('\0'),
    'File ownership needs a repository-relative path')
  const slash = value.replaceAll('\\', '/')
  assert(!slash.startsWith('/') && !/^[a-z]:/i.test(slash) && !slash.includes(':'),
    'File ownership must stay within the workspace')
  const normalized = path.posix.normalize(slash)
  assert(normalized !== '.' && normalized !== '..' && !normalized.startsWith('../'),
    'File ownership must stay within the workspace')
  return normalized
}

function overlaps(first, second) {
  return first === second || first.startsWith(second + '/') || second.startsWith(first + '/')
}

function checkedFiles(files) {
  assert(Array.isArray(files), 'Owned files must be an array')
  const checked = []
  const keys = []
  for (const file of files) {
    const normalized = ownedPath(file)
    const key = normalized.toLowerCase()
    assert(!keys.some(existing => overlaps(existing, key)),
      `File ownership overlaps: ${normalized}`)
    checked.push(normalized)
    keys.push(key)
  }
  return checked
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

export function validateSwarmAdmission({ authorized, decided, editingStreams, verifier } = {}) {
  assert(authorized === true, 'Native swarm requires explicit authorization for this run')
  assert(decided === true, 'Requirements must be decided before native swarm')
  assert(Array.isArray(editingStreams) && editingStreams.length >= 2 && editingStreams.length <= 4,
    'Native swarm requires 2–4 independent editing streams')
  assert(verifier === true, 'Native swarm requires an independent verifier')
  const owned = []
  for (const stream of editingStreams) {
    assert(stream && Array.isArray(stream.files) && stream.files.length > 0, 'Every editing stream needs owned files')
    for (const file of checkedFiles(stream.files)) {
      const key = file.toLowerCase()
      assert(!owned.some(existing => overlaps(existing, key)), `Editing streams overlap: ${file}`)
      owned.push(key)
    }
  }
  return Object.freeze({ admitted: true, streamCount: editingStreams.length })
}

export function validateWorkerPlan({ name, profile, taskSkills = [], baseSha, workspace, files = [], brief, nested = false } = {}) {
  assert(typeof name === 'string' && /^[a-z][a-z0-9-]{1,39}$/.test(name), 'Worker needs a stable public name')
  assert(Object.hasOwn(compatible, profile), 'Unknown or coordinator-only worker profile')
  assert(Array.isArray(taskSkills) && taskSkills.length <= 2 && new Set(taskSkills).size === taskSkills.length,
    'Worker takes zero to two distinct task skills')
  for (const skill of taskSkills) assert(compatible[profile].has(skill), `Incompatible task skill: ${skill}`)
  assert(sha.test(baseSha || ''), 'Worker needs a full base SHA')
  assert(typeof brief === 'string' && brief.trim().length >= 24, 'Worker needs a complete public brief')
  assert(nested === false, 'Workers cannot create nested agents or swarms')
  const author = profile === 'swarm-implementer'
  assert(author ? ['share', 'branch'].includes(workspace) : workspace === 'inherit',
    'Workspace mode is incompatible with worker role')
  const normalizedFiles = checkedFiles(files)
  assert(author ? normalizedFiles.length > 0 : normalizedFiles.length === 0, 'Only implementers own editable files')
  return Object.freeze({ name, profile, taskSkills: [...taskSkills], baseSha, workspace, files: normalizedFiles })
}

export function validateWorkerResult({ profile, scope, baseSha, resultSha, evidence, blockers, nextStep, status } = {}) {
  assert(Object.hasOwn(compatible, profile), 'Unknown worker profile')
  assert(typeof scope === 'string' && scope.trim(), 'Worker result needs its scope')
  assert(sha.test(baseSha || '') && sha.test(resultSha || ''), 'Worker result must name full base and result SHAs')
  assert(['done', 'blocked', 'failed'].includes(status), 'Worker result needs a real status')
  assert(Array.isArray(evidence) && evidence.length > 0 &&
    evidence.every(value => typeof value === 'string' && value.trim()),
    'Worker result needs evidence pointers')
  assert(Array.isArray(blockers) && blockers.every(value => typeof value === 'string' && value.trim()),
    'Worker result needs blockers')
  assert(status !== 'blocked' || blockers.length > 0, 'Blocked result needs at least one blocker')
  assert(status !== 'done' || blockers.length === 0, 'Done result cannot have blockers')
  assert(typeof nextStep === 'string' && nextStep.trim(), 'Worker result needs a next step')
  return Object.freeze({ profile, scope, baseSha, resultSha, evidence: [...evidence],
    blockers: [...blockers], nextStep, status })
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
