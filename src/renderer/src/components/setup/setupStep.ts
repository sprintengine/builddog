import React, { useCallback, useContext, useEffect, useRef } from 'react'

// The contract between first-run setup's frame (SetupSurface) and its steps.
//
// A step is one file in `steps/`, named by its id, that exports
// `const step: SetupStep`. The registry (`steps/index.ts`) puts the steps in
// order and says which are sub-steps of which; a step never edits it, and the
// frame never knows what a step contains. A step's words are its own block,
// `copy.setup.<id>`, in src/shared/copy/en.ts.
//
// A step reads and writes settings the way the rest of the app does: through
// `useWorkspaceStore` and the setters that Settings itself calls. Choices that
// should only take effect when the person presses Continue (or Done, on a
// sub-step) are applied in the handler that the step gives `useSetupContinue`.
// Skip and Not now leave without calling it. A step whose Skip is itself an
// answer, such as saying no to an offer that is made once, gives that answer
// in the handler that it gives `useSetupSkip`.
//
// A step that is not always wanted says so with `shows`. The frame asks it
// when setup opens, so that the progress marks count only the steps that
// show, and asks again each time the walk reaches the step, because an
// earlier step may have changed the answer.

export type SetupStepId =
  | 'welcome'
  | 'agentSetup'
  | 'agents'
  | 'signIn'
  | 'look'
  | 'behave'
  | 'projects'
  | 'clone'
  | 'chats'
  | 'pack'
  | 'machines'
  | 'phone'
  | 'extensions'
  | 'plugins'
  | 'done'

export type SetupStepWords = {
  /** Two lines. The second is drawn in cream. */
  readonly headline: readonly string[]
  /** The one sentence under the headline, or '' for a step whose headline says it all. */
  readonly sentence: string
  /** The step's short name: the crumb, and a sub-step's tile on its hub. */
  readonly name?: string
  /** A sub-step's line on its hub's tile. */
  readonly summary?: string
  /** The big button of a step that fills the window (the welcome and the last step). */
  readonly action?: string
}

export type SetupStep = {
  words: SetupStepWords
  /** The choices, drawn on the cream side. A step with none leaves the cream empty. */
  Body?: React.ComponentType
  /** Drawn on the orange side, under the sentence (the theme step's live preview). */
  Aside?: React.ComponentType
  /**
   * Whether the step shows now. False passes the step over, and so does a
   * rejection. Absent: the step always shows.
   */
  shows?: () => Promise<boolean>
}

/**
 * What a Continue (or Done) handler answers. `false` keeps the person on the
 * step, for a choice that cannot be applied yet; anything else moves on.
 */
export type SetupContinueResult = boolean | void

export type SetupContinueHandler = () => SetupContinueResult | Promise<SetupContinueResult>

/** What a step does when the person presses Skip. The frame moves on whatever it does. */
export type SetupSkipHandler = () => void | Promise<void>

type SetupFrame = {
  /** Open a sub-step of the step that is showing (`clone` from `projects`, a tile of `pack`). */
  openSubStep: (id: SetupStepId) => void
  /** Whether a sub-step was left with Done. The hub marks its tile. */
  subStepDone: (id: SetupStepId) => boolean
  setContinueHandler: (handler: SetupContinueHandler | null) => void
  setSkipHandler: (handler: SetupSkipHandler | null) => void
  readState: (key: string) => { found: boolean; value: unknown }
  writeState: (key: string, value: unknown) => void
}

export const SetupFrameContext = React.createContext<SetupFrame | null>(null)

function useFrame(): SetupFrame {
  const frame = useContext(SetupFrameContext)
  // not-copy: a programming error in a step, which no person reads
  if (!frame) throw new Error('A setup step was drawn outside the setup frame.')
  return frame
}

/** Open a sub-step, and ask whether one was finished. */
export function useSetupNavigation(): Pick<SetupFrame, 'openSubStep' | 'subStepDone'> {
  const { openSubStep, subStepDone } = useFrame()
  return { openSubStep, subStepDone }
}

/**
 * Apply the step's choices when the person presses Continue, or Done on a
 * sub-step. The frame waits for a promise, with the button busy, before it
 * moves on. The latest handler is used, so it may close over fresh state.
 */
export function useSetupContinue(handler: SetupContinueHandler): void {
  const { setContinueHandler } = useFrame()
  const latest = useRef(handler)
  latest.current = handler
  useEffect(() => {
    setContinueHandler(() => latest.current())
    return () => setContinueHandler(null)
  }, [setContinueHandler])
}

/**
 * Give an answer when the person presses Skip. The frame waits for a promise,
 * with the button busy, and moves on even when it fails.
 */
export function useSetupSkip(handler: SetupSkipHandler): void {
  const { setSkipHandler } = useFrame()
  const latest = useRef(handler)
  latest.current = handler
  useEffect(() => {
    setSkipHandler(() => latest.current())
    return () => setSkipHandler(null)
  }, [setSkipHandler])
}

/**
 * State that outlives the step's body while setup is open: going Back and
 * forth between steps, or into a sub-step and out again, keeps it. Name the
 * key after your step (`projects.added`). A sub-step and its parent may share
 * a key, which is how a sub-step hands its choices back.
 */
export function useSetupState<T>(key: string, initial: T): [T, (next: T | ((previous: T) => T)) => void] {
  const { readState, writeState } = useFrame()
  const held = readState(key)
  const value = held.found ? (held.value as T) : initial
  const set = useCallback(
    (next: T | ((previous: T) => T)) => {
      const current = readState(key)
      const previous = current.found ? (current.value as T) : initial
      writeState(key, typeof next === 'function' ? (next as (previous: T) => T)(previous) : next)
    },
    // `initial` is read only when nothing is held, as useState reads it once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, readState, writeState],
  )
  return [value, set]
}
