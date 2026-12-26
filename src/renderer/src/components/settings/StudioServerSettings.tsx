import { useCallback, useEffect, useState } from 'react'

import type { StudioServerStatus } from '../../../../shared/studio-server-status'
import { useAction } from '../actions/useAction'
import { UnreadableRow } from '../actions/StateRows'
import { useRead } from '../actions/useRead'
import { uptimeWords } from '../studioServer/studioServerWords'
import { restartQuestionBody } from '../studioServer/restartQuestion'
import { offersRetry } from '../studioServer/studioServerToast'
import { useConversationSessions } from '../../hooks/conversationSessionsStore'
import { useTerminalSessions } from '../../hooks/useTerminalSessions'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { confirmAction } from '../actions/confirmAction'
import { GhostButton } from '../ui'
import { Disclosure } from '../ui/Disclosure'
import { SettingCard, SettingsRow, SettingsSectionTitle } from './SettingsAtoms'
import { copy } from '../../../../shared/copy'

const words = copy.settings.studioServerSettings

// Settings → Agents → Studio server: what the server, in its own process, is
// doing in words, with the actions a person takes on it.

const PHASE_WORDS: Record<StudioServerStatus['phase'], string> = {
  starting: words.starting,
  running: words.running,
  reconnecting: words.reconnecting,
  stopped: words.stopped,
  stopping: words.stopping,
}

const readServer = () => window.api.studioServerStatus()

export function StudioServerSettings() {
  // A browser tab has no such call, and no server of its own to look after.
  const {
    value: status,
    error,
    reading,
    retry,
    set,
  } = useRead<StudioServerStatus>(typeof window.api?.studioServerStatus === 'function' ? readServer : undefined)
  useEffect(() => window.api?.onStudioServerStatus?.(set), [set])
  const { run, busy } = useAction()
  const chats = useConversationSessions()
  const terminals = useTerminalSessions()
  const [open, setOpen] = useState(false)

  const running = status?.phase === 'running'
  const pid = status?.pid
  // Read again for each new process, whose id the read itself does not take.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const readInfo = useCallback(() => window.api.studioServerInfo(), [pid])
  const details = useRead(running ? readInfo : undefined)
  const info = running ? details.value : undefined

  // The restart ends every process the server runs, so it asks first while a
  // chat works, and names the chats. With none working there is nothing to lose.
  const restart = () => {
    const act = () => window.api.studioServerRestart()
    const body = restartQuestionBody(chats, terminals, useWorkspaceStore.getState().workspaces)
    if (body === null) return void run({ key: 'restart', failed: words.couldNotRestart, act })
    void confirmAction({
      title: words.restartTitle,
      body,
      confirmLabel: words.restartServer,
      pendingLabel: words.restarting,
      tone: 'default',
      failed: words.couldNotRestart,
      act,
    })
  }
  const openLog = () =>
    run({
      key: 'log',
      failed: words.couldNotOpenLog,
      act: async () => ({ ok: await window.api.studioServerOpenLog(), message: words.noLogYet }),
    })

  if (!status && !error) return null
  return (
    <section className="space-y-3 pt-2">
      <SettingsSectionTitle>{words.studioServer}</SettingsSectionTitle>
      <SettingCard>
        {status ? (
          <SettingsRow
            label={info ? words.runningFor(uptimeWords(info.uptimeMs)) : PHASE_WORDS[status.phase]}
            help={
              <>
                {details.error ? (
                  <span title={details.error.detail}>{words.noDetails(details.error.text)}</span>
                ) : (
                  status.reason
                )}
                <Disclosure open={open && info !== undefined}>
                  {info ? words.processDetails(info.pid, info.rssMb, status.restarts) : null}
                </Disclosure>
              </>
            }
          >
            <span className="flex items-center gap-2">
              {info ? (
                <GhostButton onClick={() => setOpen(!open)} aria-expanded={open}>
                  {words.details}
                </GhostButton>
              ) : null}
              <GhostButton onClick={() => void openLog()} busy={busy('log')} disabled={busy('log')}>
                {words.openLog}
              </GhostButton>
              {offersRetry(status) ? (
                // The same Retry the toast offers, so dismissing it loses nothing.
                <GhostButton
                  onClick={() =>
                    void run({ key: 'retry', failed: words.couldNotStart, act: () => window.api.studioServerRetry() })
                  }
                  busy={busy('retry')}
                >
                  {copy.actions.tryAgain}
                </GhostButton>
              ) : (
                <GhostButton onClick={restart} busy={busy('restart')} disabled={!running || busy('restart')}>
                  {busy('restart') ? words.restarting : words.restartServer}
                </GhostButton>
              )}
            </span>
          </SettingsRow>
        ) : error ? (
          <UnreadableRow label={words.studioServer} error={error} reading={reading} onRetry={retry} />
        ) : null}
      </SettingCard>
    </section>
  )
}
