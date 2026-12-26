import React from 'react'
import type { AppUpdateCheckResult, AppUpdateTrack } from '../../../../shared/electron-api'
import { SegmentedControl } from '../ui'
import { useMainOwnedSetting } from './MainOwnedSettingToggle'
import { SettingsRow } from './SettingsAtoms'
import { copy } from '../../../../shared/copy'

// The one warning a channel carries, shown while it is selected: moving to
// stable from a newer nightly installs an older build (`applyUpdaterChannel`).
// A build from before a change to the data folder runs on what that change
// left behind (docs/data-folder.md), and what it writes is not read when the
// newer build returns. Stable needs no sentence. Main owns the choice (it
// configures the updater before any window exists), so this row reads it from
// main and writes it back there rather than into appSettings.
const UPDATE_CHANNEL_HELP: Record<AppUpdateTrack, string | undefined> = {
  stable: undefined,
  nightly: copy.settings.updateChannelSettings.switchingBackToStable,
}

const HELP_ID = 'settings-update-channel-help'

const readChannel = async (): Promise<AppUpdateTrack> => (await window.api.updateGetChannel()).channel

export function UpdateChannelSettings({ onResult }: { onResult: (result: AppUpdateCheckResult) => void }) {
  const label = copy.settings.updateChannelSettings.updateChannel
  const {
    value: channel,
    pending,
    change,
    unreadable,
  } = useMainOwnedSetting<AppUpdateTrack>(label, readChannel, async (next) => {
    onResult(await window.api.updateSetChannel(next))
    return next
  })

  if (!channel) return unreadable
  return (
    <SettingsRow
      label={label}
      help={UPDATE_CHANNEL_HELP[channel]}
      helpId={UPDATE_CHANNEL_HELP[channel] ? HELP_ID : undefined}
    >
      <SegmentedControl<AppUpdateTrack>
        ariaLabel={label}
        ariaDescribedBy={UPDATE_CHANNEL_HELP[channel] ? HELP_ID : undefined}
        items={[
          { value: 'stable', label: copy.settings.updateChannelSettings.stable, disabled: pending },
          { value: 'nightly', label: copy.settings.updateChannelSettings.nightly, disabled: pending },
        ]}
        value={channel}
        onChange={(next) => {
          if (next !== channel) change(next)
        }}
      />
    </SettingsRow>
  )
}
