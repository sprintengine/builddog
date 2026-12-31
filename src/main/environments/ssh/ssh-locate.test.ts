// What a desktop does about the server an SSH machine's probe found: attach,
// start, upgrade or refuse, decided from the protocol window
// and a failed update's record (7). The probe and
// the script themselves run against a real shell in ssh-connect.test.ts.

import assert from 'node:assert/strict'
import { test } from 'vitest'

import { locateServer, parseProbe, type Located } from './ssh-connect-script'
import { readProtocolWindow } from '../protocol-window'

const APP = { version: '1.5.0', window: { protocolVersion: 3, minProtocolVersion: 2 } }

type Record = {
  version?: string
  origin?: string
  policy?: string | null
  policyDelivered?: boolean
  startedBy?: string
  backendWire?: number
  protocolVersion?: number
  minProtocolVersion?: number
}

function probe(record: Record | null, options: { alive?: boolean; failed?: object } = {}) {
  const parsed = parseProbe([
    '@@BUILDDOG_PROBE proto=1',
    '@@BUILDDOG_PROBE hostname=build-box',
    '@@BUILDDOG_PROBE lock_host=build-box',
    '@@BUILDDOG_PROBE lock_pid=42',
    `@@BUILDDOG_PROBE lock_alive=${options.alive === false ? '0' : '1'}`,
    ...(record ? [`@@BUILDDOG_PROBE server_json=${JSON.stringify({ hostId: 'host:build-box', ...record })}`] : []),
    ...(options.failed ? [`@@BUILDDOG_PROBE update_failed=${JSON.stringify(options.failed)}`] : []),
    '@@BUILDDOG_PROBE end=1',
  ])
  assert.ok(parsed)
  return parsed
}

const server = (version: string, window: [number, number] | null, extra: Record = {}): Record => ({
  version,
  origin: 'bootstrap',
  ...(window ? { protocolVersion: window[0], minProtocolVersion: window[1] } : {}),
  ...extra,
})

const kind = (located: Located) =>
  located.action === 'blocked' ? `blocked${located.offerUpgrade ? '+offer' : ''}` : located.action

test('compatibility is the protocol window, not equal versions', () => {
  const rows: Array<[string, Record, string]> = [
    ['the same build', server('1.5.0', [3, 2]), 'attach'],
    // A newer server whose window still serves this app is used, not refused.
    ['a newer server that still speaks ours', server('1.6.0', [4, 3]), 'attach'],
    // An external one that speaks ours is used as it is; it is not replaced unasked.
    ['an older external server that speaks ours', server('1.4.0', [2, 1], { origin: 'cli' }), 'attach'],
    // One this desktop started is kept current.
    ['an older desktop-started server that speaks ours', server('1.4.0', [2, 1]), 'upgrade'],
    ['an older desktop-started server too old', server('1.0.0', [1, 1]), 'upgrade'],
    ['an older external server too old', server('1.0.0', [1, 1], { origin: 'systemd' }), 'blocked+offer'],
    // A newer server is never replaced; the row says to update this app.
    ['a newer server past this app', server('2.0.0', [5, 4]), 'blocked'],
    ['a newer server with no window', server('2.0.0', null), 'blocked'],
    ['an older desktop-started server with no window', server('1.0.0', null), 'upgrade'],
    // This build's own server, read without its window, is not replaced by itself.
    ['the same build with no window', server('1.5.0', null), 'attach'],
    ['a server whose version does not read', server('?', null), 'blocked'],
    // A record an older server wrote may name the backend wire it spoke: no input, the protocol window decides.
    ['the same build on another backend wire', server('1.5.0', [3, 2], { backendWire: 99 }), 'attach'],
    ['a newer server on another backend wire that speaks ours', server('1.6.0', [3, 2], { backendWire: 1 }), 'attach'],
  ]
  for (const [name, record, expected] of rows)
    assert.equal(kind(locateServer(probe(record), APP, 'build-box')), expected, name)
})

test('the refusals say which side to update', () => {
  const newer = locateServer(probe(server('2.0.0', [5, 4])), APP, 'build-box')
  assert.match(
    newer.action === 'blocked' ? newer.reason : '',
    /needs a newer BuildDog than this app \(1\.5\.0\)\. Update this app/u,
  )
  const external = locateServer(probe(server('1.0.0', [1, 1], { origin: 'cli' })), APP, 'build-box')
  assert.match(external.action === 'blocked' ? external.reason : '', /started outside this app.*Update it to connect/u)
})

test('a failed update to this version is not tried again on its own: the row says what failed and offers Retry', () => {
  const failed = {
    from: '1.4.0',
    to: '1.5.0',
    at: 1_700_000_000_000,
    reason: 'The Studio server did not start. EADDRINUSE',
  }
  const fellBack = locateServer(probe(server('1.4.0', [2, 1]), { failed }), APP, 'build-box')
  assert.deepEqual(fellBack, {
    action: 'blocked',
    reason:
      'Updating the BuildDog server on build-box to 1.5.0 failed, so 1.4.0 runs again: The Studio server did not start. EADDRINUSE',
    offerUpgrade: true,
    failedUpdate: failed,
  })
  // Nothing runs (the previous tree did not start either): still not tried on its own.
  const nothing = locateServer(probe(null, { alive: false, failed }), APP, 'build-box')
  assert.equal(kind(nothing), 'blocked+offer')
  assert.match(nothing.action === 'blocked' ? nothing.reason : '', /1\.4\.0 did not start again either/u)
  // An update to another version (this app moved on since) goes ahead.
  const other = { ...failed, to: '1.4.5' }
  assert.deepEqual(locateServer(probe(server('1.4.0', [2, 1]), { failed: other }), APP, 'build-box'), {
    action: 'upgrade',
    from: '1.4.0',
  })
  assert.deepEqual(locateServer(probe(null, { alive: false, failed: other }), APP, 'build-box'), { action: 'start' })
  // A server that serves this app is attached, whatever failed before.
  assert.equal(kind(locateServer(probe(server('1.6.0', [3, 2]), { failed }), APP, 'build-box')), 'attach')
})

test("a record's window reads only when both ends are whole versions", () => {
  assert.deepEqual(readProtocolWindow({ protocolVersion: 3, minProtocolVersion: 2 }), {
    protocolVersion: 3,
    minProtocolVersion: 2,
  })
  for (const record of [
    null,
    {},
    { protocolVersion: 3 },
    { protocolVersion: '3', minProtocolVersion: 2 },
    { protocolVersion: 0, minProtocolVersion: 0 },
  ])
    assert.equal(readProtocolWindow(record), null)
  // A failed update's record that does not read is no record.
  assert.equal(probe(null, { failed: { to: '1.5.0' } }).updateFailed, null)
})

test('a desktop with a managed policy uses only a server that runs under it, and starts its own again with it', () => {
  const managed = { ...APP, policy: 'aaaaaaaaaaaaaaaa' }
  const rows: Array<[string, Record, string]> = [
    ['the same build under the same policy', server('1.5.0', [3, 2], { policy: 'aaaaaaaaaaaaaaaa' }), 'attach'],
    ['the same build without a policy', server('1.5.0', [3, 2], { policy: null }), 'restart'],
    ['the same build from before the record named a policy', server('1.5.0', [3, 2]), 'restart'],
    ['the same build under another policy', server('1.5.0', [3, 2], { policy: 'bbbbbbbbbbbbbbbb' }), 'restart'],
    // One that this desktop did not start, or that is newer, is never replaced unasked.
    ['an external server without the policy', server('1.5.0', [3, 2], { origin: 'cli' }), 'blocked'],
    ['a newer server without the policy', server('1.6.0', [4, 3]), 'blocked'],
    // An older one that this desktop started is updated, and the update carries the policy.
    ['an older desktop-started server', server('1.4.0', [2, 1]), 'upgrade'],
  ]
  for (const [name, record, expected] of rows)
    assert.equal(kind(locateServer(probe(record), managed, 'build-box')), expected, name)
  const refused = locateServer(probe(server('1.5.0', [3, 2], { origin: 'cli' })), managed, 'build-box')
  assert.match(
    refused.action === 'blocked' ? refused.reason : '',
    /doesn't use the policy that your organisation set for this desktop,/u,
  )
  // A desktop with no policy uses whatever runs, under whatever policy it has.
  assert.equal(
    kind(locateServer(probe(server('1.5.0', [3, 2], { policy: 'bbbbbbbbbbbbbbbb' })), APP, 'build-box')),
    'attach',
  )
  assert.equal(kind(locateServer(probe(null, { alive: false }), managed, 'build-box')), 'start')
})

test('a desktop whose policy was withdrawn starts its own server again without it, and no other', () => {
  const unmanaged = { ...APP, policy: null, startedBy: 'BuildDog on build-mac' }
  const under = (extra: Record) =>
    server('1.5.0', [3, 2], {
      policy: 'bbbbbbbbbbbbbbbb',
      policyDelivered: true,
      startedBy: 'BuildDog on build-mac',
      ...extra,
    })
  const rows: Array<[string, Record, string]> = [
    ['its own server, under a policy that it delivered', under({}), 'restart'],
    ['a server under the policy of its own machine', under({ policyDelivered: false }), 'attach'],
    ['a server that another desktop handed its policy to', under({ startedBy: 'BuildDog on other-mac' }), 'attach'],
    ['a server that was started by hand', under({ origin: 'cli' }), 'attach'],
    ['a newer server', under({ version: '1.6.0' }), 'attach'],
    ['its own server without a policy', under({ policy: null, policyDelivered: false }), 'attach'],
  ]
  for (const [name, record, expected] of rows)
    assert.equal(kind(locateServer(probe(record), unmanaged, 'build-box')), expected, name)
})
