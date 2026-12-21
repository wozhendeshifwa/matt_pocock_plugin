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
    for (const skill of ['diagnosing-bugs', 'wayfinder', 'code-review']) {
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
    for (const id of ['newBugWayfinder', 'newWayfinder', 'newArchitectureReview']) {
      checkRelay(request(id))
      assert.doesNotMatch(request(id, { mode: 'interactive' }), automated)
    }
    // Without a run, preparation is not a relay-capable task.
    const unbound = [
      ...['mapExecute','tpl.fix','tpl.execute'].map(id=>request(id)),
      ...['implement','implement-spec','tdd'].map(skill=>request('skill',{skill})),
      ...[['wayfinder:map'],['spec'],['bug','ready-for-agent'],['wayfinder:task','ready-for-agent']]
        .flatMap(labels=>[issue(labels),issue(labels,{executionScope:'stage'})]),
    ]
    for (const text of unbound) {
      assert.match(text,en ? /software factory/ : /软件工厂/)
      assert.doesNotMatch(text,automated)
      assert.doesNotMatch(text,/deck_handoff_save|[$/]implement|deck_issue_report/)
    }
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
