import {englishGap} from './criterion-detail.mjs'

export function progressView(h,t,run,stale){
  if(!run.progressSummary)return null
  const {counts:c,rows,plan,removed,tasks}=run.progressSummary
  const reason=value=>t(value,englishGap(value))
  const line=(...children)=>h('div',null,...children)
  const impact={direct:t('直接影响','Direct'),indirect:t('依赖影响','Indirect'),unknown:t('待核实 · 扩大复验','Unknown · widen checks'),unaffected:t('输入未变','Unchanged inputs')}
  const original=prior=>prior&&h('details',null,
    h('summary',null,t('原始证据','Original evidence'),' · r',prior.revision),
    line(prior.text),line(prior.head),
    ...prior.proofs.map(p=>line(t.term(p.kind),' · ',p.actor,' · ',p.proof)))
  return h('section',{className:'v4-card',style:{overflowWrap:'anywhere',minWidth:0}},
    line(t('已实现','Implemented'),' ',c.implemented??'—',' / ',c.tasks??'—'),
    line(t('历史已验收','Previously accepted'),' ',c.historical??'—',' / ',c.total??'—'),
    line(t('当前已验收','Currently accepted'),' ',stale?'—':c.current??'—',' / ',c.total??'—'),
    h('details',null,h('summary',null,t('实现任务与验收项','Task and criterion mapping')),
      ...tasks.map(task=>line(task.id,' → ',task.criteria.join(', '),' · ',task.proof||t('未知','Unknown')))),
    h('details',null,h('summary',null,t('复验计划','Recheck plan'),' · ',plan.length),
      line(t('同层无阻塞项可并行，暂停时不执行。','Unblocked peers may run in parallel. Paused runs stay idle.')),
      ...plan.map(p=>line(p.level,' · ',p.criteria.join(', '),' · ',reason(t.term(p.method)),' · ',p.host,
        p.evidence?.join(', '),p.blocked.length>0&&t(' 等待 ',' Waiting for '),p.blocked.join(', ')))),
    ...rows.map(r=>h('details',null,
      h('summary',null,r.id,' · ',stale?t('待核实','Unverified'):t.term(r.status)),
      line(t('当前版本 ','Current '),r.head),
      r.blocked.length>0&&line(t('依赖阻塞 ','Blocked by '),r.blocked.join(', ')),
      ...r.issues.map(i=>line(reason(i.reason))),
      ...r.triggers.map(([op,key,revision])=>line('r',revision,' · ',t.term(op),' · ',key)),
      r.impact&&line(impact[r.impact.type],' · ',r.impact.gaps.map(reason).join(', '),
        ...r.impact.paths.map(p=>line(p.join(' → '))),
        ...r.impact.inputs.map(([key,before,after])=>line(key,' · ',before,' → ',after))),
      r.prior&&r.prior.head!==r.head&&r.status==='accepted'&&line(t('沿用 · 原检查、输入与依赖未变','Reused · unchanged check, inputs and dependencies')),
      original(r.prior),
      ...run.schedule.requests.filter(q=>q.check.criteria.includes(r.id)).map(q=>line(q.check.method,' · ',q.status,
        q.impact?.type&&line(impact[q.impact.type],q.impact.previous,' → ',q.impact.current,
          ...q.impact.paths.map(p=>line(p.join(' → '))),...q.impact.gaps.map(g=>line(reason(g))),
          ...(q.impact.inputs??[]).map(([key,before,after])=>line(key,' · ',before,' → ',after))),q.reuse&&line(q.reuse.head,' → ',q.reuse.current,' · ',q.reuse.proof))))),
    ...removed.map(r=>line(t('已移除 ','Removed '),r.id,original(r))))
}
