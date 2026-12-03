import { useEffect } from 'react'

import type { StudioServerStatus } from '../../../../shared/studio-server-status'
import { showToast, useToastStore, type ShowToastInput } from '../../store/toastStore'
import { copy } from '../../../../shared/copy'

// The BuildDog server's state, as one error toast in the corner while it is not
// there. Starting says nothing, however long it takes, and neither does a stop
// on purpose (a quit, Restart to update). A crash that is being
// restarted, or a server that stopped for good, shows the one toast; it stays
// until the server is ready again, and then goes by itself. Retry skips the
// wait or starts it again; Open log says what went wrong in more words than a
// toast has room for. Settings › BuildDog server shows the same state and
// offers the same two actions, so a dismissed toast loses nothing.

export const STUDIO_SERVER_TOAST_ID = 'studio-server'

type Incident = 'reconnecting' | 'stopped'

/** Whether a person can bring the server back: it crashed, or gave up. Not a stop on purpose. */
export function offersRetry(status: StudioServerStatus | null): boolean {
  return status?.phase === 'reconnecting' || status?.phase === 'stopped'
}

export type StudioServerToastDeps = {
  show: (input: ShowToastInput) => void
  dismiss: (id: string) => void
  /** Whether the toast is still on screen: the person may have dismissed it. */
  showing: (id: string) => boolean
  retry: () => void
  openLog: () => void
}

/**
 * Follow the server's status: each call is the latest status.
 *
 * One incident, one toast. A crash loop's boots that fail before the server
 * is ready are the same incident, so a toast the person dismissed stays
 * dismissed through them; a server that gives up (reconnecting, then
 * stopped) is news, since now only the person can bring it back, and so is a
 * Retry that fails straight back. A start while the toast is up shows Retry
 * busy. A stop on purpose (a quit, Restart to update) says nothing, and takes
 * the toast away like a server that is ready.
 */
export function createStudioServerToast(deps: StudioServerToastDeps): (status: StudioServerStatus | null) => void {
  let incident: Incident | null = null
  let reason: string | null = null
  // A start was seen since the toast was last shown: a stopped after it is a Retry that failed.
  let started = false
  const show = (busy: boolean) => {
    const words = copy.studioServer.studioServerToast
    deps.show({
      id: STUDIO_SERVER_TOAST_ID,
      tone: 'error',
      title: words.stopped,
      description: incident === 'reconnecting' ? words.restarting : words.didNotRestart,
      ...(incident === 'stopped' && reason ? { detail: reason } : {}),
      autoDismissMs: false,
      actions: [
        { id: 'retry', label: words.retry, primary: true, busy, run: deps.retry },
        { id: 'open-log', label: words.openLog, run: deps.openLog },
      ],
    })
  }
  return (status) => {
    if (!status) return
    switch (status.phase) {
      case 'running':
      case 'stopping':
        if (incident && deps.showing(STUDIO_SERVER_TOAST_ID)) deps.dismiss(STUDIO_SERVER_TOAST_ID)
        incident = null
        started = false
        return
      case 'starting':
        if (!incident) return
        started = true
        if (deps.showing(STUDIO_SERVER_TOAST_ID)) show(true)
        return
      case 'reconnecting':
        if (incident === 'reconnecting') {
          // The same crash loop: the spinner goes, a dismissal holds.
          if (started && deps.showing(STUDIO_SERVER_TOAST_ID)) show(false)
          started = false
          return
        }
        incident = 'reconnecting'
        reason = null
        started = false
        show(false)
        return
      case 'stopped':
        if (incident === 'stopped' && !started && reason === status.reason) return
        incident = 'stopped'
        reason = status.reason
        started = false
        show(false)
        return
    }
  }
}

/** Run by the main window's toast host. */
export function useStudioServerToast(): void {
  useEffect(() => {
    const api = window.api
    if (typeof api?.studioServerStatus !== 'function') return
    const follow = createStudioServerToast({
      show: (input) => void showToast(input),
      dismiss: (id) => useToastStore.getState().dismissToast(id),
      showing: (id) => useToastStore.getState().toasts.some((toast) => toast.id === id),
      retry: () => void api.studioServerRetry(),
      openLog: () => void api.studioServerOpenLog(),
    })
    // A status pushed while the first read is out is the newer one.
    let pushed = false
    let cancelled = false
    void api
      .studioServerStatus()
      .then((status) => {
        if (!cancelled && !pushed) follow(status)
      })
      .catch(() => undefined)
    const stop = api.onStudioServerStatus((status) => {
      pushed = true
      follow(status)
    })
    return () => {
      cancelled = true
      stop()
    }
  }, [])
}
