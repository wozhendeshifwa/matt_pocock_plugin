import assert from 'node:assert/strict'
import { fixture } from './test-fixtures/sidebar-fixture.mjs'
import { buildAdaptedClient } from './build-adapted-client.mjs'
import { contextRequest } from './context-requests.mjs'

// Non-board prompt contracts remain in force.


for (const [id, values] of [['mapExecute', { url: 'https://github.com/fixture/repo/issues/10' }]]) {
  const text = contextRequest(id, values);
  assert.ok(text.includes('https://github.com/fixture/repo/issues/10'));
  assert.ok(text.includes('每批完成及结束前刷新'));
  assert.ok(text.includes('局部暂停只阻塞实际依赖它的工作'));
}
for (const values of [{ skill: '$wayfinder' }, { skill: 'wayfinder', related: 'https://github.com/fixture/repo/issues/20' }]) {
  const text = contextRequest('skill', values);
  assert.ok(text.startsWith('$wayfinder'));
  assert.match(text, /按需交互 · 单阶段执行，限已授权范围。/);
  if (values.related) assert.ok(text.includes('关联来源（仅作背景）：' + values.related));
  else assert.doesNotMatch(text, /关联来源/);
  assert.ok(!text.includes('允许提交、推送和创建 PR'));
  assert.ok(!text.includes('请自主推进主线地图'));
}



for (const language of ['zh', 'en']) {
  for (const [id, skill] of [['newWayfinder', 'wayfinder'], ['newRequirementDiscussion', 'grill-with-docs']]) {
    const text = contextRequest(id, { project: '/project', related: 'UNRELATED-ISSUE' }, language);
    assert.ok(text.startsWith('$' + skill + '\n'));
    assert.ok(text.includes('/project'));
    assert.ok(!text.includes('UNRELATED-ISSUE'));
    assert.ok(text.length < (language === 'zh' ? 400 : 1000), 'keep new requirement prompts concise');
    assert.match(text, language === 'zh' ? /用户确认共同理解并授权后再实施/ : /user confirms shared understanding and authorizes/);
    assert.ok(text.includes('ADR') && text.includes('GLOSSARY.md'));
  }
}


const {adapted} = await buildAdaptedClient()
for (const retired of ['issueActionRequest(', 'rowActionText(', 'openInNewSession(', 'submitIssueComment(',
  "host.call('wf.initPublish'",'h(SkillFloatList,','h(RequirementChoiceDialog,','p.onMain()', 'p.onNew()',
  'inject(st, startText(st, m))','h(MapExecutionModeDialog,','data-board-action','data-issue-direct-actions'])
  assert.ok(!adapted.includes(retired),retired)
for (const detail of [false,true]) {
  const f = fixture()
  try {
    for (const labels of [['spec','wayfinder:map'],['spec'],['ready-for-agent'],['needs-triage'],['bug'],
        ['wayfinder:task'],['wayfinder:research'],['wayfinder:map','wayfinder:task'],['wontfix']]) {
      f.controls.native=!f.controls.native
      const view=await f.open({detail,labels})
      const root=detail ? view.group.querySelector('[data-bottom-action-bar]') : view.rowButton
      for (const name of ['填入当前聊天','填入新聊天','更多动作','修复','自主','执行','调度','+ 需求','+ 架构优化'])
        assert.equal(view.button(name),undefined,name)
      for (const selector of ['[data-open-factory]','[data-open-acceptance]']) {
        const entry=root.querySelector(selector)
        assert.ok(entry,selector)
        entry.click()
        await f.until(()=>root.querySelector('[role=alert]'))
      }
      assert.equal(view.group.querySelector('[data-issue-action-draft],[data-map-mode-dialog],[data-board-action],[data-architecture-action]'),null)
      assert.deepEqual(f.writes,[])
      assert.deepEqual(f.copies,[])
    }
  } finally { f.close() }
}
console.log('PASS board list/detail with unavailable factory, role conflicts and native draft capabilities')
