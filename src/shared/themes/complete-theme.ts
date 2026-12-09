// The colours a theme may leave out, worked out from the seven that it must
// set, once and in plain colours, so that what the window applies is always a
// full set. The rules follow how the hand-made dark themes build their ramps:
// the hover, press and selection rungs step from the raised surface toward the
// strongest ink, the hairlines are that ink at a low opacity, and the accent's
// soft fills are the accent at a low opacity.
//
// What is still missing after this (the status tones, the diff and code
// colours, the terminal's sixteen colours and the drawer's shadow) is left to
// the stylesheet, which gives the design system's values for the theme's
// scheme. Every built-in theme already sets each colour worked out here, so
// this changes none of them; a test holds that.

import {
  REQUIRED_THEME_COLORS,
  type ThemeColorName,
  type ThemeColors,
  type ThemeFile,
} from '../../../packages/extension-sdk/src/content-themes'

type Rgba = { r: number; g: number; b: number; a: number }

function parseColor(value: string): Rgba | null {
  const hex = /^#([0-9a-f]{3,8})$/i.exec(value)
  if (hex) {
    let digits = hex[1]!
    if (digits.length === 3 || digits.length === 4) digits = [...digits].map((digit) => digit + digit).join('')
    if (digits.length !== 6 && digits.length !== 8) return null
    const channel = (index: number) => parseInt(digits.slice(index, index + 2), 16)
    return { r: channel(0), g: channel(2), b: channel(4), a: digits.length === 8 ? channel(6) / 255 : 1 }
  }
  const rgb = /^rgba?\(([^)]*)\)$/.exec(value)
  if (!rgb) return null
  const parts = rgb[1]!.split(',').map((part) => Number(part.trim()))
  if (parts.length < 3 || parts.some((part) => !Number.isFinite(part))) return null
  return { r: parts[0]!, g: parts[1]!, b: parts[2]!, a: parts[3] ?? 1 }
}

function format({ r, g, b, a }: Rgba): string {
  const channel = (value: number) => Math.round(Math.min(255, Math.max(0, value)))
  if (a >= 1) return `#${[r, g, b].map((value) => channel(value).toString(16).padStart(2, '0')).join('')}`
  return `rgba(${channel(r)}, ${channel(g)}, ${channel(b)}, ${Math.round(a * 100) / 100})`
}

/** `from` moved toward `to` by `amount` (0 to 1). */
function mix(from: string, to: string, amount: number): string {
  const a = parseColor(from)
  const b = parseColor(to)
  if (!a || !b) return from
  const step = (x: number, y: number) => x + (y - x) * amount
  return format({ r: step(a.r, b.r), g: step(a.g, b.g), b: step(a.b, b.b), a: step(a.a, b.a) })
}

function withAlpha(color: string, alpha: number): string {
  const parsed = parseColor(color)
  return parsed ? format({ ...parsed, a: alpha }) : color
}

function luminance(color: string): number {
  const parsed = parseColor(color)
  if (!parsed) return 0
  const linear = (value: number) => {
    const c = value / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(parsed.r) + 0.7152 * linear(parsed.g) + 0.0722 * linear(parsed.b)
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light! + 0.05) / (dark! + 0.05)
}

const DARK_INK = '#141418'
const WHITE = '#ffffff'

/** A theme with every colour that it left out worked out from the ones it set. */
export function completeTheme(theme: ThemeFile): ThemeFile {
  // Dark and Light set nothing: the stylesheet is the whole of them.
  if (REQUIRED_THEME_COLORS.some((name) => theme.colors[name] === undefined)) return theme
  const colors: ThemeColors = { ...theme.colors }
  const fill = (name: ThemeColorName, value: () => string) => {
    if (colors[name] === undefined) colors[name] = value()
  }
  const raised = colors.bgSurfaceRaised!
  const ink = colors.textStrong!
  const accent = colors.accent!
  fill('bgHover', () => mix(raised, ink, 0.08))
  fill('bgActive', () => mix(raised, ink, 0.14))
  fill('bgSelected', () => mix(raised, ink, 0.2))
  fill('bgSelectedResting', () => colors.bgActive!)
  fill('overlay', () =>
    theme.scheme === 'dark' ? withAlpha(mix(colors.bgApp!, '#000000', 0.4), 0.72) : withAlpha(ink, 0.32),
  )
  fill('textSubtle', () => mix(colors.textMuted!, colors.bgSurface!, 0.15))
  fill('textDisabled', () => mix(colors.textMuted!, colors.bgSurface!, 0.3))
  fill('textOnAccent', () => (contrast(accent, WHITE) >= contrast(accent, DARK_INK) ? WHITE : DARK_INK))
  fill('borderSubtle', () => withAlpha(ink, 0.07))
  fill('borderDefault', () => withAlpha(ink, 0.11))
  fill('borderStrong', () => withAlpha(ink, 0.18))
  fill('borderFocus', () => accent)
  fill('accentHover', () => mix(accent, ink, 0.15))
  fill('accentSoft', () => withAlpha(accent, 0.14))
  fill('accentSoftStrong', () => withAlpha(accent, 0.22))
  fill('toneAccent', () => accent)
  fill('toneAccentSoft', () => withAlpha(accent, 0.16))
  fill('scrollbarThumb', () => colors.bgHover!)
  fill('scrollbarThumbHover', () => colors.bgSelected!)
  fill('shimmerLow', () => withAlpha(ink, 0.03))
  fill('shimmerHigh', () => withAlpha(ink, 0.07))
  fill('terminalBg', () => colors.bgApp!)
  fill('terminalFg', () => ink)
  return { scheme: theme.scheme, colors }
}
