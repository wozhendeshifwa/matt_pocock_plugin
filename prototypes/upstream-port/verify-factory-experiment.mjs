// Optional, offline. Run after building the candidate in a checkout with the
// two historical commits. Only the known fixtures and this build are loaded.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { JSDOM, VirtualConsole } from 'jsdom'

const digest = data => createHash('sha256').update(data).digest('hex')
function historical(commit, sha256) {
  const text = execFileSync('git', ['--no-replace-objects', 'show', commit + ':prototypes/upstream-port/dist/client.js'], {
    cwd: new URL('.', import.meta.url), encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024,
  })
  assert.equal(digest(text), sha256)
  return text
}
const baseline = historical('2650ed745a86285736f026ea93743fbb6f0b3c2b',
  '511b10098834dedf547a2be5c949480057f485aaa100f00c0d3124e54bef83d2')
const folded = 'return !info || !index.childrenOf.get(specIdentity(info))?.has(id);'
assert.equal(baseline.split(folded).length, 2)
const candidates = {
  f9d4b2d: historical('f9d4b2d6fce76c0c937c8b4f47e7698debf3289d',
    '4f00cdbc2ce9a50a847dad20432a4dff1e32744a0e5e0aa0a84a65d692594348'),
  'memory-only': baseline.replace(folded, 'return row.parentKey == null;'),
  current: await readFile(new URL('dist/client.js', import.meta.url), 'utf8'),
}
const row = (number, title) => ({
  number, key: String(number), title, state: 'OPEN', type: 'issue', labels: [], assignees: [], blockedBy: [],
})
const parent = row(160, 'Parent')
const child = { ...row(161, 'Find this child'), parentKey: '160', labels: [{ name: 'ready-for-agent' }] }
const cases = [
  ['loading', parent, false],
  ['complete', { ...parent, childrenRead: { state: 'complete', total: 1 }, children: [child] }, false],
  ['failed', { ...parent, childrenRead: { state: 'failed', total: null }, children: [] }, false],
  ['missing_parent', null, true],
  ['stale_relation', { ...parent, childrenRead: { state: 'complete', total: 0 }, children: [] }, true],
]

async function observe(client, id, container, expected) {
  const start = performance.now()
  const { window } = new JSDOM('<main></main>', {
    url: 'https://local.invalid', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole(),
  })
  const { document } = window
  const find = number => document.querySelector('[role=button][aria-label^="#' + number + ' "]')
  const until = async check => {
    for (let n = 0; n < 150; n++) {
      if (check()) return
      await delay(20)
    }
    assert.fail('Timed out while measuring ' + id)
  }
  const session = { id: 'fixture', cwd: '/fixture' }
  const sessions = { current: session.id, byId: { fixture: session }, items: [session] }
  const snapshot = {
    ok: true, workspaceRoot: session.cwd, repoRoot: session.cwd,
    repository: { name: 'fixture/repo' }, repo: { owner: 'fixture', name: 'repo' },
    issues: structuredClone([container, child, row(90, 'Independent')].filter(Boolean)), maps: [], labels: [],
    selection: { backendId: 'github' }, backendModules: [{ id: 'github' }],
  }
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  let dispose
  try {
    window.eval(client)
    dispose = window.MattSkillsCodex.mount(document.querySelector('main'), {
      sessions: { get: () => session, list: { getSnapshot: () => sessions, subscribe: () => () => {} } },
      connection: { rpc: { async call(c, e, { method }) {
        return { ok: true, value: ['snapshot', 'refresh'].includes(method) ? snapshot
          : method === 'cwd' ? { cwd: session.cwd, workspaceRoot: session.cwd } : { ok: false } }
      } } },
    }, { session, sessionId: session.id, useSessions: pick => typeof pick === 'function' ? pick(sessions) : sessions })
    await until(() => find(90))
    const elapsed = +(performance.now() - start).toFixed(2)
    assert.equal(!!find(160), !!container)
    const shown = !!find(161)
    const count = find(160)?.querySelector('[data-child-count]')?.textContent || ''
    const search = document.querySelector('[data-spec-search]')
    search.value = child.title
    search.dispatchEvent(new window.Event('input', { bubbles: true }))
    await until(() => find(161) && !find(160))
    return [id, shown ? 'visible' : 'folded', count, 'searchable', shown === expected ? 'PASS' : 'FAIL', elapsed]
  } finally { dispose?.(); window.close() }
}

const measurements = []
const order = Object.keys(candidates)
for (let run = 1; run <= 3; run++) {
  for (const rev of order) {
    const results = []
    for (const data of cases) results.push(await observe(candidates[rev], ...data))
    measurements.push({ rev, source: digest(candidates[rev]), run, results,
      pass: results.filter(row => row[4] === 'PASS').length, totalMs: +results.reduce((sum, row) => sum + row[5], 0).toFixed(2) })
  }
  order.push(order.shift())
}
console.log(JSON.stringify({
  fixture: 'Parent and child visibility and search under five relation states, three rotated orders.',
  unit: 'ms, sum of 5 jsdom initial list loads, 20ms poll resolution. Local synthetic observations only.',
  node: process.version, sourceFixture: digest(await readFile(new URL(import.meta.url))), baseline: digest(baseline), measurements,
}, null, 2))
