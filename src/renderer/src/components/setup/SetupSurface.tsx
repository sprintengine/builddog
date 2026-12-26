import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { copy } from '../../../../shared/copy'
import { plainReason } from '../../utils/reportFailure'
import { clientSupports } from '../../clientCapabilities'
import { LinkButton } from '../ui/LinkButton'
import { PrimaryButton } from '../ui/Buttons'
import { WindowControls } from '../workspace/WindowControls'
import { ScrollArea } from '../ui/ScrollArea'
import { SetupProblem } from './parts'
import { leaveFirstRunSetup } from './firstRunSetup'
import { SetupFrameContext, type SetupContinueHandler, type SetupSkipHandler, type SetupStepId } from './setupStep'
import { SETUP_MARKED_STEPS, SETUP_ORDER, SETUP_STEPS } from './steps'
import { isImeKey } from '../../utils/imeKey'

// First-run setup's frame. A painting fills the window, and a cream card on
// top of it holds the step: its headline, its one sentence, its choices, and a
// footer of Back, Skip and a dark Continue. The painting changes as the person
// goes on, from sunset through the night to day, so a day goes by while they
// set up. A block at the foot of the window stands for each of the short steps
// that shows, and for the pack that they end on. The last step is the finale: a tick draws itself under the mark,
// the headline rises, and after a couple of seconds setup fades away to the app
// on its own.
//
// The frame knows the order of the steps (steps/index.ts) and nothing about
// what is in them. A step draws its own body, and talks to the frame through
// the hooks in setupStep.ts. A step that is not wanted now (its `shows`
// answers false) is passed over in both directions, and has no progress mark.
//
// Enter and the right arrow go on, and the left arrow and Escape go back,
// unless the person is typing in a field or a control has used the key.

const words = copy.setup.frame

// How long the finale shows before it fades, and how long the fade takes. The
// fade is the same length in setup.css (`.setup-surface[data-leaving]`).
const FINALE_HOLD_MS = 2400
const FINALE_FADE_MS = 350

/** The paintings in the order that a day goes by (setup.css, `.setup-scene`). */
const SCENES = ['field', 'dusk', 'night', 'dawn', 'day'] as const

/** The painting behind a step: how far through setup it is, as a time of day. A sub-step keeps its parent's. */
function sceneOf(id: SetupStepId): number {
  const through = SETUP_ORDER.indexOf(id) / (SETUP_ORDER.length - 1)
  return Math.round(through * (SCENES.length - 1))
}

/** The ring and the tick that draw themselves in the finale. Only a picture: the headline says it. */
function FinaleTick() {
  return (
    <svg className="setup-finale-tick" viewBox="0 0 56 56" aria-hidden="true">
      <circle cx="28" cy="28" r="25" pathLength={1} />
      <path d="M17 29.5l7.5 7.5L39.5 21" pathLength={1} />
    </svg>
  )
}

function isTypingIn(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

// A control that has keyboard focus answers Enter itself, as it would
// anywhere else. One that was clicked keeps focus too, but the person who
// clicked it and then pressed Enter means Continue.
function focusedControlTakesEnter(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (document.documentElement.dataset['focusSource'] !== 'keyboard') return false
  // not-copy: a CSS selector, which only the browser reads
  return target.closest('button, a[href], [role="button"], [role="radio"], [role="checkbox"]') !== null
}

export default function SetupSurface() {
  const [current, setCurrent] = useState<SetupStepId>('welcome')
  const [finishedSubSteps, setFinishedSubSteps] = useState<ReadonlySet<SetupStepId>>(() => new Set())
  const [busy, setBusy] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [stuck, setStuck] = useState<string | null>(null)
  const continueHandler = useRef<SetupContinueHandler | null>(null)
  const skipHandler = useRef<SetupSkipHandler | null>(null)
  const [hidden, setHidden] = useState<ReadonlySet<SetupStepId>>(() => new Set())
  const heldState = useRef(new Map<string, unknown>())
  const [, setStateVersion] = useState(0)
  const surface = useRef<HTMLDivElement>(null)

  const entry = SETUP_STEPS[current]
  const place = entry.place
  const finale = place.kind === 'finale'
  const full = place.kind === 'full' || finale
  const parent = place.kind === 'sub' ? place.parent : null

  // Focus stays inside setup, so its keys reach the frame and no key reaches
  // the app underneath.
  useEffect(() => {
    surface.current?.focus({ preventScroll: true })
  }, [current])

  // The finale plays, fades, and hands the window back without being asked.
  useEffect(() => {
    if (!finale) return
    const fade = window.setTimeout(() => setLeaving(true), FINALE_HOLD_MS)
    const handBack = window.setTimeout(leaveFirstRunSetup, FINALE_HOLD_MS + FINALE_FADE_MS)
    return () => {
      window.clearTimeout(fade)
      window.clearTimeout(handBack)
    }
  }, [finale])

  const go = useCallback((id: SetupStepId) => {
    continueHandler.current = null
    skipHandler.current = null
    setStuck(null)
    setCurrent(id)
  }, [])

  /** Ask a step whether it shows now, and keep the answer for the progress marks. */
  const ask = useCallback(async (id: SetupStepId): Promise<boolean> => {
    const shows = SETUP_STEPS[id].shows
    if (!shows) return true
    const answer = await shows().catch((error: unknown) => {
      console.error('[setup] a step could not say whether it shows', error)
      return false
    })
    setHidden((before) => {
      if (before.has(id) !== answer) return before
      const next = new Set(before)
      if (answer) next.delete(id)
      else next.add(id)
      return next
    })
    return answer
  }, [])

  // Every step is asked once when setup opens, so that the marks are right
  // before the person reaches them.
  useEffect(() => {
    for (const id of SETUP_ORDER) void ask(id)
  }, [ask])

  const walk = useCallback(
    async (by: 1 | -1) => {
      for (let at = SETUP_ORDER.indexOf(current) + by; at >= 0 && at < SETUP_ORDER.length; at += by) {
        const next = SETUP_ORDER[at]
        if (await ask(next)) {
          go(next)
          return
        }
      }
    },
    [ask, current, go],
  )

  /** Run a move with the buttons busy, so that a second press waits for it. */
  const moving = useCallback(
    async (move: () => Promise<void>) => {
      if (busy) return
      setBusy(true)
      try {
        await move()
      } finally {
        setBusy(false)
      }
    },
    [busy],
  )

  const forward = useCallback(async () => {
    // Enter in the finale goes to the app at once, rather than waiting for it.
    if (finale) {
      leaveFirstRunSetup()
      return
    }
    await moving(async () => {
      setStuck(null)
      const handler = continueHandler.current
      if (handler) {
        try {
          if ((await handler()) === false) return
        } catch (error) {
          // A step says in its own body what it expects to go wrong. This is
          // the rest, and the person stays on the step, where Skip or Not now
          // still lets them on.
          console.error('[setup] a step could not apply its choices', error)
          setStuck(words.didNotSave(plainReason(entry.words.headline.join(' '), error)))
          return
        }
      }
      if (parent) {
        setFinishedSubSteps((done) => new Set(done).add(current))
        go(parent)
        return
      }
      await walk(1)
    })
  }, [current, entry, finale, go, moving, parent, walk])

  const skip = useCallback(
    () =>
      moving(async () => {
        const handler = skipHandler.current
        if (handler) {
          try {
            await handler()
          } catch (error) {
            console.error('[setup] a step could not give its answer to Skip', error)
          }
        }
        await walk(1)
      }),
    [moving, walk],
  )

  const back = useCallback(() => {
    // The finale is on its way to the app, so there is nothing to go back to.
    if (busy || finale) return
    if (parent) go(parent)
    else void moving(() => walk(-1))
  }, [busy, finale, go, moving, parent, walk])

  const frame = useMemo(
    () => ({
      openSubStep: (id: SetupStepId) => {
        const target = SETUP_STEPS[id].place
        if (target.kind === 'sub' && target.parent === current) go(id)
      },
      subStepDone: (id: SetupStepId) => finishedSubSteps.has(id),
      setContinueHandler: (handler: SetupContinueHandler | null) => {
        continueHandler.current = handler
      },
      setSkipHandler: (handler: SetupSkipHandler | null) => {
        skipHandler.current = handler
      },
      readState: (key: string) => ({ found: heldState.current.has(key), value: heldState.current.get(key) }),
      writeState: (key: string, value: unknown) => {
        heldState.current.set(key, value)
        setStateVersion((version) => version + 1)
      },
    }),
    [current, finishedSubSteps, go],
  )

  const onKeyDown = (event: React.KeyboardEvent) => {
    // Nothing that is pressed in setup reaches the app underneath it.
    event.stopPropagation()
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isImeKey(event)) return
    if (isTypingIn(event.target)) return
    if (event.key === 'Enter' || event.key === 'ArrowRight') {
      if (event.key === 'Enter' && focusedControlTakesEnter(event.target)) return
      event.preventDefault()
      void forward()
    } else if (event.key === 'ArrowLeft' || event.key === 'Escape') {
      event.preventDefault()
      back()
    }
  }

  const { Body } = entry
  const scene = sceneOf(parent ?? current)
  const [firstLine, secondLine] = entry.words.headline
  const coreSteps = SETUP_MARKED_STEPS.filter((id) => !hidden.has(id))
  const coreAt = coreSteps.indexOf(parent ?? current)
  const captionButtons = window.api?.platform !== 'darwin' && clientSupports('window-controls')

  return (
    <SetupFrameContext.Provider value={frame}>
      <div
        ref={surface}
        tabIndex={-1}
        className="setup-surface"
        data-full={full ? '' : undefined}
        data-finale={finale ? '' : undefined}
        data-leaving={leaving ? '' : undefined}
        onKeyDown={onKeyDown}
      >
        <div className="setup-drag app-drag" aria-hidden="true" />
        {captionButtons ? (
          <div className="setup-caption" data-scene={SCENES[scene]}>
            <WindowControls isMaximized={false} />
          </div>
        ) : null}

        {SCENES.map((name, index) => (
          <div key={name} className="setup-scene" data-scene={name} data-on={index === scene ? '' : undefined} />
        ))}

        <section key={current} className="setup-sheet">
          {full ? <span className="setup-lockup" aria-hidden="true" /> : null}
          {finale ? <FinaleTick /> : null}
          {parent ? (
            <p className="setup-crumb">
              <LinkButton ink="quiet" underline="never" size="inherit" onClick={() => go(parent)}>
                {SETUP_STEPS[parent].words.name}
              </LinkButton>
              <i aria-hidden="true" />
              <span>{entry.words.name}</span>
            </p>
          ) : null}
          <div className="setup-head">
            <h1 className="setup-headline">
              {firstLine} {secondLine}
            </h1>
            {entry.words.sentence ? <p className="setup-sentence">{entry.words.sentence}</p> : null}
          </div>
          {full && entry.words.action ? (
            <PrimaryButton size="md" className="setup-ink setup-continue" onClick={() => void forward()}>
              {entry.words.action}
              <kbd aria-hidden="true">↵</kbd>
            </PrimaryButton>
          ) : null}
          {full ? null : (
            <>
              <ScrollArea className="setup-body">
                {Body ? <Body /> : null}
                {stuck ? <SetupProblem>{stuck}</SetupProblem> : null}
              </ScrollArea>
              <footer className="setup-foot">
                {parent ? null : (
                  <LinkButton ink="quiet" underline="never" size="inherit" onClick={back}>
                    {words.back}
                  </LinkButton>
                )}
                <span className="setup-foot-gap" />
                {parent ? (
                  <LinkButton ink="quiet" underline="never" size="inherit" onClick={() => go(parent)}>
                    {words.notNow}
                  </LinkButton>
                ) : place.kind === 'core' ? (
                  <LinkButton ink="quiet" underline="never" size="inherit" onClick={() => void skip()}>
                    {words.skip}
                  </LinkButton>
                ) : null}
                <PrimaryButton
                  size="md"
                  className="setup-ink setup-continue"
                  busy={busy}
                  onClick={() => void forward()}
                >
                  {parent ? words.done : place.kind === 'hub' ? words.finish : words.continue}
                  <kbd aria-hidden="true">↵</kbd>
                </PrimaryButton>
              </footer>
            </>
          )}
        </section>

        {full ? null : (
          <div
            className="setup-marks"
            role="img"
            aria-label={coreAt >= 0 ? words.progress(coreAt + 1, coreSteps.length) : undefined}
            aria-hidden={coreAt >= 0 ? undefined : true}
          >
            {coreSteps.map((id, index) => (
              <i key={id} data-state={coreAt < 0 || index < coreAt ? 'done' : index === coreAt ? 'now' : 'ahead'} />
            ))}
          </div>
        )}
      </div>
    </SetupFrameContext.Provider>
  )
}
