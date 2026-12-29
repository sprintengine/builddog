import { useContext, type ReactNode } from 'react'

import type { ChatLink } from '../../../../../shared/deep-link'
import { copy } from '../../../../../shared/copy'
import { ChatGlyph } from '../../AppIcons'
import CliIcon from '../../CliIcon'
import { LinkButton } from '../../ui'
import { requestChatLinkOpen } from '../../workspace/otherMachines/environmentChatOpenRequest'
import { useLinkedChat } from '../../workspace/otherMachines/listedChatAgents'
import { ArtifactOwnerContext, chatOfLink, sameChat, type ArtifactOwner } from './artifacts/openArtifact'
import { useLinkedHarness } from './chatGlances'
import { ChatLinkPreview, LinkPreview } from './LinkPreview'
import { openLinkedSubagent } from './subagentViewStack'

const words = copy.panels.agentChat.conversationLinks

/**
 * Opens what a link in a message names. A sub-agent of the chat that the link
 * is in opens beside its chat's messages; any other chat opens as its row in
 * the sidebar does, with the sub-agent that the link names in it.
 */
export function openChatLinkFrom(link: ChatLink, from: ArtifactOwner | null): void {
  if (link.agentId && link.under && from && from.rootAgentId === link.under[0]) {
    const chat = link.environmentId !== null ? chatOfLink({ ...link, environmentId: link.environmentId }) : null
    if (chat && sameChat(from.chat, chat)) return openLinkedSubagent(from.workspaceId, link.under, link.agentId)
  }
  requestChatLinkOpen(link)
}

/** What a link to a chat wears: the logo of the harness that the agent runs on, or a chat's mark until it is known. */
export function ChatLinkMark({ link, className }: { link: ChatLink; className: string }) {
  const cli = useLinkedHarness(link)
  return cli ? <CliIcon cli={cli} className={className} /> : <ChatGlyph className={className} />
}

/**
 * A link to a chat or a sub-agent, in a message: its harness's logo, then its
 * words, or the chat's title now for a link that has none. The words may be an
 * agent's, or a title since changed, so its preview says which chat it is.
 */
export function ChatLinkText({ link, children }: { link: ChatLink; children?: ReactNode }) {
  const from = useContext(ArtifactOwnerContext)
  const chat = useLinkedChat(link)
  return (
    <LinkPreview preview={<ChatLinkPreview link={link} />}>
      <LinkButton
        ink="name"
        underline="always"
        size="inherit"
        className="relative pl-[1.25em]"
        onClick={() => openChatLinkFrom(link, from)}
      >
        {/* Out of the line, over the link's own padding, so that a line never ends between the mark and its words. */}
        <ChatLinkMark link={link} className="absolute left-0 top-[0.2em] size-[1em]" />
        {children ?? chat?.title ?? words.chat}
      </LinkButton>
    </LinkPreview>
  )
}
