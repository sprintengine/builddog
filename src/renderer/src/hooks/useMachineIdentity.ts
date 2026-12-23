import React from 'react'

import { parseEnvironmentRoute } from '../../../../packages/studio-protocol/src/environment'
import {
  LOCAL_HOST_ID,
  distroOfHostId,
  isWslHostId,
  wslHostId,
  type ExecutionHostId,
} from '../../../shared/execution-host'
import {
  chosenMachineName,
  machineNameIdOf,
  machineNameOf,
  normalizeMachineName,
  resolveMachineIdentity,
  type MachineIdentity,
  type MachineMarkSetting,
  type MachineRef,
} from '../../../shared/machine-identity'
import type { SshEnvironmentSummary } from '../../../shared/ssh-environments'
import type { EnvironmentTarget } from '../studio/environmentStudio'
import { useWorkspaceStore } from '../store/workspaceStore'

// The window's side of machine identity (shared/machine-identity): a machine's
// kind and colour with the person's overrides from Settings › Machines applied.
// Every surface that marks a machine reads it here, so a change in Settings
// moves every mark at once.

/** A machine's identity, or null for this machine and for no machine. */
export function useMachineIdentity(machine: MachineRef | null): MachineIdentity | null {
  const marks = useWorkspaceStore((s) => s.appSettings.machineMarks)
  return React.useMemo(() => (machine ? resolveMachineIdentity(machine, marks) : null), [machine, marks])
}

/**
 * What a machine is called in this window: the name the person gave it, else
 * `ownName`, the name the surface showed before a machine could be named.
 * Null only where the surface has no name of its own to fall back on.
 */
export function useMachineName(machine: MachineRef | null, ownName: string): string
export function useMachineName(machine: MachineRef | null, ownName: string | null): string | null
export function useMachineName(machine: MachineRef | null, ownName: string | null): string | null {
  const identity = useMachineIdentity(machine)
  return ownName === null ? (identity?.name ?? null) : machineNameOf(identity, ownName)
}

/**
 * The name the person gave a machine, or null for one that goes by its own.
 * This machine can have one too, which the owner's other devices show.
 */
export function useChosenMachineName(machine: MachineRef | null): string | null {
  return useWorkspaceStore((s) => (machine ? chosenMachineName(machine, s.appSettings.machineMarks) : null))
}

/**
 * The same answer for a surface that names several machines in one render (a
 * menu's rows, a tab strip): a function of the machine and its own name.
 */
export function useMachineNamer(): (machine: MachineRef | null, ownName: string) => string {
  const marks = useWorkspaceStore((s) => s.appSettings.machineMarks)
  return React.useCallback(
    (machine, ownName) => machineNameOf(machine ? resolveMachineIdentity(machine, marks) : null, ownName),
    [marks],
  )
}

/** What a paired desktop is called, from the host name its pairing gives: the chosen name, else `ownName`. */
export function usePairedMachineName(hostName: string | null, ownName: string): string {
  const machine = React.useMemo<MachineRef | null>(
    () => (hostName ? { kind: 'paired', name: hostName } : null),
    [hostName],
  )
  return useMachineName(machine, ownName)
}

/**
 * Give a machine a name, or take it back with an empty one. The owner's other
 * desktops take the name on (server/home-machine/home-machine-service.ts). The kind
 * and the colour that the person chose for it are kept as they are.
 */
export function renameMachine(machine: MachineRef, name: string): void {
  const id = machineNameIdOf(machine)
  if (!id) return
  const { appSettings, setMachineMark } = useWorkspaceStore.getState()
  const held = appSettings.machineMarks?.[id]
  const chosen = normalizeMachineName(name)
  const mark: MachineMarkSetting = {
    ...(held?.kind ? { kind: held.kind } : {}),
    ...(held?.colour ? { colour: held.colour } : {}),
    ...(chosen ? { name: chosen } : {}),
  }
  setMachineMark(id, mark.kind || mark.colour || mark.name ? mark : null)
}

/** The ref for a machine on this computer: a WSL distribution, or this machine. */
export function hostMachineRef(hostId: ExecutionHostId | null | undefined): MachineRef {
  return hostId && isWslHostId(hostId) ? { kind: 'wsl', hostId } : { kind: 'local' }
}

/** A machine ref that names another machine than this computer, or null for this one: nothing to mark. */
export function otherMachineRef(ref: MachineRef | null): MachineRef | null {
  return ref && ref.kind !== 'local' ? ref : null
}

/** The ref for an SSH machine, by the host its config resolves to (what every device agrees on). */
export function sshMachineRef(machine: Pick<SshEnvironmentSummary, 'resolved' | 'destination'>): MachineRef {
  return machine.resolved
    ? { kind: 'ssh', host: machine.resolved.hostname, port: machine.resolved.port }
    : { kind: 'ssh', host: machine.destination }
}

// ── SSH machines by saved id ──────────────────────────────────────────────
//
// An SSH machine's route names the machine's SAVED id, and the saved id is
// this device's own (main mints it at random). The identity is
// keyed by the host name instead, so a row that knows only the saved id looks
// the host up here: one list for the window, read once and kept current from
// main's pushes, rather than one IPC per sidebar row.

type SshDirectory = { machines: SshEnvironmentSummary[]; listeners: Set<() => void>; started: boolean }

const sshDirectory: SshDirectory = { machines: [], listeners: new Set(), started: false }

function startSshDirectory(): void {
  if (sshDirectory.started) return
  const api = typeof window !== 'undefined' ? window.api : undefined
  if (typeof api?.sshEnvironmentsList !== 'function') return
  sshDirectory.started = true
  const reload = (): void => {
    void Promise.resolve(api.sshEnvironmentsList())
      .then((listed) => {
        sshDirectory.machines = Array.isArray(listed) ? listed : []
        for (const listener of sshDirectory.listeners) listener()
      })
      .catch(() => undefined)
  }
  reload()
  if (typeof api.onSshEnvironmentsChanged === 'function') api.onSshEnvironmentsChanged(() => reload())
}

function subscribeSshDirectory(listener: () => void): () => void {
  sshDirectory.listeners.add(listener)
  startSshDirectory()
  return () => sshDirectory.listeners.delete(listener)
}

/**
 * The machine a chat runs on, as a ref, read off its address: the environment
 * that holds it (an SSH machine, looked up by its saved id; a WSL
 * distribution; a paired desktop, by its name), else this computer, on the
 * host its window's terminals run on (`hostId`: a WSL distribution's
 * `wsl.exe`, for a terminal chat in a WSL project). Null while an SSH
 * machine's host is not known yet, so a row never shows a colour it would
 * change a moment later.
 */
export function useChatMachineRef(
  environment: EnvironmentTarget | null | undefined,
  hostId?: ExecutionHostId | null,
): MachineRef | null {
  const route = environment ? parseEnvironmentRoute(environment.route) : null
  const sshId = route?.kind === 'ssh' ? route.machine : null
  const sshMachines = React.useSyncExternalStore(
    sshId ? subscribeSshDirectory : noopSubscribe,
    () => sshDirectory.machines,
    () => sshDirectory.machines,
  )
  const sshMachine = sshId ? (sshMachines.find((machine) => machine.id === sshId) ?? null) : null
  // The same ref the composer and Settings › Machines build for this machine.
  const sshHost = sshMachine ? (sshMachine.resolved?.hostname ?? sshMachine.destination) : null
  const sshPort = sshMachine?.resolved?.port ?? null
  const distro = route?.kind === 'wsl' ? route.distro : null
  const elsewhere = environment && route?.kind !== 'local' ? environment : null
  const pairedName = elsewhere && !sshId && !distro ? elsewhere.name : null
  const host = elsewhere ? null : (hostId ?? LOCAL_HOST_ID)
  return React.useMemo<MachineRef | null>(() => {
    if (sshId) return sshHost ? { kind: 'ssh', host: sshHost, port: sshPort } : null
    if (distro) return { kind: 'wsl', hostId: wslHostId(distro) }
    if (pairedName !== null) return { kind: 'paired', name: pairedName }
    return hostMachineRef(host)
  }, [distro, host, pairedName, sshHost, sshId, sshPort])
}

/**
 * What a chat's machine is called on its marks, by the same address: the
 * environment's name, `WSL: <distro>` for a distribution, and null for this
 * computer, which wears no mark.
 */
export function chatMachineName(
  environment: EnvironmentTarget | null | undefined,
  hostId?: ExecutionHostId | null,
): string | null {
  const route = environment ? parseEnvironmentRoute(environment.route) : null
  if (route?.kind === 'wsl') return `WSL: ${route.distro}`
  if (environment && route?.kind !== 'local') return environment.name
  return hostId && isWslHostId(hostId) ? `WSL: ${distroOfHostId(hostId) ?? hostId}` : null
}

/**
 * What the machine that an address reaches is called in this window: the name
 * the person gave it, else the name the address carries (`target.name`). Empty
 * for no address.
 */
export function useEnvironmentMachineName(target: EnvironmentTarget | null | undefined): string {
  const ref = useChatMachineRef(target ?? null)
  return useMachineName(target ? otherMachineRef(ref) : null, target?.name ?? '')
}

function noopSubscribe(): () => void {
  return () => undefined
}
