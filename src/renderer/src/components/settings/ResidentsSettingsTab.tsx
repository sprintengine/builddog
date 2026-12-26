// Settings ▸ Dog bots: whether the long-lived agents are on, the model that
// their chats run on, and deleting the computer that they share. All of it is
// one desktop's (`AgentLaunchSettings.residents`), whose BuildDog runs them with
// no window open. The page sets the home machine's, since new ones are made
// there. A desktop where they were turned on before keeps its own switch
// below, for the ones that live on it. A managed policy can forbid them, and
// then the page says who does.

import { useEffect, useMemo, useState, type JSX } from 'react'

import type { ResidentComputer } from '../../../../../packages/studio-protocol/src/public'
import type { DockerStatus } from '../../../../shared/containers'
import type { ResidentsSettings } from '../../../../shared/residents'
import { residentsAvailability } from '../../../../shared/residents'
import { residentsDefaultModel } from '../../../../shared/cli-model-catalog'
import { conversationProviderForCli } from '../../../../shared/conversation-harness'
import type { AgentCli } from '../../../../shared/workspace'
import type { EnvironmentTarget } from '../../studio/environmentStudio'
import { OWN_DESKTOP } from '../../studio/homeMachine'
import { useMachineManagedPolicy } from '../../studio/machineManagedPolicy'
import { useManagedPolicy } from '../../studio/managedPolicy'
import {
  followResidentsSettings,
  ownDesktopName,
  residentsApi,
  useResidentDesktops,
  useResidentHome,
} from '../../studio/residents'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { noNewOneWords } from '../residents/ResidentsList'
import { plainError } from '../../utils/plainError'
import { reportDone, reportFailure } from '../../utils/reportFailure'
import { confirmAction } from '../actions/confirmAction'
import { RequirementRow, WaitingLine } from '../actions/StateRows'
import { useRead } from '../actions/useRead'
import { CliModelPickerButton, OutlineButton } from '../ui'
import { selectAgentCliCatalog } from '../workspace/newWorkspace/cliRuntimeOptions'
import { optionsUnderPolicy } from '../workspace/newWorkspace/policyCliOptions'
import { SettingCard, SettingsPageHeader, SettingsRow, SettingToggle } from './SettingsAtoms'
import { copy } from '../../../../shared/copy'

const words = copy.settings.residentsSettingsTab

/** Undefined on a client that has no Docker of its own to ask, such as a browser tab. */
const readDocker = async (): Promise<DockerStatus | undefined> =>
  typeof window.api?.containerDockerStatus === 'function'
    ? window.api.containerDockerStatus({ kind: 'local' })
    : undefined

export function ResidentsSettingsTab({
  onOpenMachines,
}: {
  /** Settings ▸ Machines, where Docker is installed and started. */
  onOpenMachines?: () => void
} = {}): JSX.Element {
  const home = useResidentHome()
  const elsewhere = home.name
  const ownName = ownDesktopName()
  // One that can't be reached has nothing to switch, so its card only says so.
  const reached = home.target !== null && home.state !== 'away' && home.state !== 'old'
  return (
    <div role="tabpanel" id="settings-panel-residents" aria-labelledby="settings-tab-residents" className="space-y-3">
      <SettingsPageHeader title={words.dogBots} />
      {/* Nothing is known of the home machine yet, so nothing says whose switch this is. */}
      {home.target === null && elsewhere === null ? null : elsewhere === null ? (
        <DesktopCard
          key={OWN_DESKTOP.route}
          desktop={OWN_DESKTOP}
          name={null}
          about={words.whatTheyAre}
          onOpenMachines={onOpenMachines}
        />
      ) : (
        <>
          {reached ? (
            <DesktopCard
              key={home.target!.route}
              desktop={home.target!}
              name={elsewhere}
              title={words.dogBotsOn(elsewhere)}
              about={words.whatTheyAreOn(elsewhere)}
            />
          ) : (
            <SettingCard>
              <SettingsRow label={words.dogBotsOn(elsewhere)} help={noNewOneWords(home)}>
                {null}
              </SettingsRow>
            </SettingCard>
          )}
          <DesktopCard
            key={OWN_DESKTOP.route}
            desktop={OWN_DESKTOP}
            name={null}
            title={ownName ? words.dogBotsOn(ownName) : words.dogBotsHere}
            about={words.madeElsewhere(elsewhere)}
            onOpenMachines={onOpenMachines}
            onlyIfChosen
          />
        </>
      )}
    </div>
  )
}

/** One desktop's switch, the model of its agents, and deleting their computer. */
function DesktopCard({
  desktop,
  name,
  title = words.dogBots,
  about,
  onlyIfChosen = false,
  onOpenMachines,
}: {
  desktop: EnvironmentTarget
  /** Null for this window's own desktop. */
  name: string | null
  title?: string
  about: string
  /** Draw nothing where nobody ever turned them on or off. */
  onlyIfChosen?: boolean
  onOpenMachines?: () => void
}): JSX.Element | null {
  // Undefined until the desktop has said.
  const [stored, setStored] = useState<ResidentsSettings | null | undefined>(undefined)
  const snapshot = useResidentDesktops().find((each) => each.target.route === desktop.route)?.snapshot
  const managed = useManagedPolicy()

  const { route, name: called } = desktop
  useEffect(() => followResidentsSettings({ route, name: called }, setStored), [route, called])

  // This window's policy is its own desktop's. Another desktop says that it has one.
  const forbidden =
    snapshot?.availability === 'policy' ||
    (name === null && residentsAvailability(managed?.policy ?? null, stored) === 'policy')
  const held =
    name !== null
      ? copy.residents.notAllowedOn(name)
      : managed
        ? words.heldByPolicy(managed.organization)
        : words.heldByPolicyPlain
  const update = (patch: Partial<ResidentsSettings>): void => {
    const before = stored
    setStored({ enabled: null, model: null, workWithChats: null, ...stored, ...patch })
    residentsApi.saveSettings(desktop, patch).catch((error: unknown) => {
      setStored(before)
      reportFailure(words.notSaved, error, () => update(patch))
    })
  }
  const deleteComputer = async (): Promise<void> => {
    const did = await confirmAction({
      title: words.deleteComputerTitle,
      body: words.deleteComputerBody,
      confirmLabel: words.deleteIt,
      pendingLabel: words.deletingIt,
      failed: words.couldNotDeleteComputer,
      act: () => residentsApi.deleteComputer(desktop),
    })
    if (did) reportDone(words.computerDeleted)
  }

  if (onlyIfChosen && (stored?.enabled ?? null) === null) return null
  const on = !forbidden && stored?.enabled === true
  const computer = snapshot?.computer.state ?? 'none'
  return (
    <SettingCard>
      <SettingToggle
        label={title}
        description={forbidden ? held : about}
        enabled={on}
        onChange={(enabled) => update({ enabled })}
        disabled={forbidden}
      />
      {/* Another desktop's Docker is asked from that desktop. */}
      {name === null && !forbidden ? <DockerRequirement onOpenMachines={onOpenMachines} /> : null}
      {on && snapshot ? <ComputerProgress computer={snapshot.computer} /> : null}
      {on ? (
        <ModelRow
          desktop={desktop}
          // Their computer has CLIs of its own, so what is installed on this one does not matter.
          model={stored?.model ?? residentsDefaultModel({})}
          onChange={(model) => update({ model })}
        />
      ) : null}
      {/* A desktop that does not say how this stands has no such thing to switch. */}
      {on && snapshot?.workWithChats !== undefined ? (
        <SettingToggle
          label={words.workWithChats}
          description={
            snapshot.workWithChats !== 'policy'
              ? words.workWithChatsHelp
              : name === null && managed
                ? words.workWithChatsHeld(managed.organization)
                : words.workWithChatsHeldPlain
          }
          enabled={snapshot.workWithChats !== 'policy' && stored?.workWithChats === true}
          onChange={(workWithChats) => update({ workWithChats })}
          disabled={snapshot.workWithChats === 'policy'}
        />
      ) : null}
      {on && computer !== 'none' ? (
        <SettingsRow label={words.deleteComputer} help={words.deleteComputerHelp}>
          <OutlineButton tone="danger" onClick={() => void deleteComputer()}>
            {words.deleteIt}
          </OutlineButton>
        </SettingsRow>
      ) : null}
    </SettingCard>
  )
}

/** Their computer is a container, so what this machine lacks for one is said before the switch is pressed. */
function DockerRequirement({ onOpenMachines }: { onOpenMachines?: () => void }): JSX.Element | null {
  const { value: docker, reading, retry } = useRead(readDocker)
  const missing = docker !== undefined && docker.state !== 'ready'
  // Docker is started or installed outside this page, and the person comes back to it.
  useEffect(() => {
    if (!missing) return
    window.addEventListener('focus', retry)
    return () => window.removeEventListener('focus', retry)
  }, [missing, retry])
  if (!missing) return null
  return (
    <RequirementRow
      label={docker.state === 'missing' ? words.needDocker : words.dockerIsNotRunning}
      help={words.whatDockerIsFor}
      {...(onOpenMachines ? { get: { label: words.setUpDocker, onPress: onOpenMachines } } : {})}
      onCheck={retry}
      checking={reading}
    />
  )
}

/** Making their computer takes minutes the first time, and it can fail. */
function ComputerProgress({ computer }: { computer: ResidentComputer }): JSX.Element | null {
  if (computer.state === 'making' || computer.state === 'starting')
    return (
      <SettingsRow label={words.settingUpTheirComputer} help={words.firstTimeTakesMinutes}>
        <WaitingLine label={computer.steps.at(-1) ?? words.starting} />
      </SettingsRow>
    )
  if (computer.state !== 'failed') return null
  return (
    <SettingsRow
      label={words.couldNotSetUp}
      help={
        <span role="alert" title={computer.problem ?? undefined}>
          {plainError(computer.problem ?? '').text} {words.triesAgain}
        </span>
      }
    >
      {null}
    </SettingsRow>
  )
}

/** The CLI and model that their chats run on. */
function ModelRow({
  desktop,
  model,
  onChange,
}: {
  desktop: EnvironmentTarget
  model: { cli: string; model: string }
  onChange: (model: { cli: string; model: string }) => void
}): JSX.Element {
  const cliRuntimes = useWorkspaceStore((s) => s.appSettings.cliRuntimes)
  const cliModelCatalog = useWorkspaceStore((s) => s.appSettings.cliModelCatalog)
  const pluginCatalogEntries = useWorkspaceStore((s) => s.pluginCatalogEntries)
  const pluginCatalogStatus = useWorkspaceStore((s) => s.pluginCatalogStatus)
  const cliAvailability = useWorkspaceStore((s) => s.cliAvailability)
  const cliAvailabilityStatus = useWorkspaceStore((s) => s.cliAvailabilityStatus)
  const policy = useMachineManagedPolicy(desktop.route, desktop.name)?.policy ?? null
  // The CLIs that run as a chat, since theirs are chats. Not an agent that the
  // person added: these work through BuildDog's tools, which nothing says it can use,
  // nor one that the managed policy of their desktop refuses.
  const options = useMemo(
    () =>
      optionsUnderPolicy(
        selectAgentCliCatalog(
          pluginCatalogStatus,
          pluginCatalogEntries,
          cliRuntimes,
          { map: cliAvailability, status: cliAvailabilityStatus },
          cliModelCatalog,
        ).filter((option) => conversationProviderForCli(option.value) !== null && !option.chatOnly),
        policy,
        'chat',
        pluginCatalogEntries,
      ),
    [
      policy,
      pluginCatalogStatus,
      pluginCatalogEntries,
      cliRuntimes,
      cliAvailability,
      cliAvailabilityStatus,
      cliModelCatalog,
    ],
  )
  return (
    <SettingsRow label={words.model} help={words.modelHelp}>
      <CliModelPickerButton
        ariaLabel={words.model}
        options={options}
        cli={model.cli as AgentCli}
        effectiveModelFor={(cli) => (cli === model.cli ? model.model : undefined)}
        onSelectCli={(cli) => onChange({ cli, model: model.cli === cli ? model.model : '' })}
        // No model picked is the CLI's own default, kept as an empty model.
        onSelectModel={(cli, picked) => onChange({ cli, model: picked ?? '' })}
      />
    </SettingsRow>
  )
}
