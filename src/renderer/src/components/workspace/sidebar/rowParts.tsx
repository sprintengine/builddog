// The small pieces a sidebar row is built from: the shelf fold row, the
// attention pulse, the machine and schedule marks, the project
// line, the branch chip, the working timer and the number key's hint.

import {
  KbdChord,
  LinkButton,
  MachineGlyph,
  MachineKindGlyph,
  RowButton,
  Tooltip,
  TruncatedText,
  WorkingMark,
} from '../../ui'
import { platformKeybindingsFromApiPlatform } from '../../../commands/effectiveKeybindings'
import { useChatJumpHint } from './chatJumpHints'
import { machineNameOf, type MachineRef } from '../../../../../shared/machine-identity'
import { useMachineIdentity, useMachineName } from '../../../hooks/useMachineIdentity'
import { useChangePulse } from '../../../hooks/useChangePulse'
import React, { useState } from 'react'
import { shortMachineName } from '../../remote/machineRowModel'
import { FolderTypeIcon, GitBranchGlyph, NoProjectGlyph, ScheduleGlyph } from '../../AppIcons'
import { projectlessScopeOf } from '../../../../../shared/projectless-chats'
import { PROJECT_MARK_CLASS, projectColorStyle, type ProjectColor } from '../../../utils/projectColor'
import { formatElapsedMs } from '../../../utils/relativeTime'
import { useRelativeNow } from '../../../hooks/useRelativeNow'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { copy } from '../../../../../shared/copy'
import type { ChatRowPiece } from './chatRowLayout'
import { remoteLastKnownWords, type RemoteLastKnown } from '../otherMachines/remoteListFreshness'
import { useOpenRemoteSettings } from '../topbar/remoteGlyph'

// A shelf's fold row (settled-chats, 2026-09-07): the one line a folder shows
// for a group of parked chats — its name, and how many — collapsed by default,
// in the fold-row idiom the older-rows disclosure used to carry. The section
// rule applies (design-system/components/section): a heading earns its place by
// separating one group from another, so the row renders only when the folder
// has rows to separate from its active ones.
//
// Snoozed (sleep, 2026-09-10) is the shelf that uses it; Settled had one too
// until settled chats moved to Settings ▸ Settled chats (owner, 2026-09-28).
//
// It sits in the background (owner, 2026-09-28): the rows it folds away are
// ones the person has said "not now" about, so the line counting them is never
// the kit row's `text.default`. The label rests at `text.subtle` — the quiet
// row's title tier — at the smaller `text-meta` step, and the count and the
// chevron go one step further down to `text.disabled`. Under the pointer or
// keyboard focus the label lifts to `text.default`, the same lift a quiet row's
// title takes, so reaching for it is never reading dim text.
//
// The ink is on the spans, not the button: RowButton's resting `text.default`
// and a caller's `text-*` on one element are resolved by stylesheet order, not
// class order. The group is named (`group/shelf`) so hovering the folder
// section around it, which is a `group` of its own, does not lift it.
//
// `trailing` sits after the fold, outside it: a control about the shelf's rows
// (the Scheduled section's pause), never part of the button that folds them.
export function ShelfFoldRow({
  label,
  count,
  expanded,
  controlsId,
  onToggle,
  flush = false,
  trailing = null,
  icon = null,
}: {
  label: string
  count: number
  expanded: boolean
  controlsId: string
  onToggle: () => void
  /** The flat stream's shelf: no folder header above it, so no indent under one. */
  flush?: boolean
  trailing?: React.ReactNode
  /** A mark before the label: the machine's glyph on a By connection fold. */
  icon?: React.ReactNode
}) {
  return (
    <div className="mx-1.5 my-0.5 flex items-center gap-1">
      {/* The kit's nav row. Only the alignment inset stays with the caller —
          a `pl-*` out-specifies the density's `px-2` in Tailwind's own
          ordering — along with the type step, which `RowButton` deliberately
          does not spell. */}
      <RowButton
        density="nav"
        onClick={onToggle}
        aria-expanded={expanded}
        aria-controls={controlsId}
        // design-tokens-allow: alignment — 30px = the workspace row's 4px rail + 26px inset, so the fold row's text lines up under the row title (see the layout note in this file); flush drops to 10px, which is the same sum for a flat-stream row
        className={`group/shelf min-w-0 flex-1 select-none ${flush ? 'pl-[10px]' : 'pl-[30px]'} pr-1.5 text-meta`}
      >
        <svg
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className={`icon-xs shrink-0 text-[color:var(--text-subtle)] transition-transform group-hover/shelf:text-[color:var(--text-default)] group-focus-visible/shelf:text-[color:var(--text-default)] ${
            expanded ? '' : '-rotate-90'
          }`}
        >
          <path
            d="M5 6L8 9L11 6"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        {icon}
        <span className="truncate text-[color:var(--text-subtle)] group-hover/shelf:text-[color:var(--text-default)] group-focus-visible/shelf:text-[color:var(--text-default)]">
          {label}
        </span>
        {/* The count and chevron in the label's own ink: in the disabled step they
            read as an unavailable control rather than as a shelf that opens. */}
        <span className="tabular-nums text-[color:var(--text-subtle)] group-hover/shelf:text-[color:var(--text-default)] group-focus-visible/shelf:text-[color:var(--text-default)]">
          {count}
        </span>
      </RowButton>
      {trailing}
    </div>
  )
}

/**
 * The one-shot flash a row plays when it STARTS needing you (`warn`), or when
 * a turn on it has just finished while you were elsewhere (`good`).
 *
 * Motion here means "just changed" — the other of the two things this system
 * lets motion mean — and then it stops. What holds the row loud while it waits
 * is ink: the gold fill, rail and title. An ambient shimmer was considered and
 * ruled out (owner, 2026-09-04): `components/liveness` is explicit that motion
 * is not emphasis and that a mark which is always moving stops meaning
 * anything, and three waiting rows would have been three loops running beside
 * the terminals.
 *
 * It renders as a keyed, pointer-inert sibling rather than on the row itself,
 * so replaying the animation never remounts a row mid-drag or steals its focus.
 * `mode: 'increase'` fires on the way in only; `resetKey` keeps a row that
 * merely swaps identity from flashing.
 */
export function AttentionPulse({
  active,
  resetKey,
  tone = 'warn',
}: {
  active: boolean
  resetKey: string
  /** The status colour the row is already wearing; the flash never introduces its own. */
  tone?: 'warn' | 'good'
}) {
  const token = useChangePulse(active ? 1 : 0, { mode: 'increase', resetKey })
  if (token === 0) return null
  return (
    <span
      key={token}
      aria-hidden="true"
      className={`attention-row-pulse ${tone === 'good' ? 'attention-row-pulse-good' : ''} pointer-events-none absolute inset-0 rounded-md`}
    />
  )
}

/**
 * How long the turn in flight has been running, beside the working mark (owner
 * direction 2026-09-04): the dots say work
 * is ongoing, this says for how long. The word is dropped — the dots already
 * carry it and the aria-label spells it out — because a 276px rail has no room
 * to repeat itself.
 *
 * It owns its own tick rather than riding the sidebar's shared `useRelativeNow`:
 * that runs at 30s and so cannot count seconds, and dropping IT to 1s would
 * re-render the whole tree once a second. Here one text node re-renders, and the
 * tick relaxes to 30s once the turn is past a minute and the seconds stop
 * mattering.
 */
/** A machine other than this one, as a row knows it: who it is, and what to call it. */
export type RowMachine = { ref: MachineRef | null; name: string }

/**
 * The one mark that says a row is running somewhere else: the machine's own
 * glyph in the machine's own colour (owner ruling 2026-10-04), with its name
 * on hover. A chat on a WSL distribution, an SSH machine or a paired machine
 * wears it; a chat on this computer wears nothing.
 *
 * The kind and colour are the machine's identity (shared/machine-identity), so
 * two chats on one machine wear one mark and two machines are told apart at a
 * glance — which the single green "elsewhere" glyph it replaces could not do.
 *
 * The NAME stays in the tooltip and the accessible name, never in the row's
 * own width: `mac-mini.example.ts.net` would take the row.
 */
export function MachineRowGlyph({
  machine,
  projectInk,
}: {
  machine: RowMachine | null
  /**
   * Beside a project's folder, the glyph wears what the folder wears (the
   * project's hue, or the row's ink for none), and `className` is the same
   * resting treatment. Two inks a few pixels apart read as a clash.
   */
  projectInk?: { color: ProjectColor | null; className: string }
}) {
  const identity = useMachineIdentity(machine?.ref ?? null)
  if (!machine || !identity) return null
  const short = machineNameOf(identity, shortMachineName(machine.name))
  return (
    <Tooltip
      content={copy.workspace.sidebar.rowParts.on(short)}
      placement="bottom"
      wrapperClassName="flex shrink-0 items-center"
    >
      <span
        role="img"
        aria-label={copy.workspace.sidebar.rowParts.on(short)}
        className={`flex shrink-0 items-center ${
          projectInk ? `${projectInk.className} ${projectInk.color === null ? '' : PROJECT_MARK_CLASS}` : ''
        }`}
        style={projectInk ? projectColorStyle(projectInk.color) : undefined}
        data-remote-row-glyph={machine.name}
      >
        <MachineGlyph identity={identity} inheritInk={projectInk !== undefined} />
      </span>
    </Tooltip>
  )
}

/**
 * A row whose machine's list is a last-known one says so, in words on its
 * title line: "Offline · 2d", "Signed out · pair again". No dot (owner
 * ruling 2026-09-28): the words are the state, in the subtle ink a quiet
 * row's time is drawn in, and the sentence on hover says what the list is.
 * Where the remedy is a pairing, "pair again" opens Settings → Remote, where
 * the machine's own Pair again is, so the row offers the one thing that fixes it.
 */
export function RemoteLastKnownMark({
  lastKnown,
  machineName,
  machine,
  now,
}: {
  lastKnown: RemoteLastKnown
  machineName: string
  /** The machine itself, so the words use the name the person gave it. */
  machine?: MachineRef | null
  now: number
}) {
  const openRemoteSettings = useOpenRemoteSettings()
  const short = useMachineName(machine ?? null, shortMachineName(machineName))
  const words = remoteLastKnownWords(lastKnown, short, now)
  const pairAgain = words.pairAgain ? openRemoteSettings : null
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 text-meta tabular-nums text-[color:var(--text-subtle)]"
      data-remote-last-known={lastKnown.reason}
    >
      <Tooltip content={words.detail} placement="bottom" wrapperClassName="inline-flex shrink-0 items-center">
        <span aria-hidden="true">{words.text}</span>
      </Tooltip>
      <span className="sr-only">{words.spoken}</span>
      {pairAgain ? (
        <>
          <span aria-hidden="true">·</span>
          <LinkButton
            layout="row"
            underline="never"
            size="inherit"
            ink="quiet"
            aria-label={copy.workspace.otherMachines.remoteListFreshness.pairAgainWith(short)}
            onClick={(event) => {
              event.stopPropagation()
              pairAgain()
            }}
          >
            {copy.workspace.otherMachines.remoteListFreshness.pairAgain}
          </LinkButton>
        </>
      ) : null}
    </span>
  )
}

/**
 * The mark on a chat a schedule started (owner ruling 2026-09-30): the
 * schedule's own clock, in the accent the Scheduled section's rows draw it in,
 * so a run's chat and the schedule behind it read as one thing seen from two
 * places. It says where the chat came from and nothing else — the chat is an
 * ordinary chat, and its working state is the row's own.
 */
export function ScheduledRunGlyph({ scheduledAgentId }: { scheduledAgentId: string }) {
  return (
    <Tooltip
      content={copy.workspace.sidebar.rowParts.startedByASchedule}
      placement="bottom"
      wrapperClassName="flex shrink-0 items-center"
    >
      <span
        role="img"
        aria-label={copy.workspace.sidebar.rowParts.startedByASchedule}
        className="flex shrink-0 items-center"
        data-scheduled-run={scheduledAgentId}
      >
        <ScheduleGlyph className="icon-xs shrink-0 text-[color:var(--accent-primary)]" />
      </span>
    </Tooltip>
  )
}

/**
 * The project a row belongs to, as the flat stream says it: the folder glyph
 * in the project's hue, the project's name, and — when the row runs on another
 * machine — that machine's glyph at the head of the line, in the folder's ink
 * (owner, 2026-11-07). It trailed the name from 2026-10-04 in the machine's own
 * colour, which clashed with the folder a few pixels from it. The machine's name
 * is on hover, and its colour marks it on every other surface.
 *
 * One component for local and remote rows both, so a remote chat in the All
 * chats list is the same row as every other one, differing by that single mark.
 * A chat row draws whichever of these pieces its layout puts on the line, in
 * that order (`sidebar/chatRowLayout.ts`); the drafts and the schedules keep
 * the three.
 */
export type FlatProjectLine = {
  name: string
  folderPath: string | null
  color: ProjectColor | null
  unfiled: boolean
}

const PROJECT_LINE_PIECES: readonly ChatRowPiece[] = ['machine', 'icon', 'project']

export function ProjectLine({
  project,
  pieces = PROJECT_LINE_PIECES,
  machine = null,
  dim = false,
  children,
}: {
  /** Null on a line in the project tree, where the header names the project and the line can only hold the machine. */
  project: FlatProjectLine | null
  /** What the line draws, in order (`sidebar/chatRowLayout.ts`). The machine, the folder and the name by default. */
  pieces?: readonly ChatRowPiece[]
  /** The machine this row runs on; null for a row on this computer. */
  machine?: RowMachine | null
  dim?: boolean
  /** The row's status seat, which rides this line's trailing edge. */
  children?: React.ReactNode
}) {
  return (
    <div
      // One step under the title it files: muted under a row in use, subtle
      // under a quiet one. The disabled step read as a control that was off.
      className={`flex h-5 min-w-0 items-center gap-1.5 text-meta ${
        dim ? 'text-[color:var(--text-subtle)]' : 'text-[color:var(--text-muted)]'
      }`}
    >
      <RowPieces pieces={pieces} project={project} machine={machine} />
      {/* No pull request count here (owner, 2026-10-02). This line repeats
          down every row of a project, so a project-wide count on it read as
          "this chat has an open pull request" on chats that had none. A
          chat's pull request is drawn once, on its own row; the tree's
          folder header, drawn once per project, keeps the count. */}
      {children}
    </div>
  )
}

/**
 * The project and machine pieces of a row's layout, drawn inline in the order
 * given: on a line of their own (`ProjectLine`), or beside the title on the
 * title's line. The title and the agents' lines are the row's own to draw, so
 * they are skipped here.
 *
 * The project's name gives way first when a line runs out of room, and the
 * title last (owner request 2026-12-13). On a one-line row the name sat
 * before the title at its full width, and the title was cut to a few letters.
 * Its shrink weight is so much larger than anything else on the line that it
 * shortens to nothing before the title loses a letter.
 */
export function RowPieces({
  pieces,
  project,
  machine,
  dim,
}: {
  pieces: readonly ChatRowPiece[]
  project: FlatProjectLine | null
  machine: RowMachine | null
  /** Beside the title, the name takes the ink a project line would give it; on a project line it inherits the line's. */
  dim?: boolean
}) {
  const quietProjectIcons = useWorkspaceStore((s) => s.appSettings.appearance.quietProjectIcons)
  // The hue is how a project is recognised going down the list, so it shows on
  // every row at rest (owner, 2026-11-07, reversing the gray rest of
  // 2026-11-04). Quiet project icons in Settings ▸ Sidebar is that gray
  // rest, for whoever wants the titles to lead: the hue comes on the row the
  // pointer is on, the row in keyboard focus and the open row.
  const restClass = quietProjectIcons
    ? 'opacity-70 grayscale group-hover:opacity-100 group-hover:grayscale-0 group-focus-visible:opacity-100 group-focus-visible:grayscale-0 group-aria-[current=true]:opacity-100 group-aria-[current=true]:grayscale-0'
    : ''
  const nameInk =
    dim === undefined
      ? ''
      : dim
        ? 'text-meta text-[color:var(--text-subtle)]'
        : 'text-meta text-[color:var(--text-muted)]'
  return (
    <>
      {pieces.map((piece, index) => {
        switch (piece) {
          case 'machine':
            return (
              <MachineRowGlyph
                key={piece}
                machine={machine}
                // Right before the folder, the glyph wears the folder's ink
                // (owner, 2026-11-07): two inks a few pixels apart read as a
                // clash. Anywhere else it wears the machine's own colour.
                projectInk={
                  pieces[index + 1] === 'icon' && project
                    ? { color: project.unfiled ? null : project.color, className: restClass }
                    : undefined
                }
              />
            )
          case 'icon':
            if (!project) return null
            // THE glyph the project's colour lives on in the flat stream
            // (one-colour-per-project, 2026-09-09). The name beside it stays in
            // the row's own ink: the hue identifies the project, and a coloured
            // word would be a second, louder saying of it. The scope, not just
            // the root: a paired machine's chat reports its own folder inside
            // the root, and that is "No project" too.
            return projectlessScopeOf(project.folderPath) ? (
              <NoProjectGlyph key={piece} className="icon-xs shrink-0" />
            ) : (
              <FolderTypeIcon
                key={piece}
                className={`icon-xs shrink-0 ${restClass}`.trim()}
                color={project.color}
                unfiled={project.unfiled}
              />
            )
          case 'project':
            if (!project) return null
            return (
              <span key={piece} className={`min-w-0 shrink-[100000] truncate ${nameInk}`.trim()}>
                {project.name}
              </span>
            )
          default:
            return null
        }
      })}
    </>
  )
}

/**
 * Settle's one-click mark on a row's seat: `CheckIcon`'s geometry (24-grid,
 * M5 12.5L10 17L19 7.5) brought onto the 16-grid at its 1.4 stroke and inset
 * to the 12×12 live area. One drawing for a chat here and a chat on a paired
 * machine, which settle by the same gesture. An element rather than a
 * component: it has no state, and a row re-rendering need not render it too.
 */
export const SETTLE_TICK_GLYPH = (
  <svg viewBox="0 0 16 16" fill="none" className="icon-xs" aria-hidden="true">
    <path
      d="M3.75 8.5L6.5 11.25L12.25 5.25"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

/** The sleeping row's one-click seat, Wake now: the clock is what is cancelled. */
export const WAKE_ALARM_GLYPH = (
  <svg viewBox="0 0 16 16" fill="none" className="icon-xs" aria-hidden="true">
    <circle cx="8" cy="9" r="4.6" stroke="currentColor" strokeWidth="1.4" />
    <path d="M8 6.6V9l1.6 1.1" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M2.6 4.2 4.7 2.5M13.4 4.2l-2.1-1.7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
)

/**
 * A seat's working mark: the dots alone while an agent works (owner request
 * 2026-12-13). The running time beside them was one more number on rows that
 * were already saying they were busy, and it moved the title's ellipsis as it
 * grew. The time comes back when the turn stops, as the idle time.
 *
 * How long it has run is still there, for whoever asks: in the tooltip, and
 * in words a screen reader says. The tooltip's clock runs only while it is
 * open. The words tick on the window's shared clocks, as the visible number
 * did, so this adds no timer.
 */
export function WorkingSeatMark({ label, since }: { label: string; since: number | null }) {
  if (since === null) return <WorkingMark label={label} />
  return (
    <>
      <Tooltip content={<WorkingFor since={since} />} placement="bottom" wrapperClassName="flex shrink-0 items-center">
        <WorkingMark label={label} />
      </Tooltip>
      <span className="sr-only">
        <WorkingFor since={since} />
      </span>
    </>
  )
}

/** "Working for 12m", advancing in seconds for the turn's first minute and on the sidebar's coarse scale after. */
export function WorkingFor({ since }: { since: number }) {
  // Seconds for the turn's first minute, the sidebar's coarse scale after.
  // Both beats are the window's shared clocks, so every working row ticks on
  // one timer, and it stops while the window cannot be seen.
  const [inFirstMinute, setInFirstMinute] = useState(true)
  const now = useRelativeNow(inFirstMinute ? 1_000 : 30_000)
  // A new turn (a later `since`) is young again, and moves back to seconds.
  const young = now - since < 60_000
  if (young !== inFirstMinute) setInFirstMinute(young)
  const text = formatElapsedMs(since, now)
  if (!text) return null
  return (
    <>
      {copy.workspace.sidebar.rowParts.workingFor}
      {text}
    </>
  )
}

/**
 * The branch a row or a line sits on: the glyph, the name, and the path on
 * hover. Shared by a terminal's line and by a parked worktree row, so the two
 * are the same chip and not two drawings of one idea that drift apart.
 *
 * A worktree reads at full strength — it is a checkout of its own, not one it
 * shares — and says so in words too, since weight alone carries no meaning.
 */
export function BranchChip({
  branch,
  worktree,
  cwd,
  dim = false,
  tooltip,
}: {
  branch: string
  worktree: boolean
  cwd: string | null
  /** The row is background: nothing on its meta line may outshine its title. */
  dim?: boolean
  /** In place of the path, when the path is not where the checkout is (a worktree given back). */
  tooltip?: string
}) {
  return (
    <Tooltip
      content={
        tooltip ??
        (cwd
          ? worktree
            ? copy.workspace.sidebar.rowParts.worktree(cwd)
            : cwd
          : worktree
            ? copy.workspace.sidebar.rowParts.aWorktreeOfItsOwn
            : copy.workspace.sidebar.rowParts.on2(branch))
      }
      wrapperClassName="flex min-w-[4ch] shrink-[3] items-center"
    >
      <span
        className={`flex min-w-0 items-center gap-1 font-mono text-micro ${
          // A worktree of the terminal's own reads at full strength: it is
          // this terminal's checkout, not a checkout it shares. Not on a
          // background row, though — full strength there is BRIGHTER than the
          // dimmed title above it, which reads as the branch being the point
          // of a chat nobody is using (owner, 2026-09-07). It inherits the
          // line's ink instead.
          worktree && !dim ? 'text-[color:var(--text-default)]' : ''
        }`}
      >
        <GitBranchGlyph className="icon-xs shrink-0" />
        <TruncatedText as="span" text={branch} className="min-w-0" />
        {worktree ? <span className="sr-only">{copy.workspace.sidebar.rowParts.worktree2}</span> : null}
      </span>
    </Tooltip>
  )
}

/**
 * The chord that opens this row, while the number keys' modifier is held
 * (`useChatJumpHints`). It floats over the row's trailing edge rather than
 * taking a slot in it, so nothing on the row moves when it comes and goes, and
 * it lets the pointer through to whatever it covers. Last in the row, so it
 * paints over the row's other overlays without a layer of its own. Hidden from
 * assistive tech: it is a moment's reminder of a shortcut the command palette
 * and Settings ▸ Keyboard already name. Memoized on its key, so a row that
 * re-renders for its own reasons does not re-render this with it.
 */
export const ChatJumpHint = React.memo(function ChatJumpHint({ rowKey }: { rowKey: string }) {
  const chord = useChatJumpHint(rowKey)
  if (!chord) return null
  return (
    <span
      aria-hidden="true"
      data-chat-jump-hint={chord}
      className="pointer-events-none absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center rounded-sm border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface-raised)] p-0.5 shadow-[var(--shadow-popover)]"
    >
      <KbdChord chord={chord} platform={platformKeybindingsFromApiPlatform(window.api?.platform ?? '')} />
    </span>
  )
})

/**
 * A By connection fold: the machine's glyph and name over the chats that run
 * on it (owner request 2026-12-10). This computer has no mark of its own on
 * a row, so its fold wears the plain desktop glyph in the label's ink, and
 * every other machine wears its own glyph in its own colour, as its rows do.
 */
export function ConnectionFoldRow({
  machine,
  machineName,
  count,
  expanded,
  controlsId,
  onToggle,
}: {
  machine: MachineRef
  /** The machine's own name; null for this computer. */
  machineName: string | null
  count: number
  expanded: boolean
  controlsId: string
  onToggle: () => void
}) {
  const identity = useMachineIdentity(machine.kind === 'local' ? null : machine)
  const name = useMachineName(
    machine.kind === 'local' ? null : machine,
    machineName === null ? copy.workspace.sidebar.rowParts.thisComputer : shortMachineName(machineName),
  )
  return (
    <ShelfFoldRow
      label={name}
      count={count}
      expanded={expanded}
      flush
      controlsId={controlsId}
      onToggle={onToggle}
      icon={
        identity ? (
          <MachineGlyph identity={identity} />
        ) : (
          <span aria-hidden="true" className="inline-flex shrink-0 text-[color:var(--text-subtle)]">
            <MachineKindGlyph kind="desktop" className="icon-xs shrink-0" />
          </span>
        )
      }
    />
  )
}
