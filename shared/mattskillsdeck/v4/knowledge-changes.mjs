import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, opendir, readFile, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { decodeKnowledgeFile, isKnowledgeFile, knowledgeLimits } from './knowledge-docs.mjs'
import { normalizedText } from './observation.mjs'

const run = promisify(execFile)
const oidPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const bytes = value => Buffer.byteLength(JSON.stringify(value)) + 1

async function inspect(path) {
  try { return await lstat(path) } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

async function directory(path) {
  if (!isAbsolute(path) || (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(path)) ||
      !(await lstat(path)).isDirectory() || relative(path, await realpath(path))) throw new Error('Unsafe directory')
}

async function pointer(path) {
  const stat = await lstat(path)
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 8192) throw new Error('Unsafe pointer')
  const value = (await readFile(path, 'utf8')).trimEnd()
  if (!value || /[\r\n\0\uFFFD]/.test(value)) throw new Error('Invalid pointer')
  return value
}

async function checkObjectStore(objects) {
  await directory(objects)
  // A pack or a two-character fanout directory can itself be a link.
  for (const path of [objects, join(objects, 'pack')]) {
    if (!await inspect(path)) continue
    let count = 0
    for await (const item of await opendir(path)) {
      if (++count > 8192 || item.isSymbolicLink()) throw new Error('Unsafe object store')
    }
  }
}

// Do not discover a repository in a parent directory. Only accept Git's
// registered worktree layout with a matching reverse link to this checkout.
async function repository(root) {
  await directory(root)
  const marker = join(root, '.git')
  const stat = await inspect(marker)
  if (!stat) return
  let gitdir = marker, common = marker
  if (stat.isFile()) {
    const location = /^gitdir: (.+)$/.exec(await pointer(marker))
    if (!location) throw new Error('Invalid worktree')
    gitdir = resolve(root, location[1])
    common = dirname(dirname(gitdir))
    if (basename(dirname(gitdir)) !== 'worktrees' || basename(common) !== '.git') throw new Error('Invalid worktree')
    await directory(gitdir)
    if (relative(common, resolve(gitdir, await pointer(join(gitdir, 'commondir')))) ||
        relative(marker, resolve(gitdir, await pointer(join(gitdir, 'gitdir'))))) throw new Error('Unregistered worktree')
  }
  await directory(common)
  await directory(join(common, 'refs'))
  await checkObjectStore(join(common, 'objects'))
  for (const path of ['refs/heads', 'config', 'packed-refs']) {
    if ((await inspect(join(common, path)))?.isSymbolicLink()) throw new Error('Unsafe Git metadata')
  }
  for (const path of ['commondir', 'objects/info/alternates', 'objects/info/http-alternates']) {
    if (await inspect(join(common, path))) throw new Error('External Git data')
  }
  const head = await pointer(join(gitdir, 'HEAD'))
  return { root, gitdir, common, head }
}

// Only tree and raw object plumbing. Never pass a worktree filename to Git,
// invoke a diff/textconv driver, consult the index or fetch a missing object.
async function git({ root, gitdir, common }, args, input) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)))
  Object.assign(env, {
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ATTR_NOSYSTEM: '1', GIT_COMMON_DIR: common,
    GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: '', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1',
  })
  const pending = run('git', ['--no-pager', '--no-optional-locks', '--git-dir=' + gitdir, '--work-tree=' + root,
    '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: dirname(process.execPath), env, windowsHide: true, timeout: 5000,
    maxBuffer: knowledgeLimits.totalBytes + 65536, encoding: 'buffer',
  })
  // A failed child can close its input early. Its exit and exact output
  // framing are checked independently of the input stream.
  pending.child.stdin?.on('error', () => {}).end(input)
  return (await pending).stdout
}

async function committed(repo, warnings) {
  const head = await git(repo, ['rev-parse', '--verify', '--quiet', 'HEAD']).catch(async error => {
    if (error.code !== 1 || error.stderr.length || !/^ref: refs\/heads\//.test(repo.head)) throw error
    // Broken or inaccessible refs must not turn every document into an addition.
    await git(repo, ['show-ref', '--exists', repo.head.slice(5)]).then(() => { throw error }, reason => {
      if (reason.code !== 2) throw reason
    })
  })
  const documents = new Map()
  if (!head) return { documents, basis: '尚无提交' }
  const oid = head.toString().trim()
  if (!oidPattern.test(oid)) throw new Error('Invalid HEAD')
  const trees = await Promise.all([[], ['--', 'docs/adr/']].map(path => git(repo, ['ls-tree', '-z', oid, ...path])))
  const blobs = []
  let adrs = 0, glossary = 0
  for (const tree of trees) {
    for (const row of new TextDecoder('utf-8', { fatal: true }).decode(tree).split('\0')) {
      const tab = row.indexOf('\t')
      const file = row.slice(tab + 1)
      if (tab < 0 || !isKnowledgeFile(file)) continue
      const [mode, type, id] = row.slice(0, tab).split(' ')
      if (documents.has(file) || !oidPattern.test(id)) throw new Error('Invalid tree')
      // Keep skipped paths distinct from paths that are absent in HEAD.
      documents.set(file, null)
      if (type !== 'blob' || !/^100(?:644|755)$/.test(mode)) continue
      if (file.includes('/') ? ++adrs > knowledgeLimits.adrs : ++glossary > 1) continue
      blobs.push({ file, id })
    }
  }
  if (blobs.length) await readBlobs(repo, blobs, documents)
  if ([...documents.values()].includes(null)) warnings.push('已跳过 HEAD 中的链接、无效文档或超过读取限制的文档。')
  return { documents, basis: 'HEAD ' + oid.slice(0, 12) }
}

async function readBlobs(repo, blobs, documents) {
  const batch = (flag, items) => git(repo, ['cat-file', flag], items.map(item => item.id + '\n').join(''))
  const headers = (await batch('--batch-check', blobs)).toString('ascii').split('\n')
  let remaining = knowledgeLimits.totalBytes
  const readable = blobs.filter(({ id }, index) => {
    const [oid, type, value] = headers[index].split(' ')
    const size = Number(value)
    if (oid !== id || type !== 'blob' || !Number.isSafeInteger(size) || size < 0 ||
        size > knowledgeLimits.fileBytes || size > remaining) return false
    remaining -= size
    return true
  })
  if (!readable.length) return
  const raw = await batch('--batch', readable)
  let offset = 0
  for (const { file, id } of readable) {
    const start = raw.indexOf(10, offset) + 1
    const header = raw.toString('ascii', offset, start - 1)
    const size = Number(header.split(' ')[2])
    if (!start || header !== id + ' blob ' + size || !Number.isSafeInteger(size) || size < 0 || raw[start + size] !== 10) {
      throw new Error('Incomplete object')
    }
    const contents = raw.subarray(start, start + size)
    const hash = createHash(id.length === 64 ? 'sha256' : 'sha1').update('blob ' + size + '\0').update(contents)
    if (hash.digest('hex') !== id) throw new Error('Incorrect blob')
    try { documents.set(file, decodeKnowledgeFile(contents)) } catch { /* skipped */ }
    offset = start + size + 1
  }
}

// Trim the common ends before computing the longest common subsequence.
// Large unmatched blocks are still an exact replacement, without quadratic work.
function matchingRuns(a, b, budget) {
  const matches = []
  let i = 0, j = 0, m = a.length, n = b.length
  while (i < m && j < n && a[i] === b[j]) { i++; j++ }
  if (i) matches.push([0, 0, i])
  while (m > i && n > j && a[m - 1] === b[n - 1]) { m--; n-- }
  const width = n - j + 1, cells = (m - i + 1) * width
  if (i < m && j < n && cells <= Math.min(budget.cells, 1024 * 1024)) {
    budget.cells -= cells
    const table = new Uint16Array(cells)
    const index = (x, y) => (x - i) * width + y - j
    for (let x = m - 1; x >= i; x--) for (let y = n - 1; y >= j; y--) {
      const k = index(x, y)
      table[k] = a[x] === b[y] ? 1 + table[k + width + 1] : Math.max(table[k + width], table[k + 1])
    }
    let x = i, y = j
    while (x < m && y < n) {
      const k = index(x, y)
      if (a[x] !== b[y]) {
        if (table[k + width] >= table[k + 1]) x++
        else y++
      } else {
        const start = x, other = y
        while (x < m && y < n && a[x] === b[y]) { x++; y++ }
        matches.push([start, other, x - start])
      }
    }
  }
  matches.push([m, n, a.length - m])
  return matches
}

const linesOf = text => text.match(/[^\n]*\n|[^\n]+$/g) ?? []

function comparison(file, before, after, budget) {
  const kind = before === undefined ? 'added' : after === undefined ? 'deleted' : 'modified'
  const change = { file, kind, lines: [], truncated: false }
  const a = linesOf(before ?? ''), b = linesOf(after ?? '')
  const counts = { add: 100, remove: 100, context: 120, gap: 80 }
  function emit(kind, text) {
    if (--counts[kind] < 0) { change.truncated = true; return }
    if (text.length > 800) {
      text = text.slice(0, 800) + '…'
      change.truncated = true
    }
    const line = { kind, text }
    const size = bytes(line)
    if (size > budget.bytes) { change.truncated = true; return }
    budget.bytes -= size
    change.lines.push(line)
  }
  function block(kind, rows, start, end) {
    for (let k = start; k < end; k++) {
      if (counts[kind] <= 0 || budget.bytes <= 0) { change.truncated = true; break }
      const line = rows[k]
      emit(kind, line.endsWith('\n') ? line.slice(0, -1) : line)
      if (!line.endsWith('\n') && kind !== 'context') emit('gap', '末行无换行')
    }
  }
  let i = 0, j = 0
  for (const [x, y, length] of matchingRuns(a, b, budget)) {
    block('remove', a, i, x)
    block('add', b, j, y)
    i = x + length
    j = y + length
    const left = x || y ? 3 : 0
    const right = i < a.length || j < b.length ? 3 : 0
    if (length <= left + right) block('context', a, x, i)
    else {
      block('context', a, x, x + left)
      emit('gap', '… ' + (length - left - right) + ' 行未变 …')
      block('context', a, i - right, i)
    }
  }
  return change
}

export async function knowledgeChanges(root, { files, warnings = [] }) {
  const notices = []
  const changes = []
  try {
    const repo = await repository(root)
    if (!repo) return { basis: '无法对照', changes, warnings: ['项目根目录没有 Git 仓库，无法与 HEAD 对照。'] }
    const { documents, basis } = await committed(repo, notices)
    const current = new Map(files.filter(row => isKnowledgeFile(row.file)).map(row => [row.file, row.text]))
    const paths = [...new Set([...current.keys(), ...documents.keys()])].filter(file => documents.get(file) !== null)
    // Reserve the filenames and status fields first, even for a large rename.
    const overhead = paths.reduce((sum, file) =>
      sum + bytes({ file, kind: 'modified', lines: [], truncated: false }), 0)
    const budget = { bytes: 398 * 1024 - overhead, cells: 4 * 1024 * 1024 }
    for (const file of paths) {
      if (!current.has(file) && warnings.length) {
        const notice = '工作区文档读取不完整，无法确认的删除已隐藏。'
        if (!notices.includes(notice)) notices.push(notice)
        continue
      }
      const before = documents.get(file)?.replaceAll('\r\n', '\n')
      const after = current.get(file)?.replaceAll('\r\n', '\n')
      if (before !== after) changes.push(comparison(file, before, after, budget))
    }
    if (changes.some(item => item.truncated)) notices.push('长行或大量变更已截断，请在本地核对完整内容。')
    return { basis, changes, warnings: notices }
  } catch {
    return { basis: '无法对照', changes: [], warnings: ['无法安全读取 Git HEAD，请检查工作树登记、对象完整性和本地 Git。'] }
  }
}

const isSpec = event => event.op === 'evidence' && event.kind === 'spec'

export function domainReviewCount(snapshot) {
  return snapshot.runs.reduce((count, run) => count + run.events.filter(isSpec).length, 0)
}

// Parse the reported footer only. This never upgrades a historical approval,
// infers a change from proof text or participates in the factory write gate.
function footer(proof) {
  const lines = proof.trimEnd().split(/\r\n|[\r\n\u2028\u2029]/u)
  const match = /^domain:[ \t]*(unchanged|updated)[ \t]*\|[ \t]*(.+)$/u.exec(lines.pop())
  if (!match || !normalizedText(match[2]) || [...lines, match[2]].some(line =>
    /^domain\s*:|\bdomain\s*:\s*(?:updated|unchanged)\s*\|/u.test(normalizedText(line)))) {
    return { finding: 'missing', detail: '' }
  }
  return { finding: match[1], detail: match[2].trim() }
}

export function domainReviews(snapshot) {
  const history = []
  for (const { map, criteria, events } of snapshot.runs) {
    const active = new Set(criteria.flatMap(item => item.evidence.filter(isSpec).map(report => report.revision)))
    for (const event of events.filter(isSpec)) {
      const { criterion, actor, at, revision, head, result, proof } = event
      const current = !event.unverified && head === snapshot.head && active.has(revision)
      history.push({ map, criterion, actor, at, revision, head, result, proof, current,
        ...(event.unverified ? { unverified: true } : {}) })
    }
  }
  let remaining = 500 * 1024 - 1
  const reports = []
  for (const report of history.sort((a, b) => b.revision - a.revision)) {
    const row = { ...report, ...footer(report.proof) }
    remaining -= bytes(row)
    if (remaining < 0) break
    reports.push(row)
  }
  return reports
}
