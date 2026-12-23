import type React from 'react'

/**
 * What an `Input` for a password or an API key carries beside its value: what
 * is typed is hidden, and neither the browser nor a password manager fills it
 * in, checks its spelling or offers to keep it. The caller holds the value in
 * its own state alone, never in a draft or a store, and empties the box once
 * the value is sent.
 */
export const SECRET_INPUT_PROPS = {
  type: 'password',
  autoComplete: 'off',
  autoCorrect: 'off',
  autoCapitalize: 'none',
  spellCheck: false,
  'data-1p-ignore': 'true',
  'data-lpignore': 'true',
  'data-bwignore': 'true',
  'data-form-type': 'other',
} as const satisfies React.InputHTMLAttributes<HTMLInputElement> & Record<`data-${string}`, string>

/** The host of each https origin, as a person reads where a value goes. */
export const secretSiteHosts = (sites: readonly string[]): string[] =>
  sites.map((site) => site.replace(/^https:\/\//u, ''))
