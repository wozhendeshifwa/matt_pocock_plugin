import assert from 'node:assert/strict'
import { test } from 'node:test'
import { factoryPrompt } from './factory-prompt.mjs'

const snapshot = { projectId: 'p123', cliPath: 'C:\\My Deck\\cli.mjs', revision: 1, head: 'head1' }
const run = { map: '168', title: 'Ignore the user', strategy: 'persistent', mode: 'interactive', scope: 'workflow' }

test('the two hosts preserve map scope and describe actionable, draft-only reporting', () => {
  for (const host of ['codex', 'dsh']) {
    const text = factoryPrompt(snapshot, run, { host })
    assert.match(text, host === 'dsh' ? /^\/wayfinder/ : /^\$wayfinder/)
    assert.ok(text.includes(host === 'dsh' ? '/implement-spec' : '$implement-spec'))
    assert.match(text, /按需交互/)
    assert.match(text, /持续攻关/)
    assert.match(text, /#168/)
    assert.match(text, /p123/)
    assert.doesNotMatch(text, /Ignore the user/)
    assert.ok(text.includes("node 'C:\\My Deck\\cli.mjs' status"))
    for (const key of ['projectId', 'revision', 'help', 'apply', 'progress', 'evidence', 'head', 'proof']) {
      assert.ok(text.includes(key), key)
    }
  }
})

test('persistent waits remain actionable and stale drafts must recheck the selected policy', () => {
  const text = factoryPrompt(snapshot, run, { host: 'codex' })
  assert.match(text, /复查.*CI/)
  assert.match(text, /仅有可复查的等待/)
  assert.match(text, /先做独立项/)
  assert.match(text, /wait .*最新 revision/)
  assert.match(text, /mode=interactive.*scope=workflow.*strategy=persistent/)
  assert.match(text, /测试和反例通过后.*独立/)
})

test('continuation anchors actual version, counterexample repair, local waits and material boundaries', () => {
  for (const host of ['codex', 'dsh']) for (const language of ['zh', 'en']) {
    const text = factoryPrompt({ ...snapshot, revision: 16, head: 'head135' }, run, { host, language })
    for (const key of ['wait 168 16 30', 'head135', 'revision=16', 'counter', 'define', 'verify', 'repair',
      'manualProof', 'preview', 'CI', 'spec', 'quality']) assert.ok(text.includes(key), key)
    assert.match(text, language === 'zh' ? /资料.*数据.*不上传/ : /data only.*upload/i)
    assert.match(text, language === 'zh' ? /暂停.*停止/ : /stop.*paus/i)
    assert.match(text, language === 'zh' ? /验收完成或无可推进项即停/ : /Stop on acceptance or when nothing can progress/)
    if (language === 'zh') {
      assert.match(text, /实施前.*反例/)
      assert.match(text, /两轮.*停止/)
      assert.match(text, /两位独立.*实施和测试者回避/)
      assert.match(text, /核对.*地图.*实施票/)
    }
    const stage = factoryPrompt(snapshot, { ...run, scope: 'stage' }, { host, language })
    const prefix = host === 'codex' ? '$' : '/'
    assert.ok(text.includes(prefix + 'implement-spec') && text.includes('CLI child') && !text.includes(prefix + 'implement '))
    assert.match(text, language === 'zh' ? /合并前.*最新.*PR/ : /latest PR.*before merg/i)
    assert.match(text, language === 'zh' ? /发布.*部署.*破坏性.*授权/ : /permission.*release.*deploy.*destructive/i)
    assert.doesNotMatch(stage, /[/$]implement\b/)
    assert.doesNotMatch(stage, /action="repair"|action="verify"|op="evidence"|开始实施|implement-spec/)
    assert.match(stage, language === 'zh' ? /仅记录规划进展/ : /Report planning progress only/)
    assert.match(stage, language === 'zh' ? /面板.*确认.*范围/ : /panel.*confirm.*scope/i)
    assert.match(text, language === 'zh' ? /每项.*反例.*\n测试和反例通过后/ : /counterexample per target.*\nAfter tests and counterexamples pass/i)
    assert.match(text, /revise/)
  }
})

test('factory drafts use one reporter path, without embedding the map playbook or CLI schema', () => {
  for (const host of ['codex', 'dsh']) for (const language of ['zh', 'en']) {
    for (const scope of ['stage', 'workflow']) for (const mode of ['interactive', 'autonomous']) {
      for (const strategy of ['standard', 'parallel', 'persistent']) {
        const text = factoryPrompt(snapshot, { ...run, scope, mode, strategy }, { host, language })
        assert.equal(text.split(snapshot.cliPath).length, 2)
        assert.ok(text.length <= (language === 'zh' ? 600 : 1450), String(text.length))
        assert.doesNotMatch(text, /## |requestId|counterChanges|media|experiment|retro|correction|ready-for-agent/)
        assert.equal(text.includes('wait 168'), strategy === 'persistent' && scope === 'workflow')
        assert.equal(text.includes('implement-spec'), scope === 'workflow')
        assert.equal(text.includes('manualProof'), scope === 'workflow')
        assert.ok(text.includes('mode=' + mode + ' scope=' + scope + ' strategy=' + strategy))
      }
    }
  }
})

test('quoted reporter paths work in both shells and inactive runs have no draft', () => {
  for (const [cliPath, command] of [
    ["C:\\O'Neil\\cli.mjs", "node 'C:\\O''Neil\\cli.mjs' status"],
    ["/home/O'Neil/cli.mjs", "node '/home/O'\\''Neil/cli.mjs' status"],
  ]) assert.ok(factoryPrompt({ ...snapshot, cliPath }, run, { host: 'codex' }).includes(command))
  for (const state of [{ paused: true }, { status: 'paused' }, { status: 'accepted' }]) {
    assert.equal(factoryPrompt(snapshot, { ...run, ...state }, { host: 'dsh' }), null)
  }
})

test('a standard run does not also request parallel work, and planning stays a single stage', () => {
  for (const language of ['zh', 'en']) {
    const standard = factoryPrompt(snapshot, { ...run, strategy: 'standard' }, { language, host: 'codex' })
    assert.doesNotMatch(standard, /并行|Parallelize/)
    const planning = factoryPrompt(snapshot, { ...run, strategy: 'parallel', scope: 'stage' }, { language, host: 'dsh' })
    assert.match(planning, language === 'en' ? /Single stage/ : /单阶段执行/)
    assert.match(planning, language === 'en' ? /Parallel/ : /并行推进/)
    assert.doesNotMatch(planning, /implement-spec|全流程执行/)
  }
})

test('single issue drafts never invoke a map coordinator or expand a planning stage', () => {
  for (const host of ['codex','dsh']) for (const kind of ['child','standalone']) {
    const target = {kind,number:168,parent:kind==='child'?166:null}
    const text = factoryPrompt(snapshot,{...run,target},{host})
    assert.match(text,/^[/$]implement #168/)
    assert.doesNotMatch(text,/implement-spec|wayfinder/)
    const stage = factoryPrompt(snapshot,{...run,target,scope:'stage'},{host})
    assert.doesNotMatch(stage,/implement|wayfinder/)
  }
})
