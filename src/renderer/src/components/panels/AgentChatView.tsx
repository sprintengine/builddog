// AgentChatView — the chat runtime surface for conversation-backed standard
// agents (T6). It renders canonical ConversationEvents from the main runtime
// over the window's Studio protocol client, and drives the session
// lifecycle: start, send a turn, stream assistant output, approve/deny tool
// requests, interrupt, stop, and retry. It deliberately has no terminal
// emulator dependency and no landing/hero — the first screen is the usable
// composer.
//
// `projectConversation` is a pure, DOM-free fold of the event stream plus the
// locally tracked user turns into an ordered transcript. It is unit-tested by
// AgentChatView.test.ts so the streaming/approval/interrupt/failure states have
// node-level coverage without rendering.

import { paneSpellingOf } from '../../../../shared/machine-spelling'
import { withoutStudioNoticePrefix } from '../../../../shared/studio-notice'
import { limitResetSendAt } from '../../../../shared/scheduled-messages'
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { primaryPullRequest, type BranchPullRequest } from '../../../../shared/git/pull-request'
import type { StudioLocalServer } from '../../../../../packages/studio-protocol/src/public'
import {
  LegendList,
  type LegendListRef,
  type NativeSyntheticEvent,
  type NativeScrollEvent,
} from '@legendapp/list/react'

import type {
  ConversationBackgroundTask,
  ConversationApprovalDecision,
  ConversationCliRuntimeOverrides,
  ConversationImageAttachment,
  ConversationSessionSummary,
  ConversationMcpServerAction,
} from '../../../../shared/conversation-runtime'
import type { MeshQueuedMessage } from '../../../../shared/tailnet-mesh'
import { apiKeyBillingNotice } from '../../../../shared/conversation/apiKeySource'
import { ApiBillingTrayRow } from './agentChat/apiBillingNotice'
import { PromptCacheComposerNotice } from './agentChat/promptCacheNotice'
import { lendChatMcpReach } from './agentChat/chatMcpReach'
import { useChatCompactsByItself } from '../workspace/chatAutoCompact'
import type { ConversationProviderListEntry, ConversationProviderModel } from '../../../../shared/plugin-manifest'
import type { CliPermissionPreset } from '../../../../shared/workspace'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { workspaceSyncClient } from '../../store/workspaceSyncClient'
import { ScheduleGlyph } from '../AppIcons'
import { copySelectionAsMarkdown } from '../../utils/selectionToMarkdown'
import {
  getEffectiveKeybindingLabel,
  getEffectiveKeybindings,
  platformKeybindingsFromApiPlatform,
} from '../../commands/effectiveKeybindings'
import { keydownMatchesKeybindings } from '../../commands/commandDispatcher'
import { runAppCommand } from '../../commands/appCommandRunner'
import { showToast } from '../../store/toastStore'
import { renderKeybinding } from '../../commands/keybindings'
import { publishDiagnosticSync } from '../../utils/diagnostics'
import { ensureChatWorktree } from '../../utils/chatWorktreeRestore'
import {
  dataTransferHasDroppableFiles,
  pastedImagePaths,
  pathsForPathlessFiles,
  quotePromptPath,
  readPastedImagePaths,
  sortDroppedFiles,
  sortFiles,
  sortPaste,
  type DroppedFiles,
} from '../../utils/imageFileTransfer'
import { isHeldTabFile } from '../../utils/heldTabFiles'
import { attachedFileName, attachedFilesOf, chatRunsHere } from '../../utils/attachedFiles'
import { ComposerAttachmentStrip } from './ComposerAttachmentStrip'
import {
  COMPOSER_SURFACE_CLASS,
  SendGlyph,
  SendButton,
  FOCUS_RING_INSET_CLASS,
  FOCUS_RING_WITHIN_EDITOR_CLASS,
  HiddenFileInput,
  InlineNotice,
  OutlineButton,
  Spinner,
  useWorkspaceSkills,
  TruncatedText,
} from '../ui'
import type { WorkspaceSkill } from '../../../../shared/electron-api'
import {
  CONVERSATION_DEFAULT_MODEL_ID,
  cliForConversationProvider,
  conversationProviderForCli,
} from '../../../../shared/conversation-harness'
import { isLooserCliPermissionPreset, parseCliPermissionPreset } from '../../../../shared/cli-permission-preset'
import { parseCliPermissionModeId } from '../../../../shared/cli-permission-mode'
import { pickRandomAgentName } from '../../../../shared/agent-names'
import {
  agentEffortsEngineOption,
  agentModelsEngineOption,
  lockedChatEngineOption,
  isModelDerivedChatName,
} from './agentChat/chatEngine'
import {
  isConversationReasoningEffortId,
  parseConversationWireModelOptions,
  type ConversationWireModelOption,
  latestConversationTransfer,
} from '../../../../../packages/conversation-protocol/src/public'
import { fitEffort, modelEfforts, pickedModelTraits, speedForModel } from '../../../../shared/chat-model-traits'
import { EnginePickerChip } from '../workspace/agentComposer/enginePicker'
import { newChatAgentStarted } from '../workspace/agentComposer/recentSetups'
import type { CliRuntimeOption } from '../ui/CliModelPicker'
import { chatRuntimeOptions } from '../ui/cliRuntimeCatalog'
import {
  PermissionFooter,
  usePermissionMenuShortcut,
  usePermissionModeOptions,
} from '../workspace/agentComposer/spawnFooter'
import { labelForCliRuntime } from '../workspace/newWorkspace/cliRuntimeOptions'
import {
  PRESET_CHIP_LABEL,
  agentPermissionChipLabel,
  selectedPermissionOption,
} from '../workspace/agentComposer/agentSpawnShared'
import {
  localAgentModelScope,
  useAgentReportedModels,
  withAgentReportedModels,
} from '../workspace/agentComposer/agentReportedModels'
import { policyAllows } from '../../../../shared/policy/policy-limits'
import { useMachineManagedPolicy } from '../../studio/machineManagedPolicy'
import { schedulesRefusalOf } from '../../studio/schedulesPolicy'
import { useAgentCliCatalogOptions, useLaunchableCliOptions } from '../workspace/agentComposer/useAgentComposer'
import { conversationCliRuntimesFor } from '../workspace/newWorkspace/cliRuntimeOptions'
import {
  parseStoredAttachments,
  readString,
  type TranscriptEntry,
  type UserTurn,
} from './agentChat/conversationProjection'
import { rememberSentAttachment } from './agentChat/storedAttachments'
import { deriveConversationTimelineRows } from './agentChat/conversationTimeline'
import {
  LOST_REQUEST,
  sendRecoveringSession,
  sessionWasLost,
  settleLostSession,
  steerRecoveringSession,
  turnWasLost,
} from './agentChat/sessionRecovery'
import {
  createConversationProjectionState,
  syncConversationProjection,
} from './agentChat/incrementalConversationProjection'
import { ConversationLinkProvider } from './agentChat/conversationLinks'
import { pastedChatReference } from './agentChat/pastedChatLink'
import { useChatEditorShown } from './agentChat/chatEditorShown'
import { SubagentStopProvider, SubagentTypesProvider } from './agentChat/subagentStatus'
import { usePublishChatWorkflows, useOpenWorkflowBoard } from './agentChat/workflowBoard'
import { PluginOfferChatProvider, type PluginOfferChat } from './agentChat/pluginOffer/PluginOfferCard'
import {
  recalledConversationScroll,
  rememberConversationScroll,
  setConversationDisclosures,
} from './agentChat/conversationViewState'
import { giveChatItsPlace } from '../workspace/pane/chatSide'
import {
  openSubagentView,
  uncoverChat,
  useSubagentDepth,
  useSubagentStackScope,
  useThreadLeft,
} from './agentChat/subagentViewStack'
import { chatResumesInTerminal, resumeChatInTerminal } from './agentChat/resumeInTerminal'
import { isClippedEvent, useConversationSession } from './agentChat/useConversationSession'
import { useListedBackgroundAgents, useListedSession } from './agentChat/useListedSession'
import { useChatViewActive } from './agentChat/chatViewActivity'
import { useShownAgain } from './agentChat/useShownAgain'
import { prefersReducedMotion } from './agentChat/reducedMotion'
import {
  ConversationTransportProvider,
  SameMachineTransportProvider,
  readOnlyConversationTransport,
  useConversationTransport,
} from './agentChat/conversationTransport'
import { useEnvironmentConversationTransport } from './agentChat/environmentChat'
import { useListedChat, type ListedChatInput } from './agentChat/listedChat'
import type { ConversationSubagentPlace } from '../../../../../packages/conversation-protocol/src/public'
import type { MeshSubagent } from '../../../../shared/tailnet-mesh'
import { chatHostIdOf, type PaneChat } from './agentChat/paneChat'
import { parseEnvironmentRoute } from '../../../../../packages/studio-protocol/src/environment'
import { remoteProjectName } from '../workspace/sidebar/folderGroups'
import { ChatViewErrorBoundary } from './agentChat/ChatViewErrorBoundary'
import type { ChatCommandSource } from './agentChat/chatServices'
import { ChatSignIn } from './agentChat/ChatSignIn'
import {
  SignInOffer,
  subagentSignInOffer,
  subagentSignInPlaces,
  ChatSubagentsProvider,
} from './agentChat/SubagentSignIn'
import { useChatSignIn } from './agentChat/useChatSignIn'
import { useLocalChatBinding, type ChatBinding } from './agentChat/chatBinding'
import { latestReplyTurnId } from './agentChat/turnFolds'
import { useComposerDraft, type ComposerDraftMetadata } from './agentChat/useComposerDraft'
import { useChatAddress } from './agentChat/chatMemory'
import { chatMemoryKey } from './agentChat/chatMemoryKeys'
import { useComposerRecall } from './agentChat/composerRecall'
import { isLongPaste, PASTED_TEXT_NAME } from '../../../../shared/long-paste'
import { ComposerField, type ComposerFieldHandle, type ComposerKeyEvent } from './agentChat/ComposerField'
import { ChatDog } from '../dog/ChatDog'
import { useResidentChat } from '../residents/residentChat'
import { ComposerContextChips, SkillContextChip, useComposerContextPicker } from './agentChat/composerContextPicker'
import { useChatMcpAction } from './agentChat/mcpSignIn'
import { useRemoteExtensions } from '../workspace/agentComposer/SkillsAndMcpsPicker'
import { CATALOGUE_VIEWS } from '../workspace/globalSurface/extensions/extensionsSurfaceTarget'
import { ComposerPlusMenu, type ComposerPlusMenuHandle } from '../workspace/agentComposer/ComposerPlusMenu'
import { useKnowledgeBase } from '../workspace/agentComposer/KnowledgeBaseMenu'
import { WINDOW_STUDIO_ROUTE } from '../../studio/environmentStudio'
import { useChatContainerInUse } from '../../studio/chatContainers'
import {
  CreatePullRequestDialogHost,
  useCreatePullRequestFlow,
  useCreatePullRequestState,
} from './agentChat/createPullRequest'
import { conversationContextReading } from './agentChat/contextReading'
import { ContextComposerButton, type ContextBreakdownSource } from './agentChat/ContextBreakdown'
import { useConversationStripFacts } from './agentChat/conversationStripFacts'
import { usePublishChatChanges } from './agentChat/chatActivityStore'
import { SubagentWork } from './agentChat/subagentWork'
import { usePublishChatPanelFacts } from './agentChat/chatPanelStore'
import { localServerShareOf, type LocalServersElsewhere } from '../workspace/LocalServersMenu'
import { shortMachineName } from '../remote/machineRowModel'
import { machineNameOf } from '../../../../shared/machine-identity'
import { UsageLimitsComposerButton } from './agentChat/usageLimits'
import { HostUsageLimitNoticeRow } from './agentChat/usageLimitResume'
import { type ScheduledMessageView } from './agentChat/scheduledMessages'
import { WINDOW_STUDIO_NAME } from './agentChat/chatServerHeld'
import { chatFileToOpen, useShellReach } from './agentChat/shellReach'
import { SendTimeTag, type SendAtLimitReset } from '../workspace/agentComposer/schedule/SendTimeEditor'
import { defaultSendAt, sendTimeWords } from '../workspace/agentComposer/schedule/sendTime'
import type { ScheduleMenuModel } from '../workspace/agentComposer/schedule/ScheduleMenu'
import { localTimeZone } from '../workspace/agentComposer/schedule/scheduleEditor'
import { selectUsageLimitSnapshot, usageLimitProviderOf } from '../../store/usageLimitsStore'
import { agentOwnedCommandNames, studioAppCommands, useConversationCommands } from './agentChat/useConversationCommands'
import { agentEffortCommand, composerAppCommand } from './agentChat/composerAppCommands'
import { commandInsertText } from './agentChat/slashCommandMenu'
import { isProjectsAgent, ProjectAroundProvider, useChatProject, useProjectAround } from '../projects/projectsModel'
import { CHAT_COMPOSER_PLACEHOLDER } from '../workspace/agentComposer/composerPlaceholder'
import {
  detectComposerTrigger,
  tokenOpensMessage,
  type ComposerTrigger,
} from '../../../../shared/conversation/composerTrigger'
import { useConversationSearchJump } from './agentChat/conversationSearchJump'
import { MAX_DRAFT_CHARS } from './agentChat/draftStore'
import { useTurnNavigation } from './agentChat/turnNavigation'
import { TimelineMinimap } from './agentChat/TimelineMinimap'
import { TranscriptJumpToLatest } from './agentChat/TranscriptJumpToLatest'
import { insertQuoteIntoDraft, quoteSelectionInto } from './agentChat/quoteSelection'
import { QuoteSelectionBox, type QuoteBoxHandle, type WordsToQuote } from './agentChat/quoteBox'
import {
  commentedPictures,
  defangQuoteSyntax,
  isMarkedCopy,
  normaliseLineBreaks,
  pageQuoteAsMarkdown,
  quoteAsMarkdown,
} from '../../../../shared/chat-quotes'
import { openUrlInPane } from '../workspace/pane/browser/openInPane'
import { sayQuoteTooLong, useChatQuotes } from './agentChat/useChatQuotes'
import { useRingedPictures } from './agentChat/useRingedPictures'
import { findArtifactPicture } from './agentChat/artifacts/chatArtifacts'
import { ChatQuoteActionsProvider } from './agentChat/chatQuotes'
import { VisualCommentsProvider } from './agentChat/visualCommentStore'
import { ArtifactOwnerContext, lendToArtifacts, NoChatForArtifacts } from './agentChat/artifacts/openArtifact'
import {
  forwardPasteToComposer,
  isEditableElement,
  isOnScreen,
  shouldRedirectToComposer,
  typedCharacter,
} from './agentChat/typeToComposer'
import { pasteIntoComposer } from '../../utils/clipboardPasteBridge'

/** ⌘⌥⏎ in the composer: send, then New chat (see the registry). */
const SEND_AND_NEW_COMMAND = 'chat.sendAndNew'
const EDIT_LAST_QUEUED_COMMAND = 'chat.queued.editLast'

const selectionOf = ({ selectionStart, selectionEnd }: ComposerFieldHandle) => ({ selectionStart, selectionEnd })

/** System Settings on Privacy & Security › Files and Folders; says so when it would not open. */
function openMacosPrivacySettings(): void {
  void window.api
    .openExternal(MACOS_FILES_AND_FOLDERS_SETTINGS_URL)
    .then((result) => {
      if (!result.ok)
        showToast({
          tone: 'error',
          title: appCopy.panels.agentChatView.systemSettingsDidNotOpen,
          description: result.message,
        })
    })
    .catch((error: unknown) =>
      showToast({
        tone: 'error',
        title: appCopy.panels.agentChatView.systemSettingsDidNotOpen,
        description: errorMessage(error),
      }),
    )
}
import { errorMessage } from '../../../../shared/errors'
import { settleDisclosureResize, useStickToBottom } from './agentChat/useStickToBottom'
import {
  END_FOLLOW_TRIGGERS,
  FLOAT_CLEAR_BOTTOM_CLASS,
  sentMessageFallsInView,
  sentMessageRestOffset,
  useFloatClearance,
  FLOAT_OVER_FOOT_CLASS,
  rowsBesideDog,
  TRANSCRIPT_DOG_SIZE,
  TRANSCRIPT_FOOT,
  TRANSCRIPT_SCROLL_PADDING_CLASS,
  TranscriptDogRow,
  TranscriptFoot,
  TranscriptHead,
  transcriptHeadHeight,
} from './agentChat/transcriptEnds'
import { transcriptRowSizeClass } from './agentChat/transcriptRowSize'
import { ConversationRowFrame } from './agentChat/conversationRowFrame'
import {
  type ChatOpening,
  MAX_DIVIDER_PAGES,
  unreadDividerRowId,
  unseenFromTheTop,
  useChatOpening,
} from './agentChat/unreadDivider'
import { loadWholeConversation } from './agentChat/conversationReplay'
import { ConversationReplayView, type ConversationReplaySource } from './agentChat/conversationReplayView'
import { onChatReplayRequest, takeChatReplayRequest } from './agentChat/chatReplayRequests'
import { chatExportSupported, exportChatOrToast } from './agentChat/chatExport'
import type { ChatExportAction, ChatExportSource } from '../../../../shared/chat-export'
import { useConversationScrollRestore } from './agentChat/conversationScrollRestore'
import { useComposerSkillReader } from './agentChat/composerSkillReader'
import { nextConversationEffort, steppedConversationEffort } from './agentChat/conversationEffort'
import { copyToClipboardWithToast } from '../../utils/copyToClipboardWithToast'
import {
  ATTACHABLE_IMAGE_TYPES,
  MAX_ATTACHMENTS_PER_TURN,
  attachmentRejection,
  readImageAttachment,
} from './agentChat/imageAttachments'
import {
  askedInTranscript,
  ConversationPendingDock,
  orderedPendingRequests,
  shownPendingRequest,
  TranscriptQuestions,
  type ApprovalModeSwitch,
} from './agentChat/pendingDock'
import {
  studioSubagentsOf,
  SubagentStatusWords,
  useStudioSubagents,
  type StudioSubagent,
} from './agentChat/chatSubagents'
import { SubagentRequests } from './agentChat/subagentRequests'
import { useFollowProjectThreads, useProjectThreads, useThreadsElsewhere } from './agentChat/projectThreads'
import { useChatOfPlace, useKeepPlaceAwake } from './agentChat/threadPlaces'
import { lastPersonAt, projectThreadState } from '../../../../shared/conversation/projectThreads'
import { ProjectCounts, useProjectCounts } from './agentChat/projectCounts'
import {
  SubagentBlockedBar,
  SubagentChatHost,
  SubagentEndNotice,
  subagentFacts,
  SubagentGone,
  SubagentViewHeader,
  type SubagentChatLayer,
} from './agentChat/SubagentChatHost'
import { heldMessageCarries, QueuedMessageRows, queuedTurnSendNow } from './agentChat/queuedTurnBubble'
import { followUpSendPresentation, primaryClickModifier, resolveComposerDispatch } from './agentChat/followUpDispatch'
import { FollowUpSendButton } from './agentChat/FollowUpSendButton'
import { ComposerTray, ComposerTrayRow } from './agentChat/composerTray'
import { LastKnownBanner } from './agentChat/lastKnownBanner'
import { PROMPT_STASH_COMMAND, usePromptStash } from './agentChat/promptStashPicker'
import {
  ChatPillsRow,
  ChatPillsShowButton,
  useChatPillFacts,
  useChatPillsShown,
  type ChatPillScheduled,
} from './agentChat/chatPills'
import { ChatActionsCard, chatActionsMenuSection, type ChatActionsModel } from './agentChat/chatActions'
import { leadingSlashCommand, type ConversationCommand } from '../../../../shared/conversation/commands'
import {
  ChatSkillsCard,
  chatSkillEntries,
  rememberSkillUse,
  SkillsComposerButton,
  useSkillUses,
  type ChatSkillEntry,
} from './agentChat/chatSkills'
import { ChatMcpCard, McpComposerButton, useChatMcpServers } from './agentChat/chatMcp'
import { mcpServersReportedBy } from '../../../../../packages/conversation-timeline/src/public'
import {
  chatActionCommands,
  chatActionsOffered,
  chatCompacts,
  commandIntoDraft,
  contextUsedPercent,
  insertChatSkill,
  recentChatSkills,
} from '../../../../../packages/conversation-timeline/src/public'
import { useRemoteChat } from './agentChat/remoteChatRegistry'
import { WorktreeInstallTrayRow } from './agentChat/worktreeInstallRow'
import { StudioConnectionNotice } from './agentChat/studioConnectionNotice'
import { tellOfTurnFailure } from './agentChat/turnFailureNotices'
import { TimelineRow, type TimelineChrome } from './agentChat/timelineRows'
import { ChatTransferBar, useChatTransferRunning } from './agentChat/ChatTransferBar'
import { residentThreadRows } from './agentChat/residentThread'
import { ResidentThreadRow } from './agentChat/residentThreadRow'
import { UnreadDivider } from './agentChat/turnMeta'
import { editFromHereDraft, type EditFromHereDraft } from './agentChat/editFromHere'
import { forkChat, type ForkFromHereTarget } from './agentChat/forkFromHere'
import { takeForkedAttachments } from './agentChat/forkedAttachments'
import { SideQuestionDrawer, useSideQuestion, type SideQuestionApi } from './agentChat/sideQuestion'
import { ReadinessState, readinessLabel, type ChatReadiness } from './agentChat/chatStates'
import { PendingFirstMessage } from './agentChat/pendingFirstMessage'
import { withRequestedTurn, type RequestedTurnRowCache } from './agentChat/requestedTurnRow'
import { useEnvironmentMachineName } from '../../hooks/useMachineIdentity'
import { useEnvironmentAway } from '../../hooks/useEnvironmentReach'
import { useLasting } from '../../hooks/useLasting'
import {
  ComposerContextMenu,
  ComposerSendButton,
  ComposerStopButton,
  STOP_PRESS_GUARD_MS,
  type ComposerMenuState,
} from './agentChat/composerControls'
import { DictationButton } from './agentChat/dictation/DictationButton'
import { useSizeAttributes, type SizeAttributes } from '../../hooks/useSizeAttributes'
import { useAttachmentHold } from './agentChat/useAttachmentHold'
import { WaitingSendButton } from './agentChat/WaitingSendButton'
import { dictationUnsupportedReason } from './agentChat/dictation/dictationReach'
import {
  chatDictationHome,
  useDictation,
  type DictationBinding,
  type DictationSendAction,
} from './agentChat/dictation/useDictation'

import { clientSupports, hostPlatform } from '../../clientCapabilities'
import { MACOS_FILES_AND_FOLDERS_SETTINGS_URL } from '../../../../shared/conversation/macosPrivacyFolders'
import { useFileDropTarget } from '../../hooks/useFileDropTarget'
import { ComposerDropOverlay } from './agentChat/ComposerDropOverlay'

import {
  composerSendAction,
  draftAfterRetried,
  isConversationBusy,
  metadataAhead,
  moveQueuedTurn,
  QUEUED_BUSY_RETRIES,
  queueComposerDraft,
  queuedBusyRetryDelay,
  queuedDropNotice,
  restoreRefusedText,
  type PendingAction,
  type QueuedTurn,
} from './agentChat/composerQueue'
import {
  chatPermissionRefusals,
  isConversationModelLocked,
  resolvePermissionMode,
  resolvePermissionPreset,
} from './agentChat/chatPermissions'
import {
  MODEL_PICKER_TOGGLE_COMMAND,
  registerMountedChatView,
  SIDE_QUESTION_COMMAND,
  DICTATE_COMMAND,
  type ChatQuoteMemory,
  type MountedChatView,
} from './agentChat/mountedChatViews'
import { useChatFind, type ChatFind } from './agentChat/useChatFind'
import { FindBar } from '../find/FindBar'
import { ContextWindowNotice } from './agentChat/ContextWindowNotice'
import { buildModelGroups } from './agentChat/modelGroups'
import { agentDisplayTitle } from '../../../../shared/agent-state'
import { copy as appCopy } from '../../../../shared/copy'
import { customAgentCli } from '../../../../shared/custom-agents'
import { useServerClock } from '../../studio/serverClock'
import { isImeKey } from '../../utils/imeKey'
import { trimMessageText } from '../../../../shared/conversation/messageText'

// Said on the composer when a settled chat's worktree could not be checked out
// again; the toast that came with it says why (chatWorktreeRestore.ts).
const WORKTREE_NOT_BACK = appCopy.panels.agentChatView.couldntRestoreThisChatsWorktree

// What Retry sends when the failed turn answered news Studio brought the chat:
// the person asking the agent to carry on, in their own words, rather than the
// news repeated as though they were reporting it.
// not-copy: this is the message that Retry sends to the agent as its input, so it is a prompt.
const RETRY_AFTER_STUDIO_NOTICE = 'Continue.'
/** How long Stop says "Stopping…" for a turn that goes on, before it can be pressed again. */
const STOP_HEARD_MS = 8_000

// Stable empty-catalog reference: returned for any provider whose live catalog
// has not loaded so effects keyed on the derived list do not re-run each render.
const EMPTY_MODELS: ConversationProviderModel[] = []

// What a chat hands the skills picker for MCP servers: none — a chat reads
// skills only, and the picker is told not to list servers.
const NO_MCP_SERVERS: never[] = []
const NO_PULL_REQUESTS: readonly BranchPullRequest[] = []
const NO_LOCAL_SERVERS: readonly StudioLocalServer[] = []
const NO_BACKGROUND_TASKS: readonly ConversationBackgroundTask[] = []
const ignoreMcpServers = (): void => undefined

// ── Component ───────────────────────────────────────────────────────────────

type Props = {
  workspaceId: string
  agentId: string
}

// The bordered/rounded surface and focus ring live on the composer container;
// the field itself is transparent and borderless so it reads as one piece with
// the footer control row beneath it. The container wears
// FOCUS_RING_WITHIN_EDITOR_CLASS, so the indicator here is the product's one
// ring — it used to be an accent border swap, a second idiom.
// The field is `ComposerField`, an editor that draws the draft's markdown in
// place; its ground, ink, placeholder tier and type are its own, and the bounds
// are the caller's — the same pair the new-chat composer uses.
// The box's own padding (`px-5 pb-1 pt-4`, the New chat composer's) is on the
// field's wrapper, so the field draws none. One row to start — a running chat's
// box should not take the transcript's room for an empty prompt — growing with
// its content to a ceiling, then scrolling.
const COMPOSER_CLASS = 'max-h-[280px] min-h-[40px] w-full text-body'

// Below this width the composer's row of controls would wrap the send button
// onto a line of its own, so MCP and Skills drop their words and keep their
// glyphs.
const COMPOSER_TOOL_SIZES: SizeAttributes = { 'data-tight': ({ width }) => width < 560 }

// An error on the composer's line. Most are a sentence and nothing to redo — a
// refused image, a clipboard write, a search that lost its row. A send that did
// not go carries the send, so Retry repeats exactly that message and only
// appears when there is one to repeat.
type ComposerActionError = string | { message: string; retry: Omit<QueuedTurn, 'id'> }

// Whether two carets in the same text sit in the same trigger word, with the
// same part of it before the caret: the composer's menus show the same thing
// for both.
function sameComposerTrigger(a: ComposerTrigger | null, b: ComposerTrigger | null): boolean {
  if (!a || !b) return a === b
  return a.kind === b.kind && a.query === b.query && a.range.start === b.range.start && a.range.end === b.range.end
}

function composerErrorMessage(error: ComposerActionError | null): string | null {
  return typeof error === 'string' ? error : (error?.message ?? null)
}

const NO_SUBAGENTS: readonly StudioSubagent[] = []

/** How long the rows of a view that is shown again have to be measured before it follows its end with an animation. */
const SHOWN_SETTLES_MS = 600

// No mode of the CLI's own: what a chat whose runtime names none offers.
const NO_MODES: readonly string[] = []

/**
 * The one chat pane, for every chat by where it lives (`PaneChat`): this
 * computer's, an SSH machine's, a WSL distribution's and a paired desktop's.
 * It runs on the transport of the chat's environment. Its agents are read off
 * the record this window keeps of the chat, or, for a chat it keeps none of,
 * off its environment's list (`useListedChat`).
 */
export default function AgentChatView({ workspaceId, agentId, chat }: Props & { chat: PaneChat }) {
  const owner = useMemo(() => ({ workspaceId, rootAgentId: agentId, chat }), [workspaceId, agentId, chat])
  return (
    <ArtifactOwnerContext.Provider value={owner}>
      {chat.listed && chat.environment ? (
        <ListedChatView
          workspaceId={workspaceId}
          agentId={agentId}
          chat={{ ...chat, environment: chat.environment, listed: chat.listed }}
        />
      ) : (
        <RecordChatView workspaceId={workspaceId} agentId={agentId} environment={chat.environment} />
      )}
    </ArtifactOwnerContext.Provider>
  )
}

/**
 * Whether a chat pane waits for its machine to list the chat, rather than
 * saying it has no conversation: another machine's chat opened by its address
 * before this desktop keeps a record of it (an SSH machine's or a WSL
 * distribution's New chat a moment ago, until its copy arrives).
 */
export function waitsForItsList(input: { bound: boolean; machineName: string | null; kept: boolean }): boolean {
  return !input.bound && input.machineName !== null && !input.kept
}

/** A chat whose record this window keeps, over its environment's transport (this window's own Studio's for null). */
function RecordChatView({
  workspaceId,
  agentId,
  environment,
}: Props & { environment: PaneChat['environment'] }): React.JSX.Element {
  const transport = useEnvironmentConversationTransport(environment)
  const project = useChatProject({ environment, chatId: workspaceId })
  const view = (
    <ProjectAroundProvider value={project}>
      <RecordChat workspaceId={workspaceId} agentId={agentId} machineName={environment?.name ?? null} />
    </ProjectAroundProvider>
  )
  return transport ? <ConversationTransportProvider value={transport}>{view}</ConversationTransportProvider> : view
}

function RecordChat({ workspaceId, agentId, machineName }: Props & { machineName: string | null }) {
  const binding = useLocalChatBinding(workspaceId, agentId)
  // Another machine's chat opened by its address before this desktop's copy
  // of it is listed (a New chat there, a moment ago): waiting, not an error.
  const kept = useWorkspaceStore((state) => state.workspaces.some((workspace) => workspace.id === workspaceId))
  // A project's threads on other machines have no record here (threadPlaces.ts).
  const elsewhere = useThreadsElsewhere(workspaceId, agentId)
  if (waitsForItsList({ bound: binding !== null, machineName, kept }))
    return (
      <ChatShell>
        <p className="mx-3 my-2 text-meta text-[color:var(--text-muted)]" role="status">
          {appCopy.panels.agentChatView.waitingForMachineToList(machineName)}
        </p>
      </ChatShell>
    )
  if (!binding)
    return (
      <ChatShell>
        <NoChatForArtifacts workspaceId={workspaceId} agentId={agentId} />
        <InlineNotice noAction="nothing-helps" tone="error" className="mx-3 my-2">
          {appCopy.panels.agentChatView.thisAgentHasNoConversation}
        </InlineNotice>
      </ChatShell>
    )
  return (
    <SubagentChatHost
      workspaceId={workspaceId}
      rootAgentId={agentId}
      rootName={agentDisplayTitle(binding.agent, binding.workspace ? binding.workspace.name : binding.agent.name)}
      chatName={(id) => readAgentName(workspaceId, id) ?? elsewhere.find((row) => row.agentId === id)?.title}
      renderChat={(layer) => {
        const row = elsewhere.find((candidate) => candidate.agentId === layer.agentId)
        return row ? (
          <ListedSubagentChat workspaceId={workspaceId} row={row} parentChat={null} {...layer} />
        ) : (
          <LocalSubagentChat workspaceId={workspaceId} {...layer} />
        )
      }}
    >
      <ConversationChatBody
        key={`${workspaceId}:${agentId}`}
        workspaceId={workspaceId}
        agentId={agentId}
        chatId={workspaceId}
        binding={binding}
      />
    </SubagentChatHost>
  )
}

/** A chat this window keeps no record of, over its environment's transport, and its sub-agents there. */
function ListedChatView(input: ListedChatInput): React.JSX.Element {
  const { workspaceId, agentId, chat, subagent } = input
  const listed = useListedChat(input)
  const { machineName, subagents } = listed
  const project = useChatProject({ environment: chat.environment, chatId: chat.chatId })
  const chatKey = `${chat.environment.route}:${chat.chatId}:${agentId}`
  const view = (
    <ConversationTransportProvider value={listed.transport}>
      <ChatViewErrorBoundary chatKey={chatKey}>
        <ConversationChatBody
          key={chatKey}
          workspaceId={workspaceId}
          agentId={agentId}
          chatId={chat.chatId}
          binding={listed.binding}
        />
      </ChatViewErrorBoundary>
    </ConversationTransportProvider>
  )
  if (subagent) return view
  return (
    <ProjectAroundProvider value={project}>
      <SubagentChatHost
        workspaceId={workspaceId}
        rootAgentId={agentId}
        rootName={listed.displayTitle}
        chatName={(id) => subagents.find((row) => row.agentId === id)?.title}
        renderChat={(layer) => {
          const row = subagents.find((candidate) => candidate.agentId === layer.agentId)
          return row ? (
            <ListedSubagentChat workspaceId={workspaceId} row={row} parentChat={chat} {...layer} />
          ) : (
            <NestedSubagentChat workspaceId={workspaceId} {...layer}>
              <NoChatForArtifacts workspaceId={workspaceId} agentId={layer.agentId} />
              <SubagentGone
                words={appCopy.panels.agentChatView.noLongerListsThisSubagent(machineName)}
                onBack={layer.onBack}
              />
            </NestedSubagentChat>
          )
        }}
      >
        {view}
      </SubagentChatHost>
    </ProjectAroundProvider>
  )
}

/**
 * A sub-agent that this window keeps no record of, as a chat of its own in its
 * parent's place, under the row that its parent's machine lists it by. It is on
 * that machine, except a project's thread that runs elsewhere, whose row says
 * where. Both are read by their address over the window's own way there.
 */
function ListedSubagentChat({
  workspaceId,
  row,
  parentChat,
  agentId,
  parentAgentId,
  parentName,
  crumbs,
  kept,
  onCrumb,
  onGoToParent,
}: {
  workspaceId: string
  row: MeshSubagent
  /** The parent's chat; null for one on this window's own Studio, whose sub-agents there have records here. */
  parentChat: ListedChatInput['chat'] | null
} & SubagentChatLayer) {
  const { elsewhere } = row
  const placed = useChatOfPlace(elsewhere)
  // One that is not open lets its machine rest. What was read of it stays drawn.
  useKeepPlaceAwake(kept ? null : placed)
  const at = elsewhere ? placed : parentChat
  const [shown] = studioSubagentsOf([row])
  const runsOn = subagentFacts(cliForConversationProvider(row.providerId), row.modelId)
  return (
    <>
      <SubagentViewHeader
        chat={{ workspaceId, agentId }}
        crumbs={crumbs}
        name={row.title}
        facts={[runsOn, elsewhere?.machine].filter(Boolean).join(' · ')}
        status={shown ? <SubagentStatusWords subagent={shown} /> : undefined}
        onCrumb={onCrumb}
      />
      <SubagentEndNotice
        error={row.error ?? null}
        failure={row.failure}
        name={row.title}
        parentName={parentName}
        onOpenParent={onGoToParent}
      />
      <div className="min-h-0 flex-1">
        {at ? (
          <ListedChatView
            workspaceId={workspaceId}
            agentId={agentId}
            chat={{ ...at, listed: { ...at.listed, title: row.title } }}
            subagent={{ row, parentAgentId, parentName, onGoToParent }}
          />
        ) : elsewhere ? (
          <>
            <NoChatForArtifacts
              workspaceId={workspaceId}
              agentId={agentId}
              why={appCopy.panels.agentChat.artifacts.machineAway}
            />
            <ThreadOutOfReach row={row} place={elsewhere} />
          </>
        ) : null}
      </div>
    </>
  )
}

/** A project's thread whose chat this window cannot show: not made yet, or on a machine that it does not reach. */
function ThreadOutOfReach({ row, place }: { row: MeshSubagent; place: ConversationSubagentPlace }) {
  const words = appCopy.projects.thread
  return (
    <div
      role="status"
      data-thread-out-of-reach=""
      className="flex h-full flex-col items-center justify-center gap-1 p-6 text-center text-meta text-[color:var(--text-muted)]"
    >
      {place.chatId ? (
        <>
          <p className="max-w-[44ch] font-medium text-[color:var(--text-default)]">
            {words.onAMachineOutOfReach(place.machine)}
          </p>
          <p className="max-w-[44ch]">{words.openItThere(place.machine)}</p>
          <p className="max-w-[44ch]">{words.lastHeard(projectThreadState(row))}</p>
        </>
      ) : (
        <p>{projectThreadState(row)}</p>
      )}
    </div>
  )
}

/** A sub-agent of a sub-agent, which the chat drawn under it lists. `children` stands where none does. */
function NestedSubagentChat({
  children,
  ...layer
}: { workspaceId: string; children: React.ReactNode } & SubagentChatLayer) {
  const under = useRemoteChat(layer.workspaceId, layer.parentAgentId)
  const parent = under?.agentId === layer.parentAgentId ? under : null
  const row = parent?.subagents.find((candidate) => candidate.agentId === layer.agentId)
  if (!parent?.route || !row) return children
  return (
    <ListedSubagentChat
      row={row}
      parentChat={{
        environment: { route: parent.route, name: parent.machineName },
        chatId: parent.key.workspaceId,
        listed: {},
      }}
      {...layer}
    />
  )
}

function readAgentName(workspaceId: string, agentId: string): string | undefined {
  const workspace = useWorkspaceStore.getState().workspaces.find((entry) => entry.id === workspaceId)
  const agent = workspace?.agents[agentId]
  return agent ? agentDisplayTitle(agent, workspace.name) : undefined
}

/** A sub-agent Studio started, as a chat of its own in its parent's place. */
function LocalSubagentChat({
  workspaceId,
  agentId,
  parentAgentId,
  parentName,
  crumbs,
  active,
  kept,
  onCrumb,
  onBack,
  onGoToParent,
}: { workspaceId: string } & SubagentChatLayer) {
  const local = useLocalChatBinding(workspaceId, agentId)
  const subagents = useStudioSubagents(workspaceId, parentAgentId)
  const row = subagents.find((candidate) => candidate.id === agentId)
  const signedOut = row?.failure?.kind === 'auth_expired' ? row : undefined
  // A thread that waits for its turn has not been given its task, so a message now would start it without one.
  const blocked = row?.status === 'queued' ? appCopy.panels.agentChat.subagentChatHost.waitsForItsTurn : undefined
  const binding = useMemo(
    () => (local ? { ...local, subagent: { parentAgentId, parentName, onGoToParent, signedOut, blocked } } : null),
    [local, parentAgentId, parentName, onGoToParent, signedOut, blocked],
  )
  const project = useProjectAround()
  const heard = useProjectThreads(workspaceId, parentAgentId)?.heard === true
  if (!binding) {
    // A project's thread on another machine has no record here, and is not gone before the project's threads are read.
    if (project && !heard && project.agentId === parentAgentId) return null
    return (
      <NestedSubagentChat
        {...{ workspaceId, agentId, parentAgentId, parentName, crumbs, active, kept, onCrumb, onBack, onGoToParent }}
      >
        <NoChatForArtifacts workspaceId={workspaceId} agentId={agentId} />
        <SubagentGone words={appCopy.panels.agentChatView.subagentGone} onBack={onBack} />
      </NestedSubagentChat>
    )
  }
  const cli = cliForConversationProvider(binding.agent.conversation.providerId)
  return (
    <>
      <SubagentViewHeader
        chat={{ workspaceId, agentId }}
        crumbs={crumbs}
        name={binding.agent.name}
        facts={subagentFacts(cli, binding.agent.conversation.modelId)}
        status={row ? <SubagentStatusWords subagent={row} /> : undefined}
        onCrumb={onCrumb}
      />
      <SubagentEndNotice
        error={row?.error ?? null}
        failure={row?.failure}
        name={binding.agent.name}
        parentName={parentName}
        onOpenParent={onGoToParent}
      />
      <div className="min-h-0 flex-1">
        <ConversationChatBody
          key={`${workspaceId}:${agentId}`}
          workspaceId={workspaceId}
          agentId={agentId}
          chatId={workspaceId}
          binding={binding}
        />
      </div>
    </>
  )
}

/**
 * The chat view itself, over whichever transport the tree provides: the
 * Studio protocol here, or a paired machine's conversation over the Mesh.
 * `binding` is the agent it is for — a record in the store, or the fields a
 * remote pane keeps — and the transport's capabilities decide which controls
 * it offers. What the window remembers of it (its draft, its pending send,
 * how it was left) is filed under its address: `chatId` in the transport's
 * environment, once that environment has said its id.
 */
export function ConversationChatBody({
  chatId,
  ...props
}: Props & { binding: ChatBinding; chatId: string }): React.JSX.Element {
  const address = useChatAddress(useConversationTransport().environment, chatId)
  return <ConversationChatBodyAt {...props} address={address} chatId={chatId} />
}

function ConversationChatBodyAt({
  workspaceId,
  agentId,
  binding,
  address,
  chatId,
}: Props & { binding: ChatBinding; address: string | null; chatId: string }) {
  const liveTransport = useConversationTransport()
  const agent = binding.agent
  const workspace = binding.workspace
  const updateBinding = binding.update
  // A conversation-runtime chat has no pty, so no `UserPromptSubmit` frame
  // reaches the sidebar's ordering clock the way a CLI's does. Sending a turn
  // is the same event, so it stamps the same clock here — without this these
  // chats would sit at their creation time for ever while every CLI chat moved.
  const recordUserMessage = binding.recordUserMessage
  const appCliRuntimes = useWorkspaceStore((s) => s.appSettings.cliRuntimes)
  // What Enter does while the agent works: queue the message, or steer the
  // turn with it (followUpDispatch.ts). Read alone, so a change elsewhere in
  // the settings does not render the chat again.
  const followUpBehavior = useWorkspaceStore((s) => s.appSettings.followUpBehavior)
  const hostSettings = useWorkspaceStore((s) => s.appSettings.hosts)
  // A chat in a WSL distribution runs that distribution's `claude`. One on
  // the window's own Studio runs where its folder defaults to, as the router
  // and Studio's git read it (owner ruling 2026-10-03). Read off its address.
  const chatHostId = chatHostIdOf(liveTransport.environment.route, workspace?.folderPath)
  const cliRuntimes = useMemo(
    () => conversationCliRuntimesFor(appCliRuntimes, chatHostId, hostSettings),
    [appCliRuntimes, chatHostId, hostSettings],
  )
  const conversation = agent.conversation
  // What the chat is called where a person reads or hears it: its chat's title
  // (`agentDisplayTitle`). A paired machine's chat has no record here, and its
  // binding carries the title that its machine lists.
  const label = agentDisplayTitle(agent, workspace ? workspace.name : agent.name)
  const workspaceRoot = binding.workspaceRoot
  // What this window and its shell reach of the chat's disk.
  const shellReach = useShellReach()
  // The chat as its server's queue, schedule and resume calls name it.
  const chatKey = useMemo(
    () => ({ workspaceRoot: binding.sessionRoot ?? workspaceRoot ?? '', workspaceId, agentId }),
    [binding.sessionRoot, workspaceRoot, workspaceId, agentId],
  )
  // Who holds what the chat's server keeps for it, in words: a paired
  // machine by its name, the window's own Studio as Studio.
  const environment = liveTransport.environment
  const serverName = environment.label ?? WINDOW_STUDIO_NAME
  // Its folder and project on the environment that holds it, where that is
  // not the window's own Studio (whose chats the sidebar's groups name): as
  // that environment lists it, else its record's folder.
  const chatFolder = binding.listed?.folder ?? workspace?.folderPath ?? null
  // A long-lived agent's chat, on its own page (residents/), reads as a
  // text-message thread (residentThread.ts). A sub-agent of its is not it.
  const residentChat = useResidentChat()
  const resident = binding.subagent === undefined ? residentChat : null
  const residentThread = resident !== null
  // Its folder is plumbing, never a project that its chat names.
  const chatProject =
    environment.route && !residentThread ? remoteProjectName(chatFolder, environment.label ?? '') : null

  const [localReadiness, setReadiness] = useState<ChatReadiness>({ kind: 'loading' })
  // A transport that decides readiness itself (a remote link) replaces this
  // machine's provider check, which says nothing about a provider over there.
  const hostReadiness = binding.readiness
  const linkReadiness = hostReadiness ?? localReadiness
  // A New chat whose worktree is being made has no folder yet, but its
  // provider does not need one: it is checked meanwhile, so the chat is ready
  // to start the moment the folder lands rather than checking only then.
  const awaitingWorktree = hostReadiness?.kind === 'preparing-worktree'
  const overridingReadiness = awaitingWorktree ? null : hostReadiness
  const hasRoot = Boolean(workspaceRoot) || awaitingWorktree
  const [providers, setProviders] = useState<ConversationProviderListEntry[]>([])
  // Live model catalogs keyed by providerId, fetched lazily as the user opens
  // the picker or filters to a provider — never a blanket prefetch. A non-empty
  // entry is preferred over the manifest seed.
  const [catalogByProvider, setCatalogByProvider] = useState<Record<string, ConversationProviderModel[]>>({})
  // The active provider's live catalog (stable ref per cache entry) feeds the
  // current-model label, context length, and the tab self-heal below.
  const liveModels = catalogByProvider[conversation?.providerId ?? ''] ?? EMPTY_MODELS
  const [modelMenuOpen, setModelMenuOpen] = useState(false)
  // The live session as the runtime last reported it — adopted on start and
  // re-adopted from every result that can change its preset, so the pill moves
  // when the provider accepts a change, never on an optimistic guess. The pill
  // reads the session's own preset first, then the agent record, then 'default'
  // (`resolvePermissionPreset`).
  const [session, setSession] = useState<ConversationSessionSummary | null>(binding.session ?? null)
  const hostSession = binding.session
  useEffect(() => {
    if (hostSession !== undefined) setSession(hostSession)
  }, [hostSession])
  // A chat moved to another folder (`conversation.change_project`) had its
  // session ended where it ran; the next send starts one in the new folder,
  // resuming the same conversation there. A view that cannot start a session
  // keeps the one its host lists.
  const heldRootRef = useRef(workspaceRoot)
  useEffect(() => {
    if (heldRootRef.current === workspaceRoot) return
    const moved = heldRootRef.current !== null && workspaceRoot !== null
    heldRootRef.current = workspaceRoot
    if (moved && liveTransport.capabilities.startSession && hostSession === undefined) setSession(null)
  }, [workspaceRoot, liveTransport, hostSession])
  // A view mounted on a chat whose session is already live (a reload, a tab
  // reopened, a second window) adopts the one its Studio lists, so Stop and
  // the request cards answer before anything is sent (`useListedSession`).
  // One this view found gone is not adopted again from a list not yet re-read.
  const lostSessionIds = useRef(new Set<string>())
  const listedSession = useListedSession(
    workspaceId,
    agentId,
    hostSession === undefined && Boolean(liveTransport.capabilities.startSession),
  )
  const listedSessionRef = useRef(listedSession)
  listedSessionRef.current = listedSession
  const listedSessionId = listedSession?.sessionId ?? null
  useEffect(() => {
    const listed = listedSessionRef.current
    if (!listed || lostSessionIds.current.has(listed.sessionId)) return
    setSession((current) => current ?? listed)
  }, [listedSessionId])
  const sessionId = session?.sessionId ?? null
  const providerEntry = providers.find((entry) => entry.id === conversation?.providerId)
  const capabilities = session?.capabilities ?? providerEntry?.capabilities
  // The agent runs the commands it advertises as prompt text (an ACP agent,
  // here or on a paired machine): its own `/model` is its to run.
  const agentRunsItsCommands = capabilities?.agentCommands === true
  const permissionPreset = resolvePermissionPreset(session, agent?.cliPermissionPreset)
  const permissionMode = resolvePermissionMode(session, agent)
  const mcpServerActions = capabilities?.mcpServerActions
  const supportsSkills =
    liveTransport.capabilities.skills && capabilities?.skills !== undefined && capabilities.skills !== 'none'
  // The chat has no plan toggle: a turn goes out in the mode the agent is on,
  // which is the default unless a read-only ask was set for it.
  const conversationMode: 'default' | 'ask' = agent?.conversationMode === 'ask' ? 'ask' : 'default'
  // The effort as picked. Each turn runs at it as its model can take it (`runsAtEffort`).
  const reasoningEffort = agent?.conversationReasoningEffort
  // The chat's root. Whether it can be seen decides whether streamed tokens
  // render now or wait until it is seen again.
  const shellRef = useRef<HTMLDivElement | null>(null)
  const viewActive = useChatViewActive(shellRef)
  // A chat that a person can see keeps its own container from being stopped
  // as unused. One kept mounted out of sight, or covered by New chat, does not.
  useChatContainerInUse(viewActive ? environment.route : null, shellRef)
  const sessionRoot = binding.sessionRoot ?? workspaceRoot
  const {
    events,
    hydrated,
    caughtUp,
    hasMore,
    beforeCursor,
    loadingEarlier,
    loadEarlier: fetchEarlier,
    error: historyError,
    replayThroughSeq,
    announcement,
    restoreClipped,
    catchUp,
    lastKnown,
  } = useConversationSession(sessionRoot, workspaceId, agentId, { active: viewActive })
  // The chat's last-known conversation, drawn while its machine is not
  // connected, is read only: nothing is sent from it, so the chat is not ready
  // until the live stream has replaced it, whatever the link says meanwhile.
  const readiness = useMemo<ChatReadiness>(
    () =>
      lastKnown
        ? { kind: 'error', message: appCopy.panels.agentChatView.readOnlyUntilConnected(serverName) }
        : linkReadiness,
    [lastKnown, linkReadiness, serverName],
  )
  // The machine the chat runs on is not answering, and a message typed
  // meanwhile waits in the queue until it does (`remoteConversationReadiness`).
  const waitsForMachine = readiness.kind === 'error' && readiness.waitsForMachine === true
  // Nor is anything else done to the chat from it, whatever asks (a button,
  // the palette, a shortcut, a slash command): from here on the view and
  // everything in it hold a transport that offers no change and refuses one.
  // So is a chat that went to another machine, or is on its way there: it
  // goes on in one place (`ChatTransferBar`, in the composer's place).
  const transfer = useMemo(() => latestConversationTransfer(events), [events])
  const transferChat = { route: environment.route ?? WINDOW_STUDIO_ROUTE, workspaceId, agentId }
  const transferring = useChatTransferRunning(transferChat, viewActive) || transfer !== null
  const readOnly = lastKnown !== null || transferring
  const transport = useMemo(
    () => (readOnly ? readOnlyConversationTransport(liveTransport) : liveTransport),
    [readOnly, liveTransport],
  )
  const { operate } = transport.capabilities
  // Events too large for one frame crossed with their longest text cut; the
  // tray offers them whole, which is a read per event.
  const clippedCount = useMemo(() => events.filter(isClippedEvent).length, [events])
  const [restoringClipped, setRestoringClipped] = useState(false)
  const showClippedWhole = () => {
    setRestoringClipped(true)
    void restoreClipped()
      .catch(() => undefined)
      .finally(() => setRestoringClipped(false))
  }
  const animatedRowIds = useRef(new Set<string>())
  const [userTurns, setUserTurns] = useState<UserTurn[]>([])
  const {
    draft,
    setDraft,
    draftMetadata: storedDraftMetadata,
    setDraftMetadata,
    flushDraft,
    persistenceError,
    beginDraftSend,
    finishDraftSend,
    clearDraft,
    pendingSend,
    settlePendingSend,
    commandIdFor,
    keepQueued,
    takeQueued,
    takeIntoQueue,
    putBackInQueue,
  } = useComposerDraft(address, agentId, '')
  const draftMetadata = useMemo<ComposerDraftMetadata>(
    () => ({
      mentions: storedDraftMetadata.mentions,
      skillIds: supportsSkills ? (agent?.conversationSkills ?? storedDraftMetadata.skillIds) : [],
      files: storedDraftMetadata.files,
    }),
    [
      storedDraftMetadata.mentions,
      storedDraftMetadata.skillIds,
      storedDraftMetadata.files,
      agent?.conversationSkills,
      supportsSkills,
    ],
  )
  const [pickedSkills, setPickedSkills] = useState<Record<string, WorkspaceSkill>>({})
  const [pending, setPending] = useState<PendingAction>(null)
  // When the turn the person is waiting on was asked for: from then until it
  // ends, the transcript's working line counts from here, and stands under
  // the message before the agent has said anything (`withRequestedTurn`). On
  // the clock of the chat's machine, as the turn's own start is.
  const ahead = useServerClock()
  const [turnRequestedAt, setTurnRequestedAt] = useState<number | null>(null)
  const sending = pending === 'starting' || pending === 'sending'
  // New chat's first message, still waiting to go, and when this view opened
  // on it: its working line counts from then, through the setup and the turn.
  const startupPending = Boolean(
    agent?.chatStartupPrompt || agent?.chatStartupImages?.length || agent?.chatStartupFiles?.length,
  )
  const [startupSince] = useState(() => Date.now())
  const startupHolding =
    startupPending &&
    (readiness.kind === 'ready' || readiness.kind === 'loading' || readiness.kind === 'preparing-worktree')
  const sendInFlightRef = useRef(false)
  // Drafts sent and not yet answered, by the turn id the send carries. The
  // draft left storage when the send began, so a reload never brings it back;
  // the copy held in memory to put back if the send fails is let go once its
  // `user_message` is in the log, since the send answers only when its turn
  // ends, and a turn that fails after that must not put the message it already
  // shows back in the composer.
  const unlandedDraftSendsRef = useRef(new Map<string, symbol>())
  // The ref's value as state, so what waits on a send (the queue's flush) runs
  // again once it settles; the ref stays the synchronous re-entry guard.
  const [sendInFlight, setSendInFlight] = useState(false)
  // Images staged for the next turn (D3/1774), in the order they were added.
  const [attachments, setAttachments] = useState<ConversationImageAttachment[]>([])
  // A send that waited, made the way it was pressed: set further down.
  const waitedSendRef = useRef<(action: DictationSendAction) => void>(() => undefined)
  // A fork made at one of the person's messages hands that message's images
  // to this composer, beside the text the draft store already gave it.
  useEffect(() => {
    const forked = address ? takeForkedAttachments(address, agentId) : []
    if (forked.length) setAttachments((current) => [...forked, ...current].slice(0, MAX_ATTACHMENTS_PER_TURN))
  }, [address, agentId])
  // A pasted/dropped/picked image is being read and resampled. Held so the
  // strip can say so instead of looking like nothing happened on a large file.
  const [attachingCount, setAttachingCount] = useState(0)
  // Files on their way to a path: sent up from a browser, or a long paste being saved.
  const [addingFiles, setAddingFiles] = useState(0)
  // A send waits for all of these, and goes the way it was pressed.
  const attachmentHold = useAttachmentHold<DictationSendAction>((action) => waitedSendRef.current(action))
  const attachmentHoldRef = useRef(attachmentHold)
  attachmentHoldRef.current = attachmentHold
  const trackAttaching = attachmentHold.track
  const refusedAttaching = attachmentHold.refused
  // What the message carries: those, and a marked copy of each picture that a
  // comment in the draft is on. Set further down is where such a picture is.
  const findPictureRef = useRef<{
    drawn: (key: string) => string | null
    find: (key: string) => Promise<string | null>
  }>({ drawn: () => null, find: async () => null })
  const {
    carried: carriedPictures,
    lookDrawn,
    lookAgain,
  } = useRingedPictures({
    draft,
    enabled: capabilities?.images === true && transport.capabilities.quotes && hydrated,
    attachments,
    setAttachments,
    drawn: (key) => findPictureRef.current.drawn(key),
    find: (key) => findPictureRef.current.find(key),
    track: trackAttaching,
  })
  const whileAddingFiles = <T,>(count: number, work: Promise<T>): Promise<T> => {
    setAddingFiles((current) => current + count)
    return trackAttaching(work.finally(() => setAddingFiles((current) => Math.max(0, current - count))))
  }
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  // The "+" row's two handlers, stable so the row does not redraw with every
  // streamed token. The pick goes through a ref to `takePickedFiles`, set
  // further down where what a pick does is known.
  const openFilePicker = useCallback(() => fileInputRef.current?.click(), [])
  const takePickedFilesRef = useRef<(files: File[]) => void>(() => undefined)
  const onPickedFiles = useCallback((files: File[]) => takePickedFilesRef.current(files), [])
  const attachmentSeqRef = useRef(0)
  // Type-ahead queue (D6/1776): the messages the user committed while the
  // session was busy and its server could not hold them. They go one at a
  // time, in order, each as a turn of its own once the session is free.
  // Attachments ride the queue too: dropping them at the queue boundary would
  // silently lose what the user staged.
  const [queuedTurns, setQueuedTurns] = useState<QueuedTurn[]>([])
  // The queue stands still until the person resumes it or sends a message: they
  // pressed Stop, a message ahead of the rest is back in the composer, or these
  // are left from a view that closed. Send now on one sends that one alone.
  const [queueHeld, setQueueHeld] = useState(false)
  // When the draft is to be sent, picked from the "+" (Schedule); null sends
  // it as usual. While set, Enter and the send button schedule the draft
  // instead: main keeps it and sends it into this chat at that time, whether
  // or not this view is open then. `atLimitReset` says that the time picked is
  // when the usage limit resets.
  const [sendTime, setSendTime] = useState<{ at: number; atLimitReset: boolean } | null>(null)
  const sendAt = sendTime?.at ?? null
  const sendAtLimit = sendTime?.atLimitReset ?? false
  const setSendAt = useCallback(
    (at: number | null) => setSendTime(at === null ? null : { at, atLimitReset: false }),
    [],
  )
  // What was left in the queue when a view of this chat closed (a pane
  // switched away, a reload, a quit) never went, and does not go by itself
  // now. One message comes back to the composer, ahead of anything typed
  // since. Several come back as the rows that they were, each still a message
  // of its own. Declared before the effect below that keeps the queue, so that
  // it is read first.
  useEffect(() => {
    const left = takeQueued()
    if (!left.length) return
    const picturesNotKept = left.reduce((count, turn) => count + turn.picturesNotKept, 0)
    if (left.length > 1) {
      setQueuedTurns((current) => [
        ...left.map(
          ({ text, attachments, skillIds, mentions, files }) =>
            queueComposerDraft(text, attachments, { skillIds, mentions, files }).turn,
        ),
        ...current,
      ])
      setQueueHeld(true)
      showToast({
        tone: 'warn',
        title: appCopy.panels.agentChatView.yourQueuedMessagesWereNot,
        description: appCopy.panels.agentChatView.theyWaitAboveThe(picturesNotKept),
      })
      return
    }
    const [turn] = left
    setDraft((current) => [turn.text, current].filter(Boolean).join('\n'))
    setDraftMetadata((current) => metadataAhead(turn, current))
    if (turn.attachments.length > 0)
      setAttachments((current) => [...turn.attachments, ...current].slice(0, MAX_ATTACHMENTS_PER_TURN))
    showToast({
      tone: 'warn',
      title: appCopy.panels.agentChatView.yourQueuedMessageWasNot,
      description: appCopy.panels.agentChatView.itSBackInThe(picturesNotKept),
    })
  }, [takeQueued, setDraft, setDraftMetadata])
  // The queue lives in this view, and is kept in the draft store beside it,
  // so that a message waiting for a machine that is away is not lost with
  // the view (`QueuedComposerTurn`).
  useEffect(() => {
    keepQueued(queuedTurns)
  }, [keepQueued, queuedTurns])
  useEffect(() => takeIntoQueue((turn) => setQueuedTurns((current) => [...current, turn])), [takeIntoQueue])
  // Nothing left to hold back.
  useEffect(() => {
    if (queueHeld && !queuedTurns.length) setQueueHeld(false)
  }, [queueHeld, queuedTurns.length])
  // The local id of a queued message handed to the running turn (a steer),
  // until its own `user_message` arrives. One is delivered at a time, and the
  // queue holds its next message until then.
  const [steeringTurnId, setSteeringTurnId] = useState<string | null>(null)
  // Steers whose `user_message` is in the conversation while their send has
  // not settled yet.
  const landedSteerIdsRef = useRef(new Set<string>())
  // The composer's right-click menu (1793); null when closed. Opening it snapshots
  // the click point, the field's selection, and the clipboard, so the menu's
  // enable states describe the moment the user asked for it.
  const [composerMenu, setComposerMenu] = useState<ComposerMenuState | null>(null)
  // Where the caret belongs after a menu edit rewrites the controlled draft.
  // Applied once the new value has rendered, so the caret lands in the edited
  // text instead of jumping to the end of it.
  const pendingCaretRef = useRef<number | null>(null)
  const [actionError, setActionError] = useState<ComposerActionError | null>(null)
  // The words of a start that failed because the agent is not signed in: while
  // the composer shows them, it shows the agent's sign-in in their place.
  const [startSignInFor, setStartSignInFor] = useState<string | null>(null)
  const skillReader = useComposerSkillReader(workspaceRoot)
  const listRef = useRef<LegendListRef | null>(null)
  // Unfiled ('') until the chat's environment says its id: remembered in this session only.
  const conversationKey = address ? chatMemoryKey(address, agentId) : ''
  const scrollMemoryRef = useRef(recalledConversationScroll(conversationKey))
  const firstVisibleRowRef = useRef<string | undefined>(scrollMemoryRef.current?.rowId)
  const pendingUserScrollIdRef = useRef<string | null>(null)
  const [anchoredUserId, setAnchoredUserId] = useState<string | null>(null)
  const sentFallsInViewRef = useRef<{ id: string; inView: boolean } | null>(null)
  const chromeRef = useRef<TimelineChrome | null>(null)
  const composerRef = useRef<ComposerFieldHandle | null>(null)
  // The caret is kept in a ref, so that an arrow key or a click in the field
  // does not redraw this whole view. Only the composer's menus read it, and
  // they read `menuCaret`: it follows the caret only when a move changes the
  // trigger word under it, so a move into, along or out of an `@`, `$` or `/`
  // word still opens, filters and closes them.
  const composerCaretRef = useRef(draft.length)
  const [menuCaret, setMenuCaret] = useState(draft.length)
  const menuCaretRef = useRef(draft.length)
  const setComposerCaret = useCallback((caret: number) => {
    composerCaretRef.current = caret
    menuCaretRef.current = caret
    setMenuCaret(caret)
  }, [])
  const moveComposerCaret = useCallback((caret: number) => {
    composerCaretRef.current = caret
    // The field's own text, which is current even when a draft that it has
    // reported has not been rendered yet.
    const text = composerRef.current?.value
    if (
      text !== undefined &&
      sameComposerTrigger(detectComposerTrigger(text, menuCaretRef.current), detectComposerTrigger(text, caret))
    )
      return
    menuCaretRef.current = caret
    setMenuCaret(caret)
  }, [])
  // The newest completed reply the reader has seen: the latest one whenever
  // they are at the end or its end is on screen (TranscriptJumpToLatest), and the latest the chat opened with until then. The
  // jump pill counts the replies completed after it while scrolled up — after
  // it in the transcript, so a page of older replies loaded above is not news.
  const replySeenRef = useRef<{ turnId: string | null } | null>(null)

  // An agent that the person added can be removed and added again while its chat is open.
  const addedAgent = customAgentCli(conversation?.providerId)
  const addedAgentHere = useWorkspaceStore(
    (s) => addedAgent !== null && s.pluginCatalogEntries.some((entry) => entry.id === addedAgent),
  )

  // Resolve provider/model/key readiness from the window's Studio.
  useEffect(() => {
    let cancelled = false
    if (!conversation || overridingReadiness) return
    if (!hasRoot) {
      setReadiness({ kind: 'no-workspace-folder' })
      return
    }
    setReadiness({ kind: 'loading' })
    void (async () => {
      try {
        const listed = () =>
          transport.services.providers.list({
            cliRuntimes: cliRuntimes as ConversationCliRuntimeOverrides,
          })
        let list = await listed()
        if (cancelled) return
        if (!list.ok) {
          setReadiness({ kind: 'error', message: list.message })
          return
        }
        let provider = list.providers.find((entry) => entry.id === conversation.providerId)
        // Its CLI is not on the machine the chat runs on, which can be given it
        // (a chat's own container, from its place's agent cache): installed
        // first, saying so in the chat, and then looked for again.
        const cli = cliForConversationProvider(conversation.providerId)
        const install = transport.services.providers.installAgent
        if (provider?.unavailable && cli && install) {
          setReadiness({ kind: 'installing-agent', name: provider.displayName })
          const installed = await install(cli)
          if (cancelled) return
          if (installed && !installed.ok) {
            setReadiness({ kind: 'error', message: installed.message })
            return
          }
          if (installed) {
            list = await listed()
            if (cancelled) return
            if (!list.ok) {
              setReadiness({ kind: 'error', message: list.message })
              return
            }
            provider = list.providers.find((entry) => entry.id === conversation.providerId)
          }
        }
        setProviders(list.providers)
        if (!provider) {
          setReadiness({ kind: 'provider-unavailable', providerId: conversation.providerId })
          return
        }
        // Listed but unable to start sessions (e.g. its CLI was not found):
        // surface the provider's own plain-language reason.
        if (provider.unavailable) {
          setReadiness({ kind: 'error', message: provider.unavailable })
          return
        }
        // Providers with a live catalog accept models not in the static seed, so
        // membership is only enforced for static-only providers.
        // An agent-harness provider is a CLI and takes whatever model id that CLI
        // takes (the picker offers the CLI's own list), exactly as the runtime's
        // start check does.
        if (
          !provider.supportsDynamicModels &&
          provider.providerType !== 'agent-harness' &&
          !provider.models.some((model) => model.id === conversation.modelId)
        ) {
          setReadiness({
            kind: 'model-unavailable',
            providerId: conversation.providerId,
            modelId: conversation.modelId,
          })
          return
        }
        setReadiness({ kind: 'ready' })
      } catch (err) {
        if (!cancelled)
          setReadiness({
            kind: 'error',
            message: errorMessage(err, appCopy.panels.agentChatView.providerCheckFailed),
          })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [conversation, hasRoot, cliRuntimes, overridingReadiness, transport, addedAgentHere])

  // Fetch one provider's live catalog on demand, and cache it. Called for the
  // active provider on mount and for whichever provider the user filters to in
  // the picker — never a blanket fan-out over every provider. Failures are
  // silent: the picker falls back to the manifest seed.
  // `probe` asks an agent that names its own models when it has not said
  // them in the chat's folder, on a bare session of its own (no chat's).
  const fetchProviderCatalog = useCallback(
    (providerId: string, probe = false) => {
      if (!providerId) return
      void transport.services.providers
        .models({ providerId, ...(workspaceRoot ? { cwd: workspaceRoot } : {}), ...(probe ? { probe: true } : {}) })
        .then((result) => {
          if (result.ok) setCatalogByProvider((current) => ({ ...current, [providerId]: result.models }))
        })
        .catch(() => undefined)
    },
    [transport, workspaceRoot],
  )

  // Fetch the active provider up front so the current model's display label,
  // context length, and readiness resolve before the picker is ever opened.
  // A model on another machine is that machine's catalog, not this one's: a
  // binding that names its engine brings the catalog with it.
  const modelSwitch = transport.capabilities.modelSwitch
  const hostEngine = binding.engine
  useEffect(() => {
    const providerId = conversation?.providerId
    if (providerId && modelSwitch && !hostEngine) fetchProviderCatalog(providerId)
  }, [conversation?.providerId, fetchProviderCatalog, modelSwitch, hostEngine])

  const projectionStateRef = useRef(createConversationProjectionState())
  const { projection: syncedProjection, structureRevision } = useMemo(() => {
    const state = syncConversationProjection(projectionStateRef.current, events, userTurns)
    projectionStateRef.current = state
    return { projection: state.projection, structureRevision: state.structureRevision }
  }, [events, userTurns])
  // The last sequence number in the log as this view holds it, and the one at
  // which the view found its session lost (a server restart took it). A turn
  // still shown as running then runs nowhere, and a request still open there
  // waits for nothing, so neither holds the composer or the queue.
  const lastEventSeq = events.findLast((event) => event.seq !== undefined)?.seq ?? 0
  const lastEventSeqRef = useRef(lastEventSeq)
  lastEventSeqRef.current = lastEventSeq
  const [lostThroughSeq, setLostThroughSeq] = useState<number | null>(null)
  const lostTurn =
    (syncedProjection.activeTurn || syncedProjection.awaitingApproval) && turnWasLost(lostThroughSeq, lastEventSeq)
  const projection = useMemo(
    () => (lostTurn ? settleLostSession(syncedProjection) : syncedProjection),
    [syncedProjection, lostTurn],
  )
  // The transcript's shape — its turns, requests and messages — without the
  // words streaming into the latest reply. What is derived from the shape is
  // computed when it changes, not on every token.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const shapeEntries = useMemo(() => projection.entries, [structureRevision, lostTurn])
  const shape = useMemo(() => transcriptShape(shapeEntries), [shapeEntries])
  // What the chat's editor shows (editor.open), drawn in this window's editor and Diff tab.
  useChatEditorShown(
    {
      paneWorkspaceId: workspaceId,
      chatKey,
      chatId,
      agentId,
      route: environment.route,
      machineName: serverName,
      transport: liveTransport,
    },
    shapeEntries,
  )

  // A sent picture's bytes stay with the local turn only until the transcript
  // has stored it: once its `user_message` names the stored copies, the bubble
  // reads them from the attachment store (seeded here, so it draws at once)
  // and the view stops holding up to 16 images' worth of base64 for as long as
  // it is open.
  useEffect(() => {
    if (!transport.attachment || !userTurns.some((turn) => turn.attachments?.length)) return
    const pending = new Map(userTurns.filter((turn) => turn.attachments?.length).map((turn) => [turn.id, turn]))
    const released = new Set<string>()
    // A sent message lands near the end of the log; how far back is looked is
    // bounded, so a send whose images were never stored costs little.
    const stop = Math.max(0, events.length - 2_000)
    for (let index = events.length - 1; index >= stop && released.size < pending.size; index--) {
      const event = events[index]!
      if (event.type !== 'user_message') continue
      const turn = pending.get(readString(event.payload, 'localTurnId') ?? '')
      const stored = parseStoredAttachments(event.payload?.attachments)
      if (!turn?.attachments || !stored || stored.length !== turn.attachments.length) continue
      stored.forEach((reference, position) => {
        const local = turn.attachments!.find((image) => image.id === reference.id) ?? turn.attachments![position]!
        rememberSentAttachment(reference.ref, local)
      })
      released.add(turn.id)
    }
    if (!released.size) return
    setUserTurns((current) =>
      current.map((turn) => {
        if (!released.has(turn.id)) return turn
        const { attachments: _sent, ...rest } = turn
        return rest
      }),
    )
    // Only a new message can land one: keyed on the transcript's shape.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structureRevision, userTurns, transport])
  // A sent draft whose message has landed in the log is the chat's, not the
  // composer's: the copy held in case the send failed is let go.
  useEffect(() => {
    const unlanded = unlandedDraftSendsRef.current
    if (!unlanded.size) return
    const stop = Math.max(0, events.length - 2_000)
    for (let index = events.length - 1; index >= stop && unlanded.size; index--) {
      const event = events[index]!
      if (event.type !== 'user_message') continue
      const localTurnId = readString(event.payload, 'localTurnId')
      const token = localTurnId ? unlanded.get(localTurnId) : undefined
      if (!token) continue
      unlanded.delete(localTurnId!)
      finishDraftSend(token, true)
    }
    // Only a new message can land one: keyed on the transcript's shape.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structureRevision, finishDraftSend])
  const previousRowsRef = useRef<ReturnType<typeof deriveConversationTimelineRows>>([])
  const requestedTurnRowRef = useRef<RequestedTurnRowCache>(null)
  // The machine the chat runs on is away: a message sent now waits for it.
  // Said only once the drop has lasted: most are over before anyone could read it.
  const environmentAwayNow = useEnvironmentAway(environment.route, environment.label)
  const environmentAway = useLasting(environmentAwayNow)
  const environmentName = shortMachineName(
    useEnvironmentMachineName(
      environment.route ? { route: environment.route, name: environment.label ?? environment.route } : null,
    ),
  )
  const waitingOn = environmentAway ? environmentName || appCopy.panels.agentChatView.theMachine : null
  const rowsWithStatus = useMemo(() => {
    const rows = deriveConversationTimelineRows(projection.entries, projection.activeTurn, previousRowsRef.current)
    previousRowsRef.current = rows
    return withRequestedTurn(
      residentThread ? residentThreadRows(rows) : rows,
      turnRequestedAt,
      sending,
      requestedTurnRowRef,
      waitingOn,
      projection.awaitingApproval,
    )
  }, [
    projection.entries,
    projection.activeTurn,
    projection.awaitingApproval,
    turnRequestedAt,
    sending,
    waitingOn,
    residentThread,
  ])
  // Dog, when he is turned on, sits at the transcript's foot, and the turn's
  // status line stands to his right there (`TranscriptDogRow`). So the status
  // line is not a row of the list while he is shown: the foot is as tall with
  // it as without it, and nothing moves when a turn starts or ends. A long-lived
  // agent sits there in his place, in its own chat, whatever his switch says.
  const dogShown = useWorkspaceStore((s) => s.appSettings.appearance.dog) || residentThread
  const { rows: timelineRows, status: statusBesideDog } = useMemo(
    () => rowsBesideDog(rowsWithStatus, dogShown),
    [rowsWithStatus, dogShown],
  )
  // Back, the waiting message goes now: its turn is counted from here, not
  // from when it was written.
  const wasAwayRef = useRef(environmentAway)
  useEffect(() => {
    const wasAway = wasAwayRef.current
    wasAwayRef.current = environmentAway
    if (wasAway && !environmentAway && turnRequestedAt !== null) setTurnRequestedAt(Date.now() + ahead())
  }, [environmentAway, turnRequestedAt, ahead])
  // The send has settled and no turn runs: the turn asked for has ended (or
  // never began), and its working line with it.
  useEffect(() => {
    if (turnRequestedAt !== null && pending === null && !projection.activeTurn) setTurnRequestedAt(null)
  }, [projection.activeTurn, turnRequestedAt, pending])
  // The "New" divider: where the replies the reader has not seen begin, as
  // they stood when the chat was opened (`unreadDivider.ts`). A chat followed
  // from another machine keeps its visit clock there, and its opening is said
  // with that machine's clock as its list read it (the sidebar's visit
  // target), so it has a divider as one here does.
  const opening = useChatOpening(workspaceId)
  const unreadRowId = useMemo(
    () => (opening ? unreadDividerRowId(timelineRows, opening, { historyAbove: hasMore }) : null),
    [timelineRows, opening, hasMore],
  )
  const unreadRowIndex = unreadRowId ? timelineRows.findIndex((row) => row.id === unreadRowId) : -1
  // This opening has a divider the chat has not landed on yet (the landing
  // below). A list mounting now starts there (`initialScrollIndex`) rather
  // than at the end or a remembered place and moving a frame later, and
  // neither the end-follow nor the restore of a remembered place takes it
  // anywhere else first.
  const [landedOpening, setLandedOpening] = useState<ChatOpening | null>(null)
  const landsAtDivider = opening !== null && landedOpening !== opening && unreadRowIndex >= 0
  // The replies nobody has seen run past the top of what is loaded: the one
  // the reader saw is further back. A few pages are read back to find it
  // before the opening lands; past them the divider stands at the top.
  const dividerPagesRef = useRef<{ opening: ChatOpening | null; pages: number }>({ opening: null, pages: 0 })
  if (dividerPagesRef.current.opening !== opening) dividerPagesRef.current = { opening, pages: 0 }
  const seeksSeenReply =
    opening !== null &&
    landedOpening !== opening &&
    hasMore &&
    dividerPagesRef.current.pages < MAX_DIVIDER_PAGES &&
    unseenFromTheTop(timelineRows, opening)
  const { handleRecallKeyDown, detachRecall } = useComposerRecall(shape.promptHistory, draft, setDraft)

  // A model switch made from a paired device reaches this window as the
  // session's own `session_updated` event naming the model. The agent record
  // follows it, so this chip — and a later resume, which starts on the record's
  // model — name the model the chat is on. Only an event after the replay
  // moves it, and each one once: a switch replayed from an earlier session is
  // history, and the record may have moved since.
  // Each render looks only at the events that arrived since the last one: the
  // scan stops at the newest number it has already read.
  //
  // The same scan finds the runtime moving the chat to another permission mode
  // on its own: a runtime that would not start under the chosen mode is
  // started with none, and says so. The chip follows the live session; the
  // agent record keeps the person's choice, so the next start tries it again.
  type LiveSessionScan = {
    replay: number
    through: number
    found: { id: string; modelId: string } | null
    preset: { id: string; sessionId: string; permissionPreset: CliPermissionPreset; permissionMode?: string } | null
    // The agent's own models, and the thinking levels of the one it is on, as
    // the session last reported them (a respawn, a new model or the agent's own
    // update), for the picker.
    models: {
      id: string
      sessionId: string
      models: ConversationWireModelOption[]
      reasoningEfforts?: string[] | null
    } | null
  }
  const modelScanRef = useRef<LiveSessionScan>({ replay: -1, through: 0, found: null, preset: null, models: null })
  const liveSessionScan = useMemo(() => {
    if (!hydrated) return null
    const scan = modelScanRef.current
    if (scan.replay !== replayThroughSeq)
      modelScanRef.current = {
        replay: replayThroughSeq,
        through: replayThroughSeq,
        found: null,
        preset: null,
        models: null,
      }
    const { through } = modelScanRef.current
    let found: LiveSessionScan['found'] = null
    let preset: LiveSessionScan['preset'] = null
    let models: LiveSessionScan['models'] = null
    let newest = through
    for (let index = events.length - 1; index >= 0; index--) {
      const event = events[index]!
      if (event.seq === undefined) continue
      if (event.seq <= through) break
      newest = Math.max(newest, event.seq)
      if (event.type !== 'session_updated') continue
      const modelId = event.payload?.modelId
      if (!found && typeof modelId === 'string' && modelId) found = { id: event.id, modelId }
      const permissionPreset = parseCliPermissionPreset(event.payload?.permissionPreset)
      const permissionMode = parseCliPermissionModeId(event.payload?.permissionMode) ?? undefined
      if (!preset && permissionPreset)
        preset = { id: event.id, sessionId: event.sessionId, permissionPreset, permissionMode }
      // From another process: each row is held to the wire's bounds.
      const said = event.payload?.capabilities as { models?: unknown; reasoningEfforts?: unknown } | undefined
      const reported = parseConversationWireModelOptions(said?.models)
      if (!models && reported)
        models = {
          id: event.id,
          sessionId: event.sessionId,
          models: reported,
          ...(said && 'reasoningEfforts' in said
            ? {
                reasoningEfforts: Array.isArray(said.reasoningEfforts)
                  ? said.reasoningEfforts.filter(isConversationReasoningEffortId)
                  : null,
              }
            : {}),
        }
    }
    modelScanRef.current = {
      ...modelScanRef.current,
      through: newest,
      found: found ?? modelScanRef.current.found,
      preset: preset ?? modelScanRef.current.preset,
      models: models ?? modelScanRef.current.models,
    }
    return modelScanRef.current
  }, [events, hydrated, replayThroughSeq])
  const liveModelEvent = liveSessionScan?.found ?? null
  const livePresetEvent = liveSessionScan?.preset ?? null
  const liveModelsEvent = liveSessionScan?.models ?? null
  const appliedModelsEventRef = useRef<string | null>(null)
  useEffect(() => {
    if (!liveModelsEvent || appliedModelsEventRef.current === liveModelsEvent.id) return
    appliedModelsEventRef.current = liveModelsEvent.id
    setSession((current) =>
      current && current.sessionId === liveModelsEvent.sessionId && current.capabilities
        ? {
            ...current,
            capabilities: {
              ...current.capabilities,
              models: liveModelsEvent.models,
              ...(liveModelsEvent.reasoningEfforts !== undefined
                ? { reasoningEfforts: liveModelsEvent.reasoningEfforts }
                : {}),
            },
          }
        : current,
    )
  }, [liveModelsEvent])
  const appliedPresetEventRef = useRef<string | null>(null)
  useEffect(() => {
    if (!livePresetEvent || appliedPresetEventRef.current === livePresetEvent.id) return
    appliedPresetEventRef.current = livePresetEvent.id
    setSession((current) =>
      current && current.sessionId === livePresetEvent.sessionId
        ? {
            ...current,
            permissionPreset: livePresetEvent.permissionPreset,
            permissionMode: livePresetEvent.permissionMode,
          }
        : current,
    )
  }, [livePresetEvent])
  const appliedModelEventRef = useRef<string | null>(null)
  useEffect(() => {
    if (!liveModelEvent || appliedModelEventRef.current === liveModelEvent.id) return
    appliedModelEventRef.current = liveModelEvent.id
    if (!conversation || liveModelEvent.modelId === conversation.modelId) return
    updateBinding({ conversation: { providerId: conversation.providerId, modelId: liveModelEvent.modelId } })
  }, [liveModelEvent, conversation, updateBinding])

  // Follow the stream only while the user is at (or near) the bottom: reading
  // scrollback must never be yanked away by incoming tokens. A "jump to
  // latest" pill appears once they scroll up. Keyed on events.length so token
  // appends (which don't change the row count) also keep the view pinned.
  const { atBottom, atBottomRef, setAtBottom, observeScroll } = useStickToBottom(scrollMemoryRef.current?.atEnd ?? true)
  const pauseFollowing = useCallback(() => {
    atBottomRef.current = false
    setAtBottom(false)
  }, [atBottomRef, setAtBottom])
  const goToEnd = useCallback(
    (animated: boolean) => {
      void listRef.current?.scrollToEnd({ animated })
      atBottomRef.current = true
      setAtBottom(true)
    },
    [atBottomRef, setAtBottom],
  )
  // Shown again, the view first takes in what came while nobody saw it, and one
  // that was left at its end stands at the new end, all in the frame that shows
  // it. Following the end is not animated until its rows have been measured.
  const [settling, setSettling] = useState(false)
  useShownAgain(shellRef, () => {
    flushSync(() => {
      catchUp()
      if (atBottomRef.current) setSettling(true)
    })
    // The list scrolls in an update of its own, which would otherwise come after the paint.
    if (atBottomRef.current) flushSync(() => goToEnd(false))
  })
  useEffect(() => {
    if (!settling) return undefined
    const timer = setTimeout(() => setSettling(false), SHOWN_SETTLES_MS)
    return () => clearTimeout(timer)
  }, [settling])
  const loadEarlier = useCallback((): Promise<void> => {
    // Let the list preserve its visible row when a page is prepended, even if
    // the currently loaded page is short enough to also count as at the end.
    pauseFollowing()
    return fetchEarlier()
  }, [fetchEarlier, pauseFollowing])
  const stackScope = useSubagentStackScope()
  const stackDepth = useSubagentDepth()
  const { flashRowId, clearFlash, searching, jumpToRow } = useConversationSearchJump({
    workspaceId,
    agentId,
    rows: timelineRows,
    hydrated,
    hasMore,
    loadingEarlier,
    loadEarlier,
    pauseFollowing,
    scrollToRow: (index) => {
      // Tail padding is only needed for a newly sent prompt. Applying it to a
      // historical row pins every following row for measurement in the list.
      setAnchoredUserId(null)
      void listRef.current?.scrollToIndex({ index, viewPosition: 0, animated: false })
    },
    reportError: setActionError,
    items: {
      caughtUp,
      catchUp,
      following: () => atBottomRef.current,
      resumeFollowing: () => goToEnd(false),
      uncover: () => {
        if (!stackScope) return
        uncoverChat(stackScope.workspaceId, stackScope.rootAgentId)
        // A project's own chat, and not a thread in the side that covers it.
        if (!stackDepth) giveChatItsPlace(stackScope.workspaceId)
      },
      openFolds: (ids) => setConversationDisclosures(conversationKey, ids, true),
      openLane: stackScope
        ? (laneId, label) =>
            openSubagentView(
              stackScope.workspaceId,
              stackScope.rootAgentId,
              { kind: 'lane', ownerAgentId: agentId, laneId, label },
              stackDepth,
            )
        : null,
      scroller: () => {
        const list = listRef.current
        const root = list?.getScrollableNode()
        return list && root
          ? { root, scrollTo: (offset) => void list.scrollToOffset({ offset, animated: false }) }
          : null
      },
    },
  })
  const turnNavigation = useTurnNavigation({ rows: timelineRows, listRef, jumpToRow })
  const stepTurn = turnNavigation.step
  // Drawn again when the prompts move; the reader's place in them it follows
  // on its own, and a token changes neither.
  const minimap = useMemo(() => <TimelineMinimap navigation={turnNavigation} />, [turnNavigation])
  const { isRestoring: isRestoringScroll } = useConversationScrollRestore({
    memory: scrollMemoryRef.current,
    // Not on a kept chat's held transcript: the catch-up behind it may bring
    // a divider to land on instead of the place remembered.
    hydrated: caughtUp,
    searching,
    landsElsewhere: landsAtDivider,
    hasMore,
    loadingEarlier,
    rows: timelineRows,
    loadEarlier,
    scrollRoot: () => transcriptRef.current,
    // The remembered row is gone: open where a conversation opens anyway, and
    // follow it from there.
    fallbackToEnd: () => goToEnd(false),
    restore: (index, offset) => {
      const list = listRef.current
      if (!list) return
      // The place itself, and not the row's top first, which would be painted on the way.
      const viewOffset = transcriptHeadHeight(transcriptRef.current) - offset
      void list.scrollToIndex({ index, animated: false, viewPosition: 0, viewOffset }).then(() => {
        if (listRef.current !== list) return
        const position = list.getState().positionAtIndex(index)
        if (position !== undefined) void list.scrollToOffset({ offset: position + offset, animated: false })
      })
    },
  })
  // End-follow is paused for the one frame a disclosure resizes its row. That
  // pause is not the reader leaving the end, so it must not show the pill.
  const [followPaused, setFollowPaused] = useState(false)
  const followPausedRef = useRef(false)
  // A scroll is read once a frame, however many events it fired: an animated
  // end-follow or a fling fires one per frame or more, and each read measures
  // the scroller.
  const scrollFrameRef = useRef(0)
  const lastScrollRef = useRef<NativeScrollEvent | null>(null)
  const readLogScroll = useCallback(() => {
    scrollFrameRef.current = 0
    const scrolled = lastScrollRef.current
    lastScrollRef.current = null
    if (!scrolled || followPausedRef.current) return
    const { contentOffset, contentSize, layoutMeasurement } = scrolled
    const element = listRef.current?.getScrollableNode()
    observeScroll(
      element?.scrollTop ?? contentOffset.y,
      element?.scrollHeight ?? contentSize.height,
      element?.clientHeight ?? layoutMeasurement.height,
    )
    // The restore's own jumps are not a place the reader chose; remembering
    // them would overwrite the position being restored.
    if (isRestoringScroll()) return
    // At the end, where the view opens again anyway, there is no row to find.
    if (atBottomRef.current) {
      rememberConversationScroll(conversationKey, { offset: 0, atEnd: true })
      return
    }
    const rowId = firstVisibleRowRef.current
    const position = rowId ? listRef.current?.getState().positionByKey(rowId) : undefined
    rememberConversationScroll(conversationKey, {
      rowId,
      offset: position === undefined ? contentOffset.y : Math.max(0, contentOffset.y - position),
      atEnd: false,
      head: transcriptHeadHeight(transcriptRef.current),
    })
  }, [conversationKey, observeScroll, atBottomRef, isRestoringScroll])
  const handleLogScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (followPausedRef.current) return
      lastScrollRef.current = event.nativeEvent
      if (scrollFrameRef.current) return
      if (typeof requestAnimationFrame === 'function') scrollFrameRef.current = requestAnimationFrame(readLogScroll)
      else readLogScroll()
    },
    [readLogScroll],
  )
  useEffect(() => () => cancelAnimationFrame(scrollFrameRef.current), [])
  const jumpToLatest = useCallback(() => goToEnd(!prefersReducedMotion()), [goToEnd])
  const preserveDisclosurePosition = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target instanceof Element ? event.target.closest('button[aria-expanded]') : null
      const row = target?.closest<HTMLElement>('[data-conversation-row-kind]')
      if (!row) return
      const top = row.getBoundingClientRect().top
      const wasFollowing = atBottomRef.current
      // Disable native end-follow before the disclosure changes its height.
      // Otherwise the resize can yank the control away from the pointer.
      atBottomRef.current = false
      followPausedRef.current = true
      flushSync(() => setFollowPaused(true))
      requestAnimationFrame(() => {
        // The disclosure suspends follow for its resize frame, not forever.
        // A user already reading scrollback remains there; one following the
        // end whose row opened past it is no longer there, and the pill says so.
        const scroller = listRef.current?.getScrollableNode()
        const following =
          row.isConnected && scroller ? settleDisclosureResize(row, top, scroller, wasFollowing) : wasFollowing
        atBottomRef.current = following
        followPausedRef.current = false
        setFollowPaused(false)
        if (wasFollowing && !following) setAtBottom(false)
      })
    },
    [atBottomRef, setAtBottom],
  )
  // A chat opened with replies its reader has not seen opens at the divider,
  // with what is new below it to read down into, instead of at the end: from
  // the end the reader would have to find where they left off by scrolling
  // back through it, and a place they left further up is older than what is
  // new. Once per opening; a search jump keeps its own. Ahead of the
  // end-follow below, which runs after it in the same commit and finds
  // `atBottomRef` already off.
  const openingRef = useRef(opening)
  useEffect(() => {
    openingRef.current = opening
  }, [opening])
  useEffect(() => {
    if (!opening || landedOpening === opening || !hydrated) return
    // A jump owns the position for this opening. It may be over before the
    // chat has caught up, so the opening is spent now, ahead of both waits.
    if (searching) {
      setLandedOpening(opening)
      return
    }
    if (seeksSeenReply) return
    const index = unreadRowIndex
    // A kept chat opened again draws what it held at once, and what was written
    // since arrives behind this join's fence: the reply nobody has seen may be
    // in that catch-up. Until it is in, no divider is not the answer yet, and
    // the opening waits for it rather than being spent on the end.
    if (index < 0 && !caughtUp) return
    setLandedOpening(opening)
    if (index < 0) return
    pauseFollowing()
    setAnchoredUserId(null)
    // A list that mounted with this opening started at the divider; one
    // already mounted (a chat kept warm behind another) is moved there a
    // frame later, as a search jump lands. Not cancelled when the rows move
    // on — a streaming chat moves them every frame, and the landing happens
    // once — only skipped if the chat was left in the meantime.
    requestAnimationFrame(() => {
      if (openingRef.current !== opening) return
      void listRef.current?.scrollToIndex({ index, viewPosition: 0, animated: false })
    })
  }, [opening, landedOpening, hydrated, caughtUp, seeksSeenReply, unreadRowIndex, searching, pauseFollowing])
  // The page back the divider waits for, one at a time.
  useEffect(() => {
    if (!seeksSeenReply || searching || !caughtUp || loadingEarlier) return
    dividerPagesRef.current.pages += 1
    void fetchEarlier().catch(() => undefined)
  }, [seeksSeenReply, searching, caughtUp, loadingEarlier, fetchEarlier])
  const followedInitialSnapshot = useRef(false)
  useEffect(() => {
    if (!hydrated) return
    const animate = followedInitialSnapshot.current
    followedInitialSnapshot.current = true
    if (atBottomRef.current) {
      void listRef.current?.scrollToEnd({
        animated: animate && !prefersReducedMotion(),
      })
    }
    // Not on every event: tokens grow the last row, and the list's own
    // end-follow keeps up with that. This lands the first snapshot at the
    // end, and follows a turn starting or ending and a row being added.
  }, [rowsWithStatus.length, projection.activeTurn, hydrated, atBottomRef])
  useEffect(() => {
    const id = pendingUserScrollIdRef.current
    if (!id) return
    const index = timelineRows.findIndex((row) => row.id === id)
    if (index < 0) return
    pendingUserScrollIdRef.current = null
    setAnchoredUserId(id)
    if (sentFallsInViewRef.current?.id === id && sentFallsInViewRef.current.inView) return
    atBottomRef.current = false
    // It rests a sixth of the way down the pane, not against its top edge
    // (transcriptEnds.ts); the trailing space below is sized for the same place.
    const list = listRef.current
    void list?.scrollToIndex({
      index,
      viewPosition: 0,
      viewOffset: sentMessageRestOffset(list.getState().scrollLength),
      animated: false,
    })
  }, [timelineRows, atBottomRef])

  // Surface turn failures (streamed via `turn_failed`) to the app Notifications
  // panel, once each: a failure is its event (`lastErrorId`), so the same
  // failure read again whole (a reconnect, a server restarted under the chat,
  // the view mounted again) is not told twice, and a later turn failing with
  // the same words still is. One already in the history this window first
  // reads of the chat is not told: the chat shows it.
  useEffect(() => {
    if (!hydrated) return
    const message = projection.lastError
    if (!tellOfTurnFailure(workspaceId, agentId, message ? (projection.lastErrorId ?? message) : null)) return
    if (!message) return
    publishDiagnosticSync({
      level: 'error',
      source: 'workspace',
      title: appCopy.panels.agentChatView.turnFailed(label),
      message,
      ...(projection.lastErrorDetail && projection.lastErrorDetail !== message
        ? { details: projection.lastErrorDetail }
        : {}),
      workspaceId,
      workspaceName: workspace?.name,
      agentId,
    })
  }, [
    hydrated,
    projection.lastError,
    projection.lastErrorDetail,
    projection.lastErrorId,
    label,
    workspaceId,
    workspace?.name,
    agentId,
  ])

  // Surface session/send action errors (start failure, missing key, IPC error)
  // the same way — these never reach the event stream.
  const lastNotifiedActionErrorRef = useRef<string | null>(null)
  const actionErrorMessage = composerErrorMessage(actionError)
  useEffect(() => {
    if (!actionErrorMessage || actionErrorMessage === lastNotifiedActionErrorRef.current) return
    lastNotifiedActionErrorRef.current = actionErrorMessage
    publishDiagnosticSync({
      level: 'error',
      source: 'workspace',
      title: appCopy.panels.agentChatView.couldNotStart(label),
      message: actionErrorMessage,
      workspaceId,
      workspaceName: workspace?.name,
      agentId,
    })
  }, [actionErrorMessage, label, workspaceId, workspace?.name, agentId])

  // A chat agent is named as a terminal agent is — from the shared pool — and
  // never after its model. A chat created before that rule wears its model's
  // label as its name ("Opus 5.5"); once this machine's model labels are known,
  // it is renamed the way an unnamed terminal agent is on load. A chat on
  // another machine is named there.
  const cliCatalogOptions = useAgentCliCatalogOptions()
  const { chats: chatClis } = useLaunchableCliOptions()
  const derivedNameLabels = useMemo(() => {
    const labels = new Set<string>()
    for (const provider of providers)
      for (const model of provider.models) if (model.displayName) labels.add(model.displayName)
    for (const model of liveModels) if (model.displayName) labels.add(model.displayName)
    for (const option of cliCatalogOptions)
      for (const model of option.modelSelection?.options ?? []) if (model.label) labels.add(model.label)
    return labels
  }, [providers, liveModels, cliCatalogOptions])
  const renamedFromModelRef = useRef(false)
  useEffect(() => {
    if (!conversation || !workspace || renamedFromModelRef.current || providers.length === 0) return
    if (!isModelDerivedChatName(agent?.name, conversation.modelId, derivedNameLabels)) return
    renamedFromModelRef.current = true
    // The other agents' names as they are now: read once, here, rather than
    // drawn from, so the chat does not redraw with every agent it sits beside.
    const agents = useWorkspaceStore.getState().workspaces.find((candidate) => candidate.id === workspace.id)?.agents
    updateBinding({
      name: pickRandomAgentName(
        Object.entries(agents ?? {})
          .filter(([id]) => id !== agentId)
          .map(([, other]) => other.name),
      ),
    })
  }, [conversation, workspace, providers.length, agent?.name, derivedNameLabels, agentId, updateBinding])

  // Start the chat's session: before its first send, and again when the one
  // this view held is gone (its server restarted under an open window), which
  // resumes it from its transcript as an app restart does.
  const startSession = useCallback(async (): Promise<
    { ok: true; sessionId: string } | { ok: false; message: string; signIn?: boolean } | null
  > => {
    if (!conversation || !workspaceRoot || !transport.capabilities.startSession || !transport.startSession) return null
    try {
      // A new chat starts nothing before Studio has it on disk: a stop in
      // between would leave a conversation, and a first message the agent
      // may run, that no chat lists. Through a restart this waits for the
      // chat to be sent again; refused, the send fails with the reason.
      const created = await workspaceSyncClient.whenCreated(workspaceId)
      if (!created.ok) return { ok: false, message: created.message }
      if (!(await ensureChatWorktree(workspaceId))) return { ok: false, message: WORKTREE_NOT_BACK }
      const result = await transport.startSession({
        workspaceRoot,
        workspaceId,
        agentId,
        providerId: conversation.providerId,
        modelId: conversation.modelId,
        cliRuntimes: cliRuntimes as ConversationCliRuntimeOverrides,
        // The spawn picker's preset, stamped on the agent record at spawn and
        // editable from the composer's permission pill until the first turn. No
        // hardcoded 'default' here: an agent spawned as Bypass starts as Bypass.
        permissionPreset,
        ...(permissionMode ? { permissionMode } : {}),
      })
      // An agent that is not signed in fails here, before its first turn.
      if (!result.ok) return { ok: false, message: result.message, signIn: result.failure?.kind === 'auth_expired' }
      setSession(result.session)
      return { ok: true, sessionId: result.session.sessionId }
    } catch (error) {
      return {
        ok: false,
        message: errorMessage(error, appCopy.panels.agentChatView.couldNotStartTheConversation),
      }
    }
  }, [agentId, cliRuntimes, conversation, permissionMode, permissionPreset, workspaceId, workspaceRoot, transport])
  const ensureSession = useCallback(async (): Promise<string | null> => {
    // A settled chat whose worktree the cleanup gave back has it checked out
    // again before a turn runs in it (chatWorktreeRestore.ts) — including a
    // turn on the session this view still holds, which main respawns from
    // its suspended state in the chat's folder.
    if (!(await ensureChatWorktree(workspaceId))) {
      setActionError(WORKTREE_NOT_BACK)
      return null
    }
    if (sessionId) return sessionId
    const started = await startSession()
    if (!started) return null
    if (!started.ok) {
      setActionError(started.message)
      setStartSignInFor(started.signIn ? started.message : null)
      // A start the agent turned down (a model it no longer offers) still
      // heard its list: read it again, so the picker offers what it takes.
      if (conversation) fetchProviderCatalog(conversation.providerId)
      return null
    }
    return started.sessionId
  }, [sessionId, startSession, workspaceId, conversation, fetchProviderCatalog])
  const ensureSessionRef = useRef(ensureSession)
  ensureSessionRef.current = ensureSession
  // The session this view holds is gone where it ran: forget it, so the next
  // send starts the chat's session again. A view that cannot start a session
  // (a paired machine's chat) keeps the one it has.
  const dropLostSession = useCallback(() => {
    if (sessionId) lostSessionIds.current.add(sessionId)
    setSession(null)
    setLostThroughSeq(lastEventSeqRef.current)
  }, [sessionId])
  const forgetLostSession = useCallback(
    (result: { ok: boolean; code?: unknown; message?: unknown }): boolean => {
      if (!transport.capabilities.startSession || !sessionWasLost(result)) return false
      dropLostSession()
      return true
    },
    [transport, dropLostSession],
  )

  // Change the tool-permission preset. The agent record is the durable seed (it
  // starts the next session and survives a remount), so it is written first; a
  // live session additionally gets the change pushed to its running query and
  // reports back the preset it now holds, which is what the pill reads. A
  // provider that refuses (no live-change support, or Claude Code declining)
  // rolls the record back and surfaces its own message — the pill never shows a
  // preset the session is not actually on. An accepted change the provider
  // cannot apply to the turn already streaming comes back with a `notice`: the
  // preset IS recorded, so the pill moves and the sentence says when it starts
  // applying (1808).
  const [permissionChanging, setPermissionChanging] = useState(false)
  const [permissionNotice, setPermissionNotice] = useState<string | null>(null)
  // A mode of the CLI's own rides beside its preset (Claude Code's Accept edits
  // at Auto); the record keeps both, and a preset's own mode clears the mode.
  const changePermissionPreset = useCallback(
    async (next: CliPermissionPreset, nextMode?: string) => {
      if ((next === permissionPreset && nextMode === permissionMode) || permissionChanging) return
      setActionError(null)
      setPermissionNotice(null)
      const previous = { cliPermissionPreset: agent?.cliPermissionPreset, cliPermissionMode: agent?.cliPermissionMode }
      // A chat held in Ask leaves it when the person picks a preset, or its next
      // turn would refuse everything but reads while the pill says otherwise. A
      // running session does this itself, so the record does it only without
      // one. A sub-agent that was started read-only stays in Ask.
      const leavesAsk =
        agent?.conversationMode === 'ask' && !agent.subagentReadOnly ? { conversationMode: 'default' as const } : {}
      updateBinding({
        cliPermissionPreset: next,
        cliPermissionMode: nextMode,
        ...(sessionId ? {} : leavesAsk),
      })
      if (!sessionId) return
      setPermissionChanging(true)
      try {
        const answered = await transport.setPermissionPreset({
          sessionId,
          permissionPreset: next,
          ...(nextMode ? { permissionMode: nextMode } : {}),
        })
        // No session there any more: the record carries the preset, and the
        // next session starts on it.
        if (forgetLostSession(answered)) {
          updateBinding(leavesAsk)
          return
        }
        // A remote command answers without a session: the preset it accepted
        // is the one now in force over there, on the session this pane holds.
        const result = answered.ok
          ? {
              ...answered,
              session: answered.session ?? { ...session!, permissionPreset: next, permissionMode: nextMode },
            }
          : answered
        if (result.ok) {
          setSession(result.session)
          setPermissionNotice(result.notice ?? null)
        } else {
          updateBinding(previous)
          setActionError(result.message)
        }
      } catch (err) {
        updateBinding(previous)
        setActionError(errorMessage(err, appCopy.panels.agentChatView.couldNotChangeToolPermissions))
      } finally {
        setPermissionChanging(false)
      }
    },
    [
      agent?.cliPermissionMode,
      agent?.cliPermissionPreset,
      agent?.conversationMode,
      agent?.subagentReadOnly,
      permissionChanging,
      permissionMode,
      permissionPreset,
      session,
      sessionId,
      updateBinding,
      transport,
      forgetLostSession,
    ],
  )

  // As the record stands when a session starts, for the setups that New chat remembers.
  const agentRef = useRef(agent)
  agentRef.current = agent
  // Send one turn. A turn needs text or at least one image — the runtime accepts
  // an image-only turn, so the composer does too.
  const sendTurn = useCallback(
    async (
      message: string,
      turnAttachments: ConversationImageAttachment[] = [],
      requestedMetadata: ComposerDraftMetadata = { skillIds: [], mentions: [], files: [] },
      fromDraft = false,
      // A message the person already let go of (the queued turn, flushed when
      // the agent went idle) goes back ahead of whatever they typed since.
      // Anything else refused (the startup prompt, Retry, Compact) lands in
      // the composer only when it is empty, so a draft never grows a prefix.
      restoreAhead = false,
      // The message is already on screen as the chat's pending first bubble
      // (PendingFirstMessage): its row takes that one's place where it stands,
      // without the entrance a new row plays, which read as the bubble jumping.
      inPlace = false,
      // A send refused because a turn is running there: true when the caller
      // keeps the message to send again (the queued turn), which then leaves
      // the composer and the error line as they are. False or absent, the
      // refusal is handled as any other.
      onBusy?: (retryAfterMs: number | undefined) => boolean,
      // Answers false when the message is back in the composer, refused.
    ): Promise<boolean> => {
      const metadata = supportsSkills ? requestedMetadata : { ...requestedMetadata, skillIds: [] }
      const text = trimMessageText(message)
      // The files attached by path travel beside the words, as a list: main
      // tells the agent where each is, the bubble draws them as cards, and
      // the text stays what the person typed.
      const files = attachedFilesOf(metadata.files)
      if (
        (!text &&
          turnAttachments.length === 0 &&
          metadata.mentions.length === 0 &&
          metadata.skillIds.length === 0 &&
          files.length === 0) ||
        pending ||
        sendInFlightRef.current
      )
        return true
      sendInFlightRef.current = true
      setSendInFlight(true)
      setActionError(null)
      // A "from the next turn" notice is spent once that turn leaves.
      setPermissionNotice(null)
      setPending('starting')
      // The first message waited out the chat's setup under a working line
      // that began when the chat opened; the turn's carries on from there.
      setTurnRequestedAt((inPlace ? startupSince : Date.now()) + ahead())
      const localTurnId = `user-${userTurns.length}-${Date.now()}`
      // An optimistic bubble, which the `user_message` echoing its id
      // replaces. It goes up before the session is made sure of: a chat's
      // first message otherwise waited out its CLI starting before it showed
      // at all.
      {
        pendingUserScrollIdRef.current = `user:${localTurnId}`
        if (inPlace) animatedRowIds.current.add(`user:${localTurnId}`)
        setUserTurns((current) => [
          ...current,
          {
            id: localTurnId,
            text,
            createdAt: Date.now(),
            mentions: metadata.mentions,
            ...(files.length > 0 ? { files } : {}),
            skills: metadata.skillIds,
            ...(turnAttachments.length > 0 ? { attachments: turnAttachments } : {}),
          },
        ])
      }
      // The chat moves up the sidebar with the bubble, not once its agent has
      // started: a chat with no session yet (a new chat, the first message
      // after a restart) would otherwise sit where it was for the seconds
      // that its CLI takes to start. A send that then fails has still moved
      // the row, as a prompt the CLI turns away does.
      recordUserMessage?.(Date.now())
      // Kept until Studio answers it, from now: a reload or a restart while
      // the chat's session starts, or while the send is out, finds it and
      // settles it against the log rather than losing it. Its command id is
      // the one a send of these words was given back with, if it was.
      const commandId = commandIdFor(text)
      const draftSend = beginDraftSend({
        message,
        fromDraft,
        commandId,
        localTurnId,
        attachments: turnAttachments,
        metadata,
      })
      unlandedDraftSendsRef.current.set(localTurnId, draftSend)
      const activeSession = await ensureSession()
      const thisSend = { text, attachments: turnAttachments, metadata }
      const takeDownBubble = () => {
        setUserTurns((current) => current.filter((turn) => turn.id !== localTurnId))
        setTurnRequestedAt(null)
        if (pendingUserScrollIdRef.current === `user:${localTurnId}`) pendingUserScrollIdRef.current = null
      }
      // The turn never left: its bubble comes down with what it held going back
      // to the composer, its images unless new ones are staged there already.
      const giveBack = () => {
        takeDownBubble()
        if (!fromDraft) {
          setDraft((current) => (restoreAhead ? restoreRefusedText(current, text) : current || text))
          setDraftMetadata((current) => metadataAhead(metadata, current))
        }
        if (turnAttachments.length) setAttachments((current) => (current.length ? current : turnAttachments))
      }
      if (!activeSession) {
        unlandedDraftSendsRef.current.delete(localTurnId)
        finishDraftSend(draftSend, false)
        giveBack()
        // The session's own failure is already on the line; it is this send's.
        setActionError((current) => {
          const message = composerErrorMessage(current)
          return message ? { message, retry: thisSend } : current
        })
        sendInFlightRef.current = false
        setSendInFlight(false)
        setPending(null)
        return false
      }
      newChatAgentStarted(agentId, agentRef.current)
      setPending('sending')
      try {
        const result = await sendRecoveringSession({
          sessionId: activeSession,
          newCommandId: () => commandId,
          send: (onSession, commandId) =>
            transport.send({
              sessionId: onSession,
              message: text,
              localTurnId,
              skills: metadata.skillIds.map((id) => ({ id })),
              mentions: metadata.mentions,
              ...(files.length > 0 ? { files } : {}),
              mode: conversationMode,
              reasoningEffort,
              ...(turnAttachments.length > 0 ? { attachments: turnAttachments } : {}),
              commandId,
            }),
          restart: async () => {
            // A view that cannot start one (a paired machine's chat) keeps the one it has.
            if (!transport.capabilities.startSession) return null
            dropLostSession()
            return startSession()
          },
        })
        finishDraftSend(draftSend, result.ok)
        // The turn this view saw end had not let go of the chat there yet (one
        // this view did not send: Studio's own compaction, another device's
        // message): the caller keeps the message and sends it again shortly.
        if (
          !result.ok &&
          'code' in result &&
          result.code === 'busy' &&
          onBusy?.('retryAfterMs' in result ? result.retryAfterMs : undefined)
        ) {
          takeDownBubble()
          return true
        }
        // A failed send keeps the mode and effort the user chose. Rolling them
        // back would quietly turn a plan-mode resend into one that can write.
        if (!result.ok) {
          setActionError({ message: result.message, retry: thisSend })
          giveBack()
        }
        return result.ok
      } catch (err) {
        finishDraftSend(draftSend, false)
        giveBack()
        setActionError({
          message: errorMessage(err, appCopy.panels.agentChatView.couldNotSendTheMessage),
          retry: thisSend,
        })
        return false
      } finally {
        unlandedDraftSendsRef.current.delete(localTurnId)
        sendInFlightRef.current = false
        setSendInFlight(false)
        setPending(null)
      }
    },
    [
      ensureSession,
      startSession,
      dropLostSession,
      pending,
      recordUserMessage,
      startupSince,
      ahead,
      userTurns.length,
      transport,
      conversationMode,
      reasoningEffort,
      supportsSkills,
      beginDraftSend,
      finishDraftSend,
      commandIdFor,
      setDraft,
      setDraftMetadata,
    ],
  )

  // A send a reload or a restart cut off before Studio answered it, settled
  // once the chat's log is read: there, it is let go of; not there, it is
  // back in the composer, said so, with its pictures. Its command id stays
  // with the words, so sending them again cannot run a late copy twice.
  useEffect(() => {
    if (!pendingSend || !hydrated) return
    const landed = events.some(
      (event) => event.type === 'user_message' && readString(event.payload, 'localTurnId') === pendingSend.localTurnId,
    )
    const given = settlePendingSend(landed)
    if (!given) return
    if (given.attachments.length > 0) setAttachments((current) => (current.length > 0 ? current : given.attachments))
    showToast({
      tone: 'warn',
      title: appCopy.panels.agentChatView.yourLastMessageMayNot,
      description: appCopy.panels.agentChatView.itSBackInThe(given.picturesNotKept),
    })
  }, [pendingSend, hydrated, events, settlePendingSend])

  // Set further down, once the model picker and effort control it drives are
  // known; answers whether it handled the message.
  const runAppCommandRef = useRef<(text: string, attachments: number) => boolean>(() => false)
  // Set further down, once the chat's identity and draft are in hand: hands
  // the draft to main to send at `sendAt`.
  const scheduleDraftRef = useRef<() => Promise<void>>(async () => undefined)
  // A draft is on its way to be scheduled: another press schedules nothing, and
  // the box is typed in as usual. The ref is what a second press reads at once.
  const schedulingRef = useRef(false)
  const [scheduling, setScheduling] = useState(false)
  // A chat on another machine that holds its own queue (`hostQueue`): a
  // message queued while its turn runs is handed to that machine at once, and
  // that machine sends it when the turn ends, so it goes even if this one is
  // asleep or closed by then (owner report 2026-10-08). Where that machine
  // holds a message whole (`hostQueueAttachments`), its images, files, skills
  // and mentions go with it, uploaded first as a send's are, and nothing of it
  // stays here once it is held (owner ruling 2026-10-25: "once I press Enter
  // there shouldn't be anything sitting on my machine waiting"). A machine
  // that holds words only is handed words only: a message carrying more waits
  // here and goes with it when the turn ends, as before. And only while the
  // queue here is empty: a message refused there waits here, and what follows
  // it waits behind it here, so that they go in the order they were written.
  const hostQueue = transport.capabilities.hostQueue && transport.queue ? (binding.hostQueue ?? null) : null
  // Messages on their way to that machine, until it answers that it holds them.
  const [handingOff, setHandingOff] = useState<QueuedTurn[]>([])
  // One goes over at a time, so that they are held in the order they were
  // written however long the pictures of one take. Answers whether the last
  // one was held: once one was not, those behind it stay here with it.
  const handOffsRef = useRef<{ last: Promise<boolean>; left: number }>({ last: Promise.resolve(true), left: 0 })
  // Those that have not left yet, as their pictures and files are still going
  // up. A Stop takes them back, since a message that reaches the server after
  // it would start the agent again.
  const notLeftRef = useRef(new Set<QueuedTurn>())
  // The held messages that a click is acting on, so a second click asks once.
  const takingBackRef = useRef(new Set<string>())
  const handToHost = useCallback(
    async (turn: QueuedTurn, declines?: string): Promise<boolean> => {
      const queue = transport.queue
      if (!queue) return false
      setHandingOff((current) => [...current, turn])
      notLeftRef.current.add(turn)
      let left = false
      const handOffs = handOffsRef.current
      const before = handOffs.left > 0 ? handOffs.last : Promise.resolve(true)
      handOffs.left += 1
      const held = before.then(async (inOrder): Promise<{ ok: true } | { ok: false; message: string }> => {
        if (!inOrder) return { ok: false, message: appCopy.panels.agentChatView.oneAheadOfItWaits }
        if (!notLeftRef.current.has(turn))
          return { ok: false, message: appCopy.panels.agentChatView.stoppedBeforeItWent }
        const files = attachedFilesOf(turn.metadata.files)
        try {
          return await queue({
            key: chatKey,
            message: turn.text,
            ...(turn.attachments.length ? { attachments: turn.attachments } : {}),
            ...(turn.metadata.skillIds.length ? { skills: turn.metadata.skillIds.map((id) => ({ id })) } : {}),
            ...(turn.metadata.mentions.length ? { mentions: turn.metadata.mentions } : {}),
            ...(files.length ? { files } : {}),
            ...(declines === undefined ? {} : { declines }),
            leaves: () => (left = notLeftRef.current.delete(turn)),
          })
        } catch (err) {
          return {
            ok: false,
            message: errorMessage(err, appCopy.panels.agentChatView.theMessageDidNotReach),
          }
        }
      })
      handOffs.last = held.then((result) => result.ok)
      const result = await held
      handOffs.left -= 1
      setHandingOff((current) => current.filter((entry) => entry !== turn))
      if (result.ok) {
        notLeftRef.current.delete(turn)
        return true
      }
      // A Stop took it back: it is in the queue here already.
      if (!left && !notLeftRef.current.delete(turn)) return false
      // Not held there: it waits here, whole, ahead of anything written since,
      // and is never lost, though this view may have closed since it was sent.
      // Nothing is said above the composer: its row already
      // shows it waiting. Why it stayed is for the diagnostics log.
      putBackInQueue(turn)
      publishDiagnosticSync({
        level: 'info',
        source: 'workspace',
        title: appCopy.panels.agentChatView.queuedMessageKeptHere(serverName),
        message: result.message,
        workspaceId: chatKey.workspaceId,
        agentId: chatKey.agentId,
      })
      return false
    },
    [transport, chatKey, serverName, putBackInQueue],
  )
  // Whether a commit while the turn runs is handed to the machine running the chat.
  const handsQueueToHost =
    hostQueue !== null &&
    queuedTurns.length === 0 &&
    (transport.capabilities.hostQueueAttachments ||
      (carriedPictures.length === 0 &&
        !draftMetadata.mentions.length &&
        !draftMetadata.skillIds.length &&
        !draftMetadata.files.length))

  // Messages that go before anything written now: on their way to the server
  // that will hold them, or held there. One that it could not send blocks none,
  // nor does one that a Stop holds back: a new message goes ahead of it, and the
  // server lets it follow.
  const hostOnHold = Boolean(hostQueue?.messages.some((message) => message.onHold))
  const hostHasWaiting =
    handingOff.length > 0 ||
    Boolean(hostQueue?.messages.some((message) => message.failure === undefined && !message.onHold))

  // What "send it now" does for a queued message: a steer where both the
  // transport and the provider take one, else stop the turn and let the queue
  // send it the moment the session is free.
  const canSteer = transport.capabilities.steer && capabilities?.steer === true
  const turnTakes = {
    activeTurn: projection.activeTurn,
    awaitingApproval: projection.awaitingApproval,
    stopping: pending === 'stopping',
    steering: steeringTurnId !== null,
  }
  const queuedSendNow = queuedTurnSendNow({ ...turnTakes, canSteer })
  // Whether a message committed now may go into the turn, or stop it, rather
  // than wait for it: the person's choice decides which only while this holds.
  const sendNowAvailable = operate && !queuedSendNow.disabled
  // Set further down, beside the "Send now" it shares with the queued row.
  const steerTurnRef = useRef<(turn: QueuedTurn, declines?: string) => Promise<void>>(async () => undefined)
  // The request that a message sent now declines, set further down beside the
  // button that says so.
  const declinesRef = useRef<string | null>(null)
  // The one it declined when a send was pressed that waits (`waitsToSend`).
  const heldDeclineRef = useRef<string | null>(null)
  // Whether a send has to wait: for dictated words, then for a picture or a
  // file that is still being added. A press looks once more for the picture of
  // a comment that was not found; the send that waited for that does not.
  const waitedRef = useRef(false)
  const waitsToSend = useCallback(
    (action: DictationSendAction): boolean => {
      if (!waitedRef.current) lookAgain()
      const ready = !dictationRef.current || dictationRef.current.requestSend(action)
      if (ready && !attachmentHoldRef.current.holds(action)) return false
      heldDeclineRef.current = declinesRef.current
      return true
    },
    [lookAgain],
  )

  // Composer submit (Enter or the send affordance). Sends immediately when the
  // session is idle. While a turn runs the message queues by default, where it
  // stays in sight: the flush effect below sends it the moment the session
  // unlocks. Handing every mid-turn Enter straight to the turn lost messages
  // the running turn never took in, with nothing left in the queue to show for
  // them, so a steer is always a choice: the person's, in Settings ▸ Agents,
  // or for one message by Primary+Enter (`commitComposerNow`). A steer the
  // turn cannot take now queues instead, and one the runtime refuses goes back
  // to the queue, so a message is never lost to the race with the turn's end.
  // Dictation in this composer (set further down): a send pressed while it
  // records, or while its text is on the way, waits for the text.
  const dictationRef = useRef<DictationBinding | null>(null)
  // Set further down, where what each needs is known.
  const openPermissionMenuRef = useRef<() => void>(() => undefined)
  const copyPullRequestNumberRef = useRef<() => void>(() => undefined)
  const hasDraft =
    draft.trim() !== '' ||
    attachments.length > 0 ||
    draftMetadata.mentions.length > 0 ||
    draftMetadata.skillIds.length > 0 ||
    draftMetadata.files.length > 0
  // The draft as one message, out of the composer. The cap is the IPC
  // boundary's; trimming to it is right, hiding the trim is not: the user must
  // know which images did not make the queue.
  const takeDraft = useCallback((): QueuedTurn => {
    const { turn, dropped } = queueComposerDraft(trimMessageText(draft), carriedPictures, draftMetadata)
    clearDraft()
    setAttachments([])
    setActionError(queuedDropNotice(dropped))
    return turn
  }, [draft, carriedPictures, draftMetadata, clearDraft])
  const commitDraft = useCallback(
    (forceQueue: boolean): boolean => {
      if (waitsToSend(forceQueue ? 'queue' : 'send')) return false
      const text = trimMessageText(draft)
      // Typed while a New chat is still setting up, before its first message
      // has gone, or while the machine the chat runs on is not answering:
      // queued, as a reply typed while a turn runs is, and sent once the chat
      // is ready. Any other chat that cannot send yet keeps the words where
      // they are.
      if (readiness.kind !== 'ready') {
        if (!(startupHolding || waitsForMachine) || (!text && attachments.length === 0 && !draftMetadata.files.length))
          return false
        const turn = takeDraft()
        setQueuedTurns((current) => [...current, turn])
        return true
      }
      if (!hasDraft) return false
      // A time is picked: the draft is scheduled, whatever the turn is doing.
      if (sendAt !== null) {
        if (schedulingRef.current) return false
        void scheduleDraftRef.current()
        return true
      }
      // A command Studio answers itself, or one it will not send, is handled
      // here whatever the turn is doing: it never reaches the CLI or the queue.
      if (runAppCommandRef.current(text, attachments.length + draftMetadata.files.length)) return true
      // The person sent a message: a queue that stood still goes on after it.
      setQueueHeld(false)
      // A turn is running, or messages written before this one still wait: it
      // goes behind them.
      if (
        isConversationBusy(projection.activeTurn, projection.awaitingApproval, pending) ||
        steeringTurnId !== null ||
        hostHasWaiting ||
        (queuedTurns.length > 0 && !queueHeld)
      ) {
        const dispatch = forceQueue
          ? 'queue'
          : resolveComposerDispatch({
              busy: true,
              behavior: followUpBehavior,
              alternate: false,
              canSteer,
              sendNowAvailable,
            })
        const turn = takeDraft()
        // The draft alone: a message already queued keeps its place.
        if (declinesRef.current !== null && !forceQueue) void steerTurnRef.current(turn, declinesRef.current)
        else if (dispatch === 'steer') void steerTurnRef.current(turn)
        else if (handsQueueToHost) void handToHost(turn)
        // Ahead of a queue that stood still, as when nothing runs.
        else {
          if (hostOnHold) sentNowIdRef.current = turn.id
          setQueuedTurns((current) => (queueHeld || hostOnHold ? [turn, ...current] : [...current, turn]))
        }
        return true
      }
      void sendTurn(text, carriedPictures, draftMetadata, true).then((went) => {
        // Back in the composer, refused: what is queued does not go ahead of it.
        if (!went) setQueueHeld(true)
      })
      setAttachments([])
      return true
    },
    [
      readiness.kind,
      startupHolding,
      waitsForMachine,
      attachments,
      carriedPictures,
      draft,
      draftMetadata,
      hasDraft,
      takeDraft,
      projection.activeTurn,
      projection.awaitingApproval,
      pending,
      queuedTurns.length,
      queueHeld,
      hostOnHold,
      hostHasWaiting,
      steeringTurnId,
      sendTurn,
      sendAt,
      handsQueueToHost,
      handToHost,
      followUpBehavior,
      canSteer,
      sendNowAvailable,
    ],
  )
  const submitComposer = useCallback((): boolean => commitDraft(false), [commitDraft])
  // The draft to the queue, whatever Enter would do with it: Primary+Enter's
  // commit where Steer is the person's choice.
  const submitQueued = () => commitDraft(true)

  // Open the composer's right-click menu (1793). The clipboard read is awaited
  // before opening so Paste is never offered against an empty clipboard, and the
  // pointer/selection state is captured before it, because the event's target is
  // released once the handler returns. The menu key (Shift+F10) raises the same
  // event and is the keyboard path in; when it reports no pointer, the menu opens
  // at the field instead of the viewport corner.
  const openComposerMenu = useCallback(async (event: MouseEvent, field: ComposerFieldHandle) => {
    event.preventDefault()
    const rect = field.getBoundingClientRect()
    const keyboardInvoked = event.clientX === 0 && event.clientY === 0
    const x = keyboardInvoked ? rect.left : event.clientX
    const y = keyboardInvoked ? rect.bottom : event.clientY
    const selectionStart = field.selectionStart ?? 0
    const selectionEnd = field.selectionEnd ?? selectionStart
    const clipboardText = await readClipboardText()
    setComposerMenu({ x, y, selectionStart, selectionEnd, clipboardText })
  }, [])

  // Replace the menu's captured selection with `text` ('' for a plain cut) and
  // put the caret after what was inserted.
  const replaceComposerSelection = useCallback(
    (menu: Pick<ComposerMenuState, 'selectionStart' | 'selectionEnd'>, text: string) => {
      setDraft((current) => current.slice(0, menu.selectionStart) + text + current.slice(menu.selectionEnd))
      pendingCaretRef.current = menu.selectionStart + text.length
    },
    [setDraft],
  )

  // Apply the caret position a menu edit asked for, once the rewritten draft has
  // rendered. Focus comes back to the field so the user can keep typing.
  useEffect(() => {
    const caret = pendingCaretRef.current
    if (caret === null) return
    pendingCaretRef.current = null
    const field = composerRef.current
    if (!field) return
    field.focus()
    field.setSelectionRange(caret, caret)
  }, [draft])

  // A queued message refused busy waits this out before it goes again
  // (`keepQueued` below), and how many times running it has been refused.
  const [queuedRetryWaiting, setQueuedRetryWaiting] = useState(false)
  const queuedRetryTimerRef = useRef<number | null>(null)
  const queuedBusyRefusalsRef = useRef(0)
  // The message that the person asked for now: it is the next one to go.
  const sentNowIdRef = useRef<string | null>(null)
  useEffect(
    () => () => {
      if (queuedRetryTimerRef.current !== null) window.clearTimeout(queuedRetryTimerRef.current)
    },
    [],
  )

  // Auto-send the first queued message as a follow-up turn once the session
  // idles; the next one waits for that turn's end, and goes the same way.
  // Gated on the same busy signal the submit uses, so it never races the guard;
  // sendTurn's own `pending` guard prevents a re-entrant double send.
  useEffect(() => {
    const turn = queuedTurns[0]
    if (!turn || readiness.kind !== 'ready') return
    // A queue that stands still, and what the server holds or is being handed,
    // which was written before it and goes first: none of them keeps back the
    // one that the person asked for now.
    if ((queueHeld || hostHasWaiting || hostOnHold) && sentNowIdRef.current !== turn.id) return
    // New chat's first message goes first; what was queued behind it waits for its turn.
    if (startupPending) return
    if (isConversationBusy(projection.activeTurn, projection.awaitingApproval, pending)) return
    // A steer still on its way counts as the turn: the send that it closed
    // settles before the turn it opened is on screen.
    if (steeringTurnId !== null) return
    // "Stop and send" can see the turn end before the send that started it
    // settles; sendTurn would refuse the message then, and it would be lost.
    if (sendInFlight || sendInFlightRef.current) return
    // Refused busy a moment ago: it goes again once the wait is up.
    if (queuedRetryWaiting) return
    const { text, attachments: queuedAttachments, metadata } = turn
    setQueuedTurns((current) => current.filter((entry) => entry.id !== turn.id))
    let refusedBusy = false
    // The turn's end reaches this view before the chat there has let go of
    // it, for a turn this view did not send (Studio's own compaction, another
    // device's message), and the send is refused busy. The message stays
    // queued, ahead of anything queued since, and goes again shortly; only
    // after a run of refusals does it come back to the composer, said so.
    const keepQueued = (retryAfterMs: number | undefined): boolean => {
      if (queuedBusyRefusalsRef.current >= QUEUED_BUSY_RETRIES) {
        queuedBusyRefusalsRef.current = 0
        return false
      }
      queuedBusyRefusalsRef.current += 1
      refusedBusy = true
      setQueuedTurns((current) => [turn, ...current])
      setQueuedRetryWaiting(true)
      if (queuedRetryTimerRef.current !== null) window.clearTimeout(queuedRetryTimerRef.current)
      queuedRetryTimerRef.current = window.setTimeout(() => {
        queuedRetryTimerRef.current = null
        setQueuedRetryWaiting(false)
      }, queuedBusyRetryDelay(retryAfterMs))
      return true
    }
    void sendTurn(text, queuedAttachments, metadata, false, true, false, keepQueued).then((went) => {
      if (!refusedBusy) queuedBusyRefusalsRef.current = 0
      // Back in the composer, refused: the next one does not go ahead of it.
      if (!went) setQueueHeld(true)
    })
  }, [
    queuedTurns,
    queueHeld,
    hostOnHold,
    hostHasWaiting,
    queuedRetryWaiting,
    readiness.kind,
    startupPending,
    projection.activeTurn,
    projection.awaitingApproval,
    pending,
    steeringTurnId,
    sendInFlight,
    sendTurn,
  ])

  // The launcher's prompt is this chat's first message: Enter there starts the
  // agent on what was typed, as a terminal agent's startup prompt does, so it is
  // sent here the moment the provider is ready and the history has loaded —
  // never left in the composer for a second Enter. One-shot: the record is
  // cleared before the send, so a remount cannot send it twice. A chat whose
  // provider cannot start keeps the text as its draft instead of dropping it.
  //
  // The launcher's images go with it as images, read from the files it holds
  // them in and prepared the way a pasted path's are, so the first message
  // carries them exactly as a later one does. A provider that reads no images
  // is given their paths after the text instead, as a terminal agent is; an
  // image that cannot be read leaves the text as the draft, with the reason.
  const startupPrompt = agent?.chatStartupPrompt
  const startupImages = agent?.chatStartupImages
  // The files New chat attached by path go with it as this chat's own send
  // would carry them: beside the words, drawn as cards in its first bubble.
  const startupFiles = agent?.chatStartupFiles
  const startupTakesImages = readiness.kind === 'ready' && capabilities?.images === true
  const startupHandledRef = useRef(false)
  // A New chat still waiting on its worktree holds the message (it has no
  // root, so no history to hydrate); one whose worktree could not be made
  // gives it back to the composer, as a chat whose provider cannot start does.
  const worktreeFailed = readiness.kind === 'worktree-failed'
  useEffect(() => {
    if (
      (!startupPrompt && !startupImages?.length && !startupFiles?.length) ||
      startupHandledRef.current ||
      (!hydrated && !worktreeFailed)
    )
      return
    if (
      readiness.kind === 'loading' ||
      readiness.kind === 'preparing-worktree' ||
      readiness.kind === 'installing-agent'
    )
      return
    startupHandledRef.current = true
    updateBinding({ chatStartupPrompt: undefined, chatStartupImages: undefined, chatStartupFiles: undefined })
    const started = userTurns.length > 0 || shape.hasUserMessage
    if (started) return
    const text = startupPrompt ?? ''
    const paths = startupImages ?? []
    // The message carries the launcher's own files. The draft is not part of
    // it: a chat that waited on its worktree took type-ahead, whose mentions
    // and files stay with the words they were typed with.
    const metadata = { skillIds: [], mentions: [], files: startupFiles ?? [] }
    // Left as the draft, the files are its cards again, and the message goes
    // back ahead of anything typed while the chat waited.
    const keepAsDraft = (words: string) => {
      setDraft((current) => restoreRefusedText(current, words))
      if (startupFiles?.length) setDraftMetadata((current) => metadataAhead({ files: startupFiles }, current))
    }
    if (!startupTakesImages) {
      const withPaths = [text, ...paths.map(quotePromptPath)].filter(Boolean).join(' ')
      if (readiness.kind !== 'ready') keepAsDraft(withPaths)
      else void sendTurn(withPaths, [], metadata, false, false, true)
      return
    }
    if (paths.length === 0) {
      void sendTurn(text, [], metadata, false, false, true)
      return
    }
    // A reply sent while these are read goes after this message, not without it.
    const sendFirst = async () => {
      setAttachingCount((count) => count + paths.length)
      let failure: string | null = null
      const turnAttachments: ConversationImageAttachment[] = []
      try {
        const read = await readPastedImagePaths(paths)
        if (!read.ok) failure = read.message
        else
          for (const file of read.files) {
            attachmentSeqRef.current += 1
            turnAttachments.push(await readImageAttachment(file, `att-${attachmentSeqRef.current}-${Date.now()}`))
          }
      } catch (err) {
        failure = errorMessage(err, appCopy.panels.agentChatView.thatImageCouldNotBe)
      } finally {
        setAttachingCount((count) => Math.max(0, count - paths.length))
      }
      if (failure) {
        keepAsDraft(text)
        setActionError(refusedAttaching(failure))
        return
      }
      void sendTurn(text, turnAttachments, metadata, false, false, true)
    }
    void trackAttaching(sendFirst())
  }, [
    startupPrompt,
    startupImages,
    startupFiles,
    startupTakesImages,
    hydrated,
    worktreeFailed,
    readiness.kind,
    userTurns.length,
    shape.hasUserMessage,
    sendTurn,
    setDraft,
    setDraftMetadata,
    updateBinding,
    trackAttaching,
    refusedAttaching,
  ])

  // Replies queued behind a New chat's first message, whose worktree then
  // could not be made: the first message is back in the composer, and they
  // wait for it to be sent rather than going ahead of it.
  useEffect(() => {
    if (readiness.kind === 'worktree-failed' && queuedTurns.length) setQueueHeld(true)
  }, [readiness.kind, queuedTurns.length])

  // Stage images for the next turn. Each file is read and resampled on its own
  // so one unreadable file never drops the rest of a multi-image paste; the
  // first refusal is what the composer reports, and the rest still attach.
  const attachFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return
      let firstError: string | null = null
      // Refuse on type and count first, so the "Reading N images…" state counts
      // only what is actually being read.
      const readable: File[] = []
      for (const file of files) {
        const rejection = attachmentRejection(file, attachments.length + readable.length)
        if (rejection) firstError ??= rejection
        else readable.push(file)
      }
      if (readable.length === 0) {
        setActionError(firstError)
        return
      }

      const accepted: ConversationImageAttachment[] = []
      setAttachingCount((count) => count + readable.length)
      try {
        for (const file of readable) {
          attachmentSeqRef.current += 1
          try {
            accepted.push(await readImageAttachment(file, `att-${attachmentSeqRef.current}-${Date.now()}`))
          } catch (err) {
            firstError ??= errorMessage(err, appCopy.panels.agentChatView.thatImageCouldNotBe)
          }
        }
      } finally {
        setAttachingCount((count) => Math.max(0, count - readable.length))
      }
      // The slice is the invariant, not the user-facing rule: the per-file check
      // above already reported the cap, this only holds it under overlapping
      // batches (a paste landing while a drop is still reading).
      if (accepted.length > 0) {
        setAttachments((current) => [...current, ...accepted].slice(0, MAX_ATTACHMENTS_PER_TURN))
      }
      setActionError(firstError === null ? null : refusedAttaching(firstError))
    },
    [attachments.length, refusedAttaching],
  )

  // Attach the images a pasted list of paths names, reading them now — the
  // file may be a screenshot's temporary copy that is gone minutes later. A
  // paste that cannot be read is put back as the text it was, at the caret it
  // was pasted at, with the reason on the composer's error line.
  const attachPastedPaths = async (paths: string[], text: string, selectionStart: number, selectionEnd: number) => {
    setAttachingCount((count) => count + paths.length)
    let read: Awaited<ReturnType<typeof readPastedImagePaths>>
    try {
      read = await readPastedImagePaths(paths)
    } finally {
      setAttachingCount((count) => Math.max(0, count - paths.length))
    }
    if (read.ok) {
      await attachFiles(read.files)
      return
    }
    setDraft((current) => current.slice(0, selectionStart) + text + current.slice(selectionEnd))
    pendingCaretRef.current = selectionStart + text.length
    setActionError(refusedAttaching(read.message))
  }

  const removeAttachment = useCallback((id: string) => {
    setAttachments((current) => current.filter((entry) => entry.id !== id))
  }, [])

  // Approval/question cards resolve mid-turn on stateful providers — while the
  // sendTurn promise is still pending — so they get their own busy latch
  // instead of the composer's `pending` (which would deadlock the card: the
  // turn cannot finish until the card is answered).
  const [respondingRequestId, setRespondingRequestId] = useState<string | null>(null)
  const resolveApproval = useCallback(
    async (
      requestId: string,
      approved: boolean,
      answers?: Record<string, string>,
      decision?: ConversationApprovalDecision,
    ) => {
      if (respondingRequestId) return
      setActionError(null)
      setRespondingRequestId(requestId)
      try {
        // A question that no turn waits on can outlive the session that asked it.
        const answeringIn = sessionId ?? (await ensureSession())
        if (!answeringIn) return
        const result = await transport.respond({
          sessionId: answeringIn,
          requestId,
          approved,
          answers,
          decision,
        })
        if (!result.ok) setActionError(forgetLostSession(result) ? LOST_REQUEST : result.message)
        else if (
          approved &&
          shapeEntries.some(
            (entry) => entry.kind === 'approval' && entry.requestId === requestId && entry.requestKind === 'plan',
          )
        ) {
          updateBinding({ conversationMode: 'default' })
        }
      } catch (err) {
        setActionError(errorMessage(err, appCopy.panels.agentChatView.couldNotRecordTheApproval))
      } finally {
        setRespondingRequestId(null)
      }
    },
    [sessionId, ensureSession, respondingRequestId, shapeEntries, updateBinding, transport, forgetLostSession],
  )

  // "Allow and switch to …" on a permission card: this request is allowed
  // once, and only then does the chat move to the looser mode, which answers
  // the requests still waiting that it covers. The order keeps the person's
  // own answer theirs — the switch never answers, or relabels, the card they
  // clicked — and a refused allow (the request was already answered) leaves
  // the mode where it was.
  const approveAndSwitchMode = useCallback(
    async (requestId: string, next: CliPermissionPreset) => {
      if (!sessionId || respondingRequestId) return
      setActionError(null)
      setRespondingRequestId(requestId)
      let allowed = false
      try {
        const result = await transport.respond({ sessionId, requestId, approved: true, decision: 'once' })
        if (result.ok) allowed = true
        else setActionError(forgetLostSession(result) ? LOST_REQUEST : result.message)
      } catch (err) {
        setActionError(errorMessage(err, appCopy.panels.agentChatView.couldNotRecordTheApproval))
      } finally {
        setRespondingRequestId(null)
      }
      if (allowed) await changePermissionPreset(next)
    },
    [sessionId, respondingRequestId, transport, changePermissionPreset, forgetLostSession],
  )

  const interrupt = useCallback(async () => {
    if (!sessionId || pending === 'stopping') return false
    setPending('stopping')
    try {
      const result = await transport.interrupt({ sessionId })
      // A session that is gone has nothing running to stop.
      if (!result.ok && !forgetLostSession(result)) setActionError(result.message)
      return result.ok
    } catch (err) {
      setActionError(errorMessage(err, appCopy.panels.agentChatView.couldNotInterruptTheTurn))
      return false
    } finally {
      setPending(null)
    }
  }, [sessionId, pending, transport, forgetLostSession])
  // The person's Stop, which also holds what waits in the queue: the server
  // holds its own part, and one still on its way there comes back to the queue
  // here. "Stop and send" is `interrupt` alone.
  const stopPressedAtRef = useRef(0)
  // A click of the pointer only: a key press on the button is no second click.
  const isSecondStopClick = (event: React.MouseEvent) =>
    event.detail > 0 && Date.now() - stopPressedAtRef.current < STOP_PRESS_GUARD_MS
  // The runtime answers a stop before the turn has ended. Until it has, Stop says
  // that it was heard; an agent that goes on regardless can be told again.
  const [stopHeard, setStopHeard] = useState(false)
  useEffect(() => {
    if (!stopHeard) return
    if (!projection.activeTurn) {
      setStopHeard(false)
      return
    }
    const timer = window.setTimeout(() => setStopHeard(false), STOP_HEARD_MS)
    return () => window.clearTimeout(timer)
  }, [stopHeard, projection.activeTurn])
  const stopping = pending === 'stopping' || stopHeard
  const stopResponding = () => {
    stopPressedAtRef.current = Date.now()
    const takenBack = [...notLeftRef.current]
    notLeftRef.current.clear()
    if (takenBack.length) {
      setHandingOff((current) => current.filter((turn) => !takenBack.includes(turn)))
      setQueuedTurns((current) => [...takenBack, ...current])
    }
    if (takenBack.length || queuedTurns.length) setQueueHeld(true)
    setStopHeard(true)
    void interrupt().then((heard) => {
      if (!heard) setStopHeard(false)
    })
  }

  // One agent stopped from its lane, leaving the chat and its turn running.
  // The lane ends when the agent reports it stopped; a refusal is said where
  // every other action's is.
  const stopSubagentEnabled =
    operate && capabilities?.stopSubagent === true && typeof transport.stopSubagent === 'function'
  const stopSubagent = useMemo(
    () =>
      stopSubagentEnabled && sessionId
        ? async (toolUseId: string): Promise<boolean> => {
            try {
              const result = await transport.stopSubagent!({ sessionId, toolUseId })
              if (!result.ok && !forgetLostSession(result)) setActionError(result.message)
              return result.ok
            } catch (err) {
              setActionError(errorMessage(err, appCopy.panels.agentChatView.couldNotStopTheAgent))
              return false
            }
          }
        : null,
    [stopSubagentEnabled, sessionId, transport, forgetLostSession],
  )

  // A side question (sideQuestion.tsx), asked of the chat's session — started
  // first when this view holds none, as a send starts it — and kept out of the
  // chat. The session a question went to is remembered by its id, so closing
  // the drawer calls it off there; one closed before its session started is
  // never asked.
  const sideQuestionEnabled =
    operate &&
    capabilities?.sideQuestion === true &&
    typeof transport.askSideQuestion === 'function' &&
    typeof transport.cancelSideQuestion === 'function'
  // Held across the API's renewals: starting the session for a question
  // renews it, and the drawer's close must still find where that one went.
  const sideQuestionsAsked = useRef(new Map<string, string>())
  const sideQuestionsCalledOff = useRef(new Set<string>())
  const sideQuestionApi = useMemo<SideQuestionApi | null>(() => {
    if (!sideQuestionEnabled) return null
    const askedOf = sideQuestionsAsked.current
    const calledOff = sideQuestionsCalledOff.current
    return {
      async ask({ requestId, question, history }) {
        const started = await ensureSession()
        if (calledOff.delete(requestId))
          return { ok: false, cancelled: true, message: appCopy.panels.agentChatView.theSideQuestionWasCalled }
        if (!started) return { ok: false, message: appCopy.panels.agentChatView.theChatCouldNotBe }
        askedOf.set(requestId, started)
        try {
          const result = await transport.askSideQuestion!({
            sessionId: started,
            requestId,
            question,
            ...(history.length ? { history } : {}),
          })
          if (!result.ok && !result.cancelled && forgetLostSession(result))
            return { ok: false, message: appCopy.panels.agentChatView.theChatSSessionEnded }
          return result
        } finally {
          askedOf.delete(requestId)
        }
      },
      cancel(requestId) {
        const asked = askedOf.get(requestId)
        if (!asked) {
          calledOff.add(requestId)
          return
        }
        void transport.cancelSideQuestion!({ sessionId: asked, requestId }).catch(() => undefined)
      },
    }
  }, [sideQuestionEnabled, ensureSession, transport, forgetLostSession])
  const sideQuestion = useSideQuestion(sideQuestionApi)
  // The drawer mounts where the chat can be asked one, and otherwise once a
  // kept side question first opens it: a chat that can ask none redraws no
  // drawer per keystroke until then, and keeps it for the slide shut after.
  const [sideQuestionDrawerShown, setSideQuestionDrawerShown] = useState(false)
  if (sideQuestion.open && !sideQuestionDrawerShown) setSideQuestionDrawerShown(true)
  // Whether it opened: a chat with no reply yet has nothing to ask about.
  const openSideQuestionRef = useRef<(question?: string) => boolean>(() => false)

  // Send a queued message into the running turn (a steer). It skips sendTurn's
  // `pending` latch on purpose: that latch belongs to the send whose turn is
  // running, which settles only when this one takes the turn over. The bubble
  // is optimistic as any send's is, and lands where the runtime delivered it.
  // A refused steer goes back to the head of the queue, so it still goes when
  // the turn ends rather than being lost.
  const putBackQueued = (turn: QueuedTurn) => setQueuedTurns((current) => [turn, ...current])
  // One that `declines` a request goes with the refusal, or right after it.
  const steerTurn = async (turn: QueuedTurn, declines?: string) => {
    // The queue was emptied to hand this message over; with no session to
    // take it, it goes back rather than vanishing.
    if (!sessionId) {
      putBackQueued(turn)
      return
    }
    const metadata = supportsSkills ? turn.metadata : { ...turn.metadata, skillIds: [] }
    const text = trimMessageText(turn.text)
    const files = attachedFilesOf(metadata.files)
    const localTurnId = `user-${userTurns.length}-${Date.now()}`
    setActionError(null)
    setSteeringTurnId(localTurnId)
    // An optimistic bubble, which the `user_message` echoing its id replaces.
    {
      pendingUserScrollIdRef.current = `user:${localTurnId}`
      setUserTurns((current) => [
        ...current,
        {
          id: localTurnId,
          text,
          createdAt: Date.now(),
          mentions: metadata.mentions,
          ...(files.length > 0 ? { files } : {}),
          skills: metadata.skillIds,
          ...(turn.attachments.length > 0 ? { attachments: turn.attachments } : {}),
        },
      ])
    }
    recordUserMessage?.(Date.now())
    // The send settles only when the turn the steer opened does, so a failure
    // can arrive after the message was already written to the conversation.
    // Queueing that one again would send it twice; only a message that never
    // landed goes back to the head of the queue.
    const requeue = (message: string) => {
      // An agent that takes no words in its turn gets them as the next message,
      // ahead of what waits, and its row in the queue says so.
      if (declines === undefined) setActionError(message)
      else sentNowIdRef.current = turn.id
      if (landedSteerIdsRef.current.has(localTurnId)) return
      setUserTurns((current) => current.filter((entry) => entry.id !== localTurnId))
      putBackQueued(turn)
    }
    const outgoing = {
      message: text,
      localTurnId,
      skills: metadata.skillIds.map((id) => ({ id })),
      mentions: metadata.mentions,
      ...(files.length > 0 ? { files } : {}),
      mode: conversationMode,
      reasoningEffort,
      ...(turn.attachments.length > 0 ? { attachments: turn.attachments } : {}),
    }
    try {
      // A server that restarted no longer holds the session or its turn: the
      // chat's session starts again and the message goes as a turn of its own.
      const result = await steerRecoveringSession({
        sessionId,
        steer: (onSession) =>
          transport.send({
            ...outgoing,
            sessionId: onSession,
            steer: true,
            ...(declines === undefined ? {} : { declines }),
          }),
        send: (onSession, commandId) => transport.send({ ...outgoing, sessionId: onSession, commandId }),
        restart: async () => {
          if (!transport.capabilities.startSession) return null
          dropLostSession()
          return startSession()
        },
      })
      if (!result.ok && 'untilTurnEnds' in result && result.untilTurnEnds) {
        // A command, which never goes into a running turn, or words for an agent
        // that takes none in its turn: it waits in the queue as if it had been
        // queued, which its row shows. Words that declined a request go ahead
        // of what waits there.
        setUserTurns((current) => current.filter((entry) => entry.id !== localTurnId))
        if (declines !== undefined) sentNowIdRef.current = turn.id
        if (handsQueueToHost) void handToHost(turn, declines)
        else putBackQueued(turn)
      } else if (!result.ok) {
        forgetLostSession(result)
        requeue(result.message)
      } else if ('notice' in result && result.notice && !landedSteerIdsRef.current.has(localTurnId)) {
        // The turn could not take it, and its server holds it for the turn's end.
        setUserTurns((current) => current.filter((entry) => entry.id !== localTurnId))
      }
    } catch (err) {
      requeue(errorMessage(err, appCopy.panels.agentChatView.couldNotSendTheMessage))
    } finally {
      landedSteerIdsRef.current.delete(localTurnId)
      setSteeringTurnId((current) => (current === localTurnId ? null : current))
    }
  }
  steerTurnRef.current = steerTurn

  // The steer is delivered once its own `user_message` replaces the optimistic
  // bubble; the queue may hand over the next one from then on. The id is kept
  // until its send settles, so a late failure knows the message is already in.
  useEffect(() => {
    if (steeringTurnId === null) return
    const landed = shapeEntries.some(
      (entry) => entry.kind === 'user' && entry.id === steeringTurnId && entry.seq !== undefined,
    )
    if (!landed) return
    landedSteerIdsRef.current.add(steeringTurnId)
    setSteeringTurnId(null)
  }, [steeringTurnId, shapeEntries])

  // What a server that holds a message is asked to do with it, once at a time.
  // One already on its way stays where it is, and the refusal says so.
  const askHost = async (
    message: MeshQueuedMessage,
    act: (held: { key: typeof chatKey; queuedId: string }) => Promise<{ ok: true } | { ok: false; message: string }>,
    couldNot: string,
  ): Promise<boolean> => {
    if (takingBackRef.current.has(message.id)) return false
    takingBackRef.current.add(message.id)
    try {
      const result = await act({ key: chatKey, queuedId: message.id })
      if (!result.ok) setActionError(result.message)
      return result.ok
    } catch (err) {
      setActionError(errorMessage(err, couldNot))
      return false
    } finally {
      takingBackRef.current.delete(message.id)
    }
  }

  // What Send now does for a message its server holds, and for one held here,
  // also while nothing runs and the queue stands still. A command never goes
  // into a turn; the server says which of its messages is one, and one here is
  // judged as the runtime will judge it.
  const hostSendNow = (message: MeshQueuedMessage) =>
    queuedTurnSendNow({ ...turnTakes, canSteer: canSteer && !message.command, held: message.onHold === true })
  const heldSendNow = (turn: QueuedTurn) =>
    queuedTurnSendNow({
      ...turnTakes,
      canSteer: canSteer && leadingSlashCommand(turn.text, commandCatalog?.commands) === null,
      held: queueHeld || hostOnHold,
    })

  // The first message to go, sent now as its row's Send now sends it: ⌘↵
  // with nothing typed, and `chat.queued.sendNow`.
  const sendFirstQueuedNow = () => {
    const held = hostQueue?.messages.find((message) => message.failure === undefined)
    if (held) sendHostQueuedNow(held)
    else if (queuedTurns[0]) sendQueuedNow(queuedTurns[0])
  }
  const sendFirstQueuedNowRef = useRef(sendFirstQueuedNow)
  sendFirstQueuedNowRef.current = sendFirstQueuedNow

  // One message now, whether it waits in the queue here or was only just
  // written; the others keep their places.
  const sendQueuedNow = (turn: QueuedTurn) => {
    const others = (current: QueuedTurn[]) => current.filter((entry) => entry.id !== turn.id)
    const sendNow = heldSendNow(turn)
    if (sendNow.disabled || !operate) {
      setQueuedTurns((current) => (current.includes(turn) ? current : [...current, turn]))
      return
    }
    if (projection.activeTurn && sendNow.kind === 'steer') {
      setQueuedTurns(others)
      void steerTurn(turn)
      return
    }
    sentNowIdRef.current = turn.id
    setQueuedTurns((current) => [turn, ...others(current)])
    if (projection.activeTurn) void interrupt()
  }

  // What a Stop held back goes on, here and on the server.
  const resumeQueue = () => {
    setQueueHeld(false)
    if (!hostOnHold || !transport.resumeQueued) return
    const failed = appCopy.panels.agentChatView.couldNotResumeTheQueue
    transport.resumeQueued({ key: chatKey }).then(
      (result) => {
        if (!result.ok) setActionError(result.message)
      },
      (err: unknown) => setActionError(errorMessage(err, failed)),
    )
  }

  // The server sends the message it holds: into the turn, which goes on with
  // its agents (owner report 2026-10-24: a held message sent now ended the
  // turn and the helper it was running), or in place of it where the row says
  // "Stop and send". It goes from there whole, its pictures and files with it.
  const sendHostQueuedNow = (message: MeshQueuedMessage) => {
    const { sendQueuedNow: send } = transport
    if (!send || hostSendNow(message).disabled || !operate) return
    void askHost(message, send, appCopy.panels.agentChatView.theMessageCouldNotBe)
  }
  // A click on a queued message: its words, skills, mentions, files and
  // pictures come back into the composer, ahead of what is typed there.
  const editQueuedTurn = (turn: QueuedTurn) => {
    setDraft((current) => [turn.text, current].filter(Boolean).join('\n'))
    setDraftMetadata((current) => metadataAhead(turn.metadata, current))
    setAttachments((current) => [...turn.attachments, ...current].slice(0, MAX_ATTACHMENTS_PER_TURN))
    removeQueuedTurn(turn)
    composerRef.current?.focus()
  }
  const removeQueuedTurn = (turn: QueuedTurn) =>
    setQueuedTurns((current) => current.filter((entry) => entry.id !== turn.id))
  // ⌥↑ in the composer (`chat.queued.editLast`): the last queued message, the
  // lowest row above the field, taken back. Whether there was one to edit.
  const editLastQueued = (): boolean => {
    const last = queuedTurns.at(-1)
    if (last) {
      editQueuedTurn(last)
      return true
    }
    const held = operate && transport.cancelQueued ? hostQueue?.messages.at(-1) : undefined
    if (!held) return false
    void takeBackHostQueued(held)
    return true
  }

  // Taken back from the server that holds it first, so that it cannot go as
  // well as be let go of here.
  const removeHostQueued = async (message: MeshQueuedMessage): Promise<boolean> =>
    transport.cancelQueued
      ? askHost(message, transport.cancelQueued, appCopy.panels.agentChatView.couldNotRemoveQueuedMessage)
      : false
  // A click on one: its words, skills and mentions come back into the
  // composer. Its pictures and files are that server's copies, which go with
  // the held message, so the line says to attach them again.
  const takeBackHostQueued = async (message: MeshQueuedMessage) => {
    if (!(await removeHostQueued(message))) return
    setDraft((current) => [message.text, current].filter(Boolean).join('\n'))
    if (message.skills?.length || message.mentions?.length)
      setDraftMetadata((current) => metadataAhead({ skillIds: message.skills, mentions: message.mentions }, current))
    // The marked copies of what its comments are on are made again from its words.
    const marked = commentedPictures(message.text)
    const images = message.images?.filter((name) => !marked.some((picture) => isMarkedCopy(name, picture)))
    const left = heldMessageCarries({ images, files: message.files })
    if (left)
      setActionError(
        appCopy.panels.agentChatView.couldNotRestoreAttachments(
          left,
          hostQueue?.machineName ?? appCopy.panels.agentChatView.theOtherMachine,
        ),
      )
    composerRef.current?.focus()
  }
  const moveHostQueued = (id: string, beforeId?: string) => {
    const message = hostQueue?.messages.find((entry) => entry.id === id)
    if (!message || !transport.moveQueued) return
    const { moveQueued } = transport
    void askHost(
      message,
      (held) => moveQueued({ ...held, ...(beforeId === undefined ? {} : { beforeId }) }),
      appCopy.panels.agentChatView.couldNotMoveQueuedMessage,
    )
  }

  // A draft handed to the server to go now, in place of the turn: named there
  // only once the server lists it, so it is sent on as soon as it does.
  const sendOnceHeldRef = useRef<{ text: string; before: Set<string> } | null>(null)
  useEffect(() => {
    const awaited = sendOnceHeldRef.current
    if (!awaited) return
    const message = hostQueue?.messages.find((entry) => !awaited.before.has(entry.id) && entry.text === awaited.text)
    if (!message) return
    sendOnceHeldRef.current = null
    sendHostQueuedNow(message)
  })

  // ⌘↵ / Ctrl+↵ (and a Primary-click on send): the other of what Enter does
  // while the agent works. Idle, the message is sent and the window moves on
  // to the next chat, as the chat step (`workspace.switch.next`) does, to
  // fire off one task and go to the next. With Steer chosen, the draft queues.
  // Otherwise the draft goes at once, ahead of the queue: steered into the
  // turn, or, where the provider cannot take it, sent once the turn is
  // stopped. With nothing typed, the first queued message goes so.
  const commitComposerNow = () => {
    if (waitsToSend('now')) return
    // A time is picked: ⌘↵ schedules, as Enter does.
    if (sendAt !== null) {
      submitComposer()
      return
    }
    if (!isConversationBusy(projection.activeTurn, projection.awaitingApproval, pending) && steeringTurnId === null) {
      if (submitComposer()) runAppCommand('workspace.switch.next')
      return
    }
    const dispatch = resolveComposerDispatch({
      busy: true,
      behavior: followUpBehavior,
      alternate: true,
      canSteer,
      sendNowAvailable,
    })
    if (hasDraft && dispatch === 'queue') {
      submitQueued()
      return
    }
    if (!hasDraft) {
      sendFirstQueuedNow()
      return
    }
    const turn = takeDraft()
    // Held by the server that runs the chat, which then stops the turn for it.
    // A steer goes into that turn instead.
    if (handsQueueToHost && dispatch !== 'steer') {
      sendOnceHeldRef.current = {
        text: turn.text,
        before: new Set(hostQueue?.messages.map((message) => message.id)),
      }
      void handToHost(turn).then((held) => {
        if (!held) sendOnceHeldRef.current = null
      })
      return
    }
    // A new message, so a queue that stood still goes on after it.
    setQueueHeld(false)
    sendQueuedNow(turn)
  }
  // Dictation into this composer (agentChat/dictation/): on the chat's own
  // BuildDog, or this window's own where that one has no speech provider
  // (`dictationReach.ts`). Its text goes through the draft hook above, and a
  // send that waited for it goes the way that the person pressed it.
  waitedSendRef.current = (action) => {
    // Another card is up than the one that was there at the press: the words decline neither.
    if (heldDeclineRef.current !== declinesRef.current) declinesRef.current = null
    waitedRef.current = true
    try {
      if (action === 'queue') submitQueued()
      else if (action === 'now') commitComposerNow()
      else if (action === 'sendAndNew') {
        if (submitComposer()) runAppCommand('chat.new')
      } else submitComposer()
    } finally {
      waitedRef.current = false
    }
  }
  const [dictationUnsupported] = useState(() => dictationUnsupportedReason())
  const dictation = useDictation({
    home: chatDictationHome(address, agentId),
    transport,
    unsupported: dictationUnsupported,
    draft,
    setDraft,
    caret: () => composerCaretRef.current,
    composerFocused: () => {
      const active = document.activeElement
      return Boolean(active && shellRef.current?.contains(active) && active.closest('[data-composer-field]'))
    },
    placeCaret: (caret) => {
      pendingCaretRef.current = caret
    },
    send: (action) => waitedSendRef.current(action),
    left: useThreadLeft(),
  })
  dictationRef.current = dictation.reach && !residentThread ? dictation : null
  // Esc throws a recording away from anywhere in this chat's view, once a
  // menu or a dialog that is open has had it. In the composer its own key
  // handler takes it first, below.
  const dictationDiscard = dictation.discard
  const dictationHolds =
    dictation.snapshot.phase === 'recording' ||
    dictation.snapshot.phase === 'starting' ||
    dictation.snapshot.phase === 'failed'
  useEffect(() => {
    if (!dictationHolds) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.repeat) return
      const shell = shellRef.current
      // A chat drawn in a workspace layer that is not in front is not the one the person means.
      if (!shell || shell.checkVisibility?.({ visibilityProperty: true }) === false) return
      const overlays = document.querySelectorAll(
        '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
      )
      if ([...overlays].some((overlay) => overlay.checkVisibility?.({ visibilityProperty: true }) !== false)) return
      if (dictationDiscard()) event.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [dictationHolds, dictationDiscard])
  // Esc stops a running turn, as it does in an agent CLI's own terminal. It
  // gets here only once the composer's pickers and prompt recall have passed
  // it on, and never while a menu is open over the composer or text in the
  // transcript is selected: there Esc belongs to what is showing. Nor while a
  // request waits in the dock: the turn is paused on the person's answer, Esc
  // reads there as "no", and a stop would throw away the turn it was asked in.
  const stopsTurnOnEscape = (event: ComposerKeyEvent): boolean => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat) return false
    if (!projection.activeTurn || !operate || pending === 'stopping') return false
    if (modelMenuOpen || composerMenu) return false
    if (shape.pendingApprovals.length > 0) return false
    return !window.getSelection()?.toString().trim()
  }
  const keyPlatform = platformKeybindingsFromApiPlatform(window.api.platform)
  const sendNowShortcutLabel = renderKeybinding('Primary+Enter', keyPlatform)

  // Retry re-sends the last user message. The projection's entries are the
  // authoritative source — after an app restart the message only exists in the
  // replayed transcript, not in the local userTurns state. Its images are read
  // back from the store the transcript names them in, as Edit from here does:
  // a stored message carries refs rather than the bytes, and an image-only
  // message would otherwise retry as nothing at all.
  //
  // When that message was Studio's own, the retry is the person asking the
  // agent to carry on, and goes as theirs: a window cannot send as Studio, and
  // repeating Studio's name in front would tell the agent Studio was speaking
  // when the person was. A resume after a usage limit already is that ask, so
  // its words go without the name. A launched agent's news is not: sent as the
  // person's, it would have them reporting what another agent did, so its
  // retry is the plain ask to carry on.
  const retryLatestRef = useRef<() => Promise<void>>(async () => undefined)
  retryLatestRef.current = async () => {
    const lastUser = [...projection.entries]
      .reverse()
      .find((entry): entry is Extract<TranscriptEntry, { kind: 'user' }> => entry.kind === 'user')
    if (!lastUser) return
    if (lastUser.origin && lastUser.origin.reason !== 'usage-resume') {
      void sendTurn(RETRY_AFTER_STUDIO_NOTICE)
      return
    }
    const message = await editFromHereDraft(lastUser, transport)
    void sendTurn(lastUser.origin ? withoutStudioNoticePrefix(message.text) : message.text, message.attachments, {
      skillIds: message.skills,
      mentions: message.mentions,
      files: message.files,
    })
  }
  const retry = useCallback(() => void retryLatestRef.current(), [])
  // Where the chat stands now, for a sign-in that finishes minutes after it
  // began: the failed turn that it was for goes again only while that turn is
  // still the chat's latest and nothing runs. Kept current below.
  const signInRetryNow = useRef<{ failed?: string; latest?: string; disabled: boolean }>({ disabled: true })
  const retryAfterSignIn = useCallback(
    (turnId: string | undefined) => {
      const now = signInRetryNow.current
      if (!turnId || now.disabled || now.failed !== turnId || now.latest !== turnId) return
      retry()
    },
    [retry],
  )
  // A failed turn's card can compact the chat (a turn that outgrew its
  // context) and open Settings ▸ Agents (a CLI to install or update). Both
  // stable, so the card's chrome only changes when whether they apply does.
  const sendTurnRef = useRef(sendTurn)
  sendTurnRef.current = sendTurn
  const compactFromCard = useCallback(() => void sendTurnRef.current('/compact'), [])
  const continueTurn = useCallback(() => void sendTurnRef.current(RETRY_AFTER_STUDIO_NOTICE), [])
  // Settings ▸ Agents opens on the machine the chat runs on (a WSL
  // distribution's list, not this PC's), which may not be the one it last showed.
  const openAgentSettingsForChat = useCallback(
    () =>
      useWorkspaceStore
        .getState()
        .openSettingsOverlay({ initialTab: 'agents', ...(chatHostId ? { agentsMachine: chatHostId } : {}) }),
    [chatHostId],
  )
  // The composer's Retry repeats the send that failed. A failed send hands its
  // message back to the composer, so when the composer still holds it the retry
  // goes from there and empties it, as the first attempt did; edited since, the
  // message goes as it was sent and the edit stays. The images handed back go
  // with the retry either way, so they leave the composer: left there, the next
  // send would upload them a second time.
  const failedSend = typeof actionError === 'object' ? (actionError?.retry ?? null) : null
  const retryFailedSend = () => {
    if (!failedSend) return
    const fromDraft = trimMessageText(draft) === failedSend.text
    // Put back ahead of what was typed since, it goes out from here once, and
    // the typed rest stays; left in, the next Enter sent it a second time.
    const rest = fromDraft ? null : draftAfterRetried(draft, failedSend.text)
    if (rest !== null) setDraft(rest)
    void sendTurn(failedSend.text, failedSend.attachments, failedSend.metadata, fromDraft, rest !== null)
    setAttachments((current) => (current.every((each) => failedSend.attachments.includes(each)) ? [] : current))
  }
  // The held first message goes once the agent is signed in, if it is still
  // the one that the composer holds.
  const retryFailedSendRef = useRef(retryFailedSend)
  retryFailedSendRef.current = retryFailedSend
  const {
    flow: signInFlow,
    open: openSignIn,
    name: signInName,
  } = useChatSignIn({
    workspaceId,
    chatId,
    agentId,
    providerId: conversation?.providerId,
    chatHostId,
    cliRuntimes: cliRuntimes as ConversationCliRuntimeOverrides,
  })
  const signIn = useCallback(async () => {
    const failedTurn = signInRetryNow.current.failed
    const result = await openSignIn?.()
    if (!result) return
    if (!result.ok) setActionError(result.message)
    // A machine's sign-in is answered once it has finished, so the message
    // that failed goes again. A terminal's is answered once it has opened.
    else if (result.finished) retryAfterSignIn(failedTurn)
  }, [openSignIn, retryAfterSignIn])
  const onSignIn = openSignIn ? signIn : undefined
  // A sub-agent whose CLI was not signed in is given its task again by the
  // server that ran the sign-in, so this view sends nothing itself.
  const signedOutSubagent = binding.subagent?.signedOut
  const chatRoute = environment.route ? parseEnvironmentRoute(environment.route) : null
  const onSshMachine = chatRoute?.kind === 'ssh' // chat-locality-allow: this Mac's own settings are not an SSH machine's

  // "Edit from here" went back to before a message: it returns to the
  // composer ahead of anything already typed there, with what it carried.
  const restoreDraftRef = useRef<(draft: EditFromHereDraft) => void>(() => undefined)
  restoreDraftRef.current = (restored) => {
    setDraft((current) => [restored.text, current].filter(Boolean).join('\n\n'))
    setDraftMetadata((current) => metadataAhead({ ...restored, skillIds: restored.skills }, current))
    setAttachments((current) => [...restored.attachments, ...current].slice(0, MAX_ATTACHMENTS_PER_TURN))
    composerRef.current?.focus()
  }
  const restoreDraft = useCallback((draft: EditFromHereDraft) => restoreDraftRef.current(draft), [])

  const ready = readiness.kind === 'ready'
  // The session cannot take a live turn right now (streaming, awaiting approval,
  // or an in-flight send). A submit made while busy queues instead of erroring.
  const composerBusy =
    isConversationBusy(projection.activeTurn, projection.awaitingApproval, pending) || steeringTurnId !== null
  // Retry and other "act now" affordances stay disabled while busy or not ready.
  const composerDisabled = !ready || composerBusy
  // The textarea itself is only disabled before the provider is ready — it stays
  // editable through a stream so type-ahead works (D6/1776). A New chat waiting
  // on its worktree takes type-ahead too, and one whose worktree failed holds
  // the message it gave back: neither can send (Send and Enter wait on ready).
  // A chat whose machine is not answering takes type-ahead too, and queues
  // what is sent until the machine answers.
  const composerInputDisabled =
    !ready &&
    !startupHolding &&
    !waitsForMachine &&
    readiness.kind !== 'preparing-worktree' &&
    readiness.kind !== 'worktree-failed'
  // While the agent works the send queues or steers, by the person's choice,
  // and a Primary-click does the other: the button, Enter and the menu's
  // Send all read it from here.
  const followUpPresentation = followUpSendPresentation({
    behavior: followUpBehavior,
    canSteer,
    sendNowAvailable,
    ...(queuedSendNow.reason ? { unavailableReason: queuedSendNow.reason } : {}),
    clickModifier: primaryClickModifier(window.api?.platform),
    shortcutLabel: sendNowShortcutLabel,
  })
  // One rule for both send affordances — the footer button and the right-click
  // menu's Send item (1793) — so they can never label or gate a commit
  // differently from each other or from Enter.
  // A New chat setting up reads as a chat at work: a message queues behind its first.
  // So does a chat whose machine is not answering: a message queues until it does.
  const sendAction = composerSendAction({
    ready: ready || startupHolding || waitsForMachine,
    busy: composerBusy || startupHolding || waitsForMachine,
    sending,
    // A `/` alone has opened the menu and says nothing yet.
    hasText:
      !['', '/'].includes(draft.trim()) || draftMetadata.mentions.length > 0 || draftMetadata.skillIds.length > 0,
    // What is still being added counts: a send of it alone waits for it.
    attachmentCount: attachments.length + draftMetadata.files.length + attachingCount + addingFiles,
    busyLabel: followUpPresentation.labels[followUpPresentation.action],
  })

  // The runtime binds a session to one provider/model, so the model is editable
  // only until the conversation starts: once a turn is sent, a session exists,
  // or replayed history is present, the pill is read-only and the user opens a
  // new agent to change model.
  // A provider that declares `liveModelSwitch` takes a new model mid-chat
  // (from the next turn), so its picker never locks; any other provider binds
  // a session to its model and the picker locks once the chat has started.
  const liveModelSwitch = capabilities?.liveModelSwitch === true && typeof transport.setModel === 'function'
  const modelLocked =
    !modelSwitch || (!liveModelSwitch && isConversationModelLocked(userTurns.length, sessionId, shape.hasConversation))
  const modelGroups = buildModelGroups(providers, catalogByProvider)
  const currentModel = modelGroups
    .find((group) => group.providerId === conversation.providerId)
    ?.models.find((model) => model.id === conversation.modelId)
  // The engine chip: the terminal agent's picker, locked to this chat's CLI.
  // The rail shows that CLI alone and the list is its own models (only the
  // chat's model once it has started); effort and permissions sit on the
  // picker's trailing row exactly as they do for a terminal launch.
  // A chat on another machine brings that machine's row for its CLI.
  const chatCli = hostEngine?.value ?? cliForConversationProvider(conversation.providerId)
  // Whether Auto compact takes this chat before its cache goes cold, so the
  // cache notice says it will rather than asking for a compaction.
  const compactsByItself = useChatCompactsByItself(workspaceId, conversation.providerId)
  const chatModel = conversation.modelId === CONVERSATION_DEFAULT_MODEL_ID ? undefined : conversation.modelId
  // An agent that names its own models (an ACP agent) offers those instead
  // of its CLI's catalog; a chat on another machine brings that machine's list.
  // Its thinking levels are the session's to say too, since each model has its own.
  const chatCliOption: CliRuntimeOption | null = chatCli
    ? agentEffortsEngineOption(
        hostEngine ??
          agentModelsEngineOption(
            chatRuntimeOptions(cliCatalogOptions).find((option) => option.value === chatCli) ?? {
              value: chatCli,
              label: providerEntry?.displayName ?? chatCli,
            },
            capabilities?.models,
            // Once a session has said, its list is the list, even an empty one.
            session ? undefined : liveModels,
          ),
        capabilities?.reasoningEfforts,
      )
    : null
  const pickedChatTraits = pickedModelTraits(
    chatCliOption?.modelSelection?.options,
    chatModel,
    chatCliOption?.defaultModel,
  )
  const chatEfforts = modelEfforts(capabilities?.reasoningEfforts, pickedChatTraits.effortLevels)
  const runsAtEffort = fitEffort(reasoningEffort, chatEfforts)
  // The other agents that the chat's machine runs chats with, which the chat can
  // move to. Their efforts are left out: one is picked once the chat is there.
  const movesAgents =
    transport.capabilities.agentSwitch && transport.switchAgent && !binding.subagent && !residentThread && chatCli
  const otherAgentsHere = movesAgents && !hostEngine ? chatClis.filter((option) => option.value !== chatCli) : []
  // Those that name their own models are asked as the picker opens, as New chat asks them.
  const otherAgentModels = useAgentReportedModels(otherAgentsHere, modelMenuOpen, localAgentModelScope(workspaceRoot))
  const otherEngines: readonly CliRuntimeOption[] =
    movesAgents && hostEngine
      ? (binding.otherEngines ?? []).filter((option) => option.value !== chatCli)
      : withAgentReportedModels(otherAgentsHere, otherAgentModels)
  const chatPickerOptions = chatCliOption
    ? [
        modelLocked ? lockedChatEngineOption(chatCliOption, chatModel) : chatCliOption,
        ...otherEngines.map(({ reasoningSelection: _efforts, ...option }): CliRuntimeOption => option),
      ]
    : []
  // An agent that names its own models, with no session here and nothing
  // said in the chat's folder yet: opening its picker asks the agent, on a
  // bare session of its own. The chat's session is never started for it,
  // since starting applies the chat's model (Cursor keeps it as its default).
  const agentModelsPending =
    !hostEngine && !sessionId && Array.isArray(capabilities?.models) && !chatCliOption?.modelSelection?.options.length
  useEffect(() => {
    if (!modelMenuOpen || !agentModelsPending) return
    fetchProviderCatalog(conversation.providerId, true)
  }, [modelMenuOpen, agentModelsPending, conversation.providerId, fetchProviderCatalog])
  const chatModelLabel = chatCliOption
    ? (chatCliOption.modelSelection?.options.find((option) => option.id === chatModel)?.label ??
      chatModel ??
      chatCliOption.label)
    : null
  const currentModelLabel = chatModelLabel ?? currentModel?.displayName ?? conversation.modelId
  // How full the context window is: the runtime's own report first, then the
  // CLI model catalog's window for this chat's model, then a provider
  // catalog's context length (contextReading.ts). The composer's ring and the
  // tray's nearly-full row read the one answer.
  const catalogContextWindow = useWorkspaceStore((state) =>
    chatCli && chatModel
      ? state.appSettings.cliModelCatalog?.[chatCli]?.models.find((entry) => entry.id === chatModel)?.contextWindow
      : undefined,
  )
  const contextReading = conversationContextReading({
    usage: projection.usage,
    catalogWindow: catalogContextWindow,
    providerContextLength: currentModel?.contextLength,
  })
  // ⌘⇧M toggles the model picker (registered as
  // `chat.modelPicker.toggle` so the Shortcuts settings, the
  // palette and the conflict suite all know the chord). The shell's dispatcher
  // resolves the binding and `runCommand` routes the registry's panel-event to
  // the module-level responder above; this view only registers itself.
  const changeReasoningEffort = (effort: string | undefined) => {
    if (effort && !chatEfforts.includes(effort)) return
    // A chat on another machine keeps its effort over there, and each turn
    // runs at it: the record here moves once that machine has taken it, and
    // its word on when it applies is shown.
    const setRemotely = transport.setReasoningEffort
    if (setRemotely && sessionId) {
      if (effort === reasoningEffort) return
      setActionError(null)
      setPermissionNotice(null)
      void setRemotely({ sessionId, ...(effort ? { effort } : {}) })
        .then((result) => {
          if (!result.ok) {
            setActionError(result.message)
            return
          }
          updateBinding({ conversationReasoningEffort: effort })
          setPermissionNotice(result.notice ?? null)
        })
        .catch((error: unknown) =>
          setActionError(errorMessage(error, appCopy.panels.agentChatView.couldNotChangeTheReasoning)),
        )
      return
    }
    updateBinding({ conversationReasoningEffort: effort })
    if (sessionId) setPermissionNotice(appCopy.panels.agentChatView.reasoningEffortAppliesFromThe)
  }
  // The chat's faster speed is kept by the server that runs it, which reads it
  // at every turn whichever device sends it, so this view asks and then shows.
  const fast = agent?.conversationFast === true && pickedChatTraits.fastMode === true
  const changeFast = (on: boolean) => {
    setActionError(null)
    setPermissionNotice(null)
    void transport
      .setFastMode({ key: chatKey, on })
      .then((result) => {
        if (!result.ok) {
          setActionError(result.message)
          return
        }
        updateBinding({ conversationFast: on ? true : undefined })
        setPermissionNotice(result.notice ?? null)
      })
      .catch((error: unknown) => setActionError(errorMessage(error, appCopy.panels.agentChatView.couldNotChangeFast)))
  }
  const cycleEffortRef = useRef(() => {})
  cycleEffortRef.current = () => changeReasoningEffort(nextConversationEffort(chatEfforts, runsAtEffort))
  const stepEffortRef = useRef<(direction: -1 | 1) => void>(() => {})
  stepEffortRef.current = (direction) => {
    const next = steppedConversationEffort(chatEfforts, runsAtEffort, direction)
    if (next !== null) changeReasoningEffort(next)
  }
  // Continue in terminal (the palette, `/terminal`, the tab's menu): main
  // stops a turn this chat is running, suspends it and opens a terminal agent
  // resuming its CLI session. A message queued behind that turn is refused
  // while the terminal opens, and so comes back to the composer.
  // Only a chat on this machine: a paired machine's session is not here.
  const pluginCatalogEntries = useWorkspaceStore((s) => s.pluginCatalogEntries)
  const isSubagent = binding.subagent !== undefined
  const resumesInTerminal =
    transport.capabilities.resumeInTerminal &&
    clientSupports('terminals') &&
    !isSubagent &&
    chatResumesInTerminal(agent, pluginCatalogEntries)
  const resumeInTerminalRef = useRef(() => {})
  resumeInTerminalRef.current = () => {
    if (!resumesInTerminal) {
      setActionError(appCopy.panels.agentChatView.aTerminalCannotResumeThis)
      return
    }
    void (async () => {
      // After an app restart the chat holds no session until it is sent
      // something, and main reads the CLI session to hand over through one.
      // Claude and Codex start one without spawning their CLI, and the handoff
      // suspends it again either way. One that could not start has said why,
      // unless there was no folder to start in.
      if (!sessionId && !(await ensureSession()) && workspaceRoot) return
      const result = await resumeChatInTerminal({ workspaceId, agentId })
      setActionError(result.ok ? null : result.message)
    })().catch((error: unknown) => setActionError(errorMessage(error, appCopy.panels.agentChatView.theChatCouldNotBe2)))
  }
  const keybindingSettings = useWorkspaceStore((s) => s.appSettings.keybindings)
  const sendAndNewKeys = getEffectiveKeybindings(SEND_AND_NEW_COMMAND, keybindingSettings)
  const editQueuedKeys = getEffectiveKeybindings(EDIT_LAST_QUEUED_COMMAND, keybindingSettings)
  const toggleModelPickerRef = useRef<() => void>(() => {})
  // The picker stays reachable once the chat has started: its model is fixed
  // then, but effort and permissions are not.
  toggleModelPickerRef.current = () => {
    if (!chatCli) return
    setModelMenuOpen((open) => !open)
  }
  // A quote (the selection toolbar's, or the quote shortcut's) lands where the
  // composer's caret was, as a block of its own, and the caret waits on a fresh
  // line under it. The field keeps its caret while focus is in the transcript.
  const transcriptRef = useRef<HTMLDivElement | null>(null)
  // The pills float over the transcript's foot, which makes room for them.
  const floatOverFootRef = useFloatClearance(transcriptRef)
  // Declared below; read through a ref by the window's hand-offs (mountedChatViews).
  const quoteIntoComposerRef = useRef<(markdown: string) => void>(() => undefined)
  const quoteIntoComposer = useCallback(
    (markdown: string, comment = '') => {
      const field = composerRef.current
      setDraft((current) => {
        const next = insertQuoteIntoDraft(current, markdown, field?.selectionEnd ?? current.length, comment)
        pendingCaretRef.current = next.caret
        return next.text
      })
    },
    [setDraft],
  )
  quoteIntoComposerRef.current = quoteIntoComposer
  // A passage of one reply cited from the transcript: a chip in the draft,
  // its comment, and its mark in the reply (agentChat/useChatQuotes).
  const chatQuotes = useChatQuotes({
    draft,
    setDraft,
    composerRef,
    pendingCaretRef,
    rows: timelineRows,
    // Every message still to go holds numbers too: the queue, wherever it is
    // held, and the messages scheduled into this chat. Turns not paged in yet
    // are not read; a number one of them used can come round again, which the
    // marks and the agent's block tell apart by the passage (chat-quotes.ts).
    pendingTexts: () => [
      ...queuedTurns.map((turn) => turn.text),
      ...handingOff.map((turn) => turn.text),
      ...(hostQueue?.messages.map((message) => message.text) ?? []),
      ...(binding.hostSchedule?.messages.map((message) => message.text) ?? []),
    ],
    transcriptRef,
    listRef,
    scrollToRow: (index) => {
      setAnchoredUserId(null)
      void listRef.current?.scrollToIndex({ index, viewPosition: 0, animated: false })
    },
    pauseFollowing,
    hasMore,
    loadingEarlier,
    loadEarlier,
    submit: submitComposer,
    openPage: (url) => {
      if (!openUrlInPane(workspaceId, url)) void window.api.openExternal(url)
    },
  })
  findPictureRef.current = {
    drawn: chatQuotes.pictureOf,
    find: (key) => findArtifactPicture(transport, chatKey, key),
  }
  // A chat on another machine quotes as a chat here does where that machine
  // says it expands a quote's token for its agent. It sends the token back to
  // this client, so the chip and the mark survive the wire. Any other keeps the
  // blockquote: an older release would hand its agent the address, and the
  // message would come back as words (docs/compatibility.md).
  const { quote: quotePassage, sendNext } = chatQuotes
  const citesPassages = transport.capabilities.quotes
  // Selected words, with what was written on them in the box under them.
  const quoteBoxRef = useRef<QuoteBoxHandle | null>(null)
  const quoteWords = useCallback(
    (quote: WordsToQuote, comment: string, send: boolean): boolean => {
      if (quote.kind === 'cite' && citesPassages) return quotePassage(quote.citation, comment, send)
      if (send) sendNext()
      quoteIntoComposer(quote.kind === 'cite' ? quoteAsMarkdown(quote.citation.quote) : quote.markdown, comment)
      return true
    },
    [citesPassages, quotePassage, sendNext, quoteIntoComposer],
  )
  // A comment on a mock-up, diagram or picture, made in the viewer it opens in,
  // travels as a quote does, so a chat offers the two together: not where the
  // composer is closed, since what is written there could not be sent.
  const visualComments = transport.capabilities.quotes && !composerInputDisabled ? chatQuotes.visualComments : null
  // A passage of a web page in the browser pane (composerHandoff.ts): a chip
  // with its comment editor where the chat's machine reads a page quote's
  // token, and elsewhere the same words as a blockquote that names the page,
  // since an older machine would hand its agent the passage without the page.
  const quoteMemoryRef = useRef<() => ChatQuoteMemory>(() => ({ nextNumber: 1, browserQuotes: false }))
  quoteMemoryRef.current = () => ({
    nextNumber: chatQuotes.nextNumber(),
    browserQuotes: transport.capabilities.browserQuotes,
  })
  const insertPageQuoteRef = useRef<NonNullable<MountedChatView['insertPageQuote']>>(() => false)
  insertPageQuoteRef.current = (citation, anchor, written) => {
    const comment = written?.comment ?? ''
    if (!transport.capabilities.browserQuotes || !citation.page) {
      const quote = citation.page
        ? pageQuoteAsMarkdown({ quote: citation.quote, comment, page: citation.page })
        : citation.quote
      if (draft.length + quote.length + 4 > MAX_DRAFT_CHARS) return sayQuoteTooLong(false)
      quoteIntoComposer(quote)
      if (written?.send) sendNext()
      composerRef.current?.focus()
      return true
    }
    if (written) return quotePassage(citation, comment, written.send)
    // Nothing is written on it yet, so a refusal here loses no words.
    if (anchor) {
      chatQuotes.cite(citation, anchor)
      return true
    }
    // Handed over with no box on screen (from a browser tab in a window of its
    // own): the editor opens over the composer.
    const composer = shellRef.current?.querySelector('[data-chat-composer]')?.getBoundingClientRect()
    if (composer)
      chatQuotes.cite(
        citation,
        { left: composer.left, right: composer.right, top: composer.top, bottom: composer.bottom },
        { above: true },
      )
    else chatQuotes.cite(citation, { left: 0, right: 0, top: 0, bottom: 0 })
    return true
  }
  // An extension's text (chatDelivery.ts): the same chip, or a blockquote for a
  // machine that does not read a quote's token.
  const insertExtensionQuoteRef = useRef<(text: string) => boolean | 'no-box'>(() => false)
  insertExtensionQuoteRef.current = (text) => {
    if (binding.subagent?.blocked) return 'no-box'
    if (transport.capabilities.quotes) {
      if (!chatQuotes.insertFromExtension(text)) return false
    } else {
      const quote = quoteAsMarkdown(defangQuoteSyntax(normaliseLineBreaks(text)))
      if (draft.length + quote.length + 4 > MAX_DRAFT_CHARS) return false
      quoteIntoComposer(quote)
    }
    composerRef.current?.focus()
    return true
  }
  const goToQuoteSource = chatQuotes.goToSource
  const quoteActions = useMemo(() => ({ goToSource: goToQuoteSource }), [goToQuoteSource])
  // Replay: the conversation played back from its first message, drawn over
  // this view (agentChat/conversationReplayView). It reads the whole log, so
  // the turns this view has not paged in yet are fetched first; leaving, or
  // starting again, drops a read still under way.
  const [replay, setReplay] = useState<ConversationReplaySource | null>(null)
  const replayRunRef = useRef(0)
  const startReplayRef = useRef<() => void>(() => undefined)
  startReplayRef.current = () => {
    const run = ++replayRunRef.current
    setReplay({ status: 'loading' })
    const held = { events, hasMore: hasMore && chatKey.workspaceRoot !== '', beforeCursor }
    void loadWholeConversation((input) => transport.loadEarlier(input), chatKey, held)
      .then((all) => {
        if (replayRunRef.current === run) setReplay({ status: 'ready', events: all })
      })
      .catch((error: unknown) => {
        if (replayRunRef.current === run) setReplay({ status: 'error', message: errorMessage(error) })
      })
  }
  const leaveReplay = useCallback(() => {
    replayRunRef.current += 1
    setReplay(null)
  }, [])
  // A replay asked for from the tab's menu, which may have mounted this view to
  // ask it: the ask waits for the transcript, or it would replay an empty chat.
  useEffect(() => {
    if (!hydrated) return
    const answer = () => {
      if (takeChatReplayRequest(workspaceId, agentId)) startReplayRef.current()
    }
    answer()
    return onChatReplayRequest(answer)
  }, [workspaceId, agentId, hydrated])
  const quoteSelectionRef = useRef<() => boolean>(() => false)
  quoteSelectionRef.current = () => {
    const transcript = transcriptRef.current
    if (!transcript || composerInputDisabled) return false
    // With the box open the words are what it holds: the selection ends as it takes the keyboard.
    if (quoteBoxRef.current) {
      quoteBoxRef.current.quote()
      return true
    }
    return quoteSelectionInto(
      transcript,
      document.getSelection(),
      quoteIntoComposer,
      citesPassages ? (citation) => void quotePassage(citation, '', false) : undefined,
    )
  }
  // Restart agent session (`chat.restartSession`): the chat's server ends the
  // agent's session (`conversation.restartSession`), keeping the conversation,
  // so the next message starts it again — then list the slash commands again,
  // so a skill or plugin installed since shows up. Refused while the agent
  // works: ending it interrupts the turn and the agents it sent off. Offered
  // where the chat's server restarts sessions for this window.
  const restartSessionRef = useRef<() => Promise<void>>(async () => undefined)
  restartSessionRef.current = async () => {
    const restart = transport.capabilities.restartSession ? transport.restartSession : undefined
    if (!restart) {
      // Say what would let it: a grant that may operate the chat, or a
      // machine whose Studio restarts sessions.
      showToast({
        tone: 'warn',
        title: appCopy.panels.agentChatView.thisChatCannotBeRestarted,
        description: !transport.capabilities.operate
          ? appCopy.panels.agentChatView.thisWindowMayReadThis
          : environment.label
            ? appCopy.panels.agentChatView.updateStudioOnToRestart(environment.label)
            : appCopy.panels.agentChatView.itsServerDoesnTSupport,
      })
      return
    }
    const working =
      isConversationBusy(projection.activeTurn, projection.awaitingApproval, pending) ||
      steeringTurnId !== null ||
      rowsWithStatus.some((row) => row.kind === 'working')
    if (working) {
      showToast({
        tone: 'warn',
        title: appCopy.panels.agentChatView.theAgentIsStillWorking,
        description: appCopy.panels.agentChatView.stopItFirstThenRestart,
      })
      return
    }
    const result = await restart({ key: chatKey }).catch((error: unknown) => ({
      ok: false as const,
      message: errorMessage(error),
    }))
    if (!result.ok) {
      showToast({
        tone: 'error',
        title: appCopy.panels.agentChatView.theSessionWasNotRestarted,
        description: result.message,
      })
      return
    }
    conversationCommands.refresh()
    // A notice is the server saying it had no agent running for the chat.
    showToast(
      result.notice
        ? { tone: 'neutral', title: appCopy.panels.agentChatView.noAgentSessionToRestart, description: result.notice }
        : { tone: 'good', title: appCopy.panels.agentChatView.agentSessionRestarted },
    )
  }
  // Typing or pasting in the chat away from the composer lands in it
  // (agentChat/typeToComposer). Read through a ref so the listeners are bound
  // once per shell, not once per keystroke's render.
  const typeIntoComposerRef = useRef<(text: string) => boolean>(() => false)
  typeIntoComposerRef.current = (text) => {
    const field = composerRef.current
    if (!field || composerInputDisabled || replay !== null) return false
    replaceComposerSelection({ selectionStart: field.selectionStart, selectionEnd: field.selectionEnd }, text)
    return true
  }
  const composerEditableRef = useRef<() => HTMLElement | null>(() => null)
  composerEditableRef.current = () => {
    if (composerInputDisabled || replay !== null) return null
    const editable = shellRef.current?.querySelector<HTMLElement>('[data-composer-field] .cm-content') ?? null
    // Hidden while the chat moves to another machine or takes no messages, and
    // off screen while a terminal's tab or a page covers the chat.
    return editable && isEditableElement(editable) && !editable.closest('.hidden') && isOnScreen(editable)
      ? editable
      : null
  }
  // On the shell through React rather than bound once at mount: the view
  // first renders a shell of its own while the chat is loading, and this one
  // arrives later.
  // What the composer takes of a key or a paste that was pressed elsewhere: in
  // this chat's shell below, or on a chat's row in the sidebar
  // (`mountedChatViews.ts`). Each says whether it took it.
  const takeTyping = useCallback((event: KeyboardEvent): boolean => {
    const text = typedCharacter(event)
    return Boolean(text && composerEditableRef.current() && typeIntoComposerRef.current(text))
  }, [])
  const takeWords = useCallback(
    (words: string, focus: boolean): boolean => {
      // The edit that types them brings the focus with it.
      if (focus) return Boolean(composerEditableRef.current()) && typeIntoComposerRef.current(words)
      if (!composerRef.current) return false
      setDraft((current) => current + words)
      return true
    },
    [setDraft],
  )
  const takePaste = useCallback((data: DataTransfer | null): boolean => {
    const editable = composerEditableRef.current()
    if (!editable) return false
    composerRef.current?.focus()
    if (data && forwardPasteToComposer(editable, data)) return true
    // A paste whose text the event did not carry (the clipboard bridge's
    // case): read it, as the bridge does for the composer itself.
    void window.api
      .clipboardReadText()
      .then((text) => {
        if (text && editable.isConnected) pasteIntoComposer(editable, text)
      })
      .catch(() => undefined)
    return true
  }, [])
  const findTakesKeyRef = useRef<ChatFind['takeKey']>(() => false)
  const redirectHandlers = useMemo<React.HTMLAttributes<HTMLDivElement>>(
    () => ({
      onKeyDown: (event) => {
        if (event.defaultPrevented) return
        if (findTakesKeyRef.current(event)) event.preventDefault()
        else if (shouldRedirectToComposer(event.target) && takeTyping(event.nativeEvent)) event.preventDefault()
      },
      onPaste: (event) => {
        if (event.defaultPrevented || !shouldRedirectToComposer(event.target)) return
        if (takePaste(event.clipboardData)) event.preventDefault()
      },
    }),
    [takeTyping, takePaste],
  )
  const chatFind = useChatFind({
    rows: timelineRows,
    listRef,
    transcriptRef,
    shellRef,
    jumpToRow,
    pauseFollowing,
    focusFallback: () => composerRef.current?.focus(),
  })
  // Playing back, the bar is not drawn.
  findTakesKeyRef.current = (event) => replay === null && chatFind.takeKey(event)
  const openChatFind = chatFind.openFind
  // Export chat asks this before it offers itself: a chat with no message has
  // nothing to export. Earlier pages not read in yet are messages too.
  const hasMessagesRef = useRef(false)
  hasMessagesRef.current = hasMore || timelineRows.some((row) => row.kind === 'user' || row.kind === 'assistant')
  // A chat followed from a paired machine is exported from its transcript
  // there, read back to its first page as Replay reads it, with what that
  // machine lists about it; its pictures stay there and are named.
  const remoteExportSourceRef = useRef<() => Promise<ChatExportSource>>(async () => {
    throw new Error(appCopy.panels.agentChatView.thisChatCouldNotBe)
  })
  remoteExportSourceRef.current = async () => {
    const held = { events, hasMore, beforeCursor }
    const all = await loadWholeConversation((input) => transport.loadEarlier(input), chatKey, held)
    return {
      events: all,
      // The pictures stay on that machine: named in the export, not drawn.
      attachments: {},
      title: label,
      project: chatProject,
      providerId: conversation?.providerId || null,
      modelId: conversation?.modelId || null,
      workspaceRoot: chatFolder ?? '',
    }
  }
  const exportable = chatExportSupported()
  // Read from the chat's server where it pages a transcript out; elsewhere from what this view holds.
  const exportsFromView = !transport.capabilities.transcriptExport
  useEffect(
    () =>
      registerMountedChatView({
        workspaceId,
        agentId,
        isFocused: () => Boolean(shellRef.current?.contains(document.activeElement)),
        toggleModelPicker: () => toggleModelPickerRef.current(),
        cycleEffort: () => cycleEffortRef.current(),
        stepEffort: (direction) => stepEffortRef.current(direction),
        openPermissionMenu: () => openPermissionMenuRef.current(),
        sendQueuedNow: () => sendFirstQueuedNowRef.current(),
        copyPullRequestNumber: () => copyPullRequestNumberRef.current(),
        resumeInTerminal: () => resumeInTerminalRef.current(),
        stepTurn,
        startReplay: () => startReplayRef.current(),
        quoteSelection: () => quoteSelectionRef.current(),
        insertQuote: (text) => {
          quoteIntoComposerRef.current(text)
          composerRef.current?.focus()
        },
        insertExtensionQuote: (text) => insertExtensionQuoteRef.current(text),
        insertPageQuote: (citation, anchor, written) => insertPageQuoteRef.current(citation, anchor, written),
        quoteMemory: () => quoteMemoryRef.current(),
        restartSession: () => void restartSessionRef.current(),
        openFind: openChatFind,
        focusComposer: () => composerRef.current?.focus(),
        takeTyping,
        takeWords,
        takePaste,
        openSideQuestion: () => openSideQuestionRef.current(),
        toggleDictation: () => dictationRef.current?.pressFromShortcut(),
        ensureSession: () => ensureSessionRef.current(),
        hasMessages: () => hasMessagesRef.current,
        // A chat is read from this window's Studio; one followed over a paired
        // machine's lane is read from that machine by this view instead.
        ...(exportable
          ? {
              exportChat: (action: ChatExportAction) =>
                void exportChatOrToast({
                  workspaceId,
                  agentId,
                  action,
                  ...(exportsFromView ? { remote: () => remoteExportSourceRef.current() } : {}),
                }),
            }
          : {}),
      }),
    [workspaceId, agentId, stepTurn, openChatFind, takeTyping, takeWords, takePaste, exportable, exportsFromView],
  )
  const [modelPickerShortcutLabel, dictationShortcutLabel, sideQuestionShortcutLabel] = useMemo(
    () =>
      [MODEL_PICKER_TOGGLE_COMMAND, DICTATE_COMMAND, SIDE_QUESTION_COMMAND].map((command) =>
        getEffectiveKeybindingLabel(command, keybindingSettings, keyPlatform),
      ),
    [keybindingSettings, keyPlatform],
  )
  const [modelChanging, setModelChanging] = useState(false)
  const selectModel = (providerId: string, modelId: string) => {
    setModelMenuOpen(false)
    if (modelLocked || modelChanging || (providerId === conversation.providerId && modelId === conversation.modelId))
      return
    // The agent keeps its name: it is named from the pool, not after its model.
    const record = () => {
      updateBinding({
        conversation: { providerId, modelId },
        conversationMode: 'default',
        ...speedForModel(
          agent?.conversationFast === true,
          pickedModelTraits(chatCliOption?.modelSelection?.options, modelId, chatCliOption?.defaultModel),
        ),
      })
    }
    // No live session: the record is what the next session starts on.
    if (!sessionId || !transport.setModel) {
      record()
      return
    }
    // A live session takes the switch first; the record moves only once the
    // provider accepted it, so the chip never names a model the session is not
    // on. Mid-turn the provider says the reply finishes on its old model.
    setActionError(null)
    setPermissionNotice(null)
    setModelChanging(true)
    void transport
      .setModel({ sessionId, modelId })
      .then((result) => {
        // No session there any more: the record is what the next one starts on.
        if (forgetLostSession(result)) {
          record()
          return
        }
        if (!result.ok) {
          setActionError(result.message)
          return
        }
        record()
        if (result.session) setSession(result.session)
        setPermissionNotice(result.notice ?? null)
      })
      .catch((error: unknown) =>
        setActionError(errorMessage(error, appCopy.panels.agentChatView.couldNotChangeTheModel)),
      )
      .finally(() => setModelChanging(false))
  }
  // The chat moves to another agent, which has it from the next message on.
  // The machine that runs the chat checks and records it (the permission too),
  // and the session here is over with the agent that had it.
  const switchAgent = (cli: string, modelId: string) => {
    setModelMenuOpen(false)
    if (modelChanging || !transport.switchAgent || !chatKey.workspaceRoot) return
    setActionError(null)
    setPermissionNotice(null)
    setModelChanging(true)
    void transport
      .switchAgent({ key: chatKey, cli, modelId })
      .then((result) => {
        if (!result.ok) {
          setActionError(result.message)
          return
        }
        // A chat on another machine is listed with the session it has there.
        if (!hostSession) dropLostSession()
        const providerId = conversationProviderForCli(cli)
        if (providerId) updateBinding({ conversation: { providerId, modelId } })
        setPermissionNotice(result.notice ?? null)
      })
      .catch((error: unknown) =>
        setActionError(errorMessage(error, appCopy.panels.agentChatView.couldNotChangeTheAgent)),
      )
      .finally(() => setModelChanging(false))
  }
  const pickModel = (cli: string, modelId: string) =>
    cli === chatCli ? selectModel(conversation.providerId, modelId) : switchAgent(cli, modelId)
  runAppCommandRef.current = (text, attachmentCount) => {
    const agentCommands = agentOwnedCommandNames(commandCatalog?.commands ?? [], agentRunsItsCommands, chatCli)
    const efforts = chatEfforts
    const action = composerAppCommand(text, {
      cli: chatCli,
      models: chatCliOption?.modelSelection?.options ?? [],
      efforts,
      attachments: attachmentCount,
      sideQuestion: sideQuestionApi !== null,
      agentCommands,
    })
    // The agent's own `/effort` is sent to it, and the composer's control
    // follows, so the next message does not put the old effort back.
    const followedEffort = agentEffortCommand(text, { efforts, agentCommands })
    if (followedEffort) changeReasoningEffort(followedEffort)
    if (!action) return false
    if (action.kind === 'refuse') {
      setPermissionNotice(action.notice)
      return true
    }
    if (action.kind === 'sideQuestion') {
      if (!openSideQuestionRef.current(action.question)) {
        setPermissionNotice(appCopy.panels.agentChatView.aSideQuestionAsksAbout)
        return true
      }
      clearDraft()
      setCommandHint(null)
      return true
    }
    clearDraft()
    setCommandHint(null)
    if (action.kind === 'model') {
      if (action.model && conversation && !modelLocked) selectModel(conversation.providerId, action.model)
      else setModelMenuOpen(true)
    } else if (action.effort) changeReasoningEffort(action.effort)
    else cycleEffortRef.current()
    return true
  }

  // Capabilities are available from the provider catalog before the first turn,
  // then the live session reports the declaration it actually started with.
  const supportsTools = capabilities?.tools === true
  const assistantName = supportsTools
    ? (session?.displayName ?? providerEntry?.displayName ?? currentModelLabel)
    : currentModelLabel
  // Where the ring's breakdown is read: the chat's agent, over the transport,
  // where both can (ContextBreakdown.tsx). It is read again as a turn ends,
  // not while one runs: the key holds still through a turn and moves with
  // the reading the turn's end leaves.
  // A chat with no live session (the app restarted since it last ran) has
  // no agent to ask until a message starts one, and says so.
  const breakdownDeclared = capabilities?.contextBreakdown === true
  const readContextBreakdown = breakdownDeclared ? transport.readContextBreakdown : undefined
  const contextRefreshKey = projection.activeTurn ? 'turn' : (contextReading?.used ?? 0)
  const hasContextReading = contextReading !== null
  const contextBreakdownSource = useMemo<ContextBreakdownSource | null>(
    () =>
      hasContextReading
        ? {
            load: readContextBreakdown
              ? sessionId
                ? () => readContextBreakdown({ sessionId })
                : async () => ({
                    ok: false,
                    reason: 'not-running',
                    message: appCopy.panels.agentChatView.isnTRunningSendA(assistantName),
                  })
              : null,
            agentName: assistantName,
            // A window on the Studio protocol: the agent could say, but
            // nothing here can ask it. A paired machine's chat asks it over
            // there, where that machine reads the window.
            ...(breakdownDeclared && !readContextBreakdown
              ? { unavailable: appCopy.panels.agentChatView.thisWindowCannotAskThe }
              : {}),
            cacheKey: sessionId,
            refreshKey: contextRefreshKey,
          }
        : null,
    [hasContextReading, breakdownDeclared, readContextBreakdown, sessionId, assistantName, contextRefreshKey],
  )
  // Image attach is offered only where a provider actually reads the turn's
  // attachments and the session can take a turn: every transport carries
  // them to the chat's server. A control that stages images no one will
  // receive is worse than no control.
  const imagesEnabled = ready && capabilities?.images === true
  // Files attached by path are cards only where the agent can read them by
  // that path and the card can open them: a chat on this computer (not an
  // SSH machine's or a WSL distribution's), in a window that reads a file's
  // path. A paired machine's chat takes them too where that machine takes
  // files: each goes up to it with the message, and the agent reads it there.
  // A browser tab holds such a file itself until the send (`heldTabFiles.ts`).
  // Anywhere else a file is typed as its path.
  const runsHere = chatRunsHere(environment)
  const uploadsFiles = clientSupports('file-uploads')
  const filesEnabled =
    ready &&
    ((shellReach.dragPaths && runsHere) ||
      ((clientSupports('drag-paths') || (uploadsFiles && !runsHere)) && transport.capabilities.attachFiles))
  // A browser has no path to give: it sends a file up to the server that the
  // page came from, which answers where it saved it. The agent of a chat that
  // runs there reads that path, so any file can be attached, whether or not
  // the agent reads images.
  const uploadsEnabled = ready && !filesEnabled && uploadsFiles && runsHere
  const attachEnabled = imagesEnabled || filesEnabled || uploadsEnabled

  // The inventory is the window's own Studio's, for the chat's folder on any
  // machine it reaches by path, except for a chat with no folder here (one
  // its environment lists), which that environment lists for the chat's
  // project there. The chat's id goes with it, so that machine reads them
  // where the chat runs (`conversationWorkingRoot` there).
  const listedWorkspaceId = environment.route && !workspaceRoot ? (hostSession?.workspaceId ?? null) : null
  const listedAgentId = listedWorkspaceId ? (hostSession?.agentId ?? null) : null
  const pairedSkills = useMemo(
    () =>
      environment.route && listedWorkspaceId
        ? {
            route: environment.route,
            workspaceId: listedWorkspaceId,
            ...(listedAgentId ? { agentId: listedAgentId } : {}),
            ...(environment.label ? { machineName: environment.label } : {}),
          }
        : null,
    [listedWorkspaceId, listedAgentId, environment.route, environment.label],
  )
  const skillInventory = useWorkspaceSkills(workspaceRoot, null, supportsSkills && !pairedSkills)
  // Held from render to render, as the "+" menu that takes them is memoized:
  // a list rebuilt each render redrew the menu on every keystroke and token.
  const attachedSkills = useMemo(
    () =>
      draftMetadata.skillIds.map(
        (id): WorkspaceSkill =>
          pickedSkills[id] ??
          skillInventory.skills.find((skill) => skill.id === id) ?? {
            id,
            name: id,
            source: 'custom',
            harnesses: [],
            installState: 'installed',
          },
      ),
    [draftMetadata.skillIds, pickedSkills, skillInventory.skills],
  )
  const setAttachedSkills = useCallback(
    (skills: WorkspaceSkill[]) => {
      const ids = [...new Set(skills.map((skill) => skill.id))].slice(0, 32)
      setPickedSkills((current) => ({ ...current, ...Object.fromEntries(skills.map((skill) => [skill.id, skill])) }))
      updateBinding({ conversationSkills: ids })
      setDraftMetadata((current) => ({ ...current, skillIds: ids }))
    },
    [updateBinding, setDraftMetadata],
  )
  const runMcpServerAction = useChatMcpAction()
  const liveMcpActions = useMemo(
    () =>
      runMcpServerAction && sessionId && mcpServerActions?.length
        ? {
            available: mcpServerActions,
            run: (serverId: string, action: ConversationMcpServerAction) =>
              runMcpServerAction({ sessionId, serverId, action }),
          }
        : undefined,
    [runMcpServerAction, sessionId, mcpServerActions],
  )
  // The project's knowledge base, on the machine that holds this chat: the
  // "+" menu sets it there, for the project's next chats (owner ruling
  // 2026-12-03). Read as the chat opens, since the Knowledge pill says where
  // it is; it is the setting each of the chat's sessions is told as it starts.
  // A dog bot is given its own instructions in its place, so its chat has none.
  const knowledgeFolder = residentThread ? null : (chatFolder ?? workspaceRoot ?? null)
  const knowledge = useKnowledgeBase(
    knowledgeFolder
      ? {
          target: {
            route: environment.route || WINDOW_STUDIO_ROUTE,
            name: environment.label ?? appCopy.workspace.agentComposer.knowledgeBaseMenu.thisComputer,
          },
          folder: knowledgeFolder,
        }
      : null,
    { eager: true },
  )
  // The last place the machine named, kept while it does not answer.
  const knowledgeLocation = knowledge?.lastShown ?? null
  const plusMenuSkills = useMemo(
    () =>
      supportsSkills
        ? {
            workspaceRoot,
            // A chat stages skills itself, so the workspace-wide inventory is
            // its list. Its servers were set when it started: they are listed
            // with how each is connecting, and none is picked from here.
            pluginId: null,
            skills: attachedSkills,
            onSkillsChange: setAttachedSkills,
            mcpServers: NO_MCP_SERVERS,
            onMcpServersChange: ignoreMcpServers,
            mcpCli: chatCli,
            mcpPickable: false,
            // A chat on a paired machine lists that machine's.
            ...(pairedSkills ? { remote: pairedSkills } : {}),
            // A live chat can reconnect its servers, switch them, and sign in
            // to one, as far as its CLI lets it; one on a paired machine as
            // far as that machine takes it, which its session says.
            ...(liveMcpActions ? { mcpActions: liveMcpActions } : {}),
          }
        : undefined,
    [supportsSkills, workspaceRoot, attachedSkills, setAttachedSkills, chatCli, pairedSkills, liveMcpActions],
  )
  // What this chat lends the Extensions page beside it (`chatMcpReach.ts`):
  // the folder and CLI whose servers it reads, and its hand on them. The page
  // lists this machine's MCP servers, so a chat whose servers are listed by
  // another machine (`pairedSkills`) has nothing of them to lend; its own MCP
  // card still shows them in full.
  useEffect(() => {
    if (!workspaceRoot || !chatCli || pairedSkills) return undefined
    return lendChatMcpReach(workspaceId, {
      workspaceRoot,
      cli: chatCli,
      ...(liveMcpActions ? { actions: liveMcpActions } : {}),
    })
  }, [chatCli, liveMcpActions, pairedSkills, workspaceId, workspaceRoot])
  // What a plugin card an agent drew lends from this chat: its CLI, whose
  // servers it reads, and a sign-in on this chat's own servers.
  const pluginOfferChat = useMemo<PluginOfferChat>(
    () => ({
      cli: chatCli ?? null,
      signIn:
        runMcpServerAction && sessionId && mcpServerActions?.includes('sign-in')
          ? (serverId: string) => runMcpServerAction({ sessionId, serverId, action: 'sign-in' })
          : null,
    }),
    [chatCli, runMcpServerAction, sessionId, mcpServerActions],
  )
  const removeDraftFile = useCallback(
    (path: string) =>
      setDraftMetadata((current) => ({ ...current, files: current.files.filter((entry) => entry !== path) })),
    [setDraftMetadata],
  )
  const removeContextTrigger = (range: { start: number; end: number }) => {
    setDraft((current) => current.slice(0, range.start) + current.slice(range.end))
    pendingCaretRef.current = range.start
    setComposerCaret(range.start)
    detachRecall()
  }
  // The `/` menu lists what the chat's CLI runs in this folder, plus Studio's
  // own few. A chat on another machine has no folder here to ask about: where
  // that machine lists its CLI's commands, the menu asks it for the chat's
  // folder there; elsewhere it holds Studio's commands, and the CLI's only
  // once a list for it has reached this machine.
  const listCommandsThere = transport.capabilities.commandList ? transport.listCommands : undefined
  // The window's own Studio lists them for the chat's folder where the
  // transport has no list of its own.
  const localCommands = transport.capabilities.commandList && !transport.listCommands
  const commandSource = useMemo<ChatCommandSource | undefined>(
    () =>
      listCommandsThere
        ? {
            // Kept under the CLI and the key this view asked with, whatever
            // that machine calls them.
            list: async (input) => ({
              ...(await listCommandsThere(input.refresh ? { refresh: true } : {})),
              cli: input.cli,
              cwd: input.cwd,
            }),
          }
        : undefined,
    [listCommandsThere],
  )
  const appCommands = useMemo(
    () =>
      studioAppCommands({
        model: Boolean(chatCli),
        effort: Boolean(capabilities?.reasoningEfforts?.length),
        terminal: resumesInTerminal,
        sideQuestion: sideQuestionApi !== null,
      }),
    [chatCli, capabilities?.reasoningEfforts?.length, resumesInTerminal, sideQuestionApi],
  )
  const conversationCommands = useConversationCommands(
    chatCli,
    localCommands ? workspaceRoot : (binding.sessionRoot ?? null),
    {
      appCommands,
      discover: localCommands || Boolean(commandSource),
      ...(commandSource ? { source: commandSource } : {}),
      agentCommands: agentRunsItsCommands,
    },
  )
  const commandCatalog = conversationCommands.catalog
  const commandMenuAvailable = Boolean(
    chatCli && (localCommands ? workspaceRoot : commandSource || conversationCommands.commands.length),
  )
  // A picked command's argument hint, shown under the field until the person
  // types past what the pick left there.
  const [commandHint, setCommandHint] = useState<{ command: string; hint: string; draft: string } | null>(null)
  const referencingChat = useMemo(
    () => ({ chatId, agentId: listedAgentId ?? agentId }),
    [chatId, listedAgentId, agentId],
  )
  const contextPicker = useComposerContextPicker({
    workspaceRoot,
    // Another machine's chat has no folder here, but the files opened from it
    // are remembered, each under its machine's own spelling.
    visitedRoot: workspaceRoot ?? (chatFolder ? chatFileToOpen(chatFolder, shellReach, environment.route) : null),
    draft,
    caret: menuCaret,
    // The type-ahead reads this machine's inventory, and a remote chat's that
    // machine's, as its "+" does.
    skillsEnabled: supportsSkills,
    remoteSkills: pairedSkills,
    // A file mention names a file in the chat's folder: on this machine's
    // disk, or, for a remote chat, in its folder over there, searched there.
    mentionsEnabled: transport.capabilities.mentions,
    chat: referencingChat,
    delegates: !isSubagent,
    commandMenu: commandMenuAvailable
      ? {
          commands: conversationCommands.commands,
          status: {
            cliLabel:
              chatCliOption?.label ?? providerEntry?.displayName ?? chatCli ?? appCopy.panels.agentChatView.theCLI,
            loading: conversationCommands.loading,
            error: commandCatalog?.error,
            answered: Boolean(commandCatalog?.fetchedAt),
            reportedCount: commandCatalog?.commands.length ?? 0,
            retry: conversationCommands.refresh,
          },
          onOpen: conversationCommands.refreshIfStale,
        }
      : null,
    onSend: ({ primary }) => {
      if (primary) commitComposerNow()
      else submitComposer()
    },
    onPickCommand: (command, range) => {
      // Studio's own commands act here and leave nothing to send. `/model`
      // leaves focus to the picker it opens, so its token goes without the
      // caret restore that would pull focus back into the field.
      if (command.source === 'app') {
        setCommandHint(null)
        if (command.name === 'model') {
          setDraft((current) => current.slice(0, range.start) + current.slice(range.end))
          setComposerCaret(range.start)
          detachRecall()
          setModelMenuOpen(true)
          return
        }
        removeContextTrigger(range)
        if (command.name === 'effort') cycleEffortRef.current()
        if (command.name === 'terminal') resumeInTerminalRef.current()
        if (command.name === 'btw' && !openSideQuestionRef.current())
          setPermissionNotice(appCopy.panels.agentChatView.aSideQuestionAsksAbout)
        return
      }
      // Everything else is text the CLI expands when the message goes out —
      // as `/name` where the token opens the message, and as a form the agent
      // reads mid-message anywhere else. A space already after the token is
      // reused rather than doubled.
      if (command.source === 'skill') rememberSkillUse(command.name)
      const opensMessage = tokenOpensMessage(draft, range.start)
      const text = commandInsertText(command, opensMessage)
      const end = text.endsWith(' ') && /^\s/u.test(draft.slice(range.end)) ? range.end + 1 : range.end
      const next = draft.slice(0, range.start) + text + draft.slice(end)
      setDraft(next)
      pendingCaretRef.current = range.start + text.length
      setComposerCaret(range.start + text.length)
      detachRecall()
      // Arguments follow a command only where it runs, at the message's start.
      setCommandHint(
        opensMessage && command.argumentHint
          ? { command: command.name, hint: command.argumentHint, draft: next }
          : null,
      )
    },
    onPickSkill: (skill, range) => {
      rememberSkillUse(skill.name)
      setAttachedSkills([...attachedSkills, skill])
      removeContextTrigger(range)
    },
    onPickMention: (mention, range) => {
      setDraftMetadata((current) => ({
        ...current,
        mentions: [
          ...current.mentions.filter((entry) => entry.path !== mention.path || entry.kind !== mention.kind),
          mention,
        ].slice(-50),
      }))
      removeContextTrigger(range)
    },
    onPickReference: ({ markdown }, range) => {
      const typed = /^\s/u.test(draft.slice(range.end)) ? markdown : `${markdown} `
      setDraft((current) => current.slice(0, range.start) + typed + current.slice(range.end))
      pendingCaretRef.current = range.start + typed.length
      setComposerCaret(range.start + typed.length)
      detachRecall()
    },
  })
  // ⌘S sets the draft aside, or on an empty box lists what was set aside
  // (agentChat/promptStashPicker.tsx). A stashed prompt comes back ahead of
  // anything typed since, the way "Edit from here" brings a message back.
  const stashPicker = usePromptStash({
    stashKeys: getEffectiveKeybindings(PROMPT_STASH_COMMAND, keybindingSettings),
    platform: keyPlatform,
    content: () => ({
      text: draft,
      files: draftMetadata.files,
      mentions: draftMetadata.mentions,
      images: attachments,
    }),
    clear: () => {
      clearDraft()
      setAttachments([])
      detachRecall()
    },
    restore: ({ prompt, images }) => {
      // A file that this tab holds has no path that an agent could read: it
      // comes back only into a chat that has it sent up.
      const files = uploadsFiles && filesEnabled ? prompt.files : prompt.files.filter((path) => !isHeldTabFile(path))
      if (files.length < prompt.files.length)
        setActionError(appCopy.panels.agentChatView.attachStashedFilesAgain(prompt.files.length - files.length))
      restoreDraftRef.current({
        text: prompt.text,
        files,
        skills: [],
        mentions: prompt.mentions,
        attachments: images,
      })
      return true
    },
    acceptsImages: imagesEnabled,
    empty: !draft.trim() && !attachments.length && !draftMetadata.files.length && !draftMetadata.mentions.length,
  })

  const pendingApprovalEntries = shape.pendingApprovals
  // A request leaves the field showing, and the field says what words do to it. A ready field
  // says the line New chat says (`CHAT_COMPOSER_PLACEHOLDER`): an empty box
  // with no words in it read as a panel rather than as a field, and the `/`
  // menu had no other mention on the box. Something in the way speaks instead.
  // Words sent while a permission or a plan waits decline it and go to the agent
  // that asked, and words sent while a question waits skip it the same way. A
  // command does not: it waits for its own turn. A question that the agent did
  // not wait for stays open beside whatever is sent.
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null)
  const requestShown = shownPendingRequest(
    orderedPendingRequests(pendingApprovalEntries.filter((entry) => entry.blocking !== false)),
    selectedRequestId,
  )
  const declinesWithWords = transport.capabilities.declineSends
  const declines =
    declinesWithWords &&
    requestShown &&
    operate &&
    ready &&
    sendAt === null &&
    respondingRequestId === null &&
    leadingSlashCommand(draft, commandCatalog?.commands) === null
      ? requestShown.requestId
      : null
  declinesRef.current = declines
  // A project's chat is written to by the project's name, as its empty page says it.
  const ownProject = useChatProject({ environment: null, chatId })
  const projectAround = useProjectAround()
  const composerPlaceholder =
    requestShown && declinesWithWords
      ? requestShown.requestKind === 'plan'
        ? appCopy.panels.agentChatView.respondToThePlanAbove
        : requestShown.requestKind === 'question'
          ? appCopy.panels.agentChatView.sendAMessageToSkipThe
          : appCopy.panels.agentChatView.respondToTheRequestAbove
      : !ready && !startupHolding
        ? readinessLabel(readiness)
        : ownProject && !binding.subagent && ownProject.agentId === (listedAgentId ?? agentId)
          ? appCopy.projects.message(ownProject.name)
          : projectAround && binding.subagent
            ? appCopy.projects.thread.message
            : CHAT_COMPOSER_PLACEHOLDER

  // Retry lives on the failed turn's error block in the transcript; only the
  // latest failed turn is retryable (retry re-sends the last user message).
  const lastFailedTurnId = !projection.activeTurn && ready ? shape.lastFailedTurnId : undefined

  const latestTurnId = shape.latestTurnId
  signInRetryNow.current = { failed: lastFailedTurnId, latest: latestTurnId, disabled: composerDisabled }
  const oldChrome = chromeRef.current
  const checkpointSeqs = shape.checkpointSeqs
  const stableCheckpointSeqs =
    oldChrome?.checkpointSeqs &&
    oldChrome.checkpointSeqs.size === checkpointSeqs.size &&
    [...checkpointSeqs].every((seq) => oldChrome.checkpointSeqs?.has(seq))
      ? oldChrome.checkpointSeqs
      : checkpointSeqs
  // Offered where the provider can drop turns from its own context and this
  // view can operate the conversation.
  const rewindEnabled =
    operate && !isSubagent && capabilities?.rewind === true && typeof transport.rewind === 'function'
  // Handoff, where the provider can start a fresh session pointed at a file
  // of the chat's messages and this view can operate the conversation.
  const handoffEnabled =
    operate && !isSubagent && capabilities?.handoff === true && typeof transport.handoff === 'function'
  const handingOffRef = useRef(false)
  const handoff = async () => {
    if (handingOffRef.current || !transport.handoff) return
    handingOffRef.current = true
    try {
      if (!chatKey.workspaceRoot) throw new Error(appCopy.panels.agentChatView.thisChatHasNoFolder)
      const handed = await transport.handoff({ key: chatKey })
      if (!handed.ok) throw new Error(handed.message)
    } catch (error) {
      showToast({
        tone: 'error',
        title: appCopy.panels.agentChatView.theChatWasNotHanded,
        description: errorMessage(error),
      })
    } finally {
      handingOffRef.current = false
    }
  }
  // "Fork from here", where the provider can be forked and this machine can
  // open the fork in a tab. A provider that branches only the session it is
  // running (an ACP agent's `session/fork`, `forkFromLiveSession`) has this
  // chat's session started first for a fork at the newest reply; any other
  // is not started for nothing. The chat's Studio answers where the fork is,
  // and it opens there. A paired machine's chat followed over the tailnet lane
  // is forked over there, never started here, and the fork opens as a pane
  // onto that machine (`openPairedFork`), until that lane is the protocol.
  const forkRef = useRef<(target: ForkFromHereTarget) => Promise<void>>(async () => undefined)
  forkRef.current = async (target) => {
    if (
      target.side === 'assistant' &&
      target.turnId === latestTurnId &&
      capabilities?.forkFromLiveSession === true &&
      transport.capabilities.startSession
    )
      await ensureSession()
    if (!conversation?.providerId) throw new Error(appCopy.panels.agentChatView.thisChatCannotBeForked)
    await forkChat({
      transport,
      key: chatKey,
      providerId: conversation.providerId,
      name: agent.name,
      target,
      ...(binding.openFork ? { open: binding.openFork } : {}),
    })
  }
  const forkFromHere = useCallback((target: ForkFromHereTarget) => forkRef.current(target), [])
  const onFork =
    operate && !isSubagent && capabilities?.fork === true && typeof transport.fork === 'function'
      ? forkFromHere
      : undefined
  // The Files and Folders setting is this Mac's, so only a chat that runs on
  // its disk, in a shell that can reach System Settings, offers to open it.
  const onOpenPrivacySettings =
    shellReach.revealInFolder && !onSshMachine && hostPlatform() === 'darwin' ? openMacosPrivacySettings : undefined
  // A side question is offered once the chat has a reply to ask about, and
  // carried on in a chat of its own where the chat can be forked here: from
  // its newest reply, once no turn runs, as Fork from here is.
  const sideQuestionOffered = sideQuestionApi !== null && latestTurnId !== undefined
  openSideQuestionRef.current = (question) => {
    if (!sideQuestionOffered) return false
    sideQuestion.show(question)
    return true
  }
  const sideQuestionMenuRow = useMemo(
    () => ({ onAsk: () => void openSideQuestionRef.current(), shortcut: sideQuestionShortcutLabel }),
    [sideQuestionShortcutLabel],
  )
  const continueSideQuestion =
    onFork && latestTurnId
      ? {
          disabled: projection.activeTurn ? appCopy.panels.agentChatView.availableOnceTheChatsTurn : null,
          onContinue: (question: string) =>
            forkFromHere({ side: 'assistant', turnId: latestTurnId, draft: { text: question } }),
        }
      : undefined
  // A failure that needs a CLI installed or updated opens this machine's
  // Settings ▸ Agents on the machine the chat runs on; another machine's
  // chat (an SSH machine's, a paired desktop's) says where in words instead.
  // A WSL distribution's CLIs are this PC's Settings ▸ Agents' to update.
  const elsewhere = chatRoute?.kind === 'ssh' || chatRoute?.kind === 'tailnet' || chatRoute?.kind === 'relay' // chat-locality-allow: Agent settings are this PC's and its distributions'
  const onOpenAgentSettings = elsewhere ? undefined : openAgentSettingsForChat
  const onCompact = operate ? compactFromCard : undefined
  // A chat that this view only reads (one that moved to another machine) can
  // still look ready; its composer is gone, and no card may send into it.
  const onContinue = operate ? continueTurn : undefined
  const retryDisabled = composerDisabled || !operate
  const chrome: TimelineChrome =
    oldChrome &&
    oldChrome.onOpenAgentSettings === onOpenAgentSettings &&
    oldChrome.onCompact === onCompact &&
    oldChrome.assistantName === assistantName &&
    oldChrome.signInFlow === signInFlow &&
    oldChrome.signInName === signInName &&
    oldChrome.retryAfterSignIn === (signedOutSubagent ? undefined : retryAfterSignIn) &&
    oldChrome.latestTurnId === latestTurnId &&
    oldChrome.retryTurnId === lastFailedTurnId &&
    oldChrome.onRetry === retry &&
    oldChrome.onContinue === onContinue &&
    oldChrome.retryDisabled === retryDisabled &&
    oldChrome.onSignIn === onSignIn &&
    oldChrome.onOpenPrivacySettings === onOpenPrivacySettings &&
    oldChrome.checkpointsEnabled === (capabilities?.checkpoints === true && !isSubagent) &&
    oldChrome.conversationRunning === projection.activeTurn &&
    oldChrome.checkpointSeqs === stableCheckpointSeqs &&
    oldChrome.rewindEnabled === rewindEnabled &&
    oldChrome.onFork === onFork &&
    oldChrome.onOpenSideQuestion === sideQuestion.reopen &&
    oldChrome.cli === chatCli
      ? oldChrome
      : {
          assistantName,
          latestTurnId,
          retryTurnId: lastFailedTurnId,
          onRetry: retry,
          onContinue,
          retryDisabled,
          onSignIn,
          signInFlow,
          signInName,
          retryAfterSignIn: signedOutSubagent ? undefined : retryAfterSignIn,
          onOpenPrivacySettings,
          platform: hostPlatform(),
          checkpointsEnabled: capabilities?.checkpoints === true && !isSubagent,
          conversationRunning: projection.activeTurn,
          checkpointSeqs: stableCheckpointSeqs,
          rewindEnabled,
          onRestoreDraft: restoreDraft,
          onFork,
          onOpenSideQuestion: sideQuestion.reopen,
          cli: chatCli,
          onOpenAgentSettings,
          onCompact,
        }
  chromeRef.current = chrome
  // What rows read besides their own item: it changes with a turn starting or
  // ending, a retry becoming possible, a jump's flash, a plugin card's session
  // changing, never with a token.
  // `chrome` is the previous object while nothing in it changed (above).
  const rowContext = useMemo(
    () => ({ chrome, flashRowId, hydrated, replayThroughSeq, unreadRowId, pluginOfferChat, residentThread }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chrome, flashRowId, hydrated, replayThroughSeq, unreadRowId, pluginOfferChat, residentThread],
  )
  // Background subagents keep Dog busy after the turn ends.
  const dogBackgroundAgents = useListedBackgroundAgents(workspaceId, agentId, dogShown && viewActive, binding.listed)
  // Dog, when he is turned on. A chat that nobody can see keeps no Dog, so a
  // hidden chat runs no animation; his place at the foot keeps its size.
  const chatDog = useMemo(
    () =>
      dogShown && viewActive ? (
        <ChatDog
          activeTurn={projection.activeTurn}
          awaitingApproval={projection.awaitingApproval}
          entries={projection.entries}
          backgroundAgents={dogBackgroundAgents}
          size={TRANSCRIPT_DOG_SIZE}
          {...(resident ? { face: resident.face } : {})}
        />
      ) : null,
    [
      resident?.face,
      dogShown,
      viewActive,
      projection.activeTurn,
      projection.awaitingApproval,
      projection.entries,
      dogBackgroundAgents,
    ],
  )
  // The questions that wait on the person, after the last message and before
  // Dog. In the foot rather than a row: the list lets go of a row that scrolls
  // away, and what was picked or typed on the card so far would go with it.
  const questionsRef = useRef<typeof pendingApprovalEntries>([])
  const asked = pendingApprovalEntries.filter(askedInTranscript)
  // The same list while the same ones wait: an agent that asked and works on
  // streams beside its card, and the foot is not drawn again for each token.
  if (asked.length !== questionsRef.current.length || asked.some((entry, at) => entry !== questionsRef.current[at]))
    questionsRef.current = asked
  const questions = questionsRef.current
  const questionAsked = questions.length > 0
  const answerQuestionRef = useRef(resolveApproval)
  answerQuestionRef.current = resolveApproval
  const answerQuestion = useCallback<typeof resolveApproval>((...answer) => answerQuestionRef.current(...answer), [])
  const questionBusy = respondingRequestId !== null || !operate
  const questionCard = useMemo(
    () =>
      questions.length > 0 ? (
        <TranscriptQuestions
          chat={`${workspaceId}:${agentId}`}
          pendingApprovals={questions}
          onApprove={answerQuestion}
          // Read-only: the question is shown, not answerable.
          busy={questionBusy}
          inSight={() => atBottomRef.current}
          // The box skips the question that the card shows.
          selectedId={selectedRequestId}
          onSelect={setSelectedRequestId}
        />
      ) : null,
    [workspaceId, agentId, questions, answerQuestion, questionBusy, atBottomRef, selectedRequestId],
  )
  const ofSubagent = Boolean(binding.subagent)
  // What the chat's sub-agents ask stands beside its own questions. Drawn
  // whether or not one asks: it finds that out by reading their chats.
  const [askingSubagents, setAskingSubagents] = useState<ReadonlySet<string>>(() => new Set())
  const subagentAsked = askingSubagents.size > 0
  const onSubagentAsking = useCallback((id: string, asking: boolean) => {
    setAskingSubagents((current) => {
      if (current.has(id) === asking) return current
      const next = new Set(current)
      if (asking) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])
  const endInSight = useCallback(() => atBottomRef.current, [atBottomRef])
  const subagentQuestions = useMemo(
    () =>
      ofSubagent ? null : (
        <SubagentRequests
          placement="transcript"
          workspaceId={workspaceId}
          agentId={agentId}
          inSight={endInSight}
          onAsking={onSubagentAsking}
        />
      ),
    [ofSubagent, workspaceId, agentId, endInSight, onSubagentAsking],
  )
  // The list's foot: with Dog shown, his row with the turn's status line to
  // his right, drawn as the list would have drawn that row (a long-lived
  // agent's chat says it in its own words). An element kept while nothing in it changes, so
  // the list draws its foot again only when it has to.
  const transcriptFoot = useMemo(
    () =>
      dogShown ? (
        <TranscriptFoot>
          {questionCard}
          {subagentQuestions}
          <TranscriptDogRow dog={chatDog}>
            {statusBesideDog === null ? null : residentThread ? (
              <ResidentThreadRow row={statusBesideDog} chrome={chrome} />
            ) : (
              <TimelineRow row={statusBesideDog} chrome={chrome} />
            )}
          </TranscriptDogRow>
          {resident?.foot}
        </TranscriptFoot>
      ) : questionCard || subagentQuestions ? (
        <TranscriptFoot>
          {questionCard}
          {subagentQuestions}
        </TranscriptFoot>
      ) : (
        TRANSCRIPT_FOOT
      ),
    [dogShown, chatDog, statusBesideDog, residentThread, chrome, resident?.foot, questionCard, subagentQuestions],
  )

  const latestCompletedTurnId = shape.latestCompletedTurnId ?? null
  if (hydrated && (atBottom || !replySeenRef.current) && replySeenRef.current?.turnId !== latestCompletedTurnId)
    replySeenRef.current = { turnId: latestCompletedTurnId }
  const newReplies = () => (replySeenRef.current ? repliesCompletedAfter(shapeEntries, replySeenRef.current.turnId) : 0)
  const markLatestSeen = () => {
    if (hydrated) replySeenRef.current = { turnId: latestCompletedTurnId }
  }
  // Install trailing space in the same render as the optimistic prompt, before
  // the scroll effect runs. Otherwise a send from scrollback is clamped to the
  // old scroll range and leaves the new prompt at the bottom.
  const effectiveAnchorId = pendingUserScrollIdRef.current ?? anchoredUserId
  const sentUserIndex = effectiveAnchorId ? timelineRows.findIndex((row) => row.id === effectiveAnchorId) : -1
  // Decided once, from the rows that were there as it was sent: a step unfolded
  // later must not lift the message.
  if (effectiveAnchorId && sentUserIndex >= 0 && sentFallsInViewRef.current?.id !== effectiveAnchorId) {
    const list = listRef.current?.getState()
    const before = sentUserIndex - 1
    // A list that has not been laid out yet has no height to go by.
    const end = list?.scrollLength && before >= 0 ? list.positionAtIndex(before) + list.sizeAtIndex(before) : 0
    sentFallsInViewRef.current = {
      id: effectiveAnchorId,
      inView: Number.isFinite(end) && sentMessageFallsInView(end, list?.scrollLength),
    }
  }
  const anchorUserIndex = sentFallsInViewRef.current?.inView ? -1 : sentUserIndex
  // Room enough below for the sent message to come to rest a sixth of the way
  // down, where the scroll to it puts it.
  const anchorUserOffset = anchorUserIndex >= 0 ? sentMessageRestOffset(listRef.current?.getState().scrollLength) : 0
  const rememberedRowIndex = scrollMemoryRef.current?.rowId
    ? timelineRows.findIndex((row) => row.id === scrollMemoryRef.current?.rowId)
    : -1

  // Orphan turn failure: lastError set but no transcript entry carries it (a
  // turn_failed with no turnId while nothing was streaming). Without this the
  // chat would look idle/successful with the only trace in Notifications.
  const hasFailedTurnEntry = shape.lastFailedTurnId !== undefined
  const latestTurnFailed = hasFailedTurnEntry && shape.lastFailedTurnId === latestTurnId
  // Whether this chat's permission preset can be changed from its picker: the
  // same gate the separate pill used to have. A preset the provider cannot run
  // stays listed, dimmed, with the reason.
  // A chat whose server lists its session (one not started here) shows the
  // preset that listing names, and none where it names none: a picker
  // showing a guess would be worse than none.
  const permissionsEditable =
    operate &&
    !isSubagent &&
    (hostSession === undefined || session?.permissionPreset !== undefined) &&
    Boolean(capabilities?.approvals || capabilities?.permissionPresets?.length)
  const managed = useMachineManagedPolicy(environment.route, serverName)
  const allowedPresets = capabilities?.permissionPresets
  const { permissionModes } = transport.capabilities
  const machineLabel = environment.label
  const presetRefusals = useMemo(
    () =>
      chatPermissionRefusals({
        managed,
        cli: chatCli,
        allowed: allowedPresets,
        permissionModes,
        ...(machineLabel ? { machineName: machineLabel } : {}),
      }),
    [chatCli, allowedPresets, permissionModes, machineLabel, managed],
  )
  // The CLI's modes under its own names. A mode of its own is offered where
  // this chat's runtime maps it: a local chat says which it maps, and a remote
  // one says so where its machine lists them (`conversation-cli-permission-modes`);
  // one from a machine that does not lists each preset's own mode.
  const permissionOptions = usePermissionModeOptions(chatCli, 'chat', capabilities?.permissionModes ?? NO_MODES)
  // A mode of the CLI's own at a preset this chat cannot run is dimmed with
  // that preset's reason.
  const permissionDisabledReasons = presetRefusals
    ? {
        ...presetRefusals,
        ...Object.fromEntries(
          permissionOptions
            .filter((option) => option.mode && presetRefusals[option.value])
            .map((option) => [option.id, presetRefusals[option.value]]),
        ),
      }
    : undefined
  // The looser modes a permission card offers to allow into: Auto and Bypass,
  // under the CLI's names for them, where they would ask less than the chat
  // does now and the chat can run them.
  // Held from render to render, as the dock that takes them is memoized: a
  // keystroke in the composer leaves the dock as it was.
  const approvalModeSwitches = useMemo<ApprovalModeSwitch[]>(
    () =>
      permissionsEditable && chatCli
        ? (['auto', 'bypass'] as const)
            .filter((preset) => isLooserCliPermissionPreset(preset, permissionPreset) && !presetRefusals?.[preset])
            .map((preset) => ({
              preset,
              label: appCopy.panels.agentChatView.allowAndSwitchTo(
                selectedPermissionOption(permissionOptions, preset)?.label ?? PRESET_CHIP_LABEL[preset],
              ),
            }))
        : [],
    [permissionsEditable, chatCli, permissionPreset, presetRefusals, permissionOptions],
  )
  const approveAndSwitch = useCallback(
    (requestId: string, preset: CliPermissionPreset) => void approveAndSwitchMode(requestId, preset),
    [approveAndSwitchMode],
  )
  // Type dropped paths at the caret, spaced off the words around them. The
  // field keeps its selection while the pointer is over the transcript, so a
  // drop there lands where the user left off typing.
  const insertComposerPaths = (paths: string[]) => {
    const field = composerRef.current
    // The field's own words: a path that took its time arrives after more was typed.
    const typed = field?.value ?? draft
    const selectionStart = field?.selectionStart ?? typed.length
    const selectionEnd = field?.selectionEnd ?? selectionStart
    const before = typed.slice(0, selectionStart)
    const lead = before.length > 0 && !/\s$/.test(before) ? ' ' : ''
    // A file from this chat's own SSH machine or paired desktop is typed as
    // that machine spells it: the agent runs there and cannot read this
    // computer's `ssh://` or `paired://` form.
    const chatSpelling = environment.route ? paneSpellingOf(environment.route) : null
    const spelled = paths.map((path) =>
      chatSpelling && !chatSpelling.guesses ? (chatSpelling.toMachine(path) ?? path) : path,
    )
    replaceComposerSelection({ selectionStart, selectionEnd }, `${lead}${spelled.map(quotePromptPath).join(' ')} `)
  }

  // Files attached by path join the draft as cards, each once. The send
  // carries them beside the words and main tells the agent where each is, so
  // a provider that reads no images or documents still reads them off the disk.
  const attachFilePaths = (paths: string[]) =>
    setDraftMetadata((current) => ({ ...current, files: [...new Set([...current.files, ...paths])] }))

  // How a drop, a pick or a paste is sorted here (sortFiles): a file from the
  // system is a card where `filesEnabled`, and typed as its path anywhere
  // else, as it always was; one from the studio's own panes is typed; an image
  // attaches where the provider reads images; a file with no path is uploaded
  // where the shell can.
  const fileSorting = { attachImages: imagesEnabled, attachByPath: filesEnabled }
  const takeFiles = ({ paths, files, images, pathless }: DroppedFiles) => {
    if (paths.length > 0) insertComposerPaths(paths)
    if (files.length > 0) attachFilePaths(files)
    if (images.length > 0) void trackAttaching(attachFiles(images))
    else setActionError(null)
    // No path here: a browser uploads them and types the server's paths. One
    // that cannot be is said, even beside images that did attach, so a file
    // never goes missing from a drop or a paste without a word.
    if (pathless.length > 0 && uploadsFiles && !runsHere)
      // The path that an upload answers is on the tab's own server, which this
      // chat's agent cannot read.
      setActionError(appCopy.panels.agentChatView.machineTakesNoFiles(serverName))
    else if (pathless.length > 0)
      void whileAddingFiles(
        pathless.length,
        pathsForPathlessFiles(pathless).then(({ paths: uploaded, message }) => {
          if (uploaded.length > 0) insertComposerPaths(uploaded)
          if (message) setActionError(refusedAttaching(message))
        }),
      )
    composerRef.current?.focus()
  }

  // A long paste attaches as a text file (shared/long-paste.ts), and pastes as
  // words where the chat takes no file. Whether it was taken.
  const attachLongPaste = (text: string, selection: { selectionStart: number; selectionEnd: number }): boolean => {
    if (!isLongPaste(text)) return false
    const asWords = () => replaceComposerSelection(selection, text)
    if (filesEnabled && window.api.attachPastedText)
      void whileAddingFiles(
        1,
        window.api.attachPastedText(text).then((path) => attachFilePaths([path]), asWords),
      )
    else if (filesEnabled && uploadsFiles)
      attachFilePaths([window.api.attachFile(new File([text], PASTED_TEXT_NAME, { type: 'text/plain' }))])
    else if (uploadsFiles && runsHere)
      void whileAddingFiles(
        1,
        pathsForPathlessFiles([new File([text], PASTED_TEXT_NAME, { type: 'text/plain' })]).then(({ paths }) =>
          paths.length > 0 ? insertComposerPaths(paths) : asWords(),
        ),
      )
    else return false
    return true
  }

  // A pick from the system's file dialog, sorted as a drop is where files
  // attach by path; where only images do, the dialog offered images alone.
  takePickedFilesRef.current = (files) =>
    filesEnabled || uploadsEnabled ? takeFiles(sortFiles(files, fileSorting)) : void trackAttaching(attachFiles(files))

  // A file dropped anywhere on the chat lands in the composer — over the
  // transcript as much as on the composer. Aiming a drag at a field a few lines
  // tall is a needless target, and a drop that missed it used to do nothing at
  // all. The composer still lights up as the drop's destination. Any file takes,
  // sorted as `takeFiles` sorts it. A row the stream or the list's
  // virtualization removes mid-drag never reports its leave; the drop target
  // asks where the pointer went instead of counting (useFileDropTarget). The
  // drop it claims is also what keeps the field's own drop from typing a studio
  // drag's paths a second time when it lands on the field itself. While the
  // composer takes no input the drag passes the chat by, and a readiness change
  // mid-drag takes the affordance down with it.
  const { active: dropActive, handlers: fileDropHandlers } = useFileDropTarget({
    enabled: !composerInputDisabled,
    accepts: dataTransferHasDroppableFiles,
    onDrop: (dataTransfer) => takeFiles(sortDroppedFiles(dataTransfer, fileSorting)),
  })

  const orphanTurnError = projection.lastError && !hasFailedTurnEntry ? projection.lastError : null
  // While the last-known conversation is drawn, the live stream not reaching
  // the machine is what the banner already says.
  const shownHistoryError = lastKnown ? null : historyError
  const composerError = actionErrorMessage ?? persistenceError ?? shownHistoryError ?? orphanTurnError
  // A first message that could not start the agent because it is not signed
  // in: the agent's sign-in in place of the error, and the message held.
  const startSignIn =
    signInFlow && failedSend && startSignInFor !== null && actionErrorMessage === startSignInFor
      ? signInFlow
      : undefined
  // Retry only where there is something to send again: the send that failed,
  // or a turn that failed without a transcript entry to carry its own Retry.
  const composerRetry = actionError
    ? failedSend
      ? retryFailedSend
      : null
    : !persistenceError && !shownHistoryError && orphanTurnError
      ? retry
      : null
  // An error set by this view's own action is cleared at its source; one that
  // comes from elsewhere (the draft store, the history subscription, the
  // projection) is hidden until it clears and a new one arrives.
  const [dismissedError, setDismissedError] = useState<string | null>(null)
  useEffect(() => {
    if (!composerError) setDismissedError(null)
  }, [composerError])
  const dismissComposerError = () => {
    if (actionError) setActionError(null)
    else setDismissedError(composerError)
  }
  // The session's standing notices, dismissed by their words for as long as
  // this view is open: the same notice again says nothing new.
  const [dismissedNotices, setDismissedNotices] = useState<ReadonlySet<string>>(() => new Set())
  const dismissNotice = (notice: string) => setDismissedNotices((current) => new Set(current).add(notice))
  const billingNotice = apiKeyBillingNotice(projection.apiKeySource)
  // A request in the tray, whose other rows step aside for it.
  const requestPending = pendingApprovalEntries.some((entry) => !askedInTranscript(entry))
  // A question's card held focus and has gone with its answer: the keyboard
  // goes to the field, rather than to the page.
  const questionAskedRef = useRef(false)
  useEffect(() => {
    const answered = questionAskedRef.current && !questionAsked
    questionAskedRef.current = questionAsked
    if (!answered) return
    const active = document.activeElement
    if (!active || active === document.body) composerRef.current?.focus()
  }, [questionAsked])

  // The chat's permissions, on the engine picker's trailing row beside effort —
  // the same place a launch from New chat picks them — bound to this chat's
  // own preset, which a live session changes in place.
  // ⌘⇧A (`chat.permissionMode.open`): the picker, then its permission menu.
  // Nothing where this chat has no permissions to change.
  const openModelPickerForPermissions = useCallback(() => setModelMenuOpen(true), [])
  const openPermissionMenuFromPicker = usePermissionMenuShortcut(modelMenuOpen, openModelPickerForPermissions)
  const permissionMenuShown = Boolean(chatCli && permissionsEditable && !residentThread)
  openPermissionMenuRef.current = () => {
    if (permissionMenuShown) openPermissionMenuFromPicker()
  }
  const composerPermissions =
    chatCli && permissionsEditable
      ? () => (
          <PermissionFooter
            options={permissionOptions}
            preset={permissionPreset}
            mode={permissionMode}
            disabled={permissionChanging}
            disabledReasons={permissionDisabledReasons}
            onSelect={(next) => void changePermissionPreset(next.value, next.mode)}
          />
        )
      : null
  // A safeguard that is off (Bypass), or a preset this chat cannot run, is a
  // standing warning. Its chip used to say so on the row; inside the picker it
  // would go quiet, so the engine chip carries the warn tint and the words.
  const composerPermissionWarn = composerPermissions
    ? (presetRefusals?.[permissionPreset] ??
      (permissionPreset === 'bypass'
        ? appCopy.panels.agentChatView.permissions(
            agentPermissionChipLabel(permissionOptions, permissionPreset, permissionMode),
          )
        : null))
    : null
  const stripFacts = useConversationStripFacts({
    workspaceId,
    agentId,
    workspace: binding.workspace,
    workspaceRoot,
    transport,
    listed: binding.listed ?? null,
  })
  // ── What the agent changed ───────────────────────────────────────────────
  // Published for the Work tab, whose Changes row counts what the strip
  // counts, so the two never disagree.
  usePublishChatChanges({
    workspaceId,
    agentId,
    entries: projection.entries,
    added: stripFacts.changes?.added ?? null,
    removed: stripFacts.changes?.removed ?? null,
  })
  // ── Scheduling the next message ──────────────────────────────────────────
  // Offered where the chat's server keeps scheduled messages
  // (`hostSchedule`): it keeps the message and sends it, so it goes at its
  // time whether or not this window is open then, and the tray draws what it
  // says it keeps.
  const hostSchedule =
    transport.capabilities.hostSchedule && transport.scheduleSend ? (binding.hostSchedule ?? null) : null
  const scheduledShown = operate && hostSchedule !== null
  // Not offered where that machine's policy lets nothing go at a set time. What
  // is saved there already stays in the tray, with the reason.
  const scheduleOffered = scheduledShown && !schedulesRefusalOf(managed)
  // What a scheduled message carries is its text: a picture or a file staged
  // with it is the moment's, and is not kept for later.
  const scheduleBlocked =
    attachments.length > 0 || draftMetadata.files.length > 0
      ? appCopy.panels.agentChatView.aScheduledMessageCarriesText
      : null
  // What the chat's server knows of its agents' usage limits
  // (`hostUsageLimits`): the strip's plans, the tray's notice, and the time
  // "When my limit resets" picks.
  const hostUsageLimits = transport.capabilities.hostUsageLimits ? (binding.hostUsageLimits ?? null) : null
  // "When my limit resets": offered where the chat's provider meters its use
  // and its server has said when a window resets. The server keeps the
  // provider with the message and asks the limit again when its time comes.
  const scheduleLimitProvider = hostUsageLimits ? usageLimitProviderOf(conversation?.providerId) : null
  // Read whether or not a time is picked: the "+" menu's Schedule page offers it.
  const scheduleLimitSnapshot =
    scheduleOffered && hostUsageLimits ? selectUsageLimitSnapshot(hostUsageLimits.state, scheduleLimitProvider) : null
  const limitResetAt = limitResetSendAt(scheduleLimitSnapshot, Date.now())
  const sendAtLimitReset = useMemo<SendAtLimitReset | null>(
    () =>
      limitResetAt !== null
        ? {
            at: limitResetAt,
            on: sendAtLimit,
            onPick: () => {
              setSendTime({ at: limitResetAt, atLimitReset: true })
            },
          }
        : null,
    [limitResetAt, sendAtLimit],
  )
  // The "+" menu's Schedule row and its pages: a time picked there is the
  // tag's time, and the send then schedules, as the tag's own editor leaves it.
  const scheduleOption = useMemo<ScheduleMenuModel | undefined>(
    () =>
      scheduleOffered
        ? {
            target: 'message',
            disabled: sendAt === null ? scheduleBlocked : null,
            current:
              sendAt === null
                ? null
                : {
                    words: sendAtLimit
                      ? appCopy.workspace.agentComposer.schedule.scheduleMenu.whenTheLimitResets
                      : sendTimeWords(sendAt, Date.now()),
                    once: sendAt,
                    cron: null,
                    limitReset: sendAtLimit,
                  },
            limitResetAt,
            timezone: localTimeZone(),
            onPick: (pick) => {
              if (pick.kind === 'limit-reset') sendAtLimitReset?.onPick()
              else if (pick.kind === 'once') setSendAt(pick.at)
            },
            onClear: () => setSendAt(null),
          }
        : undefined,
    [scheduleOffered, sendAt, sendAtLimit, scheduleBlocked, limitResetAt, sendAtLimitReset, setSendAt],
  )
  // A chat that stops offering it (moved to another machine) sends as usual, and
  // so does a kept message that is taken back to edit where the policy lets
  // nothing be scheduled. A chat whose server has not said yet has only just
  // been drawn, and keeps the time that it was handed when an artifact was
  // opened or closed.
  const scheduleWasOfferedRef = useRef(false)
  useEffect(() => {
    if (sendAt !== null && !scheduleOffered && (scheduleWasOfferedRef.current || scheduledShown)) setSendAt(null)
    scheduleWasOfferedRef.current = scheduleOffered
  }, [scheduleOffered, scheduledShown, sendAt, setSendAt])
  // A paired machine's scheduled message is sent early, or deleted, over
  // there; a refusal is said here in that machine's words.
  const askHostScheduled = useCallback(
    async (ask: 'send' | 'delete', message: ScheduledMessageView): Promise<boolean> => {
      const call = ask === 'send' ? transport.sendScheduledNow : transport.cancelScheduled
      if (!call) return false
      let result: { ok: true } | { ok: false; message: string }
      try {
        result = await call({ key: chatKey, scheduledId: message.id })
      } catch (err) {
        result = {
          ok: false,
          message: errorMessage(err, appCopy.panels.agentChatView.itDidNotAnswer),
        }
      }
      if (!result.ok)
        setActionError(
          appCopy.panels.agentChatView.couldNotSendOrDeleteTheScheduledMessage(
            serverName,
            ask,
            result.message.replace(/\.$/u, ''),
          ),
        )
      return result.ok
    },
    [transport, chatKey, serverName],
  )
  const sendHostScheduledNow = useCallback(
    (message: ScheduledMessageView) => void askHostScheduled('send', message),
    [askHostScheduled],
  )
  const deleteHostScheduled = useCallback(
    (message: ScheduledMessageView) => void askHostScheduled('delete', message),
    [askHostScheduled],
  )
  const editScheduledMessage = useCallback(
    (message: ScheduledMessageView & { queued?: true }) => {
      void askHostScheduled('delete', message).then((deleted) => {
        if (!deleted) return
        setDraft((current) => [message.text, current].filter(Boolean).join('\n'))
        // One the server held for the turn's end was set for no time: it
        // comes back as a plain draft.
        if (!message.queued) setSendAt(message.sendAt > Date.now() ? message.sendAt : defaultSendAt(Date.now()))
        composerRef.current?.focus()
      })
    },
    [setDraft, setSendAt, askHostScheduled],
  )
  scheduleDraftRef.current = async () => {
    if (sendAt === null) return
    if (scheduleBlocked) {
      setActionError(appCopy.panels.agentChatView.aScheduledMessageCarriesTextOrSendNow)
      return
    }
    const text = trimMessageText(draft)
    if (!text) return
    if (sendAt <= Date.now()) {
      setActionError(appCopy.panels.agentChatView.thatTimeHasPassedPick)
      return
    }
    // Kept and sent by the chat's server; its tray rows come back from what
    // it says it keeps.
    const untilLimitReset = sendAtLimit && scheduleLimitProvider ? scheduleLimitProvider : undefined
    let kept: { ok: true } | { ok: false; message: string }
    schedulingRef.current = true
    setScheduling(true)
    try {
      kept = (await transport.scheduleSend?.({
        key: chatKey,
        message: text,
        sendAt,
        ...(untilLimitReset ? { untilLimitReset } : {}),
      })) ?? { ok: false, message: appCopy.panels.agentChatView.itDoesNotScheduleMessages }
    } catch (err) {
      kept = { ok: false, message: errorMessage(err, appCopy.panels.agentChatView.itDidNotAnswer2) }
    } finally {
      schedulingRef.current = false
      setScheduling(false)
    }
    if (!kept.ok) {
      setActionError(
        appCopy.panels.agentChatView.couldNotScheduleTheMessage(serverName, kept.message.replace(/\.$/u, '')),
      )
      return
    }
    setActionError(null)
    // Only what was scheduled leaves the box: the person may have typed on, or
    // picked another time, while the server answered.
    setDraft((now) => (now.startsWith(draft) ? now.slice(draft.length).trimStart() : now))
    setDraftMetadata((now) => ({
      ...now,
      skillIds: now.skillIds.filter((id) => !draftMetadata.skillIds.includes(id)),
      mentions: now.mentions.filter((mention) => !draftMetadata.mentions.includes(mention)),
    }))
    flushDraft()
    setSendTime((now) => (now && now.atLimitReset === sendAtLimit && (sendAtLimit || now.at === sendAt) ? null : now))
  }
  // The pull requests this conversation opened and the local servers its
  // agents started, as the chat's server lists them (`binding.listed`).
  const conversationPullRequests = binding.listed?.pullRequests ?? NO_PULL_REQUESTS
  // ⌘⇧K (`chat.pullRequest.copyNumber`): the chat's pull request, the one its
  // mark names, as "#123". Nothing when it has none.
  copyPullRequestNumberRef.current = () => {
    const pullRequest = primaryPullRequest(conversationPullRequests)
    if (pullRequest) void copyToClipboardWithToast(`#${pullRequest.number}`)
  }
  // The person's "Stop watching" on the strip's pull request, asked of the
  // server that keeps the watch, where this client may drive the chat; the
  // record's change comes back through the list.
  const unwatch = operate ? transport.unwatchPullRequest : undefined
  const stopWatchingPullRequest = useCallback(
    (url: string) => {
      void unwatch?.({ key: chatKey, url }).then((stopped) => {
        if (!stopped.ok) setActionError(appCopy.panels.agentChatView.couldNotStopWatchingThe(stopped.message))
      })
    },
    [unwatch, chatKey],
  )
  // Drawn read-only, and opened from here only where their address reaches
  // here. Another machine's are labelled with its name.
  const conversationLocalServers = binding.listed?.localServers ?? NO_LOCAL_SERVERS
  // The machine by its name, not its tailnet address, as its tabs and rows
  // name it: the part after the first label is the same for every machine.
  // The name the person gave the machine comes first.
  const remoteMachineName =
    environment.label !== null ? machineNameOf(stripFacts.machine?.identity, shortMachineName(environment.label)) : null
  // A server on that machine's loopback only is opened by having that
  // machine share it on the tailnet, which only a window that may drive the
  // chat can ask (`localServers.share` is `conversation:operate`). A
  // read-only pairing, or a machine not connected, is told that the server
  // opens only there. A machine that lets this window drive the chat but does
  // not offer the share runs a BuildDog too old to be asked.
  const shareLocalServer = transport.shareLocalServer
  const { hostLocalServerShare } = transport.capabilities
  const sharingHeldBy = managed && !policyAllows(managed.policy, 'remoteControl') ? managed.organization : undefined
  const serversElsewhere = useMemo<LocalServersElsewhere | null>(() => {
    if (remoteMachineName === null) return null
    const ask = shareLocalServer
      ? (server: StudioLocalServer) => shareLocalServer({ key: chatKey, serverId: server.id })
      : undefined
    return {
      machineName: remoteMachineName,
      ...localServerShareOf({ operate, hostLocalServerShare, share: ask }),
      heldBy: sharingHeldBy,
    }
  }, [remoteMachineName, shareLocalServer, operate, hostLocalServerShare, chatKey, sharingHeldBy])
  const stripLocalServers = useMemo(
    () =>
      conversationLocalServers.length > 0
        ? {
            workspaceId,
            servers: conversationLocalServers,
            ...(serversElsewhere ? { elsewhere: serversElsewhere } : {}),
          }
        : null,
    [conversationLocalServers, serversElsewhere, workspaceId],
  )
  // The subscription limits of the agent this chat runs on, as the chat's
  // server says its agents reported them (`hostUsageLimits`). A chat on WSL
  // or an SSH machine has its agent's readings over there, and nothing there
  // says them yet.
  const usageLimitsShown = useWorkspaceStore((s) => s.appSettings.appearance.usageLimits)
  const hostUsageProvider = usageLimitsShown && hostUsageLimits ? usageLimitProviderOf(conversation?.providerId) : null
  const stripUsageLimits = hostUsageLimits ? selectUsageLimitSnapshot(hostUsageLimits.state, hostUsageProvider) : null
  // The resume row's buttons ask the chat's server, which sends the resume;
  // a refusal is said here in its words.
  const actOnHostUsageLimit = useCallback(
    (action: 'schedule' | 'cancel' | 'dismiss' | 'retry', always?: boolean) => {
      const resume = transport.usageLimitResume
      if (!resume) return
      void resume({ key: chatKey, action, ...(always ? { always: true } : {}) }).then(
        (result) => {
          if (!result.ok)
            setActionError(appCopy.panels.agentChatView.couldNotDoThat(serverName, result.message.replace(/\.$/u, '')))
        },
        () => setActionError(appCopy.panels.agentChatView.didNotAnswer(serverName)),
      )
    },
    [transport, chatKey, serverName],
  )
  // "Create PR" is asked of the server the chat runs on, which does every
  // step in the chat's own checkout there (owner ruling 2026-10-18), where it
  // serves it and this client may drive the chat.
  const pullRequestHost = useMemo(
    () => (transport.capabilities.hostPullRequests && operate ? (transport.pullRequestHost?.(chatKey) ?? null) : null),
    // The capability is read off the transport each render; a host is made for the chat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [transport, transport.capabilities.hostPullRequests, operate, chatKey],
  )
  // A turn ending moves the transcript's shape, and a token never does: read
  // when the shape moves, not on every streamed frame, which scanned back over
  // the whole running turn's events each time.
  const lastTurnEnd = useMemo(() => {
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index]
      if (event.type === 'turn_completed' || event.type === 'turn_failed') return event.id
    }
    return ''
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structureRevision])
  const [createPullRequestAsk, setCreatePullRequestAsk] = useState(0)
  const askCreatePullRequestAgain = useCallback(() => setCreatePullRequestAsk((count) => count + 1), [])
  const createPullRequestState = useCreatePullRequestState(
    // Not asked while the conversation owns an open pull request: the slot is that one's.
    conversationPullRequests.some((pr) => pr.state === 'open') ? null : pullRequestHost,
    [
      lastTurnEnd,
      stripFacts.branch?.name ?? '',
      stripFacts.changes ? `${stripFacts.changes.added}:${stripFacts.changes.removed}` : '',
      conversationPullRequests.map((pr) => `${pr.url}:${pr.state}`).join(','),
      createPullRequestAsk,
    ].join('|'),
  )
  const createPullRequestForge = createPullRequestState?.forge ?? null
  // Held here rather than by the panel's control, which unmounts whenever the
  // panel closes or a tool takes the column: a step in progress or a failure to
  // record the pull request is still there when it comes back.
  const createPullRequestFlow = useCreatePullRequestFlow(
    pullRequestHost,
    createPullRequestForge,
    askCreatePullRequestAgain,
  )
  // Held on while the flow shows its dialog, a step or a failure: the pull
  // request it just opened makes the checkout stop reading as ready, and that
  // must not take a failure to record it off the screen unread.
  const createPullRequestReady = createPullRequestState?.readiness.ready === true
  const createPullRequest = useMemo(
    () =>
      createPullRequestFlow && (createPullRequestReady || createPullRequestFlow.held)
        ? { flow: createPullRequestFlow, ready: createPullRequestReady, forge: createPullRequestForge }
        : null,
    [createPullRequestFlow, createPullRequestReady, createPullRequestForge],
  )
  // ── The pills above the composer ─────────────────────────────────────────
  // What the chat has going on, read off what its server already says: its
  // sub-agents (this window's records for a chat here, the machine's list for
  // one there), its transcript's shape, its pull requests, servers and
  // scheduled messages. The shells and monitors its process left running and
  // its goal only while a session is live: a transcript read back after a
  // restart names a process that is gone.
  const hereSubagents = useStudioSubagents(workspaceId, agentId)
  const listedHere = useRemoteChat(workspaceId, agentId)
  const listedSubagents = listedHere?.agentId === agentId ? listedHere.subagents : null
  const pillSubagents = useMemo(
    () => (listedSubagents ? studioSubagentsOf(listedSubagents) : hereSubagents),
    [listedSubagents, hereSubagents],
  )
  const signInPlaces = useMemo(() => subagentSignInPlaces(shapeEntries, pillSubagents), [shapeEntries, pillSubagents])
  const turnSubagents = useMemo(
    () => ({
      signInPlaces,
      workspaceId,
      chatId,
      chatHostId,
      cliRuntimes: cliRuntimes as ConversationCliRuntimeOverrides,
    }),
    [signInPlaces, workspaceId, chatId, chatHostId, cliRuntimes],
  )
  const pillBackgroundTasks =
    sessionId !== null && !projection.activeTurn ? projection.backgroundTasks : NO_BACKGROUND_TASKS
  const pillScheduled = useMemo(
    (): ChatPillScheduled | null =>
      scheduledShown && hostSchedule
        ? {
            messages: hostSchedule.messages,
            machineName: hostSchedule.machineName,
            onSendNow: sendHostScheduledNow,
            onEdit: editScheduledMessage,
            onDelete: deleteHostScheduled,
          }
        : null,
    [scheduledShown, hostSchedule, sendHostScheduledNow, editScheduledMessage, deleteHostScheduled],
  )
  const interruptRef = useRef(interrupt)
  interruptRef.current = interrupt
  const stopBackground = useCallback(() => void interruptRef.current(), [])
  // The workflows the chat's agent started: the Workflow pill and the
  // conversation's Workflow row each open the board in place of the chat.
  const openWorkflow = useOpenWorkflowBoard(agentId)
  const chatWorkflows = useMemo(
    () => (openWorkflow ? { workflows: projection.workflows, open: openWorkflow } : null),
    [projection.workflows, openWorkflow],
  )
  // Read by the conversation's Workflow row, by this view's key: a store
  // rather than a provider around the transcript, so a keystroke in the box
  // draws nothing more than it did.
  usePublishChatWorkflows(conversationKey, chatWorkflows)
  const isSubagentChat = binding.subagent !== undefined
  // The chat of a project itself, whose threads and artifacts stand beside it.
  const ofProject = !isSubagentChat && isProjectsAgent(projectAround, agentId)
  // Any other chat's subagent has its work in a block above its transcript (subagentWork.tsx).
  // A project's thread says it above its message box, as a chat does.
  const workAbove = isSubagentChat && projectAround === null
  const personAt = useMemo(
    () => (ofProject ? lastPersonAt(shapeEntries, hasMore) : null),
    [ofProject, shapeEntries, hasMore],
  )
  useFollowProjectThreads({
    on: ofProject,
    workspaceId,
    agentId,
    chatId,
    workspaceRoot: workspaceRoot ?? '',
    transport,
    personAt,
  })
  const projectCounts = useProjectCounts(workspaceId, agentId)
  const pillInput = useMemo(
    () => ({
      workspaceId,
      entries: shapeEntries,
      activeTurn: projection.activeTurn,
      goal: sessionId !== null ? projection.goal : null,
      backgroundTasks: pillBackgroundTasks,
      ...(operate ? { onStopBackground: stopBackground } : {}),
      stoppingBackground: pending === 'stopping',
      // A project's threads are counted at the row's head (projectCounts.tsx).
      subagents: ofProject ? NO_SUBAGENTS : pillSubagents,
      laneCli: chatCli,
      pullRequests: conversationPullRequests,
      ...(unwatch ? { onStopWatchingPullRequest: stopWatchingPullRequest } : {}),
      localServers: conversationLocalServers,
      ...(serversElsewhere ? { serversElsewhere } : {}),
      scheduled: pillScheduled,
      workflows: projection.workflows,
      ...(openWorkflow ? { onOpenWorkflow: openWorkflow } : {}),
      workShown: workAbove,
    }),
    [
      projection.workflows,
      openWorkflow,
      workspaceId,
      shapeEntries,
      projection.activeTurn,
      projection.goal,
      sessionId,
      pillBackgroundTasks,
      operate,
      stopBackground,
      pending,
      pillSubagents,
      chatCli,
      conversationPullRequests,
      unwatch,
      stopWatchingPullRequest,
      conversationLocalServers,
      serversElsewhere,
      pillScheduled,
      workAbove,
      ofProject,
    ],
  )
  const pillFacts = useChatPillFacts(pillInput)
  const [pillsShown, setPillsShown] = useChatPillsShown()
  const hidePills = useCallback(() => setPillsShown(false), [setPillsShown])
  const showPills = useCallback(() => setPillsShown(true), [setPillsShown])
  // ── What can be done to the chat as a whole ──────────────────────────────
  // The "+" menu's "This chat" group and the Actions card it opens
  // (chatActions.tsx): the actions the chat's agent CLI has, as its
  // capabilities and this view's transport say, each the same code its older
  // door runs. The callbacks go through refs so the "+" (memoized) redraws
  // only when what it lists changes, never on a token.
  // A chat with no reply yet has nothing to compact, hand off, fork or rewind.
  const chatActionIds = chatActionsOffered({
    cli: chatCli,
    capabilities,
    operate: operate && latestTurnId !== undefined,
    subagent: isSubagent,
    carries: {
      compact: chatCompacts(chatCli),
      handoff: handoffEnabled,
      fork: onFork !== undefined,
      rewind: rewindEnabled,
      sideQuestion: sideQuestionOffered,
      terminal: resumesInTerminal,
    },
  })
  const chatActionIdsKey = chatActionIds.join(',')
  const chatContextPercent = contextReading ? contextUsedPercent(contextReading.used, contextReading.total) : null
  const chatActionsLive = useRef({
    compact: () => {},
    handoff: () => {},
    fork: forkFromHere,
    canRestoreFiles: (_seq: number): boolean => false,
    sideQuestion: () => {},
    terminal: () => {},
    command: (_command: ConversationCommand) => {},
  })
  chatActionsLive.current = {
    compact: () => void sendTurnRef.current('/compact'),
    handoff: () => void handoff(),
    fork: forkFromHere,
    canRestoreFiles: (seq) => capabilities?.checkpoints === true && !isSubagent && checkpointSeqs.has(seq),
    sideQuestion: () => void openSideQuestionRef.current(),
    terminal: () => resumeInTerminalRef.current(),
    // A command from the card opens the message, as one typed after `/` does,
    // and waits there for its arguments or for Enter.
    command: (command) => {
      const next = commandIntoDraft(draft, command)
      setDraft(next.draft)
      pendingCaretRef.current = next.caret
      setComposerCaret(next.caret)
      detachRecall()
      setCommandHint(
        command.argumentHint ? { command: command.name, hint: command.argumentHint, draft: next.draft } : null,
      )
      composerRef.current?.focus()
    },
  }
  // The agent's own commands, under the card's actions: the `/` list's rows
  // that are neither skills (the Skills card's) nor the app's own.
  const reportedCommands = conversationCommands.commands
  const chatActionCommandList = useMemo(
    () => chatActionCommands(reportedCommands, chatActionIds),
    // The ids are read through their key, which moves only when they do.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reportedCommands, chatActionIdsKey],
  )
  const commandsLoading = conversationCommands.loading
  const refreshCommandsForActions = conversationCommands.refreshIfStale
  const [actionsCardOpen, setActionsCardOpen] = useState(false)
  // The Skills and MCP cards (below) stand in the same place: one card at a time.
  const [skillsCardOpen, setSkillsCardOpen] = useState(false)
  const [mcpCardOpen, setMcpCardOpen] = useState(false)
  const plusMenuRef = useRef<ComposerPlusMenuHandle>(null)
  const composerToolsRef = useSizeAttributes<HTMLDivElement>(COMPOSER_TOOL_SIZES)
  const chatActionsModel = useMemo<ChatActionsModel | null>(
    () =>
      chatActionIdsKey
        ? {
            offered: chatActionIdsKey.split(',') as ChatActionsModel['offered'],
            entries: shapeEntries,
            commands: chatActionCommandList,
            commandsLoading,
            onCommand: (command) => chatActionsLive.current.command(command),
            running: projection.activeTurn,
            contextPercent: chatContextPercent,
            compactDisabled: composerDisabled,
            onCompact: () => chatActionsLive.current.compact(),
            onHandoff: () => chatActionsLive.current.handoff(),
            onFork: (target) => chatActionsLive.current.fork(target),
            canRestoreFiles: (seq) => chatActionsLive.current.canRestoreFiles(seq),
            onRestoreDraft: restoreDraft,
            onSideQuestion: () => chatActionsLive.current.sideQuestion(),
            onTerminal: () => chatActionsLive.current.terminal(),
            onAllActions: () => {
              setSkillsCardOpen(false)
              setMcpCardOpen(false)
              setActionsCardOpen(true)
              // The list is the agent's to give, so it is asked for again when old.
              refreshCommandsForActions()
            },
          }
        : null,
    [
      chatActionIdsKey,
      shapeEntries,
      chatActionCommandList,
      commandsLoading,
      refreshCommandsForActions,
      projection.activeTurn,
      chatContextPercent,
      composerDisabled,
      restoreDraft,
    ],
  )
  const chatActionsSection = useMemo(() => chatActionsMenuSection(chatActionsModel), [chatActionsModel])
  // A chat that loses its actions (the pairing drops to following) takes the
  // card with it, and it does not come back by itself when they return.
  if (actionsCardOpen && chatActionsModel === null) setActionsCardOpen(false)
  const closeActionsCard = useCallback((focusBack: boolean) => {
    setActionsCardOpen(false)
    if (focusBack) plusMenuRef.current?.focus()
  }, [])
  const openPlusMenuAt = useCallback((page: string) => plusMenuRef.current?.openAt([page]), [])
  // ── The skills the chat can use ──────────────────────────────────────────
  // The Skills pill at the row's far end and its card (agentChat/chatSkills.tsx),
  // which the "+" menu's "Skills, plugins & MCPs" row opens too. The skills
  // are the skill rows of the chat's `/` list, for a chat here and on a paired
  // machine alike, and the skills the app installed for it that the CLI has
  // not listed yet. Offered where this window may send into the chat.
  const skillsCardId = useId()
  const skillsPillRef = useRef<HTMLButtonElement | null>(null)
  const skillsOpenedFrom = useRef<'pill' | 'plus'>('pill')
  const skillsOffered = operate && (commandMenuAvailable || supportsSkills)
  const pairedSkillInventory = useRemoteExtensions(
    supportsSkills ? pairedSkills : null,
    null,
    skillsCardOpen && skillsOffered,
  )
  // The app's own inventory is read again each time the card opens, so a
  // skill added since (from Add skills, say) is there on the next open.
  const cardSkillInventory = useWorkspaceSkills(workspaceRoot, null, skillsCardOpen && supportsSkills && !pairedSkills)
  const ownSkills = pairedSkills
    ? pairedSkillInventory.skills
    : skillsCardOpen && !cardSkillInventory.loading
      ? cardSkillInventory.skills
      : skillInventory.skills
  // While the CLI's list is still on its way, the app's own skills wait too:
  // one the CLI is about to list would otherwise be attached rather than typed.
  const commandsPending = commandMenuAvailable && conversationCommands.loading
  const chatSkills = useMemo(
    () => chatSkillEntries(conversationCommands.commands, supportsSkills && !commandsPending ? ownSkills : []),
    [conversationCommands.commands, supportsSkills, commandsPending, ownSkills],
  )
  // Unknown until the CLI has answered for the chat's folder: a chat on a
  // paired machine asks only once the card opens, since asking may start the
  // CLI over there.
  const skillsCount = commandMenuAvailable && !commandCatalog?.fetchedAt ? null : chatSkills.length
  const skillUses = useSkillUses()
  const recentSkillNames = useMemo(
    () => recentChatSkills(chatSkills, skillUses, 3).map((skill) => skill.name),
    [chatSkills, skillUses],
  )
  const refreshCommandsIfStale = conversationCommands.refreshIfStale
  const openSkillsCard = useCallback(
    (from: 'pill' | 'plus') => {
      skillsOpenedFrom.current = from
      setActionsCardOpen(false)
      setMcpCardOpen(false)
      setSkillsCardOpen(true)
      refreshCommandsIfStale()
    },
    [refreshCommandsIfStale],
  )
  const closeSkillsCard = useCallback((focusBack: boolean) => {
    setSkillsCardOpen(false)
    if (!focusBack) return
    if (skillsOpenedFrom.current === 'plus') plusMenuRef.current?.focus()
    else skillsPillRef.current?.focus()
  }, [])
  const openSkillsCardFromPlus = useCallback(() => openSkillsCard('plus'), [openSkillsCard])
  // A pill's own card is opening: the Actions and Skills cards give way.
  const closeOtherCards = useCallback(
    (focusBack: boolean) => {
      setSkillsCardOpen(false)
      setMcpCardOpen(false)
      closeActionsCard(focusBack)
    },
    [closeActionsCard],
  )
  if (skillsCardOpen && !skillsOffered) setSkillsCardOpen(false)
  const pickChatSkill = (entry: ChatSkillEntry) => {
    setSkillsCardOpen(false)
    rememberSkillUse(entry.name)
    if (entry.attach) {
      setAttachedSkills([...attachedSkills, entry.attach])
      composerRef.current?.focus()
      return
    }
    const next = insertChatSkill(draft, composerCaretRef.current, entry)
    setDraft(next.draft)
    pendingCaretRef.current = next.caret
    setComposerCaret(next.caret)
    detachRecall()
  }
  const skillsPill = useMemo(
    () =>
      skillsOffered && (skillsCount === null || skillsCount > 0 || skillsCardOpen)
        ? {
            count: skillsCount,
            recent: recentSkillNames,
            open: skillsCardOpen,
            cardId: skillsCardId,
            pillRef: skillsPillRef,
            onToggle: () => (skillsCardOpen ? closeSkillsCard(false) : openSkillsCard('pill')),
          }
        : null,
    [skillsOffered, skillsCount, skillsCardOpen, recentSkillNames, skillsCardId, closeSkillsCard, openSkillsCard],
  )
  // ── The MCP servers the chat can use ─────────────────────────────────────
  // The MCP button beside the "+" and its card (agentChat/chatMcp.tsx): the
  // servers the chat's CLI has in its folder, how each connected, and each
  // one's tools. Read as the chat opens and again as a turn starts and ends,
  // since a turn is when the CLI reports its servers. The Skills card's "MCP
  // servers" link opens the same card.
  const mcpCardId = useId()
  const mcpPillRef = useRef<HTMLButtonElement | null>(null)
  const mcpOpenedFrom = useRef<'pill' | 'skills'>('pill')
  const chatMcp = useChatMcpServers(
    { cli: chatCli ?? null, folder: pairedSkills ? null : (workspaceRoot ?? null), paired: pairedSkills },
    projection.activeTurn,
  )
  const mcpOffered = !!chatCli
  const rereadMcp = chatMcp.reread
  const openMcpCard = useCallback(
    (from: 'pill' | 'skills') => {
      mcpOpenedFrom.current = from
      setActionsCardOpen(false)
      setSkillsCardOpen(false)
      setMcpCardOpen(true)
      rereadMcp()
      // The skills a server's plugin brings are the chat's own list.
      refreshCommandsIfStale()
    },
    [rereadMcp, refreshCommandsIfStale],
  )
  const closeMcpCard = useCallback((focusBack: boolean) => {
    setMcpCardOpen(false)
    if (!focusBack) return
    if (mcpOpenedFrom.current === 'skills') plusMenuRef.current?.focus()
    else mcpPillRef.current?.focus()
  }, [])
  if (mcpCardOpen && !mcpOffered) setMcpCardOpen(false)
  const mcpPillServers = chatMcp.servers
  const mcpPill = useMemo(
    () =>
      mcpOffered && mcpPillServers && mcpPillServers.length > 0
        ? {
            servers: mcpPillServers,
            reported: mcpServersReportedBy(chatCli),
            open: mcpCardOpen,
            cardId: mcpCardId,
            pillRef: mcpPillRef,
            onToggle: () => (mcpCardOpen ? closeMcpCard(false) : openMcpCard('pill')),
          }
        : null,
    [mcpOffered, mcpPillServers, chatCli, mcpCardOpen, mcpCardId, closeMcpCard, openMcpCard],
  )
  const mcpCardActions = operate ? liveMcpActions : undefined
  const openExtensionsSurface = useWorkspaceStore((state) => state.openExtensionsSurface)
  // Every "Add a server" (the MCP card's, and the knowledge base's MCP page in
  // the "+") goes to one place: the Extensions page on its MCP servers filter,
  // which lists the servers and leads to the form for one of your own.
  const openExtensionsPage = useWorkspaceStore((state) => state.openExtensionsPage)
  const addMcpServer = useCallback(() => openExtensionsPage({ filter: 'mcp' }), [openExtensionsPage])
  const trayMinimised = useWorkspaceStore((state) => state.appSettings.appearance.composerTrayMinimised)
  const setTrayMinimised = useWorkspaceStore((state) => state.setAppearanceComposerTrayMinimised)
  const trayMinimise = useMemo(
    () => ({ minimised: trayMinimised, onChange: setTrayMinimised }),
    [trayMinimised, setTrayMinimised],
  )
  // ── What the Work tab says about this chat ──────────────────────────────
  // Published rather than drawn here: the tab stands beside the chat. Each
  // field holds still from render to render unless it changed, so a streamed
  // token wakes nothing over there.
  usePublishChatPanelFacts(workspaceId, agentId, {
    name: label,
    cli: chatCli,
    harnessLabel: chatCli ? labelForCliRuntime(chatCli) : assistantName,
    modelLabel: currentModelLabel,
    machine: stripFacts.machine,
    project: chatProject,
    branch: stripFacts.branch,
    changes: stripFacts.changes,
    pullRequests: conversationPullRequests,
    ...(unwatch ? { onStopWatchingPullRequest: stopWatchingPullRequest } : {}),
    createPullRequest,
    localServers: stripLocalServers,
  })
  // What this chat's agent made is read, and commented on, through its view.
  const artifactFolder = workspaceRoot ?? ''
  const artifactCwd = workspaceRoot ?? chatFolder ?? ''
  useEffect(
    () =>
      lendToArtifacts({
        transport,
        key: { workspaceId, agentId, workspaceRoot: artifactFolder },
        name: label,
        cwd: artifactCwd,
        comments: visualComments,
      }),
    [transport, workspaceId, agentId, artifactFolder, artifactCwd, label, visualComments],
  )
  const view = (
    // Everything in the view reads the chat through the transport it holds:
    // read only while a last-known conversation is drawn.
    <SameMachineTransportProvider value={transport}>
      <ConversationLinkProvider
        workspaceId={workspaceId}
        agentId={agentId}
        viewKey={conversationKey}
        // Where the chat works on its own machine: what a relative path in it is read from.
        cwd={workspaceRoot ?? chatFolder ?? ''}
        workspaceRoot={workspaceRoot ?? ''}
        providerId={agent.conversation.providerId}
      >
        <SubagentTypesProvider value={projection.agentTypes}>
          <ChatShell shellRef={shellRef} dropHandlers={fileDropHandlers} keyHandlers={redirectHandlers}>
            {/* A sub-agent whose CLI never started has no failed turn to carry its sign-in. */}
            {signedOutSubagent && !latestTurnFailed && (hydrated || sessionId === null) ? (
              <div className="mx-3 mt-2 shrink-0">
                <SignInOffer
                  {...subagentSignInOffer({ flow: signInFlow, open: openSignIn, name: signInName }, signedOutSubagent)}
                  cli={chatCli}
                  name={assistantName}
                />
              </div>
            ) : null}
            {workAbove ? <SubagentWork workspaceId={workspaceId} agentId={agentId} tasks={pillFacts.tasks} /> : null}
            {/* No title row above the transcript: the tab names the agent, as it
            does a terminal agent, and a thread title here repeated the first
            message over its own bubble. */}

            {/* Over the transcript's top-right, outside its log: the bar is
            chrome, and a change to its count is not a message. Not under a
            replay, which draws over the live chat it would be searching. */}
            {chatFind.open && replay === null ? (
              <FindBar
                label={appCopy.panels.agentChatView.findInChat}
                query={chatFind.query}
                onQueryChange={chatFind.setQuery}
                status={chatFind.status}
                hasMatches={chatFind.hasMatches}
                underBand
                onNext={chatFind.findNext}
                onPrevious={chatFind.findPrevious}
                onClose={chatFind.close}
                inputRef={chatFind.inputRef}
              />
            ) : null}
            {/* A side question the chat kept opens here from its marker even
              where the chat cannot be asked one now. */}
            {sideQuestionApi || sideQuestionDrawerShown ? (
              <SideQuestionDrawer
                state={sideQuestion}
                chatName={agent?.name || appCopy.panels.agentChatView.thisChat}
                canAsk={sideQuestionApi !== null}
                kept={transport.capabilities.keepsSideQuestions}
                continueInChat={sideQuestionApi ? continueSideQuestion : undefined}
              />
            ) : null}
            <div
              ref={transcriptRef}
              onLoadCapture={lookDrawn}
              // Under a replay the live chat keeps running, out of reach.
              inert={replay !== null}
              role="log"
              // Focusable, out of the tab order: a click in the transcript puts
              // focus here rather than on the page, so what is typed next reaches
              // the chat (and the composer, typeToComposer) and the arrow keys
              // scroll it.
              tabIndex={-1}
              aria-label={appCopy.panels.agentChatView.conversation(label)}
              aria-live="off"
              aria-busy={!hydrated || loadingEarlier}
              onClickCapture={preserveDisclosurePosition}
              // A selection of the conversation copies as the markdown it was
              // rendered from; anything else is the browser's to copy.
              onCopy={(event) => copySelectionAsMarkdown(event.nativeEvent, event.currentTarget)}
              className="transcript-under-band relative min-h-0 flex-1"
            >
              {/* A long-lived agent's thread can leave no rows from a page of turns in which it only
                  worked. The list stays then, so that its Load earlier stays. */}
              {rowsWithStatus.length === 0 && !(residentThread && hasMore) && !questionAsked && !subagentAsked ? (
                startupHolding ? (
                  <PendingFirstMessage
                    text={startupPrompt ?? ''}
                    files={[...(startupImages ?? []), ...(startupFiles ?? [])]}
                    since={startupSince}
                    workspaceId={workspaceId}
                    preparingWorktree={readiness.kind === 'preparing-worktree'}
                    agentName={assistantName}
                    {...(dogShown ? { dog: chatDog } : {})}
                  />
                ) : !ready ? (
                  <ReadinessState
                    readiness={readiness}
                    canSwitchModel={!modelLocked}
                    onSwitchModel={() => setModelMenuOpen(true)}
                    {...(binding.worktreeActions ? { worktreeActions: binding.worktreeActions } : {})}
                  />
                ) : (
                  // A new chat starts from the New chat panel, which sends its
                  // first message; a chat with none yet only says so.
                  <div
                    data-chat-empty=""
                    className={`flex h-full items-center justify-center ${FLOAT_CLEAR_BOTTOM_CLASS}`}
                  >
                    <p className="max-w-[280px] text-center text-meta leading-5 text-[color:var(--text-muted)]">
                      {/* Opened while its machine is away: nothing of it was ever read, which is not an empty chat. */}
                      {environmentAwayNow && !hydrated
                        ? appCopy.panels.agentChatView.messagesOutOfReach(
                            environmentName || appCopy.panels.agentChatView.theMachine,
                          )
                        : // Nor is a chat that is still being read. That it is read says `aria-busy`.
                          !hydrated && sessionRoot && !historyError
                          ? null
                          : appCopy.panels.agentChatView.noMessagesYet}
                    </p>
                  </div>
                )
              ) : (
                <LegendList
                  ref={listRef}
                  data={timelineRows}
                  dataKey={conversationKey}
                  // A row on screen renders again only when its item or this
                  // changes, so everything a row reads besides its item rides
                  // here rather than only in the closure below.
                  extraData={rowContext}
                  renderItem={({ item }) => (
                    <>
                      {item.id === unreadRowId ? <UnreadDivider /> : null}
                      <ConversationRowFrame
                        key={item.id}
                        id={item.id}
                        live={
                          hydrated &&
                          (item.kind === 'user'
                            ? item.entry.seq === undefined || item.entry.seq > replayThroughSeq
                            : item.kind === 'assistant' && (item.entry.checkpointTurnSeq ?? 0) > replayThroughSeq)
                        }
                        seen={animatedRowIds.current}
                        flash={flashRowId === item.id}
                        onFlashEnd={clearFlash}
                      >
                        <SubagentStopProvider value={stopSubagent}>
                          <PluginOfferChatProvider value={pluginOfferChat}>
                            <ChatQuoteActionsProvider value={quoteActions}>
                              <VisualCommentsProvider value={visualComments}>
                                {residentThread ? (
                                  <ResidentThreadRow key={item.id} row={item} chrome={chrome} />
                                ) : (
                                  <TimelineRow key={item.id} row={item} chrome={chrome} />
                                )}
                              </VisualCommentsProvider>
                            </ChatQuoteActionsProvider>
                          </PluginOfferChatProvider>
                        </SubagentStopProvider>
                      </ConversationRowFrame>
                    </>
                  )}
                  keyExtractor={(row) => row.id}
                  getItemType={transcriptRowSizeClass}
                  recycleItems
                  estimatedItemSize={120}
                  // A tab stop so the transcript scrolls from the keyboard, ringed
                  // the way every focusable scroll container in the kit is: inset
                  // (an outward ring is clipped at the pane's edge) and on keyboard
                  // focus only — a click into the transcript to select text is not
                  // a focus change worth drawing, and the UA outline it used to get
                  // was neither the kit's colour nor its shape.
                  // The gutter, not a narrower list, draws the chat width setting's
                  // column: the scroller stays pane-wide so its scrollbar does too.
                  // No padding or margin of its own above or below the rows: the
                  // list cannot see one, and its end would stop short of it. The
                  // gap at either end is the list's header and footer
                  // (transcriptEnds.tsx). Positioned so the quote badges drawn
                  // inside it scroll with the words they number
                  // (quoteHighlights.tsx).
                  className={`chat-column-gutter relative h-full overflow-y-auto ${TRANSCRIPT_SCROLL_PADDING_CLASS} focus:outline-none ${FOCUS_RING_INSET_CLASS}`}
                  tabIndex={0}
                  ListHeaderComponent={
                    <TranscriptHead>
                      {hasMore ? (
                        <div className="flex justify-center pb-3">
                          <OutlineButton
                            size="xs"
                            busy={loadingEarlier}
                            onClick={() => {
                              void loadEarlier().catch(() => undefined)
                            }}
                          >
                            {loadingEarlier
                              ? appCopy.panels.agentChatView.loadingEarlier
                              : appCopy.panels.agentChatView.loadEarlier}
                          </OutlineButton>
                        </div>
                      ) : null}
                    </TranscriptHead>
                  }
                  ListFooterComponent={transcriptFoot}
                  aria-live="off"
                  onScroll={handleLogScroll}
                  onFirstVisibleItemChanged={({ key }) => {
                    firstVisibleRowRef.current = key
                  }}
                  initialScrollAtEnd={landsAtDivider ? false : (scrollMemoryRef.current?.atEnd ?? true)}
                  initialScrollIndex={
                    landsAtDivider
                      ? unreadRowIndex
                      : rememberedRowIndex >= 0
                        ? {
                            index: rememberedRowIndex,
                            viewOffset: (scrollMemoryRef.current?.head ?? 0) - (scrollMemoryRef.current?.offset ?? 0),
                          }
                        : undefined
                  }
                  maintainVisibleContentPosition={{ data: true, size: true }}
                  maintainScrollAtEnd={
                    atBottom && !followPaused && !landsAtDivider
                      ? {
                          animated: !projection.activeTurn && !settling && !prefersReducedMotion(),
                          on: END_FOLLOW_TRIGGERS,
                        }
                      : false
                  }
                  anchoredEndSpace={
                    anchorUserIndex >= 0 ? { anchorIndex: anchorUserIndex, anchorOffset: anchorUserOffset } : undefined
                  }
                />
              )}
              {minimap}
              <QuoteSelectionBox
                rootRef={transcriptRef}
                boxRef={quoteBoxRef}
                // A chat nobody can see has no selection to offer a quote for.
                enabled={!composerInputDisabled && viewActive}
                onQuote={quoteWords}
              />
              {chatQuotes.highlights}
              {chatQuotes.editor}
            </div>

            <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
              {announcement}
            </div>
            <div inert={replay !== null} className="chat-column-gutter relative pb-4 pt-1">
              {/* Over the transcript's foot, not in this area's flow: the
              transcript scrolls on beneath the pills and shows between them,
              down to the composer (transcriptEnds.tsx). */}
              <div ref={floatOverFootRef} data-float-over-foot="" className={FLOAT_OVER_FOOT_CLASS}>
                {!atBottom && (rowsWithStatus.length > 0 || questionAsked || subagentAsked) ? (
                  <TranscriptJumpToLatest
                    transcriptRef={transcriptRef}
                    dogShown={dogShown}
                    questionWaiting={questionAsked || subagentAsked}
                    newReplies={newReplies}
                    onSeen={markLatestSeen}
                    onJump={jumpToLatest}
                  />
                ) : null}
                {/* What the chat has going on, one pill each, above the tray and
                the box: hidden by the round button at the row's end, shown
                again from the small pill beside the "+". */}
                {actionsCardOpen && chatActionsModel ? (
                  <ChatActionsCard model={chatActionsModel} onClose={closeActionsCard} onOpenMenuAt={openPlusMenuAt} />
                ) : null}
                {skillsCardOpen && skillsOffered ? (
                  <ChatSkillsCard
                    id={skillsCardId}
                    skills={chatSkills}
                    loading={conversationCommands.loading || pairedSkillInventory.loading}
                    error={chatSkills.length === 0 ? (commandCatalog?.error ?? null) : null}
                    onRetry={conversationCommands.refresh}
                    onPick={pickChatSkill}
                    onClose={closeSkillsCard}
                    // Adding installs on this machine, so a chat listed by
                    // another one is not offered it, as the picker's Browse.
                    {...(pairedSkills
                      ? {}
                      : {
                          onAddSkills: () => {
                            setSkillsCardOpen(false)
                            openExtensionsSurface({ view: CATALOGUE_VIEWS.skills })
                          },
                        })}
                    {...(mcpOffered ? { onMcpServers: () => openMcpCard('skills') } : {})}
                    className="absolute inset-x-0 bottom-full z-[var(--z-float)] mb-2"
                  />
                ) : null}
                {mcpCardOpen && mcpOffered ? (
                  <ChatMcpCard
                    id={mcpCardId}
                    servers={chatMcp.servers ?? []}
                    reported={mcpServersReportedBy(chatCli)}
                    loading={chatMcp.loading}
                    error={chatMcp.error}
                    skills={chatSkills}
                    {...(skillsOffered
                      ? {
                          onPickSkill: (entry: ChatSkillEntry) => {
                            setMcpCardOpen(false)
                            pickChatSkill(entry)
                          },
                        }
                      : {})}
                    {...(mcpCardActions ? { actions: mcpCardActions } : {})}
                    onChanged={rereadMcp}
                    // Servers arrive inside plugins, which install on this
                    // machine, so a chat listed by another one is not offered it.
                    {...(pairedSkills
                      ? {}
                      : {
                          onAddServer: () => {
                            setMcpCardOpen(false)
                            addMcpServer()
                          },
                        })}
                    onClose={closeMcpCard}
                    className="absolute inset-x-0 bottom-full z-[var(--z-float)] mb-2"
                  />
                ) : null}
                {pillsShown ? (
                  <ChatPillsRow
                    facts={pillFacts}
                    onHide={hidePills}
                    knowledge={knowledgeLocation}
                    otherCardOpen={(actionsCardOpen && chatActionsModel !== null) || skillsCardOpen || mcpCardOpen}
                    onCardOpen={closeOtherCards}
                    lead={
                      projectCounts.length > 0 ? (
                        <ProjectCounts workspaceId={workspaceId} counts={projectCounts} />
                      ) : null
                    }
                  />
                ) : null}
              </div>
              {/*
               * The composer tray: everything the chat has to say about the next
               * message, one row each, most urgent against the composer — the
               * state of the session, then the agent's checklist, the cache and
               * the context window, what is queued, what the agent is waiting on,
               * and last what failed. While the agent is blocked on a request, the
               * checklist, the cache and the context window step aside for it;
               * what the session can and cannot do, and what the person just
               * changed, stay beside it.
               */}
              <ComposerTray
                minimise={trayMinimise}
                // In full even while the tray is minimised: a request the agent
                // waits on, and the stash ⌘S opened against the box it
                // restores into.
                pinned={
                  <>
                    <ConversationPendingDock
                      placement="tray"
                      pendingApprovals={pendingApprovalEntries}
                      selectedId={selectedRequestId}
                      onSelect={setSelectedRequestId}
                      workspaceRoot={workspaceRoot ?? undefined}
                      onApprove={resolveApproval}
                      modeSwitches={approvalModeSwitches}
                      onApproveAndSwitch={approveAndSwitch}
                      // Read-only: the pending requests are shown, not answerable.
                      busy={respondingRequestId !== null || !operate}
                    />
                    {stashPicker.picker}
                  </>
                }
              >
                {/* A chat whose Studio is out of reach (the window's own, or
                the machine the chat runs on) says so, in words, while the
                transcript stays as it was. */}
                {lastKnown ? (
                  // Said once: the connection notice and the readiness line say
                  // a message would wait or go, which a read-only copy does not.
                  <LastKnownBanner environment={environment} savedAt={lastKnown.savedAt} />
                ) : (
                  <StudioConnectionNotice environment={environment} />
                )}
                {/* The chat's worktree still installing its dependencies: the
                first message a chat started from outside a window waits for it. */}
                <WorktreeInstallTrayRow folder={workspaceRoot} />
                {/* Loading is not a warning — it is the state the screen is in,
                so it reads as the quiet line it is; anything else here is a
                degraded session. */}
                {/* A machine that is not answering is told of by the
                connection notice above, which says that a message waits. */}
                {!ready && !lastKnown && !waitsForMachine && rowsWithStatus.length > 0 ? (
                  readiness.kind === 'loading' || readiness.kind === 'installing-agent' ? (
                    <ComposerTrayRow glyph={<Spinner />}>{readinessLabel(readiness)}</ComposerTrayRow>
                  ) : (
                    <ComposerTrayRow tone="warn">{readinessLabel(readiness)}</ComposerTrayRow>
                  )
                ) : null}
                {/* Warn only about the CURRENT session: after a restart the
                replayed transcript may carry a previous session's source, but
                no session is live until the next send (which resets the source
                via session_started). Only a source that bills API usage warns:
                a subscription login reports `none`. */}
                {sessionId !== null && billingNotice !== null && !dismissedNotices.has(billingNotice) ? (
                  <ApiBillingTrayRow source={projection.apiKeySource} onDismiss={() => dismissNotice(billingNotice)} />
                ) : null}
                {sessionId !== null &&
                projection.sessionNotice !== null &&
                !dismissedNotices.has(projection.sessionNotice) ? (
                  <ComposerTrayRow tone="warn" onDismiss={() => dismissNotice(projection.sessionNotice!)}>
                    {projection.sessionNotice}
                  </ComposerTrayRow>
                ) : null}
                {/*
                 * A permission change the provider recorded but cannot apply to
                 * the turn already streaming (1808). Information, not a failure:
                 * the pill already shows the new preset, and this says when it
                 * starts applying.
                 */}
                {permissionNotice ? (
                  <ComposerTrayRow tone="neutral" onDismiss={() => setPermissionNotice(null)}>
                    <span className="text-[color:var(--text-muted)]">{permissionNotice}</span>
                  </ComposerTrayRow>
                ) : null}
                {/* A long-lived agent's chat is the simple one, and it compacts by itself
                (studio-auto-compact.ts), so it shows no cache or context notice. */}
                {requestPending || residentThread ? null : (
                  <>
                    {/* The prompt cache about to go cold, or gone: what the next
                    message puts at stake, and `/compact` — which Claude Code runs
                    as its own command — to shrink it. Only a Claude chat reports
                    a cache, and only a view that can send may offer to compact
                    it. */}
                    {operate && chatCli === 'claude-code' ? (
                      <PromptCacheComposerNotice
                        reading={projection.promptCache}
                        busy={composerBusy}
                        autoCompact={compactsByItself}
                        onCompact={() => void sendTurn('/compact')}
                        onHandoff={handoffEnabled ? () => void handoff() : undefined}
                      />
                    ) : null}
                    {contextReading ? (
                      <ContextWindowNotice
                        used={contextReading.used}
                        total={contextReading.total}
                        onCompact={operate && chatCompacts(chatCli) ? () => void sendTurn('/compact') : undefined}
                        compactDisabled={composerDisabled}
                      />
                    ) : null}
                  </>
                )}

                {/*
                 * The messages that wait, in the order they go: what the chat's
                 * server holds, what is on its way there, then what waits in
                 * this view. Each goes as a turn of its own; Send now hands one
                 * to the running turn (or stops the turn, where the provider
                 * cannot take it), and a click takes it back into the composer.
                 */}
                {hostQueue?.messages.length ? (
                  <QueuedMessageRows
                    shortcutLabel={sendNowShortcutLabel}
                    {...(operate && transport.moveQueued ? { onMove: moveHostQueued } : {})}
                    rows={hostQueue.messages.map((message) => {
                      const failed = message.failure !== undefined
                      const sendNow = failed || !transport.sendQueuedNow ? null : hostSendNow(message)
                      return {
                        id: message.id,
                        text: message.text,
                        attachments: [],
                        carries: heldMessageCarries(message),
                        sendNow: sendNow && !operate ? { ...sendNow, disabled: true } : sendNow,
                        onSendNow: () => sendHostQueuedNow(message),
                        ...(message.images?.length || message.files?.length
                          ? { editHint: appCopy.panels.agentChatView.takeItBackIntoThe }
                          : {}),
                        ...(operate && transport.cancelQueued
                          ? {
                              onEdit: () => void takeBackHostQueued(message),
                              onRemove: () => void removeHostQueued(message),
                            }
                          : {}),
                        ...(message.failure !== undefined
                          ? {
                              failed,
                              status: appCopy.panels.agentChatView.couldntSend(message.failure),
                              statusHint: appCopy.panels.agentChatView.couldnTSendIt(hostQueue.machineName),
                            }
                          : {}),
                      }
                    })}
                  />
                ) : null}
                {handingOff.length > 0 ? (
                  <QueuedMessageRows
                    shortcutLabel={sendNowShortcutLabel}
                    rows={handingOff.map((turn) => ({
                      id: turn.id,
                      text: turn.text,
                      attachments: turn.attachments,
                      carries: heldMessageCarries({
                        files: turn.metadata.files,
                        skills: turn.metadata.skillIds,
                        mentions: turn.metadata.mentions,
                      }),
                      sendNow: null,
                      status: appCopy.panels.agentChatView.queuing,
                      ...(hostQueue
                        ? { statusHint: appCopy.panels.agentChatView.onItsWayToSends(hostQueue.machineName) }
                        : {}),
                    }))}
                  />
                ) : null}
                {queuedTurns.length > 0 ? (
                  <QueuedMessageRows
                    shortcutLabel={sendNowShortcutLabel}
                    onMove={(id, beforeId) => setQueuedTurns((current) => moveQueuedTurn(current, id, beforeId))}
                    rows={queuedTurns.map((turn) => ({
                      id: turn.id,
                      // The files it carries are named after the words, as the line
                      // has no room for their cards.
                      text: [turn.text, ...turn.metadata.files.map(attachedFileName)].filter(Boolean).join(' '),
                      attachments: turn.attachments,
                      sendNow: operate ? heldSendNow(turn) : { ...heldSendNow(turn), disabled: true },
                      onSendNow: () => sendQueuedNow(turn),
                      onEdit: () => editQueuedTurn(turn),
                      onRemove: () => removeQueuedTurn(turn),
                    }))}
                  />
                ) : null}

                {/* A turn a usage limit stopped: when the limit resets, and
                the resume the chat's server can send it then. */}
                {hostUsageLimits ? (
                  <HostUsageLimitNoticeRow
                    notice={hostUsageLimits.notice}
                    autoResume={hostUsageLimits.autoResume}
                    {...(operate && transport.usageLimitResume ? { onAct: actOnHostUsageLimit } : {})}
                  />
                ) : null}

                {/*
                 * A turn failure renders as a structured error block in the
                 * transcript (with its own Retry), so here we only restate text for
                 * action errors that never reach the transcript (start/send/IPC) —
                 * plus the orphan case: a turn_failed that attached to no turn (no
                 * turnId while nothing was streaming) sets lastError without a
                 * failed transcript entry, and must still surface somewhere in the
                 * chat.
                 */}
                {/* Read whole from the machine: not while its last-known copy is drawn. */}
                {clippedCount > 0 && !lastKnown ? (
                  <ComposerTrayRow
                    tone="neutral"
                    actions={
                      <OutlineButton size="xs" busy={restoringClipped} onClick={showClippedWhole}>
                        {restoringClipped
                          ? appCopy.panels.agentChatView.reading
                          : appCopy.panels.agentChatView.showInFull}
                      </OutlineButton>
                    }
                  >
                    {appCopy.panels.agentChatView.partOfThisChatWas}
                  </ComposerTrayRow>
                ) : null}
                {composerError && composerError !== dismissedError && startSignIn ? (
                  <ComposerTrayRow
                    tone="warn"
                    summary={appCopy.panels.agentChat.timelineRows.signInTo(startSignIn.name)}
                    onDismiss={dismissComposerError}
                  >
                    <ChatSignIn flow={startSignIn} onSignedIn={() => retryFailedSendRef.current()} />
                  </ComposerTrayRow>
                ) : composerError && composerError !== dismissedError ? (
                  <ComposerTrayRow
                    tone="error"
                    onDismiss={dismissComposerError}
                    actions={
                      composerRetry ? (
                        <OutlineButton size="xs" onClick={composerRetry} disabled={composerDisabled}>
                          {appCopy.panels.agentChatView.retry}
                        </OutlineButton>
                      ) : null
                    }
                  >
                    {composerError}
                  </ComposerTrayRow>
                ) : null}
              </ComposerTray>

              {/*
               * Composer: the New chat composer's box (owner ruling 2026-10-04) —
               * the field, then one row under it: the "+" (attach, skills), a tag
               * for each skill attached, the engine chip (model, effort and
               * permissions) and send. The model is picked before the first
               * message, then locked. While an approval card is pending the
               * disabled placeholder says why the composer is waiting. Under the
               * box, the strip says where the agent works and how full its
               * context is.
               *
               * A question from the agent is answered in the box's place: the
               * card wears the composer's surface, and the composer is hidden
               * rather than unmounted, so its draft is still there when the
               * answer is in.
               */}
              {binding.subagent ? null : (
                <SubagentRequests placement="tray" workspaceId={workspaceId} agentId={agentId} />
              )}
              {binding.subagent?.blocked ? (
                <SubagentBlockedBar
                  why={binding.subagent.blocked}
                  readOnly
                  parentName={binding.subagent.parentName}
                  onGoToParent={binding.subagent.onGoToParent}
                />
              ) : null}
              {transferring ? <ChatTransferBar chat={transferChat} title={label} transfer={transfer} /> : null}
              <div
                data-chat-composer=""
                className={`relative transition-colors ${COMPOSER_SURFACE_CLASS} ${FOCUS_RING_WITHIN_EDITOR_CLASS} ${
                  dropActive ? 'border-[color:var(--accent-primary)]' : 'border-[color:var(--border-default)]'
                } ${binding.subagent?.blocked || transferring ? 'hidden' : ''}`}
              >
                {dropActive ? <ComposerDropOverlay ground="surface" /> : null}
                {contextPicker.picker}
                <VisualCommentsProvider value={visualComments}>
                  <ComposerAttachmentStrip
                    attachments={attachments}
                    reading={attachingCount}
                    adding={addingFiles}
                    onRemove={removeAttachment}
                    files={draftMetadata.files}
                    onRemoveFile={removeDraftFile}
                    className="px-5 pt-4"
                  />
                </VisualCommentsProvider>
                {/* The files and folders @-mentioned into the draft. The skills
                  attached sit on the row under the field, as tags beside the
                  "+" that attached them. */}
                <ComposerContextChips
                  mentions={draftMetadata.mentions}
                  onRemoveMention={(mention) =>
                    setDraftMetadata((current) => ({
                      ...current,
                      mentions: current.mentions.filter((entry) => entry !== mention),
                    }))
                  }
                />
                <div className="px-5 pb-1 pt-4">
                  <ComposerField
                    ref={composerRef}
                    contentAttributes={{
                      'aria-label': appCopy.panels.agentChatView.message(label),
                      ...contextPicker.comboboxProps,
                      ...stashPicker.comboboxProps,
                    }}
                    value={draft}
                    renderQuoteChip={chatQuotes.renderQuoteChip}
                    historyScope={`${workspaceId}\0${agentId}`}
                    onBlur={flushDraft}
                    leavesDrop={dataTransferHasDroppableFiles}
                    onPaste={(event, field) => {
                      // A pasted screenshot only exists as a clipboard item, and a
                      // file copied in Finder or Explorer pastes as the file: both
                      // attach as a drop of them would, where files attach by path.
                      // A text paste reports no file and falls through to the
                      // default — unless the text is only paths to images outside
                      // the workspace, which attach instead. A paste of nothing
                      // this chat attaches is left to the default too, as it
                      // always was; once one is taken, everything that came with
                      // it is taken as a drop of it would be — a path typed, a
                      // file with no path uploaded or said — and none dropped.
                      const pasted = attachEnabled ? sortPaste(event.clipboardData, fileSorting) : null
                      // A screenshot, where the agent reads no images: a browser
                      // sends it up, and the app says why it can't be added,
                      // where the paste used to do nothing.
                      const alone = Boolean(
                        pasted?.pathless.length && !event.clipboardData?.getData('text/plain').trim(),
                      )
                      if (pasted && (pasted.images.length > 0 || pasted.files.length > 0 || alone)) {
                        // A message copied from a chat brings its words with
                        // its picture: the field's own paste types them.
                        if (!pasted.words) event.preventDefault()
                        takeFiles(pasted)
                        return
                      }
                      const text = event.clipboardData?.getData('text/plain') ?? ''
                      if (attachLongPaste(text, selectionOf(field))) {
                        event.preventDefault()
                        return
                      }
                      if (!imagesEnabled) return
                      const paths = pastedImagePaths(
                        text,
                        shellReach.openDocument && workspaceRoot ? [workspaceRoot] : [],
                      )
                      if (!paths) return
                      event.preventDefault()
                      void trackAttaching(attachPastedPaths(paths, text, field.selectionStart, field.selectionEnd))
                    }}
                    onChange={(value, caret) => {
                      detachRecall()
                      setDraft(value)
                      setComposerCaret(caret)
                    }}
                    onSelectionChange={moveComposerCaret}
                    onContextMenu={(event, field) => void openComposerMenu(event, field)}
                    onKeyDown={(event) => {
                      if (isImeKey(event)) return
                      if (contextPicker.handleKeyDown(event)) return
                      // Paste with Shift keeps a long paste as words. Read here,
                      // since a Mac hands the page no paste for this chord.
                      if (
                        event.code === 'KeyV' &&
                        event.shiftKey &&
                        !event.altKey &&
                        (event.metaKey || event.ctrlKey)
                      ) {
                        const field = selectionOf(event.currentTarget)
                        event.preventDefault()
                        void readClipboardText().then((text) => {
                          if (text) replaceComposerSelection(field, text)
                        })
                        return
                      }
                      if (stashPicker.handleKeyDown(event)) return
                      if (
                        event.key === 'Backspace' &&
                        event.currentTarget.selectionStart === 0 &&
                        event.currentTarget.selectionEnd === 0
                      ) {
                        if (draftMetadata.mentions.length) {
                          event.preventDefault()
                          setDraftMetadata((current) => ({ ...current, mentions: current.mentions.slice(0, -1) }))
                          return
                        }
                        if (draftMetadata.files.length) {
                          event.preventDefault()
                          setDraftMetadata((current) => ({ ...current, files: current.files.slice(0, -1) }))
                          return
                        }
                        if (supportsSkills && attachedSkills.length) {
                          event.preventDefault()
                          setAttachedSkills(attachedSkills.slice(0, -1))
                          return
                        }
                        if (attachments.length) {
                          event.preventDefault()
                          setAttachments((current) => current.slice(0, -1))
                          return
                        }
                      }
                      // ⌥↑ (`chat.queued.editLast`, rebindable): the last queued message
                      // back into the field. With nothing queued the key is the field's.
                      if (keydownMatchesKeybindings(event, editQueuedKeys, keyPlatform) && editLastQueued()) {
                        event.preventDefault()
                        return
                      }
                      if (handleRecallKeyDown(event)) return
                      // Esc lets a send that waits for a file go, before it stops a turn.
                      if (event.key === 'Escape' && !event.repeat && attachmentHold.cancel()) {
                        event.preventDefault()
                        return
                      }
                      // Esc throws a recording away before it stops a turn.
                      if (
                        event.key === 'Escape' &&
                        !event.repeat &&
                        !modelMenuOpen &&
                        !composerMenu &&
                        dictationRef.current?.discard()
                      ) {
                        event.preventDefault()
                        return
                      }
                      if (event.key === 'Escape' && stopsTurnOnEscape(event)) {
                        event.preventDefault()
                        stopResponding()
                        return
                      }
                      // ⌘⌥⏎ (`chat.sendAndNew`, rebindable): send, then New chat,
                      // only once the message has gone or been queued.
                      if (keydownMatchesKeybindings(event, sendAndNewKeys, keyPlatform)) {
                        event.preventDefault()
                        if (waitsToSend('sendAndNew')) return
                        if (submitComposer()) runAppCommand('chat.new')
                        return
                      }
                      if (
                        event.key === 'Enter' &&
                        (event.metaKey || event.ctrlKey) &&
                        !event.shiftKey &&
                        !event.altKey
                      ) {
                        event.preventDefault()
                        commitComposerNow()
                        return
                      }
                      if (event.key === 'Enter' && !event.shiftKey) {
                        event.preventDefault()
                        submitComposer()
                      }
                    }}
                    placeholder={composerPlaceholder}
                    disabled={composerInputDisabled}
                    className={COMPOSER_CLASS}
                  />
                </div>
                {/* What the picked command takes after it, until the person types
                past the pick. Under the field rather than as ghost text in it,
                where it would sit among the words being typed and read as part
                of the draft. */}
                {commandHint && commandHint.draft === draft ? (
                  <p className="truncate px-5 pb-1 font-mono text-meta text-[color:var(--text-subtle)]">
                    /{commandHint.command} {commandHint.hint}
                  </p>
                ) : null}
                {/* The controls, on the box's own ground with no rule above
                  them: the "+", a tag for each skill attached, the engine and
                  the send — the New chat composer's row, so the two boxes are
                  one object. When the box is narrow, MCP and Skills keep only
                  their glyphs (`COMPOSER_TOOL_SIZES`). A pane too narrow even
                  for that wraps the row rather than hiding a control. */}
                <div
                  ref={composerToolsRef}
                  className="group/tools flex flex-wrap items-center gap-1.5 px-2.5 pb-2.5 pt-1.5"
                >
                  {/* Outside the menu: the picker it serves opens from a row of
                    the "+" menu, and the file arrives after that menu has gone.
                    Any file where files attach by path, images alone where
                    only images do. */}
                  {attachEnabled ? (
                    <HiddenFileInput
                      ref={fileInputRef}
                      accept={filesEnabled || uploadsEnabled ? undefined : ATTACHABLE_IMAGE_TYPES.join(',')}
                      onFiles={onPickedFiles}
                    />
                  ) : null}
                  {attachEnabled ||
                  supportsSkills ||
                  scheduleOption ||
                  sideQuestionOffered ||
                  chatActionsSection ||
                  knowledge ? (
                    <ComposerPlusMenu
                      ref={plusMenuRef}
                      placement="top-start"
                      onAttach={attachEnabled ? openFilePicker : undefined}
                      schedule={scheduleOption}
                      skills={plusMenuSkills}
                      onOpenSkillsCard={skillsOffered ? openSkillsCardFromPlus : undefined}
                      sideQuestion={sideQuestionOffered ? sideQuestionMenuRow : undefined}
                      thisChat={chatActionsSection}
                      knowledge={knowledge}
                      {...(pairedSkills ? {} : { onAddServer: addMcpServer })}
                    />
                  ) : null}
                  {/* What the chat can use, in quiet grey beside the "+": its
                  MCP servers and its skills, each opening its card above the
                  pills (owner, 2026-12-05). A long-lived agent's box is a plain
                  message box, the "+" and the send alone (owner ruling
                  2026-12-12): its model is in Settings, and the "+" menu
                  still opens the skills and MCPs card. */}
                  {mcpPill && !residentThread ? <McpComposerButton pill={mcpPill} /> : null}
                  {skillsPill && !residentThread ? <SkillsComposerButton skills={skillsPill} /> : null}
                  {pillsShown ? null : <ChatPillsShowButton facts={pillFacts} onShow={showPills} />}
                  {/* The tags: when the message is to go, then each skill attached to the next turn. */}
                  {sendAt !== null ? (
                    <SendTimeTag
                      at={sendAt}
                      onChange={setSendAt}
                      onRemove={() => setSendAt(null)}
                      limitReset={sendAtLimitReset}
                    />
                  ) : null}
                  {supportsSkills
                    ? attachedSkills.map((skill) => (
                        <SkillContextChip
                          key={skill.id}
                          skill={skill}
                          onRemove={() => setAttachedSkills(attachedSkills.filter((entry) => entry.id !== skill.id))}
                          onOpen={() => skillReader.openSkill(skill)}
                        />
                      ))
                    : null}

                  <span className="flex-1" />

                  {/* What the next turn spends from, just before the model that
                    spends it: this chat's window, then the account's limit. */}
                  {contextReading && !residentThread ? (
                    <ContextComposerButton context={contextReading} source={contextBreakdownSource} />
                  ) : null}
                  {stripUsageLimits && hostUsageLimits && !residentThread ? (
                    // The popover lists what the chat's server says, as the
                    // ring does, wherever that server is. No machine is named:
                    // the limits are the account's.
                    <UsageLimitsComposerButton snapshot={stripUsageLimits} state={hostUsageLimits.state} />
                  ) : null}
                  {residentThread ? null : chatCli ? (
                    <EnginePickerChip
                      cli={chatCli}
                      options={chatPickerOptions}
                      model={chatModel}
                      reasoning={runsAtEffort}
                      open={modelMenuOpen}
                      onOpenChange={setModelMenuOpen}
                      placement="top-start"
                      shortcutLabel={modelPickerShortcutLabel}
                      warn={composerPermissionWarn}
                      onSelectCli={(cli) => pickModel(cli, CONVERSATION_DEFAULT_MODEL_ID)}
                      onSelectModel={(cli, next) => pickModel(cli, next ?? CONVERSATION_DEFAULT_MODEL_ID)}
                      onSelectReasoning={(_cli, next) => changeReasoningEffort(next ?? undefined)}
                      {...(pickedChatTraits.fastMode ? { fast: { on: fast, onChange: changeFast } } : {})}
                      groupNote={(cli) =>
                        cli === chatCli
                          ? modelLocked && modelSwitch
                            ? appCopy.panels.agentChatView.modelIsSetOnceThe
                            : null
                          : otherEngines.some((option) => option.value === cli)
                            ? appCopy.panels.agentChatView.getsTheConversation
                            : null
                      }
                      // Permissions on the picker's trailing row beside effort, as
                      // a launch picks them: one place for how the agent runs.
                      // Where this chat cannot change them, the row has none.
                      permissions={(cli) => (cli === chatCli ? (composerPermissions?.() ?? null) : null)}
                    />
                  ) : (
                    // A provider that is not a CLI (an API-key provider) has no
                    // picker of this kind; its model is shown, not chosen.
                    <TruncatedText
                      as="span"
                      text={currentModelLabel}
                      className="max-w-[180px] px-1.5 text-meta text-[color:var(--text-muted)]"
                    />
                  )}
                  {/* The microphone, where the chat's BuildDog or this window's
                    own turns speech into text (`dictationReach.ts`). */}
                  {dictationRef.current ? (
                    <DictationButton dictation={dictationRef.current} shortcut={dictationShortcutLabel} />
                  ) : null}
                  {/* With a time picked the send schedules, whatever the turn is
                    doing: Stop is not what a press means then. */}
                  {sendAt !== null && attachmentHold.waiting ? (
                    <WaitingSendButton />
                  ) : sendAt !== null ? (
                    <SendButton
                      size="sm"
                      onClick={submitComposer}
                      disabled={!draft.trim() || scheduling}
                      busy={scheduling}
                      // not-copy: aria-keyshortcuts takes a key name that assistive technology parses, not words.
                      aria-keyshortcuts="Enter"
                      data-composer-schedule-send="true"
                      className="shrink-0 gap-1.5 pl-3 pr-2.5"
                    >
                      {appCopy.panels.agentChatView.schedule}
                      <ScheduleGlyph className="icon-sm" />
                    </SendButton>
                  ) : projection.activeTurn && !operate ? null : (
                    <>
                      {projection.activeTurn ? (
                        <ComposerStopButton stopping={stopping} onStop={stopResponding} />
                      ) : null}
                      {/* While the agent works, the send says whether it queues
                        or steers. With nothing typed, Stop stands alone. */}
                      {attachmentHold.waiting ? (
                        <WaitingSendButton />
                      ) : composerBusy || startupHolding ? (
                        projection.activeTurn && sendAction.disabled ? null : declines !== null ? (
                          <SendButton
                            size="sm"
                            onClick={submitComposer}
                            disabled={sendAction.disabled}
                            // not-copy: aria-keyshortcuts takes a key name that assistive technology parses, not words.
                            aria-keyshortcuts="Enter"
                            className="shrink-0 px-3"
                          >
                            {requestShown?.requestKind === 'question'
                              ? appCopy.panels.agentChatView.skipAndSend
                              : appCopy.panels.agentChatView.declineAndSend}
                          </SendButton>
                        ) : (
                          <FollowUpSendButton
                            presentation={followUpPresentation}
                            platform={window.api?.platform}
                            disabled={sendAction.disabled}
                            onSend={(alternate) => (alternate ? commitComposerNow() : void submitComposer())}
                          />
                        )
                      ) : sendAction.disabled && ready && operate && (hostOnHold || queueHeld) ? (
                        <SendButton
                          size="sm"
                          onClick={(event) => {
                            if (!isSecondStopClick(event)) resumeQueue()
                          }}
                          className="shrink-0 px-3"
                        >
                          {appCopy.panels.agentChatView.resume}
                        </SendButton>
                      ) : (
                        <ComposerSendButton
                          ariaLabel={sendAction.label}
                          onClick={(event) => {
                            if (!isSecondStopClick(event)) void submitComposer()
                          }}
                          disabled={sendAction.disabled}
                        >
                          <SendGlyph className="icon-sm shrink-0" />
                        </ComposerSendButton>
                      )}
                    </>
                  )}
                </div>
                {/*
                 * Right-click menu (1793): Send plus the standard editing actions, so
                 * committing a turn is not limited to Enter and the button. Rendered
                 * only while open — it positions itself at the click point.
                 */}
                {composerMenu ? (
                  <ComposerContextMenu
                    menu={composerMenu}
                    send={sendAction}
                    editable={!composerInputDisabled}
                    onSend={submitComposer}
                    onCut={() => {
                      const selected = draft.slice(composerMenu.selectionStart, composerMenu.selectionEnd)
                      void writeClipboardText(selected).then((written) => {
                        if (written) replaceComposerSelection(composerMenu, '')
                        else setActionError(appCopy.panels.agentChatView.couldNotCutToThe)
                      })
                    }}
                    onCopy={() => {
                      const selected = draft.slice(composerMenu.selectionStart, composerMenu.selectionEnd)
                      void writeClipboardText(selected).then((written) => {
                        if (!written) setActionError(appCopy.panels.agentChatView.couldNotCopyToThe)
                      })
                    }}
                    onPaste={() => {
                      if (!attachLongPaste(composerMenu.clipboardText, composerMenu))
                        replaceComposerSelection(
                          composerMenu,
                          pastedChatReference(
                            composerMenu.clipboardText,
                            draft.slice(0, composerMenu.selectionStart),
                          ) ?? composerMenu.clipboardText,
                        )
                    }}
                    onSelectAll={() => {
                      const field = composerRef.current
                      if (!field) return
                      field.focus()
                      field.setSelectionRange(0, field.value.length)
                    }}
                    onClose={() => setComposerMenu(null)}
                  />
                ) : null}
              </div>
            </div>
            <CreatePullRequestDialogHost flow={createPullRequestFlow} forge={createPullRequestForge} />
            {replay ? (
              <ConversationReplayView
                source={replay}
                title={label}
                assistantName={assistantName}
                cli={chatCli}
                onLeave={leaveReplay}
                onRetry={() => startReplayRef.current()}
              />
            ) : null}
          </ChatShell>
        </SubagentTypesProvider>
        {skillReader.reader}
      </ConversationLinkProvider>
    </SameMachineTransportProvider>
  )
  return <ChatSubagentsProvider value={turnSubagents}>{view}</ChatSubagentsProvider>
}

// The chat panel is header-less by design: the tab already names the agent, and
// Model/session controls live in the composer footer. A saved conversation's
// editable title sits above the timeline so rename remains directly reachable.
function ChatShell({
  shellRef,
  dropHandlers,
  keyHandlers,
  children,
}: {
  shellRef?: React.RefObject<HTMLDivElement | null>
  dropHandlers?: React.HTMLAttributes<HTMLDivElement>
  keyHandlers?: Pick<React.HTMLAttributes<HTMLDivElement>, 'onKeyDown' | 'onPaste'>
  children: React.ReactNode
}) {
  return (
    <div
      ref={shellRef}
      {...dropHandlers}
      {...keyHandlers}
      // Scopes the chat contrast setting's inks (assets/index.css).
      data-chat-pane=""
      className="relative isolate flex h-full flex-col bg-[color:var(--agent-surface)] text-meta text-[color:var(--text-default)]"
    >
      {children}
    </div>
  )
}

// What the view reads off the transcript's shape, in one pass: the requests
// waiting in the dock, the latest failed turn (the one Retry re-sends), the
// turn left unfolded, the turns that can be reverted, the prompts recall steps
// through, and whether anything has been said yet.
function transcriptShape(entries: readonly TranscriptEntry[]) {
  const pendingApprovals: Extract<TranscriptEntry, { kind: 'approval' }>[] = []
  const promptHistory: string[] = []
  const checkpointSeqs = new Set<number>()
  let lastFailedTurnId: string | undefined
  let latestCompletedTurnId: string | undefined
  let hasUserMessage = false
  let hasConversation = false
  for (const entry of entries) {
    if (entry.kind === 'approval' && entry.status === 'pending') pendingApprovals.push(entry)
    if (entry.kind === 'user') {
      hasUserMessage = true
      hasConversation = true
      // Up recalls what the person typed, not what Studio sent the chat.
      if (entry.text && entry.origin?.kind !== 'studio') promptHistory.push(entry.text)
    }
    if (entry.kind !== 'assistant') continue
    hasConversation = true
    if (entry.status === 'failed') lastFailedTurnId = entry.turnId
    if (entry.status === 'complete') latestCompletedTurnId = entry.turnId
    if (entry.checkpointAvailable && entry.checkpointTurnSeq !== undefined) checkpointSeqs.add(entry.checkpointTurnSeq)
  }
  return {
    pendingApprovals,
    promptHistory,
    checkpointSeqs,
    lastFailedTurnId,
    latestCompletedTurnId,
    hasUserMessage,
    hasConversation,
    latestTurnId: latestReplyTurnId(entries),
  }
}

// The replies completed after the one the reader last saw, counted back from
// the end: a page of older history loaded above it adds none. A seen reply that
// has left the transcript (the conversation went back past it) leaves nothing
// to count from, so nothing is called new rather than everything; none seen at
// all makes every completed reply new.
export function repliesCompletedAfter(entries: readonly TranscriptEntry[], seenTurnId: string | null): number {
  let count = 0
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index]!
    if (entry.kind !== 'assistant') continue
    if (seenTurnId !== null && entry.turnId === seenTurnId) return count
    if (entry.status === 'complete') count++
  }
  return seenTurnId === null ? count : 0
}

// Clipboard reads/writes go through the main process: an Electron renderer has
// no permission-free `navigator.clipboard` read, and the app already owns this
// bridge for the terminal. An unavailable bridge reads as an empty clipboard,
// which disables Paste rather than offering an item that would do nothing.
async function readClipboardText(): Promise<string> {
  if (typeof window.api?.clipboardReadText !== 'function') return ''
  try {
    return await window.api.clipboardReadText()
  } catch {
    return ''
  }
}

// Reports whether the text actually reached the clipboard: Cut removes the
// selection only on a true, so a failed write can never lose the text from both
// the draft and the clipboard.
async function writeClipboardText(text: string): Promise<boolean> {
  if (typeof window.api?.clipboardWriteText !== 'function') return false
  try {
    await window.api.clipboardWriteText(text)
    return true
  } catch {
    return false
  }
}
