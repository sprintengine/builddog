import { browserNameFromUserAgent } from '../../shared/browser-name'
import { removeTestFolder, savedRecordRows, testDatabaseAt } from '../../../tests/studio-database'
import { prepareStudioDatabase, STUDIO_DATABASE_FILENAME } from '../db/database'
import { mkdtempSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'

import {
  authorizeStudioAccess,
  authorizeStudioMethod,
  authorizeStudioTopic,
} from '../../../packages/studio-protocol/src/public'
import { WEB_HTTP_ACCESS, webSessionPrincipal } from '../../shared/web-http-access'

import {
  PAIRING_CODE_TTL_MS,
  SESSION_LIFETIME_MS,
  TICKET_TTL_MS,
  createWebSessionStore,
  webSessionCookieName,
} from './web-sessions'

const ENVIRONMENT = '05763914-5fa0-449b-96d7-15af49e0ec86'
let dataDir: string
let now: number

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'web-sessions-'))
  now = Date.parse('2026-10-03T00:00:00Z')
})
afterEach(() => removeTestFolder(dataDir))

const store = () =>
  createWebSessionStore({ database: testDatabaseAt(dataDir), environmentId: ENVIRONMENT, now: () => now })

test('the cookie is named for the environment, so servers on one loopback do not share a jar entry', () => {
  expect(webSessionCookieName(ENVIRONMENT)).toBe('se_s_057639145fa0')
  expect(webSessionCookieName('ffffffff-0000-0000-0000-000000000000')).not.toBe(webSessionCookieName(ENVIRONMENT))
  expect(store().cookieName).toBe('se_s_057639145fa0')
})

test('a pairing code is spent by being presented, and pairs a browser with the owner grant', () => {
  const sessions = store()
  const { code } = sessions.mintPairingCode()
  const exchanged = sessions.exchange(code, {
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X) Chrome/140',
    route: 'loopback',
  })
  expect(exchanged.ok).toBe(true)
  if (!exchanged.ok) return
  expect(exchanged.session).toMatchObject({ kind: 'web', name: 'Chrome on macOS', owner: true, route: 'loopback' })
  expect(sessions.exchange(code, { route: 'loopback' }).ok).toBe(false)
  expect(sessions.authenticate([exchanged.secret])?.id).toBe(exchanged.session.id)
})

test('a code is spent even when the exchange is refused', () => {
  const sessions = store()
  const { code } = sessions.mintPairingCode()
  now += PAIRING_CODE_TTL_MS + 1
  expect(sessions.exchange(code, { route: 'loopback' }).ok).toBe(false)
  now -= PAIRING_CODE_TTL_MS + 1
  expect(sessions.exchange(code, { route: 'loopback' }).ok).toBe(false)
})

test('a browser that paired over the tailnet holds what one on this machine holds, but for handing out access', () => {
  const sessions = store()
  const exchanged = sessions.exchange(sessions.mintPairingCode().code, { route: 'tailnet' })
  const local = sessions.exchange(sessions.mintPairingCode().code, { route: 'loopback' })
  if (!exchanged.ok || !local.ok) throw new Error('not paired')
  expect(exchanged.session.route).toBe('tailnet')
  expect(exchanged.session.scopes).toEqual(local.session.scopes.filter((scope) => scope !== 'access:manage'))
  for (const scope of ['tools:offer', 'environment:maintain', 'settings:write'] as const)
    expect(sessions.grantFor(exchanged.session.id)?.scopes).toContain(scope)
  // The owner sitting at the machine manages access from a local tab; a browser elsewhere does not.
  expect(sessions.grantFor(local.session.id)?.scopes).toContain('access:manage')
  expect(sessions.grantFor(exchanged.session.id)?.scopes).not.toContain('access:manage')
  const local2 = sessions.grantFor(local.session.id)!
  const remote = sessions.grantFor(exchanged.session.id)!
  expect(authorizeStudioMethod(local2, 'webDevices.revoke').ok).toBe(true)
  expect(authorizeStudioMethod(remote, 'webDevices.revoke').ok).toBe(false)
  expect(authorizeStudioMethod(remote, 'tailnet.offerPairing').ok).toBe(false)
})

test('a stored session with no record of how it paired is held to the tailnet’s grant', () => {
  const seeded = prepareStudioDatabase(join(dataDir, STUDIO_DATABASE_FILENAME))
  const stored = {
    id: 'unrecorded',
    name: 'Chrome on macOS',
    kind: 'web',
    owner: true,
    scopes: ['conversation:read', 'access:manage'],
    createdAt: '2026-10-02T00:00:00.000Z',
    expiresAt: '2026-11-01T00:00:00.000Z',
    lastSeenAt: null,
    secretHash: 'stored-hash',
  }
  seeded.run('INSERT INTO web_sessions (id, position, body) VALUES (?, 0, ?)', [stored.id, JSON.stringify(stored)])
  seeded.close()
  const sessions = store()
  expect(sessions.get('unrecorded')?.route).toBe('tailnet')
  expect(sessions.grantFor('unrecorded')?.scopes).not.toContain('access:manage')
  expect(sessions.grantFor('unrecorded')?.scopes).toContain('settings:write')
})

test('only the hash reaches disk, owner-only', async () => {
  const sessions = store()
  const exchanged = sessions.exchange(sessions.mintPairingCode().code, { route: 'loopback' })
  const written = (await savedRecordRows(dataDir, 'web_sessions')).map((row) => row.body).join('\n')
  expect(exchanged.ok && written.includes(exchanged.secret)).toBe(false)
  if (process.platform !== 'win32') expect(statSync(join(dataDir, STUDIO_DATABASE_FILENAME)).mode & 0o777).toBe(0o600)
  // A second store over the same directory knows the session.
  expect(exchanged.ok && store().authenticate([exchanged.secret])?.id).toBe(exchanged.ok && exchanged.session.id)
})

test('a session lives thirty days from pairing, however often it is used', () => {
  const sessions = store()
  const exchanged = sessions.exchange(sessions.mintPairingCode().code, { route: 'loopback' })
  if (!exchanged.ok) throw new Error('not paired')
  now += SESSION_LIFETIME_MS - 1000
  sessions.recordSeen(exchanged.session.id)
  expect(sessions.authenticate([exchanged.secret])).not.toBeNull()
  now += 2000
  expect(sessions.authenticate([exchanged.secret])).toBeNull()
  expect(sessions.grantFor(exchanged.session.id)).toBeNull()
})

test('a session that runs out is announced as revoked when the list is next read, so its sockets close', () => {
  const sessions = store()
  const exchanged = sessions.exchange(sessions.mintPairingCode().code, { route: 'loopback' })
  if (!exchanged.ok) throw new Error('not paired')
  const heard: string[] = []
  sessions.onRevoked((id) => heard.push(id))
  now += SESSION_LIFETIME_MS + 1
  // The front door reads the list once a minute for exactly this.
  expect(sessions.list()).toEqual([])
  expect(heard).toEqual([exchanged.session.id])
})

test('every cookie value is tried: a shadowing cookie set by another local page does not hide the real one', () => {
  const sessions = store()
  const exchanged = sessions.exchange(sessions.mintPairingCode().code, { route: 'loopback' })
  if (!exchanged.ok) throw new Error('not paired')
  expect(sessions.authenticate(['sesess_planted-by-a-dev-server', exchanged.secret])?.id).toBe(exchanged.session.id)
})

test('revoking a session tells its listeners and refuses its cookie at once', () => {
  const sessions = store()
  const exchanged = sessions.exchange(sessions.mintPairingCode().code, { route: 'loopback' })
  if (!exchanged.ok) throw new Error('not paired')
  const heard: string[] = []
  sessions.onRevoked((id) => heard.push(id))
  expect(sessions.revoke(exchanged.session.id)).toBe(true)
  expect(heard).toEqual([exchanged.session.id])
  expect(sessions.authenticate([exchanged.secret])).toBeNull()
})

test('a ticket is single use and lives thirty seconds', () => {
  const sessions = store()
  const first = sessions.mintTicket({ kind: 'embed', embedId: 'embed-1' })
  expect(sessions.redeemTicket(first.ticket)).toEqual({ kind: 'embed', embedId: 'embed-1' })
  expect(sessions.redeemTicket(first.ticket)).toBeNull()
  const late = sessions.mintTicket({ kind: 'embed', embedId: 'embed-1' })
  now += TICKET_TTL_MS + 1
  expect(sessions.redeemTicket(late.ticket)).toBeNull()
})

test('a browser is named from its user agent', () => {
  expect(browserNameFromUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/605')).toBe(
    'Safari on iOS',
  )
  expect(browserNameFromUserAgent('Mozilla/5.0 (Windows NT 10.0) Firefox/140.0')).toBe('Firefox on Windows')
  expect(browserNameFromUserAgent(undefined)).toBe('Browser')
})

test('a phone browser is named for itself, not the engine its user agent also names', () => {
  const ios = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)'
  const android = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko)'
  expect(browserNameFromUserAgent(`${ios} EdgiOS/140.0 Version/18.0 Mobile/15E148 Safari/604.1`)).toBe('Edge on iOS')
  expect(browserNameFromUserAgent(`${ios} FxiOS/140.0 Mobile/15E148 Safari/605.1.15`)).toBe('Firefox on iOS')
  expect(browserNameFromUserAgent(`${ios} CriOS/140.0 Mobile/15E148 Safari/604.1`)).toBe('Chrome on iOS')
  expect(browserNameFromUserAgent(`${ios} OPiOS/16.0 Mobile/15E148 Safari/9537.53`)).toBe('Opera on iOS')
  expect(browserNameFromUserAgent(`${android} Chrome/140.0 Mobile Safari/537.36 EdgA/140.0`)).toBe('Edge on Android')
  expect(browserNameFromUserAgent(`${android} Chrome/140.0 Mobile Safari/537.36 OPR/90.0`)).toBe('Opera on Android')
  expect(browserNameFromUserAgent(`${android} Chrome/140.0 Mobile Safari/537.36`)).toBe('Chrome on Android')
})

test('an owner’s browser and another browser are told apart by every remote check, from the session as stored', async () => {
  const sessions = store()
  const owned = sessions.issue({ name: 'owner', route: 'loopback' })
  const guest = sessions.issue({ name: 'guest', route: 'loopback', owner: false })
  const tailnet = sessions.issue({ name: 'phone', route: 'tailnet' })
  if (!owned.ok || !guest.ok || !tailnet.ok) throw new Error('issue failed')
  await savedRecordRows(dataDir, 'web_sessions')
  // Read back as a restarted server reads them: nothing here was migrated.
  const reloaded = store()
  const grant = (id: string) => reloaded.grantFor(id)!

  // The protocol: an owner's methods are the owner's, whatever scopes another holds.
  expect(authorizeStudioMethod(grant(owned.session.id), 'session.terminalHandoff')).toEqual({ ok: true })
  expect(authorizeStudioMethod(grant(guest.session.id), 'session.terminalHandoff')).toEqual({
    ok: false,
    reason: 'owner_required',
  })
  expect(authorizeStudioMethod(grant(guest.session.id), 'conversation.send')).toEqual({ ok: true })
  expect(authorizeStudioTopic(grant(guest.session.id), 'conversation.session')).toEqual({ ok: true })
  // A browser on the tailnet is the owner's, and offers tools as one on this machine does.
  expect(authorizeStudioMethod(grant(tailnet.session.id), 'tools.offer')).toEqual({ ok: true })
  expect(authorizeStudioMethod(grant(owned.session.id), 'tools.offer')).toEqual({ ok: true })
  expect(authorizeStudioMethod(grant(owned.session.id), 'conversation.compact')).toEqual({
    ok: false,
    reason: 'unknown_method',
  })

  // The upload route: an owner's browser stages a file for its composer; another browser none.
  const ownerTab = webSessionPrincipal(reloaded.get(owned.session.id)!)
  const guestTab = webSessionPrincipal(reloaded.get(guest.session.id)!)
  expect(authorizeStudioAccess(ownerTab, WEB_HTTP_ACCESS.upload).ok).toBe(true)
  expect(authorizeStudioAccess(guestTab, WEB_HTTP_ACCESS.upload).ok).toBe(false)
})

test('a browser paired before a scope existed holds it: an owner’s scopes are read from this build, not the saved list', () => {
  const seeded = prepareStudioDatabase(join(dataDir, STUDIO_DATABASE_FILENAME))
  // As an older build wrote it: a list without the scopes added since.
  const stored = {
    id: 'old-session',
    name: 'Chrome on macOS',
    kind: 'web',
    route: 'loopback',
    owner: true,
    scopes: ['conversation:read', 'conversation:operate', 'settings:write'],
    createdAt: '2026-10-02T00:00:00.000Z',
    expiresAt: '2026-11-01T00:00:00.000Z',
    lastSeenAt: null,
    secretHash: 'stored-hash',
  }
  seeded.run('INSERT INTO web_sessions (id, position, body) VALUES (?, 0, ?)', [stored.id, JSON.stringify(stored)])
  seeded.close()
  const sessions = store()
  const fresh = sessions.exchange(sessions.mintPairingCode().code, { route: 'loopback' })
  if (!fresh.ok) throw new Error('not paired')
  const grant = sessions.grantFor('old-session')
  expect(grant?.scopes).toEqual(sessions.grantFor(fresh.session.id)?.scopes)
  expect(grant?.scopes).toContain('access:manage')
  expect(grant?.scopes).toContain('files:write')
  expect(sessions.get('old-session')?.scopes).toEqual(grant?.scopes)
})
