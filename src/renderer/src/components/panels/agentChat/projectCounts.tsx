import { useMemo, type JSX } from 'react'

import { projectCountsOf, type ProjectCount } from '../../../../../shared/conversation/projectThreads'
import { copy } from '../../../../../shared/copy'
import { ScheduleGlyph } from '../../AppIcons'
import { useProjectAround } from '../../projects/projectsModel'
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

const HUE: Record<ProjectCount['id'], ChatPillHue> = {
  waiting: 'agents',
  working: 'agents',
  review: 'pr',
  artifacts: 'tasks',
  routines: 'scheduled',
}

/** The counts to draw; none while the card floats, or in a chat that is no project's. */
export function useProjectCounts(workspaceId: string, agentId: string): readonly ProjectCount[] {
  const now = useProjectThreads(workspaceId, agentId)
  const card = useChatCard(workspaceId)
  const floats = card.agentId === agentId && card.fits && card.shown
  const routines = useProjectAround()?.routines?.length ?? 0
  return useMemo(() => (now && !floats ? projectCountsOf(now, routines) : NONE), [now, floats, routines])
}

const NONE: readonly ProjectCount[] = []

function CountGlyph({ count }: { count: ProjectCount }): JSX.Element {
  if (count.id === 'review') return <PullRequestGlyph state="open" className="icon-sm" />
  if (count.id === 'routines') return <ScheduleGlyph className="icon-sm" />
  if (count.id === 'artifacts') return <ArtifactGlyph format="document" className="icon-sm" />
  return (
    <SubagentIcon cli={cliForConversationProvider(count.providerId ?? '') as AgentCli | null} className="icon-sm" />
  )
}

export function ProjectCounts({
  workspaceId,
  counts,
}: {
  workspaceId: string
  counts: readonly ProjectCount[]
}): JSX.Element {
  return (
    <>
      {counts.map((count) => (
        <ChatPill
          key={count.id}
          data-project-count={count.id}
          hue={HUE[count.id]}
          attention={count.id === 'waiting' ? 'warn' : null}
          glyph={<CountGlyph count={count} />}
          aria-label={words.opensDetails(count.label)}
          onClick={() => openSubagentList(workspaceId)}
        >
          <span>{count.label}</span>
        </ChatPill>
      ))}
    </>
  )
}
