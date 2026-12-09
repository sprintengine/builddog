import { copy } from '../../../../../shared/copy'
import type { SshEnvironmentSummary } from '../../../../../shared/ssh-environments'
import type { TailnetRemoteStatus } from '../../../../../shared/tailnet'
import type { TailnetMachine } from '../../../../../shared/tailnet-machines'
import type { TailnetPeer, TailnetPeerScan } from '../../../../../shared/tailnet-peers'
import { pairRoute } from '../../remote/pairRouteModel'
import { tailnetReadiness } from '../../settings/tailnetPanelModel'

// What the other-computers step shows, kept apart from the DOM so that its
// rules can be tested: where Tailscale stands, which machine on the tailnet
// gets Pair and which gets Install, and which hosts from the SSH config are
// left to list on their own.

export type TailscaleStage =
  | { stage: 'loading' }
  /** No tailnet here. Tailscale is not installed, or it is not running. */
  | { stage: 'missing' }
  /** Tailscale is installed but is not signed in or not started. */
  | { stage: 'signed-out' }
  /** On the tailnet, with the app's remote access turned off. */
  | { stage: 'off' }
  /** Remote access is on but its listener did not start, and why. */
  | { stage: 'failed'; reason: string }
  /** Remote access is on, and the scan for other machines has not answered yet. */
  | { stage: 'looking' }
  | { stage: 'ready' }

export function tailscaleStage(status: TailnetRemoteStatus | null, scan: TailnetPeerScan | null): TailscaleStage {
  if (!status) return { stage: 'loading' }
  if (!status.tailnetAddress) {
    if (!scan) return { stage: 'loading' }
    // The scan has no field for this, only its sentence. The local server is
    // the same build as this window, so the sentence is the same string.
    return scan.unavailableReason === copy.main.automation.tailnet.tailnetPeers.tailscaleIsInstalledButNot
      ? { stage: 'signed-out' }
      : { stage: 'missing' }
  }
  if (!status.enabled) return { stage: 'off' }
  const readiness = tailnetReadiness(status)
  if (readiness.state !== 'listening') return { stage: 'failed', reason: readiness.detail }
  if (!scan) return { stage: 'looking' }
  return { stage: 'ready' }
}

export type TailnetRow = {
  machine: TailnetMachine
  /**
   * `paired` is paired already; `pair` answers as BuildDog; `install` does not,
   * and can have BuildDog installed over SSH (or already has an SSH machine,
   * in `ssh`); `asleep` is offline; `elsewhere` does not answer as BuildDog
   * and SSH machines are not on in this session.
   */
  route: 'paired' | 'pair' | 'install' | 'asleep' | 'elsewhere'
  /** What Pair dials: the peer's tailnet address and the probed port. */
  endpoint: string | null
  /** What Install adds as an SSH machine: the peer's tailnet name. */
  destination: string | null
  /** The SSH machine already saved for this peer, when there is one. */
  ssh: SshEnvironmentSummary | null
}

/** The scan's row for a merged machine, as Settings › Remote finds it. */
export function peerOf(machine: TailnetMachine, scan: TailnetPeerScan | null): TailnetPeer | null {
  return scan?.peers.find((peer) => peer.hostName === machine.name || peer.dnsName === machine.key) ?? null
}

/** The host part of an SSH destination, lower case: `dev@build-box:2222` is `build-box`. */
function sshHost(destination: string): string {
  const host = destination.slice(destination.lastIndexOf('@') + 1)
  return host.replace(/:\d+$/u, '').replace(/\.$/u, '').toLowerCase()
}

function peerNames(peer: TailnetPeer): string[] {
  return [peer.dnsName, peer.hostName, peer.address]
    .filter((name): name is string => !!name)
    .map((name) => name.toLowerCase())
}

/** The saved SSH machine that reaches this peer, by the name that it was added under or resolves to. */
export function sshMachineFor(
  peer: TailnetPeer,
  sshMachines: readonly SshEnvironmentSummary[],
): SshEnvironmentSummary | null {
  const names = peerNames(peer)
  return (
    sshMachines.find(
      (machine) =>
        names.includes(sshHost(machine.destination)) ||
        (machine.resolved !== null && names.includes(machine.resolved.hostname.toLowerCase())),
    ) ?? null
  )
}

export function tailnetRows(input: {
  machines: readonly TailnetMachine[]
  scan: TailnetPeerScan | null
  sshMachines: readonly SshEnvironmentSummary[]
  sshOn: boolean
}): TailnetRow[] {
  const rows: TailnetRow[] = []
  for (const machine of input.machines) {
    const route = pairRoute(machine)
    // This computer is not another computer, and a phone has a step of its own.
    if (machine.isSelf || route.route === 'link') continue
    const peer = peerOf(machine, input.scan)
    const ssh = peer && input.sshOn ? sshMachineFor(peer, input.sshMachines) : null
    const row = { machine, endpoint: null, destination: null, ssh }
    if (route.route === 'none') rows.push({ ...row, route: 'paired' })
    else if (ssh) rows.push({ ...row, route: 'install' })
    else if (!machine.online) rows.push({ ...row, route: 'asleep' })
    else if (route.route === 'ask' && peer && input.scan)
      rows.push({ ...row, route: 'pair', endpoint: `${peer.address}:${input.scan.probedPort}` })
    else if (input.sshOn && peer) rows.push({ ...row, route: 'install', destination: peer.dnsName ?? peer.hostName })
    else rows.push({ ...row, route: 'elsewhere' })
  }
  return rows
}

export type SshRow = {
  key: string
  name: string
  /** What Install adds: the alias from the SSH config, or what was typed. */
  destination: string
  ssh: SshEnvironmentSummary | null
  fromConfig: boolean
}

/** The git hosts that an SSH config names so that git can push over SSH. */
const GIT_HOSTS = new Set(['github.com', 'gitlab.com', 'bitbucket.org', 'ssh.dev.azure.com', 'codeberg.org'])

/**
 * The SSH machines that the tailnet's rows do not already show: each host in
 * the SSH config, and each saved machine (one added by hand here among them).
 * A host that names a machine on the tailnet is shown there, once.
 */
export function sshRows(input: {
  suggestions: readonly string[]
  sshMachines: readonly SshEnvironmentSummary[]
  tailnet: readonly TailnetRow[]
  peers: readonly TailnetPeer[]
}): SshRow[] {
  const shownIds = new Set(input.tailnet.flatMap((row) => (row.ssh ? [row.ssh.id] : [])))
  const peerHosts = new Set(input.peers.filter((peer) => !peer.isSelf).flatMap(peerNames))
  const rows: SshRow[] = []
  const placed = new Set<string>()
  for (const alias of input.suggestions) {
    const ssh = input.sshMachines.find((machine) => machine.destination === alias) ?? null
    // A git host in the SSH config is where code is pushed, not a computer to run BuildDog on.
    if (!ssh && GIT_HOSTS.has(alias.toLowerCase())) continue
    if (ssh && shownIds.has(ssh.id)) continue
    if (!ssh && peerHosts.has(alias.toLowerCase())) continue
    if (ssh) placed.add(ssh.id)
    rows.push({ key: `config:${alias}`, name: ssh?.label ?? alias, destination: alias, ssh, fromConfig: true })
  }
  for (const ssh of input.sshMachines) {
    if (placed.has(ssh.id) || shownIds.has(ssh.id) || ssh.container) continue
    rows.push({ key: `saved:${ssh.id}`, name: ssh.label, destination: ssh.destination, ssh, fromConfig: false })
  }
  return rows
}

/** An SSH machine's install is under way, or its server is starting. */
export function sshWorking(ssh: SshEnvironmentSummary | null): boolean {
  return ssh?.working === true
}

/** The SSH machine answered and its server runs. */
export function sshConnected(ssh: SshEnvironmentSummary | null): boolean {
  return ssh?.state === 'connected'
}

/** A state whose words say what went wrong, such as SSH being refused, so the row shows them. */
export function sshTrouble(ssh: SshEnvironmentSummary | null): string | null {
  if (!ssh || ssh.working) return null
  return ssh.state === 'failed' ||
    ssh.state === 'unsupported' ||
    ssh.state === 'version-blocked' ||
    ssh.state === 'needs-sign-in'
    ? ssh.stateText
    : null
}
