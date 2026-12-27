import {hasObservation,normalizedText} from './observation.mjs'
import {nativeMethod} from './native-check.mjs'

const recovery={
  method:'请改用受支持的方法，或修订为可核验的独立复核',
  environment:'请恢复所需环境并重新检查',
  role:'请指定具备资格的执行者并核实可用性',
  evidence:'请补齐需要保留的原始证据和位置',
  procedure:'请写明可重复操作',
  expected:'请补齐可观察结果',
  version:'请明确适用版本',
}

function specified(value,field){
  if(!hasObservation(value,2000,2)) return false
  if(/^(?:不可用|待补充|缺失|待分配|未指定|缺少|unavailable|offline|missing)$/i.test(value.trim())) return false
  return !['environment','role','evidence'].includes(field) || !resourceGap(value)
}

export function startsWork(event){
  return event.op==='progress' && (event.state==='running' || event.workerId || event.inputs || event.task)
}

// A setup verb may describe the feature under test. Require an adjacent
// resource ("环境未启动", "未启动测试环境") or a standalone status.
const setupResource='(?:(?:测试|执行|验证|运行)?环境(?:条件|要求)?|(?:复核|审查|审核|执行|测试|验证)(?:人员?|者|员)|角色|资格|资质|权限|凭据|证据|codex|dsh)'
const setupStatus='(?:尚|仍|暂|还)?(?:未|待|没有|没能|无法)(?:满足|搭建|配置|安装|到位|启用|启动)'
const setupGap=new RegExp(`${setupResource}${setupStatus}|${setupStatus}${setupResource}|^${setupStatus}$`,'u')

// Only capacity declarations make a claim about resources. A status can come
// before or after the resource name, or in a clause of a longer confirmation.
function resourceGap(value){
  const text=normalizedText(value).replace(/\b(is|are|has|have|was|were)n['’]t\b/gu,'$1 not')
    .replace(/[\p{P}\p{S}\s]+/gu,' ').trim()
  const compact=text.replace(/ /g,'')
  const unconfirmed=/(?:未|待|没有|没能|无法)(?:明确|指定|分配|安排|提供|补充?|确认|核实|核验|验证|落实|就绪|准备好|通过|具备)/u
  const missing=/(?:缺|无|没有|未找到|未配备|不符合|不满足)(?:可用的?)?(?:独立)?(?:复核|审查|审核|执行|测试|验证)?(?:人员?|者|员)?的?(?:资格|资质|凭据|证据|证明|环境|角色|权限)/u
  const absent=/(?:缺|无|没有|未找到|未配备)(?:可用的?|合格的?)?(?:独立)?(?:复核|审查|审核|执行|测试|验证)(?:人员?|者|员)/u
  const invalid=/(?:资格|资质|凭据|证据|环境|角色|执行者|复核人)(?:暂?无|没有|不足|不符|未知|不满足)/u
  if([setupGap,unconfirmed,missing,absent,invalid].some(pattern=>pattern.test(compact)) ||
      /不可用|无法使用|离线|缺失|缺少|缺乏|不具备|不具有|待定|不合格/u.test(compact)) return true

  return /\b(?:unassigned|unspecified|unqualified|unavailable|unverified|unconfirmed|offline|missing|ineligible)\b/u.test(text) ||
    /\b(?:tbd|todo|pending|unknown|undefined|null|none|n ?a)\b/u.test(text) ||
    /\bnot (?:yet )?(?:been )?(?:assigned|specified|qualified|eligible|confirmed|verified|checked|provided|available|ready)\b/u.test(text) ||
    /\bno (?:available |qualified )?(?:independent )?(?:review(?:er)? )?(?:qualifications?|credentials?|reviewers?|executors?|roles?|environment|evidence|proof|access)\b/u.test(text)
}

// Use the same gate for new confirmations and older, still readable records.
export function confirmationGap(entry,method){
  if(!entry?.available) return
  for(const field of ['proof','qualification']){
    if(field==='qualification' && method!=='independent' && entry[field]===undefined) continue
    const value=entry[field]
    if(!hasObservation(value) || resourceGap(value)) return field
  }
}

// This is a live dispatch check. Never reinterpret historical progress events.
export function preflight(run,selected,head){
  const gaps=[]
  // Unstructured legacy runs retain their original compact-plan contract.
  if(run.scope!=='workflow' || !run.criteria.some(i=>i.plan?.conditions)) return gaps
  for(const item of run.criteria){
    if(run.target.kind==='map' && item!==selected) continue
    const conditions=item.plan?.conditions
    if(!conditions){
      gaps.push(item.id+' · conditions · 请按原票补齐逐项验证计划')
      continue
    }
    const native=item.needs.some(k=>k==='codex'||k==='dsh')
    const unsupported=native && nativeMethod(item)==='blocked'
    const boundary=run.events.findLast(e=>e.op==='pause' || e.op==='promote' ||
      e.op==='revise' && e.affected.includes(item.id))?.revision ?? 0
    for(const condition of conditions) for(const check of condition.checks){
      const add=(field,step=recovery[field])=>gaps.push(item.id+' · '+condition.id+'.'+check.id+' · '+field+' · '+step)
      for(const field of Object.keys(recovery)){
        if(field==='method' ? unsupported || check.method==='unsupported' : !specified(check[field],field)) add(field)
      }
      const receipt=run.records.findLast(r=>r.section==='preflight' && r.revision>boundary &&
        r.entry.criterion===item.id && r.entry.condition===condition.id && r.entry.check===check.id)
      const gap=confirmationGap(receipt?.entry,check.method)
      if(gap) add(gap,'请核实取证依据与独立复核资格，重新登记 preflight 记录')
      if(!receipt || receipt.head!==head || !receipt.entry.available){
        add('environment','请现场核对方法、执行者、环境和取证路径，登记 preflight 记录'+
          (receipt?.head===head ? ' · '+receipt.entry.proof : ''))
        if(check.method==='independent') add('qualification','请核实独立复核人资格并记录依据')
      }
    }
  }
  return gaps
}

export function filterDispatch(run,head){
  if(run.scope!=='workflow' || run.paused || run.status==='accepted') return
  const blocked=new Set()
  for(const item of run.criteria){
    if(run.target.kind==='map' && item.status==='accepted') continue
    const gaps=preflight(run,item,head)
    if(!gaps.length) continue
    if(run.target.kind==='map') blocked.add(item.id)
    else for(const other of run.criteria) blocked.add(other.id)
    run.next.push(...gaps)
    run.nextEn.push(...gaps.map(gap=>gap.split(' · ').slice(0,3).join(' · ')+' · Check the plan, confirm resources and record preflight before starting.'))
    if(run.target.kind!=='map') break
  }
  run.available=run.available.filter(id=>!blocked.has(id))
  for(const item of run.criteria){
    if(blocked.has(item.id) && ['prepared','ready'].includes(item.status)) item.status='blocked'
  }
  if(blocked.size && !run.available.length && !run.criteria.some(i=>['running','waiting'].includes(i.status)))
    run.preflightBlocked=true
  if(blocked.size && !run.available.length && ['prepared','ready'].includes(run.status)) run.status='blocked'
}
