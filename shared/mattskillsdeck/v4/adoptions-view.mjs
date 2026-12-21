const terms = {
  active:['生效中','Active'], paused:['已暂停','Paused'], revoked:['已撤销','Revoked'],
  replaced:['已替代','Replaced'], retired:['来源已修订','Retired'], adopt:['采纳','Adopt'],
  pause:['暂停','Pause'], resume:['恢复','Resume'], revoke:['撤销','Revoke'], replace:['替代','Replace'],
  retire:['修订','Retire'], matched:['匹配','Matched'], excluded:['排除','Excluded'],
  uncertain:['待核实','Uncertain'], planned:['未执行','Not run'], pending:['缺证','Missing evidence'],
  passed:['通过','Passed'], failed:['实测失败','Failed'], blocked:['受阻','Blocked'], rework:['返工','Rework'],
}

const record = value=>value!==null && typeof value==='object' && !Array.isArray(value)
const texts = (...values)=>values.every(value=>typeof value==='string')
const flags = (...values)=>values.every(value=>value===undefined || typeof value==='boolean')
const revision = value=>Number.isSafeInteger(value) && value>0
const receipt = value=>value===undefined || record(value) &&
  [value.actual,value.proof].every(field=>field===undefined || typeof field==='string')

export function createAdoptions(React) {
  const h = React.createElement
  const line = (...children) => h('div',null,...children)
  function Controls({t, item, entries, disabled, control}) {
    const [confirm, setConfirm] = React.useState('')
    const [replacement, select] = React.useState('')
    const options = entries.filter(e=>e.id!==item.id && e.status==='active')
    const button = (label, action) => h('button',{type:'button',disabled,onClick:action},label)
    function save(type) {
      setConfirm('')
      control(item.map,{type,suggestion:item.id,...(type==='replace' && {replacement})})
    }
    const paused = item.status==='paused'
    if (confirm) return h('div',{className:'v4-row'},
      line(t('本项目后续任务不再应用此修订，保留历史及已发现的缺陷。','Stops future use in this project. History and known defects remain.')),
      confirm==='replace' && line('→ ',options.find(e=>e.id===replacement)?.action),
      button(confirm==='replace'?t('确认替代','Confirm replacement'):t('确认撤销','Confirm revocation'),()=>save(confirm)),
      button(t('取消','Cancel'),()=>setConfirm('')))
    return h('div',{className:'v4-row',style:{flexWrap:'wrap'}},
      button(paused?t('恢复改进','Resume improvement'):t('暂停改进','Pause improvement'),()=>save(paused?'resume':'pause')),
      button(t('撤销改进','Revoke improvement'),()=>setConfirm('revoke')),
      options.length>0 && h('select',{value:replacement,disabled,style:{maxWidth:'100%',minWidth:0},
        'aria-label':t('选择已采纳的新修订','Select adopted revision'),onChange:e=>select(e.target.value)},
        h('option',{value:''},t('选择已采纳的新修订','Select adopted revision')),
        options.map(e=>h('option',{key:e.id,value:e.id},'#'+e.map+' · '+e.criterion+' · r'+e.revision+' · '+e.action))),
      replacement && button(t('替代改进','Replace improvement'),()=>setConfirm('replace')))
  }

  return function Adoptions({t,snapshot,run,disabled,stale,control}) {
    const label = key=>Object.hasOwn(terms,key)?t(...terms[key]):key
    const {projectId,improvements,applications}=snapshot
    const warning = h('div',{role:'alert'},t('采纳记录待核实，请刷新核对项目和来源。','Check adoption data. Refresh and verify project and source.'))
    if (stale) return warning
    if (improvements===undefined) return null
    if (!record(improvements) || applications!==undefined && !record(applications) ||
      run.schedule!==undefined && !record(run.schedule) || !texts(projectId,run.map)) return warning
    const {entries,issues}=improvements
    const local = id=>typeof id==='string' && id.startsWith(projectId+'/')
    if (!Array.isArray(entries) || !Array.isArray(issues) || entries.some(e=>
      !record(e) || !texts(e.map,e.criterion,e.title,e.action,e.method,e.scenario,e.expected,e.status) ||
      !revision(e.revision) || e.scope!=='project' || !local(e.id) || !e.id.startsWith(projectId+'/'+e.map+'/') ||
      !snapshot.runs.some(r=>r.map===e.map) || !Array.isArray(e.history) ||
      e.history.some(event=>!record(event) || !texts(event.type,event.at) || !revision(event.revision) ||
        event.replacement!==undefined && !local(event.replacement)))) return warning
    const items = entries.filter(e=>e.status!=='rejected')
    const {decisions=[],requests=[],gate=[]}=run.schedule??{}
    const history=applications?.history??[]
    const rows=applications?.rows??[]
    if (![decisions,requests,gate,history,rows].every(Array.isArray) ||
      history.some(a=>a?.projectId!==projectId || !texts(a.map,a.criterion,a.runner,a.status) ||
        !revision(a.revision) || !flags(a.measured) || !receipt(a.receipt) ||
        !Array.isArray(a.sources) || a.sources.some(s=>!local(s?.id))) ||
      rows.some(r=>!local(r?.sourceId) || !texts(r.id,r.map,r.criterion,r.runner,r.scenario,r.status) ||
        !flags(r.scheduled,r.recurred,r.invalidated) || r.reuse!==undefined && !record(r.reuse)) ||
      decisions.some(d=>!local(d?.id) || !texts(d.criterion,d.status,d.reason)) ||
      gate.some(g=>!texts(g?.criterion) || !Array.isArray(g.issues) || g.issues.some(i=>!texts(i?.status,i?.reason))) ||
      requests.some(q=>!texts(q?.id) || !receipt(q.receipt) || q.projectId!==undefined && q.projectId!==projectId)) return warning
    const when = (map,revision)=>{
      const event=snapshot.runs.find(r=>r.map===map)?.events?.find(e=>e?.revision===revision)
      return 'r'+revision+(texts(event?.at)?' · '+event.at:'')
    }
    function result(a) {
      return line('#',a.map,' · ',a.criterion,' · ',when(a.map,a.revision),' · ',a.runner,' · ',
        a.measured?label(a.status):t('未取得有效实测','No valid measurement'),
        ' · ',a.receipt?.actual,' · ',a.receipt?.proof)
    }
    function detail(item) {
      const decisionsHere=decisions.filter(d=>d.id===item.id)
      const attempts=history.filter(a=>a.projectId===projectId && a.sources.some(s=>s.id===item.id))
      return h('details',{key:item.id,className:'v4-card'},
        h('summary',null,label(item.status),' · #',item.map,' · ',item.criterion,' · ',item.action),
        line(item.title,' · ',item.method,' · ',item.scenario,' → ',item.expected),
        line(t('最近应用','Latest application'),' · ',attempts.length?result(attempts.at(-1)):t('暂无记录','None')),
        h('strong',null,t('当前任务','Current task'),' #',run.map),
        !decisionsHere.length && line(item.status==='active'?t('暂无后续匹配记录','No follow-up match yet'):t('不再安排新检查','No new checks')),
        decisionsHere.map(d=>h('div',{key:d.criterion},
          line(d.criterion,' · ',label(d.status),' · ',d.reason),
          rows.filter(r=>r.sourceId===item.id && r.map===run.map && r.criterion===d.criterion).map(r=>{
            const request=requests.find(q=>q.id===r.id)
            return h('div',{key:r.id},r.runner,' · ',r.scenario,' · ',label(r.status),
              r.reuse && t(' · 沿用',' · Reused'),r.invalidated && t(' · 有过期记录',' · Prior result expired'),
              r.recurred && t(' · 曾复发',' · Recurred'),
              request?.receipt && line(request.receipt.actual,' · ',request.receipt.proof),
              !r.scheduled && line(t('等待获准执行对应步骤','Waiting for authorized execution')))
          }))),
        h('details',null,h('summary',null,t('变更与实测历史','Changes and observations')),
          item.history.map(e=>h('div',{key:e.revision},label(e.type),' · r',e.revision,' · ',e.at,
            e.replacement && ' → '+e.replacement)),
          attempts.map((a,i)=>h('div',{key:a.id+':'+i},result(a)))),
        ['active','paused'].includes(item.status) && h(Controls,{key:snapshot.revision+':'+run.map,
          t,item,entries:items,disabled,control}))
    }
    return h('details',{style:{minWidth:0,overflowWrap:'anywhere',maxWidth:'100%'}},
      h('summary',null,t('项目采纳','Project adoptions'),' · ',items.length),
      line(t('仅本项目 · 自动匹配后续相关任务。改进开关不改变任务暂停状态。','Project only · applies to relevant tasks automatically. Controls do not resume tasks.')),
      issues.length>0 && warning,
      !items.length && line(t('暂无项目采纳','No adoptions yet')),
      gate.flatMap(g=>g.issues.map((issue,i)=>h('div',{key:g.criterion+':'+i},
        g.criterion,' · ',label(issue.status),' · ',issue.reason,' · ',t('核实后按原方法复测','Verify and retest using the original method')))),
      items.map(detail))
  }
}
