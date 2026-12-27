import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import { JSDOM, VirtualConsole } from 'jsdom';
import { renderDshClient } from '../dsh-port/build.mjs';
import { fixtureContext } from '../dsh-port/verify-ui.mjs';
import { MANAGED_SKILL_NAMES, ADDITIONAL_SKILLS } from './managed-skill-catalog.mjs';
import { createSkillsService } from './skills-service.mjs';
import { createSharedSkillHost } from './shared-skills.mjs';

const client=await fs.readFile(process.env.MSD_BOARD_CLIENT || new URL('dist/client.js',import.meta.url),'utf8');
const dshClient=await renderDshClient();
const react=buildSync({ write:false, bundle:true, platform:'browser', define:{'process.env.NODE_ENV':'"production"'},
  stdin:{ resolveDir:fileURLToPath(new URL('.',import.meta.url)),
    contents:'window.React=require("react"); window.createRoot=require("react-dom/client").createRoot;' },
}).outputFiles[0].text;

function mountDsh(window, services, props) {
  const f=fixtureContext();
  f.workspace.path=props.session.cwd;
  f.binding.sessionId=props.session.id;
  Object.assign(f.services.sessions, services.sessions);
  const workspace={items:[f.workspace]};
  f.services.workspaces.list.getSnapshot=()=>workspace;
  f.services.locale=services.locale;
  f.services.connection=services.connection;
  f.services.conversation.input={requestDraftInitialization(binding,{prompt,whenDraftExists}){
    assert.equal(binding.sessionId,props.session.id);
    assert.equal(whenDraftExists,'append');
    services.codexActions.prefill('active',prompt);
    return 'applied';
  }};
  window.eval(react);
  window.__ModuleLoader__={load:registration=>registration.factory(()=>window.React).apply(f.ctx)};
  window.eval(dshClient);
  const panel=f.registered.find(slot=>slot.name==='sidebar.right.pane.tab');
  const root=window.createRoot(window.document.getElementById('root'));
  root.render(window.React.createElement(panel.component,props));
  return ()=>{root.unmount();f.effects.reverse().forEach(dispose=>dispose());};
}

const temp=await fs.mkdtemp(path.join(os.tmpdir(),'deck-shared-catalog-'));
try {
  for(const name of MANAGED_SKILL_NAMES) {
    const directory=path.join(temp,'skills',name);await fs.mkdir(directory,{recursive:true});
    await fs.writeFile(path.join(directory,'SKILL.md'),`---\nname: ${name}\ndescription: fixture\n---\n# Official fixture ${name}\n`);
  }
  const host=createSharedSkillHost({workspaceRoot:temp,codexHome:temp});
  const service=createSkillsService({workspaceRoot:temp,bundledDir:temp,resolveHostSkill:host.resolveSkill});
  assert.equal((await service.list()).length,31,'service exposes every installed official skill');
  for(const platform of ['codex','dsh']) for(const language of ['zh','en']) {
    const errors=[],calls=[],drafts=[];
    const console=new VirtualConsole();console.on('jsdomError',error=>errors.push(error.message));
    const dom=new JSDOM('<div id="root"></div>',{url:'https://fixture.invalid',runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:console});
    let unmount;
    try {
      const {window}=dom, document=window.document;
      window.ResizeObserver=class {observe(){} unobserve(){} disconnect(){}};
      if(platform==='codex')window.eval(client);
      const dictionaries=new Map();
      const snapshot={active:language};
      const locale={getSnapshot:()=>snapshot,subscribe:()=>()=>{},register(name,value){dictionaries.set(name,value);return()=>{};},
        bind:name=>(key,params={})=>String(dictionaries.get(name)?.[language]?.[key]??key).replace(/\{(\w+)\}/g,(match,key)=>params[key]??match)};
      const session={id:'catalog',cwd:temp},state={current:session.id,byId:{[session.id]:session},items:[session]};
      const envelope=value=>({ok:true,value});
      const services={
        locale,sessions:{list:{getSnapshot:()=>state,subscribe:()=>()=>{}},get:()=>session},
        codexActions:{capabilities:{active:true,new:true,nativeDraftRequest:true},async prefill(target,text){drafts.push({target,text});return {status:'requested'};}},
        skillPreparation:{async prepare(){return {status:'checked',latest:true,bindings:[]};}},
        connection:{rpc:{async call(c,e,request){
          calls.push(request);
          if(request.method==='skill.readDoc')return envelope(await service.readDoc(request.payload));
          if(['snapshot','refresh'].includes(request.method))return envelope({ok:true,workspaceRoot:temp,repoRoot:temp,repo:{owner:'fixture',name:'repo'},issues:[],maps:[],labels:[],selection:{backendId:'github',source:'explicit'},backendModules:[{id:'github'}]});
          if(request.method==='cwd')return envelope({ok:true,cwd:temp,workspaceRoot:temp});
          return envelope({ok:true});
        }}},
      };
      const props={sessionId:session.id,session,useSessions:selector=>typeof selector==='function'?selector(state):state};
      unmount=platform==='dsh'?mountDsh(window,services,props):window.MattSkillsCodex.mount(document.getElementById('root'),services,props);
      const wait=async predicate=>{for(let i=0;i<200;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,20));}assert.fail(document.body.textContent.slice(-2000));};
      const button=text=>[...document.querySelectorAll('button')].find(element=>element.textContent.trim()===text);
      await wait(()=>button(language==='zh'?'技能':'Skills'));
      button(language==='zh'?'技能':'Skills').click();
      await wait(()=>document.querySelectorAll('.pixel-skillrow').length===31);
      const rowFor=name=>[...document.querySelectorAll('.pixel-skillrow')].find(row=>row.querySelector('.pixel-sname').firstChild.textContent.trim()==='$'+name);
      for(const name of MANAGED_SKILL_NAMES)assert.ok(rowFor(name),'listed exactly once: '+name);
      const production = ['wayfinder','implement-spec','implement','diagnosing-bugs','code-review'];
      const prefix = platform === 'dsh' ? '/' : '$';
      const zh = language === 'zh';
      const dshConsent = zh ? /授权 DSH 同项目新开主会话并发送一次接续。/ : /Allow DSH one new root chat and one continuation here\./;
      const codexRelay = zh ? /交接仅转发首次 deck_handoff_save 消息一次。/ : /Relay only the first deck_handoff_save prompt once\./;
      assert.equal(document.querySelectorAll('[data-skill-auto]').length, production.length);
      for (const name of production) {
        const row = rowFor(name);
        const [load, auto, details] = row.querySelectorAll('button');
        assert.equal(auto, row.querySelector('[data-skill-auto]'));
        assert.deepEqual([load,auto,details].map(button=>button.textContent.trim()),
          zh ? ['加载','自主','详情'] : ['Load','Auto','Details']);
        const before = drafts.length;
        auto.click();
        await wait(()=>drafts.length > before);
        assert.equal(drafts.length,before+1);
        const {target,text} = drafts.at(-1);
        assert.equal(target,'active');
        if (['implement','implement-spec'].includes(name)) {
          assert.match(text,/软件工厂|software factory/);
          assert.doesNotMatch(text,/[$/]implement|deck_handoff_save/);
          load.click();
          await wait(()=>drafts.length>before+1);
          assert.equal(drafts.at(-1).text,text);
          continue;
        }
        assert.ok(text.startsWith(prefix+name+'\n'));
        assert.ok(text.includes(temp));
        assert.match(text, zh ? /自主 · 单阶段执行，限已授权范围。/ : /Autonomous · Single stage, within authority\./);
        assert.doesNotMatch(text, platform === 'dsh' ? /deck_handoff_save/ : dshConsent);
        assert.doesNotMatch(text, platform === 'dsh' ? dshConsent : codexRelay);
        if (name === 'code-review') assert.doesNotMatch(text, /deck_issue_report/);
        load.click();
        await wait(()=>drafts.length > before+1);
        assert.equal(drafts.length,before+2);
        assert.match(drafts.at(-1).text, zh ? /按需交互/ : /Interactive/);
        assert.doesNotMatch(drafts.at(-1).text, /deck_handoff_start|create_thread|deck_handoff_save|授权 DSH|Allow DSH/);
      }
      for(const skill of ADDITIONAL_SKILLS) {
        let row=rowFor(skill.name);
        assert.equal(row.querySelector('.pixel-suse').textContent,skill[language]);
        const load=[...row.querySelectorAll('button')].find(element=>element.textContent.trim()===(language==='zh'?'加载':'Load'));
        const count=drafts.length;
        assert.ok(load,'load action for '+skill.name);load.click();
        await wait(()=>drafts.length>count);
        if (['migrate-to-shoehorn','scaffold-exercises'].includes(skill.name)) {
          assert.match(drafts.at(-1).text,/软件工厂|software factory/);
          assert.ok(!drafts.at(-1).text.includes(prefix+skill.name));
        } else assert.ok(drafts.at(-1).text.startsWith(prefix+skill.name));
        assert.equal(drafts.at(-1).target,'active');
        row=rowFor(skill.name);
        [...row.querySelectorAll('button')].find(element=>element.textContent.trim()===(language==='zh'?'详情':'Details')).click();
        await wait(()=>document.querySelector('.pixel-doc')?.textContent.includes('Official fixture '+skill.name));
        assert.ok(calls.some(call=>call.method==='skill.readDoc'&&call.payload.name===skill.name));
        const doc=await service.readDoc({name:skill.name});
        assert.equal(doc.path,path.join(temp,'skills',skill.name,'SKILL.md'));
        assert.equal(doc.source.kind,'shared-installed');
        document.querySelector('.pixel-top button:last-child').click();
        await wait(()=>document.querySelectorAll('.pixel-skillrow').length===31);
      }
      assert.deepEqual(errors,[]);
    } finally {unmount?.();dom.window.close();}
  }
  console.log('PASS 31 shared skills, translated details and independent Auto/Load drafts for both host policies in Chinese and English');
} finally {await fs.rm(temp,{recursive:true,force:true});}
