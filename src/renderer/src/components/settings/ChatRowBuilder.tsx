import React, { useState } from 'react'

import { AttachmentChip } from '../ui/AttachmentChip'
import { ChipButton, FOCUS_RING_CLASS, SegmentedControl } from '../ui'
import { ComposerPlusGlyph } from '../ui/ComposerGlyphs'
import { useWorkspaceStore } from '../../store/workspaceStore'
import {
  CHAT_ROW_MAX_LINES,
  CHAT_ROW_PIECES,
  CHAT_ROW_PRESET_ORDER,
  CHAT_ROW_PRESETS,
  chatRowPresetOf,
  type ChatRowPiece,
  type ChatRowPreset,
} from '../workspace/sidebar/chatRowLayout'
import { copy } from '../../../../shared/copy'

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

/**
 * The person's own chat rows (owner request 2026-12-13): a preset to start
 * from, and the row's lines as rows of chips under it. A chip is dragged to
 * another line or to another place on its own, taken off with its ×, and put
 * back from the spares underneath, where a click puts it on the first line.
 * The sidebar beside the page is the preview: it redraws as the chips move.
 *
 * The keyboard does what the pointer does. On a focused chip the left and
 * right arrows move it along its line, up and down move it to the line above
 * or below, and Delete takes it off. The title has no ×: every row has one.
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
  // Three places to drop a chip, whatever the layout holds now.
  const slots = Array.from({ length: CHAT_ROW_MAX_LINES }, (_, index) => layout.lines[index] ?? [])
  const used = new Set(slots.flat())
  const spares = CHAT_ROW_PIECES.filter((piece) => !used.has(piece))

  const place = (piece: ChatRowPiece, line: number, at?: number) => {
    const next = slots.map((pieces) => pieces.filter((other) => other !== piece))
    const target = next[line]
    target.splice(Math.min(at ?? target.length, target.length), 0, piece)
    setChatRowLayout({ lines: next })
  }
  const remove = (piece: ChatRowPiece) =>
    setChatRowLayout({ lines: slots.map((pieces) => pieces.filter((other) => other !== piece)) })

  const onChipKeyDown = (event: React.KeyboardEvent, piece: ChatRowPiece, line: number, at: number) => {
    if (event.key === 'ArrowLeft' && at > 0) place(piece, line, at - 1)
    else if (event.key === 'ArrowRight') place(piece, line, at + 1)
    else if (event.key === 'ArrowUp' && line > 0) place(piece, line - 1)
    else if (event.key === 'ArrowDown' && line < CHAT_ROW_MAX_LINES - 1) place(piece, line + 1)
    else if ((event.key === 'Delete' || event.key === 'Backspace') && piece !== 'title') remove(piece)
    else return
    event.preventDefault()
    // The chip is drawn afresh in its new place: keep the focus on it.
    const id = chipId(piece)
    window.requestAnimationFrame(() => document.getElementById(id)?.focus())
  }

  const onLineDrop = (event: React.DragEvent<HTMLDivElement>, line: number) => {
    event.preventDefault()
    setDropLine(null)
    const piece = dragging
    setDragging(null)
    if (!piece) return
    // Before the first chip whose middle is right of the pointer.
    const chips = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[data-row-piece]')).filter(
      (chip) => chip.dataset.rowPiece !== piece,
    )
    const at = chips.findIndex((chip) => {
      const bounds = chip.getBoundingClientRect()
      return event.clientX < bounds.left + bounds.width / 2
    })
    place(piece, line, at === -1 ? undefined : at)
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <SegmentedControl<ChatRowPreset>
        ariaLabel={copy.settings.settingsPanel.chatRows}
        items={PRESET_ITEMS}
        // A row built piece by piece is none of the presets, so none is chosen.
        value={chatRowPresetOf(layout) ?? ('' as ChatRowPreset)}
        onChange={(preset) => setChatRowLayout(CHAT_ROW_PRESETS[preset])}
      />
      <div className="flex flex-col gap-1.5">
        {slots.map((pieces, line) => (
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
            className={`flex min-h-control-sm flex-wrap items-center gap-1.5 rounded-sm border border-dashed p-1 ${
              dropLine === line ? 'border-[color:var(--accent-primary)]' : 'border-[color:var(--border-default)]'
            }`}
          >
            {pieces.map((piece, at) => (
              <span
                key={piece}
                id={chipId(piece)}
                data-row-piece={piece}
                draggable
                tabIndex={0}
                aria-label={PIECE_LABEL[piece]}
                // not-copy: key names, which assistive technology reads as keys and says in its own words.
                aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Delete"
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = 'move'
                  // not-copy: a drag needs some data to start in every browser; nobody reads it.
                  event.dataTransfer.setData('text/plain', piece)
                  setDragging(piece)
                }}
                onDragEnd={() => {
                  setDragging(null)
                  setDropLine(null)
                }}
                onKeyDown={(event) => {
                  if (event.target === event.currentTarget) onChipKeyDown(event, piece, line, at)
                }}
                className={`inline-flex cursor-grab rounded-sm active:cursor-grabbing ${FOCUS_RING_CLASS} ${
                  dragging === piece ? 'opacity-45' : ''
                }`}
              >
                <AttachmentChip
                  label={PIECE_LABEL[piece]}
                  removeLabel={piece === 'title' ? undefined : words.remove(PIECE_LABEL[piece])}
                  onRemove={piece === 'title' ? undefined : () => remove(piece)}
                />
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
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = 'move'
                // not-copy: a drag needs some data to start in every browser; nobody reads it.
                event.dataTransfer.setData('text/plain', piece)
                setDragging(piece)
              }}
              onDragEnd={() => {
                setDragging(null)
                setDropLine(null)
              }}
              onClick={() => place(piece, 0)}
            >
              <ComposerPlusGlyph className="icon-xs" />
              {PIECE_LABEL[piece]}
            </ChipButton>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function chipId(piece: ChatRowPiece): string {
  return `chat-row-piece-${piece}`
}
