import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, open, readdir, readFile, readlink } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const data = '.scratch/mattskillsdeck-v6'
export const storage = root => join(root, data)

export async function inspect(path) {
  try {
    return await lstat(path)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

async function inGit(root) {
  for (let dir = root; ; dir = dirname(dir)) {
    if (await inspect(join(dir, '.git'))) return true
    if (dirname(dir) === dir) return false
  }
}

// Only inspect Git's index and references. Avoid diff drivers, clean filters,
// optional index writes, fsmonitor hooks and inherited repository overrides.
async function git(root, ...args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)))
  const { stdout } = await run('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', root, ...args], {
    cwd: dirname(process.execPath), env, windowsHide: true, timeout: 15000, maxBuffer: 16 * 1024 * 1024,
  })
  if (stdout.includes('\uFFFD')) throw new Error('Unsupported Git path encoding')
  return stdout
}

// Do not expose remote URLs (which can contain credentials) to the panel.
// Keep this separate from the historic project ID and content fingerprint.
export async function repositoryBinding(root, requireRemote = false) {
  const digest = createHash('sha256').update(root)
  const tracked = await inGit(root)
  if (tracked) {
    try {
      const [dir, remotes] = await Promise.all([
        git(root, 'rev-parse', '--absolute-git-dir'),
        git(root, 'remote', '-v'),
      ])
      if (requireRemote && !/^origin\s+\S+\s+\(fetch\)$/m.test(remotes)) throw new Error('Missing origin')
      digest.update(JSON.stringify([dir, remotes]))
    } catch {
      throw new Error('无法核实 Git 工作区及远端，请检查项目后重新打开工厂。')
    }
  }
  if (requireRemote && !tracked) throw new Error('缺少 Git 仓库绑定。')
  return digest.digest('hex')
}

export async function verifyProjectDirectory(root, cwd) {
  if (!root || !cwd || !isAbsolute(cwd) || isAbsolute(relative(root, cwd)) || relative(root, cwd).split(sep)[0] === '..' ||
      (await inGit(cwd) && await git(cwd, 'rev-parse', '--absolute-git-dir') !== await git(root, 'rev-parse', '--absolute-git-dir'))) {
    throw new Error('项目目录与当前工作区不匹配。')
  }
}

async function gitFiles(root, digest) {
  const [head, index, extra] = await Promise.all([
    git(root, 'rev-parse', '--verify', '--quiet', 'HEAD').catch(error => {
      if (error.code !== 1) throw error
      return 'unborn'
    }),
    git(root, 'ls-files', '--stage', '-z', '--', '.'),
    git(root, 'ls-files', '--others', '--exclude-standard', '-z', '--', '.'),
  ])
  digest.update(head)
  const paths = await withoutHandoffs(root, extra.split('\0').filter(Boolean))
  for (const row of index.split('\0').filter(Boolean)) {
    const path = row.slice(row.indexOf('\t') + 1)
    if (!internal(path)) {
      digest.update(row).update('\0')
      paths.push(path)
    }
  }
  return paths.filter(path => !internal(path))
}

function internal(path) {
  if (process.platform === 'win32') path = path.toLowerCase()
  return [data, '.scratch/mattskillsdeck-v4'].some(dir => path === dir || path.startsWith(dir + '/'))
}

async function plainFiles(root, paths, prefix = '') {
  for (const item of await readdir(join(root, prefix), { withFileTypes: true })) {
    const name = prefix + item.name
    if (internal(name) || item.name === '.git') continue
    if (item.isDirectory()) await plainFiles(root, paths, name + '/')
    else paths.push(name)
    if (paths.length > 50000) throw new Error('Workspace exceeds 50000 files')
  }
  return paths
}

// A tracked directory can have been replaced by a junction after git add.
// Check each ancestor before opening its descendants, even for deleted paths.
async function checkParents(root, path, checked) {
  if (path === root || checked.has(path)) return
  await checkParents(root, dirname(path), checked)
  const stat = await inspect(path)
  if (stat && !stat.isDirectory()) throw new Error('Unsafe workspace directory or link: ' + path)
  checked.add(path)
}

// Saving or claiming a handoff must not stale its own experiment. Filter only
// untracked, project-bound documents and their receipts. Index entries, links,
// malformed records and unrelated files under .scratch still count.
async function withoutHandoffs(root, paths) {
  const skipped = new Set()
  const checked = new Set()
  const names = new Set(paths)
  async function read(name, limit) {
    const file = join(root, name)
    await checkParents(root, dirname(file), checked)
    const stat = await inspect(file)
    if (!stat?.isFile() || stat.nlink !== 1 || stat.size > limit) return
    const handle = await open(file, 'r')
    try {
      const bytes = Buffer.alloc(stat.size)
      const result = await handle.read(bytes)
      if (result.bytesRead === stat.size) return bytes.toString('utf8')
    } finally { await handle.close() }
  }
  for (const name of paths) {
    const id = /^\.scratch\/handoff\/(\d{8}-\d{6}-\d{3}-[\p{L}\p{N}_-]{1,64})\.md$/u.exec(name)?.[1]
    if (!id) continue
    const doc = await read(name, 65536)
    if (!doc?.includes(root) || !doc.includes(id)) continue
    skipped.add(name)
    const receipt = name + '.claim'
    if (!names.has(receipt)) continue
    const body = await read(receipt, 4096)
    if (!body) continue
    let claim
    try { claim = JSON.parse(body) } catch { continue }
    if (claim?.cancelled === true && Object.keys(claim).length === 1 ||
        claim?.id === id && Object.keys(claim).length === 4 &&
        [claim.sessionId, claim.verified, claim.next].every(value => typeof value === 'string' && value.trim())) {
      skipped.add(receipt)
    }
  }
  return paths.filter(name => !skipped.has(name))
}

// Keep only hashes, never file contents. A fresh process always starts cold.
// Replacements and edits with restored mtimes change file identity or ctime.
let lastWorkspace

function stamp(stat) {
  return [stat.dev, stat.ino, stat.size, stat.ctimeNs, stat.mtimeNs, stat.mode].join(':')
}

async function content(root, name, budget) {
  const path = resolve(root, name)
  if (relative(root, path).split(sep).join('/') !== name || name.split('/').includes('..')) {
    throw new Error('Unsafe workspace path')
  }
  await checkParents(root, dirname(path), budget.checked)
  const stat = await lstat(path, { bigint: true }).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (!stat) return [name, 'deleted']
  if (stat.isSymbolicLink()) return [name, 'link', await readlink(path)]
  if (!stat.isFile()) throw new Error('Unsupported nested repository or special file: ' + name)
  budget.remaining -= Number(stat.size)
  if (budget.remaining < 0) throw new Error('Workspace exceeds 1 GiB')
  const key = stamp(stat)
  const cached = budget.previous?.get(name)
  if (cached?.key === key && stat.ctimeNs % 1000000n !== 0n) {
    budget.current.set(name, cached)
    return cached.row
  }
  const file = await open(path, 'r')
  try {
    const digest = createHash('sha256')
    for await (const block of file.createReadStream({ autoClose: false })) digest.update(block)
    if (stamp(await file.stat({ bigint: true })) !== key) throw new Error('File changed during verification: ' + name)
    const row = [name, Number(stat.mode), digest.digest('hex')]
    budget.current.set(name, { key, row })
    return row
  } finally {
    await file.close()
  }
}

export async function fingerprint(root, inventory) {
  const digest = createHash('sha256')
  const files = await inGit(root) ? await gitFiles(root, digest) : await withoutHandoffs(root, await plainFiles(root, []))
  if (files.length > 50000) throw new Error('Workspace exceeds 50000 files')
  files.sort()
  const budget = {
    remaining: 1024 ** 3, checked: new Set(), current: new Map(),
    previous: lastWorkspace?.root === root ? lastWorkspace.hashes : undefined,
  }
  for (let i = 0; i < files.length; i += 16) {
    const batch = await Promise.all(files.slice(i, i + 16).map(name => content(root, name, budget)))
    if (inventory) for (const row of batch) inventory[row[0]] = createHash('sha256').update(JSON.stringify(row)).digest('hex')
    digest.update(JSON.stringify(batch))
  }
  lastWorkspace = { root, hashes: budget.current }
  return digest.digest('hex')
}

export async function githubRepository(root) {
  if (!await inGit(root)) return null
  const remote = await git(root,'remote','get-url','--all','origin').catch(()=> '')
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?$/i.exec(remote.trim())
  return match?.[1] ?? null
}

// A linked checkout cannot select the owner by supplying a path in a command.
// Verify both directions of Git's registration before following the link.
export async function ownerRoot(root) {
  const marker = await inspect(join(root,'.git'))
  if (marker?.isDirectory() && !marker.isSymbolicLink()) return root
  if (!marker && !await inGit(root)) return root
  const {realpath} = await import('node:fs/promises')
  const [top,common,local] = await Promise.all(
    ['--show-toplevel','--git-common-dir','--git-dir'].map(async key =>
      realpath((await git(root,'rev-parse','--path-format=absolute',key)).trimEnd())))
  if (relative(top,root)) throw new Error('Use the registered worktree root')
  if (!relative(common,local)) return root
  const owner = dirname(common)
  if (relative(join(owner,'.git'),common) || relative(dirname(local),join(common,'worktrees')) ||
      relative(await realpath((await readFile(join(local,'gitdir'),'utf8')).trimEnd()),join(root,'.git')) ||
      relative(await realpath((await git(owner,'rev-parse','--show-toplevel')).trimEnd()),owner)) {
    throw new Error('Invalid Git worktree registration')
  }
  return owner
}

async function committedChanges(root) {
  const keys=await git(root,'config','--null','--name-only','--get-regexp','^filter[.]').catch(error=>{
    if (error.code!==1) throw error
    return ''
  })
  const overrides=keys.split('\0').filter(name=>/[.](clean|process|smudge|required)$/i.test(name))
    .flatMap(name=>['-c', name+(/\.required$/i.test(name)?'=false':'=')])
  return git(root,...overrides,'status','--porcelain','--untracked-files=all','--ignore-submodules=none')
}

// Local provenance only. No fetch, merge, remote write or delivery inference.
export async function integratedCommit(root, candidate) {
  const head=(await git(root,'rev-parse','--verify','HEAD')).trim()
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head) ||
      (await committedChanges(root)).trim())
    throw Error('请先核实已提交且干净的候选版本。')
  if (candidate) {
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(candidate)) throw Error('缺少候选提交。')
    try { await git(root,'--no-replace-objects','merge-base','--is-ancestor',candidate,head) }
    catch { throw Error('无法证明候选已在本地集成版本中。') }
  }
  return head
}
