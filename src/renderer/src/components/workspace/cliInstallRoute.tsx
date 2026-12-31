import { useCallback, useMemo } from 'react'

import { RowButton } from '../ui'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { buildAgentCliCatalog, installableCliSummary } from './newWorkspace/cliRuntimeOptions'
import { copy } from '../../../../shared/copy'
import { policyAllowsAgent } from '../../../../shared/policy/policy-limits'
import { useManagedPolicy } from '../../studio/managedPolicy'
import { useInstallsRefusal } from '../../studio/installsPolicy'

// The app's one CLI install surface: Settings → Agents, the same ProviderRow
// install rows the first-run card shows. Every "there is no agent CLI here"
// state routes through this module — the empty launcher, the agent pickers and
// the first-run card all end up in the same place, so a user who lands on any
// of them installs from the same list.
//
// The Extensions door grew a CLI view for a while (decided 2026-09-06), and the card path was
// moved onto this destination rather than onto that view: two doors from one
// surface is exactly what the single-destination rule was written to stop.
// The view itself is gone since 2026-09-25 (owner ruling) — Settings ▸ Agents is
// the one list of agent CLIs, per machine — and a card whose `open.surface`
// still names `agent-clis` lands here too (WorkspaceManager's card runner).
export const AGENTS_SETTINGS_TAB = 'agents'

function useOpenCliInstall(): () => void {
  const openSettingsOverlay = useWorkspaceStore((s) => s.openSettingsOverlay)
  return useCallback(() => {
    openSettingsOverlay({ initialTab: AGENTS_SETTINGS_TAB })
  }, [openSettingsOverlay])
}

function useInstallableCliSummary(): string {
  const pluginCatalogEntries = useWorkspaceStore((s) => s.pluginCatalogEntries)
  const policy = useManagedPolicy()?.policy ?? null
  return useMemo(
    // The registry catalog without the CLIs that the managed policy refuses: what can be installed, not what is.
    () =>
      installableCliSummary(
        buildAgentCliCatalog(pluginCatalogEntries).flatMap((option) =>
          option.chatOnly || !policyAllowsAgent(policy, option.value) ? [] : [option.label],
        ),
      ),
    [pluginCatalogEntries, policy],
  )
}

// The same trailing chevron the launcher's live rows carry, so the install
// route reads as one of them rather than a differently-drawn special case.
function ChevronRightIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="m9 6 6 6-6 6" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function CliInstallIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M8 2.5v8m0 0L5 7.5M8 10.5l3-3M3 13h10"
        stroke="currentColor"
        strokeWidth={1.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

// The launcher's zero-CLI call to action: the one thing that works on this
// machine, so it carries the accent the CLI grid it replaces never needed.
export function CliInstallCta() {
  const openInstall = useOpenCliInstall()
  const summary = useInstallableCliSummary()
  const refused = useInstallsRefusal()
  if (refused) return <p className="mt-5 text-body text-[color:var(--text-muted)]">{refused}</p>
  return (
    // The kit's row: a full-width, left-aligned control whose CHILDREN are the
    // layout — a glyph, two lines and a trailing chevron. `row` is the inset
    // density, since the call to action sits inside a padded empty state
    // rather than reaching its container's edges.
    <RowButton density="row" onClick={openInstall} className="mt-5">
      <CliInstallIcon className="size-icon-md shrink-0 text-[color:var(--accent-primary)]" />
      <span className="min-w-0">
        <span className="block text-body font-semibold text-[color:var(--text-strong)]">
          {copy.workspace.cliInstallRoute.installAnAgentCLI}
        </span>
        {summary ? (
          <span className="mt-0.5 block truncate text-meta text-[color:var(--text-muted)]">{summary}</span>
        ) : null}
      </span>
      <ChevronRightIcon className="ml-auto h-4 w-4 shrink-0 text-[color:var(--text-subtle)]" />
    </RowButton>
  )
}
