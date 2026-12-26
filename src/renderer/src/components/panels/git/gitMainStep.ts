import { copy } from '../../../../../shared/copy'
import { plainError } from '../../../utils/plainError'

// What the Changes view's main button does next, and why it cannot be pressed.
// One place decides both, so the button, its tooltip and the line beside it
// never say different things.

const words = copy.panels.gitPanel

export type SyncStep = 'pull' | 'push' | 'publish'

/**
 * What is left to do with a remote once there is nothing to commit. The
 * remote's commits come first: a push is refused until they are taken in.
 */
export function syncStep(branches: { ahead: number; behind: number; unpublished: boolean } | null): SyncStep | null {
  if (!branches) return null
  if (branches.behind > 0) return 'pull'
  if (branches.unpublished) return 'publish'
  return branches.ahead > 0 ? 'push' : null
}

/** Why a commit cannot be made yet, as what to do about it; null when it can. */
export function commitWaitsFor(state: {
  conflicts: number
  checked: number
  message: string
  drafting: boolean
}): string | null {
  if (state.conflicts > 0) return words.resolveTheConflictsFirst
  if (state.drafting) return words.waitForTheMessage
  if (state.checked === 0) return words.tickFilesToCommit
  if (!state.message.trim()) return words.writeAMessage
  return null
}

/**
 * A git failure as a sentence and, behind Show details, git's own words. Main
 * puts its reason first with git's output after a blank line; what it did not
 * recognise is git's words alone, which are no sentence for a person.
 */
export function gitFailure(message: string): { text: string; detail?: string } {
  const gap = message.indexOf('\n\n')
  const text = gap === -1 ? message : message.slice(0, gap)
  const rest = gap === -1 ? undefined : message.slice(gap).trim()
  const plain = plainError(text)
  if (!plain.detail) return { text: plain.text, ...(rest ? { detail: rest } : {}) }
  const known = GIT_REASONS.find(([pattern]) => pattern.test(message))?.[1]
  const said = plain.text === copy.utils.plainError.unknown ? words.gitCommandFailed : plain.text
  return { text: known ?? said, detail: message.trim() }
}

const GIT_REASONS: ReadonlyArray<readonly [RegExp, string]> = [
  [/would be overwritten by (?:checkout|merge)/u, words.wouldOverwriteYourChanges],
  [/is not a valid branch name/u, words.notABranchName],
  [/index\.lock/u, copy.main.gitCommitFailure.busy],
]
