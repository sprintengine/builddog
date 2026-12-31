import type { SurfaceIconComponent } from '../../../modules/renderer-host'
import { windowPolicyAllows } from '../../../studio/policyFeatures'
import type { WorkspacePaneTabKind } from '../../../../../shared/workspace'
import { copy } from '../../../../../shared/copy'
import { ExtensionsGlyph } from '../../AppIcons'
import { MockupGlyph } from '../../ui/CommonGlyphs'

// The kinds the workspace pane can open, in the order the "+" menu and the
// empty-state launcher list them. A kind whose module is disabled is absent
// from both, not present-but-empty.

// What the launcher and the "+" menu can pick: every tab kind, plus the ids of
// the rows that extensions add, which are open strings because the shell cannot
// know them. The `(string & {})` arm keeps editor completion on the tab kinds.
export type PaneLaunchKind = WorkspacePaneTabKind | (string & {})

export type PaneKindDefinition = {
  kind: PaneLaunchKind
  label: string
  // The letter that opens the kind while the "+" menu or the launcher has
  // focus. Uppercase, as the hint column prints it.
  letter: string
  // Capability module the kind belongs to; undefined for core kinds.
  moduleId?: string
  // The same component type a module hands the host, so a contributed row's
  // glyph and a built-in one are the same kind of thing here.
  Glyph: SurfaceIconComponent
  // Set when the kind is an installed extension's panel: the tab it opens.
  extensionPanel?: { key: string; panel: string }
  // Set when the kind cannot open beside this chat: its row is off and says why.
  unavailable?: string
}

/** An installed extension's panel, as the "+" menu offers it. */
export type ExtensionPanelRow = {
  key: string
  panel: string
  title: string
  Glyph: SurfaceIconComponent
  /**
   * The panel is another machine's, the machine that the pane's chat belongs
   * to. Whether this window runs its extension says nothing about it, so it
   * is offered whatever this window has switched on, and that machine says
   * whether it serves the panel when the tab subscribes.
   */
  elsewhere?: true
}

export function TerminalGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <rect x="2" y="3" width="12" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M5 6.5 7 8.5 5 10.5M8.5 10.5h3"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function FilesGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path
        d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.5 1.5h4.5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function GitGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <circle cx="4.5" cy="3.5" r="1.5" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="4.5" cy="12.5" r="1.5" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="11.5" cy="5.5" r="1.5" stroke="currentColor" strokeWidth="1.5" />
      <path d="M4.5 5v6M11.5 7c0 2.5-3 2.5-7 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

// Plus over minus in the rounded frame that the Terminal glyph has, so
// it sits in the tab strip as one of the family. A page with ± on it was the
// other candidate; it reads as `create-patch`, the Git panel's verb.
export function DiffGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <rect x="2.25" y="2.25" width="11.5" height="11.5" rx="2.25" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 4.75v4M6 6.75h4M6 11h4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

// A picture in a frame: the sun and the hills every photo glyph draws, so the
// Library reads as "the pictures" before its label is read.
export function LibraryGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <rect x="2" y="3" width="12" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="6" cy="6.6" r="1.2" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="M2.6 12.2 6 9l2.4 2.2 2-1.8 3 2.6"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function BrowserGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M2 8h12M8 2c2 2 2 10 0 12M8 2c-2 2-2 10 0 12"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  )
}

// A page with its lines: a document the pane reads, drawn on the same frame
// as the Files mark.
function DocumentGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path
        d="M4.5 2h4.8L12 4.7v7.8a1.5 1.5 0 0 1-1.5 1.5h-6A1.5 1.5 0 0 1 3 12.5v-9A1.5 1.5 0 0 1 4.5 2z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M5.5 8h5M5.5 10.5h3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

// The five general-purpose kinds first, in the order below, then the Library.
export const STATIC_PANE_KINDS: readonly PaneKindDefinition[] = [
  { kind: 'browser', label: copy.workspace.pane.paneKinds.browser, letter: 'B', Glyph: BrowserGlyph },
  { kind: 'terminal', label: copy.workspace.pane.paneKinds.terminal, letter: 'T', Glyph: TerminalGlyph },
  { kind: 'files', label: copy.workspace.pane.paneKinds.files, letter: 'F', moduleId: 'dev-tools', Glyph: FilesGlyph },
  { kind: 'diff', label: copy.workspace.pane.paneKinds.diff, letter: 'D', moduleId: 'git', Glyph: DiffGlyph },
  { kind: 'git', label: copy.workspace.pane.paneKinds.git, letter: 'G', moduleId: 'git', Glyph: GitGlyph },
  // Every picture in the focused chat: what the person attached and what the
  // agent's steps returned.
  { kind: 'library', label: copy.workspace.pane.paneKinds.library, letter: 'I', Glyph: LibraryGlyph },
]

// Two pieces of work and what each came to: the lines of the Work tab's list.
function WorkGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path
        d="m2.5 4.75 1.25 1.25L6 3.5M2.5 10.75 3.75 12 6 9.5M8.5 4.75h5M8.5 10.75h5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** The home page of a chat's right side: its agents, what they made, and what its work came to. */
const WORK_PANE_KIND: PaneKindDefinition = {
  kind: 'work',
  label: copy.workspace.pane.paneKinds.work,
  letter: 'W',
  Glyph: WorkGlyph,
}

// Kinds that are tabs but never offered by the "+" menu or the launcher: a
// Document tab is always opened ON a file someone handed it (a plan an agent
// proposed), and an empty one would have nothing to pick from.
const TAB_ONLY_PANE_KINDS: readonly PaneKindDefinition[] = [
  { kind: 'document', label: copy.workspace.pane.paneKinds.document, letter: '', Glyph: DocumentGlyph },
  // An extension's panel: its tab carries the panel's own title.
  { kind: 'extension', label: copy.workspace.pane.paneKinds.extension, letter: '', Glyph: ExtensionsGlyph },
  WORK_PANE_KIND,
  // One artifact of the chat's: its tab carries its name.
  { kind: 'artifact', label: copy.panels.agentChat.artifacts.artifact, letter: '', Glyph: MockupGlyph },
]

// The list one pane offers: the shell's own kinds, then the panels of installed
// extensions, each dropped when its module is off (absent, never greyed).
export function composePaneKinds(
  moduleEnabled: (moduleId: string) => boolean,
  extensionPanels: readonly ExtensionPanelRow[] = [],
): PaneKindDefinition[] {
  // The browser is left out where the managed policy turns it off.
  const kinds = [WORK_PANE_KIND, ...STATIC_PANE_KINDS].filter(
    (definition) =>
      (!definition.moduleId || moduleEnabled(definition.moduleId)) &&
      (definition.kind !== 'browser' || windowPolicyAllows('browser')),
  )
  // An extension's panels come last, with no letter: the shell's keys keep
  // theirs.
  for (const row of extensionPanels) {
    if (!row.elsewhere && !moduleEnabled(row.key)) continue
    kinds.push({
      kind: `extension:${row.key}:${row.panel}`,
      label: row.title,
      letter: '',
      moduleId: row.key,
      Glyph: row.Glyph,
      extensionPanel: { key: row.key, panel: row.panel },
    })
  }
  return kinds
}

/** The same list where the chat's server runs no terminals: its Terminal row is off, and says where one opens. */
export function withoutTerminal(kinds: PaneKindDefinition[], reason: string | undefined): PaneKindDefinition[] {
  if (!reason) return kinds
  return kinds.map((definition) =>
    definition.kind === 'terminal' ? { ...definition, unavailable: reason } : definition,
  )
}

// A tab's own row. Only ever asked about TAB kinds, so the static lists are the
// whole answer.
export function paneKindDefinition(kind: PaneLaunchKind): PaneKindDefinition {
  return (
    STATIC_PANE_KINDS.find((definition) => definition.kind === kind) ??
    TAB_ONLY_PANE_KINDS.find((definition) => definition.kind === kind) ?? {
      kind,
      label: kind,
      letter: kind[0]?.toUpperCase() ?? '',
      Glyph: BrowserGlyph,
    }
  )
}

// Kinds that keep their panel mounted while another tab is showing: a
// terminal's buffer, a browser's page, the message being written in a project's
// thread and the place that was reached in an artifact must survive a tab switch.
export function paneKindRetainsPanel(kind: WorkspacePaneTabKind): boolean {
  return kind === 'terminal' || kind === 'browser' || kind === 'work' || kind === 'artifact'
}

/** Kinds that can go into a window of their own. The sub-agents and the artifacts of a chat are read through it, and it stays here. */
export function paneKindPopsOut(kind: WorkspacePaneTabKind): boolean {
  return kind !== 'work' && kind !== 'artifact'
}
