import type { JSX } from 'react'

import { copy } from '../../../../../shared/copy'
import { ChatPill, PullRequestGlyph } from '../../ui'
import type { ChatPillHue } from '../../ui/ChatPill'
import { useChatCard } from '../../workspace/pane/panel/chatCardStore'
import { ArtifactGlyph } from './artifacts/ArtifactGlyph'
import { SubagentIcon } from './subagentIcon'
import { cliForConversationProvider } from '../../../../../shared/conversation-harness'
import type { AgentCli } from '../../../../../shared/workspace'
import { useProjectThreads } from './projectThreads'
import { openSubagentList } from './subagentViewStack'

// How much a project has going on, as a few counts at the head of the pills
// above the message box, for as long as the project's card is not there to say
// it: the tab is too narrow for it, a thread stands in its place, or the
// person put it away. Each opens the card.

const words = copy.projects.threads.counts

type Count = { id: string; label: string; hue: ChatPillHue; waits?: boolean; glyph: JSX.Element }

/** The counts to draw; none while the card floats, or in a chat that is no project's. */
export function useProjectCounts(workspaceId: string, agentId: string): Count[] {
  const now = useProjectThreads(workspaceId, agentId)
  const card = useChatCard(workspaceId)
  if (!now || (card.agentId === agentId && card.fits && card.shown)) return []
  const { groups, artifacts } = now
  const cliOf = (threads: (typeof groups)['working']) =>
    cliForConversationProvider(threads[0]?.providerId ?? '') as AgentCli | null
  const counts: (Count | null)[] = [
    groups.waiting.length > 0
      ? {
          id: 'waiting',
          label: words.questions(groups.waiting.length),
          hue: 'agents',
          waits: true,
          glyph: <SubagentIcon cli={cliOf(groups.waiting)} className="icon-sm" />,
        }
      : null,
    groups.working.length > 0
      ? {
          id: 'working',
          label: words.working(groups.working.length),
          hue: 'agents',
          glyph: <SubagentIcon cli={cliOf(groups.working)} className="icon-sm" />,
        }
      : null,
    groups.review.length > 0
      ? {
          id: 'review',
          label: words.review(groups.review.length),
          hue: 'pr',
          glyph: <PullRequestGlyph state="open" className="icon-sm" />,
        }
      : null,
    artifacts.length > 0
      ? {
          id: 'artifacts',
          label: words.artifacts(artifacts.length),
          hue: 'tasks',
          glyph: <ArtifactGlyph format={artifacts[0]!.artifact.format} className="icon-sm" />,
        }
      : null,
  ]
  return counts.filter((count) => count !== null)
}

export function ProjectCounts({ workspaceId, counts }: { workspaceId: string; counts: readonly Count[] }): JSX.Element {
  return (
    <>
      {counts.map((count) => (
        <ChatPill
          key={count.id}
          data-project-count={count.id}
          hue={count.hue}
          attention={count.waits ? 'warn' : null}
          glyph={count.glyph}
          aria-label={words.opensDetails(count.label)}
          onClick={() => openSubagentList(workspaceId)}
        >
          <span>{count.label}</span>
        </ChatPill>
      ))}
    </>
  )
}
