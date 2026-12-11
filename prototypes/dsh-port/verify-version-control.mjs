import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { createReadRpc } from './host/read-rpc.mjs'

const exec = promisify(execFile)
const root = await mkdtemp(path.join(os.tmpdir(), 'mattskillsdeck-vc-'))
const repo = path.join(root, 'repo')

function collector(maxBytes) {
  const chunks = []
  let bytes = 0
  let truncated = false
  return {
    push(chunk) {
      const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      bytes += value.length
      if (bytes > maxBytes) truncated = true
      chunks.push(value)
    },
    finalize() {
      return { text: Buffer.concat(chunks).toString('utf8'), truncated }
    },
    readFrom() {
      return this.finalize()
    },
  }
}

function subprocessService() {
  return {
    async resolveExecutable(command) {
      return command
    },
    spawn({ argv, cwd, stdio }) {
      let stdout
      let stderr
      const spawn = async () => {
        const { spawn: nodeSpawn } = await import('node:child_process')
        const child = nodeSpawn(argv[0], argv.slice(1), {
          cwd,
          windowsHide: true,
          env: {
            ...process.env,
            GIT_TERMINAL_PROMPT: '0',
            GCM_INTERACTIVE: 'never',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        })
        stdout = collector(stdio?.stdout?.maxBytes || 8 * 1024 * 1024)
        stderr = collector(stdio?.stderr?.maxBytes || 256 * 1024)
        child.stdout.on('data', chunk => stdout.push(chunk))
        child.stderr.on('data', chunk => stderr.push(chunk))
        return { child, stdout, stderr }
      }
      const started = spawn()
      return {
        get done() {
          return started.then(({ child }) => new Promise((resolve, reject) => {
            child.once('error', reject)
            child.once('close', (exitCode, signal) => resolve({ exitCode, signal }))
          }))
        },
        terminate() {
          started.then(({ child }) => child.kill()).catch(() => {})
        },
        get collected() {
          return {
            get stdout() { return stdout },
            get stderr() { return stderr },
          }
        },
      }
    },
  }
}

function timerService() {
  return {
    timeout(ms) {
      let handle
      const promise = new Promise(resolve => {
        handle = setTimeout(() => resolve({}), ms)
        handle.unref?.()
      })
      promise.cancel = () => clearTimeout(handle)
      return promise
    },
  }
}

try {
  await mkdir(repo)
  await exec('git', ['init', '--initial-branch=main'], { cwd: repo, windowsHide: true })
  await writeFile(path.join(repo, 'tracked.txt'), 'first\n', 'utf8')
  await exec('git', ['add', '--', 'tracked.txt'], { cwd: repo, windowsHide: true })
  await exec('git', [
    '-c', 'user.name=DSH Test',
    '-c', 'user.email=dsh-test@local',
    'commit', '-m', 'fixture',
  ], { cwd: repo, windowsHide: true })
  await writeFile(path.join(repo, 'tracked.txt'), 'second\n', 'utf8')
  await writeFile(path.join(repo, 'untracked.txt'), 'new\n', 'utf8')

  let registration
  const ctx = {
    get(name) {
      if (name === 'connection') {
        return {
          fetch: {
            register(value) {
              registration = value
              return () => {}
            },
          },
        }
      }
      if (name === 'subprocess') return subprocessService()
      if (name === 'timer') return timerService()
      if (name === 'workspaceRegistry') return { list: () => [{ path: repo }] }
      return undefined
    },
  }
  const service = { getSettings: () => ({ backend: 'github' }) }
  const rpc = createReadRpc({
    ctx,
    run: async () => ({ stdout: '', stderr: '', exitCode: 0 }),
    service,
  })

  async function call(method, payload, rpcId) {
    const response = await registration.fetch(new Request('http://local/api/dsws', {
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

  const status = await call('wf.gitStatus', { cwd: repo }, 'vc-status')
  assert.equal(status.result.ok, true, status.result.error?.message)
  assert.equal(status.result.value.ok, true, status.result.value.error?.message)
  assert.equal(await realpath(status.result.value.screen.identity.worktreePath), await realpath(repo))
  assert.ok(status.result.value.screen.staged.length === 0)
  assert.ok(status.result.value.screen.unstaged.some(row => row.path === 'tracked.txt'))

  const diff = await call('wf.gitDiff', { cwd: repo, path: 'tracked.txt' }, 'vc-diff')
  assert.equal(diff.result.ok, true, diff.result.error?.message)
  assert.equal(diff.result.value.ok, true, diff.result.value.error?.message)
  assert.ok(diff.result.value.lines.some(line => line.text === '+second'))

  const log = await call('wf.gitLog', { cwd: repo, count: 1 }, 'vc-log')
  assert.equal(log.result.ok, true, log.result.error?.message)
  assert.equal(log.result.value.ok, true, log.result.value.error?.message)
  assert.equal(log.result.value.commits.length, 1)

  rpc.dispose()
  console.log('PASS DSH version-control RPC through real git and vendor shapes')
} finally {
  await rm(root, { recursive: true, force: true })
}
