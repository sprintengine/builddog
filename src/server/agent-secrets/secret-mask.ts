import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'

import { redactSecret } from '../../main/module-host/broker-http'
import { secretSpellings } from '../../main/module-host/secret-request'

// The exact values that people handed this server's agents, so that a chat's
// record never holds one that a command printed. It masks BuildDog's own copy
// alone: once a command prints a value, the agent's CLI and its model have it.
//
// A value stays here until the server stops, also once it is forgotten, since
// a command that read it earlier can still print it.

/** A shorter value is not masked: it would match ordinary words. */
export const MASKED_FROM_CHARS = 8

export type SecretMask = {
  add(value: string): void
  /** `text` without any of the values. */
  text(text: string): string
  /** `value` with every string in it masked; the same object when nothing was. */
  deep<T>(value: T): T
  /**
   * How many characters at the end of `text` may be the start of a value whose
   * rest is still to come: what a stream holds back until its next piece.
   */
  undecided(text: string): number
  readonly empty: boolean
}

/**
 * Whether a value that was saved as a secret is worth taking out of a chat.
 * Many are ordinary settings, which would leave holes all over it. A path
 * counts as one only when it is on this disk, since a random key can start
 * with a slash, and an address only when it is a host alone, since a webhook's
 * secret is in its path.
 */
async function worthMasking(value: string): Promise<boolean> {
  if (/^https?:\/\/[^\s/\\?#@]+\/?$/iu.test(value) && URL.canParse(value)) return false
  if (!isAbsolute(value)) return true
  return stat(value).then(
    () => false,
    () => true,
  )
}

/** Masks the values that a person saved for a server or an agent, but for the ordinary settings among them. */
export async function maskSavedValues(mask: Pick<SecretMask, 'add'>, values: readonly string[]): Promise<void> {
  for (const value of values) if (await worthMasking(value)) mask.add(value)
}

export function createSecretMask(): SecretMask {
  // Longest first, so that a value that holds another is masked whole.
  let spellings: string[] = []

  const maskText = (text: string): string => spellings.reduce(redactSecret, text)

  function maskDeep(value: unknown): unknown {
    if (typeof value === 'string') return maskText(value)
    if (Array.isArray(value)) {
      const next = value.map(maskDeep)
      return next.some((each, index) => each !== value[index]) ? next : value
    }
    if (value === null || typeof value !== 'object') return value
    const entries = Object.entries(value).map(([key, each]) => [key, maskDeep(each)] as const)
    return entries.some(([key, each]) => each !== (value as Record<string, unknown>)[key])
      ? Object.fromEntries(entries)
      : value
  }

  return {
    get empty() {
      return spellings.length === 0
    },
    add(value) {
      if (value.length < MASKED_FROM_CHARS) return
      spellings = [...new Set([...spellings, ...secretSpellings(value)])].sort((a, b) => b.length - a.length)
    },
    text: maskText,
    deep: <T>(value: T): T => (spellings.length === 0 ? value : (maskDeep(value) as T)),
    undecided(text) {
      let held = 0
      for (const spelling of spellings) {
        for (let length = Math.min(spelling.length - 1, text.length); length > held; length -= 1) {
          if (text.endsWith(spelling.slice(0, length))) {
            held = length
            break
          }
        }
      }
      return held
    },
  }
}
