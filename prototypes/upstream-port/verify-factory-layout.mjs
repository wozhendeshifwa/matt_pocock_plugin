// Real browser layout, with offline data at each host boundary. This does
// not assert that a desktop application has loaded these particular assets.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import { runChromiumVisual } from './test-fixtures/chromium-visual-fixture.mjs'
import { renderDshClient } from '../dsh-port/build.mjs'
import { fixtureContext } from '../dsh-port/verify-ui.mjs'

async function scenario(host) {
  const wait = async check => {
    for (let i = 0; i < 160; i++) {
      if (check()) return
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    throw new Error('Missing factory control ' + document.body.innerText.slice(0, 400))
  }
  const fixture = fixtureContext()
  for (const store of [fixture.services.locale, fixture.services.sessions.list, fixture.services.workspaces.list]) {
    const stable = store.getSnapshot()
    store.getSnapshot = () => stable
  }
  fixture.services.sessions.get = () => fixture.session
  const view = fixture.services.sessions.list.getSnapshot()
  const props = { sessionId: fixture.session.id, session: fixture.session,
    useSessions: select => typeof select === 'function' ? select(view) : view }
  const state = { binding: 'layout-fixture', projectId: 'local', head: 'a'.repeat(64), revision: 1, runs: [], cliPath: 'C:\\Deck\\cli.mjs' }
  const current = {
    map: '999999999', title: 'Review ' + 'A'.repeat(120), status: 'waiting', mode: 'interactive',
    scope: 'workflow', strategy: 'persistent', next: ['Verify on both hosts'], baseline: 'b'.repeat(64),
    criteria: [{ id: 'c1', text: 'Goal', status: 'waiting', needs: ['test', 'codex', 'dsh', 'quality', 'spec'],
      dependsOn: [], counters: [], missing: ['test', 'codex', 'dsh', 'quality', 'spec'],
      evidence: [{ kind: 'test', actor: 'someone', proof: 'C:\\' + 'results'.repeat(50), result: 'fail' }] }],
    records: [], events: [{ revision: 1, op: 'progress', actor: 'someone', note: 'waiting' }],
  }
  const root = document.querySelector('main')
  if (host === 'codex') {
    window.MattSkillsCodex.mount(root, { ...fixture.services, factory: { read: async () => state } }, props)
  } else {
    const upstream = fixture.services.connection.rpc.call
    fixture.services.connection.rpc.call = async (c, e, r) =>
      r.method === 'factoryRead' ? { ok: true, value: state } : upstream(c, e, r)
    window.__ModuleLoader__ = { load(plugin) { plugin.factory(() => window.React).apply(fixture.ctx) } }
    window.loadDsh()
    const panel = fixture.registered.find(entry => entry.name === 'sidebar.right.pane.tab')
    window.createRoot(root).render(window.React.createElement(panel.component, props))
  }
  const factory = () => document.querySelector('.msd-v4')
  const tab = () => document.querySelector('[data-mattskills-tab="factory"]')
  await wait(tab)
  tab().click()
  await wait(() => factory().querySelector('form'))
  await new Promise(resolve => { window.__viewportRequest = { width: 320, height: 600 }; window.__viewportDone = resolve })
  const check = async label => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    for (const el of [document.documentElement, factory().parentElement, factory()]) {
      if (el.scrollWidth > el.clientWidth + 1) throw new Error(label + ' horizontal overflow ' + el.scrollWidth + '/' + el.clientWidth)
    }
    for (const el of factory().querySelectorAll('button, input, select, summary, textarea')) {
      const r = el.getBoundingClientRect()
      if (r.width && (r.left < 0 || r.right > innerWidth + 1 || r.height < 12)) throw new Error('Unreachable ' + el.outerHTML)
    }
    await new Promise(resolve => { window.__screenshotRequest = host + '-factory-' + label; window.__screenshotDone = resolve })
  }
  document.documentElement.dataset.theme = 'light'
  await check('prepare')
  state.runs.push(current)
  factory().querySelector('button').click()
  await wait(() => factory().querySelector('select[aria-label="选择运行"]'))
  const chooser = factory().querySelector('select[aria-label="选择运行"]')
  chooser.value = current.map
  chooser.dispatchEvent(new Event('change', { bubbles: true }))
  await wait(() => factory().querySelector('article'))
  await check('acceptance')
  const sections = [...factory().querySelectorAll('nav button')]
  if (sections.length !== 5) throw new Error('All factory sections must be reachable')
  for (const [index, name] of ['acceptance', 'counter', 'media', 'experiment', 'retro'].entries()) {
    if (!index) continue
    sections[index].click()
    await wait(() => sections[index].getAttribute('aria-pressed') === 'true')
    document.documentElement.dataset.theme = index % 2 ? 'dark' : 'light'
    await check(name)
  }
  sections[0].click()
  await wait(() => sections[0].getAttribute('aria-pressed') === 'true')
  factory().querySelectorAll('details').forEach(item => { item.open = true })
  document.documentElement.dataset.theme = 'dark'
  await check('evidence')
  return factory().textContent.match(/V4 [0-9a-f]{12}/)[0]
}

const candidates = [process.env.DECK_TEST_BROWSER, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
let browser
for (const candidate of candidates.filter(Boolean)) {
  try { await access(candidate); browser = candidate; break } catch {}
}
assert.ok(browser, 'Set DECK_TEST_BROWSER to a Chromium executable')
const builds = []
for (const host of ['codex', 'dsh']) {
  const dir = await mkdtemp(join(tmpdir(), 'factory-layout-'))
  try {
    let source
    if (host === 'codex') {
      execFileSync(process.execPath, [fileURLToPath(new URL('./build.mjs', import.meta.url)), '--outdir', dir], { windowsHide: true })
      source = await readFile(join(dir, 'client.js'), 'utf8')
    } else {
      const runtime = buildSync({ write: false, bundle: true, platform: 'browser', define: { 'process.env.NODE_ENV': '"production"' },
        stdin: { resolveDir: fileURLToPath(new URL('.', import.meta.url)),
          contents: 'window.React = require("react"); window.createRoot = require("react-dom/client").createRoot;' } })
      source = runtime.outputFiles[0].text + '\nwindow.loadDsh = function () {\n' + await renderDshClient() + '\n}'
    }
    const html = join(dir, 'layout.html')
    const css = await readFile(new URL('theme.css', import.meta.url), 'utf8')
    const script = source + '\n;' + fixtureContext.toString() + '\n;(' + scenario.toString() + ')("' + host + '")' +
      '.then(value => window.__result = { ok: true, value }).catch(e => window.__result = { ok: false, error: e.stack })'
    await writeFile(html, '<!doctype html><meta charset="utf-8"><style>' + css + '</style><main id="root"></main><script>' +
      script.replace(/<\/script/gi, '<\\/script') + '</script>')
    const result = await runChromiumVisual(html, 320, { browser, dir, screenshotsDir: process.env.DECK_VISUAL_ARTIFACTS })
    assert.equal(result.ok, true, host + ' ' + result.error)
    builds.push(result.value)
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) }
}
assert.equal(builds[0], builds[1])
console.log('PASS Codex + DSH 320px preparation, all sections and evidence, shared build ' + builds[0])
