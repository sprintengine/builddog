import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

import { appBinary, findResources, startWorker } from './smoke-extension-worker.mjs'

function tree(files) {
  const dir = mkdtempSync(join(tmpdir(), 'smoke-extension-worker-'))
  for (const [name, contents] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), contents)
    if (contents === 'binary') chmodSync(join(dir, name), 0o755)
  }
  return dir
}

test('each packaged app is found by its app.asar, with its own binary', { skip: process.platform === 'win32' }, () => {
  const dist = tree({
    'mac-arm64/App.app/Contents/Resources/app.asar': '',
    'mac-arm64/App.app/Contents/MacOS/App': 'binary',
    'win-unpacked/resources/app.asar': '',
    'win-unpacked/App.exe': 'binary',
    'win-unpacked/elevate.exe': 'binary',
    'linux-unpacked/resources/app.asar': '',
    'linux-unpacked/app': 'binary',
    'linux-unpacked/chrome-sandbox': 'binary',
    'linux-unpacked/libffmpeg.so': 'binary',
    'builder-debug.yml': '',
  })
  const [linux, mac, win] = findResources(dist)
  assert.equal(appBinary(mac), join(dist, 'mac-arm64/App.app/Contents/MacOS/App'))
  assert.equal(appBinary(win), join(dist, 'win-unpacked/App.exe'))
  assert.equal(appBinary(linux), join(dist, 'linux-unpacked/app'))
})

test('a worker entry that says it is ready passes, and one that exits is reported with what it wrote', async () => {
  const dir = tree({
    'ready.js': "process.on('message', (m) => m.t === 'init' && process.send({ t: 'ready' }))",
    'broken.js': "require('./a-chunk-left-in-the-archive.js')",
  })
  const run = (name) =>
    startWorker({ entry: join(dir, name), execPath: process.execPath, runAsNode: false, sdkRoot: dir, extensionRoot: dir })
  assert.equal(await run('ready.js'), null)
  assert.match(await run('broken.js'), /exited while it started \(code 1.*Cannot find module '\.\/a-chunk-left-in-the-archive\.js'/su)
})
