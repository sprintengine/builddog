import React, { useState } from 'react'
import { ContextMenu, MenuItem, MenuDivider } from '../../ui'
import { copyToClipboardWithToast } from '../../../utils/copyToClipboardWithToast'
import { selectionClipboard, type SelectionClipboard } from '../../../utils/selectionToMarkdown'
import type { ClipboardImage } from '../../../utils/clipboardImage'
import { copy as appCopy } from '../../../../../shared/copy'

/** What a message's right-click menu copies. Built only when an item is picked. */
type MessageCopySource = {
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
 * A right-click on a web link in the message leads with Open link and Copy
 * link, and one on a mail link with Copy email address, as a browser's menu
 * does; the message's own items follow them.
 *
 * What the row offers beside its time (Edit from here, Fork from here) closes
 * the menu, so it is found without a hover.
 *
 * A right-click something inside already answered (a file link's own menu) and
 * one in a field are left alone.
 */
export function useMessageCopyMenu(source: MessageCopySource | null): {
  onContextMenu: (event: React.MouseEvent) => void
  menu: React.ReactNode
} {
  const [point, setPoint] = useState<{
    x: number
    y: number
    selection: SelectionClipboard | null
    link: MessageLink | null
    actions: HTMLButtonElement[]
  } | null>(null)
  const onContextMenu = (event: React.MouseEvent) => {
    if (!source || event.defaultPrevented) return
    const target = event.target as Element | null
    // not-copy: A CSS selector that code matches elements against, which no person reads.
    if (target?.closest?.('input, textarea, [contenteditable="true"]')) return
    event.preventDefault()
    // The whole transcript, so a selection that runs across messages copies whole.
    const scope = event.currentTarget.closest('[role="log"]') ?? event.currentTarget
    const selection = selectionClipboard(scope.ownerDocument.getSelection(), scope)
    // not-copy: A CSS selector that code matches elements against, which no person reads.
    const row = event.currentTarget.closest('[data-conversation-row-kind]')
    const actions = [...(row?.querySelectorAll<HTMLButtonElement>('[data-message-action] button') ?? [])]
    setPoint({ x: event.clientX, y: event.clientY, selection, link: messageLinkAt(target), actions })
  }
  const item = (label: string, act: () => void) => (
    <MenuItem
      onClick={() => {
        setPoint(null)
        act()
      }}
    >
      {label}
    </MenuItem>
  )
  const words = appCopy.panels.agentChat.messageCopyMenu
  const { selection, link, actions = [] } = point ?? {}
  const menu =
    point && source ? (
      <ContextMenu x={point.x} y={point.y} ariaLabel={source.name} onClose={() => setPoint(null)}>
        {/* The anchor's own click, so the link opens exactly as a click on it
            would: in the system browser from a window, in a new tab from a browser. */}
        {link?.kind === 'web' ? item(words.openLink, () => link.anchor.click()) : null}
        {link ? (
          <>
            {item(link.kind === 'web' ? words.copyLink : words.copyEmailAddress, () => {
              void copyToClipboardWithToast(() => link.href)
            })}
            <MenuDivider />
          </>
        ) : null}
        {selection
          ? item(words.copySelection, () => {
              void copyToClipboardWithToast(() => selection.text, { html: () => selection.html })
            })
          : null}
        {item(source.label, () => {
          void copyToClipboardWithToast(source.markdown, { html: source.html, image: source.image })
        })}
        {/* Pictures alone have no markdown to give. */}
        {source.markdown().trim()
          ? item(words.copyAsMarkdown, () => {
              void copyToClipboardWithToast(source.markdown)
            })
          : null}
        {/* What the row offers on hover, pressed for the person: the same
            button, so the same dialog and the same reason when it cannot. */}
        {actions.length > 0 ? <MenuDivider /> : null}
        {actions.map((button) => (
          <MenuItem
            key={button.textContent}
            disabled={button.disabled}
            onClick={() => {
              setPoint(null)
              button.click()
            }}
          >
            {button.textContent}
          </MenuItem>
        ))}
      </ContextMenu>
    ) : null
  return { onContextMenu, menu }
}

type MessageLink = { kind: 'web' | 'mail'; href: string; anchor: HTMLAnchorElement }

/**
 * The link under a right-click in a message, if it is one worth handing on: a
 * web address, or the address of a mail link without its `mailto:` and its
 * query, which is what a mail field takes.
 */
export function messageLinkAt(target: Element | null): MessageLink | null {
  const anchor = target?.closest?.('a[href]')
  if (!(anchor instanceof HTMLAnchorElement)) return null
  let url: URL
  try {
    url = new URL(anchor.href)
  } catch {
    return null
  }
  if (url.protocol === 'http:' || url.protocol === 'https:') return { kind: 'web', href: url.href, anchor }
  if (url.protocol === 'mailto:' && url.pathname) {
    let address = url.pathname
    try {
      address = decodeURIComponent(address)
    } catch {
      // A malformed escape keeps the address as it was written.
    }
    return { kind: 'mail', href: address, anchor }
  }
  return null
}
