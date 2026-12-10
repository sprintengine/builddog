import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { copy } from '../../../../shared/copy'
import { clientSupports } from '../../clientCapabilities'
import { LinkButton } from '../ui/LinkButton'
import { PrimaryButton } from '../ui/Buttons'
import { WindowControls } from '../workspace/WindowControls'
import { leaveFirstRunSetup } from './firstRunSetup'
import { SetupFrameContext, type SetupContinueHandler, type SetupStepId } from './setupStep'
import { SETUP_CORE_STEPS, SETUP_ORDER, SETUP_STEPS } from './steps'

// First-run setup's frame (owner's design, 2026-12-09). The left third is the
// brand's orange with its fine white diagonal lines, and holds the hound, the
// step's two-line headline, its one sentence and, at its foot, a slanted mark
// for each of the five short steps. The right side is plain cream and holds the
// step's choices over a footer of Back, Skip and a dark Continue. The welcome
// and the last step fill the whole window with orange.
//
// The frame knows the order of the steps (steps/index.ts) and nothing about
// what is in them. A step draws its own body, and talks to the frame through
// the hooks in setupStep.ts.
//
// Enter and the right arrow go on, and the left arrow and Escape go back,
// unless the person is typing in a field or a control has used the key.

const words = copy.setup.frame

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
  const continueHandler = useRef<SetupContinueHandler | null>(null)
  const heldState = useRef(new Map<string, unknown>())
  const [, setStateVersion] = useState(0)
  const surface = useRef<HTMLDivElement>(null)

  const entry = SETUP_STEPS[current]
  const place = entry.place
  const full = place.kind === 'full'
  const parent = place.kind === 'sub' ? place.parent : null

  // Focus stays inside setup, so its keys reach the frame and no key reaches
  // the app underneath.
  useEffect(() => {
    surface.current?.focus({ preventScroll: true })
  }, [current])

  const go = useCallback((id: SetupStepId) => {
    continueHandler.current = null
    setCurrent(id)
  }, [])

  const walk = useCallback(
    (by: 1 | -1) => {
      const at = SETUP_ORDER.indexOf(current)
      const next = SETUP_ORDER[at + by]
      if (next) go(next)
    },
    [current, go],
  )

  const forward = useCallback(async () => {
    if (busy) return
    if (current === 'done') {
      leaveFirstRunSetup()
      return
    }
    const handler = continueHandler.current
    if (handler) {
      setBusy(true)
      try {
        if ((await handler()) === false) return
      } catch (error) {
        // The step says what went wrong in its own body; the frame keeps the
        // person on the step, where Skip or Not now still lets them on.
        console.error('[setup] a step could not apply its choices', error)
        return
      } finally {
        setBusy(false)
      }
    }
    if (parent) {
      setFinishedSubSteps((done) => new Set(done).add(current))
      go(parent)
      return
    }
    walk(1)
  }, [busy, current, go, parent, walk])

  const back = useCallback(() => {
    if (busy) return
    if (parent) go(parent)
    else walk(-1)
  }, [busy, go, parent, walk])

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
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing)
      return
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

  const { Body, Aside } = entry
  const [firstLine, secondLine] = entry.words.headline
  const coreAt = SETUP_CORE_STEPS.indexOf(parent ?? current)
  const captionButtons = window.api?.platform !== 'darwin' && clientSupports('window-controls')

  return (
    <SetupFrameContext.Provider value={frame}>
      <div
        ref={surface}
        tabIndex={-1}
        className="setup-surface"
        data-full={full ? '' : undefined}
        onKeyDown={onKeyDown}
      >
        <div className="setup-drag app-drag" aria-hidden="true" />
        {captionButtons ? (
          <div className="setup-caption">
            <WindowControls isMaximized={false} />
          </div>
        ) : null}

        <section className="setup-side">
          <span className="setup-hound" aria-hidden="true" />
          {full ? <span className="setup-wordmark" aria-hidden="true" /> : null}
          <div key={current} className="setup-head">
            <h1 className="setup-headline">
              {firstLine}
              <span className="setup-headline-second">{secondLine}</span>
            </h1>
            <p className="setup-sentence">{entry.words.sentence}</p>
            {Aside ? (
              <div className="setup-aside">
                <Aside />
              </div>
            ) : null}
            {full && entry.words.action ? (
              <PrimaryButton size="md" className="setup-ink setup-big" onClick={() => void forward()}>
                {entry.words.action}
                <kbd aria-hidden="true">↵</kbd>
              </PrimaryButton>
            ) : null}
          </div>
          {full ? null : (
            <div
              className="setup-marks"
              role="img"
              aria-label={coreAt >= 0 ? words.progress(coreAt + 1, SETUP_CORE_STEPS.length) : undefined}
              aria-hidden={coreAt >= 0 ? undefined : true}
            >
              {SETUP_CORE_STEPS.map((id, index) => (
                <i key={id} data-state={coreAt < 0 || index < coreAt ? 'done' : index === coreAt ? 'now' : 'ahead'} />
              ))}
            </div>
          )}
        </section>

        {full ? null : (
          <section className="setup-main">
            <div key={current} className="setup-body">
              {parent ? (
                <p className="setup-crumb">
                  <LinkButton ink="quiet" underline="never" size="inherit" onClick={() => go(parent)}>
                    {SETUP_STEPS[parent].words.name}
                  </LinkButton>
                  <i aria-hidden="true" />
                  <span>{entry.words.name}</span>
                </p>
              ) : null}
              {Body ? <Body /> : null}
            </div>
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
              ) : coreAt >= 0 ? (
                <LinkButton ink="quiet" underline="never" size="inherit" onClick={() => walk(1)}>
                  {words.skip}
                </LinkButton>
              ) : null}
              <PrimaryButton size="md" className="setup-ink setup-continue" busy={busy} onClick={() => void forward()}>
                {parent ? words.done : place.kind === 'hub' ? words.finish : words.continue}
                <kbd aria-hidden="true">↵</kbd>
              </PrimaryButton>
            </footer>
          </section>
        )}
      </div>
    </SetupFrameContext.Provider>
  )
}
