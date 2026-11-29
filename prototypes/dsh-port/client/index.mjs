import {
  DSH_PACKAGE_NAME,
  DSH_PACKAGE_VERSION,
} from '../package-identity.mjs'

export const packageIdentity = Object.freeze({
  name: DSH_PACKAGE_NAME,
  version: DSH_PACKAGE_VERSION,
})

export function apply() {}

export default {
  name: packageIdentity.name,
  inject: [],
  apply,
}
