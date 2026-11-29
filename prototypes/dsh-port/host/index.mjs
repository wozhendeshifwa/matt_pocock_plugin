export const packageIdentity = Object.freeze({
  name: 'mattskillsdeck-dsh',
  version: '0.1.0-local.1',
})

export function apply(ctx = {}) {
  const logger = typeof ctx.logger === 'function'
    ? ctx.logger(packageIdentity.name)
    : ctx.logger
  logger?.debug?.('host-ready', packageIdentity)
}

export default {
  name: packageIdentity.name,
  inject: [],
  apply,
}
