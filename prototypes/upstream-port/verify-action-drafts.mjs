import assert from 'node:assert/strict';
import { fixture } from './test-fixtures/sidebar-fixture.mjs';
const f = fixture();
try {
 const original = 'Project A handwritten draft';
 await f.seed(original, { legacyContext: { scope: 'Approved changes', branch: 'codex/old', baseline: 'release/2' } });
 for (const options of [{}, { project: '/project-b' }, { number: 11 }, { repo: 'fixture/another' }, { effortId: 'other' }, { backend: 'markdown' }, { detail: true }]) {
  const v = await f.open(options);
  assert.equal(f.w.document.querySelector('[data-issue-action-draft]'), null);
  assert.ok(!v.button('更多动作'));
  for (const name of ['选择其他动作', '改动范围', '比较基线', '分支或 PR']) assert.equal(v.group.querySelector('[aria-label="' + name + '"]'), null);
 }
 const v = await f.open();
 assert.equal(v.button('填入当前聊天'),undefined);
 v.button('前往工厂').click();
 assert.equal(f.writes.length,0);
 assert.equal(await f.readLegacyText(), original);
 assert.equal(f.copies.length, 0);
 console.log('PASS retired More fields are absent and do not alter surviving text');
} finally { f.close(); }
