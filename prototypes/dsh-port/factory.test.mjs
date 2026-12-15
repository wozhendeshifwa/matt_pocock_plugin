import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import vm from 'node:vm'
import { renderDshClient } from './build.mjs'
import { createReadRpc } from './host/read-rpc.mjs'
import { captureClientPlugin, fixtureContext } from './verify-ui.mjs'

test('DSH can load the built client twice as a classic script on the same page', async () => {
  const registrations = []
  const loader = { load: registration => registrations.push(registration) }
  const page = vm.createContext({ window: { __ModuleLoader__: loader } })
  const bundle = new vm.Script(await renderDshClient())
  bundle.runInContext(page)
  bundle.runInContext(page)
  assert.equal(page.window.__ModuleLoader__, loader)
  assert.deepEqual(registrations.map(item => item.id), ['mattskillsdeck-dsh', 'mattskillsdeck-dsh'])
  assert.notEqual(registrations[0].factory, registrations[1].factory)
})

test('DSH updates the legacy theme in place and leaves an up-to-date theme untouched', async () => {
  const { plugin, styles } = await captureClientPlugin()
  const legacy = { tagName: 'STYLE', id: 'mattskills-shared-theme-style', dataset: {}, textContent: '/* old theme */' }
  styles.push(legacy)
  plugin.apply(fixtureContext().ctx)
  assert.match(legacy.textContent, /\.msd-v4\s*\{/)
  assert.equal(legacy.dataset.plugin, 'mattskillsdeck-dsh')
  const current = legacy.textContent
  Object.defineProperty(legacy, 'textContent', {
    get: () => current,
    set: () => assert.fail('unchanged CSS should not be rewritten'),
  })
  plugin.apply(fixtureContext().ctx)
  assert.deepEqual(styles.filter(node => node.id === legacy.id), [legacy])
})

test('DSH installs its theme once and leaves conflicting page elements alone', async () => {
  const { plugin, styles } = await captureClientPlugin()
  const id = 'mattskills-shared-theme-style'
  for (const node of [{ tagName: 'DIV' }, { tagName: 'STYLE', dataset: { plugin: 'another-plugin' } }]) {
    styles.unshift({ ...node, id, textContent: 'keep this' })
    plugin.apply(fixtureContext().ctx)
    assert.equal(styles.shift().textContent, 'keep this', node.tagName)
    assert.equal(styles.some(style => style.id === id), false)
  }
  plugin.apply(fixtureContext().ctx)
  plugin.apply(fixtureContext().ctx)
  const themes = styles.filter(style => style.id === id)
  assert.equal(themes.length, 1)
  assert.equal(themes[0].dataset.plugin, 'mattskillsdeck-dsh')
  assert.match(themes[0].textContent, /\.msd-v4\s*\{/)
})

const cwd = process.cwd()
const url = 'https://example.test/issues/1'
const issue = { title: 'Feature', labels: [{ name: 'wayfinder:map' }] }

async function prompt(method, payload, workspace = cwd) {
  const unexpected = () => assert.fail('draft composition and handoff lookup must not execute commands')
  const services = {
    connection: { fetch: { register() {} } },
    workspaceRegistry: { list: () => [{ path: workspace }] },
    subprocess: { spawn: unexpected, resolveExecutable: unexpected },
    timer: { timeout: unexpected },
  }
  const rpc = createReadRpc({ ctx: { get: name => services[name] }, run: unexpected, service: {} })
  const response = await rpc.routeFetch(new Request('https://example.test/api/dsws', {
    method: 'POST',
    body: JSON.stringify({ type: 'client-request', rpcId: 'draft', payload: { method, payload } }),
  }))
  const { result } = await response.json()
  if (!result.ok) throw new Error(result.error.message)
  return result.value
}

test('DSH handoff resolves this draft by name or prefix without falling back to an older file', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'dsh-handoff-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const directory = path.join(root, '.scratch', 'handoff')
  const latest = () => prompt('handoffLatest', { cwd: root }, root)
  const resolve = name => prompt('handoffResolve', { cwd: root, name }, root)
  assert.equal((await latest()).file, null)
  await mkdir(directory, { recursive: true })
  const stamp = '20261215-140000-531'
  const old = '20261214-120000-002-old.md'
  const target = stamp + '-本次交接.md'
  for (const name of [old, target, stamp + '-other.md', 'ignored.txt']) {
    const file = path.join(directory, name)
    await writeFile(file, 'contents must stay local')
    await utimes(file, 1000, name === old ? 2000 : 1000)
  }
  await mkdir(path.join(directory, stamp + '-目录.md'))
  assert.deepEqual(await latest(), { ok: true, file: old })
  assert.deepEqual(await resolve(stamp + '*'), { ok: true, file: target })
  assert.deepEqual(await resolve(target), { ok: true, file: target })
  for (const name of ['missing.md', '20261215-140000-532*', '../' + old, '*']) {
    assert.deepEqual(await resolve(name), { ok: true, file: null })
  }
  await assert.rejects(prompt('handoffLatest', { cwd: directory }, root), /not a registered Workspace/)
})

test('DSH handoff never scans through a linked workspace subdirectory', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'dsh-handoff-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const other = path.join(root, 'other')
  await mkdir(path.join(other, 'handoff'), { recursive: true })
  await writeFile(path.join(other, 'handoff', 'outside.md'), 'not in this project')
  for (const link of ['.scratch', '.scratch/handoff']) {
    const workspace = path.join(root, link === '.scratch' ? 'first' : 'second')
    const destination = path.join(workspace, link)
    await mkdir(path.dirname(destination), { recursive: true })
    try {
      await symlink(link === '.scratch' ? other : path.join(other, 'handoff'), destination, 'junction')
    } catch (error) {
      if (process.platform === 'win32' && error.code === 'EPERM') return t.skip('Windows blocked junction creation')
      throw error
    }
    assert.deepEqual(await prompt('handoffLatest', { cwd: workspace }, workspace), { ok: true, file: null })
  }
})

test('DSH carries both choices through the Issue and catalog entry points in either language', async () => {
  for (const language of ['zh', 'en']) {
    for (const mode of ['interactive', 'autonomous']) {
      for (const executionScope of ['stage', 'workflow']) {
        const options = { mode, language, executionScope, host: 'codex' }
        const catalog = await prompt('contextRequest', { id: 'mapExecute', values: { url, ...options } })
        const action = await prompt('issueAction', { cwd, issue, url, ...options })
        for (const text of [catalog, action.text]) {
          assert.match(text, /^\/wayfinder\b/)
          assert.ok(text.includes(url))
          assert.doesNotMatch(text, /Codex app|Codex UI|\$wayfinder|\$to-spec|\$implement-spec/)
          const en = language === 'en'
          assert.match(text, mode === 'interactive' ? (en ? /Interactive:/ : /按需交互/) : (en ? /Autonomous:/ : /完全自主/))
          if (executionScope === 'stage') {
            assert.match(text, en ? /Single stage/ : /单阶段/)
            assert.doesNotMatch(text, /\/implement-spec/)
          } else {
            assert.match(text, en ? /Full workflow/ : /全流程/)
            assert.match(text, /\/implement-spec/)
          }
        }
      }
    }
  }
})

test('DSH treats scope as an upper bound and never upgrades a map inspection', async () => {
  const text = await prompt('contextRequest', {
    id: 'mapInspect', mode: 'autonomous', executionScope: 'workflow', values: { url },
  })
  assert.doesNotMatch(text, /全流程执行|\/implement-spec|允许提交/)
  assert.match(text, /只读/)
  await assert.rejects(prompt('issueAction', { cwd, issue, url, executionScope: 'everything' }), /unknown execution scope/)
  await assert.rejects(prompt('contextRequest', { id: 'mapExecute', mode: 'unexpected' }), /unknown prompt mode/)
})

test('DSH supports legacy map aliases and top-level choices override retained form values', async () => {
  const map = await prompt('issueAction', { cwd, issue, url, mode: 'review', values: { mode: 'full' } })
  assert.match(map.text, /按需交互/)
  assert.match(map.text, /全流程/)
  const requirement = await prompt('contextRequest', {
    id: 'newRequirementDiscussion', language: 'en', mode: 'autonomous', executionScope: 'workflow',
    values: { project: 'demo', language: 'zh', mode: 'interactive', executionScope: 'stage' },
  })
  assert.match(requirement, /^\/grill-with-docs\b/)
  assert.match(requirement, /Autonomous:/)
  assert.match(requirement, /Full workflow/)
})
