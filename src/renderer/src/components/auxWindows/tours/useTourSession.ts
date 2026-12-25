import { useCallback, useEffect, useRef, useState } from 'react'

import type { LiveTour, TourSummary } from '../../../../../shared/tours/tour-types'

/**
 * One tour, kept current.
 *
 * Re-read when main says the tour changed (an agent's update, a question's
 * state, a playback report from another viewer) and when `treeRevision` ticks —
 * a working-tree tour's steps are re-found against the files on every read, so
 * a save under the viewer is what turns a step `moved`.
 */
export function useTourSession(
  workspaceId: string | null,
  tourId: string | null,
  treeRevision: number,
): LiveTour | null {
  const [tour, setTour] = useState<LiveTour | null>(null)
  const seqRef = useRef(0)

  const load = useCallback(() => {
    seqRef.current += 1
    const token = seqRef.current
    if (!workspaceId || !tourId) {
      setTour(null)
      return
    }
    // A tour that cannot be read is not shown.
    const land = (next: LiveTour | null): void => {
      if (seqRef.current === token) setTour(next)
    }
    void window.api.tourRead(workspaceId, tourId).then(
      (result) => land(result.ok ? result.value : null),
      () => land(null),
    )
  }, [workspaceId, tourId])

  useEffect(() => {
    load()
  }, [load, treeRevision])

  useEffect(() => {
    if (!tourId) return
    return window.api.onTourChanged((event) => {
      if (event.tourId === tourId) load()
    })
  }, [tourId, load])

  return tour
}

/** The workspace's recent tours, read when asked for (the menu opening) and kept fresh while shown. */
export function useRecentTours(workspaceId: string | null, enabled: boolean): TourSummary[] {
  const [tours, setTours] = useState<TourSummary[]>([])
  useEffect(() => {
    if (!workspaceId || !enabled) return
    let live = true
    const read = (): void => {
      void window.api.tourList(workspaceId).then((next) => {
        if (live) setTours(next)
      })
    }
    read()
    const off = window.api.onTourChanged((event) => {
      if (event.workspaceId === workspaceId) read()
    })
    return () => {
      live = false
      off()
    }
  }, [workspaceId, enabled])
  return tours
}
