import type React from 'react'

import { ScrollArea } from '../ui/ScrollArea'
import { useHoldCliUpdateToasts } from '../workspace/manager/cliUpdateToast'

/**
 * A question of the first run, in the workspace region: a plain centred card,
 * NOT a modal. There is no scrim, no focus trap and no forced path, so the
 * sidebar stays live and the person can leave the card alone.
 */
export function FirstRunCard({
  widthClassName,
  title,
  detail,
  footer,
  children,
}: {
  widthClassName: string
  title: string
  detail?: string
  footer: React.ReactNode
  children: React.ReactNode
}) {
  // The CLI-update toasts wait for the answer: in a small window the toast
  // corner is where this card's own buttons are.
  useHoldCliUpdateToasts()
  return (
    <div className="pointer-events-none absolute inset-0 z-[var(--z-float)] grid place-items-center p-8">
      <div
        className={`pointer-events-auto flex max-h-full w-full ${widthClassName} flex-col overflow-hidden rounded-[var(--radius-md)] border border-[color:var(--border-default)] bg-[color:var(--bg-surface)]`}
      >
        {/* No rules between header, list and footer: inside an overlay, space separates. */}
        <div className="px-5 pb-2 pt-4">
          <h2 className="text-title font-semibold text-[color:var(--text-strong)]">{title}</h2>
          {detail ? <p className="mt-0.5 text-meta leading-5 text-[color:var(--text-muted)]">{detail}</p> : null}
        </div>
        <ScrollArea className="flex-1 px-5 py-2">{children}</ScrollArea>
        <div className="flex items-center justify-end gap-2 px-5 pb-4 pt-2">{footer}</div>
      </div>
    </div>
  )
}
