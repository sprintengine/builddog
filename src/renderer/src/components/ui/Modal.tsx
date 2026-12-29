// Z-index ladder for the renderer. ONE ladder of record, and it is the design
// system's — `--sem-z-*`, aliased into the app as `--z-*` in assets/index.css.
// This comment used to declare a second one, and the two disagreed
// about the top of the stack:
//
//   in-flow depth       --z-sticky 10 (sticky headers, in-card raise),
//                       --z-pane 20 (docked panes, in-canvas floating chrome),
//                       --z-float 30 (panel-internal popovers and HUDs) —
//                       `sem.z.sticky` / `sem.z.pane` / `sem.z.float` in
//                       design-system/foundations/tokens.tokens.json. These
//                       describe depth within a pane, not overlay layers; they
//                       used to exist only in this comment, as Tailwind's
//                       `z-20` / `z-30`, until 2026-09-02 put them in the source.
//   overlay layers      --z-drawer 40, --z-modal 70, --z-popover 80,
//                       --z-menu 90, --z-toast 100.
//
// The ordering is deliberate (interaction-canon merge review, 2026-08-05):
// TRANSIENT surfaces sit ABOVE modal. A popover, menu, or tooltip opened from
// inside a dialog is always the topmost, self-dismissing thing on screen — at
// the old popover 50 / menu 60 / modal 70 ladder, every picker a dialog hosted
// painted UNDER its own scrim. Modal beats the page and the drawer; the
// transient family beats modal; toast beats everything. Consuming the token
// removes the second ladder this file used to carry.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { backdropHasNoTerminal } from '../palette/paletteBackdrop'
import { acquireTerminalRepaintPause } from '../../utils/terminalRepaintPause'
import { CloseIconButton, DangerButton, GhostButton, PrimaryButton } from './Buttons'
import { CONTAINED_OVERLAY_ATTR, coverPanel, listenForContainedEscape } from './containedOverlay'
import { FocusTrap } from './FocusTrap'
import { useExitMotion } from './motion'
import { OverlaySurfaceContext } from './overlaySurface'
import { TruncatedText } from './TruncatedText'
import { FOCUS_RING_INSET_CLASS, OVERLAY_SHELL_CLASS, overlayWidthStyle, type OverlayWidth } from './tokens'
import { copy } from '../../../../shared/copy'
import { isImeKey } from '../../utils/imeKey'

type ModalProps = {
  open: boolean
  onClose: () => void
  labelledBy?: string
  /** Accessible name, for a dialog whose title is not a labelable element. */
  label?: string
  /**
   * A step on the width scale (`OVERLAY_WIDTH_PX`), never a pixel count. There
   * is no `width` escape hatch on purpose: the scale is the whole point of
   * the overlay-geometry sweep, and one caller with a private measure re-opens it.
   */
  size?: OverlayWidth
  /**
   * `scroll` — the shell scrolls as one piece under a viewport cap. The default,
   * and what a form or a question wants: header, body and footer move together,
   * which is why neither is separated by a rule.
   *
   * `panel` — a fixed-height flex column that clips its own overflow, for a
   * workbench whose interior panes scroll independently. One height for all of
   * them, so two workbenches opened in a row are the same box.
   *
   * `window` — the whole window but its margin, with no shell of its own: the
   * caller stands two or more shells side by side in it, as an open artifact
   * and its chat do.
   */
  layout?: 'scroll' | 'panel' | 'window'
  children: React.ReactNode
  /**
   * Bounded by the panel it sits in, not the window (the modal spec's
   * contained variant). It is modal for that panel only: it pauses nothing
   * app-wide, does not claim `aria-modal` for the window, and is not a
   * `MODAL_SURFACE_SELECTOR` surface.
   */
  contained?: boolean
  /**
   * Whether the dialog moves focus into itself as it opens. A window-wide
   * modal always does. A contained one is told by its host, which knows
   * whether the person was working in that panel; it must never take focus
   * from elsewhere in the window.
   */
  takeFocus?: boolean
  /**
   * `plain` (default) is the flat darkening scrim. `glass` also blurs what is
   * behind it (owner ruling 2026-11-03) — the workbench modals, Settings and
   * Extensions, so the page recedes behind the dialog — whenever no terminal
   * is drawn under it (`backdropHasNoTerminal`, the ~10fps measurement was a
   * blur over a streaming terminal). Over a terminal it stays the plain tone.
   */
  backdrop?: 'plain' | 'glass'
  /** The dialog asks something and waits for the answer (`questionDialogOpen`). */
  asks?: boolean
}

/**
 * The one selector that finds a live modal surface in the document. Exported
 * because three files ask the same question — "is a dialog on screen above me?"
 * — and three hand-typed copies of an attribute pair is how a rename to
 * `role="alertdialog"` would silently unhook two of them. It is also the
 * spelling the accessibility guard has to be able to tell apart from a real
 * JSX `aria-modal` attribute, which is why it lives here rather than being
 * retyped at each call site.
 */
export const MODAL_SURFACE_SELECTOR = '[role="dialog"][aria-modal="true"]'

/**
 * Marks a dialog that asks the person something and waits for the answer: a
 * confirmation, a choice or a name to type. Until it is answered no shortcut
 * of the app acts, since what it acted on would be behind the question.
 */
const QUESTION_DIALOG_ATTRIBUTE = 'data-question-dialog'

/** Whether such a dialog is up. */
export function questionDialogOpen(): boolean {
  return document.querySelector(`[${QUESTION_DIALOG_ATTRIBUTE}]`) !== null
}

/**
 * Whether another modal surface is stacked over `panel`. Escape belongs to the
 * topmost one, and each surface yields by this rather than by the order their
 * window listeners were registered in.
 *
 * "Above" is document order: a dialog opened later is portaled to the end of
 * `<body>`, and one hosted inside `panel` is a descendant, which also counts as
 * FOLLOWING. `panel` is a modal surface itself, so it is left out.
 */
export function modalSurfaceAbove(panel: HTMLElement | null): boolean {
  return Array.from(document.querySelectorAll(MODAL_SURFACE_SELECTOR)).some(
    (node) =>
      node !== panel &&
      panel !== null &&
      (panel.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
  )
}

const PANEL_LAYOUT_CLASS = 'flex h-[min(760px,85vh)] flex-col overflow-hidden'
const WINDOW_LAYOUT_CLASS = 'flex h-full w-full gap-3'
const SCROLL_LAYOUT_CLASS = 'max-h-[92vh] overflow-y-auto'
const CONTAINED_LAYOUT_CLASS = 'max-h-full overflow-y-auto'

export function Modal({
  open,
  onClose,
  labelledBy,
  label,
  size = 'standard',
  layout = 'scroll',
  children,
  contained = false,
  takeFocus = true,
  backdrop = 'plain',
  asks = false,
}: ModalProps) {
  const ref = useRef<HTMLDivElement>(null)
  const scrimRef = useRef<HTMLDivElement>(null)
  const attachScrim = useExitMotion(scrimRef, 'shell')
  const openedFrom = useRef<HTMLElement | null>(null)
  // Read once, as the dialog opens: nothing under a modal changes while it is
  // up, and the terminal repaint pause below holds it still.
  const [blurBackdrop] = useState(() => backdrop === 'glass' && !contained && backdropHasNoTerminal())

  useEffect(() => {
    if (!open) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    // A contained dialog notes what opened it below, before it covers the panel.
    if (!contained) openedFrom.current = previous
    const moveIn = !contained || takeFocus
    const handle = moveIn
      ? window.requestAnimationFrame(() => {
          const node = ref.current
          if (!node) return
          if (node.contains(document.activeElement)) return
          node.focus()
        })
      : null
    return () => {
      if (handle !== null) window.cancelAnimationFrame(handle)
      // A contained dialog gives focus back below, and only when it holds it.
      if (!contained) previous?.focus()
    }
    // Read as it opens: a dialog does not change how it took focus while it is up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // A contained dialog makes the panel's content under it inert while it is
  // open (containedOverlay.ts), so a control that the scrim hides cannot be
  // reached by the keyboard. It notes what opened it first, since covering the
  // content can take focus away from it.
  //
  // It hands focus back to what opened it only when focus is inside it as it
  // closes: the person may have moved on to the rest of the window, which keeps
  // working beside the panel. The layout cleanup runs before the dialog leaves
  // the document, so it can still see where focus is. It wakes the content
  // first, so the control that opened it can take focus.
  useLayoutEffect(() => {
    if (!open || !contained) return
    const node = ref.current
    openedFrom.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const release = scrimRef.current ? coverPanel(scrimRef.current) : () => undefined
    return () => {
      release()
      if (node?.contains(document.activeElement)) openedFrom.current?.focus()
    }
  }, [open, contained])

  // While this dialog covers the app, terminal panes stop writing. A streaming
  // pane under an overlay re-invalidates the covered region on every PTY chunk,
  // and the compositor redoes that region every time — the cost is
  // `repaint rate x covered area`, which is why the scrim below carries no
  // backdrop-filter and why a GPU renderer would not have fixed this either
  // (it makes the pane's own paint cheaper, not rarer). Output is withheld at
  // `createXtermOutputQueue` and flushed in order when the last dialog closes.
  //
  // The signal is refcounted, so a confirm opened over a workbench does not
  // resume the panes when only IT closes. `isAlive` is the self-heal: a hold
  // whose dialog is no longer in the document is reclaimed by the store's
  // watchdog, so no abnormal unmount can leave every terminal in the product
  // frozen. See `terminalRepaintPause.ts`.
  //
  // A contained modal covers one panel, not the app, and the panel (an
  // extension's, untrusted) decides when it opens. It takes nothing app-wide,
  // so it leaves the terminals writing.
  useEffect(() => {
    if (!open || contained) return
    return acquireTerminalRepaintPause({
      label: copy.ui.modal.modal,
      isAlive: () => ref.current?.isConnected === true,
    })
  }, [open, contained])

  useEffect(() => {
    if (!open) return
    // A contained dialog hears Escape only when it was pressed inside it
    // (containedOverlay.ts), never from the rest of the window.
    if (contained) {
      const scrim = scrimRef.current
      return scrim ? listenForContainedEscape(scrim, onClose) : undefined
    }
    const onKey = (event: KeyboardEvent) => {
      // Escape closes the TOPMOST surface only. A popover or menu open inside
      // the dialog consumes the key first and marks it handled, and a dialog
      // stacked over this one (a confirm) takes it before this one does.
      // Marking it handled here keeps the dialog below from taking the same
      // press once this one has gone.
      if (event.key === 'Escape' && !event.defaultPrevented && !isImeKey(event) && !modalSurfaceAbove(ref.current)) {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose, contained])

  if (!open) return null

  const scrim = (
    <div
      ref={attachScrim}
      {...(contained ? { [CONTAINED_OVERLAY_ATTR]: 'dialog' } : {})}
      // Scrim: `.overlay-scrim`, matching the Command Palette and every other
      // full-screen overlay so modals read as one system. That claim used to be
      // true of the scrim ONLY — the two shells inside it disagreed on width,
      // radius, border and shadow, and this one carried no shadow at all. Both
      // now draw `OVERLAY_SHELL_CLASS` and a step of the width scale, so the
      // comment describes the whole surface. No backdrop-filter — see
      // the class definition for the framerate cliff it causes.
      //
      // `contain: paint` on the full-window scrim, and deliberately not on the
      // shell inside it. It promises the compositor that nothing in the overlay
      // subtree paints outside this box, so an invalidation raised inside the
      // dialog (a spinner, a hover, a caret) is bounded by the overlay instead
      // of being reasoned about against the whole document — which, under this
      // overlay, is a live terminal. It is behaviour-neutral HERE, which is the
      // whole reason it goes on this element: the scrim is already positioned
      // and already a stacking context, so it is already the containing block
      // for what it holds; the new clip is the viewport, which nothing inside a
      // 92vh/95vw shell can reach; and every transient surface a dialog opens
      // (popover, menu, tooltip) portals to <body>, so containment never sees
      // it at all.
      //
      // The shell would be the wrong site for the same property: it hosts
      // arbitrary panel surfaces through `ModalSurfaceFrame`, and containment
      // there would both clip and re-anchor any absolutely positioned chrome
      // those panels bring with them. The `contained` variant is excluded for
      // the same reason in miniature — its scrim is only as big as the panel it
      // sits in, which a 92vh dialog can legitimately exceed.
      className={`overlay-scrim overlay-scrim-enter ${blurBackdrop ? 'scrim-glass ' : ''}${contained ? 'absolute' : 'fixed [contain:paint]'} inset-0 z-[var(--z-modal)] flex items-center justify-center p-6`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      {/* `aria-modal="true"` promises assistive tech that the page behind is
          unreachable. `FocusTrap` is what makes that true for the keyboard. */}
      <FocusTrap>
        <div
          ref={ref}
          role="dialog"
          // Modal for the window only when it covers the window. A contained
          // dialog leaves the rest of the app reachable, so claiming
          // `aria-modal` would tell a screen reader the opposite of the truth.
          aria-modal={contained ? undefined : 'true'}
          // One bounded by its panel leaves the rest of the app in use.
          {...(asks && !contained ? { [QUESTION_DIALOG_ATTRIBUTE]: '' } : {})}
          aria-labelledby={labelledBy}
          aria-label={label}
          tabIndex={-1}
          // A contained shell is bounded by its panel, not the window: at most the
          // panel's width and height, scrolling inside it (the modal spec's
          // contained variant), so a narrow panel never clips its own dialog.
          style={
            layout === 'window'
              ? undefined
              : contained
                ? { ...overlayWidthStyle(size), maxWidth: '100%' }
                : overlayWidthStyle(size)
          }
          // Geometry from the scale, not from here: `OVERLAY_SHELL_CLASS` is the
          // same chrome the Command Palette and every migrated shell draw.
          // This primitive used to spell its own `rounded-[8px]` and
          // cast NO shadow at all, so the surface every dialog is supposed to
          // converge on was the shabbiest one in the product.
          // The shell takes focus on open (above) and is therefore a tab stop:
          // it wears the ring like everything focusable, inset as `TabPanel`
          // does because the indicator sits at the edge of the surface. The
          // `outline-none` this replaced left a keyboard user with no sign of
          // where focus was until the first Tab.
          className={`overlay-shell-enter ${layout === 'window' ? WINDOW_LAYOUT_CLASS : OVERLAY_SHELL_CLASS} ${layout === 'window' ? '' : layout === 'panel' ? PANEL_LAYOUT_CLASS : contained ? CONTAINED_LAYOUT_CLASS : SCROLL_LAYOUT_CLASS} ${FOCUS_RING_INSET_CLASS}`}
        >
          <OverlaySurfaceContext.Provider value={true}>{children}</OverlaySurfaceContext.Provider>
        </div>
      </FocusTrap>
    </div>
  )
  // A window-wide dialog is portaled to <body>, as every popover, menu and
  // tooltip already is. Drawn where it was declared, a `fixed` scrim is only as
  // free as its ancestors let it be: a scrolled `ScrollArea` wears a
  // `mask-image` for its edge fade, and a mask clips everything painted inside
  // it, fixed descendants included — so "Pair a device", opened from the
  // Settings page's scrolled body, lost its left side to the page's edge. A
  // `transform`, `filter` or `contain` on any ancestor would do the same. React
  // context and synthetic events still flow through the portal, so a dialog
  // keeps everything its declaring tree gives it. `contained` stays put: being
  // bounded by the panel it sits in is the whole point of that variant.
  return contained || typeof document === 'undefined' ? scrim : createPortal(scrim, document.body)
}

type ModalHeaderProps = {
  title: string
  subtitle?: string
  titleId?: string
  onClose?: () => void
  /**
   * The mark of the thing the dialog is about — a monogram, an extension icon
   * — set before the title at the title's own top edge. For a dialog that
   * opens ON an item (a skill, a plugin) rather than asking a question, so
   * the item is recognised by the same mark its row carried. A question has
   * no leading mark: it is not about a thing that has one.
   */
  leading?: React.ReactNode
}

// Header, body, and footer are separated by space, not by rules. The modal
// shell already draws its own edge; a divider under the title and another above
// the buttons cuts a small dialog into three boxed strips for no structural
// gain. The shell scrolls as one piece, so neither rule was a scroll affordance
// either.
//
// The inset is 24px (`space.3xl`, the step the token's own metadata names as the
// modal inset), not the 20px this shipped with — the last of the four geometry
// drifts `design-system/components/modal/component.md` files under the overlay-geometry sweep.
export function ModalHeader({ title, subtitle, titleId, onClose, leading }: ModalHeaderProps) {
  return (
    <div className="flex items-start justify-between gap-4 px-6 pb-0 pt-6">
      <div className="flex min-w-0 items-start gap-3">
        {leading ? <div className="shrink-0">{leading}</div> : null}
        <div className="min-w-0">
          <TruncatedText
            as="h2"
            id={titleId}
            text={title}
            className="text-title font-semibold tracking-tight text-[color:var(--text-strong)]"
          />
          {subtitle ? (
            <p className="mt-1 text-meta leading-5 text-[color:var(--text-muted)] [overflow-wrap:anywhere]">
              {subtitle}
            </p>
          ) : null}
        </div>
      </div>
      {onClose ? <CloseIconButton size="md" aria-label={copy.ui.modal.close} onClick={onClose} /> : null}
    </div>
  )
}

export function ModalBody({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={`px-6 py-4 ${className ?? ''}`}>{children}</div>
}

export function ModalFooter({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center justify-end gap-2 px-6 pb-6 pt-2">{children}</div>
}

// A second `Field` used to live here: a `text-micro` label wrapped around its
// child, with no `htmlFor`, no `id`, and no ARIA wiring of any kind. It arrived
// through the same `../ui` barrel as `ui/Field`, so whoever imported "the" Field
// got a coin flip on both the label type scale and whether the control had an
// accessible name — and the dialogs that happened to import this one were
// the ones with no name at all. Removed in the field sweep; those now take `ui/Field`, which
// clones `id` and the describedby/invalid/required wiring onto the control it
// labels. Import it from `../ui`, not from here.

type ButtonVariant = 'primary' | 'ghost' | 'danger'

type ModalButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant
  /** The action it names is running: the kit's working state, still focusable. */
  busy?: boolean
}

// A NAME for the footer's three roles, not a fourth button. Every variant is
// the kit primitive at the `md` step, so a dialog's confirm is pixel-identical
// to the Commit button in the Git panel and to the hub footer's Create.
//
// What this used to be — `rounded-md px-3.5 py-2`, sized by its padding rather
// than by the ramp — was the third of five rival primary idioms in the product:
// a 6px radius against the kit's 5px, and a height that fell wherever the line
// box landed instead of on `sem.size.control.*`. Two dialogs beside each other
// disagreed by a pixel or two, which is exactly the drift nobody files and
// everybody perceives.
const VARIANT_COMPONENT: Record<ButtonVariant, typeof PrimaryButton> = {
  primary: PrimaryButton,
  ghost: GhostButton,
  danger: DangerButton,
}

export function ModalButton({ variant = 'ghost', className, ...rest }: ModalButtonProps) {
  const Component = VARIANT_COMPONENT[variant]
  // `md` — the largest ramp step. A dialog footer is the one place in the
  // product where the button IS the screen's terminal action, so it takes the
  // roomiest control rather than the dense-chrome default.
  return <Component {...rest} size="md" className={className} />
}
