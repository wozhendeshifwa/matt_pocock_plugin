import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const source = path.dirname(fileURLToPath(import.meta.url))
const defaultRoot = path.resolve(source, '..', '..')
const packageFiles = [
  'plugin.json', 'mcp_config.json', 'hooks.json', 'README.md',
  'scripts/mcp-server.mjs', 'scripts/binding-store.mjs', 'scripts/identity-helper.mjs',
  'scripts/pretool-claim.mjs', 'scripts/project-read.mjs',
]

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
  const html = shell.replace('<!-- APP_SCRIPT -->', `<script>${bundle.outputFiles[0].text.replaceAll('</script', '<\\/script')}</script>`)
  if (html === shell) throw new Error('Missing app bundle marker')
  const files = { 'ui/panel.html': sha256(html) }
  for (const relative of packageFiles) {
    files[relative] = sha256(await normalizedSource(relative))
  }
  await mkdir(path.join(output, 'ui'), { recursive: true })
  await writeFile(path.join(output, 'ui/panel.html'), html)
  const sourceCommit = execFileSync('git', [
    'log', '-1', '--format=%H', '--', 'prototypes/antigravity-port',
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
    await writeFile(path.join(output, relative), await normalizedSource(relative))
  }
  await writeFile(path.join(output, 'build-info.json'), JSON.stringify(info, null, 2) + '\n')
  return { output, sha256: info.sha256 }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await buildPlugin()
  process.stdout.write(JSON.stringify(result) + '\n')
}
