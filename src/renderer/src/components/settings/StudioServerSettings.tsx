import { useEffect, useState } from 'react'

import type { StudioServerInfo, StudioServerStatus } from '../../../../shared/studio-server-status'
import { useStudioServerStatus } from '../studioServer/useStudioServerStatus'
import { uptimeWords } from '../studioServer/studioServerWords'
import { restartQuestionBody } from '../studioServer/restartQuestion'
import { offersRetry } from '../studioServer/studioServerToast'
import { useConversationSessions } from '../../hooks/conversationSessionsStore'
import { useTerminalSessions } from '../../hooks/useTerminalSessions'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { GhostButton, useConfirmDialog } from '../ui'
import { SettingCard, SettingsRow, SettingsSectionTitle } from './SettingsAtoms'
import { copy } from '../../../../shared/copy'

// Settings → Agents → Studio server: what the server, in its own process, is
// doing in words, with the actions a person takes on it.

const PHASE_WORDS: Record<StudioServerStatus['phase'], string> = {
  starting: copy.settings.studioServerSettings.starting,
  running: copy.settings.studioServerSettings.running,
  reconnecting: copy.settings.studioServerSettings.reconnecting,
  stopped: copy.settings.studioServerSettings.stopped,
  stopping: copy.settings.studioServerSettings.stopping,
}

export function StudioServerSettings() {
  const [status] = useStudioServerStatus()
  const confirmDialog = useConfirmDialog()
  const chats = useConversationSessions()
  const terminals = useTerminalSessions()
  const [info, setInfo] = useState<StudioServerInfo | null>(null)

  const running = status?.phase === 'running'
  const down = offersRetry(status)
  useEffect(() => {
    if (!running) {
      setInfo(null)
      return
    }
    let cancelled = false
    void window.api
      .studioServerInfo()
      .then((next) => {
        if (!cancelled) setInfo(next)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [running, status?.pid])

  // The restart ends every process the server runs, so it asks first while a
  // chat works, and names the chats. With none working there is nothing to lose.
  const restart = async () => {
    const body = restartQuestionBody(chats, terminals, useWorkspaceStore.getState().workspaces)
    if (body !== null) {
      const agreed = await confirmDialog.confirm({
        title: copy.settings.studioServerSettings.restartTitle,
        body,
        confirmLabel: copy.settings.studioServerSettings.restartServer,
      })
      if (!agreed) return
    }
    await window.api.studioServerRestart()
  }

  if (!status) return null
  return (
    <section className="space-y-3 pt-2">
      <SettingsSectionTitle>{copy.settings.studioServerSettings.studioServer}</SettingsSectionTitle>
      <SettingCard>
        <SettingsRow
          label={PHASE_WORDS[status.phase]}
          help={
            info
              ? copy.settings.studioServerSettings.processUp(
                  info.pid,
                  uptimeWords(info.uptimeMs),
                  info.rssMb,
                  status.restarts,
                )
              : status.reason
          }
        >
          <span className="flex items-center gap-2">
            <GhostButton onClick={() => void window.api.studioServerOpenLog()}>
              {copy.settings.studioServerSettings.openLog}
            </GhostButton>
            {down ? (
              // The same Retry the toast offers, so dismissing it loses nothing.
              <GhostButton onClick={() => void window.api.studioServerRetry()}>
                {copy.settings.studioServerSettings.retry}
              </GhostButton>
            ) : (
              <GhostButton onClick={() => void restart()} disabled={!running}>
                {copy.settings.studioServerSettings.restartServer}
              </GhostButton>
            )}
          </span>
        </SettingsRow>
      </SettingCard>
    </section>
  )
}
