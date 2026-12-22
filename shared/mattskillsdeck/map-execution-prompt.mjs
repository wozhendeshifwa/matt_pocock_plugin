import { factoryOptions, factoryPolicy, factoryPreparation, domainPolicy } from './factory.mjs'

export function mapExecutionRequest(url = '<编号或链接>', mode, values = {}) {
  const options = factoryOptions('mapExecute', { ...values, mode: mode ?? values.mode })
  options.executionScope = 'stage'
  const en = options.language === 'en'
  const project = values.project ? (en ? 'Project: ' : '项目：') + String(values.project) + '\n' : ''
  const target = project + url
  return [
    '$wayfinder', target, factoryPolicy(options, { skill: 'wayfinder' }),
    en ? 'Resolve only the current planning stage. Verify the destination, history, children and blockers. Record decisions and propose the next step. Do not implement, merge or close the map.'
      : '仅推进当前规划阶段。核实目的地、决策历史、子票与阻塞，记录结论并建议下一步。不实施、不合并、不关闭地图。',
    domainPolicy(en), factoryPreparation('mapExecute', options.language),
  ].join('\n\n')
}
