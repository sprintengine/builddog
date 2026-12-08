// What a watched pull request is waiting on, in the words every surface uses:
// the sidebar's chat line, the conversation strip's pull request item and its
// tooltip. One module, so the line and the strip never disagree about what a
// watch is doing.
//
// A watch is an agent babysitting its pull request (`pull_request.watch`): the
// Studio reads it every couple of minutes and wakes the chat when something
// needs it. The words say what it waits on, most pressing first, and never
// with a dot: "Checks failed", "Behind main", "Waiting for review".

import type {
  StudioPullRequestWatch,
  StudioPullRequestWatchWaitingOn,
} from '../../../packages/studio-protocol/src/public'
import { copy } from '../copy'

const words = copy.shared.git.pullRequestWatch

export type PullRequestWatchView = StudioPullRequestWatch
export type PullRequestWatchWaitingOn = StudioPullRequestWatchWaitingOn

/** Whether the words are about something going wrong, which a surface may ink in the danger tone. */
export function pullRequestWatchIsTrouble(view: PullRequestWatchView): boolean {
  return view.waitingOn === 'checks-failed' || view.waitingOn === 'conflicts'
}

/**
 * The short words: "Watching · checks running", "Checks failed", "Behind
 * main", "Approved · merging when green". What a line or a button says.
 */
export function pullRequestWatchWords(view: PullRequestWatchView): string {
  if (view.waiting) return words.watchWaiting
  const base = view.base?.trim()
  switch (view.waitingOn) {
    case 'checks':
      if (view.approved) return view.autoMerge ? words.approvedMergingWhenGreen : words.approvedChecksRunning
      return words.watchingChecksRunning
    case 'checks-failed':
      return view.failedChecks && view.failedChecks > 1 ? words.checksFailed(view.failedChecks) : words.checkFailed
    case 'behind':
      return words.behind(base)
    case 'conflicts':
      return words.conflictsWith(base)
    case 'changes-requested':
      return words.changesRequested
    case 'review':
      return words.waitingForReview
    case 'merge':
      if (view.autoMerge) return view.approved ? words.approvedMerging : words.merging
      return view.approved ? words.approvedReadyToMerge : words.readyToMerge
    default:
      // `first-read`, and a word a newer Studio sends that this build does not know.
      return words.watching
  }
}

/**
 * The sentence a tooltip and a spoken label carry: what the watch is and what
 * happens next, so the short words are never the only explanation.
 */
export function pullRequestWatchSentence(view: PullRequestWatchView): string {
  const wakes = words.theAgentIsWoken
  if (view.waiting) return words.theWatchIsWaiting(view.waiting)
  switch (view.waitingOn) {
    case 'checks':
      return words.watchingWhileChecksRun(wakes)
    case 'checks-failed':
      return words.watchingCheckFailed
    case 'behind':
    case 'conflicts':
      return words.watchingBranchNeedsBase(view.base?.trim())
    case 'changes-requested':
      return words.watchingChangesRequested
    case 'review':
      return words.watchingUntilReviewed(wakes)
    case 'merge':
      return view.autoMerge ? words.watchingAutoMerge : words.watchingReadyToMerge
    default:
      return words.watchingIt(wakes)
  }
}
