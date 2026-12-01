// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test } from 'vitest'

import type { PromptCacheReading } from '../../../../shared/prompt-cache'
import type { WorkspaceId } from '../../../../shared/workspace'
import { usePairedAutoCompactStore } from './chatAutoCompact'
import { ChatPromptCacheMark, PromptCacheMark } from './PromptCacheMark'

// The compact mark on a chat's sidebar line and tab: warn ink while its cache
// is about to go cold, blue and saying so when the chat compacts by itself
// first, quiet once it has gone cold either way.

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const expiring = (recacheTokens = 310_000): PromptCacheReading => ({
  ttl: '1h',
  expiresAt: Date.now() + 8 * 60_000 + 30_000,
  recacheTokens,
})
const cold: PromptCacheReading = { ttl: '1h', expiresAt: Date.now() - 2 * 60 * 60_000, recacheTokens: 310_000 }

function mark(reading: PromptCacheReading, autoCompact?: boolean) {
  act(() => root.render(<PromptCacheMark reading={reading} working={false} autoCompact={autoCompact} />))
  return host.querySelector<HTMLElement>('[role="img"]')
}

test('Auto compact off: the yellow warning, unchanged', () => {
  const drawn = mark(expiring(), false)
  expect(drawn?.dataset.tone).toBe('warn')
  expect(drawn?.className).toContain('--tone-warn')
  expect(drawn?.getAttribute('aria-label')).toMatch(/^Cache expires in 8m\. Then the next message re-sends/)
})

test('Auto compact on: blue, saying it compacts by itself and when the cache goes', () => {
  const drawn = mark(expiring(), true)
  expect(drawn?.dataset.tone).toBe('auto')
  expect(drawn?.className).toContain('--tone-info')
  expect(drawn?.getAttribute('aria-label')).toBe(
    'Compacts by itself before the cache goes cold. Cache expires in 8m. Auto compact is on for this chat.',
  )
  expect(drawn?.getAttribute('title')).toBe(
    'Compacts by itself before the cache goes cold\nCache expires in 8m. Auto compact is on for this chat.',
  )
})

test('Auto compact on, but too small for it to take: still the warning', () => {
  expect(mark(expiring(80_000), true)?.dataset.tone).toBe('warn')
})

test('gone cold: the quiet cold mark whether or not Auto compact is on', () => {
  for (const autoCompact of [true, false]) {
    const drawn = mark(cold, autoCompact)
    expect(drawn?.dataset.tone).toBe('cold')
    expect(drawn?.className).toContain('--text-subtle')
    expect(drawn?.getAttribute('aria-label')).toMatch(/^Cache expired 2h ago\./)
  }
})

test('another machine’s chat open by its address takes that machine’s Auto compact, as its composer notice reads it', () => {
  // No record here stands for it: its layer is its view, and its word is the
  // one the sidebar published from that machine's list.
  const layer = 'view:paired:chat-1' as WorkspaceId
  const tab = () => {
    act(() =>
      root.render(
        <ChatPromptCacheMark reading={expiring()} working={false} workspaceId={layer} providerId="claude-agent" />,
      ),
    )
    return host.querySelector<HTMLElement>('[role="img"]')
  }
  act(() => usePairedAutoCompactStore.getState().publish(new Map([[layer, true]])))
  expect(tab()?.dataset.tone).toBe('auto')
  act(() => usePairedAutoCompactStore.getState().publish(new Map([[layer, false]])))
  expect(tab()?.dataset.tone).toBe('warn')
  act(() => usePairedAutoCompactStore.getState().publish(new Map()))
})
