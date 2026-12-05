// The one status line under a source's head: what the last Sync did, and
// whether the listing below is all of the source.
//
// It replaces a stack of amber notices, one per fact, that a single Sync of
// the official marketplace could grow to three: "Synced · 62 new skills" in
// warning colours, then a count of plugins not read, then a count of plugins
// read in part. A sync that worked is not a warning, and three cards saying
// one thing ("some of this listing is missing") is two cards too many. So the
// line holds at most two clauses: the outcome of the press in neutral ink, and
// one summary of what is missing, with the causes behind a Details toggle and
// the one action that helps beside it.
//
// The causes come from the scan's own read states (`PluginReadState`):
//
//   pending, offline       GitHub stopped answering, so the pass halted. Sync
//                          resumes it; opening a plugin reads that one.
//   pending, rate-limited  GitHub's limit ran out. Sync after it resets, or a
//                          token (API path) or git raises it.
//   pending, budget        The pass read as many repositories as it may. Sync
//                          reads the next batch; a token or git lifts the cap.
//   partial                Files the tree listed did not arrive. Such a plugin
//                          cannot be installed (its hooks may be unknown), and
//                          a retry usually finishes it.
//   unreadable             The repository is gone, private, refused or too
//                          big. Nothing here fixes that; the plugin's own page
//                          says which.
//
// Nothing retries on its own: a scan runs when a source is added or synced,
// and when one plugin is opened. So the action is Sync, offered as "Try
// again", unless a setting is the better fix.

import { copy } from '../../../../../../../shared/copy'
import {
  linkedPluginRemedy,
  summariseLinkedPlugins,
  type ScanResult,
  type SkillRepoTransport,
} from '../../../../../../../shared/skills'

const words = copy.workspace.globalSurface.extensions.catalogue.sourceStatus

/** What a press of Sync, or of Check for updates, said back. */
export type SourceOutcome = { text: string; tone: 'info' | 'warn' }

export type SourceStatusAction = 'retry' | 'github-settings'

/** What is missing from the listing, said once. */
export type SourceShortfall = {
  /** The collapsed line. */
  summary: string
  /** One sentence per cause, shown when the line is expanded. */
  details: string[]
  /** The one control beside the line, or null when nothing here helps. */
  action: SourceStatusAction | null
}

export type SourceStatus = {
  outcome: SourceOutcome | null
  shortfall: SourceShortfall | null
}

export type SourceStatusInput = {
  outcome: SourceOutcome | null
  scan: Pick<ScanResult, 'plugins' | 'bundled'> | null
  /**
   * Null while the answer is on its way: the shortfall holds its tongue until
   * it lands rather than telling somebody to add a token they already added.
   */
  tokenConfigured: boolean | null
  transport: SkillRepoTransport
  gitInstalled: boolean
}

/** The line, or null when there is nothing to say. */
export function sourceStatus(input: SourceStatusInput): SourceStatus | null {
  const tokenConfigured = input.tokenConfigured
  const shortfall = tokenConfigured === null ? null : scanShortfall({ ...input, tokenConfigured })
  if (!input.outcome && !shortfall) return null
  return { outcome: input.outcome, shortfall }
}

function scanShortfall(input: SourceStatusInput & { tokenConfigured: boolean }): SourceShortfall | null {
  const scan = input.scan
  if (!scan) return null
  const linked = summariseLinkedPlugins(scan)
  const { offline, rateLimited, budget } = linked.pendingReasons
  const remedy = linkedPluginRemedy(input.tokenConfigured, input.transport, input.gitInstalled)
  const unreadable = linked.unreadable - linked.partial

  const details: string[] = []
  // A listing that is the build's own copy rather than a read of the
  // repository. "Could not be read", not "the network was down": the fallback
  // also fires on an anonymous rate limit with the network fine, and a line
  // naming a cause it does not know sends someone to check their wifi.
  if (scan.bundled === true) details.push(words.bundledCopyWhy)
  if (offline > 0) details.push(words.offline(offline))
  if (rateLimited > 0) {
    details.push(
      remedy === 'github-token'
        ? words.rateLimitedToken(rateLimited)
        : remedy === 'install-git'
          ? words.rateLimitedGit(rateLimited)
          : words.rateLimitedWait(rateLimited),
    )
  }
  if (budget > 0) {
    details.push(
      remedy === 'github-token'
        ? words.leftForToken(budget)
        : remedy === 'install-git'
          ? words.leftForGit(budget)
          : words.leftForSync(budget),
    )
  }
  if (linked.partial > 0) details.push(words.partial(linked.partial))
  if (unreadable > 0) details.push(words.unreadable(unreadable))
  // Opening a plugin reads its one repository, whatever stopped the pass.
  if (linked.pending > 0) details.push(words.openReadsOne)
  if (details.length === 0) return null

  const unread = linked.total - linked.read
  // Plugins a pass merely has not reached yet are not a failure, and the line
  // does not call them one: it says how far the reading got.
  const onlyWaiting = offline === 0 && rateLimited === 0 && linked.unreadable === 0
  const summary =
    scan.bundled === true
      ? words.bundledCopy
      : onlyWaiting
        ? words.pluginsReadSoFar(linked.read, linked.total)
        : words.pluginsNotRead(unread, linked.total)

  // The token is the better fix when it is what stands in the way; otherwise
  // Sync, whenever Sync can change the answer now. A spent rate limit and a
  // repository that is gone are not changed by pressing anything this minute.
  const tokenHelps = remedy === 'github-token' && (budget > 0 || rateLimited > 0)
  const retryHelps = scan.bundled === true || offline > 0 || budget > 0 || linked.partial > 0
  const action: SourceStatusAction | null = tokenHelps ? 'github-settings' : retryHelps ? 'retry' : null

  return { summary, details, action }
}
