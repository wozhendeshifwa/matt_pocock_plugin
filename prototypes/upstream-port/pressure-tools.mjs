import {preflightHandoff,codexPressure,requireBusiness,saveCodexHandoff} from '../../shared/mattskillsdeck/v4/codex-pressure.mjs'

const read = 'deck_context_pressure'
const save = 'deck_handoff_save'
const schema = (properties,required=[]) => ({type:'object',additionalProperties:false,properties,required})
export const pressureTools = [
  {name:read,description:'查看本项目当前会话上下文占用与预警，predicted 是下一批预计新增 token 数。只读，不创建或发送任务。派发前传 handoffSha256 核实当前授权及版本。',
    inputSchema:schema({handoffSha256:{type:'string',pattern:'^[0-9a-f]{64}$'},predicted:{type:'integer',minimum:0},language:{enum:['zh','en'],type:'string'}})},
  {name:save,description:'完全自主主会话交接唯一入口。提前交接传 early:true。summary 只写当下目标、授权和暂停、在途操作、证据指针及下一步，建议 2000 字符，保留关键限制。仅首次返回可供宿主原样发送的 prompt，不派发。',
    inputSchema:schema({early:{type:'boolean'},language:{enum:['zh','en'],type:'string'},summary:{type:'string',minLength:16,maxLength:60000}},['summary'])},
].map(tool=>({...tool,annotations:{readOnlyHint:tool.name===read,destructiveHint:false,openWorldHint:false},
  _meta:{ui:{visibility:['model']}}}))

export async function pressureAction(name,root,id,args={}) {
  const tool=pressureTools.find(t=>t.name===name)
  if(!tool || !args || Object.keys(args).some(k=>!Object.hasOwn(tool.inputSchema.properties,k)) ||
    (args.predicted!==undefined && (!Number.isSafeInteger(args.predicted)||args.predicted<0)) ||
    (args.language!==undefined && !['zh','en'].includes(args.language))) throw Error('Invalid context arguments')
  if(name===save) {
    if(args.early!==undefined && typeof args.early!=='boolean') throw Error('Invalid early flag')
    return saveCodexHandoff(root,id,args.summary,{language:args.language,early:args.early})
  }
  if (args.handoffSha256!==undefined) return preflightHandoff(root,id,args.handoffSha256)
  return codexPressure(root,id,{predicted:args.predicted,language:args.language})
}

export {codexPressure,requireBusiness}
