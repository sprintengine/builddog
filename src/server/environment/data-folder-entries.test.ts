import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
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
  for (const root of ['src/main', 'src/server']) walk(join(ROOT, root))
  return files
}

function entriesWrittenUnderTheDataFolder(): Map<string, string> {
  const files = sources()
  const constants = new Map<string, string>()
  for (const text of files.values())
    for (const match of text.matchAll(/(?:export )?const ([A-Z][A-Z0-9_]*) = ['`]([^'`$]+)['`]/gu))
      constants.set(match[1]!, match[2]!)
  const found = new Map<string, string>()
  const call =
    /join\(\s*[\w.]*(?:userData|UserData|dataDir|DataDir)[\w.]*(?:\(\))?(?:\('userData'\))?\s*,\s*(?:'([^']+)'|([A-Z][A-Z0-9_]*))/gu
  for (const [file, text] of files)
    for (const match of text.matchAll(call)) {
      const name = match[1] ?? constants.get(match[2]!)
      if (name && !found.has(name.split('/')[0]!)) found.set(name.split('/')[0]!, file)
    }
  return found
}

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
