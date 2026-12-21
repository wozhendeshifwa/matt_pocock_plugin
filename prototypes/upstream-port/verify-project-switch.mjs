import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {createNativeDraftOutputs} from './native-draft-outputs.mjs';
const dom=new JSDOM('<main id="root"></main>',{runScripts:'outside-only'});
const w=dom.window;
let active={threadId:'project-a-1',projectId:'project-a',projectRoot:'C:/a',cwd:'C:/a'};
let repo='a/repo';
let poll;
let disposed=0;
let lastPayload=null;
const mounts=[];
const messages=[];
const preparations=[];
let holdPreparation=false;
let finishPreparation;
w.setInterval=fn=>{poll=fn;return 1};
w.MattSkillsCodex={createNativeDraftOutputs,mount(element,services,props){mounts.push({services,props});return ()=>disposed++}};
w.postMessage=message=>{
 if(!message.id)return;
 if(['ui/message','ui/open-link'].includes(message.method))messages.push(message.params);
 if(message.params?.name==='deck_upstream_read')lastPayload=message.params.arguments?.payload;
 if(message.params?.arguments?.method==='skill.prepare')preparations.push(message.params);
 const result=message.method==='ui/initialize'?{hostContext:{},hostCapabilities:{openLinks:{},experimental:{'openai/message':{draft:{}}}}}:
 message.params.name==='deck_current_project'?{structuredContent:active && {...active,repo}}:
 message.params.arguments?.method==='skill.prepare'?{structuredContent:{ok:true,value:{status:'source-unbound',bindings:[]}}}:
 {structuredContent:{ok:true,value:{}}};
 const respond=()=>w.dispatchEvent(new w.MessageEvent('message',{source:w,data:{jsonrpc:'2.0',id:message.id,result}}));
 if(holdPreparation&&message.params?.arguments?.method==='skill.prepare')finishPreparation=respond;
 else queueMicrotask(respond);
};
w.eval(await readFile(new URL('sidebar-bridge.js',import.meta.url),'utf8'));
await new Promise(r=>setTimeout(r,20));
assert.equal(mounts[0].props.sessionId,'C:/a');
assert.equal(mounts[0].props.session.cwd,'C:/a');

// A different chat in the same project must keep the mounted board (and its
// state) while moving only the identity used for the next request.
active={threadId:'project-a-2',projectId:'project-a',projectRoot:'C:/a',cwd:'C:/a'};
await poll();
assert.equal(mounts.length,1,'same-project chat switch must not remount');
assert.equal(disposed,0);
assert.equal(mounts[0].services.sessions.list.getSnapshot().current,'C:/a');
assert.equal(mounts[0].services.sessions.get('C:/a').cwd,'C:/a');
const sameProjectResult=await mounts[0].services.connection.rpc.call('/api','dsws',{method:'snapshot'});
assert.deepEqual(sameProjectResult,{ok:true,value:{}});
assert.equal(lastPayload.expectedThreadId,'project-a-2');
for (const target of ['active', 'new']) {
  assert.equal((await mounts[0].services.codexActions.prefill(target,'same-project draft')).status,'requested');
}
assert.equal(messages.length,2,'native draft requests restore the original append path');
const captured = mounts[0].services.codexActions.captureTarget();
repo='b/repo';
await assert.rejects(mounts[0].services.codexActions.prefill('active','old',{expectedIdentity:captured}),/切换/);
assert.equal(messages.length,2);
repo='a/repo';
assert.equal(messages[0]._meta['openai/message'].send,false);
assert.equal(new URL(messages[1].url).searchParams.get('projectId'),'project-a');
const preparation=await mounts[0].services.skillPreparation.prepare('tdd');
assert.equal(preparation.status,'source-unbound');
assert.equal(preparations[0].name,'deck_upstream_write');
assert.equal(preparations[0].arguments.payload.expectedThreadId,'project-a-2');
holdPreparation=true;
const pendingPreparation=mounts[0].services.skillPreparation.prepare('tdd');
while(!finishPreparation)await new Promise(resolve=>setTimeout(resolve,1));
const rejectedPreparation=assert.rejects(pendingPreparation,/已切换/);
active={threadId:'project-a-switched',projectId:'project-a',projectRoot:'C:/a',cwd:'C:/a'};
finishPreparation();await rejectedPreparation;holdPreparation=false;

// A cwd below the same project root is still the same board.
active={threadId:'project-a-3',projectId:'project-a',projectRoot:'C:/a',cwd:'C:/a/sub'};
await poll();
assert.equal(mounts.length,1,'subdirectory of the same project must not remount');
assert.equal(disposed,0);
const subdirResult=await mounts[0].services.connection.rpc.call('/api','dsws',{method:'snapshot'});
assert.deepEqual(subdirResult,{ok:true,value:{}});
assert.equal(lastPayload.expectedThreadId,'project-a-3');

active={threadId:'project-b',projectId:'project-b',projectRoot:'C:/b',cwd:'C:/b'};
await poll();
assert.equal(disposed,1);
assert.equal(mounts[1].props.sessionId,'C:/b');
await assert.rejects(mounts[0].services.connection.rpc.call('/api','dsws',{method:'snapshot'}));

// Switching back to the first project restores that project's board.
active={threadId:'project-a-4',projectId:'project-a',projectRoot:'C:/a',cwd:'C:/a'};
await poll();
assert.equal(disposed,2);
assert.equal(mounts[2].props.sessionId,'C:/a');
await assert.rejects(mounts[0].services.connection.rpc.call('/api','dsws',{method:'snapshot'}),/已切换/);
await assert.rejects(mounts[0].services.factory.read(),/已切换/);
const posted = messages.length;
for (const target of ['active','new']) await assert.rejects(mounts[0].services.codexActions.prefill(target,'stale'));
assert.equal(messages.length,posted);
const backResult=await mounts[2].services.connection.rpc.call('/api','dsws',{method:'snapshot'});
assert.deepEqual(backResult,{ok:true,value:{}});

// A projectless task chat (state_5 cwd outside every project root) must fail
// closed: unmount, never fall back to the previous project.
active={threadId:'project-p',projectRoot:null,cwd:'C:/task'};
await poll();
assert.equal(disposed,3);
assert.equal(mounts.length,3,'projectless chat must not mount a board');
assert.match(w.document.getElementById('root').textContent,/不属于 Codex 项目/);

active=null;
await poll();
assert.match(w.document.getElementById('root').textContent,/项目未关联/);
dom.window.close();
console.log('PASS same-project chat keeps the panel; project-root subdirs keep the panel; cross-project remounts; switching back restores; projectless and missing identity clear');