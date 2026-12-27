import '../../shared/mattskillsdeck/v4/github-read.fixture.mjs'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { registerContextPressure, readContextPressure, reportResult } from './host/context-pressure.mjs'
import { registerHandoffTool, recordHandoffDraft } from './host/handoff-tool.mjs'
import { mapExecutionRequest } from '../../shared/mattskillsdeck/map-execution-prompt.mjs'
import { dshSkillText } from './host/skill-invocation.mjs'
import { VENDOR_SKILL_NAMES, SUPPLEMENTAL_SKILL_NAMES } from './host/skill-catalog.mjs'
import { createReadRpc } from './host/read-rpc.mjs'
import { readFactory, writeFactory } from '../../shared/mattskillsdeck/v4/store.mjs'

// Desktop 0.2.2 event, projection and guard contracts. No external sessions.
test('DSH only acknowledges the matching registration after durable readback',()=>{
  const request={map:'42',op:'evidence',requestId:'item'}
  const row={requestId:'item',status:'registered',proofState:'intact'}
  const result={revision:7,runs:[{map:'42',registrations:[row]}]}
  assert.equal(reportResult(result,request).status,'recorded')
  for(const status of ['pending','invalidated','conflict']){
    row.status=status
    assert.equal(reportResult(result,request).status,status)
  }
  row.status='registered'
  row.proofState='unverified'
  assert.equal(reportResult(result,request).status,'unverified')
  row.requestId='another'
  row.proofState='intact'
  assert.equal(reportResult(result,request).status,'unverified')
})

async function fixture(t, mode = 'autonomous') {
  const dir = await mkdtemp(path.join(await realpath(tmpdir()), 'dsh-pressure-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const id = randomUUID()
  const registry = { id: 'ws', path: dir, sessionIds: [id] }
  const definitions = new Map()
  const events = []
  const hooks = new Map()
  const listen = (k, fn) => {
    hooks.set(k, fn)
    return () => hooks.delete(k)
  }
  let model = { provider: 'p', model: 'small', contextWindow: 10_000 }
  const session = { id, seq: 0, header: { id, cwd: dir }, requestContext: () => model,
    ownEvents: () => events.slice() }
  const agent = { id, session, ctx: {}, inbox: { nextStep: [], nextTurn: [] },
    model: { current: () => model }, options: {} }
  const cut = { asOfSeq: -1, values: {} }
  let created = 0
  const services = {
    profileContext: { name: 'desktop' }, connection: { fetch: { register() {} } },
    subprocess: { spawn: () => assert.fail('unexpected spawn'), resolveExecutable: () => assert.fail('unexpected resolve') },
    timer: { timeout: () => assert.fail('unexpected timer') },
    agents: new Map([[id, agent]]), sessions: { flush: async () => true },
    agentPresets: { composedPreset: () => 'ptc' },
    workspaceRegistry: { list: () => [registry], archivedSessionIds: [] },
    sessionController: { async create() { created++; throw new Error('not sent') } },
    sessionQuery: { readSession: async () => ({ session: session.header, events, inheritedEventCount: 0 }) },
    sessionProjections: {
      onChanged: fn => listen('changed', fn),
      snapshot: (target, keys) => {
        assert.equal(target, session)
        assert.deepEqual(keys, ['contextPressure'])
        return structuredClone(cut)
      },
    },
    tools: {
      guard: fn => listen('guard', fn),
      register: (definition, options) => {
        definitions.set(definition.name, { definition, options })
        return () => definitions.delete(definition.name)
      },
    },
  }
  const owner = { get: name => services[name], on: listen }
  const injected = { ...owner }
  t.after(registerHandoffTool(injected, owner))
  const notices=[]
  const stop = registerContextPressure(injected, owner,(host,state)=>notices.push([host,state.percent]))
  t.after(stop)
  function add(type, data = {}, pressure, time = Date.now()) {
    const event = { type, data, seq: session.seq++, time,
      ...(type === 'user/message' && { surfaceOp: 'append' }) }
    if (type === 'request/context') model = data
    events.push(event)
    cut.asOfSeq = event.seq
    if (pressure) {
      cut.values.contextPressure = pressure
      hooks.get('changed')?.(session, 'contextPressure', pressure, event.seq)
    }
    hooks.get('session/event')?.(session, event)
  }
  const usage = (inputTokens, projectedTokens) => add('assistant/message', { usage: { inputTokens } },
    { pressureTokens: inputTokens, projectedTokens, contextWindow: model.contextWindow })
  function submit(text) {
    const msg = { id: randomUUID(), role: 'user', source: { kind: 'user', rpcId: 'owner' },
      content: [{ type: 'text', text }] }
    add('agent/inbox/spliced', { inserted: [msg] })
    add('user/message', msg)
  }
  const prompt = dshSkillText(mapExecutionRequest('https://github.com/org/repo/issues/107', mode, { host: 'dsh' }),
    [...VENDOR_SKILL_NAMES, ...SUPPLEMENTAL_SKILL_NAMES])
  assert.equal(await recordHandoffDraft(owner, id, prompt), mode === 'autonomous')
  submit(prompt)
  add('request/context', model)
  const read = () => readContextPressure(owner, id)
  const guard = (name, args = {}, extra = {}) => hooks.get('guard')({ agent, name, arguments: args, ...extra })
  const signal = new AbortController().signal
  const step = (decision = { kind: 'enter', messages: [] }) =>
    hooks.get('agent/pre-step')({ agent, signal, step: 2, messages: [] }, async () => decision)
  const run = (name, args) => definitions.get(name).definition.execute(args, { agent, signal })
  return { agent, session, dir, definitions, add, usage, events, cut, submit, read, guard, step,
    run, owner, stop, injected, created: () => created, hooks, notices }
}

const start='启动软件工厂，按照 #219 规格地图，完全自主、静默输入，持续推进所有子票，直到完成双端验收交付。'
const resume='继续启动软件工厂，按照 #219 规格地图，从 #220 开始，完全自主、静默输入，持续推进所有子票，直到完成双端验收交付。'

async function factory(x,overrides={}) {
  const {projectId,revision}=await readFactory(x.dir)
  return writeFactory(x.dir,{projectId,revision,map:'219',requestId:randomUUID(),op:'create',
    title:'验收',mode:'autonomous',scope:'workflow',strategy:'standard',
    criteria:[{id:'a',text:'#220 计划',needs:['test'],dependsOn:[]}],...overrides})
}

for(const order of [start,resume]) test('direct factory owner reaches 70 warning and one 80 transfer · '+order, async t=>{
  const x=await fixture(t,'interactive')
  await factory(x)
  x.submit(order)
  x.usage(7000)
  assert.equal((await x.step()).messages.length,0)
  assert.deepEqual(x.notices,[['DSH',70]])
  assert.equal((await x.read()).autonomous,true)
  assert.equal(x.created(),0)
  x.usage(8300)
  assert.match(x.guard('write'),/强制交接/)
  assert.match((await x.step()).messages[0].content[0].text,/强制交接已触发.*not_sent/)
  assert.equal(x.created(),1)
  await x.step()
  assert.equal(x.created(),1)
  assert.equal((await readFactory(x.dir)).revision,1)
})

for (const before of [true,false]) test('revision change cannot drop the pressure lock before pre-step · locked before change '+before,async t=>{
  const x=await fixture(t,'interactive')
  const {projectId,revision,head}=await factory(x)
  x.submit(start)
  x.usage(7000)
  assert.equal((await x.read()).autonomous,true)
  if (before) x.usage(8200)
  await writeFactory(x.dir,{projectId,revision,head,map:'219',requestId:randomUUID(),op:'counter',
    action:'define',caseId:'bad',criterion:'a',input:'negative',expected:'blocked'})
  if (!before) x.usage(8200)
  x.usage(2500)
  assert.match(x.guard('write'),/强制交接/)
  assert.match(x.guard('run_code',{}, {parent:Symbol()}),/强制交接/)
  assert.equal((await x.run('deck_handoff_save',{summary:'旧版本'})).status,'denied')
  assert.equal(x.created(),0)
  assert.match((await x.step()).messages[0]?.content[0].text ?? '',/强制交接已触发/)
  assert.equal(x.created(),1)
  x.submit('暂停')
  assert.equal(x.guard('write'),undefined)
})

test('ordinary DSH chats transfer at 80% while preserving interactive permissions',async t=>{
  const x=await fixture(t,'interactive')
  x.submit('这张地图进度怎么样？')
  x.usage(6999)
  assert.equal((await x.step()).messages.length,0)
  x.usage(7000)
  assert.equal((await x.step()).messages.length,0)
  assert.equal((await x.step()).messages.length,0)
  assert.deepEqual(x.notices,[['DSH',70]])
  x.usage(8300)
  assert.match((await x.step()).messages[0]?.content[0].text ?? '',/强制交接已触发/)
  await x.step()
  assert.equal(x.created(),1)
  assert.ok(x.guard('write'))
  assert.equal((await x.read()).autonomous,false)
  assert.equal((await x.read()).relayEligible,true)
})

const generic='请完全自主、静默输入，持续推进当前任务直到完成验收。'
test('quoted, stale, unadmitted, interrupted and delegated input cannot spend a direct grant',async t=>{
  for (const text of ['请不要'+start,'「'+resume+'」',start+'可以吗？','暂停。'+generic,'请解释'+generic]) {
    const x=await fixture(t,'interactive')
    x.submit(text)
    x.usage(8300)
    await x.step()
    assert.equal(x.created(),text.startsWith('暂停') ? 0 : 1)
    assert.equal((await x.read()).autonomous,false)
  }
  for (const change of [
    x=>x.events.splice(-2,1),
    x=>x.events.at(-1).data.source.principal='another',
    x=>x.events.at(-1).data.content.push({type:'text',text:'不要执行'}),
    x=>x.events.at(-1).time-=31*60_000,
    x=>x.events.at(-2).time-=31*60_000,
    x=>x.events.at(-2).data.inserted.push({id:'more',source:{kind:'user'},content:[{type:'text',text:'暂停'}]}),
    x=>x.events.at(-1).surfaceOp='replace',
    x=>x.agent.options.subagentDepth=1,
    x=>x.session.header.cwd+='-other',
    x=>x.agent.inbox.nextStep.push({source:{kind:'user'}}),
    x=>x.submit('暂停'),
    x=>x.add('turn/end',{reason:{kind:'aborted'}}),
  ]) {
    const x=await fixture(t,'interactive')
    x.submit(generic)
    change(x)
    x.usage(8300)
    await x.step()
    assert.equal(x.created(),0,String(change))
    assert.equal((await x.read()).autonomous,false,String(change))
  }
})

test('factory scope, child and pause are verified against the same live run',async t=>{
  for (const overrides of [null,{map:'218'},{scope:'stage'},{mode:'interactive'},
    {criteria:[{id:'a',text:'#2200 wrong',needs:['test'],dependsOn:[]}]},
    {criteria:['a','b'].map(id=>({id,text:'#220 duplicate',needs:['test'],dependsOn:[]}))}]) {
    const x=await fixture(t,'interactive')
    if (overrides) await factory(x,overrides)
    x.submit(resume)
    x.usage(8300)
    await x.step()
    assert.equal(x.created(),0)
    assert.equal((await x.read()).autonomous,false)
  }
  const x=await fixture(t,'interactive')
  const {projectId,revision}=await factory(x)
  x.submit(resume)
  x.usage(7200)
  assert.equal((await x.read()).autonomous,true)
  await writeFactory(x.dir,{projectId,revision,map:'219',requestId:randomUUID(),op:'pause'})
  x.usage(8100)
  await x.step()
  assert.equal((await x.read()).autonomous,false)
  assert.equal(x.created(),0)
  await writeFactory(x.dir,{projectId,revision:revision+1,map:'219',requestId:randomUUID(),op:'resume'})
  await x.step()
  assert.equal(x.created(),0,'resuming the run must not revive the withdrawn direct grant')
})

test('a direct non-factory task can transfer once and subsequent pause revokes it',async t=>{
  const x=await fixture(t,'interactive')
  x.submit(generic)
  x.usage(8000)
  await Promise.all([x.step(),x.step()])
  assert.equal(x.created(),1)
  x.submit('暂停')
  assert.equal((await x.read()).autonomous,false)
  assert.equal(x.guard('write'),undefined)
})

test('live stream usage, projection deltas, warning deduplication, split estimate and pre-compaction lock', async t => {
  const x = await fixture(t)
  assert.equal((await x.read()).phase, 'unknown')
  assert.match(x.guard('read'), /100/)
  assert.equal(x.guard('read', { limit: 20 }), undefined)
  x.add('assistant/message', { stream: [{ type: 'chunk', chunk: { type: 'usage',
    usage: { inputTokens: 6000, cacheReadTokens: 400, cacheWriteTokens: 100 } } }] },
    { contextWindow: 10_000, pressureTokens: 6500 })
  assert.equal((await x.read()).estimated, false)
  assert.equal((await x.run('deck_context_pressure', { predicted: 1500 })).phase, 'split')
  assert.equal((await x.read()).phase, 'normal')
  x.usage(6999, 7000)
  assert.equal((await x.read()).estimated, true)
  assert.equal((await x.step()).messages.length,0)
  assert.deepEqual(x.notices,[['DSH',70]])
  assert.equal((await x.step()).messages.length, 0)
  x.usage(7999)
  assert.equal((await x.read()).percent, 79.99)
  assert.equal(x.guard('pwsh'), undefined)
  x.add('tool/result', {}, { contextWindow: 10_000, pressureTokens: 7999, projectedTokens: 8000 })
  x.add('user/message', { source: { kind: 'compaction' } },
    { contextWindow: 10_000, pressureTokens: 7999, projectedTokens: 1400 })
  x.add('compaction/end')
  assert.equal((await x.read()).percent, 14)
  assert.match((await x.step()).messages[0].content[0].text, /强制交接已触发.*not_sent/)
  assert.match(x.guard('pwsh'), /强制交接/)
  assert.equal(x.guard('run_code'), undefined)
  assert.match(x.guard('run_code', {}, { parent: Symbol() }), /强制交接/)
  assert.match(x.guard('write', {}, { parent: Symbol() }), /强制交接/)
  for (const name of ['deck_handoff_save', 'deck_handoff_start', 'deck_context_pressure']) {
    assert.equal(x.guard(name), undefined)
  }
  assert.deepEqual(await x.step({ kind: 'reject' }), { kind: 'reject' })
  assert.equal(x.created(), 1)
})

test('foreign model and stale readings stay unknown without losing a prior handoff lock', async t => {
  const x = await fixture(t)
  x.usage(7400)
  const model = { provider: 'p', model: 'tiny', contextWindow: 8000 }
  x.add('model/selection', model)
  x.add('request/context', model, { contextWindow: 8000, pressureTokens: 7400 })
  assert.equal((await x.read()).phase, 'unknown')
  x.usage(5600)
  assert.equal((await x.read()).phase, 'warn')
  x.cut.asOfSeq--
  assert.equal((await x.read()).phase, 'unknown')
  x.usage(6400)
  x.cut.values.contextPressure = undefined
  assert.equal((await x.read()).locked, true)
  assert.match(x.guard('edit'), /强制交接/)
})

test('DSH supported schema and stale anchors cannot produce an actionable reading', async t => {
  const x = await fixture(t)
  // DSH 0.2.2-rc.5 does not support JSON Schema numeric bounds.
  const meter = x.definitions.get('deck_context_pressure').definition
  assert.deepEqual(meter.parameters.properties.predicted, { type: 'integer' })
  assert.equal((await x.run(meter.name, { predicted: -1 })).status, 'denied')
  for (const time of [Date.now() - 121_000, Date.now() + 60_000]) {
    x.add('assistant/message', { usage: { inputTokens: 8500 } },
      { pressureTokens: 8500, contextWindow: 10_000 }, time)
    assert.equal((await x.read()).phase, 'unknown')
    assert.match(x.guard('read'), /100/)
  }
  x.usage(8000)
  assert.equal((await x.read()).phase, 'handoff')
  x.add('assistant/message', { usage: { inputTokens: 1200 } },
    { pressureTokens: 1200, contextWindow: 10_000 }, Date.now() - 121_000)
  assert.equal((await x.read()).percent, null)
  assert.match(x.guard('write'), /强制交接/)
})

test('interactive work can transfer automatically but never manually, stopped and child work cannot transfer', async t => {
  const interactive = await fixture(t, 'interactive')
  interactive.usage(9000)
  assert.equal((await interactive.read()).phase, 'handoff')
  assert.ok(interactive.guard('pwsh'))
  assert.equal((await interactive.run('deck_handoff_save', { summary: 'no permission' })).status, 'denied')
  for (const change of [
    x => x.events.splice(0, 2),
    x => { x.agent.options.subagentDepth = 1 },
    x => x.submit('暂停'),
    x => x.add('turn/end', { reason: { kind: 'completed' } }),
    x => x.agent.inbox.nextStep.push({ source: { kind: 'user' } }),
  ]) {
    const x = await fixture(t)
    change(x)
    x.usage(9900)
    assert.equal((await x.read()).autonomous, false)
    assert.equal(x.guard('write'), undefined)
    assert.equal((await x.run('deck_handoff_save', { summary: 'no permission' })).status, 'denied')
    assert.deepEqual(await readdir(x.dir), [])
  }
})

test('an unsent draft never resets the current lock, a new owner task has its own key', async t => {
  const x = await fixture(t)
  x.usage(8400)
  const next = dshSkillText(mapExecutionRequest('https://github.com/org/repo/issues/109', 'autonomous', { host: 'dsh' }),
    [...VENDOR_SKILL_NAMES, ...SUPPLEMENTAL_SKILL_NAMES])
  assert.equal(await recordHandoffDraft(x.owner, x.agent.id, next), true)
  x.usage(2000)
  assert.match(x.guard('edit'), /强制交接/)
  x.add('turn/end', { reason: { kind: 'completed' } })
  x.submit(next)
  x.usage(2300)
  assert.equal((await x.read()).autonomous, true)
  assert.equal(x.guard('edit'), undefined)
})

test('authorized save is exclusive, contains identity, verifies actual bytes and never dispatches by itself', async t => {
  const x = await fixture(t)
  x.usage(8100)
  assert.equal((await x.run('deck_handoff_save', { summary: ' ' })).status, 'denied')
  const save = () => x.run('deck_handoff_save', { summary: '只读审查，待核实缺口。' })
  const [a, b] = await Promise.all([save(), save()])
  assert.equal(a.status, 'saved')
  assert.deepEqual(a, b)
  assert.equal((await x.run('deck_handoff_save', { summary: 'another summary' })).status, 'denied')
  const folder = path.join(x.dir, '.scratch', 'handoff')
  assert.deepEqual(await readdir(folder), [a.file])
  const body = await readFile(path.join(folder, a.file), 'utf8')
  assert.equal(createHash('sha256').update(body).digest('hex'), a.sha256)
  for (const expected of [x.dir, a.file.slice(0, -3), x.agent.id, '只读审查']) assert.ok(body.includes(expected))
  assert.equal(x.created(), 0)
  assert.equal((await x.run('deck_handoff_start', { file: a.file })).status, 'not_sent')
  x.usage(2500)
  assert.match(x.guard('write'), /强制交接/)
  x.add('compaction/end')
  await x.step()
  assert.match(x.guard('write'), /强制交接/)
  x.usage(2500)
  x.add('step/end')
  await x.step()
  assert.equal(x.guard('write'), undefined)
  assert.equal(x.created(), 1)
})

test('refuses a redirected handoff directory', async t => {
  const x = await fixture(t)
  const scratch = path.join(x.dir, '.scratch')
  const redirect = path.join(x.dir, 'other')
  await mkdir(redirect)
  await symlink(redirect, scratch, process.platform === 'win32' ? 'junction' : 'dir')
  assert.equal((await x.run('deck_handoff_save', { summary: 'do not write' })).status, 'denied')
  assert.deepEqual(await readdir(redirect), [])
})

test('a saved checkpoint cannot be replaced before a retry or dispatch', async t => {
  const x = await fixture(t)
  x.usage(8000)
  const save = () => x.run('deck_handoff_save', { summary: '核对 107 号任务，下一步读取实施证据。' })
  const a = await save()
  assert.equal(a.status, 'saved')
  await writeFile(path.join(x.dir, '.scratch', 'handoff', a.file),
    [x.dir, x.agent.id, a.file.slice(0, -3), 'replaced'].join('\n'))
  assert.equal((await save()).status, 'denied')
  assert.equal((await x.run('deck_handoff_start', { file: a.file })).status, 'denied')
  assert.equal(x.created(), 0)
})

test('factory telemetry is session scoped, does not mutate storage and recovers the last sample after attach', async t => {
  const x = await fixture(t)
  x.usage(7080)
  x.stop()
  assert.equal((await x.read()).guard, false)
  assert.equal(x.hooks.size, 0)
  assert.equal(x.definitions.has('deck_handoff_save'), false)
  t.after(registerContextPressure(x.injected, x.owner))
  const rpc = createReadRpc({ ctx: x.owner, service: {}, run: () => assert.fail('unneeded command') })
  const load = async (sessionId, revisionOnly = false) => {
    const response = await rpc.routeFetch(new Request('https://example.test/api/dsws', {
      method: 'POST',
      body: JSON.stringify({ type: 'client-request', rpcId: 'factory', payload: { method: 'factoryRead',
        payload: { sessionId, workspaceId: 'ws', expectedWorkspace: x.dir, revisionOnly } } }),
    }))
    return (await response.json()).result
  }
  const result = await load(x.agent.id)
  assert.ok(result.ok)
  assert.equal(result.value.contextPressure.percent, 70.8)
  assert.equal(result.value.contextPressure.guard, true)
  assert.equal((await load('other')).ok, false)
  assert.equal((await load(x.agent.id, true)).value.contextPressure, undefined)
  assert.equal((await readFactory(x.dir)).contextPressure, undefined)
})

test('soft budget preserves constraints and refuses nested transfers', async t => {
  const x = await fixture(t)
  x.usage(8100)
  for (const summary of ['$wayfinder', '状态\n# DSH 自主交接', 'DSH 自主接续·原会话']) {
    assert.equal((await x.run('deck_handoff_save', { summary })).status, 'denied')
  }
  const summary = '证'.repeat(2100) + '禁止发布'
  const result = await x.run('deck_handoff_save', { summary })
  assert.equal(result.status, 'saved')
  assert.match(result.warning, /2000/)
  assert.ok((await readFile(path.join(x.dir,'.scratch','handoff',result.file),'utf8')).includes(summary))
})

test('DSH report can confirm a check through the shared gate without granting other record operations',async t=>{
  const x=await fixture(t,'interactive')
  const {head}=await readFactory(x.dir)
  const plan={source:'#219',negative:'失去焦点',test:'点击窗口',regression:'auto',conditions:[
    {id:'focus',requirement:'窗口保持焦点',checks:[{id:'inspect',method:'independent',role:'独立审查员',
      procedure:'点击窗口',expected:'保留焦点',environment:'Windows',evidence:'窗口截图',version:'当前构建'}]}]}
  const snapshot=await factory(x,{head,criteria:[{id:'a',text:'#220 计划',needs:['test'],dependsOn:[],plan}]})
  assert.deepEqual(snapshot.runs[0].available,[])
  const report=section=>x.run('deck_factory_report',{command:JSON.stringify({op:'record',section,head,
    projectId:snapshot.projectId,map:'219',revision:snapshot.revision,requestId:randomUUID(),
    entry:{criterion:'a',condition:'focus',check:'inspect',available:true,proof:'窗口录屏 #22',qualification:'独立桌面无障碍审查员'}})})
  assert.equal((await report('retro')).status,'denied')
  assert.equal((await report('preflight')).status,'recorded')
  const [run]=(await readFactory(x.dir)).runs
  assert.deepEqual(run.available,['a'])
  assert.match(run.records.at(-1).actor,/^dsh-/)
  assert.equal(run.execution,undefined)
})

test('factory reports require a live desktop session and cannot issue control actions',async t=>{
  const x=await fixture(t)
  const name='deck_factory_report'
  const tool=x.definitions.get(name)
  assert.equal(tool.options.when({agent:x.agent}),true)
  assert.equal((await x.run(name,{command:'{"op":"resume"}'})).status,'denied')
  x.session.header.cwd+='-other'
  assert.equal(tool.options.when({agent:x.agent}),false)
  assert.equal((await x.run(name,{command:'{"op":"progress"}'})).status,'unverified')
})
