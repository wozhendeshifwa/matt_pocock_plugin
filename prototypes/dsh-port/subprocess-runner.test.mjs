import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { test } from 'node:test'
import { createSubprocessRunner } from './host/subprocess-runner.mjs'
import { createVersionControlAdapter } from './host/version-control.mjs'

// Cordis timers either return a disposer (callback overload) or reject on unload.
function hostTimer() {
  const pending = new Set()
  return {
    pending,
    timeout(callback, ms) {
      if (typeof callback === 'function') {
        const task = { fire: callback, ms }
        pending.add(task)
        return () => pending.delete(task)
      }
      const { promise, resolve, reject } = Promise.withResolvers()
      const task = { fire: resolve, ms: callback, reject }
      pending.add(task)
      return promise.finally(() => pending.delete(task))
    },
    unload() {
      for (const task of pending) task.reject?.(new Error('Context has been disposed'))
      pending.clear()
    },
  }
}

test('DSH can unload after a completed read without an unhandled timer rejection', async () => {
  const timer = hostTimer()
  const subprocess = {
    resolveExecutable: async name => name,
    spawn: () => ({ done: Promise.resolve({ exitCode: 0 }) }),
  }
  const run = createSubprocessRunner({ subprocess, timer })
  assert.equal((await run('git', ['status'])).exitCode, 0)
  const remaining = timer.pending.size
  timer.unload()
  await setImmediate()
  assert.equal(remaining, 0)
})

test('DSH disposal cancels a pending invocation and blocks later commands', { timeout: 1000 }, async () => {
  const lifetime = new AbortController()
  const timer = hostTimer()
  let terminated = 0
  let spawned = 0
  const subprocess = {
    resolveExecutable: async name => name,
    spawn() {
      spawned++
      return { done: new Promise(() => {}), terminate() { terminated++ } }
    },
  }
  const run = createSubprocessRunner({ subprocess, timer, lifetime: lifetime.signal })
  const active = run('gh', ['issue', 'list'], { signal: new AbortController().signal })
  await setImmediate()
  assert.equal(timer.pending.size, 1)
  timer.unload()
  lifetime.abort(new Error('plugin disposed'))
  await assert.rejects(active, /plugin disposed/)
  await assert.rejects(run('git', ['status']), /plugin disposed/)
  assert.deepEqual({ spawned, terminated }, { spawned: 1, terminated: 1 })
})

test('DSH keeps command failures and cancels the timer on timeout or failure', async () => {
  const timer = hostTimer()
  const task = Promise.withResolvers()
  let terminated = 0
  const subprocess = {
    resolveExecutable: async name => name,
    spawn: () => ({ done: task.promise, terminate() { terminated++ } }),
  }
  const run = createSubprocessRunner({ subprocess, timer, timeoutMs: 3210 })
  const active = run('git', ['status'])
  await setImmediate()
  const [deadline] = timer.pending
  assert.equal(deadline.ms, 3210)
  deadline.fire()
  await assert.rejects(active, /timed out/)
  assert.equal(terminated, 1)
  assert.equal(timer.pending.size, 0)
  const later = run('git', ['status'])
  await setImmediate()
  task.reject(new Error('command failed'))
  await assert.rejects(later, /command failed/)
  assert.equal(timer.pending.size, 0)
})

test('DSH handles promise-only timer disposal both before and after command completion', { timeout: 1000 }, async () => {
  for (const completed of [true, false]) {
    const alarm = Promise.withResolvers()
    const subprocess = {
      resolveExecutable: async name => name,
      spawn: () => ({ done: completed ? Promise.resolve({ exitCode: 0 }) : new Promise(() => {}) }),
    }
    const timer = { timeout: () => alarm.promise }
    const run = createSubprocessRunner({ subprocess, timer })
    const command = run('git', ['status'])
    await setImmediate()
    if (completed) assert.equal((await command).exitCode, 0)
    alarm.reject(new Error('Context has been disposed'))
    if (!completed) await assert.rejects(command, /Context has been disposed/)
    await setImmediate()
  }
})

test('DSH releases Git read timers and stops only active Git commands on unload', { timeout: 3000 }, async () => {
  const lifetime = new AbortController()
  const timer = hostTimer()
  const started = Promise.withResolvers()
  let spawned = 0
  let terminated = 0
  const subprocess = {
    resolveExecutable: async name => name,
    spawn({ signal }) {
      if (++spawned === 1) return { done: Promise.resolve({ exitCode: 1 }) }
      started.resolve()
      signal?.addEventListener('abort', () => { terminated++ }, { once: true })
      return { done: new Promise(() => {}) }
    },
  }
  const git = createVersionControlAdapter({
    ctx: { get: key => ({ subprocess, timer })[key] },
    target: async cwd => ({ cwd }),
    lifetime: lifetime.signal,
  })
  const read = () => git.gitStatus({ cwd: process.cwd() })
  assert.equal((await read()).ok, false)
  assert.equal(timer.pending.size, 0)
  const active = read()
  await started.promise
  lifetime.abort(new Error('plugin disposed'))
  assert.equal((await active).ok, false)
  assert.equal((await read()).ok, false)
  assert.deepEqual({ spawned, terminated, timers: timer.pending.size }, { spawned: 2, terminated: 1, timers: 0 })
})

test('DSH keeps caller cancellation and timers separate across concurrent Git reads', { timeout: 3000 }, async () => {
  const lifetime = new AbortController()
  const caller = new AbortController()
  const timer = hostTimer()
  const signals = []
  const subprocess = {
    resolveExecutable: async name => name,
    spawn({ signal }) {
      signals.push(signal)
      const done = new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
      return { done }
    },
  }
  const git = createVersionControlAdapter({
    ctx: { get: key => ({ subprocess, timer })[key] },
    target: async cwd => ({ cwd }),
    lifetime: lifetime.signal,
    load: async () => ({
      createVersionControl: ({ subprocess, timer }) => ({
        handleGitStatus({ signal }) {
          return Promise.race([subprocess.spawn({ signal }).done, timer.timeout(20_000), timer.timeout(1000)])
        },
      }),
    }),
  })
  const first = git.gitStatus({ cwd: process.cwd(), signal: caller.signal })
  const second = git.gitStatus({ cwd: process.cwd(), signal: new AbortController().signal })
  await setImmediate()
  assert.equal(timer.pending.size, 4)
  caller.abort(new Error('read cancelled'))
  assert.equal(signals[0].aborted, true)
  assert.equal((await first).error.message, 'read cancelled')
  assert.equal(signals[1].aborted, false)
  assert.equal(timer.pending.size, 2)
  lifetime.abort(new Error('plugin disposed'))
  assert.equal((await second).error.message, 'plugin disposed')
  assert.equal(timer.pending.size, 0)
})
