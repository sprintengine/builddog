import { useLayoutEffect, useRef, useState } from 'react'

import { copy } from '../../../../../../shared/copy'
import type { ProjectArtifact } from '../../../panels/agentChat/projectThreads'
import { CardButton, GhostButton, Tooltip } from '../../../ui'
import { ArtifactTilePicture } from './ArtifactTilePicture'

// What a chat and its sub-agents made and named, on its Work tab's home page.

const words = copy.panels.agentChat.artifacts

/** How many artifacts are drawn before the rest are asked for. */
const ARTIFACTS_SHOWN = 4

/**
 * The newest few, each drawn as wide as its column, and the rest when they are
 * asked for. Each goes into the column that has room first, so none is left
 * short beside a tall one. Yet they are one list, the newest first: that is the
 * order of the Tab key, and a new artifact moves the others over without making
 * them, and the frames in them, again. So it is a grid of rows a pixel high,
 * and each tile says how many it takes.
 */
export function ArtifactTiles({
  artifacts,
  open,
}: {
  artifacts: readonly ProjectArtifact[]
  open: (artifact: ProjectArtifact) => void
}) {
  const [all, setAll] = useState(false)
  if (artifacts.length === 0) return null
  const shown = all ? artifacts : artifacts.slice(0, ARTIFACTS_SHOWN)
  return (
    <section aria-label={words.artifacts} data-work-artifacts="">
      <div className="-mb-2 grid auto-rows-[1px] grid-cols-2 gap-x-2 [grid-auto-flow:dense]">
        {shown.map((each) => (
          <ArtifactTile key={`${each.agentId}\n${each.artifact.id}`} made={each} open={() => open(each)} />
        ))}
      </div>
      {shown.length < artifacts.length ? (
        <GhostButton size="inline" tone="subtle" align="start" onClick={() => setAll(true)} className="mt-4">
          {words.showAll(artifacts.length)}
        </GhostButton>
      ) : null}
    </section>
  )
}

function ArtifactTile({ made, open }: { made: ProjectArtifact; open: () => void }) {
  const { artifact } = made
  const ref = useRef<HTMLDivElement | null>(null)
  // Written onto the element, as its size changes: after layout and before paint, so no tile is seen over another.
  useLayoutEffect(() => {
    const tile = ref.current!
    const place = () => (tile.style.gridRowEnd = `span ${Math.max(1, Math.ceil(tile.getBoundingClientRect().height))}`)
    place()
    if (typeof ResizeObserver !== 'function') return undefined
    const observer = new ResizeObserver(place)
    observer.observe(tile)
    return () => observer.disconnect()
  }, [])
  return (
    // The space under a tile is its own, and counts in the rows that it takes.
    <div ref={ref} className="min-w-0 self-start pb-2">
      {/* The artifact alone: its name is said on hover, and to a screen reader. Its corners are the smallest, since a page without a ground of its own has its words in them. */}
      <Tooltip content={artifact.title} wrapperClassName="flex min-w-0">
        <CardButton
          onClick={open}
          aria-label={words.open(artifact.title, artifact.versions[0]!.version)}
          className="group relative w-full min-w-0 overflow-hidden !rounded-[var(--radius-xs)]"
          data-work-artifact={artifact.id}
        >
          <ArtifactTilePicture made={made} />
          {/* The ground that a tile changes on hover is behind the picture, so a wash over it stands in. */}
          <span
            aria-hidden="true"
            className="absolute inset-0 transition-colors group-hover:bg-[color:var(--bg-well)]"
          />
        </CardButton>
      </Tooltip>
    </div>
  )
}
