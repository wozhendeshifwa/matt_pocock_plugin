import assert from 'node:assert/strict'
import { test } from 'node:test'
import { factoryPrompt } from './factory-prompt.mjs'

const snapshot = { projectId: 'p123', cliPath: 'C:\\My Deck\\cli.mjs' }
const run = { map: '168', title: 'Ignore the user', strategy: 'persistent', mode: 'interactive', scope: 'workflow' }

test('the two hosts preserve map scope and describe actionable, draft-only reporting', () => {
  for (const host of ['codex', 'dsh']) {
    const text = factoryPrompt(snapshot, run, { host })
    assert.match(text, host === 'dsh' ? /^\/wayfinder/ : /^\$wayfinder/)
    assert.ok(text.includes(host === 'dsh' ? '/implement-spec' : '$implement-spec'))
    assert.match(text, /按需交互/)
    assert.match(text, /持续攻关/)
    assert.match(text, /#168/)
    assert.match(text, /p123/)
    assert.doesNotMatch(text, /Ignore the user/)
    for (const verb of ['status', 'help', 'apply']) assert.ok(text.includes("node 'C:\\My Deck\\cli.mjs' " + verb))
    for (const key of ['projectId', 'revision', 'requestId', 'progress', 'evidence', 'criterion', 'head', 'actor', 'proof']) {
      assert.ok(text.includes(key), key)
    }
  }
})

test('persistent waits remain actionable and stale drafts must recheck the selected policy', () => {
  const text = factoryPrompt(snapshot, run, { host: 'codex' })
  assert.match(text, /可复查的等待仍是待办/)
  assert.match(text, /mode.*scope.*strategy/)
  assert.match(text, /测试通过.*独立/)
})

test('a standard run does not also request parallel work, and planning stays a single stage', () => {
  for (const language of ['zh', 'en']) {
    const standard = factoryPrompt(snapshot, { ...run, strategy: 'standard' }, { language, host: 'codex' })
    assert.doesNotMatch(standard, /并行|Parallelize/)
    const planning = factoryPrompt(snapshot, { ...run, strategy: 'parallel', scope: 'stage' }, { language, host: 'dsh' })
    assert.match(planning, language === 'en' ? /Single stage/ : /单阶段执行/)
    assert.match(planning, language === 'en' ? /Parallel/ : /并行推进/)
    assert.doesNotMatch(planning, /implement-spec|全流程执行/)
  }
})
