import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFile,
  cp,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DSH_PACKAGE_NAME,
  DSH_PACKAGE_VERSION,
} from './package-identity.mjs'
import { buildAdaptedClient } from '../upstream-port/build-adapted-client.mjs'
import { buildFactoryPanel } from '../upstream-port/build-factory.mjs'
import { VENDOR_SKILL_NAMES, SUPPLEMENTAL_SKILL_NAMES } from './host/skill-catalog.mjs'
import { dshSkillText } from './host/skill-invocation.mjs'

export const VENDOR_VERSION = '1.8.0-rc.7'
const PACKAGE_ID_TOKEN = '__MATTSKILLSDECK_PACKAGE_ID__'
const UPSTREAM_CLIENT_TOKEN = '/*__ADAPTED_UPSTREAM_CLIENT__*/'
const PANEL_SHELL_TOKEN = '/*__SHARED_PANEL_SHELL__*/'
const THEME_CSS_TOKEN = '/*__SHARED_THEME_CSS__*/'
const DSH_SKILL_TOKEN = '/*__DSH_SKILL_INVOCATION__*/'

const sourceDirectory = path.dirname(fileURLToPath(import.meta.url))
const defaultRoot = path.resolve(sourceDirectory, '..', '..')
// These tracked compatibility changes landed after the vendor integrity file
// was frozen. They are pinned here so silent vendor drift fails the build.
const VENDOR_OVERRIDES = new Map([
  ['lib/client.js', '39371696989061e826a4efd45adf8a61aed25849eae5a44c7bc4ae61546fcac3'],
  ['lib/tracker/backends/github/issues.js', '63ada9b424403857a5b3884bd4c6b1818474ee61e820cd961abcf1ad1e3fc31c'],
  ['lib/tracker/snapshot.js', 'b253b3ce07479e1b6f8429c20278a826895681e0b39c3594212aaa060a34e1d4'],
  ['shared/tracker/deck-derive.js', '35fca190d1859ee88db224b8942d6ebf4ce801ac2da0a28e3461121201193441'],
])
const VENDOR_SUPPLEMENTAL = [
  {
    path: 'lib/tracker/backends/github/spec-children.js',
    sha256: '4f6f655dd52dab634672cf5ac073e2844b2a7027438c8675ad771dc0f1dcbfcb',
  },
]

function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

function toPosix(value) {
  return value.split(path.sep).join('/')
}

async function filesUnder(directory, relative = '') {
  const entries = await readdir(path.join(directory, relative), { withFileTypes: true })
  const files = []
  for (const entry of entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
    const next = path.join(relative, entry.name)
    if (entry.isDirectory()) files.push(...await filesUnder(directory, next))
    else if (entry.isFile()) files.push(toPosix(next))
    else throw new Error(`Unsupported vendor entry: ${next}`)
  }
  return files
}

async function hashFile(file) {
  return sha256(await readFile(file))
}

export async function textHashVariants(file) {
  const text = (await readFile(file, 'utf8')).replace(/\r\n/g, '\n')
  return {
    lf: sha256(text),
    crlf: sha256(text.replace(/\n/g, '\r\n')),
  }
}

function assertSafeOutput(root, output) {
  const scratch = path.resolve(root, '.scratch')
  const relative = path.relative(scratch, path.resolve(output))
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`DSH output must stay under ${scratch}`)
  }
}

async function verifyVendor(root) {
  const vendorDirectory = path.join(root, 'vendor', `mattskills-${VENDOR_VERSION}`)
  const integrityPath = path.join(root, 'vendor', `mattskills-${VENDOR_VERSION}.integrity.json`)
  const integrity = JSON.parse(await readFile(integrityPath, 'utf8'))
  if (integrity.version !== VENDOR_VERSION) {
    throw new Error(`Unexpected vendor version: ${integrity.version}`)
  }
  if (!Array.isArray(integrity.files) || integrity.files.length === 0) {
    throw new Error('Vendor integrity file list is empty')
  }

  const expected = [...integrity.files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  const actual = await filesUnder(vendorDirectory)
  const expectedPaths = expected.map((entry) => entry.path)
  const supplementalPaths = VENDOR_SUPPLEMENTAL.map((entry) => entry.path).sort()
  const expectedAll = [...expectedPaths, ...supplementalPaths].sort()
  const actualSet = new Set(actual)
  if (actual.length !== expectedAll.length || expectedAll.some((file) => !actualSet.has(file))) {
    throw new Error('Vendor file set does not match its integrity manifest')
  }

  const verified = []
  for (const entry of expected) {
    const file = path.join(vendorDirectory, entry.path)
    const rawHash = await hashFile(file)
    const canonical = await textHashVariants(file)
    // The frozen manifest was captured across mixed line-ending states, so a
    // matching raw byte hash proves the pinned checkout, while an LF or CRLF
    // normalized hash proves the same pinned text under another checkout.
    const pinnedHash = VENDOR_OVERRIDES.get(entry.path) || entry.sha256
    if (pinnedHash !== rawHash && pinnedHash !== canonical.lf && pinnedHash !== canonical.crlf) {
      throw new Error(`Vendor integrity mismatch: ${entry.path}`)
    }
    verified.push({ path: entry.path, sha256: canonical.lf })
  }
  for (const entry of VENDOR_SUPPLEMENTAL) {
    const canonical = await textHashVariants(path.join(vendorDirectory, entry.path))
    if (canonical.lf !== entry.sha256 && canonical.crlf !== entry.sha256) {
      throw new Error(`Vendor supplemental integrity mismatch: ${entry.path}`)
    }
    verified.push({ path: entry.path, sha256: canonical.lf })
  }
  verified.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  const digest = sha256(verified.map((entry) => `${entry.path}\0${entry.sha256}\n`).join(''))
  return {
    version: VENDOR_VERSION,
    fileCount: verified.length,
    integrityFileCount: integrity.files.length,
    overriddenFiles: [...VENDOR_OVERRIDES.keys()].sort(),
    supplementalFiles: VENDOR_SUPPLEMENTAL.map((entry) => entry.path),
    integritySha256: (await textHashVariants(integrityPath)).lf,
    treeSha256: digest,
  }
}

async function copyPackageSource(root, staging) {
  const packageSource = path.join(root, 'prototypes', 'dsh-port')
  const inputs = ['build-factory.mjs', 'theme.css', 'compact-board.mjs', 'aurora-board.mjs', 'spec-list-client.mjs', 'comment-pagination-client.mjs', 'bootstrap-client.mjs',
    'requirement-choice-client.mjs', 'sidebar-server.mjs', 'sidebar-bridge.js']
  const upstream = path.join('prototypes', 'upstream-port')
  await mkdir(path.join(staging, upstream), { recursive: true })
  for (const name of inputs) await copyFile(path.join(root, upstream, name), path.join(staging, upstream, name))
  const sharedSource = path.join(root, 'shared', 'mattskillsdeck')
  const vendorSource = path.join(root, 'vendor', `mattskills-${VENDOR_VERSION}`)

  await copyFile(path.join(packageSource, 'package.json'), path.join(staging, 'package.json'))
  await copyFile(path.join(packageSource, 'package-identity.mjs'), path.join(staging, 'package-identity.mjs'))
  await copyFile(path.join(packageSource, 'cordis.patch.yml'), path.join(staging, 'cordis.patch.yml'))
  await copyFile(path.join(packageSource, 'README.md'), path.join(staging, 'README.md'))
  await copyFile(path.join(vendorSource, 'LICENSE'), path.join(staging, 'LICENSE'))

  await cp(path.join(packageSource, 'host'), path.join(staging, 'host'), { recursive: true })
  await cp(path.join(packageSource, 'client'), path.join(staging, 'client'), { recursive: true })
  await cp(sharedSource, path.join(staging, 'shared', 'mattskillsdeck'), {
    recursive: true,
    filter: (source) => !source.endsWith('.test.mjs') && !source.endsWith('.spec.mjs') && !source.endsWith('.fixture.mjs') && !path.basename(source).startsWith('verify-'),
  })
  await cp(vendorSource, path.join(staging, 'vendor', `mattskills-${VENDOR_VERSION}`), { recursive: true })
}

async function normalizeStagedText(staging) {
  for (const file of await filesUnder(staging)) {
    const target = path.join(staging, file)
    const text = await readFile(target, 'utf8')
    const normalized = text.replace(/\r\n/g, '\n')
    if (normalized !== text) await writeFile(target, normalized)
  }
}

export async function renderDshClient(root = defaultRoot) {
  const file = path.join(root, 'prototypes', 'dsh-port', 'client', 'index.mjs')
  let source = await readFile(file, 'utf8')
  if (source.split(PACKAGE_ID_TOKEN).length !== 3) {
    throw new Error('DSH client must contain exactly two package identity tokens')
  }
  if (source.split(UPSTREAM_CLIENT_TOKEN).length !== 2) {
    throw new Error('DSH client must contain exactly one adapted-upstream token')
  }
  if (source.split(PANEL_SHELL_TOKEN).length !== 2) {
    throw new Error('DSH client must contain exactly one shared-panel-shell token')
  }
  if (source.split(THEME_CSS_TOKEN).length !== 2) {
    throw new Error('DSH client must contain exactly one shared-theme token')
  }
  if (source.split(DSH_SKILL_TOKEN).length !== 2) {
    throw new Error('DSH client must contain exactly one skill invocation token')
  }
  const { adapted } = await buildAdaptedClient()
  const panelSource = (await readFile(
    path.join(root, 'shared', 'mattskillsdeck', 'panel-shell.mjs'),
    'utf8',
  )).replace(/^export\s+/gm, '')
  const fullThemeCss = await readFile(
    path.join(root, 'prototypes', 'upstream-port', 'theme.css'),
    'utf8',
  )
  const pluginThemeStart = fullThemeCss.indexOf('/* First-load placeholder only:')
  if (pluginThemeStart < 0) throw new Error('Shared plugin theme marker is missing')
  const pluginThemeCss = `const SHARED_THEME_CSS = ${JSON.stringify(fullThemeCss.slice(pluginThemeStart).replace(/\r\n/g, '\n'))};`
  source = source
    .replace(UPSTREAM_CLIENT_TOKEN, () => adapted)
    .replace(PANEL_SHELL_TOKEN, () => panelSource)
    .replace(THEME_CSS_TOKEN, () => pluginThemeCss)
    .replace(DSH_SKILL_TOKEN, () => `const DSH_SKILL_NAMES = ${JSON.stringify([...new Set([...VENDOR_SKILL_NAMES, ...SUPPLEMENTAL_SKILL_NAMES])])};\n${dshSkillText.toString()}`)
    .replaceAll(PACKAGE_ID_TOKEN, JSON.stringify(DSH_PACKAGE_NAME))
  // DSH loads successive versions as classic scripts in the same page.
  return ';(() => {\n' + await buildFactoryPanel() + '\n;\n' + source.replace(/\r\n/g, '\n') + '\n})();\n'
}

async function packageFiles(staging) {
  const files = await filesUnder(staging)
  const hashes = []
  for (const file of files) hashes.push({ path: file, sha256: await hashFile(path.join(staging, file)) })
  return hashes
}

async function pack(staging, outputDirectory) {
  const artifact = path.join(outputDirectory, `${DSH_PACKAGE_NAME}-${DSH_PACKAGE_VERSION}.tgz`)
  await rm(artifact, { force: true })
  const npmArguments = [
    'pack',
    '--json',
    '--ignore-scripts',
    '--pack-destination',
    outputDirectory,
  ]
  const adjacentNpmCli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
  let command = adjacentNpmCli
  let commandArguments = npmArguments
  let shell = false
  try {
    await stat(adjacentNpmCli)
    command = process.execPath
    commandArguments = [adjacentNpmCli, ...npmArguments]
  } catch {
    command = 'npm'
    shell = process.platform === 'win32'
  }
  const result = spawnSync(command, commandArguments, {
    cwd: staging,
    encoding: 'utf8',
    shell,
    windowsHide: true,
    timeout: 120000,
    maxBuffer: 4 * 1024 * 1024,
  })
  if (result.error || result.status !== 0) {
    throw new Error(`npm pack failed: ${result.error?.message || result.stderr || result.stdout}`)
  }
  let packed
  try {
    packed = JSON.parse(result.stdout)[0]
  } catch {
    throw new Error(`npm pack returned invalid JSON: ${result.stdout}`)
  }
  if (!packed?.filename) throw new Error('npm pack did not report an artifact')
  const packedPath = path.isAbsolute(packed.filename) ? packed.filename : path.join(outputDirectory, packed.filename)
  if (path.resolve(packedPath) !== path.resolve(artifact)) {
    throw new Error(`Unexpected npm artifact name: ${packed.filename}`)
  }
  const artifactStat = await stat(artifact)
  return {
    path: artifact,
    filename: path.basename(artifact),
    size: artifactStat.size,
    sha256: await hashFile(artifact),
    npmIntegrity: packed.integrity,
    shasum: packed.shasum,
    packedFiles: packed.files?.map((entry) => entry.path).sort() || [],
  }
}

export async function buildDshPackage({ root = defaultRoot, clean = true } = {}) {
  root = path.resolve(root)
  const outputDirectory = path.resolve(root, '.scratch', 'dsh-port')
  const staging = path.join(outputDirectory, 'package')
  const manifestPath = path.join(outputDirectory, 'build.json')
  assertSafeOutput(root, outputDirectory)

  if (clean) await rm(outputDirectory, { recursive: true, force: true })
  try {
    const vendor = await verifyVendor(root)
    await mkdir(staging, { recursive: true })
    await copyPackageSource(root, staging)
    await writeFile(path.join(staging, 'client', 'index.mjs'), await renderDshClient(root))
    await normalizeStagedText(staging)

    const manifest = JSON.parse(await readFile(path.join(staging, 'package.json'), 'utf8'))
    if (manifest.name !== DSH_PACKAGE_NAME || manifest.version !== DSH_PACKAGE_VERSION) {
      throw new Error(`Unexpected DSH package identity: ${manifest.name}@${manifest.version}`)
    }
    if (manifest.dsh?.client?.platform !== 'web' || !manifest.dsh?.bundle?.patch) {
      throw new Error('DSH package declaration is incomplete')
    }

    const files = await packageFiles(staging)
    const artifact = await pack(staging, outputDirectory)
    const build = {
      schemaVersion: 1,
      package: { name: DSH_PACKAGE_NAME, version: DSH_PACKAGE_VERSION },
      vendor,
      sourceTreeSha256: sha256(files.map((entry) => `${entry.path}\0${entry.sha256}\n`).join('')),
      files,
      artifact: {
        filename: artifact.filename,
        size: artifact.size,
        sha256: artifact.sha256,
        npmIntegrity: artifact.npmIntegrity,
        shasum: artifact.shasum,
        packedFiles: artifact.packedFiles,
      },
    }
    await writeFile(manifestPath, JSON.stringify(build, null, 2) + '\n')
    return { outputDirectory, staging, manifestPath, artifactPath: artifact.path, build }
  } catch (error) {
    if (clean) await rm(outputDirectory, { recursive: true, force: true })
    throw error
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await buildDshPackage()
  console.log(JSON.stringify({
    package: result.build.package,
    vendor: result.build.vendor,
    artifact: {
      filename: result.build.artifact.filename,
      size: result.build.artifact.size,
      sha256: result.build.artifact.sha256,
      npmIntegrity: result.build.artifact.npmIntegrity,
      shasum: result.build.artifact.shasum,
    },
    manifest: path.relative(defaultRoot, result.manifestPath),
  }, null, 2))
}
