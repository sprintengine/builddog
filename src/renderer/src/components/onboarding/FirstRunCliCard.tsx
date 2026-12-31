import { useEffect, useMemo, useState } from 'react'

import { useWorkspaceStore } from '../../store/workspaceStore'
import {
  CliProviderStateLine,
  GhostButton,
  LinkButton,
  PrimaryButton,
  ProviderRow,
  resolveCliProviderState,
} from '../ui'
import CliIcon from '../CliIcon'
import {
  CliInstallButton,
  cliInstallLine,
  CliInstallOptions,
  CliInstallStatus,
  shownInstall,
} from '../settings/CliInstall'
import { useCliInstalls } from '../settings/cliInstalls'
import { orderInstalledPlugins, shownCliVersion, withoutRefusedClis } from '../workspace/newWorkspace/cliRuntimeOptions'
import { Disclosure } from '../ui/Disclosure'
import { splitAgentRows } from '../setup/setupAgents'
import { FirstRunCard } from './FirstRunCard'
import { copy as appCopy } from '../../../../shared/copy'
import type { PluginCatalogEntry } from '../../../../shared/workspace'
import { useManagedPolicy } from '../../studio/managedPolicy'
import { useInstallsRefusal } from '../../studio/installsPolicy'

// The one question that survived the onboarding wizard.
//
// Welcome, theme, modules and the activation payoff all went: the app already
// knows the answers (theme follows the OS, every bundled module ships on, the
// CLI probe runs at boot). What it cannot know is that this particular machine
// has no agent on it at all, which is the only thing worth a card.
//
// It leads with the agent most people start with, and one more, and folds the
// rest: ten equal Install buttons left a person who has never used an agent to
// guess which one. The rows, the install and its failure are the same pieces
// as in Settings ▸ Agents and first-run setup.
const words = appCopy.onboarding.firstRunCliCard

/** How many agents the card leads with. */
const LEADS = 2

export default function FirstRunCliCard({
  onHold,
  onDismiss,
}: {
  /** An install has started here: keep the card, which now has its end and the sign-in to show. */
  onHold: () => void
  onDismiss: () => void
}) {
  const pluginCatalogEntries = useWorkspaceStore((s) => s.pluginCatalogEntries)
  const cliAvailability = useWorkspaceStore((s) => s.cliAvailability)
  const cliAvailabilityStatus = useWorkspaceStore((s) => s.cliAvailabilityStatus)
  const cliAvailabilityError = useWorkspaceStore((s) => s.cliAvailabilityError)
  const policy = useManagedPolicy()?.policy ?? null
  const rows = useMemo(() => {
    // Ordered as if nothing were installed, so a row stays where it is when its install ends.
    const { first, rest } = splitAgentRows(
      withoutRefusedClis(orderInstalledPlugins(pluginCatalogEntries), policy, () => false),
      {},
    )
    return [...first, ...rest]
  }, [pluginCatalogEntries, policy])
  // One CLI open at a time — the point is to install one, not to compare four
  // expanded forms at once.
  const [openCli, setOpenCli] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)
  const installs = useCliInstalls()
  const installsRefused = useInstallsRefusal()
  const statuses = rows.map((plugin) => installs.get(plugin.id)?.status)
  const installing = statuses.includes('installing')
  const installed = statuses.includes('installed')
  useEffect(() => {
    if (installing) onHold()
  }, [installing, onHold])

  const row = (plugin: PluginCatalogEntry) => {
    const state = resolveCliProviderState(cliAvailability[plugin.id], cliAvailabilityStatus)
    const run = shownInstall(installs.get(plugin.id), state.installed)
    return (
      <ProviderRow
        key={plugin.id}
        icon={<CliIcon cli={plugin.id} className="size-icon-lg text-[color:var(--text-default)]" />}
        name={plugin.displayName}
        version={shownCliVersion(plugin.id, state.version)}
        // The state line reports the install while one runs: it is the
        // same fact the row is already stating, in the same place.
        stateLine={
          cliInstallLine(run) ??
          // The name of the command it looked for is no help to a person who has never installed one.
          (state.health === 'missing' ? (
            words.notInstalled
          ) : (
            <CliProviderStateLine state={state} binary={plugin.binary} probeError={cliAvailabilityError} />
          ))
        }
        status={run ? <CliInstallStatus cli={plugin.id} name={plugin.displayName} offerSignIn /> : null}
        // Exactly the rows that can be installed from here get a
        // disclosure: it holds which installer the row's button runs.
        expanded={openCli === plugin.id}
        onExpandedChange={
          state.health === 'missing' && !installsRefused ? (next) => setOpenCli(next ? plugin.id : null) : undefined
        }
        // Only a definitive negative probe earns an Install button; a
        // CLI whose probe never completed may already be installed.
        actions={
          state.health === 'missing' ? (
            <CliInstallButton cli={plugin.id} name={plugin.displayName} lead={plugin === rows[0] && !installed} />
          ) : null
        }
      >
        <CliInstallOptions cli={plugin.id} name={plugin.displayName} binary={plugin.binary} />
      </ProviderRow>
    )
  }

  return (
    <FirstRunCard
      widthClassName="max-w-[480px]"
      title={words.setUpAnAgent}
      detail={installsRefused ?? words.noAgentIsInstalled}
      footer={
        installed ? (
          <PrimaryButton size="sm" onClick={onDismiss}>
            {words.startAChat}
          </PrimaryButton>
        ) : (
          <GhostButton size="sm" onClick={onDismiss} className="shrink-0 text-[color:var(--text-muted)]">
            {words.notNow}
          </GhostButton>
        )
      }
    >
      {rows.length === 0 ? (
        <p className="py-6 text-center text-meta text-[color:var(--text-muted)]">{words.noAgentsAreAvailable}</p>
      ) : (
        <>
          {rows.slice(0, LEADS).map(row)}
          <Disclosure open={showAll}>{rows.slice(LEADS).map(row)}</Disclosure>
          {!showAll && rows.length > LEADS ? (
            <LinkButton ink="quiet" underline="never" className="mx-2.5 my-2" onClick={() => setShowAll(true)}>
              {words.showMore(rows.length - LEADS)}
            </LinkButton>
          ) : null}
        </>
      )}
    </FirstRunCard>
  )
}
