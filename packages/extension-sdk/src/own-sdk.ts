// This SDK's own package, for the commands that run an extension's code on
// this machine (`check` and `test`). A worker that imports the SDK without
// having it installed gets this copy, as BuildDog's worker gets the copy the
// app lends it (worker-entry.ts).

import { fileURLToPath } from 'node:url'

import { EXTENSION_SDK_PACKAGE } from './sdk-package.js'

/** The package's folder (the one above dist/) by its name, for `installTypeScriptHooks`' fallback. */
export function ownSdkPackages(): Record<string, string> {
  const root = fileURLToPath(new URL('..', import.meta.url))
  return { [EXTENSION_SDK_PACKAGE]: root }
}
