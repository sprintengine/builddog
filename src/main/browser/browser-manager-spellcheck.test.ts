import { EventEmitter } from 'node:events'
import { afterEach, expect, test, vi } from 'vitest'

import { setMachinePolicyForTests } from '../../server/policy/machine-policy'

// The browser pane's session, reduced to what opening the pane touches, and
// a record of what was done to its spellchecker.
const spellcheck: string[] = []
const paneSession = Object.assign(new EventEmitter(), {
  getUserAgent: () => 'Mozilla/5.0 Chrome/140.0',
  setUserAgent: () => {},
  setPermissionRequestHandler: () => {},
  setPermissionCheckHandler: () => {},
  setSpellCheckerEnabled: (enabled: boolean) => void spellcheck.push(`enabled ${enabled}`),
  setSpellCheckerDictionaryDownloadURL: (url: string) => void spellcheck.push(`url ${url}`),
})

vi.mock('electron', () => ({
  session: { fromPartition: () => paneSession },
  webContents: { fromId: () => undefined },
}))

const { createBrowserManager } = await import('./browser-manager')

afterEach(() => {
  setMachinePolicyForTests({ state: 'unmanaged' })
  spellcheck.length = 0
})

function openPane(): Promise<unknown> {
  const manager = createBrowserManager({
    listTerminalRoots: () => [],
    isHostWindow: () => true,
    broadcast: () => {},
    resolveWorkspaceRoot: () => null,
  })
  return manager.getConfig()
}

test('a policy that turns the spellchecker off turns it off in the browser pane too', async () => {
  setMachinePolicyForTests({
    state: 'managed',
    policy: {
      version: 1,
      organization: 'Acme',
      limits: { spellcheck: { enabled: false, dictionaryUrl: 'https://dictionaries.example.com/hunspell' } },
    },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
  await openPane()
  expect(spellcheck).toEqual(['url https://dictionaries.example.com/hunspell/', 'enabled false'])
})

test('without a policy the pane turns the spellchecker on, because an earlier policy may have left it off', async () => {
  await openPane()
  expect(spellcheck).toEqual(['enabled true'])
})
