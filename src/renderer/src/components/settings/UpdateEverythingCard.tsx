import { useMemo } from 'react'

import { executionHostLabel, LOCAL_HOST_ID, type ExecutionHostId } from '../../../../shared/execution-host'
import type { CliUpdateAllItem } from '../../../../shared/ipc/cli-update-all'
import { hostPlatform } from '../../clientCapabilities'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { CopyGlyphButton, InlineNotice, OutlineButton, Spinner } from '../ui'
import { SettingsRow } from './SettingsAtoms'
import { updateAgain, updateEverything, useUpdateEverything, whyNotUpdated } from './updateEverything'
import { copy } from '../../../../shared/copy'

// Settings ▸ Agents: Update everything. One press updates every agent CLI
// with a newer version published, on this machine and on each WSL
// distribution turned on, through the updater each row's Update runs, and
// shows how each went, machine by machine. Paired machines are updated on
// their own: each one's Settings has the same button.

const STATE_WORDS: Record<CliUpdateAllItem['state'], string> = {
  queued: copy.settings.updateEverythingCard.waiting,
  updating: copy.settings.updateEverythingCard.updating,
  updated: copy.settings.updateEverythingCard.updated,
  unchanged: copy.settings.updateEverythingCard.stillTheSameVersion,
  failed: copy.settings.updateEverythingCard.didNotUpdate,
}

function itemLine(item: CliUpdateAllItem): string {
  if (item.state === 'updated') return copy.settings.updateEverythingCard.updatedTo(item.to ?? item.latest)
  if (item.state === 'failed') return STATE_WORDS.failed
  if (item.state === 'queued' || item.state === 'updating')
    return `${STATE_WORDS[item.state]} ${item.from ?? '?'} → ${item.latest ?? 'latest'}`
  return `${STATE_WORDS[item.state]} (${item.from ?? 'unknown'})`
}

/** The machines in the order Settings lists them: this one first. */
export function groupByMachine(items: readonly CliUpdateAllItem[]): Array<[string, CliUpdateAllItem[]]> {
  const groups = new Map<string, CliUpdateAllItem[]>()
  for (const item of items) groups.set(item.hostId, [...(groups.get(item.hostId) ?? []), item])
  return [...groups.entries()].sort(([a], [b]) =>
    a === LOCAL_HOST_ID ? -1 : b === LOCAL_HOST_ID ? 1 : a.localeCompare(b),
  )
}

export function UpdateEverythingCard() {
  const advisories = useWorkspaceStore((s) => s.cliVersionAdvisories)
  const catalog = useWorkspaceStore((s) => s.pluginCatalogEntries)
  const { items, running, error } = useUpdateEverything()

  const outdated = useMemo(() => {
    let count = 0
    const machines = new Set<string>()
    for (const [hostId, map] of Object.entries(advisories ?? {})) {
      for (const advisory of Object.values(map ?? {})) {
        if (advisory?.status !== 'behind_latest' || !advisory.updateCommand || advisory.updateCommand.manual) continue
        count += 1
        machines.add(hostId)
      }
    }
    return { count, machines: machines.size }
  }, [advisories])

  if (outdated.count === 0 && items === null && !running && !error) return null

  const nameOf = (cli: string) => catalog.find((entry) => entry.id === cli)?.displayName ?? cli
  const summary =
    outdated.count === 0
      ? copy.settings.updateEverythingCard.everyCLIIsUpTo
      : copy.settings.updateEverythingCard.updatesSummary(outdated.count, outdated.machines)
  // Rows, not a card: Settings ▸ Agents sets them in the card that also holds
  // "Check for CLI updates", the switch they follow from.
  return (
    <>
      <SettingsRow label={copy.settings.updateEverythingCard.updateEverything} help={summary}>
        <OutlineButton
          busy={running}
          disabled={running || outdated.count === 0}
          onClick={() => void updateEverything()}
        >
          {running ? copy.settings.updateEverythingCard.updating : copy.settings.updateEverythingCard.updateEverything}
        </OutlineButton>
      </SettingsRow>
      {items && items.length === 0 ? (
        <SettingsRow label={copy.settings.updateEverythingCard.nothingToUpdate}>{null}</SettingsRow>
      ) : null}
      {items
        ? groupByMachine(items).map(([hostId, machineItems]) => (
            <SettingsRow key={hostId} label={executionHostLabel(hostId as ExecutionHostId, hostPlatform())} stacked>
              <ul
                className="space-y-1"
                aria-label={copy.settings.updateEverythingCard.updatesOn(
                  executionHostLabel(hostId as ExecutionHostId, hostPlatform()),
                )}
              >
                {machineItems.map((item) => {
                  const why = item.state === 'failed' && item.error ? whyNotUpdated(item.error, nameOf(item.cli)) : null
                  return (
                    <li key={item.cli} className="flex min-w-0 items-center gap-2 text-body">
                      {item.state === 'updating' ? <Spinner className="icon-sm shrink-0" /> : null}
                      <span className="shrink-0 text-[color:var(--text-strong)]">{nameOf(item.cli)}</span>
                      <span
                        title={why?.detail}
                        className={`min-w-0 flex-1 break-words text-meta ${
                          item.state === 'failed' ? 'text-[color:var(--tone-error)]' : 'text-[color:var(--text-muted)]'
                        }`}
                      >
                        {why ? copy.settings.updateEverythingCard.didNotUpdate2(why.text) : itemLine(item)}
                      </span>
                      {item.state === 'failed' ? (
                        <>
                          {why?.detail ? (
                            <CopyGlyphButton
                              text={why.detail}
                              label={copy.settings.updateEverythingCard.copyDetails(nameOf(item.cli))}
                              size="xs"
                            />
                          ) : null}
                          <OutlineButton
                            size="xs"
                            aria-label={copy.settings.updateEverythingCard.tryAgainFor(nameOf(item.cli))}
                            disabled={running}
                            onClick={() => void updateAgain(item)}
                          >
                            {copy.actions.tryAgain}
                          </OutlineButton>
                        </>
                      ) : null}
                    </li>
                  )
                })}
              </ul>
            </SettingsRow>
          ))
        : null}
      {error ? (
        <InlineNotice
          noAction="control-beside"
          tone="error"
          title={copy.settings.updateEverythingCard.couldNotStart}
          hint={error.text}
          {...(error.detail ? { detail: error.detail } : {})}
        />
      ) : null}
    </>
  )
}
