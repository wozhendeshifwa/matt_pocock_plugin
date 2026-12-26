import { readFactory } from './store.mjs'
import { factoryPrompt } from './factory-prompt.mjs'
import { checkRemoteTarget } from './issue-identity.mjs'
import { checkChildConditions, checkRegressions, requireChecklistPlan } from './acceptance-plan.mjs'

// A ticket number alone is never an execution capability. Require an explicit
// child reference in the saved plan and re-read live ownership and dependencies.
export async function childPrompt(root, {factoryMap, child, runId, revision, language='zh'}, host) {
  const reject = () => { throw Error('无法核实当前运行或可接子票，请刷新工厂。') }
  if (![factoryMap,child].every(n=>typeof n==='string' && /^[1-9]\d*$/.test(n) && Number.isSafeInteger(Number(n))) ||
      child===factoryMap || !['zh','en'].includes(language) || !['dsh','codex'].includes(host)) reject()
  const snapshot = await readFactory(root)
  const run = snapshot.runs.find(r=>r.map===factoryMap)
  if (!run || !runId || runId!==run.runId || String(snapshot.revision)!==revision ||
      run.scope!=='workflow' || run.target?.kind!=='map' || run.head!==snapshot.head ||
      !run.nodes?.length || !factoryPrompt(snapshot,run,{host,language})) reject()
  const matches = run.criteria.filter(c=>/^#([1-9]\d*)(?:\s|$)/.exec(c.text.trim())?.[1]===child)
  const item = matches[0]
  if (matches.length!==1 || !run.available.includes(item.id) ||
      !['prepared','ready','rework'].includes(item.status) || item.blockedBy?.length) reject()
  checkRegressions(run.schedule)
  await checkRemoteTarget(root,run.target,run.createdAt,run.nodes,run)
  const target = {kind:'child',number:Number(child),parent:Number(factoryMap)}
  const details = {}
  const [node,parent] = await checkRemoteTarget(root,target,run.createdAt,null,null,details)
  if (parent!==run.nodes[0] || node===parent || !details.availableTask) reject()
  checkChildConditions(item,details.specification)
  requireChecklistPlan([item],details.specification)
  const latest = await readFactory(root)
  if (latest.projectId!==snapshot.projectId || latest.revision!==snapshot.revision || latest.head!==snapshot.head ||
      latest.workerId || latest.draftBlocked) reject()
  const identity = 'runId='+runId+' revision='+revision+' head='+snapshot.head+' criterion='+item.id+
    ' mode='+run.mode+' strategy='+run.strategy
  const text = [(host==='dsh'?'/':'$')+'implement #'+child+(language==='en'?' · parent #':' · 父图 #')+factoryMap,identity,
    language==='en'
      ? 'Only the child ticket. Verify assignment, project, run, blockers and isolated workspace before work. Stop on change or pause. Start with a regression test. Return evidence to the coordinator. No map dispatch, closure or publishing. This draft grants no claim.'
      : '仅限子票。开工前核实分派、项目、运行、依赖与隔离工作树，变化或暂停即停。先写回归测试，向主管回报证据。不调度整图、不关图、不发布。取词不认领。'].join('\n')
  return {kind:'child',factoryMap,child,runId,revision,skill:'implement',text}
}
