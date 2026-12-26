import React, { useEffect, useState } from 'react'

import type { HomeMachineState, HomeMachineWaiting } from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import { plainReason } from '../../utils/reportFailure'
import { clientSupports } from '../../clientCapabilities'
import { useMachineNamer } from '../../hooks/useMachineIdentity'
import { showToast } from '../../store/toastStore'
import type { EnvironmentTarget } from '../../studio/environmentStudio'
import {
  chooseHomeMachine,
  followHomeMachine,
  OWN_DESKTOP,
  setDesktopTakesPart,
  type HomeMachineAnswer,
} from '../../studio/homeMachine'
import { windowStudioIsAnotherMachine } from '../../studio/windowStudioClient'
import { OutlineButton, Select, useConfirmDialog } from '../ui'
import { SettingCard, SettingsRow, SettingToggle } from './SettingsAtoms'

// Settings ▸ Machines: which machine is the home machine, whose settings the
// person's other desktops copy, and how each desktop stands with it
// (docs/design/home-machine.md). The card is this window's own desktop. A
// paired desktop says the same of itself on its row in the machines list, read
// over this window's connection to it. A browser tab has the card for the
// desktop that serves it, and calls that desktop by its name. The phone's card
// for a paired desktop says the same things in the same words.

const words = copy.settings.homeMachineSection

type EnvironmentId = HomeMachineState['candidates'][number]['environmentId']
type NameOf = (environmentId: EnvironmentId, ownName: string) => string

/** What a desktop says of the home machine, followed while it is on screen. Null until it has answered. */
export function useHomeMachine(
  target: EnvironmentTarget,
): { needsUpdate: boolean; state: HomeMachineState | null } | null {
  const [answer, setAnswer] = useState<HomeMachineAnswer | null>(null)
  const { route, name } = target
  useEffect(() => {
    setAnswer(null)
    return followHomeMachine({ route, name }, setAnswer)
  }, [route, name])
  if (!answer) return null
  return answer.needsUpdate ? { needsUpdate: true, state: null } : { needsUpdate: false, state: answer.state }
}

/**
 * What each desktop is called in this window: "this computer" for the one that
 * the person sits at, else the name that they gave it, else its own.
 */
function useDesktopNames(own: HomeMachineState | null): NameOf {
  const nameMachine = useMachineNamer()
  return (environmentId, ownName) => {
    const known = own?.candidates.find((each) => each.environmentId === environmentId)
    if (known?.here)
      return windowStudioIsAnotherMachine() ? nameMachine({ kind: 'local' }, known.name) : words.thisComputer
    const name = known?.name ?? ownName
    return nameMachine({ kind: 'paired', name }, name)
  }
}

/** A desktop's name where a sentence or a list starts with it. A machine's own name keeps its case. */
const first = (name: string) => (name === words.thisComputer ? words.thisComputerFirst : name)

/** Why something waits on a desktop, and what the person can do about it. */
function waitingWords(waiting: HomeMachineWaiting, desktop: string, home: string, pairsHere: boolean) {
  const place = waiting.onHome ? home : desktop
  const names = waiting.items.map((item) => item.name)
  const held = waiting.count > 0 ? words.waiting(names, waiting.count) : null
  const which = waiting.count > 0 ? words.named(names, waiting.count) : null
  const say = (title: string, ...sentences: Array<string | null | undefined>) => ({
    title,
    detail: sentences.filter(Boolean).join(' '),
  })
  switch (waiting.reason) {
    case 'away':
      if (waiting.message) return say(waiting.message, held)
      return say(words.away(first(desktop), home), held, words.awayNext(home))
    case 'not_paired':
      return say(
        words.notPaired(first(desktop), home),
        held,
        waiting.message,
        pairsHere ? words.notPairedNextHere(home) : words.notPairedNext(desktop, home),
      )
    case 'needs_update':
      return say(words.tooOld(home), words.tooOldNext, held)
    case 'too_large':
      return say(words.tooLarge(place), which, waiting.message, words.tooLargeNext(place))
    case 'cannot_write':
      return say(words.cannotWrite(place), which, waiting.message, words.cannotWriteNext(place))
  }
}

const waitingKey = (waiting: HomeMachineWaiting) => `${waiting.reason}-${waiting.onHome ? 'home' : 'here'}`

/** The home machine, what waits on this window's own desktop, and whether that desktop keeps its own settings. */
export function HomeMachineCard({
  state,
  onPair,
}: {
  state: HomeMachineState | null
  /** Open Settings ▸ Remote, where this computer is paired with another. */
  onPair?: () => void
}): React.JSX.Element | null {
  const { confirm: askFirst } = useConfirmDialog()
  const nameOf = useDesktopNames(state)
  const [choosing, setChoosing] = useState(false)
  if (!state) return null
  const { home, candidates } = state
  // One desktop on its own has nothing to share settings with.
  if (!home && !candidates.some((each) => !each.here)) return null

  const own = candidates.find((each) => each.here)
  const desktop = own ? nameOf(own.environmentId, own.name) : words.thisComputer
  const homeName = home ? nameOf(home.environmentId, home.name) : ''
  const pairsHere = onPair !== undefined && clientSupports('tailnet-admin')
  // A home machine that this desktop is not paired with is not one of the candidates, and is still the one chosen.
  const listed =
    home && !candidates.some((each) => each.environmentId === home.environmentId) ? [...candidates, home] : candidates

  const choose = async (environmentId: EnvironmentId): Promise<void> => {
    if (environmentId === home?.environmentId) return
    const name = nameOf(environmentId, '')
    // The first choice asks too: that is when the most settings on the other desktops are replaced.
    const sure = await askFirst({
      title: words.makeHome(name),
      body: words.makeHomeWhat(name),
      confirmLabel: words.makeHomeYes,
    })
    if (!sure) return
    setChoosing(true)
    try {
      await chooseHomeMachine(environmentId)
    } catch (error) {
      showToast({ tone: 'error', title: words.couldNotChoose(plainReason(words.couldNotChoose(''), error)) })
    } finally {
      setChoosing(false)
    }
  }

  // What waits has rows of its own, and a desktop that keeps its own settings says so with its switch.
  const help = state.notAllowed
    ? state.notAllowed
    : !home
      ? words.whatChoosingDoes
      : home.here
        ? words.whatItDoes
        : !state.takesPart || state.waiting.length > 0
          ? undefined
          : state.upToDate
            ? words.upToDate(first(desktop))
            : words.notYet(first(desktop))

  return (
    <SettingCard>
      <SettingsRow label={words.homeMachine} help={help}>
        <Select
          ariaLabel={words.homeMachine}
          items={listed.map((each) => ({
            value: each.environmentId,
            label: first(nameOf(each.environmentId, each.name)),
          }))}
          value={home?.environmentId ?? null}
          placeholder={words.choose}
          disabled={choosing || state.notAllowed !== undefined}
          onChange={(environmentId) => void choose(environmentId)}
        />
      </SettingsRow>
      {state.waiting.map((waiting) => {
        const said = waitingWords(waiting, desktop, homeName, pairsHere)
        return (
          <SettingsRow key={waitingKey(waiting)} label={said.title} help={said.detail}>
            {waiting.reason === 'not_paired' && pairsHere ? (
              <OutlineButton size="xs" onClick={onPair}>
                {words.pair}
              </OutlineButton>
            ) : null}
          </SettingsRow>
        )
      })}
      {!home || home.here || state.notAllowed ? null : (
        <KeepOwnToggle
          target={OWN_DESKTOP}
          label={desktop === words.thisComputer ? words.keepOwn : words.keepOwnOf(desktop)}
          state={state}
        />
      )}
    </SettingCard>
  )
}

function KeepOwnToggle({
  target,
  label,
  state,
}: {
  target: EnvironmentTarget
  label: string
  state: HomeMachineState
}): React.JSX.Element {
  return (
    <SettingToggle
      label={label}
      enabled={!state.takesPart}
      onChange={(keep) =>
        void setDesktopTakesPart(target, !keep).catch((error: unknown) =>
          showToast({ tone: 'error', title: words.couldNotKeepOwn(plainReason(words.couldNotKeepOwn(''), error)) }),
        )
      }
    />
  )
}

/** Whether a paired desktop keeps its own settings. The home machine always shares its own, so it has no switch, and with none chosen the switch would change nothing. */
export function KeepOwnSettings({ target }: { target: EnvironmentTarget }): React.JSX.Element | null {
  const state = useHomeMachine(target)?.state
  if (!state?.home || state.home.here || state.notAllowed) return null
  return (
    // The row's detail has its own inset, so the switch's row gives up the inset it has in a card.
    <div className="-mx-3">
      <KeepOwnToggle target={target} label={words.keepOwnOf(target.name)} state={state} />
    </div>
  )
}

/** How a paired desktop stands with the home machine, on its row. Nothing while it has not answered. */
export function PairedDesktopSettings({
  target,
  name,
  own,
}: {
  target: EnvironmentTarget
  name: string
  /** What this window's own desktop says, which knows the other desktops by name. */
  own: HomeMachineState
}): React.JSX.Element | null {
  const answer = useHomeMachine(target)
  const nameOf = useDesktopNames(own)
  if (!answer) return null
  const { state } = answer
  if (!state) return <span className="block text-[color:var(--tone-warn)]">{words.updateFirst(name)}</span>
  const { home, waiting } = state
  // Said only once there is a home machine that this desktop would share settings with.
  if (state.notAllowed) return home || own.home ? <span className="block">{state.notAllowed}</span> : null
  if (!home) return null
  if (waiting.length > 0)
    return (
      <>
        {waiting.map((each) => {
          const said = waitingWords(each, name, nameOf(home.environmentId, home.name), false)
          return (
            <React.Fragment key={waitingKey(each)}>
              <span className="block text-[color:var(--tone-warn)]">{said.title}</span>
              <span className="block">{said.detail}</span>
            </React.Fragment>
          )
        })}
      </>
    )
  // The home machine has nothing to be up to date with.
  if (home.here) return null
  return (
    <span className="block">
      {!state.takesPart ? words.keepsOwn : state.upToDate ? words.settingsUpToDate : words.settingsNotYet}
    </span>
  )
}
