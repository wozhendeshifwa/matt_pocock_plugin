import {
  DSH_PACKAGE_NAME,
  DSH_PACKAGE_VERSION,
} from '../package-identity.mjs'

export const packageIdentity = Object.freeze({
  name: DSH_PACKAGE_NAME,
  version: DSH_PACKAGE_VERSION,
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
