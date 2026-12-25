// @vitest-environment jsdom
import assert from 'node:assert/strict'
import React, { act } from 'react'
import { test } from 'vitest'

import { installRenderCounter } from '../../../../../tests/render-counter'

// The graph draws two hundred commits to a page, each with its own menu. The
// pointer crossing it traces one line of history: the lanes redraw, and the
// rows must not.

const counter = installRenderCounter()
const { createRoot } = await import('react-dom/client')
const { GitGraphView } = await import('./GitGraphView')

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const commit = (hash: string, parents: string[]) => ({
  hash,
  shortHash: hash,
  parents,
  refs: [],
  subject: `Commit ${hash}`,
  author: 'Dev',
  date: 'today',
  commitWebUrl: null,
})

test('pointing at a commit traces its history without re-rendering the rows', async () => {
  const snapshot = {
    commits: [commit('side', ['base']), commit('head', ['base']), commit('base', [])],
    refs: [],
    headHash: 'head',
    detached: false,
    totalCount: 3,
    hasMore: false,
  }
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () =>
    root.render(
      <GitGraphView
        state={{ status: 'ready', snapshot: snapshot as never }}
        currentBranch="main"
        detachedReturnBranch={null}
        actions={{} as never}
        onReturnToBranch={() => {}}
        onLoadMore={() => {}}
        loadingMore={false}
        onRetry={() => {}}
      />,
    ),
  )
  const dimmed = () => host.querySelectorAll('circle[opacity="0.3"]').length
  assert.equal(dimmed(), 0)
  assert.equal(counter.renders('GitGraphCommitRow'), 3)

  counter.reset()
  const row = host.querySelector<HTMLElement>('[aria-label*="Commit side"]')
  await act(async () => row?.focus())
  assert.equal(dimmed(), 2, 'the commit off the traced line fades, ring and dot')
  assert.equal(counter.renders('GitGraphCommitRow'), 0)

  await act(async () => root.unmount())
  host.remove()
})
