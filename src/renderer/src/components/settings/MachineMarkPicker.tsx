import React from 'react'

import {
  MACHINE_COLOUR_LABELS,
  MACHINE_COLOURS,
  MACHINE_KIND_LABELS,
  MACHINE_KINDS,
  defaultMachineColour,
  defaultMachineKind,
  machineIdOf,
  machineNameOf,
  type MachineColour,
  type MachineIdentity,
  type MachineKind,
  type MachineRef,
} from '../../../../shared/machine-identity'
import { useMachineIdentity } from '../../hooks/useMachineIdentity'
import { MachineNameField } from '../remote/MachineNameField'
import { useWorkspaceStore } from '../../store/workspaceStore'
import {
  EditChangelistGlyph,
  IconButton,
  LinkButton,
  MACHINE_COLOUR_FILL,
  MachineGlyph,
  MachineKindGlyph,
  Popover,
  Tooltip,
} from '../ui'
import { copy } from '../../../../shared/copy'

// Settings › Machines: a machine's name, kind and colour (owner ruling 2026-10-04).
// The name is a field above the two pickers; a machine that goes by a chosen
// name shows its own under the field, so a person can still tell which it is.
// Every machine row but this computer's carries its mark in the leading slot,
// and the mark itself opens the two pickers — the nine kinds drawn as
// themselves, and the eight colours as swatches — with a way back to the
// defaults once either was changed. A small pencil on the mark shows while the
// row is hovered or holds the keyboard's focus; a text button beside
// the name took the width that the name needed in a narrow window (owner,
// 2026-12-18). A pick writes at once; the mark on the row, and every other
// mark of that machine in the window, follows.

/** The words under a machine's name: what it is, and whether that was picked for you. */
export function machineMarkWords(identity: MachineIdentity): string {
  return copy.settings.machineMarkPicker.machineMarkWords(
    MACHINE_KIND_LABELS[identity.kind],
    MACHINE_COLOUR_LABELS[identity.colour].toLowerCase(),
    identity.overridden,
  )
}

/** A machine's mark for a settings row's leading slot: its glyph, in its colour, at the slot's size. */
export function MachineRowMark({ machine }: { machine: MachineRef }): React.JSX.Element | null {
  const identity = useMachineIdentity(machine)
  return identity ? <MachineGlyph identity={identity} className="size-icon-lg" /> : null
}

export function MachineMarkPicker({
  machine,
  name,
  children,
}: {
  machine: MachineRef
  /** The machine's own name: its host name or its label, never the one the person gave it. */
  name: string
  /** The mark that the row shows, which becomes the button that opens the pickers. */
  children: React.ReactNode
}): React.JSX.Element | null {
  const identity = useMachineIdentity(machine)
  const setMachineMark = useWorkspaceStore((s) => s.setMachineMark)
  const [open, setOpen] = React.useState(false)
  const id = machineIdOf(machine)
  const defaultKind = defaultMachineKind(machine)
  // A place that a paired desktop carries this one to wears that desktop's
  // mark, so changing it here would change the desktop's. It is named there.
  const carried = machine.kind === 'paired' && machine.carried === true
  if (!identity || !id || !defaultKind || carried) return <>{children}</>
  // A pick that lands back on a default is stored as no override at all, so a
  // later change to the defaults reaches this machine again. The name the
  // person gave the machine is kept as it is.
  const write = (kind: MachineKind, colour: MachineColour): void => {
    const mark = {
      ...(kind !== defaultKind ? { kind } : {}),
      ...(colour !== defaultMachineColour(id) ? { colour } : {}),
      ...(identity.name ? { name: identity.name } : {}),
    }
    setMachineMark(id, mark.kind || mark.colour || mark.name ? mark : null)
  }
  const shownName = machineNameOf(identity, name)
  return (
    // The row opens its detail on a click anywhere in it, and React carries a
    // click inside the pickers (drawn in a portal) up through this tree too,
    // so neither the mark nor the pickers reach the row.
    <span className="inline-flex" onClick={(event) => event.stopPropagation()}>
      <Popover
        open={open}
        onOpenChange={setOpen}
        ariaLabel={copy.settings.machineMarkPicker.kindAndColourFor(shownName)}
        popupRole="dialog"
        placement="bottom-start"
        surfaceClassName="w-[300px] p-3"
        renderTrigger={({ ref, triggerProps, togglePopover }) => (
          <Tooltip content={copy.settings.machineMarkPicker.renameOrChangeItsMark} wrapperClassName="inline-flex">
            <IconButton
              ref={ref as React.Ref<HTMLButtonElement>}
              // The mark's own 22px, padded out to the hit-target floor.
              size="2xs"
              onClick={togglePopover}
              aria-label={copy.settings.machineMarkPicker.changeTheMarkFor(shownName)}
              {...triggerProps}
              className="group/mark relative"
            >
              {children}
              {/* The pencil, docked on the mark's lower corner on a disc of
                  the row's own ground. It shows while the row is hovered or
                  holds the keyboard's focus, and while the pickers are open.
                  The button's name says what it does, so the pencil is hidden
                  from a screen reader. */}
              <span
                aria-hidden="true"
                data-machine-mark-edit="true"
                className={[
                  'absolute -bottom-1 -right-1 grid size-icon-sm place-items-center rounded-full',
                  'border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface-raised)] text-[color:var(--text-default)]',
                  'transition-opacity duration-[var(--motion-fast)] motion-reduce:transition-none',
                  open
                    ? 'opacity-100'
                    : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 group-focus-visible/mark:opacity-100',
                ].join(' ')}
              >
                <EditChangelistGlyph className="icon-xs" />
              </span>
            </IconButton>
          </Tooltip>
        )}
      >
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <MachineNameField machine={machine} ownName={name} resting="empty" />
            {identity.name ? (
              <span className="truncate text-meta text-[color:var(--text-muted)]" data-machine-own-name="true">
                {name}
              </span>
            ) : null}
          </div>
          <PickerGroup
            label={copy.settings.machineMarkPicker.kind}
            ariaLabel={copy.settings.machineMarkPicker.kindFor(shownName)}
          >
            {MACHINE_KINDS.map((kind) => (
              <IconButton
                key={kind}
                size="md"
                role="radio"
                aria-checked={identity.kind === kind}
                aria-pressed={undefined}
                pressed={identity.kind === kind}
                aria-label={MACHINE_KIND_LABELS[kind]}
                tabIndex={identity.kind === kind ? 0 : -1}
                data-machine-kind-choice={kind}
                onClick={() => write(kind, identity.colour)}
              >
                <MachineKindGlyph kind={kind} className="icon-sm" />
              </IconButton>
            ))}
          </PickerGroup>
          <PickerGroup
            label={copy.settings.machineMarkPicker.colour}
            ariaLabel={copy.settings.machineMarkPicker.colourFor(shownName)}
          >
            {MACHINE_COLOURS.map((colour) => (
              <IconButton
                key={colour}
                size="md"
                role="radio"
                aria-checked={identity.colour === colour}
                aria-pressed={undefined}
                pressed={identity.colour === colour}
                aria-label={MACHINE_COLOUR_LABELS[colour]}
                tabIndex={identity.colour === colour ? 0 : -1}
                data-machine-colour-choice={colour}
                onClick={() => write(identity.kind, colour)}
              >
                {/* A swatch, square on the chip radius: a colour sample, never
                  a disc (the app draws no status dots). */}
                <span aria-hidden="true" className={`size-icon-sm rounded-xs ${MACHINE_COLOUR_FILL[colour]}`} />
              </IconButton>
            ))}
          </PickerGroup>
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-meta text-[color:var(--text-muted)]">
              <MachineGlyph identity={identity} />
              {machineMarkWords(identity)}
            </span>
            {identity.overridden || identity.name ? (
              <LinkButton onClick={() => setMachineMark(id, null)}>
                {copy.settings.machineMarkPicker.useTheDefaults}
              </LinkButton>
            ) : null}
          </div>
        </div>
      </Popover>
    </span>
  )
}

/**
 * A labelled radio group whose arrow keys move the choice, the way a radio
 * group answers them: the focus and the pick move together, and the group is
 * one tab stop (the checked choice).
 */
function PickerGroup({
  label,
  ariaLabel,
  children,
}: {
  label: string
  ariaLabel: string
  children: React.ReactNode
}): React.JSX.Element {
  const labelId = React.useId()
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const step =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? -1
          : 0
    if (step === 0) return
    const radios = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]'))
    const at = radios.findIndex((radio) => radio === document.activeElement)
    if (at < 0) return
    event.preventDefault()
    const next = radios[(at + step + radios.length) % radios.length]!
    next.focus()
    next.click()
  }
  return (
    <div className="flex flex-col gap-1">
      {/* Named for a screen reader only: the glyphs and the swatches say what each group is. */}
      <span id={labelId} className="sr-only">
        {label}
      </span>
      <div
        role="radiogroup"
        aria-label={ariaLabel}
        aria-describedby={labelId}
        className="flex flex-wrap gap-0.5"
        onKeyDown={onKeyDown}
      >
        {children}
      </div>
    </div>
  )
}
