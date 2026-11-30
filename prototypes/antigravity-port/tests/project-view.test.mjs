import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { projectView } from '../../../shared/mattskillsdeck/project-view.mjs'
import { createProjectContent } from '../../../shared/mattskillsdeck/project-content.mjs'

const ProjectContent = createProjectContent(React)

test('board view preserves frontier semantics and opens the selected issue', () => {
  const opened = []
  const pages = []
  const data = {
    issues: [{ number: 12, title: 'Implement', state: 'open', labels: ['ready-for-agent'], recommendation: '可执行' }],
    frontier: [12], page: 2, hasMore: true,
  }
  const view = projectView('board', data)
  assert.equal(view.frontierCount, 1)
  const props = { kind: 'board', data, onOpen: (...args) => opened.push(args), onNext: page => pages.push(page) }
  const tree = ProjectContent(props)
  const rows = tree.props.children.find(child => child?.props?.className === 'msd-content-rows')
  rows.props.children[0].props.children[0].props.onClick()
  tree.props.children.at(-1).props.onClick()
  assert.deepEqual(opened, [['issue', 12]])
  assert.deepEqual(pages, [3])
  const html = renderToStaticMarkup(React.createElement(ProjectContent, props))
  assert.match(html, /#12 Implement/)
  assert.match(html, /ready-for-agent/)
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
  const html = renderToStaticMarkup(React.createElement(ProjectContent, { kind: 'diff', data: { working: 'a', staged: 'b' } }))
  assert.match(html, /<pre>a<\/pre>/)
  assert.match(html, /<pre>b<\/pre>/)
})
