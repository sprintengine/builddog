import { useContext, type ReactNode } from 'react'

import type { ArtifactLink } from '../../../../../../../packages/studio-protocol/src/chat-link'
import type { StudioArtifact } from '../../../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../../../shared/copy'
import { WINDOW_STUDIO_ROUTE } from '../../../../studio/environmentStudio'
import { LinkButton } from '../../../ui'
import { sourceOfLink } from '../chatGlances'
import { useConversationLinkContext } from '../conversationLinks'
import {
  localConversationTransport,
  useConversationTransport,
  type ConversationTransport,
} from '../conversationTransport'
import { environmentConversationTransport } from '../environmentChat'
import { ArtifactLinkPreview, LinkPreview } from '../LinkPreview'
import { ArtifactGlyph } from './ArtifactGlyph'
import { useChatArtifacts } from './chatArtifacts'
import { ArtifactOwnerContext, openArtifactLink } from './openArtifact'

/** How this window reaches the chat that keeps an artifact: null while its machine is away, or rests. */
function transportOfLink(link: ArtifactLink): ConversationTransport | null {
  if (link.environmentId === localConversationTransport.environment.id) return localConversationTransport
  const source = sourceOfLink(link)
  if (!source?.live) return null
  return source.route === WINDOW_STUDIO_ROUTE
    ? localConversationTransport
    : environmentConversationTransport({ route: source.route, name: source.machineName })
}

/** The artifact that a link names, followed as its chat saves it, on whichever machine keeps that chat. */
export function useLinkedArtifact(link: ArtifactLink): { artifact: StudioArtifact | undefined; loaded: boolean } {
  const here = useConversationLinkContext()
  const transport = useConversationTransport()
  // The chat that the link is in is followed for its cards already, under the same key.
  const own = here?.agentId === link.agentId
  const artifacts = useChatArtifacts(own ? transport : transportOfLink(link), {
    workspaceId: own ? here.workspaceId : link.chatId,
    agentId: link.agentId,
    workspaceRoot: own ? here.workspaceRoot : '',
  })
  return { artifact: artifacts?.find((each) => each.id === link.artifactId), loaded: artifacts !== null }
}

/**
 * A link to an artifact, in a message: the mark of its kind, then its words, or
 * its title now for a link that has none. It opens the artifact, with the chat
 * that owns it beside it.
 */
export function ArtifactLinkText({ link, children }: { link: ArtifactLink; children?: ReactNode }) {
  const owner = useContext(ArtifactOwnerContext)
  const { artifact, loaded } = useLinkedArtifact(link)
  return (
    <LinkPreview preview={<ArtifactLinkPreview artifact={artifact} loaded={loaded} chat={link} />}>
      <LinkButton
        ink="name"
        underline="always"
        size="inherit"
        className="relative pl-[1.25em]"
        onClick={() => openArtifactLink(link, owner)}
      >
        {/* Out of the line, over the link's own padding, so that a line never ends between the mark and its words. */}
        <ArtifactGlyph format={artifact?.format ?? null} className="absolute left-0 top-[0.2em] size-[1em]" />
        {children ?? artifact?.title ?? copy.panels.agentChat.artifacts.artifact}
      </LinkButton>
    </LinkPreview>
  )
}
