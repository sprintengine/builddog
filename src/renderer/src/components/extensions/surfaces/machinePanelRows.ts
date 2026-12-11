import { useEffect, useState } from 'react'

import type { ExtensionContributionsResult } from '../../../../../../packages/studio-protocol/src/extensions-types'
import { extensionGlyph } from '../../../modules/extension-glyphs'
import { holdEnvironmentStudio } from '../../../studio/environmentStudio'
import type { ExtensionPanelRow } from '../../workspace/pane/paneKinds'

// The panels that a pane's "+" menu offers when the pane's chat is on another
// machine: that machine's surface panels, read from its own
// `extension.contributions`. Only a surface panel can be drawn there from
// here, since its extension's code runs on that machine and none of it in
// this window. A pane whose chat is this window's own lists this window's
// panels (extensionPanelRows.ts).

/** The surface panels in what a machine's extensions contribute, as the "+" menu offers them. */
export function surfacePanelRowsOf(result: ExtensionContributionsResult): ExtensionPanelRow[] {
  return result.extensions.flatMap((extension) =>
    (extension.extension.contributes.panels ?? [])
      .filter((panel) => panel.ui === 'surface')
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
 * The surface panels of the machine that `environment` names that are
 * switched on there, read again whenever what is installed or switched on
 * there changes; null for a pane whose chat is
 * this window's own. Empty while they are read, and when that machine cannot
 * be reached.
 */
export function useMachineSurfacePanelRows(
  environment: { route: string; name: string } | null,
): ExtensionPanelRow[] | null {
  const route = environment?.route ?? null
  const name = environment?.name ?? null
  const [rows, setRows] = useState<ExtensionPanelRow[]>([])
  useEffect(() => {
    setRows([])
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
            if (!ended) setRows(surfacePanelRowsOf(result).filter((row) => !off.has(row.key)))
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
  return route === null ? null : rows
}
