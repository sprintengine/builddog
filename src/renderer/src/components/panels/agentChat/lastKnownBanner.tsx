import React from 'react'

import { copy as appCopy } from '../../../../../shared/copy'
import { errorMessage } from '../../../../../shared/errors'
import { useEnvironmentReach } from '../../../hooks/useEnvironmentReach'
import { retryEnvironmentRoute } from '../../../hooks/useEnvironments'
import { useEnvironmentMachineName } from '../../../hooks/useMachineIdentity'
import { OutlineButton } from '../../ui'
import { ComposerTrayRow } from './composerTray'
import { formatMessageTime } from './liveElapsed'
import { readyEnvironmentForSend } from '../../../studio/chatContainers'
import { showToast } from '../../../store/toastStore'

// What a chat drawn from its last-known conversation says in its composer
// tray, in place of the connection notice: how its machine stands, as the
// environment list says it (connecting, turned this computer away, or not
// connected), and when the conversation shown was saved. Where trying the
// machine again could help, Reconnect asks its owner to, now. A chat's own
// container that is stopped while the chat rests has Start in its place: the
// chat is read only until its machine answers, so a message cannot start it.

export function LastKnownBanner({
  environment,
  savedAt,
}: {
  environment: { route: string | null; label: string | null }
  savedAt: number
}): React.JSX.Element {
  const reach = useEnvironmentReach(environment.route, environment.label)
  const ownName = reach?.name || environment.label || ''
  // The name the person gave the machine, where they gave one.
  const chosen = useEnvironmentMachineName(environment.route ? { route: environment.route, name: ownName } : null)
  const name = chosen || ownName
  const when = formatMessageTime(savedAt, Date.now(), { midSentence: true })
  const words = appCopy.panels.agentChatView
  const said =
    reach?.kind === 'container-stopped'
      ? words.containerStoppedShowingLastKnown(when)
      : reach?.kind === 'container-starting'
        ? words.containerStartingShowingLastKnown(when)
        : reach?.kind === 'connecting' || reach?.kind === 'up'
          ? words.connectingShowingLastKnown(name, when)
          : reach?.kind === 'signed-out'
            ? words.turnedAwayShowingLastKnown(name, when)
            : reach?.kind === 'not-allowed'
              ? words.notAllowedShowingLastKnown(reach.why, when)
              : words.showingLastKnownConversation(name, when)
  const route = environment.route
  const retries = route !== null && (reach?.kind === 'offline' || reach?.kind === 'not-connected')
  return (
    <ComposerTrayRow
      tone="warn"
      actions={
        route !== null && reach?.kind === 'container-stopped' ? (
          <OutlineButton
            size="xs"
            onClick={() =>
              void readyEnvironmentForSend(route).catch((error: unknown) =>
                // Said where the person looks, never swallowed: the banner stays as it was.
                showToast({
                  tone: 'error',
                  title: appCopy.studio.chatContainers.theContainerDidNotStart,
                  description: errorMessage(error),
                }),
              )
            }
          >
            {words.startContainer}
          </OutlineButton>
        ) : retries ? (
          <OutlineButton size="xs" onClick={() => void retryEnvironmentRoute(route).catch(() => undefined)}>
            {words.reconnect}
          </OutlineButton>
        ) : null
      }
    >
      {said}
    </ComposerTrayRow>
  )
}
