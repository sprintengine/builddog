// A chat's prompt cache as the phone says it. The reading is folded from the
// chat's events by the shared projection (`conversation-timeline`'s
// promptCache.ts), the one the desktop folds, so the phone and the desk say the
// same thing about the same conversation; this file says it.
//
// The API keeps a conversation's prefix cached for a fixed lifetime after the
// last request that touched it: five minutes by default, an hour when asked
// for. Inside that window the next message re-reads the conversation cheaply;
// past it, the whole conversation is written again at full price. For a long
// chat that is hundreds of thousands of tokens, which is why the notice above
// the composer offers a compaction while the cache is still warm.
//
// The reading is derived from events and a clock and never stored, so a chat
// whose desktop went quiet still goes cold on time.

import type { PromptCacheReading, PromptCacheTtl } from "../../../../packages/conversation-protocol/src/public";
import { autoCompactCoversReading, type CompactsByItself } from "../../../../packages/conversation-timeline/src/promptCache";
import { copy } from "../../../../src/shared/copy";

export type PromptCacheState =
  | { kind: "warm"; remainingMs: number; recacheTokens: number | null }
  | { kind: "expiring"; remainingMs: number; recacheTokens: number | null }
  | { kind: "cold"; expiredAt: number | null; recacheTokens: number | null };

// Long enough before it goes cold to act on: a five-minute cache would be
// "expiring" for most of its life, so only its last two minutes count.
const EXPIRING_WITHIN_MS: Readonly<Record<PromptCacheTtl, number>> = {
  "5m": 2 * 60_000,
  "1h": 10 * 60_000,
};
/** Below this, re-caching is cheap enough not to mention. */
export const PROMPT_CACHE_NOTICE_TOKENS = 50_000;

export function promptCacheState(
  reading: PromptCacheReading | null | undefined,
  now: number,
): PromptCacheState | null {
  if (!reading) return null;
  const { expiresAt, recacheTokens } = reading;
  if (expiresAt !== null && expiresAt > now) {
    const remainingMs = expiresAt - now;
    const window = EXPIRING_WITHIN_MS[reading.ttl ?? "1h"];
    return { kind: remainingMs <= window ? "expiring" : "warm", remainingMs, recacheTokens };
  }
  return { kind: "cold", expiredAt: expiresAt, recacheTokens };
}

/** Going or gone, and big enough that re-caching matters. An unknown size is not assumed big. */
export function promptCacheNeedsAttention(
  state: PromptCacheState | null,
): state is Exclude<PromptCacheState, { kind: "warm" }> {
  return (
    state !== null &&
    state.kind !== "warm" &&
    (state.recacheTokens ?? 0) >= PROMPT_CACHE_NOTICE_TOKENS
  );
}

// 950 → "950", 12_345 → "12.3k", 412_000 → "412k", 1_200_000 → "1.2M".
export function formatTokenCount(count: number): string {
  const value = Math.max(0, Math.round(count));
  if (value < 1000) return String(value);
  const [scaled, unit] = value < 999_500 ? [value / 1000, "k"] : [value / 1_000_000, "M"];
  return `${scaled >= 100 ? Math.round(scaled) : Number(scaled.toFixed(1))}${unit}`;
}

// "8m", or "under a minute" where the minutes have nothing to say.
function minutes(ms: number): string {
  const whole = Math.floor(Math.max(0, ms) / 60_000);
  if (whole < 1) return copy.phone.conversations.promptCache.underAMinute;
  if (whole < 60) return `${whole}m`;
  const hours = Math.floor(whole / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

/** The notice's words: the desktop's, so both surfaces say the same thing. */
export function promptCacheCopy(
  state: Exclude<PromptCacheState, { kind: "warm" }>,
  now: number,
): { label: string; detail: string } {
  const tokens =
    state.recacheTokens !== null
      ? `~${formatTokenCount(state.recacheTokens)} tokens`
      : copy.phone.conversations.promptCache.theWholeConversation;
  if (state.kind === "expiring")
    return {
      label: copy.phone.conversations.promptCache.cacheExpiresIn(minutes(state.remainingMs)),
      detail: copy.phone.conversations.promptCache.thenTheNextMessageRe(tokens),
    };
  const ago = state.expiredAt !== null && now - state.expiredAt >= 60_000 ? minutes(now - state.expiredAt) : "";
  return {
    label: ago ? copy.phone.conversations.promptCache.cacheExpiredAgo(ago) : copy.phone.conversations.promptCache.cacheCold,
    // Compacting a cold cache re-reads the conversation uncached too; what it
    // buys is every message after it.
    detail: copy.phone.conversations.promptCache.theNextMessageReSends(tokens),
  };
}

/**
 * The same reading as one line, for the composer's tray, whose one action is
 * Compact: what happens to the price of the next message, and what compacting
 * does about it. A tray has no room for the card's explanation, and "cache"
 * alone says nothing to somebody who has not met the word.
 */
export function promptCacheLine(state: Exclude<PromptCacheState, { kind: "warm" }>): string {
  const words = copy.phone.conversations.promptCache;
  const size = state.recacheTokens === null ? null : formatTokenCount(state.recacheTokens);
  return state.kind === "expiring" ? words.soonCostsMore(minutes(state.remainingMs), size) : words.nowCostsMore(size);
}

/**
 * Whether the desktop compacts the chat before this cache goes cold: Auto
 * compact is on for it there (`autoCompact` on the listed chat, read beside a
 * Claude provider), the cache is about to go, and the conversation is past
 * Auto compact's size floor. Then the tray says so instead of asking for a
 * compaction; a cache already gone reads as any other.
 */
export function promptCacheCompactsByItself(
  state: Exclude<PromptCacheState, { kind: "warm" }>,
  reading: PromptCacheReading | null | undefined,
  /** Whether Auto compact covers the chat; a project's chat compacts from a smaller size. */
  autoCompact: CompactsByItself,
): state is Extract<PromptCacheState, { kind: "expiring" }> {
  return state.kind === "expiring" && autoCompactCoversReading(reading, autoCompact);
}

/** The tray's line for it: "Auto-compacts before prompt cache expires · expires in 8m". */
export function promptCacheAutoCompactLine(state: Extract<PromptCacheState, { kind: "expiring" }>): string {
  return copy.phone.conversations.promptCache.compactsByItselfLine(minutes(state.remainingMs));
}

/** What a "Not now" is about: this reading. The next request writes a new one. */
export function promptCacheReadingKey(reading: PromptCacheReading): string {
  return `${reading.expiresAt ?? "cold"}:${reading.recacheTokens ?? ""}`;
}
