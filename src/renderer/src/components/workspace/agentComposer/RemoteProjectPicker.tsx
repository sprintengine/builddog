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
  MenuItem,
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
  completedPath,
  directoryToList,
  foldersMatching,
  parseTypedPath,
  typedFolderPath,
  useFolderListing,
  type MachineFolderBrowse,
} from './machineFolderBrowse'
import {
  isRemoteNoProject,
  isRemoteTypedFolder,
  REMOTE_NO_PROJECT,
  REMOTE_TYPED_FOLDER,
  remoteProjectOfFolder,
  type RemoteProject,
} from './remoteProjects'
import { MachineSourceRows, machineSourcePage, type MachineProjectSources } from './machineProjectSources'
import { useCloneDraft } from './ProjectSourceMenu'
import { copy } from '../../../../../shared/copy'

const words = copy.workspace.agentComposer.remoteProjectPicker

/** A folder as typed, without its spaces around or the slash at its end. */
function folderOf(text: string): string {
  return text.trim().replace(/(.)[\\/]+$/u, '$1')
}

/** The home folder's mark on the row that starts a walk there: a house, since the row is a place and not a project. */
function HomeFolderGlyph(): React.JSX.Element {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className="icon-xs shrink-0">
      <path
        d="M2.5 7.5 8 3l5.5 4.5V13H9.75V9.75h-3.5V13H2.5V7.5Z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  )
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
 * one or takes a folder's full path there, and no project. On a machine that
 * lists its folders the field also walks its disk: a path typed in it lists
 * the folders inside the folder typed so far, and taking one goes on from
 * there, so a folder never used on that machine can be found. It is the page the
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
  browse = null,
  sourcesRoute = null,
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
  /** How the machine's folders are walked from the field; null for a machine that lists none, which takes a typed path. */
  browse?: MachineFolderBrowse | null
  /**
   * The machine's route, when the host offers its Import from Git and New
   * project (`machineProjectSources.tsx`) and resolves their pages. Null hides them.
   */
  sourcesRoute?: string | null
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
  // What is typed read as a path on a machine that lists its folders: the
  // folder typed so far, which the machine is asked for, and the name being
  // typed in it. Any other text finds a project by name, as it always did.
  const walk = browse !== null && listing?.takesFolder === true
  const path = walk ? parseTypedPath(query) : null
  const folders = useFolderListing(walk ? browse : null, path ? directoryToList(path) : null)
  const typed = path
    ? (typedFolderPath(path, query, folders?.state === 'listed' ? folders.path : null) ?? '')
    : folderOf(query)
  const needle = typed.toLowerCase()
  const matches = path && folders?.state === 'listed' ? foldersMatching(folders.folders, path.segment) : []
  // The folder that Tab and Right arrow take: the first one until Up or Down moves it.
  const [highlighted, setHighlighted] = React.useState(0)
  const active = Math.min(highlighted, matches.length - 1)
  const rowId = React.useId()
  React.useEffect(() => {
    if (active >= 0) document.getElementById(`${rowId}-${active}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [active, query, rowId])
  // The folder typed for this machine before is offered again as a row while
  // the field is empty, so that going back to a folder does not mean typing
  // its whole path again.
  const remembered = folderOf(typedFolder)
  const offered = query.trim() === '' ? remembered : typed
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
  const sourcesShown = sourcesRoute !== null && listing?.takesFolder === true && listing.error === null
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
  const write = (text: string) => {
    setQuery(text)
    setProblem(null)
    setHighlighted(0)
    fieldRef.current?.focus({ preventScroll: true })
  }
  // Taking a listed folder goes on from it: the field holds its path and a
  // separator, and the list shows what is inside it.
  const take = (name: string) => {
    if (path) write(completedPath(path, name))
  }
  /** Up and Down move the highlight, and Tab or Right arrow at the end of the text takes the folder under it. */
  const onWalkKey = (event: React.KeyboardEvent<HTMLInputElement>): boolean => {
    if (!path || matches.length === 0 || event.altKey || event.ctrlKey || event.metaKey) return false
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const step = event.key === 'ArrowDown' ? 1 : -1
      setHighlighted((active + step + matches.length) % matches.length)
      return true
    }
    const field = event.currentTarget
    const atEnd = field.selectionStart === field.value.length && field.selectionEnd === field.value.length
    if ((event.key === 'Tab' && !event.shiftKey) || (event.key === 'ArrowRight' && atEnd)) {
      take(matches[active]!.name)
      return true
    }
    return false
  }
  const folderRow = (folder: (typeof matches)[number], index: number) => {
    const known =
      folder.repository && projects && folders?.state === 'listed'
        ? remoteProjectOfFolder(projects, `${folders.path.replace(/[\\/]+$/u, '')}/${folder.name}`)
        : null
    return (
      <MenuItem
        key={folder.name}
        id={`${rowId}-${index}`}
        data-browsed-folder={folder.name}
        data-active={index === active ? 'true' : undefined}
        className={index === active ? 'bg-[color:var(--bg-hover)] text-[color:var(--text-strong)]' : undefined}
        onClick={() => take(folder.name)}
        // A repository wears the mark the list gives a project; any other folder wears none.
        icon={
          folder.repository ? (
            <FolderTypeIcon className="icon-xs shrink-0" color={known?.workspaceId ? colorOfProject(known) : null} />
          ) : (
            <span className="icon-xs shrink-0" aria-hidden="true" />
          )
        }
      >
        <span className="font-mono">{folder.name}</span>
      </MenuItem>
    )
  }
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
              setHighlighted(0)
            }}
            onKeyDown={(event) => {
              // A key that confirms composed text is the input method's, not a pick or a walk.
              if (isImeKey(event)) return
              if (onWalkKey(event)) {
                // Spent here, so the menu does not move focus off the field with it.
                event.preventDefault()
                return
              }
              if (event.key !== 'Enter') return
              event.preventDefault()
              onEnter()
            }}
            placeholder={listing?.takesFolder ? words.aFolderOn(machineName) : words.searchProjects}
            aria-label={listing?.takesFolder ? words.aFolderOn(machineName) : words.searchProjectsOn(machineName)}
            aria-invalid={problem ? true : undefined}
            aria-activedescendant={matches.length > 0 ? `${rowId}-${active}` : undefined}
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
      {walk && browse.fromHome && query.trim() === '' ? (
        // The way in: without it nothing says that a path typed here walks the machine's folders.
        <MenuItem data-home-folder-option="true" icon={<HomeFolderGlyph />} hint="~/" onClick={() => write('~/')}>
          {words.homeFolder}
        </MenuItem>
      ) : null}
      {path && typedProject ? row(typedProject) : null}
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
      {path ? (
        <>
          {matches.map(folderRow)}
          {folders?.state === 'loading' ? (
            <div className="px-2.5 py-1.5 text-meta text-[color:var(--text-muted)]">{words.loadingFolders}</div>
          ) : folders?.state === 'failed' ? (
            // Said in the list, and the field goes on taking what is typed.
            <div data-folder-unreadable="true" className="px-2.5 py-1.5 text-meta text-[color:var(--text-muted)]">
              {words.cannotOpenThisFolder}
            </div>
          ) : matches.length === 0 ? (
            <div className="px-2.5 py-1.5 text-meta text-[color:var(--text-muted)]">
              {path.segment ? words.noMatchingFolders : words.noFoldersInHere}
            </div>
          ) : folders?.state === 'listed' && folders.truncated ? (
            <div className="px-2.5 py-1.5 text-meta text-[color:var(--text-muted)]">
              {words.onlyTheFirstFolders(folders.folders.length)}
            </div>
          ) : null}
        </>
      ) : (
        shown?.map(row)
      )}
      {!path && shown !== null && shown.length === 0 && !folderOffered && (needle || !listing?.takesFolder) ? (
        <div className="px-2.5 py-1.5 text-meta text-[color:var(--text-muted)]">
          {needle ? words.noMatchingProjects : words.noProjectsOpenThere}
        </div>
      ) : null}
      {/* After its projects, as on this machine: the ways to a project that is
          not on its disk yet, and no project, which is not one. A machine with
          none open still offers them. A project made there is picked as a
          folder typed there, so they need a machine that takes one. */}
      {(noProjectOffered || sourcesShown) && projects !== null ? (
        <div className={MENU_DIVIDER_CLASS} role="separator" />
      ) : null}
      {sourcesShown && sourcesRoute ? <MachineSourceRows route={sourcesRoute} /> : null}
      {noProjectOffered && projects !== null ? (
        <>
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
  browse = null,
  sources = null,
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
  /** How the machine's folders are walked from the menu's field; null for a machine that lists none. */
  browse?: MachineFolderBrowse | null
  onPick: (project: RemoteProject, folder?: string) => void
  /** Whether a chat can start there under no project, as it can on this machine. */
  noProjectOffered: boolean
  /** The machine's Import from Git and New project; null offers neither. */
  sources?: MachineProjectSources | null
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
  const route = target.target.route
  const cloneDraft = useCloneDraft()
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
            browse={browse}
            sourcesRoute={sources ? route : null}
            onPick={(project, typed) => {
              closeRef.current?.()
              onPick(project, typed)
            }}
          />
        }
        page={(id) =>
          sources
            ? machineSourcePage(
                id,
                route,
                sources,
                listing,
                (path) => {
                  closeRef.current?.()
                  onPick(REMOTE_TYPED_FOLDER, path)
                },
                () => closeRef.current?.(),
                cloneDraft,
              )
            : null
        }
      />
    </Popover>
  )
}
