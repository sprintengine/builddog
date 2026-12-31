import { useEffect, useMemo } from 'react'

import { copy } from '../../../../../shared/copy'
import { policyAllowsAgent } from '../../../../../shared/policy/policy-limits'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { useManagedPolicy } from '../../../studio/managedPolicy'
import CliIcon from '../../CliIcon'
import { LinkButton } from '../../ui/LinkButton'
import { resolveCliProviderState } from '../../ui/cliProviderState'
import { orderInstalledPlugins, withoutRefusedClis } from '../../workspace/newWorkspace/cliRuntimeOptions'
import { agentSignInName } from '../../../../../../packages/client-runtime/src/public'
import { SetupCard, SetupGlyphTile, SetupNote, SetupOk, SetupProblem, SetupRow } from '../parts'
import {
  CliInstallButton,
  cliInstallLine,
  CliInstallOptions,
  CliInstallStatus,
  shortVersion,
  shownInstall,
} from '../../settings/CliInstall'
import { shownDefaultAgent, splitAgentRows, useSetupAgentInstalls } from '../setupAgents'
import { useSetupContinue, useSetupState, type SetupStep } from '../setupStep'
import { useInstallsRefusal } from '../../../studio/installsPolicy'
import './agents.css'

// The agents step: each agent CLI that the app supports, with its own mark.
// One that is on this computer says its version and wears a tick, and one of
// those is the default that a new chat starts with. One that is not has
// Install, which installs it in its row and shows there what the installer
// says, and Options, which says which installer that is. The agents that are
// here already come first, then the common ones, and the rest wait behind one row.
//
// What is installed comes from the availability check that the app runs at
// boot (the same answer that Settings ▸ Agents draws), so the step probes
// nothing itself. Installs are held in settings/cliInstalls.ts, so Continue
// never waits for one. The default is written on Continue. Signing in is the next
// step's (signIn.tsx), which lists an agent that this step installed too.

const words = copy.setup.agents
const installWords = copy.settings.cliInstall

function AgentsBody() {
  const entries = useWorkspaceStore((s) => s.pluginCatalogEntries)
  const catalogStatus = useWorkspaceStore((s) => s.pluginCatalogStatus)
  const catalogError = useWorkspaceStore((s) => s.pluginCatalogError)
  const availability = useWorkspaceStore((s) => s.cliAvailability)
  const availabilityStatus = useWorkspaceStore((s) => s.cliAvailabilityStatus)
  const availabilityError = useWorkspaceStore((s) => s.cliAvailabilityError)
  const storedDefault = useWorkspaceStore((s) => s.appSettings.lastSelectedCli)
  const setLastSelectedCli = useWorkspaceStore((s) => s.setLastSelectedCli)
  const refreshPluginCatalog = useWorkspaceStore((s) => s.refreshPluginCatalog)
  const refreshCliAvailability = useWorkspaceStore((s) => s.refreshCliAvailability)
  const installOf = useSetupAgentInstalls()
  const [optionsOf, setOptionsOf] = useSetupState<string | null>('agents.options', null)
  const [pickedDefault, setPickedDefault] = useSetupState<string | null>('agents.default', null)
  const [showAll, setShowAll] = useSetupState('agents.showAll', false)

  // Held from the first answer on, as the order of the rows must not follow an install.
  const [ready, setReady] = useSetupState<string[] | null>('agents.ready', null)
  const answered = availabilityStatus === 'ready' && ready === null
  useEffect(() => {
    if (!answered) return
    setReady(entries.map((entry) => entry.id).filter((id) => availability[id]?.installed && !installOf(id)))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the first answer is in
  }, [answered])
  const managed = useManagedPolicy()
  const installsRefused = useInstallsRefusal()
  const { first, rest } = useMemo(() => {
    const installed = (id: string) => availability[id]?.installed === true
    const listed = withoutRefusedClis(orderInstalledPlugins(entries), managed?.policy ?? null, installed)
    return splitAgentRows(listed, availability, ready ?? [])
  }, [entries, availability, ready, managed])
  const rows = [...first, ...rest].map((entry) => {
    const state = resolveCliProviderState(availability[entry.id], availabilityStatus)
    const install = shownInstall(installOf(entry.id), state.installed)
    const installed = install?.status === 'installed' || (state.installed && !install)
    const version = state.version ?? (install?.status === 'installed' ? install.version : null)
    const refusedBy = managed && !policyAllowsAgent(managed.policy, entry.id) ? managed.organization : null
    return { entry, state, install, installed, version, refusedBy }
  })
  // The default is chosen among every installed agent, shown or not.
  const installedIds = rows.filter((row) => row.installed && !row.refusedBy).map((row) => row.entry.id)
  const defaultAgent = shownDefaultAgent(pickedDefault, storedDefault, installedIds)

  useSetupContinue(() => {
    if (defaultAgent && defaultAgent !== storedDefault) setLastSelectedCli(defaultAgent)
  })

  if (entries.length === 0) {
    if (catalogStatus !== 'error') return <SetupNote>{words.looking}</SetupNote>
    return <SetupProblem onRetry={() => void refreshPluginCatalog()}>{words.listFailed(catalogError)}</SetupProblem>
  }

  const shown = showAll ? rows : rows.slice(0, first.length)
  const anyInstalling = rows.some((row) => row.install?.status === 'installing')
  const noneInstalled =
    availabilityStatus === 'ready' &&
    installedIds.length === 0 &&
    !anyInstalling &&
    !rows.some((row) => row.install?.status === 'failed')

  return (
    <>
      <SetupCard>
        {shown.map(({ entry, state, install, installed, version, refusedBy }) => {
          const missing = !installed && !install && state.health === 'missing'
          const optionsOpen = missing && optionsOf === entry.id
          const defaultControl =
            entry.id === defaultAgent ? (
              <span className="setup-agents-default">{words.default}</span>
            ) : (
              <LinkButton
                ink="quiet"
                underline="never"
                size="meta"
                onClick={() => setPickedDefault(entry.id)}
                aria-label={words.makeNameDefault(entry.displayName)}
              >
                {words.makeDefault}
              </LinkButton>
            )
          // An agent that was installed just now is signed in to on the next step.
          const next = install?.status === 'installed' && agentSignInName(entry.id) !== null
          const description =
            (refusedBy && copy.settings.agentClisSection.notAllowed(refusedBy)) ??
            cliInstallLine(install) ??
            (installed
              ? next
                ? words.signInNext(version && shortVersion(version))
                : version
                  ? words.versionInstalled(shortVersion(version))
                  : words.installed
              : state.health === 'missing'
                ? words.notInstalled
                : state.health === 'checking'
                  ? words.checking
                  : words.couldNotCheck)
          const trailing = refusedBy ? null : installed ? (
            <>
              {defaultControl}
              <SetupOk />
            </>
          ) : missing || install ? (
            <>
              {missing && !installsRefused ? (
                <LinkButton
                  ink="quiet"
                  underline="never"
                  aria-expanded={optionsOpen}
                  aria-label={installWords.optionsFor(entry.displayName)}
                  onClick={() => setOptionsOf(optionsOpen ? null : entry.id)}
                >
                  {installWords.options}
                </LinkButton>
              ) : null}
              <CliInstallButton cli={entry.id} name={entry.displayName} />
            </>
          ) : null
          const below = optionsOpen ? (
            <CliInstallOptions cli={entry.id} name={entry.displayName} binary={entry.binary} />
          ) : install && !installed ? (
            <CliInstallStatus cli={entry.id} name={entry.displayName} />
          ) : null
          return (
            <SetupRow
              key={entry.id}
              glyph={
                <SetupGlyphTile tone="plain">
                  <CliIcon cli={entry.id} />
                </SetupGlyphTile>
              }
              title={entry.displayName}
              description={description}
              trailing={trailing}
              below={below}
            />
          )
        })}
        {!showAll && rest.length > 0 ? (
          <SetupRow
            title={<span className="setup-agents-more">{words.showMore(rest.length)}</span>}
            onClick={() => setShowAll(true)}
          />
        ) : null}
      </SetupCard>
      {anyInstalling ? <SetupNote>{words.keepsGoing}</SetupNote> : null}
      {availabilityStatus === 'error' ? (
        <SetupProblem
          onRetry={() =>
            void refreshCliAvailability({
              force: true,
              cliRuntimes: useWorkspaceStore.getState().appSettings.cliRuntimes,
            })
          }
        >
          {words.checkFailed(availabilityError)}
        </SetupProblem>
      ) : null}
      {installsRefused ? (
        <SetupNote>{installsRefused}</SetupNote>
      ) : noneInstalled ? (
        <SetupNote>{words.noneInstalled}</SetupNote>
      ) : null}
    </>
  )
}

export const step: SetupStep = { words: copy.setup.agents, Body: AgentsBody }
