import assert from 'node:assert/strict';
import { fixture } from './test-fixtures/sidebar-fixture.mjs';
import { contextRequest } from './context-requests.mjs';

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

const f = fixture();
try {
  const view = await f.open();
  const entry = [...view.group.querySelectorAll('button')].find(b => /\+\s*需求/.test(b.textContent));
  assert.ok(entry, 'the existing requirement entry remains available');
  const dialog = () => f.w.document.querySelector('[data-requirement-dialog]');
  const fill = () => [...dialog().querySelectorAll('button')].find(b => b.textContent === '填入新聊天');
  for (const choice of ['newWayfinder', 'newRequirementDiscussion']) {
    entry.focus(); entry.click();
    await f.until(dialog);
    assert.equal(dialog().querySelector('input:checked'), null);
    assert.equal(fill().disabled, true);
    assert.equal(f.w.document.activeElement, dialog().querySelector('input'));
    assert.equal(dialog().querySelectorAll('textarea').length, 0);
    dialog().dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await f.until(() => !dialog());
    assert.equal(f.w.document.activeElement, entry);
    const before = f.writes.length;
    assert.equal(before, choice === 'newWayfinder' ? 0 : 1);
    entry.click(); await f.until(dialog);
    dialog().querySelector('input[value="' + choice + '"]').click();
    await f.until(() => !fill().disabled);
    assert.ok(dialog().querySelector('input[value="interactive"]').checked);
    assert.ok(dialog().querySelector('input[value="stage"]').checked);
    const workflow = choice === 'newWayfinder';
    if (workflow) {
      dialog().querySelector('input[value="autonomous"]').click();
      dialog().querySelector('input[value="workflow"]').click();
      await f.until(() => dialog().querySelector('input[value="workflow"]').checked);
    }
    assert.equal(f.writes.length, before);
    fill().click();
    await f.until(() => f.writes.length === before + 1);
    await f.until(() => !dialog());
    const write = f.writes.at(-1);
    assert.equal(write.target, 'new');
    assert.ok(write.text.startsWith(choice === 'newWayfinder' ? '$wayfinder\n' : '$grill-with-docs\n'));
    assert.ok(write.text.includes(workflow ? '完全自主、静默输入：' : '按需交互：'));
    assert.ok(write.text.includes(workflow ? '全流程执行：' : '单阶段执行：'));
    assert.match(write.text, /需求描述：$/);
    assert.ok(!write.text.includes('/issues/10'));
    assert.ok(write.text.includes('/legacy-a'));
    await f.until(() => f.w.document.body.textContent.includes('已请求打开新草稿'));
  }
  entry.click(); await f.until(dialog);
  assert.equal(dialog().querySelector('input:checked'), null, 'no remembered selection');
  [...dialog().querySelectorAll('button')].find(b => b.textContent === '取消').click();
  await f.until(() => !dialog());
  assert.equal(f.writes.length, 2);
  entry.click(); await f.until(dialog);
  await f.open({ project: '/other-project' });
  assert.equal(dialog(), null);
  assert.equal(f.writes.length, 2);
} finally { f.close(); }
console.log('PASS requirement choice: both skills, concise prompts, fresh selection, cancellation and new-chat routing');
