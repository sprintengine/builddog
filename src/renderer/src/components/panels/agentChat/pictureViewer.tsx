import { useCallback, useEffect, useState } from 'react'
import { IconButton, MediaButton, Tooltip } from '../../ui'
import { OpenInWindowGlyph } from '../../ui/OpenInWindowGlyph'
import { showToast } from '../../../store/toastStore'
import { DrawingViewer } from './diagramViewer'
import type { DiagramSize } from './diagramViewerModel'
import { ChevronRightGlyph } from './toolRows/ToolKindGlyph'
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

/** The system's own viewer, for a picture that is a `data:` URL. */
export function systemViewer(src: string, name?: string): PictureElsewhere {
  return {
    label: appCopy.panels.agentChat.pictureViewer.openInAnotherApp,
    open: () => {
      const [, mediaType = '', dataBase64 = ''] = /^data:([^;,]+);base64,(.*)$/su.exec(src) ?? []
      void window.api
        .openImageAttachment({ mediaType, dataBase64: dataBase64.replace(/\s/gu, ''), name })
        .catch((error: unknown) =>
          showToast({
            tone: 'error',
            title: appCopy.panels.agentChat.pictureViewer.couldNotOpenThatImage,
            description: error instanceof Error ? error.message : String(error),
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
  className?: string
  imageClassName: string
  onError?: () => void
  onContextMenu?: (event: React.MouseEvent) => void
}) {
  const [viewing, setViewing] = useState<{ pictures: ShownPicture[]; at: number } | null>(null)
  const close = useCallback(() => setViewing(null), [])
  return (
    <>
      <MediaButton
        aria-label={label}
        className={className}
        onContextMenu={onContextMenu}
        onClick={(event) => {
          const image = event.currentTarget.querySelector('img')
          if (image) setViewing(picturesAround(image))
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
          onError={onError}
          className={imageClassName}
        />
      </MediaButton>
      {viewing ? <PictureViewer {...viewing} onClose={close} /> : null}
    </>
  )
}

function PictureViewer({ pictures, at, onClose }: { pictures: ShownPicture[]; at: number; onClose: () => void }) {
  const [index, setIndex] = useState(at)
  const [loaded, setLoaded] = useState<{ src: string; size: DiagramSize | null }>()
  const picture = pictures[index]
  const last = pictures.length - 1
  const size = (loaded?.src === picture.src ? loaded.size : null) ?? picture.size
  const { elsewhere } = picture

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
      )}
    </DrawingViewer>
  )
}
