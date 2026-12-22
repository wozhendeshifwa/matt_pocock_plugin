// Injected inside the upstream renderer so both desktop shells use the same flow.
export function RepositorySetup({ st, cwd, en }) {
  const h = React.createElement
  const [editing, edit] = React.useState(false)
  const [name, rename] = React.useState((cwd || '').split(/[\\/]/).filter(Boolean).pop() || '')
  const [visibility, choose] = React.useState('private')
  const [plan, preview] = React.useState(null)
  const [notice, report] = React.useState('')
  const [pending, wait] = React.useState(false)
  const lock = React.useRef(false)
  const t = (zh, english) => en ? english : zh
  const label = t('创建并发布','Create and publish')
  const button = (caption, onClick, primary=false) => h('button', {
    type:'button',className:'dsws-btn'+(primary?' primary':''),disabled:pending,onClick,
  },caption)
  async function submit() {
    if (lock.current) return
    if (!cwd || cwd!==st.cwd) return report(t('请重新打开当前工作区。','Reopen the active workspace.'))
    lock.current=true
    wait(true)
    report('')
    try {
      const result=await host.call('wf.initPublish',plan
        ? {cwd,phase:'confirm',token:plan.token}
        : {cwd,phase:'preview',name:name.trim(),visibility})
      if (!result || result.error || !(plan ? result.oid : result.token)) throw Error(result?.error || t('请核实仓库状态。','Check repository status.'))
      if (cwd!==st.cwd) return
      if (!plan) preview(result)
      else {
        preview(null)
        edit(false)
        flash(st,t('已推送到 ','Published to ')+result.repo,'success')
        refreshAll(st)
      }
    } catch (error) {
      preview(null)
      report(error.message || t('请检查仓库状态。','Check repository status.'))
    } finally { lock.current=false;wait(false) }
  }
  if (!editing) return button(label,()=>{report('');edit(true)},true)
  return h('div',{'data-repository-setup':'',style:{display:'grid',gap:10,width:'100%',minWidth:0,overflowWrap:'anywhere'}},
    h('strong',null,label),
    h('div',null,cwd),
    !plan && h('label',null,t('仓库名','Repository name'),
      h('input',{style:{width:'100%',boxSizing:'border-box'},value:name,disabled:pending,
        onChange:e=>rename(e.target.value),'aria-label':t('仓库名','Repository name')})),
    !plan && h('div',{style:{display:'flex',gap:12}},...['private','public'].map(v=>
      h('label',{key:v},h('input',{type:'radio',name:'repo-visibility',checked:visibility===v,disabled:pending,
        onChange:()=>choose(v)}),v==='private'?t('私有','Private'):t('公开','Public')))),
    plan && h('strong',null,plan.repo+' · '+(plan.visibility==='private'?t('私有','Private'):t('公开，所有人可见','Public, visible to everyone'))),
    plan && h('div',null,plan.files.length
      ? t('仅首次推送 README.md。请确认文件中没有敏感内容。','Publish only README.md. Check for sensitive content.')
      : t('仅创建空的首次提交，不上传工作区文件。','Create an empty first commit without uploading files.')),
    notice && h('div',{role:'alert'},notice),
    h('div',{style:{display:'flex',gap:8,flexWrap:'wrap'}},
      button(t('取消','Cancel'),()=>{preview(null);edit(false)}),
      plan && button(t('上一步','Back'),()=>preview(null)),
      button(pending?t('处理中…','Working…'):plan?t('确认创建并推送','Confirm and push'):t('预览首次推送','Preview first push'),submit,true)))
}

export function adaptBootstrap(client) {
  const anchor = 'const primaryBtn = primaryAction ? (function () {'
  const field = "const remoteBad = !!(remoteStep && remoteStep.status === 'fail')"
  if ([anchor,field].some(key=>client.split(key).length!==2)) throw Error('Environment check renderer changed')
  return client.replace(field,field+'\n  const setupProject=st.cwd')
    .replace('const ACTION_TYPE = Object.freeze',()=>RepositorySetup.toString()+'\nconst ACTION_TYPE = Object.freeze')
    .replace(anchor,`if (s.id==='gh:remote' && (remoteBad || s.status==='current') && !repoSync) {
      return h('div',{key:s.id,className:'dsws-ccard',style:{padding:12,marginBottom:8}},
        h('div',{style:{marginBottom:8}},curLang==='en'
          ? 'For an existing Git repository, link the GitHub remote named origin and recheck. Create and publish only for a new folder without Git.'
          : '已有 Git 仓库请先关联 GitHub 远端 origin，再点「重新检查」。仅未初始化 Git 的新目录可创建并发布。'),
        h(RepositorySetup,{key:setupProject,st,cwd:setupProject,en:curLang==='en'}))
    }
    ${anchor}`)
}
