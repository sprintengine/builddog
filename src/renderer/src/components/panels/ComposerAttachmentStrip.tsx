// The images staged on a composer before they are sent, and the two helpers
// that describe them. Shared by the chat composer (AgentChatView) and the
// new-chat launch surface (NewAgentPanel): the launch surface is lazily loaded
// and must not import the whole chat panel for one strip, the same split
// utils/imageFileTransfer already makes for the DataTransfer plumbing.

import { memo, useState } from 'react'

import type { ConversationImageAttachment } from '../../../../shared/conversation-runtime'
import { PictureMenu, systemViewer, ViewablePicture } from './agentChat/pictureViewer'
import { ComposerFileChip } from './agentChat/ComposerFileChip'
import { ComposerRemoveBadge } from './agentChat/ComposerRemoveBadge'
import { STAGED_PICTURE, type ThumbnailBox } from '../../../../shared/thumbnail-size'
import { copy } from '../../../../shared/copy'

// A `data:` URL for rendering an attachment thumbnail. The base64 is already in
// memory, so this avoids an object-URL lifecycle with nothing to revoke.
//
// Built once per attachment and kept while the attachment is: the URL is as
// long as the image's base64, often megabytes, and building it on each render
// copied the whole picture again and made React compare two such strings
// character by character to find nothing had changed. An attachment is never
// edited in place, so its object is the key.
const previewUrls = new WeakMap<ConversationImageAttachment, string>()

export function attachmentPreviewUrl(attachment: ConversationImageAttachment): string {
  let url = previewUrls.get(attachment)
  if (url === undefined) {
    url = `data:${attachment.mediaType};base64,${attachment.dataBase64}`
    previewUrls.set(attachment, url)
  }
  return url
}

export function attachmentCountLabel(count: number): string {
  return copy.panels.composerAttachmentStrip.images(count)
}

function attachmentImageLabel(attachment: ConversationImageAttachment): string {
  return attachment.name ?? copy.panels.composerAttachmentStrip.attachedImage2
}

// One thumbnail, everywhere an attachment is shown: staged on the composer and
// sent in a bubble. It is a button because it does something — the two surfaces
// only disagree about how big it is: a `box` keeps the picture's own
// proportions, and a `className` alone crops it to a size. A right-click copies the picture,
// so it can be pasted into another chat. Memoized: the composer re-renders
// on every keystroke, and a staged picture has not changed.
export const AttachmentThumbnail = memo(function AttachmentThumbnail({
  attachment,
  box,
  className,
}: {
  attachment: ConversationImageAttachment
  box?: ThumbnailBox
  className?: string
}) {
  const label = attachmentImageLabel(attachment)
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  return (
    <>
      <ViewablePicture
        src={attachmentPreviewUrl(attachment)}
        name={label}
        label={copy.panels.composerAttachmentStrip.open(label)}
        elsewhere={systemViewer(attachmentPreviewUrl(attachment), attachment.name)}
        box={box}
        id={attachment.id}
        className={className}
        imageClassName="h-full w-full object-cover"
        onContextMenu={(event) => {
          // The picture's own menu, not the message's around it.
          event.preventDefault()
          event.stopPropagation()
          setMenuAt({ x: event.clientX, y: event.clientY })
        }}
      />
      {menuAt ? <PictureMenu at={menuAt} name={label} image={attachment} onClose={() => setMenuAt(null)} /> : null}
    </>
  )
})

// Images staged for the next turn, inside the composer surface above the text
// field so the message reads as one thing. The remove control hangs over the
// thumbnail's corner — the thumbnail is the content, not a card of chrome.
// Files attached by path follow the images as cards (ComposerFileChip): the
// agent receives their paths, the person sees the files. Renders nothing when there is nothing staged.
export function ComposerAttachmentStrip({
  attachments,
  reading,
  adding = 0,
  onRemove,
  files = [],
  onRemoveFile,
  className = 'px-3 pt-2.5',
}: {
  attachments: ConversationImageAttachment[]
  reading: number
  /** Files being sent up or saved, before each has a path. */
  adding?: number
  onRemove: (id: string) => void
  /** Files attached by path, in the order they were added. */
  files?: readonly string[]
  onRemoveFile?: (path: string) => void
  // The strip's inset, owned by the surface that mounts it: the chat composer
  // sits it above a padded field, the launch surface inside a padded box.
  className?: string
}) {
  if (attachments.length === 0 && files.length === 0 && reading === 0 && adding === 0) return null
  return (
    <ul className={`flex flex-wrap items-end gap-2 ${className}`}>
      {attachments.map((attachment) => (
        <li key={attachment.id} className="relative">
          <AttachmentThumbnail attachment={attachment} box={STAGED_PICTURE} />
          <ComposerRemoveBadge
            label={copy.panels.composerAttachmentStrip.remove(
              attachment.name ?? copy.panels.composerAttachmentStrip.attachedImage,
            )}
            onRemove={() => onRemove(attachment.id)}
          />
        </li>
      ))}
      {files.map((path) => (
        <li key={`file:${path}`}>
          <ComposerFileChip path={path} onRemove={onRemoveFile} />
        </li>
      ))}
      {reading > 0 ? (
        <li className="text-meta leading-5 text-[color:var(--text-muted)]">
          {copy.panels.composerAttachmentStrip.reading}
          {attachmentCountLabel(reading)}…
        </li>
      ) : null}
      {adding > 0 ? (
        <li className="text-meta leading-5 text-[color:var(--text-muted)]">
          {copy.panels.composerAttachmentStrip.addingFiles(adding)}
        </li>
      ) : null}
    </ul>
  )
}
