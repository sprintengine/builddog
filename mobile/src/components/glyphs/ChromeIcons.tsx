import { Circle, G, Path } from "react-native-svg";

import type { MarkdownAlertKind } from "../../../../src/shared/conversation/markdownAlerts";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeColors } from "../../theme/tokens";
import { GlyphFrame, iconSize, type GlyphProps } from "./Glyph";

// Navigation and control icons for the shell. Unlike the lifecycle vocabulary
// — which is ported shape-for-shape — chrome is drawn fresh on the
// 16 grid at one house stroke, because a tab bar has to read as a single family
// and the desktop's chrome comes off a 24 grid at a lighter relative weight.
// Where the desktop has an equivalent mark, its geometry is followed.
//
// Chrome inks from `textMuted` at rest and `accentPrimary` when active — the
// one accent the view is allowed.

const STROKE = 1.4;

interface ChromeIconProps extends GlyphProps {
  /** Ink token. Tab bars pass `accentPrimary` for the active tab. */
  tone?: keyof ThemeColors;
}

function useChromeInk(tone: keyof ThemeColors = "textMuted"): string {
  const { colors } = useTheme();
  return colors[tone];
}

/** A star: a chat kept in sight. */
export function StarIcon({ tone, size = iconSize.sm, label }: ChromeIconProps) {
  const ink = useChromeInk(tone);
  return (
    <GlyphFrame viewBox="0 0 16 16" color={ink} size={size} label={label}>
      <Path
        d="M8 2.2l1.75 3.6 3.95.55-2.87 2.75.7 3.9L8 11.15 4.47 13l.7-3.9L2.3 6.35l3.95-.55L8 2.2z"
        stroke="currentColor"
        strokeWidth={STROKE}
        strokeLinejoin="round"
      />
    </GlyphFrame>
  );
}

/** A pencil: words that can be changed where they stand. */
export function PencilIcon({ tone, size = iconSize.sm, label }: ChromeIconProps) {
  const ink = useChromeInk(tone);
  return (
    <GlyphFrame viewBox="0 0 16 16" color={ink} size={size} label={label}>
      <Path
        d="M3 13l.6-2.8 7-7a1.5 1.5 0 0 1 2.2 2.2l-7 7L3 13zM9.4 4.4l2.2 2.2"
        stroke="currentColor"
        strokeWidth={STROKE}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </GlyphFrame>
  );
}

/** A bolt — the access a new chat's agent runs with (New chat's access chip). */
export function BoltIcon({ tone, size = iconSize.sm, label }: ChromeIconProps) {
  const ink = useChromeInk(tone);

  return (
    <GlyphFrame viewBox="0 0 16 16" color={ink} size={size} label={label}>
      <Path
        d="M9 2.2 3.9 9h3.3l-.7 4.8L11.9 7H8.3z"
        stroke="currentColor"
        strokeWidth={STROKE}
        strokeLinejoin="round"
      />
    </GlyphFrame>
  );
}

const ALERT_PATHS: Record<MarkdownAlertKind, string> = {
  note: "M8 13.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM8 7.5v3.25M8 5.25h.01",
  tip: "M6 11.5h4M6.5 13.5h3M5.9 9.6A4 4 0 1 1 10.1 9.6c-.4.35-.6.8-.6 1.3v.6h-3v-.6c0-.5-.2-.95-.6-1.3Z",
  important: "M3 3.5h10v7.5H8L5 13.5V11H3V3.5ZM8 5.5v2.5M8 9.75h.01",
  warning: "M8 2.5 14 13H2L8 2.5ZM8 6.5V9.25M8 11.25h.01",
  caution: "M5.7 2.5h4.6l3.2 3.2v4.6l-3.2 3.2H5.7l-3.2-3.2V5.7l3.2-3.2ZM8 5.25V8.5M8 10.75h.01",
};

/** A document's alert, by its kind: the desktop's `MarkdownAlertGlyph`. */
export function AlertGlyph({ kind, tone, size = iconSize.sm, label }: ChromeIconProps & { kind: MarkdownAlertKind }) {
  const ink = useChromeInk(tone);

  return (
    <GlyphFrame viewBox="0 0 16 16" color={ink} size={size} label={label}>
      <Path d={ALERT_PATHS[kind]} stroke="currentColor" strokeWidth={STROKE} strokeLinecap="round" strokeLinejoin="round" />
    </GlyphFrame>
  );
}

// ── Controls ──────────────────────────────────────────────────────────────

/** Ring, hub, and eight teeth. The affordance for "configure this surface". */
export function GearIcon({ tone, size = iconSize.sm, label }: ChromeIconProps) {
  const ink = useChromeInk(tone);

  return (
    <GlyphFrame viewBox="0 0 16 16" color={ink} size={size} label={label}>
      <Circle cx="8" cy="8" r="3.9" stroke="currentColor" strokeWidth={STROKE} />
      <Circle cx="8" cy="8" r="1.6" stroke="currentColor" strokeWidth={STROKE} />
      <Path
        d="M8 4.1V2.8M8 11.9v1.3M4.1 8H2.8M11.9 8h1.3M5.24 5.24 4.32 4.32M10.76 10.76l.92.92M10.76 5.24l.92-.92M5.24 10.76l-.92.92"
        stroke="currentColor"
        strokeWidth={STROKE}
        strokeLinecap="round"
      />
    </GlyphFrame>
  );
}

export type ChevronDirection = "up" | "right" | "down" | "left";

const CHEVRON_ROTATION: Record<ChevronDirection, number> = {
  down: 0,
  left: 90,
  up: 180,
  right: 270,
};

/** One chevron, four ways. Down is the drawn shape; the rest rotate about centre. */
export function ChevronIcon({
  direction = "down",
  tone,
  size = iconSize.sm,
  label,
}: ChromeIconProps & { direction?: ChevronDirection }) {
  const ink = useChromeInk(tone);

  return (
    <GlyphFrame viewBox="0 0 16 16" color={ink} size={size} label={label}>
      <G rotation={CHEVRON_ROTATION[direction]} origin="8, 8">
        <Path
          d="M4.2 6.4 8 10.2l3.8-3.8"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </G>
    </GlyphFrame>
  );
}

export function CloseIcon({ tone, size = iconSize.sm, label }: ChromeIconProps) {
  const ink = useChromeInk(tone);

  return (
    <GlyphFrame viewBox="0 0 16 16" color={ink} size={size} label={label}>
      <Path d="M4.4 4.4 11.6 11.6M11.6 4.4 4.4 11.6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </GlyphFrame>
  );
}

/** Play a video or a sound: the desktop's `PlayGlyph`. */
export function PlayIcon({ tone, size = iconSize.sm, label }: ChromeIconProps) {
  const ink = useChromeInk(tone);

  return (
    <GlyphFrame viewBox="0 0 16 16" color={ink} size={size} label={label}>
      <Path
        d="M5.25 3.9v8.2a.6.6 0 0 0 .92.5l6.2-4.1a.6.6 0 0 0 0-1l-6.2-4.1a.6.6 0 0 0-.92.5Z"
        stroke="currentColor"
        strokeWidth={STROKE}
        strokeLinejoin="round"
      />
    </GlyphFrame>
  );
}

/** Two corners pulled outward: open something at full size. */
export function ExpandIcon({ tone, size = iconSize.sm, label }: ChromeIconProps) {
  const ink = useChromeInk(tone);

  return (
    <GlyphFrame viewBox="0 0 16 16" color={ink} size={size} label={label}>
      <Path
        d="M9.5 2.75h3.75V6.5M13.25 2.75 9.25 6.75M6.5 13.25H2.75V9.5M2.75 13.25l4-4"
        stroke="currentColor"
        strokeWidth={STROKE}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </GlyphFrame>
  );
}

/** Two corners pushed inward: back to the smaller size. Expand's reverse. */
export function CollapseIcon({ tone, size = iconSize.sm, label }: ChromeIconProps) {
  const ink = useChromeInk(tone);

  return (
    <GlyphFrame viewBox="0 0 16 16" color={ink} size={size} label={label}>
      <Path
        d="M9.25 3v3.75H13M9.25 6.75l4-4M6.75 13V9.25H3M6.75 9.25l-4 4"
        stroke="currentColor"
        strokeWidth={STROKE}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </GlyphFrame>
  );
}

export function SearchIcon({ tone, size = iconSize.sm, label }: ChromeIconProps) {
  const ink = useChromeInk(tone);

  return (
    <GlyphFrame viewBox="0 0 16 16" color={ink} size={size} label={label}>
      <Circle cx="7" cy="7" r="3.6" stroke="currentColor" strokeWidth={STROKE} />
      <Path d="M9.7 9.7 13.2 13.2" stroke="currentColor" strokeWidth={STROKE} strokeLinecap="round" />
    </GlyphFrame>
  );
}
