import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { inspect } from './workspace.mjs'

export async function readRecord(path,id) {
  const file = await inspect(path)
  if (!file) return
  if (!file.isFile() || file.nlink !== 1 || file.size > 8 * 1024 ** 2) throw new Error('Unsafe check receipt')
  const {record,checksum} = JSON.parse(await readFile(path,'utf8'))
  if (record.id !== id || createHash('sha256').update(JSON.stringify(record)).digest('hex') !== checksum) {
    throw new Error('Invalid check receipt')
  }
  return record
}

export async function applicationRecords(folder) {
  const directory = join(folder,'checks')
  const info = await inspect(directory)
  if (!info) return []
  if (!info.isDirectory()) throw new Error('Unsafe check directory')
  const records = []
  for (const name of (await readdir(directory)).sort()) {
    if (!/^[a-f0-9]{64}\.json$/.test(name)) continue
    const record = await readRecord(join(directory,name),name.slice(0,-5))
    if (record?.application) records.push(record)
  }
  return records
}
