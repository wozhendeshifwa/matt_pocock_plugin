import assert from 'node:assert/strict';
import { fixture } from './test-fixtures/sidebar-fixture.mjs';

const f = fixture();
try {
  const view = await f.open();
  const actions = [...view.group.querySelectorAll('button')];
  const requirement = actions.findIndex(button => /\+\s*需求/.test(button.textContent));
  const architecture = actions.findIndex(button => button.hasAttribute('data-architecture-action'));
  const bug = actions.findIndex(button => /\+\s*bug/i.test(button.textContent));
  assert(requirement >= 0 && architecture > requirement && bug > architecture, 'architecture is beside requirement and bug');
  async function confirm(scope) {
    await f.until(() => f.w.document.querySelector('[data-requirement-dialog]'));
    const dialog = f.w.document.querySelector('[data-requirement-dialog]');
    assert.ok(dialog.querySelector('input[value="' + scope + '"]').checked);
    dialog.querySelector('button.primary').click();
  }
  actions[architecture].click();
  await confirm('workflow');
  await f.until(() => f.writes.length === 1);
  assert.equal(f.writes[0].target, 'new');
  assert.match(f.writes[0].text, /^\$improve-codebase-architecture\n/);
  assert.match(f.writes[0].text, /\/legacy-a/);
  assert.match(f.writes[0].text, /关注模块／痛点（可选）：/);
  assert.match(f.writes[0].text, /可视化 HTML 报告/);
  assert.match(f.writes[0].text, /选定候选前，不提出 interface 方案/);
  assert.match(f.writes[0].text, /\$to-spec[\s\S]*\$to-tickets[\s\S]*\$implement-spec/);
  assert.match(f.writes[0].text, /architecture:improvement/);
  assert.match(f.writes[0].text, /spec 与 wayfinder:map/);
  await f.until(() => f.w.document.body.textContent.includes('已请求打开新草稿'));

  await f.open({ project: '/other-project' });
  const next = f.w.document.querySelector('[data-architecture-action]');
  assert(next);
  next.click();
  await confirm('workflow');
  await f.until(() => f.writes.length === 2);
  assert.match(f.writes[1].text, /\/other-project/);
  assert.doesNotMatch(f.writes[1].text, /\/legacy-a/);
  await f.until(() => f.w.document.body.textContent.includes('已请求打开新草稿'));
  const bugEntry = [...f.w.document.querySelectorAll('button')].find(b => /\+\s*bug/i.test(b.textContent));
  bugEntry.click();
  await confirm('stage');
  await f.until(() => f.writes.length === 3);
  assert.ok(f.writes[2].text.startsWith('$diagnosing-bugs'));
} finally {
  f.close();
}
console.log('PASS architecture action: placement, project-scoped new draft, confirmation gate');
