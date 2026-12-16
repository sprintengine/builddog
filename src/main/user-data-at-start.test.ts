import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'vitest'

import { settleUserDataAtStart } from './user-data-at-start'

function fakeApp() {
  const paths: Record<string, string> = {}
  const app = {
    isPackaged: true,
    getPath: (name: string) => (name === 'appData' ? '/data/appData' : assert.fail(`asked for ${name}`)),
    setPath: (name: string, value: string) => {
      paths[name] = value
    },
    setAppLogsPath: (value?: string) => {
      paths.logs = value ?? ''
    },
  }
  return { paths, app: app as never }
}

test('userData is BuildDog on macOS and Windows, and builddog on Linux', () => {
  for (const [platform, name] of [
    ['darwin', 'BuildDog'],
    ['win32', 'BuildDog'],
    ['linux', 'builddog'],
  ] as const) {
    const { paths, app } = fakeApp()
    settleUserDataAtStart(app, null, platform)
    assert.equal(paths.userData, join('/data/appData', name))
  }
})

test('a pinned development profile is used as it is, with its logs beside it', () => {
  const { paths, app } = fakeApp()
  settleUserDataAtStart(app, '/data/appData/builddog-dev-5174', 'darwin')
  assert.equal(paths.userData, '/data/appData/builddog-dev-5174')
  assert.equal(paths.logs, join('/data/appData/builddog-dev-5174', 'logs'))
})
