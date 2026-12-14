import { useMemo } from 'react'

import { copy } from '../../../../../shared/copy'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import CliIcon from '../../CliIcon'
import { LinkButton } from '../../ui/LinkButton'
import { resolveCliProviderState } from '../../ui/cliProviderState'
import { orderInstalledPlugins } from '../../workspace/newWorkspace/cliRuntimeOptions'
import { SetupCard, SetupGlyphTile, SetupNote, SetupOk, SetupProgressBar, SetupRow, SetupSmallButton } from '../parts'
import {
  installSetupAgent,
  shortVersion,
  shownDefaultAgent,
  splitAgentRows,
  useSetupAgentInstalls,
} from '../setupAgents'
import { useSetupContinue, useSetupState, type SetupStep } from '../setupStep'
import './agents.css'

// The agents step: each agent CLI that the app supports, with its own mark.
// One that is on this computer says its version and wears a tick, and one of
// those is the default that a new chat starts with. One that is not has
// Install, which installs it in its row by the method that Settings ▸ Agents
// would pick. The common agents come first and the rest wait behind one row.
//
// What is installed comes from the availability check that the app runs at
// boot (the same answer that Settings ▸ Agents draws), so the step probes
// nothing itself. Installs are held in setupAgents.ts, so Continue never
// waits for one. The default is written on Continue. Signing in is the next
// step's (signIn.tsx), which lists an agent that this step installed too.

const words = copy.setup.agents

function AgentsBody() {
  const entries = useWorkspaceStore((s) => s.pluginCatalogEntries)
  const catalogStatus = useWorkspaceStore((s) => s.pluginCatalogStatus)
  const catalogError = useWorkspaceStore((s) => s.pluginCatalogError)
  const availability = useWorkspaceStore((s) => s.cliAvailability)
  const availabilityStatus = useWorkspaceStore((s) => s.cliAvailabilityStatus)
  const availabilityError = useWorkspaceStore((s) => s.cliAvailabilityError)
  const storedDefault = useWorkspaceStore((s) => s.appSettings.lastSelectedCli)
  const setLastSelectedCli = useWorkspaceStore((s) => s.setLastSelectedCli)
  const installOf = useSetupAgentInstalls()
  const [pickedDefault, setPickedDefault] = useSetupState<string | null>('agents.default', null)
  const [showAll, setShowAll] = useSetupState('agents.showAll', false)

  const { first, rest } = useMemo(
    () => splitAgentRows(orderInstalledPlugins(entries), availability),
    [entries, availability],
  )
  const rows = [...first, ...rest].map((entry) => {
    const state = resolveCliProviderState(availability[entry.id], availabilityStatus)
    const install = installOf(entry.id)
    const installed = state.installed || install?.status === 'installed'
    const version = state.version ?? (install?.status === 'installed' ? install.version : null)
    return { entry, state, install, installed, version }
  })
  // The default is chosen among every installed agent, shown or not.
  const installedIds = rows.filter((row) => row.installed).map((row) => row.entry.id)
  const defaultAgent = shownDefaultAgent(pickedDefault, storedDefault, installedIds)

  useSetupContinue(() => {
    if (defaultAgent && defaultAgent !== storedDefault) setLastSelectedCli(defaultAgent)
  })

  if (entries.length === 0) {
    return <SetupNote>{catalogStatus === 'error' ? words.listFailed(catalogError) : words.looking}</SetupNote>
  }

  const shown = showAll ? rows : rows.slice(0, first.length)
  const failures = rows.flatMap((row) => (row.install?.status === 'failed' ? [row.install.message] : []))
  const noneInstalled =
    availabilityStatus === 'ready' &&
    installedIds.length === 0 &&
    !rows.some((row) => row.install?.status === 'installing')

  return (
    <>
      <SetupCard>
        {shown.map(({ entry, state, install, installed, version }) => {
          const installing = install?.status === 'installing'
          const failed = install?.status === 'failed'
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
          const description = installing
            ? words.installing
            : installed
              ? version
                ? words.versionInstalled(shortVersion(version))
                : words.installed
              : failed
                ? words.didNotInstall
                : state.health === 'missing'
                  ? words.notInstalled
                  : state.health === 'checking'
                    ? words.checking
                    : words.couldNotCheck
          const trailing = installing ? (
            <SetupProgressBar value={null} label={words.installingName(entry.displayName)} />
          ) : installed ? (
            <>
              {defaultControl}
              <SetupOk />
            </>
          ) : state.health === 'missing' || failed ? (
            <SetupSmallButton
              quiet
              onClick={() => void installSetupAgent(entry.id, entry.displayName)}
              aria-label={words.installName(entry.displayName)}
            >
              {words.install}
            </SetupSmallButton>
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
      {failures.map((message) => (
        <SetupNote key={message}>{message}</SetupNote>
      ))}
      {availabilityStatus === 'error' ? <SetupNote>{words.checkFailed(availabilityError)}</SetupNote> : null}
      {noneInstalled ? <SetupNote>{words.noneInstalled}</SetupNote> : null}
    </>
  )
}

export const step: SetupStep = { words: copy.setup.agents, Body: AgentsBody }
