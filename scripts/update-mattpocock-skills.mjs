// Updates only the 31 named official skills; transactions retain prior directories.
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSharedSkillHost, codexSkillsHome, sharedSkillOptIn } from '../prototypes/upstream-port/shared-skills.mjs';
import { createSkillUpdateManager } from '../prototypes/upstream-port/skill-updates.mjs';

const workspaceRoot=fileURLToPath(new URL('../',import.meta.url));
const codexHome=codexSkillsHome();
const marker=path.join(codexHome,'mattpocock-library.json');
const prior=await fs.readFile(marker,'utf8').catch(error=>{if(error.code==='ENOENT')return null;throw error;});
if(prior!==null&&prior!==JSON.stringify(sharedSkillOptIn)) throw Error('existing-shared-binding-differs');
await fs.mkdir(path.join(codexHome,'mattpocock-library'),{recursive:true});
const host=createSharedSkillHost({workspaceRoot,codexHome});
const manager=createSkillUpdateManager({dataRoot:path.join(codexHome,'mattpocock-library'),workspaceRoot,
  getBindings:host.getUpdateBindings,assessMaintenanceRequirements:host.assessMaintenanceRequirements});
const result=await manager.prepare({reason:'startup'});
console.log(JSON.stringify(result,null,2));
if(!result.latest) process.exitCode=1;
else {
  if(prior===null) await fs.writeFile(marker,JSON.stringify(sharedSkillOptIn),{flag:'wx'});
}
