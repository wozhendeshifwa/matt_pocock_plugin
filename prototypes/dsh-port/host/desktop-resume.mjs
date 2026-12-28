import { randomUUID, createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const marker = '[Deck 计划重启后继续只读任务]'
const check = value => { if (!value) throw Error('Desktop restart identity or state mismatch') }
const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex')

// A fresh, explicitly opted-in root turn only. Never infer permission from an abort.
export function checkpoint(header, events, offline = false) {
  check(!header.origin && !header.parentSession && !header.isSeeded && !header.delegationDepth)
  const inputs = events.filter(e => e.type === 'agent/inbox/spliced').flatMap(e => e.data.inserted)
  const users = events.filter(e => e.type === 'user/message' &&
    !['agent-instructions','runtime-context','skill-catalog','time-context'].includes(e.data.source?.kind))
  const user = users[0]?.data
  check(inputs.length === 1 && users.length === 1 && user.source.kind === 'user' &&
    inputs[0].id === user.id && user.id && user.content[0].text.startsWith(marker))
  const starts = events.filter(e => e.type === 'turn/start')
  check(starts.length === 1 && starts[0].data.turn === 1)
  const ends = events.filter(e => e.type === 'turn/end')
  check(ends.length === Number(offline))
  if (offline) {
    const end = ends[0].data
    check(ends[0] === events.at(-1) && end.turn === 1 && end.reason.kind === 'aborted' &&
      end.reason.reason.kind === 'disposed')
  }
  const reads = []
  for (const e of events) {
    if (e.type === 'tool/call') {
      check(e.data.name === 'read' && e.data.callId && !reads.some(r => r.id === e.data.callId))
      reads.push({ id:e.data.callId, args:e.data.arguments })
    } else if (e.type === 'tool/result') {
      const read = reads.find(r => r.id === e.data.message.toolCallId)
      check(read && !read.ok && e.data.message.isError === false)
      read.ok = true
    }
  }
  check(reads.length && reads.every(r => r.ok))
  return { id:header.id, cwd:header.cwd, preset:header.agentPreset, user:user.id,
    seq:events.at(-1).seq, count:reads.length, hash:digest([user.content,reads]) }
}

export function deliver(ctx, plan, base, now = Date.now) {
  const { id, cwd, preset, seq, count } = plan.state
  const agent = ctx.get('agents').get(id)
  if (!agent) return false
  const session = agent.session
  const events = session.ownEvents()
  if (events.at(-1)?.type !== 'session/end-seed') return false
  const registry = ctx.get('workspaceRegistry')
  const owners = registry.list().filter(w => w.sessionIds.includes(id) || w.path === cwd)
  check(owners.length === 1 && owners[0].path === cwd && owners[0].sessionIds.includes(id) &&
    !registry.archivedSessionIds.includes(id) && agent.id === id && session.id === id &&
    !agent.options.subagentDepth && preset && ctx.get('agentPresets').composedPreset(agent.ctx) === preset)
  check(events.at(-1).seq === seq+1 && digest(checkpoint(session.header,events.slice(0,-1),true)) === digest(plan.state))
  check(!agent.inbox.nextStep.length && !agent.inbox.nextTurn.length)
  const message = { id:randomUUID(), role:'user', source:{kind:'mattskillsdeck-restart'},
    content:[{type:'text',text:'计划重启已完成。原只读任务已成功读取 '+count+' 次。核对原请求与最后一次成功结果，从下一项继续，不重复读取。已完成、暂停、范围不明即停止。禁止写入、派发或扩大权限。'}] }
  check(plan.offline >= plan.armed && events.at(-2).time >= plan.armed && events.at(-2).time <= plan.offline &&
    plan.offline <= now() && plan.expires === plan.armed+180000 && now() < plan.expires)
  writeFileSync(base+'.decision',JSON.stringify({message:message.id,seq,count}),{flag:'wx',mode:0o600})
  agent.followup(message)
  return true
}

export function resumeDesktop(ctx, root) {
  if (ctx.get('profileContext')?.name !== 'desktop') return
  const pointer = join(root,'desktop-restart.json')
  if (!existsSync(pointer)) return
  let key
  try { key = JSON.parse(readFileSync(pointer,'utf8')).key } catch { return }
  if (!/^[a-f0-9-]{36}$/.test(key)) return
  const base = join(root,key)
  if (!existsSync(base+'.offline')) return
  const timer = setInterval(() => {
    try {
      const plan = JSON.parse(readFileSync(base+'.offline','utf8'))
      if (existsSync(base+'.decision') || Date.now() >= plan.expires || deliver(ctx,plan,base)) clearInterval(timer)
    } catch { clearInterval(timer) }
  },1000)
  return () => clearInterval(timer)
}
