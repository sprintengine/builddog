import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { encodeQrCode } from '../../../../shared/qr-code'
import {
  type TailnetPairingOfferView,
  type TailnetPairingState,
  type TailnetRemoteStatus,
  type TailnetScope,
} from '../../../../shared/tailnet'
import { mergeMachines, normalizeNodeName, type TailnetMachine } from '../../../../shared/tailnet-machines'
import type { TailnetPeerScan } from '../../../../shared/tailnet-peers'
import { GhostButton, Input, LinkButton, OutlineButton, PrimaryButton, ScopePill, ScopePillSet, StatusDot } from '../ui'
import { LinkGlyph } from '../ui/CommonGlyphs'
import { DevicePhoneGlyph } from '../AppIcons'
import { SettingCard, SettingsPageHeader, SettingsSectionTitle, SettingToggle } from './SettingsAtoms'
import { outstandingPairingNote, pairingExpiry, tailnetReadiness } from './tailnetPanelModel'
import { MachineList, MachineRow } from '../remote/MachineRow'
import { useRevokes } from '../../hooks/useSharedPlaces'
import { PairDeviceModal, type PairDeviceTarget } from '../remote/PairDeviceModal'
import { pairRoute } from '../remote/pairRouteModel'
import { GRANT_SCOPES, toggleScope } from '../remote/scopePickerModel'
import { PairRequestCard } from '../remote/PairRequestCard'
import { OutboundPairRequestCard } from '../remote/OutboundPairRequestCard'
import { requestIsFor } from '../remote/machineRowModel'
import { removeDevice, removeMachine } from '../remote/removeAccess'
import { AccessList, accessRead } from './AccessList'
import { ConnectMcpClient } from './AutomationServerSettings'
import { useLocalApps } from './LocalAppsSettings'
import { useMcpHttpClients } from './McpHttpSettings'
import { McpClientRow, ResetRegistrationsRow, TailnetMcpRows } from './RemoteMcpSection'
import { policyAllows } from '../../../../shared/policy/policy-limits'
import { useManagedPolicy } from '../../studio/managedPolicy'
import { ManagedByLine } from './ManagedByLine'
import { useTailnetPresence } from '../workspace/topbar/useTailnetPresence'
import { hostPlatform } from '../../clientCapabilities'
import { isImeKey } from '../../utils/imeKey'
import { tailnetApi } from '../../studio/tailnet'
import { copy as appCopy } from '../../../../shared/copy'
import { confirmAction } from '../actions/confirmAction'
import { RequirementRow, UnreadableRow } from '../actions/StateRows'
import { useAction } from '../actions/useAction'
import { useRead } from '../actions/useRead'
import { TAILSCALE_DOWNLOAD, tailscaleStage } from '../setup/steps/machinesModel'
import { copyToClipboardWithToast } from '../../utils/copyToClipboardWithToast'
import { plainError, type PlainError } from '../../utils/plainError'
import { reportDone } from '../../utils/reportFailure'

// Settings → Remote: one switch, one list of who has access, the machines
// that could, and what to give an MCP client.
//
// What this replaced was four sections that were really one question. "This
// machine" printed a tailnet address, a port and an endpoint nobody types;
// "Paired devices" listed the machines that may drive this one; "Machines on
// your tailnet" listed the same machines again from Tailscale's side, behind a
// Scan button; and a "Pairing" section owned the code. One machine could appear
// in three of them, with a different name and a different verb in each, and the
// thing a person actually wanted to know — what may that machine do here — was
// a bare scope count with no way to see it or change it.
//
// So: `mergeMachines` folds the three sources into one row per Tailscale node,
// the scan runs by itself, and the scope set is the one link on the row. A
// machine that is let in is a row of the list of who has access (AccessList),
// with the apps and MCP clients that are; the others are under it, to pair.
//
// Everything here is the Studio protocol's `tailnet.*` and `mesh.*`, and what
// lets someone in is served to Studio's own desktop windows only. The matching
// `tailnet.*` gateway tools let an agent ON THIS MACHINE drive the same
// service, but that family is refused over the tailnet itself, so no paired
// remote device can pair another device or widen its own reach.

/** The pairing code's countdown; a code with a minute left should look like it. */
const EXPIRY_TICK_MS = 1000

const words = appCopy.settings.remoteTailnetSettingsTab
const readStatus = () => tailnetApi.tailnetGetStatus()

export function RemoteTailnetSettingsTab() {
  const { value, error: unreadable, reading, retry, set: setStatus } = useRead<TailnetRemoteStatus>(readStatus)
  const status = value ?? null
  const [offer, setOffer] = useState<TailnetPairingOfferView | null>(null)
  const [scan, setScan] = useState<TailnetPeerScan | null>(null)
  const [pairTarget, setPairTarget] = useState<PairDeviceTarget | null>(null)
  // A pairing link carried from a machine nobody is sitting at (a server, a
  // headless box). Behind the split button's caret now rather than a footer
  // disclosure, but the same flow.
  const [pasteOpen, setPasteOpen] = useState(false)
  const [pairingLink, setPairingLink] = useState('')
  // Each control is busy on its own, and what went wrong is said in a toast:
  // the page is long, and one line at its top was out of sight of the row that
  // had been pressed.
  const action = useAction()
  // A revoke made here that a paired machine has not heard yet, because it is off.
  const waitingRevokes = useRevokes().filter((revoke) => revoke.machines.some((machine) => !machine.held))
  const [now, setNow] = useState(() => Date.now())
  // The newest pushed revision applied, so an older push cannot roll the tab
  // back. A read that resolves after a push loses to it in `useRead`.
  const appliedRevision = useRef(0)

  // Live updates: every pushed payload carries fresh
  // status, so a pair request arriving — or being answered from any other
  // surface — lands here without a refetch.
  useEffect(() => {
    return tailnetApi.onTailnetEvent((payload) => {
      // `current` is the listener as it stands when the stream (re)opens:
      // applied whatever its revision, which restarts with the server.
      if (payload.event.kind !== 'current' && payload.revision < appliedRevision.current) return
      appliedRevision.current = payload.revision
      setStatus(payload.status)
      // The local offer holds the one-time TOKEN (main never re-serves it),
      // but the pairing's existence is main's fact: cancelled or replaced
      // from any other surface, a dead QR must not stay on screen.
      setOffer((current) => (current && payload.status.pairing?.expiresAt === current.expiresAt ? current : null))
    })
  }, [setStatus])

  const outstandingPairing = status?.pairing ?? null
  const pendingRequestCount = status?.pairRequests.length ?? 0
  // The outward half — machines this Studio drives, requests it has made — from
  // the same pushed presence the Remote glyph reads, so this tab and the
  // popover cannot disagree.
  const presence = useTailnetPresence()
  const askingCount = presence.meshRequests.length

  // Only ticks while a countdown is on screen: an idle panel should not wake
  // once a second for a number nobody is looking at.
  useEffect(() => {
    if (!offer && !outstandingPairing && pendingRequestCount === 0 && askingCount === 0) return undefined
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), EXPIRY_TICK_MS)
    return () => clearInterval(timer)
  }, [offer, outstandingPairing, pendingRequestCount, askingCount])

  const readiness = tailnetReadiness(status)
  // The organisation's managed policy may switch remote control off. The server
  // then refuses to turn it on, to pair and to look for machines.
  const managed = useManagedPolicy()
  const heldBy = managed && !policyAllows(managed.policy, 'remoteControl') ? managed : null
  const enabled = !heldBy && (status?.enabled ?? false)
  const pairRequests = status?.pairRequests ?? []

  // The scan is not a button any more. It was one because it shells out to
  // `tailscale status`, which felt like something to ask for — but the answer
  // is the LIST, and a list behind a button is a list a person has to be told
  // to fetch. It runs on mount and again whenever the listener's state moves,
  // which is the only thing that can change what a peer would answer.
  const [scanError, setScanError] = useState<PlainError | null>(null)
  const [scanning, setScanning] = useState(false)
  const scanTurn = useRef(0)
  const lookForMachines = useCallback(async () => {
    const mine = ++scanTurn.current
    setScanning(true)
    const answer = await tailnetApi.tailnetListPeers().catch((error: unknown) => plainError(error))
    if (mine !== scanTurn.current) return
    setScanning(false)
    // The merged list still has every paired machine, so a look that failed
    // is one quiet line with a way to look again, and not the page's news.
    if ('text' in answer) {
      setScan(null)
      setScanError(answer)
    } else {
      setScan(answer)
      setScanError(null)
    }
  }, [])
  useEffect(() => {
    if (readiness.state === 'loading') return
    void lookForMachines()
    return () => {
      scanTurn.current += 1
    }
  }, [readiness.state, lookForMachines])

  // Someone who went off to install Tailscale or to sign in to it comes back
  // to this window, and the page has looked again by the time they read it.
  // Under a policy that forbids remote control, Tailscale would change nothing.
  const offTailnet = !heldBy && readiness.state === 'no-tailnet'
  const checkTailscale = useCallback(() => {
    retry()
    void lookForMachines()
  }, [retry, lookForMachines])
  useEffect(() => {
    if (!offTailnet) return
    window.addEventListener('focus', checkTailscale)
    return () => window.removeEventListener('focus', checkTailscale)
  }, [offTailnet, checkTailscale])

  const machines = useMemo(
    () =>
      mergeMachines({
        // Only used when the scan produced no self row — Tailscale absent or
        // down — so the tab still says which machine you are sitting at.
        self: { name: appCopy.settings.remoteTailnetSettingsTab.thisMachine, os: hostPlatform() },
        // MCP clients are programs, not machines: each has a row of its own
        // in the list of who has access, and several may sign in from one laptop.
        devices: (status?.devices ?? []).filter((device) => device.origin.kind !== 'oauth'),
        connections: presence.mesh,
        peers: scan?.peers ?? [],
        now,
      }),
    [status?.devices, presence.mesh, scan, now],
  )

  // The machines "Pair a device" can ask, in list order. Built here rather than
  // in the dialog because the endpoint needs the scan's address and port.
  const pairablePeers = useMemo(
    () =>
      scan
        ? machines
            .filter((machine) => pairRoute(machine).route === 'ask')
            .map((machine) => ({
              kind: 'peer' as const,
              endpoint: `${peerAddressOf(machine, scan)}:${scan.probedPort}`,
              machineName: machine.name,
            }))
        : [],
    [machines, scan],
  )

  const setEnabled = async (next: boolean): Promise<TailnetRemoteStatus> => {
    const answer = await tailnetApi.tailnetSetEnabled(next)
    setStatus(answer)
    // Turning it off drops any outstanding pairing in the main process; the
    // panel must not keep showing a code that no longer works.
    if (!next) setOffer(null)
    return answer
  }

  const turnOn = () => void action.run({ key: 'enabled', failed: words.couldNotTurnOn, act: () => setEnabled(true) })

  // Off cuts every paired device at once, so it says which, and that nothing
  // has to be paired again. With none paired there is nothing to ask about.
  const turnOff = () => {
    const cut = [...(status?.devices ?? []).map((device) => device.name)]
    if (cut.length === 0)
      return void action.run({ key: 'enabled', failed: words.couldNotTurnOff, act: () => setEnabled(false) })
    void confirmAction({
      title: words.turnOffTitle,
      body: words.turnOffBody(cut),
      confirmLabel: words.turnOff,
      pendingLabel: words.turningOff,
      failed: words.couldNotTurnOff,
      act: () => setEnabled(false),
    })
  }

  // Pairing needs the listener, so a switch that is off is asked about before
  // the permissions are chosen, and not refused after.
  const startPairing = async (target: PairDeviceTarget) => {
    if (!enabled) {
      const on = await confirmAction({
        title: words.turnOnToPairTitle,
        body: words.turnOnToPairBody,
        confirmLabel: words.turnOnAndContinue,
        pendingLabel: words.turningOn,
        tone: 'default',
        failed: words.couldNotTurnOn,
        act: async () => {
          const answer = await setEnabled(true)
          if (!answer.running) throw new Error(answer.lastError ?? '')
        },
      })
      if (!on) return
    }
    setPairTarget(target)
  }

  const createPairing = (scopes: TailnetScope[], target: PairDeviceTarget): void => {
    if (target.kind === 'peer') {
      // Both ways, always (owner ruling 2026-09-10): the same set is what we
      // ask for over there and what we grant back here.
      void action.run({
        key: 'pair',
        failed: words.couldNotAsk(target.machineName),
        act: () => tailnetApi.meshRequestPairing(target.endpoint, { scopes, reverseScopes: scopes }),
        done: () => setPairTarget(null),
      })
      return
    }
    void action.run({
      key: 'pair',
      failed: words.couldNotMakeACode,
      act: () => tailnetApi.tailnetOfferPairing(scopes),
      done: (made) => {
        setPairTarget(null)
        setPasteOpen(false)
        setOffer(made)
        setNow(Date.now())
        retry()
      },
    })
  }

  const cancelPairing = () =>
    void action.run({
      key: 'cancel-pairing',
      failed: words.couldNotCancel,
      act: () => tailnetApi.tailnetCancelPairing(),
      done: (answer) => {
        setStatus(answer)
        setOffer(null)
      },
    })

  const devices = status?.devices ?? []

  const changeScopes = (
    changed: ReadonlyArray<{ id: string; scopes: TailnetScope[] }>,
    name: string,
    key: string,
    change: (held: TailnetScope[]) => TailnetScope[],
  ) =>
    void action.run({
      key,
      failed: words.couldNotChangeWhatMayDo(name),
      // Each device of a computer that holds several, from what it holds
      // itself: taking a scope back from one alone would leave the computer with it.
      act: async () => {
        for (const device of changed)
          setStatus(await tailnetApi.tailnetUpdateDeviceScopes(device.id, change(device.scopes)))
      },
    })

  // Every family, and whatever else it holds: a machine that is the owner's
  // own stays so when Grant fills in a family that it lacks.
  const grantFamilies = (machine: TailnetMachine) => {
    if (!machine.inbound) return
    changeScopes(machine.inbound.devices, machine.name, `machine:${machine.key}`, (held) =>
      GRANT_SCOPES.reduce((scopes, scope) => toggleScope(scopes, scope, true), held),
    )
  }

  // `machine:operate` alone, by name: the one scope that Grant never gives.
  const setOperate = (machine: TailnetMachine, next: boolean) => {
    if (!machine.inbound) return
    changeScopes(machine.inbound.devices, machine.name, `machine:${machine.key}`, (held) =>
      toggleScope(held, 'machine:operate', next),
    )
  }

  const setHttps = (next: boolean) =>
    void action.run({
      key: 'https',
      failed: next ? words.couldNotTurnOnHttps : words.couldNotTurnOffHttps,
      act: () => tailnetApi.tailnetSetHttps(next),
      done: setStatus,
    })

  const resetRegistrations = () =>
    void confirmAction({
      title: words.resetTitle,
      body: words.resetBody,
      confirmLabel: words.reset,
      pendingLabel: words.resetting,
      failed: words.couldNotReset,
      act: async () => setStatus(await tailnetApi.tailnetResetMcpRegistrations()),
    }).then((did) => did && reportDone(words.registrationsReset))

  // Pair by a carried link: the possession-based path for a machine with
  // nobody in front of it to approve a request.
  const pairByLink = () => {
    const link = pairingLink.trim()
    if (!link) return
    void action.run({
      key: 'pair-by-link',
      failed: words.couldNotPairByLink,
      act: () => tailnetApi.meshPair(link),
      done: (result) => {
        setPairingLink('')
        setPasteOpen(false)
        if (result.ok) reportDone(words.pairedWith(result.connection.machineName))
      },
    })
  }

  const pairing = offer ?? outstandingPairing
  const localApps = useLocalApps()
  const httpClients = useMcpHttpClients()

  // Each request this machine is waiting on, drawn under the row of the
  // machine it asked: the code is typed over there, so it belongs beside that
  // machine's name, not at the foot of the page. One that matches no row
  // (the scan has not seen that machine yet) keeps the section of its own.
  const requestFor = (machine: TailnetMachine) =>
    presence.meshRequests.find((request) =>
      requestIsFor(request, machine, scan ? peerAddressOf(machine, scan) : null),
    ) ?? null
  const unplacedRequests = presence.meshRequests.filter(
    (request) =>
      !machines.some(
        (machine) => !machine.isSelf && requestIsFor(request, machine, scan ? peerAddressOf(machine, scan) : null),
      ),
  )

  const allowedIn = machines.filter((machine) => machine.inbound !== null)
  // This one, those it could pair with, and any that only let it in.
  const others = machines.filter((machine) => machine.inbound === null)
  const mcpDevices = devices.filter((device) => device.origin.kind === 'oauth')
  // Nothing can be paired with no tailnet to pair over, and the card above says how to get on one.
  const cannotPair = heldBy
    ? { held: appCopy.settings.settingsPanel.managedBy(heldBy.organization) }
    : offTailnet
      ? { held: words.needsTailscale }
      : readiness.state === 'loading'
        ? { held: appCopy.actions.checking }
        : {}
  const machineRow = (machine: TailnetMachine) => {
    const waiting = machine.isSelf ? null : requestFor(machine)
    return (
      <MachineRow
        key={machine.key}
        machine={machine}
        now={now}
        busy={action.busy(`machine:${machine.key}`)}
        accessRead={status !== null}
        clients={mcpDevices.filter((device) => normalizeNodeName(device.lastPeerNode) === machine.key).length}
        waiting={waiting ? <OutboundPairRequestCard request={waiting} now={now} variant="row" /> : null}
        onPair={(target) =>
          void startPairing(pairablePeers.find((peer) => peer.machineName === target.name) ?? { kind: 'code' })
        }
        onRevoke={(target) => void removeMachine(target, devices)}
        onGrant={grantFamilies}
        onOperate={setOperate}
      />
    )
  }

  return (
    <div className="space-y-5">
      <SettingsPageHeader title={appCopy.settings.settingsPanel.remoteAccess} />

      <SettingCard>
        {unreadable && !status ? (
          <UnreadableRow
            label={words.remoteControlOverYourTailnet}
            error={unreadable}
            reading={reading}
            onRetry={retry}
          />
        ) : null}
        {unreadable && !status ? null : (
          <SettingToggle
            label={appCopy.settings.remoteTailnetSettingsTab.remoteControlOverYourTailnet}
            // The listener's state is the page's only status word, on the row
            // that turns it on (owner, 2026-12-17: not in the bar). It is said
            // only while the switch is on: "Off" beside an off switch says
            // nothing, and a missing Tailscale is the row's own requirement. No
            // `label` on the dot: it sits beside text saying the same thing,
            // which is exactly when the primitive asks to stay decorative.
            description={
              heldBy ? (
                <ManagedByLine managed={heldBy} />
              ) : readiness.state === 'listening' || readiness.state === 'not-listening' ? (
                <span className="inline-flex items-center gap-1.5">
                  <StatusDot tone={readiness.tone} />
                  {readiness.label}
                  {readiness.state === 'not-listening' ? `: ${readiness.detail}` : null}
                </span>
              ) : undefined
            }
            enabled={enabled}
            onChange={(next) => (next ? turnOn() : turnOff())}
            // Turning it OFF stays available whatever the state; only turning it
            // ON is refused, and only when there is no tailnet to bind to.
            disabled={heldBy !== null || action.busy('enabled') || (!enabled && !readiness.canTurnOn)}
            requirement={offTailnet ? words.needsTailscale : undefined}
          />
        )}
        {offTailnet ? (
          <TailscaleRequirement
            signedOut={tailscaleStage(status, scan).stage === 'signed-out'}
            checking={reading || scanning}
            onCheck={checkTailscale}
          />
        ) : null}
      </SettingCard>

      {pairRequests.length > 0 ? (
        <section>
          <SettingsSectionTitle className="mb-1.5" count={pairRequests.length}>
            {appCopy.settings.remoteTailnetSettingsTab.waitingToBeAnswered}
          </SettingsSectionTitle>
          <SettingCard>
            {pairRequests.map((request) => (
              <PairRequestCard key={request.id} request={request} now={now} variant="flush" />
            ))}
          </SettingCard>
        </section>
      ) : null}

      <AccessList
        sources={[
          {
            read: accessRead(appCopy.settings.accessList.devices, {
              value,
              error: unreadable,
              reading,
              retry,
            }),
            rows: [
              ...allowedIn.map(machineRow),
              ...mcpDevices.map((device) => (
                <McpClientRow
                  key={`mcp-${device.id}`}
                  device={device}
                  now={now}
                  busy={action.busy(`client:${device.id}`)}
                  onRevoke={() => void removeDevice(device, devices)}
                  onUpdateScopes={(scopes) => changeScopes([device], device.name, `client:${device.id}`, () => scopes)}
                />
              )),
            ],
            add: [
              {
                id: 'device',
                label: words.pairADevice,
                icon: <DevicePhoneGlyph className="icon-sm" />,
                // A machine to ask comes first: asking needs nothing carried
                // between the two machines. The link is the fallback.
                onSelect: () => void startPairing(pairablePeers[0] ?? { kind: 'code' }),
                ...cannotPair,
              },
              {
                id: 'paste',
                label: words.pasteAPairingLink,
                icon: <LinkGlyph className="icon-sm" />,
                onSelect: () => setPasteOpen(true),
                ...cannotPair,
              },
            ],
          },
          localApps,
          httpClients,
        ]}
      >
        {pairing ? (
          <>
            <SettingsSectionTitle
              action={
                <GhostButton size="xs" onClick={cancelPairing} busy={action.busy('cancel-pairing')}>
                  {words.cancel}
                </GhostButton>
              }
            >
              {words.pairADevice}
            </SettingsSectionTitle>
            <PairingCodeCard offer={offer} pairing={outstandingPairing} now={now} />
          </>
        ) : null}
        {pasteOpen && !pairing ? (
          <div className="flex items-center gap-2">
            <Input
              value={pairingLink}
              onChange={(event) => setPairingLink(event.target.value)}
              placeholder={appCopy.settings.remoteTailnetSettingsTab.builddogTailnetPair}
              aria-label={appCopy.settings.remoteTailnetSettingsTab.pairingLink}
              autoFocus
              onKeyDown={(event) => {
                if (isImeKey(event)) return
                if (event.key === 'Enter') pairByLink()
                if (event.key === 'Escape') setPasteOpen(false)
              }}
            />
            <GhostButton size="md" onClick={() => setPasteOpen(false)}>
              {words.cancel}
            </GhostButton>
            <PrimaryButton
              size="md"
              onClick={pairByLink}
              busy={action.busy('pair-by-link')}
              disabled={!pairingLink.trim() || action.busy('pair-by-link')}
            >
              {action.busy('pair-by-link') ? words.pairing : words.pair}
            </PrimaryButton>
          </div>
        ) : null}

        {waitingRevokes.map((revoke) => (
          <p key={revoke.id} className="text-body leading-5 text-[color:var(--text-muted)]">
            {appCopy.settings.remoteTailnetSettingsTab.revokedOn(
              revoke.name,
              revoke.machines.filter((machine) => machine.held).map((machine) => machine.name),
              revoke.machines.filter((machine) => !machine.held).map((machine) => machine.name),
            )}
          </p>
        ))}
      </AccessList>

      <section className="space-y-2">
        <SettingsSectionTitle count={others.length}>{words.machines}</SettingsSectionTitle>
        {/* A failed scan still leaves rows — this machine, and every machine
            already paired — so the reason cannot wait for an empty list. Shown
            that way, a scan that broke read exactly like a tailnet with no
            other Studio on it. */}
        {!offTailnet && !heldBy && (scanError || (machines.length > 0 && scan?.unavailableReason)) ? (
          <p role="status" className="flex flex-wrap items-center gap-2 text-body text-[color:var(--text-muted)]">
            {scanError ? `${words.couldNotLook} ${scanError.text}` : scan?.unavailableReason}
            <LinkButton onClick={() => void lookForMachines()} disabled={scanning}>
              {scanning ? appCopy.actions.checking : appCopy.actions.tryAgain}
            </LinkButton>
          </p>
        ) : null}

        {others.length > 0 ? <MachineList ariaLabel={words.machines}>{others.map(machineRow)}</MachineList> : null}
        {machines.length > 0 ? null : (
          <p className="text-body leading-5 text-[color:var(--text-muted)]">
            {scan?.unavailableReason ?? appCopy.settings.remoteTailnetSettingsTab.noMachinesYet}
          </p>
        )}
      </section>

      <ConnectMcpClient
        tailnet={<TailnetMcpRows status={status} busy={action.busy('https')} onSetHttps={setHttps} />}
        address={httpClients.address}
        last={status?.running ? <ResetRegistrationsRow onReset={resetRegistrations} /> : null}
      />

      {unplacedRequests.length > 0 ? (
        <section>
          {/* Named for what the card under it is FOR. "Asking" described the
              state and hid the payload: each row carries the six digits the
              other machine is waiting to be told, and someone who has walked
              to that machine needs to find them by the heading alone. */}
          <SettingsSectionTitle className="mb-1.5" count={unplacedRequests.length}>
            {appCopy.settings.remoteTailnetSettingsTab.codesToTypeOnOther}
          </SettingsSectionTitle>
          <SettingCard>
            {unplacedRequests.map((request) => (
              <OutboundPairRequestCard key={request.requestId} request={request} now={now} variant="flush" />
            ))}
          </SettingCard>
        </section>
      ) : null}

      <PairDeviceModal
        open={pairTarget !== null}
        target={pairTarget ?? { kind: 'code' }}
        peers={pairablePeers}
        onClose={() => setPairTarget(null)}
        onCreate={createPairing}
        busy={action.busy('pair')}
      />
    </div>
  )
}

/** Tailscale is what carries the connection, and there is none here yet: what it is, and the way to get it. */
function TailscaleRequirement({
  signedOut,
  checking,
  onCheck,
}: {
  signedOut: boolean
  checking: boolean
  onCheck: () => void
}) {
  const setup = appCopy.setup.machines
  return signedOut ? (
    <RequirementRow label={setup.signedOut} help={words.openTailscaleAndSignIn} onCheck={onCheck} checking={checking} />
  ) : (
    <RequirementRow
      label={words.tailscaleIsNotHere}
      help={words.whatTailscaleDoes}
      get={{ label: setup.getTailscale, onPress: () => void window.api.openExternal(TAILSCALE_DOWNLOAD) }}
      onCheck={onCheck}
      checking={checking}
    />
  )
}

/** The scan row this machine came from, for the endpoint a request would dial. */
function peerAddressOf(machine: TailnetMachine, scan: TailnetPeerScan): string {
  const peer = scan.peers.find((candidate) => candidate.hostName === machine.name || candidate.dnsName === machine.key)
  return peer?.address ?? machine.name
}

/**
 * One pairing code, as a square and as a link.
 *
 * Both forms carry the same string. The square is for the common case — point
 * the other machine's camera at it — and the link is for every case a camera
 * cannot cover: a headless box, a remote session, a screen reader. The pills
 * are the point of the card: what this code will grant, in the same identifiers
 * the machine row's popover will show once it is redeemed.
 *
 * The footnote is not decoration. There are TWO pairing directions and they
 * produce different secrets: this card's offer is a LINK that the other machine
 * consumes, while a request that machine made produces six DIGITS shown on the
 * machine that asked (OutboundPairRequestCard). Someone being prompted for six
 * digits naturally comes here, finds a link, and concludes the app is broken —
 * which is exactly the report that prompted this line. Saying where the digits
 * actually are costs one sentence and ends the hunt.
 */
function PairingCodeCard({
  offer,
  pairing,
  now,
}: {
  offer: TailnetPairingOfferView | null
  pairing: TailnetPairingState | null
  now: number
}) {
  const url = offer?.pairingUrl ?? null
  const matrix = useMemo(() => (url ? encodeQrCode(url) : null), [url])
  const scopes = offer?.scopes ?? pairing?.scopes ?? []
  const expiresAt = offer?.expiresAt ?? pairing?.expiresAt ?? null

  return (
    <div className="flex flex-wrap items-start gap-6 rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface-raised)] p-4">
      {matrix ? <QrSquare matrix={matrix} label={appCopy.settings.remoteTailnetSettingsTab.pairingCode} /> : null}
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        {offer ? (
          url ? (
            // No underline: one drawn under a mono URL collides with its
            // glyphs (design-system/components/link-button → Variants).
            <LinkButton
              underline="never"
              onClick={() => void copyToClipboardWithToast(url)}
              className="break-all font-mono"
              aria-label={appCopy.settings.remoteTailnetSettingsTab.copyThePairingLink}
            >
              {url}
            </LinkButton>
          ) : (
            <p className="text-body leading-5 text-[color:var(--text-muted)]">
              {appCopy.settings.remoteTailnetSettingsTab.theListenerIsNotRunning}
            </p>
          )
        ) : (
          // The token is returned once and never re-readable, so a panel
          // reopened over a live code knows one exists without knowing what it
          // says. Saying exactly that is the only honest option.
          <p className="text-body leading-5 text-[color:var(--text-muted)]">
            {pairing ? outstandingPairingNote(pairing, now) : null}
          </p>
        )}
        {expiresAt ? (
          <div className="text-meta text-[color:var(--text-muted)]">{pairingExpiry(expiresAt, now)}</div>
        ) : null}
        <p className="text-micro leading-4 text-[color:var(--text-subtle)]">
          {appCopy.settings.remoteTailnetSettingsTab.askedForASixDigit}
        </p>
        {scopes.length > 0 ? (
          <ScopePillSet ariaLabel={appCopy.settings.remoteTailnetSettingsTab.scopesInThisCode}>
            {scopes.map((scope) => (
              <ScopePill key={scope} scope={scope} />
            ))}
          </ScopePillSet>
        ) : null}
        {url ? (
          <div>
            <OutlineButton size="sm" onClick={() => void copyToClipboardWithToast(url)}>
              {appCopy.settings.remoteTailnetSettingsTab.copyLink}
            </OutlineButton>
          </div>
        ) : null}
      </div>
    </div>
  )
}

/**
 * The symbol, drawn as one SVG path.
 *
 * The colours are literal black on white rather than theme tokens, and stay
 * that way in dark mode. A QR code is a machine-readable target before it is a
 * graphic: contrast and polarity are what make it scan, and a themed square on
 * a dark surface is a square a camera may refuse. The quiet zone is part of the
 * format, not padding we chose.
 */
export function QrSquare({ matrix, label }: { matrix: { size: number; modules: boolean[][] }; label: string }) {
  const QUIET_ZONE = 4
  const extent = matrix.size + QUIET_ZONE * 2
  const path = useMemo(() => {
    const segments: string[] = []
    for (let y = 0; y < matrix.size; y++) {
      for (let x = 0; x < matrix.size; x++) {
        if (matrix.modules[y][x]) segments.push(`M${x + QUIET_ZONE} ${y + QUIET_ZONE}h1v1h-1z`)
      }
    }
    return segments.join('')
  }, [matrix])

  return (
    <svg
      viewBox={`0 0 ${extent} ${extent}`}
      role="img"
      aria-label={label}
      className="h-32 w-32 shrink-0 rounded-sm"
      shapeRendering="crispEdges"
    >
      {/* design-tokens-allow: QR polarity is functional — a camera reads dark-on-light, so this square must not follow the theme */}
      <rect width={extent} height={extent} fill="#ffffff" />
      {/* design-tokens-allow: see above — themed modules on a dark surface are a square a scanner may refuse */}
      <path d={path} fill="#000000" />
    </svg>
  )
}
