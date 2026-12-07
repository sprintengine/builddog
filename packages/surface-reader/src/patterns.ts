// The patterns that the `regex` check runs. A pattern comes from a worker, so
// it is held to a subset whose matching cannot run away: a backtracking
// matcher takes time that grows exponentially with a quantified group that
// holds a quantifier or an alternation, and polynomially with the number of
// long quantifiers in a row. A pattern outside the subset is refused when the
// message is applied, and the text that a pattern is tested against is capped.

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

type Frame = { quantifier: boolean; alternation: boolean }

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
  const frames: Frame[] = [{ quantifier: false, alternation: false }]
  let index = 0
  /** After an atom or a group: a quantifier on it, if any. */
  const quantified = (): boolean => {
    const quantifier = quantifierAt(pattern, index)
    if (!quantifier) return false
    bounds.push(quantifier.upper)
    index += quantifier.length
    return true
  }
  while (index < pattern.length) {
    const char = pattern[index]!
    if (char === '\\') {
      const next = pattern[index + 1] ?? ''
      if (/[1-9]/u.test(next) || next === 'k') return { ok: false, why: 'it refers back to a group' }
      index += 2
      if ((next === 'p' || next === 'P' || next === 'u') && pattern[index] === '{')
        index = pattern.indexOf('}', index) + 1
    } else if (char === '[') {
      index += 1
      while (index < pattern.length && pattern[index] !== ']') index += pattern[index] === '\\' ? 2 : 1
      index += 1
    } else if (char === '(') {
      if (pattern.startsWith('(?:', index)) index += 3
      else if (pattern[index + 1] === '?') return { ok: false, why: 'it looks ahead, looks behind or names a group' }
      else index += 1
      frames.push({ quantifier: false, alternation: false })
      continue
    } else if (char === ')') {
      index += 1
      const group = frames.pop()!
      const parent = frames.at(-1)!
      const repeated = quantified()
      if (repeated && (group.quantifier || group.alternation))
        return { ok: false, why: 'a repeated group holds a quantifier or an alternation' }
      parent.quantifier ||= group.quantifier || repeated
      parent.alternation ||= group.alternation
      continue
    } else if (char === '|') {
      frames.at(-1)!.alternation = true
      index += 1
      continue
    } else index += 1
    if (quantified()) frames.at(-1)!.quantifier = true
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
