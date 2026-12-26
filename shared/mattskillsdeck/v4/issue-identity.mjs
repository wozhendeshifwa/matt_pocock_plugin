import {checkPlan,requireChecklistPlan} from './acceptance-plan.mjs'

function readFailure(message,error) {
  const failure=new Error(message)
  if (!error.stdout && /^Post "https:\/\/api\.github\.com\/graphql": (?:unexpected EOF|EOF|net\/http: TLS handshake timeout|read tcp .*: (?:connection reset by peer|i\/o timeout))$/.test(error.stderr?.trim()))
    failure.code='GITHUB_READ_TRANSIENT'
  return failure
}

export function verifyIssue(repo, target, issue, acceptedAt) {
  const url = number => 'https://github.com/' + repo.toLowerCase() + '/issues/' + number
  const check = ok => {
    if (!ok) throw new Error('工单归属、角色、状态或依赖不符，请刷新后核对 #' + target.number)
  }
  check(issue?.number === target.number && issue.url?.toLowerCase() === url(target.number))
  // GitHub timestamps have second precision.
  check(issue.state === 'OPEN' || (target.kind==='child' && issue.state==='CLOSED' &&
    issue.stateReason==='COMPLETED' && Date.parse(issue.closedAt)>=Math.floor(Date.parse(acceptedAt)/1000)*1000))
  check(Array.isArray(issue.labels) && issue.labels.every(l=>typeof l?.name==='string'))
  const labels = issue.labels.map(l=>l.name.toLowerCase())
  const map = labels.includes('wayfinder:map')
  check(labels.filter(l=>l.startsWith('wayfinder:')).length <= 1)
  check(labels.filter(l=>['needs-triage','needs-info','ready-for-agent','ready-for-human','wontfix'].includes(l)).length <= 1)
  check(!map || (labels.includes('spec') && !labels.includes('ready-for-agent')))
  check(map === (target.kind === 'map'))
  check(!map || !labels.some(l=>l.startsWith('wayfinder:') && l !== 'wayfinder:map'))
  if (target.kind === 'child') {
    check(issue.parent?.number === target.parent && issue.parent.state === 'OPEN' &&
      issue.parent.url?.toLowerCase() === url(target.parent))
  } else check(issue.parent === null)
  const deps = issue.blockedBy
  check(Array.isArray(deps?.nodes) && new Set(deps.nodes.map(d=>d?.number)).size===deps.nodes.length &&
    !deps.nodes.some(d=>d?.number===target.number))
  check(Array.isArray(deps?.nodes) && deps.totalCount === deps.nodes.length &&
    deps.nodes.every(d=>d?.state === 'CLOSED' && Number.isSafeInteger(d.number) && d.url?.toLowerCase() === url(d.number)))
}

export async function checkRemoteTarget(root,target,createdAt,expectedNodes,run,details,pausedPlan,acceptedAt) {
  const {githubRead,githubRepository} = await import('./github-read.mjs')
  const repo = await githubRepository(root)

  if (!repo) throw new Error('无法确认工单所属的 GitHub 仓库。')
  async function inspect(expected) {
    let issue
    try {
      const {stdout} = await githubRead(root,['issue','view',String(expected.number),'--repo',repo,
        '--json','id,number,url,state,stateReason,closedAt,labels,parent,blockedBy,title,body,assignees'])
      issue = JSON.parse(stdout)
    } catch (error) { throw readFailure('无法读取 GitHub 工单或前置关系，已停止本次写入。',error) }
    verifyIssue(repo,expected,issue,expected===target?acceptedAt:undefined)
    const [owner,name] = repo.split('/')
    const closure=issue.state==='CLOSED'?'state stateReason closedAt blockedBy(first:100){totalCount nodes{number state stateReason repository{nameWithOwner}}}':''
    const query = 'query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){issue(number:$n){id '+closure+' timelineItems(last:1,itemTypes:[REOPENED_EVENT]){totalCount nodes{... on ReopenedEvent{createdAt}}}}}}'
    let current
    try {
      const {stdout} = await githubRead(root,['api','graphql','-f','query='+query,'-f','owner='+owner,'-f','name='+name,'-F','n='+expected.number])
      const reply = JSON.parse(stdout)
      if (!reply.errors) current = reply.data.repository.issue
    } catch (error) { throw readFailure('无法核实工单重开记录。',error) }
    const history = current?.timelineItems
    if (closure) {
      const deps=current?.blockedBy
      if (current?.state!=='CLOSED' || current.stateReason!=='COMPLETED' || current.closedAt!==issue.closedAt ||
          !Array.isArray(deps?.nodes) || deps.totalCount!==deps.nodes.length || deps.totalCount!==issue.blockedBy.totalCount ||
          !issue.blockedBy.nodes.every(d=>deps.nodes.some(n=>n.number===d.number && n.repository?.nameWithOwner===repo &&
            n.state==='CLOSED' && n.stateReason==='COMPLETED'))) throw Error('前置工单关闭状态变化或未正常完成。')
    }
    if (!current?.id || current.id !== issue.id || !Number.isInteger(history?.totalCount) ||
        (history.totalCount && !(Date.parse(history.nodes?.[0]?.createdAt) < Date.parse(createdAt)))) {
      throw new Error('工单曾在运行期间重开或身份未知，停止使用旧运行。')
    }
    if (run && expected === target) {
      checkPlan(run,issue,repo)
      if (pausedPlan) {
        // Compare both plans against the same verified issue snapshot.
        let valid = true
        try { checkPlan(pausedPlan,issue,repo) } catch { valid = false }
        if (valid) throw Error('Map is paused. 原计划仍有效，请解除暂停后再修订。')
      }
    }
    if (details && expected===target) {
      if (!issue.title?.trim() || typeof issue.body!=='string') throw Error('工单规格不完整')
      if (expected.kind!=='map') {
        const labels = issue.labels.map(label=>label.name.toLowerCase())
        details.availableTask = (expected.kind==='standalone' ? !labels.some(label=>label.startsWith('wayfinder:')) : labels.includes('wayfinder:task')) && labels.includes('ready-for-agent') &&
          Array.isArray(issue.assignees) && issue.assignees.length===0
      }
      Object.assign(details,{title:issue.title,specification:issue.body,dependencies:issue.blockedBy.nodes.map(d=>d.number)})
    }
    return issue.id
  }
  const nodes = [await inspect(target)]
  if (target.kind === 'child') nodes.push(await inspect({kind:'map',number:target.parent,parent:null}))
  if (expectedNodes && JSON.stringify(expectedNodes) !== JSON.stringify(nodes)) throw new Error('工单节点发生变化，停止旧运行。')
  return nodes
}

// Recheck before issuing an execution draft. Progress reports remain possible
// after the ticket has been claimed.
export async function checkDispatchTarget(root, run) {
  if(run.preflightBlocked) throw Error('请先解决逐项开工检查缺口 · preflight')
  const details = run.scope==='workflow' && run.target.kind!=='map' ? {} : null
  await checkRemoteTarget(root,run.target,run.createdAt,run.nodes,run,details)
  if (details && !details.availableTask) throw Error('目标未就绪或已有负责人，停止取词。')
  if (details) requireChecklistPlan(run.criteria,details.specification)
}
