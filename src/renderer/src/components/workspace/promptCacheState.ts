// What a session's prompt cache (shared/prompt-cache-state.ts) means for the next
// message, in the window's words, and when its mark has to be drawn again.

import { formatRelativeMs } from '../../utils/relativeTime'
import { formatTokenCount } from '../../utils/tokenFormat'
import {
  autoCompactCoversReading,
  type CompactsByItself,
  type PromptCacheReading,
} from '../../../../shared/prompt-cache'
import {
  EXPIRING_WITHIN_MS,
  PROMPT_CACHE_NOTICE_TOKENS,
  promptCacheState,
  type PromptCacheState,
} from '../../../../shared/prompt-cache-state'
import { copy } from '../../../../shared/copy'

export {
  PROMPT_CACHE_NOTICE_TOKENS,
  promptCacheNeedsAttention,
  promptCacheState,
} from '../../../../shared/prompt-cache-state'

/**
 * What a mark's clock has to do for it to stay right, from now on:
 * - `still`: nothing it draws can change with time. The agent is working, the
 *   conversation is too small to mark, or it is cold where cold is not shown.
 * - `wake`: warm, so nothing is drawn until the cache starts to expire at `at`.
 * - `tick`: it is drawn, and its words move with the clock.
 */
export type PromptCacheMarkClock = { kind: 'still' } | { kind: 'wake'; at: number } | { kind: 'tick' }

export function promptCacheMarkClock(
  reading: PromptCacheReading | null | undefined,
  working: boolean,
  includeCold: boolean,
  now: number,
): PromptCacheMarkClock {
  if (!reading || working || (reading.recacheTokens ?? 0) < PROMPT_CACHE_NOTICE_TOKENS) return { kind: 'still' }
  const state = promptCacheState(reading, now)
  if (state?.kind === 'warm' && reading.expiresAt !== null) {
    return { kind: 'wake', at: reading.expiresAt - EXPIRING_WITHIN_MS[reading.ttl ?? '1h'] }
  }
  if (state?.kind === 'cold' && !includeCold) return { kind: 'still' }
  return { kind: 'tick' }
}

/**
 * How a drawn mark reads:
 * - `auto`: about to go cold on a chat that compacts by itself first (Auto
 *   compact on for it, and the conversation past Auto compact's size floor).
 *   Nothing needs doing, so it is blue, not a warning.
 * - `warn`: about to go cold, and nothing will compact it unless asked.
 * - `cold`: gone. A chat that compacts by itself should not get here, so one
 *   that did reads as any other cold chat.
 */
export type PromptCacheMarkTone = 'auto' | 'warn' | 'cold'

export function promptCacheMarkTone(
  state: Exclude<PromptCacheState, { kind: 'warm' }>,
  reading: PromptCacheReading | null | undefined,
  autoCompact: CompactsByItself,
): PromptCacheMarkTone {
  if (state.kind === 'cold') return 'cold'
  return autoCompactCoversReading(reading, autoCompact) ? 'auto' : 'warn'
}

// "8m", or "under a minute" where the short form has nothing to say.
function span(ms: number): string {
  return formatRelativeMs(0, ms) || copy.workspace.promptCacheState.underAMinute
}

/**
 * The words for a cache state: a short `label` for a tooltip's first line or a
 * card's status, and a `detail` sentence saying what it means for the next
 * message and what compacting buys.
 */
export function promptCacheCopy(state: PromptCacheState, now: number): { label: string; detail: string } {
  const tokens =
    state.recacheTokens !== null
      ? copy.workspace.promptCacheState.aboutTokens(formatTokenCount(state.recacheTokens))
      : copy.workspace.promptCacheState.theWholeConversation
  if (state.kind === 'warm') {
    return {
      label: copy.workspace.promptCacheState.cacheWarmLeft(span(state.remainingMs)),
      detail: copy.workspace.promptCacheState.theNextMessageReadsFrom(span(state.remainingMs)),
    }
  }
  if (state.kind === 'expiring') {
    return {
      label: copy.workspace.promptCacheState.cacheExpiresIn(span(state.remainingMs)),
      detail: copy.workspace.promptCacheState.thenTheNextMessageRe(tokens),
    }
  }
  const ago = state.expiredAt !== null ? formatRelativeMs(state.expiredAt, now) : ''
  return {
    label: ago ? copy.workspace.promptCacheState.cacheExpiredAgo(ago) : copy.workspace.promptCacheState.cacheCold,
    // Compacting a cold cache re-reads the conversation uncached too; what it
    // buys is every message after it.
    detail: copy.workspace.promptCacheState.theNextMessageReSends(tokens),
  }
}

/** The words for a cache about to go cold on a chat that compacts by itself first: what will happen, and when the cache goes. */
export function promptCacheAutoCompactCopy(state: Extract<PromptCacheState, { kind: 'expiring' }>): {
  label: string
  detail: string
} {
  return {
    label: copy.workspace.promptCacheState.compactsByItself,
    detail: copy.workspace.promptCacheState.autoCompactIsOn(span(state.remainingMs)),
  }
}

/** The composer tray's one line for the same: no tokens at stake, since none will be re-read. */
export function promptCacheAutoCompactNoticeLine(state: Extract<PromptCacheState, { kind: 'expiring' }>): string {
  return copy.workspace.promptCacheState.compactsByItselfLine(span(state.remainingMs))
}

/**
 * The composer tray's one line for a cache that needs attention: when it goes
 * or went cold, and how much of the conversation that puts at stake — still
 * cached while it is expiring, uncached once it is gone.
 */
export function promptCacheNoticeLine(state: Exclude<PromptCacheState, { kind: 'warm' }>, now: number): string {
  const { label } = promptCacheCopy(state, now)
  if (state.recacheTokens === null) return label
  const tokens = `~${formatTokenCount(state.recacheTokens)} tokens`
  return `${label} · ${tokens} ${state.kind === 'cold' ? 'uncached' : 'cached'}`
}
