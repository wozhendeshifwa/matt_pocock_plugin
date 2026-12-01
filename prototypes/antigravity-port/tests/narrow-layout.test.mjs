import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { pathToFileURL } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createProjectContent } from '../../../shared/mattskillsdeck/project-content.mjs'

const run = promisify(execFile)
const chrome = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].find(candidate => candidate && existsSync(candidate))

test('Antigravity pane fits a long workspace path and shared PR content at narrow width', async t => {
  if (process.platform !== 'win32' || !chrome) return t.skip('Controlled Chromium layout check requires Chrome or Edge on Windows')
  const directory = await mkdtemp(path.join(os.tmpdir(), 'msd-narrow-pane-'))
  try {
    const source = await readFile(new URL('../ui/panel.html', import.meta.url), 'utf8')
    const ProjectContent = createProjectContent(React)
    const pr = renderToStaticMarkup(React.createElement(ProjectContent, {
      kind: 'pr', data: { pr: { number: 152, title: 'Antigravity v1 plugin integration',
        state: 'open', body: 'A very long item: ' + 'x'.repeat(160) } },
    }))
    const board = renderToStaticMarkup(React.createElement(ProjectContent, {
      kind: 'board', data: { issues: [{ number: 154, title: 'narrow-' + 'x'.repeat(100),
        state: 'open', labels: ['bug'] }] },
    }))
    const workspace = 'C:\\Users\\27263\\Desktop\\matt_pocock_\\.scratch\\antigravity-v1-native-acceptance'
    const script = `<style>html { width: 350px; }</style><script>
      document.querySelector('.state p').textContent = ${JSON.stringify('e5c1bbd2-7164-4c2d-b235-3ba5895d567e · ' + workspace)};
      document.querySelector('nav').hidden = false;
      document.querySelector('.content').innerHTML = ${JSON.stringify(pr + board)};
      const state = document.querySelector('.state');
      const path = state.querySelector('p');
      const result = {
        paneWidth: document.documentElement.getBoundingClientRect().width,
        mainWidth: document.querySelector('main').clientWidth,
        mainScrollWidth: document.querySelector('main').scrollWidth,
        stateWidth: state.clientWidth,
        stateScrollWidth: state.scrollWidth,
        contentWidth: document.querySelector('.content').clientWidth,
        contentScrollWidth: document.querySelector('.content').scrollWidth,
        pathHeight: path.getBoundingClientRect().height,
        lineHeight: parseFloat(getComputedStyle(path).lineHeight),
        pathWrap: getComputedStyle(path).overflowWrap,
        prTitle: document.querySelector('.msd-content-heading h2')?.textContent,
      };
      const probe = document.createElement('pre');
      probe.id = 'layout-result';
      probe.textContent = JSON.stringify(result);
      document.body.append(probe);
    </script>`
    const fixture = path.join(directory, 'panel.html')
    await writeFile(fixture, source.replace('<!-- APP_SCRIPT -->', script))
    const { stdout } = await run(chrome, [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      `--user-data-dir=${path.join(directory, 'chrome')}`, '--window-size=550,900',
      '--dump-dom', pathToFileURL(fixture).href,
    ], { timeout: 20_000, maxBuffer: 2_000_000 })
    const match = stdout.match(/<pre id="layout-result">([^<]+)<\/pre>/)
    assert.ok(match, 'Chromium should report computed layout from the actual panel CSS')
    const metrics = JSON.parse(match[1].replaceAll('&quot;', '"'))
    assert.equal(metrics.paneWidth, 350)
    assert.match(metrics.prTitle, /Antigravity v1 plugin integration/)
    assert.ok(metrics.pathHeight > metrics.lineHeight * 2, `Path did not wrap: ${JSON.stringify(metrics)}`)
    assert.ok(metrics.stateScrollWidth <= metrics.stateWidth, `Workspace path overflowed: ${JSON.stringify(metrics)}`)
    assert.ok(metrics.contentScrollWidth <= metrics.contentWidth, `Shared content overflowed: ${JSON.stringify(metrics)}`)
    assert.ok(metrics.mainScrollWidth <= metrics.mainWidth, `Pane overflowed: ${JSON.stringify(metrics)}`)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
