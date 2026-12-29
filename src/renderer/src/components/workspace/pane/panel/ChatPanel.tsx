import React from 'react'

import { useWorkspaceStore } from '../../../../store/workspaceStore'
import { selectModuleEnabled } from '../../../../modules'
import { GitBranchGlyph } from '../../../AppIcons'
import CliIcon from '../../../CliIcon'
import { shortMachineName } from '../../../remote/machineRowModel'
import { machineNameOf } from '../../../../../../shared/machine-identity'
import { useChatChanges, type ChatChangesActivity } from '../../../panels/agentChat/chatActivityStore'
import { openPairedChanges, usePairedChanges } from '../../../panels/agentChat/pairedChanges'
import { usePaneReach } from '../../../panels/agentChat/paneChat'
import { openDiffTab } from '../popout/panePopOutHost'
import { useChatPanelFacts, type ChatPanelFacts } from '../../../panels/agentChat/chatPanelStore'
import { useShowSubagentFamily, useSubagentFamily } from '../../../panels/agentChat/subagentFamilyStore'
import { subagentViewOwner, useSubagentViews } from '../../../panels/agentChat/subagentViewStack'
import { DiffStatPill, FrontTruncatedText, MachineGlyph, TruncatedText, WorktreeGlyph } from '../../../ui'
import { useScrollEdges } from '../../../ui/useScrollEdges'
import { DiffGlyph } from '../paneKinds'
import { PermissionsRow, PullRequestRow, ServerRow, TokensRow } from './ChatPanelFactRows'
import { ChatPanelArtifacts } from './ChatPanelArtifacts'
import { ChatPanelParentLink, ChatPanelSubagents } from './ChatPanelSubagents'
import { laneFacts } from './chatPanelLaneFacts'
import { subagentsShown, useSubagentsAsked } from './chatCardStore'
import { PanelGroup, PanelRow } from './PanelRow'
import { useWorkspaceCheckoutFacts } from './useWorkspaceCheckoutFacts'
import { copy } from '../../../../../../shared/copy'

// What the agent's card says (ChatCardHost.tsx floats it over the chat, and
// BandPanelToggle.tsx opens it as a popover where the chat is too narrow). A
// head that says what the agent in view is and where it runs, a row up to its
// parent when it is a subagent, its own subagents, then what it changed and
// where, and how it runs. The tools beside the chat are not here: the strips'
// tabs and their "+" list those.
//
// It follows the agent in view (`useSubagentViews`): the tab's chat, or the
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

/** The glyph's ink: an agent is editing now, or the changes are new since they were last opened. */
function changesTone(activity: ChatChangesActivity | null): string {
  if (activity?.live) return 'text-[color:var(--agent-trail-ink)]'
  if (activity?.unseen) return 'text-[color:var(--text-strong)]'
  return ''
}

/** `agentId` is the chat in the tab that the card is about; null for a workspace with none on screen. */
export function ChatPanel({ workspaceId, agentId: tabAgentId }: { workspaceId: string; agentId: string | null }) {
  const listRef = React.useRef<HTMLDivElement>(null)
  useScrollEdges(listRef)
  const top = useSubagentViews(workspaceId, tabAgentId ?? '').at(-1)
  useShowSubagentFamily(workspaceId, tabAgentId)
  const family = useSubagentFamily(workspaceId, tabAgentId)
  const agentId = top ? subagentViewOwner(top) : tabAgentId
  const chatFacts = useChatPanelFacts(workspaceId, agentId)
  const onLane = top?.kind === 'lane'
  const facts = onLane && chatFacts ? laneFacts(chatFacts, family.lane, top.label) : chatFacts
  // What a chat touched is its own, and no part of it is known to be a lane's.
  const activity = useChatChanges(workspaceId, onLane ? null : agentId)
  const workspace = useWorkspaceStore((state) => state.workspaces.find((w) => w.id === workspaceId) ?? null)
  const moduleOverrides = useWorkspaceStore((state) => state.appSettings.modules)
  const openPaneTab = useWorkspaceStore((state) => state.openPaneTab)
  const checkout = useWorkspaceCheckoutFacts(workspace)

  const gitEnabled = selectModuleEnabled(moduleOverrides, 'git')

  // What opens beside the chat is read off its address (`paneReachOf`). An SSH
  // machine's, a WSL distribution's or a paired desktop's chat has its Files
  // and Git asked of that machine; a WSL chat's terminals are this computer's
  // `wsl.exe`, and a paired desktop's open on it, through its own server.
  // Another machine's chat's
  // changes come from that machine, where it reads them for this window
  // (`conversation-changes`), over the chat's route; an older one keeps the
  // row as its count.
  const reach = usePaneReach(workspaceId, agentId)
  const pairedChanges = usePairedChanges(workspaceId, agentId)
  const changesOpen = reach.files || (pairedChanges !== null && gitEnabled)

  const record = agentId ? workspace?.agents?.[agentId] : undefined
  const name = facts?.name ?? top?.label ?? record?.name ?? workspace?.name ?? ''
  const cli = facts?.cli ?? record?.cli ?? null
  const words = facts ? [...new Set([facts.harnessLabel, facts.modelLabel])].filter(Boolean).join(' · ') : null
  const project = facts?.project ?? null

  const openChanges = () => {
    activity?.markSeen()
    if (gitEnabled && agentId && openPairedChanges(workspaceId, agentId)) return
    if (gitEnabled) openDiffTab(workspaceId)
    else openPaneTab(workspaceId, { kind: 'files' })
  }

  const changes = facts ? facts.changes : checkout.changes
  const shownChanges = changes && (changes.added > 0 || changes.removed > 0) ? changes : null
  const branchName = facts ? (facts.branch?.name ?? null) : checkout.branch
  const worktree = facts?.branch?.worktree ?? false
  const showsChanges = shownChanges !== null || changesOpen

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
      {showsChanges || branchName || facts ? (
        <PanelGroup>
          {showsChanges ? (
            <PanelRow
              glyph={<DiffGlyph className={`icon-sm ${changesTone(activity)}`} />}
              label={copy.workspace.pane.panel.chatPanel.changes}
              meta={
                shownChanges ? (
                  <DiffStatPill
                    added={shownChanges.added}
                    removed={shownChanges.removed}
                    ariaLabel={shownChanges.phrase}
                  />
                ) : null
              }
              onClick={changesOpen ? openChanges : null}
              ariaLabel={
                shownChanges
                  ? copy.workspace.pane.panel.chatPanel.changes2(shownChanges.phrase)
                  : copy.workspace.pane.panel.chatPanel.changes
              }
            />
          ) : null}
          {branchName ? (
            <PanelRow
              glyph={worktree ? <WorktreeGlyph className="icon-sm" /> : <GitBranchGlyph className="icon-sm" />}
              label={copy.workspace.pane.panel.chatPanel.branch}
              meta={<FrontTruncatedText text={branchName} className="min-w-0 font-mono" />}
              onClick={
                !reach.files || !gitEnabled
                  ? (facts?.branch?.onOpen ?? null)
                  : () => openPaneTab(workspaceId, { kind: 'git' })
              }
              ariaLabel={
                worktree
                  ? copy.workspace.pane.panel.chatPanel.branchInAWorktree(branchName)
                  : copy.workspace.pane.panel.chatPanel.branch2(branchName)
              }
              dataBranch={branchName}
            />
          ) : null}
          {facts ? <PullRequestRow facts={facts} /> : null}
          {facts?.localServers ? <ServerRow localServers={facts.localServers} /> : null}
        </PanelGroup>
      ) : null}
      {facts && (facts.permissions || facts.permissionLabel || facts.tokens) ? (
        <PanelGroup>
          <PermissionsRow facts={facts} />
          <TokensRow facts={facts} />
        </PanelGroup>
      ) : null}
    </div>
  )
}
