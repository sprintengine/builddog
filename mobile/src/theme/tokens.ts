// Token names mirror the design system's `--sem-*` names so a surface is
// portable between the two apps by name. The colours are the desktop's
// BuildDog themes: BuildDog Light when the phone is set to light, and BuildDog
// Dark when it is set to dark. They are read from the desktop's own theme files
// (src/shared/themes/builddog-light.json and builddog-dark.json), through the
// one mapping in `fromDesktopTheme` below, so that the two apps cannot drift
// apart. A deviation from the desktop's value is a contrast floor that the
// phone's smaller text owes, and it is called out where it is made.
//
// The accent is brand, not decoration. `accentPrimary` keeps its name for the
// focus ring and the working mark; the primary action is `buttonBg` and
// `buttonInk`, an inverse-ink button. The accent fills only a control whose
// whole point is "on" or "go": the composer's round send, which wears the
// accent on both apps with `textOnAccent` for its arrow, a switch's track while
// it is on, and the microphone while it listens. The token lint
// (`accent-fill`) holds it to those three.
import builddogDark from "../../../src/shared/themes/builddog-dark.json";
import builddogLight from "../../../src/shared/themes/builddog-light.json";

export interface ThemeColors {
  bgApp: string;
  bgSurface: string;
  bgSurfaceRaised: string;
  bgHover: string;
  bgActive: string;
  bgSelected: string;
  /**
   * `--sem-color-bg-selected-resting`: the second selection tier. Every pane that
   * is NOT the one being driven shows its selection here — it remembers the choice
   * without competing with the one action worth taking. Pre-composited opaque for
   * the same reason `bgSurfaceSelected` is.
   */
  bgSelectedResting: string;
  /**
   * Opaque selected-row surface: `accentPrimarySoft` pre-composited over
   * `bgSurface`. React Native cannot layer a translucent fill over a View's own
   * opaque background — a selected style's `backgroundColor` *replaces* the
   * row's `bgSurface`, so a translucent accent tint would blend with whatever
   * the ancestor paints (the Screen canvas, `bgApp`) instead of with the card.
   * Rows that are opaque at rest use this; chrome that is transparent at rest
   * (the drawer's active item) keeps `accentPrimarySoft`.
   */
  bgSurfaceSelected: string;

  /**
   * `--agent-surface`: the conversation's ground, and New's, so starting a
   * chat does not change the ground under the composer. The theme's brightest
   * paper (`bgSurfaceRaised`): the conversation is the thing being read, so it
   * is the one surface lifted above the canvas, as on the desktop. It was `bgApp`,
   * which in Dark read as a hole cut down to the window behind.
   */
  agentSurface: string;
  /**
   * `--agent-inset`: what sits IN the conversation and has to read as a shape
   * on it, the person's message bubble and a command's plain output. The
   * ramp's next step off the paper (`bgHover`): a shade under it in Light, so
   * the bubble reads as pressed into the page, a shade over it in Dark.
   */
  agentInset: string;
  /**
   * `--composer-surface`: the composer's ground, one step above
   * `agentSurface`. `bgHover` in Dark; Light has no tone brighter than its
   * raised paper, so it is pure white there and the hairline is the edge.
   */
  composerSurface: string;
  /**
   * The bottom stop of the composer's wash (`--composer-fill`): the ground
   * settled 55% of the way toward `agentSurface`, pre-mixed because React
   * Native has no `color-mix`.
   */
  composerSurfaceEnd: string;

  borderSubtle: string;
  borderDefault: string;
  borderStrong: string;
  /** Focus-visible ring for external keyboards and switch access — accent-derived, like the desktop `--border-focus`. */
  borderFocus: string;
  /** Modal/sheet scrim: neutral ink over the canvas, heavier in Dark. */
  overlayScrim: string;

  /** `--sem-color-text-primary`. */
  textPrimary: string;
  textDefault: string;
  textMuted: string;
  textSubtle: string;
  textDisabled: string;
  textOnAccent: string;

  accentPrimary: string;
  accentPrimaryHover: string;
  accentPrimarySoft: string;
  /** `--sem-color-accent-soft-strong`: the stronger accent wash, for a pressed or
   * active soft surface where `accentPrimarySoft` reads as nothing. */
  accentPrimarySoftStrong: string;

  toneNeutral: string;
  toneAccent: string;
  toneGood: string;
  toneWarn: string;
  toneError: string;
  /**
   * Merged-purple. The one tone the desktop declares once in `:root` and never
   * re-states per theme. It only ever inks the `done_merged` branch glyph
   * (LifecycleGlyph), never text.
   *
   * The desktop's #8957e5 falls under the 3:1 non-text floor (WCAG 1.4.11) on
   * both BuildDog themes' selected rows, so each mode carries the same hue moved
   * just far enough to clear it (see `darkModeColors` and `lightModeColors`).
   * No single purple clears 3:1 on both a cream and a near-black selected row.
   * `glyphContrast.regression.test.js` checks the Dark pair by name, so a tweak
   * to `bgSelected` fails CI rather than quietly dropping the glyph below the floor.
   */
  toneMerged: string;

  toneNeutralSoft: string;
  toneAccentSoft: string;
  toneGoodSoft: string;
  toneWarnSoft: string;
  toneErrorSoft: string;

  /**
   * A quote of an earlier reply (`--sem-color-quote-*`): the chip's gold ink,
   * its number's filled pill (thinner once sent) and the ink on it, and the
   * wash over the passage it quotes in the reply (thinner once sent).
   */
  quoteInk: string;
  quoteBadge: string;
  quoteBadgeSent: string;
  quoteOnBadge: string;
  quoteTint: string;
  quoteTintSent: string;

  /** The inverse-ink primary button: the site's "Download now" (neutral-900 on white, neutral-100 on black). */
  buttonBg: string;
  buttonInk: string;
  /** The outlined secondary button's border (the site's neutral-300 / neutral-700). */
  buttonOutline: string;
  /** A card's 1px ring — the site's `ring-neutral-800` in Dark, a faint ink ring in Light. */
  cardRing: string;
  /** A card's shadow colour; `Theme.cardShadowOpacity` is 0 in Dark, where the ring alone lifts the card. */
  cardShadowColor: string;
  /**
   * The toast's lit top edge: the desktop's `inset 0 1px 0` highlight, drawn
   * as a 1px top border. White at 70% on the white Light card; at 9% in Dark,
   * where anything brighter reads as a stray line rather than light.
   */
  toastEdge: string;

  /**
   * `--sem-color-mark-*`: the seven hues a machine's glyph wears. The desktop's own values, Light and Dark, so a machine is the
   * same colour on both screens. Glyph ink only, never text and never a fill:
   * each clears 3:1 on every surface a glyph sits on
   * (`machineMarks.regression.test.js` pins it), not 4.5:1, so the machine's
   * name beside its glyph stays in the text inks.
   */
  markBlue: string;
  markTeal: string;
  markCyan: string;
  markOrange: string;
  markYellow: string;
  markViolet: string;
  markRed: string;

  /**
   * `--sem-color-pill-*`: the hue each pill above a chat's composer wears
   * (owner ruling 2026-12-03: every pill a different colour). The desktop's own
   * values, Light and Dark. Glyph and count ink, and the pill's wash mixed
   * from it; never body text.
   */
  pillAgents: string;
  pillTasks: string;
  pillPr: string;
  pillRunning: string;
  pillScheduled: string;
  /** `--sem-color-pill-knowledge`: the Knowledge purple, while the chat's project has a knowledge base. */
  pillKnowledge: string;
  /** `--sem-color-pill-mcp`: the MCP indigo, while the chat's agent has any MCP server. */
  pillMcp: string;
  /** `--sem-color-pill-workflow`: the workflow sand, on the Workflow pill and its board. */
  pillWorkflow: string;

  /**
   * `--sem-color-chart-1` to `-8` and `--sem-color-chart-other`: the eight
   * categorical series a chart in a reply's ```visual block colours with, in
   * slot order, and the grey its folded "Other" series wears. The desktop's own
   * values, Light and Dark, so an agent's `var(--chart-1)` is the same blue on
   * both screens (`rich/visualFrame.ts` hands them to the visual).
   */
  chart1: string;
  chart2: string;
  chart3: string;
  chart4: string;
  chart5: string;
  chart6: string;
  chart7: string;
  chart8: string;
  chartOther: string;
  /** `--sem-color-bg-well`: a faint wash a visual sets a panel or a table's band on, over whatever it sits on. */
  bgWell: string;
  /**
   * `--sem-color-pill-skills`: the Skills pink, the desktop's own values. A
   * skill's mark (its glyph's ink, and its tile's wash mixed from it) and the
   * Skills pill; never body text.
   */
  pillSkills: string;
  /**
   * `--icon-chip-bg`, `--icon-chip-border` and `--icon-chip-ink`: the paper
   * plate a plugin's glyph sits on, as a skill's mark wears it. Light in every
   * theme, as on the desktop, so a publisher's mark reads on dark too.
   */
  iconChipBg: string;
  iconChipBorder: string;
  iconChipInk: string;

  /**
   * `sideLines` (`--side-lines`): the ink of the theme's fine diagonal lines,
   * which the desktop draws beside its chat list. The phone draws them behind
   * the loading screen, the chat list and the pairing screens only
   * (`components/SideLines.tsx`).
   */
  sideLines: string;
}

/** The colours that a desktop theme file sets, under the names that `src/shared/themes/*.json` gives them. */
type DesktopThemeColors = (typeof builddogDark)["colors"];

/**
 * The colours that the desktop declares once for each mode rather than for
 * each theme: merged-purple, a quote's gold, a toast's lit edge, a machine's
 * marks, the pills, the charts, the well and the icon chip. A theme file does
 * not set them, so BuildDog Light wears the desktop's light values and BuildDog
 * Dark its dark ones, as the desktop does.
 */
type ModeColors = Pick<
  ThemeColors,
  | "toneMerged"
  | "quoteInk"
  | "quoteBadge"
  | "quoteBadgeSent"
  | "quoteOnBadge"
  | "quoteTint"
  | "quoteTintSent"
  | "toastEdge"
  | "markBlue"
  | "markTeal"
  | "markCyan"
  | "markOrange"
  | "markYellow"
  | "markViolet"
  | "markRed"
  | "pillAgents"
  | "pillTasks"
  | "pillPr"
  | "pillRunning"
  | "pillScheduled"
  | "pillKnowledge"
  | "pillMcp"
  | "pillWorkflow"
  | "chart1"
  | "chart2"
  | "chart3"
  | "chart4"
  | "chart5"
  | "chart6"
  | "chart7"
  | "chart8"
  | "chartOther"
  | "bgWell"
  | "pillSkills"
  | "iconChipBg"
  | "iconChipBorder"
  | "iconChipInk"
>;

const darkModeColors: ModeColors = {
  // The desktop's merged-purple, #8957e5, is 2.6:1 on BuildDog Dark's
  // selected row, under the 3:1 floor that a glyph owes. This is the same hue
  // lifted just far enough to clear it.
  toneMerged: "#9466e7",
  quoteInk: "#fcc030",
  quoteBadge: "#fcc030",
  quoteBadgeSent: "rgba(252,192,48,0.55)",
  quoteOnBadge: "#2e1f00",
  quoteTint: "rgba(252,192,48,0.16)",
  quoteTintSent: "rgba(252,192,48,0.08)",
  // White at 9%: anything brighter reads as a stray line rather than light.
  toastEdge: "rgba(255,255,255,0.09)",

  // A machine's violet is merged-purple, lifted the same way and for the same reason.
  markBlue: "#5ea0f2",
  markTeal: "#2dd4bf",
  markCyan: "#22d3ee",
  markOrange: "#fb923c",
  markYellow: "#fcc030",
  markViolet: "#9466e7",
  markRed: "#fc787c",

  pillAgents: "#69b88a",
  pillTasks: "#5aa2e6",
  pillPr: "#e0895a",
  pillRunning: "#47c2c2",
  pillScheduled: "#a7c957",
  pillKnowledge: "#b57cf2",
  pillMcp: "#7183f5",
  pillWorkflow: "#d6b26e",

  chart1: "#0c84fa",
  chart2: "#ea630c",
  chart3: "#1ba995",
  chart4: "#b85dde",
  chart5: "#879f07",
  chart6: "#e253ae",
  chart7: "#7e6cf7",
  chart8: "#0da4cf",
  chartOther: "#949494",
  bgWell: "rgba(252,252,252,0.06)",
  pillSkills: "#ec7fb2",
  iconChipBg: "#f4f4f4",
  iconChipBorder: "rgba(12,12,16,0.12)",
  iconChipInk: "#3c3c44",
};

const lightModeColors: ModeColors = {
  // The desktop's merged-purple is 2.9:1 on BuildDog Light's selected row;
  // the same hue, a little darker, clears the 3:1 floor that a glyph owes.
  toneMerged: "#8554de",
  quoteInk: "#9a6000",
  quoteBadge: "#fcc030",
  quoteBadgeSent: "rgba(252,192,48,0.55)",
  quoteOnBadge: "#2e1f00",
  quoteTint: "rgba(252,192,48,0.3)",
  quoteTintSent: "rgba(252,192,48,0.14)",
  toastEdge: "rgba(255,255,255,0.7)",

  markBlue: "#2b6cd4",
  markTeal: "#0f766e",
  markCyan: "#0e7490",
  markOrange: "#c2410c",
  markYellow: "#9a6000",
  // Violet is merged-purple, darkened the same way. The desktop's red,
  // #d92d2d, sits a hair under 3:1 on the selected row, so it is one step darker.
  markViolet: "#8554de",
  markRed: "#d72d2d",

  pillAgents: "#2f8a5b",
  pillTasks: "#2b6cd4",
  pillPr: "#b5571f",
  pillRunning: "#0f7c78",
  pillScheduled: "#5c7a0e",
  pillKnowledge: "#8957e5",
  pillMcp: "#4c5fd5",
  pillWorkflow: "#8a6417",

  chart1: "#077ef0",
  chart2: "#883601",
  chart3: "#149483",
  chart4: "#9f43c3",
  chart5: "#768b09",
  chart6: "#bf308f",
  chart7: "#7e6cf7",
  chart8: "#0581a3",
  chartOther: "#808088",
  bgWell: "rgba(32,36,40,0.05)",
  // The desktop's Skills pink, #c23b7e, is 2.6:1 on its own tile over the
  // selected row's cream; this is the same hue, darkened to clear 3:1.
  pillSkills: "#b13672",
  iconChipBg: "#f4f4f4",
  iconChipBorder: "rgba(12,12,16,0.12)",
  iconChipInk: "#3c3c44",
};

/** `from` moved toward `to` by `amount` (0 to 1), for two opaque `#rrggbb` colours. */
function mixHex(from: string, to: string, amount: number): string {
  const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  const a = channels(from);
  const b = channels(to);
  return `#${a
    .map((value, index) => Math.round(value + (b[index]! - value) * amount).toString(16).padStart(2, "0"))
    .join("")}`;
}

/**
 * The one mapping from a desktop theme's colours to the phone's. Most names
 * carry straight across. The surfaces that only the phone names are worked out
 * from the theme's own colours, by the same rules that the desktop's
 * stylesheet uses for its conversation and composer.
 */
function fromDesktopTheme(desktop: DesktopThemeColors, isDark: boolean, mode: ModeColors): ThemeColors {
  // The composer sits one step above the conversation: the hover rung on a
  // dark theme, and pure white on a light one, as the desktop's light mode has it.
  const composerSurface = isDark ? desktop.bgHover : "#ffffff";
  return {
    bgApp: desktop.bgApp,
    bgSurface: desktop.bgSurface,
    bgSurfaceRaised: desktop.bgSurfaceRaised,
    bgHover: desktop.bgHover,
    bgActive: desktop.bgActive,
    bgSelected: desktop.bgSelected,
    bgSelectedResting: desktop.bgSelectedResting,
    // A selected row that is opaque at rest takes the resting selection tier,
    // which is already opaque, so nothing has to be composited.
    bgSurfaceSelected: desktop.bgSelectedResting,

    agentSurface: desktop.bgSurfaceRaised,
    agentInset: desktop.bgHover,
    composerSurface,
    composerSurfaceEnd: mixHex(composerSurface, desktop.bgSurfaceRaised, 0.45),

    borderSubtle: desktop.borderSubtle,
    borderDefault: desktop.borderDefault,
    borderStrong: desktop.borderStrong,
    borderFocus: desktop.borderFocus,
    overlayScrim: desktop.overlay,

    textPrimary: desktop.textStrong,
    textDefault: desktop.textDefault,
    textMuted: desktop.textMuted,
    textSubtle: desktop.textSubtle,
    textDisabled: desktop.textDisabled,
    textOnAccent: desktop.textOnAccent,

    accentPrimary: desktop.accent,
    accentPrimaryHover: desktop.accentHover,
    accentPrimarySoft: desktop.accentSoft,
    accentPrimarySoftStrong: desktop.accentSoftStrong,

    toneNeutral: desktop.toneNeutral,
    toneAccent: desktop.toneAccent,
    toneGood: desktop.toneGood,
    toneWarn: desktop.toneWarn,
    toneError: desktop.toneError,
    toneNeutralSoft: desktop.toneNeutralSoft,
    toneAccentSoft: desktop.toneAccentSoft,
    toneGoodSoft: desktop.toneGoodSoft,
    toneWarnSoft: desktop.toneWarnSoft,
    toneErrorSoft: desktop.toneErrorSoft,

    // The inverse-ink button: the theme's strongest ink as the fill, and the
    // far end of its paper as the words.
    buttonBg: desktop.textStrong,
    buttonInk: isDark ? desktop.bgApp : desktop.bgSurfaceRaised,
    buttonOutline: desktop.borderStrong,
    cardRing: desktop.borderSubtle,
    cardShadowColor: isDark ? "#000000" : desktop.textStrong,

    sideLines: desktop.sideLines,

    ...mode,
  };
}

const darkColors: ThemeColors = {
  ...fromDesktopTheme(builddogDark.colors, true, darkModeColors),
  // The desktop's disabled ink, #7c7061, inks the idea, canceled and archived
  // glyphs at 2.5:1 on the selected row. This is the same ink moved a tenth of
  // the way toward the strongest one, which clears the 3:1 floor.
  textDisabled: "#897d6e",
};

const lightColors: ThemeColors = {
  ...fromDesktopTheme(builddogLight.colors, false, lightModeColors),
  // The working seat sets 11px text in the accent. The desktop's accent,
  // #d82d1c, is 3.7:1 on the cream page, so the phone takes the theme's own
  // darker accent, the one that the desktop uses for accent ink (toneAccent),
  // which clears 4.5:1.
  accentPrimary: builddogLight.colors.toneAccent,
  // A chat that needs you sets its title in the warn ink on the warn wash, and
  // a finished one in the good ink on a 10% good wash. On the cream page the
  // desktop's inks read at 3.8:1 and 4.2:1, so each is darkened along its own
  // hue until it clears 4.5:1.
  toneWarn: "#774b01",
  toneGood: "#36663f",
};

export type ThemeName = "light" | "dark";

export interface Theme {
  name: ThemeName;
  colors: ThemeColors;
  /** Drives status-bar style and native appearance. */
  isDark: boolean;
  /** The card shadow's opacity: 0.18 in Light, none in Dark (the ring lifts the card). */
  cardShadowOpacity: number;
}

export const themes: Record<ThemeName, Theme> = {
  light: { name: "light", colors: lightColors, isDark: false, cardShadowOpacity: 0.18 },
  dark: { name: "dark", colors: darkColors, isDark: true, cardShadowOpacity: 0 },
};

/**
 * The card's lift, as React Native shadow props. The site's
 * `shadow-[0_18px_40px_-16px_rgba(15,18,24,.18)]` in Light; nothing in Dark,
 * where `cardRing` alone separates the card from the canvas.
 */
export const cardShadow = { offset: { width: 0, height: 10 }, radius: 20 } as const;

// --- The scale exports, named for their `--sem-*` counterparts ----------------
//
// Every export below carries the design system's own token name so a surface is
// portable between the two apps by name (see the type-ramp note below).
// Where a value differs from the pointer scale it is the `compact` touch value and
// says so; where it is identical the name is the whole story.
//
// The design system is at ../multicode/design-system. It ships CSS custom
// properties, which React Native cannot consume — USAGE.md is explicit that
// components are reference implementations to rebuild, not paste. So this file is
// the RN expression of the same contract, not a copy of it.

/**
 * `--sem-space-*`, the 2px grid. Every padding, margin and gap comes from here.
 *
 * These ten steps are the system's exactly. The six the phone used to ship
 * (4/8/12/16/24/32) each landed on one of them, so adopting the system's names
 * was value-preserving at every call site — and it gains the 2, 6, 10 and 20
 * steps the dense end of the grid was missing.
 */
export const space = {
  "3xs": 2,
  "2xs": 4,
  xs: 6,
  sm: 8,
  md: 10,
  lg: 12,
  xl: 16,
  "2xl": 20,
  "3xl": 24,
  "4xl": 32,
} as const;

/**
 * `--sem-radius-*`. At most two per view. The site's values: controls are
 * `rounded-md` (6), cards and sheets `rounded-xl` (12), the hero card
 * `rounded-2xl` (16), and chips are pills.
 */
export const radius = {
  chip: 999,
  control: 6,
  overlay: 12,
  shell: 16,
  /**
   * `--sem-radius-composer`: the message box, New's and the chat's alike
   *. Rounder than a card, so the one place you
   * write reads as its own thing.
   */
  composer: 22,
  /** `--sem-radius-composer-strip`: the context strip tucked under New's box, rounded at the bottom only. */
  composerStrip: 16,
} as const;

/**
 * `--sem-icon-size-*`.
 *
 * `xs` is the one compact divergence: 14 against the pointer scale's 13. A 13px
 * glyph beside 13px meta copy reads as chrome on a monitor; beside the compact
 * ramp's 15px body it reads as a smudge. The other three are the system's values
 * unchanged.
 */
export const iconSize = {
  xs: 14,
  sm: 16,
  md: 18,
  lg: 22,
} as const;

/**
 * `--sem-size-control-*` — an input and a select side by side share a height.
 *
 * Compact throughout: the pointer scale's 26/30/34 are pointer targets, and a
 * touch control cannot be smaller than the hit-target floor below. Each step is
 * the pointer value plus the same 10pt, keeping the ramp's shape.
 */
export const controlSize = {
  xs: 36,
  sm: 40,
  md: 44,
} as const;

/**
 * `--sem-size-hit-target-min`. Nothing interactive is drawn below this.
 *
 * 44, not the pointer scale's 24: that value is a mouse target. 44pt is the iOS
 * HIG minimum and Material's 48dp rounds to the same intent, and the phone has
 * been building to it since the premium redesign. A small glyph pads out to it
 * with a transparent hit area rather than shrinking its target.
 */
export const hitTargetMin = 44;

/**
 * The transparent hit area that pads a control drawn `height` by `width`
 * points out to `hitTargetMin`, as a Pressable's `hitSlop`. A side that
 * already clears the floor gets none, so a row of chips does not reach into
 * its neighbours' targets.
 */
export function touchSlop(
  height: number,
  width: number = hitTargetMin,
): { top: number; bottom: number; left: number; right: number } {
  const vertical = Math.max(0, Math.ceil((hitTargetMin - height) / 2));
  const horizontal = Math.max(0, Math.ceil((hitTargetMin - width) / 2));
  return { top: vertical, bottom: vertical, left: horizontal, right: horizontal };
}

/** `--sem-focus-ring-*`. See the focus rules in principles.md. */
export const focusRing = {
  width: 2,
  /**
   * Never zero. `borderFocus` and `accentPrimary` are the same hue, so a ring
   * drawn tight against an accent-filled control has nothing to contrast with and
   * focused renders identically to unfocused.
   */
  offset: 2,
} as const;

/** `--sem-font-weight-*`. At most three per view. */
export const fontWeight = {
  regular: "400",
  medium: "500",
  emphasis: "600",
} as const;

/** `--sem-font-line-*`. Line height by context, not one default everywhere. */
export const lineHeightRatio = {
  tight: 1.25,
  default: 1.4,
  relaxed: 1.5,
} as const;

/**
 * `--sem-font-tracking-*`, in RN's `letterSpacing` points rather than `em`.
 *
 * The system expresses tracking in `em` because CSS can; RN cannot, so these are
 * the em values resolved against the compact ramp's body size (15pt):
 * -0.01em -> -0.15, 0.02em -> 0.3. Applied to other steps the drift is under a
 * quarter of a point, which is below the rendering floor.
 */
export const tracking = {
  tight: -0.15,
  normal: 0,
  wide: 0.3,
} as const;

/**
 * `--sem-z-*`. A surface that needs to sit between two of these is the wrong kind
 * of surface.
 */
export const zIndex = {
  base: 0,
  sticky: 10,
  drawer: 40,
  popover: 50,
  menu: 60,
  modal: 70,
  toast: 80,
} as const;

// The design system's `compact` type ramp — the touch-scale counterpart of its
// pointer scale. Same step NAMES and same step COUNT, different values, recorded
// in the system itself at `sem.font.size.*.$extensions["com.multicode"].platforms.compact`
// (the studio's design-system/foundations/tokens.tokens.json), not forked here.
//
// Why the phone keeps its own values. Three candidates
// were on the table: adopt the pointer values (11/12/13/14/16), keep the phone's
// and register them as a system mode, or take the system's names and step count
// while keeping the phone's values. The third won:
//
// - `principles.md` sets 13px as a *floor* for primary content ("primary content
//   does not go below font.size.body"). A 15px body EXCEEDS that rule; it does not
//   break it. So the phone was never non-conformant on the axis that has a rule.
// - A 13px body at 30cm and a 13px body at 60cm are different physical sizes, and
//   the viewing distances do not cancel. iOS HIG and Material both floor body copy
//   above 13px.
// - The 2026-07-10 conformance pass set these values with evidence. Re-litigating
//   them to match a pointer scale would be a regression wearing a conformance
//   badge — the same trap the epic warns about for the contrast floors.
//
// What this buys: a surface is portable between the two apps by NAME. `text-body`
// means "the default reading size" in both; only the pixels differ. `heading`
// deliberately collapses onto `body` — weight separates them, and a phone screen
// rarely earns four sizes against the "3 font sizes per view" ceiling.
//
// `title` at 22 and the 28px pairing-code field sit above the pointer ramp's top
// step, which is the same gap the desktop filed as `display-type-tier-above-title`.
// The compact ramp answers it for touch; the desktop's item still owns the pointer
// side. Repeat the same steps per screen.
export const typography = {
  title: { fontSize: 22, fontWeight: "600", lineHeight: 28 },
  heading: { fontSize: 15, fontWeight: "600", lineHeight: 20 },
  body: { fontSize: 15, fontWeight: "400", lineHeight: 21 },
  meta: { fontSize: 13, fontWeight: "400", lineHeight: 18 },
  micro: { fontSize: 11, fontWeight: "500", lineHeight: 14 },
} as const;

// `monoFontFamily` moved to ./fonts.ts: it was the only value in this
// file that needed react-native, and importing `Platform` here kept the whole
// token layer out of reach of the bare-Node regression suite.

/**
 * `#rrggbb` + alpha → `rgba(...)`: one identity hex drives a band, a chip
 * tint, and an avatar backing without per-file clones of this conversion.
 */
export function withAlpha(hex: string, alpha: number): string {
  const value = hex.replace("#", "");
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
