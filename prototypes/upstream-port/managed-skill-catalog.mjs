import { MATT_SKILL_PROBE_NAMES } from '../../vendor/mattskills-1.8.0-rc.7/shared/matt-skills.js';

export const ADDITIONAL_SKILLS = Object.freeze([
  {name:'git-guardrails-claude-code', zh:'为 Claude Code 配置 Git 安全钩子，拦截危险命令', en:'Set up Claude Code hooks to block dangerous Git commands'},
  {name:'migrate-to-shoehorn', zh:'使用 shoehorn 替换测试中的类型断言', en:'Replace type assertions in tests with shoehorn'},
  {name:'scaffold-exercises', zh:'创建包含题目、答案与讲解的练习目录', en:'Scaffold exercises with problems, solutions and explainers'},
  {name:'setup-pre-commit', zh:'配置提交前的格式化、类型检查与测试', en:'Set up pre-commit formatting, type checks and tests'},
]);
export const MANAGED_SKILL_NAMES = Object.freeze([...MATT_SKILL_PROBE_NAMES, ...ADDITIONAL_SKILLS.map(skill=>skill.name)]);
