// This SDK's own package, under every name an extension imports it by, for
// the commands that run an extension's code on this machine (`check` and
// `test`). A worker that imports a name its project does not have installed,
// such as `@sprintengine/extension-sdk` in a project that depends on
// `@builddog/extension-sdk`, gets this copy, as BuildDog's worker gets the
// copy the app lends it (worker-entry.ts).

import { fileURLToPath } from 'node:url'

import { EXTENSION_SDK_PACKAGES } from './sdk-package.js'

/** The package's folder (the one above dist/) by each of the SDK's names, for `installTypeScriptHooks`' fallback. */
export function ownSdkPackages(): Record<string, string> {
  const root = fileURLToPath(new URL('..', import.meta.url))
  return Object.fromEntries(EXTENSION_SDK_PACKAGES.map((name) => [name, root]))
}
