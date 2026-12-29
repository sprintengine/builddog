// A session's prompt cache, as the agent CLI last reported it.
//
// The API keeps a conversation's prefix cached for a fixed lifetime after the
// last request that wrote or read it: five minutes by default, an hour when
// asked for (Claude Code asks for an hour on a Pro or Max subscription). Inside
// that window the next message re-reads the whole conversation at a tenth of
// the input price or less; past it, the next message writes the whole
// conversation to the cache again at full price or more. For a long session
// that is hundreds of thousands of tokens, so an idle session's cache is worth
// showing — and worth compacting before it goes cold.
//
// Two sources fill it:
//   * a terminal agent's own status line: Claude Code hands its status-line
//     command a `prompt_cache` object (warm, ttl, expires_at, and the tokens a
//     cold resume re-caches), which the status-line forwarder passes on;
//   * a chat agent's provider, which reads each API request's usage as it
//     starts: its size, and whether the cache it wrote lives for five minutes
//     or an hour.
//
// Every surface derives warm / expiring / cold from this reading and a clock,
// so a session whose process has since gone quiet — suspended, or parked
// across a restart — still goes cold on time.

import { movesToAnotherAgent } from './protocol.js'
import type { PromptCacheReading, PromptCacheTtl } from './protocol.js'

export type { PromptCacheReading, PromptCacheTtl }

const PROMPT_CACHE_TTL_MS: Readonly<Record<PromptCacheTtl, number>> = {
  '5m': 5 * 60_000,
  '1h': 60 * 60_000,
}

// Far past any real context window, so every number off an untrusted source
// (the agent-state socket, a sidecar on disk, a transcript) is bounded.
const MAX_RECACHE_TOKENS = 100_000_000
// An expiry more than a day past its reading is not a cache lifetime.
const MAX_EXPIRY_AHEAD_MS = 24 * 60 * 60_000

/**
 * A reading from untrusted input, field by field, or null when it is not a
 * reading at all. `now` bounds the expiry: a cache cannot outlive its longest
 * lifetime by more than a day.
 *
 * A reading whose fields are all null IS a reading — nothing cached, nothing
 * known about the conversation's size (a fresh one after `/clear`) — and it
 * must replace the last one rather than leave that one's size standing.
 * Only something with none of the fields at all is not a reading.
 */
export function parsePromptCacheReading(raw: unknown, now = Date.now()): PromptCacheReading | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const candidate = raw as Record<string, unknown>
  const ttl = candidate.ttl === '5m' || candidate.ttl === '1h' ? candidate.ttl : null
  const expiresAt =
    typeof candidate.expiresAt === 'number' &&
    Number.isFinite(candidate.expiresAt) &&
    candidate.expiresAt > 0 &&
    candidate.expiresAt <= now + MAX_EXPIRY_AHEAD_MS
      ? Math.floor(candidate.expiresAt)
      : null
  const recacheTokens =
    typeof candidate.recacheTokens === 'number' &&
    Number.isFinite(candidate.recacheTokens) &&
    candidate.recacheTokens >= 0
      ? Math.min(Math.floor(candidate.recacheTokens), MAX_RECACHE_TOKENS)
      : null
  if (!('ttl' in candidate) && !('expiresAt' in candidate) && !('recacheTokens' in candidate)) return null
  return { ttl, expiresAt, recacheTokens }
}

/**
 * Auto compact's size floor: below it a cold resume is cheaper than a warm
 * compaction is worth, so a chat with Auto compact on is left alone. An
 * absolute count, since windows are 1M. The runner (main's
 * conversation-auto-compact.ts) skips a smaller chat, and the marks that say a
 * chat compacts by itself read the same floor so they never promise one it
 * will not get.
 */
export const AUTO_COMPACT_MIN_TOKENS = 100_000

/**
 * The same for the chat of a project, which lives as long as the project does
 * and is given its notes and its threads again after each compaction, so less
 * is lost with one. For an hour's cache alone: one of five minutes would be
 * compacted between two messages of the same talk.
 */
export const PROJECT_AUTO_COMPACT_MIN_TOKENS = 50_000

/** Whether a chat compacts by itself: not, by the ordinary rules, or by those of a project's chat. */
export type CompactsByItself = boolean | 'project'

/** Auto compact's size floor for a chat whose cache lives this long. */
export function autoCompactFloor(compacts: CompactsByItself, ttl: PromptCacheTtl): number {
  return compacts === 'project' && ttl === '1h' ? PROJECT_AUTO_COMPACT_MIN_TOKENS : AUTO_COMPACT_MIN_TOKENS
}

/**
 * Whether Auto compact, switched on for a chat, would compact it before this
 * reading's cache goes cold: something is cached, with a lifetime to count
 * down, and the conversation is past the size floor. What the chat itself is
 * (a Claude chat, not settled, Auto compact on, a project's) is the caller's to know.
 */
export function autoCompactCoversReading(
  reading: PromptCacheReading | null | undefined,
  compacts: CompactsByItself = true,
): boolean {
  return (
    compacts !== false &&
    !!reading &&
    reading.ttl !== null &&
    reading.expiresAt !== null &&
    (reading.recacheTokens ?? 0) >= autoCompactFloor(compacts, reading.ttl)
  )
}

/**
 * Fold one conversation event into a chat's prompt-cache reading. A provider's
 * per-request report (`usage_updated.promptCache`: the lifetime, whether
 * anything was cached, the conversation's size) goes cold one lifetime after
 * the event, read off the event's own time so a replayed transcript restores
 * when it really went cold. Main's runtime and the chat's projection both fold
 * with this, so the summary and the view never disagree.
 */
export function applyPromptCacheEvent(
  previous: PromptCacheReading | null,
  event: { type: string; createdAt: number; payload?: Record<string, unknown> },
): PromptCacheReading | null {
  if (event.type === 'usage_updated') {
    const report = event.payload?.promptCache
    if (!report || typeof report !== 'object') return previous
    const { ttl: rawTtl, cached, recacheTokens } = report as Record<string, unknown>
    // A request that only reads says nothing of the lifetime: the one the last
    // write reported stands (the provider's own memory of it starts empty
    // after a restart; the replayed reading does not). Never reported at all,
    // it is the API's default, five minutes — the shorter guess, so a cache is
    // never shown warm after it has gone.
    const reported = rawTtl === '5m' || rawTtl === '1h' ? rawTtl : null
    const ttl = reported ?? previous?.ttl ?? (cached === true ? '5m' : null)
    return (
      parsePromptCacheReading(
        {
          ttl,
          expiresAt: cached === true && ttl ? event.createdAt + PROMPT_CACHE_TTL_MS[ttl] : null,
          recacheTokens,
        },
        event.createdAt,
      ) ?? previous
    )
  }
  // A compaction rewrites the conversation. Its size is not known until the
  // next request reports it — the summary's count leaves out the system prompt
  // and tools that request re-sends — which is what Claude Code's own status
  // line says too, so a compacted session is not offered compacting again.
  if (event.type === 'context_compacted' && previous) {
    return { ttl: previous.ttl, expiresAt: null, recacheTokens: null }
  }
  // Another agent keeps a cache of its own, or none.
  if (movesToAnotherAgent(event)) return null
  // A handoff lets the session go: the next message starts a new one, which
  // caches nothing of the old, and its size is the new session's first
  // request's to say.
  if (event.type === 'context_handed_off' && previous) {
    return { ttl: previous.ttl, expiresAt: null, recacheTokens: null }
  }
  // A `/compact` the CLI turned down for having nothing to compact says the
  // session it holds is empty, whatever the last reading said it would cost
  // to send: offering Compact again would only be turned down again.
  if (
    event.type === 'command_output' &&
    previous &&
    event.payload?.command === 'compact' &&
    /not enough messages to compact/iu.test(String(event.payload?.output ?? ''))
  ) {
    return { ttl: previous.ttl, expiresAt: null, recacheTokens: null }
  }
  return previous
}

export function samePromptCacheReading(
  a: PromptCacheReading | null | undefined,
  b: PromptCacheReading | null | undefined,
) {
  if (!a || !b) return !a && !b
  return a.ttl === b.ttl && a.expiresAt === b.expiresAt && a.recacheTokens === b.recacheTokens
}
