import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { TaskManager } from './manager.mjs';
import { dispatchSandbox } from './adapter.mjs';

const tick = () => new Promise(resolve => setTimeout(resolve, 20));
async function until(predicate) { const end = Date.now() + 4000; while (!predicate()) { if (Date.now() > end) assert.fail('condition timed out'); await tick(); } }
function fixture(gate) {
  const directory = mkdtempSync(path.join(tmpdir(), 'sandbox-manager-test-'));
  const running = new Map(), launched = [];
  const engine = {
    async prepare(project, input) { return { base: input.base ?? 'fixed-sha', model: 'model', dirty: true, excluded: 2 }; },
    async launch(task) { launched.push(task.id); running.set(task.id, { state: 'running' }); },
    async inspect(task) { return running.get(task.id) ?? { state: 'absent' }; },
    async cancel(task) { if (running.get(task.id)?.state !== 'terminal') running.set(task.id, { state: 'terminal', result: { status: 'cancelled' } }); },
    async detail() { return { log: 'evidence' }; },
    async mergePreview() { return { targetHead: 'head', fingerprint: 'target' }; },
    async merge() { return { merged:false,candidate:{sha:'test'} }; },
    async clean() {},
  };
  let manager = new TaskManager({ directory, engine, gate, identify:async project=>project });
  return { directory, engine, running, launched, get manager() { return manager; },
    replace() { manager.close(); manager = new TaskManager({ directory, engine, gate, identify:async project=>project }); return manager; },
    close() { manager.close(); rmSync(directory, { recursive: true }); } };
}
async function draft(manager, project = 'A', input = {}) { return manager.prepare(project, { purpose:'explore',prompt: 'task', minutes: 60, ...input }); }

test('durable start token deduplicates simultaneous/replayed start and never crosses projects', async () => {
  const f = fixture();
  try {
    const p = await draft(f.manager);
    const a = await f.manager.start('A', p.token), b = await f.manager.start('A', p.token);
    assert.equal(a.id, b.id);
    await until(() => f.launched.length === 1);
    await assert.rejects(f.manager.start('B', p.token));
    assert.throws(() => f.manager.task('B', a.id));
    const next = f.replace(); await next.recover();
    assert.equal((await next.start('A', p.token)).id, a.id);
    assert.equal(f.launched.length, 1);
  } finally { f.close(); }
});
test('global limit queues across projects; baseline is frozen; queued cancellation never launches', async () => {
  const f = fixture();
  try {
    const a = await f.manager.start('A', (await draft(f.manager)).token);
    await f.manager.start('B', (await draft(f.manager, 'B')).token);
    const third = await f.manager.start('A', (await draft(f.manager)).token);
    assert.equal(f.manager.task('A', third.id).status, 'queued');
    await tick(); assert.equal(f.launched.length, 2);
    assert.equal(f.manager.task('A', third.id).base, 'fixed-sha');
    await f.manager.cancel('A', third.id);
    f.running.set(a.id, { state: 'terminal', result: { status: 'completed', checks: { state: 'passed' } } });
    await until(() => f.manager.task('A', a.id).status === 'completed');
    await tick(); assert.equal(f.launched.length, 2);
  } finally { f.close(); }
});
test('completion wins cancellation race; unknown execution stays nonterminal', async () => {
  const f = fixture();
  try {
    const a = await f.manager.start('A', (await draft(f.manager)).token);
    await tick();
    f.running.set(a.id, { state: 'terminal', result: { status: 'completed' } });
    await f.manager.cancel('A', a.id);
    await until(() => f.manager.task('A', a.id).status === 'completed');
    const b = await f.manager.start('A', (await draft(f.manager)).token);
    await until(()=>f.launched.includes(b.id));
    f.running.set(b.id, { state: 'unknown' });
    await until(() => f.manager.task('A', b.id).unverified);
    assert.ok(['preparing', 'running'].includes(f.manager.task('A', b.id).status));
    await assert.rejects(() => f.manager.prepare('A', { prompt: 'rerun', rerunId: b.id }));
    await assert.rejects(() => f.manager.actionPreview('A', b.id, 'clean'));
  } finally { f.close(); }
});
test('restart pauses queued work; only proven absent execution becomes interrupted', async () => {
  const f = fixture();
  try {
    f.manager.setLimit(1);
    const a = await f.manager.start('A', (await draft(f.manager)).token);
    const b = await f.manager.start('A', (await draft(f.manager)).token);
    await tick(); f.running.delete(a.id);
    const manager = f.replace(); await manager.recover();
    await until(() => manager.task('A', a.id).status === 'interrupted');
    assert.equal(manager.task('A', b.id).paused, true);
    assert.equal(f.launched.length, 1);
    await manager.resume('A', b.id);
    await until(() => f.launched.length === 2);
    assert.equal(manager.limit(), 1);
  } finally { f.close(); }
});

test('failed observation marks a running execution unknown without freeing its slot', async () => {
  const f = fixture();
  try {
    f.manager.setLimit(1);
    const active = await f.manager.start('A', (await draft(f.manager)).token);
    await until(() => f.manager.task('A', active.id).status === 'running');
    f.engine.inspect = async () => { throw new Error('connection lost'); };
    const queued = await f.manager.start('A', (await draft(f.manager)).token);
    await until(() => f.manager.task('A', active.id).unverified);
    assert.equal(f.manager.task('A', active.id).status, 'running');
    assert.equal(f.manager.task('A', queued.id).status, 'queued');
    assert.equal(f.launched.length, 1);
  } finally { f.close(); }
});

test('legacy abnormal check failure is reconciled after stop verification with raw history retained', async () => {
  const f = fixture();
  try {
    f.manager.setLimit(1);
    const active = await f.manager.start('A', (await draft(f.manager)).token);
    const queued = await f.manager.start('A', (await draft(f.manager)).token);
    await tick();
    f.manager.save({ ...f.manager.task('A', active.id), status: 'failed', message: 'shutdown killed host Git', checks: { state: 'failed', exitCode: 4294967295 }, endedAt: 123 });
    f.running.set(active.id, { state: 'unknown' });
    const next = f.replace(); await next.recover();
    assert.equal(next.task('A', active.id).status, 'stopping');
    assert.equal(next.task('A', active.id).unverified, true);
    assert.equal(next.task('A', queued.id).paused, true);
    f.running.set(active.id, { state: 'terminal', result: { status: 'interrupted', checks: { state: 'unknown', exitCode: 4294967295 } } });
    await until(() => next.task('A', active.id).status === 'interrupted');
    assert.equal(next.task('A', active.id).reconciliation.originalEndedAt, 123);
    assert.equal(next.task('A', active.id).reconciliation.fromStatus, 'failed');
    assert.equal(f.launched.length, 1);
  } finally { f.close(); }
});
test('merge only allows completed changed results; unchecked result needs extra confirmation; cleanup preserves dedupe', async () => {
  const f = fixture();
  try {
    const p = await draft(f.manager), a = await f.manager.start('A', p.token);
    await tick();
    await assert.rejects(() => f.manager.actionPreview('A', a.id, 'merge'));
    f.running.set(a.id, { state: 'terminal', result: { status: 'completed', checks: { state: 'failed' }, result: { changed: true } } });
    await until(() => f.manager.task('A', a.id).status === 'completed');
    await assert.rejects(f.manager.actionPreview('A',a.id,'merge'),/工厂/);
    f.manager.gate=async()=>({map:'42',criterion:'a',repository:a.origin});
    const stale = await f.manager.actionPreview('A', a.id, 'clean');
    const preview = await f.manager.actionPreview('A', a.id, 'merge');
    await assert.rejects(() => f.manager.confirm('A', preview.token, 'merge', false));
    assert.equal((await f.manager.confirm('A', preview.token, 'merge', true)).candidate.sha, 'test');
    await assert.rejects(f.manager.confirm('A',preview.token,'merge',true),/已使用/);
    await assert.rejects(f.manager.confirm('A',stale.token,'clean'), /候选/);
    const cleaning = await f.manager.actionPreview('A', a.id, 'clean');
    assert.equal((await f.manager.confirm('A', cleaning.token, 'clean')).cleaned, true);
    await assert.rejects(f.manager.confirm('A',preview.token,'merge',true),/不存在/);
    assert.equal(f.manager.list('A').tasks.length, 0);
    assert.equal((await f.manager.start('A', p.token)).cleaned, true);
    assert.equal(f.launched.length, 1);
  } finally { f.close(); }
});
test('read/write route and stale thread identities fail closed before service access', async () => {
  const project = { projectRoot: '/trusted', threadId: 'current' };
  await assert.rejects(() => dispatchSandbox('deck_sandbox_read', { method: 'start', expectedThreadId: 'current' }, project));
  await assert.rejects(() => dispatchSandbox('deck_sandbox_write', { method: 'start', expectedThreadId: 'old' }, project));
  await assert.rejects(() => dispatchSandbox('deck_sandbox_read', { method: 'list', expectedThreadId: 'current' }, { threadId: 'current' }));
});

test('formal requests and old previews require current factory authority', async () => {
  const f=fixture()
  try {
    await assert.rejects(f.manager.prepare('A',{prompt:'fix',source:'Issue 12'}),/工厂/)
    const legacy=f.manager.token('A','start',{prompt:'old',base:'fixed-sha'})
    await assert.rejects(async()=>f.manager.start('A',legacy.token),/工厂/)
    assert.equal(f.launched.length,0)
  } finally { f.close() }
})

test('formal queue rechecks on confirmation, dequeue, cancellation, restart and concurrent clicks',async()=>{
  let valid=true, checks=0
  const f=fixture(async(project,request,base,previous)=>{
    checks++
    if(!valid || project!=='A') throw Error('工厂暂停或版本变化')
    return previous ?? {runId:'r',map:request.map,criterion:request.criterion,ticket:'42',base}
  })
  try {
    f.manager.setLimit(1)
    const active=await f.manager.start('A',(await draft(f.manager)).token)
    const formal={purpose:'formal',map:'42',criterion:'test'}
    const p=await draft(f.manager,'A',formal)
    valid=false
    await assert.rejects(f.manager.start('A',p.token),/暂停/)
    valid=true
    const [a,b]=await Promise.all([f.manager.start('A',p.token),f.manager.start('A',p.token)])
    assert.equal(a.id,b.id)
    const other=await draft(f.manager,'A',formal)
    await assert.rejects(f.manager.start('A',other.token),/排队/)
    valid=false
    await f.manager.cancel('A',active.id)
    await until(()=>f.manager.task('A',a.id).status==='failed')
    assert.deepEqual(f.launched,[active.id])
    await assert.rejects(draft(f.manager,'A',{...formal,rerunId:a.id}),/暂停/)
    await assert.rejects(draft(f.manager,'A',{rerunId:a.id}),/工厂/)
    assert.ok(checks>=6)
  } finally {f.close()}
})

for (const rejected of [true,false]) test('cancel and clean during dequeue, gate rejected='+rejected,async()=>{
  let release, started
  const waiting=new Promise(resolve=>{started=resolve})
  const f=fixture(async(project,request,base,prior)=>{
    if (prior && f.manager.validating.size) {
      started()
      await new Promise(resolve=>{release=resolve})
      if (rejected) throw Error('paused')
    }
    return prior ?? {runId:'r',criterion:'test',map:'42',ticket:'42'}
  })
  try {
    const p=await draft(f.manager,'A',{purpose:'formal',map:'42',criterion:'test'})
    const task=await f.manager.start('A',p.token)
    await waiting
    assert.equal((await f.manager.cancel('A',task.id)).status,'cancelled')
    const clean=await f.manager.actionPreview('A',task.id,'clean')
    await f.manager.confirm('A',clean.token,'clean')
    release()
    await tick()
    assert.equal(f.manager.list('A').tasks.length,0)
    assert.deepEqual(f.launched,[])
  } finally {f.close()}
})

test('source changes block reruns and candidate conversion, cleanup revokes legacy receipts', async () => {
  const f = fixture(async () => ({ repository: 'A', ticket: '43' }));
  try {
    const m = f.manager;
    const task = { project: 'A', origin: 'A', id: 'old', purpose: 'explore', issue: '42',
      base: 'fixed-sha', status: 'completed', result: { changed: true }, checks: { state: 'passed' } };
    m.save(task);
    await assert.rejects(draft(m, 'A', { rerunId: task.id, issue: '43', latest: true }), /票号/);
    await assert.rejects(m.actionPreview('A', task.id, 'merge'), /来源/);
    m.identify = async () => 'B';
    await assert.rejects(m.actionPreview('A', task.id, 'merge'), /项目/);
    await assert.rejects(draft(m, 'A', { rerunId: task.id, issue: '42' }), /项目/);
    const legacy = m.token('A', 'merge', { id: task.id });
    await assert.rejects(m.confirm('A', legacy.token, 'merge'), /重新预览/);
    const entry = m.preview('A', legacy.token, 'merge');
    entry.done = { merged: true };
    m.db.prepare('UPDATE previews SET body=? WHERE token=?').run(JSON.stringify(entry), legacy.token);
    await assert.rejects(m.confirm('A', legacy.token, 'merge'), /已使用/);
    const cleanup = await m.actionPreview('A', task.id, 'clean');
    await m.confirm('A', cleanup.token, 'clean');
    await assert.rejects(m.confirm('A', legacy.token, 'merge'), /不存在/);
  } finally { f.close(); }
});
