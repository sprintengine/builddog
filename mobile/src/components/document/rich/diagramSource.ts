import type { ThemeColors } from "../../../theme/tokens";
import { copy } from "../../../../../src/shared/copy";

// What a ```mermaid fence must pass before it is drawn, the colours it is
// drawn in, and what is said when it is not drawn.
//
// The renderer page refuses every request, but Mermaid fetches while it lays
// a diagram out (a class's `style … fill:url(…)`, a state's `classDef`, a
// node's `img`, which it loads to measure, a sequence participant's icon), so
// a diagram that would fetch is refused before it reaches the page at all,
// and shows as source with a note saying why. The desktop's rule, read the
// same way: any `url()` but one naming an element of the diagram itself,
// `image-set()`, `@import`, CSS escapes (`\75 rl(`) decoded first, a node's
// `img:` and a participant's `icon` given as an address.

/** A diagram longer than this shows as source: Mermaid refuses past 50,000, and the phone draws less. */
export const MAX_DIAGRAM_SOURCE = 20_000;

export const LOADS_FROM_ELSEWHERE = copy.phone.components.document.rich.diagramSource.diagramsInAReplyDo;

const REMOTE_CSS = /\burl\s*\(\s*(?!['"]?\s*#)[^)]*\)?|(?:-webkit-)?image-set\s*\([^)]*\)?|@import\b[^;]*;?/iu;
const LOADING_SYNTAX = [/@\{[^}]*\bimg\s*:/u, /["']icon["']\s*:\s*["']\s*(?!@)/u];

function decodeCssEscapes(text: string): string {
  if (!text.includes("\\")) return text;
  return text.replace(/\\(?:([0-9a-f]{1,6})[ \t\n\r\f]?|(.))/gisu, (_match, hex: string | undefined, char: string) => {
    if (!hex) return char;
    const point = Number.parseInt(hex, 16);
    return point && point <= 0x10ffff ? String.fromCodePoint(point) : "�";
  });
}

/** Whether drawing this source would load something from outside it. */
export function loadsFromElsewhere(source: string): boolean {
  return REMOTE_CSS.test(decodeCssEscapes(source)) || LOADING_SYNTAX.some((pattern) => pattern.test(source));
}

/** Why a ```mermaid fence is not drawn before it is tried, or null when it may be. */
export function diagramRefusal(source: string): string | null {
  if (!source.trim()) return copy.phone.components.document.rich.diagramSource.shownAsSourceTheDiagram;
  if (source.length > MAX_DIAGRAM_SOURCE) return copy.phone.components.document.rich.diagramSource.shownAsSourceTheDiagram2;
  if (loadsFromElsewhere(source)) return LOADS_FROM_ELSEWHERE;
  return null;
}

/** Mermaid's complaint, cut to the line that says what is wrong. */
export function diagramNote(error: string): string {
  const first = error.split("\n", 1)[0].trim().replace(/:$/u, "");
  return first ? copy.phone.components.document.rich.diagramSource.shownAsSource(first) : copy.phone.components.document.rich.diagramSource.shownAsSourceTheDiagram3;
}

/**
 * What a ```mermaid or ```visual fence shows in a reply. While the fence is
 * still arriving it is a placeholder, not its source: watching the markup of
 * a chart grow line by line is noise, and the drawing is what was asked for.
 * The placeholder stays until the drawing is ready. A fence that is refused
 * or fails to draw shows its source, with a note saying why, because then
 * the source is all there is to read. Math is not drawn this way: a
 * formula's TeX is short, and reads as the formula while it arrives.
 */
export type DrawnFenceView = "placeholder" | "source" | "drawing";

export function drawnFenceView(state: { ready: boolean; failed: boolean; drawn: boolean }): DrawnFenceView {
  if (!state.ready) return "placeholder";
  if (state.failed) return "source";
  return state.drawn ? "drawing" : "placeholder";
}

/** KaTeX's complaint, cut to its first line. */
export function mathNote(error: string): string {
  const first = error.split("\n", 1)[0].replace(/^KaTeX parse error:\s*/u, "").trim();
  return first ? copy.phone.components.document.rich.diagramSource.shownAsSource(first) : copy.phone.components.document.rich.diagramSource.shownAsSourceTheFormula;
}

/**
 * Mermaid's `base` theme derives every colour it is not given from the ones
 * it is, so these are the roles a diagram draws with, each from the token
 * with that meaning, as the desktop maps its own: a node is a raised fill on
 * the reply's ground, its line and label take the border and body ink, edges
 * the quieter ink.
 */
export function diagramTheme(colors: ThemeColors, isDark: boolean): Record<string, string | boolean> {
  return {
    darkMode: isDark,
    background: colors.controlFill,
    mainBkg: colors.bgActive,
    primaryColor: colors.bgActive,
    primaryBorderColor: colors.borderStrong,
    primaryTextColor: colors.textDefault,
    nodeBorder: colors.borderStrong,
    nodeTextColor: colors.textDefault,
    textColor: colors.textDefault,
    titleColor: colors.textPrimary,
    lineColor: colors.textMuted,
    secondaryColor: colors.accentPrimarySoft,
    tertiaryColor: colors.bgHover,
    clusterBkg: colors.bgHover,
    clusterBorder: colors.borderDefault,
    // An edge label's box breaks its line: the colour of the well a diagram
    // is drawn in (`ReplyBlocks.tsx`), so the box reads as a gap.
    edgeLabelBackground: colors.controlFill,
    noteBkgColor: colors.toneWarnSoft,
    noteBorderColor: colors.borderDefault,
    noteTextColor: colors.textDefault,
    actorBkg: colors.bgActive,
    actorBorder: colors.borderStrong,
    actorTextColor: colors.textDefault,
    actorLineColor: colors.textMuted,
    signalColor: colors.textMuted,
    signalTextColor: colors.textDefault,
    labelBoxBkgColor: colors.bgActive,
    labelBoxBorderColor: colors.borderStrong,
    labelTextColor: colors.textDefault,
    loopTextColor: colors.textDefault,
    activationBkgColor: colors.bgHover,
    activationBorderColor: colors.borderStrong,
    sequenceNumberColor: colors.textOnAccent,
    errorBkgColor: colors.toneErrorSoft,
    errorTextColor: colors.toneError,
  };
}
