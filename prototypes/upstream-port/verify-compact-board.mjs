// Real browser layout, with offline data at each host boundary. This does
// not assert that a desktop application has loaded these particular assets.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import { runChromiumVisual } from './test-fixtures/chromium-visual-fixture.mjs'
import { renderDshClient } from '../dsh-port/build.mjs'
import { fixtureContext } from '../dsh-port/verify-ui.mjs'

async function scenario(host) {
  const wait = async check => {
    for (let i = 0; i < 160; i++) {
      if (check()) return
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    throw new Error('Missing factory control ' + document.body.innerText.slice(0, 400))
  }
  const fixture = fixtureContext()
  if(window.english){
    fixture.services.locale.getSnapshot=()=>({active:'en',locales:[],revision:0})
    fixture.services.locale.bind=ns=>key=>fixture.localeRegistrations.find(l=>l.namespace===ns)?.dictionaries.en?.[key]||key
  }
  for (const store of [fixture.services.locale, fixture.services.sessions.list, fixture.services.workspaces.list]) {
    const stable = store.getSnapshot()
    store.getSnapshot = () => stable
  }
  fixture.services.sessions.get = () => fixture.session
  const view = fixture.services.sessions.list.getSnapshot()
  const props = { sessionId: fixture.session.id, session: fixture.session,
    useSessions: select => typeof select === 'function' ? select(view) : view }
  const start=performance.now()
  const issues=[42,43,44,45].map(number=>({number,key:String(number),
    title:number===42?'离线同步 · '+ 'LongTitle'.repeat(8):'工单 '+number,
    state:number===43?'CLOSED':'OPEN',type:'issue',labels:number===42?['wayfinder:map']:[],
    assignees:[{login:'owner'}],blockedBy:number===44?[43,45]:[],parentKey:[43,44].includes(number)?'42':null}))
  const state={binding:'layout-fixture',overview:{repo:'fixture/repo',at:'2026-12-21',rows:[
    {number:42,parent:null,counts:{implemented:2,tasks:2,historical:2,current:1,total:2},blocked:1}]}}
  const rpc=fixture.services.connection.rpc
  const original=rpc.call
  rpc.call=async(c,e,r)=>{
    const result=await original(c,e,r)
    if(['snapshot','refresh'].includes(r.method))Object.assign(result.value,{
      issues,repo:{owner:'fixture',name:'repo'},labels:[],maps:[{number:42,key:'42',title:issues[0].title,
        tickets:issues.slice(1,3),stats:{closed:1,total:2},state:'OPEN'}]})
    return result
  }
  const root = document.querySelector('main')
  if (host === 'codex') {
    window.MattSkillsCodex.mount(root, { ...fixture.services, factory: { read: async () => state } }, props)
  } else {
    const upstream = fixture.services.connection.rpc.call
    fixture.services.connection.rpc.call = async (c, e, r) =>
      r.method === 'factoryRead' ? { ok: true, value: state } : upstream(c, e, r)
    window.__ModuleLoader__ = { load(plugin) { plugin.factory(() => window.React).apply(fixture.ctx) } }
    window.loadDsh()
    const panel = fixture.registered.find(entry => entry.name === 'sidebar.right.pane.tab')
    window.createRoot(root).render(window.React.createElement(panel.component, props))
  }
  const row=n=>document.querySelector('[data-board-item="'+n+'"]')
  await wait(()=>document.querySelector('[aria-label^="#42 "]'))
  const first=performance.now()-start
  if(window.baseline){
    const before=performance.now()
    document.querySelector('[aria-label^="#42 "]').click()
    await wait(()=>!document.querySelector('[data-spec-search]'))
    return {first,switchMs:performance.now()-before}
  }
  await wait(()=>row(42)?.textContent.includes(window.english?'Current 1/2':'当前验收 1/2'))
  if(document.querySelectorAll('[data-board-section]').length!==2||row(43)||!row(45))throw Error('Wrong groups')
  row(42).querySelector('button[aria-expanded]').focus()
  await new Promise(resolve=>{window.__keyboardRequest={enter:true};window.__keyboardDone=resolve})
  await wait(()=>row(43))
  for(const width of [320,480])for(const theme of ['dark','light']){
    await new Promise(resolve=>{window.__viewportRequest={width,height:900};window.__viewportDone=resolve})
    document.documentElement.style.zoom=width===480?'1.25':'1'
    document.documentElement.dataset.theme=theme
    document.documentElement.style.colorScheme=theme
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
    await new Promise(resolve=>{window.__screenshotRequest=host+(window.english?'-en':'')+'-'+width+'-'+theme;window.__screenshotDone=resolve})
    const title=row(42).querySelector('.dsws-tt-wrap')
    const range=document.createRange()
    range.selectNodeContents(title)
    if(range.getBoundingClientRect().right>width||range.getBoundingClientRect().bottom>title.getBoundingClientRect().bottom+1)throw Error('Text outside title')
    if(title.textContent!==issues[0].title||title.scrollWidth>title.clientWidth+1||title.scrollHeight>title.clientHeight+1||title.clientWidth<130)throw Error('Clipped title '+title.textContent+' '+title.scrollWidth+' '+title.clientWidth+' '+title.scrollHeight+'/'+title.clientHeight)
    for(const el of document.querySelectorAll('[data-head-updated], [data-compact-board], [data-board-item], [data-board-item] button')){
      const r=el.getBoundingClientRect()
      if(r.width&&(r.left<0||r.right>width+1||el.scrollWidth>el.clientWidth+1))throw Error('Overflow '+el.outerHTML.slice(0,130)+' '+r.right+' '+el.scrollWidth+'/'+el.clientWidth)
    }
  }
  const before=performance.now()
  document.querySelector('[aria-label^="#42 "]').click()
  await wait(()=>!document.querySelector('[data-spec-search]'))
  return {first,switchMs:performance.now()-before}
}

const candidates = [process.env.DECK_TEST_BROWSER, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
let browser
for (const candidate of candidates.filter(Boolean)) {
  try { await access(candidate); browser = candidate; break } catch {}
}
assert.ok(browser, 'Set DECK_TEST_BROWSER to a Chromium executable')
const builds = []
for (const host of ['codex', 'dsh']) {
  const dir = await mkdtemp(join(tmpdir(), 'factory-layout-'))
  try {
    let source
    if (host === 'codex') {
      execFileSync(process.execPath, [fileURLToPath(new URL('./build.mjs', import.meta.url)), '--outdir', dir], { windowsHide: true })
      source = await readFile(join(dir, 'client.js'), 'utf8')
    } else {
      const runtime = buildSync({ write: false, bundle: true, platform: 'browser', define: { 'process.env.NODE_ENV': '"production"' },
        stdin: { resolveDir: fileURLToPath(new URL('.', import.meta.url)),
          contents: 'window.React = require("react"); window.createRoot = require("react-dom/client").createRoot;' } })
      source = runtime.outputFiles[0].text + '\nwindow.loadDsh = function () {\n' + await renderDshClient() + '\n}'
    }
    if(process.env.MSD_BASELINE){
      const prior=await readFile(join(process.env.MSD_BASELINE,host+'.js'),'utf8')
      source=host==='codex'?prior:source.slice(0,source.indexOf('window.loadDsh = function () {'))+'window.loadDsh = function () {\n'+prior+'\n}'
    }

    const html = join(dir, 'layout.html')
    const css = await readFile(new URL('theme.css', import.meta.url), 'utf8')
    const script = 'window.english='+Boolean(process.env.MSD_EN)+';window.baseline='+Boolean(process.env.MSD_BASELINE)+';'+source + '\n;' + fixtureContext.toString() + '\n;(' + scenario.toString() + ')("' + host + '")' +
      '.then(value => window.__result = { ok: true, value }).catch(e => window.__result = { ok: false, error: e.stack })'
    await writeFile(html, '<!doctype html><meta charset="utf-8"><style>' + css + '</style><main id="root"></main><script>' +
      script.replace(/<\/script/gi, '<\\/script') + '</script>')
    const result = await runChromiumVisual(html, 320, { browser, dir, screenshotsDir: process.env.DECK_VISUAL_ARTIFACTS })
    assert.equal(result.ok, true, host + ' ' + result.error)
    builds.push(result.value)
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) }
}
console.log('PASS Codex and DSH',builds)
