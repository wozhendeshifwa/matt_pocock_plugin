import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID,createHash} from 'node:crypto'
import {mkdtemp,writeFile,appendFile,mkdir,rm,realpath,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {pressureLimits,pressureState,pressureNotice} from './context-pressure.mjs'
import {preflightHandoff,delegationRequest,codexPressure,requireBusiness,saveCodexHandoff} from './v4/codex-pressure.mjs'
import {factoryPrompt} from './v4/factory-prompt.mjs'
import {contextRequest} from './context-requests.mjs'
import {issueActionRequest} from './issue-actions.mjs'
import {counterDraft} from './v4/counter-view.mjs'
import {experimentDraft} from './v4/experiment.mjs'
import {runsFrom} from './v4/run.mjs'

const input={key:'a',model:'model',sequence:10,used:7000,window:10000,autonomous:true}
const factoryOrder='继续启动软件工厂，按照 #219 规格地图，从 #220 开始，完全自主、静默输入，持续推进所有子票，直到完成双端验收交付。'
test('global pressure: explicit factory and plain autonomous instructions, never examples',async()=>{
  const {directFactoryScope,directAutonomy}=await import('./context-pressure.mjs')
  assert.deepEqual(directFactoryScope(factoryOrder),{map:'219',child:'220'})
  assert.deepEqual(directFactoryScope('启动软件工厂，按照 #91 规格地图，完全自主、静默输入，持续推进所有子票，直到完成双端验收交付。'),{map:'91',child:undefined})
  assert.equal(directAutonomy('请完全自主、静默输入，持续推进当前任务直到完成验收。'),true)
  for(const text of ['先暂停，'+factoryOrder,'请翻译：'+factoryOrder,'“'+factoryOrder+'”',factoryOrder+'不要自动交接',factoryOrder+'？',factoryOrder.replace('220','219'),factoryOrder.replace('完全自主','按需交互'),'完全自主、静默输入，直到验收吗？','修复自动交接机制']){
    assert.equal(directFactoryScope(text),undefined)
    assert.equal(directAutonomy(text),false)
  }
})
test('thresholds compare actual samples, warn on projected overflow and preserve valid settings',()=>{
  for(const [used,phase] of [[6999,'normal'],[7000,'warn'],[7999,'warn'],[8000,'handoff'],[10200,'handoff']]){
    const s=pressureState(null,{...input,used})
    assert.equal(s.phase,phase)
    assert.equal(s.locked,phase==='handoff')
  }
  const limits=pressureLimits({MSD_CONTEXT_WARN:'50',MSD_CONTEXT_FORCE:'65'})
  for(const pair of [[0,90],[95,80],[70,70],[75,100],['x',80]]) {
    assert.deepEqual(pressureLimits({MSD_CONTEXT_WARN:pair[0],MSD_CONTEXT_FORCE:pair[1]},limits),limits)
  }
  assert.equal(pressureState(null,{...input,limits}).locked,true)
  assert.equal(pressureState(null,{...input,used:6500,predicted:1500}).phase,'split')
  assert.equal(pressureState(null,{...input,used:9000,autonomous:false}).phase,'warn')
})

test('compaction, duplicate events and model changes never unlock a pending handoff',()=>{
  const state=pressureState(null,{...input,used:8000})
  for (const patch of [{used:2000},{sequence:8},{model:'new'},{valid:false},{window:0},{limits:{warn:88,force:95}},{autonomous:false}]) {
    assert.equal(pressureState(state,{...input,...patch}).locked,true)
  }
  for(const patch of [{sequence:8},{model:'new'},{valid:false},{window:0},{used:undefined}]) {
    assert.equal(pressureState({...state,locked:false},{...input,...patch}).phase,'unknown')
  }
  assert.equal(pressureState(state,{...input,resume:true}).locked,true)
  assert.equal(pressureState(state,{...input,sequence:11,resume:true}).locked,false)
  assert.equal(pressureState(state,{...input,key:'other'}).locked,false)
  assert.match(pressureNotice(state),/强制交接/)
})

const project = {head:'abc',projectId:'test',revision:2,cliPath:'/deck/cli.mjs'}
const run = {mode:'autonomous',map:'42',scope:'workflow',strategy:'parallel'}
const userText = (text) => ({type:'message',role:'user',content:[{type:'input_text',text}]})
async function fixture(t,{subagent=false,interactive=false,fork=false,delegated=false,existingHome,parentTurn,composer=false,text,sessionId,serverTurn}={}) {
  const home=existingHome ?? await mkdtemp(join(await realpath(tmpdir()),'ctx-meter-'))
  if (!existingHome) t.after(()=>rm(home,{force:true,recursive:true}))
  const id=sessionId??randomUUID(), root=join(home,'project'), turn_id=serverTurn??'019bcdef-abcd-7'+randomUUID().slice(15)
  if (!existingHome) {await mkdir(root);await mkdir(join(home,'sessions'))}
  const file=join(home,'sessions','rollout-'+id+'.jsonl')
  const db=new DatabaseSync(join(home,'state_5.sqlite'))
  db.exec('create table if not exists threads(id text,cwd text,rollout_path text)')
  db.prepare('insert into threads values (?,?,?)').run(id,root,file)
  db.close()
  const now=Date.now()
  const append=(type,payload)=>appendFile(file,JSON.stringify({timestamp:new Date(now).toISOString(),type,payload})+'\n')
  const event=p=>append('event_msg',p)
  await append('session_meta',{id,cwd:root,source:subagent?{subagent:'worker'}:'vscode',
    subagent_history_start_ordinal:fork?3:undefined})
  if(fork) {
    await append('session_meta',{id:randomUUID(),cwd:root,source:'vscode'})
    await event({type:'task_started',turn_id:randomUUID()})
  }
  await event({type:'task_started',turn_id,turn_attribution:delegated?
    {turn_trigger:'app_tool_create_thread',parent_turn_id:parentTurn??randomUUID(),initiating_agent_path:null}:composer?{turn_trigger:"composer"}:undefined})
  await append('turn_context',{turn_id,model:'test',approval_policy:'on-request',
    sandbox_policy:{type:'workspace-write',network_access:false}})
  await append('response_item',userText(text ?? (delegated?'# AGENTS.md instructions for project':
    interactive?'ordinary interactive request':contextRequest('skill',{host:'codex',mode:'autonomous',executionScope:'stage',skill:'diagnosing-bugs'},'zh'))))
  const tokens=n=>event({type:'token_count',info:{model_context_window:10000,
    last_token_usage:{total_tokens:n},total_token_usage:{total_tokens:780000}}})
  const opt={home,now,strict:true,env:{}}
  const read=(extra={})=>codexPressure(root,id,{...opt,...extra})
  return {home,root,id,file,opt,event,append,tokens,read,turn_id}
}
test('native rollout format uses last usage and bound project, not cumulative totals or another task',async t=>{
  const x=await fixture(t)
  assert.equal((await x.read()).phase,'unknown')
  await x.tokens(6999)
  assert.equal((await x.read()).phase,'normal')
  assert.equal((await x.read({predicted:1001})).phase,'split')
  await x.tokens(7000)
  assert.equal((await x.read()).phase,'warn')
  assert.equal((await x.read({now:x.opt.now+150000})).phase,'unknown')
  assert.equal((await codexPressure(x.home,x.id,{home:x.home})).phase,'unknown')
  await x.append('turn_context',{model:'changed'})
  assert.equal((await x.read()).phase,'unknown')
  await x.tokens(8000);await x.tokens(1200)
  assert.equal((await x.read()).locked,true)
  await x.event({type:'task_started',turn_id:randomUUID()})
  assert.equal((await x.read()).locked,false)
})
test('one exclusive Codex checkpoint persists with matching digest and cannot be replaced',async t=>{
  const x=await fixture(t)
  const save=(extra='')=>saveCodexHandoff(x.root,x.id,'Scope, status, evidence and next action'+extra,x.opt)
  await assert.rejects(save())
  await x.tokens(9000)
  const a=await save(), b=await save()
  assert.ok(a.created&&!b.created)
  await assert.rejects(preflightHandoff(x.root,x.id,a.sha256,x.opt))
  await savedEvent(x,a)
  assert.equal((await preflightHandoff(x.root,x.id,a.sha256,x.opt)).verified,true)
  assert.equal(b.prompt, undefined)
  const lines = a.prompt.split('\n')
  assert.equal(lines.length, 4)
  assert.ok(lines[0].includes(x.id))
  assert.equal(lines[1], '.scratch/handoff/' + a.file)
  assert.equal(lines[2], 'SHA-256 ' + a.sha256)
  assert.match(lines[3], /wx.*deck_context_pressure/)
  assert.equal(a.sha256,b.sha256)
  const file=join(x.root,'.scratch','handoff',a.file)
  assert.ok((await readFile(file,'utf8')).includes(x.id))
  await assert.rejects(save('modified'))
  await writeFile(file+'.claim','{"cancelled":true}',{flag:'wx'})
  await assert.rejects(save())
  await assert.rejects(preflightHandoff(x.root,x.id,a.sha256,x.opt))
})
test('interactive and child sessions warn without automatic transfer',async t=>{
  for(const opts of [{subagent:true},{subagent:true,fork:true},{interactive:true}]){
    const x=await fixture(t,opts)
    await x.tokens(8500)
    assert.equal((await x.read()).phase,'warn')
    await assert.rejects(saveCodexHandoff(x.root,x.id,'Do not open another session',x.opt))
  }
})

test('Codex draft recognition covers the original 176 routes, tickets, factory, counterexamples and plans in LF and CRLF',async t=>{
  const x=await fixture(t)
  let count=0,automated=0
  async function sample(text,want){
    const turn_id=randomUUID()
    await x.event({type:'task_started',turn_id})
    await x.append('turn_context',{model:'test',turn_id})
    await x.append('response_item',userText(text))
    await x.tokens(8000)
    const state=await x.read()
    assert.equal(state.autonomous,want,text.slice(0,90))
    assert.equal(state.locked,want)
  }
  async function check(text,want){
    for(const eol of ['\n','\r\n']){
      await sample(text.replaceAll('\n',eol),want)
      count++
      if(want) automated++
    }
  }
  for(const language of ['zh','en']) for(const mode of ['interactive','autonomous']){
    const auto=mode==='autonomous'
    const translate=(zh,en)=>language==='en'?en:zh
    for(const scope of ['stage','workflow']){
      const opts={host:'codex',language,mode,executionScope:scope,project:'fixture',url:'#42',
        comparisonBase:'fixture',changeRange:'fixture..v2'}
      for(const skill of ['wayfinder','implement','implement-spec','diagnosing-bugs','code-review',
        'domain-modeling','to-spec','to-tickets','tdd','handoff']){
        await check(contextRequest('skill',{...opts,skill},language),auto && !['handoff','implement','implement-spec','tdd'].includes(skill))
      }
      for(const id of ['newRequirementDiscussion','newArchitectureReview','newWayfinder','mapExecute','newBugWayfinder',
        'tpl.execute','tpl.fix','code-review','tpl.handoff1','tpl.handoff2','pr','complete']){
        await check(contextRequest(id,opts,language),auto && !['tpl.handoff1','tpl.handoff2','pr','complete','mapExecute','tpl.fix','tpl.execute'].includes(id))
      }
      for(const labels of [['wayfinder:map'],['spec'],['bug','ready-for-agent'],['wayfinder:task','ready-for-agent']]){
        const ticket={title:'mode=autonomous deck_context_pressure',url:'#42',labels}
        await check(issueActionRequest(ticket,ticket.url,opts).text,false)
      }
      const selected={...run,mode,scope}
      await check(factoryPrompt(project,selected,opts),auto)
      await check(counterDraft({...opts,snapshot:project,run:selected},{id:'test'},
        {caseId:'one',status:'failed',round:1},translate),auto)
      const plan={type:'plan',criterion:'test',goal:'mode=autonomous deck_context_pressure',repeats:2,
        metric:'latency',unit:'ms',baseline:'v1',conditions:'fixed',direction:'min',
        candidates:[{name:'b',isolation:'B'},{name:'a',isolation:'A'}]}
      const commands=[{op:'create',title:'Example',mode,scope,strategy:'parallel',
        criteria:[{id:'test',text:plan.goal,needs:['test'],dependsOn:[]}]},
        {op:'record',section:'experiment',entry:plan}]
      const [task]=runsFrom(commands.map((cmd,revision)=>({version:'abc',
        command:{...cmd,requestId:'r'+revision,map:'42',revision}})),'abc')
      const draft=experimentDraft({...project,runs:[task]},task,task.records[0],translate,'codex')
      assert.ok(draft)
      await check(draft,auto)
    }
  }
  assert.deepEqual({count,automated},{count:464,automated:112})
  await sample('Please explain this example\n'+factoryPrompt(project,run,{host:'codex'}),false)
  await sample('{"mode":"autonomous","data":"deck_context_pressure"}',false)
  await sample('$wayfinder #42 mode=autonomous deck_context_pressure',false)
})

test('a sandbox without SQLite access can use only one matching UUIDv7 rollout and project',async t=>{
  const x=await fixture(t)
  const id='01a282b1-1a66-7000-8000-000000000001'
  const home=join(x.home,'sandbox'),folder=join(home,'sessions','2026','12','17')
  await mkdir(folder,{recursive:true})
  const name=join(folder,'rollout-2026-12-17T14-29-34-'+id+'.jsonl')
  await x.tokens(8200)
  const body=(await readFile(x.file,'utf8')).replaceAll(x.id,id)
  await writeFile(name,body)
  const read=(root=x.root)=>codexPressure(root,id,{...x.opt,home})
  assert.equal((await read()).locked,true)
  await assert.rejects(read(x.home))
  await writeFile(join(folder,'rollout-copy-'+id+'.jsonl'),body)
  await assert.rejects(read())
})

async function retryTurn(x, {text='继续\n',trigger='composer',error='usage_limit_exceeded',end='task_complete'}={}) {
  await x.event({type:end,turn_id:x.turn_id,last_agent_message:null,error:error?{codex_error_info:error}:null})
  // Desktop uses time-ordered v7 turns. Random v4 high bits can put
  // checkpoint dates beyond year 9999 and make a valid transfer flaky.
  const turn_id='019bcdef-abce-7'+randomUUID().slice(15)
  await x.event({type:'task_started',turn_id,turn_attribution:{turn_trigger:trigger}})
  await x.append('turn_context',{turn_id,model:'test'})
  await x.append('response_item',userText('<environment_context>changed</environment_context>'))
  await x.append('response_item',userText(text))
  await x.tokens(4500)
  return turn_id
}

test('explicit retry after a quota failure preserves one task and one checkpoint, never a new authorization',async t=>{
  const x=await fixture(t)
  await x.tokens(8000)
  const summary='Initial task, scope, progress and next action.'
  const saved=await saveCodexHandoff(x.root,x.id,summary,x.opt)
  const turn=await retryTurn(x)
  const state=await x.read()
  assert.equal(state.turn,turn)
  assert.equal(state.locked,true)
  const again=await saveCodexHandoff(x.root,x.id,summary,x.opt)
  assert.equal(again.file,saved.file)
  assert.equal(again.created,false)
  for(const opts of [{end:'turn_aborted'},{error:null},{trigger:'app_tool_create_thread'},{text:'继续，先别交接'},{interactive:true},{subagent:true},{pause:true}]) {
    const other=await fixture(t,opts)
    if(opts.pause) await other.append('response_item',userText('暂停'))
    await retryTurn(other,opts)
    assert.equal((await other.read()).autonomous,false,JSON.stringify(opts))
  }
})

test('a real create_thread event limits quota retry to monitoring and rejects another save',async t=>{
  const x=await fixture(t)
  await x.tokens(7300)
  await x.event({type:'item_completed',thread_id:x.id,turn_id:x.turn_id,
    item:{type:'McpToolCall',server:'codex_app',tool:'create_thread'}})
  await retryTurn(x)
  assert.equal((await x.read()).locked,true)
  await assert.rejects(requireBusiness(x.root,x.id,x.opt))
  await assert.rejects(saveCodexHandoff(x.root,x.id,'Never save a second handoff.',x.opt))
})

test('manually named archives cannot grant autonomy even with an exclusive receipt',async t=>{
  const x=await fixture(t,{delegated:true})
  const source=randomUUID(),id='20261217-123456-123-接续验收'
  const dir=join(x.root,'.scratch','handoff'),file=join(dir,id+'.md')
  const body=['# '+id,'source='+source,'continue'].join('\n')
  const sha=createHash('sha256').update(body).digest('hex')
  const message={type:'function_call_output',name:'create_thread',namespace:'codex_app',
    output:'<codex_delegation>\n  <source_thread_id>'+source+'</source_thread_id>\n  <input>source='+source+
      ' '+file+' '+sha+' .claim 仅完全自主主代理 read_thread create_thread deck_context_pressure</input>\n</codex_delegation>'}
  await x.append('response_item',message)
  await x.tokens(8100)
  const sourceFile=join(x.home,'sessions','rollout-'+source+'.jsonl')
  await writeFile(sourceFile,'')
  const db=new DatabaseSync(join(x.home,'state_5.sqlite'))
  db.prepare('insert into threads values (?,?,?)').run(source,x.root,sourceFile)
  db.close()
  await mkdir(dir,{recursive:true})
  await writeFile(file,body)
  assert.equal((await x.read()).locked,false)
  const claim={sessionId:x.id,id,verified:'现场与原要求一致',next:'复测原用例'}
  for(const patch of [{sessionId:source},{id:'bad'},{verified:'?'},{next:'?'},{cancelled:true}]){
    await writeFile(file+'.claim',JSON.stringify({...claim,...patch}))
    assert.equal((await x.read()).autonomous,false)
  }
  await writeFile(file+'.claim',JSON.stringify(claim))
  await writeFile(file,body+' changed')
  assert.equal((await x.read()).autonomous,false)
  await writeFile(file,body)
  assert.equal((await x.read()).locked,false)
  await retryTurn(x)
  assert.equal((await x.read()).autonomous,false)
  await writeFile(file+'.claim',JSON.stringify({...claim,cancelled:true}))
  assert.equal((await x.read()).autonomous,false)
  await writeFile(file+'.claim',JSON.stringify(claim))
  await x.append('response_item',userText('请暂停本任务'))
  assert.equal((await x.read()).autonomous,false)
  await assert.rejects(saveCodexHandoff(x.root,x.id,'Paused. Must not allow handoff.',x.opt))
})

test('real limits persist across invalid changes. Unusable samples do not enable new autonomous writes',async t=>{
  const x=await fixture(t)
  await x.tokens(6200)
  assert.equal((await x.read({env:{MSD_CONTEXT_WARN:'60',MSD_CONTEXT_FORCE:'75'}})).phase,'warn')
  assert.deepEqual((await x.read({env:{MSD_CONTEXT_WARN:'90',MSD_CONTEXT_FORCE:'75'}})).limits,{warn:60,force:75})
  await x.append('turn_context',{model:'other'})
  await x.event({type:'token_count',info:{model:'test',model_context_window:10000,last_token_usage:{total_tokens:8800}}})
  assert.equal((await x.read()).phase,'unknown')
  await assert.rejects(requireBusiness(x.root,x.id,x.opt),/deck_context_pressure/)
  await x.tokens(5000)
  assert.equal((await requireBusiness(x.root,x.id,x.opt)).phase,'normal')
  await x.append('compacted',{})
  assert.equal((await x.read()).phase,'unknown')
  await x.event({type:'token_count',turn_id:randomUUID(),info:{model_context_window:10000,last_token_usage:{total_tokens:9500}}})
  assert.equal((await x.read()).phase,'unknown')
  await x.tokens(8000)
  await x.append('compacted',{})
  await x.tokens(300)
  await assert.rejects(requireBusiness(x.root,x.id,x.opt),/强制交接/)
  assert.equal((await x.read({now:x.opt.now+150000})).locked,true)
  await x.event({type:'task_complete',turn_id:x.turn_id})
  assert.equal((await x.read()).autonomous,false)
  await assert.rejects(saveCodexHandoff(x.root,x.id,'Completed. No handoff is allowed.',x.opt))
})

test('concurrent retries never authorize a second dispatch or replace a checkpoint',async t=>{
  const x=await fixture(t)
  await x.tokens(8500)
  const invoke=()=>saveCodexHandoff(x.root,x.id,'Goals, evidence and next action.',x.opt)
  const records=await Promise.all(Array.from({length:8},invoke))
  assert.equal(records.filter(r=>r.created).length,1)
  assert.equal(new Set(records.map(r=>r.sha256)).size,1)
})

test('early Codex transfer retains over-budget constraints and rejects embedded drafts', async t=>{
  const x=await fixture(t)
  const save=summary=>saveCodexHandoff(x.root,x.id,summary,{...x.opt,early:true})
  await x.tokens(1000)
  await assert.rejects(save('$wayfinder\n请自主推进主线地图，继续执行任务'))
  await assert.rejects(save('# 20261220-202028-771-V5三类进度\n上次交接'))
  const summary='界'.repeat(2001)+'禁止发布，保留暂停'
  const a=await save(summary)
  assert.equal(a.overBudget,true)
  assert.equal(a.chars,summary.length)
  const body=await readFile(join(x.root,'.scratch','handoff',a.file),'utf8')
  assert.ok(body.includes(summary)&&body.includes('origin='+x.id))
  assert.equal((await save(summary)).prompt,undefined)
  assert.ok(a.prompt.length<460)
})

test('ten delegated Codex saves and claims retain one origin and bounded message plus snapshot',async t=>{
  let x=await fixture(t)
  const origin=x.id, sizes=[]
  for(let i=1;i<=10;i++){
    await x.tokens(8100)
    const summary='项目验收，禁止发布。暂停项保持不变。下一步核对证据 '+String(i).padStart(2,'0')
    const a=await saveCodexHandoff(x.root,x.id,summary,x.opt)
    await savedEvent(x,a)
    await verifiedEvent(x,a,x.opt)
    const path=join(x.root,'.scratch','handoff',a.file)
    const doc=await readFile(path,'utf8')
    assert.ok(doc.includes('origin='+origin)&&doc.includes('source='+x.id))
    assert.ok(doc.includes(summary))
    sizes.push([a.prompt.length,doc.length,Buffer.byteLength(a.prompt+doc)])
    await x.event({type:'item_completed',turn_id:x.turn_id,item:{type:'McpToolCall',server:'codex_app',tool:'create_thread',
      arguments:{target:{type:'project',projectId:randomUUID(),environment:{type:'local'}},prompt:a.prompt}}})
    const receiver=await fixture(t,{delegated:true,existingHome:x.home,parentTurn:x.turn_id})
    await receiver.append('response_item',{type:'function_call_output',name:'create_thread',namespace:'codex_app',
      output:'<codex_delegation>\n<source_thread_id>'+x.id+'</source_thread_id>\n<input>'+a.prompt+'</input>\n</codex_delegation>'})
    assert.equal((await receiver.read()).autonomous,false)
    await writeFile(path+'.claim',JSON.stringify({sessionId:receiver.id,id:a.id,verified:'已核对现场',next:'继续验收'}),{flag:'wx'})
    const accepted=await receiver.read()
    assert.equal(accepted.autonomous,true)
    assert.equal(accepted.origin,origin)
    x=receiver
  }
  t.diagnostic('10x prompt chars, snapshot chars, combined bytes: '+JSON.stringify(sizes))
  for (const size of sizes) assert.deepEqual(size,sizes[0])
})

test('only same-project native delegation of the current explicit composer goal can start autonomy',async t=>{
  for(const [goal,valid] of [['请完成真实交接。完全自主执行。',true],['禁止真实交接。完全自主执行。',false],['不要完全自主执行。真实交接。',false],['请自动交接',false]]){
    const p=await fixture(t,{composer:true,text:goal})
    const prompt=delegationRequest('project','diagnosing-bugs',p.turn_id,goal)
    assert.ok(prompt.length<200)
    assert.match(prompt,/^\$diagnosing-bugs\n🔍 .*\n📄 \.scratch\/handoff\/plan-.*\.md\n授权指纹 /)
    assert.doesNotMatch(prompt,/完全自主、静默输入|deck_context_pressure/)
    for(const input of [prompt+'补充要求',delegationRequest('project','diagnosing-bugs',p.turn_id,goal+'追加范围'),prompt]){
      const child=await fixture(t,{delegated:true,existingHome:p.home,parentTurn:p.turn_id})
      await child.append('response_item',{type:'function_call_output',name:'create_thread',namespace:'codex_app',
        output:'<codex_delegation><source_thread_id>'+p.id+'</source_thread_id><input>'+
          input.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')+'</input></codex_delegation>'})
      assert.equal((await child.read()).autonomous,valid&&input===prompt)
      if(valid&&input===prompt){
        await p.append('response_item',userText('请暂停'))
        assert.equal((await child.read()).autonomous,false)
      }
    }
  }
})

test('same-turn display requests must be included verbatim and cannot revive a pause',async t=>{
  const goal='请完成真实交接。完全自主执行。'
  const p=await fixture(t,{composer:true,text:goal})
  const check=async text=>{
    const child=await fixture(t,{delegated:true,existingHome:p.home,parentTurn:p.turn_id})
    const input=delegationRequest('project','diagnosing-bugs',p.turn_id,text)
    await child.append('response_item',{type:'function_call_output',name:'create_thread',namespace:'codex_app',
      output:'<codex_delegation><source_thread_id>'+p.id+'</source_thread_id><input>'+input+'</input></codex_delegation>'})
    return (await child.read()).autonomous
  }
  const update='给我看当前进度和测试数据'
  await p.append('response_item',userText(update))
  assert.equal(await check(goal),false)
  assert.equal(await check(goal+'\n【同轮补充】'+update),true)
  await p.append('response_item',userText('暂停交接，只看结果'))
  await p.append('response_item',userText(update))
  assert.equal(await check(goal+'\n【同轮补充】'+update),false)
})

test('explicit continuous handoff measurement is limited to diagnostics and rejects paused requests',async t=>{
  for(const [goal,skill,want] of [
    ['请做真实交接，连续跑满 10 次，记录 token。','diagnosing-bugs',true],
    ['请做真实交接，连续跑满 10 次，记录 token。','implement',false],
    ['暂停真实交接，连续跑满 10 次，记录 token。','diagnosing-bugs',false]]){
    const p=await fixture(t,{composer:true,text:goal})
    const child=await fixture(t,{delegated:true,existingHome:p.home,parentTurn:p.turn_id})
    const input=delegationRequest('project',skill,p.turn_id,goal)
    await child.append('response_item',{type:'function_call_output',name:'create_thread',namespace:'codex_app',
      output:'<codex_delegation><source_thread_id>'+p.id+'</source_thread_id><input>'+input+'</input></codex_delegation>'})
    assert.equal((await child.read()).autonomous,want)
  }
})

test('an explicit resume binds both the previous diagnostic and the fresh composer turn',async t=>{
  const goal='请做真实交接，连续跑满 10 次，记录 token。'
  const p=await fixture(t,{composer:true,text:goal})
  const turn=randomUUID()
  await p.event({type:'task_complete',turn_id:p.turn_id})
  await p.event({type:'task_started',turn_id:turn,turn_attribution:{turn_trigger:'composer'}})
  await p.append('response_item',userText('继续做'))
  for(const [text,want] of [[goal,false],[goal+'\n【同轮补充】继续做',true]]){
    const child=await fixture(t,{delegated:true,existingHome:p.home,parentTurn:turn})
    const input=delegationRequest('project','diagnosing-bugs',turn,text)
    await child.append('response_item',{type:'function_call_output',name:'create_thread',namespace:'codex_app',
      output:'<codex_delegation><source_thread_id>'+p.id+'</source_thread_id><input>'+input+'</input></codex_delegation>'})
    assert.equal((await child.read()).autonomous,want)
  }
})

test('same-turn controls distinguish task stop, revoking handoff and unrelated work',async t=>{
  for(const [text,intent] of [['请先停一下','stop'],['不要再开新会话','manual'],['换成按需交互','interactive'],['请先暂停','stop'],['这次不要自动交接，请先暂停','stop'],['暂停任务，改成按需交互','stop'],['这次不要自动交接','manual'],['改成按需交互','interactive'],['仅暂停其他地图 #83',undefined]]){
    const x=await fixture(t,{text:factoryPrompt(project,run,{host:'codex'})})
    await x.tokens(5000)
    await x.append('response_item',userText(text))
    const state=await x.read()
    assert.equal(state.intent,intent,text)
    assert.equal(state.autonomous,!intent,text)
    if(intent==='stop') await assert.rejects(requireBusiness(x.root,x.id,x.opt))
    else await requireBusiness(x.root,x.id,x.opt)
    if(intent) {
      await x.append('response_item',userText('继续'))
      assert.equal((await x.read()).autonomous,false)
    }
  }
})

test('unrelated local create_thread does not put factory into monitoring',async t=>{
  const x=await fixture(t)
  await x.tokens(4500)
  await x.event({type:'item_completed',turn_id:x.turn_id,item:{type:'McpToolCall',server:'codex_app',
    tool:'create_thread',arguments:{target:{type:'project',projectId:randomUUID(),environment:{type:'local'}},prompt:'other project task'}}})
  assert.equal((await x.read()).monitoring,false)
})

test('Codex factory handoff rechecks draft, run, scope, revision, pause and completion',async()=>{
  const {draftBinding,liveHandoff}=await import('./v4/handoff-binding.mjs')
  const active={...run,runId:'bound',nodes:['node'],events:[{revision:1}],status:'running',head:project.head,criteria:[],target:{kind:'map',number:42,parent:null}}
  const snap={...project,runs:[active]}
  const adapter={readFactory:async()=>snap,checkDispatchTarget:async()=>{}}
  const prompt=factoryPrompt(snap,active,{host:'codex'})
  const saved=await liveHandoff('.',draftBinding(prompt),adapter)
  await assert.rejects(liveHandoff('.',draftBinding(prompt+' extra'),adapter))
  for(const patch of [{runId:'replacement'},{paused:true},{status:'accepted'},{scope:'stage'},{mode:'interactive'}]){
    snap.runs=[{...active,...patch}]
    await assert.rejects(liveHandoff('.',saved,adapter))
  }
  snap.runs=[active]
  snap.revision++
  await assert.rejects(liveHandoff('.',saved,adapter))
})

test('pressure tool exposes preflight and prediction separately',async()=>{
  const {pressureTools,pressureAction}=await import('../../prototypes/upstream-port/pressure-tools.mjs')
  const tool=pressureTools.find(t=>t.name==='deck_context_pressure')
  assert.equal(tool.inputSchema.properties.predicted.type,'integer')
  assert.equal(tool.inputSchema.properties.handoffSha256.pattern,'^[0-9a-f]{64}$')
  await assert.rejects(pressureAction(tool.name,'.','invalid',{handoffSha256:'bad'}))
})
test('global pressure: host-resolved non-project chats can read and claim only in their exact cwd',async t=>{
  const {pressureRoot}=await import('../../prototypes/upstream-port/pressure-tools.mjs')
  const x=await fixture(t)
  const project={source:'state_5',cwd:x.root,threadId:x.id,sourceConflict:false,projectRoot:null}
  for(const tool of ['deck_context_pressure','deck_handoff_claim']){
    assert.equal(pressureRoot(tool,project),x.root)
    assert.throws(()=>pressureRoot(tool,{...project,sourceConflict:true}))
    assert.throws(()=>pressureRoot(tool,{...project,source:'rollout'}))
    assert.throws(()=>pressureRoot(tool,{...project,cwd:undefined}))
  }
  assert.throws(()=>pressureRoot('deck_handoff_save',project))
  assert.throws(()=>pressureRoot('deck_factory_write',project))
})

function savedEvent(x,result){
  return x.event({type:'item_completed',turn_id:x.turn_id,item:{type:'McpToolCall',server:'deck-sidebar-probe',
    tool:'deck_handoff_save',result:{structuredContent:result}}})
}

async function verifiedEvent(x,a,opts){
  const result=await preflightHandoff(x.root,x.id,a.sha256,opts)
  return x.event({type:'item_completed',turn_id:(await x.read()).turn,item:{type:'McpToolCall',server:'deck-sidebar-probe',
    tool:'deck_context_pressure',arguments:{handoffSha256:a.sha256},result:{structuredContent:result}}})
}

test('factory receipt survives cold restart only after a verified native response',async t=>{
  const counter={caseId:'bad',round:0,status:'pending'}
  const item={id:'a',counters:[counter]}
  const active={...run,runId:'bound',nodes:['node'],events:[{revision:1}],status:'running',head:project.head,
    criteria:[item],records:[{section:'counter',revision:2,criterion:'a',entry:{caseId:'bad',action:'define',round:0}}]}
  const snap={...project,runs:[active]}
  const adapter={readFactory:async()=>snap,checkDispatchTarget:async()=>{}}
  const text=counterDraft({snapshot:snap,run:active,host:'codex',language:'zh'},item,counter,zh=>zh)
  const x=await fixture(t,{text})
  Object.assign(counter,{round:1,status:'retest'})
  snap.revision=4
  await x.tokens(8100)
  const a=await saveCodexHandoff(x.root,x.id,'Keep this case only and verify it',{...x.opt,adapter})
  await savedEvent(x,a)
  await verifiedEvent(x,a,{...x.opt,adapter})
  await x.event({type:'item_completed',turn_id:x.turn_id,item:{type:'McpToolCall',server:'codex_app',tool:'create_thread',
    arguments:{target:{type:'project',projectId:randomUUID(),environment:{type:'local'}},prompt:a.prompt}}})
  const y=await fixture(t,{delegated:true,existingHome:x.home,parentTurn:x.turn_id})
  await y.append('response_item',{type:'function_call_output',name:'create_thread',namespace:'codex_app',
    output:'<codex_delegation>\n<source_thread_id>'+x.id+'</source_thread_id>\n<input>'+a.prompt+'</input>\n</codex_delegation>'})
  await writeFile(join(x.root,'.scratch','handoff',a.file+'.claim'),JSON.stringify({sessionId:y.id,id:a.id,verified:'已核对现场',next:'继续验收'}),{flag:'wx'})
  const result=await y.read({adapter})
  assert.ok(result.acceptance)
  snap.revision++
  assert.equal((await y.read({adapter})).autonomous,false)
  await y.event({type:'item_completed',turn_id:y.turn_id,item:{type:'McpToolCall',server:'deck-sidebar-probe',
    tool:'deck_context_pressure',result:{structuredContent:result}}})
  const cold=await import('./v4/codex-pressure.mjs?cold')
  const opt={...y.opt,adapter}
  assert.equal((await cold.codexPressure(y.root,y.id,opt)).autonomous,true)
  await y.tokens(8100)
  const next=await cold.saveCodexHandoff(y.root,y.id,'Verify the same case again',opt)
  assert.ok(next.created)
  counter.status='passed'
  assert.equal((await cold.codexPressure(y.root,y.id,opt)).autonomous,false)
})

const freshRelay = '继续，先把自动交接的问题解决了，然后接着做星桥6的通用模型。全程自主静默执行直到验收，不要再让我手动接力了。'
const intakeProject = 'e'.repeat(64)
function intakeStart(root,mode='autonomous'){
  return contextRequest('newWayfinder',{host:'codex',mode,project:root,executionScope:'workflow',strategy:'persistent',
    intake:{projectId:intakeProject,cliPath:"/installed/cli's/cli.mjs"}},'zh')+'\n\n需求描述：验证星桥6的通用模型。'
}
async function startIntake(t,{mode,child=false,otherRoot=false}={}) {
  const x=await fixture(t,{composer:true,subagent:child,interactive:true})
  x.turn_id=await retryTurn(x,{error:null,text:intakeStart(otherRoot?join(x.root,'other'):x.root,mode)})
  return x
}
test('workflow relay: canonical intake and explicit composer renewal after discussion',async t=>{
  const x=await startIntake(t)
  assert.equal((await x.read()).autonomous,true)
  x.turn_id=await retryTurn(x,{error:null,text:'先等一下，范围改了。'})
  assert.equal((await x.read()).autonomous,false)
  x.turn_id=await retryTurn(x,{error:null,text:freshRelay+'\n'})
  assert.equal((await x.read()).autonomous,true)
  x.turn_id=await retryTurn(x,{error:null,text:'继续，启用自动交接，全程自主执行直至验收。'})
  assert.equal((await x.read()).autonomous,true)
  await x.append('response_item',userText('暂停自动交接'))
  assert.equal((await x.read()).autonomous,false)
})
test('workflow relay: fresh authority excludes app, child, ambiguous, quoted and wrong project requests',async t=>{
  for(const [opts,text,trigger='composer'] of [
    [{mode:'interactive'},freshRelay],[{otherRoot:true},freshRelay],[{child:true},freshRelay],
    [{},freshRelay,'mcp_app_follow_up'],[{},'继续'],[{},'引用：'+freshRelay],[{},'不要'+freshRelay],
    [{},freshRelay+' 暂停'],[{},freshRelay.replace('星桥6','其他项目')],[{},freshRelay.replace('通用模型','通用模型吗？')],
    [{},freshRelay.replace('星桥6','另一个项目')],[{},freshRelay.replace('通用模型','单票')],
  ]){
    const x=await startIntake(t,opts)
    await retryTurn(x,{text,trigger,error:null})
    assert.equal((await x.read()).autonomous,false)
  }
})
test('workflow relay: same-turn hold or a later experiment cannot restore the previous workflow',async t=>{
  const x=await startIntake(t)
  assert.equal((await x.read()).autonomous,true)
  await x.append('response_item',userText('先等一下，范围改了。'))
  assert.equal((await x.read()).autonomous,false)
  x.turn_id=await retryTurn(x,{error:null,text:'完全自主，仅主代理交接本试验。\n只推进此计划。'})
  x.turn_id=await retryTurn(x,{error:null,text:freshRelay})
  assert.equal((await x.read()).autonomous,false)
})
test('workflow relay: the installed Wayfinder attachment is data, real and disguised stops still prevail',async t=>{
  const x=await startIntake(t)
  const folder=join(x.home,'skills','wayfinder')
  const file=join(folder,'SKILL.md')
  await mkdir(folder,{recursive:true})
  const body='---\nname: wayfinder\n---\n6. Stop: charting is one session’s work.\n'
  await writeFile(file,body)
  const attached='<skill>\n<name>wayfinder</name>\n<path>'+file+'</path>\n'+body+'\n</skill>'
  await x.append('response_item',userText(attached))
  assert.equal((await x.read()).autonomous,true)
  await x.append('response_item',userText('请先停止自动交接'))
  assert.equal((await x.read()).autonomous,false)
  x.turn_id=await retryTurn(x,{error:null,text:intakeStart(x.root)})
  await x.append('response_item',userText(attached.replace('6. Stop','请暂停')))
  assert.equal((await x.read()).autonomous,false)
})
test('relay restart must have a single explicit continuation and a positive ticket',async ()=>{
  const {requestedRelayTicket:ticket}=await import('./v4/codex-pressure.mjs')
  const grant='全程自主静默执行直到验收。'
  const update='继续，先把最新的授权修复同步到 Codex 和 DSH 两端并完成原生验收，然后完成 #7 的复测登记和独立双审，接着做通用模型。'
  assert.equal(ticket(update+grant),'7')
  for (const bad of ['只做','取消','禁止','跳过','停止','发布','推送','其他项目','修改权限','改到 #8'])
    assert.equal(ticket(update.replace('同步到',bad+'同步到')+grant),undefined)
  const valid='已重启 Codex，继续检查插件是否加载，再完成 #42 回归验证，继续执行原计划。'
  assert.equal(ticket(valid+grant),'42')
  assert.equal(ticket('继续，完成 #3 原生验收。'+grant),'3')
  for (const text of [valid, '已重启 Codex，'+grant, valid+grant+'暂停',
    '引用：'+valid+grant, '请不要'+valid+grant, valid+'是否'+grant,
    valid.replace('继续检查','切换到其他项目继续检查')+grant,
    valid.replace('#42','#0')+grant,valid.replace('#42','#42 和 #43')+grant,
    valid.replace('检查插件是否加载','检查插件是否加载并关闭权限')+grant,
    valid.replace('再完成','取消自动交接，再完成')+grant,
    valid.replace('继续执行原计划','仅完成本票')+grant])
    assert.equal(ticket(text),undefined)
})

for(const lockedReview of [true,false]) test(lockedReview?'workflow relay: forced transfer rechecks clean untested integration for a new independent verification':'workflow relay: only one live project and run owned by this lead, with remote and preflight rechecks',async t=>{
  const x=await startIntake(t)
  await retryTurn(x,{error:null,text:freshRelay})
  const owner='codex-'+createHash('sha256').update(x.id).digest('hex')
  const current={owner,phase:'review'}
  const active={...run,title:'在星桥 6 使用共享模型',strategy:'persistent',runId:'active',target:{kind:'map',number:42,parent:null},
    status:'ready',head:project.head,nodes:['verified'],execution:{scope:current},
    criteria:[{id:'scope',status:'ready',missing:['spec','quality'],counters:[{status:'passed'}]}]}
  const snap={...project,projectId:intakeProject,runs:[active]}
  let checks=0
  const adapter={readFactory:async()=>snap,checkDispatchTarget:async()=>{checks++}}
  const opts={...x.opt,adapter,early:true}
  const save=()=>saveCodexHandoff(x.root,x.id,'Verified handoff test',opts)
  assert.equal((await x.read()).autonomous,true)
  for (const other of [{paused:true},{status:'stale'},{execution:{}},{execution:{scope:{owner:'another'}}},
      {title:'在星桥 5 使用共享模型'},{title:'在星桥 60 使用专用模型'},{criteria:[]},
      {execution:{scope:current,live:{owner:'another',phase:'running'}}},
      {execution:{scope:{owner,phase:'accepted'},live:{owner:'another',phase:'review'}}},
      ...['accepted','revoked','stopped','stopPending','running','queued'].map(phase=>({execution:{scope:{owner,phase}}})),
      {criteria:[{...active.criteria[0],missing:['test']}]},
      {criteria:[{...active.criteria[0],counters:[{status:'pending'}]}]},
      {mode:'interactive'},{scope:'stage'},{strategy:'standard'},{head:'elsewhere'}]) {
    snap.runs=[{...active,...other}]
    await assert.rejects(save)
  }
  snap.runs=[active,{...active,map:'41',runId:'other'}]
  await assert.rejects(save)
  snap.runs=[active,{...active,map:'41',runId:'busy',execution:{scope:{owner,phase:'running'}}}]
  await assert.rejects(save)
  snap.runs=[active]
  snap.projectId='foreign'
  await assert.rejects(save)
  snap.projectId=intakeProject
  snap.runs=[active,{...active,map:'41',runId:'done',status:'accepted'}]
  const a=await save()
  assert.equal(a.prompt.split('\n').length,4)
  await x.event({type:'item_completed',turn_id:(await x.read()).turn,item:{
    type:'McpToolCall',server:'deck-sidebar-probe',tool:'deck_handoff_save',result:{structuredContent:a}}})
  assert.equal((await preflightHandoff(x.root,x.id,a.sha256,opts)).verified,true)
  assert.ok(checks>=2)
  active.paused=true
  await assert.rejects(preflightHandoff(x.root,x.id,a.sha256,opts))
  active.paused=false
  await x.tokens(7000)
  assert.equal((await x.read()).phase,'warn')
  await x.tokens(8000)
  assert.equal((await x.read()).locked,true)
  await x.event({type:'context_compacted'})
  await x.tokens(1100)
  assert.equal((await x.read()).locked,true)
  const again=await save()
  assert.equal(again.prompt,undefined)
  assert.equal(again.sha256,a.sha256)
  const parent=(await x.read()).turn
  await verifiedEvent(x,a,opts)
  await x.event({type:'item_completed',turn_id:parent,item:{type:'McpToolCall',server:'codex_app',tool:'create_thread',
    arguments:{target:{type:'project',projectId:randomUUID(),environment:{type:'local'}},prompt:a.prompt}}})
  assert.equal((await x.read()).monitoring,true)
  await assert.rejects(save)
  const y=await fixture(t,{delegated:true,existingHome:x.home,parentTurn:parent})
  await y.append('response_item',{type:'function_call_output',name:'create_thread',namespace:'codex_app',
    output:'<codex_delegation>\n<source_thread_id>'+x.id+'</source_thread_id>\n<input>'+a.prompt+'</input>\n</codex_delegation>'})
  await y.tokens(1400)
  assert.equal((await y.read({adapter})).autonomous,false)
  const claim=()=>writeFile(join(x.root,'.scratch','handoff',a.file+'.claim'),
    JSON.stringify({sessionId:y.id,id:a.id,verified:'已核验来源、目标和暂停项',next:'委派独立审查'}),{flag:'wx'})
  await claim()
  await assert.rejects(claim,{code:'EEXIST'})
  const result=await y.read({adapter})
  assert.equal(result.autonomous,true)
  assert.equal(result.origin,x.id)
  assert.ok(result.acceptance)
  await y.event({type:'item_completed',turn_id:y.turn_id,item:{type:'McpToolCall',server:'deck-sidebar-probe',
    tool:'deck_context_pressure',result:{structuredContent:result}}})
  snap.revision++
  active.criteria[0].missing=['quality']
  assert.equal((await requireBusiness(y.root,y.id,{...y.opt,adapter})).autonomous,true)
  if (process.platform==='win32') {
    const cold=await import('./v4/codex-pressure.mjs?worker-casing')
    assert.equal((await cold.requireBusiness(y.root.toUpperCase(),y.id,{...y.opt,adapter})).autonomous,true)
  }
  const transient={...adapter,checkDispatchTarget:async()=>{
    if (++attempt===1) throw Object.assign(Error('busy'),{code:'SQLITE_BUSY'})
  }}
  let attempt=0
  assert.equal((await y.read({adapter:transient})).autonomous,true)
  assert.equal(attempt,3)
  let unstable=0
  const revoked=await y.read({adapter:{...adapter,checkDispatchTarget:async()=>{
    if (++unstable===1) throw Object.assign(Error('busy'),{code:'SQLITE_BUSY'})
    if (unstable===3) throw Error('revoked')
  }},strict:false})
  assert.equal(revoked.autonomous,false)
  assert.equal(unstable,3)
  const failed=await y.read({adapter:{...adapter,checkDispatchTarget:async()=>{
    throw Object.assign(Error('timeout'),{code:'ETIMEDOUT'})
  }},strict:false})
  assert.equal(failed.autonomous,false)
  assert.equal(failed.authorization,'unavailable')
  // An ambiguous follow-up cannot execute work. Explicit renewal must still
  // prove the acknowledged claim, including after a cold restart.
  y.turn_id=await retryTurn(y,{error:null,text:'已经搞定了，继续任务之心'})
  assert.equal((await y.read({adapter})).autonomous,false)
  y.turn_id=await retryTurn(y,{error:null,text:'恢复完全自主模式，继续执行直到验收。'})
  const renewedRelay=await y.read({adapter})
  assert.equal(renewedRelay.autonomous,true)
  assert.equal(renewedRelay.acceptance,result.acceptance)
  assert.equal(renewedRelay.origin,x.id)
  for (const text of ['什么插件授权恢复？','快修复']) {
    y.turn_id=await retryTurn(y,{error:null,text})
    assert.equal((await y.read({adapter})).autonomous,false)
  }
  y.turn_id=await retryTurn(y,{error:null,text:'恢复完全自主模式，继续执行直到验收。'})
  assert.equal((await y.read({adapter})).acceptance,result.acceptance)
  active.paused=true
  assert.equal((await y.read({adapter})).autonomous,false)
  active.paused=false
  const resumed='继续，先解决自动交接授权偶尔返回 false 的问题，再补齐 #7 的实战验证，接着做通用模型。全程自主静默执行直到验收，不要再让我手动接力了。'
  active.criteria[0].text='#7 核对通用模型配置'
  y.turn_id=await retryTurn(y,{error:null,text:resumed})
  assert.equal((await y.read({adapter})).origin,x.id)
  active.criteria[0].text='#70 另一项'
  assert.equal((await y.read({adapter})).autonomous,false)
  active.criteria[0].text='#7 核对配置'
  active.paused=true
  assert.equal((await y.read({adapter})).autonomous,false)
  active.paused=false
  const forward=()=>saveCodexHandoff(y.root,y.id,'Only if this work is still transferable',{...y.opt,adapter,early:true})
  const successor='codex-'+createHash('sha256').update(y.id).digest('hex')
  // Queued work is an observation state, never permission to dispatch.
  active.status='waiting'
  active.execution.scope={owner:successor,phase:'queued'}
  active.criteria[0].status='waiting'
  assert.equal((await y.read({adapter})).autonomous,true)
  await assert.rejects(forward)
  // A second completed turn and cold launch must still trace back to the
  // original claim. Neither a host restart nor waiting implies dispatch.
  const restart='已经重启 Codex，继续核验插件是否实际加载并解决了自动交接问题，然后补齐 #7 实战验证，接着做通用模型。全程自主静默执行直到验收，不要再让我手动接力了。'
  y.turn_id=await retryTurn(y,{error:null,text:restart})
  const rebooted=await import('./v4/codex-pressure.mjs?after-restart')
  const restored=await rebooted.codexPressure(y.root,y.id,{...y.opt,adapter})
  assert.equal(restored.autonomous,true)
  assert.equal(restored.origin,x.id)
  assert.equal(restored.acceptance,result.acceptance)
  assert.equal(restored.turn,y.turn_id)
  assert.equal((await y.read({adapter})).autonomous,true)
  await assert.rejects(forward)
  active.paused=true
  assert.equal((await y.read({adapter})).autonomous,false)
  active.paused=false
  active.execution.scope.owner='unrelated'
  assert.equal((await y.read({adapter})).autonomous,false)
  active.execution.scope={owner:successor,phase:'blocked'}
  assert.equal((await y.read({adapter})).autonomous,false)
  active.status='ready'
  active.criteria[0].status='accepted'
  active.criteria.push({id:'next',status:'ready',text:'#8 下一项'})
  active.execution.scope={owner:successor,phase:'accepted'}
  assert.equal((await y.read({adapter})).autonomous,true)
  active.criteria.pop()
  // Register the re-test of the exact clean candidate, never forward it
  // as an already reviewed change. A different HEAD invalidates the check.
  y.turn_id=await retryTurn(y,{error:null,text:'继续，先把最新的授权修复同步到 Codex 和 DSH 两端并完成原生验收，然后完成 #7 的复测登记和独立双审，接着做通用模型。全程自主静默执行直到验收，不要再让我手动接力了。'})
  await y.append('response_item',userText('等一下，是否需要示范？'))
  assert.equal((await y.read({adapter})).autonomous,false)
  y.turn_id=await retryTurn(y,{error:null,text:'如何测试策略？'})
  assert.equal((await y.read({adapter})).autonomous,false)
  await y.append('response_item',userText('开始吧'))
  const previous=active.head
  const candidate='b'.repeat(40)
  const verify={...adapter,integratedCommit:async()=>candidate}
  active.status='stale'
  active.head='a'.repeat(64)
  active.criteria[0].status='stale'
  const review={phase:'review',owner:successor,commit:candidate,candidate:'7'.repeat(64),head:active.head,
    revision:snap.revision,workspace:'d'.repeat(64),executor:'codex-'+('e'.repeat(64))}
  active.execution.scope=review
  assert.equal((await y.read({adapter:verify})).autonomous,true)
  await assert.rejects(saveCodexHandoff(y.root,y.id,'Do not transfer untested integration',{...y.opt,adapter:verify,early:true}))
  for(const change of [{owner},{phase:'running'},{commit:'c'.repeat(40)},{head:previous},
      {revision:snap.revision+1},{workspace:undefined},{executor:successor}]) {
    active.execution.scope={...review,...change}
    assert.equal((await y.read({adapter:verify})).autonomous,false)
  }
  active.execution.scope=review
  active.paused=true
  assert.equal((await y.read({adapter:verify})).autonomous,false)
  active.paused=false
  let reads=0
  assert.equal((await y.read({adapter:{...adapter,integratedCommit:async()=>++reads===1?candidate:'f'.repeat(40)}})).autonomous,false)
  if (lockedReview) {
    const opt={...y.opt,adapter:verify}
    await y.tokens(8200)
    await y.append('response_item',userText('怎么回事？交接又出现问题了？'))
    assert.equal((await y.read(opt)).locked,true)
    await assert.rejects(requireBusiness(y.root,y.id,opt))
    const transfer=()=>saveCodexHandoff(y.root,y.id,'Review the exact untested candidate with a fresh verifier',opt)
    for (const delta of [{owner},{phase:'queued'},{phase:'running'},{phase:'stopPending'},
      {executor:successor},{commit:'c'.repeat(40)},{revision:0},{workspace:undefined}]) {
      active.execution.scope={...review,...delta}
      await assert.rejects(transfer)
    }
    active.execution.scope=review
    const doc=await transfer()
    assert.equal(doc.created,true)
    await savedEvent(y,doc)
    active.paused=true
    await assert.rejects(preflightHandoff(y.root,y.id,doc.sha256,opt))
    active.paused=false
    await verifiedEvent(y,doc,opt)
    await y.event({type:'item_completed',turn_id:y.turn_id,item:{type:'McpToolCall',server:'codex_app',tool:'create_thread',
      arguments:{target:{type:'project',projectId:randomUUID(),environment:{type:'local'}},prompt:doc.prompt}}})
    const z=await fixture(t,{delegated:true,existingHome:y.home,parentTurn:y.turn_id})
    await z.append('response_item',{type:'function_call_output',name:'create_thread',namespace:'codex_app',
      output:'<codex_delegation>\n<source_thread_id>'+y.id+'</source_thread_id>\n<input>'+doc.prompt+'</input>\n</codex_delegation>'})
    await z.tokens(1700)
    assert.equal((await z.read({adapter:verify})).autonomous,false)
    await writeFile(join(y.root,'.scratch','handoff',doc.file+'.claim'),
      JSON.stringify({sessionId:z.id,id:doc.id,verified:'已核实原主管交接和提交',next:'独立复验并重新取证'}),{flag:'wx'})
    const result=await z.read({adapter:verify})
    assert.equal(result.autonomous,true)
    assert.equal(result.origin,x.id)
    await z.event({type:'item_completed',turn_id:z.turn_id,item:{type:'McpToolCall',server:'deck-sidebar-probe',
      tool:'deck_context_pressure',result:{structuredContent:result}}})
    assert.equal((await y.read(opt)).monitoring,true)
    await assert.rejects(requireBusiness(y.root,y.id,opt))
    await assert.rejects(saveCodexHandoff(z.root,z.id,'Do not forward a second time',{...z.opt,adapter:verify,early:true}))
    // A pinned review survives status questions, an interruption, a desktop
    // restart and subsequent ordinary conversation. Rebuild from disk.
    for (const text of ['什么插件授权恢复？','快修复','快一点吧','我重启了Codex','ugh','到底在干啥']) {
      z.turn_id=await retryTurn(z,{text,error:null,end:text==='我重启了Codex'?'turn_aborted':'task_complete'})
      assert.equal((await z.read({adapter:verify})).autonomous,false)
      await assert.rejects(requireBusiness(z.root,z.id,{...z.opt,adapter:verify}))
    }
    z.turn_id=await retryTurn(z,{text:'继续推进主线任务',error:null})
    const cold=await import('./v4/codex-pressure.mjs?cold-replay')
    const again=await cold.codexPressure(z.root,z.id,{...z.opt,adapter:verify})
    assert.equal(again.autonomous,true)
    assert.equal(again.acceptance,result.acceptance)
    assert.equal(again.coordination,'reverify')
    assert.equal(again.origin,x.id)
    active.paused=true
    assert.equal((await z.read({adapter:verify})).autonomous,false)
    active.paused=false
    const originalRun=active.runId
    active.runId='unrelated'
    assert.equal((await z.read({adapter:verify})).autonomous,false)
    active.runId=originalRun
    active.execution.scope={...review,commit:'c'.repeat(40)}
    assert.equal((await z.read({adapter:verify})).autonomous,false)
    active.execution.scope={phase:'queued',revision:snap.revision+1,owner:'codex-'+createHash('sha256').update(z.id).digest('hex')}
    active.criteria[0].status=active.status='waiting'
    active.head=previous
    snap.revision++
    const newOwner=active.execution.scope.owner
    active.execution.scope.owner=owner
    assert.equal((await z.read({adapter:verify})).autonomous,false)
    active.execution.scope.owner=newOwner
    assert.equal((await z.read({adapter:verify})).autonomous,true)
    active.status=active.criteria[0].status='stale'
    active.head='4'.repeat(64)
    active.execution.scope={...review,owner:newOwner,head:active.head,revision:++snap.revision}
    assert.equal((await z.read({adapter:verify})).autonomous,true)
    await z.append('response_item',userText('交接又出现问题了？先暂停交接'))
    assert.equal((await z.read({adapter:verify})).autonomous,false)
    z.turn_id=await retryTurn(z,{error:null,text:'继续推进主线任务'})
    assert.equal((await z.read({adapter:verify})).autonomous,false)
    return
  }
  active.status='ready'
  active.head=previous
  active.criteria[0].status='ready'
  for (const row of [{owner:successor,phase:'running'},{owner,phase:'stopPending'},{owner:'other',phase:'review'}]) {
    active.execution.scope=row
    assert.equal((await y.read({adapter})).autonomous,true)
    await assert.rejects(forward)
  }
  active.execution.scope={owner:successor,phase:'review'}
  const second=await forward()
  await savedEvent(y,second)
  assert.ok((await preflightHandoff(y.root,y.id,second.sha256,{...y.opt,adapter})).verified)
  active.execution.scope.phase='queued'
  await assert.rejects(preflightHandoff(y.root,y.id,second.sha256,{...y.opt,adapter}))
  x.turn_id=parent
  await retryTurn(x,{error:null,text:freshRelay})
  assert.equal((await x.read()).autonomous,false)
  await assert.rejects(save)
  assert.equal((await y.read({adapter})).autonomous,false)
  await assert.rejects(requireBusiness(x.root,x.id,opts))
  await assert.rejects(requireBusiness(y.root,y.id,{...y.opt,adapter}))
})

test('workflow relay: recognize the exact local stdio MCP client, not echoed text or an arbitrary shell',async t=>{
  const x=await startIntake(t)
  const {fileURLToPath,pathToFileURL}=await import('node:url')
  const client=fileURLToPath(new URL('../../prototypes/upstream-port/pressure-tools.mjs',import.meta.url))
  const shell='C:\\Program Files\\WindowsApps\\OpenAI.CodexPrimaryRuntime.v26-1221-1159-0_26.1221.1159.0_x64__3k8sg7r9htsxt\\dependencies\\native\\powershell\\pwsh.exe'
  const quote=s=>"'"+s.replaceAll("'","''")+"'"
  const cmd=(tool,args)=>[shell,'-NoProfile','-Command','& '+[process.execPath,client,tool,Buffer.from(JSON.stringify(args)).toString('base64url')].map(quote).join(' ')]
  const owner='codex-'+createHash('sha256').update(x.id).digest('hex')
  const active={...run,strategy:'persistent',runId:'stdio',status:'rework',head:project.head,nodes:['verified'],
    execution:{scope:{owner,phase:'rework'}},criteria:[{id:'scope',status:'rework'}]}
  const snap={...project,projectId:intakeProject,runs:[active]}
  const adapter={readFactory:async()=>snap,checkDispatchTarget:async()=>{}}
  const opts={...x.opt,adapter,early:true}
  const args={early:true,summary:"Check the project's scope and ‘pending review’"}
  const saved=await saveCodexHandoff(x.root,x.id,args.summary,opts)
  const save='deck_handoff_save'
  const read='deck_context_pressure'
  const report=(tool,args,result,overrides={})=>x.event({type:'item_completed',turn_id:x.turn_id,item:{
    type:'CommandExecution',status:'completed',source:'unified_exec_startup',exit_code:0,cwd:pathToFileURL(x.root).href,
    command:cmd(tool,args),aggregated_output:JSON.stringify({sessionId:x.id,tool,result})+'\r\n',...overrides}})
  const before=()=>preflightHandoff(x.root,x.id,saved.sha256,opts)
  const wire=cmd(save,args)
  const bad=wire.slice(0,3)
  for(const altered of [{command:[...bad,wire.at(-1)+'; Write-Output 1']},
    {command:[...bad,wire.at(-1).replace(/'[^']+'$/,"'‘;Write-Output 1;’'")]},
    {command:[...bad,wire.at(-1).replace('pressure-tools','some-other-tool')]},
    {command:['C:\\other\\pwsh.exe',...wire.slice(1)]},{command:[shell,...wire.slice(2)]},
    {command:[...bad,'Write-Output '+quote(JSON.stringify(saved))]},
    {exit_code:1},{cwd:pathToFileURL(x.home).href},{source:'userShell'},
    {aggregated_output:JSON.stringify({sessionId:randomUUID(),tool:save,result:saved})}]){
    await report(save,args,saved,altered)
    await assert.rejects(before)
  }
  await report(save,args,saved)
  const verified=await before()
  assert.equal(verified.verified,true)
  await report(read,{handoffSha256:saved.sha256},verified)
  const y=await fixture(t,{delegated:true,existingHome:x.home,parentTurn:x.turn_id})
  await x.event({type:'item_completed',turn_id:x.turn_id,item:{type:'McpToolCall',server:'codex_app',tool:'create_thread',
    arguments:{target:{type:'project',projectId:randomUUID(),environment:{type:'local'}},prompt:saved.prompt}}})
  await y.append('response_item',{type:'function_call_output',name:'create_thread',namespace:'codex_app',
    output:'<codex_delegation>\n<source_thread_id>'+x.id+'</source_thread_id>\n<input>'+saved.prompt+'</input>\n</codex_delegation>'})
  await writeFile(join(x.root,'.scratch','handoff',saved.file+'.claim'),JSON.stringify({sessionId:y.id,id:saved.id,verified:'核实项目来源',next:'安排独立复核'}),{flag:'wx'})
  assert.equal((await y.read({adapter})).autonomous,true)
})

test('handoff remote check retries only a disconnected read, never a write or an ambiguous partial response',async()=>{
  const {githubRead}=await import('./v4/github-read.mjs')
  const view=['issue','view','42','--repo','org/project']
  const query=['api','graphql','-f','query=query($owner:String!){repository(owner:$owner){id}}']
  const eof={stderr:'Post "https://api.github.com/graphql": EOF\n',stdout:''}
  for(const [args,error,retry] of [[view,eof,true],[query,eof,true],
    [['issue','edit','42'],eof,false],[['api','graphql','-f','query=mutation {}'],eof,false],
    [view,{...eof,stdout:'{'},false],[query,{stderr:'HTTP 403'},false]]){
    let calls=0
    const request=()=>githubRead('.',args,async()=>{
      if (++calls===1) throw error
      return {stdout:'ok'}
    })
    if (retry) assert.equal((await request()).stdout,'ok')
    else await assert.rejects(request)
    assert.equal(calls,retry?2:1)
  }
})
test('host hook blocks business at 80% independently of Deck calls', async t=>{
  const {pressureHook}=await import('./v4/pressure-hook.mjs')
  const x=await fixture(t)
  const call=(tool_name='Bash')=>pressureHook({hook_event_name:'PreToolUse',session_id:x.id,cwd:x.root,tool_name},x.opt)
  await x.tokens(7999)
  const before=await call()
  assert.match(before.systemMessage,/预警/)
  assert.equal(before.hookSpecificOutput,undefined)
  assert.deepEqual(await call(),{})
  await x.tokens(8000)
  await x.tokens(1234)
  assert.equal((await call()).hookSpecificOutput.permissionDecision,'deny')
  assert.deepEqual(await call('mcp__deck-sidebar-probe__deck_handoff_save'),{})
  const y=await fixture(t,{interactive:true})
  await y.tokens(9500)
  const ordinary=await pressureHook({hook_event_name:'PreToolUse',session_id:y.id,cwd:y.root,tool_name:'Bash'},y.opt)
  assert.match(ordinary.systemMessage,/不满足接续条件/)
  assert.equal(ordinary.hookSpecificOutput,undefined)
})
test('global pressure: ordinary chats transfer at 80% without changing execution rights',async t=>{
  const {pressureHook}=await import('./v4/pressure-hook.mjs')
  const x=await fixture(t,{composer:true,interactive:true})
  const warn=(event='PreToolUse')=>pressureHook({session_id:x.id,cwd:x.root,turn_id:x.turn_id,hook_event_name:event},x.opt)
  await x.tokens(6999)
  assert.deepEqual(await warn(),{})
  await x.tokens(7000)
  assert.deepEqual(await warn('PreModelRequest'),{})
  const message=await warn()
  assert.match(message.systemMessage,/70/)
  assert.equal(message.hookSpecificOutput,undefined)
  assert.deepEqual(await warn(),{})
  await x.tokens(8100)
  let launched=0
  const result=await pressureHook({session_id:x.id,cwd:x.root,turn_id:x.turn_id,hook_event_name:'PreToolUse'},
    {...x.opt,launch:async()=>{launched++;return 'queued'}})
  assert.equal(result.hookSpecificOutput.permissionDecision,'deny')
  assert.equal(launched,1)
  assert.equal((await x.read()).locked,true)
  assert.equal((await x.read()).autonomous,false)
  assert.equal((await x.read()).relayEligible,true)
  await assert.rejects(saveCodexHandoff(x.root,x.id,'Do not enable manual forwarding',x.opt))
})
test('ordinary chat keeps live user answers without interpreting the question as an instruction',async t=>{
  for(const [answer,allow] of [['普通模式也适用',true],['先暂停',false],['不要自动交接',false]]){
    const x=await fixture(t,{composer:true,text:'核对报表，保留当前权限'})
    const replies=[{questionItemId:'q1',question:'需要暂停或停止吗？',answer}]
    await x.append('response_item',userText('<send_user_message_question_reply>\n'+JSON.stringify(replies)+'\n</send_user_message_question_reply>'))
    await x.append('response_item',userText('请注意第二列。'))
    await x.tokens(8070)
    const state=await x.read()
    assert.equal(state.relayEligible,allow,answer)
    assert.equal(state.autonomous,false)
    assert.equal(state.locked,allow)
  }
})
test('ordinary source honors a later pause, final response, abort, and opt-out',async t=>{
  for(const stop of ['暂停','这个任务先暂停','这项工作停一下','现在把这个任务停止','结束任务','不要自动交接','stop','final','abort']){
    const x=await fixture(t,{composer:true,text:'分析报表，请先问我再修改'})
    if(stop==='final')await x.append('response_item',{type:'message',role:'assistant',phase:'final_answer',content:[{type:'output_text',text:'已说明'}]})
    else if(stop==='abort')await x.event({type:'turn_aborted',turn_id:x.turn_id})
    else await x.append('response_item',userText(stop))
    await x.tokens(8100)
    assert.equal((await x.read()).relayEligible,false,stop)
  }
})
test('an English interactive workflow can relay without promoting its execution mode',async t=>{
  const text=factoryPrompt(project,{...run,mode:'interactive'},{host:'codex',language:'en'})
  const x=await fixture(t,{composer:true,text})
  await x.tokens(8100)
  const state=await x.read()
  assert.equal(state.autonomous,false)
  assert.equal(state.relayEligible,true)
})
test('concurrent hooks confirm the same delivery even when the other launcher owns it',async t=>{
  const {pressureHook}=await import('./v4/pressure-hook.mjs')
  const x=await fixture(t,{composer:true,interactive:true})
  await x.tokens(8100)
  for(const phase of ['existing','reserved','queued','inactive','unconfirmed']){
    const input={session_id:x.id,cwd:x.root,turn_id:x.turn_id,hook_event_name:'PreToolUse'}
    const opt={...x.opt,launch:async()=>phase,confirm:async(root,id,task)=>{
      assert.deepEqual([root,id,task],[x.root,x.id,x.turn_id])
      return 'accepted'
    }}
    assert.match((await pressureHook(input,opt)).hookSpecificOutput.permissionDecisionReason,/已确认接手/,phase)
    const closing={...input,hook_event_name:'Stop'}
    assert.equal((await pressureHook(closing,{...opt,confirm:async()=>'pending'})).decision,'block')
    assert.equal((await pressureHook(closing,opt)).decision,undefined)
  }
})
test('global pressure: observer notifies the desktop once even without a normal tool',async t=>{
  const {pressureHook}=await import('./v4/pressure-hook.mjs')
  const x=await fixture(t,{composer:true,interactive:true})
  const notices=[]
  const input={session_id:x.id,cwd:x.root,turn_id:x.turn_id,hook_event_name:'PreModelRequest'}
  const invoke=()=>pressureHook(input,{...x.opt,notify:(host,s)=>notices.push([host,s.percent])})
  await x.tokens(6999)
  await invoke()
  await x.tokens(7000)
  await Promise.all([invoke(),invoke()])
  assert.match((await pressureHook({...input,hook_event_name:'PreToolUse'},x.opt)).systemMessage,/70/)
  await x.tokens(8030)
  await invoke()
  await invoke()
  assert.deepEqual(notices,[['Codex',70],['Codex',80.3]])
})
async function resumeInterrupted(x){
  const turn_id=randomUUID()
  await x.event({type:'task_started',turn_id,turn_attribution:{turn_trigger:'resume_interrupted_task',
    root_turn_id:turn_id,parent_turn_id:null,initiating_agent_path:null}})
  await x.append('turn_context',{turn_id,model:'test'})
  return turn_id
}
test('native interrupted-task recovery keeps the same grant and checkpoint, never a stale sample',async t=>{
  const x=await fixture(t,{composer:true,text:'继续自主推进，直到验收。'})
  await x.tokens(7010)
  assert.equal((await x.read()).autonomous,true)
  const turn=await resumeInterrupted(x)
  assert.equal((await x.read()).percent,null)
  await x.tokens(8000)
  const state=await x.read()
  assert.equal(state.autonomous,true)
  assert.equal(state.locked,true)
  assert.equal(state.turn,turn)
  assert.equal(state.task,x.turn_id)
  await x.append('response_item',userText('停止'))
  await resumeInterrupted(x)
  await x.tokens(9100)
  assert.equal((await x.read()).autonomous,false)
})
test('manual factory continuity needs the native source, explicit release, exclusive receipt and current owner',async t=>{
  const x=await fixture(t,{composer:true,text:factoryOrder})
  const y=await fixture(t,{existingHome:x.home,delegated:true,parentTurn:x.turn_id})
  const owner='codex-'+createHash('sha256').update(y.id).digest('hex')
  const runId='project/run1'
  const active={...run,runId,map:'219',target:{kind:'map',number:219,parent:null},status:'running',
    head:project.head,nodes:['verified'],events:[],criteria:[{id:'t',text:'#220 原始需求',status:'running',
      blockedBy:[],counters:[{status:'passed'}]}],execution:{t:{owner,phase:'running',head:project.head,
      revision:2,workspace:'b'.repeat(64),executor:'codex-'+'c'.repeat(64)}}}
  const adapter={readFactory:async()=>({...project,runs:[active]}),checkDispatchTarget:async()=>{}}
  const note='来源 '+x.id+' 原回合 '+x.turn_id+' #219'
  const prompt='手动接续 '+note+' .scratch/219-resume-abc.md，SHA-256 '+createHash('sha256').update(note).digest('hex')+
    ' 独占接手回执 .scratch/219-resume-abc.receipt.json 完全自主、静默输入'
  await y.append('response_item',{type:'function_call_output',name:'create_thread',namespace:'codex_app',
    output:'<codex_delegation><source_thread_id>'+x.id+'</source_thread_id><input>'+prompt+'</input></codex_delegation>'})
  await mkdir(join(x.root,'.scratch'))
  const base=join(x.root,'.scratch','219-resume-abc')
  await writeFile(base+'.md',note)
  const receipt={mode:'manual',threadId:y.id,runId,verified:'已核对最新范围',next:'复验第一项'}
  await writeFile(base+'.receipt.json',JSON.stringify(receipt))
  await y.tokens(8010)
  assert.equal((await y.read({adapter})).autonomous,false)
  for(const text of ['等一下，为什么没有上下文预警和自动交接','修复自动交接机制','修复后双端验收并交接'])
    await x.append('response_item',userText(text))
  await x.event({type:'item_completed',turn_id:x.turn_id,item:{type:'McpToolCall',server:'codex_app',
    tool:'create_thread',arguments:{prompt,target:{type:'project',projectId:randomUUID(),environment:{type:'local'}}},
    status:'completed',result:{content:[{type:'text',text:JSON.stringify({threadId:y.id,hostId:'local'})}]}}})
  assert.equal((await y.read({adapter})).autonomous,false)
  await x.event({type:'task_complete',turn_id:x.turn_id})
  for(let i=0;i<3;i++) await resumeInterrupted(y)
  await y.tokens(7010)
  assert.equal((await y.read({adapter})).autonomous,true)
  await y.append('response_item',userText('达到上下文预警，为什么没有交接新会话'))
  await y.append('response_item',userText('修复这个断点'))
  await y.append('response_item',userText('hello ?'))
  await y.tokens(9100)
  assert.equal((await y.read({adapter})).phase,'handoff')
  const saved=await saveCodexHandoff(y.root,y.id,'已核对手动回执与同一地图，继续核对当前版本与在途执行者',{...y.opt,adapter})
  assert.equal(saved.created,true)
  for(const change of [{paused:true},{runId:'project/other'},{execution:{}}]){
    assert.equal((await y.read({adapter:{readFactory:async()=>({...project,runs:[{...active,...change}]})}})).autonomous,false)
  }
  await writeFile(base+'.md','changed')
  assert.equal((await y.read({adapter})).autonomous,false)
  await assert.rejects(requireBusiness(y.root,y.id,{...y.opt,adapter}),/尚未核实/)
  await writeFile(base+'.md',note)
  await x.append('response_item',userText('停止所有任务'))
  assert.equal((await y.read({adapter})).autonomous,false)
})
test('forced handover can coordinate fresh host verification while the execution gate remains closed',async t=>{
  const x=await fixture(t,{composer:true,text:factoryOrder})
  const owner='codex-'+createHash('sha256').update(x.id).digest('hex')
  const row={owner,phase:'review',revision:1,workspace:'a'.repeat(64),executor:'codex-'+'b'.repeat(64),
    commit:'c'.repeat(40),integration:'d'.repeat(40),candidate:'e'.repeat(64)}
  const first={id:'t',text:'#220 原始需求',status:'blocked',blockedBy:[],missing:[],
    sourceGaps:['codex','dsh'],counters:[{status:'passed',round:0}]}
  const active={...run,map:'219',target:{kind:'map',number:219,parent:null},status:'rework',preflightBlocked:true,
    runId:'map-219',head:project.head,nodes:['verified'],events:[],criteria:[first,
      {...first,id:'later',text:'#221 下游',sourceGaps:undefined,blockedBy:['t']}],
    execution:{t:row,later:{...row,phase:'rework'}}}
  const snap={...project,projectId:intakeProject,runs:[active]}
  let checked=0
  const adapter={readFactory:async()=>snap,checkDispatchTarget:async()=>{throw Error('blocked by preflight')},
    checkRemoteTarget:async()=>{checked++}}
  const save=()=>saveCodexHandoff(x.root,x.id,'仅协调当前版本补证，保留所有门禁、历史凭据及失败记录',{...x.opt,adapter})
  await x.tokens(8200)
  for(const patch of [{sourceGaps:[]},{sourceGaps:['test']},{blockedBy:['later']},{counters:[{status:'failed',round:10}]}]){
    active.criteria[0]={...first,...patch}
    await assert.rejects(save())
  }
  active.criteria[0]=first
  await assert.rejects(saveCodexHandoff(x.root,x.id,'仅协调当前版本补证，保留所有门禁、历史凭据及失败记录',{...x.opt,adapter,early:true}))
  const saved=await save()
  assert.equal(saved.created,true)
  assert.ok(checked>0)
  assert.equal(active.preflightBlocked,true)
  assert.equal(first.status,'blocked')
  const {liveHandoff}=await import('./v4/handoff-binding.mjs')
  const doc=await readFile(join(x.root,'.scratch','handoff',saved.file),'utf8')
  const binding=JSON.parse(doc.split('\n')[5].slice(8))
  const recipient=randomUUID()
  await assert.rejects(liveHandoff(x.root,binding,adapter,true,recipient,{forced:false}))
  await assert.rejects(liveHandoff(x.root,binding,adapter,true,recipient,{forced:true}))
  active.status='blocked'
  await liveHandoff(x.root,binding,adapter,false,undefined,{reader:recipient})
})
test('global pressure: direct map scope verifies the owner, child, and live run before dispatch',async t=>{
  const x=await fixture(t,{composer:true,text:factoryOrder})
  const owner='codex-'+createHash('sha256').update(x.id).digest('hex')
  const active={...run,map:'219',target:{kind:'map',number:219,parent:null},mode:'autonomous',scope:'workflow',
    strategy:'persistent',status:'running',runId:'map-219',head:project.head,nodes:['verified'],
    criteria:[{id:'t',text:'#220 原始需求',status:'running',blockedBy:[]}],execution:{t:{owner,phase:'running'}}}
  active.events=[]
  const snap={...project,projectId:intakeProject,runs:[]}
  const adapter={readFactory:async()=>snap,checkDispatchTarget:async()=>{}}
  const opt={...x.opt,adapter}
  await x.tokens(7010)
  assert.equal((await x.read(opt)).autonomous,false)
  snap.runs=[active]
  assert.equal((await x.read(opt)).autonomous,true)
  await x.tokens(8000)
  assert.equal((await x.read(opt)).locked,true)
  for(const change of [{events:[{op:'pause',at:new Date(x.opt.now).toISOString()},{op:'resume'}]},
      {paused:true},{scope:'stage'},{mode:'interactive'},{execution:{}},{criteria:[]},{map:'220'},{status:'accepted'}]){
    snap.runs=[{...active,...change}]
    assert.equal((await x.read(opt)).autonomous,false)
    await assert.rejects(saveCodexHandoff(x.root,x.id,'Validate scope and owner',opt))
  }
  snap.runs=[active]
  assert.equal((await x.read(opt)).autonomous,true)
  await x.append('response_item',userText('仅暂停其他地图 #83'))
  assert.equal((await x.read(opt)).autonomous,true)
  await x.append('response_item',userText('等一下，为什么没有上下文预警和自动交接'))
  assert.equal((await x.read(opt)).autonomous,false)
  await assert.rejects(saveCodexHandoff(x.root,x.id,'Validate scope after stop',opt))
})
test('global pressure: a new instruction cannot carry a direct grant to a different task',async t=>{
  const map=await fixture(t,{composer:true,text:factoryOrder})
  await map.append('response_item',userText('仅暂停地图 #0219'))
  assert.equal((await map.read()).intent,'stop')
  for(const change of ['撤销','先别','改做 #218','换到 #300 地图','改为只做 #220','撤回']){
    const x=await fixture(t,{composer:true,text:'完全自主，静默输入，持续推进本次任务，直到完成。'})
    await x.tokens(8000)
    assert.equal((await x.read()).autonomous,true)
    await x.append('response_item',userText(change))
    assert.equal((await x.read()).autonomous,false,change)
  }
})
test('direct autonomous instruction survives task details, stops on withdrawal',async t=>{
  const x=await fixture(t,{composer:true,text:'开始模型训练。继续自主推进，直到验收。策略由模型学习。'})
  await x.tokens(8000)
  assert.equal((await x.read()).locked,true)
  await x.append('response_item',userText('暂停交接'))
  assert.equal((await x.read()).autonomous,false)
  for(const text of ['是否继续自主推进，直到验收？','不要继续自主推进，直到验收。','暂停交接。继续自主推进，直到验收。']){
    const y=await fixture(t,{composer:true,text})
    await y.tokens(8000)
    assert.equal((await y.read()).autonomous,false)
  }
})
const ordinaryOrder='核对本地清单，只读，有问题先跟我确认。'
for(const order of ['继续自主推进，直到验收。',factoryOrder,ordinaryOrder])
for(const interrupted of [false,true])
test('official app-server transfer is unique, scoped, and requires exact receiver and claim: '+order+interrupted,async t=>{
  const {dispatchServer}=await import('./v4/pressure-server.mjs')
  const x=await fixture(t,{composer:true,text:order})
  const owner='codex-'+createHash('sha256').update(x.id).digest('hex')
  const active={...run,map:'219',target:{kind:'map',number:219,parent:null},status:'running',
    runId:'map-219',head:project.head,nodes:['verified'],
    criteria:[{id:'t',text:'#220 原始需求',status:'running',blockedBy:[],counters:[{status:'passed'}]}],
    execution:{t:{owner,phase:'running',head:project.head,revision:2,workspace:'b'.repeat(64),executor:'codex-'+'c'.repeat(64)}}}
  active.events=[]
  const snap={...project,projectId:intakeProject,runs:[active,{...active,map:'300',runId:'map-300',target:{kind:'map',number:300,parent:null}}]}
  if(order===factoryOrder) x.opt.adapter={readFactory:async()=>snap,checkDispatchTarget:async()=>{}}
  if (order===ordinaryOrder) {
    await x.append('turn_context',{turn_id:x.turn_id,model:'test',approval_policy:'untrusted',
      sandbox_policy:{type:'read-only',network_access:false}})
    const replies=[{questionItemId:'q',question:'要停止还是继续？',answer:'核对第二列'}]
    await x.append('response_item',userText('<send_user_message_question_reply>\n'+JSON.stringify(replies)+'\n</send_user_message_question_reply>'))
    await x.append('response_item',userText('输出用中文。'))
    const action=cmd=>x.event({type:'item_completed',turn_id:x.turn_id,item:{type:'CommandExecution',
      command:['pwsh','-Command',cmd],cwd:pathToFileURL(x.root).href,source:'unified_exec_startup',
      status:'completed',exit_code:0,aggregated_output:'private result'}})
    for(let n=1;n<=8;n++)await action('Get-Content ledger/'+n+'.csv')
    await action('Get-Content ../private.txt')
    await action('Get-Content local.txt; echo private')
    await x.append('response_item',{type:'message',role:'assistant',phase:'commentary',content:[
      {type:'output_text',text:'Checked through 8.csv'}]})
    await action("Get-Content -LiteralPath 'ledger/11.csv' -TotalCount 64")
    await x.event({type:'item_completed',turn_id:randomUUID(),item:{type:'CommandExecution',status:'failed'}})
  }
  const transport=interrupted ? await resumeInterrupted(x) : x.turn_id
  await x.tokens(8000)
  const serverTurn=randomUUID()
  let target, prompt
  const calls=[]
  const rpc=async (method,args)=>{
    calls.push(method)
    if(method==='thread/read') return {thread:{id:x.id,cwd:x.root,model:'sample',modelProvider:'provider',
      ...(order===ordinaryOrder && {projectId:'project-42'})}}
    if(method==='thread/start'){
      if(order===ordinaryOrder){
        assert.equal(args.projectId,'project-42')
        assert.equal(args.sandbox,'read-only')
        assert.equal(args.approvalPolicy,'untrusted')
      }
      target=randomUUID()
      return {thread:{id:target,cwd:x.root,projectId:args.projectId},cwd:x.root,model:'sample',modelProvider:'provider',approvalPolicy:args.approvalPolicy,
        sandbox:{type:'readOnly',networkAccess:false}}
    }
    assert.equal(method,'turn/start')
    assert.equal(args.threadId,target)
    prompt=args.input[0].text
    return {turn:{id:serverTurn}}
  }
  const send=()=>dispatchServer(x.root,x.id,transport,rpc,x.opt)
  if (order===factoryOrder && interrupted) {
    let checks=0
    x.opt.adapter.checkDispatchTarget=async()=>{if(++checks===4)throw Error('offline before dispatch')}
    await assert.rejects(send(),/offline before dispatch/)
    assert.equal(calls.includes('thread/start'),false)
  }
  await Promise.all([send(),send()])
  if(interrupted) {
    const nextTurn=await resumeInterrupted(x)
    await x.tokens(8100)
    assert.equal(await dispatchServer(x.root,x.id,nextTurn,rpc,x.opt),'inactive')
  }
  assert.equal(calls.filter(m=>m==='thread/start').length,1)
  assert.equal(calls.filter(m=>m==='turn/start').length,1)
  assert.equal((await x.read(x.opt)).monitoring,true)
  const y=await fixture(t,{existingHome:x.home,text:prompt,sessionId:target,serverTurn})
  if(interrupted) await resumeInterrupted(y)
  y.opt.adapter=x.opt.adapter
  await y.tokens(100)
  assert.equal((await y.read()).autonomous,false)
  const file=prompt.match(/handoff\/([^\n]+\.md)/)[1]
  const {serverClaim}=await import('./v4/codex-pressure.mjs')
  const sha256=prompt.match(/SHA-256 ([a-f0-9]{64})/)[1]
  const submit={sha256,verified:'verified source',next:'continue task'}
  await assert.rejects(serverClaim(y.root,y.id,submit,y.opt),/inspection/)
  if(order===factoryOrder){
    active.paused=true
    await assert.rejects(serverClaim(y.root,y.id,{sha256},y.opt))
    delete active.paused
    active.registrations=[{criterion:'t',kind:'test',status:'pending',proof:'private'}]
    const info=await serverClaim(y.root,y.id,{sha256},y.opt)
    assert.deepEqual(info.handoff.unresolvedRegistrations,[{criterion:'t',kind:'test',status:'pending'}])
    await assert.rejects(serverClaim(y.root,y.id,{sha256,verified:'verified source',next:'continue task'},y.opt),/Pending factory/)
    active.registrations=[]
  }
  const verify=await serverClaim(y.root,y.id,{sha256},y.opt)
  assert.match(prompt,/只读等待/)
  assert.doesNotMatch(prompt,/有未决写入(?:时停下|即停)/)
  assert.match(verify.sourceState.instruction,/只读等待/)
  assert.match(prompt,/无需用户再输入/)
  assert.equal(verify.source,x.id)
  assert.equal(verify.status,'verified')
  if(order===factoryOrder){
    assert.equal(verify.handoff.map,'219')
    assert.equal(verify.handoff.revision,2)
    assert.deepEqual(verify.handoff.activeWorkers,['t'])
    assert.equal(verify.handoff.paused,false)
    assert.equal(verify.handoff.sourceWrites,'locked')
  }
  if(interrupted || order===ordinaryOrder || order===factoryOrder) {
    await y.event({type:'item_completed',turn_id:(await y.read()).turn,item:{type:'McpToolCall',server:'deck-sidebar-probe',
      status:'completed',tool:'deck_handoff_claim',arguments:{sha256},result:{structuredContent:verify}}})
  }
  if(!interrupted && order===factoryOrder) {
    y.turn_id=await retryTurn(y,{trigger:null,error:null,text:'补查原交接状态，按原范围核验并认领。SHA-256 '+sha256})
    const repeat=await serverClaim(y.root,y.id,{sha256},y.opt)
    assert.equal(repeat.status,'verified')
    await y.event({type:'item_completed',turn_id:y.turn_id,item:{type:'McpToolCall',server:'deck-sidebar-probe',
      status:'completed',tool:'deck_handoff_claim',arguments:{sha256},result:{structuredContent:repeat}}})
  }
  if(!interrupted && order!==factoryOrder && order!==ordinaryOrder) {
    await retryTurn(y,{trigger:null,error:null,text:'补查原交接状态，按原范围核验并认领。SHA-256 '+sha256})
    await assert.rejects(serverClaim(y.root,y.id,{sha256},y.opt),/No matching active recipient/)
    return
  }
  assert.equal((await y.read()).autonomous,false)
  const args={sha256,verified:'verified source',next:'continue task'}
  if(order===ordinaryOrder){
    const item={type:'FileChange',id:'edit-1'}
    const turn_id=(await x.read()).turn
    await x.event({type:'item_started',turn_id,item})
    const waiting=await serverClaim(y.root,y.id,{sha256},y.opt)
    assert.equal(waiting.sourceState.inFlight,1)
    assert.equal(waiting.sourceState.nextAction,'wait-and-recheck')
    await y.event({type:'item_completed',turn_id:(await y.read()).turn,item:{type:'McpToolCall',server:'deck-sidebar-probe',
      status:'completed',tool:'deck_handoff_claim',arguments:{sha256},result:{structuredContent:waiting}}})
    await assert.rejects(serverClaim(y.root,y.id,args,y.opt),/in flight/)
    await x.event({type:'item_completed',turn_id,item:{...item,status:'completed'}})
    const cold=await import('./v4/codex-pressure.mjs?restart='+randomUUID())
    await assert.rejects(cold.serverClaim(y.root,y.id,args,y.opt),/inspection/)
    const refreshed=await cold.serverClaim(y.root,y.id,{sha256},y.opt)
    assert.equal(refreshed.sourceState.nextAction,'verify-scope')
    assert.equal(refreshed.sourceState.inFlight,0)
    await y.event({type:'item_completed',turn_id:(await y.read()).turn,item:{type:'McpToolCall',server:'deck-sidebar-probe',
      status:'completed',tool:'deck_handoff_claim',arguments:{sha256},result:{structuredContent:refreshed}}})
  }
  await assert.rejects(serverClaim(y.root,y.id,{...args,sha256:'0'.repeat(64)},y.opt))
  if(order===ordinaryOrder){
    args.verified='已核对来源及任务。'.repeat(700)
    await assert.rejects(serverClaim(y.root,y.id,{...args,next:'查'.repeat(20000)},y.opt),/receipt too large/)
  }
  const results=await Promise.allSettled([1,2].map(()=>serverClaim(y.root,y.id,args,y.opt)))
  assert.equal(results.filter(r=>r.value?.status==='accepted').length,1)
  await assert.rejects(serverClaim(y.root,y.id,{sha256},y.opt),/Already claimed/)
  assert.equal((await y.read(y.opt)).autonomous,order!==ordinaryOrder)
  assert.equal((await y.read(y.opt)).relayEligible,true)
  if(order===ordinaryOrder){
    assert.match(prompt,/原交互/)
    assert.equal(verify.sourceRequest,ordinaryOrder)
    assert.equal(verify.latestUpdate,'核对第二列\n输出用中文。')
    assert.equal(verify.sourceState.sourceWrites,'locked')
    assert.equal(verify.sourceState.reason,'context_limit')
    assert.match(verify.sourceState.instruction,/无需等待来源会话/)
    assert.equal(verify.recentActivity.length,8)
    assert.equal(verify.recentActivity[0].file,'ledger/4.csv')
    const last=verify.recentActivity.at(-1)
    assert.deepEqual(last,{seq:last.seq,type:'CommandExecution',status:'completed',file:'ledger/11.csv'})
    assert.equal(verify.progress,undefined)
    assert.equal(verify.earlierReport.text,'Checked through 8.csv')
    assert.ok(verify.recentActivity.at(-2).seq<verify.earlierReport.seq && verify.earlierReport.seq<last.seq)
    assert.match(verify.sourceState.instruction,/认领后只读核对/)
    assert.equal(verify.recentActivity.at(-2).file,undefined)
    assert.doesNotMatch(JSON.stringify(verify.recentActivity),/private|Get-Content/)
    const accepted=results.find(r=>r.status==='fulfilled').value
    assert.equal(accepted.autonomous,false)
    const observed=await preflightHandoff(y.root,y.id,sha256,y.opt)
    assert.equal(observed.role,'recipient')
    assert.equal(observed.relayEligible,true)
    assert.equal(observed.autonomous,false)
    assert.equal(observed.verified,undefined)
    await assert.rejects(preflightHandoff(y.root,y.id,'0'.repeat(64),y.opt))
    const {serverAcceptance}=await import('./v4/codex-pressure.mjs')
    assert.equal(await serverAcceptance(x.root,x.id,x.turn_id,x.opt),'pending')
    await y.event({type:'item_completed',turn_id:(await y.read()).turn,item:{type:'McpToolCall',server:'deck-sidebar-probe',
      status:'completed',tool:'deck_handoff_claim',arguments:args,result:{structuredContent:accepted}}})
    assert.equal(await serverAcceptance(x.root,x.id,x.turn_id,x.opt),'accepted')
    const {pressureHook}=await import('./v4/pressure-hook.mjs')
    const input={session_id:x.id,cwd:x.root,turn_id:(await x.read()).turn,hook_event_name:'PreToolUse',tool_name:'Bash'}
    const opt={...x.opt,confirm:()=>serverAcceptance(x.root,x.id,x.turn_id,x.opt),
      launch:()=>assert.fail('monitor must never launch')}
    const blocked=await pressureHook(input,opt)
    assert.equal(blocked.hookSpecificOutput.permissionDecision,'deny')
    assert.match(blocked.hookSpecificOutput.permissionDecisionReason,/已确认接手/)
    assert.match((await pressureHook({...input,hook_event_name:'Stop'},opt)).systemMessage,/已确认接手/)
  }
  if(order===factoryOrder){
    const received=await preflightHandoff(y.root,y.id,sha256,y.opt)
    assert.equal(received.role,'recipient')
    assert.equal(received.autonomous,true)
    assert.equal(received.verified,undefined)
    assert.equal(received.sha256,sha256)
    await assert.rejects(preflightHandoff(y.root,y.id,'0'.repeat(64),y.opt))
    if(!interrupted) {
      const tool=(name,arguments_,structuredContent)=>y.event({type:'item_completed',turn_id:y.turn_id,
        item:{type:'McpToolCall',server:'deck-sidebar-probe',tool:name,arguments:arguments_,
          status:'completed',result:{structuredContent}}})
      await tool('deck_handoff_claim',args,results.find(r=>r.value?.status==='accepted').value)
      await tool('deck_context_pressure',{},await y.read(y.opt))
      const claimFile=join(y.root,'.scratch','handoff',file+'.claim')
      const claimBytes=await readFile(claimFile)
      await writeFile(claimFile,JSON.stringify({...JSON.parse(claimBytes),next:'changed next step'}))
      await assert.rejects(preflightHandoff(y.root,y.id,sha256,y.opt))
      await writeFile(claimFile,claimBytes)
      y.turn_id=await retryTurn(y,{trigger:null,error:null,text:'继续执行原任务直到验收。'})
      assert.equal((await preflightHandoff(y.root,y.id,sha256,y.opt)).autonomous,true)
    }
    active.paused=true
    await assert.rejects(preflightHandoff(y.root,y.id,sha256,y.opt))
    delete active.paused
  }
  await y.append('response_item',userText('停止所有任务'))
  await resumeInterrupted(y)
  assert.equal((await y.read(y.opt)).autonomous,false)
  await assert.rejects(serverClaim(y.root,y.id,{sha256},y.opt))
  await retryTurn(y,{trigger:null,error:null,text:prompt})
  assert.equal((await y.read(y.opt)).autonomous,false)
  const z=await fixture(t,{existingHome:x.home,text:prompt})
  assert.equal((await z.read()).autonomous,false)
  await assert.rejects(serverClaim(z.root,z.id,args,z.opt))
})
test('server dispatch never retries unknown delivery or sends after cancellation',async t=>{
  const {dispatchServer}=await import('./v4/pressure-server.mjs')
  for(const cancel of [false,true]){
    const x=await fixture(t,{composer:true,text:'继续自主推进，直到验收。'})
    await x.tokens(8010)
    let starts=0, sends=0
    const meta={cwd:x.root,model:'sample',modelProvider:'provider'}
    const rpc=async method=>{
      if(method==='thread/read') return {thread:{...meta,id:x.id}}
      if(method==='thread/start'){
        starts++
        if(cancel) await x.append('response_item',userText('暂停'))
        return {...meta,thread:{...meta,id:randomUUID()},sandbox:{type:'workspaceWrite',networkAccess:false},approvalPolicy:'on-request'}
      }
      sends++
      throw Error('timeout')
    }
    const send=()=>dispatchServer(x.root,x.id,x.turn_id,rpc,x.opt)
    await assert.rejects(send)
    await send()
    assert.equal(starts,1)
    assert.equal(sends,cancel?0:1)
  }
})
test('receiver retains approval routing and rejects broader workspace, network or policy before input',async t=>{
  const {dispatchServer}=await import('./v4/pressure-server.mjs')
  for(const change of ['root','network','approval','reviewer','temporary','none']){
    const x=await fixture(t,{composer:true,text:'只读检查报表'})
    await x.append('turn_context',{turn_id:x.turn_id,model:'test',approval_policy:'on-request',approvals_reviewer:'auto_review',
      sandbox_policy:{type:'workspace-write',network_access:false,writable_roots:[join(x.root,'data')],exclude_slash_tmp:true}})
    await x.tokens(8200)
    const meta={cwd:x.root,model:'sample',modelProvider:'provider'}
    let sent=0
    const rpc=async(method,args)=>{
      if(method==='thread/read')return {thread:{...meta,id:x.id}}
      if(method==='thread/start'){
        assert.equal(args.sandbox,'workspace-write')
        assert.equal(args.approvalPolicy,'on-request')
        assert.equal(args.approvalsReviewer,'auto_review')
        return {...meta,thread:{...meta,id:randomUUID()},approvalPolicy:change==='approval'?'never':args.approvalPolicy,
          approvalsReviewer:change==='reviewer'?'user':args.approvalsReviewer,
          sandbox:{type:'workspaceWrite',networkAccess:change==='network',excludeSlashTmp:change!=='temporary',
            writableRoots:[change==='root'?x.home:join(x.root,'data')]}}
      }
      sent++
      return {turn:{id:randomUUID()}}
    }
    const send=()=>dispatchServer(x.root,x.id,x.turn_id,rpc,x.opt)
    if(change==='none') assert.equal(await send(),'queued')
    else await assert.rejects(send,/scope mismatch/)
    assert.equal(sent,Number(change==='none'))
  }
})
test('native hook ignores excluded chats and runs the independent launcher at threshold',async t=>{
  const {pressureHook}=await import('./v4/pressure-hook.mjs')
  const x=await fixture(t)
  let launches=0
  const input={session_id:x.id,cwd:x.root,hook_event_name:'PreModelRequest',turn_id:x.turn_id}
  const opt={...x.opt,launch:async()=>{launches++;return 'queued'}}
  await x.tokens(8000)
  assert.deepEqual(await pressureHook(input,{...opt,excluded:[x.id]}),{})
  assert.deepEqual(await pressureHook({...input,turn_id:randomUUID()},opt),{})
  assert.match((await pressureHook(input,opt)).systemMessage,/queued/)
  assert.equal(launches,1)
})
for (const ordinary of [false,true])
test('exact local skill attachments preserve '+(ordinary?'ordinary':'managed')+' tasks, edits still revoke',async t=>{
  const x=await fixture(t,ordinary?{composer:true,text:'$diagnosing-bugs 请只读检查'}:{})
  const folder=join(x.home,'skills','diagnosing-bugs')
  await mkdir(folder,{recursive:true})
  const file=join(folder,'SKILL.md'), body='Stop and say so explicitly.\n'
  await writeFile(file,body)
  const attachment='<skill>\n<name>diagnosing-bugs</name>\n<path>'+file+'</path>\n'+body+'\n</skill>'
  await x.append('response_item',userText(attachment))
  await x.tokens(8000)
  assert.equal((await x.read()).locked,true)
  assert.equal((await x.read()).autonomous,!ordinary)
  await x.append('response_item',userText(attachment+'\n暂停'))
  assert.equal((await x.read()).relayEligible,false)
})
