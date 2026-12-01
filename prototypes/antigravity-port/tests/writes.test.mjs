import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { readProject } from '../scripts/project-read.mjs'
import { confirmWrite, defaultRun, previewWrite, reconcileWrite } from '../scripts/write-service.mjs'

const packageRoot = fileURLToPath(new URL('../../../antigravity-plugin/', import.meta.url))

const exec = promisify(execFile)
async function git(cwd, ...args) { return (await exec('git', args, { cwd })).stdout.trim() }
const sha256 = value => createHash('sha256').update(value).digest('hex')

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
    if (command === 'git') return argv.includes('--show-toplevel') ? view.workspace : 'https://github.com/example/write-fixture.git\n'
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
    if (command === 'git') return argv.includes('--show-toplevel') ? view.workspace : 'https://github.com/example/write-fixture.git\n'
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

test('unknown Issue result blocks reload and read-only reconciliation releases the target', async () => fixture(async ({ root, view }) => {
  let issue = { number: 7, title: 'Before' }
  let failReadback = false
  let writes = 0
  const run = async (command, argv) => {
    if (command === 'git') return argv.includes('--show-toplevel') ? view.workspace : 'https://github.com/example/write-fixture.git\n'
    if (argv[0] === 'api') {
      if (failReadback) { failReadback = false; throw new Error('Temporary read failure') }
      return JSON.stringify(issue)
    }
    if (argv[0] === 'issue' && argv[1] === 'edit') { writes++; issue = { ...issue, title: 'After' }; failReadback = true; return '' }
    throw new Error('Unexpected command')
  }
  const request = { operation: 'issue.edit', input: { issue: 7, title: 'After' } }
  const preview = await previewWrite({ root, view, request, run })
  const uncertain = await confirmWrite({ root, view, confirmationToken: preview.confirmationToken, planHash: preview.planHash, run })
  assert.equal(uncertain.status, 'unknown')
  const blocked = await previewWrite({ root, view, request, run })
  assert.equal(blocked.status, 'blocked')
  assert.equal(blocked.operationId, uncertain.operationId)
  const otherConversation = await previewWrite({ root, view: { ...view, conversationId: 'conversation-b' }, request, run })
  assert.equal(otherConversation.status, 'blocked')
  assert.equal(otherConversation.operationId, null)
  assert.equal(writes, 1)
  const checked = await reconcileWrite({ root, view, operationId: uncertain.operationId, run })
  assert.equal(checked.status, 'verified')
  assert.equal((await previewWrite({ root, view, request, run })).operation, 'issue.edit')
  assert.equal(writes, 1)
}))

test('Issue progress changes only the Deck body section and reads it back', async () => fixture(async ({ root, view }) => {
  let issue = { number: 7, body: 'Intro\n\n## 进度：40%\n\nold\n\n## 验收\n\nkeep' }
  const run = async (command, argv) => {
    if (command === 'git') return argv.includes('--show-toplevel') ? view.workspace : 'https://github.com/example/write-fixture.git\n'
    if (argv[0] === 'api') return JSON.stringify(issue)
    if (argv[0] === 'issue' && argv[1] === 'edit') { issue = { ...issue, body: argv.at(-1) }; return '' }
    throw new Error('Unexpected command')
  }
  const preview = await previewWrite({ root, view, request: { operation: 'issue.progress', input: { issue: 7, progress: '80% done' } }, run })
  assert.match(preview.changes.body.after, /## 进度\n\n80% done/)
  assert.equal((await confirmWrite({ root, view, confirmationToken: preview.confirmationToken, planHash: preview.planHash, run })).status, 'verified')
  assert.equal((issue.body.match(/## 进度/g) ?? []).length, 1)
  assert.match(issue.body, /## 验收\n\nkeep/)
}))

test('map create reports completed steps when a later relationship fails and keeps a persistent block', async () => fixture(async ({ root, view }) => {
  let created = false
  const run = async (command, argv) => {
    if (command === 'git') return argv.includes('--show-toplevel') ? view.workspace : 'https://github.com/example/write-fixture.git\n'
    if (argv[0] === 'api' && argv[1] === 'repos/example/write-fixture') return JSON.stringify({ full_name: 'example/write-fixture' })
    if (argv[0] === 'api') return JSON.stringify({ title: 'Map', body: 'Plan' })
    if (argv[0] === 'issue' && argv[1] === 'create') { created = true; return 'https://github.com/example/write-fixture/issues/8\n' }
    if (argv[0] === 'issue' && argv[1] === 'edit') throw new Error('Relationship unavailable')
    throw new Error('Unexpected command')
  }
  await assert.rejects(previewWrite({ root, view, request: { operation: 'map.create', input: { title: 'Map', body: 'Plan', parent: 7, labels: [] } }, run }), /role label/)
  await assert.rejects(previewWrite({ root, view, request: { operation: 'map.create', input: { title: 'Map', body: 'Plan', labels: ['wayfinder:task'] } }, run }), /role label/)
  const request = { operation: 'map.create', input: { title: 'Map', body: 'Plan', parent: 7, labels: ['wayfinder:task'] } }
  const preview = await previewWrite({ root, view, request, run })
  const result = await confirmWrite({ root, view, confirmationToken: preview.confirmationToken, planHash: preview.planHash, run })
  assert.equal(created, true)
  assert.equal(result.status, 'partial')
  assert.deepEqual(result.completed, ['create'])
  assert.equal((await previewWrite({ root, view, request, run })).status, 'blocked')
}))

test('dependency readback accepts the GitHub blockedBy nodes shape', async () => fixture(async ({ root, view }) => {
  const issue = { number: 7, title: 'Issue' }
  let blockedBy = { nodes: [], totalCount: 0 }
  const run = async (command, argv) => {
    if (command === 'git') return argv.includes('--show-toplevel') ? view.workspace : 'https://github.com/example/write-fixture.git\n'
    if (argv[0] === 'api') return JSON.stringify(issue)
    if (argv[0] === 'issue' && argv[1] === 'view') return JSON.stringify({ blockedBy })
    if (argv[0] === 'issue' && argv[1] === 'edit') { blockedBy = { nodes: [{ number: 8 }], totalCount: 1 }; return '' }
    throw new Error('Unexpected command')
  }
  const preview = await previewWrite({ root, view, request: { operation: 'issue.dependency.add', input: { issue: 7, blocker: 8 } }, run })
  assert.equal((await confirmWrite({ root, view, confirmationToken: preview.confirmationToken, planHash: preview.planHash, run })).status, 'verified')
}))

test('first publication separates repository creation, origin configuration, and explicit branch push', async () => fixture(async ({ root, view }) => {
  let created = false
  const repo = 'example/new-fixture'
  const run = async (command, argv, cwd) => {
    if (command === 'gh' && argv[0] === 'api') {
      if (!created) throw new Error('gh failed (HTTP 404)')
      return JSON.stringify({ full_name: repo, private: true, html_url: `https://github.com/${repo}`,
        created_at: new Date().toISOString() })
    }
    if (command === 'gh' && argv[0] === 'repo' && argv[1] === 'create') { created = true; return `https://github.com/${repo}\n` }
    return defaultRun(command, argv, cwd)
  }
  const dataRoot = path.join(root, 'binding-v1')
  const init = await previewWrite({ root: dataRoot, view, request: { operation: 'git.init', input: { branch: 'fixture' } }, run })
  const initialized = await confirmWrite({ root: dataRoot, view, confirmationToken: init.confirmationToken, planHash: init.planHash, run })
  assert.equal(initialized.status, 'verified')
  assert.deepEqual(initialized.evidence, { branch: 'fixture', headExists: false })
  await assert.rejects(previewWrite({ root: dataRoot, view,
    request: { operation: 'git.publishCreate', input: { repository: repo, visibility: 'private' } }, run }), /git failed/)
  await git(view.workspace, 'config', 'user.name', 'Fixture')
  await git(view.workspace, 'config', 'user.email', 'fixture@example.invalid')
  await writeFile(path.join(view.workspace, 'README.md'), 'fixture\n')
  await git(view.workspace, 'add', 'README.md')
  await git(view.workspace, 'commit', '-m', 'Initial fixture commit')
  const create = await previewWrite({ root: dataRoot, view, request: { operation: 'git.publishCreate', input: { repository: repo, visibility: 'private' } }, run })
  assert.equal(create.destructive, true)
  assert.equal((await confirmWrite({ root: dataRoot, view, confirmationToken: create.confirmationToken, planHash: create.planHash, run })).status, 'verified')
  const origin = await previewWrite({ root: dataRoot, view, request: { operation: 'git.publishOrigin', input: { repository: repo } }, run })
  assert.equal((await confirmWrite({ root: dataRoot, view, confirmationToken: origin.confirmationToken, planHash: origin.planHash, run })).status, 'verified')
  assert.equal(await git(view.workspace, 'remote', 'get-url', 'origin'), `https://github.com/${repo}.git`)
}))

test('Git paths stay in the bound worktree and refspecs reject force syntax', async () => fixture(async ({ root, view }) => {
  const run = async (_command, argv) => argv.includes('--show-toplevel') ? view.workspace : argv.includes('status') ? '## main\n' : 'https://github.com/example/write-fixture.git\n'
  await assert.rejects(previewWrite({ root, view, request: { operation: 'git.stage', input: { paths: ['../outside'] } }, run }), /Path leaves project/)
  await assert.rejects(previewWrite({ root, view, request: { operation: 'git.push', input: { localBranch: 'main', remoteBranch: '+main' } }, run }), /Invalid ref/)
  const preview = await previewWrite({ root, view, request: { operation: 'git.fetch', input: { remote: 'origin' } }, run })
  assert.equal(preview.operation, 'git.fetch')
}))

test('a verified subdirectory cannot inherit the parent Git repository for writes', async () => fixture(async ({ root, view }) => {
  await git(view.workspace, 'init', '-b', 'fixture')
  const child = path.join(view.workspace, 'child')
  await mkdir(child)
  const nested = { ...view, workspace: await realpath(child) }
  await assert.rejects(previewWrite({ root, view: nested, request: { operation: 'git.commit', input: { message: 'Nope' } } }), /not the Git root/)
  await assert.rejects(previewWrite({ root, view: nested, request: { operation: 'issue.close', input: { issue: 7 } } }), /not the Git root/)
}))

test('temp Git repository stages, commits, pushes, unstages, fetches, and fast-forward pulls', async () => fixture(async ({ root, view }) => {
  const remote = path.join(root, 'remote.git')
  await git(root, 'init', '--bare', remote)
  await git(view.workspace, 'init', '-b', 'fixture')
  await git(view.workspace, 'config', 'user.name', 'Fixture')
  await git(view.workspace, 'config', 'user.email', 'fixture@example.invalid')
  await git(view.workspace, 'remote', 'add', 'origin', remote)
  await writeFile(path.join(view.workspace, 'sample.txt'), 'sample\n')
  const dataRoot = path.join(root, 'binding-v1')
  async function perform(request) {
    const preview = await previewWrite({ root: dataRoot, view, request })
    const result = await confirmWrite({ root: dataRoot, view,
      confirmationToken: preview.confirmationToken, planHash: preview.planHash })
    assert.equal(result.status, 'verified', `${request.operation}: ${result.detail}`)
  }
  for (const request of [
    { operation: 'git.stage', input: { paths: ['sample.txt'] } },
    { operation: 'git.commit', input: { message: 'Fixture commit' } },
    { operation: 'git.publishPush', input: { localBranch: 'fixture', remoteBranch: 'fixture' } },
  ]) {
    await perform(request)
  }
  assert.equal(await git(remote, 'rev-parse', 'refs/heads/fixture'), await git(view.workspace, 'rev-parse', 'HEAD'))
  await writeFile(path.join(view.workspace, 'extra.txt'), 'unstage me\n')
  await perform({ operation: 'git.stage', input: { paths: ['extra.txt'] } })
  await perform({ operation: 'git.unstage', input: { paths: ['extra.txt'] } })
  assert.equal(await git(view.workspace, 'diff', '--cached', '--name-only'), '')
  await git(remote, 'symbolic-ref', 'HEAD', 'refs/heads/fixture')
  const peer = path.join(root, 'peer')
  await git(root, 'clone', remote, peer)
  await git(peer, 'config', 'user.name', 'Fixture')
  await git(peer, 'config', 'user.email', 'fixture@example.invalid')
  await writeFile(path.join(peer, 'peer.txt'), 'new remote commit\n')
  await git(peer, 'add', 'peer.txt')
  await git(peer, 'commit', '-m', 'Peer commit')
  await git(peer, 'push', 'origin', 'fixture')
  const peerHead = await git(peer, 'rev-parse', 'HEAD')
  await perform({ operation: 'git.fetch', input: { remote: 'origin' } })
  await perform({ operation: 'git.pull', input: { remote: 'origin', remoteBranch: 'fixture' } })
  assert.equal(await git(view.workspace, 'rev-parse', 'HEAD'), peerHead)
}))

test('local settings write keeps a recoverable prior version and reads the saved value', async () => fixture(async ({ root, view }) => {
  const file = path.join(root, 'settings.json')
  const first = await previewWrite({ root: path.join(root, 'binding-v1'), view,
    request: { operation: 'local.settings', input: { value: { locale: 'zh' } } } })
  assert.equal(first.destructive, false)
  assert.match(first.changes.impact, /创建设置文件/)
  assert.match(first.changes.recovery, /无设置文件/)
  const written = await confirmWrite({ root: path.join(root, 'binding-v1'), view,
    confirmationToken: first.confirmationToken, planHash: first.planHash })
  assert.equal(written.status, 'verified')
  assert.equal(JSON.parse(await readFile(file, 'utf8')).locale, 'zh')
  const second = await previewWrite({ root: path.join(root, 'binding-v1'), view,
    request: { operation: 'local.settings', input: { value: { locale: 'en' } } } })
  assert.equal(JSON.parse(second.changes.before).locale, 'zh')
  assert.equal(second.destructive, true)
  assert.match(second.changes.impact, /覆盖/)
  assert.match(second.changes.recovery, /备份/)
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

test('first settings write can restore absence and preserves the new settings as a backup', async () => fixture(async ({ root, view }) => {
  const bindingRoot = path.join(root, 'binding-v1')
  const file = path.join(root, 'settings.json')
  const first = await previewWrite({ root: bindingRoot, view,
    request: { operation: 'local.settings', input: { value: { locale: 'en' } } } })
  const written = await confirmWrite({ root: bindingRoot, view,
    confirmationToken: first.confirmationToken, planHash: first.planHash })
  assert.equal(written.status, 'verified')
  assert.deepEqual(await readdir(written.backupPath), [])
  const listed = await readProject(view, { kind: 'settings' }, { pluginDataRoot: bindingRoot })
  assert.deepEqual(listed.backups.map(entry => [entry.path, entry.state]), [[written.backupPath, 'absent']])
  const restore = await previewWrite({ root: bindingRoot, view,
    request: { operation: 'local.restore', input: { kind: 'settings', backupKey: written.backupPath.split('.bak-').at(-1) } } })
  assert.equal(restore.changes.restoreState, 'absent')
  const restored = await confirmWrite({ root: bindingRoot, view,
    confirmationToken: restore.confirmationToken, planHash: restore.planHash })
  assert.equal(restored.status, 'verified')
  await assert.rejects(stat(file), { code: 'ENOENT' })
  assert.equal(JSON.parse(await readFile(restored.backupPath, 'utf8')).locale, 'en')
  const backups = await readProject(view, { kind: 'settings' }, { pluginDataRoot: bindingRoot })
  assert.deepEqual(backups.backups.map(entry => entry.state).sort(), ['absent', 'present'])
  const recover = await previewWrite({ root: bindingRoot, view,
    request: { operation: 'local.restore', input: { kind: 'settings', backupKey: restored.backupPath.split('.bak-').at(-1) } } })
  assert.equal((await confirmWrite({ root: bindingRoot, view,
    confirmationToken: recover.confirmationToken, planHash: recover.planHash })).status, 'verified')
  assert.equal(JSON.parse(await readFile(file, 'utf8')).locale, 'en')
}))

test('settings absence restore rejects target and backup changes after preview', async () => fixture(async ({ root, view }) => {
  const bindingRoot = path.join(root, 'binding-v1')
  const file = path.join(root, 'settings.json')
  const first = await previewWrite({ root: bindingRoot, view,
    request: { operation: 'local.settings', input: { value: { locale: 'en' } } } })
  const written = await confirmWrite({ root: bindingRoot, view,
    confirmationToken: first.confirmationToken, planHash: first.planHash })
  const request = { operation: 'local.restore', input: { kind: 'settings', backupKey: written.backupPath.split('.bak-').at(-1) } }
  const changedTarget = await previewWrite({ root: bindingRoot, view, request })
  await writeFile(file, '{"locale":"zh"}\n')
  const rejectedTarget = await confirmWrite({ root: bindingRoot, view,
    confirmationToken: changedTarget.confirmationToken, planHash: changedTarget.planHash })
  assert.equal(rejectedTarget.status, 'rejected')
  assert.equal(JSON.parse(await readFile(file, 'utf8')).locale, 'zh')
  const changedBackup = await previewWrite({ root: bindingRoot, view, request })
  await writeFile(path.join(written.backupPath, 'tampered'), 'tampered')
  const rejectedBackup = await confirmWrite({ root: bindingRoot, view,
    confirmationToken: changedBackup.confirmationToken, planHash: changedBackup.planHash })
  assert.equal(rejectedBackup.status, 'rejected')
  assert.equal(JSON.parse(await readFile(file, 'utf8')).locale, 'zh')
}))

test('first settings write does not replace a file created after preview', async () => fixture(async ({ root, view }) => {
  const bindingRoot = path.join(root, 'binding-v1')
  const file = path.join(root, 'settings.json')
  const preview = await previewWrite({ root: bindingRoot, view,
    request: { operation: 'local.settings', input: { value: { locale: 'en' } } } })
  await writeFile(file, '{}')
  const result = await confirmWrite({ root: bindingRoot, view,
    confirmationToken: preview.confirmationToken, planHash: preview.planHash })
  assert.equal(result.status, 'rejected')
  assert.equal(await readFile(file, 'utf8'), '{}')
}))

test('settings update and restore compete for one target lock', async () => fixture(async ({ root, view }) => {
  const bindingRoot = path.join(root, 'binding-v1')
  const file = path.join(root, 'settings.json')
  const backupKey = 'a'.repeat(64)
  await writeFile(file, '{"locale":"original"}\n')
  await writeFile(`${file}.bak-${backupKey}`, '{"locale":"restored"}\n')
  const update = await previewWrite({ root: bindingRoot, view,
    request: { operation: 'local.settings', input: { value: { locale: 'updated' } } } })
  const restore = await previewWrite({ root: bindingRoot, view,
    request: { operation: 'local.restore', input: { kind: 'settings', backupKey } } })
  const confirm = preview => confirmWrite({ root: bindingRoot, view,
    confirmationToken: preview.confirmationToken, planHash: preview.planHash })
  const results = await Promise.allSettled([confirm(update), confirm(restore)])
  assert.equal(results.filter(result => result.status === 'fulfilled' && result.value.status === 'verified').length, 1)
  assert.equal(results.filter(result => result.status === 'rejected' && /EEXIST/.test(result.reason.message)).length, 1)
  const winner = results[0].status === 'fulfilled' ? 'updated' : 'restored'
  assert.equal(JSON.parse(await readFile(file, 'utf8')).locale, winner)
  const lockKey = sha256(`local.target\0${process.platform === 'win32' ? file.toLowerCase() : file}`)
  await mkdir(path.join(bindingRoot, 'write-active'), { recursive: true })
  await writeFile(path.join(bindingRoot, 'write-active', `${lockKey}.json`), JSON.stringify({ operationId: 'active', view: sha256(`${view.conversationId}\0${view.projectId}\0${view.workspace}`) }))
  const blocked = await previewWrite({ root: bindingRoot, view,
    request: { operation: 'local.restore', input: { kind: 'settings', backupKey } } })
  assert.equal(blocked.status, 'blocked')
}))

test('different project views sharing a plugin root serialize local writes by physical target', async () => fixture(async ({ root, view }) => {
  const bindingRoot = path.join(root, 'binding-v1')
  const otherWorkspace = path.join(root, 'project-b')
  await mkdir(otherWorkspace)
  const otherView = { conversationId: 'conversation-b', projectId: 'project-b', workspace: await realpath(otherWorkspace) }
  const file = path.join(root, 'settings.json')
  const backupKey = 'd'.repeat(64)
  await writeFile(file, '{"locale":"original"}\n')
  await writeFile(`${file}.bak-${backupKey}`, '{"locale":"restored"}\n')
  const updateRequest = { operation: 'local.settings', input: { value: { locale: 'updated' } } }
  const restoreRequest = { operation: 'local.restore', input: { kind: 'settings', backupKey } }
  const update = await previewWrite({ root: bindingRoot, view, request: updateRequest })
  const restore = await previewWrite({ root: bindingRoot, view: otherView, request: restoreRequest })
  const confirm = (selectedView, preview) => confirmWrite({ root: bindingRoot, view: selectedView,
    confirmationToken: preview.confirmationToken, planHash: preview.planHash })
  const results = await Promise.allSettled([confirm(view, update), confirm(otherView, restore)])
  assert.equal(results.filter(result => result.status === 'fulfilled' && result.value.status === 'verified').length, 1)
  assert.equal(results.filter(result => result.status === 'rejected' && /EEXIST/.test(result.reason.message)).length, 1)
  const winner = results[0].status === 'fulfilled' ? 'updated' : 'restored'
  assert.equal(JSON.parse(await readFile(file, 'utf8')).locale, winner)

  await mkdir(path.join(bindingRoot, 'write-active'), { recursive: true })
  for (const [operation, target, input] of [
    ['local.settings', file, { value: { locale: 'later' } }],
    ['local.logSwitch', path.join(root, 'log-switch.json'), { value: { enabled: true } }],
    ['local.handoff', path.join(root, 'handoff.json'), { value: { enabled: true } }],
    ['local.logClear', path.join(root, 'logs'), undefined],
  ]) {
    const request = { operation, ...(input ? { input } : {}) }
    const owner = await previewWrite({ root: bindingRoot, view, request })
    assert.ok(owner.confirmationToken)
    const lockKey = sha256(`local.target\0${process.platform === 'win32' ? target.toLowerCase() : target}`)
    const activeFile = path.join(bindingRoot, 'write-active', `${lockKey}.json`)
    await writeFile(activeFile, JSON.stringify({ operationId: 'held-by-a', view: sha256(`${view.conversationId}\0${view.projectId}\0${view.workspace}`) }))
    const blocked = await previewWrite({ root: bindingRoot, view: otherView, request })
    assert.equal(blocked.status, 'blocked', operation)
    assert.equal(blocked.operationId, null, operation)
    await rm(activeFile)
  }

  const projectRequest = { operation: 'local.labelColors', input: { value: { review: '#fff' } } }
  const projectTarget = path.join(view.workspace, 'docs/agents/label-colors.json')
  const projectLock = sha256(`local.target\0${process.platform === 'win32' ? projectTarget.toLowerCase() : projectTarget}`)
  await writeFile(path.join(bindingRoot, 'write-active', `${projectLock}.json`), JSON.stringify({ operationId: 'held-by-a', view: sha256(`${view.conversationId}\0${view.projectId}\0${view.workspace}`) }))
  const separate = await previewWrite({ root: bindingRoot, view: otherView, request: projectRequest })
  assert.ok(separate.confirmationToken)
}))

test('a real settings file equal to the old absence marker is backed up and restored byte for byte', async () => fixture(async ({ root, view }) => {
  const bindingRoot = path.join(root, 'binding-v1')
  const file = path.join(root, 'settings.json')
  const original = Buffer.from('managed-settings:absent\n')
  await writeFile(file, original)
  const preview = await previewWrite({ root: bindingRoot, view,
    request: { operation: 'local.settings', input: { value: { locale: 'en' } } } })
  const written = await confirmWrite({ root: bindingRoot, view,
    confirmationToken: preview.confirmationToken, planHash: preview.planHash })
  assert.equal(written.status, 'verified')
  assert.deepEqual(await readFile(written.backupPath), original)
  const listed = await readProject(view, { kind: 'settings' }, { pluginDataRoot: bindingRoot })
  assert.equal(listed.backups.find(entry => entry.path === written.backupPath)?.state, 'present')
  const restore = await previewWrite({ root: bindingRoot, view,
    request: { operation: 'local.restore', input: { kind: 'settings', backupKey: written.backupPath.split('.bak-').at(-1) } } })
  assert.notEqual(restore.changes.restoreState, 'absent')
  assert.equal((await confirmWrite({ root: bindingRoot, view,
    confirmationToken: restore.confirmationToken, planHash: restore.planHash })).status, 'verified')
  assert.deepEqual(await readFile(file), original)
}))

test('ordinary restore refuses a backup rewritten or removed after preview', async () => fixture(async ({ root, view }) => {
  const bindingRoot = path.join(root, 'binding-v1')
  const file = path.join(root, 'settings.json')
  const backupKey = 'b'.repeat(64)
  const backup = `${file}.bak-${backupKey}`
  await writeFile(file, '{"locale":"current"}\n')
  await writeFile(backup, '{"locale":"saved"}\n')
  const request = { operation: 'local.restore', input: { kind: 'settings', backupKey } }
  const changed = await previewWrite({ root: bindingRoot, view, request })
  await writeFile(backup, '{"locale":"changed"}\n')
  const changedResult = await confirmWrite({ root: bindingRoot, view,
    confirmationToken: changed.confirmationToken, planHash: changed.planHash })
  assert.equal(changedResult.status, 'rejected')
  assert.match(changedResult.detail, /Local backup changed/)
  const removed = await previewWrite({ root: bindingRoot, view, request })
  await rm(backup)
  const removedResult = await confirmWrite({ root: bindingRoot, view,
    confirmationToken: removed.confirmationToken, planHash: removed.planHash })
  assert.equal(removedResult.status, 'rejected')
  assert.match(removedResult.detail, /Local backup changed/)
  assert.equal(JSON.parse(await readFile(file, 'utf8')).locale, 'current')
}))

test('ordinary restore preserves non-UTF-8 backup bytes', async () => fixture(async ({ root, view }) => {
  const bindingRoot = path.join(root, 'binding-v1')
  const file = path.join(root, 'settings.json')
  const backupKey = 'c'.repeat(64)
  const original = Buffer.from([0xff, 0xfe, 0x00, 0x80])
  await writeFile(file, '{}\n')
  await writeFile(`${file}.bak-${backupKey}`, original)
  const preview = await previewWrite({ root: bindingRoot, view,
    request: { operation: 'local.restore', input: { kind: 'settings', backupKey } } })
  assert.deepEqual(preview.changes.after, { type: 'binary', byteLength: original.length, sha256: sha256(original) })
  assert.equal(JSON.stringify(preview.changes).includes('\ufffd'), false)
  assert.equal((await confirmWrite({ root: bindingRoot, view,
    confirmationToken: preview.confirmationToken, planHash: preview.planHash })).status, 'verified')
  assert.deepEqual(await readFile(file), original)
}))

test('local preview shows binary current bytes and rejects a same-text byte replacement', async () => fixture(async ({ root, view }) => {
  const bindingRoot = path.join(root, 'binding-v1')
  const file = path.join(root, 'settings.json')
  const original = Buffer.from([0xff])
  const replacement = Buffer.from([0xfe])
  assert.equal(original.toString('utf8'), replacement.toString('utf8'))
  await writeFile(file, original)
  const request = { operation: 'local.settings', input: { value: { locale: 'en' } } }
  const stale = await previewWrite({ root: bindingRoot, view, request })
  assert.deepEqual(stale.changes.before, { type: 'binary', byteLength: 1, sha256: sha256(original) })
  assert.equal(JSON.stringify(stale.changes).includes('\ufffd'), false)
  await writeFile(file, replacement)
  const rejected = await confirmWrite({ root: bindingRoot, view,
    confirmationToken: stale.confirmationToken, planHash: stale.planHash })
  assert.equal(rejected.status, 'rejected')
  assert.match(rejected.detail, /Target changed/)
  assert.deepEqual(await readFile(file), replacement)

  const fresh = await previewWrite({ root: bindingRoot, view, request })
  assert.deepEqual(fresh.changes.before, { type: 'binary', byteLength: 1, sha256: sha256(replacement) })
  const written = await confirmWrite({ root: bindingRoot, view,
    confirmationToken: fresh.confirmationToken, planHash: fresh.planHash })
  assert.equal(written.status, 'verified')
  assert.deepEqual(await readFile(written.backupPath), replacement)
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

test('first skill maintenance backs up absence and panel rollback restores it', async () => fixture(async ({ root, view }) => {
  const bindingRoot = path.join(root, 'binding-v1')
  const library = path.join(root, 'skill-library')
  const readSkills = () => readProject(view, { kind: 'skills' }, { pluginDataRoot: bindingRoot, packageRoot })
  assert.equal((await readSkills()).installation.status, 'absent')
  assert.equal((await readSkills()).paths.library, library)
  const first = await previewWrite({ root: bindingRoot, view, request: { operation: 'skill.maintain' } })
  const installed = await confirmWrite({ root: bindingRoot, view,
    confirmationToken: first.confirmationToken, planHash: first.planHash })
  assert.equal(installed.status, 'verified', installed.detail)
  assert.equal((await readdir(library, { withFileTypes: true })).filter(entry => entry.isDirectory()).length, 31)
  assert.equal(await readFile(installed.backupPath, 'utf8'), 'managed-skill-library:absent\n')
  const afterInstall = await readSkills()
  assert.equal(afterInstall.installation.status, 'present')
  assert.equal(afterInstall.installation.installed.length, 31)
  assert.deepEqual(afterInstall.backups.map(entry => ({ path: entry.path, state: entry.state })),
    [{ path: installed.backupPath, state: 'absent' }])
  const key = installed.backupPath.split('.bak-').at(-1)
  const rollback = await previewWrite({ root: bindingRoot, view,
    request: { operation: 'skill.rollback', input: { backupKey: key } } })
  assert.equal(rollback.destructive, true)
  assert.equal(rollback.changes.restoreState, 'absent')
  assert.match(rollback.changes.impact, /技能库目录将被移除/)
  assert.match(rollback.changes.recovery, /新备份/)
  const restored = await confirmWrite({ root: bindingRoot, view,
    confirmationToken: rollback.confirmationToken, planHash: rollback.planHash })
  assert.equal(restored.status, 'verified', restored.detail)
  await assert.rejects(stat(library), { code: 'ENOENT' })
  assert.equal((await readdir(restored.backupPath, { withFileTypes: true })).filter(entry => entry.isDirectory()).length, 31)
  const afterRollback = await readSkills()
  assert.equal(afterRollback.installation.status, 'absent')
  assert(afterRollback.backups.some(entry => entry.path === restored.backupPath && entry.state === 'present'))
}))

test('absent rollback refuses a backup changed after preview', async () => fixture(async ({ root, view }) => {
  const bindingRoot = path.join(root, 'binding-v1')
  const first = await previewWrite({ root: bindingRoot, view, request: { operation: 'skill.maintain' } })
  const installed = await confirmWrite({ root: bindingRoot, view,
    confirmationToken: first.confirmationToken, planHash: first.planHash })
  const rollback = await previewWrite({ root: bindingRoot, view,
    request: { operation: 'skill.rollback', input: { backupKey: installed.backupPath.split('.bak-').at(-1) } } })
  await writeFile(installed.backupPath, 'tampered')
  const result = await confirmWrite({ root: bindingRoot, view,
    confirmationToken: rollback.confirmationToken, planHash: rollback.planHash })
  assert.equal(result.status, 'rejected')
  assert.match(result.detail, /Skill backup changed/)
  assert.equal((await readdir(path.join(root, 'skill-library'), { withFileTypes: true })).filter(entry => entry.isDirectory()).length, 31)
  await writeFile(installed.backupPath, 'managed-skill-library:absent\n')
  const retry = await previewWrite({ root: bindingRoot, view,
    request: { operation: 'skill.rollback', input: { backupKey: installed.backupPath.split('.bak-').at(-1) } } })
  assert.match(retry.confirmationToken, /^[a-f0-9]{64}$/)
}))

test('absent rollback refuses a reference changed after preview without locking the library', async () => fixture(async ({ root, view }) => {
  const bindingRoot = path.join(root, 'binding-v1')
  const first = await previewWrite({ root: bindingRoot, view, request: { operation: 'skill.maintain' } })
  const installed = await confirmWrite({ root: bindingRoot, view,
    confirmationToken: first.confirmationToken, planHash: first.planHash })
  const rollbackRequest = { operation: 'skill.rollback', input: { backupKey: installed.backupPath.split('.bak-').at(-1) } }
  const rollback = await previewWrite({ root: bindingRoot, view, request: rollbackRequest })
  const reference = path.join(root, 'skill-library', 'ask-matt', 'PHASE-BOUNDARIES.md')
  const original = await readFile(reference)
  await writeFile(reference, 'changed reference')
  const result = await confirmWrite({ root: bindingRoot, view,
    confirmationToken: rollback.confirmationToken, planHash: rollback.planHash })
  assert.equal(result.status, 'rejected')
  assert.match(result.detail, /Skill library changed/)
  assert.equal(await readFile(reference, 'utf8'), 'changed reference')
  await writeFile(reference, original)
  assert.match((await previewWrite({ root: bindingRoot, view, request: rollbackRequest })).confirmationToken, /^[a-f0-9]{64}$/)
}))

test('absent rollback stops scanning a skill directory at the entry limit', async () => fixture(async ({ root, view }) => {
  const bindingRoot = path.join(root, 'binding-v1')
  const first = await previewWrite({ root: bindingRoot, view, request: { operation: 'skill.maintain' } })
  const installed = await confirmWrite({ root: bindingRoot, view,
    confirmationToken: first.confirmationToken, planHash: first.planHash })
  const many = path.join(root, 'skill-library', 'ask-matt', 'many-references')
  await mkdir(many)
  for (let start = 0; start < 2_001; start += 64) {
    await Promise.all(Array.from({ length: Math.min(64, 2_001 - start) }, (_, offset) =>
      writeFile(path.join(many, String(start + offset)), 'reference')))
  }
  await assert.rejects(previewWrite({ root: bindingRoot, view,
    request: { operation: 'skill.rollback', input: { backupKey: installed.backupPath.split('.bak-').at(-1) } } }),
  /too many entries/)
}))

test('absent rollback reconciliation requires this operation to have backed up the removed library', async () => fixture(async ({ root, view }) => {
  const bindingRoot = path.join(root, 'binding-v1')
  const library = path.join(root, 'skill-library')
  const first = await previewWrite({ root: bindingRoot, view, request: { operation: 'skill.maintain' } })
  const installed = await confirmWrite({ root: bindingRoot, view,
    confirmationToken: first.confirmationToken, planHash: first.planHash })
  const rollback = await previewWrite({ root: bindingRoot, view,
    request: { operation: 'skill.rollback', input: { backupKey: installed.backupPath.split('.bak-').at(-1) } } })
  const operationId = sha256(rollback.confirmationToken)
  const plan = JSON.parse(await readFile(path.join(bindingRoot, 'write-plans', `${operationId}.json`), 'utf8')).plan
  assert.match(plan.beforeFullHash, /^[a-f0-9]{64}$/)
  const scoped = sha256(`${view.projectId}\0${view.workspace}\0${plan.operation}\0${plan.target}`)
  const movedElsewhere = path.join(root, 'moved-elsewhere')
  await rename(library, movedElsewhere)
  await mkdir(path.join(bindingRoot, 'write-blocks'))
  await writeFile(path.join(bindingRoot, 'write-blocks', `${scoped}.json`), JSON.stringify({
    operationId, plan, view: sha256(`${view.conversationId}\0${view.projectId}\0${view.workspace}`), status: 'unknown', evidence: null,
  }))
  const unproven = await reconcileWrite({ root: bindingRoot, view, operationId })
  assert.equal(unproven.status, 'unknown')
  assert.equal((await readdir(path.join(bindingRoot, 'write-blocks'))).length, 1)
  const operationBackup = `${library}.bak-${operationId}`
  await rename(movedElsewhere, operationBackup)
  const reference = path.join(operationBackup, 'ask-matt', 'PHASE-BOUNDARIES.md')
  const originalReference = await readFile(reference)
  await writeFile(reference, 'tampered reference')
  const changedBackup = await reconcileWrite({ root: bindingRoot, view, operationId })
  assert.equal(changedBackup.status, 'unknown')
  assert.match(changedBackup.detail, /backup readback mismatch/)
  await writeFile(reference, originalReference)
  const blockFile = path.join(bindingRoot, 'write-blocks', `${scoped}.json`)
  const oldPlan = { ...plan }
  delete oldPlan.beforeFullHash
  await writeFile(blockFile, JSON.stringify({ operationId, plan: oldPlan,
    view: sha256(`${view.conversationId}\0${view.projectId}\0${view.workspace}`), status: 'unknown', evidence: null }))
  const stale = await reconcileWrite({ root: bindingRoot, view, operationId })
  assert.equal(stale.status, 'unknown')
  assert.match(stale.detail, /preview must be renewed/)
  await writeFile(blockFile, JSON.stringify({ operationId, plan,
    view: sha256(`${view.conversationId}\0${view.projectId}\0${view.workspace}`), status: 'unknown', evidence: null }))
  const proven = await reconcileWrite({ root: bindingRoot, view, operationId })
  assert.equal(proven.status, 'verified', proven.detail)
  assert.equal((await readdir(path.join(bindingRoot, 'write-blocks'))).length, 0)
  const audit = (await readFile(path.join(bindingRoot, 'audit', 'write-audit.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse)
  assert.equal(audit.at(-1).readbackHash, sha256(''))
}))

test('installed package maintenance copies only 31 task skills from its 38-entry library', async () => fixture(async ({ root, view }) => {
  const packaged = await import('../../../antigravity-plugin/scripts/write-service.mjs')
  const bindingRoot = path.join(root, 'binding-v1')
  const preview = await packaged.previewWrite({ root: bindingRoot, view, request: { operation: 'skill.maintain' } })
  const result = await packaged.confirmWrite({ root: bindingRoot, view,
    confirmationToken: preview.confirmationToken, planHash: preview.planHash })
  assert.equal(result.status, 'verified', result.detail)
  assert.equal((await readdir(path.join(root, 'skill-library'), { withFileTypes: true })).filter(entry => entry.isDirectory()).length, 31)
}))
