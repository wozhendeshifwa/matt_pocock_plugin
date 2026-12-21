import {test} from 'node:test'
import assert from 'node:assert/strict'
import {getPrompt} from './prompt-tool.mjs'
import {MANAGED_SKILL_NAMES} from './managed-skill-catalog.mjs'
import {contextRequest,CONTEXT_REQUEST_IDS} from '../../shared/mattskillsdeck/context-requests.mjs'
import {issueActionRequest} from '../../shared/mattskillsdeck/issue-actions.mjs'

const project = process.cwd()
const read = labels => async ({key})=>({status:'ok',workspace:{root:project},data:{ticket:{key,title:'Fixture',labels}}})
function verifyRouting(text) {
  assert.doesNotMatch(text,/[$/](?:implement(?:-spec)?|tdd)\b|deck_issue_report/)
  assert.match(text,/工厂|factory/i)
}
for (const language of ['zh','en']) for (const mode of ['interactive','autonomous']) {
  test('unbound implementation stays in preparation '+language+' '+mode,async()=>{
    for (const executionScope of ['stage','workflow']) {
      const options={language,mode,executionScope}
      for (const id of ['newWayfinder','newRequirementDiscussion','newBugWayfinder','tpl.diagnose','pr','code-review']) {
        const draft = await getPrompt({...options,id},project)
        verifyRouting(draft.text)
        assert.doesNotMatch(draft.text,/Full workflow|全流程执行/)
      }
      const review = await getPrompt({...options,id:'newArchitectureReview'},project)
      assert.equal(review.skill,'improve-codebase-architecture')
      assert.match(review.text,/HTML/)
      verifyRouting(review.text)
      for (const route of [{skill:'implement'},{skill:'implement-spec'},{skill:'tdd'},{id:'mapExecute'},{id:'tpl.fix'},{id:'tpl.execute'}]) {
        const result=await getPrompt({...options,...route},project)
        verifyRouting(result.text)
        assert.equal(result.skill,null)
      }
      for (const skill of ['$implement','/implement-spec','tpl.fix','tpl.execute','tdd']) {
        verifyRouting(contextRequest('skill',{...options,host:'dsh',skill},language))
      }
      for (const labels of [['ready-for-agent'],['spec'],['wayfinder:map','spec'],['wayfinder:task','ready-for-agent']]) {
        const result=await getPrompt({key:'42',...options},project,read(labels))
        verifyRouting(result.text)
        assert.equal(result.skill,null)
        verifyRouting(issueActionRequest({labels},'#42',{...options,host:'dsh'}).text)
      }
      const bug = await getPrompt({key:'42',...options},project,read(['bug']))
      assert.equal(bug.skill,'diagnosing-bugs')
      verifyRouting(bug.text)
      const analysis=await getPrompt({key:'42',...options},project,read(['wayfinder:research']))
      assert.equal(analysis.skill,'research')
      assert.match(analysis.text,/\$research/)
    }
  })
}

// #190 matrix T01–T32, K01–K07, F02–F03. Compare the registered inventories
// against explicit expectations so new routes need a classification.
const formal = new Set(['implement','implement-spec','tdd','migrate-to-shoehorn','scaffold-exercises'])
for (const [i,id] of CONTEXT_REQUEST_IDS.entries()) {
  if (id==='skill') continue
  test('T'+String(i+1).padStart(2,'0')+' '+id,async()=>{
    for (const language of ['zh','en']) {
      const draft = await getPrompt({id,language,mode:'autonomous',executionScope:'workflow'},project)
      assert.doesNotMatch(draft.text,/[$/](?:implement(?:-spec)?|tdd)\b|deck_issue_report/)
      if (['mapExecute','tpl.fix','tpl.execute'].includes(id)) verifyRouting(draft.text)
    }
  })
}
for (const skill of MANAGED_SKILL_NAMES) test('T32 K01–K07 '+skill, async()=>{
  for (const language of ['zh','en']) {
    const request = {skill,language,mode:'autonomous',executionScope:'workflow'}
    const result = await getPrompt(request,project)
    const dsh = contextRequest('skill',{...request,host:'dsh'},language)
    if (formal.has(skill)) {
      assert.equal(result.skill,null)
      verifyRouting(result.text)
      verifyRouting(dsh)
    } else {
      assert.equal(result.skill,skill)
      assert.ok(dsh.startsWith('$'+skill+'\n'))
    }
  }
})

test('implementation shortcuts share the same unsent preparation across hosts', async()=>{
  for (const language of ['zh','en']) {
    const {text}=await getPrompt({skill:'implement',language},project)
    assert.match(text,language==='zh'?/运行允许实施且已获授权。草稿不自动发送/:/Unsent draft.*verified, authorized software factory workflow/)
    for (const skill of ['implement','implement-spec','tdd']) {
      assert.equal(contextRequest('skill',{host:'dsh',skill,project},language),text)
    }
  }
})
