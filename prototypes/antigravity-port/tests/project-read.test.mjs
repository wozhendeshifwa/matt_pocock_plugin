import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { readProject } from '../scripts/project-read.mjs'

const packageRoot = fileURLToPath(new URL('../../../antigravity-plugin/', import.meta.url))

async function fixture(run) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'antigravity-git-view-'))
  try {
    const workspace = await realpath(directory)
    await run(workspace)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim()
}

test('Git status is still available before the first commit', () => fixture(async workspace => {
  git(workspace, 'init', '--quiet', '--initial-branch=fixture')
  await writeFile(path.join(workspace, 'note.txt'), 'fixture\n')
  const unborn = await readProject({ workspace }, { kind: 'git' })
  assert.equal(unborn.headExists, false)
  assert.equal(unborn.log, '')
  assert.match(unborn.status, /\?\? note\.txt/)
  git(workspace, 'add', '--', 'note.txt')
  git(workspace, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'First fixture commit')
  const committed = await readProject({ workspace }, { kind: 'git' })
  assert.equal(committed.headExists, true)
  assert.match(committed.log, /First fixture commit/)
  const board = await readProject({ workspace }, { kind: 'board' }, {
    githubClient: async () => assert.fail('There is no GitHub origin'),
  })
  assert.equal(board.repo, null)
}))

test('settings read uses the MCP server verified plugin data root', () => fixture(async workspace => {
  const previous = process.env.PLUGIN_DATA
  delete process.env.PLUGIN_DATA
  try {
    const bindingRoot = path.join(workspace, 'binding-v1')
    await mkdir(bindingRoot)
    await writeFile(path.join(workspace, 'settings.json'), JSON.stringify({ locale: 'en', theme: 'dark' }))
    const settings = await readProject({ workspace }, { kind: 'settings' }, { pluginDataRoot: bindingRoot })
    assert.equal(settings.locale, 'en')
    assert.equal(settings.theme, 'dark')
    assert.equal(settings.paths.dataRoot, workspace)
    assert.equal(settings.paths.settings, path.join(workspace, 'settings.json'))
    assert.equal(settings.paths.logs, path.join(workspace, 'logs'))
    const diagnostics = await readProject({ workspace }, { kind: 'diagnostics' },
      { pluginDataRoot: bindingRoot, packageRoot })
    assert.equal(diagnostics.paths.dataRoot, workspace)
    assert.equal(diagnostics.paths.logs, path.join(workspace, 'logs'))
    await assert.rejects(readProject({ workspace }, { kind: 'settings' }), /Plugin data unavailable/)
  } finally {
    if (previous === undefined) delete process.env.PLUGIN_DATA
    else process.env.PLUGIN_DATA = previous
  }
}))

test('project reads do not execute repository fsmonitor or inherit caller Git routing', () => fixture(async workspace => {
  git(workspace, 'init', '--quiet', '--initial-branch=fixture')
  await writeFile(path.join(workspace, 'note.txt'), 'original\n')
  git(workspace, 'add', '--', 'note.txt')
  git(workspace, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    'commit', '--quiet', '-m', 'Safe read fixture')
  const marker = path.join(workspace, 'fsmonitor-executed.txt')
  const monitor = path.join(workspace, 'monitor.sh')
  await writeFile(monitor, `#!/bin/sh\nprintf unsafe > '${marker.replaceAll('\\', '/')}'\n`, { mode: 0o755 })
  git(workspace, 'config', 'core.fsmonitor', monitor.replaceAll('\\', '/'))
  git(workspace, 'status', '--porcelain')
  assert.equal(existsSync(marker), true, 'fixture must prove plain Git executes the configured monitor')
  await rm(marker)
  await writeFile(path.join(workspace, 'note.txt'), 'changed\n')
  const priorGitDir = process.env.GIT_DIR
  process.env.GIT_DIR = path.join(workspace, 'missing-git-dir')
  try {
    const status = await readProject({ workspace }, { kind: 'git' })
    assert.match(status.status, /note\.txt/)
    const diff = await readProject({ workspace }, { kind: 'diff' })
    assert.match(diff.working, /\+changed/)
    assert.equal(existsSync(marker), false, 'project read executed repository fsmonitor')
  } finally {
    if (priorGitDir === undefined) delete process.env.GIT_DIR
    else process.env.GIT_DIR = priorGitDir
  }
}))

test('A project without its own Git repository can open Git and project views without reading the parent repository', () => fixture(async workspace => {
  const uninitialized = await readProject({ workspace }, { kind: 'git' })
  assert.equal(uninitialized.initialized, false)
  git(workspace, 'init', '--quiet', '--initial-branch=fixture')
  const nested = path.join(workspace, 'nested')
  await mkdir(nested)
  assert.equal((await readProject({ workspace: nested }, { kind: 'git' })).initialized, false)
  const board = await readProject({ workspace: nested }, { kind: 'board' }, {
    githubClient: async () => assert.fail('A different repository must never be read'),
  })
  assert.equal(board.repo, null)
  assert.match(board.readUnavailable, /GitHub/)
}))

test('label filtering is sent to GitHub before pagination and an empty raw page remains navigable', () => fixture(async workspace => {
  git(workspace, 'init', '--quiet', '--initial-branch=fixture')
  git(workspace, 'remote', 'add', 'origin', 'https://github.com/example/write-fixture.git')
  const queried = []
  const githubClient = async (_repo, endpoint) => {
    queried.push(endpoint)
    if (endpoint.startsWith('issues?')) return Array.from({ length: 30 }, (_, i) => ({
      number: i + 1, title: `Issue ${i + 1}`, state: 'open', labels: [{ name: 'wayfinder:map' }], assignees: [],
    }))
    throw new Error('Unexpected endpoint')
  }
  const result = await readProject({ workspace }, { kind: 'map', label: 'needs-info' }, { githubClient })
  assert.match(queried[0], /labels=wayfinder%3Amap%2Cneeds-info/)
  assert.equal(result.hasMore, true)
  assert.deepEqual(result.issues, [])
}))

test('Issue detail reads parent, children and blockers without treating unavailable relations as empty', () => fixture(async workspace => {
  git(workspace, 'init', '--quiet', '--initial-branch=fixture')
  git(workspace, 'remote', 'add', 'origin', 'https://github.com/example/write-fixture.git')
  const calls = []
  const githubClient = async (_repo, endpoint) => {
    calls.push(endpoint)
    if (endpoint === 'issues/7') return { title: 'Task', state: 'open', body: 'Details', labels: [], assignees: [] }
    if (endpoint.startsWith('issues/7/comments?')) return [{ body: 'Loaded', user: { login: 'reviewer' } }]
    if (endpoint === 'issues/7/parent') return { number: 2, title: 'Map', labels: [{ name: 'wayfinder:map' }] }
    if (endpoint === 'issues/7/sub_issues?per_page=30&page=1') return [{ number: 8, title: 'Child', labels: [] }]
    if (endpoint === 'issues/7/sub_issues?per_page=30&page=2') return [{ number: 9, title: 'Next child', labels: [] }]
    if (endpoint.startsWith('issues/7/dependencies/blocked_by?')) return [{ number: 3, title: 'Blocker' }]
    throw new Error(`Unexpected endpoint ${endpoint}`)
  }
  const result = await readProject({ workspace }, { kind: 'issue', number: 7 }, { githubClient })
  assert.equal(result.parent.number, 2)
  assert.equal(result.children[0].number, 8)
  assert.equal(result.dependencies.blockedBy[0].number, 3)
  assert.equal(result.comments[0].body, 'Loaded')
  assert.equal(result.childrenKnown, true)
  assert.ok(calls.includes('issues/7/parent'))
  const second = await readProject({ workspace }, { kind: 'issue', number: 7, page: 2, childrenPage: 2 }, { githubClient })
  assert.equal(second.childrenPage, 2)
  assert.equal(second.children[0].number, 9)
  assert.ok(calls.includes('issues/7/sub_issues?per_page=30&page=2'))
}))
