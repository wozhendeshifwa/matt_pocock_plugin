import {createHash} from 'node:crypto'
import {githubRead,githubRepository} from './github-read.mjs'
import {readFactory,reserveCompletion,checkCompletionReservation,readFactoryRevision} from './store.mjs'
import {integratedCommit} from './workspace.mjs'
import {verifyExecutionTicket} from './execution.mjs'
import {checkRemoteTarget} from './issue-identity.mjs'

function requireFact(ok, message) {
  if (!ok) throw Error(message+'。请回到软件工厂核对目标、授权与最新验收后重新生成计划。')
}

export function checkCompletion(snapshot,number,commit) {
  requireFact(snapshot.projectId && snapshot.head && !snapshot.workerId && Number.isSafeInteger(snapshot.revision),'缺少主工作区身份')
  const matches=[]
  for(const run of snapshot.runs) {
    if(run.target.number===number) matches.push({run,items:run.criteria})
    else if(run.target.kind==='map') for(const item of run.criteria) {
      if(Number(/^#([1-9]\d*)(?:\s|$)/.exec(item.text.trim())?.[1])===number) matches.push({run,items:[item],child:true})
    }
  }
  requireFact(matches.length===1,'无法唯一定位运行')
  const {run,items,child}=matches[0]
  requireFact(run.scope==='workflow' && run.runId && run.nodes?.[0] && !run.paused && run.head===snapshot.head && items.length &&
    (child || run.status==='accepted'),'运行已暂停、过期或未通过验收')
  for(const item of items) {
    const receipt=run.execution?.[item.id]
    requireFact(item.status==='accepted' && !item.sourceGaps?.length && !item.blockedBy?.length && receipt?.phase==='accepted' && receipt.integration && (receipt.integration===commit ||
      !child && run.criteria.some(c=>c.dependsOn.includes(item.id))) &&
      item.dependsOn.every(id=>run.criteria.some(c=>c.id===id && c.status==='accepted')),'前置、验收或集成提交不匹配')
    const reviewers=['spec','quality'].map(kind=>item.evidence.find(e=>e.kind===kind && e.result==='pass')?.actor)
    requireFact(reviewers.every(a=>a && !item.contributors.includes(a)) && new Set(reviewers).size===2,'缺少独立双审')
  }
  return {run,child,items}
}

async function inspect(root,repo,number) {
  const snapshot=await readFactory(root)
  const commit=await integratedCommit(root)
  const {run,child,items}=checkCompletion(snapshot,number,commit)
  for(const item of items) {
    const old=run.execution[item.id].integration
    if(old!==commit) requireFact(await integratedCommit(root,old)===commit,'集成版本不在当前提交历史中')
  }
  const node=child ? await verifyExecutionTicket(root,run,{criterion:items[0].id}) :
    (await checkRemoteTarget(root,run.target,run.createdAt,run.nodes,run))[0]
  requireFact(node && await githubRepository(root)===repo,'仓库或工单已改变')
  const {stdout}=await githubRead(root,['issue','view',String(number),'--repo',repo,'--json','id,state,updatedAt'])
  const issue=JSON.parse(stdout)
  requireFact(issue.id===node && issue.state==='OPEN' && issue.updatedAt,'工单已改变')
  const [owner,name]=repo.split('/')
  const query='query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){issue(number:$n){id state timelineItems(last:1,itemTypes:[REOPENED_EVENT]){totalCount} blockedBy(first:100){totalCount nodes{number state stateReason repository{nameWithOwner}}}}}}'
  const reply=JSON.parse((await githubRead(root,['api','graphql','-f','query='+query,'-f','owner='+owner,'-f','name='+name,'-F','n='+number])).stdout)
  const current=reply.data?.repository?.issue
  const dependencies=current?.blockedBy
  requireFact(!reply.errors && current?.id===node && current.state==='OPEN' &&
    Number.isSafeInteger(current.timelineItems?.totalCount) && Array.isArray(dependencies?.nodes) &&
    dependencies.totalCount===dependencies.nodes.length && dependencies.nodes.every(d=>
      d.repository?.nameWithOwner===repo && d.state==='CLOSED' && d.stateReason==='COMPLETED'),'前置未完成、行政关闭或身份未知')
  const latest=await readFactoryRevision(root)
  requireFact(latest.projectId===snapshot.projectId && latest.revision===snapshot.revision,'核对期间工厂修订已改变')
  return {opened:current.timelineItems.totalCount,updated:issue.updatedAt,dependencies:dependencies.nodes,project:snapshot.projectId,revision:snapshot.revision,head:snapshot.head,run:run.runId,commit,node,repo,number}
}

async function closed(root,plan) {
  const {stdout}=await githubRead(root,['issue','view',String(plan.number),'--repo',plan.repo,'--json','id,state,stateReason'])
  const issue=JSON.parse(stdout)
  return issue.id===plan.node && issue.state==='CLOSED' && issue.stateReason==='COMPLETED'
}

const digest = plan=>createHash('sha256').update(JSON.stringify(plan)).digest('hex')
// Authorization is supplied by a trusted host, never by fields in a patch,
// a factory acceptance record, a preview digest or an RPC confirmation ID.
export function completionControl({observe=inspect,readBack=closed,reserve=reserveCompletion,
  available=checkCompletionReservation,authorize}={}) {
  async function authorized(root,repo,number) {
    requireFact(typeof authorize==='function','宿主未提供可复核的关闭授权，保留只读核对')
    const plan=await observe(root,repo,number)
    const grant=await authorize(root,{operation:'issue.close',...structuredClone(plan)})
    requireFact(typeof grant==='string' && grant.trim(),'关闭未授权或已撤销')
    return {...plan,grant:digest(grant)}
  }
  const pending=new Set()
  async function prepare(root,repo,number) {
    requireFact(Number.isSafeInteger(number) && number>0 && repo,'缺少目标')
    const plan=await authorized(root,repo,number)
    await available(root,plan)
    return digest(plan)
  }
  async function confirm(root,repo,number,token,write) {
    const key=JSON.stringify([repo.toLowerCase(),number])
    requireFact(!pending.has(key),'已有写入或回执未知，请先核对原票')
    pending.add(key)
    let sent=false
    try {
      const plan=await authorized(root,repo,number)
      requireFact(token===digest(plan),'计划已过期')
      await reserve(root,plan)
      const recheck=async()=>requireFact(token===digest(await authorized(root,repo,number)),'暂停、授权或验收已改变')
      await recheck()
      sent=true
      let value,error
      try { value=await write(recheck) } catch(e) { error=e }
      const verified=await readBack(root,plan).catch(()=>false)
      requireFact(verified,'关闭回执未知，请先核对 '+repo+'#'+number+'，不要重复提交')
      pending.delete(key)
      if(error) throw Error('原票已关闭，写入回执异常，请勿重复提交',{cause:error})
      return value
    } finally {
      if(!sent) pending.delete(key)
    }
  }
  return {prepare,confirm}
}
export const completion=completionControl()

export async function completionPreview(root,number,pr,adapters={}) {
  const repo=await (adapters.repository ?? githubRepository)(root)
  const observe=adapters.observe ?? inspect
  const plan=await observe(root,repo,number)
  const current=async()=>{
    const {stdout}=await (adapters.read ?? githubRead)(root,['pr','view',String(pr),'--repo',repo,'--json','number,url,baseRefOid,headRefOid,state,isDraft'])
    const result=JSON.parse(stdout)
    requireFact(result.number===pr && result.url==='https://github.com/'+repo+'/pull/'+pr &&
      result.state==='OPEN' && result.isDraft===false && result.headRefOid===plan.commit &&
      /^[0-9a-f]{40}$/.test(result.baseRefOid),'PR 来源、基线或当前头不匹配')
    return {base:result.baseRefOid,head:result.headRefOid}
  }
  const pull=pr ? await current() : null
  requireFact(digest(await observe(root,repo,number))===digest(plan) &&
    (!pull || digest(pull)===digest(await current())),'复核期间验收或 PR 已改变')
  return {repo,number,commit:plan.commit,revision:plan.revision,pull,developmentAccepted:true,prReuseAuthorized:false,writeAuthorized:false,
    ...(pull ? {reason:'未记录经双审的 PR 基线，请按当前基线和头重新审查。'} : {})}
}

// These legacy commands carry neither a ticket nor a delivery approval.
// Do not infer a target from the active tab or an unrelated accepted run.
export async function checkLegacyPublication() {
  requireFact(false,'旧推送或发布入口不能绑定工厂验收与交付授权，请保留本地候选')
}

export function remoteOutcome(issue) {
  if(issue.state!=='CLOSED') return {state:issue.state,accepted:false}
  return {state:issue.state,reason:issue.stateReason,accepted:false,
    administrative:['NOT_PLANNED','DUPLICATE'].includes(issue.stateReason)}
}


export async function reconcile(root,number,{repository=githubRepository,read=githubRead}={}) {
  const repo=await repository(root)
  requireFact(repo && Number.isSafeInteger(number) && number>0,'未知目标')
  const {stdout}=await read(root,['issue','view',String(number),'--repo',repo,'--json','number,url,id,state,stateReason'])
  const issue=JSON.parse(stdout)
  requireFact(issue.id && issue.number===number && issue.url==='https://github.com/'+repo+'/issues/'+number &&
    await repository(root)===repo,'对账目标变化')
  return {repo,number,node:issue.id,...remoteOutcome(issue),writeAuthorized:false}
}
