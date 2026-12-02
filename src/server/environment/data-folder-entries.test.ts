import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { test } from 'vitest'

import { DESKTOP_LEFT_IN_PLACE, isDesktopStudioEntry } from './data-format'

// Every entry the main process and the server write under the data folder
// (the desktop's `userData`) is one a start of an older folder either sets
// aside or leaves in place by name, so a new folder or file cannot be missed:
// each `join(<the data folder>, <name>)` in the code, its name a literal or a
// constant, is held to the two lists.

const ROOT = resolve(__dirname, '..', '..', '..')

function sources(): Map<string, string> {
  const files = new Map<string, string>()
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) walk(path)
      else if (/\.tsx?$/u.test(name) && !/\.test\.|test-helper|__fixtures__/u.test(name))
        files.set(path, readFileSync(path, 'utf8'))
    }
  }
  for (const root of ['src/main', 'src/server', 'src/shared']) walk(join(ROOT, root))
  return files
}

/** A module's own string constants: `const NAME = 'value'`. */
function constantsOf(text: string): Map<string, string> {
  const constants = new Map<string, string>()
  for (const match of text.matchAll(/(?:export )?const ([A-Z][A-Z0-9_]*) = ['`]([^'`$]+)['`]/gu))
    constants.set(match[1]!, match[2]!)
  return constants
}

/** The module an import path names, from the file importing it. */
function moduleAt(files: Map<string, string>, from: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null
  const base = resolve(dirname(from), spec)
  for (const candidate of [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts')])
    if (files.has(candidate)) return candidate
  return null
}

/**
 * A constant's value as the file that uses it sees it: its own, else the one
 * the module it imports the name from defines (under the name it exports).
 */
function resolver(files: Map<string, string>): (file: string, name: string) => string | undefined {
  const own = new Map([...files].map(([file, text]) => [file, constantsOf(text)]))
  return (file, name) => {
    const local = own.get(file)?.get(name)
    if (local) return local
    const text = files.get(file) ?? ''
    for (const match of text.matchAll(/import (?:type )?\{([^}]*)\} from '([^']+)'/gu)) {
      for (const part of match[1]!.split(',')) {
        const [exported, alias] = part
          .trim()
          .replace(/^type /u, '')
          .split(/\s+as\s+/u)
        if ((alias ?? exported)?.trim() !== name) continue
        const module = moduleAt(files, file, match[2]!)
        if (module) return own.get(module)?.get(exported!.trim())
      }
    }
    return undefined
  }
}

// The data folder as the code spells it: Electron's `userData`, a variable or
// call that names the data folder, or a member holding it.
const DATA_FOLDER = String.raw`(?:app\.getPath\('userData'\)|[\w.]*(?:userData|UserData|dataDir|DataDir)[\w.]*(?:\(\))?)`
const JOIN = new RegExp(String.raw`join\(\s*${DATA_FOLDER}\s*,\s*(?:'([^']+)'|([A-Z][A-Z0-9_]*))`, 'gu')

function entriesWrittenUnderTheDataFolder(): Map<string, string> {
  const files = sources()
  const valueOf = resolver(files)
  const found = new Map<string, string>()
  for (const [file, text] of files)
    for (const match of text.matchAll(JOIN)) {
      const name = match[1] ?? valueOf(file, match[2]!)
      const top = name?.split('/')[0]
      if (top && !found.has(top)) found.set(top, file)
    }
  return found
}

test('the scan finds the entries it must: one per kind of spelling', () => {
  const found = entriesWrittenUnderTheDataFolder()
  for (const name of [
    'conversation-plans', // a literal, beside `dataDir`
    'window-material.json', // a constant imported from another module
    'studio-environment.json', // a constant of its own module
    'integration-ledger.json', // `app.getPath('userData')`
    'studio.sqlite',
  ])
    assert.ok(found.has(name), `the scan finds ${name}`)
})

test('every entry the code writes under the data folder is set aside or left in place, by name', () => {
  const found = entriesWrittenUnderTheDataFolder()
  assert.ok(found.size > 40, `the scan finds the code's entries (found ${found.size})`)
  const chromium = new Set(['Local State', 'SingletonLock'])
  const unnamed = [...found]
    .filter(([name]) => !chromium.has(name) && !isDesktopStudioEntry(name) && !DESKTOP_LEFT_IN_PLACE.has(name))
    .map(([name, file]) => `${name} (${file.slice(ROOT.length + 1)})`)
  assert.deepEqual(unnamed, [], 'name each in DESKTOP_STUDIO_ENTRIES or DESKTOP_LEFT_IN_PLACE (data-format.ts)')
  for (const name of DESKTOP_LEFT_IN_PLACE) assert.equal(isDesktopStudioEntry(name), false, name)
})

test("no entry of Chromium's profile is BuildDog's, its logs included", () => {
  for (const name of [
    'Local State',
    'Preferences',
    'Cookies',
    'chrome_debug.log',
    'Local Storage',
    'IndexedDB',
    'databases',
    'blob_storage',
    'DevToolsActivePort',
    'SingletonLock',
    'declarative_performance_observer.db',
    'shared_proto_db',
  ])
    assert.equal(isDesktopStudioEntry(name), false, name)
})
