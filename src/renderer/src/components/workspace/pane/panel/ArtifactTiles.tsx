import { memo, useState } from 'react'

import { copy } from '../../../../../../shared/copy'
import { ArtifactBody } from '../../../panels/agentChat/artifacts/ArtifactBody'
import { ArtifactGlyph } from '../../../panels/agentChat/artifacts/ArtifactGlyph'
import { useArtifactContent } from '../../../panels/agentChat/artifacts/chatArtifacts'
import type { ProjectArtifact } from '../../../panels/agentChat/projectThreads'
import { CardButton, GhostButton, Tooltip } from '../../../ui'

// What a chat and its sub-agents made and named, on its Work tab's home page.

const words = copy.panels.agentChat.artifacts

/** How many artifacts are drawn before the rest are asked for. */
const ARTIFACTS_SHOWN = 4

/** The newest few, the artifact itself drawn small, and the rest when they are asked for. */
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
      <div className="grid grid-cols-2 gap-2">
        {shown.map((each) => (
          <ArtifactTile key={`${each.agentId}\n${each.artifact.id}`} made={each} open={() => open(each)} />
        ))}
      </div>
      {shown.length < artifacts.length ? (
        <GhostButton size="inline" tone="subtle" align="start" onClick={() => setAll(true)} className="mt-1.5">
          {words.showAll(artifacts.length)}
        </GhostButton>
      ) : null}
    </section>
  )
}

/** The width an artifact is laid out at before it is drawn small, and how small. */
const PREVIEW_WIDTH = 560
const PREVIEW_SCALE = 0.225

/**
 * A whole document, page or diagram, so it is drawn again only when it is
 * another one: the threads say each of their steps to the page around it.
 */
const Preview = memo(ArtifactBody)

function ArtifactTile({ made, open }: { made: ProjectArtifact; open: () => void }) {
  const { artifact, transport, key } = made
  const version = artifact.versions[0]!.version
  const { read } = useArtifactContent(transport, key, artifact.id, version)
  return (
    // The picture alone: its name is said on hover, and to a screen reader.
    <Tooltip content={artifact.title} wrapperClassName="flex min-w-0">
      <CardButton
        variant="bordered"
        onClick={open}
        aria-label={words.open(artifact.title, version)}
        className="flex w-full min-w-0 flex-col overflow-hidden !p-0 text-left"
        data-work-artifact={artifact.id}
      >
        <span className="relative block h-[72px] w-full overflow-hidden bg-[color:var(--bg-surface-raised)]">
          {read?.ok ? (
            // Drawn at a page's own width and made small, so that it is the artifact and not a cut of its corner.
            <span
              inert
              className="pointer-events-none absolute left-1/2 top-0 block origin-top p-4"
              style={{ width: PREVIEW_WIDTH, marginLeft: -PREVIEW_WIDTH / 2, transform: `scale(${PREVIEW_SCALE})` }}
            >
              <Preview title={artifact.title} format={artifact.format} read={read.read} preview />
            </span>
          ) : (
            <span className="grid h-full place-items-center text-[color:var(--text-muted)]">
              <ArtifactGlyph format={artifact.format} className="icon-sm" />
            </span>
          )}
        </span>
      </CardButton>
    </Tooltip>
  )
}
