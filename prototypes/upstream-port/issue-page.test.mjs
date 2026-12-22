import assert from 'node:assert/strict'
import { test } from 'node:test'
import './upstream-host.mjs'

// Load the same lazy backend used by wf.issuesPage, after the Codex adapter.
const { listIssuesPage } = await import('../../vendor/mattskills-1.8.0-rc.7/lib/tracker/backends/github/page.js')
const repo = { backend: 'github', refId: 'owner/repo' }
const repository = { nameWithOwner: repo.refId }

test('a later history page retains a child of a parent outside the page', async () => {
  const ctx = {
    cwd: process.cwd(),
    platform: { resolveExecutable: async () => 'gh' },
    async exec(program, args) {
      assert.equal(program, 'gh')
      assert.deepEqual(args.slice(0, 2), ['api', 'graphql'])
      const query = args.find(arg => arg.startsWith('query='))
      // Like GitHub, return only fields selected by the request.
      const parents = /\bparent\s*\{\s*number\b/.test(query)
      const row = { number: 174, title: 'Verify the handoff', state: 'CLOSED', url: 'https://github.com/owner/repo/issues/174' }
      row.repository = repository
      if (parents) row.parent = { number: 166, repository }
      const issues = { totalCount: 9, nodes: [row], pageInfo: { hasNextPage: true, endCursor: 'next' } }
      return { code: 0, stdout: JSON.stringify({ data: { repository: { issues } } }), stderr: '' }
    },
  }
  const reply = await listIssuesPage(repo, { state: 'closed' }, { cursor: 'prev', limit: 1 }, ctx)
  assert.equal(reply.ok, true, reply.error?.message)
  assert.equal(reply.data.items[0].parentKey, '166')
  assert.equal(reply.data.nextCursor, 'next')
  assert.equal(reply.data.total, 9)
})

test('labelled pages retain ownership and do not invent parents for roots', async () => {
  const calls = []
  const ctx = {
    cwd: process.cwd(),
    platform: { resolveExecutable: async () => 'gh' },
    async exec(_program, args) {
      calls.push(args)
      const issues = { totalCount: 2, pageInfo: { hasNextPage: false }, nodes: [
        { number: 7, state: 'CLOSED', title: 'Child', repository, parent: { number: 8, repository } },
        { number: 8, state: 'CLOSED', title: 'Parent', parent: null },
      ] }
      return { code: 0, stdout: JSON.stringify({ data: { repository: { issues } } }), stderr: '' }
    },
  }
  const reply = await listIssuesPage(repo, { state: 'closed', labels: ['bug', ' bug '] }, { limit: 2 }, ctx)
  assert.equal(reply.ok, true, reply.error?.message)
  assert.deepEqual(reply.data.items.map(row => row.parentKey), ['8', null])
  assert.equal(reply.data.nextCursor, null)
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].filter(arg => arg.startsWith('labels[]=')), ['labels[]=bug'])
  const query = calls[0].find(arg => arg.startsWith('query='))
  assert.match(query, /\$labels/)
  assert.equal(query.match(/\bparent\s*\{\s*number\b/g)?.length, 1)
})

test('cross-repository and unverified edges cannot hide a local issue with the same number', async () => {
  const repoA = { nameWithOwner: 'Owner/Repo' }
  const repoB = { nameWithOwner: 'elsewhere/repo' }
  const nodes = [
    { number: 11, parent: { number: 3, repository: repoB } },
    { number: 12, parent: { number: 3 } },
    { number: 13, parent: { number: 3, repository } },
  ].map(row => ({ ...row, repository: repoA, title: 'Child', state: 'CLOSED' }))
  const ctx = {
    cwd: process.cwd(),
    platform: { resolveExecutable: async () => 'gh' },
    async exec(_program, args) {
      const query = args.find(arg => arg.startsWith('query='))
      assert.match(query, /parent\s*\{\s*number\s+repository\s*\{\s*nameWithOwner/)
      const issues = { totalCount: nodes.length, pageInfo: { hasNextPage: false }, nodes }
      return { code: 0, stdout: JSON.stringify({ data: { repository: { issues } } }), stderr: '' }
    },
  }
  const reply = await listIssuesPage(repo, {}, {}, ctx)
  assert.equal(reply.ok, true, reply.error?.message)
  assert.deepEqual(reply.data.items.map(row => row.parentKey), [null, null, '3'])
  assert.deepEqual(reply.data.items.map(row => row.parentStatus), ['external', 'unknown', 'local'])
})
