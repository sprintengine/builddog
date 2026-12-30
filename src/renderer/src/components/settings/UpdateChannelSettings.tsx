import React from 'react'
import type { AppUpdateCheckResult, AppUpdateTrack } from '../../../../shared/electron-api'
import { policyUpdates } from '../../../../shared/policy/policy-limits'
import { useManagedPolicy } from '../../studio/managedPolicy'
import { SegmentedControl } from '../ui'
import { ManagedByLine } from './ManagedByLine'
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
    // Main refuses a channel while an update is being installed, and keeps the one that it follows.
    return readChannel()
  })
  // The organisation's managed policy may allow only the stable channel.
  const managed = useManagedPolicy()
  const stableOnly = managed && !policyUpdates(managed.policy).allowNightly ? managed : null

  if (!channel) return unreadable
  const help = stableOnly ? (
    <ManagedByLine managed={stableOnly}>
      {copy.main.updateService.nightlyOffByPolicy(stableOnly.organization)}
    </ManagedByLine>
  ) : (
    UPDATE_CHANNEL_HELP[channel]
  )
  return (
    <SettingsRow label={label} help={help} helpId={help ? HELP_ID : undefined}>
      <SegmentedControl<AppUpdateTrack>
        ariaLabel={label}
        ariaDescribedBy={help ? HELP_ID : undefined}
        items={[
          { value: 'stable', label: copy.settings.updateChannelSettings.stable, disabled: pending },
          {
            value: 'nightly',
            label: copy.settings.updateChannelSettings.nightly,
            disabled: pending || stableOnly !== null,
          },
        ]}
        value={stableOnly ? 'stable' : channel}
        onChange={(next) => {
          if (next !== channel) change(next)
        }}
      />
    </SettingsRow>
  )
}
