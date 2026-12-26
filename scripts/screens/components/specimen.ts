import type { ComponentType } from 'react'

// How a component is laid out to be pictured. Each file in specimens/ exports a
// list of specimens, and each specimen becomes one entry of the walk
// (../components.mjs). Its words are fixtures: no person using the app reads them.

/** What one cell of a sheet draws. It may hold state, as any component does. */
export type Draw = ComponentType

type Cell = {
  draw: Draw
  /** A state that only a pointer or the keyboard brings about, put on by the browser. */
  force?: 'hover' | 'focus'
  /** What takes the state: the cell's first control, unless this selector names another. */
  on?: string
  /** The room that the cell gives it. */
  width?: number
}

/** A component in all of its variants and states, side by side on one picture. */
export type Sheet = {
  name: string
  /** The components that it shows. `npm run lint` wants every one of ui/ in some specimen's list. */
  covers: string[]
  cells: Record<string, Draw | Cell>
}

/** What a person does to bring a page to its state. A control is named by its accessible name. */
export type Step = { hover: string } | { click: string } | { press: string }

/** Something that opens over the window, such as a dialog or a menu, alone on a window-sized picture. */
export type Page = {
  name: string
  covers: string[]
  draw: Draw
  steps?: Step[]
}

export type Specimen = Sheet | Page

export const hover = (draw: Draw, on?: string): Cell => ({ draw, force: 'hover', on })
export const focus = (draw: Draw, on?: string): Cell => ({ draw, force: 'focus', on })
export const within = (width: number, draw: Draw): Cell => ({ draw, width })

/** Words that never fit, for the states that have to cut them. */
export const LONG = 'Move the payment retries behind the shared queue and delete the old scheduler'
export const LONG_PATH = 'src/renderer/src/components/workspace/agentComposer/attachments/attachmentPreviewCard.tsx'

/** The handler of a control that is only pictured. */
export const noop = (): void => {}
