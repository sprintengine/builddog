import { Select, type SelectItem } from '../ui'
import { useMainOwnedSetting } from './MainOwnedSettingToggle'
import { SettingsRow } from './SettingsAtoms'
import { copy } from '../../../../shared/copy'

// Settings → Agents → Built-in browser: after how long a tab nobody uses, in a
// chat whose agent has not worked for as long, is closed. Main owns the value
// and closes the tabs (browser-tab-auto-close.ts); a client with no main of its
// own (a browser tab) shows nothing. Programs agents started are never closed
// this way; they are stopped by hand from Processes.

const CHOICES: readonly (number | null)[] = [4, 24, 72, 168, null]
const NEVER = 'never'

const valueOf = (hours: number | null): string => (hours === null ? NEVER : String(hours))

export function BrowserTabAutoCloseSetting() {
  const words = copy.settings.agentBrowserSettings
  const {
    value: hours,
    pending,
    change,
    unreadable,
  } = useMainOwnedSetting<number | null>(words.closeUnusedTabs, window.api?.getBrowserTabAutoClose, (next) =>
    window.api.setBrowserTabAutoClose!(next),
  )
  if (hours === undefined) return unreadable
  const items: SelectItem[] = CHOICES.map((choice) => ({
    value: valueOf(choice),
    label: choice === null ? words.never : words.afterHours(choice),
  }))
  return (
    <SettingsRow label={words.closeUnusedTabs}>
      <Select
        ariaLabel={words.closeUnusedTabsAfter}
        items={items}
        value={valueOf(hours)}
        disabled={pending}
        onChange={(value) => change(value === NEVER ? null : Number(value))}
      />
    </SettingsRow>
  )
}
