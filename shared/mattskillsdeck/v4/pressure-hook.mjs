import {codexPressure,serverAcceptance} from './codex-pressure.mjs'
import {desktopNotice} from './desktop-notice.mjs'
import {fork} from 'node:child_process'
import {mkdir,writeFile} from 'node:fs/promises'
import {homedir} from 'node:os'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'

const closeout = new Set(['deck_context_pressure','deck_handoff_save'].flatMap(name =>
  ['deck-sidebar-probe','deck_sidebar_probe'].map(server=>'mcp__'+server+'__'+name))
  .concat(['create_thread','list_threads','read_thread'].map(name=>'mcp__codex_app__'+name)))
const reason = '已达强制交接线。停止新业务，核清在途结果，调用 deck_handoff_save 保存当前快照，用 deck_context_pressure({handoffSha256}) 复核。仅将首次 prompt 原样交给同项目 create_thread 一次。结果未知只核查，禁止重发。'

async function firstNotice(options,id,state,channel) {
  const root=options.home || process.env.CODEX_HOME || path.join(homedir(),'.codex')
  const folder=path.join(root,'deck-relay-v1',channel)
  const threshold=state.percent>=state.limits.force ? state.limits.force : state.limits.warn
  const key=createHash('sha256').update(JSON.stringify([id,state.turn,threshold])).digest('hex')
  try {
    await mkdir(folder,{recursive:true})
    await writeFile(path.join(folder,key),String(threshold),{flag:'wx',mode:0o600})
    return true
  } catch { return false }
}

// Keep the source at the blocked tool (and, if necessary, the stop hook)
// until the matching receiver confirms ownership. Stay below the host's
// 60-second hook timeout, including any time spent starting the worker.
async function waitForReceiver(cwd,id,task,deadline) {
  // Another hook can already own the lock but still be starting its thread.
  // Observe only that delivery. A failed launch must never be retried here.
  const startingUntil=Date.now()+5000
  while (Date.now()<deadline) {
    const status=await serverAcceptance(cwd,id,task).catch(()=>undefined)
    if (status!=='pending' && (status || Date.now()>=startingUntil)) return status
    await new Promise(resolve=>setTimeout(resolve,650))
  }
  return 'pending'
}

export async function pressureHook(input,options={}) {
  const deadline=Date.now()+47000
  const {session_id:id,cwd,hook_event_name:event,tool_name:tool}=input
  if (!id || !cwd || options.excluded?.includes(id) ||
      !['PreModelRequest','PreCompact','PreToolUse','PostToolUse','Stop'].includes(event)) return {}
  const state=await codexPressure(cwd,id,options)
  if (input.turn_id && input.turn_id!==state.turn) return {}
  if (options.notify && state.turn && !state.monitoring && state.percent>=state.limits.warn &&
      await firstNotice(options,id,state,'desktop-notices')) {
    options.notify('Codex',state)
  }
  // Keep warnings on the host surface. No composer text or model reminder
  // is needed for the next sample to launch the independent worker.
  if ((event==='PreToolUse' || event==='Stop') && state.turn && state.phase==='warn' && !state.locked &&
      state.notice && !state.monitoring) {
    // Hooks run in separate processes. Never store the prompt in a marker.
    if(!await firstNotice(options,id,state,'notices'))return {}
    const systemMessage=state.notice+(state.relayEligible?' 未完成的主任务达到强制线后会自动接续，原权限不变。':' 当前会话不满足接续条件。')
    return {systemMessage}
  }
  if (!state.locked || state.intent || (!state.relayEligible && !state.monitoring)) return {}
  if (options.launch || state.monitoring) {
    if (state.monitoring && event==='PreToolUse' && closeout.has(tool) && tool.endsWith('__deck_context_pressure')) return {}
    let status=state.monitoring ? 'monitoring' : await options.launch(cwd,id,state.turn)
    if (options.confirm && ['PreModelRequest','PreToolUse','Stop'].includes(event))
      status=(await options.confirm(cwd,id,state.task,deadline)) ?? status
    const notice=status==='accepted'
      ? '上下文已锁定。已确认接手，新会话按原范围继续。原会话仅收尾，禁止重派。'
      : '上下文已锁定。自动交接状态 '+status+'。原会话仅收尾，当前拦截只适用于原会话。宿主核查接手回执，禁止重派。排队不代表已接手。'
    if(event==='Stop') {
      if (status==='pending' && !input.stop_hook_active)
        return {decision:'block',reason:'宿主仍在核查原投递。仅等候本次认领，不再派发或启动业务。'}
      return options.confirm ? {systemMessage:notice} : {}
    }
    if(event==='PreToolUse') return {hookSpecificOutput:{hookEventName:event,permissionDecision:'deny',permissionDecisionReason:notice}}
    return {systemMessage:notice}
  }
  if (!state.autonomous) return {}
  if (event==='Stop') return input.stop_hook_active ? {} : {decision:'block',reason}
  if (closeout.has(tool)) return {}
  if (event==='PostToolUse') return {hookSpecificOutput:{hookEventName:event,additionalContext:reason}}
  return {hookSpecificOutput:{hookEventName:event,permissionDecision:'deny',permissionDecisionReason:reason}}
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  let raw=''
  process.stdin.setEncoding('utf8')
  for await (const chunk of process.stdin) raw+=chunk
  const [cli,...excluded]=process.argv.slice(2)
  const launch=(cwd,id,turn)=>new Promise(resolve=>{
    const child=fork(new URL('./pressure-server.mjs',import.meta.url),[cli,cwd,id,turn],{
      detached:true,windowsHide:true,stdio:['ignore','ignore','ignore','ipc'],execArgv:[]})
    const timer=setTimeout(()=>finish('unconfirmed'),45000)
    function finish(status){
      clearTimeout(timer)
      if(child.connected)child.disconnect()
      child.unref()
      resolve(status)
    }
    child.once('message',finish)
    child.once('error',()=>finish('unconfirmed'))
    child.once('exit',()=>finish('unconfirmed'))
  })
  process.stdout.write(JSON.stringify(await pressureHook(JSON.parse(raw),{
    excluded,launch,confirm:waitForReceiver,notify:desktopNotice})))
}
