import {overviewRows} from './quality.mjs'
import {checkCompletion} from './completion.mjs'
import {githubRead} from './github-read.mjs'

// One bounded read. Counts outside this page never become evidence.
const identity=`
  id number state stateReason repository{nameWithOwner} parent{id number repository{nameWithOwner}}
  labels(first:30){totalCount nodes{name}}
  timelineItems(last:1,itemTypes:[REOPENED_EVENT]){totalCount nodes{... on ReopenedEvent{createdAt}}}
`
const fields=`${identity}
  assignees(first:5){totalCount nodes{login}}
  blockedBy(first:20){totalCount nodes{${identity}}}
  closedByPullRequestsReferences(first:10,includeClosedPrs:true){
    totalCount nodes{url state mergeCommit{oid}}
  }`
const complete=page=>Array.isArray(page?.nodes)&&page.nodes.length===page.totalCount
const same=(issue,repo)=>issue?.repository?.nameWithOwner?.toLowerCase()===repo.toLowerCase()


function role(item){
  if(!complete(item?.labels)) return null
  const roles=item.labels.nodes.filter(l=>l.name.toLowerCase().startsWith('wayfinder:'))
  if(roles.length>1) return null
  if(roles[0]?.name.toLowerCase()==='wayfinder:map') return item.parent===null?'map':null
  return item.parent===null?'standalone':item.parent?'child':null
}

function evidence(snapshot,item,repo){
  if(!same(item,repo)||!item.id||!role(item)||item.parent&&!same(item.parent,repo))return {}
  const matches=[]
  for(const run of snapshot.runs){
    if(run.target.number===item.number){
      if(run.target.kind!==role(item)||run.nodes?.[0]!==item.id||
         (run.target.parent??null)!==(item.parent?.number??null)||item.parent&&run.nodes[1]!==item.parent.id)return {}
      matches.push({run,criteria:run.criteria,bound:true})
    }else if(run.target.kind==='map'&&item.parent?.id===run.nodes?.[0]&&item.parent?.number===run.target.number){
      for(const c of run.criteria)if(Number(/^#([1-9]\d*)(?:\s|$)/.exec(c.text.trim())?.[1])===item.number){
        const event=run.events?.find(e=>e.criterion===c.id&&e.ticketNode)
        matches.push({run,criteria:[c],child:true,bound:event?.ticketNode===item.id})
      }
    }
  }
  if(matches.length!==1)return {}
  const match=matches[0]
  const {run,criteria,bound}=match
  const history=item.timelineItems
  const fresh=bound&&run.head===snapshot.head&&(history?.totalCount===0||
    Date.parse(history?.nodes?.[0]?.createdAt)<Date.parse(run.createdAt))
  let verified=false
  if(fresh&&criteria.length){
    try{
      const commit=run.execution?.[criteria.at(-1).id]?.integration
      verified=Boolean(commit&&checkCompletion(snapshot,item.number,commit))
    }catch{ /* missing approval or integration remains unverified */ }
  }
  return {...match,fresh,verified}
}

// A child may have its own run without any local run for its parent.
// Only a verified, never-reopened parent can be neutral in that case.
function parentAllowsChildren(snapshot,issue,repo,match=evidence(snapshot,issue,repo)){
  if(match.run)return !!match.fresh&&!match.run.paused
  return same(issue,repo)&&role(issue)==='map'&&!!issue.id&&
    issue.timelineItems?.totalCount===0&&complete(issue.timelineItems)&&
    !snapshot.runs.some(r=>r.target?.number===issue.number||r.nodes?.[0]===issue.id)
}

// Compare only children tracked by this map. A missing or ambiguous child
// cannot prove current acceptance, even when the map itself was never reopened.
export function childChecks(snapshot,issue,repo){
  const children=issue.subIssues?.nodes??[]
  const tracked=overviewRows(snapshot).filter(r=>r.parent===issue.number)
  return tracked.map(({number,counts})=>{
    const matches=children.filter(c=>c?.number===number)
    const child=matches[0]
    const match=matches.length===1 && child.parent?.id===issue.id && evidence(snapshot,child,repo)
    // A missing proof can invalidate a row without changing head or revision.
    return {number,current:!!match?.fresh && !match.run.paused && counts?.current!=null}
  })
}

const chinese=zh=>zh
const english=(_,en)=>en

function localLines(snapshot,item,repo,commits,invalid,t,overview){
  const {run,criteria,child,fresh}=evidence(snapshot,item,repo)
  const key='#'+item.number
  if(!run)return [key+t(' 无唯一匹配的工厂记录 · 实现、历史、当前验收与交付未知，请核对运行身份',' No unique factory record. Verify run identity before checking progress or delivery')]
  const projection=overview.find(r=>r.number===item.number&&(r.parent??null)===(item.parent?.number??null))
  const progress=projection?.counts?.total!=null?projection.counts:null
  const gaps=c=>[...c.missing??[],...c.blockedBy??[],...c.sourceGaps??[]]
  const current=!invalid&&fresh&&progress?.current!=null
  const lines=[key+t(' 工厂 #',' Factory #')+run.map+' r'+snapshot.revision+' '+run.status+(run.paused?t(' · 暂停',' · Paused'):'')+
    (progress?t(' · 实现任务 ',' · Built ')+progress.implemented+'/'+progress.tasks+t(' · 历史验收 ',' · Past acceptance ')+progress.historical+'/'+progress.total+
    t(' · 读取时本地验收 ',' · Local acceptance at read time ')+(current?progress.current:'?')+'/'+progress.total:t(' · 进度未知',' · Progress unknown'))+
    (fresh?'':t(' · 版本、身份或重开记录待复验',' · Recheck version, identity or reopening'))]
  for(const c of criteria){
    const fact=run.execution?.[c.id]
    if(fact?.integration)commits.add(fact.integration)
    lines.push(c.id+' · '+(c.actor||t('负责人未知','Unknown owner'))+t(' · 集成 ',' · Integration ')+(fact?.integration??t('未知','Unknown'))+
      (c.status==='accepted'&&current&&!gaps(c).length?'':t(' · 待复核 ',' · Recheck ')+c.status+' '+gaps(c).join(', ')))
  }
  return lines
}

export function boardLines(repo,target,snapshot,issue,commits=new Set(),checks=target.kind==='map'?childChecks(snapshot,issue,repo):[],t=chinese){
  const lines=[]
  const map=target.kind==='map'
  const valid=role(issue)===target.kind&&same(issue,repo)&&issue.number===target.number&&
    (target.parent==null?issue.parent===null:same(issue.parent,repo)&&issue.parent.number===target.parent)
  if(!valid) return [t('GitHub 身份或父关系冲突 · 只读，请核对仓库及原生关系','GitHub identity or parent conflict. Read only. Verify the repository and parent')]
  const parentInvalid=map?!parentAllowsChildren(snapshot,issue,repo):
    target.kind==='child'&&!parentAllowsChildren(snapshot,issue.parent,repo)
  const overview=overviewRows(snapshot)
  const page=issue.subIssues
  const children=map?page?.nodes??[]:[]
  const numbers=new Set(children.map(c=>c?.number))
  if(map){
    const reliable=complete(page)&&numbers.size===children.length&&children.every(c=>
      same(c,repo)&&same(c.parent,repo)&&c.parent.number===target.number&&['OPEN','CLOSED'].includes(c.state))
    lines.push(reliable?t('GitHub 子票关闭 ','GitHub closed children ')+children.filter(c=>c.state==='CLOSED').length+'/'+page.totalCount:
      t('子票分页不全或关系冲突 · 关闭数未知，已读 ','Incomplete or conflicting children. Closed count unknown. Read ')+children.length+'/'+(page?.totalCount??'?'))
  }
  for(const item of [issue,...children]){
    if(!same(item,repo)||item!==issue&&(!same(item.parent,repo)||item.parent.number!==issue.number)){
      lines.push(t('关系冲突 · 请复核父图','Relationship conflict. Check the parent map'));continue
    }
    const key='#'+item.number
    const owners=item.assignees
    const who=complete(owners)?owners.nodes.map(o=>'@'+o.login).join(', ')||t('未分配','Unassigned'):t('未知或不全','Unknown or incomplete')
    const reopened=item.timelineItems
    const last=reopened?.nodes?.[0]?.createdAt
    const admin=item.state==='CLOSED'&&item.stateReason!=='COMPLETED'
    lines.push(key+' GitHub '+(item.state??t('未知','Unknown'))+' '+(item.stateReason??'')+(admin?t(' · 行政关闭或原因未知，请复核',' · Administrative closure or unknown reason. Recheck'):'')+
      t(' · 负责人 ',' · Owner ')+who+(last?t(' · 重开 ',' · Reopened ')+last:reopened?.totalCount===0?'':t(' · 重开历史未知',' · Reopening history unknown')))
    const prs=item.closedByPullRequestsReferences
    lines.push(t('关联 PR ','Linked PRs ')+(prs?.nodes?.length??'?')+'/'+(prs?.totalCount??'?')+(complete(prs)?'':t(' · 分页或权限不全',' · Incomplete pages or permissions')))
    for(const pr of prs?.nodes??[]) lines.push(pr.url+' '+pr.state+t(' · 合并提交 ',' · Merge commit ')+(pr.mergeCommit?.oid??'—'))
    const deps=item.blockedBy
    if(!complete(deps)) lines.push(key+t(' 前置未知 · 补读依赖',' Prerequisites unknown. Check dependencies'))
    for(const d of deps?.nodes??[]) {
      if(d.state!=='CLOSED'||d.stateReason!=='COMPLETED'||!evidence(snapshot,d,repo).verified)
        lines.push(key+t(' 等待 ',' Waiting for ')+(d.repository?.nameWithOwner??'?')+'#'+d.number+' · '+d.state+t(' · 核对关闭原因及当前质量证据',' · Check closure reason and current quality evidence'))
    }
    lines.push(...localLines(snapshot,item,repo,commits,parentInvalid||
      checks.some(c=>!c.current&&(item===issue||item.number===c.number)),t,overview))
  }
  return lines
}

export function deploymentLines(page,commits,t=chinese){
  const rows=page?.nodes?.filter(d=>commits.has(d?.commitOid))??[]
  return [t('GitHub 仓库部署抽样 ','GitHub deployment sample ')+(page?.nodes?.length??'?')+'/'+(page?.totalCount??'?')+
    t(' · 按集成提交匹配 ',' · Matching integration commits ')+(page?.nodes?rows.length:'?')+t(' · 未匹配不代表未交付',' · An absent match does not rule out delivery'),
    ...rows.map(d=>[d.commitOid,d.environment,d.latestStatus?.state??t('未知','Unknown'),d.latestStatus?.createdAt??t('时间未知','Unknown time')].join(' · '))]
}

export function unavailable(snapshot,repo,number,reason){
  const {projectId,head,revision}=snapshot
  const lines=[reason+' · 仅供查阅，远端和当前验收未知，请刷新']
  for(const run of snapshot.runs.filter(r=>r.target.number===number)){
    const counts=run.progressSummary?.counts
    lines.push('本地缓存 r'+revision+' #'+number+' 历史验收 '+(counts?counts.historical+'/'+counts.total:'未知'))
  }
  const linesEn=[(/限流/.test(reason)?'GitHub rate limit':'Unable to verify GitHub data or issue ownership')+
    '. Read only. Refresh to check remote status and current acceptance']
  for(const run of snapshot.runs.filter(r=>r.target.number===number)){
    const counts=run.progressSummary?.counts
    linesEn.push('Cached r'+revision+' #'+number+' Past acceptance '+(counts?counts.historical+'/'+counts.total:'Unknown'))
  }
  return {repo,projectId,head,revision,at:new Date().toISOString(),readOnly:true,lines,linesEn}
}

export async function readBoardStatus(root,repo,target,snapshot){
  const [owner,name]=repo.split('/')
  const query=`query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){
    deployments(first:10){totalCount nodes{commitOid environment latestStatus{state createdAt}}}
    issue(number:$n){${fields}
      ${target.kind==='child'?'parent{'+identity+'}':''}
      ${target.kind==='map'?'subIssues(first:30){totalCount nodes{'+fields+'}}':''}}}}`
  const at=new Date().toISOString()
  const {projectId,head,revision}=snapshot
  let lines,linesEn,dependencies,focus,current,children,readOnly=true
  try{
    const {stdout}=await githubRead(root,['api','graphql','-f','query='+query,'-f','owner='+owner,'-f','name='+name,'-F','n='+target.number])
    const data=JSON.parse(stdout)
    if(!data.data?.repository?.issue) throw Error()
    const issue=data.data.repository.issue
    const match=evidence(snapshot,issue,repo)
    current=target.kind==='map'?parentAllowsChildren(snapshot,issue,repo,match):
      !!match.fresh&&!match.run?.paused&&
      (target.kind!=='child'||issue.parent?.number===target.parent&&parentAllowsChildren(snapshot,issue.parent,repo))&&
      overviewRows(snapshot).some(r=>r.number===issue.number&&r.counts?.current!=null)
    if(match.child)focus={runId:match.run.runId,map:match.run.map,criterion:match.criteria[0].id,
      current:current&&!match.criteria[0].sourceGaps?.length}
    const commits=new Set()
    if(target.kind==='map')children=childChecks(snapshot,issue,repo)
    lines=boardLines(repo,target,snapshot,issue,commits,children)
    lines.push(...deploymentLines(data.data.repository.deployments,commits))
    linesEn=boardLines(repo,target,snapshot,issue,commits,children,english)
    linesEn.push(...deploymentLines(data.data.repository.deployments,commits,english))
    if(data.errors){
      lines.push('GitHub 部分字段读取失败，请复核权限')
      linesEn.push('Some GitHub fields are unavailable. Check permissions')
    }
    if(complete(issue.blockedBy)&&issue.blockedBy.nodes.every(d=>same(d,repo)&&Number.isSafeInteger(d.number)))
      dependencies=issue.blockedBy.nodes.map(d=>d.number)
    readOnly=!dependencies||!!data.errors||!(same(issue,repo)&&issue.number===target.number&&role(issue)===target.kind&&
      (target.parent==null?issue.parent===null:same(issue.parent,repo)&&issue.parent.number===target.parent)&&complete(issue.blockedBy)&&
      (target.kind!=='map'||complete(issue.subIssues)&&issue.subIssues.nodes.every(c=>c?.parent?.id===issue.id&&role(c)==='child'&&same(c,repo))))
  }catch(error){
    return unavailable(snapshot,repo,target.number,/rate limit/i.test(error.stderr??'')?'GitHub 限流':'GitHub 读取不全，检查网络、权限或离线状态')
  }
  lines.push('交付需独立核实 · 请用工厂 delivery 按部署编号核对环境、集成版本和时间')
  linesEn.push('Verify delivery separately using the deployment ID, environment, time and integration commit')
  return {repo,projectId,head,revision,at,readOnly,dependencies,focus,current,children,lines,linesEn}
}
