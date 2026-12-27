import path from 'node:path'
import {homedir} from 'node:os'
import {createHash} from 'node:crypto'
import {mkdir,open,realpath,lstat,readFile} from 'node:fs/promises'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {isDeepStrictEqual} from 'node:util'
import {pathToFileURL} from 'node:url'
import {continuationGuidance} from '../context-pressure.mjs'
import {codexPressure,saveCodexHandoff,verifyServerSnapshot,relayPolicy} from './codex-pressure.mjs'

const digest=s=>createHash('sha256').update(s).digest('hex')
const same=(x,y)=>typeof x==='string' && path.isAbsolute(x) &&
  !path.relative(path.toNamespacedPath(x),path.toNamespacedPath(y))
async function deposit(file,value) {
  const f=await open(file,'wx',0o600)
  try {await f.writeFile(JSON.stringify(value));await f.sync()} finally {await f.close()}
}

// The desktop may impose per-turn limits that differ from CLI defaults.
// Never request elevated access. Verify the effective policy before sending
// any user work, including on a fresh worker with a different configuration.
function receiverOptions(policy) {
  if (!policy || !['read-only','workspace-write','danger-full-access','external-sandbox'].includes(policy.mode) ||
      !Array.isArray(policy.roots) ||
      !(['untrusted','on-request','never'].includes(policy.approval) || policy.approval?.granular))
    throw Error('Unknown source policy')
  return {approvalPolicy:policy.approval,
    ...(policy.reviewer && {approvalsReviewer:policy.reviewer}),
    ...(policy.mode!=='danger-full-access' && {sandbox:policy.mode==='workspace-write'?'workspace-write':'read-only'})}
}

function checkReceiver(created,policy,root) {
  const sandbox=created.sandbox
  if (!sandbox || !isDeepStrictEqual(created.approvalPolicy,policy.approval) ||
      (policy.reviewer && created.approvalsReviewer!==policy.reviewer) ||
      (policy.mode!=='danger-full-access' && (
        (policy.offline && sandbox.networkAccess!==false) ||
        (sandbox.type!=='readOnly' && (
          policy.mode!=='workspace-write' || sandbox.type!=='workspaceWrite' ||
          (policy.excludeTmpdir && !sandbox.excludeTmpdirEnvVar) ||
          (policy.excludeSlashTmp && !sandbox.excludeSlashTmp) ||
          !(sandbox.writableRoots??[]).every(dir=>same(dir,root)||policy.roots.some(r=>same(dir,r)))
        ))
      ))) throw Error('Receiver scope mismatch')
}
export async function dispatchServer(root,source,turn,rpc,options={}) {
  const state=await codexPressure(root,source,options)
  if (!state.relayEligible || !state.locked || state.monitoring || state.turn!==turn ||
      (state.task!==turn && !state.resumed) || state.intent || state.percent==null) return 'inactive'
  const policy=state[relayPolicy]
  const limits=receiverOptions(policy)
  const folder=path.join(options.home||process.env.CODEX_HOME||path.join(homedir(),'.codex'),'deck-relay-v1')
  await mkdir(folder,{recursive:true,mode:0o700})
  if (!(await lstat(folder)).isDirectory() || !same(await realpath(folder),folder)) throw Error('Unsafe relay directory')
  // A native recovery can rotate the host turn. Reserve once per logical task.
  const base=path.join(folder,source+'-'+state.task)
  const prepared=base+'.prepared'
  options={...options,expectedTask:state.task,expectedTurn:turn,
    onPrepared:sha=>deposit(prepared,{source,task:state.task,sha})}
  const {thread:parent}=await rpc('thread/read',{threadId:source,includeTurns:false})
  if(parent.id!==source || !same(parent.cwd,root) || !parent.model || !parent.modelProvider) throw Error('Source mismatch')
  const saved=await saveCodexHandoff(root,source,
    '来源回合 '+state.task+'，上下文越线。先核对本轮原始目标、后续变更、授权和暂停，复核最近操作、在途写入和验收缺口。核验信息不足才只读回查来源，禁止重复执行。',options)
  if (!saved.created) {
    // Only this worker's exact, as yet unreserved snapshot is retryable.
    // An older or externally saved checkpoint remains read-only.
    try {
      const info=await lstat(prepared)
      if (!info.isFile() || info.nlink!==1 || info.size>1024 ||
          await readFile(prepared,'utf8')!==JSON.stringify({source,task:state.task,sha:saved.sha256})) return 'existing'
    } catch(e) {if(e.code==='ENOENT')return 'existing';throw e}
  }
  const check=()=>verifyServerSnapshot(root,source,saved.sha256,options)
  await check()
  // An unavailable source or blocked preflight must not spend the single
  // dispatch. From the first side-effecting RPC onwards never retry.
  try {await deposit(base+'.lock',{source,turn,at:Date.now()})}
  catch(e){if(e.code==='EEXIST')return 'reserved';throw e}
  const created=await rpc('thread/start',{cwd:root,model:parent.model,modelProvider:parent.modelProvider,ephemeral:false,
    ...(parent.projectId && {projectId:parent.projectId}),...limits})
  checkReceiver(created,policy,root)
  const target=created.thread.id
  if(!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(target) || target===source ||
    !same(created.cwd,root) || !same(created.thread.cwd,root) ||
    (parent.projectId && created.thread.projectId!==parent.projectId) || created.model!==parent.model ||
    created.modelProvider!==parent.modelProvider || created.thread.turns?.length) throw Error('Target mismatch')
  await check()
  const text=['MattSkillsDeck 官方接续 '+source+' '+state.task,
    !state.autonomous ?
    '普通主会话自动接续，保留原交互、只读和审批边界。交接不授予自主执行、写入、发布等权限。先调用 deck_handoff_claim({sha256}) 只读核对来源、原始请求、最新变更和快照。任务完成、用户暂停、身份或范围不明时停下。无未决写入时用同一工具加 verified 和 next 两项具体结论独占认领。进度细节可在接手后只读核对，避免重做。仅在 accepted 且 deck_context_pressure 返回 relayEligible=true 后继续原任务，autonomous=false 符合预期。禁止重派。' :
    '仅完全自主主代理接续。首步直接调用 deck_handoff_claim({sha256}) 只读核对来源、项目、原始请求、最新变更与快照。无需 shell。存疑、完成、暂停即停。核实无未决写入后调用同一工具加 verified 和 next 两项具体结论独占认领。只在 accepted 且 deck_context_pressure 返回 autonomous=true 后按原范围推进。不得重派。若来源是隔离压力验收，认领即完成，报告并结束。',
    continuationGuidance,
    '.scratch/handoff/'+saved.file,'SHA-256 '+saved.sha256].join('\n')
  // Durable before send. A timeout is ambiguous and never retried.
  await deposit(base+'.sent',{source,turn,task:state.task,target,root,file:saved.file,sha:saved.sha256,prompt:digest(text)})
  const response=await rpc('turn/start',{threadId:target,input:[{type:'text',text,text_elements:[]}]})
  if (!response.turn?.id) throw Error('Delivery unknown')
  await deposit(base+'.queued',{target,turn:response.turn.id})
  return 'queued'
}

// The worker owns only its own stdio server. Never restart or attach to a desktop process.
export async function runWorker(cli,root,source,turn,notify=()=>{}) {
  if (!path.isAbsolute(cli) || path.basename(cli).toLowerCase()!=='codex.exe') throw Error('Expected official CLI')
  // Desktop session bindings belong to the parent process. The official
  // standalone host owns its own thread and MCP connections. Retain the
  // configured sandbox, network, provider and approval policy.
  const env={...process.env}
  // The installed Windows CLI provisions its own sandbox. The registered
  // desktop core's service and package identity belong to the parent only.
  for(const key of ['CODEX_APP_RUNTIME_CLI_PATH','CODEX_APP_TOOLS_PIPE_PATH','CODEX_INTERNAL_ORIGINATOR_OVERRIDE',
    'CODEX_THREAD_ID','CODEX_SESSION_ID','CODEX_MCP_PARENT_BINDING','CODEX_MCP_PARENT_PID','CODEX_TOOL_CALL_ID',
    'CODEX_WINDOWS_REGISTERED_CORE','CODEX_WINDOWS_SANDBOX_PACKAGE_FAMILY']) delete env[key]
  const child=spawn(cli,['app-server','--listen','stdio://'],{cwd:homedir(),env,windowsHide:true,stdio:['pipe','pipe','ignore']})
  const pending=new Map()
  let seq=0,finish,started
  const done=new Promise(resolve=>{finish=resolve})
  function close(){
    for(const item of pending.values()) item.reject(Error('Disconnected'))
    pending.clear()
    finish()
  }
  child.on('error',close)
  child.once('exit',close)
  child.stdin.on('error',close)
  const send=obj=>child.stdin.write(JSON.stringify(obj)+'\n')
  const rpc=(method,params)=>new Promise((resolve,reject)=>{
    const id=++seq
    const timer=setTimeout(()=>{pending.delete(id);reject(Error('Unknown RPC outcome'))},15000)
    timer.unref()
    pending.set(id,{resolve,reject,timer})
    if(method==='turn/start') started=params.threadId
    send({id,method,params})
  })
  createInterface({input:child.stdout}).on('line',line=>{
    let msg
    try{msg=JSON.parse(line)}catch{return}
    if(msg.method){
      if(msg.id!=null) send({id:msg.id,error:{code:-32601,message:'No interactive approval in relay worker'}})
      if(msg.method==='turn/completed' && msg.params?.threadId===started) finish()
      return
    }
    const call=pending.get(msg.id)
    if(!call)return
    clearTimeout(call.timer)
    pending.delete(msg.id)
    if(msg.error)call.reject(Error('RPC refused'))
    else call.resolve(msg.result)
  })
  try {
    await rpc('initialize',{clientInfo:{name:'mattskillsdeck_relay',version:'1.0.0'},capabilities:{experimentalApi:true}})
    send({method:'initialized'})
    const result=await dispatchServer(root,source,turn,rpc)
    notify(result)
    if (started) await done
  } finally {
    child.stdin.end()
    const timeout=setTimeout(()=>child.kill(),5000)
    timeout.unref()
  }
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href && process.send){
  let sent=false
  const reply=status=>{
    if(sent)return
    sent=true
    if(process.connected)process.send(status,()=>{if(process.connected)process.disconnect()})
  }
  runWorker(...process.argv.slice(2),reply).catch(()=>reply('unconfirmed'))
}
