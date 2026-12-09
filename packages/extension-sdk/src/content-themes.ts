// A theme: one JSON file of BuildDog's own colour names, which an extension
// contributes (`contributes.themes`) and which BuildDog's own themes are made
// of too. It holds a scheme, `light` or `dark`, and colours:
//
//   { "scheme": "dark", "colors": { "bgApp": "#181824", "accent": "#7cb4fc", ... } }
//
// A theme is data and never code. The file is parsed as JSON and never read as
// a stylesheet. Only the names below become variable names, so a theme cannot
// reach fonts, sizes or any other property. Every value must be a plain colour
// (`#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, or `rgb()` and `rgba()` with
// numbers), and `shadowDrawer` alone takes a short shadow made of lengths and
// such colours. Nothing in a value can load or run anything: there is no
// `url(`, no `var(`, and no `;`, `}` or `\`. The same check runs in the
// author's tools, at install, each time BuildDog serves the file, in the
// window before it applies a theme, and in the window's boot script before it
// paints the copy that it stored. Pure (no Node or DOM APIs).

import type { ManifestIssue } from './manifest-schema.js'

/** The largest theme file BuildDog reads. */
export const THEME_MAX_BYTES = 64 * 1024

export type ThemeScheme = 'light' | 'dark'

/** Every colour a theme may set, and the variable on the window's root element that it sets. */
export const THEME_COLOR_VARIABLES = {
  bgApp: '--bg-app',
  bgSurface: '--bg-surface',
  bgSurfaceRaised: '--bg-surface-raised',
  bgHover: '--bg-hover',
  bgActive: '--bg-active',
  bgSelected: '--bg-selected',
  bgSelectedResting: '--bg-selected-resting',
  overlay: '--surface-overlay-backdrop',
  textStrong: '--text-strong',
  textDefault: '--text-default',
  textMuted: '--text-muted',
  textSubtle: '--text-subtle',
  textDisabled: '--text-disabled',
  textOnAccent: '--text-on-accent',
  borderSubtle: '--border-subtle',
  borderDefault: '--border-default',
  borderStrong: '--border-strong',
  borderFocus: '--border-focus',
  accent: '--accent-primary',
  accentHover: '--accent-primary-hover',
  accentSoft: '--accent-primary-soft',
  accentSoftStrong: '--accent-primary-soft-strong',
  toneNeutral: '--tone-neutral',
  toneAccent: '--tone-accent',
  toneGood: '--tone-good',
  toneWarn: '--tone-warn',
  toneError: '--tone-error',
  toneErrorInk: '--tone-error-ink',
  toneNeutralSoft: '--tone-neutral-soft',
  toneAccentSoft: '--tone-accent-soft',
  toneGoodSoft: '--tone-good-soft',
  toneWarnSoft: '--tone-warn-soft',
  toneErrorSoft: '--tone-error-soft',
  diffAdded: '--sem-color-diff-added',
  diffRemoved: '--sem-color-diff-removed',
  syntaxForeground: '--sem-syntax-foreground',
  syntaxComment: '--sem-syntax-comment',
  syntaxKeyword: '--sem-syntax-keyword',
  syntaxString: '--sem-syntax-string',
  syntaxNumber: '--sem-syntax-number',
  syntaxFunction: '--sem-syntax-function',
  syntaxType: '--sem-syntax-type',
  scrollbarThumb: '--scrollbar-thumb',
  scrollbarThumbHover: '--scrollbar-thumb-hover',
  shimmerLow: '--skeleton-shimmer-low',
  shimmerHigh: '--skeleton-shimmer-high',
  terminalBg: '--terminal-bg',
  terminalFg: '--terminal-fg',
  terminalAnsiBlack: '--terminal-ansi-black',
  terminalAnsiRed: '--terminal-ansi-red',
  terminalAnsiGreen: '--terminal-ansi-green',
  terminalAnsiYellow: '--terminal-ansi-yellow',
  terminalAnsiBlue: '--terminal-ansi-blue',
  terminalAnsiMagenta: '--terminal-ansi-magenta',
  terminalAnsiCyan: '--terminal-ansi-cyan',
  terminalAnsiWhite: '--terminal-ansi-white',
  terminalAnsiBrightBlack: '--terminal-ansi-bright-black',
  terminalAnsiBrightRed: '--terminal-ansi-bright-red',
  terminalAnsiBrightGreen: '--terminal-ansi-bright-green',
  terminalAnsiBrightYellow: '--terminal-ansi-bright-yellow',
  terminalAnsiBrightBlue: '--terminal-ansi-bright-blue',
  terminalAnsiBrightMagenta: '--terminal-ansi-bright-magenta',
  terminalAnsiBrightCyan: '--terminal-ansi-bright-cyan',
  terminalAnsiBrightWhite: '--terminal-ansi-bright-white',
  shadowDrawer: '--shadow-drawer',
  // The colour of fine diagonal lines drawn over the app rail and the chat
  // list, and nowhere else. A theme that leaves it out has no lines there.
  sideLines: '--side-lines',
} as const

export type ThemeColorName = keyof typeof THEME_COLOR_VARIABLES

/** The colours every theme sets. Most of the rest are worked out from these when a theme leaves them out. */
export const REQUIRED_THEME_COLORS = [
  'bgApp',
  'bgSurface',
  'bgSurfaceRaised',
  'textStrong',
  'textDefault',
  'textMuted',
  'accent',
] as const satisfies readonly ThemeColorName[]

export type ThemeColors = Partial<Record<ThemeColorName, string>>

export type ThemeFile = { scheme: ThemeScheme; colors: ThemeColors }

export type ThemeResult = { ok: true; theme: ThemeFile } | { ok: false; issues: ManifestIssue[] }

const BYTE = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)'
const ALPHA = '(?:0|1|0?\\.\\d{1,4}|1\\.0{1,4})'
const COLOR = `(?:#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|rgb\\(\\s*${BYTE}\\s*,\\s*${BYTE}\\s*,\\s*${BYTE}\\s*\\)|rgba\\(\\s*${BYTE}\\s*,\\s*${BYTE}\\s*,\\s*${BYTE}\\s*,\\s*${ALPHA}\\s*\\))`
const LENGTH = '(?:0|-?\\d{1,3}(?:\\.\\d{1,2})?px)'
const SHADOW_LAYER = `(?:inset\\s+)?${LENGTH}(?:\\s+${LENGTH}){1,3}\\s+${COLOR}`

/** A plain colour: hex, or `rgb()` and `rgba()` with numbers. */
export const THEME_COLOR_RE = new RegExp(`^${COLOR}$`)
/** A shadow of at most four layers, each lengths and a plain colour. */
export const THEME_SHADOW_RE = new RegExp(`^${SHADOW_LAYER}(?:\\s*,\\s*${SHADOW_LAYER}){0,3}$`)

/** Whether a value may be set for this colour name. */
export function isThemeColorValue(name: ThemeColorName, value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 200) return false
  return name === 'shadowDrawer' ? THEME_SHADOW_RE.test(value) : THEME_COLOR_RE.test(value)
}

export function isThemeColorName(name: string): name is ThemeColorName {
  return Object.prototype.hasOwnProperty.call(THEME_COLOR_VARIABLES, name)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Check a theme that has already been parsed from JSON. */
export function validateThemeFile(value: unknown): ThemeResult {
  if (!isRecord(value)) return { ok: false, issues: [{ path: '', message: 'must be an object.' }] }
  const issues: ManifestIssue[] = []
  for (const key of Object.keys(value))
    if (key !== 'scheme' && key !== 'colors' && key !== '$schema')
      issues.push({ path: key, message: 'is not a theme field: a theme holds scheme and colors.' })
  const scheme = value.scheme
  if (scheme !== 'light' && scheme !== 'dark') issues.push({ path: 'scheme', message: 'must be "light" or "dark".' })
  const colors: ThemeColors = {}
  if (!isRecord(value.colors)) issues.push({ path: 'colors', message: 'must be an object of colour names.' })
  else {
    for (const [name, raw] of Object.entries(value.colors)) {
      const at = `colors.${name}`
      if (!isThemeColorName(name)) issues.push({ path: at, message: 'is not one of the colour names a theme sets.' })
      else if (!isThemeColorValue(name, raw))
        issues.push({
          path: at,
          message:
            name === 'shadowDrawer'
              ? 'must be a shadow of lengths in px and a hex or rgba() colour.'
              : 'must be a hex colour or rgb() or rgba() with numbers.',
        })
      else colors[name] = raw
    }
    for (const name of REQUIRED_THEME_COLORS)
      if (!(name in value.colors)) issues.push({ path: `colors.${name}`, message: 'is required.' })
  }
  if (issues.length > 0) return { ok: false, issues }
  return { ok: true, theme: { scheme: scheme as ThemeScheme, colors } }
}

/** Parse and check a theme file's text. */
export function parseThemeFile(source: string): ThemeResult {
  if (source.length > THEME_MAX_BYTES)
    return { ok: false, issues: [{ path: '', message: `is larger than ${THEME_MAX_BYTES / 1024} KiB.` }] }
  let value: unknown
  try {
    value = JSON.parse(source) as unknown
  } catch (error) {
    return {
      ok: false,
      issues: [{ path: '', message: `is not JSON: ${error instanceof Error ? error.message : 'parse error'}.` }],
    }
  }
  return validateThemeFile(value)
}
