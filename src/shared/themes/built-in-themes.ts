// The built-in themes that are files: every one but Dark and Light. Dark and
// Light are the stylesheet's two bases (src/renderer/src/assets/index.css), so
// they set no colours of their own, and every other theme is a set of colours
// on top of the base for its scheme. A built-in file has the same form as a
// theme that an extension contributes, and it is checked by the same parser in
// its test.

import {
  THEME_COLOR_VARIABLES,
  type ThemeColorName,
  type ThemeColors,
  type ThemeFile,
} from '../../../packages/extension-sdk/src/content-themes'
import builddogDark from './builddog-dark.json'
import builddogLight from './builddog-light.json'
import catppuccinLatte from './catppuccin-latte.json'
import catppuccinMocha from './catppuccin-mocha.json'
import dracula from './dracula.json'
import herbarium from './herbarium.json'
import nord from './nord.json'
import paper from './paper.json'
import sage from './sage.json'
import slate from './slate.json'
import tokyoNight from './tokyo-night.json'
import vellum from './vellum.json'

export const BASE_THEMES = { dark: { scheme: 'dark', colors: {} }, light: { scheme: 'light', colors: {} } } as const

export const BUILT_IN_THEME_FILES = {
  'builddog-light': builddogLight as ThemeFile,
  'builddog-dark': builddogDark as ThemeFile,
  paper: paper as ThemeFile,
  vellum: vellum as ThemeFile,
  herbarium: herbarium as ThemeFile,
  slate: slate as ThemeFile,
  sage: sage as ThemeFile,
  'tokyo-night': tokyoNight as ThemeFile,
  nord: nord as ThemeFile,
  dracula: dracula as ThemeFile,
  'catppuccin-mocha': catppuccinMocha as ThemeFile,
  'catppuccin-latte': catppuccinLatte as ThemeFile,
} as const satisfies Record<string, ThemeFile>

/** The variables that a theme's colours set on the window's root element. */
export function themeVariables(colors: ThemeColors): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(colors))
    if (value !== undefined) out[THEME_COLOR_VARIABLES[name as ThemeColorName]] = value
  return out
}
