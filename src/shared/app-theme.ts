// Single source of truth for the JavaScript side of the theme system.
//
// Dark and Light are the stylesheet's two bases (`src/renderer/src/assets/
// index.css`: the bare `:root` block, and the `:root[data-mode="light"]`
// block). Every other theme is a file of colours on top of the base for its
// scheme: the built-in ones in `src/shared/themes/<id>.json`, and the ones that
// extensions contribute. The window sets a theme's colours as variables on
// <html> (applyThemeColors in hooks/useAppTheme.ts), and the boot script paints
// a stored copy of them before the first frame.
//
// The catalogue was cut to eleven on 2026-09-06 (owner): a picker of nineteen
// read as a wall, and the themes that went were the ones nobody could tell
// apart from a neighbour. It has since grown to fifteen (2026-10-13) with four
// community palettes people ask for by name — Nord, Dracula, and Catppuccin's
// Mocha and Latte — each distinct from every theme beside it and recognisable
// on sight; the ruling still stands for anything that is not. Rose Pine,
// Lantern and Herbarium Dark were removed on 2026-12-08 (owner), which leaves
// twelve. A stored setting that still names one of them falls back to the
// default through isAppTheme and normalizeSystemTheme below. BuildDog Light
// and BuildDog Dark, the brand's own, were added on 2026-12-09, which makes
// fourteen.
//
// Adding a new built-in theme:
//   1. Add its file to src/shared/themes/ and to BUILT_IN_THEME_FILES.
//   2. Add a row to APP_THEMES below, with its name in the copy catalogue.
// Its scheme and its swatch come from the file.

import { copy } from './copy'
import { BUILT_IN_THEME_FILES } from './themes/built-in-themes'

export type BuiltInTheme =
  | 'dark'
  | 'light'
  | 'builddog-light'
  | 'builddog-dark'
  | 'paper'
  | 'vellum'
  | 'herbarium'
  | 'slate'
  | 'sage'
  | 'tokyo-night'
  | 'nord'
  | 'dracula'
  | 'catppuccin-mocha'
  | 'catppuccin-latte'

// A theme that an extension contributes, as the window's server serves it:
// `ext.<install key>.<theme id>`, the pattern that contributed syntaxes use.
export type ExtensionThemeId = `ext.${string}`

// The concrete themes a person can choose. `system` is a user preference that
// resolves to one of these at mount time.
export type ResolvedAppTheme = BuiltInTheme | ExtensionThemeId

export type AppTheme = 'system' | ResolvedAppTheme

export type ColorScheme = 'light' | 'dark'

// Swatch tuple for the visual picker thumbnail: the theme's canvas, its two
// card surfaces, its accent and its strongest ink. The picker paints every
// theme while the document wears one of them, so it cannot read the others off
// :root.
export type ThemeSwatches = {
  bgApp: string
  bgSurface: string
  bgSurfaceRaised: string
  accent: string
  textStrong: string
}

type AppThemeDescriptor = {
  id: AppTheme
  label: string
  // null for the `system` row (the user preference that defers to OS); the
  // resolved theme id otherwise.
  resolved: BuiltInTheme | null
  // Omitted on the `system` row, which renders an OS-monitor glyph instead.
  scheme?: ColorScheme
  swatches?: ThemeSwatches
}

type FileTheme = keyof typeof BUILT_IN_THEME_FILES

function fromFile(id: FileTheme, label: string): AppThemeDescriptor {
  const { scheme, colors } = BUILT_IN_THEME_FILES[id]
  return {
    id,
    label,
    resolved: id,
    scheme,
    swatches: {
      bgApp: colors.bgApp!,
      bgSurface: colors.bgSurface!,
      bgSurfaceRaised: colors.bgSurfaceRaised!,
      accent: colors.accent!,
      textStrong: colors.textStrong!,
    },
  }
}

export const APP_THEMES: readonly AppThemeDescriptor[] = [
  { id: 'system', label: copy.shared.appTheme.matchSystem, resolved: null },
  // BuildDog's own two, first after Match system: the brand's cream, ink and
  // orange, over a painting (`--painting` in the window's stylesheet).
  fromFile('builddog-light', copy.shared.appTheme.buildDogLight),
  fromFile('builddog-dark', copy.shared.appTheme.buildDogDark),
  // Dark and Light have no file: their swatches are the design system's
  // values for each mode, which the stylesheet's two bases alias.
  {
    id: 'dark',
    label: copy.shared.appTheme.dark,
    resolved: 'dark',
    scheme: 'dark',
    swatches: {
      bgApp: '#040404',
      bgSurface: '#080808',
      bgSurfaceRaised: '#0c0c0c',
      accent: '#3f9468',
      textStrong: '#f4f4f4',
    },
  },
  {
    id: 'light',
    label: copy.shared.appTheme.light,
    resolved: 'light',
    scheme: 'light',
    swatches: {
      bgApp: '#f0f0f4',
      bgSurface: '#fafafb',
      bgSurfaceRaised: '#ffffff',
      accent: '#2f6a4a',
      textStrong: '#1c2024',
    },
  },
  fromFile('paper', copy.shared.appTheme.paper),
  fromFile('vellum', copy.shared.appTheme.vellum),
  fromFile('herbarium', copy.shared.appTheme.herbarium),
  fromFile('slate', copy.shared.appTheme.slate),
  fromFile('sage', copy.shared.appTheme.sage),
  fromFile('tokyo-night', copy.shared.appTheme.tokyoNight),
  fromFile('nord', copy.shared.appTheme.nord),
  fromFile('dracula', copy.shared.appTheme.dracula),
  fromFile('catppuccin-mocha', copy.shared.appTheme.catppuccinMocha),
  fromFile('catppuccin-latte', copy.shared.appTheme.catppuccinLatte),
]

const APP_THEME_IDS: readonly AppTheme[] = APP_THEMES.map((t) => t.id)

const APP_THEME_BY_ID: ReadonlyMap<AppTheme, AppThemeDescriptor> = new Map(APP_THEMES.map((t) => [t.id, t]))

/** Whether a built-in theme is light or dark, as its file (or, for Dark and Light, its base) says. */
export function builtInThemeScheme(id: BuiltInTheme): ColorScheme {
  return APP_THEME_BY_ID.get(id)?.scheme ?? 'dark'
}

export function isBuiltInTheme(value: unknown): value is BuiltInTheme {
  return typeof value === 'string' && value !== 'system' && (APP_THEME_IDS as readonly string[]).includes(value)
}

/** The id that an extension's theme is chosen by. */
export function extensionThemeId(extensionId: string, themeId: string): ExtensionThemeId {
  return `ext.${extensionId}.${themeId}`
}

// Kept as stored, whether or not the window's server serves it now: the choice
// stays, and the theme comes back when it is served again.
export function isExtensionThemeId(value: unknown): value is ExtensionThemeId {
  return typeof value === 'string' && /^ext\.[\w.-]{3,200}$/.test(value)
}

export const DEFAULT_SYSTEM_LIGHT_THEME: ResolvedAppTheme = 'light'
export const DEFAULT_SYSTEM_DARK_THEME: ResolvedAppTheme = 'dark'

/** The built-in themes `system` may use in light mode (`light`) or dark mode (`dark`), in the picker's order. */
export function systemThemeChoices(side: ColorScheme): BuiltInTheme[] {
  return APP_THEMES.flatMap((t) => (t.resolved && t.scheme === side ? [t.resolved] : []))
}

/**
 * A stored theme for one side of `system`, or that side's default when it is
 * not one of its choices. An extension's theme is kept as it is: its scheme is
 * known only once the window's server serves it.
 */
export function normalizeSystemTheme(value: unknown, side: ColorScheme): ResolvedAppTheme {
  if (isExtensionThemeId(value)) return value
  const choices = systemThemeChoices(side)
  return (
    choices.find((choice) => choice === value) ??
    (side === 'light' ? DEFAULT_SYSTEM_LIGHT_THEME : DEFAULT_SYSTEM_DARK_THEME)
  )
}

/** The theme a preference paints: itself, or under `system` the side the OS is on. */
export function resolveAppTheme(
  theme: AppTheme,
  prefersLight: boolean,
  system: Pick<AppearanceSettings, 'systemLightTheme' | 'systemDarkTheme'>,
): ResolvedAppTheme {
  if (theme !== 'system') return theme
  return prefersLight ? system.systemLightTheme : system.systemDarkTheme
}

/**
 * The theme after `appearance.theme` in the light, dark and system round
 * (`app.theme.cycle`). Light and dark are the themes picked for System's two
 * sides. A theme of neither side's scheme, such as an extension's whose scheme
 * is not known here, goes on to System, as a dark one does.
 */
export function nextThemeInCycle(
  appearance: Pick<AppearanceSettings, 'theme' | 'systemLightTheme' | 'systemDarkTheme'>,
): AppTheme {
  const { theme } = appearance
  if (theme === 'system') return appearance.systemLightTheme
  const light =
    theme === appearance.systemLightTheme || (isBuiltInTheme(theme) && builtInThemeScheme(theme) === 'light')
  return light ? appearance.systemDarkTheme : 'system'
}

export function isAppTheme(value: unknown): value is AppTheme {
  return (
    (typeof value === 'string' && (APP_THEME_IDS as readonly string[]).includes(value)) || isExtensionThemeId(value)
  )
}

// Window chrome material — a second appearance axis, orthogonal to the theme.
// 'glass' frosts the window canvas (sidebar, title strip, aside column) with
// OS-native vibrancy under the active theme's tint; macOS-only.
// 'tinted' paints the same canvas opaque, with a static, heavily feathered
// wash in the colour of what sits on it — the foreground under the rail and
// the title band, and no control of its own — the premium ground for platforms with no vibrancy,
// and an option on macOS for anyone who would rather not have glass (owner
// ruling 2026-09-24). 'solid' is the plain opaque canvas.
const WINDOW_MATERIALS = ['solid', 'glass', 'tinted'] as const
export type WindowMaterial = (typeof WINDOW_MATERIALS)[number]

export function isWindowMaterial(value: unknown): value is WindowMaterial {
  return typeof value === 'string' && (WINDOW_MATERIALS as readonly string[]).includes(value)
}

// The material a stored preference paints on this platform. The stored default
// is 'glass' — "the premium material" — and where the OS has no vibrancy the
// premium material is tinted, so glass resolves to tinted off macOS. That is
// also how every existing Windows and Linux profile, which holds the untouched
// glass default, lands on tinted without a migration. An explicit solid or
// tinted is honoured everywhere.
export function effectiveWindowMaterial(material: WindowMaterial, platform: string | undefined): WindowMaterial {
  return material === 'glass' && platform !== 'darwin' ? 'tinted' : material
}

// How far the conversation column may grow. `comfortable` and `wide` cap the
// transcript and the composer together at a reading measure and centre them,
// the scrollbar staying at the pane's edge; `full` is the pane's own width.
//
// A new install opens on Comfortable (owner ruling 2026-10-04: the composer and
// the transcript read best at `size.chat-column.comfortable`). A profile that
// already holds a width keeps it.
const CHAT_WIDTHS = ['comfortable', 'wide', 'full'] as const
export type ChatWidth = (typeof CHAT_WIDTHS)[number]
export const DEFAULT_CHAT_WIDTH: ChatWidth = 'comfortable'

export function isChatWidth(value: unknown): value is ChatWidth {
  return typeof value === 'string' && (CHAT_WIDTHS as readonly string[]).includes(value)
}

// The chat's text contrast, in percent of the theme's own inks: under 100 the
// inks fade toward the chat's background, over 100 they move away from it.
// Five-point steps, so the value the slider names is always one it can reach.
// The floor is measured, not picked: 85 is the lowest step at which body text
// still clears 4.5:1 against the chat surface in every theme (herbarium, the
// theme with the least contrast to give, is 4.9:1 there and 4.4:1 at 80). Dark
// and light alone would allow 75, but a floor that holds only in some themes
// is a setting that silently breaks when the theme changes.
export const CHAT_CONTRAST_MIN = 85
export const CHAT_CONTRAST_MAX = 200
export const CHAT_CONTRAST_STEP = 5
export const DEFAULT_CHAT_CONTRAST = 100

/** A stored contrast as one the slider can show: on the ramp, on a step. */
export function normalizeChatContrast(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_CHAT_CONTRAST
  const stepped = Math.round(value / CHAT_CONTRAST_STEP) * CHAT_CONTRAST_STEP
  return Math.min(CHAT_CONTRAST_MAX, Math.max(CHAT_CONTRAST_MIN, stepped))
}

// How a clock time is written across the app — a message's stamp, a step's,
// a snooze's wake, a scheduled send. `system` is the locale's own habit (the
// reader's language decides between "3:05 PM" and "15:05"); the other two pin
// it for a person whose locale and preference disagree.
const CLOCK_FORMATS = ['system', '12h', '24h'] as const
export type ClockFormat = (typeof CLOCK_FORMATS)[number]
export const DEFAULT_CLOCK_FORMAT: ClockFormat = 'system'

export function isClockFormat(value: unknown): value is ClockFormat {
  return typeof value === 'string' && (CLOCK_FORMATS as readonly string[]).includes(value)
}

// How a reply streaming in is drawn: `live`, each word as it arrives, or
// `paragraph`, each block once it is finished (shared/conversation/
// markdownSegments.ts, `createParagraphHold`), so text never reflows under the
// reader. Either way the whole reply is drawn once it ends.
const REPLY_STREAMING_MODES = ['live', 'paragraph'] as const
export type ReplyStreaming = (typeof REPLY_STREAMING_MODES)[number]
export const DEFAULT_REPLY_STREAMING: ReplyStreaming = 'live'

export function isReplyStreaming(value: unknown): value is ReplyStreaming {
  return typeof value === 'string' && (REPLY_STREAMING_MODES as readonly string[]).includes(value)
}

export type AppearanceSettings = {
  theme: AppTheme
  // What `system` resolves to on each side of the OS's light/dark switch: a
  // light-surface theme for light mode, any other for dark.
  systemLightTheme: ResolvedAppTheme
  systemDarkTheme: ResolvedAppTheme
  windowMaterial: WindowMaterial
  chatContrast: number
  chatWidth: ChatWidth
  clockFormat: ClockFormat
  replyStreaming: ReplyStreaming
  // Draw each spawned agent as a small character that moves while it works.
  // Off, an agent is a working mark while it runs and a lifecycle glyph after.
  agentCharacters: boolean
  // Dog, the app's pet: he waits on New chat in place of the hound and sits
  // above a chat's message box, doing what the agent does. Off unless turned on.
  dog: boolean
  // Show a subscription's usage limits (the five-hour and weekly windows the
  // agents report) on a Claude or Codex chat's composer strip.
  usageLimits: boolean
  // The row of pills above a chat's composer (its sub-agents, task list, pull
  // request, what it left running, what is scheduled). Hidden, a small pill
  // beside the "+" brings it back; remembered app-wide (owner, 2026-12-03).
  chatPills: boolean
  // The composer tray shrunk to one line: how many rows it holds and the most
  // urgent of them. It never opens again by itself; remembered app-wide.
  composerTrayMinimised: boolean
  // Rest each project's folder glyph gray in the chat list, taking its hue on
  // the row under the pointer, in focus or open. Off, the default, every row
  // wears the hue, which is how a project is recognised going down the list.
  quietProjectIcons: boolean
  // The families put in front of the design system's two stacks: the
  // interface's (`--sem-font-family-ui`) and code's (`--sem-font-family-mono`,
  // which the terminals and editors draw in too). Free text, cleaned by
  // `normalizeFontFamilyPreference`; empty is the bundled face.
  interfaceFont: string
  codeFont: string
}
