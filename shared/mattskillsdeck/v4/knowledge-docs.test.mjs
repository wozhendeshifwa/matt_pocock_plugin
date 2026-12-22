import assert from 'node:assert/strict'
import { link, mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { isKnowledgeFile, knowledgeLimits, readKnowledge, readKnowledgeFiles } from './knowledge-docs.mjs'

async function project(t, files = {}) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'deck-knowledge-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const [name, text] of Object.entries(files)) {
    const path = join(root, name)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, text)
  }
  return root
}

test('an empty project remains empty, and an unbound path never falls back to cwd', async t => {
  const root = await project(t)
  const { revision, ...data } = await readKnowledge(root)
  assert.deepEqual(data, { terms: [], adrs: [], warnings: [] })
  assert.match(revision, /^[a-f0-9]{64}$/)
  assert.deepEqual(await readdir(root), [])
  for (const invalid of [undefined, '', '.', '..']) {
    const missing = await readKnowledgeFiles(invalid)
    assert.deepEqual(missing.files, [])
    assert.ok(missing.warnings.length)
  }
})

test('repository-style glossary, status preamble and history preserve provenance and symmetric links', async t => {
  const glossary = '# MattSkillsDeck\r\n\r\n## Language\r\n\r\n**规格地图**：\r\n其直属**实施票**描述实现这份规格所需的工作。\r\n\r\n**实施票**：\r\n**规格地图**下可单独验收的一项交付工作。\r\n_Avoid_：任务卡、Task ticket\r\n'
  const body = '# Codex 看板由聊天进入，内容按项目隔离\n\n已采纳。2026-11-07 经 #23 实测，原先的全局入口要求已弃用。当前使用 `thread` 入口。见 [边界](0002-test.md)。\n\n## 历史记录\n\n状态：已拒绝。实施票'
  const root = await project(t, {
    'gLoSsArY.MD': '\uFEFF' + glossary,
    'docs/adr/0001-board.md': body,
    'docs/adr/0002-test.md': '# 侧栏\n\n状态：已采纳，2026-11-30。\n\n使用规格地图。',
    'docs/adr/nested/private.md': 'secret', 'docs/adr/other.txt': 'secret', 'more/GLOSSARY.md': 'secret',
  })
  const snapshot = await readKnowledgeFiles(root)
  const data = await readKnowledge(root)
  assert.equal(snapshot.files.length, 3)
  assert.deepEqual(snapshot.files[0], { file: 'gLoSsArY.MD', text: glossary })
  assert.equal(data.revision, snapshot.revision)
  assert.deepEqual(data.warnings, [])
  assert.deepEqual(data, JSON.parse(JSON.stringify(data)))
  assert.deepEqual(data.terms.map(item => [item.name, item.line]), [['规格地图', 5], ['实施票', 8]])
  const [map, ticket] = data.terms, [board, panel] = data.adrs
  assert.deepEqual(ticket.avoid, ['任务卡', 'Task ticket'])
  assert.ok(!ticket.definition.includes('Avoid'))
  assert.equal(board.status, 'accepted')
  assert.equal(board.number, '0001')
  assert.equal(board.date, '2026-11-07')
  assert.equal(board.body, body)
  assert.equal(panel.date, '2026-11-30')
  assert.deepEqual(board.related, [panel.id])
  assert.deepEqual(ticket.related, [map.id])
  assert.ok(map.related.includes(panel.id))
  assert.ok(panel.related.includes(map.id))
  assert.ok(panel.related.includes(board.id))
  assert.ok(!JSON.stringify(data).includes('secret'))
  await writeFile(join(root, 'gLoSsArY.MD'), glossary.replace('直属', '直接'))
  const updated = await readKnowledge(root)
  assert.notEqual(data.revision, updated.revision)
  assert.equal(updated.terms[0].id, map.id)
})

test('common glossary layouts and explicit anchors; aliases and fenced examples are excluded', async t => {
  const root = await project(t, {
    'GLOSSARY.md': [
      '## Language', '- **Worker:** One participant.', '*Avoid:* Agent, helper',
      '### Worker brief', 'Instructions for a Worker.', 'Kept across lines.',
      '| Term | Definition | Avoid |', '| :--- | --- | --- |', '| `Agent` | A controller | robot |',
      '', 'Invoice', ': Amount due.', '~~~md', '**Fake**: example', '~~~',
      '', '**A+B** — See [decision](docs/adr/record.md).',
    ].join('\n'),
    'docs/adr/record.md': '# ADR-21: Policy\n\n## Status\nProposed\n\n## Rationale\nUse [this](../../GLOSSARY.md#worker-brief) for repeatability.',
  })
  const { terms, adrs: [record] } = await readKnowledge(root)
  assert.deepEqual(terms.map(item => item.name), ['Worker', 'Worker brief', 'Agent', 'Invoice', 'A+B'])
  assert.deepEqual(terms[0].avoid, ['Agent', 'helper'])
  assert.ok(!terms[0].related.includes(terms[2].id))
  assert.ok(terms[1].definition.includes('\nKept across lines.'))
  assert.deepEqual(terms[2].avoid, ['robot'])
  assert.equal(terms[3].definition, 'Amount due.')
  assert.equal(record.number, '21')
  assert.equal(record.status, 'proposed')
  assert.equal(record.summary, 'Use this for repeatability.')
  assert.ok(record.related.includes(terms[1].id))
  assert.ok(record.related.includes(terms[4].id))
})

test('only current declarations determine status, and current rationale outranks context', async t => {
  const root = await project(t, {
    'docs/adr/001.md': '# 旧版\n\n状态：已被 ADR-002 取代。\n\n## 背景\n旧方案。',
    'docs/adr/002.md': '# 新版\n\n**Status:** Accepted\nDate: 2024-02-29\nSupersedes: ADR-1\n\n## Context\nOld problem\n## 理由\n实施成本低。\n## 历史\n状态：已弃用',
    'docs/adr/003.md': '# 过时\n\n## 状态\n已废弃\n\n## 历史\n已采纳',
    'docs/adr/004.md': '---\nstatus: Rejected\ndate: 2025-02-29\n---\n# Trial\n\n## History\nStatus: Accepted',
    'docs/adr/005.md': '# Unknown\n\n## Context\nThe previous model was rejected.\nStatus: Deprecated\n\n## History\nStatus: Accepted',
    'docs/adr/006.md': '# Retired\n\nStatus: Superseded by [replacement](002.md)\n',
    'docs/adr/007.md': '# Unsupported\n\n<!-- Status: Accepted -->\n```\nStatus: Rejected\n```\n[external](https://example.test/ADR-001)',
  })
  const { adrs } = await readKnowledge(root)
  assert.deepEqual(adrs.map(item => item.status), ['superseded', 'accepted', 'deprecated', 'rejected', 'unknown', 'superseded', 'unknown'])
  assert.deepEqual(adrs[0].related, [adrs[1].id])
  assert.equal(adrs[1].date, '2024-02-29')
  assert.equal(adrs[1].summary, '实施成本低。')
  assert.equal(adrs[3].date, '')
  assert.equal(adrs[3].line, 5)
  assert.deepEqual(adrs[6].related, [])
})

test('status qualifiers, conflicts and subsequent replacements never silently keep an active constraint', async t => {
  const cases = [
    ['状态：已采纳，现已被 ADR-0002 替代。', 'superseded'],
    ['Status: Accepted\nSupersedes: ADR-0001', 'accepted'],
    ['Status: Accepted (superseded by ADR-0002)', 'superseded'],
    ['Status: Accepted\nSuperseded by: ADR-0002', 'superseded'],
    ['状态：已采纳\n状态：已弃用', 'deprecated'],
    ['状态：已弃用\n状态：已采纳', 'deprecated'],
    ['Status: Proposed\nStatus: Accepted', 'unknown'],
    ['Accepted formats: English and Chinese', 'unknown'],
    ['已采纳的词条会显示在下方。', 'unknown'],
    ['已采纳。2026-11-07 经 #23 实测，原先的全局入口要求已弃用。', 'accepted'],
    ['Status: Accepted\n\n## Context\nSuperseded by: another proposal', 'accepted'],
    ['## Status\nAccepted\nReplaced by: ADR-0002', 'superseded'],
    ['Status: Accepted, not superseded by ADR-0002.', 'accepted'],
  ]
  const root = await project(t, Object.fromEntries(cases.map(([body], index) =>
    ['docs/adr/' + String(index + 1).padStart(4, '0') + '.md', '# Decision\n' + body])))
  const { adrs } = await readKnowledge(root)
  assert.deepEqual(adrs.map(item => item.status), cases.map(([, expected]) => expected))
  for (const adr of adrs.filter(item => item.status === 'superseded')) {
    assert.ok(adr.related.includes(adrs[1].id), adr.file)
  }
})

test('colons inside marked definitions stay in the example instead of becoming new entries', async t => {
  const root = await project(t, {
    'GLOSSARY.md': [
      '**单元**：', '', '例如：区域单元。', '区分规则：按地区划分。', '_Avoid_：片区', '',
      '**Worker**: Performs a task.', 'Example: the assigned reviewer.', '',
      '## Terms', 'Invoice: a charge.', 'Receipt: payment record.', 'Example: a card receipt.',
    ].join('\n'),
  })
  const { terms } = await readKnowledge(root)
  assert.deepEqual(terms.map(item => item.name), ['单元', 'Worker', 'Invoice', 'Receipt'])
  assert.equal(terms[0].definition, '例如：区域单元。\n区分规则：按地区划分。')
  assert.deepEqual(terms[0].avoid, ['片区'])
  assert.equal(terms[1].definition, 'Performs a task.\nExample: the assigned reviewer.')
  assert.equal(terms[3].definition, 'payment record.\nExample: a card receipt.')
})

test('strict whitelist, invalid UTF-8, hard links and directory junctions fail closed', async t => {
  for (const path of ['docs/adr/../keys.md', 'docs/adr/.env.md', 'docs/adr/a.md:other.md',
    'docs/adr/a\\b.md', 'docs/adr/CON.md', '/GLOSSARY.md', 'docs/adr/x\n.md', '../GLOSSARY.md']) {
    assert.equal(isKnowledgeFile(path), false)
  }
  const outside = await project(t, { 'adr/secret.md': 'private' })
  const root = await project(t, { 'docs/adr/001.md': Buffer.from([0xc3, 0x28]), 'docs/adr/002.md': 'bad\0data' })
  await link(join(outside, 'adr/secret.md'), join(root, 'GLOSSARY.md'))
  const blocked = await readKnowledgeFiles(root)
  assert.deepEqual(blocked.files, [])
  assert.ok(blocked.warnings.length)
  assert.ok(!JSON.stringify(blocked).includes('private'))
  for (const name of ['docs', 'docs/adr']) {
    const target = await project(t)
    if (name === 'docs/adr') await mkdir(join(target, 'docs'))
    await symlink(name === 'docs' ? outside : join(outside, 'adr'), join(target, name), 'junction')
    const snapshot = await readKnowledgeFiles(target)
    assert.deepEqual(snapshot.files, [])
    assert.ok(snapshot.warnings.length)
  }
})

test('file count and byte limits exclude oversized and excess inputs with explicit warnings', async t => {
  const large = 'x'.repeat(knowledgeLimits.fileBytes)
  const root = await project(t, {
    'GLOSSARY.md': large + 'x',
    ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => ['docs/adr/' + i + '.md', large])),
  })
  const snapshot = await readKnowledgeFiles(root)
  assert.equal(snapshot.files.length, knowledgeLimits.totalBytes / knowledgeLimits.fileBytes)
  assert.ok(snapshot.files.every(item => item.file.startsWith('docs/adr/')))
  assert.ok(snapshot.warnings.length)
  const many = await project(t, Object.fromEntries(Array.from({ length: knowledgeLimits.adrs + 1 },
    (_, i) => ['docs/adr/' + i + '.md', '# Record'])))
  const result = await readKnowledgeFiles(many)
  assert.equal(result.files.length, knowledgeLimits.adrs)
  assert.ok(result.warnings.length)
})

test('long repeated prefixes are treated as literal terms with bounded counts and relationships', async t => {
  const prefix = 'a'.repeat(110)
  const glossary = Array.from({ length: knowledgeLimits.terms + 1 }, (_, index) =>
    '**' + prefix + index + '**: definition').join('\n')
  const root = await project(t, {
    'Glossary.md': glossary,
    'docs/adr/prefix.md': '# Prefix\nStatus' + ' '.repeat(30000) + 'unknown\n' + 'a'.repeat(65536),
    'docs/adr/all.md': '# Many links\n' + Array.from({ length: 100 }, (_, i) => prefix + i).join(' '),
  })
  const data = await readKnowledge(root)
  assert.equal(data.terms.length, knowledgeLimits.terms)
  assert.equal(data.adrs[0].related.length, 64)
  assert.deepEqual(data.adrs[1].related, [])
  assert.ok(data.warnings.some(text => text.includes('术语过多')))
  assert.ok(data.warnings.some(text => text.includes('关联较多')))
})

test('highest ADR numbers survive the document cap even without padding', async t => {
  const files = Object.fromEntries(Array.from({ length: 129 }, (_, i) =>
    [`docs/adr/ADR-${i+1}.md`, '# Decision']))
  const { adrs } = await readKnowledge(await project(t, files))
  assert.equal(adrs.length, 128)
  assert.ok(adrs.some(a => a.number === '129'))
  assert.ok(!adrs.some(a => a.number === '1'))
})
