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

function localLines(snapshot,item,repo,commits){
  const {run,criteria,child,fresh}=evidence(snapshot,item,repo)
  const key='#'+item.number
  if(!run)return [key+' 无唯一匹配的工厂记录 · 实现、历史、当前验收与交付未知，请核对运行身份']
  const summary=run.progressSummary
  const counts=summary?.counts
  const row=summary?.rows.find(r=>r.id===criteria[0]?.id)
  const task=summary?.tasks.find(t=>t.criteria.includes(criteria[0]?.id))
  const progress=child&&row&&task?{implemented:Number(!!task.proof),tasks:1,historical:Number(!!row.prior),
    current:Number(row.status==='accepted'),total:1}:child?null:counts
  const gaps=c=>[...c.missing??[],...c.blockedBy??[],...c.sourceGaps??[]]
  const current=fresh&&!criteria.some(c=>c.status==='accepted'&&gaps(c).length)
  const lines=[key+' 工厂 #'+run.map+' r'+snapshot.revision+' '+run.status+(run.paused?' · 暂停':'')+
    (progress?' · 实现任务 '+progress.implemented+'/'+progress.tasks+' · 历史验收 '+progress.historical+'/'+progress.total+
    ' · 读取时本地验收 '+(current?progress.current:'?')+'/'+progress.total:' · 进度未知')+
    (fresh?'':' · 版本、身份或重开记录待复验')]
  for(const c of criteria){
    const fact=run.execution?.[c.id]
    if(fact?.integration)commits.add(fact.integration)
    lines.push(c.id+' · '+(c.actor||'负责人未知')+' · 集成 '+(fact?.integration??'未知')+
      (c.status==='accepted'&&fresh&&!gaps(c).length?'':' · 待复核 '+c.status+' '+gaps(c).join(', ')))
  }
  return lines
}

export function boardLines(repo,target,snapshot,issue,commits=new Set()){
  const lines=[]
  const map=target.kind==='map'
  const valid=role(issue)===target.kind&&same(issue,repo)&&issue.number===target.number&&
    (target.parent==null?issue.parent===null:same(issue.parent,repo)&&issue.parent.number===target.parent)
  if(!valid) return ['GitHub 身份或父关系冲突 · 只读，请核对仓库及原生关系']
  const page=issue.subIssues
  const children=map?page?.nodes??[]:[]
  const numbers=new Set(children.map(c=>c?.number))
  if(map){
    const reliable=complete(page)&&numbers.size===children.length&&children.every(c=>
      same(c,repo)&&same(c.parent,repo)&&c.parent.number===target.number&&['OPEN','CLOSED'].includes(c.state))
    lines.push(reliable?'GitHub 子票关闭 '+children.filter(c=>c.state==='CLOSED').length+'/'+page.totalCount:
      '子票分页不全或关系冲突 · 关闭数未知，已读 '+children.length+'/'+(page?.totalCount??'?'))
  }
  for(const item of [issue,...children]){
    if(!same(item,repo)||item!==issue&&(!same(item.parent,repo)||item.parent.number!==issue.number)){
      lines.push('关系冲突 · 请复核父图');continue
    }
    const key='#'+item.number
    const owners=item.assignees
    const who=complete(owners)?owners.nodes.map(o=>'@'+o.login).join(', ')||'未分配':'未知或不全'
    const reopened=item.timelineItems
    const last=reopened?.nodes?.[0]?.createdAt
    const admin=item.state==='CLOSED'&&item.stateReason!=='COMPLETED'
    lines.push(key+' GitHub '+(item.state??'未知')+' '+(item.stateReason??'')+(admin?' · 行政关闭或原因未知，请复核':'')+
      ' · 负责人 '+who+(last?' · 重开 '+last:reopened?.totalCount===0?'':' · 重开历史未知'))
    const prs=item.closedByPullRequestsReferences
    lines.push('关联 PR '+(prs?.nodes?.length??'?')+'/'+(prs?.totalCount??'?')+(complete(prs)?'':' · 分页或权限不全'))
    for(const pr of prs?.nodes??[]) lines.push(pr.url+' '+pr.state+' · 合并提交 '+(pr.mergeCommit?.oid??'—'))
    const deps=item.blockedBy
    if(!complete(deps)) lines.push(key+' 前置未知 · 补读依赖')
    for(const d of deps?.nodes??[]) {
      if(d.state!=='CLOSED'||d.stateReason!=='COMPLETED'||!evidence(snapshot,d,repo).verified)
        lines.push(key+' 等待 '+(d.repository?.nameWithOwner??'?')+'#'+d.number+' · '+d.state+' · 核对关闭原因及当前质量证据')
    }
    lines.push(...localLines(snapshot,item,repo,commits))
  }
  return lines
}

export function deploymentLines(page,commits){
  const rows=page?.nodes?.filter(d=>commits.has(d?.commitOid))??[]
  return ['GitHub 仓库部署抽样 '+(page?.nodes?.length??'?')+'/'+(page?.totalCount??'?')+
    ' · 按集成提交匹配 '+(page?.nodes?rows.length:'?')+' · 未匹配不代表未交付',
    ...rows.map(d=>[d.commitOid,d.environment,d.latestStatus?.state??'未知',d.latestStatus?.createdAt??'时间未知'].join(' · '))]
}

export function unavailable(snapshot,repo,number,reason){
  const {projectId,head,revision}=snapshot
  const lines=[reason+' · 仅供查阅，远端和当前验收未知，请刷新']
  for(const run of snapshot.runs.filter(r=>r.target.number===number)){
    const counts=run.progressSummary?.counts
    lines.push('本地缓存 r'+revision+' #'+number+' 历史验收 '+(counts?counts.historical+'/'+counts.total:'未知'))
  }
  return {repo,projectId,head,revision,at:new Date().toISOString(),readOnly:true,lines}
}

export async function readBoardStatus(root,repo,target,snapshot){
  const [owner,name]=repo.split('/')
  const query=`query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){
    deployments(first:10){totalCount nodes{commitOid environment latestStatus{state createdAt}}}
    issue(number:$n){${fields} ${target.kind==='map'?'subIssues(first:30){totalCount nodes{'+fields+'}}':''}}}}`
  const at=new Date().toISOString()
  const {projectId,head,revision}=snapshot
  let lines,dependencies,focus,readOnly=true
  try{
    const {stdout}=await githubRead(root,['api','graphql','-f','query='+query,'-f','owner='+owner,'-f','name='+name,'-F','n='+target.number])
    const data=JSON.parse(stdout)
    if(!data.data?.repository?.issue) throw Error()
    const issue=data.data.repository.issue
    const match=evidence(snapshot,issue,repo)
    if(match.child)focus={runId:match.run.runId,map:match.run.map,criterion:match.criteria[0].id,
      current:!!match.fresh&&!match.criteria[0].sourceGaps?.length}
    const commits=new Set()
    lines=boardLines(repo,target,snapshot,issue,commits)
    lines.push(...deploymentLines(data.data.repository.deployments,commits))
    if(data.errors)lines.push('GitHub 部分字段读取失败，请复核权限')
    if(complete(issue.blockedBy)&&issue.blockedBy.nodes.every(d=>same(d,repo)&&Number.isSafeInteger(d.number)))
      dependencies=issue.blockedBy.nodes.map(d=>d.number)
    readOnly=!dependencies||!!data.errors||!(same(issue,repo)&&issue.number===target.number&&role(issue)===target.kind&&
      (target.parent==null?issue.parent===null:same(issue.parent,repo)&&issue.parent.number===target.parent)&&complete(issue.blockedBy)&&
      (target.kind!=='map'||complete(issue.subIssues)&&issue.subIssues.nodes.every(c=>c?.parent?.id===issue.id&&role(c)==='child'&&same(c,repo))))
  }catch(error){
    return unavailable(snapshot,repo,target.number,/rate limit/i.test(error.stderr??'')?'GitHub 限流':'GitHub 读取不全，检查网络、权限或离线状态')
  }
  lines.push('交付需独立核实 · 请用工厂 delivery 按部署编号核对环境、集成版本和时间')
  return {repo,projectId,head,revision,at,readOnly,dependencies,focus,lines}
}
