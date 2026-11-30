import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { ORCHESTRATION_PROFILES, TASK_SKILLS } from './scripts/orchestration.mjs'
import { ADDITIONAL_SKILLS } from '../upstream-port/managed-skill-catalog.mjs'

const source = path.dirname(fileURLToPath(import.meta.url))
const defaultRoot = path.resolve(source, '..', '..')
const packageFiles = [
  'plugin.json', 'mcp_config.json', 'hooks.json', 'README.md',
  'scripts/mcp-server.mjs', 'scripts/binding-store.mjs', 'scripts/identity-helper.mjs',
  'scripts/pretool-claim.mjs', 'scripts/project-read.mjs',
  'scripts/write-service.mjs',
  'scripts/orchestration.mjs', 'host-adaptation.md',
]
const sharedServiceScripts = new Set(['scripts/project-read.mjs', 'scripts/write-service.mjs'])

async function walk(directory, prefix = '') {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = []
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const relative = path.posix.join(prefix, entry.name)
    if (entry.isDirectory()) files.push(...await walk(path.join(directory, entry.name), relative))
    else if (entry.isFile()) files.push(relative)
    else throw new Error(`Unsupported skill entry: ${relative}`)
  }
  return files
}

async function skillFiles() {
  const files = []
  for (const [folder, names] of [['skills', TASK_SKILLS], ['orchestration', ORCHESTRATION_PROFILES]]) {
    const actual = (await readdir(path.join(source, folder), { withFileTypes: true }))
      .filter(entry => entry.isDirectory()).map(entry => entry.name).sort()
    if (JSON.stringify(actual) !== JSON.stringify([...names].sort())) throw new Error(`Unexpected ${folder} directories`)
    for (const name of names) {
      const contents = await walk(path.join(source, folder, name))
      if (!contents.includes('SKILL.md')) throw new Error(`Missing ${folder}/${name}/SKILL.md`)
      for (const relative of contents) files.push({ source: path.join(folder, name, relative), output: path.posix.join('skills', name, relative) })
    }
  }
  return files
}

function frontmatterDescription(content) {
  const match = /^---\n(?:.*\n)*?description: (.+)\n/m.exec(content)
  if (!match) throw new Error('Missing skill description')
  const value = match[1].trim()
  return value.startsWith('"') ? JSON.parse(value) : value
}

async function catalogDescriptions(names, folder, zhFallback = {}) {
  const result = {}
  for (const name of names) {
    const en = frontmatterDescription(await normalizedSource(path.join(folder, name, 'SKILL.md')))
    const chinesePath = path.join(source, folder, name, 'SKILL.zh.md')
    const chinese = await readFile(chinesePath, 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error
      return ''
    })
    const zh = chinese ? frontmatterDescription(chinese.replaceAll('\r\n', '\n')) : zhFallback[name]
    if (!zh) throw new Error(`Missing Chinese description: ${name}`)
    result[name] = { en, zh }
  }
  return result
}

async function normalizedSource(relative) {
  return (await readFile(path.join(source, relative), 'utf8')).replaceAll('\r\n', '\n')
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

export async function buildPlugin({ root = defaultRoot, output = path.join(root, 'antigravity-plugin') } = {}) {
  const existing = await readdir(output).catch(error => {
    if (error.code !== 'ENOENT') throw error
    return []
  })
  if (existing.length) throw new Error(`Output already exists: ${output}`)
  const vendor = path.join(root, 'vendor/mattskills-1.8.0-rc.7.integrity.json')
  const vendorSha256 = sha256(await readFile(vendor))
  const bundle = await build({
    entryPoints: [path.join(source, 'ui/app.mjs')],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    minify: true,
  })
  const shell = await normalizedSource('ui/panel.html')
  const script = bundle.outputFiles[0].text.replace(/<(\/script)/gi, '<\\$1')
  const html = shell.replace('<!-- APP_SCRIPT -->', () => `<script>${script}</script>`)
  if (html === shell) throw new Error('Missing app bundle marker')
  const files = { 'ui/panel.html': sha256(html) }
  const serviceBundles = {}
  for (const relative of sharedServiceScripts) {
    const result = await build({
      entryPoints: [path.join(source, relative)],
      bundle: true, write: false, format: 'esm', platform: 'node', target: 'node26',
      minify: true,
    })
    serviceBundles[relative] = result.outputFiles[0].text
  }
  for (const relative of packageFiles) {
    files[relative] = sha256(serviceBundles[relative] ?? await normalizedSource(relative))
  }
  const entries = await skillFiles()
  for (const entry of entries) files[entry.output] = sha256(await normalizedSource(entry.source))
  files.LICENSE = sha256(await normalizedSource('skills/LICENSE'))
  const extraZh = Object.fromEntries(ADDITIONAL_SKILLS.map(skill => [skill.name, skill.zh]))
  const profileZh = {
    'swarm-orchestrator': '在授权的实施票图中协调 Antigravity 原生 swarm、隔离作者、验证和串行本地集成。',
    'swarm-researcher': '为授权的实施 swarm 收集有界来源证据，不改产品文件。',
    'swarm-implementer': '在隔离工作副本实现一张独立票并提交结果。',
    'swarm-verifier': '独立验证作者的指定提交并报告可复现故障。',
    'swarm-standards-reviewer': '按仓库规范独立审查指定集成提交。',
    'swarm-spec-reviewer': '按规格和验收矩阵独立审查指定集成提交。',
    'swarm-integrator': '串行整合已验证的作者提交并保留证据。',
  }
  const catalog = {
    taskSkills: TASK_SKILLS,
    orchestrationProfiles: ORCHESTRATION_PROFILES,
    descriptions: {
      ...await catalogDescriptions(TASK_SKILLS, 'skills', extraZh),
      ...await catalogDescriptions(ORCHESTRATION_PROFILES, 'orchestration', profileZh),
    },
    sources: {
      baseline: 'vendor/mattskills-1.8.0-rc.7/bundled-skills',
      supplemental: ADDITIONAL_SKILLS.map(skill => skill.name),
    },
  }
  const catalogText = JSON.stringify(catalog, null, 2) + '\n'
  files['skill-catalog.json'] = sha256(catalogText)
  await mkdir(path.join(output, 'ui'), { recursive: true })
  await writeFile(path.join(output, 'ui/panel.html'), html)
  const sourceCommit = execFileSync('git', [
    'log', '-1', '--format=%H', '--', 'prototypes/antigravity-port', 'shared/mattskillsdeck',
  ], { cwd: root, encoding: 'utf8' }).trim()
  const info = {
    sourceCommit,
    vendorSha256,
    files,
    sha256: sha256(JSON.stringify({ vendorSha256, files })),
  }
  await mkdir(output, { recursive: true })
  for (const relative of packageFiles) {
    await mkdir(path.dirname(path.join(output, relative)), { recursive: true })
    await writeFile(path.join(output, relative), serviceBundles[relative] ?? await normalizedSource(relative))
  }
  for (const entry of entries) {
    await mkdir(path.dirname(path.join(output, entry.output)), { recursive: true })
    await writeFile(path.join(output, entry.output), await normalizedSource(entry.source))
  }
  await writeFile(path.join(output, 'LICENSE'), await normalizedSource('skills/LICENSE'))
  await writeFile(path.join(output, 'skill-catalog.json'), catalogText)
  await writeFile(path.join(output, 'build-info.json'), JSON.stringify(info, null, 2) + '\n')
  return { output, sha256: info.sha256 }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await buildPlugin()
  process.stdout.write(JSON.stringify(result) + '\n')
}
