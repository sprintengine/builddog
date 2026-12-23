import builddogDarkFile from "../../../src/shared/themes/builddog-dark.json";
import builddogLightFile from "../../../src/shared/themes/builddog-light.json";

// Token names mirror the design system's `--sem-*` names so a surface is
// portable between the two apps by name, and the values are the desktop's.
// BuildDog Dark and BuildDog Light read their colours from the desktop's own
// theme files. Dark and Light carry the values of
// design-system/foundations/tokens.tokens.json. `sharedTokens.regression.test.js`
// compares both pairs with their sources and lists every place where the phone
// differs on purpose, with the reason. Most of those are contrast floors: the
// phone sets 11 to 13px words where the desktop sets larger ones, so a few of
// its inks are a step stronger.
//
// The accent fills only a control whose whole point is "on" or "go": the
// composer's round send, a switch's track while it is on, and the microphone
// while it listens. The token lint (`accent-fill`) holds `accentFill` to those
// three. The primary action is `buttonBg` with `buttonInk`: the accent in the
// BuildDog themes, as on the desktop, and the inverse ink in Dark and Light.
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
   * chat does not change the ground under the composer. It is the app's own
   * (`bgApp`), as on the desktop, so that every card, bubble and control in
   * the conversation stands above it.
   */
  agentSurface: string;
  /**
   * `--agent-inset`: what sits IN the conversation and has to read as a shape
   * on it, the person's message bubble and a command's plain output. It is the
   * raised control's fill (`controlFill`).
   */
  agentInset: string;
  /**
   * `--composer-surface`: the composer's ground, the raised paper
   * (`bgSurfaceRaised`) under its raised buttons.
   */
  composerSurface: string;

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

  /** The accent as ink: a live mark, a link, the working line. It clears 4.5:1 on the page. */
  accentPrimary: string;
  /** The accent as a fill under `textOnAccent`: the send, a switch that is on, the listening microphone. */
  accentFill: string;
  accentPrimaryHover: string;
  accentPrimarySoft: string;
  /** `--sem-color-accent-soft-strong`: the stronger accent wash, for a pressed or
   * active soft surface where `accentPrimarySoft` reads as nothing. */
  accentPrimarySoftStrong: string;

  toneNeutral: string;
  toneAccent: string;
  toneGood: string;
  toneWarn: string;
  /** Work under way, where the accent would read as done. */
  toneInfo: string;
  toneError: string;
  /**
   * Merged-purple. The one tone the desktop declares once in `:root` and never
   * re-states per theme, so both themes carry the same hex here. It only ever
   * inks the `done_merged` branch glyph (LifecycleGlyph), never text.
   *
   * Against the surface it is *closest* to — Dark `bgSelected` — it clears the
   * 3:1 non-text floor (WCAG 1.4.11) at ~3.7:1. It is kept as it is because
   * merged-purple is cross-app identity, not theme ink; re-tinting it per theme
   * would make the same merged task read as two different states across apps.
   * `glyphContrast.regression.test.js` checks that pair by name, so a tweak to
   * `bgSelected` fails CI rather than quietly dropping the glyph below the floor.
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

  /** The primary button's fill and ink: the accent in the BuildDog themes, the inverse ink in Dark and Light. */
  buttonBg: string;
  buttonInk: string;
  /** The inverse-ink fill: the control that stops a running turn, which must not look like the send. */
  inverseBg: string;
  inverseInk: string;
  /** The edge of an outlined control that has no fill of its own. */
  buttonOutline: string;

  /**
   * The ground of a raised control: a secondary button, a round button, a
   * field, a pill. The desktop sets these on `--composer-surface`, one step
   * above the card under them, and so does the phone.
   */
  controlFill: string;
  controlFillPressed: string;
  /** `--bg-thumb`: the chosen segment of a segmented control, on a `bgWell` track. */
  thumbFill: string;
  /** The hairline around a card or a raised control: `--border-default`, which can be seen on every ground. */
  cardRing: string;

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
  /** `--sem-color-timeline-branch`: a timeline's side lines, and the titles at their heads. */
  timelineBranch: string;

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
}

// Dark: near black, every grey neutral (R = G = B), matched to the desktop's
// dark theme: the hierarchy is tiny neutral steps and hairline borders, and
// the ink does the work. Primary ink near white for what matters, muted ink
// clearly quieter for what describes it.
const darkColors: ThemeColors = {
  bgApp: "#040404",
  bgSurface: "#080808",
  bgSurfaceRaised: "#0c0c0c",
  bgHover: "#141414",
  bgActive: "#181818",
  bgSelected: "#1c1c1c",
  bgSelectedResting: "#181818",
  bgSurfaceSelected: "#181818",

  agentSurface: "#040404",
  agentInset: "#1c1c1c",
  composerSurface: "#0c0c0c",
  // #141414 at 55% over #0c0c0c.

  borderSubtle: "rgba(252,252,252,0.11)",
  borderDefault: "rgba(252,252,252,0.14)",
  borderStrong: "rgba(252,252,252,0.18)",
  borderFocus: "rgba(63,148,104,0.6)",
  overlayScrim: "rgba(0,0,0,0.7)",

  textPrimary: "#f4f4f4",
  textDefault: "#d0d0d0",
  textMuted: "#949494",
  // The desktop's #808080 reads at ~4.3:1 as 11–13px identifiers on a
  // selected row; lifted to the darkest grey that clears 4.5:1 on bgSelected.
  textSubtle: "#848484",
  // Inks the idea, canceled and archived glyphs: the desktop's #646464 is
  // ~2.9:1 on bgSelected, under the 3:1 non-text floor; this clears it.
  textDisabled: "#686868",
  textOnAccent: "#040404",

  accentPrimary: "#3f9468",
  accentFill: "#3f9468",
  accentPrimaryHover: "#4daf7d",
  accentPrimarySoft: "rgba(63,148,104,0.14)",
  accentPrimarySoftStrong: "rgba(63,148,104,0.22)",

  toneNeutral: "#a3a3a3",
  toneAccent: "#3f9468",
  toneGood: "#72ba88",
  toneWarn: "#fcc030",
  toneInfo: "#5ea0f2",
  toneError: "#d17e75",
  toneMerged: "#8957e5",

  toneNeutralSoft: "rgba(163,163,163,0.18)",
  toneAccentSoft: "rgba(63,148,104,0.16)",
  toneGoodSoft: "rgba(114,186,136,0.18)",
  toneWarnSoft: "rgba(252,192,48,0.18)",
  toneErrorSoft: "rgba(209,126,117,0.18)",
  quoteInk: "#fcc030",
  quoteBadge: "#fcc030",
  quoteBadgeSent: "rgba(252,192,48,0.55)",
  quoteOnBadge: "#2e1f00",
  quoteTint: "rgba(252,192,48,0.16)",
  quoteTintSent: "rgba(252,192,48,0.08)",

  buttonBg: "#f5f5f5",
  buttonInk: "#171717",
  inverseBg: "#f5f5f5",
  inverseInk: "#171717",
  buttonOutline: "#404040",

  controlFill: "#1c1c1c",
  controlFillPressed: "#262626",
  // bgSelected at 93% with textPrimary.
  thumbFill: "#2b2b2b",
  cardRing: "rgba(252,252,252,0.14)",

  // The desktop declares violet once for both themes, as it does merged-purple:
  // ~3.7:1 on bgSelected, the same pair toneMerged sits on.
  markBlue: "#5ea0f2",
  markTeal: "#2dd4bf",
  markCyan: "#22d3ee",
  markOrange: "#fb923c",
  markYellow: "#fcc030",
  markViolet: "#8957e5",
  markRed: "#fc787c",
  timelineBranch: "#b49af0",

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

// Light: off-white panels, as on the desktop, with white cards and white
// controls raised off them by a hairline and a small shadow.
const lightColors: ThemeColors = {
  bgApp: "#f0f0f4",
  bgSurface: "#fafafb",
  bgSurfaceRaised: "#ffffff",
  bgHover: "#f4f4f8",
  bgActive: "#ececf0",
  bgSelected: "#e4e8ec",
  bgSelectedResting: "#f0f0f4",
  bgSurfaceSelected: "#ececf0",

  agentSurface: "#f0f0f4",
  agentInset: "#ffffff",
  composerSurface: "#ffffff",

  borderSubtle: "rgba(32,36,40,0.10)",
  borderDefault: "rgba(32,36,40,0.20)",
  borderStrong: "rgba(32,36,40,0.30)",
  borderFocus: "rgba(47,106,74,0.6)",
  overlayScrim: "rgba(20,24,28,0.42)",

  textPrimary: "#1c2024",
  textDefault: "#343c44",
  // The desktop's muted and subtle inks sit near 4.3:1 as 11 to 13px words on
  // a selected row. Each is darkened along its own hue to clear 4.5:1 there.
  textMuted: "#565e6a",
  textSubtle: "#626a75",
  // Inks the idea and archived glyphs: 3:1 on bgSelected.
  textDisabled: "#7a828e",
  textOnAccent: "#ffffff",

  accentPrimary: "#2f6a4a",
  accentFill: "#2f6a4a",
  accentPrimaryHover: "#275842",
  accentPrimarySoft: "rgba(47,106,74,0.10)",
  accentPrimarySoftStrong: "rgba(47,106,74,0.18)",

  // The system sheet's light status inks (sage-700 #467c58, amber-800 #9a6000)
  // sit near 4:1 as 12px pill text on a selected row; each is darkened along
  // its own hue to clear 4.5:1 on bgSelected. Its clay-700 #a14036 already
  // clears it, so the error ink is the sheet's own.
  toneNeutral: "#5f5f5f",
  toneAccent: "#2f6a4a",
  toneGood: "#396f49",
  toneWarn: "#805000",
  toneInfo: "#2b6cd4",
  toneError: "#a14036",
  toneMerged: "#8957e5",

  toneNeutralSoft: "rgba(95,95,95,0.14)",
  toneAccentSoft: "rgba(47,106,74,0.12)",
  toneGoodSoft: "rgba(57,111,73,0.16)",
  toneWarnSoft: "rgba(128,80,0,0.16)",
  toneErrorSoft: "rgba(161,64,54,0.14)",
  quoteInk: "#9a6000",
  quoteBadge: "#fcc030",
  quoteBadgeSent: "rgba(252,192,48,0.55)",
  quoteOnBadge: "#2e1f00",
  quoteTint: "rgba(252,192,48,0.3)",
  quoteTintSent: "rgba(252,192,48,0.14)",

  buttonBg: "#1c2024",
  buttonInk: "#ffffff",
  inverseBg: "#1c2024",
  inverseInk: "#ffffff",
  buttonOutline: "#c8ccd2",

  controlFill: "#ffffff",
  controlFillPressed: "#ececf0",
  thumbFill: "#ffffff",
  cardRing: "rgba(32,36,40,0.20)",

  markBlue: "#2b6cd4",
  markTeal: "#0f766e",
  markCyan: "#0e7490",
  markOrange: "#c2410c",
  markYellow: "#9a6000",
  markViolet: "#8957e5",
  markRed: "#d92d2d",
  timelineBranch: "#6e3fd1",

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
  pillSkills: "#c23b7e",
  iconChipBg: "#f4f4f4",
  iconChipBorder: "rgba(12,12,16,0.12)",
  iconChipInk: "#3c3c44",
};

type DesktopThemeColors = typeof builddogDarkFile.colors;

/** The part of a desktop theme file that the phone draws with, under the phone's names. */
function fromDesktopTheme(file: DesktopThemeColors, isDark: boolean) {
  return {
    bgApp: file.bgApp,
    bgSurface: file.bgSurface,
    bgSurfaceRaised: file.bgSurfaceRaised,
    bgHover: file.bgHover,
    bgActive: file.bgActive,
    bgSelected: file.bgSelected,
    bgSelectedResting: file.bgSelectedResting,
    bgSurfaceSelected: file.bgActive,

    agentSurface: file.bgApp,
    agentInset: isDark ? file.bgHover : "#ffffff",
    composerSurface: file.bgSurfaceRaised,
    controlFill: isDark ? file.bgHover : "#ffffff",
    controlFillPressed: file.bgActive,

    borderSubtle: file.borderSubtle,
    borderDefault: file.borderDefault,
    borderStrong: file.borderStrong,
    borderFocus: file.borderFocus,
    cardRing: file.borderDefault,
    buttonOutline: file.borderStrong,
    overlayScrim: file.overlay,

    textPrimary: file.textStrong,
    textDefault: file.textDefault,
    textMuted: file.textMuted,
    textSubtle: file.textSubtle,
    textDisabled: file.textDisabled,
    textOnAccent: file.textOnAccent,

    accentPrimary: file.accent,
    accentFill: file.accent,
    accentPrimaryHover: file.accentHover,
    accentPrimarySoft: file.accentSoft,
    accentPrimarySoftStrong: file.accentSoftStrong,
    buttonBg: file.accent,
    buttonInk: file.textOnAccent,
    inverseBg: file.textStrong,
    inverseInk: file.bgSurfaceRaised,

    toneNeutral: file.toneNeutral,
    toneAccent: file.toneAccent,
    toneGood: file.toneGood,
    toneWarn: file.toneWarn,
    toneError: file.toneError,
    toneNeutralSoft: file.toneNeutralSoft,
    toneAccentSoft: file.toneAccentSoft,
    toneGoodSoft: file.toneGoodSoft,
    toneWarnSoft: file.toneWarnSoft,
    toneErrorSoft: file.toneErrorSoft,
  } satisfies Partial<ThemeColors>;
}

// BuildDog Dark: warm brown-black, cream ink and orange. What the file does
// not name (the marks, the pills, the charts) is Dark's.
const builddogDarkColors: ThemeColors = {
  ...darkColors,
  ...fromDesktopTheme(builddogDarkFile.colors, true),
  // bgSelected at 93% with textPrimary.
  thumbFill: "#4b4139",
  // The file's own subtle and disabled inks are 3.7:1 and 2.5:1 on a selected
  // row. These are the same hues at 4.5:1 and 3:1.
  textSubtle: "#ab9d88",
  textDisabled: "#8c7f6e",
  textMuted: "#b8ab97",
  // Dark's violet is 2.6:1 on this theme's selected row.
  toneMerged: "#9b70ee",
  markViolet: "#9b70ee",
};

// BuildDog Light: cream paper, brown ink and red, with white controls.
const builddogLightColors: ThemeColors = {
  ...lightColors,
  ...fromDesktopTheme(builddogLightFile.colors, false),
  thumbFill: "#ffffff",
  textSubtle: "#655343",
  // The accent is 3.7:1 as small words on the page, so as ink it takes the
  // file's darker accent tone. The fills keep the accent itself.
  accentPrimary: builddogLightFile.colors.toneAccent,
  // Darkened along their own hues to clear 4.5:1 on their own washes.
  toneGood: "#30613a",
  toneWarn: "#704700",
  quoteInk: "#704700",
  // Darkened to clear 3:1 on this theme's selected row.
  toneMerged: "#7d4bd8",
  markViolet: "#7d4bd8",
  markRed: "#c92626",
  pillSkills: "#a82f6a",
};

export type ThemeName = "builddog-light" | "builddog-dark" | "light" | "dark";

/**
 * How a surface is lifted, as React Native `boxShadow` values. In a dark theme
 * the fill, the hairline and the lit top edge do the lifting; the drop only
 * grounds the shape. Android draws a drop from version 9 and an inset from
 * version 10, and an older one shows the fill and the hairline alone.
 *
 * A row of a long list never wears one: each shadow is a blur to draw, and a
 * list redraws them as it scrolls.
 */
export interface ThemeDepth {
  /** `--sem-shadow-control-lift`: a secondary button, a field, a pill, a card. */
  lift: string;
  /** `--sem-shadow-control-primary`: the filled primary button and the send. */
  primary: string;
  /** `--sem-shadow-control-thumb`: the chosen segment and a switch's knob. */
  thumb: string;
  /** `--sem-shadow-popover` with the lift's lit edge: a control that floats over content. */
  float: string;
  /** `--sem-shadow-toast`. */
  toast: string;
  /** `--sem-shadow-modal`, turned upwards for a sheet that stands on the bottom edge. */
  sheet: string;
}

// not-copy: these are shadows, which no person reads.
const darkDepth: ThemeDepth = {
  lift: "inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 2px 5px rgba(0, 0, 0, 0.45)",
  primary:
    "inset 0 1px 0 rgba(255, 255, 255, 0.18), inset 0 -12px 12px -10px rgba(0, 0, 0, 0.12), 0 1px 2px rgba(0, 0, 0, 0.5)",
  thumb: "0 1px 2px rgba(0, 0, 0, 0.4)",
  float: "inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 1px 2px rgba(0, 0, 0, 0.4), 0 8px 20px -6px rgba(0, 0, 0, 0.6)",
  toast: "inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 1px 2px rgba(0, 0, 0, 0.4), 0 20px 50px rgba(0, 0, 0, 0.6)",
  sheet: "inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 -8px 32px -8px rgba(0, 0, 0, 0.6)",
};

// not-copy: these are shadows, which no person reads.
const lightDepth: ThemeDepth = {
  lift: "inset 0 1px 0 rgba(255, 255, 255, 0.7), 0 1px 3px rgba(16, 20, 24, 0.16)",
  primary:
    "inset 0 1px 0 rgba(255, 255, 255, 0.24), inset 0 -12px 12px -10px rgba(0, 0, 0, 0.1), 0 1px 2px rgba(16, 20, 24, 0.18)",
  thumb: "0 1px 2px rgba(16, 20, 24, 0.1)",
  float: "0 1px 2px rgba(16, 20, 24, 0.1), 0 8px 20px -6px rgba(16, 20, 24, 0.24)",
  toast: "inset 0 1px 0 rgba(255, 255, 255, 0.7), 0 1px 2px rgba(16, 20, 24, 0.08), 0 20px 50px -6px rgba(16, 20, 24, 0.28)",
  sheet: "0 -8px 32px -8px rgba(16, 20, 24, 0.24)",
};

/** The two paintings that a BuildDog theme stands on, by the name of their files. */
export interface ThemePainting {
  scene: "dusk" | "day";
  /** A shade over the full painting, top and bottom, so that what is raised on it reads. */
  shade: readonly [string, string];
  /** The grounds of a chat row that needs a person, and of one that finished, over the quiet painting. */
  needsInput: string;
  finished: string;
}

export interface Theme {
  name: ThemeName;
  colors: ThemeColors;
  depth: ThemeDepth;
  /** Drives status-bar style and native appearance. */
  isDark: boolean;
  /** Absent in Dark and Light, which stand on their plain ground. */
  painting?: ThemePainting;
}

export const themes: Record<ThemeName, Theme> = {
  "builddog-light": {
    name: "builddog-light",
    colors: builddogLightColors,
    depth: lightDepth,
    isDark: false,
    painting: {
      scene: "day",
      shade: ["rgba(249, 241, 223, 0.12)", "rgba(249, 241, 223, 0.3)"],
      // Mostly opaque: a thin wash went muddy over the sky and the grass.
      needsInput: "rgba(255, 218, 142, 0.82)",
      finished: "rgba(196, 226, 187, 0.82)",
    },
  },
  "builddog-dark": {
    name: "builddog-dark",
    colors: builddogDarkColors,
    depth: darkDepth,
    isDark: true,
    painting: {
      scene: "dusk",
      shade: ["rgba(10, 8, 7, 0.2)", "rgba(10, 8, 7, 0.42)"],
      needsInput: "rgba(240, 192, 96, 0.16)",
      finished: "rgba(143, 199, 154, 0.16)",
    },
  },
  light: { name: "light", colors: lightColors, depth: lightDepth, isDark: false },
  dark: { name: "dark", colors: darkColors, depth: darkDepth, isDark: true },
};

/** A raised control: the fill one step above its card, the hairline, and the lift. */
export function raisedControl({ colors, depth }: Theme) {
  return { backgroundColor: colors.controlFill, borderWidth: 1, borderColor: colors.cardRing, boxShadow: depth.lift } as const;
}

/** A raised control that floats over what scrolls under it. */
export function floatingControl(theme: Theme) {
  return { ...raisedControl(theme), boxShadow: theme.depth.float } as const;
}

/** A raised card: the brightest paper, the hairline and the lift. */
export function raisedCard({ colors, depth }: Theme) {
  return {
    backgroundColor: colors.bgSurfaceRaised,
    borderRadius: radius.overlay,
    borderWidth: 1,
    borderColor: colors.cardRing,
    boxShadow: depth.lift,
  } as const;
}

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
 * `--sem-radius-*`. At most two per view. Controls are 8 and cards are 12, as
 * on the desktop. `shell` is the message bubble, and chips are pills.
 */
export const radius = {
  chip: 999,
  control: 8,
  overlay: 12,
  shell: 16,
  /**
   * `--sem-radius-composer`: the message box, New's and the chat's
   * alike. Rounder than a card, so the one place you write reads as its own
   * thing.
   */
  composer: 22,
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
