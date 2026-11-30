import { createHash } from 'node:crypto'
import {
  copyFile,
  mkdir,
  open,
  readFile,
  rename,
  stat,
} from 'node:fs/promises'
import path from 'node:path'

export const STATE_SCHEMA_VERSION = 1
export const DATA_NAMESPACE = path.join('plugin-data', 'wozhendeshifwa.mattskillsdeck')

function initialDocument() {
  return {
    schemaVersion: STATE_SCHEMA_VERSION,
    settings: {},
    backends: {},
    writeGeneration: 0,
  }
}

function validateDocument(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('state must be an object')
  if (value.schemaVersion !== STATE_SCHEMA_VERSION) throw new Error(`unsupported state schema ${String(value.schemaVersion)}`)
  if (!value.settings || typeof value.settings !== 'object' || Array.isArray(value.settings)) throw new Error('settings must be an object')
  if (!value.backends || typeof value.backends !== 'object' || Array.isArray(value.backends)) throw new Error('backends must be an object')
  if (!Number.isInteger(value.writeGeneration) || value.writeGeneration < 0) throw new Error('writeGeneration must be a non-negative integer')
  return value
}

function hash(value, length = 12) {
  return createHash('sha256').update(String(value)).digest('hex').slice(0, length)
}

async function atomicWrite(file, text) {
  const temporary = `${file}.tmp-${process.pid}-${Date.now()}`
  const handle = await open(temporary, 'w', 0o600)
  try {
    await handle.writeFile(text, 'utf8')
    await handle.sync()
  } finally {
    await handle.close()
  }
  await rename(temporary, file)
}

export async function resolveDataRoot(profileContext, requestedRoot) {
  const home = profileContext?.home || profileContext?.dir
  if (!home) throw new Error('profileContext.home is required')
  const homeRoot = path.resolve(String(home))
  const target = requestedRoot ? path.resolve(String(requestedRoot)) : path.join(homeRoot, DATA_NAMESPACE)
  const relative = path.relative(homeRoot, target)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('plugin data root must remain inside profileContext.home')
  }
  return target
}

export async function openFileDataStore({ root, now = () => new Date() } = {}) {
  if (!root) throw new Error('data root is required')
  const directory = path.resolve(String(root))
  const statePath = path.join(directory, 'state.json')
  const backupPath = path.join(directory, 'state.backup.json')
  const auditPath = path.join(directory, 'write-audit.jsonl')
  await mkdir(directory, { recursive: true })

  let document
  let recovery = null
  try {
    document = validateDocument(JSON.parse(await readFile(statePath, 'utf8')))
  } catch (error) {
    if (error?.code === 'ENOENT') {
      document = initialDocument()
    } else {
      recovery = {
        status: 'blocked',
        reason: 'invalid-state',
        message: String(error?.message || error),
        preservedAt: statePath,
      }
    }
  }

  let queue = Promise.resolve()
  let closed = false
  let auditBytes = await stat(auditPath).then(result => result.size).catch(error => {
    if (error?.code !== 'ENOENT') throw error
    return 0
  })

  function enqueue(operation) {
    if (closed) return Promise.reject(new Error('data store is closed'))
    const result = queue.then(operation, operation)
    queue = result.then(() => undefined, () => undefined)
    return result
  }

  async function persist(next) {
    const validated = validateDocument(next)
    try {
      await copyFile(statePath, backupPath)
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    await atomicWrite(statePath, JSON.stringify(validated, null, 2) + '\n')
    document = validated
    recovery = null
    return structuredClone(validated)
  }

  return {
    backend: 'file',
    root: directory,
    statePath,
    backupPath,
    auditPath,
    get status() {
      return recovery ? { ...recovery, backend: 'file' } : { status: closed ? 'closed' : 'ready', backend: 'file' }
    },
    snapshot() {
      return structuredClone(document)
    },
    async update(mutator) {
      return enqueue(async () => {
        if (recovery) throw new Error(`state recovery required: ${recovery.message}`)
        const candidate = await mutator(structuredClone(document))
        return persist(candidate)
      })
    },
    async audit(record) {
      return enqueue(async () => {
        if (recovery) throw new Error(`state recovery required: ${recovery.message}`)
        const safe = {
          ts: now().toISOString(),
          operation: String(record?.operation || ''),
          category: String(record?.category || ''),
          projectHash: hash(record?.projectRoot || ''),
          planHash: hash(record?.planHash || ''),
          confirmation: String(record?.confirmation || ''),
          ok: record?.ok === true,
          errorKind: record?.errorKind ? String(record.errorKind) : '',
        }
        const line = JSON.stringify(safe) + '\n'
        auditBytes += Buffer.byteLength(line)
        if (auditBytes > 5 * 1024 * 1024) {
          const rotated = path.join(directory, `write-audit.${Date.now()}.jsonl`)
          await rename(auditPath, rotated).catch(error => {
            if (error?.code !== 'ENOENT') throw error
          })
          auditBytes = Buffer.byteLength(line)
        }
        const handle = await open(auditPath, 'a', 0o600)
        try {
          await handle.writeFile(line, 'utf8')
          await handle.sync()
        } finally {
          await handle.close()
        }
      })
    },
    async close() {
      if (closed) return
      closed = true
      await queue
    },
  }
}
