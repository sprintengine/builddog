import type { StudioClient } from '../../../../packages/client-runtime/src/public'
import type { EnvironmentHold } from './environmentStudio'

/**
 * Follow something on a held connection, from when it opens until the returned
 * call. The client follows it again by itself on each new connection, but what
 * changed while it was down is never pushed: `onReopen` is called each time
 * that the connection is back.
 */
export function followOnHold(
  hold: EnvironmentHold,
  follow: (client: StudioClient) => (() => void) | null,
  onReopen?: () => void,
): () => void {
  let ended = false
  let stop: (() => void) | null = null
  hold.client.then(
    (client) => {
      if (!ended) stop = follow(client)
    },
    () => undefined,
  )
  let down = false
  const unwatch = hold.onState((state) => {
    if (state !== 'open') down = true
    else if (down) {
      down = false
      onReopen?.()
    }
  })
  return () => {
    ended = true
    stop?.()
    unwatch()
  }
}
