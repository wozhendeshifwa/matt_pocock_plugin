const shared = new URL(import.meta.url.includes('/prototypes/dsh-port/host/')
  ? '../../../shared/mattskillsdeck/' : '../shared/mattskillsdeck/', import.meta.url)
export const { commandSignal, commandDeadline, createSubprocessRunner } =
  await import(new URL('v4/subprocess-runner.mjs', shared))
