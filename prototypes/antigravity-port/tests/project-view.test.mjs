import assert from 'node:assert/strict'
import test from 'node:test'
import { projectView } from '../../../shared/mattskillsdeck/project-view.mjs'
import { renderProjectView } from '../ui/project-view.mjs'

class Node {
  constructor(tag, doc) { this.tag = tag; this.ownerDocument = doc; this.children = []; this.textContent = '' }
  append(...children) { this.children.push(...children) }
}

function fixture() {
  const doc = { createElement(tag) { return new Node(tag, doc) } }
  return new Node('root', doc)
}

function descendants(root) {
  return [root, ...root.children.flatMap(descendants)]
}

test('board view preserves frontier semantics and opens the selected issue', () => {
  const root = fixture()
  const opened = []
  const pages = []
  const view = renderProjectView(root, 'board', {
    issues: [{ number: 12, title: 'Implement', state: 'open', labels: ['ready-for-agent'], recommendation: '可执行' }],
    frontier: [12], page: 2, hasMore: true,
  }, { open: (...args) => opened.push(args), next: page => pages.push(page) })
  assert.equal(view.frontierCount, 1)
  const buttons = descendants(root).filter(node => node.tag === 'button')
  assert.equal(buttons.length, 2)
  assert.equal(buttons[0].children[0].textContent, '#12 Implement')
  buttons[0].onclick()
  buttons[1].onclick()
  assert.deepEqual(opened, [['issue', 12]])
  assert.deepEqual(pages, [3])
})

test('issue detail exposes body, dependencies and comments as content sections', () => {
  const view = projectView('issue', {
    issue: { number: 7, title: 'Fix', body: 'Detailed **spec**', labels: ['bug'] },
    dependencies: { known: true, blockedBy: [{ number: 3 }] },
    comments: [{ user: { login: 'reviewer' }, body: 'Needs evidence' }],
  })
  assert.equal(view.sections[0].body, 'Detailed **spec**')
  assert.equal(view.sections[1].body, '#3')
  assert.deepEqual(view.comments, [{ author: 'reviewer', body: 'Needs evidence', url: '' }])
  assert.equal(projectView('issue', { issue: {}, dependencies: { known: false } }).sections[1].body, '未知')
})

test('map, PR and Git views expose specific content without JSON serialization', () => {
  assert.deepEqual(projectView('map', { map: { number: 1, title: 'Map', body: 'Destination' }, tickets: [{ number: 2, title: 'Ticket' }] }).rows.map(row => row.number), [2])
  assert.equal(projectView('pr', { pr: { number: 4, head: 'feature', base: 'main' } }).sections[1].body, 'feature → main')
  assert.equal(projectView('git', { initialized: true, headExists: false, status: '## main', log: '' }).sections[0].body, '## main')
  const root = fixture()
  renderProjectView(root, 'diff', { working: 'a', staged: 'b' })
  assert.deepEqual(descendants(root).filter(node => node.tag === 'pre').map(node => node.textContent), ['a', 'b'])
})
