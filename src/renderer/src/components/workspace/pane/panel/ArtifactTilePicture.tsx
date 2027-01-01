import { memo, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

import { rememberedVisualHeight, rememberVisualHeight } from '../../../../lib/visual/visualHeights'
import { ArtifactBody } from '../../../panels/agentChat/artifacts/ArtifactBody'
import { ArtifactGlyph } from '../../../panels/agentChat/artifacts/ArtifactGlyph'
import { artifactPictureSrc } from '../../../panels/agentChat/artifacts/artifactKey'
import { useArtifactContent } from '../../../panels/agentChat/artifacts/chatArtifacts'
import { DiagramSvg, useDrawnDiagram } from '../../../panels/agentChat/conversationDiagram'
import { useDrawnVisual } from '../../../panels/agentChat/conversationVisual'
import { VISUAL_VIEWER_MAX_HEIGHT } from '../../../panels/agentChat/visualViewer'
import type { ProjectArtifact } from '../../../panels/agentChat/projectThreads'

// The newest version of an artifact as a tile: as wide as its column, and as
// tall as the artifact makes it at that width. A picture and a diagram have a
// shape of their own. A page and a document have none, so they are laid out on
// a sheet of one width, and the sheet is scaled to the tile.

/** How wide a page or a document is laid out before it is scaled to its tile. */
const SHEET_WIDTH = 480
/** The tallest tile, as a share of its width. Past it the foot is cut off. A phone's screenshot is about 2.2. */
const TALLEST = { picture: 2.5, diagram: 2.5, page: 1.25, document: 1.25 }
/** The shape of a tile whose artifact has not been drawn yet, unless it is known from before. */
const WAITING = 0.625

/** The newest version drawn as wide as its tile, or the artifact's mark while it is read or where it cannot be drawn. */
export function ArtifactTilePicture({ made }: { made: ProjectArtifact }) {
  const { artifact, transport, key } = made
  const { format } = artifact
  const { version } = artifact.versions[0]!
  const { read } = useArtifactContent(transport, key, artifact.id, version)
  const content = read?.ok ? read.read : null
  // The tile's height as a share of its width, which is the height of a tile one wide. It is remembered, so that a
  // tile that is made again, or whose artifact has a new version, starts at the size that it had.
  const name = `tile:${key.workspaceId}\n${key.agentId}\n${artifact.id}`
  const [share, setShare] = useState(() => rememberedVisualHeight(name))
  const [drawn, setDrawn] = useState<number | null>(null)
  const onShare = (next: number) => {
    if (!Number.isFinite(next) || next <= 0) return
    rememberVisualHeight(name, next)
    setShare(next)
    setDrawn(version)
  }
  const shows = content !== null && drawn === version
  return (
    <span
      className="relative block w-full"
      style={{ aspectRatio: `1 / ${Math.min(share ?? WAITING, TALLEST[format])}` }}
    >
      {shows ? null : (
        <span className="absolute inset-0 grid place-items-center bg-[color:var(--bg-well)] text-[color:var(--text-muted)]">
          <ArtifactGlyph format={format} className="icon-sm" />
        </span>
      )}
      {content ? (
        <span inert className={`pointer-events-none absolute inset-0 block ${shows ? '' : 'opacity-0'}`}>
          {format === 'picture' ? (
            <img
              src={artifactPictureSrc(content)}
              alt=""
              onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => onShare(naturalHeight / naturalWidth)}
              className="block h-full w-full object-cover object-top"
            />
          ) : format === 'diagram' ? (
            <Diagram source={content.content} onShare={onShare} />
          ) : format === 'page' ? (
            <Page source={content.content} onShare={onShare} />
          ) : (
            <Sheet onShare={onShare} className="bg-[color:var(--bg-well)] p-5">
              <WholeDocument title={artifact.title} format={format} read={content} preview />
            </Sheet>
          )}
        </span>
      ) : null}
    </span>
  )
}

/** Drawn again only when it is another document: the threads say each of their steps to the page around it. */
const WholeDocument = memo(ArtifactBody)

/** A diagram has no size that matters, so it is as wide as the sheet whatever it asks for. */
function Diagram({ source, onShare }: { source: string; onShare: (share: number) => void }) {
  const drawn = useDrawnDiagram(source, true)
  if (drawn.state !== 'drawn') return null
  return (
    <Sheet onShare={onShare} className="[&_svg]:!h-auto [&_svg]:!w-full [&_svg]:!max-w-none">
      <DiagramSvg svg={drawn.svg} />
    </Sheet>
  )
}

/** A page's frame says its height once its content is laid out. Until then it has one that stands in for it. */
function Page({ source, onShare }: { source: string; onShare: (share: number) => void }) {
  const drawn = useDrawnVisual(source, true)
  if (drawn.state !== 'drawn') return null
  return (
    <Sheet>
      {drawn.frame({
        maxHeight: VISUAL_VIEWER_MAX_HEIGHT,
        onHeight: (height) => onShare(height / SHEET_WIDTH),
      })}
    </Sheet>
  )
}

/** What is in it is laid out at one width and scaled to the tile's, and tells its height as a share of that width. */
function Sheet({
  onShare,
  className = '',
  children,
}: {
  onShare?: (share: number) => void
  className?: string
  children: ReactNode
}) {
  const tileRef = useRef<HTMLDivElement | null>(null)
  const sheetRef = useRef<HTMLDivElement | null>(null)
  const [scale, setScale] = useState(0)
  const onShareRef = useRef(onShare)
  onShareRef.current = onShare
  useLayoutEffect(() => {
    const tile = tileRef.current!
    const sheet = sheetRef.current!
    const measure = () => {
      setScale(tile.getBoundingClientRect().width / SHEET_WIDTH)
      onShareRef.current?.(sheet.offsetHeight / SHEET_WIDTH)
    }
    measure()
    if (typeof ResizeObserver !== 'function') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(tile)
    observer.observe(sheet)
    return () => observer.disconnect()
  }, [])
  return (
    <div ref={tileRef} className="w-full">
      <div
        ref={sheetRef}
        className={`flow-root origin-top-left ${className}`}
        style={{ width: SHEET_WIDTH, transform: `scale(${scale})` }}
      >
        {children}
      </div>
    </div>
  )
}
