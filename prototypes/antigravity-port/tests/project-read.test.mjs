import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { readProject } from '../scripts/project-read.mjs'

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
