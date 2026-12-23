// A surface panel's overlays: a Dialog, drawn with the app's modal
// (design-system/components/modal), and a Drawer, drawn with the app's drawer
// (design-system/components/drawer), each in its contained variant, bounded by
// the panel rather than the window.
//
// An overlay is drawn in the layer that the panel's host puts over the panel's
// frame, outside its scroll, so it covers what the person sees of the panel and
// nothing else of the window. Without a host (a test, a shot) it covers the
// window.
//
// `open` is a value the window owns while the person closes it, by the edit
// protocol (componentValue.ts): Escape, the close button, the scrim and the
// cancel button hide it at once and send `onClose` numbered, and a render that
// has not handled the close leaves it closed. A render that has seen it is the
// panel's word, so the panel can open it again. Focus goes into the overlay as
// it opens and back to what opened it as it closes, once: the modal does both.

import { useEffect, useId, useRef, useState, type JSX, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import type { ComponentNode } from '../../../../../../packages/extension-sdk/src/components/tree'
import { CloseIconButton } from '../../ui/Buttons'
import { OVERLAY_SCOPE_ATTR } from '../../ui/containedOverlay'
import { Drawer } from '../../ui/Drawer'
import { ScrollArea } from '../../ui/ScrollArea'
import { Modal, ModalBody, ModalButton, ModalFooter, ModalHeader } from '../../ui/Modal'
import { copy } from '../../../../../shared/copy'
import { callbackOf, ColumnContext, editAckOf, useComponents } from './componentsContext'
import { useHostValue } from './componentValue'

type Props = { node: ComponentNode; path: string }

const text = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined)

/** Whether an overlay is shown, by the edit protocol, and how the person closes it. */
function useOverlayOpen(node: ComponentNode): { open: boolean; close: (() => void) | undefined } {
  const view = useComponents()
  const onClose = callbackOf(node.props.onClose)
  // Both overlays require `onClose` (the catalogue), so a person can always
  // leave one: a Dialog or a Drawer without it is not drawn at all.
  const host = useHostValue<boolean>({
    value: node.props.open === true,
    defaultValue: undefined,
    fallback: false,
    acked: editAckOf(node),
    callback: onClose,
    send: (callback, _open, edit) => view.send(callback, [], edit),
  })
  const close = view.inert || !onClose ? undefined : () => host.change(false)
  return { open: host.value, close }
}

/**
 * Whether an overlay takes focus as it opens. One over the window always does.
 * One bounded by the panel is modal for that panel only, so it takes focus
 * only when the person was working there: focus already in the panel's host,
 * or a press in the panel a moment before it opened. It never pulls focus out
 * of the rest of the window. Decided once, as it opens.
 */
function useTakesFocus(open: boolean): boolean {
  const view = useComponents()
  const [decided, setDecided] = useState<boolean | null>(null)
  if (!open) {
    if (decided !== null) setDecided(null)
    return false
  }
  if (decided !== null) return decided
  const scope = view.overlayRoot?.parentElement ?? null
  const takes = scope === null || scope.contains(document.activeElement) || view.pressedRecently()
  setDecided(takes)
  return takes
}

/** In the panel's overlay layer when there is one; the layer is inert while the view is. */
function inOverlayLayer(root: HTMLElement | null, inert: boolean, overlay: ReactNode): ReactNode {
  if (!root) return overlay
  return createPortal(
    <div className="contents" inert={inert || undefined} data-components-overlay-content="">
      {overlay}
    </div>,
    root,
  )
}

export function DialogView({ node, path }: Props): JSX.Element {
  const view = useComponents()
  const titleId = useId()
  const { open, close } = useOverlayOpen(node)
  const takeFocus = useTakesFocus(open)
  const onConfirm = callbackOf(node.props.onConfirm)
  const confirmLabel = text(node.props.confirmLabel)
  const cancelLabel = text(node.props.cancelLabel)
  const confirmId = useId()
  const confirmShown = Boolean(onConfirm && confirmLabel)

  // The confirm button takes focus as the dialog opens, so Enter answers it.
  // This runs after the modal's own effect has noted what opened it.
  useEffect(() => {
    if (open && confirmShown && takeFocus) document.getElementById(confirmId)?.focus()
  }, [open, confirmShown, confirmId, takeFocus])

  if (!open) return <></>
  const confirm =
    onConfirm && confirmLabel ? (
      <ModalButton
        id={confirmId}
        type="button"
        variant={node.props.confirmTone === 'danger' ? 'danger' : 'primary'}
        disabled={view.inert}
        onClick={() => {
          // The window draws the dialog's buttons, but the panel words them and
          // can change them while the person reads, so a confirm grants no gesture.
          view.grantGesture(false)
          view.send(onConfirm, [])
        }}
      >
        {confirmLabel}
      </ModalButton>
    ) : null
  const cancel =
    close && cancelLabel ? (
      <ModalButton type="button" onClick={close}>
        {cancelLabel}
      </ModalButton>
    ) : null
  const dialog = (
    <Modal
      open
      onClose={() => close?.()}
      labelledBy={titleId}
      size="standard"
      contained={view.overlayRoot !== null}
      takeFocus={takeFocus}
    >
      <ModalHeader title={String(node.props.title ?? '')} titleId={titleId} {...(close ? { onClose: close } : {})} />
      {node.children.length > 0 ? (
        <ModalBody>
          <ColumnContext.Provider value={true}>
            <div className="flex min-w-0 flex-col gap-2">{view.renderChildren(node.children, path)}</div>
          </ColumnContext.Provider>
        </ModalBody>
      ) : null}
      {confirm || cancel ? (
        <ModalFooter>
          {cancel}
          {confirm}
        </ModalFooter>
      ) : null}
    </Modal>
  )
  return <>{inOverlayLayer(view.overlayRoot, view.inert, dialog)}</>
}

/**
 * A drawer beside the panel's content (design-system/components/side-pane): a
 * column of the page, with no scrim, that leaves the content in reach. The
 * person keeps their place in the content as it opens, so it takes no focus.
 * Escape closes it from anywhere in the panel, unless what the key was pressed
 * in has a use for it first.
 */
function BesidePane({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const pane = useRef<HTMLElement | null>(null)
  const titleId = useId()
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })
  useEffect(() => {
    const scope = pane.current?.closest<HTMLElement>(`[${OVERLAY_SCOPE_ATTR}]`)
    if (!scope) return undefined
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (!(event.target instanceof Node) || !scope.contains(event.target)) return
      event.preventDefault()
      close.current()
    }
    // On the document, which hears the key after React's handlers do, so an
    // open menu or picker in the panel has taken it by then.
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  return (
    <aside
      ref={pane}
      aria-labelledby={titleId}
      data-components-beside-pane=""
      className="flex h-full w-[42%] min-w-[320px] max-w-[560px] shrink-0 flex-col border-l border-[color:var(--border-default)]"
    >
      <header className="flex shrink-0 items-start justify-between gap-3 px-4 pb-2 pt-3">
        <h2
          id={titleId}
          className="min-w-0 text-[length:var(--text-size-md)] font-semibold tracking-tight text-[color:var(--text-strong)] [overflow-wrap:anywhere]"
        >
          {title}
        </h2>
        <CloseIconButton aria-label={copy.ui.drawer.close(title)} onClick={onClose} />
      </header>
      <ScrollArea className="flex-1 px-4 pb-4 pt-1 text-[length:var(--text-size-sm)] text-[color:var(--text-default)]">
        {children}
      </ScrollArea>
    </aside>
  )
}

export function DrawerView({ node, path }: Props): JSX.Element {
  const view = useComponents()
  const { open, close } = useOverlayOpen(node)
  const takeFocus = useTakesFocus(open)
  const title = String(node.props.title ?? '')
  const body = (
    <ColumnContext.Provider value={true}>
      <div className="flex min-w-0 flex-col gap-2">{view.renderChildren(node.children, path)}</div>
    </ColumnContext.Provider>
  )
  if (node.props.placement === 'beside' && view.besideRoot)
    return (
      <>
        {open
          ? inOverlayLayer(
              view.besideRoot,
              view.inert,
              <BesidePane title={title} onClose={() => close?.()}>
                {body}
              </BesidePane>,
            )
          : null}
      </>
    )
  // The drawer keeps itself mounted while it slides shut, and gives focus back
  // to what opened it once the slide ends.
  const drawer = (
    <Drawer
      open={open}
      onClose={() => close?.()}
      title={title}
      ariaLabel={title}
      titleWraps
      contained={view.overlayRoot !== null}
      takeFocus={takeFocus}
    >
      <Drawer.Body>{body}</Drawer.Body>
    </Drawer>
  )
  return <>{inOverlayLayer(view.overlayRoot, view.inert, drawer)}</>
}
