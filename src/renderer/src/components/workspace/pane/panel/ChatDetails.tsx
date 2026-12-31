import CliIcon from '../../../CliIcon'
import { useWorkspaceStore } from '../../../../store/workspaceStore'
import { openArtifact } from '../../../panels/agentChat/artifacts/openArtifact'
import { useChatPanelFacts, type ChatPanelFacts } from '../../../panels/agentChat/chatPanelStore'
import type { ProjectArtifact } from '../../../panels/agentChat/projectThreads'
import type { SubagentFamily } from '../../../panels/agentChat/subagentFamilyMember'
import { subagentViewOwner, useCoveringSubagentViews } from '../../../panels/agentChat/subagentViewStack'
import { TruncatedText } from '../../../ui'
import { ArtifactTiles } from './ArtifactTiles'
import { TokensRow } from './ChatPanelFactRows'
import { ChatPanelParentLink, ChatPanelSubagents } from './ChatPanelSubagents'
import { laneFacts } from './chatPanelLaneFacts'
import { ChatWorkRows } from './ChatWorkRows'
import { PanelMachine } from './PanelMachine'
import { PanelGroup } from './PanelRow'
import { useFamilyArtifacts } from './useFamilyArtifacts'

// The home page of an ordinary chat's Work tab (WorkHome.tsx): what the agent
// is and where it runs, its sub-agents, what they all made, then what it
// changed and where. The tools beside the chat are not here: the strips' tabs
// and their "+" list those.
//
// It is about the tab's chat, or the agent that covers it: one that was gone
// into from a workflow's board (`useCoveringSubagentViews`), which has a row up
// to its parent. It reads a chat through `chatPanelStore`, which
// `ConversationChatBody` fills for a chat here and a chat on a paired machine
// alike, and who it is related to through `subagentFamilyStore`. A lane is no
// chat, and says only what `laneFacts` lets it. A terminal agent and a layout
// of shells publish nothing, and say what their record and folder do.
//
// Rows open tabs through `openPaneTab`, never `togglePaneKind`, whose second
// press on a tab showing closes it: a row is a door, and a door does not shut
// the room it leads to.

function PanelHead({
  name,
  cli,
  words,
  machine,
  project,
}: {
  name: string
  cli: ChatPanelFacts['cli']
  /** The harness and the model. */
  words: string | null
  machine: ChatPanelFacts['machine']
  /** The chat's project, where the sidebar's local groups cannot say it. */
  project: string | null
}) {
  return (
    <header className="flex flex-col items-center px-6 pb-1.5 pt-2 text-center">
      {cli ? (
        <span className="mb-2 grid size-control-lg place-items-center rounded-full border border-[color:var(--border-default)] bg-[color:var(--bg-hover)]">
          <CliIcon cli={cli} className="icon-lg" />
        </span>
      ) : null}
      <TruncatedText
        as="h2"
        text={name}
        className="max-w-full text-heading font-semibold text-[color:var(--text-strong)]"
      />
      {words || machine ? (
        <p className="mt-0.5 flex max-w-full flex-wrap items-center justify-center gap-x-1.5 text-meta text-[color:var(--text-muted)]">
          {words ? <span className="min-w-0 truncate">{words}</span> : null}
          {machine ? (
            <span
              className="inline-flex min-w-0 items-center gap-1 text-micro"
              data-panel-machine={machine.identity.id}
            >
              {words ? <span aria-hidden="true">·</span> : null}
              <PanelMachine machine={machine} />
            </span>
          ) : null}
        </p>
      ) : null}
      {project ? <p className="max-w-full truncate text-micro text-[color:var(--text-subtle)]">{project}</p> : null}
    </header>
  )
}

/** `agentId` is the chat that the side is about; null for a workspace with none. */
export function ChatDetails({
  workspaceId,
  agentId: rootAgentId,
  family,
}: {
  workspaceId: string
  agentId: string | null
  family: SubagentFamily
}) {
  const top = useCoveringSubagentViews(workspaceId, rootAgentId ?? '').at(-1)
  const agentId = top ? subagentViewOwner(top) : rootAgentId
  const chatFacts = useChatPanelFacts(workspaceId, agentId)
  const onLane = top?.kind === 'lane'
  const facts = onLane && chatFacts ? laneFacts(chatFacts, family.lane, top.label) : chatFacts
  const workspace = useWorkspaceStore((state) => state.workspaces.find((w) => w.id === workspaceId) ?? null)
  const artifacts = useFamilyArtifacts(workspaceId, onLane ? null : agentId, family)

  const record = agentId ? workspace?.agents?.[agentId] : undefined
  const name = facts?.name ?? top?.label ?? record?.name ?? workspace?.name ?? ''
  const cli = facts?.cli ?? record?.cli ?? null
  const words = facts ? [...new Set([facts.harnessLabel, facts.modelLabel])].filter(Boolean).join(' · ') : null

  const openMade = (made: ProjectArtifact) =>
    openArtifact({
      owner: { workspaceId, rootAgentId: rootAgentId ?? made.agentId },
      agentId: made.agentId,
      artifactId: made.artifact.id,
      version: null,
      turnId: null,
    })
  return (
    <div data-chat-details="" className="flex flex-col gap-3">
      <PanelHead
        name={name}
        cli={cli}
        words={words}
        machine={facts?.machine ?? null}
        project={facts?.project ?? null}
      />
      {family.parent ? <ChatPanelParentLink parent={family.parent} /> : null}
      {family.children.length > 0 || family.hasMore ? (
        <ChatPanelSubagents workspaceId={workspaceId} family={family} artifacts={artifacts} openArtifact={openMade} />
      ) : null}
      <ArtifactTiles artifacts={artifacts} open={openMade} />
      <ChatWorkRows workspaceId={workspaceId} agentId={agentId} facts={facts} onLane={onLane} />
      {facts?.tokens ? (
        <PanelGroup>
          <TokensRow facts={facts} />
        </PanelGroup>
      ) : null}
    </div>
  )
}
