import React, { useRef } from 'react'

import { CloseGlyph, SearchGlyph } from './CommonGlyphs'
import { FOCUS_RING_CLASS, FOCUS_RING_WITHIN_INPUT_CLASS } from './tokens'
import { isImeKey } from '../../utils/imeKey'
import { copy } from '../../../../shared/copy'

// InboxSearchInput — the 28 px search input used at the top of inbox-style
// list panes. Owns the 5 px radius, hairline border, magnifier glyph, and
// the trailing clear affordance. Callers own value/onChange and the
// accessible label so the same chrome can serve any "search this list" use.

type InboxSearchInputProps = {
  value: string
  onChange: (next: string) => void
  ariaLabel: string
  placeholder?: string
  autoFocus?: boolean
  /**
   * The id of the list this field filters. A filter and its results are two
   * separate stops for a screen reader, and without the link the field is just a
   * text box that happens to sit above something.
   *
   * This is NOT the combobox contract: a combobox owns the list it opens and
   * names the highlighted row through `aria-activedescendant`. Pass this where
   * the list is a peer — permanently rendered, its own tab stop, running its own
   * cursor — and reach for `ui/Combobox` where it is not.
   */
  controlsId?: string
  /**
   * The field is a sliding menu page's search: the page focuses it when it
   * slides in (`data-sliding-menu-autofocus`), rather than `autoFocus`, which
   * would scroll the sliding track as it moves.
   */
  slidingMenuAutofocus?: boolean
  /**
   * A control at the field's right end that narrows the same list, such as a
   * FilterMenu's glyph. It sits inside the border, after the clear button, so
   * the search and its filters read as one field.
   */
  trailing?: React.ReactNode
  /** `md` where the field stands on its own over a list, as in the first run. */
  size?: 'sm' | 'md'
  inputRef?: React.RefObject<HTMLInputElement | null>
  /**
   * What the list beside it needs of the field itself: a combobox's role and
   * highlighted row, the arrow keys that move it, a mark for a test to find.
   * `onKeyDown` goes first, and what it handled is not handled again here.
   */
  inputProps?: Omit<React.ComponentPropsWithoutRef<'input'>, 'value' | 'onChange' | 'type'> & {
    [data: `data-${string}`]: string | undefined
  }
}

export function InboxSearchInput({
  value,
  onChange,
  ariaLabel,
  placeholder,
  autoFocus = false,
  controlsId,
  slidingMenuAutofocus = false,
  trailing,
  size = 'sm',
  inputRef,
  inputProps,
}: InboxSearchInputProps) {
  const own = useRef<HTMLInputElement>(null)
  const field = inputRef ?? own
  return (
    <div
      className={[
        // `h-control-sm` (30px). This shipped at `h-7` = 28px, which is not a step
        // on the control ramp at all (26/30/34).
        size === 'md' ? 'h-control-md' : 'h-control-sm',
        'flex min-w-0 flex-1 items-center gap-1.5 rounded-sm border border-[color:var(--border-default)]',
        // `--bg-field`, not the raised tone directly: identical on an opaque
        // window, translucent under glass so a field sitting in the chrome is made
        // of the same material as the bar around it (assets/index.css).
        'bg-[color:var(--bg-field)] px-2 text-meta',
        // The field is a composite: the input is the tab stop, but the border
        // box a user sees is this wrapper, so the wrapper draws the indicator.
        // Same treatment as every other control, different trigger — the
        // rationale for keying it to the input's own focus rather than
        // `focus-within` is on the constant.
        FOCUS_RING_WITHIN_INPUT_CLASS,
      ].join(' ')}
    >
      <SearchGlyph className="icon-xs shrink-0 text-[color:var(--text-muted)]" />
      <input
        {...inputProps}
        ref={field}
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label={ariaLabel}
        aria-controls={controlsId ?? inputProps?.['aria-controls']}
        placeholder={placeholder}
        autoFocus={autoFocus}
        // Escape with text clears it and consumes the event, so an ancestor
        // keyed off defaultPrevented (a hosting dialog) never also closes on
        // the same press. Chromium's native search-clear does the clearing but
        // leaves the event unconsumed — this makes both halves deterministic.
        onKeyDown={(event) => {
          inputProps?.onKeyDown?.(event)
          if (event.defaultPrevented) return
          if (event.key !== 'Escape' || value === '' || isImeKey(event)) return
          event.preventDefault()
          onChange('')
        }}
        data-menu-autofocus={autoFocus ? 'true' : undefined}
        data-sliding-menu-autofocus={slidingMenuAutofocus ? 'true' : undefined}
        // Suppress Chromium's native search clear button so it doesn't double
        // up with the styled clear affordance below (two X's in the field).
        className="min-w-0 flex-1 bg-transparent text-[color:var(--text-default)] outline-none [&::-webkit-search-cancel-button]:hidden"
      />
      {value ? (
        <button
          type="button"
          // The cross goes as it is pressed, so the caret goes back to the field.
          onClick={() => {
            onChange('')
            field.current?.focus()
          }}
          aria-label={copy.ui.inboxSearchInput.clearSearch}
          // 24px hit target with the 10px glyph unchanged: the padding is
          // transparent and pulled back into the field's own right padding so
          // the drawn cross stays where it was.
          className={`${trailing ? '' : '-mr-1.5'} flex h-6 w-6 shrink-0 items-center justify-center rounded text-[color:var(--text-muted)] hover:text-[color:var(--text-strong)] ${FOCUS_RING_CLASS}`}
        >
          <CloseGlyph className="icon-xs shrink-0" />
        </button>
      ) : null}
      {trailing ? <span className="-mr-1.5 flex shrink-0 items-center">{trailing}</span> : null}
    </div>
  )
}
