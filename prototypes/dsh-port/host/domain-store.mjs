import { createHash } from 'node:crypto'
import { mkdir, open, rename, stat } from 'node:fs/promises'
import path from 'node:path'
import { openFileDataStore } from './data-store.mjs'

export const DOMAIN_NAME = 'mattskillsdeck_state'

function hashText(value) {
  return createHash('sha256').update(String(value || '')).digest('hex').slice(0, 12)
}

export async function openDomainDataStore({
  storageDomain,
  root,
  importZod = () => import('zod'),
  schemaFactory,
  now = () => new Date(),
} = {}) {
  if (!storageDomain || typeof storageDomain.open !== 'function') throw new Error('storageDomain.open is required')
  if (!root) throw new Error('audit root is required')
  let schema
  if (schemaFactory) {
    schema = schemaFactory()
  } else {
    const zModule = await importZod()
    const z = zModule?.z || zModule?.default
    if (!z?.object || !z?.literal) throw new Error('zod is unavailable')
    const scalar = z.union([
      z.string().max(4096),
      z.number(),
      z.boolean(),
      z.null(),
    ])
    schema = z.object({
      schemaVersion: z.literal(1),
      settings: z.record(z.string(), scalar),
      backends: z.record(z.string(), z.string()),
      writeGeneration: z.number().int().nonnegative(),
    })
  }
  const genericSchema = {
    parse: value => {
      if (typeof schema.parse === 'function') return schema.parse(value)
      const parsed = schema.safeParse(value)
      if (!parsed.success) throw new Error(parsed.error?.message || 'schema rejected value')
      return parsed.data
    },
    safeParse: value => schema.safeParse(value),
  }
  const domain = await storageDomain.open({
    name: DOMAIN_NAME,
    version: 1,
    tables: {
      state: { valueSchema: genericSchema },
    },
  })
  const table = domain.table('state')
  const directory = path.resolve(String(root))
  const auditPath = path.join(directory, 'write-audit.jsonl')
  await mkdir(directory, { recursive: true })
  let closed = false
  let queue = Promise.resolve()
  let auditBytes = await stat(auditPath).then(result => result.size).catch(error => {
    if (error?.code !== 'ENOENT') throw error
    return 0
  })

  async function backup(value) {
    const temporary = path.join(directory, `state.backup.tmp-${process.pid}-${Date.now()}`)
    const target = path.join(directory, 'state.backup.json')
    const handle = await open(temporary, 'w', 0o600)
    try {
      await handle.writeFile(JSON.stringify(value, null, 2) + '\n', 'utf8')
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(temporary, target)
  }

  function current() {
    return table.get('current') || {
      schemaVersion: 1,
      settings: {},
      backends: {},
      writeGeneration: 0,
    }
  }

  function enqueue(operation) {
    if (closed) return Promise.reject(new Error('data store is closed'))
    const result = queue.then(operation, operation)
    queue = result.then(() => undefined, () => undefined)
    return result
  }

  return {
    backend: 'storageDomain',
    root: directory,
    auditPath,
    get status() {
      return closed ? { status: 'closed', backend: 'storageDomain' } : { status: 'ready', backend: 'storageDomain' }
    },
    snapshot() {
      return structuredClone(current())
    },
    async update(mutator) {
      return enqueue(async () => {
        const next = await mutator(structuredClone(current()))
        const parsed = schema.safeParse(next)
        if (!parsed.success) throw new Error(`invalid domain state: ${parsed.error?.message || 'schema rejected'}`)
        await backup(current())
        await table.put('current', next)
        return structuredClone(next)
      })
    },
    async audit(record) {
      return enqueue(async () => {
        const safe = {
          ts: now().toISOString(),
          operation: String(record?.operation || ''),
          category: String(record?.category || ''),
          projectHash: hashText(record?.projectRoot),
          planHash: hashText(record?.planHash),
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
      await domain.close()
    },
  }
}

export async function openPreferredDataStore({ ctx, root }) {
  const storageDomain = ctx?.get?.('storageDomain')
  if (storageDomain?.open) {
    try {
      const store = await openDomainDataStore({ storageDomain, root })
      return { store, warning: null }
    } catch (error) {
      const store = await openFileDataStore({ root })
      return { store, warning: `storageDomain unavailable: ${String(error?.message || error)}` }
    }
  }
  return { store: await openFileDataStore({ root }), warning: null }
}
