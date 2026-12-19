import React, { useState } from 'react'

import {
  ChipButton,
  CloseGlyph,
  FOCUS_RING_CLASS,
  IconButton,
  PullRequestGlyph,
  SegmentedControl,
  Tooltip,
} from '../ui'
import { MachineKindGlyph } from '../ui/MachineMark'
import { ComposerPlusGlyph } from '../ui/ComposerGlyphs'
import CliIcon from '../CliIcon'
import { FolderTypeIcon } from '../AppIcons'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { PROJECT_MARK_CLASS, projectColorStyle } from '../../utils/projectColor'
import {
  CHAT_ROW_MAX_LINES,
  CHAT_ROW_PRESET_ORDER,
  CHAT_ROW_PRESETS,
  chatRowPresetOf,
  chatRowSpares,
  type ChatRowPiece,
  type ChatRowPreset,
} from '../workspace/sidebar/chatRowLayout'
import { copy } from '../../../../shared/copy'
import { PULL_REQUEST_TONE_VAR, pullRequestTone } from '../../../../shared/git/pull-request'

const words = copy.settings.chatRowBuilder

const PIECE_LABEL: Record<ChatRowPiece, string> = {
  icon: words.icon,
  project: words.project,
  machine: words.machine,
  title: words.title,
  status: words.status,
  agents: words.agents,
}

const PRESET_ITEMS: Array<{ value: ChatRowPreset; label: string }> = CHAT_ROW_PRESET_ORDER.map((preset) => ({
  value: preset,
  label: words.presets[preset],
}))

// The example project's hue: a blue, so the folder reads as a project's and
// not as the row's own ink.
const EXAMPLE_HUE = 250

/**
 * The person's own chat rows (owner requests 2026-12-13 and 2026-12-18): a
 * preset to start from, and an example row under it that is built from the
 * same pieces a real row draws. The folder icon, the project's name, the
 * machine's glyph, the title, the time and an agent's line with its pull
 * request and its latest words are each drawn as they look in the list, with
 * made-up values,
 * so a person moves the things they will see rather than words standing in
 * for them. The sidebar beside the page redraws as the pieces move, too.
 *
 * A piece is dragged to another line or to another place on its own line,
 * and dragged below the row's last line to start a new one. It is taken off
 * with the × that shows while the pointer is on it, and put back from the
 * spares underneath, where a click puts it on the first line. The title has
 * no ×: every row has one.
 *
 * The keyboard does what the pointer does. On a focused piece the left and
 * right arrows move it along its line, up and down move it to the line above
 * or below, and Delete takes it off.
 *
 * Every change goes through the store's setter, which makes the layout one
 * the rows can draw (`normalizeChatRowLayout`): the status ends its line, and
 * the agents' lines are a line of their own at the bottom.
 */
export function ChatRowBuilder() {
  const layout = useWorkspaceStore((s) => s.chatRowLayout)
  const setChatRowLayout = useWorkspaceStore((s) => s.setChatRowLayout)
  const [dragging, setDragging] = useState<ChatRowPiece | null>(null)
  const [dropLine, setDropLine] = useState<number | null>(null)
  // Three places to drop a piece, whatever the layout holds now.
  const slots = Array.from({ length: CHAT_ROW_MAX_LINES }, (_, index) => layout.lines[index] ?? [])
  const spares = chatRowSpares(layout)
  // The row draws only the lines it has. While a piece is being dragged, the
  // empty lines under them show too, so that there is somewhere to drop it.
  const shownLines = dragging ? CHAT_ROW_MAX_LINES : Math.max(1, layout.lines.length)

  const place = (piece: ChatRowPiece, line: number, at?: number) => {
    const next = slots.map((pieces) => pieces.filter((other) => other !== piece))
    const target = next[line]
    target.splice(Math.min(at ?? target.length, target.length), 0, piece)
    setChatRowLayout({ lines: next })
  }
  const remove = (piece: ChatRowPiece) =>
    setChatRowLayout({ lines: slots.map((pieces) => pieces.filter((other) => other !== piece)) })

  const onPieceKeyDown = (event: React.KeyboardEvent, piece: ChatRowPiece, line: number, at: number) => {
    if (event.key === 'ArrowLeft' && at > 0) place(piece, line, at - 1)
    else if (event.key === 'ArrowRight') place(piece, line, at + 1)
    else if (event.key === 'ArrowUp' && line > 0) place(piece, line - 1)
    else if (event.key === 'ArrowDown' && line < CHAT_ROW_MAX_LINES - 1) place(piece, line + 1)
    else if ((event.key === 'Delete' || event.key === 'Backspace') && piece !== 'title') remove(piece)
    else return
    event.preventDefault()
    // The piece is drawn afresh in its new place: keep the focus on it.
    const id = pieceId(piece)
    window.requestAnimationFrame(() => document.getElementById(id)?.focus())
  }

  const startDrag = (event: React.DragEvent, piece: ChatRowPiece) => {
    event.dataTransfer.effectAllowed = 'move'
    // not-copy: a drag needs some data to start in every browser; nobody reads it.
    event.dataTransfer.setData('text/plain', piece)
    setDragging(piece)
  }
  const endDrag = () => {
    setDragging(null)
    setDropLine(null)
  }

  const onLineDrop = (event: React.DragEvent<HTMLDivElement>, line: number) => {
    event.preventDefault()
    const piece = dragging
    endDrag()
    if (!piece) return
    // Before the first piece whose middle is right of the pointer.
    const placed = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[data-row-piece]')).filter(
      (other) => other.dataset.rowPiece !== piece,
    )
    const at = placed.findIndex((other) => {
      const bounds = other.getBoundingClientRect()
      return event.clientX < bounds.left + bounds.width / 2
    })
    place(piece, line, at === -1 ? undefined : at)
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <SegmentedControl<ChatRowPreset>
        ariaLabel={copy.settings.settingsPanel.chatRows}
        // As wide as its choices, not stretched to the example row under it.
        className="self-start"
        items={PRESET_ITEMS}
        // A row built piece by piece is none of the presets, so none is chosen.
        value={chatRowPresetOf(layout) ?? ('' as ChatRowPreset)}
        onChange={(preset) => setChatRowLayout(CHAT_ROW_PRESETS[preset])}
      />
      {/* The example row, at about the sidebar's width so that the title
          gives way where it would in the list. */}
      <div className="flex w-full max-w-xs flex-col gap-0.5 rounded-md border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] px-2 py-1.5 text-body">
        {slots.slice(0, shownLines).map((pieces, line) => (
          <div
            key={line}
            role="group"
            aria-label={words.line(line + 1)}
            onDragOver={(event) => {
              if (!dragging) return
              event.preventDefault()
              if (dropLine !== line) setDropLine(line)
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropLine(null)
            }}
            onDrop={(event) => onLineDrop(event, line)}
            className={`flex min-h-5 min-w-0 items-center gap-1.5 rounded-sm ${
              dropLine === line
                ? 'outline-1 -outline-offset-1 outline-dashed outline-[color:var(--accent-primary)]'
                : dragging
                  ? 'outline-1 -outline-offset-1 outline-dashed outline-[color:var(--border-default)]'
                  : ''
            }`}
          >
            {pieces.map((piece, at) => (
              <span
                key={piece}
                id={pieceId(piece)}
                data-row-piece={piece}
                draggable
                tabIndex={0}
                aria-label={PIECE_LABEL[piece]}
                // not-copy: key names, which assistive technology reads as keys and says in its own words.
                aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Delete"
                onDragStart={(event) => startDrag(event, piece)}
                onDragEnd={endDrag}
                onKeyDown={(event) => {
                  if (event.target === event.currentTarget) onPieceKeyDown(event, piece, line, at)
                }}
                className={`group/piece relative flex h-5 min-w-0 cursor-grab items-center rounded-xs px-0.5 hover:bg-[color:var(--bg-hover)] active:cursor-grabbing ${FOCUS_RING_CLASS} ${
                  piece === 'title' || piece === 'agents' ? 'flex-1' : 'shrink-0'
                } ${piece === 'status' ? 'ml-auto' : ''} ${piece === 'project' ? 'shrink' : ''} ${
                  dragging === piece ? 'opacity-45' : ''
                }`}
              >
                <Tooltip
                  content={PIECE_LABEL[piece]}
                  placement="top"
                  wrapperClassName="flex min-w-0 flex-1 items-center"
                >
                  <ExamplePiece piece={piece} before={pieces[at + 1]} />
                </Tooltip>
                {piece === 'title' ? null : (
                  <span className="absolute -right-1.5 -top-1.5 hidden rounded-full bg-[color:var(--bg-surface-raised)] shadow-[var(--shadow-popover)] group-hover/piece:flex group-focus-visible/piece:flex">
                    <IconButton
                      size="3xs"
                      aria-label={words.remove(PIECE_LABEL[piece])}
                      draggable={false}
                      onClick={() => remove(piece)}
                    >
                      <CloseGlyph className="icon-xs" />
                    </IconButton>
                  </span>
                )}
              </span>
            ))}
          </div>
        ))}
      </div>
      {spares.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {spares.map((piece) => (
            <ChipButton
              key={piece}
              variant="outline"
              draggable
              aria-label={words.add(PIECE_LABEL[piece])}
              onDragStart={(event) => startDrag(event, piece)}
              onDragEnd={endDrag}
              onClick={() => place(piece, 0)}
            >
              <ComposerPlusGlyph className="icon-xs" />
              <ExamplePiece piece={piece} />
            </ChipButton>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/**
 * One piece of the example row, drawn as the list draws it: the same glyphs,
 * the same type steps and the same inks (`sidebar/rowParts.tsx`,
 * `sidebar/TerminalLineView.tsx` and the row's seat in `WorkspaceSidebar`).
 * `before` is the piece after it on its line: the machine wears the folder's
 * ink when the folder comes next, as it does in the list.
 */
function ExamplePiece({ piece, before }: { piece: ChatRowPiece; before?: ChatRowPiece }) {
  const example = words.example
  switch (piece) {
    case 'icon':
      return <FolderTypeIcon className="icon-xs shrink-0" color={EXAMPLE_HUE} />
    case 'project':
      return <span className="min-w-0 truncate text-meta text-[color:var(--text-muted)]">{example.project}</span>
    case 'machine':
      return (
        <span
          className={`flex shrink-0 items-center ${before === 'icon' ? PROJECT_MARK_CLASS : 'text-[color:var(--sem-color-mark-teal)]'}`}
          style={before === 'icon' ? projectColorStyle(EXAMPLE_HUE) : undefined}
        >
          <MachineKindGlyph kind="server" className="icon-xs shrink-0" />
        </span>
      )
    case 'title':
      return <span className="min-w-0 truncate text-[color:var(--text-default)]">{example.title}</span>
    case 'status':
      return <span className="text-meta tabular-nums text-[color:var(--text-subtle)]">{example.time}</span>
    case 'agents':
      return (
        <span className="flex min-w-0 items-center gap-2 text-meta text-[color:var(--text-subtle)]">
          <span className="flex size-icon-sm shrink-0 items-center justify-center rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface-raised)]">
            <CliIcon cli="claude-code" className="icon-xs" />
          </span>
          {/* The pull request as its glyph alone, where the branch used to be
              (owner request 2026-12-18), then the agent's latest words. */}
          <span className="inline-flex shrink-0" style={{ color: PULL_REQUEST_TONE_VAR[pullRequestTone('open')] }}>
            <PullRequestGlyph state="open" className="icon-xs" />
          </span>
          <span className="min-w-0 truncate">{example.words}</span>
        </span>
      )
  }
}

function pieceId(piece: ChatRowPiece): string {
  return `chat-row-piece-${piece}`
}
