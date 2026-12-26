import type { AgentPhaseEvent } from '../shared/agent-runtime'
import type { AgentNotificationMode } from '../shared/agent-notifications'
import type { ShellNotice } from '../server/shell-bridge/shell-bridge'
import { isAttentionEvent } from './agent-attention'
import { copy } from '../shared/copy'

// OS banners for a chat that finished its turn or stopped to ask, while the
// person is in another app. The dock bounce and the badge (agent-attention.ts)
// say that SOMETHING wants them; the banner says which chat and what, and a
// click on it opens that chat.
//
// The same rule as the pairing banners (tailnet-notifications.ts): only when
// no Studio window has focus — someone looking at the app sees the sidebar
// change — and only behind its own setting. A later banner for the same agent
// replaces the earlier one, so a chat that finished three turns while the
// person was away shows one banner, the latest.
//
// A click opens the chat by its address: the environment that holds the chat,
// and the chat's id there. A phase of this desktop's own chats and terminals
// (a WSL terminal agent's included, since its terminal is this desktop's) is
// addressed under this desktop's environment id, and named by the sidebar's
// title for it. A chat on one of this desktop's WSL distributions, SSH
// machines or containers runs on that machine's own server, which says the
// phase with its own environment id and the chat's title there
// (`machineChat`, server/desktop/machine-chat-attention.ts).
//
// Pure: the events in, the notice out. The shell's bridge shows it: every
// phase reaches the shell from the server.

export type ChatLabel = {
  /**
   * The chat's title as the sidebar shows it. A chat with several agents is
   * still known by its title alone: an agent's own name is an address, not
   * something a person reads (`agentDisplayTitle` in shared/agent-state.ts).
   */
  title: string
}

export type AgentNotifierDeps = {
  /** This desktop's environment, whose own chats and terminals the unmarked phases are. */
  environmentId: string
  mode: () => AgentNotificationMode
  /** Whether a turn that finished says so. A chat that waits on the person or failed says so either way. */
  finishedTurns: () => boolean
  isAnyWindowFocused: () => boolean
  /** This desktop's chat an event belongs to; null for one the sidebar does not list, which is never announced. */
  chatLabel: (workspaceId: string, agentId: string) => ChatLabel | null
  show: (notice: ShellNotice) => void
}

export type AgentNotifier = {
  onAgentPhase(event: AgentPhaseEvent): void
}

/** What a phase change says, or null when it says nothing worth a banner. */
export function agentNotice(
  event: AgentPhaseEvent,
  label: ChatLabel,
  mode: AgentNotificationMode,
  environmentId: string,
): ShellNotice | null {
  if (mode === 'off' || !event.workspaceId || !isAttentionEvent(event)) return null
  const body =
    event.phase === 'awaiting_input'
      ? copy.main.agentNotifications.waitingForYou
      : event.turnFailure
        ? copy.main.agentNotifications.stoppedWithAnError
        : copy.main.agentNotifications.finished
  return {
    key: `chat:${environmentId}\0${event.workspaceId}\0${event.agentId}`,
    title: label.title,
    body,
    silent: mode !== 'banner-sound',
    activate: { kind: 'chat', environmentId, chatId: event.workspaceId, agentId: event.agentId },
  }
}

export function createAgentNotifier(deps: AgentNotifierDeps): AgentNotifier {
  return {
    onAgentPhase(event) {
      const mode = deps.mode()
      if (mode === 'off' || !event.workspaceId) return
      if (event.phase !== 'awaiting_input' && !event.turnFailure && !deps.finishedTurns()) return
      if (deps.isAnyWindowFocused()) return
      const elsewhere = event.machineChat
      const label = elsewhere
        ? elsewhere.title === null
          ? null
          : { title: elsewhere.title || copy.main.appServices.chat }
        : deps.chatLabel(event.workspaceId, event.agentId)
      if (!label) return
      const notice = agentNotice(event, label, mode, elsewhere?.environmentId ?? deps.environmentId)
      if (notice) deps.show(notice)
    },
  }
}

/** What of Electron's banner the test uses. */
type TestBanner = {
  once(event: 'show' | 'failed', listener: () => void): unknown
  show(): void
}

// How long the system gets to say that it drew the banner. It says nothing at
// all when the person has turned this app's banners off.
const TEST_BANNER_WAIT_MS = 2_000

/** Show one banner now, whatever window has focus, and say whether the system drew it. */
export function sendTestBanner(deps: {
  supported: () => boolean
  make: (content: { title: string; body: string; silent: boolean }) => TestBanner
  waitMs?: number
}): (silent: boolean) => Promise<{ shown: boolean }> {
  return (silent) =>
    new Promise((resolve) => {
      if (!deps.supported()) return resolve({ shown: false })
      const banner = deps.make({
        title: copy.main.agentNotifications.testTitle,
        body: copy.main.agentNotifications.testBody,
        silent,
      })
      const timer = setTimeout(() => resolve({ shown: false }), deps.waitMs ?? TEST_BANNER_WAIT_MS)
      const answer = (shown: boolean) => () => {
        clearTimeout(timer)
        resolve({ shown })
      }
      banner.once('show', answer(true))
      banner.once('failed', answer(false))
      banner.show()
    })
}
