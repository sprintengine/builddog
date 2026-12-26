import { useMemo, useState } from 'react'

import { useWorkspaceStore } from '../../store/workspaceStore'
import { CliProviderStateLine, GhostButton, ProviderRow, resolveCliProviderState } from '../ui'
import CliIcon from '../CliIcon'
import {
  CliInstallButton,
  cliInstallLine,
  CliInstallOptions,
  CliInstallStatus,
  shownInstall,
} from '../settings/CliInstall'
import { useCliInstalls } from '../settings/cliInstalls'
import { orderInstalledPlugins, shownCliVersion } from '../workspace/newWorkspace/cliRuntimeOptions'
import { FirstRunCard } from './FirstRunCard'
import { copy as appCopy } from '../../../../shared/copy'

// The one question that survived the onboarding wizard.
//
// Welcome, theme, modules and the activation payoff all went: the app already
// knows the answers (theme follows the OS, every bundled module ships on, the
// CLI probe runs at boot). What it cannot know is that this particular machine
// has no agent CLI installed at all — a real gap on a real machine, and the only
// thing worth a card.
//
// The row anatomy is deliberately identical to Settings → Agents: same
// ProviderRow, same health dot, same install flow. The first list a user ever
// sees is the list they come back to.
export default function FirstRunCliCard({ onDismiss }: { onDismiss: () => void }) {
  const pluginCatalogEntries = useWorkspaceStore((s) => s.pluginCatalogEntries)
  const cliAvailability = useWorkspaceStore((s) => s.cliAvailability)
  const cliAvailabilityStatus = useWorkspaceStore((s) => s.cliAvailabilityStatus)
  const cliAvailabilityError = useWorkspaceStore((s) => s.cliAvailabilityError)
  const rows = useMemo(() => orderInstalledPlugins(pluginCatalogEntries), [pluginCatalogEntries])
  // One CLI open at a time — the point is to install one, not to compare four
  // expanded forms at once.
  const [openCli, setOpenCli] = useState<string | null>(null)
  const installs = useCliInstalls()

  return (
    <FirstRunCard
      widthClassName="max-w-[480px]"
      title={appCopy.onboarding.firstRunCliCard.setUpAnAgentCLI}
      // What the probe found on THIS machine, which is the only reason that the
      // card is on screen at all.
      detail={appCopy.onboarding.firstRunCliCard.noAgentCLIIsInstalled}
      footer={
        <GhostButton size="sm" onClick={onDismiss} className="shrink-0 text-[color:var(--text-muted)]">
          {appCopy.onboarding.firstRunCliCard.notNow}
        </GhostButton>
      }
    >
      {rows.length === 0 ? (
        <p className="py-6 text-center text-meta text-[color:var(--text-muted)]">
          {appCopy.onboarding.firstRunCliCard.noAgentCLIsAreAvailable}
        </p>
      ) : (
        <div>
          {rows.map((plugin) => {
            const state = resolveCliProviderState(cliAvailability[plugin.id], cliAvailabilityStatus)
            const run = shownInstall(installs.get(plugin.id), state.installed)
            return (
              <ProviderRow
                key={plugin.id}
                icon={<CliIcon cli={plugin.id} className="size-icon-lg text-[color:var(--text-default)]" />}
                health={state.tone}
                name={plugin.displayName}
                version={shownCliVersion(plugin.id, state.version)}
                // The state line reports the install while one runs: it is the
                // same fact the row is already stating, in the same place.
                stateLine={
                  cliInstallLine(run) ?? (
                    <CliProviderStateLine state={state} binary={plugin.binary} probeError={cliAvailabilityError} />
                  )
                }
                status={run ? <CliInstallStatus cli={plugin.id} name={plugin.displayName} offerSignIn /> : null}
                // Exactly the rows that can be installed from here get a
                // disclosure: it holds which installer the row's button runs.
                expanded={openCli === plugin.id}
                onExpandedChange={
                  state.health === 'missing' ? (next) => setOpenCli(next ? plugin.id : null) : undefined
                }
                // Only a definitive negative probe earns an Install button; a
                // CLI whose probe never completed may already be installed.
                actions={
                  state.health === 'missing' ? <CliInstallButton cli={plugin.id} name={plugin.displayName} /> : null
                }
              >
                <CliInstallOptions cli={plugin.id} name={plugin.displayName} binary={plugin.binary} />
              </ProviderRow>
            )
          })}
        </div>
      )}
    </FirstRunCard>
  )
}
