import { useId, useState } from 'react'

import type { ConversationSubagent } from '../../../../../../../packages/conversation-protocol/src/public'
import { copy } from '../../../../../../shared/copy'
import {
  PROJECT_THREAD_GROUPS,
  projectThreadLine,
  projectThreadRowLine,
  type ProjectThreadGroup,
} from '../../../../../../shared/conversation/projectThreads'
import { folderNamesApart } from '../../../../../../shared/paths'
import { cliForConversationProvider } from '../../../../../../shared/conversation-harness'
import type { AgentCli } from '../../../../../../shared/workspace'
import { openArtifact } from '../../../panels/agentChat/artifacts/openArtifact'
import type { ChatPanelFacts } from '../../../panels/agentChat/chatPanelStore'
import { usePaneChat } from '../../../panels/agentChat/paneChat'
import {
  useProjectThreads,
  type ProjectArtifact,
  type ProjectThreadsNow,
} from '../../../panels/agentChat/projectThreads'
import type { SubagentFamily } from '../../../panels/agentChat/subagentFamilyMember'
import { SubagentIcon } from '../../../panels/agentChat/subagentIcon'
import { openSubagentView } from '../../../panels/agentChat/subagentViewStack'
import { useChatProject } from '../../../projects/projectsModel'
import { ProjectMark } from '../../../projects/ProjectTile'
import { GhostButton, TruncatedText } from '../../../ui'
import { Chevron, Disclosure } from '../../../ui/Disclosure'
import { ArtifactTiles } from './ArtifactTiles'
import { ChatPanelSubagents } from './ChatPanelSubagents'
import { PanelMachine } from './PanelMachine'
import { PanelGroup } from './PanelRow'
import { ProjectRoutines } from './ProjectRoutines'
import { WorkAgentRow } from './WorkAgentRow'

// What a project is, its threads by what the person has to do about them, what
// they made, and what it does at set times: the most of its Work tab's home
// page (WorkHome.tsx). It is read from the project's chat view
// (projectThreads.ts), so it is the same for a project on any machine.

const words = copy.projects.threads

const HEAD_TILE = 52
/** An agent inside the project's own chat saves under that chat. */
const NONE: readonly ProjectArtifact[] = []

type Opens = {
  thread: (thread: Pick<ConversationSubagent, 'agentId' | 'title'>) => void
  artifact: (artifact: ProjectArtifact) => void
}

export function ProjectDetails({
  workspaceId,
  rootAgentId,
  machine,
  family,
}: {
  workspaceId: string
  rootAgentId: string
  machine: ChatPanelFacts['machine']
  family: SubagentFamily
}) {
  const now = useProjectThreads(workspaceId, rootAgentId)
  const chat = usePaneChat(workspaceId)
  const project = useChatProject({ environment: chat.environment, chatId: chat.chatId })
  const opens: Opens = {
    thread: ({ agentId, title }) => {
      openSubagentView(workspaceId, rootAgentId, { kind: 'chat', agentId, label: title }, 0)
    },
    artifact: ({ artifact, agentId }) => {
      openArtifact({
        owner: { workspaceId, rootAgentId },
        agentId,
        under: [],
        artifactId: artifact.id,
        version: null,
        turnId: null,
      })
    },
  }
  // An agent that the project's own agent runs inside its chat is no thread, and is listed while it works.
  const inside = family.children.filter((member) => member.kind === 'lane' && member.state === 'working')
  return (
    <>
      <header className="flex flex-col items-center px-6 pb-1.5 pt-2 text-center">
        {project ? (
          <span className="mb-2 flex">
            <ProjectMark project={project} size={HEAD_TILE} />
          </span>
        ) : null}
        <TruncatedText
          as="h2"
          text={project?.name ?? ''}
          className="max-w-full text-heading font-semibold text-[color:var(--text-strong)]"
        />
        {project?.repositories.length ? (
          <p
            className="mt-0.5 line-clamp-2 max-w-full text-meta text-[color:var(--text-muted)]"
            title={project.repositories.join('\n')}
          >
            {folderNamesApart(project.repositories).join(', ')}
          </p>
        ) : null}
        {machine ? (
          <p className="inline-flex min-w-0 max-w-full items-center gap-1 text-micro text-[color:var(--text-muted)]">
            <PanelMachine machine={machine} />
          </p>
        ) : null}
      </header>
      <div className="flex flex-col gap-3" data-project-threads="">
        {!now ? null : now.threads.length === 0 ? (
          // Not before its server has said them: a project whose machine is away has threads that are not read.
          now.heard ? (
            <p className="px-2 text-center text-meta text-[color:var(--text-muted)]">{words.none}</p>
          ) : null
        ) : (
          PROJECT_THREAD_GROUPS.map((group) => <ThreadGroup key={group} group={group} now={now} opens={opens} />)
        )}
        {inside.length > 0 ? (
          <ChatPanelSubagents
            workspaceId={workspaceId}
            family={{ ...family, children: inside, hasMore: false }}
            artifacts={NONE}
            openArtifact={opens.artifact}
          />
        ) : null}
      </div>
      {now ? <ArtifactTiles artifacts={now.artifacts} open={opens.artifact} /> : null}
      {project ? <ProjectRoutines project={project} /> : null}
    </>
  )
}

const HEADING = 'text-meta text-[color:var(--text-muted)]'

function ThreadGroup({ group, now, opens }: { group: ProjectThreadGroup; now: ProjectThreadsNow; opens: Opens }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const threads = now.groups[group]
  if (threads.length === 0) return null
  const rows = (
    <PanelGroup>
      {threads.map((thread) => (
        <ThreadRow key={thread.agentId} thread={thread} group={group} now={now} opens={opens} />
      ))}
    </PanelGroup>
  )
  if (group !== 'done')
    return (
      <section aria-label={words.groups[group]} data-project-group={group}>
        <h3 className={`${HEADING} mb-0.5`}>{words.groups[group]}</h3>
        {rows}
      </section>
    )
  // What is over is counted, and listed when it is asked for.
  return (
    <section aria-label={words.groups.done} data-project-group={group}>
      <GhostButton
        size="inline"
        tone="subtle"
        align="start"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className={HEADING}
      >
        {words.doneCount(threads.length)}
        <Chevron open={open} />
      </GhostButton>
      <Disclosure open={open} id={id}>
        {rows}
      </Disclosure>
    </section>
  )
}

function ThreadRow({
  thread,
  group,
  now,
  opens,
}: {
  thread: ConversationSubagent
  group: ProjectThreadGroup
  now: ProjectThreadsNow
  opens: Opens
}) {
  const says = projectThreadLine(thread, now.shownOf(thread))
  const line = projectThreadRowLine(thread)
  return (
    <div data-project-thread={thread.agentId}>
      <WorkAgentRow
        icon={<SubagentIcon cli={cliForConversationProvider(thread.providerId) as AgentCli | null} />}
        title={thread.title}
        line={line && group === 'waiting' ? <span className="text-[color:var(--tone-warn)]">{line}</span> : line}
        about={says}
        label={`${words.openThread(thread.title)}. ${says}`}
        open={() => opens.thread(thread)}
        artifact={now.artifacts.find((each) => each.agentId === thread.agentId)}
        openArtifact={opens.artifact}
        pullRequests={thread.pullRequests ?? []}
      />
    </div>
  )
}
