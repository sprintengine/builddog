import React, { useId, useState } from 'react'

import type { ConversationSubagent } from '../../../../../../../packages/conversation-protocol/src/public'
import { copy } from '../../../../../../shared/copy'
import {
  PROJECT_THREAD_GROUPS,
  projectThreadLine,
  type ProjectThreadGroup,
} from '../../../../../../shared/conversation/projectThreads'
import { folderNamesApart } from '../../../../../../shared/paths'
import { cliForConversationProvider } from '../../../../../../shared/conversation-harness'
import type { AgentCli } from '../../../../../../shared/workspace'
import { ArtifactBody } from '../../../panels/agentChat/artifacts/ArtifactBody'
import { ArtifactGlyph } from '../../../panels/agentChat/artifacts/ArtifactGlyph'
import { useArtifactContent } from '../../../panels/agentChat/artifacts/chatArtifacts'
import { openArtifact } from '../../../panels/agentChat/artifacts/openArtifact'
import type { ChatPanelFacts } from '../../../panels/agentChat/chatPanelStore'
import { usePaneChat } from '../../../panels/agentChat/paneChat'
import {
  useProjectThreads,
  type ProjectArtifact,
  type ProjectThreadsNow,
} from '../../../panels/agentChat/projectThreads'
import type { SubagentFamily } from '../../../panels/agentChat/subagentFamily'
import { SubagentIcon } from '../../../panels/agentChat/subagentIcon'
import { openSubagentView } from '../../../panels/agentChat/subagentViewStack'
import { useChatProject } from '../../../projects/projectsModel'
import { ProjectTile } from '../../../projects/ProjectTile'
import { CardButton, GhostButton, LinkButton, PullRequestGlyph, RowButton, TruncatedText } from '../../../ui'
import { Chevron, Disclosure } from '../../../ui/Disclosure'
import { openPullRequestExternally } from '../../PullRequestMark'
import { ChatPanelSubagents } from './ChatPanelSubagents'
import { dismissChatCard } from './chatCardStore'
import { PanelMachine } from './PanelMachine'
import { PanelGroup } from './PanelRow'
import { ProjectRoutines } from './ProjectRoutines'

// A project's own card: what it is, its threads by what the person has to do
// about them, what it does at set times, and what they made. It is read from the project's chat view
// (projectThreads.ts), so it is the same for a project on any machine. The
// rows under it, which every chat's card has, are ChatPanel's.

const words = copy.projects.threads

const HEAD_TILE = 52
/** How many artifacts are drawn before the rest are asked for. */
const ARTIFACTS_SHOWN = 4

type Opens = {
  thread: (thread: Pick<ConversationSubagent, 'agentId' | 'title'>) => void
  artifact: (artifact: ProjectArtifact) => void
}

export function ProjectDetails({
  workspaceId,
  rootAgentId,
  name,
  machine,
  family,
  threadsRef,
}: {
  workspaceId: string
  rootAgentId: string
  name: string
  machine: ChatPanelFacts['machine']
  family: SubagentFamily
  /** Where the card goes when it is asked for at its threads. */
  threadsRef: React.Ref<HTMLDivElement>
}) {
  const now = useProjectThreads(workspaceId, rootAgentId)
  const chat = usePaneChat(workspaceId)
  const project = useChatProject({ environment: chat.environment, chatId: chat.chatId })
  if (!now) return null
  const opens: Opens = {
    thread: ({ agentId, title }) => {
      // As a popover the card would stand over what it opened.
      dismissChatCard(workspaceId)
      openSubagentView(workspaceId, rootAgentId, { kind: 'chat', agentId, label: title }, 0)
    },
    artifact: ({ artifact, agentId }) => {
      dismissChatCard(workspaceId)
      openArtifact(
        {
          owner: { workspaceId, rootAgentId, chat },
          agentId,
          artifactId: artifact.id,
          version: null,
          turnId: null,
        },
        agentId === rootAgentId ? [] : [{ kind: 'chat', agentId }],
      )
    },
  }
  // An agent that the project's own agent runs inside its chat is no thread, and is listed while it works.
  const inside = family.children.filter((member) => member.kind === 'lane' && member.state === 'working')
  return (
    <>
      <header className="flex flex-col items-center px-6 pb-1.5 pt-2 text-center">
        {project ? (
          <span className="mb-2 flex">
            <ProjectTile glyph={project.glyph} hue={project.hue} size={HEAD_TILE} />
          </span>
        ) : null}
        <TruncatedText
          as="h2"
          text={project?.name ?? name}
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
      <div ref={threadsRef} className="flex flex-col gap-3" data-project-threads="">
        {now.threads.length === 0 ? (
          // Not before its server has said them: a project whose machine is away has threads that are not read.
          now.heard ? (
            <p className="px-2 text-center text-meta text-[color:var(--text-muted)]">{words.none}</p>
          ) : null
        ) : (
          PROJECT_THREAD_GROUPS.map((group) => <ThreadGroup key={group} group={group} now={now} opens={opens} />)
        )}
        {inside.length > 0 ? <ChatPanelSubagents family={{ ...family, children: inside, hasMore: false }} /> : null}
      </div>
      {project ? <ProjectRoutines project={project} /> : null}
      <ProjectArtifacts artifacts={now.artifacts} open={opens.artifact} />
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
  const line = projectThreadLine(thread, now.shownOf(thread))
  const made = now.artifacts.filter((each) => each.agentId === thread.agentId)
  const pullRequests = thread.pullRequests ?? []
  return (
    <div data-project-thread={thread.agentId}>
      <RowButton
        density="row"
        aria-label={`${words.openThread(thread.title)}. ${line}`}
        onClick={() => opens.thread(thread)}
        className="flex min-h-control-md w-full min-w-0 items-start gap-2.5"
      >
        <span className="mt-0.5 flex shrink-0">
          <SubagentIcon cli={cliForConversationProvider(thread.providerId) as AgentCli | null} />
        </span>
        <span className="min-w-0 flex-1 text-left">
          <span className="block truncate text-body text-[color:var(--text-strong)]">{thread.title}</span>
          <span
            className={`line-clamp-2 text-meta ${
              group === 'waiting' ? 'text-[color:var(--tone-warn)]' : 'text-[color:var(--text-muted)]'
            }`}
          >
            {line}
          </span>
        </span>
      </RowButton>
      {pullRequests.length > 0 || made.length > 0 ? (
        // design-tokens-allow: alignment — under the thread's words, past its logo
        <div className="flex flex-col items-start gap-1 pb-1 pl-9 pr-2 text-meta">
          {pullRequests.map((each) => (
            <LinkButton
              key={each.url}
              ink="quiet"
              layout="row"
              className="min-w-0 max-w-full gap-1.5"
              onClick={() => openPullRequestExternally(each.url)}
            >
              <PullRequestGlyph state={each.state} className="icon-xs shrink-0" />
              <TruncatedText as="span" text={each.title || `#${each.number}`} className="min-w-0" />
            </LinkButton>
          ))}
          {made.map((each) => (
            <LinkButton
              key={each.artifact.id}
              ink="quiet"
              layout="row"
              className="min-w-0 max-w-full gap-1.5"
              onClick={() => opens.artifact(each)}
            >
              <ArtifactGlyph format={each.artifact.format} className="icon-xs shrink-0" />
              <TruncatedText as="span" text={each.artifact.title} className="min-w-0" />
            </LinkButton>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function ProjectArtifacts({
  artifacts,
  open,
}: {
  artifacts: readonly ProjectArtifact[]
  open: (artifact: ProjectArtifact) => void
}) {
  const [all, setAll] = useState(false)
  if (artifacts.length === 0) return null
  const shown = all ? artifacts : artifacts.slice(0, ARTIFACTS_SHOWN)
  const artifactWords = copy.panels.agentChat.artifacts
  return (
    <section aria-label={artifactWords.artifacts} data-project-artifacts="">
      <h3 className={`${HEADING} mb-1.5`}>{artifactWords.artifacts}</h3>
      <div className="grid grid-cols-2 gap-2">
        {shown.map((each) => (
          <ArtifactTile key={`${each.agentId}\n${each.artifact.id}`} made={each} open={() => open(each)} />
        ))}
      </div>
      {shown.length < artifacts.length ? (
        <GhostButton size="inline" tone="subtle" align="start" onClick={() => setAll(true)} className="mt-1.5">
          {artifactWords.showAll(artifacts.length)}
        </GhostButton>
      ) : null}
    </section>
  )
}

/** The width an artifact is laid out at before it is drawn small, and how small. */
const PREVIEW_WIDTH = 560
const PREVIEW_SCALE = 0.225

function ArtifactTile({ made, open }: { made: ProjectArtifact; open: () => void }) {
  const { artifact, transport, key, thread } = made
  const version = artifact.versions[0]!.version
  const { read } = useArtifactContent(transport, key, artifact.id, version)
  const artifactWords = copy.panels.agentChat.artifacts
  return (
    <CardButton
      variant="bordered"
      onClick={open}
      aria-label={artifactWords.open(artifact.title, version)}
      className="flex min-w-0 flex-col overflow-hidden !p-0 text-left"
      data-project-artifact={artifact.id}
    >
      <span className="relative block h-[72px] w-full overflow-hidden bg-[color:var(--bg-surface-raised)]">
        {read?.ok ? (
          // Drawn at a page's own width and made small, so that it is the artifact and not a cut of its corner.
          <span
            inert
            className="pointer-events-none absolute left-0 top-0 block origin-top-left p-4"
            style={{ width: PREVIEW_WIDTH, transform: `scale(${PREVIEW_SCALE})` }}
          >
            <ArtifactBody title={artifact.title} format={artifact.format} read={read.read} preview />
          </span>
        ) : (
          <span className="grid h-full place-items-center text-[color:var(--text-muted)]">
            <ArtifactGlyph format={artifact.format} className="icon-sm" />
          </span>
        )}
      </span>
      <span className="flex w-full min-w-0 flex-col px-2.5 py-1.5">
        <TruncatedText as="span" text={artifact.title} className="min-w-0 text-meta text-[color:var(--text-strong)]" />
        <span className="truncate text-micro text-[color:var(--text-muted)]">
          {thread ? words.madeBy(thread) : artifactWords.version(version)}
        </span>
      </span>
    </CardButton>
  )
}
