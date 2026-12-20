// The `chat.effort.cycle` step: the next of the provider's effort levels, then
// back to its own default (undefined) after the last, so the cycle always
// passes through "let the CLI decide".
export function nextConversationEffort(levels: readonly string[], current?: string): string | undefined {
  if (!levels.length) return undefined
  return levels[(levels.indexOf(current ?? '') + 1) % (levels.length + 1)]
}

/**
 * The `chat.effort.raise` and `.lower` step: the next level up or down,
 * stopping at either end. The CLI's own default (no level set) counts as the
 * middle of its levels, since it is neither the least nor the most. Null when
 * there is no step to take.
 */
export function steppedConversationEffort(
  levels: readonly string[],
  current: string | undefined,
  direction: -1 | 1,
): string | null {
  if (!levels.length) return null
  const at = current === undefined ? -1 : levels.indexOf(current)
  const from = at === -1 ? Math.floor((levels.length - 1) / 2) : at
  const next = Math.min(levels.length - 1, Math.max(0, from + direction))
  if (at !== -1 && next === at) return null
  return levels[next] ?? null
}
