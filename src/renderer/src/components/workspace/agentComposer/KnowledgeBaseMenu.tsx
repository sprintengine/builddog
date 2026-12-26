import React from 'react'

import { CloseGlyph } from '../../ui/CommonGlyphs'
import { FolderGlyph } from '../../ui/FileTypeGlyph'
import { MachineServerGlyph } from '../../AppIcons'
import {
  ComposerPlusGlyph,
  Input,
  KnowledgeGlyph,
  MENU_DIVIDER_CLASS,
  MenuItem,
  RepositoryGlyph,
  SlidingMenuRow,
  type SlidingMenuPage,
  LoadingLine,
} from '../../ui'
import { MENU_GROUP_LABEL_CLASS } from '../../ui/menuClasses'
import { FrontTruncatedText } from '../../ui/FrontTruncatedText'
import { reportFailure } from '../../../utils/reportFailure'
import {
  listKnowledgeRepositories,
  readKnowledgeBase,
  setKnowledgeBase,
  type KnowledgeBaseState,
} from '../../../studio/knowledgeBases'
import { WINDOW_STUDIO_ROUTE, type EnvironmentTarget } from '../../../studio/environmentStudio'
import { listEnvironmentFolders, type EnvironmentFolders } from '../../../studio/environmentDiscovery'
import { pickServerFolder } from '../../../web/FolderBrowserDialog'
import type {
  FolderBrowserListing,
  KnowledgeBaseChoice,
  KnowledgeBaseRepository,
  KnowledgeBaseView,
} from '../../../../../../packages/studio-protocol/src/public'
import {
  knowledgeBaseLocation,
  parseGitHubRepository,
  shortenHome,
  type KnowledgeBaseKind,
} from '../../../../../shared/knowledge-base'
import { copy } from '../../../../../shared/copy'

// The knowledge base, set from the "+" menu (owner ruling 2026-12-03): "+" ▸
// Knowledge base slides to its kinds (Folder, GitHub repository, MCP server),
// and a kind slides to its choices; clicking one sets it and the menu closes,
// with no Save. The new chat's knowledge chip opens the same pages at the
// kinds, which then also offer "Don't use a knowledge base".
//
// What is set is the project's knowledge base on the machine the chat runs
// on, the one Settings ▸ Knowledge lists there: asked of and written to that
// machine's Studio (`knowledgeBase.*`), so a paired chat's choice is made where
// its agent reads it, and New chat's first choice in a project is what that
// project's next chats are told.

const words = copy.workspace.agentComposer.knowledgeBaseMenu

/** The page ids, under the "+" menu (or the chip's menu) these pages hang from. */
export const KNOWLEDGE_PAGE = 'knowledge'
const KIND_PAGE: Record<KnowledgeBaseKind, string> = {
  folder: 'knowledge:folder',
  repository: 'knowledge:repository',
  mcp: 'knowledge:mcp',
}

/** Where a project's knowledge base lives: the machine its chats run on, and a folder of the project there. */
export type KnowledgeBaseWhere = { target: EnvironmentTarget; folder: string }

type Loaded =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'ready'; value: KnowledgeBaseState }
  | { state: 'refused'; message: string }

type Repositories =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'ready'; repositories: KnowledgeBaseRepository[]; note?: string }
  | { state: 'refused'; message: string }

export type KnowledgeBaseModel = {
  where: KnowledgeBaseWhere
  loaded: Loaded
  repositories: Repositories
  /** Read it (again): when a menu that shows it opens. */
  load: () => void
  loadRepositories: () => void
  /** Set it, or remove it with null. Answers whether it was; a refusal is a toast. */
  set: (choice: KnowledgeBaseChoice | null) => Promise<boolean>
  /**
   * A folder dialog for the machine the chat runs on: this window's own where
   * the machine is this one, and otherwise a dialog that walks that machine's
   * folders as it lists them (WSL, a paired machine).
   */
  chooseFolder?: () => Promise<string | null>
  /**
   * Where the knowledge base was the last time the machine answered, as a
   * person reads it, or null for none. A read that is refused (a paired
   * machine gone offline) leaves it as it was, so a chat's Knowledge pill does
   * not go with the connection while the menu says why it cannot read.
   */
  lastShown?: string | null
}

// A knowledge base set through any one reader in this window (a chat's "+",
// New chat's chip, Settings ▸ Knowledge) is read again by every other reader
// of that machine that has read it, so a chat's Knowledge pill follows it.
// Every project there, not only the one set: a project inside another takes
// the outer one's knowledge base when it has none of its own.
type KnowledgeBaseChange = { route: string; from: object }
const knowledgeBaseChanges = new Set<(change: KnowledgeBaseChange) => void>()

/**
 * A project's knowledge base on its machine, read when `eager` (New chat's
 * chip and a chat's Knowledge pill show it) or when `load` is first called (a
 * chat's "+" menu opens). An eager reader also reads it again as the window
 * comes back to the front, for a change made on another device. Null `where`
 * (no folder yet) holds nothing.
 */
export function useKnowledgeBase(
  where: KnowledgeBaseWhere | null,
  options: { eager?: boolean } = {},
): KnowledgeBaseModel | null {
  const [loaded, setLoaded] = React.useState<Loaded>({ state: 'idle' })
  const [repositories, setRepositories] = React.useState<Repositories>({ state: 'idle' })
  const route = where?.target.route ?? null
  const name = where?.target.name ?? ''
  const folder = where?.folder ?? null
  // The answer for the place asked about now; one for a place left behind is dropped.
  const asking = React.useRef(0)
  // Which place the hook is on: a write or a list answered after it moved to
  // another project or machine is not that place's.
  const place = React.useRef(0)

  // Whether it has read yet: a reader that never read waits for its menu to open.
  const loadedRef = React.useRef(loaded)
  loadedRef.current = loaded
  // This reader, so it does not hear its own change: it reads again itself.
  const self = React.useRef({}).current

  const [lastShown, setLastShown] = React.useState<string | null>(null)
  const remember = React.useCallback((view: KnowledgeBaseView) => {
    setLastShown(view.knowledgeBase ? knowledgeBaseLocation(view.knowledgeBase, view.home) : null)
  }, [])

  const load = React.useCallback(() => {
    if (route === null || folder === null) return
    const ask = ++asking.current
    setLoaded((current) => (current.state === 'ready' ? current : { state: 'loading' }))
    void readKnowledgeBase({ route, name }, folder).then((answer) => {
      if (ask !== asking.current) return
      if (answer.ok) remember(answer.value)
      setLoaded(answer.ok ? { state: 'ready', value: answer.value } : { state: 'refused', message: answer.message })
    })
  }, [route, name, folder, remember])

  React.useEffect(() => {
    asking.current += 1
    place.current += 1
    setLoaded({ state: 'idle' })
    setLastShown(null)
    setRepositories({ state: 'idle' })
    if (options.eager) load()
  }, [load, options.eager])

  React.useEffect(() => {
    if (route === null) return
    const onChange = (change: KnowledgeBaseChange) => {
      if (change.from === self || change.route !== route) return
      if (loadedRef.current.state === 'idle') return
      load()
    }
    knowledgeBaseChanges.add(onChange)
    return () => {
      knowledgeBaseChanges.delete(onChange)
    }
  }, [route, load, self])

  React.useEffect(() => {
    if (!options.eager || typeof window === 'undefined') return
    const onFocus = () => load()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [load, options.eager])

  const loadRepositories = React.useCallback(() => {
    if (route === null) return
    setRepositories((current) => (current.state === 'ready' ? current : { state: 'loading' }))
    const at = place.current
    void listKnowledgeRepositories({ route, name }).then((answer) => {
      if (at !== place.current) return
      setRepositories(
        answer.ok
          ? {
              state: 'ready',
              repositories: answer.value.repositories,
              ...(answer.value.note ? { note: answer.value.note } : {}),
            }
          : { state: 'refused', message: answer.message },
      )
    })
  }, [route, name])

  const set = React.useCallback(
    async (choice: KnowledgeBaseChoice | null) => {
      if (route === null || folder === null) return false
      const at = place.current
      const answer = await setKnowledgeBase({ route, name }, folder, choice)
      if (!answer.ok) {
        reportFailure(words.couldNotSet, new Error(answer.message))
        return false
      }
      for (const listener of [...knowledgeBaseChanges]) listener({ route, from: self })
      if (at !== place.current) return true
      remember(answer.value)
      setLoaded((current) => ({
        state: 'ready',
        value: {
          ...answer.value,
          choices: current.state === 'ready' ? current.value.choices : { folders: [], mcpServers: [] },
        },
      }))
      // The choices (a folder now used) are read again for the next open.
      load()
      return true
    },
    [route, name, folder, load, self, remember],
  )

  const chooseFolder = React.useMemo(() => {
    if (route === null || folder === null) return undefined
    if (route === WINDOW_STUDIO_ROUTE)
      return typeof window !== 'undefined' && typeof window.api?.openDir === 'function'
        ? () => window.api.openDir({ defaultPath: folder })
        : undefined
    // Another machine's folders are listed by that machine, and the dialog
    // starts in the project's folder there.
    const target = { route, name }
    return () =>
      pickServerFolder(
        async (input) => folderListingOf(await listEnvironmentFolders(target, input.path ?? folder), input, name),
        folder,
      )
  }, [route, name, folder])

  return React.useMemo(
    () =>
      route === null || folder === null
        ? null
        : {
            where: { target: { route, name }, folder },
            loaded,
            repositories,
            load,
            loadRepositories,
            set,
            ...(chooseFolder ? { chooseFolder } : {}),
            lastShown,
          },
    [route, name, folder, loaded, repositories, load, loadRepositories, set, chooseFolder, lastShown],
  )
}

/** Where the knowledge base in force is, as a person reads it; null when there is none (or it is not known yet). */
export function knowledgeBaseShown(model: KnowledgeBaseModel | null): string | null {
  if (model?.loaded.state !== 'ready' || !model.loaded.value.knowledgeBase) return null
  return knowledgeBaseLocation(model.loaded.value.knowledgeBase, model.loaded.value.home)
}

/** The folder above `path`, or null at a root (`/`, `C:\\`). */
function parentFolder(path: string): string | null {
  const trimmed = path.replace(/(.)[\\/]+$/u, '$1')
  if (/^[\\/]$/u.test(trimmed) || /^[A-Za-z]:[\\/]?$/u.test(trimmed)) return null
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  if (cut < 0) return null
  const parent = trimmed.slice(0, cut)
  if (parent === '') return trimmed.slice(0, 1)
  return /^[A-Za-z]:$/u.test(parent) ? `${parent}${trimmed[cut]}` : parent
}

/**
 * Another machine's answer for one folder (`files.listFolders`), as the
 * folder dialog reads it: the folders in it with their full paths, the one
 * above it, and hidden folders only when asked for.
 */
export function folderListingOf(
  answer: EnvironmentFolders | null,
  input: { showHidden?: boolean },
  machine: string,
): FolderBrowserListing {
  if (answer === null) return { ok: false, message: words.couldNotListFolder(machine) }
  const separator = answer.path.startsWith('/') ? '/' : '\\'
  const base = answer.path.replace(/[\\/]+$/u, '')
  return {
    ok: true,
    path: answer.path,
    parent: parentFolder(answer.path),
    home: '',
    entries: answer.folders
      .filter((entry) => input.showHidden === true || !entry.name.startsWith('.'))
      .map((entry) => ({
        name: entry.name,
        path: `${base}${separator}${entry.name}`,
        project: entry.repository,
        hint: null,
      })),
    truncated: answer.truncated,
  }
}

function KindGlyph({ kind, className }: { kind: KnowledgeBaseKind; className: string }): React.JSX.Element {
  if (kind === 'folder') return <FolderGlyph className={className} />
  if (kind === 'repository') return <RepositoryGlyph className={className} />
  return <MachineServerGlyph className={className} />
}

const ROW_GLYPH = 'icon-sm shrink-0 text-[color:var(--text-muted)]'

/**
 * Where it is, said quietly before a row's ›: held to a share of the row so
 * the row's own word is never the one cut, and cut at its front, since a
 * path's end says which folder it is.
 */
function hintOf(location: string | null): React.ReactNode {
  if (!location) return undefined
  return (
    <span className="inline-block max-w-[150px] align-bottom">
      <FrontTruncatedText text={location} />
    </span>
  )
}

/** The "+" menu's row: Knowledge base, with where it is said quietly before the ›. */
export function KnowledgeBaseRow({ model }: { model: KnowledgeBaseModel }): React.JSX.Element {
  return (
    <SlidingMenuRow
      to={KNOWLEDGE_PAGE}
      icon={<KnowledgeGlyph className={ROW_GLYPH} />}
      hint={hintOf(knowledgeBaseShown(model))}
      data-composer-knowledge="true"
    >
      {words.knowledgeBase}
    </SlidingMenuRow>
  )
}

/** The kinds: the page "+" ▸ Knowledge base slides to, and the chip's menu itself. */
export function KnowledgeBaseKinds({
  model,
  close,
  offerNone,
}: {
  model: KnowledgeBaseModel
  close: () => void
  /** "Don't use a knowledge base", where one is set: the chip's menu, and the "+" menu too. */
  offerNone: boolean
}): React.JSX.Element {
  const current = model.loaded.state === 'ready' ? model.loaded.value.knowledgeBase : null
  const home = model.loaded.state === 'ready' ? model.loaded.value.home : undefined
  return (
    <>
      {model.loaded.state === 'refused' ? (
        <p className="px-2.5 pb-1.5 pt-0.5 text-meta leading-snug text-[color:var(--text-subtle)]">
          {model.loaded.message}
        </p>
      ) : null}
      {(['folder', 'repository', 'mcp'] as const).map((kind) => (
        <SlidingMenuRow
          key={kind}
          to={KIND_PAGE[kind]}
          icon={<KindGlyph kind={kind} className={ROW_GLYPH} />}
          hint={current?.kind === kind ? hintOf(knowledgeBaseLocation(current, home)) : undefined}
          disabled={model.loaded.state === 'refused'}
          data-knowledge-kind={kind}
        >
          <span className="block truncate">{words.kinds[kind]}</span>
          <span className="block truncate text-micro leading-snug text-[color:var(--text-subtle)]">
            {words.kindsWhat[kind]}
          </span>
        </SlidingMenuRow>
      ))}
      {offerNone && current ? (
        <>
          <div className={MENU_DIVIDER_CLASS} role="separator" />
          <MenuItem
            icon={<CloseGlyph className={ROW_GLYPH} />}
            data-knowledge-none="true"
            onClick={() => {
              close()
              void model.set(null)
            }}
          >
            {words.dontUse}
          </MenuItem>
        </>
      ) : null}
    </>
  )
}

function ChoiceRow({
  icon,
  label,
  hint,
  checked,
  onPick,
  ...rest
}: {
  icon: React.ReactNode
  label: string
  hint?: string
  checked: boolean
  onPick: () => void
} & Record<`data-${string}`, string>): React.JSX.Element {
  return (
    <MenuItem
      {...rest}
      icon={icon}
      hint={hint}
      checked={checked}
      selection="one-of"
      className="font-mono text-meta"
      onClick={onPick}
    >
      {label}
    </MenuItem>
  )
}

function FolderPage({ model, close }: { model: KnowledgeBaseModel; close: () => void }): React.JSX.Element {
  const ready = model.loaded.state === 'ready' ? model.loaded.value : null
  const current = ready?.knowledgeBase?.kind === 'folder' ? ready.knowledgeBase.path : null
  const folders = ready?.choices.folders ?? []
  const pick = (path: string) => {
    close()
    void model.set({ kind: 'folder', path })
  }
  return (
    <>
      {folders.length > 0 ? <div className={`${MENU_GROUP_LABEL_CLASS} pb-1 pt-0.5`}>{words.recent}</div> : null}
      {folders.map((path) => (
        <ChoiceRow
          key={path}
          icon={<FolderGlyph className={ROW_GLYPH} />}
          label={shortenHome(path, ready?.home)}
          checked={current !== null && current.toLowerCase() === path.toLowerCase()}
          onPick={() => pick(path)}
          data-knowledge-folder={path}
        />
      ))}
      {folders.length > 0 ? <div className={MENU_DIVIDER_CLASS} role="separator" /> : null}
      {model.chooseFolder ? (
        <MenuItem
          icon={<FolderGlyph className={ROW_GLYPH} />}
          data-knowledge-choose-folder="true"
          onClick={() => {
            const choose = model.chooseFolder!
            close()
            void choose().then((path) => {
              if (path) void model.set({ kind: 'folder', path })
            })
          }}
        >
          {words.chooseFolder}
        </MenuItem>
      ) : null}
    </>
  )
}

function RepositoryPage({ model, close }: { model: KnowledgeBaseModel; close: () => void }): React.JSX.Element {
  const [query, setQuery] = React.useState('')
  const { loadRepositories } = model
  React.useEffect(() => loadRepositories(), [loadRepositories])
  const ready = model.loaded.state === 'ready' ? model.loaded.value : null
  const current = ready?.knowledgeBase?.kind === 'repository' ? ready.knowledgeBase.repository : null
  const listed = model.repositories.state === 'ready' ? model.repositories.repositories : []
  const needle = query.trim().toLowerCase()
  const shown = needle ? listed.filter((entry) => entry.repository.toLowerCase().includes(needle)) : listed
  const pick = (repository: string) => {
    close()
    void model.set({ kind: 'repository', repository })
  }
  const typed = parseGitHubRepository(query)
  return (
    <>
      <div className="px-1.5 pb-1">
        <Input
          type="text"
          size="sm"
          data-sliding-menu-autofocus="true"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            // Enter takes what was typed, owner/name or a link; else the one row the search left.
            const take = typed ?? (shown.length === 1 ? shown[0]!.repository : null)
            if (take) pick(take)
          }}
          placeholder={words.repositoryPlaceholder}
          aria-label={words.repositoryPlaceholder}
          className="font-mono"
        />
      </div>
      {model.repositories.state === 'refused' || (model.repositories.state === 'ready' && model.repositories.note) ? (
        <p className="px-2.5 pb-1.5 text-meta leading-snug text-[color:var(--text-subtle)]">
          {model.repositories.state === 'refused' ? model.repositories.message : model.repositories.note}
        </p>
      ) : null}
      {model.repositories.state === 'loading' ? <LoadingLine place="menu" label={words.readingRepositories} /> : null}
      {shown.length > 0 ? (
        <div className={`${MENU_GROUP_LABEL_CLASS} pb-1 pt-0.5`}>{words.yourRepositories}</div>
      ) : null}
      {/* The list is long for some accounts: the menu shows the first few, and the search finds the rest. */}
      {shown.slice(0, 8).map((entry) => (
        <ChoiceRow
          key={entry.repository}
          icon={<RepositoryGlyph className={ROW_GLYPH} />}
          label={entry.repository}
          checked={current === entry.repository}
          onPick={() => pick(entry.repository)}
          data-knowledge-repository={entry.repository}
        />
      ))}
    </>
  )
}

function McpPage({
  model,
  close,
  onAddServer,
}: {
  model: KnowledgeBaseModel
  close: () => void
  onAddServer?: () => void
}): React.JSX.Element {
  const [query, setQuery] = React.useState('')
  const ready = model.loaded.state === 'ready' ? model.loaded.value : null
  const current = ready?.knowledgeBase?.kind === 'mcp' ? ready.knowledgeBase.serverId : null
  const servers = ready?.choices.mcpServers ?? []
  const needle = query.trim().toLowerCase()
  const shown = needle ? servers.filter((server) => server.name.toLowerCase().includes(needle)) : servers
  return (
    <>
      {servers.length > 4 ? (
        <div className="px-1.5 pb-1">
          <Input
            type="text"
            size="sm"
            data-sliding-menu-autofocus="true"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={words.findServer}
            aria-label={words.findServer}
          />
        </div>
      ) : null}
      {servers.length === 0 ? (
        <p className="px-2.5 pb-1.5 text-meta leading-snug text-[color:var(--text-subtle)]">
          {words.noServers(model.where.target.name)}
        </p>
      ) : (
        <div className={`${MENU_GROUP_LABEL_CLASS} pb-1 pt-0.5`}>{words.installed}</div>
      )}
      {shown.map((server) => (
        <ChoiceRow
          key={server.id}
          icon={<MachineServerGlyph className={ROW_GLYPH} />}
          label={server.name}
          checked={current === server.id}
          onPick={() => {
            close()
            void model.set({ kind: 'mcp', serverId: server.id })
          }}
          data-knowledge-server={server.id}
        />
      ))}
      {onAddServer ? (
        <>
          <div className={MENU_DIVIDER_CLASS} role="separator" />
          <MenuItem
            icon={<ComposerPlusGlyph className={ROW_GLYPH} />}
            onClick={() => {
              close()
              onAddServer()
            }}
          >
            {words.addServer}
          </MenuItem>
        </>
      ) : null}
    </>
  )
}

/**
 * The pages for a sliding menu: the kinds under `KNOWLEDGE_PAGE`, and each
 * kind's choices. Null for any other id. `withKinds` false leaves the kinds
 * out, for a menu whose first page is the kinds (the chip's).
 */
export function knowledgeBasePage(
  id: string,
  model: KnowledgeBaseModel,
  options: { close: () => void; onAddServer?: () => void; withKinds?: boolean },
): SlidingMenuPage | null {
  const glyph = (node: React.ReactNode) => <span className="text-[color:var(--text-muted)]">{node}</span>
  if (id === KNOWLEDGE_PAGE && options.withKinds !== false)
    return {
      title: words.knowledgeBase,
      icon: <KnowledgeGlyph className="icon-sm shrink-0 text-[color:var(--sem-color-pill-knowledge)]" />,
      content: <KnowledgeBaseKinds model={model} close={options.close} offerNone />,
    }
  if (id === KIND_PAGE.folder)
    return {
      title: words.kinds.folder,
      icon: glyph(<FolderGlyph className="icon-sm shrink-0" />),
      content: <FolderPage model={model} close={options.close} />,
    }
  if (id === KIND_PAGE.repository)
    return {
      title: words.kinds.repository,
      icon: glyph(<RepositoryGlyph className="icon-sm shrink-0" />),
      content: <RepositoryPage model={model} close={options.close} />,
    }
  if (id === KIND_PAGE.mcp)
    return {
      title: words.kinds.mcp,
      icon: glyph(<MachineServerGlyph className="icon-sm shrink-0" />),
      content: <McpPage model={model} close={options.close} onAddServer={options.onAddServer} />,
    }
  return null
}
