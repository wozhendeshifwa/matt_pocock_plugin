import {criterionDetail,criterionDisclosure,remoteRecheck} from './criterion-detail.mjs'
const ticket=c=>Number(/^#([1-9]\d*)(?:\s|$)/.exec(c.text.trim())?.[1])||null
const priority=['conflict','failed','paused','blocked','stale','unknown','pending','passed']
export function qualityState(snapshot,run,c){
  if(run.paused||run.status==='paused')return 'paused'
  if(!run.target||!run.nodes?.[0]||!run.progressSummary||!c)return 'unknown'
  if(run.head!==snapshot.head||c.status==='stale'||c.sourceGaps?.length)return 'stale'
  if(c.status==='rework'||c.counters?.some(x=>x.status==='failed')||c.evidence?.some(e=>e.result==='fail'))return 'failed'
  if(c.blockedBy?.length)return 'blocked'
  if(run.target.kind==='map'&&ticket(c)&&!run.events.some(e=>e.criterion===c.id&&e.ticketNode))return 'unknown'
  if(c.status!=='accepted'||c.missing?.length)return 'pending'
  const summary=run.progressSummary
  const row=summary.rows.find(r=>r.id===c.id)
  if(!(summary.counts.total>0 && row?.status==='accepted' && row.revalidation?.state==='current'))return 'unknown'
  return run.schedule?.steps?.some(s=>s.criterion===c.id && s.action==='review' && s.reason==='integration')?'pending':'passed'
}

// Each criterion belongs to exactly one run. A map aggregate is not another ticket.
function collect(snapshot){
  const entries=[]
  const owners=new Map()
  for(const run of snapshot.runs){
    const parent=run.target?.parent??null
    for(const c of run.criteria.length?run.criteria:[null]){
      const child=run.target?.kind==='map'&&c?ticket(c):null
      const number=child||Number(run.map)
      const entry={run,c,number,child,parent:child?Number(run.map):parent,state:qualityState(snapshot,run,c)}
      entries.push(entry)
      const old=owners.get(number)
      if(!old)owners.set(number,entry)
      else if(old.run!==run||child||old.child)old.state=entry.state='conflict'
    }
  }
  for(const e of entries)if(owners.get(e.number)?.state==='conflict')e.state='conflict'
  return entries
}

export function qualityIndex(snapshot){
  const entries=collect(snapshot)
  const conflicts=new Set()
  return entries.filter(entry=>{
    if(entry.state!=='conflict')return true
    entry.state='conflict'
    if(conflicts.has(entry.number))return false
    conflicts.add(entry.number)
    return true
  })
}

// Execution belongs to a worker or coordinator. Acceptance belongs to
// the revision being checked. A new checkout can invalidate only the latter.
function executionPhase(run, entries, state) {
  if (state==='conflict') return 'unknown'
  if (run.paused || run.status==='paused') return 'paused'
  const phases=entries.map(({c})=>run.execution?.[c?.id]?.phase ?? c?.status)
  return ['stopPending','running','queued','review','rework','waiting','blocked'].find(p=>phases.includes(p)) ??
    (phases.every(p=>p==='accepted') ? 'accepted' : phases.includes('ready') ? 'ready' : 'unknown')
}

export function overviewRows(snapshot){
  const entries=collect(snapshot)
  const rows=[]
  for(const run of snapshot.runs){
    const summary=run.progressSummary
    if(!run.target)continue
    const all=entries.filter(e=>e.run===run)
    if(!all.length)continue
    const details=new Map(all.map(e=>[e,criterionDetail(snapshot,e)]))
    function append(number,parent,subset,counts){
      const state=priority.find(s=>subset.some(e=>e.state===s))||'unknown'
      const first=subset.find(e=>e.state===state)
      const uncertain=subset.some(e=>['conflict','unknown','stale','paused'].includes(e.state)||
        e.c?.status==='accepted'&&e.state!=='passed')
      const passed=subset.filter(e=>e.state==='passed').length
      rows.push({number,parent,paused:run.paused,state,
        details:state==='conflict'?[]:subset.map(e=>details.get(e)).filter(Boolean),
        counts:{...counts,current:uncertain||!counts.total||counts.current!==passed?null:passed},
        execution:executionPhase(run,subset,state),first:first?.c?.id,blocked:subset.length-passed})
    }
    append(run.target.number,run.target.parent,all,summary?.counts??{})
    for(const entry of all.filter(e=>e.child)){
      const row=summary?.rows.find(r=>r.id===entry.c.id)
      const task=summary?.tasks.find(t=>t.criteria.includes(entry.c.id))
      if(!row||!task)append(entry.number,entry.parent,[entry],{})
      else append(entry.number,entry.parent,[entry],{implemented:Number(!!task.proof),tasks:1,
        historical:Number(!!row.prior),current:Number(row.status==='accepted'),total:1})
    }
  }
  return rows.filter((row,i)=>row.state!=='conflict'||!rows.slice(0,i).some(r=>r.number===row.number&&r.parent===row.parent))
}

export function qualityLabel(t,state){
  return ({
    conflict:t('归属冲突','Conflicting ownership'),failed:t('失败','Failed'),paused:t('暂停','Paused'),
    blocked:t('阻塞','Blocked'),stale:t('当前版本待复验','Recheck current version'),unknown:t('证据不全','Unverified'),
    pending:t('待验证','Pending'),passed:t('本地通过','Locally passed'),absent:t('未进入工厂','Not in factory')
  })[state]
}

export function qualityView(React){
  const h=React.createElement
  return function Quality({t,snapshot,selection,unavailable,onPlan,remote,childrenChecked}){
    const initial={map:'',number:selection?.target?.kind==='child'?selection.map:'',state:''}
    const [filter,set]=React.useState(initial)
    const entries=qualityIndex(snapshot)
    const overview=overviewRows(snapshot)
    const target=selection?.target
    const invalid=new Set()
    const staleChildren=new Set(childrenChecked?.filter(c=>!c.current).map(c=>c.number))
    for(const e of entries)if(staleChildren.has(e.number) ||
      remote===false&&(e.number===target?.number||e.run.map===selection?.map||e.parent===target?.number)){
      invalid.add(e.run)
      if(e.state==='passed')e.state='stale'
    }
    if(target&&!entries.some(e=>e.number===target.number||e.run?.target?.number===target.number))
      entries.push({number:target.number,parent:target.parent,state:'absent'})
    const line=(...args)=>h('div',null,...args)
    const options=(name,label,values)=>h('select',{'aria-label':label,value:filter[name],
      onChange:event=>set({...filter,[name]:event.target.value})},
      h('option',{value:''},label),...values.map(v=>h('option',{key:v,value:v},name==='state'?qualityLabel(t,v):'#'+v)))
    const maps=[...new Set(entries.map(e=>e.parent||e.run?.target?.kind==='map'&&e.number).filter(Boolean))]
    const numbers=[...new Set(entries.map(e=>e.number))]
    React.useEffect(()=>set(initial),[selection])
    React.useEffect(()=>{
      if(filter.map&&!maps.includes(Number(filter.map))||filter.number&&!numbers.includes(Number(filter.number)))
        set({map:'',number:'',state:filter.state})
    },[snapshot,filter])
    const visible=entries.filter(e=>(!filter.map||String(e.parent||e.run?.target?.kind==='map'&&e.number)===filter.map)&&
      (!filter.number||String(e.number)===filter.number)&&(!filter.state||(unavailable?'unknown':e.state)===filter.state))
    return h('details',{className:'v4-card','data-quality-center':'',style:{overflowWrap:'anywhere'}},
      h('summary',null,t('项目质量 · 按验收条件查看','Project quality · by criterion')),
      line(t('本地运行，父图不重复计票。远端与交付请另行核实。','Local runs. Map totals are not counted again. Verify remote status and delivery separately.')),
      h('div',{className:'v4-row'},options('map',t('全部地图','All maps'),maps),
        options('number',t('全部票据','All issues'),numbers),options('state',t('全部状态','All states'),[...priority,'absent'])),
      !visible.length&&line(t('没有匹配记录','No matching records')),
      ...visible.map(({run,c,number,parent,state},i)=>{
        const status=unavailable?'unknown':state
        const projected=overview.find(r=>r.number===number&&(r.parent??null)===(parent??null))
        const counts=projected?.counts
        const local=projected?.details.find(d=>d.id===c?.id)
        const detail=!unavailable&&(local?.state==='passed'&&state==='stale'?remoteRecheck(local):
          local??criterionDetail(snapshot,{run,c,state,number}))
        const fraction=(n,total)=>(n??'—')+'/'+(total??'—')
        return h('details',{key:JSON.stringify([run?.runId,c?.id,number,i]),'data-quality-state':status},
          h('summary',null,'#',number,' · ',qualityLabel(t,status),' · ',c?.text||run?.title||selection?.title),
          run&&line('r',snapshot.revision,' · ',run.head),
          !detail?line(status==='absent'?t('从原票前往工厂核对范围','Open the issue to check scope'):
            status==='conflict'?t('核对父关系与运行归属','Check parent and run ownership'):t('请刷新核实','Refresh to verify')):
          h('div',null,
            line(t('已实现 ','Built '),fraction(counts?.implemented,counts?.tasks),' · ',
              t('历史验收 ','Past '),fraction(counts?.historical,counts?.total),' · ',
              t('当前验收 ','Current '),fraction(state==='stale'||invalid.has(run)&&number===run?.target?.number?null:counts?.current,counts?.total)),
            criterionDisclosure(h,t,detail),
            status!=='passed'&&h('button',{type:'button',onClick:()=>onPlan(run,c)},
              t('定位工厂复验计划','Locate factory recheck plan'))))
      }))
  }
}
