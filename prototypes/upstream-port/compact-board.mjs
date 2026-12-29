import {criterionDisclosure,remoteRecheck} from '../../shared/mattskillsdeck/v4/criterion-detail.mjs'

// Injected into the same renderer for both hosts. Reuse the read-only detail
// routes and the upstream filter, paging and sorting state.
function CompactBoard({st,h,rows,render,fold,sort,include}){
  const snapshot=st.snapshot
  const project=snapshot?.workspaceRoot||st.cwd
  const repo=snapshot?.repo
  const repository=repo?.owner&&repo?.name?repo.owner+'/'+repo.name:snapshot?.repository?.name
  const scope=actionDraftKey(st,'','')
  const en=tr('nav.handoff')==='Handoff'
  const t=(zh,english)=>en?english:zh
  const [result,show]=React.useState(null)
  const navigation=ctx.get('factoryNavigation')
  React.useEffect(()=>{
    if(!navigation||!project||!repository||snapshot?.selection?.backendId!=='github')return
    let live=true
    const publish=value=>{
      if(live&&st.snapshot===snapshot&&scope===actionDraftKey(st,'',''))show({snapshot,scope,value})
    }
    // Start after the shell has subscribed, including in strict mode.
    Promise.resolve().then(()=>live&&navigation.open({overview:true,project,repository}))
      .then(publish,()=>publish(null))
    return ()=>{live=false}
  },[snapshot,scope,navigation,project,repository])
  const overview=result?.snapshot===snapshot&&result.scope===scope?result.value:null
  const query=String(st.specSearch||'').trim().toLowerCase()
  const index=specIndex(st)
  const list=value=>Array.isArray(value)?value:value?.nodes||[]
  const isMap=row=>row.type==='map'||list(row.labels).some(l=>(l.name||l)==='wayfinder:map')
  const parents=new Map(),children=new Map()
  const key=specIdentity
  const board=React.useRef(null)
  const [checks,saveChecks]=React.useState(null)
  React.useEffect(()=>{
    const el=board.current
    function receive({detail}){
      if(!detail||detail.revision!==overview?.revision)return
      saveChecks(previous=>{
        const invalid=new Set(previous?.overview===overview?previous.invalid:[])
        for(const check of [detail,...detail.children??[]]){
          if(check.current===false)invalid.add(check.number)
          else if(check.current===true)invalid.delete(check.number)
        }
        return {overview,invalid,rows:detail.rows??(previous?.overview===overview?previous.rows:undefined)}
      })
    }
    el.addEventListener('msd-remote-check',receive)
    return ()=>el.removeEventListener('msd-remote-check',receive)
  },[overview])
  const returning=React.useRef(null)
  function remember(e,id){
    const frame=st.navStack?.[0]
    const trigger=e.target.closest('.dsws-aggrow')
    if(!frame||!trigger||trigger.closest('article')!==e.currentTarget)return
    st.compactOrigin={frame,scope,id,top:trigger.getBoundingClientRect().top}
  }
  React.useLayoutEffect(()=>{
    const origin=st.compactOrigin
    if(origin?.back){
      delete st.compactOrigin
      if(origin.scope!==scope)return
      const item=Array.from(board.current.querySelectorAll('article')).find(el=>el.dataset.origin===origin.id)
      const trigger=item?.querySelector('.dsws-aggrow')
      if(!trigger||document.activeElement!==document.body)return
      trigger.focus({preventScroll:true})
      returning.current={trigger,top:origin.top}
    }
    // The local progress read can change row heights after the list mounts.
    const saved=returning.current
    if(!saved)return
    if(document.activeElement===saved.trigger){
      for(let el=board.current.parentElement;el;el=el.parentElement){
        if(el.scrollHeight>el.clientHeight&&/auto|scroll/.test(getComputedStyle(el).overflowY)){
          if(saved.scrollTop===undefined||saved.scrollTop===el.scrollTop){
            el.scrollTop+=saved.trigger.getBoundingClientRect().top-saved.top
            saved.scrollTop=el.scrollTop
          }
          break
        }
      }
    }
    if(result||!navigation)returning.current=null
  },[scope,result,navigation])
  const conflict=new Set()
  function link(id,parent){
    // A page can supersede an older reverse edge in a snapshot or map.
    const child=index.byId.get(id)
    if(child?.parentStatus==='external'||child?.parentStatus==='none')return
    if(parents.has(id)&&parents.get(id)!==parent)conflict.add(id)
    parents.set(id,parent)
  }
  for(const row of index.pool){
    if(row.parentKey!=null)link(key(row),key({key:row.parentKey,effortId:row.effortId}))
    const owner=index.specs.get(key(row))||index.pageMaps.get(key(row))||row
    for(const child of owner.children||[])link(key(child),key(row))
  }
  for(const map of snapshot?.maps||[])for(const child of map.tickets||[]){
    link(key(child),key(map))
  }
  for(const [child,parent] of parents){
    const owner=index.byId.get(parent)
    if(owner?.childrenRead?.state==='complete'&&Array.isArray(owner.children)&&
       !owner.children.some(row=>key(row)===child))conflict.add(child)
    if(conflict.has(child))continue
    if(!children.has(parent))children.set(parent,[])
    const row=index.byId.get(child)
    if(row&&!row.isPullRequest)children.get(parent).push(row)
  }
  const visible=new Set(rows.map(key))
  const paths=new Set()
  const filtering=!!query||!!st.stateFilter&&st.stateFilter!=='all'||st.lblFilters?.length>0||st.effFilters?.length>0
  if(filtering)for(const row of index.pool){
    if(!row.isPullRequest&&parents.has(key(row))&&include(row)&&
      (!query||('#'+row.number+' '+row.title).toLowerCase().includes(query)))visible.add(key(row))
  }
  const roots=new Map()
  const pending=new Map()
  for(let row of rows.concat(index.pool.filter(row=>visible.has(key(row))&&parents.has(key(row))))){
    const source=row
    const seen=new Set()
    while(row&&parents.has(key(row))){
      if(seen.has(key(row))||conflict.has(key(row))){row=null;break}
      seen.add(key(row))
      row=index.byId.get(parents.get(key(row)))
      if(row)paths.add(key(row))
    }
    if(row)roots.set(key(row),row)
    else pending.set(key(source),source)
  }
  const expanded=st.compactExpanded?.scope===scope?st.compactExpanded.ids:new Set()
  function toggle(id){
    const ids=new Set(expanded)
    if(ids.has(id))ids.delete(id)
    else ids.add(id)
    st.compactExpanded={scope,ids}
    emit(st)
  }
  function branch(row,depth=0){
    const id=key(row)
    const all=children.get(id)||[]
    const nested=sort(all.filter(child=>!filtering||visible.has(key(child))||paths.has(key(child))))
    const latest=checks?.overview===overview?checks?.rows:undefined
    const match=(latest??overview?.rows)?.filter(r=>r.number===Number(row.number)&&
      (r.parent??null)===(parents.has(id)?Number(index.byId.get(parents.get(id))?.number):null))
    let run=match?.length===1&&!row.effortId?match[0]:null
    if(run&&checks?.overview===overview&&checks?.invalid.size){
      const invalid=checks.invalid
      const all=invalid.has(run.number)||invalid.has(run.parent)
      if(all||run.details?.some(d=>invalid.has(d.number))){
        run={...run,state:run.state==='passed'?'stale':run.state,counts:{...run.counts,current:null},
          details:run.details?.map(d=>d.state==='passed'&&(all||invalid.has(d.number))?remoteRecheck(d):d)}
      }
    }
    const c=run?.counts
    const map=isMap(row)
    const stats=map&&findMapByIdentity(snapshot?.maps,row.number,effortOf(row))?.stats
    const auto=filtering&&paths.has(id)
    const open=!!auto||expanded.has(id)
    const metric=(label,n,total)=>{
      const fraction=total>0&&n!=null?Math.min(1,Math.max(0,n/total)):0
      return h('span',{key:label,style:{'--done':fraction*100+'%'}},label+' ',h('b',null,(n??'—')+'/'+(total??'—')))
    }
    const owners=list(row.assignees).map(a=>a.login||a.name||(typeof a==='string'?a:'?')).join(', ')
    const blocks=[...new Set([...list(row.blockedBy).map(d=>d?.number??d?.key??d),...row.dependenciesRead?.openKeys||[]])].filter(n=>typeof n!=='object')
    const uncertain=specDependenciesUnknown(st,row)||row.blockedBy?.totalCount>list(row.blockedBy).length
    const phase=run?.paused?'paused':run?.execution
    const progress={
      running:t('执行中','In progress'),queued:t('已排队','Queued'),review:t('已提交，待审查','Submitted for review'),
      paused:t('已暂停','Paused'),stopPending:t('正在停止','Stopping'),waiting:t('等待中','Waiting'),
      blocked:t('执行受阻','Execution blocked'),rework:t('返工中','Rework'),ready:t('待执行','Ready'),
      accepted:t('已完成实施','Implemented')
    }[phase]
    const label={conflict:t('归属冲突','Conflict'),failed:t('失败','Failed'),stale:t('当前版本待复验','Recheck current version'),
      pending:t('待验证','Pending'),blocked:t('阻塞','Blocked'),unknown:t('证据不全','Unverified')}[run?.state]
    const warning=run?.paused?t('已暂停','Paused'):uncertain?t('依赖未知','Unknown dependencies'):blocks.length?t('核对前置 ','Check dependencies ')+blocks.map(n=>'#'+n).join(', '):
      label?label+' '+(run.first||''):run?.blocked?t('待核验 ','Check ')+(run.first||run.blocked):
      overview&&!match?.length&&!row.effortId?t('未进入工厂','Not in factory'):!c||c.current==null?t('缺少可核实证据','Evidence unavailable'):
      run.state==='passed'?t('本地通过','Locally passed'):null
    return h('article',{key:id,'data-board-item':row.number,'data-origin':id,onClick:e=>remember(e,id),style:{minWidth:0,padding:'10px 0',borderBottom:'1px solid var(--dsw-alias-border-l1)',overflowWrap:'anywhere'}},
      render(row),
      h('div',{className:'msd-measures msd-progress'},
        map?metric(t('已关票','Closed'),stats?.closed,stats?.total):h('span',null,row.state==='CLOSED'?t('已关票','Closed'):t('开放','Open')),
        metric(t('已实现','Built'),c?.implemented,c?.tasks),
        metric(t('历史验收','Past'),c?.historical,c?.total),
        metric(t('当前验收','Current'),c?.current,c?.total)),
      h('div',{className:'msd-measures'},
        owners&&h('span',null,owners),
        progress&&!run.paused&&h('span',{'data-execution':phase},t('执行 · ','Work · '),progress),
        label&&warning&&!warning.includes(label)&&h('strong',null,label),warning&&h('strong',null,label&&warning.startsWith(label)?t('验收 · ','Checks · '):'',warning),
        nested.length>0&&h('button',{type:'button','aria-expanded':open,disabled:!!auto,className:'dsws-btn',
          onClick:()=>toggle(id)},(open?t('收起','Collapse'):t('展开','Expand'))+' · '+nested.length)),
      run?.details?.length>0&&h('details',{'data-board-checks':row.number},
        h('summary',null,t('验收详情','Check details'),' · ',run.details.length,' · r',overview.revision),
        ...run.details.map(d=>criterionDisclosure(h,t,d))),
      (row.childrenRead&&row.childrenRead.state!=='complete'||map&&stats?.total>all.length)&&
        h('small',null,t('子票读取不全','Partial child list')),
      open&&h('div',{style:{borderInlineStart:'2px solid var(--dsw-alias-border-l1)',paddingInlineStart:depth<2?10:0}},
        nested.map(child=>branch(child,depth+1))))
  }
  function group(map,title){
    const items=sort([...roots.values()].filter(row=>isMap(row)===map))
    return h('section',{'data-board-section':map?'maps':'issues'},
      h('h3',{style:{fontSize:14,margin:'16px 0 4px'}},title),
      items.length?items.map(row=>branch(row)):h('small',null,t('暂无匹配项','No matches')))
  }
  return h('div',{ref:board,'data-compact-board':'',style:{minWidth:0,overflowAnchor:'none'}},
    h('style',null,'[data-head-tier]{flex-wrap:wrap}[data-compact-board] .msd-measures{display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px;font-size:12px;line-height:1.65;margin-top:4px;font-variant-numeric:tabular-nums}[data-compact-board] .dsws-aggrow{height:auto!important;max-height:none!important;flex-wrap:wrap;min-width:0}[data-compact-board] .dsws-aggrow>div{flex-wrap:wrap!important;min-width:0}[data-compact-board] .dsws-aggrow>div:first-child>span:nth-child(2){flex:1 1 65%!important}[data-compact-board] .dsws-tt-wrap{white-space:normal!important;overflow-wrap:anywhere!important;max-height:none!important;-webkit-line-clamp:unset!important;overflow:visible!important;display:block!important}[data-compact-board] button{max-width:100%;white-space:normal}'),
    h('small',null,repository||project,overview?' · '+t('本地快照，远端待核 · ','Local only · ')+overview.at:t(' · 本地进度未知',' · Local progress unknown')),
    (pending.size>0||conflict.size>0)&&h('div',{role:'status'},t('部分父票待核实，暂不归类','Waiting for parent issues'),
      ...Array.from(pending,([id,row])=>h('div',{key:id,'data-pending-parent':''},render(row)))),
    group(true,t('规格地图','Spec maps')),group(false,t('独立工单','Standalone issues')),fold)
}

export function adaptCompactBoard(source){
  const start=source.indexOf('// KPI 行 + 环境提示')
  const end=source.indexOf('// effort 筛选行',start)
  const render=source.indexOf('// #374：状态过滤渲染',end)
  const fold=source.indexOf("(st.stateFilter === 'all' && !String(st.specSearch",render)
  const tail=source.indexOf('\n      ])\n    }',fold)
  if(start<0||end<0||render<0||fold<0||tail<0)throw Error('Compact board boundary changed')
  const toggle=source.slice(fold,tail).replace("h('details', { style:","h('details', { open:!!st.closedFoldOpen, style:").replace(/h\('div', null, filteredFoldRows\.map.*$/m,'null,')
  const body=`h(CompactBoard,{st,h,
    sort:sortIssues,include:x=>effPass(x)&&(!(st.lblFilters||[]).length||byLabel(x))&&
      (st.stateFilter==='all'||(st.stateFilter==='closed'?x.state==='CLOSED':x.state!=='CLOSED'&&
        (st.stateFilter==='blocked'?isOccupied(st,x):st.stateFilter==='frontier'?!isOccupied(st,x):true))),
    rows:filteredOpen.concat(showClosedList&&['all','closed'].includes(st.stateFilter)?filteredClosed:st.stateFilter==='all'&&st.closedFoldOpen?filteredFoldRows:[]),
    render:x=>listIssueRow(h,st,x,x.state!=='CLOSED',narrow,blockOf,colorOf,multiEffort),
    fold:${toggle}}),`
  return (source.slice(0,start)+source.slice(end,render)+body+source.slice(tail))
    .replace("key: 'stf-' + k,", "key: 'stf-' + k, 'aria-pressed':on,")
    .replace("key: 'srt-' + k,", "key: 'srt-' + k, 'aria-pressed':on,")
    .replace('const out = st.navStack.length ? st.navStack.pop() : null',match=>match+'\n      if(out && st.compactOrigin?.frame===out) st.compactOrigin.back=true')
    .replaceAll("label => label.name === 'wayfinder:map'", "label => (label.name||label) === 'wayfinder:map'")
    .replace("return l.name === 'wayfinder:map'", "return (l.name||l) === 'wayfinder:map'")
    .replace("return ls.indexOf(l.name) >= 0","return ls.indexOf(l.name||l) >= 0")
    .replace("placeholder: '搜索任务（含规格子票）'", "placeholder: tr('nav.handoff')==='Handoff'?'Search maps and issues':'搜索地图和工单'")
    .replace('const ListTab =',()=>remoteRecheck.toString()+'\n'+criterionDisclosure.toString()+'\n'+CompactBoard.toString()+'\nconst ListTab =')
    .replace('isOpen && !blocked ? h(\'div\', { style: { minWidth: 0 } }, mkRowAction(st,x,narrow,colorOf)) : null','mkRowAction(st,x,narrow,colorOf)')
    .replace('(isMap && mapObj && mapObj.stats && !mapClosed) ? ringOf(mapObj.stats) : null','null')
}
