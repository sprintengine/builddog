// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'

// The compare window reads both sides each time it is asked to: when it opens,
// and again each time Compare is pressed while it is open.

const asked = vi.hoisted(() => ({ count: 0 }))

vi.mock('../../studio/environmentStudio', async (original) => ({
  ...(await original<typeof import('../../studio/environmentStudio')>()),
  holdEnvironmentStudio: () => ({
    client: Promise.resolve({
      request: async () => {
        asked.count += 1
        return { files: [{ path: 'CLAUDE.md', mine: `mine ${asked.count}\n`, theirs: 'theirs\n' }] }
      },
    }),
    release: () => undefined,
  }),
}))
vi.mock('../editor/MonacoEditor', () => ({
  DiffEditor: ({ original }: { original: string }) => <pre data-testid="diff">{original}</pre>,
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
;(window as unknown as { api: unknown }).api = { platform: 'darwin', windowClose: async () => undefined }

const { default: SetupCompareWindow } = await import('./SetupCompareWindow')

test('pressing Compare again while the window is open reads both sides again', async () => {
  const request = JSON.stringify({
    target: { route: 'local', name: '' },
    item: 'setup:claude-code',
    machineName: 'build-box',
  })
  const host = document.createElement('div')
  const root = createRoot(host)
  await act(async () => root.render(<SetupCompareWindow request={request} nonce={0} />))
  expect(host.querySelector('[data-testid="diff"]')?.textContent).toBe('mine 1\n')
  // The same request again, as a second press of Compare sends it.
  await act(async () => root.render(<SetupCompareWindow request={request} nonce={1} />))
  expect(asked.count).toBe(2)
  expect(host.querySelector('[data-testid="diff"]')?.textContent).toBe('mine 2\n')
  act(() => root.unmount())
})
