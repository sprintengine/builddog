import {
  Children,
  Fragment,
  isValidElement,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { isWindowVisible } from '../../utils/windowActivity'
import { CONTAINED_OVERLAY_ATTR } from './containedOverlay'

// The kit's leaving, folding and re-stacking motion, in one place. Entrances
// stay in CSS (the popover's own, `menu-enter`, `overlay-shell-enter` in
// assets/index.css), because CSS can play one the moment an element arrives.
// It cannot play one for an element that is gone, which is what these are for.

/** `--motion-fast` and `--motion-normal` (design-system/foundations/tokens.css), for script-driven motion. */
export const MOTION_FAST_MS = 120
export const MOTION_NORMAL_MS = 180
export const MOTION_EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)'

/** Marks the picture of a surface that is leaving. CSS stills it and lets every press through. */
export const LEAVING_ATTR = 'data-leaving'

/** A tree larger than this is not worth copying for a tenth of a second. */
const MAX_LEAVING_NODES = 4000

/**
 * Whether script-driven motion may play: the person has not asked for less, the
 * window is on screen, and the browser can animate (a test's DOM cannot, so
 * there a surface is simply gone, as it is for the code that closed it).
 */
export function motionAllowed(): boolean {
  if (typeof document === 'undefined' || typeof document.body?.animate !== 'function') return false
  if (!isWindowVisible()) return false
  return !(
    typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches === true
  )
}

/**
 * How a surface leaves. `fade` only fades: right for a menu or a card, and the
 * one that may hold a `fixed` flyout, which any transform would re-anchor.
 * `shell` also settles the dialog inside a scrim a little.
 */
export type ExitStyle = 'fade' | 'shell'

type Leaving = { parent: Element; opacity: string; scrolled: Array<[number, number, number]>; pinned?: DOMRect }

function readLeaving(surface: HTMLElement): Leaving | null {
  const parent = surface.parentElement
  if (!parent || !motionAllowed()) return null
  const nodes = surface.getElementsByTagName('*')
  if (nodes.length > MAX_LEAVING_NODES) return null
  const style = window.getComputedStyle(surface)
  // Not placed yet (a popover before it is measured): nobody saw it.
  if (style.visibility === 'hidden' || style.display === 'none') return null
  const scrolled: Leaving['scrolled'] = []
  if (surface.scrollTop || surface.scrollLeft) scrolled.push([-1, surface.scrollLeft, surface.scrollTop])
  for (let index = 0; index < nodes.length; index += 1) {
    const { scrollLeft, scrollTop } = nodes[index]
    if (scrollLeft || scrollTop) scrolled.push([index, scrollLeft, scrollTop])
  }
  return { parent, opacity: style.opacity, scrolled }
}

/** A still copy that nothing can find, name, focus or press. */
function pictureOf(surface: HTMLElement): HTMLElement {
  const picture = surface.cloneNode(true) as HTMLElement
  // An embedded page would load again in the copy; its box is kept, empty.
  for (const embed of picture.querySelectorAll('iframe, webview, video, audio, object, embed')) {
    const box = document.createElement('div')
    box.className = embed.className
    box.style.cssText = (embed as HTMLElement).style?.cssText ?? ''
    embed.replaceWith(box)
  }
  const named = `[id], [role], [data-question-dialog], [${CONTAINED_OVERLAY_ATTR}]`
  for (const node of [picture, ...picture.querySelectorAll<HTMLElement>(named)]) {
    // An id that a drawing refers to (a gradient, a clip) has to stay.
    if (!node.closest('svg')) node.removeAttribute('id')
    node.removeAttribute('role')
    node.removeAttribute('aria-modal')
    node.removeAttribute('data-question-dialog')
    // Counted, it would be its panel's topmost overlay and keep Escape from the one under it.
    node.removeAttribute(CONTAINED_OVERLAY_ATTR)
  }
  picture.setAttribute('aria-hidden', 'true')
  picture.setAttribute('inert', '')
  picture.setAttribute(LEAVING_ATTR, '')
  return picture
}

function playExit(surface: HTMLElement, leaving: Leaving, exit: ExitStyle): void {
  // Still there (its ref only moved), or the place it stood in went with it.
  if (surface.isConnected || !leaving.parent.isConnected) return
  const picture = pictureOf(surface)
  const { pinned } = leaving
  if (pinned) {
    // Out of the flow, so what is left closes up at once under it.
    Object.assign(picture.style, {
      position: 'fixed',
      left: `${pinned.left}px`,
      top: `${pinned.top}px`,
      width: `${pinned.width}px`,
      height: `${pinned.height}px`,
      margin: '0',
    })
  }
  leaving.parent.appendChild(picture)
  const nodes = picture.getElementsByTagName('*')
  for (const [index, left, top] of leaving.scrolled) (index < 0 ? picture : nodes[index])?.scrollTo?.(left, top)
  const timing = { duration: MOTION_FAST_MS, easing: MOTION_EASE, fill: 'forwards' as const }
  const fade = picture.animate([{ opacity: leaving.opacity }, { opacity: 0 }], timing)
  if (exit === 'shell') {
    picture
      .querySelector('.overlay-shell-enter')
      ?.animate([{ transform: 'none' }, { transform: 'scale(0.985)' }], timing)
  }
  const remove = () => picture.remove()
  fade.onfinish = remove
  // A window that is hidden mid-way may never report the finish.
  window.setTimeout(remove, MOTION_FAST_MS * 3)
}

/**
 * Lets a surface leave with motion, whoever takes it away. Give the returned
 * callback to the surface as its `ref`; `ref` is filled as a plain one would be.
 *
 * What fades is a still copy, put where the surface stood as React removes it.
 * So closing is never held up: focus has gone back, the surface's own effects
 * have ended and the next press lands on the page in the same frame as before.
 * It also covers the many callers that stop drawing the surface
 * (`{menu ? <ContextMenu … /> : null}`) rather than telling it to close, and
 * the last content stays up even when closing cleared it.
 */
export function useExitMotion<T extends HTMLElement>(
  ref: { current: T | null },
  exit: ExitStyle = 'fade',
): (node: T | null) => void {
  return useCallback(
    (node: T | null) => {
      const surface = ref.current
      ref.current = node
      if (node || !surface) return
      // React lets go of a ref before it takes the node out, so its scroll and
      // its place can still be read here; the copy waits until it is out.
      const leaving = readLeaving(surface)
      if (leaving) queueMicrotask(() => playExit(surface, leaving, exit))
    },
    [ref, exit],
  )
}

/**
 * Whether to keep drawing something that has closed, while it plays its way
 * out: `present` stays true until the caller says `left()`. For a part that
 * stays in the flow (`Disclosure`), where a copy would not hold its place. Where
 * motion may not play it is `open`, with no frame in between.
 */
export function usePresence(open: boolean): { present: boolean; left: () => void } {
  const [present, setPresent] = useState(open)
  if (open && !present) setPresent(true)
  if (!open && present && !motionAllowed()) setPresent(false)
  const left = useCallback(() => setPresent(false), [])
  return { present: open || (present && motionAllowed()), left }
}

/** Lists longer than this change in one frame. */
const MAX_MOVING_ROWS = 60

/** The keys of the rows that `children` draws, in order, as `useListMotion` asks for them. */
export function rowKeys(children: ReactNode): string[] {
  return Children.toArray(children).flatMap((child) =>
    !isValidElement<{ children?: ReactNode }>(child)
      ? []
      : child.type === Fragment
        ? rowKeys(child.props.children)
        : [String(child.key)],
  )
}

type RowPlace = { top: number; left: number; width: number; height: number }

function rowPlaces(list: HTMLElement, foot: boolean): Map<HTMLElement, RowPlace> {
  // Offsets, not window positions: a list that was scrolled has not moved.
  const origin = foot ? list.offsetHeight : 0
  const rows = new Map<HTMLElement, RowPlace>()
  for (const row of Array.from(list.children)) {
    if (!(row instanceof HTMLElement) || row.hasAttribute(LEAVING_ATTR)) continue
    const own = row.offsetParent === list
    rows.set(row, {
      top: row.offsetTop - (own ? 0 : list.offsetTop) - origin,
      left: row.offsetLeft - (own ? 0 : list.offsetLeft),
      width: row.offsetWidth,
      height: row.offsetHeight,
    })
  }
  return rows
}

/**
 * Rows of a list arriving, leaving and making room. The rows are the direct
 * children of `ref`, and `keys` names them in order: a new row fades in, a row
 * that went fades where it stood, and the rest slide to their new places.
 * Nothing plays while the keys stay the same, so a row that only grew does not
 * move the list. `foot` measures from the list's end, for a stack that is held
 * by its foot (the toasts) and moves up when one arrives. `still` turns it off.
 */
export function useListMotion(
  ref: { current: HTMLElement | null },
  keys: readonly string[],
  { foot = false, still = false }: { foot?: boolean; still?: boolean } = {},
): void {
  const signature = keys.join('\n')
  const count = keys.length
  const seen = useRef<Map<HTMLElement, RowPlace> | null>(null)
  // Measured as the rows change and as the list is resized, not after every
  // render: a list beside a reply that streams is rendered with each token, and
  // reading a place there lays the whole pane out again.
  useLayoutEffect(() => {
    const list = ref.current
    const before = seen.current
    seen.current = null
    if (!list || still || count > MAX_MOVING_ROWS) return
    const rows = rowPlaces(list, foot)
    seen.current = rows
    // What moves next moves from where the rows stand by then.
    const resized =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            seen.current = rowPlaces(list, foot)
          })
    resized?.observe(list)
    const stop = () => resized?.disconnect()
    if (!before || !motionAllowed()) return stop
    const timing = { duration: MOTION_NORMAL_MS, easing: MOTION_EASE }
    for (const [row, place] of rows) {
      const was = before.get(row)
      if (!was) row.animate([{ opacity: 0 }, { opacity: 1 }], timing)
      else if (was.top !== place.top) {
        row.animate([{ transform: `translateY(${was.top - place.top}px)` }, { transform: 'none' }], timing)
      }
    }
    const box = list.getBoundingClientRect()
    for (const [row, place] of before) {
      if (row.isConnected) continue
      const pinned = new DOMRect(
        box.left + place.left,
        (foot ? box.bottom : box.top) + place.top,
        place.width,
        place.height,
      )
      playExit(row, { parent: list, opacity: '1', scrolled: [], pinned }, 'fade')
    }
    return stop
  }, [ref, signature, count, foot, still])
}
