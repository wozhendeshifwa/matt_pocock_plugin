import assert from 'node:assert/strict'
import {
  mkdir,
  mkdtemp,
  realpath,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildDshPackage, textHashVariants } from './build.mjs'
import {
  DSH_PACKAGE_NAME,
  DSH_PACKAGE_VERSION,
} from './package-identity.mjs'
import { verifyUi } from './verify-ui.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const first = await buildDshPackage({ root })
const second = await buildDshPackage({ root })

assert.equal(second.build.artifact.sha256, first.build.artifact.sha256, 'tarball SHA-256 must be deterministic')
assert.equal(second.build.sourceTreeSha256, first.build.sourceTreeSha256, 'source tree SHA-256 must be deterministic')
assert.equal(second.build.artifact.packedFiles.join('\n'), first.build.artifact.packedFiles.join('\n'))

const lineEndingRoot = await mkdtemp(path.join(os.tmpdir(), 'mattskillsdeck-line-endings-'))
try {
  const lfPath = path.join(lineEndingRoot, 'lf.txt')
  const crlfPath = path.join(lineEndingRoot, 'crlf.txt')
  await writeFile(lfPath, 'alpha\nbeta\n')
  await writeFile(crlfPath, 'alpha\r\nbeta\r\n')
  assert.deepEqual(await textHashVariants(lfPath), await textHashVariants(crlfPath))
} finally {
  await rm(lineEndingRoot, { recursive: true, force: true })
}

const builtRoot = path.dirname(first.manifestPath)
const packageRoot = path.join(builtRoot, 'package')
const manifest = JSON.parse(await readFile(path.join(packageRoot, 'package.json'), 'utf8'))
assert.equal(manifest.name, DSH_PACKAGE_NAME)
assert.equal(manifest.version, DSH_PACKAGE_VERSION)
assert.equal(manifest.main, 'host/index.mjs')
assert.equal(manifest.exports['./client'], './client/index.mjs')
assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
assert.equal(manifest.dsh.client.platform, 'web')
assert.match(manifest.engines.dsh, /0\.2\.2-rc\.5/)

const patch = await readFile(path.join(packageRoot, 'cordis.patch.yml'), 'utf8')
assert.match(patch, /id: mattskillsdeck-dsh/)
assert.match(patch, /name: 'mattskillsdeck-dsh'/)

const packedVendor = await readFile(
  path.join(packageRoot, 'vendor', 'mattskills-1.8.0-rc.7', 'package.json'),
  'utf8',
)
assert.equal(JSON.parse(packedVendor).version, '1.8.0-rc.7')

const packedFiles = new Set(second.build.artifact.packedFiles)
for (const required of [
  'package.json',
  'package-identity.mjs',
  'cordis.patch.yml',
  'host/index.mjs',
  'client/index.mjs',
  'prototypes/upstream-port/bootstrap-client.mjs',
  'shared/mattskillsdeck/index.mjs',
  'shared/mattskillsdeck/factory.mjs',
  'shared/mattskillsdeck/context-requests.mjs',
  'shared/mattskillsdeck/issue-actions.mjs',
  'shared/mattskillsdeck/map-execution-prompt.mjs',
  'shared/mattskillsdeck/v4/host.mjs',
  'shared/mattskillsdeck/v4/cli.mjs',
  'shared/mattskillsdeck/v4/draft-data.mjs',
  'shared/mattskillsdeck/v4/draft-version.mjs',
  'shared/mattskillsdeck/v4/observation.mjs',
  'vendor/mattskills-1.8.0-rc.7/package.json',
  'vendor/mattskills-1.8.0-rc.7/lib/tracker/backends/github/counts.js',
  'vendor/mattskills-1.8.0-rc.7/lib/tracker/backends/github/queries.js',
]) {
  assert(packedFiles.has(required), `packed artifact is missing ${required}`)
}
assert(!second.build.artifact.packedFiles.some((file) => file.endsWith('.test.mjs')), 'tests must not be packed')
assert(![...packedFiles].some(file => file.startsWith('shared/mattskillsdeck/v4/verify-')), 'do not ship verification fixtures')
const { factoryBuildId } = await import('../upstream-port/build-factory.mjs')
const { expectedHosts } = await import(pathToFileURL(path.join(packageRoot, 'shared/mattskillsdeck/v4/native-check.mjs')))
const installed = await expectedHosts()
const expected = await factoryBuildId()
for (const host of ['codex', 'dsh']) assert.equal(installed[host]?.build, expected)
const factory = await import(pathToFileURL(path.join(packageRoot, 'shared/mattskillsdeck/v4/host.mjs')))
const project = await mkdtemp(path.join(await realpath(os.tmpdir()), 'mattskillsdeck-installed-'))
try {
  const state = await factory.factoryOperation(project, false)
  assert.equal(state.cliPath, path.join(packageRoot, 'shared/mattskillsdeck/v4/cli.mjs'))
} finally {
  await rm(project, { recursive: true, force: true })
}

const host = await import(`${pathToFileURL(path.join(packageRoot, 'host', 'index.mjs')).href}?first`)
const shared = await import(`${pathToFileURL(path.join(packageRoot, 'shared', 'mattskillsdeck', 'index.mjs')).href}?first`)

let logged = 0
host.default.apply({ logger: () => ({ debug: () => { logged += 1 } }) })
assert.equal(host.default.name, DSH_PACKAGE_NAME)
assert.deepEqual(host.packageIdentity, { name: DSH_PACKAGE_NAME, version: DSH_PACKAGE_VERSION })
assert.equal(logged, 1)
const ui = await verifyUi(path.join(packageRoot, 'client', 'index.mjs'))
assert(ui.slots >= 5)

const deck = shared.deriveDeck({
  maps: [{
    key: '1',
    state: 'open',
    tickets: [{ key: '2', state: 'open', assignees: [], blockedBy: [] }],
  }],
})
assert.equal(deck.stats.frontier, 1)
assert.match(shared.mapExecutionRequest('https://example.test/issues/1'), /^\$wayfinder/)

const failingRoot = await mkdtemp(path.join(os.tmpdir(), 'mattskillsdeck-dsh-failure-'))
try {
  const staleOutput = path.join(failingRoot, '.scratch', 'dsh-port')
  await mkdir(staleOutput, { recursive: true })
  await writeFile(path.join(staleOutput, 'stale.tgz'), 'not installable')
  await assert.rejects(buildDshPackage({ root: failingRoot }))
  await assert.rejects(stat(staleOutput), { code: 'ENOENT' })
} finally {
  await rm(failingRoot, { recursive: true, force: true })
}

console.log(`PASS DSH package: ${second.build.artifact.sha256} (${second.build.artifact.size} bytes)`)
