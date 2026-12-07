// A components panel's overlays: a Dialog, drawn with the app's modal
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

import { useEffect, useId, type JSX, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import type { ComponentNode } from '../../../../../../packages/extension-sdk/src/components/tree'
import { Drawer } from '../../ui/Drawer'
import { Modal, ModalBody, ModalButton, ModalFooter, ModalHeader } from '../../ui/Modal'
import { callbackOf, ColumnContext, editAckOf, useComponents } from './componentsContext'
import { useHostValue } from './componentValue'

type Props = { node: ComponentNode; path: string }

const text = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined)

/** Whether an overlay is shown, by the edit protocol, and how the person closes it. */
function useOverlayOpen(node: ComponentNode): { open: boolean; close: (() => void) | undefined } {
  const view = useComponents()
  const onClose = callbackOf(node.props.onClose)
  const host = useHostValue<boolean>({
    value: node.props.open === true,
    defaultValue: undefined,
    fallback: false,
    acked: editAckOf(node),
    callback: onClose,
    send: (callback, _open, edit) => view.send(callback, [], edit),
  })
  // With no onClose the panel alone closes it.
  const close = onClose && !view.inert ? () => host.change(false) : undefined
  return { open: host.value, close }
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
  const onConfirm = callbackOf(node.props.onConfirm)
  const confirmLabel = text(node.props.confirmLabel)
  const cancelLabel = text(node.props.cancelLabel)
  const confirmId = useId()
  const confirmShown = Boolean(onConfirm && confirmLabel)

  // The confirm button takes focus as the dialog opens, so Enter answers it.
  // This runs after the modal's own effect has noted what opened it.
  useEffect(() => {
    if (open && confirmShown) document.getElementById(confirmId)?.focus()
  }, [open, confirmShown, confirmId])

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
    <Modal open onClose={() => close?.()} labelledBy={titleId} size="standard" contained={view.overlayRoot !== null}>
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

export function DrawerView({ node, path }: Props): JSX.Element {
  const view = useComponents()
  const { open, close } = useOverlayOpen(node)
  const title = String(node.props.title ?? '')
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
    >
      <Drawer.Body>
        <ColumnContext.Provider value={true}>
          <div className="flex min-w-0 flex-col gap-2">{view.renderChildren(node.children, path)}</div>
        </ColumnContext.Provider>
      </Drawer.Body>
    </Drawer>
  )
  return <>{inOverlayLayer(view.overlayRoot, view.inert, drawer)}</>
}
