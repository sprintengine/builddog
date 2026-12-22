import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  parseServerBootstrapEnvelope,
  SERVER_EXIT,
  serverExitRetryable,
  type ServerBootstrapEnvelope,
} from './envelope'
import { headlessServerOptions } from './headless'

function envelope(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const base: ServerBootstrapEnvelope = {
    v: 1,
    role: 'desktop-local',
    dataDir: '/Users/dev/Library/Application Support/BuildDog',
    logsDir: '/Users/dev/Library/Logs/BuildDog',
    runDir: '/Users/dev/Library/Application Support/BuildDog/run',
    tempDir: '/tmp',
    paths: {
      resourcesDir: '/Applications/BuildDog.app/Contents/Resources',
      appPath: '/Applications/BuildDog.app/Contents/Resources/app.asar',
      isPackaged: true,
      appExecPath: '/Applications/BuildDog.app/Contents/MacOS/BuildDog',
    },
    app: { version: '0.4.0', buildStamp: 'abc123', channel: 'latest' },
    owner: {},
    listeners: { gateway: true, tailnet: 'from-settings' },
    secrets: { kind: 'shell', available: true },
    flags: { diagnostics: false },
  }
  return { ...base, ...overrides }
}

test('a headless server says where it runs: in a WSL distribution, detached on an SSH machine, or here', () => {
  const headless = envelope({ role: 'headless', secrets: { kind: 'key-file' } }) as ServerBootstrapEnvelope
  const kind = (overrides: Partial<ServerBootstrapEnvelope>) =>
    headlessServerOptions({ ...headless, ...overrides }, () => undefined).hostKind
  assert.equal(kind({}), 'local')
  assert.equal(kind({ wsl: { distro: 'Ubuntu', profile: '0123456789ab' } }), 'wsl')
  assert.equal(kind({ detached: { idleMs: null, origin: 'bootstrap', startedBy: 'Studio on dev-macbook-air' } }), 'ssh')
})

test('a WSL server names its machine by its distribution, and any other server by its host name', () => {
  const headless = envelope({ role: 'headless', secrets: { kind: 'key-file' } }) as ServerBootstrapEnvelope
  const machine = (overrides: Partial<ServerBootstrapEnvelope>) =>
    headlessServerOptions({ ...headless, ...overrides }, () => undefined).machineName
  assert.equal(machine({ wsl: { distro: 'Ubuntu-24.04', profile: '0123456789ab' } }), 'WSL: Ubuntu-24.04')
  assert.equal(machine({ detached: { idleMs: null, origin: 'bootstrap', startedBy: 'x' } }), undefined)
  assert.equal(machine({}), undefined)
  // The distribution itself is handed on too, for what the agents' tools say this server is.
  const distro = (overrides: Partial<ServerBootstrapEnvelope>) =>
    headlessServerOptions({ ...headless, ...overrides }, () => undefined).wslDistro
  assert.equal(distro({ wsl: { distro: 'Ubuntu-24.04', profile: '0123456789ab' } }), 'Ubuntu-24.04')
  assert.equal(distro({ detached: { idleMs: null, origin: 'bootstrap', startedBy: 'x' } }), undefined)
})

test('a headless server says how it is updated: by the desktop that installed it, or by hand', () => {
  const headless = envelope({ role: 'headless', secrets: { kind: 'key-file' } }) as ServerBootstrapEnvelope
  const updates = (overrides: Partial<ServerBootstrapEnvelope>) =>
    headlessServerOptions({ ...headless, ...overrides }, () => undefined).updates!.status()
  const detached = (origin: 'bootstrap' | 'systemd') => ({ detached: { idleMs: null, origin, startedBy: 'x' } })
  assert.equal(updates({ wsl: { distro: 'Ubuntu', profile: '0123456789ab' } }).method, 'bootstrap')
  assert.match(
    updates({ wsl: { distro: 'Ubuntu', profile: '0123456789ab' } }).manual ?? '',
    /Windows PC that started it/,
  )
  assert.equal(updates(detached('bootstrap')).method, 'bootstrap')
  assert.match(
    updates(detached('bootstrap')).manual ?? '',
    /A desktop installed this BuildDog server over SSH\. Update the app on/,
  )
  assert.equal(updates(detached('systemd')).method, 'manual')
  assert.match(updates(detached('systemd')).manual ?? '', /started by systemd/)
  assert.equal(updates({}).method, 'manual')
})

test('a complete envelope is accepted as it is', () => {
  const parsed = parseServerBootstrapEnvelope(envelope())
  assert.equal(parsed.ok, true)
  assert.equal(parsed.ok && parsed.envelope.role, 'desktop-local')
})

test('a Windows envelope is accepted wherever it is checked', () => {
  const parsed = parseServerBootstrapEnvelope(
    envelope({
      dataDir: 'C:\\Users\\dev\\AppData\\Roaming\\BuildDog',
      logsDir: 'C:\\Users\\dev\\AppData\\Roaming\\BuildDog\\logs',
      runDir: 'C:\\Users\\dev\\AppData\\Roaming\\BuildDog\\run',
      tempDir: 'C:\\Users\\dev\\AppData\\Local\\Temp',
      paths: {
        resourcesDir: 'C:\\Program Files\\BuildDog\\resources',
        appPath: null,
        isPackaged: true,
        appExecPath: 'C:\\Program Files\\BuildDog\\BuildDog.exe',
      },
    }),
  )
  assert.equal(parsed.ok, true, parsed.ok ? '' : parsed.message)
})

test('each malformed envelope is refused with a reason', () => {
  const cases: Array<[string, unknown, RegExp]> = [
    ['not an object', 'hello', /not an object/],
    ['another version', envelope({ v: 2 }), /version 2/],
    ['an unknown role', envelope({ role: 'cloud' }), /role/],
    ['a relative data directory', envelope({ dataDir: 'data' }), /dataDir/],
    ['a missing run directory', envelope({ runDir: undefined }), /runDir/],
    ['no paths', envelope({ paths: null }), /paths is missing/],
    [
      'a relative app binary',
      envelope({ paths: { resourcesDir: null, appPath: null, isPackaged: false, appExecPath: 'electron' } }),
      /appExecPath/,
    ],
    [
      'an installed build without its resources',
      envelope({ paths: { resourcesDir: null, appPath: null, isPackaged: true, appExecPath: '/usr/bin/studio' } }),
      /resources directory/,
    ],
    ['no version', envelope({ app: { version: '', buildStamp: 'x', channel: 'latest' } }), /app.version/],
    ['an unknown channel', envelope({ app: { version: '1', buildStamp: 'x', channel: 'beta' } }), /channel/],
    ['an unknown tailnet mode', envelope({ listeners: { gateway: true, tailnet: 'on' } }), /tailnet/],
    ['an unknown secrets kind', envelope({ secrets: { kind: 'keyring' } }), /secrets.kind/],
    [
      'a headless server sealing through a shell',
      envelope({ role: 'headless', secrets: { kind: 'shell', available: true } }),
      /desktop-local/,
    ],
    ['a flag that is not a boolean', envelope({ flags: { diagnostics: '1' } }), /flags/],
  ]
  for (const [name, value, reason] of cases) {
    const parsed = parseServerBootstrapEnvelope(value)
    assert.equal(parsed.ok, false, `${name} should be refused`)
    assert.match(parsed.ok ? '' : parsed.message, reason, name)
  }
})

test('a headless envelope keeps its key file', () => {
  const parsed = parseServerBootstrapEnvelope(envelope({ role: 'headless', secrets: { kind: 'key-file' } }))
  assert.equal(parsed.ok, true)
})

test('only exits that a second start could fix are retried', () => {
  assert.equal(serverExitRetryable({ code: SERVER_EXIT.ok }), false)
  assert.equal(serverExitRetryable({ code: SERVER_EXIT.usage }), false)
  assert.equal(serverExitRetryable({ code: SERVER_EXIT.dataDirUnusable }), false)
  assert.equal(serverExitRetryable({ code: SERVER_EXIT.dataDirBusy }), false)
  assert.equal(serverExitRetryable({ code: SERVER_EXIT.mismatch }), false)
  assert.equal(serverExitRetryable({ code: SERVER_EXIT.failed }), true)
  assert.equal(serverExitRetryable({ code: SERVER_EXIT.temporary }), true)
  assert.equal(serverExitRetryable({ code: null, signal: 'SIGKILL' }), true)
  // A code nobody documented is a crash of some kind.
  assert.equal(serverExitRetryable({ code: 1 }), true)
})

test('a front door is opened only by a headless server with an owner token hash and no tailnet listener', () => {
  const hash = 'a'.repeat(64)
  const wsl = (overrides: Record<string, unknown> = {}) =>
    envelope({
      role: 'headless',
      dataDir: '/home/dev/.local/share/builddog/data',
      logsDir: '/home/dev/.local/state/builddog/logs/data',
      runDir: '/home/dev/.local/share/builddog/data/run',
      paths: {
        resourcesDir: '/home/dev/.local/share/builddog/server-0.4.0/resources',
        appPath: '/home/dev/.local/share/builddog/server-0.4.0',
        isPackaged: true,
        appExecPath: '/home/dev/.local/share/builddog/runtime/node-v24.21.0/bin/node',
      },
      owner: { tokenHash: hash },
      listeners: { gateway: true, tailnet: 'off', frontDoor: { loopback: true } },
      secrets: { kind: 'key-file' },
      wsl: { distro: 'Ubuntu-24.04', profile: '0123456789ab' },
      ...overrides,
    })
  assert.equal(parseServerBootstrapEnvelope(wsl()).ok, true)
  const refused = (overrides: Record<string, unknown>, reason: RegExp) => {
    const parsed = parseServerBootstrapEnvelope(wsl(overrides))
    assert.equal(parsed.ok, false)
    assert.match(parsed.ok ? '' : parsed.message, reason)
  }
  refused({ owner: {} }, /owner token hash/u)
  refused({ owner: { tokenHash: 'not-hex' } }, /owner token hash/u)
  refused({ listeners: { gateway: true, tailnet: 'from-settings', frontDoor: { loopback: true } } }, /tailnet/u)
  refused({ listeners: { gateway: true, tailnet: 'off', frontDoor: {} } }, /frontDoor/u)
  refused({ role: 'desktop-local', secrets: { kind: 'shell', available: true } }, /headless/u)
  refused({ wsl: { distro: 'two words', profile: '0123456789ab' } }, /distribution name/u)
  refused({ wsl: { distro: 'Ubuntu' } }, /profile id/u)
  refused({ wsl: { distro: 'Ubuntu', profile: '../x' } }, /profile id/u)
})
