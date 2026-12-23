// The rows of the chat timeline: user turns, assistant turns, the work
// timeline with its subagent lanes, errors and resolved decisions.

import {
  type ConversationTimelineRow,
  type ConversationDecisionRow,
  flattenToolEntries,
  toolObject,
  subagentLaneLabel,
} from './conversationTimeline'
import { type ReasoningSegment, type TranscriptEntry, type TranscriptToolEntry } from './conversationProjection'
import { AttachmentThumbnail } from '../ComposerAttachmentStrip'
import { ComposerFileChip } from './ComposerFileChip'
import { attachedFileName } from '../../../utils/attachedFiles'
import { chatFileToOpen, useShellReach } from './shellReach'
import { useConversationTransport } from './conversationTransport'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { firstMessageImage, StoredAttachmentThumbnail } from './storedAttachments'
import {
  Badge,
  CardButton,
  CopyGlyphButton,
  DiffStatPill,
  TruncatedText,
  GhostButton,
  IconButton,
  LifecycleGlyph,
  RowButton,
  OutlineButton,
  LinkButton,
  Tooltip,
} from '../../ui'
import { ConversationFileLink, ConversationMarkdown, useConversationLinkContext } from './conversationLinks'
import { openFileSurface } from '../../../utils/openFileSurface'
import { stepWentWrong, ToolRow, toolGlyphInk, toolPresentationInput } from './toolRows/ToolRow'
import { KnowledgeReadsRow, KnowledgeSearchRow } from './toolRows/KnowledgeRows'
import { splitKnowledgeRuns, usesKnowledge } from './knowledgeRuns'
import { useConversationDisclosure } from './conversationViewState'
import { UserMessageFold } from './userMessageFold'
import { AgentNoticeRows } from './agentNoticeRow'
import { CHAT_FIND_SEGMENT_ATTRIBUTE, chatFindSegmentKey } from './chatFindSegment'
import { presentToolItem, summarizeToolGroup } from '../../../../../shared/conversation/presentation'
import { lineCountedStep, stepsLineCounts } from '../../../../../../packages/conversation-timeline/src/editLineCounts'
import { partitionWorkTimeline } from '../../../../../../packages/conversation-timeline/src/workParts'
import type { ConversationToolKind } from '../../../../../shared/conversation-runtime'
import { stepShownToUser, turnAgentLanes, turnFoldedSteps, turnFoldFailures } from './turnFolds'
import { formatStepDuration } from './stepDuration'
import { useLiveRowMotion } from './liveVisibility'
import { transcriptCardOf } from './transcriptCards'
import { formatMessageDateTime, formatMessageTime, LiveElapsed } from './liveElapsed'
import { useClockFormat } from '../../../utils/clockFormat'
import { showCodexFollowupLabels } from '../../../utils/markdownCodexFollowups'
import { markdownClipboardHtml } from '../../../utils/markdownClipboardHtml'
import { useMessageCopyMenu } from './messageCopyMenu'
import { ReasoningBlock, ReasoningBox } from './reasoningBlock'
import { SideQuestionMarker, type KeptSideQuestion } from './sideQuestion'
import { CompactionDivider, HandoffDivider, TurnMeta } from './turnMeta'
import { CommandOutputRow } from './commandOutputRow'
import { ChevronRightGlyph, ThoughtGlyph, ToolKindGlyph } from './toolRows/ToolKindGlyph'
import { WorkflowRow } from './workflowBoard'
import { ChangedFilesCard, hasTurnChanges, RevertTurnAction } from './changedFilesCard'
import { EditFromHereAction, type EditFromHereDraft } from './editFromHere'
import { ForkMessageAction, ForkReplyAction, type ForkFromHereTarget } from './forkFromHere'
import { ResolvedPlanCard } from './planCard'
import { SubagentLaneResult, subagentRunsOn } from './subagentResult'
import { isSubagentStart, SubagentStartRow } from './subagentStartRow'
import {
  AgentCardContent,
  AgentLaneSummary,
  LaneGlyph,
  laneOutcomeWords,
  laneName,
  laneTask,
  useOpenAgentsPane,
  useOpenSubagentsPanel,
  useStopSubagent,
} from './subagentStatus'
import { StopGlyph } from './stopGlyph'
import { ChatSignIn, type ChatSignInFlow } from './ChatSignIn'
import {
  presentAgentFailure,
  type AgentFailureAction,
} from '../../../../../../packages/conversation-timeline/src/agentFailure'
import React, { memo, useId, useMemo, useRef, useState } from 'react'
import { STUDIO_PRODUCT_NAME } from '../../../../../shared/product-identity'
import { withoutStudioNoticePrefix } from '../../../../../shared/studio-notice'
import { QUOTE_SOURCE_ATTRIBUTE } from './quoteAnchors'
import { quotesToReadableMarkdown } from '../../../../../shared/chat-quotes'
import { copy as appCopy } from '../../../../../shared/copy'

// What a failure means — its title, the sentence of what to do and the
// actions that help — is read once for every client (presentAgentFailure).

export type TimelineChrome = {
  checkpointsEnabled?: boolean
  conversationRunning?: boolean
  checkpointSeqs?: ReadonlySet<number>
  latestTurnId?: string
  assistantName: string
  // Only the latest failed turn is retryable (retry re-sends the last message).
  retryTurnId?: string
  onRetry: () => void
  retryDisabled: boolean
  // The provider can go back to before a user message ("Edit from here"), and
  // where that puts the message once it has: back into the composer.
  rewindEnabled?: boolean
  onRestoreDraft?: (draft: EditFromHereDraft) => void
  // Opens a new chat holding the conversation up to a message ("Fork from
  // here"). Absent where the provider or the transport cannot fork.
  onFork?: (target: ForkFromHereTarget) => Promise<void>
  // The chat CLI's own sign-in, run with no terminal on the machine that runs
  // the chat, and shown in place of the failure (`ChatSignIn`). Absent where
  // that machine cannot run one for this CLI.
  signInFlow?: ChatSignInFlow
  // Opens the chat CLI's own sign-in some other way: a terminal on this
  // computer, or the dialog of an SSH machine or a container. Absent where
  // Studio cannot run it: a provider that signs in with a key rather than the
  // CLI's login, or a machine that this window does not reach.
  onSignIn?: () => Promise<void>
  // What `onSignIn` signs in to, as its button names it: "Claude Code".
  signInName?: string
  // Sends the failed turn's message again after a sign-in, if that turn is
  // still the chat's latest and nothing runs, as the chat stands then.
  retryAfterSignIn?: (turnId: string | undefined) => void
  // Opens System Settings on Privacy & Security › Files and Folders, for a
  // turn macOS kept out of its folder. Absent where that is not this Mac's
  // setting to change: another machine's chat, a browser tab, not macOS.
  onOpenPrivacySettings?: () => void
  // Opens a side question the chat kept in the side question drawer, as it
  // was answered. Absent where the view has no drawer to open it in.
  onOpenSideQuestion?: (entry: KeptSideQuestion) => void
  // `window.api.platform`.
  platform?: string
  // The agent CLI the chat drives ('claude-code', 'codex', …), so a lapsed
  // login names that CLI's own sign-in command. Absent for a provider that is
  // not a CLI, which gets the command-free wording.
  cli?: string | null
  // Opens Settings ▸ Agents, where a CLI is installed or updated: what a
  // failure that needs one offers. Absent where that is not this window's to
  // change (another machine's chat).
  onOpenAgentSettings?: () => void
  // Compacts the conversation, for a turn that no longer fit its context window.
  onCompact?: () => void
}

// Each CLI's own sign-in, as its maker documents it: what someone types in a
// terminal to renew the login a chat turn failed on.
// not-copy: Shell commands that are typed into a terminal, which the shell reads rather than a person.
const CLI_SIGN_IN_COMMAND: Readonly<Record<string, string>> = {
  'claude-code': 'claude auth login',
  codex: 'codex login',
  cursor: 'agent login',
  opencode: 'opencode auth login',
  grok: 'grok login',
  'kimi-code': 'kimi login',
  antigravity: 'agy acp --login',
}

// A message's actions (copy, clock, revert) rest hidden so a read-through is
// text only. A pointer reveals them over the row, the keyboard reveals them as
// focus enters the row, and a touch screen, which has no hover to ask with,
// always shows them.
const MESSAGE_ACTION_REVEAL =
  'opacity-0 group-hover/conversation:opacity-100 group-focus-within/conversation:opacity-100 pointer-coarse:opacity-100'

export const TimelineRow = React.memo(function TimelineRow({
  row,
  chrome,
}: {
  row: ConversationTimelineRow
  chrome: TimelineChrome
}) {
  return (
    <div
      className="group/conversation"
      data-conversation-row-kind={row.kind}
      // A copied stretch of transcript is what was said: the messages. A
      // compaction marker, a decision record and the live status line are
      // the view's own furniture, so a selection across them skips them.
      data-copy-exclude={
        row.kind === 'user' || row.kind === 'assistant' || row.kind === 'commandOutput' ? undefined : ''
      }
    >
      {row.kind === 'user' ? <UserTimelineRow entry={row.entry} chrome={chrome} /> : null}
      {row.kind === 'assistant' ? (
        <AssistantTurnBlock
          entry={row.entry}
          tools={row.tools}
          decisions={row.decisions}
          chrome={chrome}
          modelSwitched={row.modelSwitched}
        />
      ) : null}
      {row.kind === 'compaction' ? <CompactionDivider entry={row.entry} /> : null}
      {row.kind === 'handoff' ? <HandoffTimelineRow entry={row.entry} /> : null}
      {row.kind === 'sideQuestion' ? <SideQuestionMarker entry={row.entry} onOpen={chrome.onOpenSideQuestion} /> : null}
      {row.kind === 'commandOutput' ? <CommandOutputRow entry={row.entry} /> : null}
      {row.kind === 'approval' ? <ResolvedDecisions rows={row.decisions} className="pb-6" /> : null}
      {row.kind === 'working' ? <WorkingTimelineRow row={row} /> : null}
    </div>
  )
})

// The handoff's seam, with the file the new session was given opened in the
// workspace pane as a document. Only where the agent runs on this machine's
// side of the transport: a paired machine's file is a path on that machine.
function HandoffTimelineRow({ entry }: { entry: Extract<TranscriptEntry, { kind: 'handoff' }> }) {
  const context = useConversationLinkContext()
  const { openDocument } = useShellReach()
  const workspaceId = context?.workspaceId
  const open =
    openDocument && workspaceId
      ? (path: string) =>
          useWorkspaceStore.getState().openPaneTab(workspaceId, {
            kind: 'document',
            title: appCopy.panels.agentChat.timelineRows.handoff,
            document: { path },
          })
      : undefined
  return <HandoffDivider entry={entry} onOpenFile={open} />
}

// User message: quiet right-aligned card that hugs what was sent. The clock,
// Copy and Revert sit on a line under the card rather than inside it — inside,
// their width and row height set the card's size, so "hi" sat in a tall wide
// box. The card's right edge is the transcript column's right edge, the same
// edge the composer and the assistant's text keep. Images sent with the turn sit
// above the text; an image-only turn renders no empty text line. A bubble
// replayed from the transcript reads its images back from the attachment store.
// Files attached by path travel beside the words, as the message's `files`,
// and are drawn from that list alone — never read out of the text, where a path
// someone typed stays the words they typed. A chat whose files are this
// computer's draws them as the cards they were sent from, beside the images;
// one on another machine, whose files this computer cannot open, names them.
export function UserTimelineRow({
  entry,
  chrome,
}: {
  entry: Extract<TranscriptEntry, { kind: 'user' }>
  chrome?: TimelineChrome
}) {
  if (entry.origin?.kind === 'studio') return <StudioNoticeRow entry={entry} />
  const attachments = entry.attachments ?? []
  const stored = attachments.length ? [] : (entry.storedAttachments ?? [])
  const { dragPaths } = useShellReach()
  const files = entry.files ?? []
  const fileCards = dragPaths
  const cards = fileCards ? files : []
  const named = fileCards ? [] : files
  const text = entry.text
  // A copied message carries its picture, so it pastes into another chat with
  // it. The clipboard holds one picture, so a message with several gives its
  // first; each one's own right-click copies that one.
  const transport = useConversationTransport()
  const pictured = attachments.length > 0 || stored.length > 0
  const image = pictured ? () => firstMessageImage(transport, { attachments, storedAttachments: stored }) : undefined
  const copy = useMessageCopyMenu(
    text.trim() || pictured
      ? {
          name: appCopy.panels.agentChat.timelineRows.message,
          label: appCopy.panels.agentChat.timelineRows.copyMessage,
          markdown: () => (text.trim() ? quotesToReadableMarkdown(text) : ''),
          html: () => messageHtml(text),
          image,
        }
      : null,
  )
  return (
    <div className="flex flex-col items-end pb-6">
      <MessageAuthorHeading>{appCopy.panels.agentChat.timelineRows.youSaid}</MessageAuthorHeading>
      <div
        // A quote chip's popover opens clear of the bubble (chatQuotes.tsx).
        data-quote-chip-holder=""
        className="max-w-[76%] rounded-sm border border-[color:var(--border-subtle)] bg-[color:var(--agent-inset)] px-3 py-1.5"
        onContextMenu={copy.onContextMenu}
      >
        {attachments.length > 0 || stored.length > 0 || cards.length > 0 ? (
          <div data-copy-exclude="" className={`flex flex-wrap justify-end gap-1.5 ${text ? 'mb-2' : ''}`}>
            {attachments.map((attachment) => (
              <AttachmentThumbnail key={attachment.id} attachment={attachment} className="h-16 w-16" />
            ))}
            {stored.map((attachment) => (
              <StoredAttachmentThumbnail key={attachment.ref} attachment={attachment} className="h-16 w-16" />
            ))}
            {cards.map((file) => (
              <ComposerFileChip key={`file:${file.path}`} path={file.path} />
            ))}
          </div>
        ) : null}
        {entry.mentions?.length || entry.skills?.length || named.length ? (
          <div
            data-copy-exclude=""
            className="mb-2 flex flex-wrap justify-end gap-1.5"
            aria-label={appCopy.panels.agentChat.timelineRows.attachedContext}
          >
            {entry.skills?.map((skill) => (
              <Badge key={`skill:${skill}`} ariaLabel={appCopy.panels.agentChat.timelineRows.skill(skill)}>
                {skill}
              </Badge>
            ))}
            {named.map((file) => (
              <Badge
                key={`file:${file.path}`}
                ariaLabel={appCopy.panels.agentChat.timelineRows.attachedFile(file.path)}
              >
                {attachedFileName(file.path)}
              </Badge>
            ))}
            {entry.mentions?.map((mention) =>
              mention.kind === 'folder' ? (
                <Badge
                  key={`folder:${mention.path}`}
                  ariaLabel={appCopy.panels.agentChat.timelineRows.folder(mention.path)}
                >
                  {mention.path}/
                </Badge>
              ) : (
                <ConversationFileLink
                  key={`${mention.path}:${mention.line ?? ''}`}
                  token={`./${mention.path}${mention.line ? `:${mention.line}` : ''}`}
                  source="inlineCode"
                  variant="chip"
                />
              ),
            )}
          </div>
        ) : null}
        {text ? <UserMessageBody id={entry.id} text={text} /> : null}
      </div>
      <div
        data-copy-exclude=""
        className="mt-1 flex flex-wrap items-center justify-end gap-x-2 gap-y-1 whitespace-nowrap"
      >
        <MessageTimestamp at={entry.createdAt} />
        {/* A turn with neither words nor a picture has nothing to copy; a
            button that puts nothing on the clipboard and still says it did
            is worse than none. A picture alone copies as the picture. */}
        {entry.text.trim() || pictured ? (
          <CopyGlyphButton
            size="xs"
            label={appCopy.panels.agentChat.timelineRows.copyMessage}
            text={() => (entry.text.trim() ? quotesToReadableMarkdown(entry.text) : '')}
            html={entry.text.trim() ? () => messageHtml(entry.text) : undefined}
            image={image}
            className={MESSAGE_ACTION_REVEAL}
          />
        ) : null}
        {chrome?.checkpointsEnabled &&
        entry.seq &&
        chrome.checkpointSeqs?.has(entry.seq) &&
        (!entry.reverted || entry.undoRevertSeq !== undefined) ? (
          <RevertTurnAction
            turnSeq={entry.reverted ? (entry.undoRevertSeq ?? entry.seq) : entry.seq}
            reverted={entry.reverted}
            overwritesLaterWork={entry.undoOverwritesLaterWork}
            running={chrome.conversationRunning ?? false}
            className={MESSAGE_ACTION_REVEAL}
          />
        ) : null}
        {chrome?.rewindEnabled && chrome.onRestoreDraft ? (
          <EditFromHereAction
            entry={entry}
            running={chrome.conversationRunning ?? false}
            canRestoreFiles={Boolean(chrome.checkpointsEnabled && entry.seq && chrome.checkpointSeqs?.has(entry.seq))}
            onRestoreDraft={chrome.onRestoreDraft}
            className={MESSAGE_ACTION_REVEAL}
          />
        ) : null}
        {chrome?.onFork ? (
          <ForkMessageAction
            entry={entry}
            running={chrome.conversationRunning ?? false}
            onFork={chrome.onFork}
            className={MESSAGE_ACTION_REVEAL}
          />
        ) : null}
      </div>
      {copy.menu}
    </div>
  )
}

// A message as a rich editor should receive it, drawn as its bubble draws it:
// every newline a line break, and HTML the text it was typed as. A quote it
// carries is its passage and comment, as copying the markdown gives it.
function messageHtml(text: string): string {
  return markdownClipboardHtml(quotesToReadableMarkdown(text), { userText: true })
}

// A message Studio sent the chat itself — news from an agent the chat started,
// a resume once a usage limit reset — is Studio's remark on the conversation,
// not something the person said. So it is not the person's bubble and has none
// of its actions (edit, fork, revert): it reads as the quiet line an adapter's
// own note does (commandOutputRow), under Studio's name. The agent was sent the
// words with a short name in front (shared/studio-notice.ts); the row says the
// name itself and leaves that out. Files such a message attached by path are
// named under it, from its `files` as the person's are, never from its text.
function StudioNoticeRow({ entry }: { entry: Extract<TranscriptEntry, { kind: 'user' }> }) {
  const files = entry.files ?? []
  // News about agents this chat launched: a step per agent, its reply behind
  // the disclosure (agentNoticeRow.tsx), not the words its agent was handed.
  const notices = entry.origin?.notices
  if (notices?.length)
    return (
      <div className="pb-6" data-studio-notice={entry.origin?.reason ?? ''}>
        <MessageAuthorHeading>{appCopy.panels.agentChat.timelineRows.said(STUDIO_PRODUCT_NAME)}</MessageAuthorHeading>
        <AgentNoticeRows id={entry.id} notices={notices} at={entry.createdAt ?? 0} />
      </div>
    )
  return (
    <div className="pb-6" data-studio-notice={entry.origin?.reason ?? ''}>
      <MessageAuthorHeading>{appCopy.panels.agentChat.timelineRows.said(STUDIO_PRODUCT_NAME)}</MessageAuthorHeading>
      <p className="whitespace-pre-wrap break-words text-meta text-[color:var(--text-muted)]">
        <span className="font-medium text-[color:var(--text-subtle)]">{STUDIO_PRODUCT_NAME}</span>
        {' · '}
        {entry.subagentMessage
          ? appCopy.panels.agentChat.timelineRows.youWroteToASubagent(entry.subagentMessage.text)
          : withoutStudioNoticePrefix(entry.text)}
      </p>
      {files.length ? (
        <div
          data-copy-exclude=""
          className="mt-1.5 flex flex-wrap gap-1.5"
          aria-label={appCopy.panels.agentChat.timelineRows.attachedFiles}
        >
          {files.map((file) => (
            <Badge key={`file:${file.path}`} ariaLabel={appCopy.panels.agentChat.timelineRows.attachedFile(file.path)}>
              {attachedFileName(file.path)}
            </Badge>
          ))}
        </div>
      ) : null}
    </div>
  )
}

// Screen readers skim a transcript by heading, so each message announces who
// wrote it as one. Visually hidden and kept out of a selection, so neither the
// page nor copied text changes.
function MessageAuthorHeading({ children }: { children: string }) {
  return <h3 className="sr-only select-none">{children}</h3>
}

// The bubble reads at the reply's own text size, so the two sides of the
// conversation are one reading scale; what it keeps of its own is the strong
// ink, blocks closer together, headings no larger than the text around them,
// and no margin under the last block.
const USER_MESSAGE_PROSE =
  '[&_p]:mb-2 [&_p]:text-heading [&_p]:leading-[1.6] [&_p]:text-[color:var(--text-strong)] ' +
  '[&_ul]:mb-2 [&_ul]:space-y-0.5 [&_ul]:text-heading [&_ul]:leading-[1.6] [&_ul]:text-[color:var(--text-strong)] ' +
  '[&_ol]:mb-2 [&_ol]:space-y-0.5 [&_ol]:text-heading [&_ol]:leading-[1.6] [&_ol]:text-[color:var(--text-strong)] ' +
  '[&_h1]:mb-1 [&_h1]:mt-3 [&_h1]:text-heading [&_h2]:mb-1 [&_h2]:mt-3 [&_h2]:text-heading ' +
  '[&_h3]:mb-1 [&_h3]:mt-3 [&_h3]:text-heading [&_h4]:mb-1 [&_h4]:mt-3 [&_h4]:text-heading ' +
  '[&_h5]:mb-1 [&_h5]:mt-3 [&_h5]:text-heading [&_h6]:mb-1 [&_h6]:mt-3 [&_h6]:text-heading ' +
  '[&_.markdown-rendered>:first-child]:mt-0 [&_.markdown-rendered>:last-child]:mb-0'

// The message as markdown, so a pasted fence is highlighted code and a list
// is a list, with every newline kept as typed. A long one folds to its first
// lines under a fade (userMessageFold); the disclosure is remembered per
// message.
function UserMessageBody({ id, text }: { id: string; text: string }) {
  const context = useConversationLinkContext()
  return (
    <UserMessageFold
      conversationKey={context?.viewKey ?? ''}
      id={id}
      measureKey={text}
      findSegment={chatFindSegmentKey.user(id)}
      className={`min-w-0 text-heading text-[color:var(--text-strong)] ${USER_MESSAGE_PROSE}`}
    >
      <ConversationMarkdown text={text} userText />
    </UserMessageFold>
  )
}

// One assistant turn, in the order it happened: what the agent thought and
// said between its steps, each run of steps folded behind its own line, the
// agents it sent off, the thinking since its last step → decisions → the reply
// → meta line. Glyph-led, no avatar bubble; the reading text gets real size,
// chrome stays small and quiet.
export function AssistantTurnBlock({
  entry,
  tools,
  decisions,
  chrome,
  modelSwitched = false,
}: {
  entry: Extract<TranscriptEntry, { kind: 'assistant' }>
  tools: Extract<TranscriptEntry, { kind: 'tool' }>[]
  decisions: ConversationDecisionRow[]
  chrome: TimelineChrome
  modelSwitched?: boolean
}) {
  // Kept while the tools are, so the cards are not redrawn for each token.
  const lanes = useMemo(() => turnAgentLanes(tools), [tools])
  const failed = useMemo(() => turnFoldFailures(tools), [tools])
  const steps = useMemo(() => turnFoldedSteps(tools).length, [tools])
  const settledReply = entry.status !== 'streaming' && hasReply(entry)
  const working = entry.status === 'streaming'
  // While the turn works, its newest stretch of thinking is open in a box
  // where it happened (owner ruling 2026-11-20): it often says what the agent
  // is about to do, and what follows assumes the person read it. That is the
  // thinking since the last step, else the stretch before the latest step that
  // had one, with the steps after it below. Once the turn settles every stretch
  // rests closed as "Thought for …".
  const trailing = entry.reasoning.trim() ? entry.reasoning : ''
  const boxedSegment = working && !trailing ? latestThoughtBefore(entry.reasoningSegments) : undefined
  const copy = useMessageCopyMenu(
    settledReply
      ? {
          name: appCopy.panels.agentChat.timelineRows.reply,
          label: appCopy.panels.agentChat.timelineRows.copyReply,
          markdown: () => replyText(entry),
          html: () => replyHtml(entry),
        }
      : null,
  )
  return (
    <div className="pb-6">
      <MessageAuthorHeading>{chrome.assistantName}</MessageAuthorHeading>
      {/* No byline: the tab already says which agent this is, as it does for a
          terminal agent, and the model is on the composer's engine chip. The
          meta line under the reply names it again only after a switch. */}
      {tools.length ? (
        <WorkTimeline
          tools={tools}
          live={working}
          intermediateText={entry.intermediateText}
          reasoning={entry.reasoningSegments}
          turnId={entry.turnId}
          boxedThought={boxedSegment}
          inTurn
        />
      ) : null}
      {lanes.length > 0 ? <AgentLaneCards lanes={lanes} /> : null}
      {/* Thinking since the last step: the whole turn's when it ran none. */}
      {trailing && working ? (
        <ReasoningBox texts={[trailing]} live={entry.reasoningLive === true} disclosureId={entry.turnId} />
      ) : trailing ? (
        <ReasoningBlock
          text={entry.reasoning}
          duration={entry.reasoningDurationMs !== undefined ? formatStepDuration(entry.reasoningDurationMs) : undefined}
          disclosureId={entry.turnId}
        />
      ) : null}
      <ResolvedDecisions rows={decisions} className={entry.text.trim() ? 'mb-3' : undefined} />
      {entry.text.trim() ? (
        // The pane's full width, as the composer below it: the column's edges
        // are the list's own padding, so prose, code blocks and tool rows all
        // share them with the user's bubble.
        <div
          className="min-w-0"
          onContextMenu={copy.onContextMenu}
          {...{
            [CHAT_FIND_SEGMENT_ATTRIBUTE]: chatFindSegmentKey.reply(entry.turnId),
            [QUOTE_SOURCE_ATTRIBUTE]: entry.turnId,
          }}
        >
          <ConversationMarkdown text={entry.text} streaming={entry.status === 'streaming'} />
        </div>
      ) : null}
      {/* A reply the connection cut off part way wears the same mark. */}
      {entry.status === 'interrupted' || entry.cutOff ? (
        <span data-copy-exclude="" className="text-micro text-[color:var(--text-subtle)]">
          {appCopy.panels.agentChat.timelineRows.interrupted}
        </span>
      ) : null}
      {entry.status !== 'streaming' ? (
        // The meta line is the view's, not the reply's: a copied turn is its
        // words, never "42s · 10:15" trailing after them. In a narrow pane the
        // line wraps between its parts, never inside one: "32m 7s" and
        // "Fork from here" stay whole.
        <div
          data-copy-exclude=""
          className="flex flex-wrap items-center gap-x-2 gap-y-1 whitespace-nowrap text-meta text-[color:var(--text-muted)]"
        >
          {entry.durationMs !== undefined ? <span>{formatStepDuration(entry.durationMs)}</span> : null}
          {/* What the turn's runs of steps add up to, and what went wrong in
              them, now that no single line folds the whole turn. */}
          {steps ? (
            <span>
              {appCopy.panels.agentChat.timelineRows.stepCount(steps)}
              {failed ? (
                <span className="text-[color:var(--tone-error)]">
                  {' · '}
                  {appCopy.panels.agentChat.timelineRows.failedCount(failed)}
                </span>
              ) : null}
            </span>
          ) : null}
          <TurnMeta entry={entry} modelSwitched={modelSwitched} />
          <MessageTimestamp at={entry.startedAt} />
          {settledReply ? (
            <CopyGlyphButton
              size="xs"
              label={appCopy.panels.agentChat.timelineRows.copyReply}
              text={() => replyText(entry)}
              // The rendered reply beside its markdown, so a paste into a rich
              // editor keeps the headings, lists and code.
              html={() => replyHtml(entry)}
              className={MESSAGE_ACTION_REVEAL}
            />
          ) : null}
          {chrome.onFork ? (
            <ForkReplyAction
              turnId={entry.turnId}
              running={chrome.conversationRunning ?? false}
              onFork={chrome.onFork}
              className={MESSAGE_ACTION_REVEAL}
            />
          ) : null}
        </div>
      ) : null}
      {copy.menu}
      {entry.status === 'failed' ? <TurnErrorBlock entry={entry} chrome={chrome} /> : null}
      {chrome.checkpointsEnabled &&
      entry.status !== 'streaming' &&
      hasTurnChanges(entry.checkpointAvailable, entry.checkpointSummary) &&
      entry.checkpointTurnSeq &&
      entry.checkpointSummary ? (
        <div data-copy-exclude="">
          <ChangedFilesCard
            turnSeq={entry.checkpointTurnSeq}
            summary={entry.checkpointSummary}
            running={chrome.conversationRunning ?? false}
            reverted={entry.reverted}
            undoTurnSeq={entry.undoRevertSeq}
            undoOverwritesLaterWork={entry.undoOverwritesLaterWork}
          />
        </div>
      ) : null}
    </div>
  )
}

// The step before which the turn's newest stretch of thinking came, when it
// has one with words in it.
function latestThoughtBefore(segments: readonly ReasoningSegment[] | undefined): string | undefined {
  for (let index = (segments?.length ?? 0) - 1; index >= 0; index--) {
    if (segments![index].text.trim()) return segments![index].beforeToolUseId
  }
  return undefined
}

// The reply is what a copy of the turn takes: the prose after the turn's last
// step. The prose between steps is drawn in place, where the agent said it,
// and copied as any text on the page is; a turn that ran no steps is all
// answer. A follow-up Codex suggests is its label, as
// the page shows it. Built when it is copied, not on every render.
function replyText(entry: Extract<TranscriptEntry, { kind: 'assistant' }>): string {
  return showCodexFollowupLabels(entry.text)
}

function hasReply(entry: Extract<TranscriptEntry, { kind: 'assistant' }>): boolean {
  return /\S/u.test(entry.text)
}

// The reply's rich flavour, rendered from the same markdown `replyText` gives
// the plain one, so the two never disagree, and never from the page, where
// the reply's own blocks (a code block's header, a folded table) are drawn
// with chrome round them.
function replyHtml(entry: Extract<TranscriptEntry, { kind: 'assistant' }>): string {
  return markdownClipboardHtml(replyText(entry))
}

// Settled steps share a summary disclosure; live work stays outside it.
// Retained as a compatibility export for consumers measuring old transcript
// fixtures. The viewport now windows rows instead of hiding earlier work.

// Memoized, as are the groups, steps, lanes and reasoning blocks under it:
// the turn streaming now re-renders on every token, and its steps only change
// when a step does. The projection keeps a step's identity until it changes.
export const WorkTimeline = memo(function WorkTimeline({
  tools,
  live,
  intermediateText,
  reasoning,
  turnId = '',
  inTurn = false,
  boxedThought,
}: {
  tools: TranscriptToolEntry[]
  live: boolean
  // `at`, where the words carry when they were said (an agent's own, in its
  // thread), is shown on hover as a message's time is.
  intermediateText?: { text: string; beforeToolUseId: string; at?: number }[]
  reasoning?: ReasoningSegment[]
  // Scopes each reasoning block's open state to its turn.
  turnId?: string
  // A turn's own work: its agents are cards drawn under it, so their rows are
  // left out; what it showed the person stands between its runs of steps,
  // never folded into one; its prose quotes as the turn's.
  inTurn?: boolean
  // The step before which the stretch of thinking drawn as the working turn's
  // open Reasoning box came.
  boxedThought?: string
}) {
  const parts = useMemo(
    () => partitionWorkTimeline(tools, intermediateText, reasoning),
    [tools, intermediateText, reasoning],
  )
  // A part's words are the ones said before its first step, in order.
  const timesBefore = useMemo(() => {
    const times = new Map<string, (number | undefined)[]>()
    for (const part of intermediateText ?? [])
      times.set(part.beforeToolUseId, [...(times.get(part.beforeToolUseId) ?? []), part.at])
    return times
  }, [intermediateText])
  return (
    <div className="mb-2" aria-busy={live}>
      {parts.map((part) => (
        <React.Fragment key={part.tools[0].id}>
          {part.reasoning?.map((segment) =>
            segment.beforeToolUseId === boxedThought ? (
              <ReasoningBox key={`thought:${segment.beforeToolUseId}`} texts={[segment.text]} disclosureId={turnId} />
            ) : (
              <ReasoningBlock
                key={`thought:${segment.beforeToolUseId}`}
                text={segment.text}
                duration={segment.durationMs !== undefined ? formatStepDuration(segment.durationMs) : undefined}
                disclosureId={`${turnId}:${segment.beforeToolUseId}`}
              />
            ),
          )}
          {part.text.map((text, index) => (
            <TimedProse
              key={index}
              text={text}
              at={timesBefore.get(part.tools[0].id)?.[index]}
              quoteSource={inTurn ? turnId : undefined}
            />
          ))}
          {inTurn ? (
            turnRuns(part.tools).map((run) =>
              run.shown ? (
                <WorkTimelineStep key={run.shown.id} tool={run.shown} />
              ) : (
                <WorkTimelineSteps key={run.tools[0].id} tools={run.tools} />
              ),
            )
          ) : (
            <WorkTimelineSteps tools={part.tools} />
          )}
        </React.Fragment>
      ))}
    </div>
  )
})

// A part of a turn's steps as it is drawn: its agents left out (they are
// cards under the turn), and what it showed the person standing on its own
// between the runs folded around it.
function turnRuns(
  tools: readonly TranscriptToolEntry[],
): ({ shown: TranscriptToolEntry; tools?: never } | { shown?: never; tools: TranscriptToolEntry[] })[] {
  const runs: ({ shown: TranscriptToolEntry; tools?: never } | { shown?: never; tools: TranscriptToolEntry[] })[] = []
  for (const tool of tools) {
    if (tool.subagentLane) continue
    if (stepShownToUser(tool)) {
      runs.push({ shown: tool })
      continue
    }
    const last = runs.at(-1)
    if (last?.tools) last.tools.push(tool)
    else runs.push({ tools: [tool] })
  }
  return runs
}

// A read that failed or was declined took nothing from the knowledge base.
function readMissed(tool: TranscriptToolEntry): boolean {
  return tool.outputStatus === 'declined' || tool.outputStatus === 'stopped' || stepWentWrong(tool)
}

/** The runs that `WorkTimelineSteps` draws: folds of steps, and the knowledge base's own rows between them. */
function stepRuns(tools: TranscriptToolEntry[]) {
  return usesKnowledge(tools) ? splitKnowledgeRuns(tools, readMissed) : null
}

/**
 * Where a turn's own step is drawn, by the same runs that draw it: the id that
 * its element carries (`data-chat-item`), and the folds that hide it. A read
 * from the knowledge base is one of the reads that a single row stands for.
 */
export function placeOfStep(
  row: Extract<ConversationTimelineRow, { kind: 'assistant' }>,
  step: TranscriptToolEntry,
): { mark: string; folds: string[] } {
  const here = { mark: step.id, folds: [] }
  if (step.subagentLane || stepShownToUser(step)) return here
  for (const part of partitionWorkTimeline(row.tools, row.entry.intermediateText, row.entry.reasoningSegments))
    for (const { tools } of turnRuns(part.tools)) {
      if (!tools?.includes(step)) continue
      const run = stepRuns(tools)?.find((each) => each.tools.includes(step))
      if (run?.kind === 'reads') return { mark: run.tools[0].id, folds: [] }
      if (run?.kind === 'search') return here
      const group = run?.tools ?? tools
      // `WorkTimelineGroup` folds its settled steps once there are two of them.
      const folded = step.status !== 'running' && group.filter((tool) => tool.status !== 'running').length > 1
      return folded ? { mark: step.id, folds: [groupDisclosure(group)] } : here
    }
  return here
}

/** The id that a group of steps keeps its fold under. */
function groupDisclosure(tools: readonly TranscriptToolEntry[]): string {
  return `group:${tools[0]?.id ?? ''}`
}

// A run of steps as it is drawn: the reads from the chat's knowledge base and
// its searches stand as rows of their own between the folds of the rest, so
// using the knowledge base is never folded out of sight (owner ruling
// 2026-12-03). A run that never used it is the one fold it always was.
const WorkTimelineSteps = memo(function WorkTimelineSteps({ tools }: { tools: TranscriptToolEntry[] }) {
  const runs = useMemo(() => stepRuns(tools), [tools])
  if (!runs) return <WorkTimelineGroup tools={tools} />
  return (
    <>
      {runs.map((run) =>
        run.kind === 'reads' ? (
          <div key={run.tools[0].id} data-chat-item={run.tools[0].id}>
            <KnowledgeReadsRow tools={run.tools} />
          </div>
        ) : run.kind === 'search' ? (
          <div key={run.tools[0].id} data-chat-item={run.tools[0].id}>
            <KnowledgeSearchRow tool={run.tools[0]} />
          </div>
        ) : (
          <WorkTimelineGroup key={run.tools[0].id} tools={run.tools} />
        ),
      )}
    </>
  )
}, sameSteps)

// What a collapsed group says about itself: the kind of step it is mostly made
// of (its glyph) and how many of its steps went wrong, a lane's own steps and a
// command that exited non-zero included. Collapsed is the resting state, so a
// failure inside has to surface on the header or it is hidden.
export function describeToolGroup(tools: TranscriptToolEntry[]): { kind: ConversationToolKind; failed: number } {
  const counts = new Map<ConversationToolKind, number>()
  for (const tool of tools) {
    const kind = presentToolItem(toolPresentationInput(tool)).icon
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
  }
  const kind = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'other'
  const failed = flattenToolEntries(tools).filter(stepWentWrong).length
  return { kind, failed }
}

// Settled steps fold behind one quiet summary line, closed until asked for:
// they are how the answer was reached, not the answer, and the prose between
// groups already says what each run of steps was for. Live work stays outside
// the fold so what is happening now is always on screen. A failure inside a
// closed group is the one thing that must not fold away, so the header carries
// it. Opened, the rail is as tall as its steps: each step is one line, and what
// a step opens is bounded by its own panel, so a cap here only nested a second
// scroll inside the transcript's and cut steps off with nothing to say more
// were below.
//
// Steps are how the reply was reached, so the whole group is chrome to a copied
// transcript; a selection made inside one step's output is still the browser's
// to copy, as it is.
// A part's steps are a new list whenever its turn's entry is, so the group
// compares them by the steps themselves.
function sameSteps(previous: { tools: TranscriptToolEntry[] }, next: { tools: TranscriptToolEntry[] }): boolean {
  return (
    previous.tools === next.tools ||
    (previous.tools.length === next.tools.length && previous.tools.every((tool, index) => tool === next.tools[index]))
  )
}

const WorkTimelineGroup = memo(function WorkTimelineGroup({ tools }: { tools: TranscriptToolEntry[] }) {
  const context = useConversationLinkContext()
  const { settled, running, kind, failed, summary, lines } = useMemo(() => {
    const settled = tools.filter((tool) => tool.status !== 'running')
    return {
      settled,
      running: tools.filter((tool) => tool.status === 'running'),
      ...describeToolGroup(settled),
      summary: summarizeToolGroup(settled.map(toolPresentationInput)),
      // The lines that the run's file edits added and removed, as the pill
      // after its words shows them; absent when none of its steps edited one.
      lines: stepsLineCounts(settled.map(lineCountedStep)),
    }
  }, [tools])
  const linesWords = lines
    ? appCopy.panels.agentChat.timelineRows.linesAddedRemoved(lines.added, lines.removed)
    : undefined
  const named = linesWords ? appCopy.panels.agentChat.timelineRows.summaryWithLines(summary, linesWords) : summary
  const key = context?.viewKey ?? ''
  const [open, setOpen] = useConversationDisclosure(key, groupDisclosure(tools), false)
  const step = (tool: TranscriptToolEntry) => <WorkTimelineStep key={tool.id} tool={tool} />
  const railId = useId()
  if (!tools.length) return null
  return (
    <div data-copy-exclude="">
      {settled.length > 1 ? (
        <>
          <RowButton
            density="row"
            className="group/tool-row text-meta"
            aria-expanded={open}
            // Named only while the rail is drawn: a closed group renders none.
            aria-controls={open ? railId : undefined}
            aria-label={failed ? appCopy.panels.agentChat.timelineRows.failed2(named, failed) : undefined}
            onClick={() => setOpen(!open)}
          >
            <span className={`flex shrink-0 ${toolGlyphInk(failed ? 'error' : 'neutral')}`}>
              <ToolKindGlyph kind={kind} />
            </span>
            <span className="min-w-0 truncate text-[color:var(--text-subtle)] group-hover/tool-row:text-[color:var(--text-muted)]">
              {summary}
            </span>
            {failed ? (
              <span className="shrink-0 text-[color:var(--tone-error)]">
                · {appCopy.panels.agentChat.timelineRows.failedCount(failed)}
              </span>
            ) : null}
            {lines && linesWords ? (
              <DiffStatPill added={lines.added} removed={lines.removed} ariaLabel={linesWords} bothHalves />
            ) : null}
            <ChevronRightGlyph
              className={`icon-xs ml-auto shrink-0 text-[color:var(--text-disabled)] transition-transform group-hover/tool-row:text-[color:var(--text-subtle)] ${open ? 'rotate-90' : ''}`}
            />
          </RowButton>
          {open ? (
            <div id={railId} className="ml-3 border-l border-[color:var(--border-subtle)] pl-1.5">
              {settled.map(step)}
            </div>
          ) : null}
        </>
      ) : (
        settled.map(step)
      )}
      {running.map(step)}
    </div>
  )
}, sameSteps)
export const WorkTimelineStep = memo(function WorkTimelineStep({ tool }: { tool: TranscriptToolEntry }) {
  // Named, so that a jump to this step finds it (`chatItems.ts`).
  return (
    <div data-chat-item={tool.id}>
      <StepRow tool={tool} />
    </div>
  )
})

function StepRow({ tool }: { tool: TranscriptToolEntry }) {
  // A workflow is one row that opens its board; its agents' lanes are read
  // there, not under the call.
  if (tool.name === 'Workflow' && !tool.subagentLane)
    return <WorkflowRow tool={tool} fallback={<ToolRow tool={tool} />} />
  if (tool.subagentLane) return <SubagentLane tool={tool} />
  if (isSubagentStart(tool)) return <SubagentStartRow tool={tool} />
  // A plugin the agent offered, files it showed and a surface it drew are
  // cards for the person, not steps of its work (transcriptCards.tsx).
  const Card = transcriptCardOf(tool)
  if (Card) return <Card tool={tool} fallback={<ToolRow tool={tool} />} />
  return <ToolRow tool={tool} />
}

// The agents a turn sent off, one card each, outside its runs of steps: the
// fan-out is the part of the work worth seeing at a glance. A card opens the
// agent as a chat of its own in the chat's place, a chat on another machine's
// as well. Where it cannot be opened, each agent is its lane, which opens in
// place.
const AgentLaneCards = memo(function AgentLaneCards({ lanes }: { lanes: TranscriptToolEntry[] }) {
  const openAgents = useOpenAgentsPane()
  const stopAgent = useStopSubagent()
  return (
    <ul
      aria-label={appCopy.panels.agentChat.timelineRows.agents}
      data-copy-exclude=""
      className="mb-3 flex flex-col gap-1.5"
    >
      {lanes.map((lane) => {
        // A working agent's card carries its Stop over its right edge, beside
        // the card rather than in it: the card is itself a button.
        const stop = openAgents && stopAgent && lane.status === 'running' ? stopAgent : null
        return (
          <li key={lane.id} data-chat-item={lane.id} className="relative">
            {openAgents ? (
              <AgentLaneCard lane={lane} onOpen={() => openAgents(lane.id, laneName(lane))} stoppable={stop !== null} />
            ) : (
              <SubagentLane tool={lane} />
            )}
            {stop ? (
              <div className="absolute right-1 top-1/2 -translate-y-1/2">
                <StopAgentButton laneId={lane.id} stop={stop} />
              </div>
            ) : null}
          </li>
        )
      })}
    </ul>
  )
})

const AgentLaneCard = memo(function AgentLaneCard({
  lane,
  onOpen,
  stoppable,
}: {
  lane: TranscriptToolEntry
  onOpen: () => void
  // Its Stop sits over the card's right edge, so the card keeps that clear.
  stoppable: boolean
}) {
  // A working agent's character loops only while its card is on screen.
  const cardRef = useRef<HTMLButtonElement>(null)
  useLiveRowMotion(cardRef, lane.status === 'running')
  return (
    <CardButton
      ref={cardRef}
      variant="bordered"
      onClick={onOpen}
      aria-label={appCopy.panels.agentChat.timelineRows.openIt(subagentLaneLabel(lane), laneTask(lane))}
      className={`w-full py-2 pl-3 ${stoppable ? 'pr-8' : 'pr-3'}`}
    >
      <AgentLaneSummary lane={lane} />
    </CardButton>
  )
})

// A background agent the model spawned: a lane header that stays live for the
// agent's real duration, over its own rail of the steps that ran inside it.
// Concurrent agents are sibling lanes in the parent rail, each counting its own
// time — the fan-out is the most differentiating thing on screen, so it is
// never flattened into one anonymous "Task" row.
export const MAX_VISIBLE_LANE_STEPS = 6

export const SubagentLane = memo(function SubagentLane({ tool }: { tool: TranscriptToolEntry }) {
  const running = tool.status === 'running'
  const laneRef = useRef<HTMLDivElement>(null)
  useLiveRowMotion(laneRef, running)
  const context = useConversationLinkContext()
  // A live lane mounts open so its work is visible while it happens; a lane
  // replayed from history mounts collapsed and stays where the user leaves it.
  const [open, setOpen] = useConversationDisclosure(context?.viewKey ?? '', `lane:${tool.id}`, running)
  const [showAllSteps, setShowAllSteps] = useConversationDisclosure(
    context?.viewKey ?? '',
    `lane-all:${tool.id}`,
    false,
  )
  const children = tool.children ?? []
  const hiddenSteps = showAllSteps ? 0 : Math.max(0, children.length - MAX_VISIBLE_LANE_STEPS)
  const visibleChildren = hiddenSteps > 0 ? children.slice(hiddenSteps) : children
  // What the model sent this agent to do; the lane's own steps are the rail
  // beneath it, so the header does not repeat their count.
  const object = laneTask(tool)
  // Steps only appear once the agent reports its first tool call, so a lane
  // with none yet is a plain row rather than an expander onto nothing.
  const expandable = children.length > 0
  // "Done in 1m 29s", "Failed after 9s": how it ended and how long it took.
  const outcome = laneOutcomeWords(tool)
  // The lane header's ink, split from the box: the pressable branch is a kit row
  // (which owns the box, the hover ground and the ring) and the readable twin
  // keeps the shape it always had.
  const headerInk = running ? 'text-[color:var(--text-default)]' : 'text-[color:var(--text-muted)]'
  const headerClass = `relative flex w-full items-baseline gap-2 rounded-sm px-2 py-1 text-left text-meta ${headerInk}`
  const header = (
    <>
      {/* The agent itself: the model doing the work. The words beside it say
          how it is doing. */}
      <LaneGlyph tool={tool} className="self-center" />
      {expandable ? (
        <ChevronRightGlyph
          className={`icon-xs shrink-0 self-center text-[color:var(--text-subtle)] transition-transform ${open ? 'rotate-90' : ''}`}
        />
      ) : null}
      {/* A lane at work reads as the live thing on screen; settled, it is one
          more step and sinks to the same quiet ink the tool rows rest in. */}
      <span
        className={`max-w-[45%] shrink-0 truncate ${running ? 'font-medium text-[color:var(--text-default)]' : 'text-[color:var(--text-subtle)]'}`}
      >
        {subagentLaneLabel(tool)}
      </span>
      {object ? (
        <TruncatedText
          as="span"
          text={running ? `${object}…` : object}
          className="min-w-0 text-meta text-[color:var(--text-muted)]"
        />
      ) : null}
      <span className="ml-auto max-w-[55%] shrink-0 truncate pl-2 text-micro tabular-nums text-[color:var(--text-subtle)]">
        {running ? (
          <span className="text-[color:var(--accent-primary)]">
            {appCopy.panels.agentChat.timelineRows.working}
            {tool.startedAt !== undefined ? ' · ' : ''}
            {tool.startedAt !== undefined ? <LiveElapsed startedAt={tool.startedAt} /> : null}
          </span>
        ) : (
          // How it ended and how long it took, then the model and the effort
          // it was asked to run on when the call set them.
          [
            outcome ? (
              <span
                key="outcome"
                className={tool.outputStatus === 'error' ? 'text-[color:var(--tone-error)]' : undefined}
              >
                {outcome}
              </span>
            ) : null,
            subagentRunsOn(tool),
          ]
            .filter(Boolean)
            .flatMap((part, index) => (index ? [' · ', part] : [part]))
        )}
      </span>
    </>
  )
  // Hovering or focusing the agent says who it is, how it is doing and what
  // kind of helper it is (design-system/components/agent-glyph).
  const card = <AgentCardContent tool={tool} running={running} />
  const openAgents = useOpenAgentsPane()
  const stopAgent = useStopSubagent()
  return (
    <div ref={laneRef}>
      <div className="group/lane flex min-w-0 items-center">
        {expandable ? (
          <Tooltip content={card} multiline placement="bottom" wrapperClassName="block min-w-0 flex-1">
            <RowButton density="row" aria-expanded={open} onClick={() => setOpen(!open)} className={headerInk}>
              {header}
            </RowButton>
          </Tooltip>
        ) : (
          <Tooltip content={card} multiline placement="bottom" wrapperClassName="block min-w-0 flex-1">
            <div tabIndex={0} className={`${headerClass} focus-visible:focus-ring-inset`}>
              {header}
            </div>
          </Tooltip>
        )}
        {running && stopAgent ? <StopAgentButton laneId={tool.id} stop={stopAgent} /> : null}
        {/* This agent's own chat, in the chat's place. */}
        {openAgents ? (
          <Tooltip content={appCopy.panels.agentChat.timelineRows.openThisSubagent}>
            <IconButton
              size="xs"
              aria-label={appCopy.panels.agentChat.timelineRows.open(subagentLaneLabel(tool))}
              className="shrink-0 opacity-0 focus-visible:opacity-100 group-hover/lane:opacity-100"
              onClick={() => openAgents(tool.id, laneName(tool))}
            >
              <OpenInPaneGlyph />
            </IconButton>
          </Tooltip>
        ) : null}
      </div>
      {open && expandable ? (
        <div className="ml-2 mt-0.5 flex flex-col gap-0.5 border-l border-[color:var(--border-subtle)] pl-4">
          {hiddenSteps > 0 ? (
            <GhostButton
              size="inline"
              tone="subtle"
              align="start"
              onClick={() => setShowAllSteps(true)}
              className="self-start"
            >
              {appCopy.panels.agentChat.timelineRows.showEarlierSteps(hiddenSteps)}
            </GhostButton>
          ) : null}
          {visibleChildren.map((child) => (
            <WorkTimelineStep key={child.id} tool={child} />
          ))}
        </div>
      ) : null}
      <SubagentLaneResult tool={tool} />
    </div>
  )
})

// A failed turn is a first-class transcript block: what happened in human
// words, the fix as a real action, raw provider detail folded away. Error tone
// appears on the 6px dot only — never as walls or borders.
export function TurnErrorBlock({
  entry,
  chrome,
}: {
  entry: Extract<TranscriptEntry, { kind: 'assistant' }>
  chrome: TimelineChrome
}) {
  const [showDetails, setShowDetails] = useState(false)
  const [signingIn, setSigningIn] = useState(false)
  const words = appCopy.panels.agentChat.timelineRows
  const detail = entry.failureDetail ?? entry.failureReason
  const presented = presentAgentFailure(
    { failure: entry.failure, reason: entry.failureReason, detail: entry.failureDetail },
    { agentName: chrome.assistantName },
  )
  const has = (action: AgentFailureAction) => presented.actions.includes(action)
  // Only the chat's latest turn, failed, offers a sign-in: an older failure
  // in the history is drawn as it always was.
  const latestFailure = chrome.retryTurnId === entry.turnId && chrome.latestTurnId === entry.turnId
  const onSignIn = has('sign_in') && latestFailure ? chrome.onSignIn : undefined
  // A config file the CLI could not read opens on the chat's own machine: as
  // it is for a chat of the window's own Studio, and an SSH machine's or a WSL
  // distribution's by the spelling the file pane asks that machine by
  // (`chatFileToOpen`). Never as a path of this disk for another machine's
  // chat, which could open a same-named file here; a paired desktop's card
  // names the path.
  const linkContext = useConversationLinkContext()
  const reach = useShellReach()
  const route = useConversationTransport().environment.route
  const filePath = entry.failure?.path
  const fileHere = has('open_file') && filePath ? chatFileToOpen(filePath, reach, route) : null
  const onOpenFile =
    fileHere && linkContext
      ? () =>
          openFileSurface({
            workspaceId: linkContext.workspaceId,
            path: fileHere,
            name: fileHere.split(/[\\/]/).pop() ?? fileHere,
            // The editor window's tree, on the same machine as the file.
            rootPath: (linkContext.cwd && chatFileToOpen(linkContext.cwd, reach, route)) || undefined,
          })
      : undefined
  const detailsId = useId()
  const kept = words.messageIsKept
  // Where Studio cannot open the sign-in itself, the copy names the command of
  // the CLI this chat drives, set as code so it reads as something to type.
  // A provider with no known command is told to sign in, not given another
  // CLI's command that would do nothing for it.
  const command = chrome.cli ? CLI_SIGN_IN_COMMAND[chrome.cli] : undefined
  const message: React.ReactNode =
    presented.kind !== 'auth_expired' ? (
      `${presented.sentence} ${kept}`
    ) : command ? (
      <>
        {words.signInFailedRunCommand(
          <code
            key="command"
            className="rounded-xs border border-[color:var(--border-subtle)] bg-[color:var(--bg-active)] px-[0.3em] py-[0.05em] font-mono text-[0.9em] text-[color:var(--text-strong)] box-decoration-clone"
          >
            {command}
          </code>,
        )}
        {kept}
      </>
    ) : (
      `${words.signInFailedSignInTo(chrome.assistantName)} ${kept}`
    )
  const signIn = () => {
    if (!onSignIn || signingIn) return
    setSigningIn(true)
    void onSignIn().finally(() => setSigningIn(false))
  }
  const detailsToggle = detail ? (
    <LinkButton
      ink="quiet"
      aria-expanded={showDetails}
      aria-controls={showDetails ? detailsId : undefined}
      onClick={() => setShowDetails((value) => !value)}
      className="ml-auto"
    >
      {showDetails
        ? appCopy.panels.agentChat.timelineRows.hideDetails
        : appCopy.panels.agentChat.timelineRows.showDetails}
    </LinkButton>
  ) : null
  const details =
    showDetails && detail ? (
      // The provider's own words are what a bug report or a search needs,
      // so they copy whole in one press rather than by drag-selecting a
      // wrapped block.
      <div id={detailsId} className="relative mt-2.5">
        <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-sm border border-[color:var(--border-subtle)] bg-[color:var(--terminal-bg)] py-2 pl-3 pr-8 font-mono text-micro leading-[1.6] text-[color:var(--text-subtle)]">
          {detail}
        </pre>
        {/* Placed by its own box: the glyph's wrapper is positioned relative. */}
        <div className="absolute right-1 top-1">
          <CopyGlyphButton size="xs" label={words.copyErrorDetails} text={detail} />
        </div>
      </div>
    ) : null
  const retryable = chrome.retryTurnId === entry.turnId
  // An agent that is not signed in shows its sign-in button in place of the
  // failure, with nothing around it. The message that failed is sent again
  // once a sign-in with no terminal has finished. A sign-in in a terminal
  // cannot be heard finishing, so Retry stays beside it.
  const signInFlow =
    presented.kind === 'auth_expired' && has('sign_in') && latestFailure ? chrome.signInFlow : undefined
  if (signInFlow || (presented.kind === 'auth_expired' && onSignIn)) {
    return (
      <div data-copy-exclude="" className="mt-1 max-w-[68ch]">
        <div className="flex items-start gap-2">
          {signInFlow ? (
            <ChatSignIn flow={signInFlow} onSignedIn={() => chrome.retryAfterSignIn?.(entry.turnId)} />
          ) : (
            <div className="mt-1 flex items-center gap-2">
              <OutlineButton size="sm" onClick={signIn} disabled={signingIn}>
                {words.signInTo(chrome.signInName ?? chrome.assistantName)}
              </OutlineButton>
              {retryable ? (
                <OutlineButton size="sm" onClick={chrome.onRetry} disabled={chrome.retryDisabled}>
                  {words.retry}
                </OutlineButton>
              ) : null}
            </div>
          )}
          {detailsToggle ? <div className="mt-1.5 ml-auto">{detailsToggle}</div> : null}
        </div>
        {details}
      </div>
    )
  }
  const settingsAction =
    chrome.onOpenAgentSettings && (has('update_cli') || has('install_cli') || has('open_settings:agents'))
      ? has('update_cli')
        ? words.updateInSettings
        : has('install_cli')
          ? words.installInSettings
          : words.openAgentSettings
      : null
  return (
    <div
      data-copy-exclude=""
      className="mt-1 max-w-[68ch] rounded-sm border border-[color:var(--border-default)] bg-[color:var(--bg-surface)] px-4 py-3"
    >
      <div className="flex items-center gap-2 text-body font-semibold text-[color:var(--text-strong)]">
        <LifecycleGlyph state="failed" label={words.turnFailed} />
        {presented.title}
      </div>
      <p className="mb-2.5 mt-1 text-body leading-[1.55] text-[color:var(--text-muted)]">{message}</p>
      <div className="flex items-center gap-2">
        {presented.kind === 'permission_folder' && chrome.onOpenPrivacySettings ? (
          <OutlineButton size="sm" onClick={chrome.onOpenPrivacySettings}>
            {words.openPrivacySettings}
          </OutlineButton>
        ) : null}
        {onSignIn ? (
          <OutlineButton size="sm" onClick={signIn} disabled={signingIn}>
            {words.signIn}
          </OutlineButton>
        ) : null}
        {settingsAction ? (
          <OutlineButton size="sm" onClick={chrome.onOpenAgentSettings}>
            {settingsAction}
          </OutlineButton>
        ) : null}
        {onOpenFile ? (
          <OutlineButton size="sm" onClick={onOpenFile}>
            {words.openTheFile}
          </OutlineButton>
        ) : null}
        {has('compact') && chrome.onCompact ? (
          <OutlineButton size="sm" onClick={chrome.onCompact} disabled={chrome.retryDisabled}>
            {words.compact}
          </OutlineButton>
        ) : null}
        {retryable ? (
          <OutlineButton size="sm" onClick={chrome.onRetry} disabled={chrome.retryDisabled}>
            {words.retry}
          </OutlineButton>
        ) : null}
        {detailsToggle}
      </div>
      {details}
    </div>
  )
}

// The turn's decision records, in the order they were answered. Spacing is the
// caller's (a turn block sits them above its prose; an orphan run stands alone).
export function ResolvedDecisions({ rows, className }: { rows: ConversationDecisionRow[]; className?: string }) {
  if (rows.length === 0) return null
  // How the turn got its answer, not what it said: out of a copied transcript,
  // as it is out of the reply's own copy.
  return (
    <div data-copy-exclude="" className={`flex flex-col gap-2 ${className ?? ''}`}>
      {rows.map((row) =>
        row.kind === 'decision' ? (
          <ResolvedDecisionRow key={row.id} entry={row.entry} />
        ) : (
          <ResolvedDecisionGroupRow key={row.id} row={row} />
        ),
      )}
    </div>
  )
}

// A batch answered in one go is one line — the outcome and the count — over the
// same quote rail as a single decision, expandable to the individual requests.
export function ResolvedDecisionGroupRow({
  row,
}: {
  row: Extract<ConversationDecisionRow, { kind: 'decisionGroup' }>
}) {
  const [expanded, setExpanded] = useState(false)
  return (
    <div className="max-w-[68ch] border-l-2 border-[color:var(--border-default)] py-0.5 pl-4">
      <GhostButton
        size="inline"
        tone="strong"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
        className="text-body"
      >
        <ChevronRightGlyph
          className={`icon-xs text-[color:var(--text-subtle)] transition-transform ${expanded ? 'rotate-90' : ''}`}
        />
        {row.status === 'approved' ? (
          <CheckGlyph className="icon-xs shrink-0 text-[color:var(--accent-primary)]" />
        ) : row.status === 'denied' ? (
          <CrossGlyph className="icon-xs shrink-0 text-[color:var(--tone-error)]" />
        ) : null}
        {row.label}
      </GhostButton>
      {expanded ? (
        <ul className="mt-1 flex flex-col gap-0.5 pl-1">
          {row.entries.map((entry) => {
            const object = toolObject({ name: entry.action ?? '', summary: entry.summary })
            return (
              <li key={entry.requestId} className="flex items-baseline gap-2 text-meta leading-5">
                {entry.action ? (
                  <span className="shrink-0 font-medium text-[color:var(--text-default)]">{entry.action}</span>
                ) : null}
                <TruncatedText
                  as="span"
                  text={object || entry.summary}
                  className="min-w-0 font-mono text-meta text-[color:var(--text-muted)]"
                />
              </li>
            )
          })}
        </ul>
      ) : null}
    </div>
  )
}

// Resolved requests stay in the transcript as quote-style decision records —
// the question muted, the chosen answer strong with an accent check.
export function ResolvedDecisionRow({ entry }: { entry: Extract<TranscriptEntry, { kind: 'approval' }> }) {
  const answerLine = (text: string, good: boolean): React.ReactNode => (
    <div className="mt-0.5 flex items-center gap-1.5 text-body font-medium text-[color:var(--text-strong)]">
      {good ? (
        <CheckGlyph className="icon-xs shrink-0 text-[color:var(--accent-primary)]" />
      ) : (
        <CrossGlyph
          className="icon-xs shrink-0 text-[color:var(--tone-error)]"
          label={appCopy.panels.agentChat.timelineRows.denied}
        />
      )}
      {text}
    </div>
  )
  // A plan card spans the conversation column like a reply does; the reading
  // measure is for the one-line records, and a plan held to it sat in the left
  // half of a wide chat.
  const measure = entry.requestKind === 'plan' && entry.plan?.trim() ? '' : 'max-w-[68ch] '
  return (
    <div className={`${measure}border-l-2 border-[color:var(--border-default)] py-0.5 pl-4`}>
      {entry.requestKind === 'question' && entry.questions?.length ? (
        <div className="space-y-2">
          {entry.questions.map((question) => {
            const answer = entry.answers?.[question.question]
            return (
              <div key={question.question}>
                <div className="text-meta leading-5 text-[color:var(--text-muted)]">{question.question}</div>
                {entry.status === 'approved' && answer ? (
                  answerLine(answer, true)
                ) : entry.status === 'denied' ? (
                  <div className="mt-0.5 text-meta italic text-[color:var(--text-subtle)]">
                    {appCopy.panels.agentChat.timelineRows.dismissedWithoutAnswering}
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>
      ) : (
        <div>
          {entry.requestKind === 'plan' && entry.plan?.trim() ? (
            <ResolvedPlanCard
              plan={entry.plan}
              planFilePath={entry.planFilePath}
              findSegment={chatFindSegmentKey.plan(entry.requestId)}
            />
          ) : (
            <div className="text-meta leading-5 text-[color:var(--text-muted)]">
              {entry.requestKind === 'plan' ? appCopy.panels.agentChat.timelineRows.proposedAPlan : entry.summary}
            </div>
          )}
          {entry.status === 'approved' ? (
            answerLine(
              entry.autoApproved
                ? appCopy.panels.agentChat.timelineRows.autoApproved(entry.ruleLabel)
                : entry.requestKind === 'plan'
                  ? appCopy.panels.agentChat.timelineRows.planApproved
                  : appCopy.panels.agentChat.timelineRows.approved,
              true,
            )
          ) : entry.status === 'denied' ? (
            answerLine(
              entry.requestKind === 'plan'
                ? appCopy.panels.agentChat.timelineRows.sentBackForMorePlanning
                : appCopy.panels.agentChat.timelineRows.denied,
              false,
            )
          ) : (
            <div className="mt-0.5 text-meta italic text-[color:var(--text-subtle)]">
              {appCopy.panels.agentChat.timelineRows.cancelledWithTheTurn}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// Live status line while a turn streams: the latest step verb shimmers quietly
// (plain muted text under prefers-reduced-motion).
export function WorkingTimelineRow({
  row,
  details,
}: {
  row: Extract<ConversationTimelineRow, { kind: 'working' }>
  /**
   * What the line is waiting on, folded under it: a New chat's setup (its
   * worktree, the install, the agent starting), there for whoever asks and
   * out of the way of everyone else.
   */
  details?: React.ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const detailsId = useId()
  useLiveRowMotion(ref, true)
  const openSubagents = useOpenSubagentsPanel()
  // Only ever the agent's thinking: what it said between its steps is in the
  // turn above, in its own words.
  const thought = row.latestThought
  return (
    <div ref={ref} data-working-line="" className="pb-2 pl-0.5 text-meta text-[color:var(--text-muted)]">
      <div className="flex items-baseline gap-2">
        <span className="chat-shimmer font-medium">
          {row.label}
          {/* The shimmer's bright band: a masked copy of the label (index.css). */}
          <span className="chat-shimmer__glint" aria-hidden="true">
            <span className="chat-shimmer__band" data-text={row.label} />
          </span>
        </span>
        {row.startedAt !== undefined ? <LiveElapsed startedAt={row.startedAt} /> : null}
        {details ? (
          <GhostButton
            size="inline"
            tone="subtle"
            aria-expanded={detailsOpen}
            aria-controls={detailsId}
            aria-label={
              detailsOpen
                ? appCopy.panels.agentChat.timelineRows.hideWhatItIsDoing
                : appCopy.panels.agentChat.timelineRows.showWhatItIsDoing
            }
            onClick={() => setDetailsOpen((open) => !open)}
            className="group/fold self-center"
          >
            <ChevronRightGlyph
              className={`icon-xs shrink-0 text-[color:var(--text-disabled)] transition-transform group-hover/fold:text-[color:var(--text-subtle)] ${detailsOpen ? 'rotate-90' : ''}`}
            />
          </GhostButton>
        ) : null}
        {row.agents && openSubagents ? (
          <LinkButton ink="quiet" onClick={openSubagents}>
            {appCopy.panels.agentChat.timelineRows.seeSubagents}
          </LinkButton>
        ) : null}
      </div>
      {/* Why, under what: the agent's latest thought while its steps are
          folded away. One line, quieter than the label, and never the reply,
          which is on screen by the time the label says "Replying". */}
      {thought ? (
        <div
          className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[color:var(--text-subtle)]"
          data-latest-thought=""
        >
          <span className="flex shrink-0 text-[color:var(--text-disabled)]">
            <ThoughtGlyph />
          </span>
          <span className="min-w-0 truncate">{thought}</span>
        </div>
      ) : null}
      {details ? (
        <div id={detailsId} hidden={!detailsOpen} className="mt-1" data-working-details="">
          {detailsOpen ? details : null}
        </div>
      ) : null}
    </div>
  )
}

// Words drawn among steps: a turn's prose between its tools, or what an agent
// said between its own. Where they carry when they were said, the time rests
// under them and shows on hover or focus, as a message's does.
export function TimedProse({
  text,
  at,
  className = 'mb-2 min-w-0',
  quoteSource,
}: {
  text: string
  at?: number
  className?: string
  // The turn a passage quoted out of it belongs to.
  quoteSource?: string
}) {
  const quote = quoteSource === undefined ? {} : { [QUOTE_SOURCE_ATTRIBUTE]: quoteSource }
  if (at === undefined)
    return (
      <div className={className} {...quote}>
        <ConversationMarkdown text={text} />
      </div>
    )
  return (
    <div className={`group/conversation ${className}`} {...quote}>
      <ConversationMarkdown text={text} />
      <div className="mt-0.5 flex">
        <MessageTimestamp at={at} />
      </div>
    </div>
  )
}

export function MessageTimestamp({ at }: { at?: number }) {
  // Re-rendered when the Clock setting changes, which the stamp is written in.
  useClockFormat()
  if (at === undefined || !Number.isFinite(at)) return null
  const date = new Date(at)
  if (!Number.isFinite(date.getTime())) return null
  // Muted clears AA at this size in every theme. Opacity reserves the same
  // slot before hover/focus, so revealing the timestamp cannot shift a row.
  // Not a tab stop of its own: it is read, not operated, and it shows as soon
  // as focus lands on anything in the message. The tooltip is the full local
  // date and time, the reading a person checking "when was this" wants; a
  // screen reader, which cannot hover, is read that full reading in place of
  // the short one as it passes the row.
  const full = formatMessageDateTime(at)
  return (
    <Tooltip content={full}>
      <time
        dateTime={date.toISOString()}
        className={`shrink-0 whitespace-nowrap text-micro tabular-nums text-[color:var(--text-muted)] ${MESSAGE_ACTION_REVEAL}`}
      >
        <span aria-hidden="true">{formatMessageTime(at)}</span>
        <span className="sr-only">{full}</span>
      </time>
    </Tooltip>
  )
}

// Stops this agent alone; the chat and its turn go on. Shown beside a lane or
// on an agent's card while the agent runs, and held as stopping once asked.
// It goes with the agent's end, which is how a stop shows that it worked: the
// agent reports itself stopped. A stop the chat refused (said where the chat
// says any refusal) offers it again.
export function StopAgentButton({
  laneId,
  stop,
  size = 'xs',
}: {
  laneId: string
  stop: (laneId: string) => Promise<boolean>
  /** `md` in an agent's own box, the size a chat's Stop is there; `sm` on a row of the Subagents list. */
  size?: 'xs' | 'sm' | 'md'
}) {
  const [stopping, setStopping] = useState(false)
  return (
    <Tooltip
      content={
        stopping
          ? appCopy.panels.agentChat.timelineRows.stoppingThisAgent
          : appCopy.panels.agentChat.timelineRows.stopThisAgent
      }
    >
      <IconButton
        size={size}
        aria-label={
          stopping
            ? appCopy.panels.agentChat.timelineRows.stoppingThisAgent2
            : appCopy.panels.agentChat.timelineRows.stopThisAgent
        }
        busy={stopping}
        disabled={stopping}
        className="shrink-0"
        onClick={() => {
          setStopping(true)
          void stop(laneId).then((asked) => {
            if (!asked) setStopping(false)
          })
        }}
      >
        <StopGlyph className={size === 'xs' ? 'icon-xs' : 'icon-sm'} />
      </IconButton>
    </Tooltip>
  )
}

// A window with its side pane drawn in: open this beside the chat.
function OpenInPaneGlyph() {
  return (
    <svg className="icon-xs" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <rect x="1.5" y="2" width="9" height="8" rx="1.5" stroke="currentColor" strokeWidth="1.2" />
      <path d="M7 2v8" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  )
}

// The denied twin of CheckGlyph: an answer that was no, in the error ink.
export function CrossGlyph({ className, label }: { className?: string; label?: string }) {
  const a11y = label ? ({ role: 'img', 'aria-label': label } as const) : ({ 'aria-hidden': true } as const)
  return (
    <svg className={className} viewBox="0 0 12 12" fill="none" {...a11y}>
      <path d="M3.5 3.5l5 5M8.5 3.5l-5 5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}

export function CheckGlyph({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path
        d="M2.5 6.5L5 9l4.5-5.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
