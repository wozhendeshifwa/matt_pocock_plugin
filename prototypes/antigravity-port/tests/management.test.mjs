import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { readProject } from '../scripts/project-read.mjs'
import { renderManagement } from '../ui/management.mjs'
import { resolveLocale } from '../ui/locale.mjs'

test('skills view derives packaged groups, actual managed state, and recoverable backups', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'antigravity-management-'))
  const previousRoot = process.env.PLUGIN_ROOT
  const previousData = process.env.PLUGIN_DATA
  try {
    const plugin = path.join(root, 'plugin')
    const data = path.join(root, 'data')
    await mkdir(plugin)
    await mkdir(data)
    await mkdir(path.join(data, 'binding-v1'))
    const taskSkills = Array.from({ length: 31 }, (_, i) => `task-${i}`)
    const orchestrationProfiles = Array.from({ length: 7 }, (_, i) => `profile-${i}`)
    await writeFile(path.join(plugin, 'skill-catalog.json'), JSON.stringify({ taskSkills, orchestrationProfiles,
      descriptions: {}, sources: { baseline: 'frozen', supplemental: [] } }))
    await writeFile(path.join(plugin, 'build-info.json'), JSON.stringify({ sha256: 'digest', sourceCommit: 'source', vendorSha256: 'vendor' }))
    await writeFile(path.join(plugin, 'plugin.json'), JSON.stringify({ version: '0.1.1' }))
    process.env.PLUGIN_ROOT = plugin
    process.env.PLUGIN_DATA = path.join(data, 'binding-v1')
    const view = { workspace: root }
    const absent = await readProject(view, { kind: 'skills' })
    assert.equal(absent.installation.status, 'absent')
    assert.equal(absent.catalog.taskSkills.length, 31)
    assert.equal(absent.catalog.orchestrationProfiles.length, 7)
    assert.equal(absent.build.sha256, 'digest')
    const library = path.join(data, 'skill-library')
    await mkdir(library)
    await mkdir(path.join(library, 'task-0'))
    assert.equal((await readProject(view, { kind: 'skills' })).installation.status, 'incomplete')
    await writeFile(path.join(library, 'task-0', 'SKILL.md'), 'actual managed file')
    const key = 'a'.repeat(64)
    await mkdir(path.join(data, `skill-library.bak-${key}`))
    const absentKey = 'b'.repeat(64)
    await writeFile(path.join(data, `skill-library.bak-${absentKey}`), 'managed-skill-library:absent\n')
    await writeFile(path.join(data, `skill-library.bak-${'c'.repeat(64)}`), 'unrelated file')
    const partial = await readProject(view, { kind: 'skills' })
    assert.deepEqual(partial.installation.installed, ['task-0'])
    assert.deepEqual(partial.backups.map(entry => [entry.key, entry.state]), [[key, 'present'], [absentKey, 'absent']])
    await writeFile(path.join(data, 'settings.json'), JSON.stringify({ locale: 'en', theme: 'dark' }))
    await writeFile(path.join(data, `settings.json.bak-${key}`), '{}')
    await writeFile(path.join(data, `settings.json.bak-${absentKey}`), 'managed-settings:absent\n')
    const settings = await readProject(view, { kind: 'settings' })
    assert.equal(settings.locale, 'en')
    assert.deepEqual(settings.backups.map(entry => [entry.key, entry.state]), [[key, 'present'], [absentKey, 'absent']])
    assert.equal(settings.paths.settings, path.join(data, 'settings.json'))
    await mkdir(path.join(data, `logs.bak-${key}`))
    const diagnostics = await readProject(view, { kind: 'diagnostics' })
    assert.equal(diagnostics.build.sha256, 'digest')
    assert.deepEqual(diagnostics.logBackups.map(entry => entry.key), [key])
  } finally {
    if (previousRoot === undefined) delete process.env.PLUGIN_ROOT
    else process.env.PLUGIN_ROOT = previousRoot
    if (previousData === undefined) delete process.env.PLUGIN_DATA
    else process.env.PLUGIN_DATA = previousData
    await rm(root, { recursive: true, force: true })
  }
})

test('unknown locale falls back to Chinese; supported English variants select English', () => {
  assert.equal(resolveLocale('en-US'), 'en')
  assert.equal(resolveLocale('zh-CN'), 'zh')
  assert.equal(resolveLocale('fr-FR'), 'zh')
  assert.equal(resolveLocale(undefined), 'zh')
})

test('skills panel offers the absent backup as a rollback selection', () => {
  const browser = new JSDOM('<div class="write-panel"><select><option value="skill.maintain"></option><option value="skill.rollback"></option></select><input data-name="backupKey"></div><main></main>')
  const previousDocument = globalThis.document
  const previousEvent = globalThis.Event
  try {
    globalThis.document = browser.window.document
    globalThis.Event = browser.window.Event
    browser.window.HTMLElement.prototype.scrollIntoView = () => {}
    const key = 'a'.repeat(64)
    renderManagement(browser.window.document.querySelector('main'), 'skills', {
      catalog: { taskSkills: [], orchestrationProfiles: [], descriptions: {}, sources: { baseline: 'frozen', supplemental: [] } },
      installation: { status: 'present', installed: [] },
      build: { sha256: 'digest', sourceCommit: 'source', vendorSha256: 'vendor' },
      paths: { packagedSkills: 'package', library: 'managed', readme: 'readme' },
      backups: [{ key, path: 'managed-backup', state: 'absent' }],
    })
    assert.match(browser.window.document.querySelector('main').textContent, /恢复后移除受管理技能库/)
    browser.window.document.querySelector('.managed-backup button').click()
    assert.equal(browser.window.document.querySelector('select').value, 'skill.rollback')
    assert.equal(browser.window.document.querySelector('[data-name="backupKey"]').value, key)
  } finally {
    if (previousDocument === undefined) delete globalThis.document
    else globalThis.document = previousDocument
    if (previousEvent === undefined) delete globalThis.Event
    else globalThis.Event = previousEvent
    browser.window.close()
  }
})

test('settings panel offers the absent backup with its removal effect', () => {
  const browser = new JSDOM('<div class="write-panel"><select><option value="local.settings"></option><option value="local.restore"></option></select><input data-name="backupKey"><select data-name="kind"><option value="settings"></option></select></div><main></main>')
  const previousDocument = globalThis.document
  const previousEvent = globalThis.Event
  try {
    globalThis.document = browser.window.document
    globalThis.Event = browser.window.Event
    browser.window.HTMLElement.prototype.scrollIntoView = () => {}
    const key = 'a'.repeat(64)
    renderManagement(browser.window.document.querySelector('main'), 'settings', {
      locale: 'en', theme: 'dark', paths: { dataRoot: 'data', settings: 'settings', logs: 'logs' },
      backups: [{ key, path: 'backup', state: 'absent' }],
    })
    assert.match(browser.window.document.querySelector('main').textContent, /恢复后移除设置文件/)
    browser.window.document.querySelector('.managed-backup button').click()
    assert.equal(browser.window.document.querySelector('.write-panel > select').value, 'local.restore')
    assert.equal(browser.window.document.querySelector('[data-name="backupKey"]').value, key)
  } finally {
    if (previousDocument === undefined) delete globalThis.document
    else globalThis.document = previousDocument
    if (previousEvent === undefined) delete globalThis.Event
    else globalThis.Event = previousEvent
    browser.window.close()
  }
})
