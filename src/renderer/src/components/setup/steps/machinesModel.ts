import { copy } from '../../../../../shared/copy'
import type { SshEnvironmentSummary } from '../../../../../shared/ssh-environments'
import type { TailnetRemoteStatus } from '../../../../../shared/tailnet'
import type {
  MeshMachineReachability,
  MeshPairRequestPhase,
  MeshPairRequestView,
} from '../../../../../shared/tailnet-mesh'
import type { TailnetMachine } from '../../../../../shared/tailnet-machines'
import type { TailnetPeer, TailnetPeerScan } from '../../../../../shared/tailnet-peers'
import { requestIsFor } from '../../remote/machineRowModel'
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

// not-copy: a web address, which the browser opens
export const TAILSCALE_DOWNLOAD = 'https://tailscale.com/download'

/** How often a step looks again while Tailscale is not there yet. */
export const TAILSCALE_WATCH_MS = 4000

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
   * `paired` is paired from here already (this computer holds a credential
   * for it); `pair` answers as BuildDog; `install` does not,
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
    // Paired means that this computer can reach that one, which only a
    // credential held here gives. A device granted here is the other
    // direction: one that a pairing from there left behind, or the half that
    // a request from here mints for that machine before it is asked. Read as
    // paired, it turned a row to Connected the moment Pair was pressed and
    // hid the code that waited to be typed there.
    const route = pairRoute({ ...machine, inbound: null })
    // This computer is not another computer, and a phone has a step of its own.
    if (machine.isSelf || route.route === 'link') continue
    const peer = peerOf(machine, input.scan)
    // Known only from a device granted here, and not on the tailnet: there is
    // nothing here to pair with or to show as connected.
    if (!peer && !machine.outbound) continue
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

/**
 * Whether a machine that is paired from here answers now: main's last check
 * of the pairing when it has made one, else Tailscale's view of the machine.
 */
export function pairedUp(machine: TailnetMachine, reachability: MeshMachineReachability | undefined): boolean {
  if (!machine.outbound) return false
  return reachability && reachability.checkedAt !== null ? reachability.reachable : machine.online
}

/**
 * The request that a row waits on, with the code to type over there. Main's
 * copy comes first, because each poll restates the code and its expiry. The
 * answer that the row's own Pair got back stands in until main's copy has
 * arrived, so that the code shows as soon as Pair has an answer.
 */
export function waitingRequest(
  requests: readonly MeshPairRequestView[],
  asked: MeshPairRequestView | null,
  machine: TailnetMachine,
  address: string | null,
): MeshPairRequestView | null {
  if (asked) return requests.find((request) => request.requestId === asked.requestId) ?? asked
  return requests.find((request) => requestIsFor(request, machine, address)) ?? null
}

/**
 * What a row says when the request that its Pair made has ended, or null when
 * there is nothing to say. Setup is drawn over the toasts that say the same in
 * the rest of the app, so the row is the only place where it can be read.
 */
export function pairOutcome(phase: MeshPairRequestPhase, machineName: string, detail?: string): string | null {
  const words = copy.setup.machines
  switch (phase) {
    case 'denied':
      return words.declined(machineName)
    case 'expired':
      return words.lapsed(machineName)
    case 'failed':
      return detail || words.didNotComplete(machineName)
    case 'waiting':
    case 'approved':
    case 'cancelled':
      return null
  }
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
