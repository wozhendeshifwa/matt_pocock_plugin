import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { setImmediate } from 'node:timers/promises'
import { test } from 'node:test'
import { createReadRpc } from './host/read-rpc.mjs'
import { createSubprocessRunner } from './host/subprocess-runner.mjs'
import { createVersionControlAdapter } from './host/version-control.mjs'
import { createVersionControl } from '../../vendor/mattskills-1.8.0-rc.7/lib/versionControl.js'
import { makeStallWatch } from '../../vendor/mattskills-1.8.0-rc.7/lib/stallWatch.js'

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

function gitRequests(t, expected) {
  const timer = hostTimer()
  const lifetime = new AbortController()
  const started = Promise.withResolvers()
  let spawned = 0
  let stopped = 0
  const subprocess = {
    resolveExecutable: async name => name,
    spawn({ signal }) {
      if (++spawned === expected) started.resolve()
      const terminate = () => { stopped++ }
      signal?.addEventListener('abort', terminate, { once: true })
      // The process might take time to exit. Its deadline must also observe cancellation.
      return { done: new Promise(() => {}), terminate }
    },
  }
  const services = {
    subprocess, timer,
    workspaceRegistry: { list: () => [{ path: process.cwd() }] },
    connection: { fetch: { register: () => () => {} } },
  }
  const run = createSubprocessRunner({ subprocess, timer, lifetime: lifetime.signal })
  const rpc = createReadRpc({ ctx: { get: key => services[key] }, run, service: {}, lifetime: lifetime.signal })
  t.after(() => {
    lifetime.abort()
    rpc.dispose()
  })
  async function call(method, signal) {
    const payload = { cwd: process.cwd(), path: 'tracked.txt', count: 1, signal: { aborted: true } }
    const response = await rpc.routeFetch(new Request('https://local.invalid/api/dsws', {
      method: 'POST',
      signal,
      body: JSON.stringify({ rpcId: 'read', type: 'client-request', payload: { method, payload } }),
    }))
    const { result } = await response.json()
    if (!method.endsWith('gitRead')) {
      assert.equal(result.ok, true)
      assert.equal(result.value.error.kind, 'cancelled')
    }
    return result.ok ? result.value : result
  }
  const counts = () => ({ spawned, stopped, timers: timer.pending.size })
  return { call, started: started.promise, counts, lifetime, timer }
}

test('DSH passes each Git RPC request signal to the frozen vendor and the direct reader', { timeout: 3000 }, async t => {
  const { call, started, counts } = gitRequests(t, 4)
  const methods = ['wf.gitStatus', 'wf.gitDiff', 'wf.gitLog', 'wf.gitRead']
  const pending = methods.map(method => {
    const controller = new AbortController()
    return { method, controller, result: call(method, controller.signal) }
  })
  await started
  assert.deepEqual(counts(), { spawned: 4, stopped: 0, timers: 4 })
  for (const [index, { method, controller, result }] of pending.entries()) {
    const reason = 'cancel ' + method
    controller.abort(new Error(reason))
    await setImmediate()
    assert.deepEqual(counts(), { spawned: 4, stopped: index + 1, timers: 3 - index }, method)
    const failure = await result
    assert.equal(failure.ok, false)
    assert.ok(failure.error.message.includes(reason), failure.error.message)
  }
})

test('DSH unload stops every active Git RPC and refuses further commands', { timeout: 3000 }, async t => {
  const { call, started, counts, lifetime, timer } = gitRequests(t, 4)
  const pending = ['gitStatus', 'gitDiff', 'gitLog', 'gitRead'].map(method => call(method))
  await started
  timer.unload()
  lifetime.abort(new Error('plugin disposed'))
  for (const failure of await Promise.all(pending)) {
    assert.equal(failure.ok, false)
    assert.match(failure.error.message, /plugin disposed/)
  }
  assert.equal((await call('gitStatus')).ok, false)
  assert.deepEqual(counts(), { spawned: 4, stopped: 4, timers: 0 })
})

test('DSH releases each Git command deadline before the next command in the same read', { timeout: 3000 }, async () => {
  for (const method of ['gitStatus', 'gitDiff', 'gitLog']) {
    const timer = hostTimer()
    const lifetime = new AbortController()
    const started = Promise.withResolvers()
    const first = Promise.withResolvers()
    const second = Promise.withResolvers()
    const stopped = []
    let spawned = 0
    const subprocess = {
      resolveExecutable: async name => name,
      spawn({ argv }) {
        const index = ++spawned
        if (index === 1) started.resolve()
        if (index === 2) second.resolve(argv)
        return {
          done: index === 1 ? first.promise : new Promise(() => {}),
          collected: { stdout: { finalize: () => ({ text: '.git\ntrue\nfalse\n' }) } },
          terminate: () => stopped.push(index),
        }
      },
    }
    const git = createVersionControlAdapter({
      ctx: { get: key => ({ subprocess, timer })[key] },
      target: async cwd => ({ cwd }),
      lifetime: lifetime.signal,
    })
    const result = git[method]({ cwd: process.cwd(), path: 'tracked.txt' })
    await started.promise
    const [previous] = timer.pending
    first.resolve({ exitCode: 0 })
    assert.ok((await second.promise).includes('--show-toplevel'))
    assert.equal(timer.pending.size, 1, method)
    assert.equal(getEventListeners(lifetime.signal, 'abort').length, 1)
    previous.fire() // A promise-only host timer can settle even after cleanup.
    await setImmediate()
    assert.deepEqual(stopped, [])
    const [deadline] = timer.pending
    deadline.fire()
    assert.equal((await result).error.kind, 'timeout')
    assert.deepEqual(stopped, [2])
    assert.equal(timer.pending.size, 0)
    assert.equal(getEventListeners(lifetime.signal, 'abort').length, 0)
  }
})

test('DSH preserves cancellation during Git lookup instead of reporting a missing executable', async () => {
  const request = new AbortController()
  const timer = hostTimer()
  const started = Promise.withResolvers()
  const subprocess = {
    resolveExecutable(name, env, signal) {
      started.resolve(signal)
      return new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    },
    spawn: assert.fail,
  }
  const git = createVersionControlAdapter({
    ctx: { get: key => ({ subprocess, timer })[key] },
    target: async cwd => ({ cwd }),
  })
  const result = git.gitStatus({ cwd: process.cwd() }, request.signal)
  assert.equal(await started.promise, request.signal)
  request.abort(new Error('cancel lookup'))
  assert.deepEqual((await result).error, { kind: 'cancelled', message: 'cancel lookup' })
  assert.equal(timer.pending.size, 0)
})

test('DSH watchdog tracks byte growth, stalls and cancellation on the same command', { timeout: 3000 }, async t => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  for (const cancel of [false, true]) {
    const request = new AbortController()
    const timer = hostTimer()
    const started = Promise.withResolvers()
    const task = Promise.withResolvers()
    const stdout = { total: 0 }
    let stopped = 0
    let watch
    const subprocess = {
      resolveExecutable: async name => name,
      spawn: () => ({ done: task.promise, collected: { stdout }, terminate: () => { stopped++ } }),
    }
    const git = createVersionControlAdapter({
      ctx: { get: key => ({ subprocess, timer })[key] },
      target: async cwd => ({ cwd }),
      // Reads leave the optional vendor watchdog off. Attach the original watcher
      // beside the original Git status deadline without enabling it in production.
      load: async () => ({
        createVersionControl(deps) {
          const spawn = options => {
            const handle = deps.subprocess.spawn(options)
            watch = makeStallWatch(handle, 1000, 20_000, deps.timer)
            started.resolve()
            return handle
          }
          return createVersionControl({ ...deps, subprocess: { spawn } })
        },
      }),
    })
    const result = git.gitStatus({ cwd: process.cwd() }, request.signal)
    await started.promise
    const tick = () => [...timer.pending].find(item => item.ms === 250).fire()
    stdout.total++
    now += 1001
    tick()
    await setImmediate()
    assert.equal(stopped, 0)
    assert.equal(timer.pending.size, 2)
    if (cancel) {
      request.abort(new Error('cancel watch'))
      await assert.rejects(watch, /cancel watch/)
      assert.match((await result).error.message, /cancel watch/)
    } else {
      now += 1001
      tick()
      assert.equal((await watch).signal, 'stalled')
      assert.equal(stopped, 1)
      task.reject(new Error('git command failed'))
      assert.match((await result).error.message, /git command failed/)
    }
    assert.equal(timer.pending.size, 0)
    assert.equal(getEventListeners(request.signal, 'abort').length, 0)
  }
})
