// What the chat shows before there is a conversation: the readiness states.

import { ChatGlyph } from '../../AppIcons'
import { OutlineButton, PrimaryButton } from '../../ui'
import { WorkingMark } from '../../ui/WorkingMark'
import { copy } from '../../../../../shared/copy'
import { customAgentCli, customAgentNameFromId } from '../../../../../shared/custom-agents'
import { CARD_CLEAR_CLASS, FLOAT_CLEAR_BOTTOM_CLASS } from './transcriptEnds'

// ── Readiness gating ────────────────────────────────────────────────────────

export type ChatReadiness =
  | { kind: 'loading' }
  | { kind: 'no-workspace-folder' }
  | { kind: 'provider-unavailable'; providerId: string }
  | { kind: 'model-unavailable'; providerId: string; modelId: string }
  // `waitsForMachine`: the machine the chat runs on is not answering. The
  // composer stays open, and a message waits in the queue until it answers.
  | { kind: 'error'; message: string; waitsForMachine?: true }
  // A New chat opened before its worktree (utils/newChatWorktree.ts): nothing
  // starts until the worktree is the chat's folder, or the attempt failed.
  | { kind: 'preparing-worktree' }
  | { kind: 'worktree-failed'; message: string }
  // Its agent's CLI is being installed on the machine the chat runs on (a
  // chat's own container, from its place's agent cache).
  | { kind: 'installing-agent'; name: string }
  | { kind: 'ready' }

export const READINESS_COPY: Record<
  Exclude<ChatReadiness['kind'], 'ready' | 'loading' | 'worktree-failed' | 'installing-agent'>,
  string
> = {
  'no-workspace-folder': copy.panels.agentChat.chatStates.openAWorkspaceFolder,
  'preparing-worktree': copy.panels.agentChat.chatStates.preparingWorktree,
  'provider-unavailable': copy.panels.agentChat.chatStates.providerNotInstalled,
  'model-unavailable': copy.panels.agentChat.chatStates.modelNotOffered,
  error: copy.panels.agentChat.chatStates.conversationProvidersAreUnavailable,
}

export function readinessLabel(readiness: ChatReadiness): string {
  if (readiness.kind === 'ready') return copy.panels.agentChat.chatStates.ready
  if (readiness.kind === 'loading') return copy.panels.agentChat.chatStates.checkingProvider
  if (readiness.kind === 'error' || readiness.kind === 'worktree-failed') return readiness.message
  if (readiness.kind === 'installing-agent')
    return copy.panels.agentChat.chatStates.installingForThisChatsContainer(readiness.name)
  const added = readiness.kind === 'provider-unavailable' ? customAgentCli(readiness.providerId) : null
  // The name that its id was made from, which is what gives it this id again; not one it was given since.
  if (added) return copy.main.conversationRuntime.addedAgentIsNotHere(customAgentNameFromId(added))
  return READINESS_COPY[readiness.kind]
}

// Provider-not-ready is a full centered state with a plain-language next step —
// never a bare red sentence. Real actions only.
export function ReadinessState({
  readiness,
  canSwitchModel,
  onSwitchModel,
  worktreeActions,
}: {
  readiness: ChatReadiness
  canSwitchModel: boolean
  onSwitchModel: () => void
  /** A worktree that could not be made: try again, or run in the project instead. */
  worktreeActions?: { onRetry: () => void; onStartInProject: () => void }
}) {
  if (readiness.kind === 'loading' || readiness.kind === 'preparing-worktree') {
    return (
      <div
        data-chat-empty=""
        className={`flex h-full items-center justify-center ${CARD_CLEAR_CLASS} ${FLOAT_CLEAR_BOTTOM_CLASS}`}
      >
        <p className="text-meta text-[color:var(--text-muted)]">{readinessLabel(readiness)}</p>
      </div>
    )
  }
  if (readiness.kind === 'installing-agent') {
    const words = readinessLabel(readiness)
    return (
      <div
        data-chat-empty=""
        className={`flex h-full items-center justify-center ${CARD_CLEAR_CLASS} ${FLOAT_CLEAR_BOTTOM_CLASS}`}
      >
        <p role="status" className="flex items-center gap-2 text-meta text-[color:var(--text-muted)]">
          {words}
          <WorkingMark label={words} />
        </p>
      </div>
    )
  }
  if (readiness.kind === 'worktree-failed') {
    return (
      <div
        className={`flex h-full flex-col items-center justify-center px-8 text-center ${CARD_CLEAR_CLASS} ${FLOAT_CLEAR_BOTTOM_CLASS}`}
        role="alert"
      >
        <ChatGlyph className="mb-4 h-[30px] w-[30px] text-[color:var(--text-subtle)]" />
        <h2 className="mb-1 text-title font-semibold tracking-[-0.01em] text-[color:var(--text-strong)]">
          {copy.panels.agentChat.chatStates.theWorktreeCouldnTBe}
        </h2>
        <p className="mb-5 max-w-[44ch] text-body leading-[1.55] text-[color:var(--text-muted)]">
          {readiness.message}
          {copy.panels.agentChat.chatStates.nothingWasSentYourMessage}
        </p>
        {worktreeActions ? (
          <div className="flex items-center gap-2">
            <PrimaryButton onClick={worktreeActions.onRetry}>{copy.panels.agentChat.chatStates.retry}</PrimaryButton>
            <OutlineButton onClick={worktreeActions.onStartInProject}>
              {copy.panels.agentChat.chatStates.startInTheProject}
            </OutlineButton>
          </div>
        ) : null}
      </div>
    )
  }
  const title =
    readiness.kind === 'provider-unavailable'
      ? copy.panels.agentChat.chatStates.thisConversationProviderIsnt
      : readiness.kind === 'model-unavailable'
        ? copy.panels.agentChat.chatStates.thisModelIsntAvailable
        : readiness.kind === 'no-workspace-folder'
          ? copy.panels.agentChat.chatStates.openAWorkspaceFolderFirst
          : copy.panels.agentChat.chatStates.conversationIsUnavailable
  const offerSwitch =
    canSwitchModel && (readiness.kind === 'provider-unavailable' || readiness.kind === 'model-unavailable')
  return (
    <div
      className={`flex h-full flex-col items-center justify-center px-8 text-center ${CARD_CLEAR_CLASS} ${FLOAT_CLEAR_BOTTOM_CLASS}`}
    >
      <ChatGlyph className="mb-4 h-[30px] w-[30px] text-[color:var(--text-subtle)]" />
      <h2 className="mb-1 text-title font-semibold tracking-[-0.01em] text-[color:var(--text-strong)]">{title}</h2>
      <p className="mb-5 max-w-[44ch] text-body leading-[1.55] text-[color:var(--text-muted)]">
        {readinessLabel(readiness)}
      </p>
      {offerSwitch ? (
        <OutlineButton onClick={onSwitchModel}>{copy.panels.agentChat.chatStates.useAnotherModel}</OutlineButton>
      ) : null}
    </div>
  )
}
