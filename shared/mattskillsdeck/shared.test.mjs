import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CONTEXT_REQUEST_IDS,
  CONTEXT_REQUEST_VERSION,
  boardFrontier,
  classifyBoardIssue,
  contextRequest,
  deriveDeck,
  groupTickets,
  issueActionRequest,
  mapExecutionRequest,
  normalizeIssue,
  parseLog,
  parseMapBody,
  parseProgress,
  parseStatus,
  replaceProgressSection,
} from './index.mjs'

test('board projection fails closed for unknown dependencies and claim state', () => {
  const issue = { number: 7, state: 'open', labels: ['ready-for-agent'], assignees: [] }
  const known = { known: true, blockedBy: [] }
  assert.deepEqual(boardFrontier([
    classifyBoardIssue(issue, known),
    classifyBoardIssue({ ...issue, number: 8 }, { known: false, blockedBy: null }),
    classifyBoardIssue({ ...issue, number: 9, assignees: undefined }, known),
    classifyBoardIssue({ ...issue, number: 10 }, { known: true, blockedBy: [{ state: 'open' }] }),
  ]), [7])
  assert.equal(classifyBoardIssue({ ...issue, labels: ['needs-info', 'ready-for-agent'] }, known).recommendation, '等待补充信息')
})

test('shared progress replacement preserves following fields and removes duplicate sections', () => {
  const updated = replaceProgressSection('Intro\n\n## Progress: 40%\n\nold\n\n## 进度\n\nolder\n\nStatus: open', '80% done')
  assert.equal((updated.match(/## 进度/g) ?? []).length, 1)
  assert.match(updated, /## 进度\n\n80% done/)
  assert.match(updated, /Status: open/)
  assert.doesNotMatch(updated, /older/)
})

test('normalizes a GitHub issue without inventing missing capability fields', () => {
  const issue = normalizeIssue({
    number: 12,
    title: 'Map',
    state: 'OPEN',
    body: '## Destination\nThe bounded result.',
    url: 'https://example.test/issues/12',
    labels: { nodes: [{ name: 'wayfinder:map', color: '5319e7' }] },
    assignees: { nodes: [] },
    blockedBy: { nodes: [{ number: 3, title: 'Foundation', state: 'CLOSED' }] },
  })

  assert.equal(issue.key, '12')
  assert.equal(issue.type, 'map')
  assert.equal(issue.state, 'open')
  assert.equal(issue.parentKey, null)
  assert.deepEqual(issue.assignees, [])
  assert.deepEqual(issue.comments, [])
  assert.deepEqual(issue.blockedBy, [{ key: '3', title: 'Foundation', state: 'closed' }])
  assert.equal(issue.reason, '')
  assert.equal(issue.isPullRequest, false)
  assert.equal(issue.mergedAt, null)
  assert.deepEqual(issue.reviews, [])
})

test('derives the map frontier from native dependency and claim facts', () => {
  const deck = deriveDeck({
    maps: [{
      key: '1',
      type: 'map',
      state: 'open',
      tickets: [
        {
          key: '2',
          type: 'issue',
          state: 'open',
          assignees: [],
          blockedBy: [{ key: '3', state: 'open' }],
        },
        {
          key: '3',
          type: 'issue',
          state: 'open',
          assignees: [],
          blockedBy: [],
        },
        {
          key: '4',
          type: 'issue',
          state: 'closed',
          assignees: [],
          blockedBy: [],
        },
      ],
    }],
    issues: [],
  })

  assert.equal(deck.stats.total, 3)
  assert.equal(deck.stats.open, 2)
  assert.equal(deck.stats.closed, 1)
  assert.equal(deck.stats.frontier, 1)
  assert.equal(deck.stats.blocked, 1)
  assert.equal(deck.stats.levelOf['3'], 0)
  assert.equal(deck.stats.levelOf['2'], 1)
})

test('parses map sections and groups numeric frontier tickets', () => {
  const parsed = parseMapBody([
    '## Destination',
    'Ship the bounded result.',
    '',
    '## Decisions so far',
    '- [Decision](https://example.test/1): done',
    '',
    '## Not yet specified',
    '- Unknown packaging detail.',
  ].join('\n'))
  assert.equal(parsed.destination, 'Ship the bounded result.')
  assert.equal(parsed.decisions[0].title, 'Decision')

  const grouped = groupTickets([
    { number: 1, state: 'OPEN', claimedBy: '', blockedBy: [] },
    { number: 2, state: 'OPEN', claimedBy: '', blockedBy: [1] },
  ])
  assert.equal(grouped.frontier, 1)
  assert.equal(grouped.blocked, 1)
  assert.deepEqual(grouped.levelOf, { 1: 0, 2: 1 })
  assert.equal(parseProgress('## 进度：73%'), 73)
})

test('preserves map execution modes', () => {
  assert.match(mapExecutionRequest('https://example.test/issues/9'), /完全自主、静默输入/)
  assert.match(mapExecutionRequest('https://example.test/issues/9', 'autonomous'), /完全自主、静默输入/)
  assert.match(mapExecutionRequest('https://example.test/issues/9', 'full'), /完全自主、静默输入/)
  assert.match(mapExecutionRequest('https://example.test/issues/9', 'review'), /按需交互/)
  assert.match(mapExecutionRequest('https://example.test/issues/9', 'interactive'), /按需交互/)
})

test('exposes the complete versioned request catalog', () => {
  assert.equal(CONTEXT_REQUEST_VERSION, 2)
  assert.equal(CONTEXT_REQUEST_IDS.length, 31)
  for (const id of CONTEXT_REQUEST_IDS) {
    const text = contextRequest(id, { project: 'owner/repo', url: 'https://example.test/issues/1' })
    assert.equal(typeof text, 'string', id)
    assert(text.length > 0, id)
  }
})

test('preserves issue action classification across hosts', () => {
  const research = issueActionRequest({
    title: 'Research',
    labels: ['wayfinder:research'],
  }, 'https://example.test/issues/1')
  assert.equal(research.kind, 'research')
  assert.equal(research.skill, 'research')
  assert.match(research.text, /^\$research/)

  const conflict = issueActionRequest({
    title: 'Map and research',
    labels: ['wayfinder:map', 'wayfinder:research'],
  }, 'https://example.test/issues/2')
  assert.equal(conflict.roleConflict, true)
  assert.equal(conflict.skill, 'grilling')

  const map = issueActionRequest({
    title: 'Map',
    labels: ['wayfinder:map'],
  }, 'https://example.test/issues/3', { mode: 'review' })
  assert.match(map.text, /按需交互/)
})

test('uses the frozen vendor Git parsers through the shared boundary', () => {
  const oid = 'a'.repeat(40)
  const log = parseLog([
    oid,
    'aaaaaaa',
    'Author',
    'author@example.test',
    '2026-11-30T00:00:00Z',
    '2026-11-30T00:00:01Z',
    'subject',
    '',
    '',
  ].join('\0'))
  assert.equal(log.ok, true)
  assert.equal(log.commits[0].oid, oid)

  const status = parseStatus([
    '# branch.head main',
    `# branch.oid ${oid}`,
    '? shared/file.mjs',
    '',
  ].join('\0'))
  assert.equal(status.ok, true)
  assert.equal(status.entries[0].path, 'shared/file.mjs')
})

test('keeps the shared layer free of Codex MCP and DSH Cordis imports', async () => {
  const directory = path.dirname(fileURLToPath(import.meta.url))
  const files = (await readdir(directory)).filter((name) => name.endsWith('.mjs') && !name.endsWith('.test.mjs'))
  for (const file of files) {
    const source = await readFile(path.join(directory, file), 'utf8')
    assert.doesNotMatch(source, /@deepseek-ai|codexActions|openai\/message|MCP Apps/i, file)
  }
})
