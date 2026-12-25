import React from 'react'
import { Input, SettingRow, Switch } from '../ui'
import { isImeKey } from '../../utils/imeKey'

export { SettingCard } from '../ui'

/**
 * Whether the page renders under a surface bar that already names it. Inside
 * the door, the bar reads "Settings › <page>", so the page's own heading would
 * be a second big title stacked under the first. Null where Settings renders
 * without a bar (a bare panel, the tests), and the header draws itself.
 */
export const SettingsBarNamesPageContext = React.createContext(false)

/**
 * The page header every Settings tab opens with (2026-09-06): the tab's name
 * as the one heading. It carries no sentence under it, and no controls: what a
 * setting does is said once, on its row, and a page's controls sit in the page
 * beside the thing they act on (owner, 2026-12-17). The bar above a page is its
 * name and the window's own controls, never the page's buttons.
 *
 * Under a surface bar that already names the page (`SettingsBarNamesPageContext`),
 * the name is said once, in the bar, and the heading stays in the document for
 * a screen reader's outline.
 */
export function SettingsPageHeader({ title, id }: { title: React.ReactNode; id?: string }) {
  const barNamesPage = React.useContext(SettingsBarNamesPageContext)
  if (barNamesPage) {
    return (
      <h3 id={id} className="sr-only">
        {title}
      </h3>
    )
  }
  return (
    <div className="mb-5 flex min-h-control-md items-center">
      <h3 id={id} className="min-w-0 truncate text-title font-semibold text-[color:var(--text-strong)]">
        {title}
      </h3>
    </div>
  )
}

/**
 * Canonical settings section heading. One typographic treatment for every
 * section header across the Settings tabs: 14px semibold, sentence case,
 * flush-left, with an optional muted count next to the title and a trailing
 * action slot. Rendered as an h3: built-in tabs carry no page-level heading
 * (the rail orients), so a section title is the top heading in a tab body,
 * nesting directly under the Settings dialog's h2.
 *
 * Use this for in-tab section headers; do not hand-roll heading typography in a
 * settings tab — that is what drifted the sizes (12–14px) out of sync.
 */
export function SettingsSectionTitle({
  children,
  count,
  action,
  id,
  className,
}: {
  children: React.ReactNode
  count?: number
  action?: React.ReactNode
  id?: string
  className?: string
}) {
  return (
    <div className={`flex items-center justify-between gap-3 ${className ?? ''}`}>
      <div className="flex min-w-0 items-baseline gap-2">
        <h3 id={id} className="text-title font-semibold text-[color:var(--text-strong)]">
          {children}
        </h3>
        {count !== undefined ? (
          <span className="tabular-nums text-body text-[color:var(--text-muted)]">{count}</span>
        ) : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  )
}

/**
 * Canonical settings row: label and one line of help on the left, a compact
 * right-aligned control on the right. Switches, inputs, selects, and action
 * sets all take this grammar. Compose consecutive rows inside a `SettingCard`
 * — the card owns the hairlines between them.
 *
 * Controls passed as children stay sized to their content (240 px inputs,
 * intrinsic buttons) — never full-width. A control that needs the width takes
 * `stacked`.
 *
 * This is now a thin alias for the kit's `SettingRow`
 * (design-system/components/setting-row), kept because eleven files call it by
 * this name. New callers should reach for `SettingRow` directly.
 */
export const SettingsRow = SettingRow

/**
 * The switch row: the one shape for every boolean setting in the modal.
 */
export function SettingToggle({
  label,
  description,
  enabled,
  onChange,
  disabled,
  requirement,
}: {
  label: React.ReactNode
  description?: React.ReactNode
  enabled: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
  // A muted suffix on the label line naming an unmet prerequisite, e.g. "Needs
  // Git". When present the row is typically also `disabled`.
  requirement?: string
}) {
  const labelId = React.useId()
  const helpId = description ? `${labelId}-help` : undefined
  return (
    <SettingRow
      label={label}
      help={description}
      requirement={requirement}
      disabled={disabled}
      labelId={labelId}
      helpId={helpId}
    >
      <Switch
        checked={enabled}
        onChange={onChange}
        disabled={disabled}
        ariaLabelledBy={labelId}
        ariaDescribedBy={helpId}
      />
    </SettingRow>
  )
}

/**
 * A whole number in a settings row. What is typed is held here, so that a
 * half-typed or empty value isn't clamped out from under the person, and is
 * kept on leaving the field or Enter: an out-of-range one as the nearest in
 * range, and a blank one as what was kept before. `ariaLabel` names a field
 * that no row label points at.
 */
export function CommittedNumberInput({
  id,
  ariaLabel,
  min,
  max,
  value,
  onCommit,
}: {
  id: string
  ariaLabel?: string
  min: number
  max: number
  value: number
  onCommit: (value: number) => void
}) {
  const [draft, setDraft] = React.useState(String(value))
  React.useEffect(() => setDraft(String(value)), [value])
  const commit = () => {
    // `Number('')` is 0, which would clamp to the floor.
    const parsed = draft.trim() === '' ? NaN : Number(draft)
    const next = Number.isFinite(parsed) ? Math.max(min, Math.min(max, Math.round(parsed))) : value
    if (Number.isFinite(parsed)) onCommit(next)
    // Clamped to what is stored already, the write changes nothing, so the draft is put right here.
    setDraft(String(next))
  }
  return (
    <Input
      id={id}
      aria-label={ariaLabel}
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      step={1}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (isImeKey(event)) return
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
      size="md"
      fullWidth={false}
      className="w-20 text-right tabular-nums"
    />
  )
}
