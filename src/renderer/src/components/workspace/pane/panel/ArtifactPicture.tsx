import { memo } from 'react'

import { ArtifactBody } from '../../../panels/agentChat/artifacts/ArtifactBody'
import { ArtifactGlyph } from '../../../panels/agentChat/artifacts/ArtifactGlyph'
import { useArtifactContent } from '../../../panels/agentChat/artifacts/chatArtifacts'
import type { ProjectArtifact } from '../../../panels/agentChat/projectThreads'

/**
 * A whole document, page or diagram, so it is drawn again only when it is
 * another one: the threads say each of their steps to the page around it.
 */
const Preview = memo(ArtifactBody)

/**
 * The newest version of an artifact, drawn small in the box around it. It is
 * laid out `width` wide and then scaled, so that it is the artifact and not a
 * cut of its corner.
 */
export function ArtifactPicture({ made, width, scale }: { made: ProjectArtifact; width: number; scale: number }) {
  const { artifact, transport, key } = made
  const { read } = useArtifactContent(transport, key, artifact.id, artifact.versions[0]!.version)
  if (!read?.ok)
    return (
      <span className="grid h-full place-items-center text-[color:var(--text-muted)]">
        <ArtifactGlyph format={artifact.format} className="icon-sm" />
      </span>
    )
  return (
    <span
      inert
      className="pointer-events-none absolute left-1/2 top-0 block origin-top p-4"
      style={{ width, marginLeft: -width / 2, transform: `scale(${scale})` }}
    >
      <Preview title={artifact.title} format={artifact.format} read={read.read} preview />
    </span>
  )
}
