import {readFactory,writeFactory} from './store.mjs'
import {writeFile,mkdir,readFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'

const dependencies=[[],[167],[168],[167],[169,170],[171],[172],[173]]
export async function step(root,phase,{full=false}={}) {
  const criteria=dependencies.map((list,i)=>({id:String(167+i),text:'隔离验证 #'+(167+i),needs:['test'],dependsOn:list.map(String)}))
  if(phase===0){
    await mkdir(root)
    await writeFile(join(root,'readme.txt'),'isolated fixture')
    for(const c of criteria) await writeFile(join(root,c.id+'.txt'),'initial')
  }
  if(full){
    assert.equal(phase,0)
    for(const path of ['readme.txt','170.txt']) await writeFile(join(root,path),'updated')
  }
  const read=()=>readFactory(root)
  let state=await read()
  async function add(command){
    const {head,projectId,revision}=state
    state=await writeFactory(root,{map:'9186',requestId:randomUUID(),head,projectId,revision,...command})
  }
  if(!phase)await add({op:'create',criteria,title:'隔离八项复验',mode:'interactive',scope:'workflow',strategy:'parallel'})
  if(state.runs.length!==1||state.runs[0].title!=='隔离八项复验')throw Error('Not the isolated fixture')
  const define=(criterion,caseId)=>add({op:'counter',action:'define',criterion,caseId,actor:'author',input:'边界场景 '+caseId,expected:'返回当前任务的结果'})
  if(phase===1)await define('168','added')
  if(phase===2||phase===3)await writeFile(join(root,phase===2?'readme.txt':'170.txt'),'updated')
  if(phase===0||phase===4)for(const {id:criterion,dependsOn} of criteria){
    if(state.runs[0].criteria.find(i=>i.id===criterion).status==='accepted')continue
    if(!phase){
      await add({op:'progress',criterion,state:'ready',note:'已实现隔离功能 '+criterion,actor:'author',inputs:{unrelated:['readme.txt'],modules:[criterion+'.txt'],dependencies:dependsOn}})
      await define(criterion,'boundary')
      if(full&&criterion==='168')await define(criterion,'added')
    }
    const path='.scratch/mattskillsdeck-v4/0000000001.rev/fixture-'+criterion+'-'+phase+'.log'
    const content=await readFile(join(root,criterion+'.txt'),'utf8')
    assert.equal(content,(full||phase===4)&&criterion==='170'?'updated':'initial')
    const result='隔离夹具模拟角色 · '+criterion+' · '+content+' · '+state.head
    await writeFile(join(root,path),result+'\n',{flag:'wx'})
    const proof=path+':1 · '+result
    for(const {caseId} of state.runs[0].criteria.find(i=>i.id===criterion).counters)
      await add({op:'counter',criterion,caseId,action:'verify',actor:'tester',actual:'返回当前任务的结果',result:'pass',proof})
    for(const kind of ['test','spec','quality'])await add({op:'evidence',criterion,kind,actor:'fixture-'+kind+'-reviewer',result:'pass',proof:kind==='spec'?proof+'\ndomain: unchanged | 隔离文件仅验证项目内版本与验收计数，沿用项目采纳定义':proof})
  }
  return (await read()).runs[0]
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const run=await step(resolve(process.argv[2]),Number(process.argv[3]))
  console.log(run.progressSummary?.counts)
}
