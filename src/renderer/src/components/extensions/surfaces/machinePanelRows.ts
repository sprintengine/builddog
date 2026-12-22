import { useEffect, useMemo, useState } from 'react'

import type { ExtensionContributionsResult } from '../../../../../../packages/studio-protocol/src/extensions-types'
import { extensionGlyph } from '../../../modules/extension-glyphs'
import { backoffDelayMs } from '../../../../../shared/exponentialBackoff'
import { clientSupports } from '../../../clientCapabilities'
import { environmentRefusal, holdEnvironmentStudio, type EnvironmentHold } from '../../../studio/environmentStudio'
import type { ExtensionPanelRow } from '../../workspace/pane/paneKinds'

// The panels that a pane's "+" menu offers when the pane's chat is on another
// machine: that machine's panels, read from its own `extension.contributions`.
// A surface panel is drawn from what that machine's worker sends. A panel that
// draws its own page is drawn in a frame from that machine's Studio, so it is
// offered only where the window stages frames in its shell. A pane whose chat
// is this window's own lists this window's panels (extensionPanelRows.ts).

/** The panels in what a machine's extensions contribute, as the "+" menu offers them. */
export function surfacePanelRowsOf(result: ExtensionContributionsResult, frames = false): ExtensionPanelRow[] {
  return result.extensions.flatMap((extension) =>
    (extension.extension.contributes.panels ?? [])
      .filter((panel) => frames || panel.ui === 'surface')
      .map((panel) => ({
        key: extension.id,
        panel: panel.id,
        title: panel.title,
        Glyph: extensionGlyph(panel.icon),
        elsewhere: true as const,
      })),
  )
}

/**
 * Follow what the extensions of the machine that `environment` names
 * contribute, less those switched off there. `deliver` hears it at once and
 * again whenever what is installed or switched on there changes, and nothing
 * while that machine cannot be reached. Returns what stops following it.
 *
 * A connection that was open once is made again by its own client. One that
 * never opened is over for good, so it is taken again here, after a wait: the
 * first start after an update puts the new server into a WSL distribution, and
 * that can take longer than the window's first ask waits.
 */
export function followMachineContributions(
  environment: { route: string; name: string },
  deliver: (contributions: ExtensionContributionsResult) => void,
  hold: typeof holdEnvironmentStudio = holdEnvironmentStudio,
): () => void {
  let ended = false
  let letGo: () => void = () => undefined
  let retry: ReturnType<typeof setTimeout> | null = null
  let failures = 0
  const take = (): void => {
    const held = hold(environment)
    letGo = followHold(held, deliver)
    held.client.catch((error: unknown) => {
      if (ended) return
      letGo()
      letGo = () => undefined
      // A machine that refuses this window or speaks another protocol would only refuse it again.
      if (environmentRefusal(environment, error).kind !== 'unavailable') return
      retry = setTimeout(take, backoffDelayMs(failures++, RETRY_BACKOFF) ?? RETRY_BACKOFF.maxMs)
    })
  }
  take()
  return () => {
    ended = true
    if (retry) clearTimeout(retry)
    letGo()
  }
}

/** The waits before a connection that never opened is taken again. */
const RETRY_BACKOFF = { baseMs: 1_000, maxMs: 30_000 }

/** Follow a machine's contributions over one connection to it, until released. */
function followHold(held: EnvironmentHold, deliver: (contributions: ExtensionContributionsResult) => void): () => void {
  let ended = false
  let stop: (() => void) | null = null
  const read = (): void => {
    held.client
      .then((studio) =>
        Promise.all([studio.request('extension.contributions', {}), studio.request('extension.list', {})]),
      )
      .then(
        ([result, listed]) => {
          // What an extension adds is listed while it is switched off there, but none of it runs.
          const off = new Set(listed.modules.filter((module) => module.enabled === false).map((module) => module.id))
          const on = result.extensions.filter((extension) => !off.has(extension.id))
          if (!ended) deliver({ ...result, extensions: on })
        },
        () => undefined,
      )
  }
  read()
  // What is installed there changes while the window watches: a chat's
  // container is given the desktop's extensions each time it starts, and an
  // agent installs one on a WSL or SSH server. A change made while the
  // connection was away is never pushed, so an opened connection reads again.
  held.client.then(
    (studio) => {
      if (!ended) stop = studio.subscribe('extension.changed', {}, { onPayload: read })
    },
    () => undefined,
  )
  const unwatch = held.onState((state) => {
    if (state === 'open') read()
  })
  return () => {
    ended = true
    stop?.()
    unwatch()
    held.release()
  }
}

/**
 * What the extensions of the machine that `environment` names contribute,
 * less those switched off there; null for a chat that is this window's own.
 * Nothing while it is read, and when that machine cannot be reached.
 */
export function useMachineContributions(
  environment: { route: string; name: string } | null,
): ExtensionContributionsResult | null {
  const route = environment?.route ?? null
  const name = environment?.name ?? null
  const [contributions, setContributions] = useState<ExtensionContributionsResult>(NOTHING)
  useEffect(() => {
    setContributions(NOTHING)
    if (route === null || name === null) return
    return followMachineContributions({ route, name }, setContributions)
  }, [route, name])
  return route === null ? null : contributions
}

const NOTHING: ExtensionContributionsResult = { extensions: [], failures: {} }

/** The panels of the machine that `environment` names, as the "+" menu offers them; null for this window's own chat. */
export function useMachineSurfacePanelRows(
  environment: { route: string; name: string } | null,
): ExtensionPanelRow[] | null {
  const contributions = useMachineContributions(environment)
  return useMemo(
    () => (contributions ? surfacePanelRowsOf(contributions, clientSupports('extension-frame-staging')) : null),
    [contributions],
  )
}
