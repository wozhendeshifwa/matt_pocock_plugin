// Gate messages are also copied into revalidation reasons. Translate their
// fixed labels once, leaving scenarios, observations and evidence paths intact.
const gapLabels=new Map([
  ['定位并修复后按原场景复测','Diagnose, repair and repeat the original scenario'],
  ['先解除执行障碍或补齐凭据','Remove the blocker or supply the missing evidence'],
  ['缺少本轮实测','Missing observations for this run'],
  ['尚有缺陷，按原方法复测','Unresolved defect. Retest using the original method'],
  ['缺少原始观察或执行身份','Missing original observations or worker identity'],
  ['当前审查者需重新核实本项','The current reviewer must recheck this item'],
  ['需要独立审查者重新审查','An independent reviewer must review this item again'],
  ['当前集成提交、执行身份或实测来源未核实，请重新取证','Integration commit, worker identity or observation source unverified. Collect fresh evidence'],
  ['缺少可核验原始证据，重新取证','Collect fresh evidence. No verifiable original evidence is available'],
  ['原始凭据缺失或内容变化，按原方法复测','Original evidence missing or changed. Retest using the original method'],
  ['当前检查缺少输入映射','Missing input mapping for the current checks'],
  ['缺少同项目同任务的完整版本与输入映射','Missing complete version and input mapping for this project and task'],
  ['找不到受信的工厂检查方法，需要核实来源方法','Verify the source method. No trusted factory check is available'],
  ['宿主范围缺失或冲突，需要核实适用端','Host scope missing or conflicting. Verify applicable hosts'],
  ['来源含不可核对的场景、预期或额外操作，需核实是否与原验收冲突','Verify the source scenario, expectation and extra actions against the original requirements'],
  ['补充目标与明确排除的场景冲突，保留原验收','The added goal conflicts with an exclusion. Keep the original requirements'],
  ['任务涉及相同对象，尚缺可验证的变更场景与预期','Missing a verifiable change scenario and expected outcome for this target'],
  ['缺少可核对的任务目标、验收行为或实际变更','Missing verifiable goals, acceptance behavior or actual changes'],
  ['预期与原验收约束冲突，保留原要求并核对操作边界','Conflicting expectations. Keep the original requirements and verify scope'],
  ['来源缺少可核验的观察事实，需核实是否与原验收冲突','Source observations are unverifiable. Check against the original requirements'],
  ['当前隔离回收检查只支持 DSH，缺少 Codex 宿主的命令与计时器回收验证','Only DSH cleanup is covered. Verify Codex command and timer cleanup'],
  ['多条采纳对同一输入的精度要求冲突','Conflicting precision requirements for the same input']
])
const inputLabels=new Map([
  ['缺少实现范围','Missing implementation scope'],['缺少模块版本','Missing module version'],
  ['缺少有效配置映射','Missing effective configuration mapping'],
  ['缺少实际输入依赖映射，排期无法证明无关','Missing input dependency mapping. Cannot rule out an impact'],
  ['缺少检查方法版本','Missing check method version'],['缺少宿主资源','Missing host resources'],
  ['缺少宿主摘要','Missing host digest'],['原验收宿主范围缺失或冲突','Original host scope missing or conflicting'],
  ['缺少有效依赖或存在循环','Missing or circular dependency'],['的依赖有映射缺口','Dependency mapping incomplete']
])
// Some snapshots only carry the scheduled gaps. Other snapshots include a
// localized preflight note, but omit the attached on-site proof from that note.
const preflightLabels=new Map([
  ['请改用受支持的方法，或修订为可核验的独立复核','Use a supported method or specify a verifiable independent review'],
  ['请恢复所需环境并重新检查','Restore the required environment and check again'],
  ['请指定具备资格的执行者并核实可用性','Assign a qualified worker and confirm availability'],
  ['请补齐需要保留的原始证据和位置','Specify the original evidence to retain and its location'],
  ['请写明可重复操作','Describe reproducible steps'],
  ['请补齐可观察结果','Specify the observable outcome'],
  ['请明确适用版本','Specify the applicable version'],
  ['请核实取证依据与独立复核资格，重新登记 preflight 记录','Verify evidence and reviewer qualifications, then record preflight again'],
  ['请现场核对方法、执行者、环境和取证路径，登记 preflight 记录','Confirm the method, worker, environment and evidence path before recording preflight'],
  ['请核实独立复核人资格并记录依据','Verify and document independent reviewer qualifications']
])
const preflightPrefix=/^\S+ · \S+\.\S+ · \w+ · /
const missingPlan=' · conditions · 请按原票补齐逐项验证计划'
export function englishGap(gap,preflightNotes=new Map()){
  const [prefix]=gap.match(preflightPrefix)??[]
  if(prefix){
    const [instruction,...proof]=gap.slice(prefix.length).split(' · ')
    if(!preflightLabels.has(instruction))return gap
    return [preflightNotes.get(prefix)??prefix+preflightLabels.get(instruction),...proof].join(' · ')
  }
  const [label,...detail]=gap.split(' · ')
  if(gapLabels.has(label))return [gapLabels.get(label),...detail].join(' · ')
  if(gap===label+missingPlan)
    return label+' · conditions · Complete the verification plan for each condition in the issue'
  if(detail.length===1&&gapLabels.has(detail[0]))return label+' · '+gapLabels.get(detail[0])
  const [id,reason,...rest]=gap.split(' ')
  if(inputLabels.has(reason))return [id,inputLabels.get(reason),...rest].join(' ')
  if(reason==='待核实采纳')return [id,'Verify adoption',rest[0],gapLabels.get(rest[1])??rest.slice(1).join(' ')].join(' ')
  return gap
}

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
  const notesEn=(run.nextEn??[]).filter(s=>s.startsWith(id+' · '))
  const preflightNotes=new Map()
  for(const note of notesEn){
    const [prefix]=note.match(preflightPrefix)??[]
    if(prefix)preflightNotes.set(prefix,note)
  }
  const gaps=[...c.acceptance?.verification?.gaps??[],...planned?.gaps??[],
    ...notes.filter(s=>preflightPrefix.test(s)||s===id+missingPlan)]
  const pending=(run.registrations??[]).filter(r=>r.criterion===id&&r.head===snapshot.head&&r.status==='pending')
  const refresh=state==='unknown'&&c.status==='accepted'
  const step=refresh||planned?.action==='register'&&!pending.length?undefined:planned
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
    if(refresh)return 'refresh'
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
  const safeStep=!['paused','stage','refresh'].includes(action)
  const allGaps=[...new Set([...gaps,...row?.issues?.map(i=>i.reason)??[],...row?.revalidation?.reasons??[],
    ...step?.reasons??[],row?.impact?.type,...row?.impact?.gaps??[],...row?.triggers?.map(x=>x.join(' · '))??[]].filter(Boolean))]
  const gapsEn=allGaps.map(g=>englishGap(g,preflightNotes))
  const shown=new Set(gapsEn.map(g=>g.match(preflightPrefix)?.[0]??g))
  return {
    id,number,text:c.text,state,phase,head:snapshot.head,action,reason:safeStep&&step?.reason,next:safeStep&&step?.next,
    hosts:c.needs?.filter(k=>['codex','dsh'].includes(k)),roles,failures:(step?.outstanding??[]).map(f=>[f.kind,f.count,f.proof]),
    manual:!!step?.caseIds?.length,
    targets:step?.caseIds??[step?.caseId,step?.kind].filter(Boolean),
    notesEn:safeStep&&!step?notesEn.filter(s=>!shown.has(s.match(preflightPrefix)?.[0]??s)&&!s.startsWith(id+missingPlan)):[],
    nextEn:safeStep&&step?.reason==='checkpoint'?c.note:null,
    notes:safeStep&&!step?notes.filter(n=>!gaps.includes(n)):[],
    review,unsupported,recheck,missing,checks,
    conditions:conditions.map(k=>[k.id,k.requirement]),
    pending:pending.flatMap(r=>[[r.kind,r.result,r.actor,r.requestId,r.proof],...findings(r.findings)]),
    registered:(run.registrations??[]).filter(r=>r.criterion===id&&r.status!=='pending'&&r.findings?.length)
      .flatMap(r=>findings(r.findings).map(f=>[r.status,r.head,r.kind,...f])),
    blocked:c.blockedBy??[],sources:c.sourceGaps??[],
    gaps:allGaps,gapsEn,
    evidence:(c.evidence??[]).flatMap(e=>[[e.kind,e.result,e.actor,e.proof],
      ...e.observation?.checks?.flatMap(k=>[[k.id,k.result,k.proof],...findings(k.findings)])??[]]),
    counters:(c.counters??[]).map(x=>[x.caseId,x.status,x.input,x.expected,x.proof]),
    prior:row?.prior&&[row.prior.head,'r'+row.prior.revision,...row.prior.proofs?.map(p=>p.proof)??[]]
  }
}

// A failed remote check invalidates the local completion instruction, not its evidence.
export function remoteRecheck(d){
  return {...d,state:'stale',recheck:true,action:'remote',reason:null,next:null,nextEn:null,notes:[],notesEn:[],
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
  const hosts=d.hosts?.map(h=>h==='codex'?'Codex':'DSH').join(t(' 和 ',' and ')) || t('计划指定宿主','planned hosts')
  const next={
    refresh:t('刷新后核实当前验收','Refresh to verify current acceptance'),
    'registration-source':t('暂存原件缺失或已变化，请重新取证并使用新请求登记','Staged evidence missing or changed. Collect fresh evidence and register with a new request'),
    remote:t('先核查远端状态和归属，再刷新验收','Verify remote status and ownership before refreshing acceptance'),
    'registration-limit':t('原会话人工核查登记失败','Original session must review failed registration manually'),
    'repair-limit':d.manual?t('反例预算已耗尽，人工处置后逐项登记 manualProof','Counterexample budget exhausted. Resolve manually and record manualProof for each case'):
      t('连续失败，停止自动返工，人工核查后复测','Failure budget exhausted. Stop automatic repair and review manually before retesting'),
    'review-prerequisites':t('先复测反例和测试，再独立复审','Repeat counterexamples and tests before independent review'),
    endorsements:t('核对当前版本的两份独立签署（规格、质量）及 '+hosts+' 实测摘要',
      'Verify two independent sign-offs (specification and quality) for the current version and the '+hosts+' observation digests'),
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
  const action=['integration','version','dependency','accepted','preflight','registration-source','registration-limit','repair-limit','review-prerequisites','endorsements'].includes(d.reason)?d.reason:d.action
  return h('details',{key:d.id,'data-check-detail':d.id,style:{minWidth:0,maxWidth:'100%',whiteSpace:'normal',overflowWrap:'anywhere'}},
    h('summary',null,[d.id,...badges,d.text].filter(Boolean).join(' · ')),
    line(t('下一步','Next'),next[action],d.reason,...d.targets,t(action==='endorsements'?null:d.next,d.nextEn)),
    d.roles.length>0&&line(t('本轮审查','Review target'),...d.roles),
    ...d.failures.map(f=>line(t('失败记录','Failure history'),...f)),
    line(t('当前版本','Current version'),d.head),
    d.prior&&line(t('历史验收','Past acceptance'),...d.prior),
    ...d.conditions.map(k=>line(...k)),...d.checks.map(k=>line(...k)),
    d.missing.length>0&&line(t('缺项','Missing'),...d.missing),
    d.blocked.length>0&&line(t('依赖阻塞','Blocked by'),...d.blocked),
    d.sources.length>0&&line(t('来源待核实','Verify sources'),...d.sources),
    ...t(d.notes,d.notesEn).map(n=>line(n)),
    ...t(d.gaps,d.gapsEn??d.gaps).map(g=>line(g)),
    ...d.pending.map(p=>line(t('待登记','Pending registration'),...p)),
    ...d.registered.map(p=>line(t('登记记录','Registration'),...p)),
    ...d.evidence.map(e=>line(t('证据','Evidence'),...e)),
    ...d.counters.map(c=>line(t('反例','Counterexample'),...c)))
}
