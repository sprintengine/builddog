import React from 'react'

import type { MeshWorkspace, MeshWorkspaceCheckout } from '../../../../../shared/tailnet-mesh'
import type { EnvironmentTarget } from '../../../studio/environmentStudio'
import { useProjectColors } from '../../../hooks/useProjectColors'
import { projectColorKey, resolveProjectColor, type ProjectColor } from '../../../utils/projectColor'
import { FolderTypeIcon, NoProjectGlyph } from '../../AppIcons'
import {
  ChipButton,
  Input,
  MENU_DIVIDER_CLASS,
  MENU_LIST_CLASS,
  MenuOption,
  Popover,
  SlidingMenu,
  focusSlidingMenu,
  type PopoverTriggerArgs,
} from '../../ui'
import { FrontTruncatedText } from '../../ui/FrontTruncatedText'
import { ChipCaretGlyph } from './agentSpawnShared'
import { isImeKey } from '../../../utils/imeKey'
import { typedFolderProblem, type RemoteListing } from './newChatMachines'
import {
  isRemoteNoProject,
  isRemoteTypedFolder,
  REMOTE_NO_PROJECT,
  REMOTE_TYPED_FOLDER,
  remoteProjectOfFolder,
  type RemoteProject,
} from './remoteProjects'
import { copy } from '../../../../../shared/copy'

const words = copy.workspace.agentComposer.remoteProjectPicker

/** A folder as typed, without its spaces around or the slash at its end. */
function folderOf(text: string): string {
  return text.trim().replace(/(.)[\\/]+$/u, '$1')
}

/** Another environment New chat is aimed at, and what it has said so far. */
export type RemoteTargetState = {
  /** Its route and name (`environmentRouteOf`). */
  target: EnvironmentTarget
  /** What `workspace.list` served: the machine's open CHATS, not its projects. */
  workspaces: MeshWorkspace[] | null
  /** Those chats folded into the folders they stand in — the list the chip offers. */
  projects: RemoteProject[] | null
  error: string | null
  picked: RemoteProject | null
  /** The picked project's checkout facts, for the branch the launch names; null until read, or unreadable. */
  checkout: MeshWorkspaceCheckout | null
  /**
   * Its Studio answered the browse: it takes New chat's effort, no project,
   * worktrees and skills on `conversation.create`. False until it answered.
   */
  reached: boolean
  /** It starts a chat in a folder typed here (`new-chat-folder`); the chip then offers one. */
  takesFolder: boolean
}

/**
 * Where on another machine a chat runs: its projects under a field that finds
 * one or takes a folder's full path there, and no project. It is the page the
 * machine chip slides to for that machine (owner ruling 2026-12-03: "another
 * machine slides to the folders on it, with a field to type one"), and the
 * project chip's menu while that machine is the one aimed at, so the two ask
 * the same question in the same words. Clicking a row picks it, and the host
 * closes the menu.
 */
export function MachineFolders({
  machineName,
  listing,
  pickedKey,
  typedFolder,
  noProjectOffered,
  inHandFolder = null,
  onPick,
  onShow,
}: {
  machineName: string
  /** The machine's answer, or null while it is asked. */
  listing: RemoteListing | null
  /** The key of what is picked there now, when this machine is the one aimed at. */
  pickedKey: string | null
  /** The folder typed for this machine before, which the field opens on when it is the pick. */
  typedFolder: string
  /** Whether a chat can start there under no project, as it can on this machine. */
  noProjectOffered: boolean
  /** The folder of the machine's copy of the project in hand, which leads its list. */
  inHandFolder?: string | null
  /** A project of the machine's, no project, or `REMOTE_TYPED_FOLDER` with the folder typed. */
  onPick: (project: RemoteProject, folder?: string) => void
  /** The page came into view: ask the machine, when its answer is old or missing. */
  onShow?: () => void
}): React.JSX.Element {
  const typedPicked = pickedKey === REMOTE_TYPED_FOLDER.key
  const [query, setQuery] = React.useState(typedPicked ? typedFolder : '')
  const [problem, setProblem] = React.useState<string | null>(null)
  const showRef = React.useRef(onShow)
  showRef.current = onShow
  React.useEffect(() => showRef.current?.(), [])
  // Each row's own hue, out of the same store the local list reads. A remote
  // project carries the repository its machine read, so the row for this
  // disk's project is the colour it is here — which is how a person picks the
  // right one out of a machine holding a dozen.
  const projectColors = useProjectColors()
  const colorOfProject = (project: RemoteProject): ProjectColor | null =>
    project.repository
      ? resolveProjectColor(projectColors, projectColorKey({ folderPath: null, repository: project.repository }))
      : null
  const typed = folderOf(query)
  const needle = typed.toLowerCase()
  // The folder typed for this machine before is offered again as a row while
  // the field is empty, so that going back to a folder does not mean typing
  // its whole path again.
  const remembered = folderOf(typedFolder)
  const offered = typed || remembered
  const listed = listing && listing.error === null ? listing.projects : null
  // Changing the machine keeps the project where it can: its copy there leads.
  const inHandKey = listed && inHandFolder ? remoteProjectOfFolder(listed, inHandFolder)?.key : null
  const projects =
    listed && inHandKey
      ? [
          ...listed.filter((project) => project.key === inHandKey),
          ...listed.filter((project) => project.key !== inHandKey),
        ]
      : listed
  // A full path that is one of the projects there picks that project, which a
  // chat can stand in; any other full path is a folder there.
  const listedAt = projects && offered ? remoteProjectOfFolder(projects, offered) : null
  const typedProject = listedAt?.workspaceId ? listedAt : null
  const folderOffered =
    listing?.takesFolder === true &&
    !typedProject &&
    offered !== '' &&
    typedFolderProblem(offered, machineName) === null
  // A path narrows the list as a name does: the projects under it stay.
  const shown =
    projects === null
      ? null
      : needle
        ? projects.filter(
            (project) =>
              project.name.toLowerCase().includes(needle) || project.folderPath.toLowerCase().includes(needle),
          )
        : projects
  const fieldShown = projects !== null && (projects.length > 0 || listing?.takesFolder === true)
  // The field comes in with the machine's answer, after the page was focused.
  // Focus is moved to it only from the back arrow, where the page put it for
  // want of a field, or from outside the page, so a row the person has
  // reached already keeps it.
  const fieldRef = React.useRef<HTMLInputElement>(null)
  React.useEffect(() => {
    const field = fieldRef.current
    if (!fieldShown || !field) return
    const page = field.closest<HTMLElement>('[data-sliding-menu-page]')
    if (page?.dataset.active === 'false') return
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (!active || !page?.contains(active) || active.dataset.slidingMenuBack === 'true') {
      field.focus({ preventScroll: true })
    }
  }, [fieldShown])
  const pickTyped = () => onPick(REMOTE_TYPED_FOLDER, offered)
  const onEnter = () => {
    // Enter in an empty field picks nothing, not even the folder offered from before.
    if (typed === '') return
    if (typedProject) onPick(typedProject)
    else if (folderOffered) pickTyped()
    else if (shown && shown.length === 1 && needle) onPick(shown[0]!)
    else if (listing?.takesFolder && typed) setProblem(typedFolderProblem(typed, machineName))
  }
  const row = (project: RemoteProject) => (
    <MenuOption
      key={project.key}
      role="menuitemradio"
      selected={pickedKey === project.key}
      stacked
      data-menu-item="true"
      data-remote-project={project.folderPath}
      tabIndex={-1}
      onClick={() => onPick(project)}
      icon={<FolderTypeIcon className="mt-0.5 icon-xs shrink-0" color={colorOfProject(project)} />}
    >
      {/* The FOLDER's name and the folder's path — the same two lines the
          local list gives a project. What stands in it is the machine's
          business, not a second name for the row. */}
      <span className="block truncate text-body font-medium">{project.name}</span>
      <span className="block truncate font-mono text-micro text-[color:var(--text-subtle)]">{project.folderPath}</span>
    </MenuOption>
  )
  return (
    <>
      {fieldShown ? (
        <div className="px-1.5 pb-1">
          <Input
            ref={fieldRef}
            type="text"
            size="sm"
            data-sliding-menu-autofocus="true"
            data-machine-folder-field="true"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setProblem(null)
            }}
            onKeyDown={(event) => {
              // An Enter that confirms composed text is the input method's, not a pick.
              if (event.key !== 'Enter' || isImeKey(event)) return
              event.preventDefault()
              onEnter()
            }}
            placeholder={listing?.takesFolder ? words.aFolderOn(machineName) : words.searchProjects}
            aria-label={listing?.takesFolder ? words.aFolderOn(machineName) : words.searchProjectsOn(machineName)}
            aria-invalid={problem ? true : undefined}
            spellCheck={false}
            autoComplete="off"
            className={listing?.takesFolder ? 'font-mono' : undefined}
          />
        </div>
      ) : null}
      {problem ? (
        <p role="alert" className="px-2.5 pb-1.5 text-meta leading-snug text-[color:var(--tone-error)]">
          {problem}
        </p>
      ) : null}
      {listing === null ? (
        <div className="px-2.5 py-1.5 text-meta text-[color:var(--text-muted)]">{words.loadingProjects}</div>
      ) : listing.error !== null ? (
        <div className="px-2.5 py-1.5 text-meta text-[color:var(--tone-error)]">{listing.error}</div>
      ) : null}
      {folderOffered ? (
        // The folder typed, as a row to click as well as an Enter to press: a
        // touch screen has no Enter to find.
        <MenuOption
          role="menuitemradio"
          selected={typedPicked && offered === remembered}
          data-menu-item="true"
          data-typed-folder-option="true"
          tabIndex={-1}
          onClick={pickTyped}
          icon={<FolderTypeIcon className="icon-xs shrink-0" color={null} />}
        >
          <FrontTruncatedText text={offered} className="font-mono" />
        </MenuOption>
      ) : null}
      {shown?.map(row)}
      {shown !== null && shown.length === 0 && !folderOffered && (needle || !listing?.takesFolder) ? (
        <div className="px-2.5 py-1.5 text-meta text-[color:var(--text-muted)]">
          {needle ? words.noMatchingProjects : words.noProjectsOpenThere}
        </div>
      ) : null}
      {/* After its projects, as on this machine: it is not one, and a machine
          with none open still offers it. */}
      {noProjectOffered && projects !== null ? (
        <>
          <div className={MENU_DIVIDER_CLASS} role="separator" />
          <MenuOption
            role="menuitemradio"
            selected={pickedKey === REMOTE_NO_PROJECT.key}
            data-menu-item="true"
            tabIndex={-1}
            onClick={() => onPick(REMOTE_NO_PROJECT)}
            icon={<NoProjectGlyph className="icon-xs shrink-0" />}
          >
            {REMOTE_NO_PROJECT.name}
          </MenuOption>
        </>
      ) : null}
    </>
  )
}

/**
 * A remote machine's projects: the project chip while another machine is the
 * one aimed at. Loading and unreachable states are said plainly — a machine
 * that does not answer keeps its entry with the reason, never a silent empty
 * list. Its menu is `MachineFolders`, the machine chip's page for the machine.
 */
export function RemoteProjectPicker({
  target,
  color,
  typedFolder,
  onPick,
  noProjectOffered,
}: {
  target: RemoteTargetState
  /**
   * The picked project's hue — the SAME hue the local clone of that repository
   * wears here (decision 3: a project is a repository, and the machine is a
   * glyph on the line rather than a second colour). Null until a project is
   * picked, and null for a picked project whose machine could not say which
   * repository it is: that one keeps the plain solid glyph rather than being
   * keyed by a path on someone else's disk.
   */
  color: ProjectColor | null
  /** The folder typed for the machine, which the chip names when it is the pick. */
  typedFolder: string
  onPick: (project: RemoteProject, folder?: string) => void
  /** Whether a chat can start there under no project, as it can on this machine. */
  noProjectOffered: boolean
}) {
  const [open, setOpen] = React.useState(false)
  const closeRef = React.useRef<PopoverTriggerArgs['closePopover'] | null>(null)
  const typing = isRemoteTypedFolder(target.picked)
  const folder = typedFolder.trim()
  const label = target.error
    ? words.unavailable
    : target.projects === null
      ? words.loading
      : typing
        ? folder || words.chooseAFolder
        : (target.picked?.name ?? words.chooseAProject)
  // Dashed says one thing and only one: there is no folder here, so there is no
  // project (decision 6). That is true of "Choose a project" — the machine
  // answered and nothing has been picked — and false of "Loading…" and
  // "Unavailable", which are open questions rather than an answer of "none". A
  // dash on those would report an unfiled chat where there is a machine that
  // has not spoken yet, so they keep the plain solid glyph.
  const unfiled =
    (!target.picked || isRemoteNoProject(target.picked) || (typing && !folder)) &&
    target.projects !== null &&
    !target.error
  const listing: RemoteListing | null = target.error
    ? { projects: [], takesFolder: false, error: target.error }
    : target.projects === null
      ? null
      : { projects: target.projects, takesFolder: target.takesFolder, error: null }
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      ariaLabel={words.projectOn(target.target.name)}
      popupRole="menu"
      placement="bottom-start"
      surfaceClassName={`w-[300px] max-w-[calc(100vw-16px)] ${MENU_LIST_CLASS}`}
      onOpenAutoFocus={focusSlidingMenu}
      // As the local project chip: its name gives way first on a narrow strip.
      className="min-w-0"
      renderTrigger={({ ref, triggerProps, togglePopover, closePopover }) => {
        closeRef.current = closePopover
        return (
          // The same stable hook the local chip carries: the two never render
          // together, so a pass looking for "the project control on the scope
          // line" finds whichever one is there.
          <ChipButton
            ref={ref}
            variant="raised"
            onClick={togglePopover}
            data-project-trigger="true"
            // The folder typed for the machine, for a pass that reads where the chat runs.
            data-typed-folder={typing ? folder : undefined}
            {...triggerProps}
          >
            {/* The bare glyph, not `FolderIdentityIcon`: a logo is detected by
                reading THIS disk, and the folder is on another machine. */}
            <FolderTypeIcon className="icon-xs shrink-0" color={color} unfiled={unfiled} />
            {typing && folder ? (
              // A path's end says which folder it is, so its front gives way first.
              <span className="min-w-0 max-w-[240px]">
                <FrontTruncatedText text={folder} className="font-mono" />
              </span>
            ) : (
              <span className="min-w-0 truncate">{label}</span>
            )}
            <ChipCaretGlyph />
          </ChipButton>
        )
      }}
    >
      <SlidingMenu
        root={
          <MachineFolders
            machineName={target.target.name}
            listing={listing}
            pickedKey={target.picked?.key ?? null}
            typedFolder={typedFolder}
            noProjectOffered={noProjectOffered}
            onPick={(project, typed) => {
              closeRef.current?.()
              onPick(project, typed)
            }}
          />
        }
        page={() => null}
      />
    </Popover>
  )
}
