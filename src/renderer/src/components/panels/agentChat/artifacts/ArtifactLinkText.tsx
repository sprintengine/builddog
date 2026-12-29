import { useContext, type ReactNode } from 'react'

import type { ArtifactLink } from '../../../../../../../packages/studio-protocol/src/chat-link'
import { copy } from '../../../../../../shared/copy'
import { LinkButton } from '../../../ui'
import { useConversationLinkContext } from '../conversationLinks'
import { useConversationTransport } from '../conversationTransport'
import { ArtifactGlyph } from './ArtifactGlyph'
import { useChatArtifacts } from './chatArtifacts'
import { ArtifactOwnerContext, openArtifactLink } from './openArtifact'

/**
 * A link to an artifact, in a message: its mark, then its words, or its title
 * now for a link that has none. It opens the artifact, with the chat that owns
 * it beside it.
 */
export function ArtifactLinkText({ link, children }: { link: ArtifactLink; children?: ReactNode }) {
  const owner = useContext(ArtifactOwnerContext)
  const here = useConversationLinkContext()
  const transport = useConversationTransport()
  // The chat's own artifacts are followed for its cards already; another chat's keeps the words it has.
  const own = here?.agentId === link.agentId
  const artifacts = useChatArtifacts(
    own ? transport : null,
    own ? { workspaceId: here.workspaceId, agentId: link.agentId, workspaceRoot: here.workspaceRoot } : null,
  )
  const artifact = artifacts?.find((each) => each.id === link.artifactId)
  return (
    <LinkButton
      ink="accent"
      underline="hover"
      size="inherit"
      className="relative pl-[1.25em]"
      onClick={() => openArtifactLink(link, owner)}
    >
      {/* Out of the line, over the link's own padding, so that a line never ends between the mark and its words. */}
      <ArtifactGlyph format={artifact?.format ?? null} className="absolute left-0 top-[0.2em] size-[1em]" />
      {children ?? artifact?.title ?? copy.panels.agentChat.artifacts.artifact}
    </LinkButton>
  )
}
