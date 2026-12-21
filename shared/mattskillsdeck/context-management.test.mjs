import assert from 'node:assert/strict'
import test from 'node:test'
import { contextRequest } from './context-requests.mjs'
import { handoffConsent, handoffPolicy } from './factory.mjs'
import { issueActionRequest, renderIssueActionRequest } from './issue-actions.mjs'

const automated = /create_thread|deck_handoff_start|\.claim/
const target = { title: 'Fixture', url: '#42', labels: [] }
for (const language of ['zh', 'en']) for (const host of ['codex', 'dsh']) {
  const en = language === 'en'
  const dsh = host === 'dsh'
  const options = { host, language, mode: 'autonomous', executionScope: 'workflow', strategy: 'standard' }
  const request = (id, extra) => contextRequest(id, { ...options, ...extra }, language)
  const issue = (labels, extra) => issueActionRequest({ ...target, labels }, target.url, { ...options, ...extra }).text
  const scope = en ? /Single stage/ : /单阶段执行/
  const checkRelay = text => {
    assert.equal(text.split(handoffPolicy(options).trim()).length, 2, 'exactly one host policy')
    assert.equal(text.split('\n').filter(line => line === handoffConsent(en)).length, Number(dsh))
    assert.match(text, /\.scratch\/handoff\//)
    assert.match(text, /\.claim.*wx.*id,sessionId,verified,next/)
    assert.match(text, en ? /Subagents report back/ : /子代理只回报/)
    assert.match(text, en ? /Queued is insufficient/ : /排队不算接手/)
    assert.match(text, en ? /before retiring/ : /实际核验后才退出/)
    assert.match(text, en ? /Repeat as needed/ : /必要时再次交接/)
    assert.match(text, dsh ? /DSH_SESSION_ID.*deck_handoff_start\(\{file\}\).*check:true.*accepted/s
      : /create_thread.*projectId.*local.*prompt.*SHA-256.*read_thread.*cancelled=true/s)
    assert.doesNotMatch(text, dsh ? /create_thread/ : /deck_handoff_start/)
  }
  test(host + ' ' + language + ' production routes retain context, mode and narrower scope', () => {
    for (const skill of ['implement', 'implement-spec', 'diagnosing-bugs', 'wayfinder', 'code-review']) {
      const text = request('skill', { skill })
      if (text.includes('🎯')) {
        assert.equal(text.match(/^\$[\w-]+$/gm)?.length,1)
        assert.ok(text.length<450)
        assert.match(text,en?/Autonomous · Single stage, within authority/:/自主 · 单阶段执行，限已授权范围/)
        assert.ok(text.includes(dsh?handoffConsent(en):'deck_handoff_save'))
      } else checkRelay(text)
      assert.match(text, scope)
      assert.doesNotMatch(request('skill', { skill, mode: 'interactive' }), automated)
    }
    for (const id of ['mapExecute', 'newBugWayfinder', 'tpl.fix', 'tpl.execute', 'newWayfinder', 'newArchitectureReview']) {
      checkRelay(request(id))
      assert.doesNotMatch(request(id, { mode: 'interactive' }), automated)
    }
    for (const labels of [['wayfinder:map'], ['spec'], ['bug', 'ready-for-agent'], ['wayfinder:task', 'ready-for-agent']]) {
      checkRelay(issue(labels))
      checkRelay(issue(labels, { executionScope: 'stage' }))
      assert.doesNotMatch(issue(labels, { mode: 'interactive' }), automated)
    }
    for (const text of [request('mapExecute'), issue(['spec'])])
      assert.match(text, en ? /one ticket at a time/ : /按依赖逐票调度/)
    assert.match(request('tpl.execute'), en ? /working diff/ : /未提交改动/)
    assert.match(issue(['bug', 'ready-for-agent']), en ? /rejected hypotheses/ : /已排除假设/)
    assert.match(issue(['wayfinder:task', 'ready-for-agent']), en ? /Only this ticket/ : /仅处理本票/)
    const stage = issue(['bug', 'ready-for-agent'], { executionScope: 'stage' })
    assert.match(stage, en ? /^Autonomous: .*Single stage:.*Only this ticket\./m : /^完全自主、静默输入：.*单阶段执行：.*仅处理本票，/m)
  })
  test(host + ' ' + language + ' review transfer cannot confer implementation or tracker authority', () => {
    for (const text of [
      request('code-review'), request('skill', { skill: 'code-review' }),
      renderIssueActionRequest({ skill: 'code-review', target, options }),
    ]) {
      if (text.includes('🎯')) {
        assert.equal(text.match(/^\$[\w-]+$/gm)?.length,1)
        assert.ok(text.length<450)
        assert.match(text,en?/Autonomous · Single stage, within authority/:/自主 · 单阶段执行，限已授权范围/)
        assert.ok(text.includes(dsh?handoffConsent(en):'deck_handoff_save'))
      } else checkRelay(text)
      assert.match(text, scope)
      assert.match(text, /base\/head/)
      assert.match(text, en ? /reviewer independence/ : /审查独立/)
      assert.match(text, en ? /No code changes/ : /禁止改代码/)
      assert.doesNotMatch(text, /deck_issue_report|\$implement|全流程执行|Full workflow/)
    }
    for (const id of ['pr', 'retro', 'complete', 'mapInspect', 'healthCheck', 'tpl.handoff1', 'tpl.handoff2', 'fixate'])
      assert.doesNotMatch(request(id), automated)
    assert.doesNotMatch(request('skill', { skill: 'handoff' }), automated)
    assert.doesNotMatch(issue(['wontfix']), automated)
    assert.doesNotMatch(issue(['wayfinder:map', 'wayfinder:task']), automated)
    assert.doesNotMatch(renderIssueActionRequest({ skill: 'code-review', target, options, missing: ['base'] }), automated)
  })
}
