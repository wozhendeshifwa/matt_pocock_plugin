import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

// Both clients receive this exact browser module. The build identifier also
// covers the local reporter, which remains a standalone, installed Node CLI.
export async function buildFactoryPanel() {
  const root = new URL('../../shared/mattskillsdeck/v4/', import.meta.url)
  const files = (await readdir(root)).filter(name =>
    name.endsWith('.mjs') && !name.endsWith('.test.mjs') && !name.startsWith('verify-'))
  const digest = createHash('sha256')
  for (const file of [
    ...files, '../factory.mjs', '../map-execution-prompt.mjs', '../panel-shell.mjs',
    '../../../prototypes/upstream-port/theme.css',
  ].sort()) {
    const source = await readFile(new URL(file, root), 'utf8')
    digest.update(file + '\0' + source.replace(/\r\n/g, '\n') + '\0')
  }
  const result = await build({
    // esbuild uses this directory to label modules in the generated bundle.
    absWorkingDir: fileURLToPath(root),
    entryPoints: [fileURLToPath(new URL('panel.mjs', root))],
    bundle: true, write: false, format: 'iife', platform: 'browser',
    globalName: 'MattSkillsFactoryV4', define: { MSD_FACTORY_BUILD_ID: JSON.stringify(digest.digest('hex').slice(0, 12)) },
  })
  return result.outputFiles[0].text
}
