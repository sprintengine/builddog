import { useEffect, useRef } from 'react'

import { useNotificationStore } from '../../store/notificationStore'
import { showToast, useToastStore } from '../../store/toastStore'
import type { AppNotification } from '../../../../shared/workspace'
import { failureToastFor, requestLogEntry } from '../../utils/logEntries'

// A failure is visible within a second (owner, 2026-11-30, when the bell was
// removed): every error that reaches this window's log shows a toast with Open
// the log, unless the chat on screen already shows it (`failureToastFor`). The
// toast is told from the log's own list rather than from each place that
// files an error, so `publishDiagnostic`, a module's `notify` and anything
// added later all say so the same way.
//
// Only entries that arrive while the window is open are told. What the list
// held when the window started was told then.

export type FailureToastContext = {
  /** The chat in front of the person, or null while a page covers it. */
  onScreenWorkspaceId: string | null
  openLog: () => void
  /** How to open a chat, on any machine, or null when it is not one this window lists. */
  openChat: (workspaceId: string) => (() => void) | null
}

/** The entries in `next` that `previous` did not have, oldest first. */
export function arrivedEntries(
  next: readonly AppNotification[],
  previous: readonly AppNotification[],
): AppNotification[] {
  if (next === previous) return []
  const known = new Set(previous.map((entry) => entry.id))
  // The list is newest first; the toasts go out in the order things happened.
  return next.filter((entry) => !known.has(entry.id)).reverse()
}

export function useFailureToasts(context: FailureToastContext): void {
  const contextRef = useRef(context)
  useEffect(() => {
    contextRef.current = context
  })
  useEffect(
    () =>
      useNotificationStore.subscribe((state, previous) => {
        for (const entry of arrivedEntries(state.notifications, previous.notifications)) {
          const toast = failureToastFor(entry, {
            onScreenWorkspaceId: contextRef.current.onScreenWorkspaceId,
            openLog: (entryId) => {
              requestLogEntry(entryId)
              contextRef.current.openLog()
            },
            openChat: (workspaceId) => contextRef.current.openChat(workspaceId),
            dismiss: (id) => useToastStore.getState().dismissToast(id),
          })
          if (toast) showToast(toast)
        }
      }),
    [],
  )
}
