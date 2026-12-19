import React from 'react'

import type { MachineRef } from '../../../../../shared/machine-identity'
import {
  environmentKey,
  environmentOnThisComputer,
  environmentRouteOf,
  type EnvironmentEntry,
} from '../../../../../shared/environments'
import { useMachineIdentity, useMachineName, useMachineNamer } from '../../../hooks/useMachineIdentity'
import {
  ChipButton,
  MachineGlyph,
  MachineKindGlyph,
  MENU_LIST_CLASS,
  MenuOption,
  Popover,
  SlidingMenu,
  SlidingMenuRow,
  focusSlidingMenu,
  type PopoverTriggerArgs,
  type SlidingMenuPage,
} from '../../ui'
import { ChipCaretGlyph } from './agentSpawnShared'
import type { MachineAvailability } from './newChatMachines'
import { copy as appCopy } from '../../../../../shared/copy'

/**
 * A machine's mark in a menu row's leading slot. This computer has no colour of
 * its own here, so its row shows a plain monitor in the muted ink, as its row in
 * Settings › Machines does (owner, 2026-12-18).
 */
export function MachineSlot({ machine, className = 'icon-xs shrink-0' }: { machine: MachineRef; className?: string }) {
  const identity = useMachineIdentity(machine)
  return identity ? (
    <MachineGlyph identity={identity} className={className} />
  ) : (
    <span aria-hidden="true" className="inline-flex shrink-0 text-[color:var(--text-muted)]">
      <MachineKindGlyph kind="desktop" className={className} />
    </span>
  )
}

/** The trigger's mark: the picked machine's, and nothing for this computer. */
function TriggerMachineMark({ machine }: { machine: MachineRef }) {
  const identity = useMachineIdentity(machine)
  return identity ? <MachineGlyph identity={identity} /> : null
}

/**
 * The machine a scheduled agent runs on, as a line and not a choice: one
 * being edited stays on the machine it was saved on. Drawn as the trigger is,
 * its mark and its name, so the strip reads the same.
 */
export function FixedMachineLine({ machineName, machine }: { machineName: string; machine: MachineRef | null }) {
  const name = useMachineName(machine, machineName)
  return (
    <span
      data-machine-line="true"
      className="inline-flex h-control-xs min-w-0 items-center gap-1.5 px-2 text-meta text-[color:var(--text-subtle)]"
    >
      {machine ? <TriggerMachineMark machine={machine} /> : null}
      <span className="min-w-0 truncate">{name}</span>
    </span>
  )
}

/** The page id of a machine's folders, under the machine chip's first page. */
const machinePageId = (route: string): string => `machine:${route}`

/**
 * The machine dropdown, on the sliding menu (owner ruling 2026-12-03): one
 * list of environments, whatever kind of machine each is. This computer leads
 * it and is the default; its WSL distributions follow it (owner decision
 * 2026-09-24), then every other machine straight after with no heading over
 * them (owner, 2026-12-05), alphabetically, each wearing its own mark (owner
 * ruling 2026-10-04): an order that never moves with reachability. One dropdown: the owner rejected a
 * separate Local/Remote switch as redundant. With nothing on this computer but
 * itself, its row is the "This device" it always was.
 *
 * A machine on this computer is one click: its folders are this disk's, which
 * the project chip already lists. Another machine slides to the folders on it
 * (`folders`), with a field to type one, so the machine and where on it are
 * picked together rather than in a second step on the strip.
 *
 * Without `folders`, every machine is one click (Settings ▸ Extensions, which
 * picks only the machine).
 *
 * A row that cannot be picked now (`reasonOf`: not answering, refused this
 * computer, a Studio this app cannot speak to, a folder it cannot open) stays
 * in the list, dimmed, with the reason as its second line.
 */
export function MachineScopePicker({
  environments,
  selectedRoute,
  onSelect,
  reasonOf,
  availability,
  onOpen,
  projectName,
  folders,
  folderPage,
  ariaLabel = appCopy.workspace.agentComposer.machineScopePicker.machineThisChatRunsOn,
}: {
  /** Every machine to offer, in `orderEnvironmentsForPicking` order. */
  environments: readonly EnvironmentEntry[]
  /** The picked machine's route (`environmentRouteOf`). */
  selectedRoute: string
  onSelect: (environment: EnvironmentEntry) => void
  /** Why a machine cannot be picked right now, or null. */
  reasonOf?: (environment: EnvironmentEntry) => string | null
  /** Whether each machine holds the project in hand; `none` lists it plainly. */
  availability?: (environment: EnvironmentEntry) => MachineAvailability
  onOpen?: () => void
  /** The project in hand, named in the rows' lines. */
  projectName?: string | null
  /**
   * Another machine's page: where on it the chat runs. `close` closes the
   * menu, for the pick that ends it.
   */
  folders?: (environment: EnvironmentEntry, close: () => void) => React.ReactNode
  /** A page that a machine's folders slide on to (its Import from Git and New project), or null for an id that is not one. */
  folderPage?: (environment: EnvironmentEntry, id: string, close: () => void) => SlidingMenuPage | null
  /** What the menu is for, in words: the machine a chat runs on, unless said. */
  ariaLabel?: string
}) {
  const [open, setOpen] = React.useState(false)
  // The popover's own close, which hands focus back to the trigger: a pick
  // unmounts the row that had it.
  const closeRef = React.useRef<PopoverTriggerArgs['closePopover'] | null>(null)
  const close = React.useCallback(() => closeRef.current?.(), [])
  const here = environments.filter(environmentOnThisComputer)
  const away = environments.filter((environment) => !environmentOnThisComputer(environment))
  const selected = environments.find((environment) => environmentRouteOf(environment) === selectedRoute) ?? null
  const nameMachine = useMachineNamer()
  // With nothing else on this computer, this machine is the plain "This device".
  // Any other goes by the name the person gave it, else its own.
  const nameOf = (environment: EnvironmentEntry): string =>
    here.length <= 1 && environmentRouteOf(environment) === 'local'
      ? appCopy.workspace.agentComposer.machineScopePicker.thisDevice
      : nameMachine(environment.machine, environment.displayName)
  const row = (environment: EnvironmentEntry) => {
    const route = environmentRouteOf(environment)
    const reason = reasonOf?.(environment) ?? null
    const state = availability?.(environment) ?? { state: 'none' as const }
    // A machine without the project in hand slides to its folders all the
    // same: a folder picked there is the answer the one-click row could not give.
    const slides = folders !== undefined && !environmentOnThisComputer(environment)
    const refused = Boolean(reason) || state.state === 'unreachable'
    const pickable = !refused && (slides || state.state !== 'lacks')
    const isSelected = route === selectedRoute
    // With a project in hand the row says whether the machine has it: a
    // copy's name when it does, the reason when it does not (dimmed, kept in
    // the list: the menu spec's rule for a row that cannot be chosen).
    const hint =
      reason ??
      (state.state === 'has'
        ? appCopy.workspace.agentComposer.machineScopePicker.hasTheProject(projectName, state.workspace.folderPath)
        : state.state === 'lacks' || state.state === 'unreachable'
          ? state.reason
          : state.state === 'loading'
            ? appCopy.workspace.agentComposer.machineScopePicker.askingWhatItHolds
            : null)
    if (slides && pickable) {
      return (
        <SlidingMenuRow
          key={environmentKey(environment)}
          to={machinePageId(route)}
          checked={isSelected}
          data-machine-option="true"
          data-machine-route={route}
          data-machine-availability={state.state}
          icon={<MachineSlot machine={environment.machine} />}
        >
          <span className="block truncate">{nameOf(environment)}</span>
          {hint ? (
            <span className="block truncate text-micro leading-snug text-[color:var(--text-subtle)]">{hint}</span>
          ) : null}
        </SlidingMenuRow>
      )
    }
    return (
      <MenuOption
        key={environmentKey(environment)}
        role="menuitemradio"
        selected={isSelected}
        stacked={Boolean(hint)}
        disabled={!pickable}
        data-menu-item="true"
        data-machine-option="true"
        data-machine-route={route}
        data-machine-availability={state.state}
        tabIndex={-1}
        onClick={() => {
          if (!pickable) return
          onSelect(environment)
          close()
        }}
        icon={<MachineSlot machine={environment.machine} className={`icon-xs shrink-0${hint ? ' mt-0.5' : ''}`} />}
      >
        <span className={hint ? 'block truncate text-body font-medium' : 'block truncate'}>{nameOf(environment)}</span>
        {hint ? <span className="block text-meta leading-snug text-[color:var(--text-subtle)]">{hint}</span> : null}
      </MenuOption>
    )
  }
  const page = (id: string): SlidingMenuPage | null => {
    const environment = away.find((entry) => machinePageId(environmentRouteOf(entry)) === id)
    if (!folders) return null
    if (!environment) {
      for (const entry of away) {
        const deeper = folderPage?.(entry, id, close)
        if (deeper) return deeper
      }
      return null
    }
    return {
      title: nameOf(environment),
      icon: <MachineSlot machine={environment.machine} className="icon-sm shrink-0" />,
      content: folders(environment, close),
    }
  }
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) onOpen?.()
      }}
      ariaLabel={ariaLabel}
      popupRole="menu"
      placement="bottom-start"
      surfaceClassName={`w-[300px] max-w-[calc(100vw-16px)] ${MENU_LIST_CLASS}`}
      onOpenAutoFocus={focusMachineMenu}
      renderTrigger={({ ref, triggerProps, togglePopover, closePopover }) => {
        closeRef.current = closePopover
        return (
          // The kit's quiet chip, the context strip's control (owner ruling
          // 2026-10-04): the machine's own mark, its name and the caret.
          <ChipButton ref={ref} variant="raised" onClick={togglePopover} data-machine-trigger="true" {...triggerProps}>
            <TriggerMachineMark machine={selected?.machine ?? { kind: 'local' }} />
            {selected ? nameOf(selected) : appCopy.workspace.agentComposer.machineScopePicker.thisDevice}
            <ChipCaretGlyph />
          </ChipButton>
        )
      }}
    >
      <SlidingMenu
        root={
          <>
            {/* No heading over the list: the rows are plainly machines, and each
                wears its own mark (owner, 2026-12-05 and 2026-12-18). */}
            {here.map(row)}
            {away.map(row)}
          </>
        }
        page={page}
      />
    </Popover>
  )
}

/**
 * Focus the machine in force as the menu opens. The surface is still hidden
 * while it is first measured, and a hidden row takes no focus, so a miss is
 * tried again on the next frame, once it shows.
 */
function focusMachineMenu(surface: HTMLElement): void {
  focusSlidingMenu(surface)
  if (surface.contains(document.activeElement)) return
  requestAnimationFrame(() => {
    if (surface.isConnected && !surface.contains(document.activeElement)) focusSlidingMenu(surface)
  })
}
