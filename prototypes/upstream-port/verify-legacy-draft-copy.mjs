import assert from 'node:assert/strict';
import { fixture } from './test-fixtures/sidebar-fixture.mjs';

for (const detail of [false, true]) {
  const f = fixture();
  try {
    const original = '$triage\n\n手写旧草稿，保留空格  \n🙂';
    await f.seed(original);
    const view = await f.open({ detail });
    assert.ok(!view.button('更多动作'));
    assert.ok(!view.button('复制旧草稿原文'), 'retired More does not leave a history-export button');
    assert.equal(view.group.querySelector('[data-issue-action-preview]'), null);
    assert.equal(view.button('填入新聊天'),undefined);
    view.button('查看验收').click();
    assert.equal(f.writes.length,0);
    assert.equal(f.copies.length, 0);
    assert.equal(await f.readLegacyText(), original, 'removing More and checking acceptance does not clear surviving user text');
  } finally { f.close(); }
}
console.log('PASS More removal preserves surviving historical user text without exporting it');
