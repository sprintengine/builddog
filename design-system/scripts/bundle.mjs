// What the bundle's three scripts share: finding the bundle, reading its
// tokens, and ending. Dependency-free Node ESM (Node >= 18 stdlib only), as
// they are, because it ships with the bundle.

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const VENDOR_NAMESPACE = 'com.builddog'
export const ALIAS_PATTERN = /^\{([a-z0-9.-]+)\}$/

class BundleFailure extends Error {
  constructor(message, code) {
    super(message)
    this.code = code
  }
}

/** Stops the script: the message on stderr, and `code` as its exit code. */
export function fail(message, code = 1) {
  throw new BundleFailure(message, code)
}

/** The bundle named on the command line, else the one these scripts ship in. */
export function findBundleRoot() {
  const rootArg = process.argv.slice(2).find((arg) => !arg.startsWith('--'))
  const bundleRoot = resolve(rootArg ?? join(dirname(fileURLToPath(import.meta.url)), '..'))
  if (!existsSync(join(bundleRoot, 'design-system.json'))) {
    fail(`Not a design-system bundle (no design-system.json): ${bundleRoot}`, 2)
  }
  return bundleRoot
}

/** Every token of foundations/tokens.tokens.json, as `{ path, node }`. */
export function readTokens(bundleRoot) {
  const tokensPath = join(bundleRoot, 'foundations', 'tokens.tokens.json')
  if (!existsSync(tokensPath)) fail(`Missing foundations/tokens.tokens.json in bundle: ${bundleRoot}`, 2)
  let tokensDocument
  try {
    tokensDocument = JSON.parse(readFileSync(tokensPath, 'utf8'))
  } catch (error) {
    fail(`foundations/tokens.tokens.json is not valid JSON: ${error.message}`, 2)
  }
  return collectTokens(tokensDocument, [], [])
}

function collectTokens(node, path, out) {
  if (typeof node !== 'object' || node === null || Array.isArray(node)) return out
  if ('$value' in node) {
    out.push({ path: path.join('.'), node })
    return out
  }
  for (const [key, child] of Object.entries(node)) collectTokens(child, [...path, key], out)
  return out
}

export function cssVariableName(tokenPath) {
  return `--${tokenPath.replace(/\./g, '-')}`
}

/** A token's `$extensions["com.builddog"]`, or null. */
export function tokenVendor(token) {
  const vendor = token.node.$extensions?.[VENDOR_NAMESPACE]
  return typeof vendor === 'object' && vendor !== null ? vendor : null
}

/** A token's light and dark values, or null when both modes share one. */
export function tokenModes(token) {
  const modes = tokenVendor(token)?.modes
  return typeof modes === 'object' && modes !== null ? modes : null
}

/** Runs a script's `main`, which answers its last output and its exit code. */
export function run(main) {
  try {
    const { output = '', code = 0 } = main()
    process.stdout.write(output)
    exitAfterFlush(code)
  } catch (error) {
    process.stderr.write(`${error.message}\n`)
    exitAfterFlush(error instanceof BundleFailure ? error.code : 1)
  }
}

// Exit via stream flush: under Electron utilityProcess the parent IPC port
// keeps the event loop alive (the script never exits on its own) and a bare
// process.exit() truncates buffered pipe output. Flushing both stdio streams
// before the hard exit is correct under plain `node` too.
function exitAfterFlush(code) {
  process.stdout.write('', () => process.stderr.write('', () => process.exit(code)))
}
