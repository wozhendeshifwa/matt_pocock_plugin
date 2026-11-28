import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { JSDOM, VirtualConsole } from 'jsdom';
import { MANAGED_SKILL_NAMES, ADDITIONAL_SKILLS } from './managed-skill-catalog.mjs';
import { createSkillsService } from './skills-service.mjs';
import { createSharedSkillHost } from './shared-skills.mjs';

const temp=await fs.mkdtemp(path.join(os.tmpdir(),'deck-shared-catalog-'));
const client=await fs.readFile(new URL('dist/client.js',import.meta.url),'utf8');
try {
  for(const name of MANAGED_SKILL_NAMES) {
    const directory=path.join(temp,'skills',name);await fs.mkdir(directory,{recursive:true});
    await fs.writeFile(path.join(directory,'SKILL.md'),`---\nname: ${name}\ndescription: fixture\n---\n# Official fixture ${name}\n`);
  }
  const host=createSharedSkillHost({workspaceRoot:temp,codexHome:temp});
  const service=createSkillsService({workspaceRoot:temp,bundledDir:temp,resolveHostSkill:host.resolveSkill});
  assert.equal((await service.list()).length,31,'service exposes every installed official skill');
  for(const language of ['zh','en']) {
    const errors=[],calls=[],drafts=[];
    const console=new VirtualConsole();console.on('jsdomError',error=>errors.push(error.message));
    const dom=new JSDOM('<div id="root"></div>',{url:'https://fixture.invalid',runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:console});
    let unmount;
    try {
      const {window}=dom, document=window.document;
      window.ResizeObserver=class {observe(){} unobserve(){} disconnect(){}};
      window.eval(client);
      const dictionaries=new Map();
      const locale={getSnapshot:()=>({active:language}),subscribe:()=>()=>{},register(name,value){dictionaries.set(name,value);return()=>{};},
        bind:name=>(key,params={})=>String(dictionaries.get(name)?.[language]?.[key]??key).replace(/\{(\w+)\}/g,(match,key)=>params[key]??match)};
      const session={id:'catalog',cwd:temp},state={current:session.id,byId:{[session.id]:session},items:[session]};
      const envelope=value=>({ok:true,value});
      unmount=window.MattSkillsCodex.mount(document.getElementById('root'),{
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
      },{sessionId:session.id,session,useSessions:selector=>typeof selector==='function'?selector(state):state});
      const wait=async predicate=>{for(let i=0;i<200;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,20));}assert.fail(document.body.textContent.slice(-2000));};
      const button=text=>[...document.querySelectorAll('button')].find(element=>element.textContent.trim()===text);
      await wait(()=>button(language==='zh'?'技能':'Skills'));
      button(language==='zh'?'技能':'Skills').click();
      await wait(()=>document.querySelectorAll('.pixel-skillrow').length===31);
      const rowFor=name=>[...document.querySelectorAll('.pixel-skillrow')].find(row=>row.querySelector('.pixel-sname').firstChild.textContent.trim()==='$'+name);
      for(const name of MANAGED_SKILL_NAMES)assert.ok(rowFor(name),'listed exactly once: '+name);
      for(const skill of ADDITIONAL_SKILLS) {
        let row=rowFor(skill.name);
        assert.equal(row.querySelector('.pixel-suse').textContent,skill[language]);
        const load=[...row.querySelectorAll('button')].find(element=>element.textContent.trim()===(language==='zh'?'加载':'Load'));
        assert.ok(load,'load action for '+skill.name);load.click();
        await wait(()=>drafts.some(draft=>draft.text.startsWith('$'+skill.name)));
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
  console.log('PASS 31 shared skills in Chinese/English; all four additional skills have translated descriptions, shared-file details and $skill draft actions');
} finally {await fs.rm(temp,{recursive:true,force:true});}
