import { Circle, Path, Rect } from "react-native-svg";

import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeColors } from "../../theme/tokens";
import { GlyphFrame, iconSize, type GlyphProps } from "./Glyph";
import { DrawingParts } from "./MachineGlyph";
import { REMOTE_MACHINE_DRAWING } from "./machineMarks";

// The studio's own marks, ported to the phone: words give way to glyphs.
//
// The folder and the remote machine are copied coordinate-for-coordinate from
// the desktop renderer's AppIcons.tsx — `FolderGlyphIcon` and
// `RemoteMachineGlyph` (the Beam) — because a project and a machine have to
// wear the SAME mark on both surfaces or the chip stops being recognisable. They draw on
// the 16 grid the desktop draws them on, so nothing is rescaled by hand.
//
// The rest are drawn fresh at this file's one house stroke, the same way
// ChromeIcons is: they are chrome the desktop has no phone-shaped equivalent of.
// Ink is `textMuted` at rest, like every other chrome mark.

const STROKE = 1.4;

interface AppGlyphProps extends GlyphProps {
  /** Ink token. A chip passes `textMuted`; a danger menu row passes `toneError`. */
  tone?: keyof ThemeColors;
  /**
   * A literal colour, winning over `tone`.
   *
   * For the one ink that is not a token and cannot be: a project's hue is a
   * degree the desktop hashed, so it is one of 360 colours resolved at render
   * (theme/projectHue.ts) rather than a name in the palette. Everything else
   * should keep passing `tone` — an arbitrary colour on a glyph is how a design
   * system stops being one.
   */
  ink?: string | null;
}

function useInk(tone: keyof ThemeColors = "textMuted", ink?: string | null): string {
  const { colors } = useTheme();
  return ink ?? colors[tone];
}

// ── The studio's three, verbatim ──────────────────────────────────────────

/** A folder — the project chip's mark. Desktop `FolderGlyphIcon`. */
export function FolderGlyph({ tone, size = iconSize.xs, label, ink }: AppGlyphProps) {
  return (
    <GlyphFrame viewBox="0 0 16 16" color={useInk(tone, ink)} size={size} label={label}>
      <Path
        d="M2 4.5C2 3.67 2.67 3 3.5 3H6.5L8 4.5H12.5C13.33 4.5 14 5.17 14 6V11.5C14 12.33 13.33 13 12.5 13H3.5C2.67 13 2 12.33 2 11.5V4.5Z"
        stroke="currentColor"
        strokeWidth={STROKE}
      />
    </GlyphFrame>
  );
}

/**
 * A speech bubble drawn in dashes: a chat with no project, where a project's
 * folder would be. In the disabled ink, since "No project" is not a project
 * and has no colour of its own. Desktop `NoProjectGlyph`.
 */
export function NoProjectGlyph({ tone = "textDisabled", size = iconSize.xs, label }: AppGlyphProps) {
  return (
    <GlyphFrame viewBox="0 0 16 16" color={useInk(tone)} size={size} label={label}>
      <Path
        d="M3.25 3.5h9.5c.7 0 1.25.55 1.25 1.25v5.5c0 .7-.55 1.25-1.25 1.25H7.5L4.75 13.5v-2H3.25C2.55 11.5 2 10.95 2 10.25v-5.5c0-.7.55-1.25 1.25-1.25Z"
        stroke="currentColor"
        strokeWidth={STROKE}
        strokeLinejoin="round"
        strokeDasharray="2 1.6"
      />
    </GlyphFrame>
  );
}

/**
 * The Beam: a screen reached over the air — another machine, in general.
 * Desktop `remote-machine.svg`. A paired desktop that has said what it is wears
 * its own machine mark (`MachineGlyph`) instead.
 */
export function RemoteMachineGlyph({ tone, size = iconSize.xs, label }: AppGlyphProps) {
  return (
    <GlyphFrame viewBox="0 0 16 16" color={useInk(tone)} size={size} label={label}>
      <DrawingParts parts={REMOTE_MACHINE_DRAWING} />
    </GlyphFrame>
  );
}

/** An open door: an extension's door that ships no glyph of its own. */
export function DoorGlyph({ tone, size = iconSize.xs, label }: AppGlyphProps) {
  return (
    <GlyphFrame viewBox="0 0 16 16" color={useInk(tone)} size={size} label={label}>
      <Path d="M3 14V3.5A1.5 1.5 0 0 1 4.5 2h7A1.5 1.5 0 0 1 13 3.5V14" stroke="currentColor" strokeWidth={STROKE} strokeLinecap="round" />
      <Path d="M2 14h12" stroke="currentColor" strokeWidth={STROKE} strokeLinecap="round" />
      <Circle cx={10.25} cy={8.5} r={0.9} fill="currentColor" />
    </GlyphFrame>
  );
}

// ── Chrome the phone needs ────────────────────────────────────────────────

/** A bell — the notices button. */
export function BellIcon({ tone, size = iconSize.md, label }: AppGlyphProps) {
  return (
    <GlyphFrame viewBox="0 0 16 16" color={useInk(tone)} size={size} label={label}>
      <Path
        d="M4 11V7.5a4 4 0 118 0V11l1 1.5H3L4 11z"
        stroke="currentColor"
        strokeWidth={STROKE}
        strokeLinejoin="round"
      />
      <Path d="M6.5 14h3" stroke="currentColor" strokeWidth={STROKE} strokeLinecap="round" />
    </GlyphFrame>
  );
}

/**
 * A clock face — a scheduled agent, a time still to come. Copied from the
 * desktop's `ScheduleGlyph`, so a schedule wears the same mark on both.
 */
export function ScheduleIcon({ tone, size = iconSize.md, label, ink }: AppGlyphProps) {
  return (
    <GlyphFrame viewBox="0 0 16 16" color={useInk(tone, ink)} size={size} label={label}>
      <Circle cx="8" cy="8" r="5.6" stroke="currentColor" strokeWidth={STROKE} />
      <Path d="M8 4.9V8l2.1 1.4" stroke="currentColor" strokeWidth={STROKE} strokeLinecap="round" strokeLinejoin="round" />
    </GlyphFrame>
  );
}

/** Three dots — the thread's one overflow button. */
export function MoreIcon({ tone, size = iconSize.md, label }: AppGlyphProps) {
  const ink = useInk(tone);
  return (
    <GlyphFrame viewBox="0 0 16 16" color={ink} size={size} label={label}>
      <Circle cx="3.5" cy="8" r="1.2" fill="currentColor" />
      <Circle cx="8" cy="8" r="1.2" fill="currentColor" />
      <Circle cx="12.5" cy="8" r="1.2" fill="currentColor" />
    </GlyphFrame>
  );
}

/** A plus — compose, and "add a folder". */
export function PlusIcon({ tone, size = iconSize.md, label }: AppGlyphProps) {
  return (
    <GlyphFrame viewBox="0 0 16 16" color={useInk(tone)} size={size} label={label}>
      <Path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </GlyphFrame>
  );
}

/** A tick — a chosen option, and the git sheet's Commit row. */
export function CheckIcon({ tone, size = iconSize.md, label }: AppGlyphProps) {
  return (
    <GlyphFrame viewBox="0 0 16 16" color={useInk(tone)} size={size} label={label}>
      <Path d="M3 8.5l3 3 7-7" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </GlyphFrame>
  );
}

/**
 * Two sheets, one over the other: copy. The desktop's `CopyIcon`, redrawn on
 * the 16 grid at the house stroke.
 */
export function CopyIcon({ tone, size = iconSize.sm, label }: AppGlyphProps) {
  return (
    <GlyphFrame viewBox="0 0 16 16" color={useInk(tone)} size={size} label={label}>
      <Rect x="6" y="6" width="7.5" height="7.5" rx="1.4" stroke="currentColor" strokeWidth={STROKE} />
      <Path
        d="M3.5 10H3a1 1 0 0 1-1-1V3.4A1.4 1.4 0 0 1 3.4 2H9a1 1 0 0 1 1 1v.5"
        stroke="currentColor"
        strokeWidth={STROKE}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </GlyphFrame>
  );
}

/**
 * The quote mark, the desktop's `QuoteGlyph` coordinate for coordinate: two
 * opening quotation marks, "carry these words into what I write next".
 */
export function QuoteIcon({ tone, size = iconSize.sm, label, ink }: AppGlyphProps) {
  return (
    <GlyphFrame viewBox="0 0 16 16" color={useInk(tone, ink)} size={size} label={label}>
      <Path
        d="M3 9.5h3V13H3V9.5Zm0 0c0-2.5.8-4.2 3-5.5M9.5 9.5h3V13h-3V9.5Zm0 0c0-2.5.8-4.2 3-5.5"
        stroke="currentColor"
        strokeWidth={STROKE}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </GlyphFrame>
  );
}

/**
 * A round speech bubble, the desktop's `CommentGlyph` coordinate for
 * coordinate: put a comment on a place in what is being looked at.
 */
export function CommentIcon({ tone, size = iconSize.sm, label, ink }: AppGlyphProps) {
  return (
    <GlyphFrame viewBox="0 0 16 16" color={useInk(tone, ink)} size={size} label={label}>
      <Path
        d="M8 2.6c3.3 0 5.8 2.2 5.8 5s-2.5 5-5.8 5c-.8 0-1.6-.1-2.3-.4l-2.9 1.1.8-2.6c-.9-.8-1.4-1.9-1.4-3.1 0-2.8 2.5-5 5.8-5Z"
        stroke="currentColor"
        strokeWidth={STROKE}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </GlyphFrame>
  );
}

/**
 * An arrow into a tray — an update waiting to be downloaded. The desktop rail's
 * update glyph (lucide "download"), scaled onto the 16 grid at the house stroke.
 */
export function DownloadIcon({ tone, size = iconSize.md, label }: AppGlyphProps) {
  return (
    <GlyphFrame viewBox="0 0 16 16" color={useInk(tone)} size={size} label={label}>
      <Path d="M8 10V2M4.67 6.67 8 10l3.33-3.33" stroke="currentColor" strokeWidth={STROKE} strokeLinecap="round" strokeLinejoin="round" />
      <Path
        d="M14 10v2.67A1.33 1.33 0 0112.67 14H3.33A1.33 1.33 0 012 12.67V10"
        stroke="currentColor"
        strokeWidth={STROKE}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </GlyphFrame>
  );
}

/** An arrow leaving a tray: hand something to another app. The download glyph turned the other way. */
export function ShareIcon({ tone, size = iconSize.md, label }: AppGlyphProps) {
  return (
    <GlyphFrame viewBox="0 0 16 16" color={useInk(tone)} size={size} label={label}>
      <Path d="M8 10V2M4.67 5.33 8 2l3.33 3.33" stroke="currentColor" strokeWidth={STROKE} strokeLinecap="round" strokeLinejoin="round" />
      <Path
        d="M14 9.33v3.34A1.33 1.33 0 0112.67 14H3.33A1.33 1.33 0 012 12.67V9.33"
        stroke="currentColor"
        strokeWidth={STROKE}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </GlyphFrame>
  );
}

/**
 * A clockwise arrow coming round — a downloaded update, ready to install over
 * this one. The desktop rail's restart glyph (lucide "rotate-cw"), on the 16 grid.
 */
export function InstallUpdateIcon({ tone, size = iconSize.md, label }: AppGlyphProps) {
  return (
    <GlyphFrame viewBox="0 0 16 16" color={useInk(tone)} size={size} label={label}>
      <Path
        d="M14 8a6 6 0 11-6-6c1.68 0 3.29.67 4.49 1.83L14 5.33M14 2v3.33h-3.33"
        stroke="currentColor"
        strokeWidth={STROKE}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </GlyphFrame>
  );
}

/**
 * A folder holding a commit node: a checkout in its own directory. Desktop
 * `glyphs/worktree.svg`; New's context strip names a worktree with it.
 */
export function WorktreeGlyph({ tone, size = iconSize.xs, label }: AppGlyphProps) {
  return (
    <GlyphFrame viewBox="0 0 16 16" color={useInk(tone)} size={size} label={label}>
      <Path
        d="M1.75 4.75c0-.83.67-1.5 1.5-1.5h3.1l1.5 1.5h5.4c.83 0 1.5.67 1.5 1.5v6c0 .83-.67 1.5-1.5 1.5H3.25c-.83 0-1.5-.67-1.5-1.5z"
        stroke="currentColor"
        strokeWidth={1.3}
        strokeLinejoin="round"
      />
      <Circle cx="8" cy="9.6" r="1.25" fill="none" stroke="currentColor" strokeWidth={1.2} />
      <Path d="M4.25 9.6h2.5M9.25 9.6h2.5" stroke="currentColor" strokeWidth={1.2} strokeLinecap="round" />
    </GlyphFrame>
  );
}

/** A git branch. Desktop `glyphs/git-branch.svg`. */
export function BranchGlyph({ tone, size = iconSize.xs, label }: AppGlyphProps) {
  return (
    <GlyphFrame viewBox="0 0 16 16" color={useInk(tone)} size={size} label={label}>
      <Circle cx="4.5" cy="4" r="1.7" stroke="currentColor" strokeWidth={STROKE} />
      <Circle cx="4.5" cy="12" r="1.7" stroke="currentColor" strokeWidth={STROKE} />
      <Circle cx="11.5" cy="5.5" r="1.7" stroke="currentColor" strokeWidth={STROKE} />
      <Path
        d="M4.5 5.7v4.6M11.5 7.2c0 2.4-3.2 2.3-7 2.9"
        stroke="currentColor"
        strokeWidth={STROKE}
        strokeLinecap="round"
      />
    </GlyphFrame>
  );
}

/** A half-filled disc — the appearance row. */
export function AppearanceIcon({ tone, size = iconSize.md, label }: AppGlyphProps) {
  return (
    <GlyphFrame viewBox="0 0 16 16" color={useInk(tone)} size={size} label={label}>
      <Circle cx="8" cy="8" r="5.2" stroke="currentColor" strokeWidth={STROKE} />
      <Path d="M8 2.8a5.2 5.2 0 0 1 0 10.4z" fill="currentColor" />
    </GlyphFrame>
  );
}

// ── What the agent touched: the chat page's rows ─────────────────────────
// The desktop pane's own tab glyphs (`pane/paneKinds.tsx`), on the same 16
// grid, so a row reads the same on both: Diff, Browser, Agents and
// Library.

/** Plus over minus in a frame: what a chat changed. Desktop `DiffGlyph`. */
export function DiffGlyph({ tone, size = iconSize.xs, label, ink }: AppGlyphProps) {
  return (
    <GlyphFrame viewBox="0 0 16 16" color={useInk(tone, ink)} size={size} label={label}>
      <Rect x={2.25} y={2.25} width={11.5} height={11.5} rx={2.25} stroke="currentColor" strokeWidth={STROKE} />
      <Path d="M8 4.75v4M6 6.75h4M6 11h4" stroke="currentColor" strokeWidth={STROKE} strokeLinecap="round" />
    </GlyphFrame>
  );
}

/** A globe: the page the agent drove. Desktop `BrowserGlyph`. */
export function BrowserGlyph({ tone, size = iconSize.xs, label, ink }: AppGlyphProps) {
  return (
    <GlyphFrame viewBox="0 0 16 16" color={useInk(tone, ink)} size={size} label={label}>
      <Circle cx={8} cy={8} r={6} stroke="currentColor" strokeWidth={STROKE} />
      <Path
        d="M2 8h12M8 2c2 2 2 10 0 12M8 2c-2 2-2 10 0 12"
        stroke="currentColor"
        strokeWidth={STROKE}
        strokeLinecap="round"
      />
    </GlyphFrame>
  );
}

/** A small robot: the agents the chat sent off. Desktop `AgentsGlyph`. */
export function AgentsGlyph({ tone, size = iconSize.xs, label, ink }: AppGlyphProps) {
  return (
    <GlyphFrame viewBox="0 0 16 16" color={useInk(tone, ink)} size={size} label={label}>
      <Rect x={3} y={5.4} width={10} height={7.8} rx={2.4} stroke="currentColor" strokeWidth={STROKE} />
      <Path d="M8 5.4V3" stroke="currentColor" strokeWidth={STROKE} strokeLinecap="round" />
      <Path d="M6.2 8.6v1.4M9.8 8.6v1.4" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" />
    </GlyphFrame>
  );
}

/** A picture in a frame: the chat's pictures. Desktop `LibraryGlyph`. */
export function LibraryGlyph({ tone, size = iconSize.xs, label, ink }: AppGlyphProps) {
  return (
    <GlyphFrame viewBox="0 0 16 16" color={useInk(tone, ink)} size={size} label={label}>
      <Rect x={2} y={3} width={12} height={10} rx={1.5} stroke="currentColor" strokeWidth={STROKE} />
      <Circle cx={6} cy={6.6} r={1.2} stroke="currentColor" strokeWidth={1.3} />
      <Path
        d="M2.6 12.2 6 9l2.4 2.2 2-1.8 3 2.6"
        stroke="currentColor"
        strokeWidth={STROKE}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </GlyphFrame>
  );
}

/**
 * A node joined to four around it: a knowledge base. The "+"'s
 * Knowledge base row. Desktop `KnowledgeGlyph`, coordinate for coordinate.
 */
/** Two steps joined into a third: a workflow, as the desktop's (`design-system/glyphs/workflow.svg`). */
export function WorkflowGlyph({ tone, size = iconSize.sm, label, ink }: AppGlyphProps) {
  return (
    <GlyphFrame viewBox="0 0 16 16" color={useInk(tone, ink)} size={size} label={label}>
      <Rect x="2" y="2.6" width="4" height="3.4" rx="0.9" stroke="currentColor" strokeWidth={1.3} />
      <Rect x="10" y="2.6" width="4" height="3.4" rx="0.9" stroke="currentColor" strokeWidth={1.3} />
      <Rect x="6" y="10" width="4" height="3.4" rx="0.9" stroke="currentColor" strokeWidth={1.3} />
      <Path
        d="M6 4.3h4M12 6v1.6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6M8 8.6V10"
        stroke="currentColor"
        strokeWidth={1.3}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </GlyphFrame>
  );
}

/** A page laid out: an artifact that is one. Desktop `MockupGlyph`. */
export function MockupGlyph({ tone, size = iconSize.sm, label, ink }: AppGlyphProps) {
  return (
    <GlyphFrame viewBox="0 0 16 16" color={useInk(tone, ink)} size={size} label={label}>
      <Rect x="2.25" y="2.75" width="11.5" height="10.5" rx="1.5" stroke="currentColor" strokeWidth={STROKE} />
      <Rect x="4.5" y="7.75" width="3" height="3.25" rx="0.5" stroke="currentColor" strokeWidth={1.2} />
      <Path d="M2.25 5.5h11.5M9.5 8.25h2M9.5 10.5h2" stroke="currentColor" strokeWidth={STROKE} strokeLinecap="round" />
    </GlyphFrame>
  );
}

export function KnowledgeGlyph({ tone, size = iconSize.sm, label, ink }: AppGlyphProps) {
  return (
    <GlyphFrame viewBox="0 0 16 16" color={useInk(tone, ink)} size={size} label={label}>
      <Circle cx="8" cy="8" r="1.9" stroke="currentColor" strokeWidth={1.3} />
      <Circle cx="3.2" cy="3.9" r="1.3" stroke="currentColor" strokeWidth={1.3} />
      <Circle cx="12.8" cy="3.9" r="1.3" stroke="currentColor" strokeWidth={1.3} />
      <Circle cx="3.2" cy="12.1" r="1.3" stroke="currentColor" strokeWidth={1.3} />
      <Circle cx="12.8" cy="12.1" r="1.3" stroke="currentColor" strokeWidth={1.3} />
      <Path
        d="M6.6 6.8 4.2 4.7M9.4 6.8l2.4-2.1M6.6 9.2l-2.4 2.1M9.4 9.2l2.4 2.1"
        stroke="currentColor"
        strokeWidth={1.3}
        strokeLinecap="round"
      />
    </GlyphFrame>
  );
}
