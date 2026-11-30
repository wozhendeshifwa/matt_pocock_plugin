import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { confirmWrite, previewWrite } from '../scripts/write-service.mjs'

const exec = promisify(execFile)
async function git(cwd, ...args) { return (await exec('git', args, { cwd })).stdout.trim() }

async function fixture(callback) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'antigravity-write-'))
  const workspace = path.join(root, 'project')
  await mkdir(workspace)
  const view = { conversationId: 'conversation-a', projectId: 'project-a', workspace: await realpath(workspace) }
  try { await callback({ root, view }) } finally { await rm(root, { recursive: true, force: true }) }
}

test('a confirmed Issue change executes once in the verified repository and leaves a redacted audit', async () => fixture(async ({ root, view }) => {
  let issue = { number: 7, title: 'Before' }
  const calls = []
  const run = async (command, argv, cwd) => {
    calls.push({ command, argv, cwd })
    if (command === 'git') return 'https://github.com/example/write-fixture.git\n'
    if (argv[0] === 'api') return JSON.stringify(issue)
    if (argv[0] === 'issue' && argv[1] === 'edit') { issue = { ...issue, title: argv.at(-1) }; return '' }
    throw new Error('Unexpected command')
  }
  const request = { operation: 'issue.edit', input: { issue: 7, title: 'After' } }
  const preview = await previewWrite({ root, view, request, run })
  assert.equal(preview.target, 'example/write-fixture#7')
  assert.deepEqual(preview.changes.title, { before: 'Before', after: 'After' })
  assert.equal(calls.some(call => call.argv.includes('After')), false)
  const result = await confirmWrite({ root, view, confirmationToken: preview.confirmationToken, planHash: preview.planHash, run })
  assert.equal(result.status, 'verified')
  assert.equal(issue.title, 'After')
  await assert.rejects(confirmWrite({ root, view, confirmationToken: preview.confirmationToken, planHash: preview.planHash, run }), /EEXIST/)
  const audit = await readFile(path.join(root, 'audit/write-audit.jsonl'), 'utf8')
  assert.equal(audit.includes('After'), false)
  assert.equal(audit.includes(preview.confirmationToken), false)
  assert.equal(JSON.parse(audit).status, 'verified')
  assert.equal(calls.every(call => call.cwd === view.workspace), true)
}))

test('PR, changed scope, and changed target do not execute', async () => fixture(async ({ root, view }) => {
  let issue = { number: 7, title: 'Before', pull_request: { url: 'https://github.com/example/write-fixture/pull/7' } }
  let writes = 0
  const run = async (command, argv) => {
    if (command === 'git') return 'https://github.com/example/write-fixture.git\n'
    if (argv[0] === 'api') return JSON.stringify(issue)
    writes++
    return ''
  }
  await assert.rejects(previewWrite({ root, view, request: { operation: 'issue.close', input: { issue: 7 } }, run }), /PR writes/)
  delete issue.pull_request
  const preview = await previewWrite({ root, view, request: { operation: 'issue.close', input: { issue: 7 } }, run })
  await assert.rejects(confirmWrite({ root, view: { ...view, projectId: 'project-b' }, confirmationToken: preview.confirmationToken, planHash: preview.planHash, run }), /scope changed/)
  const next = await previewWrite({ root, view, request: { operation: 'issue.close', input: { issue: 7 } }, run })
  issue = { ...issue, title: 'Changed elsewhere' }
  const result = await confirmWrite({ root, view, confirmationToken: next.confirmationToken, planHash: next.planHash, run })
  assert.equal(result.status, 'rejected')
  assert.match(result.detail, /Target changed/)
  assert.equal(writes, 0)
}))

test('Git paths stay in the bound worktree and refspecs reject force syntax', async () => fixture(async ({ root, view }) => {
  const run = async (_command, argv) => argv.includes('status') ? '## main\n' : 'https://github.com/example/write-fixture.git\n'
  await assert.rejects(previewWrite({ root, view, request: { operation: 'git.stage', input: { paths: ['../outside'] } }, run }), /Path leaves project/)
  await assert.rejects(previewWrite({ root, view, request: { operation: 'git.push', input: { localBranch: 'main', remoteBranch: '+main' } }, run }), /Invalid ref/)
  const preview = await previewWrite({ root, view, request: { operation: 'git.fetch', input: { remote: 'origin' } }, run })
  assert.equal(preview.operation, 'git.fetch')
}))

test('temp Git repository stages, commits, and pushes one confirmed ref to a bare remote', async () => fixture(async ({ root, view }) => {
  const remote = path.join(root, 'remote.git')
  await git(root, 'init', '--bare', remote)
  await git(view.workspace, 'init', '-b', 'fixture')
  await git(view.workspace, 'config', 'user.name', 'Fixture')
  await git(view.workspace, 'config', 'user.email', 'fixture@example.invalid')
  await git(view.workspace, 'remote', 'add', 'origin', remote)
  await writeFile(path.join(view.workspace, 'sample.txt'), 'sample\n')
  const dataRoot = path.join(root, 'binding-v1')
  for (const request of [
    { operation: 'git.stage', input: { paths: ['sample.txt'] } },
    { operation: 'git.commit', input: { message: 'Fixture commit' } },
    { operation: 'git.push', input: { localBranch: 'fixture', remoteBranch: 'fixture' } },
  ]) {
    const preview = await previewWrite({ root: dataRoot, view, request })
    const result = await confirmWrite({ root: dataRoot, view,
      confirmationToken: preview.confirmationToken, planHash: preview.planHash })
    assert.equal(result.status, 'verified', `${request.operation}: ${result.detail}`)
  }
  assert.equal(await git(remote, 'rev-parse', 'refs/heads/fixture'), await git(view.workspace, 'rev-parse', 'HEAD'))
}))

test('local settings write keeps a recoverable prior version and reads the saved value', async () => fixture(async ({ root, view }) => {
  const file = path.join(root, 'settings.json')
  const first = await previewWrite({ root: path.join(root, 'binding-v1'), view,
    request: { operation: 'local.settings', input: { value: { locale: 'zh' } } } })
  const written = await confirmWrite({ root: path.join(root, 'binding-v1'), view,
    confirmationToken: first.confirmationToken, planHash: first.planHash })
  assert.equal(written.status, 'verified')
  assert.equal(JSON.parse(await readFile(file, 'utf8')).locale, 'zh')
  const second = await previewWrite({ root: path.join(root, 'binding-v1'), view,
    request: { operation: 'local.settings', input: { value: { locale: 'en' } } } })
  const secondResult = await confirmWrite({ root: path.join(root, 'binding-v1'), view,
    confirmationToken: second.confirmationToken, planHash: second.planHash })
  assert.equal(JSON.parse(await readFile(file, 'utf8')).locale, 'en')
  assert.equal(JSON.parse(await readFile(`${file}.bak-${(await import('node:crypto')).createHash('sha256').update(second.confirmationToken).digest('hex')}`, 'utf8')).locale, 'zh')
  assert.equal(secondResult.backupPath.endsWith('.json.bak-' + (await import('node:crypto')).createHash('sha256').update(second.confirmationToken).digest('hex')), true)
  const restored = await previewWrite({ root: path.join(root, 'binding-v1'), view,
    request: { operation: 'local.restore', input: { kind: 'settings', backupKey: secondResult.backupPath.split('.bak-').at(-1) } } })
  assert.equal((await confirmWrite({ root: path.join(root, 'binding-v1'), view,
    confirmationToken: restored.confirmationToken, planHash: restored.planHash })).status, 'verified')
  assert.equal(JSON.parse(await readFile(file, 'utf8')).locale, 'zh')
}))

test('diagnostic log clear keeps a backup and skill maintenance copies the fixed catalog', async () => fixture(async ({ root, view }) => {
  const bindingRoot = path.join(root, 'binding-v1')
  const logs = path.join(root, 'logs')
  await mkdir(logs)
  await writeFile(path.join(logs, 'diagnostic.log'), 'existing data')
  const clear = await previewWrite({ root: bindingRoot, view, request: { operation: 'local.logClear' } })
  assert.equal((await confirmWrite({ root: bindingRoot, view, confirmationToken: clear.confirmationToken, planHash: clear.planHash })).status, 'verified')
  assert.deepEqual(await readdir(logs), [])
  assert.equal(await readFile(path.join(root, `logs.bak-${(await import('node:crypto')).createHash('sha256').update(clear.confirmationToken).digest('hex')}`, 'diagnostic.log'), 'utf8'), 'existing data')
  const skills = await previewWrite({ root: bindingRoot, view, request: { operation: 'skill.maintain' } })
  assert.equal((await confirmWrite({ root: bindingRoot, view, confirmationToken: skills.confirmationToken, planHash: skills.planHash })).status, 'verified')
  assert.equal((await readdir(path.join(root, 'skill-library'), { withFileTypes: true })).filter(entry => entry.isDirectory()).length, 31)
  const secondSkills = await previewWrite({ root: bindingRoot, view, request: { operation: 'skill.maintain' } })
  const replaced = await confirmWrite({ root: bindingRoot, view, confirmationToken: secondSkills.confirmationToken, planHash: secondSkills.planHash })
  const rollback = await previewWrite({ root: bindingRoot, view,
    request: { operation: 'skill.rollback', input: { backupKey: replaced.backupPath.split('.bak-').at(-1) } } })
  assert.equal((await confirmWrite({ root: bindingRoot, view, confirmationToken: rollback.confirmationToken, planHash: rollback.planHash })).status, 'verified')
}))
