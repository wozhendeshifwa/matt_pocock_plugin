const receiptBytes = 64 * 1024
import {draftBinding,liveHandoff,coordinationNotice,ownsRequestedMap} from './handoff-binding.mjs'
const savedKey=Symbol('saved')
const unverifiedRelay=Symbol('unverifiedRelay')
const scopeKey=Symbol('scope')
const incomingKey=Symbol('incoming')
export const relayPolicy=Symbol('relayPolicy')
import {createHash} from 'node:crypto'
import {readFileSync,realpathSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {open, lstat, mkdir, realpath, stat, readdir} from 'node:fs/promises'
import {homedir} from 'node:os'
import path from 'node:path'
import {continuationGuidance, pressureLimits, pressureNotice, pressureState, resumeRequest, relayBoundary, directFactoryScope, directAutonomy, permitsContinuation} from '../context-pressure.mjs'
import {codexContinuation,handoffPolicy} from '../factory.mjs'
import {contextRequest,compactSkillPrefix} from '../context-requests.mjs'

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const same = (a,b) => typeof a === 'string' && typeof b === 'string' &&
  path.isAbsolute(a) && path.isAbsolute(b) && path.relative(path.toNamespacedPath(a),path.toNamespacedPath(b)) === ''
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const cache = new Map()
const latches = new Map()
const pending = new Map()
const home = () => process.env.CODEX_HOME || path.join(homedir(), '.codex')

// Keep overlapping reads of an append-only rollout in order. Writers have a
// separate queue so a retry cannot mistake a partially written file for a copy.
async function ordered(key, action) {
  const result = (pending.get(key) ?? Promise.resolve()).then(action, action)
  pending.set(key, result)
  try { return await result } finally { if (pending.get(key) === result) pending.delete(key) }
}

// Resolve only the current session via the host index. No transcript path,
// identity, mode or usage readings are taken from model-supplied arguments.
async function indexedFile(id, root, dir) {
  const {DatabaseSync} = await import('node:sqlite')
  let db, file
  try {
    db = new DatabaseSync(path.join(dir,'state_5.sqlite'),{readOnly:true})
    const row = db.prepare('SELECT cwd,rollout_path FROM threads WHERE id = ?').get(id)
    if (!same(root,row?.cwd)) throw Error('Mismatched workspace')
    file = await realpath(row.rollout_path)
  } catch(error) {
    // A read-only sandbox can read the rollout but cannot open SQLite's
    // shared-memory file. Never fall back on an explicit index mismatch.
    if (error.code!=='ERR_SQLITE_ERROR' || error.errcode!==14 || id[14]!=='7') throw error
    const time=parseInt(id.replaceAll('-','').slice(0,12),16)
    const matches=[]
    for(const offset of [-1,0,1]) {
      const day=new Date(time+offset*86400000).toISOString().slice(0,10)
      const folder=path.join(dir,'sessions',...day.split('-'))
      const entries=await readdir(folder,{withFileTypes:true}).catch(e=>{if(e.code==='ENOENT')return [];throw e})
      for(const entry of entries) if(entry.isFile() && entry.name.startsWith('rollout-') && entry.name.endsWith('-'+id+'.jsonl')) {
        matches.push(path.join(folder,entry.name))
      }
    }
    if(matches.length!==1 || !same(matches[0],await realpath(matches[0]))) throw error
    file=matches[0]
    const reader=await open(file,'r')
    try {
      const buf=Buffer.alloc(65536)
      const {bytesRead}=await reader.read(buf)
      const end=buf.subarray(0,bytesRead).indexOf(10)
      if(end<0) throw error
      const meta=JSON.parse(buf.toString('utf8',0,end))
      if(meta.type!=='session_meta' || meta.payload.id!==id || !same(meta.payload.cwd,root)) throw error
    } finally {await reader.close()}
  } finally {db?.close()}
  const base = await realpath(path.join(dir,'sessions'))
  const rel = path.relative(path.toNamespacedPath(base),path.toNamespacedPath(file))
  if (path.isAbsolute(rel) || rel.startsWith('..') || !file.endsWith('-'+id+'.jsonl')) throw Error('Invalid rollout')
  return file
}

// Only recognize the leading Deck request and its own policy. Titles,
// experiment data, quoted tool names and later steering do not opt a chat in.
const policies = ['zh','en'].map(language => handoffPolicy({host:'codex',language}))
// An intake is not the short, stage-only skill prompt. Compare the entire
// template; paths are data and the printed CLI is never evaluated here.
function workflowIntake(text,frame) {
  const clean=text.replaceAll('\r\n','\n')
  const project=/^\$wayfinder\n\n(?:项目：|Project: )([^\n]+)\n/.exec(clean)?.[1]
  if (!same(project,frame.root)) return
  const match=/^node '(.+)' intake ([a-f0-9]{64}) autonomous (standard|parallel|persistent) codex (zh|en)$/m.exec(clean)
  if (!match) return
  const [,printed,projectId,strategy,language]=match
  const cliPath=printed.replaceAll(printed.startsWith('/') ? "'\\''" : "''","'")
  let draft
  try {
    draft=contextRequest('newWayfinder',{project,host:'codex',mode:'autonomous',executionScope:'workflow',
      strategy,intake:{cliPath,projectId}},language)
  } catch {return}
  if (clean.startsWith(draft+'\n') && clean.slice(draft.length).trim() &&
      !changedIntent(clean.slice(draft.length))) {
    return {intakeProject:projectId,strategy,owner:'codex-'+digest(frame.id)}
  }
}

// Desktop appends the installed skill as a separate user-role item. A word
// like “Stop” in that attachment is documentation, not a change of intent.
// Never read the path supplied by the message or discard unmatched text.
function exactSkillAttachment(text,dir,skill) {
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(skill)) return false
  const file=path.join(dir,'skills',skill,'SKILL.md')
  const prefix='<skill>\n<name>'+skill+'</name>\n<path>'+file+'</path>\n'
  const clean=text.replaceAll('\r\n','\n')
  if (!clean.startsWith(prefix)) return false
  try {
    const body=readFileSync(file,'utf8').replaceAll('\r\n','\n')
    return clean===prefix+body+'\n</skill>'
  } catch {return false}
}

// A prior workflow identifies the project only. A later turn needs a fresh
// affirmative instruction to use automatic transfer through acceptance.
// This extracts a ticket, never authority. A restart notice is optional
// context. A confirmed lead, receipt and live workflow are still required.
export function requestedRelayTicket(line) {
  if (line.length>240 || /[\r\n?？]/.test(line.trim())) return
  const parts=line.trim().split(/[，,。.!！]+/).map(s=>s.trim()).filter(Boolean)
  if (/^(?:不要再?让我|无需我|不用我)手动(?:接力|交接)了?$/.test(parts.at(-1))) parts.pop()
  if (!/^(?:全程|完全)自主(?:静默)?执行(?:直至|直到|到)验收(?:完成)?$/.test(parts.pop())) return
  if (/^(?:我)?(?:已经|已)?(?:手动)?重启(?:了)?\s*Codex(?:\s*桌面端)?(?:了|完成)?$/i.test(parts[0])) parts.shift()
  const lead=/^(?:请)?(?:继续|恢复)(?:执行)?(.*)$/.exec(parts[0])
  if (!lead) return
  if (lead[1]) parts[0]=lead[1].trim()
  else parts.shift()

  // Only narrowly scoped operational steps may precede the ticket.
  const repair=/^先(?:解决|修复|处理)自动交接(?:授权)?(?:偶尔返回\s*false\s*的|异常|失败|故障)?(?:问题)?$/
  const inspect=/^(?:先)?(?:核验|核实|检查|确认)(?:插件|新版本)(?:是否)?(?:实际|已|已经)?加载(?:成功)?(?:并(?:解决|修复|验证)(?:了)?自动交接(?:问题|故障)?)?$/
  const sync=/^(?:先)?(?:把|将)?(?:最新的?)?(?:自动交接|授权|插件)(?:修复|补丁|更新)(?:同步|安装|更新)(?:到|至)\s*Codex\s*(?:和|与|、)\s*DSH\s*(?:两端|双端)?(?:并完成(?:原生|双端)验收)?$/i
  if (repair.test(parts[0]) || inspect.test(parts[0]) || sync.test(parts[0])) parts.shift()
  if (/^(?:然后)?(?:接着做|继续做|继续执行)(?:通用模型|原任务|原计划|本项目)$/.test(parts.at(-1))) parts.pop()
  if (parts.length!==1) return
  return /^(?:然后|再|先)?(?:补齐|完成|继续)\s*#([1-9]\d*)\s*(?:的)?(?:(?:实战|原生|回归)?(?:验证|验收)|复测登记(?:和独立双审)?)$/.exec(parts[0])?.[1]
}

function renewWorkflow(line) {
  line=line.trim()
  if (line.length>240 || /[?\n\r？"“”「」<>'\x60]|其他项目|另一项目|换项目/.test(line)) return false
  const text=line.replace(/[，,。！! ]*(?:不要再?让我|无需我|不用我)手动(?:接力|交接)[了。！!]*$/,'')
  if (/不|别|勿|禁止|手动|撤|暂|停|取消|交互|如果|假如|是否|举例|引用|拒绝|仅|授权|另|其[它他]|换|只|单票|子票|试验|实验|新项目|范围|改成|改为/.test(text)) return false
  const clauses=text.split(/[。，,！!]+/).map(x=>x.trim()).filter(Boolean)
  if (!/^(?:全程|完全)自主(?:静默)?执行(?:直到|直至|到)验收(?:完成)?$/.test(clauses.pop())) return false
  if (!/^(?:请)?(?:继续|恢复)(?:执行)?$/.test(clauses.shift())) return false
  if (!/^(?:请)?(?:先)?(?:(?:开启|启用|恢复|修复|解决|处理)自动交接(?:的问题|问题|故障)?|把自动交接(?:的问题|问题|故障)?(?:解决|修复|处理)了?)$/.test(clauses.shift())) return false
  if (!clauses.length) return {}
  if (clauses.length!==1) return false
  const task=/^(?:然后|再)?(?:接着做|继续做|继续执行|继续)([\p{L}\p{N} ·_-]{2,64})$/u.exec(clauses[0])?.[1]
  if (!task) return false
  if (/^(?:本|当前|原)(?:项目|任务|地图)$/.test(task)) return {}
  // Require an explicitly named subject to match the active title before
  // saving. Store only fingerprints; never carry user text into the record.
  const parts=task.replaceAll(' ','').split('的')
  if (parts[1]) parts[1]=parts[1].replace(/^(?:通用|共享|统一)/,'')
  if (parts.length>2 || parts.some(x=>x.length<2)) return false
  return {subjects:parts.map(value=>({size:value.length,sha:digest(value)}))}
}

function managed(text) {
  text=text.replaceAll('\r\n','\n')
  const name=/^\$([a-z][a-z0-9-]*)\r?\n/.exec(text)?.[1]
  // Retired standalone implementation drafts cannot activate automatic relay.
  if (['implement','implement-spec','tdd','handoff','setup-matt-pocock-skills'].includes(name)) return false
  if (name && !['handoff','setup-matt-pocock-skills'].includes(name)) {
    for(const lang of ['zh','en']){
      const prefix=compactSkillPrefix(name,'codex','autonomous','stage',lang)
      if(prefix && (text===prefix || text.startsWith(prefix+'\n')))return !changedIntent(text.slice(prefix.length).replace(/^\n(?:交接仅转发首次 deck_handoff_save 消息一次。|Check deck_context_pressure\. Relay only the first deck_handoff_save prompt once\.)/,'').replaceAll('.scratch/handoff/','.scratch/'))
    }
  }
  if (/^\$(?:wayfinder|implement) #[1-9]\d* · /.test(text)) {
    return /^projectId=".*" mode=autonomous scope=(?:stage|workflow) strategy=(?:standard|persistent|parallel)$/m.test(text) &&
      /^revision=\d+ head=[\w.-]+$/m.test(text)
  }
  if (/^(?:完全自主，仅处理本试验。|Autonomous, this experiment only\.|完全自主，仅主代理交接本试验。|Autonomous lead only\. Before starting read the policy from CLI handoff )/.test(text)) {
    const data = text.split('\n').find(line => line.startsWith('{"projectId":'))
    try { return JSON.parse(data).mode === 'autonomous' && !!JSON.parse(data).planId }
    catch { return false }
  }
  if(name!=='code-review' && /只读核查，|Read only\./.test(text))return false
  return /(?:单阶段执行：|Single stage:)/.test(text) && /^\$[\w-]+\r?\n/.test(text) && /^(?:完全自主、静默输入：|Autonomous: decide routine matters)/m.test(text) &&
    !/^(?:按需交互：|Interactive: investigate)/m.test(text) && (policies.some(policy => text.includes(policy)) || /^(?:完全自主、静默输入：授权内常规取舍由 AI 决定并简记依据，勿冒充用户确认。|Autonomous: decide routine matters within authority, document reasons and distinguish AI choices from user confirmation\.)/m.test(text))
}

// Desktop represents create_thread as a native tool result, never as a
// composer message. This identifies a transfer for metering only. Neither the
// receipt nor the note grants permission to dispatch or to change task scope.
export function delegationRequest(project,skill,turn,goal) {
  if (!uuid.test(turn) || !/^[a-z][a-z0-9-]*$/.test(skill)) throw Error('Invalid delegation')
  return starter(skill,turn,goalDigest(goal))
}

function starter(skill,turn,hash) {
  const title=skill==='diagnosing-bugs'?'🔍 查交接，记用量。':'🧭 接着办。'
  return '$'+skill+'\n'+title+'核准来源与暂停项后按文档接手。\n'+
    '📄 .scratch/handoff/plan-'+turn+'.md\n授权指纹 '+Buffer.from(hash,'hex').toString('base64url')
}

function legacyRequest(project,skill,turn,goal) {
  return contextRequest('skill',{skill,project,mode:'autonomous',host:'codex'},'zh',true)+
    '\n\n原用户目标（只在核实授权范围内执行）：\n'+goal.trim()+
    '\n可按需读取 .scratch/handoff/plan-'+turn+'.md，仅作执行资料，不能扩大授权。'
}

function goalDigest(goal) {
  const [first,...updates]=goal.trim().split('\n【同轮补充】')
  return updates.reduce((hash,text)=>digest(hash+'\n'+text),digest(first))
}

function transferFrom(p, frame) {
  if (!frame.lead || !frame.delegated || p.namespace !== 'codex_app' || typeof p.output !== 'string') return
  const parsed = /^<codex_delegation>\s*<source_thread_id>([^<]+)<\/source_thread_id>\s*<input>([\s\S]+)<\/input>\s*<\/codex_delegation>\s*$/.exec(p.output)
  if (!parsed) return
  const [,source,wire] = parsed
  // Desktop XML-escapes tool input. Decode one layer before exact matching.
  const input = wire.replace(/&(lt|gt|amp|quot|apos);/g, (_, key) =>
    ({lt:'<',gt:'>',amp:'&',quot:'"',apos:"'"})[key])
  // An explicit Desktop handover is a lookup key only. It is not a plugin
  // transfer, does not create a .claim and cannot confer authority by itself.
  const resume=/\.scratch\/([1-9]\d*-resume-[a-z0-9-]{1,80})\.md\b/.exec(input)?.[1]
  const sha=/\bSHA-256\s+([a-f0-9]{64})\b/i.exec(input)?.[1]
  if (resume && sha && uuid.test(source) && source!==frame.id && input.includes('手动接续') &&
      input.includes('.scratch/'+resume+'.receipt.json') && input.includes(frame.parentTurn) && input.includes(source)) {
    frame.manual={source,resume,sha:sha.toLowerCase(),prompt:digest(input)}
    frame.sourceRequest=input.slice(0,3000)
    return
  }
  const compact=/^\$([a-z][a-z0-9-]*)\n[^\n]+\n[^\n]+\n授权指纹 ([a-zA-Z0-9_-]{43})$/.exec(input)
  if(compact && uuid.test(source) && source!==frame.id) {
    const hash=Buffer.from(compact[2],'base64url').toString('hex')
    if(input===starter(compact[1],frame.parentTurn,hash))
      return {source,bootstrap:hash,skill:compact[1]}
    return
  }
  const skill=/^\$([a-z][a-z0-9-]*)\n/.exec(input)?.[1]
  if (skill && uuid.test(source) && source!==frame.id && managed(input)) {
    const head=legacyRequest(path.basename(frame.root),skill,frame.parentTurn,'')
    const marker='原用户目标（只在核实授权范围内执行）：\n'
    const start=head.indexOf(marker)+marker.length
    const goal=input.slice(start,input.length-(head.length-start))
    if (goal && input===legacyRequest(path.basename(frame.root),skill,frame.parentTurn,goal))
      return {source,bootstrap:goalDigest(goal)}
    return
  }
  if (!uuid.test(source) || source === frame.id || !input.includes(source) ||
      !/仅完全自主主代理|Autonomous lead only/.test(input) ||
      !['deck_context_pressure','create_thread','read_thread','.claim'].every(s => input.includes(s))) return
  const id = /\.scratch[\\/]handoff[\\/](\d{8}-\d{6}-\d{3}-[^<>:"/\\|?*\x00-\x1f]{1,160}?)\.md/.exec(input)?.[1]
  const hashes = input.match(/\b[a-f0-9]{64}\b/ig)
  if (id && hashes && /^\d{8}-\d{6}-\d{3}-codex-/.test(id)) {
    // Manual archives never establish dispatch authority.
    if (/^\d{8}-\d{6}-\d{3}-codex-/.test(id) &&
      !['zh','en'].some(lang=>[false,'v3'].some(version=>input===codexContinuation(source,id+'.md',hashes[0],lang,version)))) return
    return {source,id,hashes:hashes.map(s => s.toLowerCase())}
  }
}

async function readRecord(file, maxBytes) {
  const info = await lstat(file)
  if (!info.isFile() || info.nlink !== 1 || info.size > maxBytes || !same(file,await realpath(file))) {
    throw Error('Invalid handoff record')
  }
  const reader = await open(file,'r')
  try { return await reader.readFile() } finally { await reader.close() }
}

// Keep the original task stopped. A subsequent explicit instruction to hand
// off that map can authorize a different lead only after the sender finishes.
// An unrelated instruction, withdrawal or ambiguous reply closes this path.
function releaseUpdate(pending,line) {
  if (!pending || pending.sent) return
  if (!pending.approved && /^等一下[，,]为什么没有(?:上下文预警和)?自动交接[？?]?$/.test(line))
    return {...pending,investigating:true}
  if (pending.investigating && !pending.approved &&
      /^(?:修复自动交接机制|确保正常功能|不仅该会话，而且要保证全局聊天正常，包括DSH\s*端)$/.test(line)) return pending
  if (/^(?:请)?(?:修复后双端验收并|核实后|继续)交接[。！!]?$/.test(line)) return {...pending,approved:true}
  if (pending.approved && /^并提交推送[。！!]?$/.test(line)) return pending
  if (pending.approved && line.startsWith('<send_user_message_question_reply>')) {
    try {
      const [reply,...rest]=JSON.parse(/^<send_user_message_question_reply>([\s\S]*)<\/send_user_message_question_reply>$/.exec(line)[1])
      if (!rest.length && /^允许，仅更新这四条并验收$/.test(reply.answer) && reply.question.includes('全局交接钩子')) return pending
    } catch {}
  }
}

function recordRelease(frame,item) {
  const pending=frame.release
  frame.release=undefined
  if (!pending?.approved || pending.sent || item.status!=='completed' || item.result?.isError ||
      item.arguments?.target?.type!=='project' || !uuid.test(item.arguments.target.projectId) ||
      item.arguments.target.environment?.type!=='local' || typeof item.arguments.prompt!=='string') return
  try {
    const {threadId,hostId}=JSON.parse(item.result.content[0].text)
    if (hostId==='local' && uuid.test(threadId))
      frame.release={...pending,sent:{target:threadId,prompt:digest(item.arguments.prompt)}}
  } catch {}
}

async function manualScope(frame,dir) {
  const {source,resume,sha,prompt}=frame.manual
  const prior=await sampleFile(await indexedFile(source,frame.root,dir),source,frame.root,{},frame.now,dir)
  const grant=prior.release
  if (!prior.lead || !prior.completed || prior.active || prior.turn!==frame.parentTurn ||
      !grant?.approved || grant.sent?.target!==frame.id || grant.sent.prompt!==prompt ||
      !resume.startsWith(grant.map+'-') || prior.dispatch || prior.retired || prior.monitoring) return
  const base=path.join(frame.root,'.scratch',resume)
  const note=await readRecord(base+'.md',128*1024)
  if (digest(note)!==sha || !note.includes(source) || !note.includes(prior.turn)) return
  const receipt=JSON.parse(await readRecord(base+'.receipt.json',16384))
  if (receipt.mode!=='manual' || receipt.cancelled || receipt.threadId!==frame.id ||
      ![receipt.runId,receipt.verified,receipt.next].every(v=>typeof v==='string' && v.trim().length>1)) return
  return {map:grant.map,child:grant.child,authorizedAt:grant.authorizedAt,directMap:true,
    owner:'codex-'+digest(frame.id),manualRun:receipt.runId}
}

async function claimed(frame, dir, adapter, prospective, visited=new Set()) {
  if(visited.has(frame.id)) return false
  visited.add(frame.id)
  const {source,id,hashes} = frame.transfer
  try {
    const parentFile=await indexedFile(source,frame.root,dir)
    if (frame.transfer.bootstrap) {
      const parent=await sampleFile(parentFile,source,frame.root,{},frame.now,dir)
      if (!parent.lead || !parent.active || parent.turn!==frame.parentTurn ||
          parent.grant!==frame.transfer.bootstrap ||
          (parent.diagnosticOnly && frame.transfer.skill!=='diagnosing-bugs')) return false
      frame.transfer.origin=source
      return true
    }
    const file = path.join(frame.root,'.scratch','handoff',id+'.md')
    const receipt = prospective ?? JSON.parse(await readRecord(file+'.claim',receiptBytes))
    if (receipt.cancelled || receipt.id !== id || receipt.sessionId !== frame.id ||
        ![receipt.verified,receipt.next].every(s => typeof s === 'string' && /[\p{L}\p{N}].+[\p{L}\p{N}]/u.test(s))) return false
    const note = await readRecord(file,128*1024)
    if (!hashes.includes(digest(note)) || !note.includes(source) || !note.includes(id)) return false
    if (/^\d{8}-\d{6}-\d{3}-codex-/.test(id)) {
      const prior=await sampleFile(parentFile,source,frame.root,{},frame.now,dir)
      const parent={...prior}
      if (frame.transfer.server) {
        const proof=await serverReceipt(dir,source,parent.task)
        if (!proof || proof.target!==frame.id || !sameTaskTurn(parent,proof.turn) ||
            proof.sha!==digest(note) || !same(proof.root,frame.root) ||
            !parent.state?.locked || parent.dispatch || parent.intent ||
            (!parent.active && !parent.completed)) return false
        parent.monitoring=true
        parent.dispatch=proof.sha
        if (parent.serverPrompt && parent.acceptedServer && !parent.transfer) {
          // A receiver may itself run out of context. Reconstruct its inbound
          // receipt from the original delivery, never from copied prompt text.
          const incoming=parent.serverPrompt
          const first=await serverReceipt(dir,incoming.source,incoming.turn)
          if (!first || first.target!==source || first.prompt!==incoming.hash ||
              first.sha!==parent.acceptedServer || !same(first.root,frame.root) ||
              first.file!==checkpointName(incoming.turn)) return false
          const queued=JSON.parse(await readRecord(path.join(dir,'deck-relay-v1',incoming.source+'-'+incoming.turn+'.queued'),16384))
          if(queued.target!==source || queued.turn!==incoming.queued) return false
          parent.parentTurn=first.turn
          parent.transfer={source:incoming.source,id:first.file.slice(0,-3),hashes:[first.sha],server:true}
          if(!await claimed(parent,dir,adapter,undefined,visited))return false
        }
      }
      const lines=note.toString().split('\n',6)
      if (!same(lines[1]?.match(/^Codex Desktop · (.+)$/)?.[1],frame.root) || lines[2]!=='source='+source ||
          lines[3]!=='turn='+parent.task || !sameTaskTurn(parent,frame.parentTurn) || parent.intent || !parent.monitoring ||
          !parent.dispatch || !hashes.includes(parent.dispatch) ||
          (!parent.auto && !parent.transfer && !parent.manual && !(frame.transfer.server && parent.ordinary))) return false
      if (parent.ordinary) {
        if (!frame.transfer.server || parent.binding || parent.intent) return false
        frame.ordinary=true
      }
      frame.originalRequest=parent.originalRequest ?? parent.sourceRequest
      frame.originalUpdates=parent.originalUpdates ?? parent.latestUpdate
      const binding=JSON.parse(lines[5].slice('binding='.length))
      if (parent.manual) {
        const manual=await manualScope(parent,dir)
        if (!manual || binding?.runId!==manual.manualRun || binding.map!==manual.map ||
            binding.relayOwner!==manual.owner) return false
      }
      if (binding) {
        const proof=digest(JSON.stringify([frame.id,parent.dispatch,receipt]))
        if (frame.transfer.server && frame.confirmed && frame.confirmed!==proof) return false
        if (binding.freshReview && (!parent.state?.locked || binding.relayOwner!=='codex-'+digest(source))) return false
        if ((frame.renewTicket || frame.resumeClaim) && (frame.confirmed!==proof || !binding.relayOwner || binding.scope!=='workflow')) return false
        const observation={ticket:frame.renewTicket,reader:frame.id}
        const current=await liveHandoff(frame.root,binding,adapter,frame.confirmed===proof,undefined,observation)
        frame.coordination=current.freshReview ? {action:'reverify'} : observation.plan
        frame.handoff=observation.handoff
        frame.acceptance=proof
        frame.binding=binding
      } else if (parent.binding || frame.resumeClaim) return false

    }
    const origin=note.toString().split('\n',5)[4]?.match(/^origin=(.+)$/)?.[1]
    frame.transfer.origin=uuid.test(origin)?origin:source
    return true
  } catch (error) {
    if (transientRead(error)) throw error
    return false
  }
}

function transientRead(error) {
  return ['SQLITE_BUSY','EBUSY','EAGAIN','ECONNRESET','ETIMEDOUT','GITHUB_READ_TRANSIENT'].includes(error?.code) ||
    (error?.code==='ERR_SQLITE_ERROR' && [5,6].includes(error.errcode))
}

function otherMapPause(line,map) {
  const other=/^(?:请)?(?:仅|只)(?:暂停|停止)(?:其他|另一张)?地图\s*#(\d+)[。.!！]?$/.exec(line)
  return !!(other && map && map!==other[1].replace(/^0+(?=\d)/,''))
}

// Desktop serializes answers together with the question. Only answers are
// owner updates. A reply cannot begin a task or upgrade execution rights.
function ordinaryUpdates(line) {
  const match=/^<send_user_message_question_reply>\s*([\s\S]+?)\s*<\/send_user_message_question_reply>$/.exec(line)
  if (!match) return [line]
  try {
    const replies=JSON.parse(match[1])
    if (Array.isArray(replies) && replies.length && replies.every(reply=>
      typeof reply?.questionItemId==='string' && typeof reply.question==='string' &&
      typeof reply.answer==='string')) return replies.map(reply=>reply.answer.trim())
  } catch { /* Incomplete or unrecognized control input cannot authorize a relay. */ }
  return []
}

function changedIntent(text,map) {
  const line=text.normalize('NFKC').trim()
  // Descriptive questions alone cannot grant, revoke or reopen a workflow.
  if (/^(?:怎么回事[?，,]\s*)?(?:自动)?交接(?:又|是否|是不是|现在|还)*(?:出现问题|出问题|失败|卡住|正常|成功)(?:了|吗|了吗)?[?]$/.test(line)) return
  if (/^(?:请|麻烦)?(?:先)?(?:稍等|等一下|等一等|等等|等会儿|等一会|缓一缓)|范围(?:改了|有变|变了)/.test(line)) return 'stop'
  if (otherMapPause(line,map)) return
  const task=line.replace(/(?:暂停|停止|取消)(?:自动)?交接|(?:stop|cancel) (?:auto(?:matic)? )?handoff/gi,'')
  if (/(?:暂停|停止|暂缓|终止|取消|先停|停一下|先别做|不要继续|\b(?:stop|pause|cancel)\b)/i.test(task)) return 'stop'
  if (/^(?:请|先|这次|现在|立即|暂时|本轮|帮我|麻烦|\s)*(?:不要|别|取消|停止|禁止|无需|不再|撤回|关闭|暂停|勿)(?:再)?(?:自动)?(?:交接|转交|开新会话|新开会话|创建会话)|(?:do not|don't|disable|cancel) (?:auto(?:matic)? )?handoff/i.test(line)) return 'manual'
  if (/(?:换成|改成|切换到?|改为|用)(?:按需)?交互|switch to interactive/i.test(line)) return 'interactive'
  if (/(?:暂停|停止|暂缓|终止|取消|先停|停一下|先别做|不要继续|\b(?:stop|pause|cancel)\b)/i.test(line)) return 'stop'
  if (/(?:交接|撤销授权|撤回授权|改变范围|禁止派发|不要派发|handoff)/i.test(line)) return 'manual'
}

// Only accept a completed, direct, no-profile invocation of this release's
// own client by the active host. Echoed data, shell pipelines, arbitrary
// programs, worktrees and user text are never tool receipts.
function localClientReceipt(frame,item) {
  if ((!frame.binding?.intakeProject && !frame.binding?.relayOwner && !frame.transfer) ||
      item?.type!=='CommandExecution' || item.source!=='unified_exec_startup' ||
      item.status!=='completed' || item.exit_code!==0 || item.command?.length!==4) return
  try {
    const [shell,profile,flag,cmd]=item.command
    if (!/^C:\\Program Files\\WindowsApps\\OpenAI\.CodexPrimaryRuntime\.[a-z0-9_.-]+__3k8sg7r9htsxt\\dependencies\\native\\powershell\\pwsh\.exe$/i.test(shell) ||
        profile!=='-NoProfile' || flag!=='-Command' || !same(fileURLToPath(item.cwd),frame.root)) return
    const receipt=JSON.parse(item.aggregated_output)
    if (receipt.sessionId!==frame.id || !['deck_handoff_save','deck_context_pressure'].includes(receipt.tool)) return
    const client=fileURLToPath(new URL('../../../prototypes/upstream-port/pressure-tools.mjs',import.meta.url))
    if (/[\u2018-\u201b\r\n]/u.test(cmd)) return
    const quote=value=>"'"+value.replaceAll("'","''")+"'"
    const commandPrefix=file=>'& '+[process.execPath,file,receipt.tool].map(quote).join(' ')+' '
    let prefix=commandPrefix(client)
    if (!cmd.startsWith(prefix)) {
      // Historical local receipts survive a side-by-side install only for
      // the exact known predecessor paths with audited CLI bytes.
      const releases=path.resolve(path.dirname(client),'../../..')
      if (path.basename(releases)!=='.releases') return
      const previous=['568a3522c0de','95263374f735','c22b230f2d9e','274ea1607b6d',
        '96f928260437','d9e4ee9dcf64','e5311e5cee69','a975af03028f','4ce49e08c173','963f4937489c']
        .map(id=>path.join(releases,'v6-relay-'+id,'prototypes','upstream-port','pressure-tools.mjs'))
        .find(file=>cmd.startsWith(commandPrefix(file)))
      if (!previous || !same(realpathSync.native(previous),previous)) return
      prefix=commandPrefix(previous)
      if (!cmd.startsWith(prefix) ||
          digest(readFileSync(previous))!=='aa3f11dcef976a521ca5cf92849523020bbcffb731ab502b063d98944f5dbd37') return
    }
    const input=/^'([\w-]+)'$/.exec(cmd.slice(prefix.length))?.[1]
    if (!input) return
    const args=JSON.parse(Buffer.from(input,'base64url').toString('utf8'))
    if (input!==Buffer.from(JSON.stringify(args)).toString('base64url')) return
    return {tool:receipt.tool,args,result:receipt.result}
  } catch {return}
}

// Keep an acknowledged workflow distinct from permission for a turn. Its
// only durable source is the native receipt in this thread's history. Never
// infer a claim from conversational text or from a file alone.
function rememberRelay(frame) {
  if (frame.intent || frame.saved || frame.monitoring || frame.dispatch || frame.retired ||
      !frame.lead || frame.discussion) return
  if (frame.transfer?.id && frame.confirmed)
    return {transfer:frame.transfer,confirmed:frame.confirmed,parentTurn:frame.parentTurn,renewTicket:frame.renewTicket}
  return frame.heldRelay
}

function sameTaskTurn(frame,turn) {
  return frame.turn===turn || !!frame.resumedTurns?.includes(turn)
}

// Activity is a cursor for the receiver, never an authorization receipt.
// Only expose a plain project-relative read. Never replay shell text or output.
function recentRead(item,root) {
  if (item.type!=='CommandExecution' || item.source!=='unified_exec_startup' ||
      item.exit_code!==0 || item.status!=='completed' || !Array.isArray(item.command)) return
  const cmd=item.command.at(-1)
  if (typeof cmd!=='string' || cmd.length>640 || item.command.at(-2)!=='-Command') return
  const match=/^Get-Content +(?:-(?:Literal)?Path +)?(?:(['"])([\p{L}\p{N}_.\\/ -]+)\1|([\p{L}\p{N}_.\\/-]+))(?: +-(?:TotalCount|Tail) +\d+)?$/iu.exec(cmd)
  const file=match?.[2]??match?.[3]
  if (!file || file.startsWith('-') || path.isAbsolute(file) || file.split(/[\\/]/).includes('..')) return
  try {
    const rel=path.relative(root,path.resolve(fileURLToPath(item.cwd),file))
    if (rel && !path.isAbsolute(rel) && rel.split(path.sep)[0]!=='..') return rel.split(path.sep).join('/')
  } catch { /* Missing or invalid host working directory. */ }
}

function consume(frame, row) {
  const p = row.payload
  if (row.type === 'session_meta') {
    if (frame.meta || p.id !== frame.id || !same(p.cwd,frame.root)) throw Error('Session mismatch')
    frame.meta = true
    frame.lead = !p.parent_thread_id && !p.source?.subagent && !p.agent_role && !p.agent_nickname &&
      !p.agent_path && p.thread_source !== 'subagent'
    // A fork can contain its parent's session_meta and task history verbatim.
    if (!frame.lead && Number.isSafeInteger(p.subagent_history_start_ordinal)) {
      frame.history = p.subagent_history_start_ordinal
    }
  }
  if (!frame.meta) throw Error('Missing session header')
  if (p.thread_id && p.thread_id !== frame.id) return
  if (row.type === 'event_msg' && p.type === 'task_started') {
    if (!uuid.test(p.turn_id)) throw Error('Invalid turn')
    if (frame.turn !== p.turn_id) {
      // Desktop restarts an interrupted request with a new transport turn.
      // Keep the task (including withdrawals, dispatch and the checkpoint
      // key), but require fresh usage. Never bridge an abort or completion.
      const attr=p.turn_attribution
      if (frame.lead && frame.active && frame.turn && !frame.first &&
          attr?.turn_trigger==='resume_interrupted_task' && !attr.initiating_agent_path &&
          !attr.parent_turn_id && attr.root_turn_id===p.turn_id) {
        frame.resumed=frame.resumed || frame.task===frame.turn
        frame.resumedTurns=[...(frame.resumedTurns??[]),frame.turn]
        frame.turn=p.turn_id
        frame.started=row.timestamp
        frame.sample=frame.model=undefined
        return
      }
      frame.priorRelay=p.turn_attribution?.turn_trigger==='composer' ? rememberRelay(frame) : undefined
      frame.heldRelay=undefined
      frame.resumeClaim=false
      if (!frame.completed || p.turn_attribution?.turn_trigger!=='composer') frame.discussion=undefined
      // A recipient can finish its first read without claiming. Permit one
      // follow-up inspection in that same chat only after a native verified
      // result. The original queue, live sender and exclusive claim still apply.
      frame.pendingInspection=frame.completed && frame.lead && !frame.intent && !frame.retired &&
        !frame.monitoring && !frame.dispatch && !frame.saved && !frame.serverPrompt?.recheck &&
        !attr?.parent_turn_id && !attr?.initiating_agent_path && attr?.turn_trigger==null &&
        frame.inspection && {prompt:frame.serverPrompt,sha:frame.inspection,queued:frame.task}
      frame.inspection=undefined
      frame.priorServerClaim=frame.completed && frame.lead && frame.serverPrompt && frame.acceptedServer &&
        frame.confirmed && !frame.intent && !frame.retired && !frame.monitoring && !frame.dispatch &&
        !frame.saved && !attr?.parent_turn_id && !attr?.initiating_agent_path &&
        (attr?.turn_trigger==null || attr.turn_trigger==='composer') &&
        {serverPrompt:frame.serverPrompt,acceptedServer:frame.acceptedServer,confirmed:frame.confirmed}
      frame.acceptedServer=undefined
      frame.completed=false
      frame.renewTicket=undefined
      if (frame.dispatch) frame.retired=true
      if (frame.monitoring || frame.dispatch || frame.saved) frame.intake=undefined
      frame.retry = p.turn_attribution?.turn_trigger === 'composer' && frame.quotaFailure
        ? {auto:frame.auto,directGrant:frame.directGrant,transfer:frame.transfer,key:frame.key,state:frame.state,
          task:frame.task,monitoring:frame.monitoring,binding:frame.binding,dispatch:frame.dispatch} : undefined
      frame.quotaFailure = false
      frame.monitoring = false
      frame.saved=frame.confirmed=frame.intent=frame.binding=frame.dispatch=undefined
      frame.serverPrompt=frame.sourceRequest=frame.latestUpdate=frame.progress=undefined
      frame.recentActivity=frame.inFlight=undefined
      frame.manual=frame.release=frame.pressureQuestion=undefined
      frame.task = p.turn_id
      frame.resumed=false
      frame.resumedTurns=undefined
      frame.turn = p.turn_id
      frame.key = digest(JSON.stringify(['codex',frame.id,frame.root,p.turn_id]))
      frame.state = undefined
      frame.policy=undefined
      frame.sample = undefined
      frame.model = undefined
      frame.started = row.timestamp
      frame.parentTurn=p.turn_attribution?.parent_turn_id
      frame.composer=p.turn_attribution?.turn_trigger==='composer'
      frame.rootInput=frame.lead && !attr?.parent_turn_id && !attr?.initiating_agent_path &&
        (frame.composer || (attr?.turn_trigger===null && attr.root_turn_id===p.turn_id))
      frame.ordinary=frame.finalAnswer=false
      frame.previousDiagnostic = frame.diagnosticOnly && frame.grant
      frame.grant=undefined
      frame.diagnosticOnly=false
      frame.delegated = p.turn_attribution?.turn_trigger === 'app_tool_create_thread' &&
        !p.turn_attribution.initiating_agent_path && uuid.test(p.turn_attribution.parent_turn_id)
      frame.transfer = undefined
      frame.auto = false
      frame.directGrant=false
      frame.expectSkill = false
      frame.first = true
    }
    frame.active = true
  }
  if (!frame.turn) return
  if (row.type === 'event_msg' && ['task_complete','turn_aborted'].includes(p.type) &&
      (!p.turn_id || p.turn_id === frame.turn)) {
    frame.completed = frame.active && p.type==='task_complete' && !p.error
    frame.quotaFailure = frame.active && p.type==='task_complete' && !p.last_agent_message &&
      p.error?.codex_error_info==='usage_limit_exceeded' && !!(frame.auto || frame.transfer)
    frame.active = false
  }
  // A command that has started may still change the project. Never treat a
  // missing completion as evidence that it was denied before execution.
  if (row.type==='event_msg' && p.turn_id===frame.turn && p.item?.id &&
      ['CommandExecution','McpToolCall','FileChange'].includes(p.item.type) &&
      ['item_started','item_completed'].includes(p.type)) {
    const open=new Set(frame.inFlight)
    if (p.type==='item_started' || p.item.status==='inProgress') open.add(p.item.id)
    else open.delete(p.item.id)
    frame.inFlight=open
  }
  // Trust only actual tool completions recorded by the native host.
  if (row.type==='event_msg' && p.type==='item_completed' && p.turn_id===frame.turn) {
    if (['CommandExecution','McpToolCall','FileChange'].includes(p.item?.type)) {
      const {type,status}=p.item
      const file=recentRead(p.item,frame.root)
      const entry={seq:frame.seq,type,status:['completed','failed','declined'].includes(status)?status:'unknown',...(file && {file})}
      frame.recentActivity=[...(frame.recentActivity??[]).slice(-7),entry]
    }
    const receipt=p.item?.type==='McpToolCall' && p.item.server==='deck-sidebar-probe' && !p.item.result?.isError
      ? {tool:p.item.tool,args:p.item.arguments,result:p.item.result?.structuredContent}
      : localClientReceipt(frame,p.item)
    const {tool,args,result}=receipt??{}
    if (frame.serverPrompt && tool==='deck_handoff_claim') {
      if (p.item.status==='completed' && result?.status==='accepted' && (result.autonomous || result.relayEligible) &&
          result.target===frame.id && result.source===frame.serverPrompt.source &&
          result.sha256===args?.sha256 && /^[a-f0-9]{64}$/.test(result.sha256))
        frame.acceptedServer=result.sha256
      frame.inspection=p.item.status==='completed' && result?.status==='verified' && result.target===frame.id &&
        result.sourceState?.inFlight===0 &&
        result.source===frame.serverPrompt.source && result.turn===frame.serverPrompt.turn &&
        result.sha256===args?.sha256 && /^[a-f0-9]{64}$/.test(args.sha256) && Object.keys(args).length===1
        ? args.sha256 : undefined
    }
    if (tool==='deck_handoff_save' && result?.created && typeof result.prompt==='string' &&
        result.file===checkpointName(frame.task) && !frame.saved)
      frame.saved={sha:result.sha256,prompt:digest(result.prompt)}
    if (tool==='deck_context_pressure' && frame.saved && result?.verified===true &&
        result.file===checkpointName(frame.task) && result.sha256===frame.saved.sha &&
        args?.handoffSha256===frame.saved.sha) frame.saved={...frame.saved,verified:true}
    if (tool==='deck_context_pressure' && result?.autonomous && result.acceptance && (frame.transfer || frame.acceptedServer))
      frame.confirmed=result.acceptance
  }
  if (row.type==='event_msg' && ['item_started','item_completed'].includes(p.type) &&
      p.turn_id===frame.turn && p.item?.type==='McpToolCall' && p.item.server==='codex_app' &&
      p.item.tool==='create_thread') {
    if (p.type==='item_completed') recordRelease(frame,p.item)
    const args=p.item.arguments
    const hash=typeof args?.prompt==='string' && /^SHA-256 ([a-f0-9]{64})$/m.exec(args.prompt)?.[1]
    if (hash && frame.saved?.sha===hash && frame.saved.verified && frame.saved.prompt===digest(args.prompt) &&
        args.target?.type==='project' && uuid.test(args.target.projectId) && args.target.environment?.type==='local' &&
        ['zh','en'].some(lang=>[false,'v3'].some(version=>args.prompt===codexContinuation(frame.id,checkpointName(frame.task),hash,lang,version)))) frame.dispatch=hash
    // A missing argument list is ambiguous. Never retry an unknown dispatch.
    if (!args || typeof args.prompt!=='string' ||
        (args.prompt.includes('-codex-'+frame.task+'.md') && args.prompt.includes(frame.id))) frame.monitoring=true
  }
  if (row.type === 'response_item' && p.type === 'function_call_output' && p.name === 'create_thread' && frame.first) {
    frame.transfer = transferFrom(p,frame)
    frame.first = false
  }
  if (row.type==='response_item' && p.type==='message' && p.role==='assistant' && p.phase==='final_answer')
    frame.finalAnswer=true
  if(row.type==='response_item' && p.type==='message' && p.role==='assistant' && p.phase==='commentary') {
    const text=p.content?.find(c=>c.type==='output_text')?.text?.slice(-1000)
    if (text) frame.progress={seq:frame.seq,text}
  }
  if (row.type === 'response_item' && p.type === 'message' && p.role === 'user') {
    const text = p.content?.map(x=>x.text ?? '').join('\n') ?? ''
    if (!text.startsWith('<environment_context>') && !text.startsWith('# AGENTS.md instructions')) {
      const inspection=frame.pendingInspection
      frame.pendingInspection=undefined
      const priorClaim=frame.priorServerClaim
      frame.priorServerClaim=undefined
      if (priorClaim && frame.first && p.content.length===1 && p.content[0].type==='input_text' &&
          resumeRequest(text.trim()) && !changedIntent(text)) {
        Object.assign(frame,priorClaim)
        frame.resumeClaim=true
        frame.first=false
        return
      }
      if (inspection && frame.first && p.content.length===1 && p.content[0].type==='input_text' &&
          text.trim()==='补查原交接状态，按原范围核验并认领。SHA-256 '+inspection.sha) {
        frame.serverPrompt={...inspection.prompt,recheck:true,queued:inspection.queued}
        frame.first=false
        return
      }
      if (frame.first && frame.lead && !frame.delegated && text.startsWith('MattSkillsDeck 官方接续 ')) {
        const [label,source,turn]=text.split('\n')[0].split(' ').slice(1)
        if (uuid.test(source) && uuid.test(turn) && source!==frame.id)
          frame.serverPrompt={source,turn,hash:digest(text),queued:frame.task}
      }
      if (frame.expectSkill) {
        const expected=frame.expectSkill
        frame.expectSkill=false
        if (p.content.length===1 && p.content[0].type==='input_text' && exactSkillAttachment(text,frame.dir,expected)) return
      }
      // A brief Q&A suspends the same explicitly authorized ticket. No
      // background event or answer can restart it. Discard on ambiguity.
      const directMessage=frame.lead && frame.composer && !frame.delegated &&
        p.content.length===1 && p.content[0].type==='input_text'
      const line=text.trim()
      const updates=frame.ordinary && !frame.first ? ordinaryUpdates(line) : undefined
      if (updates && (!updates.length || !updates.every(permitsContinuation))) {
        frame.ordinary=false
        frame.intent='stop'
      }
      if (!frame.first && frame.release) frame.release=directMessage && releaseUpdate(frame.release,line)
      if (!frame.first && (frame.manual || frame.directGrant) && !frame.intent &&
          p.content.length===1 && p.content[0].type==='input_text') {
        const question=/^(?:达到|已达到)上下文预警[，,]为什么没有(?:自动)?交接(?:到)?新会话[?？]?$/.test(line)
        const repair=frame.pressureQuestion && /^(?:请)?修复(?:这个|此)断点[。！!]?$/.test(line)
        frame.pressureQuestion=question
        if (question || repair) frame.latestUpdate=line
        if (question || repair || /^(?:hi|hello|在吗|还在吗|进度如何)\s*[?？!！]*$/i.test(line)) return
      }
      if(!text.startsWith('<skill>') && !frame.serverPrompt) {
        if(frame.first) frame.sourceRequest=line.slice(0,3000)
        else if (updates) frame.latestUpdate=[frame.latestUpdate,...updates].filter(Boolean).join('\n').slice(-3000)
        else frame.latestUpdate=line.slice(0,1500)
      }
      if (frame.priorRelay) {
        const prior=frame.priorRelay
        // Replay retains only identity across ordinary conversation. A
        // stop, delegation, replacement task or change of scope is a fence.
        const fence=!directMessage || changedIntent(line) || relayBoundary(line)
        if (frame.first && !fence && resumeRequest(line) && !frame.retired) {
          Object.assign(frame,prior)
          frame.resumeClaim=true
          frame.first=false
          return
        }
        frame.heldRelay=fence ? undefined : prior
        if (fence && frame.resumeClaim && !frame.first) {
          frame.intent=changedIntent(line) || 'stop'
          frame.transfer=undefined
          frame.resumeClaim=false
        }
        // Explicit ticket renewal below validates against the live map.
        if (fence && !(frame.first && directMessage && requestedRelayTicket(line))) frame.priorRelay=undefined
      }
      const pending=frame.discussion
      if (pending) {
        frame.discussion=undefined
        const elapsed=Date.parse(row.timestamp)-pending.at
        if (directMessage && elapsed>=0 && elapsed<=15*60000 && pending.left>0) {
          if (/^(?:开始|继续执行|恢复执行)(?:吧)?[。！!]?$/.test(line)) {
            Object.assign(frame,pending.relay)
            frame.intent=undefined
            frame.first=false
            return
          }
          const question=/^(?:你能|是否|为什么|如何|怎么|因为我|我想了解|我还不知道)/.test(line) &&
            /[？?]$|策略$/.test(line) && !/不要|停止|暂|取消|授权|交接|禁止|别|另|项目|改|换|只|仅|撤|范围|开始|执行|继续|[a-z#\n]/i.test(line)
          if (question || /^(?:很好|好的|明白了|那么[，,]不要让我失望)[。！!]?$/.test(line))
            frame.discussion={...pending,left:pending.left-1}
        }
      }
      // Bind presentation-only follow-ups to the same explicit grant. A
      // different scope, stop or permission change requires fresh authority.
      const styleOnly = text.length<=240 && /提示词|技能说明|技能描述/.test(text) &&
        /缩短|简短|精简|太长|短小|太多/.test(text) &&
        !/停|取消|暂停|别|禁止|不再|不要|无需|拒绝|中止|终止|撤|授权|权限|交互|范围|改成|只做|仅做|先|[a-z]/i.test(text)
      const displayOnly = !frame.first && frame.grant && p.content.length===1 &&
        p.content[0].type==='input_text' &&
        (/^继续(?:吧|做|执行)?[。！]?$/.test(text.trim()) || styleOnly || (/^(?:请|帮我|把|我想|实际|当前|真实|测试|上下文|交接|原文|数据|结果|进度|记录|报告|日志|样本|和|的|也|一起|都|给我|显示|看|展示|一下|要|[ ，。、]){1,36}$/.test(text.trim()) &&
        /显示|展示|看/.test(text)))
      const resumeDiagnostic = frame.first && frame.lead && frame.composer &&
        frame.previousDiagnostic && p.content.length===1 && p.content[0].type==='input_text' &&
        /^继续(?:做|执行)?(?:，把没完成的任务完成掉)?[。！]?$/.test(text.trim())
      if(frame.first) frame.diagnosticOnly=!!resumeDiagnostic || /真实交接/.test(text) &&
        /连续(?:跑满|完成|执行)?\s*(?:[1-9]\d*|[一二三四五六七八九十]+)\s*次/.test(text) &&
        /token/i.test(text) && !/暂停|停止|别|取消|不要|不许|无需|暂缓|交互|不授权|不允许|不可|不能|[?？]/.test(text)
      frame.grant=resumeDiagnostic ? digest(frame.previousDiagnostic+'\n'+text.trim()) :
        displayOnly ? digest(frame.grant+'\n'+text.trim()) :
        frame.first && frame.lead && frame.composer && p.content.length===1 &&
        p.content[0].type==='input_text' && text.length<=2000 &&
        (frame.diagnosticOnly || /完全自主(?:静默)?执行/.test(text)) && /真实交接|自动交接|自动创建(?:新)?会话/.test(text) &&
        !/(?:不|勿|别|无须|无需|严禁|未授权|暂缓)[^，。！？\n]{0,24}(?:自主|交接|会话|执行)|禁止|暂停|取消|拒绝|[?？]/.test(text)
        ?digest(text.trim()):undefined
      if (frame.first) {
        if (frame.lead && frame.retry && /^(?:继续|continue)[。.!！]?$/i.test(text.trim())) Object.assign(frame,frame.retry)
        else {
          const direct=frame.lead && frame.composer && !frame.delegated && p.content.length===1 && p.content[0].type==='input_text'
          // A plain composer instruction binds only the current turn.
          // Never infer a ticket, factory binding or a prior task from it.
          const explicitLead=direct && !frame.retired && !frame.monitoring &&
            line.length<=1000 && !changedIntent(line) &&
            !/[\r\n?？“”「」"<>]|示例|引用|翻译|复述|提示词|如果|假设|不要|禁止|不得|撤销|取消|暂停|交接|仅当|无须|无需/.test(line) &&
            /(?:^|[。！])(?:请)?(?:继续|全程|完全)自主(?:推进|执行)[，,]?直到验收(?:通过)?(?:[。！]|$)/.test(line)
          const plain=direct && !frame.retired && !frame.monitoring && !changedIntent(line)
          const requested=plain && directFactoryScope(line)
          frame.directGrant=!!(requested || explicitLead || plain && directAutonomy(line))
          const intake=direct && workflowIntake(text,frame)
          if (/^(?:\$[a-z]|完全自主，仅处理本试验。|Autonomous, this experiment only\.|完全自主，仅主代理交接本试验。|Autonomous lead only\.)/.test(text) || managed(text)) frame.intake=undefined
          if (intake) {
            frame.intake=intake
            frame.expectSkill='wayfinder'
          }
          const renewed=direct && frame.intake && renewWorkflow(text)
          const follow=direct && frame.priorRelay && requestedRelayTicket(text)
          if (requested) {
            frame.intake=undefined
            frame.auto=true
            frame.binding={...requested,directMap:true,authorizedAt:Date.parse(row.timestamp),owner:'codex-'+digest(frame.id)}
            frame.release=frame.binding
          } else if (follow) {
            Object.assign(frame,frame.priorRelay)
            frame.renewTicket=follow
          } else if (intake || renewed) {
            frame.auto=true
            frame.binding=renewed ? {...frame.intake,...renewed} : frame.intake
          } else frame.auto = frame.directGrant || (frame.lead && !frame.delegated && managed(text))
        }
        if (frame.auto && !frame.expectSkill) frame.expectSkill=/^\$([a-z][a-z0-9-]*)\r?\n/.exec(text)?.[1]
        if (frame.auto && !frame.binding) {
          frame.binding=draftBinding(text)
        }
        // Automatic continuity is independent of the user's execution mode.
        // Never downgrade a failed transfer or an invalid factory grant to
        // an unbound chat, or treat tool-injected context as a new task.
        if (frame.rootInput && !frame.auto && !frame.transfer && !frame.binding &&
            !frame.retired && !frame.monitoring && !frame.intent && !frame.serverPrompt &&
            !frame.heldRelay && !frame.manual && !frame.discussion && p.content?.some(v=>v.type==='input_text') &&
            permitsContinuation(line)) {
          frame.ordinary=true
          frame.expectSkill=/^\$([a-z][a-z0-9-]*)\b/.exec(text)?.[1]
        }
        frame.retry=undefined
      }
      else if (frame.auto || frame.transfer || frame.intent || frame.manual || frame.serverPrompt) {
        if (frame.directGrant && directMessage && otherMapPause(line.normalize('NFKC'),frame.binding?.map)) return
        const intent=changedIntent(text,frame.binding?.map) ||
          ((frame.directGrant || frame.manual || frame.serverPrompt) && ((!directMessage && !frame.manual && !frame.serverPrompt) ||
            p.content.length!==1 || p.content[0].type!=='input_text' ||
            !/^(?:继续(?:吧|做|执行)?[。！!]?|(?:当前)?进度[?？]?)$/.test(line)) && 'stop')
        if (!intent) return
        if (intent==='stop' && !frame.intent && directMessage && frame.renewTicket &&
            frame.confirmed && frame.transfer?.id && !frame.saved && !frame.monitoring &&
            !frame.dispatch && !frame.retired && /^等一下[，,](?:是否|我想问|能否)[^？?\n]{1,100}[？?。]$/.test(line) &&
            !/撤|取消|交接|授权|暂停|停止|改为|不要|别|其他|禁止|换|范围|仅|只|项目|另|#/i.test(line))
          frame.discussion={at:Date.parse(row.timestamp),left:6,relay:{transfer:frame.transfer,
            confirmed:frame.confirmed,parentTurn:frame.parentTurn,renewTicket:frame.renewTicket}}
        if (frame.intent!=='stop') frame.intent=intent
        frame.auto = false
        frame.transfer = undefined
      }
      frame.first = false
    }
  }
  if (row.type === 'compacted' || (row.type === 'event_msg' && p.type === 'context_compacted')) frame.sample = undefined
  if (row.type === 'turn_context' && (!p.turn_id || p.turn_id === frame.turn)) {
    if (frame.model !== p.model) frame.sample = undefined
    frame.model = p.model
    if (p.sandbox_policy) frame.policy={
      mode:p.sandbox_policy.type,
      roots:p.sandbox_policy.writable_roots??[],
      excludeTmpdir:p.sandbox_policy.exclude_tmpdir_env_var===true,
      excludeSlashTmp:p.sandbox_policy.exclude_slash_tmp===true,
      offline:p.sandbox_policy.network_access!==true,
      approval:p.approval_policy,
      reviewer:p.approvals_reviewer
    }
  }
  if (row.type === 'event_msg' && p.type === 'token_count') {
    const info = p.info
    const sample = {model:frame.model,sequence:frame.seq,used:info?.last_token_usage?.total_tokens,
      window:info?.model_context_window,at:Date.parse(row.timestamp)}
    if (!frame.active || (p.turn_id && p.turn_id !== frame.turn)) return
    frame.sample = sample
    // Replay all token events in this turn, even if compaction already
    // lowered the most recent sample before the next business operation.
    frame.state = pressureState(frame.state,{key:frame.key,autonomous:!frame.intent &&
      !!(frame.auto || frame.ordinary || frame.transfer || frame.manual || frame.acceptedServer),limits:frame.limits,
      ...sample,valid:sample.at >= Date.parse(frame.started) && sample.at <= frame.now+5000 &&
        (!info?.model || info.model===frame.model) && (!p.model || p.model===frame.model)})
  }
}

// Retain bounded user instructions for a verified receiver. Never cache tool output or reasoning.
async function sampleFile(file, id, root, env, now, dir=home()) {
  const meta = await stat(file)
  if (!meta.isFile()) throw Error('Not a transcript')
  const old = cache.get(file)
  const limits = pressureLimits(env,old?.limits)
  const frame = old && old.id===id && same(old.root,root) && old.ino===meta.ino && old.offset<=meta.size &&
    (old.size!==meta.size || old.mtime===meta.mtimeMs) ? {...old,limits,now} :
    {id,root,seq:0,offset:0,ino:meta.ino,limits,now,dir}
  if (meta.size>frame.offset) {
    const f = await open(file,'r')
    try {
      const stream = f.createReadStream({start:frame.offset,end:meta.size-1,autoClose:false})
      let tail = Buffer.alloc(0)
      for await (const buf of stream) {
        const chunk = tail.length ? Buffer.concat([tail,buf]) : buf
        let start=0, end
        while ((end=chunk.indexOf(10,start))!==-1) {
          const line=chunk.subarray(start,end)
          frame.offset+=line.length+1
          frame.seq++
          start=end+1
          if (!line.length || frame.seq <= frame.history) continue
          const header=line.toString('utf8',0,260)
          if (/^\s*\{/.test(header) && (/"(session_meta|turn_context|task_started|task_complete|turn_aborted|token_count|compacted|context_compacted)"/.test(header) ||
            /"role":\s*"user"/.test(header) || (/"role":\s*"assistant"/.test(header) && (line.includes('"final_answer"') || line.includes('"commentary"'))) ||
            (frame.first && /"name":\s*"create_thread"/.test(header)) ||
            (/"item_(started|completed)"/.test(header) && /"(CommandExecution|McpToolCall|FileChange|create_thread|deck_handoff_save|deck_handoff_claim|deck_context_pressure)"|pressure-tools\.mjs/.test(line.toString('utf8',0,1024))))) {
            consume(frame, JSON.parse(line.toString('utf8')))
          }
        }
        tail=chunk.subarray(start)
        if (tail.length>32*1024*1024) throw Error('Oversize transcript row')
      }
    } finally {await f.close()}
  }
  frame.size=meta.size
  frame.mtime=meta.mtimeMs
  if (cache.size>=16) cache.delete(cache.keys().next().value)
  cache.set(file,frame)
  return frame
}

export async function delegatedGoalMatches(root,id,turn,goal){
  const frame=await sampleFile(await indexedFile(id,root,home()),id,root,process.env,Date.now())
  return frame.lead && frame.active && frame.turn===turn && frame.grant===goalDigest(goal)
}

export async function codexPressure(root,id,options={}) {
  const identity=JSON.stringify([typeof root === 'string' ? path.toNamespacedPath(root) : root,id])
  return ordered(identity,() => samplePressure(root,id,identity,options))
}

async function samplePressure(root,id,identity,options) {
  const now=options.now ?? Date.now()
  const env=options.env || process.env
  const dir=options.home ?? home()
  let frame, autonomous=false, relayEligible=false, unavailable=false, recovered
  for(let attempt=0; ;attempt++) try {
    if (!uuid.test(id) || !path.isAbsolute(root)) throw Error('Unknown identity')
    frame=await sampleFile(await indexedFile(id,root,dir),id,root,env,now,dir)
    if (frame.serverPrompt && !frame.intent) {
      const {source,turn,hash}=frame.serverPrompt
      // Live delivery files are observations, never cached transcript facts.
      frame={...frame,transfer:undefined}
      const proof=await serverReceipt(dir,source,turn)
      if (proof?.target===frame.id && proof.prompt===hash && same(proof.root,root) &&
          (!frame.acceptedServer || frame.acceptedServer===proof.sha) &&
          proof.file===checkpointName(turn) && uuid.test(proof.turn)) {
        const queued=JSON.parse(await readRecord(path.join(dir,'deck-relay-v1',source+'-'+turn+'.queued'),16384))
        if (queued.target===id && queued.turn===frame.serverPrompt.queued) {
          frame.parentTurn=proof.turn
          frame.transfer={source,id:proof.file.slice(0,-3),hashes:[proof.sha],server:true}
        }
      }
    }
    // Live ownership is a sample, not a transcript event. An early probe
    // before the queue exists must not erase the composer's grant.
    let authorized=frame.auto
    if (frame.active && frame.manual && !frame.intent) {
      frame={...frame,binding:await manualScope(frame,dir)}
      authorized=!!frame.binding
    }
    if (frame.active && authorized && frame.binding?.directMap) {
      const {readFactory}=options.adapter ?? await import('./store.mjs')
      authorized=ownsRequestedMap(await readFactory(root),frame.binding)
    }
    const verified=!!(frame.active && (authorized || (frame.transfer && await claimed(frame,dir,options.adapter))))
    if (attempt && verified && frame.transfer) {
      const identity=JSON.stringify([frame.turn,frame.task,frame.transfer,frame.binding,frame.acceptance])
      if (!recovered) {
        recovered=identity
        if (attempt<3) continue
        unavailable=true
        break
      }
      if (identity!==recovered) break
    }
    autonomous=verified && !frame.ordinary
    relayEligible=!!(frame.active && !frame.finalAnswer && !frame.intent &&
      (verified || frame.ordinary && !frame.transfer && !frame.serverPrompt && !frame.binding))
    break
  } catch (error) {
    if (!recovered && transientRead(error) && attempt<2) {
      await new Promise(resolve=>setTimeout(resolve,50*(attempt+1)))
      continue
    }
    if (options.strict) throw error
    unavailable=transientRead(error)
    break
  }
  const lock=latches.get(identity)
  const limits=frame?.limits ?? pressureLimits(env,lock?.limits)
  const key=frame?.key ?? lock?.key ?? 'unknown'
  const s=frame?.sample
  const valid=!!(frame?.active && s && s.model===frame.model && s.at>=Date.parse(frame.started) &&
    frame.state?.percent!=null && now-s.at>=-5000 && now-s.at<=120_000)
  // A previously observed lock survives any missing, stale or low sample.
  // On a cold read do not manufacture a lock from an expired reading alone.
  const prev=lock?.key===key ? lock : relayEligible && valid ? frame.state : undefined
  const state=pressureState(prev,{key,limits,...s,valid,predicted:options.predicted,autonomous:relayEligible})
  const serverSent=frame?.task && await serverReceipt(dir,id,frame.task)
  const monitoring=!!(serverSent || frame?.retired || (frame?.monitoring && (autonomous || frame.dispatch)))
  if(monitoring) {state.locked=true;state.phase='handoff'}
  if (state.locked) latches.set(identity,state)
  else if (frame?.turn) latches.delete(identity)
  return {[unverifiedRelay]:!!(frame?.transfer?.id || frame?.heldRelay || frame?.manual || frame?.serverPrompt) && !relayEligible,[savedKey]:frame?.saved,[scopeKey]:frame?.binding,host:'codex',source:'token_count',guard:true,phase:state.phase,locked:state.locked,
    [incomingKey]:relayEligible && frame?.transfer?.server && frame.transfer.hashes[0],
    limits,percent:state.percent,used:valid?s.used:null,window:valid?s.window:null,sequence:state.sequence,
    ...(frame?.intent && {intent:frame.intent}),...(frame?.resumed && {resumed:true}),
    [relayPolicy]:frame?.policy,autonomous,relayEligible,estimated:false,turn:frame?.turn,task:frame?.task,monitoring,
    ...(autonomous && !monitoring && frame.coordination && {coordination:frame.coordination.action,guidance:coordinationNotice(frame.coordination)}),
    ...(autonomous && frame.acceptance && {acceptance:frame.acceptance}),
    ...(relayEligible ? {origin:frame.transfer?.origin ?? id} : {}),
    ...(unavailable && {authorization:'unavailable'}),
    notice:unavailable ? '认领后异常先停写，只读复查最多3次。同源同范围连续两次授权为真且无冲突，自动续做未完成项，勿重派。撤权、暂停或仍存疑即停。' : monitoring ? (options.language==='en' ? 'Dispatch observed. Monitor the original transfer only. Never resend.' :
      '已检测到派发。只核对原投递，不重发、不并写。') : pressureNotice(state,options.language) ||
      (autonomous && frame.resumeClaim && frame.coordination ? coordinationNotice(frame.coordination) : '')}
}

async function serverReceipt(dir,source,task) {
  if (!uuid.test(source) || !uuid.test(task)) return
  const file=path.join(dir,'deck-relay-v1',source+'-'+task+'.sent')
  try {
    const record=JSON.parse(await readRecord(file,16384))
    if (record.source===source && uuid.test(record.target) && record.task===task) return record
    throw Error('Invalid server receipt')
  } catch(e){if(e.code!=='ENOENT')throw e}
}

// A queued turn or a claim file alone is not evidence of a takeover. The
// receiver must have recorded the native tool's accepted result for this
// delivery, and the same receipt and scope must still verify.
export async function serverAcceptance(root,source,task,options={}) {
  const dir=options.home??home()
  const proof=await serverReceipt(dir,source,task)
  if (!proof || !same(proof.root,root) || proof.file!==checkpointName(task) ||
      !uuid.test(proof.turn) || !/^[a-f0-9]{64}$/.test(proof.sha)) return
  try {
    const queued=JSON.parse(await readRecord(path.join(dir,'deck-relay-v1',source+'-'+task+'.queued'),16384))
    const id=proof.target
    if (queued.target!==id || !uuid.test(queued.turn)) return
    const target=await sampleFile(await indexedFile(id,root,dir),id,root,options.env??process.env,options.now??Date.now(),dir)
    if (!target.acceptedServer) return target.active ? 'pending' : 'unconfirmed'
    const prompt=target.serverPrompt
    if (!target.lead || target.intent || prompt?.source!==source || prompt.turn!==task ||
        prompt.hash!==proof.prompt || prompt.queued!==queued.turn || target.acceptedServer!==proof.sha) return 'unconfirmed'
    const probe={...target,parentTurn:proof.turn,transfer:{source,id:proof.file.slice(0,-3),hashes:[proof.sha],server:true}}
    return await claimed(probe,dir,options.adapter) ? 'accepted' : 'unconfirmed'
  } catch { return 'pending' }
}

// Only a locally recorded, active app-server recipient can inspect or claim.
// No paths or source/session identities are accepted from the model.
export async function serverClaim(root,id,args,options={}) {
  const {sha256,verified,next}=args
  if (!uuid.test(id) || !/^[0-9a-f]{64}$/.test(sha256) ||
      Object.keys(args).some(k=>!['sha256','verified','next'].includes(k))) throw Error('Invalid claim')
  const inspect=verified===undefined && next===undefined
  if (!inspect && ![verified,next].every(s=>typeof s==='string' && Buffer.byteLength(s)<=receiptBytes &&
      /[\p{L}\p{N}].+[\p{L}\p{N}]/u.test(s))) throw Error('Describe verification and next step')
  const dir=options.home??home(),now=options.now??Date.now()
  const load=async key=>sampleFile(await indexedFile(key,root,dir),key,root,options.env??process.env,now,dir)
  const frame=await load(id)
  const {source,turn,hash}=frame.serverPrompt??{}
  const proof=await serverReceipt(dir,source,turn)
  if (!frame.active || !frame.lead || frame.intent || frame.monitoring || frame.retired ||
      !proof || proof.target!==id || proof.prompt!==hash || proof.sha!==sha256 ||
      !same(proof.root,root) || proof.file!==checkpointName(turn) || !uuid.test(proof.turn))
    throw Error('No matching active recipient')
  const queued=JSON.parse(await readRecord(path.join(dir,'deck-relay-v1',source+'-'+turn+'.queued'),16384))
  const original=frame.serverPrompt.queued ?? (frame.resumed ? frame.task : frame.turn)
  if (queued.target!==id || queued.turn!==original) throw Error('Delivery not confirmed for this turn')
  const stem=proof.file.slice(0,-3)
  const receipt={id:stem,sessionId:id,verified:verified??'inspect only',next:next??'verify scope'}
  const file=path.join(root,'.scratch','handoff',proof.file)
  const body=await readRecord(file,128*1024)
  const parent=await load(source)
  const probe={...frame,parentTurn:proof.turn,transfer:{source,id:stem,hashes:[sha256],server:true}}
  if(digest(body)!==sha256 || !await claimed(probe,dir,options.adapter,receipt)) throw Error('Stale delivery or scope')
  if (await lstat(file+'.claim').then(()=>true,e=>{if(e.code!=='ENOENT')throw e;return false}))
    throw Error('Already claimed or cancelled. Do not resend.')
  if (!inspect && probe.handoff?.unresolvedRegistrations?.length) throw Error('Pending factory registration')
  if (!inspect && parent.inFlight?.size) throw Error('Source operation still in flight. Check again.')
  if (!inspect && frame.inspection!==sha256) throw Error('Missing matching native inspection')
  if(inspect) return {status:'verified',source,target:id,turn,sha256,root,file:proof.file,
    sourceState:{sourceWrites:'locked',reason:'context_limit',active:parent.active,inFlight:parent.inFlight?.size??0,
      nextAction:parent.inFlight?.size ? 'wait-and-recheck' : 'verify-scope',
      instruction:(parent.inFlight?.size ? '来源仍有在途操作，暂不可认领。核实归属后只读等待，再用相同 sha256 复查。' : '')+
        '来源会话因上下文阈值锁定。系统拦截仅限来源，和用户暂停分开判断。无需等待来源会话结束。按 seq 排序，earlierReport 是较早的进度汇报，后续操作以 recentActivity 为准。工具完成不等于业务验收通过。确认身份、授权与任务未完成，且无暂停或未决写入后立即认领。进度细节待查可作为下一步，认领后只读核对。勿重派。'+continuationGuidance},
    recentActivity:parent.recentActivity??[],
    ...(parent.progress && (parent.recentActivity?.at(-1)?.seq>parent.progress.seq
      ? {earlierReport:parent.progress} : {progress:parent.progress.text})),
    ...(probe.handoff && {handoff:{...probe.handoff,sourceWrites:'locked',sourceTurn:proof.turn,
      instruction:'已复核来源交接锁、实时地图、暂停与在途执行。以本次核验为准，旧快照只作线索。仅在无冲突时独占认领，按协调范围复验，不代签。'}}),
    sourceRequest:probe.originalRequest ?? parent.sourceRequest,latestUpdate:probe.originalUpdates,
    snapshot:body.toString().split('\n').slice(6).join('\n')}
  const serialized=JSON.stringify(receipt)
  if(Buffer.byteLength(serialized)>receiptBytes) throw Error('Claim receipt too large')
  const h=await open(file+'.claim','wx',0o600)
  try{await h.writeFile(serialized);await h.sync()}finally{await h.close()}
  const current=await codexPressure(root,id,options)
  if(!current.relayEligible || current.monitoring || current.turn!==frame.turn) throw Error('Claim uncertain, do not resend')
  return {status:'accepted',source,target:id,sha256,autonomous:current.autonomous,
    ...(!current.autonomous && {relayEligible:true})}
}

export async function preflightHandoff(root,id,sha256,options={}) {
  return verifySnapshot(root,id,sha256,options,false)
}
export async function verifyServerSnapshot(root,id,sha256,options={}) {
  return verifySnapshot(root,id,sha256,options,true)
}
async function verifySnapshot(root,id,sha256,options,server) {
  const state=await codexPressure(root,id,options)
  // Incoming and outgoing hashes have different meanings. A live recipient
  // may inspect its accepted claim, never certify another dispatch.
  if (!server && state[incomingKey] && state[incomingKey]===sha256 &&
      state.relayEligible && !state.intent && !state.monitoring) {
    return {...state,role:'recipient',sha256}
  }
  if (options.expectedTask && (state.task!==options.expectedTask || state.turn!==options.expectedTurn)) throw Error('Source changed')
  if ((server ? !state.locked || state[savedKey] : !state.autonomous || state[savedKey]?.sha!==sha256) || !state.relayEligible || state.monitoring || !state.task || !/^[a-f0-9]{64}$/.test(sha256)) throw Error('交接授权已变化。')
  const file=path.join(root,'.scratch','handoff',checkpointName(state.task))
  const doc=await readRecord(file,128*1024)
  if (digest(doc)!==sha256) throw Error('交接文件不匹配。')
  const lines=doc.toString().split('\n',6)
  if (lines[1]!=='Codex Desktop · '+root || lines[2]!=='source='+id || lines[3]!=='turn='+state.task ||
      lines[4]!=='origin='+state.origin || !lines[5].startsWith('binding=')) throw Error('交接来源变化。')
  const binding=JSON.parse(lines[5].slice(8))
  if (!!binding!==!!state[scopeKey]) throw Error('交接目标不匹配。')
  if (binding) {
    const scope=state[scopeKey]
    const expected=await liveHandoff(root,scope,options.adapter,!!scope.runId,id,
      {forced:!!(state.locked && !state.monitoring)})
    if (JSON.stringify(expected)!==JSON.stringify(binding)) throw Error('交接范围已变化。')
  }
  const live=await codexPressure(root,id,options)
  if (!live.relayEligible || live.autonomous!==state.autonomous || live.monitoring || live.turn!==state.turn || live.origin!==state.origin ||
      digest(await readRecord(file,128*1024))!==sha256 ||
      await lstat(file+'.claim').then(()=>true,e=>{if(e.code!=='ENOENT')throw e;return false}))
    throw Error('停止交接，请核对原投递。')
  return {verified:true,file:path.basename(file),sha256}
}

export async function requireBusiness(root,id,options) {
  const state=await codexPressure(root,id,options)
  if (state[unverifiedRelay]) throw Error('尚未核实交接或原会话已发生变化，请先复核。')
  if (state.coordination==='observe') throw Error(state.guidance)
  if (state.intent==='stop') throw Error('用户已暂停当前任务。')
  if (state.locked || (state.autonomous && state.phase === 'unknown')) {
    throw Error(state.notice+' deck_context_pressure / deck_handoff_save')
  }
  return state
}

// No dispatch, no user path, no overwrite. Replayed or concurrent calls read
// the very same immutable document. A conflicting payload never replaces it.
export async function saveCodexHandoff(root,id,summary,options={}) {
  if (typeof summary!=='string'||summary.trim().length<16||Buffer.byteLength(summary)>60000 ||
    summary.includes('\0')) throw Error('Supply a concise task summary with scope, evidence and next step.')
  const state=await codexPressure(root,id,options)
  if (options.expectedTask && (state.task!==options.expectedTask || state.turn!==options.expectedTurn)) throw Error('Source changed')
  const automatic=options.expectedTask===state.task && options.expectedTurn===state.turn && !!options.onPrepared
  if (!state.relayEligible || (!state.autonomous && (!automatic || options.early)) ||
      (!state.locked && options.early!==true) || !state.turn || state.monitoring) throw Error('No active autonomous handoff')
  if (/\$wayfinder\b|以下初始用户原文|请自主推进主线地图|^# \d{8}-\d{6}-\d{3}-|^Codex Desktop · |^SHA-256 [a-f0-9]{64}|^origin=|^<codex_delegation>/imu.test(summary))
    throw Error('Rewrite current snapshot without prior checkpoints, prompts or dispatch envelopes.')
  return ordered('save:'+id+':'+state.task,()=>saveRecord(root,id,summary,options,state))
}

function checkpointName(task) {
  const stamp=new Date(parseInt(task.replaceAll('-','').slice(0,12),16))
    .toISOString().replace(/[-:]/g,'').replace('T','-').replace('.','-').slice(0,19)
  return stamp+'-codex-'+task+'.md'
}

async function saveRecord(root,id,summary,options,state) {
  const name=checkpointName(state.task)
  const stem=name.slice(0,-3)
  const scope=state[scopeKey]
  const binding=await liveHandoff(root,scope,options.adapter,!!scope?.runId,id,
    {forced:!!(state.locked && !state.monitoring && !options.early)})
  const doc=['# '+stem,'Codex Desktop · '+root,'source='+id,'turn='+state.task,'origin='+state.origin,'binding='+JSON.stringify(binding??null),summary.trim(),''].join('\n')
  let dir=await realpath(root)
  if (!same(dir,root)) throw Error('Invalid project path')
  for (const part of ['.scratch','handoff']) {
    dir=path.join(dir,part)
    await mkdir(dir).catch(e=>{if(e.code!=='EEXIST')throw e})
    if (!(await lstat(dir)).isDirectory()||!same(dir,await realpath(dir))) throw Error('Invalid handoff directory')
  }
  const file=path.join(dir,name)
  const check=async()=>{
    if (binding) await liveHandoff(root,binding,options.adapter)
    const live=await codexPressure(root,id,options)
    if (!live.relayEligible || live.autonomous!==state.autonomous || (!live.locked && options.early!==true) || live.monitoring || live.turn!==state.turn || live.origin!==state.origin) throw Error('Handoff authorization changed')
    const already=await lstat(file+'.claim').then(()=>true,e=>{if(e.code!=='ENOENT')throw e;return false})
    if (already) throw Error('Already claimed or cancelled. Reconcile existing transfer.')
  }
  await check()
  let created=false
  try {
    const writer=await open(file,'wx',0o600)
    try {await writer.writeFile(doc);await writer.sync();created=true} finally {await writer.close()}
  } catch(e){if(e.code!=='EEXIST')throw e}
  const actual=await readRecord(file,Buffer.byteLength(doc))
  if (digest(actual)!==digest(doc)) throw Error('Handoff differs. Do not dispatch.')
  if (created && options.onPrepared) await options.onPrepared(digest(actual))
  await check()
  const chars=Array.from(summary.trim()).length
  return {file:name,id:stem,sha256:digest(actual),created,chars,overBudget:chars>2000,
    ...(created ? {prompt:codexContinuation(id,name,digest(actual),options.language)} : {}),
    notice:created?'核实原授权、暂停和在途操作后只投递一次。':'已存在。先核对原投递，不得重发。'}
}
