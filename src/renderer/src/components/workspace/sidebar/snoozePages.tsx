// The Snooze pages of a chat's menu and of the menu for several chats: the wake
// times on offer, and Custom, which slides to a day and a time.

import { DescribedMenuItem, MENU_DIVIDER_CLASS, SlidingMenuRow, type SlidingMenuPage } from '../../ui'
import { resolveSnoozePresets, type SnoozeAction, type SnoozePreset } from '../../../utils/workspaceSnooze'
import { SnoozeTimePage } from '../agentComposer/schedule/ScheduleMenu'
import { copy } from '../../../../../shared/copy'

export const SNOOZE_PAGE = 'snooze'
const SNOOZE_CUSTOM_PAGE = 'snooze:custom'

/** The snooze page with this id, or null for any other id. */
export function snoozePage(
  id: string,
  {
    title,
    tooltip,
    onSelect,
  }: { title: string; tooltip: (preset: SnoozePreset) => string; onSelect: (action: SnoozeAction) => void },
): SlidingMenuPage | null {
  const words = copy.utils.workspaceSnooze
  if (id === SNOOZE_CUSTOM_PAGE)
    return { title: words.customTime, content: <SnoozeTimePage onPick={(wakeAt) => onSelect(`snooze:${wakeAt}`)} /> }
  if (id !== SNOOZE_PAGE) return null
  return {
    title,
    // Resolved against the clock when the page is drawn, so the wake times on
    // its rows are the ones a click lands on; the click resolves them again.
    content: (
      <>
        {resolveSnoozePresets(Date.now()).map((preset) => (
          <DescribedMenuItem
            key={preset.id}
            hint={preset.whenLabel}
            tooltip={tooltip(preset)}
            onClick={() => onSelect(`snooze:${preset.id}`)}
          >
            {preset.label}
          </DescribedMenuItem>
        ))}
        <div className={MENU_DIVIDER_CLASS} role="separator" />
        <SlidingMenuRow to={SNOOZE_CUSTOM_PAGE} tooltip={words.pickADayAndTime} data-snooze-custom="true">
          {words.custom}
        </SlidingMenuRow>
      </>
    ),
  }
}
