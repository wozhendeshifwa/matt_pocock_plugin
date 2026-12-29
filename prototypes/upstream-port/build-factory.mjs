import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import { vertexFor, fragmentForTeam } from '../../shared/mattskillsdeck/v4/aurora-shaders.mjs'

const root = new URL('../../shared/mattskillsdeck/v4/', import.meta.url)

// Both clients receive this exact browser module. The build identifier also
// covers the local reporter, which remains a standalone, installed Node CLI.
export async function factoryBuildId() {
  const files = (await readdir(root)).filter(name =>
    name.endsWith('.mjs') && !/\.(test|spec|fixture)\.mjs$/.test(name) && !name.startsWith('verify-'))
  const digest = createHash('sha256')
  // Source checkout, combined installation, and standalone DSH package
  // expose the same host sources under different paths.
  const host = ['prototypes/dsh-port/host/', 'dsh/host/', 'host/']
    .map(dir => new URL('../../../' + dir, root))
    .find(dir => existsSync(new URL('desktop-resume.mjs', dir)))
  if (!host) throw new Error('Missing DSH restart implementation')
  for (const name of ['index.mjs', 'desktop-resume.mjs']) {
    const source = await readFile(new URL(name, host), 'utf8')
    digest.update('dsh/host/' + name + '\0' + source.replace(/\r\n/g, '\n') + '\0')
  }
  for (const file of [
    ...files, '../factory.mjs', '../context-pressure.mjs', '../map-execution-prompt.mjs', '../panel-shell.mjs',
    // These shared inputs identify which history and comment handlers are on screen.
    '../../../prototypes/upstream-port/compact-board.mjs',
    '../../../prototypes/upstream-port/aurora-board.mjs', '../issue-page-queries.mjs', '../../../prototypes/upstream-port/spec-list-client.mjs',
    '../../../prototypes/upstream-port/comment-pagination-client.mjs',
    '../../../prototypes/upstream-port/requirement-choice-client.mjs',
    // A transport change can invalidate an otherwise identical cached panel.
    '../../../prototypes/upstream-port/sidebar-server.mjs',
    '../../../prototypes/upstream-port/sidebar-bridge.js',
    '../../../prototypes/upstream-port/theme.css', '../../../prototypes/upstream-port/bootstrap-client.mjs',
  ].sort()) {
    const source = await readFile(new URL(file, root), 'utf8')
    digest.update(file + '\0' + source.replace(/\r\n/g, '\n') + '\0')
  }
  return digest.digest('hex').slice(0, 12)
}

// Keep source and installation checks usable before npm installs esbuild.
export async function buildFactoryPanel(id) {
  const { build } = await import('esbuild')
  const result = await build({
    // esbuild uses this directory to label modules in the generated bundle.
    absWorkingDir: fileURLToPath(root),
    entryPoints: [fileURLToPath(new URL('panel.mjs', root))],
    bundle: true, write: false, format: 'iife', platform: 'browser',
    globalName: 'MattSkillsFactoryV4', define: {
      MSD_FACTORY_BUILD_ID: JSON.stringify(id ?? await factoryBuildId()),
      MSD_AURORA_VERTEX: JSON.stringify(vertexFor((await readFile(new URL('aurora-geometry.mjs', root), 'utf8')).replace(/\r/g, ''))),
      MSD_AURORA_FRAGMENT: JSON.stringify(fragmentForTeam),
    },
  })
  return result.outputFiles[0].text
}
