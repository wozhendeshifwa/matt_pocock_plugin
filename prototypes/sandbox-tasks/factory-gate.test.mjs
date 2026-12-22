import '../../shared/mattskillsdeck/v4/github-read.fixture.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,rmSync} from 'node:fs'
import {realpath} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {readFactory,writeFactory} from '../../shared/mattskillsdeck/v4/store.mjs'
import {git} from './engine.mjs'
import {factoryGate,executionPrompt} from './factory-gate.mjs'

test('factory storage binds dispatch to a clean version, repository, criterion and live run',async t=>{
  const dir=await realpath(mkdtempSync(path.join(tmpdir(),'sandbox-factory-')))
  const root=path.join(dir,'child-routing')
  mkdirSync(root)
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  git(root,['init','-b','main'])
  git(root,['config','user.name','Fixture'])
  git(root,['config','user.email','local@example.test'])
  git(root,['remote','add','origin','https://github.com/fixture-team/fixture-project.git'])
  git(root,['commit','--allow-empty','-m','base'])
  const base=git(root,['rev-parse','HEAD'])
  const {projectId,head}=await readFactory(root)
  const map='42', criterion='item'
  const apply=(revision,command)=>writeFactory(root,{projectId,head,map,revision,requestId:'test'+revision,...command})
  await apply(0,{op:'create',title:'Test',mode:'interactive',scope:'workflow',strategy:'standard',
    criteria:[{id:criterion,text:'#43 Verify',needs:['test'],dependsOn:[]}]})
  await assert.rejects(factoryGate(root,{map,criterion},base),/反例/)
  await apply(1,{op:'counter',action:'define',criterion,caseId:'refuse',input:'old',expected:'stop'})
  const binding=await factoryGate(root,{map,criterion,issue:'43'},base)
  assert.equal(binding.ticket,'43')
  assert.match(executionPrompt({purpose:'formal',binding,prompt:'test'}),/#43/)
  await assert.rejects(factoryGate(root,{map,criterion,issue:'44'},base))
  await assert.rejects(factoryGate(root,binding,base,{...binding,projectId:'foreign'}))
  await assert.rejects(factoryGate(root,binding,base,{...binding,runId:'retired'}))
  git(root,['commit','--allow-empty','-m','other'])
  await assert.rejects(factoryGate(root,binding,base,binding))
  git(root,['checkout','--detach',base])
  await apply(2,{op:'pause'})
  await assert.rejects(factoryGate(root,binding,base,binding))
})
