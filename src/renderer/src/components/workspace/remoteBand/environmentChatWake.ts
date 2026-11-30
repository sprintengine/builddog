import { WINDOW_STUDIO_ROUTE } from '../../../studio/environmentStudio'
import { askChatChange } from '../../../studio/pendingChatChanges'
import type { RemoteSessionOpenSpec } from './remoteSessionsModel'

/**
 * Opening a chat spends its snooze, a running one and a spent one (snooze,
 * 2026-09-10), as opening one of this computer's does in the store
 * (`spendSnoozeOnOpening`): another environment's chat is woken there, on its
 * machine, as its row's Wake asks it (`conversation.snooze`), and its row
 * wears the wake until its list says it. A refusal leaves it as its machine
 * has it. This computer's chat is the store's to wake.
 */
export function wakeOnOpening(
  spec: Pick<RemoteSessionOpenSpec, 'route' | 'machineName' | 'chatId' | 'snoozedUntil'>,
): void {
  if (spec.snoozedUntil == null || spec.route === WINDOW_STUDIO_ROUTE) return
  void askChatChange(
    { route: spec.route, name: spec.machineName },
    spec.chatId,
    { kind: 'snooze', until: null },
    { snoozedUntil: null },
  ).catch(() => undefined)
}
