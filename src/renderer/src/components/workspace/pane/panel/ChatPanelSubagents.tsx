import { useMemo } from 'react'

import type { ConversationWirePullRequest } from '../../../../../../../packages/conversation-protocol/src/public'
import { GhostButton, TruncatedText } from '../../../ui'
import {
  SubagentFamilyStatus,
  type SubagentFamily,
  type SubagentFamilyMember,
  type SubagentFamilyParent,
} from '../../../panels/agentChat/subagentFamilyMember'
import { SubagentIcon } from '../../../panels/agentChat/subagentIcon'
import { LaneGlyph } from '../../../panels/agentChat/subagentStatus'
import { StopAgentButton } from '../../../panels/agentChat/stopAgentButton'
import type { ProjectArtifact } from '../../../panels/agentChat/projectThreads'
import { usePullRequestsByConversation } from '../../useConversationPullRequests'
import { PanelGroup, PanelRow } from './PanelRow'
import { WorkAgentRow } from './WorkAgentRow'
import { copy } from '../../../../../../shared/copy'

const words = copy.workspace.pane.panel.chatPanelSubagents

// The panel's way around a family: a row up to the parent of the agent in view,
// and its own children, nothing at all when it has none. It reads
// `subagentFamilyStore`, so it knows nothing of how they are found or where they
// run; each row carries where it goes. Rows go into a subagent as a
// full chat in the main pane, and the panel then follows it.

function ChevronGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path
        d="m6 3.5 4.5 4.5L6 12.5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function SubagentRow({
  member,
  artifact,
  openArtifact,
  pullRequests,
}: {
  member: SubagentFamilyMember
  artifact: ProjectArtifact | undefined
  openArtifact: (made: ProjectArtifact) => void
  pullRequests: readonly ConversationWirePullRequest[]
}) {
  const { source, stop } = member
  const readOnly = source.kind === 'chat' && source.subagent.readOnly ? words.readOnlyItCannotChange : null
  const status = <SubagentFamilyStatus member={member} />
  return (
    <WorkAgentRow
      icon={member.cli || source.kind === 'chat' ? <SubagentIcon cli={member.cli} /> : <LaneGlyph tool={source.lane} />}
      title={member.name}
      line={member.state === 'done' ? null : status}
      about={
        <>
          {status}
          {readOnly ? <span className="block">{readOnly}</span> : null}
        </>
      }
      label={[member.name, member.words, readOnly].filter(Boolean).join('. ')}
      open={member.open}
      artifact={artifact}
      openArtifact={openArtifact}
      pullRequests={pullRequests}
      end={stop ? <StopAgentButton laneId={member.key} stop={() => stop()} size="sm" /> : null}
    />
  )
}

/** Those still at it first, each group in the order they started. */
export function subagentsInOrder(children: readonly SubagentFamilyMember[]): SubagentFamilyMember[] {
  const live = (member: SubagentFamilyMember) => member.state === 'working' || member.state === 'waiting'
  return [...children.filter(live), ...children.filter((member) => !live(member))]
}

function LoadEarlier({ family }: { family: SubagentFamily }) {
  return (
    <GhostButton
      size="inline"
      tone="subtle"
      align="start"
      disabled={family.loadingEarlier}
      onClick={family.loadEarlier}
      className="mt-1"
    >
      {family.loadingEarlier
        ? copy.workspace.pane.panel.chatPanelSubagents.loadingEarlierTurns
        : copy.workspace.pane.panel.chatPanelSubagents.loadEarlierTurnsToSee}
    </GhostButton>
  )
}

const NONE: readonly ConversationWirePullRequest[] = []

export function ChatPanelSubagents({
  workspaceId,
  family,
  artifacts,
  openArtifact,
}: {
  workspaceId: string
  family: SubagentFamily
  /** What the chat and its sub-agents made, the newest change first. */
  artifacts: readonly ProjectArtifact[]
  openArtifact: (made: ProjectArtifact) => void
}) {
  // A machine that names its sub-agents says their pull requests with them.
  // For the others the window asks its own record.
  const asked = useMemo(
    () =>
      family.children.flatMap(({ source }) =>
        source.kind === 'chat' && !source.subagent.pullRequests ? [{ workspaceId, agentId: source.subagent.id }] : [],
      ),
    [workspaceId, family.children],
  )
  const recorded = usePullRequestsByConversation(asked)[workspaceId]
  // Older turns may hold some, but none is known: no list yet, only the way
  // to find out.
  if (family.children.length === 0) return family.hasMore ? <LoadEarlier family={family} /> : null
  return (
    <section aria-label={words.subagents}>
      <PanelGroup>
        {subagentsInOrder(family.children).map((member) => {
          const subagent = member.source.kind === 'chat' ? member.source.subagent : null
          return (
            <SubagentRow
              key={member.key}
              member={member}
              artifact={subagent ? artifacts.find((each) => each.agentId === subagent.id) : undefined}
              openArtifact={openArtifact}
              pullRequests={(subagent && (subagent.pullRequests ?? recorded?.[subagent.id])) || NONE}
            />
          )
        })}
      </PanelGroup>
      {family.hasMore ? <LoadEarlier family={family} /> : null}
    </section>
  )
}

/** The way up from the agent in view: to the main chat, under the name it goes by, or to the agent that spawned it. */
export function ChatPanelParentLink({ parent }: { parent: SubagentFamilyParent }) {
  const main = parent.kind === 'main'
  const title = main ? copy.workspace.pane.panel.chatPanelSubagents.mainChat : parent.name
  return (
    <div data-panel-parent="">
      <PanelGroup>
        <PanelRow
          glyph={
            <span className="flex items-center gap-1.5">
              <ChevronGlyph className="icon-xs -scale-x-100 text-[color:var(--text-subtle)]" />
              <SubagentIcon cli={parent.cli} />
            </span>
          }
          label={<TruncatedText as="span" text={title} />}
          detail={<TruncatedText as="span" text={main ? parent.name : parent.relation} />}
          onClick={parent.open}
          ariaLabel={copy.workspace.pane.panel.chatPanelSubagents.backTo(
            main ? copy.workspace.pane.panel.chatPanelSubagents.theMainChat(parent.name) : parent.name,
          )}
        />
      </PanelGroup>
    </div>
  )
}
