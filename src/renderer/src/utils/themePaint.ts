// What a theme paints on <html>: the id that `data-theme` carries, its scheme
// for `data-mode`, and the variables that its colours set. Dark and Light set
// no variables, because the stylesheet is the whole of them; every other theme
// sets its colours, completed, on top of the base for its scheme.
//
// The window keeps a copy of what it painted for each theme in use, under its
// own key in localStorage, and the boot script (public/boot-theme.js) paints
// that copy before the first frame. The copy is read back through the same
// check as a theme file, in the boot script and here.

import {
  THEME_COLOR_VARIABLES,
  THEME_COLOR_RE,
  THEME_SHADOW_RE,
  type ThemeScheme,
} from '../../../../packages/extension-sdk/src/content-themes'
import { builtInThemeScheme, isBuiltInTheme, type BuiltInTheme, type ResolvedAppTheme } from '../../../shared/app-theme'
import { BUILT_IN_THEME_FILES, themeVariables } from '../../../shared/themes/built-in-themes'
import { completeTheme } from '../../../shared/themes/complete-theme'
import { servedTheme, servedThemesAnswered } from './servedThemes'

export type ThemePaint = { theme: string; scheme: ThemeScheme; vars: Record<string, string> }

/** Every variable that a theme may set on <html>. */
export const THEME_VARIABLE_NAMES: readonly string[] = Object.values(THEME_COLOR_VARIABLES)

/** The key the copy is kept under. The boot script reads the same key. */
export const THEME_PAINT_KEY = 'builddog-theme-paint'

function builtInPaint(id: BuiltInTheme): ThemePaint {
  if (id === 'dark' || id === 'light') return { theme: id, scheme: builtInThemeScheme(id), vars: {} }
  const file = BUILT_IN_THEME_FILES[id]
  return { theme: id, scheme: file.scheme, vars: themeVariables(completeTheme(file).colors) }
}

const basePaint = (scheme: ThemeScheme): ThemePaint => ({ theme: scheme, scheme, vars: {} })

/**
 * What a theme paints now. An extension's theme paints its colours when the
 * window's server serves it. Before the server has answered, or while the
 * file is on its way, the window paints the copy it stored. Once the server
 * has answered without it, the window paints Dark or Light for the theme's
 * scheme, as far as the stored copy knows it.
 */
export function paintFor(resolved: ResolvedAppTheme): ThemePaint {
  if (isBuiltInTheme(resolved)) return builtInPaint(resolved)
  const served = servedTheme(resolved)
  if (served?.theme) return { theme: resolved, scheme: served.theme.scheme, vars: themeVariables(served.theme.colors) }
  const stored = storedPaint(resolved)
  const waiting = !servedThemesAnswered() || (served !== undefined && !served.settled)
  if (waiting && stored) return stored
  return basePaint(stored?.scheme ?? 'dark')
}

const SHADOW_VARIABLE = THEME_COLOR_VARIABLES.shadowDrawer

/** A stored copy, if it passes the check that a theme file passes. */
function checkedPaint(value: unknown): ThemePaint | null {
  if (typeof value !== 'object' || value === null) return null
  const { theme, scheme, vars } = value as Record<string, unknown>
  if (typeof theme !== 'string' || !/^[\w.-]{1,210}$/.test(theme)) return null
  if (scheme !== 'light' && scheme !== 'dark') return null
  if (typeof vars !== 'object' || vars === null) return null
  const out: Record<string, string> = {}
  for (const [name, raw] of Object.entries(vars)) {
    if (!THEME_VARIABLE_NAMES.includes(name) || typeof raw !== 'string') return null
    if (!(name === SHADOW_VARIABLE ? THEME_SHADOW_RE : THEME_COLOR_RE).test(raw)) return null
    out[name] = raw
  }
  return { theme, scheme, vars: out }
}

/** The copy stored for a theme, checked, or null. */
export function storedPaint(id: string): ThemePaint | null {
  try {
    const stored = JSON.parse(window.localStorage.getItem(THEME_PAINT_KEY) ?? 'null') as unknown
    if (typeof stored !== 'object' || stored === null) return null
    return checkedPaint((stored as Record<string, unknown>)[id])
  } catch {
    return null
  }
}

/** Keep these copies, by the theme each was chosen as, in place of the ones before. */
export function rememberPaints(paints: ReadonlyArray<readonly [string, ThemePaint]>): void {
  try {
    window.localStorage.setItem(THEME_PAINT_KEY, JSON.stringify(Object.fromEntries(paints)))
  } catch {
    // A full or unavailable storage costs only the next start's first frame.
  }
}
