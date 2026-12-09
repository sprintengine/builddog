import { Path } from "react-native-svg";

import { LifecycleGlyph, PullRequestStateGlyph, iconSize } from "../../../components/glyphs";
import { GlyphFrame } from "../../../components/glyphs/Glyph";
import type { LifecycleState } from "../../../components/glyphs/lifecycleTone";
import { useTheme } from "../../../theme/ThemeProvider";

// The glyphs that a surface panel names (`icon` props), drawn on the phone.
// Every name in the catalogue's list has its own; a name outside the list
// draws the neutral extension mark, as the window does. The lifecycle glyphs
// and the pull request marks ink themselves in their state's tone unless a
// caller gives the ink around them.

// Strokes on a 24-point box, drawn round, in the ink the caller gives.
/** The error mark: a cross in a circle. */
const CROSS_IN_CIRCLE = "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9 9l6 6M15 9l-6 6";

const PATHS: Record<string, string> = {
  add: "M12 5v14M5 12h14",
  delete: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  edit: "M4 20h4L19 9l-4-4L4 16v4zM13 7l4 4",
  refresh: "M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4",
  settings: "M4 6h16M4 12h16M4 18h16M8 4v4M15 10v4M10 16v4",
  check: "M5 12l5 5L20 7",
  close: "M6 6l12 12M18 6L6 18",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01",
  warning: "M12 3L2 20h20L12 3zM12 10v4M12 17h.01",
  error: CROSS_IN_CIRCLE,
  "open-external": "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  copy: "M8 8h12v12H8zM16 8V4H4v12h4",
  download: "M12 4v12M7 11l5 5 5-5M4 20h16",
  play: "M7 4l13 8-13 8V4z",
  stop: "M6 6h12v12H6z",
  more: "M6 12h.01M12 12h.01M18 12h.01",
  filter: "M4 5h16l-6 7v6l-4 2v-8L4 5z",
  branch: "M6 4v12M6 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 8c0 6-12 4-12 8",
  file: "M6 3h8l4 4v14H6zM14 3v4h4",
  folder: "M3 6h6l2 2h10v11H3z",
  terminal: "M4 5h16v14H4zM7 9l3 3-3 3M12 15h5",
  agent: "M5 9h14v10H5zM12 5v4M9 14h.01M15 14h.01",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  rocket: "M5 19l3-1 8-8a6 6 0 0 0 3-6 6 6 0 0 0-6 3l-8 8-1 3zM9 15l-2-2",
  database:
    "M4 6c0 1.7 3.6 3 8 3s8-1.3 8-3-3.6-3-8-3-8 1.3-8 3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  extension: "M10 4a2 2 0 1 1 4 0v2h4v4h-2a2 2 0 1 0 0 4h2v4h-4v-2a2 2 0 1 0-4 0v2H6v-4h2a2 2 0 1 0 0-4H6V6h4z",
  chat: "M4 5h16v11H9l-5 4z",
  schedule: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
  spark: "M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z",
  lock: "M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3",
  notes: "M6 3h12v18H6zM9 8h6M9 12h6M9 16h4",
  mockup: "M3 5h18v12H3zM8 21h8M12 17v4",
};

const LIFECYCLE: Record<string, LifecycleState> = {
  "lifecycle-todo": "todo",
  "lifecycle-idea": "idea",
  "lifecycle-ready": "ready",
  "lifecycle-in-progress": "in_progress",
  // The phone's glyphs have no shape of their own for blocked: the "!" of
  // work that waits on someone reads closest.
  "lifecycle-needs-input": "needs_input",
  "lifecycle-blocked": "needs_input",
  "lifecycle-paused": "paused",
  "lifecycle-done": "done",
  "lifecycle-failed": "failed",
  "lifecycle-archived": "archived",
};

const PULL_REQUEST = {
  "pull-request": { state: "open", tone: "toneGood" },
  "pull-request-merged": { state: "merged", tone: "toneMerged" },
  "pull-request-closed": { state: "closed", tone: "toneError" },
} as const;

/** The glyph for an icon name, in `color` (the state's own for a lifecycle or pull request glyph, unless `inked`). */
export function PanelIcon({
  name,
  color,
  size = iconSize.sm,
  label,
  inked = false,
}: {
  name: string;
  color: string;
  size?: number;
  /** Its name for a screen reader; absent, the glyph is decoration. */
  label?: string;
  /** Draw a self-inking glyph in `color` rather than its state's tone. */
  inked?: boolean;
}) {
  const { colors } = useTheme();
  const lifecycle = Object.hasOwn(LIFECYCLE, name) ? LIFECYCLE[name] : undefined;
  if (lifecycle && !inked) return <LifecycleGlyph state={lifecycle} live={false} size={size} {...(label ? { label } : {})} />;
  if (Object.hasOwn(PULL_REQUEST, name)) {
    const mark = PULL_REQUEST[name as keyof typeof PULL_REQUEST];
    return (
      <PullRequestStateGlyph
        state={mark.state}
        color={inked ? color : colors[mark.tone]}
        size={size}
        {...(label ? { label } : {})}
      />
    );
  }
  const path = (Object.hasOwn(PATHS, name) ? PATHS[name] : undefined) ?? (lifecycle ? PATHS.check : PATHS.extension);
  return (
    <GlyphFrame viewBox="0 0 24 24" color={color} size={size} {...(label ? { label } : {})}>
      <Path d={path} stroke="currentColor" strokeWidth={name === "more" ? 3 : 1.8} strokeLinecap="round" strokeLinejoin="round" />
    </GlyphFrame>
  );
}
