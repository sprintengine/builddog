import type { Session } from 'electron'

import { machinePolicy } from '../server/policy/machine-policy'
import { policyAllows, policySpellcheckDictionaryUrl } from '../shared/policy/policy-limits'

// The spellchecker under the managed policy (docs/managed-policy.md).
//
// On Windows and Linux, Chromium downloads its spelling dictionaries from a
// Google server the first time that a window needs them. macOS uses the
// system's own spellchecker and downloads nothing. A policy can turn the
// spellchecker off in every window, or name an internal copy of the
// dictionaries to download them from instead.

/** Whether the app's windows check spelling. Read when each window is made. */
export function spellcheckAllowed(): boolean {
  return policyAllows(machinePolicy(), 'spellcheck')
}

/**
 * Hold a session's spellchecker to the policy. It runs before the first
 * window opens, because Chromium reads the download address once, when the
 * spellchecker first starts.
 */
export function applySpellcheckPolicy(
  session: Pick<Session, 'setSpellCheckerEnabled' | 'setSpellCheckerDictionaryDownloadURL'>,
): void {
  const policy = machinePolicy()
  if (!policy) return
  const url = policySpellcheckDictionaryUrl(policy)
  if (url) session.setSpellCheckerDictionaryDownloadURL(url.endsWith('/') ? url : `${url}/`)
  if (!policyAllows(policy, 'spellcheck')) session.setSpellCheckerEnabled(false)
}
