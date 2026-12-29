// What every drawn component of a surface panel reaches: where its presses
// and edits go, the stationary rule, and how to draw its children. One
// context, so a family's file needs no props beyond its node.

import { createContext, useContext, type ReactNode } from 'react'

import type { ComponentChild, ComponentNode } from '../../../../../../packages/extension-sdk/src/components/tree'
import type { CliRuntimeOption } from '../../ui/cliRuntimeCatalog'
import { TONE_COLOR_VAR, TONE_SOFT_VAR, type Tone } from '../../ui/tokens'
import type { ChartRange } from './chartRanges'
import type { ComponentsSaveSecret } from './componentsViewTypes'
import {
  ComponentGesturesContext,
  componentGestureId,
  isComponentControlSettled,
  type ComponentGestures,
} from './componentGestures'

export type ComponentsContextValue = {
  /** Send a handler call; nothing while the view is inert. */
  send(callback: string, args: unknown[], edit?: number): void
  /** A press: `stood` when its control had stood still (a grant), else any open grant is taken back. */
  grantGesture(stood: boolean): void
  openLink(href: string): void
  readImage(src: string): Promise<string | null>
  /** Save a SecretField's value, apart from every edit and action; absent where BuildDog there takes none. */
  saveSecret?: ComponentsSaveSecret
  inert: boolean
  locale: string
  /** The run that drew the tree: the edit protocol's count starts over with a new one. */
  run: string
  gestures: ComponentGestures
  /** The chat runtimes an AgentPicker offers: the window's own list, never the panel's. */
  agentRuntimes: ReadonlyArray<CliRuntimeOption>
  /**
   * Where a Dialog or a Drawer is drawn: a layer over the panel's frame, outside
   * its scroll, that the panel's host provides. Null without a host (a test, a
   * shot): an overlay then covers the window.
   */
  overlayRoot: HTMLElement | null
  /**
   * Where a Drawer whose `placement` is "beside" is drawn: a column beside the
   * panel's content. Null while the panel is too narrow for both, and the
   * drawer then slides over the panel as any other does.
   */
  besideRoot: HTMLElement | null
  /**
   * Whether the person pressed or typed in the panel a moment ago. A contained
   * overlay that opens then was opened by the person, so it may take focus.
   */
  pressedRecently(): boolean
  /** The lowest and highest value over the charts of each `scaleGroup`, by `chartGroup`. */
  chartRanges: ReadonlyMap<string, ChartRange>
  /** Draw one node's children. */
  renderChildren(children: ComponentChild[], path: string): ReactNode
  /** Whether an edit that the view sent is still drawn ahead of the worker; absent where the host does not say. */
  editPending?: (edit: number) => boolean
}

export const ComponentsContext = createContext<ComponentsContextValue | null>(null)

export function useComponents(): ComponentsContextValue {
  const value = useContext(ComponentsContext)
  // not-copy: Every component is drawn inside its view's provider, so only a programming mistake raises this.
  if (!value) throw new Error('A component of a surface panel is drawn outside its view.')
  return value
}

/** How a column lays out what it holds: a field fills the width, a button keeps its own. */
export const ColumnContext = createContext(false)

/** Inside a card's footer: a Text with no tone of its own takes the footer's quiet ink. */
export const QuietTextContext = createContext(false)

/** The id of a callback prop, or undefined. */
export function callbackOf(value: unknown): string | undefined {
  const id = (value as { $callback?: unknown } | undefined)?.$callback
  return typeof id === 'string' ? id : undefined
}

/** A prop when the panel gave it as this type, else undefined. */
export const stringProp = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)
/** A prop when it is a text that is not empty. */
export const textProp = (value: unknown): string | undefined => stringProp(value) || undefined
export const numberProp = (value: unknown): number | undefined => (typeof value === 'number' ? value : undefined)
export const booleanProp = (value: unknown): boolean | undefined => (typeof value === 'boolean' ? value : undefined)

/** The catalogue's tones in the app's own vocabulary. */
const TONES: Record<string, Tone> = {
  neutral: 'neutral',
  accent: 'accent',
  success: 'good',
  warning: 'warn',
  danger: 'error',
}

export function appTone(tone: unknown): Tone {
  return (typeof tone === 'string' && TONES[tone]) || 'neutral'
}

export function toneInk(tone: unknown): string | undefined {
  if (tone === undefined || tone === 'neutral') return undefined
  return TONE_COLOR_VAR[appTone(tone)]
}

export function toneSoft(tone: unknown): string {
  return TONE_SOFT_VAR[appTone(tone)]
}

/** The gap scale, as the app's spacing steps. */
export const GAP: Record<string, string> = { none: 'gap-0', xs: 'gap-1', sm: 'gap-2', md: 'gap-3', lg: 'gap-4' }
export const PADDING: Record<string, string> = { none: 'p-0', xs: 'p-1', sm: 'p-2', md: 'p-3', lg: 'p-4' }
export const PADDING_X: Record<string, string> = { none: 'px-0', xs: 'px-1', sm: 'px-2', md: 'px-3', lg: 'px-4' }
export const PADDING_Y: Record<string, string> = { none: 'py-0', xs: 'py-1', sm: 'py-2', md: 'py-3', lg: 'py-4' }
export const MARGIN: Record<string, string> = { none: 'm-0', xs: 'm-1', sm: 'm-2', md: 'm-3', lg: 'm-4' }
export const ALIGN: Record<string, string> = {
  start: 'items-start',
  center: 'items-center',
  end: 'items-end',
  stretch: 'items-stretch',
}
export const JUSTIFY: Record<string, string> = {
  start: 'justify-start',
  center: 'justify-center',
  end: 'justify-end',
  between: 'justify-between',
}
/** A Table's, CodeView's or Tree's own scroll area. */
export const MAX_HEIGHT_PX: Record<string, number | undefined> = { sm: 256, md: 384, lg: 512, none: undefined }

/** Whether a child is a node, of one type when it is given. */
export const isNode = (child: ComponentChild, type?: string): child is ComponentNode =>
  typeof child === 'object' && child.type !== 'Unsupported' && (type === undefined || child.type === type)

/** The words of a node's text children, for a button's or a link's name. */
export function textOf(children: ComponentChild[]): string {
  return children
    .map((child) => (typeof child === 'string' ? child : textOf(child.type === 'Unsupported' ? [] : child.children)))
    .join('')
}

/**
 * A press on a Button, IconButton or ListItem: grants a gesture when the
 * control has stood still, then runs its handler. Nothing while inert.
 */
export function usePress(node: ComponentNode): (() => void) | undefined {
  const view = useComponents()
  const callback = callbackOf(node.props.onPress)
  if (!callback) return undefined
  return () => {
    if (view.inert) return
    view.grantGesture(isComponentControlSettled(view.gestures, componentGestureId.callback(callback)))
    view.send(callback, [])
  }
}

export function GesturesProvider({ gestures, children }: { gestures: ComponentGestures; children: ReactNode }) {
  return <ComponentGesturesContext.Provider value={gestures}>{children}</ComponentGesturesContext.Provider>
}

export const isMac = (): boolean =>
  typeof navigator !== 'undefined' && /mac/iu.test(navigator.platform || navigator.userAgent || '')
