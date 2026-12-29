import test from 'node:test'
import assert from 'node:assert/strict'
import {childChecks,boardLines,deploymentLines,unavailable} from './board-status.mjs'

const repo='org/project'
const repository={nameWithOwner:repo}
const page=(...nodes)=>({nodes,totalCount:nodes.length})
const target={number:1,kind:'map',parent:null}
function fixture(){
  const map={id:'A',number:1,state:'OPEN',repository,parent:null,labels:page({name:'wayfinder:map'}),
    assignees:page(),timelineItems:page(),blockedBy:page(),closedByPullRequestsReferences:page()}
  const child={...map,id:'B',number:2,parent:{id:'A',number:1,repository},state:'CLOSED',stateReason:'COMPLETED',
    labels:page({name:'wayfinder:task'}),assignees:page({login:'owner'})}
  map.subIssues=page(child)
  const criterion={id:'i2',text:'#2 child',status:'accepted',dependsOn:[],contributors:[],
    evidence:['spec','quality'].map(kind=>({kind,result:'pass',actor:kind}))}
  const run={map:'1',runId:'run',target,nodes:['A'],scope:'workflow',createdAt:'2025-01-01',head:'h',status:'running',
    criteria:[criterion],events:[{criterion:'i2',ticketNode:'B'}],execution:{i2:{phase:'accepted',integration:'sha'}},
    progressSummary:{rows:[{id:'i2',status:'accepted',revalidation:{state:'current'},prior:{}}],tasks:[{criteria:['i2'],proof:'done'}],
      counts:{implemented:1,tasks:1,historical:1,current:1,total:1}}}
  const snapshot={projectId:'p',head:'h',revision:3,runs:[run]}
  return {map,child,run,snapshot,read:()=>boardLines(repo,target,snapshot,map).join('\n')}
}

test('all closed, external merge and administrative closure never supply missing acceptance',()=>{
  const {child,snapshot,read}=fixture()
  snapshot.runs=[]
  child.stateReason='NOT_PLANNED'
  child.closedByPullRequestsReferences=page({url:'pr',state:'MERGED',mergeCommit:{oid:'external'}})
  const before=structuredClone(snapshot)
  assert.match(read(),/关闭 1\/1.*行政关闭.*@owner.*MERGED.*external.*当前验收与交付未知/s)
  assert.deepEqual(snapshot,before)
})
test('map criterion history survives stale code and reopening while dependency blocks',()=>{
  const {map,child,snapshot,read,run}=fixture()
  map.blockedBy=page(child)
  assert.match(read(),/#2 工厂 #1.*历史验收 1\/1.*本地验收 1\/1/)
  assert.doesNotMatch(read(),/等待/)
  child.timelineItems=page({createdAt:'2026-01-01'})
  assert.deepEqual(childChecks(snapshot,map,repo),[{number:2,current:false}])
  assert.match(read(),/#1 工厂 #1.*本地验收 \?\/1/)
  assert.match(read(),/等待 org\/project#2.*重开.*历史验收 1\/1.*本地验收 \?\/1/s)
  child.timelineItems=page()
  assert.deepEqual(childChecks(snapshot,map,repo),[{number:2,current:true}])
  run.criteria[0].sourceGaps=['review']
  assert.match(read(),/等待.*本地验收 \?\/1.*待复核 accepted review/s)
  snapshot.head='changed'
  assert.match(read(),/历史验收 1\/1.*本地验收 \?\/1/)
})
test('pagination and missing dependency pages stay unknown, conflicts cannot bind',()=>{
  const {map,child,read,snapshot}=fixture()
  map.subIssues.totalCount=9
  child.blockedBy=null
  assert.match(read(),/关闭数未知.*前置未知/s)
  child.parent.number=5
  assert.match(read(),/关系冲突/)
  const cached=unavailable(snapshot,repo,1,'限流')
  assert.ok(cached.readOnly)
  assert.match(cached.lines.join(' '),/限流.*当前验收未知.*历史验收 1\/1/)
})
test('deployment is distinct from integration, environment and timestamp stay attached',()=>{
  const rows=deploymentLines(page({commitOid:'other'},{commitOid:'sha',environment:'dev',
    latestStatus:{state:'FAILURE',createdAt:'yesterday'}}),new Set(['sha']))
  assert.equal(rows.length,2)
  assert.match(rows[1],/sha.*dev.*FAILURE.*yesterday/)
})

test('local overview never promotes a text-only mapping or missing evidence to current acceptance',async()=>{
  const {overviewRows}=await import('./host.mjs')
  const {run,snapshot}=fixture()
  assert.equal(overviewRows(snapshot)[1].counts.current,1)
  run.events=[]
  assert.equal(overviewRows(snapshot)[1].counts.current,null)
  run.events=[{criterion:'i2',ticketNode:'B'}]
  run.criteria[0].sourceGaps=['review']
  assert.equal(overviewRows(snapshot)[0].counts.current,null)
  assert.equal(overviewRows(snapshot)[1].first,'i2')
  assert.equal(overviewRows(snapshot)[1].counts.historical,1)
})

test('shared quality index masks old results and collapses overlapping ticket scopes in either order',async()=>{
  const {qualityIndex,overviewRows}=await import('./quality.mjs')
  const {snapshot,run}=fixture()
  for(const [change,status] of [[{},'passed'],[{paused:true},'paused'],[{head:'old'},'stale']]){
    const s={...snapshot,runs:[{...run,...change}]}
    assert.equal(qualityIndex(s)[0].state,status)
    assert.ok(overviewRows(s).every(row=>row.state===status))
  }
  for(const [change,state] of [[{status:'rework'},'failed'],[{blockedBy:['i1']},'blocked'],[{missing:['quality']},'pending']]){
    const s={...snapshot,runs:[{...run,criteria:[{...run.criteria[0],...change}]}]}
    assert.equal(qualityIndex(s)[0].state,state)
    assert.ok(overviewRows(s).every(row=>row.counts.current===null))
  }
  const own={...run,map:'2',target:{kind:'child',number:2,parent:1},nodes:['B','A']}
  for(const runs of [[own,run],[run,own]]){
    const s={...snapshot,runs}
    assert.deepEqual(qualityIndex(s).map(row=>row.state),['conflict'])
    assert.ok(overviewRows(s).every(row=>row.state==='conflict'&&row.counts.current===null))
  }
  run.progressSummary.counts.total=0
  assert.equal(qualityIndex(snapshot)[0].state,'unknown')
})

test('paused and incomplete runs remain distinct from absent records on every projection',async()=>{
  const {qualityIndex,overviewRows}=await import('./quality.mjs')
  const {run,snapshot,read}=fixture()
  run.paused=true
  assert.equal(qualityIndex(snapshot)[0].state,'paused')
  assert.ok(overviewRows(snapshot).every(row=>row.counts.current===null))
  assert.doesNotMatch(read(),/读取时本地验收 1\/1/)
  run.paused=false
  delete run.progressSummary
  assert.equal(qualityIndex(snapshot)[0].state,'unknown')
  assert.ok(overviewRows(snapshot).every(row=>row.counts.current===null))
  assert.equal(overviewRows(snapshot).length,2)
  assert.match(read(),/进度未知/)
})

test('execution and acceptance stay distinct after a worker commit on map 6',async()=>{
  const {overviewRows}=await import('./quality.mjs')
  const {run,snapshot}=fixture()
  run.head='previous'
  run.map='6'
  run.target={...run.target,number:6}
  run.criteria[0].text='#7 scope'
  run.criteria[0].status='stale'
  run.execution.i2={phase:'review',commit:'7'.repeat(40)}
  for (const phase of ['review','running','queued','waiting','blocked','rework']) {
    run.execution.i2.phase=phase
    const rows=overviewRows(snapshot)
    assert.deepEqual(rows.map(r=>r.number),[6,7])
    assert.ok(rows.every(r=>r.execution===phase && r.state==='stale' && r.counts.current===null))
  }
  run.paused=true
  assert.ok(overviewRows(snapshot).every(r=>r.execution==='paused'))
})

test('standalone and child gaps use the same snapshot without counting a parent twice or exporting retries',async()=>{
  const {qualityIndex,overviewRows}=await import('./quality.mjs')
  const {snapshot,run}=fixture()
  const item=run.criteria[0]
  Object.assign(item,{status:'ready',missing:['spec','quality'],sourceGaps:[]})
  run.progressSummary.rows[0].status='ready'
  run.progressSummary.counts.current=0
  run.schedule={steps:[{criterion:'i2',action:'register',reason:'pending',next:'read back once'}]}
  run.registrations=['h','old'].map(head=>({criterion:'i2',head,status:'pending',proof:head+'.log',retry:{secret:'do not export'}}))
  const standalone=structuredClone(run)
  Object.assign(standalone,{map:'3',runId:'solo',target:{kind:'standalone',number:3,parent:null},nodes:['C']})
  standalone.criteria[0].text='standalone'
  standalone.progressSummary.counts.implemented=null
  snapshot.runs.push(standalone)
  const before=structuredClone(snapshot)
  const [map,child,solo]=overviewRows(snapshot)
  assert.deepEqual(qualityIndex(snapshot).map(e=>e.number),[2,3])
  assert.deepEqual(map.details,child.details)
  assert.equal(map.counts.total,1)
  assert.equal(solo.counts.implemented,null)
  for(const row of [map,child,solo]){
    assert.equal(row.counts.current,0)
    assert.equal(row.counts.historical,1)
    assert.deepEqual(row.details[0].missing,['spec','quality'])
    assert.equal(row.details[0].pending.length,1)
    assert.match(JSON.stringify(row),/h\.log/)
    assert.doesNotMatch(JSON.stringify(row),/old\.log|secret|retry/)
  }
  assert.deepEqual(snapshot,before)
  snapshot.head='changed'
  for(const row of overviewRows(snapshot)){
    assert.equal(row.counts.current,null)
    assert.equal(row.counts.historical,1)
    assert.equal(row.details[0].pending.length,0)
    assert.equal(row.details[0].recheck,true)
  }
})

test('a legacy snapshot preserves history and calls for a refresh before showing current counts',async()=>{
  const {overviewRows}=await import('./quality.mjs')
  const {snapshot,run}=fixture()
  delete run.progressSummary.rows[0].revalidation
  for(const row of overviewRows(snapshot)){
    assert.equal(row.state,'unknown')
    assert.equal(row.counts.current,null)
    assert.equal(row.counts.historical,1)
    assert.equal(row.details[0].action,'refresh')
  }
})

test('a reopened child invalidates its map while a verified sibling keeps its own count',()=>{
  const {snapshot,run,map,child,read}=fixture()
  const sibling={...child,id:'C',number:3}
  map.subIssues=page(child,sibling)
  run.criteria.push({...run.criteria[0],id:'i3',text:'#3 sibling'})
  run.events.push({criterion:'i3',ticketNode:'C'})
  run.progressSummary.rows.push({...run.progressSummary.rows[0],id:'i3'})
  run.progressSummary.tasks.push({criteria:['i3'],proof:'done'})
  run.progressSummary.counts={implemented:2,tasks:2,historical:2,current:2,total:2}
  child.timelineItems=page({createdAt:'2026-01-01'})
  assert.deepEqual(childChecks(snapshot,map,repo),[{number:2,current:false},{number:3,current:true}])
  assert.match(read(),/#1 工厂 #1.*本地验收 \?\/2/)
  assert.match(read(),/#2 工厂 #1.*本地验收 \?\/1/)
  assert.match(read(),/#3 工厂 #1.*本地验收 1\/1/)
  map.subIssues=page(sibling)
  assert.equal(childChecks(snapshot,map,repo)[0].current,false)
})

test('pending integration review preserves history but does not show complete on either row',async()=>{
  const {overviewRows}=await import('./quality.mjs')
  const {run,snapshot}=fixture()
  run.schedule={steps:[{criterion:'i2',action:'review',reason:'integration',kinds:['quality']}]}
  for(const row of overviewRows(snapshot)){
    assert.equal(row.state,'pending')
    assert.equal(row.counts.current,null)
    assert.equal(row.counts.historical,1)
    assert.equal(row.blocked,1)
    assert.deepEqual(row.details[0].roles,['quality'])
  }
})

test('a child run stays visible through a map without a local run, unless its parent was reopened',()=>{
  const {map,child,run,snapshot,read}=fixture()
  child.parent={...map,subIssues:undefined}
  Object.assign(run,{map:'2',target:{kind:'child',number:2,parent:1},nodes:['B','A']})
  assert.match(boardLines(repo,run.target,snapshot,child).join('\n'),/本地验收 1\/1/)
  assert.match(read(),/#2 工厂 #2.*本地验收 1\/1/)
  assert.match(boardLines(repo,target,snapshot,map,new Set(),undefined,(_,en)=>en).join('\n'),/Local acceptance at read time 1\/1/)
  map.timelineItems=page({createdAt:'2026-01-01'})
  assert.match(read(),/#2 工厂 #2.*本地验收 \?\/1/)
  map.timelineItems=undefined
  assert.match(read(),/#2 工厂 #2.*本地验收 \?\/1/)
  map.timelineItems=page()
  map.id='wrong'
  assert.match(read(),/#2 工厂 #2.*本地验收 \?\/1/)
})

for(const own of [true,false])test('direct child and map agree after a parent reopens, child run='+own,()=>{
  const {map,child,run,snapshot,read}=fixture()
  const direct={number:2,kind:'child',parent:1}
  if(own)Object.assign(run,{map:'2',target:direct,nodes:['B','A']})
  for(const [history,expected] of [[page(),'1/1'],[page({createdAt:'2026-01-01'}),'?/1'],[undefined,'?/1']]){
    map.timelineItems=history
    child.parent={...map,subIssues:undefined}
    assert.ok(read().split('\n').some(l=>l.startsWith('#2 工厂')&&l.includes('本地验收 '+expected)))
    for(const en of [true,false]){
      const lines=boardLines(repo,direct,snapshot,child,new Set(),[],en?(_,s)=>s:undefined)
      assert.ok(lines.some(l=>l.includes((en?'Local acceptance at read time ':'本地验收 ')+expected)),lines.join('\n'))
    }
  }
})

test('a same-revision evidence gap or stale observation invalidates an earlier positive child check',()=>{
  const {map,run,snapshot}=fixture()
  const check=()=>childChecks(snapshot,map,repo)[0].current
  assert.equal(check(),true)
  run.criteria[0].sourceGaps=['review']
  assert.equal(check(),false)
  run.criteria[0].sourceGaps=[]
  run.criteria[0].status='stale'
  assert.equal(check(),false)
  run.criteria[0].status='ready'
  run.progressSummary.rows[0].status='ready'
  run.progressSummary.counts.current=0
  assert.equal(check(),true)
})

test('reopened parent masks the child in the bilingual snapshot as well',()=>{
  const {map,read,snapshot}=fixture()
  map.timelineItems=page({createdAt:'2026-01-01'})
  assert.match(read(),/#2 工厂 #1.*本地验收 \?\/1/)
  const en=boardLines(repo,target,snapshot,map,new Set(),undefined,(_,english)=>english).join('\n')
  assert.match(en,/#2 Factory #1.*Local acceptance at read time \?\/1/)
  assert.doesNotMatch(en,/[\u4e00-\u9fff]/)
})
