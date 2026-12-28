import { checkpoint } from '../prototypes/dsh-port/host/desktop-resume.mjs'
import { DATA_NAMESPACE } from '../prototypes/dsh-port/host/data-store.mjs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { existsSync, readFileSync, writeFileSync, realpathSync, renameSync } from 'node:fs'
import { homedir } from 'node:os'
import { zstdDecompressSync } from 'node:zlib'
import { execFileSync, spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'

const home = join(homedir(),'.dsh')
const root = join(home,DATA_NAMESPACE)
const pointer = join(root,'desktop-restart.json')
const exe = join(homedir(),'AppData/Local/Programs/DeepSeek Harness/DeepSeek Harness.exe')
const [mode,id,folder,project,pid] = process.argv.slice(2)
const save = (file,value) => writeFileSync(file,JSON.stringify(value),{flag:'wx',mode:0o600})
const read = file => JSON.parse(readFileSync(file,'utf8'))
const live = () => JSON.parse(execFileSync('pwsh.exe',['-NoProfile','-Command',
  'ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Process -ErrorAction Stop -Filter "Name=\'DeepSeek Harness.exe\'" | Select-Object ProcessId,ParentProcessId,ExecutablePath)'],
  {windowsHide:true,encoding:'utf8'}))
if (mode === 'cancel') {
  assert.match(id,/^[a-f0-9-]{36}$/)
  save(join(root,id)+'.decision',{cancelled:true})
} else {
  assert.equal(mode,'watch')
  assert.match(id,/^session-[a-f0-9-]{36}$/)
  assert.match(folder,/^--[^\\/:]+--$/)
  const snapshot = offline => {
    const [header,...events] = zstdDecompressSync(readFileSync(join(home,'sessions',folder,id,'session.v4.jsonl.zstd')))
      .toString().trim().split('\n').map(JSON.parse)
    assert.equal(header.id,id)
    assert.equal(header.cwd,realpathSync(project))
    return checkpoint(header,events,offline)
  }
  const processes = live()
  assert(processes.some(p => p.ProcessId === Number(pid) && p.ExecutablePath === exe &&
    !processes.some(other => other.ProcessId === p.ParentProcessId)))
  const armed = Date.now(), expires = armed+180000, key = randomUUID(), base = join(root,key)
  const before = snapshot(false)
  if (existsSync(pointer)) assert(read(pointer).expires <= armed)
  save(base+'.ready',{key,armed,expires,before,pid,watcher:process.pid})
  save(base+'.tmp',{key,expires})
  renameSync(base+'.tmp',pointer)
  const active = () => !existsSync(base+'.decision') && Date.now()<expires && read(pointer).key===key
  console.log('ready',base)
  while (active()) {
    await sleep(800)
    if (live().length) continue
    const state = snapshot(true)
    assert(state.user === before.user && state.preset === before.preset && state.seq > before.seq && state.count >= before.count)
    if (live().length || !active()) break
    save(base+'.offline',{armed,expires,state,offline:Date.now()})
    if (active()) spawn(exe,[],{stdio:'ignore',detached:true,windowsHide:true}).unref()
    break
  }
}
