import { useEffect } from 'react'

import type { StudioServerStatus } from '../../../../shared/studio-server-status'
import { showToast, useToastStore, type ShowToastInput } from '../../store/toastStore'
import { copy } from '../../../../shared/copy'

// The BuildDog server's state, as one error toast in the corner while it is not
// there. Starting says nothing, however long it takes. A crash that is being
// restarted, or a server that stopped for good, shows the one toast; it stays
// until the server is ready again, and then goes by itself. Retry skips the
// wait or starts it again; Open log says what went wrong in more words than a
// toast has room for. Settings › BuildDog server shows the same state and
// offers the same two actions, so a dismissed toast loses nothing.

export const STUDIO_SERVER_TOAST_ID = 'studio-server'

type Announced = 'reconnecting' | 'stopped'

export type StudioServerToastDeps = {
  show: (input: ShowToastInput) => void
  dismiss: (id: string) => void
  retry: () => void
  openLog: () => void
}

/**
 * Follow the server's status: each call is the latest status. A state is
 * announced once; a crash loop's restarts do not raise it again after the
 * person dismissed it, but a server that gives up (reconnecting, then stopped)
 * does, since now only the person can bring it back.
 */
export function createStudioServerToast(deps: StudioServerToastDeps): (status: StudioServerStatus | null) => void {
  let announced: Announced | null = null
  return (status) => {
    if (!status) return
    if (status.phase === 'running') {
      if (announced) deps.dismiss(STUDIO_SERVER_TOAST_ID)
      announced = null
      return
    }
    if (status.phase !== 'reconnecting' && status.phase !== 'stopped') return
    if (announced === status.phase) return
    announced = status.phase
    const words = copy.studioServer.studioServerToast
    deps.show({
      id: STUDIO_SERVER_TOAST_ID,
      tone: 'error',
      title: words.stopped,
      description: status.phase === 'reconnecting' ? words.restarting : words.didNotRestart,
      ...(status.phase === 'stopped' && status.reason ? { detail: status.reason } : {}),
      autoDismissMs: false,
      actions: [
        { id: 'retry', label: words.retry, primary: true, run: deps.retry },
        { id: 'open-log', label: words.openLog, run: deps.openLog },
      ],
    })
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
