import type { ConversationCommandCatalog } from '../../shared/conversation/commands'
import type { ConversationCommandsRequest } from '../../shared/ipc/conversation-commands'
import type { StudioChatBackend } from '../../server/rpc/studio-rpc-types'
import type { StudioListChange } from '../../../packages/studio-protocol/src/public'
import type {
  ConversationCliRuntimeOverrides,
  ConversationCommandReceiptState,
} from '../../shared/conversation-runtime'
import { onConversationCommandsChanged } from '../conversation-commands/registry'
import { readConversationCommandsRequest } from '../conversation-commands/request'
import {
  parseCancelSideQuestionInput,
  parseMcpServerActionInput,
  parseMessageSubagentInput,
  parseProviderInput,
  parseProviderModelsInput,
  parseSecretSetInput,
  parseSideQuestionInput,
  parseStopSubagentInput,
  parseRespondToRequestInput,
  parseSendTurnInput,
  parseSessionIdInput,
  parseSetModelInput,
  parseSetPermissionInput,
  parseStartSessionInput,
} from '../conversation-ipc-inputs'
import type { ConversationService } from '../conversation-service'
import { confineToRoots } from './studio-file-confinement'
import { copy } from '../../shared/copy'

// The Studio RPC's chat surface in main: the conversation service behind the
// input checks every client meets (conversation-ipc-inputs.ts, named for the
// window IPC they were first written for), with a throw answered as
// `{ ok: false, message }`. It is the only way any client, the app's own
// windows included, reaches a chat's session.
//
// One difference is the command id. A window's IPC sends none; the RPC's
// session commands carry the client's, namespaced (`owner:<id>`), and it is
// passed to the runtime, whose receipts answer a command repeated after a
// dropped connection with its first result.

export type StudioChatBackendDeps = {
  conversation: ConversationService
  /**
   * The folders a chat can be about, for the router's known-folder check:
   * workspaces' folders and their projects, and the app's stores of sent
   * pictures and plans.
   */
  readableRoots(): string[] | Promise<string[]>
  /** The folders a client may change, or start an agent in: the workspaces' and their projects', never the stores. */
  writableRoots(): string[] | Promise<string[]>
  /** What the runtime holds of a session's command id: a receipt, none, or no such session. */
  commandReceipt(sessionId: string, commandId: string): Promise<ConversationCommandReceiptState>
  /** The (CLI, folder) list main holds, probing when it is missing or old. */
  commands(input: ConversationCommandsRequest): Promise<ConversationCommandCatalog>
  onCommandsChanged?: (listener: (catalog: ConversationCommandCatalog) => void) => () => void
  /** The chat or workspace list may read differently now (`conversations.changed`). */
  onListChanged?: (listener: (change: StudioListChange) => void) => () => void
  /** A chat's export, read where it is kept; absent, exports are not served. */
  exportSource?: StudioChatBackend['exportSource']
  /** A person pressed Stop in this session's chat, told before the turn is stopped. */
  onStop?(sessionId: string): void
  /** Every chat's phase as it moves (`conversation.attention`, `studio-chat-attention.ts`). */
  onAttention?: StudioChatBackend['onAttention']
}

type Refusal = { ok: false; message: string }

const unavailable = (message: string): Refusal => ({ ok: false, message })

const failed = (error: unknown): Refusal => ({
  ok: false,
  message: error instanceof Error ? error.message : String(error),
})

const words = copy.main.studioRpc.studioChatBackend

/** What `run` answers, or its throw as the answer failing: a client reads every outcome in one place. */
async function answered<T>(run: () => T): Promise<Awaited<T> | Refusal> {
  try {
    return await run()
  } catch (error) {
    return failed(error)
  }
}

type Parsed<I> = { ok: true; input: I } | Refusal

/** The same for an input that is checked first: one that fails its check is refused with the check's words. */
async function answeredFor<I, T>(parsed: Parsed<I>, run: (input: I) => T): Promise<Awaited<T> | Refusal> {
  return parsed.ok ? answered(() => run(parsed.input)) : parsed
}

/**
 * A session input checked as the IPC checks it. The IPC takes a command id
 * only as a UUID, from a window, and no fingerprint at all; the RPC's id is
 * namespaced to its client and comes with its command's fingerprint, so both
 * are set aside for the check and put back after.
 */
function checked<I>(
  input: { commandId?: string; commandFingerprint?: string },
  parse: (raw: unknown) => Parsed<I>,
): Parsed<I & { commandId?: string; commandFingerprint?: string }> {
  const { commandId, commandFingerprint, ...rest } = input
  const parsed = parse(rest)
  if (!parsed.ok) return parsed
  return {
    ok: true,
    input: {
      ...parsed.input,
      ...(commandId === undefined ? {} : { commandId }),
      ...(commandFingerprint === undefined ? {} : { commandFingerprint }),
    },
  }
}

export function createStudioChatBackend(deps: StudioChatBackendDeps): StudioChatBackend {
  const handlers = deps.conversation
  const onCommandsChanged = deps.onCommandsChanged ?? onConversationCommandsChanged
  // A connection's history searches, by its slot and request id.
  const historySearches = new Map<string, AbortController>()
  let searchCount = 0
  return {
    startSession: async (input) => answeredFor(parseStartSessionInput(input), (start) => handlers.startSession(start)),
    sendTurn: async (input) => answeredFor(checked(input, parseSendTurnInput), (turn) => handlers.sendTurn(turn)),
    interrupt: async (input) =>
      answeredFor(checked(input, parseSessionIdInput), (session) => {
        deps.onStop?.(session.sessionId)
        return handlers.interrupt(session)
      }),
    respond: async (input) =>
      answeredFor(checked(input, parseRespondToRequestInput), (response) => handlers.respondToRequest(response)),
    setPermission: async (input) =>
      answeredFor(checked(input, parseSetPermissionInput), (permission) => handlers.setPermission(permission)),
    setModel: async (input) =>
      answeredFor(
        checked(input, parseSetModelInput),
        async (model) => (await handlers.setModel?.(model)) ?? unavailable(words.changingModelsMidConversationIs),
      ),
    async commandReceipt(input) {
      try {
        return await deps.commandReceipt(input.sessionId, input.commandId)
      } catch {
        return 'none'
      }
    },
    revert: (input) =>
      answered(async () => (await handlers.revertToTurn?.(input)) ?? unavailable(words.checkpointsAreUnavailable)),
    rewind: (input) =>
      answered(async () => (await handlers.rewindToTurn?.(input)) ?? unavailable(words.editingAnEarlierMessageIs)),
    handoff: (input) =>
      answered(async () => (await handlers.handoffConversation?.(input)) ?? unavailable(words.handingAChatOffIs)),
    attachment: (ref) =>
      answered(async () => (await handlers.readAttachment?.(ref)) ?? unavailable(words.attachmentsAreUnavailable)),
    planDocument: (input) =>
      answered(async () => (await handlers.planDocument?.(input)) ?? unavailable(words.plansAreUnavailable)),
    async commands(raw) {
      const input = readConversationCommandsRequest(raw)
      if (!input) throw new Error(words.aCommandListIsAsked)
      return deps.commands(input)
    },
    onCommandsChanged: (listener) => onCommandsChanged(listener),
    // A CLI override is read where a session start reads it, as the IPC reads it.
    providers: (input) =>
      answered(() =>
        handlers.listProviders(
          input.cliRuntimes ? { cliRuntimes: input.cliRuntimes as ConversationCliRuntimeOverrides } : {},
        ),
      ),
    providerModels: async (input) =>
      answeredFor(parseProviderModelsInput(input), (provider) => handlers.listProviderModels(provider)),
    secretStatus: async (input) =>
      answeredFor(parseProviderInput(input), (provider) => handlers.getSecretStatus(provider)),
    isKnownFolder: async (path, purpose) =>
      (await confineToRoots(path, purpose === 'write' ? await deps.writableRoots() : await deps.readableRoots())).ok,
    listSessions: (input) => answered(() => handlers.listSessions(input)),
    stopSession: async (input) =>
      answeredFor(checked(input, parseSessionIdInput), (session) => handlers.stopSession(session)),
    suspendSession: async (input) =>
      answeredFor(
        parseSessionIdInput(input),
        async (session) =>
          (await handlers.suspendSession?.(session)) ?? unavailable(words.suspendingAChatIsUnavailable),
      ),
    mcpServerAction: async (input) =>
      answeredFor(
        parseMcpServerActionInput(input),
        async (action) => (await handlers.mcpServerAction?.(action)) ?? unavailable(words.actingOnAChatsMCPServers),
      ),
    stopSubagent: async (input) =>
      answeredFor(
        parseStopSubagentInput(input),
        async (stop) => (await handlers.stopSubagent?.(stop)) ?? unavailable(words.stoppingAnAgentAChat),
      ),
    messageSubagent: async (input) =>
      answeredFor(
        parseMessageSubagentInput(input),
        async (message) => (await handlers.messageSubagent?.(message)) ?? unavailable(words.messagingAnAgentAChat),
      ),
    askSideQuestion: async (input) =>
      answeredFor(
        parseSideQuestionInput(input),
        async (question) => (await handlers.askSideQuestion?.(question)) ?? unavailable(words.askingASideQuestionIs),
      ),
    cancelSideQuestion: async (input) =>
      answeredFor(
        parseCancelSideQuestionInput(input),
        async (question) => (await handlers.cancelSideQuestion?.(question)) ?? unavailable(words.askingASideQuestionIs),
      ),
    async contextBreakdown(input) {
      const parsed = parseSessionIdInput(input)
      if (!parsed.ok) return { ok: false, reason: 'failed', message: parsed.message }
      try {
        return (
          (await handlers.readContextBreakdown?.({ sessionId: parsed.input.sessionId })) ?? {
            ok: false,
            reason: 'unsupported',
            message: words.readingWhatFillsAChats,
          }
        )
      } catch (error) {
        return { ok: false, reason: 'failed', message: failed(error).message }
      }
    },
    ...(deps.exportSource
      ? {
          exportSource: (chat: { workspaceId: string; agentId: string }) => answered(() => deps.exportSource!(chat)),
        }
      : {}),
    ...(handlers.terminalHandoff
      ? {
          terminalHandoff: (input: Parameters<NonNullable<StudioChatBackend['terminalHandoff']>>[0]) =>
            answered(() => handlers.terminalHandoff!(input)),
        }
      : {}),
    threads: (input) =>
      answered(
        async () => (await handlers.listThreads?.(input)) ?? unavailable(words.conversationHistoryIsUnavailable),
      ),
    async searchHistory(slot, input) {
      // As the IPC keys a window's searches: by who asked and the request id.
      const key = `${slot}:${input.requestId ?? `search-${++searchCount}`}`
      historySearches.get(key)?.abort()
      const controller = new AbortController()
      historySearches.set(key, controller)
      try {
        return (
          (await handlers.searchThreads?.(input, { signal: controller.signal })) ??
          unavailable(words.conversationSearchIsUnavailable)
        )
      } catch (error) {
        return failed(error)
      } finally {
        if (historySearches.get(key) === controller) historySearches.delete(key)
      }
    },
    cancelHistorySearch(slot, requestId) {
      historySearches.get(`${slot}:${requestId}`)?.abort()
    },
    releaseHistorySearches(slot) {
      for (const [key, controller] of historySearches)
        if (key.startsWith(`${slot}:`)) {
          controller.abort()
          historySearches.delete(key)
        }
    },
    approvalRules: () =>
      answered(async () => (await handlers.listApprovalRules?.()) ?? unavailable(words.permissionRulesIsUnavailable)),
    revokeApprovalRule: (ruleId) =>
      answered(
        async () => (await handlers.revokeApprovalRule?.(ruleId)) ?? unavailable(words.permissionRulesIsUnavailable),
      ),
    signIn: async (input) =>
      answeredFor(
        parseProviderInput(input),
        async ({ providerId }) =>
          (await handlers.resolveSignIn?.({
            providerId,
            ...(input.cliRuntimes ? { cliRuntimes: input.cliRuntimes as ConversationCliRuntimeOverrides } : {}),
          })) ?? unavailable(words.signingAProviderInIs),
      ),
    setSecret: async (input) => answeredFor(parseSecretSetInput(input), (secret) => handlers.setSecret(secret)),
    clearSecret: async (input) => answeredFor(parseProviderInput(input), (provider) => handlers.clearSecret(provider)),
    onLifecycleEvent: (listener) => handlers.onLifecycleEvent(listener),
    ...(deps.onListChanged ? { onListChanged: deps.onListChanged } : {}),
    ...(deps.onAttention ? { onAttention: deps.onAttention } : {}),
  }
}
