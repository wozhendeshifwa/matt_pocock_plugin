import './github-read.fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { domainReviewCount, domainReviews, knowledgeChanges } from './knowledge-changes.mjs'
import { knowledgeLimits, readKnowledgeFiles } from './knowledge-docs.mjs'
import { readFactory, writeFactory } from './store.mjs'

async function fixture(t) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'msd-knowledge-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)))
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ALLOW_PROTOCOL: '' })
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Local', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', 'core.hooksPath=/dev/null', ...args],
  { cwd: root, windowsHide: true, encoding: 'utf8', env }).trim()
  const commit = () => {
    git('add', '.')
    git('commit', '--quiet', '--allow-empty', '-m', 'fixture')
    return git('rev-parse', 'HEAD')
  }
  const write = (name, text) => writeFile(join(root, name), text)
  await mkdir(join(root, 'docs', 'adr'), { recursive: true })
  return { root, git, commit, write }
}

const compare = async root => knowledgeChanges(root, await readKnowledgeFiles(root))

test('no parent discovery, no claims without Git, additions in an unborn repository', async t => {
  const { root, git, write } = await fixture(t)
  await write('Glossary.md', '本地术语\n')
  assert.match((await compare(root)).warnings.join(), /没有 Git/)
  git('init', '--quiet')
  const first = await compare(root)
  assert.equal(first.basis, '尚无提交')
  assert.deepEqual(first.changes, [
    { file: 'Glossary.md', kind: 'added', lines: [{ kind: 'add', text: '本地术语' }], truncated: false },
  ])
  assert.match((await compare(join(root, 'docs'))).warnings.join(), /没有 Git/)
  await write('.git/HEAD', 'invalid\n')
  const invalid = await compare(root)
  assert.equal(invalid.basis, '无法对照')
  assert.deepEqual(invalid.changes, [])
})

test('pinned HEAD vs staged, unstaged, untracked, removed and renamed docs with real hunk context', async t => {
  const { root, git, commit, write } = await fixture(t)
  git('init', '--quiet')
  await write('gLoSsArY.Md', '\uFEFFa\nb\nc\nd\ne\nf\ng\nh\ni\nj\nk\nl\nm\nn\no\np\n')
  await write('docs/adr/旧.md', '旧条目\n')
  await write('docs/adr/plain.MD', 'unchanged\n')
  await write('docs/adr/removed.md', 'gone\n')
  await write('docs/adr/.private.md', 'hidden')
  await mkdir(join(root, 'docs/adr/nested'))
  await write('docs/adr/nested/not.md', 'hidden')
  await write('README.md', 'outside the scope')
  const oid = commit()
  await write('docs/adr/plain.MD', '\uFEFFunchanged\r\n')
  await write('gLoSsArY.Md', 'staged\n')
  git('add', 'gLoSsArY.Md')
  await write('gLoSsArY.Md', 'a\nb\ncd\nd\ne\nf\ng\nh\ni\nj\nk\nl\nm\nnew\no\np\n')
  git('mv', 'docs/adr/旧.md', 'docs/adr/新.md')
  await write('docs/adr/new.md', 'new entry\n')
  await unlink(join(root, 'docs/adr/removed.md'))
  await unlink(join(root, 'docs/adr/nested/not.md'))
  await unlink(join(root, 'README.md'))
  const { basis, warnings, changes } = await compare(root)
  assert.equal(basis, 'HEAD ' + oid.slice(0, 12))
  assert.deepEqual(warnings, [])
  assert.deepEqual(Object.fromEntries(changes.map(row => [row.file, row.kind])), {
    'gLoSsArY.Md': 'modified', 'docs/adr/new.md': 'added', 'docs/adr/旧.md': 'deleted',
    'docs/adr/新.md': 'added', 'docs/adr/removed.md': 'deleted',
  })
  assert.deepEqual(changes.find(row => row.file === 'docs/adr/旧.md').lines, [{ kind: 'remove', text: '旧条目' }])
  const glossary = changes.find(row => row.file === 'gLoSsArY.Md')
  assert.equal(glossary.truncated, false)
  assert.deepEqual(glossary.lines.map(({ kind, text }) => [kind, text]), [
    ['context', 'a'], ['context', 'b'], ['remove', 'c'], ['add', 'cd'], ['context', 'd'], ['context', 'e'],
    ['context', 'f'], ['gap', '… 4 行未变 …'], ['context', 'k'], ['context', 'l'], ['context', 'm'],
    ['remove', 'n'], ['add', 'new'], ['context', 'o'], ['context', 'p'],
  ])
})

test('raw objects never run configured diff/clean/smudge/fsmonitor drivers, mutate the index or honor inherited Git overrides', async t => {
  const { root, git, commit, write } = await fixture(t)
  git('init', '--quiet')
  await write('GLOSSARY.md', 'raw\n')
  await write('.gitattributes', '*.md filter=probe diff=probe\n')
  commit()
  await write('GLOSSARY.md', 'live\n')
  const index = await readFile(join(root, '.git', 'index'))
  for (const key of ['core.fsmonitor', 'diff.external', 'diff.probe.textconv', 'filter.probe.clean', 'filter.probe.smudge']) {
    git('config', key, 'echo invoked > marker')
  }
  const original = process.env.GIT_DIR
  process.env.GIT_DIR = join(root, 'missing')
  try {
    const result = await compare(root)
    assert.deepEqual(result.warnings, [])
    assert.deepEqual(result.changes[0].lines, [{ kind: 'remove', text: 'raw' }, { kind: 'add', text: 'live' }])
    assert.deepEqual(await readFile(join(root, '.git', 'index')), index)
    await assert.rejects(readFile(join(root, 'marker')), { code: 'ENOENT' })
  } finally {
    if (original === undefined) delete process.env.GIT_DIR
    else process.env.GIT_DIR = original
  }
})

test('accept a registered worktree, reject an invalid backlink, arbitrary gitdir or object directory redirect', async t => {
  const { root, git, write, commit } = await fixture(t)
  git('init', '--quiet')
  await write('GLOSSARY.md', 'head\n')
  const oid = commit()
  const dir = join(root, '.git/worktrees/fixture')
  const checkout = join(root, 'checkout')
  await mkdir(dir, { recursive: true })
  await mkdir(checkout)
  await write('checkout/.git', 'gitdir: ' + dir + '\n')
  await write('checkout/GLOSSARY.md', 'changed\n')
  await write('.git/worktrees/fixture/HEAD', oid + '\n')
  await write('.git/worktrees/fixture/commondir', '../..\n')
  await write('.git/worktrees/fixture/gitdir', join(checkout, '.git') + '\n')
  const good = await compare(checkout)
  assert.equal(good.basis, 'HEAD ' + oid.slice(0, 12))
  assert.equal(good.changes[0].kind, 'modified')
  await write('.git/worktrees/fixture/gitdir', join(root, '.git') + '\n')
  assert.equal((await compare(checkout)).basis, '无法对照')
  await write('checkout/.git', 'gitdir: ' + join(root, '.git') + '\n')
  assert.equal((await compare(checkout)).basis, '无法对照')
  await write('.git/objects/info/alternates', join(root, 'other') + '\n')
  assert.equal((await compare(root)).basis, '无法对照')
  await unlink(join(root, '.git/objects/info/alternates'))
  await symlink(checkout, join(root, '.git/objects/redirect'), 'junction')
  assert.equal((await compare(root)).basis, '无法对照')
})

test('skip unusable blobs and unreadable checkout paths without reporting false additions/deletions', async t => {
  const { root, git, write, commit } = await fixture(t)
  git('init', '--quiet')
  await write('GLOSSARY.md', 'old\n')
  await write('docs/adr/large.md', 'x'.repeat(knowledgeLimits.fileBytes + 1))
  await write('docs/adr/binary.md', Buffer.from([0xff]))
  await write('docs/adr/tracked.md', 'tracked\n')
  commit()
  await write('docs/adr/large.md', 'small\n')
  await write('docs/adr/binary.md', 'now text\n')
  await write('docs/adr/tracked.md', '\0')
  await write('GLOSSARY.md', 'new\n')
  const result = await compare(root)
  assert.match(result.warnings.join(), /HEAD/)
  assert.match(result.warnings.join(), /删除/)
  assert.deepEqual(result.changes.map(row => row.file), ['GLOSSARY.md'])
  const other = await fixture(t)
  await symlink(root, join(other.root, 'repo'), 'junction')
  assert.equal((await compare(join(other.root, 'repo'))).basis, '无法对照')
})

test('large comparisons bound work, lines and payload while retaining both sides and file identities', async t => {
  const { root, git, commit, write } = await fixture(t)
  git('init', '--quiet')
  await write('GLOSSARY.md', 'a\n'.repeat(5000))
  await write('docs/adr/empty.md', '')
  await write('docs/adr/newline.md', 'tail\n')
  commit()
  await write('GLOSSARY.md', 'b\n'.repeat(5000))
  await unlink(join(root, 'docs/adr/empty.md'))
  await write('docs/adr/newline.md', 'tail')
  for (let k = 0; k < 10; k++) await write('docs/adr/wide-' + k + '.md', ('x'.repeat(950) + '\n').repeat(100))
  const result = await compare(root)
  assert.match(result.warnings.join(), /截断/)
  assert.ok(Buffer.byteLength(JSON.stringify(result)) < 400 * 1024)
  assert.equal(result.changes.length, 13)
  assert.ok(result.changes.some(row => row.truncated && !row.lines.length))
  const first = result.changes.find(row => row.file === 'GLOSSARY.md')
  assert.ok(first.truncated)
  assert.ok(first.lines.some(row => row.kind === 'remove' && row.text === 'a'))
  assert.ok(first.lines.some(row => row.kind === 'add' && row.text === 'b'))
  assert.equal(result.changes.find(row => row.file === 'docs/adr/empty.md').kind, 'deleted')
  assert.ok(result.changes.find(row => row.file.endsWith('newline.md')).lines.some(row => row.text === '末行无换行'))
})

test('a full rename of 128 long Unicode filenames preserves every status inside the response budget', async t => {
  const { root, git, write, commit } = await fixture(t)
  git('init', '--quiet')
  const names = Array.from({ length: knowledgeLimits.adrs }, (_, index) => '条'.repeat(60) + index + '.md')
  await Promise.all(names.map(name => write('docs/adr/old-' + name, 'old\n')))
  commit()
  const files = names.map(name => ({ file: 'docs/adr/new-' + name, text: 'x'.repeat(300) + '\n' + 'y\n'.repeat(100) }))
  const result = await knowledgeChanges(root, { files })
  assert.equal(result.changes.length, names.length * 2)
  assert.equal(result.changes.filter(change => change.kind === 'deleted').length, names.length)
  assert.ok(result.changes.some(change => change.truncated))
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 400 * 1024)
})

test('real factory reports preserve proof, failed review and superseded records across a checkout change', async t => {
  const { root, write } = await fixture(t)
  let snapshot = await readFactory(root)
  async function record(action) {
    const { projectId, head, revision } = snapshot
    snapshot = await writeFactory(root, { projectId, head, revision, map: '42', requestId: randomUUID(), ...action })
  }
  await record({ op: 'create', title: '术语', mode: 'interactive', strategy: 'standard', scope: 'workflow',
    criteria: [{ id: 'k', text: '文档', needs: ['test'], dependsOn: [] }] })
  await record({ op: 'counter', action: 'define', criterion: 'k', caseId: 'c', input: '无文档', expected: '空列表' })
  await record({ op: 'counter', action: 'verify', criterion: 'k', caseId: 'c', result: 'pass', actor: 'tester',
    actual: '列表项 0', proof: 'empty.log' })
  await record({ op: 'evidence', kind: 'test', criterion: 'k', actor: 'tester', result: 'pass', proof: 'list.log' })
  const spec = { op: 'evidence', kind: 'spec', criterion: 'k', actor: 'reviewer' }
  const proof = '术语截图 1\r\ndomain: updated | GLOSSARY.md 第 2 行\r\n'
  await record({ ...spec, result: 'pass', proof })
  await record({ ...spec, result: 'pass', proof: '交互截图 2\ndomain: unchanged | 只修正了配色' })
  const stable = structuredClone(snapshot)
  const reports = domainReviews(stable)
  assert.equal(domainReviewCount(stable), 2)
  assert.deepEqual(stable, snapshot)
  assert.equal(reports[0].finding, 'unchanged')
  assert.equal(reports[0].detail, '只修正了配色')
  assert.equal(reports[0].current, true)
  assert.deepEqual(reports[1], { map: '42', criterion: 'k', actor: 'reviewer',
    at: snapshot.runs[0].events[4].at, revision: 5, head: snapshot.head, result: 'pass', proof,
    finding: 'updated', detail: 'GLOSSARY.md 第 2 行', current: false })
  await record({ ...spec, result: 'fail', proof: '与 ADR-001 冲突，截图 3' })
  const failed = domainReviews(snapshot)
  assert.deepEqual(failed.map(row => [row.result, row.finding, row.current]), [
    ['fail', 'missing', true], ['pass', 'unchanged', false], ['pass', 'updated', false],
  ])
  assert.equal(failed[0].proof, '与 ADR-001 冲突，截图 3')
  await write('GLOSSARY.md', 'new')
  const after = domainReviews(await readFactory(root))
  assert.equal(after.length, 3)
  assert.ok(after.every(report => !report.current))
})

test('ambiguous historical footers are not findings, even when a second declaration is hidden', () => {
  const events = ['old proof', 'report\ndomain: updated | ', 'domain: updated | x\nthen text', 'domain: updated | \u200b',
    'report\ndo\u200bmain: updated | x\ndomain: unchanged | y', 'report\ndomain: updated | x domain: unchanged | y',
  ].map((proof, revision) => ({ op: 'evidence', kind: 'spec', revision, proof, head: 'A', unverified: true }))
  const snapshot = { head: 'A', runs: [{ map: '1', events, criteria: [{ evidence: events }] }] }
  assert.equal(domainReviewCount(snapshot), 6)
  for (const review of domainReviews(snapshot)) {
    assert.equal(review.unverified, true)
    assert.equal(review.finding, 'missing')
    assert.equal(review.current, false)
  }
})

test('large cross-map history exposes exact report count and returns newest complete reports within 500 KiB', () => {
  const events = Array.from({ length: 200 }, (_, revision) => ({
    op: 'evidence', kind: 'spec', proof: '证'.repeat(1000), revision, head: 'old', result: 'fail',
  }))
  const snapshot = { head: 'new', runs: [0, 1].map(index => ({
    map: String(index + 1), criteria: [], events: events.filter(row => row.revision % 2 === index),
  })) }
  const result = domainReviews(snapshot)
  assert.equal(domainReviewCount(snapshot), 200)
  assert.ok(result.length < 200 && result.length > 0)
  assert.ok(result.every((row, index) => row.revision === 199 - index && row.proof.length === 1000))
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 500 * 1024)
})
