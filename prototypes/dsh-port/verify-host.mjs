import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildDshPackage } from './build.mjs'
import { openFileDataStore, resolveDataRoot } from './host/data-store.mjs'
import { openDomainDataStore } from './host/domain-store.mjs'
import { createSkillCatalog } from './host/skill-catalog.mjs'
import {
  createConfirmationBroker,
  createWriteExecutor,
  prepareWrite,
  sealPlan,
} from './host/write-policy.mjs'

const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const built = await buildDshPackage({ root: sourceRoot })
const packageRoot = built.staging
const supplementalRoot = await mkdtemp(path.join(os.tmpdir(), 'mattskillsdeck-host-'))
const stateRoot = await mkdtemp(path.join(os.tmpdir(), 'mattskillsdeck-state-'))

try {
  const supplementalNames = [
    'git-guardrails-claude-code',
    'migrate-to-shoehorn',
    'scaffold-exercises',
    'setup-pre-commit',
  ]
  for (const name of supplementalNames) {
    await mkdir(path.join(supplementalRoot, name), { recursive: true })
    await writeFile(path.join(supplementalRoot, name, 'SKILL.md'), [
      '---',
      `name: ${name}`,
      `description: Fixture for ${name}`,
      '---',
      '',
      `# ${name}`,
      '',
      'Fixture body.',
    ].join('\n'))
  }

  const catalog = createSkillCatalog({
    vendorSkillsDir: path.join(packageRoot, 'vendor', 'mattskills-1.8.0-rc.7', 'bundled-skills'),
    supplementalSkillsDir: supplementalRoot,
  })
  const observation = await catalog.list({ cwd: stateRoot })
  assert.equal(observation.complete, true)
  assert.equal(observation.candidates.length, 31)
  assert.equal(new Set(observation.candidates.map(skill => skill.name)).size, 31)
  const research = observation.candidates.find(skill => skill.name === 'research')
  const loaded = await catalog.get(research)
  assert.match(loaded.content, /research/i)
  assert.equal((await catalog.summary()).complete, true)

  const incomplete = createSkillCatalog({
    vendorSkillsDir: path.join(packageRoot, 'vendor', 'mattskills-1.8.0-rc.7', 'bundled-skills'),
    supplementalSkillsDir: path.join(supplementalRoot, 'missing'),
  })
  const partial = await incomplete.summary()
  assert.equal(partial.complete, false)
  assert.equal(partial.counts.available, 27)
  assert.equal(partial.missing.length, 4)
  const corruptSupplementalRoot = path.join(stateRoot, 'bad-skills')
  for (const name of supplementalNames) {
    await mkdir(path.join(corruptSupplementalRoot, name), { recursive: true })
    await writeFile(path.join(corruptSupplementalRoot, name, 'SKILL.md'), [
      '---',
      `name: ${name}`,
      ...(name === 'git-guardrails-claude-code' ? [] : [`description: Fixture for ${name}`]),
      '---',
      '',
      `# ${name}`,
    ].join('\n'))
  }
  const corruptSkills = await createSkillCatalog({
    vendorSkillsDir: path.join(packageRoot, 'vendor', 'mattskills-1.8.0-rc.7', 'bundled-skills'),
    supplementalSkillsDir: corruptSupplementalRoot,
  }).summary()
  assert.equal(corruptSkills.complete, false)
  assert(corruptSkills.missing.includes('git-guardrails-claude-code'))

  const dataRoot = path.join(stateRoot, 'plugin-data')
  await assert.rejects(resolveDataRoot({ home: stateRoot }, path.resolve(stateRoot, '..', 'outside')))
  const store = await openFileDataStore({ root: dataRoot })
  assert.equal(store.status.status, 'ready')
  await store.update(state => ({
    ...state,
    settings: { backend: 'github', layout: 'wide' },
    writeGeneration: state.writeGeneration + 1,
  }))
  await store.update(state => ({
    ...state,
    settings: { ...state.settings, layout: 'compact' },
    writeGeneration: state.writeGeneration + 1,
  }))
  const previous = JSON.parse(await readFile(store.backupPath, 'utf8'))
  assert.equal(previous.schemaVersion, 1)
  assert.equal(previous.settings.layout, 'wide')
  assert.equal(store.snapshot().settings.backend, 'github')
  assert.equal(store.snapshot().settings.layout, 'compact')
  await store.audit({
    operation: 'example',
    projectRoot: stateRoot,
    planHash: 'abc',
    confirmation: 'once',
    ok: true,
  })
  const auditText = await readFile(store.auditPath, 'utf8')
  assert.match(auditText, /"operation":"example"/)
  assert.doesNotMatch(auditText, new RegExp(stateRoot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  await store.close()

  const tableRows = new Map()
  const domainStore = await openDomainDataStore({
    root: path.join(stateRoot, 'domain-data'),
    storageDomain: {
      async open(spec) {
        assert.equal(spec.name, 'mattskillsdeck_state')
        assert.equal(typeof spec.tables.state.valueSchema.parse, 'function')
        assert.equal(spec.tables.state.valueSchema.parse({
          schemaVersion: 1,
          settings: {},
          backends: {},
          writeGeneration: 0,
        }).schemaVersion, 1)
        return {
          table() {
            return {
              get: key => tableRows.get(key),
              put: async (key, value) => { tableRows.set(key, structuredClone(value)) },
            }
          },
          async close() {},
        }
      },
    },
    schemaFactory: () => ({
      safeParse(value) {
        return value?.schemaVersion === 1 && value.settings && value.backends && Number.isInteger(value.writeGeneration)
          ? { success: true, data: value }
          : { success: false, error: { message: 'bad state' } }
      },
    }),
  })
  assert.equal(domainStore.backend, 'storageDomain')
  await domainStore.update(state => ({
    ...state,
    settings: { backend: 'github' },
    writeGeneration: 1,
  }))
  assert.equal(domainStore.snapshot().settings.backend, 'github')
  await domainStore.close()

  const commit = sealPlan(prepareWrite('git.commit', {
    projectRoot: stateRoot,
    message: 'bounded commit',
  }))
  const broker = createConfirmationBroker()
  assert.throws(() => createWriteExecutor({
    confirmations: broker,
    run: async () => ({ exitCode: 0 }),
  }), /audit is required/)
  const confirmation = broker.issue(commit)
  let calls = 0
  const audits = []
  const execute = createWriteExecutor({
    confirmations: broker,
    audit: async record => { audits.push(record) },
    run: async (command, argv, options) => {
      calls += 1
      assert.equal(command, 'git')
      assert.deepEqual(argv, ['commit', '-m', 'bounded commit'])
      assert.equal(options.shell, false)
      return { exitCode: 0 }
    },
  })
  await execute(commit, { confirmationId: confirmation.id })
  await assert.rejects(execute(commit, { confirmationId: confirmation.id }), /confirmation/)
  assert.equal(calls, 1)
  assert.equal(audits.length, 1)
  assert.equal(audits[0].ok, true)

  const auditFailurePlan = sealPlan(prepareWrite('git.commit', {
    projectRoot: stateRoot,
    message: 'committed without durable audit',
  }))
  const auditFailureBroker = createConfirmationBroker()
  const auditFailureConfirmation = auditFailureBroker.issue(auditFailurePlan)
  let auditFailureCalls = 0
  const auditFailureExecute = createWriteExecutor({
    confirmations: auditFailureBroker,
    audit: async () => { throw new Error('audit storage unavailable') },
    run: async () => {
      auditFailureCalls += 1
      return { exitCode: 0 }
    },
  })
  await assert.rejects(
    auditFailureExecute(auditFailurePlan, { confirmationId: auditFailureConfirmation.id }),
    /completed, but its audit record could not be persisted/,
  )
  assert.equal(auditFailureCalls, 1)

  const tamperPlan = sealPlan(prepareWrite('git.commit', {
    projectRoot: stateRoot,
    message: 'original',
  }))
  const tamperBroker = createConfirmationBroker()
  const tamperConfirmation = tamperBroker.issue(tamperPlan)
  const tamperExecute = createWriteExecutor({
    confirmations: tamperBroker,
    audit: async () => {},
    run: async () => assert.fail('tampered plan must not execute'),
  })
  await assert.rejects(tamperExecute({
    ...tamperPlan,
    argv: ['commit', '-m', 'changed'],
  }, { confirmationId: tamperConfirmation.id }), /modified/)

  const failingPlan = sealPlan(prepareWrite('git.commit', {
    projectRoot: stateRoot,
    message: 'must fail once',
  }))
  const failingBroker = createConfirmationBroker()
  const failingConfirmation = failingBroker.issue(failingPlan)
  let failingCalls = 0
  const failingAudits = []
  const failingExecute = createWriteExecutor({
    confirmations: failingBroker,
    audit: async record => { failingAudits.push(record) },
    run: async () => {
      failingCalls += 1
      const error = new Error('synthetic failure')
      error.code = 'SYNTHETIC'
      throw error
    },
  })
  await assert.rejects(failingExecute(failingPlan, { confirmationId: failingConfirmation.id }), /synthetic/)
  assert.equal(failingCalls, 1)
  assert.equal(failingAudits[0].ok, false)
  assert.equal(failingAudits[0].errorKind, 'SYNTHETIC')

  let clock = 1000
  const expiring = createConfirmationBroker({ now: () => clock, ttlMs: 10 })
  const expiringPlan = sealPlan(prepareWrite('git.fetch', { projectRoot: stateRoot, remote: 'origin' }))
  const expiringConfirmation = expiring.issue(expiringPlan)
  clock = 1011
  assert.throws(() => expiring.consume(expiringConfirmation.id, expiringPlan), /expired/)

  assert.throws(() => prepareWrite('git.stage', {
    projectRoot: stateRoot,
    paths: ['../escape.txt'],
  }), /escapes/)
  assert.throws(() => prepareWrite('git.push', {
    projectRoot: stateRoot,
    localBranch: 'main',
    remoteBranch: '+main',
  }), /invalid remote branch/)
  assert.throws(() => prepareWrite('shell.exec', { projectRoot: stateRoot }), /unsupported/)
  for (const [operation, input] of [
    ['issue.comment', { projectRoot: stateRoot, repo: 'owner/repo', issue: 1, body: 'comment' }],
    ['issue.labels.add', { projectRoot: stateRoot, repo: 'owner/repo', issue: 1, labels: ['wayfinder:task'] }],
    ['issue.assign', { projectRoot: stateRoot, repo: 'owner/repo', issue: 1, assignees: ['octocat'] }],
    ['issue.edit', { projectRoot: stateRoot, repo: 'owner/repo', issue: 1, title: 'Title' }],
    ['issue.close', { projectRoot: stateRoot, repo: 'owner/repo', issue: 1 }],
    ['issue.reopen', { projectRoot: stateRoot, repo: 'owner/repo', issue: 1 }],
    ['issue.create', { projectRoot: stateRoot, repo: 'owner/repo', title: 'Title', body: 'Body' }],
    ['issue.parent', { projectRoot: stateRoot, repo: 'owner/repo', issue: 2, parent: 1 }],
    ['issue.parent.remove', { projectRoot: stateRoot, repo: 'owner/repo', issue: 2 }],
    ['issue.dependency.add', { projectRoot: stateRoot, repo: 'owner/repo', blockedIssue: 2, blockerIssue: 10 }],
    ['issue.dependency.remove', { projectRoot: stateRoot, repo: 'owner/repo', blockedIssue: 2, blockerIssue: 1 }],
    ['git.stage', { projectRoot: stateRoot, paths: ['README.md'] }],
    ['git.unstage', { projectRoot: stateRoot, paths: ['README.md'] }],
    ['git.fetch', { projectRoot: stateRoot, remote: 'origin' }],
    ['git.pull', { projectRoot: stateRoot }],
    ['git.push', { projectRoot: stateRoot, localBranch: 'feature', remoteBranch: 'feature', remote: 'origin' }],
  ]) {
    const plan = prepareWrite(operation, input)
    assert(Array.isArray(plan.argv) && plan.argv.length > 0, operation)
    assert(plan.argv.every(value => typeof value === 'string'), operation)
  }

  const host = await import(`${pathToFileURL(path.join(packageRoot, 'host', 'index.mjs')).href}?host-test`)
  assert.deepEqual(host.inject, ['skills', 'connection', 'subprocess', 'timer', 'workspaceRegistry'])
  let providerFactory
  let provided
  let effectDispose
  let invalidated = 0
  let rpcRegistration
  let readRpcDisposed = 0
  let issueViewCount = 0
  let prViewCount = 0
  let missingOrigin = false
  let simulateAuthFailure = false
  let omitStandaloneIssue = false
  const ctx = {
    get(name) {
      if (name === 'profileContext') return { home: stateRoot, dir: path.join(stateRoot, 'profile') }
      if (name === 'subprocess') {
        return {
          async resolveExecutable(command) { return command },
          spawn({ argv }) {
            calls += 1
            let stdout = ''
            if (argv[0] === 'git' && argv[1] === 'config') stdout = 'https://github.com/owner/repo.git\n'
            if (argv[0] === 'git' && argv[1] === 'status') stdout = '## feature...origin/feature\n'
            if (argv[0] === 'git' && argv[1] === 'diff') stdout = ' package.json | 1 +\n'
            if (argv[0] === 'git' && argv[1] === 'log') stdout = 'abc1234 2026-11-30 commit\n'
            if (argv[0] === 'git' && argv[1] === 'branch') stdout = 'feature origin/feature\n'
            if (argv[0] === 'gh' && argv[1] === 'issue' && argv[2] === 'list') {
              const issueRows = [
                {
                  number: 1, title: 'Map', state: 'OPEN', body: '## Destination\nShip',
                  url: 'https://github.com/owner/repo/issues/1',
                  labels: [{ name: 'wayfinder:map', color: '5319e7' }],
                  assignees: [],
                },
                {
                  number: 2, title: 'Ticket', state: 'OPEN', body: 'Ticket body',
                  url: 'https://github.com/owner/repo/issues/2',
                  labels: [],
                  assignees: [],
                },
                {
                  number: 3, title: 'Closed issue', state: 'CLOSED', body: 'Closed body',
                  url: 'https://github.com/owner/repo/issues/3',
                  labels: [],
                  assignees: [],
                },
              ]
              stdout = JSON.stringify(issueRows.filter(row => !omitStandaloneIssue || row.number !== 3))
            }
            if (argv[0] === 'gh' && argv[1] === 'api' && argv[2] === 'graphql') {
              const query = argv.find(value => value.startsWith('query=')) || ''
              if (query.includes('openIssues:')) {
                stdout = JSON.stringify({
                  data: {
                    repository: {
                      openIssues: { totalCount: 2 },
                      closedIssues: { totalCount: omitStandaloneIssue ? 0 : 1 },
                    },
                  },
                })
              } else {
                const closed = argv.includes('states[]=CLOSED') && !argv.includes('states[]=OPEN')
                const nodes = [
                  { number: 1, title: 'Map', state: 'OPEN', url: 'https://github.com/owner/repo/issues/1', labels: { nodes: [{ name: 'wayfinder:map' }] } },
                  { number: 2, title: 'Ticket', state: 'OPEN', url: 'https://github.com/owner/repo/issues/2', labels: { nodes: [] }, parent: { number: 1 } },
                  { number: 3, title: 'Closed issue', state: 'CLOSED', url: 'https://github.com/owner/repo/issues/3', labels: { nodes: [] } },
                ].filter(row => !closed || row.state === 'CLOSED')
                  .filter(row => !omitStandaloneIssue || row.number !== 3)
                stdout = JSON.stringify({ data: { repository: { issues: { totalCount: nodes.length, nodes: argv.includes('after=1') ? [] : nodes, pageInfo: { hasNextPage: false, endCursor: null } } } } })
              }
            }
            if (argv[0] === 'gh' && argv[1] === 'pr' && argv[2] === 'list') {
              const jsonFields = argv[argv.indexOf('--json') + 1].split(',')
              assert.equal(jsonFields.includes('parent'), false)
              assert.equal(jsonFields.includes('blockedBy'), false)
              stdout = JSON.stringify([{
                number: 7,
                title: 'Read-only pull',
                state: 'CLOSED',
                body: 'PR body',
                url: 'https://github.com/owner/repo/pull/7',
                labels: [],
                assignees: [],
                mergedAt: '2026-11-30T00:00:00Z',
              }])
            }
            if (argv[0] === 'gh' && argv[1] === 'pr' && argv[2] === 'view') {
              prViewCount += 1
              stdout = JSON.stringify({
                number: 7,
                title: 'Read-only pull',
                state: 'CLOSED',
                body: 'PR body',
                url: 'https://github.com/owner/repo/pull/7',
                labels: [],
                assignees: [],
                comments: [],
                mergedAt: '2026-11-30T00:00:00Z',
              })
            }
            if (argv[0] === 'gh' && argv[1] === 'issue' && argv[2] === 'view') {
              issueViewCount += 1
              const issueNumber = Number(argv[3])
              stdout = JSON.stringify({
                number: issueNumber,
                title: issueNumber === 1 ? 'Map' : (issueNumber === 7 ? 'Read-only pull' : 'Ticket'),
                state: issueNumber === 7 ? 'MERGED' : (issueNumber === 3 ? 'CLOSED' : 'OPEN'),
                stateReason: '',
                body: issueNumber === 1 ? '## Destination\nShip' : (issueNumber === 3 ? 'Closed body' : 'Ticket body'),
                url: issueNumber === 7
                  ? 'https://github.com/owner/repo/pull/7'
                  : `https://github.com/owner/repo/issues/${issueNumber}`,
                labels: issueNumber === 1 ? [{ name: 'wayfinder:map', color: '5319e7' }] : [],
                assignees: [], comments: [],
                ...(issueNumber === 1
                  ? { subIssues: { nodes: [{ number: 2, title: 'Ticket', state: 'OPEN', url: 'https://github.com/owner/repo/issues/2' }] } }
                  : { blockedBy: { nodes: [] } }),
              })
            }
            const authFailure = simulateAuthFailure && argv[0] === 'gh' && argv[1] === 'auth'
            return {
              done: Promise.resolve({ exitCode: authFailure || (missingOrigin && argv.includes("remote.origin.url")) ? 1 : 0 }),
              terminate() {},
              collected: {
                stdout: { readFrom: () => ({ text: stdout }) },
                stderr: { readFrom: () => ({ text: authFailure ? 'You are not logged in. Run gh auth login' : '' }) },
              },
            }
          },
        }
      }
      if (name === 'timer') return { timeout: () => ({ cancel() {} }) }
      if (name === 'workspaceRegistry') return { list: () => [{ path: stateRoot }] }
      if (name === 'connection') return {
        fetch: {
          register(registration) {
            rpcRegistration = registration
            return () => { readRpcDisposed += 1 }
          },
        },
      }
      if (name === 'pluginManager') return {
        async listBundles() {
          return [{ name: 'mattskillsdeck-dsh', version: '0.1.0-local.1', enabled: true }]
        },
      }
      if (name === 'credentials') return {
        async describe() { return { configured: true } },
        readRecord() { throw new Error('must not read secret records') },
        resolve() { throw new Error('must not resolve secrets at startup') },
      }
      return undefined
    },
    skills: {
      registerProvider(factory) {
        providerFactory = factory
        return () => { invalidated += 1 }
      },
    },
    effect(factory) { effectDispose = factory(); return () => effectDispose?.() },
    provide(name, value) {
      assert.equal(name, 'mattskillsdeck')
      provided = value
      return () => { provided = undefined }
    },
    logger() { return { info() {}, warn() {}, debug() {} } },
  }
  const service = await host.default.apply(ctx, { supplementalSkillsDir: supplementalRoot })
  assert.equal(provided, service)
  assert.equal(rpcRegistration.path, '/api/dsws')
  const provider = providerFactory({ invalidate() {} })
  assert.equal((await provider.list({ cwd: stateRoot })).candidates.length, 31)
  const status = await service.status()
  assert.equal(status.data.status, 'ready')
  assert.equal(status.data.warning, '')
  assert.equal(status.skills.counts.available, 31)
  assert.equal(status.update.status, 'enabled')
  assert.deepEqual(await service.describeCredential({ kind: 'api-key' }), { available: true, configured: true })
  await assert.rejects(service.updateSettings({ apiToken: 'secret' }), /ctx.credentials/)
  await assert.rejects(service.updateSettings({ auth: 'secret' }), /ctx.credentials/)
  await assert.rejects(service.updateSettings({ cookie: 'session' }), /ctx.credentials/)
  await assert.rejects(service.updateSettings({ privateKey: 'secret' }), /ctx.credentials/)
  await assert.rejects(service.updateSettings({ harmless: 'value' }), /unsupported setting/)
  await assert.rejects(service.updateSettings({ layout: 42 }), /layout must be a string/)
  await assert.rejects(service.updateSettings({ backend: 'unknown' }), /unsupported tracker backend/)
  await service.updateSettings({ backend: 'markdown' })
  const unsupportedBackend = await rpc('snapshot', { cwd: stateRoot }, 'backend-1')
  assert.equal(unsupportedBackend.result.ok, false)
  assert.deepEqual(unsupportedBackend.result.error.details, {})
  assert.match(unsupportedBackend.result.error.message, /preview-only/)
  await service.updateSettings({ backend: 'github' })
  await assert.rejects(service.requestWrite('issue.comment', {
    projectRoot: stateRoot,
    repo: 'other/repo',
    issue: 1,
    body: 'must not run',
  }), /project origin/)
  async function rpc(method, payload, rpcId = 'rpc-1') {
    const response = await rpcRegistration.fetch(new Request('http://local/api/dsws', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'client-request',
        rpcId,
        method: 'dsws',
        payload: { method, payload },
      }),
    }))
    return response.json()
  }
  const snapshotResponse = await rpc('snapshot', { cwd: stateRoot }, 'snapshot-1')
  assert.equal(snapshotResponse.result.ok, true)
  assert.deepEqual(
    snapshotResponse.result.value.issues.map(issue => issue.number),
    [1, 2, 3, 7],
    'the shared Issue pool must include maps and map children',
  )
  assert.equal(snapshotResponse.result.value.maps.length, 1)
  assert.equal(snapshotResponse.result.value.pullRequests.length, 1)
  assert.equal(snapshotResponse.result.value.maps[0].tickets.length, 1)
  assert.equal(snapshotResponse.result.value.maps[0].tickets[0].state, 'OPEN')
  assert.equal(snapshotResponse.result.value.maps[0].stats.total, 1)
  assert.equal(snapshotResponse.result.value.deck.stats.frontier, 1)
  assert.equal(snapshotResponse.result.value.deck.stats.closed, 1)
  assert.deepEqual(snapshotResponse.result.value.deck.counts, { open: 2, closed: 1, total: 3 })
  const closedSnapshot = snapshotResponse.result.value.issues.find(issue => issue.number === 3)
  assert.equal(closedSnapshot.state, 'CLOSED')
  const pullSnapshot = snapshotResponse.result.value.issues.find(issue => issue.number === 7)
  assert.equal(pullSnapshot.isPullRequest, true)
  assert.equal(pullSnapshot.state, 'CLOSED')
  assert.equal(pullSnapshot.mergedAt, '2026-11-30T00:00:00Z')
  const ticketRows = snapshotResponse.result.value.issues.filter(issue => issue.isPullRequest !== true)
  assert.deepEqual(
    ticketRows.filter(issue => issue.state !== 'CLOSED').map(issue => issue.number),
    [1, 2],
    'the always-visible list must include open maps and map children',
  )
  assert.deepEqual(ticketRows.filter(issue => issue.state === 'CLOSED').map(issue => issue.number), [3])
  assert.equal(snapshotResponse.result.value.selection.backendId, 'github')
  // Windows may return an 8.3 alias for the same workspace directory.
  assert.equal(await realpath(snapshotResponse.result.value.workspaceRoot), await realpath(stateRoot))
  const fieldCounts = snapshotResponse.result.value.capabilities
  assert.equal(fieldCounts.present + fieldCounts.empty + fieldCounts.missing,
    snapshotResponse.result.value.issues.length * 9)
  assert.equal(issueViewCount, 1, 'map tickets already present in issue list must not be fetched again')
  const refreshResponse = await rpc('wf.refresh', { cwd: stateRoot }, 'refresh-1')
  assert.equal(refreshResponse.result.ok, true)
  assert.equal(refreshResponse.result.value.maps.length, 1)
  omitStandaloneIssue = true
  const mapOnlySnapshot = await rpc('snapshot', { cwd: stateRoot }, 'snapshot-map-only')
  const mapOnlyPage = await rpc('wf.issuesPage', { cwd: stateRoot }, 'issues-page-map-only')
  omitStandaloneIssue = false
  assert.deepEqual(
    mapOnlySnapshot.result.value.issues
      .filter(issue => issue.isPullRequest !== true)
      .map(issue => issue.number),
    [1, 2],
    'a repository containing only a map and its child must not produce an empty shared Issue pool',
  )
  assert.deepEqual(mapOnlyPage.result.value.items.map(issue => issue.number), [1, 2])
  assert.equal(mapOnlyPage.result.value.total, 2)
  const detectResponse = await rpc('wf.detect', { cwd: stateRoot, force: true }, 'detect-1')
  assert.equal(detectResponse.result.value.ok, true)
  assert.equal(detectResponse.result.value.selection.backendId, 'github')
  const chainResponse = await rpc('wf.chain', { cwd: stateRoot, lang: 'zh' }, 'chain-1')
  assert.equal(chainResponse.result.value.ok, true)
  assert.equal(chainResponse.result.value.backendId, 'github')
  const chainSteps = chainResponse.result.value.fullSnapshot.steps
  assert(chainSteps.length > 1, 'environment check must include real host probes')
  assert.equal(chainSteps.find(step => step.id === 'workspace').status, 'done')
  assert.equal(chainSteps.find(step => step.id === 'gh:remote').status, 'done')
  assert.equal(chainResponse.result.value.fullSnapshot.applicableCount, chainSteps.length)
  assert.equal(chainResponse.result.value.fullSnapshot.doneCount,
    chainSteps.filter(step => step.status === 'done').length)
  missingOrigin = true
  const unlinked = (await rpc('wf.chain', { cwd: stateRoot, lang: 'zh' }, 'chain-no-origin')).result.value.fullSnapshot
  assert.match(JSON.stringify(unlinked.steps.find(s => s.id === 'gh:remote')), /未找到远端 origin/)
  assert.match(JSON.stringify(unlinked.steps.find(s => s.id === 'gh:repoAccess')), /等待关联仓库/)
  missingOrigin = false
  simulateAuthFailure = true
  const unauthenticated = (await rpc('wf.chain', { cwd: stateRoot, lang: 'en' }, 'chain-auth-fail')).result.value.fullSnapshot
  assert.equal(unauthenticated.steps.find(step => step.id === 'gh:authed').status, 'fail')
  assert.equal(unauthenticated.steps.find(step => step.id === 'gh:repoAccess').status, 'pending')
  assert.notEqual(unauthenticated.chainState, 'allDone')
  simulateAuthFailure = false
  const unbound = (await rpc('wf.chain', { lang: 'en' }, 'chain-unbound')).result.value.fullSnapshot
  assert.equal(unbound.steps.find(step => step.id === 'workspace').status, 'fail')
  assert.notEqual(unbound.chainState, 'allDone')
  const selectionResponse = await rpc('wf.selection', { cwd: stateRoot }, 'selection-1')
  assert.equal(selectionResponse.result.value.selection.backendId, 'github')
  const mapTicketsResponse = await rpc('wf.mapTickets', { cwd: stateRoot, key: '1' }, 'map-tickets-1')
  assert.equal(mapTicketsResponse.result.value.ok, true)
  assert.equal(mapTicketsResponse.result.value.items.length, 1)
  const closedPageResponse = await rpc('wf.issuesPage', { cwd: stateRoot, state: 'closed' }, 'issues-page-closed-1')
  assert.equal(closedPageResponse.result.value.ok, true)
  assert.deepEqual(
    closedPageResponse.result.value.items.map(row => row.number),
    [3],
    'the closed Issue page must not return pull requests',
  )
  assert.equal(closedPageResponse.result.value.total, 1, 'the closed Issue page total must count Issues only')
  assert.deepEqual(closedPageResponse.result.value.items.filter(row => row.isPullRequest === true), [])
  const unfilteredPageResponse = await rpc('wf.issuesPage', { cwd: stateRoot }, 'issues-page-all-1')
  assert.equal(unfilteredPageResponse.result.value.ok, true)
  assert.deepEqual(
    unfilteredPageResponse.result.value.items.map(row => row.number),
    [1, 2, 3],
    'the unfiltered Issue page must not return pull requests',
  )
  assert.deepEqual(unfilteredPageResponse.result.value.items.filter(row => row.isPullRequest === true), [])
  assert.equal(unfilteredPageResponse.result.value.total, 3, 'the unfiltered Issue page total must count Issues only')
  const pagedPageResponse = await rpc('wf.issuesPage', { cwd: stateRoot, limit: 1 }, 'issues-page-limit-1')
  assert.deepEqual(pagedPageResponse.result.value.items.map(row => row.number), [1, 2, 3])
  assert.equal(pagedPageResponse.result.value.total, 3)
  assert.equal(pagedPageResponse.result.value.nextCursor, null)
  const afterCursorResponse = await rpc('wf.issuesPage', { cwd: stateRoot, limit: 1, cursor: '1' }, 'issues-page-cursor-1')
  assert.deepEqual(afterCursorResponse.result.value.items, [])
  assert.equal(afterCursorResponse.result.value.total, 3)
  assert.equal(afterCursorResponse.result.value.nextCursor, null)
  const detailResponse = await rpc('wf.issueDetail', { cwd: stateRoot, number: 1 }, 'detail-1')
  assert.equal(detailResponse.result.value.value.issue.title, 'Map')
  const closedDetailResponse = await rpc('wf.issueDetail', { cwd: stateRoot, number: 3 }, 'closed-detail-1')
  assert.equal(closedDetailResponse.result.value.value.issue.state, 'CLOSED')
  const pullResponse = await rpc('wf.issueDetail', { cwd: stateRoot, number: 7 }, 'pull-1')
  assert.equal(pullResponse.result.value.value.issue.isPullRequest, true)
  assert.equal(pullResponse.result.value.value.issue.mergedAt, '2026-11-30T00:00:00Z')
  assert.equal(prViewCount, 1)
  const promptResponse = await rpc('contextRequest', { id: 'tpl.research', values: { project: 'owner/repo', url: 'https://github.com/owner/repo/issues/1' } }, 'prompt-1')
  assert.match(promptResponse.result.value, /^\/research/m)
  const architecturePrompt = await rpc('contextRequest', { id: 'newArchitectureReview', values: { project: 'owner/repo' } }, 'prompt-architecture')
  assert.match(architecturePrompt.result.value, /^\/improve-codebase-architecture/m)
  assert.match(architecturePrompt.result.value, /不发布工单，不实施/)
  assert.match(architecturePrompt.result.value, /工厂/)
  assert.doesNotMatch(architecturePrompt.result.value, /\/implement-spec/)
  const gitReadResponse = await rpc('gitRead', { cwd: stateRoot, action: 'status' }, 'git-read-1')
  assert.match(gitReadResponse.result.value.text, /feature/)
  const skillsListResponse = await rpc('skillsList', {}, 'skills-list-1')
  assert.equal(skillsListResponse.result.value.candidates.length, 31)
  const skillsGetResponse = await rpc('skillsGet', { name: 'research' }, 'skills-get-1')
  assert.match(skillsGetResponse.result.value.content, /research/i)
  const writePreviewResponse = await rpc('writeRequest', {
    operation: 'issue.comment',
    input: { projectRoot: stateRoot, repo: 'owner/repo', issue: 1, body: 'reviewed comment' },
  }, 'write-preview-1')
  assert.equal(writePreviewResponse.result.ok, true)
  assert.equal(writePreviewResponse.result.value.plan.operation, 'issue.comment')
  const writeConfirmResponse = await rpc('writeConfirm', {
    plan: writePreviewResponse.result.value.plan,
    confirmationId: writePreviewResponse.result.value.confirmation.id,
  }, 'write-confirm-1')
  assert.equal(writeConfirmResponse.result.ok, true)
  const actionResponse = await rpc('issueAction', {
    cwd: stateRoot,
    issue: { title: 'Map', labels: [{ name: 'wayfinder:map' }] },
    url: 'https://github.com/owner/repo/issues/1',
    mode: 'review',
  }, 'action-1')
  const fullActionResponse = await rpc('issueAction', {
    cwd: stateRoot,
    issue: { title: 'Map', labels: [{ name: 'wayfinder:map' }] },
    url: 'https://github.com/owner/repo/issues/1',
    mode: 'full',
  }, 'action-full')
  for (const response of [actionResponse, fullActionResponse]) {
    assert.equal(response.result.value.kind, 'factory')
    assert.equal(response.result.value.skill, null)
    assert.equal(response.result.value.target.url, 'https://github.com/owner/repo/issues/1')
    assert.equal(response.result.value.text, response.result.value.goal)
  }
  const unknownResponse = await rpc('shellExec', { command: 'whoami' }, 'unknown-1')
  assert.equal(unknownResponse.result.ok, false)
  const callsBeforeServiceWrite = calls
  const prepared = await service.requestWrite('git.commit', { projectRoot: stateRoot, message: 'service commit' })
  await service.confirmWrite(prepared.plan, prepared.confirmation.id)
  assert.equal(calls, callsBeforeServiceWrite + 1)
  await effectDispose()
  assert.equal(readRpcDisposed, 1)
  await assert.rejects(service.data.audit({ operation: 'after-close' }), /closed/)

  const corruptRoot = path.join(stateRoot, 'corrupt')
  await mkdir(corruptRoot, { recursive: true })
  await writeFile(path.join(corruptRoot, 'state.json'), '{"schemaVersion":999}\n')
  const corrupt = await openFileDataStore({ root: corruptRoot })
  assert.equal(corrupt.status.status, 'blocked')
  await assert.rejects(corrupt.update(value => value), /recovery required/)
  assert.match(await readFile(path.join(corruptRoot, 'state.json'), 'utf8'), /999/)

  console.log('PASS DSH host skills, data, write authorization and recovery')
} finally {
  await rm(supplementalRoot, { recursive: true, force: true })
  await rm(stateRoot, { recursive: true, force: true })
}
