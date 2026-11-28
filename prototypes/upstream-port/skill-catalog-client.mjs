import { ADDITIONAL_SKILLS } from './managed-skill-catalog.mjs';

// Extend the frozen client at its catalog and locale boundaries.
export function adaptSkillCatalog(source) {
  function replace(before,after) {
    if(source.split(before).length!==2) throw Error('Skill catalog boundary changed: '+before);
    source=source.replace(before,()=>after);
  }
  const rows=ADDITIONAL_SKILLS.map(skill=>({name:skill.name,level:'ok',use:skill.zh}));
  replace('\nconst MATT_SKILL_CATALOG = SKILLS_DATA',
    '\nSKILLS_DATA.push(...'+JSON.stringify(rows)+');\nMATT_SKILL_PROBE_NAMES.push(...'+JSON.stringify(rows.map(row=>row.name))+');\nconst MATT_SKILL_CATALOG = SKILLS_DATA');
  for(const lang of ['zh','en']) {
    const anchor=lang==='zh' ? "'skilldesc.writing-for-agents': '写给 agent 看的文档写法'," : "'skilldesc.writing-for-agents': 'How to write docs that agents read',";
    replace(anchor,anchor+'\n'+ADDITIONAL_SKILLS.map(skill=>JSON.stringify('skilldesc.'+skill.name)+': '+JSON.stringify(skill[lang])+',').join('\n'));
  }
  return source;
}
