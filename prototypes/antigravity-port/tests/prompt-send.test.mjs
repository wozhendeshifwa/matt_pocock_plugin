import assert from 'node:assert/strict'
import test from 'node:test'
import { createPromptSender } from '../ui/prompt-send.mjs'

const messageMetaKey = 'com.google.antigravity/message'
const binding = { conversationId: 'conversation-a', projectId: 'project-a', workspace: '/fixture' }
function fixture({ verify = async () => binding, result = {}, available = true, time = 1000 } = {}) {
  const calls = []
  let now = time
  const sender = createPromptSender({
    verifyBinding: verify,
    sendMessage: async params => {
      calls.push(params)
      if (result instanceof Error) throw result
      return result
    },
    canSendText: () => available,
    now: () => now,
  })
  sender.setBinding(binding)
  sender.edit({ text: '  edited prompt\n', target: 'current' })
  return { sender, calls, advance: () => { now += 5 * 60 * 1000 } }
}

test('a current-conversation preview is read-only until one explicit confirmation', async () => {
  const { sender, calls } = fixture()
  const preview = sender.preview()
  assert.deepEqual(preview, { ...binding, text: '  edited prompt\n', target: 'current' })
  assert.deepEqual(calls, [])
  const first = sender.confirm()
  assert.deepEqual(await sender.confirm(), { status: 'no-preview' })
  assert.deepEqual(await first, { status: 'sent', conversationId: 'conversation-a', needsBootstrap: false })
  assert.deepEqual(calls, [{ role: 'user', content: [{ type: 'text', text: preview.text }] }])
})


test('editing the text or target and cancelling invalidate the previous confirmation', async () => {
  const { sender, calls } = fixture()
  sender.preview()
  sender.edit({ text: 'another prompt', target: 'new' })
  assert.deepEqual(await sender.confirm(), { status: 'no-preview' })
  assert.deepEqual(sender.preview(), { ...binding, text: 'another prompt', target: 'new' })
  sender.cancel()
  assert.deepEqual(await sender.confirm(), { status: 'no-preview' })
  assert.deepEqual(sender.preview(), { ...binding, text: 'another prompt', target: 'new' })
  assert.equal(calls.length, 0)
})

test('expiry or a binding mismatch prevents sending and keeps the edited text', async () => {
  const { sender, calls, advance } = fixture({ verify: async () => ({ ...binding, projectId: 'project-b' }) })
  sender.preview()
  advance()
  assert.deepEqual(await sender.confirm(), { status: 'expired' })
  sender.preview()
  assert.deepEqual(await sender.confirm(), { status: 'unverified' })
  assert.equal(sender.preview().text, '  edited prompt\n')
  assert.equal(calls.length, 0)
})

test('a binding event while verification is pending prevents the host request', async () => {
  let finishVerification
  const verify = () => new Promise(resolve => { finishVerification = resolve })
  const { sender, calls } = fixture({ verify })
  sender.preview()
  const confirm = sender.confirm()
  sender.setBinding({ ...binding, conversationId: 'conversation-b' })
  finishVerification(binding)
  assert.deepEqual(await confirm, { status: 'changed' })
  assert.equal(calls.length, 0)
})

test('new conversation sends request metadata and requires a fresh binding after a receipt', async () => {
  const result = { _meta: { [messageMetaKey]: { conversationId: 'conversation-new' } } }
  const { sender, calls } = fixture({ result })
  sender.edit({ text: 'new prompt', target: 'new' })
  sender.preview()
  assert.deepEqual(await sender.confirm(), { status: 'sent', conversationId: 'conversation-new', needsBootstrap: true })
  assert.deepEqual(calls, [{
    role: 'user', content: [{ type: 'text', text: 'new prompt' }], _meta: { [messageMetaKey]: { target: 'new' } },
  }])
  assert.equal(sender.preview(), null)
})

test('unknown delivery requires manual reconciliation before another preview', async () => {
  for (const result of [new Error('timeout'), {}]) {
    const { sender, calls } = fixture({ result })
    sender.edit({ text: 'new prompt', target: 'new' })
    sender.preview()
    assert.deepEqual(await sender.confirm(), { status: 'unknown' })
    assert.equal(sender.preview(), null)
    assert.deepEqual(await sender.confirm(), { status: 'no-preview' })
    assert.equal(calls.length, 1)
    sender.acknowledgeUnknown()
    assert.equal(sender.preview().text, 'new prompt')
  }
})

test('explicit host rejection preserves the draft without sending again', async () => {
  const { sender, calls } = fixture({ result: { isError: true } })
  sender.preview()
  assert.deepEqual(await sender.confirm(), { status: 'rejected' })
  assert.equal(sender.preview().text, '  edited prompt\n')
  assert.equal(calls.length, 1)
})

test('an unbound or unsupported view may edit the draft but cannot preview a send', async () => {
  const unsupported = fixture({ available: false })
  const unbound = fixture()
  unbound.sender.setBinding(null)
  for (const { sender, calls } of [unsupported, unbound]) {
    assert.equal(sender.preview(), null)
    assert.deepEqual(await sender.confirm(), { status: 'no-preview' })
    assert.equal(calls.length, 0)
  }
})
