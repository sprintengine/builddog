// The chat's warning that its session bills API usage rather than the
// subscription, with a way to stop seeing it. "Don't show again" is remembered
// for the key's source: someone who bills on purpose through an apiKeyHelper at
// work stops seeing it, but a key that turns up from somewhere else, such as an
// ANTHROPIC_API_KEY left in the environment, still warns. The choice lives in
// this machine's storage and is shared by every window, which the browser tells
// when another window writes it.

import { useSyncExternalStore } from 'react'
import { GhostButton } from '../../ui'
import { ComposerTrayRow } from './composerTray'
import { apiKeyBillingNotice } from '../../../../../shared/conversation/apiKeySource'
import { copy } from '../../../../../shared/copy'

const STORAGE_KEY = 'sprintengine.apiBillingNotice.hiddenSources'

function readHidden(): readonly string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : []
  } catch {
    // Blocked storage or a corrupt value reads as nothing hidden, which only
    // means the warning shows again.
    return []
  }
}

let cache: readonly string[] | null = null
const listeners = new Set<() => void>()
let followingOtherWindows = false

function snapshot(): readonly string[] {
  if (cache === null) cache = readHidden()
  return cache
}

function subscribe(listener: () => void): () => void {
  if (!followingOtherWindows && typeof window.addEventListener === 'function') {
    followingOtherWindows = true
    window.addEventListener('storage', (event) => {
      if (event.key !== STORAGE_KEY && event.key !== null) return
      cache = null
      for (const each of listeners) each()
    })
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Stop warning about sessions whose key comes from this source. */
export function hideApiBillingNotice(source: string): void {
  const current = readHidden()
  if (current.includes(source)) return
  cache = [...current, source]
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cache))
  } catch {
    // Storage refused: the warning stays hidden until the app restarts.
  }
  for (const listener of listeners) listener()
}

/** Forget every hidden source. Tests use it to start clean. */
export function resetHiddenApiBillingNotices(): void {
  cache = null
  try {
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Nothing stored to forget.
  }
  for (const listener of listeners) listener()
}

/**
 * The warning for a session that bills API usage. Nothing for a session on
 * the subscription, or for a source that the person asked not to hear about
 * again.
 */
export function ApiBillingTrayRow({ source, onDismiss }: { source: string | null; onDismiss: () => void }) {
  const hidden = useSyncExternalStore(subscribe, snapshot, snapshot)
  const notice = apiKeyBillingNotice(source)
  if (source === null || notice === null || hidden.includes(source)) return null
  return (
    <ComposerTrayRow
      tone="warn"
      summary={notice}
      onDismiss={onDismiss}
      actions={
        <GhostButton size="xs" onClick={() => hideApiBillingNotice(source)}>
          {copy.panels.agentChat.apiBillingNotice.dontShowAgain}
        </GhostButton>
      }
    >
      {notice}
    </ComposerTrayRow>
  )
}
