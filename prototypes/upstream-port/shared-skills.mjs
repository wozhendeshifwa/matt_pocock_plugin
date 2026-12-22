// A machine-level opt-in binds the plugin and Codex to the same installed files.
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProductionSkillHost } from './production-skill-host.mjs';
import { MATT_SKILL_PROBE_NAMES } from '../../vendor/mattskills-1.8.0-rc.7/shared/matt-skills.js';
import { MANAGED_SKILL_NAMES } from './managed-skill-catalog.mjs';

const productivity = new Set(['grill-me','grilling','handoff','teach','to-questionnaire','wait-what','writing-for-agents']);
export const SHARED_SKILL_NAMES = MANAGED_SKILL_NAMES;
export const OFFICIAL_SKILL_SOURCE = Object.freeze({
  repository: 'https://github.com/mattpocock/skills.git', ref: 'refs/heads/main', skillPrefix: 'skills/',
  names: SHARED_SKILL_NAMES,
  skillPaths: Object.fromEntries(SHARED_SKILL_NAMES.map(name => [name,
    `${productivity.has(name) ? 'productivity' : MATT_SKILL_PROBE_NAMES.includes(name) ? 'engineering' : 'misc'}/${name}`])),
});
export const sharedSkillOptIn = {schema:1, repository:OFFICIAL_SKILL_SOURCE.repository};
export function codexSkillsHome() { return path.resolve(process.env.CODEX_HOME || path.join(os.homedir(), '.codex')); }
export function createSharedSkillHost({workspaceRoot, codexHome=codexSkillsHome(), source=OFFICIAL_SKILL_SOURCE}) {
  const targetRoot=path.join(codexHome,'skills');
  // Upstream removed misc/setup-pre-commit. Keep the pinned binding and local copy.
  const host=createProductionSkillHost({dataRoot:path.join(codexHome,'mattpocock-library'),workspaceRoot,source,targetRoot,
    retiredNames:['setup-pre-commit']});
  return {...host, async resolveSkill({name,projectRoot}) {
    if(!SHARED_SKILL_NAMES.includes(name)||await fs.realpath(projectRoot)!==await fs.realpath(workspaceRoot)) return null;
    const file=path.join(targetRoot,name,'SKILL.md');
    // An installed directory may not redirect the shared binding elsewhere.
    const realFile=await fs.realpath(file).catch(()=>null);
    const realRoot=await fs.realpath(targetRoot).catch(()=>null);
    if(!realFile||!realRoot||realFile!==path.join(realRoot,name,'SKILL.md')) return null;
    return {path:file,projectRoot:await fs.realpath(workspaceRoot),sourceId:'git:'+source.repository+'#'+source.ref,
      binding:{kind:'shared-installed',root:targetRoot}};
  }};
}
export async function createConfiguredSkillHost(options) {
  const home=options.codexHome ?? codexSkillsHome();
  const marker=await fs.readFile(path.join(home,'mattpocock-library.json'),'utf8').catch(error=>{if(error.code==='ENOENT')return null;throw error;});
  if(marker===null) return createProductionSkillHost(options);
  const binding=JSON.parse(marker);
  if(JSON.stringify(binding)!==JSON.stringify(sharedSkillOptIn)) throw Error('invalid-shared-skill-binding');
  return createSharedSkillHost({...options,codexHome:home});
}
