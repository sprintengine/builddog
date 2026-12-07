// The patterns that the `regex` check runs. A pattern comes from a worker, so
// it is held to a subset whose matching cannot run away. A backtracking
// matcher takes exponential time over a group or an alternation (`(a|aa)`
// forty times in a row ran for more than a minute on a hundred letters), so
// the subset has neither: it is literals, escapes, character classes, anchors,
// and quantifiers on a single one of these. What is left can only backtrack
// through its quantifiers, and the product of their bounds is capped, so the
// cost of a test is known before it runs. A pattern outside the subset is
// refused when the message is applied, and the tested text is capped.

export const PATTERN_LIMITS = {
  /** The longest pattern, in code points. */
  maxLength: 256,
  /** The longest text that a pattern is tested against; a longer one fails the check. */
  maxText: 2000,
  /**
   * The most ways that a pattern's quantifiers may divide the longest text:
   * the product, over the quantifiers, of one more than each one's upper
   * bound, a bound above `maxText` counting as `maxText`. Two unbounded
   * quantifiers fit; three do not, since `a*a*a*b` takes seconds on 2,000
   * letters.
   */
  maxSplits: (2000 + 1) ** 2,
} as const

/** Why a pattern is outside the subset, or its quantifiers' upper bounds. */
export type PatternReading = { ok: true; bounds: number[] } | { ok: false; why: string }

/** Reads a quantifier at `index`: its upper bound and its length, or null when there is none. */
function quantifierAt(pattern: string, index: number): { upper: number; length: number } | null {
  const char = pattern[index]
  let upper: number
  let length: number
  if (char === '*' || char === '+') [upper, length] = [Number.POSITIVE_INFINITY, 1]
  else if (char === '?') [upper, length] = [1, 1]
  else if (char === '{') {
    const match = /^\{(\d+)(,(\d*))?\}/u.exec(pattern.slice(index))
    if (!match) return null
    upper = match[2] === undefined ? Number(match[1]) : match[3] === '' ? Number.POSITIVE_INFINITY : Number(match[3])
    length = match[0].length
  } else return null
  // A lazy quantifier backtracks as much as a greedy one.
  if (pattern[index + length] === '?') length += 1
  return { upper, length }
}

/** Whether a pattern is in the subset, and if it is, its quantifiers' upper bounds. */
export function readPattern(pattern: string): PatternReading {
  if ([...pattern].length > PATTERN_LIMITS.maxLength)
    return { ok: false, why: `it is longer than ${PATTERN_LIMITS.maxLength} characters` }
  try {
    new RegExp(pattern, 'u')
  } catch {
    return { ok: false, why: 'it is not a valid regular expression' }
  }
  const bounds: number[] = []
  let index = 0
  while (index < pattern.length) {
    const char = pattern[index]!
    if (char === '\\') {
      const next = pattern[index + 1] ?? ''
      if (/[1-9]/u.test(next) || next === 'k') return { ok: false, why: 'it refers back to a group' }
      index += 2
      if ((next === 'p' || next === 'P' || next === 'u') && pattern[index] === '{')
        index = pattern.indexOf('}', index) + 1
    } else if (char === '[') {
      // A character class matches one character, whatever it holds, so `(`, `|` and `)` inside one are literals.
      index += 1
      while (index < pattern.length && pattern[index] !== ']') index += pattern[index] === '\\' ? 2 : 1
      index += 1
    } else if (char === '(' || char === ')') return { ok: false, why: 'it has a group' }
    else if (char === '|') return { ok: false, why: 'it has an alternation' }
    else index += 1
    const quantifier = quantifierAt(pattern, index)
    if (quantifier) {
      bounds.push(quantifier.upper)
      index += quantifier.length
    }
  }
  const splits = bounds.reduce((product, upper) => product * (Math.min(upper, PATTERN_LIMITS.maxText) + 1), 1)
  if (splits > PATTERN_LIMITS.maxSplits) return { ok: false, why: 'it has more than two long quantifiers' }
  return { ok: true, bounds }
}

/** What testing a pattern against a text of `length` costs the budget: the ways its quantifiers divide it. */
export function patternCost(bounds: readonly number[], length: number): number {
  const splits = bounds.reduce((product, upper) => product * (Math.min(upper, length) + 1), 1)
  return 1 + Math.floor(splits / 64)
}
