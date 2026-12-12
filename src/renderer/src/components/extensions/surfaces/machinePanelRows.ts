import { useEffect, useMemo, useState } from 'react'

import type { ExtensionContributionsResult } from '../../../../../../packages/studio-protocol/src/extensions-types'
import { extensionGlyph } from '../../../modules/extension-glyphs'
import { clientSupports } from '../../../clientCapabilities'
import { holdEnvironmentStudio } from '../../../studio/environmentStudio'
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
 * What the extensions of the machine that `environment` names contribute,
 * less those switched off there, read again whenever what is installed or
 * switched on there changes; null for a chat that is this window's own.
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
    let ended = false
    let stop: (() => void) | null = null
    const hold = holdEnvironmentStudio({ route, name })
    const read = (): void => {
      hold.client
        .then((studio) =>
          Promise.all([studio.request('extension.contributions', {}), studio.request('extension.list', {})]),
        )
        .then(
          ([result, listed]) => {
            // What an extension adds is listed while it is switched off there, but none of it runs.
            const off = new Set(listed.modules.filter((module) => module.enabled === false).map((module) => module.id))
            const on = result.extensions.filter((extension) => !off.has(extension.id))
            if (!ended) setContributions({ ...result, extensions: on })
          },
          () => undefined,
        )
    }
    read()
    // A chat's container is given the desktop's extensions each time it
    // starts, so the menu follows what changes there. A change made while the
    // connection was away is never pushed, so an opened connection reads again.
    hold.client.then(
      (studio) => {
        if (!ended) stop = studio.subscribe('extension.changed', {}, { onPayload: read })
      },
      () => undefined,
    )
    const unwatch = hold.onState((state) => {
      if (state === 'open') read()
    })
    return () => {
      ended = true
      stop?.()
      unwatch()
      hold.release()
    }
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
