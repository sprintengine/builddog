// JSX as written, in Node: what `builddog-extension test` and `check`
// install after the TypeScript hooks (source-hooks.ts), so an extension's
// `.tsx` and `.jsx` load as Studio loads a surface's (source-modules.ts):
// types and JSX removed, every line kept.
//
// - A file that imports `@builddog/extension-sdk/surfaces` compiles its JSX
//   for that module's builders, so a surface panel's layout may be written in
//   JSX in a test and in a file that the tests load. Any other keeps the
//   classic `h()` and `Fragment` that a frame which draws itself uses.
// - `@builddog/extension-sdk/surfaces` (and its JSX runtimes) and
//   `@builddog/extension-sdk/testing` resolve to this SDK's own files,
//   whatever the project has installed, so a panel and the test that opens
//   it share one copy.

import { readFileSync, realpathSync, statSync } from 'node:fs'
import * as nodeModule from 'node:module'
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { EXTENSION_SDK_PACKAGES, IMPORTS_SURFACES_PATTERN } from './sdk-package.js'
import { formatSourceProblem, transpileExtensionSource, type SourceProblem } from './source-modules.js'

const JSX_EXTENSIONS = new Set(['.tsx', '.jsx'])
const JSX_FOR_OUTPUT: Record<string, string[]> = { '.js': ['.tsx', '.jsx'] }
// This SDK's own copies, beside this file in dist/.
const HERE = dirname(fileURLToPath(import.meta.url))
// Under each name the SDK is imported by (sdk-package.ts).
const OWN: Record<string, string> = Object.fromEntries(
  EXTENSION_SDK_PACKAGES.flatMap((name) => [
    [`${name}/surfaces`, join(HERE, 'surfaces', 'index.js')],
    [`${name}/surfaces/jsx-runtime`, join(HERE, 'surfaces', 'jsx-runtime.js')],
    [`${name}/surfaces/jsx-dev-runtime`, join(HERE, 'surfaces', 'jsx-dev-runtime.js')],
    [`${name}/testing`, join(HERE, 'testing.js')],
  ]),
)
// A static import of the surfaces module, its JSX runtime included.
const IMPORTS_SURFACES = new RegExp(IMPORTS_SURFACES_PATTERN, 'u')

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/** Load `.tsx` and `.jsx` under `root` as Studio does, from now on, in this process. False without Node's hooks. */
export function installJsxHooks(root: string): boolean {
  const { registerHooks } = nodeModule as Partial<typeof nodeModule>
  if (typeof registerHooks !== 'function') return false
  const roots = [resolve(root)]
  try {
    roots.push(realpathSync(root))
  } catch {
    // Kept as named.
  }
  const inside = (file: string) =>
    roots.some((each) => {
      const path = relative(each, file)
      return path !== '' && !path.startsWith('..') && !isAbsolute(path)
    })
  registerHooks({
    resolve(specifier, context, nextResolve) {
      const own = OWN[specifier]
      if (own && isFile(own)) return { url: pathToFileURL(own).href, shortCircuit: true }
      try {
        return nextResolve(specifier, context)
      } catch (error) {
        const parentUrl = context.parentURL
        if (!parentUrl?.startsWith('file:') || !(specifier.startsWith('./') || specifier.startsWith('../'))) throw error
        const target = resolve(dirname(fileURLToPath(parentUrl)), specifier.split(/[?#]/u)[0]!)
        const extension = extname(target).toLowerCase()
        const stem = target.slice(0, target.length - extension.length)
        const candidates = [
          ...(JSX_FOR_OUTPUT[extension] ?? []).map((each) => stem + each),
          ...[...JSX_EXTENSIONS].map((each) => target + each),
          ...[...JSX_EXTENSIONS].map((each) => resolve(target, `index${each}`)),
        ]
        const found = candidates.find((candidate) => inside(candidate) && isFile(candidate))
        if (!found) throw error
        return { url: pathToFileURL(found).href, shortCircuit: true }
      }
    },
    load(url, context, nextLoad) {
      if (!url.startsWith('file:')) return nextLoad(url, context)
      const file = fileURLToPath(url)
      if (!JSX_EXTENSIONS.has(extname(file).toLowerCase()) || !inside(file)) return nextLoad(url, context)
      const text = readFileSync(file, 'utf8')
      const jsx = IMPORTS_SURFACES.test(text) ? 'surfaces' : 'html'
      let source: string
      try {
        source = transpileExtensionSource(file, text, jsx)
      } catch (problem) {
        // A syntax error, at its file, line and column.
        throw new SyntaxError(formatSourceProblem(problem as SourceProblem))
      }
      return { format: 'module', source, shortCircuit: true }
    },
  })
  return true
}

/** The project's own Vitest's aliases for the same modules, as `test` writes its config. */
export function ownModuleAliases(): Record<string, string> {
  return Object.fromEntries(Object.entries(OWN).filter(([, file]) => isFile(file)))
}
