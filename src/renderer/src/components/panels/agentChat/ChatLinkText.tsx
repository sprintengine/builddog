import type { ReactNode } from 'react'

import type { ChatLink } from '../../../../../shared/deep-link'
import { copy } from '../../../../../shared/copy'
import { ChatGlyph } from '../../AppIcons'
import { LinkButton, Tooltip } from '../../ui'
import { requestChatLinkOpen } from '../../workspace/otherMachines/environmentChatOpenRequest'
import { useLinkedChat } from '../../workspace/otherMachines/listedChatAgents'
import { useLinkedSubagent } from './linkedSubagent'

const words = copy.panels.agentChat.conversationLinks

/**
 * A link to a chat, in a message: the chat mark, then its words, or the chat's
 * title now for a link that has none. The words may be an agent's, or a title
 * since changed, so the pointer resting on it says which chat it is and where.
 * One to a subagent of the chat it stands in opens that subagent.
 */
export function ChatLinkText({ link, children }: { link: ChatLink; children?: ReactNode }) {
  const chat = useLinkedChat(link)
  const subagent = useLinkedSubagent(link)
  return (
    <Tooltip
      // A subagent has a name of its own, and its chat's would only say where the person already is.
      content={chat ? words.chatOn(subagent?.name ?? chat.title, chat.machineName) : ''}
      shouldOpen={() => chat !== null}
      multiline
      wrapperClassName="inline"
    >
      <LinkButton
        ink="accent"
        underline="hover"
        size="inherit"
        className="relative pl-[1.25em]"
        onClick={() => (subagent ? subagent.open() : requestChatLinkOpen(link))}
      >
        {/* Out of the line, over the link's own padding, so that a line never ends between the mark and its words. */}
        <ChatGlyph className="absolute left-0 top-[0.2em] size-[1em]" />
        {children ?? subagent?.name ?? chat?.title ?? words.chat}
      </LinkButton>
    </Tooltip>
  )
}
