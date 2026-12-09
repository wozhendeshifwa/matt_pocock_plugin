import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildPlugin } from '../build.mjs'
import { ORCHESTRATION_PROFILES, TASK_SKILLS, integrationOrder, validateSwarmAdmission, validateWorkerPlan, validateWorkerResult } from '../scripts/orchestration.mjs'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const sha = 'a'.repeat(40)

test('package preserves 31 task skills and separates seven orchestration profiles', async () => {
  const output = await mkdtemp(path.join(os.tmpdir(), 'antigravity-skills-'))
  try {
    await buildPlugin({ root, output })
    const catalog = JSON.parse(await readFile(path.join(output, 'skill-catalog.json'), 'utf8'))
    assert.equal(catalog.taskSkills.length, 31)
    assert.equal(catalog.orchestrationProfiles.length, 7)
    assert.deepEqual(new Set([...TASK_SKILLS, ...ORCHESTRATION_PROFILES]).size, 38)
    assert.deepEqual((await readdir(path.join(output, 'skills'))).sort(), [...TASK_SKILLS, ...ORCHESTRATION_PROFILES].sort())
    for (const name of [...TASK_SKILLS, ...ORCHESTRATION_PROFILES]) {
      const content = await readFile(path.join(output, 'skills', name, 'SKILL.md'), 'utf8')
      assert.match(content, new RegExp(`^---\\nname: ${name}\\n`))
      assert.match(content, /description:/)
      assert.ok(catalog.descriptions[name].en.length > 0)
      assert.ok(catalog.descriptions[name].zh.length > 0)
      assert.ok(catalog.descriptions[name].en.length <= 1024)
    }
    for (const name of [
      'code-review', 'codebase-design', 'diagnosing-bugs', 'handoff', 'implement',
      'implement-spec', 'improve-codebase-architecture', 'research', 'setup-matt-pocock-skills',
      'to-spec', 'to-tickets', 'triage', 'wayfinder',
    ]) {
      assert.match(await readFile(path.join(output, 'skills', name, 'SKILL.md'), 'utf8'), /host-adaptation\.md/)
    }
    assert.match(await readFile(path.join(output, 'scripts/orchestration.mjs'), 'utf8'), /validateWorkerPlan/)
  } finally {
    await rm(output, { recursive: true, force: true })
  }
})

test('swarm admission and worker composition fail closed', () => {
  const streams = [{ files: ['src/a.mjs'] }, { files: ['src/b.mjs'] }]
  assert.deepEqual(validateSwarmAdmission({ authorized: true, decided: true, editingStreams: streams, verifier: true }),
    { admitted: true, streamCount: 2 })
  assert.throws(() => validateSwarmAdmission({ authorized: false, decided: true, editingStreams: streams, verifier: true }), /authorization/)
  assert.throws(() => validateSwarmAdmission({ authorized: true, decided: true, editingStreams: [streams[0], streams[0]], verifier: true }), /overlap/)
  for (const second of ['src/../src/a.mjs', './src/a.mjs', 'SRC/A.MJS', 'src']) {
    assert.throws(() => validateSwarmAdmission({ authorized: true, decided: true,
      editingStreams: [{ files: ['src/a.mjs'] }, { files: [second] }], verifier: true }), /overlap/)
  }
  assert.throws(() => validateSwarmAdmission({ authorized: true, decided: true,
    editingStreams: [{ files: ['src'] }, { files: ['src/a.mjs'] }], verifier: true }), /overlap/)
  for (const outside of ['C:/outside.mjs', 'C:outside.mjs', '/outside.mjs', '../outside.mjs', 'src/../../outside.mjs', '\\\\server\\share\\file.mjs']) {
    assert.throws(() => validateSwarmAdmission({ authorized: true, decided: true,
      editingStreams: [{ files: ['src/a.mjs'] }, { files: [outside] }], verifier: true }), /workspace/)
  }
  const valid = { name: 'impl-a', profile: 'swarm-implementer', taskSkills: ['tdd'], baseSha: sha,
    workspace: 'branch', files: ['src/a.mjs'], brief: 'Implement ticket 1 in src/a.mjs and report tests on main.' }
  assert.equal(validateWorkerPlan(valid).profile, 'swarm-implementer')
  assert.deepEqual(validateWorkerPlan({ ...valid, files: ['src/../src/a.mjs'] }).files, ['src/a.mjs'])
  assert.deepEqual(validateWorkerPlan({ ...valid, files: ['Src/../SRC/A.mjs'] }).files, ['SRC/A.mjs'])
  assert.throws(() => validateWorkerPlan({ ...valid, profile: 'swarm-orchestrator' }), /coordinator-only/)
  assert.throws(() => validateWorkerPlan({ ...valid, profile: 'toString' }), /coordinator-only/)
  assert.throws(() => validateWorkerPlan({ ...valid, taskSkills: ['wayfinder'] }), /Incompatible/)
  assert.throws(() => validateWorkerPlan({ ...valid, taskSkills: ['implement'] }), /Incompatible/)
  assert.throws(() => validateWorkerPlan({ ...valid, taskSkills: ['research'] }), /Incompatible/)
  assert.throws(() => validateWorkerPlan({ ...valid, taskSkills: ['diagnosing-bugs'] }), /Incompatible/)
  assert.throws(() => validateWorkerPlan({ ...valid, workspace: 'inherit' }), /Workspace mode/)
  assert.throws(() => validateWorkerPlan({ ...valid, nested: true }), /nested/)
  const reader = { ...valid, profile: 'swarm-standards-reviewer', taskSkills: [], workspace: 'inherit', files: [] }
  assert.equal(validateWorkerPlan(reader).profile, 'swarm-standards-reviewer')
  assert.throws(() => validateWorkerPlan({ ...reader, taskSkills: ['code-review'] }), /Incompatible/)
  assert.throws(() => validateWorkerPlan({ ...reader, profile: 'swarm-integrator', taskSkills: ['implement-spec'] }), /Incompatible/)
  const done = { profile: 'swarm-verifier', scope: 'issue 149 at integration SHA', baseSha: sha,
    resultSha: sha, status: 'done', evidence: ['test-output.txt'], blockers: [], nextStep: 'integrate' }
  assert.equal(validateWorkerResult(done).status, 'done')
  assert.throws(() => validateWorkerResult({ ...done, resultSha: '' }), /SHAs/)
  assert.throws(() => validateWorkerResult({ ...done, evidence: [] }), /evidence/)
  assert.throws(() => validateWorkerResult({ ...done, scope: '' }), /scope/)
  assert.throws(() => validateWorkerResult({ ...done, blockers: undefined }), /blockers/)
  assert.throws(() => validateWorkerResult({ ...done, nextStep: '' }), /next step/)
  assert.throws(() => validateWorkerResult({ ...done, status: 'blocked' }), /blocker/)
  assert.equal(validateWorkerResult({ ...done, status: 'blocked', blockers: ['test runner unavailable'] }).status, 'blocked')
})

test('integration is dependency-first and stable by ticket number', () => {
  assert.deepEqual(integrationOrder([
    { key: 149, blockedBy: [145] }, { key: 147, blockedBy: [146] },
    { key: 146, blockedBy: [145] }, { key: 145, blockedBy: [] },
  ]), ['145', '146', '149', '147'])
  assert.throws(() => integrationOrder([{ key: 1, blockedBy: [2] }, { key: 2, blockedBy: [1] }]), /cycle/)
})
