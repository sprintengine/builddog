// The words on one CLI's model list in Settings ▸ Agents: where the list came
// from, and what went wrong when a Refresh could not read it. Pure: the panel
// hands in the stored catalog, the last outcome and the clock, this hands back
// the sentences and the test holds the table. Plain words only; the probe's
// source names never reach the screen.
import type { DiscoveredCliModelCatalog } from '../../../../shared/cli-model-catalog'
import type { CliModelDiscoverySkipReason } from '../../../../shared/ipc/cli-model-discovery'
import { formatRelativeMsAgo } from '../../utils/relativeTime'
import { copy } from '../../../../shared/copy'

/** What the last Refresh of one CLI found, when it did not bring back a list. */
export type CliModelRefreshOutcome = {
  error?: string
  skipped?: CliModelDiscoverySkipReason
  /** When the Refresh finished, so a list that arrives later clears it. */
  at: number
}

export function modelDiscoveryLine(input: {
  /** The CLI's display name, "Claude Code". */
  name: string
  catalog: DiscoveredCliModelCatalog | null | undefined
  refreshing?: boolean
  now: number
}): string {
  if (input.refreshing) return copy.settings.modelDiscoveryLine.askingForItsModels(input.name)
  const catalog = input.catalog
  // An empty answer lists nothing of the CLI's (mergeCliModelCatalog), so it
  // reads as no answer here too.
  if (!catalog || !Array.isArray(catalog.models) || catalog.models.length === 0) {
    return copy.settings.modelDiscoveryLine.hasNotReportedItsModels(input.name)
  }
  const version = bareVersion(catalog.cliVersion, input.name)
  const from = version ? `${input.name} ${version}` : input.name
  const when = formatRelativeMsAgo(Date.parse(catalog.fetchedAt), input.now)
  return when ? copy.settings.modelDiscoveryLine.fromChecked(from, when) : copy.settings.modelDiscoveryLine.from(from)
}

// A CLI's `--version` line often names the CLI again ("2.1.296 (Claude Code)"),
// and beside its own name that reads as a stutter.
function bareVersion(version: string | undefined, name: string): string {
  const trimmed = version?.trim() ?? ''
  const suffix = ` (${name})`
  return trimmed.endsWith(suffix) ? trimmed.slice(0, -suffix.length).trim() : trimmed
}

export type CliModelRefreshProblem = { title: string; hint: string; detail?: string }

/**
 * The notice over the list after a Refresh that brought nothing back. Null when
 * there is nothing to say, including when a list has arrived since.
 */
export function modelRefreshProblem(input: {
  name: string
  outcome: CliModelRefreshOutcome | null
  catalog: DiscoveredCliModelCatalog | null | undefined
  /** Whether the list still has rows on it, which decides what the failure cost. */
  hasRows: boolean
}): CliModelRefreshProblem | null {
  const { name, outcome, catalog, hasRows } = input
  if (!outcome) return null
  // The skip that means nothing went wrong: the list was fresh.
  if (outcome.skipped === 'fresh') return null
  if (!outcome.error && !outcome.skipped) return null
  const fetchedAt = catalog ? Date.parse(catalog.fetchedAt) : Number.NaN
  if (Number.isFinite(fetchedAt) && fetchedAt >= outcome.at) return null
  const typeIt = hasRows
    ? copy.settings.modelDiscoveryLine.theListBelowStaysAs
    : copy.settings.modelDiscoveryLine.typeAModelIdBelow
  if (outcome.skipped === 'not-installed') {
    return { title: copy.settings.modelDiscoveryLine.isNotInstalledOnThis(name), hint: typeIt }
  }
  if (outcome.skipped === 'no-probe') {
    return { title: copy.settings.modelDiscoveryLine.hasNoWayToReport(name), hint: typeIt }
  }
  return {
    title: copy.settings.modelDiscoveryLine.didNotListItsModels(name),
    hint: typeIt,
    detail: cleanDetail(outcome.error, name),
  }
}

// The reason arrives in the probe's words, which restate what the title says.
// A managed install's own message is the useful part; keep that. The answer
// carries only the words, so the opening that is stripped off and the sentence
// for an empty list come from the catalogue entries that the Studio words them
// with, never from a second copy here.
function cleanDetail(error: string | undefined, name: string): string | undefined {
  const text = error?.trim()
  if (!text) return undefined
  const lead = copy.main.modelDiscovery.agentSdkProbe.didNotListItsModels2(name, '')
  const stripped = lead && text.startsWith(lead) ? text.slice(lead.length) : text
  if (stripped === copy.main.modelDiscovery.service.listedNoModels(name)) return undefined
  // "process exited with code 1. stderr: <what it said>": what it said is the reason.
  return stripped.replace(/^.*?\bstderr:\s*/s, '').replace(/\s+/g, ' ')
}
