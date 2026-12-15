// Optional offline acceptance: put playwright on NODE_PATH, Chrome and ffmpeg on the machine.
// Run node shared/mattskillsdeck/v4/verify-media-browser.mjs from the workspace root.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(new URL('../../../prototypes/upstream-port/package.json', import.meta.url))
const { chromium } = require('playwright')
const { buildSync } = require('esbuild')
const script = buildSync({
  bundle: true, write: false, platform: 'browser', define: { 'process.env.NODE_ENV': '"production"' },
  stdin: {
    resolveDir: fileURLToPath(new URL('../../../prototypes/upstream-port/', import.meta.url)),
    contents: `
      import * as React from 'react'
      import { createRoot } from 'react-dom/client'
      import { createMediaView } from '../../shared/mattskillsdeck/v4/media-view.mjs'
      const root = createRoot(document.querySelector('main'))
      const Media = createMediaView(React)
      const run = { map: '170', records: [] }
      const snapshot = { projectId: 'local', head: 'base', runs: [run] }
      window.drafts = []
      window.render = (active = true) => root.render(React.createElement(Media, {
        host: location.pathname.slice(1), language: 'zh', run, snapshot, active, canPrefill: window.allowPrefill !== false,
        prefill: async text => {
          window.drafts.push(text)
          return { status: location.pathname === '/codex' ? 'requested' : 'filled' }
        },
        write: async action => {
          run.records = [...run.records, { ...action, head: snapshot.head, requestId: 'clip-' + run.records.length }]
          render()
          return snapshot
        },
      }))
      window.snapshot = snapshot
      render()
    `,
  },
}).outputFiles[0].text

const temp = mkdtempSync(join(tmpdir(), 'deck-media-'))
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const before = join(temp, 'flash.webm')
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=black:size=320x180:rate=60:duration=1',
    '-vf', "drawbox=40:40:80:80:white:fill:enable='eq(n,30)'", '-c:v', 'libvpx-vp9', '-threads', '2', before], { windowsHide: true })

  const after = join(temp, 'fixed.webm')
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=black:size=320x180:rate=60:duration=1',
    '-c:v', 'libvpx-vp9', '-threads', '2', after], { windowsHide: true })

  for (const [host, blocked] of [['codex', false], ['dsh', false], ['codex', true]]) {
    const page = await browser.newPage({ viewport: { width: 320, height: 800 } })
    const network = [], errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.setDefaultTimeout(5000)
    await page.route('**/*', route => {
      if (route.request().url() !== 'https://preview.invalid/' + host) {
        network.push(route.request().url())
        return route.abort()
      }
      return route.fulfill({ contentType: 'text/html', headers: {
        'Content-Security-Policy': `default-src 'none'; media-src ${blocked ? "'none'" : 'blob:'}; script-src 'unsafe-inline'; style-src 'unsafe-inline'`,
      }, body: '<!doctype html><meta charset=utf-8><main></main>' })
    })
    await page.goto('https://preview.invalid/' + host)
    await page.addScriptTag({ content: script })
    const button = name => page.getByRole('button', { name, exact: true })
    const fill = (name, value) => page.getByLabel(name, { exact: true }).fill(value)
    await page.getByLabel('选择本地录屏').setInputFiles(before)
    if (blocked) {
      const mp4 = join(temp, 'flash.mp4')
      execFileSync('ffmpeg', ['-loglevel','error','-i',before,'-vcodec','libx264','-pix_fmt','yuv420p',mp4], { windowsHide: true })
      const select = file => page.getByLabel('选择本地录屏').setInputFiles(file)
      for (const file of [before, mp4]) {
        if (file !== before) await select(file)
        await page.getByText(/320 × 180/).waitFor()
        const checkFrame = async (time, white) => {
          await page.getByText('当前帧 ' + time + ' 秒', { exact: true }).waitFor()
          const pixel = await page.locator('canvas').evaluate(el => el.getContext('2d').getImageData(80,80,1,1).data[0])
          assert.ok(white ? pixel > 240 : pixel < 10)
        }
        await checkFrame('0.000',false)
        await fill('起点（秒）','0.4')
        await fill('终点（秒）','1.1')
        await button('提取片段变化').click()
        assert.match(await page.getByRole('alert').textContent(), /时长/)
        await fill('终点（秒）','0.6')
        await button('提取片段变化').click()
        await button('定位 0.508 秒').click()
        await checkFrame('0.500',true)
        await button('下一帧').click()
        await checkFrame('0.517',false)
        await button('上一帧').click()
        await checkFrame('0.500',true)
        await button('定位 0.525 秒').click()
        await checkFrame('0.517',false)
        console.log('local decoding', file.split(/[\\/]/).at(-1), 'seek, next, previous OK')
      }
      await select(after)
      await page.getByText(/320 × 180/).waitFor()
      await button('提取片段变化').click()
      await page.getByText(/采样未发现明显变化/).waitFor()
      assert.equal(await button('定位 0.508 秒').count(),0)
      await select({name:'broken.webm',mimeType:'video/webm',buffer:Buffer.from('bad')})
      await page.getByText(/无法读取本地视频/).waitFor()
      await fill('起点（秒）', '0.4')
      await fill('终点（秒）', '0.6')
      await fill('口述原话或备注', '怀疑有白块')
      await button('填入草稿').click()
      const [draft] = await page.evaluate(() => drafts)
      assert.match(draft, /未读取视频/)
      assert.doesNotMatch(draft, /blob:|data:video|fakepath|相邻画面变化点/)
      assert.equal(await button('提取片段变化').count(), 0)
      assert.deepEqual(network, [])
      assert.deepEqual(errors, [])
      console.log(host, 'media-src none, clue-only draft, no network')
      await page.close()
      continue
    }
    await page.getByText(/320 × 180/).waitFor()
    await page.evaluate(() => {
      document.querySelector('video').play()
      render(false)
    })
    await page.waitForFunction(() => document.querySelector('video').paused)
    await page.evaluate(() => render(true))
    await fill('起点（秒）', '0.4')
    await fill('终点（秒）', '1.1')
    await button('提取片段变化').click()
    assert.match(await page.getByRole('alert').textContent(), /时长/)
    await fill('终点（秒）', '0.6')
    await button('提取片段变化').click()
    const peak = page.getByRole('button', { name: /定位 0\.50\d 秒/ })
    await peak.click()
    await page.waitForFunction(() => {
      const video = document.querySelector('video')
      return !video.seeking && video.currentTime >= 0.5 && video.currentTime < 0.5167
    })
    const pixel = await page.locator('video').evaluate(video => {
      const context = document.createElement('canvas').getContext('2d')
      context.drawImage(video, 0, 0)
      return context.getImageData(80, 80, 1, 1).data[0]
    })
    assert.ok(pixel > 240, 'jumped to the single white frame at 0.500 s')
    assert.match(await page.locator('main').textContent(), /变化.*不代表缺陷/)
    assert.deepEqual(await page.evaluate(() => drafts), [])
    const location = await peak.textContent()
    await fill('素材位置', 'samples/flash.webm')
    await fill('口述原话或备注', '刷新时闪了一下')
    await page.getByLabel('选择本地字幕').setInputFiles({
      name: 'voice.srt', mimeType: 'text/plain',
      buffer: Buffer.from('1\n00:00:00,000 --> 00:00:00,400\n段外私密文字\n\n2\n00:00:00,450 --> 00:00:00,550\n这里之前有白块'),
    })
    await page.getByText(/0\.450–0\.550.*这里之前有白块/).waitFor()
    await fill('人工核对的观察', '白块在 0.508 秒出现')
    await fill('复现步骤与条件', '320px 侧栏，刷新待办')
    await fill('验收目标', '加载期间不短暂显示子票，独立待办一直可见')
    await page.evaluate(() => { window.allowPrefill = false; render() })
    await button('预览录屏草稿').click()
    const preview = page.getByLabel('录屏草稿', { exact: true })
    await preview.focus()
    assert.ok(await preview.evaluate(el => el.readOnly && el.selectionStart === 0 && el.selectionEnd === el.value.length))
    assert.ok(await button('填入草稿').isDisabled())
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 320), '320px preview')
    assert.deepEqual(await page.evaluate(() => drafts), [])
    await button('保存片段记录').click()
    await button('开始修后对照').click()
    await page.evaluate(() => { window.allowPrefill = true; render() })
    await page.evaluate(() => { snapshot.head = 'fixed' })
    await page.getByLabel('选择本地录屏').setInputFiles(after)
    await page.getByText(/320 × 180/).waitFor()
    await fill('起点（秒）', '0.4')
    await fill('终点（秒）', '0.6')
    await button('提取片段变化').click()
    await page.getByText(/采样未发现明显变化/).waitFor()
    await fill('人工核对的观察', '这次没有看到白块')
    assert.match(await page.getByRole('alert').textContent(), /base.*fixed/)
    assert.ok(await button('保存片段记录').isDisabled())
    assert.ok(await button('填入草稿').isDisabled())
    assert.equal(await page.evaluate(() => snapshot.runs[0].records.length), 1)
    await button('已按当前版本重新核对录屏').click()
    assert.equal(await page.getByLabel('人工核对的观察').inputValue(), '这次没有看到白块')
    await button('保存片段记录').click()
    assert.match(await page.getByRole('alert').textContent(), /同一场景/)
    await page.getByLabel('已按修前条件复现同一场景').check()
    await button('保存片段记录').click()
    const records = await page.evaluate(() => snapshot.runs[0].records)
    assert.equal(records.length, 2)
    assert.equal(records[0].op, 'record')
    assert.equal(records[0].section, 'media')
    assert.equal(records[0].entry.source, 'samples/flash.webm')
    assert.equal(records[0].entry.clip.name, 'flash.webm')
    assert.equal(records[0].entry.scan.peaks.length, 2)
    assert.equal(records[1].entry.baselineId, records[0].requestId)
    assert.equal(records[1].entry.clip.name, 'fixed.webm')
    assert.deepEqual(records[1].entry.scan.peaks, [])
    assert.doesNotMatch(JSON.stringify(records), /blob:|data:video|fakepath|段外私密文字/)
    assert.match(JSON.stringify(records[0]), /这里之前有白块/)
    assert.doesNotMatch(JSON.stringify(records[1]), /这里之前有白块/)
    assert.deepEqual(await page.evaluate(() => drafts), [])
    await button('填入草稿').click()
    const [draft] = await page.evaluate(() => drafts)
    for (const text of ['修前', 'samples/flash.webm', '修后', 'fixed.webm', '0.508', '刷新时闪了一下', '白块在 0.508 秒出现',
      '这次没有看到白块', '320px 侧栏，刷新待办', '加载期间不短暂显示子票，独立待办一直可见', '未转写音频', 'clip-0', 'base', 'fixed']) {
      assert.ok(draft.includes(text), 'Missing ' + text + ' in ' + draft)
    }
    assert.doesNotMatch(draft, /blob:|data:video|fakepath|验收通过/)
    await page.evaluate(() => {
      snapshot.head = 'next'
      snapshot.projectId = 'fixture-remount'
      render()
    })
    await page.waitForFunction(() => !document.querySelector('video'))
    await page.getByText(/修后对照.*fixed.webm/).waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 320), '320px reflow')
    await button('预览对照草稿').click()
    const comparison = await page.getByLabel('对照草稿', { exact: true }).inputValue()
    assert.match(comparison, /这里之前有白块/)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 320), '320px historical preview')
    await button('填入对照草稿').click()
    const replay = await page.evaluate(() => drafts.at(-1))
    assert.equal(await page.getByRole('status').textContent(), host === 'codex'
      ? '已请求填入，未发送。请核对聊天输入框。' : '已填入草稿，未发送。')
    assert.equal(replay, comparison)
    assert.match(replay, /clip-1/)
    assert.match(replay, /clip-0/)
    assert.match(replay, /fixed\.webm/)
    assert.doesNotMatch(replay, /next/)
    assert.match(replay, /旧版本/)
    assert.deepEqual(network, [])
    assert.deepEqual(errors, [])
    console.log(host, location, 'white pixel', pixel, 'records', records.length, 'draft', draft.length, 'network', network.length)
    await page.close()
  }
} finally {
  await browser.close()
  rmSync(temp, { recursive: true, force: true })
}
