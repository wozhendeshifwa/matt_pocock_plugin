import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { bind, claim, claimAppRead, claimAppWrite, consumeReadClaim, newToken, prepare, revoke } from '../scripts/binding-store.mjs'
import { handle } from '../scripts/mcp-server.mjs'

test('a verified App view previews and confirms once without Agent PreToolUse', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'antigravity-app-write-'))
  const workspace = path.join(home, 'project')
  const root = path.join(home, 'binding-v1')
  await mkdir(workspace)
  try {
    const bridge = await prepare({ root, conversationId: 'conversation-a', projectId: 'project-a', cwd: workspace })
    await claim({ root, token: bridge.bridgeToken, conversationId: 'conversation-a', projectId: 'project-a',
      workspacePaths: [workspace], cwd: workspace, toolCallId: 'opener' })
    const { viewToken } = await bind({ root, token: bridge.bridgeToken })
    let issue = { number: 7, title: 'Before' }
    let writes = 0
    const runner = async (command, argv, cwd) => {
      assert.equal(cwd, await realpath(workspace))
      if (command === 'git') return argv.includes('--show-toplevel') ? cwd : 'https://github.com/example/write-fixture.git\n'
      if (argv[0] === 'api') return JSON.stringify(issue)
      if (argv[0] === 'issue' && argv[1] === 'edit') { writes++; issue = { ...issue, title: argv.at(-1) }; return '' }
      throw new Error('Unexpected command')
    }
    const call = (name, args) => handle({ method: 'tools/call', params: { name, arguments: args } }, { root, runner })
    const listed = (await handle({ method: 'tools/list' })).tools
    for (const name of ['mattskills_app_write_preview', 'mattskills_app_write_confirm', 'mattskills_app_write_reconcile']) {
      assert.deepEqual(listed.find(tool => tool.name === name)?._meta?.ui?.visibility, ['app'])
    }
    const appReadToken = newToken()
    await claimAppRead({ root, viewToken, requestToken: appReadToken })
    await assert.rejects(consumeReadClaim({ root, viewToken, requestToken: appReadToken, source: 'bound-write' }), /mismatch/)
    const appWriteToken = newToken()
    await claimAppWrite({ root, viewToken, requestToken: appWriteToken })
    await assert.rejects(consumeReadClaim({ root, viewToken, requestToken: appWriteToken, source: 'bound-view' }), /mismatch/)
    const request = { operation: 'issue.edit', input: { issue: 7, title: 'After' } }
    const preview = (await call('mattskills_app_write_preview', { viewToken, requestToken: newToken(), request })).structuredContent
    assert.equal(preview.target, 'example/write-fixture#7')
    assert.equal(writes, 0)
    const confirmation = { viewToken, requestToken: newToken(),
      confirmationToken: preview.confirmationToken, planHash: preview.planHash }
    const confirmed = (await call('mattskills_app_write_confirm', confirmation)).structuredContent
    assert.equal(confirmed.status, 'verified')
    assert.equal(issue.title, 'After')
    assert.equal(writes, 1)
    await assert.rejects(call('mattskills_app_write_confirm', { ...confirmation, requestToken: newToken() }))
    await assert.rejects(call('mattskills_write_preview', { viewToken, requestToken: newToken(), request }))
    await assert.rejects(call('mattskills_app_write_preview', { viewToken: newToken(), requestToken: newToken(), request }))
    await assert.rejects(call('mattskills_app_write_preview', { viewToken, requestToken: newToken(), request, projectId: 'project-b' }), /scope|argument/i)
    await assert.rejects(claimAppWrite({ root, viewToken, requestToken: newToken(), now: Date.now() + 600_001 }), /expired/)
    await revoke({ root, token: viewToken })
    await assert.rejects(call('mattskills_app_write_preview', { viewToken, requestToken: newToken(), request }), /revoked/)
    assert.equal(writes, 1)
    const audit = await readFile(path.join(root, 'audit/write-audit.jsonl'), 'utf8')
    assert.equal(JSON.parse(audit).status, 'verified')
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
