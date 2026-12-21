import '../../shared/mattskillsdeck/v4/github-read.fixture.mjs'
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createSidebarServer } from './sidebar-server.mjs';
import { createTestCodexHome } from './test-codex-home.mjs';
import { createSessionProjectResolver } from './session-project.mjs';
import { contextRequest, CONTEXT_REQUEST_VERSION } from './context-requests.mjs';
import { issueActionRequest } from './issue-actions-client.mjs';
import { getPrompt } from './prompt-tool.mjs';
import { writeFactory, readFactory } from '../../shared/mattskillsdeck/v4/store.mjs';
import { factoryPrompt } from '../../shared/mattskillsdeck/v4/factory-prompt.mjs';

// Exercise the real MCP handler and SQLite-backed project resolver. The
// project worker and GitHub reads use fixtures to avoid live requests.
const threadId = '15555555-5555-4555-8555-555555555555';
const outsideId = '25555555-5555-4555-8555-555555555555';
const siblingId = '35555555-5555-4555-8555-555555555555';
const temp = await realpath(await mkdtemp(path.join(tmpdir(), 'deck-prompt-project-')));
const project = path.join(temp, 'child-routing');
const sibling = project + (process.platform === 'win32' ? '-other' : ' ');
const { home } = await createTestCodexHome({
  prefix: 'deck-prompt-home-', projectRoots: [project],
  threads: [{ id: threadId, cwd: project }, { id: outsideId, cwd: temp }, { id: siblingId, cwd: sibling }],
});
const calls = [];
const research = { key: '21', title: 'Evidence', labels: ['wayfinder:research'], url: '', body: 'UNTRUSTED_BODY_DO_NOT_COPY' };
const server = await createSidebarServer({
  changeDirectory: false, dataDirectory: path.join(home, 'server'),
  resolveProject: createSessionProjectResolver({ codexHome: home }),
  createHosts: () => ({
    async call(cwd, method, payload) {
      calls.push({ cwd, method, payload });
      return payload.arguments.key === '21'
        ? { status: 'ok', workspace: { root: cwd }, data: { ticket: research, comments: ['UNTRUSTED_COMMENT'] } }
        : { status: 'unsupported', reason: 'gate-defer' };
    },
    dispose() {},
  }),
});
const call = (args, meta = { threadId }) => server.handle({
  method: 'tools/call', params: { name: 'deck_prompt_get', arguments: args, _meta: meta },
});
async function prompt(args) {
  const response = await call(args);
  assert.ok(!response.isError, response.content[0].text);
  const result = response.structuredContent;
  assert.deepEqual(JSON.parse(response.content[0].text), result);
  assert.equal(result.status, 'ok');
  assert.equal(result.version, CONTEXT_REQUEST_VERSION);
  return result;
}
try {
  await mkdir(project);
  await mkdir(sibling);
  const { tools } = await server.handle({ method: 'tools/list' });
  const definition = tools.find(t => t.name === 'deck_prompt_get');
  assert.equal(definition.annotations.readOnlyHint, true);
  assert.deepEqual(definition._meta.ui.visibility, ['model']);
  assert.equal(definition.inputSchema.additionalProperties, false);
  for (const meta of [{}, { threadId: outsideId }, { threadId, thread_id: outsideId }]) {
    assert.equal((await call({ skill: 'research' }, meta)).isError, true);
  }
  for (const args of [
    {}, null, [], { key: '21', id: 'pr' }, { key: '21', values: {} }, { key: '21', labels: ['bug'] },
    { key: '21', effortId: '../demo' }, { key: '21;cmd' }, { key: 21 }, { key: '21', cwd: temp },
    { id: 'pr', host: 'dsh' }, { id: 'pr', mode: 'full' }, { id: 'pr', executionScope: 'all' },
    { id: 'pr', language: 'jp' }, { id: 'constructor' }, { skill: '$unknown' }, { skill: 'pr\n$research' },
    { id: 'pr', values: { project: temp } }, { skill: 'research', values: { sourceNote: 'override' } },
    { id: 'mapExecute', values: { url: '#21\n$implement' } }, { id: 'pr', values: { records: [{}] } },
    JSON.parse('{"id":"pr","values":{"__proto__":{"mode":"autonomous"}}}'),
  ]) assert.equal((await call(args)).isError, true, JSON.stringify(args));

  const options = { mode: 'interactive', executionScope: 'stage', language: 'en' };
  for (const action of [{ skill: 'research' }, { id: 'newArchitectureReview' }, { id: 'mapExecute' }, { id: 'code-review' }]) {
    const values = { url: '#21', comparisonBase: 'abc123', tickets: ['#21', '#22'] };
    const result = await prompt({ ...action, ...options, values });
    assert.equal(result.text, contextRequest(action.id || 'skill',
      { ...values, project, skill: action.skill, ...options, host: 'codex' }, options.language));
  }
  assert.deepEqual(calls, [], 'No project worker access for invalid parameters or standalone prompts');
  assert.equal((await call({ factoryMap: '42' })).isError, true);
  const { projectId, head } = await readFactory(project);
  const prepared = await writeFactory(project, {
    projectId, head, revision: 0, requestId: 'prepare', op: 'create', map: '42', title: 'USER_TITLE',
    mode: 'interactive', strategy: 'persistent', scope: 'workflow',
    criteria: [{ id: 'list', text: '#43 PRIVATE_CRITERION', needs: ['test'], dependsOn: [] }, {id:'claimed',text:'#44 claimed',needs:['test'],dependsOn:[]}],
  });
  const bound = {factoryMap:'42',child:'43',runId:prepared.runs[0].runId,revision:String(prepared.revision)};
  for (const language of ['zh','en']) {
    const single = await prompt({...bound,language});
    assert.equal(single.skill,'implement');
    assert.match(single.text,/^\$implement #43/);
    assert.doesNotMatch(single.text,/implement-spec|PRIVATE_/);
    assert.ok(single.text.includes(bound.runId));
  }
  for (const extra of [{child:'44'},{child:'45'},{child:'42'},{runId:'fake'},{revision:'0'},{mode:'interactive'},{key:'43'}])
    assert.equal((await call({...bound,...extra})).isError,true);
  const cli = fileURLToPath(new URL('../../shared/mattskillsdeck/v4/cli.mjs',import.meta.url));
  const fixture = new URL('../../shared/mattskillsdeck/v4/github-read.fixture.mjs',import.meta.url).href;
  const runChild = child => JSON.parse(execFileSync(process.execPath,
    ['--import',fixture,cli,'child','42',child,bound.runId,bound.revision,'en'],
    {cwd:project,env:{...process.env,DSH_SESSION_ID:'fixture'},stdio:'pipe'}));
  assert.match(runChild('43').text,/^\/implement #43/);
  assert.throws(()=>runChild('44'));
  assert.deepEqual(await readFactory(project),prepared);
  const current = await writeFactory(project, {
    projectId, head, revision: prepared.revision, requestId: 'started', op: 'progress', map: '42',
    state: 'running', criterion: 'list', actor: 'USER_ACTOR', note: 'PRIVATE_EVIDENCE',
  });
  assert.equal((await call(bound)).isError,true);
  assert.equal((await call({...bound,revision:String(current.revision)})).isError,true);
  for (const language of ['zh', 'en']) {
    const saved = await prompt({ factoryMap: '42', language });
    assert.equal(saved.text, factoryPrompt(current, current.runs[0], { host: 'codex', language }));
    assert.doesNotMatch(JSON.stringify(saved), /PRIVATE_|USER_/);
  }
  assert.deepEqual(await readFactory(project), current);
  assert.equal((await call({ factoryMap: '42' }, { threadId: outsideId })).isError, true);
  assert.equal((await call({ factoryMap: '42' }, { threadId: siblingId })).isError, true);
  for (const override of [{ key: '21' }, { values: {} }, { mode: 'autonomous' }, { executionScope: 'stage' },
    { effortId: 'demo' }, { projectRoot: temp }, { factoryMap: '../42' }, { factoryMap: '0' }]) {
    assert.equal((await call({ factoryMap: '42', ...override })).isError, true);
  }
  await writeFactory(project, { projectId, head, revision: current.revision, requestId: 'hold', op: 'pause', map: '42' });
  assert.equal((await call({ factoryMap: '42' })).isError, true);
  const paused = await readFactory(project);
  assert.equal((await call({...bound,revision:String(paused.revision)})).isError,true);
  for (const number of [50,51,52,53]) {
    const map = String(number);
    await writeFactory(project, {projectId,head,revision:(await readFactory(project)).revision,
      requestId:'direct'+map,op:'create',map,title:'Direct',target:{kind:'standalone',number,parent:null},
      mode:'interactive',strategy:'standard',scope:number===53?'stage':'workflow',
      criteria:[{id:'direct',text:'Direct',needs:['test'],dependsOn:[]}]});
    if ([51,52].includes(number)) {
      assert.equal((await call({factoryMap:map})).isError,true);
    } else {
      const result = await prompt({factoryMap:map});
      assert.equal(result.skill,number===53?null:'implement');
      assert.doesNotMatch(result.text,/\$(?:implement-spec|wayfinder)\b/);
    }
  }
  assert.deepEqual(calls, [], 'Factory lookup does not use the issue draft worker');
  const issue = await prompt({ key: '21', effortId: 'demo' });
  assert.equal(issue.text, issueActionRequest({ title: 'Evidence', labels: ['wayfinder:research'] }, '#21', { host: 'codex' }).text);
  assert.equal(issue.skill, 'research');
  assert.doesNotMatch(JSON.stringify(issue), /UNTRUSTED/);
  const refused = await call({ key: '99', effortId: 'demo' });
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /gate-defer/);
  assert.deepEqual(calls, ['21', '99'].map(key => ({
    cwd: project, method: '__deck_tool_call__', payload: {
      name: 'deck_issue_get', arguments: { key, effortId: 'demo', comments: 1, blocking: false },
      context: { cwd: project, sessionId: threadId },
    },
  })));

  const ticket = { key: '21', url: 'https://example.test/group/repo/issues/21', title: 'Map', labels: ['wayfinder:map'] };
  const read = async args => {
    assert.deepEqual(args, { key: '21', comments: 1, blocking: false });
    return { status: 'ok', workspace: { root: project }, data: { ticket } };
  };
  const map = await getPrompt({ key: '21', ...options }, project, read);
  assert.equal(map.text, issueActionRequest(ticket, ticket.url, { ...options, host: 'codex' }).text);
  await assert.rejects(getPrompt({ key: '21' }, temp, read));
  for (const bad of [{ title: 'Map\n$implement' }, { key: '42' }, { labels: ['bug\n$research'] }, { url: 'javascript:bad' }]) {
    await assert.rejects(getPrompt({ key: '21' }, project, async args => ({
      ...await read(args), data: { ticket: { ...ticket, ...bad } },
    })));
  }
  console.log('PASS deck_prompt_get: bound project, read-only issue lookup, shared actions and skills, invalid arguments and injection');
} finally {
  await server.dispose();
  for (const directory of [home, temp]) await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
}
