import { useEffect, useState } from 'react'

import type { SharedPlaceRevoke } from '../../../../packages/studio-protocol/src/public'
import { followSharedPlaces, readRevokes, readSharedPlaces, type WindowSharedPlaces } from '../studio/sharedPlaces'

/**
 * The shared list of places on the window's server, read once and followed
 * while the component is shown. Null until it is read, and where the server
 * does not serve it.
 */
export function useSharedPlaces(): WindowSharedPlaces | null {
  const [state, setState] = useState<WindowSharedPlaces | null>(null)
  useEffect(() => {
    let alive = true
    let self: WindowSharedPlaces['self'] | null = null
    void readSharedPlaces()
      .then((read) => {
        if (!alive || !read) return
        self = read.self
        // A push that landed first is newer than this answer.
        setState((current) => current ?? read)
      })
      .catch(() => undefined)
    const stop = followSharedPlaces((shared, answeredBy) => {
      // A read after the connection came back names the server, for when the first read failed.
      if (answeredBy) self = answeredBy
      if (alive && self) setState({ shared, self })
    })
    return () => {
      alive = false
      stop()
    }
  }, [])
  return state
}

/** The revokes written on the window's server, read again each time the shared list moves. */
export function useRevokes(): SharedPlaceRevoke[] {
  const [revokes, setRevokes] = useState<SharedPlaceRevoke[]>([])
  useEffect(() => {
    let alive = true
    const read = () =>
      void readRevokes()
        .then((next) => {
          if (alive) setRevokes(next)
        })
        .catch(() => undefined)
    read()
    const stop = followSharedPlaces(read)
    return () => {
      alive = false
      stop()
    }
  }, [])
  return revokes
}
