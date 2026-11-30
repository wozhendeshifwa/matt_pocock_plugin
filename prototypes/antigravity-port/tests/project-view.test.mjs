import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { JSDOM } from 'jsdom'
import { projectView } from '../../../shared/mattskillsdeck/project-view.mjs'
import { createProjectContent } from '../../../shared/mattskillsdeck/project-content.mjs'
import { createProjectBody } from '../../../shared/mattskillsdeck/project-body.mjs'
import { createProjectIdentity } from '../../../shared/mattskillsdeck/project-identity.mjs'
import { createProjectHierarchy } from '../../../shared/mattskillsdeck/project-hierarchy.mjs'
import { createProjectRelations } from '../../../shared/mattskillsdeck/project-relations.mjs'
import { createProjectComment } from '../../../shared/mattskillsdeck/project-comment.mjs'

const ProjectContent = createProjectContent(React)
const ProjectBody = createProjectBody(React)
const ProjectIdentity = createProjectIdentity(React)

test('shared list row composes host facts and keeps navigation separate from actions', async () => {
  const dom = new JSDOM('<main id="content"></main>')
  const previous = { window: globalThis.window, document: globalThis.document,
    act: globalThis.IS_REACT_ACT_ENVIRONMENT }
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const mount = dom.window.document.getElementById('content')
  const root = createRoot(mount)
  const events = []
  const Tip = ({ children }) => children
  try {
    await act(async () => root.render(React.createElement(ProjectContent, {
      kind: 'list-row',
      data: {
        identity: 'a:42', number: 42, title: 'Shared map', isMap: true, isOpen: true,
        mapStats: { total: 3, closed: 1 }, numberColor: '#c084fc',
        effortId: 'a', multiEffort: true, labels: [{ name: 'spec', text: 'spec 1/3', specCount: '1/3', color: '123456' }],
        blocked: true, blockedMap: 7,
        text: { rowTip: 'Map detail', mapChip: 'Map', writing: 'Updating', fullTitle: 'Full title',
          closed: 'Closed', tagsTitle: 'Labels', blocked: 'Blocked', blockedTip: 'Blocked by #7' },
      },
      classes: { row: 'dsws-aggrow', tags: 'dsws-tags', labelDataAttribute: 'data-dsws-labels' },
      Tip,
      Icon: ({ n }) => React.createElement('i', null, n),
      actions: React.createElement('button', { onClick: event => { event.stopPropagation(); events.push('action') } }, 'Run'),
      onOpen: () => events.push('open'),
      onBlocked: event => { event.stopPropagation(); events.push('blocked') },
    })))
    assert.match(mount.textContent, /#42.*Shared map.*1\/3.*spec 1\/3.*Blocked.*Run/)
    assert.equal(mount.querySelector('[data-dsws-labels]').getAttribute('data-dsws-labels'), '["spec"]')
    await act(async () => {
      mount.querySelector('button').click()
      mount.querySelector('.dsws-aggrow').click()
    })
    assert.deepEqual(events, ['action', 'open'])
  } finally {
    await act(async () => root.unmount())
    globalThis.window = previous.window
    globalThis.document = previous.document
    globalThis.IS_REACT_ACT_ENVIRONMENT = previous.act
    dom.window.close()
  }
})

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
  rows.props.children[0].props.onOpen()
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
  assert.deepEqual(view.comments, [{ author: 'reviewer', body: 'Needs evidence', url: '', date: '', association: '' }])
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

test('PR content distinguishes merged and draft rows and keeps the selected PR number', () => {
  const opened = []
  const data = { prs: [
    { number: 8, title: 'Merged change', state: 'closed', mergedAt: '2026-11-30T00:00:00Z', labels: [{ name: 'release', color: 'a855f7' }] },
    { number: 9, title: 'Draft change', state: 'open', draft: true, author: { login: 'alice' } },
  ] }
  const view = projectView('prs', data)
  assert.deepEqual(view.rows.map(row => [row.number, row.state, row.labels]), [
    [8, 'merged', ['release']], [9, 'draft', []],
  ])
  const html = renderToStaticMarkup(React.createElement(ProjectContent, {
    kind: 'prs', data, onOpen: (...args) => opened.push(args),
  }))
  assert.match(html, /data-msd-pr-state="merged"/)
  assert.match(html, /data-msd-pr-state="draft"/)
  assert.match(html, /@alice/)
  assert.match(html, /class="msd-pr-label" style="color:#a855f7/)
  assert.match(html, /<svg[^>]+aria-hidden="true"/)
  const tree = ProjectContent({ kind: 'prs', data, onOpen: (...args) => opened.push(args) })
  const rows = tree.props.children.find(child => child?.props?.className === 'msd-content-rows')
  rows.props.children[0].props.onOpen()
  assert.deepEqual(opened, [['pr', 8]])
})

test('Git content presents a branch identity above status and history', () => {
  const html = renderToStaticMarkup(React.createElement(ProjectContent, {
    kind: 'git', data: { initialized: true, headExists: true, status: '## topic...origin/topic\n M readme.md', log: 'a1b2c3 first' },
  }))
  assert.match(html, /data-msd-git-identity/)
  assert.match(html, /topic/)
  assert.ok(html.indexOf('data-msd-git-identity') < html.indexOf('工作区状态'))
})

test('shared React content mounts and routes row and pagination clicks', async () => {
  const dom = new JSDOM('<main id="content"></main>')
  const previous = { window: globalThis.window, document: globalThis.document,
    act: globalThis.IS_REACT_ACT_ENVIRONMENT }
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const mount = dom.window.document.getElementById('content')
  const root = createRoot(mount)
  const events = []
  try {
    await act(async () => root.render(React.createElement(ProjectContent, {
      kind: 'map', data: { map: { number: 1, title: 'Roadmap', body: 'Destination' },
        tickets: [{ number: 3, title: 'Implement', state: 'open' }], page: 1, hasMore: true },
      onOpen: (...args) => events.push(['open', ...args]),
      onNext: page => events.push(['page', page]),
    })))
    assert.match(mount.textContent, /Destination/)
    assert.match(mount.textContent, /#3 Implement/)
    await act(async () => {
      mount.querySelector('.msd-content-row').click()
      mount.querySelector('.msd-content > button:last-child').click()
    })
    assert.deepEqual(events, [['open', 'issue', 3], ['page', 2]])
  } finally {
    await act(async () => root.unmount())
    globalThis.window = previous.window
    globalThis.document = previous.document
    globalThis.IS_REACT_ACT_ENVIRONMENT = previous.act
    dom.window.close()
  }
})

test('shared detail body renders formatted content or a truthful empty state', () => {
  const formatted = renderToStaticMarkup(React.createElement(ProjectBody, {
    as: 'div', body: '**Destination**', emptyText: 'No destination',
    renderBody: body => React.createElement('strong', null, body),
  }))
  assert.equal(formatted, '<div><strong>**Destination**</strong></div>')
  const empty = renderToStaticMarkup(React.createElement(ProjectBody, {
    as: 'div', body: '  ', emptyText: 'No destination',
    renderBody: () => assert.fail('Empty bodies must not enter Markdown rendering'),
  }))
  assert.equal(empty, '<div>No destination</div>')
  const mapWhitespace = renderToStaticMarkup(React.createElement(ProjectBody, {
    as: 'div', body: '  ', emptyText: 'No destination', emptyWhenBlank: false,
  }))
  assert.equal(mapWhitespace, '<div>  </div>')
})

test('shared identity preserves host-selected tag and title while adding issue number only when requested', () => {
  assert.equal(renderToStaticMarkup(React.createElement(ProjectIdentity, {
    as: 'strong', number: 23, title: '<unsafe>', showNumber: true,
  })), '<strong>#23 &lt;unsafe&gt;</strong>')
  assert.equal(renderToStaticMarkup(React.createElement(ProjectIdentity, {
    as: 'span', className: 'dsws-tt-wrap', number: 23, title: 'Map',
  })), '<span class="dsws-tt-wrap">Map</span>')
})

test('map hierarchy follows known dependency depth and leaves unknown edges separate', () => {
  const data = { map: { number: 1, title: 'Map' }, tickets: [
    { number: 2, title: 'First', dependencies: { known: true, blockedBy: [] } },
    { number: 3, title: 'Second', dependencies: { known: true, blockedBy: [{ number: 2 }] } },
    { number: 4, title: 'Unknown', dependencies: { known: false } },
  ] }
  const view = projectView('map', data)
  assert.deepEqual(view.layers.map(layer => [layer.number, layer.tickets.map(ticket => ticket.number)]),
    [[1, [2]], [2, [3]], ['?', [4]]])
  const html = renderToStaticMarkup(React.createElement(ProjectContent, { kind: 'map', data }))
  assert.match(html, /第 1 层/)
  assert.match(html, /第 2 层/)
  assert.match(html, /依赖未知/)
  assert.match(html, /被 #2 阻塞/)
  const partial = projectView('map', { ...data, page: 2, tickets: [data.tickets[1]] })
  assert.equal(partial.layers[0].number, '?')
  assert.match(renderToStaticMarkup(React.createElement(ProjectContent,
    { kind: 'map', data: { ...data, page: 1, hasMore: true } })), /全图未汇总/)
})

test('the shared map detail composes semantic layers, blockers and host actions', async () => {
  const dom = new JSDOM('<main id="content"></main>')
  const previous = { window: globalThis.window, document: globalThis.document,
    act: globalThis.IS_REACT_ACT_ENVIRONMENT }
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const root = createRoot(dom.window.document.getElementById('content'))
  const calls = []
  try {
    await act(async () => root.render(React.createElement(ProjectContent, {
      kind: 'map-detail', data: { map: { number: 1, title: 'Roadmap', destination: 'Destination', notes: 'Notes' },
        currentLayer: 0, layers: [
          { number: 1, title: '第 1 层', gate: 'open', current: true, tickets: [{ item: { number: 2, title: 'Ready', state: 'OPEN' } }] },
          { number: 2, title: '第 2 层', gate: 'lock', tickets: [{ item: { number: 3, title: 'Blocked', state: 'OPEN' }, blocked: true, fog: true, blockerText: '#2' }] },
        ] },
      ui: { onTicketOpen: item => calls.push(['open', item.number]),
        renderTicketActions: item => item.number === 2 ? React.createElement('button', { type: 'button', onClick: event => {
          event.stopPropagation(); calls.push(['action', item.number])
        } }, 'Advance') : null,
        renderGateIcon: layer => layer.gate,
        renderBlocked: () => 'blocked by #2' },
    })))
    const mount = dom.window.document.getElementById('content')
    assert.equal(mount.querySelectorAll('.msd-map-layerbox').length, 2)
    assert.match(mount.textContent, /blocked by #2/)
    assert.equal(mount.querySelector('.msd-map-gate .lock').textContent, 'lock')
    await act(async () => mount.querySelector('button').click())
    await act(async () => mount.querySelector('[aria-label="#3 Blocked"]').dispatchEvent(
      new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    assert.deepEqual(calls, [['action', 2], ['open', 3]])
  } finally {
    await act(async () => root.unmount())
    globalThis.window = previous.window
    globalThis.document = previous.document
    globalThis.IS_REACT_ACT_ENVIRONMENT = previous.act
    dom.window.close()
  }
})

test('shared Issue detail and comments use semantic records while host owns input actions', () => {
  const detail = renderToStaticMarkup(React.createElement(ProjectContent, {
    kind: 'issue-detail', data: { issue: { number: 7, title: 'Task', body: '**Body**', state: 'OPEN' },
      bodyLoaded: true, open: true, stateColor: '#3fb950', stateLabel: 'Open',
      labels: [{ name: 'ready-for-agent' }], parentMap: { number: 1, title: 'Roadmap' } },
  }))
  assert.match(detail, /Task/)
  assert.match(detail, /ready-for-agent/)
  assert.match(detail, /\*\*Body\*\*/)
  assert.match(detail, /#1 Roadmap/)
  assert.match(detail, /msd-issue-number/)
  assert.doesNotMatch(detail, /dsws-/)
  const comments = renderToStaticMarkup(React.createElement(ProjectContent, {
    kind: 'issue-comments', data: { loaded: true, confirmedIndex: 0,
      comments: [{ author: { login: 'reviewer' }, body: 'Review', createdAt: '2026-12-01' }] },
  }))
  assert.match(comments, /@reviewer/)
  assert.match(comments, /msd-comment-added/)
  assert.doesNotMatch(comments, /textarea/)
  const relations = renderToStaticMarkup(React.createElement(ProjectContent, {
    kind: 'issue-relations', data: { children: [{ number: 8, title: 'Child', state: 'OPEN' }],
      childrenTotal: 1, blockers: [{ number: 9, title: 'Blocker' }] },
  }))
  assert.match(relations, /#8/)
  assert.match(relations, /#9/)
  assert.match(relations, /阻塞关系/)
  assert.match(relations, /msd-relation-row/)
  assert.doesNotMatch(relations, /dsws-/)
})

test('host class injection preserves existing detail and relation selectors', () => {
  const detail = renderToStaticMarkup(React.createElement(ProjectContent, {
    kind: 'issue-detail', data: { issue: { number: 7, title: 'Task' }, open: true },
    ui: { classes: { issueNumber: 'dsws-idnum', issueTitle: 'dsws-tt-wrap', chip: 'dsws-chip' } },
  }))
  assert.match(detail, /dsws-idnum/)
  assert.match(detail, /dsws-tt-wrap/)
  const relations = renderToStaticMarkup(React.createElement(ProjectContent, {
    kind: 'issue-relations', data: { children: [{ number: 8, title: 'Child' }] },
    ui: { classes: { row: 'dsws-aggrow', number: 'dsws-idnum' } },
  }))
  assert.match(relations, /dsws-aggrow/)
  assert.match(relations, /dsws-idnum/)
})

test('shared relation rows preserve keyboard navigation and comment cards show loaded content', async () => {
  const Relations = createProjectRelations(React)
  const Comment = createProjectComment(React)
  const Hierarchy = createProjectHierarchy(React)
  const dom = new JSDOM('<main id="content"></main>')
  const previous = { window: globalThis.window, document: globalThis.document,
    act: globalThis.IS_REACT_ACT_ENVIRONMENT }
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const root = createRoot(dom.window.document.getElementById('content'))
  const opened = []
  try {
    await act(async () => root.render(React.createElement('div', null,
      React.createElement(Relations, { label: '阻塞关系', items: [{ number: 9, title: 'Blocker' }],
        onOpen: item => opened.push(item.number) }),
      React.createElement(Comment, { comment: { author: 'reviewer', body: '**Review**', date: '2026-12-01' } }),
      React.createElement(Hierarchy, { layers: [{ number: 1, tickets: [{ number: 2 }] }],
        renderTicket: item => React.createElement('span', null, `#${item.number}`) }))))
    const row = dom.window.document.querySelector('[data-msd-relation] [role="button"]')
    await act(async () => row.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    assert.deepEqual(opened, [9])
    assert.match(dom.window.document.body.textContent, /@reviewer/)
    assert.match(dom.window.document.body.textContent, /\*\*Review\*\*/)
    assert.match(dom.window.document.body.textContent, /#2/)
  } finally {
    await act(async () => root.unmount())
    globalThis.window = previous.window
    globalThis.document = previous.document
    globalThis.IS_REACT_ACT_ENVIRONMENT = previous.act
    dom.window.close()
  }
})

test('shared row keeps effort identity, keyboard navigation and independent action slot', async () => {
  const dom = new JSDOM('<main id="content"></main>')
  const previous = { window: globalThis.window, document: globalThis.document,
    act: globalThis.IS_REACT_ACT_ENVIRONMENT }
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const root = createRoot(dom.window.document.getElementById('content'))
  const events = []
  try {
    await act(async () => root.render(React.createElement(ProjectContent, {
      kind: 'issues', data: { issues: [{ key: 'one', number: 7, effortId: 'alpha', title: 'Task' }] },
      onOpen: (...args) => events.push(['open', ...args]),
      renderActions: () => React.createElement('button', { type: 'button', onClick: event => {
        event.stopPropagation(); events.push(['action'])
      } }, 'Act'),
    })))
    const row = dom.window.document.querySelector('.msd-content-row')
    assert.equal(row.getAttribute('aria-label'), '#one Task')
    assert.equal(row.getAttribute('tabindex'), '0')
    await act(async () => row.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    await act(async () => row.querySelector('button').click())
    assert.deepEqual(events, [['open', 'issue', 7, 'alpha'], ['action']])
  } finally {
    await act(async () => root.unmount())
    globalThis.window = previous.window
    globalThis.document = previous.document
    globalThis.IS_REACT_ACT_ENVIRONMENT = previous.act
    dom.window.close()
  }
})

test('Issue children and comments use independent page controls', async () => {
  const dom = new JSDOM('<main id="content"></main>')
  const previous = { window: globalThis.window, document: globalThis.document,
    act: globalThis.IS_REACT_ACT_ENVIRONMENT }
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const root = createRoot(dom.window.document.getElementById('content'))
  const events = []
  try {
    await act(async () => root.render(React.createElement(ProjectContent, {
      kind: 'issue', data: { issue: { number: 7, title: 'Parent' }, dependencies: { known: true, blockedBy: [] },
        children: [{ number: 8, title: 'Child' }], childrenPage: 2, childrenHasMore: true,
        comments: [{ user: { login: 'reviewer' }, body: 'Review' }], page: 3, hasMore: true },
      onNextChildren: page => events.push(['children', page]),
      onNext: page => events.push(['comments', page]),
    })))
    const controls = [...dom.window.document.querySelectorAll('button')]
    await act(async () => {
      controls.find(button => button.textContent === '上一页子票').click()
      controls.find(button => button.textContent === '下一页子票').click()
      controls.find(button => button.textContent === '下一页评论').click()
    })
    assert.deepEqual(events, [['children', 1], ['children', 3], ['comments', 4]])
  } finally {
    await act(async () => root.unmount())
    globalThis.window = previous.window
    globalThis.document = previous.document
    globalThis.IS_REACT_ACT_ENVIRONMENT = previous.act
    dom.window.close()
  }
})

test('shared relation footer exposes a truthful route beyond the in-panel child limit', () => {
  const Relations = createProjectRelations(React)
  const html = renderToStaticMarkup(React.createElement(Relations, {
    label: '子票', items: [{ number: 2, title: 'Loaded' }], total: 51,
    footer: React.createElement('a', { href: 'https://github.com/example/repo/issues/1' }, '查看全部'),
  }))
  assert.match(html, /子票 51/)
  assert.match(html, /#2/)
  assert.match(html, /查看全部/)
})
