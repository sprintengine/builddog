import React, { useCallback, useId, useMemo, useState } from 'react'

import type { EnvironmentId, SharedPlace } from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import type { EnvironmentEntry } from '../../../../shared/environments'
import type { MachineKind } from '../../../../shared/machine-identity'
import { policyAllows } from '../../../../shared/policy/policy-limits'
import { addedByWords, placeSentence, placeViews, type PlaceView } from '../../../../shared/place-states'
import { clientSupports } from '../../clientCapabilities'
import { useMachineNamer } from '../../hooks/useMachineIdentity'
import { useSharedPlaces } from '../../hooks/useSharedPlaces'
import { useManagedPolicy } from '../../studio/managedPolicy'
import { windowPolicyAllows } from '../../studio/policyFeatures'
import { writePlaceRecord } from '../../studio/sharedPlaces'
import { copyToClipboardWithToast } from '../../utils/copyToClipboardWithToast'
import { logFailure, plainError, type PlainError } from '../../utils/plainError'
import { confirmAction } from '../actions/confirmAction'
import { CopyGlyphButton, MachineKindGlyph, OverflowMenu, ProviderRow, ProviderStateId, WorkingMark } from '../ui'
import { Modal, ModalBody, ModalButton, ModalFooter, ModalHeader } from '../ui/Modal'
import { useTailnetPresence } from '../workspace/topbar/useTailnetPresence'

// The places that the owner's other machines share, on the surfaces that list
// this device's machines: the Machines tab and the machines step of the
// wizard. How each one stands here is worked out in `place-states.ts`.
//
// A place that this device lists already is drawn by the surface as one of its
// machines, with the machine that added it after its state. The rest are drawn
// here. Clicking an SSH machine opens it with this computer's own SSH, and
// when that fails one screen says why and what to set up. Nothing else is
// tried. A browser tab shows the same places, and says that it cannot open
// any but the machine that it is on.

const words = copy.places.learnedPlaces

/** The places on this device, and what the machine that added each is called. */
export function usePlaceViews(environments: readonly EnvironmentEntry[]): {
  views: PlaceView[]
  /** The words that follow a machine's state, for a place that another machine added; null otherwise. */
  addedByOf: (id: EnvironmentId | null) => string | null
} {
  const read = useSharedPlaces()
  const presence = useTailnetPresence()
  const nameMachine = useMachineNamer()
  const managed = useManagedPolicy()
  const views = useMemo(() => {
    if (!read) return []
    const byId = new Map(environments.flatMap((entry) => (entry.environmentId ? [[entry.environmentId, entry]] : [])))
    return placeViews({
      shared: read.shared,
      self: read.self,
      known: (id) => byId.has(id),
      pairings: presence.mesh,
      client: clientSupports('tailnet-admin') ? 'desktop' : 'browser',
      nameOf: (id) => {
        const entry = byId.get(id)
        return entry ? nameMachine(entry.machine, entry.displayName) : null
      },
      sshRefused:
        managed && !policyAllows(managed.policy, 'sshMachines')
          ? copy.main.environments.ssh.sshPolicy.offByPolicy(managed.organization)
          : null,
    })
  }, [read, environments, presence.mesh, nameMachine, managed])
  const addedByOf = useCallback(
    (id: EnvironmentId | null) => addedByWords(id ? views.find((each) => each.place.id === id) : undefined),
    [views],
  )
  return { views, addedByOf }
}

/**
 * Forget a place on every device of the owner: the window's server writes the
 * record and tells the other machines. It asks first, because the place goes
 * from all of them and has to be added again to come back.
 */
export function forgetPlace(place: SharedPlace): void {
  void confirmAction({
    title: words.forgetTitle(place.name),
    body: words.forgetBody,
    confirmLabel: words.forget,
    pendingLabel: words.forgetting,
    failed: words.couldNotForget(place.name),
    act: () => writePlaceRecord('forget', place.id),
  })
}

/** The glyph for a kind of place. */
export function placeGlyph(place: SharedPlace): MachineKind {
  switch (place.kind) {
    case 'tailnet':
      return 'desktop'
    case 'ssh':
      return 'server'
    case 'container':
      return 'container'
    case 'wsl':
      return 'wsl'
  }
}

type Screen = { place: Extract<SharedPlace, { kind: 'ssh' }>; reason: PlainError; canRetry: boolean }

/**
 * Opening a learned SSH machine: the places being opened now, the way to open
 * one, and the set-up screen that a failure shows.
 */
export function useOpenLearnedPlace(): {
  opening: ReadonlySet<EnvironmentId>
  open: (place: SharedPlace) => void
  /** Close the set-up screen, for a surface that handles Escape itself. */
  close: () => void
  screen: React.ReactNode
} {
  const [opening, setOpening] = useState<ReadonlySet<EnvironmentId>>(new Set())
  const [screen, setScreen] = useState<Screen | null>(null)
  const mark = (id: EnvironmentId, on: boolean) =>
    setOpening((current) => {
      const next = new Set(current)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  const open = useCallback((place: SharedPlace) => {
    if (place.kind !== 'ssh') return
    setScreen(null)
    // SSH machines are main's, so a browser tab has no way in, and the screen says so at once.
    if (window.api?.containersEnabled !== true) {
      setScreen({ place, reason: { text: words.onlyInTheDesktopApp }, canRetry: false })
      return
    }
    mark(place.id, true)
    const refuse = (error: unknown, canRetry: boolean) => {
      const reason = plainError(error)
      logFailure(words.couldNotOpen(place.name), reason)
      setScreen({ place, reason, canRetry })
    }
    void window.api
      .sshEnvironmentOpenLearned({ id: place.id, name: place.name, ssh: place.ssh })
      .then((opened) => {
        if (!opened.ok) refuse(opened.reason, windowPolicyAllows('sshMachines'))
      })
      .catch((error: unknown) => refuse(error, true))
      .finally(() => mark(place.id, false))
  }, [])
  return {
    opening,
    open,
    close: () => setScreen(null),
    screen: screen ? (
      <LearnedSshScreen
        screen={screen}
        onClose={() => setScreen(null)}
        onTryAgain={screen.canRetry ? () => open(screen.place) : null}
      />
    ) : null,
  }
}

/**
 * The command that opens a machine by hand. `ssh` takes a port as `-p`, and
 * reads `user@host:2222` as the name of a host.
 */
export function sshCommand(destination: string): string {
  const port = /^([^:]+):(\d+)$/u.exec(destination)
  // not-copy: the command that the person runs, made of their own destination
  return port ? `ssh -p ${port[2]} ${port[1]}` : `ssh ${destination}`
}

/** Why this computer could not open an SSH machine that another machine shares, and what to set up. */
function LearnedSshScreen({
  screen,
  onClose,
  onTryAgain,
}: {
  screen: Screen
  onClose: () => void
  onTryAgain: (() => void) | null
}): React.JSX.Element {
  const titleId = useId()
  const command = sshCommand(screen.place.ssh)
  return (
    <Modal open onClose={onClose} labelledBy={titleId} size="confirm">
      <ModalHeader title={words.couldNotOpen(screen.place.name)} titleId={titleId} onClose={onClose} />
      <ModalBody className="space-y-3">
        <p className="text-body leading-5 text-[color:var(--text-default)]">{screen.reason.text}</p>
        {onTryAgain ? (
          <p className="text-body leading-5 text-[color:var(--text-muted)]">
            {words.whatToSetUp(<ProviderStateId key="command">{command}</ProviderStateId>)}{' '}
            <CopyGlyphButton text={command} label={words.copyTheCommand} size="xs" className="align-middle" />
          </p>
        ) : null}
      </ModalBody>
      <ModalFooter>
        {screen.reason.detail ? (
          <ModalButton type="button" onClick={() => void copyToClipboardWithToast(screen.reason.detail ?? '')}>
            {words.copyDetails}
          </ModalButton>
        ) : null}
        <ModalButton type="button" onClick={onClose}>
          {words.close}
        </ModalButton>
        {onTryAgain ? (
          <ModalButton type="button" variant="primary" onClick={onTryAgain}>
            {words.tryAgain}
          </ModalButton>
        ) : null}
      </ModalFooter>
    </Modal>
  )
}

/**
 * The places that this device does not list yet, as rows of the Machines tab's
 * card. Forget writes a forget record, so the place leaves every device's list
 * as the record spreads, until it is added again.
 */
export function LearnedPlaceRows({
  views,
  opening,
  onOpen,
  onForget,
}: {
  views: readonly PlaceView[]
  opening: ReadonlySet<EnvironmentId>
  onOpen: (place: SharedPlace) => void
  onForget?: (place: SharedPlace) => void
}): React.JSX.Element {
  return (
    <>
      {views
        .filter((view) => view.here.kind !== 'known')
        .map((view) => {
          const busy = opening.has(view.place.id)
          const sentence = busy ? words.opening : placeSentence(view)
          return (
            <ProviderRow
              key={view.place.id}
              as="li"
              surface="card"
              icon={
                busy ? (
                  <WorkingMark label={`${view.place.name}: ${sentence}`} className="size-icon-lg" />
                ) : (
                  <span aria-hidden="true" className="inline-flex text-[color:var(--text-muted)]">
                    <MachineKindGlyph kind={placeGlyph(view.place)} className="size-icon-lg" />
                  </span>
                )
              }
              recessed={view.here.kind === 'cannot-open' || view.here.kind === 'refused'}
              name={view.place.name}
              stateLine={sentence}
              {...(onForget
                ? {
                    actions: (
                      // In the More menu, where every machine's Forget is.
                      <OverflowMenu
                        ariaLabel={copy.settings.machinesSettingsTab.moreFor(view.place.name)}
                        triggerTooltip={copy.settings.machinesSettingsTab.more}
                        items={[
                          {
                            id: 'forget',
                            label: words.forget,
                            destructive: true,
                            disabled: busy,
                            onSelect: () => onForget(view.place),
                          },
                        ]}
                      />
                    ),
                  }
                : {})}
              {...(view.here.kind === 'needs-set-up' && !busy ? { onSelect: () => onOpen(view.place) } : {})}
            />
          )
        })}
    </>
  )
}
