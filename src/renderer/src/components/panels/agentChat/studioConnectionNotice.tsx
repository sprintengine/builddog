// What a chat on the Studio protocol says while the Studio that holds it is
// out of reach: the window's own, or, for a chat another environment holds
// (an SSH machine's, a WSL distribution's), that environment, as the
// environment list says it stands. The transcript stays drawn from what the
// window holds, and this row in the composer tray says, in words, that the
// connection is being made again and what becomes of a message sent
// meanwhile, so a quiet chat never reads as a stuck one. A short drop says
// nothing: the row waits until the client has tried a few times by itself
// (`useLasting.ts`), since most drops are over well before then.

import React, { useSyncExternalStore } from 'react'

import { Spinner } from '../../ui'
import { watchWindowStudio, windowStudioState, type WindowStudioState } from '../../../studio/windowStudioClient'
import { environmentReachWords, useEnvironmentAway, useEnvironmentReach } from '../../../hooks/useEnvironmentReach'
import { useEnvironmentMachineName } from '../../../hooks/useMachineIdentity'
import { CONNECTION_QUIET_MS, useLasting } from '../../../hooks/useLasting'
import { ComposerTrayRow } from './composerTray'
import { copy } from '../../../../../shared/copy'

/** How long a dropped connection goes unmentioned, so a short drop does not flicker a row. */
export const STUDIO_RECONNECT_GRACE_MS = CONNECTION_QUIET_MS

const noWatch = () => () => undefined

/** The window's connection to Studio, or null for a page that reaches no Studio (a test's bare api). */
export function useWindowStudioConnection(): WindowStudioState | null {
  const api =
    typeof window !== 'undefined' && typeof window.api?.studioWindowTicket === 'function'
      ? (window.api as object)
      : null
  return useSyncExternalStore(
    api ? (listener) => watchWindowStudio(api, listener) : noWatch,
    () => (api ? windowStudioState(api) : null),
    () => null,
  )
}

/** The words a state is told in, or null when there is nothing to say. */
export function studioConnectionWords(state: WindowStudioState | null): string | null {
  switch (state) {
    case 'reconnecting':
      return copy.panels.agentChat.studioConnectionNotice.reconnecting
    // Neither tries again by itself: the window's next use of the chat does.
    case 'parked':
      return copy.panels.agentChat.studioConnectionNotice.lostConnection
    case 'unavailable':
      return copy.panels.agentChat.studioConnectionNotice.couldNotReach
    default:
      return null
  }
}

export const StudioConnectionNotice = React.memo(function StudioConnectionNotice({
  graceMs = STUDIO_RECONNECT_GRACE_MS,
  environment = null,
}: {
  graceMs?: number
  /**
   * The environment the chat runs in, where it is not the window's own Studio
   * (`ChatEnvironment`): its route, and what it is called.
   */
  environment?: { route: string | null; label: string | null } | null
}) {
  const state = useWindowStudioConnection()
  const route = environment?.route ?? null
  const label = environment?.label ?? null
  const reach = useEnvironmentReach(route, label)
  const away = useEnvironmentAway(route, label)
  // The name the person gave the machine, where they gave one.
  const chosen = useEnvironmentMachineName(route ? { route, name: label ?? route } : null)
  const words = route
    ? environmentReachWords(reach && chosen ? { ...reach, name: chosen } : reach, away, chosen || label || route)
    : studioConnectionWords(state)
  const reconnecting = route
    ? reach === null || reach.kind === 'up' || reach.kind === 'connecting' || reach.kind === 'container-starting'
    : state === 'reconnecting'
  // Whether the connection has been down for longer than a short drop.
  const lasting = useLasting(words !== null, graceMs)
  if (!words || !lasting) return null
  return (
    <ComposerTrayRow tone="warn" glyph={reconnecting ? <Spinner /> : undefined}>
      {words}
    </ComposerTrayRow>
  )
})
