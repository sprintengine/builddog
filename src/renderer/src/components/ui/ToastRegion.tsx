import { useLayoutEffect, useRef, type RefObject } from 'react'
import { useExitMotion, useListMotion } from './motion'
import { Toast } from './Toast'
import { useToastStore } from '../../store/toastStore'

// The corner stack the toast spec reserves (design-system/components/toast):
// ONE region per document, fixed bottom-trailing, newest at the bottom,
// `space.sm` apart, at `z.toast`. Every toast producer routes through the
// store behind this — two corners announcing at once is two voices.
//
// The wrapper swallows no clicks (`pointer-events-none`); each toast surface
// reclaims its own, so an empty or animating region never blocks the pane
// under the corner. The region itself draws nothing; the card is the glass
// (Toast.tsx), the one blurred surface the design system allows.
/** The message boxes, a chat's and New chat's: no toast covers one or its Send. */
const MESSAGE_BOX_SELECTOR = '[data-chat-composer], [data-new-chat-composer]'

/** `bottom-4` and `right-4`, where the stack rests, and the gap above a message box. */
const EDGE_PX = 16
const GAP_PX = 8

/**
 * Lifts the stack over a message box that its corner would cover: a report
 * must not sit on the words being typed, or take the press meant for Send. It
 * goes back to the corner when there is no room above the box either.
 */
function useClearOfMessageBox(region: RefObject<HTMLDivElement | null>, count: number): void {
  useLayoutEffect(() => {
    if (count === 0) return
    const boxes = Array.from(document.querySelectorAll<HTMLElement>(MESSAGE_BOX_SELECTOR))
    const place = () => {
      const stack = region.current
      if (!stack) return
      const left = window.innerWidth - EDGE_PX - stack.offsetWidth
      const top = window.innerHeight - EDGE_PX - stack.offsetHeight
      let lift = 0
      for (const box of boxes) {
        const rect = box.getBoundingClientRect()
        // Not drawn: a chat in a background tab keeps its box in the page.
        if (rect.width === 0 || box.checkVisibility?.({ visibilityProperty: true }) === false) continue
        if (rect.right <= left || rect.left >= window.innerWidth - EDGE_PX) continue
        if (rect.bottom <= top || rect.top >= window.innerHeight - EDGE_PX) continue
        lift = Math.max(lift, window.innerHeight - rect.top + GAP_PX)
      }
      const fits = lift + stack.offsetHeight + EDGE_PX <= window.innerHeight
      stack.style.bottom = lift > 0 && fits ? `${lift}px` : ''
    }
    place()
    window.addEventListener('resize', place)
    const resizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    for (const box of boxes) resizes?.observe(box)
    if (region.current) resizes?.observe(region.current)
    return () => {
      window.removeEventListener('resize', place)
      resizes?.disconnect()
    }
  }, [region, count])
}

export function ToastRegion() {
  const toasts = useToastStore((state) => state.toasts)
  const dismissToast = useToastStore((state) => state.dismissToast)
  const region = useRef<HTMLDivElement>(null)
  // The last toast takes the region with it, so the region leaves for it.
  const attachRegion = useExitMotion(region)
  useClearOfMessageBox(region, toasts.length)
  // The stack is held by its foot: one arriving lifts the others, and one
  // leaving fades where it stood while the rest settle down.
  useListMotion(
    region,
    toasts.map((toast) => toast.id),
    { foot: true },
  )
  if (toasts.length === 0) return null
  return (
    <div
      ref={attachRegion}
      className="pointer-events-none fixed bottom-4 right-4 z-[var(--z-toast)] flex w-[340px] flex-col gap-2"
      role="presentation"
    >
      {toasts.map((toast) => (
        <Toast
          key={toast.id}
          tone={toast.tone}
          title={toast.title}
          description={toast.description}
          detail={toast.detail}
          cli={toast.cli}
          actions={toast.actions}
          content={toast.content}
          autoDismissMs={toast.autoDismissMs}
          onDismiss={() => dismissToast(toast.id)}
          onDismissPressed={toast.onDismissPressed}
          className="pointer-events-auto"
        />
      ))}
    </div>
  )
}
