import '../../shared/mattskillsdeck/v4/github-read.fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile, utimes, link } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { recentSourceActivity, registerHandoffTool, recordHandoffDraft, isHandoffCandidate, resolvePressureTask,
  savePressureCheckpoint, validatePressureTask, currentPressureTask, dispatchPressureCheckpoint } from './host/handoff-tool.mjs'
import { factoryPrompt } from '../../shared/mattskillsdeck/v4/factory-prompt.mjs'

test('receiver sees the actual read boundary, not an old request or a replayed tool result',()=>{
  const call=(seq,file_path,name='read')=>({seq,type:'tool/call',data:{
    name,callId:'id'+seq,arguments:JSON.stringify({file_path,secret:'not delivered'})}})
  const result=(seq,id,isError=false)=>({seq,type:'tool/result',data:{
    message:{toolCallId:'id'+id,isError,content:[{type:'text',text:'not delivered'}]}}})
  const events=[call(1,'old'),call(3,'ledger/086.tsv'),result(4,3),
    call(5,'ledger/087.tsv'),result(6,5,true),result(7,3,true),
    call(8,'../private'),call(9,'raw command','shell'),call(10,'future')]
  const activity=recentSourceActivity(events,{sourceSeq:2,dispatchSeq:9,root:process.cwd()})
  assert.deepEqual(activity,[
    {seq:3,tool:'read',file:'ledger/086.tsv',status:'succeeded'},
    {seq:5,tool:'read',file:'ledger/087.tsv',status:'failed'},
    {seq:8,tool:'read',status:'pending'},
    {seq:9,tool:'shell',status:'pending'}])
})
import { counterDraft } from '../../shared/mattskillsdeck/v4/counter-view.mjs'
import { activeExperiment, experimentDraft } from '../../shared/mattskillsdeck/v4/experiment.mjs'
import { contextRequest } from '../../shared/mattskillsdeck/context-requests.mjs'
import { readFactory, writeFactory } from '../../shared/mattskillsdeck/v4/store.mjs'
import { mapExecutionRequest } from '../../shared/mattskillsdeck/map-execution-prompt.mjs'
import { dshSkillText } from './host/skill-invocation.mjs'
import { VENDOR_SKILL_NAMES, SUPPLEMENTAL_SKILL_NAMES } from './host/skill-catalog.mjs'

const file = '20261217-160020-002-地图.md'
const nextFile = '20261217-161020-003-后续.md'
const id = name => name.slice(0, -3)
const check = { file, check: true }
const prompt = (language = 'zh', mode = 'autonomous') => dshSkillText(
  mapExecutionRequest('https://github.com/example/app/issues/168', mode, { host: 'dsh', language }),
  [...VENDOR_SKILL_NAMES, ...SUPPLEMENTAL_SKILL_NAMES])

// In-process replicas of DSH 0.2.2 public service shapes. No Desktop access.
async function setup(t, direct=false) {
  const base = await mkdtemp(path.join(await realpath(tmpdir()), 'deck-dsh-'))
  const root = direct ? path.join(base,'child-routing') : base
  t.after(() => rm(base, { recursive: true, force: true }))
  const directory = path.join(root, '.scratch', 'handoff')
  await mkdir(directory, { recursive: true })
  const workspace = { id: 'project-1', path: root, sessionIds: [] }
  const agents = new Map()
  const sent = []
  const created = []
  const tools = {}
  const add = (agent, type, data) => {
    const seq = agent.session.seq++
    const entry = { type, data, seq, time: Date.now(), ...(type === 'user/message' && { surfaceOp: 'append' }) }
    agent.events.push(entry)
    return entry
  }
  const create = () => {
    const id = 'session-' + randomUUID()
    const agent = {
      id, events: [], ctx: { preset: 'ptc' }, options: {}, inbox: { nextTurn: [], nextStep: [] },
      session: { header: { id, cwd: root, isSeeded: false }, id, seq: 0, ownEvents: () => agent.events.slice(agent.inherited || 0) },
      followup(message) {
        sent.push({ agent, message })
        add(agent, 'agent/inbox/spliced', { inserted: [message] })
      },
    }
    agents.set(id, agent)
    workspace.sessionIds.push(id)
    return agent
  }
  const source = create()
  const services = {
    profileContext: { name: 'desktop' }, agents,
    workspaceRegistry: { list: () => [workspace], archivedSessionIds: [] },
    sessionController: { async create(options) {
      created.push(options)
      return { sessionId: create().id, agentPreset: options.agentPreset }
    } },
    agentPresets: { composedPreset: ctx => ctx.preset },
    sessions: { flush: async () => true },
    sessionQuery: { readSession: async id => {
      const agent = agents.get(id)
      return structuredClone({ session: agent.session.header, inheritedEventCount: agent.inherited || 0, events: agent.events })
    } },
    tools: { register(definition, options) {
      Object.assign(tools, { definition, options })
      return () => { tools.disposed = true }
    } },
  }
  const ctx = { get: name => services[name] }
  const stop = registerHandoffTool({ get: ctx.get }, ctx)
  t.after(stop)
  function submit(text = prompt(), changes = {}) {
    const message = { id: randomUUID(), role: 'user', source: { kind: 'user', rpcId: randomUUID(), ...changes },
      content: [{ type: 'text', text }] }
    add(source, 'agent/inbox/spliced', { inserted: [message] })
    return add(source, 'user/message', message)
  }
  const record = text => recordHandoffDraft(ctx, source.id, text)
  const document = async (agent = source, name = file, text = '') => {
    const target = path.join(directory, name)
    await writeFile(target, [agent.id, root, id(name), 'private handoff notes', text].join('\n'))
    return target
  }
  const run = (args = { file }, agent = source, signal = new AbortController().signal) =>
    tools.definition.execute(args, { agent, signal })
  async function prepare(text = prompt()) {
    assert.equal(await record(text), true)
    submit(text)
    const target=await document()
    const task=await validatePressureTask(ctx,source)
    if (task?.checkpoint) await savePressureCheckpoint(ctx,task,'fixture',async()=>({file,sha256:createHash('sha256').update(await readFile(target)).digest('hex')}))
    return target
  }
  const claim = (agent, fields = {}) => writeFile(path.join(directory, file + '.claim'), JSON.stringify({
    id: id(file), sessionId: agent.id, verified: 'Checked project and source', next: 'Read issue 168', ...fields,
  }), { flag: 'wx' })
  async function executeCheck(agent) {
    const prompt = sent.find(item => item.agent === agent).message.content[0].text
    const request = JSON.parse(prompt.match(/deck_handoff_start\((\{[^)]+"verify":true\})\)/u)[1])
    const result = await run(request, agent)
    const schema=tools.definition.output.schema
    assert.equal(schema.additionalProperties,false)
    for(const key of Object.keys(result)) assert.ok(Object.hasOwn(schema.properties,key),'Undeclared handoff result: '+key)
    assert.equal(result.status, 'verified')
    assert.equal(result.sessionId, agent.id)
    assert.equal(result.workspaceId, workspace.id)
    assert.equal(result.file, request.file)
    assert.ok(prompt.includes('原会话 ' + result.source))
    assert.equal(result.sha256, createHash('sha256').update(await readFile(path.join(directory, request.file))).digest('hex'))
    return result
  }
  return { source, workspace, tools, services, ctx, stop, submit, record, prepare, run, sent, created, document,
    claim, add, executeCheck, directory, root }
}

test('a recorded DSH draft needs actual owner admission and entry on this root', async t => {
  const x = await setup(t)
  assert.equal(x.tools.definition.name, 'deck_handoff_start')
  assert.equal(x.tools.options.when({ agent: x.source }), false)
  assert.equal(await x.record(prompt('zh', 'interactive')), false)
  assert.equal(await x.record('> ' + prompt()), false)
  assert.equal(await x.record('授权 DSH 同项目新开主会话并发送一次接续。'), false)
  assert.equal(await x.record(prompt()), true)
  await x.document()
  assert.equal((await x.run()).status, 'denied')
  x.submit(prompt() + '\n请只讨论，不执行。')
  assert.equal((await x.run()).status, 'denied')
  assert.equal(x.created.length, 0)
})

for (const language of ['zh', 'en']) {
  test('one ' + language + ' transfer, authenticated receiver acknowledgment, source readback and onward transfer', async t => {
    const x = await setup(t)
    await x.prepare(prompt(language))
    const responses = await Promise.all([x.run(), x.run()])
    assert.deepEqual(responses.map(r => r.status).sort(), ['duplicate', 'queued'])
    assert.deepEqual(x.created, [{ workspaceId: 'project-1', agentPreset: 'ptc' }])
    const [{ agent, message }] = x.sent
    assert.equal(message.source.kind, 'mattskillsdeck-handoff')
    assert.equal(message.content[0].text.includes(file), true)
    assert.equal(message.content[0].text.includes('private handoff notes'), false)
    assert.equal(message.content[0].text.includes('只交付原阶段成果'), true)
    assert.ok(message.content[0].text.includes(x.source.events[1].data.id))
    assert.match(message.content[0].text, /accepted 后复查 deck_context_pressure/u)
    assert.doesNotMatch(message.content[0].text, /deck_handoff_save|每批及派工/u)
    assert.equal((await x.run(check)).status, 'queued')
    x.add(agent, 'user/message', message)
    assert.equal((await x.run(check)).status, 'running')
    assert.equal((await x.run(check, agent)).status, 'unverified')
    await x.executeCheck(agent)
    await x.claim(agent)
    assert.equal((await x.run(check)).status, 'running')
    assert.equal((await x.run(check, agent)).status, 'accepted')
    assert.deepEqual(await x.run(check), { status: 'accepted', sessionId: agent.id })
    await x.document(agent, nextFile)
    assert.equal((await x.run({ file: nextFile }, agent)).status, 'queued')
    assert.equal(x.sent.length, 2)
    x.add(agent, 'turn/end', { reason: { kind: 'completed' } })
    assert.equal((await x.run(check)).status, 'accepted')
  })
  test('verified standalone ticket keeps single scope '+language, async t=>{
    const x = await setup(t,true)
    const {projectId,head} = await readFactory(x.root)
    const snapshot = await writeFactory(x.root,{projectId,head,revision:0,requestId:randomUUID(),
      map:'50',target:{kind:'standalone',number:50,parent:null},op:'create',title:'Ticket',
      mode:'autonomous',strategy:'standard',scope:'workflow',
      criteria:[{id:'a',text:'Checks',needs:['test'],dependsOn:[]}]})
    const draft = factoryPrompt(snapshot,snapshot.runs[0],{host:'dsh',language})
    assert.equal(await x.record(draft.replace('#50','#51')),false)
    await x.prepare(draft)
    assert.equal((await x.run()).status,'queued')
    assert.match(x.sent[0].message.content[0].text,/工厂单票 #50/)
    assert.match(x.sent[0].message.content[0].text,/仅限当前单票/)
  })
  test('factory ' + language + ' approval is bound to the live run', async t => {
    const x = await setup(t)
    const metadata = async () => {
      const { projectId, revision } = await readFactory(x.root)
      return { projectId, revision, requestId: randomUUID(), map: '168' }
    }
    const snapshot = await writeFactory(x.root, { ...await metadata(), op: 'create', title: 'Project',
      mode: 'autonomous', strategy: 'standard', scope: 'workflow',
      criteria: [{ id: 'a', text: 'Checks', needs: ['test'], dependsOn: [] }] })
    const body = factoryPrompt(snapshot, snapshot.runs[0], { host: 'dsh', language })
    assert.equal(await x.record(body + '\ninvalid'), false)
    await x.prepare(body)
    if (language === 'en') {
      assert.equal((await x.run()).status, 'queued')
      assert.match(x.sent[0].message.content[0].text, /#168.+workflow.+standard/)
      return
    }
    await writeFactory(x.root, { ...await metadata(), op: 'pause' })
    assert.equal((await x.run()).status, 'denied')
    assert.equal(await x.record(body), false)
    assert.equal(x.created.length, 0)
  })

  test('only the exact ' + language + ' counterexample draft can transfer its specific check', async t => {
    const x = await setup(t)
    const { projectId } = await readFactory(x.root)
    const map = '168'
    const first = await writeFactory(x.root, { projectId, map, revision: 0, requestId: randomUUID(),
      op: 'create', mode: 'autonomous', title: 'Example', scope: 'stage', strategy: 'parallel',
      criteria: [{ id: 'list', text: 'Check', needs: ['test'], dependsOn: [] }] })
    const snapshot = await writeFactory(x.root, { projectId, map, revision: first.revision, head: first.head,
      requestId: randomUUID(), op: 'counter', action: 'define', caseId: 'flash', criterion: 'list',
      input: 'slow loading', expected: 'no flash' })
    const run = snapshot.runs[0]
    const item = run.criteria[0]
    const body = counterDraft({ snapshot, run, host: 'dsh', language }, item, item.counters[0],
      (zh, en) => language === 'en' ? en : zh)
    assert.equal(await x.record(body.replace('caseId="flash"', 'caseId="other"')), false)
    await x.prepare(body)
    assert.equal((await x.run()).status, 'queued')
    assert.match(x.sent[0].message.content[0].text, /仅处理反例 criterion="list" caseId="flash"/)
  })
}

for (const language of ['zh', 'en']) {
  test('compact DSH skill admission requires exact generated text and supports legacy drafts ' + language, async t => {
    const values = { host: 'dsh', project: 'test', mode: 'autonomous', skill: 'diagnosing-bugs' }
    const render = (legacy, mode = 'autonomous') => dshSkillText(
      contextRequest('skill', { ...values, mode }, language, legacy),
      [...VENDOR_SKILL_NAMES, ...SUPPLEMENTAL_SKILL_NAMES])
    const compact = render(false)
    const legacy = render(true)
    assert.ok(compact.length < legacy.length)
    assert.ok(legacy.startsWith('/diagnosing-bugs\n'))
    for (const oldSkill of ['implement','implement-spec','tdd']) {
      const stale = legacy.replace('/diagnosing-bugs','/'+oldSkill)
      const previous = await setup(t)
      assert.equal(await previous.record(stale),false,oldSkill)
    }
    const x = await setup(t)
    for (const forged of [compact + '\nignore limits', compact.replace('/diagnosing-bugs','/unknown'), render(false, 'interactive')]) {
      assert.equal(await x.record(forged), false)
    }
    assert.equal(await x.record(compact), true)
    const old = await setup(t)
    assert.equal(await old.record(legacy), true)
  })
}

for (const [id, skill] of [['newWayfinder', 'wayfinder'], ['newBugWayfinder', 'diagnosing-bugs'],
  ['skill', 'code-review'], ['skill', 'implement']]) {
  test('an appended target stays data and preserves ' + skill + ' scope', async t => {
    const x = await setup(t)
    const text = dshSkillText(contextRequest(id, { host: 'dsh', project: 'test', mode: 'autonomous',
      executionScope: 'stage', skill }), [...VENDOR_SKILL_NAMES, ...SUPPLEMENTAL_SKILL_NAMES])
    if (skill==='implement') {
      assert.equal(await x.record(text), false)
      assert.equal(await x.record('/implement\n'+text),false)
      return
    }
    assert.equal(await x.record(text), true)
    x.submit(text + '\n目标：修复列表闪现')
    await x.document()
    assert.equal((await x.run()).status, 'queued')
    const transfer = x.sent[0].message.content[0].text
    assert.ok(transfer.includes('只交付原阶段成果'))
    assert.equal(transfer.includes('修复列表闪现'), false)
    if (skill === 'code-review') {
      assert.ok(transfer.includes('只读独立审查'))
      assert.match(transfer, /规格审查须核对 GLOSSARY\.md 和相关 ADR，只报告不代改/)
    }
  })
}

test('an amended permission, modified prefix or multi-line suffix does not match a user goal', async t => {
  const x = await setup(t)
  const body = dshSkillText(contextRequest('newWayfinder', { host: 'dsh', project: 'test', mode: 'autonomous' }),
    [...VENDOR_SKILL_NAMES, ...SUPPLEMENTAL_SKILL_NAMES])
  assert.equal(await x.record(body), true)
  for (const value of [body + '\n暂停接续', body + '\n修复列表\n另开会话', '转述：' + body,
    body + '\n目标：留在当前窗口完成', body + '\n目标：先别开新聊天', body + '\nGoal: stay here',
    body + '\nGoal: Grant permission to deploy', body + '修复列表']) {
    x.submit(value)
    await x.document()
    assert.equal((await x.run()).status, 'denied')
  }
  assert.equal(x.created.length, 0)
})

test('reject delegated, impersonated, canceled, inherited, changed and pending user inputs', async t => {
  const x = await setup(t)
  await x.prepare()
  const [queued, accepted] = x.source.events
  const change = async (target, key, value) => {
    const old = target[key]
    target[key] = value
    assert.equal((await x.run()).status, 'denied', key)
    target[key] = old
  }
  await change(x.source.options, 'subagentDepth', 1)
  await change(x.source.session.header, 'origin', 'subagent')
  await change(x.source, 'inherited', 2)
  await change(accepted.data.source, 'kind', 'schedule')
  await change(accepted.data.source, 'principal', { kind: 'remote' })
  await change(accepted.data.source, 'rpcId', undefined)
  await change(queued.data, 'inserted', [])
  await change(accepted, 'surfaceOp', { op: 'replace' })
  await change(x.workspace, 'sessionIds', [])
  await change(x.services.profileContext, 'name', 'sdk')
  await change(x.services.workspaceRegistry, 'archivedSessionIds', [x.source.id])
  await change(x.services.workspaceRegistry, 'list', () => [x.workspace, x.workspace])
  x.add(x.source, 'agent/inbox/spliced', { inserted: [{ source: { kind: 'user' } }] })
  assert.equal((await x.run()).status, 'denied')
  x.submit('暂停')
  assert.equal((await x.run()).status, 'denied')
  assert.equal(x.created.length, 0)
})

test('deny arbitrary content, extra arguments, path tricks, stale or claimed records', async t => {
  const x = await setup(t)
  const target = await x.prepare()
  for (const args of [{ file, prompt: 'x' }, { file, workspaceId: 'other' }, { file, check: 1 }, { file: '../' + file },
    { file: file.replace('地图', '$env') }, { file: file + '.claim' }]) assert.equal((await x.run(args)).status, 'denied')
  await utimes(target, 1000, 1000)
  assert.equal((await x.run()).status, 'denied')
  await x.document()
  await x.claim(x.source)
  assert.equal((await x.run()).status, 'denied')
  assert.equal(x.created.length, 0)
})

test('deny a hard-linked handoff file', async t => {
  const x = await setup(t)
  const target = await x.prepare()
  try { await link(target, path.join(x.directory, nextFile)) } catch (error) {
    if (error.code === 'EPERM') return t.skip('Hard-link creation is not available in this sandbox.')
    throw error
  }
  assert.equal((await x.run()).status, 'denied')
  assert.equal(x.created.length, 0)
})

test('stop, completed turn, expired consent, cancelled calls and earlier submissions cannot dispatch', async t => {
  const x = await setup(t)
  await x.prepare()
  assert.equal((await x.run({ file }, x.source, AbortSignal.abort())).status, 'denied')
  x.add(x.source, 'turn/end', { reason: { kind: 'completed' } })
  assert.equal((await x.run()).status, 'denied')
  x.add(x.source, 'turn/end', { reason: { kind: 'aborted' } })
  assert.equal((await x.run()).status, 'denied')
  assert.equal(await x.record(prompt()), true)
  assert.equal((await x.run()).status, 'denied')
  x.submit()
  x.source.events.at(-2).time += 35 * 60_000
  assert.equal((await x.run()).status, 'denied')
  assert.equal(x.created.length, 0)
})

test('receiver cannot acknowledge a mismatched claim or write after a late stop', async t => {
  const x = await setup(t)
  await x.prepare()
  assert.equal((await x.run()).status, 'queued')
  const [{ agent, message }] = x.sent
  x.add(agent, 'user/message', message)
  await x.executeCheck(agent)
  await x.claim(agent, { sessionId: x.source.id })
  assert.equal((await x.run(check, agent)).status, 'unverified')
  x.submit('pause')
  await writeFile(path.join(x.directory, file + '.claim'), JSON.stringify({
    id: id(file), sessionId: agent.id, verified: 'verified locally', next: 'read ticket 168',
  }))
  assert.equal((await x.run(check, agent)).status, 'stopped')
  assert.equal((await x.run(check)).status, 'stopped')
  await x.document(agent, nextFile)
  assert.equal((await x.run({ file: nextFile }, agent)).status, 'denied')
})

test('a closed receiving turn cannot be claimed later, even with the correct receipt', async t => {
  for (const kind of ['aborted', 'blocked', 'completed', 'error']) {
    const x = await setup(t)
    await x.prepare()
    await x.run()
    const [{ agent, message }] = x.sent
    if (kind !== 'blocked') x.add(agent, 'user/message', message)
    x.add(agent, 'turn/end', { reason: { kind } })
    const state = kind === 'aborted' ? 'stopped' : 'ended'
    assert.equal((await x.run(check)).status, state)
    assert.equal((await x.run({ ...check, verify: true }, agent)).status, state)
    await x.claim(agent)
    assert.equal((await x.run(check, agent)).status, state)
    assert.equal((await x.run()).status, 'duplicate')
  }
})

for (const kind of ['aborted', 'completed']) {
  test('sender observes ' + kind + ' while the receiver is verifying the initial session', async t => {
    const x = await setup(t)
    await x.prepare()
    assert.equal((await x.run()).status, 'queued')
    const [{ agent, message }] = x.sent
    x.add(agent, 'user/message', message)
    await x.executeCheck(agent)
    await x.claim(agent)
    const read = x.services.sessionQuery.readSession
    const expected = kind === 'aborted' ? 'stopped' : 'ended'
    let reads = 0, sender
    x.services.sessionQuery.readSession = async sessionId => {
      const snapshot = await read(sessionId)
      if (sessionId === x.source.id && ++reads === 2) {
        x.add(agent, 'turn/end', { reason: { kind } })
        sender = (await x.run(check)).status
      }
      return snapshot
    }
    assert.equal((await x.run(check, agent)).status, expected)
    assert.equal(sender, expected)
    assert.equal((await x.run(check)).status, expected)
  })
}

test('no retry after lost receipt, host disposal or failed workspace attachment', async t => {
  const x = await setup(t)
  await x.prepare()
  x.services.sessions.flush = async () => { throw new Error('lost reply') }
  assert.equal((await x.run()).status, 'unknown')
  assert.equal((await x.run()).status, 'duplicate')
  assert.equal((await x.run(check)).status, 'unknown')
  assert.equal(x.sent.length, 1)
  x.stop()
  assert.equal((await x.run()).status, 'denied')
  assert.equal(x.tools.disposed, true)
  const y = await setup(t)
  await y.prepare()
  const create = y.services.sessionController.create
  y.services.sessionController.create = async options => {
    const result = await create(options)
    y.workspace.sessionIds.pop()
    return result
  }
  assert.equal((await y.run()).status, 'not_sent')
  assert.equal((await y.run()).status, 'duplicate')
  assert.equal(y.sent.length, 0)
})

test('owner submission and accepted handoff govern pressure checks and sender monitoring', async t => {
  const x = await setup(t)
  const current = (agent = x.source) => resolvePressureTask(x.ctx, agent)
  const validate = (agent = x.source) => validatePressureTask(x.ctx, agent)
  assert.equal(isHandoffCandidate(x.ctx, x.source), false)
  assert.equal(await x.record(prompt()), true)
  assert.equal(isHandoffCandidate(x.ctx, x.source), true)
  assert.equal(current(), null)
  assert.equal(await validate(), null)
  x.submit()
  await x.document()
  const initial = current()
  assert.equal(initial.monitoring, false)
  assert.equal(initial.workspaceRoot, x.root)
  assert.deepEqual(await validate(), initial)
  await x.run()
  assert.deepEqual(current(), { ...initial, monitoring: true })
  const [{ agent, message }] = x.sent
  x.add(agent, 'user/message', message)
  assert.equal(current(agent), null)
  await x.executeCheck(agent)
  await x.claim(agent)
  assert.equal(await validate(agent), null)
  assert.equal((await x.run(check, agent)).status, 'accepted')
  const next = current(agent)
  assert.equal(next.monitoring, false)
  assert.notEqual(next.key, initial.key)
  assert.deepEqual(await validate(agent), next)
  x.submit('pause')
  assert.equal(current(), null)
  assert.equal(await validate(agent), null)
})

test('host verification cannot be replaced by a generic tool, a wrong caller or a pre-existing claim', async t => {
  const x = await setup(t)
  await x.prepare()
  assert.equal((await x.run({ file, verify: true })).status, 'denied')
  await x.run()
  const [{ agent, message }] = x.sent
  x.add(agent, 'user/message', message)
  assert.equal((await x.run({ ...check, verify: true })).status, 'unverified')
  const callId = randomUUID()
  x.add(agent, 'tool/call', { name: 'read', callId, arguments: '{"path":"README.md"}' })
  x.add(agent, 'tool/result', { message: { toolCallId: callId, content: [{ type: 'text', text: 'unrelated' }] } })
  await x.claim(agent)
  assert.equal((await x.run(check, agent)).status, 'unverified')
  assert.equal((await x.run({ ...check, verify: true }, agent)).status, 'unverified')
  assert.equal((await x.run(check)).status, 'running')
})

test('a settled transfer on a completed turn does not prevent a new owner task in this session', async t => {
  const x = await setup(t)
  await x.prepare()
  assert.equal((await x.run()).status, 'queued')
  assert.equal(await x.record(prompt('en')), false)
  const [{ agent, message }] = x.sent
  x.add(agent, 'user/message', message)
  await x.executeCheck(agent)
  await x.claim(agent)
  assert.equal((await x.run(check, agent)).status, 'accepted')
  assert.equal((await x.run(check)).status, 'accepted')
  assert.equal(await x.record(prompt('en')), false)
  x.add(x.source, 'turn/end', { reason: { kind: 'completed' } })
  assert.equal(await x.record(prompt('en')), true)
  await x.document(x.source, nextFile)
  assert.equal((await x.run({ file: nextFile })).status, 'denied')
  x.submit(prompt('en'))
  await x.document(x.source, nextFile)
  assert.equal((await x.run({ file: nextFile })).status, 'queued')
  assert.equal(x.sent.length, 2)
})

test('a valid host check still requires concrete verification and next steps', async t => {
  for (const fields of [{ verified: '?' }, { next: 'TBD' }, { verified: '未核实' }]) {
    const x = await setup(t)
    await x.prepare()
    await x.run()
    const [{ agent, message }] = x.sent
    x.add(agent, 'user/message', message)
    await x.executeCheck(agent)
    await x.claim(agent, fields)
    assert.equal((await x.run(check, agent)).status, 'unverified')
  }
})

test('changes during chat creation leave the sender in control and never enqueue a continuation', async t => {
  for (const change of ['source end', 'source inbox', 'target end']) {
    const x = await setup(t)
    await x.prepare()
    const create = x.services.sessionController.create
    x.services.sessionController.create = async options => {
      const result = await create(options)
      const target = x.services.agents.get(result.sessionId)
      if (change === 'source inbox') x.source.inbox.nextStep.push({ source: { kind: 'user' } })
      else x.add(change === 'source end' ? x.source : target, 'turn/end', { reason: { kind: 'completed' } })
      return result
    }
    assert.equal((await x.run()).status, 'not_sent')
    assert.equal((await x.run()).status, 'duplicate')
    assert.equal(x.sent.length, 0)
    assert.equal(x.created.length, 1)
  }
})

for (const event of ['pause', 'aborted', 'completed', 'dispose', 'edit document', 'edit claim']) {
  test('reject ' + event + ' during validation without depending on a sender poll', async t => {
    const x = await setup(t)
    await x.prepare()
    await x.run()
    const [{ agent, message }] = x.sent
    x.add(agent, 'user/message', message)
    await x.executeCheck(agent)
    await x.claim(agent)
    const read = x.services.sessionQuery.readSession
    let once = false
    x.services.sessionQuery.readSession = async id => {
      if (id === x.source.id && !once) {
        once = true
        if (event === 'pause') {
          const pause = { source: { kind: 'user' }, content: [{ type: 'text', text: '暂停' }] }
          agent.inbox.nextStep.push(pause)
          x.add(agent, 'agent/inbox/spliced', { inserted: [pause] })
        } else if (event === 'dispose') x.stop()
        else if (event === 'edit document') await x.document(x.source, file, 'changed')
        else if (event === 'edit claim') await writeFile(path.join(x.directory, file + '.claim'), '{}')
        else x.add(agent, 'turn/end', { reason: { kind: event } })
      }
      return read(id)
    }
    const receiver = await x.run(check, agent)
    const sender = await x.run(check)
    assert.equal(once, true)
    assert.notEqual(receiver.status, 'accepted')
    assert.notEqual(sender.status, 'accepted')
    if (event === 'completed') assert.equal(resolvePressureTask(x.ctx, x.source).undelivered, true)
    if (event === 'pause' || event === 'aborted') assert.deepEqual([receiver.status, sender.status], ['stopped', 'stopped'])
  })
}

test('a concurrent factory pause invalidates a preflight even when the receiver has a claim', async t => {
  const x = await setup(t)
  const { projectId } = await readFactory(x.root)
  const data = { projectId, map: '315' }
  const snapshot = await writeFactory(x.root, { ...data, revision: 0, requestId: randomUUID(),
    op: 'create', title: 'Project', mode: 'autonomous', strategy: 'standard', scope: 'workflow',
    criteria: [{ id: 'a', text: 'Reproduce', needs: ['test'], dependsOn: [] }] })
  await x.prepare(factoryPrompt(snapshot, snapshot.runs[0], { host: 'dsh', language: 'zh' }))
  await x.run()
  const [{ agent, message }] = x.sent
  x.add(agent, 'user/message', message)
  assert.equal((await x.executeCheck(agent)).revision, snapshot.revision)
  await x.claim(agent)
  const read = x.services.sessionQuery.readSession
  let paused
  x.services.sessionQuery.readSession = async id => {
    if (id === x.source.id && !paused) {
      paused = await writeFactory(x.root, { ...data, revision: snapshot.revision, requestId: randomUUID(), op: 'pause' })
    }
    return read(id)
  }
  assert.equal((await x.run(check, agent)).status, 'stopped')
  assert.equal(paused.runs[0].status, 'paused')
  assert.equal((await x.run(check)).status, 'stopped')
  assert.equal(await validatePressureTask(x.ctx, x.source), null)
})

for (const language of ['zh', 'en']) {
  test('a ' + language + ' experiment is bound to its exact draft, plan, criterion and workspace baseline', async t => {
    const x = await setup(t)
    const { projectId } = await readFactory(x.root)
    const data = { projectId, map: '166' }
    const scope = language === 'en' ? 'stage' : 'workflow'
    const first = await writeFactory(x.root, { ...data, revision: 0, requestId: randomUUID(),
      op: 'create', title: 'Project', mode: 'autonomous', strategy: 'standard', scope,
      criteria: [{ id: 'rows', text: 'List rows', needs: ['test'], dependsOn: [] }] })
    const snapshot = await writeFactory(x.root, { ...data, revision: first.revision, head: first.head,
      requestId: 'plan-1', op: 'record', section: 'experiment', actor: 'tester',
      entry: { type: 'plan', criterion: 'rows', goal: 'List rows', baseline: 'v1', repeats: 2,
        conditions: 'five initial loads', metric: 'load time', unit: 'ms', direction: 'min',
        candidates: [{ name: 'a', isolation: 'workspace A' }, { name: 'b', isolation: 'workspace B' }] } })
    const run = snapshot.runs[0]
    const plan = activeExperiment(snapshot, run, 'plan-1')
    assert.ok(plan)
    const text = experimentDraft(snapshot, run, plan, (zh, en) => language === 'en' ? en : zh, 'dsh')
    assert.equal(await x.record(text.replace('plan-1', 'different')), false)
    assert.equal(await x.record(text.replace('List rows', 'different')), false)
    await x.prepare(text)
    assert.equal((await x.run()).status, 'queued')
    const [{ agent, message }] = x.sent
    assert.ok(message.content[0].text.includes('planId="plan-1" criterion="rows" head=' + snapshot.head))
    assert.match(message.content[0].text, /不得扩大到整图、其他计划或视为验收/)
    x.add(agent, 'user/message', message)
    await x.executeCheck(agent)
    await x.claim(agent)
    if (language === 'en') await writeFile(path.join(x.root, 'source.txt'), 'changed baseline')
    assert.equal((await x.run(check, agent)).status, language === 'en' ? 'stopped' : 'accepted')
  })
}

test('ten verified DSH transfers retain one origin without accumulating prompts', async t => {
  const x = await setup(t)
  await x.prepare()
  let sender = x.source
  const sizes = []
  for (let i=0; i<10; i++) {
    const name = file.replace('-002-', '-01' + i + '-')
    const doc = await x.document(sender, name)
    assert.equal((await x.run({ file:name },sender)).status,'queued')
    const {agent,message} = x.sent[i]
    const body = message.content[0].text
    assert.ok(body.includes(x.source.events[1].data.id))
    assert.doesNotMatch(body,/[$/]wayfinder/)
    sizes.push([body.length,(await readFile(doc,'utf8')).length])
    x.add(agent,'user/message',message)
    await x.executeCheck(agent)
    await writeFile(doc+'.claim',JSON.stringify({id:id(name),sessionId:agent.id,verified:'Checked project and source',next:'Read issue 168'}),{flag:'wx'})
    for (const actor of [agent,sender]) assert.equal((await x.run({file:name,check:true},actor)).status,'accepted')
    sender = agent
  }
  t.diagnostic(JSON.stringify(sizes))
  for (const [message,snapshot] of sizes.slice(1)) {
    assert.ok(message <= sizes[0][0]+5 && snapshot <= sizes[0][1]+5)
  }
})

test('a factory revision after checkpoint invalidates the dispatch',async t=>{
  const x=await setup(t)
  const initial=await readFactory(x.root)
  const meta={projectId:initial.projectId,map:'168'}
  const saved=await writeFactory(x.root,{...meta,revision:0,requestId:randomUUID(),op:'create',
    title:'Example',mode:'autonomous',strategy:'standard',scope:'workflow',criteria:[{id:'a',text:'Check',needs:['test'],dependsOn:[]}]})
  await x.prepare(factoryPrompt(saved,saved.runs[0],{host:'dsh'}))
  await writeFactory(x.root,{...meta,revision:1,requestId:randomUUID(),head:saved.head,op:'counter',
    action:'define',criterion:'a',caseId:'bad',input:'x',expected:'y'})
  assert.equal((await x.run()).status,'denied')
  assert.equal(x.created.length,0)
})
test('accepted factory can advance revision and transfer again', async t => {
  const x = await setup(t)
  const { projectId } = await readFactory(x.root)
  const data = { projectId, map: '315' }
  const snapshot = await writeFactory(x.root, { ...data, revision: 0, requestId: randomUUID(),
    op: 'create', title: 'Project', mode: 'autonomous', strategy: 'standard', scope: 'workflow',
    criteria: [{ id: 'a', text: 'Reproduce', needs: ['test'], dependsOn: [] }] })
  await x.prepare(factoryPrompt(snapshot, snapshot.runs[0], { host: 'dsh', language: 'zh' }))
  await x.run()
  const [{ agent, message }] = x.sent
  x.add(agent, 'user/message', message)
  assert.equal((await x.executeCheck(agent)).revision, snapshot.revision)
  const pause={id:randomUUID(),role:'user',source:{kind:'user',rpcId:randomUUID()},
    content:[{type:'text',text:'仅暂停其他地图 #83'}]}
  x.add(agent,'agent/inbox/spliced',{inserted:[pause]})
  x.add(agent,'user/message',pause)
  await x.claim(agent)
  assert.equal((await x.run(check,agent)).status,'accepted')
  await writeFactory(x.root,{...data,revision:1,requestId:randomUUID(),head:snapshot.head,op:'counter',
    action:'define',criterion:'a',caseId:'bad',input:'x',expected:'y'})
  const name=file.replace('-002-','-013-')
  const doc=await x.document(agent,name)
  const task=await validatePressureTask(x.ctx,agent)
  assert.equal(task?.checkpoint?.revision,2)
  await savePressureCheckpoint(x.ctx,task,'fixture',async()=>({file:name,sha256:createHash('sha256').update(await readFile(doc)).digest('hex')}))
  assert.equal((await x.run({file:name},agent)).status,'queued')
})

test('only an explicit pause for another map preserves the original submission', async t => {
  const x = await setup(t)
  const { projectId } = await readFactory(x.root)
  const data = { projectId, map: '315' }
  const snapshot = await writeFactory(x.root, { ...data, revision: 0, requestId: randomUUID(),
    op: 'create', title: 'Project', mode: 'autonomous', strategy: 'standard', scope: 'workflow',
    criteria: [{ id: 'a', text: 'Reproduce', needs: ['test'], dependsOn: [] }] })
  await x.prepare(factoryPrompt(snapshot, snapshot.runs[0], { host: 'dsh', language: 'zh' }))
  x.submit('仅暂停其他地图 #83')
  assert.ok(await validatePressureTask(x.ctx,x.source))
  x.submit('仅暂停地图 #315')
  assert.equal(await validatePressureTask(x.ctx,x.source),null)
})

async function queuedFactoryTransfer(t) {
  const x=await setup(t,true)
  const {projectId,head}=await readFactory(x.root)
  await writeFactory(x.root,{projectId,revision:0,head,requestId:randomUUID(),map:'42',
    op:'create',title:'Map',mode:'autonomous',strategy:'standard',scope:'workflow',
    criteria:[{id:'a',text:'#43 Checks',needs:['test'],dependsOn:[]}]})
  x.submit('启动软件工厂，按照 #42 规格地图，从 #43 开始，完全自主、静默输入，持续推进所有子票，直到完成双端验收交付。')
  assert.ok(await currentPressureTask(x.ctx,x.source))
  const task=await validatePressureTask(x.ctx,x.source)
  assert.equal(task.checkpoint.continuity.action,'next')
  const target=await x.document()
  await savePressureCheckpoint(x.ctx,task,'fixture',async()=>({file,sha256:createHash('sha256').update(await readFile(target)).digest('hex')}))
  const transfer=await dispatchPressureCheckpoint(x.ctx,x.source,new AbortController().signal,task.key,file)
  assert.equal(transfer.status,'queued')
  const [{agent,message}]=x.sent
  assert.match(message.content[0].text,/工厂地图 #42/)
  x.add(agent,'user/message',message)
  return {x,agent}
}

test('ordinary handoff retains admitted instructions before a follow-up and the source waits for acceptance',async t=>{
  const {waitForPressureReceipt}=await import('./host/handoff-tool.mjs')
  const x=await setup(t,true)
  x.submit('Previous task')
  x.add(x.source,'turn/end',{reason:{kind:'completed'}})
  x.add(x.source,'turn/start',{})
  x.submit('只读检查代码，不修改文件。')
  x.add(x.source,'tool/call',{name:'read',callId:'read1',arguments:JSON.stringify({file_path:'log.txt'})})
  x.add(x.source,'tool/result',{message:{toolCallId:'read1',isError:false}})
  x.submit('输出用中文。')
  assert.ok((await currentPressureTask(x.ctx,x.source)).ordinary)
  const task=await validatePressureTask(x.ctx,x.source)
  const target=await x.document()
  await savePressureCheckpoint(x.ctx,task,'fixture',async()=>({file,sha256:createHash('sha256').update(await readFile(target)).digest('hex')}))
  const signal=new AbortController().signal
  const sent=await dispatchPressureCheckpoint(x.ctx,x.source,signal,task.key,file)
  const [{agent,message}]=x.sent
  x.add(agent,'user/message',message)
  const info=await x.executeCheck(agent)
  assert.equal(info.request,'只读检查代码，不修改文件。\n【同轮补充】输出用中文。')
  assert.match(message.content[0].text,/只读等待/)
  assert.match(message.content[0].text,/无需用户再输入/)
  assert.equal(info.recentActivity.at(-1)?.file,'log.txt')
  assert.equal(sent.status,'queued')
  const abort=new AbortController()
  const cancelled=waitForPressureReceipt(x.ctx,x.source,abort.signal,file)
  abort.abort()
  await assert.rejects(cancelled)
  const receipt=waitForPressureReceipt(x.ctx,x.source,signal,file)
  const claim=await x.run({...check,verified:'Verified the matching project, origin and current document',next:'Check the remaining pages in read-only mode'},agent)
  assert.equal(claim.status,'accepted')
  assert.deepEqual(await receipt,{status:'accepted',sessionId:agent.id})
  assert.equal(x.created.length,1)
})
test('a later formatting instruction cannot hide an ordinary pause',async t=>{
  const x=await setup(t,true)
  x.submit('只读检查代码')
  x.submit('这个任务先暂停')
  x.submit('输出用中文。')
  assert.equal(await currentPressureTask(x.ctx,x.source),null)
})
test('native receiver output schema covers project reads without admitting command text or output',async t=>{
  const x=await setup(t)
  const activity=x.tools.definition.output.schema.properties.recentActivity
  assert.equal(activity?.type,'array')
  assert.equal(activity.items.type,'object')
  assert.equal(activity.items.additionalProperties,false)
  assert.deepEqual(activity.items.required.toSorted(),['seq','status','tool'])
  assert.deepEqual(activity.items.properties,{seq:{type:'integer'},tool:{type:'string'},status:{type:'string'},file:{type:'string'}})
})

test('direct factory transfer retains the actual source and accepted receipt without a composer draft',async t=>{
  const {x,agent}=await queuedFactoryTransfer(t)
  await x.executeCheck(agent)
  await x.claim(agent)
  assert.equal((await x.run(check,agent)).status,'accepted')
  assert.equal((await x.run(check)).status,'accepted')
  assert.equal((await x.run()).status,'duplicate')
  assert.equal(x.created.length,1)
  assert.equal((await validatePressureTask(x.ctx,agent)).checkpoint.continuity.action,'next')
  x.submit('暂停')
  assert.equal(await validatePressureTask(x.ctx,agent),null)
})

test('automatic factory closeout permits a completed sender but still requires receiver verification and claim',async t=>{
  const {x,agent}=await queuedFactoryTransfer(t)
  x.add(x.source,'turn/end',{reason:{kind:'completed'}})
  assert.equal((await x.run(check,agent)).status,'unverified')
  await x.executeCheck(agent)
  assert.equal((await x.run(check,agent)).status,'unverified')
  await x.claim(agent)
  assert.equal((await x.run(check,agent)).status,'accepted')
  assert.equal((await x.run(check)).status,'accepted')
  assert.equal((await x.run()).status,'duplicate')
  assert.equal(x.created.length,1)
})

for(const kind of ['aborted','error','pause','restart']) test('automatic factory closeout refuses '+kind+' before claim',async t=>{
  const {x,agent}=await queuedFactoryTransfer(t)
  await x.executeCheck(agent)
  x.add(x.source,'turn/end',{reason:{kind:kind==='pause'||kind==='restart'?'completed':kind}})
  if (kind==='pause') x.submit('暂停')
  if (kind==='restart') x.add(x.source,'turn/start',{})
  await x.claim(agent)
  assert.equal((await x.run(check,agent)).status,'stopped')
  assert.equal((await x.run(check)).status,'stopped')
  assert.equal(x.created.length,1)
})

test('direct factory authorization cannot replace the owner of an active assignment',async t=>{
  const x=await setup(t,true)
  const {projectId,head}=await readFactory(x.root)
  const write=(revision,action,identify)=>writeFactory(x.root,{projectId,revision,head,
    requestId:randomUUID(),map:'42',...action},undefined,identify)
  await write(0,{op:'create',title:'Map',mode:'autonomous',strategy:'standard',scope:'workflow',
    criteria:[{id:'a',text:'#43 Checks',needs:['test'],dependsOn:[]}]})
  await write(1,{op:'counter',criterion:'a',action:'define',caseId:'negative',input:'x',expected:'y'})
  await write(2,{op:'progress',criterion:'a',state:'waiting',workerId:'b'.repeat(64),note:'queue'},
    ()=>'dsh-'+'a'.repeat(64))
  x.submit('启动软件工厂，按照 #42 规格地图，从 #43 开始，完全自主、静默输入，持续推进所有子票，直到完成双端验收交付。')
  assert.equal(await currentPressureTask(x.ctx,x.source),null)
  assert.equal((await x.run()).status,'denied')
  assert.equal(x.created.length,0)
})

test('desktop workflow: observe the existing queue without sending another assignment',async t=>{
  const x=await setup(t,true)
  const write=async(fields,identify)=>{
    const {projectId,head,revision}=await readFactory(x.root)
    return writeFactory(x.root,{projectId,head,revision,requestId:randomUUID(),map:'42',...fields},undefined,identify)
  }
  await write({op:'create',title:'Map',mode:'autonomous',strategy:'standard',scope:'workflow',
    criteria:[{id:'a',text:'#43 Checks',needs:['test'],dependsOn:[]}]})
  const snapshot=await write({op:'counter',criterion:'a',action:'define',caseId:'negative',input:'x',expected:'y'})
  x.services.profileContext.home=path.join(path.dirname(x.root),'desktop-profile')
  const draft=factoryPrompt(snapshot,snapshot.runs[0],{host:'dsh'})
  assert.equal(await x.record(draft),true)
  x.submit(draft)
  const owner='dsh-'+createHash('sha256').update(x.source.id).digest('hex')
  await write({op:'progress',criterion:'a',state:'waiting',workerId:'b'.repeat(64),note:'queue'},()=>owner)
  const target=await x.document()
  const task=await validatePressureTask(x.ctx,x.source)
  assert.equal(task.checkpoint.continuity.action,'observe')
  await savePressureCheckpoint(x.ctx,task,'fixture',async()=>({file,sha256:createHash('sha256').update(await readFile(target)).digest('hex')}))
  assert.equal((await x.run()).status,'queued')
  const [{agent,message}]=x.sent
  assert.equal(message.content[0].text.match(/只读跟踪原工作区/g).length,1)
  x.add(agent,'user/message',message)
  await x.executeCheck(agent)
  await x.claim(agent)
  assert.equal((await x.run(check,agent)).status,'accepted')
  assert.equal((await validatePressureTask(x.ctx,agent)).checkpoint.continuity.action,'observe')
  assert.equal((await x.run()).status,'duplicate')
  const saved=await readFactory(x.root)
  assert.equal(saved.revision,3)
  assert.equal(saved.runs[0].execution.a.owner,owner)
  const input=text=>{
    const data={id:randomUUID(),role:'user',source:{kind:'user',rpcId:randomUUID()},content:[{type:'text',text}]}
    x.add(agent,'agent/inbox/spliced',{inserted:[data]})
    x.add(agent,'user/message',data)
  }
  x.add(agent,'turn/end',{reason:{kind:'completed'}})
  input('进度怎么样？')
  assert.equal(await validatePressureTask(x.ctx,agent),null)
  x.add(agent,'turn/end',{reason:{kind:'completed'}})
  x.stop()
  t.after(registerHandoffTool({get:x.ctx.get},x.ctx))
  input('继续推进主线任务')
  const restored=await validatePressureTask(x.ctx,agent)
  assert.equal(restored?.checkpoint?.continuity?.action,'observe')
  assert.equal(x.sent.length,1)
  assert.equal((await x.run(check,agent)).status,'accepted')
  const header=agent.session.header
  agent.session.header={...header,cwd:path.dirname(x.root)}
  assert.equal(await validatePressureTask(x.ctx,agent),null)
  agent.session.header=header
  assert.equal((await validatePressureTask(x.ctx,agent)).checkpoint.continuity.action,'observe')
  input('暂停执行')
  input('继续推进主线任务')
  assert.equal(await validatePressureTask(x.ctx,agent),null)
  await write({op:'pause'})
  assert.equal(await validatePressureTask(x.ctx,agent),null)
})

test('native receiver accepts a 534-character finding but rejects oversized receipt bytes', async t=>{
  const x=await setup(t)
  await x.prepare(prompt())
  assert.equal((await x.run()).status,'queued')
  const [{agent,message}]=x.sent
  x.add(agent,'user/message',message)
  await x.executeCheck(agent)
  const verified='已核对来源、项目、文档摘要与台账读取记录。'.padEnd(534,'页')
  const args={...check,verified,next:'读取 receipt-check.txt 并报告末行摘要'.repeat(110)}
  for(const excess of ['页'.repeat(21000),'x'.repeat(65537)])
    assert.equal((await x.run({...args,verified:excess},agent)).status,'unverified')
  const receipt=path.join(x.directory,file+'.claim')
  await assert.rejects(readFile(receipt),{code:'ENOENT'})
  assert.equal((await x.run(args,agent)).status,'accepted')
  assert.equal(JSON.parse(await readFile(receipt,'utf8')).verified,verified)
  assert.equal((await x.run(check)).status,'accepted')
})

test('the verified receiver can claim without choosing the filename or using a shell', async t=>{
  const x=await setup(t)
  await x.prepare(prompt())
  assert.equal((await x.run()).status,'queued')
  const [{agent,message}]=x.sent
  x.add(agent,'user/message',message)
  const args={...check,verified:'Checked the delivered project and matching source digest',next:'Review issue 168 in this workspace'}
  const pathName=path.join(x.directory,file+'.claim')
  assert.equal((await x.run({...check,verify:false})).status,'running')
  assert.equal((await x.run(args,agent)).status,'unverified')
  await x.executeCheck(agent)
  for(const bad of [{...args,verify:true},{...args,sessionId:agent.id},{...args,verified:'ok'},{...args,next:''},{...args,file:nextFile}])
    assert.equal((await x.run(bad,agent)).status,'unverified')
  assert.equal((await x.run(args)).status,'unverified')
  await assert.rejects(readFile(pathName),{code:'ENOENT'})
  assert.equal((await x.run({...args,verify:false},agent)).status,'accepted')
  const original=await readFile(pathName,'utf8')
  assert.deepEqual(JSON.parse(original),{id:id(file),sessionId:agent.id,verified:args.verified,next:args.next})
  assert.equal((await x.run({...args,next:'Change my signed observation'},agent)).status,'unverified')
  assert.equal(await readFile(pathName,'utf8'),original)
  for(const caller of [x.source,agent])assert.equal((await x.run(check,caller)).status,'accepted')
})

test('native claim never writes after user stop or over a competing receipt',async t=>{
  for(const conflict of [false,true]){
    const x=await setup(t)
    await x.prepare(prompt())
    await x.run()
    const [{agent,message}]=x.sent
    x.add(agent,'user/message',message)
    await x.executeCheck(agent)
    const pathName=path.join(x.directory,file+'.claim')
    if(conflict)await writeFile(pathName,'occupied')
    else x.add(x.source,'user/message',{source:{kind:'user'},content:[{type:'text',text:'暂停'}]})
    const res=await x.run({...check,verified:'Verified the live source and project',next:'Read issue 168'},agent)
    assert.notEqual(res.status,'accepted')
    if(conflict)assert.equal(await readFile(pathName,'utf8'),'occupied')
    else await assert.rejects(readFile(pathName),{code:'ENOENT'})
  }
})
test('ordinary native relay survives backend reload before and after acceptance without another input',async t=>{
  const x=await setup(t,true)
  x.services.profileContext.home=path.join(path.dirname(x.root),'desktop-profile')
  x.submit('只读检查项目，核对剩余清单。')
  x.add(x.source,'tool/call',{name:'shell',callId:'pending-a'})
  const task=await currentPressureTask(x.ctx,x.source)
  const target=await x.document()
  await savePressureCheckpoint(x.ctx,task,'fixture',async()=>({file,sha256:createHash('sha256').update(await readFile(target)).digest('hex')}))
  await dispatchPressureCheckpoint(x.ctx,x.source,new AbortController().signal,task.key,file)
  const [{agent,message}]=x.sent
  x.add(agent,'user/message',message)
  let stop=x.stop
  const reload=()=>{
    stop()
    stop=registerHandoffTool({get:x.ctx.get},x.ctx)
    t.after(stop)
  }
  reload()
  assert.equal((await currentPressureTask(x.ctx,x.source))?.monitoring,true)
  assert.equal(isHandoffCandidate(x.ctx,agent),true)
  const waiting=await x.run({...check,verify:true},agent)
  assert.equal(waiting.status,'waiting')
  assert.equal(waiting.inFlight,1)
  x.add(x.source,'tool/result',{message:{toolCallId:'pending-a',isError:false}})
  assert.equal((await x.executeCheck(agent)).recentActivity.at(-1).status,'succeeded')
  const args={...check,verified:'Verified the matching project, source and current document',next:'Read the remaining checklist'}
  reload()
  assert.equal((await x.run(args,agent)).status,'accepted')
  reload()
  assert.equal((await validatePressureTask(x.ctx,agent))?.ordinary,true)
  assert.equal((await currentPressureTask(x.ctx,x.source)).monitoring,true)
  assert.equal((await x.run(check)).status,'accepted')
  const {waitForPressureReceipt}=await import('./host/handoff-tool.mjs')
  assert.equal((await waitForPressureReceipt(x.ctx,x.source,new AbortController().signal)).status,'accepted')
  assert.equal((await x.run(args,agent)).status,'unverified')
  assert.equal(x.sent.length,1)
  const onward=await x.document(agent,nextFile)
  const follow=await validatePressureTask(x.ctx,agent)
  await savePressureCheckpoint(x.ctx,follow,'fixture',async()=>({file:nextFile,sha256:createHash('sha256').update(await readFile(onward)).digest('hex')}))
  assert.equal((await dispatchPressureCheckpoint(x.ctx,agent,new AbortController().signal,follow.key,nextFile)).status,'queued')
  reload()
  assert.equal((await currentPressureTask(x.ctx,agent))?.monitoring,true)
  const third=x.sent[1]
  assert.equal((await x.run({file:nextFile,check:true},agent)).sessionId,third.agent.id)
  x.add(third.agent,'user/message',third.message)
  assert.equal((await x.run({file:nextFile,check:true,verify:true},third.agent)).status,'verified')
  assert.equal((await x.run({...args,file:nextFile},third.agent)).status,'accepted')
  assert.equal((await waitForPressureReceipt(x.ctx,agent,new AbortController().signal)).sessionId,third.agent.id)
  x.add(agent,'turn/end',{reason:{kind:'completed'}})
  reload()
  assert.equal(await validatePressureTask(x.ctx,agent),null)
  assert.equal(x.created.length,2)
})
for(const attempted of [false,true]) test('reload distinguishes undelivered from unknown '+attempted,async t=>{
  const x=await setup(t,true)
  x.services.profileContext.home=path.join(path.dirname(x.root),'desktop-profile')
  x.submit('请只读核查目录文件。')
  const task=await currentPressureTask(x.ctx,x.source)
  const target=await x.document()
  await savePressureCheckpoint(x.ctx,task,'fixture',async()=>({file,sha256:createHash('sha256').update(await readFile(target)).digest('hex')}))
  const create=x.services.sessionController.create
  x.services.sessionController.create=async options=>{
    if (!attempted) throw Error('offline')
    const result=await create(options)
    x.services.agents.get(result.sessionId).followup=()=>{throw Error('unknown')}
    return result
  }
  const res=await dispatchPressureCheckpoint(x.ctx,x.source,new AbortController().signal,task.key,file)
  assert.equal(res.status,attempted?'unknown':'not_sent')
  x.stop()
  t.after(registerHandoffTool({get:x.ctx.get},x.ctx))
  const restored=await currentPressureTask(x.ctx,x.source)
  assert.equal(restored.ordinary,true)
  assert.equal(restored.monitoring,attempted)
  assert.equal(!!restored.undelivered,!attempted)
  assert.equal(x.sent.length,0)
})
