import {serverClaim,preflightHandoff,codexPressure,requireBusiness,saveCodexHandoff} from '../../shared/mattskillsdeck/v4/codex-pressure.mjs'

import {isAbsolute as absolutePath} from 'node:path'
const read = 'deck_context_pressure'
const save = 'deck_handoff_save'
const schema = (properties,required=[]) => ({type:'object',additionalProperties:false,properties,required})
const claim='deck_handoff_claim'
export const pressureTools = [
  {name:claim,description:'仅限官方 app-server 接手方。先仅传 sha256 只读核验来源、目标、用户指令和快照。确认后加 verified 与 next 独占认领，冲突即停。不得重派。',
    inputSchema:schema({sha256:{type:'string',pattern:'^[0-9a-f]{64}$'},verified:{type:'string',maxLength:500},next:{type:'string',maxLength:500}},['sha256'])},
  {name:read,description:'查看本项目当前会话上下文占用与预警，predicted 是下一批预计新增 token 数。只读，不创建或发送任务。派发前传 handoffSha256 核实当前授权及版本。',
    inputSchema:schema({handoffSha256:{type:'string',pattern:'^[0-9a-f]{64}$'},predicted:{type:'integer',minimum:0},language:{enum:['zh','en'],type:'string'}})},
  {name:save,description:'完全自主主会话交接唯一入口。提前交接传 early:true。summary 只写当下目标、授权和暂停、在途操作、证据指针及下一步，建议 2000 字符，保留关键限制。仅首次返回可供宿主原样发送的 prompt，不派发。',
    inputSchema:schema({early:{type:'boolean'},language:{enum:['zh','en'],type:'string'},summary:{type:'string',minLength:16,maxLength:60000}},['summary'])},
].map(tool=>({...tool,annotations:{readOnlyHint:tool.name===read,destructiveHint:false,openWorldHint:false},
  _meta:{ui:{visibility:['model']}}}))

// A standalone app-server recipient need not be pinned in the desktop project
// list. Only its own meter and existing delivery receipt may use the indexed
// cwd. Both recheck the exact rollout, and a claim also checks its target.
export function pressureRoot(name,project) {
  if (project?.sourceConflict || !project?.threadId) throw Error('聊天目录不一致，请重新核对。')
  if ((name===read || name===claim) && project.source==='state_5' &&
      typeof project.cwd==='string' && absolutePath(project.cwd)) return project.cwd
  if (!project.projectRoot) throw Error('未核实聊天工作目录，不能使用项目交接。')
  return project.projectRoot
}

export async function pressureAction(name,root,id,args={}) {
  const tool=pressureTools.find(t=>t.name===name)
  if(!tool || !args || Object.keys(args).some(k=>!Object.hasOwn(tool.inputSchema.properties,k)) ||
    (args.predicted!==undefined && (!Number.isSafeInteger(args.predicted)||args.predicted<0)) ||
    (args.language!==undefined && !['zh','en'].includes(args.language))) throw Error('Invalid context arguments')
  if(name===claim) return serverClaim(root,id,args)
  if(name===save) {
    if(args.early!==undefined && typeof args.early!=='boolean') throw Error('Invalid early flag')
    return saveCodexHandoff(root,id,args.summary,{language:args.language,early:args.early})
  }
  if (args.handoffSha256!==undefined) return preflightHandoff(root,id,args.handoffSha256)
  return codexPressure(root,id,{predicted:args.predicted,language:args.language})
}

export {codexPressure,requireBusiness}

// A desktop connection can keep an older server loaded for the entire turn.
// This single-use client speaks to the installed MCP server over stdio without
// reloading the desktop, interrupting a turn or sending a message. It accepts
// no project, host, session, server, executable or prompt override.
async function localPressureClient() {
  const {spawn}=await import('node:child_process')
  const {createInterface}=await import('node:readline')
  const {fileURLToPath}=await import('node:url')
  const {relative,isAbsolute}=await import('node:path')
  const threadId=process.env.CODEX_THREAD_ID
  const [tool,input]=process.argv.slice(2)
  if (!threadId || process.env.DSH_SESSION_ID || process.env.DSH_PROFILE || process.argv.length!==4 ||
      ![read,save].includes(tool)) throw Error('Expected a Codex pressure or handoff request')
  const args=JSON.parse(Buffer.from(input,'base64url').toString('utf8'))
  if (!args || typeof args!=='object' || Array.isArray(args) ||
      Buffer.from(JSON.stringify(args)).toString('base64url')!==input) throw Error('Expected canonical base64url JSON')
  const server=fileURLToPath(new URL('./sidebar-server.mjs',import.meta.url))
  const child=spawn(process.execPath,[server],{windowsHide:true,stdio:['pipe','pipe','inherit'],timeout:210000})
  const done=new Promise((resolve,reject)=>{
    child.once('error',reject)
    child.once('exit',code=>code===0?resolve():reject(Error('MCP disconnected; verify the previous operation first')))
  })
  done.catch(()=>{})
  const rows=createInterface({input:child.stdout})[Symbol.asyncIterator]()
  let next=0
  const send=message=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',...message})+'\n')
  async function request(method,params) {
    const id=++next
    send({method,id,params})
    const row=await rows.next()
    if (row.done) throw Error('No MCP reply; verify before retrying')
    const reply=JSON.parse(row.value)
    if (reply.id!==id || reply.jsonrpc!=='2.0' || reply.error) throw Error('Invalid reply; verify before retrying')
    return reply.result
  }
  async function call(name,parameters) {
    const message=await request('tools/call',{name,arguments:parameters,_meta:{threadId}})
    if (message?.isError || !message?.structuredContent)
      throw Error(message?.content?.[0]?.text || 'No structured tool result')
    return message.structuredContent
  }
  let result
  try {
    const hello=await request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'deck-local-pressure',version:'1'}})
    if (hello.serverInfo?.name!=='deck-sidebar-probe') throw Error('Wrong MCP service')
    send({method:'notifications/initialized'})
    const {resolveSessionProject}=await import('./session-project.mjs')
    const identity=await resolveSessionProject({threadId})
    if (identity.threadId!==threadId || !identity.associated || identity.sourceConflict ||
        ![identity.projectRoot,identity.cwd].every(p=>isAbsolute(p)&&!relative(process.cwd(),p)))
      throw Error('Run from this Codex thread’s verified project root')
    result=await call(tool,args)
  } finally {
    child.stdin.end()
    await done
  }
  process.stdout.write(JSON.stringify({sessionId:threadId,tool,result})+'\n')
}

if (import.meta.main) localPressureClient().catch(error=>{
  console.error(error.message)
  process.exitCode=1
})
