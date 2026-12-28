// Only display fields cross the overview boundary. In particular, a pending
// registration contains a retry command that must stay in the factory.
export function criterionDetail(snapshot,{run,c,state,number}){
  if(!c||state==='conflict')return null
  const id=c.id
  const row=run.progressSummary?.rows?.find(r=>r.id===id)
  const planned=run.schedule?.steps?.find(s=>s.criterion===id)
  const conditions=c.plan?.conditions??c.acceptance?.conditions??[]
  const checks=conditions.flatMap(condition=>condition.checks.map(check=>
    [condition.id+'.'+check.id,check.method,check.expected]))
  const notes=(run.next??[]).filter(s=>s.startsWith(id+' · '))
  const gaps=[...c.acceptance?.verification?.gaps??[],...planned?.gaps??[],
    ...notes.filter(s=>/^\S+\.\S+ · \w+ · /.test(s.slice(id.length+3)))]
  const pending=(run.registrations??[]).filter(r=>r.criterion===id&&r.head===snapshot.head&&r.status==='pending')
  const step=planned?.action==='register'&&!pending.length?undefined:planned
  const missing=c.missing??[]
  const roles=step?.kinds??[]
  const findings=rows=>(rows??[]).map(({condition,check,actual,location})=>[condition,check,actual,location])
  const phase=run.execution?.[id]?.phase??c.status
  const review=roles.length>0||missing.some(k=>k==='spec'||k==='quality')
  const unsupported=checks.some(([,method])=>method==='unsupported')||gaps.some(g=>g.includes(' · method · ')||g.endsWith(':unsupported'))
  const recheck=state==='stale'||['unknown','recheck'].includes(row?.revalidation?.state)
  const active=['queued','running','stopPending','waiting'].includes(phase)
  // Older snapshots lack structured steps. These labels describe the
  // recorded gaps only and never change execution eligibility.
  function nextAction(){
    if(state==='paused')return 'paused'
    if(run.scope==='stage')return 'stage'
    if(step?.action)return step.action
    if(c.blockedBy?.length)return 'blocked'
    if(pending.length)return 'register'
    if(active)return 'stop'
    if(gaps.length||unsupported)return 'preflight'
    if(state==='failed')return 'repair'
    if(recheck)return 'revalidate'
    if(state==='passed')return 'accepted'
    if(state==='blocked')return 'blocked'
    if(phase==='prepared')return 'implement'
    return review&&missing.every(k=>['spec','quality'].includes(k))?'review':'verify'
  }
  const action=nextAction()
  const safeStep=!['paused','stage'].includes(action)
  return {
    id,number,text:c.text,state,phase,head:snapshot.head,action,reason:safeStep&&step?.reason,next:safeStep&&step?.next,
    roles,failures:(step?.outstanding??[]).map(f=>[f.kind,f.count,f.proof]),
    manual:!!step?.caseIds?.length,
    targets:step?.caseIds??[step?.caseId,step?.kind].filter(Boolean),
    notesEn:safeStep&&!step?(run.nextEn??[]).filter(s=>s.startsWith(id+' · ')):[],
    notes:safeStep&&!step?notes.filter(n=>!gaps.includes(n)):[],
    review,unsupported,recheck,missing,checks,
    conditions:conditions.map(k=>[k.id,k.requirement]),
    pending:pending.flatMap(r=>[[r.kind,r.result,r.actor,r.requestId,r.proof],...findings(r.findings)]),
    registered:(run.registrations??[]).filter(r=>r.criterion===id&&r.status!=='pending'&&r.findings?.length)
      .flatMap(r=>findings(r.findings).map(f=>[r.status,r.head,r.kind,...f])),
    blocked:c.blockedBy??[],sources:c.sourceGaps??[],
    gaps:[...new Set([...gaps,...row?.issues?.map(i=>i.reason)??[],...row?.revalidation?.reasons??[],
      row?.impact?.type,...row?.impact?.gaps??[],...row?.triggers?.map(x=>x.join(' · '))??[]].filter(Boolean))],
    evidence:(c.evidence??[]).flatMap(e=>[[e.kind,e.result,e.actor,e.proof],
      ...e.observation?.checks?.flatMap(k=>[[k.id,k.result,k.proof],...findings(k.findings)])??[]]),
    counters:(c.counters??[]).map(x=>[x.caseId,x.status,x.input,x.expected,x.proof]),
    prior:row?.prior&&[row.prior.head,'r'+row.prior.revision,...row.prior.proofs?.map(p=>p.proof)??[]]
  }
}

// A failed remote check invalidates the local completion instruction, not its evidence.
export function remoteRecheck(d){
  return {...d,state:'stale',recheck:true,action:'remote',reason:null,next:null,notes:[],notesEn:[],
    phase:d.phase==='accepted'?null:d.phase,roles:[],targets:[]}
}

// Also embedded in the upstream renderer by adaptCompactBoard. Keep this
// function self-contained and use native disclosure controls only.
export function criterionDisclosure(h,t,d){
  const line=(...parts)=>h('div',null,parts.filter(Boolean).join(' · '))
  const labels={
    paused:t('已暂停','Paused'),stage:t('仅规划','Planning only'),prepared:t('未开始','Not started'),
    queued:t('已排队','Queued'),running:t('进行中','In progress'),waiting:t('等待中','Waiting'),
    stopPending:t('正在停止','Stopping'),review:t('已提交','Submitted'),rework:t('返工中','Rework'),
    revoked:t('排队已撤销','Queue revoked'),stopped:t('已停止','Stopped'),
    ready:t('就绪','Ready'),accepted:t('已完成实施','Implemented'),blocked:t('阻塞','Blocked'),
    failed:t('失败','Failed'),passed:t('本地通过','Locally passed'),unknown:t('待核实','Unverified'),
    pending:t('待验证','Pending'),stale:t('待复验','Recheck required')
  }
  const next={
    remote:t('先核查远端状态和归属，再刷新验收','Verify remote status and ownership before refreshing acceptance'),
    'registration-limit':t('原会话人工核查登记失败','Original session must review failed registration manually'),
    'repair-limit':d.manual?t('反例预算已耗尽，人工处置后逐项登记 manualProof','Counterexample budget exhausted. Resolve manually and record manualProof for each case'):
      t('连续失败，停止自动返工，人工核查后复测','Failure budget exhausted. Stop automatic repair and review manually before retesting'),
    'review-prerequisites':t('先复测反例和测试，再独立复审','Repeat counterexamples and tests before independent review'),
    paused:t('等待显式恢复','Wait for explicit resumption'),stage:t('核对规划范围','Check planning scope'),
    register:t('仅原会话补登记并回读，勿重复派发','Original session only. Register and read back without redispatch'),
    stop:t('核对原执行者进度，勿重复派发','Check with the original worker without redispatch'),
    review:t('独立复核当前版本','Independent reviewers must check the current version'),
    integration:t('独立复核当前集成版本','Independently review the current integration'),
    version:t('核实版本后重新排队','Verify the updated plan and workspace before requeueing'),
    dependency:t('先验收前置条件','Accept prerequisites first'),
    repair:t('修复后按原方法复测','Repair and repeat the original checks'),
    revalidate:t('按影响范围复验','Recheck affected conditions'),retest:t('按原输入复测','Retest original inputs'),
    preflight:t('核对验证方法与环境','Check methods and environment'),blocked:t('核对解除条件','Check prerequisites'),
    implement:t('按授权实施','Implement within scope'),verify:t('逐项实测并登记','Verify and register missing checks'),
    accepted:t('核对交付记录','Check delivery'),define:t('登记反例','Define a counterexample'),
    requeue:t('主管核对已撤销的队列','Coordinator to check the revoked queue')
  }
  const badges=new Set([labels[d.phase],labels[d.state],d.recheck&&labels.stale,
    d.pending.length>0&&t('实测待登记','Measured, pending registration'),
    d.unsupported&&t('方法不支持','Unsupported method'),d.review&&t('缺审查','Missing review')])
  const action=['integration','version','dependency','accepted','preflight','registration-limit','repair-limit','review-prerequisites'].includes(d.reason)?d.reason:d.action
  return h('details',{key:d.id,'data-check-detail':d.id,style:{minWidth:0,maxWidth:'100%',whiteSpace:'normal',overflowWrap:'anywhere'}},
    h('summary',null,[d.id,...badges,d.text].filter(Boolean).join(' · ')),
    line(t('下一步','Next'),next[action],d.reason,...d.targets,t(d.next,null)),
    d.roles.length>0&&line(t('本轮审查','Review target'),...d.roles),
    ...d.failures.map(f=>line(t('失败记录','Failure history'),...f)),
    line(t('当前版本','Current version'),d.head),
    d.prior&&line(t('历史验收','Past acceptance'),...d.prior),
    ...d.conditions.map(k=>line(...k)),...d.checks.map(k=>line(...k)),
    d.missing.length>0&&line(t('缺项','Missing'),...d.missing),
    d.blocked.length>0&&line(t('依赖阻塞','Blocked by'),...d.blocked),
    d.sources.length>0&&line(t('来源待核实','Verify sources'),...d.sources),
    ...t(d.notes,d.notesEn).map(n=>line(n)),
    ...d.gaps.map(g=>line(g)),
    ...d.pending.map(p=>line(t('待登记','Pending registration'),...p)),
    ...d.registered.map(p=>line(t('登记记录','Registration'),...p)),
    ...d.evidence.map(e=>line(t('证据','Evidence'),...e)),
    ...d.counters.map(c=>line(t('反例','Counterexample'),...c)))
}
