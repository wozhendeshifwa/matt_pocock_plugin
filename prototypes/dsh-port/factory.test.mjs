import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createReadRpc } from './host/read-rpc.mjs'

const cwd = process.cwd()
const url = 'https://example.test/issues/1'
const issue = { title: 'Feature', labels: [{ name: 'wayfinder:map' }] }

async function prompt(method, payload) {
  const unexpected = () => assert.fail('draft composition must not execute commands')
  const services = {
    connection: { fetch: { register() {} } },
    workspaceRegistry: { list: () => [{ path: cwd }] },
    subprocess: { spawn: unexpected, resolveExecutable: unexpected },
    timer: { timeout: unexpected },
  }
  const rpc = createReadRpc({ ctx: { get: name => services[name] }, run: unexpected, service: {} })
  const response = await rpc.routeFetch(new Request('https://example.test/api/dsws', {
    method: 'POST',
    body: JSON.stringify({ type: 'client-request', rpcId: 'draft', payload: { method, payload } }),
  }))
  const { result } = await response.json()
  if (!result.ok) throw new Error(result.error.message)
  return result.value
}

test('DSH carries both choices through the Issue and catalog entry points in either language', async () => {
  for (const language of ['zh', 'en']) {
    for (const mode of ['interactive', 'autonomous']) {
      for (const executionScope of ['stage', 'workflow']) {
        const options = { mode, language, executionScope, host: 'codex' }
        const catalog = await prompt('contextRequest', { id: 'mapExecute', values: { url, ...options } })
        const action = await prompt('issueAction', { cwd, issue, url, ...options })
        for (const text of [catalog, action.text]) {
          assert.match(text, /^\/wayfinder\b/)
          assert.ok(text.includes(url))
          assert.doesNotMatch(text, /Codex app|Codex UI|\$wayfinder|\$to-spec|\$implement-spec/)
          const en = language === 'en'
          assert.match(text, mode === 'interactive' ? (en ? /Interactive:/ : /按需交互/) : (en ? /Autonomous:/ : /完全自主/))
          if (executionScope === 'stage') {
            assert.match(text, en ? /Single stage/ : /单阶段/)
            assert.doesNotMatch(text, /\/implement-spec/)
          } else {
            assert.match(text, en ? /Full workflow/ : /全流程/)
            assert.match(text, /\/implement-spec/)
          }
        }
      }
    }
  }
})

test('DSH treats scope as an upper bound and never upgrades a map inspection', async () => {
  const text = await prompt('contextRequest', {
    id: 'mapInspect', mode: 'autonomous', executionScope: 'workflow', values: { url },
  })
  assert.doesNotMatch(text, /全流程执行|\/implement-spec|允许提交/)
  assert.match(text, /只读/)
  await assert.rejects(prompt('issueAction', { cwd, issue, url, executionScope: 'everything' }), /unknown execution scope/)
  await assert.rejects(prompt('contextRequest', { id: 'mapExecute', mode: 'unexpected' }), /unknown prompt mode/)
})

test('DSH supports legacy map aliases and top-level choices override retained form values', async () => {
  const map = await prompt('issueAction', { cwd, issue, url, mode: 'review', values: { mode: 'full' } })
  assert.match(map.text, /按需交互/)
  assert.match(map.text, /全流程/)
  const requirement = await prompt('contextRequest', {
    id: 'newRequirementDiscussion', language: 'en', mode: 'autonomous', executionScope: 'workflow',
    values: { project: 'demo', language: 'zh', mode: 'interactive', executionScope: 'stage' },
  })
  assert.match(requirement, /^\/grill-with-docs\b/)
  assert.match(requirement, /Autonomous:/)
  assert.match(requirement, /Full workflow/)
})
