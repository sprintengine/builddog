import { useState } from 'react'

import { copy } from '../../../../../../shared/copy'
import type { ProjectArtifact } from '../../../panels/agentChat/projectThreads'
import { CardButton, GhostButton, Tooltip } from '../../../ui'
import { ArtifactPicture } from './ArtifactPicture'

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

function ArtifactTile({ made, open }: { made: ProjectArtifact; open: () => void }) {
  const { artifact } = made
  return (
    // The picture alone: its name is said on hover, and to a screen reader.
    <Tooltip content={artifact.title} wrapperClassName="flex min-w-0">
      <CardButton
        variant="bordered"
        onClick={open}
        aria-label={words.open(artifact.title, artifact.versions[0]!.version)}
        className="flex w-full min-w-0 flex-col overflow-hidden !p-0 text-left"
        data-work-artifact={artifact.id}
      >
        <span className="relative block h-[72px] w-full overflow-hidden bg-[color:var(--bg-surface-raised)]">
          <ArtifactPicture made={made} width={560} scale={0.225} />
        </span>
      </CardButton>
    </Tooltip>
  )
}
