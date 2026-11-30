import React from 'react'

import { parseEnvironmentRoute } from '../../../../packages/studio-protocol/src/environment'
import {
  LOCAL_HOST_ID,
  distroOfHostId,
  isWslHostId,
  wslHostId,
  type ExecutionHostId,
} from '../../../shared/execution-host'
import { resolveMachineIdentity, type MachineIdentity, type MachineRef } from '../../../shared/machine-identity'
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

function noopSubscribe(): () => void {
  return () => undefined
}
