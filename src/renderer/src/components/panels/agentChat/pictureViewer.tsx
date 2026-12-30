import { useCallback, useEffect, useState } from 'react'
import { IconButton, MediaButton, Tooltip } from '../../ui'
import { ContextMenu, MenuDivider, MenuItem } from '../../ui/ContextMenu'
import { pictureBytes, writeClipboardImage, type ClipboardImage } from '../../../utils/clipboardImage'
import { OpenInWindowGlyph } from '../../ui/OpenInWindowGlyph'
import { showToast } from '../../../store/toastStore'
import { DrawingViewer } from './diagramViewer'
import type { DiagramSize } from './diagramViewerModel'
import { LeaveCommentItem, turnOfElement, useVisualComments, type LeaveComment } from './visualComments'
import { usePictureFrame } from './pictureSize'
import type { ThumbnailBox } from '../../../../../shared/thumbnail-size'
import { ChevronRightGlyph } from './toolRows/ToolKindGlyph'
import { errorMessage } from '../../../../../shared/errors'
import { copy as appCopy } from '../../../../../shared/copy'

// A picture in a chat is held to the chat's column. A click opens it in the
// dialog that a diagram opens in, with the same zoom, and the arrow keys walk
// the pictures of the same message or turn, in the order they are read.

/** Where else a picture opens: the file pane, the browser, or the system's own viewer. */
export type PictureElsewhere = { label: string; open: () => void }

type ShownPicture = { src: string; name: string; elsewhere?: PictureElsewhere; size: DiagramSize | null }

// Where each drawn picture opens. The viewer finds its neighbours on the page,
// since a row knows its own picture and not the ones around it.
const elsewheres = new WeakMap<Element, PictureElsewhere>()

const naturalSize = (image: HTMLImageElement): DiagramSize | null =>
  image.naturalWidth && image.naturalHeight ? { width: image.naturalWidth, height: image.naturalHeight } : null

/** The pictures of the message or turn that `image` is in, each once, and the place of `image` among them. */
function picturesAround(image: HTMLImageElement): { pictures: ShownPicture[]; at: number } {
  // not-copy: A CSS selector that code matches elements against, which no person reads.
  const row = image.closest('[data-conversation-row-kind]')
  const around = row ? [...row.querySelectorAll<HTMLImageElement>('img[data-chat-picture]')] : [image]
  const pictures = new Map<string, ShownPicture>()
  for (const each of around)
    if (!pictures.has(each.src))
      pictures.set(each.src, {
        src: each.src,
        name: each.dataset.chatPicture ?? each.alt,
        elsewhere: elsewheres.get(each),
        size: naturalSize(each),
      })
  return { pictures: [...pictures.values()], at: [...pictures.keys()].indexOf(image.src) }
}

/** Puts the picture on the clipboard, and says whether it landed: nothing else on screen would. */
async function copyPicture(image: ClipboardImage): Promise<void> {
  const words = appCopy.panels.composerAttachmentStrip
  const copied = await writeClipboardImage(image)
  showToast(copied ? { tone: 'good', title: words.imageCopied } : { tone: 'error', title: words.couldNotCopyThatImage })
}

/** Saves the picture as a file, through the save that a window or a browser tab has of its own. */
function savePicture(image: ClipboardImage, name: string): void {
  const link = document.createElement('a')
  link.href = `data:${image.mediaType};base64,${image.dataBase64}`
  const kind = image.mediaType.split('/')[1]?.replace(/\+.*$/u, '').replace('jpeg', 'jpg') ?? 'png'
  link.download = /\.[a-z0-9]{2,5}$/iu.test(name) ? name : `${name}.${kind}`
  link.click()
}

/** A picture's own menu, on a right-click. */
export function PictureMenu({
  at,
  name,
  image,
  elsewhere,
  reveal,
  leaveComment,
  onClose,
}: {
  at: { x: number; y: number }
  name: string
  image: ClipboardImage
  elsewhere?: PictureElsewhere
  /** Shows the picture's file in its folder. */
  reveal?: PictureElsewhere
  /** Comments on the place that was right-clicked, where the picture is open in a chat. */
  leaveComment?: LeaveComment | null
  onClose: () => void
}) {
  return (
    <ContextMenu x={at.x} y={at.y} ariaLabel={name} onClose={onClose}>
      {leaveComment ? (
        <>
          <LeaveCommentItem leave={leaveComment} onClose={onClose} />
          <MenuDivider />
        </>
      ) : null}
      <MenuItem
        onClick={() => {
          onClose()
          void copyPicture(image)
        }}
      >
        {appCopy.panels.composerAttachmentStrip.copyImage}
      </MenuItem>
      <MenuItem
        onClick={() => {
          onClose()
          savePicture(image, name)
        }}
      >
        {appCopy.panels.agentChat.pictureViewer.savePicture}
      </MenuItem>
      {elsewhere ? (
        <MenuItem
          onClick={() => {
            onClose()
            elsewhere.open()
          }}
        >
          {elsewhere.label}
        </MenuItem>
      ) : null}
      {reveal ? (
        <MenuItem
          onClick={() => {
            onClose()
            reveal.open()
          }}
        >
          {reveal.label}
        </MenuItem>
      ) : null}
    </ContextMenu>
  )
}

/** The system's own viewer, for a picture that is a `data:` URL. */
export function systemViewer(src: string, name?: string): PictureElsewhere {
  return {
    label: appCopy.panels.agentChat.pictureViewer.openInAnotherApp,
    open: () => {
      const { mediaType, dataBase64 } = pictureBytes(src) ?? { mediaType: '', dataBase64: '' }
      void window.api.openImageAttachment({ mediaType, dataBase64, name }).catch((error: unknown) =>
        showToast({
          tone: 'error',
          title: appCopy.panels.agentChat.pictureViewer.couldNotOpenThatImage,
          description: errorMessage(error),
        }),
      )
    },
  }
}

/** A picture that opens larger. */
export function ViewablePicture({
  src,
  name,
  alt = name,
  label,
  elsewhere,
  box,
  id,
  className,
  imageClassName,
  onError,
  onContextMenu,
}: {
  src: string
  name: string
  alt?: string
  /** What the button says that it opens. */
  label: string
  elsewhere?: PictureElsewhere
  /** Sizes the picture to its own proportions inside this. Without it, the classes do. */
  box?: ThumbnailBox
  /** Names the picture, so that its size is known the next time it is drawn. */
  id?: string
  className?: string
  imageClassName: string
  onError?: () => void
  onContextMenu?: (event: React.MouseEvent) => void
}) {
  const [viewing, setViewing] = useState<{ pictures: ShownPicture[]; at: number; turnId: string | null } | null>(null)
  const close = useCallback(() => setViewing(null), [])
  const frame = usePictureFrame(src, box, id)
  return (
    <>
      <MediaButton
        aria-label={label}
        className={className}
        style={frame.style}
        onContextMenu={onContextMenu}
        onClick={(event) => {
          const image = event.currentTarget.querySelector('img')
          if (image) setViewing({ ...picturesAround(image), turnId: turnOfElement(image) })
        }}
      >
        <img
          ref={(image) => {
            if (image && elsewhere) elsewheres.set(image, elsewhere)
          }}
          data-chat-picture={name}
          src={src}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          onLoad={frame.onLoad}
          onError={onError}
          className={imageClassName}
        />
      </MediaButton>
      {viewing ? <PictureViewer {...viewing} onClose={close} /> : null}
    </>
  )
}

function PictureViewer({
  pictures,
  at,
  turnId,
  onClose,
}: {
  pictures: ShownPicture[]
  at: number
  /** The reply that shows them, for a comment to go back to. */
  turnId: string | null
  onClose: () => void
}) {
  const [index, setIndex] = useState(at)
  const [loaded, setLoaded] = useState<{ src: string; size: DiagramSize | null }>()
  const [menuAt, setMenuAt] = useState<{ x: number; y: number; leaveComment?: LeaveComment | null } | null>(null)
  const closeMenu = useCallback(() => setMenuAt(null), [])
  const picture = pictures[index]
  const image = pictureBytes(picture.src)
  const last = pictures.length - 1
  const size = (loaded?.src === picture.src ? loaded.size : null) ?? picture.size
  const { elsewhere } = picture
  const comments = useVisualComments({ content: picture.src, name: picture.name, kind: 'picture', turnId }, onClose)

  useEffect(() => {
    if (!last) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
      if (!step) return
      event.preventDefault()
      setIndex((current) => Math.min(last, Math.max(0, current + step)))
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [last])

  const words = appCopy.panels.agentChat.pictureViewer
  return (
    <DrawingViewer
      title={picture.name}
      size={size}
      fitKey={picture.src}
      onClose={onClose}
      actions={
        <>
          {comments.actions}
          {last ? (
            <>
              <IconButton
                size="sm"
                tone="subtle"
                aria-label={words.previous}
                disabled={index === 0}
                onClick={() => setIndex(index - 1)}
              >
                <ChevronRightGlyph className="size-icon-sm rotate-180" />
              </IconButton>
              <span className="text-meta tabular-nums text-[color:var(--text-muted)]" aria-live="polite">
                {words.place(index + 1, pictures.length)}
              </span>
              <IconButton
                size="sm"
                tone="subtle"
                aria-label={words.next}
                disabled={index === last}
                onClick={() => setIndex(index + 1)}
              >
                <ChevronRightGlyph className="size-icon-sm" />
              </IconButton>
            </>
          ) : null}
          {elsewhere ? (
            <Tooltip content={elsewhere.label}>
              <IconButton
                size="sm"
                tone="subtle"
                aria-label={elsewhere.label}
                onClick={() => {
                  onClose()
                  elsewhere.open()
                }}
              >
                <OpenInWindowGlyph className="size-icon-sm" />
              </IconButton>
            </Tooltip>
          ) : null}
        </>
      }
    >
      {(scale) => (
        <div
          className="relative"
          onContextMenu={(event) => {
            // A right-click on the open menu comes here too, up React's tree.
            if (!event.currentTarget.contains(event.target as Node)) return
            // A picture that is on the web has no menu here but the comment's.
            if (!image && comments.commentAt) return
            event.preventDefault()
            const at = { x: event.clientX, y: event.clientY }
            setMenuAt({ ...at, leaveComment: comments.commentAt?.(at) })
          }}
        >
          <img
            key={picture.src}
            src={picture.src}
            alt={picture.name}
            referrerPolicy="no-referrer"
            draggable={false}
            onLoad={(event) => setLoaded({ src: picture.src, size: naturalSize(event.currentTarget) })}
            className={size ? 'max-w-none' : 'max-w-full'}
            style={size ? { width: size.width * scale, height: size.height * scale } : undefined}
          />
          {menuAt && image ? (
            <PictureMenu
              at={menuAt}
              name={picture.name}
              image={image}
              elsewhere={elsewhere}
              leaveComment={menuAt.leaveComment}
              onClose={closeMenu}
            />
          ) : null}
          {comments.layer}
        </div>
      )}
    </DrawingViewer>
  )
}
