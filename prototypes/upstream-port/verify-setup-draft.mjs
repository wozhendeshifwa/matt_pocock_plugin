import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';

async function readClient() {
  if (process.env.MSD_BOARD_CLIENT) return readFile(process.env.MSD_BOARD_CLIENT,'utf8');
  const dir=await mkdtemp(join(tmpdir(),'deck-setup-'));
  try {
    execFileSync(process.execPath,[fileURLToPath(new URL('build.mjs',import.meta.url)),'--outdir',dir]);
    return await readFile(join(dir,'client.js'),'utf8');
  } finally {
    await rm(dir,{recursive:true,force:true});
  }
}
import {JSDOM} from 'jsdom';
const dom=new JSDOM('<main id="root"></main>',{url:'https://legacy-injection.invalid',runScripts:'outside-only',pretendToBeVisual:true});
const w=dom.window;w.ResizeObserver=class{observe(){}unobserve(){}disconnect(){}};
// Supply the failed setup row while retaining the real checks renderer and dispatcher.
w.eval((await readClient()).replace('const steps = chainSteps(st)',
  "st.setupLayout='single'; st.chainSnapshot={steps:[{id:'gh:remote',status:window.remoteStatus}]}; const steps = [{id:'setup',status:'fail',actions:[{type:'inject-prompt',prompt:'setupRun',label:'执行初始化'}]}]"));
const session={id:'legacy',cwd:'C:/fixture'},sessions={current:'legacy',items:[session],byId:{legacy:session}};
const calls=[],checks=[];
w.remoteStatus='fail';
const identity={threadId:'source-thread',projectRoot:session.cwd,cwd:session.cwd};
const snapshot={ok:true,value:{ok:true,workspaceRoot:session.cwd,repoRoot:session.cwd,repo:{owner:'fixture',name:'repo'},repository:{name:'fixture/repo',refId:'fixture/repo'},selection:{backendId:'github'},backendModules:[{id:'github'}],issues:[],maps:[],labels:[]}};
const dispose=w.MattSkillsCodex.mount(w.document.getElementById('root'),{
  codexActions:{capabilities:{nativeDraftRequest:true,active:true,new:true},captureTarget:()=>identity,
    async prefill(target,text,options){calls.push({target,text,options});return {status:'requested',target};}},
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
try{
 const findButton=label=>[...w.document.querySelectorAll('button')].find(b=>b.textContent.trim()===label);
 await until(()=>findButton('环境检查'));
 findButton('环境检查').click();
 await until(()=>findButton('执行初始化'));
 findButton('执行初始化').click();
 await new Promise(resolve=>setTimeout(resolve,40));
 assert.equal(calls.length,0,'no draft before remote association');
 w.remoteStatus='done';
 findButton('列表').click();
 await until(()=>findButton('环境检查')&&!findButton('执行初始化'));
 findButton('环境检查').click();
 await until(()=>findButton('执行初始化'));
 findButton('执行初始化').click();
 await until(()=>calls.length>0||checks.length);
 assert.equal(calls.length,1,'setup must produce a draft even when maintenance is offline');
 assert.equal(calls[0].target,'active');
 assert.equal(calls[0].options.expectedIdentity,identity);
 assert.match(calls[0].text,/setup-matt-pocock-skills/);
 assert.match(calls[0].text,/issue-tracker/);
 assert.deepEqual(checks,[]);
 console.log('PASS setup draft offline');
}finally{dispose();w.close()}
