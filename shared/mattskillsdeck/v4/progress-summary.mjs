import {createHash} from 'node:crypto'
import {verificationIndex} from './improvement-version.mjs'
import {verificationPlan} from './acceptance-gate.mjs'

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const controls=new Set(['counter','evidence','progress'])
function mappings(run){
  const table=new Map()
  for(const e of run.events){
    if(e.op==='revise') for(const id of e.affected)table.delete(id)
    if(e.op==='progress'&&!e.reverify&&['ready','running'].includes(e.state))table.set(e.criterion,e.inputs)
  }
  return table
}

// Store only module digests bound to the workspace scan, plus one digest
// for the rest. A changed unclassified file prevents partial reuse.
export function capture(run,inventory){
  const names=new Set([...mappings(run).values()].flatMap(m=>[...m?.modules??[],...m?.unrelated??[]]))
  const rest=Object.entries(inventory).filter(([key])=>!names.has(key))
  const modules=Object.fromEntries([...names].map(k=>[k,inventory[k]??null]))
  return {modules,rest:digest(rest)}
}

function index(run,basis,head){
  const map=mappings(run)
  const checks=[]
  const context=Object.fromEntries(run.criteria.map(item=>{
    const id=item.id, inputs=map.get(id)
    checks.push({id,criteria:[id],runner:'test',stage:'test',method:'test',host:'shared',
      scenario:item.text,expected:'pass',evidence:item.needs,originals:[{criterion:id,method:'test'}],sources:[]})
    return [id,{modules:inputs?.modules,resources:basis?.modules,inputDependencies:inputs?.dependencies,
      config:{strategy:run.strategy,mode:run.mode},acceptance:item.counters.map(c=>JSON.stringify([c.caseId,c.input,c.expected]))}]
  }))
  return verificationIndex({projectId:run.events[0].requestId,head},run,checks,context,[])
}

function remember(run,item,entry){
  run.acceptanceHistory.set(item.id,{id:item.id,text:item.text,head:entry.version,
    revision:entry.command.revision+1,proofs:item.evidence.map(e=>({kind:e.kind,proof:e.proof,actor:e.actor}))})
}

export function progressTracker(inventory,verified,damaged){
  const bases=new Map()
  const results=new Map()
  function transition(run,head,basis){
    const previous=bases.get(run)
    const valid=previous&&basis&&previous.rest===basis.rest&&[...mappings(run).values()].filter(Boolean).length===run.criteria.length
    const before=valid?index(run,previous,run.head):null
    const after=index(run,basis,head)
    const impact=verificationPlan(before,after)
    const carry=new Set()
    for(const row of impact){
      const item=run.criteria.find(i=>i.id===row.id)
      row.inputs=row.changed.map(key=>[key,before?.checks.find(c=>c.id===row.id)?.inputs[key],after.checks.find(c=>c.id===row.id)?.inputs[key]])
      row.previous=run.head
      const approved=basis?.approved?.includes(item.id)
      if(!approved&&item.status==='accepted'){
        row.type='unknown'
        row.gaps.push('缺少可核验原始证据，重新取证')
      }
      if(approved&&row.type==='unaffected'&&item.status==='accepted'&&
        item.needs.every(k=>!['codex','dsh'].includes(k)&&item.evidence.some(e=>e.kind===k&&e.result==='pass'&&!e.unverified&&e.proof))&&
        item.counters.length&&item.counters.every(c=>c.status==='passed'))carry.add(item.id)
    }
    // A dependent may not outlive a prerequisite that requires fresh evidence.
    for(let n=carry.size;n>0;n--){
      const size=carry.size
      for(const i of run.criteria)if(i.dependsOn.some(id=>!carry.has(id)))carry.delete(i.id)
      if(size===carry.size)break
    }
    for(const row of impact)if(!carry.has(row.id)||!results.get(run).has(row.id))results.get(run).set(row.id,row)
    return carry
  }
  return {
    before(run,entry){
      if(!results.has(run))results.set(run,new Map())
      const changed=run.head!==entry.version&&controls.has(entry.command.op)
      if(changed)return transition(run,entry.version,entry.basis)
    },
    after(run,entry){
      if(entry.basis)bases.set(run,entry.basis)
      else if(controls.has(entry.command.op)&&entry.format<8)bases.delete(run)
      if(!run.acceptanceHistory)run.acceptanceHistory=new Map()
      const item=run.criteria.find(i=>i.id===entry.command.criterion)
      if(entry.command.op==='evidence'&&item?.status==='accepted'&&entry.format>=3&&entry.acceptance&&
        item.evidence.every(e=>!e.unverified)&&item.counters.every(c=>c.status==='passed')){
        remember(run,item,entry)
        results.get(run).delete(item.id)
      }
    },
    finish(run,head){
      const approved=verified(run)
      const carry=run.head===head?null:transition(run,head,{...capture(run,inventory),approved})
      if(!carry){
        const invalid=new Set()
        for(const item of run.criteria){
          const broken=damaged(run,item)
          if(item.status==='accepted'&&(broken||item.evidence.some(e=>e.head!==head)&&!approved.includes(item.id))){
            results.get(run).set(item.id,{type:'unknown',inputs:[],paths:[],gaps:['原始凭据缺失或内容变化，按原方法复测']})
            invalid.add(item.id)
            item.status='stale'
            item.evidence=[]
            item.missing=[...item.needs]
            for(const c of item.counters)if(c.status==='passed')c.status='pending'
          }
        }
        // Traverse descendants even when display order is not topological.
        for(const id of invalid)for(const item of run.criteria){
          if(!item.dependsOn.includes(id))continue
          invalid.add(item.id)
          if(item.status==='accepted')item.status='blocked'
        }
      }
      run.impacts=results.get(run)
      return carry
    }
  }
}

// Project only gated results. A plan condition has no separate input manifest,
// so the narrowest provable scope is its owning criterion.
function revalidation(run,rows,plan){
  const downstream=new Map(rows.map(r=>[r.id,new Set()]))
  for(const row of rows){
    const ancestors=new Set(row.blocked)
    for(const path of row.impact?.paths??[])for(const id of path)if(id!==row.id)ancestors.add(id)
    for(const id of ancestors){
      downstream.get(id)?.add(row.id)
      for(const parent of rows.find(r=>r.id===id)?.blocked??[])ancestors.add(parent)
    }
  }
  for(const row of rows){
    const {id,prior,status,impact,issues}=row
    const item=run.criteria.find(c=>c.id===id)
    const reasons=new Set([...impact?.changed??[],...impact?.gaps??[],...issues.map(i=>i.reason)])
    let uncertain=impact?.type==='unknown'
    for(const request of run.schedule.requests){
      if(!request.check.criteria.includes(id) || request.status==='passed')continue
      const delta=request.impact
      for(const key of delta?.changed??[])reasons.add(key)
      for(const gap of delta?.gaps??[])reasons.add(gap)
      if(delta?.type==='unknown')uncertain=true
    }
    for(const parent of row.blocked)reasons.add('dependency:'+parent)
    for(const [op,key,revision] of row.triggers)reasons.add(op+':'+key+'@'+revision)
    const state=status==='accepted'?'current':status==='rework'?'failed':!prior?'unaccepted':
      uncertain?'unknown':'recheck'
    const redo=plan.filter(p=>p.criteria.includes(id))
    row.revalidation={state,downstream:[...downstream.get(id)],reasons:[...reasons],redo,
      conditions:item.plan?.conditions?.map(c=>({id:c.id,checks:c.checks.map(k=>k.id)}))??null}
  }
}

export function summarize(run,head){
  for(const item of run.criteria)if(item.status==='accepted'&&item.evidence.every(e=>e.head===head)){
    const revision=Math.max(...item.evidence.map(e=>e.revision))
    run.impacts.delete(item.id)
    remember(run,item,{version:head,command:{revision:revision-1}})
  }
  const {acceptanceHistory:history,impacts}=run
  delete run.acceptanceHistory
  delete run.impacts
  const rows=[]
  const tasks=new Map()
  const plan=new Map()
  const level=new Map()
  function depth(i){
    if(!level.has(i.id))level.set(i.id,1+Math.max(0,...i.dependsOn.map(id=>depth(run.criteria.find(c=>c.id===id)))))
    return level.get(i.id)
  }
  // Promotion grants future work. It never reclassifies planning notes as delivery.
  const execution = run.scope==='stage' ? [] :
    run.events.slice(run.events.findLastIndex(event=>event.op==='promote')+1).filter(e=>!e.reverify)
  for(const i of run.criteria){
    const id=i.id, prior=history.get(id), impact=impacts.get(id)
    const implementation=execution.findLast(e=>e.criterion===id&&e.op==='progress'&&e.state==='ready'&&!e.unverified)
    const task=execution.findLast(e=>e.criterion===id&&e.op==='progress'&&e.task)?.task??id
    if(!tasks.has(task))tasks.set(task,{id:task,criteria:[],proof:!implementation?.task||implementation.task===task?implementation?.note:undefined})
    if(implementation&&(!implementation.task||implementation.task===task))tasks.get(task).proof=implementation.note
    tasks.get(task).criteria.push(id)
    const gated=run.schedule.gate?.find(g=>g.criterion===id)
    const row={id,task,status:i.status,prior,impact,head,blocked:i.blockedBy,issues:gated?.issues??[],
      triggers:run.events.filter(e=>prior&&e.revision>prior.revision&&(e.affected?.includes(id)||e.criterion===id)).map(e=>[e.op,e.caseId??e.action??e.kind??e.state??e.op,e.revision])}
    rows.push(row)
    if(i.status==='accepted')continue
    if(gated?.issues.length&&!i.missing.length)for(const issue of gated.issues){
      if(!run.schedule.requests.some(r=>r.id===issue.id))plan.set('issue:'+id+':'+issue.id,{method:issue.reason,criteria:[id],level:depth(i),blocked:i.blockedBy})
    }
    const branch=prior && i.blockedBy.length
    const missing=branch ? i.needs : i.missing
    for(const method of [...missing,...i.counters.filter(c=>branch||c.status!=='passed').map(c=>'counter:'+c.caseId)]){
      plan.set(JSON.stringify([id,method]),{method,criteria:[id],level:depth(i),blocked:i.blockedBy})
    }
  }
  for(const r of run.schedule.requests){
    if(r.status==='passed'&&!rows.some(row=>row.issues.some(issue=>issue.id===r.id)))continue
    const criteria=r.check.criteria
    const affected=run.criteria.filter(i=>criteria.includes(i.id))
    for(const id of criteria)for(const o of r.check.originals)if(o.criterion===id)plan.delete(JSON.stringify([id,o.method]))
    plan.set(r.id,{requestId:r.id,checkId:r.check.id,method:r.check.method,criteria,level:Math.max(...affected.map(depth)),
      blocked:[...new Set(affected.flatMap(i=>i.blockedBy))],evidence:r.check.evidence,host:r.check.host})
  }
  revalidation(run,rows,[...plan.values()])
  run.progressSummary=JSON.parse(JSON.stringify({rows,tasks:[...tasks.values()],removed:[...history.values()].filter(i=>!rows.some(r=>r.id===i.id)),
    plan:[...plan.values()].sort((a,b)=>a.level-b.level),
    counts:{implemented:[...tasks.values()].filter(t=>t.proof).length,tasks:tasks.size,
      historical:rows.filter(r=>r.prior).length,current:rows.filter(r=>r.status==='accepted').length,total:rows.length}}))
}
