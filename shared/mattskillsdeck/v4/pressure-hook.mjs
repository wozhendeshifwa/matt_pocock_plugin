import {codexPressure} from './codex-pressure.mjs'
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

export async function pressureHook(input,options={}) {
  const {session_id:id,cwd,hook_event_name:event,tool_name:tool}=input
  if (!id || !cwd || options.excluded?.includes(id) ||
      !['PreModelRequest','PreCompact','PreToolUse','PostToolUse','Stop'].includes(event)) return {}
  const state=await codexPressure(cwd,id,options)
  if (input.turn_id && input.turn_id!==state.turn) return {}
  if (options.notify && state.turn && !state.monitoring && state.percent>=state.limits.warn &&
      await firstNotice(options,id,state,'desktop-notices')) {
    options.notify('Codex',state)
  }
  // PreModelRequest is observer-only. Its stdout is diagnostic and cannot
  // consume a notice meant for the host and the active model.
  if ((event==='PreToolUse' || event==='Stop') && state.turn && state.phase==='warn' && !state.locked &&
      state.notice && !state.monitoring) {
    // Hooks run in separate processes. Never store the prompt in a marker.
    if(!await firstNotice(options,id,state,'notices'))return {}
    const systemMessage=state.notice+(state.autonomous?'':' 当前未核实自动交接授权，不会自动派发。')
    return event==='Stop' ? {systemMessage} : {systemMessage,
      hookSpecificOutput:{hookEventName:event,additionalContext:systemMessage}}
  }
  if (!state.autonomous || !state.locked ||
      (input.turn_id && input.turn_id!==state.turn)) return {}
  if (options.launch || state.monitoring) {
    const status=state.monitoring ? 'monitoring' : await options.launch(cwd,id,state.turn)
    const notice='上下文已锁定。自动交接状态 '+status+'。停止新业务，禁止重派。排队不代表已接手，待核查独占认领。'
    if(event==='Stop') return {}
    if(event==='PreToolUse') return {hookSpecificOutput:{hookEventName:event,permissionDecision:'deny',permissionDecisionReason:notice}}
    return {systemMessage:notice}
  }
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
  process.stdout.write(JSON.stringify(await pressureHook(JSON.parse(raw),{excluded,launch,notify:desktopNotice})))
}
