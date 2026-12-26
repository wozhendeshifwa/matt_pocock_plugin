import test from 'node:test'
import assert from 'node:assert/strict'
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import {JSDOM} from 'jsdom'
import {createPanelShell} from '../../shared/mattskillsdeck/panel-shell.mjs'

test('navigation paints before verification, ignores stale responses and gates retries', async () => {
  const dom = new JSDOM('<div id="root"></div>')
  const document = dom.window.document
  Object.assign(globalThis,{window:dom.window,document,IS_REACT_ACT_ENVIRONMENT:true})
  const root = createRoot(document.querySelector('#root'))
  const shell = createPanelShell(React)
  let open, visit
  const jobs = []
  const factory = {
    project:'test', navigation:{subscribe(fn){open=fn;return ()=>{open=null}}},
    port:{read(key){const job=Promise.withResolvers();jobs.push({...job,key});return job.promise}},
    component:({active,selection})=>active ? 'active:'+selection?.map : null,
    Aurora:props=>{visit=props.visit;return React.createElement('button',{'data-mattskills-tab':'board',onClick:()=>visit('board')})},
  }
  const request = number => ({number,title:'Test '+number,project:'test',repository:'a/b',current:()=>true,isMap:false})
  const reply = number => ({lookup:{target:{kind:'standalone',number}}})
  const click = selector => act(async()=>{document.querySelector(selector).click()})
  const loading = () => document.querySelector('[data-factory-loading]')
  const view = () => document.querySelector('[data-mattskills-panel=factory]')
  try {
    await act(async()=>root.render(React.createElement(shell,{Panel:()=>null,factory,panelProps:{}})))
    await act(async()=>{void open(request(1))})
    assert.match(loading().textContent,/Test 1/)
    assert.equal(view().textContent,'')
    await click('[data-mattskills-tab=board]')
    await act(async()=>{void open({...request(2),acceptance:true})})
    await act(async()=>jobs[0].resolve(reply(1)))
    assert.match(loading().textContent,/Test 2/)
    await act(async()=>jobs[1].reject(Error('offline')))
    await click('[role=alert] button')
    await act(async()=>jobs[2].resolve(reply(2)))
    assert.equal(view().textContent,'active:2')
    assert.equal(document.querySelector('[data-aurora-action=aurora]'), null)
    const run={runId:'id',map:'3',target:reply(3).lookup.target}
    await act(async()=>{visit('factory',run,'acceptance')})
    assert.ok(loading())
    assert.equal(view().textContent,'')
    await act(async()=>jobs[3].resolve({...reply(3),runs:[run]}))
    assert.equal(view().textContent,'active:3')
    await act(async()=>{visit('factory',run,'counter');visit('board')})
    await act(async()=>jobs[4].resolve({...reply(3),runs:[run]}))
    assert.ok(view().hidden)
    assert.equal(loading(),null)
  } finally { await act(async()=>root.unmount());dom.window.close() }
})

test('legacy publication is explained without calling the host or misreporting network failure', async () => {
  const {buildAdaptedClient} = await import('./build-adapted-client.mjs')
  const {adapted} = await buildAdaptedClient()
  const source = adapted.slice(adapted.indexOf('const ACTION_TYPE = Object.freeze'), adapted.indexOf('const ACTIONS_VERSION ='))
  const {runInNewContext} = await import('node:vm')
  for (const en of [true, false]) {
    const dispatch = runInNewContext(source + '\ncreateActionDispatcher', {tr:()=>en?'Handoff':'交接'})
    let calls = 0
    const client = dispatch({hostCall: async()=>{calls++}})
    const result = await client.dispatch({type:'rpc',method:'wf.initPublish',params:{visibility:'public'}})
    assert.equal(result.error.kind,'publication-disabled')
    assert.match(result.error.message,/环境检查|Environment checks/)
    assert.equal(calls,0)
    await client.dispatch({type:'rpc',method:'wf.chain'})
    assert.equal(calls,1)
  }
})
