import { describe, expect, test } from 'vitest'

import { copy } from '../../../../../shared/copy'
import type { SshEnvironmentSummary } from '../../../../../shared/ssh-environments'
import type { TailnetRemoteStatus } from '../../../../../shared/tailnet'
import type { MeshMachineReachability, MeshPairRequestView } from '../../../../../shared/tailnet-mesh'
import type { TailnetMachine } from '../../../../../shared/tailnet-machines'
import type { TailnetPeer, TailnetPeerScan } from '../../../../../shared/tailnet-peers'
import {
  pairedUp,
  pairOutcome,
  sshRows,
  sshTrouble,
  tailnetRows,
  tailscaleStage,
  waitingRequest,
} from './machinesModel'

function status(patch: Partial<TailnetRemoteStatus> = {}): TailnetRemoteStatus {
  return {
    enabled: false,
    running: false,
    endpoint: null,
    port: 7420,
    tailnetAddress: '100.64.0.1',
    lastError: null,
    notifications: true,
    devices: [],
    pairing: null,
    pairRequests: [],
    mcp: { url: null, httpUrl: null, https: { enabled: false, state: 'off', origin: null, message: null } },
    ...patch,
  }
}

function peer(hostName: string, patch: Partial<TailnetPeer> = {}): TailnetPeer {
  return {
    id: `node-${hostName}`,
    hostName,
    dnsName: `${hostName}.tail1234.ts.net`,
    address: '100.64.0.7',
    os: 'linux',
    online: true,
    isSelf: false,
    lastSeenAt: null,
    studio: null,
    ...patch,
  }
}

function scanOf(peers: TailnetPeer[]): TailnetPeerScan {
  return { tailscaleAvailable: true, unavailableReason: null, probedPort: 7420, peers }
}

function machine(name: string, patch: Partial<TailnetMachine> = {}): TailnetMachine {
  return {
    key: `${name}.tail1234.ts.net`,
    name,
    os: 'linux',
    isSelf: false,
    online: true,
    studio: false,
    live: false,
    lastSeenAt: null,
    inbound: null,
    outbound: null,
    ...patch,
  }
}

function ssh(destination: string, patch: Partial<SshEnvironmentSummary> = {}): SshEnvironmentSummary {
  return {
    id: `id-${destination}`,
    label: destination,
    destination,
    resolved: null,
    environmentId: null,
    settings: { keepRunning: false, paneTraffic: 'all', installDir: null, remoteDownload: false },
    addedAt: 0,
    state: 'idle',
    stateText: 'Not connected',
    working: false,
    action: 'connect',
    server: null,
    notes: [],
    ...patch,
  }
}

describe('tailscaleStage', () => {
  test('no tailnet address is Tailscale missing, unless the scan says it is installed but not connected', () => {
    const none = status({ tailnetAddress: null })
    expect(tailscaleStage(none, null).stage).toBe('loading')
    const missing = { ...scanOf([]), tailscaleAvailable: false, unavailableReason: 'Tailscale did not answer.' }
    expect(tailscaleStage(none, missing).stage).toBe('missing')
    const signedOut = {
      ...missing,
      unavailableReason: copy.main.automation.tailnet.tailnetPeers.tailscaleIsInstalledButNot,
    }
    expect(tailscaleStage(none, signedOut).stage).toBe('signed-out')
  })

  test('on the tailnet: off, then not started with its reason, then looking, then ready', () => {
    expect(tailscaleStage(status(), scanOf([])).stage).toBe('off')
    expect(tailscaleStage(status({ enabled: true, lastError: 'Port in use.' }), scanOf([]))).toEqual({
      stage: 'failed',
      reason: 'Port in use.',
    })
    const listening = status({ enabled: true, running: true, endpoint: '100.64.0.1:7420' })
    expect(tailscaleStage(listening, null).stage).toBe('looking')
    expect(tailscaleStage(listening, scanOf([])).stage).toBe('ready')
  })
})

describe('tailnetRows', () => {
  test('BuildDog gets Pair, a paired machine is paired, an offline one is asleep, and the rest get Install', () => {
    const peers = [
      peer('mac-mini', { studio: { product: 'x', transportVersion: 1, protocolVersions: [] } }),
      peer('build-box'),
      peer('dev-macbook-air', { online: false }),
    ]
    const rows = tailnetRows({
      machines: [
        machine('this-one', { isSelf: true }),
        machine('mac-mini', { studio: true }),
        machine('build-box'),
        machine('dev-macbook-air', { online: false }),
        machine('paired-box', { outbound: { connectionId: 'c1', scopes: [] } }),
        machine('android-phone', { os: 'android' }),
      ],
      scan: scanOf(peers),
      sshMachines: [],
      sshOn: true,
    })
    expect(rows.map((row) => [row.machine.name, row.route])).toEqual([
      ['mac-mini', 'pair'],
      ['build-box', 'install'],
      ['dev-macbook-air', 'asleep'],
      ['paired-box', 'paired'],
    ])
    expect(rows[0]?.endpoint).toBe('100.64.0.7:7420')
    expect(rows[1]?.destination).toBe('build-box.tail1234.ts.net')
  })

  test('with SSH machines off, a machine without BuildDog has nothing to press', () => {
    const rows = tailnetRows({
      machines: [machine('build-box')],
      scan: scanOf([peer('build-box')]),
      sshMachines: [],
      sshOn: false,
    })
    expect(rows.map((row) => row.route)).toEqual(['elsewhere'])
  })

  test('a peer that is already an SSH machine carries it, found by the name it was added under', () => {
    const saved = ssh('dev@build-box.tail1234.ts.net:22')
    const rows = tailnetRows({
      machines: [machine('build-box')],
      scan: scanOf([peer('build-box')]),
      sshMachines: [saved],
      sshOn: true,
    })
    expect(rows[0]?.route).toBe('install')
    expect(rows[0]?.ssh).toBe(saved)
  })
})

describe('pairing a machine from its row', () => {
  const studio = { product: 'x', transportVersion: 1, protocolVersions: [] }
  const reverseHalf = { devices: [{ id: 'tnd_1', scopes: [] }], scopes: [], nodes: [] }

  function request(patch: Partial<MeshPairRequestView> = {}): MeshPairRequestView {
    return {
      requestId: 'req-1',
      endpoint: '100.64.0.7:7420',
      machineName: 'mac-mini.tail1234.ts.net',
      comparisonCode: '481972',
      expiresAt: '2026-12-10T12:05:00.000Z',
      reverseOffered: true,
      ...patch,
    }
  }

  function reach(patch: Partial<MeshMachineReachability> = {}): MeshMachineReachability {
    return {
      connectionId: 'c1',
      machineName: 'mac-mini',
      checking: false,
      reachable: true,
      unauthorized: false,
      checkedAt: 1,
      lastReachedAt: 1,
      detail: null,
      ...patch,
    }
  }

  test('a device granted here is not a pairing from here, so the row keeps Pair and its code', () => {
    // Pressing Pair mints the reverse half here before the machine is asked,
    // and an earlier pairing from there leaves the same kind of record.
    const rows = tailnetRows({
      machines: [
        machine('mac-mini', { studio: true, inbound: reverseHalf }),
        machine('100.64.0.9', { key: 'device:tnd_2', online: false, inbound: reverseHalf }),
      ],
      scan: scanOf([peer('mac-mini', { studio })]),
      sshMachines: [],
      sshOn: true,
    })
    expect(rows.map((row) => [row.machine.name, row.route])).toEqual([['mac-mini', 'pair']])
  })

  test('the row shows the code from the answer to its Pair until main restates it', () => {
    const mini = machine('mac-mini', { studio: true })
    const asked = request()
    expect(waitingRequest([], asked, mini, '100.64.0.7')).toBe(asked)
    const restated = request({ comparisonCode: '120334' })
    expect(waitingRequest([restated], asked, mini, '100.64.0.7')).toBe(restated)
    // A request made elsewhere for the same machine is found by its address.
    const elsewhere = request({ requestId: 'req-2', machineName: '100.64.0.7' })
    expect(waitingRequest([elsewhere], null, mini, '100.64.0.7')).toBe(elsewhere)
    expect(waitingRequest([elsewhere], null, machine('build-box'), '100.64.0.8')).toBeNull()
  })

  test('Connected needs a credential held here and a machine that answers it', () => {
    const outbound = { connectionId: 'c1', scopes: [] }
    expect(pairedUp(machine('mac-mini', { inbound: reverseHalf }), undefined)).toBe(false)
    expect(pairedUp(machine('mac-mini', { outbound }), reach())).toBe(true)
    expect(pairedUp(machine('mac-mini', { outbound }), reach({ reachable: false, detail: 'Refused.' }))).toBe(false)
    // Before main has checked the pairing, Tailscale's view stands in.
    expect(pairedUp(machine('mac-mini', { outbound, online: false }), reach({ checkedAt: null }))).toBe(false)
    expect(pairedUp(machine('mac-mini', { outbound }), undefined)).toBe(true)
  })

  test('a request that ends without pairing says so in words', () => {
    const words = copy.setup.machines
    expect(pairOutcome('denied', 'mac-mini')).toBe(words.declined('mac-mini'))
    expect(pairOutcome('expired', 'mac-mini')).toBe(words.lapsed('mac-mini'))
    expect(pairOutcome('failed', 'mac-mini', 'The pairing could not be saved.')).toBe('The pairing could not be saved.')
    expect(pairOutcome('failed', 'mac-mini')).toBe(words.didNotComplete('mac-mini'))
    expect(pairOutcome('approved', 'mac-mini')).toBeNull()
    expect(pairOutcome('cancelled', 'mac-mini')).toBeNull()
  })
})

describe('sshRows', () => {
  test('lists config hosts and saved machines once, leaving out what the tailnet rows already show', () => {
    const onTailnet = ssh('build-box.tail1234.ts.net')
    const fromConfig = ssh('staging')
    const byHand = ssh('dev@10.0.0.4')
    const tailnet = tailnetRows({
      machines: [machine('build-box')],
      scan: scanOf([peer('build-box')]),
      sshMachines: [onTailnet, fromConfig, byHand],
      sshOn: true,
    })
    const rows = sshRows({
      suggestions: ['staging', 'build-box', 'github.com', 'other'],
      sshMachines: [onTailnet, fromConfig, byHand],
      tailnet,
      peers: [peer('build-box')],
    })
    expect(rows.map((row) => [row.name, row.fromConfig, row.ssh?.id ?? null])).toEqual([
      ['staging', true, fromConfig.id],
      ['other', true, null],
      ['dev@10.0.0.4', false, byHand.id],
    ])
  })
})

describe('sshTrouble', () => {
  test('says what went wrong only once the machine has stopped trying', () => {
    expect(sshTrouble(ssh('a', { state: 'failed', stateText: 'a refused the connection.' }))).toBe(
      'a refused the connection.',
    )
    expect(sshTrouble(ssh('a', { state: 'connecting', working: true }))).toBeNull()
    expect(sshTrouble(ssh('a'))).toBeNull()
  })
})
