// What `builddog-extension test` preloads (`node --import`) into the test
// runner: TypeScript under the project loads as written, as Studio loads an
// extension's (source-hooks.ts), and `.tsx` and `.jsx` load with their types
// and JSX removed (source-jsx-hooks.ts: a file that imports
// `@builddog/extension-sdk/surfaces` compiles its JSX for that module's
// builders, and any other for the classic `h()` and `Fragment`; every line
// kept). The worker's own hooks stay free of JSX: only tests carry it.

import { resolve } from 'node:path'

import { installJsxHooks } from './source-jsx-hooks.js'
import { installTypeScriptHooks } from './source-hooks.js'
import { ownSdkPackages } from './own-sdk.js'

const root = resolve(process.env.SPRINTENGINE_EXTENSION_TEST_ROOT || process.cwd())
installTypeScriptHooks(root, { fallbackPackages: ownSdkPackages() })
// Registered after the TypeScript hooks, so these run first and hand on what they do not take.
installJsxHooks(root)
