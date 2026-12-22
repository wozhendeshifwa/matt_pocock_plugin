import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createSharedSkillHost, createConfiguredSkillHost, sharedSkillOptIn } from './shared-skills.mjs';
import { createSkillUpdateManager } from './skill-updates.mjs';
import { createSkillsService } from './skills-service.mjs';
import { createRequestPreparation } from './request-preparation.mjs';

const root=await fs.mkdtemp(path.join(os.tmpdir(),'deck-shared-skills-'));
const home=path.join(root,'codex'), repository=path.join(root,'source');
await fs.mkdir(repository);await fs.mkdir(home);
const git=(...args)=>execFileSync('git',args,{cwd:repository,encoding:'utf8',windowsHide:true}).trim();
const names=['tdd','setup-pre-commit'];
const source={repository,ref:'refs/heads/main',skillPrefix:'skills/',names,
  skillPaths:{tdd:'engineering/tdd','setup-pre-commit':'misc/setup-pre-commit'}};
async function publish(body) {
  for(const name of names) {
    const directory=path.join(repository,'skills',source.skillPaths[name]);
    await fs.mkdir(directory,{recursive:true});
    await fs.writeFile(path.join(directory,'SKILL.md'),`---\nname: ${name}\ndescription: fixture\n---\n${body}\n[guide](guide.md)\n`);
    await fs.writeFile(path.join(directory,'guide.md'),'required guide');
  }
  git('add','.');git('commit','-m',body);
}
try {
  git('init','-b','main');git('config','user.name','Fixture');git('config','user.email','fixture@example.invalid');
  await publish('first');
  await fs.mkdir(path.join(home,'skills','tdd'),{recursive:true});
  await fs.writeFile(path.join(home,'skills','tdd','SKILL.md'),'original customized copy');
  await fs.writeFile(path.join(home,'skills','unrelated.txt'),'preserve');
  const options={workspaceRoot:root,codexHome:home,source};
  const host=createSharedSkillHost(options);
  const manager=createSkillUpdateManager({dataRoot:home,workspaceRoot:root,getBindings:host.getUpdateBindings,
    assessMaintenanceRequirements:host.assessMaintenanceRequirements});
  const first=await manager.prepare({reason:'startup'});
  assert.equal(first.latest,true,JSON.stringify(first));
  assert.equal(first.bindings[0].availability.every(item=>item.targetReadable),true);
  const backup=path.join(home,'skills','.mattskills-maintenance',first.bindings[0].backupId,'backup','tdd','SKILL.md');
  assert.equal(await fs.readFile(backup,'utf8'),'original customized copy');
  const service=createSkillsService({bundledDir:repository,workspaceRoot:root,resolveHostSkill:host.resolveSkill});
  const doc=await service.readDoc({name:'tdd'});
  assert.equal(doc.path,path.join(home,'skills','tdd','SKILL.md'));
  assert.equal(doc.source.kind,'shared-installed');assert.equal(doc.source.actualLoad,'unknown');
  assert.equal(doc.source.difference.kind,'shared-canonical');
  assert.equal(doc.execution.allowed,false);
  assert.equal(doc.execution.files.length,2);
  assert.match(doc.md,/first/);
  const requests=createRequestPreparation({knownNames:['tdd'],prepareSkill:()=>manager.prepare({name:'tdd'}),readSkillDoc:()=>service.readDoc({name:'tdd'})});
  assert.match((await requests.prepare({text:'$tdd implement'})).sourceNote,/与 Codex 共用的已安装规则/);
  requests.dispose();
  assert.equal((await manager.prepare()).bindings[0].downloadedFiles,0);
  await publish('second');assert.equal((await manager.prepare()).latest,true);
  assert.match((await service.readDoc({name:'tdd'})).md,/second/);
  assert.equal(await fs.readFile(path.join(home,'skills','unrelated.txt'),'utf8'),'preserve');
  await fs.writeFile(path.join(home,'mattpocock-library.json'),JSON.stringify(sharedSkillOptIn));
  assert.equal((await (await createConfiguredSkillHost(options)).resolveSkill({name:'tdd',projectRoot:root})).path,doc.path);
  await fs.writeFile(path.join(home,'mattpocock-library.json'),'{}');
  await assert.rejects(createConfiguredSkillHost(options),/invalid-shared/);
  git('rm','-r','skills/misc/setup-pre-commit');
  git('commit','-m','retire setup-pre-commit');
  assert.equal((await manager.prepare({name:'tdd'})).status,'checked');
  assert.equal((await manager.prepare({name:'setup-pre-commit'})).status,'source-unbound');
  assert.match(await fs.readFile(path.join(home,'skills','setup-pre-commit','SKILL.md'),'utf8'),/second/);
  git('rm','-r','skills/engineering/tdd');
  git('commit','-m','unexpected missing skill');
  assert.equal((await manager.prepare({name:'tdd'})).status,'attention');
  await fs.rename(repository,repository+'.offline');
  assert.equal((await manager.prepare()).latest,false);
  assert.match((await service.readDoc({name:'tdd'})).md,/second/);
  console.log('PASS shared Codex/plugin paths, categorized official sources, auxiliary skills, references, backups, upgrades, offline preservation and opt-in validation');
} finally {await fs.rm(root,{recursive:true,force:true});}
