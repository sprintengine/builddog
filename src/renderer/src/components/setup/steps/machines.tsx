import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { copy } from '../../../../../shared/copy'
import { plainReason } from '../../../utils/reportFailure'
import type { MachineRef } from '../../../../../shared/machine-identity'
import type { SshEnvironmentSummary } from '../../../../../shared/ssh-environments'
import type { MeshPairRequestView } from '../../../../../shared/tailnet-mesh'
import type { TailnetRemoteStatus, TailnetScope } from '../../../../../shared/tailnet'
import { mergeMachines, relativeSeen } from '../../../../../shared/tailnet-machines'
import type { TailnetPeerScan } from '../../../../../shared/tailnet-peers'
import { sshMachineRef, useMachineNamer } from '../../../hooks/useMachineIdentity'
import { policyAllows } from '../../../../../shared/policy/policy-limits'
import { useManagedPolicy } from '../../../studio/managedPolicy'
import { ManagedByLine } from '../../settings/ManagedByLine'
import { windowPolicyAllows } from '../../../studio/policyFeatures'
import { tailnetApi } from '../../../studio/tailnet'
import { isImeKey } from '../../../utils/imeKey'
import { machineRowNameRef } from '../../remote/MachineRow'
import { MachineNameField } from '../../remote/MachineNameField'
import { OutboundPairRequestCard } from '../../remote/OutboundPairRequestCard'
import { PairDeviceModal, type PairDeviceTarget } from '../../remote/PairDeviceModal'
import { environmentStatus } from '../../../../../../packages/client-runtime/src/environments/environmentStatus'
import { useListedMachines } from '../../../hooks/useEnvironments'
import { placeSentence, withAddedBy } from '../../../../../shared/place-states'
import { useOpenLearnedPlace, usePlaceViews } from '../../settings/LearnedPlaces'
import { useSshMachines } from '../../settings/SshMachinesSection'
import { Input } from '../../ui/Input'
import { useTailnetPresence } from '../../workspace/topbar/useTailnetPresence'
import {
  SetupCard,
  SetupGlyphTile,
  SetupMachineGlyph,
  SetupNote,
  SetupOk,
  SetupProblem,
  SetupProgressBar,
  SetupRow,
  SetupSmallButton,
} from '../parts'
import { openLink, type SetupStep } from '../setupStep'
import {
  pairedUp,
  pairOutcome,
  peerOf,
  sshConnected,
  sshRows,
  sshTrouble,
  sshWorking,
  tailnetRows,
  TAILSCALE_DOWNLOAD,
  TAILSCALE_WATCH_MS,
  tailscaleStage,
  type SshRow,
  type TailnetRow,
  type TailscaleStage,
  waitingRequest,
} from './machinesModel'

// The other-computers sub-step of the pack (owner's design, 2026-12-09).
//
// One card is Tailscale, a row that changes as the person goes: not on this
// computer (with a link to its download page, and a look every few seconds
// until it is there), installed with the app's remote access off (Turn on is
// the switch in Settings › Remote), looking, and then the machines on the
// tailnet. A machine that answers as BuildDog has Pair, which asks it through
// the same dialog and mesh service as Settings › Remote. One that does not has
// Install, which adds it as an SSH machine under its tailnet name and
// connects, and the SSH machine's connect installs BuildDog's server there.
//
// SSH machines are the desktop app's (`window.api.containersEnabled`). Where
// there are none, as in a browser tab, Install, the hosts from the SSH config
// and the field that adds one by hand are left out.
//
// Every action applies when it is pressed, so Done has nothing left to apply.

const words = copy.setup.machines

/** The key that the field which adds a machine by hand keeps its progress and its error under. */
const BY_HAND = 'by-hand'

const MACHINE_GLYPH = (
  <SetupGlyphTile>
    <SetupMachineGlyph />
  </SetupGlyphTile>
)

/** A description that may run past one line, for the sentences that say what went wrong. */
function Wrapped({ children }: { children: React.ReactNode }) {
  return <span className="block whitespace-normal">{children}</span>
}

function MachinesBody() {
  const sshApi = window.api?.containersEnabled === true ? window.api : null
  const sshOn = sshApi !== null && windowPolicyAllows('sshMachines')
  const managed = useManagedPolicy()
  const heldBy = managed && !policyAllows(managed.policy, 'remoteControl') ? managed : null

  const [status, setStatus] = useState<TailnetRemoteStatus | null>(null)
  const [scan, setScan] = useState<TailnetPeerScan | null>(null)
  const [turningOn, setTurningOn] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [pairTarget, setPairTarget] = useState<PairDeviceTarget | null>(null)
  // The rows that have an action under way, and the words of one that failed.
  const [busyRows, setBusyRows] = useState<ReadonlySet<string>>(() => new Set())
  const [rowErrors, setRowErrors] = useState<Readonly<Record<string, string>>>({})
  // The request that each row's Pair made, by the row's key, until it ends.
  const [asked, setAsked] = useState<Readonly<Record<string, MeshPairRequestView>>>({})
  const [now, setNow] = useState(() => Date.now())
  const presence = useTailnetPresence()
  const { machines: sshMachines } = useSshMachines(sshApi)
  const [suggestions, setSuggestions] = useState<string[]>([])

  const look = useCallback(async () => {
    const [nextStatus, nextScan] = await Promise.all([tailnetApi.tailnetGetStatus(), tailnetApi.tailnetListPeers()])
    setStatus(nextStatus)
    setScan(nextScan)
    setNow(Date.now())
  }, [])

  const lookAgain = useCallback(async () => {
    setProblem(null)
    await look().catch((error: unknown) => setProblem(plainReason(words.couldNotLook, error)))
  }, [look])

  useEffect(() => {
    void lookAgain()
    return tailnetApi.onTailnetEvent((payload) => setStatus(payload.status))
  }, [lookAgain])

  useEffect(() => {
    if (!sshApi) return
    void Promise.resolve(sshApi.sshEnvironmentSuggestions())
      .then((names) => setSuggestions(Array.isArray(names) ? names : []))
      .catch(() => undefined)
  }, [sshApi])

  const stage = tailscaleStage(status, scan)

  // Until Tailscale is there and signed in, look again every few seconds, so
  // that the step carries on by itself once it has been installed.
  const watching = !heldBy && (stage.stage === 'missing' || stage.stage === 'signed-out')
  useEffect(() => {
    if (!watching) return
    const timer = setInterval(() => void look().catch(() => undefined), TAILSCALE_WATCH_MS)
    return () => clearInterval(timer)
  }, [watching, look])

  // A pairing code counts down while it waits to be typed over there.
  const asking = presence.meshRequests.length > 0 || Object.keys(asked).length > 0
  useEffect(() => {
    if (!asking) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [asking])

  const turnOn = async () => {
    setTurningOn(true)
    setProblem(null)
    try {
      setStatus(await tailnetApi.tailnetSetEnabled(true))
      // A fresh look, so that the list says what the tailnet answers now.
      setScan(null)
      setScan(await tailnetApi.tailnetListPeers())
      setNow(Date.now())
    } catch (error) {
      setProblem(plainReason(words.didNotStart, error))
    } finally {
      setTurningOn(false)
    }
  }

  const machines = useMemo(
    () =>
      mergeMachines({
        devices: (status?.devices ?? []).filter((device) => device.origin.kind !== 'oauth'),
        connections: presence.mesh,
        peers: scan?.peers ?? [],
        now,
      }),
    [status?.devices, presence.mesh, scan, now],
  )
  const tailnet = useMemo(
    () => tailnetRows({ machines, scan, sshMachines, sshOn }),
    [machines, scan, sshMachines, sshOn],
  )
  const ssh = useMemo(
    () => (sshOn ? sshRows({ suggestions, sshMachines, tailnet, peers: scan?.peers ?? [] }) : []),
    [sshOn, suggestions, sshMachines, tailnet, scan],
  )
  // Whether a row has Install or Pair, which is what the note is about.
  const offers =
    ssh.some((row) => !sshConnected(row.ssh)) ||
    (stage.stage === 'ready' &&
      tailnet.some((row) => row.route === 'pair' || (row.route === 'install' && !sshConnected(row.ssh))))
  const pairable = useMemo(
    () =>
      tailnet.flatMap((row) =>
        row.route === 'pair' && row.endpoint
          ? [{ kind: 'peer' as const, endpoint: row.endpoint, machineName: row.machine.name }]
          : [],
      ),
    [tailnet],
  )

  const markBusy = (key: string, busy: boolean) =>
    setBusyRows((rows) => {
      const next = new Set(rows)
      if (busy) next.add(key)
      else next.delete(key)
      return next
    })
  const setRowError = (key: string, message: string | null) =>
    setRowErrors((errors) => {
      const next = { ...errors }
      if (message) next[key] = message
      else delete next[key]
      return next
    })

  // How a request from a row ended. Approved shows as the row turning to
  // Connected, and the rest is said in words on the row.
  const askedRef = useRef(asked)
  askedRef.current = asked
  useEffect(
    () =>
      tailnetApi.onMeshEvent((event) => {
        if (event.kind !== 'pair-request' || event.phase === 'waiting') return
        const current = askedRef.current
        const key = Object.keys(current).find((each) => current[each]?.requestId === event.request.requestId)
        if (key === undefined) return
        setRowError(key, pairOutcome(event.phase, event.request.machineName, event.detail))
        setAsked(({ [key]: _ended, ...rest }) => rest)
      }),
    // The two setters that it calls do not change between renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  const pair = (scopes: TailnetScope[], target: PairDeviceTarget) => {
    setPairTarget(null)
    // The dialog opens on the row's machine and offers no other, so it never
    // asks for a link here. A link is made in Settings › Remote.
    if (target.kind !== 'peer') return
    const key = tailnet.find((row) => row.endpoint === target.endpoint)?.machine.key ?? target.endpoint
    markBusy(key, true)
    setRowError(key, null)
    // Both ways, as Settings › Remote asks: the set chosen is what is asked
    // for over there and what is granted back here.
    void tailnetApi
      .meshRequestPairing(target.endpoint, { scopes, reverseScopes: scopes })
      .then((result) => {
        if (result.ok) setAsked((current) => ({ ...current, [key]: result.request }))
        else setRowError(key, plainReason(words.didNotWork, result.message))
      })
      .catch((error: unknown) => setRowError(key, plainReason(words.didNotWork, error)))
      .finally(() => markBusy(key, false))
  }

  // Install: add the machine as an SSH machine, unless it is one already, and
  // connect, which installs BuildDog's server there and starts it. ssh's own
  // questions (a new host key, a password) open as dialogs while it does.
  const install = async (
    key: string,
    destination: string,
    label: string,
    saved: SshEnvironmentSummary | null,
  ): Promise<boolean> => {
    if (!sshApi) return false
    markBusy(key, true)
    setRowError(key, null)
    try {
      let id = saved?.id ?? null
      if (!id) {
        const added = await sshApi.sshEnvironmentAdd({ destination, label })
        if (!added.ok || !added.id) {
          setRowError(key, added.ok ? words.didNotWork : plainReason(words.didNotWork, added.message))
          return false
        }
        id = added.id
      }
      // A machine added by hand has a row of its own from here on, which
      // shows how the connect goes, so the field is free for the next one.
      if (key === BY_HAND) {
        void sshApi.sshEnvironmentConnect(id).catch(() => undefined)
        return true
      }
      const connected = await sshApi.sshEnvironmentConnect(id)
      if (!connected.ok) setRowError(key, plainReason(words.didNotWork, connected.message))
      return true
    } catch (error) {
      setRowError(key, plainReason(words.didNotWork, error))
      return false
    } finally {
      markBusy(key, false)
    }
  }

  return (
    <>
      <SetupCard>
        {heldBy ? (
          // Turn on and Pair would only be refused, so the row says who switched them off.
          <SetupRow
            glyph={MACHINE_GLYPH}
            title={
              <ManagedByLine managed={heldBy}>
                {copy.server.policy.pairedMachinesOff(heldBy.organization)}
              </ManagedByLine>
            }
          />
        ) : (
          <TailscaleRows
            stage={stage}
            turningOn={turningOn}
            problem={problem}
            onTurnOn={() => void turnOn()}
            onLook={() => void lookAgain()}
          >
            {tailnet.map((row) => {
              const key = row.machine.key
              const address = peerOf(row.machine, scan)?.address ?? null
              const request = waitingRequest(presence.meshRequests, asked[key] ?? null, row.machine, address)
              const outbound = row.machine.outbound
              const reach = outbound ? presence.meshReachability.get(outbound.connectionId) : undefined
              return (
                <TailnetMachineRow
                  key={key}
                  row={row}
                  now={now}
                  up={pairedUp(row.machine, reach)}
                  upDetail={reach?.detail ?? null}
                  busy={busyRows.has(key)}
                  error={rowErrors[key] ?? null}
                  waiting={request ? <OutboundPairRequestCard request={request} now={now} variant="row" /> : null}
                  onPair={() => setPairTarget(pairable.find((each) => each.endpoint === row.endpoint) ?? null)}
                  onInstall={() =>
                    void install(key, row.destination ?? row.ssh?.destination ?? '', row.machine.name, row.ssh)
                  }
                />
              )
            })}
          </TailscaleRows>
        )}
      </SetupCard>

      {ssh.length > 0 ? (
        <SetupCard>
          {ssh.map((row) => (
            <SshMachineRow
              key={row.key}
              row={row}
              busy={busyRows.has(row.key)}
              error={rowErrors[row.key] ?? null}
              onInstall={() => void install(row.key, row.destination, row.name, row.ssh)}
            />
          ))}
        </SetupCard>
      ) : null}

      {sshOn ? (
        <AddByHand
          busy={busyRows.has(BY_HAND)}
          error={rowErrors[BY_HAND] ?? null}
          onAdd={(destination) => install(BY_HAND, destination, destination, null)}
        />
      ) : null}

      <SharedPlacesCard now={now} />

      {sshOn ? <SetupNote>{offers ? words.note : words.addNote}</SetupNote> : null}

      {/* The dialog is drawn on <body>, but its keys still bubble through
          setup in React's tree, where Enter and Escape would move setup on
          or back. They stop here, and Escape closes the dialog. */}
      <div
        hidden
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Escape' && !event.defaultPrevented) setPairTarget(null)
        }}
      >
        <PairDeviceModal
          open={pairTarget !== null}
          target={pairTarget ?? { kind: 'code' }}
          peers={pairable}
          onClose={() => setPairTarget(null)}
          onCreate={pair}
          chooseMachine={false}
        />
      </div>
    </>
  )
}

/**
 * The places that the owner's other machines share, which arrive one by one
 * after a pairing: an SSH machine, a container, a WSL distribution, and a
 * machine on the tailnet while it is being introduced. A tailnet machine or an
 * SSH machine that this computer has already is a row of its own card above. Clicking an
 * SSH machine opens it with this computer's own SSH (LearnedPlaces.tsx).
 */
function SharedPlacesCard({ now }: { now: number }) {
  const environments = useListedMachines()
  const nameMachine = useMachineNamer()
  const { views, addedByOf } = usePlaceViews(environments)
  const opener = useOpenLearnedPlace()
  const learned = views.filter(
    (view) =>
      (view.addedBy !== null || !view.addedByKnown) &&
      // A tailnet or SSH machine that this computer has already is a row of its own card above.
      !(view.here.kind === 'known' && (view.place.kind === 'tailnet' || view.place.kind === 'ssh')),
  )
  return (
    <>
      {learned.length > 0 ? (
        <SetupCard>
          {learned.map((view) => {
            const entry = environments.find((each) => each.environmentId === view.place.id) ?? null
            const status = entry ? environmentStatus(entry, now) : null
            const busy = opener.opening.has(view.place.id)
            const sentence = busy
              ? copy.places.learnedPlaces.opening
              : status
                ? // Connected is said at the row's end, so the line under the name says who added it.
                  status.kind === 'ready'
                  ? (addedByOf(view.place.id) ?? status.words)
                  : withAddedBy(status.words, addedByOf(view.place.id))
                : placeSentence(view)
            return (
              <SetupRow
                key={view.place.id}
                glyph={MACHINE_GLYPH}
                title={entry ? nameMachine(entry.machine, entry.displayName) : view.place.name}
                description={<Wrapped>{sentence}</Wrapped>}
                trailing={
                  busy ? (
                    <SetupProgressBar value={null} label={sentence} />
                  ) : status?.kind === 'ready' ? (
                    <SetupOk>{words.connected}</SetupOk>
                  ) : null
                }
                {...(view.here.kind === 'needs-set-up' && !busy ? { onClick: () => opener.open(view.place) } : {})}
              />
            )
          })}
        </SetupCard>
      ) : null}
      {/* The set-up screen's keys stop here, as the pairing dialog's do below. */}
      <div
        hidden
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Escape' && !event.defaultPrevented) opener.close()
        }}
      >
        {opener.screen}
      </div>
    </>
  )
}

/** The Tailscale card: one row that says where Tailscale stands, and then the machines on the tailnet. */
function TailscaleRows({
  stage,
  turningOn,
  problem,
  onTurnOn,
  onLook,
  children,
}: {
  stage: TailscaleStage
  turningOn: boolean
  problem: string | null
  onTurnOn: () => void
  onLook: () => void
  /** The machines' rows, drawn once the tailnet has answered. */
  children: React.ReactNode[]
}) {
  switch (stage.stage) {
    case 'loading':
    case 'looking':
      // A look that failed ends here, so the row says so in place of looking for ever.
      if (problem)
        return (
          <SetupRow
            glyph={MACHINE_GLYPH}
            title={words.couldNotLook}
            description={problem}
            wrap
            trailing={<SetupSmallButton onClick={onLook}>{words.tryAgain}</SetupSmallButton>}
          />
        )
      return (
        <SetupRow
          glyph={MACHINE_GLYPH}
          title={words.looking}
          description={words.lookingSentence}
          trailing={<SetupProgressBar value={null} label={words.looking} />}
        />
      )
    case 'missing':
      return (
        <SetupRow
          glyph={MACHINE_GLYPH}
          title={words.missing}
          description={problem ? <Wrapped>{problem}</Wrapped> : words.whatItIs}
          trailing={
            <SetupSmallButton onClick={() => openLink(TAILSCALE_DOWNLOAD)}>{words.getTailscale}</SetupSmallButton>
          }
        />
      )
    case 'signed-out':
      return <SetupRow glyph={MACHINE_GLYPH} title={words.signedOut} description={<Wrapped>{words.signIn}</Wrapped>} />
    case 'off':
    case 'failed':
      return (
        <SetupRow
          glyph={MACHINE_GLYPH}
          title={stage.stage === 'off' ? words.installed : words.didNotStart}
          description={<Wrapped>{problem ?? (stage.stage === 'failed' ? stage.reason : words.turnOnSentence)}</Wrapped>}
          trailing={
            <SetupSmallButton busy={turningOn} onClick={onTurnOn}>
              {stage.stage === 'off' ? words.turnOn : words.tryAgain}
            </SetupSmallButton>
          }
        />
      )
    case 'ready':
      return children.length > 0 ? (
        <>{children}</>
      ) : (
        <SetupRow
          glyph={MACHINE_GLYPH}
          title={words.noneYet}
          description={<Wrapped>{words.noneYetSentence}</Wrapped>}
        />
      )
  }
}

/** The name, which can be changed in place once the machine is one that the app keeps a name for. */
function MachineName({ name, nameRef }: { name: string; nameRef: MachineRef | null }) {
  return nameRef ? <MachineNameField machine={nameRef} ownName={name} resting="own" /> : <>{name}</>
}

/** The end of a row for an SSH machine: its progress, Connected, or Install (Try again after a failure). */
function sshTrailing(ssh: SshEnvironmentSummary | null, busy: boolean, onInstall: () => void): React.ReactNode {
  if (sshConnected(ssh)) return <SetupOk>{words.connected}</SetupOk>
  if (busy || sshWorking(ssh)) return <SetupProgressBar value={null} label={ssh?.stateText ?? words.install} />
  return (
    <SetupSmallButton quiet onClick={onInstall}>
      {sshTrouble(ssh) ? words.tryAgain : words.install}
    </SetupSmallButton>
  )
}

/** What an SSH machine's row says under its name: what went wrong, else where it has got to. */
function sshDescription(
  ssh: SshEnvironmentSummary | null,
  error: string | null,
  resting: React.ReactNode,
): React.ReactNode {
  const trouble = error ?? sshTrouble(ssh)
  if (trouble) return <Wrapped>{trouble}</Wrapped>
  return ssh && ssh.state !== 'idle' ? ssh.stateText : resting
}

function TailnetMachineRow({
  row,
  now,
  up,
  upDetail,
  busy,
  error,
  waiting,
  onPair,
  onInstall,
}: {
  row: TailnetRow
  now: number
  /** A pairing from here answers now. Only then is the row Connected. */
  up: boolean
  /** Why a pairing from here does not answer, when main has said. */
  upDetail: string | null
  busy: boolean
  error: string | null
  /** The pairing code that waits to be typed on that machine. */
  waiting: React.ReactNode
  onPair: () => void
  onInstall: () => void
}) {
  const { machine, ssh } = row
  const seen = relativeSeen(machine.lastSeenAt, now).long || words.asleep
  const nameRef = ssh ? sshMachineRef(ssh) : row.route === 'paired' ? machineRowNameRef(machine) : null
  const title = <MachineName name={machine.name} nameRef={nameRef} />

  switch (row.route) {
    case 'paired':
      return (
        <SetupRow
          glyph={MACHINE_GLYPH}
          title={title}
          description={up ? words.running : upDetail ? <Wrapped>{upDetail}</Wrapped> : seen}
          trailing={up ? <SetupOk>{words.connected}</SetupOk> : null}
        />
      )
    case 'asleep':
      return <SetupRow glyph={MACHINE_GLYPH} title={title} description={seen} />
    case 'elsewhere':
      return <SetupRow glyph={MACHINE_GLYPH} title={title} description={words.notAnswering} />
    case 'pair':
      return (
        <SetupRow
          glyph={MACHINE_GLYPH}
          title={title}
          description={waiting ? <Wrapped>{waiting}</Wrapped> : error ? <Wrapped>{error}</Wrapped> : words.running}
          trailing={
            waiting ? null : busy ? (
              <SetupProgressBar value={null} label={words.asking(machine.name)} />
            ) : (
              <SetupSmallButton quiet onClick={onPair}>
                {words.pair}
              </SetupSmallButton>
            )
          }
        />
      )
    case 'install':
      return (
        <SetupRow
          glyph={MACHINE_GLYPH}
          title={title}
          description={sshDescription(ssh, error, machine.online ? words.canInstall : seen)}
          trailing={sshTrailing(ssh, busy, onInstall)}
        />
      )
  }
}

function SshMachineRow({
  row,
  busy,
  error,
  onInstall,
}: {
  row: SshRow
  busy: boolean
  error: string | null
  onInstall: () => void
}) {
  return (
    <SetupRow
      glyph={MACHINE_GLYPH}
      title={<MachineName name={row.name} nameRef={row.ssh ? sshMachineRef(row.ssh) : null} />}
      description={sshDescription(row.ssh, error, row.fromConfig ? words.fromConfig : row.ssh?.stateText)}
      trailing={sshTrailing(row.ssh, busy, onInstall)}
    />
  )
}

/** One field that adds a machine by hand, as `user@host`, and installs on it as Install does. */
function AddByHand({
  busy,
  error,
  onAdd,
}: {
  busy: boolean
  error: string | null
  onAdd: (destination: string) => Promise<boolean>
}) {
  const [text, setText] = useState('')
  const add = async () => {
    const destination = text.trim()
    if (!destination || busy) return
    if (await onAdd(destination)) setText('')
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Input
          value={text}
          disabled={busy}
          onChange={(event) => setText(event.target.value)}
          placeholder={words.byHand}
          aria-label={words.byHandLabel}
          spellCheck={false}
          autoComplete="off"
          onKeyDown={(event) => {
            if (isImeKey(event)) return
            if (event.key === 'Enter') {
              event.preventDefault()
              void add()
            }
          }}
        />
        <SetupSmallButton quiet busy={busy} disabled={busy || !text.trim()} onClick={() => void add()}>
          {words.add}
        </SetupSmallButton>
      </div>
      {error ? <SetupProblem>{error}</SetupProblem> : null}
    </div>
  )
}

export const step: SetupStep = { words: copy.setup.machines, Body: MachinesBody }
