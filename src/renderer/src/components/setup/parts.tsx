import React, { useRef } from 'react'

import { CardButton } from '../ui/CardButton'
import { CheckboxBox } from '../ui/Checkbox'
import { OutlineButton, PrimaryButton } from '../ui/Buttons'
import { InlineNotice } from '../ui/InlineNotice'
import { Meter } from '../ui/Meter'
import { Disclosure } from '../ui/Disclosure'
import { RowButton } from '../ui/RowButton'
import { RetryButton } from '../ui'

// The pieces that setup's steps are drawn with. Each one is a kit primitive
// (ui/) in setup's brand colours: the setup surface sets the app's colour
// variables to the brand's cream, ink and orange (assets/setup.css), so a
// primitive drawn inside it needs no colours of its own. A step should build
// from these, so that the steps look like one piece and no step has to style
// a card, a row or a choice by itself.

/** A box that holds rows, with a hairline between each. Cards stacked one after another keep a gap. */
export function SetupCard({ children }: { children: React.ReactNode }) {
  return <div className="setup-card">{children}</div>
}

type SetupRowProps = {
  /** A `SetupGlyphTile`, or an agent's own mark. */
  glyph?: React.ReactNode
  title: React.ReactNode
  /** One line under the title. Cut short with an ellipsis when it is too long. */
  description?: React.ReactNode
  /** Let the description run past one line, as one that says what went wrong must. */
  wrap?: boolean
  /** At the row's end: a `SetupSmallButton`, a `SetupTick`, a `SetupOk` or a `SetupProgressBar`. */
  trailing?: React.ReactNode
  /** Drawn under the row, inside the card: how an install goes, or the choices that a row opens. */
  below?: React.ReactNode
  /** Makes the whole row a button, as a row that ticks itself on and off is. */
  onClick?: () => void
  /** For a row that is a button and toggles: its state, for assistive technology. */
  checked?: boolean
}

/** One line of a card: a glyph, a title over a line of description, and whatever belongs at its end. */
export function SetupRow({
  glyph,
  title,
  description,
  wrap = false,
  trailing,
  below,
  onClick,
  checked,
}: SetupRowProps) {
  const content = (
    <>
      {glyph}
      <span className="setup-row-text">
        <span className="setup-row-title">{title}</span>
        {description ? (
          <span className={`setup-row-description${wrap ? ' whitespace-normal' : ''}`}>{description}</span>
        ) : null}
      </span>
      {trailing}
    </>
  )
  if (!onClick)
    return (
      <div className="setup-row-group">
        <div className="setup-row">{content}</div>
        <Disclosure open={Boolean(below)}>
          <div className="setup-row-below">{below}</div>
        </Disclosure>
      </div>
    )
  return (
    <RowButton
      density="bleed"
      className="setup-row"
      onClick={onClick}
      {...(checked === undefined ? {} : { role: 'checkbox', 'aria-checked': checked })}
    >
      {content}
    </RowButton>
  )
}

/** The tick at the end of a row that can be chosen. Only a picture: the row says its state. */
export function SetupTick({ checked }: { checked: boolean }) {
  return (
    <span className="setup-tick">
      <CheckboxBox checked={checked} />
    </span>
  )
}

export type SetupPickOption<V extends string> = {
  value: V
  title: string
  description?: string
  /** Drawn above the title, or after it in a brief choice: a small picture of what the choice does. */
  picture?: React.ReactNode
}

/**
 * A choice of two or three, side by side, one of them always picked. The
 * arrow keys move the pick, as they do in any group of radio buttons.
 */
export function SetupPick<V extends string>({
  ariaLabel,
  options,
  value,
  onChange,
  brief = false,
}: {
  ariaLabel: string
  options: readonly SetupPickOption<V>[]
  value: V
  onChange: (value: V) => void
  /**
   * Each answer is one line, and only the picked one's description shows,
   * under them all: for a step that asks more than one question, so that the
   * small setup window holds every one. The others' are read out with them.
   */
  brief?: boolean
}) {
  const group = useRef<HTMLDivElement>(null)
  const move = (event: React.KeyboardEvent, from: number) => {
    const step =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? -1
          : 0
    if (step === 0) return
    event.preventDefault()
    const next = (from + step + options.length) % options.length
    onChange(options[next].value)
    group.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus()
  }
  const answers = (
    <div ref={group} role="radiogroup" aria-label={ariaLabel} className="setup-pick" data-count={options.length}>
      {options.map((option, index) => {
        const picked = option.value === value
        return (
          <CardButton
            key={option.value}
            variant="bordered"
            selected={picked}
            role="radio"
            aria-checked={picked}
            aria-pressed={undefined}
            aria-description={brief ? option.description : undefined}
            tabIndex={picked ? 0 : -1}
            className="setup-option"
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => move(event, index)}
          >
            {brief ? null : option.picture}
            <span className="setup-row-title">{option.title}</span>
            {brief ? option.picture : null}
            {option.description && !brief ? <span className="setup-row-description">{option.description}</span> : null}
          </CardButton>
        )
      })}
    </div>
  )
  if (!brief) return answers
  return (
    <div className="setup-pick-brief">
      {answers}
      <p className="setup-row-description setup-pick-meaning" aria-hidden="true">
        {options.find((option) => option.value === value)?.description}
      </p>
    </div>
  )
}

/** The small button at the end of a row: Install, Set up, Pair. `quiet` draws only its outline. */
export function SetupSmallButton({
  quiet = false,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { quiet?: boolean; busy?: boolean }) {
  return quiet ? (
    <OutlineButton size="xs" {...props} />
  ) : (
    <PrimaryButton size="xs" {...props} className={`setup-ink ${props.className ?? ''}`} />
  )
}

/**
 * How far something that takes a while has got, such as an install. `null`
 * is work under way whose progress is not known, drawn as a track that pulses.
 */
export function SetupProgressBar({ value, label }: { value: number | null; label: string }) {
  return (
    <Meter
      value={value}
      ariaValueText={label}
      className={`setup-progress${value === null ? ' stacked-progress-pulse' : ''}`}
    />
  )
}

/** The square that holds a row's or a tile's glyph. */
export function SetupGlyphTile({
  tone = 'ink',
  children,
}: {
  /** `ink` is the dark tile, `brand` the orange one, `plain` a light tile with a hairline for another company's mark, `good` a finished one. */
  tone?: 'ink' | 'brand' | 'plain' | 'good'
  children: React.ReactNode
}) {
  return (
    <span className="setup-glyph-tile" data-tone={tone} aria-hidden="true">
      {children}
    </span>
  )
}

/** The tick that says something is done. */
export function SetupCheckGlyph() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={2.2} aria-hidden="true">
      <path d="M3 8.5l3.2 3.2L13 4.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** A computer, for Your machines and for each machine in it. */
export function SetupMachineGlyph() {
  return (
    <svg
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="2" y="3" width="14" height="9" rx="1.5" />
      <path d="M6.5 15.5h5M9 12v3.5" />
    </svg>
  )
}

/** A green tick that says something is done, with an optional word or two after it. */
export function SetupOk({ children }: { children?: React.ReactNode }) {
  return (
    <span className="setup-ok">
      <SetupCheckGlyph />
      {children}
    </span>
  )
}

/** A question that a group of choices answers, written as a whole sentence. */
export function SetupQuestion({ children }: { children: React.ReactNode }) {
  return <p className="setup-question">{children}</p>
}

/** A quiet sentence under the choices, for what a person should know before they go on. */
export function SetupNote({ children }: { children: React.ReactNode }) {
  return <p className="setup-note">{children}</p>
}

/**
 * Something that went wrong, with a way to try again where there is one. The
 * same notice as everywhere else in the app, so a failure never passes for one
 * of the quiet notes.
 */
export function SetupProblem({ children, onRetry }: { children: React.ReactNode; onRetry?: () => void }) {
  return (
    <InlineNotice
      tone="error"
      className="install-status"
      noAction="control-beside"
      action={onRetry ? <RetryButton onClick={onRetry} /> : null}
    >
      {children}
    </InlineNotice>
  )
}
