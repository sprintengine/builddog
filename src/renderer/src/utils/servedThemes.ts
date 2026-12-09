// The themes that the window's own server serves (`contributes.themes`), for
// the picker and for painting. Each one's file is fetched from the server
// (`extension.content`), which read and checked it, and is checked again here
// before the window keeps it: the same parser as everywhere else, so a theme
// is only ever names on the fixed list and plain colours.
//
// `answered` says whether the server has listed its extensions since the
// window started. Until it has, a chosen extension theme is painted from the
// window's stored copy; once it has, a theme it does not serve (removed,
// switched off, waiting for approval) is painted as Dark or Light for its
// scheme, and the choice is kept.

import type { ExtensionThemeContribution } from '../../../shared/modules/third-party-manifest'
import { extensionThemeId, type ExtensionThemeId } from '../../../shared/app-theme'
import { completeTheme } from '../../../shared/themes/complete-theme'
import { validateThemeFile, type ThemeFile } from '../../../../packages/extension-sdk/src/content-themes'
import { extensionsApi } from '../studio/extensions'

export type ServedTheme = {
  id: ExtensionThemeId
  name: string
  /** Null while it is being fetched, and when the server refused it or it failed the check. */
  theme: ThemeFile | null
  settled: boolean
}

let themes: ReadonlyMap<ExtensionThemeId, ServedTheme> = new Map()
let answered = false
let generation = 0
let version = 0
const listeners = new Set<() => void>()

function changed(): void {
  version += 1
  for (const listener of [...listeners]) listener()
}

/** Changes whenever what is served, or what arrived of it, changes. */
export function servedThemesVersion(): number {
  return version
}

export function subscribeServedThemes(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Whether the server has listed what it serves since the window started. */
export function servedThemesAnswered(): boolean {
  return answered
}

export function servedTheme(id: string): ServedTheme | undefined {
  return themes.get(id as ExtensionThemeId)
}

/** Every served theme whose file arrived and passed the check, in name order. */
export function readyServedThemes(): ServedTheme[] {
  return [...themes.values()].filter((entry) => entry.theme !== null).sort((a, b) => a.name.localeCompare(b.name))
}

// Null when the server refuses it (switched off, waiting for approval) or it
// fails the check: the window then paints the base for the theme's scheme.
async function fetchTheme(extensionId: string, themeId: string): Promise<ThemeFile | null> {
  try {
    const content = await extensionsApi.extensionContent({ moduleId: extensionId, kind: 'theme', id: themeId })
    if (content.kind !== 'theme') return null
    const checked = validateThemeFile({ scheme: content.scheme, colors: content.colors })
    return checked.ok ? completeTheme(checked.theme) : null
  } catch {
    return null
  }
}

/** The themes the served extensions contribute, replacing the last list, each fetched now. */
export function setServedThemes(
  served: ReadonlyArray<{ extensionId: string; themes: readonly ExtensionThemeContribution[] }>,
  isEnabled: (extensionId: string) => boolean = () => true,
): void {
  generation += 1
  const mine = generation
  const next = new Map<ExtensionThemeId, ServedTheme>()
  const fetches: Array<Promise<void>> = []
  for (const { extensionId, themes: declared } of served) {
    if (!isEnabled(extensionId)) continue
    for (const contribution of declared) {
      const id = extensionThemeId(extensionId, contribution.id)
      next.set(id, { id, name: contribution.name, theme: null, settled: false })
      fetches.push(
        fetchTheme(extensionId, contribution.id).then((theme) => {
          if (mine !== generation) return
          const entry = themes.get(id)
          if (!entry) return
          themes = new Map(themes).set(id, { ...entry, theme, settled: true })
          changed()
        }),
      )
    }
  }
  themes = next
  answered = true
  changed()
  void Promise.all(fetches)
}
