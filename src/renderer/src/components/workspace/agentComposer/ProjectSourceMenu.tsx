import React from 'react'

import type { CloneProgress, RepositoryCloneInput, RepositoryCloneResult } from '../../../../../shared/electron-api'
import {
  ComposerPlusGlyph,
  GhostButton,
  Input,
  LinkButton,
  MenuItem,
  MENU_DIVIDER_CLASS,
  MENU_LIST_CLASS,
  MenuOption,
  OutlineButton,
  PrimaryButton,
  SlidingMenu,
  SlidingMenuRow,
  Tooltip,
  type SlidingMenuPage,
} from '../../ui'
import { FolderTypeIcon, NoProjectGlyph } from '../../AppIcons'
import { isProjectlessChatsRoot, PROJECTLESS_CHATS_LABEL } from '../../../../../shared/projectless-chats'
import type { ProjectColor } from '../../../utils/projectColor'
import {
  cloneParentFor,
  cloneProgressShare,
  describeCloneProgress,
  resolveCloneSource,
} from '../newWorkspace/githubClone'
import { Meter } from '../../ui/Meter'
import { suggestedWorkspaceFolderName } from '../newWorkspace/folderCreation'
import { NewProjectStep, type NewProjectRequest } from '../newWorkspace/NewProjectStep'
import type { NewProjectResult } from '../../../../../shared/electron-api'
import { basename } from '../../../utils/paths'
import { isImeKey } from '../../../utils/imeKey'
import { thisMachineProjectSources, type ProjectSources } from '../../../studio/projectSources'
import { formatRelativeMsAgo } from '../../../utils/relativeTime'
import { listMakesWay, repositoriesMatching, useGitHubRepositories } from '../newWorkspace/githubRepositories'
import { copy } from '../../../../../shared/copy'

// The New-chat project selector's body, on the sliding menu (owner ruling
// 2026-12-03, "one sliding menu everywhere"): the projects used last under a
// search field, then Open a folder…, and the two ways to a project that is not
// on the disk yet, Import from Git and New project, each sliding to a page of
// its own with the back arrow at its head. The pages are the shipped clone
// machinery (git-clone) and the new-project form, stepped in place rather than
// stacking a second dialog on the first. The Git page asks for a URL, a branch
// and a folder. Under the field it lists the repositories that the machine's
// own GitHub sign-in reaches (owner ruling 2026-12-20, bringing back the list
// that was taken out as clutter on 2026-11-15): the list is the example of
// what the field takes, so the field says only "Paste a repository URL", and
// nothing under it restates the host or the account.

export type ProjectSourceOption = {
  path: string
  label: string
  /** When a chat in it was last written to; the host orders by it. */
  lastUsedAt?: number
}

export type ProjectCloneRequest = RepositoryCloneInput
export type ProjectCloneResult = RepositoryCloneResult

let cloneSeq = 0
function nextCloneId(): string {
  cloneSeq += 1
  return `project-source-${Date.now().toString(36)}-${cloneSeq}`
}

/**
 * The hosting popover's open-focus for a project list that leads with its
 * search field: focus goes to the field. `autoFocus` alone lands nowhere — the
 * surface is still hidden while it is first measured, and a hidden field
 * takes no focus — so a miss is tried again on the next frame, once it shows.
 */
export function focusProjectSearch(surface: HTMLElement): void {
  const field = surface.querySelector<HTMLInputElement>('input[aria-label^="Search projects"]')
  if (!field) return
  field.focus()
  if (document.activeElement !== field) {
    requestAnimationFrame(() => {
      if (field.isConnected) field.focus()
    })
  }
}

export function ProjectSourceMenu({
  options,
  selectedPath,
  defaultParent,
  onSelect,
  colorOf,
  onStartWithoutProject,
  onBrowse,
  onClone,
  onCreateProject,
  onClose,
  sources = thisMachineProjectSources,
}: {
  /**
   * Every project offered, open here or only known, in the order to list
   * them: one list, the one used last first (owner, 2026-10-08), never a
   * second "Recent" section below the first.
   */
  options: ProjectSourceOption[]
  selectedPath: string | null
  /** Where a cloned repository lands: the smart parent, or null on a cold start with nothing to go on. */
  defaultParent: string | null
  onSelect: (path: string) => void
  /**
   * The hue each offered project wears on its folder glyph (owner ruling
   * 2026-09-09, `one-colour-per-project-on-the-folder-glyph`). The list is where
   * the person is choosing BETWEEN projects, so it is the one place the six
   * hues have to be visible side by side; the chip that opened it then shows the
   * one they picked. Absent — or answering null for a project nobody has seen —
   * leaves the row's glyph in the row's own ink, which is the honest picture of
   * "this project has no colour".
   */
  colorOf?: (path: string) => ProjectColor | null
  /**
   * Scope to "No project": the chat runs in a folder the app makes for it
   * (shared/projectless-chats.ts). Absent hides the row — the Design door's
   * question is which system on disk, and "none" is not an answer to it.
   */
  onStartWithoutProject?: () => void
  /** Absent hides the Browse… source (a host with no folder dialog). */
  onBrowse?: () => void
  /**
   * Runs the clone and ADOPTS the result. It lives with the host rather than
   * here: this popover can close mid-clone, and a success that arrived into
   * an unmounted menu used to be lost. The menu only reports progress and
   * git's error inline, and closes on success if it is still open.
   *
   * Absent hides the Import-from-Git source, symmetrically with `onBrowse` — a
   * host that has nothing to clone into (the Design door, whose systems are
   * folders that already exist) must not be offered a way in that leads nowhere.
   */
  onClone?: (request: ProjectCloneRequest) => Promise<ProjectCloneResult>
  /**
   * Makes a new project and ADOPTS it, held by the host for the same reason
   * as `onClone`. Absent hides the New project source.
   */
  onCreateProject?: (request: NewProjectRequest) => Promise<NewProjectResult>
  onClose: () => void
  /** The machine the projects come from; this computer unless said. */
  sources?: ProjectSources
}) {
  const [query, setQuery] = React.useState('')
  const cloneDraft = useCloneDraft()

  const needle = query.trim().toLowerCase()
  const matches = (option: ProjectSourceOption) =>
    !needle || option.label.toLowerCase().includes(needle) || option.path.toLowerCase().includes(needle)
  const found = options.filter(matches)
  // The projects used last, a short list the sources below never run off the
  // bottom of; the search reaches every one of them.
  const visible = needle ? found : found.slice(0, PROJECT_ROWS_SHOWN)

  const projectRow = (option: ProjectSourceOption) => (
    <MenuOption
      key={option.path}
      role="menuitemradio"
      selected={option.path === selectedPath}
      stacked
      // A row of the sliding menu's walk: the arrows rove the rows that say so.
      data-menu-item="true"
      tabIndex={-1}
      onClick={() => {
        onSelect(option.path)
        onClose()
      }}
      // The bare glyph, NOT `FolderIdentityIcon`: the logo lookup is one probe
      // per folder, and a list of every project this app has ever opened would
      // fire the lot of them to decorate rows the person is scrolling past. The
      // chip that opened this menu is the one place the logo is worth the probe.
      icon={<FolderTypeIcon className="mt-0.5 icon-xs shrink-0" color={colorOf?.(option.path) ?? null} />}
    >
      <span className="block truncate text-body font-medium">{option.label}</span>
      <span className="block truncate font-mono text-micro text-[color:var(--text-subtle)]">{option.path}</span>
    </MenuOption>
  )

  const words = copy.workspace.agentComposer.projectSourceMenu
  const sourcesShown = Boolean(onBrowse || onClone || onCreateProject || onStartWithoutProject)
  // The first page. The hosting Popover surface is the `role="menu"`; this is
  // the list layer inside it (menu spec anatomy), never a second menu.
  const root = (
    <>
      <div className="flex items-center gap-1.5 px-2.5 pb-1 pt-1.5 text-meta font-medium text-[color:var(--text-strong)]">
        <FolderTypeIcon className="icon-sm shrink-0" color={null} />
        {words.project}
      </div>
      {/* Search first (owner, 2026-09-03): typing narrows the projects. Off
          the roving order on purpose — the field is where focus lands. */}
      <div className="px-1.5 pb-1">
        <Input
          type="text"
          size="sm"
          data-sliding-menu-autofocus="true"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            // Enter takes the one project the search left; an Enter that
            // confirms composed text is the input method's, not a pick.
            if (event.key !== 'Enter' || isImeKey(event) || !needle || found.length !== 1) return
            event.preventDefault()
            onSelect(found[0]!.path)
            onClose()
          }}
          placeholder={words.findAProject}
          aria-label={words.searchProjects2}
        />
      </div>
      {visible.map(projectRow)}
      {visible.length === 0 ? (
        // "No matching" answers a search; before anything is typed there is
        // nothing it could fail to match.
        <div className="px-2.5 py-1.5 text-meta text-[color:var(--text-muted)]">
          {needle ? words.noMatchingProjects : words.noProjectsYet}
        </div>
      ) : null}
      {sourcesShown ? <div className={MENU_DIVIDER_CLASS} role="separator" /> : null}
      {/* The ways to a project that is not in the list, below it (owner ruling
          2026-12-03). The list is the short one above, so they stay in view. */}
      {onBrowse ? (
        <MenuItem
          onClick={() => {
            onBrowse()
            onClose()
          }}
          icon={<ComposerPlusGlyph className={SOURCE_GLYPH} />}
        >
          {words.openAFolder}
        </MenuItem>
      ) : null}
      {onClone ? (
        <SlidingMenuRow to={GIT_PAGE} icon={<GitLinkGlyph className={SOURCE_GLYPH} />} data-project-source="git">
          {words.importFromGit}
        </SlidingMenuRow>
      ) : null}
      {onCreateProject ? (
        <SlidingMenuRow to={NEW_PAGE} icon={<NewProjectGlyph className={SOURCE_GLYPH} />} data-project-source="new">
          {words.newProject}
        </SlidingMenuRow>
      ) : null}
      {/* The other answer: none at all. With the sources rather than among the
          projects, because it is not one. */}
      {onStartWithoutProject ? (
        <MenuOption
          role="menuitemradio"
          selected={isProjectlessChatsRoot(selectedPath)}
          data-menu-item="true"
          tabIndex={-1}
          onClick={() => {
            onStartWithoutProject()
            onClose()
          }}
          icon={<NoProjectGlyph className="icon-xs shrink-0" />}
        >
          {PROJECTLESS_CHATS_LABEL}
        </MenuOption>
      ) : null}
    </>
  )

  const page = (id: string): SlidingMenuPage | null => {
    if (id === GIT_PAGE && onClone)
      return {
        title: words.importFromGit,
        icon: <GitLinkGlyph className={PAGE_GLYPH} />,
        content: (
          <CloneStep
            draft={cloneDraft}
            sources={sources}
            defaultParent={defaultParent}
            onClone={onClone}
            onOpenExisting={onSelect}
            onDone={onClose}
          />
        ),
      }
    if (id === NEW_PAGE && onCreateProject)
      return {
        title: words.newProject,
        icon: <NewProjectGlyph className={PAGE_GLYPH} />,
        content: (
          <NewProjectStep sources={sources} defaultParent={defaultParent} onCreate={onCreateProject} onDone={onClose} />
        ),
      }
    return null
  }

  return (
    // The menu's width, set once for every page (the sliding menu's rule): the
    // forms on the Git and New project pages are what it is sized for.
    <div className={`w-[340px] max-w-[calc(100vw-16px)] ${MENU_LIST_CLASS}`}>
      <SlidingMenu root={root} page={page} />
    </div>
  )
}

/** What the Import from Git page holds: what is typed, and the clone running. */
export type CloneDraft = ReturnType<typeof useCloneDraft>

/**
 * The Import from Git page's state, held by the menu rather than the page: the
 * page goes when Back is pressed, and coming back to it finds the URL typed,
 * and a clone still running, as they were.
 */
export function useCloneDraft() {
  const [urlDraft, setUrlDraft] = React.useState('')
  // null follows the source: the branch a pasted page named, and the
  // repository's own name for the folder. Typing in either field takes it over.
  const [branchDraft, setBranchDraft] = React.useState<string | null>(null)
  const [folderDraft, setFolderDraft] = React.useState<string | null>(null)
  const [parentOverride, setParentOverride] = React.useState<string | null>(null)
  const [cloning, setCloning] = React.useState<{
    id: string
    progress: CloneProgress | null
    /** The machine it runs on, whose server says how far it is. */
    sources: ProjectSources
  } | null>(null)
  const [cloneError, setCloneError] = React.useState<{ message: string; existingPath?: string } | null>(null)

  // The running clone's progress, from its server's one channel for every clone.
  const cloningId = cloning?.id ?? null
  const cloningOn = cloning?.sources ?? null
  React.useEffect(() => {
    if (!cloningId || !cloningOn) return undefined
    return cloningOn.onCloneProgress((progress) => {
      if (progress.cloneId !== cloningId) return
      setCloning((current) => (current?.id === cloningId ? { ...current, progress } : current))
    })
  }, [cloningId, cloningOn])

  // Still mounted? State writes after an unmount are no-ops in React 18, but
  // `onClose` into a host that already closed the popover is not.
  const mounted = React.useRef(true)
  React.useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  return {
    urlDraft,
    setUrlDraft,
    branchDraft,
    setBranchDraft,
    folderDraft,
    setFolderDraft,
    parentOverride,
    setParentOverride,
    cloning,
    setCloning,
    cloneError,
    setCloneError,
    mounted,
  }
}

/** The sign-in's page, opened in this computer's browser. */
function openLink(url: string): void {
  void window.api?.openExternal?.(url)
}

/**
 * The Import from Git page: a URL, a branch and where the clone goes, on the
 * machine that `sources` reaches. On this computer the folder is picked with
 * the folder dialog; on another machine, whose disk no dialog here shows, its
 * path is typed.
 */
export function CloneStep({
  draft,
  sources,
  defaultParent,
  onClone,
  onOpenExisting,
  onDone,
}: {
  /** What is typed and running, held by the host so that it outlives the page (`useCloneDraft`). */
  draft: CloneDraft
  sources: ProjectSources
  /** Where the clone lands unless the person changes it; null when there is nothing to go on. */
  defaultParent: string | null
  /** Runs the clone and ADOPTS the result; the host outlives this page. */
  onClone: (request: ProjectCloneRequest) => Promise<ProjectCloneResult>
  /** The repository is already cloned there: open that folder instead. */
  onOpenExisting: (path: string) => void
  /** The clone finished, or the existing one was opened: the host closes the menu. */
  onDone: () => void
}) {
  const {
    urlDraft,
    setUrlDraft,
    branchDraft,
    setBranchDraft,
    folderDraft,
    setFolderDraft,
    parentOverride,
    setParentOverride,
    cloning,
    setCloning,
    cloneError,
    setCloneError,
    mounted,
  } = draft
  const fieldId = React.useId()

  const resolution = resolveCloneSource(urlDraft)
  const source = resolution.source
  const branch = (branchDraft ?? source?.branch ?? '').trim()
  const folderName = folderDraft ?? (source ? suggestedWorkspaceFolderName(source.repoName) : '')
  const parentDir = parentOverride ?? defaultParent
  const canClone = Boolean(source) && Boolean(folderName.trim()) && Boolean(parentDir) && !cloning
  const words = copy.workspace.agentComposer.projectSourceMenu
  const github = useGitHubRepositories(sources, urlDraft, openLink)
  const matches = repositoriesMatching(github.repositories, urlDraft)
  // The list stands under the field until a URL is pasted or a row is picked;
  // the rest of the form then takes its place.
  const listShown =
    github.account === 'signed-in' && !cloning && !listMakesWay(urlDraft, github.repositories, github.exhausted)
  const [highlighted, setHighlighted] = React.useState(0)
  const active = Math.min(highlighted, matches.length - 1)
  // A typed text that is no URL is a search until Clone is pressed: only then is it wrong.
  const [tried, setTried] = React.useState(false)
  const pick = (cloneUrl: string) => {
    setUrlDraft(cloneUrl)
    setBranchDraft(null)
    setFolderDraft(null)
    setCloneError(null)
    setTried(false)
  }

  const runClone = async (): Promise<void> => {
    if (!source || cloning) return
    if (!parentDir) {
      // Only a true cold start with no default parent from the app lands here.
      setCloneError({ message: copy.workspace.agentComposer.projectSourceMenu.chooseWhereToCloneIt })
      return
    }
    const id = nextCloneId()
    setCloning({ id, progress: null, sources })
    setCloneError(null)
    try {
      const cloned = await onClone({
        url: source.url,
        parentDir,
        folderName: folderName.trim(),
        branch: branch || null,
        cloneId: id,
      })
      if (!mounted.current) return
      if (!cloned.ok) {
        // A cancel is the person's own doing, not news; anything else is
        // git's reason, said inline, with the fields left as they were.
        if (cloned.reason !== 'cancelled') {
          setCloneError({ message: cloned.message, existingPath: cloned.existingPath })
        }
        return
      }
      onDone()
    } finally {
      if (mounted.current) setCloning(null)
    }
  }

  const chooseFolder = sources.chooseFolder
  const chooseParent = async (): Promise<void> => {
    if (!chooseFolder) return
    const picked = await chooseFolder(parentDir).catch(() => null)
    if (!picked || !mounted.current) return
    setParentOverride(cloneParentFor(picked, folderName.trim()))
    setCloneError(null)
  }

  const parentLabel = parentDir
    ? `${basename(parentDir) || parentDir}/`
    : copy.workspace.agentComposer.projectSourceMenu.chooseAFolder
  const urlNote =
    tried && resolution.error ? <span className="text-[color:var(--tone-error)]">{resolution.error}</span> : null
  const rowId = `${fieldId}-repository`
  return (
    // A form, so Enter in any of its fields clones once there is something
    // to clone; the browser leaves a key that ends an IME composition alone.
    <form
      noValidate
      aria-label={copy.workspace.agentComposer.projectSourceMenu.importFromGit}
      className="flex w-full flex-col gap-3 px-2.5 pb-2.5 pt-1"
      onSubmit={(event) => {
        event.preventDefault()
        if (canClone && !listShown) void runClone()
        else setTried(true)
      }}
    >
      {/* One column of labels, one of controls, every control one height
          (`sm`). The URL is any Git host's. Nothing is said under it but
          that a text is no repository, once Clone is pressed. */}
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
        <label htmlFor={`${fieldId}-url`} className="text-meta text-[color:var(--text-muted)]">
          {copy.workspace.agentComposer.projectSourceMenu.repository}
        </label>
        <Input
          id={`${fieldId}-url`}
          size="sm"
          aria-label={copy.workspace.agentComposer.projectSourceMenu.repositoryURL}
          data-sliding-menu-autofocus="true"
          value={urlDraft}
          onChange={(event) => {
            setUrlDraft(event.target.value)
            setBranchDraft(null)
            setFolderDraft(null)
            setCloneError(null)
            setTried(false)
            setHighlighted(0)
          }}
          onKeyDown={(event) => {
            // Up and Down move through the list, and Enter takes the row under
            // the highlight; a key that ends an IME composition is the input method's.
            if (!listShown || matches.length === 0 || isImeKey(event)) return
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              const step = event.key === 'ArrowDown' ? 1 : -1
              setHighlighted((active + step + matches.length) % matches.length)
            } else if (event.key === 'Enter') {
              event.preventDefault()
              pick(matches[active]!.cloneUrl)
            }
          }}
          placeholder={words.pasteARepositoryURL}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={urlNote ? true : undefined}
          aria-activedescendant={listShown && matches.length > 0 ? `${rowId}-${active}` : undefined}
          aria-describedby={urlNote ? `${fieldId}-url-note` : undefined}
          disabled={Boolean(cloning)}
          className="font-mono"
        />
        {urlNote ? (
          <p id={`${fieldId}-url-note`} className="col-start-2 -mt-1 min-w-0 px-0.5 text-micro leading-4">
            {urlNote}
          </p>
        ) : null}
        {source?.insecure ? (
          <p className="col-start-2 -mt-1 px-0.5 text-micro leading-4 text-[color:var(--tone-warn)]">
            {copy.workspace.agentComposer.projectSourceMenu.notEncryptedCodeAndAny}
          </p>
        ) : null}
        {source && !listShown ? (
          <>
            <label htmlFor={`${fieldId}-branch`} className="text-meta text-[color:var(--text-muted)]">
              {copy.workspace.agentComposer.projectSourceMenu.branch}
            </label>
            <Input
              id={`${fieldId}-branch`}
              size="sm"
              value={branchDraft ?? source?.branch ?? ''}
              onChange={(event) => setBranchDraft(event.target.value)}
              placeholder={copy.workspace.agentComposer.projectSourceMenu.defaultBranch}
              spellCheck={false}
              autoComplete="off"
              disabled={Boolean(cloning)}
              className="font-mono"
            />
            <label htmlFor={`${fieldId}-folder`} className="text-meta text-[color:var(--text-muted)]">
              {copy.workspace.agentComposer.projectSourceMenu.cloneInto}
            </label>
            <div className="flex min-w-0 items-center gap-1.5">
              {/* The parent is shown by its last name only; the whole path is
              one hover away, and Change… opens the folder dialog on it. On
              another machine no dialog here shows its disk, so the parent's
              path is typed, and it opens on the place its projects are in. */}
              {chooseFolder ? (
                <Tooltip
                  content={
                    parentDir
                      ? copy.workspace.agentComposer.projectSourceMenu.changeWhereItIsCloned(parentDir)
                      : copy.workspace.agentComposer.projectSourceMenu.chooseWhereToCloneIt2
                  }
                  wrapperClassName="min-w-0 max-w-[45%] shrink"
                >
                  <OutlineButton
                    size="sm"
                    onClick={() => void chooseParent()}
                    disabled={Boolean(cloning)}
                    aria-label={
                      parentDir
                        ? copy.workspace.agentComposer.projectSourceMenu.changeWhereItIsCloned2(parentDir)
                        : copy.workspace.agentComposer.projectSourceMenu.chooseWhereToCloneIt2
                    }
                    className="w-full min-w-0"
                  >
                    <span className="min-w-0 truncate">{parentLabel}</span>
                  </OutlineButton>
                </Tooltip>
              ) : (
                <Input
                  size="sm"
                  value={parentDir ?? ''}
                  onChange={(event) => {
                    setParentOverride(event.target.value)
                    setCloneError(null)
                  }}
                  placeholder={copy.workspace.agentComposer.projectSourceMenu.parentFolder}
                  aria-label={copy.workspace.agentComposer.projectSourceMenu.chooseWhereToCloneIt2}
                  title={parentDir ?? undefined}
                  spellCheck={false}
                  autoComplete="off"
                  disabled={Boolean(cloning)}
                  className="min-w-0 max-w-[55%] shrink font-mono"
                />
              )}
              <Input
                id={`${fieldId}-folder`}
                size="sm"
                value={folderName}
                onChange={(event) => {
                  setFolderDraft(event.target.value)
                  setCloneError(null)
                }}
                placeholder={copy.workspace.agentComposer.projectSourceMenu.folderName}
                spellCheck={false}
                autoComplete="off"
                disabled={Boolean(cloning)}
                aria-invalid={
                  cloneError && !cloneError.existingPath && /folder/i.test(cloneError.message) ? true : undefined
                }
                className="min-w-0 flex-1 font-mono"
              />
            </div>
          </>
        ) : null}
      </div>

      {listShown ? (
        // The rows reach both edges of the menu, as every menu row does.
        <div role="group" aria-label={words.yourRepositories} className="-mx-2.5 -mt-1 max-h-64 overflow-y-auto">
          {matches.map((repository, index) => {
            const changed = repository.updatedAt ? Date.parse(repository.updatedAt) : null
            return (
              <MenuOption
                key={repository.fullName}
                id={`${rowId}-${index}`}
                role="menuitemradio"
                selected={false}
                stacked
                data-repository={repository.fullName}
                tabIndex={-1}
                className={index === active ? 'bg-[color:var(--bg-hover)]' : undefined}
                onClick={() => pick(repository.cloneUrl)}
                trailing={
                  changed ? (
                    <span className="shrink-0 text-micro text-[color:var(--text-subtle)]">
                      {formatRelativeMsAgo(changed, Date.now())}
                    </span>
                  ) : null
                }
              >
                <span className="block truncate text-body font-medium">{repository.name}</span>
                <span className="block truncate font-mono text-micro text-[color:var(--text-subtle)]">
                  {repository.fullName}
                </span>
              </MenuOption>
            )
          })}
          {matches.length === 0 ? (
            <p className="px-2.5 py-1.5 text-meta text-[color:var(--text-muted)]">
              {github.loading ? words.loadingYourRepositories : words.noneOfYoursMatch}
            </p>
          ) : null}
        </div>
      ) : null}

      {github.account === 'signed-out' && !cloning ? (
        // The machine's GitHub tool is signed out: its sign-in, run there, in
        // place of the list. A pasted URL still clones meanwhile.
        <p className="text-meta leading-snug text-[color:var(--text-muted)]" aria-live="polite">
          {github.signIn?.state === 'waiting' ? (
            github.signIn.code ? (
              words.enterTheCode(github.signIn.code)
            ) : (
              words.finishSigningIn
            )
          ) : github.signIn?.state === 'starting' ? (
            words.openingGitHub
          ) : (
            <>
              {github.signIn?.state === 'failed' ? `${github.signIn.message} ` : null}
              <LinkButton onClick={github.startSignIn} data-github-sign-in="true">
                {sources.machineName ? words.signInToGitHubOn(sources.machineName) : words.signInToGitHub}
              </LinkButton>
            </>
          )}
        </p>
      ) : null}

      {cloneError ? (
        <div role="alert" className="flex items-start gap-2 text-micro leading-4">
          <p
            className={`min-w-0 flex-1 ${cloneError.existingPath ? 'text-[color:var(--text-muted)]' : 'text-[color:var(--tone-error)]'}`}
          >
            {cloneError.message}
          </p>
          {cloneError.existingPath ? (
            <GhostButton
              size="sm"
              onClick={() => {
                onOpenExisting(cloneError.existingPath as string)
                onDone()
              }}
            >
              {copy.workspace.agentComposer.projectSourceMenu.openIt}
            </GhostButton>
          ) : null}
        </div>
      ) : null}

      {cloning ? (
        // Its own line, full width: git's transfer detail (`131.77 MiB |
        // 26.00 MiB/s`) is the part that says the clone is moving, and
        // beside the buttons it was the part that got cut off.
        // The bar says how far the whole clone is, so the words under it
        // only need to say which stage it is in and how fast it moves.
        <div className="flex min-w-0 flex-col gap-1.5">
          <Meter
            value={cloneProgressShare(cloning.progress)}
            ariaValueText={describeCloneProgress(cloning.progress)}
            className={cloneProgressShare(cloning.progress) === null ? 'stacked-progress-pulse' : undefined}
          />
          <p className="min-w-0 truncate text-micro text-[color:var(--text-muted)]" aria-live="polite">
            {describeCloneProgress(cloning.progress)}
          </p>
        </div>
      ) : null}

      <div className="flex items-center justify-end gap-1.5">
        {cloning ? (
          <GhostButton size="sm" onClick={() => void cloning.sources.cancelClone(cloning.id).catch(() => undefined)}>
            {copy.workspace.agentComposer.projectSourceMenu.cancel}
          </GhostButton>
        ) : null}
        <PrimaryButton type="submit" size="sm" disabled={!canClone || listShown}>
          {cloning
            ? copy.workspace.agentComposer.projectSourceMenu.cloning
            : copy.workspace.agentComposer.projectSourceMenu.clone}
        </PrimaryButton>
      </div>
    </form>
  )
}

/** How many of the projects used last the list shows before a search. */
export const PROJECT_ROWS_SHOWN = 8

const GIT_PAGE = 'project:git'
const NEW_PAGE = 'project:new'
const SOURCE_GLYPH = 'icon-xs shrink-0 text-[color:var(--text-muted)]'
const PAGE_GLYPH = 'icon-sm shrink-0 text-[color:var(--text-muted)]'

export function GitLinkGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
      <path
        d="M6.5 9.5a2.6 2.6 0 0 0 3.7 0l2.3-2.3a2.6 2.6 0 1 0-3.7-3.7l-1 1"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <path
        d="M9.5 6.5a2.6 2.6 0 0 0-3.7 0L3.5 8.8a2.6 2.6 0 1 0 3.7 3.7l1-1"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function NewProjectGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
      <path
        d="M2 5.5c0-.8.7-1.5 1.5-1.5h2.6l1.2 1.4h5.2c.8 0 1.5.7 1.5 1.5v5.1c0 .8-.7 1.5-1.5 1.5h-9c-.8 0-1.5-.7-1.5-1.5V5.5Z"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <path d="M8 7.5v3M6.5 9h3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}
