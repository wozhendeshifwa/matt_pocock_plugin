import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, opendir, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { parseKnowledge } from './knowledge-parse.mjs'

export const knowledgeLimits = Object.freeze({
  fileBytes: 128 * 1024, totalBytes: 1024 * 1024, adrs: 128, terms: 512,
})

// Also used for the Git snapshot. Never expand links, globs or subdirectories.
export function isKnowledgeFile(file) {
  if (typeof file !== 'string') return false
  if (/^glossary\.md$/i.test(file)) return true
  if (!file.startsWith('docs/adr/')) return false
  const name = file.slice('docs/adr/'.length)
  return name.length <= 255 && !/^[. ]/.test(name) && /\.md$/i.test(name)
    && !/[<>:"/\\|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(name)
    && !/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *\./i.test(name)
}

export function decodeKnowledgeFile(bytes) {
  if (bytes.byteLength > knowledgeLimits.fileBytes || bytes.includes(0)) throw new Error('无效的文档')
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
}

// Reject junctions/symlinks at every level, including the bound project root.
async function checkDirectory(path) {
  const info = await lstat(path)
  if (!info.isDirectory() || info.isSymbolicLink() || relative(path, await realpath(path))) {
    throw new Error('不安全的目录')
  }
}

async function list(root, folder, warn) {
  try {
    const directory = join(root, folder)
    if (folder) {
      await checkDirectory(join(root, 'docs'))
      await checkDirectory(directory)
    }
    let seen = 0
    const files = []
    for await (const entry of await opendir(directory)) {
      if (++seen > 16384) {
        warn('目录过大，仅检查了部分文件。')
        break
      }
      const file = folder + entry.name
      if (isKnowledgeFile(file)) files.push(file)
    }
    files.sort()
    const limit = folder ? knowledgeLimits.adrs : 1
    if (folder && files.length > limit) {
      const number = file => Number(/^docs\/adr\/(?:adr[- _#]*)?(\d{1,12})(?!\d)/i.exec(file)?.[1] ?? -1)
      files.sort((a, b) => number(b) - number(a))
    }
    if (files.length > limit) warn(folder ? 'ADR 过多，仅加载前 128 份。' : '存在多份术语表，仅加载第一份。')
    return files.slice(0, limit)
  } catch (error) {
    if (!folder || error.code !== 'ENOENT') warn(folder ? '无法安全读取 ADR 目录。' : '无法读取项目目录。')
    return []
  }
}

function sameFile(a, b) {
  return a.dev === b.dev && a.ino === b.ino && b.nlink === 1n && b.isFile()
    && a.ctimeNs === b.ctimeNs && a.mtimeNs === b.mtimeNs && a.size === b.size
}

async function readDocument(root, file, budget) {
  const path = join(root, file)
  const before = await lstat(path, { bigint: true })
  if (!before.isFile() || before.nlink !== 1n || relative(path, await realpath(path))) {
    throw new Error('不安全的文件')
  }
  const size = Number(before.size)
  if (size > knowledgeLimits.fileBytes || size > budget.remaining) return
  budget.remaining -= size
  // A file may be replaced or grow after listing. Verify the descriptor before
  // reading, bound every read and discard the result if its identity changes.
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    if (!sameFile(before, await handle.stat({ bigint: true }))) throw new Error('文件已变化')
    const buffer = Buffer.alloc(size)
    for (let offset = 0; offset < size;) {
      const { bytesRead } = await handle.read(buffer, offset, size - offset, offset)
      if (!bytesRead) throw new Error('文件已变化')
      offset += bytesRead
    }
    if (!sameFile(before, await lstat(path, { bigint: true })) || relative(path, await realpath(path))) {
      throw new Error('文件已变化')
    }
    return decodeKnowledgeFile(buffer)
  } finally {
    await handle.close()
  }
}

// Only host adapters supply the verified absolute project root. No UI path input.
export async function readKnowledgeFiles(root) {
  const files = [], warnings = []
  const warn = message => { if (!warnings.includes(message)) warnings.push(message) }
  const digest = createHash('sha256')
  const budget = { remaining: knowledgeLimits.totalBytes }
  try {
    if (typeof root !== 'string' || !isAbsolute(root)
      || (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(root))) throw new Error('项目未绑定')
    root = resolve(root)
    await checkDirectory(root)
    for (const folder of ['', 'docs/adr/']) {
      for (const file of await list(root, folder, warn)) {
        try {
          const text = await readDocument(root, file, budget)
          if (text === undefined) {
            warn('部分文档超过单文件 128 KiB 或合计 1 MiB 限制，已跳过。')
            continue
          }
          files.push({ file, text })
          digest.update(file).update('\0').update(text).update('\0')
        } catch {
          warn('已跳过链接、非 UTF-8、无法访问或读取时发生变化的文档。')
        }
      }
    }
  } catch {
    warn('无法安全读取已绑定的项目目录。')
  }
  return { files, warnings, revision: digest.digest('hex') }
}

export async function readKnowledge(root) {
  const { files, warnings, revision } = await readKnowledgeFiles(root)
  const { terms, adrs } = parseKnowledge(files, warnings, knowledgeLimits.terms)
  return { terms, adrs, warnings, revision }
}
