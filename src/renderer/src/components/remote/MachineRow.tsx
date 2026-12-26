import React from 'react'

import type { TailnetScope } from '../../../../shared/tailnet'
import type { TailnetMachine } from '../../../../shared/tailnet-machines'
import { relativeSeen } from '../../../../shared/tailnet-machines'
import { GhostButton, LinkButton, MicroChip, OutlineButton, Popover, SettingCard, deviceGlyphFor } from '../ui'
import { accessInWords, conversationGapNote, grantWidens, missingScopes, scopeTitle } from './scopePickerModel'
import { platformLabel } from './machineRowModel'
import { pairRoute } from './pairRouteModel'
import { MachineNameField } from './MachineNameField'
import type { MachineRef } from '../../../../shared/machine-identity'
import { useChosenMachineName } from '../../hooks/useMachineIdentity'
import { copy as appCopy } from '../../../../shared/copy'

// One machine in Settings → Remote, whichever
// directions it is known from.
//
// The row says four things and no more: which machine, what kind, what it may
// do here, and whether it is awake. Everything the old three lists carried —
// the tailnet address, the port, where the pairing came from, whether whois
// resolved — is gone, because none of it was ever a fact anyone acted on. What
// IS acted on is the scope set, and that used to be a bare count with no way to
// see or change it; it is now the one link on the row.
//
// Dimming is the vocabulary for "asleep". The word "offline" never appears: a
// machine that is off is not in an error state, and a red dot beside four of
// five rows on a personal tailnet trains a person to ignore dots. The one
// place "Asleep" is written out is beside a disabled Pair, where it is the
// reason the button cannot be pressed (`pairRouteModel`).

/** The owner's own machine: given and taken back by name, never by the one-click Grant. */
const OPERATE: TailnetScope = 'machine:operate'

/**
 * The machine a row's name is kept under, or null for a row that cannot be
 * renamed. A name needs a key that stays the same, and that every other
 * surface builds too: a desktop this one is paired with has one, its tailnet
 * host name, which is the row's key. A phone and a desktop that only paired in
 * are keyed by whichever record last named them, so they keep their own names,
 * and so does a machine that is not paired. This device has a key of its own,
 * and the name given to it here is the one the owner's other devices show.
 */
export function machineRowNameRef(machine: TailnetMachine): MachineRef | null {
  if (machine.isSelf) return { kind: 'local' }
  if (machine.outbound === null) return null
  // A connection that names no machine is keyed by its own id, which no other surface knows.
  if (machine.key.startsWith('connection:')) return null
  return { kind: 'paired', name: machine.key }
}

/** The machines list surface: one bordered card, rows divided by hairlines. */
export function MachineList({ ariaLabel, children }: { ariaLabel?: string; children: React.ReactNode }) {
  return (
    <SettingCard as="ul" ariaLabel={ariaLabel}>
      {children}
    </SettingCard>
  )
}

export function MachineRow({
  machine,
  now,
  onPair,
  onRevoke,
  onGrant,
  onOperate,
  busy = false,
  waiting = null,
  accessRead = true,
  clients = 0,
}: {
  machine: TailnetMachine
  now: number
  /** Opens the pairing modal: asking this machine's Studio, or a link for a phone. */
  onPair: (machine: TailnetMachine) => void
  onRevoke: (machine: TailnetMachine) => void
  /** Widen the inbound grant to every family, keeping whatever else it holds. */
  onGrant: (machine: TailnetMachine) => void
  /** Give the machine `machine:operate` by name, or take it back. */
  onOperate: (machine: TailnetMachine, next: boolean) => void
  busy?: boolean
  /**
   * The request this machine made to it, while it waits: drawn under the
   * name, where the Pair that asked stood, so the code to type over there is
   * beside the machine it is for rather than at the foot of the page.
   */
  waiting?: React.ReactNode
  /** Whether it is known who is let in here. Until then the row does not say that this machine is not. */
  accessRead?: boolean
  /** The MCP clients that signed in here from it: rows of their own, with access of their own. */
  clients?: number
}) {
  const [scopesOpen, setScopesOpen] = React.useState(false)
  const Glyph = deviceGlyphFor({ os: machine.os, hostName: machine.name })
  const paired = machine.inbound !== null || machine.outbound !== null
  const route = pairRoute(machine)
  // "Asleep" for the dimming rule is about a REMOTE machine: this one is never
  // dimmed, whatever Tailscale thinks of its own node.
  const dim = !machine.isSelf && !machine.live && !machine.online
  const seen = relativeSeen(machine.lastSeenAt, now)
  const nameRef = React.useMemo(() => machineRowNameRef(machine), [machine])
  const chosenName = useChosenMachineName(nameRef)

  const supporting: React.ReactNode[] = []
  // A machine that goes by a chosen name still says which machine it is.
  if (chosenName) {
    supporting.push(
      <span key="host-name" data-machine-host-name="true">
        {machine.name}
      </span>,
    )
  }
  const platform = platformLabel(machine.os)
  if (platform) supporting.push(<span key="platform">{platform}</span>)
  if (paired) {
    supporting.push(
      <ScopesPopover
        key="scopes"
        machine={machine}
        shownName={chosenName ?? machine.name}
        open={scopesOpen}
        onOpenChange={setScopesOpen}
        onGrant={() => onGrant(machine)}
        onOperate={(next) => onOperate(machine, next)}
        busy={busy}
      />,
    )
  }
  // A device that another of the owner's machines let in, rather than a person here.
  if (machine.inbound?.introducedBy) {
    supporting.push(
      <span key="introduced-by">{appCopy.remote.machineRow.introducedBy(machine.inbound.introducedBy)}</span>,
    )
  }
  if (route.route === 'unavailable') {
    // Why Pair is disabled, beside it. Without this the only difference
    // between "asleep" and "Remote is off over there" was nothing at all.
    supporting.push(<span key="pair-reason">{route.reason}</span>)
  }
  if (machine.live) {
    supporting.push(
      <span key="live" className="font-medium text-[color:var(--tone-good)]">
        {appCopy.remote.machineRow.live}
      </span>,
    )
  } else if (!machine.isSelf && seen.short && !(route.route === 'unavailable' && machine.online)) {
    // Not beside why it can't be paired while it is on: "Turn on Remote access
    // on that machine · now" reads as an order.
    // The token is tiny on purpose — it must not compete with the name — and
    // the whole phrase rides the `title`, which is also what a screen reader
    // gets: "3d" is not a thing anyone can read out loud.
    supporting.push(
      <span key="seen" className="font-mono tabular-nums" title={seen.long}>
        {seen.short}
      </span>,
    )
  }

  return (
    <li className="flex items-center gap-3 px-4 py-3" data-machine={machine.key}>
      <span
        aria-hidden="true"
        className={[
          'flex shrink-0 self-start pt-0.5',
          dim ? 'text-[color:var(--text-disabled)]' : 'text-[color:var(--text-strong)]',
        ].join(' ')}
      >
        <Glyph className="size-icon-md" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div
          className={[
            'flex min-w-0 items-center gap-2 text-body',
            dim ? 'text-[color:var(--text-muted)]' : 'font-medium text-[color:var(--text-strong)]',
          ].join(' ')}
        >
          {nameRef ? (
            // The name is its own field: clicking it edits it, with no Rename button.
            <MachineNameField machine={nameRef} ownName={machine.name} resting="own" />
          ) : (
            <span className="truncate">{machine.name}</span>
          )}
          {machine.isSelf ? <MicroChip>{appCopy.remote.machineRow.thisDevice}</MicroChip> : null}
        </div>
        {paired ? (
          <span className={`text-meta ${dim ? 'text-[color:var(--text-muted)]' : 'text-[color:var(--text-default)]'}`}>
            {machine.inbound
              ? accessInWords(machine.inbound.scopes)
              : !accessRead
                ? appCopy.remote.machineRow.youReachIt
                : clients > 0
                  ? appCopy.remote.machineRow.onlyItsClientsReachHere(clients)
                  : appCopy.remote.machineRow.onlyYouReachIt}
          </span>
        ) : null}
        {supporting.length > 0 ? (
          <div
            className={[
              'flex flex-wrap items-baseline gap-x-1.5 text-meta',
              dim ? 'text-[color:var(--text-subtle)]' : 'text-[color:var(--text-muted)]',
            ].join(' ')}
          >
            {supporting.map((node, index) => (
              <React.Fragment key={index}>
                {index > 0 ? (
                  <span aria-hidden="true" className="text-[color:var(--text-subtle)]">
                    ·
                  </span>
                ) : null}
                {node}
              </React.Fragment>
            ))}
          </div>
        ) : null}
        {waiting}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {machine.isSelf || (waiting && !machine.inbound) ? null : paired ? (
          <GhostButton
            size="xs"
            tone="danger"
            busy={busy}
            // Which of its two halves there are to end is not known yet.
            disabled={busy || !accessRead}
            onClick={() => onRevoke(machine)}
            aria-label={
              machine.inbound
                ? appCopy.actions.removeAccessOf(machine.name)
                : appCopy.remote.machineRow.unpairOf(machine.name)
            }
          >
            {machine.inbound ? appCopy.actions.revoke : appCopy.remote.machineRow.unpair}
          </GhostButton>
        ) : (
          // Dead rather than absent for a machine that is asleep or runs no
          // Studio: the row is still the answer to "can I pair with that?", and
          // a button that vanished would read as the scan having missed it. The
          // supporting line says which of the two it is.
          <OutlineButton size="xs" disabled={busy || route.route === 'unavailable'} onClick={() => onPair(machine)}>
            {appCopy.remote.machineRow.pair}
          </OutlineButton>
        )}
      </div>
    </li>
  )
}

/**
 * "6 scopes", and what those six are.
 *
 * The set shown is the INBOUND grant — what that machine may do HERE — because
 * that is the half this keyboard controls, and therefore the only half a Grant
 * can widen. An outbound credential with a different set gets its own read-only
 * group rather than being averaged into one count, since "what it may do here"
 * and "what I may do there" are two questions with two answers.
 */
function ScopesPopover({
  machine,
  shownName,
  open,
  onOpenChange,
  onGrant,
  onOperate,
  busy,
}: {
  machine: TailnetMachine
  /** What the machine is called on its row: the name the person gave it, else its own. */
  shownName: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onGrant: () => void
  onOperate: (next: boolean) => void
  busy: boolean
}) {
  const granted = machine.inbound?.scopes ?? []
  const missing = missingScopes(granted)
  // Grant widens to every family; `machine:operate` alone missing is not something it gives.
  const grantable = grantWidens(granted)
  const note = conversationGapNote(granted)
  const outbound = machine.outbound?.scopes ?? null
  const differs = outbound !== null && !sameScopes(outbound, granted)
  const shown = machine.inbound ? granted : (outbound ?? [])

  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      ariaLabel={appCopy.remote.machineRow.scopesGrantedTo(shownName)}
      popupRole="dialog"
      placement="bottom-start"
      className="align-baseline"
      renderTrigger={({ ref, togglePopover, triggerProps }) => (
        <LinkButton ref={ref} {...triggerProps} ink="quiet" onClick={togglePopover}>
          {appCopy.remote.machineRow.scopes(shown.length)}
        </LinkButton>
      )}
    >
      {/* design-system/components/popover → the `scope body` parts. The kit
          spells design-system parts as utilities rather than as `ds-` classes,
          the way every other primitive in ui/ does. */}
      <div className="flex min-w-[236px] max-w-[300px] flex-col gap-2 px-3 py-2">
        {machine.inbound ? (
          <>
            <div className="text-meta font-semibold text-[color:var(--text-strong)]">
              {appCopy.remote.machineRow.grantedScopes}
            </div>
            <ScopeLines
              scopes={granted}
              operate={
                <LinkButton
                  onClick={() => onOperate(false)}
                  disabled={busy}
                  aria-label={appCopy.remote.machineRow.takeBackScope(scopeTitle(OPERATE))}
                >
                  {appCopy.remote.machineRow.takeBack}
                </LinkButton>
              }
            />
            {missing.length > 0 ? (
              <>
                <div className="h-px bg-[color:var(--border-subtle)]" />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-meta font-semibold text-[color:var(--text-muted)]">
                    {appCopy.remote.machineRow.notGranted}
                  </span>
                  {grantable ? (
                    <LinkButton onClick={onGrant} disabled={busy}>
                      {appCopy.remote.machineRow.grant}
                    </LinkButton>
                  ) : null}
                </div>
                <ScopeLines
                  scopes={missing}
                  missing
                  operate={
                    <LinkButton
                      onClick={() => onOperate(true)}
                      disabled={busy}
                      aria-label={appCopy.remote.machineRow.grantScope(scopeTitle(OPERATE))}
                    >
                      {appCopy.remote.machineRow.grant}
                    </LinkButton>
                  }
                />
              </>
            ) : null}
            {note ? <div className="text-micro text-[color:var(--text-muted)]">{note}</div> : null}
          </>
        ) : null}
        {differs || !machine.inbound ? (
          <>
            {machine.inbound ? <div className="h-px bg-[color:var(--border-subtle)]" /> : null}
            <div className="text-meta font-semibold text-[color:var(--text-strong)]">
              {appCopy.remote.machineRow.whatYouCanDoThere}
            </div>
            <ScopeLines scopes={outbound ?? []} />
          </>
        ) : null}
      </div>
    </Popover>
  )
}

/**
 * The scopes in words, one to a line. `operate` is drawn on the `machine:operate` line:
 * the one scope that no one-click Grant gives, so it is given and taken back
 * by name, on its own line.
 */
function ScopeLines({
  scopes,
  missing = false,
  operate,
}: {
  scopes: readonly TailnetScope[]
  missing?: boolean
  operate?: React.ReactNode
}) {
  return (
    <ul
      className={[
        'm-0 flex list-none flex-col gap-0.5 p-0 text-meta',
        missing ? 'text-[color:var(--text-subtle)]' : 'text-[color:var(--text-default)]',
      ].join(' ')}
    >
      {scopes.map((scope) =>
        scope === OPERATE && operate ? (
          <li key={scope} className="flex items-baseline justify-between gap-2">
            <span>{scopeTitle(scope)}</span>
            {operate}
          </li>
        ) : (
          <li key={scope}>{scopeTitle(scope)}</li>
        ),
      )}
    </ul>
  )
}

function sameScopes(left: readonly TailnetScope[], right: readonly TailnetScope[]): boolean {
  if (left.length !== right.length) return false
  const held = new Set(right)
  return left.every((scope) => held.has(scope))
}
