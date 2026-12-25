// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'

import { hunkKey, type GitHunkView } from '../../../../shared/git/hunks'
import type { DiffFileItem } from './diffFileList'
import { useFileHunks, type FileHunksState } from './useFileHunks'

const HUNK = { side: 'unstaged', index: 0, fingerprint: 'f1', included: false } as unknown as GitHunkView
const ITEM: DiffFileItem = { path: '/Users/dev/app/a.ts', relativePath: 'a.ts', kind: 'unstaged', status: 'modified' }

let state: FileHunksState
let rerender: (revision: number) => void

function Probe({ revision }: { revision: number }) {
  state = useFileHunks({
    repoRoot: '/Users/dev/app',
    item: ITEM,
    treeRevision: revision,
    // Every completed status read ticks the revision, which reads the hunks again.
    refreshGitStatus: async () => rerender(revision + 1),
  })
  return null
}

afterEach(() => {
  delete (window as { api?: unknown }).api
})

test('git refusing a hunk stays on screen after the re-read that follows it', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const getGitFileHunks = vi.fn(async () => ({ ok: true, hunks: [HUNK], summary: { total: 1, included: 0 } }))
  const stageGitHunk = vi.fn(async (): Promise<unknown> => ({ ok: false, message: 'index.lock exists' }))
  Object.assign(window, { api: { getGitFileHunks, stageGitHunk } })
  const root = createRoot(document.createElement('div'))
  rerender = (revision) => root.render(createElement(Probe, { revision }))
  await act(async () => rerender(1))

  await act(async () => state.toggle(hunkKey(HUNK)))
  expect(getGitFileHunks).toHaveBeenCalledTimes(2)
  expect(state.error).toBe('index.lock exists')

  stageGitHunk.mockResolvedValue({ ok: true })
  await act(async () => state.toggle(hunkKey(HUNK)))
  expect(state.error).toBeNull()
  await act(async () => root.unmount())
})
