import React, { useCallback, useEffect, useRef, useState } from 'react'

import { formatEnvironmentRoute, type EnvironmentRoute } from '../../../../../packages/studio-protocol/src/environment'
import { hostIdOfEnvironmentRoute } from '../../../../shared/environment-keys'
import { environmentStatus } from '../../../../../packages/client-runtime/src/environments/environmentStatus'
import { environmentKey } from '../../../../shared/environments'
import {
  emptyExecutionHostSettings,
  executionHostStateWords,
  type ExecutionHostId,
  type ExecutionHostSettings,
  type ExecutionHostSummary,
  type WslServerSummary,
} from '../../../../shared/execution-host'
import type { SshEnvironmentSummary } from '../../../../shared/ssh-environments'
import { retryEnvironment, useListedMachines } from '../../hooks/useEnvironments'
import { useExecutionHosts } from '../../hooks/useExecutionHosts'
import { useRelativeNow } from '../../hooks/useRelativeNow'
import { useWorkspaceStore } from '../../store/workspaceStore'
import {
  IconButton,
  InlineNotice,
  Input,
  MachineKindGlyph,
  OutlineButton,
  OverflowMenu,
  ProviderRow,
  ProviderStateId,
  RefreshIcon,
  Select,
  Spinner,
  Textarea,
  RowButton,
  ComposerPlusGlyph,
  Tooltip,
  TruncatedText,
  WorkingMark,
  type OverflowMenuItem,
} from '../ui'
import { UnreadableRow } from '../actions/StateRows'
import { useAction } from '../actions/useAction'
import { MachineMarkPicker, MachineRowMark } from './MachineMarkPicker'
import { useMachineNamer } from '../../hooks/useMachineIdentity'
import { SettingCard, SettingsPageHeader, SettingsRow, SettingsSectionTitle } from './SettingsAtoms'
import {
  AddSshMachineDialog,
  sshAddress,
  SshMachineDetail,
  useSshMachineMenu,
  useSshMachines,
} from './SshMachinesSection'
import { ContainerMachineDetail, containerHostWords } from './ContainerMachinesSection'
import { ContainerPlacesSection } from './ContainerPlacesSection'
import { AgentSetupChoice } from './AgentSetupChoice'
import { HomeMachineCard, KeepOwnSettings, PairedDesktopSettings, useHomeMachine } from './HomeMachineSection'
import { OWN_DESKTOP, pairedDesktopTarget } from '../../studio/homeMachine'
import { useManagedPolicy } from '../../studio/managedPolicy'
import { policyAllows } from '../../../../shared/policy/policy-limits'
import { withAddedBy } from '../../../../shared/place-states'
import { forgetPlace, LearnedPlaceRows, useOpenLearnedPlace, usePlaceViews } from './LearnedPlaces'
import { placeKey, samePlace, useFreshPlaces } from '../workspace/agentComposer/ContainerMenu'
import { copy } from '../../../../shared/copy'

const ROW_FIELD = 'w-60 max-w-full font-mono'

/** `NAME=value` per line, the way a person writes an environment; blank lines and `#` comments skipped. */
export function parseEnvLines(text: string): Record<string, string> {
  const env: Record<string, string> = {}
  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const equals = line.indexOf('=')
    if (equals <= 0) continue
    const name = line.slice(0, equals).trim()
    if (/^[A-Za-z_][A-Za-z0-9_]*$/u.test(name)) env[name] = line.slice(equals + 1)
  }
  return env
}

/** The lines that say nothing `parseEnvLines` can use, by number: they are marked, since a dropped one was simply gone. */
export function unreadableEnvLines(text: string): Array<{ line: number; text: string }> {
  return text.split(/\r?\n/u).flatMap((raw, index) => {
    const line = raw.trim()
    if (!line || line.startsWith('#') || Object.keys(parseEnvLines(line)).length > 0) return []
    return [{ line: index + 1, text: line }]
  })
}

/**
 * What was typed for a machine while a line of it could not be read. Only the
 * lines that can be are saved, so without this the rest would be gone when the
 * person came back to mend it.
 */
const envDrafts = new Map<string, string>()

export function formatEnvLines(env: Record<string, string>): string {
  return Object.entries(env)
    .map(([name, value]) => `${name}=${value}`)
    .join('\n')
}

const SERVER_TRANSPORT_ITEMS: Array<{ value: 'auto' | 'stdio'; label: string }> = [
  { value: 'auto', label: copy.settings.machinesSettingsTab.loopbackElseTheBridge },
  { value: 'stdio', label: copy.settings.machinesSettingsTab.alwaysTheBridge },
]

/** How a distribution's Studio server, which holds its chats, stands, in words. */
export function serverWords(server: WslServerSummary): string {
  switch (server.state) {
    case 'ready':
      return copy.settings.machinesSettingsTab.runningReached(server.transport === 'stdio', server.reason)
    case 'starting':
      return server.reason ?? copy.settings.machinesSettingsTab.starting
    case 'unavailable':
    case 'shut-down':
      return server.reason ?? copy.settings.machinesSettingsTab.notRunning
    default:
      return copy.settings.machinesSettingsTab.startsWithTheFirstChat
  }
}

const MUTED = 'text-body leading-5 text-[color:var(--text-muted)]'

/**
 * What a machine's row says under its name. For an SSH machine that is first
 * the address that `ssh -G` resolved, said once, and cut short with the whole
 * of it in a tooltip, and then its state in words. The address is left out
 * when the name already is the address.
 */
function SshAddressLine({
  machine,
  name,
  children,
}: {
  machine: SshEnvironmentSummary | null
  name: string
  children: React.ReactNode
}): React.JSX.Element {
  const address = machine && !machine.container && machine.resolved ? sshAddress(machine.resolved) : null
  if (!address || address === name) return <>{children}</>
  return (
    <>
      <TruncatedText as="span" className="block" text={address} />
      <span className="block">{children}</span>
    </>
  )
}

/**
 * Settings ▸ Machines: every machine this desktop can run chats on, in one
 * list: this computer, its WSL distributions turned on
 * as machines, the SSH machines a person added, and the desktops paired over
 * the tailnet. After them come the places that the owner's other machines
 * share and that this desktop cannot use yet (LearnedPlaces.tsx), and a
 * machine that another one added says so after its state. Each row says how
 * the machine stands, in the same words every
 * other surface uses (`environmentStatus`), and offers the one thing to do
 * about it. Its detail is where that kind of machine is set up: a
 * distribution's shell and environment, an SSH machine's server, a pairing.
 *
 * A distribution not turned on is not a machine yet; it is listed under the
 * list, with the switch that makes it one. Its agent CLIs, like this
 * computer's, are on the Agents tab with the machine picked there (owner
 * ruling 2026-09-24).
 */
export function MachinesSettingsTab({
  onShowAgentClis,
  onOpenRemoteSettings,
}: {
  /** Open Settings ▸ Agents with this machine picked. */
  onShowAgentClis?: (id: ExecutionHostId) => void
  /** Open Settings ▸ Remote, where a pairing is made, renewed and forgotten. */
  onOpenRemoteSettings?: () => void
} = {}): React.JSX.Element {
  const { listing, refresh } = useExecutionHosts({ all: true, refreshOnMount: true })
  // A container is a machine, listed with the rest (docs/design/container-chats.md).
  const environments = useListedMachines()
  const nameMachine = useMachineNamer()
  // Which machine is home, as this window's own desktop knows it.
  const home = useHomeMachine(OWN_DESKTOP)?.state ?? null
  // The places that the owner's other machines share, and the one that is being opened.
  const { views: places, addedByOf } = usePlaceViews(environments)
  const opener = useOpenLearnedPlace()
  // SSH machines and containers are main's: always in the desktop app, and never in a browser tab.
  const machinesOn = window.api?.containersEnabled === true
  const {
    machines: sshMachines,
    error: sshUnreadable,
    reload: reloadSsh,
  } = useSshMachines(machinesOn ? window.api : null)
  const managed = useManagedPolicy()
  const sshRefusedBy =
    machinesOn && managed && !policyAllows(managed.policy, 'sshMachines') ? managed.organization : null
  const canAddSsh = machinesOn && sshRefusedBy === null
  const action = useAction()
  const refreshing = action.busy('refresh')
  const [asked, setAsked] = useState(0)
  const hostSettings = useWorkspaceStore((s) => s.appSettings.hosts)
  const setHostSettings = useWorkspaceStore((s) => s.setHostSettings)
  const [expanded, setExpanded] = useState<string | null>(null)
  const now = useRelativeNow(30_000)
  // An SSH machine's rarer actions, in its row's More menu, and the dialog that adds one.
  const sshMenu = useSshMachineMenu(machinesOn ? window.api : null, sshMachines)
  const [adding, setAdding] = useState(false)

  const settingsOf = (id: ExecutionHostId): ExecutionHostSettings => hostSettings?.[id] ?? emptyExecutionHostSettings()
  const write = (id: ExecutionHostId, patch: Partial<ExecutionHostSettings>): void => {
    setHostSettings(id, { ...settingsOf(id), ...patch })
  }
  const hostOf = (id: ExecutionHostId): ExecutionHostSummary | null =>
    listing?.hosts.find((host) => host.id === id) ?? null
  const sshOf = (id: string): SshEnvironmentSummary | null => sshMachines.find((machine) => machine.id === id) ?? null
  // The distributions not turned on: not machines yet, so not in the list.
  const offDistros = (listing?.hosts ?? []).filter((host) => host.kind === 'wsl' && !settingsOf(host.id).enabled)

  const routeParts = (route: EnvironmentRoute) => {
    const hostId = hostIdOfEnvironmentRoute(route)
    const host = route.kind === 'wsl' && hostId ? hostOf(hostId) : null
    const ssh = route.kind === 'ssh' ? sshOf(route.machine) : null
    return { hostId, host, ssh }
  }

  return (
    <div className="space-y-6">
      <SettingsPageHeader title={copy.settings.machinesSettingsTab.machines} />

      {listing?.wsl && !listing.wsl.available ? (
        <InlineNotice tone="warn" title={copy.settings.machinesSettingsTab.wSLDidNotAnswer} hint={listing.wsl.reason} />
      ) : null}

      <HomeMachineCard state={home} onPair={onOpenRemoteSettings} />

      <section className="space-y-2">
        {/* Reads the list again, on the list's own band (owner, 2026-12-17: a
            page's controls sit in the page, not in the bar). */}
        <SettingsSectionTitle
          action={
            <Tooltip content={copy.settings.machinesSettingsTab.refresh}>
              <IconButton
                aria-label={copy.settings.machinesSettingsTab.refresh}
                size="md"
                disabled={refreshing}
                onClick={() => {
                  // A paired desktop that has not said which Studio it is yet is checked again too.
                  const unidentified = environments.filter(
                    (entry) => entry.environmentId === null && entry.routes[0]?.kind === 'tailnet',
                  )
                  setAsked((count) => count + 1)
                  void action.run({
                    key: 'refresh',
                    failed: copy.settings.machinesSettingsTab.couldNotRefresh,
                    act: async () => {
                      // A machine that does not answer says so on its own row.
                      await Promise.allSettled([reloadSsh(), ...unidentified.map(retryEnvironment)])
                      await refresh()
                    },
                  })
                }}
              >
                {refreshing ? <Spinner className="icon-sm" /> : <RefreshIcon />}
              </IconButton>
            </Tooltip>
          }
        >
          {copy.settings.machinesSettingsTab.machines}
        </SettingsSectionTitle>
        <SettingCard as="ul" ariaLabel={copy.settings.machinesSettingsTab.machines}>
          {environments.map((entry) => {
            const key = environmentKey(entry)
            const best = entry.routes[0]!
            const { hostId, host, ssh } = routeParts(best)
            const status = environmentStatus(entry, now)
            const desktop = pairedDesktopTarget(entry)
            const details = entry.routes.flatMap((route) => {
              const parts = routeParts(route)
              const detail = (
                <RouteDetail
                  route={route}
                  host={parts.host}
                  hostSettings={parts.hostId ? settingsOf(parts.hostId) : null}
                  onHostChange={(patch) => (parts.hostId ? write(parts.hostId, patch) : undefined)}
                  ssh={parts.ssh}
                  sshMachines={sshMachines}
                  onOpenRemoteSettings={onOpenRemoteSettings}
                  machineName={nameMachine(entry.machine, entry.displayName)}
                />
              )
              return route.kind === 'local' ||
                (route.kind === 'wsl' && !parts.host) ||
                (route.kind === 'ssh' && !parts.ssh)
                ? []
                : [<React.Fragment key={formatEnvironmentRoute(route)}>{detail}</React.Fragment>]
            })
            const isOpen = expanded === key
            // The name the person gave the machine, else its own. The picker keeps its own name in view.
            const shownName = nameMachine(entry.machine, entry.displayName)
            const act = (): void => {
              // An SSH machine's Sign in is the person's own connect: ssh may
              // then ask them (a new host key, a password) in Studio's dialogs,
              // which a background try never does.
              if (status.action === 'retry' || (best.kind === 'ssh' && status.kind === 'signed-out'))
                void action.run({
                  key,
                  failed: copy.settings.machinesSettingsTab.couldNotReach(shownName),
                  act: () => retryEnvironment(entry),
                })
              else if (best.kind === 'tailnet') onOpenRemoteSettings?.()
              else setExpanded(key)
            }
            const mark =
              status.tone === 'working' ? (
                <WorkingMark label={`${shownName}: ${status.words}`} className="size-icon-lg" />
              ) : best.kind === 'local' ? (
                // This machine has no colour of its own here, so its glyph is drawn in the muted ink.
                <span aria-hidden="true" className="inline-flex text-[color:var(--text-muted)]">
                  <MachineKindGlyph kind="desktop" className="size-icon-lg" />
                </span>
              ) : (
                <MachineRowMark machine={entry.machine} />
              )
            // The row keeps one action in view, the one that its state asks
            // for, beside the switch and the chevron. The rarer ones are in its
            // More menu, so that a narrow window still has room for the name.
            const more: OverflowMenuItem[] = [
              ...(hostId && onShowAgentClis && (best.kind === 'local' || (host && settingsOf(hostId).enabled))
                ? [
                    {
                      id: 'agent-clis',
                      label: copy.settings.machinesSettingsTab.agentCLIsOnThisMachine2,
                      onSelect: () => onShowAgentClis(hostId),
                    },
                  ]
                : []),
              ...(ssh ? sshMenu.itemsFor(ssh) : []),
            ]
            return (
              <ProviderRow
                key={key}
                as="li"
                surface="card"
                icon={
                  // Every machine but this one is renamed, and its mark changed, from its mark.
                  best.kind !== 'local' ? (
                    <MachineMarkPicker machine={entry.machine} name={entry.displayName}>
                      {mark}
                    </MachineMarkPicker>
                  ) : (
                    mark
                  )
                }
                recessed={status.kind === 'offline'}
                name={shownName}
                version={
                  host?.isDefaultDistro ? 'default' : (entry.descriptor?.serverVersion ?? ssh?.server?.version ?? null)
                }
                stateLine={
                  <SshAddressLine machine={ssh} name={shownName}>
                    {withAddedBy(status.words, addedByOf(entry.environmentId))}
                    {desktop && home?.home && status.kind === 'ready' ? (
                      <PairedDesktopSettings target={desktop} name={shownName} own={home} />
                    ) : null}
                  </SshAddressLine>
                }
                {...(best.kind === 'wsl' && hostId
                  ? {
                      enabled: settingsOf(hostId).enabled,
                      // Turned off, its chats' views wait, as an unreachable
                      // machine's do, and are there when it is turned on again.
                      onEnabledChange: (enabled: boolean) => write(hostId, { enabled }),
                    }
                  : {})}
                {...(details.length > 0
                  ? { expanded: isOpen, onExpandedChange: (next: boolean) => setExpanded(next ? key : null) }
                  : {})}
                actions={
                  status.action || more.length > 0 ? (
                    <>
                      {status.action && status.actionLabel ? (
                        <OutlineButton
                          size="xs"
                          aria-label={`${status.actionLabel}, ${shownName}`}
                          busy={action.busy(key)}
                          onClick={act}
                        >
                          {status.actionLabel}
                        </OutlineButton>
                      ) : null}
                      {more.length > 0 ? (
                        <OverflowMenu
                          ariaLabel={copy.settings.machinesSettingsTab.moreFor(shownName)}
                          triggerTooltip={copy.settings.machinesSettingsTab.more}
                          items={more}
                        />
                      ) : null}
                    </>
                  ) : undefined
                }
              >
                {details.length > 0 ? <div className="space-y-4">{details}</div> : null}
              </ProviderRow>
            )
          })}
          {sshUnreadable ? (
            <li>
              <UnreadableRow
                label={copy.settings.machinesSettingsTab.sshMachines}
                error={sshUnreadable}
                onRetry={() => void reloadSsh()}
              />
            </li>
          ) : null}
          <LearnedPlaceRows views={places} opening={opener.opening} onOpen={opener.open} onForget={forgetPlace} />
          {canAddSsh ? (
            <li>
              {/* The list's own way to grow, at its foot: the dialog asks for the host. */}
              <RowButton density="bleed" onClick={() => setAdding(true)}>
                {/* Padded inside, so that the mark and the words line up with the machines' above. */}
                <span className="flex items-center gap-3 px-2 py-1 text-body">
                  <span
                    aria-hidden="true"
                    className="grid size-icon-lg shrink-0 place-items-center text-[color:var(--text-muted)]"
                  >
                    <ComposerPlusGlyph className="size-icon-sm" />
                  </span>
                  {copy.settings.machinesSettingsTab.addAnSSHMachine}
                </span>
              </RowButton>
            </li>
          ) : null}
        </SettingCard>
        {sshRefusedBy ? (
          <InlineNotice tone="warn">{copy.main.environments.ssh.sshPolicy.offByPolicy(sshRefusedBy)}</InlineNotice>
        ) : null}
        {opener.screen}
        {sshMenu.dialogs}
        {canAddSsh ? <AddSshMachineDialog api={window.api} open={adding} onClose={() => setAdding(false)} /> : null}
      </section>

      {offDistros.length > 0 ? (
        <section className="space-y-2">
          <SettingsSectionTitle count={offDistros.length}>
            {copy.settings.machinesSettingsTab.wSLDistributionsNotTurnedOn}
          </SettingsSectionTitle>
          <SettingCard as="ul" ariaLabel={copy.settings.machinesSettingsTab.wSLDistributionsNotTurnedOn}>
            {offDistros.map((host) => (
              <ProviderRow
                key={host.id}
                as="li"
                surface="card"
                icon={<MachineRowMark machine={{ kind: 'wsl', hostId: host.id }} />}
                recessed
                name={host.label}
                version={host.isDefaultDistro ? 'default' : null}
                stateLine={executionHostStateWords(host)}
                enabled={false}
                onEnabledChange={(enabled) => write(host.id, { enabled })}
              />
            ))}
          </SettingCard>
        </section>
      ) : listing?.wsl?.available && !(listing.hosts ?? []).some((host) => host.kind === 'wsl') ? (
        <p className={MUTED}>
          {copy.settings.machinesSettingsTab.noWslDistributionsInstallOneWith(
            <ProviderStateId key="command">{copy.settings.machinesSettingsTab.wslInstall}</ProviderStateId>,
          )}
        </p>
      ) : null}

      {machinesOn ? (
        <ContainerPlacesSection
          api={window.api}
          machines={sshMachines}
          asked={asked}
          after={<NewChatPlace machines={sshMachines} />}
        />
      ) : null}
    </div>
  )
}

/**
 * Where New chat starts a chat at first: on this computer, or in a fresh
 * container of its own at a place that can make one. Shown only once such a
 * place exists; a place picked before stays listed while it cannot answer.
 */
function NewChatPlace({ machines }: { machines: readonly SshEnvironmentSummary[] }): React.JSX.Element | null {
  const places = useFreshPlaces(window.api, machines)
  const saved = useWorkspaceStore((s) => s.appSettings.newChatContainer ?? null)
  const setSaved = useWorkspaceStore((s) => s.setNewChatContainer)
  const managed = useManagedPolicy()
  const words = copy.settings.machinesSettingsTab
  const listed = [
    ...places,
    ...(saved && !places.some((each) => samePlace(each.place, saved))
      ? [{ place: saved, where: containerHostWords(saved, machines) }]
      : []),
  ]
  // A policy that turns containers off is said on each place above, and leaves nothing to pick.
  if (listed.length === 0 || !policyAllows(managed?.policy ?? null, 'containers')) return null
  // not-copy: a select's value, never shown
  const here = 'here'
  return (
    <SettingCard>
      <SettingsRow label={words.newChatsStart}>
        <Select
          ariaLabel={words.newChatsStart}
          items={[
            { value: here, label: words.onThisComputer },
            ...listed.map((each) => ({ value: placeKey(each.place), label: words.inAFreshContainerOn(each.where) })),
          ]}
          value={saved ? placeKey(saved) : here}
          onChange={(value) => setSaved(listed.find((each) => placeKey(each.place) === value)?.place ?? null)}
        />
      </SettingsRow>
    </SettingCard>
  )
}

/** One way into a machine, and what is set up for it there. */
function RouteDetail({
  route,
  host,
  hostSettings,
  onHostChange,
  ssh,
  sshMachines,
  onOpenRemoteSettings,
  machineName,
}: {
  route: EnvironmentRoute
  host: ExecutionHostSummary | null
  hostSettings: ExecutionHostSettings | null
  onHostChange: (patch: Partial<ExecutionHostSettings>) => void
  ssh: SshEnvironmentSummary | null
  sshMachines: readonly SshEnvironmentSummary[]
  onOpenRemoteSettings?: () => void
  /** The machine's name, as its row shows it. */
  machineName: string
}): React.JSX.Element | null {
  if (route.kind === 'wsl' && host && hostSettings)
    return <MachineDetail host={host} settings={hostSettings} onChange={onHostChange} />
  if (route.kind === 'ssh' && ssh) {
    const detail = ssh.container ? (
      <ContainerMachineDetail machine={ssh} machines={sshMachines} api={window.api} />
    ) : (
      <SshMachineDetail machine={ssh} api={window.api} />
    )
    // An SSH machine runs its own agents, so it has its own choice of setup.
    // It is read only while the machine is connected, so that opening the row
    // does not start a connection.
    if (ssh.state !== 'connected') return detail
    return (
      <div className="space-y-3">
        <AgentSetupChoice target={{ route: formatEnvironmentRoute(route), name: machineName }} />
        {detail}
      </div>
    )
  }
  if (route.kind === 'tailnet')
    return (
      <div className="space-y-3">
        {/* Which setup that machine's agents read, chosen from here. */}
        <AgentSetupChoice target={{ route: formatEnvironmentRoute(route), name: machineName }} />
        <div className="flex items-center gap-3">
          <p className={`${MUTED} min-w-0 flex-1`}>{copy.settings.machinesSettingsTab.pairedOverTheTailnetManage}</p>
          {onOpenRemoteSettings ? (
            <OutlineButton size="xs" onClick={onOpenRemoteSettings}>
              {copy.settings.machinesSettingsTab.remoteSettings}
            </OutlineButton>
          ) : null}
        </div>
        <KeepOwnSettings target={{ route: formatEnvironmentRoute(route), name: machineName }} />
      </div>
    )
  return null
}

// How long the environment field waits after the last keystroke before it
// writes: long enough not to send main a patch per character.
const ENV_COMMIT_DELAY_MS = 600

function MachineDetail({
  host,
  settings,
  onChange,
}: {
  host: ExecutionHostSummary
  settings: ExecutionHostSettings
  onChange: (patch: Partial<ExecutionHostSettings>) => void
}): React.JSX.Element {
  // The environment is edited as text and parsed only when it is written, so
  // a half-typed line is never parsed away under the cursor. It is written a
  // moment after typing stops, on blur, and when the panel goes away: closing
  // Settings with Escape unmounts the field without a blur, and the edit used
  // to go with it.
  const [envText, setEnvText] = useState(() => envDrafts.get(host.id) ?? formatEnvLines(settings.env))
  const unreadable = unreadableEnvLines(envText)
  const latest = useRef({ envText, env: settings.env, onChange })
  latest.current = { envText, env: settings.env, onChange }
  const envTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const commitEnv = useCallback(() => {
    if (envTimer.current !== null) {
      clearTimeout(envTimer.current)
      envTimer.current = null
    }
    const current = latest.current
    const env = parseEnvLines(current.envText)
    // Unchanged is not a write: an unmount after no edit leaves main alone.
    if (formatEnvLines(env) === formatEnvLines(current.env)) return
    current.onChange({ env })
  }, [])
  useEffect(() => commitEnv, [commitEnv])
  return (
    <div className="space-y-4">
      <div className="divide-y divide-[color:var(--border-subtle)]">
        <SettingsRow label={copy.settings.machinesSettingsTab.shell} htmlFor={`machine-shell-${host.id}`}>
          <Input
            id={`machine-shell-${host.id}`}
            aria-label={copy.settings.machinesSettingsTab.shell2(host.label)}
            value={settings.shell ?? ''}
            onChange={(event) => onChange({ shell: event.target.value.trim() ? event.target.value : undefined })}
            placeholder={copy.settings.machinesSettingsTab.bashLi}
            size="md"
            fullWidth={false}
            className={ROW_FIELD}
          />
        </SettingsRow>
        <SettingsRow label={copy.settings.machinesSettingsTab.environment} htmlFor={`machine-env-${host.id}`} stacked>
          <Textarea
            id={`machine-env-${host.id}`}
            aria-label={copy.settings.machinesSettingsTab.environment2(host.label)}
            value={envText}
            onChange={(event) => {
              const text = event.target.value
              latest.current.envText = text
              if (unreadableEnvLines(text).length > 0) envDrafts.set(host.id, text)
              else envDrafts.delete(host.id)
              setEnvText(text)
              if (envTimer.current !== null) clearTimeout(envTimer.current)
              envTimer.current = setTimeout(commitEnv, ENV_COMMIT_DELAY_MS)
            }}
            onBlur={commitEnv}
            placeholder={copy.settings.machinesSettingsTab.nAMEValue}
            size="md"
            rows={3}
            className="font-mono"
            aria-invalid={unreadable.length > 0 || undefined}
            aria-describedby={unreadable.length > 0 ? `machine-env-problem-${host.id}` : undefined}
          />
          {unreadable.length > 0 ? (
            <ul
              id={`machine-env-problem-${host.id}`}
              role="status"
              className="mt-1.5 space-y-0.5 text-meta text-[color:var(--tone-warn)]"
            >
              {unreadable.map((each) => (
                <li key={each.line}>{copy.settings.machinesSettingsTab.envLineIsNotUsed(each.line, each.text)}</li>
              ))}
            </ul>
          ) : null}
        </SettingsRow>
      </div>
    </div>
  )
}

/**
 * How each WSL distribution's Studio server is reached, one row for each
 * distribution that is turned on and runs one. These sat in each machine's
 * detail until Settings was regrouped (owner, 2026-12-13), and they are on
 * Advanced now, beside this machine's own server: few people ever change them.
 * Each still writes its own machine's settings, so what it does is unchanged.
 * Listed only while Advanced is shown, since on Windows the first listing can
 * start WSL. Draws nothing on a computer without a distribution.
 */
export function WslServerConnectionRows(): React.JSX.Element | null {
  const { listing } = useExecutionHosts({ all: true })
  const hostSettings = useWorkspaceStore((s) => s.appSettings.hosts)
  const setHostSettings = useWorkspaceStore((s) => s.setHostSettings)
  const hosts = (listing?.hosts ?? []).filter(
    (host) => host.kind === 'wsl' && host.server && hostSettings?.[host.id]?.enabled,
  )
  if (hosts.length === 0) return null
  return (
    <SettingCard>
      {hosts.map((host) => {
        const settings = hostSettings?.[host.id] ?? emptyExecutionHostSettings()
        return (
          <ServerRow
            key={host.id}
            host={host}
            server={host.server!}
            settings={settings}
            onChange={(patch) => setHostSettings(host.id, { ...settings, ...patch })}
          />
        )
      })}
    </SettingCard>
  )
}

function ServerRow({
  host,
  server,
  settings,
  onChange,
}: {
  host: ExecutionHostSummary
  server: WslServerSummary
  settings: ExecutionHostSettings
  onChange: (patch: Partial<ExecutionHostSettings>) => void
}): React.JSX.Element {
  return (
    <SettingsRow
      label={copy.settings.machinesSettingsTab.serverConnection(host.label)}
      help={`${serverWords(server)} ${copy.settings.machinesSettingsTab.appliesNextStart}`}
    >
      <Select
        ariaLabel={copy.settings.machinesSettingsTab.serverConnection(host.label)}
        items={SERVER_TRANSPORT_ITEMS}
        value={settings.serverTransport ?? 'auto'}
        onChange={(value) => onChange({ serverTransport: value })}
      />
    </SettingsRow>
  )
}
