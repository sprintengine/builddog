// The composer's buttons and its context menu.

import { chordLabel } from '../../../commands/chordLabel'
import React from 'react'
import { SendButton, ContextMenu, MenuItem, MenuDivider, Tooltip } from '../../ui'
import { StopGlyph } from './stopGlyph'
import { copy } from '../../../../../shared/copy'

// Menu shortcut hints use the platform's own editing chords, so the composer
// menu teaches the keyboard path instead of inventing one.
export function editingShortcut(platform: string, key: string): string {
  return chordLabel(`Primary+${key}`, platform)
}

// The composer's send: the accent disc that carries only its arrow. Built from
// the kit rather than by hand (2026-09-02 audit, ruling 9): the send is the
// composer's ONE primary — the kit's `SendButton`, the primary made round, at the
// control-sm step (owner ruling 2026-10-04, the same small accent disc the New
// chat composer sends with).
export function ComposerSendButton({
  ariaLabel,
  onClick,
  disabled,
  children,
}: {
  ariaLabel: string
  onClick: (event: React.MouseEvent) => void
  disabled?: boolean
  children: React.ReactNode
}) {
  return (
    <SendButton
      size="sm"
      aria-label={ariaLabel}
      onClick={onClick}
      disabled={disabled}
      className="w-control-sm shrink-0"
    >
      {children}
    </SendButton>
  )
}

/**
 * How long a press on what takes the Stop's place is not taken. The send and
 * Resume come up under the pointer as the turn ends, and the second click of a
 * hurried stop is not a send.
 */
export const STOP_PRESS_GUARD_MS = 600

/** The composer's Stop, on the send's disc while the agent works. It says when it has been heard. */
export function ComposerStopButton({ stopping, onStop }: { stopping: boolean; onStop: () => void }) {
  const words = copy.panels.agentChat.composerControls
  return (
    <Tooltip content={stopping ? words.stopping : words.stopEsc} placement="top">
      <SendButton
        size="sm"
        fill="ink"
        aria-label={stopping ? words.stopping : words.stopResponding}
        // not-copy: aria-keyshortcuts takes a key name that assistive technology parses, not words.
        aria-keyshortcuts="Escape"
        busy={stopping}
        onClick={onStop}
        data-composer-stop=""
        className="w-control-sm shrink-0"
      >
        <StopGlyph className="icon-sm shrink-0" />
      </SendButton>
    </Tooltip>
  )
}

// What the composer's right-click menu was opened over: the point to open at,
// the selection at the moment of the click (opening the menu moves focus off
// the field), and the clipboard text read for that open so Paste is enabled
// only when there is something to paste.
export type ComposerMenuState = {
  x: number
  y: number
  selectionStart: number
  selectionEnd: number
  clipboardText: string
}

// Right-click menu for the composer (1793). Send leads — it is the reason this
// menu exists and the action the surrounding field is for — with the standard
// editing actions below it. Send reads the same rule as the send button and
// Enter, so all three agree on when a turn commits and whether it queues.
export function ComposerContextMenu({
  menu,
  send,
  editable,
  onSend,
  onCut,
  onCopy,
  onPaste,
  onSelectAll,
  onClose,
}: {
  menu: ComposerMenuState
  send: { label: string; disabled: boolean }
  editable: boolean
  onSend: () => void
  onCut: () => void
  onCopy: () => void
  onPaste: () => void
  onSelectAll: () => void
  onClose: () => void
}) {
  const platform = typeof window !== 'undefined' ? (window.api?.platform ?? '') : ''
  const hasSelection = menu.selectionEnd > menu.selectionStart
  const run = (action: () => void) => () => {
    action()
    onClose()
  }
  return (
    <ContextMenu
      x={menu.x}
      y={menu.y}
      ariaLabel={copy.panels.agentChat.composerControls.messageActions}
      onClose={onClose}
      surfaceClassName="min-w-[200px]"
    >
      <MenuItem disabled={send.disabled} shortcut={copy.panels.agentChat.composerControls.enter} onClick={run(onSend)}>
        {send.label}
      </MenuItem>
      <MenuDivider />
      <MenuItem disabled={!editable || !hasSelection} shortcut={editingShortcut(platform, 'X')} onClick={run(onCut)}>
        {copy.panels.agentChat.composerControls.cut}
      </MenuItem>
      <MenuItem disabled={!hasSelection} shortcut={editingShortcut(platform, 'C')} onClick={run(onCopy)}>
        {copy.panels.agentChat.composerControls.copy}
      </MenuItem>
      <MenuItem
        disabled={!editable || menu.clipboardText === ''}
        shortcut={editingShortcut(platform, 'V')}
        onClick={run(onPaste)}
      >
        {copy.panels.agentChat.composerControls.paste}
      </MenuItem>
      <MenuDivider />
      <MenuItem shortcut={editingShortcut(platform, 'A')} onClick={run(onSelectAll)}>
        {copy.panels.agentChat.composerControls.selectAll}
      </MenuItem>
    </ContextMenu>
  )
}
