import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
const dom=new JSDOM('<main id="root"></main>',{url:'https://legacy-injection.invalid',runScripts:'outside-only',pretendToBeVisual:true});
const w=dom.window;w.ResizeObserver=class{observe(){}unobserve(){}disconnect(){}};
w.eval(await readFile(new URL('dist/client.js',import.meta.url),'utf8'));
const session={id:'legacy',cwd:'C:/fixture'},sessions={current:'legacy',items:[session],byId:{legacy:session}};
const calls=[],probes=[],checks=[];
let rejectNext,hold=true,file=null;
const identity={threadId:'source-thread',projectRoot:session.cwd,cwd:session.cwd};
const snapshot={ok:true,value:{ok:true,workspaceRoot:session.cwd,repoRoot:session.cwd,repo:{owner:'fixture',name:'repo'},repository:{name:'fixture/repo',refId:'fixture/repo'},selection:{backendId:'github'},backendModules:[{id:'github'}],issues:[],maps:[],labels:[]}};
const dispose=w.MattSkillsCodex.mount(w.document.getElementById('root'),{
  codexActions:{capabilities:{nativeDraftRequest:true,active:true,new:true},captureTarget:()=>identity,
    async prefill(target,text,options){calls.push({target,text,options});if(hold)await new Promise((resolve,reject)=>{rejectNext=reject});return {status:'requested',target};}},
  skillPreparation:{async prepare(name){
    checks.push(name);
    return {status:'attention',latest:false,bindings:[{status:'install-failed-no-usable-source',usable:false,readable:true}]};
  }},
  sessions:{get:()=>session,list:{getSnapshot:()=>sessions,subscribe:()=>()=>{}}},
  connection:{rpc:{async call(c,e,r){
    if(['snapshot','refresh'].includes(r.method))return snapshot;
    if(r.method==='cwd')return {ok:true,value:{ok:true,cwd:session.cwd}};
    if(r.method==='handoffResolve'||r.method==='handoffLatest'){
      probes.push(r.payload.name);
      return {ok:true,value:{ok:true,file}};
    }
    return {ok:true,value:{ok:false}};
  }}},
},{session,sessionId:session.id,useSessions:sel=>typeof sel==='function'?sel(sessions):sessions});
const until=async check=>{for(let i=0;i<150;i++){if(check())return;await new Promise(r=>setTimeout(r,20));}assert.fail('Legacy outlet timed out')};
const button=name=>w.document.querySelector('[data-board-action="'+name+'"]');
try{
 await until(()=>button('handoff'));
 button('handoff').click();
 await until(()=>rejectNext||checks.length);
 assert.equal(calls.length,1,'an unavailable skill update must not suppress the handoff draft');
 await until(()=>button('handoff').disabled);
 button('handoff').click();
 assert.equal(calls.length,1);
 assert.doesNotMatch(w.document.body.textContent,/已注入.*交接模板|已请求填入/,'handoff must wait for transport outcome');
 rejectNext(new Error('Fixture transport failed'));await until(()=>w.document.body.textContent.includes('Fixture transport failed'));
 assert.doesNotMatch(w.document.body.textContent,/已注入.*交接模板/);
 assert.ok(!probes.some(Boolean),'failed draft must not start looking for a new file');
 hold=false;button('fixate').click();await until(()=>calls.length===2);await until(()=>w.document.body.textContent.includes('已请求填入'));
 assert.equal(calls[0].target,'active');assert.match(calls[0].text,/\$handoff/);assert.equal(calls[1].target,'active');assert.ok(calls[1].text.length>100);
 button('handoff').click();
 await until(()=>calls.length===3 && probes.some(Boolean));
 const draft=calls[2];
 assert.equal(draft.target,'active');
 assert.equal(draft.options.expectedIdentity,identity);
 assert.ok(draft.text.includes(session.cwd) && draft.text.includes(identity.threadId));
 const stamp=draft.text.match(/\.scratch\/handoff\/(\d{8}-\d{6}-\d{3})-/)?.[1];
 assert.ok(stamp);
 assert.equal(probes.find(Boolean),stamp+'*');
 file=stamp+'-交接.md';
 button('new').click();
 await until(()=>calls.length===4);
 assert.equal(calls[3].target,'new');
 assert.ok(calls[3].text.includes(session.cwd+'/.scratch/handoff/'+file));
 assert.doesNotMatch(calls[3].text,/\$handoff|\{path\}|\{file\}|先定位目标项目/);
 assert.deepEqual(checks,[],'drafting alone does not run skill maintenance');
 console.log('PASS offline handoff, identity, double click, failure, timestamped readback and consolidation');
}finally{dispose();w.close()}
