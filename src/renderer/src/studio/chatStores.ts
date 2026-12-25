import {
  STUDIO_CHAT_STORES_CAPABILITY,
  type ConversationImportInput,
  type ConversationImportResult,
  type ConversationImportScanResult,
  type StudioPushTopic,
  type StudioTopicPayload,
  type UsageLimitResumeState,
  type UsageLimitResumeUpdate,
  type UsageLimitsState,
  type UsageReportRequest,
  type UsageReportResult,
} from '../../../../packages/studio-protocol/src/public'
import { followWindowStudioPush, rereadOnReopen } from './windowStudioPush'
import { windowStudioAsk } from './windowStudioAsk'
import { copy } from '../../../shared/copy'
import { errorMessage } from '../../../shared/errors'

// The window's way to what its Studio keeps beside its chats: the Studio
// protocol's `usageLimits.*`, `usageLimitResumes.*`, `usage.report` and `conversationImport.*`, over the window's own
// connection, as every other client reaches them. The members keep the names
// the window has always called them by.
//
// A follow (`on…Changed`) hears every change, and the whole state again each
// time the window's connection opens: a change made while it was down is
// never pushed, so it is read. Returns its unsubscriber.

export type ChatStoresApi = {
  usageLimits(): Promise<UsageLimitsState>
  onUsageLimitsChanged(listener: (state: UsageLimitsState) => void): () => void
  usageLimitResumes(): Promise<UsageLimitResumeState>
  /** One chat's action, or the setting (`kind: 'auto'`). Answered with the state after it. */
  updateUsageLimitResume(update: UsageLimitResumeUpdate): Promise<UsageLimitResumeState>
  onUsageLimitResumesChanged(listener: (state: UsageLimitResumeState) => void): () => void
  /** The usage dashboard's report. Never rejects: a failure is `{ ok: false, message }`. */
  usageReport(request: UsageReportRequest): Promise<UsageReportResult>
  /** Never rejects. */
  scanImportableConversations(): Promise<ConversationImportScanResult>
  /** Never rejects. */
  importConversations(input: ConversationImportInput): Promise<ConversationImportResult>
}

const { call, act } = windowStudioAsk(STUDIO_CHAT_STORES_CAPABILITY, copy.studio.chatStores.thisCopyOfBuildDogDoes)

/** A topic's pushes, and its state read again whenever the window's connection opens again. */
function followState<T extends StudioPushTopic>(
  topic: T,
  read: () => Promise<StudioTopicPayload<T>>,
  listener: (state: StudioTopicPayload<T>) => void,
): () => void {
  return followWindowStudioPush({
    topic,
    params: {} as never,
    capability: STUDIO_CHAT_STORES_CAPABILITY,
    onPayload: listener,
    reread: rereadOnReopen(read, listener),
  })
}

export const chatStoresApi: ChatStoresApi = {
  usageLimits: () => call('usageLimits.get', {}),
  onUsageLimitsChanged: (listener) => followState('usageLimits.changed', () => call('usageLimits.get', {}), listener),
  usageLimitResumes: () => call('usageLimitResumes.get', {}),
  updateUsageLimitResume: (update) =>
    update.kind === 'auto'
      ? act('usageLimitResumes.setAuto', { enabled: update.enabled })
      : act('usageLimitResumes.update', {
          workspaceId: update.workspaceId,
          agentId: update.agentId,
          action: update.kind,
        }),
  onUsageLimitResumesChanged: (listener) =>
    followState('usageLimitResumes.changed', () => call('usageLimitResumes.get', {}), listener),
  usageReport: async (request) => {
    try {
      return await call('usage.report', request)
    } catch (error) {
      return { ok: false, message: errorMessage(error) }
    }
  },
  scanImportableConversations: async () => {
    try {
      return await call('conversationImport.scan', {})
    } catch (error) {
      return { ok: false, message: errorMessage(error) }
    }
  },
  importConversations: async (input) => {
    try {
      return await act('conversationImport.import', { sessions: input.sessions })
    } catch (error) {
      return { ok: false, message: errorMessage(error) }
    }
  },
}

/** The stores' api where this page reaches a Studio (a desktop window, a web tab), else null. */
export function windowChatStores(): ChatStoresApi | null {
  return typeof window !== 'undefined' && typeof window.api?.studioWindowTicket === 'function' ? chatStoresApi : null
}
