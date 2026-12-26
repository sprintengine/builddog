import { useState } from 'react'

import type { AgentNotificationMode } from '../../../../shared/agent-notifications'
import {
  MACOS_NOTIFICATION_SETTINGS_URL,
  WINDOWS_NOTIFICATION_SETTINGS_URL,
} from '../../../../shared/agent-notifications'
import { clientPlatform } from '../../clientCapabilities'
import { useAction } from '../actions/useAction'
import { GhostButton, OutlineButton, SegmentedControl } from '../ui'
import { MainOwnedSettingToggle, useMainOwnedSetting } from './MainOwnedSettingToggle'
import { SettingsRow } from './SettingsAtoms'
import { copy } from '../../../../shared/copy'

// Settings → General: the OS banner a chat raises when it finishes or waits on
// the person while they are in another app. Main owns the value and raises
// the banners (agent-notifications.ts), so it is read from main when the page
// opens and every write answers with what main now holds. A client with no
// banners of its own (a browser tab) shows nothing.

const ITEMS: Array<{ value: AgentNotificationMode; label: string }> = [
  { value: 'off', label: copy.settings.agentNotificationsSetting.off },
  { value: 'banner', label: copy.settings.agentNotificationsSetting.banner },
  { value: 'banner-sound', label: copy.settings.agentNotificationsSetting.bannerAndSound },
]

export function AgentNotificationsSetting() {
  const {
    value: mode,
    pending,
    change,
    unreadable,
  } = useMainOwnedSetting<AgentNotificationMode | null>(
    copy.settings.agentNotificationsSetting.notifyWhenAChatFinishes,
    window.api?.getAgentNotifications,
    (next) => window.api.setAgentNotifications(next!),
  )
  if (!mode) return unreadable
  return (
    <>
      <SettingsRow label={copy.settings.agentNotificationsSetting.notifyWhenAChatFinishes}>
        <SegmentedControl<AgentNotificationMode>
          ariaLabel={copy.settings.agentNotificationsSetting.notifyWhenAChatFinishes}
          items={ITEMS.map((item) => ({ ...item, disabled: pending }))}
          value={mode}
          onChange={change}
        />
      </SettingsRow>
      {/* With no banners at all there is nothing for it to leave out. */}
      {mode === 'off' ? null : <TryBannerRow />}
      {mode === 'off' ? null : (
        <MainOwnedSettingToggle
          label={copy.settings.agentNotificationsSetting.finishedTurns}
          description={copy.settings.agentNotificationsSetting.finishedTurnsHelp}
          read={window.api?.getFinishedTurnNotifications}
          write={(enabled) => window.api.setFinishedTurnNotifications(enabled)}
        />
      )}
    </>
  )
}

// The page each system keeps this app's permission on. Linux has no one page.
const SYSTEM_SETTINGS: Record<string, string | undefined> = {
  darwin: MACOS_NOTIFICATION_SETTINGS_URL,
  win32: WINDOWS_NOTIFICATION_SETTINGS_URL,
}

/**
 * Send one now. Whether the system lets a banner through is the system's to
 * say, and it does not tell the app when it holds one back, so the row says how
 * it went as far as main knows, and where to look when nothing appeared.
 */
function TryBannerRow() {
  const words = copy.settings.agentNotificationsSetting
  const action = useAction()
  const [sent, setSent] = useState<'shown' | 'blocked' | null>(null)
  const systemSettings = SYSTEM_SETTINGS[clientPlatform()]
  return (
    <SettingsRow
      label={words.tryIt}
      help={sent ? <span role="status">{sent === 'shown' ? words.sent : words.notShown}</span> : words.tryItHelp}
    >
      {sent && systemSettings ? (
        <GhostButton
          onClick={() =>
            void action.run({
              key: 'system',
              failed: words.couldNotOpenSystemSettings,
              act: () => window.api.openExternal(systemSettings),
            })
          }
        >
          {words.openSystemSettings}
        </GhostButton>
      ) : null}
      <OutlineButton
        busy={action.busy('test')}
        disabled={action.busy('test')}
        onClick={() =>
          void action.run({
            key: 'test',
            failed: words.couldNotSend,
            act: () => window.api.testAgentNotification(),
            done: (answer) => setSent(answer.shown ? 'shown' : 'blocked'),
          })
        }
      >
        {action.busy('test') ? words.sending : words.sendATest}
      </OutlineButton>
    </SettingsRow>
  )
}
