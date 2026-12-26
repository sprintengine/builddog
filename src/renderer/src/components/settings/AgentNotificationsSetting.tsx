import type { AgentNotificationMode } from '../../../../shared/agent-notifications'
import { SegmentedControl } from '../ui'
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
  const { value: mode, change } = useMainOwnedSetting<AgentNotificationMode | null>(
    window.api?.getAgentNotifications,
    (next) => window.api.setAgentNotifications(next!),
  )
  if (!mode) return null
  return (
    <>
      <SettingsRow label={copy.settings.agentNotificationsSetting.notifyWhenAChatFinishes}>
        <SegmentedControl<AgentNotificationMode>
          ariaLabel={copy.settings.agentNotificationsSetting.notifyWhenAChatFinishes}
          items={ITEMS}
          value={mode}
          onChange={change}
        />
      </SettingsRow>
      {/* With no banners at all there is nothing for it to leave out. */}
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
