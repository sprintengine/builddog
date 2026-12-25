// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'

const following = new Set<object>()
const follow = () => {
  const watch = {}
  following.add(watch)
  return () => void following.delete(watch)
}
vi.mock('../studio/git', () => ({
  gitApi: {
    getGitRepoRoot: async (path: string) => path,
    getGitStatus: async (repoRoot: string) => ({ repoRoot, files: {} }),
    watchGitCheckout: follow,
  },
}))
vi.mock('../studio/files', () => ({ filesApi: { watchPath: async () => async () => undefined } }))

const { useGitStatus } = await import('./useGitStatus')

test('a refresh that lands after the last view closed does not follow the repository again', async () => {
  let refresh: () => Promise<void> = async () => undefined
  function Probe() {
    refresh = useGitStatus('/Users/dev/repo').refresh
    return null
  }
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<Probe />))
  expect(following.size).toBe(1)
  act(() => root.unmount())
  expect(following.size).toBe(0)

  await refresh()
  expect(following.size).toBe(0)
})
