import type { ReactElement, ReactNode } from 'react'

import type { StudioChatGlanceState } from '../../../../../../packages/studio-protocol/src/followed'
import type { StudioArtifact } from '../../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../../shared/copy'
import type { ChatLink } from '../../../../../shared/deep-link'
import { useRelativeNow } from '../../../hooks/useRelativeNow'
import { environmentClockOffset } from '../../../studio/environmentStudio'
import { formatRelativeMsAgo } from '../../../utils/relativeTime'
import { Tooltip } from '../../ui'
import type { TooltipChildProps } from '../../ui/Tooltip'
import { useLinkedChat } from '../../workspace/otherMachines/listedChatAgents'
import { sourceOfLink, useLiveChatGlance } from './chatGlances'

// What a link in a message shows while the pointer or the keyboard is on it:
// the title of what it opens, and one short line of how that is now. Nothing
// else goes in it (owner ruling 2026-12-29). It is the kit's tooltip, so it is
// never in the way of the click, and its content is drawn, and asks, only
// while it is open.

const words = copy.panels.agentChat.linkPreview

const STATE: Record<StudioChatGlanceState, { says: string; ink?: string }> = {
  working: { says: words.working, ink: 'text-[color:var(--tone-good)]' },
  needs_input: { says: words.needsYou, ink: 'text-[color:var(--tone-warn)]' },
  idle: { says: words.idle },
  done: { says: words.done },
  failed: { says: words.failed, ink: 'text-[color:var(--tone-error)]' },
  stopped: { says: words.stopped },
}

/** Below the words and level with their start, as the preview of what they name. */
export function LinkPreview({ preview, children }: { preview: ReactNode; children: ReactElement<TooltipChildProps> }) {
  return (
    <Tooltip content={preview} placement="bottom" align="start" multiline wrapperClassName="inline">
      {children}
    </Tooltip>
  )
}

function PreviewLines({ title, children }: { title: string | null; children?: ReactNode }) {
  return (
    <span className="flex max-w-80 flex-col gap-0.5 px-0.5 py-0.5">
      {title ? <span className="truncate font-medium">{title}</span> : null}
      {/* Kept a line high while it is read, so that the preview does not grow under the pointer. */}
      <span className="min-h-[1lh] text-[color:var(--text-muted)]">{children}</span>
    </span>
  )
}

/** The parts of the line that there are, with the separator that the app's state lines use. */
const line = (parts: readonly (string | false | null | undefined)[]) => parts.filter(Boolean).join(' · ')

export function ChatLinkPreview({ link }: { link: ChatLink }) {
  const { glance, missing } = useLiveChatGlance(link)
  const listed = useLinkedChat(link)
  const now = useRelativeNow(15_000) + environmentClockOffset(sourceOfLink(link)?.route ?? '')
  // The list names the chat. A link's own agent has its name from its machine.
  const title = glance?.title ?? (link.under ? null : (listed?.title ?? null))
  if (missing === 'gone') return <PreviewLines title={title}>{words.chatGone}</PreviewLines>
  if (!glance) return <PreviewLines title={title}>{missing ? words.chatAway : null}</PreviewLines>
  const state = STATE[glance.state]
  const rest = line([
    glance.tasks && words.tasks(glance.tasks.completed, glance.tasks.total),
    glance.activityAt !== undefined && words.active(formatRelativeMsAgo(glance.activityAt, now)),
  ])
  return (
    <PreviewLines title={title}>
      <span className={state.ink}>{state.says}</span>
      {rest ? ` · ${rest}` : null}
    </PreviewLines>
  )
}

export function ArtifactLinkPreview({
  artifact,
  loaded,
  chat,
}: {
  artifact: StudioArtifact | undefined
  /** Whether its chat has said what it keeps: until then nothing is said of one that is not found. */
  loaded: boolean
  chat: { environmentId: string; chatId: string }
}) {
  const owner = useLinkedChat(chat)
  const now = useRelativeNow(15_000) + environmentClockOffset(sourceOfLink(chat)?.route ?? '')
  const newest = artifact?.versions[0]
  if (!artifact || !newest)
    return <PreviewLines title={owner?.title ?? null}>{loaded ? words.artifactGone : null}</PreviewLines>
  return (
    <PreviewLines title={artifact.title}>
      {line([
        copy.panels.agentChat.artifacts.version(newest.version),
        words.saved(formatRelativeMsAgo(newest.at, now)),
        owner?.title,
      ])}
    </PreviewLines>
  )
}
