import assert from 'node:assert/strict';
import { fixture } from './test-fixtures/sidebar-fixture.mjs';
import { contextRequest } from './context-requests.mjs';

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

for (const detail of [false, true]) {
  for (const target of ['active', 'new']) {
    const f = fixture();
    try {
      const view = await f.open({ labels: ['wayfinder:map'], detail });
      const button = view.button(target === 'active' ? '填入当前聊天' : '填入新聊天');
      button.focus();
      button.click();
      await f.until(() => f.w.document.querySelector('[data-map-mode-dialog]'));
      let dialog = f.w.document.querySelector('[data-map-mode-dialog]');
      assert.equal(f.writes.length, 0);
      assert.equal(dialog.querySelector('input:checked').value, 'autonomous');
      assert.ok(dialog.querySelector('input[value="workflow"]').checked);
      assert.equal(f.w.document.activeElement, dialog.querySelector('input:checked'));
      dialog.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await f.until(() => !f.w.document.querySelector('[data-map-mode-dialog]'));
      assert.equal(f.writes.length, 0);
      assert.equal(f.w.document.activeElement, button);
      // Confirm the non-default choice, then reopen to verify a fresh default.
      for (const mode of ['interactive', 'autonomous']) {
        button.click();
        await f.until(() => f.w.document.querySelector('[data-map-mode-dialog]'));
        dialog = f.w.document.querySelector('[data-map-mode-dialog]');
        assert.equal(dialog.querySelector('input:checked').value, 'autonomous');
        dialog.querySelector('input[value="' + mode + '"]').click();
        await f.until(() => dialog.querySelector('input:checked').value === mode);
        const before = f.writes.length;
        [...dialog.querySelectorAll('button')].find(b => b.textContent === '确认填入').click();
        await f.until(() => f.writes.length === before + 1);
        await f.until(() => !button.disabled);
        const write = f.writes.at(-1);
        assert.equal(write.target, target);
        assert.ok(write.text.includes('https://github.com/fixture/repo/issues/10'));
        assert.ok(write.text.includes(mode === 'interactive' ? '按需交互：' : '完全自主、静默输入：'));
        assert.ok(write.text.includes('全流程执行'));
        assert.ok(!write.text.includes(mode === 'interactive' ? '完全自主、静默输入：' : '按需交互：'));
        assert.equal(write.text.includes('静默模式允许为当前任务加载已审查、已测试本地候选'), mode === 'autonomous', 'local reload authorization follows the selected mode');
        for (const required of ['后端刷新前保存原会话 UUID', '一次性恢复助手', '原会话实际重新执行为准']) {
          assert.ok(write.text.includes(required), 'same-chat recovery contract missing: ' + required);
        }
        assert.doesNotMatch(write.text, /\[[ x]\]|按勾选项执行/);
        assert.ok(write.text.includes('自主操控 Codex app'));
        for (const required of ['每批完成及结束前刷新', '可执行／执行中／真实受阻／用户明确暂停', '自己的认领不等于受阻', '局部暂停只阻塞实际依赖它的工作', '单次工具失败', '最小解除动作', '用户明确暂停整个努力']) {
          assert.ok(write.text.includes(required), 'map continuation contract missing: ' + required);
        }
        assert.equal(f.w.document.querySelector('[data-map-mode-dialog]'), null);
      }
    } finally { f.close(); }
  }
}

for (const labels of [['spec'], ['spec', 'wayfinder:map']]) {
  const f = fixture();
  try {
    const view = await f.open({ labels });
    view.button('填入当前聊天').click();
    await f.until(() => f.w.document.querySelector('[data-map-mode-dialog]'));
    const dialog = f.w.document.querySelector('[data-map-mode-dialog]');
    const isMap = labels.includes('wayfinder:map');
    for (const value of isMap ? ['autonomous', 'workflow'] : ['interactive', 'stage']) {
      assert.ok(dialog.querySelector('input[value="' + value + '"]').checked, 'defaults to ' + value);
    }
    dialog.querySelector('input[value="' + (isMap ? 'stage' : 'workflow') + '"]').click();
    await f.until(() => dialog.querySelector('input[value="stage"]').checked === isMap);
    assert.equal(f.writes.length, 0);
    [...dialog.querySelectorAll('button')].find(b => b.textContent === '确认填入').click();
    await f.until(() => f.writes.length === 1);
    const { text } = f.writes[0];
    assert.ok(text.includes(isMap ? '单阶段执行' : '全流程执行'));
    assert.ok(text.includes(isMap ? '完全自主、静默输入：' : '按需交互：'));
    if (isMap) {
      assert.match(text, /不实施、不合并、不关闭地图/);
      assert.doesNotMatch(text, /允许提交、推送和创建 PR/);
    }
  } finally { f.close(); }
}

for (const labels of [['ready-for-agent'], ['wayfinder:task'], ['wayfinder:research'], ['wayfinder:map', 'wayfinder:task']]) {
  const f = fixture();
  try {
    const view = await f.open({ labels });
    assert.equal(f.w.document.querySelector('[data-ticket-execution]'), null);
    view.button('填入当前聊天').click();
    await f.until(() => f.writes.length === 1);
    await f.until(() => f.w.document.querySelector('[data-draft-toast]')?.textContent.includes('已请求'));
    assert.equal(f.w.document.querySelector('[data-map-mode-dialog]'), null);
    await f.until(() => !view.button('填入新聊天').disabled);
    view.button('填入新聊天').click();
    await f.until(() => f.writes.length === 2);
    assert.equal(f.w.document.querySelector('[data-map-mode-dialog]'), null);
  } finally { f.close(); }
}

for (const detail of [false, true]) {
  const f = fixture();
  try {
    const labels = ['ready-for-agent', detail ? 'bug' : 'wayfinder:task'];
    const view = await f.open({ labels, detail });
    const select = f.w.document.querySelector('[data-ticket-execution]');
    assert.ok(select);
    assert.equal(select.value, 'interactive-stage');
    for (const value of ['interactive-stage', 'interactive-workflow', 'autonomous-stage', 'autonomous-workflow']) {
      const before = f.writes.length;
      select.value = value;
      select.dispatchEvent(new f.w.Event('change', { bubbles: true }));
      await f.until(() => select.value === value);
      assert.equal(f.writes.length, before);
      const target = detail ? '填入新聊天' : '填入当前聊天';
      await f.until(() => !view.button(target).disabled);
      view.button(target).click();
      await f.until(() => f.writes.length === before + 1 && !view.button(target).disabled);
      const draft = f.writes.at(-1);
      assert.equal(draft.target, detail ? 'new' : 'active');
      assert.ok(draft.text.includes(value.startsWith('interactive') ? '按需交互：' : '完全自主、静默输入：'));
      assert.ok(draft.text.includes(value.endsWith('stage') ? '单阶段执行：' : '全流程执行：'));
      assert.match(draft.text, /仅处理本票/);
    }
    await f.open({ labels, detail, project: '/other-project' });
    assert.equal(f.w.document.querySelector('[data-ticket-execution]').value, 'interactive-stage');
  } finally { f.close(); }
}

// Changing project while the choice is open must never write to either chat.
{
  const f = fixture();
  try {
    const view = await f.open({ labels: ['wayfinder:map'] });
    view.button('填入当前聊天').click();
    await f.until(() => f.w.document.querySelector('[data-map-mode-dialog]'));
    await f.open({ project: '/other-project', labels: ['needs-triage'] });
    assert.equal(f.w.document.querySelector('[data-map-mode-dialog]'), null);
    assert.equal(f.writes.length, 0);
  } finally { f.close(); }
}
console.log('PASS map, spec and ticket controls: modes, scopes, cancellation, project isolation and direct fill');
