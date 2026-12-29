import React from 'react'

import { useWorkspaceStore } from '../../../../store/workspaceStore'
import CliIcon from '../../../CliIcon'
import { shortMachineName } from '../../../remote/machineRowModel'
import { machineNameOf } from '../../../../../../shared/machine-identity'
import { useChatPanelFacts, type ChatPanelFacts } from '../../../panels/agentChat/chatPanelStore'
import { useShowSubagentFamily, useSubagentFamily } from '../../../panels/agentChat/subagentFamilyStore'
import { subagentViewOwner, useCoveringSubagentViews } from '../../../panels/agentChat/subagentViewStack'
import { MachineGlyph, TruncatedText } from '../../../ui'
import { useScrollEdges } from '../../../ui/useScrollEdges'
import { PermissionsRow, TokensRow } from './ChatPanelFactRows'
import { ChatPanelArtifacts } from './ChatPanelArtifacts'
import { ChatPanelParentLink, ChatPanelSubagents } from './ChatPanelSubagents'
import { laneFacts } from './chatPanelLaneFacts'
import { subagentsShown, useSubagentsAsked } from './chatCardStore'
import { ChatWorkRows } from './ChatWorkRows'
import { PanelGroup } from './PanelRow'

// What the agent's card says (ChatCardHost.tsx floats it over the chat, and
// BandPanelToggle.tsx opens it as a popover where the chat is too narrow). A
// head that says what the agent in view is and where it runs, a row up to its
// parent when it is a subagent, its own subagents, then what it changed and
// where, and how it runs. The tools beside the chat are not here: the strips'
// tabs and their "+" list those.
//
// It follows the agent in view (`useCoveringSubagentViews`): the tab's chat, or the
// subagent the person went into. It reads a chat through `chatPanelStore`,
// which `ConversationChatBody` fills for a chat here and a chat on a paired
// machine alike and for a sub-agent's chat as for any other, and who it is
// related to through `subagentFamilyStore`. A lane is no chat, and says only
// what `laneFacts` lets it. A row that has nothing to act on over there
// (`paneReachOf`) says so in words rather than going dead.
//
// Rows open tabs through `openPaneTab`, never `togglePaneKind`, whose second
// press on a tab showing closes it: a row is a door, and a door does not shut
// the room it leads to.

/** How wide the card is, floating or as a popover. */
export const CHAT_CARD_WIDTH = 300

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
              <MachineGlyph identity={machine.identity} />
              <span className="min-w-0 truncate">
                {machineNameOf(machine.identity, shortMachineName(machine.name))}
              </span>
            </span>
          ) : null}
        </p>
      ) : null}
      {project ? <p className="max-w-full truncate text-micro text-[color:var(--text-subtle)]">{project}</p> : null}
    </header>
  )
}

/** `agentId` is the chat in the tab that the card is about; null for a workspace with none on screen. */
export function ChatPanel({ workspaceId, agentId: tabAgentId }: { workspaceId: string; agentId: string | null }) {
  const listRef = React.useRef<HTMLDivElement>(null)
  useScrollEdges(listRef)
  const top = useCoveringSubagentViews(workspaceId, tabAgentId ?? '').at(-1)
  useShowSubagentFamily(workspaceId, tabAgentId)
  const family = useSubagentFamily(workspaceId, tabAgentId)
  const agentId = top ? subagentViewOwner(top) : tabAgentId
  const chatFacts = useChatPanelFacts(workspaceId, agentId)
  const onLane = top?.kind === 'lane'
  const facts = onLane && chatFacts ? laneFacts(chatFacts, family.lane, top.label) : chatFacts
  const workspace = useWorkspaceStore((state) => state.workspaces.find((w) => w.id === workspaceId) ?? null)

  const record = agentId ? workspace?.agents?.[agentId] : undefined
  const name = facts?.name ?? top?.label ?? record?.name ?? workspace?.name ?? ''
  const cli = facts?.cli ?? record?.cli ?? null
  const words = facts ? [...new Set([facts.harnessLabel, facts.modelLabel])].filter(Boolean).join(' · ') : null
  const project = facts?.project ?? null

  // Asked for at its subagents, the card scrolls to them.
  const subagentsRef = React.useRef<HTMLDivElement>(null)
  const subagentsAsked = useSubagentsAsked(workspaceId)
  React.useEffect(() => {
    if (!subagentsAsked) return
    const list = listRef.current
    const subagents = subagentsRef.current
    if (list && subagents) list.scrollTop += subagents.getBoundingClientRect().top - list.getBoundingClientRect().top
    subagentsShown(workspaceId)
  }, [subagentsAsked, workspaceId])

  return (
    <div
      ref={listRef}
      // Focusable, out of the tab order: the popover puts the keyboard here as it opens.
      tabIndex={-1}
      // design-tokens-allow: the whole card, focused by code and never by Tab, so it draws no ring
      className="scroll-edge-fade flex min-h-0 flex-col gap-3 overflow-y-auto px-4 py-4 focus:outline-none"
      style={{ width: CHAT_CARD_WIDTH, maxWidth: '100%' }}
      data-chat-panel=""
    >
      <PanelHead name={name} cli={cli} words={words} machine={facts?.machine ?? null} project={project} />
      {family.parent ? <ChatPanelParentLink parent={family.parent} /> : null}
      {family.children.length > 0 || family.hasMore ? (
        <div ref={subagentsRef}>
          <ChatPanelSubagents family={family} />
        </div>
      ) : null}
      {tabAgentId && agentId && !onLane ? (
        <ChatPanelArtifacts workspaceId={workspaceId} rootAgentId={tabAgentId} agentId={agentId} />
      ) : null}
      <ChatWorkRows workspaceId={workspaceId} agentId={agentId} facts={facts} onLane={onLane} />
      {facts && (facts.permissions || facts.permissionLabel || facts.tokens) ? (
        <PanelGroup>
          <PermissionsRow facts={facts} />
          <TokensRow facts={facts} />
        </PanelGroup>
      ) : null}
    </div>
  )
}
