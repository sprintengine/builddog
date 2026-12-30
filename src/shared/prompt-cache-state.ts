// A chat's prompt cache as the window and the phone read it: warm, about to go
// cold, or cold. Derived from the chat's reading (prompt-cache.ts) and a clock,
// never stored, so a chat whose process went quiet still goes cold on time.

import type { PromptCacheReading, PromptCacheTtl } from './prompt-cache'

export type PromptCacheState =
  | { kind: 'warm'; remainingMs: number; recacheTokens: number | null }
  | { kind: 'expiring'; remainingMs: number; recacheTokens: number | null }
  | { kind: 'cold'; expiredAt: number | null; recacheTokens: number | null }

// How long before it goes cold a cache counts as expiring: long enough to act
// on. A five-minute cache is expiring for most of its life, so it is only
// called out in its last two minutes; an hour's cache gets ten.
export const EXPIRING_WITHIN_MS: Readonly<Record<PromptCacheTtl, number>> = {
  '5m': 2 * 60_000,
  '1h': 10 * 60_000,
}

/**
 * Below this, re-caching a conversation is cheap enough not to mention. The
 * point of the marks is the session a cold resume would cost hundreds of
 * thousands of tokens, not every short chat in the sidebar.
 */
export const PROMPT_CACHE_NOTICE_TOKENS = 50_000

export function promptCacheState(reading: PromptCacheReading | null | undefined, now: number): PromptCacheState | null {
  if (!reading) return null
  const { expiresAt, recacheTokens } = reading
  if (expiresAt !== null && expiresAt > now) {
    const remainingMs = expiresAt - now
    const window = EXPIRING_WITHIN_MS[reading.ttl ?? '1h']
    return { kind: remainingMs <= window ? 'expiring' : 'warm', remainingMs, recacheTokens }
  }
  return { kind: 'cold', expiredAt: expiresAt, recacheTokens }
}

/**
 * Whether the cache is worth a mark: it is going or gone, and the conversation
 * is big enough that re-caching it matters. A size the source has not reported
 * yet (right after a compaction) is not assumed big.
 */
export function promptCacheNeedsAttention(
  state: PromptCacheState | null,
): state is Exclude<PromptCacheState, { kind: 'warm' }> {
  return state !== null && state.kind !== 'warm' && (state.recacheTokens ?? 0) >= PROMPT_CACHE_NOTICE_TOKENS
}
