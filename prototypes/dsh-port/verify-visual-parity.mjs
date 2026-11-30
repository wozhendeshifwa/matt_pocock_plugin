import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

const [
  builtClient,
  codexRuntime,
  dshBuilder,
  sharedPanel,
  themeCss,
  readRpc,
  adr,
] = await Promise.all([
  readFile(path.join(root, '.scratch', 'dsh-port', 'package', 'client', 'index.mjs'), 'utf8'),
  readFile(path.join(root, 'prototypes', 'upstream-port', 'browser-runtime.mjs'), 'utf8'),
  readFile(path.join(root, 'prototypes', 'dsh-port', 'build.mjs'), 'utf8'),
  readFile(path.join(root, 'shared', 'mattskillsdeck', 'panel-shell.mjs'), 'utf8'),
  readFile(path.join(root, 'prototypes', 'upstream-port', 'theme.css'), 'utf8'),
  readFile(path.join(root, 'prototypes', 'dsh-port', 'host', 'read-rpc.mjs'), 'utf8'),
  readFile(path.join(root, 'docs', 'adr', '0003-shared-core-host-adapters.md'), 'utf8'),
])

assert.match(codexRuntime, /from '\.\.\/\.\.\/shared\/mattskillsdeck\/panel-shell\.mjs'/)
assert.match(codexRuntime, /createPanelShell\(React\)/)
assert.match(codexRuntime, /installPanelShellStyle\(document\)/)
assert.match(dshBuilder, /buildAdaptedClient/)
assert.match(dshBuilder, /theme\.css/)
assert.match(sharedPanel, /createPanelShell/)
assert.match(sharedPanel, /mattskills-tabpanel/)

const pluginThemeStart = themeCss.indexOf('/* First-load placeholder only:')
assert(pluginThemeStart >= 0, 'plugin-only theme boundary must exist')
assert(
  builtClient.includes(JSON.stringify(themeCss.slice(pluginThemeStart))),
  'DSH bundle must carry the exact Codex plugin theme overrides',
)
assert.match(builtClient, /className: 'mattskills-shell'/)
assert.match(builtClient, /function DirectIssueActions/)
assert.match(builtClient, /nativeDraftRequest: true/)
assert.match(builtClient, /reliableDraft: true/)
assert.match(builtClient, /const SharedProjectBody = createProjectBody\(React\)/)
assert.match(builtClient, /const SharedProjectIdentity = createProjectIdentity\(React\)/)
assert.match(builtClient, /h\(SharedProjectBody, \{/)
assert.match(builtClient, /const Details = createProjectDetailContent\(React\)/)
assert.match(builtClient, /kind: 'map-detail'/)
assert.match(builtClient, /kind: 'issue-detail'/)
assert.match(builtClient, /kind: 'issue-comments'/)
assert.match(builtClient, /kind: 'issue-relations'/)
assert.doesNotMatch(builtClient.slice(builtClient.indexOf('const MapDetail ='), builtClient.indexOf('const renderIssueDetailComments =')), /const node = function \(t\)/)
const mapDetail = builtClient.slice(builtClient.indexOf('const MapDetail ='), builtClient.indexOf('const renderIssueDetailComments ='))
assert.match(mapDetail, /onTicketOpen: onNodeClick/)
assert.match(mapDetail, /renderTicketActions: mapTicketActions/)
assert.match(mapDetail, /renderMapActions:/)
assert.match(builtClient, /const \{ ProjectRow: SharedProjectRow, ProjectRowHeader: SharedProjectRowHeader, ProjectRowFooter: SharedProjectRowFooter \} = createProjectRow\(React\)/)
assert.match(builtClient, /const SharedProjectContent = createProjectContent\(React\)/)
assert.match(builtClient, /h\(SharedProjectContent, \{/)
const listRow = builtClient.slice(builtClient.indexOf('const listIssueRow = function'), builtClient.indexOf('} /**', builtClient.indexOf('const listIssueRow = function')))
assert.match(listRow, /kind: 'list-row'/)
assert.match(listRow, /return h\(SharedProjectContent, \{/)
assert.doesNotMatch(listRow, /return h\(Tip,.*h\(SharedProjectRow, \{/s)
assert.match(builtClient, /className: 'msd-git-identity'/)

assert.match(readRpc, /repositoryRef/)
assert.match(readRpc, /childrenRead/)
assert.match(readRpc, /pullRequests: true/)
assert.match(adr, /共享 UI 视图/)
assert.match(adr, /视觉一致/)

console.log('PASS visual parity: shared content slots, shell, plugin theme, vendor actions and data shape')
