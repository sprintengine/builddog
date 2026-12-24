import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { afterEach, test, vi } from 'vitest'

const loaded = vi.hoisted((): string[] => [])
vi.mock('electron', () => {
  const image = { isEmpty: () => false, resize: () => image }
  return {
    app: { isPackaged: false, getAppPath: () => process.cwd() },
    Menu: {},
    nativeImage: {
      createFromPath: (path: string) => {
        loaded.push(path)
        return image
      },
      createEmpty: () => image,
    },
    Tray: class {},
  }
})

import { createElectronBackgroundTray } from './background-tray-electron'

const platform = process.platform
afterEach(() => {
  Object.defineProperty(process, 'platform', { value: platform })
  loaded.length = 0
})

test('macOS draws the one-colour mark, and Windows and Linux the app icon', () => {
  for (const [value, file] of [
    ['darwin', 'menuBarTemplate.png'],
    ['win32', 'icon.png'],
    ['linux', 'icon.png'],
  ] as const) {
    Object.defineProperty(process, 'platform', { value })
    createElectronBackgroundTray()
    assert.equal(basename(loaded.at(-1)!), file)
  }
})

test('a packaged Mac app carries the mark at both sizes', () => {
  const { build } = JSON.parse(readFileSync('package.json', 'utf8')) as {
    build: { mac: { extraResources: { from: string; to: string }[] } }
  }
  for (const name of ['menuBarTemplate.png', 'menuBarTemplate@2x.png']) {
    assert.ok(existsSync(`resources/${name}`))
    assert.ok(build.mac.extraResources.some(({ from, to }) => from === `resources/${name}` && to === name))
  }
})
