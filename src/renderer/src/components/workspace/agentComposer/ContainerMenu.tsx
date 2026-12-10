import React from 'react'

import type { MachineRef } from '../../../../../shared/machine-identity'
import type { SshEnvironmentSummary } from '../../../../../shared/ssh-environments'
import type { EnvironmentTarget } from '../../../studio/environmentStudio'
import {
  containerHostWords,
  NewContainerForm,
  thisComputerWords,
  type ContainerApi,
} from '../../settings/ContainerMachinesSection'
import { useSshMachines } from '../../settings/SshMachinesSection'
import { ComposerPlusGlyph, ContainerGlyph, MenuOption, SlidingMenuRow, type SlidingMenuPage } from '../../ui'
import { MENU_DIVIDER_CLASS } from '../../ui/menuClasses'
import { MachineSlot } from './MachineScopePicker'
import { copy } from '../../../../../shared/copy'

// New chat's "+" ▸ Container (owner ruling 2026-12-03, "one sliding menu
// everywhere"; docs/design/container-chats.md). A container is a machine, so
// this is one more way to pick the chat's machine: a page, "Where this chat
// runs", with the machine the chat is on outside a container, each container
// with the machine it runs on, and New container…, which slides to the three
// questions (where it runs, a name, a repository to clone) and picks the one
// it made. Only New chat has the row: a chat cannot change machine once it has
// started.
//
// The cube chip on the strip (`ContainerChip`) is drawn only once a container
// is picked, in the machine chip's place, and opens the same page.

/** The "+" menu's Container page, and the New container page under it. */
export const CONTAINER_PAGE = 'container'
export const NEW_CONTAINER_PAGE = 'container:new'

const PAGE_GLYPH = 'icon-sm shrink-0 text-[color:var(--text-muted)]'
const words = copy.workspace.agentComposer.containerMenu

/** A container's route: it is reached as any saved machine is (`ssh:<id>`). */
export function containerRoute(id: string): string {
  return `ssh:${id}`
}

/** What New container made: the new machine, the folder its clone landed in, and why a clone did not work. */
export type MadeContainer = { id: string; label: string; folder: string | null; cloneFailed: string | null }

/** The machine a chat runs on outside a container: its name, and its mark (none for this computer). */
export type OutsideMachine = { name: string; machine: MachineRef }

export type ContainerMenuModel = {
  /** Every saved machine, containers among them. */
  machines: readonly SshEnvironmentSummary[]
  containers: readonly SshEnvironmentSummary[]
  /** The container picked for the chat, or null when it runs outside one. */
  selected: SshEnvironmentSummary | null
  /** The page's first row: where the chat runs, or would go back to, outside a container. */
  outside: OutsideMachine
  /** Pick a container by id, or null for the machine outside one. */
  pick: (id: string | null) => void
  /**
   * New container made one. `pick` is whether to aim the chat at it, with the
   * folder its clone landed in: not when the menu was closed while it was
   * being made, since the chat may be aimed elsewhere by then.
   */
  made: (made: MadeContainer, pick: boolean) => void
  api: ContainerApi
}

type ContainerMenuApi = ContainerApi & NonNullable<Parameters<typeof useSshMachines>[0]>

/**
 * The Container page's state. `api` is null where containers are not offered
 * (no SSH machines in this build, a scheduled agent being edited, a door that
 * only starts chats here): the model is then null, and nothing is drawn.
 *
 * The first row is where the chat was before a container was picked, so
 * leaving the container goes back there: this computer (or the WSL
 * distribution picked), or another machine with the folder picked on it.
 * `aimed` is that "where", as the host keeps it, and `onLeave` is handed it
 * back.
 */
export function useContainerMenu<Aim extends { target: EnvironmentTarget }>({
  api,
  aimed,
  home,
  describe,
  onPick,
  onLeave,
  onMade,
}: {
  api: ContainerMenuApi | null
  /** The machine away from this computer that the chat is aimed at, and where on it; null for this computer. */
  aimed: Aim | null
  /** This computer, or the distribution on it, that the chat runs on without another machine. */
  home: OutsideMachine
  /** A machine the window lists, by route, as the outside row draws it; null when it is no longer listed. */
  describe: (route: string) => OutsideMachine | null
  /** Aim the chat at a container. */
  onPick: (target: EnvironmentTarget) => void
  /** Leave the container for where the chat was before it: another machine as it was aimed, or this computer. */
  onLeave: (back: Aim | null) => void
  /** New container made one; `pick` as `ContainerMenuModel.made`'s. */
  onMade: (
    made: { container: EnvironmentTarget; folder: string | null; cloneFailed: string | null },
    pick: boolean,
  ) => void
}): ContainerMenuModel | null {
  const { machines } = useSshMachines(api)
  // A chat's own container belongs to that chat, and is never offered as a machine to pick.
  const containers = React.useMemo(
    () => machines.filter((machine) => machine.container && !machine.container.chat),
    [machines],
  )
  const containerAt = (route: string | null | undefined) =>
    route ? (containers.find((container) => containerRoute(container.id) === route) ?? null) : null
  const selected = containerAt(aimed?.target.route)
  // The last place the chat was aimed at that is not a container. Read as it
  // renders, so the row is right on the render that picks a container. While
  // the machines are still being read a container's route looks like any
  // machine's, so it is checked again where it is used.
  const lastOutside = React.useRef<Aim | null>(null)
  if (!selected) lastOutside.current = aimed
  const remembered = lastOutside.current
  const rememberedShown = remembered && !containerAt(remembered.target.route) ? describe(remembered.target.route) : null
  const back = rememberedShown ? remembered : null
  if (!api) return null
  return {
    machines,
    containers,
    selected,
    outside: rememberedShown ?? home,
    pick: (id) => {
      const container = id ? containers.find((candidate) => candidate.id === id) : null
      if (container) onPick({ route: containerRoute(container.id), name: container.label })
      // Outside a container is where the chat already is, unless a container was picked.
      else if (!id && selected) onLeave(back)
    },
    made: (made, pick) =>
      onMade(
        {
          container: { route: containerRoute(made.id), name: made.label || made.id },
          folder: made.folder,
          cloneFailed: made.cloneFailed,
        },
        pick,
      ),
    api,
  }
}

/** The "+" menu's Container row: it slides to the page, and names the container picked. */
export function ContainerMenuRow({ model }: { model: ContainerMenuModel }): React.JSX.Element {
  return (
    <SlidingMenuRow
      to={CONTAINER_PAGE}
      icon={<ContainerGlyph className="icon-sm shrink-0 text-[color:var(--text-muted)]" />}
      hint={model.selected ? <span className="block max-w-[150px] truncate">{model.selected.label}</span> : undefined}
      data-composer-container="true"
    >
      {words.container}
    </SlidingMenuRow>
  )
}

/** Where a container runs, in words: "on this Mac", "on build-box". */
export function containerWhere(model: ContainerMenuModel, container: SshEnvironmentSummary): string {
  return container.container ? containerHostWords(container.container.host, model.machines) : thisComputerWords()
}

/**
 * The page's rows: the machine outside a container, each container with where
 * it runs, then New container…. A row picks and closes the menu.
 */
export function ContainerOptions({ model, close }: { model: ContainerMenuModel; close: () => void }) {
  return (
    <>
      <MenuOption
        role="menuitemradio"
        selected={!model.selected}
        data-menu-item="true"
        data-container-option="none"
        tabIndex={-1}
        onClick={() => {
          model.pick(null)
          close()
        }}
        icon={<MachineSlot machine={model.outside.machine} />}
      >
        <span className="block truncate">{model.outside.name}</span>
      </MenuOption>
      {model.containers.map((container) => (
        <MenuOption
          key={container.id}
          role="menuitemradio"
          selected={container.id === model.selected?.id}
          // One still being made is listed, saying its step, and can be picked once it is made.
          disabled={container.working}
          data-menu-item="true"
          data-container-option={container.id}
          tabIndex={-1}
          onClick={() => {
            if (container.working) return
            model.pick(container.id)
            close()
          }}
          icon={<ContainerGlyph className="icon-xs shrink-0" />}
          // Where it runs, quietly at the row's end: one line a container, as a machine's row is.
          trailing={
            <span className="min-w-0 max-w-[55%] shrink truncate text-meta text-[color:var(--text-subtle)]">
              {container.working ? container.stateText : words.onWhere(containerWhere(model, container))}
            </span>
          }
        >
          <span className="block min-w-0 truncate">{container.label}</span>
        </MenuOption>
      ))}
      <div className={MENU_DIVIDER_CLASS} role="separator" />
      <SlidingMenuRow
        to={NEW_CONTAINER_PAGE}
        icon={<ComposerPlusGlyph className="icon-xs shrink-0 text-[color:var(--text-muted)]" />}
        data-container-new="true"
      >
        {words.newContainer}
      </SlidingMenuRow>
    </>
  )
}

/**
 * The New container page's content: the three questions, laid out for the
 * menu. Making one can take minutes; the latest model and close are read when
 * it is made, not the ones in force when Make was pressed. If the menu was
 * closed meanwhile, the container is made and listed but not picked.
 */
function NewContainerPage({ model, close }: { model: ContainerMenuModel; close: () => void }) {
  const latest = React.useRef({ model, close })
  latest.current = { model, close }
  const mounted = React.useRef(true)
  React.useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  return (
    <div className="px-2.5 pb-2 pt-1">
      <NewContainerForm
        compact
        api={model.api}
        machines={model.machines}
        onMade={(made) => {
          const open = mounted.current
          if (open) latest.current.close()
          latest.current.model.made(made, open)
        }}
      />
    </div>
  )
}

/** The Container page and the New container page, by id; null for any other id. */
export function containerPage(
  id: string,
  model: ContainerMenuModel,
  close: () => void,
  { withOptions = true }: { withOptions?: boolean } = {},
): SlidingMenuPage | null {
  if (id === CONTAINER_PAGE && withOptions)
    return {
      title: words.whereThisChatRuns,
      icon: <ContainerGlyph className={PAGE_GLYPH} />,
      content: <ContainerOptions model={model} close={close} />,
    }
  if (id === NEW_CONTAINER_PAGE)
    return {
      title: words.newContainerTitle,
      icon: <ContainerGlyph className={PAGE_GLYPH} />,
      content: <NewContainerPage model={model} close={close} />,
    }
  return null
}
