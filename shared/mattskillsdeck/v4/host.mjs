import {overviewRows} from './quality.mjs'
export {overviewRows}
// Project resolution belongs to the host. A browser can edit the local plan
// and append material, but progress and evidence come from the actual executor.
async function readDomain(projectRoot, knowledge) {
  if (!['documents', 'changes', 'reviews'].includes(knowledge)) {
    throw new Error('Invalid project knowledge request')
  }
  if (knowledge === 'reviews') {
    const { readFactory } = await import('./store.mjs')
    const { domainReviews, domainReviewCount } = await import('./knowledge-changes.mjs')
    const snapshot = await readFactory(projectRoot)
    const maps = snapshot.runs.map(({ map, title }) => ({ map, title }))
    return { revision: snapshot.revision, head: snapshot.head, maps,
      reviews: domainReviews(snapshot), total: domainReviewCount(snapshot) }
  }
  const { readKnowledge, readKnowledgeFiles } = await import('./knowledge-docs.mjs')
  if (knowledge === 'documents') return readKnowledge(projectRoot)
  const { knowledgeChanges } = await import('./knowledge-changes.mjs')
  const scan = await readKnowledgeFiles(projectRoot)
  const diff = await knowledgeChanges(projectRoot, scan)
  return { ...diff, revision: scan.revision, warnings: [...new Set([...scan.warnings, ...diff.warnings])] }
}
export async function boundFactoryOperation(root, write, args, verifyHost) {
  const { repositoryBinding } = await import('./workspace.mjs')
  const binding = await repositoryBinding(root, write)
  if ((write || args.expectedBinding !== undefined) && args.expectedBinding !== binding) {
    throw new Error('Project binding changed. 工作区或远端已变更，请重新打开工厂。')
  }
  async function check() {
    if (await repositoryBinding(root) !== binding) throw new Error('工作区或远端已变更，请在原项目核对。')
    await verifyHost()
    if (await repositoryBinding(root) !== binding) throw new Error('工作区或远端已变更，请在原项目核对。')
  }
  await verifyHost()
  if (args.knowledge !== undefined) {
    if (write || args.command !== undefined || args.verifyTarget !== undefined || args.revisionOnly) throw Error('Invalid knowledge mode')
    const result = await readDomain(root, args.knowledge)
    await check()
    return { ...result, binding }
  }
  const draft=write && args.command?.op==='draft'
  const snapshot = await factoryOperation(root, write&&!draft, draft?undefined:args.command, args.revisionOnly, check)
  if (!write && args.verifyTarget?.startsWith('overview:')) {
    const {githubRepository}=await import('./github-read.mjs')
    const repo=await githubRepository(root)
    if(!repo || 'overview:'+repo.toLowerCase()!==args.verifyTarget.toLowerCase() || !snapshot.runs || snapshot.workerId)
      throw Error('看板项目不匹配')
    const rows=overviewRows(snapshot)
    await check()
    return {binding,overview:{rows,repo,at:new Date().toISOString(),revision:snapshot.revision}}
  }
  if (!write && args.verifyTarget?.startsWith('board:')) {
    const match = /^board:([\w.-]+\/[\w.-]+):([1-9]\d{0,15})$/.exec(args.verifyTarget)
    const {githubRead,githubRepository} = await import('./github-read.mjs')
    const repo = await githubRepository(root)
    if (!match || !repo || repo.toLowerCase() !== match[1].toLowerCase() || !snapshot.runs || snapshot.workerId)
      throw Error('看板仓库与工厂项目不一致。')
    const number = Number(match[2])
    if (!Number.isSafeInteger(number)) throw Error('工单编号无效。')
    const {readBoardStatus,unavailable}=await import('./board-status.mjs')
    const fallback=async reason=>{
      await check()
      return {binding,lookup:{target:{number,kind:'unknown',parent:null},status:unavailable(snapshot,repo,number,reason)}}
    }
    let issue
    try {
      const {stdout} = await githubRead(root,['issue','view',match[2],'--repo',repo,'--json','number,url,title,body,labels,parent,blockedBy'])
      issue = JSON.parse(stdout)
    } catch(error) { return fallback(/rate limit/i.test(error.stderr??'')?'GitHub 限流':'无法读取工单，请核对权限或网络') }
    const url = id => 'https://github.com/' + repo.toLowerCase() + '/issues/' + id
    const parent = issue.parent === null ? null : issue.parent?.number
    const roles = issue.labels?.filter(label => label.name.toLowerCase().startsWith('wayfinder:'))
    const map = roles?.[0]?.name.toLowerCase() === 'wayfinder:map'
    if (issue.number !== number || issue.url?.toLowerCase() !== url(number) || !roles || roles.length > 1 ||
        (parent !== null && (map || !Number.isSafeInteger(parent) || parent <= 0 || parent === number ||
          issue.parent.url?.toLowerCase() !== url(parent)))) return fallback('无法确认工单角色或父关系')
    if (parent !== null) {
      const response = await githubRead(root,['issue','view',String(parent),'--repo',repo,'--json','number,url,labels,parent'])
        .catch(()=>null)
      if(!response)return fallback('无法读取父图，请核对权限')
      const owner = JSON.parse(response.stdout)
      if (owner.number !== parent || owner.url?.toLowerCase() !== url(parent) || owner.parent !== null ||
          !owner.labels?.some(label=>label.name.toLowerCase()==='wayfinder:map')) return fallback('所属父票不是可核对的规格地图')
    }
    const target={number,parent,kind:map?'map':parent===null?'standalone':'child'}
    const status=await readBoardStatus(root,repo,target,snapshot)
    await check()
    return {binding, lookup:{target,status,
      title:issue.title,specification:issue.body,dependencies:status.dependencies}}
  }
  if (!write && args.verifyTarget?.startsWith('lookup:')) {
    const match=/^lookup:(map|child|standalone):([1-9]\d{0,15}):(0|[1-9]\d{0,15})$/.exec(args.verifyTarget)
    if (!match || !snapshot.runs || snapshot.workerId) throw Error('请核对目标编号')
    const target={kind:match[1],number:Number(match[2]),parent:Number(match[3])||null}
    if (![target.number,target.parent??0].every(Number.isSafeInteger) || target.number===target.parent ||
        (target.kind==='child')!==Boolean(target.parent)) throw Error('请核对父图与单票编号')
    const details={}
    const {checkRemoteTarget}=await import('./issue-identity.mjs')
    await checkRemoteTarget(root,target,new Date().toISOString(),undefined,null,details)
    await check()
    return {...snapshot,binding,lookup:{...details,target}}
  }
  const source=args.expectedThreadId ? 'codex/'+args.expectedThreadId : 'dsh/'+args.sessionId
  if (draft || snapshot.runs?.length) {
    const {draftJournal}=await import('./store.mjs')
    if (draft) {
      const run=snapshot.runs.find(r=>r.runId===args.command.runId)
      if (!run || snapshot.workerId) throw Error('运行目标不符')
      const activity=await draftJournal(root,snapshot,run,source,args.command,check)
      return {binding,activity,revision:snapshot.revision}
    }
    for (const run of snapshot.runs) run.activity=await draftJournal(root,snapshot,run,source)
  }
  if (args.verifyTarget !== undefined) {
    const run = snapshot.runs?.find(item=>item.map === args.verifyTarget)
    if (snapshot.workerId || !run || run.paused || write) throw new Error('运行已变化或暂停。')
    const {checkDispatchTarget} = await import('./issue-identity.mjs')
    const {checkRegressions} = await import('./acceptance-plan.mjs')
    if (run.scope==='workflow') checkRegressions(run.schedule)
    await checkDispatchTarget(root,run)
    const latest=await factoryOperation(root,false)
    if (latest.revision!==snapshot.revision || latest.head!==snapshot.head) throw Error('核验期间版本变化，请刷新。')
  }
  await check()
  return { ...snapshot, binding }
}

export async function factoryOperation(projectRoot, write, command, revisionOnly = false, verify) {
  const { readFactory, readFactoryRevision, writeFactory } = await import('./store.mjs')
  if (typeof revisionOnly !== 'boolean' || (write && revisionOnly)) throw new Error('Invalid factory read mode')
  if (write) {
    const define = command?.op === 'counter' && command.action === 'define'
    if (!define && !['create', 'pause', 'resume', 'promote', 'revise', 'record'].includes(command?.op)) {
      throw new Error('Unsupported factory panel operation')
    }
  } else if (command !== undefined) throw new Error('Factory reads do not accept commands')
  if (revisionOnly) return readFactoryRevision(projectRoot)
  return write ? writeFactory(projectRoot, command, verify) : readFactory(projectRoot)
}
