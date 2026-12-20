import { runsFrom } from './run.mjs'
import { createSubprocessRunner } from './subprocess-runner.mjs'

// Closed fixtures. Neither a command nor a payload is imported from source history.
const variants = ['未测','尚未实测','not measured','not yet tested']
const base = ['未验证','待核实','未实测','not tested','N/A']
const actors = { test:'tester', codex:'tester', dsh:'tester', spec:'reader', quality:'auditor' }
const roles = [
  {spec:'tester'}, {quality:'reader'}, {quality:'tester'}, {codex:'reader'}, {dsh:'auditor'}
]
const normal = Object.keys(actors)
const reverse = ['test','quality','spec','codex','dsh']
const invalid = (value, i) => ({id:'missing-'+i, value, order:i%2 ? normal : reverse, reason:'proof'})
export const groups = {
  'proof-base': [...base.map(invalid), ...roles.map((change,i) => ({
    id:'role-'+i, change, order:i%2 ? reverse : normal, reason:'independent'
  })), {id:'valid',order:normal}],
  'proof-variants': variants.map(invalid),
  'host-disposal': ['completed','timeout','disposed'].map(id => ({id}))
}

function admission({order,value,change,reason}, replay) {
  const head = 'a'.repeat(64)
  const common = {criterion:'gate', caseId:'sample', op:'counter'}
  const commands = [
    {op:'create', title:'验证隔离门禁',scope:'workflow',strategy:'standard',mode:'autonomous',
      criteria:[{id:'gate',text:'核对双端记录',needs:normal,dependsOn:[]},
        {id:'next',text:'下游步骤',needs:['test'],dependsOn:['gate']}]},
    {...common,action:'define',input:'提交独立审查',expected:'凭据完整方可放行'},
    {...common,action:'verify',actor:'tester',result:'pass',actual:'两端回读均显示 1 条记录',proof:'隔离样例记录第 1 行'},
    ...order.map(kind => ({op:'evidence',kind,actor:change?.[kind] ?? actors[kind],
      criterion:'gate',result:'pass',proof:kind==='dsh' && value ? value : '运行本地回归，12 条通过'}))
  ]
  const log = [], steps = []
  let state = {unlocked:false}, rejection
  for (const input of commands) {
    const before = state
    const event = {version:head,at:new Date().toISOString(),command:{...input,projectId:'b'.repeat(64),
      head,map:'1',requestId:'probe-'+log.length,revision:log.length}}
    try {
      const [run] = replay([...log,event],head)
      log.push(event)
      state = {unlocked:run.available.includes('next'),status:run.criteria[0].status,missing:run.criteria[0].missing}
      steps.push({before,input,returned:state})
    } catch (error) {
      rejection = error.message
      steps.push({before,input,rejection,after:state})
      break
    }
  }
  const expected = {unlocked:!reason,reason:reason ?? null}
  const passed = reason ? !steps.some(s=>s.returned?.unlocked) &&
    steps.at(-1).input.op==='evidence' && rejection?.includes(reason) : !rejection && state.unlocked
  return {steps,expected,actual:{...state,rejection},passed:Boolean(passed)}
}

async function disposal(id) {
  const lifetime = new AbortController()
  const done = Promise.withResolvers()
  let active = 0, starts = 0, stops = 0, fire
  const timer = { timeout(callback, ms) { fire=callback; active++; return () => active-- } }
  const subprocess = { resolveExecutable:async name=>name, spawn() {
    starts++
    return {done:done.promise,terminate:()=>stops++}
  }}
  const run = createSubprocessRunner({subprocess,timer,lifetime:lifetime.signal})
  const state = () => ({active,starts,stops})
  const steps = [{before:state(),input:'read'}]
  const pending = run('fixture',[]).then(r=>r.exitCode,e=>e.message)
  await Promise.resolve()
  steps.push({before:state(),input:id})
  if (id==='completed') done.resolve({exitCode:0})
  else if (id==='timeout') fire()
  else lifetime.abort(new Error('disposed'))
  const outcome = await pending
  steps.at(-1).returned = {outcome,...state()}
  steps.push({before:state(),input:'late callback and second invocation after unload'})
  lifetime.abort(new Error('disposed'))
  done.resolve({exitCode:0})
  fire()
  const rejected = await run('fixture',[]).then(()=>false,e=>e.message==='disposed')
  const actual = {outcome,rejected,...state()}
  steps.at(-1).returned = actual
  const expected = {outcome:({completed:0,disposed:'disposed',timeout:'write command timed out'})[id],
    rejected:true,active:0,starts:1,stops:id==='completed'?0:1}
  return {steps,actual,expected,passed:Object.keys(expected).every(k=>expected[k]===actual[k])}
}

export async function measure(runner, fixture, replay = runsFrom) {
  const started = new Date().toISOString()
  const result = runner==='host-disposal' ? await disposal(fixture.id) : admission(fixture,replay)
  return {id:fixture.id,started,finished:new Date().toISOString(),...result}
}
