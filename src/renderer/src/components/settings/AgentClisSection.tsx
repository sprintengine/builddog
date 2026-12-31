import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { AgentCliAvailabilityMap, CliInstallResult } from '../../../../shared/electron-api'
import {
  emptyExecutionHostSettings,
  isWslHostId,
  LOCAL_HOST_ID,
  type ExecutionHostId,
  type ExecutionHostSettings,
} from '../../../../shared/execution-host'
import { noteCliKeyChanged } from '../workspace/agentComposer/cliKeyChanges'
import { useWorkspaceStore } from '../../store/workspaceStore'
import CliIcon from '../CliIcon'
import {
  Badge,
  CliProviderStateLine,
  EmptyState,
  GhostButton,
  InlineNotice,
  Input,
  LoadingOverlay,
  MicroChip,
  OutlineButton,
  PrimaryButton,
  ProviderRow,
  resolveCliProviderState,
  SegmentedControl,
  Spinner,
} from '../ui'
import {
  cliRuntimeForPlugin,
  cliRuntimeOnMachine,
  orderInstalledPlugins,
  shownCliVersion,
  withoutRefusedClis,
} from '../workspace/newWorkspace/cliRuntimeOptions'
import { orderInstalledFirst, type AgentsMachine, type MachineCliAvailability } from './agentsMachine'
import { CliInstallButton, cliInstallLine, CliInstallOptions, CliInstallStatus, shownInstall } from './CliInstall'
import { useCliInstalls } from './cliInstalls'
import { CliUpdatePanel, type CliUpdateRun } from './CliUpdatePanel'
import { useCliModelManifest } from '../../store/cliModelManifestStore'
import { CliModelList } from './CliModelList'
import type { CliModelRefreshOutcome } from './modelDiscoveryLine'
import { useCliVersionChecks } from './useCliVersionChecks'
import { useManagedPolicy } from '../../studio/managedPolicy'
import { policyAllowsAgent } from '../../../../shared/policy/policy-limits'
import { SettingCard, SettingsRow, SettingsSectionTitle } from './SettingsAtoms'
import type { SettingsUpdateBadge } from '../../utils/settingsUpdateBadges'
import { isImeKey } from '../../utils/imeKey'
import { agentSettingsApi } from '../../studio/agentSettings'
import { windowChatServices } from '../panels/agentChat/windowChat'
import type { ConversationSecretStatusResult } from '../../../../shared/electron-api'
import { plainError } from '../../utils/plainError'
import { copy as appCopy } from '../../../../shared/copy'
import { orThrow, reportDone } from '../../utils/reportFailure'
import { confirmAction } from '../actions/confirmAction'
import { UnreadableRow } from '../actions/StateRows'
import { useAction } from '../actions/useAction'
import { useRead } from '../actions/useRead'
import { useInstallsRefusal } from '../../studio/installsPolicy'

// Row inputs hold an identifier (a command, a model id, a key), so they are
// mono; sized to the standard 240px row measure rather than stretched to the
// panel. `fullWidth={false}` goes with it because Tailwind resolves two width
// utilities by stylesheet order, not string order.
const MONO_FIELD = 'font-mono'
const ROW_FIELD = 'w-60 max-w-full font-mono'
const NO_AVAILABILITY: AgentCliAvailabilityMap = {}

/**
 * The machine switcher at the top of Settings ▸ Agents: the same segmented
 * control as General's update channel, because it is the same kind of choice —
 * one of a few named options, all worth seeing at once (owner ruling
 * 2026-09-24). Nothing at all with one machine, so macOS, Linux and a Windows
 * PC with no distribution turned on draw the tab exactly as before. Past two
 * machines the labels outgrow the row, so the control drops under its label
 * rather than squeezing it.
 */
export function AgentsMachineSwitcher({
  machines,
  value,
  onChange,
  badges,
}: {
  machines: readonly AgentsMachine[]
  value: ExecutionHostId
  onChange: (id: ExecutionHostId) => void
  /**
   * The CLI updates waiting on each machine (owner ruling 2026-09-25), worn on
   * that machine's segment only: main checks each WSL distribution's installed
   * CLIs against the registry as it does this machine's.
   */
  badges?: Readonly<Partial<Record<ExecutionHostId, SettingsUpdateBadge>>>
}): React.JSX.Element | null {
  if (machines.length < 2) return null
  return (
    <SettingCard>
      <SettingsRow label={appCopy.settings.agentClisSection.machine} stacked={machines.length > 2}>
        <SegmentedControl<ExecutionHostId>
          ariaLabel={appCopy.settings.agentClisSection.machine}
          items={machines.map((machine) => {
            const badge = badges?.[machine.id]
            return {
              value: machine.id,
              label: machine.label,
              badge: badge ? { count: badge.count, tone: badge.tone, label: badge.detail } : null,
            }
          })}
          value={value}
          onChange={onChange}
        />
      </SettingsRow>
    </SettingCard>
  )
}

type OpenCliRow = { machineId: string; cliId: string }
// How often a running update's output reaches the row. A package manager can
// print hundreds of lines a second; the row shows one of them.
const UPDATE_OUTPUT_FLUSH_MS = 250

/** Where one CLI's Update on one machine keeps its progress in `cliUpdateRuns`. */
export function cliUpdateRunKey(hostId: ExecutionHostId, cli: string): string {
  return hostId === LOCAL_HOST_ID ? cli : `${hostId}|${cli}`
}

export type CliUpdateRequest = {
  cli: AgentCli
  hostId: ExecutionHostId
  /** Reads the machine's list again once main has recorded the new version. */
  onSettled?: () => void
}

// Per CLI: which are being asked now, and what the last Refresh of each found.
type ModelRefreshState = { running: Record<string, boolean>; outcomes: Record<string, CliModelRefreshOutcome> }

export type AgentCliRuns = {
  modelRefresh: ModelRefreshState
  refreshCliModels: (cli: string) => Promise<void>
  cliUpdateRuns: Record<string, CliUpdateRun>
  runCliUpdate: (request: CliUpdateRequest) => Promise<void>
  open: OpenCliRow | null
  setOpen: (open: OpenCliRow | null) => void
}

/**
 * The Agents list's work in progress — a model refresh, each Update, the open
 * row. Called by the panel rather than the list, because the list unmounts with
 * its tab, and an Update still running must not come back with its button
 * enabled, able to start a second one beside it.
 */
export function useAgentCliRuns(): AgentCliRuns {
  const cliRuntimes = useWorkspaceStore((s) => s.appSettings.cliRuntimes)
  const hosts = useWorkspaceStore((s) => s.appSettings.hosts)
  const refreshCliAvailability = useWorkspaceStore((s) => s.refreshCliAvailability)
  const refreshCliVersionAdvisories = useWorkspaceStore((s) => s.refreshCliVersionAdvisories)
  const setCliModelCatalog = useWorkspaceStore((s) => s.setCliModelCatalog)

  // The last Refresh of each CLI. A failed probe keeps the last good list (the
  // answer carries no catalog for it), so only the words change. One CLI at a
  // time: the button sits on that CLI's list, and its answer is about that CLI.
  const [modelRefresh, setModelRefresh] = useState<ModelRefreshState>({ running: {}, outcomes: {} })
  const refreshCliModels = useCallback(
    async (cli: string) => {
      const api = agentSettingsApi
      setModelRefresh((current) => ({ ...current, running: { ...current.running, [cli]: true } }))
      let outcome: CliModelRefreshOutcome | null = null
      try {
        const result = await api.cliModelsDiscover({
          force: true,
          clis: [cli],
          cliRuntimes,
          previous: useWorkspaceStore.getState().appSettings.cliModelCatalog,
        })
        for (const entry of result.entries) {
          if (entry.catalog) setCliModelCatalog(entry.cli, entry.catalog)
          if (entry.cli === cli && (entry.error || entry.skipped)) {
            outcome = {
              ...(entry.error ? { error: entry.error } : {}),
              ...(entry.skipped ? { skipped: entry.skipped } : {}),
              at: Date.now(),
            }
          }
        }
      } catch (error) {
        outcome = { error: plainError(error).text, at: Date.now() }
      }
      setModelRefresh((current) => {
        const running = { ...current.running }
        delete running[cli]
        const outcomes = { ...current.outcomes }
        if (outcome) outcomes[cli] = outcome
        else delete outcomes[cli]
        return { running, outcomes }
      })
    },
    [cliRuntimes, setCliModelCatalog],
  )

  // Per-CLI, per-machine Update runs (the version advisory's button):
  // running while the command is in flight, then main's answer, which says
  // whether it updated, was already up to date, left the version where it
  // was, or is the person's to run (CliUpdatePanel says which).
  const [cliUpdateRuns, setCliUpdateRuns] = useState<Record<string, CliUpdateRun>>({})
  const runCliUpdate = useCallback(
    async ({ cli, hostId, onSettled }: CliUpdateRequest) => {
      const api = agentSettingsApi
      const runtime = cliRuntimeOnMachine(cli, hostId, { cliRuntimes, hosts })
      const key = cliUpdateRunKey(hostId, cli)
      setCliUpdateRuns((prev) => ({ ...prev, [key]: { running: true, log: '', result: null, error: null } }))
      // Updates stream on the output installs use, one per CLI per machine,
      // so the same CLI updating on two machines at once keeps two logs. The
      // chunks are gathered and handed on a few times a second.
      let pending = ''
      let timer: ReturnType<typeof setTimeout> | null = null
      const flush = () => {
        timer = null
        if (!pending) return
        const chunk = pending
        pending = ''
        setCliUpdateRuns((prev) => {
          const run = prev[key]
          return run?.running ? { ...prev, [key]: { ...run, log: run.log + chunk } } : prev
        })
      }
      const unsubscribe = api.onCliInstallOutput(
        cli,
        (chunk) => {
          pending += chunk
          timer ??= setTimeout(flush, UPDATE_OUTPUT_FLUSH_MS)
        },
        hostId,
      )
      let result: CliInstallResult | null = null
      let error: string | null = null
      try {
        result = await api.cliUpdate(cli, runtime)
      } catch (caught) {
        error = plainError(caught).text
      } finally {
        unsubscribe()
        if (timer) clearTimeout(timer)
        flush()
      }
      setCliUpdateRuns((prev) => ({
        ...prev,
        [key]: { running: false, log: result?.log || prev[key]?.log || '', result, error },
      }))
      // Main detected this CLI again on this machine when the update finished
      // and recorded it, so these reads pick the new version up without a
      // re-scan of every CLI.
      if (hostId === LOCAL_HOST_ID) await refreshCliAvailability({ cliRuntimes })
      onSettled?.()
      void refreshCliVersionAdvisories()
    },
    [cliRuntimes, hosts, refreshCliAvailability, refreshCliVersionAdvisories],
  )

  // The CLI row whose detail is open. It belongs to the
  // machine it was opened on, compared as the list renders: another machine's
  // list never mounts that row open, not even for the one commit an effect
  // would take to close it — its installers would already have been looked up
  // on the new machine by then.
  const [open, setOpen] = useState<OpenCliRow | null>(null)

  return { modelRefresh, refreshCliModels, cliUpdateRuns, runCliUpdate, open, setOpen }
}

/**
 * Settings ▸ Agents' list of agent CLIs, for one machine.
 *
 * This machine's list is the one it always was: the store's availability, its
 * version advisories and Update, the command on `cliRuntimes`, and the
 * CLI-wide settings (model list, custom model ids, API key). A WSL machine's
 * list is that machine's own: its probe, its command overrides
 * (`hosts[id].cliCommands`), and install bound to it — the controls that sat
 * under each distribution on the Machines tab until 2026-09-24. The CLI-wide
 * settings are not repeated under it: they are not the machine's, and drawing
 * them there would say they were.
 */
export function AgentClisSection({
  machine,
  machineAvailability,
  onMachineReload,
  showMachine,
  runs,
  updateBadgeClis,
  action,
}: {
  machine: AgentsMachine
  /** Held by the panel, so a running Update or model refresh, and the open row, outlive a visit to another tab. */
  runs: AgentCliRuns
  /** The WSL machine's probe; null for this machine, whose answer is the store's. */
  machineAvailability: MachineCliAvailability | null
  /** Reads the WSL machine's list again, after main recorded a change to it. */
  onMachineReload: () => void
  /** A switcher is on screen, so a state line names the machine it found the CLI on. */
  showMachine: boolean
  /**
   * The CLIs on this machine whose update is still news — not installed, not
   * dismissed — and so wear a count beside their Update button
   * (useSettingsUpdateBadges). A CLI whose update was dismissed keeps its
   * Update; only the badge goes.
   */
  updateBadgeClis: ReadonlySet<string>
  /** The page's controls for the list: its freshness and the re-check, on the list's own band. */
  action?: React.ReactNode
}): React.JSX.Element {
  const wsl = isWslHostId(machine.id) ? machine.id : null
  const cliRuntimes = useWorkspaceStore((s) => s.appSettings.cliRuntimes)
  const cliModelCatalog = useWorkspaceStore((s) => s.appSettings.cliModelCatalog)
  const hostSettings = useWorkspaceStore((s) => (wsl ? s.appSettings.hosts?.[wsl] : undefined))
  const setHostSettings = useWorkspaceStore((s) => s.setHostSettings)
  const pluginCatalogEntries = useWorkspaceStore((s) => s.pluginCatalogEntries)
  const pluginCatalogStatus = useWorkspaceStore((s) => s.pluginCatalogStatus)
  const pluginCatalogError = useWorkspaceStore((s) => s.pluginCatalogError)
  const refreshPluginCatalog = useWorkspaceStore((s) => s.refreshPluginCatalog)
  // Detection map shared with the deployment pickers — drives the at-a-glance
  // status on every CLI row without a per-row probe.
  const localAvailability = useWorkspaceStore((s) => s.cliAvailability)
  const localAvailabilityStatus = useWorkspaceStore((s) => s.cliAvailabilityStatus)
  const localAvailabilityError = useWorkspaceStore((s) => s.cliAvailabilityError)
  // Installed version against the registry's newest, per CLI, for the machine
  // shown. Main compares hourly, on Re-check and after an update it ran.
  const cliVersionAdvisories = useWorkspaceStore((s) => s.cliVersionAdvisories[machine.id])
  const checkCliVersions = useCliVersionChecks().value
  const setCliRuntime = useWorkspaceStore((s) => s.setCliRuntime)
  const forgetCliModels = useWorkspaceStore((s) => s.forgetCliModels)
  const lastSelectedModel = useWorkspaceStore((s) => s.appSettings.lastSelectedAgentModel)
  const installedPluginRows = useMemo(() => orderInstalledPlugins(pluginCatalogEntries), [pluginCatalogEntries])

  const cliAvailability = wsl ? (machineAvailability?.map ?? NO_AVAILABILITY) : localAvailability
  const cliAvailabilityStatus = wsl ? (machineAvailability?.status ?? 'loading') : localAvailabilityStatus
  const cliAvailabilityError = wsl ? (machineAvailability?.error ?? null) : localAvailabilityError
  const ownSettings: ExecutionHostSettings = hostSettings ?? emptyExecutionHostSettings()
  const writeHostCommands = (cliCommands: Record<string, string>): void => {
    if (wsl) setHostSettings(wsl, { ...ownSettings, cliCommands })
  }

  const { modelRefresh, refreshCliModels, cliUpdateRuns, runCliUpdate } = runs
  const cliModelManifest = useCliModelManifest()
  const selectedCliId = runs.open?.machineId === machine.id ? runs.open.cliId : null
  const openRow = (cliId: string | null): void => runs.setOpen(cliId ? { machineId: machine.id, cliId } : null)

  // This computer's list follows an install by itself, through the store. A WSL
  // machine's own list is read again once one of its installs has ended well,
  // which an install from before this list first showed the machine is not.
  const installs = useCliInstalls()
  const lastInstalledAt = installedPluginRows.reduce((latest, plugin) => {
    const run = installs.get(plugin.id, machine.id)
    return run?.status === 'installed' ? Math.max(latest, run.finishedAt) : latest
  }, 0)
  const reloadMachine = useRef(onMachineReload)
  useEffect(() => {
    reloadMachine.current = onMachineReload
  })
  const readUpTo = useRef(new Map<string, number>())
  useEffect(() => {
    const read = readUpTo.current.get(machine.id)
    readUpTo.current.set(machine.id, lastInstalledAt)
    if (wsl && read !== undefined && lastInstalledAt > read) reloadMachine.current()
  }, [wsl, machine.id, lastInstalledAt])

  // An install is followed in its row, so the list keeps its order from the
  // press until Settings is left, rather than moving the row once it is done.
  const installing = installedPluginRows.some((plugin) => {
    const status = installs.get(plugin.id, machine.id)?.status
    return status === 'installing' || status === 'installed'
  })

  // Installed first, then what this machine does not have — dimmed below it.
  // The order is taken again only while no row is open: a row the person is
  // working in (typing an override, installing) must not move under them when
  // a probe of the half-typed command answers "missing", or when the install
  // it is running succeeds.
  // A distribution's server is given this computer's policy, so one policy holds for every machine listed here.
  const managed = useManagedPolicy()
  const installsRefused = useInstallsRefusal()
  const heldOrder = useRef<{ machineId: string; ids: string[]; absent: ReadonlySet<string> } | null>(null)
  const rows = useMemo(() => {
    const fresh = orderInstalledFirst(
      withoutRefusedClis(
        installedPluginRows,
        managed?.policy ?? null,
        (id) => cliAvailability[id]?.installed === true,
      ).map((plugin) => ({
        plugin,
        state: resolveCliProviderState(cliAvailability[plugin.id], cliAvailabilityStatus),
      })),
      (row) => row.state.health === 'missing',
    )
    const held = heldOrder.current
    if (
      (selectedCliId !== null || installing) &&
      held?.machineId === machine.id &&
      held.ids.length === fresh.length &&
      fresh.every((row) => held.ids.includes(row.plugin.id))
    ) {
      return held.ids.map((id) => fresh.find((row) => row.plugin.id === id)!)
    }
    heldOrder.current = {
      machineId: machine.id,
      ids: fresh.map((row) => row.plugin.id),
      absent: new Set(fresh.filter((row) => row.state.health === 'missing').map((row) => row.plugin.id)),
    }
    return fresh
  }, [installedPluginRows, cliAvailability, cliAvailabilityStatus, selectedCliId, installing, machine.id, managed])

  // Two lists: the agents that are here, and the ones that could be. Together
  // they gave a tool nobody has the same weight as the ones in use. A row
  // changes lists only when the order is taken again, so an install that ends
  // does not move the row that is saying so.
  const absent = heldOrder.current?.absent ?? new Set<string>()
  const here = rows.filter((row) => !absent.has(row.plugin.id))
  const notHere = rows.filter((row) => absent.has(row.plugin.id))
  const renderRow = ({ plugin, state }: (typeof rows)[number]): React.JSX.Element => {
    const localCommand = cliRuntimeForPlugin(plugin.id, cliRuntimes).command
    const command = wsl ? (ownSettings.cliCommands[plugin.id] ?? '') : localCommand
    // The registry advisory for this CLI on the machine shown: main
    // compares the version detection found there.
    const advisory = checkCliVersions ? cliVersionAdvisories?.[plugin.id] : undefined
    const behind = state.installed && advisory?.status === 'behind_latest' && !!advisory.latestVersion
    const updateRun = cliUpdateRuns[cliUpdateRunKey(machine.id, plugin.id)]
    const run = shownInstall(installs.get(plugin.id, machine.id), state.installed)
    const refusedBy = managed && !policyAllowsAgent(managed.policy, plugin.id) ? managed.organization : null
    const commandFieldId = wsl ? `machine-cli-${wsl}-${plugin.id}` : `cli-command-${plugin.id}`
    return (
      <ProviderRow
        key={plugin.id}
        as="li"
        surface="card"
        // A CLI this machine does not have takes the muted ink on its
        // mark as well as its name (the row recedes the opacity).
        icon={
          <CliIcon
            cli={plugin.id}
            className={`size-icon-lg ${
              state.health === 'missing' ? 'text-[color:var(--text-muted)]' : 'text-[color:var(--text-default)]'
            }`}
          />
        }
        // No health dot (owner, 2026-09-10): nine identical green
        // dots down a column is a status idiom spent on a fact
        // nobody is scanning for. What a person is scanning for is
        // the one row that is behind, and that row's count sits
        // beside its Update button (owner ruling 2026-09-25) —
        // beside the thing that answers it, rather than on the
        // mark, so the row wears one badge and not two.
        // A CLI this machine does not have recedes, and sits below
        // every one it does, so the list reads as what is here
        // first. Only a DEFINITIVE absence: a probe that never
        // answered is not absence, and must not push a
        // likely-installed CLI into the background.
        recessed={state.health === 'missing'}
        name={plugin.displayName}
        version={shownCliVersion(plugin.id, state.version)}
        stateLine={
          refusedBy
            ? appCopy.settings.agentClisSection.notAllowed(refusedBy)
            : (cliInstallLine(run) ?? (
                <>
                  <CliProviderStateLine
                    state={state}
                    binary={plugin.binary}
                    machineLabel={showMachine && wsl ? machine.label : null}
                    // Deliberately not the reason: a failed batch probe
                    // wipes every entry, so the reason is one fact for the
                    // whole list and the section states it once above the
                    // list rather than nine times down the rows.
                    probeError={null}
                  />
                  {/* Provenance, only where it distinguishes: a plugin
                        the user installed from a folder is the one this list
                        cannot otherwise explain. */}
                  {plugin.source === 'bundled' ? null : (
                    <>
                      {' · '}
                      {appCopy.settings.agentClisSection.installedFromAFolder}
                    </>
                  )}
                  {/* The version advisory: the newest the registry
                        publishes. Nothing here for a CLI that is current or
                        unknown. */}
                  {behind ? (
                    <>
                      {' '}
                      <MicroChip>
                        {appCopy.settings.agentClisSection.updateAvailableChip(advisory.latestVersion)}
                      </MicroChip>
                    </>
                  ) : null}
                </>
              ))
        }
        // An install's progress, or why it failed, without opening the row.
        status={
          run ? <CliInstallStatus cli={plugin.id} name={plugin.displayName} hostId={machine.id} offerSignIn /> : null
        }
        expanded={selectedCliId === plugin.id}
        // There is nothing to set up for one that may not run.
        onExpandedChange={refusedBy ? undefined : (next) => openRow(next ? plugin.id : null)}
        // Install is offered only on a definitive negative probe. A
        // CLI whose probe never completed may well be installed, so
        // offering to install it would be a fake affordance — those
        // rows say so on their state line and route to Re-check.
        actions={
          state.health === 'missing' ? (
            // The outline secondary, not the primary: nine accent
            // Installs down the bottom of the list pulled the eye to
            // exactly the rows the list recedes (owner, 2026-09-24).
            <CliInstallButton cli={plugin.id} name={plugin.displayName} hostId={machine.id} />
          ) : behind && !advisory.updateCommand?.manual ? (
            <span className="inline-flex items-center gap-1.5">
              {updateBadgeClis.has(plugin.id) ? (
                <Badge
                  tone="accent"
                  count={1}
                  ariaLabel={appCopy.settings.agentClisSection.updateAvailable(
                    plugin.displayName,
                    advisory.latestVersion,
                  )}
                />
              ) : null}
              {/* Outline too (2026-11-04): beside the count, an accent
                            Update said "new" twice in the loudest colour on the
                            page, once per outdated CLI. The count carries the
                            news; "Update everything" above is the one press. */}
              <OutlineButton
                size="xs"
                disabled={updateRun?.running === true}
                onClick={() => {
                  // Open, so what the command prints is on screen as
                  // it runs, and a failure lands where it is seen.
                  openRow(plugin.id)
                  void runCliUpdate({
                    cli: plugin.id,
                    hostId: machine.id,
                    ...(wsl ? { onSettled: onMachineReload } : {}),
                  })
                }}
              >
                {updateRun?.running ? <Spinner className="icon-sm" /> : null}
                {appCopy.settings.agentClisSection.update}
              </OutlineButton>
            </span>
          ) : behind ? (
            // An update this app cannot run for this copy: the row
            // opens on the command to run instead.
            <OutlineButton size="xs" onClick={() => openRow(plugin.id)}>
              {appCopy.settings.agentClisSection.howToUpdate}
            </OutlineButton>
          ) : null
        }
      >
        {/* The per-instance form, in place: which installer the row's
                    Install uses, then how this CLI runs. */}
        {/* The update: what runs and how to run it yourself, the one
                    line it is printing, and how it ended. */}
        {behind || updateRun ? (
          <CliUpdatePanel
            displayName={plugin.displayName}
            latestVersion={behind ? advisory.latestVersion : null}
            updateCommand={advisory?.updateCommand ?? null}
            run={updateRun}
            onUpdate={() =>
              void runCliUpdate({
                cli: plugin.id,
                hostId: machine.id,
                ...(wsl ? { onSettled: onMachineReload } : {}),
              })
            }
          />
        ) : null}
        {state.health === 'missing' && run?.status !== 'installing' ? (
          <CliInstallOptions cli={plugin.id} name={plugin.displayName} binary={plugin.binary} hostId={machine.id} />
        ) : null}

        <div className="mt-3 divide-y divide-[color:var(--border-subtle)]">
          {/* Until the CLI is here there is nothing to set up but where to find it. */}
          {!wsl && plugin.modelSelection && state.health !== 'missing' ? (
            <CliModelList
              cli={plugin.id}
              name={plugin.displayName}
              manifest={cliModelManifest.clis[plugin.id]}
              {...(state.installed && !installsRefused && !advisory?.updateCommand?.manual
                ? {
                    onUpdateCli: () => {
                      void runCliUpdate({ cli: plugin.id, hostId: machine.id })
                    },
                    updateRunning: updateRun?.running === true,
                  }
                : {})}
              declared={plugin.modelSelection}
              catalog={cliModelCatalog?.[plugin.id]}
              userModels={cliRuntimes?.[plugin.id]?.models}
              removedModels={cliRuntimes?.[plugin.id]?.removedModels}
              refreshing={modelRefresh.running[plugin.id] === true}
              outcome={modelRefresh.outcomes[plugin.id] ?? null}
              selectedModel={
                lastSelectedModel?.cli === plugin.id && lastSelectedModel.model ? lastSelectedModel.model : null
              }
              onRefresh={() => void refreshCliModels(plugin.id)}
              onEdit={(edit, retired) => {
                setCliRuntime(plugin.id, { models: edit.models, removedModels: edit.removedModels })
                // A removed id leaves every picker, so it must stop
                // being the remembered launch default too, or each
                // spawn surface that named it keeps passing
                // `--model <removed id>`. A chat already on it keeps
                // running: its picker shows the row as "Not listed".
                if (retired.length > 0) forgetCliModels(plugin.id, retired)
              }}
            />
          ) : null}
          <CommandOverrideRow
            key={`${machine.id}:${plugin.id}`}
            id={commandFieldId}
            label={
              wsl
                ? appCopy.settings.agentClisSection.commandOverrideOn(plugin.displayName, machine.label)
                : appCopy.settings.agentClisSection.commandOverride2(plugin.displayName)
            }
            command={command}
            binary={plugin.binary}
            found={
              cliAvailabilityStatus === 'loading'
                ? 'checking'
                : state.health === 'missing'
                  ? 'missing'
                  : state.installed
                    ? { version: shownCliVersion(plugin.id, state.version) }
                    : null
            }
            onSave={(next) => {
              if (!wsl) {
                setCliRuntime(plugin.id, { command: next })
                return
              }
              const commands = { ...ownSettings.cliCommands }
              if (next) commands[plugin.id] = next
              else delete commands[plugin.id]
              writeHostCommands(commands)
            }}
          />

          {!wsl && plugin.auth && state.health !== 'missing' ? (
            <CliCredentialRow pluginId={plugin.id} displayName={plugin.displayName} label={plugin.auth.label} />
          ) : null}
        </div>
      </ProviderRow>
    )
  }

  return (
    <>
      {/* The batch availability probe failing is a different fact from a
          plugin registry failure, and until now it was surfaced nowhere at
          all: every row simply read "Not found". */}
      {cliAvailabilityStatus === 'error' && cliAvailabilityError ? (
        // The heading's own Re-check asks again, so the notice needs no button.
        <InlineNotice tone="warn">
          {appCopy.settings.agentClisSection.agentClisCouldNotBeChecked(
            showMachine ? machine.label : null,
            plainError(cliAvailabilityError).text,
          )}
        </InlineNotice>
      ) : null}

      {pluginCatalogStatus === 'loading' && installedPluginRows.length === 0 ? (
        <LoadingOverlay label={appCopy.settings.agentClisSection.loadingAgentCLIs} className="py-8" />
      ) : pluginCatalogStatus === 'error' ? (
        // The failure carries its own recovery, per the notice contract —
        // a Retry parked below the message is a dead end with a button.
        <InlineNotice
          tone="error"
          title={appCopy.settings.agentClisSection.thePluginRegistryCouldNot}
          hint={pluginCatalogError ?? undefined}
          action={
            <OutlineButton size="md" onClick={() => void refreshPluginCatalog()}>
              {appCopy.settings.agentClisSection.retry}
            </OutlineButton>
          }
        />
      ) : installedPluginRows.length === 0 ? (
        <EmptyState
          density="list"
          title={appCopy.settings.agentClisSection.noAgentPluginsAreInstalled}
          action={
            <OutlineButton size="md" onClick={() => void refreshPluginCatalog()}>
              {appCopy.settings.agentClisSection.refresh}
            </OutlineButton>
          }
        />
      ) : (
        // The list card (setting-row → The list card, 2026-09-15): the
        // section band with the count outside, one bordered surface, the
        // rows full-bleed inside it — the shape the Remote tab's machines
        // drew first.
        <section className="space-y-2">
          {installsRefused ? <InlineNotice tone="warn">{installsRefused}</InlineNotice> : null}
          <SettingsSectionTitle count={here.length} action={action}>
            {appCopy.settings.agentClisSection.agentCLIs}
          </SettingsSectionTitle>
          <SettingCard
            as="ul"
            ariaLabel={
              showMachine
                ? appCopy.settings.agentClisSection.agentCLIsOn(machine.label)
                : appCopy.settings.agentClisSection.agentCLIs
            }
          >
            {(here.length > 0 ? here : notHere).map(renderRow)}
          </SettingCard>
          {here.length > 0 && notHere.length > 0 ? (
            <>
              <SettingsSectionTitle className="pt-3">
                {appCopy.settings.agentClisSection.notInstalled}
              </SettingsSectionTitle>
              <SettingCard as="ul" ariaLabel={appCopy.settings.agentClisSection.notInstalled}>
                {notHere.map(renderRow)}
              </SettingCard>
            </>
          ) : null}
        </section>
      )}
    </>
  )
}

/**
 * The command to run for a CLI, when it is not the usual one. It is saved when
 * the field is left or Enter is pressed: saved on each letter, every half of a
 * path was looked for, and the row said that the CLI had gone. What BuildDog
 * found with it is said under the field.
 */
function CommandOverrideRow({
  id,
  label,
  command,
  binary,
  found,
  onSave,
}: {
  id: string
  /** Names the CLI, so that a screen reader does not hear one label for every row. */
  label: string
  command: string
  binary: string
  found: 'checking' | 'missing' | { version: string | null } | null
  onSave: (command: string) => void
}): React.JSX.Element {
  const words = appCopy.settings.agentClisSection
  const [draft, setDraft] = useState(command)
  const held = useRef(command)
  useEffect(() => {
    held.current = command
    setDraft(command)
  }, [command])
  const save = () => {
    const next = draft.trim()
    if (next === held.current) return
    held.current = next
    onSave(next)
  }
  // Leaving Settings with Escape takes the field away without a blur.
  const leaving = useRef(save)
  leaving.current = save
  useEffect(() => () => leaving.current(), [])
  const help =
    draft.trim() !== command
      ? words.pressEnterToSave
      : !command || !found
        ? words.whatTheCommandIsFor(binary)
        : found === 'checking'
          ? words.lookingForTheCommand
          : found === 'missing'
            ? words.commandNotFound
            : words.commandFound(found.version)
  return (
    <SettingsRow
      label={words.commandOverride}
      help={
        command && found === 'missing' && draft.trim() === command ? (
          <span role="alert" className="text-[color:var(--tone-error)]">
            {help}
          </span>
        ) : (
          help
        )
      }
      htmlFor={id}
    >
      <Input
        id={id}
        aria-label={label}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={save}
        onKeyDown={(event) => {
          if (!isImeKey(event) && event.key === 'Enter') save()
        }}
        placeholder={binary}
        spellCheck={false}
        size="md"
        fullWidth={false}
        className={ROW_FIELD}
      />
    </SettingsRow>
  )
}

// API-key entry for a CLI whose manifest declares `auth` (e.g. Z.AI). Reads and
// writes the Studio's one credential store over the protocol's
// `providers.secretStatus` / `setSecret` / `clearSecret`, by the CLI's manifest
// id: the same store, and the same calls, the chat Providers tab uses. Mirrors
// its masked/save/remove pattern; the value is write-only and never read back.
function CliCredentialRow({ pluginId, displayName, label }: { pluginId: string; displayName: string; label: string }) {
  const words = appCopy.settings.agentClisSection
  const readStatus = useCallback(
    async () => orThrow(await windowChatServices().providers.secretStatus({ providerId: pluginId })),
    [pluginId],
  )
  const { value: status, error, reading, retry, set: setStatus } = useRead<ConversationSecretStatusResult>(readStatus)
  const [draft, setDraft] = useState('')
  const action = useAction()
  const saving = action.busy('save')

  const known = status?.ok === true ? status.status : null
  const configured = known?.configured === true
  // Environment-sourced keys are owned outside the app; don't offer Remove.
  const canClear = configured && known?.source !== 'environment'
  const inputId = `cli-credential-${pluginId}`

  const save = () => {
    const value = draft.trim()
    if (!value) return
    void action.run({
      key: 'save',
      failed: words.couldNotSaveTheKey(displayName),
      act: () => windowChatServices().providers.setSecret({ providerId: pluginId, value }),
      done: (answer) => {
        setStatus(answer)
        setDraft('')
        noteCliKeyChanged()
        reportDone(words.keySavedFor(displayName))
      },
    })
  }

  const clear = async () => {
    const did = await confirmAction({
      title: words.removeTheKey(displayName),
      body: words.whatRemovingTheKeyDoes(displayName),
      confirmLabel: words.remove,
      pendingLabel: words.removing,
      failed: words.couldNotRemoveTheKey(displayName),
      act: async () => setStatus(orThrow(await windowChatServices().providers.clearSecret({ providerId: pluginId }))),
    })
    if (did) noteCliKeyChanged()
  }

  if (!status && error) return <UnreadableRow label={label} error={error} reading={reading} onRetry={retry} />
  return (
    <SettingsRow
      label={label}
      htmlFor={configured ? undefined : inputId}
      help={
        configured && known?.source === 'environment' ? (
          words.setByAnEnvironmentVariable
        ) : configured && known?.persistence === 'session' ? (
          <span className="text-[color:var(--tone-warn)]">{words.keptUntilTheAppQuits}</span>
        ) : configured ? (
          words.aKeyIsSaved
        ) : undefined
      }
      stacked={!configured}
    >
      {configured ? (
        canClear ? (
          <GhostButton size="md" tone="danger" onClick={() => void clear()}>
            {words.remove}
          </GhostButton>
        ) : null
      ) : (
        <div className="flex items-center gap-2">
          <Input
            id={inputId}
            type="password"
            aria-label={`${displayName}${words.aPIKey}`}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (isImeKey(event)) return
              if (event.key === 'Enter') {
                event.preventDefault()
                save()
              }
            }}
            placeholder={words.pasteAPIKey}
            autoComplete="off"
            disabled={saving}
            size="md"
            fullWidth={false}
            className={`min-w-0 flex-1 ${MONO_FIELD}`}
          />
          <PrimaryButton
            size="md"
            onClick={save}
            busy={saving}
            disabled={saving || !status || !draft.trim()}
            className="shrink-0"
          >
            {saving ? words.saving : words.save}
          </PrimaryButton>
        </div>
      )}
    </SettingsRow>
  )
}
