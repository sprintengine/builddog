// The sidebar row's accent, highlight and attention classes.

import { type Workspace } from '../../../../../shared/workspace'
import { getHighlightSwatch, hasHighlightOverride } from '../../../utils/highlight'
import { type Tone } from '../../ui'
import { FOCUS_RING_CLASS } from '../../ui/tokens'
import type { ChatActivity } from '../../../../../shared/conversation/activity'
import { copy } from '../../../../../shared/copy'

export type Activity = ChatActivity

// A row's status seat. It is as wide as what it says, so a row with nothing
// to say gives its width to the title (owner ruling 2026-11-09: titles were
// cropped with the room beside them empty). On hover or focus the row's one
// action, Settle, is drawn over the end of the line in the time's place
// rather than widening the seat (owner request 2026-12-13), so the title's
// ellipsis never moves, even on a seat with nothing in it.
export const ROW_SEAT_CLASS = 'relative ml-auto flex h-5 shrink-0 items-center justify-end'

// What the status wears where the row's actions take its place on hover: it
// steps aside in the same frame as they show.
export const SEAT_STEPS_ASIDE_CLASS =
  'group-hover:opacity-0 group-focus-within:opacity-0 group-data-[settle-flourish]:opacity-0'

// Hover-and-focus-revealed row actions: keyboard focus surfaces them
// (group-focus-within) so they are reachable and never a focus trap on an
// invisible control. They take the place of the time, in the same frame: a
// cross-fade drew the clock and the actions over each other for its whole
// length. There is no "More actions" button (owner request 2026-12-13): a
// right-click opens the row's menu, and so do the keyboard's menu key and
// Shift+F10 on the focused row.
export const ROW_ACTIONS_CLASS =
  'pointer-events-none absolute inset-y-0 right-0 inline-flex items-center gap-0.5 opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-data-[settle-flourish]:pointer-events-auto group-data-[settle-flourish]:opacity-100'

// The box every row of the list draws itself in, a chat's on any machine, a
// scheduled agent's and a draft's, so they sit in the list as one kind of row.
export const ROW_BOX_CLASS = `interactive group relative mx-1.5 my-0.5 flex min-h-control-sm cursor-pointer select-none flex-col justify-center gap-0.5 rounded-sm border-l-[4px] border-l-transparent py-1 pr-1.5 text-heading ${FOCUS_RING_CLASS}`

/**
 * A chat row's box. `flat` in the stream, which has no folder header to sit
 * under, so its rows give the indent back and start on the column's own 16px
 * edge, where New chat starts. Two-line row: a column — the title and its
 * status, then the meta — whose min-h keeps a metaless row exactly the height
 * it always was.
 */
export function chatRowClass(flat: boolean): string {
  // design-tokens-allow: alignment — 26px inset after the 4px highlight rail puts the row title on the sidebar's 36px content column (see the layout note in WorkspaceSidebar.tsx)
  return `${ROW_BOX_CLASS} ${flat ? 'pl-1.5' : 'pl-[26px]'}`
}

// A row nobody is in and nothing asks about.
export const RESTING_ROW_CLASS =
  'text-[color:var(--text-default)] hover:bg-[color:var(--bg-surface-raised)] hover:text-[color:var(--text-strong)]'

// No `shadow` member: the row's edge is not an accent's to carry. Selection's
// 2px accent edge is drawn once by `SELECTION_EDGE_CLASS` below, on top of
// whatever fill the row has — a neutral one, a highlight hue, or a status wash
// — so no accent needs to ship an edge of its own.
type RowAccent = {
  bg: string
  text: string
}

// Selection's edge: the 2px accent border the row of the pane you are driving
// wears (owner ruling 2026-09-05; design-system/patterns/selection.html and
// components/list-row).
//
// The complaint it answers, verbatim: "I'm finding it a little bit difficult to
// really see which terminal I'm in control of." The selected row was a neutral
// fill and an ink lift, which is one step of grey; the rows around it wearing
// `needs-input` gold or `unseen-done` green were a hue, a whole-row wash AND a
// ring. The loudest row on the rail was reliably not the one the person was in,
// and the green ring in particular read as "you are here". So the two
// vocabularies are now split down the middle: a tint says what happened on a
// row, and an edge says which row you are in.
//
// `--selection-edge` rather than `--accent-primary` directly: the resting-tier
// rules in assets/index.css rebind it to `transparent` on a pane that is not
// holding focus, the same way they rebind the fill and the ink lift. Naming the
// accent here would opt the sidebar out of tiering.
//
// An inset OUTLINE, not an inset ring (2026-11-04). A row keeps a 4px
// transparent left border for its highlight rail, and an inset ring is drawn
// inside the border, so the fill showed for 4px outside the edge on the left —
// a double line down the open row. The outline is drawn round the border box,
// rail included, and follows the row's corners. Keyboard focus draws its own
// outline over it, which is right: focus is the stronger "where you are".
export const SELECTION_EDGE_CLASS = 'outline-2 -outline-offset-2 outline-[color:var(--selection-edge)]'

// No `glyph` member either, and no per-mode entry left to hold one: the row
// carries no icon since 2026-09-02 (the logo moved to the folder header, the
// type glyph went), and the glyph ink was the ONLY thing the mode accents ever
// differed by — every mode's fill and ink were already identical. So one
// accent stands for every mode.
//
// The active row body sits on the brighter `--bg-selected` surface — the same
// canonical selection fill used elsewhere (notifications, file/artifact
// selection) — so the selected row clears the hover `--bg-surface-raised` fill
// by a full step.
//
// The colored 4px left rail is gone: selection is a neutral fill and carries no
// left bar (`design-system/patterns/selection.html`). A collapsed icon rail is
// the one place the design system still permits a stripe — rows there are too
// narrow for a fill to read — but this sidebar has no such rail to except:
// collapsing hides the whole aside rather than narrowing it to icons (the
// `hidden` class on the <aside> below), so no stripe survives here.
export const SELECTED_ROW_ACCENT: RowAccent = {
  bg: 'bg-[color:var(--bg-selected)]',
  // not-copy: a CSS class name, which no person reads.
  text: 'text-[color:var(--text-strong)]',
}

// Effective accent for a workspace row: a user-set highlight colour when the
// workspace has one, the neutral selection accent otherwise. Mode no longer
// enters into it — with the row's icon gone there is nothing per-mode left to
// tint, so the enablement gating this used to do (degrade a disabled module's
// row to the generic accent) has nothing to degrade.
export function rowAccent(workspace: { highlight?: Workspace['highlight'] | null }): RowAccent {
  const highlight = workspace.highlight?.color
  if (highlight) {
    const swatch = getHighlightSwatch(highlight)
    return { bg: swatch.bg, text: swatch.text }
  }
  return SELECTED_ROW_ACCENT
}

// A user-set highlight colour is workspace identity, not selection, so its rail
// reads the same whether or not the row is the active one. Rows with no
// highlight keep the base transparent 4px border and show no rail at all.
function highlightRailClass(workspace: { highlight?: Workspace['highlight'] | null }): string {
  if (!hasHighlightOverride(workspace.highlight)) return ''
  return `border-l-[4px] ${getHighlightSwatch(workspace.highlight!.color!).border}`
}

// The selected row is its fill, its ink lift and the selection edge — no left
// bar of its own. The base row keeps `border-l-[4px] border-l-transparent`, so
// a highlight rail appears and disappears without shifting the row's content
// sideways, and the edge is a ring so it never moves the row either.
export function activeRowClass(workspace: { highlight?: Workspace['highlight'] | null }): string {
  const accent = rowAccent(workspace)
  return `${highlightRailClass(workspace)} ${accent.bg} ${accent.text} ${SELECTION_EDGE_CLASS}`
}

// Class fragment applied to inactive rows that have a highlight color set, so
// the user spots their highlighted workspaces at a glance even when not active.
// The colored left rail plus a dimmed full-width tint of the same hue — the
// quiet half of the dim/bright pair; selecting the row swaps to the brighter
// `bg` fill in `activeRowClass`.
function inactiveHighlightClass(workspace: { highlight?: Workspace['highlight'] | null }): string {
  if (!hasHighlightOverride(workspace.highlight)) return ''
  const swatch = getHighlightSwatch(workspace.highlight!.color!)
  return `${highlightRailClass(workspace)} ${swatch.dimBg}`
}

// Chat/session workspaces use the terminal activity idiom: active work earns a
// pulsing green dot, while idle rows fall back to minute-based recency.
// A workspace type that ships a run-glyph provider bypasses this.
export function activityTone(activity: Activity): { tone: Tone; pulse: boolean } | null {
  if (activity === 'needs-input') return { tone: 'warn', pulse: true }
  if (activity === 'working') return { tone: 'good', pulse: true }
  if (activity === 'failed') return { tone: 'error', pulse: false }
  return null
}

export function activityLabel(activity: Activity): string {
  if (activity === 'needs-input') return copy.workspace.sidebar.rowStyle.workspaceNeedsInput
  if (activity === 'working') return copy.workspace.sidebar.rowStyle.workspaceAgentsWorking
  if (activity === 'failed') return copy.workspace.sidebar.rowStyle.workspaceAgentFailed
  return copy.workspace.sidebar.rowStyle.workspaceIdle
}

// Needs-input is the loudest thing a row can say, so it takes the row's whole
// surface rather than a 6px dot in its corner (owner ruling 2026-09-04): a gold
// tint and the title in warn ink. The dot is gone with it — status-dot's own
// spec calls a dot beside a surface already saying the same thing a
// reject-on-sight, and a dot is the weakest possible carrier for the one state
// that actually wants you to look.
//
// The gold RING that used to close the tint is gone too (owner ruling
// 2026-09-05). The edge belongs to selection now, and a status state may not
// borrow it: while both drew edges, the loudest row on the rail was whichever
// one had a status, never the one the person was actually in. A tint says what
// happened here; the edge says where you are. A row that is both wears the wash
// and, from `activeRowClass`, the accent edge — two marks answering two
// questions instead of two spellings of one.
//
// A left rail was never on the table for either: a tone-coloured left bar is a
// ruled rejection in this system (designSystemAxes' LEFT_TONE_BAR), and the 4px
// left slot already belongs to a different vocabulary here — the user's
// highlight colour, which is identity rather than severity.
export function attentionRowClass(active: boolean): string {
  return [
    'bg-[color:var(--tone-warn-soft)] hover:bg-[color:var(--tone-warn-soft)]',
    // The wash is the same either way: what changes when the row is the active
    // one is the accent edge, and that is selection's to add, not status's.
    active ? SELECTION_EDGE_CLASS : '',
    'text-[color:var(--tone-warn-on-tint)]',
  ]
    .filter(Boolean)
    .join(' ')
}

// The unseen-done row is the same treatment in the good tone (owner ruling
// 2026-09-04, replacing the bordered "Done" micro chip): a green fill, the
// title in good ink, and the same one-shot flash on arrival — list-row's
// `--finished`. One notch under the gold by construction (owner, same day: the
// first cut at full strength read heavy): the fill is the 10% wash rather than
// the 18% soft. It holds until the row is opened — `deriveUnseenCompletions`
// clears the mark the moment the workspace becomes the active one — so the
// surface, not a word in the corner, is what says "finished while you were
// away". A chip was the wrong carrier for the same reason the dot was for
// needs-input: the one state that wants you to come back was the quietest
// thing on the row. Needs-input still outranks it — a row that is both draws
// gold, because that one needs an answer rather than a look.
//
// The green ring this used to close with is gone (owner ruling 2026-09-05).
// It was the single worst offender in the whole rail: a 2px green border around
// a row is EXACTLY the mark the focused terminal wears, so the row that had
// finished while you were away was the one row on screen that looked like the
// one you were typing into. The wash stays; the edge went to selection.
//
// Exported for the row-meta suite, which pins the good-tone channels.
export function doneRowClass(active: boolean): string {
  return [
    'bg-[color:var(--tone-good-faint)] hover:bg-[color:var(--tone-good-faint)]',
    active ? SELECTION_EDGE_CLASS : '',
    'text-[color:var(--tone-good-on-tint)]',
  ]
    .filter(Boolean)
    .join(' ')
}

/** A selected row's fill: the selected surface, as the open chat's, without its edge. */
const BULK_SELECTED_ROW_CLASS = 'bg-[color:var(--bg-selected)] text-[color:var(--text-strong)]'

/** The fill and ink a chat's row wears, by the loudest thing true of it. */
export function chatRowSurface(
  chat: { highlight?: Workspace['highlight'] | null },
  state: { needsAttention: boolean; unseenDone: boolean; active: boolean; bulkSelected?: boolean },
): string {
  if (state.needsAttention) return attentionRowClass(state.active)
  if (state.unseenDone) return doneRowClass(state.active)
  if (state.active) return activeRowClass(chat)
  if (state.bulkSelected) return BULK_SELECTED_ROW_CLASS
  return `${inactiveHighlightClass(chat)} ${RESTING_ROW_CLASS}`
}
