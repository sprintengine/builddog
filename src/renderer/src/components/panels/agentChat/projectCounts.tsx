import { useContext, useMemo, type JSX } from 'react'

import { projectCountsOf, type ProjectCount } from '../../../../../shared/conversation/projectThreads'
import { copy } from '../../../../../shared/copy'
import { ScheduleGlyph } from '../../AppIcons'
import { useProjectAround } from '../../projects/projectsModel'
import { ChatPill, PullRequestGlyph } from '../../ui'
import type { ChatPillHue } from '../../ui/ChatPill'
import { ArtifactGlyph } from './artifacts/ArtifactGlyph'
import { InArtifactContext } from './artifacts/openArtifact'
import { SubagentIcon } from './subagentIcon'
import { cliForConversationProvider } from '../../../../../shared/conversation-harness'
import type { AgentCli } from '../../../../../shared/workspace'
import { useProjectThreads } from './projectThreads'
import { openSubagentList } from './subagentViewStack'
import { useWorkHomeShown } from './workTabViews'

// How much a project has going on, as a few counts at the head of the pills
// above the message box, for as long as the home page of its Work tab is not
// there to say it: a thread stands in its place, another tab is in front of it,
// or the person hid the right side. Each opens that page.

const words = copy.projects.threads.counts

const HUE: Record<ProjectCount['id'], ChatPillHue> = {
  waiting: 'agents',
  working: 'agents',
  review: 'pr',
  artifacts: 'tasks',
  routines: 'scheduled',
}

/** The counts to draw; none beside the project's home page, or in a chat that is no project's. */
export function useProjectCounts(workspaceId: string, agentId: string): readonly ProjectCount[] {
  const now = useProjectThreads(workspaceId, agentId)
  // An open artifact covers the home page, and this chat is then drawn over it, in the dialog.
  const beside = useWorkHomeShown(workspaceId) && !useContext(InArtifactContext)
  const routines = useProjectAround()?.routines?.length ?? 0
  return useMemo(() => (now && !beside ? projectCountsOf(now, routines) : NONE), [now, beside, routines])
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
