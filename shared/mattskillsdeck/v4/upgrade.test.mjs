import './github-read.fixture.mjs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import test from 'node:test'
import {syncBuiltinESMExports} from 'node:module'
import fs from 'node:fs/promises'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp, realpath, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {readFactory, writeFactory} from './store.mjs'
import {factoryOperation} from './host.mjs'
import {reviewImprovements} from './retro.mjs'

// Four effective V4 decisions from the upgrade inventory, replayed as isolated examples.
const legacy = [
  ['missing-proof','以占位文字充当 DSH 凭据，或将测试者、两名审查人重复登记。另设一条有效对照。',
    '10 条无效记录均不能解锁下游。证据齐备且审查独立的有效对照可以解锁。'],
  ['proof-variants','DSH 凭据改成未测、尚未实测、not measured、not yet tested，保留其余无效项和有效对照。',
    '14 条无效输入全部被拦住。有效对照可放行。'],
  ['deadline-dispose','完成一次普通读取后立即销毁宿主上下文，再对比有命令执行中的情况。测试只放在隔离进程，不再次干扰用户任务。',
    '命令完成后计时器全部回收。销毁不会产生未处理的拒绝或启动新命令，运行中的操作可终止。'],
  ['dual-loaded','版本号相同的旧资源可能滞留。依次检查真实桌面的项目、加载标识、验收进度和草稿。',
    '两端显示与同源构建一致的标识和同一张地图。核对生成内容，不送出测试任务，保留已有草稿。'],
]
const criterion = (id,text,...hosts) => ({id,text,needs:['test',...hosts],dependsOn:[]})
const create = (...criteria) => ({op:'create',title:'隔离项目',mode:'autonomous',scope:'workflow',strategy:'parallel',criteria})
const start = criterion => ({op:'progress',criterion,state:'running',actor:'worker',note:'检查当前任务'})

test('cross-map execution accounts for the complete upgrade inventory and a new adoption', async t=>{
  const root = await mkdtemp(join(await realpath(tmpdir()),'factory-upgrade-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const read = ()=>factoryOperation(root,false)
  async function prepare(map,action) {
    const {head,projectId,revision}=await readFactory(root)
    return {map,head,projectId,revision,requestId:randomUUID(),...action}
  }
  const add=async(map,action)=>writeFactory(root,await prepare(map,action))
  const adopt=async([caseId,input,expected])=>{
    const command={op:'counter',criterion:'old',caseId,actor:'tester'}
    await add('81',{...command,action:'define',input,expected})
    const state=await add('81',{...command,action:'verify',result:'fail',actual:'隔离样例结果不符合要求',proof:'fixture.log 第 3 行'})
    const card=reviewImprovements(state).find(c=>c.id.endsWith('/81/'+state.revision))
    await add('81',{op:'record',section:'retro',entry:{type:'adopt',suggestion:card.id}})
  }
  await add('81',create(criterion('old','隔离升级场景')))
  for(const entry of legacy) await adopt(entry)
  await writeFile(join(root,'version.txt'),'new')
  const inventory=(await read()).improvements.entries
  assert.deepEqual(inventory.map(e=>e.method).sort(),legacy.map(([id])=>'counter:'+id).sort())
  assert.ok(inventory.every(e=>e.status==='active'))
  await add('82',create(
    criterion('gate','拒绝用缺少实测的验收证明放行后续任务'),
    criterion('close','关闭宿主时回收命令的计时器'),
    criterion('build','重新安装插件并核对两端实际加载的版本','codex','dsh'),
    criterion('help','文档补充版本号和加载标识示例'),
    criterion('list','慢加载子票')))
  const target=state=>state.runs.find(r=>r.map==='82')
  const preview=target(await read()).schedule.requests
  assert.ok(preview.every(r=>r.status==='planned'))
  assert.deepEqual(preview.filter(r=>r.check.sources.length).map(r=>[r.criterion,r.check.runner,r.check.host]),[
    ['gate','proof-base','shared'],['gate','proof-variants','shared'],['close','host-disposal','dsh'],
    ['build','loaded-build','codex'],['build','loaded-build','dsh']
  ])
  assert.deepEqual(new Set(preview.flatMap(r=>r.check.sources.map(s=>s.id))),new Set(inventory.map(e=>e.id)))
  await add('82',start('help'))
  assert.deepEqual((await read()).applications.history.filter(h=>h.map==='82'),[])
  const cmd=await prepare('82',start('gate'))
  await Promise.all([writeFactory(root,cmd),writeFactory(root,cmd)])
  // Interrupt a separate executor just after the sealed empty checkpoint,
  // then race two independent clients on the same durable command.
  const close=await prepare('82',start('close'))
  const client=mode=>promisify(execFile)(process.execPath,['--import',new URL('./github-read.fixture.mjs',import.meta.url).href,'--input-type=module','-e',`
    import {writeFactory} from '${new URL('./store.mjs',import.meta.url).href}'
    const [root,command,mode]=process.argv.slice(1)
    let workers=0
    process.on('worker',()=>{
      if(mode==='interrupt') process.exit(57)
      workers++
    })
    await writeFactory(root,JSON.parse(command))
    console.log(workers)
  `,root,JSON.stringify(close),mode],{windowsHide:true,timeout:40000})
  await assert.rejects(client('interrupt'),{code:57})
  const resumed=await Promise.all([client('recover'),client('recover')])
  assert.deepEqual(resumed.map(r=>Number(r.stdout)).sort(),[0,1])
  assert.equal((await client('retry')).stdout.trim(),'0')
  const build=await prepare('82',start('build'))
  // Delay the filesystem boundary to expose both clients publishing the
  // same pending request, even on filesystems allowing atomic replacement.
  const published=[]
  const rename=fs.rename
  const spy=t.mock.method(fs,'rename',async(from,to)=>{
    if(to.includes('checks')&&to.endsWith('.json')){
      await delay(100)
      published.push(to)
    }
    return rename(from,to)
  })
  syncBuiltinESMExports()
  try {
    await Promise.all([writeFactory(root,build),writeFactory(root,build)])
  } finally {
    spy.mock.restore()
    syncBuiltinESMExports()
  }
  assert.equal(published.length,4)
  assert.equal(new Set(published).size,4)
  await adopt(['slow','慢加载子票','首帧至末帧都不闪现'])
  await add('82',{op:'counter',action:'define',caseId:'empty',criterion:'list',input:'空列表',expected:'没有子票'})
  await add('82',start('list'))
  const state=await read()
  const run=target(state)
  const history=state.applications.history.filter(h=>h.map==='82')
  assert.deepEqual(history.filter(h=>h.receipt?.measured).map(h=>[h.runner,h.status,h.receipt.measured]).sort(),[
    ['host-disposal','passed',3],['proof-base','passed',11],['proof-variants','passed',4]
  ])
  assert.equal(history.filter(h=>h.runner==='loaded-build'&&h.status==='pending').length,2)
  assert.notEqual(run.schedule.gate.find(g=>g.criterion==='build').status,'passed')
  const {id,head,fingerprint}=run.schedule.requests.find(r=>r.criterion==='list')
  const measure=async frames=>{
    const first=frames.findIndex(n=>n>1)
    const result=first===-1?'pass':'fail'
    const actual=first===-1?'连续三帧均未出现重复子票':'第 '+(first+1)+' 帧重复显示子票'
    const proof='逐帧子票数量 '+frames.join('、')
    return add('82',{op:'evidence',criterion:'list',kind:'test',actor:'tester',result,proof,
      observation:{checks:[{id,head,fingerprint,result,actual,proof}]}})
  }
  const failed=target(await measure([1,2,1]))
  assert.equal(failed.schedule.requests.find(r=>r.id===id).status,'failed')
  await add('82',start('help'))
  await measure([1,1,1])
  const repaired=await read()
  assert.equal((await client('late')).stdout.trim(),'0')
  assert.deepEqual((await read()).applications,repaired.applications)
  const task=repaired.applications.tasks.find(r=>r.criterion==='list'&&r.map==='82')
  assert.ok(task.recurred&&task.repaired&&task.passed)
  assert.deepEqual(repaired.applications.history.filter(h=>h.map==='82'&&h.runner==='counter').map(h=>h.status),['pending','failed','passed'])
})
