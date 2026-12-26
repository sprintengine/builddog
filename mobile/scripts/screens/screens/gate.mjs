// Before a desktop is paired, and when the one in front stopped working.

const group = 'Pairing'
const LINK = 'builddog-tailnet://pair?endpoint=dev-macbook-air.tail1234.ts.net:8471&token=example'

/** What a phone with these desktops paired keeps, the first in front. */
export const paired = (...sessions) => ({
  'multicode.mobile.sessions.v3': JSON.stringify({ schemaVersion: 3, sessions, activeDeviceId: sessions[0].deviceId }),
})

export const desktop = (over = {}) => ({
  deviceId: 'dev_verify',
  desktopName: 'MBP-M3',
  baseUrl: 'http://dev-macbook-air.tail1234.ts.net:8471',
  deviceToken: 'mctn_verify',
  pairedAt: '2026-08-29T21:00:00.000Z',
  tailnetScopes: ['workspace:read', 'workspace:operate', 'conversation:read', 'conversation:operate'],
  tailnetTransportVersion: 3,
  status: 'online',
  lastSeenAt: '2026-09-01T20:58:00.000Z',
  ...over,
})

export default [
  { name: 'welcome', group, app: 'real', covers: ['Welcome'], shows: 'Pair with a desktop' },
  {
    name: 'pairing',
    group,
    app: 'real',
    covers: ['Pairing'],
    opens: 'Pair with a desktop',
    run: (phone) => phone.tap('Pair with a desktop'),
    shows: 'Pair this phone',
  },
  {
    name: 'pairing-wrong-link',
    group,
    path: '/pairing',
    opens: 'Pair this phone',
    run: (phone) => phone.type('Pairing link', 'https://example.com'),
    shows: 'Pair phone',
  },
  {
    name: 'pairing-confirm',
    group,
    path: '/pairing',
    opens: 'Pair this phone',
    run: async (phone) => {
      await phone.type('Pairing link', LINK)
      await phone.tap('Pair phone')
    },
    shows: 'Pair over Tailscale?',
  },
  {
    name: 'pairing-scanner',
    group,
    path: '/pairing',
    opens: 'Pair this phone',
    run: (phone) => phone.tap('Scan the desktop'),
    shows: /Point|camera|Close/,
  },
  {
    name: 'desktop-revoked',
    group,
    app: 'real',
    keychain: paired(desktop({ status: 'revoked' })),
    covers: ['SessionStatus'],
    shows: 'Pair again',
  },
  {
    name: 'desktop-revoked-settings',
    group,
    app: 'real',
    keychain: paired(desktop({ status: 'revoked' })),
    covers: ['Settings'],
    opens: 'Pair again',
    run: (phone) => phone.tap('Connection details'),
    shows: 'Appearance',
  },
]
