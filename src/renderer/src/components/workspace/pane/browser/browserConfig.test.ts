import { afterEach, expect, test, vi } from 'vitest'

import { browserConfig } from './browserConfig'

afterEach(() => {
  vi.unstubAllGlobals()
})

test("a tab beside another machine's chat asks main by that chat's route; this computer's asks once", async () => {
  const asked: unknown[] = []
  vi.stubGlobal('window', {
    api: {
      browserConfig: async (input?: unknown) => {
        asked.push(input)
        return { partition: input ? 'persist:env-box' : 'persist:browser', preloadUrl: 'file:///guest.js' }
      },
    },
  })
  // The route of the chat's address, as the pane reads it (`usePaneChat`).
  expect((await browserConfig('ssh:build-box')).partition).toBe('persist:env-box')
  expect((await browserConfig('ssh:build-box')).partition).toBe('persist:env-box')
  expect((await browserConfig(null)).partition).toBe('persist:browser')
  expect((await browserConfig(null)).partition).toBe('persist:browser')
  expect(asked).toEqual([{ route: 'ssh:build-box' }, { route: 'ssh:build-box' }, undefined])
})
