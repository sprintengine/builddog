import type { JSX } from 'react'

import { ConversationMarkdown, useConversationLinkContext } from './conversationLinks'
import { UserMessageFold } from './userMessageFold'

// The bubble reads at the reply's own text size, so the two sides of the
// conversation are one reading scale; what it keeps of its own is the strong
// ink, blocks closer together, headings no larger than the text around them,
// and no margin under the last block.
const USER_MESSAGE_PROSE =
  '[&_p]:mb-2 [&_p]:text-heading [&_p]:leading-[1.6] [&_p]:text-[color:var(--text-strong)] ' +
  '[&_ul]:mb-2 [&_ul]:space-y-0.5 [&_ul]:text-heading [&_ul]:leading-[1.6] [&_ul]:text-[color:var(--text-strong)] ' +
  '[&_ol]:mb-2 [&_ol]:space-y-0.5 [&_ol]:text-heading [&_ol]:leading-[1.6] [&_ol]:text-[color:var(--text-strong)] ' +
  '[&_h1]:mb-1 [&_h1]:mt-3 [&_h1]:text-heading [&_h2]:mb-1 [&_h2]:mt-3 [&_h2]:text-heading ' +
  '[&_h3]:mb-1 [&_h3]:mt-3 [&_h3]:text-heading [&_h4]:mb-1 [&_h4]:mt-3 [&_h4]:text-heading ' +
  '[&_h5]:mb-1 [&_h5]:mt-3 [&_h5]:text-heading [&_h6]:mb-1 [&_h6]:mt-3 [&_h6]:text-heading ' +
  '[&_.markdown-rendered>:first-child]:mt-0 [&_.markdown-rendered>:last-child]:mb-0'

// The message as markdown, so a pasted fence is highlighted code and a list
// is a list, with every newline kept as typed. A long one folds to its first
// lines under a fade (userMessageFold); the disclosure is remembered per
// message.
export function UserMessageBody({
  id,
  findSegment,
  text,
  byAgent = false,
}: {
  /** What the fold is remembered by. */
  id: string
  /** Its key in Find in chat's index (chatFind.ts). */
  findSegment: string
  text: string
  /** Written by an agent, as a thread's task is, so it reads as an agent's Markdown does. */
  byAgent?: boolean
}): JSX.Element {
  const context = useConversationLinkContext()
  return (
    <UserMessageFold
      conversationKey={context?.viewKey ?? ''}
      id={id}
      measureKey={text}
      findSegment={findSegment}
      className={`min-w-0 text-heading text-[color:var(--text-strong)] ${USER_MESSAGE_PROSE}`}
    >
      <ConversationMarkdown text={text} userText={!byAgent} />
    </UserMessageFold>
  )
}
