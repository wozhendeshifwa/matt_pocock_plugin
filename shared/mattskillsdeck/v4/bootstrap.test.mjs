import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtemp,realpath,writeFile,mkdir,rm} from 'node:fs/promises'
import {createBootstrap, pushInitialCommit} from './bootstrap.mjs'

async function fixture(t) {
  const base=await realpath(await mkdtemp(join(tmpdir(),'deck-bootstrap-')))
  t.after(()=>rm(base,{recursive:true,force:true}))
  const root=join(base,'workspace'),remote=join(base,'remote.git')
  await mkdir(root)
  let creates=0,pushes=0
  const git=(cwd,...args)=>execFileSync('git',args,{cwd,windowsHide:true,encoding:'utf8'}).trim()
  const service={
    account:async()=> 'tester',
    async create(name,visibility) {
      creates++
      git(base,'init','--bare','--quiet',remote)
      return {full_name:'tester/'+name,id:1,private:visibility==='private',clone_url:'https://github.com/tester/'+name+'.git'}
    },
    async push(dir,oid) {
      pushes++
      await pushInitialCommit(dir,oid,remote)
      assert.equal(git(remote,'rev-parse','main'),oid)
    },
  }
  const setup=createBootstrap(service)
  const call=(data,scope='thread')=>setup(root,data,async()=>{},scope)
  const preview=(visibility='private')=>call({phase:'preview',name:'repo',visibility})
  const confirm=(plan,scope)=>call({phase:'confirm',token:plan.token},scope)
  return {root,git,service,remote,preview,confirm,call,count:()=>[creates,pushes]}
}

for(const visibility of ['public','private']) test('bootstrap '+visibility+' pins the initial commit and consumes confirmation once',async t=>{
  const {root,git,preview,confirm,remote,count}=await fixture(t)
  await writeFile(join(root,'README.md'),'sample')
  await writeFile(join(root,'.env'),'never upload')
  const plan=await preview(visibility)
  assert.deepEqual(plan.files,['README.md'])
  assert.equal(plan.visibility,visibility)
  assert.deepEqual(count(),[0,0])
  await assert.rejects(confirm(plan,'other'),/失效/)
  const [a,b]=await Promise.allSettled([confirm(plan),confirm(plan)])
  assert.equal([a,b].filter(item=>item.status==='fulfilled').length,1, String(a.reason))
  assert.deepEqual(count(),[1,1])
  assert.equal(git(remote,'ls-tree','-r','--name-only','main'),'README.md')
  assert.equal(git(root,'remote','get-url','origin'),'https://github.com/tester/repo.git')
  await assert.rejects(preview(),/已有仓库/)
})
test('no changed file, invalid name, repository or factory history can be published',async t=>{
  const {root,preview,confirm,count,call}=await fixture(t)
  await assert.rejects(call({phase:'preview',name:'a/b',visibility:'private'}))
  const plan=await preview()
  await writeFile(join(root,'README.md'),'changed')
  await assert.rejects(confirm(plan),/文件已改变/)
  const current=await preview()
  await mkdir(join(root,'.scratch','mattskillsdeck-v6'),{recursive:true})
  await assert.rejects(confirm(current),/工厂记录/)
  assert.deepEqual(count(),[0,0])
})
test('partial push failure never retries publication',async t=>{
  const {preview,confirm,service,count}=await fixture(t)
  service.push=async()=>{throw Error('offline')}
  const plan=await preview()
  await assert.rejects(confirm(plan),/已关联/)
  await assert.rejects(confirm(plan),/失效/)
  await assert.rejects(preview(),/已有仓库/)
  assert.deepEqual(count(),[1,0])
})
