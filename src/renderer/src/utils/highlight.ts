import type { HighlightColor, Workspace, WorkspaceHighlight } from '../../../shared/workspace'
import { copy } from '../../../shared/copy'

export const HIGHLIGHT_COLORS: HighlightColor[] = ['red', 'orange', 'amber', 'green', 'blue', 'purple', 'pink']

type HighlightSwatch = {
  label: string
  hex: string
  // Tailwind class fragments for the sidebar row's lit treatment.
  // Mirrors the panel-design-system Tier-2 selection pattern but with
  // the highlight color in place of the module accent.
  border: string // border-l-[color]
  bg: string // bg-[deep-fill] — bright fill for the active/selected row
  dimBg: string // lower-strength fill for inactive highlighted rows (full width)
  text: string // text color for active row label
}

const swatches: Record<HighlightColor, HighlightSwatch> = {
  red: {
    label: copy.utils.highlight.red,
    hex: '#ff5a5f',
    border: 'border-l-[#ff5a5f]',
    bg: 'highlight-bg-red',
    dimBg: 'highlight-bg-dim-red',
    // not-copy: a CSS class name, which no person reads.
    text: 'highlight-text-red',
  },
  orange: {
    label: copy.utils.highlight.orange,
    hex: '#ff8c42',
    border: 'border-l-[#ff8c42]',
    bg: 'highlight-bg-orange',
    dimBg: 'highlight-bg-dim-orange',
    // not-copy: a CSS class name, which no person reads.
    text: 'highlight-text-orange',
  },
  amber: {
    label: copy.utils.highlight.amber,
    hex: '#ffbf2f',
    border: 'border-l-[#ffbf2f]',
    bg: 'highlight-bg-amber',
    dimBg: 'highlight-bg-dim-amber',
    // not-copy: a CSS class name, which no person reads.
    text: 'highlight-text-amber',
  },
  green: {
    label: copy.utils.highlight.green,
    hex: '#30d158',
    border: 'border-l-[#30d158]',
    bg: 'highlight-bg-green',
    dimBg: 'highlight-bg-dim-green',
    // not-copy: a CSS class name, which no person reads.
    text: 'highlight-text-green',
  },
  blue: {
    label: copy.utils.highlight.blue,
    hex: '#5c7cff',
    border: 'border-l-[#5c7cff]',
    bg: 'highlight-bg-blue',
    dimBg: 'highlight-bg-dim-blue',
    // not-copy: a CSS class name, which no person reads.
    text: 'highlight-text-blue',
  },
  purple: {
    label: copy.utils.highlight.purple,
    hex: '#a78bfa',
    border: 'border-l-[#a78bfa]',
    bg: 'highlight-bg-purple',
    dimBg: 'highlight-bg-dim-purple',
    // not-copy: a CSS class name, which no person reads.
    text: 'highlight-text-purple',
  },
  pink: {
    label: copy.utils.highlight.pink,
    hex: '#ff7eb3',
    border: 'border-l-[#ff7eb3]',
    bg: 'highlight-bg-pink',
    dimBg: 'highlight-bg-dim-pink',
    // not-copy: a CSS class name, which no person reads.
    text: 'highlight-text-pink',
  },
}

export function getHighlightSwatch(color: HighlightColor): HighlightSwatch {
  return swatches[color]
}

// Shared with main, whose rest sweep never settles a starred chat.
export { isStarred } from '../../../shared/workspace-lifecycle'

function getHighlightColor(highlight: WorkspaceHighlight | undefined | null): HighlightColor | null {
  return highlight?.color ?? null
}

// True when the highlight should override the workspace's mode-accent
// treatment (sidebar row, breadcrumb icon).
export function hasHighlightOverride(highlight: WorkspaceHighlight | undefined | null): boolean {
  return getHighlightColor(highlight) !== null
}

// Effective accent for a workspace anywhere outside the sidebar: its highlight
// color. A workspace without one returns null so callers can render a neutral
// treatment instead of an arbitrary tint.
export function getWorkspaceAccentHex(workspace: Pick<Workspace, 'highlight'>): string | null {
  const color = getHighlightColor(workspace.highlight)
  return color && swatches[color].hex
}
