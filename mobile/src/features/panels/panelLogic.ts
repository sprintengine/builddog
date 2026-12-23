// The rules that the phone's drawing of a surface panel follows, kept apart
// from its views so `node --test` can pin them: which panels a desktop offers
// the phone, which components the phone draws, and the small sums that the
// views make (a slider's stops, a table's columns, a tree's rows, a moment's
// bounds, a relative time), and which items of a merged door are drawn dimmed.
// No react-native import.
//
// The rules are the window's (src/renderer/src/components/extensions/
// components/), read for a phone: the same catalogue, the same data, and the
// same values sent back.

import type { ExtensionContributionsResult } from "../../../../packages/studio-protocol/src/public";
import { MERGED_AWAY_PROP } from "../../../../packages/surface-reader/src/merge";
import {
  TABLE_BREAKPOINTS,
  type RelativeTimeFormat,
  type TreeItemData,
} from "../../../../packages/extension-sdk/src/components/catalog";

/**
 * Whether a node is a joined item of a merged door whose server is out of
 * reach (packages/surface-reader/src/merge.ts). The phone draws it dimmed,
 * and it takes no touch. Nothing else reads the prop.
 */
export function isAwayItem(node: { props: Readonly<Record<string, unknown>> }): boolean {
  return node.props[MERGED_AWAY_PROP] === true;
}

/** One surface panel that a desktop serves, as the chat's page lists it. */
export type PhonePanel = { key: string; extensionId: string; panelId: string; title: string };

/**
 * The surface panels in what a desktop's extensions contribute. Only a
 * surface panel can be drawn here, since its extension's code runs on the
 * desktop and none of it on the phone; a panel that draws its own page is
 * the desktop window's alone.
 */
export function surfacePanelsOf(result: ExtensionContributionsResult): PhonePanel[] {
  return result.extensions.flatMap((extension) =>
    (extension.extension.contributes.panels ?? [])
      .filter((panel) => panel.ui === "surface")
      .map((panel) => ({
        key: `${extension.id}\n${panel.id}`,
        extensionId: extension.id,
        panelId: panel.id,
        title: panel.title,
      })),
  );
}

/**
 * Every component that the phone draws by its own view. A component that is
 * drawn only by the one that holds it (a Board's Lane, a Lane's BoardCard and
 * LaneFoot, a Tabs' Tab, a Menu's MenuItem) is not listed. A component that
 * is not listed, such as one that a newer catalogue adds, is drawn as one
 * plain sentence that names it. To draw a new one, add its name here and its
 * view to the registry in `surface/SurfaceView.tsx`, which the type checker
 * holds to this list.
 */
// not-copy-block: these are component type names that code compares, not words.
export const PHONE_DRAWN_COMPONENTS = [
  "Stack",
  "Row",
  "Text",
  "Heading",
  "Button",
  "IconButton",
  "Badge",
  "Card",
  "List",
  "ListItem",
  "Input",
  "Switch",
  "Select",
  "Separator",
  "Progress",
  "Spinner",
  "EmptyState",
  "Link",
  "Code",
  "Textarea",
  "Checkbox",
  "RadioGroup",
  "Slider",
  "Field",
  "Tabs",
  "Collapsible",
  "Toolbar",
  "Grid",
  "Table",
  "Tree",
  "Markdown",
  "CodeView",
  "Image",
  "KeyValue",
  "Callout",
  "Skeleton",
  "RelativeTime",
  "Box",
  "Board",
  "Icon",
  "AgentIcon",
  "StackedProgress",
  "AgentPicker",
  "Menu",
  "Dialog",
  "Drawer",
  "DateTimeInput",
  "SecretField",
  "Timeline",
] as const;

export type PhoneDrawnComponent = (typeof PHONE_DRAWN_COMPONENTS)[number];

const DRAWN: ReadonlySet<string> = new Set(PHONE_DRAWN_COMPONENTS);

/** Whether the phone has a view of its own for a component. */
export function phoneDraws(type: string): type is PhoneDrawnComponent {
  return DRAWN.has(type);
}

/** A callback prop's id, or undefined. */
export function callbackOf(value: unknown): string | undefined {
  const id = (value as { $callback?: unknown } | undefined)?.$callback;
  return typeof id === "string" ? id : undefined;
}

/** The theme's ink for each of the catalogue's tones. */
export const TONE_INK = {
  neutral: "toneNeutral",
  accent: "toneAccent",
  success: "toneGood",
  warning: "toneWarn",
  danger: "toneError",
} as const;

/** The theme's wash for each of the catalogue's tones. */
export const TONE_SOFT = {
  neutral: "toneNeutralSoft",
  accent: "toneAccentSoft",
  success: "toneGoodSoft",
  warning: "toneWarnSoft",
  danger: "toneErrorSoft",
} as const;

export type PanelTone = keyof typeof TONE_INK;

/** A tone prop as one of the catalogue's tones, or null for none. */
export function toneOf(value: unknown): PanelTone | null {
  return typeof value === "string" && Object.hasOwn(TONE_INK, value) ? (value as PanelTone) : null;
}

/** The catalogue's gap scale, as the phone's spacing steps. */
export const GAP_STEP = { none: null, xs: "2xs", sm: "sm", md: "lg", lg: "xl" } as const;

/** The space step for a gap prop; `fallback` when it names none. */
export function gapStep(value: unknown, fallback: keyof typeof GAP_STEP = "sm"): (typeof GAP_STEP)[keyof typeof GAP_STEP] {
  return typeof value === "string" && Object.hasOwn(GAP_STEP, value)
    ? GAP_STEP[value as keyof typeof GAP_STEP]
    : GAP_STEP[fallback];
}

/** A Box's length: points, or a whole percent. Undefined for anything else. */
export function boxLength(value: unknown): number | `${number}%` | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
  if (typeof value === "string" && /^\d{1,3}%$/u.test(value)) return value as `${number}%`;
  return undefined;
}

/** A Table's, CodeView's, Tree's or Timeline's own scroll height, in points; undefined for none. */
export const MAX_HEIGHT_POINTS: Record<string, number | undefined> = { sm: 256, md: 384, lg: 512, none: undefined };

// A Slider is drawn on stepped stops, at most this many, as the window's is.
const MAX_SLIDER_STOPS = 1001;

/** A slider's range and step, as the window reads them: a step finer than 1001 stops is widened. */
export function sliderStops(min: unknown, max: unknown, step: unknown): { min: number; max: number; step: number; count: number } {
  const low = typeof min === "number" ? min : 0;
  const rawHigh = typeof max === "number" ? max : 100;
  const high = rawHigh > low ? rawHigh : low + 1;
  const given = typeof step === "number" && step > 0 ? step : 1;
  const size = Math.max(given, (high - low) / (MAX_SLIDER_STOPS - 1));
  const count = Math.floor((high - low) / size + 1e-9) + 1;
  return { min: low, max: high, step: size, count };
}

/** The value at a stop of a slider, without floating point dust. */
export function sliderValue(stops: { min: number; step: number; count: number }, index: number): number {
  const at = Math.max(0, Math.min(stops.count - 1, index));
  return Number((stops.min + at * stops.step).toFixed(10));
}

/** The stop nearest a value. */
export function sliderIndex(stops: { min: number; step: number; count: number }, value: number): number {
  return Math.max(0, Math.min(stops.count - 1, Math.round((value - stops.min) / stops.step)));
}

const MINUTE_MS = 60_000;

/**
 * A moment brought inside `min` and `max`, rounded inward to the whole
 * minute, as the fields can only reach those. Null when no whole minute lies
 * between them, so there is no moment that the fields can set.
 */
export function withinBounds(at: number, min: number | undefined, max: number | undefined): number | null {
  const low = min === undefined ? undefined : Math.ceil(min / MINUTE_MS) * MINUTE_MS;
  const high = max === undefined ? undefined : Math.floor(max / MINUTE_MS) * MINUTE_MS;
  if (low !== undefined && high !== undefined && low > high) return null;
  if (low !== undefined && at < low) return low;
  if (high !== undefined && at > high) return high;
  return at;
}

/** A moment moved by whole days, at the same time of day in this phone's zone. */
export function shiftDays(at: number, days: number): number {
  const date = new Date(at);
  date.setDate(date.getDate() + days);
  return date.getTime();
}

/** Today at a time of day, in this phone's zone, on a whole minute: where a moment starts when there is none. */
export function todayAt(now: number, minutes: number): number {
  const date = new Date(now);
  date.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
  return date.getTime();
}

/** A day in the viewer's words, with its year when it is not this year's. */
export function dayWords(at: number, now: number, locale: string): string {
  const date = new Date(at);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  try {
    return date.toLocaleDateString(locale, {
      weekday: "short",
      day: "numeric",
      month: "short",
      ...(sameYear ? {} : { year: "numeric" }),
    });
  } catch {
    return date.toDateString();
  }
}

type Unit = "second" | "minute" | "hour" | "day";
const UNIT_MS: [Unit, number][] = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
  ["second", 1000],
];

/** How soon a relative time's words change: each second under a minute, then every 15 s, then every 5 minutes. */
export function relativeTimeTickMs(diffMs: number): number {
  const size = Math.abs(diffMs);
  return size < 60_000 ? 1000 : size < 3_600_000 ? 15_000 : 300_000;
}

/** `long` "5 minutes ago", `short` "5m ago", `duration` "5m", in the viewer's language. */
export function formatRelativeTime(at: number, now: number, format: RelativeTimeFormat, locale: string): string {
  const diff = at - now;
  const size = Math.abs(diff);
  const [unit, ms] = UNIT_MS.find(([, each]) => size >= each) ?? ["second", 1000];
  const value = Math.trunc(diff / ms);
  try {
    if (format === "duration")
      return new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "narrow" }).format(Math.abs(value));
    return new Intl.RelativeTimeFormat(locale, {
      numeric: format === "long" ? "auto" : "always",
      style: format === "long" ? "long" : "narrow",
    }).format(value, unit);
  } catch {
    return new Date(at).toLocaleString();
  }
}

/** The columns a table this wide shows; at least one always stays. */
export function visibleColumns<C extends { hideBelow?: "sm" | "md" }>(columns: readonly C[], width: number): C[] {
  const shown = columns.filter((column) => !column.hideBelow || width >= TABLE_BREAKPOINTS[column.hideBelow]);
  return shown.length > 0 ? shown : columns.slice(0, 1);
}

/**
 * A table's selection after a row is tapped: that one row for `single`, as a
 * click selects it in the window, and a toggle for `multiple`, since a phone
 * has no key to hold for one.
 */
export function toggledSelection(selected: readonly string[], key: string, mode: "single" | "multiple"): string[] {
  if (mode === "single") return [key];
  return selected.includes(key) ? selected.filter((each) => each !== key) : [...selected, key];
}

/** The sort that a press on a column asks for: the other way round on the column that sorts, else ascending. */
export function nextSort(
  sort: { column: string; direction: "asc" | "desc" } | undefined,
  column: string,
): { column: string; direction: "asc" | "desc" } {
  return sort?.column === column && sort.direction === "asc" ? { column, direction: "desc" } : { column, direction: "asc" };
}

export type TreeRow = { item: TreeItemData; depth: number; parent: string | null; loading?: true };

/** The rows a tree shows: each open item's children under it, a loading row for one whose children are not here yet. */
export function visibleTreeRows(items: readonly TreeItemData[], open: ReadonlySet<string>, loadingWords: string): TreeRow[] {
  const out: TreeRow[] = [];
  const walk = (level: readonly TreeItemData[], depth: number, parent: string | null) => {
    for (const item of level) {
      out.push({ item, depth, parent });
      if (!open.has(item.key)) continue;
      if (item.children) walk(item.children, depth + 1, item.key);
      else if (item.hasChildren)
        out.push({ item: { key: `${item.key}\u0000loading`, label: loadingWords }, depth: depth + 1, parent: item.key, loading: true });
    }
  };
  walk(items, 0, null);
  return out;
}

/** Whether a tree item opens. */
export function treeItemOpens(item: TreeItemData): boolean {
  return item.hasChildren === true || (item.children?.length ?? 0) > 0;
}

/** An agent choice as the picker hears it. */
export type AgentChoice = { cli: string; model?: string; effort?: string };

/** One choice as one comparable string, so a render that repeats it is the same value. */
export function encodeAgentChoice(choice: AgentChoice): string {
  return JSON.stringify([choice.cli, choice.model ?? null, choice.effort ?? null]);
}

export function decodeAgentChoice(value: string): AgentChoice | null {
  if (!value) return null;
  const [cli, model, effort] = JSON.parse(value) as [string, string | null, string | null];
  return { cli, ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
}

/**
 * The next choice when the person picks a runtime and a model in the sheet,
 * as the window's picker makes it: a model on the same runtime keeps the
 * effort, and another runtime's levels are its own.
 */
export function pickedAgentChoice(current: AgentChoice | null, cli: string, model: string | null): AgentChoice {
  const same = current?.cli === cli;
  return { cli, ...(model ? { model } : {}), ...(same && current?.effort ? { effort: current.effort } : {}) };
}
