import React, { useState } from 'react'
import { ContextMenu, MenuItem } from '../../ui'
import { copyToClipboardWithToast } from '../../../utils/copyToClipboardWithToast'
import { selectionClipboard, type SelectionClipboard } from '../../../utils/selectionToMarkdown'
import type { ClipboardImage } from '../../../utils/clipboardImage'
import { copy as appCopy } from '../../../../../shared/copy'

/** What a message's right-click menu copies. Built only when an item is picked. */
export type MessageCopySource = {
  /** The menu's accessible name: what was right-clicked, "Reply" or "Message". */
  name: string
  /** The item that copies both flavours, named as the row's glyph is: "Copy reply". */
  label: string
  /** The markdown, which is the plain flavour and all that Copy as Markdown writes. */
  markdown: () => string
  /** The rendered flavour beside it. */
  html: () => string
  /** The message's picture, written with the words; a message of pictures alone copies as its picture. */
  image?: () => Promise<ClipboardImage | null>
}

/**
 * The right-click menu on a message or a reply: Copy, which writes the markdown
 * and its rendered HTML so a paste into an email or a document keeps the
 * formatting, and Copy as Markdown beside it, which writes the markdown alone
 * for the editor that should show the source. The row's copy glyph does the
 * first on a click and the second on a Shift-click; this is where the second
 * can be found without knowing that.
 *
 * With words selected in the conversation, Copy leads the menu and copies just
 * them, as Cmd-C or Ctrl-C does (owner request 2026-12-10): the markdown they
 * were rendered from and the HTML beside it. The selection is read at the
 * right-click, so the menu opening cannot lose it.
 *
 * A right-click something inside already answered (a file link's own menu) and
 * one in a field are left alone.
 */
export function useMessageCopyMenu(source: MessageCopySource | null): {
  onContextMenu: (event: React.MouseEvent) => void
  menu: React.ReactNode
} {
  const [point, setPoint] = useState<{ x: number; y: number; selection: SelectionClipboard | null } | null>(null)
  const onContextMenu = (event: React.MouseEvent) => {
    if (!source || event.defaultPrevented) return
    const target = event.target as Element | null
    // not-copy: A CSS selector that code matches elements against, which no person reads.
    if (target?.closest?.('input, textarea, [contenteditable="true"]')) return
    event.preventDefault()
    // The whole transcript, so a selection that runs across messages copies whole.
    const scope = event.currentTarget.closest('[role="log"]') ?? event.currentTarget
    const selection = selectionClipboard(scope.ownerDocument.getSelection(), scope)
    setPoint({ x: event.clientX, y: event.clientY, selection })
  }
  const close = () => setPoint(null)
  const menu =
    point && source ? (
      <ContextMenu x={point.x} y={point.y} ariaLabel={source.name} onClose={close}>
        {point.selection ? (
          <MenuItem
            onClick={() => {
              const selected = point.selection!
              close()
              void copyToClipboardWithToast(() => selected.text, { html: () => selected.html })
            }}
          >
            {appCopy.panels.agentChat.messageCopyMenu.copySelection}
          </MenuItem>
        ) : null}
        <MenuItem
          onClick={() => {
            close()
            void copyToClipboardWithToast(source.markdown, { html: source.html, image: source.image })
          }}
        >
          {source.label}
        </MenuItem>
        {/* Pictures alone have no markdown to give. */}
        {source.markdown().trim() ? (
          <MenuItem
            onClick={() => {
              close()
              void copyToClipboardWithToast(source.markdown)
            }}
          >
            {appCopy.panels.agentChat.messageCopyMenu.copyAsMarkdown}
          </MenuItem>
        ) : null}
      </ContextMenu>
    ) : null
  return { onContextMenu, menu }
}
