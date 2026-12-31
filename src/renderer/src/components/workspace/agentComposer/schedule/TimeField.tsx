import React from 'react'

import { CloseIconButton, Input } from '../../../ui'
import { formatScheduleTime, parseScheduleTime, type ScheduleTime } from '../../../../../../shared/schedule-editor'
import { isImeKey } from '../../../../utils/imeKey'
import { copy } from '../../../../../../shared/copy'

/**
 * One time of day, typed: "9", "9:30", "9pm", "21:00". Read on Enter or when
 * focus leaves; one that does not read goes back to what it was. A bare hour
 * keeps the AM/PM the field already had.
 */
export function TimeField({
  time,
  removable = false,
  disabled = false,
  invalid = false,
  ariaLabel,
  resetKey,
  onChange,
  onRemove,
}: {
  time: ScheduleTime
  removable?: boolean
  disabled?: boolean
  invalid?: boolean
  /** Its name, when "Time of day" alone would not say which time it is. */
  ariaLabel?: string
  /**
   * Changed by a host after each commit, so the field drops what was typed and
   * shows the time that was accepted, even when the host refused the change or
   * brought it inside its bounds to the same time as before.
   */
  resetKey?: number
  onChange: (time: ScheduleTime) => void
  onRemove?: () => void
}) {
  const shown = formatScheduleTime(time)
  const [text, setText] = React.useState(`${shown.clock} ${shown.meridiem}`)
  React.useEffect(() => setText(`${shown.clock} ${shown.meridiem}`), [shown.clock, shown.meridiem, resetKey])
  const commit = () => {
    const read = parseScheduleTime(text, shown.meridiem)
    if (read === null || read === time) setText(`${shown.clock} ${shown.meridiem}`)
    else onChange(read)
  }
  return (
    <span className="inline-flex items-center">
      <Input
        size="sm"
        fullWidth={false}
        value={text}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        onChange={(event) => setText(event.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (isImeKey(event)) return
          if (event.key === 'Enter') {
            event.preventDefault()
            commit()
          }
        }}
        aria-label={ariaLabel ?? copy.workspace.agentComposer.schedule.timeField.timeOfDay}
        className="w-[10ch] tabular-nums"
      />
      {removable && onRemove ? (
        <CloseIconButton
          size="xs"
          aria-label={copy.workspace.agentComposer.schedule.timeField.remove(shown.clock, shown.meridiem)}
          onClick={onRemove}
        />
      ) : null}
    </span>
  )
}
