import { createHash } from 'node:crypto'

const hash = text => typeof text==='string' ? createHash('sha256').update(JSON.stringify(text)).digest('hex') : null
const path = value => typeof value==='string' ? value.replaceAll('\\','/') : undefined
const canonical = value => /^[a-z]:\//i.test(value) ? value.toLowerCase() : value
const inventory = sessions => Array.isArray(sessions) && sessions.every(s=>typeof s?.id==='string' && s.id) &&
  new Set(sessions.map(s=>s.id)).size===sessions.length

// Both localized templates name the document twice and state the project.
// An unrelated draft containing the same basename is insufficient.
function documentDigest(draft) {
  const match=draft?.match(/^读取交接记录 (.+)（文件 (.+)）。\s+项目：([^\n\r]+)/) ??
    draft?.match(/^Read handoff record (.+) \(file (.+)\)\.\s+Project: ([^\n\r]+)/)
  if (!match) return null
  const [,file,name,root]=match
  return canonical(file)===canonical(root.replace(/\/+$/,'')+'/.scratch/handoff/'+name) ? hash(canonical(file)) : null
}

// The executor supplies a read-only host inventory on each side of the
// operation. Retain neither composer text nor chat identifiers in the report.
export async function observeHandoff(read) {
  const before=await read()
  const ids=inventory(before?.sessions) && new Set(before.sessions.map(s=>s.id))
  const origin=ids && before.sessions.find(s=>s.id===before.active)
  const original=hash(origin?.draft)
  const source=origin?.projectId
  const initial=origin?.sentCount
  const file=path(before?.handoffPath)
  // The active host's project root must be read independently of both the
  // handoff link and the prefilled document. Keep only a digest of the file.
  const root=path(origin?.projectRoot)
  const folder=file?.match(/^(.*)\/\.scratch\/handoff\/[^/:\r\n]+\.md$/i)?.[1]
  const expected=root && /^(?:[a-z]:)?\//i.test(root) && !/(?:^|\/)\.{1,2}(?:\/|$)/.test(root) &&
    folder!==undefined && canonical(folder)===canonical(root.replace(/\/+$/,'')) ? hash(canonical(file)) : null
  const id=origin?.id
  return async ()=>{
    const after=await read()
    if (!id || !inventory(after?.sessions)) return null
    const added=after.sessions.filter(s=>!ids.has(s.id))
    const old=after.sessions.find(s=>s.id===id)
    const target=added.find(s=>s.id===after.active)
    const draft=path(target?.draft)
    return {source,project:target?.projectId,current:old?.projectId,count:added.length,
      expected,file:documentDigest(draft),prefill:draft===undefined ? null : !!draft.trim(),
      initial,final:old?.sentCount,sent:target?.sentCount,before:original,after:hash(old?.draft)}
  }
}

export function handoffGaps(m,project,drafts) {
  if (!m) return ['missing handoff']
  const gaps=[]
  function check(field,values,ok) {
    if (values.some(v=>v==null || v==='')) gaps.push('missing '+field)
    else if (!ok) gaps.push('mismatch '+field)
  }
  const digest=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value)
  const projects=[m.source,m.project,m.current]
  check('project',projects,projects.every(p=>p===project))
  check('count',[m.count],m.count===1)
  check('file',[m.file,m.expected],digest(m.expected) && m.file===m.expected)
  check('prefill',[m.prefill],m.prefill===true)
  check('sent',[m.sent,m.initial,m.final],m.sent===0 && Number.isSafeInteger(m.initial) && m.initial>=0 && m.final===m.initial)
  check('original',[m.before,m.after,drafts?.before,drafts?.after],digest(m.before) && m.before===m.after &&
    m.before===drafts?.before && m.after===drafts?.after)
  if (Object.keys(m).some(k=>!['source','project','current','count','expected','file','prefill','initial','final','sent','before','after'].includes(k)))
    gaps.push('unsupported handoff field')
  return gaps
}
