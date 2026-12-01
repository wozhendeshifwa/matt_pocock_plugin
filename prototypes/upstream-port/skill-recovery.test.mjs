import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createSkillUpdateManager } from './skill-updates.mjs';
import { MANAGED_SKILL_NAMES } from './managed-skill-catalog.mjs';

const body=(name,revision)=>`---\nname: ${name}\ndescription: Recovery fixture\n---\n# ${revision}\n`;
async function writeSkill(root,name,revision) {
  await fs.mkdir(path.join(root,name),{recursive:true});
  await fs.writeFile(path.join(root,name,'SKILL.md'),body(name,revision));
}
async function fixture(t) {
  assert.equal(MANAGED_SKILL_NAMES.length,31);
  // macOS exposes its temporary directory through /var -> /private/var.
  // Use the canonical fixture root so the production guard still rejects
  // symlinks inside the managed skill target.
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'deck-skill-recovery-')));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const target=path.join(root,'skills'),source=path.join(root,'source');
  const control=path.join(target,'.mattskills-maintenance'),id=randomUUID();
  const backup=path.join(control,id,'backup'),stage=path.join(control,id,'stage');
  await fs.mkdir(source);await fs.mkdir(backup,{recursive:true});await fs.mkdir(stage,{recursive:true});
  const skills=[];
  for(const name of MANAGED_SKILL_NAMES) {
    await writeSkill(target,name,'old');await writeSkill(source,name,'new');await writeSkill(stage,name,'new');
    const content=body(name,'new');
    skills.push({name,files:[{path:'SKILL.md',url:name+'/SKILL.md',size:Buffer.byteLength(content),sha256:createHash('sha256').update(content).digest('hex')}]});
  }
  await fs.writeFile(path.join(source,'manifest.json'),JSON.stringify({sourceId:'recovery-fixture',revision:'new',skills}));
  const sentinel=path.join(target,'unrelated.txt');await fs.writeFile(sentinel,'preserve unrelated data');
  const operations=MANAGED_SKILL_NAMES.map(name=>({name,hadOld:true}));
  const journal=path.join(control,'transaction.json');
  const binding={id:'fixture',sourceId:'recovery-fixture',kind:'host',projectRoot:root,targetRoot:target,manifestUrl:pathToFileURL(path.join(source,'manifest.json')).href};
  const manager=(offline=false)=>createSkillUpdateManager({dataRoot:root,workspaceRoot:root,
    getBindings:async()=>[{...binding,...(offline?{sourceError:'source-refresh-failed'}:{})}],
    assessMaintenanceRequirements:async()=>({complete:true,tools:[]})});
  const saveJournal=phase=>fs.writeFile(journal,JSON.stringify({id,phase,operations}));
  const expectVersions=async revision=>{for(const name of MANAGED_SKILL_NAMES)assert.equal(await fs.readFile(path.join(target,name,'SKILL.md'),'utf8'),body(name,revision),name);};
  return {target,backup,stage,journal,sentinel,operations,manager,saveJournal,expectVersions};
}

test('restart rolls back a 31-skill interrupted upgrade even offline, then updates all 31',async t=>{
  const f=await fixture(t);
  // Durable crash state: ten replacements finished, one old directory moved,
  // twenty replacements not started. The journal still describes all 31.
  for(const name of MANAGED_SKILL_NAMES.slice(0,11))await fs.rename(path.join(f.target,name),path.join(f.backup,name));
  for(const name of MANAGED_SKILL_NAMES.slice(0,10))await fs.rename(path.join(f.stage,name),path.join(f.target,name));
  await f.saveJournal('switching');
  const failedCheck=await f.manager(true).prepare({reason:'startup'});
  assert.equal(failedCheck.bindings[0].errorKind,'source-refresh-failed','recovery must precede the source failure');
  assert.notEqual(failedCheck.bindings[0].recoveryRequired,true);
  await f.expectVersions('old');
  await assert.rejects(fs.stat(f.journal),{code:'ENOENT'});
  assert.equal(await fs.readFile(f.sentinel,'utf8'),'preserve unrelated data');
  const retried=await f.manager().prepare({reason:'startup'});
  assert.equal(retried.latest,true);
  assert.equal(retried.bindings[0].status,'updated');
  assert.equal(retried.bindings[0].downloadedFiles,31);
  await f.expectVersions('new');
});

test('restart finalizes a committed 31-skill upgrade without rolling it back',async t=>{
  const f=await fixture(t);
  for(const name of MANAGED_SKILL_NAMES) {
    await fs.rename(path.join(f.target,name),path.join(f.backup,name));
    await fs.rename(path.join(f.stage,name),path.join(f.target,name));
  }
  await f.saveJournal('committed');
  const failedCheck=await f.manager(true).prepare({reason:'startup'});
  assert.equal(failedCheck.bindings[0].errorKind,'source-refresh-failed');
  assert.notEqual(failedCheck.bindings[0].recoveryRequired,true);
  await f.expectVersions('new');
  await assert.rejects(fs.stat(f.journal),{code:'ENOENT'});
  for(const name of MANAGED_SKILL_NAMES)assert.equal(await fs.readFile(path.join(f.backup,name,'SKILL.md'),'utf8'),body(name,'old'));
  const checked=await f.manager().prepare({reason:'startup'});
  assert.equal(checked.latest,true);
  assert.equal(checked.bindings[0].status,'up-to-date');
  assert.equal(checked.bindings[0].downloadedFiles,0);
});

test('over-capacity recovery journals are still rejected without changing installed skills',async t=>{
  const f=await fixture(t);
  f.operations.push({name:'outside-managed-library',hadOld:true});
  await f.saveJournal('switching');
  const original=await fs.readFile(f.journal,'utf8');
  const result=await f.manager().prepare({reason:'startup'});
  assert.equal(result.bindings[0].errorKind,'invalid-recovery-journal');
  assert.equal(result.bindings[0].recoveryRequired,true);
  await f.expectVersions('old');
  assert.equal(await fs.readFile(f.journal,'utf8'),original);
  assert.equal(await fs.readFile(f.sentinel,'utf8'),'preserve unrelated data');
});

test('canonical temporary root still rejects a symlink inside the managed target',async t=>{
  const f=await fixture(t);
  const name=MANAGED_SKILL_NAMES[0];
  const outside=path.join(path.dirname(f.target),'outside-skill');
  await fs.rm(path.join(f.target,name),{recursive:true});
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside,'SKILL.md'),body(name,'outside'));
  await fs.symlink(outside,path.join(f.target,name),process.platform==='win32'?'junction':'dir');
  const result=await f.manager().prepare({name});
  assert.equal(result.bindings[0].errorKind,'symlink-target');
  assert.equal(await fs.readFile(path.join(outside,'SKILL.md'),'utf8'),body(name,'outside'));
});
